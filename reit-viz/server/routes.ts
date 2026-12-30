import { startEarningsLastSchedule, refreshEarningsLast, earningsLastResponse, reportsByTicker } from "./earningsLast";
import { initScanPrewarm, recordScanRequests, schedulePrewarm, getPrewarmStatus, pinScans } from "./scanPrewarm";
import { SI_PREWARM_SCANS } from "@shared/shortInterestSources";
import type { Express, Request, Response } from "express";
import type { Server } from "http";
import express from "express";
import fs from "fs";
import path from "path";
import { execFile, spawn } from "child_process";
import { storage, addStall, listStalls, clearStalls } from "./storage";
import multer from "multer";
import * as XLSX from "xlsx";
import { registerChatRoute } from "./chatRoute";
// Bundled into the server build (esbuild inlines JSON) — the deploy ships only
// dist/, so macro dates must ride inside the bundle, not as a loose file.
import macroEventsJson from "./macro-events.json";
import { toRatioSource, compareRatiosWithLive, type RatioSource, type RatioReport } from "./ratioCompare";
import { realignTickerData, realignTickerFiles, realignTickerFilesAsync, mergeTickerDataByDate, dropStrayDuplicates, rleDecode, rleEncode, sameAxis, type RleArray } from "./realign";
import { isInverseValuation, nullRvRow, rvVerdictRow, type RvVerdictRow } from "@shared/rvVerdict";
import { computeSeriesAudit } from "./seriesAudit";
import { computeValuationAsOf } from "./valuationAsOf";
import { fetchWholeHistory, fetchYahooPrices, fetchYahooPricesPaced, resolvePriceSymbol, yahooSymbolCandidates, type YahooPriceData } from "./yahooPrices";
import { chartBarsFor, chartBarsStatus, type WorkbookNameState } from "./bars/chartBars";
import { harsiReadings, barsFromColumns, workbookBars, HARSI_MAX_CHARTS } from "./harsiSetup";
import { weekendGuardStats } from "./weekendGuard";
import { sourceStamp } from "./bars/switch";
import { fetchYahooIntraday } from "./intradayPrices";
import { getAdvBatch } from "./adv";
import { engleGranger } from "./cointegration";
import { parseRelMultOpts, parseMaStateOpts } from "./pairsScreenExtras";
import { screenPairMaps } from "./pairsScreen";
import { engineOnNode } from "./engine";
import { registerYieldCorrRoutes, yieldCorrStatus } from "./yieldCorr";
import { earningsSymbolIndex, tagEarningsRows } from "./earningsSymbols";
import { loadEarningsHistory } from "./earningsHistory";
import { loadDividendHistory } from "./dividendHistory";
import { reportedExDates } from "@shared/reportedExDates";
import { reportedPrintDates } from "@shared/reportedPrints";
import { nyClock } from "@shared/usMarketCalendar";
import { EVENT_WINDOWS, EVENT_WINDOWS_POST, eventHasPreWindows, fillEventStats, isMacroEvent, type EventType } from "@/lib/eventWindowStats";
import { computeBasketIndex, DenseSeries, type BasketSpec, type MemberSeries } from "./basketIndex";
import { capSnapshotIndex, capWeightNote, outsideCapSeries, yahooMemberSeries, yahooOwnCloses, type BasketCoverage } from "./basketYahoo";
import { getMarketCaps, marketCapStatus } from "./marketCaps";
import { getMarketHolidays } from "./marketHolidays";
import { derivedPairs, isDerivedSeriesMetric, isFreshAt, maxStaleLag, RENAMED_METRICS } from "@shared/derivedMetrics";
import { isGrowthAdjPlain } from "@shared/growthAdjusted";
import { parseTransformName } from "@shared/fundamentalTransforms";
import { computeRevisionMomentum, fyFamilyOf, type RevisionMomentum } from "@shared/revisionMomentum";
import { parseConceptMetric, resolveConceptMetricName } from "@shared/fundamentalConcepts";
import { isReportedDerivedName, scopedReportedName, reportedDerivedMapped } from "@shared/derivedMetrics";
import { registerFundamentalsRoutes, ingestFundamentalsFromWorkbook, parseFundamentalsSheets, applyFundamentalsDirIfAny } from "./fundamentals/routes";
import { projectFundamentals, readProjectionManifest } from "./fundamentals/project";
import { readCatalog, catalogFile as fundamentalsCatalogFile, type Catalog as FundamentalsCatalog } from "./fundamentals/store";
import { SI_DELTA_REPORTS, siDeltaAt } from "@shared/siDelta";
import {
  driverOf as regimeDriverOf, buildKnown as buildRegimeKnown, regimeTimeline, crossTimeline, labelDates as labelRegimeDates, statesForReturns,
  regimeStats, afterStats, flattenAfter, dailyReturns, peerExcess, flattenStats, normalizeSpec as normalizeRegimeSpec, timelineSummary, sensitivityGrid,
  rankToday, validateRegimeRank, regimeCourseAll,
  type RegimeSpec, type KnownPoint, type RawPoint as RegimeRawPoint,
} from "@shared/macroRegimes";
import { periodStartDate, quarterBounds } from "@shared/periodStart";
import { parseSeasonalOpts, seasonalWindowPaths } from "@shared/seasonalScan";
import {
  perfFindDateIdx, perfSubtractDays, perfCloseAt, perfCloseAtForward, PERF_MONTHS, perfPeriodContext, perfFillPeriodRow,
  perfFillQuarterRel, perfMonthStats, perfFillMonthlyRow, seasonalPricing, perfFillSeasonalRow, perfAxis, perfBars, perfDropSubBarPeriods,
} from "./perfCore";
import { parseBarMode, coarseIdxMap, type BarMode } from "@shared/barMode";
import {
  PRICE_CHANGE, changeBy, changeSpec, normalizeMetricParam, parseChangeParam, seriesForWith, type ChangeSpec, type PercentStorage,
} from "@shared/metricChange";
import { yieldToLoop, acquireDataRead, releaseDataRead, isDataWriteActive, beginDataWrite, onDataWritten } from "./dataWriteLock";
import { modeDataDir, sharedDataDir, getActiveMode, setActiveMode, isDataMode, dataModeStatus, onDataModeChanged, type DataMode } from "./dataMode";
import {
  applyClassOverrides, loadClassOverrides, saveClassOverrides, backupClassOverrides, sanitizeOverride, classOverridesMtime,
  type ClassOverrideMap,
} from "./classificationOverrides";
import { isRetiredMetric } from "../shared/retiredMetrics";
import { toDateRuns, type DateRuns } from "@shared/dateRuns";

// Ticker data lives in the active mode's folder (data/modes/<mode>/, server/dataMode.ts); shared caches in data/.

function readExtensionStateSync(): { state?: string; workbookLastDate?: string; extendedThrough?: string; extended?: number; appliedAt?: string; skipped?: Record<string, string> } {
  try { return JSON.parse(fs.readFileSync(path.join(modeDataDir(), "price-extension.json"), "utf-8")); } catch { return {}; }
}

function readJSON(filePath: string) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

// Cache dates in memory
let datesCache: string[] | null = null;
function getDates(): string[] {
  if (!datesCache) {
    const file = path.join(modeDataDir(), "dates.json");
    // A data mode with no upload yet has no date axis (not cached: the upload
    // that creates it resets datesCache anyway).
    if (!fs.existsSync(file)) return [];
    datesCache = readJSON(file);
  }
  return datesCache!;
}

/** The active mode's tickers.json AS UPLOADED — [] for a data mode with no upload yet.
 *  Only for the workbook baseline (/api/tickers, /api/global-universe) and ticker lists. */
function readTickersMetaRaw(): any[] {
  const file = path.join(modeDataDir(), "tickers.json");
  return fs.existsSync(file) ? readJSON(file) : [];
}

/** The active mode's tickers.json with the user's classification overrides applied
 *  (server/classificationOverrides.ts). Every computation that groups or labels names by
 *  classification reads this, so a reclassified name is in its new group app-wide. */
function readTickersMeta(): any[] {
  return applyClassOverrides(readTickersMetaRaw());
}

// ── Full-universe ticker scans ──────────────────────────────────────────────
// batch-metrics / batch-trailing-multi read and parse every multi-MB ticker
// file (~10 s each on prod). Run synchronously they froze the whole server, so
// every other request — workspace menu/load, page data — waited behind them.
// They now yield to the event loop between files, cache their result per
// request until any ticker file changes, and share one scan between identical
// concurrent requests.

const SCAN_SIG_FILES = [
  "dates.json", "tickers.json", "events.json", "sources.json", "data.json",
  "excluded-tickers.json",
];

/** `withClassOverrides`: the response carries classifications (cachedScanRoute handlers
 *  stamp class fields / build peer groups), so a reclassification must invalidate it. The
 *  value-only scans (batch-metrics/-trailing-multi/-series) leave it out — an edit on the
 *  Universe tab must not throw away a ~10 s warm scan whose numbers did not change. */
function tickerDataSignature(tickerDir: string, files: string[], withClassOverrides = false): string {
  let max = 0;
  for (const f of files) {
    try { const m = fs.statSync(path.join(tickerDir, f)).mtimeMs; if (m > max) max = m; } catch { /* vanished */ }
  }
  // Top-level data files the scans read (dates, tickers, events, overrides…).
  // Only these: background caches in data/ (earnings-calendar.json every 3 h,
  // adv-cache.json, baskets.json …) used to change the signature and throw
  // away every warm scan without any ticker data changing.
  let top = 0;
  for (const name of SCAN_SIG_FILES) {
    try { const m = fs.statSync(path.join(modeDataDir(), name)).mtimeMs; if (m > top) top = m; } catch { /* absent */ }
  }
  if (withClassOverrides) top = Math.max(top, classOverridesMtime());
  return `${getActiveMode()}:${files.length}:${max}:${top}`;
}

const SCAN_CACHE_MAX = 24;
/** /api/quotes/live answers a symbol asked for again within this from the quote fetched then. */
const LIVE_QUOTE_TTL_MS = 30_000;
const liveQuoteCache = new Map<string, { at: number; quote: import("./bars/quotes").LiveQuote }>();
const scanCache = new Map<string, { sig: string; value: unknown }>();
const scanInflight = new Map<string, Promise<unknown>>();

async function cachedScan<T>(key: string, sig: string, compute: () => Promise<T>): Promise<T> {
  const hit = scanCache.get(key);
  if (hit && hit.sig === sig) {
    scanCache.delete(key); scanCache.set(key, hit); // LRU touch
    return hit.value as T;
  }
  const flightKey = `${key}|${sig}`;
  const running = scanInflight.get(flightKey);
  if (running) return running as Promise<T>;
  const p = compute().then((value) => {
    scanCache.set(key, { sig, value });
    while (scanCache.size > SCAN_CACHE_MAX) scanCache.delete(scanCache.keys().next().value!);
    return value;
  }).finally(() => scanInflight.delete(flightKey));
  scanInflight.set(flightKey, p);
  return p;
}

/** Route wrapper for the other full-universe scans: caches the handler's JSON
 *  response per (route, params) until the data files change, and makes
 *  identical concurrent requests wait for the first one instead of rescanning.
 *  The handlers themselves yield between ticker files. */
function cachedScanRoute(name: string, handler: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const tickerDir = path.join(modeDataDir(), "tickers");
    let sig = "none";
    try { sig = tickerDataSignature(tickerDir, fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json")), true); } catch { /* no data */ }
    // Path params too (e.g. /api/metric/:metric/latest) — otherwise every metric shares one entry.
    const key = `${name}:${JSON.stringify(req.params ?? {})}:${JSON.stringify(req.method === "GET" ? req.query : req.body ?? null)}`;
    const flightKey = `${key}|${sig}`;
    const running = scanInflight.get(flightKey);
    if (running) await running.catch(() => {});
    const hit = scanCache.get(key);
    if (hit && hit.sig === sig) {
      scanCache.delete(key); scanCache.set(key, hit);
      return res.json(hit.value);
    }
    let finish!: () => void;
    scanInflight.set(flightKey, new Promise<void>((r) => { finish = r; }));
    const sendJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        scanCache.set(key, { sig, value: body });
        while (scanCache.size > SCAN_CACHE_MAX) scanCache.delete(scanCache.keys().next().value!);
      }
      return sendJson(body);
    }) as typeof res.json;
    try { await handler(req, res); } finally { scanInflight.delete(flightKey); finish(); }
  };
}

// tickers.json upsert for an uploaded ticker that already exists. Workbooks
// without a Tickerlist (e.g. Bloomberg BQL sheets) carry no classification —
// the parser fills "" / "Other" / the bare symbol — so a field that says
// nothing keeps the existing value instead of wiping the ticker's sector.
// A name the parser only made up (nameSource "lookup": the ticker for a blank name) never replaces
// an existing name. updateMode ("Update Dates") also unions the metric list.
/** Batch uploads: one ratio report across the job's workbooks. */
function mergeRatioReports(a: RatioReport | undefined, b: RatioReport | undefined): RatioReport | undefined {
  if (!a || !b) return a ?? b;
  const compare = { ...a.compare };
  for (const [name, per] of Object.entries(b.compare)) compare[name] = { ...(compare[name] ?? {}), ...per };
  return { mode: b.mode, tickers: { ...a.tickers, ...b.tickers }, compare };
}

function mergeTickerMeta(prev: any, next: any, updateMode: boolean): any {
  const says = (k: string, v: any) =>
    v != null && v !== "" && v !== "Other" && !(k === "name" && v === next.ticker);
  const merged: any = { ...prev };
  for (const [k, v] of Object.entries(next)) {
    if (k === "metrics" || k === "dates" || k === "nameSource") continue;
    if (k === "name" && next.nameSource === "lookup" && says(k, prev[k])) continue;
    if (says(k, v) || !says(k, prev[k])) {
      merged[k] = v;
      if (k === "name") {
        if (next.nameSource) merged.nameSource = next.nameSource;
        else delete merged.nameSource;
      }
    }
  }
  merged.metrics = (updateMode
    ? Array.from(new Set([...(prev.metrics || []), ...(next.metrics || [])]))
    : next.metrics || []).filter((m: string) => !isRetiredMetric(m));
  merged.dates = updateMode ? Math.max(prev.dates || 0, next.dates || 0) : next.dates;
  return merged;
}

/** Replace-mode uploads: make a freshly parsed output dir (tickers/*.json +
 *  dates/events/tickers.json, as parse-workbook.py writes them) the live
 *  dataset. The parser used to write straight into data/ after the old files
 *  were deleted, so readers saw a half-built dataset for minutes and a failed
 *  parse left nothing; now it parses into a temp dir and this swaps it in.
 *  Caller holds the data-write lock. */
// A Bloomberg sheet whose BQL query errored parses to nothing (one bad item
// fails the whole query). On a Replace that used to DROP the name; keep its
// current data instead, realigned onto the new date axis, with its tickers.json
// entry and events. parse-workbook.py lists them in failed-sheets.json.
export async function carryOverFailedSheets(parsedDir: string, dataDir: string): Promise<string[]> {
  let failed: { ticker: string; error?: string }[] = [];
  try { failed = JSON.parse(fs.readFileSync(path.join(parsedDir, "failed-sheets.json"), "utf-8")); } catch { return []; }
  if (!Array.isArray(failed) || !failed.length) return [];
  let oldDates: string[] = [], newDates: string[] = [], newTickers: any[] = [], oldTickers: any[] = [];
  let newEvents: Record<string, any> = {}, oldEvents: Record<string, any> = {};
  try { oldDates = readJSON(path.join(dataDir, "dates.json")); newDates = readJSON(path.join(parsedDir, "dates.json")); } catch { return []; }
  try { newTickers = readJSON(path.join(parsedDir, "tickers.json")); } catch { /* none */ }
  try { oldTickers = readJSON(path.join(dataDir, "tickers.json")); } catch { /* none */ }
  try { newEvents = readJSON(path.join(parsedDir, "events.json")); } catch { /* none */ }
  try { oldEvents = readJSON(path.join(dataDir, "events.json")); } catch { /* none */ }
  const idxByDate = new Map(newDates.map((d, i) => [d, i] as [string, number]));
  const kept: string[] = [];
  for (const f of failed) {
    const t = String(f?.ticker || "").toUpperCase();
    const src = path.join(dataDir, "tickers", `${t}.json`), dst = path.join(parsedDir, "tickers", `${t}.json`);
    if (!t || !fs.existsSync(src) || fs.existsSync(dst)) continue;
    await yieldToLoop();
    const re = realignTickerData(readJSON(src), oldDates, idxByDate, newDates.length);
    fs.writeFileSync(dst, JSON.stringify(re));
    const meta = oldTickers.find((x: any) => x?.ticker === t);
    if (meta && !newTickers.some((x: any) => x?.ticker === t)) newTickers.push(meta);
    if (oldEvents[t] && !newEvents[t]) newEvents[t] = oldEvents[t];
    kept.push(t);
  }
  if (kept.length) {
    fs.writeFileSync(path.join(parsedDir, "tickers.json"), JSON.stringify(newTickers, null, 2));
    fs.writeFileSync(path.join(parsedDir, "events.json"), JSON.stringify(newEvents, null, 2));
    console.warn(`[replace] Bloomberg query failed for ${kept.join(", ")} — kept their existing data (${failed.map((f) => `${f.ticker}: ${String(f.error || "").slice(0, 80)}`).join("; ")})`);
  }
  return kept;
}

/**
 * A Replace deletes every ticker file before copying the parsed ones in. When
 * Bloomberg's queries failed (e.g. "BQL Compute Capacity, request is blocked")
 * the parse has few or no names and an EMPTY date axis — carrying the failed
 * names over would realign their history onto zero dates, wiping the dataset.
 * Refuse before anything is touched: nothing parsed, no dates, or more sheets
 * failed than parsed.
 */
export function assertReplaceIsUsable(parsedDir: string): void {
  const read = (f: string): any => { try { return JSON.parse(fs.readFileSync(path.join(parsedDir, f), "utf-8")); } catch { return undefined; } };
  const tickers = read("tickers.json"), dates = read("dates.json"), failed = read("failed-sheets.json");
  const nParsed = Array.isArray(tickers) ? tickers.length : null;
  const nDates = Array.isArray(dates) ? dates.length : null;
  const nFailed = Array.isArray(failed) ? failed.length : 0;
  const why = nFailed
    ? ` Bloomberg query failed for ${nFailed} sheet${nFailed === 1 ? "" : "s"} (${String(failed[0]?.error || "").slice(0, 100)}) — re-run the queries in Bloomberg, save, and upload again.`
    : "";
  if (nParsed === 0 || nDates === 0) {
    throw new Error(`Replace refused: the workbook produced ${nParsed ?? 0} names and ${nDates ?? 0} dates.${why} Your existing data was left unchanged.`);
  }
  if (nParsed != null && nFailed > nParsed) {
    throw new Error(`Replace refused: only ${nParsed} names parsed and ${nFailed} failed.${why} Your existing data was left unchanged.`);
  }
}

async function swapInParsedDataset(parsedDir: string, dataDir: string): Promise<void> {
  const tickerDir = path.join(dataDir, "tickers");
  if (!fs.existsSync(tickerDir)) fs.mkdirSync(tickerDir, { recursive: true });
  assertReplaceIsUsable(parsedDir);
  await carryOverFailedSheets(parsedDir, dataDir);
  for (const f of fs.readdirSync(tickerDir)) {
    const fp = path.join(tickerDir, f);
    if (fs.statSync(fp).isFile()) fs.unlinkSync(fp);
    else fs.rmSync(fp, { recursive: true, force: true });
  }
  const parsedTickers = path.join(parsedDir, "tickers");
  if (fs.existsSync(parsedTickers)) {
    for (const f of fs.readdirSync(parsedTickers)) {
      await yieldToLoop();
      const from = path.join(parsedTickers, f), to = path.join(tickerDir, f);
      try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); } // EXDEV etc.
    }
  }
  for (const f of ["dates.json", "events.json", "tickers.json"]) {
    const from = path.join(parsedDir, f);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dataDir, f));
  }
}

// Endpoints that read ticker data (data/tickers, dates/tickers/events.json).
// While an upload / ingest / wipe is writing, these wait for it to finish
// (see dataWriteLock.ts); everything else — workspaces, prefs, presets, job
// progress polling — keeps answering.
const DATA_READ_ROUTE = /^\/api\/(ticker|tickers|dates|events|earnings-history|dividend-history|batch-[a-z-]+|performance|metric|ohlcv|pairs|pairs-screen|peer-relative|correlation|scatter|scatter-backtest|rv-verdict-batch|cohort-backtest|formula|basket|liquidity|workbook|metric-catalog|fundamentals)(\/|$)/;

// ── Fundamentals metric catalog (server/fundamentals/store.ts) ──
// Units of parsed fundamentals come from the catalog, not from the metric
// name: a "<row> (Q)" whose unit is pct is stored as a fraction (×100 on
// display); its transforms are already in display units. Cached per catalog
// file mtime so the batch endpoints don't re-read it per ticker.
let catalogCache: { file: string; mtime: number; catalog: FundamentalsCatalog } | null = null;
function activeCatalog(): FundamentalsCatalog {
  const file = fundamentalsCatalogFile(sharedDataDir());
  let mtime = -1;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* no catalog */ }
  if (!catalogCache || catalogCache.file !== file || catalogCache.mtime !== mtime) {
    catalogCache = { file, mtime, catalog: readCatalog(sharedDataDir()) };
  }
  return catalogCache.catalog;
}
const isPercentFundamental = (base: string): boolean => activeCatalog().metrics[base]?.unit === "pct";
/** Display multiplier for a catalog metric or transform, or null when `metric` is neither. */
function fundamentalDisplayMult(metric: string): number | null {
  const t = parseTransformName(metric);
  if (t) {
    // "%" in percent, Δpts / Δbps in display units; the plain TTM sum keeps the base's unit
    if (t.comparator) return 1;
    return fundamentalDisplayMult(t.base) ?? 1;
  }
  const c = parseConceptMetric(metric); // "Reported · Occupancy (Q)": the concept's unit decides
  if (c) return c.concept.units[0] === "pct" ? 100 : 1;
  const e = activeCatalog().metrics[metric];
  if (!e) return null;
  return e.unit === "pct" ? 100 : 1;
}
const conceptRowOf = (ticker: string, id: string): string | undefined => activeCatalog().concepts?.[ticker.toUpperCase()]?.[id]?.row;
/** Per-company resolution of the cross-company virtual names:
 *   "Reported · FFO per share (Q) YoY %" → "DLR · Core FFO per share ex promote (Q) YoY %"
 *   "P / Reported FFO (TTM)"             → "P / Reported FFO (TTM) @ DLR" (when every concept leg is mapped)
 *  through the catalog's concept map; null when the company lacks a row. */
function resolveReportedMetric(ticker: string | undefined, metric: string): string | null {
  if (isReportedDerivedName(metric)) {
    if (!ticker) return null;
    const T = ticker.toUpperCase();
    return reportedDerivedMapped(metric, (id) => !!conceptRowOf(T, id)) ? scopedReportedName(metric, T) : null;
  }
  if (!metric.startsWith("Reported · ")) return metric;
  if (!ticker) return null;
  return resolveConceptMetricName(metric, ticker.toUpperCase(), (id) => conceptRowOf(ticker, id));
}

export async function registerRoutes(server: Server, app: Express) {
  // Remember the full-universe scan requests the app makes and replay them in
  // the background after a restart / data write (server/scanPrewarm.ts).
  initScanPrewarm(modeDataDir());
  // Short Interest (both sources) is warm after every restart and data write (docs/finra-si-check-plan.md).
  pinScans(SI_PREWARM_SCANS);
  const lastDateIdx = () => { try { const n = getDates().length; return n ? n - 1 : null; } catch { return null; } };
  // The alert app's copy of the auto baskets (server/lists/auto.ts) follows tag, reclassification and hidden-name
  // edits: a write that went through pokes it (listsChanged writes a few seconds after the last poke).
  app.use((req, res, next) => {
    if (req.method === "POST" && /^\/api\/(ticker-labels|classification-overrides|excluded-tickers)(\/|$)/.test(req.path)) {
      res.on("finish", () => { if (res.statusCode < 400) void import("./lists/copy").then((m) => m.listsChanged()); });
    }
    next();
  });
  app.use(recordScanRequests([
    "/api/batch-metrics", "/api/batch-trailing", "/api/batch-trailing-multi", "/api/batch-series",
    "/api/batch-revision-momentum", "/api/batch-performance", "/api/performance",
    "/api/performance/monthly-seasonality", "/api/performance/event-returns", "/api/performance/seasonal-patterns",
    "/api/series-audit", "/api/scatter", "/api/scatter-backtest",
  ], lastDateIdx));
  {
    const prewarmOpts = {
      port: parseInt(process.env.PORT || "5000", 10),
      lastIdx: lastDateIdx,
      signature: () => {
        const tickerDir = path.join(modeDataDir(), "tickers");
        try { return tickerDataSignature(tickerDir, fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json"))); } catch { return "none"; }
      },
    };
    schedulePrewarm("server start", 90_000, prewarmOpts);
    app.get("/api/prewarm-status", (_req, res) => res.json(getPrewarmStatus()));
    app.get("/api/data/migrations", async (_req, res) => res.json((await import("./dataMigrations")).migrationStatus(modeDataDir())));
    onDataWritten((label) => schedulePrewarm(`after ${label}`, 30_000, prewarmOpts));
  }

  // ── Stock Alerts: the alert app's actions over gRPC (server/stockAlerts/) ──
  // A failure here must not take the rest of viz down.
  try {
    const { registerStockAlertsRoutes } = await import("./stockAlerts/routes");
    registerStockAlertsRoutes(app);
  } catch (e: any) {
    console.error("[stock-alerts] bridge not registered:", e?.message ?? e);
  }

  // ── Data-source mode (Bloomberg / FactSet — server/dataMode.ts) ──
  // Switching drops every cache built from the old mode's files and points the
  // prewarm list at the new mode's; the write-lock release then re-runs the
  // prewarm and price extension for the new mode like after any data write.
  onDataModeChanged(() => {
    datesCache = null;
    scanCache.clear();
    initScanPrewarm(modeDataDir());
  });
  app.get("/api/data-mode", (_req, res) => res.json(dataModeStatus()));
  app.post("/api/data-mode", express.json(), async (req, res) => {
    const mode = req.body?.mode;
    if (!isDataMode(mode)) return res.status(400).json({ error: `unknown data mode "${mode}"` });
    // A running upload captured the old mode's folder when it started.
    const busy = [...parseJobs.values()].some((j) => j.status === "uploading" || j.status === "parsing" || j.status === "writing");
    if (busy) return res.status(409).json({ error: "An upload is still running — switch modes when it has finished." });
    try {
      const changed = await setActiveMode(mode);
      res.json({ changed, ...dataModeStatus() });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  // ── Price extension: the store's daily bars past the workbook's last date ──
  // (server/priceExtension.ts). The before-write hook is always installed —
  // an extended dataset must be stripped before any other write even when the
  // scheduler is off; runs are scheduled in production or with PRICE_EXTEND=1.
  {
    const pe = await import("./priceExtension");
    pe.initPriceExtension(
      {
        dataDir: (mode) => modeDataDir(mode),
        invalidate: () => { datesCache = null; },
        reports: (dir) => reportsByTicker(dir),
        // Re-stamp the uploaded fundamentals onto the extended axis when the last
        // projection ran on the stripped one (an upload's own projection always
        // does): prints dated after the workbook's last date land in the series.
        afterExtend: async (dir, appliedAt) => {
          // FINRA short interest (server/finraShortInterest.ts): re-stamp onto the extended axis.
          await (await import("./finraShortInterest")).projectFinraSIIfStale(dir, appliedAt);
          const { readProjectionManifest, projectFundamentals } = await import("./fundamentals/project");
          const { listTables } = await import("./fundamentals/store");
          if (!listTables(sharedDataDir()).length) return;
          const m = readProjectionManifest(dir);
          if (m.updatedAt && m.updatedAt >= appliedAt) return;
          const st = await projectFundamentals(dir, sharedDataDir());
          datesCache = null; scanCache.clear(); catalogCache = null;
          console.log(`[price-extension] fundamentals re-projected onto the extended axis: ${st.seriesWritten} series / ${st.points} points onto ${st.tickersProjected} names (${st.skippedFuture} prints still past the axis)`);
        },
      },
      process.env.NODE_ENV === "production" || process.env.PRICE_EXTEND === "1",
    );
    app.get("/api/price-extension", (_req, res) => res.json(pe.readExtensionState(modeDataDir())));
    // ── FINRA consolidated short interest (server/finraShortInterest.ts) ──
    const finra = await import("./finraShortInterest");
    finra.initFinraSI({
      invalidate: () => { datesCache = null; scanCache.clear(); },
      schedule: process.env.NODE_ENV === "production" || process.env.FINRA_SI === "1",
    });
    app.get("/api/finra-si", (_req, res) => res.json(finra.finraSIStatus()));
    app.post("/api/finra-si/refresh", async (req, res) => {
      try {
        const r = await finra.refreshFinraSI(!!req.body?.force);
        const projection = r.changed || req.body?.project ? await finra.projectFinraSIAllModes("manual refresh") : null;
        res.json({ ...r, projection, status: finra.finraSIStatus() });
      } catch (e: any) { res.status(500).json({ error: e?.message ?? String(e) }); }
    });
    app.post("/api/price-extension/run", async (req, res) => {
      // { mode } runs it for that data mode (the nightly covers both; this is for tests / a manual catch-up).
      const mode = isDataMode(req.body?.mode) ? req.body.mode : undefined;
      try { res.json({ message: await pe.runPriceExtension(!!req.body?.force, mode), state: pe.readExtensionState(modeDataDir(mode)) }); }
      catch (e: any) { res.status(500).json({ error: e?.message ?? String(e) }); }
    });
    app.post("/api/price-extension/strip", async (_req, res) => {
      try { await pe.stripPriceExtension(); res.json({ state: pe.readExtensionState(modeDataDir()) }); }
      catch (e: any) { res.status(500).json({ error: e?.message ?? String(e) }); }
    });
    // ── Workbook names on the store's prices (docs/one-price-source-plan.md step 6, server/workbookPrices.ts) ──
    // GET: the workbook switch, each name's check from the last run and your decisions. POST /decision
    // { ticker, use: "store" | "workbook" | null }: your decision on a name (null forgets it), applied by a run.
    {
      const wp = await import("./workbookPrices");
      const { sourceSwitch } = await import("./bars/switch");
      app.get("/api/workbook-prices", (_req, res) => {
        const st = pe.readExtensionState(modeDataDir());
        const sw = sourceSwitch();
        res.json({ on: sw.workbook, at: sw.workbookAt, workbook: st.workbook ?? null, decisions: wp.readDecisions(modeDataDir()), lastRun: st.lastRun ?? null });
      });
      app.post("/api/workbook-prices/decision", (req, res) => {
        const ticker = String(req.body?.ticker ?? "").trim().toUpperCase();
        const use = req.body?.use;
        if (!ticker || !(use === "store" || use === "workbook" || use === null)) {
          return res.status(400).json({ error: 'send { ticker, use: "store" | "workbook" | null }' });
        }
        if (!pe.readExtensionState(modeDataDir()).workbook?.names?.[ticker]) return res.status(404).json({ error: `${ticker} isn't a checked workbook name` });
        const decisions = wp.setDecision(modeDataDir(), ticker, use);
        pe.runPriceExtension().catch(() => {});
        res.json({ decisions });
      });
    }
    // Nightly screen alerts (server/alerts) — scheduled like the extension.
    const { registerAlertRoutes } = await import("./alerts");
    registerAlertRoutes(app, process.env.NODE_ENV === "production" || process.env.ALERTS_NIGHTLY === "1");
    // Pair Rank › Setups monthly log (server/setupsLog): month-end forward record.
    const { registerSetupsLogRoutes } = await import("./setupsLog");
    registerSetupsLogRoutes(app, process.env.NODE_ENV === "production" || process.env.SETUPS_LOG_NIGHTLY === "1");
    // Weekly Ranks › Vs models (server/vsModels): nightly model readings for every ranking.
    const { registerVsModelsRoutes } = await import("./vsModels");
    registerVsModelsRoutes(app, process.env.NODE_ENV === "production" || process.env.VS_MODELS_NIGHTLY === "1");
    // "Chart says" absolute up/down per name (server/absDirection), for every ranking table.
    const { registerAbsDirectionRoutes } = await import("./absDirection");
    registerAbsDirectionRoutes(app, process.env.NODE_ENV === "production" || process.env.ABS_DIRECTION_NIGHTLY === "1");
    // Daily Ranks (server/dailyRanks): saved groups ranked every trading night.
    const { registerDailyRanksRoutes } = await import("./dailyRanks");
    registerDailyRanksRoutes(app, process.env.NODE_ENV === "production" || process.env.DAILY_RANKS_NIGHTLY === "1");
    // Price sources (server/priceCompare): Charts' daily bars against the alert price database's, every night.
    const { registerPriceCompareRoutes } = await import("./priceCompare");
    registerPriceCompareRoutes(app, process.env.NODE_ENV === "production" || process.env.PRICE_SOURCES_NIGHTLY === "1");
    // The valuations viz sends the alert engine (server/valuationInputs.ts, valuation alerts V2).
    const { registerValuationInputs } = await import("./valuationInputsJob");
    registerValuationInputs(app, process.env.NODE_ENV === "production" || process.env.VALUATION_INPUTS === "1");
    // The copy of the alert price database (server/bars): synced every 15 min, checked weekly. Nothing reads it yet.
    const { registerBarsRoutes } = await import("./bars");
    registerBarsRoutes(app, process.env.NODE_ENV === "production" || process.env.BARS_MIRROR === "1");
    // Direction Ranks (server/directionRanks): which way each stock and pair points on 1H, 1D and 1W, every hour.
    const { startDirectionRanks } = await import("./directionRanks");
    if (process.env.NODE_ENV === "production" || process.env.DIRECTION_RANKS_HOURLY === "1") startDirectionRanks();
    const { registerTickerRenameRoutes } = await import("./tickerRenames");
    registerTickerRenameRoutes(app, {
      sharedDir: sharedDataDir(),
      modeDir: () => modeDataDir(),
      currentTickers: () => { try { return (readJSON(path.join(modeDataDir(), "tickers.json")) as any[]).map((t) => String(t.ticker)); } catch { return []; } },
    });
  }
  app.use(async (req, res, next) => {
    if (!DATA_READ_ROUTE.test(req.path)) return next();
    if (isDataWriteActive()) console.log(`[data-write] ${req.method} ${req.path} waiting for the write to finish`);
    await acquireDataRead();
    let released = false;
    const release = () => { if (!released) { released = true; releaseDataRead(); } };
    res.on("finish", release);
    res.on("close", release);
    next();
  });

  // Chat assistant route
  registerChatRoute(app);
  // Macro → Yield Corr (formerly the standalone :8091 app) — /api/yc/*
  registerYieldCorrRoutes(app);

  // Serve data/macro/ directory as static files (needed for macro JSON in dev mode)
  // NOTE: Only serve macro subdir — ticker data in data/ uses flat arrays,
  // but dist/public/data/tickers/ uses encoded tuples that the client expects.
  // We prefer dist/public/data/macro (where prefetch-macro.cjs and the daily
  // cron write fresh data); fall back to modeDataDir()/macro for older deployments.
  const DIST_MACRO_DIR = path.join(process.cwd(), "dist", "public", "data", "macro");
  // Serve whichever copy of a file is FRESHER, decided per request. A static
  // mount bound at startup can't do that: deploys wipe the dist dir (so the
  // cron's files weren't served until the next restart), and when the dist dir
  // did exist its older cron copy shadowed the server cache refreshed below.
  app.get("/data/macro/:file", (req, res, next) => {
    const file = req.params.file;
    if (!/^[A-Za-z0-9_.-]+\.json$/.test(file)) return next();
    let best: string | null = null;
    let bestMtime = -1;
    for (const dir of [DIST_MACRO_DIR, path.join(sharedDataDir(), "macro")]) {
      try {
        const fp = path.join(dir, file);
        const m = fs.statSync(fp).mtimeMs;
        if (m > bestMtime) { best = fp; bestMtime = m; }
      } catch { /* not in this dir */ }
    }
    if (!best) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(best);
  });
  app.use("/data/macro", express.static(path.join(sharedDataDir(), "macro")));

  // Get all tickers metadata
  app.get("/api/tickers", (_req, res) => {
    try {
      // A data mode with no upload yet has no tickers.json: an empty universe.
      const file = path.join(modeDataDir(), "tickers.json");
      const tickers = fs.existsSync(file) ? readJSON(file) : [];
      res.json(tickers);
    } catch (e) {
      res.status(500).json({ error: "Failed to load tickers" });
    }
  });

  // Get dates array
  app.get("/api/dates", (_req, res) => {
    try {
      res.json(fs.existsSync(path.join(modeDataDir(), "dates.json")) ? getDates() : []);
    } catch (e) {
      res.status(500).json({ error: "Failed to load dates" });
    }
  });

  // Get data for a specific ticker
  app.get("/api/ticker/:symbol", (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    const filePath = path.join(modeDataDir(), "tickers", `${symbol}.json`);
    try {
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: `Ticker ${symbol} not found` });
      }
      const rawData = readJSON(filePath);
      const dates = getDates();
      // ?m=<metric>&m=… → only those metrics (a basket leg needs 1–3 of ~140;
      // the full record is ~5 MB decoded). Absent metrics are simply omitted.
      const mq = req.query.m;
      const want = mq == null ? null : new Set((Array.isArray(mq) ? mq : [mq]).map(String));

      // Decode run-length nulls and return full arrays
      const decoded: Record<string, (number | null)[]> = {};
      for (const [metric, encoded] of Object.entries(rawData)) {
        if (want && !want.has(metric)) continue;
        const arr: (number | null)[] = [];
        for (const item of encoded as (number | string)[]) {
          if (typeof item === "string" && item.startsWith("~")) {
            const count = parseInt(item.slice(1));
            for (let i = 0; i < count; i++) arr.push(null);
          } else {
            arr.push(item as number);
          }
        }
        decoded[metric] = arr;
      }
      
      res.json({ dates, metrics: decoded });
    } catch (e) {
      res.status(500).json({ error: `Failed to load ${symbol}` });
    }
  });

  // Last data index (global date axis) of each stored metric — what the series
  // pickers need to decide which metrics a ticker can plot and which are stale,
  // without the ~5 MB full record. Same file + RLE rules as /api/ticker/:symbol.
  app.get("/api/ticker/:symbol/coverage", (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    const filePath = path.join(modeDataDir(), "tickers", `${symbol}.json`);
    try {
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: `Ticker ${symbol} not found` });
      }
      const rawData = readJSON(filePath);
      const last: Record<string, number> = {};
      for (const [metric, encoded] of Object.entries(rawData)) {
        let pos = 0, lastIdx = -1;
        for (const item of encoded as (number | string | null)[]) {
          if (typeof item === "string" && item.startsWith("~")) { pos += parseInt(item.slice(1)) || 0; continue; }
          if (item !== null && item !== undefined) lastIdx = pos;
          pos++;
        }
        last[metric] = lastIdx; // -1 = stored but empty
      }
      res.json({ last });
    } catch (e) {
      res.status(500).json({ error: `Failed to load ${symbol}` });
    }
  });

  // Get OHLC candle data for a ticker (optimized endpoint)
  app.get("/api/ticker/:symbol/ohlc", (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    const filePath = path.join(modeDataDir(), "tickers", `${symbol}.json`);
    try {
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: `Ticker ${symbol} not found` });
      }
      const rawData = readJSON(filePath);
      const dates = getDates();
      
      const decodeMetric = (encoded: (number | string)[]): (number | null)[] => {
        const arr: (number | null)[] = [];
        for (const item of encoded) {
          if (typeof item === "string" && item.startsWith("~")) {
            const count = parseInt(item.slice(1));
            for (let i = 0; i < count; i++) arr.push(null);
          } else {
            arr.push(item as number);
          }
        }
        return arr;
      };
      
      const open = rawData.open ? decodeMetric(rawData.open) : [];
      const high = rawData.high ? decodeMetric(rawData.high) : [];
      const low = rawData.low ? decodeMetric(rawData.low) : [];
      const close = rawData.close ? decodeMetric(rawData.close) : [];
      
      // Build OHLC array
      const ohlc = [];
      for (let i = 0; i < dates.length; i++) {
        if (close[i] != null) {
          ohlc.push({
            time: dates[i],
            open: open[i] ?? close[i],
            high: high[i] ?? close[i],
            low: low[i] ?? close[i],
            close: close[i],
          });
        }
      }
      
      res.json(ohlc);
    } catch (e) {
      res.status(500).json({ error: `Failed to load OHLC for ${symbol}` });
    }
  });

  // Get a specific metric for a ticker (metric name is URL-encoded)
  app.get("/api/ticker/:symbol/metric/:metric", (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    const metric = req.params.metric;
    const filePath = path.join(modeDataDir(), "tickers", `${symbol}.json`);
    try {
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: `Ticker ${symbol} not found` });
      }
      const rawData = readJSON(filePath);
      const dates = getDates();
      
      const encoded = encodedMetric(rawData, metric, symbol);
      if (!encoded) {
        return res.status(404).json({ error: `Metric ${metric} not found for ${symbol}` });
      }

      const data: { time: string; value: number }[] = [];
      let idx = 0;
      
      for (const item of encoded) {
        if (typeof item === "string" && item.startsWith("~")) {
          idx += parseInt(item.slice(1));
        } else {
          if (idx < dates.length) {
            data.push({ time: dates[idx], value: item as number });
          }
          idx++;
        }
      }
      
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: `Failed to load metric` });
    }
  });

  // ── Batch metric values for all tickers (scatter, ranking, heatmap, etc.) ──
  // Instead of loading full ticker files client-side, extract just the needed values server-side.
  // POST body: { metrics: ["P/FFO FY2", "Dividend Yield"], dateIdx: 4096, avgDays?: 5 }
  // Returns: { data: { ADC: { "P/FFO FY2": 15.2, "Dividend Yield": 4.5 }, ... } }
  app.post("/api/batch-metrics", async (req, res) => {
    try {
      const { metrics, dateIdx, avgDays } = req.body as {
        metrics: string[];
        dateIdx: number;
        avgDays?: number;
      };
      if (!metrics || !Array.isArray(metrics) || metrics.length === 0) {
        return res.status(400).json({ error: "metrics array required" });
      }
      // A data mode with no upload yet has no date axis (the client sends -1): nothing to scan.
      if (getDates().length === 0) return res.json({ data: {} });
      if (typeof dateIdx !== "number" || dateIdx < 0) {
        return res.status(400).json({ error: "valid dateIdx required" });
      }

      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) {
        return res.json({ data: {} });
      }

      // SI delta definitions (computed from Short Interest%, in exchange reports)
      const SI_DELTA_DEFS = SI_DELTA_REPORTS;

      const files = fs.readdirSync(tickerDir).filter(f => f.endsWith(".json"));
      const cacheKey = "batch-metrics:" + JSON.stringify({ metrics, dateIdx, avgDays });
      const payload = await cachedScan(cacheKey, tickerDataSignature(tickerDir, files), async () => {
        const result: Record<string, Record<string, number | null>> = {};

        const avg = avgDays && avgDays > 1 ? avgDays : 0;

        for (const file of files) {
          await yieldToLoop();
          const ticker = file.replace(".json", "");
          try {
            const rawData = readJSON(path.join(tickerDir, file));
            const tickerValues: Record<string, number | null> = {};

            for (const metric of metrics) {
              // Handle computed SI delta metrics
              if (SI_DELTA_DEFS[metric] !== undefined) {
                const siEncoded = rawData["Short Interest%"] as (number | string)[] | undefined;
                if (!siEncoded) { tickerValues[metric] = null; continue; }
                const siMap = decodeMetricToMap(siEncoded);
                // Stale SI (stopped reporting) has no current change.
                if (getValueAtDateIdx(siMap, dateIdx, "Short Interest%") === null) { tickerValues[metric] = null; continue; }
                // Change vs N reports back — already in percentage points.
                tickerValues[metric] = siDeltaAt([...siMap.entries()], dateIdx, SI_DELTA_DEFS[metric]);
                continue;
              }

              const encoded = encodedMetric(rawData, metric, ticker);
              if (!encoded) {
                tickerValues[metric] = null;
                continue;
              }

              if (avg > 0) {
                // Average over [dateIdx - avgDays + 1, dateIdx]
                const decoded = decodeMetricToMap(encoded);
                let sum = 0, count = 0;
                for (let i = dateIdx - avg + 1; i <= dateIdx; i++) {
                  const v = decoded.get(i);
                  if (v !== undefined && v !== null) {
                    sum += v;
                    count++;
                  }
                }
                tickerValues[metric] = count > 0 ? sum / count : null;
              } else {
                // Single value at or before dateIdx — RLE scan keeping last seen value
                let idx = 0;
                let lastValue: number | null = null;
                let lastIdx = -1;
                for (const item of encoded) {
                  if (typeof item === "string" && item.startsWith("~")) {
                    const skip = parseInt(item.slice(1));
                    if (idx + skip > dateIdx) break; // past our target, lastValue holds answer
                    idx += skip;
                  } else {
                    if (idx <= dateIdx && typeof item === "number" && Number.isFinite(item)) { lastValue = item; lastIdx = idx; }
                    if (idx >= dateIdx) break; // found exact or past target
                    idx++;
                  }
                }
                // Stale (last print older than the metric's freshness window) → null.
                tickerValues[metric] = lastValue !== null && isFreshAt(metric, lastIdx, dateIdx) ? lastValue : null;
              }
            }

            // Only include tickers that have at least one non-null value
            const hasValue = Object.values(tickerValues).some(v => v !== null);
            if (hasValue) {
              result[ticker] = tickerValues;
            }
          } catch {
            // Skip tickers with bad data
          }
        }

        return { data: result };
      });
      res.json(payload);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── RV Verdict batch computation ──
  // For each ticker, compute today's two-sided conditional value verdict
  // against its sub-industry peer group:
  //   1. Premium-given-growth percentile (today's premium vs distribution
  //      of premiums seen historically at similar growth differentials)
  //   2. Growth-given-premium percentile (vice versa)
  // The two are combined into Attractive / Neutral / Expensive label.
  // POST body: { tickers (≤ 100), dimension, valMetric, growthMetric, band, asOf? }
  // Returns: { data: RvVerdictRow[] } (shared/rvVerdict.ts: the maths the pages run in the browser)
  app.post("/api/rv-verdict-batch", async (req, res) => {
    try {
      const {
        tickers,
        dimension = "subindustry",
        valMetric = "P/FFO FY2",
        growthMetric = "FY2 FFO Growth",
        band = 0.5,
        asOf,
      } = req.body as {
        tickers: string[];
        dimension?: string;
        valMetric?: string;
        growthMetric?: string;
        band?: number;
        asOf?: string;
      };
      if (!Array.isArray(tickers) || tickers.length === 0) {
        return res.status(400).json({ error: "tickers array required" });
      }
      if (tickers.length > 100) return res.status(400).json({ error: "at most 100 tickers a call" });
      if (typeof band !== "number" || band < 0.1 || band > 2.0) {
        return res.status(400).json({ error: "band must be number in [0.1, 2.0]" });
      }
      const day = typeof asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : undefined;
      const meta = new Map(readTickersMeta().map((t: any) => [String(t.ticker).toUpperCase(), t]));
      // What the pages' computeRvVerdict does (client/src/lib/rvVerdict.ts) with the two series read here, not
      // fetched: the name's class on `dimension`, its valuation and growth against that group's median, then
      // shared/rvVerdict.ts. The growth series is put in percent by the display rule, the cheap side by the name's.
      const data: RvVerdictRow[] = [];
      for (const raw of tickers) {
        await yieldToLoop();
        const ticker = String(raw).toUpperCase();
        const peerClass = String(meta.get(ticker)?.[dimension] ?? "");
        if (!peerClass) { data.push(nullRvRow(ticker, `no ${dimension} classification`)); continue; }
        try {
          data.push(rvVerdictRow(ticker, peerRelativeSeries(ticker, dimension, peerClass, valMetric, "median"), peerRelativeSeries(ticker, dimension, peerClass, growthMetric, "median"), {
            valuationMetric: valMetric, growthMetric, sigmaFactor: band, growthMult: metricDisplayMult(growthMetric), highIsCheap: isInverseValuation(valMetric), asOf: day,
          }));
        } catch (e: any) {
          data.push(nullRvRow(ticker, e?.message ? `error: ${e.message}` : "computation failed"));
        }
      }
      res.json({ data, dimension, valMetric, growthMetric, band, asOf: day ?? null });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "rv-verdict-batch failed" });
    }
  });

  // Display-unit multiplier — MUST mirror client dataService.ts metricMultiplier.
  // Percent-STORED metrics (7.2 = 7.2%: "…Chg%", "…Interest%", SI deltas) get 1;
  // decimal-stored percent-family metrics (0.072 = 7.2%: growth, yields, payout,
  // cap rate, % off 52wk, Bull%/Bear%) get 100. Clients consuming the batch
  // endpoints trust this scaling verbatim (no re-multiply), so a metric missing
  // here renders 100x too small, and an over-covered one 100x too large.
  function metricDisplayMult(metric: string): number {
    const fund = fundamentalDisplayMult(metric);
    if (fund !== null) return fund;
    if (isGrowthAdjPlain(metric)) return 1; // PEG / growth-fit z / %ile (shared/growthAdjusted): plain numbers
    if (metric.includes("Chg%") || metric.includes("Interest%") || metric.startsWith("SI Δ")) return 1;
    return /growth\b/i.test(metric)
      || /\byield\b/i.test(metric)
      || /\bpayout\b/i.test(metric)
      || /cap\s*rate/i.test(metric)
      || /%\s*off\b/i.test(metric)
      || /%\s*change/i.test(metric)
      || metric === "Bull%"
      || metric === "Bear%"
      || metric === "Sales LTM YoY%"
      || /^FCF\/P\b/.test(metric)
      || metric.startsWith("Guidance vs consensus - ")
      || / vs initial( guidance)? %/.test(metric) // guidance walk (shared/derivedMetrics REPORTED_GUIDANCE), decimal
      ? 100 : 1;
  }

  // The display-unit multiplier of each metric asked for (metricDisplayMult): 100 for a percentage stored as a decimal,
  // else 1. For readers of the routes that answer stored values (/api/pairs, /api/peer-relative, /api/scatter,
  // /api/metric/:metric/latest, /api/formula), so they scale as the batch-trailing routes already do.
  // POST body: { metrics: string[] } → { units: { [metric]: 1 | 100 } }
  app.post("/api/metric-units", (req, res) => {
    const metrics = Array.isArray(req.body?.metrics) ? (req.body.metrics as unknown[]).filter((m): m is string => typeof m === "string" && !!m).slice(0, 200) : [];
    res.json({ units: Object.fromEntries(metrics.map((m) => [m, metricDisplayMult(m)])) });
  });

  // ── Batch trailing values for all tickers (valuation overview, heatmap sparklines) ──
  // POST body: { metric: "P/FFO FY2", trailingDays?: 1260, end?: "2026-03-31" (the last date read) }
  // Returns: { data: { ADC: { current: 15.2, values: [...], dates: [...] }, ... } }
  app.post("/api/batch-trailing", cachedScanRoute("/api/batch-trailing", async (req, res) => {
    try {
      const { metric, trailingDays = 1260, end } = req.body as {
        metric: string;
        trailingDays?: number;
        end?: string;
      };
      if (!metric) {
        return res.status(400).json({ error: "metric required" });
      }

      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) return res.json({ data: {} });

      const datesPath = path.join(modeDataDir(), "dates.json");
      const allDates: string[] = fs.existsSync(datesPath) ? readJSON(datesPath) : [];
      let endIdx = allDates.length - 1;
      if (end) while (endIdx >= 0 && allDates[endIdx] > end) endIdx--;

      const mult = metricDisplayMult(metric);

      const files = fs.readdirSync(tickerDir).filter(f => f.endsWith(".json"));
      const result: Record<string, { current: number | null; values: number[]; dates: string[] }> = {};

      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        try {
          const rawData = readJSON(path.join(tickerDir, file));
          const encoded = encodedMetric(rawData, metric, ticker);
          if (!encoded) continue;

          const decoded = decodeMetricToMap(encoded);
          // Build sorted pairs array filtered to valid date range
          const pairs: [number, number][] = [];
          for (const [idx, val] of decoded.entries()) {
            if (idx <= endIdx) pairs.push([idx, val]);
          }
          pairs.sort((a, b) => a[0] - b[0]);
          const lastN = pairs.slice(-trailingDays);
          if (lastN.length === 0) continue;
          // Series that stopped updating has no CURRENT value (shared freshness rule).
          if (!isFreshAt(metric, lastN[lastN.length - 1][0], endIdx)) continue;

          result[ticker] = {
            current: lastN[lastN.length - 1][1] * mult,
            values: lastN.map(p => p[1] * mult),
            dates: lastN.map(p => allDates[p[0]]),
          };
        } catch { /* skip */ }
      }

      res.json({ data: result });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  }));

  // ── Batch trailing for MULTIPLE metrics at once ──
  // POST body: { metrics: ["P/FFO FY2", "Dividend Yield", ...], trailingDays: 250 }
  // Returns: { data: { "P/FFO FY2": { ADC: { current, values, runs }, ... }, ... } }
  // (`runs` = the values' global date indices, shared/dateRuns)
  app.post("/api/batch-trailing-multi", async (req, res) => {
    try {
      const { metrics, trailingDays = 1260 } = req.body as {
        metrics: string[];
        trailingDays?: number;
      };
      if (!metrics || !Array.isArray(metrics) || metrics.length === 0) {
        return res.status(400).json({ error: "metrics array required" });
      }

      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) return res.json({ data: {} });

      // Heatmap "vs History" compares these trailing values against the client's
      // metricMultiplier-scaled snapshot, so scaling must match metricDisplayMult.

      const files = fs.readdirSync(tickerDir).filter(f => f.endsWith(".json"));
      const cacheKey = "batch-trailing-multi:" + JSON.stringify({ metrics, trailingDays });
      const payload = await cachedScan(cacheKey, tickerDataSignature(tickerDir, files), async () => {
        // Result shape: { metricName: { ticker: { current, values, runs } } }
        const result: Record<string, Record<string, { current: number | null; values: number[]; runs: DateRuns }>> = {};
        for (const m of metrics) result[m] = {};
        const lastGlobalIdx = getDates().length - 1;

        for (const file of files) {
          await yieldToLoop();
          const ticker = file.replace(".json", "");
          try {
            const rawData = readJSON(path.join(tickerDir, file));
            for (const metric of metrics) {
              const encoded = encodedMetric(rawData, metric, ticker);
              if (!encoded) continue;
              const mult = metricDisplayMult(metric);
              const decoded = decodeMetricToMap(encoded);
              const pairs: [number, number][] = [];
              for (const [idx, val] of decoded.entries()) {
                pairs.push([idx, val]);
              }
              pairs.sort((a, b) => a[0] - b[0]);
              const lastN = pairs.slice(-trailingDays);
              if (lastN.length === 0) continue;
              if (!isFreshAt(metric, lastN[lastN.length - 1][0], lastGlobalIdx)) continue;
              result[metric][ticker] = {
                current: lastN[lastN.length - 1][1] * mult,
                values: lastN.map(p => p[1] * mult),
                runs: toDateRuns(lastN.map((p) => p[0])),
              };
            }
          } catch { /* skip */ }
        }

        return { data: result };
      });
      res.json(payload);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Batch full series for a few metrics across all tickers ──
  // POST body: { metrics: ["Dividend Yield"] }
  // Returns: { data: { ticker: { metric: { i: number[], v: number[] } } } } — the
  // stored (unscaled) values with their global date indices. Pages that need one
  // or two series for every name (Div Spread, the Heatmap SI Δ columns) use this
  // instead of downloading each ticker's full record (~0.8 MB per name).
  app.post("/api/batch-series", async (req, res) => {
    try {
      const metrics = (req.body?.metrics as string[] | undefined)?.filter((m) => typeof m === "string") ?? [];
      if (!metrics.length || metrics.length > 12) return res.status(400).json({ error: "1-12 metrics required" });
      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) return res.json({ data: {} });
      const files = fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json"));
      const cacheKey = "batch-series:" + JSON.stringify([...metrics].sort());
      const payload = await cachedScan(cacheKey, tickerDataSignature(tickerDir, files), async () => {
        const data: Record<string, Record<string, { i: number[]; v: number[] }>> = {};
        for (const file of files) {
          await yieldToLoop();
          const ticker = file.replace(".json", "");
          try {
            const rawData = readJSON(path.join(tickerDir, file));
            for (const metric of metrics) {
              const encoded = encodedMetric(rawData, metric, ticker);
              if (!encoded) continue;
              const decoded = decodeMetricToMap(encoded);
              const pairs = [...decoded.entries()].sort((a, b) => a[0] - b[0]);
              if (!pairs.length) continue;
              (data[ticker] ??= {})[metric] = { i: pairs.map((p) => p[0]), v: pairs.map((p) => p[1]) };
            }
          } catch { /* skip unreadable ticker */ }
        }
        return { data };
      });
      res.json(payload);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Batch revision momentum for all tickers ──
  // POST body: { metric: "FFO FY2" }
  // Returns: { data: { ADC: { currentEstimate, rev30d, rev60d, rev90d, trailValues, trailDates }, ... } }
  app.post("/api/batch-revision-momentum", cachedScanRoute("/api/batch-revision-momentum", async (req, res) => {
    try {
      // rollAdjust (default on, the app-wide Roll adjust setting): FY1/FY2 estimates are
      // chain-linked across the fiscal-year roll so the step isn't read as a revision.
      const { metric = "FFO FY2", asOf = null, rollAdjust = true } = req.body as { metric?: string; asOf?: string | null; rollAdjust?: boolean };

      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) return res.json({ data: {} });

      const datesPath = path.join(modeDataDir(), "dates.json");
      const allDates: string[] = fs.existsSync(datesPath) ? readJSON(datesPath) : [];
      const fam = rollAdjust !== false ? fyFamilyOf(metric) : null;
      let events: Record<string, any> = {};
      if (fam) { try { events = readJSON(path.join(modeDataDir(), "events.json")) ?? {}; } catch { /* none */ } }
      const toPairs = (encoded: unknown): [number, number][] => {
        if (!encoded) return [];
        const out: [number, number][] = [];
        for (const [idx, val] of decodeMetricToMap(encoded as any).entries()) if (idx < allDates.length) out.push([idx, val]);
        return out;
      };

      const files = fs.readdirSync(tickerDir).filter(f => f.endsWith(".json"));
      const result: Record<string, RevisionMomentum> = {};

      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        try {
          const rawData = readJSON(path.join(tickerDir, file));
          const encoded = rawData[metric];
          if (!encoded) continue;

          const pairs = toPairs(encoded);
          const known = events[ticker]?.fy_roll;
          const roll = fam ? {
            period: fam.period, fy1: toPairs(rawData[fam.fy1]), fy2: toPairs(rawData[fam.fy2]),
            knownRolls: Array.isArray(known) ? known.filter((d: unknown) => typeof d === "string") : undefined,
          } : null;
          const rm = computeRevisionMomentum(pairs, allDates, asOf, roll);
          if (rm.currentEstimate == null) continue;
          result[ticker] = rm;
        } catch { /* skip */ }
      }

      res.json({ data: result });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  }));

  // ── Batch performance returns for all tickers ──
  // POST body: { customStart?: "2025-01-01", customEnd?: "2025-12-31" }
  // Returns preset period returns (1W,1M,3M,6M,12M), custom range, quarterly seasonality
  app.post("/api/batch-performance", cachedScanRoute("/api/batch-performance", async (req, res) => {
    try {
      const { customStart, customEnd } = req.body as { customStart?: string; customEnd?: string };

      const tickerDir = path.join(modeDataDir(), "tickers");
      if (!fs.existsSync(tickerDir)) return res.json({ data: [] });

      const datesPath = path.join(modeDataDir(), "dates.json");
      const dates: string[] = fs.existsSync(datesPath) ? readJSON(datesPath) : [];
      if (dates.length === 0) return res.json({ data: [] });

      const tickersMeta: any[] = readTickersMeta();

      const lastIdx = dates.length - 1;
      const lastDate = dates[lastIdx];

      // Binary search helper
      function findDateIdx(target: string): number {
        let lo = 0, hi = dates.length - 1, best = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (dates[mid] <= target) { best = mid; lo = mid + 1; }
          else hi = mid - 1;
        }
        return best;
      }


      // Find closest value at or before toIdx, searching wider for sparse data
      function findCloseAt(closeMap: Map<number, number>, targetIdx: number, maxSearchBack: number = 20): number | null {
        for (let i = targetIdx; i >= Math.max(0, targetIdx - maxSearchBack); i--) {
          if (closeMap.has(i)) return closeMap.get(i)!;
        }
        return null;
      }

      function findCloseAtForward(closeMap: Map<number, number>, targetIdx: number, maxSearchFwd: number = 20): number | null {
        for (let i = targetIdx; i <= targetIdx + maxSearchFwd; i++) {
          if (closeMap.has(i)) return closeMap.get(i)!;
        }
        return null;
      }

      function priceReturn(closeMap: Map<number, number>, fromIdx: number, toIdx: number): number | null {
        const fromVal = findCloseAtForward(closeMap, fromIdx);
        const toVal = findCloseAt(closeMap, toIdx);
        if (fromVal === null || toVal === null || fromVal === 0) return null;
        return ((toVal - fromVal) / fromVal) * 100;
      }

      // Find the actual last date with close data across all tickers (use dates array end as reference)
      // We use the dates array last date for period offset calculations
      const periodOffsets: Record<string, number> = { "1W": 7, "1M": 30, "3M": 91, "6M": 182, "12M": 365 };
      const periodStartIdx: Record<string, number> = {};
      for (const key of Object.keys(periodOffsets)) {
        periodStartIdx[key] = Math.max(0, findDateIdx(periodStartDate(lastDate, key)));
      }

      let customFromIdx = -1, customToIdx = -1;
      if (customStart && customEnd) {
        customFromIdx = findDateIdx(customStart);
        customToIdx = findDateIdx(customEnd);
      }

      // Quarterly seasonality
      const firstYear = parseInt(dates[0].slice(0, 4));
      const lastYear = parseInt(lastDate.slice(0, 4));
      const qRangeIndices: { quarter: number; fromIdx: number; toIdx: number }[] = [];
      for (let y = firstYear; y <= lastYear; y++) {
        for (const [q, from, to] of quarterBounds(y)) { // from = the prior quarter-end close
          const fi = findDateIdx(from), ti = findDateIdx(to);
          if (fi >= 0 && ti > fi) qRangeIndices.push({ quarter: q, fromIdx: fi, toIdx: ti });
        }
      }

      const files = fs.readdirSync(tickerDir).filter(f => f.endsWith(".json"));
      const tickerMetaMap = new Map(tickersMeta.map((t: any) => [t.ticker, t]));
      const results: any[] = [];

      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        const meta = tickerMetaMap.get(ticker);
        if (!meta) continue;

        const row: any = {
          ticker, name: meta.name || "",
          economy: meta.economy || "", sector: meta.sector || "",
          subsector: meta.subsector || "", industryGroup: meta.industryGroup || "",
          industry: meta.industry || "", subindustry: meta.subindustry || "",
          "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
          custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null,
        };

        try {
          const rawData = readJSON(path.join(tickerDir, file));
          const closeEncoded = rawData.close;
          if (!closeEncoded) { results.push(row); continue; }
          const closeMap = decodeMetricToMap(closeEncoded);

          // Find actual last available close index for this ticker
          let tickerLastIdx = -1;
          for (const idx of closeMap.keys()) {
            if (idx > tickerLastIdx) tickerLastIdx = idx;
          }
          if (tickerLastIdx < 0) { results.push(row); continue; }

          row.lastClose = closeMap.get(tickerLastIdx) ?? null;
          const tickerLastDate = tickerLastIdx < dates.length ? dates[tickerLastIdx] : lastDate;

          // Compute period starts relative to this ticker's last close date
          for (const key of Object.keys(periodOffsets)) {
            const startDate = periodStartDate(tickerLastDate, key);
            const startIdx = Math.max(0, findDateIdx(startDate));
            row[key] = priceReturn(closeMap, startIdx, tickerLastIdx);
          }

          // Custom range
          if (customFromIdx >= 0 && customToIdx >= 0) {
            row.custom = priceReturn(closeMap, customFromIdx, customToIdx);
          }

          // Quarterly seasonality
          const qReturns: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
          for (const qr of qRangeIndices) {
            const ret = priceReturn(closeMap, qr.fromIdx, qr.toIdx);
            if (ret !== null) qReturns[qr.quarter].push(ret);
          }
          for (const q of [1, 2, 3, 4]) {
            const arr = qReturns[q];
            if (arr.length > 0) {
              row[`Q${q}`] = arr.reduce((s: number, v: number) => s + v, 0) / arr.length;
            }
          }
        } catch { /* skip */ }
        results.push(row);
      }

      res.json({ data: results });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  }));

  // Helper: decode an encoded metric into index->value map
  function decodeMetricToMap(encoded: (number | string | null)[]): Map<number, number> {
    const map = new Map<number, number>();
    let idx = 0;
    for (const item of encoded) {
      if (typeof item === "string" && item.startsWith("~")) {
        idx += parseInt(item.slice(1));
      } else {
        // Only store finite numeric values. null/undefined/NaN mark missing
        // data for this date and must NOT be coerced to 0 (a 0 would be
        // arithmetically multiplied by the metric scaler and shown as a
        // legitimate-looking zero on the Valuation page).
        if (typeof item === "number" && Number.isFinite(item)) {
          map.set(idx, item);
        }
        idx++;
      }
    }
    return map;
  }

  // Stored series, or a derived picker metric (HV nD, Volume alias —
  // shared/derivedMetrics.ts) re-encoded in the same RLE shape.
  function encodedMetric(rawData: Record<string, any>, metric: string, ticker?: string, depth = 0): (number | string)[] | undefined {
    metric = RENAMED_METRICS[metric] ?? metric; // saved layouts using a retired name
    const t = ticker ?? (typeof rawData.ticker === "string" ? rawData.ticker : undefined);
    // Cross-company virtual names (concept metrics, reported × market ratios) resolve to the company's own first.
    if (metric.startsWith("Reported · ") || isReportedDerivedName(metric)) {
      const r = resolveReportedMetric(t, metric);
      if (!r) return undefined;
      metric = r;
    }
    if (rawData[metric] || !isDerivedSeriesMetric(metric)) return rawData[metric];
    if (depth > 4) return undefined;
    // Legs may themselves be derived (a TTM sum, a concept row): resolve recursively.
    const pairs = derivedPairs(metric, (s) => {
      const enc = encodedMetric(rawData, s, t, depth + 1);
      if (!enc) return undefined;
      return [...decodeMetricToMap(enc).entries()].sort((a, b) => a[0] - b[0]);
    }, { isPercentUnit: isPercentFundamental, conceptRow: conceptRowOf });
    if (!pairs) return undefined;
    const enc: (number | string)[] = [];
    let next = 0;
    for (const [idx, v] of pairs) {
      if (idx > next) enc.push(`~${idx - next}`);
      enc.push(v);
      next = idx + 1;
    }
    return enc;
  }

  // ── Metric-aware series for the price-only analyses (docs/metric-expansion-plan.md §1.1) ──
  /** `raw.close` for price (no metric, "close" or "price") — the very same array, so
   *  price output is byte-identical — else the stored / derived / "Reported ·" series. */
  function seriesFor(raw: Record<string, any>, metric = "close", ticker?: string): (number | string)[] | undefined {
    return seriesForWith(raw, metric, (r, m) => encodedMetric(r, m, ticker));
  }
  /** Catalog-aware percent storage for changeSpec (parsed fundamentals: a pct row is
   *  stored as a fraction); undefined = let the shared name rules decide. */
  function serverPercentStorage(metric: string): PercentStorage | undefined {
    const t = parseTransformName(metric);
    if (t) return t.comparator ? undefined : serverPercentStorage(t.base);
    const c = parseConceptMetric(metric);
    if (c) return c.concept.units[0] === "pct" ? "decimal" : null;
    const e = activeCatalog().metrics[metric];
    if (e) return e.unit === "pct" ? "decimal" : e.unit === "bps" ? "bps" : null;
    return undefined;
  }
  /** `metric` + `change` request params (query for GET, body for POST). Absent → price,
   *  % change: every existing request is unchanged. */
  function perfMetricParams(src: Record<string, unknown> | null | undefined) {
    const metric = normalizeMetricParam(src?.metric);
    const isPrice = metric === "close";
    const cs: ChangeSpec = isPrice ? PRICE_CHANGE : changeSpec(metric, parseChangeParam(src?.change), { percentStorage: serverPercentStorage });
    // bar = daily | weekly | monthly (shared/barMode): absent = daily, the old output.
    const bar = parseBarMode(src?.bar);
    /** Bar axis over a daily axis; `barMap` re-keys a {daily idx → value} map onto it. */
    const barDates = (daily: string[]) => (bar === "daily" ? daily : perfAxis(daily, bar).dates);
    const barMap = (m: Map<number, number>, daily: string[]) => (bar === "daily" ? m : coarseIdxMap(m, perfAxis(daily, bar)));
    const bars = (m: Map<number, number>, daily: string[]) => perfBars(m, daily, bar);
    return { metric, isPrice, cs, bar, barDates, barMap, bars };
  }

  // Helper: get value at a specific date index, or last non-null before it
  // With `metric`, a value older than its freshness window (shared
  // maxStaleLag) is stale → null, so as-of lookups never pass a years-old
  // print off as current.
  function getValueAtDateIdx(metricMap: Map<number, number>, targetIdx: number, metric?: string): number | null {
    // Find the value at exactly targetIdx or the closest before
    if (metricMap.has(targetIdx)) return metricMap.get(targetIdx)!;
    let best: number | null = null;
    let bestIdx = -1;
    for (const [idx, val] of metricMap.entries()) {
      if (idx <= targetIdx && idx > bestIdx) { best = val; bestIdx = idx; }
    }
    if (best !== null && metric && !isFreshAt(metric, bestIdx, targetIdx)) return null;
    return best;
  }

  // Helper: get average of last N trading days ending at targetIdx
  function getAverageOverDays(metricMap: Map<number, number>, targetIdx: number, avgDays: number, metric?: string): number | null {
    // Collect up to avgDays values ending at or before targetIdx (fresh only when metric given)
    const oldest = metric ? targetIdx - maxStaleLag(metric) : -Infinity;
    const entries = Array.from(metricMap.entries())
      .filter(([idx]) => idx <= targetIdx && idx >= oldest)
      .sort((a, b) => b[0] - a[0])
      .slice(0, avgDays);
    if (entries.length === 0) return null;
    const sum = entries.reduce((s, [, v]) => s + v, 0);
    return sum / entries.length;
  }

  // Get value of a metric for ALL tickers — supports date selection and N-day averaging
  // Query params: ?date=YYYY-MM-DD  &avgDays=N
  app.get("/api/metric/:metric/latest", cachedScanRoute("/api/metric/:metric/latest", async (req, res) => {
    const metric = String(req.params.metric);
    const dateParam = req.query.date as string | undefined;
    const avgDays = parseInt(req.query.avgDays as string) || 0;
    try {
      const tickersMeta = readTickersMeta();
      const dates = getDates();

      // Find target date index
      let targetIdx = dates.length - 1; // default: latest
      if (dateParam) {
        const found = dates.indexOf(dateParam);
        if (found >= 0) targetIdx = found;
        else {
          // Find closest date on or before
          for (let i = dates.length - 1; i >= 0; i--) {
            if (dates[i] <= dateParam) { targetIdx = i; break; }
          }
        }
      }

      const results: any[] = [];
      for (const t of tickersMeta) {
        await yieldToLoop();
        const base: any = {
          ticker: t.ticker, name: t.name,
          subindustry: t.subindustry || "",
          industry: t.industry || "",
          economy: t.economy || "",
          sector: t.sector || "",
          subsector: t.subsector || "",
          industryGroup: t.industryGroup || "",
          value: null,
        };
        const filePath = path.join(modeDataDir(), "tickers", `${t.ticker}.json`);
        if (!fs.existsSync(filePath)) { results.push(base); continue; }
        const rawData = readJSON(filePath);
        const encodedM = encodedMetric(rawData, metric, t.ticker);
        if (!encodedM) { results.push(base); continue; }

        const metricMap = decodeMetricToMap(encodedM);
        base.value = avgDays > 1
          ? getAverageOverDays(metricMap, targetIdx, avgDays, metric)
          : getValueAtDateIdx(metricMap, targetIdx, metric);
        results.push(base);
      }

      res.json(results);
    } catch (e) {
      res.status(500).json({ error: "Failed to load metric data" });
    }
  }));

  // Enhanced scatter: supports date selection, 3rd variable (z), N-day averaging, and all classifications
  // Query params: x, y, z (optional), date (optional), avgDays (optional)
  app.get("/api/scatter", cachedScanRoute("/api/scatter", async (req, res) => {
    const metricX = req.query.x as string;
    const metricY = req.query.y as string;
    const metricZ = req.query.z as string | undefined;
    const colorMetric = req.query.colorMetric as string | undefined;
    const dateParam = req.query.date as string | undefined;
    const avgDays = parseInt(req.query.avgDays as string) || 0;
    if (!metricX || !metricY) {
      return res.status(400).json({ error: "Query params x and y required" });
    }
    try {
      const tickersMeta = readTickersMeta();
      const dates = getDates();

      let targetIdx = dates.length - 1;
      if (dateParam) {
        const found = dates.indexOf(dateParam);
        if (found >= 0) targetIdx = found;
        else {
          for (let i = dates.length - 1; i >= 0; i--) {
            if (dates[i] <= dateParam) { targetIdx = i; break; }
          }
        }
      }

      const results: any[] = [];
      for (const t of tickersMeta) {
        await yieldToLoop();
        const base: any = {
          ticker: t.ticker, name: t.name,
          subindustry: t.subindustry || "",
          industry: t.industry || "",
          economy: t.economy || "",
          sector: t.sector || "",
          subsector: t.subsector || "",
          industryGroup: t.industryGroup || "",
          x: null, y: null, z: null,
        };
        const filePath = path.join(modeDataDir(), "tickers", `${t.ticker}.json`);
        if (!fs.existsSync(filePath)) { results.push(base); continue; }
        const rawData = readJSON(filePath);

        const getValue = (metricName: string): number | null => {
          const encoded = encodedMetric(rawData, metricName, t.ticker);
          if (!encoded) return null;
          const metricMap = decodeMetricToMap(encoded);
          return avgDays > 1
            ? getAverageOverDays(metricMap, targetIdx, avgDays, metricName)
            : getValueAtDateIdx(metricMap, targetIdx, metricName);
        };

        base.x = getValue(metricX);
        base.y = getValue(metricY);
        if (metricZ) base.z = getValue(metricZ);
        // Scatter "Color: Metric" — the client sends colorMetric and reads colorVal.
        if (colorMetric) base.colorVal = getValue(colorMetric);
        results.push(base);
      }

      // Include resolved date in response so frontend knows
      res.json({ points: results, resolvedDate: dates[targetIdx] });
    } catch (e) {
      res.status(500).json({ error: "Failed to load scatter data" });
    }
  }));

  // Scatter backtest sampling: X/Y/close for every ticker at each rebalance date
  // (every `step` trading days, `periods` holding intervals, ending at `end`).
  // One pass per ticker file; the client computes quintiles/IC/curves so signal
  // and bucket changes never refetch. step=1 supports daily rebalancing.
  // Query params: x, y, step (default 21), periods (default 36, max 1300), end (optional)
  app.get("/api/scatter-backtest", cachedScanRoute("/api/scatter-backtest", async (req, res) => {
    const metricX = req.query.x as string;
    const metricY = req.query.y as string;
    const step = Math.max(1, parseInt(req.query.step as string) || 21);
    const periods = Math.min(1300, Math.max(2, parseInt(req.query.periods as string) || 36));
    const endParam = req.query.end as string | undefined;
    if (!metricX || !metricY) {
      return res.status(400).json({ error: "Query params x and y required" });
    }
    try {
      const tickersMeta = readTickersMeta();
      const dates = getDates();

      let endIdx = dates.length - 1;
      if (endParam) {
        const found = dates.indexOf(endParam);
        if (found >= 0) endIdx = found;
        else {
          for (let i = dates.length - 1; i >= 0; i--) {
            if (dates[i] <= endParam) { endIdx = i; break; }
          }
        }
      }

      const idxs: number[] = [];
      for (let k = periods; k >= 0; k--) {
        const idx = endIdx - k * step;
        if (idx >= 0) idxs.push(idx);
      }
      if (idxs.length < 3) {
        return res.status(400).json({ error: "Not enough history for the requested window" });
      }

      const lastIdx = idxs[idxs.length - 1];
      const round6 = (v: number) => Number(v.toPrecision(6));
      // Forward-fill walk to the sample indices (same semantics as getValueAtDateIdx,
      // but O(dates) per metric instead of O(map) per lookup).
      const sampleMetric = (encoded: any): (number | null)[] => {
        const map = decodeMetricToMap(encoded);
        const out: (number | null)[] = new Array(idxs.length).fill(null);
        let last: number | null = null;
        let p = 0;
        for (let i = 0; i <= lastIdx && p < idxs.length; i++) {
          const v = map.get(i);
          if (v !== undefined) last = v;
          while (p < idxs.length && idxs[p] === i) {
            out[p] = last === null ? null : round6(last);
            p++;
          }
        }
        return out;
      };

      const tickers: any[] = [];
      for (const t of tickersMeta) {
        await yieldToLoop();
        const filePath = path.join(modeDataDir(), "tickers", `${t.ticker}.json`);
        if (!fs.existsSync(filePath)) continue;
        const rawData = readJSON(filePath);
        if (!rawData["close"]) continue;
        tickers.push({
          ticker: t.ticker,
          x: rawData[metricX] ? sampleMetric(rawData[metricX]) : null,
          y: rawData[metricY] ? sampleMetric(rawData[metricY]) : null,
          close: sampleMetric(rawData["close"]),
        });
      }

      res.json({ dates: idxs.map((i) => dates[i]), step, tickers });
    } catch (e) {
      res.status(500).json({ error: "Failed to compute backtest data" });
    }
  }));

  // Compute a formula series: seriesA op seriesB (or seriesA op constant)
  app.post("/api/formula", (req, res) => {
    try {
      const { tickerA, metricA, tickerB, metricB, constant, operator } = req.body;
      if (!tickerA || !metricA || !operator) {
        return res.status(400).json({ error: "tickerA, metricA, and operator are required" });
      }
      const validOps = ["+", "-", "*", "/"];
      if (!validOps.includes(operator)) {
        return res.status(400).json({ error: "operator must be one of +, -, *, /" });
      }

      const dates = getDates();

      // Decode a metric for a ticker into a Map<date, value>
      const decodeMetric = (ticker: string, metric: string): Map<string, number> => {
        const filePath = path.join(modeDataDir(), "tickers", `${ticker.toUpperCase()}.json`);
        if (!fs.existsSync(filePath)) throw new Error(`Ticker ${ticker} not found`);
        const rawData = readJSON(filePath);
        const encoded = encodedMetric(rawData, metric, ticker);
        if (!encoded) throw new Error(`Metric ${metric} not found for ${ticker}`);
        const map = new Map<string, number>();
        let idx = 0;
        for (const item of encoded) {
          if (typeof item === "string" && item.startsWith("~")) {
            idx += parseInt(item.slice(1));
          } else {
            if (idx < dates.length) {
              map.set(dates[idx], item as number);
            }
            idx++;
          }
        }
        return map;
      };

      const mapA = decodeMetric(tickerA, metricA);

      const useConstant = constant !== undefined && constant !== null;
      const mapB = (!useConstant && tickerB && metricB) ? decodeMetric(tickerB, metricB) : null;

      const result: { time: string; value: number }[] = [];

      for (const [date, valA] of mapA.entries()) {
        let valB: number | undefined;
        if (useConstant) {
          valB = Number(constant);
        } else if (mapB) {
          valB = mapB.get(date);
        }
        if (valB === undefined || valB === null) continue;

        let computed: number;
        switch (operator) {
          case "+": computed = valA + valB; break;
          case "-": computed = valA - valB; break;
          case "*": computed = valA * valB; break;
          case "/":
            if (valB === 0) continue;
            computed = valA / valB;
            break;
          default: continue;
        }

        if (!isFinite(computed)) continue;
        result.push({ time: date, value: computed });
      }

      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to compute formula" });
    }
  });

  // Pairs trading data: compute ratio, log-ratio, spread, and z-score for two tickers
  // Query: /api/pairs?a=TICKER1&b=TICKER2&metricA=close&metricB=close&zscore=60
  app.get("/api/pairs", (req, res) => {
    const tickerA = (req.query.a as string || "").toUpperCase();
    const tickerB = (req.query.b as string || "").toUpperCase();
    const metricA = req.query.metricA as string || "close";
    const metricB = req.query.metricB as string || "close";
    const zWindow = parseInt(req.query.zscore as string) || 60;

    if (!tickerA || !tickerB) {
      return res.status(400).json({ error: "Query params a and b are required" });
    }

    try {
      const dates = getDates();
      const fileA = path.join(modeDataDir(), "tickers", `${tickerA}.json`);
      const fileB = path.join(modeDataDir(), "tickers", `${tickerB}.json`);
      if (!fs.existsSync(fileA)) return res.status(404).json({ error: `${tickerA} not found` });
      if (!fs.existsSync(fileB)) return res.status(404).json({ error: `${tickerB} not found` });

      const rawA = readJSON(fileA);
      const rawB = readJSON(fileB);
      if (!rawA[metricA]) return res.status(404).json({ error: `${metricA} not found for ${tickerA}` });
      if (!rawB[metricB]) return res.status(404).json({ error: `${metricB} not found for ${tickerB}` });

      const mapA = decodeMetricToMap(rawA[metricA]);
      const mapB = decodeMetricToMap(rawB[metricB]);

      // Align on dates where both have values
      const priceA: { time: string; value: number }[] = [];
      const priceB: { time: string; value: number }[] = [];
      const ratio: { time: string; value: number }[] = [];
      const logRatio: { time: string; value: number }[] = [];
      const spread: { time: string; value: number }[] = [];

      for (let i = 0; i < dates.length; i++) {
        const a = mapA.get(i);
        const b = mapB.get(i);
        if (a !== undefined && b !== undefined && b !== 0 && a > 0 && b > 0) {
          const t = dates[i];
          priceA.push({ time: t, value: a });
          priceB.push({ time: t, value: b });
          ratio.push({ time: t, value: a / b });
          logRatio.push({ time: t, value: Math.log(a / b) });
          spread.push({ time: t, value: a - b });
        }
      }

      // Compute rolling z-score of the log ratio
      const zScore: { time: string; value: number }[] = [];
      for (let i = 0; i < logRatio.length; i++) {
        if (i < zWindow - 1) continue;
        let sum = 0;
        let sumSq = 0;
        for (let j = i - zWindow + 1; j <= i; j++) {
          sum += logRatio[j].value;
          sumSq += logRatio[j].value ** 2;
        }
        const mean = sum / zWindow;
        const variance = sumSq / zWindow - mean ** 2;
        const std = Math.sqrt(Math.max(0, variance));
        const z = std === 0 ? 0 : (logRatio[i].value - mean) / std;
        zScore.push({ time: logRatio[i].time, value: Math.round(z * 10000) / 10000 });
      }

      // Compute rolling correlation of log returns
      const corrWindow = zWindow;
      const correlation: { time: string; value: number }[] = [];
      // First compute log returns
      const retA: { time: string; value: number }[] = [];
      const retB: { time: string; value: number }[] = [];
      for (let i = 1; i < priceA.length; i++) {
        retA.push({ time: priceA[i].time, value: Math.log(priceA[i].value / priceA[i - 1].value) });
        retB.push({ time: priceB[i].time, value: Math.log(priceB[i].value / priceB[i - 1].value) });
      }
      for (let i = corrWindow - 1; i < retA.length; i++) {
        let sumA = 0, sumB = 0;
        for (let j = i - corrWindow + 1; j <= i; j++) { sumA += retA[j].value; sumB += retB[j].value; }
        const meanA = sumA / corrWindow;
        const meanB = sumB / corrWindow;
        let covAB = 0, varAA = 0, varBB = 0;
        for (let j = i - corrWindow + 1; j <= i; j++) {
          const da = retA[j].value - meanA;
          const db = retB[j].value - meanB;
          covAB += da * db;
          varAA += da * da;
          varBB += db * db;
        }
        const denom = Math.sqrt(varAA * varBB);
        const corr = denom === 0 ? 0 : covAB / denom;
        correlation.push({ time: retA[i].time, value: Math.round(corr * 10000) / 10000 });
      }

      res.json({ priceA, priceB, ratio, logRatio, spread, zScore, correlation });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to compute pairs data" });
    }
  });

  /** Price-only metric maps (close/open/high/low/volume, keyed by global date
   *  index) for a symbol with no workbook file, from Yahoo. Raw closes, not
   *  adjusted, to match the client fallback; Yahoo dates off the workbook axis
   *  are dropped. Null when Yahoo has nothing for the symbol. */
  async function yahooPriceMaps(sym: string, dates: string[]): Promise<Map<string, Map<number, number>> | null> {
    let y;
    try { y = await fetchYahooPrices(sym); } catch { return null; }
    if (!y?.dates?.length) return null;
    const idxOf = new Map<string, number>();
    for (let i = 0; i < dates.length; i++) idxOf.set(dates[i], i);
    const cols: [string, number[]][] = [["close", y.closes], ["open", y.opens], ["high", y.highs], ["low", y.lows], ["volume", y.volumes]];
    const out = new Map<string, Map<number, number>>();
    for (const [key, vals] of cols) {
      const m = new Map<number, number>();
      for (let i = 0; i < y.dates.length; i++) {
        const gi = idxOf.get(y.dates[i]);
        if (gi !== undefined && Number.isFinite(vals?.[i])) m.set(gi, vals[i]);
      }
      if (m.size) out.set(key, m);
    }
    return out.has("close") ? out : null;
  }

  // ── Pairs screening: compute quick pair stats for many pairs at once ──
  // POST /api/pairs-screen { tickers, metricA, metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow,
  //   relMult?: { metric, lookback, orient }, maState?: { source, maType, period, slopeLookback }, asOf?: "YYYY-MM-DD", splitAt? }
  // A large group goes through client/src/lib/pairsScreenFetch.ts, one tile per call (splitAt).
  // asOf = as-of replay: every stat is computed on the date axis cut after that day.
  // relMult / maState are optional extras (server/pairsScreenExtras.ts).
  app.post("/api/pairs-screen", async (req, res) => {
    try {
      const {
        tickers,
        metricA = "close",
        metricB = "close",
        zWindow = 60,
        betaLookback = 52,
        spreadZWindow = 8,
        olsResidWindow = 52,
      } = req.body;
      if (!Array.isArray(tickers) || tickers.length < 2) {
        return res.status(400).json({ error: "Need at least 2 tickers" });
      }
      const relMult = parseRelMultOpts(req.body.relMult);
      const maState = parseMaStateOpts(req.body.maState);
      const asOf = typeof req.body.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.asOf) ? req.body.asOf : null;

      const dates = getDates();
      // As-of replay: only axis slots on or before the day take part.
      let nDates = dates.length;
      if (asOf) while (nDates > 0 && dates[nDates - 1] > asOf) nDates--;
      // Load all ticker data for both metrics
      const tickerDataA: Map<string, Map<number, number>> = new Map();
      const tickerDataB: Map<string, Map<number, number>> = new Map();
      const relData: Map<string, Map<number, number>> = new Map();
      const sameMetric = metricA === metricB;
      // Off-universe legs fetch from Yahoo, a few at a time, ahead of the file loop.
      const yahooLegs = new Map<string, Awaited<ReturnType<typeof yahooPriceMaps>>>();
      const offUniverse = (tickers as string[]).map((t) => t.toUpperCase()).filter((t) => !fs.existsSync(path.join(modeDataDir(), "tickers", `${t}.json`)));
      let nextOff = 0;
      await Promise.all(Array.from({ length: Math.min(6, offUniverse.length) }, async () => {
        while (nextOff < offUniverse.length) {
          const sym = offUniverse[nextOff++];
          yahooLegs.set(sym, await yahooPriceMaps(sym, dates).catch(() => null));
        }
      }));
      let loadedCount = 0;
      for (const ticker of tickers) {
        // The synchronous file reads + decodes for a large universe take
        // seconds — yield periodically so other requests aren't starved
        // during the load phase (the pair loop below yields the same way).
        if (++loadedCount % 10 === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        const filePath = path.join(modeDataDir(), "tickers", `${ticker.toUpperCase()}.json`);
        if (!fs.existsSync(filePath)) {
          // Off-universe leg (e.g. AAPL typed into a pair combo): Yahoo prices,
          // mapped onto the workbook date axis like the client fallback.
          const y = yahooLegs.get(ticker.toUpperCase());
          if (!y || !y.has(metricA) || !y.has(metricB)) continue;
          tickerDataA.set(ticker.toUpperCase(), y.get(metricA)!);
          tickerDataB.set(ticker.toUpperCase(), y.get(metricB)!);
          if (relMult && y.has(relMult.metric)) relData.set(ticker.toUpperCase(), y.get(relMult.metric)!);
          continue;
        }
        const raw = readJSON(filePath);
        if (!raw[metricA] || !raw[metricB]) continue;
        tickerDataA.set(ticker.toUpperCase(), decodeMetricToMap(raw[metricA]));
        tickerDataB.set(ticker.toUpperCase(), sameMetric ? tickerDataA.get(ticker.toUpperCase())! : decodeMetricToMap(raw[metricB]));
        if (relMult && raw[relMult.metric]) {
          relData.set(
            ticker.toUpperCase(),
            relMult.metric === metricA ? tickerDataA.get(ticker.toUpperCase())!
              : relMult.metric === metricB ? tickerDataB.get(ticker.toUpperCase())!
              : decodeMetricToMap(raw[relMult.metric]),
          );
        }
      }

      const validTickers = Array.from(tickerDataA.keys()).filter(t => tickerDataB.has(t));
      // A tile of a large group: `splitAt` marks where the first block of `tickers`
      // ends, and only pairs across the two blocks are scored.
      const splitAt = Number.isInteger(req.body.splitAt) ? req.body.splitAt as number : 0;
      const blockA = splitAt > 0 ? new Set((tickers as string[]).slice(0, splitAt).map((t) => t.toUpperCase())) : null;
      // MA state reads MA Slope on the indicator engine (lib/engine/charts): on in the server's thread first.
      if (maState) await engineOnNode();
      const results = await screenPairMaps({
        validTickers, tickerDataA, tickerDataB, relData, nDates, blockA,
        zWindow, betaLookback, spreadZWindow, olsResidWindow, relMult, maState,
      });

      res.json({ results, metricA, metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, relMult, maState, asOf, asOfDate: asOf ? dates[nDates - 1] ?? null : null });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to compute pairs screen" });
    }
  });

  /**
   * POST /api/cohort-backtest
   * Body: { tickers: string[], horizons?: number[], startDate?: string }
   *
   * Given a cohort of tickers (e.g. output of a composite-z screen), compute
   * the forward return distribution at each horizon (default 63/126/252 trading
   * days ≈ 3M/6M/12M) starting from `startDate` (default: most recent date with
   * data for all tickers).
   *
   * Compares the cohort distribution to a universe baseline (all tickers in
   * the loaded universe at the same date).
   *
   * Returns per-horizon: cohort mean/median/winRate/best/worst + histogram
   * bins, plus baseline mean/median/winRate for the same universe + horizon.
   * The hit-rate edge (cohort winRate − baseline winRate) is the headline
   * stat for screen-quality evaluation.
   */
  app.post("/api/cohort-backtest", (req, res) => {
    try {
      const { tickers, horizons = [63, 126, 252], startDate } = req.body;
      if (!Array.isArray(tickers) || tickers.length === 0) {
        return res.status(400).json({ error: "tickers array required" });
      }
      if (!Array.isArray(horizons) || horizons.length === 0 || horizons.some(h => typeof h !== "number" || h < 1)) {
        return res.status(400).json({ error: "horizons must be array of positive numbers" });
      }

      const dates = getDates();
      const tickersRaw = readTickersMeta();
      const tickersAll: string[] = Array.isArray(tickersRaw)
        ? tickersRaw.map((t: any) => (typeof t === "string" ? t : t?.ticker)).filter(Boolean)
        : [];
      const tickersSet = new Set(tickersAll.map(t => t.toUpperCase()));
      const cohort = tickers.map((t: string) => t.toUpperCase()).filter((t: string) => tickersSet.has(t));
      if (cohort.length === 0) {
        return res.status(400).json({ error: "no valid tickers in cohort" });
      }

      // Load close prices for cohort + universe
      const loadCloses = (tk: string): Map<number, number> | null => {
        const fp = path.join(modeDataDir(), "tickers", `${tk}.json`);
        if (!fs.existsSync(fp)) return null;
        const raw = readJSON(fp);
        if (!raw.close) return null;
        return decodeMetricToMap(raw.close);
      };

      const cohortPrices = new Map<string, Map<number, number>>();
      for (const t of cohort) {
        const p = loadCloses(t);
        if (p && p.size > 0) cohortPrices.set(t, p);
      }
      if (cohortPrices.size === 0) {
        return res.status(400).json({ error: "no price data found for any cohort ticker" });
      }

      // Resolve startDate to an index. Default: lookback enough so that the
      // longest horizon still fits before the end of the dataset; this lets us
      // measure forward returns that have already realized.
      const maxHorizon = Math.max(...horizons);
      let startIdx: number;
      if (startDate) {
        const idx = dates.indexOf(startDate);
        if (idx < 0) return res.status(400).json({ error: `startDate ${startDate} not in date series` });
        startIdx = idx;
      } else {
        // Default: as recent as possible while leaving room for the longest horizon.
        startIdx = Math.max(0, dates.length - 1 - maxHorizon);
      }
      if (startIdx + maxHorizon >= dates.length) {
        return res.status(400).json({
          error: `Insufficient forward data: startIdx=${startIdx} + maxHorizon=${maxHorizon} exceeds dataset length ${dates.length}. Pick an earlier startDate.`,
        });
      }

      // For each ticker, compute forward log return = ln(price_{startIdx+h} / price_{startIdx})
      // Use the last available price at or before each index (handles missing data days).
      function priceAtOrBefore(map: Map<number, number>, idx: number): number | null {
        for (let i = idx; i >= 0; i--) {
          const v = map.get(i);
          if (v !== undefined && v > 0) return v;
        }
        return null;
      }

      function returnsForUniverse(
        universe: string[],
        loader: (t: string) => Map<number, number> | null,
      ): Record<number, number[]> {
        const out: Record<number, number[]> = {};
        for (const h of horizons) out[h] = [];
        for (const t of universe) {
          const p = loader(t);
          if (!p) continue;
          const p0 = priceAtOrBefore(p, startIdx);
          if (p0 === null || p0 <= 0) continue;
          for (const h of horizons) {
            const p1 = priceAtOrBefore(p, startIdx + h);
            if (p1 === null || p1 <= 0) continue;
            out[h].push(Math.log(p1 / p0));
          }
        }
        return out;
      }

      // Universe baseline (uses all tickers in universe).
      const universeLoaderCache = new Map<string, Map<number, number> | null>();
      const cachedLoader = (t: string) => {
        if (universeLoaderCache.has(t)) return universeLoaderCache.get(t)!;
        const m = loadCloses(t);
        universeLoaderCache.set(t, m);
        return m;
      };
      const baselineReturns = returnsForUniverse(tickersAll, cachedLoader);
      const cohortReturns = returnsForUniverse(cohort, cachedLoader);

      // Summary stats + histogram per horizon
      function summarize(arr: number[]) {
        const n = arr.length;
        if (n === 0) return { n: 0, mean: 0, median: 0, std: 0, winRate: 0, best: 0, worst: 0 };
        const sorted = [...arr].sort((a, b) => a - b);
        const mean = arr.reduce((s, v) => s + v, 0) / n;
        const median = sorted[Math.floor(n / 2)];
        const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
        const std = Math.sqrt(variance);
        const winRate = arr.filter(v => v > 0).length / n;
        return {
          n,
          mean: Math.round(mean * 10000) / 10000,
          median: Math.round(median * 10000) / 10000,
          std: Math.round(std * 10000) / 10000,
          winRate: Math.round(winRate * 10000) / 10000,
          best: Math.round(sorted[n - 1] * 10000) / 10000,
          worst: Math.round(sorted[0] * 10000) / 10000,
        };
      }

      // Histogram with 20 bins spanning [min, max] of the combined cohort+baseline distribution
      function histogram(arr: number[], min: number, max: number, bins = 20): { bin: number; count: number }[] {
        const width = (max - min) / bins;
        if (width <= 0) return [];
        const out: { bin: number; count: number }[] = [];
        for (let b = 0; b < bins; b++) out.push({ bin: Math.round((min + b * width + width / 2) * 10000) / 10000, count: 0 });
        for (const v of arr) {
          let b = Math.floor((v - min) / width);
          if (b < 0) b = 0;
          if (b >= bins) b = bins - 1;
          out[b].count++;
        }
        return out;
      }

      const results: Record<number, any> = {};
      for (const h of horizons) {
        const cArr = cohortReturns[h];
        const bArr = baselineReturns[h];
        const allArr = [...cArr, ...bArr];
        const min = allArr.length ? Math.min(...allArr) : -0.5;
        const max = allArr.length ? Math.max(...allArr) : 0.5;
        const cohortSummary = summarize(cArr);
        const baselineSummary = summarize(bArr);
        results[h] = {
          horizon: h,
          cohort: cohortSummary,
          baseline: baselineSummary,
          edge: {
            meanEdge: Math.round((cohortSummary.mean - baselineSummary.mean) * 10000) / 10000,
            medianEdge: Math.round((cohortSummary.median - baselineSummary.median) * 10000) / 10000,
            winRateEdge: Math.round((cohortSummary.winRate - baselineSummary.winRate) * 10000) / 10000,
          },
          cohortHistogram: histogram(cArr, min, max),
          baselineHistogram: histogram(bArr, min, max),
        };
      }

      res.json({
        startDate: dates[startIdx],
        startIndex: startIdx,
        cohortRequested: tickers.length,
        cohortResolved: cohortPrices.size,
        universeSize: tickersAll.length,
        horizons,
        results,
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to compute cohort backtest" });
    }
  });
  // Get all events. Macro print dates (__macro__) are shipped with the CODE
  // (server/macro-events.json, generated by scripts/generate-macro-events.py
  // from official BLS/Fed/BEA dates) and ALWAYS win over any older block left
  // in events.json — the deploy pipeline deliberately never overwrites
  // modeDataDir(). Scheduled dates after today are held back until they arrive.
  app.get("/api/events", (_req, res) => {
    try {
      const eventsFile = path.join(modeDataDir(), "events.json");
      const events = fs.existsSync(eventsFile) ? readJSON(eventsFile) : {};
      const today = new Date().toISOString().slice(0, 10);
      events.__macro__ = Object.fromEntries(
        Object.entries(macroEventsJson as Record<string, string[]>).map(([k, ds]) => [k, ds.filter((d) => d <= today)]),
      );
      res.json(events);
    } catch (e) {
      res.status(500).json({ error: "Failed to load events" });
    }
  });

  // Get events for a ticker
  app.get("/api/events/:symbol", (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    try {
      const events = readJSON(path.join(modeDataDir(), "events.json"));
      res.json(events[symbol] || {});
    } catch (e) {
      res.status(500).json({ error: "Failed to load events" });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  // ── MACRO DATA (FRED) ─────────────────────────────────────────
  // ═══════════════════════════════════════════════════════════════

  const MACRO_DIR = path.join(sharedDataDir(), "macro");
  if (!fs.existsSync(MACRO_DIR)) fs.mkdirSync(MACRO_DIR, { recursive: true });

  // All FRED series organized by category
  const FRED_SERIES: Record<string, { id: string; label: string; category: string; unit: string; freq: string }> = {
    // Treasury Yields
    DGS1MO: { id: "DGS1MO", label: "1-Month Treasury Yield", category: "Rates",   unit: "%",    freq: "D" },
    DGS3MO: { id: "DGS3MO", label: "3-Month Treasury Yield", category: "Rates",   unit: "%",    freq: "D" },
    DGS6MO: { id: "DGS6MO", label: "6-Month Treasury Yield", category: "Rates",   unit: "%",    freq: "D" },
    DGS1:   { id: "DGS1",   label: "1-Year Treasury Yield",  category: "Rates",   unit: "%",    freq: "D" },
    DGS2:   { id: "DGS2",   label: "2-Year Treasury Yield",  category: "Rates",   unit: "%",    freq: "D" },
    DGS3:   { id: "DGS3",   label: "3-Year Treasury Yield",  category: "Rates",   unit: "%",    freq: "D" },
    DGS5:   { id: "DGS5",   label: "5-Year Treasury Yield",  category: "Rates",   unit: "%",    freq: "D" },
    DGS7:   { id: "DGS7",   label: "7-Year Treasury Yield",  category: "Rates",   unit: "%",    freq: "D" },
    DGS10:  { id: "DGS10",  label: "10-Year Treasury Yield", category: "Rates",   unit: "%",    freq: "D" },
    DGS30:  { id: "DGS30",  label: "30-Year Treasury Yield", category: "Rates",   unit: "%",    freq: "D" },
    THREEFY10:   { id: "THREEFY10",   label: "10Y Risk-Neutral Expected Rate (ACM)", category: "Rates", unit: "%", freq: "D" },
    THREEFYTP10: { id: "THREEFYTP10", label: "10Y Term Premium (ACM)",                category: "Rates", unit: "%", freq: "D" },
    THREEFF10:   { id: "THREEFF10",   label: "10Y Fitted Yield (ACM)",                category: "Rates", unit: "%", freq: "D" },
    DFEDTARU: { id: "DFEDTARU", label: "Fed Funds Upper Bound", category: "Rates", unit: "%",  freq: "D" },
    SOFR:   { id: "SOFR",   label: "SOFR Rate",              category: "Rates",   unit: "%",    freq: "D" },
    DFII10: { id: "DFII10", label: "10Y TIPS (Real Yield)",   category: "Rates",   unit: "%",    freq: "D" },
    T10YIE: { id: "T10YIE", label: "10Y Breakeven Inflation", category: "Rates",   unit: "%",    freq: "D" },

    // Housing
    HOUST:    { id: "HOUST",    label: "Housing Starts (Total)",           category: "Housing",  unit: "K",  freq: "M" },
    HOUST5F:  { id: "HOUST5F",  label: "Housing Starts (5+ Units)",       category: "Housing",  unit: "K",  freq: "M" },
    HOUST1F:  { id: "HOUST1F",  label: "Housing Starts (Single-Family)",  category: "Housing",  unit: "K",  freq: "M" },
    PERMIT:   { id: "PERMIT",   label: "Building Permits (Total)",         category: "Housing",  unit: "K",  freq: "M" },
    PERMIT5:  { id: "PERMIT5",  label: "Building Permits (5+ Units)",     category: "Housing",  unit: "K",  freq: "M" },
    PERMIT1:  { id: "PERMIT1",  label: "Building Permits (Single-Family)",category: "Housing",  unit: "K",  freq: "M" },
    UNDCONTSA: { id: "UNDCONTSA", label: "Under Construction (Total)",    category: "Housing",  unit: "K",  freq: "M" },
    COMPU:    { id: "COMPU",    label: "Housing Completions (Total)",      category: "Housing",  unit: "K",  freq: "M" },
    COMPUTSA: { id: "COMPUTSA", label: "Completions (Single-Family)",      category: "Housing",  unit: "K",  freq: "M" },

    // Labor
    UNRATE:   { id: "UNRATE",   label: "Unemployment Rate",     category: "Labor",    unit: "%",   freq: "M" },
    PAYEMS:   { id: "PAYEMS",   label: "Total Nonfarm Payrolls", category: "Labor",   unit: "K",   freq: "M" },
    ICSA:     { id: "ICSA",     label: "Initial Jobless Claims", category: "Labor",   unit: "K",   freq: "W" },

    // Inflation
    CPIAUCSL: { id: "CPIAUCSL", label: "CPI (All Urban)",        category: "Inflation", unit: "Idx", freq: "M" },
    CPILFESL: { id: "CPILFESL", label: "Core CPI (ex Food/Energy)", category: "Inflation", unit: "Idx", freq: "M" },
    PCEPI:    { id: "PCEPI",    label: "PCE Price Index",         category: "Inflation", unit: "Idx", freq: "M" },
    PCEPILFE: { id: "PCEPILFE", label: "Core PCE (ex Food/Energy)", category: "Inflation", unit: "Idx", freq: "M" },

    // Economy
    GDP:      { id: "GDP",      label: "GDP (Nominal)",           category: "Economy",  unit: "$B",  freq: "Q" },
    GDPC1:    { id: "GDPC1",    label: "Real GDP",                category: "Economy",  unit: "$B",  freq: "Q" },
    RSAFS:    { id: "RSAFS",    label: "Retail Sales",            category: "Economy",  unit: "$M",  freq: "M" },

    // REIT-relevant
    MORTGAGE30US: { id: "MORTGAGE30US", label: "30-Year Mortgage Rate", category: "Rates", unit: "%", freq: "W" },
    DCOILWTICO:   { id: "DCOILWTICO",   label: "WTI Crude Oil",        category: "Commodities", unit: "$/bbl", freq: "D" },
    VIXCLS:       { id: "VIXCLS",       label: "VIX",                  category: "Markets", unit: "Idx", freq: "D" },
    // Requested by Macro Regime + the Evaluator's macro features but missing from
    // the catalog until 2026-10-05 → those inputs were silently empty.
    FEDFUNDS:     { id: "FEDFUNDS",     label: "Fed Funds (Effective, monthly)", category: "Rates",   unit: "%",   freq: "M" },
    DFF:          { id: "DFF",          label: "Fed Funds (Effective, daily)",   category: "Rates",   unit: "%",   freq: "D" },
    GDPNOW:       { id: "GDPNOW",       label: "GDPNow (Atlanta Fed nowcast)",  category: "Economy", unit: "%",   freq: "Q" },
    BAMLH0A0HYM2: { id: "BAMLH0A0HYM2", label: "HY OAS (ICE BofA)",             category: "Markets", unit: "%",   freq: "D" },
    BAMLC0A0CM:   { id: "BAMLC0A0CM",   label: "IG OAS (ICE BofA)",             category: "Markets", unit: "%",   freq: "D" },

    // ── S&P Case-Shiller Home Price Indices ──
    CSUSHPISA: { id: "CSUSHPISA", label: "CS National HPI",    category: "Home Prices", unit: "Idx", freq: "M" },
    SPCS20RSA: { id: "SPCS20RSA", label: "CS 20-City Composite", category: "Home Prices", unit: "Idx", freq: "M" },
    PHXRSA:    { id: "PHXRSA",    label: "CS Phoenix",          category: "Home Prices", unit: "Idx", freq: "M" },
    DAXRSA:    { id: "DAXRSA",    label: "CS Dallas",           category: "Home Prices", unit: "Idx", freq: "M" },
    ATXRSA:    { id: "ATXRSA",    label: "CS Atlanta",          category: "Home Prices", unit: "Idx", freq: "M" },
    MIXRSA:    { id: "MIXRSA",    label: "CS Miami",            category: "Home Prices", unit: "Idx", freq: "M" },
    LVXRSA:    { id: "LVXRSA",    label: "CS Las Vegas",        category: "Home Prices", unit: "Idx", freq: "M" },
    TPXRSA:    { id: "TPXRSA",    label: "CS Tampa",            category: "Home Prices", unit: "Idx", freq: "M" },
    SFXRSA:    { id: "SFXRSA",    label: "CS San Francisco",    category: "Home Prices", unit: "Idx", freq: "M" },
    LXXRSA:    { id: "LXXRSA",    label: "CS Los Angeles",      category: "Home Prices", unit: "Idx", freq: "M" },
    BOXRSA:    { id: "BOXRSA",    label: "CS Boston",           category: "Home Prices", unit: "Idx", freq: "M" },
    SEXRSA:    { id: "SEXRSA",    label: "CS Seattle",          category: "Home Prices", unit: "Idx", freq: "M" },
    CHXRSA:    { id: "CHXRSA",    label: "CS Chicago",          category: "Home Prices", unit: "Idx", freq: "M" },
    DNXRSA:    { id: "DNXRSA",    label: "CS Denver",           category: "Home Prices", unit: "Idx", freq: "M" },
    NYXRSA:    { id: "NYXRSA",    label: "CS New York",         category: "Home Prices", unit: "Idx", freq: "M" },

    // ── MSA Building Permits (Sunbelt) ──
    PHOE004BPPRIVSA: { id: "PHOE004BPPRIVSA", label: "Permits: Phoenix",    category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    DALL148BPPRIVSA: { id: "DALL148BPPRIVSA", label: "Permits: Dallas",     category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    ATLA013BPPRIVSA: { id: "ATLA013BPPRIVSA", label: "Permits: Atlanta",    category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    HOUS448BPPRIVSA: { id: "HOUS448BPPRIVSA", label: "Permits: Houston",    category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    AUST448BPPRIVSA: { id: "AUST448BPPRIVSA", label: "Permits: Austin",     category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    DENV708BPPRIVSA: { id: "DENV708BPPRIVSA", label: "Permits: Denver",     category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    TAMP312BPPRIVSA: { id: "TAMP312BPPRIVSA", label: "Permits: Tampa",      category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    MIAM112BPPRIVSA: { id: "MIAM112BPPRIVSA", label: "Permits: Miami",      category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    LASV832BPPRIVSA: { id: "LASV832BPPRIVSA", label: "Permits: Las Vegas",  category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    NASH947BPPRIVSA: { id: "NASH947BPPRIVSA", label: "Permits: Nashville",  category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    CHAR737BPPRIVSA: { id: "CHAR737BPPRIVSA", label: "Permits: Charlotte",  category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    ORLA712BPPRIVSA: { id: "ORLA712BPPRIVSA", label: "Permits: Orlando",    category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },
    RALE537BPPRIVSA: { id: "RALE537BPPRIVSA", label: "Permits: Raleigh",    category: "Regional Permits (Sunbelt)", unit: "Units", freq: "M" },

    // ── MSA Building Permits (Coastal/Gateway) ──
    NEWY636BPPRIVSA: { id: "NEWY636BPPRIVSA", label: "Permits: New York",       category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },
    LOSA106BPPRIVSA: { id: "LOSA106BPPRIVSA", label: "Permits: Los Angeles",    category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },
    SANF806BPPRIVSA: { id: "SANF806BPPRIVSA", label: "Permits: San Francisco",  category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },
    BOST625BPPRIVSA: { id: "BOST625BPPRIVSA", label: "Permits: Boston",         category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },
    SEAT653BPPRIVSA: { id: "SEAT653BPPRIVSA", label: "Permits: Seattle",        category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },
    CHIC917BPPRIVSA: { id: "CHIC917BPPRIVSA", label: "Permits: Chicago",        category: "Regional Permits (Coastal)", unit: "Units", freq: "M" },

    // ── MSA Unemployment Rates (Sunbelt) ──
    PHOE004URN: { id: "PHOE004URN", label: "Unemp: Phoenix",    category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    DALL148URN: { id: "DALL148URN", label: "Unemp: Dallas",     category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    ATLA013URN: { id: "ATLA013URN", label: "Unemp: Atlanta",    category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    HOUS448URN: { id: "HOUS448URN", label: "Unemp: Houston",    category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    AUST448URN: { id: "AUST448URN", label: "Unemp: Austin",     category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    DENV708URN: { id: "DENV708URN", label: "Unemp: Denver",     category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    TAMP312URN: { id: "TAMP312URN", label: "Unemp: Tampa",      category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    MIAM112URN: { id: "MIAM112URN", label: "Unemp: Miami",      category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    LASV832URN: { id: "LASV832URN", label: "Unemp: Las Vegas",  category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    NASH947URN: { id: "NASH947URN", label: "Unemp: Nashville",  category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    CHAR737URN: { id: "CHAR737URN", label: "Unemp: Charlotte",  category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    ORLA712URN: { id: "ORLA712URN", label: "Unemp: Orlando",    category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },
    RALE537URN: { id: "RALE537URN", label: "Unemp: Raleigh",    category: "Regional Labor (Sunbelt)", unit: "%", freq: "M" },

    // ── MSA Unemployment Rates (Coastal/Gateway) ──
    NEWY636URN: { id: "NEWY636URN", label: "Unemp: New York",       category: "Regional Labor (Coastal)", unit: "%", freq: "M" },
    LOSA106URN: { id: "LOSA106URN", label: "Unemp: Los Angeles",    category: "Regional Labor (Coastal)", unit: "%", freq: "M" },
    SANF806URN: { id: "SANF806URN", label: "Unemp: San Francisco",  category: "Regional Labor (Coastal)", unit: "%", freq: "M" },
    BOST625URN: { id: "BOST625URN", label: "Unemp: Boston",         category: "Regional Labor (Coastal)", unit: "%", freq: "M" },
    SEAT653URN: { id: "SEAT653URN", label: "Unemp: Seattle",        category: "Regional Labor (Coastal)", unit: "%", freq: "M" },
    CHIC917URN: { id: "CHIC917URN", label: "Unemp: Chicago",        category: "Regional Labor (Coastal)", unit: "%", freq: "M" },

    // ── MSA Total Nonfarm Employment (Sunbelt) ──
    PHOE004NA: { id: "PHOE004NA", label: "Payrolls: Phoenix",    category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    DALL148NA: { id: "DALL148NA", label: "Payrolls: Dallas",     category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    ATLA013NA: { id: "ATLA013NA", label: "Payrolls: Atlanta",    category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    HOUS448NA: { id: "HOUS448NA", label: "Payrolls: Houston",    category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    AUST448NA: { id: "AUST448NA", label: "Payrolls: Austin",     category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    DENV708NA: { id: "DENV708NA", label: "Payrolls: Denver",     category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    TAMP312NA: { id: "TAMP312NA", label: "Payrolls: Tampa",      category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    MIAM112NA: { id: "MIAM112NA", label: "Payrolls: Miami",      category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    LASV832NA: { id: "LASV832NA", label: "Payrolls: Las Vegas",  category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },
    NASH947NA: { id: "NASH947NA", label: "Payrolls: Nashville",  category: "Regional Employment (Sunbelt)", unit: "K", freq: "M" },

    // ── MSA Total Nonfarm Employment (Coastal/Gateway) ──
    NEWY636NA: { id: "NEWY636NA", label: "Payrolls: New York",       category: "Regional Employment (Coastal)", unit: "K", freq: "M" },
    LOSA106NA: { id: "LOSA106NA", label: "Payrolls: Los Angeles",    category: "Regional Employment (Coastal)", unit: "K", freq: "M" },
    SANF806NA: { id: "SANF806NA", label: "Payrolls: San Francisco",  category: "Regional Employment (Coastal)", unit: "K", freq: "M" },
    BOST625NA: { id: "BOST625NA", label: "Payrolls: Boston",         category: "Regional Employment (Coastal)", unit: "K", freq: "M" },
    SEAT653NA: { id: "SEAT653NA", label: "Payrolls: Seattle",        category: "Regional Employment (Coastal)", unit: "K", freq: "M" },
    CHIC917NA: { id: "CHIC917NA", label: "Payrolls: Chicago",        category: "Regional Employment (Coastal)", unit: "K", freq: "M" },

    // ── Median Listing Price by MSA (Realtor.com via FRED) ──
    MEDLISPRI38060: { id: "MEDLISPRI38060", label: "Med. List: Phoenix",  category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI19100: { id: "MEDLISPRI19100", label: "Med. List: Dallas",   category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI12060: { id: "MEDLISPRI12060", label: "Med. List: Atlanta",  category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI26420: { id: "MEDLISPRI26420", label: "Med. List: Houston",  category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI12420: { id: "MEDLISPRI12420", label: "Med. List: Austin",   category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI19740: { id: "MEDLISPRI19740", label: "Med. List: Denver",   category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI45300: { id: "MEDLISPRI45300", label: "Med. List: Tampa",    category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI33100: { id: "MEDLISPRI33100", label: "Med. List: Miami",    category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI29820: { id: "MEDLISPRI29820", label: "Med. List: Las Vegas", category: "Regional Listing Prices", unit: "$", freq: "M" },
    MEDLISPRI34980: { id: "MEDLISPRI34980", label: "Med. List: Nashville", category: "Regional Listing Prices", unit: "$", freq: "M" },
  };

  // Computed spread series (derived from fetched data)
  const COMPUTED_SERIES: Record<string, { label: string; category: string; unit: string; seriesA: string; seriesB: string; op: "subtract" }> = {
    "SPREAD_10Y_2Y":  { label: "10Y-2Y Spread",  category: "Rates", unit: "bps", seriesA: "DGS10", seriesB: "DGS2",  op: "subtract" },
    "SPREAD_5Y_2Y":   { label: "5Y-2Y Spread",   category: "Rates", unit: "bps", seriesA: "DGS5",  seriesB: "DGS2",  op: "subtract" },
    "SPREAD_10Y_5Y":  { label: "10Y-5Y Spread",  category: "Rates", unit: "bps", seriesA: "DGS10", seriesB: "DGS5",  op: "subtract" },
    "SPREAD_30Y_10Y": { label: "30Y-10Y Spread", category: "Rates", unit: "bps", seriesA: "DGS30", seriesB: "DGS10", op: "subtract" },
  };

  // FRED retired these IDs (LA payrolls stopped 2014-12; the Boston NECTA
  // series stopped 2024-12 when BLS replaced New England NECTAs with MSAs).
  // Catalog keys stay the same so saved overlays/presets keep working; the
  // data comes from the current equivalent series.
  const FRED_SOURCE_OVERRIDES: Record<string, string> = {
    LOSA106NA: "SMS06310800000000001",   // LA–Long Beach–Anaheim MSA, total nonfarm, SA
    BOST625NA: "SMS25144600000000001",   // Boston–Cambridge–Newton MSA, total nonfarm, SA
    BOST625URN: "LAUMT251446000000003",  // Boston–Cambridge–Newton MSA, unemployment rate, NSA
    // "COMPU" was never a FRED ID (FRED answered with its HTML error page, which
    // got stored as two garbage rows and crashed the Macro "Starts vs Completions"
    // view). Total completions is COMPUTSA; the app's "COMPUTSA" entry is labelled
    // single-family, which is COMPU1USA. Keys kept so saved references still work.
    COMPU: "COMPUTSA",                   // Housing completions, total (SAAR)
    COMPUTSA: "COMPU1USA",               // Housing completions, single-family (SAAR)
  };

  // How old a cached macro series may get. The add path (/api/macro/series)
  // re-curls FRED past MACRO_MAX_AGE_HOURS; the 3-hourly scheduled refresh
  // re-fetches everything past MACRO_REFRESH_AGE_HOURS, a little under its own
  // period so each run catches the series the last run wrote.
  const MACRO_MAX_AGE_HOURS = 3;
  const MACRO_REFRESH_AGE_HOURS = 2.5;

  /** Fetch a single FRED series CSV and return parsed data */
  function fetchFredCSV(seriesId: string): Promise<{ time: string; value: number }[]> {
    return new Promise((resolve, reject) => {
      // curl (FRED blackholes node's own HTTP client) via async execFile: the
      // old execSync blocked the whole server for up to 6s per series, which
      // the scheduled refresh below would multiply by ~120 series.
      const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(FRED_SOURCE_OVERRIDES[seriesId] ?? seriesId)}&cosd=2010-01-01`;
      execFile("curl", ["-sL", "--max-time", "5", url], { encoding: "utf-8", timeout: 6000, maxBuffer: 16 * 1024 * 1024 }, (err, body) => {
        if (err) return reject(new Error(`Failed to fetch FRED CSV for ${seriesId}: ${err.message}`));
        try {
          const lines = String(body).trim().split("\n");
          const data: { time: string; value: number }[] = [];
          // FRED answers an unknown / blocked id with an HTML page — never parse
          // that as data (its CSS lines split on "," into fake rows).
          if (!/^(observation_date|DATE),/i.test(lines[0] ?? "")) return resolve([]);
          for (let i = 1; i < lines.length; i++) {
            const [date, val] = lines[i].split(",");
            if (!date || !val || val === "." || val.trim() === "") continue;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) continue;
            const num = parseFloat(val);
            if (!isFinite(num)) continue;
            data.push({ time: date.trim(), value: num });
          }
          resolve(data);
        } catch (e: any) {
          reject(new Error(`Failed to fetch FRED CSV for ${seriesId}: ${e.message}`));
        }
      });
    });
  }

  /** Read cached macro series from disk. Prefers the fresher of MACRO_DIR
   *  (server-side cache, refreshed via /api/macro/refresh) and DIST_MACRO_DIR
   *  (prefetched by the daily cron into dist/public/data/macro/). The cron is
   *  the more reliable source on Vultr where the FRED API may be blocked. */
  function readMacroCache(seriesId: string): { time: string; value: number }[] | null {
    const fpServer = path.join(MACRO_DIR, `${seriesId}.json`);
    const fpDist = path.join(DIST_MACRO_DIR, `${seriesId}.json`);
    const serverExists = fs.existsSync(fpServer);
    const distExists = fs.existsSync(fpDist);
    if (!serverExists && !distExists) return null;
    let chosen = fpServer;
    if (!serverExists) chosen = fpDist;
    else if (distExists) {
      try {
        const sStat = fs.statSync(fpServer);
        const dStat = fs.statSync(fpDist);
        if (dStat.mtimeMs > sStat.mtimeMs) chosen = fpDist;
      } catch {}
    }
    try {
      // Only well-formed rows (a cache written from an HTML error page held CSS text as "dates").
      const rows = JSON.parse(fs.readFileSync(chosen, "utf-8"));
      if (!Array.isArray(rows)) return null;
      const ok = rows.filter((r: any) => r && typeof r.time === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.time) && Number.isFinite(r.value));
      return ok.length ? ok : null;
    } catch { return null; }
  }

  /** Write macro series to disk cache */
  function writeMacroCache(seriesId: string, data: { time: string; value: number }[]) {
    fs.writeFileSync(path.join(MACRO_DIR, `${seriesId}.json`), JSON.stringify(data));
  }

  /** Check if cache is stale (older than maxAgeHours). Uses the freshest of
   *  the server cache and the dist (cron-prefetched) cache. */
  function isCacheStale(seriesId: string, maxAgeHours: number = 12): boolean {
    const fpServer = path.join(MACRO_DIR, `${seriesId}.json`);
    const fpDist = path.join(DIST_MACRO_DIR, `${seriesId}.json`);
    let latest = 0;
    if (fs.existsSync(fpServer)) {
      try { latest = Math.max(latest, fs.statSync(fpServer).mtimeMs); } catch {}
    }
    if (fs.existsSync(fpDist)) {
      try { latest = Math.max(latest, fs.statSync(fpDist).mtimeMs); } catch {}
    }
    if (latest === 0) return true;
    return (Date.now() - latest) > maxAgeHours * 60 * 60 * 1000;
  }

  /** Fetch and cache a single series. Returns cached data if fresh, then
   *  attempts a FRED refresh; on FRED failure we return any cached copy we
   *  have (even if stale) rather than blowing up the request, since FRED can
   *  be blocked on the deployment host. */
  async function getMacroSeries(seriesId: string, forceRefresh = false): Promise<{ time: string; value: number }[]> {
    if (!forceRefresh && !isCacheStale(seriesId, MACRO_MAX_AGE_HOURS)) {
      const cached = readMacroCache(seriesId);
      if (cached) return cached;
    }
    try {
      const data = await fetchFredCSV(seriesId);
      if (data.length > 0) {
        writeMacroCache(seriesId, data);
        return data;
      }
      // Empty FRED response — fall through to stale cache
    } catch {
      // FRED unreachable — fall through to stale cache
    }
    const stale = readMacroCache(seriesId);
    if (stale) return stale;
    return [];
  }

  /** Compute a spread series from two underlying FRED yield series and
   *  convert from percentage points to basis points (the catalog unit).
   *  Each FRED yield is quoted in pp (4.25 = 4.25%), so the difference is
   *  also in pp — multiply by 100 to get bps. */
  function computeSpread(dataA: { time: string; value: number }[], dataB: { time: string; value: number }[]): { time: string; value: number }[] {
    const mapB = new Map(dataB.map(d => [d.time, d.value]));
    const result: { time: string; value: number }[] = [];
    for (const pt of dataA) {
      const bVal = mapB.get(pt.time);
      if (bVal !== undefined) {
        const bps = (pt.value - bVal) * 100;
        result.push({ time: pt.time, value: Math.round(bps * 100) / 100 });
      }
    }
    return result;
  }

  /** Date of a series' latest reading in the cache (the fresher of the server
   *  and dist copies, as readMacroCache picks), memoised on the file's mtime. */
  const lastObsMemo = new Map<string, { fp: string; mtimeMs: number; last: string | null }>();
  function macroLastObs(seriesId: string): string | null {
    let fp: string | null = null;
    let mtimeMs = -1;
    for (const dir of [MACRO_DIR, DIST_MACRO_DIR]) {
      try {
        const f = path.join(dir, `${seriesId}.json`);
        const m = fs.statSync(f).mtimeMs;
        if (m > mtimeMs) { fp = f; mtimeMs = m; }
      } catch { /* not in this dir */ }
    }
    if (!fp) return null;
    const hit = lastObsMemo.get(seriesId);
    if (hit && hit.fp === fp && hit.mtimeMs === mtimeMs) return hit.last;
    const rows = readMacroCache(seriesId);
    const last = rows && rows.length ? rows[rows.length - 1].time : null;
    lastObsMemo.set(seriesId, { fp, mtimeMs, last });
    return last;
  }

  // ── Macro API: catalog of available series ──
  // `lastObs` is the date of each series' latest reading (the Charts Macro
  // Overlay list shows it); a computed spread's is the earlier of its two legs'.
  app.get("/api/macro/catalog", (_req, res) => {
    const catalog: any[] = [];
    for (const [id, meta] of Object.entries(FRED_SERIES)) {
      const fp = path.join(MACRO_DIR, `${id}.json`);
      const cached = fs.existsSync(fp);
      const lastUpdate = cached ? fs.statSync(fp).mtime.toISOString() : null;
      catalog.push({ ...meta, id, cached, lastUpdate, lastObs: macroLastObs(id) });
    }
    for (const [id, meta] of Object.entries(COMPUTED_SERIES)) {
      const a = macroLastObs(meta.seriesA);
      const b = macroLastObs(meta.seriesB);
      const lastObs = a && b ? (a < b ? a : b) : null;
      catalog.push({ ...meta, id, computed: true, cached: true, lastUpdate: null, lastObs });
    }
    res.json(catalog);
  });

  // ── Macro API: get one or more series ──
  // GET /api/macro/series?ids=DGS10,DGS2,SPREAD_10Y_2Y
  app.get("/api/macro/series", async (req, res) => {
    const idsParam = req.query.ids as string;
    if (!idsParam) return res.status(400).json({ error: "ids query param required" });
    const ids = idsParam.split(",").map(s => s.trim()).filter(Boolean);

    try {
      const result: Record<string, { data: { time: string; value: number }[]; meta: any }> = {};

      for (const id of ids) {
        // Check if it's a computed spread
        if (COMPUTED_SERIES[id]) {
          const spec = COMPUTED_SERIES[id];
          const dataA = await getMacroSeries(spec.seriesA);
          const dataB = await getMacroSeries(spec.seriesB);
          const spreadData = computeSpread(dataA, dataB);
          result[id] = { data: spreadData, meta: { id, ...spec, computed: true } };
        }
        // Check if it's a FRED series
        else if (FRED_SERIES[id]) {
          const data = await getMacroSeries(id);
          result[id] = { data, meta: { ...FRED_SERIES[id], id } };
        }
        else {
          result[id] = { data: [], meta: { id, label: id, error: "Unknown series" } };
        }
      }

      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to fetch macro data" });
    }
  });

  // ── Macro API: refresh all series ──
  app.post("/api/macro/refresh", async (_req, res) => {
    try {
      const results: Record<string, { count: number; error?: string }> = {};
      const ids = Object.keys(FRED_SERIES);

      // Fetch in batches of 5 to avoid hammering FRED
      for (let i = 0; i < ids.length; i += 5) {
        const batch = ids.slice(i, i + 5);
        const promises = batch.map(async (id) => {
          try {
            const data = await getMacroSeries(id, true);
            results[id] = { count: data.length };
          } catch (e: any) {
            results[id] = { count: 0, error: e.message };
          }
        });
        await Promise.all(promises);
        // Small delay between batches
        if (i + 5 < ids.length) await new Promise(r => setTimeout(r, 300));
      }

      res.json({ refreshed: Object.keys(results).length, series: results, timestamp: new Date().toISOString() });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to refresh macro data" });
    }
  });

  // ── Scheduled macro refresh ──
  // The served /data/macro files only got fresher as a side effect of someone
  // hitting /api/macro/series — the external cron writes into the dist dir,
  // which every deploy wipes. Refresh in-process instead: every 3h, re-fetch
  // every series older than 2.5h, one at a time (async curl, never blocks
  // requests). Monthly and quarterly releases (jobs, CPI, housing) had a 24h
  // gate, which could hold a morning release back for most of a day
  // (docs/macro-overlay-check-plan.md S2: PAYEMS sat a month behind FRED).
  // Production-gated like the ADV / Yield Corr jobs; MACRO_REFRESH=1 opts in.
  let macroRefreshRunning = false;
  async function refreshStaleMacro(): Promise<void> {
    if (macroRefreshRunning) return;
    macroRefreshRunning = true;
    let refreshed = 0, failed = 0;
    try {
      for (const id of Object.keys(FRED_SERIES)) {
        if (!isCacheStale(id, MACRO_REFRESH_AGE_HOURS)) continue;
        try {
          const data = await fetchFredCSV(id);
          if (data.length > 0) { writeMacroCache(id, data); refreshed++; } else failed++;
        } catch { failed++; }
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      macroRefreshRunning = false;
    }
    if (refreshed || failed) console.log(`[macro-refresh] refreshed ${refreshed}, failed ${failed}`);
  }
  if (process.env.NODE_ENV === "production" || process.env.MACRO_REFRESH === "1") {
    setTimeout(() => { refreshStaleMacro().catch(() => {}); }, 2 * 60 * 1000);
    setInterval(() => { refreshStaleMacro().catch(() => {}); }, 3 * 60 * 60 * 1000);
    console.log("[macro-refresh] scheduled: catch-up in 2min, then every 3h");
  }

  // ── Live quotes (FMP) ──
  // FMP's quote for every name the copy of the store holds (server/bars/quotes.ts): last price, previous close and
  // the session so far. A name it doesn't hold has no quote ("no quote: FMP has none"; one price source step 8).
  app.post("/api/quotes/live", express.json(), async (req, res) => {
    const symbols: string[] = Array.isArray(req.body?.symbols) ? req.body.symbols : [];
    if (!symbols.length) return res.status(400).json({ error: "symbols array required" });

    // Charts' spelling of a name: a regional listing (HSBA-GB) takes its venue suffix (the first of a country's
    // venues), anything else dots to dashes (BRK.B = BRK-B). resolvePriceSymbol also maps a retired ticker to its
    // successor (EQR → VMRK).
    const spelling = (sym: string) => {
      const r = resolvePriceSymbol(sym);
      return (/-[A-Z]{2}$/.test(r) ? yahooSymbolCandidates(sym)[0] : r.replace(/\./g, "-")) ?? sym;
    };
    // A quote asked for again within LIVE_QUOTE_TTL_MS is the one fetched then: every open Charts tab polls its
    // names (the day still forming), and Event Lab's pages poll theirs.
    const now = Date.now();
    const fresh = (s: string) => { const c = liveQuoteCache.get(s); return c && now - c.at < LIVE_QUOTE_TTL_MS ? c.quote : undefined; };
    const ask = [...new Set(symbols.filter((s) => !fresh(s)))];
    if (ask.length) {
      const { storeQuotes } = await import("./bars");
      const { NO_QUOTE, emptyQuote } = await import("./bars/quotes");
      const fmp = await storeQuotes(ask, ask.map(spelling)).catch(() => new Map());
      if (liveQuoteCache.size > 2000) liveQuoteCache.clear();
      const got = new Map(ask.map((s, i) => [s, fmp.get(i) ?? emptyQuote(s, NO_QUOTE)]));
      for (const [s, q] of got) { if (!q.error) liveQuoteCache.set(s, { at: now, quote: q }); else liveQuoteCache.delete(s); }
      return res.json({ quotes: symbols.map((s) => fresh(s) ?? got.get(s)), fetchedAt: new Date(now).toISOString() });
    }
    res.json({ quotes: symbols.map((s) => fresh(s)), fetchedAt: new Date(now).toISOString() });
  });

  // ── Macro API: status/freshness ──
  app.get("/api/macro/status", (_req, res) => {
    const status: Record<string, { cached: boolean; stale: boolean; lastUpdate: string | null; dataPoints: number }> = {};
    for (const id of Object.keys(FRED_SERIES)) {
      const fp = path.join(MACRO_DIR, `${id}.json`);
      const cached = fs.existsSync(fp);
      const stale = isCacheStale(id, 12);
      let lastUpdate: string | null = null;
      let dataPoints = 0;
      if (cached) {
        lastUpdate = fs.statSync(fp).mtime.toISOString();
        try { dataPoints = JSON.parse(fs.readFileSync(fp, "utf-8")).length; } catch {}
      }
      status[id] = { cached, stale, lastUpdate, dataPoints };
    }
    res.json(status);
  });

  // /api/correlation/pairwise + /matrix were removed (2026-10-09) with their
  // helpers (resolveSeriesData, adjustedCorrelation, …): the Correlation page
  // computes in the browser (lib/macroStatic isStaticMode()
  // is always true) and the server copy reported Spearman as a placeholder 0.

  // ── GET /api/market-holidays — exchange closures for the Market Hours tab ──
  app.get("/api/market-holidays", async (_req, res) => {
    try {
      res.json(await getMarketHolidays());
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  // ── GET /api/earnings-calendar — FUTURE earnings dates via FMP ─────────
  // Returns [{ symbol, date (YYYY-MM-DD), time ("bmo"/"amc"/""), epsEstimated, confirmed }]
  // for the next ~90 days. FMP_API_KEY lives only in the prod environment;
  // without it (local dev) the route returns an empty list. Cached to disk
  // for 12h — the calendar moves slowly and FMP calls are metered.
  let earningsFetchFailedAt = 0;
  app.get("/api/earnings-calendar", async (req, res) => {
    // Optional overrides: ?from=YYYY-MM-DD widens/rewinds the fetch window
    // (forces a refetch when the cache doesn't reach back that far);
    // ?raw=1 skips the universe filter — both mainly for diagnosis.
    const qFrom =
      typeof req.query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)
        ? req.query.from
        : null;
    const skipFilter = req.query.raw === "1";
    const cacheFile = path.join(sharedDataDir(), "earnings-calendar.json");
    const TTL_MS = 12 * 3600 * 1000;
    // Filter applied at RESPONSE time (cache holds the raw global feed): keep
    // workbook + Global Universe names, matched by exact exchange-suffix symbol
    // (BKG-GB ↔ BKG.L, never BKG.AX), each row tagged with its internal tickers.
    const filterToUniverse = (rows: any[]): any[] => tagEarningsRows(rows, modeDataDir());
    // Dates in US/Eastern — the market calendar's timezone. A UTC "today"
    // rolls to tomorrow at 8pm ET, so evening cache refreshes silently
    // dropped the current day's after-market reporters. `from` reaches one
    // day back as a safety margin (the client dims past days anyway).
    const etIso = (msOffset = 0) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.now() + msOffset));
    const fromWanted = qFrom ?? etIso(-86400000);
    try {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
        if (
          cached &&
          Date.now() - (cached.fetchedAt ?? 0) < TTL_MS &&
          Array.isArray(cached.rows) &&
          // Older caches (no `from`, or fetched with a UTC from) may start
          // after the current ET day — refetch rather than serve them.
          typeof cached.from === "string" &&
          cached.from <= fromWanted &&
          // Caches fetched via the legacy v3 endpoint miss the current day.
          cached.source === "stable" &&
          // v2: rebuilt without the old reschedule carry-forward (duplicate prints).
          // v3: rows carry FMP's `confirmed` flag (company-confirmed vs projected).
          cached.v === 3
        ) {
          return res.json(skipFilter ? cached.rows : filterToUniverse(cached.rows));
        }
      } catch { /* no/stale cache */ }
      const key = process.env.FMP_API_KEY?.trim() ?? "";
      if (!key) return res.json([]);
      // After a failed refresh (FMP 429 "Bandwidth Limit Reach", outage) keep
      // serving the last good calendar and don't re-ask FMP for an hour —
      // every page load reads this feed (earnings chips), and a failed
      // refresh must never overwrite the cache with an empty/partial one.
      const serveStale = (): boolean => {
        try {
          const prev = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
          if (Array.isArray(prev?.rows)) {
            res.json(skipFilter ? prev.rows : filterToUniverse(prev.rows));
            return true;
          }
        } catch { /* no cache */ }
        return false;
      };
      if (Date.now() - earningsFetchFailedAt < 3600 * 1000 && serveStale()) return;
      const from = fromWanted;
      const to = etIso(90 * 86400000);
      // The legacy /api/v3/earning_calendar endpoint silently drops the
      // current day (its "past" cutoff rolls at UTC midnight = 8pm ET), so we
      // use the stable endpoint — but that one caps responses at 4000 rows
      // and keeps the TAIL of the window (a 90-day ask returns only the last
      // few weeks). Fetch in 3-day chunks, splitting any chunk that hits the
      // cap; the global feed peaks ~1-2k rows/day so splits stay rare.
      const addDays = (iso: string, n: number) => {
        const d = new Date(`${iso}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
      };
      const fetchWindow = async (a: string, b: string, depth = 0): Promise<any[]> => {
        const url = `https://financialmodelingprep.com/stable/earnings-calendar?from=${a}&to=${b}&includeReportTimes=true&apikey=${key}`;
        const resp = await fetch(url);
        if (!resp.ok) { chunkFailed = true; return []; }
        const raw = await resp.json();
        if (!Array.isArray(raw)) { chunkFailed = true; return []; }
        const list = raw;
        if (list.length >= 4000 && a < b && depth < 4) {
          const mid = addDays(a, Math.floor((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 172800000));
          return [...(await fetchWindow(a, mid, depth + 1)), ...(await fetchWindow(addDays(mid, 1), b, depth + 1))];
        }
        return list;
      };
      let chunkFailed = false;
      const chunks: Array<[string, string]> = [];
      for (let a = from; a <= to; a = addDays(a, 3)) {
        chunks.push([a, addDays(a, 2) < to ? addDays(a, 2) : to]);
      }
      const rawRows = (await Promise.all(chunks.map(([a, b]) => fetchWindow(a, b)))).flat();
      if (chunkFailed) {
        earningsFetchFailedAt = Date.now();
        console.warn("[earnings-calendar] FMP refresh failed; serving the previous calendar");
        if (serveStale()) return;
      } else earningsFetchFailedAt = 0;
      const seen = new Set<string>();
      const rows = rawRows
        .filter((r: any) => r?.symbol && r?.date)
        .map((r: any) => ({
          symbol: String(r.symbol),
          date: String(r.date).slice(0, 10),
          time: typeof r.time === "string" ? r.time : "",
          epsEstimated: Number.isFinite(r.epsEstimated) ? r.epsEstimated : null,
          // FMP flag: true = company-confirmed date, false = FMP's projection.
          confirmed: typeof r.confirmed === "boolean" ? r.confirmed : null,
        }))
        .filter((r: any) => {
          const k = `${r.symbol}|${r.date}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      // FMP drops "past" days by ITS clock even inside the requested window —
      // an evening refresh would lose the current ET day's reporters. Keep a
      // previously-cached row the new fetch no longer has ONLY when it is for
      // yesterday / today (ET) and the symbol has no other date in the new
      // fetch. Carrying every missing row forward resurrected the OLD date
      // whenever a company rescheduled, so moved prints showed twice.
      try {
        const prev = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
        if (Array.isArray(prev?.rows)) {
          const todayEt = etIso();
          const haveSym = new Set(rows.map((r: any) => r.symbol));
          for (const r of prev.rows) {
            if (r?.symbol && typeof r?.date === "string" && r.date >= from && r.date <= todayEt && !haveSym.has(r.symbol)) {
              rows.push(r);
            }
          }
        }
      } catch { /* no previous cache */ }
      if (!chunkFailed) {
        try { fs.writeFileSync(cacheFile, JSON.stringify({ fetchedAt: Date.now(), from, source: "stable", v: 3, rows })); } catch {}
      }
      res.json(skipFilter ? rows : filterToUniverse(rows));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "earnings-calendar failed" });
    }
  });

  // ── GET /api/earnings-last — every universe name's latest actual print ─
  // { updatedAt, backfilledFrom, stale, lastError, rows: [{ symbol, date, time,
  //   epsActual, epsEstimated, revenueActual, revenueEstimated, tickers }] }
  // Kept current in the background (server/earningsLast.ts); ?refresh=1 forces a pass.
  startEarningsLastSchedule();
  app.get("/api/earnings-last", async (req, res) => {
    try {
      if (req.query.refresh === "1") await refreshEarningsLast();
      res.json(earningsLastResponse(modeDataDir()));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "earnings-last failed" });
    }
  });

  // ── GET /api/earnings-history/:symbol — PAST prints via FMP ──────────
  // { symbol, fmpSymbol, rows: [{ date, time, epsActual, epsEstimated,
  //   revenueActual, revenueEstimated }], timingPending, fetchedAt, noKey?, stale? }
  // See server/earningsHistory.ts (per-symbol + per-date caches; docs/earnings-reaction-plan.md).
  app.get("/api/earnings-history/:symbol", async (req, res) => {
    try {
      res.json(await loadEarningsHistory(String(req.params.symbol || "")));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "earnings-history failed" });
    }
  });

  // ── GET /api/dividend-history/:symbol — ex-dividend dates via FMP ─────
  // { symbol, fmpSymbol, rows: [{ date (ex-date), dividend, frequency }],
  //   fetchedAt, noKey?, stale? } — server/dividendHistory.ts (24h cache).
  // Checked against the workbook list by client/src/lib/reportedExDividends.ts.
  app.get("/api/dividend-history/:symbol", async (req, res) => {
    try {
      res.json(await loadDividendHistory(String(req.params.symbol || "")));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "dividend-history failed" });
    }
  });

  // ── Prefs (generic KV for client template stores) ─────────────────────
  // Server-side home for named-template stores (pair templates, screener
  // saved screens, disloc presets, indicator sets, ...) so they sync across
  // browsers/computers. Values are opaque JSON.
  //
  // Every route is ALSO registered at /api/kv/… : ad-blocker filter lists
  // match URLs containing "prefs" (reads like telemetry), which silently ate
  // template saves in real browsers. The client tries /api/prefs first and
  // fails over to /api/kv (serverPrefs.ts).

  app.get(["/api/prefs", "/api/kv"], (_req, res) => {
    try {
      res.json(storage.listPrefs());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get(["/api/prefs/:key", "/api/kv/:key"], (req, res) => {
    try {
      const key = String(req.params.key);
      const raw = storage.getPref(key);
      if (raw === undefined) return res.json({ key, value: null });
      let value: any = null;
      try { value = JSON.parse(raw); } catch { value = raw; }
      res.json({ key, value });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST (not PUT) so proxies that only pass GET/POST still work — mirrors
  // the workspace routes' POST fallbacks.
  app.post(["/api/prefs/:key", "/api/kv/:key"], (req, res) => {
    try {
      if (!("value" in (req.body ?? {}))) return res.status(400).json({ error: "Body must be { value }" });
      const key = String(req.params.key);
      storage.setPref(key, JSON.stringify(req.body.value));
      res.json({ ok: true, key });
      // The Book is three lists in the alert app (server/lists/copy.ts): written again soon after.
      if (key === "reit-viz:book") void import("./lists/copy").then((m) => m.listsChanged());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post(["/api/prefs/:key/delete", "/api/kv/:key/delete"], (req, res) => {
    try {
      res.json({ ok: storage.deletePref(String(req.params.key)) });
      if (String(req.params.key) === "reit-viz:book") void import("./lists/copy").then((m) => m.listsChanged());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Main-thread stall reports (client freeze flight recorder) ─────────
  // Neutral path on purpose: ad-blocker lists eat URLs that look like
  // telemetry ("report", "log", "track") — see the /api/kv note above.
  app.post("/api/stalls", (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object") return res.status(400).json({ error: "JSON object body required" });
      const payload = JSON.stringify({ ...body, ip: req.ip }).slice(0, 50_000);
      res.json({ ok: true, id: addStall(payload) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
  app.get("/api/stalls", (req, res) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
      res.json({ stalls: listStalls(limit) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
  app.post("/api/stalls/clear", (_req, res) => {
    try {
      res.json({ ok: true, deleted: clearStalls() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Workspace CRUD ────────────────────────────────────────────────────

  // List all workspaces (returns id, name, timestamps — not full state).
  // Every workspace carries the data mode it was saved in (null = before data
  // modes = Bloomberg). The __autosave__ rows are one per mode: only the active
  // mode's is listed, so each mode restores its own last session.
  const wsMode = (w: { dataMode?: string | null }) => (isDataMode(w.dataMode) ? w.dataMode : "bloomberg");
  app.get("/api/workspaces", (_req, res) => {
    try {
      const all = storage.listWorkspaces();
      const active = getActiveMode();
      // listWorkspaces() never reads the state blobs
      res.json(all
        .filter((w) => w.name !== "__autosave__" || wsMode(w) === active)
        .map(w => ({ id: w.id, name: w.name, folder: w.folder ?? null, dataMode: wsMode(w), createdAt: w.createdAt, updatedAt: w.updatedAt })));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Get a single workspace (full state)
  app.get("/api/workspaces/:id", (req, res) => {
    try {
      const ws = storage.getWorkspace(Number(req.params.id));
      if (!ws) return res.status(404).json({ error: "Workspace not found" });
      res.json(ws);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Create a workspace
  app.post("/api/workspaces", (req, res) => {
    try {
      const { name, state, folder } = req.body;
      if (!name || !state) return res.status(400).json({ error: "name and state are required" });
      const now = new Date().toISOString();
      const ws = storage.createWorkspace({
        name,
        folder: folder || null,
        state: typeof state === "string" ? state : JSON.stringify(state),
        dataMode: getActiveMode(),
        createdAt: now,
        updatedAt: now,
      });
      res.status(201).json({ id: ws.id, name: ws.name, folder: ws.folder ?? null, dataMode: wsMode(ws), createdAt: ws.createdAt, updatedAt: ws.updatedAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Update (overwrite) a workspace
  app.put("/api/workspaces/:id", (req, res) => {
    try {
      const { name, state, folder } = req.body;
      const updates: any = {};
      if (name) updates.name = name;
      // New state = saved in the active mode.
      if (state) { updates.state = typeof state === "string" ? state : JSON.stringify(state); updates.dataMode = getActiveMode(); }
      if (folder !== undefined) updates.folder = folder || null;
      const ws = storage.updateWorkspace(Number(req.params.id), updates);
      if (!ws) return res.status(404).json({ error: "Workspace not found" });
      res.json({ id: ws.id, name: ws.name, folder: ws.folder ?? null, dataMode: wsMode(ws), createdAt: ws.createdAt, updatedAt: ws.updatedAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST-based update (deployment proxy blocks PUT method)
  app.post("/api/workspaces/:id/update", (req, res) => {
    try {
      const { name, state, folder } = req.body;
      const updates: any = {};
      if (name) updates.name = name;
      // New state = saved in the active mode.
      if (state) { updates.state = typeof state === "string" ? state : JSON.stringify(state); updates.dataMode = getActiveMode(); }
      if (folder !== undefined) updates.folder = folder || null;
      const ws = storage.updateWorkspace(Number(req.params.id), updates);
      if (!ws) return res.status(404).json({ error: "Workspace not found" });
      res.json({ id: ws.id, name: ws.name, folder: ws.folder ?? null, dataMode: wsMode(ws), createdAt: ws.createdAt, updatedAt: ws.updatedAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Move workspace to a folder (or remove from folder with folder=null)
  app.post("/api/workspaces/:id/move", (req, res) => {
    try {
      const { folder } = req.body;
      const ws = storage.updateWorkspace(Number(req.params.id), { folder: folder || null, updatedAt: new Date().toISOString() });
      if (!ws) return res.status(404).json({ error: "Workspace not found" });
      res.json({ id: ws.id, name: ws.name, folder: ws.folder ?? null, createdAt: ws.createdAt, updatedAt: ws.updatedAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Rename a folder (bulk update all workspaces in that folder)
  app.post("/api/workspace-folders/rename", (req, res) => {
    try {
      const { oldName, newName } = req.body;
      if (!oldName || !newName) return res.status(400).json({ error: "oldName and newName are required" });
      const all = storage.listWorkspaces();
      let count = 0;
      for (const w of all) {
        if (w.folder === oldName) {
          storage.updateWorkspace(w.id, { folder: newName });
          count++;
        }
      }
      res.json({ ok: true, renamed: count });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Delete a folder (moves all workspaces in it to unfiled)
  app.post("/api/workspace-folders/delete", (req, res) => {
    try {
      const { name } = req.body;
      if (!name) return res.status(400).json({ error: "name is required" });
      const all = storage.listWorkspaces();
      let count = 0;
      for (const w of all) {
        if (w.folder === name) {
          storage.updateWorkspace(w.id, { folder: null });
          count++;
        }
      }
      res.json({ ok: true, unfiled: count });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Delete a workspace (keep DELETE for local dev, add POST fallback for proxy)
  app.delete("/api/workspaces/:id", (req, res) => {
    try {
      const ok = storage.deleteWorkspace(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Workspace not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST-based delete (deployment proxy blocks DELETE method)
  app.post("/api/workspaces/:id/delete", (req, res) => {
    try {
      const ok = storage.deleteWorkspace(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Workspace not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Custom Ranking Templates ──────────────────────────────────────────
  app.get("/api/ranking-templates", (_req, res) => {
    try {
      const templates = storage.listRankingTemplates();
      res.json(templates);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/ranking-templates", (req, res) => {
    try {
      const { label, metrics, showRevisions, revMetric, metricWeights, metricDirections } = req.body;
      if (!label || !metrics || !Array.isArray(metrics) || metrics.length === 0) {
        return res.status(400).json({ error: "label and metrics[] are required" });
      }
      const template = storage.createRankingTemplate({
        label,
        metrics: JSON.stringify(metrics),
        showRevisions: !!showRevisions,
        revMetric: revMetric || null,
        metricWeights: metricWeights && typeof metricWeights === "object" ? JSON.stringify(metricWeights) : null,
        metricDirections: metricDirections && typeof metricDirections === "object" ? JSON.stringify(metricDirections) : null,
        createdAt: new Date().toISOString(),
      });
      res.json(template);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/ranking-templates/:id", (req, res) => {
    try {
      const ok = storage.deleteRankingTemplate(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Template not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST-based delete (deployment proxy blocks DELETE method)
  app.post("/api/ranking-templates/:id/delete", (req, res) => {
    try {
      const ok = storage.deleteRankingTemplate(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Template not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Custom Chart View Templates ──────────────────────────────────────
  app.get("/api/chart-view-templates", (_req, res) => {
    try {
      // dataMode: the mode it was saved in (null = before data modes = Bloomberg).
      const templates = storage.listChartViewTemplates();
      res.json(templates.map((t) => ({ ...t, dataMode: isDataMode(t.dataMode) ? t.dataMode : "bloomberg" })));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/chart-view-templates", (req, res) => {
    try {
      const { label, metrics } = req.body;
      // `metrics` may be either:
      //   1. string[] — legacy plain-metric view
      //   2. { plain: string[], derived: PlottedSeries[] } — new shape that
      //      carries derived series (correlation/formula/pairs) snapshots
      //      alongside the plain metric list.
      const isLegacy = Array.isArray(metrics) && metrics.length > 0;
      const isStructured = metrics && typeof metrics === "object" && !Array.isArray(metrics)
        && Array.isArray(metrics.plain);
      if (!label || (!isLegacy && !isStructured)) {
        return res.status(400).json({ error: "label and metrics (array or {plain,derived}) are required" });
      }
      const template = storage.createChartViewTemplate({
        label,
        metrics: JSON.stringify(metrics),
        dataMode: getActiveMode(),
        createdAt: new Date().toISOString(),
      });
      res.json(template);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/chart-view-templates/:id", (req, res) => {
    try {
      const ok = storage.deleteChartViewTemplate(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Template not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST-based delete (deployment proxy blocks DELETE method)
  app.post("/api/chart-view-templates/:id/delete", (req, res) => {
    try {
      const ok = storage.deleteChartViewTemplate(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Template not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Saved Screener Presets ──────────────────────────────────────────
  app.get("/api/screener-presets", (_req, res) => {
    try {
      const presets = storage.listScreenerPresets();
      res.json(presets);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/screener-presets", (req, res) => {
    try {
      const { label, conditions } = req.body;
      if (!label || !conditions) {
        return res.status(400).json({ error: "label and conditions are required" });
      }
      const preset = storage.createScreenerPreset({
        label,
        conditions: typeof conditions === "string" ? conditions : JSON.stringify(conditions),
        createdAt: new Date().toISOString(),
      });
      res.json(preset);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/screener-presets/:id", (req, res) => {
    try {
      const ok = storage.deleteScreenerPreset(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Preset not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST-based delete (deployment proxy blocks DELETE method)
  app.post("/api/screener-presets/:id/delete", (req, res) => {
    try {
      const ok = storage.deleteScreenerPreset(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Preset not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Custom Charts (persistent blank canvases) ──
  app.get("/api/custom-charts", (_req, res) => {
    try {
      res.json(storage.listCustomCharts().map((c: any) => ({ ...c, dataMode: isDataMode(c.data_mode) ? c.data_mode : "bloomberg" })));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/custom-charts/:id", (req, res) => {
    try {
      const chart = storage.getCustomChart(Number(req.params.id));
      if (!chart) return res.status(404).json({ error: "Chart not found" });
      res.json(chart);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/custom-charts", (req, res) => {
    try {
      const { name, state } = req.body;
      if (!name || state === undefined) return res.status(400).json({ error: "name and state are required" });
      const now = new Date().toISOString();
      const chart = storage.createCustomChart({
        name,
        state: typeof state === "string" ? state : JSON.stringify(state),
        createdAt: now,
        updatedAt: now,
        dataMode: getActiveMode(),
      });
      res.json({ ...chart, dataMode: getActiveMode() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put("/api/custom-charts/:id", (req, res) => {
    try {
      const updates: any = {};
      if (req.body.name !== undefined) updates.name = req.body.name;
      // New state = saved in the active mode.
      if (req.body.state !== undefined) { updates.state = typeof req.body.state === "string" ? req.body.state : JSON.stringify(req.body.state); updates.dataMode = getActiveMode(); }
      const chart = storage.updateCustomChart(Number(req.params.id), updates);
      if (!chart) return res.status(404).json({ error: "Chart not found" });
      res.json({ ...chart, dataMode: isDataMode(chart.data_mode) ? chart.data_mode : "bloomberg" });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST fallback for PUT (proxy may not support PUT)
  app.post("/api/custom-charts/:id/update", (req, res) => {
    try {
      const updates: any = {};
      if (req.body.name !== undefined) updates.name = req.body.name;
      // New state = saved in the active mode.
      if (req.body.state !== undefined) { updates.state = typeof req.body.state === "string" ? req.body.state : JSON.stringify(req.body.state); updates.dataMode = getActiveMode(); }
      const chart = storage.updateCustomChart(Number(req.params.id), updates);
      if (!chart) return res.status(404).json({ error: "Chart not found" });
      res.json({ ...chart, dataMode: isDataMode(chart.data_mode) ? chart.data_mode : "bloomberg" });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Rename
  app.post("/api/custom-charts/:id/rename", (req, res) => {
    try {
      const { name } = req.body;
      if (!name) return res.status(400).json({ error: "name is required" });
      const chart = storage.updateCustomChart(Number(req.params.id), { name });
      if (!chart) return res.status(404).json({ error: "Chart not found" });
      res.json({ ...chart, dataMode: isDataMode(chart.data_mode) ? chart.data_mode : "bloomberg" });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/custom-charts/:id", (req, res) => {
    try {
      const ok = storage.deleteCustomChart(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Chart not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/custom-charts/:id/delete", (req, res) => {
    try {
      const ok = storage.deleteCustomChart(Number(req.params.id));
      if (!ok) return res.status(404).json({ error: "Chart not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Annotations (chart notes pinned to dates) ──
  app.get("/api/annotations", (req, res) => {
    try {
      const ticker = req.query.ticker as string | undefined;
      res.json(storage.listAnnotations(ticker));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/annotations", (req, res) => {
    try {
      const { ticker, date, text, color } = req.body;
      if (!ticker || !date || !text) {
        return res.status(400).json({ error: "ticker, date, and text are required" });
      }
      const now = new Date().toISOString();
      const annotation = storage.createAnnotation({
        ticker,
        date,
        text,
        color: color || "#f59e0b",
        createdAt: now,
        updatedAt: now,
      });
      res.json(annotation);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/annotations/:id/update", (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const updated = storage.updateAnnotation(id, req.body);
      if (!updated) return res.status(404).json({ error: "Annotation not found" });
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/annotations/:id/delete", (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const ok = storage.deleteAnnotation(id);
      if (!ok) return res.status(404).json({ error: "Annotation not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/annotations/:id", (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const ok = storage.deleteAnnotation(id);
      if (!ok) return res.status(404).json({ error: "Annotation not found" });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Server-side Excel parsing for large files ──
  // The browser can't handle re-reading 100MB+ files multiple times,
  // so we parse on the server where memory is more manageable.

  // Multer config for file uploads (must be defined before endpoints that use it)
  const uploadsDir = path.join(process.cwd(), "uploads");
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  const uploadStorage = multer.diskStorage({
    destination: uploadsDir,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `workbook-${Date.now()}${ext}`);
    },
  });

  const upload = multer({
    storage: uploadStorage,
    limits: { fileSize: 500 * 1024 * 1024 }, // 500MB max
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if ([".xlsb", ".xlsx", ".xlsm", ".xls"].includes(ext)) {
        cb(null, true);
      } else {
        cb(new Error("Only .xlsb, .xlsx, .xlsm, and .xls files are accepted"));
      }
    },
  });

  // Helper: wraps multer middleware with error handling to prevent aborted uploads from crashing the server
  function safeUploadSingle(fieldName: string) {
    return (req: any, res: any, next: any) => {
      const mw = upload.single(fieldName);
      mw(req, res, (err: any) => {
        if (err) {
          const status = err.code === "LIMIT_FILE_SIZE" ? 413 : err.code === "ECONNABORTED" || err.message?.includes("aborted") ? 499 : 400;
          console.error(`[upload] Multer error on ${fieldName}: ${err.message}`);
          if (req.file) { try { fs.unlinkSync(req.file.path); } catch (_) {} }
          if (!res.headersSent) { return res.status(status).json({ error: `Upload failed: ${err.message}` }); }
          return;
        }
        next();
      });
    };
  }

  const ROW_MAP: Record<number, string> = {
    9: "close", 10: "open", 11: "low", 12: "high",
    21: "EPS FY1", 22: "EPS FY2", 23: "EBITDA FY1", 24: "EBITDA FY2",
    25: "FFO FY1", 26: "FFO FY2", 27: "AFFO FY1", 28: "AFFO FY2",
    29: "Sales FY1", 30: "Sales FY2",
    37: "EPS LTM", 38: "Sales LTM", 39: "EBITDA LTM", 40: "FFO LTM", 41: "AFFO LTM",
    42: "EPS FY0", 47: "FFO FY0", 48: "AFFO FY0",
    49: "Dividend", 50: "Enterprise Value", 51: "52wk High", 52: "52wk Low",
    66: "1Y Price Chg%", 67: "6M Price Chg%", 68: "3M Price Chg%", 69: "1M Price Chg%",
    70: "Short Interest%", 71: "Buy Ratings", 72: "Hold Ratings", 74: "Sell Ratings",
    76: "Bull%", 77: "Bear%",
    78: "FY1 EPS Growth", 79: "FY2 EPS Growth",
    86: "FY1 FFO Growth", 87: "FY2 FFO Growth", 88: "FY1 AFFO Growth", 89: "FY2 AFFO Growth",
    92: "% off 52wk High", 93: "% off 52wk Low",
    95: "P/E LTM", 96: "P/E FY2", 97: "P/S LTM", 98: "P/S FY2",
    101: "EV/EBITDA LTM", 102: "EV/EBITDA FY2",
    109: "P/FFO LTM", 110: "P/FFO FY2", 111: "P/AFFO LTM", 112: "P/AFFO FY2",
    113: "FFO Yield LTM", 114: "FFO Yield FY2", 115: "AFFO Yield LTM", 116: "AFFO Yield FY2",
    127: "Dividend Yield",
  };

  function serverParseDate(val: unknown): string | null {
    if (val == null) return null;
    if (val instanceof Date) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, "0");
      const d = String(val.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    const s = String(val).trim();
    if (!s) return null;
    if (typeof val === "number" && val > 30000 && val < 60000) {
      const jsDate = XLSX.SSF.parse_date_code(val);
      if (jsDate) {
        return `${jsDate.y}-${String(jsDate.m).padStart(2, "0")}-${String(jsDate.d).padStart(2, "0")}`;
      }
    }
    const m1 = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m1) return `${m1[3]}-${m1[1].padStart(2, "0")}-${m1[2].padStart(2, "0")}`;
    const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m2) return s;
    return null;
  }

  function serverRunLengthEncode(values: (number | null)[]): (number | string)[] {
    const encoded: (number | string)[] = [];
    let nullCount = 0;
    for (const v of values) {
      if (v === null || v === undefined) { nullCount++; }
      else {
        if (nullCount > 0) { encoded.push(`~${nullCount}`); nullCount = 0; }
        encoded.push(typeof v === "number" ? Math.round(v * 10000) / 10000 : v);
      }
    }
    if (nullCount > 0) encoded.push(`~${nullCount}`);
    return encoded;
  }

  function serverCleanNumeric(v: unknown): number | null {
    if (v == null || v === "" || v === " " || v === false) return null;
    const n = Number(v);
    return isNaN(n) ? null : n;
  }

  function serverParseExcel(filePath: string) {
    const buf = fs.readFileSync(filePath);
    const wb = XLSX.read(buf, { type: "buffer", cellDates: true, cellNF: false, cellText: false });
    const sheetNames = wb.SheetNames;
    const mktdataSheets = sheetNames.filter((s: string) => s.toLowerCase().includes("_mktdata"));
    const tickerlistSheetName = sheetNames.find(
      (s: string) => s.toLowerCase() === "tickerlist" || s.toLowerCase() === "ticker list"
    );

    let allDates: string[] = [];
    const tickersMap: Record<string, { ticker: string; dates: number; metrics: string[] }> = {};
    const tickerData: Record<string, Record<string, (number | string)[]>> = {};
    let tickerMeta: Record<string, any> = {};
    const events: Record<string, Record<string, string[]>> = {};

    // Parse mktdata sheets
    for (const sheetName of mktdataSheets) {
      const ticker = sheetName.replace(/-US_mktdata/i, "").replace(/_mktdata/i, "").trim();
      const ws = wb.Sheets[sheetName];
      if (!ws) continue;
      const aoa: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
      const dateRowIdx = 7;
      if (aoa.length <= dateRowIdx) continue;
      const dateRow = aoa[dateRowIdx];
      const dates: string[] = [];
      const dateCols: number[] = [];
      // Tolerate stray blank cells in the header date row instead of breaking on
      // the first one (which silently truncated the series, e.g. dropping the
      // newest week when a boundary column is blank). Stop only on a non-empty
      // non-date cell or a long empty tail (the real end of the used range).
      let blankRun = 0;
      const MAX_BLANK_RUN = 5;
      for (let c = 1; c < dateRow.length; c++) {
        const raw = dateRow[c];
        const d = serverParseDate(raw);
        if (d) { dates.push(d); dateCols.push(c); blankRun = 0; continue; }
        const isBlank = raw == null || String(raw).trim() === "";
        if (isBlank) {
          if (dates.length === 0) continue;
          if (++blankRun > MAX_BLANK_RUN) break;
          continue;
        }
        break;
      }
      if (dates.length === 0) continue;
      if (dates.length > allDates.length) allDates = dates;

      const data: Record<string, (number | string)[]> = {};
      const metrics: string[] = [];
      for (const [rowNumStr, metricName] of Object.entries(ROW_MAP)) {
        const rowIdx = parseInt(rowNumStr) - 1;
        if (rowIdx >= aoa.length) continue;
        const row = aoa[rowIdx];
        if (!row) continue;
        const values: (number | null)[] = dateCols.map((col) =>
          serverCleanNumeric(col < row.length ? row[col] : null)
        );
        if (values.some(v => v !== null)) {
          data[metricName] = serverRunLengthEncode(values);
          metrics.push(metricName);
        }
      }
      tickerData[ticker] = data;
      tickersMap[ticker] = { ticker, dates: dates.length, metrics };
    }

    // Parse Tickerlist
    if (tickerlistSheetName && wb.Sheets[tickerlistSheetName]) {
      const tlAoa: unknown[][] = XLSX.utils.sheet_to_json(
        wb.Sheets[tickerlistSheetName], { header: 1, raw: true, defval: null }
      );
      for (let r = 1; r < tlAoa.length; r++) {
        const row = tlAoa[r] as unknown[];
        if (!row || !row[0]) continue;
        const rawTicker = String(row[0]).replace("-US", "").trim();
        tickerMeta[rawTicker] = {
          ticker: rawTicker,
          name: String(row[1] || "").trim(),
          economy: String(row[2] || "").trim(),
          sector: String(row[3] || "").trim(),
          subsector: String(row[4] || "").trim(),
          industryGroup: String(row[5] || "").trim(),
          industry: String(row[6] || "").trim(),
          subindustry: String(row[7] || "Other").trim(),
        };
      }
    }

    // Parse event sheets
    for (const [name, key] of [["Ex dividend dates", "ex_dividend"], ["Earnings report dates", "earnings"]] as const) {
      const foundName = sheetNames.find((s: string) => s.toLowerCase() === name.toLowerCase());
      if (foundName && wb.Sheets[foundName]) {
        const evAoa: unknown[][] = XLSX.utils.sheet_to_json(
          wb.Sheets[foundName], { header: 1, raw: true, defval: null }
        );
        // A ticker's list is the LEADING block of date cells (same rule as
        // scripts/parse-workbook.py event_dates_from_cells): it ends after 10
        // non-date cells in a row, and only whole serials / date strings in
        // 1990..today+3y count. The 2026-11 FactSet workbook had spilled market
        // data ~4,000 columns right of every list — prices, period ends, a
        // daily date row — and reading the whole row made them "events".
        const now = new Date();
        const maxEvent = `${now.getFullYear() + 3}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        for (let r = 1; r < evAoa.length; r++) {
          const row = evAoa[r] as unknown[];
          if (!row || !row[0]) continue;
          const ticker = String(row[0]).replace("-US^", "").replace("-US", "").trim();
          const datesList = new Set<string>();
          let miss = 0;
          for (let c = 1; c < row.length; c++) {
            const v = row[c];
            const d = typeof v === "number" && !Number.isInteger(v) ? null : serverParseDate(v);
            if (d && d >= "1990-01-01" && d <= maxEvent) { datesList.add(d); miss = 0; }
            else if (++miss >= 10) break;
          }
          if (!events[ticker]) events[ticker] = {};
          events[ticker][key] = [...datesList].sort();
        }
      }
    }

    // Build tickers array
    const tickers = Object.values(tickersMap).map(t => {
      const meta = tickerMeta[t.ticker] || {
        ticker: t.ticker, name: t.ticker, economy: "", sector: "",
        subsector: "", industryGroup: "", industry: "Other", subindustry: "Other",
      };
      return { ...meta, dates: t.dates, metrics: t.metrics };
    }).sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));

    return { tickers, dates: allDates, events, tickerData };
  }

  // ── Async background job system for workbook uploads ──
  // Allows client to submit upload, get job ID immediately, and poll for progress.
  // The Python parse runs in the background — client can navigate freely.
  interface ParseJob {
    id: string;
    status: "uploading" | "parsing" | "writing" | "complete" | "error";
    progress: { current: number; total: number; ticker: string } | null;
    result: {
      tickers: number; dates: number; events: number; workbookName: string;
      failedSheets?: { ticker: string; sheet?: string; error?: string }[]; ratioReport?: RatioReport; compareOnly?: boolean;
      /** fundamentals sheets found in the same workbook and merged (server/fundamentals/routes.ts) */
      fundamentals?: { tickers: string[]; metrics: number; warnings: string[] }[] | { tickers: string[]; metrics: number; warnings: string[] } | null;
    } | null;
    /** For merge-preview jobs: preview data with conflicts */
    mergePreview?: {
      newTickers: string[];
      conflicts: string[];
      totalNew: number;
      totalExisting: number;
      tempPath: string;
      /** fundamentals sheets in the same workbook, parsed and stashed for apply */
      fundamentalsFound?: { tickers: string[]; metrics: number; warnings: string[] } | null;
    } | null;
    error: string | null;
    createdAt: number;
  }
  const parseJobs = new Map<string, ParseJob>();

  // The data mode an upload writes into (server/dataMode.ts): the one picked in
  // Data Management (form/body field or x-data-mode header), else the active one.
  // The parse runs with DATA_SOURCE=<mode>, so parse-workbook.py refuses the other
  // vendor's sheets; the server switches to that mode right before writing, so
  // only the active mode's folder is ever written.
  function uploadModeOf(req: any): DataMode {
    const v = req.body?.dataMode ?? req.query?.dataMode ?? req.get?.("x-data-mode");
    return isDataMode(v) ? v : getActiveMode();
  }

  // Parsed fundamentals: preview / apply / wipe / catalog / status (server/fundamentals/routes.ts)
  registerFundamentalsRoutes(app, {
    uploadSingle: safeUploadSingle,
    uploadBusy: () => [...parseJobs.values()].some((j) => j.status === "uploading" || j.status === "parsing" || j.status === "writing"),
    invalidate: () => { datesCache = null; scanCache.clear(); catalogCache = null; },
  });

  // Clean up old jobs (keep last 10 minutes)
  function cleanOldJobs() {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [id, job] of parseJobs) {
      if (job.createdAt < cutoff && (job.status === "complete" || job.status === "error")) {
        parseJobs.delete(id);
      }
    }
  }

  // ── Periodic temp-file cleanup ──
  // Remove orphaned workbook-* files and parse-* dirs older than 1 hour
  function cleanUploadsDir() {
    try {
      const cutoff = Date.now() - 60 * 60 * 1000; // 1 hour
      const entries = fs.readdirSync(uploadsDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(uploadsDir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.mtimeMs < cutoff) {
            if (entry.isDirectory() && (entry.name.startsWith("parse-") || entry.name.startsWith("temp-"))) {
              fs.rmSync(fullPath, { recursive: true, force: true });
              console.log(`[cleanup] Removed stale temp dir: ${entry.name}`);
            } else if (entry.isFile() && entry.name.startsWith("workbook-")) {
              fs.unlinkSync(fullPath);
              console.log(`[cleanup] Removed stale upload: ${entry.name}`);
            }
          }
        } catch { /* skip individual entry errors */ }
      }
    } catch { /* uploads dir may not exist yet */ }
  }
  // Run cleanup every 15 minutes
  setInterval(cleanUploadsDir, 15 * 60 * 1000);
  // Also run once at startup
  cleanUploadsDir();

  // ── Sequential batch upload: one file at a time to avoid browser OOM ──
  // Client creates a batch job, then uploads each file individually.
  // This keeps browser memory constant (only one file in memory at a time).

  // Step 1: Create a batch job (no files yet)
  app.post("/api/data/batch-job", express.json(), (req, res) => {
    cleanOldJobs();
    const { workbookNames, mergeMode, batchTotal } = req.body;
    if (!workbookNames || !Array.isArray(workbookNames) || workbookNames.length === 0) {
      return res.status(400).json({ error: "workbookNames required" });
    }

    const jobId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const job: ParseJob = {
      id: jobId,
      status: "uploading",
      progress: null,
      result: null,
      error: null,
      createdAt: Date.now(),
    };
    (job as any).batchTotal = batchTotal || workbookNames.length;
    (job as any).batchCurrent = 0;
    (job as any).batchWorkbooks = workbookNames;
    (job as any).batchResults = [] as { workbookName: string; tickers: number; status: string }[];
    // "replace" | "merge" (whole ticker files) | "update" (merge by date)
    (job as any).mergeMode = ["replace", "merge", "update"].includes(mergeMode) ? mergeMode : "merge";
    (job as any).ratioSource = toRatioSource(req.body.ratioSource);
    (job as any).dataMode = uploadModeOf(req);
    (job as any).filesReceived = 0;
    (job as any).filePaths = [] as { path: string; originalname: string; size: number }[];
    parseJobs.set(jobId, job);

    console.log(`[batch-job] Created ${jobId} for ${workbookNames.length} files, mode=${mergeMode}`);
    res.json({ ok: true, jobId, workbookNames, batchTotal: workbookNames.length });
  });

  // Step 2: Upload a single file to an existing batch job
  app.post("/api/data/batch-job/:id/file", safeUploadSingle("workbook"), (req, res) => {
    const job = parseJobs.get(req.params.id);
    if (!job) {
      if (req.file) { try { fs.unlinkSync(req.file.path); } catch (_) {} }
      return res.status(404).json({ error: "Batch job not found" });
    }
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }
    // Validate the file was fully received
    try {
      const stat = fs.statSync(req.file.path);
      if (stat.size === 0) {
        try { fs.unlinkSync(req.file.path); } catch (_) {}
        return res.status(400).json({ error: `File ${req.file.originalname} is empty` });
      }
    } catch (_) {
      return res.status(400).json({ error: `File ${req.file.originalname} failed to save` });
    }

    (job as any).filePaths.push({
      path: req.file.path,
      originalname: req.file.originalname,
      size: req.file.size,
    });
    (job as any).filesReceived++;
    console.log(`[batch-job ${req.params.id}] Received file ${(job as any).filesReceived}/${(job as any).batchTotal}: ${req.file.originalname} (${(req.file.size / 1024 / 1024).toFixed(1)} MB)`);

    const allReceived = (job as any).filesReceived >= (job as any).batchTotal;
    res.json({
      ok: true,
      filesReceived: (job as any).filesReceived,
      batchTotal: (job as any).batchTotal,
      allReceived,
    });

    // Auto-start processing when all files are received
    if (allReceived) {
      startBatchProcessing(job);
    }
  });

  // Step 3 (optional): Explicitly start processing (in case auto-start didn't trigger)
  app.post("/api/data/batch-job/:id/start", (req, res) => {
    const job = parseJobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ error: "Batch job not found" });
    }
    if (job.status === "parsing" || job.status === "complete") {
      return res.json({ ok: true, status: job.status });
    }
    startBatchProcessing(job);
    res.json({ ok: true, status: "parsing" });
  });

  function startBatchProcessing(job: ParseJob) {
    const files = (job as any).filePaths as { path: string; originalname: string; size: number }[];
    const mergeOrReplace = (job as any).mergeMode || "merge";
    const ratioSource: RatioSource = (job as any).ratioSource || "workbook";
    const scriptPath = path.join(process.cwd(), "scripts", "parse-workbook.py");
    const uploadMode: DataMode = (job as any).dataMode ?? getActiveMode();
    const dataDir = modeDataDir(uploadMode);
    const jobId = job.id;

    job.status = "parsing";
    console.log(`[batch-job ${jobId}] Starting processing of ${files.length} files...`);

    (async () => {
      try {
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        const tickerDir = path.join(dataDir, "tickers");
        if (!fs.existsSync(tickerDir)) fs.mkdirSync(tickerDir, { recursive: true });

        let isFirstFile = true;
        let totalTickersIngested = 0;
        let totalDates = 0;
        let totalEvents = 0;

        for (let fi = 0; fi < files.length; fi++) {
          const file = files[fi];
          (job as any).batchCurrent = fi + 1;
          job.progress = { current: fi + 1, total: files.length, ticker: file.originalname };

          if (!fs.existsSync(file.path)) {
            console.error(`[batch-job ${jobId}] File ${file.originalname} not found at ${file.path}, skipping`);
            (job as any).batchResults.push({ workbookName: file.originalname, tickers: 0, status: "error: file not found" });
            continue;
          }

          const effectiveMode = (isFirstFile && mergeOrReplace === "replace") ? "replace" : "merge";

          try {
            if (effectiveMode === "replace" && isFirstFile) {
              // Parse into a temp dir; swap it in under the data-write lock.
              const replaceDir = path.join(process.cwd(), "uploads", `parse-replace-${Date.now()}-${fi}`);
              fs.mkdirSync(replaceDir, { recursive: true });
              activeParseOutputDir = replaceDir;
              const result = await runPythonParser(scriptPath, file.path, replaceDir, ratioSource, uploadMode);
              (job as any).ratioReport = mergeRatioReports((job as any).ratioReport, result.ratioReport);

              const sources: any = {};
              const ts = new Date().toISOString();
              for (const t of result.tickers) {
                sources[t.ticker] = {
                  workbook: file.originalname,
                  uploadedAt: ts,
                  dates: t.dates,
                  metrics: t.metrics?.length || 0,
                  fileSize: file.size,
                };
              }
              assertReplaceIsUsable(replaceDir); // a refused Replace must not switch modes
              await setActiveMode(uploadMode);
              const releaseWrite = await beginDataWrite(`batch-job ${jobId} replace`);
              try {
                await swapInParsedDataset(replaceDir, dataDir);
                fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(sources, null, 2));
                await projectFundamentals(dataDir, sharedDataDir());
                datesCache = null;
              } finally {
                releaseWrite();
              }
              try { fs.rmSync(replaceDir, { recursive: true, force: true }); } catch (_) {}
              totalTickersIngested = result.tickers.length;
              totalDates = result.dates.length;
              totalEvents = Object.keys(result.events).length;
              (job as any).batchResults.push({ workbookName: file.originalname, tickers: result.tickers.length, status: "ok" });
            } else {
              const tempDir = path.join(process.cwd(), "uploads", `parse-batch-${Date.now()}-${fi}`);
              fs.mkdirSync(tempDir, { recursive: true });

              activeParseOutputDir = tempDir;
              const result = await runPythonParser(scriptPath, file.path, tempDir, ratioSource, uploadMode);
              (job as any).ratioReport = mergeRatioReports((job as any).ratioReport, result.ratioReport);

              // Read-modify-write of the live dataset: hold the data-write lock.
              await setActiveMode(uploadMode);
              const releaseWrite = await beginDataWrite(`batch-job ${jobId} merge`);
              try {
              let existingTickers: any[] = [];
              let existingDates: string[] = [];
              let existingEvents: any = {};
              let existingSources: any = {};
              try { existingTickers = readJSON(path.join(dataDir, "tickers.json")); } catch (_) {}
              try { existingDates = readJSON(path.join(dataDir, "dates.json")); } catch (_) {}
              try { existingEvents = readJSON(path.join(dataDir, "events.json")); } catch (_) {}
              try { existingSources = readJSON(path.join(dataDir, "sources.json")); } catch (_) {}

              const dateSet = new Set([...existingDates, ...result.dates]);
              const mergedDates = Array.from(dateSet).sort();

              // "update" = merge BY DATE: the workbook's dates overwrite, older
              // history is kept (daily short-window refreshes). "merge" replaces
              // each workbook ticker's whole file.
              const updateMode = mergeOrReplace === "update";
              const dateMerged = new Set<string>();
              const tempTickerDir = path.join(tempDir, "tickers");
              // Workbook-wide name frequency for the stray-duplicate check below.
              const nameFreq = new Map<string, number>();
              for (const t of [...existingTickers, ...result.tickers]) for (const m of t.metrics ?? []) nameFreq.set(m, (nameFreq.get(m) ?? 0) + 1);
              const strayDropped = new Map<string, Set<string>>();
              for (const t of result.tickers) {
                await yieldToLoop();
                const src = path.join(tempTickerDir, `${t.ticker}.json`);
                const dst = path.join(tickerDir, `${t.ticker}.json`);
                if (!fs.existsSync(src)) continue;
                if (updateMode && fs.existsSync(dst)) {
                  const merged = mergeTickerDataByDate(readJSON(dst), existingDates, readJSON(src), result.dates, mergedDates);
                  const dropped = dropStrayDuplicates(merged, nameFreq, existingTickers.length || result.tickers.length, mergedDates.length);
                  if (dropped.length) {
                    strayDropped.set(t.ticker, new Set(dropped));
                    console.log(`[upload] ${t.ticker}: dropped stray duplicate row(s) ${dropped.join(", ")}`);
                  }
                  fs.writeFileSync(dst, JSON.stringify(merged));
                  dateMerged.add(t.ticker);
                } else {
                  fs.copyFileSync(src, dst);
                }
              }

              const existingTickerSet = new Set(existingTickers.map((t: any) => t.ticker));
              for (const t of result.tickers) {
                if (!existingTickerSet.has(t.ticker)) {
                  existingTickers.push(t);
                } else {
                  const idx = existingTickers.findIndex((et: any) => et.ticker === t.ticker);
                  if (idx >= 0) existingTickers[idx] = mergeTickerMeta(existingTickers[idx], t, updateMode);
                }
              }
              for (const et of existingTickers) {
                const gone = strayDropped.get(et.ticker);
                if (gone && Array.isArray(et.metrics)) et.metrics = et.metrics.filter((m: string) => !gone.has(m));
              }
              existingTickers.sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));

              // Realign every per-ticker RLE array to the merged axis. A date
              // union can insert dates mid-array; without this, position-indexed
              // values for the freshly copied tickers (aligned to result.dates)
              // and the pre-existing ones (aligned to existingDates) shift out of
              // alignment — dropping the newest values (e.g. the latest week).
              const workbookTickerSet = new Set(result.tickers.map((t: any) => t.ticker));
              const realignedCount = await realignTickerFilesAsync(tickerDir, mergedDates, (ticker) => {
                if (dateMerged.has(ticker)) return null; // already written on the merged axis
                const from = workbookTickerSet.has(ticker) ? result.dates : existingDates;
                return from.length ? from : null;
              });
              console.log(`[batch-job ${jobId}] Realigned ${realignedCount} ticker files to merged axis (${mergedDates.length} dates)`);

              for (const [ticker, evts] of Object.entries(result.events) as [string, any][]) {
                if (!existingEvents[ticker]) existingEvents[ticker] = {};
                for (const [key, vals] of Object.entries(evts) as [string, any][]) {
                  existingEvents[ticker][key] = updateMode
                    ? Array.from(new Set([...(existingEvents[ticker][key] || []), ...vals])).sort()
                    : vals;
                }
              }

              fs.writeFileSync(path.join(dataDir, "tickers.json"), JSON.stringify(existingTickers, null, 2));
              fs.writeFileSync(path.join(dataDir, "dates.json"), JSON.stringify(mergedDates));
              fs.writeFileSync(path.join(dataDir, "events.json"), JSON.stringify(existingEvents, null, 2));

              const ts = new Date().toISOString();
              for (const t of result.tickers) {
                existingSources[t.ticker] = {
                  workbook: file.originalname,
                  uploadedAt: ts,
                  dates: t.dates,
                  metrics: t.metrics?.length || 0,
                  fileSize: file.size,
                };
              }
              fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(existingSources, null, 2));

              try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}

              totalTickersIngested = existingTickers.length;
              totalDates = mergedDates.length;
              totalEvents = Object.keys(existingEvents).length;
              (job as any).batchResults.push({ workbookName: file.originalname, tickers: result.tickers.length, status: "ok" });
              await projectFundamentals(dataDir, sharedDataDir());
              datesCache = null;
              } finally {
                releaseWrite();
              }
            }
          } catch (fileErr: any) {
            console.error(`[batch-job ${jobId}] Error parsing ${file.originalname}:`, fileErr);
            (job as any).batchResults.push({ workbookName: file.originalname, tickers: 0, status: `error: ${fileErr.message}` });
          } finally {
            // Fundamentals sheets riding in this workbook (after the market write; own lock)
            try {
              const last = (job as any).batchResults[(job as any).batchResults.length - 1];
              if (last?.workbookName === file.originalname && last.status === "ok") {
                const f = await ingestFundamentalsFromWorkbook(file.path, file.originalname, file.size);
                if (f) { last.fundamentals = f; ((job as any).fundamentals ??= []).push(f); }
              }
            } catch (e: any) {
              console.warn(`[batch-job ${jobId}] fundamentals pass failed for ${file.originalname}: ${e?.message ?? e}`);
            }
            try { fs.unlinkSync(file.path); } catch (_) {}
          }

          isFirstFile = false;
        }

        datesCache = null;
        job.status = "complete";
        job.result = {
          tickers: totalTickersIngested,
          dates: totalDates,
          events: totalEvents,
          workbookName: (job as any).batchWorkbooks.join(", "),
          ratioReport: (job as any).ratioReport,
          fundamentals: (job as any).fundamentals ?? null,
        };
      } catch (e: any) {
        console.error(`[batch-job ${jobId}] Error:`, e);
        job.status = "error";
        job.error = e.message;
        for (const file of files) {
          try { fs.unlinkSync(file.path); } catch (_) {}
        }
      }
    })();
  }

  // Submit a background parse+ingest job (single file)
  // Wrapped with multer error handling to gracefully handle aborted uploads.
  app.post("/api/data/server-parse-async", (req, res, next) => {
    const multerSingle = upload.single("workbook");
    multerSingle(req, res, (err: any) => {
      if (err) {
        const status = err.code === "LIMIT_FILE_SIZE" ? 413 : err.code === "ECONNABORTED" || err.message?.includes("aborted") ? 499 : 400;
        console.error(`[single-upload] Multer error: ${err.message}`);
        if (req.file) {
          try { fs.unlinkSync(req.file.path); } catch (_) {}
        }
        if (!res.headersSent) {
          return res.status(status).json({ error: `Upload failed: ${err.message}` });
        }
        return;
      }
      handleSingleUpload(req, res);
    });
  });

  function handleSingleUpload(req: any, res: any) {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }
    cleanOldJobs();

    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const uploadedPath = req.file.path;
    const mergeOrReplace = req.body?.mergeMode || "replace";
    const ratioSource = toRatioSource(req.body?.ratioSource);
    const workbookName = req.file.originalname;
    const fileSize = req.file.size;
    const scriptPath = path.join(process.cwd(), "scripts", "parse-workbook.py");
    const uploadMode = uploadModeOf(req);
    const dataDir = modeDataDir(uploadMode);

    const job: ParseJob = {
      id: jobId,
      status: "parsing",
      progress: null,
      result: null,
      error: null,
      createdAt: Date.now(),
    };
    parseJobs.set(jobId, job);

    // Return job ID immediately — client can poll /api/data/job/:id
    res.json({ ok: true, jobId, workbookName });

    // Run the parse+ingest in the background
    (async () => {
      try {
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        const tickerDir = path.join(dataDir, "tickers");
        if (!fs.existsSync(tickerDir)) fs.mkdirSync(tickerDir, { recursive: true });

        if (mergeOrReplace === "compare") {
          // Dry run: parse with computed ratios and report how they agree with
          // the workbook's own ratio columns and with the live data. Nothing
          // is written to data/.
          const tempDir = path.join(process.cwd(), "uploads", `parse-compare-${Date.now()}`);
          fs.mkdirSync(tempDir, { recursive: true });
          activeParseOutputDir = tempDir;
          try {
            const result = await runPythonParser(scriptPath, uploadedPath, tempDir, "computed", uploadMode);
            job.status = "writing";
            const report: RatioReport = result.ratioReport ?? { mode: "computed", tickers: {}, compare: {} };
            report.vsLive = await compareRatiosWithLive(tempDir, result.dates, dataDir);
            job.status = "complete";
            job.result = {
              failedSheets: result.failedSheets ?? [],
              ratioReport: report,
              compareOnly: true,
              tickers: result.tickers.length,
              dates: result.dates.length,
              events: 0,
              workbookName,
            };
          } finally {
            try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
          }
        } else if (mergeOrReplace === "replace") {
          // Parse into a temp dir; swap it in under the data-write lock (the
          // current data stays served — and intact if the parse fails).
          const replaceDir = path.join(process.cwd(), "uploads", `parse-replace-${Date.now()}`);
          fs.mkdirSync(replaceDir, { recursive: true });
          activeParseOutputDir = replaceDir;
          const result = await runPythonParser(scriptPath, uploadedPath, replaceDir, ratioSource, uploadMode);

          job.status = "writing";

          // Write sources.json
          const sources: any = {};
          const ts = new Date().toISOString();
          for (const t of result.tickers) {
            sources[t.ticker] = {
              workbook: workbookName,
              uploadedAt: ts,
              dates: t.dates,
              metrics: t.metrics?.length || 0,
              fileSize,
            };
          }
          assertReplaceIsUsable(replaceDir); // a refused Replace must not switch modes
          await setActiveMode(uploadMode);
          const releaseWrite = await beginDataWrite(`async-job ${jobId} replace`);
          try {
            await swapInParsedDataset(replaceDir, dataDir);
            fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(sources, null, 2));
            await projectFundamentals(dataDir, sharedDataDir());
            datesCache = null;
          } finally {
            releaseWrite();
          }
          try { fs.rmSync(replaceDir, { recursive: true, force: true }); } catch (_) {}

          // Fundamentals sheets riding in the same workbook (server/fundamentals/routes.ts)
          const fundamentals = await ingestFundamentalsFromWorkbook(uploadedPath, workbookName, fileSize);
          job.status = "complete";
          job.result = {
            failedSheets: result.failedSheets ?? [],
            ratioReport: result.ratioReport,
            tickers: result.tickers.length,
            dates: result.dates.length,
            events: Object.keys(result.events).length,
            workbookName,
            fundamentals,
          };
        } else if (mergeOrReplace === "merge-preview") {
          // Merge preview mode — parse to temp, return preview data with conflicts
          // Does NOT apply the merge — the client will call /api/data/server-merge-apply later
          const tempDir = path.join(process.cwd(), "uploads", `parse-${Date.now()}`);
          fs.mkdirSync(tempDir, { recursive: true });

          activeParseOutputDir = tempDir;
          const result = await runPythonParser(scriptPath, uploadedPath, tempDir, ratioSource, uploadMode);

          job.status = "writing";

          // Fundamentals sheets riding in the same workbook: parsed now (the
          // upload file is gone by apply time) and merged by server-merge-apply.
          const fundamentalsFound = await parseFundamentalsSheets(uploadedPath, path.join(tempDir, "fundamentals-parsed"));

          // Determine conflicts with existing tickers
          let existingTickers: any[] = [];
          try { existingTickers = readJSON(path.join(dataDir, "tickers.json")); } catch (_) {}
          const existingTickerSet = new Set(existingTickers.map((t: any) => t.ticker));

          const newTickers = result.tickers.filter((t: any) => !existingTickerSet.has(t.ticker)).map((t: any) => t.ticker);
          const conflicts = result.tickers.filter((t: any) => existingTickerSet.has(t.ticker)).map((t: any) => t.ticker);

          job.mergePreview = {
            newTickers,
            conflicts,
            totalNew: newTickers.length,
            totalExisting: existingTickers.length,
            tempPath: tempDir,
            fundamentalsFound: fundamentalsFound ? { tickers: fundamentalsFound.tickers, metrics: fundamentalsFound.metrics, warnings: fundamentalsFound.warnings } : null,
          };

          job.status = "complete";
          job.result = {
            failedSheets: result.failedSheets ?? [],
            ratioReport: result.ratioReport,
            tickers: result.tickers.length,
            dates: result.dates.length,
            events: Object.keys(result.events).length,
            workbookName,
          };
        } else {
          // Merge mode — parse to temp, then selectively copy
          const tempDir = path.join(process.cwd(), "uploads", `parse-${Date.now()}`);
          fs.mkdirSync(tempDir, { recursive: true });

          activeParseOutputDir = tempDir;
          const result = await runPythonParser(scriptPath, uploadedPath, tempDir, ratioSource, uploadMode);

          job.status = "writing";

          // Read-modify-write of the live dataset: hold the data-write lock.
          await setActiveMode(uploadMode);
          const releaseWrite = await beginDataWrite(`async-job ${jobId} merge`);
          try {
          // Copy all ticker files from temp to data/tickers/ (merge = add all new).
          // These files are aligned to the incoming workbook's axis (result.dates).
          const tempTickerDir = path.join(tempDir, "tickers");
          const workbookTickerSet = new Set<string>();
          for (const t of result.tickers) {
            await yieldToLoop();
            const src = path.join(tempTickerDir, `${t.ticker}.json`);
            const dst = path.join(tickerDir, `${t.ticker}.json`);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, dst);
              workbookTickerSet.add(t.ticker);
            }
          }

          // Merge metadata
          let existingTickers: any[] = [];
          let existingDates: string[] = [];
          let existingEvents: any = {};
          let existingSources: any = {};
          try { existingTickers = readJSON(path.join(dataDir, "tickers.json")); } catch (_) {}
          try { existingDates = readJSON(path.join(dataDir, "dates.json")); } catch (_) {}
          try { existingEvents = readJSON(path.join(dataDir, "events.json")); } catch (_) {}
          try { existingSources = readJSON(path.join(dataDir, "sources.json")); } catch (_) {}

          const existingTickerSet = new Set(existingTickers.map((t: any) => t.ticker));
          for (const t of result.tickers) {
            if (!existingTickerSet.has(t.ticker)) {
              existingTickers.push(t);
            } else {
              const idx = existingTickers.findIndex((et: any) => et.ticker === t.ticker);
              if (idx >= 0) existingTickers[idx] = mergeTickerMeta(existingTickers[idx], t, false);
            }
          }
          existingTickers.sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));

          const dateSet = new Set([...existingDates, ...result.dates]);
          const mergedDates = Array.from(dateSet).sort();

          // Realign every per-ticker RLE array to the merged axis. A date union can
          // insert dates mid-array; without this, position-indexed values for both
          // the pre-existing tickers (aligned to existingDates) and the freshly
          // copied ones (aligned to result.dates) would shift out of alignment.
          const realigned = await realignTickerFilesAsync(tickerDir, mergedDates, (ticker) => {
            const from = workbookTickerSet.has(ticker) ? result.dates : existingDates;
            return from.length ? from : null;
          });
          console.log(`[async-job ${jobId}] Realigned ${realigned} ticker files to merged axis (${mergedDates.length} dates)`);

          for (const [ticker, evts] of Object.entries(result.events) as [string, any][]) {
            if (!existingEvents[ticker]) existingEvents[ticker] = {};
            for (const [key, vals] of Object.entries(evts) as [string, any][]) {
              existingEvents[ticker][key] = vals;
            }
          }

          fs.writeFileSync(path.join(dataDir, "tickers.json"), JSON.stringify(existingTickers, null, 2));
          fs.writeFileSync(path.join(dataDir, "dates.json"), JSON.stringify(mergedDates));
          fs.writeFileSync(path.join(dataDir, "events.json"), JSON.stringify(existingEvents, null, 2));

          const ts = new Date().toISOString();
          for (const t of result.tickers) {
            existingSources[t.ticker] = {
              workbook: workbookName,
              uploadedAt: ts,
              dates: t.dates,
              metrics: t.metrics?.length || 0,
              fileSize,
            };
          }
          fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(existingSources, null, 2));

          try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}

          await projectFundamentals(dataDir, sharedDataDir());
          datesCache = null;
          job.result = {
            failedSheets: result.failedSheets ?? [],
            ratioReport: result.ratioReport,
            tickers: existingTickers.length,
            dates: mergedDates.length,
            events: Object.keys(existingEvents).length,
            workbookName,
          };
          } finally {
            releaseWrite();
          }
          // Fundamentals sheets riding in the same workbook — after the market
          // write released its lock (the ingest takes its own).
          const fundamentals = await ingestFundamentalsFromWorkbook(uploadedPath, workbookName, fileSize);
          if (fundamentals) job.result = { ...job.result, fundamentals };
          job.status = "complete";
        }
      } catch (e: any) {
        console.error(`[async-job ${jobId}] Error:`, e);
        job.status = "error";
        job.error = e.message;
      } finally {
        try { fs.unlinkSync(uploadedPath); } catch (_) {}
      }
    })();
  }

  // Poll job status
  app.get("/api/data/job/:id", (req, res) => {
    const job = parseJobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    // Read live progress from Python's .progress.json if still parsing
    let progress = job.progress;
    if (job.status === "parsing" && activeParseOutputDir) {
      const progressFile = path.join(activeParseOutputDir, ".progress.json");
      try {
        if (fs.existsSync(progressFile)) {
          progress = readJSON(progressFile);
        }
      } catch (_) {}
    }

    res.json({
      id: job.id,
      status: job.status,
      progress,
      result: job.result,
      error: job.error,
      mergePreview: job.mergePreview || null,
      // Batch fields (only present for batch jobs)
      batchTotal: (job as any).batchTotal || null,
      batchCurrent: (job as any).batchCurrent || null,
      batchWorkbooks: (job as any).batchWorkbooks || null,
      batchResults: (job as any).batchResults || null,
    });
  });

  // Server-side parse endpoint for large files
  // OPTIMIZED: Python writes ticker files directly to disk (no massive JSON blob via stdout).
  // Uses exec (async) instead of execSync to avoid blocking the server.
  // Modes: "ingest" (parse+write to data/), "preview" (parse to temp dir), "parse" (legacy)
  app.post("/api/data/server-parse", safeUploadSingle("workbook"), async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }
    const uploadedPath = req.file.path;
    const ingestMode = req.body?.mode || "parse"; // "parse", "preview", or "ingest"
    const mergeOrReplace = req.body?.mergeMode || "replace"; // "merge" or "replace"
    const ratioSource = toRatioSource(req.body?.ratioSource);
    const resolutions = req.body?.resolutions ? JSON.parse(req.body.resolutions) : {};
    const workbookName = req.file.originalname;
    const fileSize = req.file.size;

    try {
      const sizeMB = (fileSize / 1024 / 1024).toFixed(1);
      console.log(`[server-parse] Parsing ${workbookName} (${sizeMB} MB) mode=${ingestMode}...`);
      const scriptPath = path.join(process.cwd(), "scripts", "parse-workbook.py");
      const uploadMode = uploadModeOf(req);
      const dataDir = modeDataDir(uploadMode);

      if (ingestMode === "ingest") {
        // ── INGEST MODE: Python writes ticker files directly to data/ ──
        // For replace: wipe existing ticker files first, then Python writes new ones
        // For merge: Python writes to temp dir, then we cherry-pick
        
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        const tickerDir = path.join(dataDir, "tickers");
        if (!fs.existsSync(tickerDir)) fs.mkdirSync(tickerDir, { recursive: true });

        if (mergeOrReplace === "replace") {
          // Parse into a temp dir; swap it in under the data-write lock (the
          // current data stays served — and intact if the parse fails).
          const replaceDir = path.join(process.cwd(), "uploads", `parse-replace-${Date.now()}`);
          fs.mkdirSync(replaceDir, { recursive: true });
          const result = await runPythonParser(scriptPath, uploadedPath, replaceDir, ratioSource, uploadMode);
          
          // Write sources.json
          const sources: any = {};
          const ts = new Date().toISOString();
          for (const t of result.tickers) {
            sources[t.ticker] = {
              workbook: workbookName,
              uploadedAt: ts,
              dates: t.dates,
              metrics: t.metrics?.length || 0,
              fileSize,
            };
          }
          assertReplaceIsUsable(replaceDir); // a refused Replace must not switch modes
          await setActiveMode(uploadMode);
          const releaseWrite = await beginDataWrite("server-parse replace");
          try {
            await swapInParsedDataset(replaceDir, dataDir);
            fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(sources, null, 2));
            await projectFundamentals(dataDir, sharedDataDir());
            datesCache = null;
          } finally {
            releaseWrite();
          }
          try { fs.rmSync(replaceDir, { recursive: true, force: true }); } catch (_) {}
          res.json({
            ok: true,
            tickers: result.tickers.length,
            dates: result.dates.length,
            events: Object.keys(result.events).length,
            workbookName,
          });
        } else {
          // Merge mode: parse to temp dir, then selectively copy
          const tempDir = path.join(process.cwd(), "uploads", `parse-${Date.now()}`);
          fs.mkdirSync(tempDir, { recursive: true });
          
          const result = await runPythonParser(scriptPath, uploadedPath, tempDir, ratioSource, uploadMode);
          
          // Apply conflict resolutions
          let tickersToWrite = result.tickers;
          if (Object.keys(resolutions).length > 0) {
            const keepSet = new Set(
              Object.entries(resolutions)
                .filter(([_, v]) => v === "keep")
                .map(([k]) => k)
            );
            tickersToWrite = result.tickers.filter((t: any) => !keepSet.has(t.ticker));
          }
          
          // Read-modify-write of the live dataset: hold the data-write lock.
          await setActiveMode(uploadMode);
          const releaseWrite = await beginDataWrite("server-parse merge");
          try {
          // Copy selected ticker files from temp to data/tickers/
          const tempTickerDir = path.join(tempDir, "tickers");
          for (const t of tickersToWrite) {
            await yieldToLoop();
            const src = path.join(tempTickerDir, `${t.ticker}.json`);
            const dst = path.join(tickerDir, `${t.ticker}.json`);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, dst);
            }
          }
          
          // Merge metadata files
          let existingTickers: any[] = [];
          let existingDates: string[] = [];
          let existingEvents: any = {};
          let existingSources: any = {};
          try { existingTickers = readJSON(path.join(dataDir, "tickers.json")); } catch (_) {}
          try { existingDates = readJSON(path.join(dataDir, "dates.json")); } catch (_) {}
          try { existingEvents = readJSON(path.join(dataDir, "events.json")); } catch (_) {}
          try { existingSources = readJSON(path.join(dataDir, "sources.json")); } catch (_) {}
          
          const existingTickerSet = new Set(existingTickers.map((t: any) => t.ticker));
          for (const t of tickersToWrite) {
            if (!existingTickerSet.has(t.ticker)) {
              existingTickers.push(t);
            } else {
              const idx = existingTickers.findIndex((et: any) => et.ticker === t.ticker);
              if (idx >= 0) existingTickers[idx] = mergeTickerMeta(existingTickers[idx], t, false);
            }
          }
          existingTickers.sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));
          
          const dateSet = new Set([...existingDates, ...result.dates]);
          const mergedDates = Array.from(dateSet).sort();
          
          for (const [ticker, evts] of Object.entries(result.events) as [string, any][]) {
            if (!existingEvents[ticker]) existingEvents[ticker] = {};
            for (const [key, vals] of Object.entries(evts) as [string, any][]) {
              existingEvents[ticker][key] = vals;
            }
          }
          
          fs.writeFileSync(path.join(dataDir, "tickers.json"), JSON.stringify(existingTickers, null, 2));
          fs.writeFileSync(path.join(dataDir, "dates.json"), JSON.stringify(mergedDates));
          fs.writeFileSync(path.join(dataDir, "events.json"), JSON.stringify(existingEvents, null, 2));
          
          const ts = new Date().toISOString();
          for (const t of tickersToWrite) {
            existingSources[t.ticker] = {
              workbook: workbookName,
              uploadedAt: ts,
              dates: t.dates,
              metrics: t.metrics?.length || 0,
              fileSize,
            };
          }
          fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(existingSources, null, 2));
          
          // Cleanup temp dir
          try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
          
          await projectFundamentals(dataDir, sharedDataDir());
          datesCache = null;
          res.json({
            ok: true,
            tickers: existingTickers.length,
            dates: mergedDates.length,
            events: Object.keys(existingEvents).length,
            added: tickersToWrite.filter((t: any) => !existingTickerSet.has(t.ticker)).length,
            overwritten: tickersToWrite.filter((t: any) => existingTickerSet.has(t.ticker)).length,
            workbookName,
          });
          } finally {
            releaseWrite();
          }
        }
      } else if (ingestMode === "preview") {
        // ── PREVIEW MODE: parse to temp dir, return metadata for conflict detection ──
        const tempDir = path.join(process.cwd(), "uploads", `parse-${Date.now()}`);
        fs.mkdirSync(tempDir, { recursive: true });
        
        const result = await runPythonParser(scriptPath, uploadedPath, tempDir, ratioSource, uploadMode);
        
        let existingTickers: string[] = [];
        try {
          const existing = readJSON(path.join(dataDir, "tickers.json"));
          existingTickers = existing.map((t: any) => t.ticker);
        } catch (_) {}
        
        const existingSet = new Set(existingTickers);
        const newTickers = result.tickers.filter((t: any) => !existingSet.has(t.ticker)).map((t: any) => t.ticker);
        const conflicts = result.tickers.filter((t: any) => existingSet.has(t.ticker)).map((t: any) => t.ticker);
        
        res.json({
          ok: true,
          newTickers,
          conflicts,
          totalNew: newTickers.length,
          totalExisting: existingTickers.length,
          totalParsed: result.tickers.length,
          workbookName,
          tempPath: tempDir, // Client passes this back for merge-apply
        });
        return; // Don't delete temp dir — needed for merge-apply
      } else {
        // ── PARSE-ONLY MODE (legacy): parse to temp, read back, return full data ──
        const tempDir = path.join(process.cwd(), "uploads", `parse-${Date.now()}`);
        fs.mkdirSync(tempDir, { recursive: true });
        
        const result = await runPythonParser(scriptPath, uploadedPath, tempDir, ratioSource, uploadMode);
        
        // Read ticker data back from temp dir (for legacy compatibility)
        const tickerData: Record<string, any> = {};
        const tempTickerDir = path.join(tempDir, "tickers");
        if (fs.existsSync(tempTickerDir)) {
          for (const f of fs.readdirSync(tempTickerDir)) {
            const ticker = f.replace(".json", "");
            tickerData[ticker] = readJSON(path.join(tempTickerDir, f));
          }
        }
        
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
        
        res.json({
          ok: true,
          tickers: result.tickers,
          dates: result.dates,
          events: result.events,
          tickerData,
          workbookName,
        });
      }
    } catch (e: any) {
      console.error("[server-parse] Error:", e);
      res.status(500).json({ error: "Failed to parse workbook", details: e.message });
    } finally {
      try { fs.unlinkSync(uploadedPath); } catch (_) {}
    }
  });

  // Track active parse output dir for progress polling
  let activeParseOutputDir: string | null = null;

  // Progress polling endpoint for real-time parse status
  app.get("/api/data/parse-progress", (_req, res) => {
    if (!activeParseOutputDir) {
      return res.json({ active: false });
    }
    const progressFile = path.join(activeParseOutputDir, ".progress.json");
    try {
      if (fs.existsSync(progressFile)) {
        const progress = readJSON(progressFile);
        res.json({ active: true, ...progress });
      } else {
        res.json({ active: true, phase: "starting", current: 0, total: 0 });
      }
    } catch (_) {
      res.json({ active: true, phase: "starting", current: 0, total: 0 });
    }
  });

  // Helper: run Python parser asynchronously (non-blocking)
  function runPythonParser(
    scriptPath: string,
    filePath: string,
    outputDir: string,
    ratioSource: RatioSource = "workbook",
    // Which vendor's sheets this upload may contain (parse-workbook.py refuses the other's).
    dataMode: DataMode = getActiveMode(),
  ): Promise<{ tickers: any[]; dates: string[]; events: any; failedSheets?: { ticker: string; sheet?: string; error?: string }[]; ratioReport?: RatioReport }> {
    activeParseOutputDir = outputDir;
    return new Promise((resolve, reject) => {
      const proc = spawn("python3", [scriptPath, filePath, outputDir], {
        stdio: ["ignore", "pipe", "pipe"],
        // Bloomberg valuation ratios: the sheet's columns or computed (parse_bloomberg.py)
        env: { ...process.env, BBG_RATIO_SOURCE: ratioSource, DATA_SOURCE: dataMode },
      });

      let stdout = "";
      let stderr = "";
      let killed = false;

      // 45-minute timeout for very large workbooks (280MB+ .xlsm)
      const timer = setTimeout(() => {
        killed = true;
        proc.kill("SIGKILL");
      }, 45 * 60 * 1000);

      proc.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      proc.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        stderr += text;
        // Log last line of stderr for real-time progress visibility
        const lines = text.trim().split("\n");
        const last = lines[lines.length - 1];
        if (last) console.log(`[python] ${last}`);
      });

      proc.on("close", (code) => {
        clearTimeout(timer);
        activeParseOutputDir = null;

        if (killed) {
          return reject(new Error(`Python parser timed out after 45 minutes.\nLast output:\n${stderr.trim().split("\n").slice(-5).join("\n")}`));
        }
        if (code !== 0) {
          // The parser prints {"error": "..."} on stdout for a refusal it raised
          // itself (e.g. a FactSet workbook uploaded into Bloomberg mode): show that.
          try {
            const msg = JSON.parse(stdout.trim().split("\n").pop() || "")?.error;
            if (typeof msg === "string" && msg) return reject(new Error(msg));
          } catch { /* not JSON — fall back to stderr */ }
          return reject(new Error(`Python parser failed (exit ${code}):\n${stderr.trim().split("\n").slice(-5).join("\n")}`));
        }
        try {
          const result = JSON.parse(stdout);
          if (result.error) {
            return reject(new Error(result.error));
          }
          console.log(`[server-parse] Parsed: ${result.tickers.length} tickers, ${result.dates.length} dates`);
          resolve(result);
        } catch (parseErr: any) {
          reject(new Error(`Failed to parse Python output: ${parseErr.message}`));
        }
      });

      proc.on("error", (err) => {
        clearTimeout(timer);
        activeParseOutputDir = null;
        reject(new Error(`Failed to start Python parser: ${err.message}`));
      });
    });
  }

  // Server-side merge apply: load previously-parsed data from temp DIRECTORY and ingest
  // tempPath is now a directory (not a JSON file) with tickers/, tickers.json, dates.json, events.json
  app.post("/api/data/server-merge-apply", async (req, res) => {
    let releaseWrite: (() => void) | null = null;
    try {
      const { tempPath, mergeMode, resolutions: resJson, workbookName, fileSize } = req.body;
      if (!tempPath || !fs.existsSync(tempPath)) {
        return res.status(400).json({ error: "Invalid or expired temp data. Please re-upload." });
      }

      // Security: ensure tempPath is within uploads dir
      const resolved = path.resolve(tempPath);
      const allowedDir = path.resolve(path.join(process.cwd(), "uploads"));
      if (!resolved.startsWith(allowedDir)) {
        return res.status(400).json({ error: "Invalid temp path" });
      }

      console.log(`[server-merge-apply] Loading parsed data from ${tempPath}...`);
      
      // Read metadata from the temp directory
      const parsedTickers: any[] = readJSON(path.join(tempPath, "tickers.json"));
      const parsedDates: string[] = readJSON(path.join(tempPath, "dates.json"));
      const parsedEvents: any = readJSON(path.join(tempPath, "events.json"));
      const tempTickerDir = path.join(tempPath, "tickers");
      
      const resolutionsMap: Record<string, string> = resJson ? JSON.parse(resJson) : {};

      const uploadMode = uploadModeOf(req);
      const dataDir = modeDataDir(uploadMode);
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

      // Filter tickers based on resolutions
      const keepSet = new Set(
        Object.entries(resolutionsMap)
          .filter(([_, v]) => v === "keep")
          .map(([k]) => k)
      );

      let tickersToWrite = parsedTickers.filter((t: any) => !keepSet.has(t.ticker));

      // Copy ticker data files from temp to data/tickers/. "keep" preserves the
      // EXISTING price series — but only when one actually exists on disk. When
      // the existing entry is metadata-only (no per-ticker price file, e.g. a
      // seed/Tickerlist row), there is nothing to keep, so write the freshly
      // parsed file rather than leave the chart permanently blank.
      const tickerDir = path.join(dataDir, "tickers");
      if (!fs.existsSync(tickerDir)) fs.mkdirSync(tickerDir, { recursive: true });
      // Read-modify-write of the live dataset: hold the data-write lock.
      await setActiveMode(uploadMode);
      releaseWrite = await beginDataWrite("server-merge-apply");
      // Tickers whose on-disk file now comes from the incoming workbook (aligned
      // to parsedDates). "keep" tickers retain their existing file (existingDates).
      const workbookTickerSet = new Set<string>();
      for (const t of parsedTickers) {
        await yieldToLoop();
        const dst = path.join(tickerDir, `${t.ticker}.json`);
        if (keepSet.has(t.ticker) && fs.existsSync(dst)) continue;
        const src = path.join(tempTickerDir, `${t.ticker}.json`);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dst);
          workbookTickerSet.add(t.ticker);
        }
      }

      // Merge with existing
      let existingTickers: any[] = [];
      let existingDates: string[] = [];
      let existingEvents: any = {};
      let existingSources: any = {};
      try { existingTickers = readJSON(path.join(dataDir, "tickers.json")); } catch (_) {}
      try { existingDates = readJSON(path.join(dataDir, "dates.json")); } catch (_) {}
      try { existingEvents = readJSON(path.join(dataDir, "events.json")); } catch (_) {}
      try { existingSources = readJSON(path.join(dataDir, "sources.json")); } catch (_) {}

      const existingTickerSet = new Set(existingTickers.map((t: any) => t.ticker));
      let added = 0, overwritten = 0;
      for (const t of tickersToWrite) {
        if (!existingTickerSet.has(t.ticker)) {
          existingTickers.push(t);
          added++;
        } else {
          const idx = existingTickers.findIndex((et: any) => et.ticker === t.ticker);
          if (idx >= 0) existingTickers[idx] = mergeTickerMeta(existingTickers[idx], t, false);
          overwritten++;
        }
      }
      existingTickers.sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));

      const dateSet = new Set([...existingDates, ...parsedDates]);
      const mergedDates = Array.from(dateSet).sort();

      // Realign every per-ticker RLE array to the merged axis. A date union can
      // insert dates mid-array; without this, position-indexed values for both
      // the untouched/"keep" tickers (aligned to existingDates) and the freshly
      // written ones (aligned to parsedDates) would shift out of alignment.
      const realignedCount = await realignTickerFilesAsync(tickerDir, mergedDates, (ticker) => {
        const from = workbookTickerSet.has(ticker) ? parsedDates : existingDates;
        return from.length ? from : null;
      });
      console.log(`[server-merge-apply] Realigned ${realignedCount} ticker files to merged axis (${mergedDates.length} dates)`);

      for (const [ticker, evts] of Object.entries(parsedEvents) as [string, any][]) {
        if (!existingEvents[ticker]) existingEvents[ticker] = {};
        for (const [key, vals] of Object.entries(evts) as [string, any][]) {
          existingEvents[ticker][key] = vals;
        }
      }

      fs.writeFileSync(path.join(dataDir, "tickers.json"), JSON.stringify(existingTickers, null, 2));
      fs.writeFileSync(path.join(dataDir, "dates.json"), JSON.stringify(mergedDates));
      fs.writeFileSync(path.join(dataDir, "events.json"), JSON.stringify(existingEvents, null, 2));

      const ts = new Date().toISOString();
      for (const t of tickersToWrite) {
        existingSources[t.ticker] = {
          workbook: workbookName || "unknown",
          uploadedAt: ts,
          dates: t.dates,
          metrics: t.metrics?.length || 0,
          fileSize: fileSize || 0,
        };
      }
      fs.writeFileSync(path.join(dataDir, "sources.json"), JSON.stringify(existingSources, null, 2));

      await projectFundamentals(dataDir, sharedDataDir());
      datesCache = null;
      releaseWrite();

      // Fundamentals sheets the merge-preview found in the same workbook (own lock).
      const fundamentals = await applyFundamentalsDirIfAny(path.join(tempPath, "fundamentals-parsed"), workbookName || "unknown", fileSize || 0);

      // Cleanup temp directory
      try { fs.rmSync(tempPath, { recursive: true, force: true }); } catch (_) {}

      const kept = Object.values(resolutionsMap).filter(v => v === "keep").length;
      res.json({
        ok: true,
        tickers: existingTickers.length,
        dates: mergedDates.length,
        events: Object.keys(existingEvents).length,
        added,
        overwritten,
        kept,
        workbookName,
        fundamentals,
      });
    } catch (e: any) {
      console.error("[server-merge-apply] Error:", e);
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // ── Client-side parsed data upload (no file upload needed) ──
  // Uses a chunked protocol to avoid proxy size limits:
  //   1. POST /api/data/ingest/start  — begin session, optionally wipe existing
  //   2. POST /api/data/ingest/chunk  — send a batch of tickers (call multiple times)
  //   3. POST /api/data/ingest/finish — finalize: write tickers.json, dates.json, events.json, sources.json

  // In-memory ingest session
  let ingestSession: {
    mode: "replace" | "merge";
    workbookName: string;
    tickers: any[];
    dates: string[];
    events: Record<string, Record<string, string[]>>;
    tickerCount: number;
    /** Chunks are staged here; the live dataset is only touched by /finish. */
    stagingDir: string;
    /** Data mode the finished upload is written into. */
    dataMode: DataMode;
  } | null = null;

  app.post("/api/data/ingest/start", (req, res) => {
    try {
      const { mode, workbookName, dates, events } = req.body as {
        mode: "replace" | "merge";
        workbookName: string;
        dates: string[];
        events: Record<string, Record<string, string[]>>;
      };

      // Chunks go to a staging dir; /finish swaps them in under the data-write
      // lock. (They used to land in data/tickers directly — and replace wiped it
      // here — so readers saw a half-built dataset for the whole upload, and an
      // abandoned upload left it that way.)
      if (ingestSession?.stagingDir) { try { fs.rmSync(ingestSession.stagingDir, { recursive: true, force: true }); } catch (_) {} }
      const stagingDir = path.join(process.cwd(), "uploads", `ingest-${Date.now()}`);
      fs.mkdirSync(path.join(stagingDir, "tickers"), { recursive: true });

      ingestSession = {
        mode: mode || "replace",
        workbookName: workbookName || "unknown",
        tickers: [],
        dates: dates || [],
        events: events || {},
        tickerCount: 0,
        stagingDir,
        dataMode: uploadModeOf(req),
      };

      console.log(`[ingest] Started ${mode} session for ${workbookName}`);
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[ingest/start] Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/data/ingest/chunk", (req, res) => {
    try {
      if (!ingestSession) {
        return res.status(400).json({ error: "No active ingest session. Call /api/data/ingest/start first." });
      }

      const { tickers, tickerData } = req.body as {
        tickers: any[];
        tickerData: Record<string, Record<string, (number | string)[]>>;
      };

      if (!tickers || !tickerData) {
        return res.status(400).json({ error: "Missing tickers or tickerData" });
      }

      const tickersDir = path.join(ingestSession.stagingDir, "tickers");

      // Write per-ticker JSON files (staged)
      for (const [ticker, data] of Object.entries(tickerData)) {
        const tickerFile = path.join(tickersDir, `${ticker}.json`);
        fs.writeFileSync(tickerFile, JSON.stringify(data));
      }

      ingestSession.tickers.push(...tickers);
      ingestSession.tickerCount += tickers.length;

      console.log(`[ingest/chunk] Wrote ${tickers.length} tickers (total: ${ingestSession.tickerCount})`);
      res.json({ ok: true, totalSoFar: ingestSession.tickerCount });
    } catch (e: any) {
      console.error("[ingest/chunk] Error:", e);
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/data/ingest/finish", async (_req, res) => {
    let releaseWrite: (() => void) | null = null;
    try {
      if (!ingestSession) {
        return res.status(400).json({ error: "No active ingest session." });
      }

      const { mode, workbookName, tickers, dates, events, stagingDir, dataMode } = ingestSession;
      const tickersDir = path.join(modeDataDir(dataMode), "tickers");
      if (!fs.existsSync(tickersDir)) fs.mkdirSync(tickersDir, { recursive: true });

      // Swap the staged tickers in under the data-write lock.
      await setActiveMode(dataMode);
      releaseWrite = await beginDataWrite(`ingest/finish ${mode}`);
      if (mode === "replace") {
        await swapInParsedDataset(stagingDir, modeDataDir());
      } else {
        const staged = path.join(stagingDir, "tickers");
        for (const f of fs.readdirSync(staged)) {
          await yieldToLoop();
          const from = path.join(staged, f), to = path.join(tickersDir, f);
          try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); }
        }
      }

      // Build sources.json
      const uploadTs = new Date().toISOString().replace("Z", "").split(".")[0];
      let existingSources: Record<string, any> = {};
      const sourcesFile = path.join(modeDataDir(), "sources.json");
      if (mode === "merge" && fs.existsSync(sourcesFile)) {
        try { existingSources = readJSON(sourcesFile); } catch (_) {}
      }

      const sources: Record<string, any> = mode === "replace" ? {} : { ...existingSources };
      for (const t of tickers) {
        const tickerFile = path.join(tickersDir, `${t.ticker}.json`);
        const fileSize = fs.existsSync(tickerFile) ? fs.statSync(tickerFile).size : 0;
        sources[t.ticker] = {
          workbook: workbookName,
          uploadedAt: uploadTs,
          dates: t.dates || 0,
          metrics: (t.metrics || []).length,
          fileSize,
        };
      }
      fs.writeFileSync(sourcesFile, JSON.stringify(sources, null, 2));

      // Merge with existing if needed
      let finalTickers = [...tickers];
      let finalDates = [...dates];
      let finalEvents = { ...events };

      if (mode === "merge") {
        const existingTickersFile = path.join(modeDataDir(), "tickers.json");
        const existingDatesFile = path.join(modeDataDir(), "dates.json");
        const existingEventsFile = path.join(modeDataDir(), "events.json");

        let existingDates: string[] = [];
        if (fs.existsSync(existingDatesFile)) {
          try { existingDates = readJSON(existingDatesFile); } catch (_) {}
        }

        if (fs.existsSync(existingTickersFile)) {
          try {
            const existingTickers = readJSON(existingTickersFile);
            const newTickerSet = new Set(tickers.map((t: any) => t.ticker));
            for (const et of existingTickers) {
              if (!newTickerSet.has(et.ticker)) {
                finalTickers.push(et);
              }
            }
          } catch (_) {}
        }

        if (fs.existsSync(existingEventsFile)) {
          try {
            const existingEvents = readJSON(existingEventsFile);
            finalEvents = { ...existingEvents, ...finalEvents };
          } catch (_) {}
        }

        // UNION the date axes (don't just keep the longer one), then realign every
        // ticker file to the union BY DATE. The chunk handler wrote the new tickers
        // aligned to `dates` and left the kept tickers aligned to `existingDates`;
        // without this remap, position-indexed values shift out of alignment and
        // the newest week (e.g. July) reads as null against the merged axis.
        const dateSet = new Set([...existingDates, ...dates]);
        finalDates = Array.from(dateSet).sort();
        const newTickerSet = new Set(tickers.map((t: any) => t.ticker));
        const realigned = await realignTickerFilesAsync(tickersDir, finalDates, (ticker) => {
          const from = newTickerSet.has(ticker) ? dates : existingDates;
          return from.length ? from : null;
        });
        console.log(`[ingest/finish] Realigned ${realigned} ticker files to union axis (${finalDates.length} dates)`);
      }

      finalTickers.sort((a: any, b: any) => a.ticker.localeCompare(b.ticker));

      fs.writeFileSync(path.join(modeDataDir(), "dates.json"), JSON.stringify(finalDates));
      fs.writeFileSync(path.join(modeDataDir(), "tickers.json"), JSON.stringify(finalTickers));
      fs.writeFileSync(path.join(modeDataDir(), "events.json"), JSON.stringify(finalEvents));

      // Invalidate caches
      await projectFundamentals(modeDataDir(), sharedDataDir());
      datesCache = null;
      releaseWrite();
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}

      const result = {
        ok: true,
        tickers: finalTickers.length,
        dates: finalDates.length,
        events: Object.keys(finalEvents).length,
      };

      console.log(`[ingest/finish] Done: ${result.tickers} tickers, ${result.dates} dates`);
      ingestSession = null;
      res.json(result);
    } catch (e: any) {
      console.error("[ingest/finish] Error:", e);
      ingestSession = null;
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // ── Remove a single date from the global axis + every ticker's arrays ──
  // Used to prune a stray/empty date (e.g. a market holiday that leaked into the
  // axis from a prior merge). Drops that position from dates.json and splices it
  // out of every ticker's RLE metric arrays so everything stays aligned.
  app.post("/api/data/remove-date", async (req, res) => {
    let releaseWrite: (() => void) | null = null;
    try {
      releaseWrite = await beginDataWrite("remove-date");
      const { date } = req.body as { date?: string };
      if (!date) return res.status(400).json({ error: "Missing 'date'" });
      const datesFile = path.join(modeDataDir(), "dates.json");
      const dates: string[] = readJSON(datesFile);
      const idx = dates.indexOf(date);
      if (idx < 0) return res.status(404).json({ error: `Date ${date} not in axis` });

      const oldLen = dates.length;
      const newDates = dates.slice(0, idx).concat(dates.slice(idx + 1));
      const tickersDir = path.join(modeDataDir(), "tickers");
      let changed = 0, nonNullDropped = 0;
      if (fs.existsSync(tickersDir)) {
        for (const f of fs.readdirSync(tickersDir)) {
          await yieldToLoop();
          if (!f.endsWith(".json")) continue;
          const full = path.join(tickersDir, f);
          let data: Record<string, RleArray>;
          try { data = JSON.parse(fs.readFileSync(full, "utf8")); } catch { continue; }
          const out: Record<string, RleArray> = {};
          for (const [metric, rle] of Object.entries(data)) {
            const dense = rleDecode(rle, oldLen);
            if (dense[idx] != null) nonNullDropped++;
            dense.splice(idx, 1);
            out[metric] = rleEncode(dense);
          }
          fs.writeFileSync(full, JSON.stringify(out));
          changed++;
        }
      }
      fs.writeFileSync(datesFile, JSON.stringify(newDates));
      await projectFundamentals(modeDataDir(), sharedDataDir());
      datesCache = null;
      console.log(`[remove-date] Removed ${date} (idx ${idx}); rewrote ${changed} tickers; dropped ${nonNullDropped} non-null values`);
      res.json({ ok: true, removed: date, index: idx, tickers: changed, nonNullValuesDropped: nonNullDropped, dates: newDates.length });
    } catch (e: any) {
      console.error("[remove-date] Error:", e);
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // ── Get data status (how many tickers, last update, etc.) ──
  app.get("/api/data/status", (_req, res) => {
    try {
      const tickersFile = path.join(modeDataDir(), "tickers.json");
      const datesFile = path.join(modeDataDir(), "dates.json");
      // A data mode with no upload yet: an empty dataset, not an error.
      if (!fs.existsSync(tickersFile)) {
        return res.json({ tickers: 0, dates: 0, lastDate: null, workbookLastDate: null, pricesExtendedThrough: null, lastUpdated: null });
      }
      const tickers = readJSON(tickersFile);
      const dates = readJSON(datesFile);
      const stat = fs.statSync(tickersFile);
      // With the price extension in place, dates run past the workbook:
      // workbookLastDate is what the estimates are "as of".
      const ext = readExtensionStateSync();
      const extended = ext.state === "extended" && ext.workbookLastDate;
      res.json({
        tickers: tickers.length,
        dates: dates.length,
        lastDate: dates[dates.length - 1] || null,
        workbookLastDate: extended ? ext.workbookLastDate : dates[dates.length - 1] || null,
        pricesExtendedThrough: extended ? ext.extendedThrough : null,
        pricesExtendedNames: extended ? ext.extended ?? null : null,
        // Names the daily price update couldn't reach (Series Health lists why), less the hidden ones.
        pricesSkippedNames: (() => {
          let hidden = new Set<string>();
          try { hidden = new Set((readJSON(path.join(modeDataDir(), "excluded-tickers.json")).workbook ?? []).map((t: string) => String(t).toUpperCase())); } catch { /* none */ }
          return Object.keys(ext.skipped ?? {}).filter((t) => !hidden.has(t.toUpperCase())).length;
        })(),
        lastUpdated: stat.mtime.toISOString(),
        mode: getActiveMode(),
        // Changes when the stored data does (client lib/dataRefresh): when the daily price
        // update was applied; null while a write has it taken off and not yet put back. With
        // the price source switch on (server/bars/switch.ts) it says so, so open tabs drop the
        // prices they hold when it moves.
        dataStamp: ((stamp: string | null) => (stamp !== null && sourceStamp() ? `${stamp}|${sourceStamp()}` : stamp))(
          extended ? ext.appliedAt ?? null : ext.appliedAt ? null : `workbook:${dates[dates.length - 1] ?? ""}`),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Get data sources audit info ──
  app.get("/api/data/sources", (_req, res) => {
    try {
      const sourcesFile = path.join(modeDataDir(), "sources.json");
      if (!fs.existsSync(sourcesFile)) {
        return res.json({ sources: {}, workbooks: [] });
      }
      const sources: Record<string, { workbook: string; uploadedAt: string; dates: number; metrics: number; fileSize: number }> = readJSON(sourcesFile);

      // Aggregate by workbook
      const wbMap: Record<string, { name: string; uploadedAt: string; tickers: string[]; totalSize: number }> = {};
      for (const [ticker, info] of Object.entries(sources)) {
        const wb = info.workbook || "unknown";
        if (!wbMap[wb]) {
          wbMap[wb] = { name: wb, uploadedAt: info.uploadedAt, tickers: [], totalSize: 0 };
        }
        wbMap[wb].tickers.push(ticker);
        wbMap[wb].totalSize += info.fileSize || 0;
        // Use earliest upload time for the workbook
        if (info.uploadedAt < wbMap[wb].uploadedAt) {
          wbMap[wb].uploadedAt = info.uploadedAt;
        }
      }

      const workbooks = Object.values(wbMap).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));

      res.json({ sources, workbooks });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Outside data sources health (docs/external-data-sources-plan.md). Reads
  // only local caches — no outside calls — so it's cheap and uncached:
  // FRED macro series overdue for their cadence, yield-corr build provider
  // split, nightly ADV run + stale names, earnings-calendar cache age.
  app.get("/api/source-health", async (_req, res) => {
    try {
      const now = Date.now();
      const ageDays = (iso: string | null | undefined) => (iso ? Math.round((now - Date.parse(iso)) / 864e5) : null);
      // Allowed age of the LAST OBSERVATION (observation date, not release
      // date) before a series counts as overdue — includes publication lag
      // (e.g. Case-Shiller ~2 months, GDP observations dated the quarter start).
      const maxAge: Record<string, number> = { D: 10, W: 21, M: 125, Q: 230 };
      // Daily series published with a lag: the NY Fed's ACM term-premium
      // decomposition reaches FRED ~2 weeks after the observation date.
      const maxAgeById: Record<string, number> = { THREEFY10: 21, THREEFYTP10: 21, THREEFF10: 21 };
      const macroOverdue: { id: string; label: string; lastObs: string | null; ageDays: number | null; freq: string }[] = [];
      let macroOk = 0;
      for (const [id, meta] of Object.entries(FRED_SERIES) as [string, any][]) {
        const lastObs = macroLastObs(id);
        const age = ageDays(lastObs);
        if (age == null || age > (maxAgeById[id] ?? maxAge[meta.freq] ?? 125)) macroOverdue.push({ id, label: meta.label, lastObs, ageDays: age, freq: meta.freq });
        else macroOk++;
      }
      let adv: any = null;
      try {
        const { nightlyStatus, getGlobalAdvBulk } = await import("./advNightly");
        const bulk = Object.values(getGlobalAdvBulk()) as any[];
        adv = { nightly: nightlyStatus(), entries: bulk.length, stale: bulk.filter((e) => e.stale).length, newestAsOf: bulk.reduce((m: string, e: any) => (e.asOf && e.asOf > m ? e.asOf : m), "") || null };
      } catch { /* ADV module unavailable */ }
      let earnings: any = null;
      try {
        const fp = path.join(sharedDataDir(), "earnings-calendar.json");
        const st = fs.statSync(fp);
        const rows = JSON.parse(fs.readFileSync(fp, "utf-8"));
        const arr: any[] = Array.isArray(rows) ? rows : rows?.rows ?? rows?.data ?? [];
        const today = new Date().toISOString().slice(0, 10);
        // The cache holds FMP's global feed — count only universe names (same
        // exact-symbol index the calendar route applies: BKG-GB ↔ BKG.L).
        const index = earningsSymbolIndex(modeDataDir());
        const inUniverse = (sym: string) => index.has(String(sym || "").toUpperCase());
        earnings = { cacheAgeHours: Math.round((now - st.mtimeMs) / 36e5), upcoming: arr.filter((r) => r?.date >= today && inUniverse(r.symbol)).length };
      } catch { /* no cache yet */ }
      res.json({
        checkedAt: new Date().toISOString(),
        // Workbook-derived parts (yield corr universe, earnings names) are the active mode's.
        dataMode: getActiveMode(),
        fred: { series: Object.keys(FRED_SERIES).length, ok: macroOk, overdue: macroOverdue },
        yieldCorr: yieldCorrStatus(),
        weekendBars: weekendGuardStats(),
        adv,
        earnings,
        finraShortInterest: (await import("./finraShortInterest")).finraSIStatus(),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "source health failed" });
    }
  });

  // Series health audit (server/seriesAudit.ts): stale tickers, stale series,
  // derived metrics without sources, and what became stale with the latest
  // upload. Cached on the data signature → re-runs after every data change.
  app.get("/api/series-audit", cachedScanRoute("/api/series-audit", async (_req, res) => {
    try {
      res.json({ ...(await computeSeriesAudit(modeDataDir())), dataMode: getActiveMode() });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "series audit failed" });
    }
  }));
  // ── The day each name's valuations are from (server/valuationAsOf.ts): price,
  // held estimates, EV. Cached on the data signature like the audit above.
  app.get("/api/valuation-asof", cachedScanRoute("/api/valuation-asof", async (_req, res) => {
    try {
      res.json(await computeValuationAsOf(modeDataDir(), getActiveMode(), readExtensionStateSync() as any));
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "valuation as-of failed" });
    }
  }));
  // ── Wipe a specific workbook's tickers ──
  // Set display names for existing tickers — body: { names: { TICKER: "Name" } }.
  // Restores names a workbook without a Tickerlist replaced with online look-ups.
  app.post("/api/data/ticker-names", express.json(), (req, res) => {
    try {
      const names = req.body?.names;
      if (!names || typeof names !== "object") return res.status(400).json({ error: "names required" });
      const tickersFile = path.join(modeDataDir(), "tickers.json");
      const tickers: any[] = readJSON(tickersFile);
      const updated: string[] = [];
      for (const t of tickers) {
        const v = names[t.ticker];
        if (typeof v === "string" && v.trim() !== "") {
          t.name = v.trim();
          delete t.nameSource;
          updated.push(t.ticker);
        }
      }
      fs.writeFileSync(tickersFile, JSON.stringify(tickers, null, 2));
      res.json({ ok: true, updated, unknown: Object.keys(names).filter((k) => !updated.includes(k)) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/data/wipe-workbook", async (req, res) => {
    let releaseWrite: (() => void) | null = null;
    try {
      releaseWrite = await beginDataWrite("wipe-workbook");
      const { workbookName } = req.body;
      if (!workbookName) {
        return res.status(400).json({ error: "Missing workbookName" });
      }

      const sourcesFile = path.join(modeDataDir(), "sources.json");
      if (!fs.existsSync(sourcesFile)) {
        return res.status(404).json({ error: "No sources data found" });
      }

      const sources: Record<string, any> = readJSON(sourcesFile);
      const tickersDir = path.join(modeDataDir(), "tickers");

      // Find all tickers belonging to this workbook
      const tickersToRemove: string[] = [];
      for (const [ticker, info] of Object.entries(sources)) {
        if (info.workbook === workbookName) {
          tickersToRemove.push(ticker);
        }
      }

      if (tickersToRemove.length === 0) {
        return res.status(404).json({ error: `No tickers found for workbook: ${workbookName}` });
      }

      // Remove ticker data files
      for (const ticker of tickersToRemove) {
        const tickerFile = path.join(tickersDir, `${ticker}.json`);
        if (fs.existsSync(tickerFile)) {
          fs.unlinkSync(tickerFile);
        }
        delete sources[ticker];
      }

      // Update tickers.json — remove the wiped tickers
      const tickersFile = path.join(modeDataDir(), "tickers.json");
      let tickers: any[] = [];
      try { tickers = readJSON(tickersFile); } catch (_) {}
      const removeSet = new Set(tickersToRemove);
      tickers = tickers.filter((t: any) => !removeSet.has(t.ticker));
      fs.writeFileSync(tickersFile, JSON.stringify(tickers, null, 2));

      // Update events.json — remove events for wiped tickers
      const eventsFile = path.join(modeDataDir(), "events.json");
      let events: any = {};
      try { events = readJSON(eventsFile); } catch (_) {}
      for (const ticker of tickersToRemove) {
        delete events[ticker];
      }
      fs.writeFileSync(eventsFile, JSON.stringify(events, null, 2));

      // Write updated sources
      fs.writeFileSync(sourcesFile, JSON.stringify(sources, null, 2));

      // Note: we don't touch dates.json — the global date array can stay as-is.
      // Removing dates that other tickers might use would be error-prone.

      await projectFundamentals(modeDataDir(), sharedDataDir());
      datesCache = null;

      console.log(`[wipe-workbook] Removed ${tickersToRemove.length} tickers from "${workbookName}"`);
      res.json({
        success: true,
        removed: tickersToRemove.length,
        removedTickers: tickersToRemove,
        remaining: tickers.length,
        workbookName,
      });
    } catch (e: any) {
      console.error("[wipe-workbook] Error:", e);
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // ── Delete ONE ticker from the active data mode, with a restorable backup ──
  // Removes the ticker's file and its tickers.json / events.json / sources.json
  // entries. The date axis stays as-is (as in wipe-workbook). Exactly what was
  // removed is first written to <mode>/deleted-tickers/<TICKER>__<ms>.json; the
  // restore route realigns it onto whatever the axis is by then. Runs under the
  // data-write lock, so the price extension's appended Yahoo days are stripped
  // first (the backup is pure workbook data) and re-applied on release.
  // Projected fundamentals keys stay out of the backup — a restore re-projects.
  const DELETE_TICKER_RE = /^[A-Za-z0-9._^=-]{1,24}$/;
  const DELETED_ID_RE = /^([A-Za-z0-9._^=-]{1,24})__(\d{10,16})$/;
  const deletedTickersDir = () => path.join(modeDataDir(), "deleted-tickers");
  const readJSONOr = <T,>(file: string, fallback: T): T => {
    try { return readJSON(file) as T; } catch { return fallback; }
  };

  app.post("/api/data/delete-ticker", async (req, res) => {
    const requested = String(req.body?.ticker ?? "").trim();
    if (!DELETE_TICKER_RE.test(requested)) return res.status(400).json({ error: "Missing or invalid ticker" });
    let releaseWrite: (() => void) | null = null;
    try {
      releaseWrite = await beginDataWrite("delete-ticker");
      const dir = modeDataDir();
      const mode = getActiveMode();
      const tickersFile = path.join(dir, "tickers.json");
      const tickers: any[] = readJSONOr(tickersFile, []);
      const meta = tickers.find((t: any) => String(t?.ticker).toUpperCase() === requested.toUpperCase());
      const ticker: string = meta?.ticker ?? requested;
      const tickerFile = path.join(dir, "tickers", `${ticker}.json`);
      const hasFile = fs.existsSync(tickerFile);
      if (!meta && !hasFile) return res.status(404).json({ error: `${requested} is not in the ${mode} data` });

      const eventsFile = path.join(dir, "events.json");
      const sourcesFile = path.join(dir, "sources.json");
      const events: Record<string, any> = readJSONOr(eventsFile, {});
      const sources: Record<string, any> = readJSONOr(sourcesFile, {});
      let data: Record<string, RleArray> | null = hasFile ? readJSON(tickerFile) : null;
      if (data) {
        const projected = new Set(readProjectionManifest(dir).keys[ticker] ?? []);
        if (projected.size) data = Object.fromEntries(Object.entries(data).filter(([k]) => !projected.has(k)));
      }
      const id = `${ticker}__${Date.now()}`;
      const backup = {
        id, ticker, mode, deletedAt: new Date().toISOString(),
        dates: readJSONOr<string[]>(path.join(dir, "dates.json"), []),
        meta: meta ?? null, events: events[ticker] ?? null, source: sources[ticker] ?? null, data,
      };
      fs.mkdirSync(deletedTickersDir(), { recursive: true });
      fs.writeFileSync(path.join(deletedTickersDir(), `${id}.json`), JSON.stringify(backup));

      // Backup is on disk — only now remove anything.
      if (hasFile) fs.unlinkSync(tickerFile);
      const remaining = meta ? tickers.filter((t) => t !== meta) : tickers;
      if (meta) fs.writeFileSync(tickersFile, JSON.stringify(remaining, null, 2));
      if (ticker in events) { delete events[ticker]; fs.writeFileSync(eventsFile, JSON.stringify(events, null, 2)); }
      if (ticker in sources) { delete sources[ticker]; fs.writeFileSync(sourcesFile, JSON.stringify(sources, null, 2)); }

      await projectFundamentals(dir, sharedDataDir());
      datesCache = null; scanCache.clear(); catalogCache = null;
      console.log(`[delete-ticker] ${mode}: deleted ${ticker} (backup ${id}); ${remaining.length} tickers remain`);
      res.json({ ok: true, ticker, mode, backupId: id, remaining: remaining.length });
    } catch (e: any) {
      console.error("[delete-ticker] Error:", e);
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // Backups of deleted tickers in the active mode, newest first. Listed from the
  // file names (no multi-MB parses); `present` = the ticker is back in the data
  // (re-uploaded), so restoring it would collide.
  app.get("/api/data/deleted-tickers", (_req, res) => {
    try {
      const dir = deletedTickersDir();
      const present = new Set(readJSONOr<any[]>(path.join(modeDataDir(), "tickers.json"), []).map((t: any) => String(t?.ticker).toUpperCase()));
      const items = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
        .map((f) => {
          const m = f.endsWith(".json") ? DELETED_ID_RE.exec(f.slice(0, -5)) : null;
          if (!m) return null;
          const ms = Number(m[2]);
          return {
            id: m[0], ticker: m[1], deletedAt: new Date(ms).toISOString(),
            bytes: fs.statSync(path.join(dir, f)).size, present: present.has(m[1].toUpperCase()), ms,
          };
        })
        .filter((x): x is NonNullable<typeof x> => !!x)
        .sort((a, b) => b.ms - a.ms)
        .map(({ ms: _ms, ...rest }) => rest);
      res.json({ mode: getActiveMode(), items });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/data/deleted-tickers/:id/restore", async (req, res) => {
    const id = String(req.params.id);
    if (!DELETED_ID_RE.test(id)) return res.status(400).json({ error: "Invalid backup id" });
    let releaseWrite: (() => void) | null = null;
    try {
      releaseWrite = await beginDataWrite("restore-ticker");
      const backupFile = path.join(deletedTickersDir(), `${id}.json`);
      if (!fs.existsSync(backupFile)) return res.status(404).json({ error: "Backup not found" });
      const b = readJSON(backupFile);
      const dir = modeDataDir();
      const tickersFile = path.join(dir, "tickers.json");
      const tickers: any[] = readJSONOr(tickersFile, []);
      const tickerFile = path.join(dir, "tickers", `${b.ticker}.json`);
      if (tickers.some((t: any) => String(t?.ticker).toUpperCase() === String(b.ticker).toUpperCase()) || fs.existsSync(tickerFile)) {
        return res.status(409).json({ error: `${b.ticker} is in the data again (re-uploaded?) — delete it first to restore this backup` });
      }
      const dates: string[] = readJSONOr(path.join(dir, "dates.json"), []);
      if (b.data) {
        const fromDates: string[] = Array.isArray(b.dates) ? b.dates : [];
        const aligned = sameAxis(fromDates, dates)
          ? b.data
          : realignTickerData(b.data, fromDates, new Map(dates.map((d, i) => [d, i] as [string, number])), dates.length);
        fs.mkdirSync(path.dirname(tickerFile), { recursive: true });
        fs.writeFileSync(tickerFile, JSON.stringify(aligned));
      }
      if (b.meta) {
        tickers.push(b.meta);
        tickers.sort((x: any, y: any) => String(x.ticker).localeCompare(String(y.ticker)));
        fs.writeFileSync(tickersFile, JSON.stringify(tickers, null, 2));
      }
      if (b.events) {
        const eventsFile = path.join(dir, "events.json");
        const events: Record<string, any> = readJSONOr(eventsFile, {});
        events[b.ticker] = b.events;
        fs.writeFileSync(eventsFile, JSON.stringify(events, null, 2));
      }
      if (b.source) {
        const sourcesFile = path.join(dir, "sources.json");
        const sources: Record<string, any> = readJSONOr(sourcesFile, {});
        sources[b.ticker] = b.source;
        fs.writeFileSync(sourcesFile, JSON.stringify(sources, null, 2));
      }
      await projectFundamentals(dir, sharedDataDir());
      datesCache = null; scanCache.clear(); catalogCache = null;
      fs.unlinkSync(backupFile);
      console.log(`[delete-ticker] ${getActiveMode()}: restored ${b.ticker} from ${id}`);
      res.json({ ok: true, ticker: b.ticker, mode: getActiveMode(), tickers: tickers.length });
    } catch (e: any) {
      console.error("[restore-ticker] Error:", e);
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // Permanently drop a deleted ticker's backup (no data change).
  app.post("/api/data/deleted-tickers/:id/discard", (req, res) => {
    const id = String(req.params.id);
    if (!DELETED_ID_RE.test(id)) return res.status(400).json({ error: "Invalid backup id" });
    try {
      const f = path.join(deletedTickersDir(), `${id}.json`);
      if (!fs.existsSync(f)) return res.status(404).json({ error: "Backup not found" });
      fs.unlinkSync(f);
      res.json({ ok: true, id });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Wipe all ticker data ──
  app.post("/api/data/wipe", async (_req, res) => {
    let releaseWrite: (() => void) | null = null;
    try {
      releaseWrite = await beginDataWrite("wipe");
      const tickersDir = path.join(modeDataDir(), "tickers");

      // Remove individual ticker JSON files (skip subdirectories)
      if (fs.existsSync(tickersDir)) {
        for (const f of fs.readdirSync(tickersDir)) {
          const fp = path.join(tickersDir, f);
          if (fs.statSync(fp).isFile()) {
            fs.unlinkSync(fp);
          } else {
            fs.rmSync(fp, { recursive: true, force: true });
          }
        }
      }

      // Reset top-level data files to empty state
      fs.writeFileSync(path.join(modeDataDir(), "tickers.json"), "[]");
      fs.writeFileSync(path.join(modeDataDir(), "dates.json"), "[]");
      fs.writeFileSync(path.join(modeDataDir(), "events.json"), "{}");
      fs.writeFileSync(path.join(modeDataDir(), "sources.json"), "{}");

      // Remove the ingest manifest so next upload does a full process
      const manifestPath = path.join(modeDataDir(), ".ingest-manifest.json");
      if (fs.existsSync(manifestPath)) {
        fs.unlinkSync(manifestPath);
      }

      // Clear the in-memory dates cache (the fundamentals projection has nothing
      // to land on now; the tables stay for the next upload)
      await projectFundamentals(modeDataDir(), sharedDataDir());
      datesCache = null;

      res.json({ success: true, message: "All ticker data has been wiped." });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    } finally {
      releaseWrite?.();
    }
  });

  // ── Price history routes (the copy of the alert price store; the paths keep their old names) ──

  // GET /api/intraday/:ticker?interval=60m&days=180 — hourly bars from the alert store (server/intradayPrices.ts).
  // &freshFrom=<epoch ms>: fetch again unless they were fetched since then (Direction Ranks, after each candle).
  app.get("/api/intraday/:ticker", async (req, res) => {
    const ticker = req.params.ticker.toUpperCase();
    const interval = String(req.query.interval || "60m");
    const days = req.query.days ? parseInt(String(req.query.days)) : undefined;
    try {
      const data = await fetchYahooIntraday(ticker, interval, Number.isFinite(days) ? days : undefined, Number(req.query.freshFrom) || 0);
      res.set("Cache-Control", "public, max-age=300");
      res.json(data);
    } catch (e: any) {
      res.status(502).json({
        error: `Could not load intraday history for ${ticker}`,
        detail: e?.message ?? String(e),
      });
    }
  });

  // GET /api/yahoo-prices/:ticker  — returns PriceBars JSON from the copy of the store (server/yahooPrices.ts)
  app.get("/api/yahoo-prices/:ticker", async (req, res) => {
    const ticker = req.params.ticker.toUpperCase();
    try {
      const data = await fetchYahooPricesPaced(ticker);
      res.set("Cache-Control", "public, max-age=300");
      res.json(data);
    } catch (e: any) {
      const detail = e?.message ?? String(e);
      // A name the store can't price says so ("no prices: FMP has none", or not yet).
      res.status(/^no prices/.test(detail) ? 404 : 502).json({
        error: /^no prices/.test(detail) ? `${ticker}: ${detail}` : `Could not load price history for ${ticker}`,
        detail,
      });
    }
  });

  /** A name's daily bars as Charts draws them (the only reader of a name's whole history: research keeps 2010): the
   *  store's, × the factor for a workbook name rebuilt on it, or `held` for a workbook name held on the workbook's
   *  prices (Charts draws the workbook's own). Used by /api/chart-bars and /api/harsi-setup. */
  const chartBarsOf = (ticker: string) => {
    const workbook = fs.existsSync(path.join(modeDataDir(), "tickers", `${ticker}.json`));
    const state = workbook
      ? (readExtensionStateSync() as { workbook?: { names?: Record<string, WorkbookNameState> } }).workbook?.names?.[ticker]
      : undefined;
    return chartBarsFor(ticker, workbook, state, fetchWholeHistory);
  };

  // GET /api/chart-bars/:ticker — a name's daily bars as Charts draws them, from its first stored bar, on its own
  // trading days, as an alert reads them (server/bars/chartBars.ts, docs/one-price-source-plan.md step 8 part 4). A
  // workbook name held on the workbook's prices answers 404, and Charts draws the workbook's.
  app.get("/api/chart-bars/:ticker", async (req, res) => {
    const ticker = req.params.ticker.toUpperCase();
    if (!ticker || ticker.length > 40 || /[\\/]|\.\./.test(ticker)) return res.status(400).json({ error: "a ticker is required" });
    try {
      const a = await chartBarsOf(ticker);
      if ("held" in a) return res.status(404).json({ error: a.held, detail: "workbook" });
      res.set("Cache-Control", "public, max-age=300");
      res.json(a.data);
    } catch (e: any) {
      const detail = e?.message ?? String(e);
      const status = chartBarsStatus(detail);
      if (status === 503) res.set("Retry-After", "60");
      res.status(status).json({
        error: status === 502 ? `Could not load price history for ${ticker}` : `${ticker}: ${detail}`,
        detail,
      });
    }
  });

  // POST /api/harsi-setup  Body: { charts: string[][], asOf?: "YYYY-MM-DD" }: your HARSI pullback (server/harsiSetup.ts,
  // docs/long-short-candidates-plan.md §14.2) on each chart, ["A"] a name's own, ["A", "B"] the pair A ÷ B, on the bars
  // /api/chart-bars answers with (the workbook's own for a name held on its prices). Answers in the order asked.
  app.post("/api/harsi-setup", async (req, res) => {
    const { charts, asOf } = (req.body ?? {}) as { charts?: unknown; asOf?: unknown };
    const okName = (t: unknown) => typeof t === "string" && t.length > 0 && t.length <= 40 && !/[\\/]|\.\./.test(t);
    if (!Array.isArray(charts) || !charts.length || charts.length > HARSI_MAX_CHARTS
      || !charts.every((c) => Array.isArray(c) && (c.length === 1 || c.length === 2) && c.every(okName))) {
      return res.status(400).json({ error: `charts: 1 to ${HARSI_MAX_CHARTS} lists of one or two tickers` });
    }
    if (asOf !== undefined && !(typeof asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asOf))) return res.status(400).json({ error: "asOf: YYYY-MM-DD" });
    const barsOf = async (t: string) => {
      const ticker = t.toUpperCase();
      const a = await chartBarsOf(ticker);
      return "held" in a ? workbookBars(readJSON(path.join(modeDataDir(), "tickers", `${ticker}.json`)), getDates()) : barsFromColumns(a.data);
    };
    try {
      const answers = await harsiReadings((charts as string[][]).map((c) => c.map((t) => t.toUpperCase())), asOf as string | undefined, barsOf);
      res.json({ answers });
    } catch (e: any) {
      res.status(503).json({ error: e?.message ?? String(e) });
    }
  });

  // POST /api/yahoo-prices/bars  Body: { tickers: string[], since?: "YYYY-MM-DD", fields?: string[] }
  // Bulk bars for a group run (docs/group-scope-plan.md §2.4). Tickers may be
  // Global Universe row ids. Names the copy of the store holds answer at once;
  // the rest wait for their keep (keep.ts), within a budget.
  // Names with no prices come back in `missing`, never silently dropped.
  // A series whose last real bar is well behind the group's newest is `stale`.
  const BARS_COLD_BUDGET_MS = 6_000;
  app.post("/api/yahoo-prices/bars", async (req, res) => {
    try {
      const { tickers, since, fields } = req.body as { tickers?: unknown; since?: unknown; fields?: unknown };
      if (!Array.isArray(tickers) || tickers.length === 0) {
        return res.status(400).json({ error: "Body must include tickers: string[]" });
      }
      const { BAR_FIELDS, barsRow } = await import("./bars/bulkRows");
      const want = Array.isArray(fields) ? BAR_FIELDS.filter((f) => (fields as unknown[]).includes(f)) : [...BAR_FIELDS];
      const from = typeof since === "string" ? since : "";
      const { readCachedPrices } = await import("./yahooPrices");
      const results: Record<string, Record<string, unknown>> = {};
      const lastBar: Record<string, string> = {};
      const missing: string[] = [];
      const fill = (sym: string, data: Awaited<ReturnType<typeof fetchYahooPricesPaced>> | null) => {
        // The store's final bars, to the last one (bars/bulkRows.ts: no zero-volume tail is trimmed since step 8 part 3b).
        const r = data ? barsRow(data, from, want) : null;
        if (!r) { missing.push(sym); return; }
        results[sym] = r.row;
        lastBar[sym] = r.last;
      };
      // Good names never wait on bad ones: warm names answer now, cold names get
      // a short budget, and any still going come back `pending` while their
      // fetch finishes into the cache for the client's next ask.
      const waiting = new Set<string>();
      const cold: Promise<void>[] = [];
      for (const raw of (tickers as unknown[]).slice(0, 100)) {
        const sym = String(raw).toUpperCase();
        const cached = readCachedPrices(sym);
        if (cached?.dates?.length) { fill(sym, cached); continue; }
        waiting.add(sym);
        cold.push(fetchYahooPricesPaced(sym).then(
          (d) => { if (waiting.delete(sym)) fill(sym, d); },
          () => { if (waiting.delete(sym)) missing.push(sym); },
        ));
      }
      if (cold.length) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.all(cold),
          new Promise<void>((res) => { timer = setTimeout(res, BARS_COLD_BUDGET_MS); }),
        ]);
        clearTimeout(timer);
      }
      const pending = [...waiting];
      waiting.clear(); // late finishers land in the cache, not this response
      const newest = Object.values(lastBar).sort().at(-1) ?? "";
      const cutoff = newest ? new Date(Date.parse(newest) - 14 * 86400000).toISOString().slice(0, 10) : "";
      const stale = Object.entries(lastBar).filter(([, d]) => d < cutoff).map(([s]) => s);
      res.json({ results, missing, stale, pending });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to read bars" });
    }
  });

  // POST /api/yahoo-prices/closes  Body: { tickers: string[], days?: number }
  // Tail read from the copy of the store (dates + adjusted closes) for bulk consumers like the
  // Liquidity Capacity pair-correlation column. Names the copy doesn't hold are absent from
  // results (their keep starts; nothing waits for it).
  app.post("/api/yahoo-prices/closes", async (req, res) => {
    try {
      const { tickers, days } = req.body as { tickers?: unknown; days?: unknown };
      if (!Array.isArray(tickers) || tickers.length === 0) {
        return res.status(400).json({ error: "Body must include tickers: string[]" });
      }
      const d = Math.min(Math.max(Math.floor(Number(days)) || 80, 10), 300);
      const { readCachedPrices } = await import("./yahooPrices");
      const { closesTail } = await import("./bars/bulkRows");
      const results: Record<string, { dates: string[]; closes: number[] }> = {};
      for (const raw of (tickers as string[]).slice(0, 250)) {
        const sym = String(raw).toUpperCase();
        const data = readCachedPrices(sym);
        // To the last bar: the zero-volume tail trim was Yahoo's (bars/bulkRows.ts).
        const tail = data ? closesTail(data, d) : null;
        if (tail) results[sym] = tail;
      }
      res.json({ days: d, results });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to read cached closes" });
    }
  });

  // ── Liquidity: trailing-window $ ADV from the Yahoo volume feed ──────────
  // POST /api/liquidity/adv  Body: { tickers: string[], window?: number, refresh?: boolean }
  // Returns { window, results: { [TICKER]: AdvEntry } }. AdvEntry.advUsdMM is the
  // trailing-window average daily dollar volume in $ millions (price × volume).
  // Fresh values are served from cache; stale/missing ones are computed from Yahoo.
  app.post("/api/liquidity/adv", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { tickers?: unknown; window?: unknown; refresh?: unknown };
      const tickers = Array.isArray(body.tickers)
        ? (body.tickers as unknown[]).map((t) => String(t)).filter(Boolean)
        : [];
      if (tickers.length === 0) {
        return res.status(400).json({ error: "Body must include tickers: string[]" });
      }
      // Cap to keep a single request bounded; the workbook universe is ~200 names.
      const capped = tickers.slice(0, 600);
      const window = Number.isFinite(Number(body.window)) && Number(body.window) > 0
        ? Math.min(Math.floor(Number(body.window)), 504)
        : 90;
      const refresh = body.refresh === true;
      const results = await getAdvBatch(capped, window, refresh);
      res.json({ window, results });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to compute ADV" });
    }
  });

  // GET /api/liquidity/adv-bulk?window=63 — cached ADV for the whole global
  // universe, keyed by the global dataset's primary ticker. Read-only (the
  // nightly job in server/advNightly.ts does the computing); names without a
  // cached entry are simply absent and the client falls back to the snapshot.
  app.get("/api/liquidity/adv-bulk", async (req, res) => {
    try {
      const { getGlobalAdvBulk, nightlyStatus, GLOBAL_ADV_WINDOW } = await import("./advNightly");
      const window = Number.isFinite(Number(req.query.window)) && Number(req.query.window) > 0
        ? Math.min(Math.floor(Number(req.query.window)), 504)
        : GLOBAL_ADV_WINDOW;
      res.json({ window, results: getGlobalAdvBulk(window), nightly: nightlyStatus() });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to read bulk ADV" });
    }
  });

  // GET /api/rs-ratings?frame=daily|weekly|monthly — global RS ratings 1–99 for the
  // Trend Template's C8 (server/rsNightly.ts). `ratings` is null until the first run.
  app.get("/api/rs-ratings", async (req, res) => {
    try {
      const { readRsRatings, rsNightlyStatus } = await import("./rsNightly");
      const frame = req.query.frame === "weekly" || req.query.frame === "monthly" ? req.query.frame : "daily";
      const f = readRsRatings();
      res.json({
        frame,
        computedAt: f?.computedAt ?? null,
        asOf: f?.asOf ?? null,
        count: f?.counts?.[frame] ?? 0,
        ratings: f?.ratings?.[frame] ?? null,
        status: rsNightlyStatus(),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to read RS ratings" });
    }
  });

  // POST /api/rs-ratings/run — recompute now from the Yahoo cache (no network).
  app.post("/api/rs-ratings/run", async (_req, res) => {
    try {
      const { computeRsRatings, rsNightlyStatus } = await import("./rsNightly");
      if (rsNightlyStatus().running) return res.json({ alreadyRunning: true, status: rsNightlyStatus() });
      computeRsRatings().catch(() => {});
      res.json({ started: true, status: rsNightlyStatus() });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to start RS run" });
    }
  });

  // POST /api/liquidity/adv-nightly  Body: { limit?: number }
  // Manual trigger for the global refresh. Small limits run synchronously and
  // return the summary; a full run is kicked off in the background.
  app.post("/api/liquidity/adv-nightly", async (req, res) => {
    try {
      const { runGlobalAdvRefresh, nightlyStatus } = await import("./advNightly");
      if (nightlyStatus().running) return res.status(200).json({ alreadyRunning: true, status: nightlyStatus() });
      const limit = Number.isFinite(Number(req.body?.limit)) ? Math.floor(Number(req.body.limit)) : 0;
      if (limit > 0 && limit <= 200) {
        return res.json({ status: await runGlobalAdvRefresh(limit) });
      }
      runGlobalAdvRefresh().catch(() => {});
      res.json({ started: true, status: nightlyStatus() });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? "failed to start refresh" });
    }
  });

  // ── Symbol search ───────────────────────────────────────────────────────
  // GET /api/yahoo-search?q=...  → { results: [{ symbol, name, exchange, source? }] } (the route keeps its old name)
  // The copy of the store's listings and series (server/bars/search.ts, docs/one-price-source-plan.md step 5 part 4),
  // then FMP's hits for names it doesn't hold, marked source "fmp" (step 8 part 3: opening one keeps it).
  app.get("/api/yahoo-search", async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    if (!q) return res.json({ results: [] });
    const { storeSearch, storeHolds } = await import("./bars");
    const { fmpSearch } = await import("./bars/search");
    const fromStore = await storeSearch(q).catch(() => null);
    const mine = new Set((fromStore ?? []).map((h) => h.symbol.toUpperCase()));
    const others = await fmpSearch(q, process.env.FMP_API_KEY?.trim() ?? "", (s) => mine.has(s) || storeHolds(s)).catch(() => []);
    res.json({ results: [...(fromStore ?? []), ...others] });
  });

  // ── Classification overrides (per-ticker industry/sector reassignment) ───
  // ONE flat { KEY: { sector?, subsector?, ... } } map for BOTH data modes, in data/
  // (server/classificationOverrides.ts). The server applies it to every classification it
  // reads (readTickersMeta); the client applies its live copy on top of /api/tickers.
  // loadClassOverrides() is a cached, read-only object — edits copy it first.
  const loadOverrides = (): ClassOverrideMap => ({ ...loadClassOverrides() });
  const saveOverrides = saveClassOverrides;
  const backupOverridesFile = backupClassOverrides;

  app.get("/api/classification-overrides", (_req, res) => {
    res.json({ overrides: loadOverrides() });
  });

  // Batch import — body: { overrides: {TICKER: {...}}, mode: "merge" | "replace" }
  app.post("/api/classification-overrides/_bulk", (req, res) => {
    const { overrides, mode } = req.body as {
      overrides?: Record<string, any>;
      mode?: string;
    };
    const incoming: Record<string, Record<string, string>> = {};
    for (const [t, ov] of Object.entries(overrides ?? {})) {
      const clean = sanitizeOverride(ov);
      if (Object.keys(clean).length > 0) incoming[t.toUpperCase()] = clean;
    }
    if (mode === "replace") backupOverridesFile();
    const next = mode === "replace" ? incoming : { ...loadOverrides(), ...incoming };
    saveOverrides(next);
    res.json({});
  });

  // Reset all overrides.
  app.post("/api/classification-overrides/_reset", (_req, res) => {
    backupOverridesFile();
    saveOverrides({});
    res.json({});
  });

  // Delete one ticker's overrides.
  app.post("/api/classification-overrides/:ticker/delete", (req, res) => {
    const ticker = String(req.params.ticker).toUpperCase();
    const map = loadOverrides();
    delete map[ticker];
    saveOverrides(map);
    res.json({});
  });

  // Upsert one ticker's overrides — body: { overrides: {...} }. Empty → delete.
  app.post("/api/classification-overrides/:ticker", (req, res) => {
    const ticker = String(req.params.ticker).toUpperCase();
    const clean = sanitizeOverride((req.body as any)?.overrides);
    const map = loadOverrides();
    if (Object.keys(clean).length === 0) {
      delete map[ticker];
    } else {
      map[ticker] = clean;
    }
    saveOverrides(map);
    res.json({});
  });

  // ── Custom tag columns (docs/custom-tags-plan.md) ───────────────────────
  // User-made columns ("Theme", "Book"…) with one typed value per company, shown
  // on Universe › Workbook AND Global and filterable on every ticker picker. One
  // file for both data modes (tags are the user's labels, not vendor data).
  // Keys: a company's Global row id, else its workbook ticker (the client picks).
  // Route path avoids "tags"/"prefs" (ad-block filter lists ate /api/prefs).
  // Every edit is a per-key upsert; nothing replaces the whole map.
  type TagColumn = { id: string; name: string; createdAt: number };
  type TagStore = { columns: TagColumn[]; values: Record<string, Record<string, string>> };
  const tagsFile = () => path.join(sharedDataDir(), "ticker-tags.json");
  const TAG_COL_ID = /^c_[a-z0-9]{3,24}$/;
  const TAG_KEY = /^[A-Za-z0-9.*^=_/ &'-]{1,32}$/;
  const TAG_MAX_COLUMNS = 50;
  function loadTags(): TagStore {
    try {
      if (!fs.existsSync(tagsFile())) return { columns: [], values: {} };
      const j = readJSON(tagsFile());
      const columns = Array.isArray(j?.columns) ? j.columns.filter((c: any) => c && TAG_COL_ID.test(String(c.id))) : [];
      const values = j?.values && typeof j.values === "object" && !Array.isArray(j.values) ? j.values : {};
      return { columns, values };
    } catch {
      return { columns: [], values: {} };
    }
  }
  function saveTags(store: TagStore): void {
    const tmp = tagsFile() + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1));
    fs.renameSync(tmp, tagsFile());
  }
  function backupTags(): void {
    try {
      if (fs.existsSync(tagsFile())) fs.copyFileSync(tagsFile(), tagsFile() + ".bak");
    } catch {
      /* best effort */
    }
  }
  const cleanTagText = (v: unknown, max: number): string =>
    typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
  const cleanTagKey = (v: unknown): string | null => {
    const k = String(v ?? "").trim().toUpperCase();
    return TAG_KEY.test(k) ? k : null;
  };

  app.get("/api/ticker-labels", (_req, res) => {
    res.json(loadTags());
  });

  // Add a column — body { id, name }. Idempotent on id (a retried POST is harmless).
  app.post("/api/ticker-labels/columns", (req, res) => {
    const id = String((req.body as any)?.id ?? "");
    const name = cleanTagText((req.body as any)?.name, 40);
    if (!TAG_COL_ID.test(id) || !name) return res.status(400).json({ error: "Need a column id and a name" });
    const store = loadTags();
    const hit = store.columns.find((c) => c.id === id);
    if (hit) hit.name = name;
    else {
      if (store.columns.length >= TAG_MAX_COLUMNS) return res.status(400).json({ error: `At most ${TAG_MAX_COLUMNS} tag columns` });
      store.columns.push({ id, name, createdAt: Date.now() });
    }
    saveTags(store);
    res.json(store);
  });

  // Rename — body { name }.
  app.post("/api/ticker-labels/columns/:id", (req, res) => {
    const id = String(req.params.id);
    const name = cleanTagText((req.body as any)?.name, 40);
    const store = loadTags();
    const col = store.columns.find((c) => c.id === id);
    if (!col) return res.status(404).json({ error: "No such tag column" });
    if (!name) return res.status(400).json({ error: "Need a name" });
    col.name = name;
    saveTags(store);
    res.json(store);
  });

  // Remove a column and its values (the file is snapshotted to .bak first).
  app.post("/api/ticker-labels/columns/:id/delete", (req, res) => {
    const id = String(req.params.id);
    const store = loadTags();
    if (!store.columns.some((c) => c.id === id) && !store.values[id]) return res.json(store);
    backupTags();
    store.columns = store.columns.filter((c) => c.id !== id);
    delete store.values[id];
    saveTags(store);
    res.json(store);
  });

  // Set one company's value — body { column, key, value }. Empty value clears it.
  app.post("/api/ticker-labels/values", (req, res) => {
    const b = (req.body ?? {}) as any;
    const column = String(b.column ?? "");
    const key = cleanTagKey(b.key);
    const value = cleanTagText(b.value, 60);
    if (!TAG_COL_ID.test(column) || !key) return res.status(400).json({ error: "Need a column and a ticker" });
    const store = loadTags();
    if (!store.columns.some((c) => c.id === column)) return res.status(404).json({ error: "No such tag column" });
    const col = (store.values[column] ??= {});
    if (value) col[key] = value;
    else delete col[key];
    saveTags(store);
    res.json({ ok: true });
  });

  // Set (or clear) one value on many companies — body { column, keys[], value }. A merge.
  app.post("/api/ticker-labels/values/_bulk", (req, res) => {
    const b = (req.body ?? {}) as any;
    const column = String(b.column ?? "");
    const value = cleanTagText(b.value, 60);
    const keys = (Array.isArray(b.keys) ? b.keys : []).map(cleanTagKey).filter((k: string | null): k is string => !!k).slice(0, 20000);
    if (!TAG_COL_ID.test(column) || keys.length === 0) return res.status(400).json({ error: "Need a column and tickers" });
    const store = loadTags();
    if (!store.columns.some((c) => c.id === column)) return res.status(404).json({ error: "No such tag column" });
    const col = (store.values[column] ??= {});
    for (const k of keys) {
      if (value) col[k] = value;
      else delete col[k];
    }
    saveTags(store);
    res.json({ ok: true, count: keys.length });
  });

  // ── Excluded (hidden) tickers — persisted server-side so they're shared
  // across devices/browsers. Stored per namespace ("workbook", "global") in
  // modeDataDir()/excluded-tickers.json (the mounted volume → survives recreate).
  const excludedFile = () => path.join(modeDataDir(), "excluded-tickers.json");
  function loadExcluded(): Record<string, string[]> {
    try {
      if (!fs.existsSync(excludedFile())) return {};
      const j = readJSON(excludedFile());
      return j && typeof j === "object" && !Array.isArray(j) ? j : {};
    } catch {
      return {};
    }
  }
  function saveExcluded(map: Record<string, string[]>): void {
    fs.writeFileSync(excludedFile(), JSON.stringify(map, null, 2));
  }

  app.get("/api/excluded-tickers/:namespace", (req, res) => {
    const ns = String(req.params.namespace);
    res.json({ tickers: loadExcluded()[ns] ?? [] });
  });
  // Clear all for a namespace. Registered before :ticker so "_clear" isn't read as a ticker.
  app.post("/api/excluded-tickers/:namespace/_clear", (req, res) => {
    const ns = String(req.params.namespace);
    const map = loadExcluded();
    map[ns] = [];
    saveExcluded(map);
    res.json({});
  });
  // Bulk add — one write for many tickers (used by the Universe "Hide off-filter"
  // action). Body: { tickers: string[] }. Returns the full updated list. MUST be
  // registered before the "/:namespace/:ticker" catch-all or "_bulk" is captured
  // as a ticker name.
  app.post("/api/excluded-tickers/:namespace/_bulk", (req, res) => {
    const ns = String(req.params.namespace);
    const incoming = Array.isArray((req.body as any)?.tickers)
      ? ((req.body as any).tickers as unknown[]).map((t) => String(t).toUpperCase()).filter(Boolean)
      : [];
    const map = loadExcluded();
    map[ns] = [...new Set([...(map[ns] ?? []), ...incoming])];
    saveExcluded(map);
    res.json({ tickers: map[ns] });
  });
  app.post("/api/excluded-tickers/:namespace/:ticker/delete", (req, res) => {
    const ns = String(req.params.namespace);
    const t = String(req.params.ticker).toUpperCase();
    const map = loadExcluded();
    map[ns] = (map[ns] ?? []).filter((x) => x !== t);
    saveExcluded(map);
    res.json({});
  });
  app.post("/api/excluded-tickers/:namespace/:ticker", (req, res) => {
    const ns = String(req.params.namespace);
    const t = String(req.params.ticker).toUpperCase();
    const map = loadExcluded();
    map[ns] = [...new Set([...(map[ns] ?? []), t])];
    saveExcluded(map);
    res.json({});
  });

  // ── Baskets and lists (server/lists, docs/valuation-alerts-and-lists-plan.md L1): one id-keyed array in
  // sharedDataDir()/baskets.json (the mounted volume: survives recreate; in the deploy's backup). /api/baskets answers
  // as it always did; /api/lists adds each list's pairs, Discord on/off and kind, and its members' alert symbols.
  // L2 (server/lists/copy.ts): the alert app's copy of every list and the Book's three, written a few seconds after a
  // save, a minute after start and every 15 minutes (production only, unless LISTS_COPY=1); GET /api/lists/copy
  // (counts) and POST /api/lists/:id/webhook (kept in the alert app, answers only whether one is set).
  {
    const { registerListRoutes, listsFile } = await import("./lists");
    const { ListsCopy, registerListCopyRoutes, setActiveCopy, bookLists, readBookSwitches, isBookListId, BOOK_PREF_KEY, BOOK_SWITCH_KEY } = await import("./lists/copy");
    const { autoBasketDefs, autoLists, readAutoSwitches, tagStoreOf, AUTO_SWITCH_KEY } = await import("./lists/auto");
    const { alertSymbols } = await import("./stockAlerts/vizActions/alert-symbols");
    const { alertSymbolFor } = await import("./stockAlerts/vizActions/breadth-symbols");
    const { alertClient } = await import("./stockAlerts/channel");
    const { liveGlobalUniverse: liveUniverse } = await import("./universeSync");
    const copyOn = process.env.NODE_ENV === "production" || process.env.LISTS_COPY === "1";
    // The auto baskets as lists (server/lists/auto.ts): the browser's rule on the server's own files, for the active
    // data mode. A file that is there but can't be read throws, with a fixed reason (a JSON error quotes the file, and
    // the reason reaches the copy's status): the copy then keeps the alert app's auto lists rather than delete them.
    const readAutoFile = (what: string, file: string): unknown => {
      if (!fs.existsSync(file)) return null;
      try { return readJSON(file); } catch { throw new Error(`${what} can't be read`); }
    };
    const autoListsNow = async () => {
      const mode = getActiveMode();
      const defs = await autoBasketDefs({
        workbook: () => { const j = readAutoFile("the workbook's tickers file", path.join(modeDataDir(), "tickers.json")); return Array.isArray(j) ? j : []; },
        hidden: () => loadExcluded().workbook ?? [],
        overrides: () => loadClassOverrides(),
        globalRecords: async () => {
          try { return (await liveUniverse(isDataMode(mode) ? mode : "bloomberg")).records; } catch { throw new Error("the Global Universe can't be read"); }
        },
        tags: () => tagStoreOf(readAutoFile("the tag file", tagsFile())),
      });
      return autoLists(defs, readAutoSwitches(storage.getPref(AUTO_SWITCH_KEY)));
    };
    const copy = new ListsCopy({
      file: () => listsFile(sharedDataDir()),
      readPref: (key) => storage.getPref(key),
      knownSymbols: () => alertSymbols(),
      symbolFor: (ticker, known) => alertSymbolFor(ticker, known),
      client: alertClient,
      auto: autoListsNow,
    });
    if (copyOn) { setActiveCopy(copy); copy.start(); }
    registerListRoutes(app, {
      file: () => listsFile(sharedDataDir()),
      activeMode: () => getActiveMode(),
      isMode: (m) => isDataMode(m),
      knownSymbols: () => alertSymbols(),
      symbolFor: (ticker, known) => alertSymbolFor(ticker, known),
      onChange: () => { if (copyOn) copy.soon(); },
      // L4: the Book's three on the Lists page, with their Discord switches (the pref BOOK_SWITCH_KEY).
      book: {
        lists: () => {
          let book: unknown = undefined;
          try { const raw = storage.getPref(BOOK_PREF_KEY); book = raw === undefined ? undefined : JSON.parse(raw); } catch { book = undefined; }
          return bookLists(book, readBookSwitches(storage.getPref(BOOK_SWITCH_KEY)));
        },
        isBookId: (id) => isBookListId(id),
        setEnabled: (id, enabled) => {
          const next = { ...readBookSwitches(storage.getPref(BOOK_SWITCH_KEY)), [id]: enabled };
          storage.setPref(BOOK_SWITCH_KEY, JSON.stringify(next));
        },
      },
      // The auto baskets, read-only, with their Discord switches (the pref AUTO_SWITCH_KEY; a switch turned off is
      // dropped, so the pref holds only the ones on).
      auto: {
        lists: autoListsNow,
        setEnabled: (id, enabled) => {
          const next = readAutoSwitches(storage.getPref(AUTO_SWITCH_KEY));
          if (enabled) next[id] = true;
          else delete next[id];
          storage.setPref(AUTO_SWITCH_KEY, JSON.stringify(next));
        },
      },
    });
    registerListCopyRoutes(app, copy, copyOn, alertClient);
    // L3: the import of the alert app's portfolios (POST /api/lists/import-portfolios { dryRun }; GET = the dry run)
    // and "Lists that look the same" (GET /api/lists/similar, POST /api/lists/merge, /api/lists/keep-both).
    const { registerListImportRoutes, alertPortfoliosFrom, spellingRule } = await import("./lists/import");
    const { registerListReviewRoutes } = await import("./lists/similar");
    const { liveGlobalUniverse, currentListings } = await import("./universeSync");
    registerListImportRoutes(app, {
      file: () => listsFile(sharedDataDir()),
      activeMode: () => getActiveMode(),
      portfolios: async () => {
        const [rows, digests] = await Promise.all([alertClient.listPortfolios({}), alertClient.getListDigests({})]);
        return alertPortfoliosFrom(rows.portfolios ?? [], digests.lists ?? []);
      },
      spelling: async () => {
        const mode = getActiveMode();
        const [known, listings, gu] = await Promise.all([alertSymbols(), currentListings(), liveGlobalUniverse(isDataMode(mode) ? mode : "bloomberg")]);
        if (gu.basis !== "live") throw new Error(`the Global Universe isn't joined with the alert app's listings now (${gu.error ?? "file only"})`);
        return spellingRule({ listings, universe: gu.records, symbolFor: (t) => alertSymbolFor(t, known).symbol });
      },
      adopt: (ids) => alertClient.adoptPortfolios({ ids }),
      exclusive: (fn) => copy.exclusive(fn),
      afterImport: copyOn ? async () => {
        await copy.sync();
        if (copy.lastWrite && !copy.lastWrite.ok) throw new Error(copy.lastWrite.error ?? "the write failed");
      } : undefined,
    });
    registerListReviewRoutes(app, { file: () => listsFile(sharedDataDir()), onChange: () => { if (copyOn) copy.soon(); } });
  }

  // ════════════════════════════════════════════════════════════════════════
  // Reconstructed endpoints used by the rebuilt client (optimizer / workbook /
  // performance / baskets / peer-relative pages). These read the same data
  // layer as the rest of the file: modeDataDir()/tickers/<TICKER>.json (RLE-encoded
  // metrics, decoded via decodeMetricToMap) + modeDataDir()/tickers.json metadata +
  // getDates(). When per-ticker series files are absent (metadata-only deploy)
  // they return a correct empty-but-valid shape instead of crashing — mirroring
  // how /api/scatter and /api/batch-performance already behave.
  //
  // NONE of these existed in stale-source/server/routes.ts (it has the same
  // route set as this file), so all are written from the client call-site
  // shapes in reit-viz/client/src/lib/{fetchWorkbookSeriesForTicker,
  // fetchWorkbookData,fetchTickerOHLCV,fetchPeerRelative,globalUniverse,
  // fetchPerfData,basketOhlc,optimizerInputSeries}.ts.
  // ════════════════════════════════════════════════════════════════════════

  // Read + decode a single ticker's raw metric file. Returns null if missing.
  function readTickerRaw(symbol: string): Record<string, any> | null {
    const fp = path.join(modeDataDir(), "tickers", `${symbol.toUpperCase()}.json`);
    if (!fs.existsSync(fp)) return null;
    try {
      return readJSON(fp);
    } catch {
      return null;
    }
  }

  // Build full-length parallel arrays (one entry per date index) for a metric,
  // carrying forward the last seen value? No — we keep exact-date values and
  // leave gaps as null. Callers that need price candles use buildOHLCBars.
  function metricToFullArray(encoded: any, n: number): (number | null)[] {
    const map = decodeMetricToMap(encoded || []);
    const arr: (number | null)[] = new Array(n).fill(null);
    for (const [idx, val] of map.entries()) {
      if (idx >= 0 && idx < n) arr[idx] = val;
    }
    return arr;
  }

  // Build compact OHLCV bars for a ticker (only dates that have a close).
  function buildOHLCBars(raw: Record<string, any>, dates: string[]) {
    const close = decodeMetricToMap(raw.close || []);
    const open = decodeMetricToMap(raw.open || []);
    const high = decodeMetricToMap(raw.high || []);
    const low = decodeMetricToMap(raw.low || []);
    const vol = decodeMetricToMap(raw.volume || raw.Volume || []);
    const bars: {
      date: string; open: number; high: number; low: number; close: number; volume: number;
    }[] = [];
    for (let i = 0; i < dates.length; i++) {
      const c = close.get(i);
      if (c === undefined) continue;
      bars.push({
        date: dates[i],
        open: open.get(i) ?? c,
        high: high.get(i) ?? c,
        low: low.get(i) ?? c,
        close: c,
        volume: vol.get(i) ?? 0,
      });
    }
    return bars;
  }

  // ── GET /api/workbook/series — metric/price series for one ticker ──
  // Query: ticker, metric?, series?, kind?
  // Returns { closes, highs, lows, opens, volumes, priceDates, metric? }.
  // When `metric` (or series=<metricName>) is a non-price metric, `closes`
  // carries that metric's values (so the optimizer treats it as the input
  // series); highs/lows/opens mirror it. Otherwise returns raw OHLC.
  app.get("/api/workbook/series", (req, res) => {
    try {
      const ticker = String(req.query.ticker || "").toUpperCase();
      if (!ticker) return res.status(400).json({ error: "ticker required" });
      const metric = (req.query.metric as string) || undefined;
      const seriesParam = (req.query.series as string) || undefined;
      const dates = getDates();
      const raw = readTickerRaw(ticker);
      const empty = { closes: [], highs: [], lows: [], opens: [], volumes: [], priceDates: [], metric };
      if (!raw) return res.json(empty);

      const priceLike = (s?: string) => !s || ["close", "open", "high", "low", "price"].includes(s.toLowerCase());
      const requested = metric || (seriesParam && !priceLike(seriesParam) ? seriesParam : undefined);

      if (requested && raw[requested]) {
        // Non-price metric: emit only the dates that actually have a value, so
        // the optimizer gets a clean series with aligned priceDates.
        const map = decodeMetricToMap(raw[requested]);
        const idxs = [...map.keys()].sort((a, b) => a - b);
        const vals = idxs.map((i) => map.get(i)!);
        const pdates = idxs.map((i) => dates[i]).filter((d) => d !== undefined);
        return res.json({
          closes: vals, highs: vals, lows: vals, opens: vals,
          volumes: new Array(vals.length).fill(0),
          priceDates: pdates, metric: requested,
        });
      }

      // Default: OHLCV from price candles.
      const bars = buildOHLCBars(raw, dates);
      return res.json({
        closes: bars.map((b) => b.close),
        highs: bars.map((b) => b.high),
        lows: bars.map((b) => b.low),
        opens: bars.map((b) => b.open),
        volumes: bars.map((b) => b.volume),
        priceDates: bars.map((b) => b.date),
        metric,
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "workbook/series failed" });
    }
  });

  // ── GET /api/workbook/data — full workbook data for one ticker ──
  // Query: ticker, start?, end?
  // Returns { ticker, dates, opens, highs, lows, closes, volumes, metrics }.
  app.get("/api/workbook/data", (req, res) => {
    try {
      const ticker = String(req.query.ticker || "").toUpperCase();
      if (!ticker) return res.status(400).json({ error: "ticker required" });
      const start = (req.query.start as string) || undefined;
      const end = (req.query.end as string) || undefined;
      const dates = getDates();
      const raw = readTickerRaw(ticker);
      if (!raw) {
        return res.json({ ticker, dates: [], opens: [], highs: [], lows: [], closes: [], volumes: [], metrics: {} });
      }

      let bars = buildOHLCBars(raw, dates);
      if (start) bars = bars.filter((b) => b.date >= start);
      if (end) bars = bars.filter((b) => b.date <= end);
      const keepDates = new Set(bars.map((b) => b.date));

      // Decode every non-price metric onto the kept (close-bearing) dates.
      const PRICE_KEYS = new Set(["open", "high", "low", "close", "volume", "Volume"]);
      const metrics: Record<string, (number | null)[]> = {};
      for (const key of Object.keys(raw)) {
        if (PRICE_KEYS.has(key)) continue;
        const map = decodeMetricToMap(raw[key]);
        metrics[key] = bars.map((b, i) => {
          const di = dates.indexOf(b.date);
          return di >= 0 && map.has(di) ? map.get(di)! : null;
        });
      }

      res.json({
        ticker,
        dates: bars.map((b) => b.date),
        opens: bars.map((b) => b.open),
        highs: bars.map((b) => b.high),
        lows: bars.map((b) => b.low),
        closes: bars.map((b) => b.close),
        volumes: bars.map((b) => b.volume),
        metrics,
      });
      void keepDates;
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "workbook/data failed" });
    }
  });

  // ── GET /api/ohlcv — OHLCV bars for one ticker ──
  // Query: ticker, freq? (daily|weekly|monthly)
  // Returns array of { date, open, high, low, close, volume }.
  app.get("/api/ohlcv", (req, res) => {
    try {
      const ticker = String(req.query.ticker || "").toUpperCase();
      if (!ticker) return res.status(400).json({ error: "ticker required" });
      const freq = (req.query.freq as string) || "daily";
      const dates = getDates();
      const raw = readTickerRaw(ticker);
      if (!raw) return res.json([]);

      let bars = buildOHLCBars(raw, dates);

      if (freq === "weekly" || freq === "monthly") {
        // Aggregate by ISO-year+week (weekly) or year+month (monthly).
        const keyOf = (d: string) => {
          if (freq === "monthly") return d.slice(0, 7); // YYYY-MM
          const dt = new Date(d + "T00:00:00Z");
          // ISO week key
          const tmp = new Date(dt);
          tmp.setUTCDate(tmp.getUTCDate() + 4 - (tmp.getUTCDay() || 7));
          const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
          const week = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
          return `${tmp.getUTCFullYear()}-W${week}`;
        };
        const groups = new Map<string, typeof bars>();
        for (const b of bars) {
          const k = keyOf(b.date);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k)!.push(b);
        }
        const agg: typeof bars = [];
        for (const grp of groups.values()) {
          if (!grp.length) continue;
          agg.push({
            date: grp[grp.length - 1].date,
            open: grp[0].open,
            high: Math.max(...grp.map((g) => g.high)),
            low: Math.min(...grp.map((g) => g.low)),
            close: grp[grp.length - 1].close,
            volume: grp.reduce((s, g) => s + (g.volume || 0), 0),
          });
        }
        agg.sort((a, b) => a.date.localeCompare(b.date));
        bars = agg;
      }

      res.json(bars);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "ohlcv failed" });
    }
  });

  // ── GET /api/peer-relative — a ticker's metric vs its peer group ──
  // Query: ticker, dimension, peerClass, metric, aggregation? (median|mean)
  // Returns { targetSeries: (number|null)[], groupSeries: (number|null)[], dates }.
  // Both series are full-length parallel arrays indexed by the dates array.
  /** A name's metric and its peer group's, day by day on the global date axis: the peers are the names sharing its
   *  `dimension` value (`peerClass`, else its own), the name itself left out. /api/peer-relative answers this, and
   *  the relative-value verdict reads it twice (valuation, growth). */
  function peerRelativeSeries(ticker: string, dimension: string, peerClass: string, metric: string, aggregation: string) {
    const dates = getDates();
    const n = dates.length;

    const tickersMeta: any[] = (() => {
      try { return readTickersMeta(); } catch { return []; }
    })();
    const metaByTicker = new Map(tickersMeta.map((t: any) => [t.ticker, t]));

    // Resolve the peer group: all tickers sharing the same classification value.
    const selfMeta = metaByTicker.get(ticker);
    const classValue = peerClass || (selfMeta ? selfMeta[dimension] : "");
    const peers = tickersMeta
      .filter((t: any) => classValue && t[dimension] === classValue)
      .map((t: any) => t.ticker);

    // Target ticker series (full-length).
    const targetRaw = readTickerRaw(ticker);
    // encodedMetric: stored series OR a computed-on-read one (Sales LTM YoY%,
    // HV nD… — shared/derivedMetrics), so derived growth/valuation picks load.
    const targetEnc = targetRaw ? encodedMetric(targetRaw, metric, ticker) : undefined;
    const targetSeries: (number | null)[] = targetEnc
      ? metricToFullArray(targetEnc, n)
      : new Array(n).fill(null);

    // Peer aggregate per date index.
    const perIdx: number[][] = [];
    for (const peer of peers) {
      if (peer === ticker) continue;
      const raw = readTickerRaw(peer);
      const enc = raw ? encodedMetric(raw, metric, peer) : undefined;
      if (!enc) continue;
      const map = decodeMetricToMap(enc);
      for (const [idx, val] of map.entries()) {
        if (idx < 0 || idx >= n) continue;
        (perIdx[idx] ||= []).push(val);
      }
    }
    const groupSeries: (number | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const vals = perIdx[i];
      if (!vals || !vals.length) continue;
      if (aggregation === "mean") {
        groupSeries[i] = vals.reduce((s, v) => s + v, 0) / vals.length;
      } else {
        const sorted = [...vals].sort((a, b) => a - b);
        const m = sorted.length;
        groupSeries[i] = m % 2 ? sorted[(m - 1) / 2] : (sorted[m / 2 - 1] + sorted[m / 2]) / 2;
      }
    }
    return { targetSeries, groupSeries, dates, peerClass: classValue as string, n: peers.length };
  }
  app.get("/api/peer-relative", (req, res) => {
    try {
      const ticker = String(req.query.ticker || "").toUpperCase();
      const dimension = String(req.query.dimension || "subindustry");
      const peerClass = String(req.query.peerClass || "");
      const metric = String(req.query.metric || "");
      const aggregation = String(req.query.aggregation || "median");
      if (!ticker || !metric) {
        return res.status(400).json({ error: "ticker and metric required" });
      }
      res.json(peerRelativeSeries(ticker, dimension, peerClass, metric, aggregation));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "peer-relative failed" });
    }
  });

  // ── GET /api/global-universe/live — the Global Universe joined with the alert
  // app's listings (server/universeSync.ts, docs/universe-sync-plan.md): file rows
  // with `alertSymbol`, `listed: false` for the ones the alert database dropped,
  // plus its stock listings no file row covers. ?mode= picks the data mode's file.
  app.get("/api/global-universe/live", async (req, res) => {
    try {
      const mode = isDataMode(req.query.mode) ? req.query.mode : getActiveMode();
      const { liveGlobalUniverseJson } = await import("./universeSync");
      res.type("application/json").set("Cache-Control", "no-store").send(await liveGlobalUniverseJson(mode));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "global-universe/live failed" });
    }
  });

  // ── GET /api/universe-sync — the sync report the check reads: the join's
  // counts and lists, and every alert listing with no daily bar. Reads only.
  app.get("/api/universe-sync", async (req, res) => {
    try {
      const mode = isDataMode(req.query.mode) ? req.query.mode : getActiveMode();
      const { universeSyncReport } = await import("./universeSync");
      res.set("Cache-Control", "no-store").json(await universeSyncReport(mode));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "universe-sync failed" });
    }
  });

  // ── GET /api/global-universe — ticker universe list ──
  // Returns the tickers.json metadata array (client also accepts {records}).
  app.get("/api/global-universe", (_req, res) => {
    try {
      // RAW on purpose: this is a fallback source for the raw global dataset, which the
      // client layers overrides onto itself (lib/classOverrideApply effectiveGlobalRows).
      const tickersMeta: any[] = readTickersMetaRaw();
      const records = tickersMeta.map((t: any) => ({
        ticker: t.ticker,
        name: t.name ?? "",
        economy: t.economy ?? "",
        sector: t.sector ?? "",
        subsector: t.subsector ?? "",
        industryGroup: t.industryGroup ?? "",
        industry: t.industry ?? "",
        subindustry: t.subindustry ?? "",
        ...t,
      }));
      res.json(records);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "global-universe failed" });
    }
  });

  // Shared performance helpers: server/perfCore.ts.

  // ── GET /api/performance/seasonal-path — one window's day-by-day path ──
  // Query: ticker, start (MM-DD), days. Returns shared/seasonalScan SeasonalPaths:
  // every finished year's cumulative return through the window + this year's
  // open occurrence. Workbook names use workbook closes (same as the scan);
  // others fall back to cached / fetched Yahoo closes (same as the group route).
  app.get("/api/performance/seasonal-path", async (req, res) => {
    try {
      const ticker = String(req.query.ticker ?? "").trim();
      const start = String(req.query.start ?? "");
      const days = parseInt(String(req.query.days ?? ""), 10);
      if (!ticker || !/^\d{2}-\d{2}$/.test(start) || !Number.isFinite(days) || days < 1 || days > 366) {
        return res.status(400).json({ error: "Query needs ticker, start=MM-DD, days=1..366" });
      }
      // metric / change (docs/metric-expansion-plan.md §1.1): absent = price.
      const pm = perfMetricParams(req.query as Record<string, unknown>);
      let closeMap: Map<number, number> | null = null;
      let dates: string[] = [];
      const file = path.join(modeDataDir(), "tickers", `${ticker.replace(/[^\w.\-^=]/g, "")}.json`);
      if (fs.existsSync(file)) {
        const raw = readJSON(file);
        const enc = raw ? seriesFor(raw, pm.metric, ticker) : undefined;
        if (enc) { closeMap = decodeMetricToMap(enc); dates = getDates(); }
      }
      // Off-universe / Yahoo names have price only: never a silent fallback to price.
      if (!closeMap && !pm.isPrice) return res.status(404).json({ error: `No ${pm.metric} for ${ticker}`, noMetric: true });
      if (!closeMap) {
        const { readCachedPrices } = await import("./yahooPrices");
        const y = readCachedPrices(ticker.toUpperCase()) ?? (await fetchYahooPricesPaced(ticker.toUpperCase()).catch(() => null));
        const own = y ? yahooOwnCloses(y) : null;
        if (own) { closeMap = own.closeMap; dates = own.dates; }
      }
      if (!closeMap || !dates.length) return res.status(404).json({ error: `No closes for ${ticker}` });
      ({ closeMap, dates } = pm.bars(closeMap, dates));
      const { years, asOf, returnFor } = seasonalPricing(closeMap, dates, pm.cs);
      res.json({ ticker, ...seasonalWindowPaths(years, returnFor, start, days, asOf || undefined) });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "seasonal-path failed" });
    }
  });

  // ── POST /api/performance/group — the same rows for explicit tickers ──
  // Body: { view: "periods"|"monthly"|"seasonal", tickers, start?, end?, touch?,
  // minDays?, maxDays? } → { rows, missing, pending }. Names outside the workbook
  // run on Yahoo closes and their own calendar. Those are price return (split-
  // adjusted, no dividends), like workbook closes, so a group table compares like
  // with like. Peer-relative monthly columns stay blank here: the peer set is
  // workbook subindustries.
  const PERF_GROUP_COLD_BUDGET_MS = 6_000;
  app.post("/api/performance/group", async (req, res) => {
    try {
      const { view, tickers, start, end } = req.body as Record<string, any>;
      if (!Array.isArray(tickers) || !tickers.length) return res.status(400).json({ error: "Body must include tickers: string[]" });
      const touch = Number.isFinite(Number(req.body.touch)) ? Number(req.body.touch) : 3;
      // Group seasonal rows: the page's scan settings (minYears was fixed at 5 before).
      const seasonalOpts = parseSeasonalOpts(req.body, { minDays: 5, maxDays: 30 });
      const { readCachedPrices } = await import("./yahooPrices");
      // metric / change (docs/metric-expansion-plan.md §1.1): absent = price on Yahoo closes.
      const pm = perfMetricParams(req.body as Record<string, unknown>);
      const rows: any[] = [];
      const missing: string[] = [];
      const fillOwn = (sym: string, dailyMap: Map<number, number>, dailyDates: string[]) => {
        const { closeMap, dates } = pm.bars(dailyMap, dailyDates);
        const row: any = { ticker: sym, yearsOfData: 0 };
        if (view === "monthly") {
          for (const mo of PERF_MONTHS) { row[mo] = null; row[`${mo}Win`] = null; row[`${mo}Med`] = null; row[`${mo}Rel`] = null; row[`${mo}RelMed`] = null; row[`${mo}Hit`] = null; }
          perfFillMonthlyRow(row, perfMonthStats(closeMap, dates, pm.cs), undefined, touch);
        } else if (view === "seasonal") {
          row.bullish = [];
          row.bearish = [];
          perfFillSeasonalRow(row, closeMap, dates, seasonalOpts, pm.cs);
        } else {
          Object.assign(row, { "1W": null, "1M": null, "3M": null, "6M": null, "12M": null, custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null });
          perfFillPeriodRow(row, closeMap, dates, perfPeriodContext(dates, start, end), pm.cs);
          perfDropSubBarPeriods(row, pm.bar);
        }
        rows.push(row);
      };
      if (!pm.isPrice) {
        // A non-price metric reads workbook series on the global date axis. Names
        // outside the workbook have price only → listed in `noMetric` (and `missing`).
        const dates = getDates();
        const noMetric: string[] = [];
        let n = 0;
        for (const raw of (tickers as unknown[]).slice(0, 100)) {
          const sym = String(raw).toUpperCase();
          if (++n % 10 === 0) await yieldToLoop();
          const file = path.join(modeDataDir(), "tickers", `${sym.replace(/[^\w.\-^=]/g, "")}.json`);
          let enc: (number | string)[] | undefined;
          try { if (dates.length && fs.existsSync(file)) enc = seriesFor(readJSON(file), pm.metric, sym); } catch { /* unreadable → no metric */ }
          if (!enc) { noMetric.push(sym); missing.push(sym); continue; }
          fillOwn(sym, decodeMetricToMap(enc), dates);
        }
        return res.json({ rows, missing, pending: [], noMetric });
      }
      const fill = (sym: string, y: YahooPriceData | null) => {
        const own = y ? yahooOwnCloses(y) : null;
        if (!own) { missing.push(sym); return; }
        fillOwn(sym, own.closeMap, own.dates);
      };
      const waiting = new Set<string>();
      const cold: Promise<void>[] = [];
      let seen = 0;
      for (const raw of (tickers as unknown[]).slice(0, 100)) {
        const sym = String(raw).toUpperCase();
        if (++seen % 10 === 0) await yieldToLoop();
        const cached = readCachedPrices(sym);
        if (cached?.dates?.length) { fill(sym, cached); continue; }
        waiting.add(sym);
        cold.push(fetchYahooPricesPaced(sym).then(
          (y) => { if (waiting.delete(sym)) fill(sym, y); },
          () => { if (waiting.delete(sym)) missing.push(sym); },
        ));
      }
      if (cold.length) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.all(cold),
          new Promise<void>((r) => { timer = setTimeout(r, PERF_GROUP_COLD_BUDGET_MS); }),
        ]);
        clearTimeout(timer);
      }
      const pending = [...waiting];
      waiting.clear();
      res.json({ rows, missing, pending });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "performance group failed" });
    }
  });

  // ── Macro regimes (docs/macro-regimes-plan.md R1) ──
  // GET  /api/performance/regimes/known?driver=&transform=  → the driver's values, each dated by when it became public
  // GET  /api/performance/regimes?spec=<json>               → per workbook name: returns in each state, abs + vs subindustry
  // POST /api/performance/regimes/sensitivity {spec, tickers?, ticker?} → spread grid over two parameters
  // Engine: shared/macroRegimes.ts (the page runs the same code for baskets, pairs and Yahoo names).
  const regimeToday = () => new Date().toISOString().slice(0, 10);
  class RegimeInputError extends Error {}
  /** Custom drivers (R2): label / freq / unit come from the server's catalog, never the client. */
  async function resolveRegimeSpec(spec: RegimeSpec): Promise<RegimeSpec> {
    if (spec.driver !== "CUSTOM" || !spec.custom) return spec;
    const c = spec.custom;
    if (c.kind === "fred") {
      const meta: any = FRED_SERIES[c.id] ?? COMPUTED_SERIES[c.id];
      if (!meta) throw new RegimeInputError(`${c.id} is not in the macro catalog`);
      const freq = FRED_SERIES[c.id]?.freq ?? FRED_SERIES[COMPUTED_SERIES[c.id]?.seriesA]?.freq ?? "D";
      return normalizeRegimeSpec({ ...spec, custom: { ...c, label: meta.label, unit: meta.unit, freq: (["D", "W", "M", "Q"].includes(freq) ? freq : "D") as any } });
    }
    return normalizeRegimeSpec({ ...spec, custom: { ...c, label: c.id, unit: "", freq: "D" } });
  }
  async function regimeCustomSeries(spec: RegimeSpec): Promise<RegimeRawPoint[]> {
    const c = spec.custom!;
    if (c.kind === "fred") {
      if (FRED_SERIES[c.id]) return getMacroSeries(c.id);
      const cs = COMPUTED_SERIES[c.id];
      return computeSpread(await getMacroSeries(cs.seriesA), await getMacroSeries(cs.seriesB));
    }
    // Ticker: workbook closes first, else Yahoo.
    const u = await loadRegimeUniverse();
    const k = u.rows.findIndex((r) => r.ticker === c.id);
    if (k >= 0) {
      const out: RegimeRawPoint[] = [];
      u.closes[k].forEach((v, i) => { if (v > 0) out.push({ time: u.dates[i], value: v }); });
      if (out.length > 250) return out;
    }
    const { readCachedPrices } = await import("./yahooPrices");
    let y: YahooPriceData | null = readCachedPrices(c.id);
    if (!y?.dates?.length) y = await fetchYahooPricesPaced(c.id).catch(() => null);
    const own = y ? yahooOwnCloses(y) : null;
    if (!own) throw new RegimeInputError(`No price history for ${c.id}`);
    const out: RegimeRawPoint[] = [];
    for (const [i, v] of own.closeMap) if (i < own.dates.length && v > 0) out.push({ time: own.dates[i], value: v });
    return out.sort((a, b) => (a.time < b.time ? -1 : 1));
  }
  async function regimeKnownFor(spec: RegimeSpec): Promise<KnownPoint[]> {
    const raw: Record<string, RegimeRawPoint[]> = {};
    if (spec.driver === "CUSTOM" && spec.custom) raw[spec.custom.id] = await regimeCustomSeries(spec);
    else for (const id of regimeDriverOf(spec).fred) raw[id] = await getMacroSeries(id);
    return buildRegimeKnown(spec, raw, macroEventsJson as Record<string, string[]>);
  }
  const regimeErr = (res: any, e: any, what: string) => res.status(e instanceof RegimeInputError ? 400 : 500).json({ error: e?.message || what });
  function parseRegimeSpec(v: unknown): RegimeSpec {
    let o: any = v;
    if (typeof v === "string") { try { o = JSON.parse(v); } catch { o = {}; } }
    return normalizeRegimeSpec(o && typeof o === "object" ? o : {});
  }
  // Workbook closes as daily returns + subindustry excess, built once per data version.
  // `metric` (docs/metric-expansion-plan.md §1.1): another stored series in place of the
  // close, one cached universe per metric + change rule (price + a few). M2: % change
  // compounds as for price; LEVEL change (yields in bp, spreads …) sums (b − a) × scale
  // (shared/macroRegimes OutcomeChange), keeping values ≤ 0.
  type RegimeUniverse = { sig: string; dates: string[]; rows: any[]; closes: Float64Array[]; ret: Float64Array[]; excess: (Float64Array | null)[]; change: ChangeSpec };
  const regimeUniverses = new Map<string, RegimeUniverse>();
  const REGIME_UNIVERSE_MAX = 4;
  async function loadRegimeUniverse(metric = "close", cs: ChangeSpec = PRICE_CHANGE, bar: BarMode = "daily"): Promise<RegimeUniverse> {
    const tickerDir = path.join(modeDataDir(), "tickers");
    const files = fs.existsSync(tickerDir) ? fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json")) : [];
    const daily = getDates();
    // Weekly / monthly bars (shared/barMode): the same universe on period-end closes.
    const dates = bar === "daily" ? daily : perfAxis(daily, bar).dates;
    const sig = `${modeDataDir()}|${daily.length}|${tickerDataSignature(tickerDir, files, true)}`; // rows carry subindustry excess
    const isPrice = metric === "close";
    const level = !isPrice && cs.mode === "level";
    // Price keeps its old cache key ("close"); bar modes add a suffix.
    const ukey = (isPrice ? metric : `${metric}|${cs.mode}|${cs.scale}`) + (bar === "daily" ? "" : `|${bar}`);
    const cached = regimeUniverses.get(ukey);
    if (cached?.sig === sig) return cached;
    const tickersMeta: any[] = (() => { try { return readTickersMeta(); } catch { return []; } })();
    const metaByTicker = new Map(tickersMeta.map((t: any) => [t.ticker, t]));
    const rows: any[] = [], ret: Float64Array[] = [], allCloses: Float64Array[] = [];
    for (const file of files) {
      await yieldToLoop();
      const ticker = file.replace(".json", "");
      const meta = metaByTicker.get(ticker);
      if (!meta) continue;
      const closes = new Float64Array(dates.length).fill(NaN);
      let lastClose: number | null = null;
      let has = false;
      try {
        const raw = readJSON(path.join(tickerDir, file));
        const enc = seriesFor(raw, metric, ticker);
        if (enc) {
          has = true;
          const m = decodeMetricToMap(enc);
          for (const [i, c] of bar === "daily" ? m : coarseIdxMap(m, perfAxis(daily, bar))) if (i < dates.length && (level ? Number.isFinite(c) : c > 0)) { closes[i] = c; lastClose = c; }
        }
      } catch { /* no closes */ }
      rows.push({
        ticker, name: meta.name || "",
        economy: meta.economy || "", sector: meta.sector || "", subsector: meta.subsector || "",
        industryGroup: meta.industryGroup || "", industry: meta.industry || "", subindustry: meta.subindustry || "",
        lastClose,
        ...(isPrice || has ? {} : { noMetric: true }),
      });
      ret.push(dailyReturns(closes, level ? cs : null));
      allCloses.push(closes);
    }
    const excess = peerExcess(ret, rows.map((r) => r.subindustry || null));
    const u: RegimeUniverse = { sig, dates, rows, closes: allCloses, ret, excess, change: isPrice ? PRICE_CHANGE : cs };
    regimeUniverses.delete(ukey);
    regimeUniverses.set(ukey, u);
    while (regimeUniverses.size > REGIME_UNIVERSE_MAX) regimeUniverses.delete(regimeUniverses.keys().next().value!);
    return u;
  }
  /** Regime routes' `metric` / `change` (M2): the same rule as the other Performance
   *  routes — an omitted change = the metric's default (level in bp for yields, % for
   *  multiples); price is always % change. */
  function regimeMetricOf(src: Record<string, unknown> | null | undefined): { metric: string; cs: ChangeSpec; bar: BarMode } {
    const pm = perfMetricParams(src);
    return { metric: pm.metric, cs: pm.cs, bar: pm.bar };
  }
  const regimeUniverseFor = (src: Record<string, unknown> | null | undefined) => { const m = regimeMetricOf(src); return loadRegimeUniverse(m.metric, m.cs, m.bar); };
  /** The engine's outcome rule for a universe: undefined for % (price → byte-identical calls). */
  const regimeOutcome = (u: RegimeUniverse) => (u.change.mode === "level" ? u.change : undefined);

  app.get("/api/performance/regimes/known", async (req, res) => {
    try {
      const spec = await resolveRegimeSpec(parseRegimeSpec(req.query.spec ?? { driver: req.query.driver, transform: req.query.transform }));
      const known = await regimeKnownFor(spec);
      res.json({ spec, driver: spec.driver, transform: spec.transform, label: regimeDriverOf(spec).label, known });
    } catch (e: any) {
      regimeErr(res, e, "regime inputs failed");
    }
  });

  app.get("/api/performance/regimes", cachedScanRoute("/api/performance/regimes", async (req, res) => {
    try {
      const spec = await resolveRegimeSpec(parseRegimeSpec(req.query.spec));
      const spec2 = req.query.spec2 ? await resolveRegimeSpec(parseRegimeSpec(req.query.spec2)) : null;
      const { metric, cs, bar } = regimeMetricOf(req.query as Record<string, unknown>);
      const known = await regimeKnownFor(spec);
      if (!known.length) return res.status(503).json({ error: `No ${regimeDriverOf(spec).label} data on the server yet` });
      const known2 = spec2 ? await regimeKnownFor(spec2) : null;
      if (spec2 && !known2?.length) return res.status(503).json({ error: `No ${regimeDriverOf(spec2).label} data on the server yet` });
      const u = await loadRegimeUniverse(metric, cs, bar);
      const oc = regimeOutcome(u);
      const last = u.dates.length - 1;
      const tl1 = regimeTimeline(known, spec, regimeToday());
      const tl = spec2 ? crossTimeline(tl1, regimeTimeline(known2!, spec2, regimeToday())) : tl1;
      const single = !spec2;
      const lab = labelRegimeDates(u.dates, tl);
      const st = statesForReturns(lab);
      const summary = timelineSummary(tl);
      const rows: any[] = [];
      for (let k = 0; k < u.rows.length; k++) {
        if (k % 10 === 9) await yieldToLoop();
        // R4: today's macro state, scored on this name's past blocks in it.
        const ra = rankToday(u.ret[k], lab, summary.today, tl.nStates, undefined, bar);
        const rr = u.excess[k] ? rankToday(u.excess[k]!, lab, summary.today, tl.nStates, undefined, bar) : null;
        rows.push({
          ...u.rows[k],
          ...flattenStats(regimeStats(u.ret[k], st, u.excess[k], { nStates: tl.nStates, luck: single, change: oc, bar })),
          ...flattenAfter(afterStats(u.closes[k], lab, u.excess[k], tl.nStates, oc, bar), single),
          // Course of the current spell (does it keep its usual direction?), per horizon × basis.
          // Only when the name's prices reach into today's spell (a stale name would measure an older one).
          course: summary.since && u.dates[last] >= summary.since && (oc ? Number.isFinite(u.closes[k][last]) : u.closes[k][last] > 0) ? regimeCourseAll(u.closes[k], u.excess[k], lab, summary.today, oc, bar) : {},
          rankScore: ra.score, rankAvg: ra.avg, rankBlocks: ra.n,
          rankScoreRel: rr?.score ?? null, rankAvgRel: rr?.avg ?? null, rankBlocksRel: rr?.n ?? null,
        });
      }
      res.json({ spec, spec2, names: tl.names, nStates: tl.nStates, valid: tl.valid, cross: tl.cross ?? null, summary, asOf: u.dates[u.dates.length - 1] ?? null, rows, ...(bar === "daily" ? {} : { bar }), ...(metric === "close" ? {} : { metric, change: cs.mode, unit: cs.unit }) });
    } catch (e: any) {
      regimeErr(res, e, "regimes failed");
    }
  }));

  // R4: walk-forward check of the regime rank (month-end rebalances, +1M / +3M, time-shifted placebos).
  app.post("/api/performance/regimes/validate", async (req, res) => {
    try {
      const spec = await resolveRegimeSpec(parseRegimeSpec(req.body?.spec));
      const spec2 = req.body?.spec2 ? await resolveRegimeSpec(parseRegimeSpec(req.body.spec2)) : null;
      const known = await regimeKnownFor(spec);
      const known2 = spec2 ? await regimeKnownFor(spec2) : null;
      if (!known.length || (spec2 && !known2?.length)) return res.status(503).json({ error: "No regime data on the server yet" });
      // Level metrics: `ret` / `excess` already hold level changes (unit / 100), so the
      // walk-forward's forward sums × 100 are in the metric's unit.
      const u = await regimeUniverseFor(req.body);
      const tl1 = regimeTimeline(known, spec, regimeToday());
      const tl = spec2 ? crossTimeline(tl1, regimeTimeline(known2!, spec2, regimeToday())) : tl1;
      const lab = labelRegimeDates(u.dates, tl);
      const want: Set<string> | null = Array.isArray(req.body?.tickers) && req.body.tickers.length ? new Set(req.body.tickers.map(String)) : null;
      const rel = req.body?.basis !== "abs";
      const idx = u.rows.map((_, k) => k).filter((k) => (!want || want.has(u.rows[k].ticker)) && (!rel || u.excess[k]));
      if (idx.length < 10) return res.status(400).json({ error: `Need at least 10 names${rel ? " with subindustry peers" : ""} in scope (have ${idx.length})` });
      const series = idx.map((k) => (rel ? u.excess[k]! : u.ret[k]));
      const years = Number.isFinite(+req.body?.years) && +req.body.years > 0 ? Math.min(30, +req.body.years) : 0;
      await yieldToLoop();
      const t0 = Date.now();
      const result = validateRegimeRank(u.dates, series, series, lab, tl.nStates, { years, horizons: [21, 63], shifts: 5, bar: regimeMetricOf(req.body).bar });
      res.json({ ...result, basis: rel ? "rel" : "abs", ms: Date.now() - t0, ...(u.change.mode === "level" || u.change.unit !== "%" ? { unit: u.change.unit } : {}) });
    } catch (e: any) {
      regimeErr(res, e, "regime validate failed");
    }
  });

  app.post("/api/performance/regimes/sensitivity", async (req, res) => {
    try {
      const spec = await resolveRegimeSpec(parseRegimeSpec(req.body?.spec));
      const known = await regimeKnownFor(spec);
      if (!known.length) return res.status(503).json({ error: `No ${regimeDriverOf(spec).label} data on the server yet` });
      const u = await regimeUniverseFor(req.body);
      const want: Set<string> | null = Array.isArray(req.body?.tickers) && req.body.tickers.length ? new Set(req.body.tickers.map(String)) : null;
      const idx = u.rows.map((r, k) => k).filter((k) => !want || want.has(u.rows[k].ticker));
      const series = idx.map((k) => ({ dates: u.dates, ret: u.ret[k], excess: u.excess[k] }));
      const oneT = typeof req.body?.ticker === "string" ? req.body.ticker : null;
      const one = oneT ? idx.findIndex((k) => u.rows[k].ticker === oneT) : -1;
      await yieldToLoop();
      res.json({ spec, ...sensitivityGrid(known, spec, regimeToday(), series, one >= 0 ? one : null, regimeOutcome(u), regimeMetricOf(req.body).bar), names: series.length, ticker: one >= 0 ? oneT : null });
    } catch (e: any) {
      regimeErr(res, e, "regime sensitivity failed");
    }
  });

  // ── GET /api/performance — period & quarterly returns for all tickers ──
  // Query: start?, end? (custom range). Returns a flat array of rows:
  // { ticker, name, classification…, 1W,1M,3M,6M,12M, custom, Q1..Q4, lastClose }.
  // Same computation as POST /api/batch-performance, exposed as GET returning
  // the bare array (the client's fetchPerfData expects an array).
  app.get("/api/performance", cachedScanRoute("/api/performance", async (req, res) => {
    try {
      const customStart = (req.query.start as string) || undefined;
      const customEnd = (req.query.end as string) || undefined;
      // metric / change (docs/metric-expansion-plan.md §1.1): absent = price, % change.
      const pm = perfMetricParams(req.query as Record<string, unknown>);

      const tickerDir = path.join(modeDataDir(), "tickers");
      const daily = getDates();
      const dates = pm.barDates(daily);
      const tickersMeta: any[] = (() => {
        try { return readTickersMeta(); } catch { return []; }
      })();
      if (!fs.existsSync(tickerDir) || dates.length === 0) {
        // No series data: return metadata rows with null returns so the table
        // still renders ticker/classification columns.
        return res.json(tickersMeta.map((m: any) => ({
          ticker: m.ticker, name: m.name || "",
          economy: m.economy || "", sector: m.sector || "", subsector: m.subsector || "",
          industryGroup: m.industryGroup || "", industry: m.industry || "", subindustry: m.subindustry || "",
          "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
          custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null,
        })));
      }

      const ctx = perfPeriodContext(dates, customStart, customEnd);

      const metaByTicker = new Map(tickersMeta.map((t: any) => [t.ticker, t]));
      const files = fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json"));
      const rows: any[] = [];
      const yqByTicker = new Map<string, Map<string, number>>();

      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        const meta = metaByTicker.get(ticker);
        if (!meta) continue;
        const row: any = {
          ticker, name: meta.name || "",
          economy: meta.economy || "", sector: meta.sector || "", subsector: meta.subsector || "",
          industryGroup: meta.industryGroup || "", industry: meta.industry || "", subindustry: meta.subindustry || "",
          "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
          custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null,
        };
        try {
          const raw = readJSON(path.join(tickerDir, file));
          const enc = seriesFor(raw, pm.metric, ticker);
          if (!enc) { if (!pm.isPrice) row.noMetric = true; rows.push(row); continue; }
          yqByTicker.set(ticker, perfFillPeriodRow(row, pm.barMap(decodeMetricToMap(enc), daily), dates, ctx, pm.cs));
          perfDropSubBarPeriods(row, pm.bar);
        } catch { /* skip */ }
        rows.push(row);
      }
      perfFillQuarterRel(rows, yqByTicker);

      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "performance failed" });
    }
  }));

  // ── GET /api/performance/monthly-seasonality ──
  // Returns array of { ticker, name, Jan..Dec (avg monthly % return),
  // JanWin..DecWin (% of years the month was positive), JanRel..DecRel (avg
  // monthly return MINUS the same-month subindustry peer mean, self-excluded —
  // the seasonal ALPHA a long/short cares about), JanHit..DecHit (% of years
  // the month TOUCHED ≥ `touch`% intra-month vs the prior month-end close —
  // answers "did it hit X% at some point?", not just where the month ended),
  // yearsOfData }. Query: touch? (%, default 3).
  app.get("/api/performance/monthly-seasonality", cachedScanRoute("/api/performance/monthly-seasonality", async (_req, res) => {
    try {
      const touchPct = Number.isFinite(parseFloat(_req.query.touch as string)) ? parseFloat(_req.query.touch as string) : 3;
      // metric / change (§1.1): absent = price. In level mode `touch` is in the change unit (bp …).
      const pm = perfMetricParams(_req.query as Record<string, unknown>);
      const noMetric = new Set<string>();
      const MONTHS = PERF_MONTHS;
      const tickerDir = path.join(modeDataDir(), "tickers");
      const daily = getDates();
      const dates = pm.barDates(daily);
      const tickersMeta: any[] = (() => {
        try { return readTickersMeta(); } catch { return []; }
      })();
      if (!fs.existsSync(tickerDir) || dates.length === 0) {
        return res.json(tickersMeta.map((m: any) => {
          const row: any = { ticker: m.ticker, name: m.name || "", yearsOfData: 0 };
          for (const mo of MONTHS) row[mo] = null;
          return row;
        }));
      }
      const metaByTicker = new Map(tickersMeta.map((t: any) => [t.ticker, t]));
      const files = fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json"));

      // Pass 1: per-ticker calendar-month end returns AND intra-month peak
      // run-ups, keyed by "YYYY-MM".
      const perTicker = new Map<string, { ymRet: Map<string, number>; ymMaxRet: Map<string, number>; years: number }>();
      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        try {
          const raw = readJSON(path.join(tickerDir, file));
          const enc = seriesFor(raw, pm.metric, ticker);
          if (!enc) { if (!pm.isPrice) noMetric.add(ticker); perTicker.set(ticker, { ymRet: new Map(), ymMaxRet: new Map(), years: 0 }); continue; }
          const closeMap = pm.barMap(decodeMetricToMap(enc), daily);
          perTicker.set(ticker, perfMonthStats(closeMap, dates, pm.cs));
        } catch {
          perTicker.set(ticker, { ymRet: new Map(), ymMaxRet: new Map(), years: 0 });
        }
      }

      // Pass 2: subindustry composite per "YYYY-MM" (sum + count so a member's
      // own contribution can be excluded when computing its relative return).
      const groupAgg = new Map<string, Map<string, { sum: number; n: number }>>();
      for (const [ticker, { ymRet }] of perTicker) {
        const sub = metaByTicker.get(ticker)?.subindustry;
        if (!sub) continue;
        let agg = groupAgg.get(sub);
        if (!agg) { agg = new Map(); groupAgg.set(sub, agg); }
        for (const [ym, ret] of ymRet) {
          const cell = agg.get(ym);
          if (cell) { cell.sum += ret; cell.n += 1; }
          else agg.set(ym, { sum: ret, n: 1 });
        }
      }

      // Pass 3: aggregate absolute / win-rate / peer-relative stats per month.
      const rows: any[] = [];
      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        const meta = metaByTicker.get(ticker);
        const row: any = { ticker, name: meta?.name || "", yearsOfData: 0 };
        for (const mo of MONTHS) { row[mo] = null; row[`${mo}Win`] = null; row[`${mo}Med`] = null; row[`${mo}Rel`] = null; row[`${mo}RelMed`] = null; row[`${mo}Hit`] = null; }
        const rec = perTicker.get(ticker);
        if (rec) perfFillMonthlyRow(row, rec, meta?.subindustry ? groupAgg.get(meta.subindustry) : undefined, touchPct);
        if (noMetric.has(ticker)) row.noMetric = true;
        rows.push(row);
      }
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "monthly-seasonality failed" });
    }
  }));

  // ── GET /api/performance/event-returns — returns around events, as Event Lab › Event Returns shows them ──
  // Query: kind = earnings (default) | ex_div | CPI | NFP | FOMC | GDP; tickers? = A,B (only these names);
  // metric / change (§1.1). Returns an array of
  // { ticker, name, eventType, eventCount, avg, winRate, median: { window: number | null } } where a window is
  // trading days from the event day's close: −21, −10, −5, −1 (earnings only: the move INTO the event) and
  // +1, +5, +10, +21, +63. The page's own kernel (client/src/lib/eventWindowStats.ts fillEventStats) on the
  // page's own dates: a company's checked earnings prints and ex-dividend dates (the workbook's list confirmed
  // against FMP's history: shared/reportedPrints, shared/reportedExDates), never the raw workbook list; macro
  // dates from server/macro-events.json. Daily bars. (Until 2026-12-25 this route read events.json as a list of
  // dates per name, found none in its { earnings, ex_dividend } shape, and answered zero events for every name.)
  app.get("/api/performance/event-returns", cachedScanRoute("/api/performance/event-returns", async (req, res) => {
    try {
      const kind = String(req.query.kind || "earnings") as EventType;
      if (kind !== "earnings" && kind !== "ex_div" && !isMacroEvent(kind)) return res.status(400).json({ error: "kind is one of: earnings, ex_div, CPI, NFP, FOMC, GDP" });
      // metric / change (§1.1): absent = price, % change.
      const pm = perfMetricParams(req.query as Record<string, unknown>);
      if (pm.bar !== "daily") return res.status(400).json({ error: "event returns here are on daily bars" });
      const only = typeof req.query.tickers === "string" && req.query.tickers.trim()
        ? new Set(req.query.tickers.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean))
        : null;
      const tickerDir = path.join(modeDataDir(), "tickers");
      const dates = getDates();
      const dateToIdx = new Map<string, number>();
      dates.forEach((d, i) => dateToIdx.set(d, i));
      const tickersMeta: any[] = (() => {
        try { return readTickersMeta(); } catch { return []; }
      })().filter((m: any) => !only || only.has(String(m.ticker).toUpperCase()));
      const windows: readonly number[] = eventHasPreWindows(kind) ? EVENT_WINDOWS : EVENT_WINDOWS_POST;
      const today = nyClock().date;
      // Macro dates as /api/events gives them to the page: scheduled ones held back until their (UTC) day.
      const utcToday = new Date().toISOString().slice(0, 10);
      const macro = isMacroEvent(kind) ? ((macroEventsJson as Record<string, string[]>)[kind] ?? []).filter((d) => d <= utcToday) : null;
      let workbookEvents: Record<string, any> = {};
      if (!macro) { try { workbookEvents = readJSON(path.join(modeDataDir(), "events.json")) ?? {}; } catch { /* none */ } }
      // A company's checked dates, as lib/companyEvents gives the page: the workbook's list against FMP's history
      // (a symbol FMP can't take, or a history that fails, leaves the workbook's own cleaned list).
      const companyDates = async (ticker: string): Promise<string[]> => {
        const own = workbookEvents[ticker] ?? {};
        const plain = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/i.test(ticker);
        if (kind === "earnings") {
          const fmp = plain ? await loadEarningsHistory(ticker).then((h) => h.rows ?? [], () => []) : [];
          return reportedPrintDates(Array.isArray(own.earnings) ? own.earnings : [], fmp as any, today);
        }
        const fmp = plain ? await loadDividendHistory(ticker).then((h) => h.rows ?? [], () => []) : [];
        return reportedExDates(Array.isArray(own.ex_dividend) ? own.ex_dividend : [], fmp as any, today);
      };
      const rows: any[] = [];
      for (const m of tickersMeta) {
        await yieldToLoop();
        const ticker = String(m.ticker);
        const row: any = { ticker, name: m.name || "", eventType: kind, eventCount: 0, avg: {}, winRate: {}, median: {} };
        for (const w of windows) { row.avg[w] = null; row.winRate[w] = null; row.median[w] = null; }
        try {
          const file = path.join(tickerDir, `${ticker}.json`);
          const enc = dates.length && fs.existsSync(file) ? seriesFor(readJSON(file), pm.metric, ticker) : undefined;
          if (!enc) { if (!pm.isPrice) row.noMetric = true; rows.push(row); continue; }
          const eventDates = macro ?? await companyDates(ticker.toUpperCase());
          if (eventDates.length) fillEventStats(row, decodeMetricToMap(enc), eventDates, dates, dateToIdx, windows, pm.isPrice ? undefined : { mode: pm.cs.mode, scale: pm.cs.scale });
        } catch { /* skip */ }
        rows.push(row);
      }
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "event-returns failed" });
    }
  }));

  // ── GET /api/performance/seasonal-patterns — recurring calendar windows ──
  // Query: minYears?, minDays?, maxDays?, steps?, grid?, top?, distinct?
  // (shared/seasonalScan parseSeasonalOpts). Returns array of
  // { ticker, name, yearsOfData, bullish: Win[], bearish: Win[] } where
  // Win = { startLabel, endLabel, calendarDays, avgReturn, medianReturn,
  //         winRate, years, tStat, startMMDD, endMMDD }.
  app.get("/api/performance/seasonal-patterns", cachedScanRoute("/api/performance/seasonal-patterns", async (req, res) => {
    try {
      const seasonalOpts = parseSeasonalOpts(req.query as Record<string, unknown>, { minDays: 5, maxDays: 30 });
      // metric / change (§1.1): absent = price, % change.
      const pm = perfMetricParams(req.query as Record<string, unknown>);
      const tickerDir = path.join(modeDataDir(), "tickers");
      const daily = getDates();
      const dates = pm.barDates(daily);
      const tickersMeta: any[] = (() => {
        try { return readTickersMeta(); } catch { return []; }
      })();
      const metaByTicker = new Map(tickersMeta.map((t: any) => [t.ticker, t]));
      if (!fs.existsSync(tickerDir) || dates.length === 0) {
        return res.json(tickersMeta.map((m: any) => ({
          ticker: m.ticker, name: m.name || "", yearsOfData: 0, bullish: [], bearish: [],
        })));
      }

      const files = fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json"));
      const rows: any[] = [];
      for (const file of files) {
        await yieldToLoop();
        const ticker = file.replace(".json", "");
        const meta = metaByTicker.get(ticker);
        const row: any = { ticker, name: meta?.name || "", yearsOfData: 0, bullish: [], bearish: [] };
        try {
          const raw = readJSON(path.join(tickerDir, file));
          const enc = seriesFor(raw, pm.metric, ticker);
          if (!enc) { if (!pm.isPrice) row.noMetric = true; rows.push(row); continue; }
          perfFillSeasonalRow(row, pm.barMap(decodeMetricToMap(enc), daily), dates, seasonalOpts, pm.cs);
        } catch { /* skip */ }
        rows.push(row);
      }
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "seasonal-patterns failed" });
    }
  }));

  // ── POST /api/performance/seasonal-course-study (docs/live-window-course-plan.md C4) ──
  // Body: scan settings (as seasonal-patterns) + { tickers?: string[], testYears?: number }.
  // For each test year, each name's windows are picked from years before it, then
  // checked at 25 / 50 / 75 % of the window in that year (with random-start placebos).
  app.post("/api/performance/seasonal-course-study", async (req, res) => {
    try {
      const { courseStudy, summarizeCourseStudy } = await import("@shared/seasonalCourse");
      const opts = parseSeasonalOpts(req.body ?? {}, { minDays: 5, maxDays: 30 });
      const testYears = Math.max(2, Math.min(15, Math.round(Number(req.body?.testYears) || 8)));
      // metric / change (§1.1): absent = price, % change.
      const pm = perfMetricParams(req.body as Record<string, unknown>);
      const want: Set<string> | null = Array.isArray(req.body?.tickers) && req.body.tickers.length ? new Set(req.body.tickers.map(String)) : null;
      const tickerDir = path.join(modeDataDir(), "tickers");
      const daily = getDates();
      const dates = pm.barDates(daily);
      if (!fs.existsSync(tickerDir) || !dates.length) return res.status(503).json({ error: "No price data on the server" });
      const files = fs.readdirSync(tickerDir).filter((f) => f.endsWith(".json") && (!want || want.has(f.replace(".json", ""))));
      const t0 = Date.now();
      const parts: ReturnType<typeof courseStudy>[] = [];
      for (const [i, file] of files.entries()) {
        await yieldToLoop();
        try {
          const raw = readJSON(path.join(tickerDir, file));
          const enc = seriesFor(raw, pm.metric, file.replace(".json", ""));
          if (!enc) continue;
          const { years, asOf, returnFor } = seasonalPricing(pm.barMap(decodeMetricToMap(enc), daily), dates, pm.cs);
          if (years.length < opts.minYears + 2) continue;
          parts.push(courseStudy(years, returnFor, opts, { testYears, asOf, seed: 7 + i }));
        } catch { /* skip */ }
      }
      res.json({ ...summarizeCourseStudy(parts), ms: Date.now() - t0 });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "course study failed" });
    }
  });

  // Basket members' decoded series (+ FMP caps for cap-weighted schemes).
  // Decoded price/EV series are cached per ticker (compact DenseSeries, keyed
  // by the file's mtime + date-axis length): re-reading and parsing ~5 MB of
  // JSON per member on every request made a 74-name basket take 8-18 s and
  // blocked the event loop for all of it. A cache miss yields between files.
  const CAP_WEIGHTINGS = new Set(["market_cap", "fmp_cap_daily", "yahoo_cap"]);
  const memberCache = new Map<string, { sig: string; m: Omit<MemberSeries, "cap"> }>();
  // Yahoo members live beside workbook ones but are bounded: a saved group can run
  // to thousands of names, and a miss is only a small disk read.
  const yahooMemberCache = new Map<string, { sig: string; at: number; m: Omit<MemberSeries, "cap"> }>();
  const YAHOO_MEMBER_CACHE_MAX = 400;
  const YAHOO_MEMBER_TTL_MS = 15 * 60 * 1000;
  const BASKET_COLD_BUDGET_MS = 8_000;
  // A cap scheme's names off the workbook take FMP's cap history when a basket has at most this many of them (the
  // Book's legs, a saved list); a bigger one (a whole Global group) keeps the universe file's snapshot.
  const OUTSIDE_CAP_MAX = 60;
  // Current caps from the active mode's universe file, for Yahoo members of a cap
  // scheme. Free: no FMP calls.
  const capSnapshots = new Map<string, Map<string, number>>();
  async function capSnapshotOf(): Promise<Map<string, number>> {
    const mode = getActiveMode();
    let m = capSnapshots.get(mode);
    if (!m) {
      const { loadGlobalUniverseAll } = await import("./advNightly");
      capSnapshots.set(mode, (m = capSnapshotIndex(loadGlobalUniverseAll())));
    }
    return m;
  }
  async function loadBasketMembersReport(spec: BasketSpec): Promise<{ members: MemberSeries[]; coverage: BasketCoverage }> {
    const dates = getDates();
    const n = dates.length;
    const tickers = [...new Set((spec.tickers || []).map((t) => String(t).toUpperCase()))];
    const onDisk = new Map<string, number>();
    const outside: string[] = [];
    for (const tk of tickers) {
      try { onDisk.set(tk, fs.statSync(path.join(modeDataDir(), "tickers", `${tk}.json`)).mtimeMs); }
      catch { memberCache.delete(tk); outside.push(tk); }
    }
    // FMP caps for the workbook names here; the names off it take FMP's history below when there are few of them (a
    // global basket must not spend FMP calls name by name), else the universe file's snapshot.
    const wantCaps = CAP_WEIGHTINGS.has(String(spec.weighting));
    const caps = wantCaps ? await getMarketCaps([...onDisk.keys()]) : new Map<string, Map<string, number>>();
    const dateIdx = caps.size ? new Map(dates.map((d, i) => [d, i])) : null;
    const members: MemberSeries[] = [];
    const unpriced: string[] = [];
    for (const [tk, mtime] of onDisk) {
      const sig = `${getActiveMode()}:${mtime}:${n}`;
      let hit = memberCache.get(tk);
      if (!hit || hit.sig !== sig) {
        await yieldToLoop();
        const raw = readTickerRaw(tk);
        if (!raw || !raw.close) { memberCache.delete(tk); unpriced.push(tk); continue; }
        hit = {
          sig,
          m: {
            ticker: tk,
            close: new DenseSeries(raw.close, n),
            open: new DenseSeries(raw.open, n),
            high: new DenseSeries(raw.high, n),
            low: new DenseSeries(raw.low, n),
            vol: new DenseSeries(raw.volume || raw.Volume || raw["Volume (shares)"], n),
            ev: raw["Enterprise Value"] ? new DenseSeries(raw["Enterprise Value"], n) : undefined,
          },
        };
        memberCache.set(tk, hit);
      }
      let cap: Map<number, number> | undefined;
      const byDate = caps.get(tk);
      if (byDate && dateIdx) {
        cap = new Map();
        for (const [d, v] of byDate) { const i = dateIdx.get(d); if (i !== undefined) cap.set(i, v); }
      }
      members.push({ ...hit.m, cap });
    }
    const workbook = members.length;

    // Names with no workbook file: warm ones read the disk cache at once; cold ones
    // get a short budget, and any still going come back `pending` (they land in
    // the cache for the next ask).
    const yahoo: string[] = [];
    const pending = new Set<string>();
    if (outside.length) {
      const sig = `${getActiveMode()}:${n}`;
      const axis = new Map(dates.map((d, i) => [d, i]));
      const { readCachedPrices } = await import("./yahooPrices");
      const add = (tk: string, y: YahooPriceData | null) => {
        const m = y ? yahooMemberSeries(tk, y, axis, n) : null;
        if (!m) { unpriced.push(tk); return; }
        yahooMemberCache.delete(tk);
        yahooMemberCache.set(tk, { sig, at: Date.now(), m });
        if (yahooMemberCache.size > YAHOO_MEMBER_CACHE_MAX) yahooMemberCache.delete(yahooMemberCache.keys().next().value as string);
        members.push(m);
        yahoo.push(tk);
      };
      const cold: Promise<void>[] = [];
      let reads = 0;
      // A basket saved with a row id and its listing is one name, not two.
      const seen = new Set<string>();
      for (const tk of outside) {
        const sym = resolvePriceSymbol(tk);
        if (seen.has(sym)) continue;
        seen.add(sym);
        const hit = yahooMemberCache.get(tk);
        if (hit && hit.sig === sig && Date.now() - hit.at < YAHOO_MEMBER_TTL_MS) {
          members.push(hit.m);
          yahoo.push(tk);
          continue;
        }
        if (++reads % 10 === 0) await yieldToLoop();
        const cached = readCachedPrices(tk);
        if (cached?.dates?.length) { add(tk, cached); continue; }
        pending.add(tk);
        cold.push(fetchYahooPricesPaced(tk).then(
          (y) => { if (pending.delete(tk)) add(tk, y); },
          () => { if (pending.delete(tk)) unpriced.push(tk); },
        ));
      }
      if (cold.length) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.all(cold),
          new Promise<void>((res) => { timer = setTimeout(res, BASKET_COLD_BUDGET_MS); }),
        ]);
        clearTimeout(timer);
      }
    }
    const stillPending = [...pending];
    pending.clear(); // late finishers land in the cache, not this response
    if (wantCaps && yahoo.length) {
      const snap = await capSnapshotOf();
      for (let i = workbook; i < members.length; i++) {
        const m = members[i];
        const cap = snap.get(m.ticker) ?? snap.get(resolvePriceSymbol(m.ticker));
        if (cap) members[i] = { ...m, capSnapshot: cap };
      }
      // docs/book-baskets-plan.md B1b: FMP's history under the copy of the store's symbol (FMP's spelling). Not for
      // "yahoo_cap", today's snapshot on every day by definition.
      if (yahoo.length <= OUTSIDE_CAP_MAX && spec.weighting !== "yahoo_cap") {
        const { storeDailySymbol } = await import("./bars");
        const { listingCurrency } = await import("./universeSync");
        const fmpOf = new Map<string, string>();
        for (let i = workbook; i < members.length; i++) {
          const t = members[i].ticker.toUpperCase();
          const sym = storeDailySymbol(t, resolvePriceSymbol(t))?.symbol;
          if (sym) fmpOf.set(t, sym);
        }
        if (fmpOf.size) {
          const hist = await getMarketCaps([...fmpOf.keys()], (t) => fmpOf.get(t));
          const axis = new Map(dates.map((d, i) => [d, i]));
          for (let i = workbook; i < members.length; i++) {
            const m = members[i];
            const t = m.ticker.toUpperCase();
            const sym = fmpOf.get(t);
            if (!sym) continue;
            const cap = outsideCapSeries(hist.get(t), axis, { usd: listingCurrency(sym) === "USD", snapshot: m.capSnapshot });
            if (cap) members[i] = { ...m, cap };
          }
        }
      }
    }
    const coverage: BasketCoverage = {
      requested: tickers.length,
      workbook,
      yahoo,
      unpriced,
      pending: stillPending,
      weightNote: wantCaps && members.length ? capWeightNote(members) : null,
    };
    if (unpriced.length || stillPending.length) {
      console.warn(`[basket] ${unpriced.length} unpriced, ${stillPending.length} pending of ${tickers.length}`);
    }
    return { members, coverage };
  }
  async function loadBasketMembers(spec: BasketSpec): Promise<MemberSeries[]> {
    return (await loadBasketMembersReport(spec)).members;
  }
  function basketSpecOf(body: any): BasketSpec {
    const b = body?.basket || {};
    return {
      tickers: (b.tickers || []).map((t: string) => String(t).toUpperCase()),
      weighting: typeof b.weighting === "string" ? b.weighting : undefined,
      customWeights: b.customWeights && typeof b.customWeights === "object" ? b.customWeights : undefined,
      volLookback: Number.isFinite(Number(b.volLookback)) ? Number(b.volLookback) : undefined,
      rebalance: typeof b.rebalance === "string" ? b.rebalance : undefined,
      weights: Array.isArray(b.weights) && b.weights.length === (b.tickers || []).length ? b.weights.map(Number) : undefined,
    };
  }

  // ── POST /api/basket/ohlc — the basket price index (lib basketIndex.ts) ──
  // Body: { basket: { tickers, weighting?, customWeights?, volLookback?,
  // rebalance?, weights? }, dateRange? } → [{date, open, high, low, close, volume}]
  app.post("/api/basket/ohlc", async (req, res) => {
    try {
      const spec = basketSpecOf(req.body);
      if (!spec.tickers.length) return res.json([]);
      const dates = getDates();
      const members = await loadBasketMembers(spec);
      if (!members.length) return res.json([]);
      const { bars } = computeBasketIndex(spec, members, dates);
      const dateRange = (req.body as any)?.dateRange;
      const startStr: string | undefined = dateRange?.start ?? dateRange?.startDate;
      const endStr: string | undefined = dateRange?.end ?? dateRange?.endDate;
      res.json(
        bars
          .map((b) => ({ date: dates[b.i], open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))
          .filter((b) => (!startStr || b.date >= startStr) && (!endStr || b.date <= endStr))
      );
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "basket/ohlc failed" });
    }
  });

  // ── POST /api/basket/coverage — which members really priced, and from where ──
  // Body: { basket } → BasketCoverage. /ohlc returns a bare array, so this is how a
  // page learns about members the index had to leave out.
  app.post("/api/basket/coverage", async (req, res) => {
    try {
      const spec = basketSpecOf(req.body);
      if (!spec.tickers.length) return res.json({ requested: 0, workbook: 0, yahoo: [], unpriced: [], pending: [], weightNote: null });
      res.json((await loadBasketMembersReport(spec)).coverage);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "basket/coverage failed" });
    }
  });

  // ── POST /api/basket/weights — the index's weight schedule ──
  // Body: { basket, asOf? } → { weighting, rebalance, sources,
  //   latest: {date, weights}            today's (drifted) holdings,
  //   asOf: {date, weights} | null       last start/entry/rebalance ≤ asOf,
  //   point: {date, reason, weights, basis}  last reset ≤ asOf (or overall),
  //     basis = what each weight was set from (raw cap/price/1/σ + source),
  //   holdings: {date, weights}          drifted holdings on asOf (or latest),
  //   schedule: [{date, reason, weights}] }.
  app.post("/api/basket/weights", async (req, res) => {
    try {
      const spec = basketSpecOf(req.body);
      const dates = getDates();
      const { members, coverage } = spec.tickers.length
        ? await loadBasketMembersReport(spec)
        : { members: [] as MemberSeries[], coverage: null };
      if (!members.length) return res.json({ schedule: [], latest: null, asOf: null, point: null, holdings: null, sources: {}, coverage });
      const asOfStr = typeof (req.body as any)?.asOf === "string" ? (req.body as any).asOf : null;
      let asOfIndex: number | undefined;
      if (asOfStr) {
        let lo = 0, hi = dates.length - 1, found = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= asOfStr) { found = mid; lo = mid + 1; } else hi = mid - 1; }
        if (found >= 0) asOfIndex = found;
      }
      const out = computeBasketIndex(spec, members, dates, asOfIndex !== undefined ? { asOfIndex } : undefined);
      // Daily-rebalanced schemes would ship a weight set per session (MBs);
      // keep month starts + start/entry points — plenty for fundamentals.
      const pts = out.rebalance === "daily"
        ? out.schedule.filter((p, k, a) => p.reason !== "rebalance" || k === 0 || dates[p.i].slice(0, 7) !== dates[a[k - 1].i].slice(0, 7))
        : out.schedule;
      const schedule = pts.map((p) => ({ date: dates[p.i], reason: p.reason, weights: p.weights }));
      // Drifted holdings at the last bar (value shares) = latest weights.
      const lastBar = out.bars[out.bars.length - 1];
      const latest = out.latest ? { date: dates[lastBar.i], weights: out.latest } : null;
      let asOf: { date: string; weights: Record<string, number> } | null = null;
      if (asOfStr) {
        for (let k = schedule.length - 1; k >= 0; k--) if (schedule[k].date <= asOfStr) { asOf = schedule[k]; break; }
      }
      // The reset that set today's (or asOf's) weights — from the FULL schedule.
      const limit = asOfIndex ?? Infinity;
      let pointRaw = null as (typeof out.schedule)[number] | null;
      for (let k = out.schedule.length - 1; k >= 0; k--) if (out.schedule[k].i <= limit) { pointRaw = out.schedule[k]; break; }
      const point = pointRaw ? { date: dates[pointRaw.i], reason: pointRaw.reason, weights: pointRaw.weights, basis: pointRaw.basis ?? {} } : null;
      const holdings = out.asOfHoldings ? { date: dates[out.asOfHoldings.i], weights: out.asOfHoldings.weights } : latest;
      res.json({ weighting: out.weighting, rebalance: out.rebalance, sources: out.sources, latest, asOf, point, holdings, schedule, coverage });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "basket/weights failed" });
    }
  });

  // ── GET /api/market-caps/status — FMP market-cap cache coverage ──
  app.get("/api/market-caps/status", (_req, res) => {
    try {
      const tickers = (readTickersMeta() as any[]).map((t) => String(t.ticker).toUpperCase());
      res.json(marketCapStatus(tickers));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "market-caps status failed" });
    }
  });

  // ── POST /api/basket/series — equal-weighted basket metric/price series ──
  // Body: { basket: { tickers: string[], weights?: number[] }, metric? }
  // Returns { closes, highs, lows, opens, volumes, priceDates } — the basket
  // index series, matching the workbook/series shape consumers expect.
  app.post("/api/basket/series", async (req, res) => {
    try {
      const basket = (req.body as any)?.basket || {};
      const metric: string | undefined = (req.body as any)?.metric || basket.metric;
      const tickers: string[] = (basket.tickers || []).map((t: string) => String(t).toUpperCase());
      const weights: number[] | undefined = basket.weights;
      const empty = { closes: [], highs: [], lows: [], opens: [], volumes: [], priceDates: [] };
      if (!tickers.length) return res.json(empty);
      const dates = getDates();

      // Pair weights with tickers BEFORE filtering unresolvable ones (see
      // /api/basket/ohlc) so missing constituents don't collapse to equal.
      const rawW = Array.isArray(weights) && weights.length === tickers.length ? weights : null;

      if (metric) {
        // Weighted average of a non-price metric across constituents per date.
        const paired = tickers
          .map((tk, i) => {
            const raw = readTickerRaw(tk);
            return raw && raw[metric]
              ? { map: decodeMetricToMap(raw[metric]), weight: rawW ? Number(rawW[i]) || 0 : 1 }
              : null;
          })
          .filter((m): m is NonNullable<typeof m> => m !== null);
        if (!paired.length) return res.json(empty);
        const maps = paired.map((p) => p.map);
        const w = paired.map((p) => p.weight);
        const closes: number[] = [], pdates: string[] = [];
        for (let i = 0; i < dates.length; i++) {
          let sum = 0, totW = 0;
          for (let k = 0; k < maps.length; k++) {
            const val = maps[k].get(i);
            if (val === undefined) continue;
            sum += val * w[k]; totW += w[k];
          }
          if (totW === 0) continue;
          closes.push(sum / totW); pdates.push(dates[i]);
        }
        return res.json({
          closes, highs: closes, lows: closes, opens: closes,
          volumes: new Array(closes.length).fill(0), priceDates: pdates, metric,
        });
      }

      // Default: the basket OHLC index (basketIndex.ts), as parallel arrays.
      const { members, coverage } = await loadBasketMembersReport(basketSpecOf(req.body));
      if (!members.length) return res.json({ ...empty, coverage });
      const { bars } = computeBasketIndex(basketSpecOf(req.body), members, dates);
      res.json({
        coverage,
        closes: bars.map((b) => b.close),
        highs: bars.map((b) => b.high),
        lows: bars.map((b) => b.low),
        opens: bars.map((b) => b.open),
        volumes: bars.map((b) => b.volume),
        priceDates: bars.map((b) => dates[b.i]),
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "basket/series failed" });
    }
  });
}
