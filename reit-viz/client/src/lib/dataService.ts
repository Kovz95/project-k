/**
 * Client-side data service — fetches static JSON files and performs
 * all data aggregation in the browser. No API server required.
 *
 * Data format: Each ticker JSON has metrics stored as arrays of [dateIndex, value] pairs.
 * Example: "close": [[0, 23.29], [1, 23.73], ...]
 */

import { isRetiredMetric } from "@shared/retiredMetrics";
import { barKey, coarseAxis, coarseIdxMap, horizonBars, type BarMode, type CoarseAxis } from "@shared/barMode";
import { engleGrangerStats, olsResidZAt } from "@/lib/pairsScreenerMath";
import { computeRevisionMomentum, fyFamilyOf, rollAdjustedBase } from "@shared/revisionMomentum";
import { periodStartDate, quarterBounds } from "@shared/periodStart";
import { setClassTaxonomyFrom } from "./classTaxonomy";
import { loadOverrides, overridesSignature, whenOverridesHydrated, type ClassificationField } from "@/lib/reclassificationOverrides";
import { applyClassOverrides } from "@/lib/classOverrideApply";
import { parseMultipleMetric } from "@/lib/tickerData";
import { boundedSetIdle, TICKER_CACHE_IDLE_MS } from "@/lib/boundedCache";
import { makeSlimLoader } from "@/lib/slimBatch";
import { derivedPairs, derivedSeriesSources, isDerivedSeriesMetric, isHVMetric, DERIVED_SERIES_NAMES, isFreshAt, maxStaleLag, isPrintSeriesMetric, RENAMED_METRICS } from "@shared/derivedMetrics";
import { isGrowthAdjPlain } from "@shared/growthAdjusted";
import { parseFundamentalName, parseTransformName, transformVariants, companionSeriesName } from "@shared/fundamentalTransforms";
import { fundamentalInfo, catalogIsPercent, loadMetricCatalog, clearMetricCatalog, reportedMetricNames, resolveReportedMetric, isReportedMetric, conceptRowFor } from "@/lib/metricCatalog";
import { SI_DELTA_NAMES, SI_DELTA_REPORTS, siDeltaAt, siDeltaSeries } from "@shared/siDelta";
import { SEASONAL_METRIC_NAMES, isSeasonalMetric, parseSeasonalMetric } from "@shared/seasonalRank";
import { REGIME_METRIC_NAMES, isRegimeMetric } from "@shared/macroRegimes";
import { fillEventStats } from "@/lib/eventWindowStats";

// ---- Types ----
export interface TickerMeta {
  ticker: string;
  name: string;
  subindustry: string;
  industry: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  dates: number;
  metrics: string[];
}

export interface TimeValue {
  time: string;
  value: number;
}

export interface OhlcPoint {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Common classification fields shared by all row types */
export interface ClassifiedBase {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  metrics?: string[];
}

export const CLASSIFICATION_KEYS: ClassificationField[] = [
  "economy", "sector", "subsector", "industryGroup", "industry", "subindustry",
];

export interface RankRow extends ClassifiedBase {
  value: number | null;
}

export interface ScatterPoint extends ClassifiedBase {
  x: number | null;
  y: number | null;
  z: number | null;
  colorVal: number | null;
}

export interface PairsData {
  priceA: TimeValue[];
  priceB: TimeValue[];
  ratio: TimeValue[];
  logRatio: TimeValue[];
  spread: TimeValue[];
  zScore: TimeValue[];
  spreadZ: TimeValue[];
  olsResidZ: TimeValue[];
  correlation: TimeValue[];
  rollingBeta: TimeValue[];
  betaAdjSpread: TimeValue[];
  rollingR2: TimeValue[];
  percentileRank: TimeValue[];
  cointStats: {
    adfStat: number;
    pValue: number;
    halfLife: number;
    hedgeRatio: number;
  } | null;
}

// ---- Raw data type: each metric is an array of [dateIndex, value] pairs ----
type RawMetricData = [number, number][];
export type RawTickerData = Record<string, RawMetricData>;

// ---- Caching ----
let tickersCache: TickerMeta[] | null = null;
let datesCache: string[] | null = null;
let eventsCache: Record<string, any> | null = null;
// Injected / uploaded records (pinned — they have no server source, eviction
// would lose them). Plain tuple records, as callers built them.
const tickerDataCache = new Map<string, RawTickerData>();
const TICKER_DATA_CACHE_CAP = 100;
const pinnedTickerData = new Set<string>();

// ---- Compact storage for fetched tickers ----
// A ticker is ~144 metrics × ~4.4k dates ≈ 560k points. Held as [idx, value]
// tuple arrays that is ~20 MB of live heap PER TICKER — browsing a few dozen
// tickers retained >1 GB, and long GC pauses then froze the tab (heap-profiled
// 2026-10-04: 161 of 179 MB retained after 8 Charts ticker switches came from
// flatToTuples). Fetched tickers are stored as typed arrays (~12 B/point) and
// handed out as lazy views: a metric's tuples are built on first access and
// memoised for the life of the cache entry (only the metrics actually used).
type CompactMetric = { i: Int32Array; v: Float64Array };
type CompactTicker = Record<string, CompactMetric>;
const compactCache = new Map<string, CompactTicker>();
// ≈ 6.7 MB each, outside the GC'd heap. Pages that read the whole universe
// rely on cache hits returning the SAME arrays (see lazyRaw), so entries in
// use are never evicted (boundedSetIdle) — the cap only trims idle tickers,
// e.g. ones browsed past on Charts (100 → 40 saved ~400 MB in a long session).
const COMPACT_CACHE_CAP = 40;

function compactToTuples(c: CompactMetric): RawMetricData {
  const n = c.i.length, out: RawMetricData = new Array(n);
  for (let k = 0; k < n; k++) out[k] = [c.i[k], c.v[k]];
  return out;
}

function tuplesToCompact(raw: RawTickerData): CompactTicker {
  const out: CompactTicker = {};
  for (const [m, pairs] of Object.entries(raw)) {
    const n = pairs.length, i = new Int32Array(n), v = new Float64Array(n);
    for (let k = 0; k < n; k++) { i[k] = pairs[k][0]; v[k] = pairs[k][1]; }
    out[m] = { i, v };
  }
  return out;
}

function isCompactTicker(x: unknown): x is CompactTicker {
  if (!x || typeof x !== "object") return false;
  const vals = Object.values(x as object);
  return vals.length > 0 && vals.every((m: any) => m && m.i instanceof Int32Array && m.v instanceof Float64Array && m.i.length === m.v.length);
}

// Record view over a compact ticker — ONE per cache entry, and each metric's
// tuples are built once and memoised per entry. Callers get the same record
// and the same arrays on every read, exactly as with the old tuple cache:
// code that compares or stores them relies on that identity (fresh arrays per
// read sent a fetch→setState cycle on Charts into an endless microtask loop
// once every ticker was cached). Getters read the shared memo, so descriptor
// copies (getTickerRaw's aliases) return the same arrays too; assigning a
// metric replaces it on that object only.
const lazyViews = new WeakMap<CompactTicker, RawTickerData>();
function lazyRaw(c: CompactTicker): RawTickerData {
  const existing = lazyViews.get(c);
  if (existing) return existing;
  const memo = new Map<string, RawMetricData>();
  const out = {} as RawTickerData;
  for (const m of Object.keys(c)) {
    Object.defineProperty(out, m, {
      enumerable: true,
      configurable: true,
      get() {
        let t = memo.get(m);
        if (!t) { t = compactToTuples(c[m]); memo.set(m, t); }
        return t;
      },
      set(this: RawTickerData, val: RawMetricData) {
        Object.defineProperty(this, m, { value: val, enumerable: true, configurable: true, writable: true });
      },
    });
  }
  // Derived picker metrics (HV nD, Volume alias — shared/derivedMetrics.ts):
  // NON-enumerable so key listings and spreads don't build them; any
  // `raw[metric]` read resolves them like a stored series.
  // `get` reads any own property of the view — stored keys AND the derived
  // getters below — so a derived name can be built from another derived one
  // (a TTM sum feeding a YoY, a reported ratio reading a TTM leg).
  const derivedOpts = { isPercentUnit: catalogIsPercent, conceptRow: conceptRowFor };
  const getAny = (s: string): RawMetricData | undefined => (s in out ? out[s] : undefined);
  const defineDerived = (m: string) => {
    let built = false;
    let t: RawMetricData | undefined;
    Object.defineProperty(out, m, {
      enumerable: false,
      configurable: true,
      get() {
        if (!built) { t = derivedPairs(m, getAny, derivedOpts); built = true; }
        return t;
      },
      set(this: RawTickerData, val: RawMetricData) {
        Object.defineProperty(this, m, { value: val, enumerable: true, configurable: true, writable: true });
      },
    });
  };
  for (const m of DERIVED_SERIES_NAMES) {
    if (m in c) continue;
    defineDerived(m);
  }
  // Parsed fundamentals ("<row> (Q)" / "(FY)", shared/fundamentalTransforms):
  // every transform variant of each stored base resolves like a stored series
  // ("Revenue (Q) YoY %"), computed from the base + its period-end companion.
  for (const m of Object.keys(c)) {
    if (m.startsWith("__") || !parseFundamentalName(m)) continue;
    for (const v of transformVariants(m)) if (!(v in c)) defineDerived(v);
  }
  lazyViews.set(c, out);
  return out;
}

/** Copy a record without invoking lazy getters (a spread would build every metric). */
function copyRaw(raw: RawTickerData): RawTickerData {
  return Object.defineProperties({}, Object.getOwnPropertyDescriptors(raw)) as RawTickerData;
}

// ---- Cache injection (for client-side parsed uploads) ----
export function injectTickers(tickers: TickerMeta[], mode: "replace" | "merge" = "replace") {
  if (mode === "merge" && tickersCache) {
    // Merge: overwrite existing tickers by symbol, add new ones
    const map = new Map(tickersCache.map(t => [t.ticker, t]));
    for (const t of tickers) map.set(t.ticker, t);
    tickersCache = [...map.values()];
  } else {
    tickersCache = tickers;
  }
  setClassTaxonomyFrom(tickersCache);
}
export function injectDates(dates: string[], mode: "replace" | "merge" = "replace") {
  if (mode === "merge" && datesCache) {
    // Merge: union of all dates, sorted
    const set = new Set([...datesCache, ...dates]);
    datesCache = [...set].sort();
  } else {
    datesCache = dates;
  }
}
export function injectEvents(events: Record<string, any>, mode: "replace" | "merge" = "replace") {
  if (mode === "merge" && eventsCache) {
    eventsCache = { ...eventsCache, ...events };
  } else {
    eventsCache = events;
  }
}
export function injectTickerData(symbol: string, data: RawTickerData) {
  // Strip default pseudo-metric alias keys before caching: getTickerRaw
  // attaches them per call (rules live in localStorage and can change), so a
  // caller that mutates a fetched record and re-injects it must not bake a
  // point-in-time alias into the base cache as if it were a stored metric.
  let clean = data;
  for (const slot of DEFAULT_SLOT_KEYS) {
    const pseudo = DEFAULT_METRIC_SLOTS[slot].pseudo;
    if (pseudo in clean) {
      if (clean === data) clean = { ...data };
      delete clean[pseudo];
    }
  }
  pinnedTickerData.add(symbol.toUpperCase());
  tickerDataCache.set(symbol.toUpperCase(), clean);
}
export function clearTickerDataCache() {
  tickerDataCache.clear();
  compactCache.clear();
  slimCache.clear();
  coverageCache.clear();
  pinnedTickerData.clear();
  void import("@/lib/priceCacheIDB").then(({ idbClearPriceCache }) => idbClearPriceCache()).catch(() => {});
  // The parallel tickerData loader keeps its own in-memory records (dynamic
  // import — tickerData imports this module, so a static import would cycle).
  void import("@/lib/tickerData").then(({ clearRawTickerCache }) => clearRawTickerCache()).catch(() => {});
}
/** Clear ALL caches so next getTickers/getDates/getEvents re-fetches from API */
export function clearAllCaches() {
  tickersCache = null;
  datesCache = null;
  eventsCache = null;
  clearMetricCatalog();
  void import("@/lib/fundamentalPeriods").then(({ clearFundamentalPeriodCache }) => clearFundamentalPeriodCache()).catch(() => {});
  tickerDataCache.clear();
  compactCache.clear();
  slimCache.clear();
  coverageCache.clear();
  pinnedTickerData.clear();
  void import("@/lib/priceCacheIDB").then(({ idbClearPriceCache }) => idbClearPriceCache()).catch(() => {});
  void import("@/lib/tickerData").then(({ clearRawTickerCache }) => clearRawTickerCache()).catch(() => {});
}
/** Returns the current in-memory ticker list (for immediate reads after injection), with the
 *  user's reclassifications applied — see getTickers(). */
export function getTickersCacheSync(): TickerMeta[] | null {
  return tickersCache ? effectiveTickers(tickersCache) : null;
}
/** The in-memory ticker list AS UPLOADED (no reclassifications) — see getTickersRaw(). */
export function getTickersRawCacheSync(): TickerMeta[] | null {
  return tickersCache;
}

// ---- Reclassifications (lib/reclassificationOverrides) ----
// tickersCache holds /api/tickers as uploaded. Everything that reads classifications goes
// through getTickers() / getTickersCacheSync(), which return it with the user's overrides
// applied, memoised on (raw list, stored override string) so the thousands of getTickers()
// calls a page makes cost one localStorage read each, and an edit is picked up on the next
// call (lib/classOverrideSync then refreshes the query data built from the old classes).
let effectiveMemo: { src: TickerMeta[]; sig: string; list: TickerMeta[] } | null = null;
function effectiveTickers(src: TickerMeta[]): TickerMeta[] {
  const sig = overridesSignature();
  if (effectiveMemo && effectiveMemo.src === src && effectiveMemo.sig === sig) return effectiveMemo.list;
  const list = sig ? applyClassOverrides(src, loadOverrides()) : src;
  effectiveMemo = { src, sig, list };
  return list;
}

import {
  isDefaultMetricName,
  referencedMetricsFor,
  resolveDefaultMetricFor,
  DEFAULT_METRIC_SLOTS,
  DEFAULT_SLOT_KEYS,
} from "./defaultEarningsMetric";

// ---- Percentage conversion ----
// These metrics are stored as decimals in the Excel source (e.g. 0.04 = 4%).
// We multiply by 100 so they display as proper percentages.
const DECIMAL_TO_PERCENT_METRICS = new Set([
  // Growth rates
  "FY1 EPS Growth", "FY2 EPS Growth",
  "FY1 FFO Growth", "FY2 FFO Growth",
  "FY1 AFFO Growth", "FY2 AFFO Growth",
  "Sales LTM YoY%", // derived (shared/derivedMetrics.ts), stored decimal
  // Yields
  "Dividend Yield",
  "FFO Yield LTM", "FFO Yield FY2", "FFO Yield FY1",
  "AFFO Yield LTM", "AFFO Yield FY2",
  // Relative to 52-week range
  "% off 52wk High", "% off 52wk Low",
]);

// Percentages already stored in PERCENT units (e.g. 7.2 = 7.2%): only get a "%"
// suffix, never re-scaled.
// Metrics built on the CLIENT from other series (no stored rows, no server
// batch): the decayed earnings reaction (lib/eventSeries) and the dividend
// spreads vs Treasuries (lib/divSpreadSeries). getMetricSeries serves them by
// dynamic import; the value / trailing / panel loaders below go through it.
export const DIV_SPREAD_METRIC_NAMES: readonly string[] = ["Dividend Yield − 10Y Treasury", "Dividend Yield − 2Y Treasury"];
// …and the seasonal-rank forecasts (lib/seasonalRankSeries, docs/seasonal-rank-plan.md S1).
// …and the regime edge series (lib/regimeEdgeSeries, docs/macro-regimes-plan.md R5).
const CLIENT_SERIES_METRICS = new Set<string>(["Earnings drift (decayed)", ...DIV_SPREAD_METRIC_NAMES, ...SEASONAL_METRIC_NAMES, ...REGIME_METRIC_NAMES]);
// …and "<estimate> (roll-adjusted)" (lib/revisionSeries rollAdjustedSeries): an FY1/FY2 estimate
// chain-linked across fiscal-year rolls, the series a roll-adjusted revision signal reads.
export function isClientSeriesMetric(metric: string): boolean {
  return CLIENT_SERIES_METRICS.has(metric) || rollAdjustedBase(metric) !== null;
}

function isPercentStoredMetric(metric: string): boolean {
  const f = fundamentalInfo(metric); // parsed fundamentals: the catalog decides
  if (f) return f.isPercent && f.multiplier === 1;
  if (DIV_SPREAD_METRIC_NAMES.includes(metric)) return true; // yield − rate, already in points
  { const sm = parseSeasonalMetric(metric); if (sm && (sm.kind === "avg" || sm.kind === "win")) return true; } // seasonal forecasts, in %
  if (isRegimeMetric(metric)) return true; // regime edge, %/yr points
  return metric.includes("Chg%") || metric.includes("Interest%") || SI_DELTA_METRICS.has(metric)
    || /^SI Δ .*\(FINRA\)$/.test(metric) // FINRA SI changes (server/finraShortInterest.ts), stored in pp
    || metric.includes("@Issue vs Cons%") // guidance-at-issuance gap, already in pp
    || isHVMetric(metric) // realized vol, computed in percent
    || /^Return on /i.test(metric); // ROA / ROE / ROTE rows are percent points (3.49 = 3.49%)
}

// Percentages stored as a DECIMAL/fraction (e.g. 0.072 = 7.2%): scaled ×100 for
// display and suffixed with "%". Rule-based so the whole family — growth rates,
// yields, payout ratios, cap rate, 52-week-range offsets, guidance % changes,
// and the bull/bear sentiment split — is handled automatically instead of any
// new/uncovered member silently rendering as a bare decimal (0.20 vs 20%).
function isDecimalPercentMetric(metric: string): boolean {
  const f = fundamentalInfo(metric);
  if (f) return f.isPercent && f.multiplier === 100;
  if (isGrowthAdjPlain(metric)) return false; // PEG / growth-fit z / %ile (shared/growthAdjusted): plain numbers
  if (isPercentStoredMetric(metric)) return false; // already in percent units
  if (DECIMAL_TO_PERCENT_METRICS.has(metric)) return true;
  return /growth\b/i.test(metric)
    || /\byield\b/i.test(metric)
    || /\bpayout\b/i.test(metric)
    || /cap\s*rate/i.test(metric)
    || /%\s*off\b/i.test(metric)
    || /%\s*change/i.test(metric)
    || metric === "Bull%"
    || metric === "Bear%"
    || /^FCF\/P\b/.test(metric) // FCF yield, stored decimal (0.042 = 4.2%)
    || metric.startsWith("Guidance vs consensus - ") // guidance gap, stored decimal
    || / vs initial( guidance)? %/.test(metric); // guidance walk (shared/derivedMetrics REPORTED_GUIDANCE), decimal; also its "@ TICKER" form
}

/**
 * Decimal places for a metric — fixed PER METRIC (never per value) so a whole
 * column / stats block lines up: percents 2; share & dollar volumes, share
 * counts, rating counts and $m balance-sheet totals 0; $m statement levels
 * (sales, EBITDA, operating income, FCF, deposits/loans) 1; prices, per-share
 * values, multiples and ratios 2.
 */
export function metricDecimals(metric: string): number {
  const f = fundamentalInfo(metric);
  if (f) return f.decimals;
  if (isPercentMetric(metric)) return 2;
  if (/volume|shares|\(\$\)|ratings\b|^Enterprise Value$|\$m\)/i.test(metric)) return 0;
  if (!/per share|\/|^EPS|^FFO|^AFFO|^Dividend|^Book value|^NAV per|days to cover/i.test(metric)
    && /^(Sales|EBITDA|Operating Income|Free cash flow|LTM Free Cash Flow \(levered\)|Total deposits|Total loans|Loan loss)/i.test(metric)) return 1;
  return 2;
}

