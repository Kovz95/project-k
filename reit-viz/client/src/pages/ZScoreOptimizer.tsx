// Reconstructed from recovered-bundle/ZScoreOptimizer-Dl9PXr46.js on 2026-06-16
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useRankWorkspace, rankPresetProps } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import MetricPicker from "@/components/MetricPicker";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { yieldMain } from "@/lib/yieldMain";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import {
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
  scoreColor,
  scoreTextColor,
  hitRateColor,
  profitFactorColor,
  pct,
  pctSigned,
  FORWARD_HORIZONS,
  RETURN_BAND_PRESETS,
} from "@/lib/forwardReturns";
import type { ForwardReturnProfile, SignalSummary, CompositeScore, ReturnBand } from "@/lib/forwardReturns";
import {
  getTickers,
  getDates,
  getTickerSlim,
  metricMultiplier,
} from "@/lib/dataService";
import type { TickerMeta } from "@/lib/dataService";
import { availableDefaultPseudoMetrics } from "@/lib/defaultEarningsMetric";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { resampleWeekly, isBasketTicker } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import DateInput from "@/components/DateInput";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { e as evaluateSignals, E as EvaluatorResultPanel, H as HitConditionsPanel } from "@/components/EvaluatorPanel";
import { Button } from "@/components/ui/button";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Download, LineChart, Filter } from "lucide-react";
import { sendConfigToCharts, type HandoffIndicator, type HandoffFreq, type HandoffSeries } from "@/lib/chartIndicatorHandoff";
import "@/lib/globalUniverse";
import "@/components/ClassificationFiltersWithSource";
import "@/lib/harsi";
import "@/lib/tva";
// Engine + window sweep now live in lib/zscoreSweep.ts, shared with
// workers/zscoreSweep.worker.ts.
import {
  CANDIDATE_WINDOWS,
  CANDIDATE_D,
  standardizedSignal,
  runZscoreSweep,
  type TransformKind,
  type WindowResult,
  type ZscoreSweepPayload,
} from "@/lib/zscoreSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import "@/lib/hints/zscoreOptimizer";
import { Z_COL, Z_PLOT_ROW, Z_EXPORT_CSV, Z_MODE_UNIVERSE } from "@/lib/hints/zscoreOptimizer";
import type { Hint } from "@/lib/hints/types";
import { evalZScreenTicker, priceOnlyZSeries, metricSign, DATE_PRESETS, DEFAULT_PRESET, createDateRangeFromPreset, createDefaultDateRange, firingPass, type FiringMode, type ScreenCfg, type ZScreenSettings } from "@/lib/zscoreEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { fixedNoNegZero } from "@/lib/dataService";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

// ── Constants ──

/** Window label in the active bar frequency's units + calendar equivalent
 *  (windows are BAR counts — "21" means 21 weekly bars in weekly mode). */
function windowLabelFor(w: number, frequency: string): string {
  const unit = frequency === "weekly" ? "w" : frequency === "monthly" ? "mo" : "d";
  const months = frequency === "weekly" ? w / 4.33 : frequency === "monthly" ? w : w / 21;
  const cal = months >= 12 ? `${(months / 12).toFixed(1).replace(/\.0$/, "")}Y` : `${Math.max(1, Math.round(months))}M`;
  return `${w}${unit} (${cal})`;
}

const METRICS = [
  "close",
  "P/E LTM",
  "P/E (FY1)",
  "P/E FY2",
  "P/FFO LTM",
  "P/FFO (FY1)",
  "P/FFO FY2",
  "P/AFFO LTM",
  "P/AFFO (FY1)",
  "P/AFFO FY2",
  "P/S LTM",
  "P/S FY2",
  "EV/EBITDA LTM",
  "EV/EBITDA FY2",
  "FFO Yield LTM",
  "FFO Yield FY1",
  "FFO Yield FY2",
  "AFFO Yield LTM",
  "AFFO Yield FY1",
  "AFFO Yield FY2",
  "Dividend Yield",
  "Short Interest%",
];
// Pinned on top of the shared picker (unavailable ones are hidden there).
const ZSCORE_COMMON = [{ category: "Common", metrics: METRICS }];

// ── Index-chunk locals not available as matching shared exports (see sharedLibIssues) ──



/** Target return options (index-chunk shape: { value, label }). */
const TARGET_RETURN_OPTIONS = [
  { value: 0.02, label: "2%" },
  { value: 0.03, label: "3%" },
  { value: 0.05, label: "5%" },
  { value: 0.07, label: "7%" },
  { value: 0.1, label: "10%" },
  { value: 0.15, label: "15%" },
  { value: 0.2, label: "20%" },
];

/** Rank-by options (index-chunk shape: value/label/key{metric,horizon}). */
const RANK_METRIC_LABELS: Record<string, string> = {
  composite: "Composite Score",
  hitRate: "Hit Rate",
  bandHitRate: "Band Hit Rate",
  avgReturn: "Avg Return",
  profitFactor: "Profit Factor",
  returnRiskRatio: "Return/Risk",
  winRate: "Win Rate",
  count: "Signal Count",
};
interface RankKey { metric: string; horizon?: string }
const RANK_BY_OPTIONS: { value: string; label: string; key: RankKey }[] = (() => {
  const out: { value: string; label: string; key: RankKey }[] = [];
  out.push({ value: "composite", label: RANK_METRIC_LABELS.composite, key: { metric: "composite" } });
  out.push({ value: "count", label: RANK_METRIC_LABELS.count, key: { metric: "count" } });
  const metrics = ["hitRate", "bandHitRate", "avgReturn", "profitFactor", "returnRiskRatio", "winRate"];
  for (const m of metrics) {
    for (const { label } of FORWARD_HORIZONS) {
      out.push({ value: `${m}@${label}`, label: `${RANK_METRIC_LABELS[m]} @ ${label}`, key: { metric: m, horizon: label } });
    }
  }
  return out;
})();
function getScoreWeights(value: string): RankKey {
  if (value === "composite") return { metric: "composite" };
  if (value === "count") return { metric: "count" };
  const [metric, horizon] = value.split("@");
  return { metric, horizon };
}
function scoreSignalStat(summary: SignalSummary, compositeScore: number, direction: "buy" | "sell", key: RankKey): number {
  if (key.metric === "composite") return compositeScore;
  if (key.metric === "count") return summary.count;
  const h = key.horizon as keyof SignalSummary["hitRate"];
  switch (key.metric) {
    case "hitRate": return summary.hitRate[h] ?? 0;
    case "bandHitRate": return summary.bandHitRate[h] ?? 0;
    case "avgReturn": return direction === "buy" ? (summary.avgReturn[h] ?? 0) : -(summary.avgReturn[h] ?? 0);
    case "profitFactor": {
      const v = summary.profitFactor[h];
      return Number.isFinite(v) ? v : 0;
    }
    case "returnRiskRatio": {
      const v = summary.returnRiskRatio[h];
      return Number.isFinite(v) ? v : 0;
    }
    case "winRate": return summary.winRate[h] ?? 0;
  }
  return 0;
}

// ── Research → Charts hand-off (docs/screeners-optimizers-merge-plan.md §8.3)
// + "Screen this config" / firing filter (§8.2) ──

const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";

const TRANSFORM_LABELS: Record<string, string> = {
  none: "Z-Score", robustz: "Robust-Z", minmax: "Min-Max", pctile: "Percentile", pctspread: "Pctile Spread",
  winsorz: "Winsorized-Z", iqrpos: "IQR Position", rankroc: "Rank RoC", pctldisp: "Pctile Dispersion→Z",
  fracdiff: "Frac-Diff→Z", detrend: "Detrend→Z",
};

/** Optimizer transform → Charts registry id (all compute on the PRICE series on Charts). */
const Z_TRANSFORM_REGISTRY_ID: Record<string, string> = {
  none: "zscore", robustz: "robustz", minmax: "minmax", pctile: "pctrank", pctspread: "pctldisp",
  winsorz: "winsorz", iqrpos: "iqrpos", rankroc: "rankroc", pctldisp: "pctldisp", fracdiff: "fracdiff", detrend: "regresid",
};

function zHandoffFreq(frequency: string): HandoffFreq | undefined {
  if (frequency.startsWith("weekly")) return "weekly";
  if (frequency.startsWith("monthly")) return "monthly";
  return undefined;
}

function zHandoffIndicators(transform: TransformKind, windowIn: number, d: number | undefined, frequency: string): HandoffIndicator[] {
  const freq = zHandoffFreq(frequency);
  // W/D + M/D windows are DAILY bars (the coarse series is expanded onto daily); Charts
  // computes on weekly / monthly bars, so convert (a 60-day window = 12 weeks, not 60 weeks).
  const window = frequency.endsWith("_on_daily")
    ? Math.max(2, Math.round(windowIn / (frequency === "monthly_on_daily" ? 21 : 5)))
    : windowIn;
  const id = Z_TRANSFORM_REGISTRY_ID[transform] ?? "zscore";
  const withFreq = (ind: HandoffIndicator): HandoffIndicator => (freq ? { ...ind, freq } : ind);
  if (id === "fracdiff") {
    // Optimizer: frac-diff the metric, then rolling z — Charts draws both pieces.
    return [withFreq({ kind: "registry", id: "fracdiff", params: { d: d ?? 0.4 } }), withFreq({ kind: "registry", id: "zscore", params: { window } })];
  }
  const params: Record<string, number> = { window };
  if (transform === "pctspread") { params.hiPct = 80; params.loPct = 20; }
  return [withFreq({ kind: "registry", id, params })];
}


interface ScreenRow {
  ticker: string;
  count: number;
  lastDate: string | null;
  barsSince: number | null;
  lastBar: string;
  hit: number | null;
  avg: number | null;
  signals: { date: string }[];
}
interface ScreenMeta { label: string; scope: string; total: number; cfg: ScreenCfg; metric: string; frequency: string }
const Z_SCREEN_COLUMNS: FilterColumn<ScreenRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "lastDate", type: "date", label: "Last signal", get: (r) => r.lastDate },
  { key: "barsSince", type: "num", label: optFilterLabel("barsSince"), get: (r) => r.barsSince },
  { key: "count", type: "num", label: optFilterLabel("signals"), get: (r) => r.count },
  { key: "hit", type: "num", label: optFilterLabel("hit", { h: "3M" }), get: (r) => (r.hit == null ? null : r.hit * 100) },
  { key: "avg", type: "num", label: optFilterLabel("avg", { h: "3M" }), get: (r) => r.avg ?? null }, // kernel avg is already percent
];

// ── Types ──

interface PriceContext {
  prices: number[];
  highs: number[];
  lows: number[];
  volumes: null;
  dates: string[];
  globalIndices: number[];
  benchmarkPrices: null;
  mode: "single" | "pair";
  pairLegA?: string;
  pairLegB?: string;
}


interface TickerResult {
  ticker: string;
  name: string;
  results: WindowResult[];
  bestWindow: number;
  bestD?: number;
  bestScore: number;
  priceContext?: PriceContext;
}


// ── Component ──

