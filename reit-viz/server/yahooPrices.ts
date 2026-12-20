// Real Yahoo Finance price-history fetcher with a small on-disk cache.
// Reconstructed to match the API contract in routes.ts and the client consumer
// (client/src/pages/SigmaMove.tsx reads `dates`, `adjCloses ?? closes`, `fetchedAt`).
//
// NOTE: we deliberately do NOT use the `yahoo-finance2` dependency. The version
// pinned in this tree (2.14.0) ships a broken build whose entry only registers the
// `quote`/`autoc` modules — `chart`/`historical` are absent — so it cannot return
// price history. Instead we call Yahoo's stable v8 chart endpoint directly with
// Node's built-in fetch (Node 18+), which is exactly what the library does internally.
import fs from "fs";
import path from "path";
import { withoutWeekendBars } from "./weekendGuard";
import { alertDbStandInSource, fillStandIns, type StandInSource } from "./yahooStandIns";
import { noteYahoo, noteYahooForced, type YahooWhy } from "./yahooLedger";
import { NO_PRICES, YAHOO_OFF, yahooIsOff } from "./yahooGate";

const CHART_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";

export interface YahooPriceData {
  ticker: string;
  dates: string[]; // ISO yyyy-mm-dd, ascending: the exchange's own days (exchangeDay)
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  adjCloses: number[];
  volumes: number[];
  fetchedAt: string; // ISO timestamp of the fetch
  /** Listing currency from Yahoo (e.g. "USD", "GBP", "GBp" for pence). Needed to
   *  convert price-based figures ($ ADV) to USD for non-US names. */
  currency?: string;
  /** The newest bar whose session had ended when it was fetched (see finalThroughOf).
   *  Absent on files written before 2026-12-15. */
  finalThrough?: string;
  /** Its dates are the exchange's own days (exchangeDay). Absent on files written before 2026-12-16, which took
   *  each bar's day in UTC: a day early for Sydney's summer bars and every Auckland bar. Such a file, on an
   *  exchange where the two differ, is downloaded again whole (fetchYahooPrices). */
  exchangeDays?: boolean;
  /** Days whose bar is the alert price database's: Yahoo had only a stand-in, a copy of the close before
   *  (yahooStandIns.ts). */
  fromAlerts?: string[];
  /** The newest day when stand-ins were last looked up in the alert database (yahooStandIns.ts). */
  standInsCheckedThrough?: string;
  /** "store": the bars are viz's copy of the alert price store's, not Yahoo's (server/bars/hub.ts, behind the switch of
   *  docs/one-price-source-plan.md step 5 part 2). */
  source?: "store";
}

const CACHE_DIR = path.join(process.cwd(), "data", "yahoo-cache");
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour — refresh endpoints bypass this via forceRefresh
export const HISTORY_START = "2010-01-01"; // generous lookback for vol / return-distribution math

// The copy of the alert price store answers first (docs/one-price-source-plan.md step 5 part 2): server/bars installs
// its reader at boot, which answers a name the copy holds while the switch is on (server/bars/hub.ts, switch.ts), else null,
// and Yahoo answers. A caller that needs Yahoo itself says so ({ yahoo: true }): the price extension (workbook closes,
// which valuations are built on, until step 6), ADV (the listing's currency, until part 3) and the store's comparison
// with Yahoo. A forced whole download ({ full: true }) is a repair of the Yahoo cache, so it is Yahoo's too.
export type StorePriceSource = (ticker: string, sym: string) => YahooPriceData | null;
let storeSource: StorePriceSource | null = null;
export function setStorePriceSource(source: StorePriceSource | null): void {
  storeSource = source;
}
const fromStore = (ticker: string, sym: string): YahooPriceData | null => (storeSource ? storeSource(ticker, sym) : null);
// Step 8 part 2: a name the copy misses is asked of the store (server/bars/keep.ts), which keeps it when FMP has it;
// the copy then answers. `wait`: the caller waits for a new name's fill (the async readers); the cached reader
// doesn't (its next read finds it).
export type StoreKeeper = (ticker: string, sym: string, wait: boolean) => Promise<boolean>;
/** Why a name the copy doesn't hold has no prices (step 8 part 3, Yahoo off): FMP has none, or not yet. */
export type StoreKeeperWhy = (ticker: string, sym: string) => string;
let storeKeeper: StoreKeeper | null = null;
let keeperWhy: StoreKeeperWhy | null = null;
export function setStoreKeeper(k: StoreKeeper | null, why: StoreKeeperWhy | null = null): void {
  storeKeeper = k;
  keeperWhy = why;
}
/** The error a reader gets for a name the store can't answer while Yahoo is off. */
function noPrices(ticker: string, sym: string): Error {
  let why = NO_PRICES;
  try { why = keeperWhy?.(ticker, sym) || NO_PRICES; } catch { /* the plain answer */ }
  return new Error(why);
}
async function keptFromStore(ticker: string, sym: string): Promise<YahooPriceData | null> {
  if (!storeKeeper) return null;
  try {
    return (await storeKeeper(ticker, sym, true)) ? fromStore(ticker, sym) : null;
  } catch {
    return null;
  }
}
/** A Yahoo answer without its weekend bars that can't be sessions (server/weekendGuard.ts; the store's are left out
 *  where it is read). The cache file keeps what Yahoo sent. */
