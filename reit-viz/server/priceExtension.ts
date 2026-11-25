// Price extension: keep every workbook ticker's daily prices — and the
// multiples / yields built on price — current between REITS.xlsm uploads,
// from Yahoo daily bars.
//
// Persisted, append-only, reversible:
//   - Only trading days AFTER the workbook's last date are added (to
//     dates.json and the tail of each ticker file). Nothing on or before the
//     workbook's last date is ever changed.
//   - The extension is stripped (a plain truncation back to the workbook axis)
//     before ANY other data write — uploads, merges, wipes, migrations — via the
//     write lock's before-write hook, so those always work on pure workbook
//     data. It is re-applied after the write finishes.
//   - State lives in DATA_DIR/price-extension.json.
//
// What is extended, per ticker:
//   - open/high/low/close: Yahoo bar × k, where k = workbook close ÷ Yahoo
//     close over the last ~20 shared days. The ratio must be steady (≤ 1.5 %
//     spread), so a wrong symbol, a pence/pound unit gap or a dividend-adjusted
//     series is caught and the ticker is skipped rather than extended badly.
//   - price-numerator multiples ("P/…": P/FFO, P/AFFO, P/E, P/S …):
//     last value × close_t / close_then (the estimate is held constant — the
//     same as recomputing with the last estimate, and consistent with the
//     Bloomberg-calculated values the workbook carries).
//   - price-denominator yields (Dividend / FFO / AFFO / Earnings yields):
//     last value × close_then / close_t.
//   - 1M/3M/6M/1Y price change, 52-week high/low, % off 52-week high/low:
//     rebuilt from the extended bars with the workbook's conventions.
//   - EV-based multiples, Enterprise Value, PEG, volumes, implied cap rate:
//     left empty on the new days (they need more than price).
//   - everything else that is a DAILY series at the workbook's end (estimates,
//     guidance, ratings, short interest …): carried at its last workbook value,
//     "as of the workbook". Without this the shared freshness rule (63 trading
//     days) would blank every estimate once prices run 3 months past an upload.
//     Sparse/event series are left alone.
//   - workbook rows that aren't closing prices (saved before the close or during
//     the session) are overlaid with Yahoo's bar, originals kept and put back by
//     the strip: see server/priceOverlay.ts.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { rleDecode, rleEncode, type RleArray } from "./realign";
import { onBeforeDataWrite, onDataWritten, withDataWrite, yieldToLoop } from "./dataWriteLock";
import { DATA_MODES, getActiveMode, type DataMode } from "./dataMode";
import { fetchYahooPrices, type YahooPriceData } from "./yahooPrices";
import { findBadDates, overlayName, restoreCells, type Dense, type NameSeries, type OverlayCell, type OverlayFile } from "./priceOverlay";

const LABEL = "price-extension";
const OHLC = ["open", "high", "low", "close"] as const;
// "P/FFO FY2", "P/E (FY1)", "P / NAV", "P / EPRA Earnings (FY1)", "P / Tangible book value …"
const PRICE_NUMERATOR = (m: string) => /^P\s*\//.test(m);
// "Dividend Yield (FY1)", "FFO Yield FY2", "FCF/P (LTM)" …
const PRICE_DENOMINATOR = (m: string) => /^(Dividend Yield|FFO Yield|AFFO Yield|FFO\/AFFO Yield|Earnings Yield|FCF Yield|FCF\/P)\b/i.test(m);
// Price- or volume-dependent series this job can't rebuild exactly: left empty on new days.
const PRICE_DEPENDENT = (m: string) =>
  /^(EV\/|FCF\/EV|Enterprise Value|PEG|\d+M Avg Daily|Dollar Volume|Volume|Implied cap rate|HV )/i.test(m);
