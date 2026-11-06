// Shared per-ticker data loader.
//
// The LIVE production backend (the original server) serves per-ticker price +
// fundamental data at GET /api/ticker/<symbol>, returning
//   { dates: string[], metrics: Record<string, (number|null)[]> }
// (each metric array is index-aligned to `dates`; missing observations are null,
//  and may be run-length-encoded as "~N" for N consecutive nulls).
//
// The reconstruction had invented separate GET routes — /api/ohlcv,
// /api/ticker-data, /api/workbook/data, /api/workbook/series, /api/metric-series —
// that the live backend does not serve. Those routes returned the SPA index.html,
// which blew up res.json() as `Unexpected token '<' … is not valid JSON`.
//
// Following the globalUniverse.ts template (commit faa71ea): try the static export
// first (/data/tickers/<sym>.json), fall back to the API (/api/ticker/<sym>), and
// guard against an HTML response so a missing route degrades to a miss instead of
// crashing. Results are cached per ticker (these loaders run in tight per-ticker
// loops across hundreds of names).

import { boundedSetIdle, TICKER_CACHE_IDLE_MS } from "@/lib/boundedCache";
import { makeSlimLoader } from "@/lib/slimBatch";

export interface RawTicker {
  dates: string[];
  metrics: Record<string, any[]>;
}

export type SparsePair = [number, number];

// Cached payloads are stored COMPACT: each metric's (number | null | "~N")
// array becomes one Float64Array (NaN = missing). Parsed JSON arrays of boxed
// numbers cost ~230 MB of live heap for a 75-ticker page (heap-profiled
// 2026-10-04: Correlation pairwise and a wall page each retained ~230 MB from
// tryFetchJson) — long GC pauses that froze long sessions. Callers get a lazy
// view whose metric arrays are rebuilt on first access (null for missing, RLE
// already expanded — every consumer treats null / NaN / "~N" as missing).
type CompactRaw = { dates: string[]; metrics: Record<string, Float64Array | any[]> };
const _cache = new Map<string, CompactRaw | null>();
const _inFlight = new Map<string, Promise<RawTicker | null>>();
// ≈ 5 MB per ticker, outside the GC'd heap. Cache hits must keep returning the
// same arrays (see viewOf), so entries in use are never evicted
// (boundedSetIdle) — the cap only trims tickers that have gone idle.
const _CACHE_CAP = 40;

function compactMetric(arr: unknown): Float64Array | any[] {
  if (!Array.isArray(arr)) return arr as any[];
  let n = 0;
  for (const e of arr) {
    if (typeof e === "number" || e === null) n++;
    else if (typeof e === "string" && e.startsWith("~")) n += parseInt(e.slice(1)) || 0;
    else return arr; // pairs or anything unexpected: keep as-is
  }
  const f = new Float64Array(n);
  let k = 0;
  for (const e of arr) {
    if (typeof e === "number") f[k++] = e;
    else if (e === null) f[k++] = NaN;
    else { const c = parseInt((e as string).slice(1)) || 0; f.fill(NaN, k, k + c); k += c; }
  }
  return f;
}

function compactRaw(raw: RawTicker): CompactRaw {
  const metrics: CompactRaw["metrics"] = {};
  for (const [m, arr] of Object.entries(raw.metrics)) metrics[m] = compactMetric(arr);
  return { dates: raw.dates, metrics };
}

function isCompactRaw(x: unknown): x is CompactRaw {
  return !!x && typeof x === "object" && Array.isArray((x as CompactRaw).dates) && (x as CompactRaw).dates.length > 0
    && !!(x as CompactRaw).metrics && typeof (x as CompactRaw).metrics === "object"
    && Object.values((x as CompactRaw).metrics).every((v) => v instanceof Float64Array || Array.isArray(v));
}

/** Lazy RawTicker over a compact record — one per cache entry, metric arrays
 *  memoised per entry (stable identity across reads, like the old cache; see
 *  dataService's lazyRaw). Descriptor copies share the memo. */
const views = new WeakMap<CompactRaw, RawTicker>();
function viewOf(c: CompactRaw): RawTicker {
  const existing = views.get(c);
  if (existing) return existing;
  const memo = new Map<string, any[]>();
  const metrics = {} as Record<string, any[]>;
  for (const m of Object.keys(c.metrics)) {
    const src = c.metrics[m];
    if (!(src instanceof Float64Array)) { metrics[m] = src; continue; }
    Object.defineProperty(metrics, m, {
      enumerable: true,
      configurable: true,
      get() {
        let out = memo.get(m);
        if (!out) {
          out = new Array(src.length);
          for (let i = 0; i < src.length; i++) { const v = src[i]; out[i] = v === v ? v : null; }
          memo.set(m, out);
        }
        return out;
      },
      set(this: Record<string, any[]>, val: any[]) {
        Object.defineProperty(this, m, { value: val, enumerable: true, configurable: true, writable: true });
      },
    });
  }
  const view = { dates: c.dates, metrics };
  views.set(c, view);
  return view;
}