/** Display string for a raw stored value: unit scaling, fixed decimals,
 *  thousands separators, "%" suffix for percent metrics. */
export function formatMetricValue(val: number | null | undefined, metric: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "";
  return formatMetricDisplay(val * metricMultiplier(metric), metric);
}

/** toFixed for non-metric stats (z, scores, moves) that never prints a
 *  negative zero: -0.001 → "0.00", not "-0.00". */
export function fixedNoNegZero(v: number, d: number): string {
  const s = v.toFixed(d);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

/** Same as formatMetricValue for a value ALREADY in display units (already
 *  ×metricMultiplier — e.g. batch-endpoint results, scaled table cells). */
export function formatMetricDisplay(scaled: number | null | undefined, metric: string): string {
  if (scaled === null || scaled === undefined || !Number.isFinite(scaled)) return "";
  const d = metricDecimals(metric);
  // Values that round to zero print unsigned ("0.00%", not "-0.00%").
  const v = Math.abs(scaled) < 0.5 * 10 ** -d ? 0 : scaled;
  const s = v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const f = fundamentalInfo(metric);
  if (f) return s + f.suffix; // "%", " bps", " pts" or nothing, from the catalog
  return isPercentMetric(metric) ? s + "%" : s;
}

/** Returns the multiplier for a metric (100 for decimals-that-are-percentages, 1 otherwise) */
export function metricMultiplier(metric: string): number {
  return isDecimalPercentMetric(metric) ? 100 : 1;
}

/** Returns true if the metric should show a "%" suffix */
export function isPercentMetric(metric: string): boolean {
  return isPercentStoredMetric(metric) || isDecimalPercentMetric(metric);
}

// ---- Computed Short Interest Delta Metrics ----
// These are derived on-the-fly from "Short Interest%" as the change over a
// number of exchange REPORTS (shared/siDelta.ts — "1W" = vs the prior report).
const SI_DELTA_DEFS: Record<string, { lookback: number; label: string }> = {
  "SI Δ Last Report": { lookback: SI_DELTA_REPORTS["SI Δ Last Report"], label: "SI Change vs Prior Report" },
  "SI Δ 1W": { lookback: SI_DELTA_REPORTS["SI Δ 1W"], label: "SI Change vs Prior Report" }, // legacy name
  "SI Δ 1M":  { lookback: SI_DELTA_REPORTS["SI Δ 1M"], label: "SI Change over 2 Reports (~1M)" },
  "SI Δ 3M":  { lookback: SI_DELTA_REPORTS["SI Δ 3M"], label: "SI Change over 6 Reports (~3M)" },
  "SI Δ 6M":  { lookback: SI_DELTA_REPORTS["SI Δ 6M"], label: "SI Change over 12 Reports (~6M)" },
};
export const SI_DELTA_METRICS = new Set(Object.keys(SI_DELTA_DEFS));
export const SI_DELTA_METRIC_NAMES = SI_DELTA_NAMES;

/** Check if a metric is a computed SI delta */
export function isSIDeltaMetric(metric: string): boolean {
  return SI_DELTA_METRICS.has(metric);
}

/** Compute the full SI delta time series (pp) from raw Short Interest% data;
 *  `reportsBack` counts exchange reports, not trading days. */
function computeSIDeltaSeries(siPairs: RawMetricData, reportsBack: number): RawMetricData {
  return siDeltaSeries(siPairs, reportsBack);
}

// ---- Computed Guidance-at-Issuance Metrics ----
// The workbook carries "<fam> (guidance FY1)" (sparse, changes only when the
// company issues/revises guidance) and a DAILY "Guidance vs consensus - <fam>"
// gap that drifts as consensus moves. These derived metrics freeze that gap at
// each guidance PRINT (issuance or revision) — "where was guidance vs
// consensus the day they gave it" — as a sparse event series in percent.
// Sales / EBITDA: the stored "Guidance vs consensus" rows are NEXT-QUARTER
// gaps in Bloomberg data, so the FY1 gap is computed from FY1 guidance ÷ FY1
// consensus (latest consensus on or before the print) instead.
type GuidanceIssueDef = { guidance: string; vsCons?: string; cons?: string };
const GUIDANCE_ISSUE_DEFS: Record<string, GuidanceIssueDef> = {
  "FFO Guidance @Issue vs Cons%":    { guidance: "FFO (guidance FY1)",    vsCons: "Guidance vs consensus - FFO" },
  "AFFO Guidance @Issue vs Cons%":   { guidance: "AFFO (guidance FY1)",   vsCons: "Guidance vs consensus - AFFO" },
  "EBITDA Guidance @Issue vs Cons%": { guidance: "EBITDA (guidance FY1)", cons: "EBITDA FY1" },
  "EPS Guidance @Issue vs Cons%":    { guidance: "EPS (guidance FY1)",    vsCons: "Guidance vs consensus - EPS" },
  "Sales Guidance @Issue vs Cons%":  { guidance: "Sales (guidance FY1)",  cons: "Sales FY1" },
};
export const GUIDANCE_ISSUE_METRIC_NAMES = Object.keys(GUIDANCE_ISSUE_DEFS);

/** Sparse [dateIdx, gap%] at each guidance print (first value or a change). */
function computeGuidanceIssueSeries(
  rawData: RawTickerData,
  def: GuidanceIssueDef,
): RawMetricData {
  const g = rawData[def.guidance];
  if (!g) return [];
  let gapAt: (idx: number, guidance: number) => number | undefined;
  if (def.vsCons) {
    const v = rawData[def.vsCons];
    if (!v) return [];
    const vMap = new Map<number, number>();
    for (const [idx, val] of v) vMap.set(idx, val);
    gapAt = (idx) => vMap.get(idx);
  } else {
    const c = rawData[def.cons!];
    if (!c) return [];
    const cs = [...c].sort((a, b) => a[0] - b[0]);
    gapAt = (idx, guidance) => {
      let lo = 0, hi = cs.length - 1, at = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (cs[mid][0] <= idx) { at = mid; lo = mid + 1; } else hi = mid - 1; }
      const cons = at >= 0 ? cs[at][1] : undefined;
      return cons !== undefined && cons > 0 ? guidance / cons - 1 : undefined;
    };
  }
  const sorted = [...g].sort((a, b) => a[0] - b[0]);
  const out: RawMetricData = [];
  let prev: number | undefined;
  for (const [idx, val] of sorted) {
    if (prev === undefined || Math.abs(val - prev) > 1e-12) {
      const gap = gapAt(idx, val);
      // Stored as a decimal (−0.0016 = −0.16%) — surface percent points.
      if (gap !== undefined && Number.isFinite(gap)) out.push([idx, gap * 100]);
    }
    prev = val;
  }
  return out;
}

/** Get the SI delta value at a specific date index */
function getSIDeltaAtIdx(siPairs: RawMetricData, targetIdx: number, reportsBack: number): number | null {
  return siDeltaAt(siPairs, targetIdx, reportsBack);
}

// ---- Fetch helpers ----

function dataBase(): string {
  return "data";
}

async function fetchJSON<T>(relativePath: string): Promise<T> {
  const resp = await fetch(`${dataBase()}/${relativePath}`);
  if (!resp.ok) throw new Error(`Failed to fetch ${relativePath}: ${resp.status}`);
  // When a static file is missing, the SPA server responds with index.html
  // (200, text/html). Guard so callers get a clear error instead of a cryptic
  // "Unexpected token '<'" JSON.parse failure on the app shell.
  const contentType = resp.headers.get("content-type") || "";
  if (!contentType.includes("json")) {
    throw new Error(`No JSON at ${relativePath} (got ${contentType || "unknown"} — likely missing file)`);
  }
  return resp.json();
}

// ---- API fetch helper (tries API endpoint first, falls back to static) ----

async function fetchWithApiFallback<T>(apiPath: string, staticFile: string): Promise<T> {
  // Try the API endpoint first (returns live data including merges)
  try {
    const { API_BASE } = await import("@/lib/queryClient");
    const resp = await fetch(`${API_BASE}${apiPath}`);
    if (resp.ok) return resp.json();
  } catch (_) {
    // API not available, fall back to static file
  }
  return fetchJSON<T>(staticFile);
}

// ---- Core data loaders ----

let tickersInFlight: Promise<TickerMeta[]> | null = null;

/**
 * The workbook's ticker metadata WITH the user's reclassifications applied (Universe ›
 * Workbook / Global edits, lib/reclassificationOverrides) — what every page that groups,
 * filters or labels names by classification must read. The first call waits (briefly) for
 * the server copy of the overrides, so a fresh browser does not build a page on the
 * workbook classes. Use getTickersRaw() only where the upload itself is the point (the
 * Universe editor's "back to default" baseline, layers that apply overrides themselves,
 * data management).
 */
export async function getTickers(): Promise<TickerMeta[]> {
  const raw = await getTickersRaw();
  await whenOverridesHydrated();
  return effectiveTickers(raw);
}

/** /api/tickers exactly as uploaded — no reclassifications. See getTickers(). */
export async function getTickersRaw(): Promise<TickerMeta[]> {
  if (tickersCache) return tickersCache;
  // In-flight dedup: getTickerRaw awaits this on every call, so a cold cache
  // with N concurrent ticker fetches must not stampede /api/tickers N times.
  if (tickersInFlight) return tickersInFlight;
  tickersInFlight = (async () => {
    try {
      // The fundamentals metric catalog rides along: anything derived from
      // the ticker list (picker groups, units) then already sees it.
      const [list] = await Promise.all([
        fetchWithApiFallback<TickerMeta[]>("/api/tickers", "tickers.json"),
        loadMetricCatalog().catch(() => null),
      ]);
      tickersCache = list;
      setClassTaxonomyFrom(tickersCache as any[]);
      return tickersCache;
    } finally {
      tickersInFlight = null;
    }
  })();
  return tickersInFlight;
}

let datesInFlight: Promise<string[]> | null = null;
export async function getDates(): Promise<string[]> {
  if (datesCache) return datesCache;
  // Share one request between concurrent callers (Sigma Snapshot fired 30
  // /api/dates requests on load — every caller before the first resolved).
  if (!datesInFlight) {
    datesInFlight = fetchWithApiFallback<string[]>("/api/dates", "dates.json")
      .then((d) => { datesCache = d; return d; })
      .finally(() => { datesInFlight = null; });
  }
  return datesInFlight;
}

/** Alias for getDates() — the global trading-date axis (bundle's `js` helper).
 *  premiumDiscount.ts imports this name; keep it in sync with getDates. */
export async function getTradingDates(): Promise<string[]> {
  return getDates();
}

let eventsInFlight: Promise<Record<string, any>> | null = null;
export async function getEvents(): Promise<Record<string, any>> {
  if (eventsCache) return eventsCache;
  // Share one request between concurrent callers, as getDates does (Premium / Discount fired
  // ~24 /api/events requests at 3–5 s each on load — every caller before the first resolved).
  if (!eventsInFlight) {
    eventsInFlight = fetchWithApiFallback<Record<string, any>>("/api/events", "events.json")
      .then((e) => { eventsCache = e; return e; })
      .finally(() => { eventsInFlight = null; });
  }
  return eventsInFlight;
}

// ── Concurrency limiter for ticker data fetches ──
// Prevents browser freeze from 80+ simultaneous ticker data requests
const MAX_CONCURRENT_TICKER_FETCHES = 6;
let activeFetches = 0;
const fetchQueue: Array<{ resolve: () => void }> = [];

async function acquireFetchSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENT_TICKER_FETCHES) {
    activeFetches++;
    return;
  }
  return new Promise((resolve) => {
    fetchQueue.push({ resolve });
  });
}

function releaseFetchSlot(): void {
  activeFetches--;
  const next = fetchQueue.shift();
  if (next) {
    activeFetches++;
    next.resolve();
  }
}

// In-flight request dedup: if two callers request the same ticker simultaneously,
// share a single fetch promise instead of firing two requests
const inFlightTickerFetches = new Map<string, Promise<RawTickerData>>();

// Decodes the flat API / static-file form (RLE "~N" → N nulls; nulls dropped) straight
// into typed arrays — no per-point tuple allocation.
function flatToCompact(metrics: Record<string, (number | string | null)[]>): CompactTicker {
  const out: CompactTicker = {};
  for (const [metric, encoded] of Object.entries(metrics)) {
    let n = 0, pos = 0;
    for (const item of encoded) {
      if (typeof item === "string" && item.startsWith("~")) pos += parseInt(item.slice(1)) || 0;
      else { if (item !== null && item !== undefined) n++; pos++; }
    }
    const i = new Int32Array(n), v = new Float64Array(n);
    let k = 0; pos = 0;
    for (const item of encoded) {
      if (typeof item === "string" && item.startsWith("~")) { pos += parseInt(item.slice(1)) || 0; continue; }
      if (item !== null && item !== undefined) { i[k] = pos; v[k] = item as number; k++; }
      pos++;
    }
    out[metric] = { i, v };
  }
  return out;
}

export async function getTickerRaw(symbol: string): Promise<RawTickerData> {
  const key = symbol.toUpperCase();
  const raw = await getTickerRawBase(key);
  // Alias the Universe-tab default pseudo-metrics ("EPS (Default)" …) onto the
  // record so every tuple-level consumer (pair-ratio legs, optimizer metric
  // selects, exports) resolves them for free. Attached per call — NOT cached —
  // because the resolution rules live in localStorage and can change.
  try {
    const metas = await getTickers();
    const meta = metas.find((t) => t.ticker.toUpperCase() === key);
    let out: RawTickerData | null = null;
    for (const slot of DEFAULT_SLOT_KEYS) {
      const pseudo = DEFAULT_METRIC_SLOTS[slot].pseudo;
      const tuples = raw[resolveDefaultMetricFor(pseudo, meta)];
      if (tuples) {
        out = out ?? copyRaw(raw);
        out[pseudo] = tuples;
      }
    }
    // Cross-company concept metrics ("Reported · Occupancy (Q)") alias this
    // company's own row the same way; the reported × market ratios ("P /
    // Reported FFO (TTM)") are computed from their resolved legs.
    for (const pseudo of reportedMetricNames()) {
      const resolved = resolveReportedMetric(pseudo, key);
      if (!resolved) continue;
      const tuples = raw[resolved] ?? (isDerivedSeriesMetric(resolved)
        ? derivedPairs(resolved, (s) => raw[s], { isPercentUnit: catalogIsPercent, conceptRow: conceptRowFor })
        : undefined);
      if (tuples) {
        out = out ?? copyRaw(raw);
        out[pseudo] = tuples;
      }
    }
    return out ?? raw;
  } catch {
    return raw;
  }
}

// Off-universe symbols only: fetch daily OHLCV from Yahoo and remap onto the
// global trading-date axis (the tuple model's [globalDateIndex, value] shape).
// Returns {} for a universe ticker (a curated ticker with no data is a genuine
// gap, not a Yahoo case) or when Yahoo has nothing. Any Yahoo date outside the
// workbook's global axis is dropped — off-universe data shares the same axis as
// the rest of the app.
async function yahooRawForKey(key: string): Promise<RawTickerData> {
  try {
    const metas = await getTickers();
    if (metas.some((t) => String(t.ticker).toUpperCase() === key)) return {};
  } catch { /* universe unknown — still attempt Yahoo */ }
  const { fetchYahooDaily } = await import("@/lib/yahooFallback");
  const y = await fetchYahooDaily(key);
  if (!y || !y.dates.length) return {};
  const globalDates = await getDates();
  const idxOf = new Map<string, number>();
  for (let i = 0; i < globalDates.length; i++) idxOf.set(globalDates[i], i);
  const close: RawMetricData = [];
  const open: RawMetricData = [];
  const high: RawMetricData = [];
  const low: RawMetricData = [];
  const volume: RawMetricData = [];
  for (let i = 0; i < y.dates.length; i++) {
    const gi = idxOf.get(y.dates[i]);
    if (gi === undefined) continue;
    if (Number.isFinite(y.closes[i])) close.push([gi, y.closes[i]]);
    if (Number.isFinite(y.opens[i])) open.push([gi, y.opens[i]]);
    if (Number.isFinite(y.highs[i])) high.push([gi, y.highs[i]]);
    if (Number.isFinite(y.lows[i])) low.push([gi, y.lows[i]]);
    if (Number.isFinite(y.volumes[i])) volume.push([gi, y.volumes[i]]);
  }
  if (!close.length) return {};
  const out: RawTickerData = { close, open, high, low };
  // Both names: fetchOhlcSeries and the volume metric read the workbook's.
  if (volume.length) {
    out.volume = volume;
    out["Volume (shares)"] = volume;
  }
  return out;
}