// Price statistics rebuilt from the extended bars with the workbook's own
// conventions (checked against it: exact): N-month change = close vs the last
// close on/before the same calendar day N months back, in percent; 52-week
// high/low = max high / min low over 252 bars; % off = close ÷ that − 1 (fraction).
const PRICE_CHG = /^(\d+)([MY]) Price Chg%$/;
const PRICE_STATS = new Set(["52wk High", "52wk Low", "% off 52wk High", "% off 52wk Low"]);
/** A carried series must be daily near the end: at least this many of the last 20 workbook bars set. */
const CARRY_MIN_DENSITY = 15;
/** A multiple whose last value is older than this (bars before the last close) is not extended. */
const MAX_METRIC_LAG = 10;
// A name Yahoo no longer knows ("No data found, symbol may be delisted") whose
// workbook closes also stopped this many trading days ago is delisted or merged
// away: it is added to the mode's "workbook" exclusions so no page shows it.
// Anything less certain (closes stopped but Yahoo still answers, a failed sheet
// refresh, a bad price ratio) stays a Series Health flag with an Exclude button.
const AUTO_EXCLUDE_LAG = 20;

function autoExclude(dir: string, skipped: Record<string, string>, n: number, wbDates: string[], prev: Record<string, string>): Record<string, string> {
  const out = { ...prev };
  const file = path.join(dir, "excluded-tickers.json");
  let map: Record<string, string[]> = {};
  try { map = readJson(file); if (!map || typeof map !== "object" || Array.isArray(map)) map = {}; } catch { map = {}; }
  const list = new Set((map.workbook ?? []).map((t) => String(t).toUpperCase()));
  const added: string[] = [];
  for (const [t, why] of Object.entries(skipped)) {
    if (!/delisted|no data found/i.test(why) || list.has(t.toUpperCase())) continue;
    let lastIdx = -1;
    try {
      const raw: Record<string, RleArray> = readJson(path.join(tickersDir(dir), `${t}.json`));
      if (Array.isArray(raw.close)) { const close = rleDecode(raw.close, n); lastIdx = n - 1; while (lastIdx >= 0 && close[lastIdx] == null) lastIdx--; }
    } catch { continue; }
    if (lastIdx < 0 || n - 1 - lastIdx < AUTO_EXCLUDE_LAG) continue;
    list.add(t.toUpperCase());
    added.push(t);
    out[t] = `${why} · workbook closes end ${wbDates[lastIdx]} · hidden ${new Date().toISOString().slice(0, 10)}`;
  }
  if (added.length) {
    map.workbook = [...list];
    writeAtomic(file, JSON.stringify(map, null, 2));
    console.log(`[price-extension] auto-excluded ${added.join(", ")} (delisted on Yahoo, closes stopped ≥ ${AUTO_EXCLUDE_LAG} days ago)`);
  }
  return out;
}
const ANCHOR_DAYS = 20;
const MAX_K_SPREAD = 0.015;
/** A day this far off the window's median ratio is a stray, as long as no more than MAX_STRAY_DAYS are. */
const STRAY_K = 0.003;
const MAX_STRAY_DAYS = 2;
const CONCURRENCY = 6;

export interface ExtensionState {
  state: "clean" | "extended";
  /** dates.json length / last date of the pure workbook axis. */
  workbookLen?: number;
  workbookLastDate?: string;
  /** Total dates.json length / last date with the extension in place. */
  totalLen?: number;
  extendedThrough?: string;
  appliedAt?: string;
  extended?: number;
  skipped?: Record<string, string>;
  /** Names this mode hid automatically (ticker → why), see autoExclude(). */
  autoExcluded?: Record<string, string>;
  /** Fingerprint of the Yahoo bars this extension was built from. */
  yahooSig?: string;
  /** Workbook rows overlaid with Yahoo's bar (server/priceOverlay.ts). */
  overlay?: { dates: string[]; names: number; cells: number };
  lastRun?: { at: string; ok: boolean; message: string };
}

export interface PriceExtensionOpts {
  /** The data folder of a mode (default: the active mode). */
  dataDir: (mode?: DataMode) => string;
  /** Called after dates.json changes (routes.ts datesCache = null). */
  invalidate: () => void;
  /** Called under the write lock once the extension is on disk (and on a run
   *  that found it already intact), with the extension's appliedAt: the
   *  fundamentals projection re-stamps prints that fall inside the extension
   *  window. Every other data write strips the extension first, so a
   *  projection run by an upload only sees the bare workbook axis — without
   *  this hook a print dated after the workbook's last date never lands. */
  afterExtend?: (dir: string, appliedAt: string) => Promise<void>;
}