const tradingDays = (sym: string, data: YahooPriceData): YahooPriceData => withoutWeekendBars(sym, data);
/** Whether a call asks the store first: not when it asks for Yahoo itself, or for a whole Yahoo download. */
export const asksStore = (opts: { full?: boolean; yahoo?: boolean } = {}): boolean => !opts.yahoo && !opts.full;
/** How a caller that asks Yahoo itself says so: `yahoo`, and why (step 8 part 1's ledger, server/yahooLedger.ts). */
export interface YahooOpts { full?: boolean; yahoo?: boolean; why?: YahooWhy }
/** Yahoo answered a name's daily bars: the store didn't hold it, or the caller asked Yahoo itself (the ledger). */
const noteDaily = (opts: YahooOpts, sym: string): void =>
  asksStore(opts) ? noteYahoo("daily", sym) : noteYahooForced(opts.full ? "repair" : opts.why ?? "other", sym);

// Global Universe row id → price symbol (advNightly installs it at boot; this
// module can't import that one back).
let symbolAlias: (sym: string) => string = (sym) => sym;
export function setYahooSymbolAlias(fn: (sym: string) => string): void {
  symbolAlias = fn;
}
// Tickers retired by a corporate action whose listing CONTINUES on Yahoo under a
// new symbol — the same legal entity, with its whole history moved there. A
// workbook built before the change (the FactSet upload of 2026-10-20 still lists
// EQR) keeps the old ticker, and Yahoo answers the old symbol with a one-bar
// stub; every Yahoo lookup for it is served from the successor instead.
// Only true continuations belong here. EQR was the surviving entity of the
// 2026-08-17 AvalonBay merger (renamed Vivmark Residential, VMRK), and Yahoo
// carries EQR's full history under VMRK. AVB is NOT mapped: its holders got
// 2.793 VMRK shares, and AVB's own history is gone from Yahoo.
export const RETIRED_SYMBOL_SUCCESSORS: Readonly<Record<string, string>> = { EQR: "VMRK" };
function successorOf(sym: string): string {
  const hit = RETIRED_SYMBOL_SUCCESSORS[sym];
  if (hit) return hit;
  const us = sym.match(/^(.+)-US$/); // FactSet-style US listing: EQR-US → VMRK-US
  return us && RETIRED_SYMBOL_SUCCESSORS[us[1]] ? `${RETIRED_SYMBOL_SUCCESSORS[us[1]]}-US` : sym;
}

/** The symbol a request really means: 054052 → HSBA-GB, EQR → VMRK, anything else unchanged. */
export function resolvePriceSymbol(ticker: string): string {
  return successorOf(symbolAlias((ticker ?? "").toUpperCase()));
}

function cacheFile(ticker: string): string {
  return path.join(CACHE_DIR, `${ticker.toUpperCase()}.json`);
}

function readCache(ticker: string): YahooPriceData | null {
  try {
    const fp = cacheFile(ticker);
    const stat = fs.statSync(fp);
    if (Date.now() - stat.mtimeMs > CACHE_TTL_MS) return null;
    return JSON.parse(fs.readFileSync(fp, "utf-8")) as YahooPriceData;
  } catch {
    return null;
  }
}

/** Cache read that tolerates staleness (default 7 days) — for bulk consumers
 *  (e.g. pair-correlation columns) that prefer yesterday's nightly bars over
 *  kicking off a live Yahoo fetch storm. Returns null when absent/too old. */
export function readCachedPrices(ticker: string, maxAgeMs = 7 * 24 * 60 * 60 * 1000, opts: YahooOpts = {}): YahooPriceData | null {
  const sym = resolvePriceSymbol(ticker);
  if (asksStore(opts)) {
    const stored = fromStore(ticker, sym);
    if (stored) return stored;
    if (storeKeeper) void storeKeeper(ticker, sym, false).catch(() => undefined);
  }
  if (yahooIsOff()) return null;
  try {
    const fp = cacheFile(sym);
    const stat = fs.statSync(fp);
    if (Date.now() - stat.mtimeMs > maxAgeMs) return null;
    noteDaily(opts, sym);
    return tradingDays(sym, JSON.parse(fs.readFileSync(fp, "utf-8")) as YahooPriceData);
  } catch {
    return null;
  }
}

