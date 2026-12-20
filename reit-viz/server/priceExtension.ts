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
// What is extended, per ticker (the kinds: shared/valuationRules.ts; the new-day
// values: server/priceTail.ts; docs/live-valuation-plan.md):
//   - open/high/low/close: Yahoo bar × k, where k = workbook close ÷ Yahoo
//     close over the last ~20 shared days. The ratio must be steady (≤ 1.5 %
//     spread), so a wrong symbol, a pence/pound unit gap or a dividend-adjusted
//     series is caught and the ticker is skipped rather than extended badly.
//   - price multiples (P/FFO, P/AFFO, P/E, PEG, P/S, P/B …): last value ×
//     close_t / close_then. The market workbook's estimate is held, so this is
//     today's close ÷ that estimate (the workbook's own multiples are exactly
//     close ÷ estimate).
//   - price-denominator yields (Dividend / FFO / AFFO / Earnings yields):
//     last value × close_then / close_t.
//   - 1M/3M/6M/1Y price change, 52-week high/low, % off 52-week high/low:
//     rebuilt from the extended bars with the workbook's conventions.
//   - Enterprise Value and EV multiples, volumes: left empty on the new days
//     (EV needs a share count and net debt the workbook doesn't give).
//   - everything else that is a DAILY series at the workbook's end (estimates,
//     guidance, ratings, short interest …): carried at its last workbook value,
//     "as of the workbook". Without this the shared freshness rule (63 trading
//     days) would blank every estimate once prices run 3 months past an upload.
//     Sparse/event series are left alone.
//   - workbook rows that aren't closing prices (saved before the close or during
//     the session) are overlaid with Yahoo's bar, originals kept and put back by
//     the strip: see server/priceOverlay.ts.
//
// Workbook names on the store's prices (docs/one-price-source-plan.md step 6, V1;
// server/workbookPrices.ts): every run checks each name's workbook closes against
// the copy of the alert price store. With the workbook switch on
// (server/bars/switch.ts), a name that passes is rebuilt on the store's bars on
// every workbook day, its price-based values moving with its close, and its new
// days are the store's (at its fixed factor, which is then exactly the anchor's
// k). Held names go on as above. The strip puts the rebuilt series back first.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { rleDecode, rleEncode, type RleArray } from "./realign";
import { onBeforeDataWrite, onDataWritten, withDataWrite, yieldToLoop } from "./dataWriteLock";
import { DATA_MODES, getActiveMode, type DataMode } from "./dataMode";
import { fetchYahooPrices, type YahooPriceData } from "./yahooPrices";
import { findBadDates, overlayName, restoreCells, type Dense, type NameSeries, type OverlayCell, type OverlayFile } from "./priceOverlay";
import { pastRolls, rollDayFor, type Print } from "./fyRollDay";
import { fillStoppedDays, fillStoppedMultiples, makePriceStat, tailAcrossRoll } from "./priceTail";
import { ANCHOR_DAYS, lastClosedDay, pickBars, type BarSource, type PriceBars, type ScaledBar } from "./priceSources";
import { fetchAlertBars } from "./alertPriceBars";
// The anchor test lives with the source logic now; scripts/test-price-anchor.ts imports it from here.
export { anchorK, isPlaceholderRow } from "./priceSources";
import { fyLabelOf } from "@shared/fyLabels";
import { isPlaceholderRow } from "./priceSources";
import { sourceSwitch } from "./bars/switch";
import { workbookStoreBars } from "./bars";
import {
  checkWorkbookName, listedByReport, readDecisions, readRebuildRecord, rebuildOnStore, rebuiltTickers, recordOf,
  removeRebuildRecord, restoreRebuilt, writeRebuildRecord, type WorkbookCheck,
} from "./workbookPrices";
import { priceEarningsEstimate, rescaleWithClose } from "@shared/valuationRules";