let opts: PriceExtensionOpts | null = null;
let running: Promise<string> | null = null;
let rerunTimer: ReturnType<typeof setTimeout> | null = null;

const stateFile = (dir: string) => path.join(dir, "price-extension.json");
const overlayFile = (dir: string) => path.join(dir, "price-overlay.json");
function readOverlay(dir: string): OverlayFile | null {
  try { const o = JSON.parse(fs.readFileSync(overlayFile(dir), "utf8")); return o && typeof o.cells === "object" ? o : null; } catch { return null; }
}
/** How a price-based value on an overlaid row moves when its close moves by the factor f. */
function rescaleOnRow(m: string, v: number, f: number): number | undefined {
  if (PRICE_NUMERATOR(m)) return v * f;
  if (PRICE_DENOMINATOR(m)) return v / f;
  if (PRICE_CHG.test(m)) return ((1 + v / 100) * f - 1) * 100;
  if (m === "% off 52wk High" || m === "% off 52wk Low") return (1 + v) * f - 1;
  return undefined;
}
const datesFile = (dir: string) => path.join(dir, "dates.json");
const tickersDir = (dir: string) => path.join(dir, "tickers");

export function readExtensionState(dataDir = opts?.dataDir()): ExtensionState {
  if (!dataDir) return { state: "clean" };
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, "price-extension.json"), "utf8")); } catch { return { state: "clean" }; }
}
function writeState(dir: string, s: ExtensionState): void {
  writeAtomic(stateFile(dir), JSON.stringify(s, null, 1));
}
function writeAtomic(file: string, body: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}
const readJson = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

/** Truncate dates.json and every ticker file back to the workbook axis, and put back the
 *  workbook's values on overlaid rows. Caller holds the write lock. Returns false when the files
 *  don't look like our extension (then only overlaid values are put back and the state is reset). */
async function stripInPlace(dir: string): Promise<boolean> {
  const st = readExtensionState(dir);
  const ov = readOverlay(dir);
  const extended = st.state === "extended" && !!st.workbookLen;
  if (!extended && !ov) return true;
  const dates: string[] = readJson(datesFile(dir));
  const mismatch = extended && (dates.length !== st.totalLen || dates[st.workbookLen! - 1] !== st.workbookLastDate);
  if (mismatch) console.warn(`[price-extension] dates.json doesn't match the recorded extension (len ${dates.length} vs ${st.totalLen}); leaving files as they are`);
  const truncate = extended && !mismatch;
  const n = truncate ? st.workbookLen! : dates.length;
  // dates first: readers decode every array to dates.length, so longer
  // ticker arrays during the next step are harmless.
  if (truncate) { writeAtomic(datesFile(dir), JSON.stringify(dates.slice(0, n))); opts!.invalidate(); }
  // An overlaid value goes back only where the file still holds it, so this is safe on any axis.
  const at = new Map(dates.slice(0, n).map((d, i) => [d, i]));
  for (const f of fs.readdirSync(tickersDir(dir))) {
    if (!f.endsWith(".json")) continue;
    const cells = ov?.cells[f.slice(0, -5)];
    if (!truncate && !cells?.length) continue;
    const fp = path.join(tickersDir(dir), f);
    let raw: Record<string, RleArray>;
    try { raw = readJson(fp); } catch { continue; }
    const dense: Record<string, Dense> = {};
    for (const m of new Set(cells?.map((c) => c.m))) if (Array.isArray(raw[m])) dense[m] = rleDecode(raw[m], n);
    if (cells?.length) restoreCells(dense, at, cells);
    const out: Record<string, RleArray> = {};
    for (const [m, arr] of Object.entries(raw)) {
      out[m] = !Array.isArray(arr) ? arr : dense[m] ? rleEncode(dense[m]) : truncate ? rleEncode(rleDecode(arr, n)) : arr;
    }
    writeAtomic(fp, JSON.stringify(out));
    await yieldToLoop();
  }
  if (ov) fs.rmSync(overlayFile(dir), { force: true });
  if (mismatch) {
    writeState(dir, { ...st, state: "clean", overlay: undefined, lastRun: { at: new Date().toISOString(), ok: false, message: "extension state mismatch — reset without stripping" } });
    return false;
  }
  writeState(dir, { ...st, state: "clean", overlay: undefined });
  return true;
}

