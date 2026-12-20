// The Price sources report (docs/indicator-gaps-plan.md §3.3, step 2): every name Charts and the alert price
// database both hold, Charts' daily bars against the database's, over the days both have. Charts' bars are
// read as its panes read them: a workbook name's from the mode's ticker file (the workbook, then the price
// extension), any other name's from the hub (server/yahooPrices.ts), on the axis's days only. The report is kept per
// data mode (`price-compare.json` in the mode's folder), refreshed nightly in production, and read by Data
// Management's "Price sources" panel. Comparing is ./compare.ts.
//
// Since one price source step 8 part 3b the hub answers every name from the copy of the alert price store, so for the
// names that aren't the workbook's this is the store against itself: the copy (as the hub maps and adjusts it) against
// the alert database read directly. It checks the copy's sync and the hub's spellings, not a second vendor; the
// workbook names are the ones another source still prices.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { getActiveMode, modeDataDir, type DataMode } from "../dataMode";
import { loadAlertDaily } from "../alertPriceBars";
import { alertSymbolCandidates } from "../stockAlerts/vizActions/breadth-symbols";
import { readCachedPrices } from "../yahooPrices";
import { liveGlobalUniverse } from "../universeSync";
import { priceExtensionSettled, readExtensionState } from "../priceExtension";
import { compareBars, hasIssue, severity, type DailyBars, type PriceCompareRow, type PriceFlag } from "./compare";

/** The alert database holds daily bars from here for every name. */
export const ALERT_FROM = "2021-03-01";
/** Alert symbols per read: ~1,460 bars each back to 2021-03 stays under the 50,000-row cap. */
const SYMBOLS_PER_READ = 30;
/** 09:40 UTC: after Asia's daily bars, before Europe's matter. */
const RUN_UTC = { h: 9, m: 40 };
/** A report older than this is redone a while after a restart. */
const STALE_MS = 20 * 60 * 60 * 1000;
const DETAIL_CAP = 500;

export interface PriceCompareReport {
  mode: DataMode;
  ranAt: string;
  tookMs: number;
  alertFrom: string;
  /** The workbook's last day: a workbook name's bars after it are the price extension's. */
  workbookLast?: string;
  counts: {
    /** Names compared: both sides have bars. */
    names: number;
    workbook: number;
    /** Names whose Charts bars are the copy of the store's (`yahoo` in a report from before step 8 part 3b). */
    store: number;
    /** No day over 1%, no flag, no day missing on Charts. */
    agree: number;
    /** Names with any shared day over 1%. */
    over1: number;
    /** Names with any flag. */
    flagged: number;
    /** Names with alert-database days Charts' axis has and Charts left empty. */
    alertOnly: number;
    /** Names with no shared days at all. */
    noOverlap: number;
    flags: Record<PriceFlag["kind"], number>;
  };
  /** Names one side lacks entirely: Global Universe names the hub has no prices for, names whose alert symbol has
   *  no bars. */
  noCharts: string[];
  noAlert: { ticker: string; symbol: string }[];
  rows: PriceCompareRow[];
  /** The last attempt, when it failed (the rows are then the previous good run's). */
  lastError?: { at: string; message: string };
}

export type Target = { ticker: string; charts: "workbook" | "store"; symbols: string[] };

const reportFile = (mode: DataMode) => path.join(modeDataDir(mode), "price-compare.json");

export function readPriceCompare(mode: DataMode = getActiveMode()): PriceCompareReport | null {
  try { return JSON.parse(fs.readFileSync(reportFile(mode), "utf8")); } catch { return null; }
}

function writeReport(mode: DataMode, r: PriceCompareReport): void {
  const file = reportFile(mode);
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(r));
  fs.renameSync(tmp, file);
}