function writeCache(data: YahooPriceData): void {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile(data.ticker), JSON.stringify(data));
  } catch {
    /* cache is best-effort — never fail a request because the cache write failed */
  }
}

// The app's internal symbols use FactSet regional suffixes for non-US listings
// (e.g. "BLND-GB" for a UK/London name). Yahoo Finance uses its own exchange
// suffixes (e.g. "BLND.L"), so an unmapped "-GB" symbol is unknown to Yahoo and
// returns no data — which is why non-US names had no $ ADV / price history.
// Translate to the Yahoo form for the request only; the cache key, the returned
// `ticker`, and error messages stay the internal symbol so callers are
// unaffected.
//
// Countries with more than one venue Yahoo splits by suffix (Korea KOSPI/KOSDAQ,
// India NSE/BSE, Canada TSX/TSXV, Taiwan TWSE/TPEx…) list every candidate;
// fetchYahooPrices tries them in order and keeps the first that returns data.
const YAHOO_EXCHANGE_SUFFIXES: Record<string, string[]> = {
  GB: ["L"], FR: ["PA"], ES: ["MC"], NL: ["AS"],
  JP: ["T"], TW: ["TW", "TWO"], HK: ["HK"], KR: ["KS", "KQ"],
  CA: ["TO", "V"], AU: ["AX"], NZ: ["NZ"],
  DE: ["DE", "F"], IT: ["MI"], SE: ["ST"], CH: ["SW"], DK: ["CO"],
  NO: ["OL"], FI: ["HE"], BE: ["BR"], PT: ["LS"], AT: ["VI"],
  IE: ["IR", "L"], PL: ["WA"], GR: ["AT"], CZ: ["PR"], HU: ["BD"],
  TR: ["IS"], IL: ["TA"], SA: ["SR"], QA: ["QA"], KW: ["KW"], AE: ["AD", "DU"],
  IN: ["NS", "BO"], SG: ["SI"], TH: ["BK"], MY: ["KL"], ID: ["JK"], PH: ["PS"],
  BR: ["SA"], MX: ["MX"], CL: ["SN"], AR: ["BA"], CO: ["CL"], PE: ["LM"],
  ZA: ["JO"], EG: ["CA"],
  // Iceland and Bucharest: FMP doesn't price these Global Universe names (the alert
  // app retired its Bucharest listings, docs/universe-sync-plan.md), Yahoo does.
  IS: ["IC"], RO: ["RO"],
};

/** All candidate Yahoo symbols for an internal symbol, best guess first. */
export function yahooSymbolCandidates(input: string): string[] {
  const sym = resolvePriceSymbol(input);
  const m = sym.match(/^(.+)-([A-Z]{2})$/);
  if (!m) return [sym];
  let base = m[1];
  const cc = m[2];
  // US listings: strip the region and use Yahoo's dash form for share classes
  // (BRK.B-US → BRK-B).
  if (cc === "US") return [base.replace(/\./g, "-")];
  // Mainland China splits by code prefix: 60/68/9 → Shanghai, 0/2/3 → Shenzhen,
  // 4/8 (ex-legacy) → Beijing. Compute rather than probe.
  if (cc === "CN" && /^\d+$/.test(base)) {
    if (/^(60|68|9)/.test(base)) return [`${base}.SS`, `${base}.SZ`];
    if (/^(0|2|3)/.test(base)) return [`${base}.SZ`, `${base}.SS`];
    return [`${base}.BJ`, `${base}.SS`, `${base}.SZ`];
  }
  // Hong Kong codes are zero-padded to 4 digits on Yahoo (700 → 0700.HK).
  if (cc === "HK" && /^\d+$/.test(base)) base = base.padStart(4, "0");
  // Borsa Istanbul: FactSet appends an ".E" equity-class marker (ASELS.E-TR)
  // that Yahoo's ASELS.IS form doesn't carry.
  if (cc === "TR") base = base.replace(/\.E$/, "");
  // Toronto unit trusts: FactSet's AP.UT-CA is AP-UN.TO on Yahoo (and on FMP).
  if (cc === "CA") base = base.replace(/\.UT$/, ".UN");
  const suffixes = YAHOO_EXCHANGE_SUFFIXES[cc];
  if (!suffixes) return [sym];
  // Share classes use a dot in FactSet symbols (INVE.B-SE, NOVO.B-DK, BAM.A-CA)
  // but a dash on Yahoo (INVE-B.ST, NOVO-B.CO, BAM-A.TO).
  base = base.replace(/\./g, "-");
  return suffixes.map((yx) => `${base}.${yx}`);
}

/** True when the internal symbol's country suffix has a Yahoo mapping (or none is needed). */
export function isYahooMappable(sym: string): boolean {
  const m = sym.match(/^(.+)-([A-Z]{2})$/);
  if (!m) return true; // plain symbol — passed through as-is
  return m[2] === "CN" || m[2] === "US" || YAHOO_EXCHANGE_SUFFIXES[m[2]] !== undefined;
}

