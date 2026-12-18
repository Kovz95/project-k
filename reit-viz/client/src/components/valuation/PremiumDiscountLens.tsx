// Premium ÷ Discount lens of the Valuation Workbench (docs/valuation-pairs-consolidation-plan.md X3):
// the former Premium / Discount page body, hosted by pages/ValuationWorkbench.tsx. The
// Workbench subject (ticker or A/B pair) flows in as the target (a pair opens Ticker mode
// vs B); target changes made here flow back out. Workspace tab key, templates store,
// hand-off keys and every testid are unchanged.
// (Body reconstructed from recovered-bundle/PremiumDiscount-CTjk2iA0.js on 2026-06-12.)
import { syncChartsByTime } from "@/lib/chartView";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { getClassTaxonomy, taxonomyLabelMap } from "@/lib/classTaxonomy";
import {
  ClassFilterRow, classFilterChoices, deserializeClassFilters, emptyClassFilters, hasClassFilters, matchesClassFilters, serializeClassFilters, type ClassFilters,
} from "@/components/ClassificationFilters";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { useState, useEffect, useMemo, useCallback, useRef, useDeferredValue } from "react";
import * as React from "react";
import MetricPicker, { inCategories, VALUATION_CATEGORIES } from "@/components/MetricPicker";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import UnifiedTickerPicker from "@/components/UnifiedTickerPicker";
import { createLucideIcon } from "@/lib/createLucideIcon";
import { createChart, ColorType, CrosshairMode, AreaSeries, LineSeries, HistogramSeries, BarSeries } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import { usePersistedState } from "@/lib/persistedState";
import { useTableSort } from "@/lib/useTableSort";
import { PagePresets } from "@/components/PagePresets";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useBaskets } from "@/lib/useBaskets";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { getTickers, fixedNoNegZero, metricDecimals } from "@/lib/dataService";
import { reportedEarningsDates } from "@/lib/reportedEarnings";
import { filterTickersByDimension } from "@/lib/dataService";
import { getCapWeightedBasketSeries } from "@/lib/basketAggregation";
import { getGroupMedianSeries } from "@/lib/dataService";
import { computePremiumSeries } from "@/lib/premiumDiscount";
import { getMetricSeries } from "@/lib/dataService";
import { computePremiumDiff } from "@/lib/premiumDiscount";
import { computePremiumDiffAbs } from "@/lib/premiumDiscount";
import { getCloseSeries } from "@/lib/dataService";
import { getCapWeightedPriceSeries } from "@/lib/basketAggregation";
import { EarningsDatePrimitive } from "@/lib/earningsPrimitive";
import { BasketEditorPanel } from "@/lib/basketEditorPanel";
import { CLASSIFICATION_DIMENSIONS } from "@/lib/dataService";
import { crossCorrelate } from "@/lib/crossCorrelation";
import { findBestLag } from "@/lib/crossCorrelation";
import { percentileRank, historyContext } from "@/lib/valuationContext";
import { computeStats } from "@/lib/computeStats";
import { computeRollingCorr } from "@/lib/rollingCorr";
import { useGridColor } from "@/lib/gridPref";
import { useResolvedTheme } from "@/lib/theme";
import { themed, guardLine } from "@/lib/chartTheme";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import DateInput from "@/components/DateInput";
import { LayoutDashboard as LayoutIcon } from "lucide-react";
import { Download } from "lucide-react";
import { Loader2 } from "lucide-react";
import { TrendingUp } from "lucide-react";
import { TrendingDown } from "lucide-react";
import { X, Calendar, Maximize2, Minimize2, CandlestickChart, ChevronLeft, LineChart } from "lucide-react";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import type { ActiveIndicators } from "@/components/ChartPane";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { renderBandIndicators } from "@/lib/bandIndicators";
import { getInstances, setInstances, useAlertStoreRev } from "@/lib/indicatorInstances";
import { useLocation } from "wouter";
import { parseAttributionPair } from "@/lib/attribution";
const XIcon = X;
import { useUniverseDefaults } from "@/lib/universeDefaults";
import { useUniverse } from "@/lib/universeContext";
import { useUniverseSignature } from "@/lib/universeSignature";
import { valuationHighIsCheap, premiumScore, growthScore, pdVerdict } from "@/lib/rvVerdict";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import { useDataRev } from "@/lib/dataRefresh";

// Peer / group fetcher: one series per name — slim, not the full record.
const slimMetricSeries = (ticker: string, metric: string) => getMetricSeries(ticker, metric, { slim: true });

const MapPin = createLucideIcon("MapPin", [
  ["path", { d: "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0", key: "1r0f0z" }],
  ["circle", { cx: "12", cy: "10", r: "3", key: "ilqhr7" }],
]);

const Settings2 = createLucideIcon("Settings2", [
  ["path", { d: "M20 7h-9", key: "3s1dr2" }],
  ["path", { d: "M14 17H5", key: "gfn3mx" }],
  ["circle", { cx: "17", cy: "17", r: "3", key: "18b49y" }],
  ["circle", { cx: "7", cy: "7", r: "3", key: "dfmy0x" }],
]);

const VALUATION_METRICS = [
  { id: "P/FFO FY2", label: "P/FFO FY2" },
  { id: "P/FFO LTM", label: "P/FFO LTM" },
  { id: "P/AFFO FY2", label: "P/AFFO FY2" },
  { id: "EV/EBITDA FY2", label: "EV/EBITDA FY2" },
  { id: "EV/EBITDA LTM", label: "EV/EBITDA LTM" },
  { id: "P/E FY2", label: "P/E FY2" },
  { id: "P/E LTM", label: "P/E LTM" },
  { id: "P/S FY2", label: "P/S FY2" },
  { id: "P/S LTM", label: "P/S LTM" },
  { id: "Dividend Yield", label: "Dividend Yield" },
  { id: "FFO Yield FY2", label: "FFO Yield FY2" },
  { id: "AFFO Yield FY2", label: "AFFO Yield FY2" },
];

const GROWTH_METRICS = [
  { id: "EPS Growth (Default)", label: "EPS Growth (Default)" },
  { id: "EPS Growth FY1 (Default)", label: "EPS Growth FY1 (Default)" },
  { id: "FY1 EPS Growth", label: "FY1 EPS Growth" },
  { id: "FY2 EPS Growth", label: "FY2 EPS Growth" },
  { id: "FY1 FFO Growth", label: "FY1 FFO Growth" },
  { id: "FY2 FFO Growth", label: "FY2 FFO Growth" },
  { id: "FY2 AFFO Growth", label: "FY2 AFFO Growth" },
  { id: "FY1 EBITDA Growth", label: "FY1 EBITDA Growth" },
  { id: "FY2 EBITDA Growth", label: "FY2 EBITDA Growth" },
  { id: "Sales LTM YoY%", label: "Sales LTM YoY %" },
];

// Picker helpers: the curated lists stay pinned ("Common") on top of the
// category-complete, searchable pickers; the Default pseudo-metrics keep their
// own "Default" group. Labels come from the curated entries where they differ.
const PD_LABELS: Record<string, string> = Object.fromEntries([...VALUATION_METRICS, ...GROWTH_METRICS].map((m) => [m.id, m.label]));
const pdMetricLabel = (m: string) => PD_LABELS[m] ?? m;
const valCommonGroups = [{ category: "Common", metrics: VALUATION_METRICS.map((m) => m.id) }];
const growthCommonGroups = [{ category: "Common", metrics: GROWTH_METRICS.filter((m) => !/\(Default\)$/.test(m.id)).map((m) => m.id) }];

const DIMENSION_LABELS: Record<string, string> = taxonomyLabelMap({
  economy: "Economy",
  sector: "Sector",
  subsector: "Subsector",
  industryGroup: "Industry Group",
  industry: "Industry",
  subindustry: "Subindustry",
});

const CHART_IDS = ["premium", "growth", "ratio", "rollCorr", "relReturn", "relRatio", "rawRatio", "rvVerdictTs", "similar"];

const CHART_LABELS: Record<string, string> = {
  premium: "Premium",
  growth: "Growth Diff",
  ratio: "Prem ÷ Δg",
  rollCorr: "Rolling Corr",
  relReturn: "Rel Return",
  relRatio: "Rel Strength",
  rawRatio: "A / B Ratio",
  rvVerdictTs: "RV Verdict",
  similar: "Similar Setups",
};

// Analog matched-dates table: fwd returns are already in % units (shown as "+5.3").
// Headers + hover text (docs/plain-english-headers-plan.md C5); the filter labels are the headers.
const ANALOG_HEAD: Record<string, { header: string; hint: { does: string; read?: string } }> = {
  date: { header: "Date", hint: { does: "Past date whose (premium, growth gap) setup was closest to today's." } },
  zPrem: { header: "Premium z then", hint: { does: "Peer premium on that date in standard deviations from its average, using only data up to that date." } },
  zGrowth: { header: "Growth gap z then", hint: { does: "Growth differential vs the comparison on that date in standard deviations, using only data up to that date." } },
  distance: { header: "Match distance", hint: { does: "Distance from today's (premium z, growth gap z) point.", read: "Lower = closer match." } },
  fwd3M: { header: "Fwd 3M vs comp (pp)", hint: { does: "Subject's simple % return minus the comparison's over the next 63 trading days." } },
  fwd6M: { header: "Fwd 6M vs comp (pp)", hint: { does: "Subject's simple % return minus the comparison's over the next 126 trading days." } },
  fwd1Y: { header: "Fwd 1Y vs comp (pp)", hint: { does: "Subject's simple % return minus the comparison's over the next 252 trading days." } },
};
const ANALOG_COLUMNS: FilterColumn<any>[] = [
  { key: "date", type: "date", label: ANALOG_HEAD.date.header, get: (m) => m.date },
  { key: "zPrem", type: "num", label: ANALOG_HEAD.zPrem.header, get: (m) => m.zPrem },
  { key: "zGrowth", type: "num", label: ANALOG_HEAD.zGrowth.header, get: (m) => m.zGrowth },
  { key: "distance", type: "num", label: ANALOG_HEAD.distance.header, get: (m) => m.distance },
  { key: "fwd3M", type: "num", label: ANALOG_HEAD.fwd3M.header, get: (m) => m.fwd3M },
  { key: "fwd6M", type: "num", label: ANALOG_HEAD.fwd6M.header, get: (m) => m.fwd6M },
  { key: "fwd1Y", type: "num", label: ANALOG_HEAD.fwd1Y.header, get: (m) => m.fwd1Y },
];

const TRANSPARENT_COLOR = "transparent";
const TEXT_COLOR = "rgba(255,255,255,0.55)";
const GRID_LINE_COLOR = "rgba(255,255,255,0.05)";
const TODAY_MARKER_COLOR = "rgba(245,158,11,0.95)";
const ZERO_LINE_COLOR = "rgba(255,255,255,0.35)";
const ALL_REITS_KEY = "__ALL__"; // placeholder; actual value comes from persistedState

function formatPercent(val: number, decimals = 1): string {
  return Number.isFinite(val) ? `${val > 0 ? "+" : ""}${val.toFixed(decimals)}%` : "—";
}

function formatFixed(val: number, decimals = 2): string {
  return Number.isFinite(val) ? val.toFixed(decimals) : "—";
}

/** Growth differential Δg (already in percentage points — getMetricSeries
 *  scales decimal growth ×100): signed, the growth metric's decimals, "pp". */
function formatDeltaG(val: number, growthMetric: string): string {
  if (!Number.isFinite(val)) return "—";
  const s = fixedNoNegZero(val, metricDecimals(growthMetric));
  return `${parseFloat(s) > 0 ? "+" : ""}${s}pp`;
}

function toTimeValue(series: any[]) {
  return series.map((p) => ({ time: p.time, value: p.value }));
}

function parsePeriodFilter(str: string): ((date: string) => boolean) | null {
  const s = (str || "").trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return (x) => x.startsWith(s);
  if (/^\d{4}-\d{2}$/.test(s)) return (x) => x.startsWith(s);
  const qMatch = s.match(/^(\d{4})-Q([1-4])$/i);
  if (qMatch) {
    const year = qMatch[1];
    const q = parseInt(qMatch[2], 10);
    const mStart = String((q - 1) * 3 + 1).padStart(2, "0");
    const mEnd = String((q - 1) * 3 + 3).padStart(2, "0");
    const dateStart = `${year}-${mStart}`;
    const dateEnd = `${year}-${mEnd}`;
    return (d) => {
      const m = d.slice(0, 7);
      return m >= dateStart && m <= dateEnd;
    };
  }
  const rangeMatch = s.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
  if (rangeMatch) {
    let from = rangeMatch[1];
    let to = rangeMatch[2];
    if (from > to) {
      const tmp = from;
      from = to;
      to = tmp;
    }
    return (d) => d >= from && d <= to;
  }
  return null;
}

// ─── Main component ───────────────────────────────────────────────────────────
/** What the lens reports up for the Workbench's combined backtest modal. */
export interface PdTrackRecord {
  subject: string; comparison: string; valMetric: string; growthMetric: string; band: number;
  label: string; rationale: string;
  backtest: { attractive: PdBtStat | null; neutral: PdBtStat | null; expensive: PdBtStat | null; horizonDays: number; stepDays: number } | null;
}
export interface PdBtStat { n: number; median: number; hitRate: number }

interface PremiumDiscountLensProps {
  /** Workbench subject: a ticker, an "A/B" pair (→ Ticker mode vs B) or a basket (ignored). */
  subject?: string;
  onSubjectChange?: (subject: string) => void;
  /** One-shot request to set the valuation metric (first available of `metrics`). */
  valMetricRequest?: { metrics: string[]; seq: number } | null;
  onTrackRecord?: (t: PdTrackRecord | null) => void;
  /** Bumped by the Workbench on each /premium-discount entrance: re-read the screener hand-off key. */
  handoffSeq?: number;
}

