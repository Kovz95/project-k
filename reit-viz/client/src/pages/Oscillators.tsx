// Reconstructed from recovered-bundle/Oscillators-BTlPqSR6.js on 2026-06-12
import { formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { getHint } from "@/lib/hints/types";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { RankEntry, RankSide, MaPairRankRow } from "@/lib/maPairRanking";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import {
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
  getScoreWeights,
  pickBestByRankMode,
  rankValueByMode,
  hitRateColor,
  profitFactorColor,
  scoreTextColor,
  scoreBackgroundColor,
  pct,
  pctSigned,
  FORWARD_HORIZONS,
  RANK_BY_OPTIONS,
  DATE_PRESETS,
  createDateRangeFromPreset,
  TARGET_RETURN_OPTIONS,
  RETURN_BAND_PRESETS,
} from "@/lib/forwardReturns";
import { filterByDateRange, createDateRange } from "@/lib/optimizerInputSeries";
import { useUniverse } from "@/lib/universeContext";
import { useBaskets } from "@/lib/basketContext";
import { getScoreWeights as getScoreWeightsAlias } from "@/lib/forwardReturns";
import { getDates, getTickers, getTickerRaw } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { refreshTickerData } from "@/lib/dataService";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { PairSeriesDetailOverlay } from "@/components/pairs/PairDetailCharts";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import DateInput from "@/components/DateInput";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import {
  stochOscillator,
  detectSignals,
  computeForwardProfileOsc,
  summarizeSignalsOsc,
} from "@/lib/oscillatorMath";
import {
  buildBacktestResult,
  EvaluatorPanelResult,
  EvaluatorPanelLoader,
} from "@/components/EvaluatorPanel";
import { WorkerPool } from "@/lib/workerPool";
import {
  buildFiringInfo, firingMatches, parseOscConfig, fetchOscTickerData, ewoFiringOn, tradePricesOf,
  type FiringInfo, type FiringFilter, type ScreenSpec,
} from "@/lib/oscillatorsEngine";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { parseInputSelection, type InputSelection } from "@/lib/inputSeriesSelector";
import { inputMetricOf, persistableInput, primeSignalMetric, metricHandoffSeries } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import { BasketPicker } from "@/components/BasketPicker";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency, isValidFrequency } from "@/lib/useFrequency";
import { HOURLY_BARS_PER_DAY, HOURLY_MAX_NAMES, HOURLY_PLOT_HINT, isHourlyFrequency, loadHourlyOhlc } from "@/lib/hourlyBars";
import { weeklyDownsample, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly } from "@/lib/getDailyIndexFromWeekly";
import { Button } from "@/components/ui/button";
import { Download, LineChart, Filter } from "lucide-react";
import "@/lib/harsi";
import "@/lib/tva";
import { sendConfigToCharts, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import "@/lib/hints/oscillators";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// "Screen" re-runs the sweep on the current Optimize scope with a grid of
// exactly ONE config (both the in-page Stoch loop and the EWO worker take
// grid arrays) and records, per ticker, when that config last fired so the
// table can be filtered to names firing now. Stoch plots as the built-in
// `stochastic`; EWO has NO Charts renderer, so its Plot hands off dated
// entries only. In-memory only.
// Firing helpers, the per-ticker fetch and the exact-config firing pass live in
// lib/oscillatorsEngine.ts (shared with the nightly alert).
function handoffFreq(f: string): "weekly" | "monthly" | undefined {
  return f.startsWith("weekly") ? "weekly" : f.startsWith("monthly") ? "monthly" : undefined;
}
// Dynamic (state-dependent) hint overrides for the Plot buttons; the normal-state
// text lives in lib/hints/oscillators.ts (control-hints catalog).
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot.";
const EWO_NO_RENDERER_TITLE = "EWO has no Charts renderer — run Screen this config (or Evaluate) first so its dated entries can be plotted.";
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);

/** Universe ranking adapter: one entry per config per side (category "sell" = short, else long; best-scoring category per side). */
function oscRankEntries(row: any): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of (row?.configs ?? []) as any[]) {
    const best: Record<RankSide, any> = { long: null, short: null };
    for (const cat of (cfg?.categories ?? []) as any[]) {
      if (!cat?.summary || !(cat.summary.count > 0)) continue;
      const side: RankSide = cat.category === "sell" ? "short" : "long";
      if (!best[side] || (cat.composite?.score ?? -Infinity) > (best[side].composite?.score ?? -Infinity)) best[side] = cat;
    }
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = best[side];
      if (!cat) continue;
      out.push({ label: cfg.configLabel, config: { configKey: cfg.configKey }, side, score: cat.composite?.score ?? 0, count: cat.summary.count, avgReturn: cat.summary.avgReturn, hitRate: cat.summary.hitRate });
    }
  }
  return out;
}
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);

// Re-alias bundle names to real names
const at = stochOscillator as any;
const Ft = detectSignals as any;
const Kt = computeForwardProfileOsc as any;
const wo = summarizeSignalsOsc as any;
const hr = buildBacktestResult as any;
// UPPERCASE aliases: lowercase JSX tags (<yr>, <vo>) render as inert DOM
// elements, not React components — the Evaluate results panel never rendered
// while these were lowercase (the old IntrinsicElements declaration just
// silenced the type error instead of surfacing the bug).
const EvalResultPanel = EvaluatorPanelResult as any;
const EvalHitPanel = EvaluatorPanelLoader as any;
const kr = WorkerPool as any;
const gr = getYahooPairsRatio as any;
const br = PresetBar as any;
const lt = pctSigned;
const ho = profitFactorColor;
const yo = scoreTextColor;
const ko = scoreBackgroundColor;
const ze = pct;
const Dt = hitRateColor;
const je = FORWARD_HORIZONS;
const ur = RANK_BY_OPTIONS;
const go = DATE_PRESETS;
/** Best config (by bestScore) and its best category's summary — what a results row shows. */
function oscBest(e: any): { bestCfg: any; bestSummary: any } {
  const bestCfg = e.configs?.reduce((a: any, b: any) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), e.configs[0]);
  const bestSummary = bestCfg?.categories?.reduce((a: any, b: any) => (a.composite.score > b.composite.score ? a : b), bestCfg.categories[0])?.summary;
  return { bestCfg, bestSummary };
}
const bo = createDateRangeFromPreset;
// forwardReturns.TARGET_RETURN_OPTIONS is a plain number list; the Target <select>
// reads {value,label} — it rendered seven blank options (O13). Normalize here.
const cr = (TARGET_RETURN_OPTIONS as unknown as Array<number | { value: number; label: string }>).map((v) =>
  typeof v === "number" ? { value: v, label: `${Math.round(v * 1000) / 10}%` } : v,
);
const dr = RETURN_BAND_PRESETS;
const xo = getDates;
const nr = getDates as any;
const mr = fetchTickerOHLCV as any;
const fr = filterByDateRange as any;
// `mo` was mis-aliased to weeklyDownsamplePrices (array-in, {prices,weekIndex}
// out) during the bundle reconstruction; every call site passes an OHLC object
// and reads .closes/.adjCloses — that's weeklyDownsample. The mismatch threw
// "undefined.length" inside a silent catch, killing the entire Slow Stoch
// mode and EWO's weekly/monthly paths.
const mo = weeklyDownsample as any;
const fo = getDailyIndexFromWeekly as any;
const Lt = computeForwardProfile as any;
const Ve = summarizeSignals as any;
const He = computeCompositeScore as any;
const No = buildBasketOhlc as any;
const wt = getBasketOhlc as any;
const ir = refreshTickerData as any;
const or = getScoreWeights as any;
const rr = createDateRange as any;
const ar = (pickBestByRankMode as any);
const kt = (ticker: string) => ticker?.startsWith?.("BASKET:") ?? false;
const qe = (closes: number[], dates: string[], mode?: string) => (weeklyDownsamplePrices as any)(closes, dates, mode);
const Vt = (arr: any[], weekIndex: number[], n: number) => (expandWeeklyToDaily as any)(arr, weekIndex, n);

// The original hashed worker chunk was lost with the recovered bundle; the
// EWO sweep then ran on the MAIN THREAD via the lib/workerPool shim (correct
// but UI-freezing). Real worker restored: src/workers/oscillatorOptimizer.
// worker.ts wraps the same runEwoDailyScan kernel.
/** Run `fn` over `items`, at most `n` at a time. The EWO sweeps used to start
 *  every name's data load at once (tickerList.map + Promise.all), which on a
 *  universe run parsed ~80 tickers' payloads concurrently and locked the tab. */
async function runLanes<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => { while (next < items.length) await fn(items[next++]); };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, lane));
}

function createOscWorker(opts?: { name?: string }) {
  return new Worker(new URL("../workers/oscillatorOptimizer.worker.ts", import.meta.url), {
    type: "module",
    name: opts?.name,
  });
}

const SIGNAL_LABELS = {
  buy: {
    label: "Buy Signal",
    description: "Long-side signal — entry into long position",
  },
  sell: {
    label: "Sell Signal",
    description: "Short-side signal — entry into short position",
  },
};

const STOCH_PERIODS = [5, 14, 21];
const SMOOTH_K_OPTIONS = [1, 3, 5];
const SMOOTH_D_OPTIONS = [3, 5];
const OS_OPTIONS = [15, 20, 25];
const OB_OPTIONS = [75, 80, 85];

const EWO_FAST_PARAMS: number[] = (() => {
  const arr: number[] = [];
  for (let i = 2; i <= 100; i += 2) arr.push(i);
  return arr;
})();

const EWO_SLOW_PARAMS: number[] = (() => {
  const arr: number[] = [];
  for (let i = 4; i <= 200; i += 2) arr.push(i);
  return arr;
})();

const EWO_THRESH_PCT = [0, 0.25, 0.5, 1, 1.5, 2];

// Input Series (docs/metric-expansion-partial-plan.md P4): the oscillators run on the price
// close (this page never offered HL/2 etc.) or on a metric ("Metric…"), outcomes on price.
const PRICE_INPUT: InputSelection = { kind: "close", series: "close" };
const OSC_INPUT_OPTIONS: Array<{ label: string; value: InputSelection }> = [{ label: "Close", value: PRICE_INPUT }];
/** Config label for a stochastic run: close-only gets its own name so it's never read as the classic H/L one. */
const stochCfgLabel = (closeOnly: boolean, kLen: number, sk: number, sd: number, os: number, ob: number) =>
  `${closeOnly ? "Stoch close-only" : "Stoch"}(${kLen},${sk},${sd}) ${os}/${ob}`;