const LABEL = "price-extension";
const OHLC = ["open", "high", "low", "close"] as const;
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
    if (why.includes(ALERT_UNREAD)) continue; // the other source may still trade it: decide when it can be read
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
const CONCURRENCY = 6;
/** Starts the alert database's part of a skip reason when it couldn't be read at all. */
const ALERT_UNREAD = "not read (";
/** A name whose workbook closes stop at most this many trading days before the axis ends is
 *  filled from a price source (a failed sheet refresh); further back it stays skipped. */
const STOP_FILL_MAX = 63;
/** Calendar days of alert-database bars read before the workbook's last date: the anchor
 *  window of a name stopped STOP_FILL_MAX days early. */
const ALERT_WINDOW_DAYS = 150;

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
  /** Where each extended name's new bars came from (server/priceSources.ts). */
  sources?: Record<string, BarSource>;
  /** Names whose workbook closes stopped early, filled inside the workbook range
   *  from a price source (overlay cells, put back by the strip). */
  filled?: Record<string, { from: string; to: string; days: number }>;
  /** Names with multiples the vendor stopped before their closes, filled as close ÷ estimate
   *  (overlay cells too): name → metrics. */
  lagFilled?: Record<string, string[]>;
  /** Names that reported their Q4 after the workbook: name → the first day whose FY1 is the
   *  next year, the workbook's FY2 estimate (server/fyRollDay.ts). */
  rolled?: Record<string, string>;
  /** Names anchored on their newest days because their price ratio drifts slowly. */
  drift?: string[];
  /** Skipped names' last workbook close: their prices and multiples stop there. */
  skippedAsOf?: Record<string, string>;
  /** The alert price database's part in the run: names it had bars for, or why it couldn't be read. */
  alertDb?: { names: number; error?: string };
  /** Workbook names on the store's prices (step 6, server/workbookPrices.ts): the switch, each name's check and
   *  whether it was rebuilt, and the workbook days set to the store's bar and kept (the store lacks them). */
  workbook?: {
    on: boolean; synced: boolean; checkedAt: string;
    names: Record<string, WorkbookCheck & { rebuilt?: boolean }>;
    rebuilt: number; days: number; kept: number;
  };
  lastRun?: { at: string; ok: boolean; message: string };
}

