// Reconstructed from recovered-bundle/ComboOptimizer-DeA6DroV.js on 2026-06-11

import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { yieldMain } from "@/lib/yieldMain";
import React, { useState, useRef, useMemo, useCallback, useEffect } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { getScoreWeights, createDateRangeFromPreset, pct, hitRateColor, pctSigned,
  profitFactorColor, RANK_BY_OPTIONS, DATE_PRESETS, summarizeSignals, pickBestByRankMode } from "@/lib/forwardReturns";
import { computeROC as rocComputeROC } from "@/lib/rocSignalDetect";
import { clipArraysByDateRange as clipArraysByDateRangeFn } from "@/lib/clipArraysByDateRange";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { getTickers, getDates } from "@/lib/dataService";
import { getTickerRaw } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { refreshTickerData } from "@/lib/dataService";
import { isBasketTicker, defaultInputSelection } from "@/lib/optimizerInputSeries";
import { weeklyDownsample as weeklyDownsampleFn, weeklyDownsamplePrices as weeklyDownsamplePricesFn } from "@/lib/weeklyDownsample";
const expandWeeklyToDailyRaw = (weeklyDownsampleFn as any).expandWeeklyToDaily ?? ((arr: any, idx: any, n: any) => arr);
import { getDailyIndexFromWeekly as getDailyIndexFromWeeklyFn } from "@/lib/getDailyIndexFromWeekly";
import { computeForwardProfile } from "@/lib/forwardReturns";
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { Download, LineChart, Filter } from "lucide-react";
import { sendConfigToCharts, registryMaTypeParam, type HandoffIndicator, type HandoffFreq } from "@/lib/chartIndicatorHandoff";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Button } from "@/components/ui/button";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import "@/lib/hints/comboOptimizer";
import { COMBO_COL, COMBO_PLOT_ROW } from "@/lib/hints/comboOptimizer";
import DateInput from "@/components/DateInput";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import {
  e as evaluateSignals,
  E as EvaluatorResultPanel,
  H as HitConditionsPanel,
} from "@/components/EvaluatorPanel";
import { BasketPicker } from "@/components/BasketPicker";
// Sweep kernel + trigger/filter/indicator machinery now live in
// lib/comboSweep.ts, shared with workers/comboSweep.worker.ts.
import {
  buildTriggers,
  buildFilters,
  computeIndicators,
  detectTriggerSignals,
  evalFilterCondition,
  compareSummaries,
  runComboSweep,
  type TriggerDef,
  type FilterDef,
  type IndicatorCache,
  type ComboEntry,
  type ComboSweepPayload,
  type ComboSweepResult,
} from "@/lib/comboSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { evalComboScreenTicker, buildEvalIndicatorCache, loadTickerData, loadComboInput, firingPass, type FiringMode, type ScreenCfg, type ComboScreenSettings } from "@/lib/comboEngine";
import { inputMetricOf, signalNote, primeSignalMetric } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { fixedNoNegZero } from "@/lib/dataService";

// ─── Cast helpers ────────────────────────────────────────────────────────────
const buildBasketOhlc = buildBasketOhlcFn as any;
const getBasketOhlc = getBasketOhlcFn as any;
const weeklyDownsample = weeklyDownsampleFn as any;
const expandWeeklyToDailyFn = expandWeeklyToDailyRaw as any;
const getDailyIndexFromWeekly = getDailyIndexFromWeeklyFn as any;
// pickBestByRankMode imported from @/lib/forwardReturns above
const fetchWorkbookSeriesForTicker = fetchWorkbookSeriesForTickerFn as any;
const clipArraysByDateRange = clipArraysByDateRangeFn as any;


// ─── Research → Charts hand-off (docs/screeners-optimizers-merge-plan.md §8.3)
// + "Screen this config" / firing filter (§8.2) ───────────────────────────────

const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";

function comboHandoffFreq(frequency: string): HandoffFreq | undefined {
  if (frequency.startsWith("weekly")) return "weekly";
  if (frequency.startsWith("monthly")) return "monthly";
  return undefined;
}

/** Trigger + filters → the MA lines / RSI / ROC / MA-slope they reference (combo MAs are SMAs). */
function comboHandoffIndicators(trigger: TriggerDef | undefined, filters: FilterDef[], frequency: string): HandoffIndicator[] {
  const freq = comboHandoffFreq(frequency);
  const out: HandoffIndicator[] = [];
  const seen = new Set<string>();
  const add = (ind: HandoffIndicator) => {
    const k = JSON.stringify(ind);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(freq ? { ...ind, freq } : ind);
  };
  const sma = (p?: number) => { if (p) add({ kind: "ma", maType: "sma", period: p }); };
  const roc = (p?: number) => { if (p) add({ kind: "builtin", key: "roc", params: { period: p } }); };
  const rsi = () => add({ kind: "builtin", key: "rsi", params: { period: 14 } });
  if (trigger) {
    switch (trigger.kind) {
      case "golden_cross": case "death_cross": sma(trigger.fastPeriod); sma(trigger.slowPeriod); break;
      case "price_above": case "price_below": sma(trigger.maPeriod); break;
      case "roc_above_thresh": case "roc_below_thresh": case "roc_zero_up": case "roc_zero_down": roc(trigger.rocPeriod); break;
      case "rsi_cross_up_lo": case "rsi_cross_down_hi": rsi(); break;
    }
  }
  for (const f of filters) {
    switch (f.kind) {
      case "roc_above": case "roc_below": roc(f.period); break;
      case "rsi_below": case "rsi_above": case "rsi_band": rsi(); break;
      case "price_above_ma": case "price_below_ma": sma(f.period); break;
      case "ma_slope_up": case "ma_slope_down":
        // comboSweep's slope filter is an SMA slope — pin the type (registry default is EMA).
        if (f.period) add({ kind: "registry", id: "maslope", params: { period: f.period, ...registryMaTypeParam("SMA"), lookback: Math.min(30, f.slopeLookback ?? 5) } });
        break;
    }
  }
  return out;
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
interface ScreenMeta { label: string; scope: string; total: number; cfg: ScreenCfg; frequency: string; horizon: string }

// ─── Column filters (header funnels) — filter in the units the cells show ───

const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);
/** One combo row of the results table (the collapsed row is the ticker's best combo). */
interface ComboFilterRow { ticker: string; combo: ComboEntry }
function comboFilterColumns(horizon: string): FilterColumn<ComboFilterRow>[] {
  return [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "trigger", type: "text", label: "Trigger", get: (r) => r.combo.triggerLabel },
    { key: "filters", type: "text", label: "Filters", get: (r) => (r.combo.filterLabels.length ? r.combo.filterLabels.join(" & ") : "(trigger alone)") },
    { key: "dir", type: "cat", label: optFilterLabel("side"), get: (r) => (r.combo.direction === "buy" ? "Buy" : "Sell") },
    { key: "n", type: "num", label: optFilterLabel("signals"), get: (r) => r.combo.summary.count },
    { key: "hit", type: "num", label: optFilterLabel("hit", { h: horizon }), get: (r) => pct100(r.combo.summary.hitRate[horizon] ?? 0) },
    { key: "base", type: "num", label: `Trigger-alone hit ${horizon} %`, get: (r) => pct100(r.combo.baselineHitRate) },
    { key: "lift", type: "num", label: "Hit lift (pp)", get: (r) => pct100((r.combo.summary.hitRate[horizon] ?? 0) - r.combo.baselineHitRate) },
    { key: "avg", type: "num", label: optFilterLabel("avg", { h: horizon }), get: (r) => pct100(r.combo.summary.avgReturn[horizon] ?? 0) },
    { key: "pf", type: "num", label: optFilterLabel("pf", { h: horizon }), get: (r) => r.combo.summary.profitFactor[horizon] ?? 0 },
  ];
}
const SCREEN_FILTER_COLUMNS: FilterColumn<ScreenRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "lastDate", type: "date", label: "Last signal", get: (r) => r.lastDate },
  { key: "barsSince", type: "num", label: optFilterLabel("barsSince"), get: (r) => r.barsSince },
  { key: "count", type: "num", label: optFilterLabel("signals"), get: (r) => r.count },
  { key: "hit", type: "num", label: optFilterLabel("hit"), get: (r) => pct100(r.hit) },
  { key: "avg", type: "num", label: optFilterLabel("avg"), get: (r) => (r.avg == null || !Number.isFinite(r.avg) ? null : r.avg) }, // kernel avg is already percent
];

/** The preset the page opens on: its button is lit, and the range read is that preset's. */
const OPEN_PRESET = "10y";

// ─── Types ───────────────────────────────────────────────────────────────────

interface DateRange {
  start: string;
  end: string;
}

interface InputSelection {
  kind: "close" | "workbook";
  metric?: string;
}


interface ComboResult {
  ticker: string;
  name?: string;
  topCombos: ComboEntry[];
  bestHitRate: number;
  triggerCount: number;
  priceContext: PriceContext;
}

interface PriceContext {
  prices: number[];
  highs: number[];
  lows: number[];
  volumes: number[] | null;
  dates: string[];
  globalIndices: number[];
  benchmarkPrices: null;
  mode: "pair" | "single";
  pairLegA?: string;
  pairLegB?: string;
}




// ─── Main Component ──────────────────────────────────────────────────────────

