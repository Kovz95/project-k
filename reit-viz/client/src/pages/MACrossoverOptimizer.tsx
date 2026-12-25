// Reconstructed from recovered-bundle/MACrossoverOptimizer-BDlYyAhI.js

import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { getClassTaxonomy, visibleClassKey } from "@/lib/classTaxonomy";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { rankMaPairs, type MaPairRanking, type MaPairRankRow } from "@/lib/maPairRanking";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useRunResultsState, slimOptimizerRows, slimGridRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertRange, alertPresetKey, stashAlertApply, useAlertApply } from "@/lib/alerts";
import { MACROSS_EVAL_HANDOFF, MASLOPE_DEEP_HANDOFF, slopeFreqOf, type MaCrossEvalHandoff, type MaSlopeDeepHandoff } from "@/lib/maHandoff";
import { useLocation } from "wouter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import DateInput from "@/components/DateInput";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import {
  buildBacktestResult,
  EvaluatorPanelResult,
  EvaluatorPanelLoader,
} from "@/components/EvaluatorPanel";
import { BasketPicker } from "@/components/BasketPicker";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { inputMetricOf, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { Button } from "@/components/ui/button";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";
import "@/lib/hints/maCrossover";
import { MA_LEG_TEXT, MA_GRID_SEARCH_HINT, MA_FIRING_FILTER_HINT } from "@/lib/hints/maCrossover";
import { COL_CURRENT_SIGNAL, COL_BEST_CONFIG, COL_BEST_SIGNAL } from "@/lib/hints/optimizerCommon";
import { hintText } from "@/lib/hints/types";
import { Download } from "@/lib/icons";
import { LineChart as LineChartIcon, Filter, ArrowRightLeft } from "lucide-react";
import { sendConfigToCharts, toChartMaType, type HandoffIndicator, type HandoffFreq, type HandoffSeries } from "@/lib/chartIndicatorHandoff";
import { MA_TYPES as CHART_MA_TYPES } from "@/lib/maEngine";
import {
  getTickers,
  getDates,
  getTickerRaw,
  getGroupMedianByIndex,
  refreshTickerData,
  CLASSIFICATION_DIMENSION_KEYS,
} from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import {
  fetchInputSeries,
  filterByDateRange,
  defaultInputSelection,
  type InputSelection,
} from "@/lib/optimizerInputSeries";
import {
  DATE_PRESETS,
  createDateRangeFromPreset,
  TARGET_THRESHOLDS,
  RETURN_BAND_PRESETS,
  RANK_BY_OPTIONS,
  FORWARD_HORIZONS,
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
  getScoreWeights,
  pickBestByRankMode,
  rankValueByMode,
  isBasketTicker,
  scoreColor,
  scoreTextColor,
  hitRateColor,
  profitFactorColor,
  pct,
  pctSigned,
  type SignalSummary,
  type CompositeScore,
  type ForwardReturnProfile,
  type ReturnBand,
} from "@/lib/forwardReturns";
import { weeklyDownsample, mapWeeklyIndexToDaily } from "@/lib/weeklyDownsample";
import { sliceDateRange } from "@/lib/datePresets";
import { MA_CROSS_DEFAULTS, maCrossTimeframe } from "@/lib/maCrossDefaults";

import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import "@/lib/globalUniverse";
import "@/components/ClassificationFiltersWithSource";
import "@/lib/harsi";
import "@/lib/tva";
// Sweep kernel + MA math/signal metadata now live in lib/maSweep.ts, shared
// with workers/maSweep.worker.ts.
import {
  FAMILY_SIGNALS,
  SLOPE_SIGNAL_META,
  rocSeries,
  diffSeries,
  findZeroCrossings,
  detectSlopeCurvatureSignals,
  rocTransform,
  rsiTransform,
  momentumTransform,
  applyIndicator,
  indicatorLabel,
  indicatorShortLabel,
  indicatorBurn,
  MA_TYPES,
  FAMILY_LABELS,
  FAMILY_DESCRIPTIONS,
  legSlowMaType,
  CROSSOVER_DEFS,
  PRICE_CROSS_DEFS,
  COMBO_DEFS,
  FAST_PERIODS,
  SLOW_PERIODS,
  PRICE_CROSS_PERIODS,
  computeSMA,
  computeEMA,
  computeHMA,
  computeWMA,
  computeKAMA,
  computeFRAMA,
  computeT3,
  computeALMA,
  computeLSMA,
  computeSLSMA,
  computeMA,
  legLabel,
  maBurnFactor,
  legBurnIn,
  runMaSweep,
  runMaGridSweep,
  type MaGridSweepPayload,
  type IndicatorSpec,
  type ComboLeg,
  type MaOpts,
  type MaSweepPayload,
  type MaSweepResult,
} from "@/lib/maSweep";
import { tripleStateAt } from "@/lib/maSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { runMaCrossItem, maSignalDirection, isFreshSignal, hasFreshInfo, dateRangeBounds, isoWeekKey, weeklyHighLow, weeklyClose, fetchTickerPriceData } from "@/lib/maCrossEngine";


const BULL_CATEGORIES = ["golden_cross", "price_above", "combo_bull", "slope_up", "accel_up", "px3_bull", "stack_bull"];
const BEAR_CATEGORIES = ["death_cross", "price_below", "combo_bear", "slope_down", "accel_down", "px3_bear", "stack_bear"];

// ── Research → Charts / Screen (docs §8.2/§8.3, Phase 2b) ──

const miniBtnCls = "inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] font-mono hover:bg-muted/50 disabled:opacity-40 disabled:cursor-not-allowed";
const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";
const NOT_PLOTTABLE_TITLE = "Only single symbols can carry indicators to Charts (not pairs or combined baskets)";

const handoffFreqOf = (f: string): HandoffFreq =>
  f === "weekly" || f === "weekly_on_daily" ? "weekly" : f === "monthly" || f === "monthly_on_daily" ? "monthly" : "chart";

const plottableTicker = (t: string | undefined | null): t is string => !!t && !t.includes("/") && !isBasketTicker(t);
/** Plot opens the Charts research view — a ticker's price or a pair's A/B ratio; combined baskets have no chartable series. */
const plotOkTicker = (t: string | undefined | null): t is string => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);

/** Page settings a sweep config does not carry itself (they were fixed for the whole run). */
interface MaCrossHandoffCtx {
  signalFamily: string;
  slopeLookback: number;
  indicatorSource: string;
  indicatorSourcePeriod: number;
  frequency: string;
}

/**
 * What Charts can draw of a sweep config: the MA line(s) on the price pane;
 * slope families add the registry MA-Slope pane; Indicator × MA draws the
 * indicator pane (RSI/ROC built-ins) — the MA there rides on the indicator,
 * which Charts has no renderer for, so nothing is put on price.
 */
function maCrossHandoff(config: any, ctx: MaCrossHandoffCtx): { indicators: HandoffIndicator[]; label: string; series?: HandoffSeries; extraSeries?: HandoffSeries[] } {
  const freq = handoffFreqOf(ctx.frequency);
  const indicators: HandoffIndicator[] = [];
  const pushMa = (type: string | undefined, period: number | undefined) => {
    const k = toChartMaType(type);
    if (k && typeof period === "number" && period > 0 && !indicators.some((d) => d.kind === "ma" && d.maType === k && d.period === period))
      indicators.push({ kind: "ma", maType: k, period, freq });
  };
  const st = config?.signalType;
  let label = "";
  if (st === "crossover") {
    const slowType = config.slowMaType ?? config.maType;
    pushMa(config.maType, config.fastPeriod);
    pushMa(slowType, config.slowPeriod);
    label = `${config.maType} ${config.fastPeriod} × ${slowType} ${config.slowPeriod} crossover`;
  } else if (st === "price_cross") {
    pushMa(config.maType, config.fastPeriod);
    label = `Price × ${config.maType} ${config.fastPeriod}`;
  } else if (st === "triple_price" || st === "ma_stack") {
    pushMa(config.maType, config.fastPeriod);
    pushMa(config.maType, config.midPeriod);
    pushMa(config.maType, config.slowPeriod);
    label = st === "triple_price"
      ? `Price vs ${config.maType} ${config.fastPeriod}/${config.midPeriod}/${config.slowPeriod}`
      : `${config.maType} ${config.fastPeriod}>${config.midPeriod}>${config.slowPeriod} stack${config.withPrice ? " + price" : ""}`;
  } else if (st === "combo") {
    for (const leg of [config.legA, config.legB] as (ComboLeg | undefined)[]) {
      if (!leg) continue;
      pushMa(leg.maType, leg.fastPeriod);
      if (leg.kind === "ma_cross") pushMa(legSlowMaType(leg), leg.slowPeriod);
    }
    label = config.legA && config.legB ? `${legLabel(config.legA)} ∧ ${legLabel(config.legB)}` : "Combo";
  } else if (st === "slope_curvature") {
    pushMa(config.maType, config.fastPeriod);
    if (typeof config.fastPeriod === "number" && config.fastPeriod > 0)
      indicators.push({
        kind: "registry",
        id: "maslope",
        params: { period: config.fastPeriod, maType: Math.max(0, CHART_MA_TYPES.indexOf(config.maType)), lookback: ctx.slopeLookback },
        freq,
      });
    label = `${config.maType}(${config.fastPeriod}) ${FAMILY_LABELS[ctx.signalFamily] ?? ctx.signalFamily}`;
  } else if (st === "indicator_cross") {
    label = `${indicatorLabel({ kind: ctx.indicatorSource, period: ctx.indicatorSourcePeriod })} × ${config.maType}${config.fastPeriod} ${FAMILY_LABELS[ctx.signalFamily] ?? ""}`.trim();
    const src = ctx.indicatorSource;
    if (src === "rsi" || src === "roc" || src === "momentum") {
      // The research view plots the indicator itself as the pane series, so the
      // MA line computes ON the indicator — exactly the swept "indicator × MA".
      pushMa(config.maType, config.fastPeriod);
      return { indicators, label, series: { kind: "derived", of: src, period: ctx.indicatorSourcePeriod }, extraSeries: [{ kind: "price" }] };
    }
    pushMa(config.maType, config.fastPeriod); // "price" source = price × MA
  }
  return { indicators, label };
}

type FiringFilter = "all" | "fresh" | "state";

function findSideCategory(cfg: any, side: "long" | "short"): any | null {
  const cats = side === "long" ? BULL_CATEGORIES : BEAR_CATEGORIES;
  return cfg.categories.find((c: any) => cats.includes(c.category)) ?? null;
}


// ── Grid-search constants (Find Best Combo) ──

const GRID_PX_PERIODS = [20, 50, 100, 200];
const GRID_FAST_SLOW_PAIRS: [number, number][] = [
  [10, 50],
  [10, 100],
  [10, 200],
  [20, 50],
  [20, 100],
  [20, 200],
  [50, 100],
  [50, 200],
  [100, 200],
];
const GRID_TOTAL_COMBOS =
  MA_TYPES.length * GRID_PX_PERIODS.length * MA_TYPES.length * MA_TYPES.length * GRID_FAST_SLOW_PAIRS.length;

// ── Grid sort helpers ──

function gridSortValue(combo: any, side: "long" | "short", col: string): string | number {
  const summary = side === "long" ? combo.bullSummary : combo.bearSummary;
  const signals = side === "long" ? combo.bullSignals : combo.bearSignals;
  const score = side === "long" ? combo.bullScore : combo.bearScore;
  switch (col) {
    case "side":
      return side === "long" ? "Long" : "Short";
    case "legA":
      return combo.legAlabel;
    case "legB":
      return combo.legBlabel;
    case "signals":
      return signals;
    case "score":
      return score;
    case "hit-1M":
      return summary?.hitRate?.["1M"] ?? -Infinity;
    case "hit-3M":
      return summary?.hitRate?.["3M"] ?? -Infinity;
    case "hit-6M":
      return summary?.hitRate?.["6M"] ?? -Infinity;
    case "avg-3M":
      return summary?.avgReturn?.["3M"] ?? -Infinity;
    case "pf-3M":
      return summary?.profitFactor?.["3M"] ?? -Infinity;
    default:
      return -Infinity;
  }
}

function sortGridCombos(combos: any[], side: "long" | "short", sort: { col: string; dir: string }): any[] {
  const arr = [...combos];
  arr.sort((a, b) => {
    const av = gridSortValue(a, side, sort.col);
    const bv = gridSortValue(b, side, sort.col);
    let cmp = 0;
    if (typeof av === "string" || typeof bv === "string") cmp = String(av).localeCompare(String(bv));
    else cmp = av - bv;
    return sort.dir === "asc" ? cmp : -cmp;
  });
  return arr;
}

// ── Column filters (displayed units: hit / avg / value columns in %) ──

const fin100 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v * 100 : null);
const finNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const MA_HORIZONS_SHOWN = FORWARD_HORIZONS.filter((_, i) => i >= 2);

function makeGridColumns(side: "long" | "short"): FilterColumn<any>[] {
  const sum = (c: any) => (side === "long" ? c.bullSummary : c.bearSummary);
  return [
    { key: "side", type: "cat", label: optFilterLabel("side"), get: () => (side === "long" ? "Long" : "Short") },
    { key: "legA", type: "text", label: "Leg A (Px vs MA)", get: (c) => c.legAlabel },
    { key: "legB", type: "text", label: "Leg B (MA vs MA)", get: (c) => c.legBlabel },
    { key: "signals", type: "num", label: optFilterLabel("signals"), get: (c) => (side === "long" ? c.bullSignals : c.bearSignals) },
    ...["1M", "3M", "6M"].map((hz): FilterColumn<any> => ({ key: `hit-${hz}`, type: "num", label: optFilterLabel("hit", { h: hz }), get: (c) => fin100(sum(c)?.hitRate?.[hz]) })),
    { key: "avg-3M", type: "num", label: optFilterLabel("avg", { h: "3M" }), get: (c) => fin100(sum(c)?.avgReturn?.["3M"]) },
    { key: "pf-3M", type: "num", label: optFilterLabel("pf", { h: "3M" }), get: (c) => finNum(sum(c)?.profitFactor?.["3M"]) },
    { key: "score", type: "num", label: optFilterLabel("score"), get: (c) => finNum(side === "long" ? c.bullScore : c.bearScore) },
  ];
}
const MA_GRID_LONG_COLUMNS = makeGridColumns("long");
const MA_GRID_SHORT_COLUMNS = makeGridColumns("short");

/** One rendered line of the results table: a ticker's best Long or best Short config. */
interface MaSubRow { tr: any; side: "long" | "short"; data: any | null }

function maCurrentSignalOf(tr: any, label?: string): string {
  if (!label) return "None";
  const byCfg = tr.currentSignalByConfig;
  return byCfg && byCfg[label] ? byCfg[label] : tr.currentSignal;
}
function maCurrentDetailOf(tr: any, label?: string, money = true): string | null {
  if (!label) return null;
  const d = tr.currentDetailByConfig?.[label];
  if (!d) return null;
  const cur = money ? "$" : ""; // a metric signal (M5) is not a price
  const fmt = (x: any) => (x === undefined || !Number.isFinite(x) ? "–" : x >= 1e3 ? `${cur}${x.toFixed(0)}` : x >= 10 ? `${cur}${x.toFixed(2)}` : `${cur}${x.toFixed(3)}`);
  const fq = d.freq === "weekly" ? "weekly" : d.freq === "monthly" ? "monthly" : d.freq === "weekly_on_daily" ? "weekly→daily" : d.freq === "monthly_on_daily" ? "monthly→daily" : "daily";
  return d.ma !== undefined && d.maType && d.fastPeriod !== undefined
    ? `${fmt(d.price)} vs ${d.maType}${d.fastPeriod} ${fmt(d.ma)} · ${fq}`
    : d.fastMA !== undefined && d.slowMA !== undefined && d.fastType && d.slowType
    ? `${d.fastType}${d.fastPeriod} ${fmt(d.fastMA)} vs ${d.slowType}${d.slowPeriod} ${fmt(d.slowMA)} · ${fq}`
    : d.price !== undefined
    ? `${fmt(d.price)} · ${fq}`
    : null;
}

// ── Weekly aggregation (legacy "weekly" frequency path) ──

// ── Price data fetch ──

const FREQUENCY_LABELS: Record<string, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  weekly_on_daily: "Weekly→Daily",
  monthly_on_daily: "Monthly→Daily",
};

const FREQUENCY_TITLES: Record<string, string> = {
  daily: "Compute MAs and detect signals on daily bars.",
  weekly: "Down-sample to weekly bars, then compute MAs and signals on the weekly series.",
  monthly: "Down-sample to calendar-month bars, then compute MAs and signals on the monthly series.",
  weekly_on_daily: "Compute MAs on weekly bars, then project them back onto daily bars for daily-resolution signals.",
  monthly_on_daily: "Compute MAs on calendar-month bars, then project them back onto daily bars for daily-resolution signals.",
};

// ── Component ──