export function toYahooSymbol(sym: string): string {
  return yahooSymbolCandidates(sym)[0];
}

// ── Incremental refresh ──────────────────────────────────────────────────
// A refresh of a name that already has a cache file asks Yahoo only for the
// bars from TAIL_OVERLAP_DAYS before its last cached bar and merges them in —
// instead of re-downloading the full history back to HISTORY_START (the
// nightly ADV job alone did that for ~9.4k names). The cache file stays a
// FULL history, so every reader (charts, pair-correlation tails, ADV) is
// unaffected. Overlapping bars are compared first: a dividend or split
// re-adjusts every earlier bar, so any mismatch (or too little overlap to
// tell) falls back to one full re-download that rebuilds the history.
const TAIL_OVERLAP_DAYS = 14;
const MIN_OVERLAP_BARS = 2;
const OVERLAP_REL_TOL = 2e-4;

/** Since-boot fetch counters (surfaced by /api/source-health). */
/** redated: files written with UTC days on an exchange where they differ, downloaded again whole. */
/** standIns: bars filled from the alert database, runs left alone because the sources disagree around them, lookups,
 *  and lookups that failed (yahooStandIns.ts). */
const fetchStats = {
  tail: 0, full: 0, tailRejected: 0, redated: 0, bytesTail: 0, bytesFull: 0,
  standIns: { filled: 0, refused: 0, asked: 0, failed: 0 },
  since: new Date().toISOString(),
};
export function yahooFetchStats() {
  return { ...fetchStats, standIns: { ...fetchStats.standIns } };
}

let standInSource: StandInSource | null = alertDbStandInSource;
/** Where stand-ins are filled from (tests); null leaves them as Yahoo sent them. */
export function setStandInSource(source: StandInSource | null): void {
  standInSource = source;
}
/** `data` with its stand-ins filled (yahooStandIns.ts), counted in fetchStats. */
async function withStandIns(data: YahooPriceData, prev: YahooPriceData | null): Promise<YahooPriceData> {
  const r = await fillStandIns(data, prev, standInSource);
  fetchStats.standIns.filled += r.filled;
  fetchStats.standIns.refused += r.refused;
  if (r.asked) fetchStats.standIns.asked++;
  if (r.error) fetchStats.standIns.failed++;
  return r.data;
}

/** Cache read regardless of age — the base an incremental refresh merges onto. */
function readCacheAnyAge(ticker: string): YahooPriceData | null {
  try {
    const d = JSON.parse(fs.readFileSync(cacheFile(ticker), "utf-8")) as YahooPriceData;
    return Array.isArray(d?.dates) && d.dates.length > 0 ? d : null;
  } catch {
    return null;
  }
}

export interface ChartBars {
  dates: string[]; opens: number[]; highs: number[]; lows: number[];
  closes: number[]; adjCloses: number[]; volumes: number[];
  currency?: string;
  /** Response body size, for the fetch counters. */
  bytes: number;
  /** Sessions Yahoo listed with no close (left out of `dates`). Some hours after
   *  the US close Yahoo blanks the day's bar, volume kept, before filling it in
   *  again (seen 2026-12-15 ~02:00 UTC on every US name). */
  gaps?: string[];
  /** When the last bar in `dates` opened, epoch s (Yahoo stamps a daily bar with its session's open). */
  lastOpen?: number;
  /** When that bar's session ends, epoch s, when Yahoo says (its current trading period is that session). */
  lastEnd?: number;
  /** The exchange's time zone, as Yahoo names it. */
  zone?: string;
  /** Reading these bars' days in UTC could give another day than the exchange's own (utcDaysCouldDiffer). */
  utcDaysDiffer?: boolean;
}

// ── Which day a bar is ──────────────────────────────────────────────────
// Yahoo stamps a daily bar with its session's open. The bar's day is read in the exchange's own time zone
// (meta.exchangeTimezoneName). Until 2026-12-16 it was read in UTC. Sydney's 10:00 open is 23:00 UTC the day
// before from October to April, and Auckland's is always the day before. So those bars were dated a day early,
// and a Monday became a Sunday that Charts' date axis dropped. The Price sources report found it: Australia's
// closes sat one day off the alert database's, with Mondays missing on Charts.
const wallFormats = new Map<string, Intl.DateTimeFormat | null>();
function wallFormat(zone: string): Intl.DateTimeFormat | null {
  let f = wallFormats.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    } catch {
      f = null; // a zone this runtime doesn't know
    }
    wallFormats.set(zone, f);
  }
  return f;
}
/** The wall clock in `zone` at `epochSec`, written as if it were UTC (epoch s); null for an unknown zone. */
function wallSecs(epochSec: number, zone: string): number | null {
  const f = wallFormat(zone);
  if (!f) return null;
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(epochSec * 1000))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) / 1000;
}
const utcDay = (epochSec: number) => new Date(epochSec * 1000).toISOString().slice(0, 10);
/** The zone's offset from UTC at `epochSec`, in s: from its name, else Yahoo's offset, else 0. */
function offsetAt(epochSec: number, zone?: string, gmtoffset?: number): number {
  const wall = zone ? wallSecs(epochSec, zone) : null;
  if (wall != null) return wall - epochSec;
  return typeof gmtoffset === "number" && Number.isFinite(gmtoffset) ? gmtoffset : 0;
}

