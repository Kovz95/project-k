// Reconstructed from recovered-bundle/MomentumOptimizer-rZsUBkFq.js on 2026-06-11
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { yieldMain } from "@/lib/yieldMain";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import {
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
  getScoreWeights,
  pickBestByRankMode,
  rankValueByMode,
  scoreTextColor,
  scoreBackgroundColor,
  hitRateColor,
  profitFactorColor,
  pctSigned,
  FORWARD_HORIZONS,
  RETURN_BAND_PRESETS,
  RANK_BY_OPTIONS,
  DATE_PRESETS,
  createDateRangeFromPreset,
} from "@/lib/forwardReturns";
import type { ForwardReturnProfile, SignalSummary, CompositeScore } from "@/lib/forwardReturns";
import { pct } from "@/lib/forwardReturns";
import { TARGET_RETURN_OPTIONS } from "@/lib/optimizerConstants";
import { filterByDateRange, isBasketTicker } from "@/lib/optimizerInputSeries";
import { getTickers, getDates, refreshTickerData } from "@/lib/dataService";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { groupMetricsByCategory } from "@/lib/metricCategories";
import MetricPicker from "@/components/MetricPicker";
import { availableDefaultPseudoMetrics } from "@/lib/defaultEarningsMetric";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import type { TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import type { BasketOhlcBar } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { weeklyDownsample, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly } from "@/lib/getDailyIndexFromWeekly";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { e as evaluateSignals, E as EvaluatorResultPanel, H as HitConditionsPanel } from "@/components/EvaluatorPanel";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { Download, LineChart, Filter } from "lucide-react";
import { sendConfigToCharts, type HandoffIndicator, type HandoffFreq, type HandoffSeries } from "@/lib/chartIndicatorHandoff";
import * as React from "react";
import "@/lib/harsi";
import "@/lib/tva";
// Sweep kernel + constants now live in lib/momentumSweep.ts, shared with
// workers/momentumSweep.worker.ts.
import {
  MOMENTUM_HORIZONS,
  REVISION_HORIZONS,
  SIGNAL_CATEGORY_META,
  MAX_EXPAND,
  computeMomentumReturn,
  computeRevisionMomentum,
  computePercentileRank,
  runMomentumSweep,
  type MomentumCategoryResult,
  type MomentumConfigResult,
  type MomentumSweepPayload,
  type MomentumSweepResult,
} from "@/lib/momentumSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import "@/lib/hints/momentumOptimizer";
import { MOM_COL, MOM_PLOT_ROW } from "@/lib/hints/momentumOptimizer";
import { evalMomScreenTicker, firingPass, signalOntoAxis, type FiringMode, type ScreenCfg, type SeriesData, type MomScreenSettings } from "@/lib/momentumEngine";
import { loadRevisionValues, revisionChartMetric } from "@/lib/revisionSeries";
import { useRollAdjust } from "@/lib/useRollAdjust";
import { inputMetricOf, isMetricInput, loadSignalSeries, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { MaPairRankRow, RankEntry, RankSide } from "@/lib/maPairRanking";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { fixedNoNegZero } from "@/lib/dataService";

// ── Constants ──

/** Best config's top-scoring category summary — what the results row's Hit/Avg/PF cells show. */
function momBestSummary(r: any): any {
  const bestCfg = r.configs.reduce((a: any, b: any) => (a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b, r.configs[0]);
  return bestCfg?.categories.reduce((a: any, b: any) => a.composite.score > b.composite.score ? a : b, bestCfg.categories[0])?.summary ?? null;
}
const MOM_HORIZONS_SHOWN = FORWARD_HORIZONS.filter((_, i) => i >= 2);
const x100 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v * 100 : null);
const MOM_SCREEN_COLUMNS: FilterColumn<ScreenRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "last", type: "date", label: "Last signal", get: (r) => r.lastDate },
  { key: "barsSince", type: "num", label: optFilterLabel("barsSince"), get: (r) => r.barsSince },
  { key: "count", type: "num", label: optFilterLabel("signals"), get: (r) => r.count },
  { key: "hit", type: "num", label: optFilterLabel("hit", { h: "3M" }), get: (r) => x100(r.hit) },
  { key: "avg", type: "num", label: optFilterLabel("avg", { h: "3M" }), get: (r) => (typeof r.avg === "number" && Number.isFinite(r.avg) ? r.avg : null) }, // kernel avg is already percent
];


const DEFAULT_REVISION_METRICS = [
  "EPS FY1", "EPS FY2", "FFO FY1", "FFO FY2",
  "AFFO FY1", "AFFO FY2", "Sales FY1", "Sales FY2",
  "EBITDA FY1", "EBITDA FY2",
];





// ── Research → Charts hand-off (docs/screeners-optimizers-merge-plan.md §8.3)
// + "Screen this config" / firing filter (§8.2) ──

const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";

function momHandoffFreq(frequency: string): HandoffFreq | undefined {
  if (frequency.startsWith("weekly")) return "weekly";
  if (frequency.startsWith("monthly")) return "monthly";
  return undefined;
}

/** What a config ran on, for the Charts research view: momentum / percentile
 *  configs are a lookback ROC on price; revision configs are the % change of
 *  the estimate metric over the revision lookback → that metric's pane + ROC. */
function momHandoff(signalMode: string, lookbackDays: number, frequency: string, revMetric: string, revLookback: number): { series?: HandoffSeries; indicators: HandoffIndicator[] } {
  if (signalMode === "revision") {
    return { series: { kind: "metric", metric: revMetric }, indicators: [{ kind: "builtin", key: "roc", params: { period: Math.max(1, revLookback) } }] };
  }
  return { indicators: momHandoffIndicators(signalMode, lookbackDays, frequency) };
}

/** Momentum / percentile configs are a lookback ROC on price → Charts ROC. */
function momHandoffIndicators(signalMode: string, lookbackDays: number, frequency: string): HandoffIndicator[] {
  if (signalMode === "revision") return [];
  const freq = momHandoffFreq(frequency);
  // W/D + M/D compute weekly/monthly momentum projected onto daily bars — the
  // page divides the daily lookback the same way (see momFor).
  // The ROC runs on the hand-off's weekly / monthly bars (W/D, M/D and plain W, M alike),
  // so the daily lookback becomes bars the same way the page divides it.
  const period = frequency.startsWith("weekly") ? Math.max(1, Math.round(lookbackDays / 5))
    : frequency.startsWith("monthly") ? Math.max(1, Math.round(lookbackDays / 21))
    : lookbackDays;
  const ind: HandoffIndicator = { kind: "builtin", key: "roc", params: { period } };
  return [freq ? { ...ind, freq } : ind];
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
interface ScreenMeta { label: string; scope: string; total: number; cfg: ScreenCfg; frequency: string }

// ── Types ──

type RunMode = "single" | "universe" | "pair" | "pairCombo" | "basket";
type SignalMode = "momentum" | "revision" | "percentile";
type ReturnMode = "threshold" | "band";


interface MomentumTickerResult {
  ticker: string;
  name: string;
  configs: MomentumConfigResult[];
  bestCategory: string;
  bestScore: number;
  currentSignal: string;
  priceContext?: any;
}

// ── Universe ranking adapter ──

const MOM_BUY_CATEGORIES = ["momentum_buy", "reversal_buy", "oversold_quality"];
/** Same label the page uses for a config (Plot hand-off), minus the category. */
const momRankLabel = (c: MomentumConfigResult["config"]) => `Mom ${c.lookbackLabel} × Rev ${c.revisionLookback}d (${c.revisionMetric})`;
/** A config's best-scoring category on a side (buy categories = long). */
function momRankSideCategory(cfg: MomentumConfigResult, side: RankSide): MomentumCategoryResult | null {
  let best: MomentumCategoryResult | null = null;
  for (const cat of cfg?.categories ?? []) {
    const s: RankSide = MOM_BUY_CATEGORIES.includes(cat.category) ? "long" : "short";
    if (s !== side || !((cat.summary?.count ?? 0) > 0)) continue;
    if (!best || (Number(cat.composite?.score) || 0) > (Number(best.composite?.score) || 0)) best = cat;
  }
  return best;
}
function momRankExtract(row: MomentumTickerResult): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of Array.isArray(row?.configs) ? row.configs : [])
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = momRankSideCategory(cfg, side);
      if (!cat) continue;
      const c = cfg.config;
      out.push({
        label: momRankLabel(c),
        config: { lookback: c.lookback, lookbackLabel: c.lookbackLabel, revisionMetric: c.revisionMetric, revisionLookback: c.revisionLookback },
        side, score: Number(cat.composite?.score) || 0, count: cat.summary?.count ?? 0,
        avgReturn: cat.summary?.avgReturn as any, hitRate: cat.summary?.hitRate as any,
      });
    }
  return out;
}


// ── Component ──

/** The preset the page opens on: its button is lit, and the range read is that preset's. */
const OPEN_PRESET = "10y";