/** Drop the in-memory per-ticker records so the next fetch re-reads IDB/API.
 *  Called by dataService's cache clears (data uploads/wipes) — without this,
 *  pages on this loader path (Attribution, optimizers) keep serving records
 *  from before the upload for any ticker already visited this session. */
export function clearRawTickerCache() {
  _cache.clear();
  _inFlight.clear();
  _slim.clear();
}

function looksLikeHtml(text: string): boolean {
  return !text || text.trimStart().startsWith("<");
}

async function tryFetchJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const text = await res.text();
    if (looksLikeHtml(text)) return null; // SPA index.html, not JSON
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Fetch raw { dates, metrics } for a ticker, static-first with API fallback. */
export async function fetchTickerRaw(ticker: string): Promise<RawTicker | null> {
  const raw = await fetchTickerRawBase(ticker);
  if (!raw) return raw;
  // Alias the Universe-tab default pseudo-metrics onto the metrics record so
  // consumers of this path (fetchTickerData, fetchTickerOHLCV pages) resolve
  // them for free. Per call, not cached — the rules live in localStorage.
  try {
    const [{ DEFAULT_SLOT_KEYS, DEFAULT_METRIC_SLOTS, resolveDefaultMetricFor }, { getTickers }] =
      await Promise.all([import("@/lib/defaultEarningsMetric"), import("@/lib/dataService")]);
    const metas = await getTickers();
    const meta = metas.find((t: any) => String(t.ticker).toUpperCase() === ticker.toUpperCase());
    let metrics: Record<string, any[]> | null = null;
    for (const slot of DEFAULT_SLOT_KEYS) {
      const pseudo = DEFAULT_METRIC_SLOTS[slot].pseudo;
      const arr = raw.metrics[resolveDefaultMetricFor(pseudo, meta)];
      if (arr) {
        // Descriptor copy, not a spread: a spread would build every lazy metric.
        metrics = metrics ?? (Object.defineProperties({}, Object.getOwnPropertyDescriptors(raw.metrics)) as Record<string, any[]>);
        metrics[pseudo] = arr;
      }
    }
    return metrics ? { ...raw, metrics } : raw;
  } catch {
    return raw;
  }
}

// ---- Slim records (a few metrics of a ticker) ----
// Most callers of this loader read 1–6 series (one metric, OHLCV), yet each
// pulled the full ~5 MB record — per name, across 25–70-ticker loops (Event
// Lab Sigma, Distributions, Ranking attribution). A slim record is
// GET /api/ticker/<sym>?m=…, same shape as the full one. A cached or in-flight
// full record is always preferred; any slim failure (older server, 404 →
// static / Yahoo symbols) goes through fetchTickerRaw. Same contract as
// dataService.getTickerRawSlim (incl. lib/slimBatch request merging).
const _slim = makeSlimLoader<RawTicker | null>(async (ticker, ms) => {
  const { API_BASE } = await import("@/lib/queryClient");
  const qs = ms.map((m) => "m=" + encodeURIComponent(m)).join("&");
  const data = await tryFetchJson(`${API_BASE}/api/ticker/${encodeURIComponent(ticker)}?${qs}`);
  return data && Array.isArray(data.dates) && data.dates.length > 0 && data.metrics && typeof data.metrics === "object"
    ? viewOf(compactRaw({ dates: data.dates, metrics: data.metrics }))
    : null;
});

/** OHLCV series toDenseOHLCV reads (either spelling, either volume name). */
export const OHLCV_INPUTS = ["close", "open", "high", "low", "Close", "Open", "High", "Low", "volume", "Volume", "Volume (shares)"];

/** Stored series getDenseSeries reads for `metric` (+ close and the estimate
 *  for a stale price multiple's extension). */
export function denseSeriesInputs(metric: string): string[] {
  const pm = parseMultipleMetric(metric);
  return pm ? [metric, "close", pm.estimateMetric] : [metric];
}

/** fetchTickerRaw, but only `metrics` (+ "(Default)" pseudo-metrics resolved
 *  and aliased like fetchTickerRaw does) unless the full record is at hand. */