async function getTickerRawBase(key: string): Promise<RawTickerData> {
  if (tickerDataCache.has(key)) return tickerDataCache.get(key)!;
  const hit = compactCache.get(key);
  if (hit) {
    boundedSetIdle(compactCache, key, hit, COMPACT_CACHE_CAP, TICKER_CACHE_IDLE_MS); // refresh recency
    return lazyRaw(hit);
  }

  // Dedup: if this ticker is already being fetched, wait for that promise
  const existing = inFlightTickerFetches.get(key);
  if (existing) return existing;

  const fetchPromise = (async (): Promise<RawTickerData> => {
    await acquireFetchSlot();
    try {
      // Session-persistent cache: reuse a recent payload (TTL inside the module)
      try {
        const { idbGetFresh } = await import("@/lib/priceCacheIDB");
        const cached = await idbGetFresh(`dsc:${key}`);
        if (isCompactTicker(cached)) {
          boundedSetIdle(compactCache, key, cached, COMPACT_CACHE_CAP, TICKER_CACHE_IDLE_MS);
          return lazyRaw(cached);
        }
      } catch { /* IDB unavailable — network path below */ }

      let compact: CompactTicker = {};

      // Try API first (returns {dates, metrics} with decoded flat arrays)
      try {
        // Shared with tickerData's loader (lib/tickerApiFetch) — one download per ticker.
        const { fetchTickerApiJson } = await import("@/lib/tickerApiFetch");
        const apiData = await fetchTickerApiJson(key);
        if (apiData) compact = flatToCompact(apiData.metrics);
      } catch (_) {
        // API not available, fall back to static file
      }

      // Static file: contains raw RLE-encoded metric data (NOT tuple format)
      // Format: { close: [v1, v2, "~3", v3, ...], open: [...], ... }
      if (Object.keys(compact).length === 0) {
        try {
          const raw = await fetchJSON<Record<string, (number | string | null)[]>>(`tickers/${key}.json`);
          compact = flatToCompact(raw);
        } catch {
          // Neither the API nor a static file has data for this symbol.
        }
      }

      // Off-universe Yahoo fallback: a symbol with no workbook data that is NOT
      // one of the curated REIT universe tickers (e.g. AAPL, SPY, ^TNX typed into
      // a Charts / optimizer picker). Map Yahoo's daily OHLCV onto the global
      // trading-date axis so it lives in the same tuple model every consumer
      // expects. Returns {} (empty chart, not a throw) if Yahoo has nothing.
      if (Object.keys(compact).length === 0) {
        compact = tuplesToCompact(await yahooRawForKey(key));
      }

      if (Object.keys(compact).length > 0) {
        boundedSetIdle(compactCache, key, compact, COMPACT_CACHE_CAP, TICKER_CACHE_IDLE_MS);
        void import("@/lib/priceCacheIDB").then(({ idbPut }) => idbPut(`dsc:${key}`, compact)).catch(() => {});
      }
      return lazyRaw(compact);
    } finally {
      releaseFetchSlot();
      inFlightTickerFetches.delete(key);
    }
  })();

  inFlightTickerFetches.set(key, fetchPromise);
  return fetchPromise;
}

// ---- Slim records (a few metrics of a ticker) ----
// Basket legs need 1–3 metrics from each of ~10 members; the full record is
// ~5 MB decoded per ticker and goes through the 6-slot queue above, so a
// basket fundamental took two waves of multi-second downloads. A slim record
// is GET /api/ticker/<sym>?m=…, decoded exactly like the full one. A cached or
// in-flight full record is always preferred; any slim failure (older server,
// 404 → static / Yahoo fallback) goes through getTickerRaw.
// Same-tick requests per ticker merge, and fetched records serve any subset
// (lib/slimBatch) — several metrics of one name stay one request.
const slimCache = makeSlimLoader<RawTickerData>(async (key, ms) => {
  const { API_BASE } = await import("@/lib/queryClient");
  const qs = ms.map((m) => "m=" + encodeURIComponent(m)).join("&");
  const res = await fetch(`${API_BASE}/api/ticker/${encodeURIComponent(key)}?${qs}`);
  if (!res.ok) return null;
  const text = await res.text();
  const j = /^\s*</.test(text) ? null : JSON.parse(text);
  // An older server ignores ?m and sends everything — still correct.
  return j && Array.isArray(j.dates) && j.metrics && typeof j.metrics === "object" ? lazyRaw(flatToCompact(j.metrics)) : null;
});

function getTickerRawSlim(symbol: string, metrics: string[]): Promise<RawTickerData> {
  const key = symbol.toUpperCase();
  if (tickerDataCache.has(key) || compactCache.has(key) || inFlightTickerFetches.has(key)) return getTickerRaw(symbol);
  return slimCache.get(key, [...new Set(metrics)], () => getTickerRaw(symbol));
}

/** getTickerRaw limited to `metrics` (tuples keyed by metric, same shape) —
 *  for callers that read a few raw columns per name. "(Default)" pseudo
 *  metrics are resolved and aliased like getTickerRaw does; the full record is
 *  used when it's already loaded, or if the slim fetch fails. */
export async function getTickerSlim(symbol: string, metrics: string[]): Promise<RawTickerData> {
  const pseudo = metrics.filter(isDefaultMetricName);
  if (!pseudo.length) return getTickerRawSlim(symbol, metrics);
  const metas = await getTickers();
  const meta = metas.find((t) => t.ticker.toUpperCase() === symbol.toUpperCase());
  const alias = new Map(pseudo.map((p) => [p, resolveDefaultMetricFor(p, meta)] as const));
  const raw = await getTickerRawSlim(symbol, metrics.map((m) => alias.get(m) ?? m));
  let out: RawTickerData | null = null;
  for (const [p, r] of alias) {
    if (Object.prototype.hasOwnProperty.call(raw, p) || !raw[r]) continue; // full record: already aliased
    out = out ?? copyRaw(raw);
    out[p] = raw[r];
  }
  return out ?? raw;
}

/** Warm one slim record holding every series `metrics` read for `symbol`, so
 *  the per-metric getMetricSeries(…, { slim: true }) calls that follow — even
 *  sequential ones — share it instead of each making a request. */
export async function prefetchMetricSeries(symbol: string, metrics: string[]): Promise<void> {
  const metas = metrics.some((m) => isDefaultMetricName(canonicalMetric(m))) ? await getTickers() : null;
  const meta = metas?.find((t) => t.ticker === symbol);
  const inputs = metrics.flatMap((m) => {
    const c = canonicalMetric(m);
    return metricSeriesInputs(canonicalMetric(isDefaultMetricName(c) ? resolveDefaultMetricFor(c, meta) : c));
  });
  await getTickerRawSlim(symbol, inputs).catch(() => {});
}

/** Stored series getMetricSeries reads for `metric` (the metric, its derived
 *  sources, and close + estimate for the stale-multiple extension). */
function metricSeriesInputs(metric: string): string[] {
  const out = new Set<string>([metric, "close"]);
  for (const s of derivedSources(metric) ?? []) {
    out.add(s);
    for (const s2 of derivedSeriesSources(s) ?? []) out.add(s2);
  }
  // A fundamental transform needs the base's period-end companion too.
  const t = parseTransformName(metric);
  if (t) out.add(companionSeriesName(t.cadence));
  const pm = parseMultipleMetric(metric);
  if (pm) out.add(pm.estimateMetric);
  return [...out];
}

// ---- Decoding helpers ----

/** Convert [dateIndex, value][] pairs into an index→value Map */
function toIndexMap(pairs: RawMetricData): Map<number, number> {
  const map = new Map<number, number>();
  for (const [idx, val] of pairs) {
    map.set(idx, val);
  }
  return map;
}

/** Get value at a specific date index (or last non-null before it). A value
 *  older than the metric's freshness window (shared maxStaleLag) is stale →
 *  null, so as-of lookups never pass a years-old print off as current. */
function getValueAtDateIdx(metricMap: Map<number, number>, targetIdx: number, metric: string): number | null {
  if (metricMap.has(targetIdx)) return metricMap.get(targetIdx)!;
  let best: number | null = null;
  let bestIdx = -1;
  for (const [idx, val] of metricMap.entries()) {
    if (idx <= targetIdx && idx > bestIdx) { best = val; bestIdx = idx; }
  }
  return best !== null && isFreshAt(metric, bestIdx, targetIdx) ? best : null;
}

/** Get average of last N trading days ending at targetIdx (fresh values only) */
function getAverageOverDays(metricMap: Map<number, number>, targetIdx: number, avgDays: number, metric: string): number | null {
  const oldest = targetIdx - maxStaleLag(metric);
  const entries = Array.from(metricMap.entries())
    .filter(([idx]) => idx <= targetIdx && idx >= oldest)
    .sort((a, b) => b[0] - a[0])
    .slice(0, avgDays);
  if (entries.length === 0) return null;
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  return sum / entries.length;
}

// ---- High-level data functions (replicate server API endpoints) ----

/** Get OHLC candle data for a ticker (`slim`: fetch only open/high/low/close
 *  unless the full record is cached — see getTickerRawSlim). */
export async function getOhlcData(symbol: string, opts?: { slim?: boolean }): Promise<OhlcPoint[]> {
  const rawData = opts?.slim ? await getTickerRawSlim(symbol, ["open", "high", "low", "close"]) : await getTickerRaw(symbol);
  const dates = await getDates();

  const openMap = rawData.open ? toIndexMap(rawData.open) : new Map();
  const highMap = rawData.high ? toIndexMap(rawData.high) : new Map();
  const lowMap = rawData.low ? toIndexMap(rawData.low) : new Map();
  const closeMap = rawData.close ? toIndexMap(rawData.close) : new Map();

  const ohlc: OhlcPoint[] = [];
  for (const [idx, closeVal] of closeMap.entries()) {
    if (idx < dates.length) {
      ohlc.push({
        time: dates[idx],
        open: openMap.get(idx) ?? closeVal,
        high: highMap.get(idx) ?? closeVal,
        low: lowMap.get(idx) ?? closeVal,
        close: closeVal,
      });
    }
  }
  // Sort by time to ensure correct ordering
  ohlc.sort((a, b) => a.time.localeCompare(b.time));
  return ohlc;
}

/** One leg's closes by index on the global date axis, for a Pair Screener run:
 *  the same values getPairsData joins on. Null when the leg has none. */
export async function getCloseLegMap(ticker: string, dates: string[]): Promise<Map<number, number> | null> {
  const raw = await getTickerRawSlim(ticker, ["close"]);
  if (raw["close"]) return toIndexMap(raw["close"]);
  const pts = await getMetricSeries(ticker, "close", { slim: true }).catch(() => [] as TimeValue[]);
  if (!pts.length) return null;
  const at = new Map(dates.map((d, i) => [d, i]));
  const m = new Map<number, number>();
  for (const p of pts) { const gi = at.get(p.time); if (gi !== undefined && Number.isFinite(p.value)) m.set(gi, p.value); }
  return m;
}

/** Get time series for a specific metric of a ticker. `slim`: fetch only the
 *  series this metric reads instead of the full record (unless it's cached) —
 *  for many-ticker reads like basket legs. Same output either way. */
export async function getMetricSeries(symbol: string, metric: string, opts?: { slim?: boolean }): Promise<TimeValue[]> {
  metric = canonicalMetric(metric);
  // Default pseudo-metrics: resolve per ticker via the Universe-tab rules.
  if (isDefaultMetricName(metric)) {
    const metas = await getTickers();
    const resolved = resolveDefaultMetricFor(metric, metas.find((t) => t.ticker === symbol));
    // A virtual metric the company can't resolve (no row for the concept)
    // comes back as a non-pseudo sentinel; never recurse on the same name.
    if (resolved === metric || isDefaultMetricName(resolved)) return [];
    return getMetricSeries(symbol, resolved, opts);
  }
  // Client-derived event series (earnings drift): built from the name's prints +
  // closes in lib/eventSeries (dynamic import — that module reaches back here).
  if (metric === "Earnings drift (decayed)") {
    const { eventSeries } = await import("@/lib/eventSeries");
    return eventSeries(symbol, metric);
  }
  // Seasonal-rank forecasts (lib/seasonalRankSeries, same dynamic-import rule).
  if (isSeasonalMetric(metric)) {
    const { seasonalMetricSeries } = await import("@/lib/seasonalRankSeries");
    return seasonalMetricSeries(symbol, metric);
  }
  // Regime edge (lib/regimeEdgeSeries, same dynamic-import rule).
  if (isRegimeMetric(metric)) {
    const { regimeMetricSeries } = await import("@/lib/regimeEdgeSeries");
    return regimeMetricSeries(symbol, metric);
  }
  // Dividend yield − Treasury tenor (lib/divSpreadSeries, same dynamic-import rule).
  if (DIV_SPREAD_METRIC_NAMES.includes(metric)) {
    const { divSpreadSeries } = await import("@/lib/divSpreadSeries");
    return divSpreadSeries(symbol, metric);
  }
  // Roll-adjusted estimate (lib/revisionSeries, same dynamic-import rule).
  if (rollAdjustedBase(metric) !== null) {
    const { rollAdjustedSeries } = await import("@/lib/revisionSeries");
    return rollAdjustedSeries(symbol, metric);
  }
  const rawData = opts?.slim ? await getTickerRawSlim(symbol, metricSeriesInputs(metric)) : await getTickerRaw(symbol);
  return metricSeriesFromRaw(rawData, metric, await getDates());
}

/** getMetricSeries on an already-loaded record (`metric` canonical, not a
 *  "(Default)" pseudo-metric). */
function metricSeriesFromRaw(rawData: RawTickerData, metric: string, dates: string[]): TimeValue[] {
  // FY1 multiple not stored for this ticker → price ÷ fundamental.
  const ratio = computedRatioFor(rawData, metric);
  if (ratio) {
    return computeRatioSeries(rawData, ratio, metricMultiplier(metric))
      .filter(([idx]) => idx < dates.length)
      .map(([idx, val]) => ({ time: dates[idx], value: val }));
  }

  // Handle computed SI delta metrics
  if (SI_DELTA_DEFS[metric]) {
    const siPairs = rawData["Short Interest%"];
    if (!siPairs) return [];
    const deltaPairs = computeSIDeltaSeries(siPairs, SI_DELTA_DEFS[metric].lookback);
    const data: TimeValue[] = [];
    for (const [idx, val] of deltaPairs) {
      if (idx < dates.length) data.push({ time: dates[idx], value: val });
    }
    return data;
  }

  // Handle computed guidance-at-issuance metrics
  if (GUIDANCE_ISSUE_DEFS[metric]) {
    return computeGuidanceIssueSeries(rawData, GUIDANCE_ISSUE_DEFS[metric])
      .filter(([idx]) => idx < dates.length)
      .map(([idx, val]) => ({ time: dates[idx], value: val }));
  }

  // A derived name the view has no getter for (a company-scoped reported
  // ratio "P / Reported FFO (TTM) @ DLR", a TTM variant not in the standard
  // list): build it from the record's own series.
  const pairs = rawData[metric] ?? (isDerivedSeriesMetric(metric)
    ? derivedPairs(metric, (s) => rawData[s], { isPercentUnit: catalogIsPercent, conceptRow: conceptRowFor })
    : undefined);
  if (!pairs) return [];

  const mult = metricMultiplier(metric);
  const data: TimeValue[] = [];
  for (const [idx, val] of pairs) {
    if (idx < dates.length) {
      data.push({ time: dates[idx], value: val * mult });
    }
  }
  return extendStaleMultiplePairs(rawData, metric, dates, data, mult);
}

/** getMetricSeries for MANY tickers × a few stored metrics in one request
 *  (POST /api/batch-series) — same { time, value } output (×metricMultiplier).
 *  Short Interest / Ratings pulled every ticker's full record one by one
 *  (~75 × 0.8 MB) just for 1–3 series, so their history columns stayed blank
 *  for a minute or more. Per-ticker getMetricSeries only if the batch fails,
 *  or for derived metrics the batch doesn't build. */
export async function getMetricSeriesForTickers(
  tickers: string[],
  metrics: string[],
): Promise<Record<string, Record<string, TimeValue[]>>> {
  const canon = metrics.map(canonicalMetric);
  const derived = (m: string) => isDefaultMetricName(m) || !!SI_DELTA_DEFS[m] || !!GUIDANCE_ISSUE_DEFS[m] || isClientSeriesMetric(m);
  const out: Record<string, Record<string, TimeValue[]>> = {};
  const stored = canon.filter((m) => !derived(m));
  const [batch, dates] = await Promise.all([stored.length ? batchGetMetricSeries(stored) : Promise.resolve(null), getDates()]);
  for (const t of tickers) {
    out[t] = {};
    for (const m of canon) {
      // batch[t] absent = not a workbook ticker (off-universe / Yahoo symbol) —
      // per-ticker getMetricSeries handles those.
      if (batch && !derived(m) && batch[t]) {
        const mult = metricMultiplier(m);
        const pairs = batch[t][m] ?? [];
        out[t][m] = pairs.filter(([idx]) => idx < dates.length).map(([idx, v]) => ({ time: dates[idx], value: v * mult }));
      } else {
        out[t][m] = await getMetricSeries(t, m).catch(() => [] as TimeValue[]);
      }
    }
  }
  return out;
}

/** Sparse-pairs twin of tickerData's extendStaleMultiple: stored price
 *  multiples (P/FFO FY2, …) sometimes freeze days before close/estimates do
 *  (vendor lag). The stored columns equal close ÷ estimate exactly, so append
 *  the missing tail with that formula (estimate forward-filled). Stored
 *  values are never rewritten. */
