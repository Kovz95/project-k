// Event Lab port of SigmaMove.tsx (wholesale copy; only the component name differs).
// Original: reconstructed from recovered-bundle/SigmaMove-BeLjHH1_.js on 2026-06-11
import { formatClockSeconds, formatFull, zoneLabel } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import React from "react";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useAppContext } from "@/lib/appContext";
import { companyEventDates } from "@/lib/companyEvents";
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { SIGMA_TAB_HINTS } from "@/lib/hints/sigma"; // importing registers the sigma-* hint catalogs
import { SigmaAnalogPanel } from "@/components/eventlab/SigmaAnalogPanel";
import {
  SIGMA_LIVE_COLUMNS, SIGMA_ANALOG_COLUMNS, SIGMA_ANALOG_SECTION, SIGMA_PERIOD_COLUMNS, SIGMA_EARNINGS_COLUMNS, SIGMA_EARNINGS_INDEX_COLUMNS,
  sigmaFilterLabel, type SigmaColCtx, type SigmaColDef,
} from "@/lib/sigmaColumns";
import { headerOf, helpOf } from "@/lib/columns/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import {
  runSigmaAnalogBatch, analogQueryKey, analogBand, DEFAULT_ANALOG_QUERY, THIN_N, ANALOG_HORIZONS, ANALOG_SLOT_KEYS,
  type SigmaAnalogQuery, type SigmaAnalogResult, type SigmaAnalogBatch, type SigmaAnalogBatchResult,
  type AnalogMatch, type AnalogDirection, type AnalogEarnings,
} from "@/lib/sigmaAnalogs";
import { useAppStatus } from "@/lib/appStatus";
import fetchMetricSeriesBatch from "@/lib/fetchMetricSeriesBatch";
import { getDates, getMetricSeriesForTickers } from "@/lib/dataService";
import { staleSince } from "@/lib/freshness";
import {
  EWMA_LAMBDA, sigmaStep, empiricalPercentile, computeVolAndDistribution, sigmaGateFor, gateTag, periodMoveFields,
} from "@/lib/sigmaMetric";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView, fmtChange } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { apiRequest } from "@/lib/apiRequest";
import { fetchMetricSeries } from "@/lib/fetchMetricSeries";
import {
  Calendar as CalendarIcon,
  Search as SearchIcon,
  X as XIcon,
  Loader2,
  RefreshCw,
  Download,
  Grid as GridIcon,
  ChevronUp as ChevronUpIcon,
  ChevronDown as ChevronDownIcon,
  ArrowUpDown,
  FlaskConical,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddPairControl } from "@/components/AddPairControl";
import { usePairSet } from "@/lib/usePairSet";
import { splitPairKey } from "@/lib/wallPairs";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupBlankNote, GroupRunNote, GroupScopeSlot } from "@/components/GroupScopeSlot";
import { basketOutsiders, basketSymbolOf } from "@/lib/basketMembers";
import { loadBars, sinceForWindow } from "@/lib/yahooBars";
import { yieldMain } from "@/lib/yieldMain";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { barKey } from "@shared/barMode";
import { guardLine } from "@/lib/chartTheme";
import { currentTheme } from "@/lib/theme";
import { ValuationRowMark } from "@/components/ValuationAsOf";
import { onDataCleared } from "@/lib/dataCaches";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The price series the Live and Earnings modes measure moves on. A metric run
 *  (docs/metric-expansion-plan.md M3, the "Run on" picker) swaps in the chosen metric. */
const SIGMA_SERIES_METRIC: string = "close";
/** Past-moves analogs are only matched for |σ-move| at or above this (a 0.4σ day is not a move). */
const ANALOG_MIN_SIGMA = 1;

const EARNINGS_LOOKBACK_OPTIONS: { label: string; years: number }[] = [
  { label: "1Y", years: 1 },
  { label: "3Y", years: 3 },
  { label: "5Y", years: 5 },
  { label: "10Y", years: 10 },
  { label: "All", years: 999 },
];

const LOOKBACK_OPTIONS: { label: string; days: number }[] = [
  { label: "30d", days: 30 },
  { label: "60d", days: 60 },
  { label: "90d", days: 90 },
  { label: "180d", days: 180 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
];

const DEFAULT_LOOKBACK_DAYS = 90;

const HORIZON_OPTIONS: { label: string; n: number }[] = [
  { label: "1d", n: 1 },
  { label: "5d", n: 5 },
  { label: "10d", n: 10 },
  { label: "21d", n: 21 },
];

const DEFAULT_HORIZON_N = 1;

// Trailing-window presets for "Period" mode (trading days)
const PERIOD_WINDOW_OPTIONS: { label: string; days: number }[] = [
  { label: "Daily", days: 1 },
  { label: "Weekly", days: 5 },
  { label: "Monthly", days: 21 },
  { label: "2mo", days: 42 },
  { label: "3mo", days: 63 },
];
const DEFAULT_PERIOD_WINDOW = 5;

// Lookback presets for the per-ticker distribution plot (independent of vol LB)
const DIST_LOOKBACK_OPTIONS: { label: string; days: number }[] = [
  { label: "6mo", days: 126 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
  { label: "5Y", days: 1260 },
];
const DEFAULT_DIST_LOOKBACK = 252;

export const DEFAULT_INDEX_GROUPS: string[] = ["broad", "reit", "rates_bonds"];

export const INDEX_GROUP_LABELS: Record<string, string> = {
  broad: "Broad Market",
  style: "Style",
  sector: "S&P Sectors",
  reit: "REIT Benchmarks",
  sub_industry: "Sub-Industry",
  intl: "International",
  rates_bonds: "Rates & Bonds",
  commodities: "Commodities",
  vol_crypto: "Vol & Crypto",
};

export const INDEX_GROUP_SHORT: Record<string, string> = {
  broad: "Broad",
  style: "Style",
  sector: "Sectors",
  reit: "REITs",
  sub_industry: "Sub-Ind",
  intl: "Intl",
  rates_bonds: "Rates",
  commodities: "Commod",
  vol_crypto: "Vol/Cx",
};

export const INDEX_GROUP_ORDER: string[] = [
  "broad",
  "style",
  "sector",
  "reit",
  "sub_industry",
  "intl",
  "rates_bonds",
  "commodities",
  "vol_crypto",
];

interface IndexEntry {
  ticker: string;
  label: string;
  name: string;
  group: string;
}

const INDEX_UNIVERSE: IndexEntry[] = [
  { ticker: "SPY", label: "SPY", name: "S&P 500 (SPY)", group: "broad" },
  { ticker: "QQQ", label: "QQQ", name: "Nasdaq 100 (QQQ)", group: "broad" },
  { ticker: "DIA", label: "DIA", name: "Dow Jones Industrial (DIA)", group: "broad" },
  { ticker: "IWM", label: "IWM", name: "Russell 2000 (IWM)", group: "broad" },
  { ticker: "MDY", label: "MDY", name: "S&P MidCap 400 (MDY)", group: "broad" },
  { ticker: "VTI", label: "VTI", name: "Total US Market (VTI)", group: "broad" },
  { ticker: "VTV", label: "VTV", name: "Vanguard Value (VTV)", group: "style" },
  { ticker: "VUG", label: "VUG", name: "Vanguard Growth (VUG)", group: "style" },
  { ticker: "XLK", label: "XLK", name: "Technology (XLK)", group: "sector" },
  { ticker: "XLF", label: "XLF", name: "Financials (XLF)", group: "sector" },
  { ticker: "XLE", label: "XLE", name: "Energy (XLE)", group: "sector" },
  { ticker: "XLV", label: "XLV", name: "Health Care (XLV)", group: "sector" },
  { ticker: "XLI", label: "XLI", name: "Industrials (XLI)", group: "sector" },
  { ticker: "XLY", label: "XLY", name: "Consumer Discretionary (XLY)", group: "sector" },
  { ticker: "XLP", label: "XLP", name: "Consumer Staples (XLP)", group: "sector" },
  { ticker: "XLU", label: "XLU", name: "Utilities (XLU)", group: "sector" },
  { ticker: "XLB", label: "XLB", name: "Materials (XLB)", group: "sector" },
  { ticker: "XLC", label: "XLC", name: "Communication (XLC)", group: "sector" },
  { ticker: "XLRE", label: "XLRE", name: "Real Estate Sector (XLRE)", group: "sector" },
  { ticker: "VNQ", label: "VNQ", name: "Vanguard US REITs (VNQ)", group: "reit" },
  { ticker: "IYR", label: "IYR", name: "iShares US Real Estate (IYR)", group: "reit" },
  { ticker: "SCHH", label: "SCHH", name: "Schwab US REIT (SCHH)", group: "reit" },
  { ticker: "RWR", label: "RWR", name: "SPDR Dow Jones REIT (RWR)", group: "reit" },
  { ticker: "REM", label: "REM", name: "Mortgage REITs (REM)", group: "reit" },
  { ticker: "MORT", label: "MORT", name: "VanEck Mortgage REIT (MORT)", group: "reit" },
  { ticker: "SMH", label: "SMH", name: "Semiconductors (SMH)", group: "sub_industry" },
  { ticker: "SOXX", label: "SOXX", name: "PHLX Semiconductor (SOXX)", group: "sub_industry" },
  { ticker: "KRE", label: "KRE", name: "Regional Banks (KRE)", group: "sub_industry" },
  { ticker: "KBE", label: "KBE", name: "Banks (KBE)", group: "sub_industry" },
  { ticker: "ITB", label: "ITB", name: "Home Construction (ITB)", group: "sub_industry" },
  { ticker: "XHB", label: "XHB", name: "Homebuilders (XHB)", group: "sub_industry" },
  { ticker: "EFA", label: "EFA", name: "Developed Mkts ex-US (EFA)", group: "intl" },
  { ticker: "EEM", label: "EEM", name: "Emerging Markets (EEM)", group: "intl" },
  { ticker: "TLT", label: "TLT", name: "20+ Yr Treasuries (TLT)", group: "rates_bonds" },
  { ticker: "IEF", label: "IEF", name: "7-10 Yr Treasuries (IEF)", group: "rates_bonds" },
  { ticker: "SHY", label: "SHY", name: "1-3 Yr Treasuries (SHY)", group: "rates_bonds" },
  { ticker: "TIP", label: "TIP", name: "TIPS (TIP)", group: "rates_bonds" },
  { ticker: "LQD", label: "LQD", name: "Investment-Grade Corp (LQD)", group: "rates_bonds" },
  { ticker: "HYG", label: "HYG", name: "High Yield Corp (HYG)", group: "rates_bonds" },
  { ticker: "^TNX", label: "10Y", name: "10-Year Treasury Yield (^TNX)", group: "rates_bonds" },
  { ticker: "GLD", label: "GLD", name: "Gold (GLD)", group: "commodities" },
  { ticker: "SLV", label: "SLV", name: "Silver (SLV)", group: "commodities" },
  { ticker: "USO", label: "USO", name: "Crude Oil (USO)", group: "commodities" },
  { ticker: "UNG", label: "UNG", name: "Natural Gas (UNG)", group: "commodities" },
  { ticker: "DBA", label: "DBA", name: "Agriculture (DBA)", group: "commodities" },
  { ticker: "^VIX", label: "VIX", name: "CBOE Volatility Index (^VIX)", group: "vol_crypto" },
  { ticker: "VXX", label: "VXX", name: "S&P 500 VIX Short-Term (VXX)", group: "vol_crypto" },
  { ticker: "BTC-USD", label: "BTC", name: "Bitcoin (BTC-USD)", group: "vol_crypto" },
  { ticker: "ETH-USD", label: "ETH", name: "Ethereum (ETH-USD)", group: "vol_crypto" },
];

// ---------------------------------------------------------------------------
// Local yahoo-prices fetch
// ---------------------------------------------------------------------------

async function fetchYahooPrices(ticker: string): Promise<{ dates: string[]; closes: number[] }> {
  const resp = await fetch(`/api/yahoo-prices/${ticker}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${ticker}`);
  const data = await resp.json();
  return {
    dates: data.dates,
    closes: data.adjCloses ?? data.closes,
  };
}

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

// σ math (log / level change, vol, distribution) lives in lib/sigmaMetric.ts.

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatNum(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "—" : v.toFixed(2);
}

function formatNumSigned(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
}

function formatPct(v: number | null | undefined, decimals = 2): string {
  return v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(decimals)}%`;
}

function formatSigma(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}σ`;
}

function pctChangeColor(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v)
    ? "text-muted-foreground"
    : v > 0
    ? "text-emerald-400"
    : v < 0
    ? "text-red-400"
    : "text-muted-foreground";
}

function sigmaColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  const abs = Math.abs(v);
  if (abs < 1) return v > 0 ? "text-emerald-300 dark:text-emerald-300/70" : "text-red-300 dark:text-red-300/70";
  if (abs < 2) return v > 0 ? "text-emerald-400" : "text-red-400";
  if (abs < 3) return v > 0 ? "text-emerald-700 dark:text-emerald-500 font-bold" : "text-orange-400 font-bold";
  return v > 0
    ? "text-emerald-300 font-bold bg-emerald-500/10 px-1 rounded"
    : "text-red-300 font-bold bg-red-500/15 px-1 rounded";
}

function sigmaLabel(v: number | null | undefined): { label: string; color: string } {
  if (v == null || !Number.isFinite(v)) return { label: "—", color: "" };
  const abs = Math.abs(v);
  if (abs < 1) return { label: "normal", color: "text-muted-foreground" };
  if (abs < 2) return { label: "1σ", color: "text-amber-400" };
  if (abs < 3) return { label: "2σ", color: "text-orange-400" };
  return { label: "3σ+", color: "text-red-400 font-bold" };
}

function formatPercentile(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v < 1 || v > 99 ? v.toFixed(2) + "%" : v.toFixed(1) + "%";
}

function percentileColor(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-muted-foreground";
  const dist = Math.min(v, 100 - v);
  const isHigh = v >= 50;
  if (dist < 1)
    return isHigh
      ? "text-emerald-300 font-bold bg-emerald-500/10 px-1 rounded"
      : "text-red-300 font-bold bg-red-500/15 px-1 rounded";
  if (dist < 5) return isHigh ? "text-emerald-700 dark:text-emerald-500 font-bold" : "text-orange-400 font-bold";
  if (dist < 10) return isHigh ? "text-emerald-400" : "text-red-400";
  return "text-muted-foreground";
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface LiveRow {
  /** Weekly / monthly rows: true when the last close is in the still-forming period (undefined = daily). */
  formingTail?: boolean;
  ticker: string;
  name: string;
  sector: string;
  subindustry: string;
  closes: number[];
  last: number | null;
  previousClose: number | null;
  quoteTime: string | null;
  marketState: string | null;
  quoteError?: string | null;
  dollarChange: number | null;
  pctChange: number | null;
  logReturnToday: number | null;
  logReturnN: number | null;
  pctChangeN: number | null;
  sigmaDaily: number | null;
  sigmaAnnualized: number | null;
  sigmaEwmaDaily: number | null;
  sigmaEwmaAnnualized: number | null;
  hvWindow: number;
  sigmaMove: number | null;
  sigmaMoveEwma: number | null;
  percentile: number | null;
  percentileN: number;
  /** Past-moves analogs for today's σ-move (docs/sigma-analogs-plan.md); undefined = not computed yet. */
  analog?: SigmaAnalogResult | null;
  /** analogQueryKey the `analog` field was computed under (skip recompute when unchanged). */
  analogKey?: string;
  /** Metric run: why σ is "—" (no series for the metric / density gate), short + full text. */
  note?: string;
  noteTitle?: string;
}

/** Sort / filter accessors over a row's analog result (null when thin or absent). */
function analogStat(r: { analog?: SigmaAnalogResult | null }, h: number, what: "median" | "cont"): number | null {
  const a = r.analog;
  if (!a || a.thin) return null;
  // h is the column's slot key (1 / 5 / 20); the result's horizons follow the bar size (stats and
  // continuation are in horizon order), so read by slot.
  const slot = (ANALOG_SLOT_KEYS as readonly number[]).indexOf(h);
  if (what === "median") return a.stats[slot]?.median ?? null;
  const c = a.continuation[slot];
  return c?.pSameSign == null ? null : c.pSameSign * 100;
}

interface EarningsRow {
  ticker: string;
  name: string;
  earningsDate: string;
  reactionDate: string;
  priorDate: string;
  closeOnDate: number | null;
  priorClose: number | null;
  dollarChange: number | null;
  pctChange: number | null;
  logReturn: number | null;
  sigmaDaily: number | null;
  sigmaAnnualized: number | null;
  sigmaEwmaDaily: number | null;
  sigmaEwmaAnnualized: number | null;
  hvWindow: number;
  sigmaMove: number | null;
  sigmaMoveEwma: number | null;
  percentile: number | null;
  percentileN: number;
  /** Metric run: the density gate refused σ for the window before this print. */
  note?: string;
  noteTitle?: string;
}

interface IndexLiveRow {
  ticker: string;
  label: string;
  name: string;
  group: string;
  last: number | null;
  previousClose: number | null;
  dollarChange: number | null;
  pctChange: number | null;
  sigmaDaily: number | null;
  sigmaAnnualized: number | null;
  sigmaMove: number | null;
  sigmaEwmaDaily: number | null;
  sigmaEwmaAnnualized: number | null;
  sigmaMoveEwma: number | null;
  percentile: number | null;
  percentileN: number;
  hvWindow: number;
  error?: string | null;
}

interface IndexEarningsRow {
  ticker: string;
  label: string;
  name: string;
  group: string;
  avgSigma: number | null;
  avgAbsSigma: number | null;
  pctAbsGte1: number | null;
  byDate: Map<string, number>;
  error?: string;
}

interface SortState {
  key: string;
  dir: "asc" | "desc";
}

interface ProgressState {
  done: number;
  total: number;
}

/** A row's latest trailing `w`-bar move (Period mode, and Live mode on a metric): lib/sigmaMetric. */
const periodFields = (row: LiveRow, w: number, lookbackDays: number, lvl?: number): LiveRow => periodMoveFields(row, w, lookbackDays, lvl);

/** A row with no σ (metric run: no series for the metric, or the density gate refused it). */
function blankRow(ticker: string, name: string, sector: string, subindustry: string, note: string, noteTitle: string, closes: number[] = []): LiveRow {
  return {
    ticker, name, sector, subindustry, closes,
    last: null, previousClose: null, quoteTime: null, marketState: null,
    dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null,
    sigmaDaily: null, sigmaAnnualized: null, sigmaEwmaDaily: null, sigmaEwmaAnnualized: null,
    hvWindow: 0, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0,
    note, noteTitle,
  };
}

// ---------------------------------------------------------------------------
// Column filters (header funnels). Values in DISPLAYED units: % columns are
// stored as fractions → ×100; σ moves and percentiles (0–100) stay raw; the
// |σ| column shows a bucket label, so it filters as a category.
// ---------------------------------------------------------------------------

/** Shape shared by live/period universe rows and (re-labelled) index rows. */
type SigmaFilterRow = Pick<
  LiveRow,
  | "ticker" | "name" | "last" | "previousClose" | "dollarChange" | "pctChange"
  | "sigmaAnnualized" | "sigmaEwmaAnnualized" | "sigmaMove" | "sigmaMoveEwma" | "percentile" | "analog"
>;

const pct100Raw = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);
const sigmaBucket = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : sigmaLabel(v).label);

/** Live / Period filter columns; labels come from the table's catalog (lib/sigmaColumns). */
/** Level-mode metric runs store moves and vols in the change unit already (no ×100). */
const ctxLevel = (ctx: SigmaColCtx) => ctx.metric != null && ctx.unit != null && ctx.unit !== "%";
function sigmaLiveFilterColumns(defs: SigmaColDef[], ctx: SigmaColCtx): FilterColumn<SigmaFilterRow>[] {
  const L = (key: string) => sigmaFilterLabel(defs, key, ctx);
  const pct100 = ctxLevel(ctx) ? (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v) : pct100Raw;
  return [
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    { key: "last", type: "num", label: L("last"), get: (r) => r.last },
    { key: "previousClose", type: "num", label: L("previousClose"), get: (r) => r.previousClose },
    { key: "dollarChange", type: "num", label: L("dollarChange"), get: (r) => r.dollarChange },
    { key: "pctChange", type: "num", label: L("pctChange"), get: (r) => pct100(r.pctChange) },
    { key: "sigmaAnnualized", type: "num", label: L("sigmaAnnualized"), get: (r) => pct100(r.sigmaAnnualized) },
    { key: "sigmaEwmaAnnualized", type: "num", label: L("sigmaEwmaAnnualized"), get: (r) => pct100(r.sigmaEwmaAnnualized) },
    { key: "sigmaMove", type: "num", label: L("sigmaMove"), get: (r) => r.sigmaMove },
    { key: "sigmaMoveEwma", type: "num", label: L("sigmaMoveEwma"), get: (r) => r.sigmaMoveEwma },
    { key: "absSigmaMove", type: "cat", label: L("absSigmaMove"), get: (r) => sigmaBucket(r.sigmaMove) },
    { key: "percentile", type: "num", label: L("percentile"), get: (r) => r.percentile },
    { key: "analogN", type: "num", label: L("analogN"), get: (r) => (r.analog ? r.analog.n : null) },
    { key: "analog1", type: "num", label: L("analog1"), get: (r) => analogStat(r, 1, "median") },
    { key: "analogC1", type: "num", label: L("analogC1"), get: (r) => analogStat(r, 1, "cont") },
    { key: "analog5", type: "num", label: L("analog5"), get: (r) => analogStat(r, 5, "median") },
    { key: "analogC5", type: "num", label: L("analogC5"), get: (r) => analogStat(r, 5, "cont") },
    { key: "analog20", type: "num", label: L("analog20"), get: (r) => analogStat(r, 20, "median") },
    { key: "analogC20", type: "num", label: L("analogC20"), get: (r) => analogStat(r, 20, "cont") },
  ];
}
const SIGMA_LIVE_FILTER_DEFS = [...SIGMA_LIVE_COLUMNS, ...SIGMA_ANALOG_COLUMNS];
const SIGMA_PERIOD_FILTER_DEFS = [...SIGMA_PERIOD_COLUMNS, ...SIGMA_ANALOG_COLUMNS];