/** True on a row that only repeats the previous close (no open/high/low though the day before has
 *  them): a workbook saved before that day's close. Not a price, so it says nothing about the scale. */
export function isPlaceholderRow(close: (number | null)[], ohl: (number | null)[][], i: number): boolean {
  return i > 0 && close[i] != null && close[i] === close[i - 1]
    && ohl.length > 0 && ohl.every((a) => a[i] == null) && ohl.some((a) => a[i - 1] != null);
}

/** Workbook close ÷ Yahoo close over the last shared days; an error when unsteady.
 *  Placeholder rows are left out, and so are up to 2 stray days (a row captured during the
 *  trading day) when every other day agrees; anything wider is refused as before. */
export function anchorK(wbDates: string[], wbClose: (number | null)[], lastIdx: number, y: Pick<YahooPriceData, "dates" | "closes">, ohl: (number | null)[][] = []): { k: number; at: number } | { error: string } {
  const yIdx = new Map(y.dates.map((d, i) => [d, i]));
  let ks: { k: number; i: number }[] = [];
  for (let i = lastIdx; i >= 0 && ks.length < ANCHOR_DAYS; i--) {
    const c = wbClose[i];
    const yi = yIdx.get(wbDates[i]);
    if (c == null || yi == null || !(y.closes[yi] > 0) || isPlaceholderRow(wbClose, ohl, i)) continue;
    ks.push({ k: c / y.closes[yi], i });
  }
  if (ks.length < 5) return { error: "too few shared days with Yahoo" };
  const med = [...ks].sort((a, b) => a.k - b.k)[ks.length >> 1].k;
  const agree = ks.filter((x) => Math.abs(x.k / med - 1) <= STRAY_K);
  if (ks.length >= 10 && ks.length - agree.length <= MAX_STRAY_DAYS) ks = agree;
  const lo = Math.min(...ks.map((x) => x.k)), hi = Math.max(...ks.map((x) => x.k));
  if (hi / lo - 1 > MAX_K_SPREAD) return { error: `workbook vs Yahoo price ratio not steady (${lo.toFixed(4)}–${hi.toFixed(4)})` };
  return { k: ks[0].k, at: ks[0].i };
}

async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** Part of the fingerprint: bump it when the rules change, so the next run rebuilds. */
const RULES = "anchor-v2+overlay-v1";
/** Fingerprint of the Yahoo bars an extension is built from: every bar after
 *  `wbLast` (minus the zero-volume phantom "today" row) and the anchor window. */
function yahooSignature(yahoo: Map<string, YahooPriceData | string>, wbLast: string): string {
  const h = crypto.createHash("sha1");
  h.update(`${RULES};`);
  for (const t of [...yahoo.keys()].sort()) {
    const y = yahoo.get(t)!;
    if (!y || typeof y === "string") { h.update(`${t}|-;`); continue; }
    let end = y.dates.length;
    if (end > 0 && y.volumes[end - 1] === 0) end--;
    h.update(`${t}|`);
    // …plus the anchor window before it (the workbook/Yahoo scale factor k
    // reads the last ~ANCHOR_DAYS shared closes on or before wbLast).
    let first = y.dates.findIndex((d) => d > wbLast);
    if (first < 0) first = end;
    for (let i = Math.max(0, first - ANCHOR_DAYS - 10); i < end; i++) {
      if (y.dates[i] > wbLast || i < first) h.update(`${y.dates[i]}:${y.opens[i]}:${y.highs[i]}:${y.lows[i]}:${y.closes[i]}:${y.volumes[i]},`);
    }
    h.update(";");
  }
  return h.digest("hex");
}