function extendStaleMultiplePairs(
  rawData: RawTickerData,
  metric: string,
  dates: string[],
  data: TimeValue[],
  mult: number,
): TimeValue[] {
  if (!data.length || !dates.length) return data;
  const lastTime = data[data.length - 1].time;
  if (dates[dates.length - 1] <= lastTime) return data; // already fresh
  const pm = parseMultipleMetric(metric);
  if (!pm) return data;
  const estPairs = rawData[pm.estimateMetric];
  const closePairs = rawData["close"];
  if (!estPairs?.length || !closePairs?.length) return data;
  let lastIdx = dates.length - 1;
  while (lastIdx > 0 && dates[lastIdx] > lastTime) lastIdx--;
  let lastEst: number | null = null;
  let lastEstIdx = -1;
  for (const [i, v] of estPairs) {
    if (i <= lastIdx && i > lastEstIdx && Number.isFinite(v) && v !== 0) { lastEstIdx = i; lastEst = v; }
  }
  // Multiples are only defined for a POSITIVE estimate (vendors stop P/E once
  // earnings turn negative) — a non-positive one ends the extension.
  if (lastEst != null && lastEst <= 0) lastEst = null;
  const estByIdx = new Map<number, number>(estPairs.filter(([i]) => i > lastIdx) as [number, number][]);
  const closeByIdx = new Map<number, number>(closePairs.filter(([i]) => i > lastIdx) as [number, number][]);
  for (let i = lastIdx + 1; i < dates.length; i++) {
    const e = estByIdx.get(i);
    if (e != null && Number.isFinite(e) && e !== 0) lastEst = e > 0 ? e : null;
    const c = closeByIdx.get(i);
    if (lastEst != null && c != null && Number.isFinite(c) && c > 0) {
      data.push({ time: dates[i], value: (c / lastEst) * mult });
    }
  }
  return data;
}

/** Get a metric value for ALL tickers at a specific date, with optional averaging */
export async function getMetricForAllTickers(
  metric: string,
  dateParam?: string,
  avgDays?: number
): Promise<RankRow[]> {
  const tickersMeta = await getTickers();
  const dates = await getDates();

  // Find target date index
  let targetIdx = dates.length - 1;
  if (dateParam) {
    const found = dates.indexOf(dateParam);
    if (found >= 0) {
      targetIdx = found;
    } else {
      for (let i = dates.length - 1; i >= 0; i--) {
        if (dates[i] <= dateParam) { targetIdx = i; break; }
      }
    }
  }

  const mult = metricMultiplier(metric);
  const tickerMetaMap = new Map(tickersMeta.map(t => [t.ticker, t]));

  // Try server-side batch first (single request vs 82 per-ticker fetches)
  // Server now handles SI delta metrics natively, so always send the metric directly
  const batchData = await batchGetMetricValues([metric], targetIdx, avgDays);

  if (batchData) {
    // Fast path: build results from batch data
    const results: RankRow[] = tickersMeta.map(t => {
      const values = batchData[t.ticker];
      const raw = values ? (values[metric] ?? null) : null;
      return {
        ticker: t.ticker, name: t.name,
        subindustry: t.subindustry || "", industry: t.industry || "",
        economy: t.economy || "", sector: t.sector || "",
        subsector: t.subsector || "", industryGroup: t.industryGroup || "",
        value: raw !== null ? raw * mult : null,
      };
    });
    return results;
  }

  // Fallback: client-side per-ticker loading
  const results: RankRow[] = [];
  const batchSize = 20;
  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const base: RankRow = {
          ticker: t.ticker, name: t.name,
          subindustry: t.subindustry || "", industry: t.industry || "",
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          value: null,
        };
        try {
          const rawData = await getTickerRaw(t.ticker);
          if (SI_DELTA_DEFS[metric]) {
            const siPairs = rawData["Short Interest%"];
            if (siPairs) base.value = getSIDeltaAtIdx(siPairs, targetIdx, SI_DELTA_DEFS[metric].lookback);
            return base;
          }
          if (!rawData[metric]) return base;
          const metricMap = toIndexMap(rawData[metric]);
          const raw = (avgDays && avgDays > 1)
            ? getAverageOverDays(metricMap, targetIdx, avgDays, metric)
            : getValueAtDateIdx(metricMap, targetIdx, metric);
          base.value = raw !== null ? raw * mult : null;
        } catch { /* skip */ }
        return base;
      })
    );
    results.push(...batchResults);
  }
  return results;
}

/** Get scatter data for all tickers (x, y, optional z) at a specific date */
// ── Server-side batch metric fetching (avoids loading all ticker files client-side) ──
/** The latest value of several metrics for every ticker in ONE request (one
 *  server scan of the ticker files, where a call per metric costs a scan each):
 *  { metric: { ticker: value } }, display units, finite values only. Falls back
 *  to getMetricForAllTickers per metric when the batch endpoint fails. */
export async function getLatestMetricsForAllTickers(metrics: readonly string[]): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = Object.fromEntries(metrics.map((m) => [m, {}]));
  const dates = await getDates();
  const batch = await batchGetMetricValues([...metrics], dates.length - 1);
  if (batch) {
    const mult = Object.fromEntries(metrics.map((m) => [m, metricMultiplier(m)]));
    for (const [ticker, vals] of Object.entries(batch)) {
      for (const m of metrics) {
        const v = vals?.[m];
        if (typeof v === "number" && Number.isFinite(v)) out[m][ticker] = v * mult[m];
      }
    }
    return out;
  }
  for (const m of metrics) {
    for (const r of await getMetricForAllTickers(m)) if (r.value != null && Number.isFinite(r.value)) out[m][r.ticker] = r.value;
  }
  return out;
}

async function batchGetMetricValues(
  metrics: string[],
  dateIdx: number,
  avgDays?: number
): Promise<Record<string, Record<string, number | null>> | null> {
  try {
    const { API_BASE, apiRequest } = await import("@/lib/queryClient");
    const resp = await apiRequest("POST", "/api/batch-metrics", {
      metrics,
      dateIdx,
      avgDays: avgDays || 0,
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json.data || null;
  } catch {
    return null;
  }
}

/** Full stored series of a few metrics for every ticker in one request
 *  (POST /api/batch-series): { ticker: { metric: [dateIdx, value][] } }, raw
 *  stored units. null when the endpoint isn't available (callers fall back to
 *  per-ticker loading). Memoized per metric set for the session. */
const batchSeriesMemo = new Map<string, Promise<Record<string, Record<string, RawMetricData>> | null>>();
export function batchGetMetricSeries(metrics: string[]): Promise<Record<string, Record<string, RawMetricData>> | null> {
  const key = JSON.stringify([...metrics].sort());
  const hit = batchSeriesMemo.get(key);
  if (hit) return hit;
  const p = (async () => {
    try {
      const { apiRequest } = await import("@/lib/queryClient");
      const resp = await apiRequest("POST", "/api/batch-series", { metrics });
      if (!resp.ok) return null;
      const json = await resp.json();
      const data = json?.data;
      if (!data || typeof data !== "object") return null;
      const out: Record<string, Record<string, RawMetricData>> = {};
      for (const [ticker, ms] of Object.entries(data as Record<string, Record<string, { i: number[]; v: number[] }>>)) {
        out[ticker] = {};
        for (const [m, sv] of Object.entries(ms)) out[ticker][m] = sv.i.map((idx, k) => [idx, sv.v[k]] as [number, number]);
      }
      return out;
    } catch {
      return null;
    }
  })();
  batchSeriesMemo.set(key, p);
  p.then((r) => { if (!r) batchSeriesMemo.delete(key); });
  return p;
}

export async function getScatterData(
  metricX: string,
  metricY: string,
  metricZ?: string,
  dateParam?: string,
  avgDays?: number,
  colorMetric?: string,
): Promise<{ points: ScatterPoint[]; resolvedDate: string }> {
  const tickersMeta = await getTickers();
  const dates = await getDates();

  let targetIdx = dates.length - 1;
  if (dateParam) {
    const found = dates.indexOf(dateParam);
    if (found >= 0) {
      targetIdx = found;
    } else {
      for (let i = dates.length - 1; i >= 0; i--) {
        if (dates[i] <= dateParam) { targetIdx = i; break; }
      }
    }
  }

  // Collect all metrics needed (filter out SI delta computed metrics — those need raw data)
  const allMetrics = [metricX, metricY, ...(metricZ ? [metricZ] : []), ...(colorMetric ? [colorMetric] : [])];
  const directMetrics = allMetrics.filter(m => !SI_DELTA_DEFS[m]);
  const hasSIDelta = allMetrics.some(m => SI_DELTA_DEFS[m]);
  if (hasSIDelta) directMetrics.push("Short Interest%");
  const uniqueMetrics = [...new Set(directMetrics)];

  // Try server-side batch first (single request, returns ~10KB instead of ~100MB)
  const batchData = await batchGetMetricValues(uniqueMetrics, targetIdx, avgDays);

  if (batchData) {
    // Fast path: build scatter points from batch data
    const tickerMetaMap = new Map(tickersMeta.map(t => [t.ticker, t]));
    const results: ScatterPoint[] = [];

    for (const [ticker, values] of Object.entries(batchData)) {
      const t = tickerMetaMap.get(ticker);
      if (!t) continue;

      const getValue = (metricName: string): number | null => {
        if (SI_DELTA_DEFS[metricName]) {
          // SI delta needs raw SI% data — batch doesn't support this directly
          // Fall back to null for now (rare use case)
          return null;
        }
        const raw = values[metricName] ?? null;
        return raw !== null ? raw * metricMultiplier(metricName) : null;
      };

      results.push({
        ticker: t.ticker,
        name: t.name,
        subindustry: t.subindustry || "",
        industry: t.industry || "",
        economy: t.economy || "",
        sector: t.sector || "",
        subsector: t.subsector || "",
        industryGroup: t.industryGroup || "",
        x: getValue(metricX),
        y: getValue(metricY),
        z: metricZ ? getValue(metricZ) : null,
        colorVal: colorMetric ? getValue(colorMetric) : null,
      });
    }

    // Add tickers that weren't in batch (no data)
    for (const t of tickersMeta) {
      if (!batchData[t.ticker]) {
        results.push({
          ticker: t.ticker, name: t.name,
          subindustry: t.subindustry || "", industry: t.industry || "",
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          x: null, y: null, z: null, colorVal: null,
        });
      }
    }

    return { points: results, resolvedDate: dates[targetIdx] };
  }

  // Fallback: client-side per-ticker loading (static deployment)
  const results: ScatterPoint[] = [];
  const batchSize = 20;
  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const base: ScatterPoint = {
          ticker: t.ticker,
          name: t.name,
          subindustry: t.subindustry || "",
          industry: t.industry || "",
          economy: t.economy || "",
          sector: t.sector || "",
          subsector: t.subsector || "",
          industryGroup: t.industryGroup || "",
          x: null,
          y: null,
          z: null,
          colorVal: null,
        };

        try {
          const rawData = await getTickerRaw(t.ticker);
          const getValue = (metricName: string): number | null => {
            if (SI_DELTA_DEFS[metricName]) {
              const siPairs = rawData["Short Interest%"];
              return siPairs ? getSIDeltaAtIdx(siPairs, targetIdx, SI_DELTA_DEFS[metricName].lookback) : null;
            }
            if (!rawData[metricName]) return null;
            const metricMap = toIndexMap(rawData[metricName]);
            const raw = (avgDays && avgDays > 1)
              ? getAverageOverDays(metricMap, targetIdx, avgDays, metricName)
              : getValueAtDateIdx(metricMap, targetIdx, metricName);
            return raw !== null ? raw * metricMultiplier(metricName) : null;
          };
          base.x = getValue(metricX);
          base.y = getValue(metricY);
          if (metricZ) base.z = getValue(metricZ);
          if (colorMetric) base.colorVal = getValue(colorMetric);
        } catch {
          // skip
        }
        return base;
      })
    );
    results.push(...batchResults);
  }

  return { points: results, resolvedDate: dates[targetIdx] };
}

/** Compute formula: seriesA op seriesB (or seriesA op constant) */
export async function computeFormula(
  tickerA: string,
  metricA: string,
  operator: string,
  tickerB?: string,
  metricB?: string,
  constant?: number
): Promise<TimeValue[]> {
  const dates = await getDates();

  const pairsToDateMap = (pairs: RawMetricData): Map<string, number> => {
    const map = new Map<string, number>();
    for (const [idx, val] of pairs) {
      if (idx < dates.length) {
        map.set(dates[idx], val);
      }
    }
    return map;
  };

  const rawA = await getTickerRaw(tickerA);
  if (!rawA[metricA]) throw new Error(`Metric ${metricA} not found for ${tickerA}`);
  const mapA = pairsToDateMap(rawA[metricA]);

  const useConstant = constant !== undefined && constant !== null;
  let mapB: Map<string, number> | null = null;
  if (!useConstant && tickerB && metricB) {
    const rawB = await getTickerRaw(tickerB);
    if (!rawB[metricB]) throw new Error(`Metric ${metricB} not found for ${tickerB}`);
    mapB = pairsToDateMap(rawB[metricB]);
  }

  const result: TimeValue[] = [];
  for (const [date, valA] of mapA.entries()) {
    let valB: number | undefined;
    if (useConstant) {
      valB = constant!;
    } else if (mapB) {
      valB = mapB.get(date);
    }
    if (valB === undefined) continue;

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
  return result;
}

/** Compute pairs trading data (ratio, log ratio, spread, z-score, correlation) */
export async function getPairsData(
  tickerA: string,
  tickerB: string,
  metricA: string = "close",
  metricB: string = "close",
  zWindow: number = 60,
  betaLookback: number = 52,
  spreadZWindow: number = 8,
  olsResidWindow: number = 52,
  // Pre-resolved series for synthetic legs (e.g. BASKET: tokens) — dated values
  // that replace the workbook fetch for that leg. Metric pickers don't apply to
  // overridden legs (baskets are close-only aggregates).
  overrides?: {
    a?: { dates: string[]; values: number[] } | null;
    b?: { dates: string[]; values: number[] } | null;
  },
  /** As-of replay: ignore bars after this date (YYYY-MM-DD), so z-scores,
   *  cointegration and backtests are what they would have been that day. */
  endDate?: string | null,
  /** Compute on weekly / monthly bars (frequency plan F3 #5): the joint daily rows collapse to
   *  each week's / month's last joint row (dated that day; the current period's bar is its latest
   *  day so far), and every window above counts those bars. Absent = daily. */
  barMode: BarMode = "daily",
): Promise<PairsData> {
  // Default pseudo-metrics resolve per LEG: each ticker uses its own
  // company-default metric (e.g. GB leg → EPRA EPS, US leg → FFO FY2).
  if (isDefaultMetricName(metricA) || isDefaultMetricName(metricB)) {
    const metas = await getTickers();
    if (isDefaultMetricName(metricA)) {
      metricA = resolveDefaultMetricFor(metricA, metas.find((t) => t.ticker === tickerA));
    }
    if (isDefaultMetricName(metricB)) {
      metricB = resolveDefaultMetricFor(metricB, metas.find((t) => t.ticker === tickerB));
    }
  }
  const dates = await getDates();

  const dateIdx = new Map<string, number>();
  for (let i = 0; i < dates.length; i++) dateIdx.set(dates[i], i);
  const overrideToMap = (o: { dates: string[]; values: number[] }): Map<number, number> => {
    const m = new Map<number, number>();
    for (let k = 0; k < o.dates.length; k++) {
      const gi = dateIdx.get(o.dates[k]);
      const v = o.values[k];
      if (gi !== undefined && Number.isFinite(v)) m.set(gi, v);
    }
    return m;
  };

  // A reported (print) leg is sparse — one point per report date — so the
  // date join below would only keep days both companies printed on. Carry each
  // print forward over the metric's freshness window first (a basket leg's
  // weighted average already is, lib/basketMetricSeries).
  const carry = (m: Map<number, number>, metric: string): Map<number, number> => {
    if (!isPrintSeriesMetric(metric) || m.size === 0) return m;
    const lag = maxStaleLag(metric);
    const out = new Map<number, number>();
    const idxs = [...m.keys()].sort((a, b) => a - b);
    for (let k = 0; k < idxs.length; k++) {
      const end = Math.min(k + 1 < idxs.length ? idxs[k + 1] - 1 : idxs[k] + lag, idxs[k] + lag, dates.length - 1);
      for (let i = idxs[k]; i <= end; i++) out.set(i, m.get(idxs[k])!);
    }
    return out;
  };
  // A leg the slim record does not store (a transform, a reported × market
  // ratio resolved per company, a client-derived series) comes through
  // getMetricSeries, which computes it; stored legs keep the raw tuples.
  const legMap = async (ticker: string, metric: string): Promise<Map<number, number>> => {
    const raw = await getTickerRawSlim(ticker, [metric]); // one series per leg
    if (raw[metric]) return carry(toIndexMap(raw[metric]), metric);
    const pts = await getMetricSeries(ticker, metric, { slim: true }).catch(() => [] as TimeValue[]);
    if (!pts.length) throw new Error(`${metric} not found for ${ticker}`);
    return carry(overrideToMap({ dates: pts.map((p) => p.time), values: pts.map((p) => p.value) }), metric);
  };
  let mapA: Map<number, number>;
  if (overrides?.a) {
    mapA = overrideToMap(overrides.a);
  } else {
    mapA = await legMap(tickerA, metricA);
  }
  let mapB: Map<number, number>;
  if (overrides?.b) {
    mapB = overrideToMap(overrides.b);
  } else {
    mapB = await legMap(tickerB, metricB);
  }

  const priceA: TimeValue[] = [];
  const priceB: TimeValue[] = [];
  const ratio: TimeValue[] = [];
  const logRatio: TimeValue[] = [];
  const spread: TimeValue[] = [];

  let lastKey = Number.NaN;
  for (let i = 0; i < dates.length; i++) {
    if (endDate && dates[i] > endDate) break;
    const a = mapA.get(i);
    const b = mapB.get(i);
    if (a !== undefined && b !== undefined && b !== 0 && a > 0 && b > 0) {
      const t = dates[i];
      if (barMode !== "daily") {
        // Same week / month as the previous joint row: this later day replaces it.
        const k = barKey(t, barMode);
        if (k === lastKey) { priceA.pop(); priceB.pop(); ratio.pop(); logRatio.pop(); spread.pop(); }
        lastKey = k;
      }
      priceA.push({ time: t, value: a });
      priceB.push({ time: t, value: b });
      ratio.push({ time: t, value: a / b });
      logRatio.push({ time: t, value: Math.log(a / b) });
      spread.push({ time: t, value: a - b });
    }
  }

  // Rolling z-score of log ratio
  const zScore: TimeValue[] = [];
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

  // Rolling correlation of log returns
  const corrWindow = zWindow;
  const correlation: TimeValue[] = [];
  const retA: TimeValue[] = [];
  const retB: TimeValue[] = [];
  for (let i = 1; i < priceA.length; i++) {
    retA.push({ time: priceA[i].time, value: Math.log(priceA[i].value / priceA[i - 1].value) });
    retB.push({ time: priceB[i].time, value: Math.log(priceB[i].value / priceB[i - 1].value) });
  }
  for (let i = corrWindow - 1; i < retA.length; i++) {
    let sumA2 = 0, sumB2 = 0;
    for (let j = i - corrWindow + 1; j <= i; j++) { sumA2 += retA[j].value; sumB2 += retB[j].value; }
    const meanA2 = sumA2 / corrWindow;
    const meanB2 = sumB2 / corrWindow;
    let covAB = 0, varAA = 0, varBB = 0;
    for (let j = i - corrWindow + 1; j <= i; j++) {
      const da = retA[j].value - meanA2;
      const db = retB[j].value - meanB2;
      covAB += da * db;
      varAA += da * da;
      varBB += db * db;
    }
    const denom = Math.sqrt(varAA * varBB);
    const corr = denom === 0 ? 0 : covAB / denom;
    correlation.push({ time: retA[i].time, value: Math.round(corr * 10000) / 10000 });
  }

  // Rolling beta (hedge ratio) via rolling OLS of log returns A on B
  const rollingBeta: TimeValue[] = [];
  const rollingR2: TimeValue[] = [];
  const betaWindow = zWindow;
  for (let i = betaWindow - 1; i < retA.length; i++) {
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0, sumYY = 0;
    for (let j = i - betaWindow + 1; j <= i; j++) {
      const x = retB[j].value;
      const y = retA[j].value;
      sumX += x; sumY += y;
      sumXY += x * y; sumXX += x * x; sumYY += y * y;
    }
    const n = betaWindow;
    const meanX = sumX / n;
    const meanY = sumY / n;
    const ssXX = sumXX - n * meanX * meanX;
    const ssXY = sumXY - n * meanX * meanY;
    const ssYY = sumYY - n * meanY * meanY;
    const beta = ssXX === 0 ? 0 : ssXY / ssXX;
    const r2 = (ssXX === 0 || ssYY === 0) ? 0 : (ssXY * ssXY) / (ssXX * ssYY);
    rollingBeta.push({ time: retA[i].time, value: Math.round(beta * 10000) / 10000 });
    rollingR2.push({ time: retA[i].time, value: Math.round(r2 * 10000) / 10000 });
  }

  // Beta-adjusted spread: Price_A - beta * Price_B (using full-sample OLS on log prices)
  const betaAdjSpread: TimeValue[] = [];
  const eg = engleGrangerStats(priceA.map((p) => p.value), priceB.map((p) => p.value));
  const { hedgeRatio, residuals } = eg;
  const cointStats: PairsData["cointStats"] = eg.cointStats;
  for (let i = 0; i < priceA.length; i++) {
    betaAdjSpread.push({ time: priceA[i].time, value: Math.round(residuals[i] * 10000) / 10000 });
  }

  // ── Model 1: Short-term Spread Z (dual-window) ──
  // spread_t = log(A_t) - beta_t * log(B_t) where beta from rolling OLS with betaLookback
  // z = (spread - SMA(spread, spreadZWindow)) / StdDev(spread, spreadZWindow)
  const spreadZ: TimeValue[] = [];
  if (priceA.length >= betaLookback) {
    // Build arrays of log prices aligned with priceA/priceB
    const logA: number[] = priceA.map(d => Math.log(d.value));
    const logB: number[] = priceB.map(d => Math.log(d.value));

    // Rolling beta on log prices (not returns) — regress log(A) on log(B)
    const rollingSpread: { time: string; value: number }[] = [];
    for (let i = betaLookback - 1; i < logA.length; i++) {
      let sX = 0, sY = 0, sXY = 0, sXX = 0;
      for (let j = i - betaLookback + 1; j <= i; j++) {
        sX += logB[j]; sY += logA[j];
        sXY += logB[j] * logA[j]; sXX += logB[j] * logB[j];
      }
      const mX = sX / betaLookback;
      const mY = sY / betaLookback;
      const dXX = sXX - betaLookback * mX * mX;
      const dXY = sXY - betaLookback * mX * mY;
      const b = dXX === 0 ? 1 : dXY / dXX;
      const sprd = logA[i] - b * logB[i];
      rollingSpread.push({ time: priceA[i].time, value: sprd });
    }

    // Z-score the spread over spreadZWindow
    for (let i = spreadZWindow - 1; i < rollingSpread.length; i++) {
      let sum = 0, sumSq = 0;
      for (let j = i - spreadZWindow + 1; j <= i; j++) {
        sum += rollingSpread[j].value;
        sumSq += rollingSpread[j].value ** 2;
      }
      const mean = sum / spreadZWindow;
      const variance = sumSq / spreadZWindow - mean ** 2;
      const std = Math.sqrt(Math.max(0, variance));
      const z = std === 0 ? 0 : (rollingSpread[i].value - mean) / std;
      spreadZ.push({ time: rollingSpread[i].time, value: Math.round(z * 10000) / 10000 });
    }
  }

  // ── Model 2: OLS Residual Z (rolling OLS with intercept) ──
  // residual_t = log(A_t) - (alpha_t + beta_t * log(B_t)) from rolling window
  // z = residual_t / StdDev(residuals over window)
  const olsResidZ: TimeValue[] = [];
  if (priceA.length >= olsResidWindow) {
    const logA2: number[] = priceA.map(d => Math.log(d.value));
    const logB2: number[] = priceB.map(d => Math.log(d.value));

    for (let i = olsResidWindow - 1; i < logA2.length; i++) {
      olsResidZ.push({ time: priceA[i].time, value: olsResidZAt(logA2, logB2, i, olsResidWindow) });
    }
  }

  // ── Historical Percentile Rank of Ratio ──
  // At each point, what % of all prior ratio observations are <= current value?
  // This gives a 0–100 score that moves in the same direction as the ratio.
  const percentileRank: TimeValue[] = [];
  if (ratio.length > 0) {
    // Use a sorted array approach for efficiency
    const sortedHistory: number[] = [];
    const binaryInsert = (arr: number[], val: number) => {
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (arr[mid] < val) lo = mid + 1; else hi = mid;
      }
      arr.splice(lo, 0, val);
      return lo;
    };
    const binaryRank = (arr: number[], val: number): number => {
      // Count how many values in sorted arr are <= val
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (arr[mid] <= val) lo = mid + 1; else hi = mid;
      }
      return lo;
    };
    for (let i = 0; i < ratio.length; i++) {
      binaryInsert(sortedHistory, ratio[i].value);
      // Percentile = (# values <= current) / total * 100
      const rank = binaryRank(sortedHistory, ratio[i].value);
      const pct = (rank / sortedHistory.length) * 100;
      percentileRank.push({ time: ratio[i].time, value: Math.round(pct * 100) / 100 });
    }
  }

  return { priceA, priceB, ratio, logRatio, spread, zScore, spreadZ, olsResidZ,
           correlation, rollingBeta, betaAdjSpread, rollingR2, percentileRank, cointStats };
}