export interface PriceExtensionOpts {
  /** The data folder of a mode (default: the active mode). */
  dataDir: (mode?: DataMode) => string;
  /** Each name's recent earnings reports (server/earningsLast.ts), for the fiscal-year roll. */
  reports?: (dir: string) => Map<string, Print[]>;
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
export function readOverlay(dir: string): OverlayFile | null {
  try { const o = JSON.parse(fs.readFileSync(overlayFile(dir), "utf8")); return o && typeof o.cells === "object" ? o : null; } catch { return null; }
}
/** Index of the last printed value in a stored series, or −1. */
function lastPrinted(enc: RleArray): number {
  let i = 0, last = -1;
  for (const x of enc) { if (typeof x === "string") i += parseInt(x.slice(1), 10); else { if (x != null) last = i; i++; } }
  return last;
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
  const rebuilt = new Set(rebuiltTickers(dir));
  if (!extended && !ov && !rebuilt.size) return true;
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
  const changedSince: string[] = [];
  for (const f of fs.readdirSync(tickersDir(dir))) {
    if (!f.endsWith(".json")) continue;
    const t = f.slice(0, -5);
    const cells = ov?.cells[t];
    const rec = rebuilt.has(t) ? readRebuildRecord(dir, t) : null;
    if (!truncate && !cells?.length && !rec) continue;
    const fp = path.join(tickersDir(dir), f);
    let raw: Record<string, RleArray>;
    try { raw = readJson(fp); } catch { continue; }
    // A rebuilt series goes back first (where the file still holds what the rebuild wrote), then the overlay's cells.
    if (rec) {
      const r = restoreRebuilt(raw, rec, n);
      if (r.changedSince.length) changedSince.push(`${t} (${r.changedSince.join(", ")})`);
    }
    const dense: Record<string, Dense> = {};
    for (const m of new Set(cells?.map((c) => c.m))) if (Array.isArray(raw[m])) dense[m] = rleDecode(raw[m], n);
    if (cells?.length) restoreCells(dense, at, cells);
    const out: Record<string, RleArray> = {};
    for (const [m, arr] of Object.entries(raw)) {
      out[m] = !Array.isArray(arr) ? arr : dense[m] ? rleEncode(dense[m]) : truncate ? rleEncode(rleDecode(arr, n)) : arr;
    }
    writeAtomic(fp, JSON.stringify(out));
    if (rec) removeRebuildRecord(dir, t);
    await yieldToLoop();
  }
  for (const t of rebuilt) removeRebuildRecord(dir, t); // names no longer in the workbook
  if (changedSince.length) console.warn(`[price-extension] rebuilt series written since the rebuild, left as they are: ${changedSince.join("; ")}`);
  if (ov) fs.rmSync(overlayFile(dir), { force: true });
  if (mismatch) {
    writeState(dir, { ...st, state: "clean", overlay: undefined, lastRun: { at: new Date().toISOString(), ok: false, message: "extension state mismatch — reset without stripping" } });
    return false;
  }
  writeState(dir, { ...st, state: "clean", overlay: undefined });
  return true;
}

async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** Part of the fingerprint: bump it when the rules change (here or in
 *  shared/valuationRules.ts / server/priceTail.ts / server/priceSources.ts), so
 *  the next run rebuilds.
 *  valuation-v1: PEG moves with price; 10 significant figures.
 *  sources-v1: the alert price database, the drift anchor, stopped names filled.
 *  lag-v1: multiples stopped before their closes filled as close ÷ estimate.
 *  fyroll-v1: FY1 takes the workbook's FY2 estimate from a name's Q4 report. */
const RULES = "anchor-v2+overlay-v1+valuation-v1+sources-v1+lag-v1+fyroll-v1+store-v1";
/** Fingerprint of the bars an extension is built from: every Yahoo bar after
 *  `wbLast` (minus the zero-volume phantom "today" row) and the anchor window,
 *  and every alert-database bar read, up to the last closed session `upTo`; and
 *  every earnings report since `wbLast` (it can move a name's fiscal year on). */
function yahooSignature(yahoo: Map<string, YahooPriceData | string>, wbLast: string, upTo: string, alert?: Map<string, PriceBars>, reports?: Map<string, Print[]>, workbook = "off"): string {
  const h = crypto.createHash("sha1");
  h.update(`${RULES};wb:${workbook};`);
  for (const t of [...yahoo.keys()].sort()) for (const p of reports?.get(t.toUpperCase()) ?? []) if (p.date >= wbLast && p.date <= upTo) h.update(`r:${t}|${p.date}|${p.time}|${p.epsActual != null || p.revenueActual != null};`);
  for (const t of [...(alert?.keys() ?? [])].sort()) {
    const a = alert!.get(t)!;
    h.update(`a:${t}|`);
    for (let i = 0; i < a.dates.length; i++) if (a.dates[i] <= upTo) h.update(`${a.dates[i]}:${a.opens?.[i]}:${a.highs?.[i]}:${a.lows?.[i]}:${a.closes[i]},`);
    h.update(";");
  }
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
    for (let i = Math.max(0, first - ANCHOR_DAYS - 10); i < end && y.dates[i] <= upTo; i++) {
      if (y.dates[i] > wbLast || i < first) h.update(`${y.dates[i]}:${y.opens[i]}:${y.highs[i]}:${y.lows[i]}:${y.closes[i]}:${y.volumes[i]},`);
    }
    h.update(";");
  }
  return h.digest("hex");
}

/** Part of the fingerprint while the workbook switch is on: the store's bars each workbook name is rebuilt on, your
 *  decisions and the report's list. Off, it is "off": then the store's bars change only the check, which the next
 *  run records. */