/** The exchange's own day for a bar that opened at `epochSec`: in its time zone, else at Yahoo's offset, else UTC. */
export function exchangeDay(epochSec: number, zone?: string, gmtoffset?: number): string {
  return utcDay(epochSec + offsetAt(epochSec, zone, gmtoffset));
}

/** Whether reading these sessions' days in UTC, as the store did before 2026-12-16, could give another day than
 *  the exchange's own at some time of year. That happens when a session opens before midnight UTC (Sydney in
 *  summer, Auckland always) or after the next one. It is judged from the opens' wall-clock times and the zone's
 *  offset in January and July, so a fetch made in Sydney's winter still says yes. */
export function utcDaysCouldDiffer(opens: readonly number[], zone?: string, gmtoffset?: number): boolean {
  if (!opens.length) return false;
  let first = Infinity, last = -Infinity;
  for (const t of opens) {
    const off = offsetAt(t, zone, gmtoffset);
    if (utcDay(t) !== utcDay(t + off)) return true;
    const tod = (((t + off) % 86400) + 86400) % 86400; // the open's wall-clock time of day
    first = Math.min(first, tod);
    last = Math.max(last, tod);
  }
  const y = new Date().getUTCFullYear();
  const offsets = [0, 6].map((m) => { const p = Date.UTC(y, m, 15, 12) / 1000; return offsetAt(p, zone, gmtoffset); });
  // A session at wall-clock time tod opens tod − offset after midnight UTC of its own day.
  return offsets.some((o) => first - o < 0 || last - o >= 86400);
}

/** A v8 chart result as bars, each on the exchange's own day (exchangeDay). */
export function chartBarsOf(result: any, bytes = 0): ChartBars {
  const timestamps: number[] = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const adj = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
  const zone: string | undefined = typeof result?.meta?.exchangeTimezoneName === "string" && result.meta.exchangeTimezoneName ? result.meta.exchangeTimezoneName : undefined;
  const gmtoffset: number | undefined = typeof result?.meta?.gmtoffset === "number" ? result.meta.gmtoffset : undefined;
  const out: ChartBars = {
    dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [],
    currency: result?.meta?.currency ?? undefined,
    bytes,
    ...(zone ? { zone } : {}),
  };
  const opens: number[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = quote.close?.[i];
    if (timestamps[i] == null) continue;
    opens.push(timestamps[i]);
    const day = exchangeDay(timestamps[i], zone, gmtoffset);
    if (close == null) { // a session with no close yet: see ChartBars.gaps
      (out.gaps ??= []).push(day);
      continue;
    }
    out.lastOpen = timestamps[i];
    out.dates.push(day);
    out.opens.push(quote.open?.[i] ?? close);
    out.highs.push(quote.high?.[i] ?? close);
    out.lows.push(quote.low?.[i] ?? close);
    out.closes.push(close);
    out.adjCloses.push(adj?.[i] ?? close);
    out.volumes.push(quote.volume?.[i] ?? 0);
  }
  out.utcDaysDiffer = utcDaysCouldDiffer(opens, zone, gmtoffset);
  const reg = result?.meta?.currentTradingPeriod?.regular;
  if (out.lastOpen != null && Number.isFinite(reg?.start) && Number.isFinite(reg?.end) && out.lastOpen >= reg.start - 3600 && out.lastOpen <= reg.end) out.lastEnd = reg.end;
  return out;
}