/** Get multiple metrics for all tickers at a specific date (for composite screener) */
export async function getMultiMetricForAllTickers(
  metrics: string[],
  dateParam?: string,
  avgDays?: number
): Promise<(ClassifiedBase & { values: Record<string, number | null> })[]> {
  // Default pseudo-metrics: fetch every metric the rules reference, then pick
  // the resolved one per ticker (rows carry the classification meta needed).
  // "Reported · …" concept metrics are NOT expanded: the server resolves them
  // per ticker itself (encodedMetric), so one request covers every company.
  const pseudoMetrics = metrics.filter((m) => isDefaultMetricName(m) && !isReportedMetric(m));
  if (pseudoMetrics.length > 0) {
    const expanded = [
      ...new Set([
        ...metrics.filter((m) => !isDefaultMetricName(m)),
        ...pseudoMetrics.flatMap((p) => referencedMetricsFor(p)),
      ]),
    ];
    const rows = await getMultiMetricForAllTickers(expanded, dateParam, avgDays);
    return rows.map((r) => ({
      ...r,
      values: {
        ...r.values,
        ...Object.fromEntries(
          pseudoMetrics.map((p) => [p, r.values[resolveDefaultMetricFor(p, r)] ?? null])
        ),
      },
    }));
  }
  const tickersMeta = await getTickers();
  const dates = await getDates();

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

  // Client-series metrics: value at the as-of date from each name's series
  // (mean of the last `avgDays` points on or before it when averaging), merged
  // onto the rows of the stored metrics.
  const clientMetrics = metrics.filter(isClientSeriesMetric);
  if (clientMetrics.length > 0) {
    const stored = metrics.filter((m) => !isClientSeriesMetric(m));
    const rows = stored.length > 0
      ? await getMultiMetricForAllTickers(stored, dateParam, avgDays)
      : tickersMeta.map((t) => ({
        ticker: t.ticker, name: t.name,
        economy: t.economy || "", sector: t.sector || "",
        subsector: t.subsector || "", industryGroup: t.industryGroup || "",
        industry: t.industry || "", subindustry: t.subindustry || "",
        values: {} as Record<string, number | null>,
      }));
    const asOf = dates[targetIdx];
    const n = Math.max(1, Math.floor(avgDays ?? 0));
    let i = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (;;) {
        const k = i++; const row = rows[k]; if (!row) return;
        for (const m of clientMetrics) {
          const series = await getMetricSeries(row.ticker, m).catch(() => [] as TimeValue[]);
          const upTo = series.filter((p) => p.time <= asOf && Number.isFinite(p.value));
          if (!upTo.length) { row.values[m] = null; continue; }
          const tail = upTo.slice(-n);
          row.values[m] = tail.reduce((s, p) => s + p.value, 0) / tail.length;
        }
      }
    }));
    return rows;
  }

  // Separate SI delta metrics (need client-side computation) from direct metrics
  const directMetrics = metrics.filter(m => !SI_DELTA_DEFS[m]);
  const siDeltaMetrics = metrics.filter(m => SI_DELTA_DEFS[m]);
  const fetchMetrics = [...directMetrics];
  if (siDeltaMetrics.length > 0) fetchMetrics.push("Short Interest%");
  const uniqueFetchMetrics = [...new Set(fetchMetrics)];

  // Try server-side batch first
  const batchData = uniqueFetchMetrics.length > 0
    ? await batchGetMetricValues(uniqueFetchMetrics, targetIdx, avgDays)
    : null;

  // SI Δ metrics are computed client-side from the Short Interest% history —
  // fetched for every ticker in ONE batch request (not each ticker's full record).
  const siSeries = batchData && siDeltaMetrics.length > 0 ? await batchGetMetricSeries(["Short Interest%"]) : null;

  if (batchData && (siDeltaMetrics.length === 0 || siSeries)) {
    // Fast path: server batch values (+ SI Δ from the batch Short Interest% series)
    return tickersMeta.map(t => {
      const values: Record<string, number | null> = {};
      const tickerData = batchData[t.ticker];
      for (const metric of metrics) {
        if (SI_DELTA_DEFS[metric]) {
          const siPairs = siSeries?.[t.ticker]?.["Short Interest%"];
          values[metric] = siPairs ? getSIDeltaAtIdx(siPairs, targetIdx, SI_DELTA_DEFS[metric].lookback) : null;
          continue;
        }
        const raw = tickerData ? (tickerData[metric] ?? null) : null;
        values[metric] = raw !== null ? raw * metricMultiplier(metric) : null;
      }
      return {
        ticker: t.ticker, name: t.name,
        economy: t.economy || "", sector: t.sector || "",
        subsector: t.subsector || "", industryGroup: t.industryGroup || "",
        industry: t.industry || "", subindustry: t.subindustry || "",
        values,
      };
    });
  }

  // Fallback: client-side per-ticker loading
  const results: (ClassifiedBase & { values: Record<string, number | null> })[] = [];
  const batchSize = 20;
  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const row: ClassifiedBase & { values: Record<string, number | null> } = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          values: {},
        };
        try {
          const rawData = await getTickerRaw(t.ticker);
          for (const metric of metrics) {
            if (SI_DELTA_DEFS[metric]) {
              const siPairs = rawData["Short Interest%"];
              row.values[metric] = siPairs ? getSIDeltaAtIdx(siPairs, targetIdx, SI_DELTA_DEFS[metric].lookback) : null;
              continue;
            }
            if (!rawData[metric]) { row.values[metric] = null; continue; }
            const metricMap = toIndexMap(rawData[metric]);
            const raw = (avgDays && avgDays > 1)
              ? getAverageOverDays(metricMap, targetIdx, avgDays, metric)
              : getValueAtDateIdx(metricMap, targetIdx, metric);
            row.values[metric] = raw !== null ? raw * metricMultiplier(metric) : null;
          }
        } catch { /* skip */ }
        return row;
      })
    );
    results.push(...batchResults);
  }
  return results;
}

/** Get trailing N values of a metric for a ticker (for sparklines / historical percentile) */
// One name per valuation multiple. The FY1 multiples used to exist twice: the
// workbook's stored "P/FFO (FY1)" and an on-the-fly "P/FFO FY1". The stored
// name is the only one now; old saved charts / presets that still say
// "P/FFO FY1" resolve to it.
const LEGACY_METRIC_ALIASES: Record<string, string> = {
  "P/FFO FY1": "P/FFO (FY1)",
  "P/AFFO FY1": "P/AFFO (FY1)",
  "P/E FY1": "P/E (FY1)",
  "EV/EBITDA FY1": "EV/EBITDA (FY1)",
  // Renamed/retired picker names (HVOL → HV, old EBITDA/Sales growth names)
  ...RENAMED_METRICS,
};

/** The one current name for a metric (maps retired duplicate names). */
export function canonicalMetric(metric: string): string {
  return LEGACY_METRIC_ALIASES[metric] ?? metric;
}

// Fallback for tickers whose workbook doesn't store the multiple (e.g. FactSet
// has no EV/EBITDA FY1): price ÷ per-share fundamental (or fundamental ÷ price
// for a yield), aligned by date index, under the SAME name as the stored one.
// A stored series always wins.
const COMPUTED_RATIO_METRICS: Record<string, { num: string; den: string }> = {
  "P/FFO (FY1)":     { num: "close", den: "FFO FY1" },
  "P/AFFO (FY1)":    { num: "close", den: "AFFO FY1" },
  "P/E (FY1)":       { num: "close", den: "EPS FY1" },
  "EV/EBITDA (FY1)": { num: "Enterprise Value", den: "EBITDA FY1" },
  "FFO Yield FY1":   { num: "FFO FY1", den: "close" }, // inverse: fundamental ÷ price
};

/** True for multiples that may be computed per ticker when not stored. */
export function isComputedRatioMetric(metric: string): boolean {
  return canonicalMetric(metric) in COMPUTED_RATIO_METRICS;
}

/** The computed fallback for `metric`, only when the ticker doesn't store it. */
function computedRatioFor(rawData: RawTickerData, metric: string) {
  const ratio = COMPUTED_RATIO_METRICS[metric];
  return ratio && !rawData[metric]?.length ? ratio : undefined;
}

// ---- Series availability (docs/series-availability-plan.md) ----
// A picker metric is offered only when it's backed: stored for the ticker, or
// derived from series the ticker stores. Synthetic namespaces (attribution
// series) have no ticker rows and are always allowed.
const SYNTHETIC_METRIC_PREFIXES = ["Attr: ", "__"];

/** Stored series a derived metric needs for one ticker; null when not derived. */
export function derivedSources(metric: string, meta?: TickerMeta): string[] | null {
  metric = canonicalMetric(metric);
  if (isDefaultMetricName(metric)) return [resolveDefaultMetricFor(metric, meta)];
  if (SI_DELTA_DEFS[metric]) return ["Short Interest%"];
  const g = GUIDANCE_ISSUE_DEFS[metric];
  if (g) return [g.guidance, (g.vsCons ?? g.cons)!];
  const r = COMPUTED_RATIO_METRICS[metric];
  if (r) return [r.num, r.den];
  return derivedSeriesSources(metric, conceptRowFor);
}

let backedMemo: { src: TickerMeta[]; sets: Set<string>[]; res: Map<string, boolean> } | null = null;

function metricSets(): Set<string>[] | null {
  if (!tickersCache?.length) return null;
  if (backedMemo?.src !== tickersCache) {
    backedMemo = { src: tickersCache, sets: tickersCache.map((t) => new Set(t.metrics || [])), res: new Map() };
  }
  return backedMemo.sets;
}

function isBackedIn(set: Set<string>, meta: TickerMeta, metric: string, depth = 0): boolean {
  if (set.has(canonicalMetric(metric))) return true;
  const src = derivedSources(metric, meta);
  // "__…" companions are written next to every projected fundamental but are
  // kept out of tickers.json metrics[] (never a picker entry). A source may be
  // derived itself (a reported ratio's TTM leg): recurse a few levels.
  return !!src && src.every((s) => s.startsWith("__") || set.has(s) || (depth < 3 && s !== metric && isBackedIn(set, meta, s, depth + 1)));
}

/** True when this ticker stores `metric` or every series it derives from. */
export function isMetricBackedFor(meta: TickerMeta, metric: string): boolean {
  if (isRetiredMetric(metric)) return false;
  return isBackedIn(new Set(meta.metrics || []), meta, metric);
}

/** True when SOME loaded ticker backs `metric`. Before the ticker list loads
 *  nothing is hidden (pickers re-render once it arrives). */
export function isMetricBackedInUniverse(metric: string): boolean {
  if (isRetiredMetric(metric)) return false; // shared/retiredMetrics.ts: hidden even before a mode's stored copy is removed
  if (SYNTHETIC_METRIC_PREFIXES.some((p) => metric.startsWith(p))) return true;
  const sets = metricSets();
  if (!sets) return true;
  const res = backedMemo!.res;
  let ok = res.get(metric);
  if (ok === undefined) {
    ok = tickersCache!.some((t, i) => isBackedIn(sets[i], t, metric));
    res.set(metric, ok);
  }
  return ok;
}

/**
 * Last data index (global date axis) of each candidate metric `symbol` can
 * plot; candidates with no data are absent. Stored series read the compact
 * cache (no tuple builds); derived ones go through getMetricSeries.
 */