function workbookDigest(on: boolean, store: ReturnType<typeof workbookStoreBars>, decisions: Record<string, unknown>, listed: Set<string>): string {
  if (!on) return "off";
  const h = crypto.createHash("sha1");
  h.update(`${store.synced}|${JSON.stringify(decisions)}|${[...listed].sort().join(",")};`);
  for (const t of [...store.bars.keys()].sort()) {
    const b = store.bars.get(t);
    if (!b) { h.update(`${t}:-;`); continue; }
    h.update(`${t}:${b.symbol}:`);
    for (let i = 0; i < b.dates.length; i++) h.update(`${b.dates[i]}:${b.opens[i]}:${b.highs[i]}:${b.lows[i]}:${b.closes[i]},`);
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
    // Yahoo's own, not the store's (fetchYahooPrices' switch): valuations are built on these closes until step 6's
    // units check (docs/one-price-source-plan.md).
    try { yahoo.set(t, await fetchYahooPrices(t, force, { yahoo: true, why: "extension" })); } catch (e: any) { yahoo.set(t, e?.message ?? String(e)); }
  });
  // The second source: the alert app's price database, from well before the workbook's last date.
  const alertFrom = (() => {
    const st = readExtensionState(dir);
    let last = st.state === "extended" ? st.workbookLastDate : undefined;
    if (!last) { try { const ax: string[] = readJson(datesFile(dir)); last = ax[ax.length - 1]; } catch { /* none */ } }
    const d = new Date(`${last ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ALERT_WINDOW_DAYS);
    return d.toISOString().slice(0, 10);
  })();
  const alertRes = await fetchAlertBars(tickers, alertFrom);
  if (alertRes.error) console.warn(`[price-extension] alert price database not used: ${alertRes.error}`);

  // Only finished sessions: a bar of the day still trading isn't a close.
  const today = lastClosedDay();
  let reports = new Map<string, Print[]>();
  try { reports = opts!.reports?.(dir) ?? reports; } catch (e: any) { console.warn(`[price-extension] earnings reports not read: ${e?.message ?? e}`); }
  // Step 6: the store's bars for every workbook name, the switch, your decisions and the Price sources report's list.
  const wbOn = sourceSwitch().workbook;
  const storeRes = workbookStoreBars(tickers);
  const decisions = readDecisions(dir);
  const listed = listedByReport(dir);
  const wbDigest = workbookDigest(wbOn, storeRes, decisions, listed);

  // Same Yahoo bars as the extension already on disk → leave it. Re-applying
  // identical bars still rewrites every ticker file, which throws away every
  // warm scan (the cache signature is file mtimes) and holds the write lock
  // ~40 s — after every restart and at the 06:30 catch-up, for nothing.
  {
    const st = readExtensionState(dir);
    let axis: string[] = [];
    try { axis = readJson(datesFile(dir)); } catch { /* fall through to a full run */ }
    const intact = st.state === "extended" && !!st.workbookLastDate && axis.length === st.totalLen && axis[axis.length - 1] === st.extendedThrough;
    if (intact && st.yahooSig && st.yahooSig === yahooSignature(yahoo, st.workbookLastDate!, today, alertRes.bars, reports, wbDigest)) {
      const message = `up to date through ${st.extendedThrough} (no new bars)`;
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
    const skipped: Record<string, string> = {};
    type Plan = { ticker: string; file: string; raw: Record<string, RleArray>; lastIdx: number; bars: Map<string, ScaledBar> };
    const sources: Record<string, BarSource> = {};
    const filled: Record<string, { from: string; to: string; days: number }> = {};
    const lagFilled: Record<string, string[]> = {};
    const drift: string[] = [];
    const current: string[] = [];
    const skippedAsOf: Record<string, string> = {};
    let badCells = 0;
    const badNames = new Set<string>();
    const plans: Plan[] = [];
    const dateCount = new Map<string, number>();
    // Step 6: each name's check, and the workbook's series of each rebuilt name (for its record).
    const checks: Record<string, WorkbookCheck> = {};
    const rebuiltOrig = new Map<string, { orig: Record<string, RleArray>; changed: Set<string> }>();
    const wbStats = { days: 0, kept: 0 };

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
      const fp = path.join(tickersDir(dir), `${t}.json`);
      let read: Record<string, RleArray>;
      try { read = readJson(fp); } catch { skipped[t] = "unreadable ticker file"; continue; }
      const raw = read;
      if (!Array.isArray(raw.close)) { skipped[t] = "no close series"; continue; }
      // Every series decoded, once, when something needs it (the bad-row overlay, a fill).
      const box: { dense?: Record<string, Dense> } = {};
      const decoded = (): Record<string, Dense> => {
        if (!box.dense) { box.dense = {}; for (const [m, arr] of Object.entries(raw)) if (Array.isArray(arr)) box.dense[m] = rleDecode(arr, n); }
        return box.dense;
      };
      const cells: OverlayCell[] = [];
      // Step 6: the name's check against the store, on the workbook as uploaded (its bad rows and placeholder rows
      // left out), and whether it is rebuilt on the store's bars.
      const pristine: Record<string, RleArray> = { ...raw };
      const storeBars = storeRes.bars.get(t) ?? null;
      let check: WorkbookCheck | null = null;
      if (storeRes.synced) {
        const w = Object.fromEntries(OHLC.filter((m) => Array.isArray(raw[m])).map((m) => [m, rleDecode(raw[m], n)])) as Partial<Record<(typeof OHLC)[number], Dense>>;
        const wc = w.close ?? [];
        const ohlW = ([w.open, w.high, w.low]).filter((a): a is Dense => !!a);
        check = checkWorkbookName({
          ticker: t, symbol: storeBars?.symbol ?? null, dates: wbDates, close: wc, high: w.high, low: w.low,
          skip: (i) => bad.has(wbDates[i]) || isPlaceholderRow(wc, ohlW, i),
          store: storeBars, listed: listed.has(t.toUpperCase()), decision: decisions[t.toUpperCase()]?.use,
        });
        checks[t] = check;
      }
      const rebuild = wbOn && check?.use === "store" && !!storeBars;
      // A rebuilt name's bad rows take the store's bar with the rest of its days.
      if (!rebuild && bad.size && y && typeof y !== "string") {
        const d = decoded();
        const c = overlayName(d, wbDates, y, bad, rescaleWithClose);
        if (c.length) { cells.push(...c); badCells += c.length; badNames.add(t); }
      }
      let close = box.dense?.close ?? rleDecode(raw.close, n);
      let lastIdx = n - 1;
      while (lastIdx >= 0 && close[lastIdx] == null) lastIdx--;
      const writeOverlay = () => {
        if (!cells.length) return;
        for (const m of new Set(cells.map((c) => c.m))) raw[m] = rleEncode(decoded()[m]);
        overlay[t] = cells;
        overlaid.set(t, { fp, raw });
      };
      if (lastIdx < 0) { skipped[t] = "no workbook closes"; writeOverlay(); continue; }
      if (lastIdx < n - 1 - STOP_FILL_MAX) {
        // Yahoo's own reason stays in front: autoExclude() hides a delisted name by it.
        skipped[t] = `${!y || typeof y === "string" ? `Yahoo: ${y || "no data"} · ` : ""}workbook closes stop at ${wbDates[lastIdx]}`;
        skippedAsOf[t] = wbDates[lastIdx]; writeOverlay(); continue;
      }
      // Multiples that stop before the closes do (before the closes themselves are carried on).
      if (Object.entries(raw).some(([m, arr]) => priceEarningsEstimate(m) && Array.isArray(arr) && lastPrinted(arr) < lastIdx)) {
        const lag = fillStoppedMultiples(decoded(), wbDates, lastIdx);
        if (lag.length) { cells.push(...lag); lagFilled[t] = [...new Set(lag.map((c) => c.m))]; }
      }
      // Step 6: the store's bars over the workbook's days (server/workbookPrices.ts). Its new days are the store's
      // too: anchored on the rebuilt closes, their k is the fixed factor.
      if (rebuild) {
        const d = decoded();
        const r = rebuildOnStore(d, wbDates, storeBars!, check!.factor, rescaleWithClose);
        for (const m of r.changed) raw[m] = rleEncode(d[m]);
        rebuiltOrig.set(t, { orig: pristine, changed: r.changed });
        wbStats.days += r.days; wbStats.kept += r.kept;
        overlaid.set(t, { fp, raw });
        close = d.close;
      }
      const ohl = OHLC.filter((m) => m !== "close" && Array.isArray(raw[m])).map((m) => rleDecode(raw[m], n));
      const pick = rebuild
        ? pickBars({ wbDates, close, lastIdx, ohl, yahoo: storeBars!, alert: undefined, today, primary: "store" })
        : pickBars({ wbDates, close, lastIdx, ohl, yahoo: y, alert: alertRes.bars.get(t) ?? (alertRes.error ? `${ALERT_UNREAD}${alertRes.error})` : "no listing with bars"), today });
      if ("error" in pick) {
        skipped[t] = pick.error; skippedAsOf[t] = wbDates[lastIdx]; writeOverlay();
        // A source that reaches the workbook's last close just has no later day to give.
        const reaches = [rebuild ? storeBars!.dates : y && typeof y !== "string" ? y.dates : [], alertRes.bars.get(t)?.dates ?? []].some((ds) => ds.length > 0 && ds[ds.length - 1] >= wbLast);
        if (lastIdx === n - 1 && reaches) current.push(t);
        continue;
      }
      // Closes that stop before the workbook's last date: fill the days in between
      // (inside the workbook range, recorded so the strip puts them back).
      if (lastIdx < n - 1) {
        const fill = fillStoppedDays(decoded(), wbDates, lastIdx, (d) => pick.bars.get(d));
        if (fill.length) {
          cells.push(...fill);
          const days = [...new Set(fill.filter((c) => c.m === "close").map((c) => c.d))].sort();
          if (days.length) filled[t] = { from: days[0], to: days[days.length - 1], days: days.length };
          const now = decoded().close;
          for (let i = n - 1; i > lastIdx; i--) if (now[i] != null) { lastIdx = i; break; }
        }
      }
      writeOverlay();
      // New-axis bars: strictly after the workbook's last date, up to the last finished session.
      const bars = new Map([...pick.bars].filter(([d]) => d > wbLast));
      for (const d of bars.keys()) dateCount.set(d, (dateCount.get(d) ?? 0) + 1);
      if (!bars.size && (lastIdx < n - 1 || !filled[t])) {
        skipped[t] = `no bars after ${wbDates[lastIdx]} from Yahoo or the alert price database`; skippedAsOf[t] = wbDates[lastIdx];
        continue;
      }
      sources[t] = pick.source;
      if (pick.drift) drift.push(t);
      if (!bars.size) continue; // filled inside the workbook range; nothing past its end yet
      plans.push({ ticker: t, file: fp, raw, lastIdx, bars });
    }

    // No name has a day past the workbook: there was none yet, so nobody missed an update.
    if (!plans.length) for (const t of current) { delete skipped[t]; delete skippedAsOf[t]; }

    const autoExcluded = autoExclude(dir, skipped, n, wbDates, readExtensionState(dir).autoExcluded ?? {});

    // The overlay's record goes down before the values it records: a value the strip finds
    // unchanged is put back, one never written is simply not there.
    // overlayInfo counts the bad rows; the fills are in `filled`. Both are in the file.
    const overlayInfo = badNames.size
      ? { dates: [...bad].filter((d) => Object.values(overlay).some((cs) => cs.some((c) => c.d === d))).sort(), names: badNames.size, cells: badCells }
      : undefined;
    if (overlaid.size) writeAtomic(overlayFile(dir), JSON.stringify({ dates: overlayInfo?.dates ?? [], cells: overlay } satisfies OverlayFile));
    const planned = new Set(plans.map((p) => p.ticker));
    // A rebuilt name's record goes down before its file: one whose series the file doesn't hold is simply not used.
    const saveRecord = (t: string, written: Record<string, RleArray>) => {
      const r = rebuiltOrig.get(t);
      if (r) writeRebuildRecord(dir, t, recordOf(r.orig, written, r.changed, n));
    };
    const flushOverlay = async (all: boolean) => {
      for (const [t, o] of overlaid) if (all || !planned.has(t)) { saveRecord(t, o.raw); writeAtomic(o.fp, JSON.stringify(o.raw)); await yieldToLoop(); }
    };
    const nFilled = Object.keys(filled).length, nAlert = Object.values(sources).filter((s) => s !== "yahoo").length;
    const overlayMsg = (overlayInfo ? `; ${overlayInfo.dates.length} workbook rows set to Yahoo's bar (${overlayInfo.dates.join(", ")})` : "")
      + (nFilled ? `; ${nFilled} names' stopped closes filled (${Object.entries(filled).map(([t, f]) => `${t} ${f.from}→${f.to}`).join(", ")})` : "")
      + (Object.keys(lagFilled).length ? `; stopped multiples filled (${Object.entries(lagFilled).map(([t, ms]) => `${t} ${ms.join(" + ")}`).join(", ")})` : "")
      + (nAlert ? `; ${Object.values(sources).filter((s) => s !== "yahoo" && s !== "store").length} names with alert-database bars` : "")
      + (rebuiltOrig.size ? `; ${rebuiltOrig.size} workbook names on the store's prices` : "")
      + (alertRes.error ? `; alert price database not read: ${alertRes.error}` : "");
    const workbook: ExtensionState["workbook"] = {
      on: wbOn, synced: storeRes.synced, checkedAt: new Date().toISOString(),
      names: Object.fromEntries(Object.entries(checks).map(([t, c]) => [t, rebuiltOrig.has(t) ? { ...c, rebuilt: true } : c])),
      rebuilt: rebuiltOrig.size, days: wbStats.days, kept: wbStats.kept,
    };
    const sourceInfo = { sources, filled, lagFilled, drift, skippedAsOf, alertDb: { names: alertRes.bars.size, ...(alertRes.error ? { error: alertRes.error } : {}) }, workbook };

    // New axis days: those at least a quarter of the extended names traded
    // (drops a lone foreign holiday bar / stray row).
    const minCount = Math.max(1, Math.ceil(plans.length * 0.25));
    const ext = [...dateCount.entries()].filter(([, c]) => c >= minCount).map(([d]) => d).sort();
    if (!ext.length || !plans.length) {
      await flushOverlay(true);
      const message = `nothing to extend past ${wbLast}${overlayMsg}`;
      writeState(dir, { state: "clean", workbookLen: n, workbookLastDate: wbLast, skipped, autoExcluded, overlay: overlayInfo, ...sourceInfo, lastRun: { at: new Date().toISOString(), ok: true, message } });
      return message;
    }
    await flushOverlay(false);

    const rolled: Record<string, string> = {};
    for (const p of plans) {
      const closeWb = rleDecode(p.raw.close, n);
      // The picked bars are already at the workbook's scale (server/priceSources.ts).
      const closeExt = ext.map((d) => p.bars.get(d)?.c ?? null);
      const barAt = (f: "o" | "h" | "l") => ext.map((d) => p.bars.get(d)?.[f] ?? null);
      // Whole-axis price series (workbook + new days) for the rebuilt price stats.
      const highExt = barAt("h"), lowExt = barAt("l");
      const priceStat = makePriceStat(
        [...wbDates, ...ext],
        [...closeWb, ...closeExt],
        [...(Array.isArray(p.raw.high) ? rleDecode(p.raw.high, n) : closeWb), ...highExt],
        [...(Array.isArray(p.raw.low) ? rleDecode(p.raw.low, n) : closeWb), ...lowExt],
      );
      const input = { n, ext: ext.length, closeWb, closeExt, bars: { open: barAt("o"), high: highExt, low: lowExt }, lastIdx: p.lastIdx, priceStat };
      const decoded = new Map<string, Dense>();
      const get = (m: string): Dense | undefined => {
        const had = decoded.get(m);
        if (had || !Array.isArray(p.raw[m])) return had;
        const a = rleDecode(p.raw[m], n);
        if (fyLabelOf(m)) decoded.set(m, a); // the rows a roll reads twice
        return a;
      };
      // A name that reported its Q4 after the workbook: its FY1 is the next year from that day.
      const prints = reports.get(p.ticker.toUpperCase());
      const rollDay = prints?.length ? rollDayFor(pastRolls(get, wbDates, n), prints, wbLast, ext) : null;
      if (rollDay) rolled[p.ticker] = rollDay;
      const from = rollDay ? ext.indexOf(rollDay) : -1;
      const out: Record<string, RleArray> = {};
      for (const [m, arr] of Object.entries(p.raw)) {
        out[m] = !Array.isArray(arr) ? arr : rleEncode([...get(m)!, ...tailAcrossRoll(m, get, input, from)]);
      }
      saveRecord(p.ticker, out);
      writeAtomic(p.file, JSON.stringify(out));
      await yieldToLoop();
    }
    const total = [...wbDates, ...ext];
    writeAtomic(datesFile(dir), JSON.stringify(total));
    opts!.invalidate();
    const msg = `extended ${plans.length} tickers ${ext[0]} → ${ext[ext.length - 1]} (${ext.length} days); skipped ${Object.keys(skipped).length}${overlayMsg}${Object.keys(rolled).length ? `; FY1 moved to the next year for ${Object.entries(rolled).map(([t, d]) => `${t} ${d}`).join(", ")}` : ""}`;
    const appliedAt = new Date().toISOString();
    writeState(dir, {
      yahooSig: yahooSignature(yahoo, wbLast, today, alertRes.bars, reports, wbDigest),
      state: "extended", workbookLen: n, workbookLastDate: wbLast, totalLen: total.length, extendedThrough: ext[ext.length - 1],
      appliedAt, extended: plans.length, skipped, autoExcluded, overlay: overlayInfo, ...sourceInfo, rolled, lastRun: { at: appliedAt, ok: true, message: msg },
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
  const loop = (h: number, m: number) => setTimeout(async () => {
    nightlyRun = nightly().finally(() => { nightlyRun = null; });
    await nightlyRun;
    loop(h, m);
  }, msUntil(h, m));
  loop(22, 15);
  loop(6, 30);
}

/** The nightly pass over every data mode, while it runs. */
let nightlyRun: Promise<void> | null = null;

/** Resolves once no extension run is in flight or due: the nightly pass over
 *  every mode, a run (its Yahoo fetch runs before it takes the write lock, so a
 *  reader that doesn't wait can read yesterday's tail and then see it
 *  rewritten), or the re-run due 45 s after a data write. The nightly screen
 *  alerts and the vsModels rankings call it first. Gives up after `maxWaitMs`
 *  (false) so a hung fetch can't stop them. */
export async function priceExtensionSettled(maxWaitMs = 20 * 60_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const busy: Promise<unknown> | null = nightlyRun ?? running ?? (rerunTimer ? new Promise((r) => setTimeout(r, 5_000)) : null);
    if (!busy) return true;
    const left = deadline - Date.now();
    if (left <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([busy.catch(() => {}), new Promise((r) => { timer = setTimeout(r, left); })]);
    clearTimeout(timer);
  }
}