export default function ZScoreOptimizer() {
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const [selectedMetric, setSelectedMetric] = useState("P/FFO LTM");
  // Optional source pre-transform applied before the rolling z-score. "fracdiff"
  // fractionally-differences the metric (co-sweeping CANDIDATE_D in the sweep;
  // a single evalFracDiffD in Evaluate).
  const [transform, setTransform] = useState<TransformKind>("none");
  const [evalFracDiffD, setEvalFracDiffD] = useState(0.4);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [mode, setMode] = useState<string>("single");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState("zscore-basket-mode", "stocks");
  const { baskets } = useBaskets();
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [buyThreshold, setBuyThreshold] = useState(-2);
  const [sellThreshold, setSellThreshold] = useState(2);
  const [returnMode, setReturnMode] = useState<"threshold" | "band">("threshold");
  const [signalType, setSignalType] = useState<"breakout" | "reversion" | "both">("breakout");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.05);
  const [bandMax, setBandMax] = useState(0.1);
  const [datePreset, setDatePreset] = useState("10y");
  const [dateRange, setDateRange] = useState(() => createDefaultDateRange());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<TickerResult>("zscore:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as TickerResult[]);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"bestScore" | "ticker">("bestScore");
  const [rankBy, setRankBy] = useState("composite");
  // Window-matrix column sort (declared here so the workspace save can carry it).
  const [matrixSort, setMatrixSort] = useState<{ key: number | "ticker"; asc: boolean } | null>(null);
  const scoreWeights = useMemo(() => getScoreWeights(rankBy), [rankBy]);
  const [hitConditionsOpen, setHitConditionsOpen] = useState<Set<string>>(new Set());
  useExpandedSync("z-hit-conditions", hitConditionsOpen, setHitConditionsOpen);
  const toggleHitConditions = useCallback((key: string) => {
    setHitConditionsOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const abortRef = useRef(false);
  const restoredTickerRef = useRef(false);
  const [activeTab, setActiveTab] = useState<"optimize" | "evaluate">("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("zscore:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<PriceContext | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalSignalType, setEvalSignalType] = useState<"breakout" | "reversion" | "both">("breakout");
  const [evalWindow, setEvalWindow] = useState(63);
  const [evalThreshold, setEvalThreshold] = useState(2);
  const [evalHold, setEvalHold] = useState(0);

  const { universeTickers: universeSet, isFiltered } = useUniverse();
  const tickers = useMemo(
    () => (universeSet ? allTickers.filter((t) => universeSet.has(t.ticker)) : allTickers),
    [allTickers, universeSet]
  );
  const classFilter = useOptimizerClassFilter(tickers, mode === "universe", "zs-clf");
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
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const filteredTickers = pinnedUniverse;
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: mode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  // Price-only names have no multiples, so Global starts on close. Back in
  // Workbook the metric this replaced returns.
  const autoMetricRef = useRef<string | null>(null);
  useEffect(() => {
    if (classFilter.isGlobal) {
      if (selectedMetric === "P/FFO LTM") {
        autoMetricRef.current = selectedMetric;
        setSelectedMetric("close");
      }
    } else if (autoMetricRef.current) {
      if (selectedMetric === "close") setSelectedMetric(autoMetricRef.current);
      autoMetricRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classFilter.isGlobal]);
  const pairComboPicker = usePairComboPicker(allTickers, mode === "pairCombo", "zs-pc");
  const { frequency, setFrequency, frequencyUI } = useFrequency("zs", "daily", running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs.
    mode === "pair" || mode === "pairCombo" ? ["daily"] : undefined);
  const freqKey = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

  // Default pseudo-metrics on top of the metric picker — availability-probed
  // against the universe so a data-less default isn't offered.
  const defaultMetricOptions = useMemo(() => availableDefaultPseudoMetrics(allTickers as any[]), [allTickers]);

  useEffect(() => {
    getTickers().then((t) => {
      setAllTickers(t);
      if (t.length > 0 && !restoredTickerRef.current) setSelectedTicker(t[0].ticker);
      if (t.length > 0) {
        setPairTickerA((a) => a || t[0].ticker);
        setPairTickerB((a) => a || (t[1]?.ticker ?? t[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (tickers.length > 0 && selectedTicker && allTickers.some((t) => t.ticker === selectedTicker) && !tickers.find((t) => t.ticker === selectedTicker)) {
      setSelectedTicker(tickers[0].ticker);
    }
  }, [tickers, selectedTicker, allTickers]);

  // ── Run optimizer ──
  const runOptimizer = useCallback(async () => {
    setRunning(true);
    setResults([]);
    abortRef.current = false;
    const globalDates = await getDates();

    let tickerList: Array<{ ticker: string; name: string; pairA?: string; pairB?: string }>;
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) { setRunning(false); return; }
      tickerList = [{ ticker: `${pairTickerA}/${pairTickerB}`, name: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) { setRunning(false); return; }
      tickerList = pairComboPicker.pairs.map((p: any) => ({ ticker: p.label, name: p.label, pairA: p.a, pairB: p.b }));
    } else if (mode === "single") {
      tickerList = tickers.filter((t) => t.ticker === selectedTicker) as any;
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) { setRunning(false); return; }
        const bkt = buildBasketOhlc(basketTickers, baskets);
        tickerList = [{ ticker: `BASKET:${bkt.name}`, name: `BASKET:${bkt.name}` }];
      } else {
        tickerList = basketTickers.map((t) => tickers.find((m) => m.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t }) as any;
      }
    } else {
      tickerList = filteredTickers as any;
    }
    if (tickerList.length === 0) { setRunning(false); return; }

    setProgress({ current: 0, total: tickerList.length });
    const basketObj = mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;
    const band = returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null;

    // Window sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep
    // the results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/zscoreSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (TickerResult | null)[] = new Array(tickerList.length).fill(null);
    let completed = 0;
    const flush = () => setResults(slots.filter((r): r is TickerResult => r != null));

    const runItem = async (si: number) => {
      const item = tickerList[si];
      try {
        let allIndices: number[];
        let metricVals: number[];
        let priceVals: number[];
        let alignedDates: string[];
        const own = mode === "pair" || mode === "pairCombo" || basketObj ? null : await priceOnlyZSeries(item.ticker, selectedMetric, dateRange).catch(() => null);

        if (mode === "pair" || mode === "pairCombo") {
          const legA = mode === "pairCombo" ? item.pairA! : pairTickerA;
          const legB = mode === "pairCombo" ? item.pairB! : pairTickerB;
          const ratio = await getYahooPairsRatio(legA, legB, globalDates);
          if (!ratio || ratio.indices.length < 50) return;
          allIndices = ratio.indices.slice();
          priceVals = ratio.prices.slice();
          metricVals = ratio.prices.slice();
          alignedDates = allIndices.map((z: number) => globalDates[z] || "");
        } else if (basketObj) {
          const ohlc = await getBasketOhlc(basketObj, dateRange);
          if (!ohlc || ohlc.closes.length < 252) return;
          const dmap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
          allIndices = [];
          priceVals = [];
          for (let i = 0; i < ohlc.priceDates.length; i++) {
            const gi = dmap.get(ohlc.priceDates[i]) ?? -1;
            if (gi >= 0) { allIndices.push(gi); priceVals.push(ohlc.closes[i]); }
          }
          metricVals = priceVals.slice();
          alignedDates = allIndices.map((i) => globalDates[i] || "");
          if (allIndices.length < 50) return;
        } else if (own) {
          allIndices = own.indices;
          metricVals = own.metricVals;
          priceVals = own.priceVals;
          alignedDates = own.dates;
        } else {
          const raw = await getTickerSlim(item.ticker, [selectedMetric]);
          const mult = metricMultiplier(selectedMetric);
          const sign = metricSign(selectedMetric);
          const metricPairs = raw[selectedMetric];
          if (!metricPairs || metricPairs.length === 0) return;
          const metricMap = new Map<number, number>();
          for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
          const ohlcRaw = await fetchTickerOHLCV(item.ticker);
          const ohlc = sliceDateRange(ohlcRaw, dateRange);
          if (!ohlc || ohlc.adjCloses.length < 252) return;
          const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
          const dmap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
          allIndices = [];
          metricVals = [];
          priceVals = [];
          for (let i = 0; i < ohlc.adjCloses.length; i++) {
            const gi = dmap.get(ohlcDates[i]);
            if (gi != null && gi >= 0 && metricMap.has(gi)) {
              allIndices.push(gi);
              metricVals.push(metricMap.get(gi)!);
              priceVals.push(ohlc.adjCloses[i]);
            }
          }
          if (allIndices.length < 50) return;
          alignedDates = allIndices.map((i) => globalDates[i] || "");
        }

        const effFreq = mode === "pair" || mode === "pairCombo" ? "daily" : freqKey;
        const resampled = resampleWeekly({ dates: alignedDates, closes: priceVals, adjCloses: priceVals }, effFreq);

        let metricSeries: number[];
        let priceSeries: number[];
        const effFrequency = mode === "pair" || mode === "pairCombo" ? "daily" : frequency;
        if (effFreq === "weekly" || effFreq === "monthly") {
          metricSeries = resampled.dailyIndexMap.map((c: number) => metricVals[c]);
          priceSeries = resampled.adjCloses;
        } else if (effFrequency.endsWith("_on_daily") || effFrequency === "monthly_on_daily") {
          const wk = weeklyDownsamplePrices(metricVals, alignedDates, effFrequency === "monthly_on_daily" ? "monthly" : undefined);
          metricSeries = expandWeeklyToDaily(wk.prices, wk.weekIndex, metricVals.length).map((w) => (Number.isNaN(w) ? metricVals[0] : w));
          priceSeries = priceVals;
        } else {
          metricSeries = metricVals;
          priceSeries = priceVals;
        }

        const minBars = effFreq === "weekly" ? 52 : effFreq === "monthly" ? 24 : 252;
        if (metricSeries.length < minBars) return;
        const weeklyCloses = effFreq === "weekly" || effFreq === "monthly" ? priceVals : undefined;
        const weeklyResult = effFreq === "weekly" || effFreq === "monthly" ? resampled : undefined;

        const payload: ZscoreSweepPayload = { metricSeries, priceSeries, buyThreshold, sellThreshold, targetReturn, band, signalType, weeklyCloses, weeklyResult, transform };
        const windowResults = (await sweepPool.run<WindowResult[]>(
          { type: "run", payload },
          () => runZscoreSweep(payload),
        )) ?? [];
        if (windowResults.length === 0) return;

        const best = windowResults.reduce((a, b) => (a.compositeScore > b.compositeScore ? a : b));
        // Drop per-bar profiles for non-best windows to keep persisted state small.
        for (const wr of windowResults) {
          if (wr.window !== best.window) {
            wr.buyProfiles = undefined;
            wr.sellProfiles = undefined;
            wr.buyRevProfiles = undefined;
            wr.sellRevProfiles = undefined;
          }
        }

        const ctxDates = alignedDates;
        const priceContext: PriceContext = {
          prices: priceVals,
          highs: priceVals.slice(),
          lows: priceVals.slice(),
          volumes: null,
          dates: ctxDates,
          globalIndices: allIndices.slice(),
          benchmarkPrices: null,
          mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
          pairLegA: mode === "pairCombo" ? item.pairA : mode === "pair" ? pairTickerA : undefined,
          pairLegB: mode === "pairCombo" ? item.pairB : mode === "pair" ? pairTickerB : undefined,
        };

        slots[si] = {
          ticker: item.ticker,
          name: item.name,
          results: windowResults,
          bestWindow: best.window,
          bestD: best.d,
          bestScore: best.compositeScore,
          priceContext,
        };
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickerList.length });
        if (completed % 5 === 0 || completed === tickerList.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickerList.length) }, async () => {
        while (nextIdx < tickerList.length && !abortRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    persistResults(slots.filter(Boolean) as any);
    setRunning(false);
  }, [tickers, selectedTicker, pairTickerA, pairTickerB, basketTickers, selectedMetric, transform, mode, buyThreshold, sellThreshold, targetReturn, returnMode, bandMin, bandMax, signalType, frequency, freqKey, dateRange, pairComboPicker.pairs, basketMode, baskets, filteredTickers]);
  useOptimizerRunAll(runOptimizer); // unified /optimizers "Run selected" fan-out

  // ── Evaluate ──
  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceContext(null);
    try {
      const globalDates = await getDates();
      const evalTickerStr = mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
      if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) { setEvaluating(false); return; }
      if (!evalTickerStr && mode !== "pair" && mode !== "basket") { setEvaluating(false); return; }

      let indices: number[];
      let metricVals: number[];
      let priceVals: number[];
      let dates: string[];

      if (mode === "pair") {
        const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
        if (!ratio || ratio.indices.length < 50) { setEvaluating(false); return; }
        indices = ratio.indices.slice();
        priceVals = ratio.prices.slice();
        metricVals = ratio.prices.slice();
        dates = indices.map((g: number) => globalDates[g] || "");
      } else if (mode === "basket") {
        if (basketTickers.length === 0) { setEvaluating(false); return; }
        if (basketMode === "combined") {
          const bkt = buildBasketOhlc(basketTickers, baskets);
          const ohlc = await getBasketOhlc(bkt, dateRange);
          if (!ohlc || ohlc.closes.length < 252) { setEvaluating(false); return; }
          const dmap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
          indices = [];
          priceVals = [];
          for (let i = 0; i < ohlc.priceDates.length; i++) {
            const gi = dmap.get(ohlc.priceDates[i]) ?? -1;
            if (gi >= 0) { indices.push(gi); priceVals.push(ohlc.closes[i]); }
          }
          metricVals = priceVals.slice();
          dates = indices.map((i) => globalDates[i] || "");
          if (indices.length < 50) { setEvaluating(false); return; }
        } else {
          const t = basketTickers[0];
          if (!t) { setEvaluating(false); return; }
          const own = await priceOnlyZSeries(t, selectedMetric, dateRange).catch(() => null);
          if (own) {
            ({ indices, metricVals, priceVals, dates } = own);
          } else {
          const raw = await getTickerSlim(t, [selectedMetric]);
          const mult = metricMultiplier(selectedMetric);
          const sign = metricSign(selectedMetric);
          const metricPairs = raw[selectedMetric];
          if (!metricPairs || metricPairs.length === 0) { setEvaluating(false); return; }
          const metricMap = new Map<number, number>();
          for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
          let ohlcRaw;
          try { ohlcRaw = await fetchTickerOHLCV(t); } catch { setEvaluating(false); return; }
          const ohlc = sliceDateRange(ohlcRaw, dateRange);
          if (!ohlc || ohlc.adjCloses.length < 252) { setEvaluating(false); return; }
          const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
          const dmap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
          indices = [];
          metricVals = [];
          priceVals = [];
          for (let i = 0; i < ohlc.adjCloses.length; i++) {
            const gi = dmap.get(ohlcDates[i]);
            if (gi != null && gi >= 0 && metricMap.has(gi)) {
              indices.push(gi); metricVals.push(metricMap.get(gi)!); priceVals.push(ohlc.adjCloses[i]);
            }
          }
          if (indices.length < 50) { setEvaluating(false); return; }
          dates = indices.map((i) => globalDates[i] || "");
          }
        }
      } else {
        const t = mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
        if (!t) { setEvaluating(false); return; }
        const own = await priceOnlyZSeries(t, selectedMetric, dateRange).catch(() => null);
        if (own) {
          ({ indices, metricVals, priceVals, dates } = own);
        } else {
        const raw = await getTickerSlim(t, [selectedMetric]);
        const mult = metricMultiplier(selectedMetric);
        const sign = metricSign(selectedMetric);
        const metricPairs = raw[selectedMetric];
        if (!metricPairs || metricPairs.length === 0) { setEvaluating(false); return; }
        const metricMap = new Map<number, number>();
        for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
        let ohlcRaw;
        try { ohlcRaw = await fetchTickerOHLCV(t); } catch { setEvaluating(false); return; }
        const ohlc = sliceDateRange(ohlcRaw, dateRange);
        if (!ohlc || ohlc.adjCloses.length < 252) { setEvaluating(false); return; }
        const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
        const dmap = new Map<string, number>();
        for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
        indices = [];
        metricVals = [];
        priceVals = [];
        for (let i = 0; i < ohlc.adjCloses.length; i++) {
          const gi = dmap.get(ohlcDates[i]);
          if (gi != null && gi >= 0 && metricMap.has(gi)) {
            indices.push(gi); metricVals.push(metricMap.get(gi)!); priceVals.push(ohlc.adjCloses[i]);
          }
        }
        if (indices.length < 50) { setEvaluating(false); return; }
        dates = indices.map((i) => globalDates[i] || "");
        }
      }

      // Apply the frequency toggle (grid parity — Evaluate previously ignored
      // it and always ran on daily bars regardless of the D/W/M/W-D setting).
      const effEvalFreq = mode === "pair" ? "daily" : freqKey;
      if (effEvalFreq === "weekly" || effEvalFreq === "monthly") {
        const ds = resampleWeekly({ dates, closes: priceVals, adjCloses: priceVals }, effEvalFreq);
        if ((ds.closes as number[]).length < (effEvalFreq === "monthly" ? 24 : 52)) { setEvaluating(false); return; }
        const map = ds.dailyIndexMap as unknown as number[];
        metricVals = map.map((di) => metricVals[di]);
        indices = map.map((di) => indices[di]);
        priceVals = ds.closes as number[];
        dates = ds.dates as string[];
      } else if (mode !== "pair" && (frequency.endsWith("_on_daily") || frequency === "monthly_on_daily")) {
        const wk = weeklyDownsamplePrices(metricVals, dates, frequency === "monthly_on_daily" ? "monthly" : undefined);
        metricVals = expandWeeklyToDaily(wk.prices, wk.weekIndex, metricVals.length).map((w) => (Number.isNaN(w) ? metricVals[0] : w));
      }
      const zScores = standardizedSignal(metricVals, evalWindow, transform, evalFracDiffD);
      const doBreakout = evalSignalType === "breakout" || evalSignalType === "both";
      const doReversion = evalSignalType === "reversion" || evalSignalType === "both";
      const direction = evalSide === "long" ? "buy" : "sell";
      const buyIdx: number[] = [];
      const sellIdx: number[] = [];
      const lo = -Math.abs(evalThreshold);
      const hi = Math.abs(evalThreshold);
      let prevZ: number | null = null;
      for (let i = 0; i < zScores.length; i++) {
        const z = zScores[i];
        if (z === null) { prevZ = null; continue; }
        if (prevZ !== null) {
          if (doBreakout && prevZ >= lo && z < lo) buyIdx.push(i);
          if (doBreakout && prevZ <= hi && z > hi) sellIdx.push(i);
          if (doReversion && prevZ < lo && z >= lo) buyIdx.push(i);
          if (doReversion && prevZ > hi && z <= hi) sellIdx.push(i);
        }
        prevZ = z;
      }
      const signalIndices = (direction === "buy" ? buyIdx : sellIdx).sort((a, b) => a - b);
      const result = evaluateSignals(priceVals, dates, signalIndices, evalSide, targetReturn, evalHold, undefined, "3M",
        effEvalFreq === "weekly" || effEvalFreq === "monthly" ? effEvalFreq : null); // horizons stay calendar time on weekly / monthly bars
      setEvalResult(result);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: priceVals,
        highs: priceVals.slice(),
        lows: priceVals.slice(),
        volumes: null,
        dates,
        globalIndices: indices.slice(),
        benchmarkPrices: null,
        mode: mode === "pair" ? "pair" : "single",
        pairLegA: mode === "pair" ? pairTickerA : undefined,
        pairLegB: mode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [mode, selectedTicker, pairTickerA, pairTickerB, tickers, selectedMetric, transform, evalFracDiffD, evalSignalType, evalWindow, evalThreshold, evalSide, targetReturn, evalHold, dateRange, basketTickers, basketMode, baskets, frequency, freqKey]);

  const evalLabel = useMemo(() => {
    const t = `±${Math.abs(evalThreshold).toFixed(1)}σ`;
    return `ZScore ${evalWindow}d ${evalSignalType} ${t} [${evalSide}]`;
  }, [evalWindow, evalSignalType, evalThreshold, evalSide]);

  const evalTickerLabel = useMemo(
    () => (mode === "pair" ? `${pairTickerA || "A"}/${pairTickerB || "B"}` : mode === "single" ? selectedTicker || "—" : tickers[0]?.ticker || "—"),
    [mode, pairTickerA, pairTickerB, selectedTicker, tickers]
  );

  // ── Research → Charts hand-off + Screen this config (§8.2 / §8.3) ──
  // Firing filter + the last screen run persist (small) so they survive the
  // Charts round-trip; the screen itself is a one-config evaluation over the
  // current scope (universe / basket stocks / single) — Evaluate is
  // single-ticker, and the sweep engine has no config-list entry point.
  const [firingMode, setFiringMode] = usePersistedState<FiringMode>("zscore:firing-mode", "all");
  const [firingN, setFiringN] = usePersistedState<number>("zscore:firing-n", 5);
  const [screenRows, setScreenRows] = usePersistedState<ScreenRow[] | null>("zscore:screenRows", null);
  const [screenMeta, setScreenMeta] = usePersistedState<ScreenMeta | null>("zscore:screenMeta", null);
  const [screening, setScreening] = useState(false);
  const [screenProgress, setScreenProgress] = useState({ current: 0, total: 0 });
  const screeningRef = useRef(false);

  /** Single-ticker Evaluate target (null for pair / combined basket). */
  const evalTicker = useMemo(() => {
    if (mode === "pair" || mode === "pairCombo") return null;
    if (mode === "basket") return basketMode === "combined" ? null : basketTickers[0] ?? null;
    const t = mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
    return t && !isBasketTicker(t) ? t : null;
  }, [mode, basketMode, basketTickers, selectedTicker, tickers]);

  /** Tickers the Screen runs over — the page's current universe/basket selection. */
  const screenScope = useMemo((): { tickers: string[]; label: string } | null => {
    if (mode === "universe") return { tickers: filteredTickers.map((t: any) => t.ticker), label: `universe (${filteredTickers.length})` };
    if (mode === "basket" && basketMode === "stocks") return basketTickers.length ? { tickers: basketTickers, label: `basket (${basketTickers.length})` } : null;
    if (mode === "single" && selectedTicker && !isBasketTicker(selectedTicker)) return { tickers: [selectedTicker], label: selectedTicker };
    return null;
  }, [mode, basketMode, basketTickers, selectedTicker, filteredTickers]);

  const zConfigLabel = useCallback((window: number, d: number | undefined, threshold: number, sigType: string, side: string) =>
    `${TRANSFORM_LABELS[transform] ?? transform} ${windowLabelFor(window, frequency)}${d != null ? ` d=${d}` : ""} ${sigType} ±${Math.abs(threshold).toFixed(1)}σ [${side}] on ${selectedMetric}`,
    [transform, frequency, selectedMetric]);

  const zScreenSettings = useMemo((): ZScreenSettings => ({ selectedMetric, dateRange, freqKey, frequency: frequency as string }), [selectedMetric, dateRange, freqKey, frequency]);
  const evalOneTicker = useCallback((t: string, globalDates: string[], cfg: ScreenCfg) => evalZScreenTicker(t, globalDates, cfg, zScreenSettings), [zScreenSettings]);

  const runScreen = useCallback(async (cfg: ScreenCfg, scope: { tickers: string[]; label: string }) => {
    if (screeningRef.current) return;
    screeningRef.current = true;
    setScreening(true);
    setScreenRows(null);
    setScreenMeta({ label: zConfigLabel(cfg.window, cfg.transform === "fracdiff" ? cfg.fracDiffD : undefined, cfg.threshold, cfg.signalType, cfg.side), scope: scope.label, total: scope.tickers.length, cfg, metric: selectedMetric, frequency });
    setScreenProgress({ current: 0, total: scope.tickers.length });
    const rows: ScreenRow[] = [];
    try {
      const globalDates = await getDates();
      let next = 0;
      let done = 0;
      const lane = async () => {
        while (next < scope.tickers.length) {
          const t = scope.tickers[next++];
          try {
            const r = await evalOneTicker(t, globalDates, cfg);
            if (r) {
              const lastBar = r.dates[r.dates.length - 1] ?? "";
              if (r.signalIndices.length > 0) {
                const bt = evaluateSignals(r.prices, r.dates, r.signalIndices, cfg.side, targetReturn, evalHold, undefined, "3M",
                  freqKey === "weekly" || freqKey === "monthly" ? freqKey : null); // horizons stay calendar time on weekly / monthly bars
                const lastIdx = r.signalIndices[r.signalIndices.length - 1];
                const h3 = bt.rows.find((x: any) => x.horizon === "3M");
                rows.push({ ticker: t, count: bt.signalCount, lastDate: r.dates[lastIdx] ?? null, barsSince: r.dates.length - 1 - lastIdx, lastBar, hit: h3?.hitRate ?? null, avg: h3?.avgReturn ?? null, signals: bt.signals.slice(-100).map((s: any) => ({ date: s.date })) });
              } else {
                rows.push({ ticker: t, count: 0, lastDate: null, barsSince: null, lastBar, hit: null, avg: null, signals: [] });
              }
            }
          } catch {}
          finally {
            done++;
            setScreenProgress({ current: done, total: scope.tickers.length });
          }
          await yieldMain();
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, scope.tickers.length) }, lane));
    } finally {
      rows.sort((a, b) => {
        const ba = a.barsSince ?? Infinity, bb = b.barsSince ?? Infinity;
        return ba !== bb ? ba - bb : a.ticker.localeCompare(b.ticker);
      });
      setScreenRows(rows);
      setScreening(false);
      screeningRef.current = false;
    }
  }, [evalOneTicker, targetReturn, evalHold, zConfigLabel, selectedMetric, frequency, setScreenRows, setScreenMeta]);

  const currentEvalCfg = useMemo((): ScreenCfg => ({ window: evalWindow, threshold: evalThreshold, signalType: evalSignalType, side: evalSide, transform, fracDiffD: evalFracDiffD }), [evalWindow, evalThreshold, evalSignalType, evalSide, transform, evalFracDiffD]);

  /** The series the z-score ran on: the selected metric for a single ticker;
   *  pair rows (A/B) run on the price ratio and combined baskets on price, which
   *  sendConfigToCharts infers from the ticker. */
  const zSeries = (ticker: string, metric: string): HandoffSeries | undefined =>
    ticker.includes("/") || ticker.startsWith("BASKET:") || metric === "close" ? undefined : { kind: "metric", metric };

  const handlePlotRow = useCallback((e: { ticker: string; bestWindow: number; bestD?: number }) => {
    sendConfigToCharts({
      ticker: e.ticker,
      series: zSeries(e.ticker, selectedMetric),
      label: zConfigLabel(e.bestWindow, e.bestD, Math.abs(buyThreshold), signalType, "buy/sell"),
      source: "research:z",
      indicators: zHandoffIndicators(transform, e.bestWindow, e.bestD, frequency),
    });
  }, [zConfigLabel, buyThreshold, signalType, transform, frequency, selectedMetric]);

  /** Copy the row's best config into Evaluate, switch to that tab, screen the current scope. */
  const handleScreenRow = useCallback((e: { ticker: string; bestWindow: number; bestD?: number; results: WindowResult[] }) => {
    if (!screenScope) return;
    const wr = e.results.find((r) => r.window === e.bestWindow);
    const side: "long" | "short" = wr && wr.sellComposite.score > wr.buyComposite.score ? "short" : "long";
    const threshold = Math.abs(side === "long" ? buyThreshold : sellThreshold) || 2;
    const cfg: ScreenCfg = { window: e.bestWindow, threshold, signalType, side, transform, fracDiffD: e.bestD ?? evalFracDiffD };
    setEvalWindow(cfg.window);
    setEvalThreshold(threshold);
    setEvalSignalType(signalType);
    setEvalSide(side);
    if (e.bestD != null) setEvalFracDiffD(e.bestD);
    setActiveTab("evaluate");
    void runScreen(cfg, screenScope);
  }, [screenScope, buyThreshold, sellThreshold, signalType, transform, evalFracDiffD, runScreen]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalTicker, evalWindow, transform, evalFracDiffD, evalThreshold, evalSignalType, evalSide, frequency]),
    [evalTicker, evalWindow, transform, evalFracDiffD, evalThreshold, evalSignalType, evalSide, frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const handlePlotEval = useCallback(() => {
    if (!evalTicker || !evalResult || evalPlotStale) return;
    const label = zConfigLabel(evalWindow, transform === "fracdiff" ? evalFracDiffD : undefined, evalThreshold, evalSignalType, evalSide);
    const dir = evalSide === "long" ? "up" : "down";
    sendConfigToCharts({
      ticker: evalTicker,
      series: zSeries(evalTicker, selectedMetric),
      label,
      source: "research:z",
      indicators: zHandoffIndicators(transform, evalWindow, transform === "fracdiff" ? evalFracDiffD : undefined, frequency),
      signals: ((evalResult.signals ?? []) as any[]).filter((s) => s?.date).map((s) => ({ date: s.date, direction: dir, label })),
    });
  }, [evalTicker, evalResult, evalPlotStale, zConfigLabel, evalWindow, transform, evalFracDiffD, evalThreshold, evalSignalType, evalSide, frequency, selectedMetric]);

  const handlePlotScreenRow = useCallback((row: ScreenRow) => {
    if (!screenMeta) return;
    const { cfg } = screenMeta;
    const dir = cfg.side === "long" ? "up" : "down";
    sendConfigToCharts({
      ticker: row.ticker,
      series: zSeries(row.ticker, screenMeta.metric),
      label: screenMeta.label,
      source: "research:z",
      indicators: zHandoffIndicators(cfg.transform, cfg.window, cfg.transform === "fracdiff" ? cfg.fracDiffD : undefined, screenMeta.frequency),
      signals: row.signals.map((s) => ({ date: s.date, direction: dir, label: screenMeta.label })),
    });
  }, [screenMeta]);

  /** Bars since the single-ticker Evaluate result's last signal (needs the in-memory price context). */
  const evalBarsSince = useMemo(() => {
    if (!evalResult?.lastSignalDate || !evalPriceContext) return null;
    const idx = evalPriceContext.dates.lastIndexOf(evalResult.lastSignalDate);
    return idx >= 0 ? evalPriceContext.dates.length - 1 - idx : null;
  }, [evalResult, evalPriceContext]);

  const firingRowsBase = useMemo(() => (screenRows ?? []).filter((r) => firingPass(r.barsSince, firingMode, firingN)), [screenRows, firingMode, firingN]);

  // ── Column filters ──
  // Screen table (Evaluate view)
  const cfScreen = useColumnFilters<ScreenRow>(Z_SCREEN_COLUMNS, { persistKey: "zscore-screen" });
  const firingRows = useMemo(() => cfScreen.apply(firingRowsBase), [cfScreen.apply, firingRowsBase]);
  // Results-by-ticker list (universe mode header strip)
  const resultColumns = useMemo<FilterColumn<TickerResult>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (e) => e.ticker },
    { key: "name", type: "text", label: "Name", get: (e) => e.name },
    { key: "bestWindow", type: "text", label: "Best window", get: (e) => `${windowLabelFor(e.bestWindow, frequency)}${e.bestD != null ? ` · d=${e.bestD}` : ""}` },
    { key: "bestScore", type: "num", label: optFilterLabel("score"), get: (e) => e.bestScore },
  ], [frequency]);
  const cfResults = useColumnFilters<TickerResult>(resultColumns, { persistKey: "zscore-results" });
  // Composite-score heatmap (universe mode): one numeric column per window
  const heatmapWindows = useMemo(() => {
    const ws = new Set<number>();
    for (const r of results) for (const wr of r.results) ws.add(wr.window);
    return Array.from(ws).sort((a, b) => a - b);
  }, [results]);
  const heatmapBestLabel = useMemo(() => new Map(results.map((r) => [r.ticker, windowLabelFor(r.bestWindow, frequency)])), [results, frequency]);
  const heatmapColumns = useMemo<FilterColumn<{ ticker: string; scores: (number | null)[] }>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (m) => m.ticker },
    ...heatmapWindows.map((w, i): FilterColumn<{ ticker: string; scores: (number | null)[] }> => ({ key: String(w), type: "num", label: `Score, ${windowLabelFor(w, frequency)} z-window`, get: (m) => m.scores[i] })),
    { key: "best", type: "text", label: "Best window", get: (m) => heatmapBestLabel.get(m.ticker) ?? null },
  ], [heatmapWindows, heatmapBestLabel, frequency]);
  const cfHeatmap = useColumnFilters(heatmapColumns, { persistKey: "zscore-heatmap" });
  // Per-ticker window grid. Filters act per WINDOW (the BRK row's stats); in
  // Breakout + Reversion mode the REV sub-row rides along with its window.
  const windowColumns = useMemo<FilterColumn<WindowResult>[]>(() => {
    const band = returnMode === "band";
    const hit = (s: SignalSummary | undefined, l: string) => (s && s.count > 0 ? (band ? ((s.bandHitRate as any)?.[l] ?? 0) : (s.hitRate as any)[l]) * 100 : null);
    const avg = (s: SignalSummary | undefined, l: string) => (s && s.count > 0 ? (s.avgReturn as any)[l] * 100 : null);
    const longH = FORWARD_HORIZONS.filter((_, d) => d >= 2);
    return [
      { key: "window", type: "text", label: "Z window", get: (r) => `${windowLabelFor(r.window, frequency)}${r.d != null ? ` · d=${r.d}` : ""}` },
      { key: "buySig", type: "num", label: "Buy signals (n)", get: (r) => r.buySummary?.count ?? null },
      { key: "sellSig", type: "num", label: "Sell signals (n)", get: (r) => r.sellSummary?.count ?? null },
      ...FORWARD_HORIZONS.map((h): FilterColumn<WindowResult> => ({ key: `bh-${h.label}`, type: "num", label: `Buy: ${optFilterLabel("hit", { h: h.label, band })}`, get: (r) => hit(r.buySummary, h.label) })),
      ...longH.map((h): FilterColumn<WindowResult> => ({ key: `ba-${h.label}`, type: "num", label: `Buy: ${optFilterLabel("avg", { h: h.label })}`, get: (r) => avg(r.buySummary, h.label) })),
      ...FORWARD_HORIZONS.map((h): FilterColumn<WindowResult> => ({ key: `sh-${h.label}`, type: "num", label: `Sell: ${optFilterLabel("hit", { h: h.label, band })}`, get: (r) => hit(r.sellSummary, h.label) })),
      ...longH.map((h): FilterColumn<WindowResult> => ({ key: `sa-${h.label}`, type: "num", label: `Sell: ${optFilterLabel("avg", { h: h.label })}`, get: (r) => avg(r.sellSummary, h.label) })),
      // `pf-*` (kept for saved filters) is the BUY side; `pfs-*` is the SELL side.
      ...longH.map((h): FilterColumn<WindowResult> => ({
        key: `pf-${h.label}`, type: "num", label: `Buy: ${optFilterLabel("pf", { h: h.label })}`,
        get: (r) => (r.buySummary?.count > 0 ? (r.buySummary.profitFactor as any)[h.label] : null),
      })),
      ...longH.map((h): FilterColumn<WindowResult> => ({
        key: `pfs-${h.label}`, type: "num", label: `Sell: ${optFilterLabel("pf", { h: h.label })}`,
        get: (r) => (r.sellSummary?.count > 0 ? (r.sellSummary.profitFactor as any)[h.label] : null),
      })),
      { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => r.compositeScore },
    ];
  }, [returnMode, frequency]);
  const cfWindows = useColumnFilters<WindowResult>(windowColumns, { persistKey: "zscore-windows" });

  // ── Workspace state ──
  const serializeState = useCallback(() => ({
    selectedMetric,
    transform,
    evalFracDiffD,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    basketTickers,
    basketSourceId,
    basketMode,
    mode,
    buyThreshold,
    sellThreshold,
    returnMode,
    targetReturn,
    bandMin,
    bandMax,
    results: persistedSnapshot(),
    expandedTicker,
    sortBy,
    signalType,
    frequency,
    pairCombo: pairComboPicker.serialize(),
    colFiltersScreen: cfScreen.filters,
    colFiltersResults: cfResults.filters,
    colFiltersHeatmap: cfHeatmap.filters,
    colFiltersWindows: cfWindows.filters,
    universePin: universePin.serialize(),
    matrixSort,
  }), [selectedMetric, transform, evalFracDiffD, selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, mode, buyThreshold, sellThreshold, returnMode, targetReturn, bandMin, bandMax, results, expandedTicker, sortBy, signalType, frequency, pairComboPicker, cfScreen.filters, cfResults.filters, cfHeatmap.filters, cfWindows.filters, universePin.serialize, basketSourceId, matrixSort]);

  const hydrateState = useCallback((saved: any) => {
    if (!saved) return;
    if (saved.selectedMetric) setSelectedMetric(saved.selectedMetric);
    if (["none", "robustz", "minmax", "pctile", "pctspread", "winsorz", "iqrpos", "rankroc", "pctldisp", "fracdiff", "detrend"].includes(saved.transform)) setTransform(saved.transform);
    if (typeof saved.evalFracDiffD === "number") setEvalFracDiffD(saved.evalFracDiffD);
    if (saved.selectedTicker) { setSelectedTicker(saved.selectedTicker); restoredTickerRef.current = true; }
    if (saved.pairTickerA) setPairTickerA(saved.pairTickerA);
    if (saved.pairTickerB) setPairTickerB(saved.pairTickerB);
    if (saved.mode === "single" || saved.mode === "universe" || saved.mode === "pair" || saved.mode === "pairCombo" || saved.mode === "basket") setMode(saved.mode);
    if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);
    if (Array.isArray(saved.basketTickers)) setBasketTickers(saved.basketTickers.filter((t: any) => typeof t === "string"));
    if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
    if (saved.basketMode === "stocks" || saved.basketMode === "combined") setBasketMode(saved.basketMode);
    if (typeof saved.buyThreshold === "number") setBuyThreshold(saved.buyThreshold);
    if (typeof saved.sellThreshold === "number") setSellThreshold(saved.sellThreshold);
    if (saved.returnMode) setReturnMode(saved.returnMode);
    if (typeof saved.targetReturn === "number") setTargetReturn(saved.targetReturn);
    if (typeof saved.bandMin === "number") setBandMin(saved.bandMin);
    if (typeof saved.bandMax === "number") setBandMax(saved.bandMax);
    if (Array.isArray(saved.results)) setResults(saved.results);
    if (saved.expandedTicker !== undefined) setExpandedTicker(saved.expandedTicker);
    if (saved.sortBy) setSortBy(saved.sortBy);
    if (saved.matrixSort === null || (saved.matrixSort && (typeof saved.matrixSort.key === "number" || saved.matrixSort.key === "ticker") && typeof saved.matrixSort.asc === "boolean")) setMatrixSort(saved.matrixSort);
    if (saved.signalType) setSignalType(saved.signalType);
    if (saved.frequency === "daily" || saved.frequency === "weekly" || saved.frequency === "monthly" || saved.frequency === "weekly_on_daily" || saved.frequency === "monthly_on_daily") setFrequency(saved.frequency);
    else if (saved.timeframe === "weekly") setFrequency("weekly");
    if (saved.colFiltersScreen !== undefined) cfScreen.setAll(saved.colFiltersScreen);
    if (saved.colFiltersResults !== undefined) cfResults.setAll(saved.colFiltersResults);
    if (saved.colFiltersHeatmap !== undefined) cfHeatmap.setAll(saved.colFiltersHeatmap);
    if (saved.colFiltersWindows !== undefined) cfWindows.setAll(saved.colFiltersWindows);
    if ("universePin" in saved) universePin.hydrate(saved.universePin);
  }, [setFrequency, setResults, setBasketMode, pairComboPicker, cfScreen.setAll, cfResults.setAll, cfHeatmap.setAll, cfWindows.setAll, universePin.hydrate]);

  const [wsSave, wsLoad] = useRankWorkspace(serializeState, hydrateState, rankBy, setRankBy, RANK_BY_OPTIONS.map((o) => o.value));
  useWorkspaceTab("z-optimizer", wsSave, wsLoad);

  // Presets capture settings only — not the run target, results, or view state.
  const captureForPreset = useCallback(() => {
    const { selectedTicker: _t, pairTickerA: _a, pairTickerB: _b, results: _r, expandedTicker: _e, sortBy: _s, matrixSort: _m, ...rest } = serializeState() as any;
    return rest;
  }, [serializeState]);

  // ── Ranked / sorted results ──
  const enrichedResults = useMemo(() => results.map((e) => {
    let best = -Infinity;
    let bestWindow = e.bestWindow;
    let bestD = e.bestD;
    for (const wr of e.results) {
      const b = scoreSignalStat(wr.buySummary, wr.buyComposite.score, "buy", scoreWeights);
      const s = scoreSignalStat(wr.sellSummary, wr.sellComposite.score, "sell", scoreWeights);
      const m = Math.max(b, s);
      if (m > best) { best = m; bestWindow = wr.window; bestD = wr.d; }
    }
    return { ...e, bestScore: best === -Infinity ? e.bestScore : best, bestWindow, bestD };
  }), [results, scoreWeights]);

  // Column filters apply to the ticker list only when several tickers are
  // listed (universe / basket stock-by-stock) — the header strip is shown then.
  const resultsFilterable = mode === "universe" || enrichedResults.length > 1;
  const sortedResults = useMemo(() => {
    const r = [...(resultsFilterable ? cfResults.apply(enrichedResults) : enrichedResults)];
    if (sortBy === "bestScore") r.sort((a, b) => b.bestScore - a.bestScore);
    else r.sort((a, b) => a.ticker.localeCompare(b.ticker));
    return r;
  }, [enrichedResults, sortBy, resultsFilterable, cfResults.apply]);

  const handleExportCSV = () => {
    const horizons = FORWARD_HORIZONS.filter((_, i) => i >= 2);
    const rows = sortedResults.map((s) => {
      const wr = s.results.find((u) => u.window === s.bestWindow);
      const row: Record<string, any> = { ticker: s.ticker, name: s.name, bestWindow: s.bestWindow, bestScore: s.bestScore };
      horizons.forEach((h) => {
        row[`buy_hitRate_${h.label}`] = wr?.buySummary?.hitRate[h.label] ?? null;
        row[`sell_hitRate_${h.label}`] = wr?.sellSummary?.hitRate[h.label] ?? null;
      });
      return row;
    });
    const cols = Object.keys(rows[0] || {});
    const csv = [cols.join(","), ...rows.map((s) => cols.map((c) => `"${String(s[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `zscore_optimizer_${selectedMetric.replace(/[^a-zA-Z0-9]/g, "_")}.csv`;
    a.click();
  };

  // ── Heatmap (universe mode) ──
  const heatmapData = useMemo(() => {
    if (results.length === 0) return null;
    const windowSet = new Set<number>();
    for (const r of results) for (const wr of r.results) windowSet.add(wr.window);
    const windows = Array.from(windowSet).sort((a, b) => a - b);
    const sorted = [...results].sort((a, b) => b.bestScore - a.bestScore);
    const matrix: { ticker: string; scores: (number | null)[] }[] = [];
    for (const r of sorted) {
      const scoreMap = new Map(r.results.map((wr) => [wr.window, wr.compositeScore]));
      matrix.push({ ticker: r.ticker, scores: windows.map((w) => scoreMap.get(w) ?? null) });
    }
    return { windows, matrix };
  }, [results]);

  // Heatmap column sort: click a window header to rank tickers by that
  // window's score; "ticker" = A→Z; null = keep best-score order.
  const toggleMatrixSort = (key: number | "ticker") =>
    setMatrixSort((prev) => (prev && prev.key === key ? { key, asc: !prev.asc } : { key, asc: key === "ticker" }));
  const sortedMatrix = useMemo(() => {
    if (!heatmapData) return null;
    const filtered = cfHeatmap.apply(heatmapData.matrix);
    if (!matrixSort) return filtered;
    const rows = [...filtered];
    const { key, asc } = matrixSort;
    rows.sort((a, b) => {
      if (key === "ticker") return asc ? a.ticker.localeCompare(b.ticker) : b.ticker.localeCompare(a.ticker);
      const idx = heatmapData.windows.indexOf(key);
      const va = a.scores[idx], vb = b.scores[idx];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return asc ? va - vb : vb - va;
    });
    return rows;
  }, [heatmapData, matrixSort, cfHeatmap.apply]);

  const isBand = returnMode === "band";

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">Z-Score Optimizer</h2>
        <div className="flex gap-px">
          <Hinted id="z-view-optimize"><button
            data-testid="z-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="z-view-evaluate"><button
            data-testid="z-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize" ? "Search parameter space by hit rate" : "Score one specific setup"}
        </span>
      </div>

      {activeTab === "evaluate" ? (
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="z-eval-mode-single"><button data-testid="z-eval-mode-single" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setMode("single")}>Single</button></Hinted>
                  <Hinted id="z-eval-mode-pair"><button data-testid="z-eval-mode-pair" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setMode("pair")}>Pair</button></Hinted>
                </div>
              </div>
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
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="z-eval-side-long"><button data-testid="z-eval-side-long" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("long")}>Long</button></Hinted>
                  <Hinted id="z-eval-side-short"><button data-testid="z-eval-side-short" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("short")}>Short</button></Hinted>
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Type</label>
                <div className="flex gap-px">
                  {(["breakout", "reversion", "both"] as const).map((e) => (
                    <Hinted key={e} id={`z-eval-signal-type-${e}`}><button className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSignalType === e ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSignalType(e)} data-testid={`z-eval-signal-type-${e}`}>
                      {e === "breakout" ? "Breakout" : e === "reversion" ? "Reversion" : "Both"}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="z-eval-signal-type" />
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Window</label>
                <Hinted id="z-eval-window"><select data-testid="z-eval-window" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary" value={evalWindow} onChange={(e) => setEvalWindow(Number(e.target.value))}>
                  {CANDIDATE_WINDOWS.map((e) => <option key={e} value={e}>{windowLabelFor(e, frequency)}</option>)}
                </select></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Threshold ±σ</label>
                <Hinted id="z-eval-threshold"><input data-testid="z-eval-threshold" type="number" step="0.5" min="0.5" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14 focus:outline-none focus:ring-1 focus:ring-primary" value={evalThreshold} onChange={(e) => setEvalThreshold(Number(e.target.value))} /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="z-eval-target"><input data-testid="z-eval-target" type="number" step="0.5" min="0.5" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px] focus:outline-none focus:ring-1 focus:ring-primary" value={+(targetReturn * 100).toFixed(4)} onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)} /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="z-eval-hold"><input data-testid="z-eval-hold" type="number" min="0" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[60px] focus:outline-none focus:ring-1 focus:ring-primary" value={evalHold} onChange={(e) => setEvalHold(parseInt(e.target.value) || 0)} /></Hinted>
              </div>
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((e) => (
                    <Hinted key={e.value} id={`z-eval-date-preset-${e.value}`}><button data-testid={`z-eval-date-preset-${e.value}`} className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === e.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`} onClick={() => { setDatePreset(e.value); setDateRange(createDateRangeFromPreset(e.value)); }}>{e.label}</button></Hinted>
                  ))}
                </div>
                <DateInput data-testid="z-eval-date-start" value={dateRange.start} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput data-testid="z-eval-date-end" value={dateRange.end} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="z-eval-run"><button data-testid="z-eval-run" className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50" onClick={handleEvaluate} disabled={evaluating}>
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {/* Firing filter + Charts hand-off + scope screen (§8.2 / §8.3) */}
            <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono" data-testid="z-eval-actions">
              <Filter className="w-3 h-3 text-muted-foreground" />
              <span className="text-muted-foreground uppercase tracking-wider">Firing now</span>
              <Hinted id="eval-firing-filter"><select data-testid="eval-firing-filter" value={firingMode} onChange={(e) => setFiringMode(e.target.value as FiringMode)} className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5">
                <option value="all">All</option>
                <option value="today">Fires today (last bar)</option>
                <option value="recent">Fired within N bars</option>
              </select></Hinted>
              {firingMode === "recent" && (
                <Hinted id="eval-firing-n"><input data-testid="eval-firing-n" type="number" min={0} max={500} value={firingN} onChange={(e) => setFiringN(Math.max(0, parseInt(e.target.value, 10) || 0))} className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 w-14" /></Hinted>
              )}
              {evalResult && evalBarsSince != null && (
                <span data-testid="eval-firing-badge" className={`px-1.5 py-0.5 rounded border font-bold ${firingPass(evalBarsSince, firingMode, firingN) ? "bg-amber-500/15 text-amber-300 border-amber-500/40" : "bg-card text-muted-foreground border-border"}`} title={`Last signal ${evalResult.lastSignalDate} — ${evalBarsSince} bar(s) ago`}>
                  {evalBarsSince === 0 ? "FIRING (last bar)" : `last signal ${evalBarsSince} bar${evalBarsSince === 1 ? "" : "s"} ago`}
                </span>
              )}
              <span className="flex-1" />
              <Hinted id="plot-on-charts-eval" hint={!evalTicker ? { does: "Plot needs a single-ticker Evaluate target" } : evalResult && evalPlotStale ? { does: EVAL_STALE_TITLE } : undefined}><button data-testid="plot-on-charts-eval" type="button" onClick={handlePlotEval} disabled={!evalTicker || !evalResult || evalPlotStale} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                <LineChart className="w-3 h-3" /> Plot
              </button></Hinted>
              <Hinted id="eval-screen-run" hint={screenScope ? undefined : { does: "Screen needs a single-ticker scope (Universe, Basket stock-by-stock or Single on the Optimize tab)" }}><button data-testid="eval-screen-run" type="button" onClick={() => { if (screenScope) void runScreen(currentEvalCfg, screenScope); }} disabled={!screenScope || screening} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                <Filter className="w-3 h-3" /> {screening ? `Screening ${screenProgress.current}/${screenProgress.total}…` : `Screen ${screenScope?.label ?? "scope"}`}
              </button></Hinted>
            </div>
            <EvaluatorResultPanel result={evalResult} loading={evaluating} setupLabel={evalLabel} tickerLabel={evalTickerLabel} />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <HitConditionsPanel
                ticker={evalPriceContext.mode === "pair" ? evalPriceContext.pairLegA || "" : selectedTicker || tickers[0]?.ticker || ""}
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            ) : null}
            {(screening || (screenRows && screenMeta)) && (
              <div className="border border-border rounded" data-testid="z-screen-results">
                <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border text-[10px] font-mono flex-wrap">
                  <span className="font-bold text-foreground uppercase tracking-wider">Screen</span>
                  <span className="text-muted-foreground">{screenMeta?.label} · {screenMeta?.scope}</span>
                  {screening ? (
                    <span className="text-amber-300">{screenProgress.current}/{screenProgress.total}…</span>
                  ) : (
                    <span className="text-muted-foreground">{firingRows.length}/{screenRows?.length ?? 0} shown{firingMode !== "all" ? ` (${firingMode === "today" ? "fires today" : `within ${firingN} bars`})` : ""}</span>
                  )}
                  {!screening && screenMeta && (
                    <AlertMeButton
                      screenId="zscore-signal"
                      presetKey={alertPresetKey("zscore")}
                      getConfig={() => captureForPreset()}
                      route="/z-optimizer"
                      defaultName={`Z-Score · ${screenMeta.label}`}
                      getSpec={() => {
                        if (!screenScope || screenScope.label !== screenMeta.scope) return { error: "The scope changed since this screen ran — re-run the screen first." };
                        if (screenMeta.frequency !== frequency || screenMeta.metric !== selectedMetric) return { error: "The metric or frequency changed since this screen ran — re-run the screen first." };
                        return {
                          spec: {
                            tickers: screenScope.tickers, cfg: screenMeta.cfg, label: screenMeta.label, ...alertRange(dateRange, datePreset, createDateRangeFromPreset),
                            settings: zScreenSettings,
                            firingMode: firingMode === "all" ? "recent" : firingMode, firingN,
                          },
                          summary: `Every night: check ${screenScope.tickers.length} name${screenScope.tickers.length === 1 ? "" : "s"} for ${screenMeta.label} firing ${firingMode === "today" ? "on the latest bar" : `within ${firingN} bars`}.`,
                        };
                      }}
                      testIdPrefix="z-screen-alert"
                    />
                  )}
                </div>
                {!screening && screenRows && (
                  <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                    <ColumnFilterBar cf={cfScreen} shown={firingRows.length} total={firingRowsBase.length} className="px-2 py-1 border-b border-border" />
                    <table className="w-full text-[10px] font-mono">
                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                        <tr className="bg-card text-muted-foreground">
                          {([["ticker", "Ticker", "text-left"], ["lastDate", "Last signal", "text-left"], ["barsSince", optHeader("barsSince"), "text-right"], ["count", optHeader("signals"), "text-right"], ["hit", optHeader("hit", { h: "3M" }), "text-right"], ["avg", optHeader("avg", { h: "3M" }), "text-right"]] as const).map(([key, label, cls]) => (
                            <th key={key} className={`${cls} px-2 py-1 font-bold`}><span className="inline-flex items-center gap-0.5">{key === "ticker" ? label : <Hinted id={`z-screen-col-${key}`} hint={key === "lastDate" ? "Date the screened config last fired on this name." : key === "barsSince" ? optHelp("barsSince") : key === "count" ? optHelp("signals") : key === "hit" ? optHelp("hit", { h: "3M" }) : optHelp("avg", { h: "3M" })} span><span>{label}</span></Hinted>}<ColumnFilterButton cf={cfScreen} columnKey={key} rows={firingRowsBase} /></span></th>
                          ))}
                          <th className="text-right px-2 py-1 font-bold"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {firingRowsBase.length === 0 && (
                          <tr><td colSpan={7} className="px-2 py-2 text-center text-muted-foreground">No names match the firing filter.</td></tr>
                        )}
                        {firingRows.length === 0 && firingRowsBase.length > 0 && (
                          <tr><td colSpan={7} className="px-2 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                        )}
                        {firingRows.map((row) => (
                          <tr key={row.ticker} data-testid={`screen-row-${row.ticker}`} className={`border-t border-border/40 ${row.barsSince === 0 ? "bg-amber-500/10" : "hover:bg-ink/5"}`}>
                            <td className="px-2 py-1 font-bold text-foreground whitespace-nowrap">{row.ticker}<OpenInChartsButton ticker={row.ticker.startsWith("BASKET:") ? null : row.ticker} source="Z-Score Optimizer" testId={`z-screen-open-charts-${row.ticker}`} className="ml-1.5" /></td>
                            <td className="px-2 py-1 text-muted-foreground">{row.lastDate ?? "—"}</td>
                            <td className={`px-2 py-1 text-right ${row.barsSince === 0 ? "text-amber-300 font-bold" : ""}`}>{row.barsSince ?? "—"}</td>
                            <td className="px-2 py-1 text-right">{row.count}</td>
                            <td className={`px-2 py-1 text-right ${row.hit != null ? hitRateColor(row.hit) : ""}`}>{row.hit != null ? pct(row.hit) : "—"}</td>
                            <td className={`px-2 py-1 text-right ${row.avg != null ? (row.avg >= 0 ? "text-green-400" : "text-red-400") : ""}`}>{row.avg != null ? (row.avg >= 0 ? "+" : "") + fixedNoNegZero(row.avg, 1) + "%" : "—"}</td>
                            <td className="px-2 py-1 text-right">
                              <Hinted id={`plot-on-charts-screen-${row.ticker}`}><button data-testid={`plot-on-charts-screen-${row.ticker}`} type="button" onClick={() => handlePlotScreenRow(row)} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground">
                                <LineChart className="w-3 h-3" /> Plot
                              </button></Hinted>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <PresetBar kind="zscore" {...rankPresetProps(captureForPreset, hydrateState, rankBy, setRankBy, RANK_BY_OPTIONS.map((o) => o.value))} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">Z-Score Optimizer</h2>
                  {isFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                      {tickers.length} / {allTickers.length} tickers
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Find the rolling z-score window where extreme signals produce the most reliable forward returns
                </p>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Metric</label>
                {/* Shared searchable picker: the classic multiples pinned
                    ("Common"), the Default pseudo-metrics in their group, and
                    the whole universe searchable below. */}
                <MetricPicker
                  value={selectedMetric}
                  onChange={setSelectedMetric}
                  extraMetrics={defaultMetricOptions}
                  frontGroups={ZSCORE_COMMON}
                  dense
                  disabled={running}
                  testId="optimizer-metric"
                  triggerClassName="h-7 text-xs font-mono min-w-[140px]"
                />
                <ValuationAsOfChip metrics={[selectedMetric]} compact className="self-start" testId="opt-asof-chip" />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Transform</label>
                <Hinted id="optimizer-transform"><select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary" value={transform} onChange={(e) => setTransform(e.target.value as TransformKind)} disabled={running} data-testid="optimizer-transform">
                  <option value="none">None (Z-Score)</option>
                  <option value="robustz">Robust-Z (MAD)</option>
                  <option value="minmax">Min-Max (range)</option>
                  <option value="pctile">Percentile (rank)</option>
                  <option value="pctspread">Pctile Spread (band)</option>
                  <option value="winsorz">Winsorized-Z</option>
                  <option value="iqrpos">IQR Position</option>
                  <option value="rankroc">Rank RoC</option>
                  <option value="pctldisp">Pctile Dispersion → Z</option>
                  <option value="fracdiff">Frac-Diff → Z</option>
                  <option value="detrend">Detrend → Z</option>
                </select></Hinted>
                <HintExplainer id="optimizer-transform" />
              </div>
              {transform === "fracdiff" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">d (Evaluate)</label>
                  <Hinted id="optimizer-fracdiff-d"><select className="text-xs font-mono bg-background border border-border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary" value={evalFracDiffD} onChange={(e) => setEvalFracDiffD(Number(e.target.value))} disabled={running} data-testid="optimizer-fracdiff-d">
                    {CANDIDATE_D.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select></Hinted>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((e) => (
                    <Hinted key={e} id={`optimizer-mode-${e}`} hint={e === "universe" ? Z_MODE_UNIVERSE : undefined}><button className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === e ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setMode(e)} disabled={running} data-testid={`optimizer-mode-${e}`}>
                      {e === "single" ? "Single Ticker" : e === "universe" ? "Universe" : e === "pair" ? "Pair (A/B)" : e === "pairCombo" ? "Pair Combo" : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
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
                  <BasketPicker tickers={tickers} value={basketTickers} onChange={setBasketTickers} disabled={running} testIdPrefix="zscore-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="zs-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="zscore-basket-mode">
                      {["stocks", "combined"].map((e) => (
                        <Hinted key={e} id={`zscore-basket-mode-${e}`}><button data-testid={`zscore-basket-mode-${e}`} className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === e ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setBasketMode(e)} disabled={running}>
                          {e === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {mode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairComboPicker.ui}
                </div>
              )}
              {mode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.isGlobal && selectedMetric !== "close" && (
                    <div className="text-[10px] text-yellow-400" data-testid="zs-global-metric-note">
                      Price-only names have no {selectedMetric}, so they will be skipped. Pick close to include them.
                    </div>
                  )}
                  {classFilter.runNote({ running, results, stopped: abortRef.current, metric: selectedMetric === "close" ? undefined : selectedMetric })}
                </div>
              )}
              {mode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="zs-pin" />
                </div>
              )}
              {mode === "single" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker</label>
                  <UnifiedTickerPicker tickers={tickers} value={selectedTicker} onChange={setSelectedTicker} disabled={running} label="" testId="optimizer-ticker" />
                </div>
              )}
              {frequencyUI}
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((e) => (
                    <Hinted key={e.value} id={`z-date-preset-${e.value}`}><button data-testid={`z-date-preset-${e.value}`} className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === e.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`} onClick={() => { setDatePreset(e.value); setDateRange(createDateRangeFromPreset(e.value)); }}>{e.label}</button></Hinted>
                  ))}
                </div>
                <DateInput data-testid="z-date-start" value={dateRange.start} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput data-testid="z-date-end" value={dateRange.end} onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }} className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Buy σ</label>
                <Hinted id="optimizer-buy-threshold"><input type="number" step="0.5" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14 focus:outline-none focus:ring-1 focus:ring-primary" value={buyThreshold} onChange={(e) => setBuyThreshold(Number(e.target.value))} disabled={running} data-testid="optimizer-buy-threshold" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Sell σ</label>
                <Hinted id="optimizer-sell-threshold"><input type="number" step="0.5" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14 focus:outline-none focus:ring-1 focus:ring-primary" value={sellThreshold} onChange={(e) => setSellThreshold(Number(e.target.value))} disabled={running} data-testid="optimizer-sell-threshold" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal</label>
                <div className="flex gap-px">
                  {(["breakout", "reversion", "both"] as const).map((e) => (
                    <Hinted key={e} id={`z-signal-type-${e}`}><button className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${signalType === e ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setSignalType(e)} disabled={running} data-testid={`z-signal-type-${e}`}>
                      {e === "breakout" ? "Breakout" : e === "reversion" ? "Reversion" : "Both"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return</label>
                <div className="flex gap-px">
                  {(["threshold", "band"] as const).map((e) => (
                    <Hinted key={e} id={`z-return-mode-${e}`}><button className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnMode === e ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setReturnMode(e)} disabled={running} data-testid={`z-return-mode-${e}`}>
                      {e === "threshold" ? "Threshold" : "Band"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
                  <Hinted id="z-target"><select data-testid="z-target" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]" value={targetReturn} onChange={(e) => setTargetReturn(Number(e.target.value))} disabled={running}>
                    {TARGET_RETURN_OPTIONS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                    <Hinted id="z-band"><select data-testid="z-band" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]" value={`${bandMin}-${bandMax}`} onChange={(e) => { const [l, r] = e.target.value.split("-").map(Number); setBandMin(l); setBandMax(r); }} disabled={running}>
                      {RETURN_BAND_PRESETS.map((e) => <option key={e.label} value={`${e.band.minReturn}-${e.band.maxReturn}`}>{e.label}</option>)}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                    <Hinted id="z-band-min"><input data-testid="z-band-min" type="number" step="1" min="0" max="100" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14" value={Math.round(bandMin * 100)} onChange={(e) => setBandMin(Number(e.target.value) / 100)} disabled={running} /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                    <Hinted id="z-band-max"><input data-testid="z-band-max" type="number" step="1" min="0" max="100" className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14" value={Math.round(bandMax * 100)} onChange={(e) => setBandMax(Number(e.target.value) / 100)} disabled={running} /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                {running ? (
                  <Hinted id="optimizer-cancel"><button className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700 transition-colors" onClick={() => { abortRef.current = true; }} data-testid="optimizer-cancel">
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="optimizer-run"><button className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors" onClick={runOptimizer} data-testid="optimizer-run">
                    Run Optimizer
                  </button></Hinted>
                )}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                Select a metric and click "Run Optimizer" to find the best z-score lookback window
              </div>
            )}
            {running && results.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">Analyzing...</div>
                  <div className="text-xs font-mono text-muted-foreground">{progress.current} / {progress.total} tickers</div>
                  <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                    <div className="h-full bg-primary rounded-full transition-all duration-300" style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }} />
                  </div>
                </div>
              </div>
            )}

            {mode === "universe" && heatmapData && heatmapData.matrix.length > 0 && (
              <div className="mb-6">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">Composite Score Heatmap — {selectedMetric}</h3>
                  <div className="flex items-center gap-3 text-[9px] font-mono text-muted-foreground">
                    {[0, 25, 50, 75, 100].map((e) => (
                      <span key={e} className="flex items-center gap-1">
                        <span className="w-4 h-3 rounded-sm border border-ink/10" style={{ background: scoreColor(e) }} />
                        <span style={{ color: scoreTextColor(e) }}>{e}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <ColumnFilterBar cf={cfHeatmap} shown={sortedMatrix?.length ?? 0} total={heatmapData.matrix.length} className="py-1" />
                <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded">
                  <table className="w-full text-[10px] font-mono" data-testid="z-heatmap-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card">
                        <th className="text-left px-2 py-1 text-muted-foreground font-bold sticky left-0 bg-card z-30 border-r border-border cursor-pointer hover:text-foreground select-none"
                          onClick={() => toggleMatrixSort("ticker")}>
                          <span className="inline-flex items-center gap-0.5">
                            <Hinted id="z-heat-col-ticker" hint={Z_COL.heatTicker} span><span>Ticker</span></Hinted>{matrixSort?.key === "ticker" ? (matrixSort.asc ? " ▲" : " ▼") : ""}
                            <ColumnFilterButton cf={cfHeatmap} columnKey="ticker" rows={heatmapData.matrix} />
                          </span>
                        </th>
                        {heatmapData.windows.map((e) => (
                          <th key={e} className="text-center px-2 py-1 text-muted-foreground font-bold cursor-pointer hover:text-foreground select-none"
                            onClick={() => toggleMatrixSort(e)}>
                            <span className="inline-flex items-center gap-0.5">
                              <Hinted id={`z-heat-col-${e}`} hint={`Composite score using a ${windowLabelFor(e, frequency)} z-window (average of the buy and sell composites, 0–100).`} span><span>Score, {windowLabelFor(e, frequency)} z-window</span></Hinted>{matrixSort?.key === e ? (matrixSort.asc ? " ▲" : " ▼") : ""}
                              <ColumnFilterButton cf={cfHeatmap} columnKey={String(e)} rows={heatmapData.matrix} />
                            </span>
                          </th>
                        ))}
                        <th className="text-center px-2 py-1 text-muted-foreground font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="z-opt-col-best-window" hint="Look-back with the top score for this name (· d = frac-diff order)." span><span>Best window</span></Hinted><ColumnFilterButton cf={cfHeatmap} columnKey="best" rows={heatmapData.matrix} /></span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(sortedMatrix?.length ?? 0) === 0 && (
                        <tr><td colSpan={heatmapData.windows.length + 2} className="px-2 py-2 text-center text-muted-foreground italic">No rows match the column filters.</td></tr>
                      )}
                      {(sortedMatrix ?? []).map((e) => {
                        const tr = results.find((r) => r.ticker === e.ticker);
                        return (
                          <tr key={e.ticker} className="hover:bg-ink/5 cursor-pointer" onClick={() => setExpandedTicker(expandedTicker === e.ticker ? null : e.ticker)}>
                            <td className="px-2 py-1 text-foreground font-bold sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">{e.ticker}<OpenInChartsButton ticker={e.ticker.startsWith("BASKET:") ? null : e.ticker} source="Z-Score Optimizer" testId={`z-heatmap-open-charts-${e.ticker}`} className="ml-1.5" /></td>
                            {e.scores.map((r, d) => (
                              <td key={d} className="text-center px-2 py-1 font-bold" style={{ backgroundColor: r !== null ? scoreColor(r) : "rgb(var(--ink) / 0.04)", color: r !== null ? scoreTextColor(r) : "#555" }} title={r !== null ? `${r}` : "N/A"}>
                                {r !== null ? r : "–"}
                              </td>
                            ))}
                            <td className="text-center px-2 py-1 text-foreground font-bold">{tr ? windowLabelFor(tr.bestWindow, frequency) : "–"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {enrichedResults.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {mode === "single" ? "Window Analysis" : "Results by Ticker"} — {selectedMetric}
                    {signalType !== "breakout" && ` — ${signalType === "reversion" ? "Reversion" : "Breakout + Reversion"}`}
                    {returnMode === "band" ? ` — band ${pct(bandMin)}–${pct(bandMax)}` : ` — target ${pct(targetReturn)}`}
                  </h3>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                      <Hinted id="z-rank-by"><select data-testid="z-rank-by" value={rankBy} onChange={(e) => setRankBy(e.target.value)} className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5">
                        {RANK_BY_OPTIONS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                      </select></Hinted>
                    </div>
                    {mode === "universe" && (
                      <>
                        <Hinted id="z-sort-score"><button data-testid="z-sort-score" className={`text-[9px] font-mono px-2 py-0.5 rounded ${sortBy === "bestScore" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border"}`} onClick={() => setSortBy("bestScore")}>Sort: Score</button></Hinted>
                        <Hinted id="z-sort-ticker"><button data-testid="z-sort-ticker" className={`text-[9px] font-mono px-2 py-0.5 rounded ${sortBy === "ticker" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border"}`} onClick={() => setSortBy("ticker")}>Sort: Ticker</button></Hinted>
                      </>
                    )}
                    <Hinted id="export-csv" hint={Z_EXPORT_CSV}><Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={handleExportCSV} data-testid="export-csv">
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>

                {resultsFilterable && (
                  <>
                    <ColumnFilterBar cf={cfResults} shown={sortedResults.length} total={enrichedResults.length} className="py-1" />
                    {/* Column header strip for the ticker list (mirrors the row layout) */}
                    <div className="flex items-center gap-2 px-2 py-1 mb-1 border-b border-border text-[9px] font-mono uppercase text-muted-foreground" data-testid="z-results-header">
                      <span className="w-3" />
                      <span className="inline-flex items-center gap-0.5">Ticker<ColumnFilterButton cf={cfResults} columnKey="ticker" rows={enrichedResults} /></span>
                      <span className="inline-flex items-center gap-0.5">Name<ColumnFilterButton cf={cfResults} columnKey="name" rows={enrichedResults} /></span>
                      <span className="ml-auto inline-flex items-center gap-0.5"><Hinted id="z-opt-col-best-window" hint="Look-back with the top score for this name (· d = frac-diff order)." span><span>Best window</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="bestWindow" rows={enrichedResults} /></span>
                      <span className="inline-flex items-center gap-0.5 pr-36"><Hinted id="z-opt-col-score" hint={optHelp("score", { score: "zscore" })} span><span>{optHeader("score")}</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="bestScore" rows={enrichedResults} /></span>
                    </div>
                    {sortedResults.length === 0 && (
                      <div className="px-2 py-3 text-center text-[10px] font-mono text-muted-foreground italic">No rows match the column filters.</div>
                    )}
                  </>
                )}

                {sortedResults.map((e) => {
                  const isExpanded = mode === "single" || expandedTicker === e.ticker;
                  const plottable = !e.ticker.includes("/") && !e.ticker.startsWith("BASKET:");
                  const plotOk = !e.ticker.startsWith("BASKET:");
                  const rowActions = (
                    <span className="flex items-center gap-1 flex-shrink-0">
                      <Hinted id={`plot-on-charts-row-${e.ticker}`} hint={plotOk ? Z_PLOT_ROW : { does: "A combined basket has no chartable series" }}><button data-testid={`plot-on-charts-row-${e.ticker}`} type="button" onClick={() => handlePlotRow(e)} disabled={!plotOk} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                        <LineChart className="w-3 h-3" /> Plot
                      </button></Hinted>
                      <Hinted id={`screen-config-row-${e.ticker}`} hint={!plottable ? { does: "Screen needs a single-ticker config" } : screenScope ? undefined : { does: "Screen needs a single-ticker scope (Universe, Basket stock-by-stock or Single)" }}><button data-testid={`screen-config-row-${e.ticker}`} type="button" onClick={() => handleScreenRow(e)} disabled={!plottable || !screenScope || screening} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                        <Filter className="w-3 h-3" /> Screen
                      </button></Hinted>
                    </span>
                  );
                  const winBase = isExpanded ? e.results.filter((r) => r.buySummary && r.sellSummary) : [];
                  const winRows = isExpanded ? cfWindows.apply(winBase) : [];
                  const winTh = (key: string, label: string, cls = "text-center", tip?: Hint | string) => (
                    <th key={key} className={`${cls} px-2 py-1 font-bold`}><span className="inline-flex items-center gap-0.5">{tip ? <Hinted id={`z-win-col-${key}`} hint={tip} span><span>{label}</span></Hinted> : label}<ColumnFilterButton cf={cfWindows} columnKey={key} rows={winBase} /></span></th>
                  );
                  return (
                    <div key={e.ticker} className="mb-3">
                      {mode === "universe" ? (
                        <div className="flex items-center gap-1 pr-2">
                          <Hinted id={`z-expand-${e.ticker}`}><div role="button" tabIndex={0} aria-expanded={isExpanded} data-testid={`z-expand-${e.ticker}`} className="flex items-center gap-2 flex-1 min-w-0 text-left px-2 py-1.5 rounded hover:bg-ink/5 transition-colors cursor-pointer" onClick={() => setExpandedTicker(isExpanded ? null : e.ticker)} onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); setExpandedTicker(isExpanded ? null : e.ticker); } }}>
                            <span className={`text-[10px] transition-transform ${isExpanded ? "rotate-90" : ""}`}>▶</span>
                            <span className="text-xs font-mono font-bold text-foreground whitespace-nowrap">{e.ticker}<OpenInChartsButton ticker={plotOk ? e.ticker : null} source="Z-Score Optimizer" testId={`z-open-charts-${e.ticker}`} className="ml-1.5" /></span>
                            <span className="text-[10px] font-mono text-muted-foreground">{e.name}</span>
                            <span className="ml-auto text-[10px] font-mono">
                              Best: <span className="text-primary font-bold">{windowLabelFor(e.bestWindow, frequency)}</span>{e.bestD != null && <span className="text-primary font-bold"> · d={e.bestD}</span>}{" "}Score: <span className="inline-block px-1 py-0 rounded font-bold" style={{ backgroundColor: scoreColor(e.bestScore), color: scoreTextColor(e.bestScore) }}>{e.bestScore}</span>
                            </span>
                          </div></Hinted>
                          {rowActions}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 px-2 py-1">
                          <span className="text-xs font-mono font-bold text-foreground whitespace-nowrap">{e.ticker}{sortedResults.length > 1 && <OpenInChartsButton ticker={plotOk ? e.ticker : null} source="Z-Score Optimizer" testId={`z-open-charts-${e.ticker}`} className="ml-1.5" />}</span>
                          <span className="text-[10px] font-mono text-muted-foreground">best{windowLabelFor(e.bestWindow, frequency)}{e.bestD != null ? ` · d=${e.bestD}` : ""}</span>
                          <span className="flex-1" />
                          {rowActions}
                        </div>
                      )}
                      {isExpanded && (
                        <div className="overflow-x-auto border border-border rounded mt-1">
                          <ColumnFilterBar cf={cfWindows} shown={winRows.length} total={winBase.length} className="px-2 py-1 border-b border-border" />
                          <table className="w-full text-[10px] font-mono" data-testid={`z-window-table-${e.ticker}`}>
                            <thead>
                              <tr className="bg-card text-muted-foreground">
                                {winTh("window", "Z window", "text-left", "Look-back the z-score is computed over (· d = frac-diff order).")}
                                {signalType === "both" && <th className="text-center px-2 py-1 font-bold"><Hinted id="z-opt-col-breakout-reversion" hint="BRK = extreme-crossing breakout row; REV = reversion row." span><span>Breakout / reversion</span></Hinted></th>}
                                {winTh("buySig", "Buy signals (n)", undefined, optHelp("signals"))}
                                {winTh("sellSig", "Sell signals (n)", undefined, optHelp("signals"))}
                                {FORWARD_HORIZONS.map((r) => winTh(`bh-${r.label}`, `Buy: ${optHeader("hit", { h: r.label, band: isBand })}`, undefined, optHelp("hit", { h: r.label, band: isBand })))}
                                {FORWARD_HORIZONS.filter((_, d) => d >= 2).map((r) => winTh(`ba-${r.label}`, `Buy: ${optHeader("avg", { h: r.label })}`, undefined, optHelp("avg", { h: r.label })))}
                                {FORWARD_HORIZONS.map((r) => winTh(`sh-${r.label}`, `Sell: ${optHeader("hit", { h: r.label, band: isBand })}`, undefined, optHelp("hit", { h: r.label, band: isBand })))}
                                {FORWARD_HORIZONS.filter((_, d) => d >= 2).map((r) => winTh(`sa-${r.label}`, `Sell: ${optHeader("avg", { h: r.label })}`, undefined, optHelp("avg", { h: r.label })))}
                                {FORWARD_HORIZONS.filter((_, d) => d >= 2).map((r) => winTh(`pf-${r.label}`, `Buy: ${optHeader("pf", { h: r.label })}`, undefined, { ...optHelp("pf", { h: r.label }), note: "Buy signals only. – when the window has no buy signals." }))}
                                {FORWARD_HORIZONS.filter((_, d) => d >= 2).map((r) => winTh(`pfs-${r.label}`, `Sell: ${optHeader("pf", { h: r.label })}`, undefined, { ...optHelp("pf", { h: r.label }), note: "Sell signals only (a fall counts as a win). – when the window has no sell signals." }))}
                                {winTh("score", optHeader("score"), undefined, optHelp("score", { score: "zscore" }))}
                              </tr>
                            </thead>
                            <tbody>
                              {winRows.length === 0 && winBase.length > 0 && (
                                <tr><td colSpan={4 + (signalType === "both" ? 1 : 0) + FORWARD_HORIZONS.length * 2 + FORWARD_HORIZONS.filter((_, d) => d >= 2).length * 4} className="px-2 py-2 text-center text-muted-foreground italic">No rows match the column filters.</td></tr>
                              )}
                              {winRows.flatMap((r) => {
                                const isBest = r.window === e.bestWindow;
                                const subRows: { key: string; label: string; bs: SignalSummary; ss: SignalSummary; score: number | null; highlight: boolean }[] = [];
                                if (signalType === "both") {
                                  subRows.push({ key: `${r.window}-brk`, label: "BRK", bs: r.buySummary, ss: r.sellSummary, score: null, highlight: false });
                                  if (r.buyRevSummary && r.sellRevSummary) subRows.push({ key: `${r.window}-rev`, label: "REV", bs: r.buyRevSummary, ss: r.sellRevSummary, score: null, highlight: false });
                                } else {
                                  subRows.push({ key: `${r.window}`, label: "", bs: r.buySummary, ss: r.sellSummary, score: r.compositeScore, highlight: isBest });
                                }
                                return subRows.map((s, x) => (
                                  <tr key={s.key} className={`${s.highlight ? "bg-primary/15 ring-1 ring-inset ring-primary/30" : signalType === "both" && x === 1 ? "bg-ink/[0.02] border-b border-border/30" : "hover:bg-ink/5"}`}>
                                    {x === 0 ? (
                                      <td className={`px-2 py-1 font-bold ${isBest ? "text-primary" : "text-foreground"}`} rowSpan={signalType === "both" ? subRows.length : 1}>
                                        {windowLabelFor(r.window, frequency)}{r.d != null && ` · d=${r.d}`}{isBest && " ★"}
                                      </td>
                                    ) : null}
                                    {signalType === "both" && <td className={`text-center px-2 py-1 font-bold ${s.label === "REV" ? "text-amber-400" : "text-blue-400"}`}>{s.label}</td>}
                                    <td className="text-center px-2 py-1 text-foreground">{s.bs.count}</td>
                                    <td className="text-center px-2 py-1 text-foreground">{s.ss.count}</td>
                                    {FORWARD_HORIZONS.map((i) => {
                                      const v = isBand ? (s.bs.bandHitRate?.[i.label] ?? 0) : s.bs.hitRate[i.label];
                                      return <td key={`bh-${i.label}`} className={`text-center px-2 py-1 ${s.bs.count > 0 ? hitRateColor(v) : ""}`}>{s.bs.count > 0 ? pct(v) : "–"}</td>;
                                    })}
                                    {FORWARD_HORIZONS.filter((_, u) => u >= 2).map((i) => (
                                      <td key={`ba-${i.label}`} className={`text-center px-2 py-1 ${s.bs.count > 0 ? (s.bs.avgReturn[i.label] >= 0 ? "text-green-400" : "text-red-400") : ""}`}>{s.bs.count > 0 ? pctSigned(s.bs.avgReturn[i.label]) : "–"}</td>
                                    ))}
                                    {FORWARD_HORIZONS.map((i) => {
                                      const v = isBand ? (s.ss.bandHitRate?.[i.label] ?? 0) : s.ss.hitRate[i.label];
                                      return <td key={`sh-${i.label}`} className={`text-center px-2 py-1 ${s.ss.count > 0 ? hitRateColor(v) : ""}`}>{s.ss.count > 0 ? pct(v) : "–"}</td>;
                                    })}
                                    {FORWARD_HORIZONS.filter((_, u) => u >= 2).map((i) => (
                                      <td key={`sa-${i.label}`} className={`text-center px-2 py-1 ${s.ss.count > 0 ? (s.ss.avgReturn[i.label] <= 0 ? "text-green-400" : "text-red-400") : ""}`}>{s.ss.count > 0 ? pctSigned(s.ss.avgReturn[i.label]) : "–"}</td>
                                    ))}
                                    {([["pf", s.bs], ["pfs", s.ss]] as const).flatMap(([kp, side]) => FORWARD_HORIZONS.filter((_, u) => u >= 2).map((i) => {
                                      const v = side.profitFactor[i.label];
                                      const has = side.count > 0 && typeof v === "number" && !Number.isNaN(v);
                                      return <td key={`${kp}-${i.label}`} className={`text-center px-2 py-1 ${has ? profitFactorColor(v) : ""}`}>{has ? (v >= 99 ? "∞" : v.toFixed(2)) : "–"}</td>;
                                    }))}
                                    {x === 0 ? (
                                      <td className="text-center px-2 py-1" rowSpan={signalType === "both" ? subRows.length : 1}>
                                        <span className="inline-block px-1.5 py-0.5 rounded font-bold" style={{ backgroundColor: scoreColor(r.compositeScore), color: scoreTextColor(r.compositeScore) }}>{r.compositeScore}</span>
                                      </td>
                                    ) : null}
                                  </tr>
                                ));
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {isExpanded && e.priceContext && (() => {
                        const r = e.results.find((n) => n.window === e.bestWindow);
                        if (!r) return null;
                        const panels: { key: string; label: string; profiles: ForwardReturnProfile[]; direction: "buy" | "sell"; title: string }[] = [];
                        if (r.buyProfiles && r.buyProfiles.length >= 10) panels.push({ key: `${e.ticker}::brk-buy`, label: `Buy BRK (${r.buyProfiles.length})`, profiles: r.buyProfiles, direction: "buy", title: `${windowLabelFor(e.bestWindow, frequency)} — Buy Breakout` });
                        if (r.sellProfiles && r.sellProfiles.length >= 10) panels.push({ key: `${e.ticker}::brk-sell`, label: `Sell BRK (${r.sellProfiles.length})`, profiles: r.sellProfiles, direction: "sell", title: `${windowLabelFor(e.bestWindow, frequency)} — Sell Breakout` });
                        if (r.buyRevProfiles && r.buyRevProfiles.length >= 10) panels.push({ key: `${e.ticker}::rev-buy`, label: `Buy REV (${r.buyRevProfiles.length})`, profiles: r.buyRevProfiles, direction: "buy", title: `${windowLabelFor(e.bestWindow, frequency)} — Buy Reversion` });
                        if (r.sellRevProfiles && r.sellRevProfiles.length >= 10) panels.push({ key: `${e.ticker}::rev-sell`, label: `Sell REV (${r.sellRevProfiles.length})`, profiles: r.sellRevProfiles, direction: "sell", title: `${windowLabelFor(e.bestWindow, frequency)} — Sell Reversion` });
                        if (panels.length === 0) return null;
                        return (
                          <div className="mt-2 px-2">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hit Conditions (best window):</span>
                              {panels.map((n) => {
                                const open = hitConditionsOpen.has(n.key);
                                return (
                                  <Hinted key={n.key} id={`z-hit-conditions-${n.key}`}><button type="button" data-testid={`z-hit-conditions-${n.key}`} onClick={() => toggleHitConditions(n.key)} className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${open ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}>
                                    {open ? "▾" : "▸"} {n.label}
                                  </button></Hinted>
                                );
                              })}
                            </div>
                            {panels.filter((n) => hitConditionsOpen.has(n.key)).map((n) => (
                              <div key={`${n.key}-panel`} className="mt-1">
                                {e.priceContext && (
                                  <HitConditionsPanel ticker={e.ticker} priceContext={e.priceContext} signals={n.profiles} direction={n.direction} title={n.title} useBand={isBand} />
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