/** A stored series, run-length nulls ("~N") expanded. */
function decode(enc: unknown): (number | null)[] {
  const out: (number | null)[] = [];
  if (!Array.isArray(enc)) return out;
  for (const x of enc) {
    if (typeof x === "string" && x.startsWith("~")) { const n = parseInt(x.slice(1), 10) || 0; for (let i = 0; i < n; i++) out.push(null); }
    else out.push(typeof x === "number" && Number.isFinite(x) ? x : null);
  }
  return out;
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

/** A workbook name's bars as Charts' panes get them: the ticker file on the axis, days with a close. */
export function workbookBars(dir: string, ticker: string, axis: string[]): DailyBars | null {
  let raw: Record<string, unknown>;
  try { raw = readJson(path.join(dir, "tickers", `${ticker.toUpperCase()}.json`)); } catch { return null; }
  const close = decode(raw.close ?? raw.Close), high = decode(raw.high ?? raw.High), low = decode(raw.low ?? raw.Low);
  const out: DailyBars & { highs: (number | null)[]; lows: (number | null)[] } = { dates: [], closes: [], highs: [], lows: [] };
  for (let i = 0; i < Math.min(axis.length, close.length); i++) {
    const c = close[i];
    if (c == null || !(c > 0)) continue;
    out.dates.push(axis[i]);
    out.closes.push(c);
    out.highs.push(high[i] ?? null);
    out.lows.push(low[i] ?? null);
  }
  return out.dates.length ? out : null;
}

/** Any other name's: the hub's (the copy of the store, without waiting for a name it doesn't hold), the axis's days
 *  only, final bars only. */
export function hubBars(ticker: string, axis: ReadonlySet<string>): DailyBars | null {
  const y = readCachedPrices(ticker);
  if (!y?.dates?.length) return null;
  const out: DailyBars & { highs: (number | null)[]; lows: (number | null)[] } = { dates: [], closes: [], highs: [], lows: [] };
  for (let i = 0; i < y.dates.length; i++) {
    const d = y.dates[i], c = y.closes[i];
    if (!axis.has(d) || !(c > 0)) continue;
    if (y.finalThrough && d > y.finalThrough) continue;
    out.dates.push(d);
    out.closes.push(c);
    out.highs.push(y.highs?.[i] > 0 ? y.highs[i] : null);
    out.lows.push(y.lows?.[i] > 0 ? y.lows[i] : null);
  }
  return out.dates.length ? out : null;
}

/** Every name Charts and the alert database might both hold, with the alert symbols to try in turn. */
async function targets(mode: DataMode, dir: string): Promise<Target[]> {
  let workbook: string[] = [];
  try { workbook = (readJson(path.join(dir, "tickers.json")) as { ticker?: string }[]).map((t) => String(t.ticker ?? "").toUpperCase()).filter(Boolean); } catch { /* no upload in this mode */ }
  const wb = new Set(workbook);
  const live = await liveGlobalUniverse(mode);
  // Without the alert database's own listings there is nothing to compare against: keep the last report.
  if (live.basis !== "live") throw new Error(`the alert database's listings didn't answer${live.error ? `: ${live.error}` : ""}`);
  const guSymbol = new Map<string, string>();
  const out: Target[] = [];
  for (const r of live.records) {
    const t = String(r.ticker ?? "").toUpperCase();
    if (!t || !r.alertSymbol || r.listed === false) continue;
    if (wb.has(t)) { guSymbol.set(t, String(r.alertSymbol).toUpperCase()); continue; }
    out.push({ ticker: t, charts: "store", symbols: [String(r.alertSymbol).toUpperCase()] });
  }
  for (const t of workbook) {
    const symbols = [...new Set([guSymbol.get(t), ...alertSymbolCandidates(t)].filter((s): s is string => !!s).map((s) => s.toUpperCase()))];
    out.unshift({ ticker: t, charts: "workbook", symbols });
  }
  return out;
}

const tick = () => new Promise<void>((r) => setImmediate(r));

/**
 * Compare each target: the names go in batches whose alert symbols fit one read (`perRead`); a name's
 * bars are its first symbol the database has. A name one side lacks entirely is listed, not compared.
 */
export async function compareAll(
  list: Target[],
  io: {
    alertBars: (symbols: string[]) => Promise<Map<string, DailyBars>>;
    chartsBars: (t: Target) => DailyBars | null;
    axis: ReadonlySet<string>;
    workbookLast?: string;
    perRead?: number;
    onName?: () => void;
  },
): Promise<{ rows: PriceCompareRow[]; noCharts: string[]; noAlert: { ticker: string; symbol: string }[]; reads: number }> {
  const perRead = io.perRead ?? SYMBOLS_PER_READ;
  const rows: PriceCompareRow[] = [];
  const noCharts: string[] = [];
  const noAlert: { ticker: string; symbol: string }[] = [];
  let reads = 0;
  for (let i = 0; i < list.length; ) {
    const batch: Target[] = [];
    let n = 0;
    while (i < list.length && (batch.length === 0 || n + list[i].symbols.length <= perRead)) {
      n += list[i].symbols.length;
      batch.push(list[i++]);
    }
    const bars = await io.alertBars([...new Set(batch.flatMap((t) => t.symbols))]);
    reads++;
    for (const t of batch) {
      const symbol = t.symbols.find((s) => bars.has(s));
      const chartsBars = io.chartsBars(t);
      if (!chartsBars) noCharts.push(t.ticker);
      else if (!symbol) noAlert.push({ ticker: t.ticker, symbol: t.symbols[0] ?? "" });
      else rows.push(compareBars({ ticker: t.ticker, symbol, charts: t.charts }, chartsBars, bars.get(symbol)!, io.axis, { workbookLast: io.workbookLast }));
      io.onName?.();
      await tick();
    }
  }
  return { rows, noCharts, noAlert, reads };
}

let running: { mode: DataMode; startedAt: string; done: number; total: number } | null = null;

export function priceCompareProgress() {
  return running ? { ...running } : null;
}

/** Build the report for a mode and store it. Resolves with a one-line summary; one run at a time. */
export async function runPriceCompare(mode: DataMode = getActiveMode()): Promise<string> {
  if (running) return `already running (${running.done}/${running.total})`;
  const t0 = Date.now();
  running = { mode, startedAt: new Date().toISOString(), done: 0, total: 0 };
  const prev = readPriceCompare(mode);
  try {
    // The price extension rewrites the ticker files: read them once it is done.
    await priceExtensionSettled();
    const dir = modeDataDir(mode);
    let axisList: string[] = [];
    try { axisList = readJson(path.join(dir, "dates.json")); } catch { /* no upload in this mode */ }
    const axis = new Set(axisList);
    const ext = readExtensionState(dir);
    const workbookLast = ext.state === "extended" ? ext.workbookLastDate : undefined;
    const list = await targets(mode, dir);
    running.total = list.length;
    const { rows, noCharts, noAlert } = await compareAll(list, {
      alertBars: (symbols) => loadAlertDaily(symbols, ALERT_FROM, SYMBOLS_PER_READ),
      chartsBars: (t) => (t.charts === "workbook" ? workbookBars(dir, t.ticker, axisList) : hubBars(t.ticker, axis)),
      axis, workbookLast,
      onName: () => { if (running) running.done++; },
    });
    // Not one name on both sides is a broken read (an empty database, a lost cache), not a report.
    if (!rows.length && list.length) throw new Error(`none of ${list.length} names had bars on both sides (${noCharts.length} none on Charts, ${noAlert.length} none in the alert database)`);
    rows.sort((a, b) => severity(b) - severity(a) || a.ticker.localeCompare(b.ticker));
    const flags: Record<PriceFlag["kind"], number> = { units: 0, scale: 0, step: 0, stops: 0 };
    for (const r of rows) for (const k of new Set(r.flags.map((f) => f.kind))) flags[k]++;
    const report: PriceCompareReport = {
      mode, ranAt: new Date().toISOString(), tookMs: Date.now() - t0, alertFrom: ALERT_FROM, workbookLast,
      counts: {
        names: rows.length,
        workbook: rows.filter((r) => r.charts === "workbook").length,
        store: rows.filter((r) => r.charts === "store").length,
        agree: rows.filter((r) => !hasIssue(r)).length,
        over1: rows.filter((r) => r.over1 > 0).length,
        flagged: rows.filter((r) => r.flags.length > 0).length,
        alertOnly: rows.filter((r) => r.alertOnly > 0).length,
        noOverlap: rows.filter((r) => r.shared === 0).length,
        flags,
      },
      noCharts, noAlert, rows,
    };
    writeReport(mode, report);
    const msg = `${rows.length} names compared, ${report.counts.over1} with a day over 1%, ${report.counts.flagged} flagged (${Math.round(report.tookMs / 1000)} s)`;
    console.log(`[price-compare] ${mode}: ${msg}`);
    return msg;
  } catch (e: any) {
    const message = e?.message ?? String(e);
    console.error(`[price-compare] ${mode}: ${message}`);
    if (prev) writeReport(mode, { ...prev, lastError: { at: new Date().toISOString(), message } });
    return `failed: ${message}`;
  } finally {
    running = null;
  }
}

/** One name again, with the days themselves (for the panel's drill-down). */
export async function priceCompareDetail(ticker: string, mode: DataMode = getActiveMode()) {
  const t = ticker.toUpperCase();
  const row = readPriceCompare(mode)?.rows.find((r) => r.ticker === t);
  if (!row) return null;
  const dir = modeDataDir(mode);
  const axisList: string[] = readJson(path.join(dir, "dates.json"));
  const axis = new Set(axisList);
  const chartsBars = row.charts === "workbook" ? workbookBars(dir, t, axisList) : hubBars(t, axis);
  const alert = (await loadAlertDaily([row.symbol], ALERT_FROM, 1)).get(row.symbol);
  if (!chartsBars || !alert) return { row, error: !chartsBars ? "Charts has no bars for it now" : "the alert database has no bars for it now" };
  const ext = readExtensionState(dir);
  const fresh = compareBars({ ticker: t, symbol: row.symbol, charts: row.charts === "workbook" ? "workbook" : "store" }, chartsBars, alert, axis, { workbookLast: ext.state === "extended" ? ext.workbookLastDate : undefined, detail: true });
  const { detail, ...rest } = fresh;
  const cap = <T,>(xs: T[]) => ({ list: xs.slice(-DETAIL_CAP), more: Math.max(0, xs.length - DETAIL_CAP) });
  return {
    row: rest,
    days: cap(detail!.days),
    alertOnly: cap(detail!.alertOnly),
    offAxis: cap(detail!.offAxis),
    chartsOnly: cap(detail!.chartsOnly),
  };
}

function msUntil(h: number, m: number): number {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

export function registerPriceCompareRoutes(app: Express, schedule: boolean): void {
  // The report, every name with an issue (all of them with ?all=1), and the run in progress.
  app.get("/api/price-sources", (req, res) => {
    const mode = getActiveMode();
    const report = readPriceCompare(mode);
    const all = req.query.all === "1";
    res.json({
      mode,
      running: priceCompareProgress(),
      scheduled: schedule,
      report: report && { ...report, rows: all ? report.rows : report.rows.filter(hasIssue), listed: all ? "all" : "issues" },
    });
  });
  app.get("/api/price-sources/name/:ticker", async (req, res) => {
    try {
      const d = await priceCompareDetail(String(req.params.ticker));
      if (!d) return res.status(404).json({ error: "not in the report" });
      res.json(d);
    } catch (e: any) {
      res.status(502).json({ error: e?.message ?? String(e) });
    }
  });
  // Start a run now (the report is only read; nothing else changes). Answers at once.
  app.post("/api/price-sources/run", (_req, res) => {
    const was = priceCompareProgress();
    if (!was) void runPriceCompare();
    res.status(202).json({ started: !was, running: priceCompareProgress() });
  });

  if (!schedule) return;
  const loop = () => setTimeout(() => { void runPriceCompare().finally(loop); }, msUntil(RUN_UTC.h, RUN_UTC.m));
  loop();
  // After a restart, a missing or old report is redone once the deploy has settled.
  setTimeout(() => {
    const r = readPriceCompare();
    if (!r || Date.now() - Date.parse(r.ranAt) > STALE_MS) void runPriceCompare();
  }, 15 * 60 * 1000);
  console.log(`[price-compare] scheduled: daily at ${RUN_UTC.h}:${String(RUN_UTC.m).padStart(2, "0")} UTC`);
}