export async function getSeriesCoverage(symbol: string, candidates: string[]): Promise<Map<string, number>> {
  const key = symbol.toUpperCase();
  // Not loaded yet (e.g. a pair leg, which the chart reads slim): ask the
  // server for stored series' last points instead of the ~5 MB full record.
  if (!tickerDataCache.has(key) && !compactCache.has(key) && !inFlightTickerFetches.has(key)) {
    const slim = await seriesCoverageSlim(key, candidates).catch(() => null);
    if (slim) return slim;
  }
  const raw = await getTickerRaw(key);
  const compact = compactCache.get(key);
  const dates = await getDates();
  const dateIdx = new Map(dates.map((d, i) => [d, i]));
  const out = new Map<string, number>();
  for (const m of candidates) {
    const c = compact?.[m];
    if (c) { if (c.i.length) out.set(m, c.i[c.i.length - 1]); continue; }
    if (Object.prototype.propertyIsEnumerable.call(raw, m)) {
      const t = raw[m];
      if (t?.length) out.set(m, t[t.length - 1][0]);
      continue;
    }
    if (SYNTHETIC_METRIC_PREFIXES.some((p) => m.startsWith(p))) continue;
    if (!derivedSources(m)) continue;
    try {
      const s = await getMetricSeries(key, m);
      const last = s.length ? dateIdx.get(s[s.length - 1].time) : undefined;
      if (last !== undefined) out.set(m, last);
    } catch { /* no data */ }
  }
  return out;
}

const coverageCache = new Map<string, Promise<Record<string, number> | null>>();
const COVERAGE_CACHE_CAP = 400;

/** GET /api/ticker/<sym>/coverage → stored metric → last index; null when the
 *  server lacks the route (older build / SPA fallback) or the ticker (404 →
 *  static / Yahoo symbols go through the full loader). */
function fetchStoredCoverage(key: string): Promise<Record<string, number> | null> {
  const hit = coverageCache.get(key);
  if (hit) return hit;
  const p = (async () => {
    try {
      const { API_BASE } = await import("@/lib/queryClient");
      const res = await fetch(`${API_BASE}/api/ticker/${encodeURIComponent(key)}/coverage`);
      if (!res.ok) return null;
      const text = await res.text();
      const j = /^\s*</.test(text) ? null : JSON.parse(text);
      return j && j.last && typeof j.last === "object" ? (j.last as Record<string, number>) : null;
    } catch {
      return null;
    }
  })();
  coverageCache.set(key, p);
  if (coverageCache.size > COVERAGE_CACHE_CAP) coverageCache.delete(coverageCache.keys().next().value!);
  p.then((r) => { if (!r) coverageCache.delete(key); });
  return p;
}

/** getSeriesCoverage without the full record: stored series from the coverage
 *  route, derived ones built from ONE slim record of all their inputs. Same
 *  result as the full path; null → caller falls back to it. */
async function seriesCoverageSlim(key: string, candidates: string[]): Promise<Map<string, number> | null> {
  const stored = await fetchStoredCoverage(key);
  if (!stored) return null;
  const [metas, dates] = await Promise.all([getTickers(), getDates()]);
  const meta = metas.find((t) => t.ticker.toUpperCase() === key);
  const has = (m: string) => Object.prototype.hasOwnProperty.call(stored, m);
  const out = new Map<string, number>();
  const derived: string[] = [];
  for (const m of candidates) {
    if (has(m)) { if (stored[m] >= 0) out.set(m, stored[m]); continue; }
    // "(Default)" pseudo-metrics alias the resolved stored series (getTickerRaw).
    if (isDefaultMetricName(m)) {
      const r = resolveDefaultMetricFor(m, meta);
      if (has(r) && stored[r] >= 0) out.set(m, stored[r]);
      continue;
    }
    if (SYNTHETIC_METRIC_PREFIXES.some((p) => m.startsWith(p))) continue;
    if (derivedSources(m)) derived.push(m);
  }
  if (derived.length) {
    const raw = await getTickerRawSlim(key, derived.flatMap((m) => metricSeriesInputs(canonicalMetric(m))));
    const dateIdx = new Map(dates.map((d, i) => [d, i]));
    for (const m of derived) {
      try {
        const s = metricSeriesFromRaw(raw, canonicalMetric(m), dates);
        const last = s.length ? dateIdx.get(s[s.length - 1].time) : undefined;
        if (last !== undefined) out.set(m, last);
      } catch { /* no data */ }
    }
  }
  return out;
}

/**
 * Build the [dateIndex, value] series for a computed ratio (numerator ÷
 * denominator, aligned by date index), sorted ascending by index. Shared by
 * getMetricTrailing and getMetricSeries so both expose FY1 multiples.
 */
function computeRatioSeries(
  rawData: RawTickerData,
  ratio: { num: string; den: string },
  mult: number,
): [number, number][] {
  const numPairs = rawData[ratio.num];
  const denPairs = rawData[ratio.den];
  if (!numPairs || !denPairs) return [];
  const denMap = new Map<number, number>();
  for (const [idx, v] of denPairs) denMap.set(idx, v);
  const out: [number, number][] = [];
  for (const [idx, numV] of numPairs) {
    const denV = denMap.get(idx);
    if (denV === undefined || denV === 0 || !Number.isFinite(denV) || !Number.isFinite(numV)) continue;
    out.push([idx, (numV / denV) * mult]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

export async function getMetricTrailing(
  symbol: string,
  metric: string,
  trailingDays: number = 250
): Promise<number[]> {
  metric = canonicalMetric(metric);
  if (isDefaultMetricName(metric)) {
    const metas = await getTickers();
    const resolved = resolveDefaultMetricFor(metric, metas.find((t) => t.ticker === symbol));
    if (resolved === metric || isDefaultMetricName(resolved)) return []; // unresolvable virtual metric: never recurse
    return getMetricTrailing(symbol, resolved, trailingDays);
  }
  if (isClientSeriesMetric(metric)) {
    const series = await getMetricSeries(symbol, metric);
    return series.filter((p) => Number.isFinite(p.value)).slice(-trailingDays).map((p) => p.value);
  }
  const rawData = await getTickerRaw(symbol);
  const dates = await getDates();

  // FY1 multiple not stored for this ticker → price ÷ fundamental.
  const ratio = computedRatioFor(rawData, metric);
  if (ratio) {
    const pairs = computeRatioSeries(rawData, ratio, metricMultiplier(metric))
      .filter(([idx]) => idx < dates.length);
    return pairs.slice(-trailingDays).map(([, val]) => val);
  }

  // Handle computed SI delta metrics
  if (SI_DELTA_DEFS[metric]) {
    const siPairs = rawData["Short Interest%"];
    if (!siPairs) return [];
    const deltaPairs = computeSIDeltaSeries(siPairs, SI_DELTA_DEFS[metric].lookback);
    const sorted = deltaPairs.filter(([idx]) => idx < dates.length)
      .sort((a, b) => a[0] - b[0]);
    const lastN = sorted.slice(-trailingDays);
    return lastN.map(([, val]) => val);
  }

  // Handle computed guidance-at-issuance metrics
  if (GUIDANCE_ISSUE_DEFS[metric]) {
    return computeGuidanceIssueSeries(rawData, GUIDANCE_ISSUE_DEFS[metric])
      .filter(([idx]) => idx < dates.length)
      .slice(-trailingDays)
      .map(([, val]) => val);
  }

  if (!rawData[metric]) return [];

  const mult = metricMultiplier(metric);
  const pairs = rawData[metric];
  // Get last trailingDays values
  const sorted = pairs.filter(([idx]: [number, number]) => idx < dates.length)
    .sort((a: [number, number], b: [number, number]) => a[0] - b[0]);
  const lastN = sorted.slice(-trailingDays);
  return lastN.map(([, val]: [number, number]) => val * mult);
}

/** Trailing values of one metric for many tickers (e.g. table sparklines) —
 *  ONE /api/batch-trailing request for stored metrics instead of each
 *  ticker's full record (Ranking downloaded all ~74 full histories, ~60 MB,
 *  for its sparklines). Derived metrics the batch can't build (SI Δ,
 *  guidance @issue, (Default) pseudo-metrics, price ÷ estimate for tickers
 *  without the stored multiple) fall back to per-ticker getMetricTrailing.
 *  The batch leaves out stale series (shared freshness rule) → no sparkline. */
export async function getMetricTrailingForTickers(
  tickers: string[],
  metric: string,
  trailingDays: number = 250,
): Promise<Record<string, number[]>> {
  metric = canonicalMetric(metric);
  const out: Record<string, number[]> = {};
  const perTicker = async (list: string[]) => {
    for (let b = 0; b < list.length; b += 15) {
      const res = await Promise.all(list.slice(b, b + 15).map(async (t) => [t, await getMetricTrailing(t, metric, trailingDays).catch(() => [] as number[])] as const));
      for (const [t, v] of res) out[t] = v;
    }
  };
  // (concept metrics go to the batch route: the server resolves them per ticker)
  if ((isDefaultMetricName(metric) && !isReportedMetric(metric)) || SI_DELTA_DEFS[metric] || GUIDANCE_ISSUE_DEFS[metric] || isClientSeriesMetric(metric)) { await perTicker(tickers); return out; }
  const rows = await getMetricTrailingAllTickers(metric, trailingDays);
  const byTicker = new Map(rows.map((r) => [r.ticker, r.values]));
  const missing: string[] = [];
  for (const t of tickers) {
    const v = byTicker.get(t);
    if (v && v.length) out[t] = v;
    else if (COMPUTED_RATIO_METRICS[metric]) missing.push(t); // price ÷ estimate where the multiple isn't stored
    else out[t] = [];
  }
  if (missing.length) await perTicker(missing);
  return out;
}

/** Get full trailing time series for a metric for ALL tickers (for valuation overview stats) */
export async function getMetricTrailingAllTickers(
  metric: string,
  trailingDays: number = 1260
): Promise<(ClassifiedBase & { current: number | null; values: number[]; dates: string[] })[]> {
  const tickersMeta = await getTickers();

  // Default pseudo-metrics resolve per ticker, which the server batch cannot
  // do — fan out one batch call per referenced metric and stitch per ticker.
  // ("Reported · …" concept metrics skip this: the batch route resolves them.)
  if (isDefaultMetricName(metric) && !isReportedMetric(metric)) {
    const referenced = referencedMetricsFor(metric);
    const perMetric = await Promise.all(referenced.map((m) => getMetricTrailingAllTickers(m, trailingDays)));
    const byMetric = new Map(referenced.map((m, i) => [m, new Map(perMetric[i].map((r) => [r.ticker, r]))]));
    return tickersMeta.map((t) => {
      const resolved = resolveDefaultMetricFor(metric, t);
      const row = byMetric.get(resolved)?.get(t.ticker);
      return row ?? {
        ticker: t.ticker, name: t.name,
        economy: t.economy || "", sector: t.sector || "",
        subsector: t.subsector || "", industryGroup: t.industryGroup || "",
        industry: t.industry || "", subindustry: t.subindustry || "",
        current: null, values: [], dates: [],
      };
    });
  }

  // Try server-side batch endpoint first
  try {
    const { apiRequest } = await import("@/lib/queryClient");
    const resp = await apiRequest("POST", "/api/batch-trailing", { metric, trailingDays });
    if (resp.ok) {
      const json = await resp.json();
      const batchData = json.data as Record<string, { current: number | null; values: number[]; dates: string[] }>;
      if (batchData) {
        return tickersMeta.map(t => {
          const d = batchData[t.ticker];
          return {
            ticker: t.ticker, name: t.name,
            economy: t.economy || "", sector: t.sector || "",
            subsector: t.subsector || "", industryGroup: t.industryGroup || "",
            industry: t.industry || "", subindustry: t.subindustry || "",
            current: d ? d.current : null,
            values: d ? d.values : [],
            dates: d ? d.dates : [],
          };
        });
      }
    }
  } catch { /* fall through to client-side */ }

  // Fallback: client-side per-ticker loading
  const allDates = await getDates();
  const mult = metricMultiplier(metric);
  const results: (ClassifiedBase & { current: number | null; values: number[]; dates: string[] })[] = [];
  const batchSize = 20;
  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const base: ClassifiedBase & { current: number | null; values: number[]; dates: string[] } = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          current: null, values: [], dates: [],
        };
        try {
          const rawData = await getTickerRaw(t.ticker);
          if (!rawData[metric]) return base;
          const pairs = rawData[metric]
            .filter(([idx]: [number, number]) => idx < allDates.length)
            .sort((a: [number, number], b: [number, number]) => a[0] - b[0]);
          const lastN = pairs.slice(-trailingDays);
          base.values = lastN.map(([, val]: [number, number]) => val * mult);
          base.dates = lastN.map(([idx]: [number, number]) => allDates[idx]);
          base.current = base.values.length > 0 ? base.values[base.values.length - 1] : null;
        } catch { /* skip */ }
        return base;
      })
    );
    results.push(...batchResults);
  }
  return results;
}

// ---- Estimate Revision Momentum ----

export interface RevisionData {
  ticker: string;
  name: string;
  subindustry: string;
  industry: string;
  // Current estimate values
  currentEstimate: number | null;
  // Revision momentum: % change over the last N CALENDAR days to the as-of date
  // (shared/revisionMomentum — step-held estimate).
  rev30d: number | null;
  rev60d: number | null;
  rev90d: number | null;
  // Trailing 90d of the estimate for sparkline
  trailValues: number[];
  trailDates: string[];
}

/** Compute revision momentum for a given estimate metric across all tickers.
 *  revNd = % change in the estimate over the last N calendar days ending on
 *  `asOf` (the Ranking Date; latest data when omitted). With `rollAdjust` (the
 *  app-wide Roll adjust setting, default on) FY1/FY2 estimates are chain-linked
 *  across the fiscal-year roll, so the step isn't counted as a revision. */
export async function getRevisionMomentumAll(
  metric: string = "FFO FY2",
  asOf?: string | null,
  rollAdjust = true,
): Promise<RevisionData[]> {
  const tickersMeta = await getTickers();

  // Try server-side batch endpoint first
  try {
    const { apiRequest } = await import("@/lib/queryClient");
    const resp = await apiRequest("POST", "/api/batch-revision-momentum", { metric, ...(asOf ? { asOf } : {}), rollAdjust });
    if (resp.ok) {
      const json = await resp.json();
      const batchData = json.data as Record<string, {
        currentEstimate: number | null;
        rev30d: number | null; rev60d: number | null; rev90d: number | null;
        trailValues: number[]; trailDates: string[];
      }>;
      if (batchData) {
        return tickersMeta.map(t => {
          const d = batchData[t.ticker];
          return {
            ticker: t.ticker, name: t.name,
            subindustry: t.subindustry || "", industry: t.industry || "",
            currentEstimate: d ? d.currentEstimate : null,
            rev30d: d ? d.rev30d : null,
            rev60d: d ? d.rev60d : null,
            rev90d: d ? d.rev90d : null,
            trailValues: d ? d.trailValues : [],
            trailDates: d ? d.trailDates : [],
          };
        });
      }
    }
  } catch { /* fall through to client-side */ }

  // Fallback: client-side per-ticker loading
  const allDates = await getDates();
  const results: RevisionData[] = [];
  const batchSize = 20;
  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const base: RevisionData = {
          ticker: t.ticker, name: t.name,
          subindustry: t.subindustry || "", industry: t.industry || "",
          currentEstimate: null, rev30d: null, rev60d: null, rev90d: null,
          trailValues: [], trailDates: [],
        };
        try {
          const rawData = await getTickerRaw(t.ticker);
          if (!rawData[metric]) return base;
          const fam = rollAdjust ? fyFamilyOf(metric) : null;
          const known = fam ? (await getTickerEvents(t.ticker).catch(() => ({} as Record<string, any>)))?.fy_roll : undefined;
          const roll = fam ? {
            period: fam.period,
            fy1: (rawData[fam.fy1] ?? []) as [number, number][],
            fy2: (rawData[fam.fy2] ?? []) as [number, number][],
            knownRolls: Array.isArray(known) ? known.filter((d: unknown): d is string => typeof d === "string") : undefined,
          } : null;
          const rm = computeRevisionMomentum(rawData[metric] as [number, number][], allDates, asOf, roll);
          if (rm.currentEstimate == null) return base;
          Object.assign(base, { currentEstimate: rm.currentEstimate, rev30d: rm.rev30d, rev60d: rm.rev60d, rev90d: rm.rev90d, trailValues: rm.trailValues, trailDates: rm.trailDates });
        } catch { /* skip */ }
        return base;
      })
    );
    results.push(...batchResults);
  }
  return results;
}

/** Get events for a specific ticker */
export async function getTickerEvents(symbol: string): Promise<Record<string, any>> {
  const events = await getEvents();
  return events[symbol.toUpperCase()] || {};
}

/** Get macro event dates (CPI, NFP, FOMC, GDP) as YYYY-MM-DD strings */
export async function getMacroEventDates(): Promise<Record<string, string[]>> {
  const events = await getEvents();
  return (events["__macro__"] || {}) as Record<string, string[]>;
}

// ---- Performance data ----

export interface PerformanceRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  /** Preset period returns as % (e.g. 5.2 = +5.2%) */
  "1W": number | null;
  "1M": number | null;
  "3M": number | null;
  "6M": number | null;
  "12M": number | null;
  /** Custom date range return */
  custom: number | null;
  /** Quarterly seasonality returns: Q1..Q4 averages across available years */
  Q1: number | null;
  Q2: number | null;
  Q3: number | null;
  Q4: number | null;
  /** Latest close price */
  lastClose: number | null;
}

/** Map a date string to its index in the dates array using binary search */
function findDateIdx(dates: string[], target: string): number {
  // Find the index of the target date or the closest date <= target
  let lo = 0, hi = dates.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= target) { best = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best;
}

/** Compute price return between two date indices */
function priceReturn(closeMap: Map<number, number>, fromIdx: number, toIdx: number): number | null {
  // Find closest available values
  let fromVal: number | null = null;
  let toVal: number | null = null;
  // Walk forward from fromIdx to find first available
  for (let i = fromIdx; i <= Math.min(fromIdx + 5, toIdx); i++) {
    if (closeMap.has(i)) { fromVal = closeMap.get(i)!; break; }
  }
  // Walk backward from toIdx to find last available
  for (let i = toIdx; i >= Math.max(toIdx - 5, fromIdx); i--) {
    if (closeMap.has(i)) { toVal = closeMap.get(i)!; break; }
  }
  if (fromVal === null || toVal === null || fromVal === 0) return null;
  return ((toVal - fromVal) / fromVal) * 100;
}