export default function MACrossoverOptimizer() {
  const [allTickers, setAllTickers] = useState<any[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [inputSelection, setInputSelection] = usePersistedState<InputSelection>(
    "macross-input-selection",
    defaultInputSelection
  );
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [returnMode, setReturnMode] = useState<"threshold" | "band">(MA_CROSS_DEFAULTS.returnMode);
  const [targetReturn, setTargetReturn] = useState(MA_CROSS_DEFAULTS.targetReturn);
  const [bandMin, setBandMin] = useState(MA_CROSS_DEFAULTS.bandMin);
  const [bandMax, setBandMax] = useState(MA_CROSS_DEFAULTS.bandMax);
  const [minHold, setMinHold] = useState(MA_CROSS_DEFAULTS.minHold);
  const [returnBasis, setReturnBasis] = useState<"absolute" | "relative">(MA_CROSS_DEFAULTS.returnBasis);
  const [peerLevel, setPeerLevel] = useState(MA_CROSS_DEFAULTS.peerLevel);
  const [signalType, setSignalType] = useState(MA_CROSS_DEFAULTS.signalType);
  const [signalFamily, setSignalFamily] = useState(MA_CROSS_DEFAULTS.signalFamily);
  const [slopeLookback, setSlopeLookback] = useState(MA_CROSS_DEFAULTS.slopeLookback);
  const [indicatorSource, setIndicatorSource] = useState(MA_CROSS_DEFAULTS.indicatorSource);
  const [indicatorSourcePeriod, setIndicatorSourcePeriod] = useState(MA_CROSS_DEFAULTS.indicatorSourcePeriod);
  const [maType, setMaType] = useState(MA_CROSS_DEFAULTS.maType);
  const [framaFC, setFramaFC] = useState(MA_CROSS_DEFAULTS.framaFC);
  const [framaSC, setFramaSC] = useState(MA_CROSS_DEFAULTS.framaSC);
  const [t3Vf, setT3Vf] = useState(MA_CROSS_DEFAULTS.t3Vf);
  const [almaOffset, setAlmaOffset] = useState(MA_CROSS_DEFAULTS.almaOffset);
  const [almaSigma, setAlmaSigma] = useState(MA_CROSS_DEFAULTS.almaSigma);
  const [optimizerMaScope, setOptimizerMaScope] = useState(MA_CROSS_DEFAULTS.maScope);
  const [legA, setLegA] = useState<ComboLeg>({ ...MA_CROSS_DEFAULTS.legA });
  const [legB, setLegB] = useState<ComboLeg>({ ...MA_CROSS_DEFAULTS.legB });
  const [mode, setMode] = useState("single");
  const [datePreset, setDatePreset] = useState(MA_CROSS_DEFAULTS.datePreset);
  const [dateRange, setDateRange] = useState<any>(() => createDateRangeFromPreset(MA_CROSS_DEFAULTS.datePreset));
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState<string>("macross-basket-mode", "stocks");
  const { baskets } = useBaskets();
  const [running, setRunning] = useState(false);
  // Pair modes run on daily bars; a hidden leftover W used to put weekly signals on a daily axis.
  const { frequency, setFrequency, frequencyUI } = useFrequency("ma", MA_CROSS_DEFAULTS.frequency, running,
    mode === "pair" || mode === "pairCombo" ? ["daily"] : undefined);
  const timeframeMode = maCrossTimeframe(frequency);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<any>("ma:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as any[]);
  // Universe-wide ranking of every MA config (lib/maPairRanking). Computed
  // from the LIVE run at completion (persisted rows keep only each name's top
  // configs) and stored on its own so it survives a reload.
  const RANK_KEY = "ma:pairRanking";
  const [pairRanking, setPairRankingState] = useState<MaPairRanking | null>(() => {
    try { const raw = localStorage.getItem(RANK_KEY); return raw ? (JSON.parse(raw) as MaPairRanking) : null; } catch { return null; }
  });
  const setPairRanking = useCallback((r: MaPairRanking | null) => {
    setPairRankingState(r);
    try { if (r) localStorage.setItem(RANK_KEY, JSON.stringify(r)); else localStorage.removeItem(RANK_KEY); } catch { /* quota */ }
  }, []);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedHits, setExpandedHits] = usePersistedExpanded<Set<string>>("ma-hits", new Set<string>());
  const toggleHits = useCallback((key: string) => {
    setExpandedHits((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("ma-crossover-optimizer");
  const scoreWeights = useMemo(() => ({ ...getScoreWeights(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [resultsFilter, setResultsFilter] = useState("");
  const [runSort, setRunSort] = useState<{ col: string; dir: string }>({ col: "score", dir: "desc" });
  const [gridLongSort, setGridLongSort] = useState<{ col: string; dir: string }>({ col: "score", dir: "desc" });
  const [gridShortSort, setGridShortSort] = useState<{ col: string; dir: string }>({ col: "score", dir: "desc" });
  const { results: gridResults, setResults: setGridResults, persistResults: persistGridResults, persistedSnapshot: gridSnapshot } = useRunResultsState<any>("ma:gridResults", (r) => slimGridRows(r as any[]));
  const [expandedGridTicker, setExpandedGridTicker] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("ma:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalFastPeriod, setEvalFastPeriod] = useState(50);
  const [evalSlowPeriod, setEvalSlowPeriod] = useState(200);
  // Three-MA Evaluate types (Px > 3 MAs / MA Stack): fast = evalFastPeriod,
  // slow = evalSlowPeriod, plus the middle line and the stack's "+Px" toggle.
  const [evalMidPeriod, setEvalMidPeriod] = useState(100);
  const [evalWithPrice, setEvalWithPrice] = useState(false);
  const isTripleType = signalType === "triple_price" || signalType === "ma_stack";
  // Frequency-aware Evaluate defaults: an SMA(200) on MONTHLY bars needs
  // ~200 months of warmup (≈ the whole history) so 50/200 can never cross.
  // When the eval frequency switches and the periods still sit at the OLD
  // frequency's defaults, swap them to the new frequency's defaults — a
  // user-customized pair is left alone.
  const evalDefaultsFor = (f: string): [number, number] =>
    f === "monthly" || f === "monthly_on_daily" ? [10, 21] : f === "weekly" ? [21, 50] : [50, 200];
  const prevEvalFreqRef = useRef<string>(frequency as string);
  useEffect(() => {
    const prev = prevEvalFreqRef.current;
    if (prev === (frequency as string)) return;
    const [pf, ps] = evalDefaultsFor(prev);
    if (evalFastPeriod === pf && evalSlowPeriod === ps) {
      const [nf, ns] = evalDefaultsFor(frequency as string);
      setEvalFastPeriod(nf);
      setEvalSlowPeriod(ns);
    }
    prevEvalFreqRef.current = frequency as string;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frequency]);
  const [evalSlowMaType, setEvalSlowMaType] = useState("SMA");
  // "Screen this config": one sweep config pinned across the last run's rows
  // (every row already carries currentSignalByConfig for every config).
  const [screenCfg, setScreenCfg] = usePersistedState<{ label: string; config: any; side: "long" | "short"; signalType: string } | null>("ma:screenConfig", null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("fresh");
  const abortRef = useRef(false);
  const gridRunRef = useRef(false);
  // Bumped when the Input Series metric changes (M5): runs tagged with an older token drop
  // their results, so a price run never lands under a metric caption or vice versa.
  const inputRunRef = useRef(0);
  const restoredTickerRef = useRef(false);
  const { universeTickers: universeSet, isFiltered } = useUniverse();

  const tickers = useMemo(
    () => (universeSet ? allTickers.filter((t) => universeSet.has(t.ticker)) : allTickers),
    [allTickers, universeSet]
  );
  const classFilter = useOptimizerClassFilter(tickers, mode === "universe", "ma-clf");
  const pairCombo = usePairComboPicker(
    tickers.map((t) => t.ticker),
    mode === "pairCombo",
    "ma-pc"
  );
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(allTickers.map((t: any) => t.ticker));
    return [...allTickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [allTickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && mode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, mode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: mode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const filteredUniverse = pinnedUniverse;

  useEffect(() => {
    getTickers().then((t) => {
      setAllTickers(t);
      if (t.length > 0 && !restoredTickerRef.current) setSelectedTicker(t[0].ticker);
      if (t.length > 0) {
        setPairTickerA((v) => v || t[0].ticker);
        setPairTickerB((v) => v || (t[1]?.ticker ?? t[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (
      tickers.length > 0 &&
      selectedTicker &&
      allTickers.some((t) => t.ticker === selectedTicker) &&
      !tickers.find((t) => t.ticker === selectedTicker)
    )
      setSelectedTicker(tickers[0].ticker);
  }, [tickers, selectedTicker, allTickers]);

  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { list: any[]; combinedBasket: any } => {
    let list: any[];
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { list: [], combinedBasket: null };
      list = [{ ticker: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "single") {
      const sel = selectedTicker;
      const meta = tickers.find((t) => t.ticker === sel);
      list = meta ? [meta] : sel ? [{ ticker: sel, name: sel }] : [];
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { list: [], combinedBasket: null };
        const def = buildBasketOhlc(basketTickers, baskets);
        list = [{ ticker: `BASKET:${def.name}`, name: `BASKET:${def.name}` }];
      } else {
        list = basketTickers.map(
          (d) => tickers.find((t) => t.ticker.toUpperCase() === d.toUpperCase()) ?? { ticker: d, name: d }
        );
      }
    } else if (mode === "pairCombo") {
      if (pairCombo.pairs.length === 0) return { list: [], combinedBasket: null };
      list = pairCombo.pairs.map((d: any) => ({ ticker: d.label, name: d.label, pairA: d.a, pairB: d.b }));
    } else list = filteredUniverse;
    const combinedBasket = mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;
    return { list, combinedBasket };
  };

  const runOptimizer = useCallback(async () => {
    gridRunRef.current = false;
    const runToken = inputRunRef.current;
    setRunning(true);
    setResults([]);
    setPairRanking(null);
    abortRef.current = false;
    const scopeTypes = optimizerMaScope === "all" ? [...MA_TYPES] : [optimizerMaScope];
    const dates = await getDates();
    const { list, combinedBasket } = buildRunList();
    if (list.length === 0) {
      setRunning(false);
      return;
    }
    setProgress({ current: 0, total: list.length });

    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/maSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (any | null)[] = new Array(list.length).fill(null);
    let completed = 0;
    // A metric switch mid-run bumps inputRunRef: this run's rows are then stale (M5).
    const flush = () => { if (runToken === inputRunRef.current) setResults(slots.filter((r): r is any => r != null)); };

    const runItem = async (di: number) => {
      const meta = list[di];
      try {
        const slot = await runMaCrossItem(meta, {
          mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel, scopeTypes,
          signalType, signalFamily, framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
          maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold,
        }, { dates, combinedBasket, sweep: (payload) => sweepPool.run<MaSweepResult>({ type: "run", payload }, () => runMaSweep(payload)) });
        if (slot) slots[di] = slot;
      } catch {
        /* skip */
      } finally {
        completed++;
        setProgress({ current: completed, total: list.length });
        if (completed % 5 === 0 || completed === list.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, list.length) }, async () => {
        while (nextIdx < list.length && !abortRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    if (runToken !== inputRunRef.current) { setRunning(false); return; }
    const finalRows = slots.filter(Boolean) as any[];
    if (finalRows.length >= 2) {
      try { setPairRanking(rankMaPairs(finalRows, findSideCategory, { signalType, keep: 300 })); } catch { /* ranking is optional */ }
    }
    persistResults(finalRows as any);
    setRunning(false);
  }, [
    tickers, selectedTicker, pairTickerA, pairTickerB, mode, signalType, maType, targetReturn,
    returnMode, bandMin, bandMax, minHold, legA, legB, frequency, signalFamily, slopeLookback,
    returnBasis, peerLevel, framaFC, framaSC, t3Vf, almaOffset, almaSigma, optimizerMaScope,
    dateRange, indicatorSource, indicatorSourcePeriod, filteredUniverse, basketTickers, basketMode,
    baskets, pairCombo.pairs, inputSelection, timeframeMode,
  ]);
  useOptimizerRunAll(runOptimizer); // unified /optimizers "Run selected" fan-out

  const runEvaluate = useCallback(async () => {
    const runToken = inputRunRef.current;
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceContext(null);
    try {
      const dates = await getDates();
      let closes: number[], highs: number[], lows: number[];
      let volumes: number[] | null = null;
      let priceDates: string[];
      let baseTicker = "";
      let globalIndices: number[];
      // Metric input (M5): traded price aligned with `closes` (the metric = the signal).
      let px: number[] | null = null;
      if (mode === "pair") {
        if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
          setEvaluating(false);
          return;
        }
        const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
        if (!ratio || ratio.indices.length < 252) {
          setEvaluating(false);
          return;
        }
        const ratioDates = ratio.indices.map((z) => dates[z] ?? "");
        const slice = dateRangeBounds(ratioDates, dateRange);
        const keptIdx = slice ? ratio.indices.slice(slice.start, slice.end + 1) : [];
        const keptPrices = slice ? ratio.prices.slice(slice.start, slice.end + 1) : [];
        if (keptIdx.length < 252) {
          setEvaluating(false);
          return;
        }
        closes = keptPrices;
        priceDates = keptIdx.map((z) => dates[z] ?? "");
        highs = closes.slice();
        lows = closes.slice();
        baseTicker = pairTickerA;
        globalIndices = keptIdx.slice();
      } else if (mode === "basket") {
        if (basketTickers.length === 0) {
          setEvaluating(false);
          return;
        }
        if (basketMode === "combined") {
          const def = buildBasketOhlc(basketTickers, baskets);
          const data = await getBasketOhlc(def, dateRange);
          if (!data || data.closes.length < 252) {
            setEvaluating(false);
            return;
          }
          closes = data.closes;
          priceDates = data.priceDates;
          highs = data.highs;
          lows = data.lows;
          volumes = data.volumes;
          baseTicker = basketTickers[0];
          const idxMap = new Map<string, number>();
          for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
          globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
        } else {
          const first = basketTickers[0];
          const data = await fetchTickerPriceData(first, dates, dateRange, inputSelection);
          if (!data || data.closes.length < 252) {
            setEvaluating(false);
            return;
          }
          closes = data.closes;
          priceDates = data.priceDates;
          highs = data.highs;
          lows = data.lows;
          volumes = data.volumes;
          px = data.priceCloses ?? null;
          baseTicker = first;
          const idxMap = new Map<string, number>();
          for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
          globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
        }
      } else {
        const sym = mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
        if (!sym) {
          setEvaluating(false);
          return;
        }
        const data = await fetchTickerPriceData(sym, dates, dateRange, inputSelection);
        if (!data || data.closes.length < 252) {
          setEvaluating(false);
          return;
        }
        closes = data.closes;
        priceDates = data.priceDates;
        highs = data.highs;
        lows = data.lows;
        volumes = data.volumes;
        px = data.priceCloses ?? null;
        baseTicker = sym;
        const idxMap = new Map<string, number>();
        for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
        globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
      }

      let workClose: number[],
        workHigh: number[],
        workLow: number[],
        workVol: number[] | null = null,
        workDates: string[],
        workGlobal: number[];
      let wodWeekly: any = null;
      let wodHighLow: any = null;
      let workPx: number[] | null = px;
      if (frequency === "weekly" || frequency === "monthly") {
        const wc = weeklyClose(closes, priceDates, frequency);
        if (px) { const p0 = px; workPx = wc.weekIndex.map((r) => p0[r]); }
        const whl = weeklyHighLow(highs, lows, priceDates, frequency);
        if (wc.prices.length < (frequency === "monthly" ? 24 : 60)) {
          setEvaluating(false);
          return;
        }
        workClose = wc.prices;
        workHigh = whl.highs;
        workLow = whl.lows;
        workDates = wc.weekIndex.map((r) => priceDates[r] ?? "");
        workGlobal = wc.weekIndex.map((r) => globalIndices[r] ?? -1);
        if (volumes) {
          const wv = new Array(wc.weekIndex.length);
          let prevIdx = -1;
          for (let a = 0; a < wc.weekIndex.length; a++) {
            const wi = wc.weekIndex[a];
            let acc = 0;
            for (let c = prevIdx + 1; c <= wi; c++) acc += volumes[c] || 0;
            wv[a] = acc;
            prevIdx = wi;
          }
          workVol = wv;
        }
      } else if (frequency.endsWith("_on_daily")) {
        const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
        wodWeekly = weeklyClose(closes, priceDates, wodMode);
        wodHighLow = weeklyHighLow(highs, lows, priceDates, wodMode);
        if (wodWeekly.prices.length < (wodMode ? 24 : 60)) {
          setEvaluating(false);
          return;
        }
        workClose = closes;
        workHigh = highs;
        workLow = lows;
        workVol = volumes;
        workDates = priceDates;
        workGlobal = globalIndices;
      } else {
        workClose = closes;
        workHigh = highs;
        workLow = lows;
        workVol = volumes;
        workDates = priceDates;
        workGlobal = globalIndices;
      }

      const maForWork = (type: string, period: number): (number | null)[] => {
        if (frequency.endsWith("_on_daily") && wodWeekly) {
          const weeklyMa = computeMA(wodWeekly.prices, period, type, {
            highs: wodHighLow?.highs,
            lows: wodHighLow?.lows,
            framaFC,
            framaSC,
            t3VolumeFactor: t3Vf,
            almaOffset,
            almaSigma,
          });
          const projected: (number | null)[] = new Array(workClose.length).fill(null);
          const wi = wodWeekly.weekIndex;
          let k = -1;
          for (let a = 0; a < workClose.length; a++) {
            while (k + 1 < wi.length && wi[k + 1] <= a) k++;
            if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
          }
          return projected;
        }
        return computeMA(workClose, period, type, {
          highs: workHigh,
          lows: workLow,
          framaFC,
          framaSC,
          t3VolumeFactor: t3Vf,
          almaOffset,
          almaSigma,
        });
      };
      const legState = (leg: ComboLeg): (boolean | null)[] => {
        const out: (boolean | null)[] = new Array(workClose.length).fill(null);
        const fastMA = maForWork(leg.maType, leg.fastPeriod);
        if (leg.kind === "price_cross")
          for (let i = 0; i < workClose.length; i++) {
            if (fastMA[i] === null) continue;
            const above = workClose[i] > (fastMA[i] as number);
            out[i] = leg.polarity === "above" ? above : !above;
          }
        else {
          const slowMA = maForWork(legSlowMaType(leg), leg.slowPeriod);
          for (let i = 0; i < workClose.length; i++) {
            if (fastMA[i] === null || slowMA[i] === null) continue;
            const above = (fastMA[i] as number) > (slowMA[i] as number);
            out[i] = leg.polarity === "above" ? above : !above;
          }
        }
        return out;
      };

      const signalIndices: number[] = [];
      const wantLong = evalSide === "long";
      if (signalType === "crossover") {
        const fastMA = maForWork(maType, evalFastPeriod);
        const slowMA = maForWork(evalSlowMaType, evalSlowPeriod);
        const start = evalSlowPeriod + 5;
        let prevAbove: boolean | null = null;
        for (let i = start; i < workClose.length; i++) {
          if (fastMA[i] === null || slowMA[i] === null) continue;
          const above = (fastMA[i] as number) > (slowMA[i] as number);
          if (prevAbove !== null && above !== prevAbove && ((wantLong && above) || (!wantLong && !above))) signalIndices.push(i);
          prevAbove = above;
        }
      } else if (signalType === "price_cross") {
        const maArr = maForWork(maType, evalFastPeriod);
        const start = evalFastPeriod + 5;
        let prevAbove: boolean | null = null;
        for (let i = start; i < workClose.length; i++) {
          if (maArr[i] === null) continue;
          const above = workClose[i] > (maArr[i] as number);
          if (prevAbove !== null && above !== prevAbove && ((wantLong && above) || (!wantLong && !above))) signalIndices.push(i);
          prevAbove = above;
        }
      } else if (signalType === "triple_price" || signalType === "ma_stack") {
        // Same state machine as the Optimize sweep (lib/maSweep tripleStateAt):
        // an entry is the state TURNING bullish (long) / bearish (short).
        const A = maForWork(maType, evalFastPeriod);
        const B = maForWork(maType, evalMidPeriod);
        const C = maForWork(maType, evalSlowPeriod);
        const start = Math.max(evalFastPeriod, evalMidPeriod, evalSlowPeriod) + 5;
        let prev: number | null = null;
        for (let i = start; i < workClose.length; i++) {
          const st = tripleStateAt(signalType, evalWithPrice, workClose[i], A[i], B[i], C[i]);
          if (st === null) continue;
          if (prev !== null && st !== prev && ((wantLong && st === 1) || (!wantLong && st === -1))) signalIndices.push(i);
          prev = st;
        }
      } else if (signalType === "combo") {
        const aState = legState(legA);
        const bState = legState(legB);
        const start = Math.max(legBurnIn(legA), legBurnIn(legB)) + 5;
        let prevOn: boolean | null = null;
        for (let i = start; i < workClose.length; i++) {
          const a = aState[i];
          const b = bState[i];
          if (a === null || b === null) continue;
          const on = a && b;
          if (prevOn !== null && on !== prevOn && ((wantLong && on) || (!wantLong && !on))) signalIndices.push(i);
          prevOn = on;
        }
      } else if (signalType === "slope_curvature") {
        const maArr = maForWork(maType, evalFastPeriod);
        const start = evalFastPeriod + 5;
        const famSignals = FAMILY_SIGNALS[signalFamily];
        const detected = detectSlopeCurvatureSignals(workClose, maArr, slopeLookback, famSignals, start);
        const dir = wantLong ? "buy" : "sell";
        const seen = new Set<number>();
        for (const sig of famSignals)
          if (SLOPE_SIGNAL_META[sig].direction === dir)
            for (const idx of detected[sig]) if (!seen.has(idx)) (seen.add(idx), signalIndices.push(idx));
      } else {
        const spec: IndicatorSpec = { kind: indicatorSource, period: indicatorSourcePeriod };
        const indSeries = applyIndicator(workClose, spec);
        const wodInd = frequency.endsWith("_on_daily") && wodWeekly ? applyIndicator(wodWeekly.prices, spec) : null;
        const indMA = (() => {
          if (frequency.endsWith("_on_daily") && wodWeekly && wodInd) {
            const weeklyMa = computeMA(wodInd, evalFastPeriod, maType, {
              framaFC,
              framaSC,
              t3VolumeFactor: t3Vf,
              almaOffset,
              almaSigma,
            });
            const projected: (number | null)[] = new Array(workClose.length).fill(null);
            const wi = wodWeekly.weekIndex;
            let k = -1;
            for (let a = 0; a < workClose.length; a++) {
              while (k + 1 < wi.length && wi[k + 1] <= a) k++;
              if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
            }
            return projected;
          }
          return computeMA(indSeries, evalFastPeriod, maType, {
            framaFC,
            framaSC,
            t3VolumeFactor: t3Vf,
            almaOffset,
            almaSigma,
          });
        })();
        const start = evalFastPeriod + indicatorBurn(spec) + 5;
        const famSignals = FAMILY_SIGNALS[signalFamily];
        const detected = detectSlopeCurvatureSignals(indSeries, indMA, slopeLookback, famSignals, start);
        const dir = wantLong ? "buy" : "sell";
        const seen = new Set<number>();
        for (const sig of famSignals)
          if (SLOPE_SIGNAL_META[sig].direction === dir)
            for (const idx of detected[sig]) if (!seen.has(idx)) (seen.add(idx), signalIndices.push(idx));
      }
      signalIndices.sort((a, b) => a - b);

      let benchmark: number[] | null = null;
      if (returnBasis === "relative" && baseTicker && mode !== "pair") {
        const meta = tickers.find((t) => t.ticker === baseTicker);
        const peerVal = meta ? meta[peerLevel] : "";
        if (peerVal && peerVal.trim() !== "")
          try {
            const peerSeries = await getGroupMedianByIndex(peerLevel, peerVal, baseTicker, "median");
            const aligned = globalIndices.map((z) => {
              if (z < 0) return NaN;
              const v = peerSeries[z];
              return Number.isFinite(v) ? v : NaN;
            });
            let carry = NaN;
            for (let z = 0; z < aligned.length; z++) if (Number.isFinite(aligned[z])) carry = aligned[z];
              else aligned[z] = carry;
            if (frequency === "weekly") {
              const wk: number[] = [];
              let cur = "";
              let last = NaN;
              let started = false;
              for (let a = 0; a < aligned.length; a++) {
                const key = isoWeekKey(priceDates[a]);
                if (key !== cur) {
                  if (started) wk.push(last);
                  cur = key;
                  started = true;
                }
                if (Number.isFinite(aligned[a])) last = aligned[a];
              }
              if (started) wk.push(last);
              benchmark = wk;
            } else benchmark = aligned;
          } catch {
            benchmark = null;
          }
      }

      if (runToken !== inputRunRef.current) return; // metric switched mid-evaluate: stale
      const result = buildBacktestResult(
        // Signal on the metric, outcomes on price (M5); price runs: workClose as before.
        workPx ?? workClose,
        workDates,
        signalIndices,
        evalSide,
        targetReturn,
        minHold,
        benchmark ?? undefined,
        "3M",
        frequency === "weekly" || frequency === "monthly" ? frequency : null // horizons stay calendar time on weekly / monthly bars
      );
      setEvalResult(result);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: workPx ?? workClose,
        highs: workHigh,
        lows: workLow,
        volumes: workVol,
        dates: workDates,
        globalIndices: workGlobal,
        benchmarkPrices: benchmark,
        mode: mode === "pair" ? "pair" : "single",
        pairLegA: mode === "pair" ? pairTickerA : undefined,
        pairLegB: mode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [
    mode, pairTickerA, pairTickerB, selectedTicker, tickers, signalType, maType, evalSlowMaType,
    evalFastPeriod, evalSlowPeriod, evalMidPeriod, evalWithPrice, legA, legB, signalFamily, slopeLookback, targetReturn, minHold,
    evalSide, framaFC, framaSC, t3Vf, almaOffset, almaSigma, frequency, returnBasis, peerLevel,
    dateRange, indicatorSource, indicatorSourcePeriod, basketTickers, basketMode, baskets, inputSelection,
  ]);

  const setupLabel = useMemo(
    () =>
      signalType === "crossover"
        ? `${maType === evalSlowMaType ? `${maType} ${evalFastPeriod}/${evalSlowPeriod}` : `${maType}${evalFastPeriod}/${evalSlowMaType}${evalSlowPeriod}`} crossover [${evalSide}]`
        : signalType === "price_cross"
        ? `Price × ${maType}${evalFastPeriod} [${evalSide}]`
        : signalType === "triple_price"
        ? `Price vs ${maType} ${evalFastPeriod}/${evalMidPeriod}/${evalSlowPeriod} [${evalSide}]`
        : signalType === "ma_stack"
        ? `${maType} ${evalFastPeriod}/${evalMidPeriod}/${evalSlowPeriod} stack${evalWithPrice ? " +Px" : ""} [${evalSide}]`
        : signalType === "combo"
        ? `${legLabel(legA)} ∧ ${legLabel(legB)} [${evalSide}]`
        : signalType === "indicator_cross"
        ? `${indicatorLabel({ kind: indicatorSource, period: indicatorSourcePeriod })} × ${maType}${evalFastPeriod} ${FAMILY_LABELS[signalFamily]} [${evalSide}]`
        : `${maType}(${evalFastPeriod}) ${FAMILY_LABELS[signalFamily]} [${evalSide}]`,
    [signalType, maType, evalSlowMaType, evalFastPeriod, evalSlowPeriod, evalMidPeriod, evalWithPrice, legA, legB, signalFamily, evalSide, indicatorSource, indicatorSourcePeriod]
  );
  const tickerLabel = useMemo(
    () => (mode === "pair" ? `${pairTickerA || "A"}/${pairTickerB || "B"}` : mode === "single" ? selectedTicker || "—" : tickers[0]?.ticker || "—"),
    [mode, pairTickerA, pairTickerB, selectedTicker, tickers]
  );

  const runGridSearch = useCallback(async () => {
    gridRunRef.current = true;
    const runToken = inputRunRef.current;
    setRunning(true);
    setGridResults([]);
    abortRef.current = false;
    const dates = await getDates();
    let list: any[];
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
        setRunning(false);
        return;
      }
      list = [{ ticker: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "single") {
      const sel = selectedTicker;
      const meta = tickers.find((t) => t.ticker === sel);
      list = meta ? [meta] : sel ? [{ ticker: sel, name: sel }] : [];
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) {
          setRunning(false);
          return;
        }
        const def = buildBasketOhlc(basketTickers, baskets);
        list = [{ ticker: `BASKET:${def.name}`, name: `BASKET:${def.name}` }];
      } else list = basketTickers.map((d) => tickers.find((t) => t.ticker.toUpperCase() === d.toUpperCase()) ?? { ticker: d, name: d });
    } else if (mode === "pairCombo") {
      if (pairCombo.pairs.length === 0) {
        setRunning(false);
        return;
      }
      list = pairCombo.pairs.map((d: any) => ({ ticker: d.label, name: d.label, pairA: d.a, pairB: d.b }));
    } else list = filteredUniverse;
    if (list.length === 0) {
      setRunning(false);
      return;
    }
    const combinedBasket = mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;
    const scopeTypes = optimizerMaScope === "all" ? [...MA_TYPES] : [optimizerMaScope];
    const comboDefs: { legA: ComboLeg; legB: ComboLeg }[] = [];
    for (const aType of scopeTypes)
      for (const pxPeriod of GRID_PX_PERIODS)
        for (const bFast of scopeTypes)
          for (const bSlow of scopeTypes)
            for (const [fast, slow] of GRID_FAST_SLOW_PAIRS)
              comboDefs.push({
                legA: { kind: "price_cross", maType: aType, fastPeriod: pxPeriod, slowPeriod: 0, polarity: "above" },
                legB: { kind: "ma_cross", maType: bFast, slowMaType: bSlow, fastPeriod: fast, slowPeriod: slow, polarity: "above" },
              });
    const total = list.length * comboDefs.length;
    setProgress({ current: 0, total });

    // Grid sweeps run in Web Workers (same maSweep worker, "grid" message);
    // slots keep results in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/maSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (any | null)[] = new Array(list.length).fill(null);
    let completed = 0;
    const flush = () => { if (runToken === inputRunRef.current) setGridResults(slots.filter((r): r is any => r != null)); };

    const runItem = async (di: number) => {
      const meta = list[di];
      try {
        let closes: number[], highs: number[], lows: number[], priceDates: string[], globalIndices: number[];
        let px: number[] | null = null; // metric input (M5): traded price aligned with closes
        const legAticker = mode === "pairCombo" ? meta.pairA : pairTickerA;
        const legBticker = mode === "pairCombo" ? meta.pairB : pairTickerB;
        if (mode === "pair" || mode === "pairCombo") {
          const ratio = await getYahooPairsRatio(legAticker, legBticker, dates);
          if (!ratio || ratio.indices.length < 252) {
            return;
          }
          const ratioMap = new Map<number, number>();
          for (let z = 0; z < ratio.indices.length; z++) ratioMap.set(ratio.indices[z], ratio.prices[z]);
          const present: number[] = [];
          for (let z = 0; z < dates.length; z++) if (ratioMap.has(z)) present.push(z);
          const presentDates = present.map((z) => dates[z] ?? "");
          const slice = dateRangeBounds(presentDates, dateRange);
          const kept = slice ? present.slice(slice.start, slice.end + 1) : [];
          if (kept.length < 252) {
            return;
          }
          closes = kept.map((z) => ratioMap.get(z) as number);
          highs = closes.slice();
          lows = closes.slice();
          priceDates = kept.map((z) => dates[z] ?? "");
          globalIndices = kept;
        } else {
          const data = combinedBasket ? await getBasketOhlc(combinedBasket, dateRange) : await fetchTickerPriceData(meta.ticker, dates, dateRange, inputSelection);
          if (!data || data.closes.length < 252) {
            return;
          }
          closes = data.closes;
          highs = data.highs;
          lows = data.lows;
          priceDates = data.priceDates;
          px = !combinedBasket ? ((data as any).priceCloses ?? null) : null;
          const idxMap = new Map<string, number>();
          for (let z = 0; z < dates.length; z++) idxMap.set(dates[z], z);
          globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
        }
        const dailyCloses = closes.slice();
        let weekly: any = null;
        // Weekly AND monthly (Find Best Combo used to honour W only). W/D and M/D search on
        // weekly / monthly bars too: every hit is scored at its period-end daily close (mapHit),
        // which is what the projected modes measure.
        const fbCoarse = timeframeMode === "weekly" || frequency === "weekly_on_daily" ? "weekly"
          : timeframeMode === "monthly" || frequency === "monthly_on_daily" ? "monthly" : null;
        if (fbCoarse && mode !== "pair" && mode !== "pairCombo") {
          weekly = weeklyDownsample({ dates: priceDates, highs, lows, closes, adjCloses: closes }, fbCoarse);
          if (weekly.closes.length < (fbCoarse === "monthly" ? 24 : 52)) {
            return;
          }
          closes = weekly.closes;
          highs = weekly.highs;
          lows = weekly.lows;
          globalIndices = weekly.dailyIndexMap.map((r: number) => globalIndices[r] ?? -1);
        }
        const baseSeries = weekly ? dailyCloses : closes;
        const mapHit = (i: number) => (weekly ? mapWeeklyIndexToDaily(weekly, i) : i);

        let benchmark: number[] | null = null;
        if (returnBasis === "relative") {
          const peerVal = meta[peerLevel];
          if (peerVal && peerVal.trim() !== "")
            try {
              const peerSeries = await getGroupMedianByIndex(peerLevel, peerVal, meta.ticker, "median");
              const aligned = globalIndices.map((z) => {
                if (z < 0) return NaN;
                const v = peerSeries[z];
                return Number.isFinite(v) ? v : NaN;
              });
              let carry = NaN;
              for (let z = 0; z < aligned.length; z++) if (Number.isFinite(aligned[z])) carry = aligned[z];
                else aligned[z] = carry;
              benchmark = aligned;
            } catch {
              benchmark = null;
            }
        }

        const payload: MaGridSweepPayload = {
          closes, highs, lows, baseSeries, weekly, benchmark, comboDefs,
          framaFC, framaSC, t3Vf, almaOffset, almaSigma,
          returnMode, bandMin, bandMax, targetReturn, minHold,
          ...(px ? { priceCloses: px } : {}), // daily price = baseSeries' axis either way
        };
        const topCombos = (await sweepPool.run<any[]>(
          { type: "grid", payload },
          () => runMaGridSweep(payload, (done) => {
            setProgress({ current: di * comboDefs.length + done, total });
          }),
          (m) => setProgress({ current: di * comboDefs.length + m.done, total }),
        )) ?? [];
        slots[di] = { ticker: meta.ticker, name: meta.name, topCombos };
      } catch {
      } finally {
        completed++;
        setProgress({ current: completed * comboDefs.length, total });
        flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, list.length) }, async () => {
        while (nextIdx < list.length && !abortRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    if (runToken === inputRunRef.current) persistGridResults(slots.filter(Boolean) as any);
    setRunning(false);
  }, [
    tickers, selectedTicker, pairTickerA, pairTickerB, mode, targetReturn, returnMode, bandMin, bandMax,
    minHold, returnBasis, peerLevel, framaFC, framaSC, t3Vf, almaOffset, almaSigma, optimizerMaScope,
    frequency, dateRange, filteredUniverse, basketTickers, basketMode, baskets, pairCombo.pairs, inputSelection, timeframeMode,
  ]);

  // ── Column filters ──
  const resultColumns = useMemo<FilterColumn<MaSubRow>[]>(() => {
    const sum = (r: MaSubRow) => r.data?.cat.summary ?? null;
    return [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.tr.ticker },
      { key: "currentSignal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => (r.data ? maCurrentSignalOf(r.tr, r.data.cfg.configLabel) : null) },
      { key: "side", type: "cat", label: optFilterLabel("side"), get: (r) => (r.side === "long" ? "Long" : "Short") },
      { key: "bestConfig", type: "text", label: optFilterLabel("bestConfig"), get: (r) => r.data?.cfg.configLabel ?? null },
      { key: "bestSignal", type: "cat", label: optFilterLabel("bestSignal"), get: (r) => r.data?.cat.label ?? null },
      { key: "signals", type: "num", label: optFilterLabel("signals"), get: (r) => sum(r)?.count ?? null },
      ...MA_HORIZONS_SHOWN.map((h): FilterColumn<MaSubRow> => ({
        key: `hit-${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label, band: returnMode === "band" }),
        get: (r) => { const s = sum(r); return s ? fin100(returnMode === "band" ? s.bandHitRate?.[h.label] ?? s.hitRate[h.label] : s.hitRate[h.label]) : null; },
      })),
      ...MA_HORIZONS_SHOWN.map((h): FilterColumn<MaSubRow> => ({ key: `avg-${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }), get: (r) => fin100(sum(r)?.avgReturn[h.label]) })),
      ...MA_HORIZONS_SHOWN.map((h): FilterColumn<MaSubRow> => ({ key: `pf-${h.label}`, type: "num", label: optFilterLabel("pf", { h: h.label }), get: (r) => finNum(sum(r)?.profitFactor[h.label]) })),
      { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => (r.data ? finNum(r.data.score) : null) },
    ];
  }, [returnMode]);
  const cf = useColumnFilters(resultColumns, { persistKey: "ma-cross-results" });
  const screenLabel = screenCfg?.label;
  const screenColumns = useMemo<FilterColumn<{ tr: any; sig: string | null }>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.tr.ticker },
    { key: "signal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => r.sig },
    { key: "value", type: "num", label: `${optFilterLabel("valueNow")} %`, get: (r) => (screenLabel ? fin100(r.tr.currentValueByConfig?.[screenLabel]) : null) },
    { key: "detail", type: "text", label: optFilterLabel("detail"), get: (r) => maCurrentDetailOf(r.tr, screenLabel) },
  ], [screenLabel]);
  const cfScreen = useColumnFilters(screenColumns, { persistKey: "ma-cross-screen" });
  const cfGridLong = useColumnFilters(MA_GRID_LONG_COLUMNS, { persistKey: "ma-cross-grid-long" });
  const cfGridShort = useColumnFilters(MA_GRID_SHORT_COLUMNS, { persistKey: "ma-cross-grid-short" });

  const captureState = useCallback(
    () => ({
      selectedTicker,
      targetReturn,
      signalType,
      maType,
      mode,
      results: persistedSnapshot(),
      expandedTicker,
      sortBy,
      runSort,
      gridLongSort,
      gridShortSort,
      returnMode,
      bandMin,
      bandMax,
      minHold,
      legA,
      legB,
      gridResults: gridSnapshot(),
      expandedGridTicker,
      frequency,
      signalFamily,
      slopeLookback,
      returnBasis,
      peerLevel,
      framaFC,
      framaSC,
      t3Vf,
      almaOffset,
      almaSigma,
      optimizerMaScope,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      indicatorSource,
      indicatorSourcePeriod,
      inputSelection,
      colFilters: cf.filters,
      colFiltersScreen: cfScreen.filters,
      colFiltersGridLong: cfGridLong.filters,
      colFiltersGridShort: cfGridShort.filters,
      universePin: universePin.serialize(),
    }),
    [
      selectedTicker, targetReturn, signalType, maType, mode, results, expandedTicker, sortBy, runSort,
      gridLongSort, gridShortSort, returnMode, bandMin, bandMax, minHold, legA, legB, gridResults,
      expandedGridTicker, frequency, signalFamily, slopeLookback, returnBasis, peerLevel, framaFC,
      framaSC, t3Vf, almaOffset, almaSigma, optimizerMaScope, pairTickerA, pairTickerB, basketTickers,
      basketMode, indicatorSource, indicatorSourcePeriod, inputSelection,
      cf.filters, cfScreen.filters, cfGridLong.filters, cfGridShort.filters, universePin.serialize, basketSourceId,
    ]
  );

  const restoreState = useCallback(
    (s: any) => {
      if (!s) return;
      if (s.selectedTicker) {
        setSelectedTicker(s.selectedTicker);
        restoredTickerRef.current = true;
      }
      if (typeof s.targetReturn === "number") setTargetReturn(s.targetReturn);
      if (s.returnMode) setReturnMode(s.returnMode);
      if (typeof s.bandMin === "number") setBandMin(s.bandMin);
      if (typeof s.bandMax === "number") setBandMax(s.bandMax);
      if (typeof s.minHold === "number") setMinHold(s.minHold);
      if (s.signalType) setSignalType(s.signalType);
      if (s.frequency === "daily" || s.frequency === "weekly" || s.frequency === "monthly" || s.frequency === "weekly_on_daily" || s.frequency === "monthly_on_daily") setFrequency(s.frequency);
      else if (s.timeframe === "weekly" && s.frequency === undefined) setFrequency("weekly");
      if (s.signalFamily === "slope" || s.signalFamily === "curvature" || s.signalFamily === "all" || s.signalFamily === "price_cross") setSignalFamily(s.signalFamily);
      if (typeof s.slopeLookback === "number") setSlopeLookback(s.slopeLookback);
      if (s.legA) setLegA(s.legA);
      if (s.legB) setLegB(s.legB);
      if (s.maType) setMaType(s.maType);
      if (s.mode === "single" || s.mode === "universe" || s.mode === "pair" || s.mode === "pairCombo" || s.mode === "basket") setMode(s.mode);
      if (s.pairCombo) pairCombo.hydrate(s.pairCombo);
      if (Array.isArray(s.results)) setResults(s.results);
      if (s.expandedTicker !== undefined) setExpandedTicker(s.expandedTicker);
      if (s.sortBy) setSortBy(s.sortBy);
      if (s.runSort && s.runSort.col && s.runSort.dir) setRunSort(s.runSort);
      if (s.gridLongSort && s.gridLongSort.col && s.gridLongSort.dir) setGridLongSort(s.gridLongSort);
      if (s.gridShortSort && s.gridShortSort.col && s.gridShortSort.dir) setGridShortSort(s.gridShortSort);
      if (Array.isArray(s.gridResults)) setGridResults(s.gridResults);
      if (s.expandedGridTicker !== undefined) setExpandedGridTicker(s.expandedGridTicker);
      if (s.returnBasis === "absolute" || s.returnBasis === "relative") setReturnBasis(s.returnBasis);
      if (typeof s.peerLevel === "string" && CLASSIFICATION_DIMENSION_KEYS.includes(s.peerLevel)) setPeerLevel(s.peerLevel);
      if (typeof s.framaFC === "number" && s.framaFC >= 1) setFramaFC(s.framaFC);
      if (typeof s.framaSC === "number" && s.framaSC > 1) setFramaSC(s.framaSC);
      if (typeof s.t3Vf === "number" && s.t3Vf >= 0 && s.t3Vf <= 1) setT3Vf(s.t3Vf);
      if (typeof s.almaOffset === "number" && s.almaOffset >= 0 && s.almaOffset <= 1) setAlmaOffset(s.almaOffset);
      if (typeof s.almaSigma === "number" && s.almaSigma > 0) setAlmaSigma(s.almaSigma);
      if (s.optimizerMaScope === "all" || (MA_TYPES as readonly string[]).includes(s.optimizerMaScope)) setOptimizerMaScope(s.optimizerMaScope);
      if (Array.isArray(s.basketTickers)) setBasketTickers(s.basketTickers.filter((x: any) => typeof x === "string"));
      if (typeof s.basketSourceId === "string") setBasketSourceId(s.basketSourceId);
      if (s.basketMode === "stocks" || s.basketMode === "combined") setBasketMode(s.basketMode);
      if (s.indicatorSource === "price" || s.indicatorSource === "roc" || s.indicatorSource === "rsi" || s.indicatorSource === "momentum") setIndicatorSource(s.indicatorSource);
      if (typeof s.indicatorSourcePeriod === "number" && s.indicatorSourcePeriod >= 1) setIndicatorSourcePeriod(s.indicatorSourcePeriod);
      if (s.inputSelection && typeof s.inputSelection === "object") {
        const sel = parseInputSelection(s.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (s.colFilters !== undefined) cf.setAll(s.colFilters);
      if (s.colFiltersScreen !== undefined) cfScreen.setAll(s.colFiltersScreen);
      if (s.colFiltersGridLong !== undefined) cfGridLong.setAll(s.colFiltersGridLong);
      if (s.colFiltersGridShort !== undefined) cfGridShort.setAll(s.colFiltersGridShort);
      if ("universePin" in s) universePin.hydrate(s.universePin);
    },
    [setInputSelection, pairCombo, setResults, setGridResults, setBasketMode, cf.setAll, cfScreen.setAll, cfGridLong.setAll, cfGridShort.setAll, universePin.hydrate]
  );

  const [wsSave, wsLoad] = useRankWorkspace(captureState, restoreState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("ma-crossover-optimizer", wsSave, wsLoad);

  const capturePresetInputs = useCallback(() => {
    const all = captureState();
    const {
      selectedTicker: _a,
      pairTickerA: _b,
      pairTickerB: _c,
      results: _d,
      gridResults: _e,
      expandedTicker: _f,
      expandedGridTicker: _g,
      sortBy: _h,
      runSort: _i,
      gridLongSort: _j,
      gridShortSort: _k,
      ...rest
    } = all as any;
    return rest;
  }, [captureState]);
  const applyPresetInputs = useCallback((s: any) => restoreState(s), [restoreState]);

  // Re-score results by current rankBy
  const scoredResults = useMemo(
    () =>
      results.map((tr) => ({
        ...tr,
        configs: tr.configs.map((cfg: any) => {
          let bestScore = -Infinity, bestRank = -Infinity;
          let bestCat = cfg.categories[0];
          for (const cat of cfg.categories) {
            const dir =
              cat.category === "golden_cross" || cat.category === "price_above" || cat.category === "combo_bull" || cat.category === "slope_up" || cat.category === "accel_up"
                ? "buy"
                : "sell";
            // Rank by picks the signal; the shown Score stays the 0–100 blend.
            const rk = rankValueByMode(cat.summary, cat.composite.score, dir, scoreWeights);
            if (rk > bestRank) {
              bestRank = rk;
              bestScore = pickBestByRankMode(cat.summary, cat.composite.score, dir, scoreWeights);
              bestCat = cat;
            }
          }
          return { ...cfg, bestScore, bestRank, bestCategory: bestCat.category, _bestCategoryResult: bestCat };
        }),
      })),
    [results, scoreWeights]
  );

  const rows = useMemo(
    () =>
      scoredResults.map((tr) => {
        const sideBest = (side: "long" | "short") => {
          let cfg: any = null;
          let cat: any = null;
          let score = -Infinity, rank = -Infinity;
          for (const c of tr.configs) {
            const found = findSideCategory(c, side);
            if (!found || found.summary.count === 0) continue;
            if (c.bestRank > rank) {
              rank = c.bestRank;
              score = c.bestScore;
              cfg = c;
              cat = found;
            }
          }
          return cfg && cat ? { cfg, cat, score } : null;
        };
        return { tr, longBest: sideBest("long"), shortBest: sideBest("short") };
      }),
    [scoredResults]
  );

  const rowSortValue = (row: any, col: string): string | number => {
    const { tr, longBest, shortBest } = row;
    const best = longBest && shortBest ? (longBest.score >= shortBest.score ? longBest : shortBest) : longBest ?? shortBest;
    const summary = best?.cat.summary;
    switch (col) {
      case "ticker":
        return tr.ticker;
      case "currentSignal":
        return tr.currentSignal;
      case "side":
        return best === longBest ? "Long" : "Short";
      case "bestConfig":
        return best?.cfg.configLabel ?? "";
      case "bestSignal":
        return best?.cat.label ?? "";
      case "score":
        return Math.max(longBest?.score ?? -1, shortBest?.score ?? -1);
      case "signals":
        return best?.cat.summary.count ?? -1;
      default: {
        const m = col.match(/^(hit|avg|pf)-(1M|2M|3M|6M)$/);
        if (!m || !summary) return -Infinity;
        const [, kind, hz] = m;
        return kind === "hit"
          ? returnMode === "band"
            ? summary.bandHitRate?.[hz] ?? summary.hitRate[hz]
            : summary.hitRate[hz]
          : kind === "avg"
          ? summary.avgReturn[hz]
          : kind === "pf"
          ? summary.profitFactor[hz]
          : -Infinity;
      }
    }
  };

  const filteredRows = useMemo(() => {
    const q = resultsFilter.trim().toLowerCase();
    const base = q
      ? rows.filter((r) => r.tr.ticker.toLowerCase().includes(q) || (r.tr.name && r.tr.name.toLowerCase().includes(q)))
      : [...rows];
    const { col, dir } = runSort;
    base.sort((a, b) => {
      const av = rowSortValue(a, col);
      const bv = rowSortValue(b, col);
      let cmp = 0;
      if (typeof av === "string" || typeof bv === "string") cmp = String(av).localeCompare(String(bv));
      else cmp = av - bv;
      return dir === "asc" ? cmp : -cmp;
    });
    return base;
  }, [rows, runSort, returnMode, resultsFilter]);

  // Column filters act per rendered line (ticker × Long/Short), after the
  // ticker search + header sort; ticker grouping/order is preserved.
  const baseSubRows = useMemo<MaSubRow[]>(
    () => filteredRows.flatMap((row) => [
      { tr: row.tr, side: "long" as const, data: row.longBest },
      { tr: row.tr, side: "short" as const, data: row.shortBest },
    ]),
    [filteredRows]
  );
  const visibleSubRows = useMemo(() => cf.apply(baseSubRows), [cf.apply, baseSubRows]);
  const visibleTickerCount = useMemo(() => new Set(visibleSubRows.map((r) => r.tr.ticker)).size, [visibleSubRows]);

  const toggleRunSort = (col: string) => {
    setRunSort((prev) =>
      prev.col === col
        ? { col, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { col, dir: col === "ticker" || col === "currentSignal" || col === "side" || col === "bestConfig" || col === "bestSignal" ? "asc" : "desc" }
    );
  };

  const exportCsv = () => {
    const horizons = FORWARD_HORIZONS.filter((_, i) => i >= 2);
    const rowsOut: any[] = [];
    const visibleKeys = cf.active.length > 0 ? new Set(visibleSubRows.map((r) => `${r.tr.ticker}|${r.side}`)) : null;
    for (const row of filteredRows) {
      const tr = row.tr;
      for (const side of ["long", "short"] as const) {
        if (visibleKeys && !visibleKeys.has(`${tr.ticker}|${side}`)) continue;
        let cfg: any = null;
        let cat: any = null;
        let score = -1;
        for (const c of tr.configs) {
          const found = findSideCategory(c, side);
          if (!found || found.summary.count === 0) continue;
          if (found.composite.score > score) {
            score = found.composite.score;
            cfg = c;
            cat = found;
          }
        }
        const summary = cat?.summary;
        const out: any = {
          ticker: tr.ticker,
          name: tr.name,
          side: side === "long" ? "Long" : "Short",
          currentSignal: tr.currentSignal,
          bestConfig: cfg?.configLabel ?? "",
          bestSignal: cat?.label ?? "",
          score: score < 0 ? null : score,
        };
        horizons.forEach((h) => {
          out[`hitRate_${h.label}`] = summary?.hitRate[h.label] ?? null;
          out[`avgReturn_${h.label}`] = summary?.avgReturn[h.label] ?? null;
          out[`pf_${h.label}`] = summary?.profitFactor[h.label] ?? null;
        });
        rowsOut.push(out);
      }
    }
    const keys = Object.keys(rowsOut[0] || {});
    const csv = [keys.join(","), ...rowsOut.map((r) => keys.map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "ma_crossover_optimizer.csv";
    a.click();
  };

  const signalBadgeColor = (s: string) =>
    s.includes("Combo Bull") || s.includes("Combo On")
      ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30"
      : s.includes("Combo Bear") || s.includes("Combo Off")
      ? "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30"
      : s.includes("Golden") || s.includes("Above") || s.includes("Slope Up") || s.includes("Curvature Up")
      ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30"
      : s.includes("Death") || s.includes("Below") || s.includes("Slope Down") || s.includes("Curvature Down")
      ? "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30"
      : s.includes("Bullish")
      ? "bg-blue-600/20 text-blue-800 dark:text-blue-400 border-blue-600/30"
      : s.includes("Bearish")
      ? "bg-orange-600/20 text-orange-800 dark:text-orange-400 border-orange-600/30"
      : "bg-muted text-muted-foreground border-border";

  const signalDirection = maSignalDirection;

  const currentSignalFor = maCurrentSignalOf;
  const currentValueFor = (tr: any, label?: string) => {
    if (!label) return null;
    const v = tr.currentValueByConfig?.[label];
    return v === undefined || !Number.isFinite(v) ? null : pctSigned(v);
  };
  // Results are cleared on an Input Series switch, so the live selection is the results' input.
  const currentDetailFor = (tr: any, label?: string) => maCurrentDetailOf(tr, label, !inputMetricOf(inputSelection));

  // ── Input Series metric (docs/metric-expansion-plan.md M5) ──
  const onInputSelectionChange = (next: InputSelection) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      inputRunRef.current++;
      setResults([]);
      setGridResults([]);
      setPairRanking(null);
      setEvalResult(null);
      setEvalPriceContext(null);
    }
    setInputSelection(next);
  };
  const runOnPriceMode = mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketMode === "combined");
  const inputMetric = runOnPriceMode ? null : inputMetricOf(inputSelection);
  const metricNote: string | null = !signalNote(inputSelection) ? null
    : runOnPriceMode ? `${inputMetricOf(inputSelection)} ignored: pairs/baskets run on price`
    : signalNote(inputSelection);

  // ── Plot on Charts / Screen this config (Phase 2b) ──
  const handoffCtx: MaCrossHandoffCtx = { signalFamily, slopeLookback, indicatorSource, indicatorSourcePeriod, frequency: frequency as string };
  const plotConfig = (ticker: string, config: any, signals?: { date: string; direction: "up" | "down"; label?: string }[]) => {
    if (!plotOkTicker(ticker)) return;
    const { indicators, label, series: series0, extraSeries } = maCrossHandoff(config, handoffCtx);
    if (!indicators.length) return;
    // Metric runs plot the indicators on the metric (the signal series); price runs unchanged.
    const series = series0 ?? (inputMetric && !ticker.includes("/") ? metricHandoffSeries(inputSelection) : undefined);
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection), ticker, series, extraSeries, label, source: "research:macross", indicators, signals: signals && signals.length ? signals : undefined });
  };
  const rowPlotTitle = (ticker: string, config: any) =>
    !plotOkTicker(ticker) ? NOT_PLOTTABLE_TITLE
      : maCrossHandoff(config, handoffCtx).indicators.length === 0 ? "Charts has no renderer for this config's series (MA of a non-built-in indicator)"
      : PLOT_TITLE;

  // Evaluate is single-ticker here (basket = first constituent), so the
  // screen keeps the Optimize scope: it reads each row's current signal FOR
  // THIS config out of the last run (no re-run, no recompute) and filters to
  // the names firing it. The row's config is also copied into the Evaluate
  // inputs so "Evaluate" scores it on the selected name.
  const screenFromRow = (tr: any, data: any, side: "long" | "short") => {
    const c = data?.cfg?.config;
    if (!c) return;
    if (typeof c.signalType === "string") setSignalType(c.signalType);
    if (c.signalType === "crossover") {
      if (c.maType) setMaType(c.maType);
      setEvalSlowMaType(c.slowMaType ?? c.maType ?? "SMA");
      if (c.fastPeriod > 0) setEvalFastPeriod(c.fastPeriod);
      if (c.slowPeriod > 0) setEvalSlowPeriod(c.slowPeriod);
    } else if (c.signalType === "combo") {
      if (c.legA) setLegA(c.legA);
      if (c.legB) setLegB(c.legB);
    } else if (c.signalType === "triple_price" || c.signalType === "ma_stack") {
      if (c.maType) setMaType(c.maType);
      if (c.fastPeriod > 0) setEvalFastPeriod(c.fastPeriod);
      if (c.midPeriod > 0) setEvalMidPeriod(c.midPeriod);
      if (c.slowPeriod > 0) setEvalSlowPeriod(c.slowPeriod);
      setEvalWithPrice(!!c.withPrice);
    } else {
      if (c.maType) setMaType(c.maType);
      if (c.fastPeriod > 0) setEvalFastPeriod(c.fastPeriod);
    }
    setEvalSide(side);
    if (plottableTicker(tr.ticker)) setSelectedTicker(tr.ticker);
    setScreenCfg({ label: data.cfg.configLabel, config: c, side, signalType: c.signalType ?? signalType });
    setFiringFilter("fresh");
  };

  // No stored ranking (run from before the ranking existed): rank the restored
  // rows, flagged — they keep only each name's top configs.
  const rankingView = useMemo((): { ranking: MaPairRanking; note?: string } | null => {
    // The ranking is stored on its own, so it still shows when the run rows
    // didn't come back (e.g. a workspace restore of an empty snapshot).
    if (results.length < 2) return pairRanking && !running ? { ranking: pairRanking } : null;
    if (pairRanking && pairRanking.nNames === results.length) return { ranking: pairRanking };
    if (running) return null;
    try {
      return {
        ranking: rankMaPairs(results, findSideCategory, { signalType, keep: 300 }),
        note: "from the saved run (each name's top 24 configs only): re-run for the full ranking",
      };
    } catch { return null; }
  }, [results, pairRanking, running, signalType]);
  const screenFromRanking = (r: MaPairRankRow) => {
    const tr = results.find((x: any) => String(x.ticker) === r.topTicker) ?? results[0];
    if (tr) screenFromRow(tr, { cfg: { configLabel: r.label, config: r.config } }, r.side);
  };

  const screenRows = useMemo(() => {
    if (!screenCfg) return [] as Array<{ tr: any; sig: string | null; dir: string; fresh: boolean }>;
    const wantDir = screenCfg.side === "long" ? "buy" : "short";
    const freshKnown = hasFreshInfo(screenCfg.signalType);
    return results
      .map((tr: any) => {
        const sig: string | null = tr.currentSignalByConfig?.[screenCfg.label] ?? null;
        const dir = sig ? signalDirection(sig) : "neutral";
        return { tr, sig, dir, fresh: !!sig && (freshKnown ? isFreshSignal(sig) : true) };
      })
      .filter((r) => (firingFilter === "all" ? true : r.dir === wantDir && (firingFilter === "state" || r.fresh)))
      .sort((a, b) => Number(b.fresh) - Number(a.fresh) || String(a.tr.ticker).localeCompare(String(b.tr.ticker)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenCfg, results, firingFilter]);
  const shownScreenRows = useMemo(() => cfScreen.apply(screenRows), [cfScreen.apply, screenRows]);

  // ── MA Slope Deep Dive <-> Evaluate (lib/maHandoff) ──
  const [, setLocation] = useLocation();
  const [autoEval, setAutoEval] = useState(false);
  useAlertApply(MACROSS_EVAL_HANDOFF, (c: MaCrossEvalHandoff) => {
    if (!c?.ticker || !c.maType || !(c.period > 0)) return;
    setViewMode("evaluate");
    setSignalType("slope_curvature");
    setSignalFamily(c.family === "curvature" ? "curvature" : "slope");
    setMaType(c.maType);
    setEvalFastPeriod(c.period);
    if (c.slopeLookback > 0) setSlopeLookback(c.slopeLookback);
    setEvalSide(c.side === "short" ? "short" : "long");
    if (c.freq) setFrequency(c.freq);
    setInputSelection(defaultInputSelection);
    const legs = c.ticker.split("/");
    if (legs.length === 2 && legs[0] && legs[1]) { setMode("pair"); setPairTickerA(legs[0]); setPairTickerB(legs[1]); }
    else { setMode("single"); setSelectedTicker(c.ticker); }
    setAutoEval(true);
  });
  useEffect(() => {
    if (!autoEval || evaluating) return;
    setAutoEval(false);
    void runEvaluate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoEval]);
  const slopeTicker = mode === "single" ? selectedTicker : mode === "pair" && pairTickerA && pairTickerB ? `${pairTickerA}/${pairTickerB}` : "";
  const slopeFreq = slopeFreqOf(frequency);
  const slopeBlocker =
    signalType !== "slope_curvature" && signalType !== "price_cross" ? "MA Slope deep-dives a single MA: pick Slope/Curvature or Price Cross"
      : !slopeTicker ? "Pick a ticker or pair (MA Slope has no basket mode)"
      : inputSelection.kind !== defaultInputSelection.kind || (inputSelection.series ?? "close") !== "close" ? "MA Slope works on the close price: switch the input series to Close"
      : !slopeFreq ? "MA Slope has no on-daily frequencies: pick Daily, Weekly or Monthly"
      : null;
  const sendToMaSlope = () => {
    if (slopeBlocker || !slopeFreq) return;
    stashAlertApply(MASLOPE_DEEP_HANDOFF, { ticker: slopeTicker, maType: maType as any, period: evalFastPeriod, freq: slopeFreq } satisfies MaSlopeDeepHandoff);
    setLocation("/ma-slope");
  };

  const evalConfig = { signalType, maType, slowMaType: isTripleType ? maType : evalSlowMaType, fastPeriod: evalFastPeriod, midPeriod: evalMidPeriod, slowPeriod: evalSlowPeriod, withPrice: evalWithPrice, legA, legB };
  const evalPlotTicker = mode === "single" ? selectedTicker : mode === "basket" && basketMode === "stocks" ? basketTickers[0] ?? "" : "";
  const evalPlotKey = JSON.stringify([evalPlotTicker, evalConfig, handoffCtx, evalSide, setupLabel]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;
  const evalPlotOk = !!evalResult && !evalPlotStale && plottableTicker(evalPlotTicker) && maCrossHandoff(evalConfig, handoffCtx).indicators.length > 0;
  const evalPlotTitle = !evalResult ? "Run Evaluate first" : evalPlotStale ? EVAL_STALE_TITLE : rowPlotTitle(evalPlotTicker, evalConfig);

  const crossoverComboCount = (() => {
    let n = 0;
    for (const f of FAST_PERIODS) for (const s of SLOW_PERIODS) if (f < s) n++;
    return n;
  })();
  const configCount =
    signalType === "crossover"
      ? MA_TYPES.length * MA_TYPES.length * crossoverComboCount
      : signalType === "price_cross" || signalType === "slope_curvature" || signalType === "indicator_cross"
      ? MA_TYPES.length * PRICE_CROSS_PERIODS.length
      : 1;

  const detailTickerForExpanded = expandedTicker;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">MA Cross</h2>
        <div className="flex gap-px">
          <Hinted id="ma-view-optimize"><button
            data-testid="ma-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${viewMode === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setViewMode("optimize")}
          >
            Optimize
          </button></Hinted>
          <Hinted id="ma-view-evaluate"><button
            data-testid="ma-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${viewMode === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setViewMode("evaluate")}
          >
            Evaluate
          </button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {viewMode === "optimize" ? "Search MA parameter space by hit rate" : "Score one specific MA setup"}
        </span>
      </div>

      {viewMode === "evaluate" ? (
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="ma-eval-mode-single"><button data-testid="ma-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setMode("single")}
                  >
                    Single
                  </button></Hinted>
                  <Hinted id="ma-eval-mode-pair"><button data-testid="ma-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setMode("pair")}
                  >
                    Pair
                  </button></Hinted>
                  <Hinted id="ma-eval-mode-basket"><button data-testid="ma-eval-mode-basket"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "basket" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setMode("basket")}
                  >
                    Basket
                  </button></Hinted>
                </div>
              </div>
              {mode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker tickers={tickers} value={basketTickers} onChange={setBasketTickers} disabled={evaluating} testIdPrefix="ma-eval-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="ma-eval-basket-mode">
                      {["stocks", "combined"].map((t) => (
                        <Hinted key={t} id={`ma-eval-basket-mode-${t}`}><button
                         
                          data-testid={`ma-eval-basket-mode-${t}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setBasketMode(t)}
                          disabled={evaluating}
                         
                        >
                          {t === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker tickers={tickers} value={isBasketTicker(selectedTicker) ? "" : selectedTicker} onChange={setSelectedTicker} label="Ticker" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={tickers[0]?.ticker ?? null} />
                  </div>
                </div>
              )}
              {mode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={tickers} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={tickers} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                </>
              )}
              {(mode === "single" || mode === "universe" || (mode === "basket" && basketMode !== "combined")) && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                  <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="ma_cross" label="" symbols={mode === "single" ? metricCoverageSymbols(selectedTicker) : undefined} allowMetric />
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="ma-eval-side-long"><button data-testid="ma-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button></Hinted>
                  <Hinted id="ma-eval-side-short"><button data-testid="ma-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button></Hinted>
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal</label>
                <Hinted id="ma-signal-type"><select
                  data-testid="ma-signal-type"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                  value={signalType}
                  onChange={(e) => setSignalType(e.target.value)}
                >
                  <option value="crossover">MA Crossover</option>
                  <option value="price_cross">Price Cross MA</option>
                  <option value="triple_price">Price vs 3 MAs</option>
                  <option value="ma_stack">MA Stack (3 MAs)</option>
                  <option value="combo">Combo (A ∧ B)</option>
                  <option value="slope_curvature">Slope/Curvature</option>
                  <option value="indicator_cross">Indicator × MA</option>
                </select></Hinted>
                <HintExplainer id="ma-signal-type" />
              </div>
              <div
                className="flex flex-col gap-0.5"
              >
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Frequency</label>
                <div className="flex gap-px">
                  {["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"].map((t) => (
                    <Hinted key={t} id={`eval-frequency-${t}`}><button
                     
                      data-testid={`eval-frequency-${t}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${frequency === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setFrequency(t as any)}
                      disabled={evaluating}
                     
                    >
                      {FREQUENCY_LABELS[t]}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {signalType !== "combo" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{signalType === "crossover" ? "Fast Type" : "MA Type"}</label>
                  <Hinted id="ma-eval-ma-type"><select data-testid="ma-eval-ma-type" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={maType} onChange={(e) => setMaType(e.target.value)}>
                    {MA_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select></Hinted>
                  <HintExplainer id="optimizer-ma-scope" />
                </div>
              )}
              {signalType === "crossover" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slow Type</label>
                  <Hinted id="ma-eval-slow-ma-type"><select data-testid="ma-eval-slow-ma-type" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={evalSlowMaType} onChange={(e) => setEvalSlowMaType(e.target.value)}>
                    {MA_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select></Hinted>
                </div>
              )}
              {(maType === "FRAMA" || (signalType === "crossover" && evalSlowMaType === "FRAMA") || signalType === "combo" || signalType === "slope_curvature" || signalType === "indicator_cross") && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">FRAMA FC</label>
                    <Hinted id="frama-fc-eval"><input data-testid="frama-fc-eval" type="number" min={1} max={200} value={framaFC} onChange={(e) => setFramaFC(Math.max(1, parseInt(e.target.value) || 1))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">FRAMA SC</label>
                    <Hinted id="frama-sc-eval"><input data-testid="frama-sc-eval" type="number" min={2} max={500} value={framaSC} onChange={(e) => setFramaSC(Math.max(2, parseInt(e.target.value) || 198))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                </>
              )}
              {(maType === "T3" || (signalType === "crossover" && evalSlowMaType === "T3") || signalType === "combo" || signalType === "slope_curvature" || signalType === "indicator_cross") && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">T3 VF</label>
                  <Hinted id="t3-vf-eval"><input data-testid="t3-vf-eval" type="number" min={0} max={1} step={0.01} value={t3Vf} onChange={(e) => setT3Vf(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0.7)))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                </div>
              )}
              {(maType === "ALMA" || (signalType === "crossover" && evalSlowMaType === "ALMA") || signalType === "combo" || signalType === "slope_curvature" || signalType === "indicator_cross") && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">ALMA Off</label>
                    <Hinted id="alma-offset-eval"><input data-testid="alma-offset-eval" type="number" min={0} max={1} step={0.01} value={almaOffset} onChange={(e) => setAlmaOffset(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0.85)))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">ALMA Sig</label>
                    <Hinted id="alma-sigma-eval"><input data-testid="alma-sigma-eval" type="number" min={0.5} max={50} step={0.5} value={almaSigma} onChange={(e) => setAlmaSigma(Math.max(0.5, parseFloat(e.target.value) || 6))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                </>
              )}
              {signalType !== "combo" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{signalType === "crossover" || isTripleType ? "Fast Period" : "Period"}</label>
                  <Hinted id="ma-eval-fast-period"><input data-testid="ma-eval-fast-period" type="number" min={2} max={400} value={evalFastPeriod} onChange={(e) => setEvalFastPeriod(parseInt(e.target.value) || 50)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
                </div>
              )}
              {isTripleType && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mid Period</label>
                  <Hinted id="ma-eval-mid-period"><input data-testid="ma-eval-mid-period" type="number" min={2} max={400} value={evalMidPeriod} onChange={(e) => setEvalMidPeriod(parseInt(e.target.value) || 100)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
                </div>
              )}
              {(signalType === "crossover" || isTripleType) && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slow Period</label>
                  <Hinted id="ma-eval-slow-period"><input data-testid="ma-eval-slow-period" type="number" min={3} max={400} value={evalSlowPeriod} onChange={(e) => setEvalSlowPeriod(parseInt(e.target.value) || 200)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
                </div>
              )}
              {signalType === "ma_stack" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Price</label>
                  <Hinted id="ma-eval-with-price"><label className="flex items-center gap-1 text-[11px] font-mono h-[26px]">
                    <input data-testid="ma-eval-with-price" type="checkbox" checked={evalWithPrice} onChange={(e) => setEvalWithPrice(e.target.checked)} />
                    +Px
                  </label></Hinted>
                </div>
              )}
              {(signalType === "slope_curvature" || signalType === "indicator_cross") && (
                <>
                  {signalType === "indicator_cross" && (
                    <>
                      <div className="flex flex-col gap-0.5">
                        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Source</label>
                        <Hinted id="ma-eval-source"><select data-testid="ma-eval-source" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={indicatorSource} onChange={(e) => setIndicatorSource(e.target.value)}>
                          <option value="roc">ROC</option>
                          <option value="rsi">RSI</option>
                          <option value="momentum">Momentum</option>
                          <option value="price">Price</option>
                        </select></Hinted>
                      </div>
                      {indicatorSource !== "price" && (
                        <div className="flex flex-col gap-0.5">
                          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Src Period</label>
                          <Hinted id="ma-eval-source-period"><input data-testid="ma-eval-source-period" type="number" min={1} max={200} value={indicatorSourcePeriod} onChange={(e) => setIndicatorSourcePeriod(Math.max(1, Math.min(200, parseInt(e.target.value) || 12)))} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Family</label>
                    <Hinted id="ma-eval-family"><select data-testid="ma-eval-family" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={signalFamily} onChange={(e) => setSignalFamily(e.target.value)}>
                      <option value="price_cross">{signalType === "indicator_cross" ? "Ind × MA" : "Price Cross"}</option>
                      <option value="slope">Slope</option>
                      <option value="curvature">Curvature</option>
                      <option value="all">All</option>
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slope LB</label>
                    <Hinted id="ma-eval-slope-lb"><input data-testid="ma-eval-slope-lb" type="number" min={2} max={50} value={slopeLookback} onChange={(e) => setSlopeLookback(parseInt(e.target.value) || 5)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="ma-eval-target"><input data-testid="ma-eval-target" type="number" step={0.5} min={0.5} value={+(targetReturn * 100).toFixed(4)} onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="ma-eval-hold"><input data-testid="ma-eval-hold" type="number" min={0} value={minHold} onChange={(e) => setMinHold(parseInt(e.target.value) || 0)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((p: any) => (
                    <Hinted key={p.value} id={`ma-date-preset-${p.value}`}><button
                     
                      data-testid={`ma-date-preset-${p.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                      onClick={() => {
                        setDatePreset(p.value);
                        setDateRange(createDateRangeFromPreset(p.value));
                      }}
                    >
                      {p.label}
                    </button></Hinted>
                  ))}
                </div>
                <DateInput
                  data-testid="ma-date-start"
                  value={dateRange.start}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, start: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput
                  data-testid="ma-date-end"
                  value={dateRange.end}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, end: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="ma-eval-run"><button data-testid="ma-eval-run" className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50" onClick={runEvaluate} disabled={evaluating}>
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="ma-send-maslope" hint={slopeBlocker ? { does: slopeBlocker } : undefined}><button data-testid="ma-send-maslope" className="text-[10px] font-mono px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-40 flex items-center gap-1"
                  onClick={sendToMaSlope} disabled={!!slopeBlocker}
                 >
                  <ArrowRightLeft className="w-3 h-3" /> Deep-dive in MA Slope
                </button></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="plot-on-charts-eval" hint={evalPlotOk ? undefined : { does: evalPlotTitle }}><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  className={miniBtnCls}
                  disabled={!evalPlotOk || evaluating}
                 
                  onClick={() =>
                    !evalPlotStale && plotConfig(
                      evalPlotTicker,
                      evalConfig,
                      ((evalResult?.signals ?? []) as Array<{ date: string }>)
                        .filter((s) => typeof s?.date === "string" && s.date)
                        .map((s) => ({ date: s.date, direction: evalSide === "long" ? "up" : "down", label: `${setupLabel}` })),
                    )
                  }
                >
                  <LineChartIcon className="w-3 h-3" /> Plot on Charts
                </button></Hinted>
              </div>
            </div>
            {signalType === "combo" && (
              <div className="mt-2 text-[10px] font-mono text-muted-foreground">
                Using Combo legs from Optimize tab: {legLabel(legA)} ∧ {legLabel(legB)}
              </div>
            )}
          </div>
          <div className="flex-1 overflow-auto p-4 space-y-3">
            <EvaluatorPanelResult result={evalResult} loading={evaluating} setupLabel={setupLabel} tickerLabel={tickerLabel} signalNote={metricNote} />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <EvaluatorPanelLoader
                ticker={evalPriceContext.mode === "pair" ? evalPriceContext.pairLegA || "" : selectedTicker || tickers[0]?.ticker || ""}
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${setupLabel} on ${tickerLabel}`}
                useBand={false}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          <PresetBar kind="ma" {...rankPresetProps(capturePresetInputs, applyPresetInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">MA Crossover</h2>
                  {isFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                      {tickers.length}/{allTickers.length}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                    <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="12" r="10" />
                    </svg>
                    Alert price store
                  </span>
                  {refreshedAt && (
                    <span className="text-[9px] font-mono text-muted-foreground">{Math.round((Date.now() - refreshedAt) / 6e4)}m ago</span>
                  )}
                  <Hinted id="ma-refresh"><button data-testid="ma-refresh"
                    onClick={async () => {
                      const t = selectedTicker;
                      if (t) {
                        setRefreshing(true);
                        try {
                          await refreshTickerData(t);
                          setRefreshedAt(Date.now());
                        } catch {
                        } finally {
                          setRefreshing(false);
                        }
                      }
                    }}
                    disabled={refreshing}
                   
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    {refreshing ? "…" : "↻"}
                  </button></Hinted>
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">Test MA crossover &amp; price-cross-MA signals against forward returns</p>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal</label>
                <div className="flex gap-px">
                  {["crossover", "price_cross", "triple_price", "ma_stack", "combo", "slope_curvature", "indicator_cross"].map((t) => (
                    <Hinted key={t} id={`signal-type-${t}`}><button
                     
                      data-testid={`signal-type-${t}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${signalType === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setSignalType(t)}
                      disabled={running}
                     
                    >
                      {t === "crossover" ? "MA Crossover" : t === "price_cross" ? "Price × MA" : t === "triple_price" ? "Px > 3 MAs" : t === "ma_stack" ? "MA Stack" : t === "combo" ? "Combo" : t === "slope_curvature" ? "Slope/Curv" : "Indicator × MA"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Basis</label>
                <div className="flex gap-px">
                  {["absolute", "relative"].map((t) => (
                    <Hinted key={t} id={`return-basis-${t}`}><button
                     
                      data-testid={`return-basis-${t}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnBasis === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setReturnBasis(t as any)}
                      disabled={running}
                    >
                      {t === "absolute" ? "Absolute" : "Relative"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {returnBasis === "relative" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Peer Level</label>
                  <Hinted id="peer-level"><select data-testid="peer-level" className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-1" value={visibleClassKey(peerLevel)} onChange={(e) => setPeerLevel(e.target.value)} disabled={running}>
                    {getClassTaxonomy().isVisible("economy") && <option value="economy">{getClassTaxonomy().label("economy")}</option>}
                    {getClassTaxonomy().isVisible("sector") && <option value="sector">{getClassTaxonomy().label("sector")}</option>}
                    {getClassTaxonomy().isVisible("subsector") && <option value="subsector">{getClassTaxonomy().label("subsector")}</option>}
                    {getClassTaxonomy().isVisible("industryGroup") && <option value="industryGroup">{getClassTaxonomy().label("industryGroup")}</option>}
                    {getClassTaxonomy().isVisible("industry") && <option value="industry">{getClassTaxonomy().label("industry")}</option>}
                    {getClassTaxonomy().isVisible("subindustry") && <option value="subindustry">{getClassTaxonomy().label("subindustry")}</option>}
                  </select></Hinted>
                </div>
              )}
              {signalType === "indicator_cross" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Source</label>
                    <Hinted id="indicator-source"><select data-testid="indicator-source" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={indicatorSource} onChange={(e) => setIndicatorSource(e.target.value)} disabled={running}>
                      <option value="roc">ROC</option>
                      <option value="rsi">RSI</option>
                      <option value="momentum">Momentum</option>
                      <option value="price">Price</option>
                    </select></Hinted>
                  </div>
                  {indicatorSource !== "price" && (
                    <div className="flex flex-col gap-0.5">
                      <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Src Period</label>
                      <Hinted id="indicator-source-period"><input type="number" min={1} max={200} step={1} data-testid="indicator-source-period" className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14" value={indicatorSourcePeriod} onChange={(e) => setIndicatorSourcePeriod(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} disabled={running} /></Hinted>
                    </div>
                  )}
                </>
              )}
              {(signalType === "slope_curvature" || signalType === "indicator_cross") && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Family</label>
                    <div className="flex gap-px">
                      {["price_cross", "slope", "curvature", "all"].map((t) => (
                        <Hinted key={t} id={`signal-family-${t}`}><button
                         
                          data-testid={`signal-family-${t}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${signalFamily === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setSignalFamily(t)}
                          disabled={running}
                         
                        >
                          {t === "price_cross" ? (signalType === "indicator_cross" ? "Ind × MA" : "Px × MA") : FAMILY_LABELS[t]}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Slope LB
                    </label>
                    <Hinted id="slope-lookback"><input type="number" min={1} max={100} step={1} data-testid="slope-lookback" className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-12" value={slopeLookback} onChange={(e) => setSlopeLookback(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} disabled={running} /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">MA Scope</label>
                <Hinted id="optimizer-ma-scope"><select data-testid="optimizer-ma-scope" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={optimizerMaScope} onChange={(e) => setOptimizerMaScope(e.target.value)} disabled={running}>
                  <option value="all">All (mixed)</option>
                  {MA_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t} only
                    </option>
                  ))}
                </select></Hinted>
                <HintExplainer id="optimizer-ma-scope" />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">FRAMA FC</label>
                <Hinted id="frama-fc"><input data-testid="frama-fc" type="number" min={1} max={200} step={1} value={framaFC} onChange={(e) => setFramaFC(Math.max(1, parseInt(e.target.value) || 1))} disabled={running} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">FRAMA SC</label>
                <Hinted id="frama-sc"><input data-testid="frama-sc" type="number" min={2} max={500} step={1} value={framaSC} onChange={(e) => setFramaSC(Math.max(2, parseInt(e.target.value) || 198))} disabled={running} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">T3 VF</label>
                <Hinted id="t3-vf"><input data-testid="t3-vf" type="number" min={0} max={1} step={0.01} value={t3Vf} onChange={(e) => setT3Vf(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0.7)))} disabled={running} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">ALMA Off</label>
                <Hinted id="alma-offset"><input data-testid="alma-offset" type="number" min={0} max={1} step={0.01} value={almaOffset} onChange={(e) => setAlmaOffset(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0.85)))} disabled={running} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">ALMA Sig</label>
                <Hinted id="alma-sigma"><input data-testid="alma-sigma" type="number" min={0.5} max={50} step={0.5} value={almaSigma} onChange={(e) => setAlmaSigma(Math.max(0.5, parseFloat(e.target.value) || 6))} disabled={running} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((p: any) => (
                    <Hinted key={p.value} id={`ma-date-preset-${p.value}`}><button
                     
                      data-testid={`ma-date-preset-${p.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                      onClick={() => {
                        setDatePreset(p.value);
                        setDateRange(createDateRangeFromPreset(p.value));
                      }}
                    >
                      {p.label}
                    </button></Hinted>
                  ))}
                </div>
                <DateInput data-testid="ma-date-start" value={dateRange.start} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput data-testid="ma-date-end" value={dateRange.end} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
              </div>
              {signalType === "combo" && (
                <>
                  {(["A", "B"] as const).map((t) => {
                    const leg = t === "A" ? legA : legB;
                    const setLeg = t === "A" ? setLegA : setLegB;
                    const tid = (suffix: string) => `leg-${t.toLowerCase()}-${suffix}`;
                    return (
                      <div key={t} className="flex flex-col gap-0.5 border border-border rounded px-2 py-1 bg-background/40">
                        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Leg {t}</label>
                        <div className="flex items-center gap-1 flex-wrap">
                          <Hinted id={tid("kind")} hint={MA_LEG_TEXT.kind}><select data-testid={tid("kind")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" value={leg.kind} onChange={(e) => setLeg({ ...leg, kind: e.target.value as any })} disabled={running}>
                            <option value="price_cross">Px vs MA</option>
                            <option value="ma_cross">MA vs MA</option>
                          </select></Hinted>
                          <Hinted id={tid("polarity")} hint={MA_LEG_TEXT.polarity}><select data-testid={tid("polarity")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" value={leg.polarity} onChange={(e) => setLeg({ ...leg, polarity: e.target.value as any })} disabled={running}>
                            <option value="above">above</option>
                            <option value="below">below</option>
                          </select></Hinted>
                          <Hinted id={tid("ma-type")} hint={MA_LEG_TEXT.maType}><select data-testid={tid("ma-type")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" value={leg.maType} onChange={(e) => setLeg({ ...leg, maType: e.target.value })} disabled={running}>
                            {MA_TYPES.map((w) => (
                              <option key={w} value={w}>
                                {w}
                              </option>
                            ))}
                          </select></Hinted>
                          <Hinted id={tid("fast")} hint={MA_LEG_TEXT.fast}><input type="number" min="2" max="400" step="1" data-testid={tid("fast")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5 w-12" value={leg.fastPeriod} onChange={(e) => setLeg({ ...leg, fastPeriod: Math.max(2, Math.min(400, Math.floor(Number(e.target.value) || 0))) })} disabled={running} /></Hinted>
                          {leg.kind === "ma_cross" && (
                            <>
                              <span className="text-[10px] font-mono text-muted-foreground px-0.5">vs</span>
                              <Hinted id={tid("slow-ma-type")} hint={MA_LEG_TEXT.slowMaType}><select data-testid={tid("slow-ma-type")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" value={legSlowMaType(leg)} onChange={(e) => setLeg({ ...leg, slowMaType: e.target.value })} disabled={running}>
                                {MA_TYPES.map((w) => (
                                  <option key={w} value={w}>
                                    {w}
                                  </option>
                                ))}
                              </select></Hinted>
                              <Hinted id={tid("slow")} hint={MA_LEG_TEXT.slow}><input type="number" min="2" max="400" step="1" data-testid={tid("slow")} className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5 w-12" value={leg.slowPeriod} onChange={(e) => setLeg({ ...leg, slowPeriod: Math.max(2, Math.min(400, Math.floor(Number(e.target.value) || 0))) })} disabled={running} /></Hinted>
                            </>
                          )}
                        </div>
                        <span className="text-[9px] font-mono text-muted-foreground" data-testid={tid("label")}>
                          {legLabel(leg)}
                        </span>
                      </div>
                    );
                  })}
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((t) => (
                    <Hinted key={t} id={`optimizer-mode-${t}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setMode(t)}
                      disabled={running}
                      data-testid={`optimizer-mode-${t}`}
                    >
                      {t === "single" ? "Single Ticker" : t === "universe" ? "Universe" : t === "pair" ? "Pair (A/B)" : t === "pairCombo" ? "Pair Combo" : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {mode !== "pair" && mode !== "pairCombo" && frequencyUI}
              {mode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairCombo.ui}
                </div>
              )}
              {mode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full" data-testid="ma-clf-row">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.runNote({ running, results: gridRunRef.current ? gridResults : results, stopped: abortRef.current, input: inputSelection })}
                </div>
              )}
              {mode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="ma-pin" />
                </div>
              )}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex items-end gap-2">
                    <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                      <UnifiedTickerPicker tickers={tickers} value={isBasketTicker(selectedTicker) ? "" : selectedTicker} onChange={setSelectedTicker} disabled={running} label="Ticker" />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                      <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={tickers[0]?.ticker ?? null} />
                    </div>
                  </div>
                </div>
              )}
              {mode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker tickers={tickers} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="A" />
                  <UnifiedTickerPicker tickers={tickers} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="B" />
                  <span className="text-[10px] font-mono text-muted-foreground pb-1">
                    Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span>
                  </span>
                </div>
              )}
              {mode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker tickers={tickers} value={basketTickers} onChange={setBasketTickers} disabled={running} testIdPrefix="ma-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="ma-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="ma-basket-mode">
                      {["stocks", "combined"].map((t) => (
                        <Hinted key={t} id={`ma-basket-mode-${t}`}><button
                         
                          data-testid={`ma-basket-mode-${t}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setBasketMode(t)}
                          disabled={running}
                         
                        >
                          {t === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {(mode === "single" || mode === "universe" || (mode === "basket" && basketMode !== "combined")) && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                  <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="ma_cross" label="" symbols={mode === "single" ? metricCoverageSymbols(selectedTicker) : undefined} allowMetric />
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Measure</label>
                <div className="flex gap-px">
                  {["threshold", "band"].map((t) => (
                    <Hinted key={t} id={`ma-return-mode-${t}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnMode === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setReturnMode(t as any)}
                      disabled={running}
                      data-testid={`ma-return-mode-${t}`}
                    >
                      {t === "threshold" ? "Threshold" : "Band"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
                  <Hinted id="ma-target"><select data-testid="ma-target" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]" value={targetReturn} onChange={(e) => setTargetReturn(Number(e.target.value))} disabled={running}>
                    {TARGET_THRESHOLDS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                    <Hinted id="ma-band"><select data-testid="ma-band"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                      value={`${bandMin}-${bandMax}`}
                      onChange={(e) => {
                        const [mn, mx] = e.target.value.split("-").map(Number);
                        setBandMin(mn);
                        setBandMax(mx);
                      }}
                      disabled={running}
                    >
                      {RETURN_BAND_PRESETS.map((p) => (
                        <option key={p.label} value={`${p.band.minReturn}-${p.band.maxReturn}`}>
                          {p.label}
                        </option>
                      ))}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                    <Hinted id="ma-band-min"><input data-testid="ma-band-min" type="number" step="1" min="0" max="100" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14" value={Math.round(bandMin * 100)} onChange={(e) => setBandMin(Number(e.target.value) / 100)} disabled={running} /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                    <Hinted id="ma-band-max"><input data-testid="ma-band-max" type="number" step="1" min="0" max="100" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14" value={Math.round(bandMax * 100)} onChange={(e) => setBandMax(Number(e.target.value) / 100)} disabled={running} /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Min Hold
                </label>
                <Hinted id="min-hold"><input type="number" step="1" min="0" max="126" data-testid="min-hold" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14" value={minHold} onChange={(e) => setMinHold(Math.max(0, Math.min(126, Math.floor(Number(e.target.value) || 0))))} disabled={running} /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                {running ? (
                  <Hinted id="ma-cancel"><button data-testid="ma-cancel" className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700" onClick={() => { abortRef.current = true; }}>
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="ma-cross-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={runOptimizer}
                    data-testid="ma-cross-run"
                   
                  >
                    {signalType === "combo" ? "Test Combo" : "Run Optimizer"}
                  </button></Hinted>
                )}
                {metricNote && <span className="text-[9px] font-mono text-amber-300" data-testid="ma-signal-note">{metricNote}</span>}
              </div>
              {signalType === "combo" && !running && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                  <Hinted id="grid-search-btn" hint={MA_GRID_SEARCH_HINT}><button
                    data-testid="grid-search-btn"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-emerald-700 text-white hover:bg-emerald-800"
                    onClick={runGridSearch}
                   
                  >
                    Find Best Combo ({GRID_TOTAL_COMBOS})
                  </button></Hinted>
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && gridResults.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                Tests SMA/EMA/HMA/WMA/KAMA crossover, price-cross-MA, and combo signals against forward returns
              </div>
            )}

            {signalType === "combo" && gridResults.length > 0 && (
              <div className="mb-6" data-testid="grid-results">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    Find Best Combo — {gridResults.length} ticker{gridResults.length !== 1 ? "s" : ""} — {returnMode === "band" ? `band ${pct(bandMin)}–${pct(bandMax)}` : `target ${pct(targetReturn)}`}
                    {minHold > 0 ? ` — min hold ${minHold}d` : ""}
                  </h3>
                  <span className="text-[10px] font-mono text-muted-foreground">Top 25 combos per ticker, ranked by composite score</span>
                </div>
                {gridResults.map((t) => {
                  const open = expandedGridTicker === t.ticker;
                  const bullAll = [...t.topCombos].filter((p: any) => p.bullSignals > 0).sort((p: any, v: any) => v.bullScore - p.bullScore);
                  const bearAll = [...t.topCombos].filter((p: any) => p.bearSignals > 0).sort((p: any, v: any) => v.bearScore - p.bearScore);
                  const bullSorted = bullAll.slice(0, 25);
                  const bearSorted = bearAll.slice(0, 25);
                  // Column filters → top-25 cap → header sort (the "best long/short" summary stays unfiltered).
                  const longRows = sortGridCombos(cfGridLong.apply(bullAll).slice(0, 25), "long", gridLongSort);
                  const shortRows = sortGridCombos(cfGridShort.apply(bearAll).slice(0, 25), "short", gridShortSort);
                  const topLong = bullSorted[0];
                  const topShort = bearSorted[0];
                  const longHeader = (col: string, base: string) => `${base} cursor-pointer select-none hover:text-foreground ${gridLongSort.col === col ? "text-foreground" : ""}`;
                  const longArrow = (col: string) => (gridLongSort.col === col ? (gridLongSort.dir === "desc" ? " ▼" : " ▲") : "");
                  const longClick = (col: string) =>
                    setGridLongSort((q) => (q.col === col ? { col, dir: q.dir === "desc" ? "asc" : "desc" } : { col, dir: col === "legA" || col === "legB" || col === "side" ? "asc" : "desc" }));
                  const shortHeader = (col: string, base: string) => `${base} cursor-pointer select-none hover:text-foreground ${gridShortSort.col === col ? "text-foreground" : ""}`;
                  const shortArrow = (col: string) => (gridShortSort.col === col ? (gridShortSort.dir === "desc" ? " ▼" : " ▲") : "");
                  const shortClick = (col: string) =>
                    setGridShortSort((q) => (q.col === col ? { col, dir: q.dir === "desc" ? "asc" : "desc" } : { col, dir: col === "legA" || col === "legB" || col === "side" ? "asc" : "desc" }));
                  return (
                    <div key={t.ticker} className="mb-3 border border-border rounded overflow-hidden">
                      <Hinted id={`grid-row-${t.ticker}`}><div role="button" tabIndex={0} aria-expanded={open} className="w-full flex items-start justify-between px-3 py-2 bg-card hover:bg-accent text-left cursor-pointer" onClick={() => setExpandedGridTicker(open ? null : t.ticker)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setExpandedGridTicker(open ? null : t.ticker); } }} data-testid={`grid-row-${t.ticker}`}>
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-bold font-mono text-foreground min-w-16 whitespace-nowrap">
                              {t.ticker}
                              <OpenInChartsButton ticker={chartsSym(t.ticker)} source="MA Crossover" testId={`grid-open-charts-${t.ticker}`} className="ml-1.5" />
                            </span>
                            <span className="text-[10px] text-muted-foreground">{t.name}</span>
                          </div>
                          {topLong && (
                            <div className="flex items-center gap-2 ml-16">
                              <span className="text-[10px] font-mono text-muted-foreground w-20">best long:</span>
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30">Combo Bull</span>
                              <span className="text-[10px] font-mono text-foreground">
                                {topLong.legAlabel} ∧ {topLong.legBlabel}
                              </span>
                              <span className={`text-[10px] font-mono font-bold ${scoreTextColor(topLong.bullScore)}`}>score {topLong.bullScore.toFixed(0)}</span>
                            </div>
                          )}
                          {topShort && (
                            <div className="flex items-center gap-2 ml-16">
                              <span className="text-[10px] font-mono text-muted-foreground w-20">best short:</span>
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30">Combo Bear</span>
                              <span className="text-[10px] font-mono text-foreground">
                                {topShort.legAlabel} ∧ {topShort.legBlabel}
                              </span>
                              <span className={`text-[10px] font-mono font-bold ${scoreTextColor(topShort.bearScore)}`}>score {topShort.bearScore.toFixed(0)}</span>
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-muted-foreground self-center">
                          {open ? "▾" : "▸"} L:{longRows.length} S:{shortRows.length}
                        </span>
                      </div></Hinted>
                      {open && (
                        <div data-scroll-table="" className="overflow-auto max-h-[70vh] bg-background">
                          {bullAll.length > 0 && (
                            <>
                              <div className="px-3 py-1.5 bg-emerald-600/10 border-b border-emerald-600/20">
                                <span className="text-[10px] font-bold font-mono text-emerald-400 uppercase tracking-wider">Top Long Combos — Bull Signals</span>
                              </div>
                              <ColumnFilterBar cf={cfGridLong} shown={longRows.length} total={bullAll.length} className="px-3 py-1 border-b border-border" />
                              <table className="w-full text-[10px] font-mono">
                                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                                  <tr className="text-muted-foreground">
                                    <th className="text-left px-2 py-1 font-medium"><Hinted id="ma-col-rank" hint={optHelp("rank")} span><span>{optHeader("rank")}</span></Hinted></th>
                                    <th className={longHeader("side", "text-left px-2 py-1 font-medium")} onClick={() => longClick("side")} data-testid={`sort-grid-long-${t.ticker}-side`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-side" span><span>{optHeader("side")}</span></Hinted>{longArrow("side")}<ColumnFilterButton cf={cfGridLong} columnKey="side" rows={bullAll} /></span></th>
                                    <th className={longHeader("legA", "text-left px-2 py-1 font-medium")} onClick={() => longClick("legA")} data-testid={`sort-grid-long-${t.ticker}-legA`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-legA" span><span>Leg A (Px vs MA)</span></Hinted>{longArrow("legA")}<ColumnFilterButton cf={cfGridLong} columnKey="legA" rows={bullAll} /></span></th>
                                    <th className={longHeader("legB", "text-left px-2 py-1 font-medium")} onClick={() => longClick("legB")} data-testid={`sort-grid-long-${t.ticker}-legB`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-legB" span><span>Leg B (MA vs MA)</span></Hinted>{longArrow("legB")}<ColumnFilterButton cf={cfGridLong} columnKey="legB" rows={bullAll} /></span></th>
                                    <th className={longHeader("signals", "text-right px-2 py-1 font-medium")} onClick={() => longClick("signals")} data-testid={`sort-grid-long-${t.ticker}-signals`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-signals" span><span>{optHeader("signals")}</span></Hinted>{longArrow("signals")}<ColumnFilterButton cf={cfGridLong} columnKey="signals" rows={bullAll} /></span></th>
                                    <th className={longHeader("hit-1M", "text-right px-2 py-1 font-medium")} onClick={() => longClick("hit-1M")} data-testid={`sort-grid-long-${t.ticker}-hit-1M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-1M" span><span>{optHeader("hit", { h: "1M" })}</span></Hinted>{longArrow("hit-1M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-1M" rows={bullAll} /></span></th>
                                    <th className={longHeader("hit-3M", "text-right px-2 py-1 font-medium")} onClick={() => longClick("hit-3M")} data-testid={`sort-grid-long-${t.ticker}-hit-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-3M" span><span>{optHeader("hit", { h: "3M" })}</span></Hinted>{longArrow("hit-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-3M" rows={bullAll} /></span></th>
                                    <th className={longHeader("hit-6M", "text-right px-2 py-1 font-medium")} onClick={() => longClick("hit-6M")} data-testid={`sort-grid-long-${t.ticker}-hit-6M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-6M" span><span>{optHeader("hit", { h: "6M" })}</span></Hinted>{longArrow("hit-6M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-6M" rows={bullAll} /></span></th>
                                    <th className={longHeader("avg-3M", "text-right px-2 py-1 font-medium")} onClick={() => longClick("avg-3M")} data-testid={`sort-grid-long-${t.ticker}-avg-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-avg-3M" span><span>{optHeader("avg", { h: "3M" })}</span></Hinted>{longArrow("avg-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="avg-3M" rows={bullAll} /></span></th>
                                    <th className={longHeader("pf-3M", "text-right px-2 py-1 font-medium")} onClick={() => longClick("pf-3M")} data-testid={`sort-grid-long-${t.ticker}-pf-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-pf-3M" span><span>{optHeader("pf", { h: "3M" })}</span></Hinted>{longArrow("pf-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="pf-3M" rows={bullAll} /></span></th>
                                    <th className={longHeader("score", "text-right px-2 py-1 font-medium")} onClick={() => longClick("score")} data-testid={`sort-grid-long-${t.ticker}-score`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-score" span><span>{optHeader("score")}</span></Hinted>{longArrow("score")}<ColumnFilterButton cf={cfGridLong} columnKey="score" rows={bullAll} /></span></th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {longRows.length === 0 && (
                                    <tr><td colSpan={11} className="px-2 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                                  )}
                                  {longRows.map((p: any, v: number) => {
                                    const s = p.bullSummary;
                                    return (
                                      <tr key={`l-${v}`} className="border-b border-border/50 hover:bg-accent/30">
                                        <td className="px-2 py-1 text-muted-foreground">{v + 1}</td>
                                        <td className="px-2 py-1">
                                          <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30">Long</span>
                                        </td>
                                        <td className="px-2 py-1">{p.legAlabel}</td>
                                        <td className="px-2 py-1">{p.legBlabel}</td>
                                        <td className="px-2 py-1 text-right text-muted-foreground">{p.bullSignals}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["1M"] !== null && s?.hitRate["1M"] !== undefined ? hitRateColor(s.hitRate["1M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["1M"] !== null && s?.hitRate["1M"] !== undefined ? pct(s.hitRate["1M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["3M"] !== null && s?.hitRate["3M"] !== undefined ? hitRateColor(s.hitRate["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["3M"] !== null && s?.hitRate["3M"] !== undefined ? pct(s.hitRate["3M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["6M"] !== null && s?.hitRate["6M"] !== undefined ? hitRateColor(s.hitRate["6M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["6M"] !== null && s?.hitRate["6M"] !== undefined ? pct(s.hitRate["6M"]) : "—"}</td>
                                        <td className="px-2 py-1 text-right">{s?.avgReturn["3M"] !== null && s?.avgReturn["3M"] !== undefined ? pctSigned(s.avgReturn["3M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.profitFactor["3M"] !== null && s?.profitFactor["3M"] !== undefined ? profitFactorColor(s.profitFactor["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.profitFactor["3M"] !== null && s?.profitFactor["3M"] !== undefined ? s.profitFactor["3M"].toFixed(2) : "—"}</td>
                                        <td className={`px-2 py-1 text-right font-bold ${scoreTextColor(p.bullScore)}`}>{p.bullScore.toFixed(0)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </>
                          )}
                          {bearAll.length > 0 && (
                            <>
                              <div className="px-3 py-1.5 bg-red-600/10 border-b border-t border-red-600/20">
                                <span className="text-[10px] font-bold font-mono text-red-400 uppercase tracking-wider">Top Short Combos — Bear Signals</span>
                              </div>
                              <ColumnFilterBar cf={cfGridShort} shown={shortRows.length} total={bearAll.length} className="px-3 py-1 border-b border-border" />
                              <table className="w-full text-[10px] font-mono">
                                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                                  <tr className="text-muted-foreground">
                                    <th className="text-left px-2 py-1 font-medium"><Hinted id="ma-col-rank" hint={optHelp("rank")} span><span>{optHeader("rank")}</span></Hinted></th>
                                    <th className={shortHeader("side", "text-left px-2 py-1 font-medium")} onClick={() => shortClick("side")} data-testid={`sort-grid-short-${t.ticker}-side`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-side" span><span>{optHeader("side")}</span></Hinted>{shortArrow("side")}<ColumnFilterButton cf={cfGridShort} columnKey="side" rows={bearAll} /></span></th>
                                    <th className={shortHeader("legA", "text-left px-2 py-1 font-medium")} onClick={() => shortClick("legA")} data-testid={`sort-grid-short-${t.ticker}-legA`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-legA" span><span>Leg A (Px vs MA)</span></Hinted>{shortArrow("legA")}<ColumnFilterButton cf={cfGridShort} columnKey="legA" rows={bearAll} /></span></th>
                                    <th className={shortHeader("legB", "text-left px-2 py-1 font-medium")} onClick={() => shortClick("legB")} data-testid={`sort-grid-short-${t.ticker}-legB`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-legB" span><span>Leg B (MA vs MA)</span></Hinted>{shortArrow("legB")}<ColumnFilterButton cf={cfGridShort} columnKey="legB" rows={bearAll} /></span></th>
                                    <th className={shortHeader("signals", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("signals")} data-testid={`sort-grid-short-${t.ticker}-signals`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-signals" span><span>{optHeader("signals")}</span></Hinted>{shortArrow("signals")}<ColumnFilterButton cf={cfGridShort} columnKey="signals" rows={bearAll} /></span></th>
                                    <th className={shortHeader("hit-1M", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("hit-1M")} data-testid={`sort-grid-short-${t.ticker}-hit-1M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-1M" span><span>{optHeader("hit", { h: "1M" })}</span></Hinted>{shortArrow("hit-1M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-1M" rows={bearAll} /></span></th>
                                    <th className={shortHeader("hit-3M", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("hit-3M")} data-testid={`sort-grid-short-${t.ticker}-hit-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-3M" span><span>{optHeader("hit", { h: "3M" })}</span></Hinted>{shortArrow("hit-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-3M" rows={bearAll} /></span></th>
                                    <th className={shortHeader("hit-6M", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("hit-6M")} data-testid={`sort-grid-short-${t.ticker}-hit-6M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-6M" span><span>{optHeader("hit", { h: "6M" })}</span></Hinted>{shortArrow("hit-6M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-6M" rows={bearAll} /></span></th>
                                    <th className={shortHeader("avg-3M", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("avg-3M")} data-testid={`sort-grid-short-${t.ticker}-avg-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-avg-3M" span><span>{optHeader("avg", { h: "3M" })}</span></Hinted>{shortArrow("avg-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="avg-3M" rows={bearAll} /></span></th>
                                    <th className={shortHeader("pf-3M", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("pf-3M")} data-testid={`sort-grid-short-${t.ticker}-pf-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-pf-3M" span><span>{optHeader("pf", { h: "3M" })}</span></Hinted>{shortArrow("pf-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="pf-3M" rows={bearAll} /></span></th>
                                    <th className={shortHeader("score", "text-right px-2 py-1 font-medium")} onClick={() => shortClick("score")} data-testid={`sort-grid-short-${t.ticker}-score`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-score" span><span>{optHeader("score")}</span></Hinted>{shortArrow("score")}<ColumnFilterButton cf={cfGridShort} columnKey="score" rows={bearAll} /></span></th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {shortRows.length === 0 && (
                                    <tr><td colSpan={11} className="px-2 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                                  )}
                                  {shortRows.map((p: any, v: number) => {
                                    const s = p.bearSummary;
                                    return (
                                      <tr key={`s-${v}`} className="border-b border-border/50 hover:bg-accent/30">
                                        <td className="px-2 py-1 text-muted-foreground">{v + 1}</td>
                                        <td className="px-2 py-1">
                                          <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30">Short</span>
                                        </td>
                                        <td className="px-2 py-1">{p.legAlabel}</td>
                                        <td className="px-2 py-1">{p.legBlabel}</td>
                                        <td className="px-2 py-1 text-right text-muted-foreground">{p.bearSignals}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["1M"] !== null && s?.hitRate["1M"] !== undefined ? hitRateColor(s.hitRate["1M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["1M"] !== null && s?.hitRate["1M"] !== undefined ? pct(s.hitRate["1M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["3M"] !== null && s?.hitRate["3M"] !== undefined ? hitRateColor(s.hitRate["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["3M"] !== null && s?.hitRate["3M"] !== undefined ? pct(s.hitRate["3M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.hitRate["6M"] !== null && s?.hitRate["6M"] !== undefined ? hitRateColor(s.hitRate["6M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.hitRate["6M"] !== null && s?.hitRate["6M"] !== undefined ? pct(s.hitRate["6M"]) : "—"}</td>
                                        <td className="px-2 py-1 text-right">{s?.avgReturn["3M"] !== null && s?.avgReturn["3M"] !== undefined ? pctSigned(s.avgReturn["3M"]) : "—"}</td>
                                        <td className={`px-2 py-1 text-right ${s?.profitFactor["3M"] !== null && s?.profitFactor["3M"] !== undefined ? profitFactorColor(s.profitFactor["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>{s?.profitFactor["3M"] !== null && s?.profitFactor["3M"] !== undefined ? s.profitFactor["3M"].toFixed(2) : "—"}</td>
                                        <td className={`px-2 py-1 text-right font-bold ${scoreTextColor(p.bearScore)}`}>{p.bearScore.toFixed(0)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </>
                          )}
                          <div className="px-2 py-2 flex justify-end gap-2">
                            {topLong && (
                              <Hinted id={`apply-top-long-${t.ticker}`}><button className="text-[10px] font-mono px-2 py-1 rounded bg-emerald-700 text-white hover:bg-emerald-800 dark:hover:bg-emerald-700" onClick={() => { setLegA(topLong.legA); setLegB(topLong.legB); }} data-testid={`apply-top-long-${t.ticker}`}>
                                Apply Top Long
                              </button></Hinted>
                            )}
                            {topShort && (
                              <Hinted id={`apply-top-short-${t.ticker}`}><button className="text-[10px] font-mono px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700" onClick={() => { setLegA(topShort.legA); setLegB(topShort.legB); }} data-testid={`apply-top-short-${t.ticker}`}>
                                Apply Top Short
                              </button></Hinted>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {running && results.length === 0 && gridResults.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">Computing MA signals...</div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} {signalType === "combo" ? "combos" : "tickers × " + configCount + " configs"}
                  </div>
                  <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                    <div className="h-full bg-primary rounded-full transition-all duration-300" style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }} />
                  </div>
                </div>
              </div>
            )}

            {results.length === 0 && rankingView && (
              <MaPairRankingPanel ranking={rankingView.ranking} note="last run's ranking (its result rows aren't loaded, so Screen is off)" />
            )}
            {results.length > 0 && (
              <div>
                {rankingView && <MaPairRankingPanel ranking={rankingView.ranking} note={[rankingView.note, metricNote].filter(Boolean).join(" · ") || undefined} onScreen={screenFromRanking} />}
                {screenCfg && (
                  <div className="border border-amber-500/30 rounded p-2 mb-3 bg-amber-500/5" data-testid="ma-screen-panel">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <Filter className="w-3 h-3 text-amber-400" />
                      <span className="text-[10px] font-mono font-bold text-foreground">
                        Screen: {screenCfg.label} [{screenCfg.side}]
                      </span>
                      <span className="text-[9px] font-mono text-muted-foreground">
                        this config's current signal on every name of the last run ({results.length}) — {hasFreshInfo(screenCfg.signalType) ? "\"firing now\" = crossed within the engine window (63 bars MA cross · 21 bars price × MA · combo flips)" : "slope/indicator families report the current sign only, so \"firing now\" = current direction"}
                      </span>
                      <label className="ml-auto flex items-center gap-1 text-[10px] font-mono text-muted-foreground">
                        Firing now
                        <Hinted id="eval-firing-filter" hint={MA_FIRING_FILTER_HINT}><select
                          data-testid="eval-firing-filter"
                          className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 text-foreground"
                          value={firingFilter}
                          onChange={(e) => setFiringFilter(e.target.value as FiringFilter)}
                        >
                          <option value="all">all</option>
                          <option value="fresh">firing now</option>
                          <option value="state">in direction (state)</option>
                        </select></Hinted>
                      </label>
                      <span className="text-[10px] font-mono text-muted-foreground" data-testid="ma-screen-count">
                        {shownScreenRows.length} / {results.length}
                      </span>
                      <AlertMeButton
                        screenId="ma-cross-signal"
                        presetKey={alertPresetKey("ma")}
                        getConfig={() => capturePresetInputs()}
                        route="/ma-crossover"
                        defaultName={`MA Cross · ${screenCfg.label} [${screenCfg.side}]`}
                        getSpec={() => {
                          const { list, combinedBasket } = buildRunList();
                          if (!list.length) return { error: "Nothing in scope to screen." };
                          return {
                            spec: {
                              list, combinedBasket, ...alertRange(dateRange, datePreset, (createDateRangeFromPreset as any)),
                              settings: {
                                mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel,
                                scopeTypes: optimizerMaScope === "all" ? [...MA_TYPES] : [optimizerMaScope],
                                signalType, signalFamily, framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
                                maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold,
                              },
                              screen: { label: screenCfg.label, side: screenCfg.side, signalType: screenCfg.signalType },
                              firingFilter,
                              ...(inputMetric ? { metric: inputMetric } : {}),
                            },
                            summary: `Every night: re-run this optimizer on ${list.length} name${list.length === 1 ? "" : "s"} and report names where ${screenCfg.label} is ${firingFilter === "state" ? "in" : "firing"} ${screenCfg.side === "long" ? "long" : "short"}${firingFilter === "fresh" && hasFreshInfo(screenCfg.signalType) ? " (a fresh cross)" : ""}.`,
                          };
                        }}
                        testIdPrefix="ma-screen-alert"
                      />
                      <Hinted id="ma-screen-clear"><button type="button" className={miniBtnCls} onClick={() => setScreenCfg(null)} data-testid="ma-screen-clear">
                        Clear
                      </button></Hinted>
                    </div>
                    {screenRows.length === 0 ? (
                      <div className="text-[10px] font-mono text-muted-foreground px-1 py-1">
                        {results.some((tr: any) => tr.currentSignalByConfig?.[screenCfg.label])
                          ? "No names fire this config under the current filter."
                          : "The last run carries no current signal for this config (different signal type or an older run) — re-run Optimize."}
                      </div>
                    ) : (
                      <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                        <ColumnFilterBar cf={cfScreen} shown={shownScreenRows.length} total={screenRows.length} className="px-1 py-1" />
                        <table className="w-full text-[10px] font-mono" data-testid="ma-screen-table">
                          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                            <tr className="text-muted-foreground border-b border-border/30">
                              <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5">Ticker<ColumnFilterButton cf={cfScreen} columnKey="ticker" rows={screenRows} /></span></th>
                              <th className="text-center px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-signalNow" hint={optHelp("signalNow")} span><span>{optHeader("signalNow")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="signal" rows={screenRows} /></span></th>
                              <th className="text-center px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-valueNow" hint={optHelp("valueNow")} span><span>{optHeader("valueNow")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="value" rows={screenRows} /></span></th>
                              <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-detail" hint={optHelp("detail")} span><span>{optHeader("detail")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="detail" rows={screenRows} /></span></th>
                              <th className="text-right px-2 py-1 font-bold">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {shownScreenRows.length === 0 && (
                              <tr><td colSpan={5} className="px-2 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                            )}
                            {shownScreenRows.map((r) => {
                              const rawVal = r.tr.currentValueByConfig?.[screenCfg.label];
                              const val = currentValueFor(r.tr, screenCfg.label);
                              const detail = currentDetailFor(r.tr, screenCfg.label);
                              return (
                                <tr key={r.tr.ticker} className="border-b border-border/10 hover:bg-ink/5" data-testid={`ma-screen-row-${r.tr.ticker}`}>
                                  <td className="px-2 py-1 font-bold text-foreground whitespace-nowrap">
                                    {r.tr.ticker}
                                    <OpenInChartsButton ticker={chartsSym(r.tr.ticker)} source="MA Crossover" testId={`ma-screen-open-charts-${r.tr.ticker}`} className="ml-1.5" />
                                  </td>
                                  <td className="text-center px-2 py-1">
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${signalBadgeColor(r.sig ?? "None")}`}>{r.sig ?? "n/a"}</span>
                                  </td>
                                  <td className={`text-center px-2 py-1 tabular-nums ${(rawVal ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>{val ?? "–"}</td>
                                  <td className="px-2 py-1 text-muted-foreground tabular-nums whitespace-nowrap">{detail ?? ""}</td>
                                  <td className="text-right px-2 py-1 whitespace-nowrap">
                                    <Hinted id={`plot-on-charts-screen-${r.tr.ticker}`} hint={rowPlotTitle(r.tr.ticker, screenCfg.config) === PLOT_TITLE ? undefined : { does: rowPlotTitle(r.tr.ticker, screenCfg.config) }}><button
                                      type="button"
                                      className={miniBtnCls}
                                      data-testid={`plot-on-charts-screen-${r.tr.ticker}`}
                                      disabled={!plotOkTicker(r.tr.ticker) || maCrossHandoff(screenCfg.config, handoffCtx).indicators.length === 0}
                                     
                                      onClick={() => plotConfig(r.tr.ticker, screenCfg.config)}
                                    >
                                      <LineChartIcon className="w-3 h-3" /> Plot
                                    </button></Hinted>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {cf.active.length > 0 ? visibleTickerCount : filteredRows.length}
                    {resultsFilter || cf.active.length > 0 ? ` of ${results.length}` : ""} tickers — {signalType === "combo" ? `combo: ${legLabel(legA)} ∧ ${legLabel(legB)}` : `${maType} ${signalType === "crossover" ? "crossover" : "price cross"}`} — {returnMode === "band" ? `band ${pct(bandMin)}–${pct(bandMax)}` : `target ${pct(targetReturn)}`}
                    {returnBasis === "relative" ? ` — vs ${peerLevel} median` : ""}
                  </h3>
                  <div className="flex items-center gap-1">
                    <Hinted id="input-results-filter"><input
                      type="text"
                      placeholder="Filter ticker / name…"
                      value={resultsFilter}
                      onChange={(e) => setResultsFilter(e.target.value)}
                      data-testid="input-results-filter"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px] focus:outline-none focus:ring-1 focus:ring-primary"
                    /></Hinted>
                    {resultsFilter && (
                      <Hinted id="button-clear-results-filter"><button onClick={() => setResultsFilter("")} data-testid="button-clear-results-filter" className="text-[10px] font-mono px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground">
                        Clear
                      </button></Hinted>
                    )}
                    <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mx-1">click column to sort</span>
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                      <Hinted id="ma-rank-by"><select data-testid="ma-rank-by" value={rankBy} onChange={(e) => setRankBy(e.target.value)} className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5">
                        {RANK_BY_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="ma-rank-min-signals" />
                    </div>
                    <Hinted id="export-csv"><Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={exportCsv} data-testid="export-csv">
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>
                <ColumnFilterBar cf={cf} shown={visibleSubRows.length} total={baseSubRows.length} className="mb-1.5" />
                <div className="border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground shadow-[0_1px_0_0_hsl(var(--border))]">
                        {(() => {
                          const hcls = (col: string, base: string) => `${base} cursor-pointer select-none hover:text-foreground ${runSort.col === col ? "text-foreground" : ""}`;
                          const arrow = (col: string) => (runSort.col === col ? (runSort.dir === "desc" ? " ▼" : " ▲") : "");
                          return (
                            <>
                              <th className={hcls("ticker", "text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border")} onClick={() => toggleRunSort("ticker")} data-testid="sort-header-ticker"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-ticker" span><span>Ticker</span></Hinted>{arrow("ticker")}<ColumnFilterButton cf={cf} columnKey="ticker" rows={baseSubRows} /></span></th>
                              <th className={hcls("currentSignal", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("currentSignal")} data-testid="sort-header-currentSignal"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-col_current_signal" hint={COL_CURRENT_SIGNAL} span><span>{optHeader("signalNow")}</span></Hinted>{arrow("currentSignal")}<ColumnFilterButton cf={cf} columnKey="currentSignal" rows={baseSubRows} /></span></th>
                              <th className={hcls("side", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("side")} data-testid="sort-header-side"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-side" span><span>{optHeader("side")}</span></Hinted>{arrow("side")}<ColumnFilterButton cf={cf} columnKey="side" rows={baseSubRows} /></span></th>
                              <th className={hcls("bestConfig", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("bestConfig")} data-testid="sort-header-bestConfig"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-col_best_config" hint={COL_BEST_CONFIG} span><span>{optHeader("bestConfig")}</span></Hinted>{arrow("bestConfig")}<ColumnFilterButton cf={cf} columnKey="bestConfig" rows={baseSubRows} /></span></th>
                              <th className={hcls("bestSignal", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("bestSignal")} data-testid="sort-header-bestSignal"><span className="inline-flex items-center gap-0.5"><Hinted id="ma-col-col_best_signal" hint={COL_BEST_SIGNAL} span><span>{optHeader("bestSignal")}</span></Hinted>{arrow("bestSignal")}<ColumnFilterButton cf={cf} columnKey="bestSignal" rows={baseSubRows} /></span></th>
                              <th className={hcls("signals", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("signals")} data-testid="sort-header-signals"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-signals" span><span>{optHeader("signals")}</span></Hinted>{arrow("signals")}<ColumnFilterButton cf={cf} columnKey="signals" rows={baseSubRows} /></span></th>
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                                <th key={h.label} className={hcls(`hit-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort(`hit-${h.label}`)} data-testid={`sort-header-hit-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-hit" hint={optHelp("hit", { h: h.label, band: returnMode === "band" })} span><span>{optHeader("hit", { h: h.label, band: returnMode === "band" })}</span></Hinted>{arrow(`hit-${h.label}`)}<ColumnFilterButton cf={cf} columnKey={`hit-${h.label}`} rows={baseSubRows} /></span>
                                </th>
                              ))}
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                                <th key={`avg-${h.label}`} className={hcls(`avg-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort(`avg-${h.label}`)} data-testid={`sort-header-avg-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-avg" span><span>{optHeader("avg", { h: h.label })}</span></Hinted>{arrow(`avg-${h.label}`)}<ColumnFilterButton cf={cf} columnKey={`avg-${h.label}`} rows={baseSubRows} /></span>
                                </th>
                              ))}
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                                <th key={`pf-${h.label}`} className={hcls(`pf-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort(`pf-${h.label}`)} data-testid={`sort-header-pf-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-pf" span><span>{optHeader("pf", { h: h.label })}</span></Hinted>{arrow(`pf-${h.label}`)}<ColumnFilterButton cf={cf} columnKey={`pf-${h.label}`} rows={baseSubRows} /></span>
                                </th>
                              ))}
                              <th className={hcls("score", "text-center px-2 py-1 font-bold bg-card")} onClick={() => toggleRunSort("score")} data-testid="sort-header-score"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-score" span><span>{optHeader("score")}</span></Hinted>{arrow("score")}<ColumnFilterButton cf={cf} columnKey="score" rows={baseSubRows} /></span></th>
                              <th className="text-right px-2 py-1 font-bold bg-card"><Hinted id="ma-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                            </>
                          );
                        })()}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleSubRows.length === 0 && (
                        <tr><td colSpan={8 + MA_HORIZONS_SHOWN.length * 3} className="px-2 py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                      )}
                      {visibleSubRows.map((sr, vi) => {
                        const tr = sr.tr;
                        const expanded = expandedTicker === tr.ticker;
                        const key = sr.side;
                        const data = sr.data;
                          const sideLabel = key === "long" ? "Long" : "Short";
                          const sideBadge = key === "long" ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30" : "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
                          const summary = data?.cat.summary ?? null;
                          const score = data?.score ?? 0;
                          const first = vi === 0 || visibleSubRows[vi - 1].tr !== tr;
                          const curSig = currentSignalFor(tr, data?.cfg.configLabel);
                          const curVal = currentValueFor(tr, data?.cfg.configLabel);
                          const rawVal = data ? tr.currentValueByConfig?.[data.cfg.configLabel] : undefined;
                          const curDetail = currentDetailFor(tr, data?.cfg.configLabel);
                          const dir = signalDirection(curSig);
                          const rowCls = expanded ? "bg-primary/10" : dir === "buy" ? "bg-emerald-600/10 hover:bg-emerald-600/15" : dir === "short" ? "bg-red-600/10 hover:bg-red-600/15" : "hover:bg-ink/5";
                          return (
                            <tr key={`${tr.ticker}-${key}`} className={`${rowCls} cursor-pointer ${first ? "border-t border-border" : "border-t border-border/30"}`} onClick={() => setExpandedTicker(expanded ? null : tr.ticker)} data-testid={`row-${tr.ticker}-${key}`}>
                              <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                                {first ? (
                                  <>
                                    {tr.ticker}
                                    <OpenInChartsButton ticker={chartsSym(tr.ticker)} source="MA Crossover" testId={`ma-open-charts-${tr.ticker}`} className="ml-1.5" />
                                  </>
                                ) : ""}
                              </td>
                              <td className="text-center px-2 py-1">
                                {data ? (
                                  <div className="flex flex-col items-center justify-center gap-0.5">
                                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                      <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${signalBadgeColor(curSig)}`} data-testid={`current-signal-${tr.ticker}-${key}`}>
                                        {curSig}
                                      </span>
                                      {curVal && <span className={`text-[10px] font-bold tabular-nums ${(rawVal ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>{curVal}</span>}
                                    </div>
                                    {curDetail && (
                                      <div className="text-[9px] text-muted-foreground tabular-nums whitespace-nowrap" title={curDetail} data-testid={`current-signal-detail-${tr.ticker}-${key}`}>
                                        {curDetail}
                                      </div>
                                    )}
                                  </div>
                                ) : null}
                              </td>
                              <td className="text-center px-2 py-1">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${sideBadge}`}>{sideLabel}</span>
                              </td>
                              <td className="text-center px-2 py-1 text-muted-foreground">{data ? data.cfg.configLabel : "–"}</td>
                              <td className="text-center px-2 py-1 text-foreground">{data ? data.cat.label : "–"}</td>
                              <td className="text-center px-2 py-1 text-muted-foreground tabular-nums">{summary ? summary.count : "–"}</td>
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => {
                                const rate = summary ? (returnMode === "band" ? summary.bandHitRate?.[h.label] ?? summary.hitRate[h.label] : summary.hitRate[h.label]) : 0;
                                return (
                                  <td key={h.label} className={`text-center px-2 py-1 ${summary ? hitRateColor(rate) : ""}`}>
                                    {summary ? pct(rate) : "–"}
                                  </td>
                                );
                              })}
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                                <td key={`avg-${h.label}`} className={`text-center px-2 py-1 ${summary ? (summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400") : ""}`}>
                                  {summary ? pctSigned(summary.avgReturn[h.label]) : "–"}
                                </td>
                              ))}
                              {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                                <td key={`pf-${h.label}`} className={`text-center px-2 py-1 ${summary ? profitFactorColor(summary.profitFactor[h.label]) : ""}`}>
                                  {summary ? (summary.profitFactor[h.label] >= 99 ? "∞" : summary.profitFactor[h.label].toFixed(2)) : "–"}
                                </td>
                              ))}
                              <td className="text-center px-2 py-1">
                                {data ? (
                                  <span className="inline-block px-1.5 py-0.5 rounded font-bold" style={{ backgroundColor: scoreColor(score), color: scoreTextColor(score) }}>
                                    {score.toFixed(0)}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground dark:text-muted-foreground/85">–</span>
                                )}
                              </td>
                              <td className="text-right px-2 py-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                {data ? (
                                  <>
                                    <Hinted id={`plot-on-charts-row-${tr.ticker}${key === "long" ? "" : "-short"}`} hint={rowPlotTitle(tr.ticker, data.cfg.config) === PLOT_TITLE ? undefined : { does: rowPlotTitle(tr.ticker, data.cfg.config) }}><button
                                      type="button"
                                      className={`${miniBtnCls} mr-1`}
                                      data-testid={`plot-on-charts-row-${tr.ticker}${key === "long" ? "" : "-short"}`}
                                      disabled={!plotOkTicker(tr.ticker) || maCrossHandoff(data.cfg.config, handoffCtx).indicators.length === 0}
                                     
                                      onClick={() => plotConfig(tr.ticker, data.cfg.config)}
                                    >
                                      <LineChartIcon className="w-3 h-3" /> Plot
                                    </button></Hinted>
                                    <Hinted id={`screen-config-row-${tr.ticker}${key === "long" ? "" : "-short"}`}><button
                                      type="button"
                                      className={miniBtnCls}
                                      data-testid={`screen-config-row-${tr.ticker}${key === "long" ? "" : "-short"}`}
                                     
                                      onClick={() => screenFromRow(tr, data, key)}
                                    >
                                      <Filter className="w-3 h-3" /> Screen
                                    </button></Hinted>
                                  </>
                                ) : null}
                              </td>
                            </tr>
                          );
                      })}
                    </tbody>
                  </table>
                </div>

                {detailTickerForExpanded &&
                  (() => {
                    const tr = scoredResults.find((s) => s.ticker === detailTickerForExpanded);
                    if (!tr) return null;
                    const sortedConfigs = [...tr.configs].sort((a: any, b: any) => (b.bestRank ?? b.bestScore) - (a.bestRank ?? a.bestScore));
                    return (
                      <div className="border border-border rounded p-3 bg-card/50 mb-4">
                        <h4 className="text-xs font-bold text-foreground mb-1">
                          {tr.ticker} — {tr.name}
                        </h4>
                        <p className="text-[9px] text-muted-foreground mb-3">{sortedConfigs.length} configurations tested — showing top results</p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {sortedConfigs.slice(0, 6).map((cfg: any, ci: number) => {
                            const bestCat = cfg._bestCategoryResult ?? cfg.categories.reduce((a: any, b: any) => (a.composite.score > b.composite.score ? a : b), cfg.categories[0]);
                            return (
                              <div key={ci} className="border border-border/50 rounded p-2">
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold text-foreground">{cfg.configLabel}</span>
                                  <span className="text-[9px] text-muted-foreground">→ {bestCat.label}</span>
                                  <span className="ml-auto inline-block px-1.5 py-0.5 rounded text-[9px] font-bold" style={{ backgroundColor: scoreColor(cfg.bestScore), color: scoreTextColor(cfg.bestScore) }}>
                                    {cfg.bestScore}
                                  </span>
                                </div>
                                {cfg.categories
                                  .filter((c: any) => c.summary.count > 0)
                                  .map((cat: any) => {
                                    const hitKey = `${tr.ticker}::${cfg.configLabel}::${cat.category}`;
                                    const hitsOpen = expandedHits.has(hitKey);
                                    const canHits = !!(cat.profiles && cat.profiles.length >= 10 && tr.priceContext);
                                    const catDir = cat.category === "golden_cross" || cat.category === "price_above" || cat.category === "combo_bull" || cat.category === "slope_up" || cat.category === "accel_up" ? "buy" : "sell";
                                    return (
                                      <div key={cat.category} className="mt-1">
                                        <div className="flex items-center gap-1 mb-0.5">
                                          <span className={`text-[9px] font-bold ${signalBadgeColor(cat.label).split(" ").filter((c: string) => c.startsWith("text-")).join(" ")}`}>{cat.label}</span>
                                          <span className="text-[8px] text-muted-foreground">{cat.summary.count} signals</span>
                                          {canHits ? (
                                            <Hinted id="ma-hit-conditions"><button data-testid="ma-hit-conditions"
                                              type="button"
                                              onClick={() => toggleHits(hitKey)}
                                              className={`ml-auto px-1.5 py-0.5 rounded text-[8px] font-bold border ${hitsOpen ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}
                                             
                                            >
                                              {hitsOpen ? "▾" : "▸"} Hit Conditions
                                            </button></Hinted>
                                          ) : null}
                                        </div>
                                        <table className="w-full text-[9px] font-mono">
                                          <thead>
                                            <tr className="text-muted-foreground">
                                              <th className="text-left px-1 py-0.5"><Hinted id="ma-col-horizon" hint={optHelp("horizon")} span><span>{optHeader("horizon")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-hit" hint={optHelp("hit")} span><span>{optHeader("hit")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-win" hint={optHelp("win")} span><span>{optHeader("win")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-avg" hint={optHelp("avg")} span><span>{optHeader("avg")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-median" hint={optHelp("median")} span><span>{optHeader("median")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-pathHigh" hint={optHelp("pathHigh")} span><span>{optHeader("pathHigh")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-pathLow" hint={optHelp("pathLow")} span><span>{optHeader("pathLow")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="ma-col-pf" hint={optHelp("pf")} span><span>{optHeader("pf")}</span></Hinted></th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {FORWARD_HORIZONS.map((h) => (
                                              <tr key={h.label}>
                                                <td className="px-1 py-0.5 text-foreground font-bold">{h.label}</td>
                                                <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.hitRate[h.label])}`}>{pct(cat.summary.hitRate[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.winRate[h.label])}`}>{pct(cat.summary.winRate[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(cat.summary.avgReturn[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.medianReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(cat.summary.medianReturn[h.label])}</td>
                                                <td className="text-center px-1 py-0.5 text-green-400">{pctSigned(cat.summary.avgPeak[h.label])}</td>
                                                <td className="text-center px-1 py-0.5 text-red-400">{pctSigned(cat.summary.avgTrough[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${profitFactorColor(cat.summary.profitFactor[h.label])}`}>{cat.summary.profitFactor[h.label] >= 99 ? "∞" : cat.summary.profitFactor[h.label].toFixed(2)}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                        {hitsOpen && tr.priceContext && cat.profiles ? (
                                          <div className="mt-2">
                                            <EvaluatorPanelLoader
                                              ticker={(tr.priceContext.mode === "pair" && tr.priceContext.pairLegA) || tr.ticker}
                                              priceContext={tr.priceContext}
                                              signals={cat.profiles}
                                              direction={catDir}
                                              title={`${cfg.configLabel} — ${cat.label}`}
                                              useBand={returnMode === "band"}
                                            />
                                          </div>
                                        ) : null}
                                      </div>
                                    );
                                  })}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