export default function Oscillators() {
  const tv = useTimeView();
  const [allTickers, setAllTickers] = useState<any[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [lastFetchTime, setLastFetchTime] = useState<number | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [subMode, setSubMode] = useState("stoch");
  const [stochSignalMode, setStochSignalMode] = useState("cross_out_of_band");
  const [returnMode, setReturnMode] = useState("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.05);
  const [bandMax, setBandMax] = useState(0.1);
  const [minHold, setMinHold] = useState(0);
  const [ewoDisplay, setEwoDisplay] = useState("raw");
  const [mode, setMode] = useState("single");
  const [pairTickerA, setPairTickerA] = useState("");
  // Pair ratio chart overlay: null = closed, undefined = loading, [] = no data.
  const [pairChartSeries, setPairChartSeries] = useState<{ time: string; value: number }[] | undefined | null>(null);
  const openPairChart = async () => {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return;
    setPairChartSeries(undefined);
    try {
      const d = await getYahooPairsRatio(pairTickerA, pairTickerB);
      setPairChartSeries(
        d ? d.dates.map((t, i) => ({ time: t, value: d.ratio[i] })).filter((p) => Number.isFinite(p.value)) : [],
      );
    } catch {
      setPairChartSeries([]);
    }
  };
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketRunMode, setBasketRunMode] = useState("stocks");
  const { baskets: basketsDef } = (useBaskets as any)();
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  // Restored from localStorage on mount; written once per completed sweep
  // (persistResults) — the stored copy drops priceContext/profiles and caps
  // configs like every sibling optimizer.
  const { results, setResults, persistResults, persistedSnapshot } =
    useRunResultsState<any>("osc:results", (rows) => slimOptimizerRows(rows, { maxConfigs: 24 }));
  const rank = useUniverseRanking({ storageKey: "osc:pairRanking", results, running: isRunning, extract: oscRankEntries, signalType: subMode });
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = usePersistedExpanded<Set<string>>("osc-keys", new Set<string>());
  const toggleExpandedKey = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("oscillators");
  const scoreWeights = useMemo(() => ({ ...or(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [filterText, setFilterText] = useState("");
  const [datePreset, setDatePreset] = useState("10y");
  const [dateRange, setDateRange] = useState(() => rr());
  const [viewMode, setViewMode] = useState("optimize");
  const [evalSide, setEvalSide] = useState("long");
  // Persisted like every sibling optimizer (`<page>:evalResult`) so the result survives navigation.
  const [evalResult, setEvalResult] = usePersistedState<any>("osc:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  /** Why the last Evaluate produced nothing (bad ticker / no data) — was a silent no-op. */
  const [evalNote, setEvalNote] = useState<string | null>(null);
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  // Stoch eval params
  const [stochK, setStochK] = useState(14);
  const [stochSmoothK, setStochSmoothK] = useState(3);
  const [stochSmoothD, setStochSmoothD] = useState(3);
  const [stochOS, setStochOS] = useState(20);
  const [stochOB, setStochOB] = useState(80);
  // EWO eval params
  const [ewoFast, setEwoFast] = useState(5);
  const [ewoSlow, setEwoSlow] = useState(34);
  const [ewoThreshPct, setEwoThreshPct] = useState(0);
  // Screen-this-config: pending one-config spec + per-ticker firing info (in-memory).
  const screenRef = useRef<ScreenSpec | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<ScreenSpec | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(5);
  // Input Series: price close (default) or a metric. Pairs / combined baskets stay on price.
  const [inputSelection, setInputSelection] = useState<InputSelection>(PRICE_INPUT);
  // "Stochastic (close-only)" on PRICE runs (opt-in, default off: classic H/L stays the default).
  // Metric runs are always close-only (a metric has no intrabar high / low).
  const [stochCloseOnly, setStochCloseOnly] = useState(false);
  const pickedMetric = inputMetricOf(inputSelection);
  const priceOnlyMode = mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketRunMode === "combined");
  /** The metric this run's signal is computed on (null = price). */
  const runMetric = priceOnlyMode ? null : pickedMetric;
  const closeOnlyRun = stochCloseOnly || !!runMetric;
  /** "Signal on {metric} · returns on price" caption (or why the mode ignores the metric). */
  const runSignalNote = !pickedMetric ? null : priceOnlyMode ? "Pairs and combined baskets run on price" : `Signal on ${pickedMetric} · returns on price`;
  // Metric switch: runs tag themselves; a switch bumps the token so a run / evaluate in
  // flight on the old series can't land under the new one.
  const runTokenRef = useRef(0);

  const cancelRef = useRef(false);
  const wasInitializedRef = useRef(false);
  const workerPoolRef = useRef<any>(null);

  const { universeTickers, isFiltered: isUniverseFiltered } = (useUniverse as any)();

  const filteredAllTickers = useMemo(
    () => (universeTickers ? allTickers.filter((e) => universeTickers.has(e.ticker)) : allTickers),
    [allTickers, universeTickers]
  );

  const classFilter = useOptimizerClassFilter(filteredAllTickers, mode === "universe", "osc-clf");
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
  const pairComboPicker = usePairComboPicker(
    filteredAllTickers.map((e) => e.ticker),
    mode === "pairCombo",
    "osc-pc"
  );

  // Pair modes run on daily bars: offer only daily there (a disabled-but-kept W used to apply
  // to the grid but not Evaluate).
  const { frequency, setFrequency, frequencyUI } = useFrequency(
    "osc",
    "daily",
    isRunning,
    // Hourly bars (lib/hourlyBars) for single names on price: no combined basket, no metric input.
    mode === "pair" || mode === "pairCombo" ? ["daily"]
      : priceOnlyMode || pickedMetric ? undefined
      : ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"]
  );
  const hourlyRun = isHourlyFrequency(frequency);
  const ht = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

  useEffect(() => {
    (getTickers as any)().then((tickers: any[]) => {
      setAllTickers(tickers);
      if (tickers.length > 0 && !wasInitializedRef.current) {
        setSelectedTicker((prev) => prev || tickers[0].ticker);
        setPairTickerA((prev) => prev || tickers[0].ticker);
        setPairTickerB((prev) => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (
      filteredAllTickers.length > 0 &&
      selectedTicker &&
      allTickers.some((e) => e.ticker === selectedTicker) &&
      !filteredAllTickers.find((e) => e.ticker === selectedTicker)
    ) {
      setSelectedTicker(filteredAllTickers[0].ticker);
    }
  }, [filteredAllTickers, selectedTicker, allTickers]);

  const fetchTickerData = async (ticker: string, allDates: string[]) => {
    if (!hourlyRun) return fetchOscTickerData(ticker, allDates, { pairTickerA, pairTickerB, dateRange, metric: runMetric });
    // Hourly path: the name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM" (single names, price).
    if (ticker.startsWith("__PAIR__") || ticker.startsWith("BASKET:") || runMetric) return null;
    const h = await loadHourlyOhlc(ticker, dateRange);
    if (!h || h.closes.length < 700) return null;
    const gmap = new Map(allDates.map((d, i) => [d, i] as const));
    return { closes: h.closes, highs: h.highs, lows: h.lows, volumes: h.volumes, priceDates: h.labels, globalIndices: h.sessionDates.map((d) => gmap.get(d) ?? -1) };
  };

  /** Input Series change: switching to / from / between metrics clears the results (and the
   *  Evaluate result) and invalidates any run in flight. A handler, not an effect, so preset /
   *  workspace hydration keeps its restored rows. */
  const onInputSelection = (next: InputSelection) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      // In-flight names drain (terminating a pool with a task in flight never settles it)
      // and are dropped by their run token; the run then ends itself.
      runTokenRef.current++;
      cancelRef.current = true;
      setResults([]);
      rank.clear();
      setEvalResult(null);
      setEvalPriceContext(null);
      setScreenFiring(new Map());
    }
    setInputSelection(next);
  };

  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { tickerList: any[]; combinedBasket: any } => {
    let tickerList: any[];
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickerList: [], combinedBasket: null };
      tickerList = [{ ticker: "__PAIR__", name: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "single") {
      const found = filteredAllTickers.find((r) => r.ticker === selectedTicker);
      tickerList = found
        ? [found]
        : selectedTicker
        ? [{ ticker: selectedTicker, name: selectedTicker }]
        : [];
    } else if (mode === "basket") {
      if (basketRunMode === "combined") {
        if (basketTickers.length === 0) return { tickerList: [], combinedBasket: null };
        const combined = No(basketTickers, basketsDef);
        tickerList = [{ ticker: `BASKET:${combined.name}`, name: `BASKET:${combined.name}` }];
      } else {
        tickerList = basketTickers.map(
          (t) =>
            filteredAllTickers.find((r) => r.ticker.toUpperCase() === t.toUpperCase()) ?? {
              ticker: t,
              name: t,
            }
        );
      }
    } else if (mode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) return { tickerList: [], combinedBasket: null };
      tickerList = pairComboPicker.pairs.map((n: any) => ({
        ticker: `__PAIR__:${n.a}:${n.b}`,
        name: n.label,
        pairA: n.a,
        pairB: n.b,
      }));
    } else {
      tickerList = pinnedUniverse;
    }
    const combinedBasket =
      mode === "basket" && basketRunMode === "combined" ? No(basketTickers, basketsDef) : null;
    return { tickerList, combinedBasket };
  };

  const runOptimizer = useCallback(async () => {
    // Screen-this-config: a pending one-config spec constrains the grid (and
    // family) for THIS run only and records per-ticker firing info; a normal
    // run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    const runSubMode = screen ? screen.family : subMode;
    const ewoGrid = screen && screen.family === "ewo"
      ? { fast: [screen.fast], slow: [screen.slow], thr: [screen.thr] }
      : { fast: EWO_FAST_PARAMS, slow: EWO_SLOW_PARAMS, thr: EWO_THRESH_PCT };
    const stochGrid = screen && screen.family === "stoch"
      ? { periods: [screen.kLen], smoothK: [screen.sk], smoothD: [screen.sd], os: [screen.os], ob: [screen.ob] }
      : { periods: STOCH_PERIODS, smoothK: SMOOTH_K_OPTIONS, smoothD: SMOOTH_D_OPTIONS, os: OS_OPTIONS, ob: OB_OPTIONS };
    /** EWO single-config firing on whatever series the variant computes on. */
    const ewoFiring = (highsArr: number[], lowsArr: number[], closesArr: number[], datesArr: string[], expand?: { weekIndex: number[]; dailyLen: number; mult: number }) =>
      screen && screen.family === "ewo" ? ewoFiringOn(screen, highsArr, lowsArr, closesArr, datesArr, expand) : null;
    setIsRunning(true);
    setResults([]);
    if (!screen) rank.clear();
    cancelRef.current = false;
    const runToken = ++runTokenRef.current;
    /** This run was superseded (Input Series switched) — drop whatever it produces. */
    const stale = () => runToken !== runTokenRef.current;

    const allDates = await xo();
    const { tickerList, combinedBasket } = buildRunList();

    if (tickerList.length === 0) {
      setIsRunning(false);
      return;
    }
    if (hourlyRun && tickerList.length > HOURLY_MAX_NAMES) {
      setIsRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickerList.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    setProgress({ current: 0, total: tickerList.length });
    // Universe / basket runs on a metric: load it for every name in ONE batch request.
    if (runMetric && tickerList.length > 1) await primeSignalMetric(tickerList.map((t: any) => t.ticker), runMetric);
    if (stale()) { setIsRunning(false); return; }

    // EWO mode — daily with worker pool
    if (runSubMode === "ewo") {
      if (frequency === "daily" || hourlyRun) { // hourly bars run the daily kernel with 7 bars / day
        workerPoolRef.current?.terminate();
        const concurrency = Math.min(Math.max(2, navigator.hardwareConcurrency || 4), 8);
        const { RealWorkerPool } = await import("@/lib/realWorkerPool");
        const pool = new RealWorkerPool(() => createOscWorker(), concurrency);
        workerPoolRef.current = pool;

        const ewoParams = {
          ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
          ewoFast: ewoGrid.fast,
          ewoSlow: ewoGrid.slow,
          ewoThresholdPct: ewoGrid.thr,
          targetReturn,
          returnMode,
          bandMin,
          bandMax,
          minHold,
        };

        const accumulated: any[] = [];
        let doneCount = 0;

        const runOne = async (ticker: any) => {
          if (cancelRef.current) return;
          try {
            const priceData = combinedBasket
              ? await wt(combinedBasket, dateRange).then((s: any) =>
                  s
                    ? {
                        closes: s.closes,
                        highs: s.highs,
                        lows: s.lows,
                        volumes: s.volumes,
                        priceDates: s.priceDates,
                        globalIndices: [],
                      }
                    : null
                )
              : await fetchTickerData(ticker.ticker, allDates);

            if (!priceData || priceData.closes.length < 252 || cancelRef.current || stale()) return;

            const label =
              ticker.ticker === "__PAIR__"
                ? `${pairTickerA}/${pairTickerB}`
                : (ticker.ticker.startsWith("__PAIR__:") && ticker.name) || ticker.ticker;

            const workerResult = await pool.run({
              type: "run",
              ticker: label,
              name: ticker.name,
              closes: priceData.closes,
              highs: priceData.highs,
              lows: priceData.lows,
              ...(priceData.priceCloses ? { priceCloses: priceData.priceCloses } : {}),
              params: ewoParams,
            });

            if (!workerResult || stale()) return;
            if (screen) {
              const info = ewoFiring(priceData.highs, priceData.lows, priceData.closes, priceData.priceDates);
              if (info) firingMap.set(workerResult.ticker, info);
            }

            // Price features (hit conditions) read the traded price: on a metric run, price for all three.
            const px = tradePricesOf(priceData);
            const priceContext = {
              prices: px,
              highs: priceData.priceCloses ? px : priceData.highs,
              lows: priceData.priceCloses ? px : priceData.lows,
              volumes: priceData.volumes,
              dates: priceData.priceDates,
              globalIndices: priceData.globalIndices,
              benchmarkPrices: null,
              mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
              pairLegA: mode === "pairCombo" ? ticker.pairA : mode === "pair" ? pairTickerA : undefined,
              pairLegB: mode === "pairCombo" ? ticker.pairB : mode === "pair" ? pairTickerB : undefined,
            };

            accumulated.push({
              ticker: workerResult.ticker,
              name: workerResult.name,
              configs: workerResult.configs,
              configsTested: workerResult.configsTested,
              bestConfigLabel: workerResult.bestConfigLabel,
              bestCategory: SIGNAL_LABELS[workerResult.bestCategory as keyof typeof SIGNAL_LABELS]?.label ?? workerResult.bestCategory,
              bestScore: workerResult.bestScore,
              currentSignal: workerResult.currentSignal,
              currentValue: workerResult.currentValue,
              currentValuePct: workerResult.currentValuePct,
              priceContext,
            });
          } catch {
          } finally {
            doneCount++;
            setProgress({ current: doneCount, total: tickerList.length });
            if ((doneCount % 3 === 0 || doneCount === tickerList.length) && !stale()) {
              setResults([...accumulated]);
              if (screen) setScreenFiring(new Map(firingMap));
            }
          }
        };

        await runLanes(tickerList, concurrency, runOne);
        if (stale()) { pool.terminate(); if (workerPoolRef.current === pool) workerPoolRef.current = null; setIsRunning(false); return; }
        setResults([...accumulated]);
        // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
        if (!screen) { persistResults(accumulated); rank.finish(accumulated); }
        if (screen) setScreenFiring(new Map(firingMap));
        pool.terminate();
        workerPoolRef.current = null;
        setIsRunning(false);
        return;
      }

      // EWO coarse modes (W, M, W/D, M/D) — same real worker pool as the
      // daily sweep; the kernels live in lib/workerPool.runEwoCoarseScan.
      // (These loops used to run inline on the main thread and froze the UI
      // for the duration of a ~15k-config sweep.)
      {
        workerPoolRef.current?.terminate();
        const concurrency = Math.min(Math.max(2, navigator.hardwareConcurrency || 4), 8);
        const { RealWorkerPool } = await import("@/lib/realWorkerPool");
        const pool = new RealWorkerPool(() => createOscWorker(), concurrency);
        workerPoolRef.current = pool;

        const variant = frequency.endsWith("_on_daily") ? "wod" : "period";
        const coarseMode = frequency.startsWith("monthly") ? "monthly" : "weekly";
        const ewoParams = {
          ewoFast: ewoGrid.fast,
          ewoSlow: ewoGrid.slow,
          ewoThresholdPct: ewoGrid.thr,
          targetReturn,
          returnMode,
          bandMin,
          bandMax,
          minHold,
        };

        const accumulated: any[] = [];
        let doneCount = 0;

        const runOne = async (ticker: any) => {
          if (cancelRef.current) return;
          try {
            const priceData = combinedBasket
              ? await wt(combinedBasket, dateRange).then((d: any) =>
                  d
                    ? { closes: d.closes, highs: d.highs, lows: d.lows, volumes: d.volumes, priceDates: d.priceDates, globalIndices: [] }
                    : null
                )
              : await fetchTickerData(ticker.ticker, allDates);
            if (!priceData || cancelRef.current || stale()) return;

            const label =
              ticker.ticker === "__PAIR__"
                ? `${pairTickerA}/${pairTickerB}`
                : (ticker.ticker.startsWith("__PAIR__:") && ticker.name) || ticker.ticker;

            const workerResult = await pool.run({
              type: "coarse",
              variant,
              mode: coarseMode,
              ticker: label,
              name: ticker.name,
              closes: priceData.closes,
              highs: priceData.highs,
              lows: priceData.lows,
              dates: priceData.priceDates,
              ...(priceData.priceCloses ? { priceCloses: priceData.priceCloses } : {}),
              params: ewoParams,
            });
            if (!workerResult || stale()) return;
            const px = tradePricesOf(priceData);
            const isMetricRow = !!priceData.priceCloses;
            if (screen) {
              // W/M: detect on the worker's weekly bars; W/D, M/D: weekly EWO expanded onto the daily axis.
              const info = variant === "wod"
                ? (() => {
                    const wodMode = coarseMode === "monthly" ? "monthly" : undefined;
                    const wkC = qe(priceData.closes, priceData.priceDates, wodMode);
                    const wkH = qe(priceData.highs, priceData.priceDates, wodMode);
                    const wkL = qe(priceData.lows, priceData.priceDates, wodMode);
                    return ewoFiring(wkH.prices, wkL.prices, priceData.closes, priceData.priceDates, { weekIndex: wkC.weekIndex, dailyLen: priceData.closes.length, mult: wodMode ? 21 : 5 });
                  })()
                : ewoFiring(workerResult.weekly.highs, workerResult.weekly.lows, workerResult.weekly.closes, workerResult.weekly.dates);
              if (info) firingMap.set(workerResult.ticker, info);
            }

            const pairMeta = {
              benchmarkPrices: null,
              mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
              pairLegA: mode === "pairCombo" ? ticker.pairA : mode === "pair" ? pairTickerA : undefined,
              pairLegB: mode === "pairCombo" ? ticker.pairB : mode === "pair" ? pairTickerB : undefined,
            };
            const priceContext =
              variant === "wod"
                ? {
                    prices: px,
                    highs: isMetricRow ? px : priceData.highs,
                    lows: isMetricRow ? px : priceData.lows,
                    volumes: priceData.volumes,
                    dates: priceData.priceDates,
                    globalIndices: priceData.globalIndices,
                    ...pairMeta,
                  }
                : {
                    // Metric rows: the coarse bars' traded price (the worker's weekly.priceCloses).
                    prices: workerResult.weekly.priceCloses ?? workerResult.weekly.closes,
                    highs: workerResult.weekly.priceCloses ?? workerResult.weekly.highs,
                    lows: workerResult.weekly.priceCloses ?? workerResult.weekly.lows,
                    volumes: workerResult.weekly.volumes,
                    dates: workerResult.weekly.dates,
                    globalIndices: workerResult.weekly.dailyIndexMap.map((x: number) => priceData.globalIndices[x] ?? -1),
                    ...pairMeta,
                  };

            accumulated.push({
              ticker: workerResult.ticker,
              name: workerResult.name,
              configs: workerResult.configs,
              configsTested: workerResult.configsTested,
              bestConfigLabel: workerResult.bestConfigLabel,
              bestCategory: SIGNAL_LABELS[workerResult.bestCategory as keyof typeof SIGNAL_LABELS]?.label ?? workerResult.bestCategory,
              bestScore: workerResult.bestScore,
              currentSignal: workerResult.currentSignal,
              currentValue: workerResult.currentValue,
              currentValuePct: workerResult.currentValuePct,
              priceContext,
            });
          } catch {
          } finally {
            doneCount++;
            setProgress({ current: doneCount, total: tickerList.length });
            if ((doneCount % 3 === 0 || doneCount === tickerList.length) && !stale()) {
              setResults([...accumulated]);
              if (screen) setScreenFiring(new Map(firingMap));
            }
          }
        };

        await runLanes(tickerList, concurrency, runOne);
        if (stale()) { pool.terminate(); if (workerPoolRef.current === pool) workerPoolRef.current = null; setIsRunning(false); return; }
        setResults([...accumulated]);
        // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
        if (!screen) { persistResults(accumulated); rank.finish(accumulated); }
        if (screen) setScreenFiring(new Map(firingMap));
        pool.terminate();
        workerPoolRef.current = null;
        setIsRunning(false);
        return;
      }
    }

    // Stoch mode
    const accumulated: any[] = [];
    for (let idx = 0; idx < tickerList.length && !cancelRef.current; idx++) {
      const ticker = tickerList[idx];
      setProgress({ current: idx + 1, total: tickerList.length });
      try {
        const priceData = combinedBasket
          ? await wt(combinedBasket, dateRange).then((x: any) =>
              x
                ? { closes: x.closes, highs: x.highs, lows: x.lows, volumes: x.volumes, priceDates: x.priceDates, globalIndices: [] }
                : null
            )
          : await fetchTickerData(ticker.ticker, allDates);

        if (!priceData || stale()) continue;
        // Forward profiles on the traded PRICE (a metric run's `closes` are the metric).
        const dailyCloses = tradePricesOf(priceData);
        const dailyLen = priceData.closes.length;

        let wkHighs: number[], wkLows: number[], wkCloses_: number[], weeklyObj: any | null = null;
        let wkData_daily: any | null = null, wkData_wod: any | null = null;

        if (frequency.endsWith("_on_daily")) {
          if (dailyLen < 252) continue;
          const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
          const wkC = qe(priceData.closes, priceData.priceDates, wodMode);
          const wkH = qe(priceData.highs, priceData.priceDates, wodMode);
          const wkL = qe(priceData.lows, priceData.priceDates, wodMode);
          if (wkC.prices.length < (wodMode ? 24 : 52)) continue;
          wkCloses_ = wkC.prices; wkHighs = wkH.prices; wkLows = wkL.prices;
          wkData_wod = wkC;
        } else {
          weeklyObj = mo({ dates: priceData.priceDates, closes: priceData.closes, adjCloses: priceData.closes, highs: priceData.highs, lows: priceData.lows }, ht);
          const minLen = ht === "weekly" ? 52 : ht === "monthly" ? 24 : 252;
          if (weeklyObj.closes.length < minLen) continue;
          wkCloses_ = weeklyObj.closes; wkHighs = weeklyObj.highs; wkLows = weeklyObj.lows;
        }
        // Stochastic (close-only): %K = the close's position in its own N-bar CLOSE range.
        if (closeOnlyRun) { wkHighs = wkCloses_; wkLows = wkCloses_; }

        const configs: any[] = [];
        const isBand = returnMode === "band";
        const bandObj = isBand ? { minReturn: bandMin, maxReturn: bandMax } : null;

        for (const kLen of stochGrid.periods) {
          for (const sk of stochGrid.smoothK) {
            for (const sd of stochGrid.smoothD) {
              // The lines depend on the period and smoothings only: once for every OS/OB pair.
              const { k: kLine, d: dLine } = Kt(wkHighs, wkLows, wkCloses_, kLen, sk, sd);
              let kDaily: any[], dDaily: any[];

              if (frequency.endsWith("_on_daily") && wkData_wod) {
                const mapToDaily = (arr: any[]) => {
                  const mapped = arr.map((v: number | null) => (v === null ? NaN : v));
                  return Vt(mapped, wkData_wod.weekIndex, dailyLen).map((v: number) =>
                    Number.isFinite(v) ? v : null
                  );
                };
                kDaily = mapToDaily(kLine);
                dDaily = mapToDaily(dLine);
              } else {
                kDaily = kLine;
                dDaily = dLine;
              }

              const warmup =
                frequency.endsWith("_on_daily")
                  ? Math.max((kLen + sk + sd) * (frequency === "monthly_on_daily" ? 21 : 5), 21) + 126
                  : ht === "weekly"
                  ? kLen + sk + sd + 26
                  : ht === "monthly"
                  ? kLen + sk + sd + 12
                  : kLen + sk + sd + 126;

              for (const os of stochGrid.os) {
                for (const ob of stochGrid.ob) {
                  if (os >= ob) continue;
                  const signals = wo(kDaily, dDaily, os, ob, stochSignalMode, warmup);
                  if (screen) {
                    // Grid-of-one: this iteration IS the screened config — record its firing info.
                    const barDates: string[] = (ht === "weekly" || ht === "monthly") && weeklyObj ? weeklyObj.dates : priceData.priceDates;
                    firingMap.set(
                      ticker.ticker === "__PAIR__" ? `${pairTickerA}/${pairTickerB}` : (ticker.ticker.startsWith("__PAIR__:") && ticker.name) || ticker.ticker,
                      buildFiringInfo(signals, barDates),
                    );
                  }
                  const buyProfiles: any[] = [];
                  const sellProfiles: any[] = [];
                  let lastIdx = -1;

                  for (const sig of signals) {
                    if (minHold > 0 && sig.index < lastIdx) continue;
                    const dailyIdx =
                      (ht === "weekly" || ht === "monthly") && weeklyObj ? fo(sig.index, weeklyObj) : sig.index;
                    if (dailyIdx < 0) continue;
                    const profile = Lt(dailyCloses, dailyIdx, targetReturn, sig.direction, bandObj, minHold, null, hourlyRun ? HOURLY_BARS_PER_DAY : 1);
                    sig.direction === "buy" ? buyProfiles.push(profile) : sellProfiles.push(profile);
                    if (minHold > 0) lastIdx = sig.index + minHold;
                  }

                  const buySummary = Ve(buyProfiles, "buy");
                  const sellSummary = Ve(sellProfiles, "sell");
                  const buyComposite = He(buySummary, "buy", isBand);
                  const sellComposite = He(sellSummary, "sell", isBand);
                  const cats = [
                    { category: "buy", label: SIGNAL_LABELS.buy.label, description: SIGNAL_LABELS.buy.description, summary: buySummary, composite: buyComposite, profiles: buyProfiles },
                    { category: "sell", label: SIGNAL_LABELS.sell.label, description: SIGNAL_LABELS.sell.description, summary: sellSummary, composite: sellComposite, profiles: sellProfiles },
                  ];
                  const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
                  configs.push({
                    configLabel: stochCfgLabel(closeOnlyRun, kLen, sk, sd, os, ob),
                    configKey: `${kLen}_${sk}_${sd}_${os}_${ob}`,
                    categories: cats,
                    bestCategory: best.category,
                    bestScore: best.composite.score,
                  });
                }
              }
            }
          }
        }

        if (configs.length === 0) continue;
        const TOP_N = 6;
        const sortedC = [...configs].sort((a, b) => (b.bestRank ?? b.bestScore) - (a.bestRank ?? a.bestScore));
        const topKeys = new Set(sortedC.slice(0, TOP_N).map((c) => c.configKey));
        for (const c of configs) {
          if (!topKeys.has(c.configKey)) {
            for (const cat of c.categories) cat.profiles = undefined;
          }
        }
        const bestCfg = configs.reduce((a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b));
        const partsK = bestCfg.configKey.split("_").map(Number);
        const [bKLen, bSK, bSD, bOS, bOB] = partsK;
        const { k: bestK, d: bestD } = Kt(wkHighs!, wkLows!, wkCloses_!, bKLen, bSK, bSD);
        const lastK = bestK[bestK.length - 1];
        const prevK = bestK[bestK.length - 2] ?? null;
        const currentValue = lastK !== null ? Math.round(lastK * 10) / 10 : null;

        let currentSignal = "None";
        if (lastK !== null) {
          if (lastK <= bOS) currentSignal = "Oversold";
          else if (lastK >= bOB) currentSignal = "Overbought";
          else currentSignal = "Neutral";
          if (prevK !== null) {
            if (stochSignalMode === "cross_out_of_band") {
              if (prevK <= bOS && lastK > bOS) currentSignal = "→ Exit OS";
              else if (prevK >= bOB && lastK < bOB) currentSignal = "→ Exit OB";
            } else {
              const lastD = bestD[bestD.length - 1];
              const prevD = bestD[bestD.length - 2] ?? null;
              if (lastD !== null && prevD !== null) {
                if (prevK <= prevD && lastK > lastD && lastK <= bOS && lastD <= bOS) currentSignal = "→ K×D Buy";
                else if (prevK >= prevD && lastK < lastD && lastK >= bOB && lastD >= bOB) currentSignal = "→ K×D Sell";
              }
            }
          }
        }

        const tickerLabel =
          ticker.ticker === "__PAIR__"
            ? `${pairTickerA}/${pairTickerB}`
            : (ticker.ticker.startsWith("__PAIR__:") && ticker.name) || ticker.ticker;

        // Metric rows: hit conditions read the traded price (weekly bars resampled the same way).
        const pxWeekly: number[] | null = weeklyObj && priceData.priceCloses
          ? mo({ dates: priceData.priceDates, closes: dailyCloses, adjCloses: dailyCloses, highs: dailyCloses, lows: dailyCloses }, ht).closes
          : null;
        const priceCtx = weeklyObj
          ? {
              prices: pxWeekly ?? weeklyObj.closes,
              highs: pxWeekly ?? weeklyObj.highs,
              lows: pxWeekly ?? weeklyObj.lows,
              volumes: weeklyObj.volumes,
              dates: weeklyObj.dates,
              globalIndices: weeklyObj.dailyIndexMap.map((x: number) => priceData.globalIndices[x] ?? -1),
              benchmarkPrices: null,
              mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
              pairLegA: mode === "pairCombo" ? ticker.pairA : mode === "pair" ? pairTickerA : undefined,
              pairLegB: mode === "pairCombo" ? ticker.pairB : mode === "pair" ? pairTickerB : undefined,
            }
          : {
              prices: dailyCloses,
              highs: priceData.priceCloses ? dailyCloses : priceData.highs,
              lows: priceData.priceCloses ? dailyCloses : priceData.lows,
              volumes: priceData.volumes,
              dates: priceData.priceDates,
              globalIndices: priceData.globalIndices,
              benchmarkPrices: null,
              mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
              pairLegA: mode === "pairCombo" ? ticker.pairA : mode === "pair" ? pairTickerA : undefined,
              pairLegB: mode === "pairCombo" ? ticker.pairB : mode === "pair" ? pairTickerB : undefined,
            };

        if (stale()) continue;
        accumulated.push({
          ticker: tickerLabel,
          name: ticker.name,
          configs,
          bestConfigLabel: bestCfg.configLabel,
          bestCategory: SIGNAL_LABELS[bestCfg.bestCategory as keyof typeof SIGNAL_LABELS]?.label ?? bestCfg.bestCategory,
          bestScore: bestCfg.bestScore,
          priceContext: priceCtx,
          currentSignal,
          currentValue,
          currentValuePct: null,
        });
        if (idx % 5 === 0 || idx === tickerList.length - 1) {
          setResults([...accumulated]);
          if (screen) setScreenFiring(new Map(firingMap));
        }
      } catch (e) {
        // Swallowing this silently hid a broken stoch path for weeks.
        console.error(`[oscillators] stoch run failed for ${ticker?.ticker}: ${String((e as any)?.stack ?? e)}`);
      }
    }
    if (stale()) { setIsRunning(false); return; }
    setResults(accumulated);
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) { persistResults(accumulated); rank.finish(accumulated); }
    if (screen) setScreenFiring(new Map(firingMap));
    setIsRunning(false);
  }, [
    rank.clear, rank.finish,
    pinnedUniverse,
    filteredAllTickers, selectedTicker, pairTickerA, pairTickerB, mode, subMode, stochSignalMode,
    targetReturn, returnMode, bandMin, bandMax, minHold, frequency, dateRange, basketTickers,
    basketRunMode, basketsDef, runMetric, closeOnlyRun,
  ]);
  useOptimizerRunAll(runOptimizer); // unified /optimizers "Run selected" fan-out

  // ── Research → Charts / Screen hand-offs ──
  const stochIndicator = useCallback((kLen: number, sk: number, sd: number): HandoffIndicator => ({
    // Registry slow stochastic = the same H/L %K → SMA(sk) → SMA(sd) the sweep uses (the built-in "stochastic" is close-only, unsmoothed).
    kind: "registry", id: "slowstoch", params: { kPeriod: kLen, dPeriod: sd, slowing: sk }, freq: handoffFreq(frequency as string),
  }), [frequency]);

  /** Plot a row's best config: Stoch → built-in stochastic (+ entries when screened); EWO → entries only (needs Screen data). */
  const plotRowOnCharts = useCallback((ticker: string, cfg: any) => {
    if (!canPlotTicker(ticker)) return;
    const spec = parseOscConfig(subMode, cfg);
    const info = screenFiring.get(ticker);
    if (!spec) return;
    // Metric run: the oscillator was computed on the metric — plot that series (single names only).
    const series = runMetric && !ticker.includes("/") ? metricHandoffSeries(inputSelection) : undefined;
    if (spec.family === "stoch") {
      sendConfigToCharts({ ticker, ...(series ? { series } : {}), label: `${spec.label} (${stochSignalMode})`, source: "research:oscillators", indicators: [stochIndicator(spec.kLen, spec.sk, spec.sd)], signals: info?.signals });
    } else {
      if (!info || info.signals.length === 0) return;
      sendConfigToCharts({ ticker, ...(series ? { series } : {}), label: spec.label, source: "research:oscillators", indicators: [], signals: info.signals });
    }
  }, [subMode, screenFiring, stochIndicator, stochSignalMode, runMetric, inputSelection]);

  /** Copy a row's best config into the Evaluate inputs and re-run the sweep on the current scope with that ONE config. */
  const screenConfig = useCallback((cfg: any) => {
    if (isRunning) return;
    const spec = parseOscConfig(subMode, cfg);
    if (!spec) return;
    setSubMode(spec.family);
    if (spec.family === "stoch") {
      setStochK(spec.kLen); setStochSmoothK(spec.sk); setStochSmoothD(spec.sd); setStochOS(spec.os); setStochOB(spec.ob);
    } else {
      setEwoFast(spec.fast); setEwoSlow(spec.slow); setEwoThreshPct(spec.thr);
    }
    setFiringFilter("recent");
    screenRef.current = spec;
    void runOptimizer();
  }, [isRunning, subMode, runOptimizer]);

  /** Universe ranking → Screen: look up the real config in the top name's row by label. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x: any) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs?.find((c: any) => c.configLabel === r.label);
    if (cfg) screenConfig(cfg);
  };
  const rankNote = rank.view
    ? rank.view.note ?? ((rank.view.ranking.signalType || subMode) === "ewo" ? "EWO: each name contributes its top 200 configs (kernel cap), so thin configs are under-counted" : undefined)
    : undefined;

  const evalPlotTicker = useMemo(() => {
    const t = mode === "pair" ? "" : mode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [mode, selectedTicker, filteredAllTickers]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, subMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, stochSignalMode, ewoFast, ewoSlow, ewoThreshPct, frequency, runMetric, closeOnlyRun]),
    [evalPlotTicker, evalSide, subMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, stochSignalMode, ewoFast, ewoSlow, ewoThreshPct, frequency, runMetric, closeOnlyRun]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    const series = runMetric ? metricHandoffSeries(inputSelection) : undefined;
    if (subMode === "stoch") {
      sendConfigToCharts({
        ticker: evalPlotTicker,
        ...(series ? { series } : {}),
        label: `${stochCfgLabel(closeOnlyRun, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB)} (${stochSignalMode})`,
        source: "research:oscillators",
        indicators: [stochIndicator(stochK, stochSmoothK, stochSmoothD)],
        signals,
      });
    } else {
      if (signals.length === 0) return;
      sendConfigToCharts({ ticker: evalPlotTicker, ...(series ? { series } : {}), label: `EWO(${ewoFast},${ewoSlow}) thr ${ewoThreshPct}%`, source: "research:oscillators", indicators: [], signals });
    }
  }, [evalResult, evalPlotTicker, evalPlotStale, evalSide, subMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, stochSignalMode, ewoFast, ewoSlow, ewoThreshPct, stochIndicator, runMetric, closeOnlyRun, inputSelection]);

  const runEvaluate = useCallback(async () => {
    setIsEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceContext(null);
    setEvalNote(null);
    const evalToken = runTokenRef.current;
    try {
      const allDates = await xo();
      const ticker =
        mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
      if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
        setEvalNote("Pick two different tickers for the pair first.");
        setIsEvaluating(false);
        return;
      }
      if (!ticker) { setEvalNote("Pick a ticker first."); setIsEvaluating(false); return; }
      const priceData = await fetchTickerData(ticker, allDates);
      if (!priceData) {
        // Previously a SILENT no-op — a bad symbol (or <252 bars of history)
        // made the button appear dead.
        setEvalNote(runMetric
          ? `No usable ${runMetric} history for ${ticker} (need ≥252 daily bars where both the metric and the price exist in the selected range).`
          : `No usable price data for ${ticker} (need ≥252 daily bars in the selected range).`);
        setIsEvaluating(false);
        return;
      }

      let { closes, highs, lows, volumes, priceDates, globalIndices } = priceData;
      // Metric runs: the oscillator reads the metric (`closes` / `highs` / `lows`); `tradeCloses`
      // is the traded price on the same bars, which every outcome reads. Null = price run.
      let tradeCloses: number[] | null = priceData.priceCloses ?? null;
      // Apply the frequency toggle (grid parity — Evaluate previously ignored
      // it and always computed stoch/EWO on daily bars).
      const evalHt = mode === "pair" ? "daily" : ht;
      if (evalHt === "weekly" || evalHt === "monthly") {
        const ds = mo({ dates: priceDates, closes, adjCloses: closes, highs, lows }, evalHt) as any;
        if ((ds.closes as number[]).length < (evalHt === "monthly" ? 24 : 52)) { setIsEvaluating(false); return; }
        const map = ds.dailyIndexMap as number[];
        globalIndices = globalIndices.length ? map.map((di: number) => globalIndices[di]) : globalIndices;
        volumes = ds.volumes as number[];
        if (tradeCloses) {
          const tc = tradeCloses;
          tradeCloses = mo({ dates: priceDates, closes: tc, adjCloses: tc, highs: tc, lows: tc }, evalHt).closes as number[];
        }
        closes = ds.closes as number[];
        highs = ds.highs as number[];
        lows = ds.lows as number[];
        priceDates = ds.dates as string[];
      }
      // Stochastic (close-only) — always on a metric, where EWO also reads the metric's closes.
      if ((subMode === "stoch" && closeOnlyRun) || runMetric) { highs = closes; lows = closes; }
      const datesArr = priceDates.length === closes.length ? priceDates : new Array(closes.length).fill("");
      const side = evalSide === "long" ? "buy" : "sell";
      const signalIndices: number[] = [];

      // Real W/D + M/D evaluation (grid parity): compute the oscillator on
      // weekly/monthly bars, expand the values back onto the daily axis, and
      // detect + evaluate signals on daily bars.
      const evalOnDaily = mode !== "pair" && (frequency as string).endsWith("_on_daily");
      const evalWodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
      const evalWodMult = evalWodMode ? 21 : 5;
      const expandNullable = (arr: (number | null)[], weekIndex: number[]): (number | null)[] =>
        (Vt(arr.map((v: number | null) => (v === null ? NaN : v)), weekIndex, closes.length) as number[])
          .map((v) => (Number.isFinite(v) ? v : null));

      if (subMode === "stoch") {
        let kArr: (number | null)[], dArr: (number | null)[], warmup: number;
        if (evalOnDaily) {
          const wkC = qe(closes, priceDates, evalWodMode);
          const wkH = qe(highs, priceDates, evalWodMode);
          const wkL = qe(lows, priceDates, evalWodMode);
          if (wkC.prices.length < (evalWodMode ? 24 : 52)) { setIsEvaluating(false); return; }
          const { k, d } = Kt(wkH.prices, wkL.prices, wkC.prices, stochK, stochSmoothK, stochSmoothD);
          kArr = expandNullable(k, wkC.weekIndex);
          dArr = expandNullable(d, wkC.weekIndex);
          warmup = Math.max((stochK + stochSmoothK + stochSmoothD) * evalWodMult, 21) + 126;
        } else {
          const { k, d } = Kt(highs, lows, closes, stochK, stochSmoothK, stochSmoothD);
          kArr = k; dArr = d;
          warmup = stochK + stochSmoothK + stochSmoothD + 5;
        }
        const signals = wo(kArr, dArr, stochOS, stochOB, stochSignalMode, warmup);
        for (const sig of signals) if (sig.direction === side) signalIndices.push(sig.index);
      } else {
        let ewoVals: (number | null)[], warmup: number;
        if (evalOnDaily) {
          const wkC = qe(closes, priceDates, evalWodMode);
          const wkH = qe(highs, priceDates, evalWodMode);
          const wkL = qe(lows, priceDates, evalWodMode);
          if (wkC.prices.length < (evalWodMode ? 24 : 52)) { setIsEvaluating(false); return; }
          ewoVals = expandNullable(at(wkH.prices, wkL.prices, ewoFast, ewoSlow), wkC.weekIndex);
          warmup = Math.max(Math.max(ewoFast, ewoSlow) * evalWodMult, 21) + 126;
        } else {
          ewoVals = at(highs, lows, ewoFast, ewoSlow);
          warmup = Math.max(ewoFast, ewoSlow) + 5;
        }
        const lastPrice = closes[closes.length - 1] ?? 0;
        // |level|: a metric can be ≤ 0 (spreads); a price is > 0 (unchanged).
        const thrAbs = (ewoThreshPct / 100) * Math.abs(lastPrice);
        const signals = Ft(ewoVals, thrAbs, warmup);
        for (const sig of signals) if (sig.direction === side) signalIndices.push(sig.index);
      }

      signalIndices.sort((a, b) => a - b);
      // Outcomes on PRICE: the metric only decides when a signal fires.
      const outPrices = tradeCloses ?? closes;
      const result = hr(outPrices, datesArr, signalIndices, evalSide, targetReturn, minHold, null, "3M",
        evalHt === "weekly" || evalHt === "monthly" ? evalHt : hourlyRun ? "hourly" : null); // horizons stay calendar time on weekly / monthly / hourly bars
      if (evalToken !== runTokenRef.current) return; // Input Series switched: drop the stale result
      setEvalResult(result);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: outPrices,
        highs: tradeCloses ?? highs,
        lows: tradeCloses ?? lows,
        volumes,
        dates: datesArr,
        globalIndices,
        benchmarkPrices: null,
        mode: mode === "pair" ? "pair" : "single",
        pairLegA: mode === "pair" ? pairTickerA : undefined,
        pairLegB: mode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setIsEvaluating(false);
    }
  }, [
    mode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, subMode, stochSignalMode,
    stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, ewoFast, ewoSlow, ewoThreshPct,
    targetReturn, minHold, evalSide, dateRange, frequency, runMetric, closeOnlyRun,
  ]);

  const evalLabel = useMemo(() => {
    if (subMode === "stoch") return `${closeOnlyRun ? "Stoch close-only" : "Stoch"} ${stochK}/${stochSmoothK}/${stochSmoothD} OS=${stochOS} OB=${stochOB} (${stochSignalMode}) [${evalSide}]`;
    const thr = ewoThreshPct === 0 ? "zero" : `±${ewoThreshPct.toFixed(2)}%`;
    return `EWO ${ewoFast}/${ewoSlow} ${thr} [${evalSide}]`;
  }, [subMode, stochSignalMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, ewoFast, ewoSlow, ewoThreshPct, evalSide, closeOnlyRun]);

  const evalTickerLabel = useMemo(
    () =>
      mode === "pair"
        ? `${pairTickerA || "A"}/${pairTickerB || "B"}`
        : mode === "single"
        ? selectedTicker || "—"
        : filteredAllTickers[0]?.ticker || "—",
    [mode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers]
  );

  // Column filters on the results table (filter in displayed units: hit/avg are fractions shown as %).
  const resultColumns = useMemo<FilterColumn<any>[]>(() => {
    const usePct = subMode === "ewo" && ewoDisplay === "pct";
    const valueLabel = subMode === "stoch" ? "%K now" : usePct ? "EWO now %" : "EWO now";
    const hzs = (FORWARD_HORIZONS as readonly any[]).filter((_: any, i: number) => i >= 2);
    return [
      { key: "ticker", type: "text", label: "Ticker", get: (e) => e.ticker },
      { key: "value", type: "num", label: valueLabel, get: (e) => (usePct ? e.currentValuePct : e.currentValue) ?? null },
      { key: "signal", type: "cat", label: optFilterLabel("signalNow"), get: (e) => e.currentSignal ?? null },
      { key: "config", type: "text", label: optFilterLabel("bestConfig"), get: (e) => oscBest(e).bestCfg?.configLabel ?? null },
      { key: "side", type: "cat", label: optFilterLabel("side"), get: (e) => e.bestCategory ?? null },
      ...hzs.map((h: any): FilterColumn<any> => ({
        key: `hit-${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label, band: returnMode === "band" }),
        get: (e) => {
          const s = oscBest(e).bestSummary;
          if (!s) return null;
          const r = returnMode === "band" ? (s.bandHitRate?.[h.label] ?? s.hitRate[h.label]) : s.hitRate[h.label];
          return r == null ? null : r * 100;
        },
      })),
      ...hzs.map((h: any): FilterColumn<any> => ({
        key: `avg-${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }),
        get: (e) => { const v = oscBest(e).bestSummary?.avgReturn[h.label]; return v == null ? null : v * 100; },
      })),
      ...hzs.map((h: any): FilterColumn<any> => ({
        key: `pf-${h.label}`, type: "num", label: optFilterLabel("pf", { h: h.label }),
        get: (e) => oscBest(e).bestSummary?.profitFactor[h.label] ?? null,
      })),
      { key: "score", type: "num", label: optFilterLabel("score"), get: (e) => e.bestScore ?? null },
    ];
  }, [subMode, ewoDisplay, returnMode]);
  const cf = useColumnFilters(resultColumns, { persistKey: "oscillators-results" });

  const captureInputs = useCallback(
    () => ({
      colFilters: cf.filters,
      selectedTicker,
      subMode,
      stochSignalMode,
      targetReturn,
      mode,
      // Slimmed persisted copy, not the live array — a mid-run workspace
      // autosave must never serialize priceContext for every ticker.
      results: persistedSnapshot(),
      expandedTicker,
      sortBy,
      returnMode,
      bandMin,
      bandMax,
      minHold,
      ewoDisplay,
      frequency,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketRunMode,
      evalResult,
      evalSide,
      universePin: universePin.serialize(),
      // Only when not the default (absent = price / classic H/L), so price saves are unchanged.
      ...(pickedMetric ? { inputSelection: persistableInput(inputSelection) } : {}),
      ...(stochCloseOnly ? { stochCloseOnly: true } : {}),
    }),
    // `results` stays in the deps so a completed run changes the serialize identity and gets pushed to the workspace (the payload itself is the slim snapshot).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cf.filters, selectedTicker, subMode, stochSignalMode, targetReturn, mode, persistedSnapshot, results, expandedTicker, sortBy, returnMode, bandMin, bandMax, minHold, ewoDisplay, frequency, pairTickerA, pairTickerB, basketTickers, basketSourceId, basketRunMode, evalResult, evalSide, universePin.serialize, pickedMetric, inputSelection, stochCloseOnly]
  );

  const applyInputs = useCallback((saved: any) => {
    if (!saved) return;
    if (saved.selectedTicker) { setSelectedTicker(saved.selectedTicker); wasInitializedRef.current = true; }
    if (saved.subMode) setSubMode(saved.subMode);
    if (saved.stochSignalMode) setStochSignalMode(saved.stochSignalMode);
    if (typeof saved.targetReturn === "number") setTargetReturn(saved.targetReturn);
    if (saved.returnMode) setReturnMode(saved.returnMode);
    if (typeof saved.bandMin === "number") setBandMin(saved.bandMin);
    if (typeof saved.bandMax === "number") setBandMax(saved.bandMax);
    if (typeof saved.minHold === "number") setMinHold(saved.minHold);
    if (saved.ewoDisplay === "raw" || saved.ewoDisplay === "pct") setEwoDisplay(saved.ewoDisplay);
    if (isValidFrequency(saved.frequency)) { // every mode incl. M/D (a saved M/D used to be dropped)
      setFrequency(saved.frequency);
    } else if (saved.timeframe === "weekly" && saved.frequency === undefined) {
      setFrequency("weekly");
    }
    if (["single", "universe", "pair", "pairCombo", "basket"].includes(saved.mode)) setMode(saved.mode);
    if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);
    // A stale empty array (captured mid-run) must not erase rows restored from localStorage.
    if (Array.isArray(saved.results) && saved.results.length > 0) setResults(saved.results);
    if (saved.expandedTicker !== undefined) setExpandedTicker(saved.expandedTicker);
    if (saved.sortBy) setSortBy(saved.sortBy);
    if (saved.pairTickerA) setPairTickerA(saved.pairTickerA);
    if (saved.pairTickerB) setPairTickerB(saved.pairTickerB);
    if (Array.isArray(saved.basketTickers)) setBasketTickers(saved.basketTickers.filter((s: any) => typeof s === "string"));
    if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
    if (saved.evalResult !== undefined) { setEvalResult(saved.evalResult); setEvalRanKey(null); }
    if (saved.evalSide === "long" || saved.evalSide === "short") setEvalSide(saved.evalSide);
    if (saved.basketRunMode === "stocks" || saved.basketRunMode === "combined") setBasketRunMode(saved.basketRunMode);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    if ("universePin" in saved) universePin.hydrate(saved.universePin);
    // Absent = price / classic H/L (every save made before the metric option).
    const sel = parseInputSelection(saved.inputSelection);
    setInputSelection(sel && inputMetricOf(sel) ? { kind: "workbook", metric: inputMetricOf(sel) as string } : PRICE_INPUT);
    setStochCloseOnly(saved.stochCloseOnly === true);
  }, [cf.setAll, universePin.hydrate]);

  const [wsSave, wsLoad] = useRankWorkspace(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  (useWorkspaceTab as any)("oscillators", wsSave, wsLoad);

  const presetCaptureInputs = useCallback(() => {
    const state = captureInputs();
    const { selectedTicker: _a, pairTickerA: _b, pairTickerB: _c, results: _d, expandedTicker: _e, sortBy: _f, ...rest } = state as any;
    return rest;
  }, [captureInputs]);

  const presetApplyInputs = useCallback((saved: any) => { applyInputs(saved); }, [applyInputs]);

  const rankedResults = useMemo(
    () =>
      results.map((e) => ({
        ...e,
        configs: e.configs.map((cfg: any) => {
          let bestScore = -Infinity, bestRank = -Infinity;
          let bestCat = cfg.categories[0];
          for (const cat of cfg.categories) {
            const dir = cat.category.startsWith("buy") ? "buy" : "sell";
            // Rank by picks the signal; the shown Score stays the 0–100 blend.
            const rk = rankValueByMode(cat.summary, cat.composite.score, dir, scoreWeights);
            if (rk > bestRank) { bestRank = rk; bestScore = ar(cat.summary, cat.composite.score, dir, scoreWeights); bestCat = cat; }
          }
          return { ...cfg, bestScore, bestRank, bestCategory: bestCat };
        }),
      })),
    [results, scoreWeights]
  );

  const filteredSortedResults = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const filtered = (q
      ? rankedResults.filter((e) => e.ticker.toLowerCase().includes(q) || (e.name && e.name.toLowerCase().includes(q)))
      : [...rankedResults]
    ).filter((e) => firingMatches(screenFiring.get(e.ticker), String(e.currentSignal ?? "").startsWith("→"), firingFilter, firingBars));
    if (sortBy === "score") filtered.sort((a, b) => b.bestScore - a.bestScore);
    else if (sortBy === "ticker") filtered.sort((a, b) => a.ticker.localeCompare(b.ticker));
    else if (sortBy === "value") {
      const usePct = subMode === "ewo" && ewoDisplay === "pct";
      filtered.sort((a, b) => {
        const va = usePct ? (a.currentValuePct ?? -Infinity) : (a.currentValue ?? -Infinity);
        const vb = usePct ? (b.currentValuePct ?? -Infinity) : (b.currentValue ?? -Infinity);
        return vb - va;
      });
    } else filtered.sort((a, b) => a.currentSignal.localeCompare(b.currentSignal));
    return filtered;
  }, [rankedResults, sortBy, subMode, ewoDisplay, filterText, screenFiring, firingFilter, firingBars]);

  // Header click-sort (layers on top of the sortBy button order)
  const headerSort = useTableSort<(typeof filteredSortedResults)[number]>("", "desc", "desc", "oscillators");
  const cfResults = useMemo(() => cf.apply(filteredSortedResults), [cf.apply, filteredSortedResults]);
  const displayResults = headerSort.apply(cfResults, (e, key) => {
    if (key === "ticker") return e.ticker;
    if (key === "value") {
      const usePct = subMode === "ewo" && ewoDisplay === "pct";
      return usePct ? (e.currentValuePct ?? null) : (e.currentValue ?? null);
    }
    if (key === "signal") return e.currentSignal;
    if (key === "config") {
      const bestCfg = e.configs.reduce((a: any, b: any) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), e.configs[0]);
      return bestCfg?.configLabel ?? null;
    }
    if (key === "side") return e.bestCategory;
    if (key === "score") return e.bestScore;
    const bestCfg = e.configs.reduce((a: any, b: any) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), e.configs[0]);
    const bestSummary = bestCfg?.categories.reduce((a: any, b: any) => (a.composite.score > b.composite.score ? a : b), bestCfg.categories[0])?.summary;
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
    const horizons = je.filter((_: any, i: number) => i >= 2);
    const rows = cfResults.map((e) => {
      const bestCfg = e.configs.reduce((a: any, b: any) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), e.configs[0]);
      const bestSummary = bestCfg?.categories.reduce(
        (a: any, b: any) => (a.composite.score > b.composite.score ? a : b),
        bestCfg.categories[0]
      )?.summary;
      const row: any = {
        ticker: e.ticker, name: e.name,
        currentValue: e.currentValue ?? null, currentValuePct: e.currentValuePct ?? null,
        currentSignal: e.currentSignal, bestConfig: e.bestConfigLabel,
        bestCategory: e.bestCategory, bestScore: e.bestScore,
      };
      horizons.forEach((h: any) => {
        row[`hitRate_${h.label}`] = bestSummary?.hitRate[h.label] ?? null;
        row[`avgReturn_${h.label}`] = bestSummary?.avgReturn[h.label] ?? null;
      });
      return row;
    });
    const keys = Object.keys(rows[0] || {});
    const csv = [keys.join(","), ...rows.map((r) => keys.map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `oscillator_optimizer_${subMode}.csv`;
    a.click();
  };

  const getValueColor = (v: number | null) => {
    if (v === null) return "text-muted-foreground";
    if (subMode === "stoch") {
      if (v <= 20) return "text-emerald-400";
      if (v <= 40) return "text-green-400";
      if (v >= 80) return "text-red-400";
      if (v >= 60) return "text-orange-400";
      return "text-yellow-400";
    }
    return v > 0 ? "text-green-400" : v < 0 ? "text-red-400" : "text-yellow-400";
  };

  const getSignalClass = (sig: string) => {
    if (sig.includes("Oversold") || sig.includes("Buy") || sig.includes("Cross Up") || sig.includes("Above +Thr") || sig.includes("Above 0") || sig.includes("Exit OS"))
      return "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30";
    if (sig.includes("Overbought") || sig.includes("Sell") || sig.includes("Cross Down") || sig.includes("Below -Thr") || sig.includes("Below 0") || sig.includes("Exit OB"))
      return "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
    if (sig.includes("→")) return "bg-blue-600/20 text-blue-800 dark:text-blue-400 border-blue-600/30";
    if (sig.includes("Neutral") || sig.includes("In Zone")) return "bg-yellow-600/20 text-yellow-800 dark:text-yellow-400 border-yellow-600/30";
    return "bg-muted text-muted-foreground border-border";
  };

  const totalStochConfigs =
    STOCH_PERIODS.length * SMOOTH_K_OPTIONS.length * SMOOTH_D_OPTIONS.length *
    OS_OPTIONS.filter((o) => OB_OPTIONS.some((b) => o < b)).length * OB_OPTIONS.length;

  const totalEwoConfigs = (() => {
    let c = 0;
    for (const f of EWO_FAST_PARAMS) for (const s of EWO_SLOW_PARAMS) if (f < s) c++;
    return c * EWO_THRESH_PCT.length;
  })();

  const totalConfigs = subMode === "stoch" ? totalStochConfigs : totalEwoConfigs;
  const valueColLabel = subMode === "stoch" ? "%K now" : ewoDisplay === "pct" ? "EWO now %" : "EWO now";

  // Input Series ("Metric…" runs the oscillator on a metric) + the Stochastic (close-only) switch,
  // shared by the Optimize and Evaluate toolbars. `where` keeps the testids distinct.
  const inputSeriesControls = (where: "opt" | "eval") => (
    <>
      <div className="flex flex-col gap-0.5">
        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
        <div className="flex items-center gap-1">
          <InputSeriesPicker value={inputSelection} onChange={onInputSelection} options={OSC_INPUT_OPTIONS} family={where === "opt" ? "osc" : "osc-eval"} label="" allowMetric disabled={isRunning} />
        </div>
      </div>
      {subMode === "stoch" && (
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Stoch Range</label>
          <div className="flex gap-px items-center">
            <Hinted id="osc-stoch-range-hl"><button
              data-testid={`osc-stoch-range-hl${where === "eval" ? "-eval" : ""}`}
              className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${!closeOnlyRun ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"} disabled:opacity-40`}
              onClick={() => setStochCloseOnly(false)}
              disabled={isRunning || !!runMetric}
            >
              High/Low (classic)
            </button></Hinted>
            <Hinted id="osc-stoch-range-close"><button
              data-testid={`osc-stoch-range-close${where === "eval" ? "-eval" : ""}`}
              className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${closeOnlyRun ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"} disabled:opacity-40`}
              onClick={() => setStochCloseOnly(true)}
              disabled={isRunning || !!runMetric}
            >
              Stochastic (close-only)
            </button></Hinted>
            <HintExplainer id="osc-stoch-range" className="ml-1" />
          </div>
          {runMetric && (
            <span className="text-[9px] text-amber-300" data-testid={`osc-stoch-close-only-note${where === "eval" ? "-eval" : ""}`}>
              A metric has no intrabar high/low, so it runs close-only.
            </span>
          )}
        </div>
      )}
    </>
  );

  const formatValue = (e: any) => {
    if (subMode === "stoch") return e.currentValue != null ? e.currentValue.toFixed(1) : "–";
    const raw = e.currentValue != null ? e.currentValue.toFixed(3) : "–";
    const pctStr = e.currentValuePct != null ? `${e.currentValuePct >= 0 ? "+" : ""}${e.currentValuePct.toFixed(2)}%` : "–";
    return ewoDisplay === "raw" ? (pctStr === "–" ? raw : `${raw}  (${pctStr})`) : raw === "–" ? pctStr : `${pctStr}  (${raw})`;
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">Oscillators</h2>
        <div className="flex gap-px">
          <Hinted id="osc-view-optimize"><button
            data-testid="osc-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${viewMode === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setViewMode("optimize")}
          >
            Optimize
          </button></Hinted>
          <Hinted id="osc-view-evaluate"><button
            data-testid="osc-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${viewMode === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setViewMode("evaluate")}
          >
            Evaluate
          </button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {viewMode === "optimize"
            ? "Search Stoch/EWO parameter space by hit rate"
            : "Score one specific oscillator setup"}
        </span>
      </div>

      {viewMode === "evaluate" ? (
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="osc-eval-mode-single"><button
                    data-testid="osc-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setMode("single")}
                  >
                    Single
                  </button></Hinted>
                  <Hinted id="osc-eval-mode-pair"><button
                    data-testid="osc-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setMode("pair")}
                  >
                    Pair
                  </button></Hinted>
                </div>
              </div>
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={kt(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredAllTickers}
                      value={kt(selectedTicker) ? "" : selectedTicker}
                      onChange={setSelectedTicker}
                      label="Ticker"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill
                      activeTicker={selectedTicker}
                      onSelectTicker={setSelectedTicker}
                      fallbackTicker={filteredAllTickers[0]?.ticker ?? null}
                    />
                  </div>
                </div>
              )}
              {mode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                  <Hinted id="osc-pair-chart"><button
                    className="self-end mb-0.5 px-2 py-1 text-[10px] font-mono border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
                    onClick={openPairChart}
                    data-testid="osc-pair-chart"
                  >
                    Chart
                  </button></Hinted>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="osc-eval-side-long"><button
                    data-testid="osc-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button></Hinted>
                  <Hinted id="osc-eval-side-short"><button
                    data-testid="osc-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button></Hinted>
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Family</label>
                <div className="flex gap-px items-center">
                  {["stoch", "ewo"].map((s) => (
                    <Hinted key={s} id={`osc-eval-family-${s}`}><button
                      data-testid={`osc-eval-family-${s}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${subMode === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setSubMode(s)}
                    >
                      {s === "stoch" ? "Stoch" : "EWO"}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="osc-indicator" className="ml-1" />
                </div>
              </div>
              {inputSeriesControls("eval")}
              {subMode === "stoch" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                    <div className="flex items-center gap-1">
                      <Hinted id="osc-eval-stoch-signal"><select
                        data-testid="osc-eval-stoch-signal"
                        className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                        value={stochSignalMode}
                        onChange={(e) => setStochSignalMode(e.target.value)}
                      >
                        <option value="cross_out_of_band" title="Buy when %K crosses up through OS; sell when it crosses down through OB">Cross Out of Band</option>
                        <option value="k_crosses_d_in_zone" title="Buy when %K crosses above %D with both below OS; sell when %K crosses below %D with both above OB">%K Crosses %D in Zone</option>
                      </select></Hinted>
                      <HintExplainer id="osc-stoch-signal" />
                    </div>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">%K</label>
                    <Hinted id="osc-eval-stoch-k"><input data-testid="osc-eval-stoch-k" type="number" min={2} max={100} value={stochK} onChange={(e) => setStochK(parseInt(e.target.value) || 14)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Smooth %K</label>
                    <Hinted id="osc-eval-stoch-smooth-k"><input data-testid="osc-eval-stoch-smooth-k" type="number" min={1} max={20} value={stochSmoothK} onChange={(e) => setStochSmoothK(parseInt(e.target.value) || 3)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Smooth %D</label>
                    <Hinted id="osc-eval-stoch-smooth-d"><input data-testid="osc-eval-stoch-smooth-d" type="number" min={1} max={20} value={stochSmoothD} onChange={(e) => setStochSmoothD(parseInt(e.target.value) || 3)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">OS</label>
                    <Hinted id="osc-eval-stoch-os"><input data-testid="osc-eval-stoch-os" type="number" min={1} max={50} value={stochOS} onChange={(e) => setStochOS(parseInt(e.target.value) || 20)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">OB</label>
                    <Hinted id="osc-eval-stoch-ob"><input data-testid="osc-eval-stoch-ob" type="number" min={50} max={99} value={stochOB} onChange={(e) => setStochOB(parseInt(e.target.value) || 80)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]" /></Hinted>
                  </div>
                </>
              )}
              {subMode === "ewo" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Fast</label>
                    <Hinted id="osc-eval-ewo-fast"><input data-testid="osc-eval-ewo-fast" type="number" min={2} max={200} value={ewoFast} onChange={(e) => setEwoFast(parseInt(e.target.value) || 5)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slow</label>
                    <Hinted id="osc-eval-ewo-slow"><input data-testid="osc-eval-ewo-slow" type="number" min={4} max={400} value={ewoSlow} onChange={(e) => setEwoSlow(parseInt(e.target.value) || 34)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Thresh % (0=zero)</label>
                    <Hinted id="osc-eval-ewo-thresh"><input data-testid="osc-eval-ewo-thresh" type="number" step={0.05} min={0} value={ewoThreshPct} onChange={(e) => setEwoThreshPct(parseFloat(e.target.value) || 0)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[80px]" /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="osc-eval-target"><input
                  data-testid="osc-eval-target"
                  type="number" step={0.5} min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="osc-eval-hold"><input data-testid="osc-eval-hold" type="number" min={0} value={minHold} onChange={(e) => setMinHold(parseInt(e.target.value) || 0)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {go.map((e: any) => (
                    <Hinted key={e.value} id="osc-eval-date-preset"><button
                      data-testid={`osc-eval-date-preset-${e.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === e.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                      onClick={() => { setDatePreset(e.value); setDateRange(bo(e.value)); }}
                    >
                      {e.label}
                    </button></Hinted>
                  ))}
                </div>
                <Hinted id="osc-eval-date-start" span><DateInput
                  data-testid="osc-eval-date-start"
                  value={dateRange.start}
                  onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                /></Hinted>
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <Hinted id="osc-eval-date-end" span><DateInput
                  data-testid="osc-eval-date-end"
                  value={dateRange.end}
                  onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                <Hinted id="osc-eval-run"><button
                  data-testid="osc-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={runEvaluate}
                  disabled={isEvaluating}
                >
                  {isEvaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {evalNote && !evalResult && !isEvaluating && (
              <Hinted id="osc-eval-note"><div className="text-[11px] font-mono text-amber-800 dark:text-amber-400 border border-amber-500/30 bg-amber-500/10 rounded px-3 py-2" data-testid="osc-eval-note">
                {evalNote}
              </div></Hinted>
            )}
            {evalResult && (
              <div className="flex items-center gap-2">
                <Hinted
                  id="plot-on-charts-eval"
                  hint={hourlyRun ? HOURLY_PLOT_HINT : !evalPlotTicker ? "Plot needs a single ticker — pairs have no Charts hand-off." : evalPlotStale ? EVAL_STALE_TITLE : subMode === "ewo" && !(evalResult.signals?.length > 0) ? EWO_NO_RENDERER_TITLE : undefined}
                ><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={hourlyRun || !evalPlotTicker || (subMode === "ewo" && !(evalResult.signals?.length > 0)) || evalPlotStale}
                  onClick={plotEvalOnCharts}
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> {subMode === "ewo" ? "Plot entries on Charts" : "Plot on Charts"}
                </button></Hinted>
              </div>
            )}
            <EvalResultPanel result={evalResult} loading={isEvaluating} setupLabel={evalLabel} tickerLabel={evalTickerLabel} signalNote={mode === "pair" ? null : runSignalNote} />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <EvalHitPanel
                ticker={evalPriceContext.mode === "pair" ? evalPriceContext.pairLegA || "" : selectedTicker || filteredAllTickers[0]?.ticker || ""}
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          <PresetBar kind="osc" {...rankPresetProps(presetCaptureInputs, presetApplyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">Oscillators</h2>
                  {isUniverseFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                      {filteredAllTickers.length}/{allTickers.length}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <p className="text-[10px] text-muted-foreground">Slow Stochastic &amp; Elliott Wave Oscillator parameter optimizer</p>
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                    <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="12" r="10" />
                    </svg>
                    Alert price store
                  </span>
                  {lastFetchTime && (
                    <span className="text-[9px] font-mono text-muted-foreground">
                      Last fetched: {Math.round((Date.now() - lastFetchTime) / 60000)}m ago
                    </span>
                  )}
                  <Hinted id="osc-refresh-cache"><button
                    data-testid="osc-refresh-cache"
                    onClick={async () => {
                      const t = selectedTicker;
                      if (t) {
                        setIsRefreshing(true);
                        try {
                          await ir(t);
                          setLastFetchTime(Date.now());
                        } catch {} finally {
                          setIsRefreshing(false);
                        }
                      }
                    }}
                    disabled={isRefreshing}
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    {isRefreshing ? "…" : "↻"}
                  </button></Hinted>
                </div>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Indicator</label>
                <div className="flex gap-px items-center">
                  {["stoch", "ewo"].map((s) => (
                    <Hinted key={s} id={`osc-indicator-${s}`}><button
                      data-testid={`osc-indicator-${s}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${subMode === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setSubMode(s)}
                      disabled={isRunning}
                    >
                      {s === "stoch" ? "Slow Stoch" : "EWO"}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="osc-indicator" className="ml-1" />
                </div>
              </div>
              {inputSeriesControls("opt")}
              {subMode === "stoch" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Stoch Signal</label>
                  <div className="flex gap-px items-center">
                    {["cross_out_of_band", "k_crosses_d_in_zone"].map((s) => (
                      <Hinted key={s} id={`osc-stoch-signal-${s}`}><button
                        data-testid={`osc-stoch-signal-${s}`}
                        className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${stochSignalMode === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                        onClick={() => setStochSignalMode(s)}
                        disabled={isRunning}
                      >
                        {s === "cross_out_of_band" ? "Exit Band" : "K×D in Zone"}
                      </button></Hinted>
                    ))}
                    <HintExplainer id="osc-stoch-signal" className="ml-1" />
                  </div>
                </div>
              )}
              {subMode === "ewo" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    EWO Display
                  </label>
                  <div className="flex gap-px">
                    {["raw", "pct"].map((s) => (
                      <Hinted key={s} id={`ewo-display-${s}`}><button
                        data-testid={`ewo-display-${s}`}
                        className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${ewoDisplay === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                        onClick={() => setEwoDisplay(s)}
                      >
                        {s === "raw" ? "Raw" : "% of Slow MA"}
                      </button></Hinted>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((m) => (
                    <Hinted key={m} id={`optimizer-mode-${m}`}><button
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setMode(m)}
                      disabled={isRunning}
                      data-testid={`optimizer-mode-${m}`}
                    >
                      {m === "single" ? "Single Ticker" : m === "universe" ? "Universe" : m === "pair" ? "Pair (A/B)" : m === "pairCombo" ? "Pair Combo" : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>
              {mode !== "pair" && frequencyUI}
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {go.map((e: any) => (
                    <Hinted key={e.value} id="osc-date-preset"><button
                      data-testid={`osc-date-preset-${e.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === e.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                      onClick={() => { setDatePreset(e.value); setDateRange(bo(e.value)); }}
                    >
                      {e.label}
                    </button></Hinted>
                  ))}
                </div>
                <Hinted id="osc-date-start" span><DateInput
                  data-testid="osc-date-start"
                  value={dateRange.start}
                  onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                /></Hinted>
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <Hinted id="osc-date-end" span><DateInput
                  data-testid="osc-date-end"
                  value={dateRange.end}
                  onChange={(v) => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                /></Hinted>
              </div>
              {mode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.runNote({ running: isRunning, results, stopped: cancelRef.current })}
                </div>
              )}
              {mode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="osc-pin" />
                </div>
              )}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={kt(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredAllTickers}
                      value={kt(selectedTicker) ? "" : selectedTicker}
                      onChange={setSelectedTicker}
                      disabled={isRunning}
                      label="Ticker"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill
                      activeTicker={selectedTicker}
                      onSelectTicker={setSelectedTicker}
                      fallbackTicker={filteredAllTickers[0]?.ticker ?? null}
                    />
                  </div>
                </div>
              )}
              {mode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} disabled={isRunning} label="A" />
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} disabled={isRunning} label="B" />
                  <Hinted id="osc-pair-ratio-note"><span className="text-[10px] font-mono text-muted-foreground pb-1" data-testid="osc-pair-ratio-note">
                    Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span>
                  </span></Hinted>
                  <Hinted id="osc-pair-chart-alt"><button
                    className="mb-0.5 px-2 py-1 text-[10px] font-mono border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
                    onClick={openPairChart}
                    data-testid="osc-pair-chart-alt"
                  >
                    Chart
                  </button></Hinted>
                </div>
              )}
              {mode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairComboPicker.ui}
                </div>
              )}
              {mode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredAllTickers}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={isRunning}
                    testIdPrefix="osc-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="osc-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="osc-basket-mode">
                      {["stocks", "combined"].map((m) => (
                        <Hinted key={m} id={`osc-basket-mode-${m}`}><button
                          data-testid={`osc-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketRunMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setBasketRunMode(m)}
                          disabled={isRunning}
                        >
                          {m === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Measure</label>
                <div className="flex gap-px items-center">
                  {["threshold", "band"].map((m) => (
                    <Hinted key={m} id={`osc-return-mode-${m}`}><button
                      data-testid={`osc-return-mode-${m}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setReturnMode(m)}
                      disabled={isRunning}
                    >
                      {m === "threshold" ? "Threshold" : "Band"}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="osc-return-mode" className="ml-1" />
                </div>
              </div>
              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
                  <Hinted id="osc-target"><select
                    data-testid="osc-target"
                    className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                    value={targetReturn}
                    onChange={(e) => setTargetReturn(Number(e.target.value))}
                    disabled={isRunning}
                  >
                    {(cr as any[]).map((v: any) => (
                      <option key={v.value} value={v.value}>{v.label}</option>
                    ))}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                    <Hinted id="osc-band"><select
                      data-testid="osc-band"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                      value={`${bandMin}-${bandMax}`}
                      onChange={(e) => {
                        const [s, l] = e.target.value.split("-").map(Number);
                        setBandMin(s); setBandMax(l);
                      }}
                      disabled={isRunning}
                    >
                      {(dr as any[]).map((e: any) => (
                        <option key={e.label} value={`${e.band.minReturn}-${e.band.maxReturn}`}>{e.label}</option>
                      ))}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                    <Hinted id="osc-band-min"><input
                      data-testid="osc-band-min"
                      type="number" step="1" min="0" max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMin * 100)}
                      onChange={(e) => setBandMin(Number(e.target.value) / 100)}
                      disabled={isRunning}
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                    <Hinted id="osc-band-max"><input
                      data-testid="osc-band-max"
                      type="number" step="1" min="0" max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMax * 100)}
                      onChange={(e) => setBandMax(Number(e.target.value) / 100)}
                      disabled={isRunning}
                    /></Hinted>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Min Hold
                </label>
                <Hinted id="min-hold"><input
                  type="number" step="1" min="0" max="126"
                  data-testid="min-hold"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                  value={minHold}
                  onChange={(e) => setMinHold(Math.max(0, Math.min(126, Math.floor(Number(e.target.value) || 0))))}
                  disabled={isRunning}
                /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                {isRunning ? (
                  <Hinted id="osc-cancel"><button
                    data-testid="osc-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => {
                      cancelRef.current = true;
                      workerPoolRef.current?.terminate();
                      workerPoolRef.current = null;
                      setIsRunning(false);
                    }}
                  >
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="oscillators-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={runOptimizer}
                    data-testid="oscillators-run"
                  >
                    Run Optimizer
                  </button></Hinted>
                )}
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && !isRunning && rank.view && (
              <MaPairRankingPanel ranking={rank.view.ranking} note={[rankNote, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                configHeader="Oscillator setup" what="oscillator config" testIdPrefix="osc-rank" />
            )}
            {results.length === 0 && !isRunning && !rank.view && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                {subMode === "stoch"
                  ? "Slow Stochastic optimizer — sweeps K period × smoothK × smoothD × OS × OB; measures forward returns from each signal entry"
                  : "Elliott Wave Oscillator optimizer — sweeps fast/slow lengths × threshold; measures forward returns from each zero-cross or threshold-cross"}
              </div>
            )}
            {isRunning && results.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">
                    Computing {subMode === "stoch" ? "Slow Stochastic" : "EWO"} signals...
                  </div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} tickers × {totalConfigs} configs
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
            {results.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {cfResults.length}{filterText || cf.active.length ? ` of ${results.length}` : ""} tickers — {subMode === "stoch" ? `${closeOnlyRun ? "Stochastic (close-only)" : "Stoch"} (${stochSignalMode === "cross_out_of_band" ? "Exit Band" : "K×D"})` : "EWO"} — {returnMode === "band" ? `band ${ze(bandMin)}–${ze(bandMax)}` : `target ${ze(targetReturn)}`}
                    {minHold > 0 ? ` — min hold ${minHold}d` : ""}
                    {runSignalNote && <span data-testid="osc-signal-note" className="ml-2 normal-case font-normal text-[10px] text-amber-300">{runSignalNote}</span>}
                  </h3>
                  <div className="flex items-center gap-1">
                    <Hinted id="input-results-filter"><input
                      type="text"
                      placeholder="Filter ticker / name…"
                      value={filterText}
                      onChange={(e) => setFilterText(e.target.value)}
                      data-testid="input-results-filter"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[160px] focus:outline-none focus:ring-1 focus:ring-primary"
                    /></Hinted>
                    {filterText && (
                      <Hinted id="button-clear-results-filter"><button
                        onClick={() => setFilterText("")}
                        data-testid="button-clear-results-filter"
                        className="text-[10px] font-mono px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button></Hinted>
                    )}
                    <div className="flex items-center gap-1 mr-1">
                      <Filter className="w-3 h-3 text-muted-foreground" />
                      <Hinted id="eval-firing-filter"><select
                        data-testid="eval-firing-filter"
                        value={firingFilter}
                        onChange={(e) => setFiringFilter(e.target.value as FiringFilter)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        <option value="all">All</option>
                        <option value="today">Fires today</option>
                        <option value="recent">Fired within N bars</option>
                      </select></Hinted>
                      {firingFilter === "recent" && (
                        <Hinted id="eval-firing-bars"><input
                          type="number" min={0} max={252}
                          data-testid="eval-firing-bars"
                          value={firingBars}
                          onChange={(e) => setFiringBars(Math.max(0, Math.min(252, parseInt(e.target.value) || 0)))}
                          className="h-6 w-12 text-[10px] font-mono bg-background border border-border rounded px-1"
                        /></Hinted>
                      )}
                      {screenLabel && (
                        <Hinted id="screen-config-label"><span data-testid="screen-config-label" className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/30">
                          Screen: {screenLabel}
                        </span></Hinted>
                      )}
                      {screenLabel && lastScreen && (
                        <AlertMeButton
                          screenId="oscillators-signal"
                          presetKey={alertPresetKey("osc")}
                          getConfig={() => presetCaptureInputs()}
                          route="/oscillators"
                          defaultName={`Oscillators · ${lastScreen.label}`}
                          getSpec={() => {
                            const { tickerList, combinedBasket } = buildRunList();
                            if (!tickerList.length) return { error: "Nothing in scope to screen." };
                            if (hourlyRun) return { error: "Hourly runs aren't available as nightly alerts — use a daily, weekly or monthly frequency." };
                            if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                            return {
                              spec: {
                                tickerList, combinedBasket, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any), dateRange, pairTickerA, pairTickerB,
                                frequency, stochSignalMode, screen: lastScreen,
                                firingFilter: firingFilter === "all" ? "recent" : firingFilter, firingBars,
                                // Optional, only when not the default (absent = price / classic H/L).
                                ...(runMetric ? { metric: runMetric } : {}),
                                ...(stochCloseOnly ? { closeOnly: true } : {}),
                              },
                              summary: `Every night: check ${tickerList.length} name${tickerList.length === 1 ? "" : "s"} for ${lastScreen.label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                            };
                          }}
                          testIdPrefix="osc-screen-alert"
                        />
                      )}
                    </div>
                    {["score", "value", "signal", "ticker"].map((s) => (
                      <Hinted key={s} id={`osc-sort-${s}`}><button
                        data-testid={`osc-sort-${s}`}
                        className={`text-[9px] font-mono px-2 py-0.5 rounded ${sortBy === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border"}`}
                        onClick={() => setSortBy(s)}
                      >
                        {s === "score" ? "Score" : s === "value" ? valueColLabel : s === "signal" ? "Signal" : "Ticker"}
                      </button></Hinted>
                    ))}
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                      <Hinted id="osc-rank-by"><select
                        data-testid="osc-rank-by"
                        value={rankBy}
                        onChange={(e) => setRankBy(e.target.value)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        {(ur as readonly any[]).map((e: any) => (
                          <option key={e.value} value={e.value}>{e.label}</option>
                        ))}
                      </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="osc-rank-min-signals" />
                    </div>
                    <Hinted id="export-csv"><Button
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 text-[11px]"
                      onClick={exportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>
                {rank.view && (
                  <MaPairRankingPanel ranking={rank.view.ranking} note={rankNote} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                    configHeader="Oscillator setup" what="oscillator config" testIdPrefix="osc-rank" />
                )}
                <ColumnFilterBar cf={cf} shown={cfResults.length} total={filteredSortedResults.length} className="mb-1" />
                <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border" data-testid="osc-col-ticker"><SortHeader label="Ticker" columnKey="ticker" sort={headerSort} hint={getHint("osc-col-ticker")} hintId="osc-col-ticker" filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={filteredSortedResults} />} /></th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="osc-col-value"><SortHeader label={valueColLabel} columnKey="value" sort={headerSort} align="center" hint={getHint("osc-col-value")} hintId="osc-col-value" filter={<ColumnFilterButton cf={cf} columnKey="value" rows={filteredSortedResults} />} /></th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="osc-col-signal"><SortHeader label={optHeader("signalNow")} columnKey="signal" sort={headerSort} align="center" hint={getHint("osc-col-signal")} hintId="osc-col-signal" filter={<ColumnFilterButton cf={cf} columnKey="signal" rows={filteredSortedResults} />} /></th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="osc-col-config"><SortHeader label={optHeader("bestConfig")} columnKey="config" sort={headerSort} align="center" hint={getHint("osc-col-config")} hintId="osc-col-config" filter={<ColumnFilterButton cf={cf} columnKey="config" rows={filteredSortedResults} />} /></th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="osc-col-side"><SortHeader label={optHeader("side")} columnKey="side" sort={headerSort} align="center" hint={getHint("osc-col-side")} hintId="osc-col-side" filter={<ColumnFilterButton cf={cf} columnKey="side" rows={filteredSortedResults} />} /></th>
                        {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => (
                          <th key={h.label} className="text-center px-2 py-1 font-bold" data-testid={`osc-col-hit-${h.label}`}><SortHeader label={optHeader("hit", { h: h.label, band: returnMode === "band" })} columnKey={`hit-${h.label}`} sort={headerSort} align="center" hint={getHint("osc-col-hit")} hintId="osc-col-hit" filter={<ColumnFilterButton cf={cf} columnKey={`hit-${h.label}`} rows={filteredSortedResults} />} /></th>
                        ))}
                        {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => (
                          <th key={`avg-${h.label}`} className="text-center px-2 py-1 font-bold" data-testid={`osc-col-avg-${h.label}`}><SortHeader label={optHeader("avg", { h: h.label })} columnKey={`avg-${h.label}`} sort={headerSort} align="center" hint={getHint("osc-col-avg")} hintId="osc-col-avg" filter={<ColumnFilterButton cf={cf} columnKey={`avg-${h.label}`} rows={filteredSortedResults} />} /></th>
                        ))}
                        {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => (
                          <th key={`pf-${h.label}`} className="text-center px-2 py-1 font-bold" data-testid={`osc-col-pf-${h.label}`}><SortHeader label={optHeader("pf", { h: h.label })} columnKey={`pf-${h.label}`} sort={headerSort} align="center" hint={getHint("osc-col-pf")} hintId="osc-col-pf" filter={<ColumnFilterButton cf={cf} columnKey={`pf-${h.label}`} rows={filteredSortedResults} />} /></th>
                        ))}
                        <th className="text-center px-2 py-1 font-bold" data-testid="osc-col-score"><SortHeader label={optHeader("score")} columnKey="score" sort={headerSort} align="center" hint={getHint("osc-col-score")} hintId="osc-col-score" filter={<ColumnFilterButton cf={cf} columnKey="score" rows={filteredSortedResults} />} /></th>
                        <th className="text-left px-2 py-1 font-bold"><Hinted id="osc-opt-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayResults.length === 0 && filteredSortedResults.length > 0 && (
                        <tr><td colSpan={7 + 3 * (je as readonly any[]).filter((_: any, i: number) => i >= 2).length} className="px-2 py-2 text-muted-foreground" data-testid="oscillators-results-cf-empty">No rows match the column filters.</td></tr>
                      )}
                      {displayResults.map((e) => {
                        const isExpanded = expandedTicker === e.ticker;
                        const bestCfg = e.configs.reduce(
                          (a: any, b: any) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b),
                          e.configs[0]
                        );
                        const bestSummary = bestCfg?.categories.reduce(
                          (a: any, b: any) => (a.composite.score > b.composite.score ? a : b),
                          bestCfg.categories[0]
                        )?.summary;
                        return (
                          <tr
                            key={e.ticker}
                            className={`${isExpanded ? "bg-primary/10" : "hover:bg-ink/5"} cursor-pointer`}
                            onClick={() => setExpandedTicker(isExpanded ? null : e.ticker)}
                          >
                            <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                              {e.ticker}
                              <OpenInChartsButton ticker={chartsSym(e.ticker)} source="Oscillators" testId={`osc-open-charts-${e.ticker}`} className="ml-1.5" />
                            </td>
                            <td className={`text-center px-2 py-1 font-bold ${getValueColor(e.currentValue)} whitespace-nowrap`}>{formatValue(e)}</td>
                            <td className="text-center px-2 py-1">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${getSignalClass(e.currentSignal)}`}>
                                {e.currentSignal}
                              </span>
                            </td>
                            <td className="text-center px-2 py-1 text-muted-foreground">{bestCfg?.configLabel}</td>
                            <td className="text-center px-2 py-1 text-primary font-bold">{e.bestCategory}</td>
                            {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => {
                              const rate = bestSummary
                                ? returnMode === "band"
                                  ? (bestSummary.bandHitRate?.[h.label] ?? bestSummary.hitRate[h.label])
                                  : bestSummary.hitRate[h.label]
                                : 0;
                              return (
                                <td key={h.label} className={`text-center px-2 py-1 ${bestSummary ? Dt(rate) : ""}`}>
                                  {bestSummary ? ze(rate) : "–"}
                                </td>
                              );
                            })}
                            {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => (
                              <td key={`avg-${h.label}`} className={`text-center px-2 py-1 ${bestSummary ? (bestSummary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400") : ""}`}>
                                {bestSummary ? lt(bestSummary.avgReturn[h.label]) : "–"}
                              </td>
                            ))}
                            {(je as readonly any[]).filter((_: any, i: number) => i >= 2).map((h: any) => (
                              <td key={`pf-${h.label}`} className={`text-center px-2 py-1 ${bestSummary ? ho(bestSummary.profitFactor[h.label]) : ""}`}>
                                {bestSummary ? (bestSummary.profitFactor[h.label] >= 99 ? "∞" : bestSummary.profitFactor[h.label].toFixed(2)) : "–"}
                              </td>
                            ))}
                            <td className="text-center px-2 py-1">
                              <span
                                className="inline-block px-1.5 py-0.5 rounded font-bold"
                                style={{ backgroundColor: ko(e.bestScore), color: yo(e.bestScore) }}
                              >
                                {e.bestScore}
                              </span>
                            </td>
                            <td className="px-2 py-1">
                              {(() => {
                                const plottable = canPlotTicker(e.ticker);
                                const spec = parseOscConfig(subMode, bestCfg);
                                const firing = screenFiring.get(e.ticker);
                                const isEwo = spec?.family === "ewo";
                                const canPlotRow = plottable && !!spec && (!isEwo || (!!firing && firing.signals.length > 0));
                                return (
                                  <div className="flex items-center gap-1 whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                                    <Hinted id="plot-on-charts-row" hint={hourlyRun ? HOURLY_PLOT_HINT : !plottable ? "Combined baskets have no chartable series." : isEwo && !canPlotRow ? EWO_NO_RENDERER_TITLE : undefined}><button
                                      type="button"
                                      data-testid={`plot-on-charts-row-${e.ticker}`}
                                      disabled={!canPlotRow || hourlyRun}
                                      onClick={() => plotRowOnCharts(e.ticker, bestCfg)}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                                    <Hinted id="screen-config-row"><button
                                      type="button"
                                      data-testid={`screen-config-row-${e.ticker}`}
                                      disabled={isRunning || !spec}
                                      onClick={() => screenConfig(bestCfg)}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><Filter className="w-3 h-3" /> Screen</button></Hinted>
                                    {firing && (
                                      <span className="text-[9px] font-mono text-muted-foreground" title={firing.lastDate ? `Last fired ${formatResearchBar(firing.lastDate, tv)}` : "Never fired"}>
                                        {firing.barsAgo === null ? "never" : firing.barsAgo === 0 ? "fires today" : `${firing.barsAgo}b ago`}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {expandedTicker &&
                  (() => {
                    const e = rankedResults.find((r) => r.ticker === expandedTicker);
                    if (!e) return null;
                    const sortedCfgs = [...e.configs].sort((a, b) => (b.bestRank ?? b.bestScore) - (a.bestRank ?? a.bestScore));
                    return (
                      <div className="border border-border rounded p-3 bg-card/50 mb-4">
                        <h4 className="text-xs font-bold text-foreground mb-1">
                          {e.ticker} — {e.name} — {valueColLabel} {formatValue(e)}
                        </h4>
                        <p className="text-[9px] text-muted-foreground mb-3">
                          {e.configsTested ?? sortedCfgs.length} configurations tested — showing top results
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {sortedCfgs.slice(0, 6).map((cfg, cfgIdx) => {
                            const bestCat = cfg.categories.reduce(
                              (a: any, b: any) => (a.composite.score > b.composite.score ? a : b),
                              cfg.categories[0]
                            );
                            return (
                              <div key={cfgIdx} className="border border-border/50 rounded p-2">
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold text-foreground">{cfg.configLabel}</span>
                                  <span className="text-[9px] text-muted-foreground">→ {bestCat.label}</span>
                                  <span
                                    className="ml-auto inline-block px-1.5 py-0.5 rounded text-[9px] font-bold"
                                    style={{ backgroundColor: ko(cfg.bestScore), color: yo(cfg.bestScore) }}
                                  >
                                    {cfg.bestScore}
                                  </span>
                                </div>
                                {cfg.categories
                                  .filter((cat: any) => cat.summary.count > 0)
                                  .sort((a: any, b: any) => b.composite.score - a.composite.score)
                                  .map((cat: any) => {
                                    const rowKey = `${e.ticker}::${cfg.configLabel}::${cat.category}`;
                                    const isOpen = expandedKeys.has(rowKey);
                                    const canExpand = !!(cat.profiles && cat.profiles.length >= 10 && e.priceContext);
                                    return (
                                      <div key={cat.category} className="mt-1">
                                        <div className="flex items-center gap-1 mb-0.5">
                                          <span className={`text-[9px] font-bold ${getSignalClass(cat.label).split(" ").filter((c: string) => c.startsWith("text-")).join(" ")}`}>
                                            {cat.label}
                                          </span>
                                          <span className="text-[8px] text-muted-foreground">{cat.summary.count} signals</span>
                                          {canExpand ? (
                                            <Hinted id="osc-hit-conditions" className="ml-auto" span><button
                                              type="button"
                                              data-testid={`osc-hit-conditions-${cfgIdx}-${cat.category}`}
                                              onClick={() => toggleExpandedKey(rowKey)}
                                              className={`px-1.5 py-0.5 rounded text-[8px] font-bold border ${isOpen ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}
                                            >
                                              {isOpen ? "▾" : "▸"} Hit Conditions
                                            </button></Hinted>
                                          ) : null}
                                        </div>
                                        <table className="w-full text-[9px] font-mono">
                                          <thead>
                                            <tr className="text-muted-foreground">
                                              <th className="text-left px-1 py-0.5" data-testid="osc-cfg-col-hz"><Hinted id="osc-cfg-col-hz" span><span>{optHeader("horizon")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-hit"><Hinted id="osc-cfg-col-hit" span><span>{optHeader("hit")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-win"><Hinted id="osc-cfg-col-win" span><span>{optHeader("win")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-avg"><Hinted id="osc-cfg-col-avg" span><span>{optHeader("avg")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-med"><Hinted id="osc-cfg-col-med" span><span>{optHeader("median")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-peak"><Hinted id="osc-cfg-col-peak" span><span>{optHeader("pathHigh")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-trough"><Hinted id="osc-cfg-col-trough" span><span>{optHeader("pathLow")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5" data-testid="osc-cfg-col-pf"><Hinted id="osc-cfg-col-pf" span><span>{optHeader("pf")}</span></Hinted></th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {(je as readonly any[]).map((h: any) => (
                                              <tr key={h.label}>
                                                <td className="px-1 py-0.5 text-foreground font-bold">{h.label}</td>
                                                <td className={`text-center px-1 py-0.5 ${Dt(cat.summary.hitRate[h.label])}`}>{ze(cat.summary.hitRate[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${Dt(cat.summary.winRate[h.label])}`}>{ze(cat.summary.winRate[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{lt(cat.summary.avgReturn[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.medianReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{lt(cat.summary.medianReturn[h.label])}</td>
                                                <td className="text-center px-1 py-0.5 text-green-400">{lt(cat.summary.avgPeak[h.label])}</td>
                                                <td className="text-center px-1 py-0.5 text-red-400">{lt(cat.summary.avgTrough[h.label])}</td>
                                                <td className={`text-center px-1 py-0.5 ${ho(cat.summary.profitFactor[h.label])}`}>
                                                  {cat.summary.profitFactor[h.label] >= 99 ? "∞" : cat.summary.profitFactor[h.label].toFixed(2)}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                        {isOpen && e.priceContext && cat.profiles ? (
                                          <div className="mt-2">
                                            <EvalHitPanel
                                              ticker={e.priceContext.mode === "pair" && e.priceContext.pairLegA || e.ticker}
                                              priceContext={e.priceContext}
                                              signals={cat.profiles}
                                              direction={cat.category}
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

      {/* A/B ratio detail — shared chart stack with the full indicator suite. */}
      {pairChartSeries !== null && (
        <PairSeriesDetailOverlay
          onBack={() => setPairChartSeries(null)}
          heading={`${pairTickerA} / ${pairTickerB}`}
          subtitle="Price ratio (optimizer input series)"
          series={pairChartSeries}
          seriesTitle={`Ratio: ${pairTickerA} / ${pairTickerB} — Price`}
          storageKey="reit-viz:osc-pair-indicators"
          testid="osc-pair-detail"
        />
      )}
    </div>
  );
}