/** One v8 chart request from `period1` (epoch s) to now, parsed to bars. */
async function fetchChart(sym: string, period1: number): Promise<ChartBars> {
  const period2 = Math.floor(Date.now() / 1000);
  // Request Yahoo with its own exchange-suffix form (e.g. BLND-GB → BLND.L);
  // the cache and returned data stay keyed on the internal `sym`. Ambiguous
  // markets list several candidate suffixes — try each until one returns data,
  // treating a notFound only as final after the last candidate.
  const candidates = yahooSymbolCandidates(sym);
  let json: any = null;
  let bytes = 0;
  let lastErr: any = null;
  for (let ci = 0; ci < candidates.length; ci++) {
    const url =
      `${CHART_BASE}/${encodeURIComponent(candidates[ci])}` +
      `?period1=${period1}&period2=${period2}` +
      `&interval=1d&includePrePost=false&events=div%2Csplit&includeAdjustedClose=true`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(15_000), // a silent Yahoo must not hang its caller
      headers: {
        // Yahoo rate-limits/blocks requests without a browser-like User-Agent.
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        Accept: "application/json",
      },
    });
    // Parse the body even on a non-2xx status: Yahoo returns a chart.error
    // ("Not Found · No data found, symbol may be delisted") for delisted/unknown
    // symbols, usually with a 404. We want that specific signal — flagged as
    // `notFound` — so callers can tell "delisted" apart from a transient failure.
    const text = await resp.text().catch(() => "");
    bytes += text.length;
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* non-JSON body */ }
    const chartErr = body?.chart?.error;
    if (chartErr) {
      const err: any = new Error(chartErr.description || chartErr.code || `Yahoo error for ${sym}`);
      if (/not\s*found|delisted/i.test(`${chartErr.code ?? ""} ${chartErr.description ?? ""}`)) {
        err.notFound = true;
        lastErr = err;
        continue; // unknown on this venue — try the next candidate suffix
      }
      throw err;
    }
    if (!resp.ok) {
      throw new Error(`Yahoo chart API returned HTTP ${resp.status} for ${sym}`);
    }
    json = body;
    break;
  }
  if (json == null) throw lastErr ?? new Error(`No Yahoo data for ${sym}`);
  return chartBarsOf(json?.chart?.result?.[0], bytes);
}

const relDiff = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9);

/** A daily bar's close is taken as final this long after its session ended (Yahoo's
 *  closing-auction fixes are in by then)... */
const SETTLE_SECS = 30 * 60;
/** ...or, when Yahoo doesn't say when it ends, this long after it opened: every regular
 *  session is shorter (US 6.5 h, so 6:30 PM New York; Europe ends 30 min before it,
 *  ASX and Tokyo hours before). */
const FINAL_AFTER_SECS = 9 * 3600;

/** The newest bar of `b` whose session had ended at `nowMs`: the last one once it has
 *  settled (above), or once a later session exists; else the one before it. */
export function finalThroughOf(b: Pick<ChartBars, "dates" | "gaps" | "lastOpen" | "lastEnd">, nowMs: number): string | undefined {
  const n = b.dates.length;
  if (!n) return undefined;
  const last = b.dates[n - 1];
  const later = (b.gaps ?? []).some((d) => d > last);
  const doneAt = b.lastEnd != null ? b.lastEnd + SETTLE_SECS : b.lastOpen != null ? b.lastOpen + FINAL_AFTER_SECS : null;
  if (later || (doneAt != null && nowMs >= doneAt * 1000)) return last;
  return n > 1 ? b.dates[n - 2] : undefined;
}

/** Tail bars merged onto `prev`, or null when the overlap says history moved
 *  (dividend / split re-adjustment) or can't be checked: the caller goes full.
 *  The tail replaces `prev` from its first date on, except that a finished bar
 *  `prev` already holds is never given up for one Yahoo lists with no close
 *  (ChartBars.gaps): the store must not go back a day. A bar cached mid-session
 *  isn't kept that way; it stays out until Yahoo has its close. */
export function mergeTail(sym: string, prev: YahooPriceData, tail: ChartBars, nowMs: number): YahooPriceData | null {
  if (tail.dates.length === 0) return null;
  const lastDate = prev.dates[prev.dates.length - 1];
  const prevIdx = new Map<string, number>();
  for (let i = 0; i < prev.dates.length; i++) prevIdx.set(prev.dates[i], i);
  // Compare overlap bars, skipping the newest cached bar — it may have been an
  // intraday partial when cached and legitimately differ now.
  // A day `prev` took from the alert database differs from Yahoo's stand-in for it by design (yahooStandIns.ts).
  const filled = new Set(prev.fromAlerts ?? []);
  let compared = 0;
  for (let i = 0; i < tail.dates.length; i++) {
    const d = tail.dates[i];
    if (d >= lastDate || filled.has(d)) continue;
    const j = prevIdx.get(d);
    if (j === undefined) continue;
    if (relDiff(tail.closes[i], prev.closes[j]) > OVERLAP_REL_TOL) return null;
    if (relDiff(tail.adjCloses[i], prev.adjCloses?.[j] ?? prev.closes[j]) > OVERLAP_REL_TOL) return null;
    compared++;
  }
  if (compared < MIN_OVERLAP_BARS) return null;
  // Keep cached bars before the tail's first date; the tail replaces the rest
  // (heals revised recent bars, replaces a cached intraday partial).
  const cut = tail.dates[0];
  let keep = 0;
  while (keep < prev.dates.length && prev.dates[keep] < cut) keep++;
  const head: YahooPriceData = {
    ticker: sym,
    dates: prev.dates.slice(0, keep), opens: prev.opens.slice(0, keep), highs: prev.highs.slice(0, keep), lows: prev.lows.slice(0, keep),
    closes: prev.closes.slice(0, keep), adjCloses: (prev.adjCloses ?? prev.closes).slice(0, keep), volumes: prev.volumes.slice(0, keep),
    fetchedAt: "", currency: tail.currency ?? prev.currency,
  };
  return withHeldBars(prev, tail, nowMs, head);
}