export function PremiumDiscountLens({ subject = "", onSubjectChange, valMetricRequest, onTrackRecord, handoffSeq = 0 }: PremiumDiscountLensProps) {
  const [tickers, setTickers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState("");
  const [dimension, setDimension] = useState("subindustry");
  const {
    available: availableMetrics,
    valuationMetric: defaultValMetric,
    growthMetric: defaultGrowthMetric,
  } = useUniverseDefaults();
  const valMetricOverrideRef = useRef(false);
  const growthMetricOverrideRef = useRef(false);
  const [valMetric, setValMetric] = useState(defaultValMetric);
  const [growthMetric, setGrowthMetric] = useState(defaultGrowthMetric);
  const availableMetricsRef = useRef(availableMetrics);

  useEffect(() => {
    availableMetricsRef.current = availableMetrics;
  }, [availableMetrics]);

  const valMetricDefaultRef = useRef(defaultValMetric);
  const growthMetricDefaultRef = useRef(defaultGrowthMetric);
  useEffect(() => {
    valMetricDefaultRef.current = defaultValMetric;
  }, [defaultValMetric]);
  useEffect(() => {
    growthMetricDefaultRef.current = defaultGrowthMetric;
  }, [defaultGrowthMetric]);
  useEffect(() => {
    if (availableMetrics.size !== 0) {
      if (!valMetricOverrideRef.current && !availableMetrics.has(valMetric)) setValMetric(defaultValMetric);
      if (!growthMetricOverrideRef.current && !availableMetrics.has(growthMetric)) setGrowthMetric(defaultGrowthMetric);
    }
  }, [availableMetrics, defaultValMetric, defaultGrowthMetric, valMetric, growthMetric]);

  const [pinDate, setPinDate] = useState("");
  const [periodFilter, setPeriodFilter] = useState("");
  const [scatterView, setScatterView] = useState<"heatmap" | "points">("heatmap");
  const [rollWindow, setRollWindow] = useState(60);
  const [rollLag, setRollLag] = useState(0);
  const [similarN, setSimilarN] = useState(20);
  const [similarExclusion, setSimilarExclusion] = useState(252);
  const [similarMinGap, setSimilarMinGap] = useState(30);
  const [rvBand, setRvBand] = useState(0.2);
  const [showEarnings, setShowEarnings] = useState(false);
  const [earningsDates, setEarningsDates] = useState<string[]>([]);
  const [compareMode, setCompareMode] = useState<"peer" | "ticker" | "group" | "basket">("peer");
  const [peerTicker, setPeerTicker] = useState("");
  const [, navigate] = useLocation();
  // One chart takes over the whole chart grid (session-only, not persisted).
  const [maximizedChart, setMaximizedChart] = useState<string | null>(null);
  const [peerValueOverride, setPeerValueOverride] = useState("");
  // Narrows the peer group; empty leaves it whole. Lives in the workspace state.
  const [peerFilters, setPeerFilters] = useState<ClassFilters>(emptyClassFilters);
  const [groupADim, setGroupADim] = useState("subindustry");
  const [groupAValue, setGroupAValue] = useState("");
  const [groupBDim, setGroupBDim] = useState("subindustry");
  const [groupBValue, setGroupBValue] = useState(ALL_REITS_KEY);
  const [groupAKind, setGroupAKind] = useState<"classification" | "basket">("classification");
  const [groupBKind, setGroupBKind] = useState<"classification" | "basket">("classification");
  const [groupABasketId, setGroupABasketId] = useState("");
  const [groupBBasketId, setGroupBBasketId] = useState("");
  const [basketId, setBasketId] = useState<string | null>(null);
  const [basketAggregation, setBasketAggregation] = useState<"capWeighted" | "median">("capWeighted");
  const [visibleCharts, setVisibleCharts] = useState<Set<string>>(
    () => new Set(["premium", "growth", "relReturn", "similar"])
  );
  const [premiumSeries, setPremiumSeries] = useState<any[]>([]);
  const [growthSeries, setGrowthSeries] = useState<any[]>([]);
  const [peerCount, setPeerCount] = useState(0);
  const [peerLabel, setPeerLabel] = useState("");
  const [closesA, setClosesA] = useState<any[]>([]);
  const [closesB, setClosesB] = useState<any[]>([]);
  const [loadingCloses, setLoadingCloses] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [peerCountA, setPeerCountA] = useState(0);
  const [peerCountB, setPeerCountB] = useState(0);
  const [basketEditorOpen, setBasketEditorOpen] = useState(false);
  const showBasketEditor = basketEditorOpen;
  const setShowBasketEditor = setBasketEditorOpen;
  const { baskets, getBasket } = useBaskets();
  const [crosshairTime, setCrosshairTime] = useState<string | null>(null);
  const stateRestoredRef = useRef(false);

  // ── Workspace tab persistence ────────────────────────────────────────────
  // In-page series detail (per-chart expand): which chart + indicator
  // selections (persisted in the workspace; chart keys pr-ratio / pr-z).
  const [pdDetail, setPdDetail] = useState<string | null>(null);
  const [pdDetailIndicators, setPdDetailIndicators] = useState<Record<string, ActiveIndicators>>({});
  // Canonical indicators panel for the INLINE chart grid (keyed by CHART_IDS;
  // rvVerdictTs excluded — a discrete score histogram, indicators are
  // meaningless there). Distinct from pdDetailIndicators (the modal overlay).
  const [inlineIndicators, setInlineIndicators] = useState<Record<string, ActiveIndicators>>({});
  const inlineAlertRev = useAlertStoreRev(...Object.values(inlineIndicators)); // the Alert store's server answers
  const [showIndicators, setShowIndicators] = useState(false);
  const [indicatorPaneId, setIndicatorPaneId] = useState("premium");

  const cfAnalog = useColumnFilters(ANALOG_COLUMNS, { persistKey: "pd-analog-matches" });

  const captureState = useCallback(() => ({
    colFilters: cfAnalog.filters,
    target,
    dimension,
    valMetric,
    growthMetric,
    pinDate,
    periodFilter,
    rollWindow,
    rollLag,
    showEarnings,
    compareMode,
    peerTicker,
    peerValueOverride,
    peerFilters: serializeClassFilters(peerFilters),
    groupADim,
    groupAValue,
    groupBDim,
    groupBValue,
    groupAKind,
    groupBKind,
    groupABasketId,
    groupBBasketId,
    basketId,
    basketAggregation,
    visibleCharts: Array.from(visibleCharts),
    similarN,
    similarExclusion,
    similarMinGap,
    scatterView,
    rvBand,
    pdDetailIndicators,
    inlineIndicators,
    showIndicators,
  }), [
    target, dimension, valMetric, growthMetric, pinDate, periodFilter, rollWindow, rollLag,
    showEarnings, compareMode, peerTicker, peerValueOverride, peerFilters, groupADim, groupAValue, groupBDim,
    groupBValue, groupAKind, groupBKind, groupABasketId, groupBBasketId, basketId,
    basketAggregation, visibleCharts, similarN, similarExclusion, similarMinGap, scatterView, rvBand,
    pdDetailIndicators, inlineIndicators, showIndicators, cfAnalog.filters,
  ]);

  const applyState = useCallback((data: any) => {
    if (!data) return;
    if (typeof data.target === "string" && data.target) setTarget(data.target);
    if (typeof data.dimension === "string" && data.dimension) setDimension(data.dimension);
    if (typeof data.valMetric === "string" && data.valMetric) {
      const avail = availableMetricsRef.current;
      avail.size === 0 || avail.has(data.valMetric) ? setValMetric(data.valMetric) : setValMetric(valMetricDefaultRef.current);
    }
    if (typeof data.growthMetric === "string" && data.growthMetric) {
      const avail = availableMetricsRef.current;
      avail.size === 0 || avail.has(data.growthMetric) ? setGrowthMetric(data.growthMetric) : setGrowthMetric(growthMetricDefaultRef.current);
    }
    if (typeof data.pinDate === "string") setPinDate(data.pinDate);
    if (typeof data.periodFilter === "string") setPeriodFilter(data.periodFilter);
    if (data.scatterView === "heatmap" || data.scatterView === "points") setScatterView(data.scatterView);
    if (typeof data.rollWindow === "number" && data.rollWindow > 1) setRollWindow(data.rollWindow);
    if (typeof data.rollLag === "number" && Number.isFinite(data.rollLag)) setRollLag(data.rollLag);
    if (typeof data.showEarnings === "boolean") setShowEarnings(data.showEarnings);
    if (data.compareMode === "peer" || data.compareMode === "ticker" || data.compareMode === "group" || data.compareMode === "basket") setCompareMode(data.compareMode);
    if (typeof data.peerTicker === "string") setPeerTicker(data.peerTicker);
    if (typeof data.peerValueOverride === "string") setPeerValueOverride(data.peerValueOverride);
    if (data.peerFilters) setPeerFilters(deserializeClassFilters(data.peerFilters));
    if (typeof data.groupADim === "string") setGroupADim(data.groupADim);
    if (typeof data.groupAValue === "string") setGroupAValue(data.groupAValue);
    if (typeof data.groupBDim === "string") setGroupBDim(data.groupBDim);
    if (typeof data.groupBValue === "string") setGroupBValue(data.groupBValue);
    if (data.groupAKind === "classification" || data.groupAKind === "basket") setGroupAKind(data.groupAKind);
    if (data.groupBKind === "classification" || data.groupBKind === "basket") setGroupBKind(data.groupBKind);
    if (typeof data.groupABasketId === "string") setGroupABasketId(data.groupABasketId);
    if (typeof data.groupBBasketId === "string") setGroupBBasketId(data.groupBBasketId);
    if (data.basketAggregation === "capWeighted" || data.basketAggregation === "median") setBasketAggregation(data.basketAggregation);
    if (typeof data.basketId === "string") setBasketId(data.basketId);
    if (Array.isArray(data.visibleCharts)) {
      const valid = data.visibleCharts.filter((c: any) => typeof c === "string" && CHART_IDS.includes(c));
      if (valid.length) setVisibleCharts(new Set(valid));
    }
    if (typeof data.similarN === "number" && data.similarN >= 5 && data.similarN <= 200) setSimilarN(data.similarN);
    if (typeof data.similarExclusion === "number" && data.similarExclusion >= 0 && data.similarExclusion <= 1000) setSimilarExclusion(data.similarExclusion);
    if (typeof data.similarMinGap === "number" && data.similarMinGap >= 0 && data.similarMinGap <= 504) setSimilarMinGap(data.similarMinGap);
    if (typeof data.rvBand === "number" && data.rvBand >= 0.05 && data.rvBand <= 2) setRvBand(data.rvBand);
    if (data.pdDetailIndicators !== undefined) setPdDetailIndicators(data.pdDetailIndicators);
    if (data.inlineIndicators && typeof data.inlineIndicators === "object") setInlineIndicators(data.inlineIndicators);
    if (typeof data.showIndicators === "boolean") setShowIndicators(data.showIndicators);
    if (data.colFilters !== undefined) cfAnalog.setAll(data.colFilters);
    stateRestoredRef.current = true;
  }, [cfAnalog.setAll]);

  const universeSig = useUniverseSignature();
  useWorkspaceTab("premium-discount", captureState, applyState, {
    universeSig,
    resultFields: ["target", "peerTicker", "peerValueOverride", "basketId", "groupABasketId", "groupBBasketId"],
  });

  // Screener handoff (wins over the Workbench subject on this mount — see the bridge below)
  const handoffSeenRef = useRef(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("pd-screener-handoff");
      if (!raw) return;
      sessionStorage.removeItem("pd-screener-handoff");
      const data = JSON.parse(raw);
      if (typeof data.ticker === "string" && data.ticker) { setTarget(data.ticker); handoffSeenRef.current = true; }
      if (typeof data.valMetric === "string" && data.valMetric) setValMetric(data.valMetric);
      if (typeof data.growthMetric === "string" && data.growthMetric) setGrowthMetric(data.growthMetric);
      if (typeof data.dimension === "string" && data.dimension) setDimension(data.dimension);
      stateRestoredRef.current = true;
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoffSeq]);

  // ── Workbench subject bridge ──
  // In: the Workbench subject → this lens's target; an "A/B" pair opens Ticker
  // mode vs B; basket subjects are ignored. Declared after the workspace restore
  // and the screener hand-off so those win on mount; a subject picked on another
  // lens afterwards wins over the restored target.
  const pairSubjectRef = useRef(false);
  useEffect(() => {
    if (handoffSeenRef.current) { handoffSeenRef.current = false; return; }
    if (!subject) return;
    const plain = (s: string) => !!s && !s.startsWith("BASKET:");
    const pair = parseAttributionPair(subject);
    if (pair) {
      if (!plain(pair.a) || !plain(pair.b)) return;
      pairSubjectRef.current = true;
      setTarget(pair.a); setCompareMode("ticker"); setPeerTicker(pair.b);
      stateRestoredRef.current = true;
    } else if (plain(subject)) {
      pairSubjectRef.current = false;
      setTarget(subject);
      stateRestoredRef.current = true;
    }
  }, [subject]);
  // Out: the target — or "A/B" while a pair subject is still compared vs a ticker.
  useEffect(() => {
    if (!onSubjectChange || !target) return;
    const derived = pairSubjectRef.current && compareMode === "ticker" && peerTicker ? `${target}/${peerTicker}` : target;
    if (derived !== subject) onSubjectChange(derived);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, compareMode, peerTicker]);
  // "Match basis" from the Workbench header: first metric this universe has.
  useEffect(() => {
    if (!valMetricRequest) return;
    const avail = availableMetricsRef.current;
    const m = valMetricRequest.metrics.find((x) => x && (avail.size === 0 || avail.has(x)));
    if (m) { valMetricOverrideRef.current = true; setValMetric(m); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valMetricRequest?.seq]);

  // ── Chart refs ────────────────────────────────────────────────────────────
  const premiumContainerRef = useRef<HTMLDivElement>(null);
  const growthContainerRef = useRef<HTMLDivElement>(null);
  const ratioContainerRef = useRef<HTMLDivElement>(null);
  const rollCorrContainerRef = useRef<HTMLDivElement>(null);
  const relReturnContainerRef = useRef<HTMLDivElement>(null);
  const relRatioContainerRef = useRef<HTMLDivElement>(null);
  const rawRatioContainerRef = useRef<HTMLDivElement>(null);
  const rvVerdictContainerRef = useRef<HTMLDivElement>(null);
  const scatterCanvasRef = useRef<HTMLCanvasElement>(null);

  const gridColor = useGridColor(GRID_LINE_COLOR);
  const theme = useResolvedTheme();

  const premiumChartRef = useRef<any>(null);
  const growthChartRef = useRef<any>(null);
  const ratioChartRef = useRef<any>(null);
  const rollCorrChartRef = useRef<any>(null);
  const relReturnChartRef = useRef<any>(null);
  const relRatioChartRef = useRef<any>(null);
  const rawRatioChartRef = useRef<any>(null);
  const rvVerdictChartRef = useRef<any>(null);

  const premiumSeriesRef = useRef<any>(null);
  const growthSeriesRef = useRef<any>(null);
  const ratioSeriesRef = useRef<any>(null);
  const rollCorrSeriesRef = useRef<any>(null);
  const rollCorrRatioSeriesRef = useRef<any>(null);
  const relReturnSeriesRef = useRef<any>(null);
  const relRatioSeriesRef = useRef<any>(null);
  const rawRatioSeriesRef = useRef<any>(null);
  const rvVerdictSeriesRef = useRef<any>(null);

  // Earnings primitive refs
  const earnPremRef = useRef<any>(null);
  const earnGrowthRef = useRef<any>(null);
  const earnRatioRef = useRef<any>(null);
  const earnRollCorrRef = useRef<any>(null);
  const earnRelReturnRef = useRef<any>(null);
  const earnRelRatioRef = useRef<any>(null);
  const earnRawRatioRef = useRef<any>(null);

  // ── Data loading ──────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    getTickers().then((list) => {
      if (!alive) return;
      setTickers(list);
      if (list.length && !target && !stateRestoredRef.current) {
        const def = list.find((t: any) => /AVB|EQR|O$|PLD|AMT|SPG/.test(t.ticker)) || list[0];
        setTarget(def.ticker);
      }
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  // Auto-set peer label from ticker's own dimension value
  useEffect(() => {
    if (peerValueOverride) {
      setPeerLabel(peerValueOverride);
      return;
    }
    if (!target || tickers.length === 0) return;
    const t = tickers.find((t: any) => t.ticker === target);
    if (t) {
      const val = t[dimension] || "";
      setPeerLabel(val);
    }
  }, [target, tickers, dimension, peerValueOverride]);

  // Auto-set groupAValue when in group mode
  useEffect(() => {
    if (compareMode !== "group" || tickers.length === 0 || !target || groupAValue) return;
    const t = tickers.find((t: any) => t.ticker === target);
    if (t) {
      const val = t[groupADim] || "";
      if (val) setGroupAValue(val);
    }
  }, [compareMode, target, tickers, groupADim, groupAValue]);

  // Fetch earnings dates
  useEffect(() => {
    if (!target) {
      setEarningsDates([]);
      return;
    }
    let alive = true;
    // Only days the company reported (lib/reportedEarnings), never the raw list.
    reportedEarningsDates(target).then((dates) => {
      if (alive) setEarningsDates(dates);
    }).catch(() => {
      if (alive) setEarningsDates([]);
    });
    return () => { alive = false; };
  }, [target]);

  // Peer tickers (filtered by dimension+label). Drop trash-excluded tickers so
  // the peer group / median band don't include hidden names.
  const { universeTickers } = useUniverse();
  const peerFilterOn = hasClassFilters(peerFilters);
  // The whole peer group, before the peer filter; its options come from here.
  const peerGroupPool = useMemo(
    () => {
      if (!peerLabel || tickers.length === 0) return [];
      const base = universeTickers ? tickers.filter((t: any) => universeTickers.has(t.ticker)) : tickers;
      return filterTickersByDimension(base, dimension, peerLabel);
    },
    [tickers, dimension, peerLabel, universeTickers]
  );
  const peerTickers = useMemo(
    () => {
      if (peerFilterOn) return peerGroupPool.filter((t: any) => matchesClassFilters(t, peerFilters));
      return peerGroupPool;
    },
    [peerGroupPool, peerFilters, peerFilterOn]
  );
  const peerChoices = useMemo(() => classFilterChoices(peerGroupPool, peerFilters), [peerGroupPool, peerFilters]);
  // Undefined with no filter, so the unfiltered run takes the same path as before.
  const peerOpts = useMemo(
    () => (peerFilterOn ? { only: new Set<string>(peerTickers.map((t: any) => t.ticker)) } : undefined),
    [peerFilterOn, peerTickers]
  );
  const peerFilterEmpty = peerFilterOn && peerGroupPool.length > 0 && !peerTickers.some((t: any) => t.ticker !== target);

  // Unique dimension values map
  const dimensionValues = useMemo(() => {
    const map: Record<string, string[]> = {
      economy: [], sector: [], subsector: [], industryGroup: [], industry: [], subindustry: [],
    };
    for (const t of tickers) {
      const row = t as any;
      Object.keys(map).forEach((dim) => {
        const v = row[dim];
        if (v && !map[dim].includes(v)) map[dim].push(v);
      });
    }
    Object.keys(map).forEach((dim) => map[dim].sort());
    return map;
  }, [tickers]);

  const basketSelected = useMemo(() => getBasket(basketId ?? ""), [getBasket, basketId]);
  const basketGroupA = useMemo(() => getBasket(groupABasketId), [getBasket, groupABasketId]);
  const basketGroupB = useMemo(() => getBasket(groupBBasketId), [getBasket, groupBBasketId]);

  const dataRev = useDataRev(); // the nightly price update, under an open page
  // ── Basket aggregation helper ─────────────────────────────────────────────
  const fetchBasketMetric = useCallback(async (basket: any, metric: string) => {
    if (basketAggregation === "capWeighted") {
      const getVal = async (ticker: string, m: string) => {
        try {
          return await getMetricSeries(ticker, m, { slim: true });
        } catch {
          return await getCloseSeries(ticker, "close");
        }
      };
      const { series } = await getCapWeightedBasketSeries(basket, metric, getVal);
      const peerCount = new Array(series.length).fill(basket.tickers.length);
      return { groupSeries: series, peerTickers: basket.tickers, peerCount };
    }
    return getGroupMedianSeries(basket.tickers, metric, slimMetricSeries);
  }, [basketAggregation]);

  // ── Compute premium/growth series ─────────────────────────────────────────
  useEffect(() => {
    if (
      (compareMode !== "group" && compareMode !== "basket" && !target) ||
      (compareMode === "peer" && !peerLabel) ||
      (compareMode === "ticker" && (!peerTicker || peerTicker === target)) ||
      (compareMode === "basket" && (!target || !basketSelected || basketSelected.tickers.length < 2))
    ) return;
    if (compareMode === "peer" && peerFilterEmpty) {
      setError(null);
      setPremiumSeries([]);
      setGrowthSeries([]);
      setPeerCount(0);
      return;
    }
    if (compareMode === "group") {
      const validA = groupAKind === "basket" ? basketGroupA && basketGroupA.tickers.length >= 2 : !!groupAValue;
      const validB = groupBKind === "basket" ? basketGroupB && basketGroupB.tickers.length >= 2 : !!groupBValue;
      if (
        !validA || !validB ||
        (groupAKind === "classification" && groupBKind === "classification" && groupADim === groupBDim && groupAValue === groupBValue)
      ) return;
    }
    let alive = true;
    setError(null);
    (async () => {
      try {
        if (compareMode === "peer") {
          const resVal = await computePremiumSeries(target, dimension, peerLabel, valMetric, "median", peerOpts, slimMetricSeries);
          const premDiff = computePremiumDiff(resVal.targetSeries, resVal.groupSeries, "pct");
          const resGrowth = await computePremiumSeries(target, dimension, peerLabel, growthMetric, "median", peerOpts, slimMetricSeries);
          const growthDiff = computePremiumDiff(resGrowth.targetSeries, resGrowth.groupSeries, "abs");
          if (!alive) return;
          setPremiumSeries(premDiff);
          setGrowthSeries(growthDiff);
          setPeerCount(resVal.peerTickers.length);
        } else if (compareMode === "ticker") {
          const [aVal, bVal, aGrowth, bGrowth] = await Promise.all([
            getMetricSeries(target, valMetric, { slim: true }).catch(() => []),
            getMetricSeries(peerTicker, valMetric, { slim: true }).catch(() => []),
            getMetricSeries(target, growthMetric, { slim: true }).catch(() => []),
            getMetricSeries(peerTicker, growthMetric, { slim: true }).catch(() => []),
          ]);
          const premDiff = computePremiumDiff(aVal, bVal, "pct");
          const growthDiff = computePremiumDiff(aGrowth, bGrowth, "abs");
          if (!alive) return;
          setPremiumSeries(premDiff);
          setGrowthSeries(growthDiff);
          setPeerCount(1);
        } else if (compareMode === "basket") {
          const basket = basketSelected!;
          const [aVal, aGrowth, bValRes, bGrowthRes] = await Promise.all([
            getMetricSeries(target, valMetric, { slim: true }).catch(() => []),
            getMetricSeries(target, growthMetric, { slim: true }).catch(() => []),
            fetchBasketMetric(basket, valMetric),
            fetchBasketMetric(basket, growthMetric),
          ]);
          const premDiff = computePremiumDiff(aVal, bValRes.groupSeries, "pct");
          const growthDiff = computePremiumDiff(aGrowth, bGrowthRes.groupSeries, "abs");
          if (!alive) return;
          setPremiumSeries(premDiff);
          setGrowthSeries(growthDiff);
          setPeerCount(basket.tickers.length);
        } else {
          // group mode
          const aValPromise = groupAKind === "basket" && basketGroupA
            ? [fetchBasketMetric(basketGroupA, valMetric), fetchBasketMetric(basketGroupA, growthMetric)]
            : [computePremiumDiffAbs(groupADim, groupAValue, valMetric, "median", slimMetricSeries), computePremiumDiffAbs(groupADim, groupAValue, growthMetric, "median", slimMetricSeries)];
          const bValPromise = groupBKind === "basket" && basketGroupB
            ? [fetchBasketMetric(basketGroupB, valMetric), fetchBasketMetric(basketGroupB, growthMetric)]
            : [computePremiumDiffAbs(groupBDim, groupBValue, valMetric, "median", slimMetricSeries), computePremiumDiffAbs(groupBDim, groupBValue, growthMetric, "median", slimMetricSeries)];
          const [aValRes, aGrowthRes, bValRes, bGrowthRes] = await Promise.all([...aValPromise, ...bValPromise]);
          const premDiff = computePremiumDiff(aValRes.groupSeries, bValRes.groupSeries, "pct");
          const growthDiff = computePremiumDiff(aGrowthRes.groupSeries, bGrowthRes.groupSeries, "abs");
          if (!alive) return;
          setPremiumSeries(premDiff);
          setGrowthSeries(growthDiff);
          setPeerCount(aValRes.peerTickers.length);
          setPeerCountA(aValRes.peerTickers.length);
          setPeerCountB(bValRes.peerTickers.length);
        }
      } catch (err: any) {
        if (!alive) return;
        setError(err?.message || "Failed to compute");
      }
    })();
    return () => { alive = false; };
  }, [target, dimension, peerLabel, peerOpts, peerFilterEmpty, valMetric, growthMetric, compareMode, peerTicker,
    groupADim, groupAValue, groupBDim, groupBValue, groupAKind, groupBKind,
    basketGroupA, basketGroupB, basketSelected, basketId, basketAggregation, fetchBasketMetric, dataRev]);

  // ── Compute close-price series (for rel return / rel ratio / raw ratio) ───
  useEffect(() => {
    if (
      (compareMode !== "group" && compareMode !== "basket" && !target) ||
      (compareMode === "peer" && (!peerLabel || peerTickers.length === 0)) ||
      (compareMode === "ticker" && (!peerTicker || peerTicker === target)) ||
      (compareMode === "basket" && (!basketSelected || basketSelected.tickers.length < 2)) ||
      (compareMode === "group" && (
        !(groupAKind === "basket" ? !!basketGroupA : !!groupAValue) ||
        !(groupBKind === "basket" ? !!basketGroupB : !!groupBValue)
      ))
    ) {
      // A filter that leaves no peers must not keep the last run's charts.
      if (compareMode === "peer" && peerFilterEmpty) { setClosesA([]); setClosesB([]); }
      return;
    }
    let alive = true;
    setLoadingCloses(true);

    const medianFromSeries = (allSeries: any[][]): any[] => {
      const times = new Set<string>();
      const maps: Map<string, number>[] = [];
      for (const s of allSeries) {
        const m = new Map<string, number>();
        let base: number | null = null;
        for (const pt of s) {
          if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
          if (base === null) base = pt.value;
          m.set(pt.time, pt.value / base!);
          times.add(pt.time);
        }
        maps.push(m);
      }
      const sorted = Array.from(times).sort();
      const result: any[] = [];
      // require ≥3 contributors for large groups, but let 1-2 name groups through
      const nonEmpty = maps.filter((m) => m.size > 0).length;
      const minVals = Math.max(1, Math.min(3, nonEmpty));
      for (const t of sorted) {
        const vals: number[] = [];
        for (const m of maps) {
          const v = m.get(t);
          if (v != null && Number.isFinite(v)) vals.push(v);
        }
        if (vals.length < minVals) continue;
        vals.sort((a, b) => a - b);
        const mid = Math.floor(vals.length / 2);
        const median = vals.length % 2 === 0 ? (vals[mid - 1] + vals[mid]) / 2 : vals[mid];
        result.push({ time: t, value: median });
      }
      return result;
    };

    (async () => {
      try {
        if (compareMode === "group") {
          const tickersA = groupAKind === "basket" && basketGroupA
            ? basketGroupA.tickers
            : filterTickersByDimension(tickers, groupADim, groupAValue).map((t: any) => t.ticker);
          const tickersB = groupBKind === "basket" && basketGroupB
            ? basketGroupB.tickers
            : filterTickersByDimension(tickers, groupBDim, groupBValue).map((t: any) => t.ticker);
          const [seriesA, seriesB] = await Promise.all([
            Promise.all(tickersA.map((t: string) => getCloseSeries(t, "close").catch(() => []))),
            Promise.all(tickersB.map((t: string) => getCloseSeries(t, "close").catch(() => []))),
          ]);
          if (!alive) return;
          setClosesA(medianFromSeries(seriesA));
          setClosesB(medianFromSeries(seriesB));
          return;
        }
        if (compareMode === "basket") {
          const basket = basketSelected!;
          const targetClose = await getCloseSeries(target, "close").catch(() => []);
          if (basketAggregation === "capWeighted") {
            const basketWithoutTarget = {
              ...basket,
              tickers: basket.tickers.filter((t: string) => t !== target),
            };
            const basketClose = await getCapWeightedPriceSeries(
              basketWithoutTarget.tickers.length === basket.tickers.length ? basket : basketWithoutTarget,
              getCloseSeries
            );
            if (!alive) return;
            setClosesA(targetClose);
            setClosesB(basketClose as any);
          } else {
            const peers = await Promise.all(
              basket.tickers.filter((t: string) => t !== target).map((t: string) => getCloseSeries(t, "close").catch(() => []))
            );
            if (!alive) return;
            setClosesA(targetClose);
            setClosesB(medianFromSeries(peers));
          }
          return;
        }
        const targetClose = await getCloseSeries(target, "close").catch(() => []);
        if (compareMode === "ticker") {
          const peerClose = await getCloseSeries(peerTicker, "close").catch(() => []);
          if (!alive) return;
          setClosesA(targetClose);
          setClosesB(peerClose);
        } else {
          const peerList = peerTickers.filter((t: any) => t.ticker !== target).map((t: any) => t.ticker);
          const peerCloses = await Promise.all(peerList.map((t: string) => getCloseSeries(t, "close").catch(() => [])));
          if (!alive) return;
          setClosesA(targetClose);
          setClosesB(medianFromSeries(peerCloses));
        }
      } finally {
        if (alive) setLoadingCloses(false);
      }
    })();
    return () => { alive = false; };
  }, [dataRev, target, compareMode, peerTicker, peerLabel, peerTickers, peerFilterEmpty, tickers,
    groupADim, groupAValue, groupBDim, groupBValue, groupAKind, groupBKind,
    basketGroupA, basketGroupB, basketSelected, basketId, basketAggregation]);

  // ── Derived memos ──────────────────────────────────────────────────────────
  const peerTickerName = useMemo(() => peerTicker ? tickers.find((t: any) => t.ticker === peerTicker)?.name || peerTicker : "", [tickers, peerTicker]);
  const groupALabel = useMemo(() =>
    groupAKind === "basket" ? (basketGroupA ? basketGroupA.name : "—") : (groupAValue === ALL_REITS_KEY ? "All REITs" : groupAValue || "—"),
    [groupAKind, basketGroupA, groupAValue]);
  const groupBLabel = useMemo(() =>
    groupBKind === "basket" ? (basketGroupB ? basketGroupB.name : "—") : (groupBValue === ALL_REITS_KEY ? "All REITs" : groupBValue || "—"),
    [groupBKind, basketGroupB, groupBValue]);
  const basketLabel = useMemo(() => basketSelected ? basketSelected.name : "—", [basketSelected]);

  // Basket auto-select
  useEffect(() => {
    if (compareMode === "basket" && (basketId && baskets.find((b: any) => b.id === basketId) || (baskets.length > 0 ? setBasketId(baskets[0].id) : basketId && setBasketId(null)))) return;
  }, [baskets, basketId, compareMode]);
  useEffect(() => {
    if (compareMode === "basket" && !basketId && baskets.length > 0) setBasketId(baskets[0].id);
  }, [compareMode, baskets, basketId]);

  // Auto-set peer ticker for ticker mode
  useEffect(() => {
    if (compareMode !== "ticker" || tickers.length === 0 || !target || (peerTicker && peerTicker !== target)) return;
    const sameDim = tickers.find((t: any) => t.ticker !== target && t[dimension] === peerLabel);
    const anyOther = tickers.find((t: any) => t.ticker !== target);
    const chosen = sameDim?.ticker || anyOther?.ticker || "";
    if (chosen) setPeerTicker(chosen);
  }, [compareMode, target, peerTicker, tickers, dimension, peerLabel]);

  // ── Ratio series ──────────────────────────────────────────────────────────
  const RATIO_MIN_GROWTH = 0.5;
  const RATIO_MAX = 50;
  const ratioSeries = useMemo(() => {
    if (premiumSeries.length === 0 || growthSeries.length === 0) return [];
    const growthMap = new Map<string, number>();
    for (const pt of growthSeries) growthMap.set(pt.time, pt.value);
    const result: any[] = [];
    for (const pt of premiumSeries) {
      const g = growthMap.get(pt.time);
      if (g === undefined || !Number.isFinite(g) || !Number.isFinite(pt.value) || Math.abs(g) < RATIO_MIN_GROWTH) continue;
      const ratio = pt.value / g;
      if (!Number.isFinite(ratio) || Math.abs(ratio) > RATIO_MAX) continue;
      result.push({ time: pt.time, value: ratio });
    }
    return result;
  }, [premiumSeries, growthSeries]);

  // Rolling correlation series
  const rollCorrSeries = useMemo(() => computeRollingCorr(premiumSeries, growthSeries, rollWindow, rollLag), [premiumSeries, growthSeries, rollWindow, rollLag]);
  const bestLag = useMemo(() => {
    if (premiumSeries.length < 30 || growthSeries.length < 30) return null;
    const ccf = crossCorrelate(premiumSeries, growthSeries, 60);
    return findBestLag(ccf);
  }, [premiumSeries, growthSeries]);

  // Relative return / ratio (anchor-based)
  const relReturnData = useMemo(() => {
    if (closesA.length === 0 || closesB.length === 0) return { relReturn: [], relRatio: [], anchorDate: null };
    const bMap = new Map<string, number>();
    for (const pt of closesB) {
      if (Number.isFinite(pt.value) && pt.value > 0) bMap.set(pt.time, pt.value);
    }
    const combined: Array<{ t: string; a: number; b: number }> = [];
    for (const pt of closesA) {
      if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
      const bv = bMap.get(pt.time);
      if (bv != null) combined.push({ t: pt.time, a: pt.value, b: bv });
    }
    if (combined.length < 2) return { relReturn: [], relRatio: [], anchorDate: null };
    let anchorIdx = 0;
    if (pinDate && /^\d{4}-\d{2}-\d{2}$/.test(pinDate)) {
      let minDiff = Infinity;
      const pinMs = Date.parse(pinDate);
      if (Number.isFinite(pinMs)) {
        for (let i = 0; i < combined.length; i++) {
          const ms = Date.parse(combined[i].t);
          if (!Number.isFinite(ms)) continue;
          const diff = Math.abs(ms - pinMs);
          if (diff < minDiff) { minDiff = diff; anchorIdx = i; }
        }
      }
    }
    const baseA = combined[anchorIdx].a;
    const baseB = combined[anchorIdx].b;
    const relReturn: any[] = [];
    const relRatio: any[] = [];
    for (let i = anchorIdx; i < combined.length; i++) {
      const pt = combined[i];
      const retA = pt.a / baseA - 1;
      const retB = pt.b / baseB - 1;
      const relRet = (retA - retB) * 100;
      const ratio = (pt.a / baseA) / (pt.b / baseB);
      if (Number.isFinite(relRet)) relReturn.push({ time: pt.t, value: relRet });
      if (Number.isFinite(ratio) && ratio > 0) relRatio.push({ time: pt.t, value: ratio });
    }
    return { relReturn, relRatio, anchorDate: combined[anchorIdx].t };
  }, [closesA, closesB, pinDate]);

  const relReturnSeries = relReturnData.relReturn;
  const relRatioSeries = relReturnData.relRatio;
  const anchorDate = relReturnData.anchorDate;

  // Raw A/B price ratio
  const rawRatioSeries = useMemo(() => {
    if (closesA.length === 0 || closesB.length === 0) return [];
    const bMap = new Map<string, number>();
    for (const pt of closesB) {
      if (Number.isFinite(pt.value) && pt.value > 0) bMap.set(pt.time, pt.value);
    }
    const result: any[] = [];
    for (const pt of closesA) {
      if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
      const bv = bMap.get(pt.time);
      if (bv == null || !Number.isFinite(bv) || bv <= 0) continue;
      const r = pt.value / bv;
      if (Number.isFinite(r) && r > 0) result.push({ time: pt.time, value: r });
    }
    return result;
  }, [closesA, closesB]);

  // Fix rollCorrRatioVsAB to use rawRatioSeries
  const rollCorrRatioVsABSeries = useMemo(() => computeRollingCorr(ratioSeries, rawRatioSeries, rollWindow, rollLag), [ratioSeries, rawRatioSeries, rollWindow, rollLag]);

  // Deferred rvBand for perf
  const deferredRvBand = useDeferredValue(rvBand);

  // RV Verdict time series
  const rvVerdictEnabled = visibleCharts.has("rvVerdictTs");
  const rvVerdictSeries = useMemo(() => {
    if (!rvVerdictEnabled) return [];
    if (premiumSeries.length < 60 || growthSeries.length < 60) return [];
    const growthMap = new Map<string, number>();
    for (const pt of growthSeries) growthMap.set(pt.time, pt.value);
    const n = premiumSeries.length;
    const times: string[] = new Array(n);
    const premArr = new Float64Array(n);
    const growthArr = new Float64Array(n);
    let count = 0;
    for (const pt of premiumSeries) {
      const gv = growthMap.get(pt.time);
      if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) {
        times[count] = pt.time;
        premArr[count] = pt.value;
        growthArr[count] = gv;
        count++;
      }
    }
    if (count < 60) return [];

    const scratchArr = new Float64Array(count);

    function conditionalPctile(
      len: number, condOnGrowth: boolean, condValue: number, condStd: number,
      bandMult: number, minN: number, targetValue: number
    ): number | null {
      let mult = bandMult;
      let found = 0;
      for (let iter = 0; iter < 5; iter++) {
        const lo = condValue - mult * condStd;
        const hi = condValue + mult * condStd;
        found = 0;
        if (condOnGrowth) {
          for (let i = 0; i < len; i++) {
            const cv = growthArr[i];
            if (cv >= lo && cv <= hi) scratchArr[found++] = premArr[i];
          }
        } else {
          for (let i = 0; i < len; i++) {
            const cv = premArr[i];
            if (cv >= lo && cv <= hi) scratchArr[found++] = growthArr[i];
          }
        }
        if (found >= minN) break;
        mult *= 1.4;
      }
      if (found < minN) return null;
      const sub = scratchArr.subarray(0, found);
      sub.sort();
      let below = 0;
      for (let i = 0; i < found && sub[i] < targetValue; i++) below++;
      return found > 1 ? (below / (found - 1)) * 100 : 50;
    }

    const result: any[] = [];
    let sumP = 0, sumG = 0, sumP2 = 0, sumG2 = 0;
    for (let i = 0; i < count; i++) {
      const pv = premArr[i];
      const gv = growthArr[i];
      if (i >= 60) {
        const meanP = sumP / i, meanG = sumG / i;
        const varP = sumP2 / i - meanP * meanP;
        const varG = sumG2 / i - meanG * meanG;
        const stdP = Math.sqrt(Math.max(0, varP));
        const stdG = Math.sqrt(Math.max(0, varG));
        if (stdP > 0 && stdG > 0) {
          const pGivenG = conditionalPctile(i, true, gv, stdG, deferredRvBand, 20, pv);
          const gGivenP = conditionalPctile(i, false, pv, stdP, deferredRvBand, 20, gv);
          let scoreP = 0, scoreG = 0;
          if (pGivenG != null) scoreP = pGivenG <= 25 ? 1 : pGivenG >= 75 ? -1 : 0;
          if (gGivenP != null) scoreG = gGivenP >= 75 ? 1 : gGivenP <= 25 ? -1 : 0;
          const totalScore = scoreP + scoreG;
          let label = "Neutral";
          if (scoreP === 1 && scoreG === 1) label = "Attractive";
          else if (scoreP === -1 && scoreG === -1) label = "Expensive";
          else if (scoreP === 1 && scoreG >= 0) label = "Attractive";
          else if (scoreP === -1 && scoreG <= 0) label = "Expensive";
          else if (scoreG === 1 && scoreP >= 0) label = "Attractive";
          else if (scoreG === -1 && scoreP <= 0) label = "Expensive";
          result.push({ time: times[i], score: totalScore, label });
        }
      }
      sumP += pv; sumG += gv; sumP2 += pv * pv; sumG2 += gv * gv;
    }
    return result;
  }, [premiumSeries, growthSeries, deferredRvBand, rvVerdictEnabled]);

  // ── Summary stats ─────────────────────────────────────────────────────────
  const summaryStats = useMemo(() => {
    const lastP = premiumSeries.length ? premiumSeries[premiumSeries.length - 1].value : NaN;
    const lastG = growthSeries.length ? growthSeries[growthSeries.length - 1].value : NaN;
    // One own-history convention app-wide (lib/valuationContext, phase X0):
    // sample σ, percentile = strictly-below / (n−1). Before X0 this card used
    // the population σ and a midpoint-ties / n percentile (third decimal).
    const premVals: number[] = premiumSeries.map((p: any) => p.value).filter(Number.isFinite);
    const pctile = premVals.length ? percentileRank(lastP, premVals) : NaN;
    const corr = computeStats(premiumSeries, growthSeries) as any as number;
    const corrRatioVsAB = computeStats(ratioSeries, rawRatioSeries) as any as number;
    let zscore = NaN;
    if (premiumSeries.length > 30) {
      const h = historyContext(premVals, lastP);
      zscore = h ? h.z : NaN;
    }
    const relReturnSinceAnchor = relReturnSeries.length ? relReturnSeries[relReturnSeries.length - 1].value : NaN;
    let forwardRelReturn252 = NaN;
    if (relReturnSeries.length > 0 && anchorDate) {
      const anchorIdx = relReturnSeries.findIndex((p: any) => p.time === anchorDate);
      const aIdx = anchorIdx >= 0 ? anchorIdx : 0;
      const fwdIdx = Math.min(aIdx + 252, relReturnSeries.length - 1);
      if (fwdIdx > aIdx + 5) forwardRelReturn252 = relReturnSeries[fwdIdx].value;
    }
    return { lastP, lastG, pctile, corr, corrRatioVsAB, z: zscore, relReturnSinceAnchor, forwardRelReturn252 };
  }, [premiumSeries, growthSeries, ratioSeries, rawRatioSeries, relReturnSeries, anchorDate]);

  // RV Verdict scatter analysis
  const rvVerdictAnalysis = useMemo(() => {
    const empty = {
      premGivenGrowth: null, growthGivenPrem: null, impliedPrem: NaN, premGap: NaN,
      impliedGrowth: NaN, growthGap: NaN, label: "—", score: 0, rationale: "insufficient history",
    };
    if (premiumSeries.length < 60 || growthSeries.length < 60) return empty;
    const { lastP, lastG } = summaryStats;
    if (!Number.isFinite(lastP) || !Number.isFinite(lastG)) return empty;
    const gMap = new Map<string, number>();
    for (const pt of growthSeries) gMap.set(pt.time, pt.value);
    const pairs: Array<{ p: number; g: number }> = [];
    for (const pt of premiumSeries) {
      const gv = gMap.get(pt.time);
      if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) pairs.push({ p: pt.value, g: gv });
    }
    if (pairs.length < 60) return empty;
    const meanP = pairs.reduce((s, v) => s + v.p, 0) / pairs.length;
    const meanG = pairs.reduce((s, v) => s + v.g, 0) / pairs.length;
    const stdP = Math.sqrt(pairs.reduce((s, v) => s + (v.p - meanP) ** 2, 0) / pairs.length);
    const stdG = Math.sqrt(pairs.reduce((s, v) => s + (v.g - meanG) ** 2, 0) / pairs.length);
    if (stdP === 0 || stdG === 0) return empty;

    function conditionalSample(
      axis: "p" | "g", condValue: number, condStd: number, bandMult: number, minN: number, targetVal: number
    ) {
      const lo = condValue - bandMult * condStd;
      const hi = condValue + bandMult * condStd;
      const sample: number[] = [];
      for (const pair of pairs) {
        const cv = axis === "p" ? pair.g : pair.p;
        if (cv >= lo && cv <= hi) sample.push(axis === "p" ? pair.p : pair.g);
      }
      if (sample.length < minN) return null;
      sample.sort((a, b) => a - b);
      const pct = (f: number) => {
        const i = Math.min(sample.length - 1, Math.max(0, Math.floor(f * (sample.length - 1))));
        return sample[i];
      };
      let below = 0;
      for (const v of sample) { if (v < targetVal) below++; else break; }
      const todayPctile = sample.length > 1 ? (below / (sample.length - 1)) * 100 : 50;
      return { n: sample.length, median: pct(0.5), p25: pct(0.25), p75: pct(0.75), bandLo: lo, bandHi: hi, todayPctile };
    }

    const pGivenG = conditionalSample("p", lastG, stdG, rvBand, 20, lastP);
    const gGivenP = conditionalSample("g", lastP, stdP, rvBand, 20, lastG);
    const impliedPrem = pGivenG ? pGivenG.median : NaN;
    const premGap = Number.isFinite(impliedPrem) ? lastP - impliedPrem : NaN;
    const impliedGrowth = gGivenP ? gGivenP.median : NaN;
    const growthGap = Number.isFinite(impliedGrowth) ? lastG - impliedGrowth : NaN;

    const hic = valuationHighIsCheap(valMetric);
    const scoreP = pGivenG ? premiumScore(pGivenG.todayPctile, hic) : 0;
    const scoreG = gGivenP ? growthScore(gGivenP.todayPctile) : 0;
    const score = scoreP + scoreG;
    const { label, rationale } = pdVerdict(scoreP, scoreG, hic);
    return { premGivenGrowth: pGivenG, growthGivenPrem: gGivenP, impliedPrem, premGap, impliedGrowth, growthGap, label, score, rationale };
  }, [premiumSeries, growthSeries, summaryStats, rvBand, valMetric]);

  // Walk-forward backtest of the RV verdict: at each sampled historical date the
  // verdict is recomputed from data available up to that date only, then paired
  // with the realized forward 252-bar relative return (target vs comparison).
  const rvBacktest = useMemo(() => {
    const hicBt = valuationHighIsCheap(valMetric);
    if (premiumSeries.length < 120 || growthSeries.length < 120) return null;
    if (closesA.length < 60 || closesB.length < 60) return null;
    const gMap = new Map<string, number>();
    for (const pt of growthSeries) if (Number.isFinite(pt.value)) gMap.set(pt.time, pt.value);
    const times: string[] = [];
    const premArr: number[] = [];
    const growthArr: number[] = [];
    for (const pt of premiumSeries) {
      const gv = gMap.get(pt.time);
      if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) {
        times.push(pt.time); premArr.push(pt.value); growthArr.push(gv);
      }
    }
    const count = times.length;
    if (count < 120) return null;

    // aligned closes for forward returns
    const bMap = new Map<string, number>();
    for (const pt of closesB) if (Number.isFinite(pt.value) && pt.value > 0) bMap.set(pt.time, pt.value);
    const cTimes: string[] = []; const cA: number[] = []; const cB: number[] = [];
    const cIdxByTime = new Map<string, number>();
    for (const pt of closesA) {
      if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
      const bv = bMap.get(pt.time);
      if (bv == null) continue;
      cIdxByTime.set(pt.time, cTimes.length);
      cTimes.push(pt.time); cA.push(pt.value); cB.push(bv);
    }
    if (cTimes.length < 300) return null;

    const HORIZON = 252;
    const STEP = 5;
    const verdictAt = (i: number, sumP: number, sumG: number, sumP2: number, sumG2: number): string | null => {
      const meanP = sumP / i, meanG = sumG / i;
      const stdP = Math.sqrt(Math.max(0, sumP2 / i - meanP * meanP));
      const stdG = Math.sqrt(Math.max(0, sumG2 / i - meanG * meanG));
      if (stdP <= 0 || stdG <= 0) return null;
      const pctile = (condOnGrowth: boolean, condValue: number, condStd: number, targetValue: number): number | null => {
        let mult = deferredRvBand;
        for (let iter = 0; iter < 5; iter++) {
          const lo = condValue - mult * condStd, hi = condValue + mult * condStd;
          let found = 0, below = 0;
          for (let k = 0; k < i; k++) {
            const cv = condOnGrowth ? growthArr[k] : premArr[k];
            if (cv >= lo && cv <= hi) {
              found++;
              const tv = condOnGrowth ? premArr[k] : growthArr[k];
              if (tv < targetValue) below++;
            }
          }
          if (found >= 20) return found > 1 ? (below / (found - 1)) * 100 : 50;
          mult *= 1.4;
        }
        return null;
      };
      const pGivenG = pctile(true, growthArr[i], stdG, premArr[i]);
      const gGivenP = pctile(false, premArr[i], stdP, growthArr[i]);
      const scoreP = pGivenG != null ? premiumScore(pGivenG, hicBt) : 0;
      const scoreG = gGivenP != null ? growthScore(gGivenP) : 0;
      if ((scoreP === 1 && scoreG >= 0) || (scoreG === 1 && scoreP >= 0)) return "Attractive";
      if ((scoreP === -1 && scoreG <= 0) || (scoreG === -1 && scoreP <= 0)) return "Expensive";
      return "Neutral";
    };

    const samples: Record<string, number[]> = { Attractive: [], Neutral: [], Expensive: [] };
    let sumP = 0, sumG = 0, sumP2 = 0, sumG2 = 0;
    for (let i = 0; i < count; i++) {
      if (i >= 60 && i % STEP === 0) {
        const ci = cIdxByTime.get(times[i]);
        if (ci != null && ci + HORIZON < cTimes.length) {
          const label = verdictAt(i, sumP, sumG, sumP2, sumG2);
          if (label) {
            const fwd = (cA[ci + HORIZON] / cA[ci] - cB[ci + HORIZON] / cB[ci]) * 100;
            if (Number.isFinite(fwd)) samples[label].push(fwd);
          }
        }
      }
      sumP += premArr[i]; sumG += growthArr[i];
      sumP2 += premArr[i] * premArr[i]; sumG2 += growthArr[i] * growthArr[i];
    }

    const summarize = (vals: number[], wantPositive: boolean) => {
      if (vals.length < 8) return null;
      const sorted = [...vals].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const hits = vals.filter((v) => (wantPositive ? v > 0 : v < 0)).length;
      return { n: vals.length, median, hitRate: (hits / vals.length) * 100 };
    };
    const attractive = summarize(samples.Attractive, true);
    const neutral = summarize(samples.Neutral, true);
    const expensive = summarize(samples.Expensive, false);
    if (!attractive && !neutral && !expensive) return null;
    return { attractive, neutral, expensive, horizonDays: HORIZON, stepDays: STEP };
  }, [premiumSeries, growthSeries, closesA, closesB, deferredRvBand, valMetric]);

  // Similar setups analysis
  const similarAnalysis = useMemo(() => {
    if (premiumSeries.length < 60 || growthSeries.length < 60 || closesA.length < 60 || closesB.length < 60) return null;
    const gMap = new Map<string, number>();
    for (const pt of growthSeries) if (Number.isFinite(pt.value)) gMap.set(pt.time, pt.value);
    const pairs: Array<{ t: string; p: number; g: number }> = [];
    for (const pt of premiumSeries) {
      const gv = gMap.get(pt.time);
      if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) pairs.push({ t: pt.time, p: pt.value, g: gv });
    }
    if (pairs.length < 60) return null;
    const pVals = pairs.map((p) => p.p);
    const gVals = pairs.map((p) => p.g);
    const meanP = pVals.reduce((s, v) => s + v, 0) / pVals.length;
    const meanG = gVals.reduce((s, v) => s + v, 0) / gVals.length;
    const ddof = Math.max(1, pVals.length - 1);
    const stdP = Math.sqrt(pVals.reduce((s, v) => s + (v - meanP) ** 2, 0) / ddof);
    const stdG = Math.sqrt(gVals.reduce((s, v) => s + (v - meanG) ** 2, 0) / ddof);
    if (stdP <= 0 || stdG <= 0) return null;

    const last = pairs[pairs.length - 1];
    const todayZP = (last.p - meanP) / stdP;
    const todayZG = (last.g - meanG) / stdG;

    // Running mean/std for historical normalization
    const runMeanP = new Float64Array(pairs.length);
    const runMeanG = new Float64Array(pairs.length);
    const runStdP = new Float64Array(pairs.length);
    const runStdG = new Float64Array(pairs.length);
    {
      let cnt = 0, rP = 0, rG = 0, rP2 = 0, rG2 = 0;
      for (let i = 0; i < pairs.length; i++) {
        cnt++;
        const zP = pairs[i].p - rP; rP += zP / cnt; rP2 += zP * (pairs[i].p - rP);
        const zG = pairs[i].g - rG; rG += zG / cnt; rG2 += zG * (pairs[i].g - rG);
        runMeanP[i] = rP; runMeanG[i] = rG;
        runStdP[i] = cnt >= 2 ? Math.sqrt(rP2 / (cnt - 1)) : stdP;
        runStdG[i] = cnt >= 2 ? Math.sqrt(rG2 / (cnt - 1)) : stdG;
      }
    }

    const bMap = new Map<string, number>();
    for (const pt of closesB) if (Number.isFinite(pt.value) && pt.value > 0) bMap.set(pt.time, pt.value);
    const pricePairs: Array<{ t: string; a: number; b: number }> = [];
    for (const pt of closesA) {
      if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
      const bv = bMap.get(pt.time);
      if (bv != null) pricePairs.push({ t: pt.time, a: pt.value, b: bv });
    }
    if (pricePairs.length < 252) return null;
    const pairIdxMap = new Map<string, number>();
    pricePairs.forEach((pt, i) => pairIdxMap.set(pt.t, i));

    const maxLookback = Math.max(0, pairs.length - 1 - similarExclusion);
    const candidates: any[] = [];
    for (let i = 0; i < maxLookback; i++) {
      const pt = pairs[i];
      const sp = runStdP[i] > 0 ? runStdP[i] : stdP;
      const sg = runStdG[i] > 0 ? runStdG[i] : stdG;
      const zP = (pt.p - runMeanP[i]) / sp;
      const zG = (pt.g - runMeanG[i]) / sg;
      const dP = zP - todayZP;
      const dG = zG - todayZG;
      const dist = Math.sqrt(dP * dP + dG * dG);
      const pidx = pairIdxMap.get(pt.t);
      if (pidx === undefined) continue;
      const aBase = pricePairs[pidx].a;
      const bBase = pricePairs[pidx].b;
      if (!(aBase > 0) || !(bBase > 0)) continue;
      const fwd = (steps: number) => {
        const fi = pidx + steps;
        if (fi >= pricePairs.length) return NaN;
        return ((pricePairs[fi].a / aBase - 1) - (pricePairs[fi].b / bBase - 1)) * 100;
      };
      candidates.push({ date: pt.t, zPrem: zP, zGrowth: zG, distance: dist, fwd3M: fwd(63), fwd6M: fwd(126), fwd1Y: fwd(252), _pairIdx: pidx });
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.distance - b.distance);

    const accepted: any[] = [];
    const acceptedPairIdxs: number[] = [];
    let droppedByGap = 0;
    for (const c of candidates) {
      if (accepted.length >= similarN) break;
      let tooClose = false;
      if (similarMinGap > 0) {
        for (const pidx of acceptedPairIdxs) {
          if (Math.abs(c._pairIdx - pidx) < similarMinGap) { tooClose = true; break; }
        }
      }
      if (tooClose) { droppedByGap++; continue; }
      accepted.push(c);
      acceptedPairIdxs.push(c._pairIdx);
    }

    const matches = accepted.map(({ _pairIdx: _, ...rest }) => rest);

    const summarize = (vals: number[]) => {
      const finite = vals.filter(Number.isFinite);
      if (finite.length === 0) return null;
      const sorted = [...finite].sort((a, b) => a - b);
      const pct = (f: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(f * (sorted.length - 1))))];
      const mean = finite.reduce((s, v) => s + v, 0) / finite.length;
      return {
        median: pct(0.5), mean, p25: pct(0.25), p75: pct(0.75),
        hitRate: finite.filter((v) => v > 0).length / finite.length * 100,
        n: finite.length, min: sorted[0], max: sorted[sorted.length - 1],
      };
    };

    const yearCounts = new Map<number, number>();
    let yearMin = Infinity, yearMax = -Infinity;
    for (const m of matches) {
      const yr = parseInt(m.date.slice(0, 4), 10);
      if (Number.isFinite(yr)) {
        yearCounts.set(yr, (yearCounts.get(yr) || 0) + 1);
        if (yr < yearMin) yearMin = yr;
        if (yr > yearMax) yearMax = yr;
      }
    }
    if (!Number.isFinite(yearMin)) { yearMin = 0; yearMax = 0; }

    let cluster = null;
    if (accepted.length >= 4) {
      const sorted = [...accepted].sort((a, b) => a._pairIdx - b._pairIdx);
      const windowDays = 90;
      let maxCount = 0, bestStart = 0, bestEnd = 0, tail = 0;
      for (let i = 0; i < sorted.length; i++) {
        while (sorted[i]._pairIdx - sorted[tail]._pairIdx > windowDays) tail++;
        const cnt = i - tail + 1;
        if (cnt > maxCount) { maxCount = cnt; bestStart = tail; bestEnd = i; }
      }
      const share = maxCount / accepted.length;
      if (share > 0.5) {
        const mid = Math.floor((bestStart + bestEnd) / 2);
        cluster = { dominantMonth: sorted[mid].date.slice(0, 7), share };
      }
    }

    return {
      matches, todayZPrem: todayZP, todayZGrowth: todayZG,
      h3M: summarize(matches.map((m: any) => m.fwd3M)),
      h6M: summarize(matches.map((m: any) => m.fwd6M)),
      h1Y: summarize(matches.map((m: any) => m.fwd1Y)),
      totalCandidates: candidates.length, droppedByGap, yearCounts, yearMin, yearMax, cluster,
    };
  }, [premiumSeries, growthSeries, closesA, closesB, similarN, similarExclusion, similarMinGap]);

  // Matched-dates table sort (default: closest analogs first, like before).
  const analogSort = useTableSort<any>("", "desc", "desc", "pd-analog-matches");
  const sortedAnalogMatches = useMemo(() => {
    const matches = cfAnalog.apply(similarAnalysis?.matches ?? []);
    return analogSort.apply(matches, (m: any, key) => {
      const v = m[key];
      if (key === "date") return v;
      return Number.isFinite(v) ? v : null;
    });
  }, [similarAnalysis, analogSort.apply, cfAnalog.apply]);

  // ── In-page series detail (chart expand → PairDetailCharts + indicators) ──
  const pdDetailData = useMemo(() => {
    if (!pdDetail) return null;
    const zeroRef = [{ value: 0, color: "rgba(148,163,184,0.4)", style: 2 }];
    const defs: Record<string, { title: string; series: { time: string; value: number }[]; refLines?: { value: number; color: string; style: number }[]; fmt: (v: number) => string }> = {
      premium: { title: `Premium / Discount (%) — ${valMetric}`, series: premiumSeries, refLines: zeroRef, fmt: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` },
      growth: { title: `Growth Differential (pp) — ${growthMetric}`, series: growthSeries, refLines: zeroRef, fmt: (v) => formatDeltaG(v, growthMetric) },
      ratio: { title: "Premium ÷ Growth Diff (ratio)", series: ratioSeries, refLines: zeroRef, fmt: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}×` },
      relReturn: { title: "Relative Total Return (%)", series: relReturnSeries, refLines: zeroRef, fmt: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` },
      relRatio: { title: "Relative Price Ratio", series: relRatioSeries, refLines: [{ value: 1, color: "rgba(148,163,184,0.4)", style: 2 }], fmt: (v) => v.toFixed(4) },
      rawRatio: { title: "Raw Price Ratio (A/B)", series: rawRatioSeries, fmt: (v) => v.toFixed(4) },
    };
    const def = defs[pdDetail];
    if (!def || def.series.length < 30) return def ? { ...def, z: [] as { time: string; value: number | null }[], lastZ: null as number | null } : null;
    // Rolling 1Y (252-obs) z companion — this page's charts carry no single
    // table z to match, so this is the standard dislocation lens.
    const s = def.series;
    const n = s.length;
    const pre = new Float64Array(n + 1);
    const pre2 = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      pre[i + 1] = pre[i] + s[i].value;
      pre2[i + 1] = pre2[i] + s[i].value * s[i].value;
    }
    const WIN = 252;
    const z = s.map((pt, i) => {
      const lo = Math.max(0, i - WIN + 1);
      const cnt = i - lo + 1;
      if (cnt < 30) return { time: pt.time, value: null as number | null };
      const mean = (pre[i + 1] - pre[lo]) / cnt;
      const std = Math.sqrt(Math.max(0, (pre2[i + 1] - pre2[lo]) / cnt - mean * mean));
      if (!(std > 0)) return { time: pt.time, value: null as number | null };
      return { time: pt.time, value: (pt.value - mean) / std };
    });
    let lastZ: number | null = null;
    for (let i = z.length - 1; i >= 0; i--) {
      if (z[i].value != null) { lastZ = z[i].value; break; }
    }
    return { ...def, z, lastZ };
  }, [pdDetail, premiumSeries, growthSeries, ratioSeries, relReturnSeries, relRatioSeries, rawRatioSeries, valMetric, growthMetric]);

  // ── Crosshair value maps ───────────────────────────────────────────────────
  const premiumMap = useMemo(() => { const m = new Map<string, number>(); for (const p of premiumSeries) m.set(p.time, p.value); return m; }, [premiumSeries]);
  const growthMap2 = useMemo(() => { const m = new Map<string, number>(); for (const p of growthSeries) m.set(p.time, p.value); return m; }, [growthSeries]);
  const ratioMap = useMemo(() => { const m = new Map<string, number>(); for (const p of ratioSeries) m.set(p.time, p.value); return m; }, [ratioSeries]);
  const rollCorrMap = useMemo(() => { const m = new Map<string, number>(); for (const p of (rollCorrSeries as any[])) if (p && p.time != null) m.set(p.time, p.value); return m; }, [rollCorrSeries]);
  const relReturnMap = useMemo(() => { const m = new Map<string, number>(); for (const p of relReturnSeries) m.set(p.time, p.value); return m; }, [relReturnSeries]);
  const relRatioMap = useMemo(() => { const m = new Map<string, number>(); for (const p of relRatioSeries) m.set(p.time, p.value); return m; }, [relRatioSeries]);
  const rawRatioMap = useMemo(() => { const m = new Map<string, number>(); for (const p of rawRatioSeries) m.set(p.time, p.value); return m; }, [rawRatioSeries]);

  // ── Chart creation helpers ─────────────────────────────────────────────────
  const createBaseChart = (container: HTMLElement) => {
    const chart = createThemedChart(container, {
      layout: { background: { type: ColorType.Solid, color: TRANSPARENT_COLOR }, textColor: TEXT_COLOR, fontSize: 11 },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor: GRID_LINE_COLOR },
      timeScale: { borderColor: GRID_LINE_COLOR, timeVisible: false, minBarSpacing: 0.05 },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: false,
      kineticScroll: { mouse: false, touch: false },
      height: 0,
    });
    chart.applyOptions({ handleScale: { mouseWheel: true, pinch: false, axisPressedMouseMove: false, axisDoubleClickReset: false } });
    return chart;
  };

  // ── Premium chart ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!premiumContainerRef.current) return;
    if (!premiumChartRef.current) {
      premiumChartRef.current = createBaseChart(premiumContainerRef.current);
      const addSeriesFn = (premiumChartRef.current as any).addSeries || (premiumChartRef.current as any).addAreaSeries?.bind(premiumChartRef.current);
      const series = premiumChartRef.current.addSeries(AreaSeries, {
        lineColor: TODAY_MARKER_COLOR, topColor: "rgba(245,158,11,0.30)", bottomColor: "rgba(245,158,11,0.02)",
        lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      premiumSeriesRef.current = series;
      series.createPriceLine({ price: 0, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    }
    if (premiumSeriesRef.current) {
      premiumSeriesRef.current.setData(toTimeValue(premiumSeries));
      premiumChartRef.current?.timeScale().fitContent();
    }
  }, [premiumSeries]);

  // ── Growth chart ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!growthContainerRef.current) return;
    if (!growthChartRef.current) {
      growthChartRef.current = createBaseChart(growthContainerRef.current);
      const series = growthChartRef.current.addSeries(LineSeries, {
        color: "rgba(56,189,248,0.95)", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      growthSeriesRef.current = series;
      series.createPriceLine({ price: 0, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    }
    if (growthSeriesRef.current) {
      growthSeriesRef.current.setData(toTimeValue(growthSeries));
      growthChartRef.current?.timeScale().fitContent();
    }
  }, [growthSeries]);

  // ── Ratio chart ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!ratioContainerRef.current) return;
    if (!ratioChartRef.current) {
      ratioChartRef.current = createBaseChart(ratioContainerRef.current);
      const series = ratioChartRef.current.addSeries(LineSeries, {
        color: "rgba(168,85,247,0.95)", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      ratioSeriesRef.current = series;
      series.createPriceLine({ price: 0, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    }
    if (ratioSeriesRef.current) {
      ratioSeriesRef.current.setData(toTimeValue(ratioSeries));
      ratioChartRef.current?.timeScale().fitContent();
    }
  }, [ratioSeries]);

  // ── Rolling Corr chart ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!rollCorrContainerRef.current) return;
    if (!rollCorrChartRef.current) {
      rollCorrChartRef.current = createBaseChart(rollCorrContainerRef.current);
      (rollCorrChartRef.current as any).applyOptions?.({ rightPriceScale: { borderColor: GRID_LINE_COLOR } });
      const seriesA = rollCorrChartRef.current.addSeries(AreaSeries, {
        lineColor: "rgba(20,184,166,0.95)", topColor: "rgba(20,184,166,0.30)", bottomColor: "rgba(20,184,166,0.02)",
        lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: -1, maxValue: 1 } }),
      });
      rollCorrSeriesRef.current = seriesA;
      seriesA.createPriceLine({ price: 0, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
      seriesA.createPriceLine({ price: 1, color: "rgba(255,255,255,0.10)", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
      seriesA.createPriceLine({ price: -1, color: "rgba(255,255,255,0.10)", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
      const seriesB = rollCorrChartRef.current.addSeries(LineSeries, {
        color: "rgba(217,70,239,0.95)", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: -1, maxValue: 1 } }),
      });
      rollCorrRatioSeriesRef.current = seriesB;
    }
    if (rollCorrSeriesRef.current) rollCorrSeriesRef.current.setData(toTimeValue(rollCorrSeries));
    if (rollCorrRatioSeriesRef.current) rollCorrRatioSeriesRef.current.setData(toTimeValue(rollCorrRatioVsABSeries));
  }, [rollCorrSeries, rollCorrRatioVsABSeries, visibleCharts]);

  // ── Rel Return chart ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!relReturnContainerRef.current) return;
    if (!relReturnChartRef.current) {
      relReturnChartRef.current = createBaseChart(relReturnContainerRef.current);
      const series = relReturnChartRef.current.addSeries(AreaSeries, {
        lineColor: "rgba(16,185,129,0.95)", topColor: "rgba(16,185,129,0.30)", bottomColor: "rgba(16,185,129,0.02)",
        lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      relReturnSeriesRef.current = series;
      series.createPriceLine({ price: 0, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    }
    if (relReturnSeriesRef.current) relReturnSeriesRef.current.setData(toTimeValue(relReturnSeries));
  }, [relReturnSeries, visibleCharts]);

  // ── Rel Ratio chart ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!relRatioContainerRef.current) return;
    if (!relRatioChartRef.current) {
      const opts: any = {};
      relRatioChartRef.current = createBaseChart(relRatioContainerRef.current);
      relRatioChartRef.current.applyOptions?.({ rightPriceScale: { borderColor: GRID_LINE_COLOR, mode: 1 } });
      const series = relRatioChartRef.current.addSeries(LineSeries, {
        color: "rgba(244,63,94,0.95)", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      relRatioSeriesRef.current = series;
      series.createPriceLine({ price: 1, color: ZERO_LINE_COLOR, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    }
    if (relRatioSeriesRef.current) relRatioSeriesRef.current.setData(toTimeValue(relRatioSeries));
  }, [relRatioSeries, visibleCharts]);

  // ── Raw Ratio chart ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!rawRatioContainerRef.current) return;
    if (!rawRatioChartRef.current) {
      rawRatioChartRef.current = createBaseChart(rawRatioContainerRef.current);
      rawRatioChartRef.current.applyOptions?.({ rightPriceScale: { borderColor: GRID_LINE_COLOR, mode: 1 } });
      const series = rawRatioChartRef.current.addSeries(LineSeries, {
        color: "rgba(56,189,248,0.95)", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      rawRatioSeriesRef.current = series;
    }
    if (rawRatioSeriesRef.current) rawRatioSeriesRef.current.setData(toTimeValue(rawRatioSeries));
  }, [rawRatioSeries, visibleCharts]);

  // ── RV Verdict chart ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!rvVerdictContainerRef.current) return;
    if (!rvVerdictChartRef.current) {
      rvVerdictChartRef.current = createBaseChart(rvVerdictContainerRef.current);
      const series = rvVerdictChartRef.current.addSeries(HistogramSeries, {
        priceFormat: { type: "price", precision: 0, minMove: 1 },
        priceLineVisible: false, lastValueVisible: true, base: 0,
      });
      rvVerdictSeriesRef.current = series;
    }
    if (rvVerdictSeriesRef.current) {
      const greenHigh = "rgba(34,197,94,0.95)";
      const greenMid = "rgba(34,197,94,0.55)";
      const redHigh = "rgba(239,68,68,0.95)";
      const redMid = "rgba(239,68,68,0.55)";
      const gray = "rgba(156,163,175,0.55)";
      const bars = rvVerdictSeries.map((pt: any) => {
        let color = gray;
        if (pt.score >= 2) color = greenHigh;
        else if (pt.score === 1) color = greenMid;
        else if (pt.score <= -2) color = redHigh;
        else if (pt.score === -1) color = redMid;
        return { time: pt.time, value: pt.score, color };
      });
      rvVerdictSeriesRef.current.setData(bars);
    }
  }, [rvVerdictSeries, visibleCharts]);

  // ── Fit all charts when data changes ──────────────────────────────────────
  useEffect(() => {
    if (premiumSeries.length === 0 && relReturnSeries.length === 0) return;
    const raf = requestAnimationFrame(() => {
      const refs = [premiumChartRef, growthChartRef, ratioChartRef, rollCorrChartRef,
        relReturnChartRef, relRatioChartRef, rawRatioChartRef, rvVerdictChartRef];
      for (const ref of refs) {
        try { ref.current?.timeScale().fitContent(); } catch {}
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [premiumSeries, growthSeries, ratioSeries, rollCorrSeries, relReturnSeries, relRatioSeries, rawRatioSeries, rvVerdictSeries]);

  // ── Canonical-panel indicators on the inline grid ─────────────────────────
  // One pass over the seven line charts: remove this effect's own series per
  // chart, then re-render via the shared band renderer. Charts persist, so
  // per-chart bookkeeping (not chart teardown) is required.
  const inlineIndSeriesRefs = useRef<Record<string, any[]>>({});
  useEffect(() => {
    const targets: Array<[string, any, { time: string; value: number }[]]> = [
      ["premium", premiumChartRef.current, premiumSeries as any],
      ["growth", growthChartRef.current, growthSeries as any],
      ["ratio", ratioChartRef.current, ratioSeries as any],
      ["rollCorr", rollCorrChartRef.current, rollCorrSeries as any],
      ["relReturn", relReturnChartRef.current, relReturnSeries as any],
      ["relRatio", relRatioChartRef.current, relRatioSeries as any],
      ["rawRatio", rawRatioChartRef.current, rawRatioSeries as any],
    ];
    for (const [id, chart, series] of targets) {
      if (!chart) continue;
      for (const s of inlineIndSeriesRefs.current[id] ?? []) { try { chart.removeSeries(s); } catch {} }
      inlineIndSeriesRefs.current[id] = [];
      const ind = inlineIndicators[id];
      if (!ind || Object.keys(ind).length === 0 || !series || series.length < 2) continue;
      try {
        renderBandIndicators(chart, series, ind, (s) => inlineIndSeriesRefs.current[id].push(s));
      } catch { /* indicators must never blank a P/D chart */ }
    }
  }, [inlineIndicators, premiumSeries, growthSeries, ratioSeries, rollCorrSeries, relReturnSeries, relRatioSeries, rawRatioSeries, visibleCharts, inlineAlertRev]);

  // ── Earnings primitives ────────────────────────────────────────────────────
  useEffect(() => {
    const attached: Array<{ series: any; primitive: any }> = [];
    const cleanup = () => {
      for (const { series, primitive } of attached) {
        try { series.detachPrimitive(primitive); } catch {}
      }
      earnPremRef.current = null;
      earnGrowthRef.current = null;
      earnRatioRef.current = null;
      earnRollCorrRef.current = null;
      earnRelReturnRef.current = null;
      earnRelRatioRef.current = null;
      earnRawRatioRef.current = null;
    };
    if (!showEarnings || earningsDates.length === 0) return cleanup;
    const markers = earningsDates.map((d) => ({ time: d, color: "#f59e0b", label: "E" }));
    const attach = (ref: React.MutableRefObject<any>, series: any) => {
      if (!series) return;
      const prim = new EarningsDatePrimitive(markers);
      try {
        series.attachPrimitive(prim);
        ref.current = prim;
        attached.push({ series, primitive: prim });
      } catch (e) {
        console.warn("Failed to attach earnings primitive:", e);
      }
    };
    attach(earnPremRef, premiumSeriesRef.current);
    attach(earnGrowthRef, growthSeriesRef.current);
    attach(earnRatioRef, ratioSeriesRef.current);
    attach(earnRollCorrRef, rollCorrSeriesRef.current);
    attach(earnRelReturnRef, relReturnSeriesRef.current);
    attach(earnRelRatioRef, relRatioSeriesRef.current);
    attach(earnRawRatioRef, rawRatioSeriesRef.current);
    requestAnimationFrame(() => {
      const chartRefs = [premiumChartRef, growthChartRef, ratioChartRef, rollCorrChartRef, relReturnChartRef, relRatioChartRef, rawRatioChartRef];
      for (const ref of chartRefs) {
        try { ref.current?.applyOptions({}); } catch {}
      }
    });
    return cleanup;
  }, [earningsDates, showEarnings,
    premiumSeries.length === 0, growthSeries.length === 0, ratioSeries.length === 0,
    rollCorrSeries.length === 0, relReturnSeries.length === 0, relRatioSeries.length === 0, rawRatioSeries.length === 0]);

  // ── Chart sync: logical range ──────────────────────────────────────────────
  useEffect(() => {
    const charts = [
      { chart: premiumChartRef.current, hasData: premiumSeries.length > 0 },
      { chart: growthChartRef.current, hasData: growthSeries.length > 0 },
      { chart: ratioChartRef.current, hasData: ratioSeries.length > 0 },
      { chart: rollCorrChartRef.current, hasData: rollCorrSeries.length > 0 },
      { chart: relReturnChartRef.current, hasData: relReturnSeries.length > 0 },
      { chart: relRatioChartRef.current, hasData: relRatioSeries.length > 0 },
      { chart: rawRatioChartRef.current, hasData: rawRatioSeries.length > 0 },
      { chart: rvVerdictChartRef.current, hasData: rvVerdictSeries.length > 0 },
    ].filter((c) => c.chart && c.hasData).map((c) => c.chart);
    if (charts.length < 2) return;
    return syncChartsByTime(charts);
  }, [premiumSeries.length === 0, growthSeries.length === 0, ratioSeries.length === 0, rollCorrSeries.length === 0,
    relReturnSeries.length === 0, relRatioSeries.length === 0, rawRatioSeries.length === 0, rvVerdictSeries.length === 0, visibleCharts]);

  // ── Chart sync: crosshair ─────────────────────────────────────────────────
  useEffect(() => {
    const normTime = (t: any): string | null => {
      if (t == null) return null;
      if (typeof t === "string") return t;
      if (typeof t === "object" && "year" in t) {
        const p = (n: number) => String(n).padStart(2, "0");
        return `${t.year}-${p(t.month)}-${p(t.day)}`;
      }
      if (typeof t === "number") {
        const d = new Date(t * 1000);
        const p = (n: number) => String(n).padStart(2, "0");
        return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
      }
      return null;
    };
    const items = [
      { chart: premiumChartRef.current, series: premiumSeriesRef.current, hasData: premiumSeries.length > 0 },
      { chart: growthChartRef.current, series: growthSeriesRef.current, hasData: growthSeries.length > 0 },
      { chart: ratioChartRef.current, series: ratioSeriesRef.current, hasData: ratioSeries.length > 0 },
      { chart: rollCorrChartRef.current, series: rollCorrSeriesRef.current, hasData: rollCorrSeries.length > 0 },
      { chart: relReturnChartRef.current, series: relReturnSeriesRef.current, hasData: relReturnSeries.length > 0 },
      { chart: relRatioChartRef.current, series: relRatioSeriesRef.current, hasData: relRatioSeries.length > 0 },
      { chart: rawRatioChartRef.current, series: rawRatioSeriesRef.current, hasData: rawRatioSeries.length > 0 },
      { chart: rvVerdictChartRef.current, series: rvVerdictSeriesRef.current, hasData: rvVerdictSeries.length > 0 },
    ].filter((i) => !!i.chart && !!i.series && i.hasData);
    if (items.length === 0) return;
    let syncing = false;
    // Only real pointer moves (param.sourceEvent) propagate — programmatic
    // crosshair sets from another chart arrive asynchronously and would echo
    // back, flickering the hovered chart's horizontal line.
    const makeHandler = (sourceChart: any) => (param: any) => {
      if (syncing) return;
      if (!param?.sourceEvent) return;
      syncing = true;
      try {
        const timeStr = param?.time ? normTime(param.time) : null;
        for (const { chart, series } of items) {
          if (chart === sourceChart) continue;
          try {
            if (param?.time && series) chart.setCrosshairPosition(NaN, param.time, series);
            else chart.clearCrosshairPosition();
          } catch {}
        }
        setCrosshairTime((prev) => (prev === timeStr ? prev : timeStr));
      } finally { syncing = false; }
    };
    const subs: Array<{ chart: any; fn: any }> = [];
    for (const { chart } of items) {
      const fn = makeHandler(chart);
      chart.subscribeCrosshairMove(fn);
      subs.push({ chart, fn });
    }
    return () => {
      for (const { chart, fn } of subs) {
        try { chart.unsubscribeCrosshairMove(fn); } catch {}
      }
      setCrosshairTime(null);
    };
  }, [premiumSeries.length === 0, growthSeries.length === 0, ratioSeries.length === 0, rollCorrSeries.length === 0,
    relReturnSeries.length === 0, relRatioSeries.length === 0, rawRatioSeries.length === 0, rvVerdictSeries.length === 0, visibleCharts]);

  // ── Resize observer ────────────────────────────────────────────────────────
  useEffect(() => {
    const resize = () => {
      const pairs = [
        [premiumContainerRef.current, premiumChartRef.current],
        [growthContainerRef.current, growthChartRef.current],
        [ratioContainerRef.current, ratioChartRef.current],
        [rollCorrContainerRef.current, rollCorrChartRef.current],
        [relReturnContainerRef.current, relReturnChartRef.current],
        [relRatioContainerRef.current, relRatioChartRef.current],
        [rawRatioContainerRef.current, rawRatioChartRef.current],
        [rvVerdictContainerRef.current, rvVerdictChartRef.current],
      ];
      for (const [container, chart] of pairs) {
        if (container && chart) {
          chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
        }
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    const containers = [
      premiumContainerRef.current, growthContainerRef.current, ratioContainerRef.current,
      rollCorrContainerRef.current, relReturnContainerRef.current, relRatioContainerRef.current,
      rawRatioContainerRef.current, rvVerdictContainerRef.current,
    ];
    for (const c of containers) if (c) ro.observe(c);
    window.addEventListener("resize", resize);
    return () => { ro.disconnect(); window.removeEventListener("resize", resize); };
  }, []);

  // ── Grid prominence restyle (charts are created once, so applyOptions live) ─
  useEffect(() => {
    const charts = [premiumChartRef, growthChartRef, ratioChartRef, rollCorrChartRef,
      relReturnChartRef, relRatioChartRef, rawRatioChartRef, rvVerdictChartRef];
    for (const ref of charts) {
      try { ref.current?.applyOptions({ grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } } }); } catch {}
    }
  }, [gridColor]);

  // ── Chart cleanup on unmount ───────────────────────────────────────────────
  useEffect(() => {
    return () => {
      const charts = [premiumChartRef, growthChartRef, ratioChartRef, rollCorrChartRef,
        relReturnChartRef, relRatioChartRef, rawRatioChartRef, rvVerdictChartRef];
      for (const ref of charts) {
        try { ref.current?.remove(); } catch {}
        ref.current = null;
      }
      const seriesRefs = [premiumSeriesRef, growthSeriesRef, ratioSeriesRef, rollCorrSeriesRef,
        rollCorrRatioSeriesRef, relReturnSeriesRef, relRatioSeriesRef, rawRatioSeriesRef, rvVerdictSeriesRef];
      for (const ref of seriesRefs) ref.current = null;
    };
  }, []);

  // ── Scatter canvas ─────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = scatterCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const gMap = new Map<string, number>();
    for (const pt of growthSeries) gMap.set(pt.time, pt.value);
    const points: Array<{ x: number; y: number; t: string; ageRatio: number }> = [];
    let idx = 0;
    const total = premiumSeries.length;
    for (const pt of premiumSeries) {
      const gv = gMap.get(pt.time);
      if (gv !== undefined && Number.isFinite(gv) && Number.isFinite(pt.value)) {
        points.push({ x: gv, y: pt.value, t: pt.time, ageRatio: total > 1 ? idx / (total - 1) : 1 });
      }
      idx++;
    }

    const margin = { l: 64, r: 24, t: 16, b: 56 };
    const pw = Math.max(0, w - margin.l - margin.r);
    const ph = Math.max(0, h - margin.t - margin.b);

    if (points.length < 5) {
      ctx.fillStyle = themed("rgba(255,255,255,0.45)", theme);
      ctx.font = "12px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillText(loadingCloses ? "Computing…" : "Not enough overlapping data", w / 2, h / 2);
      return;
    }

    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (const pt of points) {
      if (pt.x < xMin) xMin = pt.x;
      if (pt.x > xMax) xMax = pt.x;
      if (pt.y < yMin) yMin = pt.y;
      if (pt.y > yMax) yMax = pt.y;
    }
    const xPad = (xMax - xMin) * 0.06 || 1;
    const yPad = (yMax - yMin) * 0.06 || 1;
    xMin -= xPad; xMax += xPad; yMin -= yPad; yMax += yPad;
    if (xMin > 0 && xMin < xMax - xMin) xMin = 0;
    if (xMax < 0 && xMax > -(xMax - xMin)) xMax = 0;
    if (yMin > 0 && yMin < yMax - yMin) yMin = 0;
    if (yMax < 0 && yMax > -(yMax - yMin)) yMax = 0;

    const toX = (v: number) => margin.l + (v - xMin) / (xMax - xMin) * pw;
    const toY = (v: number) => margin.t + (1 - (v - yMin) / (yMax - yMin)) * ph;

    // Axes
    const gridLine = themed(GRID_LINE_COLOR, theme);
    ctx.strokeStyle = gridLine;
    ctx.lineWidth = 1;
    ctx.strokeRect(margin.l, margin.t, pw, ph);
    ctx.fillStyle = themed("rgba(255,255,255,0.55)", theme);
    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {
      const v = yMin + i / 4 * (yMax - yMin);
      const sy = toY(v);
      ctx.fillText(`${Math.round(v)}%`, margin.l - 6, sy);
      ctx.strokeStyle = gridLine;
      ctx.beginPath(); ctx.moveTo(margin.l, sy); ctx.lineTo(margin.l + pw, sy); ctx.stroke();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= 4; i++) {
      const v = xMin + i / 4 * (xMax - xMin);
      const sx = toX(v);
      ctx.fillText(`${Math.round(v)}`, sx, margin.t + ph + 6);
      ctx.strokeStyle = gridLine;
      ctx.beginPath(); ctx.moveTo(sx, margin.t); ctx.lineTo(sx, margin.t + ph); ctx.stroke();
    }

    // Zero lines
    ctx.strokeStyle = themed("rgba(255,255,255,0.22)", theme);
    ctx.setLineDash([3, 3]);
    if (xMin < 0 && xMax > 0) {
      const sx = toX(0);
      ctx.beginPath(); ctx.moveTo(sx, margin.t); ctx.lineTo(sx, margin.t + ph); ctx.stroke();
    }
    if (yMin < 0 && yMax > 0) {
      const sy = toY(0);
      ctx.beginPath(); ctx.moveTo(margin.l, sy); ctx.lineTo(margin.l + pw, sy); ctx.stroke();
    }
    ctx.setLineDash([]);

    // Axis labels
    ctx.fillStyle = themed("rgba(255,255,255,0.75)", theme);
    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(`Growth differential (pp) — ${growthMetric}`, margin.l + pw / 2, h - 14);
    ctx.save();
    ctx.translate(16, margin.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`Premium / Discount (%) — ${valMetric}`, 0, 0);
    ctx.restore();

    const periodFilterFn = parsePeriodFilter(periodFilter);
    const hasFilter = periodFilterFn !== null;
    const isHighlighted = (t: string) => hasFilter && periodFilterFn!(t);

    if (scatterView === "heatmap") {
      const cellSize = Math.max(8, Math.floor(pw / 32));
      const cols = Math.max(1, Math.floor(pw / cellSize));
      const rows = Math.max(1, Math.floor(ph / cellSize));
      const grid = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
      let maxCount = 0;
      for (const pt of points) {
        const col = Math.floor((toX(pt.x) - margin.l) / cellSize);
        const row = Math.floor((toY(pt.y) - margin.t) / cellSize);
        if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
        grid[row][col]++;
        if (grid[row][col] > maxCount) maxCount = grid[row][col];
      }
      // Low end: dark navy on the dark theme; pale blue-grey on light so sparse
      // cells read as faint, not as dark holes.
      const lo = theme === "dark" ? [20, 30, 60] : [205, 220, 236];
      const heatColor = (t: number): [number, number, number] => {
        const f = Math.pow(Math.max(0, Math.min(1, t)), 0.55);
        if (f < 0.5) {
          const g = f / 0.5;
          return [Math.round(lo[0] + (45 - lo[0]) * g), Math.round(lo[1] + (170 - lo[1]) * g), Math.round(lo[2] + (180 - lo[2]) * g)];
        } else {
          const g = (f - 0.5) / 0.5;
          return [Math.round(45 + 200 * g), Math.round(170 - 12 * g), Math.round(180 - 169 * g)];
        }
      };
      if (maxCount > 0) {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const cnt = grid[r][c];
            if (cnt === 0) continue;
            const [ri, gi, bi] = heatColor(cnt / maxCount);
            const alpha = 0.45 + 0.5 * (cnt / maxCount);
            ctx.fillStyle = `rgba(${ri}, ${gi}, ${bi}, ${alpha})`;
            ctx.fillRect(margin.l + c * cellSize, margin.t + r * cellSize, cellSize, cellSize);
          }
        }
        // Legend
        const legW = 100, legH = 8;
        const legX = margin.l + pw - legW - 4, legY = margin.t + 6;
        for (let i = 0; i < legW; i++) {
          const [ri, gi, bi] = heatColor(i / (legW - 1));
          ctx.fillStyle = `rgba(${ri}, ${gi}, ${bi}, 0.95)`;
          ctx.fillRect(legX + i, legY, 1, legH);
        }
        ctx.strokeStyle = themed("rgba(255,255,255,0.25)", theme); ctx.lineWidth = 1;
        ctx.strokeRect(legX, legY, legW, legH);
        ctx.fillStyle = themed("rgba(255,255,255,0.7)", theme); ctx.font = "9px ui-monospace, monospace";
        ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText("low", legX, legY + legH + 2);
        ctx.textAlign = "right";
        ctx.fillText(`${maxCount} days`, legX + legW, legY + legH + 2);
      }
      if (hasFilter) {
        for (const pt of points) {
          if (isHighlighted(pt.t)) {
            ctx.fillStyle = "rgba(56,189,248,0.95)";
            ctx.beginPath(); ctx.arc(toX(pt.x), toY(pt.y), 3.5, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = "rgba(15,23,42,0.6)"; ctx.lineWidth = 0.5;
            ctx.stroke();
          }
        }
      }
    } else if (hasFilter) {
      for (const pt of points) {
        if (!isHighlighted(pt.t)) {
          ctx.fillStyle = themed("rgba(255,255,255,0.06)", theme);
          ctx.beginPath(); ctx.arc(toX(pt.x), toY(pt.y), 2, 0, Math.PI * 2); ctx.fill();
        }
      }
      for (const pt of points) {
        if (isHighlighted(pt.t)) {
          ctx.fillStyle = "rgba(56,189,248,0.85)";
          ctx.beginPath(); ctx.arc(toX(pt.x), toY(pt.y), 4, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else {
      for (const pt of points) {
        const alpha = 0.18 + 0.65 * pt.ageRatio;
        const radius = 2 + 2.5 * pt.ageRatio;
        const r = Math.round(245 - 60 * (1 - pt.ageRatio));
        const g = Math.round(158 - 80 * (1 - pt.ageRatio));
        const b = Math.round(11 + 180 * (1 - pt.ageRatio));
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.beginPath(); ctx.arc(toX(pt.x), toY(pt.y), radius, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Today marker
    if (points.length > 0) {
      const today = points[points.length - 1];
      ctx.strokeStyle = TODAY_MARKER_COLOR; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(toX(today.x), toY(today.y), 6, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "rgba(245,158,11,0.95)";
      ctx.font = "10px ui-monospace, monospace"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText("today", toX(today.x) + 9, toY(today.y));
    }

    // Pin date marker
    let pinDateMatch: { x: number; y: number; t: string } | null = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(pinDate.trim()) && points.length > 0) {
      let best = points[0], minDiff = Infinity;
      const pinMs = Date.parse(pinDate.trim());
      if (Number.isFinite(pinMs)) {
        for (const pt of points) {
          const ptMs = Date.parse(pt.t);
          if (!Number.isFinite(ptMs)) continue;
          const diff = Math.abs(ptMs - pinMs);
          if (diff < minDiff) { minDiff = diff; best = pt; }
        }
        pinDateMatch = { x: best.x, y: best.y, t: best.t };
      }
    }
    if (pinDateMatch) {
      const px = toX(pinDateMatch.x), py = toY(pinDateMatch.y);
      const color = "rgba(34,197,94,0.95)";
      ctx.strokeStyle = "rgba(34,197,94,0.35)"; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(margin.l, py); ctx.lineTo(margin.l + pw, py); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px, margin.t); ctx.lineTo(px, margin.t + ph); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.stroke();
      const label = `${pinDateMatch.t}  •  prem ${pinDateMatch.y.toFixed(1)}%  •  Δg ${formatDeltaG(pinDateMatch.x, growthMetric)}`;
      ctx.font = "10px ui-monospace, monospace";
      const labelW = ctx.measureText(label).width + 12;
      const labelH = 18;
      let lx = px + 12, ly = py - labelH - 12;
      if (lx + labelW > margin.l + pw) lx = px - labelW - 12;
      if (ly < margin.t) ly = py + 12;
      ctx.fillStyle = theme === "dark" ? "rgba(20,20,20,0.92)" : "rgba(255,255,255,0.92)"; ctx.fillRect(lx, ly, labelW, labelH);
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(lx, ly, labelW, labelH);
      ctx.fillStyle = theme === "dark" ? color : guardLine(color, theme); ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 6, ly + labelH / 2);
    }
  }, [premiumSeries, growthSeries, valMetric, growthMetric, loadingCloses, pinDate, periodFilter, scatterView, theme]);

  // ── CSV export ─────────────────────────────────────────────────────────────
  function handleExportCSV() {
    const gMap = new Map<string, number>();
    for (const pt of growthSeries) gMap.set(pt.time, pt.value);
    const rows = ["date,premium_pct,growth_diff_pp,rel_return_pp,rel_ratio"];
    for (const pt of premiumSeries) {
      const gv = gMap.get(pt.time);
      const relRet = relReturnMap.get(pt.time);
      const relRat = relRatioMap.get(pt.time);
      rows.push(`${pt.time},${pt.value.toFixed(4)},${gv !== undefined ? gv.toFixed(4) : ""},${relRet !== undefined ? relRet.toFixed(4) : ""},${relRat !== undefined ? relRat.toFixed(6) : ""}`);
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const filename = compareMode === "peer"
      ? `${target}_vs_${dimension}_${valMetric}_${growthMetric}.csv`
      : compareMode === "ticker"
      ? `${target}_vs_${peerTicker}_${valMetric}_${growthMetric}.csv`
      : compareMode === "basket"
      ? `${target}_vs_basket_${basketLabel}_${valMetric}_${growthMetric}.csv`
      : `${groupALabel}_vs_${groupBLabel}_${valMetric}_${growthMetric}.csv`;
    a.download = filename.replace(/\s+/g, "_");
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── Inline IQR bar helper ─────────────────────────────────────────────────
  function IQRBar({ p25, p50, p75, today, fmt }: { p25: number; p50: number; p75: number; today: number; fmt: (v: number) => string }) {
    const allVals = [p25, p50, p75, today];
    const lo = Math.min(...allVals) - 0.5;
    const hi = Math.max(...allVals) + 0.5;
    const range = Math.max(0.001, hi - lo);
    const pct = (v: number) => `${((v - lo) / range) * 100}%`;
    return (
      <div className="relative h-5 w-full bg-muted/20 rounded-sm overflow-hidden">
        <div
          className="absolute top-0 bottom-0 bg-cyan-500/15 border-l border-r border-cyan-400/40"
          style={{ left: pct(p25), width: `calc(${pct(p75)} - ${pct(p25)})` }}
          title={`IQR: ${fmt(p25)} … ${fmt(p75)}`}
        />
        <div className="absolute top-0 bottom-0 w-px bg-cyan-300" style={{ left: pct(p50) }} title={`Implied: ${fmt(p50)}`} />
        <div className="absolute top-0 bottom-0 w-0.5 bg-amber-300" style={{ left: pct(today) }} title={`Today: ${fmt(today)}`} />
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const rvVerdictLabelClass =
    rvVerdictAnalysis.label === "Attractive"
      ? "text-emerald-300 border-emerald-500/40 bg-emerald-500/10"
      : rvVerdictAnalysis.label === "Expensive"
      ? "text-rose-300 border-rose-500/40 bg-rose-500/10"
      : "text-amber-300 dark:text-amber-300/90 border-amber-500/30 bg-amber-500/5";
  const fmtPP = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}pp`;
  const fmtPct2 = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  const fmtDg = (v: number) => formatDeltaG(v, growthMetric);

  // Maximize: one chart takes over the whole grid; others (and the right
  // column) hide via display so chart instances stay alive and the shared
  // ResizeObserver re-fits them on toggle. A maximized chart whose visibility
  // chip gets toggled off no longer counts — otherwise the whole grid blanks.
  const maxActive = maximizedChart !== null && visibleCharts.has(maximizedChart);
  const chartShown = (id: string) => visibleCharts.has(id) && (!maxActive || maximizedChart === id);
  const maxBtn = (id: string) => (
    <button
      className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground hover:bg-accent flex-shrink-0"
      onClick={() => setMaximizedChart((v) => (v === id ? null : id))}
      title={maximizedChart === id ? "Restore layout" : "Maximize this chart"}
      data-testid={`pd-max-${id}`}
    >
      {maximizedChart === id ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
    </button>
  );
  // Opens the shared indicator detail (series + rolling z + full indicator suite).
  const detailBtn = (id: string) => (
    <button
      className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground hover:bg-accent flex-shrink-0"
      onClick={() => setPdDetail(id)}
      title="Open with indicators (full chart + rolling z + Charts-tab indicator suite)"
      data-testid={`pd-detail-${id}`}
    >
      <LineChart className="w-3 h-3" />
    </button>
  );

  // Jump to the Charts tab: ticker-vs-ticker pairings open as an A/B ratio
  // (pair-remap hand-off); all other compare modes open the target with its
  // valuation-multiple pane (metric-agnostic rerate hand-off).
  const openInCharts = () => {
    if (!target) return;
    try {
      if (compareMode === "ticker" && peerTicker) {
        sessionStorage.setItem("reit-viz:pair-remap-to-charts", `${target}/${peerTicker}`);
      } else {
        sendRerateToCharts(target, valMetric, 756, "Premium / Discount");
        return;
      }
    } catch {}
    navigate("/");
  };

  // Workbench bridge: the verdict + its walk-forward track record for the
  // combined backtest modal (same numbers as the inline strip below).
  const comparisonLabel = compareMode === "peer" ? `peer median · ${peerLabel || "—"}` : compareMode === "ticker" ? `vs ${peerTicker || "—"}` : compareMode === "basket" ? `basket ${basketLabel}` : `${groupALabel} vs ${groupBLabel}`;
  useEffect(() => {
    if (!onTrackRecord || !target) return;
    onTrackRecord({ subject: target, comparison: comparisonLabel, valMetric, growthMetric, band: rvBand, label: rvVerdictAnalysis.label, rationale: rvVerdictAnalysis.rationale, backtest: rvBacktest });
  }, [onTrackRecord, target, comparisonLabel, valMetric, growthMetric, rvBand, rvVerdictAnalysis, rvBacktest]);

  return (
    <div className="flex flex-col h-full bg-background overflow-y-auto overflow-x-hidden" data-testid="pd-lens">
      {/* ── Header ── */}
      <div className="border-b border-border bg-card px-4 py-2.5 flex-shrink-0">
        <div className="flex items-end gap-3 flex-wrap">
          <PagePresets
            storageKey="reit-viz:premium-discount:presets"
            label="Templates"
            testIdPrefix="pd-page-presets"
            className="order-last ml-auto self-center"
            capture={captureState}
            apply={applyState}
          />
          {/* Ticker */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker</label>
            {/* Shared picker (search by ticker / name, classification chips); workbook names only. */}
            <UnifiedTickerPicker tickers={tickers} value={target} onChange={setTarget} disabled={loading} label="" allowYahoo={false} placeholder="Search ticker or name…" testId="select-target" />
          </div>

          {/* Compare mode */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Compare To</label>
            <div className="flex border border-border rounded overflow-hidden text-[10px] font-mono">
              <button onClick={() => setCompareMode("peer")} className={`px-2 py-1 transition-colors ${compareMode === "peer" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`} data-testid="btn-mode-peer" title="Compare target ticker against peer group median">Peer Group</button>
              <button onClick={() => setCompareMode("ticker")} className={`px-2 py-1 transition-colors border-l border-border ${compareMode === "ticker" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`} data-testid="btn-mode-ticker" title="Compare target ticker against a single chosen ticker">Ticker</button>
              <button onClick={() => setCompareMode("group")} className={`px-2 py-1 transition-colors border-l border-border ${compareMode === "group" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`} data-testid="btn-mode-group" title="Compare an entire classification group vs another (e.g. Net Lease vs All REITs)">Group</button>
              <button onClick={() => setCompareMode("basket")} className={`px-2 py-1 transition-colors border-l border-border ${compareMode === "basket" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`} data-testid="btn-mode-basket" title="Compare target ticker against a named custom basket">Basket</button>
            </div>
          </div>

          {/* Basket mode UI */}
          {compareMode === "basket" && (
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
              <div className="flex gap-1 items-center">
                {baskets.length === 0 ? (
                  <button type="button" onClick={() => setBasketEditorOpen(true)} className="flex items-center gap-1 text-[11px] font-mono px-2 py-1 border border-amber-500/60 bg-amber-500/10 text-amber-300 rounded hover:bg-amber-500/20 transition-colors" data-testid="btn-create-first-basket" title="Create your first basket">
                    <Settings2 className="w-3 h-3" /> + Create your first basket
                  </button>
                ) : (
                  <>
                    <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px]" value={basketId ?? ""} onChange={(e) => setBasketId(e.target.value)} data-testid="select-basket">
                      {!basketId && <option value="">— select basket —</option>}
                      {baskets.map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
                    </select>
                    <button type="button" onClick={() => setBasketEditorOpen(true)} className="flex items-center gap-1 text-[10px] font-mono px-2 py-1 border border-dashed border-border rounded text-muted-foreground hover:text-foreground hover:border-amber-500/40 transition-colors" title="Manage baskets">
                      <Settings2 className="w-3 h-3" /> Manage
                    </button>
                  </>
                )}
              </div>
              {basketSelected && basketSelected.tickers.length < 2 && (
                <span className="text-[10px] font-mono text-amber-400">Add at least 2 tickers to this basket</span>
              )}
              {basketSelected && basketSelected.tickers.length >= 2 && (
                <span className="text-[10px] font-mono text-muted-foreground">{basketSelected.tickers.length} tickers</span>
              )}
              <div className="flex items-center gap-1 mt-1" data-testid="basket-aggregation-toggle">
                <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Aggregation</span>
                <div className="flex border border-border rounded overflow-hidden">
                  <button type="button" onClick={() => setBasketAggregation("capWeighted")} className={`text-[10px] font-mono px-2 py-0.5 transition-colors ${basketAggregation === "capWeighted" ? "bg-amber-500/20 text-amber-300" : "text-muted-foreground hover:text-foreground"}`} title="Cap-weighted">Cap-wtd</button>
                  <button type="button" onClick={() => setBasketAggregation("median")} className={`text-[10px] font-mono px-2 py-0.5 transition-colors ${basketAggregation === "median" ? "bg-amber-500/20 text-amber-300" : "text-muted-foreground hover:text-foreground"}`} title="Plain cross-sectional median">Median</button>
                </div>
              </div>
            </div>
          )}

          {/* Peer mode */}
          {compareMode === "peer" ? (
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Peer Group</label>
              <div className="flex gap-1">
                <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[110px]" value={dimension} onChange={(e) => { setDimension(e.target.value); setPeerValueOverride(""); }} data-testid="select-dimension" title="Classification dimension for the peer group">
                  {CLASSIFICATION_DIMENSIONS.filter((d: string) => getClassTaxonomy().isVisible(d)).map((d: string) => <option key={d} value={d}>{DIMENSION_LABELS[d]}</option>)}
                </select>
                <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[170px]" value={peerValueOverride || peerLabel || ""} onChange={(e) => setPeerValueOverride(e.target.value)} data-testid="select-peer-value" title="Classification value: defaults to the target ticker's own group">
                  {peerLabel && peerLabel !== ALL_REITS_KEY && <option value={peerLabel}>{peerLabel}{peerValueOverride ? "" : " (auto)"}</option>}
                  <option value={ALL_REITS_KEY}>All REITs</option>
                  {(dimensionValues[dimension] || []).filter((v) => v !== peerLabel).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-1 flex-wrap" data-testid="pd-peer-filter">
                <Hinted id="shared-pd-peer-levels">
                  <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Peers in</span>
                </Hinted>
                <ClassFilterRow
                  filters={peerFilters}
                  onChange={setPeerFilters}
                  options={peerChoices.options}
                  counts={peerChoices.counts}
                  testIdPrefix="pd-peer"
                  className=""
                />
                {peerFilterEmpty && <span className="text-[10px] font-mono text-amber-400" data-testid="pd-peer-no-match">No peers match these filters</span>}
              </div>
            </div>
          ) : compareMode === "ticker" ? (
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">vs Ticker</label>
              <UnifiedTickerPicker tickers={tickers.filter((t: any) => t.ticker !== target)} value={peerTicker} onChange={setPeerTicker} disabled={loading} label="" allowYahoo={false} placeholder="select a ticker…" testId="select-peer-ticker" />
            </div>
          ) : compareMode === "group" ? (
            <>
              {/* Group A */}
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Group A</label>
                  <div className="flex border border-border rounded overflow-hidden text-[9px] font-mono">
                    <button type="button" onClick={() => setGroupAKind("classification")} className={`px-1.5 py-0.5 transition-colors ${groupAKind === "classification" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent"}`}>Class</button>
                    <button type="button" onClick={() => setGroupAKind("basket")} className={`px-1.5 py-0.5 border-l border-border transition-colors ${groupAKind === "basket" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent"}`}>Basket</button>
                  </div>
                </div>
                {groupAKind === "classification" ? (
                  <div className="flex gap-1">
                    <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[110px]" value={groupADim} onChange={(e) => { setGroupADim(e.target.value); setGroupAValue(""); }} data-testid="select-group-a-dim">
                      {CLASSIFICATION_DIMENSIONS.filter((d: string) => getClassTaxonomy().isVisible(d)).map((d: string) => <option key={d} value={d}>{DIMENSION_LABELS[d]}</option>)}
                    </select>
                    <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[170px]" value={groupAValue} onChange={(e) => setGroupAValue(e.target.value)} data-testid="select-group-a-value">
                      {groupAValue === "" && <option value="">— select —</option>}
                      <option value={ALL_REITS_KEY}>All REITs</option>
                      {(dimensionValues[groupADim] || []).map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                ) : (
                  <div className="flex gap-1 items-center">
                    {baskets.length === 0 ? (
                      <span className="text-[10px] font-mono text-muted-foreground italic">No baskets</span>
                    ) : (
                      <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px]" value={groupABasketId} onChange={(e) => setGroupABasketId(e.target.value)} data-testid="select-group-a-basket">
                        {!groupABasketId && <option value="">— select basket —</option>}
                        {baskets.map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
                      </select>
                    )}
                    <button type="button" onClick={() => setBasketEditorOpen(true)} className="p-1 border border-dashed border-border rounded text-muted-foreground hover:text-amber-400 hover:border-amber-500/40 transition-colors" title="Manage baskets">
                      <Settings2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
              {/* Group B */}
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Group B</label>
                  <div className="flex border border-border rounded overflow-hidden text-[9px] font-mono">
                    <button type="button" onClick={() => setGroupBKind("classification")} className={`px-1.5 py-0.5 transition-colors ${groupBKind === "classification" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent"}`}>Class</button>
                    <button type="button" onClick={() => setGroupBKind("basket")} className={`px-1.5 py-0.5 border-l border-border transition-colors ${groupBKind === "basket" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent"}`}>Basket</button>
                  </div>
                </div>
                {groupBKind === "classification" ? (
                  <div className="flex gap-1">
                    <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[110px]" value={groupBDim} onChange={(e) => { setGroupBDim(e.target.value); setGroupBValue(ALL_REITS_KEY); }} data-testid="select-group-b-dim">
                      {CLASSIFICATION_DIMENSIONS.filter((d: string) => getClassTaxonomy().isVisible(d)).map((d: string) => <option key={d} value={d}>{DIMENSION_LABELS[d]}</option>)}
                    </select>
                    <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[170px]" value={groupBValue} onChange={(e) => setGroupBValue(e.target.value)} data-testid="select-group-b-value" title="Classification value for Group B (or All REITs for entire universe)">
                      <option value={ALL_REITS_KEY}>All REITs</option>
                      {(dimensionValues[groupBDim] || []).map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                ) : (
                  <div className="flex gap-1 items-center">
                    {baskets.length === 0 ? (
                      <span className="text-[10px] font-mono text-muted-foreground italic">No baskets</span>
                    ) : (
                      <select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px]" value={groupBBasketId} onChange={(e) => setGroupBBasketId(e.target.value)} data-testid="select-group-b-basket">
                        {!groupBBasketId && <option value="">— select basket —</option>}
                        {baskets.map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
                      </select>
                    )}
                    <button type="button" onClick={() => setBasketEditorOpen(true)} className="p-1 border border-dashed border-border rounded text-muted-foreground hover:text-amber-400 hover:border-amber-500/40 transition-colors" title="Manage baskets">
                      <Settings2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}

          {/* Valuation metric */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Valuation</label>
            {/* Searchable (All | Market | Fundamentals): the classic multiples
                pinned under "Common", every other Valuation / Yields metric below. */}
            <MetricPicker
              value={valMetric}
              onChange={(m) => { valMetricOverrideRef.current = true; setValMetric(m); }}
              testId="select-val-metric"
              symbols={metricCoverageSymbols(target)}
              include={inCategories(...VALUATION_CATEGORIES)}
              frontGroups={valCommonGroups}
              labelOf={pdMetricLabel}
              triggerClassName="h-7 text-xs font-mono w-[190px]"
            />
          </div>

          {/* Growth metric */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Growth</label>
            <MetricPicker
              value={growthMetric}
              onChange={(m) => { growthMetricOverrideRef.current = true; setGrowthMetric(m); }}
              testId="select-growth-metric"
              symbols={metricCoverageSymbols(target)}
              include={(m, c) => c === "Growth" || (c === "Default" && /growth/i.test(m))}
              frontGroups={growthCommonGroups}
              labelOf={pdMetricLabel}
              triggerClassName="h-7 text-xs font-mono w-[230px]"
            />
          </div>
          <ValuationAsOfChip metrics={[valMetric]} className="self-center" testId="pd-asof-chip" />
        </div>

        {/* ── Second header row: chart visibility (left) + actions (right) ── */}
        <div className="mt-2 pt-2 border-t border-border/50 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap" data-testid="chart-toggles">
            <span className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider mr-1">
              <LayoutIcon className="w-3 h-3" /> Charts
            </span>
            {CHART_IDS.map((id) => {
              const active = visibleCharts.has(id);
              return (
                <button
                  key={id}
                  onClick={() => setVisibleCharts((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; })}
                  className={`text-[10px] font-mono px-2 py-1 border rounded transition-colors ${active ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
                  data-testid={`toggle-chart-${id}`}
                  title={`Show/hide ${CHART_LABELS[id]} chart`}
                >
                  {CHART_LABELS[id]}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => setShowIndicators((v) => !v)}
              className={`flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 border rounded ${showIndicators ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
              data-testid="pd-indicators-toggle"
              title="Indicators panel for the inline chart grid"
            >
              <TrendingUp className="w-3.5 h-3.5" /> Indicators
            </button>
            <button
              onClick={openInCharts}
              disabled={!target}
              className="flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 border border-border rounded hover:bg-accent text-muted-foreground hover:text-foreground disabled:opacity-40"
              data-testid="pd-open-charts"
              title={compareMode === "ticker" && peerTicker
                ? `Open ${target}/${peerTicker} as a ratio on the Charts tab`
                : `Open ${target || "target"} on the Charts tab with its ${valMetric} pane`}
            >
              <CandlestickChart className="w-3.5 h-3.5" /> Charts
            </button>
            <button onClick={() => setShowEarnings(!showEarnings)} className={`flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 border rounded ${showEarnings ? "border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-400" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`} data-testid="toggle-earnings" title="Toggle earnings date markers">
              <Calendar className="w-3.5 h-3.5" /> Earnings
            </button>
            <button onClick={handleExportCSV} className="flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 border border-border rounded hover:bg-accent text-muted-foreground hover:text-foreground" data-testid="btn-csv" disabled={premiumSeries.length === 0}>
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <GridProminenceToggle />
            {loadingCloses && (
              <span className="flex items-center gap-1 text-[10px] font-mono text-amber-400">
                <Loader2 className="w-3 h-3 animate-spin" /> computing
              </span>
            )}
          </div>
        </div>

        {/* Status line */}
        <div className="mt-2 text-[10px] font-mono text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
          {compareMode === "peer" ? (
            <>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">PEER GROUP:</span> <span className="text-foreground">{peerLabel || "—"}</span> <span className="text-muted-foreground dark:text-muted-foreground/85">({DIMENSION_LABELS[dimension]})</span></span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">PEERS:</span> <span className="text-foreground">{peerTickers.length}</span>{peerCount > 0 && peerCount !== peerTickers.length && <span className="text-muted-foreground dark:text-muted-foreground/85"> · {peerCount} with data</span>}</span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">METHOD:</span> <span className="text-foreground">median of peers (excl. self), % diff</span></span>
            </>
          ) : compareMode === "ticker" ? (
            <>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">PAIR:</span> <span className="text-foreground">{target || "—"}</span> <span className="text-muted-foreground dark:text-muted-foreground/85">vs</span> <span className="text-foreground">{peerTicker || "—"}</span>{peerTickerName && peerTickerName !== peerTicker && <span className="text-muted-foreground dark:text-muted-foreground/85"> · {peerTickerName}</span>}</span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">METHOD:</span> <span className="text-foreground">% diff vs ticker</span></span>
            </>
          ) : compareMode === "basket" ? (
            <>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">BASKET:</span> <span className="text-foreground">{basketLabel}</span> {basketSelected && <span className="text-muted-foreground dark:text-muted-foreground/85">({basketSelected.tickers.length} tickers)</span>}</span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">TARGET:</span> <span className="text-foreground">{target || "—"}</span></span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">METHOD:</span> <span className="text-foreground">basket median, % diff</span></span>
            </>
          ) : (
            <>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">GROUP A:</span> <span className="text-foreground">{groupALabel}</span> <span className="text-muted-foreground dark:text-muted-foreground/85">({groupAKind === "basket" ? `basket · ${peerCountA}` : `${DIMENSION_LABELS[groupADim]} · ${peerCountA}`})</span></span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">GROUP B:</span> <span className="text-foreground">{groupBLabel}</span> <span className="text-muted-foreground dark:text-muted-foreground/85">({groupBKind === "basket" ? `basket · ${peerCountB}` : `${DIMENSION_LABELS[groupBDim]} · ${peerCountB}`})</span></span>
              <span><span className="text-muted-foreground dark:text-muted-foreground/85">METHOD:</span> <span className="text-foreground">median × median, % diff A vs B</span></span>
            </>
          )}
          {error && <span className="text-red-400">{error}</span>}
        </div>
      </div>

      {/* ── Summary stats row ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 min-[1500px]:grid-cols-8 gap-px bg-border border-b border-border flex-shrink-0">
        <StatCard
          label="Premium / Discount"
          value={formatPercent(summaryStats.lastP)}
          sub={compareMode === "peer" ? `vs ${valMetric}` : compareMode === "ticker" ? `vs ${peerTicker || "—"} · ${valMetric}` : compareMode === "basket" ? `vs basket ${basketLabel} · ${valMetric}` : `${groupALabel} vs ${groupBLabel} · ${valMetric}`}
          tone={summaryStats.lastP > 0 ? "rich" : summaryStats.lastP < 0 ? "cheap" : "neutral"}
        />
        <StatCard
          label="History percentile"
          value={Number.isFinite(summaryStats.pctile) ? `${summaryStats.pctile.toFixed(0)}%` : "—"}
          sub={summaryStats.pctile > 80 ? "richest 20%" : summaryStats.pctile < 20 ? "cheapest 20%" : "mid-range"}
          tone={summaryStats.pctile > 80 ? "rich" : summaryStats.pctile < 20 ? "cheap" : "neutral"}
        />
        <StatCard label="Z-score" value={formatFixed(summaryStats.z)} sub="vs own history" tone={summaryStats.z > 1.5 ? "rich" : summaryStats.z < -1.5 ? "cheap" : "neutral"} />
        <StatCard
          label="Growth differential"
          value={formatDeltaG(summaryStats.lastG, growthMetric)}
          sub={compareMode === "peer" ? "pp vs peer median" : compareMode === "ticker" ? `pp vs ${peerTicker || "—"}` : compareMode === "basket" ? `pp vs basket ${basketLabel}` : `pp · ${groupALabel} vs ${groupBLabel}`}
          tone={summaryStats.lastG > 0 ? "cheap" : summaryStats.lastG < 0 ? "rich" : "neutral"}
        />
        <StatCard label="Premium ↔ Growth corr" value={formatFixed(summaryStats.corr)} sub={summaryStats.corr > 0.4 ? "premium tracks growth" : summaryStats.corr < -0.4 ? "premium fights growth" : "weak relationship"} tone="neutral" />
        <StatCard label="Prem÷Δg ↔ A/B corr" value={formatFixed(summaryStats.corrRatioVsAB)} sub={summaryStats.corrRatioVsAB > 0.4 ? "ratio tracks price spread" : summaryStats.corrRatioVsAB < -0.4 ? "ratio fights price spread" : "weak relationship"} tone="neutral" />
        <StatCard
          label="Rel return since anchor"
          value={Number.isFinite(summaryStats.relReturnSinceAnchor) ? `${summaryStats.relReturnSinceAnchor >= 0 ? "+" : ""}${summaryStats.relReturnSinceAnchor.toFixed(1)}pp` : "—"}
          sub={anchorDate ? `since ${anchorDate}${pinDate ? " (pin)" : ""}` : compareMode === "peer" ? "vs peer median" : compareMode === "ticker" ? `vs ${peerTicker || "—"}` : compareMode === "basket" ? `vs basket ${basketLabel}` : `${groupALabel} vs ${groupBLabel}`}
          tone={summaryStats.relReturnSinceAnchor > 0 ? "cheap" : summaryStats.relReturnSinceAnchor < 0 ? "rich" : "neutral"}
        />
        <StatCard
          label="Forward 1Y rel return"
          value={Number.isFinite(summaryStats.forwardRelReturn252) ? `${summaryStats.forwardRelReturn252 >= 0 ? "+" : ""}${summaryStats.forwardRelReturn252.toFixed(1)}pp` : "—"}
          sub="252d after anchor"
          tone={summaryStats.forwardRelReturn252 > 0 ? "cheap" : summaryStats.forwardRelReturn252 < 0 ? "rich" : "neutral"}
        />
      </div>

      {/* ── RV Verdict panel ── */}
      {(() => {
        const rv = rvVerdictAnalysis;
        return (
          <div className="border-b border-border bg-card/60 flex-shrink-0" data-testid="rv-verdict-panel">
            <div className="px-3 py-2 flex items-center gap-3 flex-wrap">
              <span className="text-[10px] font-mono text-amber-300 uppercase tracking-wider">RV Verdict</span>
              <span className={`text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border ${rvVerdictLabelClass}`} data-testid="rv-verdict-label">{rv.label}</span>
              <span className="text-[10px] font-mono text-muted-foreground" data-testid="rv-verdict-rationale">{rv.rationale}</span>
              <div className="ml-auto flex items-center gap-2">
                <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                {/* value formatted to the option spelling: String(0.2) = "0.2" matched no option, so the select showed "Ultra Tight" */}
                <select data-testid="rv-band-select" value={rvBand.toFixed(2)} onChange={(e) => setRvBand(parseFloat(e.target.value))} className="h-6 text-[11px] font-mono bg-background border border-border rounded px-1.5">
                  <option value="0.05">Ultra Tight (0.05σ)</option>
                  <option value="0.10">Very Tight (0.10σ)</option>
                  <option value="0.20">Tight (0.20σ)</option>
                  <option value="0.35">Default (0.35σ)</option>
                  <option value="0.50">Loose (0.50σ)</option>
                </select>
              </div>
            </div>
            {rvBacktest && (
              <div className="px-3 pb-2 flex items-center gap-x-4 gap-y-1 flex-wrap text-[10px] font-mono" data-testid="rv-backtest">
                <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">Verdict track record</span>
                {([
                  ["Attractive", rvBacktest.attractive, "text-emerald-300", "hit"],
                  ["Neutral", rvBacktest.neutral, "text-amber-300 dark:text-amber-300/90", "pos"],
                  ["Expensive", rvBacktest.expensive, "text-rose-300", "hit"],
                ] as const).map(([lbl, s, cls, hitWord]) => (
                  <span key={lbl} className={s ? "" : "opacity-40"} data-testid={`rv-backtest-${lbl.toLowerCase()}`}>
                    <span className={cls}>{lbl}</span>{" "}
                    {s ? <span className="text-foreground/90">med {fmtPP(s.median)} · {hitWord} {s.hitRate.toFixed(0)}% · n={s.n}</span> : <span className="text-muted-foreground">too few samples</span>}
                  </span>
                ))}
                <span className="text-muted-foreground dark:text-muted-foreground/85">fwd 1Y (252bd) rel return vs comparison · verdict recomputed walk-forward, sampled every 5bd</span>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-border border-t border-border">
              {/* Premium given growth */}
              <div className="px-3 py-2 bg-card/60" data-testid="rv-prem-given-growth">
                <div className="flex items-baseline justify-between gap-2 mb-1">
                  <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Premium given growth</span>
                  <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85">
                    when Δg ∈ [{fmtDg(rv.premGivenGrowth?.bandLo ?? NaN)}, {fmtDg(rv.premGivenGrowth?.bandHi ?? NaN)}]{rv.premGivenGrowth ? ` · n=${rv.premGivenGrowth.n}` : ""}
                  </span>
                </div>
                {rv.premGivenGrowth ? (
                  <>
                    <div className="flex items-baseline gap-3 mb-1.5 flex-wrap">
                      <span className="text-[11px] font-mono"><span className="text-muted-foreground">today </span><span className="text-amber-300">{fmtPct2(summaryStats.lastP)}</span></span>
                      <span className="text-[11px] font-mono"><span className="text-muted-foreground">implied </span><span className="text-cyan-300">{fmtPct2(rv.impliedPrem)}</span></span>
                      <span className={`text-[11px] font-mono ${rv.premGap < 0 ? "text-emerald-300" : rv.premGap > 0 ? "text-rose-300" : "text-muted-foreground"}`} data-testid="rv-prem-gap">
                        gap {fmtPP(rv.premGap)} {rv.premGap < 0 ? "→ cheap-for-growth" : rv.premGap > 0 ? "→ rich-for-growth" : ""}
                      </span>
                    </div>
                    <IQRBar p25={rv.premGivenGrowth.p25} p50={rv.premGivenGrowth.median} p75={rv.premGivenGrowth.p75} today={summaryStats.lastP} fmt={fmtPct2} />
                    <div className="flex justify-between text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mt-1">
                      <span>p25 {fmtPct2(rv.premGivenGrowth.p25)}</span>
                      <span>median {fmtPct2(rv.premGivenGrowth.median)}</span>
                      <span>p75 {fmtPct2(rv.premGivenGrowth.p75)}</span>
                    </div>
                    <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mt-0.5">
                      today is at <span className="text-amber-300">{rv.premGivenGrowth.todayPctile.toFixed(0)}th pctile</span> of conditional sample
                    </div>
                  </>
                ) : (
                  <span className="text-[11px] font-mono text-muted-foreground">insufficient sample</span>
                )}
              </div>
              {/* Growth given premium */}
              <div className="px-3 py-2 bg-card/60" data-testid="rv-growth-given-prem">
                <div className="flex items-baseline justify-between gap-2 mb-1">
                  <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Growth given premium</span>
                  <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85">
                    {/* The band exists only with a sample (it used to print "[NaN%, NaN%]" next to "insufficient sample"). */}
                    {rv.growthGivenPrem ? `when premium ∈ [${fmtPct2(rv.growthGivenPrem.bandLo)}, ${fmtPct2(rv.growthGivenPrem.bandHi)}] · n=${rv.growthGivenPrem.n}` : ""}
                  </span>
                </div>
                {rv.growthGivenPrem ? (
                  <>
                    <div className="flex items-baseline gap-3 mb-1.5 flex-wrap">
                      <span className="text-[11px] font-mono"><span className="text-muted-foreground">today </span><span className="text-amber-300">{fmtDg(summaryStats.lastG)}</span></span>
                      <span className="text-[11px] font-mono"><span className="text-muted-foreground">implied </span><span className="text-cyan-300">{fmtDg(rv.impliedGrowth)}</span></span>
                      <span className={`text-[11px] font-mono ${rv.growthGap > 0 ? "text-emerald-300" : rv.growthGap < 0 ? "text-rose-300" : "text-muted-foreground"}`} data-testid="rv-growth-gap">
                        gap {fmtDg(rv.growthGap)} {rv.growthGap > 0 ? "→ excess growth" : rv.growthGap < 0 ? "→ weak growth" : ""}
                      </span>
                    </div>
                    <IQRBar p25={rv.growthGivenPrem.p25} p50={rv.growthGivenPrem.median} p75={rv.growthGivenPrem.p75} today={summaryStats.lastG} fmt={fmtDg} />
                    <div className="flex justify-between text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mt-1">
                      <span>p25 {fmtDg(rv.growthGivenPrem.p25)}</span>
                      <span>median {fmtDg(rv.growthGivenPrem.median)}</span>
                      <span>p75 {fmtDg(rv.growthGivenPrem.p75)}</span>
                    </div>
                    <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mt-0.5">
                      today is at <span className="text-amber-300">{rv.growthGivenPrem.todayPctile.toFixed(0)}th pctile</span> of conditional sample
                    </div>
                  </>
                ) : (
                  <span className="text-[11px] font-mono text-muted-foreground">insufficient sample</span>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Similar Setups panel ── */}
      {visibleCharts.has("similar") && (
        <div className="border-b border-border bg-card/60 flex-shrink-0" data-testid="similar-setups-panel">
          <div className="px-3 py-2 border-b border-border flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono text-amber-300 uppercase tracking-wider">Similar Setups</span>
              {similarAnalysis && (
                <span className="text-[9px] font-mono text-muted-foreground">
                  today z=({similarAnalysis.todayZPrem.toFixed(2)}, {similarAnalysis.todayZGrowth.toFixed(2)}) · {similarAnalysis.matches.length}/{similarAnalysis.totalCandidates} bars matched
                  {similarAnalysis.droppedByGap > 0 && <span className="text-muted-foreground dark:text-muted-foreground/85"> · {similarAnalysis.droppedByGap} dropped by gap</span>}
                </span>
              )}
            </div>
            {similarAnalysis && similarAnalysis.matches.length > 0 && similarAnalysis.yearMax >= similarAnalysis.yearMin && (
              <div className="flex items-end gap-px h-5" data-testid="similar-year-spark" title="Matches by calendar year">
                {(() => {
                  const bars: React.ReactNode[] = [];
                  let maxCount = 1;
                  for (const v of similarAnalysis.yearCounts.values()) if (v > maxCount) maxCount = v;
                  for (let yr = similarAnalysis.yearMin; yr <= similarAnalysis.yearMax; yr++) {
                    const cnt = similarAnalysis.yearCounts.get(yr) || 0;
                    const barH = cnt === 0 ? 2 : Math.max(3, Math.round(cnt / maxCount * 18));
                    bars.push(<div key={yr} className={cnt > 0 ? "bg-amber-400/80" : "bg-muted-foreground/20"} style={{ width: 4, height: `${barH}px` }} title={`${yr}: ${cnt}`} />);
                  }
                  return bars;
                })()}
                <span className="text-[8px] font-mono text-muted-foreground dark:text-muted-foreground/85 ml-1 leading-none self-center">{similarAnalysis.yearMin}–{similarAnalysis.yearMax}</span>
              </div>
            )}
            {similarAnalysis?.cluster && (
              <span className="text-[9px] font-mono text-amber-800 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-0.5" title="More than half of the matches fall in a single ~4-month window. Forward stats reflect that one regime, not a broad base rate." data-testid="similar-cluster-warning">
                ⚠ {Math.round(similarAnalysis.cluster.share * 100)}% in {similarAnalysis.cluster.dominantMonth}
              </span>
            )}
            <div className="flex-1" />
            <div className="flex items-center gap-2">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">N</label>
              <select value={similarN} onChange={(e) => setSimilarN(Number(e.target.value))} className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground" data-testid="similar-n-select">
                {[10, 20, 30, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">exclude last</label>
              <select value={similarExclusion} onChange={(e) => setSimilarExclusion(Number(e.target.value))} className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground" data-testid="similar-exclude-select">
                {[{ v: 63, l: "3M" }, { v: 126, l: "6M" }, { v: 252, l: "1Y" }, { v: 504, l: "2Y" }].map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider" title="Minimum trading-day spacing between accepted matches — prevents N matches from collapsing into a single regime.">min gap</label>
              <select value={similarMinGap} onChange={(e) => setSimilarMinGap(Number(e.target.value))} className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground" data-testid="similar-mingap-select" title="Minimum trading-day spacing between accepted matches">
                {[{ v: 0, l: "none" }, { v: 5, l: "5d" }, { v: 21, l: "1M" }, { v: 30, l: "~6w" }, { v: 63, l: "3M" }, { v: 126, l: "6M" }, { v: 252, l: "1Y" }].map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
            </div>
          </div>
          {similarAnalysis ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-border">
              <SimilarStatsCard label="Forward 3M" stats={similarAnalysis.h3M} />
              <SimilarStatsCard label="Forward 6M" stats={similarAnalysis.h6M} />
              <SimilarStatsCard label="Forward 1Y" stats={similarAnalysis.h1Y} />
            </div>
          ) : (
            <div className="px-3 py-3 text-[10px] font-mono text-muted-foreground">
              Analog search needs ≥60 aligned bars and ≥252 paired closes — data may still be loading, or this pairing's history is too short.
            </div>
          )}
          {similarAnalysis && similarAnalysis.matches.length > 0 && (
            <details className="border-t border-border">
              <summary className="px-3 py-1.5 text-[10px] font-mono text-muted-foreground hover:text-foreground cursor-pointer select-none">
                Show top-{similarAnalysis.matches.length} matched dates
              </summary>
              <div data-scroll-table="" className="px-3 pb-2 overflow-auto max-h-[70vh]">
                <ColumnFilterBar cf={cfAnalog} shown={sortedAnalogMatches.length} total={similarAnalysis.matches.length} className="py-1" />
                <table className="w-full text-[10px] font-mono">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                    <tr className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">
                      {(["date", "zPrem", "zGrowth", "distance", "fwd3M", "fwd6M", "fwd1Y"] as const).map((k) => (
                        <th key={k} className={`${k === "date" ? "text-left" : "text-right"} font-normal ${k === "fwd1Y" ? "" : "pr-3"} py-1 align-bottom`}>
                          <ColHead label={ANALOG_HEAD[k].header} col={k} hint={ANALOG_HEAD[k].hint} hintId={`pd-analog-col-${k}`} sort={analogSort}
                            align={k === "date" ? "left" : "right"} filter={<ColumnFilterButton cf={cfAnalog} columnKey={k} rows={similarAnalysis.matches} />} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedAnalogMatches.length === 0 && (
                      <tr><td colSpan={7} className="py-1 text-muted-foreground" data-testid="pd-analog-matches-cf-empty">No rows match the column filters.</td></tr>
                    )}
                    {sortedAnalogMatches.map((m: any) => (
                      <tr key={m.date} className="border-t border-border/40" data-testid={`similar-row-${m.date}`}>
                        <td className="text-foreground pr-3 py-0.5">{m.date}</td>
                        <td className="text-right text-muted-foreground pr-3 py-0.5">{m.zPrem.toFixed(2)}</td>
                        <td className="text-right text-muted-foreground pr-3 py-0.5">{m.zGrowth.toFixed(2)}</td>
                        <td className="text-right text-muted-foreground pr-3 py-0.5">{m.distance.toFixed(2)}</td>
                        <td className={`text-right pr-3 py-0.5 ${Number.isFinite(m.fwd3M) ? m.fwd3M >= 0 ? "text-green-400" : "text-red-400" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{Number.isFinite(m.fwd3M) ? `${m.fwd3M >= 0 ? "+" : ""}${m.fwd3M.toFixed(1)}` : "—"}</td>
                        <td className={`text-right pr-3 py-0.5 ${Number.isFinite(m.fwd6M) ? m.fwd6M >= 0 ? "text-green-400" : "text-red-400" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{Number.isFinite(m.fwd6M) ? `${m.fwd6M >= 0 ? "+" : ""}${m.fwd6M.toFixed(1)}` : "—"}</td>
                        <td className={`text-right py-0.5 ${Number.isFinite(m.fwd1Y) ? m.fwd1Y >= 0 ? "text-green-400" : "text-red-400" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{Number.isFinite(m.fwd1Y) ? `${m.fwd1Y >= 0 ? "+" : ""}${m.fwd1Y.toFixed(1)}` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      {/* ── Main chart area (flex row so the indicators panel docks right) ── */}
      <div className="flex-1 flex min-h-[440px] overflow-hidden">
      <div className="flex-1 min-w-0 grid grid-cols-1 lg:grid-cols-5 gap-px bg-border overflow-hidden">
        {/* Left column: time-series charts */}
        <div className={`${maxActive ? "lg:col-span-5" : "lg:col-span-3"} flex flex-col gap-px bg-border min-h-0`}>
          {/* Premium chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("premium") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">Premium / Discount (%)</span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? premiumMap.get(crosshairTime) : undefined} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`} color="text-amber-300" testId="hover-premium" />
                <span className="text-foreground">{valMetric}</span>
                {detailBtn("premium")}{maxBtn("premium")}
              </div>
            </div>
            <div ref={premiumContainerRef} className="flex-1 min-h-0" data-testid="chart-premium" />
          </div>

          {/* Growth chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("growth") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">Growth Differential (pp)</span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? growthMap2.get(crosshairTime) : undefined} format={(v) => formatDeltaG(v, growthMetric)} color="text-sky-300" testId="hover-growth" />
                <span className="text-foreground">{growthMetric}</span>
                {detailBtn("growth")}{maxBtn("growth")}
              </div>
            </div>
            <div ref={growthContainerRef} className="flex-1 min-h-0" data-testid="chart-growth" />
          </div>

          {/* Ratio chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("ratio") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">Premium ÷ Growth Diff (ratio)</span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? ratioMap.get(crosshairTime) : undefined} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}×`} color="text-violet-300" testId="hover-ratio" />
                <span className="text-purple-300" title="Dropped when |Δg| < 0.5pp or |ratio| > 50">{ratioSeries.length} pts</span>
                {detailBtn("ratio")}{maxBtn("ratio")}
              </div>
            </div>
            <div ref={ratioContainerRef} className="flex-1 min-h-0" data-testid="chart-ratio" />
          </div>

          {/* Rolling Corr chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("rollCorr") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-3">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap flex items-center gap-2">
                <span>Rolling Corr</span>
                <span className="flex items-center gap-1 normal-case tracking-normal">
                  <span className="inline-block w-2 h-0.5 bg-teal-400" />
                  <span className="text-teal-300">Prem↔Δg</span>
                </span>
                <span className="flex items-center gap-1 normal-case tracking-normal">
                  <span className="inline-block w-2 h-0.5 bg-fuchsia-500" />
                  <span className="text-fuchsia-400">Prem÷Δg↔A/B</span>
                </span>
              </span>
              <div className="flex items-center gap-3 text-[10px] font-mono">
                <label className="flex items-center gap-1 text-muted-foreground">
                  <span className="uppercase tracking-wider">Win</span>
                  <select value={rollWindow} onChange={(e) => setRollWindow(Number(e.target.value))} className="bg-background border border-border rounded px-1.5 py-0.5 text-[10px] font-mono text-foreground" data-testid="select-roll-window">
                    <option value={30}>30 (1M)</option>
                    <option value={60}>60 (3M)</option>
                    <option value={120}>120 (6M)</option>
                    <option value={252}>252 (1Y)</option>
                  </select>
                </label>
                <label className="flex items-center gap-1 text-muted-foreground">
                  <span className="uppercase tracking-wider" title="lag>0: growth leads premium · lag<0: premium leads growth">Lag</span>
                  <input
                    type="number" min={-60} max={60} step={1} value={rollLag}
                    onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setRollLag(Math.max(-60, Math.min(60, Math.round(v)))); }}
                    className="bg-background border border-border rounded px-1.5 py-0.5 w-[52px] text-[10px] font-mono text-foreground"
                    data-testid="input-roll-lag"
                  />
                  <span className="text-foreground">d</span>
                </label>
                {bestLag ? (
                  <span className="text-teal-300" title="Best lag from full-sample cross-correlation (±60d)">Peak: {bestLag.lag >= 0 ? "+" : ""}{bestLag.lag}d · ρ={bestLag.rho.toFixed(2)}</span>
                ) : (
                  <span className="text-muted-foreground">Peak: —</span>
                )}
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? rollCorrMap.get(crosshairTime) : undefined} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`} color="text-teal-300" testId="hover-rollcorr" />
                {maxBtn("rollCorr")}
              </div>
            </div>
            <div ref={rollCorrContainerRef} className="flex-1 min-h-0" data-testid="chart-roll-corr" />
          </div>

          {/* Rel Return chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("relReturn") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                Rel Return (pp) <span className="text-muted-foreground dark:text-muted-foreground/85 normal-case tracking-normal">{anchorDate ? `vs anchor: ${anchorDate}${pinDate ? " (pin)" : " · set Pin Date to move"}` : "— no aligned close data"}</span>
              </span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? relReturnMap.get(crosshairTime) : undefined} format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}pp`} color="text-emerald-300" testId="hover-relreturn" />
                {loadingCloses ? (
                  <span className="text-muted-foreground dark:text-muted-foreground/85">loading…</span>
                ) : (
                  <span className="text-emerald-300">
                    {compareMode === "peer" ? "A vs peer median" : compareMode === "ticker" ? `A vs ${peerTicker || "—"}` : `${groupALabel} vs ${groupBLabel}`}
                  </span>
                )}
                {detailBtn("relReturn")}{maxBtn("relReturn")}
              </div>
            </div>
            <div className="flex-1 min-h-0 relative">
              <div ref={relReturnContainerRef} className="absolute inset-0" data-testid="chart-rel-return" />
              {!anchorDate && !loadingCloses && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <span className="text-[11px] font-mono text-muted-foreground dark:text-muted-foreground/80 border border-dashed border-border rounded px-3 py-1.5 bg-card/80">No aligned close data for this pairing — target and comparison need overlapping price history</span>
                </div>
              )}
            </div>
          </div>

          {/* Rel Ratio chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("relRatio") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                Rel Strength (×, log) <span className="text-muted-foreground dark:text-muted-foreground/85 normal-case tracking-normal">{anchorDate ? `vs anchor: ${anchorDate}${pinDate ? " (pin)" : " · set Pin Date to move"}` : "— no aligned close data"}</span>
              </span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? relRatioMap.get(crosshairTime) : undefined} format={(v) => `${v.toFixed(3)}×`} color="text-rose-300" testId="hover-relratio" />
                {loadingCloses ? (
                  <span className="text-muted-foreground dark:text-muted-foreground/85">loading…</span>
                ) : (
                  <span className="text-rose-300">
                    {compareMode === "peer" ? "A / peer median" : compareMode === "ticker" ? `A / ${peerTicker || "—"}` : `${groupALabel} / ${groupBLabel}`}
                  </span>
                )}
                {detailBtn("relRatio")}{maxBtn("relRatio")}
              </div>
            </div>
            <div className="flex-1 min-h-0 relative">
              <div ref={relRatioContainerRef} className="absolute inset-0" data-testid="chart-rel-ratio" />
              {!anchorDate && !loadingCloses && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <span className="text-[11px] font-mono text-muted-foreground dark:text-muted-foreground/80 border border-dashed border-border rounded px-3 py-1.5 bg-card/80">No aligned close data for this pairing — target and comparison need overlapping price history</span>
                </div>
              )}
            </div>
          </div>

          {/* Raw Ratio chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("rawRatio") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                A / B Ratio (×, log) <span className="text-muted-foreground dark:text-muted-foreground/85 normal-case tracking-normal">raw price ratio — no anchor</span>
              </span>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <HoverValue hoverTime={crosshairTime} value={crosshairTime != null ? rawRatioMap.get(crosshairTime) : undefined} format={(v) => `${v.toFixed(3)}×`} color="text-sky-300" testId="hover-rawratio" />
                {loadingCloses ? (
                  <span className="text-muted-foreground dark:text-muted-foreground/85">loading…</span>
                ) : (
                  <span className="text-sky-300">
                    {compareMode === "peer" ? "A / peer median" : compareMode === "ticker" ? `A / ${peerTicker || "—"}` : `${groupALabel} / ${groupBLabel}`}
                  </span>
                )}
                {detailBtn("rawRatio")}{maxBtn("rawRatio")}
              </div>
            </div>
            <div ref={rawRatioContainerRef} className="flex-1 min-h-0" data-testid="chart-raw-ratio" />
          </div>

          {/* RV Verdict history chart */}
          <div className="flex flex-col bg-card flex-1 min-h-0" style={{ display: chartShown("rvVerdictTs") ? undefined : "none" }}>
            <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                RV Verdict (history){" "}
                <span className="text-muted-foreground dark:text-muted-foreground/85 normal-case tracking-normal">
                  green = attractive · red = expensive · gray = neutral
                </span>
              </span>
              <div className="flex items-center gap-3 text-[10px] font-mono">
                {(() => {
                  const rvVerdictData = rvVerdictSeries;
                  const lastEntry = rvVerdictData.length ? rvVerdictData[rvVerdictData.length - 1] : null;
                  if (!lastEntry) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
                  const labelClass =
                    lastEntry.label === "Attractive" ? "text-emerald-400" :
                    lastEntry.label === "Expensive" ? "text-rose-400" :
                    "text-muted-foreground";
                  return (
                    <span className={labelClass} data-testid="hover-rvverdict">
                      {lastEntry.label} ({lastEntry.score >= 0 ? "+" : ""}{lastEntry.score})
                    </span>
                  );
                })()}
                {maxBtn("rvVerdictTs")}
              </div>
            </div>
            <div ref={rvVerdictContainerRef} className="flex-1 min-h-0" data-testid="chart-rv-verdict" />
          </div>
        </div>

        {/* Right col: scatter plot */}
        <div className="flex flex-col bg-card min-h-0 lg:col-span-2" style={{ display: maxActive ? "none" : undefined }}>
          <div className="px-3 py-1.5 border-b border-border flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
              Growth × Premium (history)
            </span>
            <div className="flex items-center gap-3 text-[10px] font-mono">
              <div className="flex border border-border rounded overflow-hidden">
                <button
                  onClick={() => setScatterView("heatmap")}
                  className={`px-2 py-0.5 transition-colors ${scatterView === "heatmap" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  data-testid="btn-scatter-heatmap"
                  title="Density heatmap — best for dense, multi-year history"
                >
                  Heatmap
                </button>
                <button
                  onClick={() => setScatterView("points")}
                  className={`px-2 py-0.5 transition-colors border-l border-border ${scatterView === "points" ? "bg-amber-500/15 text-amber-300" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  data-testid="btn-scatter-points"
                  title="Point cloud — each dot is one trading day, with age fade"
                >
                  Points
                </button>
              </div>
              {pinDate && <span className="text-green-400">pin</span>}
              {periodFilter && <span className="text-sky-400">filter</span>}
              <span className="text-amber-400">today</span>
            </div>
          </div>

          {/* Scatter controls: pin date + highlight range */}
          <div className="px-3 py-2 border-b border-border flex items-end gap-3 flex-wrap">
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <MapPin className="w-2.5 h-2.5" /> Pin date
              </label>
              <div className="flex items-center gap-1">
                <DateInput
                  value={pinDate}
                  onChange={setPinDate}
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[150px] text-foreground"
                  data-testid="input-pin-date"
                />
                {pinDate && (
                  <button
                    onClick={() => setPinDate("")}
                    className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-accent"
                    title="Clear pin"
                    data-testid="btn-clear-pin"
                  >
                    <XIcon className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Calendar className="w-2.5 h-2.5" /> Highlight range
              </label>
              <div className="flex items-center gap-1">
                <DateInput
                  value={(() => {
                    const m = periodFilter.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
                    return m ? m[1] : "";
                  })()}
                  onChange={(v) => {
                    const start = v;
                    const m = periodFilter.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
                    const end = m ? m[2] : "";
                    setPeriodFilter(start && end ? `${start}..${end}` : start ? `${start}..${start}` : "");
                  }}
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[140px] text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground/80 [color-scheme:dark]"
                  data-testid="input-period-start"
                />
                <span className="text-[10px] font-mono text-muted-foreground">to</span>
                <DateInput
                  value={(() => {
                    const m = periodFilter.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
                    return m ? m[2] : "";
                  })()}
                  onChange={(v) => {
                    const end = v;
                    const m = periodFilter.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
                    const start = m ? m[1] : "";
                    setPeriodFilter(start && end ? `${start}..${end}` : end ? `${end}..${end}` : "");
                  }}
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[140px] text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground/80 [color-scheme:dark]"
                  data-testid="input-period-end"
                />
                {periodFilter && (
                  <button
                    onClick={() => setPeriodFilter("")}
                    className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-accent"
                    title="Clear filter"
                    data-testid="btn-clear-period"
                  >
                    <XIcon className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            {periodFilter && (
              <span className="text-[10px] font-mono text-sky-400 ml-auto">
                {(() => {
                  const filterFn = parsePeriodFilter(periodFilter);
                  if (!filterFn) return "invalid format";
                  const growthMap = new Map<string, number>();
                  for (const pt of growthSeries ?? []) growthMap.set(pt.time as string, pt.value);
                  let count = 0;
                  for (const pt of premiumSeries ?? []) {
                    if (growthMap.has(pt.time as string) && filterFn(pt.time as string)) count++;
                  }
                  return `${count} dots highlighted`;
                })()}
              </span>
            )}
          </div>

          <div className="flex-1 min-h-0 relative">
            <canvas ref={scatterCanvasRef} className="w-full h-full block" data-testid="canvas-scatter" />
          </div>

          <div className="px-3 py-1.5 border-t border-border text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 leading-snug">
            {scatterView === "heatmap" ? (
              <>
                Each cell shows how many trading days landed in that (Δgrowth, premium) bucket — brighter = more frequent. Top-right = expensive AND faster-growing than{" "}
                {compareMode === "peer" ? "peers" : compareMode === "ticker" ? peerTicker || "comparison" : compareMode === "basket" ? basketLabel : groupBLabel}
                ; bottom-left = cheap AND slower-growing. Switch to Points to see individual days.
              </>
            ) : (
              <>
                Each dot is one trading day. Older points fade purple→amber. Top-right = expensive AND faster-growing than{" "}
                {compareMode === "peer" ? "peers" : compareMode === "ticker" ? peerTicker || "comparison" : compareMode === "basket" ? basketLabel : groupBLabel}
                ; bottom-left = cheap AND slower-growing. Pin a date or pick a start/end date range to inspect specific windows.
              </>
            )}
          </div>
        </div>
      </div>

      {/* Canonical indicators panel — inline grid charts. Pane ticker = the
          real target symbol so Find-Best-MA / best-lag work. */}
      {showIndicators && (() => {
        const panelPanes = CHART_IDS
          .filter((id) => !["rvVerdictTs", "similar"].includes(id) && visibleCharts.has(id))
          .map((id) => ({ id, label: CHART_LABELS[id] ?? id, ticker: target || undefined }));
        const activeId = panelPanes.some((p) => p.id === indicatorPaneId) ? indicatorPaneId : (panelPanes[0]?.id ?? null);
        return (
          <IndicatorsPanel
            panes={panelPanes}
            indicatorsMap={inlineIndicators}
            activePaneId={activeId}
            onSelectPane={setIndicatorPaneId}
            onChangeIndicators={(id, ind) => setInlineIndicators((prev) => ({ ...prev, [id]: ind }))}
            onApplyToAllPanes={(ind) =>
              setInlineIndicators((prev) => {
                const next = { ...prev };
                for (const p of panelPanes) next[p.id] = cloneIndicators(ind);
                return next;
              })
            }
            onCopyIndicatorToPane={(defId, srcId, target2) =>
              setInlineIndicators((prev) => {
                const src = getInstances(prev[srcId] || {}, defId);
                if (!src.length) return prev;
                const ids = target2 === "all" ? panelPanes.filter((p) => p.id !== srcId).map((p) => p.id) : [target2];
                const next = { ...prev };
                for (const id of ids) next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
                return next;
              })
            }
            onClose={() => setShowIndicators(false)}
            supportsPatterns={false}
          />
        );
      })()}
      </div>

      {/* Basket editor modal */}
      {showBasketEditor && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-24"
          onClick={(e) => { if (e.target === e.currentTarget) setShowBasketEditor(false); }}
          style={{ background: "rgba(0,0,0,0.55)" }}
        >
          <BasketEditorPanel
            tickers={tickers}
            onClose={() => setShowBasketEditor(false)}
            initialBasketId={basketId || undefined}
          />
        </div>
      )}

      {/* In-page series detail — shared PairDetailCharts stack (full indicator
          suite) for any of the derived-series charts. The inline dashboard
          keeps its bespoke charts (verdict histogram, dual-corr, earnings
          markers); this is the "open with indicators" lens on one series. */}
      {pdDetail && pdDetailData && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col" data-testid="pd-series-detail">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0 flex-wrap">
            <button
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
              onClick={() => setPdDetail(null)}
              data-testid="pd-series-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </button>
            <div className="text-sm font-bold font-mono">{target || "—"}</div>
            <span className="text-xs text-muted-foreground">{pdDetailData.title}</span>
            <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
              {pdDetailData.series.length > 0 && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Now </span>
                  <span className="font-bold">{pdDetailData.fmt(pdDetailData.series[pdDetailData.series.length - 1].value)}</span>
                </span>
              )}
              {pdDetailData.lastZ != null && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">z (1Y) </span>
                  <span className={`font-bold ${pdDetailData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                    {pdDetailData.lastZ.toFixed(2)}
                  </span>
                </span>
              )}
            </div>
          </div>
          {pdDetailData.series.length >= 30 ? (
            <PairDetailCharts
              ratioSeries={pdDetailData.series}
              zScoreSeries={pdDetailData.z}
              ratioTitle={`${pdDetailData.title} (${pdDetailData.series.length} pts)`}
              zScoreTitle="Z-Score (rolling 1Y window)"
              ratioRefLines={pdDetailData.refLines}
              indicatorsMap={pdDetailIndicators}
              onChangeIndicatorsMap={setPdDetailIndicators}
            />
          ) : (
            <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
              Insufficient history for this series.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface HoverValueProps {
  hoverTime: string | null;
  value: number | undefined;
  format: (v: number) => string;
  color: string;
  testId: string;
}

function HoverValue({ hoverTime, value, format, color, testId }: HoverValueProps) {
  if (!hoverTime) return null;
  const display = value != null && Number.isFinite(value) ? format(value) : "—";
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-mono" data-testid={testId}>
      <span className="text-muted-foreground">{hoverTime}</span>
      <span className={`${color} tabular-nums font-semibold`}>{display}</span>
    </span>
  );
}

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  sub?: string;
  tone?: "rich" | "cheap" | "neutral";
}

function StatCard({ label, value, sub, tone }: StatCardProps) {
  const valueClass = tone === "rich" ? "text-red-400" : tone === "cheap" ? "text-green-400" : "text-foreground";
  const ToneIcon = tone === "rich" ? TrendingUp : tone === "cheap" ? TrendingDown : null;
  const empty = value === "—";
  return (
    <div className={`bg-card px-3 py-2 flex flex-col gap-0.5 ${empty ? "opacity-45" : ""}`}>
      <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{label}</span>
      <span className={`text-base font-mono font-semibold flex items-center gap-1 ${valueClass}`}>
        {ToneIcon && <ToneIcon className="w-3.5 h-3.5" />}
        {value}
      </span>
      <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 truncate">{sub}</span>
    </div>
  );
}

interface SimilarStats {
  n: number;
  median: number;
  mean: number;
  hitRate: number;
  p25: number;
  p75: number;
}

interface SimilarStatsCardProps {
  label: string;
  stats: SimilarStats | null | undefined;
}

function SimilarStatsCard({ label, stats }: SimilarStatsCardProps) {
  if (!stats) {
    return (
      <div className="bg-card px-3 py-2.5 flex flex-col gap-1">
        <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{label}</span>
        <span className="text-base font-mono text-muted-foreground dark:text-muted-foreground/85">—</span>
        <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85">no data</span>
      </div>
    );
  }
  const fmt = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}pp`;
  const valueClass = stats.median > 0 ? "text-green-400" : stats.median < 0 ? "text-red-400" : "text-foreground";
  return (
    <div className="bg-card px-3 py-2.5 flex flex-col gap-0.5">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{label}</span>
        <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85">n={stats.n}</span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className={`text-base font-mono font-semibold ${valueClass}`}>{fmt(stats.median)}</span>
        <span className="text-[10px] font-mono text-muted-foreground">median</span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 flex flex-wrap gap-x-3">
        <span>mean {fmt(stats.mean)}</span>
        <span>hit {stats.hitRate.toFixed(0)}%</span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 flex flex-wrap gap-x-3">
        <span>p25 {fmt(stats.p25)}</span>
        <span>p75 {fmt(stats.p75)}</span>
      </div>
    </div>
  );
}

/** Second tab of the Workbench's backtest modal: the P/D lens's RV verdict and
 *  its walk-forward track record (reported up by PremiumDiscountLens). */
export function PdTrackRecordPanel({ track, onOpenLens }: { track: PdTrackRecord | null; onOpenLens: () => void }) {
  if (!track) {
    return (
      <div className="text-xs text-muted-foreground py-6 text-center" data-testid="pd-bt-empty">
        No Premium ÷ Discount verdict yet —{" "}
        <button className="underline hover:text-foreground" onClick={onOpenLens} data-testid="pd-bt-open-lens">open the lens</button>
        {" "}to compute it for this subject.
      </div>
    );
  }
  const fmtPP = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}pp`;
  const bt = track.backtest;
  const rows = [
    ["Attractive", bt?.attractive ?? null, "text-emerald-300", "hit (fwd > 0)"],
    ["Neutral", bt?.neutral ?? null, "text-amber-300 dark:text-amber-300/90", "positive"],
    ["Expensive", bt?.expensive ?? null, "text-rose-300", "hit (fwd < 0)"],
  ] as const;
  return (
    <div className="space-y-2 text-[11px] font-mono" data-testid="pd-bt-panel">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-amber-300 uppercase tracking-wider">RV Verdict</span>
        <span className="font-bold" data-testid="pd-bt-label">{track.label}</span>
        <span className="text-muted-foreground">{track.rationale}</span>
      </div>
      <div className="text-[10px] text-muted-foreground" data-testid="pd-bt-subject">
        {track.subject} · {track.comparison} · {track.valMetric} vs {track.growthMetric} · band {track.band}σ
      </div>
      {bt ? (
        <table className="w-full text-[10px]" data-testid="pd-bt-table">
          <thead>
            <tr className="text-muted-foreground border-b border-border">
              <th className="text-left px-2 py-1 align-bottom">Verdict</th>
              <th className="text-right px-1 py-1 align-bottom"><ColHead label="# samples" col="n" align="right"
                hint={{ does: "Verdict dates (every 5 trading days, recomputed from prior data only) with a full 1Y forward window." }} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead label="Median fwd 1Y vs comp (pp)" col="median" align="right"
                hint={{ does: "Median of the subject's 252-trading-day return minus the comparison's, after each verdict date." }} /></th>
              <th className="text-right px-2 py-1 align-bottom"><ColHead label="% called right" col="hit" align="right"
                hint={{ does: "Attractive: share with a forward relative return above 0. Expensive: share below 0. Neutral: share above 0.", read: "Verdicts lean long with drift, so compare Attractive with the Neutral row, not with 50%." }} /></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([lbl, s, cls, hitWord]) => (
              <tr key={lbl} className={`border-b border-border/30 ${s ? "" : "opacity-40"}`} data-testid={`pd-bt-${lbl.toLowerCase()}`}>
                <td className={`px-2 py-1 font-semibold ${cls}`}>{lbl}</td>
                <td className="px-1 py-1 text-right text-muted-foreground">{s ? s.n : "—"}</td>
                <td className="px-2 py-1 text-right">{s ? <span className={s.median >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtPP(s.median)}</span> : <span className="text-muted-foreground">too few samples</span>}</td>
                <td className="px-2 py-1 text-right text-muted-foreground">{s ? `${s.hitRate.toFixed(0)}% ${hitWord}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="text-muted-foreground">Insufficient history for a track record (needs ~120 paired premium/growth points and 300 aligned closes).</div>
      )}
      <p className="text-[9px] text-muted-foreground">
        Forward 1Y (252bd) relative return vs the comparison. The verdict is recomputed walk-forward from prior-only data,
        sampled every 5bd — the same numbers as the lens's "Verdict track record" strip. Verdicts are LONG-biased by drift;
        read the hit rate against the Neutral row.
      </p>
    </div>
  );
}