/** Get performance data for all tickers with preset periods, custom range, and quarterly seasonality */
export async function getPerformanceData(
  customStart?: string,
  customEnd?: string
): Promise<PerformanceRow[]> {
  const tickersMeta = await getTickers();

  // Try server-side batch endpoint first
  try {
    const { apiRequest } = await import("@/lib/queryClient");
    const resp = await apiRequest("POST", "/api/batch-performance", {
      customStart: customStart || undefined,
      customEnd: customEnd || undefined,
    });
    if (resp.ok) {
      const json = await resp.json();
      const serverRows = json.data as PerformanceRow[];
      if (serverRows && serverRows.length > 0) {
        // Merge with ticker metadata for any tickers not in server response
        const serverTickers = new Set(serverRows.map(r => r.ticker));
        const extras: PerformanceRow[] = tickersMeta
          .filter(t => !serverTickers.has(t.ticker))
          .map(t => ({
            ticker: t.ticker, name: t.name,
            economy: t.economy || "", sector: t.sector || "",
            subsector: t.subsector || "", industryGroup: t.industryGroup || "",
            industry: t.industry || "", subindustry: t.subindustry || "",
            "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
            custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null,
          }));
        return [...serverRows, ...extras];
      }
    }
  } catch { /* fall through to client-side */ }

  // Fallback: client-side per-ticker loading
  const dates = await getDates();
  const lastIdx = dates.length - 1;
  const lastDate = dates[lastIdx];

  // Period start indices: 1W = 7 days, months = calendar months (shared with the server).
  const periodStartIdx: Record<string, number> = {};
  for (const key of ["1W", "1M", "3M", "6M", "12M"]) {
    periodStartIdx[key] = Math.max(0, findDateIdx(dates, periodStartDate(lastDate, key)));
  }

  // Custom range indices
  let customFromIdx = -1, customToIdx = -1;
  if (customStart && customEnd) {
    customFromIdx = findDateIdx(dates, customStart);
    customToIdx = findDateIdx(dates, customEnd);
  }

  // Precompute quarter date ranges for seasonality
  // For each year in the dataset, compute Q1-Q4 returns and average across years
  const firstYear = parseInt(dates[0].slice(0, 4));
  const lastYear = parseInt(lastDate.slice(0, 4));
  const quarterRanges: { quarter: number; fromDate: string; toDate: string }[] = [];
  for (let y = firstYear; y <= lastYear; y++) {
    for (const [quarter, fromDate, toDate] of quarterBounds(y)) quarterRanges.push({ quarter, fromDate, toDate }); // from = prior quarter-end
  }
  const qRangeIndices = quarterRanges.map(qr => ({
    quarter: qr.quarter,
    fromIdx: findDateIdx(dates, qr.fromDate),
    toIdx: findDateIdx(dates, qr.toDate),
  })).filter(q => q.fromIdx >= 0 && q.toIdx > q.fromIdx);

  const results: PerformanceRow[] = [];
  const batchSize = 20;

  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const row: PerformanceRow = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
          custom: null, Q1: null, Q2: null, Q3: null, Q4: null,
          lastClose: null,
        };

        try {
          const rawData = await getTickerRaw(t.ticker);
          if (!rawData.close) return row;
          const closeMap = toIndexMap(rawData.close);

          // Latest close
          for (let i = lastIdx; i >= Math.max(0, lastIdx - 10); i--) {
            if (closeMap.has(i)) { row.lastClose = closeMap.get(i)!; break; }
          }

          // Preset period returns
          for (const key of Object.keys(periodStartIdx)) {
            (row as any)[key] = priceReturn(closeMap, periodStartIdx[key], lastIdx);
          }

          // Custom range return
          if (customFromIdx >= 0 && customToIdx >= 0) {
            row.custom = priceReturn(closeMap, customFromIdx, customToIdx);
          }

          // Quarterly seasonality: average return for each quarter across all years
          const qReturns: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
          for (const qr of qRangeIndices) {
            const ret = priceReturn(closeMap, qr.fromIdx, qr.toIdx);
            if (ret !== null) qReturns[qr.quarter].push(ret);
          }
          for (const q of [1, 2, 3, 4]) {
            const arr = qReturns[q];
            if (arr.length > 0) {
              const key = `Q${q}` as keyof PerformanceRow;
              (row as any)[key] = arr.reduce((s, v) => s + v, 0) / arr.length;
            }
          }
        } catch { /* skip */ }
        return row;
      })
    );
    results.push(...batchResults);
  }

  return results;
}

// ────────────────────────────────────────────────────────────────────────────
// Monthly Seasonality
// ────────────────────────────────────────────────────────────────────────────

export const MONTH_KEYS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"] as const;
export type MonthKey = typeof MONTH_KEYS[number];

export interface MonthlySeasonalityRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  Jan: number | null; Feb: number | null; Mar: number | null;
  Apr: number | null; May: number | null; Jun: number | null;
  Jul: number | null; Aug: number | null; Sep: number | null;
  Oct: number | null; Nov: number | null; Dec: number | null;
  /** Number of years of data used */
  yearsOfData: number;
}

export async function getMonthlySeasonality(): Promise<MonthlySeasonalityRow[]> {
  const tickersMeta = await getTickers();
  const dates = await getDates();

  // Build month ranges: for each year, compute returns from 1st to last trading day of each month
  const firstYear = parseInt(dates[0].slice(0, 4));
  const lastYear = parseInt(dates[dates.length - 1].slice(0, 4));
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  const monthRanges: { month: number; fromDate: string; toDate: string }[] = [];
  for (let y = firstYear; y <= lastYear; y++) {
    for (let m = 0; m < 12; m++) {
      const mm = String(m + 1).padStart(2, "0");
      const lastDay = m === 1 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : daysInMonth[m];
      monthRanges.push({
        month: m,
        fromDate: `${y}-${mm}-01`,
        toDate: `${y}-${mm}-${lastDay}`,
      });
    }
  }

  const mRangeIndices = monthRanges.map(mr => ({
    month: mr.month,
    fromIdx: findDateIdx(dates, mr.fromDate),
    toIdx: findDateIdx(dates, mr.toDate),
  })).filter(m => m.fromIdx >= 0 && m.toIdx > m.fromIdx);

  const results: MonthlySeasonalityRow[] = [];
  const batchSize = 20;

  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const row: MonthlySeasonalityRow = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          Jan: null, Feb: null, Mar: null, Apr: null, May: null, Jun: null,
          Jul: null, Aug: null, Sep: null, Oct: null, Nov: null, Dec: null,
          yearsOfData: 0,
        };

        try {
          const rawData = await getTickerRaw(t.ticker);
          if (!rawData.close) return row;
          const closeMap = toIndexMap(rawData.close);

          const monthReturns: Record<number, number[]> = {};
          for (let i = 0; i < 12; i++) monthReturns[i] = [];

          for (const mr of mRangeIndices) {
            const ret = priceReturn(closeMap, mr.fromIdx, mr.toIdx);
            if (ret !== null) monthReturns[mr.month].push(ret);
          }

          let maxYears = 0;
          for (let i = 0; i < 12; i++) {
            const arr = monthReturns[i];
            if (arr.length > 0) {
              (row as any)[MONTH_KEYS[i]] = arr.reduce((s, v) => s + v, 0) / arr.length;
              maxYears = Math.max(maxYears, arr.length);
            }
          }
          row.yearsOfData = maxYears;
        } catch { /* skip */ }
        return row;
      })
    );
    results.push(...batchResults);
  }

  return results;
}

// ────────────────────────────────────────────────────────────────────────────
// Event-Driven Returns (Post-Earnings, Post-Ex-Div)
// ────────────────────────────────────────────────────────────────────────────

export type EventType = "earnings" | "ex_div" | "CPI" | "NFP" | "FOMC" | "GDP";
export const MACRO_EVENT_TYPES: EventType[] = ["CPI", "NFP", "FOMC", "GDP"];
export function isMacroEvent(et: EventType): boolean { return MACRO_EVENT_TYPES.includes(et); }
export const EVENT_WINDOWS_POST = [1, 5, 10, 21, 63] as const; // post-event: 1D, 1W, 2W, 1M, 3M
export const EVENT_WINDOWS_PRE = [-21, -10, -5, -1] as const; // pre-event: -1M, -2W, -1W, -1D
export const EVENT_WINDOWS = [...EVENT_WINDOWS_PRE, ...EVENT_WINDOWS_POST] as const;
export const EVENT_WINDOW_LABELS: Record<number, string> = {
  "-21": "-1M", "-10": "-2W", "-5": "-1W", "-1": "-1D",
  1: "+1D", 5: "+1W", 10: "+2W", 21: "+1M", 63: "+3M",
} as any;
/** Whether the event type supports pre-event windows */
export function eventHasPreWindows(et: EventType): boolean {
  return et === "earnings";
}

export interface EventReturnRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  eventType: EventType;
  /** Number of events used for averaging */
  eventCount: number;
  /** Average return for each window */
  avg: Record<number, number | null>;
  /** Win rate (% of events with positive return) for each window */
  winRate: Record<number, number | null>;
  /** Median return for each window */
  median: Record<number, number | null>;
  /** Metric run: this name has no series of the metric (no stats, never a price fallback). */
  noMetric?: boolean;
}

/** Convert MM/DD/YYYY to YYYY-MM-DD */
function convertEventDate(d: string): string {
  const parts = d.split("/");
  if (parts.length === 3) return `${parts[2]}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}`;
  return d; // already YYYY-MM-DD
}

/** A ticker's closes keyed by global date index (the axis getDates() returns) —
 *  what the Performance tables price with. For Event Lab path charts. */
export async function getCloseIndexMap(symbol: string): Promise<Map<number, number>> {
  // Slim (close only, ~25 KB): the full record is ~5 MB, and Performance's path sparklines asked
  // for one per visible row. A full record already in cache is reused (getTickerRawSlim).
  const raw = await getTickerRawSlim(symbol, ["close"]);
  return raw?.close ? toIndexMap(raw.close) : new Map();
}

/** Event dates (YYYY-MM-DD) for one ticker and event type — the same lookup
 *  getEventReturns uses (macro types share the __macro__ calendar). */
export async function getEventDatesFor(ticker: string, eventType: EventType): Promise<string[]> {
  if (!isMacroEvent(eventType)) return companyDates(ticker, eventType);
  const allEvents = await getEvents();
  return ((allEvents["__macro__"] || {})[eventType] || []).map((d: string) => (d.includes("/") ? convertEventDate(d) : d));
}

/** A company event's dates (earnings / ex-div) — the checked lists the Charts
 *  markers draw (lib/companyEvents), never the raw workbook list (stale between
 *  refreshes; pre-2026-11-30 parses carry spilled junk). */
async function companyDates(ticker: string, eventType: EventType): Promise<string[]> {
  const { companyEventDates } = await import("@/lib/companyEvents");
  return companyEventDates(ticker, eventType === "ex_div" ? "ex_dividend" : "earnings");
}

// fillEventStats: lib/eventWindowStats (pure; metric runs pass a change rule).

/** Event stats on weekly / monthly bars (shared/barMode): the series re-keyed onto the coarse
 *  axis; the event lands on the bar containing it and each window key (5 = +1W …) steps
 *  horizonBars(w) bars (none when shorter than a bar). Daily = fillEventStats as before. */
function fillEventStatsOn(
  bar: BarMode, row: EventReturnRow, closeMap: Map<number, number>, eventDates: string[], dates: string[],
  dateToIdx: Map<string, number>, windowsToUse: readonly number[], change?: { mode: "pct" | "level"; scale: number } | null,
): void {
  if (bar === "daily") { fillEventStats(row, closeMap, eventDates, dates, dateToIdx, windowsToUse, change); return; }
  const ax = eventAxisFor(dates, bar);
  // Anchor on the last coarse bar BEFORE the event: its period's reaction belongs in +1W / +1M.
  fillEventStats(row, coarseIdxMap(closeMap, ax.axis), eventDates, ax.axis.dates, ax.idx, windowsToUse, change, (w) => horizonBars(w, bar), "before");
}
const eventAxes = new WeakMap<string[], Map<BarMode, { axis: CoarseAxis; idx: Map<string, number> }>>();
function eventAxisFor(dates: string[], bar: BarMode) {
  let m = eventAxes.get(dates);
  if (!m) { m = new Map(); eventAxes.set(dates, m); }
  let a = m.get(bar);
  if (!a) {
    const axis = coarseAxis(dates, bar);
    a = { axis, idx: new Map(axis.dates.map((d, i) => [d, i])) };
    m.set(bar, a);
  }
  return a;
}

/** Event returns of ratio series. Macro events share one calendar; a company
 *  event (earnings, ex-div) is leg A's. */
export async function getPairEventReturns(
  eventType: EventType,
  pairs: ReadonlyArray<{ key: string; legA: string; bars: ReadonlyArray<{ date: string; close: number }> }>,
  /** Weekly / monthly bars (shared/barMode); absent = daily. */
  bar: BarMode = "daily",
): Promise<EventReturnRow[]> {
  const dates = await getDates();
  const allEvents = await getEvents();
  const dateToIdx = new Map<string, number>();
  dates.forEach((d, i) => dateToIdx.set(d, i));
  const isMacro = isMacroEvent(eventType);
  const macroDates: string[] = isMacro
    ? ((allEvents["__macro__"] || {})[eventType] || []).map((d: string) => (d.includes("/") ? convertEventDate(d) : d))
    : [];
  const windowsToUse = eventHasPreWindows(eventType) ? EVENT_WINDOWS : EVENT_WINDOWS_POST;
  const legDates = new Map<string, string[]>();
  if (!isMacro) await Promise.all([...new Set(pairs.map((p) => p.legA))].map(async (l) => { legDates.set(l, await companyDates(l, eventType)); }));
  return pairs.map(({ key, legA, bars }) => {
    const row: EventReturnRow = {
      ticker: key, name: "Pair · ratio",
      economy: "", sector: "", subsector: "", industryGroup: "", industry: "", subindustry: "",
      eventType, eventCount: 0, avg: {}, winRate: {}, median: {},
    };
    for (const w of windowsToUse) { row.avg[w] = null; row.winRate[w] = null; row.median[w] = null; }
    const closeMap = new Map<number, number>();
    for (const b of bars) {
      const i = dateToIdx.get(b.date);
      if (i !== undefined) closeMap.set(i, b.close);
    }
    const eventDates = isMacro ? macroDates : (legDates.get(legA) ?? []);
    if (eventDates.length) fillEventStatsOn(bar, row, closeMap, eventDates, dates, dateToIdx, windowsToUse);
    return row;
  });
}

/** `metricRun` (docs/metric-expansion-plan.md M2): the windows measure the change in that
 *  metric (its own dates, on the global axis) with the change rule given; a name without the
 *  metric comes back with `noMetric: true` and no stats (never a price fallback). Omitted =
 *  price, exactly as before. */
export async function getEventReturns(eventType: EventType, metricRun?: { metric: string; change: { mode: "pct" | "level"; scale: number } } | null, bar: BarMode = "daily"): Promise<EventReturnRow[]> {
  const tickersMeta = await getTickers();
  const dates = await getDates();
  const allEvents = await getEvents();
  // A metric run: every name's series in one batch request (per-ticker for derived metrics).
  let metricMaps: Map<string, Map<number, number>> | null = null;
  if (metricRun && metricRun.metric !== "close") {
    const dIdx = new Map<string, number>();
    dates.forEach((d, i) => dIdx.set(d, i));
    const batch = await getMetricSeriesForTickers(tickersMeta.map((t) => t.ticker), [metricRun.metric]).catch(() => ({} as Record<string, Record<string, TimeValue[]>>));
    metricMaps = new Map();
    const key = canonicalMetric(metricRun.metric);
    for (const t of tickersMeta) {
      const pts = batch[t.ticker]?.[key] ?? batch[t.ticker]?.[metricRun.metric] ?? [];
      const m = new Map<number, number>();
      for (const p of pts) { const i = dIdx.get(p.time.slice(0, 10)); if (i !== undefined && Number.isFinite(p.value)) m.set(i, p.value); }
      if (m.size) metricMaps.set(t.ticker, m);
    }
  }

  // Build a date->index map for fast lookup
  const dateToIdx = new Map<string, number>();
  dates.forEach((d, i) => dateToIdx.set(d, i));

  // Also build sorted index array for "N trading days after" lookup
  const indexArray = dates.map((_, i) => i);

  // For macro events, get the shared date array from __macro__
  const macroEvents = allEvents["__macro__"] || {};
  const isMacro = isMacroEvent(eventType);
  const sharedMacroDates: string[] = isMacro
    ? (macroEvents[eventType] || []).map((d: string) => d.includes("/") ? convertEventDate(d) : d)
    : [];

  const results: EventReturnRow[] = [];
  const batchSize = 20;

  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const row: EventReturnRow = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          eventType,
          eventCount: 0,
          avg: {}, winRate: {}, median: {},
        };
        const hasPre = eventHasPreWindows(eventType);
        const windowsToUse = hasPre ? EVENT_WINDOWS : EVENT_WINDOWS_POST;
        for (const w of windowsToUse) {
          row.avg[w] = null;
          row.winRate[w] = null;
          row.median[w] = null;
        }

        try {
          let closeMap: Map<number, number>;
          if (metricMaps) {
            const m = metricMaps.get(t.ticker);
            if (!m) return Object.assign(row, { noMetric: true });
            closeMap = m;
          } else {
            const rawData = await getTickerRaw(t.ticker);
            if (!rawData.close) return row;
            closeMap = toIndexMap(rawData.close);
          }

          // For macro events use the shared dates; for company events the checked per-ticker list
          const eventDates: string[] = isMacro ? sharedMacroDates : await companyDates(t.ticker, eventType);

          if (eventDates.length === 0) return row;

          fillEventStatsOn(bar, row, closeMap, eventDates, dates, dateToIdx, windowsToUse, metricMaps ? metricRun!.change : undefined);
        } catch { /* skip */ }
        return row;
      })
    );
    results.push(...batchResults);
  }

  return results;
}

// ────────────────────────────────────────────────────────────────────────────────
// Seasonal Pattern Detection
// ────────────────────────────────────────────────────────────────────────────────