/** `bars` (after `head`, if given) as a cache file, plus each finished bar of `prev`
 *  on a session `bars` lists with no close (mergeTail). A held bar's adjusted close
 *  takes the adjustment of the newest fresh bar before it. */
function withHeldBars(prev: YahooPriceData | null, bars: ChartBars, nowMs: number, head?: YahooPriceData): YahooPriceData {
  type Row = { d: string; o: number; h: number; l: number; c: number; a: number; v: number };
  const rows: Row[] = bars.dates.map((d, i) => ({ d, o: bars.opens[i], h: bars.highs[i], l: bars.lows[i], c: bars.closes[i], a: bars.adjCloses[i], v: bars.volumes[i] }));
  const blank = new Set(bars.gaps ?? []), have = new Set(bars.dates);
  let held: string | undefined;
  if (prev?.finalThrough && blank.size) {
    for (let j = 0; j < prev.dates.length; j++) {
      const d = prev.dates[j];
      if (d < bars.dates[0] || have.has(d) || !blank.has(d) || d > prev.finalThrough) continue;
      let k = rows.length - 1;
      while (k >= 0 && rows[k].d > d) k--;
      const f = k >= 0 && rows[k].c > 0 ? rows[k].a / rows[k].c : 1;
      rows.push({ d, o: prev.opens[j], h: prev.highs[j], l: prev.lows[j], c: prev.closes[j], a: prev.closes[j] * f, v: prev.volumes[j] });
      held = d;
    }
    rows.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
  }
  const fresh = finalThroughOf(bars, nowMs);
  const finalThrough = held && (!fresh || held > fresh) ? held : fresh;
  const h = head ?? { dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [] };
  return {
    ticker: head?.ticker ?? prev?.ticker ?? "",
    dates: [...h.dates, ...rows.map((r) => r.d)],
    opens: [...h.opens, ...rows.map((r) => r.o)],
    highs: [...h.highs, ...rows.map((r) => r.h)],
    lows: [...h.lows, ...rows.map((r) => r.l)],
    closes: [...h.closes, ...rows.map((r) => r.c)],
    adjCloses: [...h.adjCloses, ...rows.map((r) => r.a)],
    volumes: [...h.volumes, ...rows.map((r) => r.v)],
    fetchedAt: new Date(nowMs).toISOString(),
    currency: head?.currency ?? bars.currency ?? prev?.currency,
    ...(finalThrough ? { finalThrough } : {}),
    exchangeDays: true,
  };
}

/** A full download as a cache file, keeping `prev`'s finished bars Yahoo has blanked (mergeTail). */
export function fullFromBars(sym: string, prev: YahooPriceData | null, bars: ChartBars, nowMs: number): YahooPriceData {
  return { ...withHeldBars(prev, bars, nowMs), ticker: sym };
}

/** The bars from TAIL_OVERLAP_DAYS before `prev`'s last one (an incremental refresh). */
async function fetchTail(sym: string, prev: YahooPriceData): Promise<ChartBars> {
  const lastDate = prev.dates[prev.dates.length - 1];
  const fromMs = Date.parse(`${lastDate}T00:00:00Z`) - TAIL_OVERLAP_DAYS * 86400000;
  const tail = await fetchChart(sym, Math.floor(fromMs / 1000));
  fetchStats.bytesTail += tail.bytes;
  return tail;
}

/** Whether `prev`'s dates can't be trusted next to `bars`: written with UTC days (before 2026-12-16) on an
 *  exchange where those differ from its own. Such a file is downloaded again whole and nothing of it is kept. */
export function datedInUtc(prev: YahooPriceData | null, bars: ChartBars): boolean {
  return !!prev && !prev.exchangeDays && !!bars.utcDaysDiffer;
}

/**
 * Fetch daily OHLCV + adjusted close history for a ticker from Yahoo Finance.
 * Results are cached on disk for CACHE_TTL_MS unless `forceRefresh` is set.
 * A stale/forced refresh of a cached name only downloads the recent tail (see
 * refreshTail); `opts.full` forces a complete re-download (manual repair).
 */