/** Fetch Yahoo (no lock), then under the lock: strip, extend, write. */
async function runOnce(force: boolean, mode?: DataMode): Promise<string> {
  const dir = opts!.dataDir(mode);
  const files = fs.readdirSync(tickersDir(dir)).filter((f) => f.endsWith(".json"));
  const tickers = files.map((f) => f.slice(0, -5));
  const yahoo = new Map<string, YahooPriceData | string>();
  await mapLimit(tickers, CONCURRENCY, async (t) => {
    try { yahoo.set(t, await fetchYahooPrices(t, force)); } catch (e: any) { yahoo.set(t, e?.message ?? String(e)); }
  });

  // Same Yahoo bars as the extension already on disk → leave it. Re-applying
  // identical bars still rewrites every ticker file, which throws away every
  // warm scan (the cache signature is file mtimes) and holds the write lock
  // ~40 s — after every restart and at the 06:30 catch-up, for nothing.
  {
    const st = readExtensionState(dir);
    let axis: string[] = [];
    try { axis = readJson(datesFile(dir)); } catch { /* fall through to a full run */ }
    const intact = st.state === "extended" && !!st.workbookLastDate && axis.length === st.totalLen && axis[axis.length - 1] === st.extendedThrough;
    if (intact && st.yahooSig && st.yahooSig === yahooSignature(yahoo, st.workbookLastDate!)) {
      const message = `up to date through ${st.extendedThrough} (no new Yahoo bars)`;
      writeState(dir, { ...st, lastRun: { at: new Date().toISOString(), ok: true, message } });
      // a projection that ran on the stripped axis since this extension was applied is re-done on the extended one
      if (opts!.afterExtend && st.appliedAt) await withDataWrite(`${LABEL}:project`, () => opts!.afterExtend!(dir, st.appliedAt!));
      return message;
    }
  }

  return withDataWrite(`${LABEL}:extend`, async () => {
    // The data mode was switched while Yahoo was fetching: these bars are for
    // the other dataset's names. The switch schedules a fresh run.
    if (opts!.dataDir(mode) !== dir) return "skipped: data mode switched during the run";
    await stripInPlace(dir);
    const wbDates: string[] = readJson(datesFile(dir));
    const n = wbDates.length;
    const wbLast = wbDates[n - 1];
    const today = new Date().toISOString().slice(0, 10);
    const skipped: Record<string, string> = {};
    type Plan = { ticker: string; file: string; raw: Record<string, RleArray>; k: number; lastIdx: number; bars: Map<string, number> };
    const plans: Plan[] = [];
    const dateCount = new Map<string, number>();

    // Rows that aren't closing prices: find them across every name first (closes only).
    const series: NameSeries[] = [];
    for (const t of tickers) {
      const y = yahoo.get(t);
      if (!y || typeof y === "string") continue;
      try { const raw = readJson(path.join(tickersDir(dir), `${t}.json`)); if (Array.isArray(raw.close)) series.push({ close: rleDecode(raw.close, n), yahoo: y }); } catch { /* unreadable: skipped below */ }
      await yieldToLoop();
    }
    const { bad } = findBadDates(series, wbDates);
    series.length = 0;
    const overlay: Record<string, OverlayCell[]> = {};
    const overlaid = new Map<string, { fp: string; raw: Record<string, RleArray> }>();

    for (const t of tickers) {
      const y = yahoo.get(t);
      if (!y || typeof y === "string") { skipped[t] = `Yahoo: ${y ?? "no data"}`; continue; }
      const fp = path.join(tickersDir(dir), `${t}.json`);
      let raw: Record<string, RleArray>;
      try { raw = readJson(fp); } catch { skipped[t] = "unreadable ticker file"; continue; }
      if (!Array.isArray(raw.close)) { skipped[t] = "no close series"; continue; }
      if (bad.size) {
        const dense: Record<string, Dense> = {};
        for (const [m, arr] of Object.entries(raw)) if (Array.isArray(arr)) dense[m] = rleDecode(arr, n);
        const cells = overlayName(dense, wbDates, y, bad, rescaleOnRow);
        if (cells.length) {
          for (const m of new Set(cells.map((c) => c.m))) raw[m] = rleEncode(dense[m]);
          overlay[t] = cells;
          overlaid.set(t, { fp, raw });
        }
      }
      const close = rleDecode(raw.close, n);
      let lastIdx = n - 1;
      while (lastIdx >= 0 && close[lastIdx] == null) lastIdx--;
      if (lastIdx < 0) { skipped[t] = "no workbook closes"; continue; }
      if (lastIdx < n - 1 - MAX_METRIC_LAG) { skipped[t] = `workbook closes stop at ${wbDates[lastIdx]}`; continue; }
      const ohl = OHLC.filter((m) => m !== "close" && Array.isArray(raw[m])).map((m) => rleDecode(raw[m], n));
      const a = anchorK(wbDates, close, lastIdx, y, ohl);
      if ("error" in a) { skipped[t] = a.error; continue; }
      // Tail bars strictly after the workbook's last date, up to today; a
      // zero-volume LAST bar is Yahoo's phantom "today" row.
      const bars = new Map<string, number>();
      let end = y.dates.length;
      if (end > 0 && y.volumes[end - 1] === 0) end--;
      for (let i = 0; i < end; i++) {
        const d = y.dates[i];
        if (d > wbLast && d <= today) { bars.set(d, i); dateCount.set(d, (dateCount.get(d) ?? 0) + 1); }
      }
      if (!bars.size) { skipped[t] = "no Yahoo bars after the workbook date"; continue; }
      plans.push({ ticker: t, file: fp, raw, k: a.k, lastIdx, bars });
    }

    const autoExcluded = autoExclude(dir, skipped, n, wbDates, readExtensionState(dir).autoExcluded ?? {});

    // The overlay's record goes down before the values it records: a value the strip finds
    // unchanged is put back, one never written is simply not there.
    const overlayInfo = overlaid.size
      ? { dates: [...bad].filter((d) => Object.values(overlay).some((cs) => cs.some((c) => c.d === d))).sort(), names: overlaid.size, cells: Object.values(overlay).reduce((a, cs) => a + cs.length, 0) }
      : undefined;
    if (overlayInfo) writeAtomic(overlayFile(dir), JSON.stringify({ dates: overlayInfo.dates, cells: overlay } satisfies OverlayFile));
    const planned = new Set(plans.map((p) => p.ticker));
    const flushOverlay = async (all: boolean) => {
      for (const [t, o] of overlaid) if (all || !planned.has(t)) { writeAtomic(o.fp, JSON.stringify(o.raw)); await yieldToLoop(); }
    };
    const overlayMsg = overlayInfo ? `; ${overlayInfo.dates.length} workbook rows set to Yahoo's bar (${overlayInfo.dates.join(", ")})` : "";

    // New axis days: those at least a quarter of the extended names traded
    // (drops a lone foreign holiday bar / stray row).
    const minCount = Math.max(1, Math.ceil(plans.length * 0.25));
    const ext = [...dateCount.entries()].filter(([, c]) => c >= minCount).map(([d]) => d).sort();
    if (!ext.length || !plans.length) {
      await flushOverlay(true);
      const message = `nothing to extend past ${wbLast}${overlayMsg}`;
      writeState(dir, { state: "clean", workbookLen: n, workbookLastDate: wbLast, skipped, autoExcluded, overlay: overlayInfo, lastRun: { at: new Date().toISOString(), ok: true, message } });
      return message;
    }
    await flushOverlay(false);

    for (const p of plans) {
      const y = yahoo.get(p.ticker) as YahooPriceData;
      const closeWb = rleDecode(p.raw.close, n);
      const closeExt = ext.map((d) => { const i = p.bars.get(d); return i == null ? null : y.closes[i] * p.k; });
      const yAt = (src: number[]) => ext.map((d) => { const i = p.bars.get(d); return i == null || !Number.isFinite(src[i]) ? null : src[i] * p.k; });
      // Whole-axis price series (workbook + new days) for the rebuilt price stats.
      const allDates = [...wbDates, ...ext];
      const closeAll = [...closeWb, ...closeExt];
      const highAll = [...(Array.isArray(p.raw.high) ? rleDecode(p.raw.high, n) : closeWb), ...yAt(y.highs)];
      const lowAll = [...(Array.isArray(p.raw.low) ? rleDecode(p.raw.low, n) : closeWb), ...yAt(y.lows)];
      // 52-week window by calendar (the axis carries some non-US holiday rows,
      // so 252 bars is a little short of a year).
      const windowExtreme = (a: (number | null)[], i: number, max: boolean) => {
        const d = new Date(`${allDates[i]}T00:00:00Z`);
        d.setUTCFullYear(d.getUTCFullYear() - 1);
        const from = d.toISOString().slice(0, 10);
        let best: number | null = null;
        for (let j = i; j >= 0 && allDates[j] > from; j--) { const v = a[j]; if (v != null && (best == null || (max ? v > best : v < best))) best = v; }
        return best;
      };
      const priceStat = (m: string, i: number): number | null => {
        const c = closeAll[i];
        if (c == null) return null;
        const chg = PRICE_CHG.exec(m);
        if (chg) {
          const d = new Date(`${allDates[i]}T00:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() - (chg[2] === "Y" ? 12 : 1) * +chg[1]);
          const target = d.toISOString().slice(0, 10);
          let j = i;
          while (j > 0 && allDates[j] > target) j--;
          while (j > 0 && closeAll[j] == null) j--;
          const c0 = closeAll[j];
          return c0 && c0 > 0 ? (c / c0 - 1) * 100 : null;
        }
        if (m === "52wk High") return windowExtreme(highAll, i, true);
        if (m === "52wk Low") return windowExtreme(lowAll, i, false);
        const ref = windowExtreme(m === "% off 52wk High" ? highAll : lowAll, i, m === "% off 52wk High");
        return ref && ref > 0 ? c / ref - 1 : null;
      };
      const out: Record<string, RleArray> = {};
      for (const [m, arr] of Object.entries(p.raw)) {
        if (!Array.isArray(arr)) { out[m] = arr; continue; }
        const dense = rleDecode(arr, n);
        let tail: (number | null)[];
        if ((OHLC as readonly string[]).includes(m)) {
          tail = yAt(m === "open" ? y.opens : m === "high" ? y.highs : m === "low" ? y.lows : y.closes);
        } else if (PRICE_CHG.test(m) || PRICE_STATS.has(m)) {
          let mi = n - 1;
          while (mi >= 0 && dense[mi] == null) mi--;
          tail = mi >= p.lastIdx - MAX_METRIC_LAG ? ext.map((_, k) => priceStat(m, n + k)) : ext.map(() => null);
        } else if (PRICE_NUMERATOR(m) || PRICE_DENOMINATOR(m)) {
          let mi = n - 1;
          while (mi >= 0 && dense[mi] == null) mi--;
          const v0 = mi >= 0 ? dense[mi] : null, c0 = mi >= 0 ? closeWb[mi] : null;
          if (v0 == null || c0 == null || !(c0 > 0) || mi < p.lastIdx - MAX_METRIC_LAG) tail = ext.map(() => null);
          else {
            const inv = PRICE_DENOMINATOR(m);
            tail = closeExt.map((c) => (c == null || !(c > 0) ? null : inv ? v0 * (c0 / c) : v0 * (c / c0)));
          }
        } else if (!PRICE_DEPENDENT(m)) {
          let mi = n - 1;
          while (mi >= 0 && dense[mi] == null) mi--;
          let set = 0;
          for (let i = Math.max(0, n - 20); i < n; i++) if (dense[i] != null) set++;
          const v0 = mi >= 0 ? dense[mi] : null;
          tail = v0 != null && mi >= p.lastIdx - MAX_METRIC_LAG && set >= CARRY_MIN_DENSITY ? ext.map(() => v0) : ext.map(() => null);
        } else {
          tail = ext.map(() => null);
        }
        out[m] = rleEncode([...dense, ...tail.map((v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6))]);
      }
      writeAtomic(p.file, JSON.stringify(out));
      await yieldToLoop();
    }
    const total = [...wbDates, ...ext];
    writeAtomic(datesFile(dir), JSON.stringify(total));
    opts!.invalidate();
    const msg = `extended ${plans.length} tickers ${ext[0]} → ${ext[ext.length - 1]} (${ext.length} days); skipped ${Object.keys(skipped).length}${overlayMsg}`;
    const appliedAt = new Date().toISOString();
    writeState(dir, {
      yahooSig: yahooSignature(yahoo, wbLast),
      state: "extended", workbookLen: n, workbookLastDate: wbLast, totalLen: total.length, extendedThrough: ext[ext.length - 1],
      appliedAt, extended: plans.length, skipped, autoExcluded, overlay: overlayInfo, lastRun: { at: appliedAt, ok: true, message: msg },
    });
    console.log(`[price-extension] ${msg}`);
    if (opts!.afterExtend) await opts!.afterExtend(dir, appliedAt);
    return msg;
  });
}

/** Run now (one at a time; a call while running joins the in-flight run). */
export function runPriceExtension(force = false, mode?: DataMode): Promise<string> {
  if (!opts) return Promise.reject(new Error("price extension not initialised"));
  if (running) return running;
  const dir = opts.dataDir(mode);
  running = runOnce(force, mode)
    .catch((e: any) => {
      const st = readExtensionState(dir);
      writeState(dir, { ...st, lastRun: { at: new Date().toISOString(), ok: false, message: e?.message ?? String(e) } });
      console.error(`[price-extension] failed: ${e?.message ?? e}`);
      throw e;
    })
    .finally(() => { running = null; });
  return running;
}

/** Strip the extension (manual "turn off"). */
export async function stripPriceExtension(): Promise<void> {
  await withDataWrite(`${LABEL}:strip`, async () => { await stripInPlace(opts!.dataDir()); });
}

const msUntil = (hourUtc: number, minute: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minute));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

/** Wire into the write lock and (when `schedule`) run after boot and nightly
 *  after the US close (22:15 UTC) plus a morning catch-up (06:30 UTC). */
export function initPriceExtension(o: PriceExtensionOpts, schedule: boolean): void {
  opts = o;
  // Every other data write sees the pure workbook axis.
  onBeforeDataWrite(async (label) => {
    if (label.startsWith(LABEL)) return;
    await stripInPlace(opts!.dataDir()); // the active mode: that is what the write is about to touch
  });
  if (!schedule) return;
  // …and gets the extension back once it is done (debounced: an upload is
  // often several writes in a row).
  onDataWritten((label) => {
    // finra-si projections write onto the current (extended) axis — nothing to redo.
    if (label.startsWith(LABEL) || label.startsWith("finra-si")) return;
    if (rerunTimer) clearTimeout(rerunTimer);
    rerunTimer = setTimeout(() => { rerunTimer = null; runPriceExtension().catch(() => {}); }, 45_000);
  });
  setTimeout(() => runPriceExtension().catch(() => {}), 3 * 60_000);
  // Nightly: every data mode that has a workbook, so the mode you are not
  // looking at keeps its prices current too (active mode last).
  const nightly = async () => {
    const order = [...DATA_MODES].sort((a) => (a === getActiveMode() ? 1 : -1));
    for (const m of order) {
      if (!fs.existsSync(path.join(opts!.dataDir(m), "tickers.json"))) continue;
      await runPriceExtension(true, m).catch(() => {});
    }
  };
  const loop = (h: number, m: number) => setTimeout(async () => { await nightly(); loop(h, m); }, msUntil(h, m));
  loop(22, 15);
  loop(6, 30);
}