export async function fetchTickerRawSlim(ticker: string, metrics: string[]): Promise<RawTicker | null> {
  if (_cache.has(ticker) || _inFlight.has(ticker)) return fetchTickerRaw(ticker);
  // "(Default)" pseudo-metrics: fetch the resolved series, alias it back.
  const alias = new Map<string, string>();
  const { isDefaultMetricName, resolveDefaultMetricFor } = await import("@/lib/defaultEarningsMetric");
  if (metrics.some(isDefaultMetricName)) {
    const { getTickers } = await import("@/lib/dataService");
    const metas = await getTickers();
    const meta = metas.find((t: any) => String(t.ticker).toUpperCase() === ticker.toUpperCase());
    for (const m of metrics) if (isDefaultMetricName(m)) alias.set(m, resolveDefaultMetricFor(m, meta));
  }
  const raw = await _slim.get(ticker, [...new Set(metrics.map((m) => alias.get(m) ?? m))], () => fetchTickerRaw(ticker));
  // (A full-record fallback comes back from fetchTickerRaw already aliased.)
  const missing = [...alias].filter(([p, r]) => !(p in (raw?.metrics ?? {})) && raw?.metrics[r]);
  if (!raw || !missing.length) return raw;
  // Descriptor copy, not a spread: a spread would build every lazy metric.
  const ms = Object.defineProperties({}, Object.getOwnPropertyDescriptors(raw.metrics)) as Record<string, any[]>;
  for (const [p, r] of missing) ms[p] = raw.metrics[r];
  return { ...raw, metrics: ms };
}

// Off-universe symbols only: fetch daily OHLCV from Yahoo as a self-describing
// {dates, metrics} record. Returns null for a curated universe ticker (a gap
// there is genuine, not a Yahoo case) or when Yahoo has nothing.
async function yahooTickerRaw(ticker: string): Promise<RawTicker | null> {
  const key = ticker.toUpperCase();
  try {
    const { getTickers } = await import("@/lib/dataService");
    const metas = await getTickers();
    if (metas.some((t: any) => String(t.ticker).toUpperCase() === key)) return null;
  } catch { /* universe unknown — still attempt Yahoo */ }
  const { fetchYahooDaily } = await import("@/lib/yahooFallback");
  const y = await fetchYahooDaily(key);
  if (!y || !y.dates.length) return null;
  const metrics: Record<string, any[]> = {
    close: y.closes,
    open: y.opens,
    high: y.highs,
    low: y.lows,
  };
  if (y.volumes.length === y.dates.length) metrics.volume = y.volumes;
  // Dividend-adjusted closes for return math; `close` stays raw for candles.
  if (y.adjCloses.length === y.dates.length) metrics.adjClose = y.adjCloses;
  return { dates: y.dates, metrics };
}

async function fetchTickerRawBase(ticker: string): Promise<RawTicker | null> {
  if (_cache.has(ticker)) {
    const c = _cache.get(ticker)!;
    if (c) boundedSetIdle(_cache, ticker, c, _CACHE_CAP, TICKER_CACHE_IDLE_MS); // refresh recency
    return c ? viewOf(c) : null;
  }
  const existing = _inFlight.get(ticker);
  if (existing) return existing;

  const enc = encodeURIComponent(ticker);
  const p = (async () => {
    // Session-persistent cache first (TTL managed inside priceCacheIDB)
    try {
      const { idbGetFresh } = await import("@/lib/priceCacheIDB");
      const cached = await idbGetFresh(`tdc:${ticker}`);
      if (isCompactRaw(cached)) {
        boundedSetIdle(_cache, ticker, cached, _CACHE_CAP, TICKER_CACHE_IDLE_MS);
        _inFlight.delete(ticker);
        return viewOf(cached);
      }
    } catch { /* fall through to network */ }
    // API first (shared with dataService's loader — one download per ticker);
    // the static file only exists in static builds — on prod it was a wasted
    // request answered with the SPA page for every ticker.
    const data =
      (await import("@/lib/tickerApiFetch").then(({ fetchTickerApiJson }) => fetchTickerApiJson(ticker)).catch(() => null)) ??
      (await tryFetchJson(`/data/tickers/${enc}.json`));
    let result: CompactRaw | null = null;
    if (data && typeof data === "object") {
      const c = compactRaw({
        dates: Array.isArray(data.dates) ? data.dates : [],
        metrics: data.metrics && typeof data.metrics === "object" ? data.metrics : {},
      });
      result = c;
      if (c.dates.length > 0) {
        void import("@/lib/priceCacheIDB").then(({ idbPut }) => idbPut(`tdc:${ticker}`, c)).catch(() => {});
      }
    }

    // Off-universe Yahoo fallback: no workbook static/API data for a symbol that
    // isn't a curated universe ticker (AAPL, SPY, ^TNX typed into an optimizer
    // picker). This model is self-describing, so map Yahoo's arrays 1:1 onto
    // `dates` — no global-axis remap needed here.
    if (!result || result.dates.length === 0) {
      const y = await yahooTickerRaw(ticker);
      if (y) {
        const c = compactRaw(y);
        result = c;
        void import("@/lib/priceCacheIDB").then(({ idbPut }) => idbPut(`tdc:${ticker}`, c)).catch(() => {});
      }
    }

    // Only real data is cached: a failed or empty load (network blip, server
    // 500) used to be remembered as "no data" for the whole session, which
    // also knocked cap-weighted baskets back to equal weight. Same rule as
    // dataService.getTickerRawBase — the next call simply tries again.
    if (result && result.dates.length > 0) boundedSetIdle(_cache, ticker, result, _CACHE_CAP, TICKER_CACHE_IDLE_MS);
    _inFlight.delete(ticker);
    return result ? viewOf(result) : null;
  })();
  _inFlight.set(ticker, p);
  return p;
}