export default function MomentumOptimizer() {
  const [tickers, setTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [returnMode, setReturnMode] = useState<ReturnMode>("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.05);
  const [bandMax, setBandMax] = useState(0.10);
  const [selectedRevMetric, setSelectedRevMetric] = useState("FFO FY2");
  // App-wide fiscal-year roll switch (on by default): revision signals chain-link the roll out.
  const [rollAdj] = useRollAdjust();
  const [momThreshold, setMomThreshold] = useState(0.2);
  const [revThreshold, setRevThreshold] = useState(0.02);
  const [minHold, setMinHold] = useState(0);
  const [runMode, setRunMode] = useState<RunMode>("single");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState("momentum-basket-mode", "stocks");
  const { baskets } = useBaskets();
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<MomentumTickerResult>("mom:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as MomentumTickerResult[]);
  const rank = useUniverseRanking({ storageKey: "mom:pairRanking", results, running, extract: momRankExtract, partialNote: "from the saved run (each name's top 24 configs only): re-run for the full ranking" });
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [hitConditionsOpen, setHitConditionsOpen] = useState<Set<string>>(new Set());
  useExpandedSync("mom-hit-conditions", hitConditionsOpen, setHitConditionsOpen);
  const toggleHitConditions = useCallback((key: string) => {
    setHitConditionsOpen(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [datePreset, setDatePreset] = useState(OPEN_PRESET);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // with no start (the preset helper called without a preset), so a first run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState(() => (createDateRangeFromPreset as any)(OPEN_PRESET));
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("momentum-optimizer");
  const scoreWeights = useMemo(() => ({ ...(getScoreWeights as any)(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const cancelRef = useRef(false);
  // Run token (docs/metric-expansion-plan.md M5): bumped on a metric switch so an in-flight
  // optimize / evaluate / screen drops its results instead of landing them under the new input.
  const runTokenRef = useRef(0);
  const tickerSetRef = useRef(false);
  const [activeTab, setActiveTab] = useState<"optimize" | "evaluate">("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("mom:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [evalRunning, setEvalRunning] = useState(false);
  const [signalMode, setSignalMode] = useState<SignalMode>("momentum");
  const [momentumLookback, setMomentumLookback] = useState(MOMENTUM_HORIZONS[1].days);
  const [evalThreshold, setEvalThreshold] = useState(0.05);
  const [evalRevMetric, setEvalRevMetric] = useState("FFO FY2");
  const [evalRevLookback, setEvalRevLookback] = useState(63);
  const { universeTickers, isFiltered } = useUniverse();
  // Universe-filtered base (drops trash-excluded tickers) seeds both the
  // universe-scan class filter and the pair-combo picker.
  const filteredByUniverse = useMemo(
    () => universeTickers ? tickers.filter(t => universeTickers.has(t.ticker)) : tickers,
    [tickers, universeTickers]
  );
  const classFilter = useOptimizerClassFilter(filteredByUniverse, runMode === "universe", "mom-clf");
  const pairComboPicker = usePairComboPicker(filteredByUniverse, runMode === "pairCombo", "mom-pc");
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(tickers.map((t: any) => t.ticker));
    return [...tickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [tickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && runMode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, runMode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: runMode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const filteredTickers = pinnedUniverse;
  // Revision signals read estimates, which price-only names don't have.
  const revisionBlocked = classFilter.isGlobal;
  useEffect(() => {
    if (revisionBlocked && signalMode === "revision") setSignalMode("momentum");
  }, [revisionBlocked, signalMode]);
  const { frequency, setFrequency, frequencyUI } = useFrequency("mom", "daily", running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs.
    runMode === "pair" || runMode === "pairCombo" ? ["daily"] : undefined);
  const [inputSelection, setInputSelection] = usePersistedState<any>("momentum-input-selection", { kind: "ohlcv", series: "close" });
  const freqKey = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
  const [availableRevMetrics, setAvailableRevMetrics] = useState<string[]>(DEFAULT_REVISION_METRICS);

  useEffect(() => {
    getTickers().then(ts => {
      setTickers(ts);
      if (ts.length > 0 && !tickerSetRef.current) {
        setSelectedTicker(p => p || ts[0].ticker);
        setPairTickerA(p => p || ts[0].ticker);
        setPairTickerB(p => p || (ts[1]?.ticker ?? ts[0].ticker));
      }
      const metricSet = new Set<string>();
      for (const t of ts) {
        if (t.metrics) {
          for (const m of t.metrics) {
            metricSet.add(typeof m === "string" ? m : (m as any).name || m);
          }
        }
      }
      // Discover every FY1/FY2 estimate line present in the data (FFO/AFFO/EPS/
      // EBITDA/Sales/Book value/FCF/Operating Income/…), not just the hardcoded
      // handful — mirrors the Ranking page's revision-metric picker.
      const discovered = groupMetricsByCategory([...metricSet])
        .find(c => c.category === "Estimates (FY1/FY2)")?.metrics ?? [];
      const merged = [...new Set([
        ...DEFAULT_REVISION_METRICS.filter(m => metricSet.has(m)),
        ...discovered,
      ])].sort();
      // Level-type default pseudo-metrics lead the list — getTickerRaw aliases
      // them per ticker; availability-probed so a data-less default isn't
      // offered (silent empty run).
      if (merged.length > 0) {
        setAvailableRevMetrics([...availableDefaultPseudoMetrics(ts as any[], ["eps", "epsFy1"]), ...merged]);
      }
    });
  }, []);

  useEffect(() => {
    if (filteredByUniverse.length > 0 && selectedTicker &&
        tickers.some(t => t.ticker === selectedTicker) &&
        !filteredByUniverse.find(t => t.ticker === selectedTicker)) {
      setSelectedTicker(filteredByUniverse[0].ticker);
    }
  }, [filteredByUniverse, selectedTicker, tickers]);

  const fetchSeriesData = useCallback(async (
    ticker: string,
    globalDates: string[]
  ): Promise<SeriesData | null> => {
    if (ticker === "__PAIR__") {
      const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
      if (!ratio || ratio.indices.length < 252) return null;
      const priceDates = ratio.indices.map((idx: number) => globalDates[idx] ?? "");
      return {
        closes: ratio.prices,
        priceDates,
        globalIndices: ratio.indices.slice(),
        revValues: new Array(ratio.prices.length).fill(NaN),
        hasRevisions: false,
      };
    }

    let globalIndices: number[] = [];
    let closes: number[] = [];
    // A price-only name keeps every bar on its own dates; `i` stands in for the axis index.
    const priceOnly = await isPriceOnlyName(ticker);
    let ownDates: string[] | null = null;
    let priceCloses: number[] | undefined;

    if (isMetricInput(inputSelection)) {
      // Signal on the metric, outcomes on price (the old workbook path traded the metric).
      const ss = await loadSignalSeries(ticker, inputSelection, { dateRange, minBars: 252 });
      if (!ss) return null;
      const ax = signalOntoAxis(ss, globalDates, priceOnly);
      ({ globalIndices, closes, ownDates } = ax);
      priceCloses = ax.priceCloses;
      if (globalIndices.length < 252) return null;
    } else if (inputSelection.kind === "workbook") {
      const wb = await fetchWorkbookSeriesForTicker(ticker, inputSelection);
      if (!wb || wb.closes.length < 252) return null;
      const dateMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
      for (let i = 0; i < wb.closes.length; i++) {
        const idx = priceOnly ? i : dateMap.get(wb.priceDates[i] ?? "");
        if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(wb.closes[i]); }
      }
      if (priceOnly) ownDates = wb.priceDates.slice(0, closes.length) as string[];
      if (globalIndices.length < 252) return null;
    } else {
      const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
      if (!raw || (raw as any).adjCloses.length < 252) return null;
      const filtered = (filterByDateRange as any)(raw, dateRange);
      const dates = filtered.dates.slice(0, filtered.adjCloses.length);
      const dateMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
      for (let i = 0; i < filtered.adjCloses.length; i++) {
        const idx = priceOnly ? i : dateMap.get(dates[i]);
        if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(filtered.adjCloses[i]); }
      }
      if (priceOnly) ownDates = dates;
      if (globalIndices.length < 252) return null;
    }

    let revValues = new Array(closes.length).fill(NaN);
    let hasRevisions = false;
    if (signalMode === "revision" && !priceOnly) {
      try {
        // Evaluate's own Rev Metric (it read the sweep's picker, so a different choice
        // here was ignored); fiscal-year roll chain-linked out unless Roll adjust is off.
        ({ revValues, hasRevisions } = await loadRevisionValues(ticker, evalRevMetric, globalIndices, globalDates, rollAdj));
      } catch {}
    }

    const priceDates = ownDates ?? globalIndices.map(idx => globalDates[idx] || "");
    return priceCloses ? { closes, priceDates, globalIndices, revValues, hasRevisions, priceCloses } : { closes, priceDates, globalIndices, revValues, hasRevisions };
  }, [pairTickerA, pairTickerB, evalRevMetric, rollAdj, signalMode, dateRange, inputSelection]);

  const runEvaluate = useCallback(async () => {
    setEvalRunning(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    const token = runTokenRef.current;
    setEvalPriceContext(null);
    try {
      const globalDates = await getDates();
      if (runMode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
        setEvalRunning(false);
        return;
      }
      let closes: number[], priceDates: string[], globalIndices: number[],
        revValues: number[], hasRevisions: boolean;
      // Metric input (M5): `closes` is the signal, `priceCloses` the outcome series.
      let priceCloses: number[] | undefined;

      if (runMode === "basket" && basketMode === "combined") {
        if (basketTickers.length === 0) { setEvalRunning(false); return; }
        const basket = (buildBasketOhlc as any)(basketTickers, baskets);
        const basketData = await (getBasketOhlc as any)(basket, dateRange);
        if (!basketData || basketData.closes.length < 252) { setEvalRunning(false); return; }
        const dateMap = new Map<string, number>();
        for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
        globalIndices = [];
        closes = [];
        for (let i = 0; i < basketData.priceDates.length; i++) {
          const idx = dateMap.get(basketData.priceDates[i]) ?? -1;
          if (idx >= 0) { globalIndices.push(idx); closes.push(basketData.closes[i]); }
        }
        if (closes.length < 252) { setEvalRunning(false); return; }
        priceDates = globalIndices.map(idx => globalDates[idx] || "");
        revValues = new Array(closes.length).fill(NaN);
        hasRevisions = false;
      } else {
        const ticker =
          runMode === "pair" ? "__PAIR__" :
          runMode === "basket" ? (basketTickers[0] ?? "") :
          runMode === "single" ? selectedTicker :
          filteredByUniverse[0]?.ticker ?? "";
        if (!ticker) { setEvalRunning(false); return; }
        const data = await fetchSeriesData(ticker, globalDates);
        if (!data) { setEvalRunning(false); return; }
        ({ closes, priceDates, globalIndices, revValues, hasRevisions, priceCloses } = data);
      }

      // Apply the frequency toggle (grid parity — Evaluate previously ignored
      // it and always ran daily). W/M resample the series; W/D computes weekly
      // momentum projected back onto daily bars (same as the grid path).
      const evalFreqKey = runMode === "pair" ? "daily" : freqKey;
      const evalActualFreq = (runMode === "pair" ? "daily" : frequency) as string;
      let wodAgg: any = null;
      if (evalFreqKey === "weekly" || evalFreqKey === "monthly") {
        const ds = (weeklyDownsample as any)({ dates: priceDates, closes, adjCloses: closes }, evalFreqKey);
        if ((ds.closes as number[]).length < (evalFreqKey === "monthly" ? 24 : 52)) { setEvalRunning(false); return; }
        const map = ds.dailyIndexMap as number[];
        revValues = map.map((di) => revValues[di]);
        globalIndices = map.map((di) => globalIndices[di]);
        if (priceCloses) { const pc = priceCloses; priceCloses = map.map((di) => pc[di]); }
        closes = ds.closes as number[];
        priceDates = ds.dates as string[];
      } else if (evalActualFreq.endsWith("_on_daily") && (weeklyDownsample as any).aggregate) {
        wodAgg = (weeklyDownsample as any).aggregate(closes, priceDates, evalActualFreq === "monthly_on_daily" ? "monthly" : undefined);
      }
      const evalOnDailyDiv = evalActualFreq === "monthly_on_daily" ? 21 : 5;
      // Lookbacks are entered in trading days; on weekly / monthly bars they become bars
      // (63d = 13 weeks / 3 months), exactly as the grid divides them (momentumSweep).
      const coarseDiv = evalFreqKey === "weekly" ? 5 : evalFreqKey === "monthly" ? 21 : 1;
      const toBars = (days: number) => (coarseDiv === 1 ? days : Math.max(1, Math.round(days / coarseDiv)));
      const momFor = (lookback: number): (number | null)[] => {
        if (wodAgg) {
          const weeklyMom = computeMomentumReturn(wodAgg.prices, Math.max(1, Math.round(lookback / evalOnDailyDiv)));
          return ((expandWeeklyToDaily as any)(
            weeklyMom.map((v: number | null) => (v === null ? NaN : v)),
            wodAgg.weekIndex,
            closes.length
          ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
        }
        return computeMomentumReturn(closes, toBars(lookback));
      };

      const side = evalSide === "long" ? "buy" : "sell";
      const signalIndices: number[] = [];

      if (signalMode === "momentum") {
        const mom = momFor(momentumLookback);
        let prevAbove: boolean | null = null;
        for (let i = toBars(momentumLookback); i < closes.length; i++) {
          const val = mom[i];
          if (val === null) { prevAbove = null; continue; }
          const above = val >= evalThreshold;
          if (prevAbove !== null) {
            if (side === "buy" && !prevAbove && above) signalIndices.push(i);
            if (side === "sell" && prevAbove && !above) signalIndices.push(i);
          }
          prevAbove = above;
        }
      } else if (signalMode === "revision") {
        if (!hasRevisions) { setEvalRunning(false); return; }
        const rev = computeRevisionMomentum(revValues, toBars(evalRevLookback));
        let prevAbove: boolean | null = null;
        for (let i = toBars(evalRevLookback); i < rev.length; i++) {
          const val = rev[i];
          if (val === null) { prevAbove = null; continue; }
          const above = val >= evalThreshold;
          if (prevAbove !== null) {
            if (side === "buy" && !prevAbove && above) signalIndices.push(i);
            if (side === "sell" && prevAbove && !above) signalIndices.push(i);
          }
          prevAbove = above;
        }
      } else {
        const mom = momFor(momentumLookback);
        // One year in the series' own bars (W/D + M/D are projected onto daily bars).
        const window = evalFreqKey === "monthly" ? 12 : evalFreqKey === "weekly" ? 52 : 252;
        const warmup = toBars(momentumLookback) + window;
        let prevAbove: boolean | null = null;
        for (let i = warmup; i < closes.length; i++) {
          const pctile = computePercentileRank(mom, i, window);
          if (pctile === null) { prevAbove = null; continue; }
          const above = pctile >= evalThreshold;
          if (prevAbove !== null) {
            if (side === "buy" && !prevAbove && above) signalIndices.push(i);
            if (side === "sell" && prevAbove && !above) signalIndices.push(i);
          }
          prevAbove = above;
        }
      }

      signalIndices.sort((a, b) => a - b);
      if (token !== runTokenRef.current) return; // input switched mid-evaluate
      // Outcomes (and the Hit Conditions price features) on PRICE; the signal ran on `closes`.
      const outClose = priceCloses ?? closes;
      // Horizons stay calendar time on weekly / monthly bars (1M = 4 weeks / 1 month).
      const evalRes = (evaluateSignals as any)(outClose, priceDates, signalIndices, evalSide, targetReturn, minHold, null, "3M",
        evalFreqKey === "weekly" || evalFreqKey === "monthly" ? evalFreqKey : null);
      setEvalResult(evalRes);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: outClose,
        highs: outClose.slice(),
        lows: outClose.slice(),
        volumes: null,
        dates: priceDates,
        globalIndices,
        benchmarkPrices: null,
        mode: runMode === "pair" ? "pair" : "single",
        pairLegA: runMode === "pair" ? pairTickerA : undefined,
        pairLegB: runMode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvalRunning(false);
    }
  }, [runMode, selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, baskets,
      dateRange, signalMode, momentumLookback, evalThreshold, evalRevLookback, evalRevMetric,
      evalSide, targetReturn, minHold, fetchSeriesData, filteredByUniverse, frequency, freqKey]);

  const setupLabel = useMemo(() => {
    const hLabel = MOMENTUM_HORIZONS.find(h => h.days === momentumLookback)?.label ?? `${momentumLookback}d`;
    if (signalMode === "momentum") return `Mom ${hLabel} >${(evalThreshold * 100).toFixed(0)}% cross`;
    if (signalMode === "revision") return `Rev ${evalRevLookback}d >${(evalThreshold * 100).toFixed(0)}% cross (${evalRevMetric})`;
    return `Pctile ${hLabel} >${(evalThreshold * 100).toFixed(0)}th cross`;
  }, [signalMode, momentumLookback, evalThreshold, evalRevLookback, evalRevMetric]);

  const tickerLabel = useMemo(() =>
    runMode === "pair" ? `${pairTickerA || "A"}/${pairTickerB || "B"}` :
    runMode === "single" ? selectedTicker || "—" :
    filteredByUniverse[0]?.ticker || "—",
    [runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse]
  );

  // ── Research → Charts hand-off + Screen this config (§8.2 / §8.3) ──
  // Evaluate is single-ticker and the sweep engine has no config-list entry
  // point, so Screen = one-config Evaluate over the current scope (universe /
  // basket stocks / single). Filter + last screen persist (small) across the
  // Charts round-trip.
  const [firingMode, setFiringMode] = usePersistedState<FiringMode>("mom:firing-mode", "all");
  const [firingN, setFiringN] = usePersistedState<number>("mom:firing-n", 5);
  const [screenRows, setScreenRows] = usePersistedState<ScreenRow[] | null>("mom:screenRows", null);
  const [screenMeta, setScreenMeta] = usePersistedState<ScreenMeta | null>("mom:screenMeta", null);
  const [screening, setScreening] = useState(false);
  const [screenProgress, setScreenProgress] = useState({ current: 0, total: 0 });
  const screeningRef = useRef(false);

  const evalTicker = useMemo(() => {
    if (runMode === "pair" || runMode === "pairCombo") return null;
    if (runMode === "basket") return basketMode === "combined" ? null : basketTickers[0] ?? null;
    const t = runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
    return t && !isBasketTicker(t) ? t : null;
  }, [runMode, basketMode, basketTickers, selectedTicker, filteredByUniverse]);

  const screenScope = useMemo((): { tickers: string[]; label: string } | null => {
    if (runMode === "universe") return { tickers: filteredTickers.map((t: any) => t.ticker), label: `universe (${filteredTickers.length})` };
    if (runMode === "basket" && basketMode === "stocks") return basketTickers.length ? { tickers: basketTickers, label: `basket (${basketTickers.length})` } : null;
    if (runMode === "single" && selectedTicker && !isBasketTicker(selectedTicker)) return { tickers: [selectedTicker], label: selectedTicker };
    return null;
  }, [runMode, basketMode, basketTickers, selectedTicker, filteredTickers]);

  const momConfigLabel = useCallback((cfg: ScreenCfg) => {
    const hLabel = MOMENTUM_HORIZONS.find(h => h.days === cfg.lookback)?.label ?? `${cfg.lookback}d`;
    if (cfg.signalMode === "momentum") return `Mom ${hLabel} >${(cfg.threshold * 100).toFixed(0)}% cross [${cfg.side}]`;
    if (cfg.signalMode === "revision") return `Rev ${cfg.revLookback}d >${(cfg.threshold * 100).toFixed(0)}% cross (${cfg.revMetric}) [${cfg.side}]`;
    const up = (cfg.cross ?? (cfg.side === "long" ? "up" : "down")) === "up";
    return `Pctile ${hLabel} ${up ? "↑" : "↓"}${(cfg.threshold * 100).toFixed(0)}th cross [${cfg.side}]`;
  }, []);

  const momScreenSettings = useMemo((): MomScreenSettings => ({ dateRange, inputSelection, frequency: frequency as string, freqKey }), [dateRange, inputSelection, frequency, freqKey]);
  const evalOneTicker = useCallback((t: string, globalDates: string[], cfg: ScreenCfg) => evalMomScreenTicker(t, globalDates, cfg, momScreenSettings), [momScreenSettings]);


  const runScreen = useCallback(async (cfg: ScreenCfg, scope: { tickers: string[]; label: string }) => {
    if (screeningRef.current) return;
    screeningRef.current = true;
    setScreening(true);
    setScreenRows(null);
    setScreenMeta({ label: momConfigLabel(cfg), scope: scope.label, total: scope.tickers.length, cfg, frequency });
    setScreenProgress({ current: 0, total: scope.tickers.length });
    const rows: ScreenRow[] = [];
    const token = runTokenRef.current;
    try {
      const globalDates = await getDates();
      let next = 0;
      let done = 0;
      const lane = async () => {
        while (next < scope.tickers.length && token === runTokenRef.current) {
          const t = scope.tickers[next++];
          try {
            const r = await evalOneTicker(t, globalDates, cfg);
            if (r) {
              const lastBar = r.dates[r.dates.length - 1] ?? "";
              if (r.signalIndices.length > 0) {
                const bt = (evaluateSignals as any)(r.prices, r.dates, r.signalIndices, cfg.side, targetReturn, minHold, null, "3M",
                  freqKey === "weekly" || freqKey === "monthly" ? freqKey : null);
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
      if (token === runTokenRef.current) setScreenRows(rows);
      setScreening(false);
      screeningRef.current = false;
    }
  }, [evalOneTicker, targetReturn, minHold, momConfigLabel, frequency, setScreenRows, setScreenMeta]);

  const currentEvalCfg = useMemo((): ScreenCfg => ({ signalMode, lookback: momentumLookback, threshold: evalThreshold, side: evalSide, revMetric: evalRevMetric, revLookback: evalRevLookback, rollAdjust: rollAdj }),
    [signalMode, momentumLookback, evalThreshold, evalSide, evalRevMetric, evalRevLookback, rollAdj]);

  const bestConfigOf = (r: MomentumTickerResult) => r.configs.reduce((a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), r.configs[0]);
  const isBuyCategory = (cat: string) => ["momentum_buy", "reversal_buy", "oversold_quality"].includes(cat);

  const handlePlotRow = useCallback(async (r: MomentumTickerResult) => {
    const best = bestConfigOf(r);
    if (!best) return;
    const catLabel = SIGNAL_CATEGORY_META[best.bestCategory]?.label ?? best.bestCategory;
    const singleName = !(isBasketTicker(r.ticker) || r.ticker.includes("/"));
    const mSeries = singleName ? metricHandoffSeries(inputSelection) : undefined;
    // The revision leg as the sweep read it (roll-adjusted when Roll adjust is on).
    const revLeg = best.config.revisionMetric && singleName ? await revisionChartMetric(r.ticker, best.config.revisionMetric, rollAdj) : best.config.revisionMetric;
    // The best class's entry dates as markers (live run only: a saved run keeps no per-signal data).
    const entries = best.categories.find((c) => c.category === best.bestCategory)?.entries;
    const barDates: string[] | undefined = r.priceContext?.dates;
    const dir = isBuyCategory(best.bestCategory) ? "up" : "down";
    const signals = entries && barDates
      ? entries.map((i) => barDates[i]).filter((d): d is string => !!d).map((date) => ({ date, direction: dir, label: catLabel }))
      : [];
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: r.ticker,
      ...(mSeries ? { series: mSeries } : {}),
      label: `Mom ${best.config.lookbackLabel} × Rev ${best.config.revisionLookback}d (${best.config.revisionMetric}) — ${catLabel}`,
      source: "research:momentum",
      indicators: momHandoffIndicators("momentum", best.config.lookback, frequency),
      // The category conditions on BOTH legs: show the revision metric under price.
      extraSeries: revLeg ? [{ kind: "metric", metric: revLeg }] : undefined,
      ...(signals.length ? { signals } : {}),
    });
  }, [inputSelection, frequency, rollAdj]);

  /** Screen one given config under one category (the internals of handleScreenRow). */
  const screenMomConfig = useCallback((config: MomentumConfigResult["config"], cat: string) => {
    if (!screenScope) return;
    const buy = isBuyCategory(cat);
    // Entry quantile per category (momentumSweep): momentum_buy / reversal_sell fire on entering
    // the TOP quantile; reversal_buy / momentum_sell the bottom; oversold_quality / value_trap the deep bottom.
    const top = cat === "momentum_buy" || cat === "reversal_sell";
    const deep = cat === "oversold_quality" || cat === "value_trap";
    const cfg: ScreenCfg = {
      signalMode: "percentile",
      lookback: config.lookback,
      threshold: top ? +(1 - momThreshold).toFixed(4) : deep ? +(momThreshold / 2).toFixed(4) : momThreshold,
      side: buy ? "long" : "short",
      cross: top ? "up" : "down",
      revMetric: config.revisionMetric,
      revLookback: config.revisionLookback,
    };
    setSignalMode(cfg.signalMode);
    setMomentumLookback(cfg.lookback);
    setEvalThreshold(cfg.threshold);
    setEvalSide(cfg.side);
    setEvalRevMetric(cfg.revMetric);
    setEvalRevLookback(cfg.revLookback);
    setActiveTab("evaluate");
    void runScreen(cfg, screenScope);
  }, [screenScope, momThreshold, runScreen]);

  /** Copy the row's best config into Evaluate (percentile mode = the momentum leg of the category), switch tab, screen the scope. */
  const handleScreenRow = useCallback((r: MomentumTickerResult) => {
    const best = bestConfigOf(r);
    if (!best) return;
    screenMomConfig(best.config, best.bestCategory);
  }, [screenMomConfig]);

  /** Universe ranking → Screen: the real config (by label) from the name where it scored best, under that side's best category. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs?.find((c) => momRankLabel(c.config) === r.label);
    const cat = cfg ? momRankSideCategory(cfg, r.side) : null;
    if (cfg && cat) screenMomConfig(cfg.config, cat.category);
  };

  const evalPlotKey = useMemo(() => JSON.stringify([evalTicker, currentEvalCfg, frequency]), [evalTicker, currentEvalCfg, frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const handlePlotEval = useCallback(async () => {
    if (!evalTicker || !evalResult || evalPlotStale) return;
    const label = momConfigLabel(currentEvalCfg);
    const dir = evalSide === "long" ? "up" : "down";
    // Revision: plot the series the signal read (roll-adjusted when Roll adjust is on).
    const revSeries = signalMode === "revision" ? await revisionChartMetric(evalTicker, evalRevMetric, rollAdj) : evalRevMetric;
    const h = momHandoff(signalMode, momentumLookback, frequency, revSeries, evalRevLookback);
    const mSeries = h.series ? undefined : metricHandoffSeries(inputSelection); // M5: plot the signal metric
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalTicker,
      label,
      source: "research:momentum",
      ...h,
      ...(mSeries ? { series: mSeries } : {}),
      signals: ((evalResult.signals ?? []) as any[]).filter((s) => s?.date).map((s) => ({ date: s.date, direction: dir, label })),
    });
  }, [inputSelection, evalTicker, evalResult, evalPlotStale, momConfigLabel, currentEvalCfg, evalSide, signalMode, momentumLookback, frequency, evalRevMetric, evalRevLookback, rollAdj]);

  const handlePlotScreenRow = useCallback(async (row: ScreenRow) => {
    if (!screenMeta) return;
    const { cfg } = screenMeta;
    const dir = cfg.side === "long" ? "up" : "down";
    const revSeries = cfg.signalMode === "revision" ? await revisionChartMetric(row.ticker, cfg.revMetric, cfg.rollAdjust ?? rollAdj) : cfg.revMetric;
    const h = momHandoff(cfg.signalMode, cfg.lookback, screenMeta.frequency, revSeries, cfg.revLookback);
    const mSeries = h.series ? undefined : metricHandoffSeries(inputSelection); // M5: plot the signal metric
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: row.ticker,
      label: screenMeta.label,
      source: "research:momentum",
      ...h,
      ...(mSeries ? { series: mSeries } : {}),
      signals: row.signals.map((s) => ({ date: s.date, direction: dir, label: screenMeta.label })),
    });
  }, [inputSelection, screenMeta, rollAdj]);

  const evalBarsSince = useMemo(() => {
    if (!evalResult?.lastSignalDate || !evalPriceContext?.dates) return null;
    const idx = (evalPriceContext.dates as string[]).lastIndexOf(evalResult.lastSignalDate);
    return idx >= 0 ? evalPriceContext.dates.length - 1 - idx : null;
  }, [evalResult, evalPriceContext]);

  const firingRows = useMemo(() => (screenRows ?? []).filter((r) => firingPass(r.barsSince, firingMode, firingN)), [screenRows, firingMode, firingN]);
  const cfScreen = useColumnFilters(MOM_SCREEN_COLUMNS, { persistKey: "momentum-opt-screen" });
  const shownScreenRows = useMemo(() => cfScreen.apply(firingRows), [cfScreen.apply, firingRows]);

  // ── Column filters (main results table) — displayed units: hit/avg in %. ──
  const resultColumns = useMemo<FilterColumn<any>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "signal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => r.currentSignal },
    { key: "category", type: "cat", label: optFilterLabel("bestSignal"), get: (r) => r.bestCategory },
    { key: "signals", type: "num", label: optFilterLabel("signals"), get: (r) => momBestSummary(r)?.count ?? null },
    ...MOM_HORIZONS_SHOWN.map((h): FilterColumn<any> => ({
      key: `hit-${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label, band: returnMode === "band" }),
      get: (r) => { const s = momBestSummary(r); return s ? x100(returnMode === "band" ? (s.bandHitRate?.[h.label] ?? s.hitRate[h.label]) : s.hitRate[h.label]) : null; },
    })),
    ...MOM_HORIZONS_SHOWN.map((h): FilterColumn<any> => ({
      key: `avg-${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }), get: (r) => x100(momBestSummary(r)?.avgReturn[h.label]),
    })),
    ...MOM_HORIZONS_SHOWN.map((h): FilterColumn<any> => ({
      key: `pf-${h.label}`, type: "num", label: optFilterLabel("pf", { h: h.label }), get: (r) => momBestSummary(r)?.profitFactor[h.label] ?? null,
    })),
    { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => r.bestScore },
  ], [returnMode]);
  const cf = useColumnFilters(resultColumns, { persistKey: "momentum-opt-results" });

  // Input Series change (M5): a metric switch clears every result table and invalidates
  // in-flight runs (handler, not an effect: preset hydration keeps restored results).
  const onInputSelectionChange = useCallback((next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      runTokenRef.current++;
      setResults([]);
      rank.clear();
      setEvalResult(null);
      setEvalRanKey(null);
      setEvalPriceContext(null);
      setScreenRows(null);
    }
    setInputSelection(next);
  }, [inputSelection, setInputSelection, setResults, rank.clear, setEvalResult, setScreenRows]);
  const metricNote = signalNote(inputSelection);
  const metricNoteFull = metricNote && (runMode === "pair" || runMode === "pairCombo" || (runMode === "basket" && basketMode === "combined"))
    ? `${metricNote} (pairs and combined baskets run on price)` : metricNote;

  const runOptimizer = useCallback(async () => {
    setRunning(true);
    setResults([]);
    rank.clear();
    cancelRef.current = false;
    const token = ++runTokenRef.current;
    const globalDates = await getDates();

    let tickersToRun: { ticker: string; name: string; pairA?: string; pairB?: string }[];

    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
        setRunning(false); return;
      }
      tickersToRun = [{ ticker: `${pairTickerA}/${pairTickerB}`, name: `${pairTickerA}/${pairTickerB}` }];
    } else if (runMode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) { setRunning(false); return; }
      tickersToRun = pairComboPicker.pairs.map((p: any) => ({
        ticker: p.label, name: p.label, pairA: p.a, pairB: p.b,
      }));
    } else if (runMode === "single") {
      tickersToRun = filteredByUniverse.filter(t => t.ticker === selectedTicker);
    } else if (runMode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) { setRunning(false); return; }
        const basket = (buildBasketOhlc as any)(basketTickers, baskets);
        tickersToRun = [{ ticker: `BASKET:${basket.name}`, name: `BASKET:${basket.name}` }];
      } else {
        tickersToRun = basketTickers.map(t =>
          filteredByUniverse.find(m => m.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t }
        );
      }
    } else {
      tickersToRun = filteredTickers;
    }

    if (tickersToRun.length === 0) { setRunning(false); return; }

    setProgress({ current: 0, total: tickersToRun.length });
    const combinedBasket =
      runMode === "basket" && basketMode === "combined"
        ? (buildBasketOhlc as any)(basketTickers, baskets)
        : null;

    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/momentumSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (MomentumTickerResult | null)[] = new Array(tickersToRun.length).fill(null);
    let completed = 0;
    const flush = () => { if (token === runTokenRef.current) setResults(slots.filter((r): r is MomentumTickerResult => r != null)); };

    const runItem = async (s: number) => {
      const entry = tickersToRun[s];
      try {
        let ownDates: string[] | null = null;
        let globalIndices: number[], closes: number[],
          revValues: number[], hasRevisions: boolean;
        // Metric input (M5): `closes` = signal, `priceCloses` = traded price (per-ticker items;
        // pairs and the combined basket run on price).
        let priceCloses: number[] | undefined;

        if (runMode === "pair" || runMode === "pairCombo") {
          const legA = runMode === "pairCombo" ? entry.pairA! : pairTickerA;
          const legB = runMode === "pairCombo" ? entry.pairB! : pairTickerB;
          const ratio = await getYahooPairsRatio(legA, legB, globalDates);
          if (!ratio || ratio.indices.length < 252) return;
          globalIndices = ratio.indices.slice();
          closes = ratio.prices.slice();
          revValues = new Array(globalIndices.length).fill(NaN);
          hasRevisions = false;
        } else if (combinedBasket) {
          const basketData = await (getBasketOhlc as any)(combinedBasket, dateRange);
          if (!basketData || basketData.closes.length < 252) return;
          const dateMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
          globalIndices = [];
          closes = [];
          for (let i = 0; i < basketData.priceDates.length; i++) {
            const idx = dateMap.get(basketData.priceDates[i]) ?? -1;
            if (idx >= 0) { globalIndices.push(idx); closes.push(basketData.closes[i]); }
          }
          if (closes.length < 252) return;
          revValues = new Array(closes.length).fill(NaN);
          hasRevisions = false;
        } else {
          globalIndices = [];
          closes = [];
          // A price-only name keeps every bar on its own dates; `i` stands in for the axis index.
          const priceOnly = await isPriceOnlyName(entry.ticker);
          if (isMetricInput(inputSelection)) {
            const ss = await loadSignalSeries(entry.ticker, inputSelection, { dateRange, minBars: 252 });
            if (!ss) return;
            const ax = signalOntoAxis(ss, globalDates, priceOnly);
            ({ globalIndices, closes, ownDates } = ax);
            priceCloses = ax.priceCloses;
          } else if (inputSelection.kind === "workbook") {
            const wb = await fetchWorkbookSeriesForTicker(entry.ticker, inputSelection);
            if (!wb || wb.closes.length < 252) return;
            const dateMap = new Map<string, number>();
            for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
            for (let i = 0; i < wb.closes.length; i++) {
              const idx = priceOnly ? i : dateMap.get(wb.priceDates[i] ?? "");
              if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(wb.closes[i]); }
            }
            if (priceOnly) ownDates = wb.priceDates.slice(0, closes.length) as string[];
          } else {
            const raw = withPriceVariant(await (fetchTickerOHLCV as any)(entry.ticker), priceVariantOf(inputSelection));
            if (!raw || (raw as any).adjCloses.length < 252) return;
            const filtered = (filterByDateRange as any)(raw, dateRange);
            const dates = filtered.dates.slice(0, filtered.adjCloses.length);
            const dateMap = new Map<string, number>();
            for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
            for (let i = 0; i < filtered.adjCloses.length; i++) {
              const idx = priceOnly ? i : dateMap.get(dates[i]);
              if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(filtered.adjCloses[i]); }
            }
            if (priceOnly) ownDates = dates;
          }
          if (globalIndices.length < 252) return;
          revValues = new Array(closes.length).fill(NaN);
          hasRevisions = false;
          try {
            // Price-only names have no estimates to load. Fiscal-year roll chain-linked
            // out unless Roll adjust is off (lib/revisionSeries).
            if (!(priceOnly || (entry as any).priceOnly)) {
              ({ revValues, hasRevisions } = await loadRevisionValues(entry.ticker, selectedRevMetric, globalIndices, globalDates, rollAdj));
            }
          } catch {}
        }

        const priceDates = ownDates ?? globalIndices.map(idx => globalDates[idx] || "");
        const actualFreq = (runMode === "pair" || runMode === "pairCombo" ? "daily" : frequency) as string;
        const fKey = runMode === "pair" || runMode === "pairCombo" ? "daily" : freqKey;

        // Resample for weekly
        const resampledData = (weeklyDownsample as any)({ dates: priceDates, closes, adjCloses: closes }, fKey);
        const rawPrices = priceCloses ?? closes;
        let weeklyAgg: any = null;
        let effectivePrices: number[];

        if (actualFreq.endsWith("_on_daily") && (weeklyDownsample as any).aggregate) {
          weeklyAgg = (weeklyDownsample as any).aggregate(closes, priceDates, actualFreq === "monthly_on_daily" ? "monthly" : undefined);
          effectivePrices = closes;
        } else {
          effectivePrices = resampledData.closes;
        }

        const minLength = fKey === "weekly" ? 52 : fKey === "monthly" ? 24 : 252;
        const effLen = actualFreq.endsWith("_on_daily") ? closes.length : effectivePrices.length;
        if (effLen < minLength) return;

        const payload: MomentumSweepPayload = {
          closes, effectivePrices, weeklyAgg, resampledData, actualFreq, fKey,
          hasRevisions, revValues, selectedRevMetric,
          momThreshold, revThreshold, returnMode, bandMin, bandMax, targetReturn, minHold,
          ...(priceCloses ? { priceCloses } : {}),
        };
        const sweep = await sweepPool.run<MomentumSweepResult>(
          { type: "run", payload },
          () => runMomentumSweep(payload),
        );
        if (!sweep) return;
        const { configs: configResults, bestConfig, currentSignal } = sweep;

        const priceContext = {
          prices: rawPrices,
          highs: rawPrices.slice(),
          lows: rawPrices.slice(),
          volumes: null,
          dates: priceDates,
          globalIndices: globalIndices.slice(),
          benchmarkPrices: null,
          mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
          pairLegA: runMode === "pairCombo" ? entry.pairA : runMode === "pair" ? pairTickerA : undefined,
          pairLegB: runMode === "pairCombo" ? entry.pairB : runMode === "pair" ? pairTickerB : undefined,
        };

        slots[s] = {
          ticker: entry.ticker,
          name: entry.name,
          configs: configResults,
          bestCategory: SIGNAL_CATEGORY_META[bestConfig.bestCategory].label,
          bestScore: bestConfig.bestScore,
          currentSignal,
          priceContext,
        };
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickersToRun.length });
        if (completed % 5 === 0 || completed === tickersToRun.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickersToRun.length) }, async () => {
        while (nextIdx < tickersToRun.length && !cancelRef.current && token === runTokenRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    if (token !== runTokenRef.current) { setRunning(false); return; } // input switched mid-run
    flush();
    persistResults(slots.filter(Boolean) as any);
    rank.finish(slots.filter(Boolean));
    setRunning(false);
  }, [rank.clear, rank.finish, filteredByUniverse, selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode,
      baskets, selectedRevMetric, rollAdj, momThreshold, revThreshold, targetReturn, runMode, returnMode,
      bandMin, bandMax, minHold, frequency, freqKey, dateRange, pairComboPicker.pairs,
      inputSelection, filteredTickers]);
  useOptimizerRunAll(runOptimizer); // unified /optimizers "Run selected" fan-out

  // ── Serialize / hydrate ──

  const serializeState = useCallback(() => ({
    selectedTicker,
    pairTickerA,
    pairTickerB,
    basketTickers,
    basketSourceId,
    basketMode,
    targetReturn,
    selectedRevMetric,
    momThreshold,
    revThreshold,
    mode: runMode,
    results: persistedSnapshot(),
    expandedTicker,
    sortBy,
    returnMode,
    bandMin,
    bandMax,
    frequency,
    pairCombo: pairComboPicker.serialize(),
    inputSelection,
    colFilters: cf.filters,
    colFiltersScreen: cfScreen.filters,
    universePin: universePin.serialize(),
  }), [selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, targetReturn,
      selectedRevMetric, momThreshold, revThreshold, runMode, results, expandedTicker, sortBy,
      returnMode, bandMin, bandMax, frequency, pairComboPicker, inputSelection, cf.filters, cfScreen.filters, universePin.serialize, basketSourceId]);

  const hydrateState = useCallback((saved: any) => {
    if (!saved) return;
    if (saved.selectedTicker) { setSelectedTicker(saved.selectedTicker); tickerSetRef.current = true; }
    if (saved.pairTickerA) setPairTickerA(saved.pairTickerA);
    if (saved.pairTickerB) setPairTickerB(saved.pairTickerB);
    if (saved.mode === "single" || saved.mode === "universe" || saved.mode === "pair" ||
        saved.mode === "pairCombo" || saved.mode === "basket") setRunMode(saved.mode);
    if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);
    if (Array.isArray(saved.basketTickers)) setBasketTickers(saved.basketTickers.filter((t: any) => typeof t === "string"));
    if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
    if (saved.basketMode === "stocks" || saved.basketMode === "combined") setBasketMode(saved.basketMode);
    if (typeof saved.targetReturn === "number") setTargetReturn(saved.targetReturn);
    if (saved.returnMode) setReturnMode(saved.returnMode);
    if (typeof saved.bandMin === "number") setBandMin(saved.bandMin);
    if (typeof saved.bandMax === "number") setBandMax(saved.bandMax);
    if (saved.selectedRevMetric) setSelectedRevMetric(saved.selectedRevMetric);
    if (typeof saved.momThreshold === "number") setMomThreshold(saved.momThreshold);
    if (typeof saved.revThreshold === "number") setRevThreshold(saved.revThreshold);
    if (Array.isArray(saved.results)) setResults(saved.results);
    if (saved.expandedTicker !== undefined) setExpandedTicker(saved.expandedTicker);
    if (saved.sortBy) setSortBy(saved.sortBy);
    if (saved.frequency === "daily" || saved.frequency === "weekly" || saved.frequency === "monthly" || saved.frequency === "weekly_on_daily" || saved.frequency === "monthly_on_daily") {
      setFrequency(saved.frequency);
    } else if (saved.timeframe === "weekly") {
      setFrequency("weekly");
    }
    if (saved.inputSelection && typeof saved.inputSelection === "object") {
      const sel = saved.inputSelection;
      if (sel.kind === "close") setInputSelection({ kind: "close" as any });
      else if (sel.kind === "workbook" && typeof sel.metric === "string") setInputSelection({ kind: "workbook", metric: sel.metric });
    }
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (saved.colFiltersScreen !== undefined) cfScreen.setAll(saved.colFiltersScreen);
    if ("universePin" in saved) universePin.hydrate(saved.universePin);
  }, [pairComboPicker, setResults, setFrequency, setInputSelection, setBasketMode, cf.setAll, cfScreen.setAll, universePin.hydrate]);

  const [wsSave, wsLoad] = useRankWorkspace(serializeState, hydrateState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("momentum-optimizer", wsSave, wsLoad);

  // Presets capture settings only — not the run target, results, or view state.
  const captureForPreset = useCallback(() => {
    const { selectedTicker: _t, pairTickerA: _a, pairTickerB: _b, results: _r, expandedTicker: _e, sortBy: _s, ...rest } = serializeState() as any;
    return rest;
  }, [serializeState]);

  // ── Derived sorted results ──

  // Rank by picks each config's best signal and the ticker's best config (bestRank);
  // the shown Score (bestScore) stays the 0–100 blend of whatever got picked.
  const scoredResults = useMemo(() =>
    results.map(r => {
      const configs = r.configs.map(cfg => {
        let bestScore = -Infinity, bestRank = -Infinity;
        let bestCategory = cfg.bestCategory;
        for (const cat of cfg.categories) {
          const isBuy = ["momentum_buy", "reversal_buy", "oversold_quality"].includes(cat.category);
          const dir = isBuy ? "buy" : "sell";
          const rk = rankValueByMode(cat.summary, cat.composite.score, dir, scoreWeights);
          if (rk > bestRank) { bestRank = rk; bestScore = (pickBestByRankMode as any)(cat.summary, cat.composite.score, dir, scoreWeights); bestCategory = cat.category; }
        }
        return { ...cfg, bestScore, bestRank, bestCategory };
      });
      const top = configs.reduce<(typeof configs)[number] | null>((a, b) => (!a || b.bestRank > a.bestRank ? b : a), null);
      return { ...r, configs, bestScore: top ? top.bestScore : -Infinity };
    }),
    [results, scoreWeights]
  );

  const sortedResults = useMemo(() => {
    const arr = [...scoredResults];
    if (sortBy === "score") arr.sort((a, b) => b.bestScore - a.bestScore);
    else if (sortBy === "ticker") arr.sort((a, b) => a.ticker.localeCompare(b.ticker));
    else arr.sort((a, b) => a.currentSignal.localeCompare(b.currentSignal));
    return arr;
  }, [scoredResults, sortBy]);

  // Header click-sort (layers on top of the sortBy button order)
  const headerSort = useTableSort<(typeof scoredResults)[number]>("", "desc", "desc", "momentum-main");
  const filteredResults = useMemo(() => cf.apply(sortedResults) as typeof sortedResults, [cf.apply, sortedResults]);
  const displayResults = headerSort.apply(filteredResults, (r, key) => {
    if (key === "ticker") return r.ticker;
    if (key === "signal") return r.currentSignal;
    if (key === "category") return r.bestCategory;
    if (key === "score") return r.bestScore;
    if (key === "signals") return momBestSummary(r)?.count ?? null;
    const bestCfg = r.configs.reduce((a, b) => (a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b, r.configs[0]);
    const bestSummary: any = bestCfg?.categories.reduce((a, b) => a.composite.score > b.composite.score ? a : b, bestCfg.categories[0])?.summary;
    if (!bestSummary) return null;
    if (key.startsWith("hit-")) {
      const label = key.slice(4);
      return returnMode === "band" ? (bestSummary.bandHitRate?.[label] ?? bestSummary.hitRate[label]) : bestSummary.hitRate[label];
    }
    if (key.startsWith("avg-")) return bestSummary.avgReturn[key.slice(4)];
    if (key.startsWith("pf-")) return bestSummary.profitFactor[key.slice(3)];
    return null;
  });

  const exportCsv = () => {
    if (!displayResults || displayResults.length === 0) return;
    const horizons = FORWARD_HORIZONS.filter((_, i) => i >= 2);
    const rows = displayResults.map(r => {
      const bestCfg = r.configs.reduce((a, b) => (a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b, r.configs[0]);
      const bestCatResult = bestCfg?.categories.reduce((a, b) => a.composite.score > b.composite.score ? a : b, bestCfg.categories[0])?.summary;
      const row: Record<string, any> = {
        ticker: r.ticker,
        name: r.name,
        currentSignal: r.currentSignal,
        bestCategory: r.bestCategory,
        signals: bestCatResult?.count ?? null,
        bestScore: r.bestScore,
      };
      horizons.forEach(h => {
        row[`hitRate_${h.label}`] = bestCatResult?.hitRate[h.label] ?? null;
        row[`avgReturn_${h.label}`] = bestCatResult?.avgReturn[h.label] ?? null;
      });
      return row;
    });
    const keys = Object.keys(rows[0] || {});
    const csv = [keys.join(","), ...rows.map(r => keys.map(k => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "momentum_optimizer.csv";
    a.click();
  };

  const signalBadgeClass = (signal: string): string => {
    switch (signal) {
      case "Deep Value": return "bg-emerald-600/30 text-emerald-800 dark:text-emerald-400 border-emerald-600/40";
      case "Oversold Quality": return "bg-green-600/20 text-green-800 dark:text-green-400 border-green-600/30";
      case "Momentum Long": return "bg-blue-600/20 text-blue-800 dark:text-blue-400 border-blue-600/30";
      case "Overbought Fade": return "bg-orange-600/20 text-orange-800 dark:text-orange-400 border-orange-600/30";
      case "Momentum Short": return "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
      case "Value Trap": return "bg-red-800/30 text-red-900 dark:text-red-300 border-red-800/40";
      default: return "bg-muted text-muted-foreground border-border";
    }
  };

  // ── Render ──

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">Momentum / Reversal</h2>
        <div className="flex gap-px">
          <Hinted id="mom-view-optimize"><button
            data-testid="mom-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="mom-view-evaluate"><button
            data-testid="mom-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize" ? "Search parameter space by hit rate" : "Score one specific setup"}
        </span>
        <div className="flex items-center gap-1 ml-auto">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
          <div className="flex items-center gap-0.5">
            {DATE_PRESETS.map((preset: any) => (
              <Hinted key={preset.value} id={`mom-date-preset-${preset.value}`}><button
               
                data-testid={`mom-date-preset-${preset.value}`}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === preset.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                onClick={() => { setDatePreset(preset.value); setDateRange(createDateRangeFromPreset(preset.value as any)); }}
              >{preset.label}</button></Hinted>
            ))}
          </div>
          <DateInput
            data-testid="mom-date-start"
            value={(dateRange as any).start ?? ""}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...(dateRange as any), start: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          />
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <DateInput
            data-testid="mom-date-end"
            value={(dateRange as any).end ?? ""}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...(dateRange as any), end: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          />
        </div>
      </div>

      {activeTab === "evaluate" ? (
        <>
          {/* Evaluate toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {(["single", "pair"] as const).map(m => (
                    <Hinted key={m} id={`mom-eval-mode-${m}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setRunMode(m)}
                      data-testid={`mom-eval-mode-${m}`}
                    >{m === "single" ? "Single" : "Pair"}</button></Hinted>
                  ))}
                </div>
              </div>
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredByUniverse}
                      value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
                      onChange={setSelectedTicker}
                      label="Ticker"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={filteredByUniverse[0]?.ticker ?? null} />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                    <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="momentum" label="" symbols={metricCoverageSymbols(selectedTicker)} allowMetric />
                  </div>
                </div>
              )}
              {runMode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredByUniverse} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredByUniverse} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                </>
              )}
              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="mom-eval-side-long"><button data-testid="mom-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("long")}
                  >Long</button></Hinted>
                  <Hinted id="mom-eval-side-short"><button data-testid="mom-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("short")}
                  >Short</button></Hinted>
                </div>
              </div>
              {/* Signal Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Mode</label>
                <div className="flex gap-px">
                  {(["momentum", "revision", "percentile"] as const).map(m => (
                    <Hinted key={m} id={`mom-eval-signal-mode-${m}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${signalMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setSignalMode(m)}
                      disabled={m === "revision" && revisionBlocked}
                      data-testid={`mom-eval-signal-mode-${m}`}
                    >{m === "momentum" ? "Momentum" : m === "revision" ? "Revision" : "Percentile"}</button></Hinted>
                  ))}
                  <HintExplainer id="mom-eval-signal-mode" />
                </div>
              </div>
              {(signalMode === "momentum" || signalMode === "percentile") && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Lookback</label>
                  <Hinted id="mom-eval-lookback"><select data-testid="mom-eval-lookback"
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                    value={momentumLookback}
                    onChange={e => setMomentumLookback(Number(e.target.value))}
                  >
                    {MOMENTUM_HORIZONS.map(h => <option key={h.days} value={h.days}>{h.label}</option>)}
                  </select></Hinted>
                </div>
              )}
              {signalMode === "revision" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Rev Metric</label>
                    <MetricPicker
                      value={evalRevMetric}
                      onChange={setEvalRevMetric}
                      metrics={availableRevMetrics}
                      testId="mom-eval-rev-metric"
                      triggerClassName="h-7 text-[11px] font-mono min-w-[100px]"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Rev Lookback</label>
                    <Hinted id="mom-eval-rev-lookback"><select data-testid="mom-eval-rev-lookback"
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                      value={evalRevLookback}
                      onChange={e => setEvalRevLookback(Number(e.target.value))}
                    >
                      {REVISION_HORIZONS.map(h => <option key={h.days} value={h.days}>{h.label}</option>)}
                    </select></Hinted>
                  </div>
                </>
              )}
              {/* Threshold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {signalMode === "percentile" ? "Pctile Thresh" : "Threshold %"}
                </label>
                <Hinted id="mom-eval-threshold"><input data-testid="mom-eval-threshold"
                  type="number"
                  step={signalMode === "percentile" ? 0.05 : 1}
                  min={signalMode === "percentile" ? 0.01 : -100}
                  max={signalMode === "percentile" ? 0.99 : 1000}
                  value={signalMode === "percentile" ? evalThreshold : +(evalThreshold * 100).toFixed(4)}
                  onChange={e => setEvalThreshold(signalMode === "percentile" ? parseFloat(e.target.value) || 0.5 : (parseFloat(e.target.value) || 5) / 100)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[75px]"
                 
                /></Hinted>
              </div>
              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="mom-eval-target"><input data-testid="mom-eval-target"
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={e => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>
              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="mom-eval-hold"><input data-testid="mom-eval-hold"
                  type="number"
                  min={0}
                  max={252}
                  value={minHold}
                  onChange={e => setMinHold(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>
              {/* Run button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="mom-eval-run"><button
                  data-testid="mom-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={runEvaluate}
                  disabled={evalRunning}
                >{evalRunning ? "Evaluating…" : "Evaluate"}</button></Hinted>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {/* Firing filter + Charts hand-off + scope screen (§8.2 / §8.3) */}
            <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono" data-testid="mom-eval-actions">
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
            <EvaluatorResultPanel result={evalResult} loading={evalRunning} setupLabel={setupLabel} tickerLabel={tickerLabel} signalNote={evalPriceContext?.mode === "pair" ? null : metricNoteFull} />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <HitConditionsPanel
                ticker={evalPriceContext.mode === "pair" ? (evalPriceContext.pairLegA || "") : (selectedTicker || filteredByUniverse[0]?.ticker || "")}
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${setupLabel} on ${tickerLabel}`}
                useBand={false}
              />
            ) : null}
            {(screening || (screenRows && screenMeta)) && (
              <div className="border border-border rounded" data-testid="mom-screen-results">
                <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border text-[10px] font-mono flex-wrap">
                  <span className="font-bold text-foreground uppercase tracking-wider">Screen</span>
                  <span className="text-muted-foreground">{screenMeta?.label} · {screenMeta?.scope}</span>
                  {screening ? (
                    <span className="text-amber-300">{screenProgress.current}/{screenProgress.total}…</span>
                  ) : (
                    <span className="text-muted-foreground">{shownScreenRows.length}/{screenRows?.length ?? 0} shown{firingMode !== "all" ? ` (${firingMode === "today" ? "fires today" : `within ${firingN} bars`})` : ""}</span>
                  )}
                  {!screening && screenMeta && (
                    <AlertMeButton
                      screenId="momentum-signal"
                      presetKey={alertPresetKey("momentum")}
                      getConfig={() => captureForPreset()}
                      route="/momentum"
                      defaultName={`Momentum · ${screenMeta.label}`}
                      getSpec={() => {
                        if (!screenScope || screenScope.label !== screenMeta.scope) return { error: "The scope changed since this screen ran — re-run the screen first." };
                        if (screenMeta.frequency !== frequency) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                        return {
                          spec: {
                            tickers: screenScope.tickers, cfg: screenMeta.cfg, label: screenMeta.label, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                            settings: momScreenSettings,
                            ...(inputMetricOf(inputSelection) ? { metric: inputMetricOf(inputSelection) } : {}),
                            firingMode: firingMode === "all" ? "recent" : firingMode, firingN,
                          },
                          summary: `Every night: check ${screenScope.tickers.length} name${screenScope.tickers.length === 1 ? "" : "s"} for ${screenMeta.label} firing ${firingMode === "today" ? "on the latest bar" : `within ${firingN} bars`}.`,
                        };
                      }}
                      testIdPrefix="mom-screen-alert"
                    />
                  )}
                </div>
                {!screening && screenRows && (
                  <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                    <ColumnFilterBar cf={cfScreen} shown={shownScreenRows.length} total={firingRows.length} className="px-2 py-1 border-b border-border" />
                    <table className="w-full text-[10px] font-mono">
                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                        <tr className="bg-card text-muted-foreground">
                          <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5">Ticker<ColumnFilterButton cf={cfScreen} columnKey="ticker" rows={firingRows} /></span></th>
                          <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5">Last signal<ColumnFilterButton cf={cfScreen} columnKey="last" rows={firingRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="mom-col-barsSince" hint={optHelp("barsSince")} span><span>{optHeader("barsSince")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="barsSince" rows={firingRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="mom-col-signals" hint={optHelp("signals")} span><span>{optHeader("signals")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="count" rows={firingRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="mom-col-hit" hint={optHelp("hit", { h: "3M" })} span><span>{optHeader("hit", { h: "3M" })}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="hit" rows={firingRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="mom-col-avg" hint={optHelp("avg", { h: "3M" })} span><span>{optHeader("avg", { h: "3M" })}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="avg" rows={firingRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownScreenRows.length === 0 && (
                          <tr><td colSpan={7} className="px-2 py-2 text-center text-muted-foreground">{firingRows.length === 0 ? "No names match the firing filter." : "No rows match the column filters."}</td></tr>
                        )}
                        {shownScreenRows.map((row) => (
                          <tr key={row.ticker} data-testid={`screen-row-${row.ticker}`} className={`border-t border-border/40 ${row.barsSince === 0 ? "bg-amber-500/10" : "hover:bg-ink/5"}`}>
                            <td className="px-2 py-1 font-bold text-foreground whitespace-nowrap">{row.ticker}<OpenInChartsButton ticker={/BASKET:/i.test(row.ticker) ? null : row.ticker} source="Momentum Optimizer" testId={`mom-screen-open-charts-${row.ticker}`} className="ml-1.5" /></td>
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
          <PresetBar kind="momentum" {...rankPresetProps(captureForPreset, hydrateState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />

          {/* Optimize toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">Momentum / Reversal</h2>
                  {isFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                      {filteredByUniverse.length}/{tickers.length}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Cross momentum with estimate revisions to classify: momentum, oversold quality, value trap, overbought fade
                </p>
              </div>
              {/* Revision Metric */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Revision Metric</label>
                <MetricPicker
                  value={selectedRevMetric}
                  onChange={setSelectedRevMetric}
                  metrics={availableRevMetrics}
                  disabled={running}
                  testId="mom-rev-metric"
                  triggerClassName="h-7 text-xs font-mono min-w-[110px]"
                />
              </div>
              {frequencyUI}
              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {(["single", "universe", "pair", "pairCombo", "basket"] as const).map(m => (
                    <Hinted key={m} id={`optimizer-mode-${m}`}><button
                     
                      data-testid={`optimizer-mode-${m}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setRunMode(m)}
                      disabled={running}
                    >
                      {m === "single" ? "Single Ticker" : m === "universe" ? "Universe" : m === "pair" ? "Pair (A/B)" : m === "pairCombo" ? "Pair Combo" : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {runMode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker tickers={filteredByUniverse} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="A" />
                  <UnifiedTickerPicker tickers={filteredByUniverse} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="B" />
                  <span className="text-[10px] font-mono text-muted-foreground pb-1">
                    Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span>
                  </span>
                </div>
              )}
              {runMode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker tickers={filteredByUniverse} value={basketTickers} onChange={setBasketTickers} disabled={running} testIdPrefix="momentum-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="mom-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="momentum-basket-mode">
                      {(["stocks", "combined"] as const).map(m => (
                        <Hinted key={m} id={`momentum-basket-mode-${m}`}><button
                         
                          data-testid={`momentum-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setBasketMode(m)}
                          disabled={running}
                         
                        >
                          {m === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {runMode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairComboPicker.ui}
                </div>
              )}
              {runMode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {revisionBlocked && (
                    <div className="text-[10px] text-yellow-400" data-testid="mom-global-revision-note">
                      Revision signals are off for Global: price-only names have no estimates, so they run on price momentum alone.
                    </div>
                  )}
                  {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {runMode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="mom-pin" />
                </div>
              )}
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker</label>
                    <Hinted id="mom-ticker" span>
                      <UnifiedTickerPicker
                        tickers={filteredByUniverse}
                        value={selectedTicker}
                        onChange={setSelectedTicker}
                        disabled={running}
                        label=""
                        testId="mom-ticker"
                      />
                    </Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                    <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="momentum" label="" symbols={metricCoverageSymbols(selectedTicker)} allowMetric />
                  </div>
                </div>
              )}
              {/* Return Measure */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Measure</label>
                <div className="flex gap-px">
                  {(["threshold", "band"] as const).map(m => (
                    <Hinted key={m} id={`mom-return-mode-${m}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setReturnMode(m)}
                      disabled={running}
                      data-testid={`mom-return-mode-${m}`}
                    >{m === "threshold" ? "Threshold" : "Band"}</button></Hinted>
                  ))}
                </div>
              </div>
              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
                  <Hinted id="mom-target"><select data-testid="mom-target"
                    className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                    value={targetReturn}
                    onChange={e => setTargetReturn(Number(e.target.value))}
                    disabled={running}
                  >
                    {TARGET_RETURN_OPTIONS.map((opt: any) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                    <Hinted id="mom-band"><select data-testid="mom-band"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                      value={`${bandMin}-${bandMax}`}
                      onChange={e => {
                        const [mn, mx] = e.target.value.split("-").map(Number);
                        setBandMin(mn); setBandMax(mx);
                      }}
                      disabled={running}
                    >
                      {RETURN_BAND_PRESETS.map((p: any) => (
                        <option key={p.label} value={`${p.band.minReturn}-${p.band.maxReturn}`}>{p.label}</option>
                      ))}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                    <Hinted id="mom-band-min"><input data-testid="mom-band-min"
                      type="number" step="1" min="0" max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMin * 100)}
                      onChange={e => setBandMin(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                    <Hinted id="mom-band-max"><input data-testid="mom-band-max"
                      type="number" step="1" min="0" max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMax * 100)}
                      onChange={e => setBandMax(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                </>
              )}
              {/* Mom %ile */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mom %ile</label>
                <Hinted id="mom-pctile"><select data-testid="mom-pctile"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[60px]"
                  value={momThreshold}
                  onChange={e => setMomThreshold(Number(e.target.value))}
                  disabled={running}
                >
                  <option value={0.10}>10%</option>
                  <option value={0.15}>15%</option>
                  <option value={0.20}>20%</option>
                  <option value={0.25}>25%</option>
                  <option value={0.30}>30%</option>
                </select></Hinted>
                <HintExplainer id="mom-pctile" />
              </div>
              {/* Rev Δ */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Rev Δ</label>
                <Hinted id="mom-rev-delta"><select data-testid="mom-rev-delta"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[60px]"
                  value={revThreshold}
                  onChange={e => setRevThreshold(Number(e.target.value))}
                  disabled={running}
                >
                  <option value={0.01}>1%</option>
                  <option value={0.02}>2%</option>
                  <option value={0.03}>3%</option>
                  <option value={0.05}>5%</option>
                </select></Hinted>
              </div>
              {/* Min Hold */}
              <div className="flex flex-col gap-0.5">
                <label
                  className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"
                >Min Hold</label>
                <Hinted id="mom-min-hold"><input data-testid="mom-min-hold"
                  type="number" min={0} max={252} step={1}
                  value={minHold}
                  onChange={e => setMinHold(Math.max(0, Math.min(252, parseInt(e.target.value, 10) || 0)))}
                  disabled={running}
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[60px]"
                 
                /></Hinted>
              </div>
              {/* Run / Cancel */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                {running ? (
                  <Hinted id="mom-cancel"><button data-testid="mom-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => { cancelRef.current = true; }}
                  >Cancel ({progress.current}/{progress.total})</button></Hinted>
                ) : (
                  <Hinted id="mom-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={runOptimizer}
                    data-testid="mom-run"
                  >Run Optimizer</button></Hinted>
                )}
              </div>
            </div>
          </div>

          {/* Results */}
          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                Cross-references price momentum with estimate revision direction to classify buy/sell signals
              </div>
            )}
            {running && results.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">Classifying signals...</div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} tickers × {MOMENTUM_HORIZONS.length} windows × {REVISION_HORIZONS.length} rev windows
                  </div>
                  <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
            {sortedResults.length === 0 && rank.view && (
              <MaPairRankingPanel ranking={rank.view.ranking} note={metricNoteFull ? [rank.view.note, metricNoteFull].filter(Boolean).join(" · ") : rank.view.note} configHeader="Momentum setup" what="momentum config" testIdPrefix="mom-rank" />
            )}
            {sortedResults.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {cf.active.length > 0 ? `${filteredResults.length} of ${sortedResults.length}` : sortedResults.length} tickers — {selectedRevMetric} revisions —{" "}
                    {returnMode === "band" ? `band ${pct(bandMin)}–${pct(bandMax)}` : `target ${pct(targetReturn)}`}
                    {metricNoteFull && <span className="ml-2 normal-case font-normal text-amber-300" data-testid="mom-signal-note">{metricNoteFull}</span>}
                  </h3>
                  <div className="flex items-center gap-1">
                    {(["score", "signal", "ticker"] as const).map(s => (
                      <Hinted key={s} id={`mom-sort-${s}`}><button
                       
                        className={`text-[9px] font-mono px-2 py-0.5 rounded ${sortBy === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border"}`}
                        onClick={() => setSortBy(s)}
                        data-testid={`mom-sort-${s}`}
                      >{s === "score" ? "Score" : s === "signal" ? "Signal" : "Ticker"}</button></Hinted>
                    ))}
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                      <Hinted id="mom-rank-by"><select
                        data-testid="mom-rank-by"
                        value={rankBy}
                        onChange={e => setRankBy(e.target.value)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        {RANK_BY_OPTIONS.map((opt: any) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="mom-rank-min-signals" />
                    </div>
                    <Hinted id="export-csv"><Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={exportCsv} data-testid="export-csv">
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>

                {rank.view && <MaPairRankingPanel ranking={rank.view.ranking} note={metricNoteFull ? [rank.view.note, metricNoteFull].filter(Boolean).join(" · ") : rank.view.note} onScreen={rank.view.hasRows ? screenFromRanking : undefined} configHeader="Momentum setup" what="momentum config" testIdPrefix="mom-rank" />}
                <ColumnFilterBar cf={cf} shown={filteredResults.length} total={sortedResults.length} className="mb-1.5" />
                <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border"><SortHeader label="Ticker" columnKey="ticker" sort={headerSort} hint={MOM_COL.ticker} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={sortedResults} />} /></th>
                        <th className="text-center px-2 py-1 font-bold"><SortHeader label={optHeader("signalNow")} columnKey="signal" sort={headerSort} hint={MOM_COL.signal} filter={<ColumnFilterButton cf={cf} columnKey="signal" rows={sortedResults} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold"><SortHeader label={optHeader("bestSignal")} columnKey="category" sort={headerSort} hint={MOM_COL.category} filter={<ColumnFilterButton cf={cf} columnKey="category" rows={sortedResults} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="mom-col-signals-main"><SortHeader label={optHeader("signals")} columnKey="signals" sort={headerSort} hint={optHelp("signals")} filter={<ColumnFilterButton cf={cf} columnKey="signals" rows={sortedResults} />} align="center" /></th>
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => (
                          <th key={h.label} className="text-center px-2 py-1 font-bold">
                            <SortHeader label={optHeader("hit", { h: h.label, band: returnMode === "band" })} columnKey={`hit-${h.label}`} sort={headerSort} hint={MOM_COL.hit} filter={<ColumnFilterButton cf={cf} columnKey={`hit-${h.label}`} rows={sortedResults} />} align="center" />
                          </th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => (
                          <th key={`avg-${h.label}`} className="text-center px-2 py-1 font-bold"><SortHeader label={optHeader("avg", { h: h.label })} columnKey={`avg-${h.label}`} sort={headerSort} hint={MOM_COL.avg} filter={<ColumnFilterButton cf={cf} columnKey={`avg-${h.label}`} rows={sortedResults} />} align="center" /></th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => (
                          <th key={`pf-${h.label}`} className="text-center px-2 py-1 font-bold"><SortHeader label={optHeader("pf", { h: h.label })} columnKey={`pf-${h.label}`} sort={headerSort} hint={MOM_COL.pf} filter={<ColumnFilterButton cf={cf} columnKey={`pf-${h.label}`} rows={sortedResults} />} align="center" /></th>
                        ))}
                        <th className="text-center px-2 py-1 font-bold"><SortHeader label={optHeader("score")} columnKey="score" sort={headerSort} hint={MOM_COL.score} filter={<ColumnFilterButton cf={cf} columnKey="score" rows={sortedResults} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold"><Hinted id="mom-col-charts" hint={MOM_COL.charts} span><span>{optHeader("actions")}</span></Hinted></th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayResults.length === 0 && (
                        <tr><td colSpan={6 + MOM_HORIZONS_SHOWN.length * 3} className="px-2 py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                      )}
                      {displayResults.map(r => {
                        const isExpanded = expandedTicker === r.ticker;
                        const bestCfg = r.configs.reduce((a, b) => (a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b, r.configs[0]);
                        const bestSummary = bestCfg?.categories.reduce((a, b) => a.composite.score > b.composite.score ? a : b, bestCfg.categories[0])?.summary;
                        const plottable = !r.ticker.includes("/") && !r.ticker.startsWith("BASKET:");
                        return (
                          <tr
                            key={r.ticker}
                            className={`${isExpanded ? "bg-primary/10" : "hover:bg-ink/5"} cursor-pointer`}
                            onClick={() => setExpandedTicker(isExpanded ? null : r.ticker)}
                          >
                            <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={/BASKET:/i.test(r.ticker) ? null : r.ticker} source="Momentum Optimizer" testId={`mom-open-charts-${r.ticker}`} className="ml-1.5" /></td>
                            <td className="text-center px-2 py-1">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${signalBadgeClass(r.currentSignal)}`}>
                                {r.currentSignal}
                              </span>
                            </td>
                            <td className="text-center px-2 py-1 text-primary font-bold">{r.bestCategory}</td>
                            <td className={`text-center px-2 py-1 tabular-nums ${bestSummary && bestSummary.count < 10 ? "text-muted-foreground" : ""}`} data-testid={`mom-signals-${r.ticker}`}>{bestSummary ? bestSummary.count : "–"}</td>
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => {
                              const val = bestSummary ? (returnMode === "band" ? (bestSummary.bandHitRate?.[h.label] ?? bestSummary.hitRate[h.label]) : bestSummary.hitRate[h.label]) : 0;
                              return (
                                <td key={h.label} className={`text-center px-2 py-1 ${bestSummary ? hitRateColor(val) : ""}`}>
                                  {bestSummary ? pct(val) : "–"}
                                </td>
                              );
                            })}
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => (
                              <td key={`avg-${h.label}`} className={`text-center px-2 py-1 ${bestSummary ? (bestSummary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400") : ""}`}>
                                {bestSummary ? pctSigned(bestSummary.avgReturn[h.label]) : "–"}
                              </td>
                            ))}
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map(h => (
                              <td key={`pf-${h.label}`} className={`text-center px-2 py-1 ${bestSummary ? profitFactorColor(bestSummary.profitFactor[h.label]) : ""}`}>
                                {bestSummary ? (bestSummary.profitFactor[h.label] >= 99 ? "∞" : bestSummary.profitFactor[h.label].toFixed(2)) : "–"}
                              </td>
                            ))}
                            <td className="text-center px-2 py-1">
                              <span
                                className="inline-block px-1.5 py-0.5 rounded font-bold"
                                style={{ backgroundColor: scoreBackgroundColor(r.bestScore), color: scoreTextColor(r.bestScore) }}
                              >{r.bestScore}</span>
                            </td>
                            <td className="text-center px-2 py-1 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                              <span className="inline-flex items-center gap-1">
                                <Hinted id={`plot-on-charts-row-${r.ticker}`} hint={/BASKET:/i.test(r.ticker) ? { does: "Combined baskets have no chartable series" } : MOM_PLOT_ROW}><button data-testid={`plot-on-charts-row-${r.ticker}`} type="button" onClick={() => handlePlotRow(r)} disabled={/BASKET:/i.test(r.ticker)} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                                  <LineChart className="w-3 h-3" /> Plot
                                </button></Hinted>
                                <Hinted id={`screen-config-row-${r.ticker}`} hint={!plottable ? { does: "Screen needs a single-ticker config" } : screenScope ? undefined : { does: "Screen needs a single-ticker scope (Universe, Basket stock-by-stock or Single)" }}><button data-testid={`screen-config-row-${r.ticker}`} type="button" onClick={() => handleScreenRow(r)} disabled={!plottable || !screenScope || screening} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                                  <Filter className="w-3 h-3" /> Screen
                                </button></Hinted>
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {expandedTicker && (() => {
                  const r = scoredResults.find(x => x.ticker === expandedTicker);
                  if (!r) return null;
                  const bestCfg = r.configs.reduce((a, b) => (a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b, r.configs[0]);
                  return (
                    <div className="border border-border rounded p-3 bg-card/50 mb-4">
                      <h4 className="text-xs font-bold text-foreground mb-1">{r.ticker} — {r.name}</h4>
                      <p className="text-[9px] text-muted-foreground mb-3">
                        Best config: {bestCfg.config.lookbackLabel} momentum × {bestCfg.config.revisionLookback}d revision lookback on {bestCfg.config.revisionMetric}
                      </p>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        {bestCfg.categories.filter(cat => cat.summary.count > 0)
                          .sort((a, b) => b.composite.score - a.composite.score)
                          .map(cat => {
                            const hcKey = `${r.ticker}::${cat.category}`;
                            const hcOpen = hitConditionsOpen.has(hcKey);
                            const canShowHC = !!(cat.profiles && cat.profiles.length >= 10 && r.priceContext);
                            const isBuy = ["momentum_buy", "reversal_buy", "oversold_quality"].includes(cat.category);
                            const dir = isBuy ? "buy" : "sell";
                            return (
                              <div key={cat.category} className="border border-border/50 rounded p-2">
                                <div className="flex items-center gap-2 mb-1">
                                  <span className={`text-[10px] font-mono font-bold ${signalBadgeClass(cat.label).split(" ").filter((c: string) => c.startsWith("text-")).join(" ")}`}>
                                    {cat.label}
                                  </span>
                                  <span className="text-[9px] text-muted-foreground">{cat.summary.count} signals</span>
                                  <span
                                    className="ml-auto inline-block px-1.5 py-0.5 rounded text-[9px] font-bold"
                                    style={{ backgroundColor: scoreBackgroundColor(cat.composite.score), color: scoreTextColor(cat.composite.score) }}
                                  >{cat.composite.score}</span>
                                  {canShowHC ? (
                                    <Hinted id="mom-hit-conditions"><button data-testid="mom-hit-conditions"
                                      type="button"
                                      onClick={() => toggleHitConditions(hcKey)}
                                      className={`px-1.5 py-0.5 rounded text-[8px] font-bold border ${hcOpen ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}
                                     
                                    >{hcOpen ? "▾" : "▸"} HC</button></Hinted>
                                  ) : null}
                                </div>
                                <p className="text-[8px] text-muted-foreground mb-1">{cat.description}</p>
                                <table className="w-full text-[9px] font-mono">
                                  <thead>
                                    <tr className="text-muted-foreground">
                                      <th className="text-left px-1 py-0.5"><Hinted id="mom-col-horizon" hint={optHelp("horizon")} span><span>{optHeader("horizon")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-hit" hint={optHelp("hit")} span><span>{optHeader("hit")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-win" hint={optHelp("win")} span><span>{optHeader("win")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-avg" hint={optHelp("avg")} span><span>{optHeader("avg")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-median" hint={optHelp("median")} span><span>{optHeader("median")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-pathHigh" hint={optHelp("pathHigh")} span><span>{optHeader("pathHigh")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-pathLow" hint={optHelp("pathLow")} span><span>{optHeader("pathLow")}</span></Hinted></th>
                                      <th className="text-center px-1 py-0.5"><Hinted id="mom-col-pf" hint={optHelp("pf")} span><span>{optHeader("pf")}</span></Hinted></th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {FORWARD_HORIZONS.map(h => (
                                      <tr key={h.label}>
                                        <td className="px-1 py-0.5 text-foreground font-bold">{h.label}</td>
                                        <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.hitRate[h.label])}`}>{pct(cat.summary.hitRate[h.label])}</td>
                                        <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.winRate[h.label])}`}>{pct(cat.summary.winRate[h.label])}</td>
                                        <td className={`text-center px-1 py-0.5 ${cat.summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(cat.summary.avgReturn[h.label])}</td>
                                        <td className={`text-center px-1 py-0.5 ${cat.summary.medianReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(cat.summary.medianReturn[h.label])}</td>
                                        <td className="text-center px-1 py-0.5 text-green-400">{pctSigned(cat.summary.avgPeak[h.label])}</td>
                                        <td className="text-center px-1 py-0.5 text-red-400">{pctSigned(cat.summary.avgTrough[h.label])}</td>
                                        <td className={`text-center px-1 py-0.5 ${profitFactorColor(cat.summary.profitFactor[h.label])}`}>
                                          {cat.summary.profitFactor[h.label] >= 99 ? "∞" : cat.summary.profitFactor[h.label].toFixed(2)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                {hcOpen && r.priceContext && cat.profiles ? (
                                  <div className="mt-2">
                                    <HitConditionsPanel
                                      ticker={r.ticker}
                                      priceContext={r.priceContext}
                                      signals={cat.profiles}
                                      direction={dir}
                                      title={`${bestCfg.config.lookbackLabel} × ${bestCfg.config.revisionLookback}d — ${cat.label}`}
                                      useBand={returnMode === "band"}
                                    />
                                  </div>
                                ) : null}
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