export interface SeasonalWindow {
  /** Start month-day as "MMM DD" e.g. "Dec 15" */
  startLabel: string;
  /** End month-day as "MMM DD" e.g. "Jan 28" */
  endLabel: string;
  /** Start as MM-DD for sorting */
  startMMDD: string;
  /** End as MM-DD for sorting */
  endMMDD: string;
  /** Average return across all years in this window (%) */
  avgReturn: number;
  /** Median return across all years (%) */
  medianReturn: number;
  /** Fraction of years where return was positive (0-100) */
  winRate: number;
  /** Number of years used */
  years: number;
  /** Approximate t-statistic (avgReturn * sqrt(N) / stdev) */
  tStat: number;
  /** Individual year returns for drill-down */
  yearReturns: { year: number; ret: number }[];
  /** Approximate calendar days in this window */
  calendarDays: number;
}

export interface SeasonalPatternRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  /** Top bullish (positive) seasonal windows, ranked by t-stat */
  bullish: SeasonalWindow[];
  /** Top bearish (negative) seasonal windows, ranked by |t-stat| */
  bearish: SeasonalWindow[];
  /** Number of years of price data available */
  yearsOfData: number;
}

const MONTH_ABBRS_SEASONAL = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function mmddToLabel(mmdd: string): string {
  const [mm, dd] = mmdd.split("-");
  return `${MONTH_ABBRS_SEASONAL[parseInt(mm) - 1]} ${parseInt(dd)}`;
}

/**
 * Detect seasonal patterns for all tickers.
 * Scans candidate start/end day-of-year windows, computes cross-year returns,
 * and surfaces the strongest recurring patterns.
 * @param topN - max number of bullish/bearish windows to return per ticker
 * @param minDays - minimum calendar days for a window (default 5)
 * @param maxDays - maximum calendar days for a window (default 180)
 */
export async function getSeasonalPatterns(
  topN: number = 5,
  minDays: number = 5,
  maxDays: number = 180,
): Promise<SeasonalPatternRow[]> {
  const tickersMeta = await getTickers();
  const dates = await getDates();
  if (dates.length === 0) return [];

  const firstYear = parseInt(dates[0].slice(0, 4));
  const lastYear = parseInt(dates[dates.length - 1].slice(0, 4));

  // Create anchor MM-DD pairs stepping ~5 days through the year (73 anchors)
  const anchors: string[] = [];
  for (let d = 0; d < 366; d += 5) {
    const dt = new Date(Date.UTC(2024, 0, 1 + d));
    if (dt.getUTCFullYear() !== 2024) break;
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    anchors.push(`${mm}-${dd}`);
  }

  // Pre-compute: for each year and each anchor, find the closest date index
  const yearRange = lastYear - firstYear + 1;
  const anchorIdxArr: number[][] = [];
  for (let y = firstYear; y <= lastYear; y++) {
    const yRow: number[] = [];
    for (const a of anchors) {
      const dateStr = `${y}-${a}`;
      const idx = findDateIdx(dates, dateStr);
      if (idx >= 0 && dates[idx]) {
        const foundYear = parseInt(dates[idx].slice(0, 4));
        if (foundYear === y || foundYear === y - 1) {
          yRow.push(idx);
        } else {
          yRow.push(-1);
        }
      } else {
        yRow.push(-1);
      }
    }
    anchorIdxArr.push(yRow);
  }

  // Define candidate windows: compute offset range from minDays/maxDays
  // Each anchor step ≈ 5 calendar days
  const minOffset = Math.max(1, Math.floor(minDays / 5));
  const maxOffset = Math.min(anchors.length - 1, Math.ceil(maxDays / 5));
  const candidates: { startA: number; endA: number; startMMDD: string; endMMDD: string; approxDays: number }[] = [];
  for (let s = 0; s < anchors.length; s++) {
    for (let offset = minOffset; offset <= maxOffset; offset++) {
      const e = (s + offset) % anchors.length;
      const approxDays = offset * 5;
      if (approxDays < minDays || approxDays > maxDays) continue;
      candidates.push({
        startA: s,
        endA: e,
        startMMDD: anchors[s],
        endMMDD: anchors[e],
        approxDays,
      });
    }
  }

  const results: SeasonalPatternRow[] = [];
  const batchSize = 20;

  for (let b = 0; b < tickersMeta.length; b += batchSize) {
    const batch = tickersMeta.slice(b, b + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (t) => {
        const row: SeasonalPatternRow = {
          ticker: t.ticker, name: t.name,
          economy: t.economy || "", sector: t.sector || "",
          subsector: t.subsector || "", industryGroup: t.industryGroup || "",
          industry: t.industry || "", subindustry: t.subindustry || "",
          bullish: [], bearish: [], yearsOfData: 0,
        };

        try {
          const rawData = await getTickerRaw(t.ticker);
          if (!rawData.close) return row;
          const closeMap = toIndexMap(rawData.close);

          // Determine years of data
          const firstDataIdx = rawData.close[0]?.[0] ?? 0;
          const lastDataIdx = rawData.close[rawData.close.length - 1]?.[0] ?? 0;
          const firstDataYear = parseInt(dates[firstDataIdx]?.slice(0, 4) || "9999");
          const lastDataYear = parseInt(dates[lastDataIdx]?.slice(0, 4) || "0");
          row.yearsOfData = lastDataYear - firstDataYear + 1;

          if (row.yearsOfData < 3) return row;

          // Evaluate each candidate window across years
          type ScoredWindow = SeasonalWindow & { absT: number };
          const scored: ScoredWindow[] = [];

          for (const cand of candidates) {
            const yearReturns: { year: number; ret: number }[] = [];

            for (let yi = 0; yi < yearRange; yi++) {
              const y = firstYear + yi;
              let sIdx: number, eIdx: number;

              if (cand.endA > cand.startA) {
                // Same-year window (e.g., Mar 1 → May 15)
                sIdx = anchorIdxArr[yi][cand.startA];
                eIdx = anchorIdxArr[yi][cand.endA];
              } else {
                // Cross-year window (e.g., Dec 15 → Jan 28)
                sIdx = anchorIdxArr[yi][cand.startA];
                if (yi + 1 >= yearRange) continue;
                eIdx = anchorIdxArr[yi + 1][cand.endA];
              }

              if (sIdx < 0 || eIdx < 0 || eIdx <= sIdx) continue;

              const ret = priceReturn(closeMap, sIdx, eIdx);
              if (ret !== null) {
                yearReturns.push({ year: y, ret });
              }
            }

            if (yearReturns.length < 3) continue;

            const rets = yearReturns.map(yr => yr.ret);
            const n = rets.length;
            const mean = rets.reduce((s, v) => s + v, 0) / n;
            const variance = rets.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
            const stdev = Math.sqrt(variance);
            const tStat = stdev > 0.001 ? (mean * Math.sqrt(n)) / stdev : 0;

            const sortedRets = [...rets].sort((a2, b2) => a2 - b2);
            const median = n % 2 === 0
              ? (sortedRets[n / 2 - 1] + sortedRets[n / 2]) / 2
              : sortedRets[Math.floor(n / 2)];

            const winRate = (rets.filter(r => r > 0).length / n) * 100;

            scored.push({
              startLabel: mmddToLabel(cand.startMMDD),
              endLabel: mmddToLabel(cand.endMMDD),
              startMMDD: cand.startMMDD,
              endMMDD: cand.endMMDD,
              avgReturn: mean,
              medianReturn: median,
              winRate,
              years: n,
              tStat,
              yearReturns,
              calendarDays: cand.approxDays,
              absT: Math.abs(tStat),
            });
          }

          // Deduplicate overlapping windows: keep strongest |t-stat|
          scored.sort((a2, b2) => b2.absT - a2.absT);

          const isOverlapping = (wa: ScoredWindow, wb: ScoredWindow): boolean => {
            const sa = anchors.indexOf(wa.startMMDD);
            const sb = anchors.indexOf(wb.startMMDD);
            const ea = anchors.indexOf(wa.endMMDD);
            const eb = anchors.indexOf(wb.endMMDD);
            const startDist = Math.min(Math.abs(sa - sb), anchors.length - Math.abs(sa - sb));
            const endDist = Math.min(Math.abs(ea - eb), anchors.length - Math.abs(ea - eb));
            return startDist <= 2 && endDist <= 2;
          };

          for (const w of scored) {
            if (w.tStat > 0 && row.bullish.length < topN) {
              const overlaps = row.bullish.some(existing =>
                isOverlapping(w, existing as unknown as ScoredWindow)
              );
              if (!overlaps) {
                const { absT: _absT, ...windowData } = w;
                row.bullish.push(windowData);
              }
            }
            if (w.tStat < 0 && row.bearish.length < topN) {
              const overlaps = row.bearish.some(existing =>
                isOverlapping(w, existing as unknown as ScoredWindow)
              );
              if (!overlaps) {
                const { absT: _absT2, ...windowData2 } = w;
                row.bearish.push(windowData2);
              }
            }
          }
        } catch { /* skip */ }
        return row;
      })
    );
    results.push(...batchResults);
  }

  return results;
}

// ─── ClassFilters helpers ─────────────────────────────────────────────────────
// Re-exported here so pages can import from a single "@/lib/dataService" entry
// point rather than reaching into "@/lib/classFilterCore" directly.
export type { ClassFilters } from "@/lib/classFilterCore";
export {
  emptyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  applyClassFilters,
} from "@/lib/classFilterCore";

// ─── Extra utilities used by optimizer pages ────────────────────────────────

/**
 * Filter an array of objects that have a `date` string property to a
 * [startDate, endDate] range (inclusive). Both bounds are optional.
 */
export function filterByDateRange(rows: any, startDate?: any, endDate?: any): any;
export function filterByDateRange<T extends { date: string }>(rows: T[], startDate?: string | null, endDate?: string | null): T[];
export function filterByDateRange(rows: any, startDate?: any, endDate?: any): any {
  if (Array.isArray(rows)) {
    let result = rows;
    if (startDate) result = result.filter((r: any) => r.date >= startDate);
    if (endDate) result = result.filter((r: any) => r.date <= endDate);
    return result;
  }
  // Object format: parallel arrays keyed alongside a `dates: string[]` axis
  // (e.g. { dates, opens, closes, adjCloses, … }) — slice every parallel
  // array with the same date mask.
  if (rows && Array.isArray(rows.dates) && (startDate || endDate)) {
    const keep: number[] = [];
    for (let i = 0; i < rows.dates.length; i++) {
      const d = rows.dates[i];
      if (startDate && d < startDate) continue;
      if (endDate && d > endDate) continue;
      keep.push(i);
    }
    const out: any = { ...rows };
    for (const [k, v] of Object.entries(rows)) {
      if (Array.isArray(v) && v.length === rows.dates.length) {
        out[k] = keep.map((i) => (v as any[])[i]);
      }
    }
    return out;
  }
  return rows;
}

/**
 * Invalidate cached ticker data so the next fetch re-hits the server.
 * No-op in the current implementation — retained for API compatibility.
 */
export async function refreshTickerData(ticker: string): Promise<void> {
  // Invalidate queryClient cache for this ticker if available
  try {
    const { queryClient: qc } = await import("./queryClient");
    qc.invalidateQueries({ queryKey: ["ticker", ticker] });
  } catch {
    // silently ignore if queryClient not available
  }
}

// ── Missing stubs referenced by multiple pages ────────────────────────────

export { weeklyDownsample } from "@/lib/weeklyDownsample";

/** Alias for getMetricForAllTickers */
export async function getLatestMetricForAllTickers(metric: string, _opts?: any): Promise<any[]> {
  return getMetricForAllTickers(metric);
}

/** Filter tickers by a classification dimension value */
export function filterTickersByDimension(
  tickers: any[],
  dimension: string,
  value: string
): any[] {
  // "__ALL__" is the All REITs option in the peer pickers.
  if (value === "__ALL__") return tickers;
  return tickers.filter((t) => t[dimension] === value);
}

// ── Group-median aggregation helpers ──────────────────────────────────────
// Recovered to match recovered-bundle/index-CsG73Aq_.js peer-relative logic
// (same approach as client/src/lib/premiumDiscount.ts: index each peer's metric
// series onto the global trading-date axis with forward-fill, then take the
// per-date median/mean across peers).

/** Median of a numeric array (returns NaN for empty). */
function _median(arr: number[]): number {
  if (arr.length === 0) return NaN;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

/** Mean of a numeric array (returns NaN for empty). */
function _mean(arr: number[]): number {
  if (arr.length === 0) return NaN;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

/**
 * Index a { time, value }[] series onto the global dates array, forward-filling
 * the last known value across gaps. Returns a Float64Array aligned to `dates`
 * (NaN until the first observation). Mirrors `indexSeriesToDates` in
 * premiumDiscount.ts / the bundle's `t5` helper.
 */
function _indexSeriesToDates(rawSeries: TimeValue[], dates: string[]): Float64Array {
  const map = new Map<string, number>();
  for (const pt of rawSeries) {
    if (Number.isFinite(pt.value)) map.set(pt.time, pt.value);
  }
  const out = new Float64Array(dates.length);
  let carry = NaN;
  for (let i = 0; i < dates.length; i++) {
    const v = map.get(dates[i]);
    if (v !== undefined) { carry = v; out[i] = v; }
    else out[i] = carry; // forward-fill
  }
  return out;
}

/**
 * Aggregate a list of tickers' metric series into a per-date group series on the
 * global date axis. Returns the indexed Float64Array plus, per date, the count of
 * contributing peers and the ordered list of tickers that yielded any data.
 */
async function _aggregateGroupIndexed(
  tickers: string[],
  metric: string,
  aggregation: "median" | "mean",
  getMetricSeriesFn: (ticker: string, metric: string) => Promise<TimeValue[]>,
): Promise<{ indexed: Float64Array; peerCount: number[]; peerTickers: string[]; dates: string[] }> {
  const dates = await getDates();

  const fetched = (
    await Promise.all(
      tickers.map(async (tk) => {
        try {
          const raw = await getMetricSeriesFn(tk, metric);
          if (!raw || raw.length === 0) return null;
          return { ticker: tk, indexed: _indexSeriesToDates(raw, dates) };
        } catch {
          return null;
        }
      })
    )
  ).filter((x): x is { ticker: string; indexed: Float64Array } => x !== null);

  const indexed = new Float64Array(dates.length);
  const peerCount = new Array<number>(dates.length).fill(0);
  for (let d = 0; d < dates.length; d++) {
    const vals: number[] = [];
    for (const f of fetched) {
      const v = f.indexed[d];
      if (Number.isFinite(v)) vals.push(v);
    }
    peerCount[d] = vals.length;
    indexed[d] = vals.length === 0 ? NaN : (aggregation === "mean" ? _mean(vals) : _median(vals));
  }

  return { indexed, peerCount, peerTickers: fetched.map((f) => f.ticker), dates };
}

/**
 * Compute the per-date group aggregation (median/mean) for a basket of tickers.
 *
 * Used by the Premium/Discount basket-aggregation path:
 *   getGroupMedianSeries(basket.tickers, metric, getMetricSeries)
 * returns { groupSeries, peerTickers, peerCount } mirroring the cap-weighted
 * branch's `{ groupSeries: series, peerTickers, peerCount }` shape.
 *
 * - groupSeries: number[] aligned to the global dates array (NaN where no peer
 *   has data at that date).
 * - peerTickers: tickers that yielded at least one observation.
 * - peerCount:   per-date count of contributing peers.
 */
export async function getGroupMedianSeries(
  tickers: string[],
  metric: string,
  getMetricSeriesFn: (ticker: string, metric: string) => Promise<TimeValue[]> = getMetricSeries,
  aggregation: "median" | "mean" = "median",
): Promise<{ groupSeries: number[]; peerTickers: string[]; peerCount: number[] }> {
  if (!tickers || tickers.length === 0) {
    return { groupSeries: [], peerTickers: [], peerCount: [] };
  }
  const { indexed, peerCount, peerTickers } = await _aggregateGroupIndexed(
    tickers, metric, aggregation, getMetricSeriesFn || getMetricSeries,
  );
  return { groupSeries: Array.from(indexed), peerTickers, peerCount };
}

/** Fetch a {time,value}[] series for a ticker metric (default "close").
 *  PremiumDiscount/ChartsPdSubplots call this with arbitrary metric names. */
export async function getCloseSeries(
  ticker: string,
  field?: string
): Promise<any[]> {
  try {
    return await getMetricSeries(ticker, field || "close", { slim: true }); // one series, not the full record
  } catch {
    return [];
  }
}

/** Classification dimension keys (alias for CLASSIFICATION_KEYS) */
export const CLASSIFICATION_DIMENSIONS: string[] = [
  "economy", "sector", "subsector", "industryGroup", "industry", "subindustry",
];
export const CLASSIFICATION_DIMENSION_KEYS = CLASSIFICATION_DIMENSIONS;

/**
 * Compute the peer-group price benchmark series for a classification group,
 * indexed by GLOBAL date index (i.e. the return value is a plain number[] where
 * the i-th element is the group aggregate on the i-th global trading date).
 *
 * Call sites (MACrossoverOptimizer / ROCOptimizer "relative" return basis) use:
 *   const peerSeries = await getGroupMedianByIndex(dimension, value, selfTicker, "median");
 *   ...  const v = peerSeries[globalIndex];   // Number.isFinite(v) ? v : NaN
 *
 * Behaviour (matches the bundle's peer-relative benchmark):
 *  1. Select all tickers whose `dimension` classification equals `value`.
 *  2. Exclude the requesting `selfTicker` so the benchmark is true peers.
 *  3. Index each peer's `metric` (default "close") series onto the global date
 *     axis with forward-fill, then take the per-date median (or mean) across
 *     peers — NaN where no peer has data.
 *
 * @returns number[] aligned to the global dates array (NaN-filled gaps).
 */
export async function getGroupMedianByIndex(
  dimension: string,
  value: string,
  selfTicker?: string,
  aggregation: "median" | "mean" = "median",
  metric: string = "close",
): Promise<number[]> {
  const tickersMeta = await getTickers();
  const self = selfTicker ? selfTicker.toUpperCase() : "";

  const peers = tickersMeta
    .filter((t) => (t as any)[dimension] === value)
    .map((t) => t.ticker)
    .filter((tk) => tk.toUpperCase() !== self);

  const dates = await getDates();
  if (peers.length === 0) {
    return new Array(dates.length).fill(NaN);
  }

  const { indexed } = await _aggregateGroupIndexed(
    peers, metric, aggregation, (t: string, m: string) => getMetricSeries(t, m, { slim: true }), // one series per peer
  );
  return Array.from(indexed);
}

/** Stub: fetch raw ticker data for workbook input selection */
export async function getTickerRawWorkbook(...args: any[]): Promise<any> { return null; }