/** Expand "~N" run-length-encoded null runs into N explicit nulls. */
function expandRLE(arr: any[]): any[] {
  let hasRLE = false;
  for (const v of arr) {
    if (typeof v === "string") { hasRLE = true; break; }
  }
  if (!hasRLE) return arr;
  const out: any[] = [];
  for (const v of arr) {
    if (typeof v === "string" && v.startsWith("~")) {
      const n = parseInt(v.slice(1));
      for (let k = 0; k < n; k++) out.push(null);
    } else {
      out.push(v);
    }
  }
  return out;
}

/**
 * Port of the original bundle's gL(): turn each metric's index-aligned array into
 * compact [index, value] pairs (dropping null / NaN), expanding "~N" RLE null-runs
 * and tolerating arrays that are already pair-encoded.
 */
export function toSparseMetrics(
  metrics: Record<string, any[]>,
  cutoff?: number | null
): Record<string, SparsePair[]> {
  const out: Record<string, SparsePair[]> = {};
  for (const [name, raw] of Object.entries(metrics)) {
    if (!Array.isArray(raw)) { out[name] = []; continue; }

    let firstNonNull: any = null;
    for (const v of raw) if (v != null) { firstNonNull = v; break; }
    const isPairs =
      Array.isArray(firstNonNull) && firstNonNull.length === 2 &&
      typeof firstNonNull[0] === "number" && typeof firstNonNull[1] === "number";

    const pairs: SparsePair[] = [];
    if (isPairs) {
      for (const v of raw) {
        if (!Array.isArray(v) || v.length !== 2) continue;
        const idx = v[0], val = v[1];
        if (typeof idx !== "number" || typeof val !== "number") continue;
        if (val === null || Number.isNaN(val)) continue;
        if (cutoff != null && idx >= cutoff) continue;
        pairs.push([idx, val]);
      }
    } else {
      const arr = expandRLE(raw);
      const end = cutoff != null ? Math.min(arr.length, cutoff) : arr.length;
      for (let i = 0; i < end; i++) {
        const v = arr[i];
        if (v != null && typeof v === "number" && !Number.isNaN(v)) pairs.push([i, v]);
      }
    }
    out[name] = pairs;
  }
  return out;
}