export async function fetchYahooPrices(
  ticker: string,
  forceRefresh = false,
  opts: YahooOpts = {},
): Promise<YahooPriceData> {
  const sym = resolvePriceSymbol(ticker);
  if (!sym) throw new Error("ticker is required");
  if (asksStore(opts)) {
    const stored = fromStore(ticker, sym) ?? (await keptFromStore(ticker, sym));
    if (stored) return stored;
  }
  if (yahooIsOff()) throw asksStore(opts) ? noPrices(ticker, sym) : new Error(YAHOO_OFF);
  noteDaily(opts, sym);

  if (!forceRefresh && !opts.full) {
    const cached = readCache(sym);
    if (cached) return tradingDays(sym, cached);
  }

  const prev = readCacheAnyAge(sym);
  let redate = false;
  if (!opts.full && prev) {
    const tail = await fetchTail(sym, prev).catch(() => null);
    if (tail && datedInUtc(prev, tail)) redate = true;
    else {
      const merged = tail ? mergeTail(sym, prev, tail, Date.now()) : null;
      if (merged) {
        fetchStats.tail++;
        const done = await withStandIns(merged, prev);
        writeCache(done);
        return tradingDays(sym, done);
      }
      fetchStats.tailRejected++;
    }
  }

  const bars = await fetchChart(sym, Math.floor(new Date(HISTORY_START).getTime() / 1000));
  fetchStats.full++;
  fetchStats.bytesFull += bars.bytes;
  if (bars.dates.length === 0) {
    throw new Error(`No price data returned for ${sym}`);
  }
  if (datedInUtc(prev, bars)) redate = true;
  if (redate) fetchStats.redated++;
  const base = redate ? null : prev;
  const data = await withStandIns(fullFromBars(sym, base, bars, Date.now()), base);
  writeCache(data);
  return tradingDays(sym, data);
}

// Live Yahoo requests from page traffic go through one queue, so a cold group of
// several hundred names is a steady trickle rather than a burst. Cache hits
// never wait; the nightly job paces itself.
const MAX_LIVE_FETCHES = 4;
const LIVE_FETCH_TIMEOUT_MS = 20_000;
let liveFetches = 0;
const fetchWaiters: (() => void)[] = [];
// Names Yahoo just failed on (dead listings, unknown codes) aren't retried on
// every group run, which would spend the queue on them.
const MISS_TTL_MS = 6 * 60 * 60 * 1000;
// Kept on disk: a restart used to forget them, and the first group run after it
// spent minutes re-asking Yahoo about dead names.
const MISS_FILE = path.join(CACHE_DIR, "_misses.json");
const recentMisses = new Map<string, number>();
let missesLoaded = false;
let missSaveTimer: NodeJS.Timeout | null = null;
function loadMisses(): void {
  if (missesLoaded) return;
  missesLoaded = true;
  try {
    const saved = JSON.parse(fs.readFileSync(MISS_FILE, "utf-8")) as Record<string, number>;
    const now = Date.now();
    for (const [sym, at] of Object.entries(saved)) if (now - at < MISS_TTL_MS) recentMisses.set(sym, at);
  } catch { /* none saved yet */ }
}
function saveMissesSoon(): void {
  if (missSaveTimer) return;
  missSaveTimer = setTimeout(() => {
    missSaveTimer = null;
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(MISS_FILE, JSON.stringify(Object.fromEntries(recentMisses)));
    } catch { /* memory still has them */ }
  }, 30_000);
  missSaveTimer.unref?.();
}
export async function fetchYahooPricesPaced(ticker: string): Promise<YahooPriceData> {
  const sym = resolvePriceSymbol(ticker);
  const stored = fromStore(ticker, sym) ?? (await keptFromStore(ticker, sym));
  if (stored) return stored;
  if (yahooIsOff()) throw noPrices(ticker, sym);
  const cached = readCache(sym);
  if (cached) {
    noteYahoo("daily", sym);
    return tradingDays(sym, cached);
  }
  loadMisses();
  const missedAt = recentMisses.get(sym);
  if (missedAt && Date.now() - missedAt < MISS_TTL_MS) throw new Error(`No recent data for ${sym}`);
  if (liveFetches >= MAX_LIVE_FETCHES) await new Promise<void>((res) => fetchWaiters.push(res));
  else liveFetches++;
  // A request Yahoo never answers must not hold a slot, or four of them would
  // stop every later cold name.
  let timer: NodeJS.Timeout | undefined;
  try {
    const data = await Promise.race([
      fetchYahooPrices(ticker),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Yahoo timed out for ${ticker}`)), LIVE_FETCH_TIMEOUT_MS);
      }),
    ]);
    recentMisses.delete(sym);
    return data;
  } catch (e) {
    if (recentMisses.size > 20_000) recentMisses.clear();
    recentMisses.set(sym, Date.now());
    saveMissesSoon();
    throw e;
  } finally {
    clearTimeout(timer);
    const next = fetchWaiters.shift();
    if (next) next();
    else liveFetches--;
  }
}

/** Clear the on-disk Yahoo price cache. */
export function clearCache(): void {
  try {
    fs.rmSync(CACHE_DIR, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