export default function ComboOptimizer() {
  const [tickers, setTickers] = useState<any[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [inputSelection, setInputSelection] = usePersistedState<InputSelection>("combo-input-selection", defaultInputSelection as any);
  const [lastRefreshTime, setLastRefreshTime] = useState<number | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [runMode, setRunMode] = useState<"single" | "universe" | "pair" | "pairCombo" | "basket">("single");
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = useState<"stocks" | "combined">("stocks");
  const { baskets } = useBaskets();
  const [horizon, setHorizon] = useState<"1M" | "2M" | "3M" | "6M">("3M");
  const [rankBy, setRankBy] = useState("composite");
  // Combo filters by its own Min signals control, so no extra Rank by sample rule here.
  const scoreWeights = useMemo(() => ({ ...getScoreWeights(rankBy), minSignals: 0 }), [rankBy]);
  const [direction, setDirection] = useState<"both" | "buy" | "sell">("both");
  const [maxFilters, setMaxFilters] = useState(2);
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [minSignals, setMinSignals] = useState(15);
  const [minLift, setMinLift] = useState(0);
  const [minHold, setMinHold] = useState(1);
  const [topN, setTopN] = useState(10);
  const [datePreset, setDatePreset] = useState(OPEN_PRESET);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // from 2000 to today (createDateRange's own default), so a first run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState<DateRange>(() => createDateRangeFromPreset(OPEN_PRESET) as any);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<ComboResult>("combo:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as ComboResult[]);
  const [filterText, setFilterText] = useState("");
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedHCKeys, setExpandedHCKeys] = usePersistedExpanded<Set<string>>("combo-hc", new Set<string>());
  const toggleHCKey = useCallback((key: string) => {
    setExpandedHCKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const [view, setView] = useState<"optimize" | "evaluate">("optimize");
  const [evalTriggerKey, setEvalTriggerKey] = useState("");
  const [evalFilterKeys, setEvalFilterKeys] = useState<string[]>([]);
  const [evalDirection, setEvalDirection] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("combo:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceCtx, setEvalPriceCtx] = useState<PriceContext | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const cancelRef = useRef(false);
  // Metric switch (P9, the M5 hygiene): bumps this so a run in flight drops its results.
  const runTokenRef = useRef(0);
  const initRef = useRef(false);

  // Pair modes run on daily bars (the grid forces it); a hidden leftover W used to reach Evaluate.
  const { frequency, setFrequency, frequencyUI } = useFrequency("combo", "daily", running,
    runMode === "pair" || runMode === "pairCombo" ? ["daily"] : undefined);

  // Column filters — results grid (judged on each ticker's best combo; expanded
  // combos are filtered too) + the Screen table. Only the filter objects persist.
  const comboColumns = useMemo(() => comboFilterColumns(horizon), [horizon]);
  const cfResults = useColumnFilters(comboColumns, { persistKey: "combo-opt-results" });
  const cfScreen = useColumnFilters(SCREEN_FILTER_COLUMNS, { persistKey: "combo-opt-screen" });
  const resampleMode = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

  // captureInputs: snapshot of persistent/UI state (excludes ephemeral per-run state)
  const captureInputs = useCallback(() => {
    const full: any = {
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      mode: runMode,
      horizon,
      direction,
      maxFilters,
      targetReturn,
      minSignals,
      minLift,
      minHold,
      topN,
      view,
      evalDirection,
      evalTriggerKey,
      evalFilterKeys,
      results: persistedSnapshot(),
      expandedTicker,
      evalResult,
      frequency,
      inputSelection,
      colFilters: { results: cfResults.filters, screen: cfScreen.filters },
      universePin: universePin.serialize(),
    };
    return full;
  }, [selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, runMode, horizon,
      direction, maxFilters, targetReturn, minSignals, minLift, minHold, topN, view, evalDirection,
      evalTriggerKey, evalFilterKeys, results, expandedTicker, evalResult, frequency, inputSelection,
      cfResults.filters, cfScreen.filters, universePin.serialize, basketSourceId]);

  // captureInputsForPreset: strip ephemeral state before saving preset
  const captureInputsForPreset = useCallback(() => {
    const {
      selectedTicker: _t,
      pairTickerA: _a,
      pairTickerB: _b,
      results: _r,
      gridResults: _gr,
      expandedTicker: _e,
      expandedGridTicker: _eg,
      sortBy: _sb,
      runSort: _rs,
      gridLongSort: _gls,
      gridShortSort: _gss,
      evalResult: _er,
      evalTriggerKey: _etk,
      evalFilterKeys: _efk,
      ...rest
    } = captureInputs() as any;
    return rest;
  }, [captureInputs]);

  const applyInputs = useCallback((state: any) => {
    applyInputsFn(state);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function applyInputsFn(state: any) {
    if (!state) return;
    if (state.selectedTicker) { setSelectedTicker(state.selectedTicker); initRef.current = true; }
    if (state.pairTickerA) setPairTickerA(state.pairTickerA);
    if (state.pairTickerB) setPairTickerB(state.pairTickerB);
    if (["single", "universe", "pair", "pairCombo", "basket"].includes(state.mode)) setRunMode(state.mode);
    if (pairComboPickerRef.current?.hydrate && state.pairCombo) pairComboPickerRef.current.hydrate(state.pairCombo);
    if (Array.isArray(state.basketTickers)) setBasketTickers(state.basketTickers.filter((t: any) => typeof t === "string"));
    if (typeof state.basketSourceId === "string") setBasketSourceId(state.basketSourceId);
    if (state.basketMode === "stocks" || state.basketMode === "combined") setBasketMode(state.basketMode);
    if (["1M", "2M", "3M", "6M"].includes(state.horizon)) setHorizon(state.horizon);
    if (["both", "buy", "sell"].includes(state.direction)) setDirection(state.direction);
    if (typeof state.maxFilters === "number") setMaxFilters(state.maxFilters);
    if (typeof state.targetReturn === "number") setTargetReturn(state.targetReturn);
    if (typeof state.minSignals === "number") setMinSignals(state.minSignals);
    if (typeof state.minLift === "number") setMinLift(state.minLift);
    if (typeof state.minHold === "number") setMinHold(state.minHold);
    if (typeof state.topN === "number") setTopN(state.topN);
    if (state.view === "optimize" || state.view === "evaluate") setView(state.view);
    if (state.evalDirection === "long" || state.evalDirection === "short") setEvalDirection(state.evalDirection);
    if (typeof state.evalTriggerKey === "string") setEvalTriggerKey(state.evalTriggerKey);
    if (Array.isArray(state.evalFilterKeys)) setEvalFilterKeys(state.evalFilterKeys);
    if (Array.isArray(state.results)) setResults(state.results);
    if (state.expandedTicker !== undefined) setExpandedTicker(state.expandedTicker);
    if (state.evalResult !== undefined) { setEvalResult(state.evalResult); setEvalRanKey(null); }
    if (state.frequency === "daily" || state.frequency === "weekly" || state.frequency === "monthly" || state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily") {
      setFrequency(state.frequency);
    } else if (state.timeframe === "weekly" && state.frequency === undefined) {
      setFrequency("weekly");
    }
    if (state.inputSelection && typeof state.inputSelection === "object") {
      const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes
      if (sel) setInputSelection(sel as InputSelection); // local type predates the ohlcv shape (the default already uses it)
    }
    if (state.colFilters && typeof state.colFilters === "object") {
      if (state.colFilters.results !== undefined) cfResults.setAll(state.colFilters.results);
      if (state.colFilters.screen !== undefined) cfScreen.setAll(state.colFilters.screen);
    }
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }

  const [wsSave, wsLoad] = useRankWorkspace(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES);
  useWorkspaceTab("combo-optimizer", wsSave, wsLoad);

  // Pair combo picker ref (for hydrate)
  const pairComboPickerRef = useRef<any>(null);

  const { universeTickers, isFiltered } = useUniverse();
  const filteredAllTickers = useMemo(
    () => universeTickers ? tickers.filter(t => universeTickers.has(t.ticker)) : tickers,
    [tickers, universeTickers]
  );

  const classFilter = useOptimizerClassFilter(filteredAllTickers, runMode === "universe", "combo-clf");
  const pairCombo   = usePairComboPicker(filteredAllTickers.map((t: any) => t.ticker), runMode === "pairCombo", "combo-pc");
  pairComboPickerRef.current = pairCombo;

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
  const visibleTickers = pinnedUniverse;

  // Load tickers on mount
  useEffect(() => {
    getTickers().then(list => {
      setTickers(list);
      if (list.length > 0) {
        setSelectedTicker(list[0].ticker);
        setPairTickerA(list[0].ticker);
        setPairTickerB(list[1]?.ticker ?? list[0].ticker);
      }
    });
  }, []);

  // Keep selectedTicker valid when universe changes
  useEffect(() => {
    if (filteredAllTickers.length > 0 && selectedTicker && tickers.some(t => t.ticker === selectedTicker) && !filteredAllTickers.find(t => t.ticker === selectedTicker)) {
      setSelectedTicker(filteredAllTickers[0].ticker);
    }
  }, [filteredAllTickers, selectedTicker, tickers]);

  const allTriggers  = useMemo(() => buildTriggers(), []);
  const allFilters   = useMemo(() => buildFilters(), []);

  // ─── Run Optimizer ──────────────────────────────────────────────────────────
  const handleRun = useCallback(async () => {
    setRunning(true);
    setResults([]);
    cancelRef.current = false;
    const runToken = runTokenRef.current;

    const globalDates = await getDates();
    let tickerList: any[];

    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) { setRunning(false); return; }
      tickerList = [{ ticker: `${pairTickerA}/${pairTickerB}` }];
    } else if (runMode === "single") {
      const meta = filteredAllTickers.find(t => t.ticker === selectedTicker);
      tickerList = meta ? [meta] : selectedTicker ? [{ ticker: selectedTicker, name: selectedTicker }] : [];
    } else if (runMode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) { setRunning(false); return; }
        const basket = buildBasketOhlc(basketTickers, baskets);
        tickerList = [{ ticker: `BASKET:${basket.name}`, name: `BASKET:${basket.name}` }];
      } else {
        tickerList = basketTickers.map(t => filteredAllTickers.find(m => m.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t });
      }
    } else if (runMode === "pairCombo") {
      if (pairCombo.pairs.length === 0) { setRunning(false); return; }
      tickerList = pairCombo.pairs.map((p: any) => ({ ticker: p.label, name: p.label, pairA: p.a, pairB: p.b }));
    } else {
      tickerList = visibleTickers;
    }

    if (tickerList.length === 0) { setRunning(false); return; }

    const combinedBasket = runMode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;

    setProgress({ current: 0, total: tickerList.length });
    // A metric run over many names (P9): one batch load before the sweep.
    const runMetric = inputMetricOf(inputSelection as any);
    if (runMetric && (runMode === "universe" || (runMode === "basket" && basketMode !== "combined"))) {
      await primeSignalMetric(tickerList.map((t: any) => t.ticker), runMetric);
    }

    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/comboSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (ComboResult | null)[] = new Array(tickerList.length).fill(null);
    let completed = 0;
    const flush = () => { if (runToken === runTokenRef.current) setResults(slots.filter((r): r is ComboResult => r != null)); };

    const runItem = async (idx: number) => {
      const tickerEntry = tickerList[idx];

      try {
        // Resolve prices, highs, lows, dates, globalIndices
        let prices: number[], highs: number[], lows: number[], dates: string[];
        let rawPrices: number[] | null = null;
        let volumes: number[] | null = null;
        /** Metric runs (P9): the traded price on the daily / resampled bars. */
        let outcomeRaw: number[] | null = null;
        let outcomePrices: number[] | null = null;
        let globalIndices: number[];
        let resampledResult: any = null;

        const pairA = runMode === "pairCombo" ? tickerEntry.pairA : pairTickerA;
        const pairB = runMode === "pairCombo" ? tickerEntry.pairB : pairTickerB;

        if (runMode === "pair" || runMode === "pairCombo") {
          const pairData = await getYahooPairsRatio(pairA, pairB, globalDates);
          if (!pairData || pairData.indices.length < 252) return;
          const pairDates = pairData.indices.map((i: number) => globalDates[i] || "");
          const pairIndices = pairData.indices.slice();
          const clipped = clipArraysByDateRange(pairDates, dateRange, pairData.prices, pairIndices);
          const clippedPrices = clipped.arrays[0];
          const clippedIndices = clipped.arrays[1];
          if (clippedPrices.length < 252) return;
          prices = clippedPrices;
          highs = prices.slice();
          lows  = prices.slice();
          dates = clipped.dates;
          globalIndices = clippedIndices;
        } else if (combinedBasket && runMode === "basket") {
          const basketData = await getBasketOhlc(combinedBasket, dateRange);
          if (!basketData || basketData.closes.length < 252) return;
          rawPrices = basketData.closes;
          volumes   = basketData.volumes;
          const dateIndexMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);

          if ((frequency as string).endsWith("_on_daily")) {
            prices = rawPrices ?? [];
            highs  = basketData.highs;
            lows   = basketData.lows;
            dates  = basketData.priceDates;
            globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
            if (prices.length < 252) return;
          } else {
            const resampled = weeklyDownsample({ dates: basketData.priceDates, closes: rawPrices, adjCloses: rawPrices, highs: basketData.highs, lows: basketData.lows }, resampleMode);
            resampledResult = resampled;
            if ((resampleMode === "weekly" || resampleMode === "monthly") && volumes) {
              const weeklyVols = new Array(resampled.dailyIndexMap.length);
              let prevIdx = -1;
              for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
                const di = resampled.dailyIndexMap[k];
                let sum = 0;
                for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
                weeklyVols[k] = sum;
                prevIdx = di;
              }
              volumes = weeklyVols;
            }
            prices = resampled.adjCloses;
            highs  = resampled.highs;
            lows   = resampled.lows;
            dates  = resampled.dates;
            globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
            const minLen = resampleMode === "weekly" ? 52 : resampleMode === "monthly" ? 24 : 252;
            if (prices.length < minLen) return;
          }
        } else {
          const ohlcv = await loadComboInput(tickerEntry.ticker, globalDates, inputSelection as any);
          if (!ohlcv || ohlcv.closes.length < 252) return;
          const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
          rawPrices = clipped.arrays[0];
          const clippedHighs = clipped.arrays[1];
          const clippedLows  = clipped.arrays[2];
          volumes   = clipped.arrays[3];
          const clippedDates = clipped.dates;
          // Metric run (P9): legs read the metric; outcomes and the hit-conditions context read price.
          if (ohlcv.price) outcomeRaw = clipped.arrays[4];
          if ((rawPrices ?? []).length < 252) return;

          const dateIndexMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);

          if ((frequency as string).endsWith("_on_daily")) {
            prices = rawPrices ?? [];
            highs  = clippedHighs;
            lows   = clippedLows;
            dates  = clippedDates;
            globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
            if (prices.length < 252) return;
          } else {
            const resampled = weeklyDownsample({ dates: clippedDates, closes: rawPrices, adjCloses: rawPrices, highs: clippedHighs, lows: clippedLows }, resampleMode);
            resampledResult = resampled;
            if ((resampleMode === "weekly" || resampleMode === "monthly") && volumes) {
              const weeklyVols = new Array(resampled.dailyIndexMap.length);
              let prevIdx = -1;
              for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
                const di = resampled.dailyIndexMap[k];
                let sum = 0;
                for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
                weeklyVols[k] = sum;
                prevIdx = di;
              }
              volumes = weeklyVols;
            }
            prices = resampled.adjCloses;
            highs  = resampled.highs;
            lows   = resampled.lows;
            if (outcomeRaw) outcomePrices = weeklyDownsample({ dates: clippedDates, closes: outcomeRaw, adjCloses: outcomeRaw, highs: outcomeRaw, lows: outcomeRaw }, resampleMode).adjCloses;
            dates  = resampled.dates;
            const dateMap2 = new Map<string, number>();
            for (let i = 0; i < globalDates.length; i++) dateMap2.set(globalDates[i], i);
            globalIndices = dates.map((d: string) => dateMap2.get(d) ?? -1);
            const minLen = resampleMode === "weekly" ? 52 : resampleMode === "monthly" ? 24 : 252;
            if (prices.length < minLen) return;
          }
        }

        const payload: ComboSweepPayload = {
          frequency: frequency as string, resampleMode, rawPrices, prices, dates,
          resampledResult, direction, allTriggers, allFilters,
          minSignals, maxFilters, minLift, topN, horizon, targetReturn, minHold, scoreWeights,
          ...(outcomeRaw ? { outcomeRaw, outcomePrices: outcomePrices ?? outcomeRaw } : {}),
        };
        const sweep = await sweepPool.run<ComboSweepResult>(
          { type: "run", payload },
          () => runComboSweep(payload),
        );
        if (!sweep) return;
        const { topCombos, bestHitRate, totalTriggerCount } = sweep;

        // A metric run's context is the traded price (close-only), on the same bars.
        const ctxPrices = outcomeRaw ? (outcomePrices ?? outcomeRaw) : null;
        const priceContext: PriceContext = {
          prices: ctxPrices ?? prices,
          highs: ctxPrices ? ctxPrices.slice() : highs,
          lows: ctxPrices ? ctxPrices.slice() : lows,
          volumes,
          dates,
          globalIndices,
          benchmarkPrices: null,
          mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
          pairLegA: runMode === "pair" || runMode === "pairCombo" ? pairA : undefined,
          pairLegB: runMode === "pair" || runMode === "pairCombo" ? pairB : undefined,
        };

        slots[idx] = {
          ticker: tickerEntry.ticker,
          name: tickerEntry.name,
          topCombos,
          bestHitRate,
          triggerCount: totalTriggerCount,
          priceContext,
        };
      } catch { /* skip ticker on error */ } finally {
        completed++;
        setProgress({ current: completed, total: tickerList.length });
        if (completed % 3 === 0 || completed === tickerList.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickerList.length) }, async () => {
        while (nextIdx < tickerList.length && !cancelRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    if (runToken === runTokenRef.current) persistResults(slots.filter(Boolean) as any);
    setRunning(false);
  }, [visibleTickers, filteredAllTickers, selectedTicker, pairTickerA, pairTickerB, runMode, direction, horizon,
      targetReturn, pairCombo.pairs, minSignals, minLift, minHold, maxFilters, topN, allTriggers,
      allFilters, frequency, scoreWeights, dateRange, basketTickers, basketMode, baskets, inputSelection]);
  // Input Series change: a metric switch clears every result table and stops a run in flight
  // (a handler, not an effect, so preset hydration keeps restored results).
  const onInputSelectionChange = useCallback((next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection as any)) {
      runTokenRef.current++;
      cancelRef.current = true;
      setResults([]);
      setEvalResult(null);
      setEvalPriceCtx(null);
      setScreenRows(null);
    }
    setInputSelection(next);
  }, [inputSelection, setInputSelection, setResults]); // eslint-disable-line react-hooks/exhaustive-deps
  const metricNote = signalNote(inputSelection as any);
  const metricNoteFull = metricNote && (runMode === "pair" || runMode === "pairCombo" || (runMode === "basket" && basketMode === "combined"))
    ? `${metricNote} (pairs and combined baskets run on price)` : metricNote;
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  // ─── Evaluate Mode ──────────────────────────────────────────────────────────
  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceCtx(null);
    try {
      const trigger = allTriggers.find(t => t.label === evalTriggerKey);
      if (!trigger) { setEvaluating(false); return; }

      const globalDates = await getDates();
      let prices: number[], highs: number[], lows: number[], dates: string[];
      let volumes: number[] | null = null;
      /** Metric runs (P9): the traded price on the daily bars (signals read `prices`, the metric). */
      let evalTraded: number[] | null = null;
      let globalIndices: number[];

      if (runMode === "pair") {
        if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) { setEvaluating(false); return; }
        const pairData = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
        if (!pairData || pairData.indices.length < 252) { setEvaluating(false); return; }
        const pairDates = pairData.indices.map((i: number) => globalDates[i] ?? "");
        const pairIndices = pairData.indices.slice();
        const clipped = clipArraysByDateRange(pairDates, dateRange, pairData.prices, pairIndices);
        const clippedPrices = clipped.arrays[0];
        const clippedIndices = clipped.arrays[1];
        if (clippedPrices.length < 252) { setEvaluating(false); return; }
        prices = clippedPrices;
        highs  = prices.slice();
        lows   = prices.slice();
        dates  = clipped.dates;
        globalIndices = clippedIndices;
      } else if (runMode === "basket") {
        if (basketTickers.length === 0) { setEvaluating(false); return; }
        if (basketMode === "combined") {
          const basket = buildBasketOhlc(basketTickers, baskets);
          const basketData = await getBasketOhlc(basket, dateRange);
          if (!basketData || basketData.closes.length < 252) { setEvaluating(false); return; }
          prices = basketData.closes;
          highs  = basketData.highs;
          lows   = basketData.lows;
          volumes = basketData.volumes;
          const dateIndexMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
          globalIndices = basketData.priceDates.map((d: string) => dateIndexMap.get(d) ?? -1);
          dates = basketData.priceDates;
        } else {
          const firstTicker = basketTickers[0];
          const ohlcv = await loadComboInput(firstTicker, globalDates, inputSelection as any);
          if (!ohlcv || ohlcv.closes.length < 252) { setEvaluating(false); return; }
          const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
          if (clipped.arrays[0].length < 252) { setEvaluating(false); return; }
          prices = clipped.arrays[0]; highs = clipped.arrays[1]; lows = clipped.arrays[2]; volumes = clipped.arrays[3];
          if (ohlcv.price) evalTraded = clipped.arrays[4];
          dates  = clipped.dates;
          const dateIndexMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
          globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
        }
      } else {
        const ticker = runMode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
        if (!ticker) { setEvaluating(false); return; }
        const ohlcv = await loadComboInput(ticker, globalDates, inputSelection as any);
        if (!ohlcv || ohlcv.closes.length < 252) { setEvaluating(false); return; }
        const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
        if (clipped.arrays[0].length < 252) { setEvaluating(false); return; }
        prices = clipped.arrays[0]; highs = clipped.arrays[1]; lows = clipped.arrays[2]; volumes = clipped.arrays[3];
        if (ohlcv.price) evalTraded = clipped.arrays[4];
        dates  = clipped.dates;
        const dateIndexMap = new Map<string, number>();
        for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
        globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
      }

      // Resample if weekly
      let workPrices = prices, workHighs = highs, workLows = lows, workVolumes = volumes;
      let workGlobalIndices = globalIndices;
      let workTraded = evalTraded;
      if (frequency === "weekly" || frequency === "monthly") {
        if (evalTraded) workTraded = weeklyDownsample({ dates, closes: evalTraded, adjCloses: evalTraded, highs: evalTraded, lows: evalTraded }, frequency).adjCloses;
        const resampled = weeklyDownsample({ dates, closes: prices, adjCloses: prices, highs, lows }, frequency);
        workPrices = resampled.adjCloses;
        workHighs  = resampled.highs;
        workLows   = resampled.lows;
        workGlobalIndices = resampled.dailyIndexMap.map((di: number) => globalIndices[di] ?? -1);
        dates = resampled.dates;
        if (volumes) {
          const weeklyVols = new Array(resampled.dailyIndexMap.length);
          let prevIdx = -1;
          for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
            const di = resampled.dailyIndexMap[k];
            let sum = 0;
            for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
            weeklyVols[k] = sum;
            prevIdx = di;
          }
          workVolumes = weeklyVols;
        }
      }

      // Real W/D + M/D evaluation (grid parity): indicators computed on
      // weekly/monthly bars, expanded back onto daily bars for daily signals.
      let indCache: IndicatorCache;
      if ((frequency as string).endsWith("_on_daily")) {
        const wodMode = (frequency as string) === "monthly_on_daily" ? "monthly" : undefined;
        const weeklyResult = weeklyDownsamplePricesFn(workPrices, dates, wodMode) as any;
        const n = workPrices.length;
        const weeklyCache = computeIndicators(weeklyResult.prices);
        const expandToDaily = (arr: (number | null)[]): (number | null)[] =>
          (expandWeeklyToDailyFn(arr.map((v: number | null) => (v === null ? NaN : v)), weeklyResult.weekIndex, n) as number[])
            .map((v: number) => (Number.isFinite(v) ? v : null));
        const expandRaw = (arr: number[]): number[] => expandWeeklyToDailyFn(arr, weeklyResult.weekIndex, n);
        const expandedRoc = new Map<number, number[]>();
        Array.from(weeklyCache.rocByPeriod.entries()).forEach(([p, arr]) => expandedRoc.set(p, expandRaw(arr)));
        const expandedSma = new Map<number, (number | null)[]>();
        Array.from(weeklyCache.smaByPeriod.entries()).forEach(([p, arr]) => expandedSma.set(p, expandToDaily(arr)));
        const expandedSlope = new Map<number, (number | null)[]>();
        Array.from(weeklyCache.slopeByPeriod.entries()).forEach(([p, arr]) => expandedSlope.set(p, expandToDaily(arr)));
        indCache = { rsi14: expandToDaily(weeklyCache.rsi14), rocByPeriod: expandedRoc, smaByPeriod: expandedSma, slopeByPeriod: expandedSlope };
      } else {
        indCache = computeIndicators(workPrices);
      }
      const signalIndices = detectTriggerSignals(trigger, workPrices, indCache);
      const activeFilters = allFilters.filter(f => evalFilterKeys.includes(f.label));
      const filteredIndices: number[] = [];
      for (const si of signalIndices) {
        let pass = true;
        for (const filt of activeFilters) {
          if (evalFilterCondition(filt, si, workPrices, indCache) !== true) { pass = false; break; }
        }
        if (pass) filteredIndices.push(si);
      }

      // Metric runs: signals above came from the metric; the trades and the context are on price.
      const evalResult = evaluateSignals(workTraded ?? workPrices, dates, filteredIndices, evalDirection === "long" ? "long" : "short", targetReturn, minHold, undefined, horizon,
        frequency === "weekly" || frequency === "monthly" ? frequency : null); // horizons stay calendar time on weekly / monthly bars
      setEvalResult(evalResult);
      setEvalRanKey(startKey);
      setEvalPriceCtx({
        prices: workTraded ?? workPrices, highs: workTraded ? workTraded.slice() : workHighs, lows: workTraded ? workTraded.slice() : workLows, volumes: workVolumes,
        dates, globalIndices: workGlobalIndices, benchmarkPrices: null,
        mode: runMode === "pair" ? "pair" : "single",
        pairLegA: runMode === "pair" ? pairTickerA : undefined,
        pairLegB: runMode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [allTriggers, allFilters, evalTriggerKey, evalFilterKeys, evalDirection, runMode, selectedTicker,
      pairTickerA, pairTickerB, filteredAllTickers, targetReturn, minHold, horizon, frequency,
      dateRange, basketTickers, basketMode, baskets]);

  // Auto-select first trigger
  useEffect(() => {
    if (!evalTriggerKey && allTriggers.length > 0) {
      setEvalTriggerKey(allTriggers[0].label);
    }
  }, [allTriggers, evalTriggerKey]);

  // Computed display label for evaluate mode
  const evalSetupLabel = useMemo(() => {
    const trigger = allTriggers.find(t => t.label === evalTriggerKey);
    if (!trigger) return "";
    const filterStr = evalFilterKeys.length > 0 ? " ∧ " + evalFilterKeys.join(" ∧ ") : "";
    return `${trigger.label}${filterStr} [${evalDirection}]`;
  }, [evalTriggerKey, evalFilterKeys, evalDirection, allTriggers]);

  // Direction mismatch warning
  const directionMismatch = useMemo(() => {
    const trigger = allTriggers.find(t => t.label === evalTriggerKey);
    if (!trigger) return null;
    const natural = trigger.direction === "buy" ? "long" : "short";
    return natural !== evalDirection ? {
      triggerLabel: trigger.label,
      triggerDir: trigger.direction,
      expected: natural,
      chosen: evalDirection,
    } : null;
  }, [evalTriggerKey, evalDirection, allTriggers]);

  const tickerLabel = useMemo(
    () => runMode === "pair" ? `${pairTickerA || "A"}/${pairTickerB || "B"}` :
          runMode === "single" ? selectedTicker || "—" :
          filteredAllTickers[0]?.ticker || "—",
    [runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers]
  );

  // ─── Research → Charts hand-off + Screen this config (§8.2 / §8.3) ─────────
  // Evaluate is single-ticker and the sweep engine has no config-list entry
  // point, so Screen = one-config Evaluate (trigger + filters) over the current
  // scope (universe / basket stocks / single). Filter + last screen persist
  // (small) across the Charts round-trip.
  const [firingMode, setFiringMode] = usePersistedState<FiringMode>("combo:firing-mode", "all");
  const [firingN, setFiringN] = usePersistedState<number>("combo:firing-n", 5);
  const [screenRows, setScreenRows] = usePersistedState<ScreenRow[] | null>("combo:screenRows", null);
  const [screenMeta, setScreenMeta] = usePersistedState<ScreenMeta | null>("combo:screenMeta", null);
  const [screening, setScreening] = useState(false);
  const [screenProgress, setScreenProgress] = useState({ current: 0, total: 0 });
  const screeningRef = useRef(false);

  const evalTicker = useMemo(() => {
    if (runMode === "pair" || runMode === "pairCombo") return null;
    if (runMode === "basket") return basketMode === "combined" ? null : basketTickers[0] ?? null;
    const t = runMode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
    return t && !isBasketTicker(t) ? t : null;
  }, [runMode, basketMode, basketTickers, selectedTicker, filteredAllTickers]);

  const screenScope = useMemo((): { tickers: string[]; label: string } | null => {
    if (runMode === "universe") return { tickers: visibleTickers.map((t: any) => t.ticker), label: `universe (${visibleTickers.length})` };
    if (runMode === "basket" && basketMode === "stocks") return basketTickers.length ? { tickers: basketTickers, label: `basket (${basketTickers.length})` } : null;
    if (runMode === "single" && selectedTicker && !isBasketTicker(selectedTicker)) return { tickers: [selectedTicker], label: selectedTicker };
    return null;
  }, [runMode, basketMode, basketTickers, selectedTicker, visibleTickers]);

  const comboConfigLabel = (cfg: ScreenCfg) => `${cfg.triggerKey}${cfg.filterKeys.length ? " ∧ " + cfg.filterKeys.join(" ∧ ") : ""} [${cfg.direction}]`;

  const comboScreenSettings = useMemo((): ComboScreenSettings => ({ inputSelection, dateRange, frequency: frequency as string }), [inputSelection, dateRange, frequency]);
  const evalOneTicker = useCallback((t: string, globalDates: string[], cfg: ScreenCfg) => evalComboScreenTicker(t, globalDates, cfg, comboScreenSettings), [comboScreenSettings]);

  const runScreen = useCallback(async (cfg: ScreenCfg, scope: { tickers: string[]; label: string }) => {
    if (screeningRef.current) return;
    screeningRef.current = true;
    setScreening(true);
    setScreenRows(null);
    setScreenMeta({ label: comboConfigLabel(cfg), scope: scope.label, total: scope.tickers.length, cfg, frequency, horizon });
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
                const bt = evaluateSignals(r.prices, r.dates, r.signalIndices, cfg.direction, targetReturn, minHold, undefined, horizon,
                  frequency === "weekly" || frequency === "monthly" ? frequency : null); // horizons stay calendar time on weekly / monthly bars
                const lastIdx = r.signalIndices[r.signalIndices.length - 1];
                const hz = bt.rows.find((x: any) => x.horizon === horizon);
                rows.push({ ticker: t, count: bt.signalCount, lastDate: r.dates[lastIdx] ?? null, barsSince: r.dates.length - 1 - lastIdx, lastBar, hit: hz?.hitRate ?? null, avg: hz?.avgReturn ?? null, signals: bt.signals.slice(-100).map((s: any) => ({ date: s.date })) });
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
  }, [evalOneTicker, targetReturn, minHold, horizon, frequency, setScreenRows, setScreenMeta]);

  const currentEvalCfg = useMemo((): ScreenCfg => ({ triggerKey: evalTriggerKey, filterKeys: evalFilterKeys, direction: evalDirection }), [evalTriggerKey, evalFilterKeys, evalDirection]);

  const handlePlotRow = useCallback((tickerResult: ComboResult, combo: ComboEntry) => {
    const trigger = allTriggers.find(t => t.label === combo.triggerLabel);
    const filters = allFilters.filter(f => combo.filterLabels.includes(f.label));
    const label = `${combo.triggerLabel}${combo.filterLabels.length ? " ∧ " + combo.filterLabels.join(" ∧ ") : ""} [${combo.direction}]`;
    // Row results already carry the entry indices + the run's dates (in-memory
    // only — the persisted snapshot drops priceContext, then it's indicators only).
    const dates = tickerResult.priceContext?.dates;
    const dir = combo.direction === "buy" ? "up" : "down";
    const signals = dates && Array.isArray(combo.signalIndices)
      ? combo.signalIndices.map((i) => dates[i]).filter((d): d is string => typeof d === "string" && d.length > 0).map((date) => ({ date, direction: dir, label }))
      : undefined;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: tickerResult.ticker,
      label,
      source: "research:combo",
      indicators: comboHandoffIndicators(trigger, filters, frequency as string),
      signals: signals && signals.length ? signals : undefined,
    });
  }, [inputSelection, allTriggers, allFilters, frequency]);

  /** Copy the combo's trigger + filters + direction into Evaluate, switch view, screen the scope. */
  const handleScreenRow = useCallback((combo: ComboEntry) => {
    if (!screenScope) return;
    const cfg: ScreenCfg = { triggerKey: combo.triggerLabel, filterKeys: [...combo.filterLabels], direction: combo.direction === "buy" ? "long" : "short" };
    setEvalTriggerKey(cfg.triggerKey);
    setEvalFilterKeys(cfg.filterKeys);
    setEvalDirection(cfg.direction);
    setView("evaluate");
    void runScreen(cfg, screenScope);
  }, [screenScope, runScreen]);

  const evalPlotKey = useMemo(() => JSON.stringify([evalTicker, currentEvalCfg, frequency]), [evalTicker, currentEvalCfg, frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const handlePlotEval = useCallback(() => {
    if (!evalTicker || !evalResult || evalPlotStale) return;
    const label = comboConfigLabel(currentEvalCfg);
    const dir = evalDirection === "long" ? "up" : "down";
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalTicker,
      label,
      source: "research:combo",
      indicators: comboHandoffIndicators(allTriggers.find(t => t.label === evalTriggerKey), allFilters.filter(f => evalFilterKeys.includes(f.label)), frequency as string),
      signals: ((evalResult.signals ?? []) as any[]).filter((s) => s?.date).map((s) => ({ date: s.date, direction: dir, label })),
    });
  }, [inputSelection, evalTicker, evalResult, evalPlotStale, currentEvalCfg, evalDirection, allTriggers, allFilters, evalTriggerKey, evalFilterKeys, frequency]);

  const handlePlotScreenRow = useCallback((row: ScreenRow) => {
    if (!screenMeta) return;
    const { cfg } = screenMeta;
    const dir = cfg.direction === "long" ? "up" : "down";
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: row.ticker,
      label: screenMeta.label,
      source: "research:combo",
      indicators: comboHandoffIndicators(allTriggers.find(t => t.label === cfg.triggerKey), allFilters.filter(f => cfg.filterKeys.includes(f.label)), screenMeta.frequency),
      signals: row.signals.map((s) => ({ date: s.date, direction: dir, label: screenMeta.label })),
    });
  }, [inputSelection, screenMeta, allTriggers, allFilters]);

  const evalBarsSince = useMemo(() => {
    if (!evalResult?.lastSignalDate || !evalPriceCtx?.dates) return null;
    const idx = evalPriceCtx.dates.lastIndexOf(evalResult.lastSignalDate);
    return idx >= 0 ? evalPriceCtx.dates.length - 1 - idx : null;
  }, [evalResult, evalPriceCtx]);

  const baseFiringRows = useMemo(() => (screenRows ?? []).filter((r) => firingPass(r.barsSince, firingMode, firingN)), [screenRows, firingMode, firingN]);
  const firingRows = useMemo(() => cfScreen.apply(baseFiringRows), [cfScreen.apply, baseFiringRows]);

  // Filtered + sorted results
  const displayResults = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const textFiltered = q
      ? results.filter(r => r.ticker.toLowerCase().includes(q) || (r.name && r.name.toLowerCase().includes(q)))
      : results;
    const filtered = textFiltered.filter(r => !cfResults.active.length || (r.topCombos[0] != null && cfResults.apply([{ ticker: r.ticker, combo: r.topCombos[0] }]).length === 1));
    filtered.sort((a, b) => {
      const ca = a.topCombos[0], cb = b.topCombos[0];
      if (!ca && !cb) return 0;
      if (!ca) return 1;
      if (!cb) return -1;
      return compareSummaries(ca.summary, 0, cb.summary, 0, ca.direction, scoreWeights);
    });
    return filtered;
  }, [results, filterText, scoreWeights, cfResults.apply, cfResults.active]);
  // Rows the funnels list / range over: best combo of every ticker passing the text box.
  const comboFilterBaseRows = useMemo<ComboFilterRow[]>(() => {
    const q = filterText.trim().toLowerCase();
    const out: ComboFilterRow[] = [];
    for (const r of results) {
      if (q && !(r.ticker.toLowerCase().includes(q) || (r.name && r.name.toLowerCase().includes(q)))) continue;
      if (r.topCombos[0]) out.push({ ticker: r.ticker, combo: r.topCombos[0] });
    }
    return out;
  }, [results, filterText]);

  // Header click-sort layered on top of the "RANK BY" <select>; initial key ""
  // preserves the dropdown's ordering until a header is clicked.
  const resultSort = useTableSort<ComboResult>("", "desc", "desc", "combooptimizer");
  const sortedDisplayResults = resultSort.apply(displayResults, (r, key) => {
    const c = r.topCombos[0];
    if (!c) return null;
    switch (key) {
      case "ticker": return r.ticker;
      case "trigger": return c.triggerLabel;
      case "filters": return c.filterLabels.join(" & ");
      case "dir": return c.direction;
      case "n": return c.summary.count;
      case "hit": return c.summary.hitRate[horizon] ?? null;
      case "base": return c.baselineHitRate;
      case "lift": return (c.summary.hitRate[horizon] ?? 0) - c.baselineHitRate;
      case "avg": return c.summary.avgReturn[horizon] ?? null;
      case "pf": return c.summary.profitFactor[horizon] ?? null;
      default: return null;
    }
  });

  // CSV export
  const handleExportCSV = () => {
    const rows: Record<string, any>[] = [];
    for (const res of sortedDisplayResults) {
      for (const combo of res.topCombos) {
        if (cfResults.active.length && cfResults.apply([{ ticker: res.ticker, combo }]).length === 0) continue;
        rows.push({
          ticker: res.ticker,
          name: res.name,
          trigger: combo.triggerLabel,
          direction: combo.direction,
          filters: combo.filterLabels.join(" & ") || "(none)",
          n: combo.summary.count,
          hitRate: combo.summary.hitRate[horizon] ?? null,
          baselineHitRate: combo.baselineHitRate,
          lift: (combo.summary.hitRate[horizon] ?? 0) - combo.baselineHitRate,
          baselineN: combo.baselineCount,
          avgReturn: combo.summary.avgReturn[horizon] ?? null,
          profitFactor: combo.summary.profitFactor[horizon] ?? null,
        });
      }
    }
    const cols = Object.keys(rows[0] || {});
    const csv  = [cols.join(","), ...rows.map(r => cols.map(c => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a    = document.createElement("a");
    a.href     = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "combo_optimizer.csv";
    a.click();
  };

  // Lift color
  const liftColor = (lift: number) =>
    lift >= 0.10 ? "text-emerald-400 font-bold" :
    lift >= 0.05 ? "text-emerald-400" :
    lift >= 0.02 ? "text-emerald-700 dark:text-emerald-500/80" :
    lift > 0     ? "text-foreground" :
    lift > -0.02 ? "text-muted-foreground" :
                   "text-red-400";

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Top header bar */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3 flex-wrap">
        <h2 className="text-sm font-bold text-foreground tracking-tight">Combo</h2>

        {/* View toggle */}
        <div className="flex gap-px">
          <Hinted id="combo-view-optimize"><button
            data-testid="combo-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${view === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setView("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="combo-view-evaluate"><button
            data-testid="combo-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${view === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setView("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {view === "optimize" ? "Search trigger+filter patterns by hit rate" : "Score one specific trigger+filter setup"}
        </span>

        {/* Date range */}
        <div className="flex items-center gap-1">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
          <div className="flex items-center gap-0.5">
            {(DATE_PRESETS as unknown as any[]).map((p: any) => (
              <Hinted key={p.value} id={`combo-date-preset-${p.value}`}><button
               
                data-testid={`combo-date-preset-${p.value}`}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                onClick={() => { setDatePreset(p.value); setDateRange(createDateRangeFromPreset(p.value) as any); }}
              >{p.label}</button></Hinted>
            ))}
          </div>
          <DateInput
            data-testid="combo-date-start"
            value={dateRange.start}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          />
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <DateInput
            data-testid="combo-date-end"
            value={dateRange.end}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          />
        </div>
      </div>

      {/* ── OPTIMIZE VIEW ──────────────────────────────────────────────────── */}
      {view === "optimize" ? (
        <>
          <PresetBar kind="combo" {...rankPresetProps(captureInputsForPreset, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />

          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              {/* Title + Yahoo badge + refresh */}
              <div className="flex items-center gap-2">
                <p className="text-[10px] text-muted-foreground">Find Trigger + Filter patterns that maximize hit rate</p>
                <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="12" r="10" />
                  </svg>
                  Alert price store
                </span>
                {lastRefreshTime && (
                  <span className="text-[9px] font-mono text-muted-foreground">
                    {Math.round((Date.now() - lastRefreshTime) / 60000)}m ago
                  </span>
                )}
                <Hinted id="combo-refresh"><button data-testid="combo-refresh"
                  onClick={async () => {
                    if (selectedTicker) {
                      setIsRefreshing(true);
                      try {
                        await refreshTickerData(selectedTicker);
                        setLastRefreshTime(Date.now());
                      } catch {} finally {
                        setIsRefreshing(false);
                      }
                    }
                  }}
                  disabled={isRefreshing}
                 
                  className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                >{isRefreshing ? "…" : "↻"}</button></Hinted>
              </div>

              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {(["single", "universe", "pair", "pairCombo", "basket"] as const).map(m => (
                    <Hinted key={m} id={`combo-mode-${m}`}><button
                     
                      data-testid={`combo-mode-${m}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setRunMode(m)}
                      disabled={running}
                    >{m === "pairCombo" ? "Pair Combo" : m.charAt(0).toUpperCase() + m.slice(1)}</button></Hinted>
                  ))}
                </div>
              </div>

              {/* Frequency (not pair modes) */}
              {runMode !== "pair" && runMode !== "pairCombo" && frequencyUI}

              {/* Pair Combo leg set */}
              {runMode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairCombo.ui}
                </div>
              )}

              {/* Universe class filter */}
              {runMode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {runMode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="combo-pin" />
                </div>
              )}

              {/* Single mode: ticker + basket pill */}
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex items-end gap-2">
                    <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                      <UnifiedTickerPicker
                        tickers={filteredAllTickers}
                        value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
                        onChange={setSelectedTicker}
                        disabled={running}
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
                </div>
              )}

              {/* Pair mode: two tickers */}
              {runMode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="Ticker B" />
                  <div className="flex flex-col gap-0.5 justify-end pb-1">
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span>
                    </span>
                  </div>
                </>
              )}

              {/* Basket mode */}
              {runMode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredAllTickers}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={running}
                    testIdPrefix="combo-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="combo-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="combo-basket-mode">
                      {(["stocks", "combined"] as const).map(m => (
                        <Hinted key={m} id={`combo-basket-mode-${m}`}><button
                         
                          data-testid={`combo-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                          onClick={() => setBasketMode(m)}
                          disabled={running}
                         
                        >{m === "stocks" ? "Stock by Stock" : "Combined"}</button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Input series (single mode only) */}
              {runMode === "single" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                  <InputSeriesPicker value={inputSelection as any} onChange={onInputSelectionChange} family="combo" label="" symbols={metricCoverageSymbols(selectedTicker)} allowMetric />
                </div>
              )}

              {/* Direction */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Direction</label>
                <div className="flex gap-px">
                  {(["both", "buy", "sell"] as const).map(d => (
                    <Hinted key={d} id={`combo-dir-${d}`}><button
                     
                      data-testid={`combo-dir-${d}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${direction === d ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setDirection(d)}
                      disabled={running}
                    >{d === "both" ? "Both" : d === "buy" ? "Buy" : "Sell"}</button></Hinted>
                  ))}
                </div>
              </div>

              {/* Horizon */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Horizon</label>
                <div className="flex gap-px">
                  {(["1M", "2M", "3M", "6M"] as const).map(h => (
                    <Hinted key={h} id={`combo-horizon-${h}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${horizon === h ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setHorizon(h)}
                      disabled={running}
                      data-testid={`combo-horizon-${h}`}
                    >{h}</button></Hinted>
                  ))}
                </div>
              </div>

              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="combo-target"><input
                  type="number" step="0.5" min={0.5} max={50}
                  data-testid="combo-target"
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-16"
                  value={(targetReturn * 100).toFixed(1)}
                  onChange={e => setTargetReturn(Math.max(0.005, Math.min(0.5, Number(e.target.value) / 100 || 0.05)))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Max Filters */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max Filters</label>
                <div className="flex gap-px">
                  {([0, 1, 2] as const).map(n => (
                    <Hinted key={n} id={`combo-max-filters-${n}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${maxFilters === n ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setMaxFilters(n)}
                      disabled={running}
                      data-testid={`combo-max-filters-${n}`}
                     
                    >{n}</button></Hinted>
                  ))}
                </div>
              </div>

              {/* Min N */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min N</label>
                <Hinted id="combo-min-n"><input
                  type="number" step="1" min={1} max={500}
                  data-testid="combo-min-n"
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                  value={minSignals}
                  onChange={e => setMinSignals(Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1))))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Min Lift % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min Lift %</label>
                <Hinted id="combo-min-lift"><input
                  type="number" step="1" min={-100} max={100}
                  data-testid="combo-min-lift"
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                  value={minLift}
                  onChange={e => setMinLift(Number(e.target.value) || 0)}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Min Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min Hold</label>
                <Hinted id="combo-min-hold"><input data-testid="combo-min-hold"
                  type="number" step="1" min={0} max={60}
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                  value={minHold}
                  onChange={e => setMinHold(Math.max(0, Math.min(60, Math.floor(Number(e.target.value) || 0))))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Top N */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Top N</label>
                <Hinted id="combo-top-n"><input data-testid="combo-top-n"
                  type="number" step="1" min={1} max={50}
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                  value={topN}
                  onChange={e => setTopN(Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 10))))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Run / Cancel */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                {running ? (
                  <Hinted id="combo-cancel"><button data-testid="combo-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => { cancelRef.current = true; }}
                  >Cancel ({progress.current}/{progress.total})</button></Hinted>
                ) : (
                  <Hinted id="combo-run"><button
                    data-testid="combo-run"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={handleRun}
                  >Run Optimizer</button></Hinted>
                )}
              </div>
            </div>

            {/* Summary stats */}
            <div className="flex items-center gap-3 text-[10px] font-mono text-muted-foreground mt-2">
              <span>Triggers: <span className="text-foreground">{allTriggers.filter(t => direction === "both" || t.direction === direction).length}</span></span>
              <span>Filters: <span className="text-foreground">{allFilters.length}</span></span>
              <span>Combos/trigger: <span className="text-foreground">
                {maxFilters === 0 ? 1 : maxFilters === 1 ? 1 + allFilters.length : 1 + allFilters.length + allFilters.length * (allFilters.length - 1) / 2}
              </span></span>
            </div>
          </div>

          {/* Results */}
          <div className="flex-1 overflow-auto p-4">
            {results.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm font-mono">
                Press <span className="px-2 mx-1 bg-primary text-primary-foreground rounded font-bold">Run Optimizer</span> to search for high-hit-rate trigger + filter patterns.
              </div>
            )}
            {results.length > 0 && (
              <>
                {metricNoteFull && <div className="mb-1 text-[10px] font-mono text-amber-300" data-testid="combo-signal-note">{metricNoteFull}. Every Combo leg reads closes only, so all of them run on it; P&amp;L, hit rates and Hit lift are on price.</div>}
                {/* Filter + rank + export */}
                <div className="flex items-center gap-2 mb-2">
                  <Hinted id="combo-results-filter"><input data-testid="combo-results-filter"
                    type="text"
                    placeholder="Filter ticker..."
                    value={filterText}
                    onChange={e => setFilterText(e.target.value)}
                    className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px] focus:outline-none focus:ring-1 focus:ring-primary"
                  /></Hinted>
                  {filterText && (
                    <Hinted id="combo-results-filter-clear"><button data-testid="combo-results-filter-clear" onClick={() => setFilterText("")} className="text-[10px] font-mono px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground">Clear</button></Hinted>
                  )}
                  <span className="text-[10px] font-mono text-muted-foreground">{displayResults.length} ticker{displayResults.length !== 1 ? "s" : ""}</span>
                  <ColumnFilterBar cf={cfResults} shown={displayResults.length} total={comboFilterBaseRows.length} />
                  <div className="flex items-center gap-1">
                    <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                    <Hinted id="combo-rank-by"><select
                      data-testid="combo-rank-by"
                      value={rankBy}
                      onChange={e => setRankBy(e.target.value)}
                      className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                    >
                      {(RANK_BY_OPTIONS as unknown as any[]).map((opt: any) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select></Hinted>
                  </div>
                  <Hinted id="combo-export-csv"><Button data-testid="combo-export-csv" variant="outline" size="sm" className="h-6 gap-1 text-[11px] ml-auto" onClick={handleExportCSV}>
                    <Download className="w-3 h-3" /> CSV
                  </Button></Hinted>
                </div>

                {/* Results table */}
                <div className="border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono" data-testid="combo-results-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground shadow-[0_1px_0_0_hsl(var(--border))]">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border"><SortHeader label="Ticker" columnKey="ticker" sort={resultSort} hint={COMBO_COL.ticker} filter={<ColumnFilterButton cf={cfResults} columnKey="ticker" rows={comboFilterBaseRows} />} /></th>
                        <th className="text-left px-2 py-1 font-bold bg-card"><SortHeader label="Trigger" columnKey="trigger" sort={resultSort} hint={COMBO_COL.trigger} filter={<ColumnFilterButton cf={cfResults} columnKey="trigger" rows={comboFilterBaseRows} />} /></th>
                        <th className="text-left px-2 py-1 font-bold bg-card"><SortHeader label="Filters" columnKey="filters" sort={resultSort} hint={COMBO_COL.filters} filter={<ColumnFilterButton cf={cfResults} columnKey="filters" rows={comboFilterBaseRows} />} /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={optHeader("side")} columnKey="dir" sort={resultSort} hint={COMBO_COL.dir} filter={<ColumnFilterButton cf={cfResults} columnKey="dir" rows={comboFilterBaseRows} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={optHeader("signals")} columnKey="n" sort={resultSort} hint={COMBO_COL.n} filter={<ColumnFilterButton cf={cfResults} columnKey="n" rows={comboFilterBaseRows} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={optHeader("hit", { h: horizon })} columnKey="hit" sort={resultSort} hint={COMBO_COL.hit} filter={<ColumnFilterButton cf={cfResults} columnKey="hit" rows={comboFilterBaseRows} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={`Trigger-alone hit ${horizon} %`} columnKey="base" sort={resultSort} filter={<ColumnFilterButton cf={cfResults} columnKey="base" rows={comboFilterBaseRows} />} align="center" hint={COMBO_COL.base} /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label="Hit lift (pp)" columnKey="lift" sort={resultSort} filter={<ColumnFilterButton cf={cfResults} columnKey="lift" rows={comboFilterBaseRows} />} align="center" hint={COMBO_COL.lift} /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={optHeader("avg", { h: horizon })} columnKey="avg" sort={resultSort} hint={COMBO_COL.avg} filter={<ColumnFilterButton cf={cfResults} columnKey="avg" rows={comboFilterBaseRows} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><SortHeader label={optHeader("pf", { h: horizon })} columnKey="pf" sort={resultSort} hint={COMBO_COL.pf} filter={<ColumnFilterButton cf={cfResults} columnKey="pf" rows={comboFilterBaseRows} />} align="center" /></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><Hinted id="combo-col-hc" hint={COMBO_COL.hc} span><span>{optHeader("hc")}</span></Hinted></th>
                        <th className="text-center px-2 py-1 font-bold bg-card"><Hinted id="combo-col-charts" hint={COMBO_COL.charts} span><span>{optHeader("actions")}</span></Hinted></th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedDisplayResults.length === 0 && (
                        <tr><td colSpan={12} className="px-2 py-3 text-center text-muted-foreground">{cfResults.active.length ? "No rows match the column filters." : "No tickers match the filter."}</td></tr>
                      )}
                      {sortedDisplayResults.map(tickerResult => {
                        const expanded = expandedTicker === tickerResult.ticker;
                        // Expanded: every top combo that passes the column filters (original
                        // index kept for keys / test ids); the best combo always passes here.
                        return (expanded ? tickerResult.topCombos : tickerResult.topCombos.slice(0, 1)).flatMap((combo, comboIdx) => {
                          if (comboIdx > 0 && cfResults.active.length && cfResults.apply([{ ticker: tickerResult.ticker, combo }]).length === 0) return [];
                          const hitRate  = combo.summary.hitRate[horizon] ?? 0;
                          const lift     = hitRate - combo.baselineHitRate;
                          const avgRet   = combo.summary.avgReturn[horizon] ?? 0;
                          const pf       = combo.summary.profitFactor[horizon] ?? 0;
                          const isFirst  = comboIdx === 0;
                          const rowBg    = combo.direction === "buy" ? "bg-emerald-600/5 hover:bg-emerald-600/10" : "bg-red-600/5 hover:bg-red-600/10";
                          const hcKey    = `${tickerResult.ticker}::${comboIdx}::${combo.triggerLabel}::${combo.filterLabels.join("|")}`;
                          const hcExpanded = expandedHCKeys.has(hcKey);
                          const canShowHC = !!(expanded && combo.profiles && combo.profiles.length >= 10 && tickerResult.priceContext);

                          const rows = [
                            <tr
                              key={`${tickerResult.ticker}-${comboIdx}`}
                              className={`${rowBg} cursor-pointer ${isFirst ? "border-t border-border" : "border-t border-border/30"}`}
                              onClick={() => setExpandedTicker(expanded ? null : tickerResult.ticker)}
                            >
                              <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border">
                                {isFirst ? (
                                  <span className="flex items-center gap-1 whitespace-nowrap">
                                    <span className="text-muted-foreground dark:text-muted-foreground/85">{expanded ? "▼" : "▶"}</span>
                                    {tickerResult.ticker}
                                    <OpenInChartsButton ticker={/BASKET:/i.test(tickerResult.ticker) ? null : tickerResult.ticker} source="Combo Optimizer" testId={`combo-open-charts-${tickerResult.ticker}`} className="ml-1.5" />
                                  </span>
                                ) : ""}
                              </td>
                              <td className="text-left px-2 py-1 text-foreground">{combo.triggerLabel}</td>
                              <td className="text-left px-2 py-1 text-muted-foreground">
                                {combo.filterLabels.length === 0
                                  ? <span className="italic text-muted-foreground dark:text-muted-foreground/85">(trigger alone)</span>
                                  : combo.filterLabels.join(" & ")}
                              </td>
                              <td className="text-center px-2 py-1">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${combo.direction === "buy" ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30" : "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30"}`}>
                                  {combo.direction === "buy" ? "Buy" : "Sell"}
                                </span>
                              </td>
                              <td className="text-center px-2 py-1 text-muted-foreground tabular-nums">{combo.summary.count}</td>
                              <td className={`text-center px-2 py-1 ${hitRateColor(hitRate)}`}>{pct(hitRate)}</td>
                              <td className="text-center px-2 py-1 text-muted-foreground tabular-nums">{pct(combo.baselineHitRate)}</td>
                              <td className={`text-center px-2 py-1 tabular-nums ${liftColor(lift)}`}>{pctSigned(lift)}</td>
                              <td className={`text-center px-2 py-1 tabular-nums ${avgRet >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(avgRet)}</td>
                              <td className={`text-center px-2 py-1 tabular-nums ${profitFactorColor(pf)}`}>
                                {pf >= 99 ? "∞" : pf.toFixed(2)}
                              </td>
                              <td className="text-center px-2 py-1" onClick={e => e.stopPropagation()}>
                                {canShowHC ? (
                                  <Hinted id="combo-hit-conditions"><button data-testid="combo-hit-conditions"
                                    type="button"
                                    onClick={() => toggleHCKey(hcKey)}
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${hcExpanded ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}
                                   
                                  >{hcExpanded ? "▾" : "▸"}</button></Hinted>
                                ) : null}
                              </td>
                              <td className="text-center px-2 py-1 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                {(() => {
                                  const plottable = !tickerResult.ticker.includes("/") && !tickerResult.ticker.startsWith("BASKET:");
                                  const suffix = comboIdx === 0 ? "" : `-${comboIdx}`;
                                  return (
                                    <span className="inline-flex items-center gap-1">
                                      <Hinted id={`plot-on-charts-row-${tickerResult.ticker}${suffix}`} hint={/BASKET:/i.test(tickerResult.ticker) ? { does: "Combined baskets have no chartable series" } : COMBO_PLOT_ROW}><button data-testid={`plot-on-charts-row-${tickerResult.ticker}${suffix}`} type="button" onClick={() => handlePlotRow(tickerResult, combo)} disabled={/BASKET:/i.test(tickerResult.ticker)} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                                        <LineChart className="w-3 h-3" /> Plot
                                      </button></Hinted>
                                      <Hinted id={`screen-config-row-${tickerResult.ticker}${suffix}`} hint={screenScope ? undefined : { does: "Screen needs a single-ticker scope (Universe, Basket stock-by-stock or Single)" }}><button data-testid={`screen-config-row-${tickerResult.ticker}${suffix}`} type="button" onClick={() => handleScreenRow(combo)} disabled={!screenScope || screening} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                                        <Filter className="w-3 h-3" /> Screen
                                      </button></Hinted>
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>,
                          ];

                          if (hcExpanded && canShowHC && combo.profiles && tickerResult.priceContext) {
                            rows.push(
                              <tr key={`${tickerResult.ticker}-${comboIdx}-hc`} className="border-t border-border/30">
                                <td colSpan={12} className="px-3 py-2 bg-card/30">
                                  <HitConditionsPanel
                                    ticker={tickerResult.priceContext.mode === "pair" && tickerResult.priceContext.pairLegA ? tickerResult.priceContext.pairLegA : tickerResult.ticker}
                                    priceContext={tickerResult.priceContext}
                                    signals={combo.profiles}
                                    direction={combo.direction}
                                    title={`${combo.triggerLabel}${combo.filterLabels.length > 0 ? " + " + combo.filterLabels.join(" & ") : " (trigger alone)"}`}
                                    useBand={false}
                                  />
                                </td>
                              </tr>
                            );
                          }

                          return rows;
                        });
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 italic">
                  Click a row to expand all top {topN} combos for that ticker. Lift = combo hit rate − trigger-alone hit rate.
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        /* ── EVALUATE VIEW ─────────────────────────────────────────────────── */
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode (single + pair only in evaluate) */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="combo-eval-mode-single"><button data-testid="combo-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setRunMode("single")}
                  >Single</button></Hinted>
                  <Hinted id="combo-eval-mode-pair"><button data-testid="combo-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setRunMode("pair")}
                  >Pair</button></Hinted>
                </div>
              </div>

              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredAllTickers}
                      value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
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

              {runMode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                </>
              )}

              {runMode === "single" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                  <InputSeriesPicker value={inputSelection as any} onChange={onInputSelectionChange} family="combo" label="" symbols={metricCoverageSymbols(selectedTicker)} allowMetric />
                </div>
              )}

              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="combo-eval-side-long"><button data-testid="combo-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalDirection === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalDirection("long")}
                  >Long</button></Hinted>
                  <Hinted id="combo-eval-side-short"><button data-testid="combo-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalDirection === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setEvalDirection("short")}
                  >Short</button></Hinted>
                </div>
              </div>

              {/* Trigger select */}
              <div className="flex flex-col gap-0.5 min-w-[180px]">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Trigger</label>
                <Hinted id="combo-eval-trigger"><select data-testid="combo-eval-trigger"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                  value={evalTriggerKey}
                  onChange={e => setEvalTriggerKey(e.target.value)}
                >
                  {allTriggers.map(t => (
                    <option key={t.label} value={t.label}>{t.label} ({t.direction})</option>
                  ))}
                </select></Hinted>
                <HintExplainer id="combo-eval-trigger" />
              </div>

              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="combo-eval-target"><input data-testid="combo-eval-target"
                  type="number" step={0.5} min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={e => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                 
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>

              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="combo-eval-hold"><input data-testid="combo-eval-hold"
                  type="number" step={1} min={0}
                  value={minHold}
                  onChange={e => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>

              {/* Horizon */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Horizon</label>
                <div className="flex gap-px">
                  {(["1M", "2M", "3M", "6M"] as const).map(h => (
                    <Hinted key={h} id={`combo-eval-horizon-${h}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${horizon === h ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setHorizon(h)}
                      data-testid={`combo-eval-horizon-${h}`}
                    >{h}</button></Hinted>
                  ))}
                </div>
              </div>

              {/* Evaluate button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                <Hinted id="combo-eval-run"><button
                  data-testid="combo-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
                  disabled={evaluating}
                >{evaluating ? "Evaluating…" : "Evaluate"}</button></Hinted>
              </div>
            </div>

            {/* Filter chips */}
            <div className="mt-2">
              <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-1">Filters (AND-conjoined; click to toggle)</div>
              <div className="flex flex-wrap gap-1">
                {allFilters.map(f => {
                  const active = evalFilterKeys.includes(f.label);
                  return (
                    <Hinted key={f.label} id={`combo-eval-filter-${f.label}`}><button
                     
                      data-testid={`combo-eval-filter-${f.label}`}
                      onClick={() => setEvalFilterKeys(prev => active ? prev.filter(k => k !== f.label) : [...prev, f.label])}
                      className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${active ? "bg-amber-500/20 border-amber-500/50 text-amber-200" : "bg-background border-border text-muted-foreground hover:text-foreground"}`}
                    >{f.label}</button></Hinted>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Evaluate results */}
          <div className="flex-1 overflow-auto p-4">
            {directionMismatch && (
              <div className="mb-3 px-3 py-2 rounded border border-amber-500/50 bg-amber-500/10 text-amber-200 text-[11px] font-mono">
                <span className="font-bold">Direction mismatch:</span> trigger "{directionMismatch.triggerLabel}" is a{" "}
                <span className="uppercase">{directionMismatch.triggerDir}</span>-side event (typically traded {directionMismatch.expected}){" "}
                but you are scoring it as <span className="uppercase">{directionMismatch.chosen}</span>.{" "}
                Results will reflect that fade. Switch Side to <span className="font-bold uppercase">{directionMismatch.expected}</span> to score in the trigger's natural direction.
              </div>
            )}

            {/* Firing filter + Charts hand-off + scope screen (§8.2 / §8.3) */}
            <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono mb-3" data-testid="combo-eval-actions">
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
              <Hinted id="eval-screen-run" hint={screenScope ? undefined : { does: "Screen needs a single-ticker scope (Universe, Basket stock-by-stock or Single on the Optimize view)" }}><button data-testid="eval-screen-run" type="button" onClick={() => { if (screenScope) void runScreen(currentEvalCfg, screenScope); }} disabled={!screenScope || screening} className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40">
                <Filter className="w-3 h-3" /> {screening ? `Screening ${screenProgress.current}/${screenProgress.total}…` : `Screen ${screenScope?.label ?? "scope"}`}
              </button></Hinted>
            </div>

            <EvaluatorResultPanel result={evalResult} loading={evaluating} setupLabel={evalSetupLabel} tickerLabel={tickerLabel} signalNote={evalPriceCtx?.mode === "pair" ? null : metricNoteFull} />

            {evalResult && evalPriceCtx && evalResult.profiles.length >= 10 ? (
              <HitConditionsPanel
                ticker={evalPriceCtx.mode === "pair" ? evalPriceCtx.pairLegA || "" : selectedTicker || filteredAllTickers[0]?.ticker || ""}
                priceContext={evalPriceCtx}
                signals={evalResult.profiles}
                direction={evalDirection === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalSetupLabel} on ${tickerLabel}`}
                useBand={false}
              />
            ) : null}

            {(screening || (screenRows && screenMeta)) && (
              <div className="border border-border rounded mt-3" data-testid="combo-screen-results">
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
                      screenId="combo-signal"
                      presetKey={alertPresetKey("combo")}
                      getConfig={() => captureInputsForPreset()}
                      route="/combo-optimizer"
                      defaultName={`Combo · ${screenMeta.label}`}
                      getSpec={() => {
                        if (!screenScope || screenScope.label !== screenMeta.scope) return { error: "The scope changed since this screen ran — re-run the screen first." };
                        if (screenMeta.frequency !== frequency) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                        return {
                          spec: {
                            tickers: screenScope.tickers, cfg: screenMeta.cfg, label: screenMeta.label, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                            settings: comboScreenSettings,
                            firingMode: firingMode === "all" ? "recent" : firingMode, firingN,
                          },
                          summary: `Every night: check ${screenScope.tickers.length} name${screenScope.tickers.length === 1 ? "" : "s"} for ${screenMeta.label} firing ${firingMode === "today" ? "on the latest bar" : `within ${firingN} bars`}.`,
                        };
                      }}
                      testIdPrefix="combo-screen-alert"
                    />
                  )}
                </div>
                {!screening && screenRows && (
                  <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                    <ColumnFilterBar cf={cfScreen} shown={firingRows.length} total={baseFiringRows.length} className="px-2 py-1 border-b border-border" />
                    <table className="w-full text-[10px] font-mono" data-testid="combo-screen-table">
                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                        <tr className="bg-card text-muted-foreground">
                          <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5">Ticker<ColumnFilterButton cf={cfScreen} columnKey="ticker" rows={baseFiringRows} /></span></th>
                          <th className="text-left px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5">Last signal<ColumnFilterButton cf={cfScreen} columnKey="lastDate" rows={baseFiringRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="combo-col-barsSince" hint={optHelp("barsSince")} span><span>{optHeader("barsSince")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="barsSince" rows={baseFiringRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="combo-col-signals" hint={optHelp("signals")} span><span>{optHeader("signals")}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="count" rows={baseFiringRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="combo-col-hit" hint={optHelp("hit", { h: screenMeta?.horizon ?? horizon })} span><span>{optHeader("hit", { h: screenMeta?.horizon ?? horizon })}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="hit" rows={baseFiringRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"><span className="inline-flex items-center gap-0.5"><Hinted id="combo-col-avg" hint={optHelp("avg", { h: screenMeta?.horizon ?? horizon })} span><span>{optHeader("avg", { h: screenMeta?.horizon ?? horizon })}</span></Hinted><ColumnFilterButton cf={cfScreen} columnKey="avg" rows={baseFiringRows} /></span></th>
                          <th className="text-right px-2 py-1 font-bold"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {firingRows.length === 0 && (
                          <tr><td colSpan={7} className="px-2 py-2 text-center text-muted-foreground">{baseFiringRows.length > 0 ? "No rows match the column filters." : "No names match the firing filter."}</td></tr>
                        )}
                        {firingRows.map((row) => (
                          <tr key={row.ticker} data-testid={`screen-row-${row.ticker}`} className={`border-t border-border/40 ${row.barsSince === 0 ? "bg-amber-500/10" : "hover:bg-ink/5"}`}>
                            <td className="px-2 py-1 font-bold text-foreground whitespace-nowrap">{row.ticker}<OpenInChartsButton ticker={/BASKET:/i.test(row.ticker) ? null : row.ticker} source="Combo Optimizer" testId={`combo-screen-open-charts-${row.ticker}`} className="ml-1.5" /></td>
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
      )}
    </div>
  );
}