export interface DenseOHLCV {
  dates: string[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  /** Adjusted closes where the source has them (Yahoo names), else the closes. */
  adjCloses: number[];
}

/** Build dense parallel OHLCV arrays from raw, keeping only days with a valid close. */
export function toDenseOHLCV(raw: RawTicker): DenseOHLCV {
  const dates = raw.dates;
  const close = expandRLE(raw.metrics.close ?? raw.metrics.Close ?? []);
  const open = expandRLE(raw.metrics.open ?? raw.metrics.Open ?? []);
  const high = expandRLE(raw.metrics.high ?? raw.metrics.High ?? []);
  const low = expandRLE(raw.metrics.low ?? raw.metrics.Low ?? []);
  // The Bloomberg workbook stores daily volume as "Volume (shares)" — reading only
  // volume / Volume left every workbook ticker with no volume here (TVA reported
  // "no daily volume", volume signals were gated off), forcing Yahoo fallbacks.
  const vol = expandRLE(raw.metrics.volume ?? raw.metrics.Volume ?? raw.metrics["Volume (shares)"] ?? []);

  const adj = raw.metrics.adjClose ? expandRLE(raw.metrics.adjClose) : null;

  const out: DenseOHLCV = { dates: [], opens: [], highs: [], lows: [], closes: [], volumes: [], adjCloses: [] };
  const n = Math.min(dates.length, close.length);
  const num = (v: any, fallback: number): number =>
    typeof v === "number" && !Number.isNaN(v) ? v : fallback;
  for (let i = 0; i < n; i++) {
    const c = close[i];
    if (typeof c !== "number" || Number.isNaN(c)) continue;
    out.dates.push(dates[i]);
    out.closes.push(c);
    out.opens.push(num(open[i], c));
    out.highs.push(num(high[i], c));
    out.lows.push(num(low[i], c));
    out.volumes.push(num(vol[i], 0));
    out.adjCloses.push(adj ? num(adj[i], c) : c);
  }
  return out;
}

/** Dense [{time, value}] series for a single metric (drops null / NaN). */
export function getDenseSeries(
  raw: RawTicker,
  metric: string
): { time: string; value: number }[] {
  const dates = raw.dates;
  const arr = expandRLE(raw.metrics[metric] ?? []);
  const out: { time: string; value: number }[] = [];
  const n = Math.min(arr.length, dates.length);
  for (let i = 0; i < n; i++) {
    const v = arr[i];
    if (typeof v === "number" && !Number.isNaN(v)) out.push({ time: dates[i], value: v });
  }
  return extendStaleMultiple(raw, metric, out);
}

// "P/FFO FY2", "P/FFO (FY1)", "P/E LTM", "P/AFFO (FY0)", … → family + period.
const MULTIPLE_METRIC_RE = /^P\/(FFO|AFFO|E)\s*(?:\((FY\d|LTM)\)|(FY\d|LTM))\s*$/i;

/** Parse a stored price-multiple metric name into its family/period and the
 *  matching per-share estimate metric ("P/FFO FY2" → "FFO FY2"). Shared with
 *  dataService's sparse-pairs path so both read paths freshen stale tails. */
export function parseMultipleMetric(
  metric: string
): { family: string; period: string; estimateMetric: string } | null {
  const m = metric.trim().match(MULTIPLE_METRIC_RE);
  if (!m) return null;
  const family = m[1].toUpperCase() === "E" ? "EPS" : m[1].toUpperCase();
  const period = (m[2] ?? m[3] ?? "").toUpperCase();
  return { family, period, estimateMetric: `${family} ${period}` };
}

/** Stored price multiples sometimes stop updating days before the close
 *  series does (vendor lag — e.g. AHR's P/FFO columns froze at 2026-07-20
 *  while close and the FFO estimates kept printing through 2026-07-24). The
 *  stored columns equal close ÷ estimate exactly (verified to 4 decimals), so
 *  extend the stale tail with that same formula, forward-filling the estimate
 *  over gaps. Only APPENDS after the last stored point — stored values are
 *  never rewritten and mid-series gaps are left alone. */
function extendStaleMultiple(
  raw: RawTicker,
  metric: string,
  out: { time: string; value: number }[]
): { time: string; value: number }[] {
  if (out.length === 0) return out;
  const dates = raw.dates;
  const lastTime = out[out.length - 1].time;
  if (!dates.length || dates[dates.length - 1] <= lastTime) return out; // already fresh
  const pm = parseMultipleMetric(metric);
  if (!pm) return out;
  const estRaw = raw.metrics[pm.estimateMetric];
  const closeRaw = raw.metrics.close;
  if (!estRaw || !closeRaw) return out;
  let tailStart = dates.length - 1;
  while (tailStart > 0 && dates[tailStart - 1] > lastTime) tailStart--;
  const est = expandRLE(estRaw);
  const close = expandRLE(closeRaw);
  // Last known estimate at/before the tail (estimates are stepwise). A
  // multiple is only defined for a POSITIVE estimate — vendors stop printing
  // P/E once earnings turn negative, so a non-positive estimate ends the
  // extension instead of inventing negative multiples.
  let lastEst: number | null = null;
  for (let i = Math.min(tailStart, est.length) - 1; i >= 0; i--) {
    const e = est[i];
    if (typeof e === "number" && Number.isFinite(e) && e !== 0) { lastEst = e > 0 ? e : null; break; }
  }
  for (let i = tailStart; i < dates.length; i++) {
    const e = est[i];
    if (typeof e === "number" && Number.isFinite(e) && e !== 0) lastEst = e > 0 ? e : null;
    const c = close[i];
    if (lastEst != null && typeof c === "number" && Number.isFinite(c) && c > 0) {
      out.push({ time: dates[i], value: c / lastEst });
    }
  }
  return out;
}