function sigmaEarningsBaseFilterColumns(ctx: SigmaColCtx): FilterColumn<EarningsRow>[] {
  const L = (key: string) => sigmaFilterLabel(SIGMA_EARNINGS_COLUMNS, key, ctx);
  const pct100 = ctxLevel(ctx) ? (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v) : pct100Raw;
  return [
    { key: "earningsDate", type: "date", label: L("earningsDate"), get: (r) => r.earningsDate },
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    { key: "closeOnDate", type: "num", label: L("closeOnDate"), get: (r) => r.closeOnDate },
    { key: "priorClose", type: "num", label: L("priorClose"), get: (r) => r.priorClose },
    { key: "dollarChange", type: "num", label: L("dollarChange"), get: (r) => r.dollarChange },
    { key: "pctChange", type: "num", label: L("pctChange"), get: (r) => pct100(r.pctChange) },
    { key: "sigmaAnnualized", type: "num", label: L("sigmaAnnualized"), get: (r) => pct100(r.sigmaAnnualized) },
    { key: "sigmaEwmaAnnualized", type: "num", label: L("sigmaEwmaAnnualized"), get: (r) => pct100(r.sigmaEwmaAnnualized) },
    { key: "sigmaMove", type: "num", label: L("sigmaMove"), get: (r) => r.sigmaMove },
    { key: "sigmaMoveEwma", type: "num", label: L("sigmaMoveEwma"), get: (r) => r.sigmaMoveEwma },
    { key: "absSigmaMove", type: "cat", label: L("absSigmaMove"), get: (r) => sigmaBucket(r.sigmaMove) },
    { key: "percentile", type: "num", label: L("percentile"), get: (r) => r.percentile },
  ];
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface StatChipProps {
  label: string;
  value: number | null | undefined;
  total: number | null | undefined;
  color: string;
}

function StatChip({ label, value, total, color }: StatChipProps) {
  return (
    <span className="flex items-center gap-1">
      <span className="text-muted-foreground uppercase tracking-wider">{label}:</span>
      <span className={color}>{value}</span>
      <span className="text-muted-foreground">/ {total}</span>
    </span>
  );
}

/** One Sigma table header cell from the column catalog (lib/sigmaColumns): wrapping
 *  plain-English label, instant hover definition (Hinted, hint id = the catalog's
 *  hintId), sort on click of the whole cell, optional filter funnel. Replaces the
 *  former byte-identical SortableHeaderLive / SortableHeaderEarnings twins. */
function SigmaTh({ def, ctx, sort, onSort, filter }: {
  def: SigmaColDef;
  ctx: SigmaColCtx;
  sort: SortState;
  onSort: (key: string) => void;
  /** Optional column-filter funnel (ColumnFilterButton) rendered beside the label. */
  filter?: React.ReactNode;
}) {
  const sortable = def.sortable !== false;
  const isActive = sortable && sort.key === def.key;
  return (
    <th
      className={`px-3 py-2 font-bold align-bottom ${sortable ? "cursor-pointer select-none hover:text-foreground transition-colors" : ""} ${
        def.align === "right" ? "text-right" : "text-left"
      } ${isActive ? "text-foreground" : ""} ${def.tone === "index" ? "text-amber-300 dark:text-amber-300/80" : ""}`}
      onClick={sortable ? () => onSort(def.key) : undefined}
      data-testid={def.testId}
      data-col={def.key}
    >
      <span className={`inline-flex items-end gap-1 ${def.align === "right" ? "justify-end" : ""}`}>
        <Hinted id={def.hintId} hint={helpOf(def, ctx)} span>
          <span className="inline-block whitespace-normal leading-tight min-w-[3.5rem] max-w-[8rem]">{headerOf(def, ctx)}</span>
        </Hinted>
        {sortable && (isActive ? (
          sort.dir === "asc" ? <ChevronUpIcon className="w-3 h-3 shrink-0" /> : <ChevronDownIcon className="w-3 h-3 shrink-0" />
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-30 shrink-0" />
        ))}
        {filter}
      </span>
    </th>
  );
}

// ---------------------------------------------------------------------------
// Sigma distribution histogram (inline SVG, buckets in σ units −4σ..+4σ)
// ---------------------------------------------------------------------------

function SigmaHistogram({
  values,
  currentValue,
  label,
  sub,
  width = 320,
  height = 130,
  testid,
}: {
  values: number[];
  currentValue?: number | null;
  label: string;
  sub?: string;
  width?: number;
  height?: number;
  testid?: string;
}) {
  const RANGE = 4;
  const BINS = 40;
  const binW = (2 * RANGE) / BINS;
  const counts = new Array(BINS).fill(0);
  let n = 0;
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) continue;
    const c = Math.max(-RANGE + 1e-9, Math.min(RANGE - 1e-9, v));
    let idx = Math.floor((c + RANGE) / binW);
    if (idx < 0) idx = 0;
    if (idx >= BINS) idx = BINS - 1;
    counts[idx]++;
    n++;
  }
  const maxCount = Math.max(1, ...counts);
  const padL = 4,
    padR = 4,
    padT = 6,
    padB = 15;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const barW = plotW / BINS;
  const xFor = (s: number) =>
    padL + ((Math.max(-RANGE, Math.min(RANGE, s)) + RANGE) / (2 * RANGE)) * plotW;
  const curX =
    currentValue != null && Number.isFinite(currentValue) ? xFor(currentValue) : null;

  return (
    <div className="flex flex-col gap-1 min-w-[280px]" data-testid={testid}>
      <div className="text-[10px] font-mono flex items-center justify-between">
        <span className="text-foreground">{label}</span>
        <span className="text-muted-foreground">
          {sub ? `${sub} · ` : ""}
          {n.toLocaleString()} obs
        </span>
      </div>
      {n === 0 ? (
        <div
          className="flex items-center justify-center text-[10px] text-muted-foreground dark:text-muted-foreground/85 border border-dashed border-border rounded"
          style={{ width, height }}
        >
          no data
        </div>
      ) : (
        <svg width={width} height={height} className="block">
          <line
            x1={xFor(0)}
            y1={padT}
            x2={xFor(0)}
            y2={padT + plotH}
            stroke="rgba(148,163,184,0.35)"
            strokeWidth={1}
          />
          {counts.map((c, i) => {
            const h = (c / maxCount) * plotH;
            const x = padL + i * barW;
            return (
              <rect
                key={i}
                x={x + 0.4}
                y={padT + plotH - h}
                width={Math.max(0.6, barW - 0.8)}
                height={h}
                fill="rgba(245,158,11,0.55)"
              />
            );
          })}
          {curX != null && (
            <line
              x1={curX}
              y1={padT - 3}
              x2={curX}
              y2={padT + plotH + 3}
              stroke={guardLine("#f59e0b")}
              strokeWidth={1.75}
            />
          )}
          {[-4, -2, 0, 2, 4].map((t) => (
            <text
              key={t}
              x={xFor(t)}
              y={height - 3}
              fontSize={8}
              fill={currentTheme() === "light" ? "rgb(var(--c-slate-400))" : "rgb(148,163,184)"}
              textAnchor="middle"
              fontFamily="monospace"
            >
              {t > 0 ? `+${t}` : t}σ
            </text>
          ))}
        </svg>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function SigmaFamily({ onOpenStudy }: {
  /** Open a preconfigured, auto-run Event Study for this row's move (wired by the Event Lab shell). */
  onOpenStudy?: (p: { ticker: string; tickerB?: string; sigma: number; sigmaMax?: number; direction: "up" | "down" | "either"; sigmaWindow: number; barMode?: "daily" | "weekly" | "monthly" }) => void;
}) {
  const tv = useTimeView(), tz = tv.zone;
  const { filteredTickersList: tickerList } = useAppContext();
  const { setLastQuoteFetchedAt } = useAppStatus();

  // Live mode state
  const [liveRows, setLiveRows] = React.useState<LiveRow[]>([]);
  const [loadingHistory, setLoadingHistory] = React.useState(false);
  const [fetchingQuotes, setFetchingQuotes] = React.useState(false);
  const [globalError, setGlobalError] = React.useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = React.useState<string | null>(null);
  const [marketState, setMarketState] = React.useState<string | null>(null);
  const [liveSort, setLiveSort] = React.useState<SortState>({ key: "absSigmaMove", dir: "desc" });

  // Past-moves analogs (docs/sigma-analogs-plan.md): query knobs (workspace-
  // persisted), the open panel, and the per-name full close history the live
  // rows were built from (rows keep only the lookback slice).
  const [analogCfg, setAnalogCfg] = React.useState<{ match: AnalogMatch; direction: AnalogDirection; excludeEarnings: AnalogEarnings }>({
    match: DEFAULT_ANALOG_QUERY.match, direction: DEFAULT_ANALOG_QUERY.direction, excludeEarnings: DEFAULT_ANALOG_QUERY.excludeEarnings,
  });
  const [analogOpen, setAnalogOpen] = React.useState<string | null>(null);
  const [analogBusy, setAnalogBusy] = React.useState(0);
  const analogHistoryRef = React.useRef<Map<string, { dates: string[]; closes: number[] }>>(new Map());
  const analogCacheRef = React.useRef<Map<string, SigmaAnalogResult>>(new Map());
  const analogEarningsRef = React.useRef<Map<string, string[]>>(new Map());
  const analogPoolRef = React.useRef<SweepPool | null>(null);
  const analogRunRef = React.useRef(0);

  // Lookback days — persisted
  const [lookbackDays, setLookbackDays] = React.useState<number>(() => {
    try {
      const stored = localStorage.getItem("sigma-lookback-days-v1");
      const parsed = stored == null ? NaN : parseInt(stored, 10);
      if (LOOKBACK_OPTIONS.some((o) => o.days === parsed)) return parsed;
    } catch {}
    return DEFAULT_LOOKBACK_DAYS;
  });
  React.useEffect(() => {
    try {
      localStorage.setItem("sigma-lookback-days-v1", String(lookbackDays));
    } catch {}
  }, [lookbackDays]);

  // Horizon N — persisted
  const [horizonN, setHorizonN] = React.useState<number>(() => {
    try {
      const stored = localStorage.getItem("sigma-horizon-n-v1");
      const parsed = stored == null ? NaN : parseInt(stored, 10);
      if (HORIZON_OPTIONS.some((o) => o.n === parsed)) return parsed;
    } catch {}
    return DEFAULT_HORIZON_N;
  });
  React.useEffect(() => {
    try {
      localStorage.setItem("sigma-horizon-n-v1", String(horizonN));
    } catch {}
  }, [horizonN]);

  // Mode: live (today) | earnings | period (custom trailing window)
  const [mode, setMode] = React.useState<"live" | "earnings" | "period">(() => {
    try {
      const s = localStorage.getItem("sigma-mode-v1");
      if (s === "live" || s === "earnings" || s === "period") return s;
    } catch {}
    return "live";
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-mode-v1", mode); } catch {}
  }, [mode]);
  const isEarningsMode = mode === "earnings";
  const isPeriodMode = mode === "period";

  // Bar frequency: daily | weekly | monthly — persisted. All σ, moves, and
  // distributions are computed on bars of this frequency (weeklyDownsamplePrices
  // collapses the daily close series). Earnings mode is inherently a daily-
  // reaction study, so it forces daily regardless of this toggle.
  const [freq, setFreq] = React.useState<"daily" | "weekly" | "monthly">(() => {
    try {
      const s = localStorage.getItem("sigma-freq-v1");
      if (s === "daily" || s === "weekly" || s === "monthly") return s;
    } catch {}
    return "daily";
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-freq-v1", freq); } catch {}
  }, [freq]);
  // Bar-unit label for captions/tooltips (annualization uses 252/52/12 per year,
  // computed where the rows are built).
  const barUnit = freq === "monthly" ? "month" : freq === "weekly" ? "week" : "day";

  // Metric run (docs/metric-expansion-plan.md §3.6, M3): "close" = price (default). σ is σ of
  // the chosen change: log return on price and in % mode, the level change in the metric's
  // unit (bp for a yield) in level mode. Benchmarks (SPY / VNQ, index rows) stay on price.
  const [metric, setMetric] = React.useState("close");
  const [changeMode, setChangeMode] = React.useState<ChangeMode | undefined>(undefined);
  const mv = React.useMemo(() => metricView(metric, changeMode), [metric, changeMode]);
  const isMetric = !mv.isPrice;
  /** Level-change scale in CLIENT units (getMetricSeries ×100 decimals → bp scale 100); undefined = log. */
  const lvl: number | undefined = isMetric && mv.mode === "level" ? mv.spec.scale : undefined;
  const seriesMetric = isMetric ? mv.metric : SIGMA_SERIES_METRIC;
  const noMetricNote = `no ${mv.metric}`;
  /** Colour sign: a rise is green unless the metric's rise is the unfavourable side (a multiple richening). */
  const tn = React.useCallback((v: number | null | undefined) => (v == null || mv.upGreen ? v : -v), [mv.upGreen]);
  /** A move as shown: a % on price / % mode, the change unit in level mode. */
  const fmtMove = React.useCallback((v: number | null | undefined) => (lvl != null ? fmtChange(v, mv.unit, 2) : formatPct(v)), [lvl, mv.unit]);
  /** Annualised vol: "23.4%" on price / % mode, "85bp" (annualised bp vol) in level mode. */
  const fmtVol = React.useCallback((v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—"
    : lvl != null ? `${v.toFixed(mv.unit === "bp" ? 0 : 2)}${mv.unit}` : `${(v * 100).toFixed(1)}%`), [lvl, mv.unit]);
  const fmtVolBar = React.useCallback((v: number) => (lvl != null ? `${v.toFixed(mv.unit === "bp" ? 1 : 3)}${mv.unit}` : `${(v * 100).toFixed(2)}%`), [lvl, mv.unit]);
  const upWord = isMetric ? mv.words.up.toLowerCase() : "up";
  const downWord = isMetric ? mv.words.down.toLowerCase() : "down";

  // Period window (trading days) — persisted
  const [periodWindow, setPeriodWindow] = React.useState<number>(() => {
    try {
      const s = localStorage.getItem("sigma-period-window-v1");
      const p = s == null ? NaN : parseInt(s, 10);
      if (Number.isFinite(p) && p >= 1) return p;
    } catch {}
    return DEFAULT_PERIOD_WINDOW;
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-period-window-v1", String(periodWindow)); } catch {}
  }, [periodWindow]);

  // On-page classification + geo filters (subset without touching global universe)
  const [classFilters, setClassFilters] = React.useState<ClassFilters>(() => {
    try {
      const s = localStorage.getItem("sigma-class-filters-v1");
      if (s) return deserializeClassFilters(JSON.parse(s));
    } catch {}
    return emptyClassFilters();
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-class-filters-v1", JSON.stringify(serializeClassFilters(classFilters))); } catch {}
  }, [classFilters]);
  const [manualTickers, setManualTickers] = React.useState<Set<string>>(new Set());
  const geo = useGeoFilter(tickerList as any[], "sigma-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:sigma-move");
  // A template's exact saved list replaces the live definition (lib/universePin).
  const universePin = useUniversePin();
  // Global group: workbook members keep their rows; the rest ride the custom-ticker
  // path, loaded in bulk.
  const group = useGroupScope(tickerList as any[], "sigma");
  const { hydrate: hydrateGroup } = group;
  const groupGlobal = group.source === "global";
  const livePriceOnly = React.useMemo(() => {
    if (!groupGlobal) {
      return basketOutsiders(basketScope.members, tickerList as any[]).map((t) => ({ sym: t, name: t, sector: "", subindustry: "" }));
    }
    const out: { sym: string; name: string; sector: string; subindustry: string }[] = [];
    for (const m of group.members) {
      if (m.inWorkbook) continue;
      const sym = basketSymbolOf(m);
      if (sym) out.push({ sym: sym.toUpperCase(), name: m.name ?? sym, sector: m.sector ?? "", subindustry: m.subindustry ?? "" });
    }
    return out;
  }, [groupGlobal, group.members, basketScope.members, tickerList]);
  // Exact saved list: every pinned name outside the workbook loads on the bulk
  // path (global-group listings resolved from the group's whole pool).
  const groupPriceOnly = React.useMemo(() => {
    const pinned = universePin.set;
    if (!pinned) return livePriceOnly;
    if (!(tickerList as any[]).length) return [];
    const wb = new Set((tickerList as any[]).map((t) => String(t.ticker).toUpperCase()));
    const seen = new Set<string>();
    const out: { sym: string; name: string; sector: string; subindustry: string }[] = [];
    if (groupGlobal) {
      for (const m of group.pool) {
        if (m.inWorkbook) continue;
        const sym = basketSymbolOf(m)?.toUpperCase();
        if (!sym || !pinned.has(sym) || wb.has(sym) || seen.has(sym)) continue;
        seen.add(sym);
        out.push({ sym, name: m.name ?? sym, sector: m.sector ?? "", subindustry: m.subindustry ?? "" });
      }
    }
    for (const t of pinned) if (!wb.has(t) && !seen.has(t)) out.push({ sym: t, name: t, sector: "", subindustry: "" });
    return out;
  }, [universePin.set, livePriceOnly, tickerList, groupGlobal, group.pool]);
  const [groupLoad, setGroupLoad] = React.useState<{ loaded: number; missing: string[]; loading: boolean; stopped?: boolean } | null>(null);
  const groupStop = React.useRef(false);

  // Custom tickers — any Yahoo symbol, not just workbook names. Persisted;
  // history via /api/yahoo-prices (same pipe as the index/ETF rows), quotes
  // ride the same /api/quotes/live batch. Live + Period modes only (earnings
  // mode needs workbook earnings-date events).
  const [customTickers, setCustomTickers] = React.useState<string[]>(() => {
    try {
      const s = localStorage.getItem("sigma-custom-tickers-v1");
      if (s) {
        const p = JSON.parse(s);
        if (Array.isArray(p)) return p.filter((t): t is string => typeof t === "string" && !!t);
      }
    } catch {}
    return [];
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-custom-tickers-v1", JSON.stringify(customTickers)); } catch {}
  }, [customTickers]);
  const customHistoryCache = React.useRef<Map<string, { dates: string[]; closes: number[] }>>(new Map());
  const needQuoteRefreshRef = React.useRef(false);
  const [customTickerInput, setCustomTickerInput] = React.useState("");
  const [customTickerError, setCustomTickerError] = React.useState<string | null>(null);
  // `picked`: a symbol from the Global button (the Add button passes its click event).
  const addCustomTicker = React.useCallback((picked?: unknown) => {
    const tk = (typeof picked === "string" ? picked : customTickerInput).trim().toUpperCase();
    if (!tk) return;
    setCustomTickerError(null);
    setCustomTickers((prev) => (prev.includes(tk) ? prev : [...prev, tk]));
    setCustomTickerInput("");
  }, [customTickerInput]);
  const removeCustomTicker = React.useCallback((tk: string) => {
    setCustomTickers((prev) => prev.filter((t) => t !== tk));
    customHistoryCache.current.delete(tk);
  }, []);

  // Custom pairs — "A/B" close-ratio rows. Both legs fetched via
  // /api/yahoo-prices, inner-joined on date, ratio piped through the exact same
  // σ/percentile math as any other row. Live + Period modes only (earnings mode
  // needs workbook earnings-date events, which a ratio doesn't have).
  const pairSet = usePairSet("event-lab:sigma", "sigma-custom-pairs-v1");
  const { hydrate: hydratePairSet } = pairSet;
  const customPairs = pairSet.pairs;
  const pairLegSetRef = React.useRef<ReadonlySet<string>>(new Set());
  pairLegSetRef.current = new Set(pairSet.legs);
  const splitPair = React.useCallback((key: string): string[] => splitPairKey(key, pairLegSetRef.current) ?? [], []);
  // Leg histories cached separately from customHistoryCache so removing a
  // custom ticker never evicts a pair leg (and vice versa). Promises, so pairs
  // sharing a leg share one request.
  const pairLegHistoryCache = React.useRef<Map<string, Promise<{ dates: string[]; closes: number[] }>>>(new Map());

  // Per-ticker distribution: selected ticker + its own lookback (persisted)
  const [selectedTicker, setSelectedTicker] = React.useState<string | null>(() => {
    try { return localStorage.getItem("sigma-selected-ticker-v1") || null; } catch { return null; }
  });
  React.useEffect(() => {
    try {
      if (selectedTicker) localStorage.setItem("sigma-selected-ticker-v1", selectedTicker);
      else localStorage.removeItem("sigma-selected-ticker-v1");
    } catch {}
  }, [selectedTicker]);
  const [distLookback, setDistLookback] = React.useState<number>(() => {
    try {
      const s = localStorage.getItem("sigma-dist-lookback-v1");
      const p = s == null ? NaN : parseInt(s, 10);
      if (Number.isFinite(p) && p >= 20) return p;
    } catch {}
    return DEFAULT_DIST_LOOKBACK;
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-dist-lookback-v1", String(distLookback)); } catch {}
  }, [distLookback]);
  const [showDistributions, setShowDistributions] = React.useState<boolean>(() => {
    try {
      const s = localStorage.getItem("sigma-dist-open-v1");
      return s == null ? true : s === "1";
    } catch { return true; }
  });
  React.useEffect(() => {
    try { localStorage.setItem("sigma-dist-open-v1", showDistributions ? "1" : "0"); } catch {}
  }, [showDistributions]);

  // Earnings mode state
  const [earningsRows, setEarningsRows] = React.useState<EarningsRow[]>([]);
  const [loadingEarnings, setLoadingEarnings] = React.useState(false);
  const [earningsYears, setEarningsYears] = React.useState(5);
  const [earningsSort, setEarningsSort] = React.useState<SortState>({ key: "absSigmaMove", dir: "desc" });
  const [earningsProgress, setEarningsProgress] = React.useState<ProgressState | null>(null);

  // Index state
  const indexHistoryCache = React.useRef<Map<string, { dates: string[]; closes: number[] }>>(new Map());
  // New prices under an open page: the next run loads them.
  React.useEffect(() => onDataCleared(() => {
    for (const c of [customHistoryCache, pairLegHistoryCache, indexHistoryCache, analogCacheRef]) c.current.clear();
  }), []);
  const [indexLiveRows, setIndexLiveRows] = React.useState<IndexLiveRow[]>([]);
  const [loadingIndexData, setLoadingIndexData] = React.useState(false);
  const [indexEarningsData, setIndexEarningsData] = React.useState<IndexEarningsRow[]>([]);

  // Show/hide indices — persisted
  const [showIndices, setShowIndices] = React.useState<boolean>(() => {
    try {
      const stored = localStorage.getItem("sigma-show-indices-v1");
      return stored == null ? true : stored === "1";
    } catch {
      return true;
    }
  });
  React.useEffect(() => {
    try {
      localStorage.setItem("sigma-show-indices-v1", showIndices ? "1" : "0");
    } catch {}
  }, [showIndices]);

  // Active index groups — persisted
  const [activeIndexGroups, setActiveIndexGroups] = React.useState<string[]>(() => {
    try {
      const stored = localStorage.getItem("sigma-index-groups-v1");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const filtered = (parsed as string[]).filter((g) => g in INDEX_GROUP_LABELS);
          if (filtered.length > 0) return filtered;
        }
      }
    } catch {}
    return DEFAULT_INDEX_GROUPS;
  });
  React.useEffect(() => {
    try {
      localStorage.setItem("sigma-index-groups-v1", JSON.stringify(activeIndexGroups));
    } catch {}
  }, [activeIndexGroups]);

  // Filtered index entries based on active groups
  const filteredIndexEntries = React.useMemo(
    () => INDEX_UNIVERSE.filter((e) => activeIndexGroups.includes(e.group)),
    [activeIndexGroups],
  );

  const toggleIndexGroup = React.useCallback((group: string) => {
    setActiveIndexGroups((prev) =>
      prev.includes(group) ? prev.filter((g) => g !== group) : [...prev, group],
    );
  }, []);

  // Search/filter
  const [tickerSearch, setTickerSearch] = React.useState("");
  const searchTerms = React.useMemo(
    () =>
      tickerSearch
        .toLowerCase()
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    [tickerSearch],
  );
  const matchesSearch = React.useCallback(
    (ticker: string, name?: string | null) => {
      if (searchTerms.length === 0) return true;
      const t = ticker.toLowerCase();
      const n = (name || "").toLowerCase();
      return searchTerms.some((term) => t.includes(term) || n.includes(term));
    },
    [searchTerms],
  );

  // ---------------------------------------------------------------------------
  // loadHistoricalData
  // ---------------------------------------------------------------------------
  // A new metric / change mode starts from an empty table so the loading state shows,
  // instead of the previous run's rows sitting under the new metric's headers and units.
  const rowsSeriesKey = `${seriesMetric}|${isMetric ? mv.mode : ""}`;
  React.useEffect(() => { setLiveRows([]); }, [rowsSeriesKey]);
  const historyRunRef = React.useRef(0);
  // Read at call / merge time by fetchLiveQuotes: an interval or effect can hold an old
  // closure (isMetric = false) after the user switched to a metric.
  const isMetricRef = React.useRef(isMetric);
  isMetricRef.current = isMetric;
  const loadHistoricalData = React.useCallback(async () => {
    // Only the LATEST run may write results: switching metric / settings starts a new run while
    // an older one (e.g. a restored metric) can still be in flight and would otherwise land last.
    const run = ++historyRunRef.current;
    const stale = () => run !== historyRunRef.current;
    setLoadingHistory(true);
    setGlobalError(null);
    try {
      // Fetch only what the CURRENT settings need: the vol lookback, the active
      // period window, and the per-ticker distribution lookback. Picking a longer
      // dist lookback (e.g. 5y) re-runs this and fetches more; the default
      // settings stay light (~520 bars instead of a flat 1300).
      // Under weekly/monthly bars the settings are in BARS of that frequency,
      // but minBars gates the RAW DAILY series before downsampling — scale by
      // ~5 (weekly) / ~21 (monthly), capped at ~10y so long-history names
      // aren't filtered out when the workbook can't possibly satisfy it
      // (the math degrades gracefully on shorter distributions).
      const window = Math.max(horizonN, isPeriodMode ? Math.max(1, Math.floor(periodWindow)) : 1);
      // Earnings mode is a daily-reaction study — force daily bars there.
      const effFreq = isEarningsMode ? "daily" : freq;
      const effAnnFactor = Math.sqrt(effFreq === "monthly" ? 12 : effFreq === "weekly" ? 52 : 252);
      const dailyFactor = effFreq === "monthly" ? 21 : effFreq === "weekly" ? 5 : 1;
      // Is the history's last bar the still-forming week / month (today falls in it)? Then a live
      // N-bar move starts N + 1 bars back: the forming bar is today's period, not a closed one.
      const todayIso = new Date().toLocaleDateString("en-CA");
      const formingOf = (lastDate?: string): boolean | undefined =>
        effFreq === "daily" || !lastDate ? undefined : barKey(String(lastDate).slice(0, 10), effFreq) === barKey(todayIso, effFreq);
      const neededBars = Math.max(lookbackDays + window + 5, distLookback + window + 5, effFreq === "daily" ? 504 : 60);
      const minBars = Math.min(neededBars * dailyFactor, 2520);
      // A metric keeps short / sparse series (the density gate below says why σ is "—").
      const [batchData, axis] = await Promise.all([fetchMetricSeriesBatch(seriesMetric, isMetric ? 0 : minBars), getDates()]);
      const tickerSet = new Set(tickerList.map((t: any) => t.ticker));
      const rows: LiveRow[] = [];
      for (const item of batchData) {
        if (!tickerSet.has(item.ticker)) continue;
        if (isMetric) {
          const vals = (item.values || []).map((v: number | null) => (v == null ? NaN : v));
          if (vals.filter((v) => Number.isFinite(v)).length < 2) {
            rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", noMetricNote, `${item.ticker} has no ${mv.metric} series.`));
            continue;
          }
          // The "latest" move of a series that stopped is an old one: no reading (shared freshness rule).
          const end = staleSince((item.dates || []).map((time, i) => ({ time, value: vals[i] })), mv.metric, axis);
          if (end) {
            rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", `data ends ${end}`, `${item.ticker}'s ${mv.metric} stops at ${end}.`));
            continue;
          }
          // σ needs real moves: quarterly-or-sparser series and < 60 non-zero changes in the
          // lookback (counted on the stored points it spans) give "—" with the reason.
          const gate = sigmaGateFor(item.dates || [], vals, lookbackDays * dailyFactor);
          if (gate.verdict === "block") {
            rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", gateTag(gate), gate.reason));
            continue;
          }
        }
        // Full daily history for the past-moves analogs (the row keeps only a slice).
        analogHistoryRef.current.set(item.ticker, {
          dates: item.dates || [],
          closes: (item.values || []).map((v: number | null) => (v == null ? NaN : v)),
        });
        let closes: number[] = (item.values || []).map((v: number | null) => v ?? NaN);
        if (effFreq !== "daily") {
          // Collapse to one close per week/month (last bar of each bucket). The period still forming is kept: the
          // live move is the period so far (formingTail); σ and the percentile history read the closed ones.
          closes = weeklyDownsamplePrices(closes, item.dates || [], effFreq, null).prices;
        }
        const tail = formingOf((item.dates || [])[(item.dates || []).length - 1]);
        const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
          closes,
          closes.length - (tail ? 2 : 1),
          lookbackDays,
          horizonN,
          lvl,
        );
        const built: LiveRow = {
          ticker: item.ticker,
          name: item.name,
          sector: item.sector || "",
          subindustry: item.subindustry || "",
          closes,
          formingTail: tail,
          last: null,
          previousClose: null,
          quoteTime: null,
          marketState: null,
          dollarChange: null,
          pctChange: null,
          logReturnToday: null,
          logReturnN: null,
          pctChangeN: null,
          sigmaDaily,
          sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
          sigmaEwmaDaily,
          sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
          hvWindow,
          sigmaMove: null,
          sigmaMoveEwma: null,
          percentile: null,
          percentileN: 0,
        };
        // A metric has no live quote: Live measures the latest stored value vs `horizonN` bars back.
        rows.push(isMetric ? periodFields(built, Math.max(1, horizonN), lookbackDays, lvl) : built);
      }
      // Custom (non-workbook) tickers: Yahoo daily closes, same math.
      const have = new Set(rows.map((r) => r.ticker));
      const failed: string[] = [];
      // Yahoo-only names (custom tickers, pair ratios, group / basket names outside the
      // workbook) have price only: on a metric run they show "no {metric}", never price.
      if (isMetric) {
        const seen = new Set(have);
        const add = (t: string, name: string, sector: string, sub: string) => {
          if (!t || seen.has(t)) return;
          seen.add(t);
          rows.push(blankRow(t, name, sector, sub, noMetricNote, `${t} is outside the workbook (price only), so it has no ${mv.metric}.`));
        };
        for (const t of customTickers) add(t.toUpperCase(), t.toUpperCase(), "Custom", "");
        for (const p of customPairs) add(p, "Pair ratio", "Pair", "");
        for (const g of groupPriceOnly) add(g.sym, g.name, g.sector, g.subindustry);
        if (!stale()) setGroupLoad(null);
        rows.sort((a, b) => a.ticker.localeCompare(b.ticker));
        needQuoteRefreshRef.current = false;
        if (stale()) return; setLiveRows(rows);
        return;
      }
      await Promise.all(
        customTickers
          .map((t) => t.toUpperCase())
          .filter((t, i, a) => t && !have.has(t) && a.indexOf(t) === i)
          .map(async (tk) => {
            try {
              let hist = customHistoryCache.current.get(tk);
              if (!hist) {
                hist = await fetchYahooPrices(tk);
                customHistoryCache.current.set(tk, hist);
              }
              analogHistoryRef.current.set(tk, { dates: hist.dates || [], closes: hist.closes || [] });
              let closes = (hist.closes || []).slice(-minBars);
              const dates = (hist.dates || []).slice(-minBars);
              if (closes.length < 2) { failed.push(tk); return; }
              if (effFreq !== "daily") {
                closes = weeklyDownsamplePrices(closes, dates, effFreq, null).prices;
              }
              const tail = formingOf(dates[dates.length - 1]);
              const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
                closes,
                closes.length - (tail ? 2 : 1),
                lookbackDays,
                horizonN,
              );
              rows.push({
                ticker: tk,
                name: tk,
                sector: "Custom",
                subindustry: "",
                closes,
                formingTail: tail,
                last: null,
                previousClose: null,
                quoteTime: null,
                marketState: null,
                dollarChange: null,
                pctChange: null,
                logReturnToday: null,
                logReturnN: null,
                pctChangeN: null,
                sigmaDaily,
                sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
                sigmaEwmaDaily,
                sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
                hvWindow,
                sigmaMove: null,
                sigmaMoveEwma: null,
                percentile: null,
                percentileN: 0,
              });
            } catch {
              failed.push(tk);
            }
          }),
      );
      // Custom pairs: fetch both Yahoo legs, inner-join on date, and feed the
      // A/B close ratio through the exact same math as any other row.
      await Promise.all(
        customPairs
          .filter((p, i, a) => p && !have.has(p) && a.indexOf(p) === i)
          .map(async (pair) => {
            const [legA, legB] = splitPair(pair);
            if (!legA || !legB) { failed.push(pair); return; }
            try {
              const [histA, histB] = await Promise.all(
                [legA, legB].map(async (leg) => {
                  let h = pairLegHistoryCache.current.get(leg);
                  if (!h) {
                    h = fetchYahooPrices(leg);
                    pairLegHistoryCache.current.set(leg, h);
                    h.catch(() => pairLegHistoryCache.current.delete(leg)); // a failed fetch must not stick
                  }
                  return h;
                }),
              );
              const closeByDateB = new Map<string, number>();
              (histB.dates || []).forEach((d, i) => {
                const c = histB.closes?.[i];
                if (c != null && Number.isFinite(c) && c !== 0) closeByDateB.set(d, c);
              });
              const joinedDates: string[] = [];
              const ratio: number[] = [];
              (histA.dates || []).forEach((d, i) => {
                const ca = histA.closes?.[i];
                const cb = closeByDateB.get(d);
                if (ca != null && Number.isFinite(ca) && cb != null) {
                  joinedDates.push(d);
                  ratio.push(ca / cb);
                }
              });
              analogHistoryRef.current.set(pair, { dates: joinedDates.slice(), closes: ratio.slice() });
              let closes = ratio.slice(-minBars);
              const dates = joinedDates.slice(-minBars);
              if (closes.length < 2) { failed.push(pair); return; }
              if (effFreq !== "daily") {
                closes = weeklyDownsamplePrices(closes, dates, effFreq, null).prices;
              }
              const tail = formingOf(dates[dates.length - 1]);
              const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
                closes,
                closes.length - (tail ? 2 : 1),
                lookbackDays,
                horizonN,
              );
              rows.push({
                ticker: pair,
                name: "Pair ratio",
                sector: "Pair",
                subindustry: "",
                closes,
                formingTail: tail,
                last: null,
                previousClose: null,
                quoteTime: null,
                marketState: null,
                dollarChange: null,
                pctChange: null,
                logReturnToday: null,
                logReturnN: null,
                pctChangeN: null,
                sigmaDaily,
                sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
                sigmaEwmaDaily,
                sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
                hvWindow,
                sigmaMove: null,
                sigmaMoveEwma: null,
                percentile: null,
                percentileN: 0,
              });
            } catch {
              failed.push(pair);
            }
          }),
      );
      if (failed.length && !stale()) setCustomTickerError(`No price history for: ${failed.join(", ")}`);
      // Group names outside the workbook: same math, adjusted closes, bulk load.
      if (groupPriceOnly.length) {
        const have2 = new Set(rows.map((r) => r.ticker));
        const todo = groupPriceOnly.filter((g) => !have2.has(g.sym));
        const bySym = new Map(todo.map((g) => [g.sym, g]));
        let loaded = 0;
        groupStop.current = false;
        if (!stale()) setGroupLoad({ loaded: 0, missing: [], loading: true });
        const report = await loadBars(todo.map((g) => g.sym), {
          since: sinceForWindow(Math.max(minBars, 2520)),
          fields: ["closes", "adjCloses"],
          isCancelled: () => groupStop.current,
          onChunk: async (chunk, done) => {
            let k = 0;
            for (const [sym, b] of Object.entries(chunk)) {
              const g = bySym.get(sym);
              const all = b.adjCloses ?? b.closes ?? [];
              if (!g || all.length < 2) continue;
              analogHistoryRef.current.set(sym, { dates: b.dates, closes: all });
              let closes = all.slice(-minBars);
              const barDates = b.dates.slice(-minBars);
              if (effFreq !== "daily") closes = weeklyDownsamplePrices(closes, barDates, effFreq, null).prices;
              // As the workbook rows: the live move is the period so far, σ reads the closed periods.
              const tail = formingOf(barDates[barDates.length - 1]);
              const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(closes, closes.length - (tail ? 2 : 1), lookbackDays, horizonN);
              rows.push({
                ticker: sym, name: g.name, sector: g.sector, subindustry: g.subindustry, closes, formingTail: tail,
                last: null, previousClose: null, quoteTime: null, marketState: null,
                dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null,
                sigmaDaily, sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
                sigmaEwmaDaily, sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
                hvWindow, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0,
              });
              loaded++;
              if (++k % 25 === 0) await yieldMain();
            }
            if (!stale()) setGroupLoad({ loaded, missing: [], loading: done < todo.length });
          },
        });
        if (!stale()) setGroupLoad({ loaded, missing: report.missing, loading: false, stopped: groupStop.current });
      } else {
        if (!stale()) setGroupLoad(null);
      }
      rows.sort((a, b) => a.ticker.localeCompare(b.ticker));
      needQuoteRefreshRef.current = true;
      if (stale()) return; setLiveRows(rows);
    } catch (err: any) {
      if (!stale()) setGlobalError(err?.message || "Failed to load historical data");
    } finally {
      if (!stale()) setLoadingHistory(false);
    }
  }, [tickerList, customTickers, customPairs, lookbackDays, horizonN, distLookback, isPeriodMode, isEarningsMode, periodWindow, freq, groupPriceOnly, isMetric, seriesMetric, lvl, noMetricNote, mv.metric]);

  React.useEffect(() => {
    loadHistoricalData();
  }, [loadHistoricalData]);

  // ---------------------------------------------------------------------------
  // fetchLiveQuotes
  // ---------------------------------------------------------------------------
  const fetchLiveQuotes = React.useCallback(async () => {
    // A metric run has no live quotes (rows carry the latest stored move).
    if (!liveRows.length || isMetric || isMetricRef.current) return;
    // Quotes belong to the rows of THIS history run: if the user switches metric (or any
    // setting) while they are in flight, a newer run owns the rows and the price quotes must
    // not be merged into them (they turned a Dividend Yield table into prices on prod).
    const quoteRun = historyRunRef.current;
    setFetchingQuotes(true);
    setGlobalError(null);
    try {
      // Pair rows ("A/B") can't be quoted directly — request the two legs and
      // synthesize the pair quote (last = lastA/lastB, prev = prevA/prevB).
      const pairRowTickers = liveRows.map((r) => r.ticker).filter((t) => t.includes("/"));
      const symbolSet = new Set<string>();
      for (const r of liveRows) {
        if (r.ticker.includes("/")) {
          for (const leg of splitPair(r.ticker)) if (leg) symbolSet.add(leg);
        } else {
          symbolSet.add(r.ticker);
        }
      }
      const symbols = Array.from(symbolSet);
      const resp = await apiRequest("POST", "/api/quotes/live", { symbols });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const quoteMap = new Map<string, any>();
      for (const q of data.quotes) quoteMap.set(q.symbol, q);
      // Inject synthetic pair quotes; if either leg lacks a usable quote the
      // pair row simply stays history-only (same as custom tickers w/o quotes).
      for (const pair of pairRowTickers) {
        const [legA, legB] = splitPair(pair);
        const qa = quoteMap.get(legA);
        const qb = quoteMap.get(legB);
        if (!qa || !qb) continue;
        const last =
          qa.last != null && qb.last != null && qb.last !== 0 ? qa.last / qb.last : null;
        const previousClose =
          qa.previousClose != null && qb.previousClose != null && qb.previousClose !== 0
            ? qa.previousClose / qb.previousClose
            : null;
        if (last == null && previousClose == null) continue;
        quoteMap.set(pair, {
          symbol: pair,
          last,
          previousClose,
          regularMarketTime: qa.regularMarketTime ?? qb.regularMarketTime ?? null,
          marketState: qa.marketState ?? qb.marketState ?? null,
          error: qa.error || qb.error || undefined,
        });
      }
      const firstWithState = data.quotes.find((q: any) => q.marketState);
      if (firstWithState?.marketState) setMarketState(firstWithState.marketState);
      const sqrtN = Math.sqrt(Math.max(1, horizonN));
      if (quoteRun !== historyRunRef.current || isMetricRef.current) return;
      setLiveRows((prev) => quoteRun !== historyRunRef.current || isMetricRef.current ? prev :
        prev.map((row) => {
          const quote = quoteMap.get(row.ticker);
          if (!quote) return row;
          const last = quote.last as number | null;
          const prevClose = quote.previousClose as number | null;
          const dollarChange = last != null && prevClose != null ? last - prevClose : null;
          const pctChange = last != null && prevClose != null && prevClose !== 0 ? (last - prevClose) / prevClose : null;
          const logReturnToday =
            last != null && prevClose != null && last > 0 && prevClose > 0
              ? Math.log(last / prevClose)
              : null;
          let logReturnN: number | null = null;
          // Weekly / monthly: the live move is week- / month-to-date over N bars, measured from the
          // close N bars before the forming one (it used to be today's 1-day move against weekly σ,
          // and N ≥ 2 counted the forming bar as a closed one).
          const back = row.formingTail === undefined ? horizonN : row.formingTail ? horizonN + 1 : horizonN;
          if (horizonN <= 1 && row.formingTail === undefined) {
            logReturnN = logReturnToday;
          } else if (last != null && last > 0 && row.closes.length >= back) {
            const prevNClose = row.closes[row.closes.length - back];
            if (prevNClose != null && Number.isFinite(prevNClose) && prevNClose > 0) {
              logReturnN = Math.log(last / prevNClose);
            }
          }
          const pctChangeN = logReturnN != null ? Math.exp(logReturnN) - 1 : null;
          const sigmaMove =
            logReturnN != null && row.sigmaDaily != null && row.sigmaDaily > 0
              ? logReturnN / (row.sigmaDaily * sqrtN)
              : null;
          const sigmaMoveEwma =
            logReturnN != null && row.sigmaEwmaDaily != null && row.sigmaEwmaDaily > 0
              ? logReturnN / (row.sigmaEwmaDaily * sqrtN)
              : null;
          let percentile: number | null = null;
          let percentileN = 0;
          if (logReturnN != null && row.closes.length > 1) {
            const { nDayReturnDistribution } = computeVolAndDistribution(
              row.closes,
              // History of CLOSED bars only: the forming week / month is today's, not a past sample.
              row.closes.length - (row.formingTail ? 2 : 1),
              lookbackDays,
              horizonN,
            );
            if (nDayReturnDistribution.length > 0) {
              percentile = empiricalPercentile(nDayReturnDistribution, logReturnN);
              percentileN = nDayReturnDistribution.length;
            }
          }
          return {
            ...row,
            last,
            previousClose: prevClose,
            quoteTime: quote.regularMarketTime,
            marketState: quote.marketState,
            quoteError: quote.error,
            dollarChange,
            pctChange,
            logReturnToday,
            logReturnN,
            pctChangeN,
            sigmaMove,
            sigmaMoveEwma,
            percentile,
            percentileN,
          };
        }),
      );
      setFetchedAt(data.fetchedAt);
      setLastQuoteFetchedAt(Date.now());
    } catch (err: any) {
      setGlobalError(err?.message || "Failed to fetch live quotes");
    } finally {
      setFetchingQuotes(false);
    }
  }, [liveRows, lookbackDays, horizonN, isMetric]);

  // Auto-fetch quotes once history is loaded (live mode only)
  React.useEffect(() => {
    if (mode === "live" && !isMetric && liveRows.length > 0 && !fetchedAt && !fetchingQuotes) {
      fetchLiveQuotes();
    }
  }, [liveRows.length, mode, isMetric]);

  // History rebuilds (added custom ticker, changed lookback/frequency) reset
  // every row's quote fields to null — re-pull quotes so the table doesn't sit
  // on dashes until a manual refresh. The ref gates it to one fetch per rebuild.
  React.useEffect(() => {
    if (mode !== "live" || isMetric || !needQuoteRefreshRef.current) return;
    if (!liveRows.length || fetchingQuotes || !fetchedAt) return;
    needQuoteRefreshRef.current = false;
    fetchLiveQuotes();
  }, [liveRows, mode, fetchingQuotes, fetchedAt, fetchLiveQuotes, isMetric]);

  // ---------------------------------------------------------------------------
  // loadIndexData (live mode)
  // ---------------------------------------------------------------------------
  const loadIndexData = React.useCallback(async () => {
    setLoadingIndexData(true);
    try {
      const symbols = filteredIndexEntries.map((e) => e.ticker);
      await Promise.all(
        symbols.map(async (ticker) => {
          if (!indexHistoryCache.current.has(ticker)) {
            try {
              const data = await fetchYahooPrices(ticker);
              indexHistoryCache.current.set(ticker, data);
            } catch (err: any) {
              console.warn("[Sigma] failed to load history for index", ticker, err?.message ?? err);
            }
          }
        }),
      );
      let liveQuoteMap = new Map<string, any>();
      try {
        const resp = await apiRequest("POST", "/api/quotes/live", { symbols });
        if (resp.ok) {
          const data = await resp.json();
          for (const q of data.quotes) liveQuoteMap.set(q.symbol, q);
        }
      } catch {}
      const sqrtN = Math.sqrt(Math.max(1, horizonN));
      // The index panel runs on the page's bars too (it used daily closes with a weekly /
      // monthly-sized lookback and horizon, annualised by √252).
      const idxFreq = isEarningsMode ? "daily" : freq;
      const idxAnn = Math.sqrt(idxFreq === "monthly" ? 12 : idxFreq === "weekly" ? 52 : 252);
      const todayIso = new Date().toLocaleDateString("en-CA");
      const rows: IndexLiveRow[] = filteredIndexEntries.map((entry) => {
        const history = indexHistoryCache.current.get(entry.ticker);
        const quote = liveQuoteMap.get(entry.ticker);
        const rawCloses: number[] = history?.closes ?? [];
        const rawDates: string[] = history?.dates ?? [];
        const coarse = idxFreq !== "daily" && rawDates.length === rawCloses.length && rawCloses.length > 0;
        const closes = coarse ? weeklyDownsamplePrices(rawCloses, rawDates, idxFreq, null).prices : rawCloses;
        const forming = coarse ? barKey(String(rawDates[rawDates.length - 1]).slice(0, 10), idxFreq as "weekly" | "monthly") === barKey(todayIso, idxFreq as "weekly" | "monthly") : false;
        const { sigmaDaily, sigmaEwmaDaily, hvWindow, nDayReturnDistribution } = computeVolAndDistribution(
          closes,
          closes.length - (forming ? 2 : 1),
          lookbackDays,
          horizonN,
        );
        const last = quote?.last ?? null;
        const prevClose = quote?.previousClose ?? null;
        const dollarChange = last != null && prevClose != null ? last - prevClose : null;
        const pctChange = last != null && prevClose != null && prevClose !== 0 ? (last - prevClose) / prevClose : null;
        const logReturn =
          last != null && prevClose != null && last > 0 && prevClose > 0 ? Math.log(last / prevClose) : null;
        let logReturnN: number | null = null;
        const back = forming ? horizonN + 1 : horizonN;
        if (horizonN <= 1 && !coarse) {
          logReturnN = logReturn;
        } else if (last != null && last > 0 && closes.length >= back) {
          const prevNClose = closes[closes.length - back];
          if (prevNClose != null && Number.isFinite(prevNClose) && prevNClose > 0) {
            logReturnN = Math.log(last / prevNClose);
          }
        }
        const sigmaMove =
          logReturnN != null && sigmaDaily != null && sigmaDaily > 0
            ? logReturnN / (sigmaDaily * sqrtN)
            : null;
        const sigmaMoveEwma =
          logReturnN != null && sigmaEwmaDaily != null && sigmaEwmaDaily > 0
            ? logReturnN / (sigmaEwmaDaily * sqrtN)
            : null;
        const percentile = logReturnN != null && nDayReturnDistribution.length > 0
          ? empiricalPercentile(nDayReturnDistribution, logReturnN)
          : null;
        const percentileN = nDayReturnDistribution.length;
        return {
          ticker: entry.ticker,
          label: entry.label,
          name: entry.name,
          group: entry.group,
          last,
          previousClose: prevClose,
          dollarChange,
          pctChange,
          sigmaDaily,
          sigmaAnnualized: sigmaDaily != null ? sigmaDaily * idxAnn : null,
          sigmaMove,
          sigmaEwmaDaily,
          sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * idxAnn : null,
          sigmaMoveEwma,
          percentile,
          percentileN,
          hvWindow,
          error: quote?.error,
        };
      });
      setIndexLiveRows(rows);
    } finally {
      setLoadingIndexData(false);
    }
  }, [filteredIndexEntries, lookbackDays, horizonN, freq, isEarningsMode]);

  React.useEffect(() => {
    if (!isEarningsMode) loadIndexData();
  }, [isEarningsMode, loadIndexData, fetchedAt]);

  // ---------------------------------------------------------------------------
  // computeEarningsMode
  // ---------------------------------------------------------------------------
  const computeEarningsMode = React.useCallback(async () => {
    setLoadingEarnings(true);
    setGlobalError(null);
    setEarningsProgress({ done: 0, total: tickerList.length });
    try {
      const cutoffDate = `${new Date().getFullYear() - earningsYears}-01-01`;
      // Metric run: one batch load in client units (getMetricSeries: decimal-percent ×100).
      const metricAll = isMetric ? await getMetricSeriesForTickers(tickerList.map((t: any) => t.ticker), [seriesMetric]) : null;
      const allRows: EarningsRow[] = [];
      const batchSize = 8;
      for (let i = 0; i < tickerList.length; i += batchSize) {
        const batch = tickerList.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (t: any) => {
            try {
              const [closeSeries, earningsDates] = await Promise.all([
                metricAll ? Promise.resolve(metricAll[t.ticker]?.[seriesMetric] ?? []) : fetchMetricSeries(t.ticker, SIGMA_SERIES_METRIC),
                // The checked print list the Charts markers draw (never the raw workbook list).
                companyEventDates(t.ticker, "earnings"),
              ]);
              const filteredDates = earningsDates
                .filter((d: any) => typeof d === "string" && d.length === 10)
                .filter((d: string) => earningsYears >= 999 || d >= cutoffDate)
                .sort() as string[];
              const minBars = Math.max(lookbackDays + horizonN + 5, 90);
              if (closeSeries.length < minBars || filteredDates.length === 0) return [];
              const dates = closeSeries.map((p: any) => p.time);
              const closes = closeSeries.map((p: any) => p.value);
              const dateIndexMap = new Map<string, number>();
              dates.forEach((d: string, idx: number) => dateIndexMap.set(d, idx));
              const sqrtN = Math.sqrt(Math.max(1, horizonN));
              const rows: EarningsRow[] = [];
              for (const earningsDate of filteredDates) {
                let reactionIdx = dateIndexMap.get(earningsDate);
                if (reactionIdx == null) {
                  for (let j = 0; j < dates.length; j++) {
                    if (dates[j] >= earningsDate) {
                      reactionIdx = j;
                      break;
                    }
                  }
                }
                if (reactionIdx == null || reactionIdx < 1) continue;
                const closeIdx = reactionIdx + horizonN - 1;
                if (closeIdx >= dates.length) continue;
                const priorIdx = reactionIdx - 1;
                const closeOnDate = closes[closeIdx];
                const priorClose = closes[priorIdx];
                let dollarChange: number, pctChange: number, logReturn: number;
                if (lvl == null) {
                  if (closeOnDate == null || priorClose == null || priorClose <= 0 || closeOnDate <= 0) continue;
                  dollarChange = closeOnDate - priorClose;
                  pctChange = dollarChange / priorClose;
                  logReturn = Math.log(closeOnDate / priorClose);
                } else {
                  // Level mode: how far the metric moved on the print, in its unit.
                  if (closeOnDate == null || priorClose == null || !Number.isFinite(closeOnDate) || !Number.isFinite(priorClose)) continue;
                  dollarChange = closeOnDate - priorClose;
                  logReturn = dollarChange * lvl;
                  pctChange = logReturn;
                }
                // Metric run: the σ window before the print must hold real moves.
                const gate = isMetric ? sigmaGateFor(dates, closes, lookbackDays, priorIdx) : null;
                const blocked = gate?.verdict === "block";
                const { sigmaDaily, sigmaEwmaDaily, hvWindow, nDayReturnDistribution } = blocked
                  ? { sigmaDaily: null, sigmaEwmaDaily: null, hvWindow: 0, nDayReturnDistribution: [] as number[] }
                  : computeVolAndDistribution(
                  closes,
                  priorIdx,
                  lookbackDays,
                  horizonN,
                  lvl,
                );
                const sigmaMove = sigmaDaily != null && sigmaDaily > 0 ? logReturn / (sigmaDaily * sqrtN) : null;
                const sigmaMoveEwma =
                  sigmaEwmaDaily != null && sigmaEwmaDaily > 0 ? logReturn / (sigmaEwmaDaily * sqrtN) : null;
                const percentile =
                  nDayReturnDistribution.length > 0 ? empiricalPercentile(nDayReturnDistribution, logReturn) : null;
                rows.push({
                  ticker: t.ticker,
                  name: t.name,
                  earningsDate,
                  reactionDate: dates[closeIdx],
                  priorDate: dates[priorIdx],
                  closeOnDate,
                  priorClose,
                  dollarChange,
                  pctChange,
                  logReturn,
                  sigmaDaily,
                  sigmaAnnualized: sigmaDaily != null ? sigmaDaily * Math.sqrt(252) : null,
                  sigmaEwmaDaily,
                  sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * Math.sqrt(252) : null,
                  hvWindow,
                  sigmaMove,
                  sigmaMoveEwma,
                  percentile,
                  percentileN: nDayReturnDistribution.length,
                  ...(blocked && gate ? { note: gateTag(gate), noteTitle: gate.reason } : {}),
                });
              }
              return rows;
            } catch {
              return [];
            }
          }),
        );
        for (const result of batchResults) allRows.push(...result);
        setEarningsProgress({ done: Math.min(i + batchSize, tickerList.length), total: tickerList.length });
      }
      setEarningsRows(allRows);

      // Build index earnings data
      const reactionDates = Array.from(new Set(allRows.map((r) => r.reactionDate))).sort();
      const indexEarnings: IndexEarningsRow[] = [];
      const sqrtN = Math.sqrt(Math.max(1, horizonN));
      for (const entry of filteredIndexEntries) {
        let history = indexHistoryCache.current.get(entry.ticker);
        if (!history) {
          try {
            history = await fetchYahooPrices(entry.ticker);
            indexHistoryCache.current.set(entry.ticker, history);
          } catch (err: any) {
            indexEarnings.push({
              ticker: entry.ticker,
              label: entry.label,
              name: entry.name,
              group: entry.group,
              avgSigma: null,
              avgAbsSigma: null,
              pctAbsGte1: null,
              byDate: new Map(),
              error: err?.message ?? String(err),
            });
            continue;
          }
        }
        const closes = history.closes;
        const dates = history.dates;
        const dateIndexMap = new Map<string, number>();
        dates.forEach((d, idx) => dateIndexMap.set(d, idx));
        const byDate = new Map<string, number>();
        const sigmaMoves: number[] = [];
        for (const reactionDate of reactionDates) {
          let idx = dateIndexMap.get(reactionDate);
          if (idx == null) {
            for (let j = 0; j < dates.length; j++) {
              if (dates[j] >= reactionDate) {
                idx = j;
                break;
              }
            }
          }
          if (idx == null || idx < 1) continue;
          const windowEnd = idx;
          const windowStart = Math.max(1, horizonN);
          const startIdx = idx - windowStart;
          if (startIdx < 1) continue;
          const closeEnd = closes[idx];
          const closeStart = closes[startIdx];
          if (!Number.isFinite(closeEnd) || !Number.isFinite(closeStart) || closeEnd <= 0 || closeStart <= 0) continue;
          const logReturn = Math.log(closeEnd / closeStart);
          const { sigmaDaily } = computeVolAndDistribution(closes, startIdx, lookbackDays, horizonN);
          if (sigmaDaily == null || sigmaDaily <= 0) continue;
          const sigmaMove = logReturn / (sigmaDaily * sqrtN);
          byDate.set(reactionDate, sigmaMove);
          sigmaMoves.push(sigmaMove);
        }
        const n = sigmaMoves.length;
        const avgSigma = n > 0 ? sigmaMoves.reduce((a, v) => a + v, 0) / n : null;
        const avgAbsSigma = n > 0 ? sigmaMoves.reduce((a, v) => a + Math.abs(v), 0) / n : null;
        const pctAbsGte1 = n > 0 ? sigmaMoves.filter((v) => Math.abs(v) >= 1).length / n : null;
        indexEarnings.push({
          ticker: entry.ticker,
          label: entry.label,
          name: entry.name,
          group: entry.group,
          avgSigma,
          avgAbsSigma,
          pctAbsGte1,
          byDate,
        });
      }
      setIndexEarningsData(indexEarnings);
    } catch (err: any) {
      setGlobalError(err?.message || "Failed to compute earnings-day sigma moves");
    } finally {
      setLoadingEarnings(false);
      setEarningsProgress(null);
    }
  }, [tickerList, earningsYears, filteredIndexEntries, lookbackDays, horizonN, isMetric, seriesMetric, lvl]);

  React.useEffect(() => {
    if (isEarningsMode) computeEarningsMode();
  }, [isEarningsMode, earningsYears, tickerList, activeIndexGroups, mv.metric, mv.mode]);

  // ---------------------------------------------------------------------------
  // Sorted / filtered data
  // ---------------------------------------------------------------------------

  const sortedEarningsRows = React.useMemo(() => {
    const rows = earningsRows.slice();
    const dir = earningsSort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      let va: any = null;
      let vb: any = null;
      const k = earningsSort.key;
      if (k === "earningsDate") { va = a.earningsDate; vb = b.earningsDate; }
      else if (k === "ticker") { va = a.ticker; vb = b.ticker; }
      else if (k === "closeOnDate") { va = a.closeOnDate; vb = b.closeOnDate; }
      else if (k === "dollarChange") { va = a.dollarChange; vb = b.dollarChange; }
      else if (k === "pctChange") { va = a.pctChange; vb = b.pctChange; }
      else if (k === "sigmaAnnualized") { va = a.sigmaAnnualized; vb = b.sigmaAnnualized; }
      else if (k === "sigmaEwmaAnnualized") { va = a.sigmaEwmaAnnualized; vb = b.sigmaEwmaAnnualized; }
      else if (k === "sigmaMove") { va = a.sigmaMove; vb = b.sigmaMove; }
      else if (k === "sigmaMoveEwma") { va = a.sigmaMoveEwma; vb = b.sigmaMoveEwma; }
      else if (k === "percentile") { va = a.percentile; vb = b.percentile; }
      else if (k === "absSigmaMove") {
        va = a.sigmaMove == null ? null : Math.abs(a.sigmaMove);
        vb = b.sigmaMove == null ? null : Math.abs(b.sigmaMove);
      }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * dir;
      return (va - vb) * dir;
    });
  }, [earningsRows, earningsSort]);

  const earningsSummaryStats = React.useMemo(() => {
    const rows = earningsRows.filter((r) => r.sigmaMove != null);
    const total = rows.length;
    const oneSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 1).length;
    const twoSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 2).length;
    const threeSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 3).length;
    const winners = rows.filter((r) => (r.sigmaMove ?? 0) > 0).length;
    const losers = rows.filter((r) => (r.sigmaMove ?? 0) < 0).length;
    const avgAbs = total > 0 ? rows.reduce((acc, r) => acc + Math.abs(r.sigmaMove!), 0) / total : null;
    return { total, oneSig, twoSig, threeSig, winners, losers, avgAbs };
  }, [earningsRows]);

  const toggleEarningsSort = (key: string) => {
    setEarningsSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" },
    );
  };

  const sortedLiveRows = React.useMemo(() => {
    const rows = liveRows.slice();
    const dir = liveSort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      let va: any = null;
      let vb: any = null;
      if (liveSort.key === "ticker") { va = a.ticker; vb = b.ticker; }
      else if (liveSort.key === "last") { va = a.last; vb = b.last; }
      else if (liveSort.key === "dollarChange") { va = a.dollarChange; vb = b.dollarChange; }
      else if (liveSort.key === "pctChange") { va = a.pctChange; vb = b.pctChange; }
      else if (liveSort.key === "sigmaAnnualized") { va = a.sigmaAnnualized; vb = b.sigmaAnnualized; }
      else if (liveSort.key === "sigmaEwmaAnnualized") { va = a.sigmaEwmaAnnualized; vb = b.sigmaEwmaAnnualized; }
      else if (liveSort.key === "sigmaMove") { va = a.sigmaMove; vb = b.sigmaMove; }
      else if (liveSort.key === "sigmaMoveEwma") { va = a.sigmaMoveEwma; vb = b.sigmaMoveEwma; }
      else if (liveSort.key === "percentile") { va = a.percentile; vb = b.percentile; }
      else if (liveSort.key === "analogN") { va = a.analog ? a.analog.n : null; vb = b.analog ? b.analog.n : null; }
      else if (/^analog(C?)(\d+)$/.test(liveSort.key)) {
        const m = liveSort.key.match(/^analog(C?)(\d+)$/)!;
        const what = m[1] ? "cont" : "median", h = +m[2];
        va = analogStat(a, h, what); vb = analogStat(b, h, what);
      }
      else if (liveSort.key === "absSigmaMove") {
        va = a.sigmaMove == null ? null : Math.abs(a.sigmaMove);
        vb = b.sigmaMove == null ? null : Math.abs(b.sigmaMove);
      }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * dir;
      return (va - vb) * dir;
    });
  }, [liveRows, liveSort]);

  const liveSummaryStats = React.useMemo(() => {
    const rows = liveRows.filter((r) => r.sigmaMove != null);
    const total = rows.length;
    const oneSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 1).length;
    const twoSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 2).length;
    const threeSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 3).length;
    const winners = rows.filter((r) => (r.sigmaMove ?? 0) > 0).length;
    const losers = rows.filter((r) => (r.sigmaMove ?? 0) < 0).length;
    return { total, oneSig, twoSig, threeSig, winners, losers };
  }, [liveRows]);

  const toggleLiveSort = (key: string) => {
    setLiveSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" },
    );
  };

  // ---------------------------------------------------------------------------
  // On-page filters, Period rows, and distribution data
  // ---------------------------------------------------------------------------

  // The filtered names offered as legs ("Legs from scope"), without the pinned extras.
  const scopeNames = React.useMemo(() => {
    if (groupGlobal) return group.members.map((m) => (m.inWorkbook ? String(m.ticker) : basketSymbolOf(m) ?? "")).filter(Boolean);
    const r = geo.filterByGeo(applyClassFilters(tickerList as any[], classFilters, "", manualTickers) as any[]) as any[];
    return r.filter((t) => basketScope.inScope(t.ticker)).map((t) => t.ticker as string);
  }, [tickerList, classFilters, manualTickers, geo.filterByGeo, basketScope.inScope, groupGlobal, group.members]);

  // Working subset (classification + geo + manual pins) — the tickers that show
  // in every mode. Applied to already-built rows so filter changes are instant.
  // Live definition's names (no custom tickers / pairs) — also the template snapshot source.
  const liveScopeTickers = React.useMemo(() => {
    if (groupGlobal) return [...group.members.filter((m) => m.inWorkbook).map((m) => String(m.ticker)), ...livePriceOnly.map((g) => g.sym)];
    let r = applyClassFilters(tickerList as any[], classFilters, "", manualTickers);
    r = geo.filterByGeo(r as any[]);
    r = (r as any[]).filter((t) => basketScope.inScope(t.ticker));
    return [...(r as any[]).map((t) => t.ticker as string), ...livePriceOnly.map((g) => g.sym)];
  }, [tickerList, classFilters, manualTickers, geo.filterByGeo, basketScope.members, basketScope.inScope, groupGlobal, group.members, livePriceOnly]);
  // Every name the page can load (workbook + price-only path) — the exact list picks from it.
  const pinPoolTickers = React.useMemo(
    () => [...(tickerList as any[]).map((t) => String(t.ticker)), ...groupPriceOnly.map((g) => g.sym)],
    [tickerList, groupPriceOnly],
  );
  const scopeTickers = React.useMemo(
    () => (universePin.exact ? universePin.pick(pinPoolTickers, (t) => t) : liveScopeTickers),
    [universePin.exact, universePin.pick, pinPoolTickers, liveScopeTickers],
  );
  const loadedTickers = React.useMemo(() => liveRows.map((r) => r.ticker), [liveRows]);
  const allowedTickers = React.useMemo(() => {
    const set = new Set<string>(scopeTickers);
    // User-added custom tickers always show — they were pinned explicitly and
    // have no workbook classification for the filters to act on.
    for (const t of customTickers) set.add(t.toUpperCase());
    // Same for user-added pair-ratio rows ("A/B", stored uppercased).
    for (const p of customPairs) set.add(p);
    return set;
  }, [scopeTickers, customTickers, customPairs]);

  // Period-mode rows: most-recent trailing-window return in σ units, from the
  // historical closes already loaded for the live rows (no live quotes needed).
  const periodRows = React.useMemo<LiveRow[]>(() => {
    const w = Math.max(1, Math.floor(periodWindow));
    return liveRows.map((row) => periodFields(row, w, lookbackDays, lvl));
  }, [liveRows, periodWindow, lookbackDays, lvl]);

  const sortedPeriodRows = React.useMemo(() => {
    const rows = periodRows.slice();
    const dir = liveSort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      let va: any = null;
      let vb: any = null;
      if (liveSort.key === "ticker") { va = a.ticker; vb = b.ticker; }
      else if (liveSort.key === "last") { va = a.last; vb = b.last; }
      else if (liveSort.key === "dollarChange") { va = a.dollarChange; vb = b.dollarChange; }
      else if (liveSort.key === "pctChange") { va = a.pctChange; vb = b.pctChange; }
      else if (liveSort.key === "sigmaAnnualized") { va = a.sigmaAnnualized; vb = b.sigmaAnnualized; }
      else if (liveSort.key === "sigmaEwmaAnnualized") { va = a.sigmaEwmaAnnualized; vb = b.sigmaEwmaAnnualized; }
      else if (liveSort.key === "sigmaMove") { va = a.sigmaMove; vb = b.sigmaMove; }
      else if (liveSort.key === "sigmaMoveEwma") { va = a.sigmaMoveEwma; vb = b.sigmaMoveEwma; }
      else if (liveSort.key === "percentile") { va = a.percentile; vb = b.percentile; }
      else if (liveSort.key === "analogN") { va = a.analog ? a.analog.n : null; vb = b.analog ? b.analog.n : null; }
      else if (/^analog(C?)(\d+)$/.test(liveSort.key)) {
        const m = liveSort.key.match(/^analog(C?)(\d+)$/)!;
        const what = m[1] ? "cont" : "median", h = +m[2];
        va = analogStat(a, h, what); vb = analogStat(b, h, what);
      }
      else if (liveSort.key === "absSigmaMove") {
        va = a.sigmaMove == null ? null : Math.abs(a.sigmaMove);
        vb = b.sigmaMove == null ? null : Math.abs(b.sigmaMove);
      }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * dir;
      return (va - vb) * dir;
    });
  }, [periodRows, liveSort]);

  // ---------------------------------------------------------------------------
  // Column filters (header funnels) — one per table. Pipeline: page filters
  // (classification/geo/basket + search) → base → cf.apply → (already sorted).
  // ---------------------------------------------------------------------------
  const spyEarnByDate = React.useMemo(() => indexEarningsData.find((r) => r.ticker === "SPY")?.byDate, [indexEarningsData]);
  const vnqEarnByDate = React.useMemo(() => indexEarningsData.find((r) => r.ticker === "VNQ")?.byDate, [indexEarningsData]);
  // Header / filter-label context for lib/sigmaColumns. Lookback and window count BARS of
  // the chosen frequency; Earnings forces daily bars.
  const colCtx = React.useMemo<SigmaColCtx>(() => ({
    lookback: lookbackDays, freq, window: Math.max(1, Math.floor(periodWindow)),
    ...(isMetric ? { metric: mv.metric, unit: lvl != null ? mv.unit : "%" } : {}),
  }), [lookbackDays, freq, periodWindow, isMetric, mv.metric, mv.unit, lvl]);
  const earnColCtx = React.useMemo<SigmaColCtx>(() => ({ ...colCtx, freq: "daily" }), [colCtx]);
  const earningsFilterColumns = React.useMemo<FilterColumn<EarningsRow>[]>(() => {
    const base = sigmaEarningsBaseFilterColumns(earnColCtx);
    if (!showIndices) return base;
    const spyOf = (r: EarningsRow) => spyEarnByDate?.get(r.reactionDate) ?? null;
    const L = (key: string) => sigmaFilterLabel(SIGMA_EARNINGS_INDEX_COLUMNS, key, earnColCtx);
    return [
      ...base,
      { key: "spySigma", type: "num", label: L("spySigma"), get: spyOf },
      { key: "vnqSigma", type: "num", label: L("vnqSigma"), get: (r) => vnqEarnByDate?.get(r.reactionDate) ?? null },
      {
        key: "deltaSigmaVsSpy", type: "num", label: L("deltaSigmaVsSpy"),
        get: (r) => { const s = spyOf(r); return r.sigmaMove != null && s != null ? r.sigmaMove - s : null; },
      },
    ];
  }, [showIndices, spyEarnByDate, vnqEarnByDate, earnColCtx]);
  const liveFilterColumns = React.useMemo(() => sigmaLiveFilterColumns(SIGMA_LIVE_FILTER_DEFS, colCtx), [colCtx]);
  const periodFilterColumns = React.useMemo(() => sigmaLiveFilterColumns(SIGMA_PERIOD_FILTER_DEFS, colCtx), [colCtx]);
  const earningsCf = useColumnFilters<EarningsRow>(earningsFilterColumns, { persistKey: "sigma-earnings" });
  const liveCf = useColumnFilters<SigmaFilterRow>(liveFilterColumns, { persistKey: "sigma-live" });
  const periodCf = useColumnFilters<SigmaFilterRow>(periodFilterColumns, { persistKey: "sigma-period" });

  // ── Workspace save/restore: every setting, incl. the ones mirrored into the
  // sigma-*-v1 localStorage keys (restored through their setters, so those
  // keys follow). Live quotes / histories / earnings rows are fetched data. ──
  const serializeSigma = React.useCallback(() => ({
    mode, freq, lookbackDays, horizonN, periodWindow,
    classFilters: serializeClassFilters(classFilters),
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    basketId: basketScope.basketId,
    groupScope: group.serialize(),
    customTickers, customPairs: pairSet.state,
    selectedTicker, distLookback, showDistributions,
    showIndices, activeIndexGroups,
    earningsYears, liveSort, earningsSort,
    tickerSearch,
    liveColFilters: liveCf.filters,
    periodColFilters: periodCf.filters,
    earningsColFilters: earningsCf.filters,
    analogCfg,
    universePin: universePin.serialize(),
    // Metric run: saved only when not price (absent = price).
    ...(metric !== "close" ? { metric, ...(changeMode ? { changeMode } : {}) } : {}),
  }), [metric, changeMode, mode, freq, lookbackDays, horizonN, periodWindow, classFilters, manualTickers, geo.state.nations, geo.state.exchanges,
    basketScope.basketId, group.serialize, customTickers, pairSet.state, selectedTicker, distLookback, showDistributions, showIndices,
    activeIndexGroups, earningsYears, liveSort, earningsSort, tickerSearch, liveCf.filters, periodCf.filters, earningsCf.filters, analogCfg, universePin.serialize]);
  const { setNations: setSigmaGeoNations, setExchanges: setSigmaGeoExchanges } = geo;
  const { setBasketId: setSigmaBasketId } = basketScope;
  const restoreSigma = React.useCallback((s: any) => {
    if (!s) return;
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    const strArr = (v: any): string[] | null => (Array.isArray(v) ? v.filter((x: any): x is string => typeof x === "string" && !!x) : null);
    const isSort = (v: any) => v && typeof v.key === "string" && (v.dir === "asc" || v.dir === "desc");
    if (s.mode === "live" || s.mode === "earnings" || s.mode === "period") setMode(s.mode);
    if (s.freq === "daily" || s.freq === "weekly" || s.freq === "monthly") setFreq(s.freq);
    if (num(s.lookbackDays) && LOOKBACK_OPTIONS.some((o) => o.days === s.lookbackDays)) setLookbackDays(s.lookbackDays);
    if (num(s.horizonN) && HORIZON_OPTIONS.some((o) => o.n === s.horizonN)) setHorizonN(s.horizonN);
    if (num(s.periodWindow) && s.periodWindow >= 1) setPeriodWindow(s.periodWindow);
    if (s.classFilters !== undefined) setClassFilters(deserializeClassFilters(s.classFilters));
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers));
    if (Array.isArray(s.geoNations)) setSigmaGeoNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) setSigmaGeoExchanges(new Set(s.geoExchanges));
    if (typeof s.basketId === "string") setSigmaBasketId(s.basketId);
    hydrateGroup(s.groupScope);
    const ct = strArr(s.customTickers); if (ct) setCustomTickers(ct);
    if (s.customPairs !== undefined) hydratePairSet(s.customPairs);
    if (s.selectedTicker === null || typeof s.selectedTicker === "string") setSelectedTicker(s.selectedTicker || null);
    if (num(s.distLookback) && s.distLookback >= 20) setDistLookback(s.distLookback);
    if (typeof s.showDistributions === "boolean") setShowDistributions(s.showDistributions);
    if (typeof s.showIndices === "boolean") setShowIndices(s.showIndices);
    const ig = strArr(s.activeIndexGroups);
    if (ig) { const valid = ig.filter((g) => g in INDEX_GROUP_LABELS); if (valid.length) setActiveIndexGroups(valid); }
    if (num(s.earningsYears)) setEarningsYears(s.earningsYears);
    if (isSort(s.liveSort)) setLiveSort({ key: s.liveSort.key, dir: s.liveSort.dir });
    if (isSort(s.earningsSort)) setEarningsSort({ key: s.earningsSort.key, dir: s.earningsSort.dir });
    if (typeof s.tickerSearch === "string") setTickerSearch(s.tickerSearch);
    if (s.liveColFilters !== undefined) liveCf.setAll(s.liveColFilters);
    if (s.periodColFilters !== undefined) periodCf.setAll(s.periodColFilters);
    if (s.earningsColFilters !== undefined) earningsCf.setAll(s.earningsColFilters);
    const ac = s.analogCfg;
    if (ac && typeof ac === "object") {
      setAnalogCfg((prev) => ({
        match: ac.match === "band" || ac.match === "atLeast" ? ac.match : prev.match,
        direction: ac.direction === "same" || ac.direction === "either" ? ac.direction : prev.direction,
        excludeEarnings: ac.excludeEarnings === "none" || ac.excludeEarnings === "pm1d" ? ac.excludeEarnings : prev.excludeEarnings,
      }));
    }
    if ("universePin" in s) universePin.hydrate(s.universePin);
    setMetric(normalizeMetricParam(s.metric));
    setChangeMode(parseChangeParam(s.changeMode));
  }, [setSigmaGeoNations, setSigmaGeoExchanges, setSigmaBasketId, liveCf.setAll, periodCf.setAll, earningsCf.setAll, universePin.hydrate]);
  useWorkspaceTab("event-lab:sigma", serializeSigma, restoreSigma);

  // ── Past-moves analogs: compute for every live row whose σ-move is known and
  // whose stored result was built under a different query key. Batched through
  // one worker (inline fallback), results merged back onto the rows so sorting,
  // filtering and CSV see them like any other column. On weekly / monthly bars (frequency plan
  // F3 #10) the analogs are past completed weeks / months with a similar 1-bar σ-move, on the same
  // bars the row's σ uses, and the horizons are next week / 1M / 1Q or next month / 1Q / 1Y.
  const analogDailyOk = !isEarningsMode && !isPeriodMode;
  React.useEffect(() => {
    if (!analogDailyOk || mode !== "live") return;
    const todayIso = new Date().toLocaleDateString("en-CA");
    const base = {
      ...DEFAULT_ANALOG_QUERY, match: analogCfg.match, direction: analogCfg.direction, excludeEarnings: analogCfg.excludeEarnings,
      horizons: ANALOG_HORIZONS[freq],
      ...(lvl != null ? { level: lvl } : {}),
    };
    const todo: Array<{ ticker: string; key: string; query: SigmaAnalogQuery }> = [];
    for (const r of liveRows) {
      if (r.sigmaMove == null || !Number.isFinite(r.sigmaMove)) continue;
      // A sub-1σ day is not "a move": nothing to match (the cell says so).
      if (Math.abs(r.sigmaMove) < ANALOG_MIN_SIGMA) continue;
      const query: SigmaAnalogQuery = { ...base, z: r.sigmaMove, window: lookbackDays };
      // The metric is part of the cache key (a % mode metric and price share every other knob).
      const key = analogQueryKey(`${isMetric ? `${r.ticker}@${mv.metric}` : r.ticker}${freq === "daily" ? "" : `#${freq}`}`, query);
      if (r.analogKey === key) continue;
      todo.push({ ticker: r.ticker, key, query });
    }
    if (!todo.length) return;
    const runId = ++analogRunRef.current;
    let cancelled = false;
    (async () => {
      setAnalogBusy((b) => b + 1);
      try {
        // Cache hits merge immediately; the rest go to the worker in batches.
        const merged = new Map<string, { key: string; result: SigmaAnalogResult | null }>();
        const items: SigmaAnalogBatch["items"] = [];
        const pendingKeys = new Map<string, { ticker: string; key: string }>();
        for (const t of todo) {
          const hit = analogCacheRef.current.get(t.key);
          if (hit) { merged.set(t.ticker, { key: t.key, result: hit }); continue; }
          const hist = analogHistoryRef.current.get(t.ticker);
          if (!hist) { merged.set(t.ticker, { key: t.key, result: null }); continue; }
          // Today's live bar must never be an analog: cut the series at the last completed close.
          let end = hist.dates.length;
          while (end > 0 && hist.dates[end - 1] >= todayIso) end--;
          // A metric's latest stored bar IS the move being matched: never its own analog.
          if (isMetric) end = Math.min(end, hist.dates.length - 1);
          let bundle = { dates: hist.dates.slice(0, end), closes: hist.closes.slice(0, end) };
          if (freq !== "daily") {
            // The row's bars (same helper as its σ): one close per week / month. The current
            // period's bar is the move being matched (or still forming) — never its own analog.
            const ds = weeklyDownsamplePrices(bundle.closes, bundle.dates, freq, null);
            bundle = { dates: ds.weekIndex.map((i) => bundle.dates[i]), closes: ds.prices };
            const lastD = bundle.dates[bundle.dates.length - 1];
            if (lastD && (isMetric || barKey(lastD.slice(0, 10), freq) === barKey(todayIso, freq))) bundle = { dates: bundle.dates.slice(0, -1), closes: bundle.closes.slice(0, -1) };
          }
          if (bundle.closes.length < lookbackDays + 30) { merged.set(t.ticker, { key: t.key, result: null }); continue; }
          let earnings: string[] | undefined;
          if (t.query.excludeEarnings !== "none" && !t.ticker.includes("/")) {
            let e = analogEarningsRef.current.get(t.ticker);
            if (!e) {
              // The checked print list (lib/companyEvents), never the raw workbook list.
              e = await companyEventDates(t.ticker, "earnings");
              analogEarningsRef.current.set(t.ticker, e!);
            }
            earnings = e;
          }
          items.push({ key: t.key, bundle, query: t.query, earnings });
          pendingKeys.set(t.key, { ticker: t.ticker, key: t.key });
        }
        if (cancelled || runId !== analogRunRef.current) return;
        const apply = (res: Map<string, { key: string; result: SigmaAnalogResult | null }>) => {
          if (!res.size) return;
          setLiveRows((prev) => prev.map((row) => { const m = res.get(row.ticker); return m ? { ...row, analog: m.result, analogKey: m.key } : row; }));
        };
        apply(merged);
        if (!items.length) return;
        if (!analogPoolRef.current) {
          analogPoolRef.current = createSweepPool(() => new Worker(new URL("../../workers/sigmaAnalogs.worker.ts", import.meta.url), { type: "module" }), 1);
        }
        const CHUNK = 20;
        for (let i = 0; i < items.length; i += CHUNK) {
          const batch: SigmaAnalogBatch = { items: items.slice(i, i + CHUNK) };
          const out = await analogPoolRef.current.run<SigmaAnalogBatchResult>({ type: "run", payload: batch }, async () => runSigmaAnalogBatch(batch));
          if (cancelled || runId !== analogRunRef.current) return;
          const res = new Map<string, { key: string; result: SigmaAnalogResult | null }>();
          for (const o of out ?? []) {
            const p = pendingKeys.get(o.key);
            if (!p) continue;
            if (o.result) analogCacheRef.current.set(o.key, o.result);
            res.set(p.ticker, { key: o.key, result: o.result });
          }
          apply(res);
        }
      } finally {
        setAnalogBusy((b) => Math.max(0, b - 1));
      }
    })();
    return () => { cancelled = true; };
    // liveRows is intentionally the trigger: a quote merge changes σ-moves.
  }, [liveRows, analogCfg, lookbackDays, mode, analogDailyOk, lvl, isMetric, mv.metric, freq]);
  React.useEffect(() => () => { analogPoolRef.current?.terminate(); analogPoolRef.current = null; }, []);

  /** Study hand-off for a live row's move with the analog band / floor semantics. */
  const openStudyFor = React.useCallback((row: LiveRow) => {
    if (!onOpenStudy || row.sigmaMove == null) return;
    const { lo, hi } = analogBand(row.sigmaMove, { match: analogCfg.match, bandWidth: DEFAULT_ANALOG_QUERY.bandWidth });
    const pairLegs = row.ticker.includes("/") ? splitPair(row.ticker) : null;
    onOpenStudy({
      ticker: pairLegs ? pairLegs[0] : row.ticker,
      tickerB: pairLegs ? pairLegs[1] : undefined,
      sigma: lo,
      sigmaMax: hi ?? undefined,
      direction: analogCfg.direction === "either" ? "either" : (row.sigmaMove >= 0 ? "up" : "down"),
      sigmaWindow: lookbackDays,
      // Study runs on the same bars (it used to force daily under a weekly σ band).
      barMode: isEarningsMode ? "daily" : freq,
    });
  }, [onOpenStudy, analogCfg, lookbackDays, freq, isEarningsMode]);

  const earningsBaseRows = React.useMemo(
    () => sortedEarningsRows.filter((r) => allowedTickers.has(r.ticker) && matchesSearch(r.ticker, r.name)),
    [sortedEarningsRows, allowedTickers, matchesSearch],
  );
  const earningsShownRows = React.useMemo(() => earningsCf.apply(earningsBaseRows), [earningsCf.apply, earningsBaseRows]);
  const liveBaseRows = React.useMemo(
    () => sortedLiveRows.filter((r) => allowedTickers.has(r.ticker) && matchesSearch(r.ticker, r.name)),
    [sortedLiveRows, allowedTickers, matchesSearch],
  );
  const liveShownRows = React.useMemo(() => liveCf.apply(liveBaseRows) as LiveRow[], [liveCf.apply, liveBaseRows]);
  // Inline index rows in the live table honour the same column filters (the
  // Ticker column shows their short label, so filter on that).
  const indexLiveShownRows = React.useMemo(() => {
    if (!liveCf.active.length) return indexLiveRows;
    return indexLiveRows.filter((e) => liveCf.apply([{ ...e, ticker: e.label }]).length > 0);
  }, [indexLiveRows, liveCf.apply, liveCf.active.length]);
  const periodBaseRows = React.useMemo(
    () => sortedPeriodRows.filter((r) => allowedTickers.has(r.ticker) && matchesSearch(r.ticker, r.name)),
    [sortedPeriodRows, allowedTickers, matchesSearch],
  );
  const periodShownRows = React.useMemo(() => periodCf.apply(periodBaseRows) as LiveRow[], [periodCf.apply, periodBaseRows]);

  // Cross-sectional distribution: current σ-move across the filtered rows for the
  // active mode (page filters + column filters).
  const xsectionSigma = React.useMemo(() => {
    const pick = (rows: { sigmaMove: number | null }[]) =>
      rows.map((r) => r.sigmaMove).filter((v): v is number => v != null && Number.isFinite(v));
    if (isEarningsMode) return pick(earningsShownRows);
    if (isPeriodMode) return pick(periodShownRows);
    return pick(liveShownRows);
  }, [isEarningsMode, isPeriodMode, earningsShownRows, periodShownRows, liveShownRows]);

  // Per-ticker distribution: histogram of the selected ticker's window-moves in σ
  // units over its own lookback, with a marker at the current move.
  const rowByTicker = React.useMemo(() => {
    const m = new Map<string, LiveRow>();
    for (const r of liveRows) m.set(r.ticker, r);
    return m;
  }, [liveRows]);

  const distWindow = isPeriodMode ? Math.max(1, Math.floor(periodWindow)) : isEarningsMode ? 1 : Math.max(1, horizonN);

  const tickerDist = React.useMemo(() => {
    if (!selectedTicker) return null;
    const row = rowByTicker.get(selectedTicker);
    if (!row) return { ticker: selectedTicker, values: [] as number[], current: null as number | null, window: distWindow };
    const closes = row.closes;
    const nlen = closes.length;
    const w = distWindow;
    const vd = computeVolAndDistribution(closes, nlen - 1, distLookback, w, lvl);
    const sd = vd.sigmaDaily;
    if (sd == null || sd <= 0 || vd.nDayReturnDistribution.length === 0) {
      return { ticker: selectedTicker, values: [] as number[], current: null as number | null, window: w };
    }
    const denom = sd * Math.sqrt(w);
    const values = vd.nDayReturnDistribution.map((r) => r / denom).filter((v) => Number.isFinite(v));
    // Current move (mode-aware log return) expressed in the histogram's σ units.
    let currentLogRet: number | null = null;
    if (isEarningsMode) {
      const er = earningsRows.find((r) => r.ticker === selectedTicker);
      currentLogRet = er?.logReturn ?? null;
    } else if (isPeriodMode) {
      if (nlen > w) currentLogRet = sigmaStep(closes[nlen - 1 - w], closes[nlen - 1], lvl);
    } else {
      const lr = liveRows.find((r) => r.ticker === selectedTicker);
      currentLogRet = lr?.logReturnN ?? null;
      if (currentLogRet == null && nlen > w) currentLogRet = sigmaStep(closes[nlen - 1 - w], closes[nlen - 1], lvl);
    }
    const current = currentLogRet != null ? currentLogRet / denom : null;
    return { ticker: selectedTicker, values, current, window: w };
  }, [selectedTicker, rowByTicker, distLookback, distWindow, isEarningsMode, isPeriodMode, earningsRows, liveRows, lvl]);

  // ---------------------------------------------------------------------------
  // Export CSV
  // ---------------------------------------------------------------------------
  const exportCsv = React.useCallback(() => {
    if (isEarningsMode) {
      const headers = [
        "ticker", "name", "earnings_date", "reaction_date", "prior_date",
        "close_on_date", "prior_close", "dollar_change", "pct_change", "sigma_daily",
        "sigma_annualized", "sigma_move", "sigma_ewma_daily", "sigma_ewma_annualized",
        "sigma_move_ewma", "percentile", "percentile_n", "hv_window",
      ];
      const dataRows = earningsShownRows.map((r) => [
        r.ticker,
        `"${r.name.replace(/"/g, '""')}"`,
        r.earningsDate,
        r.reactionDate,
        r.priorDate,
        r.closeOnDate ?? "",
        r.priorClose ?? "",
        r.dollarChange ?? "",
        r.pctChange ?? "",
        r.sigmaDaily ?? "",
        r.sigmaAnnualized ?? "",
        r.sigmaMove ?? "",
        r.sigmaEwmaDaily ?? "",
        r.sigmaEwmaAnnualized ?? "",
        r.sigmaMoveEwma ?? "",
        r.percentile ?? "",
        r.percentileN ?? 0,
        r.hvWindow,
      ]);
      const comments = [
        "# Sigma Move — Earnings days",
        `# Lookback (years of prints): ${earningsYears >= 999 ? "all" : earningsYears + "Y"}`,
        `# Vol lookback: ${lookbackDays}d  |  Horizon: ${horizonN}d  |  Bars: daily (earnings mode)`,
        `# Universe: ${tickerList.length} tickers / ${earningsRows.length} prints`,
        ...(isMetric ? [`# Run on: ${mv.label} (σ of the ${lvl != null ? `level change in ${mv.unit || "units"}` : "log change"}; SPY / VNQ benchmarks on price)`] : []),
      ];
      const csv = [...comments, headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sigma-move-earnings-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (isPeriodMode) {
      const headers = [
        "ticker", "name", "last_close", "window_start_close", "dollar_change", "pct_change_window",
        "log_return_window", "sigma_daily", "sigma_annualized", "sigma_move", "sigma_ewma_daily",
        "sigma_ewma_annualized", "sigma_move_ewma", "percentile", "percentile_n", "hv_window",
      ];
      const dataRows = periodShownRows.map((r) => [
        r.ticker,
        `"${r.name.replace(/"/g, '""')}"`,
        r.last ?? "",
        r.previousClose ?? "",
        r.dollarChange ?? "",
        r.pctChangeN ?? "",
        r.logReturnN ?? "",
        r.sigmaDaily ?? "",
        r.sigmaAnnualized ?? "",
        r.sigmaMove ?? "",
        r.sigmaEwmaDaily ?? "",
        r.sigmaEwmaAnnualized ?? "",
        r.sigmaMoveEwma ?? "",
        r.percentile ?? "",
        r.percentileN ?? 0,
        r.hvWindow,
      ]);
      const comments = [
        "# Sigma Move — Period mode (trailing-window move, historical closes only)",
        `# Window: ${periodWindow} bar${periodWindow === 1 ? "" : "s"}  |  Vol lookback: ${lookbackDays} bars  |  Bars: ${freq}`,
        `# Universe: ${periodRows.length} tickers`,
        ...(isMetric ? [`# Run on: ${mv.label} (σ of the ${lvl != null ? `level change in ${mv.unit || "units"}` : "log change"}; SPY / VNQ benchmarks on price)`] : []),
      ];
      const csv = [...comments, headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sigma-move-period-${periodWindow}b-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const headers = [
      "ticker", "name", "last", "previous_close", "dollar_change", "pct_change",
      "log_return_today", "log_return_n", "pct_change_n", "sigma_daily", "sigma_annualized",
      "sigma_move", "sigma_ewma_daily", "sigma_ewma_annualized", "sigma_move_ewma",
      "percentile", "percentile_n", "hv_window",
    ];
    const dataRows = liveShownRows.map((r) => [
      r.ticker,
      `"${r.name.replace(/"/g, '""')}"`,
      r.last ?? "",
      r.previousClose ?? "",
      r.dollarChange ?? "",
      r.pctChange ?? "",
      r.logReturnToday ?? "",
      r.logReturnN ?? "",
      r.pctChangeN ?? "",
      r.sigmaDaily ?? "",
      r.sigmaAnnualized ?? "",
      r.sigmaMove ?? "",
      r.sigmaEwmaDaily ?? "",
      r.sigmaEwmaAnnualized ?? "",
      r.sigmaMoveEwma ?? "",
      r.percentile ?? "",
      r.percentileN ?? 0,
      r.hvWindow,
    ]);
    const comments = [
      "# Sigma Move snapshot",
      `# Fetched: ${fetchedAt || "n/a"}`,
      `# Market state: ${marketState || "unknown"}`,
      `# Vol lookback: ${lookbackDays} bars  |  Horizon: ${horizonN} bars  |  Bars: ${freq}`,
      `# Universe: ${liveRows.length} tickers`,
      ...(isMetric ? [`# Run on: ${mv.label} (σ of the ${lvl != null ? `level change in ${mv.unit || "units"}` : "log change"}; SPY / VNQ benchmarks on price)`] : []),
    ];
    const csv = [...comments, headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sigma-move-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [
    isEarningsMode,
    isPeriodMode,
    freq,
    liveShownRows,
    earningsShownRows,
    periodShownRows,
    periodRows.length,
    periodWindow,
    fetchedAt,
    marketState,
    liveRows.length,
    earningsYears,
    earningsRows.length,
    tickerList.length,
    lookbackDays,
    horizonN,
    isMetric,
    mv.label,
    mv.unit,
    lvl,
  ]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Header / toolbar */}
      <div className="border-b border-border bg-card px-4 py-2">
        <div className="flex items-center gap-3 flex-wrap">
          {/* Title */}
          <PagePresets
            storageKey="reit-viz:sigma-move:presets"
            capture={() => ({
              lookbackDays, horizonN, mode, freq, periodWindow, distLookback, showDistributions,
              classFilters: serializeClassFilters(classFilters),
              colFilters: { live: liveCf.filters, period: periodCf.filters, earnings: earningsCf.filters },
              manualTickers: [...manualTickers],
              basketId: basketScope.basketId,
              groupScope: group.serialize(),
              ...(metric !== "close" ? { metric, ...(changeMode ? { changeMode } : {}) } : {}),
            })}
            apply={(cfg) => {
              if (typeof cfg?.lookbackDays === "number") setLookbackDays(cfg.lookbackDays);
              if (typeof cfg?.horizonN === "number") setHorizonN(cfg.horizonN);
              if (cfg?.mode === "live" || cfg?.mode === "earnings" || cfg?.mode === "period") setMode(cfg.mode);
              if (cfg?.freq === "daily" || cfg?.freq === "weekly" || cfg?.freq === "monthly") setFreq(cfg.freq);
              if (typeof cfg?.periodWindow === "number") setPeriodWindow(cfg.periodWindow);
              if (typeof cfg?.distLookback === "number") setDistLookback(cfg.distLookback);
              if (typeof cfg?.showDistributions === "boolean") setShowDistributions(cfg.showDistributions);
              if (cfg?.classFilters) setClassFilters(deserializeClassFilters(cfg.classFilters));
              // Older templates have no scope: leave the current names / basket / group alone.
              if (Array.isArray(cfg?.manualTickers)) setManualTickers(new Set(cfg.manualTickers));
              if (typeof cfg?.basketId === "string") setSigmaBasketId(cfg.basketId);
              if (cfg?.groupScope) hydrateGroup(cfg.groupScope);
              // Templates without a metric are price templates.
              setMetric(normalizeMetricParam(cfg?.metric));
              setChangeMode(parseChangeParam(cfg?.changeMode));
              if (cfg?.colFilters && typeof cfg.colFilters === "object") {
                if (cfg.colFilters.live) liveCf.setAll(cfg.colFilters.live);
                if (cfg.colFilters.period) periodCf.setAll(cfg.colFilters.period);
                if (cfg.colFilters.earnings) earningsCf.setAll(cfg.colFilters.earnings);
              }
            }}
            testIdPrefix="sigma-presets"
            universe={() => scopeTickers}
            pin={universePin}
          />
          <div className="flex flex-col">
            <h1 className="text-sm font-bold uppercase tracking-wider">Sigma Snapshot</h1>
            <span className="text-[10px] text-muted-foreground">
              {isEarningsMode
                ? `Sigma move on each earnings print. ${horizonN}-day log return scaled by σ (RV / EWMA) over a ${lookbackDays}-day window ending the trading day before the print.`
                : isPeriodMode
                ? `Trailing ${periodWindow}-${barUnit} move scaled by ${lookbackDays}-${barUnit} log-return vol (RV / EWMA λ=${EWMA_LAMBDA}) + empirical percentile rank. Historical closes only — no live quotes.${freq !== "daily" ? ` Bars = ${freq}.` : ""}`
                : `${horizonN === 1 ? "Today's move" : `${horizonN}-${barUnit} move`} scaled by ${lookbackDays}-${barUnit} log-return vol (RV / EWMA λ=${EWMA_LAMBDA}) + empirical percentile rank. Live quotes via Yahoo Finance (~15-min delayed).${freq !== "daily" ? ` Bars = ${freq} (today's live move in ${freq}-bar σ units).` : ""}`}
            </span>
            {isMetric && (
              <Hinted id="sigma-metric-summary" span><span className="text-[10px] text-amber-300 dark:text-amber-300/90" data-testid="sigma-metric-summary">
                On {mv.label}: σ of the {lvl != null ? `level change (${mv.unit || "own units"}; vol annualised in ${mv.unit || "units"})` : "log change"}.
                {mode === "live" ? " Live = the latest stored value vs the bar before (no live quotes)." : ""}
                {" "}Moves up read {mv.words.up.toLowerCase()}, down {mv.words.down.toLowerCase()}. SPY / VNQ and index rows stay on price.
              </span></Hinted>
            )}
          </div>

          {/* Mode toggle */}
          <div className="flex items-center rounded border border-border overflow-hidden text-[11px]">
            <Hinted id="sigma-mode-live"><button
              type="button"
              onClick={() => setMode("live")}
              className={`px-2.5 py-1 transition-colors ${
                mode === "live" ? "bg-amber-500/15 text-amber-300" : "text-muted-foreground hover:text-foreground"
              }`}
              data-testid="sigma-mode-live"
            >
              Live (today)
            </button></Hinted>
            <Hinted id="sigma-mode-earnings"><button
              type="button"
              onClick={() => setMode("earnings")}
              className={`px-2.5 py-1 inline-flex items-center gap-1 transition-colors ${
                mode === "earnings" ? "bg-amber-500/15 text-amber-300" : "text-muted-foreground hover:text-foreground"
              }`}
              data-testid="sigma-mode-earnings"
            >
              <CalendarIcon className="w-3 h-3" />
              Earnings days
            </button></Hinted>
            <Hinted id="sigma-mode-period"><button
              type="button"
              onClick={() => setMode("period")}
              className={`px-2.5 py-1 transition-colors ${
                mode === "period" ? "bg-amber-500/15 text-amber-300" : "text-muted-foreground hover:text-foreground"
              }`}
              data-testid="sigma-mode-period"
            >
              Period
            </button></Hinted>
          </div>
          <HintExplainer id="sigma-mode" />

          {/* Metric + change mode (docs/metric-expansion-plan.md §3.6): price is the default. */}
          <div className="flex items-center gap-1.5" data-testid="sigma-metric-wrap">
            <Hinted id="sigma-metric" span><span className="text-[10px] text-muted-foreground">Run on</span></Hinted>
            <MetricChangeControl
              metric={metric}
              changeMode={changeMode}
              onChange={(v) => { setMetric(normalizeMetricParam(v.metric)); setChangeMode(v.changeMode); }}
              testIdPrefix="sigma"
            />
          </div>

          {/* Period window picker (period mode only) */}
          {isPeriodMode && (
            <div
              className="flex items-center rounded border border-border overflow-hidden text-[10px] font-mono"
            >
              <Hinted id="sigma-window-label"><span className="px-1.5 py-1 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border" data-testid="sigma-window-label">
                Window
              </span></Hinted>
              {PERIOD_WINDOW_OPTIONS.map((opt) => (
                <Hinted key={opt.label} id={`sigma-window-${opt.label}`}><button
                  type="button"
                  onClick={() => setPeriodWindow(opt.days)}
                  className={`px-2 py-1 transition-colors ${
                    periodWindow === opt.days ? "bg-amber-500/15 text-amber-300" : "text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`sigma-window-${opt.label}`}
                >
                  {opt.label}
                </button></Hinted>
              ))}
              <Hinted id="sigma-window-custom"><input
                type="number"
                min={1}
                value={PERIOD_WINDOW_OPTIONS.some((o) => o.days === periodWindow) ? "" : periodWindow}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v) && v >= 1) setPeriodWindow(v);
                }}
                placeholder="d"
                className="w-12 px-1 py-1 bg-background border-l border-border text-[10px] focus:outline-none"
                data-testid="sigma-window-custom"
              /></Hinted>
            </div>
          )}

          {/* Earnings lookback years (earnings mode only) */}
          {isEarningsMode && (
            <div className="flex items-center rounded border border-border overflow-hidden text-[10px] font-mono">
              {EARNINGS_LOOKBACK_OPTIONS.map((opt) => (
                <Hinted key={opt.label} id={`btn-lookback-${opt.label}`}><button
                  type="button"
                  onClick={() => setEarningsYears(opt.years)}
                  className={`px-2 py-1 transition-colors ${
                    earningsYears === opt.years
                      ? "bg-amber-500/15 text-amber-300"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`btn-lookback-${opt.label}`}
                >
                  {opt.label}
                </button></Hinted>
              ))}
            </div>
          )}

          {/* Bar frequency */}
          <div
            className={`flex items-center rounded border border-border overflow-hidden text-[10px] font-mono ${isEarningsMode ? "opacity-40" : ""}`}
          >
            <Hinted id="sigma-freq-label"><span className="px-1.5 py-1 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border" data-testid="sigma-freq-label">
              Freq
            </span></Hinted>
            {([["daily", "D"], ["weekly", "W"], ["monthly", "M"]] as const).map(([f, label]) => (
              <Hinted key={f} id={`sigma-freq-${f}`}><button
                type="button"
                disabled={isEarningsMode}
                onClick={() => setFreq(f)}
                className={`px-2 py-1 transition-colors ${isEarningsMode ? "cursor-not-allowed" : ""} ${
                  (isEarningsMode ? "daily" : freq) === f
                    ? "bg-amber-500/15 text-amber-300"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid={`sigma-freq-${f}`}
              >
                {label}
              </button></Hinted>
            ))}
          </div>

          {/* Sigma lookback */}
          <div
            className="flex items-center rounded border border-border overflow-hidden text-[10px] font-mono"
          >
            <Hinted id="sigma-lookback-label"><span className="px-1.5 py-1 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border" data-testid="sigma-lookback-label">
              σ LB
            </span></Hinted>
            {LOOKBACK_OPTIONS.map((opt) => (
              <Hinted key={opt.label} id={`btn-sigma-lookback-${opt.label}`}><button
                type="button"
                onClick={() => setLookbackDays(opt.days)}
                className={`px-2 py-1 transition-colors ${
                  lookbackDays === opt.days
                    ? "bg-amber-500/15 text-amber-300"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid={`btn-sigma-lookback-${opt.label}`}
              >
                {opt.label}
              </button></Hinted>
            ))}
          </div>
          <HintExplainer id="sigma-lookback" />

          {/* Horizon (not in period mode — window replaces it) */}
          {!isPeriodMode && (
          <div
            className="flex items-center rounded border border-border overflow-hidden text-[10px] font-mono"
          >
            <Hinted id="sigma-horizon-label"><span className="px-1.5 py-1 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border" data-testid="sigma-horizon-label">
              Horizon
            </span></Hinted>
            {HORIZON_OPTIONS.map((opt) => (
              <Hinted key={opt.label} id={`btn-horizon-${opt.label}`}><button
                type="button"
                onClick={() => setHorizonN(opt.n)}
                className={`px-2 py-1 transition-colors ${
                  horizonN === opt.n
                    ? "bg-amber-500/15 text-amber-300"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid={`btn-horizon-${opt.label}`}
              >
                {opt.label}
              </button></Hinted>
            ))}
          </div>
          )}

          <div className="flex-1" />

          {/* Status / info */}
          <div className="flex items-center gap-3 text-[10px] font-mono text-muted-foreground">
            {!isEarningsMode && marketState && (
              <Hinted id="sigma-status-market"><span className="flex items-center gap-1" data-testid="sigma-status-market">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    marketState === "REGULAR" ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
                  }`}
                />
                {marketState}
              </span></Hinted>
            )}
            {!isEarningsMode && fetchedAt && (
              <Hinted id="sigma-status-quotes" hint={{ ...SIGMA_TAB_HINTS["sigma-status-quotes"], read: `Last batch: ${formatFull(fetchedAt, tv)}` }}><span data-testid="sigma-status-quotes">
                Quotes:{" "}
                {formatClockSeconds(fetchedAt, tv)} {zoneLabel(tz, fetchedAt)}
              </span></Hinted>
            )}
            {isEarningsMode ? (
              <Hinted id="sigma-status-count"><span data-testid="sigma-status-count">
                {earningsRows.length.toLocaleString()} prints · {allowedTickers.size}/{tickerList.length} tickers
              </span></Hinted>
            ) : (
              <Hinted id="sigma-status-count"><span data-testid="sigma-status-count">{allowedTickers.size}/{liveRows.length} tickers</span></Hinted>
            )}
          </div>

          {/* Search */}
          <div className="relative flex items-center shrink-0">
            <SearchIcon className="absolute left-2 w-3 h-3 text-muted-foreground pointer-events-none" />
            <Hinted id="input-ticker-search"><input
              type="text"
              value={tickerSearch}
              onChange={(e) => setTickerSearch(e.target.value)}
              placeholder="Search ticker…"
              className="h-7 pl-6 pr-7 text-[11px] font-mono bg-background border border-border rounded w-[160px] shrink-0 focus:outline-none focus:border-amber-500/60"
              data-testid="input-ticker-search"
            /></Hinted>
            {tickerSearch && (
              <Hinted id="btn-clear-ticker-search"><button
                type="button"
                onClick={() => setTickerSearch("")}
                className="absolute right-1 p-0.5 text-muted-foreground hover:text-foreground rounded"
                data-testid="btn-clear-ticker-search"
                aria-label="Clear search"
              >
                <XIcon className="w-3 h-3" />
              </button></Hinted>
            )}
          </div>

          {/* Add any ticker (Yahoo symbol — not limited to the workbook) */}
          {!isEarningsMode && (
            <div className="flex items-center gap-1">
              <Hinted id="input-custom-ticker"><input
                type="text"
                value={customTickerInput}
                onChange={(e) => { setCustomTickerInput(e.target.value); setCustomTickerError(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") addCustomTicker(); }}
                placeholder="Any ticker, e.g. AAPL"
                className="h-7 px-2 text-[11px] font-mono bg-background border border-border rounded w-[200px] shrink-0 focus:outline-none focus:border-amber-500/60"
                data-testid="input-custom-ticker"
              /></Hinted>
              <GlobalPickButton testId="input-custom-ticker-global" onPick={(sym) => addCustomTicker(sym)} />
              <Hinted id="btn-add-custom-ticker"><Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={addCustomTicker}
                disabled={!customTickerInput.trim()}
                data-testid="btn-add-custom-ticker"
              >
                Add
              </Button></Hinted>
              {customTickers.map((tk) => (
                <span
                  key={tk}
                  className="inline-flex items-center gap-0.5 h-6 pl-1.5 pr-0.5 text-[10px] font-mono bg-amber-500/10 border border-amber-500/30 rounded"
                  data-testid={`custom-ticker-chip-${tk}`}
                >
                  {tk}
                  <Hinted id={`btn-remove-custom-${tk}`}><button
                    type="button"
                    onClick={() => removeCustomTicker(tk)}
                    className="p-0.5 text-muted-foreground hover:text-foreground rounded"
                    aria-label={`Remove ${tk}`}
                    data-testid={`btn-remove-custom-${tk}`}
                  >
                    <XIcon className="w-3 h-3" />
                  </button></Hinted>
                </span>
              ))}
              {customTickerError && (
                <span className="text-[10px] text-red-400" data-testid="custom-ticker-error">{customTickerError}</span>
              )}
            </div>
          )}

          {/* Add pair ratio (A/B — both legs Yahoo symbols, σ on the ratio series).
              Chips live inside the popover to keep this toolbar compact. */}
          {!isEarningsMode && (
            <AddPairControl
              tickers={tickerList as any[]}
              set={pairSet}
              basketScope={basketScope}
              scopeTickers={scopeNames}
              testIdPrefix="sigma-pair"
              buttonClassName="h-7 px-2 text-[11px]"
            />
          )}

          {/* Refresh quotes (live mode; a metric run has no quotes) */}
          {!isEarningsMode && !isMetric && (
            <Hinted id="refresh-quotes"><Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-[11px]"
              onClick={fetchLiveQuotes}
              disabled={fetchingQuotes || loadingHistory || liveRows.length === 0}
              data-testid="refresh-quotes"
            >
              {fetchingQuotes ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Refresh quotes
            </Button></Hinted>
          )}

          {/* Past-moves analog knobs (live mode, daily bars) — docs/sigma-analogs-plan.md */}
          {mode === "live" && analogDailyOk && (
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="sigma-analog-controls">
              <span className="font-medium text-foreground">Past moves</span>
              <HintExplainer id="sigma-analog" />
              <Hinted id="sigma-analog-match"><select value={analogCfg.match} onChange={(e) => setAnalogCfg((c) => ({ ...c, match: e.target.value as AnalogMatch }))}
                className="h-7 bg-background border border-border rounded px-1 text-[11px]" data-testid="sigma-analog-match">
                <option value="band">band ±0.5σ</option>
                <option value="atLeast">at least |σ|</option>
              </select></Hinted>
              <Hinted id="sigma-analog-direction"><select value={analogCfg.direction} onChange={(e) => setAnalogCfg((c) => ({ ...c, direction: e.target.value as AnalogDirection }))}
                className="h-7 bg-background border border-border rounded px-1 text-[11px]" data-testid="sigma-analog-direction">
                <option value="same">same direction</option>
                <option value="either">either direction</option>
              </select></Hinted>
              <Hinted id="sigma-analog-earnings"><label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={analogCfg.excludeEarnings === "pm1d"} onChange={(e) => setAnalogCfg((c) => ({ ...c, excludeEarnings: e.target.checked ? "pm1d" : "none" }))} data-testid="sigma-analog-earnings" />
                excl. earnings
              </label></Hinted>
              {analogBusy > 0 && <Hinted id="sigma-analog-busy"><span className="flex items-center gap-1" data-testid="sigma-analog-busy"><Loader2 className="w-3 h-3 animate-spin" /> past moves…</span></Hinted>}
              {!isMetric && marketState && marketState !== "CLOSED" && (
                <Hinted id="sigma-analog-live-note"><span className="italic" data-testid="sigma-analog-live-note">live σ — "if it closes here"</span></Hinted>
              )}
            </div>
          )}

          {/* Recompute (earnings mode) */}
          {isEarningsMode && (
            <Hinted id="reload-earnings"><Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-[11px]"
              onClick={computeEarningsMode}
              disabled={loadingEarnings}
              data-testid="reload-earnings"
            >
              {loadingEarnings ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Recompute
            </Button></Hinted>
          )}

          {/* Export CSV */}
          <Hinted id="export-csv"><Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 text-[11px]"
            onClick={exportCsv}
            disabled={isEarningsMode ? earningsRows.length === 0 : isPeriodMode ? periodRows.length === 0 : liveRows.length === 0}
            data-testid="export-csv"
          >
            <Download className="w-3 h-3" />
            CSV
          </Button></Hinted>
        </div>

        {/* Metric run: names without the metric / refused by the density gate */}
        {isMetric && !isEarningsMode && liveRows.length > 0 && (() => {
          const noted = liveRows.filter((r) => r.note && allowedTickers.has(r.ticker));
          if (!noted.length) return null;
          const missing = noted.filter((r) => r.note === noMetricNote).length;
          const gated = noted.filter((r) => r.note !== noMetricNote);
          const reason = gated.length ? (gated.find((r) => r.noteTitle)?.noteTitle ?? "") : "";
          return (
            <Hinted id="sigma-metric-gate" span><div className="mt-1 text-[10px] text-amber-400" data-testid="sigma-metric-gate">
              {gated.length > 0 && <span>σ is "—" for {gated.length} name{gated.length === 1 ? "" : "s"}: {reason} </span>}
              {missing > 0 && <span>{missing} name{missing === 1 ? "" : "s"} have no {mv.metric} (outside the workbook or not reported).</span>}
            </div></Hinted>
          );
        })()}

        {/* Live summary stats */}
        {mode === "live" && liveRows.length > 0 && (
          <div className="flex items-center gap-3 mt-2 text-[10px] font-mono">
            <Hinted id="sigma-stat-ge1" span><StatChip label="Moves ≥ 1 std dev" value={liveSummaryStats.oneSig} total={liveSummaryStats.total} color="text-amber-400" /></Hinted>
            <Hinted id="sigma-stat-ge2" span><StatChip label="Moves ≥ 2 std dev" value={liveSummaryStats.twoSig} total={liveSummaryStats.total} color="text-orange-400" /></Hinted>
            <Hinted id="sigma-stat-ge3" span><StatChip label="Moves ≥ 3 std dev" value={liveSummaryStats.threeSig} total={liveSummaryStats.total} color="text-red-400" /></Hinted>
            <span className="text-muted-foreground">|</span>
            <Hinted id="sigma-stat-up" span><StatChip label={upWord} value={liveSummaryStats.winners} total={liveSummaryStats.total} color={mv.upGreen ? "text-emerald-400" : "text-red-400"} /></Hinted>
            <Hinted id="sigma-stat-down" span><StatChip label={downWord} value={liveSummaryStats.losers} total={liveSummaryStats.total} color={mv.upGreen ? "text-red-400" : "text-emerald-400"} /></Hinted>
          </div>
        )}

        {/* Period summary stats */}
        {mode === "period" && periodRows.length > 0 && (() => {
          const rows = periodRows.filter((r) => allowedTickers.has(r.ticker) && r.sigmaMove != null);
          const total = rows.length;
          const oneSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 1).length;
          const twoSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 2).length;
          const threeSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 3).length;
          const winners = rows.filter((r) => (r.sigmaMove ?? 0) > 0).length;
          const losers = rows.filter((r) => (r.sigmaMove ?? 0) < 0).length;
          return (
            <div className="flex items-center gap-3 mt-2 text-[10px] font-mono">
              <Hinted id="sigma-stat-ge1" span><StatChip label="Moves ≥ 1 std dev" value={oneSig} total={total} color="text-amber-400" /></Hinted>
              <Hinted id="sigma-stat-ge2" span><StatChip label="Moves ≥ 2 std dev" value={twoSig} total={total} color="text-orange-400" /></Hinted>
              <Hinted id="sigma-stat-ge3" span><StatChip label="Moves ≥ 3 std dev" value={threeSig} total={total} color="text-red-400" /></Hinted>
              <span className="text-muted-foreground">|</span>
              <Hinted id="sigma-stat-up" span><StatChip label={upWord} value={winners} total={total} color={mv.upGreen ? "text-emerald-400" : "text-red-400"} /></Hinted>
              <Hinted id="sigma-stat-down" span><StatChip label={downWord} value={losers} total={total} color={mv.upGreen ? "text-red-400" : "text-emerald-400"} /></Hinted>
            </div>
          );
        })()}

        {/* Earnings summary stats */}
        {isEarningsMode && earningsRows.length > 0 && (
          <div className="flex items-center gap-3 mt-2 text-[10px] font-mono">
            <Hinted id="sigma-stat-ge1" span><StatChip label="Moves ≥ 1 std dev" value={earningsSummaryStats.oneSig} total={earningsSummaryStats.total} color="text-amber-400" /></Hinted>
            <Hinted id="sigma-stat-ge2" span><StatChip label="Moves ≥ 2 std dev" value={earningsSummaryStats.twoSig} total={earningsSummaryStats.total} color="text-orange-400" /></Hinted>
            <Hinted id="sigma-stat-ge3" span><StatChip label="Moves ≥ 3 std dev" value={earningsSummaryStats.threeSig} total={earningsSummaryStats.total} color="text-red-400" /></Hinted>
            <span className="text-muted-foreground">|</span>
            <Hinted id="sigma-stat-up" span><StatChip label={upWord} value={earningsSummaryStats.winners} total={earningsSummaryStats.total} color={mv.upGreen ? "text-emerald-400" : "text-red-400"} /></Hinted>
            <Hinted id="sigma-stat-down" span><StatChip label={downWord} value={earningsSummaryStats.losers} total={earningsSummaryStats.total} color={mv.upGreen ? "text-red-400" : "text-emerald-400"} /></Hinted>
            {earningsSummaryStats.avgAbs != null && (
              <>
                <span className="text-muted-foreground">|</span>
                <Hinted id="sigma-stat-avg-abs"><span className="flex items-center gap-1" data-testid="sigma-stat-avg-abs">
                  <span className="text-muted-foreground uppercase tracking-wider">Avg move size (σ):</span>
                  <span className="text-foreground">{earningsSummaryStats.avgAbs.toFixed(2)}σ</span>
                </span></Hinted>
              </>
            )}
          </div>
        )}

        {/* Index banner */}
        {showIndices && (
          <div className="mt-2 text-[10px] font-mono">
            <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
              <Hinted id="sigma-index-label"><span className="inline-flex items-center gap-1 text-muted-foreground uppercase tracking-wider" data-testid="sigma-index-label">
                <GridIcon className="w-3 h-3" />
                {isEarningsMode ? "Index avg |σ| on these dates" : "Index σ today"}{isMetric ? " (price)" : ""}:
              </span></Hinted>
              <HintExplainer id="sigma-index" className="mr-1" />
              {INDEX_GROUP_ORDER.map((group) => {
                const isActive = activeIndexGroups.includes(group);
                return (
                  <Hinted key={group} id={`btn-index-group-${group}`}><button
                    type="button"
                    onClick={() => toggleIndexGroup(group)}
                    data-testid={`btn-index-group-${group}`}
                    className={`px-2 py-0.5 rounded border text-[10px] transition-colors ${
                      isActive
                        ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                        : "border-border bg-background text-muted-foreground hover:text-foreground hover:border-border"
                    }`}
                  >
                    {INDEX_GROUP_SHORT[group]}
                    {isActive && <span className="ml-1 text-amber-300">✓</span>}
                  </button></Hinted>
                );
              })}
              <span className="flex-1" />
              <Hinted id="btn-hide-indices"><button
                type="button"
                onClick={() => setShowIndices(false)}
                className="text-muted-foreground hover:text-foreground px-1"
                data-testid="btn-hide-indices"
              >
                <XIcon className="w-3 h-3" />
              </button></Hinted>
            </div>

            {!isEarningsMode && loadingIndexData && indexLiveRows.length === 0 && (
              <span className="text-muted-foreground">loading…</span>
            )}
            {isEarningsMode && indexEarningsData.length === 0 && earningsRows.length > 0 && (
              <span className="text-muted-foreground">computing…</span>
            )}

            {INDEX_GROUP_ORDER.filter((g) => activeIndexGroups.includes(g)).map((group) => {
              const liveEntries = isEarningsMode ? [] : indexLiveRows.filter((r) => r.group === group);
              const earningsEntries = isEarningsMode ? indexEarningsData.filter((r) => r.group === group) : [];
              if (liveEntries.length === 0 && earningsEntries.length === 0) return null;
              return (
                <div
                  key={group}
                  className="flex items-center gap-1.5 flex-wrap mb-1"
                  data-testid={`index-group-row-${group}`}
                >
                  <span className="inline-block w-[68px] text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85">
                    {INDEX_GROUP_SHORT[group]}:
                  </span>
                  {liveEntries.map((entry) => {
                    const lbl = sigmaLabel(entry.sigmaMove);
                    return (
                      <span
                        key={entry.ticker}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-background"
                        title={`${entry.name} — last: ${formatNum(entry.last)} · prev: ${formatNum(entry.previousClose)} · ${lookbackDays}d HV ann: ${entry.sigmaAnnualized != null ? (entry.sigmaAnnualized * 100).toFixed(1) + "%" : "—"} · EWMA ann: ${entry.sigmaEwmaAnnualized != null ? (entry.sigmaEwmaAnnualized * 100).toFixed(1) + "%" : "—"}`}
                        data-testid={`index-chip-${entry.ticker}`}
                      >
                        <span className="text-foreground font-bold">{entry.label}</span>
                        <span className={pctChangeColor(entry.pctChange)}>{formatPct(entry.pctChange)}</span>
                        <span className={`${sigmaColor(entry.sigmaMove)} ml-0.5`}>{formatSigma(entry.sigmaMove)}</span>
                        <span className={`text-[9px] uppercase ${lbl.color}`}>{lbl.label}</span>
                      </span>
                    );
                  })}
                  {earningsEntries.map((entry) => (
                    <span
                      key={entry.ticker}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-background"
                      title={`${entry.name} — avg signed σ: ${entry.avgSigma != null ? entry.avgSigma.toFixed(2) : "—"} · share |σ| ≥ 1: ${entry.pctAbsGte1 != null ? (entry.pctAbsGte1 * 100).toFixed(0) + "%" : "—"}`}
                      data-testid={`index-chip-${entry.ticker}`}
                    >
                      <span className="text-foreground font-bold">{entry.label}</span>
                      <span className="text-foreground">
                        {entry.avgAbsSigma != null ? `${entry.avgAbsSigma.toFixed(2)}σ` : "—"}
                      </span>
                      <span className="text-muted-foreground">
                        |σ|≥1: {entry.pctAbsGte1 != null ? `${(entry.pctAbsGte1 * 100).toFixed(0)}%` : "—"}
                      </span>
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {/* Show indices toggle (when hidden) */}
        {!showIndices && (
          <div className="mt-2">
            <Hinted id="btn-show-indices"><button
              type="button"
              onClick={() => setShowIndices(true)}
              className="inline-flex items-center gap-1 text-[10px] font-mono text-muted-foreground hover:text-foreground border border-border rounded px-2 py-0.5"
              data-testid="btn-show-indices"
            >
              <GridIcon className="w-3 h-3" />
              Show index σ
            </button></Hinted>
          </div>
        )}
      </div>

      {/* Classification + geo filters (subset the universe on-page) */}
      <div className="flex items-center gap-1.5 px-3 py-1 border-b border-border/50 bg-card/40 flex-wrap">
        <GroupScopeSlot scope={group}>
          <ClassificationFilters
            filters={classFilters}
            onFiltersChange={setClassFilters}
            search={tickerSearch}
            onSearchChange={setTickerSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={allowedTickers.size}
            totalCount={tickerList.length}
            testIdPrefix="sigma"
            extraFilters={geo.geoFilterUI}
          />
          <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider ml-auto">
            Basket
            <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
          </label>
        </GroupScopeSlot>
        {groupLoad && (
          <GroupRunNote loaded={groupLoad.loaded} total={groupPriceOnly.length} missing={groupLoad.missing} loading={groupLoad.loading} stopped={groupLoad.stopped} onCancel={() => { groupStop.current = true; }} testId="sigma-group-report" />
        )}
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveScopeTickers} available={loadedTickers} testIdPrefix="sigma-pin" />
        )}
      </div>

      {/* Distribution plots (cross-sectional + per-ticker) */}
      <div className="border-b border-border/50 bg-card/20">
        <div className="flex items-center gap-2 px-3 py-1">
          <Hinted id="sigma-dist-toggle"><button
            type="button"
            onClick={() => setShowDistributions((v) => !v)}
            className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
            data-testid="sigma-dist-toggle"
          >
            {showDistributions ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
            σ-move distributions
          </button></Hinted>
          {showDistributions && (
            <div
              className="flex items-center rounded border border-border overflow-hidden text-[10px] font-mono ml-2"
            >
              <Hinted id="sigma-dist-lb-label"><span className="px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border" data-testid="sigma-dist-lb-label">
                Dist LB
              </span></Hinted>
              {DIST_LOOKBACK_OPTIONS.map((opt) => (
                <Hinted key={opt.label} id={`sigma-dist-lb-${opt.label}`}><button
                  type="button"
                  onClick={() => setDistLookback(opt.days)}
                  className={`px-2 py-0.5 transition-colors ${
                    distLookback === opt.days ? "bg-amber-500/15 text-amber-300" : "text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`sigma-dist-lb-${opt.label}`}
                >
                  {opt.label}
                </button></Hinted>
              ))}
              <Hinted id="sigma-dist-lb-custom"><input
                type="number"
                min={20}
                value={DIST_LOOKBACK_OPTIONS.some((o) => o.days === distLookback) ? "" : distLookback}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v) && v >= 20) setDistLookback(v);
                }}
                placeholder="d"
                className="w-12 px-1 py-0.5 bg-background border-l border-border text-[10px] focus:outline-none"
                data-testid="sigma-dist-lb-custom"
              /></Hinted>
            </div>
          )}
        </div>
        {showDistributions && (
          <div className="flex items-start gap-6 px-3 pb-2 flex-wrap">
            <Hinted id="sigma-dist-xsection" span><SigmaHistogram
              values={xsectionSigma}
              label={`Cross-section · ${isEarningsMode ? "earnings" : isPeriodMode ? `${periodWindow}-bar window` : horizonN === 1 ? "today" : `${horizonN}-bar`} σ-moves${!isEarningsMode && freq !== "daily" ? ` (${freq} bars)` : ""}`}
              sub={`${allowedTickers.size} tickers`}
              testid="sigma-dist-xsection"
            /></Hinted>
            <Hinted id="sigma-dist-ticker" span><SigmaHistogram
              values={tickerDist?.values ?? []}
              currentValue={tickerDist?.current ?? null}
              label={
                selectedTicker
                  ? `${selectedTicker} · ${distWindow === 1 ? "daily" : `${distWindow}d`} σ-moves`
                  : "Select a ticker row →"
              }
              sub={selectedTicker ? `last ${DIST_LOOKBACK_OPTIONS.find((o) => o.days === distLookback)?.label ?? `${distLookback}d`}` : undefined}
              testid="sigma-dist-ticker"
            /></Hinted>
          </div>
        )}
      </div>

      {/* Content area */}
      <div className="flex-1 overflow-auto">
        {/* Global error */}
        {globalError && (
          <div className="m-4 text-sm text-red-400 p-3 border border-red-500/30 rounded bg-red-500/5">
            {globalError}
          </div>
        )}

        {/* Live mode loading */}
        {!isEarningsMode && loadingHistory && liveRows.length === 0 && (
          <div className="flex items-center justify-center h-32">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">
              Loading {lookbackDays}-day vol (RV + EWMA) + percentile distribution…
            </span>
          </div>
        )}

        {/* Earnings mode loading */}
        {isEarningsMode && loadingEarnings && (
          <div className="flex items-center justify-center h-32">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">
              Computing sigma move per earnings print
              {earningsProgress ? ` · ${earningsProgress.done}/${earningsProgress.total} tickers` : ""}…
            </span>
          </div>
        )}

        {/* Earnings mode empty */}
        {isEarningsMode && !loadingEarnings && earningsRows.length === 0 && (
          <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
            No earnings prints found in the selected lookback window.
          </div>
        )}

        {/* Earnings table */}
        {isEarningsMode && !loadingEarnings && earningsRows.length > 0 && (() => {
          if (earningsBaseRows.length === 0) {
            if (groupGlobal && group.isBlank) return <GroupBlankNote scope={group} />;
            return (
              <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
                No tickers match "{tickerSearch}".
              </div>
            );
          }
          const filtered = earningsShownRows;
          const spyByDate = spyEarnByDate;
          const vnqByDate = vnqEarnByDate;
          const ef = (key: string) => <ColumnFilterButton cf={earningsCf} columnKey={key} rows={earningsBaseRows} />;
          const ecolCount = 13 + (showIndices ? 3 : 0);
          return (
            <>
            <ColumnFilterBar cf={earningsCf} shown={filtered.length} total={earningsBaseRows.length} className="px-3 py-1" />
            <table className="w-full text-[11px] font-mono" data-testid="sigma-earnings-table">
              <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
                <tr className="text-muted-foreground">
                  {SIGMA_EARNINGS_COLUMNS.map((d) => (
                    <SigmaTh key={d.key} def={d} ctx={earnColCtx} sort={earningsSort} onSort={toggleEarningsSort} filter={ef(d.key)} />
                  ))}
                  {showIndices && SIGMA_EARNINGS_INDEX_COLUMNS.map((d) => (
                    <SigmaTh key={d.key} def={d} ctx={earnColCtx} sort={earningsSort} onSort={toggleEarningsSort} filter={ef(d.key)} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={ecolCount} className="px-3 py-6 text-center text-muted-foreground" data-testid="sigma-earnings-colfilter-empty">
                      No rows match the column filters.
                    </td>
                  </tr>
                )}
                {filtered.map((row, idx) => {
                  const lbl = sigmaLabel(row.sigmaMove);
                  const dateDisplay =
                    row.reactionDate === row.earningsDate
                      ? row.earningsDate
                      : `${row.earningsDate} → ${row.reactionDate}`;
                  const spySigma = spyByDate?.get(row.reactionDate) ?? null;
                  const vnqSigma = vnqByDate?.get(row.reactionDate) ?? null;
                  const deltaSigmaVsSpy =
                    row.sigmaMove != null && spySigma != null ? row.sigmaMove - spySigma : null;
                  return (
                    <tr
                      key={`${row.ticker}-${row.earningsDate}-${idx}`}
                      onClick={() => setSelectedTicker(row.ticker)}
                      className={`border-b border-border/50 cursor-pointer ${selectedTicker === row.ticker ? "bg-amber-500/10" : "hover:bg-ink/5"}`}
                      data-testid={`sigma-earnings-row-${row.ticker}`}
                    >
                      <td className="px-3 py-1.5 text-foreground" title={dateDisplay}>
                        {row.earningsDate}
                      </td>
                      <td className="px-3 py-1.5 font-bold text-foreground whitespace-nowrap">
                        {row.ticker}
                        <OpenInChartsButton ticker={row.ticker} source="Event Lab · Sigma" className="ml-1.5"
                          testId={`sigma-earnings-open-charts-${row.ticker}-${idx}`} />
                      </td>
                      <td className="px-3 py-1.5 text-muted-foreground truncate max-w-[260px]" title={row.name}>
                        {row.name}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatNum(row.closeOnDate)}</td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground">{formatNum(row.priorClose)}</td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.dollarChange))}`}>
                        {formatNumSigned(row.dollarChange)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.pctChange))}`}>
                        {fmtMove(row.pctChange)}
                      </td>
                      <td
                        className="px-3 py-1.5 text-right text-muted-foreground"
                        title={
                          row.sigmaDaily != null
                            ? `per bar: ${fmtVolBar(row.sigmaDaily)} · window: ${row.hvWindow} returns ending ${row.priorDate}`
                            : undefined
                        }
                      >
                        {row.note && row.sigmaAnnualized == null ? <span className="text-muted-foreground dark:text-muted-foreground/85" title={row.noteTitle}>—</span> : fmtVol(row.sigmaAnnualized)}
                      </td>
                      <td
                        className="px-3 py-1.5 text-right text-muted-foreground"
                        title={
                          row.sigmaEwmaDaily != null
                            ? `EWMA per bar (λ=${EWMA_LAMBDA}): ${fmtVolBar(row.sigmaEwmaDaily)} · ending ${row.priorDate}`
                            : undefined
                        }
                      >
                        {fmtVol(row.sigmaEwmaAnnualized)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMove))}`} data-testid={row.note ? `sigma-note-${row.ticker}` : undefined}>
                        {row.note && row.sigmaMove == null ? <span className="text-muted-foreground dark:text-muted-foreground/85 text-[10px]" title={row.noteTitle}>— {row.note}</span> : formatSigma(row.sigmaMove)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMoveEwma))}`}
                        title={row.sigmaMoveEwma != null ? `Log return / (σ_EWMA · √${horizonN})` : undefined}
                      >
                        {formatSigma(row.sigmaMoveEwma)}
                      </td>
                      <td className={`px-3 py-1.5 text-right text-[10px] uppercase tracking-wider ${lbl.color}`}>
                        {lbl.label}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${percentileColor(row.percentile)}`}
                        title={
                          row.percentile != null
                            ? `Rank of ${horizonN}-day log return in trailing ${row.percentileN} obs (${lookbackDays}d window)`
                            : undefined
                        }
                      >
                        {formatPercentile(row.percentile)}
                      </td>
                      {showIndices && (
                        <>
                          <td
                            className={`px-3 py-1.5 text-right ${sigmaColor(spySigma)}`}
                            data-testid={`spy-sigma-${row.ticker}-${row.earningsDate}`}
                          >
                            {formatSigma(spySigma)}
                          </td>
                          <td className={`px-3 py-1.5 text-right ${sigmaColor(vnqSigma)}`}>
                            {formatSigma(vnqSigma)}
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right ${sigmaColor(deltaSigmaVsSpy)}`}
                            title="Stock σ minus SPY σ on the same day. Positive = stock moved more than market."
                          >
                            {formatSigma(deltaSigmaVsSpy)}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          );
        })()}

        {/* Live table */}
        {mode === "live" && liveRows.length > 0 && (() => {
          if (liveBaseRows.length === 0) {
            if (groupGlobal && group.isBlank) return <GroupBlankNote scope={group} />;
            return (
              <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
                No tickers match "{tickerSearch}".
              </div>
            );
          }
          const filtered = liveShownRows;
          const lf = (key: string) => <ColumnFilterButton cf={liveCf} columnKey={key} rows={liveBaseRows as SigmaFilterRow[]} />;
          return (
            <>
            <ColumnFilterBar cf={liveCf} shown={filtered.length} total={liveBaseRows.length} className="px-3 py-1" />
            <table className="w-full text-[11px] font-mono" data-testid="sigma-live-table">
              <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
                {analogDailyOk && (
                  <tr className="text-muted-foreground" data-testid="sigma-live-section-row">
                    <th colSpan={SIGMA_LIVE_COLUMNS.length} />
                    <th colSpan={SIGMA_ANALOG_COLUMNS.filter((d) => !d.filterOnly).length} className="px-3 pt-1.5 text-center font-semibold border-b border-border/60" data-testid="sigma-analog-section">{SIGMA_ANALOG_SECTION}</th>
                    {onOpenStudy && <th />}
                  </tr>
                )}
                <tr className="text-muted-foreground">
                  {SIGMA_LIVE_COLUMNS.map((d) => (
                    <SigmaTh key={d.key} def={d} ctx={colCtx} sort={liveSort} onSort={toggleLiveSort} filter={lf(d.key)} />
                  ))}
                  {analogDailyOk && SIGMA_ANALOG_COLUMNS.filter((d) => !d.filterOnly).map((d) => (
                    <SigmaTh key={d.key} def={d} ctx={colCtx} sort={liveSort} onSort={toggleLiveSort} filter={lf(d.key)} />
                  ))}
                  {onOpenStudy && <th className="px-1 py-2 w-8 align-bottom font-bold" data-testid="sigma-live-head-study" data-col="study"><Hinted id="sigma-live-head-study" span><span>Study</span></Hinted></th>}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={(onOpenStudy ? 13 : 12) + (analogDailyOk ? 4 : 0)} className="px-3 py-6 text-center text-muted-foreground" data-testid="sigma-live-colfilter-empty">
                      No rows match the column filters.
                    </td>
                  </tr>
                )}
                {/* Index rows (inline in live table) */}
                {showIndices &&
                  indexLiveShownRows.map((entry) => {
                    const lbl = sigmaLabel(entry.sigmaMove);
                    return (
                      <tr
                        key={`idx-${entry.ticker}`}
                        className="border-b border-border bg-amber-500/5 hover:bg-amber-500/10"
                        data-testid={`index-row-${entry.ticker}`}
                      >
                        <td className="px-3 py-1.5 font-bold text-amber-300 whitespace-nowrap">
                          {entry.label}
                          <OpenInChartsButton ticker={entry.ticker} source="Event Lab · Sigma" className="ml-1.5"
                            testId={`sigma-index-open-charts-${entry.ticker}`} />
                        </td>
                        <td
                          className="px-3 py-1.5 text-muted-foreground truncate max-w-[280px] italic"
                          title={isMetric ? `${entry.name} — benchmark, on price` : entry.name}
                        >
                          {entry.name}{isMetric ? " · price" : ""}
                        </td>
                        <td className="px-3 py-1.5 text-right">{formatNum(entry.last)}</td>
                        <td className="px-3 py-1.5 text-right text-muted-foreground">
                          {formatNum(entry.previousClose)}
                        </td>
                        <td className={`px-3 py-1.5 text-right ${pctChangeColor(entry.dollarChange)}`}>
                          {formatNumSigned(entry.dollarChange)}
                        </td>
                        <td className={`px-3 py-1.5 text-right ${pctChangeColor(entry.pctChange)}`}>
                          {formatPct(entry.pctChange)}
                        </td>
                        <td
                          className="px-3 py-1.5 text-right text-muted-foreground"
                          title={
                            entry.sigmaDaily != null
                              ? `daily: ${(entry.sigmaDaily * 100).toFixed(2)}% · window: ${entry.hvWindow} returns`
                              : undefined
                          }
                        >
                          {entry.sigmaAnnualized != null ? `${(entry.sigmaAnnualized * 100).toFixed(1)}%` : "—"}
                        </td>
                        <td
                          className="px-3 py-1.5 text-right text-muted-foreground"
                          title={
                            entry.sigmaEwmaDaily != null
                              ? `EWMA daily (λ=${EWMA_LAMBDA}): ${(entry.sigmaEwmaDaily * 100).toFixed(2)}%`
                              : undefined
                          }
                        >
                          {entry.sigmaEwmaAnnualized != null
                            ? `${(entry.sigmaEwmaAnnualized * 100).toFixed(1)}%`
                            : "—"}
                        </td>
                        <td className={`px-3 py-1.5 text-right ${sigmaColor(entry.sigmaMove)}`}>
                          {formatSigma(entry.sigmaMove)}
                        </td>
                        <td className={`px-3 py-1.5 text-right ${sigmaColor(entry.sigmaMoveEwma)}`}>
                          {formatSigma(entry.sigmaMoveEwma)}
                        </td>
                        <td className={`px-3 py-1.5 text-right text-[10px] uppercase tracking-wider ${lbl.color}`}>
                          {lbl.label}
                        </td>
                        <td
                          className={`px-3 py-1.5 text-right ${percentileColor(entry.percentile)}`}
                          title={
                            entry.percentile != null
                              ? `Rank of ${horizonN}-day log return in trailing ${entry.percentileN} obs (${lookbackDays}d window)`
                              : undefined
                          }
                        >
                          {formatPercentile(entry.percentile)}
                        </td>
                      </tr>
                    );
                  })}
                {/* REIT universe rows */}
                {filtered.map((row) => {
                  const lbl = sigmaLabel(row.sigmaMove);
                  const an = row.analog;
                  const subSigma = row.sigmaMove != null && Math.abs(row.sigmaMove) < ANALOG_MIN_SIGMA;
                  const anCell = (h: number) => {
                    if (!analogDailyOk) return null;
                    // h = the column's slot key (1 / 5 / 20); the result's horizons follow the bar size.
                    const slot = (ANALOG_SLOT_KEYS as readonly number[]).indexOf(h);
                    const med = an ? an.stats[slot]?.median ?? null : null;
                    const cont = an ? an.continuation[slot]?.pSameSign ?? null : null;
                    const dim = !an || an.thin || an.n === 0;
                    return (
                      <td className={`px-2 py-1 text-right leading-tight ${dim ? "text-muted-foreground dark:text-muted-foreground/85" : ""}`} data-testid={`sigma-analog-${h}-${row.ticker}`}>
                        {subSigma || row.sigmaMove == null ? "" : an && an.n > 0 ? (
                          <>
                            <div className={dim ? "" : pctChangeColor(tn(med))}>{med == null ? "—" : lvl != null ? fmtChange(med, mv.unit, 2) : `${med >= 0 ? "+" : ""}${med.toFixed(1)}%`}</div>
                            <div className="text-[9px] text-muted-foreground">{cont == null ? "" : `${Math.round(cont * 100)}% on`}</div>
                          </>
                        ) : an === undefined ? <span className="text-muted-foreground dark:text-muted-foreground/85">…</span> : "—"}
                      </td>
                    );
                  };
                  return (
                    <React.Fragment key={row.ticker}>
                    <tr
                      onClick={() => setSelectedTicker(row.ticker)}
                      className={`border-b border-border/50 cursor-pointer ${selectedTicker === row.ticker ? "bg-amber-500/10" : "hover:bg-ink/5"}`}
                      data-testid={`sigma-row-${row.ticker}`}
                    >
                      <td className="px-3 py-1.5 font-bold text-foreground whitespace-nowrap">
                        {row.ticker}
                        {isMetric && <ValuationRowMark ticker={row.ticker} metrics={[seriesMetric]} />}
                        <OpenInChartsButton ticker={row.ticker} source="Event Lab · Sigma" className="ml-1.5"
                          testId={`sigma-open-charts-${row.ticker}`} />
                      </td>
                      <td
                        className="px-3 py-1.5 text-muted-foreground truncate max-w-[280px]"
                        title={row.name}
                      >
                        {row.name}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatNum(row.last)}</td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground">
                        {formatNum(row.previousClose)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.dollarChange))}`}>
                        {formatNumSigned(row.dollarChange)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.pctChange))}`}>
                        {fmtMove(row.pctChange)}
                      </td>
                      <td
                        className="px-3 py-1.5 text-right text-muted-foreground"
                        title={
                          row.sigmaDaily != null
                            ? `per bar: ${fmtVolBar(row.sigmaDaily)} · window: ${row.hvWindow} returns`
                            : undefined
                        }
                      >
                        {row.note && row.sigmaAnnualized == null ? <span className="text-muted-foreground dark:text-muted-foreground/85" title={row.noteTitle}>—</span> : fmtVol(row.sigmaAnnualized)}
                      </td>
                      <td
                        className="px-3 py-1.5 text-right text-muted-foreground"
                        title={
                          row.sigmaEwmaDaily != null
                            ? `EWMA per bar (λ=${EWMA_LAMBDA}): ${fmtVolBar(row.sigmaEwmaDaily)}`
                            : undefined
                        }
                      >
                        {fmtVol(row.sigmaEwmaAnnualized)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMove))}`} data-testid={row.note ? `sigma-note-${row.ticker}` : undefined}>
                        {row.note && row.sigmaMove == null ? <span className="text-muted-foreground dark:text-muted-foreground/85 text-[10px]" title={row.noteTitle}>— {row.note}</span> : formatSigma(row.sigmaMove)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMoveEwma))}`}
                        title={row.sigmaMoveEwma != null ? `Log return / (σ_EWMA · √${horizonN})` : undefined}
                      >
                        {formatSigma(row.sigmaMoveEwma)}
                      </td>
                      <td className={`px-3 py-1.5 text-right text-[10px] uppercase tracking-wider ${lbl.color}`}>
                        {lbl.label}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${percentileColor(row.percentile)}`}
                        title={
                          row.percentile != null
                            ? `Rank of ${horizonN}-day log return in trailing ${row.percentileN} obs (${lookbackDays}d window)`
                            : undefined
                        }
                      >
                        {formatPercentile(row.percentile)}
                      </td>
                      {analogDailyOk && (
                        <td className={`px-2 py-1 text-right ${an && an.n > 0 ? "cursor-pointer hover:text-primary" : "text-muted-foreground dark:text-muted-foreground/85"} ${an?.thin ? "text-muted-foreground dark:text-muted-foreground/85" : ""}`}
                          data-testid={`sigma-analog-n-${row.ticker}`}
                          title={subSigma ? `Under ${ANALOG_MIN_SIGMA}σ today — not a move, nothing to match` : an ? (an.thin ? `${an.n} past days — thin sample (< ${THIN_N})` : `${an.n} past days — click for the list`) : undefined}
                          onClick={(e) => { if (!an || an.n === 0 || subSigma) return; e.stopPropagation(); setAnalogOpen((o) => (o === row.ticker ? null : row.ticker)); }}>
                          {subSigma ? <span className="text-muted-foreground dark:text-muted-foreground/85">&lt;{ANALOG_MIN_SIGMA}σ</span> : an ? an.n : row.sigmaMove == null ? "" : <span className="text-muted-foreground dark:text-muted-foreground/85">…</span>}
                        </td>
                      )}
                      {anCell(1)}
                      {anCell(5)}
                      {anCell(20)}
                      {onOpenStudy && (
                        <td className="px-1 py-1.5 text-center">
                          {row.sigmaMove != null && !isMetric && (
                            <Hinted id="sigma-study"><button
                              className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/85 hover:text-primary hover:bg-accent"
                              onClick={(e) => {
                                e.stopPropagation();
                                openStudyFor(row);
                              }}
                              data-testid={`sigma-study-${row.ticker}`}
                            >
                              <FlaskConical className="w-3 h-3" />
                            </button></Hinted>
                          )}
                        </td>
                      )}
                    </tr>
                    {analogDailyOk && analogOpen === row.ticker && an && an.n > 0 && row.sigmaMove != null && !subSigma && (
                      <tr>
                        <td colSpan={(onOpenStudy ? 13 : 12) + 4} className="p-0">
                          <SigmaAnalogPanel
                            ticker={row.ticker}
                            z={row.sigmaMove}
                            window={lookbackDays}
                            result={an}
                            excludeEarnings={analogCfg.excludeEarnings === "pm1d"}
                            live={!isMetric && !!marketState && marketState !== "CLOSED"}
                            onStudy={onOpenStudy && !isMetric ? () => openStudyFor(row) : undefined}
                            unit={lvl != null ? mv.unit : "%"}
                            metric={isMetric ? mv.metric : undefined}
                            freq={freq}
                          />
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            </>
          );
        })()}

        {/* Period table */}
        {mode === "period" && periodRows.length > 0 && (() => {
          if (periodBaseRows.length === 0) {
            if (groupGlobal && group.isBlank) return <GroupBlankNote scope={group} />;
            return (
              <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
                No tickers match the current filters.
              </div>
            );
          }
          const filtered = periodShownRows;
          const pf = (key: string) => <ColumnFilterButton cf={periodCf} columnKey={key} rows={periodBaseRows as SigmaFilterRow[]} />;
          return (
            <>
            <ColumnFilterBar cf={periodCf} shown={filtered.length} total={periodBaseRows.length} className="px-3 py-1" />
            <table className="w-full text-[11px] font-mono" data-testid="sigma-period-table">
              <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
                <tr className="text-muted-foreground">
                  {SIGMA_PERIOD_COLUMNS.map((d) => (
                    <SigmaTh key={d.key} def={d} ctx={colCtx} sort={liveSort} onSort={toggleLiveSort} filter={pf(d.key)} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-3 py-6 text-center text-muted-foreground" data-testid="sigma-period-colfilter-empty">
                      No rows match the column filters.
                    </td>
                  </tr>
                )}
                {filtered.map((row) => {
                  const lbl = sigmaLabel(row.sigmaMove);
                  return (
                    <tr
                      key={row.ticker}
                      onClick={() => setSelectedTicker(row.ticker)}
                      className={`border-b border-border/50 cursor-pointer ${selectedTicker === row.ticker ? "bg-amber-500/10" : "hover:bg-ink/5"}`}
                      data-testid={`sigma-period-row-${row.ticker}`}
                    >
                      <td className="px-3 py-1.5 font-bold text-foreground whitespace-nowrap">
                        {row.ticker}
                        <OpenInChartsButton ticker={row.ticker} source="Event Lab · Sigma" className="ml-1.5"
                          testId={`sigma-period-open-charts-${row.ticker}`} />
                      </td>
                      <td className="px-3 py-1.5 text-muted-foreground truncate max-w-[280px]" title={row.name}>{row.name}</td>
                      <td className="px-3 py-1.5 text-right">{formatNum(row.last)}</td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground">{formatNum(row.previousClose)}</td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.dollarChange))}`}>{formatNumSigned(row.dollarChange)}</td>
                      <td className={`px-3 py-1.5 text-right ${pctChangeColor(tn(row.pctChange))}`}>{fmtMove(row.pctChange)}</td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground" title={row.sigmaDaily != null ? `per bar: ${fmtVolBar(row.sigmaDaily)} · window: ${row.hvWindow} returns` : undefined}>
                        {row.note && row.sigmaAnnualized == null ? <span className="text-muted-foreground dark:text-muted-foreground/85" title={row.noteTitle}>—</span> : fmtVol(row.sigmaAnnualized)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground" title={row.sigmaEwmaDaily != null ? `EWMA per bar (λ=${EWMA_LAMBDA}): ${fmtVolBar(row.sigmaEwmaDaily)}` : undefined}>
                        {fmtVol(row.sigmaEwmaAnnualized)}
                      </td>
                      <td className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMove))}`} data-testid={row.note ? `sigma-period-note-${row.ticker}` : undefined}>{row.note && row.sigmaMove == null ? <span className="text-muted-foreground dark:text-muted-foreground/85 text-[10px]" title={row.noteTitle}>— {row.note}</span> : formatSigma(row.sigmaMove)}</td>
                      <td className={`px-3 py-1.5 text-right ${sigmaColor(tn(row.sigmaMoveEwma))}`} title={row.sigmaMoveEwma != null ? `Log return / (σ_EWMA · √${periodWindow})` : undefined}>
                        {formatSigma(row.sigmaMoveEwma)}
                      </td>
                      <td className={`px-3 py-1.5 text-right text-[10px] uppercase tracking-wider ${lbl.color}`}>{lbl.label}</td>
                      <td className={`px-3 py-1.5 text-right ${percentileColor(row.percentile)}`} title={row.percentile != null ? `Rank of ${periodWindow}-${barUnit} log return in trailing ${row.percentileN} obs (${lookbackDays}-${barUnit} window)` : undefined}>
                        {formatPercentile(row.percentile)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          );
        })()}
      </div>
    </div>
  );
}
