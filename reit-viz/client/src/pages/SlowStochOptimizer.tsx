// Reconstructed from recovered-bundle/SlowStochOptimizer-BINIVNO0.js on 2026-06-11
import { formatEventTime, formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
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
import type { ForwardReturnProfile, SignalSummary, CompositeScore, HorizonLabel } from "@/lib/forwardReturns";
import { TARGET_RETURN_OPTIONS } from "@/lib/optimizerConstants";
import { filterByDateRange, resampleWeekly, defaultInputSelection, isBasketTicker } from "@/lib/optimizerInputSeries";
import { getTickers, getDates, refreshTickerData } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf, type PriceVariant } from "@/lib/priceVariant";
import type { TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { RankEntry, RankSide, MaPairRankRow } from "@/lib/maPairRanking";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { HOURLY_BARS_PER_DAY, HOURLY_MAX_NAMES, HOURLY_PLOT_HINT, isHourlyFrequency } from "@/lib/hourlyBars";
import { weeklyDownsample, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { P as PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { e as evaluateSignals, E as EvaluatorResultPanel, H as HitConditionsPanel } from "@/components/EvaluatorPanel";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/slowStochOptimizer"; // registers the control-hint catalog
import { Download, LineChart, Filter } from "lucide-react";
import * as React from "react";
import "@/lib/harsi";
import "@/lib/tva";
import { sendConfigToCharts, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// A "Screen" run re-runs the sweep on the current Optimize scope with a grid
// of exactly ONE config and, per ticker, records when that config last fired
// (cheap single-config detection on the same series the kernel used) so the
// results table can be filtered to names firing now. In-memory only.
// Firing helpers: lib/screenFiring.ts; series prep + exact-config firing:
// lib/slowStochEngine.ts (both shared with the nightly alert).
function handoffFreq(f: string): "weekly" | "monthly" | undefined {
  return f.startsWith("weekly") ? "weekly" : f.startsWith("monthly") ? "monthly" : undefined;
}
// Hover text for Plot / Screen lives in lib/hints/slowStochOptimizer.ts.
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);

// ── Types ──
// Sweep kernel + its types now live in lib/slowStochSweep.ts so the worker
// (workers/slowStochOptimizer.worker.ts) and this page share one code path.
import {
  STOCH_GRIDS,
  countCombos,
  runStochOptimizer,
  computeSlowStoch,
  kdCrossSignals,
  kThresholdSignals,
  kdCrossInZoneSignals,
  type SignalKind,
  type GridSize,
  type ReturnMode,
  type StochConfigResult,
  type StochParams,
  type TickerStochResult,
  type OptimizerOptions,
} from "@/lib/slowStochSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { SLOW_STOCH_DEFAULTS, slowStochFreqKey } from "@/lib/slowStochDefaults";
import { buildFiringInfo, firingMatches, type FiringInfo, type FiringFilter } from "@/lib/screenFiring";
import { fetchTickerSeries, fetchPairSeries, fetchMetricSeries, loadSlowStochSeries, loadSlowStochHourly, slowStochFiring, slowStochRunMetric, type SeriesData } from "@/lib/slowStochEngine";
import { inputMetricOf, primeSignalMetric, metricHandoffSeries, closeOnlyBars } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";

interface PriceContext {
  prices: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  dates: string[];
  globalIndices: number[];
  benchmarkPrices: null;
  mode: "single" | "pair";
  pairLegA?: string;
  pairLegB?: string;
}

// ── Signal kind labels / descriptions ──

const SIGNAL_KIND_LABELS: Record<SignalKind, string> = {
  kd_cross: "K-D Cross",
  k_threshold: "K OB/OS Cross",
  kd_cross_in_zone: "K-D Cross in Zone",
};

// Signal-kind descriptions moved to the hint catalog (lib/hints/slowStochOptimizer.ts).

const ALL_SIGNAL_KINDS: SignalKind[] = ["kd_cross", "k_threshold", "kd_cross_in_zone"];
const ALL_GRID_SIZES: GridSize[] = ["quick", "standard", "deep"];
const GRID_SIZE_LABELS: Record<GridSize, string> = { quick: "Quick", standard: "Standard", deep: "Deep" };

// ── Stochastic calculation (kernel in lib/slowStochSweep.ts) ──

// ── Data fetchers: lib/slowStochEngine.ts ──

// ── Main component ──

// Results-table row (one per ticker) and its displayed best side — shared by
// the sort, the column filters and the row renderer.
/** Universe ranking adapter: one entry per config per side (category "sell" = short, else long; best-scoring category per side). */
function stochRankEntries(row: TickerStochResult): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of row?.configs ?? []) {
    const best: Record<RankSide, any> = { long: null, short: null };
    for (const cat of (cfg.categories ?? []) as any[]) {
      if (!cat?.summary || !(cat.summary.count > 0)) continue;
      const side: RankSide = cat.category === "sell" ? "short" : "long";
      if (!best[side] || (cat.composite?.score ?? -Infinity) > (best[side].composite?.score ?? -Infinity)) best[side] = cat;
    }
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = best[side];
      if (!cat) continue;
      out.push({ label: cfg.configLabel, config: { params: cfg.params, kind: cfg.kind }, side, score: cat.composite?.score ?? 0, count: cat.summary.count, avgReturn: cat.summary.avgReturn, hitRate: cat.summary.hitRate });
    }
  }
  return out;
}

type SSBest = { cfg: StochConfigResult; summary: SignalSummary; score: number; comp: CompositeScore };
type SSEnriched = { tr: TickerStochResult; longBest: SSBest | null; shortBest: SSBest | null };
function ssBestOf(e: SSEnriched): (SSBest & { side: "Long" | "Short" }) | null {
  return e.longBest && e.shortBest
    ? (e.longBest.score >= e.shortBest.score ? { side: "Long", ...e.longBest } : { side: "Short", ...e.shortBest })
    : e.longBest ? { side: "Long", ...e.longBest }
    : e.shortBest ? { side: "Short", ...e.shortBest }
    : null;
}

export default function SlowStochOptimizer() {
  const tv = useTimeView();
  const [tickers, setTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mode, setMode] = useState<string>("single");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = useState("stocks");
  const { baskets } = useBaskets();
  const [signalKind, setSignalKind] = useState<SignalKind>(SLOW_STOCH_DEFAULTS.signalKind);
  const [gridSize, setGridSize] = useState<GridSize>(SLOW_STOCH_DEFAULTS.gridSize);
  const [datePreset, setDatePreset] = useState(SLOW_STOCH_DEFAULTS.datePreset);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // from 2000 to today (createDateRange's own default), so a first run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState<any>(() => createDateRangeFromPreset(SLOW_STOCH_DEFAULTS.datePreset));
  const [returnMode, setReturnMode] = useState<ReturnMode>(SLOW_STOCH_DEFAULTS.returnMode);
  const [targetReturn, setTargetReturn] = useState(SLOW_STOCH_DEFAULTS.targetReturn);
  const [bandMin, setBandMin] = useState(SLOW_STOCH_DEFAULTS.bandMin);
  const [bandMax, setBandMax] = useState(SLOW_STOCH_DEFAULTS.bandMax);
  const [minHold, setMinHold] = useState(SLOW_STOCH_DEFAULTS.minHold);
  const [running, setRunning] = useState(false);
  const [inputSelection, setInputSelection] = usePersistedState("slow-stoch-input-selection", defaultInputSelection);
  const { frequency, setFrequency, frequencyUI } = useFrequency("slowstoch", SLOW_STOCH_DEFAULTS.frequency, running,
    // Offer only what runs: pairs and a combined basket load daily bars with no resampling, so
    // they are daily-only; W/D and M/D ran on plain weekly / monthly bars (= W, M), so they are
    // not offered (docs/frequency-coverage-plan.md B10, B11).
    mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketMode === "combined") ? ["daily"]
      // Hourly bars (lib/hourlyBars) for single names on price — a metric has no hourly series.
      : inputMetricOf(inputSelection) ? ["daily", "weekly", "monthly"] : ["daily", "weekly", "monthly", "hourly"]);
  const hourlyRun = isHourlyFrequency(frequency);
  const freqKey = slowStochFreqKey(frequency);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [runningConfig, setRunningConfig] = useState<{ ticker: string; done: number; total: number } | null>(null);
  // "Stochastic (close-only)" on PRICE runs (docs/metric-expansion-partial-plan.md P5, decision 4:
  // opt-in, default off). Metric runs are always close-only (a metric has no intrabar high / low).
  const [stochCloseOnly, setStochCloseOnly] = useState(SLOW_STOCH_DEFAULTS.closeOnly);
  const pickedMetric = inputMetricOf(inputSelection);
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<TickerStochResult>("slowstoch:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as TickerStochResult[]);
  const rank = useUniverseRanking({ storageKey: "slowstoch:pairRanking", results, running, extract: stochRankEntries });
  const [priceContextMap, setPriceContextMap] = useState<Map<string, PriceContext>>(new Map());
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [hitConditionsOpen, setHitConditionsOpen] = useState<Set<string>>(new Set());
  useExpandedSync("slowstoch-hit-conditions", hitConditionsOpen, setHitConditionsOpen);
  const toggleHitConditions = useCallback((key: string) => {
    setHitConditionsOpen(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const [filterText, setFilterText] = useState("");
  const [runSort, setRunSort] = useState<{ col: string; dir: "asc" | "desc" }>({ col: "score", dir: "desc" });
  const resultColumns = useMemo<FilterColumn<SSEnriched>[]>(() => {
    const cols: FilterColumn<SSEnriched>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (e) => e.tr.ticker },
      { key: "currentSignal", type: "cat", label: optFilterLabel("signalNow"), get: (e) => e.tr.currentSignal },
      { key: "slowK", type: "num", label: "%K now", get: (e) => e.tr.currentSlowK },
      { key: "slowD", type: "num", label: "%D now", get: (e) => e.tr.currentSlowD },
      { key: "score", type: "num", label: optFilterLabel("score"), get: (e) => ssBestOf(e)?.score ?? null },
      { key: "bestConfig", type: "text", label: optFilterLabel("bestConfig"), get: (e) => ssBestOf(e)?.cfg.configLabel ?? null },
      { key: "side", type: "cat", label: optFilterLabel("side"), get: (e) => ssBestOf(e)?.side ?? null },
      { key: "sigs", type: "num", label: optFilterLabel("signals"), get: (e) => ssBestOf(e)?.summary.count ?? null },
    ];
    for (const h of FORWARD_HORIZONS) {
      const lbl = h.label as HorizonLabel;
      cols.push({
        key: `hit-${lbl}`, type: "num", label: optFilterLabel("hit", { h: lbl, band: returnMode === "band" }), get: (e) => {
          const b = ssBestOf(e);
          if (!b) return null;
          const hr = returnMode === "band" ? (b.summary.bandHitRate?.[lbl] ?? b.summary.hitRate[lbl]) : b.summary.hitRate[lbl];
          return hr == null ? null : hr * 100;
        },
      });
    }
    for (const h of FORWARD_HORIZONS) {
      const lbl = h.label as HorizonLabel;
      cols.push({ key: `avg-${lbl}`, type: "num", label: optFilterLabel("avg", { h: lbl }), get: (e) => { const b = ssBestOf(e); return b ? (b.summary.avgReturn[lbl] ?? 0) * 100 : null; } });
    }
    return cols;
  }, [returnMode]);
  const cfResults = useColumnFilters(resultColumns, { persistKey: "slowstoch-opt-results" });
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("slow-stoch-optimizer");
  const scoreWeights = useMemo(() => ({ ...(getScoreWeights as any)(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [activeTab, setActiveTab] = useState<"optimize" | "evaluate">("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("slowstoch:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<PriceContext | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalSignalKind, setEvalSignalKind] = useState<SignalKind>("kd_cross_in_zone");
  const [evalKLength, setEvalKLength] = useState(14);
  const [evalSmoothK, setEvalSmoothK] = useState(3);
  const [evalSmoothD, setEvalSmoothD] = useState(3);
  const [evalOBThr, setEvalOBThr] = useState(80);
  const [evalOSThr, setEvalOSThr] = useState(20);
  // Screen-this-config: pending one-config sweep + per-ticker firing info (in-memory).
  const screenRef = useRef<{ kind: SignalKind; params: StochParams; label: string } | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<{ kind: SignalKind; params: StochParams; label: string } | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(5);
  const cancelRef = useRef(false);
  /** The metric this run's signal is computed on (null = price; pairs / combined baskets stay on price). */
  const runMetric = slowStochRunMetric({ mode, inputSelection }, mode === "basket" && basketMode === "combined");
  const closeOnlyRun = stochCloseOnly || !!runMetric;
  const runSignalNote = !pickedMetric ? null : !runMetric ? "Pairs and combined baskets run on price" : `Signal on ${pickedMetric} · returns on price`;
  // Metric switch: runs tag themselves; a switch bumps the token so a run / evaluate in
  // flight on the old series can't land under the new one.
  const runTokenRef = useRef(0);
  /** Input Series change: switching to / from / between metrics clears the results and the
   *  Evaluate result and invalidates any run in flight (a handler, so hydration keeps its rows). */
  const onInputSelection = (next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      runTokenRef.current++;
      cancelRef.current = true;
      setResults([]);
      rank.clear();
      setPriceContextMap(new Map());
      setEvalResult(null);
      setEvalPriceContext(null);
      setScreenFiring(new Map());
    }
    setInputSelection(next);
  };
  const tickerSetRef = useRef(false);
  const { universeTickers } = useUniverse();
  const filteredTickers = useMemo(
    () => (universeTickers ? tickers.filter(t => universeTickers.has(t.ticker)) : tickers),
    [tickers, universeTickers]
  );
  const classFilter = useOptimizerClassFilter(filteredTickers, mode === "universe", "slowstoch-clf");
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(tickers.map((t: any) => t.ticker));
    return [...tickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [tickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && mode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, mode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: mode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const pairComboPicker = usePairComboPicker(filteredTickers.map(t => t.ticker), mode === "pairCombo", "slowstoch-pc");

  useEffect(() => {
    getTickers().then(t => {
      setTickers(t);
      if (t.length > 0 && !tickerSetRef.current) setSelectedTicker(t[0].ticker);
      if (t.length > 0) {
        setPairTickerA(a => a || t[0].ticker);
        setPairTickerB(a => a || (t[1]?.ticker ?? t[0].ticker));
      }
    });
  }, []);

  // Last-updated label. Records carry no fetchedAt, so this was always "now" —
  // after downloading the full ~5 MB record for it.
  useEffect(() => {
    if (mode !== "single" || !selectedTicker) return;
    setFetchedAt(Date.now());
  }, [mode, selectedTicker]);

  const handleRefresh = async () => {
    if (mode !== "single" || !selectedTicker) return;
    setRefreshing(true);
    try {
      const fresh = await refreshTickerData(selectedTicker);
      setFetchedAt((fresh as any).fetchedAt ?? Date.now());
    } finally { setRefreshing(false); }
  };

  const combosCount = useMemo(() => countCombos(STOCH_GRIDS[gridSize], signalKind), [gridSize, signalKind]);

  // ── Workspace state ──
  const serializeState = useCallback(() => ({
    selectedTicker, pairTickerA, pairTickerB, basketTickers, basketSourceId, mode,
    frequency, signalKind, gridSize, returnMode, targetReturn, bandMin, bandMax,
    minHold, results: persistedSnapshot(), expandedTicker, runSort, pairCombo: pairComboPicker.serialize(),
    inputSelection, basketMode, colFilters: cfResults.filters,
    universePin: universePin.serialize(),
    ...(stochCloseOnly ? { stochCloseOnly: true } : {}), // only when on (absent = classic H/L)
  }), [selectedTicker, pairTickerA, pairTickerB, basketTickers, mode, frequency, signalKind, gridSize, returnMode, targetReturn, bandMin, bandMax, minHold, results, expandedTicker, runSort, inputSelection, basketMode, cfResults.filters, universePin.serialize, basketSourceId, stochCloseOnly]);

  const hydrateState = useCallback((saved: any) => {
    if (!saved) return;
    if (saved.selectedTicker) { setSelectedTicker(saved.selectedTicker); tickerSetRef.current = true; }
    if (saved.mode === "single" || saved.mode === "universe" || saved.mode === "pair" || saved.mode === "pairCombo" || saved.mode === "basket") setMode(saved.mode);
    if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);
    if (saved.pairTickerA) setPairTickerA(saved.pairTickerA);
    if (saved.pairTickerB) setPairTickerB(saved.pairTickerB);
    if (Array.isArray(saved.basketTickers)) setBasketTickers(saved.basketTickers.filter((t: any) => typeof t === "string"));
    if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
    if (saved.frequency === "daily" || saved.frequency === "weekly" || saved.frequency === "monthly" || saved.frequency === "weekly_on_daily" || saved.frequency === "monthly_on_daily" || saved.frequency === "hourly") setFrequency(saved.frequency);
    else if ((saved.timeframe === "weekly" && saved.frequency === undefined) || (saved.barInterval === "weekly" && saved.frequency === undefined)) setFrequency("weekly");
    if (ALL_SIGNAL_KINDS.includes(saved.signalKind)) setSignalKind(saved.signalKind);
    if (ALL_GRID_SIZES.includes(saved.gridSize)) setGridSize(saved.gridSize);
    if (saved.returnMode === "threshold" || saved.returnMode === "band") setReturnMode(saved.returnMode);
    if (typeof saved.targetReturn === "number") setTargetReturn(saved.targetReturn);
    if (typeof saved.bandMin === "number") setBandMin(saved.bandMin);
    if (typeof saved.bandMax === "number") setBandMax(saved.bandMax);
    if (typeof saved.minHold === "number") setMinHold(saved.minHold);
    if (Array.isArray(saved.results)) setResults(saved.results);
    if (saved.expandedTicker !== undefined) setExpandedTicker(saved.expandedTicker);
    if (saved.runSort?.col && saved.runSort?.dir) setRunSort(saved.runSort);
    if (saved.inputSelection && typeof saved.inputSelection === "object") {
      const sel = parseInputSelection(saved.inputSelection); // all current + legacy shapes
      if (sel) setInputSelection(sel);
    }
    if (saved.basketMode === "stocks" || saved.basketMode === "combined") setBasketMode(saved.basketMode);
    if (saved.colFilters !== undefined) cfResults.setAll(saved.colFilters);
    if ("universePin" in saved) universePin.hydrate(saved.universePin);
    setStochCloseOnly(saved.stochCloseOnly === true);
  }, [pairComboPicker, setResults, setFrequency, setInputSelection, cfResults.setAll, universePin.hydrate]);

  const [wsSave, wsLoad] = useRankWorkspace(serializeState, hydrateState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("slow-stoch-optimizer", wsSave, wsLoad);

  const captureInputs = useCallback(() => {
    const { selectedTicker: _st, results: _r, expandedTicker: _et, runSort: _rs, ...rest } = serializeState();
    return rest;
  }, [serializeState]);

  const applyInputs = useCallback((saved: any) => hydrateState(saved), [hydrateState]);

  // ── Run optimizer ──
  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { tickerList: Array<{ ticker: string; name?: string; pairA?: string; pairB?: string }>; basketObj: any } => {
    let tickerList: Array<{ ticker: string; name?: string; pairA?: string; pairB?: string }>;
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickerList: [], basketObj: null };
      const label = `${pairTickerA}/${pairTickerB}`;
      tickerList = [{ ticker: label, name: label }];
    } else if (mode === "single") {
      const t = selectedTicker;
      if (!t) return { tickerList: [], basketObj: null };
      const meta = filteredTickers.find(m => m.ticker === t);
      tickerList = meta ? [meta] : [{ ticker: t, name: t }];
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { tickerList: [], basketObj: null };
        const bkt = buildBasketOhlc(basketTickers, baskets);
        tickerList = [{ ticker: `BASKET:${bkt.name}`, name: `BASKET:${bkt.name}` }];
      } else {
        tickerList = basketTickers.map(t => filteredTickers.find(m => m.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t });
      }
    } else if (mode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) return { tickerList: [], basketObj: null };
      tickerList = pairComboPicker.pairs.map((p: any) => ({ ticker: p.label, name: p.label, pairA: p.a, pairB: p.b }));
    } else {
      tickerList = pinnedUniverse;
    }
    const basketObj = mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;
    return { tickerList, basketObj };
  };

  const handleRun = useCallback(async () => {
    // Screen-this-config: a pending one-config spec constrains the grid (and
    // signal kind) for THIS run only; a normal run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    setRunning(true);
    setResults([]);
    if (!screen) rank.clear();
    setPriceContextMap(new Map());
    setHitConditionsOpen(new Set());
    setRunningConfig(null);
    cancelRef.current = false;
    const runToken = ++runTokenRef.current;
    /** Superseded by an Input Series switch — drop whatever this run produces. */
    const stale = () => runToken !== runTokenRef.current;

    const { tickerList, basketObj } = buildRunList();
    if (tickerList.length === 0) { setRunning(false); return; }
    if (hourlyRun && tickerList.length > HOURLY_MAX_NAMES) {
      setRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickerList.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    setProgress({ current: 0, total: tickerList.length });
    // Universe / basket runs on a metric: load it for every name in ONE batch request.
    if (runMetric && tickerList.length > 1) await primeSignalMetric(tickerList.map((t) => t.ticker), runMetric);
    if (stale()) { setRunning(false); return; }
    const screenGrid = screen
      ? { kLength: [screen.params.kLength], smoothK: [screen.params.smoothK], smoothD: [screen.params.smoothD], obThresholds: [screen.params.obThreshold], osThresholds: [screen.params.osThreshold] }
      : null;
    const opts: OptimizerOptions = { kind: screen?.kind ?? signalKind, grid: screenGrid ?? STOCH_GRIDS[gridSize], targetReturn, returnMode, bandMin, bandMax, minHold, ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}) };
    const out: TickerStochResult[] = [];
    const ctxMap = new Map<string, PriceContext>();
    let done = 0;
    const globalDates = await getDates();

    // Grid sweeps run in Web Workers (HARSI/Oscillators pattern); the inline
    // fallback is the same lib kernel with cooperative yields.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/slowStochOptimizer.worker.ts", import.meta.url), { type: "module" }));

    const runItem = async (item: typeof tickerList[number]) => {
      if (cancelRef.current) return;
      try {
        const series: SeriesData | null = await loadSlowStochSeries(item, {
          mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB, variant: priceVariantOf(inputSelection),
          ...(runMetric ? { inputSelection } : {}), ...(stochCloseOnly ? { closeOnly: true } : {}),
        }, { globalDates, basketObj });
        if (!series || cancelRef.current || stale()) return;

        // Price features (hit conditions) read the traded price: on a metric run, price for all three.
        const px = series.priceCloses;
        const ctx: PriceContext = {
          prices: px ?? series.closes, highs: px ?? series.highs, lows: px ?? series.lows, volumes: series.volumes,
          dates: series.priceDates, globalIndices: series.globalIndices, benchmarkPrices: null,
          mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
          pairLegA: mode === "pairCombo" ? item.pairA : mode === "pair" ? pairTickerA : undefined,
          pairLegB: mode === "pairCombo" ? item.pairB : mode === "pair" ? pairTickerB : undefined,
        };

        setRunningConfig({ ticker: item.ticker, done: 0, total: combosCount });
        const s = series;
        // Metric runs: forward profiles on the traded price (opts.priceCloses), signal on the metric.
        const itemOpts: OptimizerOptions = s.priceCloses ? { ...opts, priceCloses: s.priceCloses } : opts;
        const res = await sweepPool.run<TickerStochResult>(
          { type: "run", ticker: item.ticker, name: item.name ?? item.ticker, closes: s.closes, highs: s.highs, lows: s.lows, opts: itemOpts },
          () => runStochOptimizer(item.ticker, item.name ?? item.ticker, s.closes, s.highs, s.lows, itemOpts, (d, t) => {
            setRunningConfig({ ticker: item.ticker, done: d, total: t });
          }),
          (m) => setRunningConfig({ ticker: item.ticker, done: m.done, total: m.total }),
        );
        if (stale()) return;
        if (res) { out.push(res); ctxMap.set(res.ticker, ctx); }
        if (res && screen) {
          // Single-config detection on the same series the kernel used → last-fired bar + dated entries.
          firingMap.set(res.ticker, slowStochFiring(s, screen));
        }
      } catch {} finally {
        done++;
        setProgress({ current: done, total: tickerList.length });
        if ((done % 3 === 0 || done === tickerList.length) && !stale()) {
          setResults([...out]);
          setPriceContextMap(new Map(ctxMap));
          if (screen) setScreenFiring(new Map(firingMap));
        }
      }
    };

    // Bounded concurrency matched to the worker-pool width — each lane fetches
    // its ticker's series on the main thread, then hands the sweep to a worker.
    const CONCURRENCY = sweepPool.size;
    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, tickerList.length) }, async () => {
        while (nextIdx < tickerList.length && !cancelRef.current) {
          await runItem(tickerList[nextIdx++]);
        }
      })
    );
    // Only after the dispatch loop fully drains — terminating with a task in
    // flight leaves its pool.run promise unsettled forever.
    sweepPool.terminate();
    if (stale()) { setRunningConfig(null); setRunning(false); return; }
    setResults([...out]);
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) { persistResults(out); rank.finish(out); }
    setPriceContextMap(new Map(ctxMap));
    if (screen) setScreenFiring(new Map(firingMap));
    setRunningConfig(null);
    setRunning(false);
  }, [rank.clear, rank.finish, inputSelection, mode, frequency, selectedTicker, pairTickerA, pairTickerB, filteredTickers, signalKind, gridSize, returnMode, targetReturn, bandMin, bandMax, minHold, dateRange, basketTickers, basketMode, baskets, pairComboPicker.pairs, pinnedUniverse, combosCount, runMetric, stochCloseOnly]);
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  // ── Research → Charts / Screen hand-offs ──
  const stochIndicator = useCallback((p: { kLength: number; smoothK: number; smoothD: number }): HandoffIndicator => ({
    kind: "registry", id: "slowstoch",
    params: { kPeriod: p.kLength, dPeriod: p.smoothD, slowing: p.smoothK },
    freq: handoffFreq(frequency as string),
  }), [frequency]);

  /** Plot a result row's best config (+ dated entries when a Screen run computed them). */
  const plotRowOnCharts = useCallback((tr: TickerStochResult, cfg: StochConfigResult) => {
    if (!canPlotTicker(tr.ticker)) return;
    // Metric run: the stochastic was computed on the metric — plot that series (single names only).
    const series = runMetric && !tr.ticker.includes("/") ? metricHandoffSeries(inputSelection) : undefined;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: tr.ticker,
      ...(series ? { series } : {}),
      label: `${closeOnlyRun ? "Stochastic (close-only)" : "Slow Stoch"} ${cfg.configLabel} · ${SIGNAL_KIND_LABELS[cfg.kind]}`,
      source: "research:slowstoch",
      indicators: [stochIndicator(cfg.params)],
      signals: screenFiring.get(tr.ticker)?.signals,
    });
  }, [inputSelection, stochIndicator, screenFiring, runMetric, closeOnlyRun]);

  /** Copy a row's best config into the Evaluate inputs and re-run the sweep on the current scope with that ONE config. */
  const screenConfig = useCallback((cfg: StochConfigResult) => {
    if (running) return;
    const p = cfg.params;
    setEvalSignalKind(cfg.kind);
    setEvalKLength(p.kLength); setEvalSmoothK(p.smoothK); setEvalSmoothD(p.smoothD);
    setEvalOBThr(p.obThreshold); setEvalOSThr(p.osThreshold);
    setFiringFilter("recent");
    screenRef.current = { kind: cfg.kind, params: { ...p }, label: `${cfg.configLabel} · ${SIGNAL_KIND_LABELS[cfg.kind]}` };
    void handleRun();
  }, [running, handleRun]);

  /** Universe ranking → Screen: look up the real config in the top name's row by label. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs.find((c) => c.configLabel === r.label);
    if (cfg) screenConfig(cfg);
  };

  const evalPlotTicker = useMemo(() => {
    const t = mode === "pair" ? "" : mode === "single" ? selectedTicker : mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : filteredTickers[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [mode, selectedTicker, basketMode, basketTickers, filteredTickers]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, frequency, runMetric, closeOnlyRun]),
    [evalPlotTicker, evalSide, evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, frequency, runMetric, closeOnlyRun]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    const series = runMetric ? metricHandoffSeries(inputSelection) : undefined;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalPlotTicker,
      ...(series ? { series } : {}),
      label: `${closeOnlyRun ? "Stochastic (close-only)" : "Slow Stoch"} ${SIGNAL_KIND_LABELS[evalSignalKind]} (${evalKLength},${evalSmoothK},${evalSmoothD}) OB${evalOBThr}/OS${evalOSThr}`,
      source: "research:slowstoch",
      indicators: [stochIndicator({ kLength: evalKLength, smoothK: evalSmoothK, smoothD: evalSmoothD })],
      signals,
    });
  }, [inputSelection, evalResult, evalPlotTicker, evalPlotStale, evalSide, evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, stochIndicator, runMetric, closeOnlyRun]);

  const handleCancel = () => { cancelRef.current = true; setRunning(false); setRunningConfig(null); };

  // ── Evaluate ──
  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    const evalToken = runTokenRef.current;
    setEvalPriceContext(null);
    try {
      const globalDates = await getDates();
      if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) { setEvaluating(false); return; }
      const evalTickerStr = mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : mode === "basket" ? (basketTickers[0] ?? "") : filteredTickers[0]?.ticker ?? "";
      if (!evalTickerStr && mode !== "basket") { setEvaluating(false); return; }

      let series: SeriesData | null = null;
      if (hourlyRun) {
        const sym = mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : mode === "pair" ? "" : evalTickerStr;
        series = sym ? await loadSlowStochHourly(sym, dateRange, globalDates) : null;
      } else if (runMetric) {
        // Close-only stochastic on the metric, outcomes on price (series.priceCloses).
        const sym = mode === "basket" ? basketTickers[0] : evalTickerStr;
        series = sym ? await fetchMetricSeries(sym, runMetric, freqKey, globalDates, dateRange) : null;
      } else if (mode === "pair") {
        series = await fetchPairSeries(pairTickerA, pairTickerB, globalDates, dateRange);
      } else if (mode === "basket") {
        if (basketTickers.length === 0) { setEvaluating(false); return; }
        if (basketMode === "combined") {
          const bkt = buildBasketOhlc(basketTickers, baskets);
          const ohlc = await getBasketOhlc(bkt, dateRange);
          if (!ohlc || ohlc.closes.length < 252) { setEvaluating(false); return; }
          const dmap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
          series = {
            closes: ohlc.closes, highs: ohlc.highs, lows: ohlc.lows, volumes: ohlc.volumes,
            priceDates: ohlc.priceDates,
            globalIndices: ohlc.priceDates.map((d: string) => dmap.get(d) ?? -1),
          };
        } else {
          series = await fetchTickerSeries(basketTickers[0], freqKey, globalDates, dateRange, priceVariantOf(inputSelection));
        }
      } else {
        series = await fetchTickerSeries(evalTickerStr, freqKey, globalDates, dateRange, priceVariantOf(inputSelection));
      }
      if (!series) { setEvaluating(false); return; }
      if (stochCloseOnly && !series.priceCloses) series = closeOnlyBars(series); // Stochastic (close-only) on price

      const { closes, highs, lows, volumes, priceDates, globalIndices } = series;
      const { slowK, slowD } = computeSlowStoch(closes, highs, lows, evalKLength, evalSmoothK, evalSmoothD);
      const warmup = evalKLength + evalSmoothK + evalSmoothD + 20;
      const direction = evalSide === "long" ? "buy" : "sell";
      const signalIndices: number[] = [];
      if (evalSignalKind === "kd_cross") {
        const sigs = kdCrossSignals(slowK, slowD, warmup);
        for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
      } else if (evalSignalKind === "k_threshold") {
        const sigs = kThresholdSignals(slowK, evalOBThr, evalOSThr, warmup);
        for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
      } else if (evalSignalKind === "kd_cross_in_zone") {
        const sigs = kdCrossInZoneSignals(slowK, slowD, evalOBThr, evalOSThr, warmup);
        for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
      }
      signalIndices.sort((a, b) => a - b);
      // Outcomes on PRICE: on a metric run the metric only decides when a signal fires.
      const px = series.priceCloses;
      const evalResult = evaluateSignals(px ?? closes, priceDates, signalIndices, evalSide, targetReturn, minHold, undefined, "3M",
        freqKey === "weekly" || freqKey === "monthly" ? freqKey : hourlyRun ? "hourly" : null); // horizons stay calendar time on weekly / monthly / hourly bars
      if (evalToken !== runTokenRef.current) return; // Input Series switched: drop the stale result
      setEvalResult(evalResult);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: px ?? closes, highs: px ?? highs, lows: px ?? lows, volumes, dates: priceDates, globalIndices, benchmarkPrices: null,
        mode: mode === "pair" ? "pair" : "single",
        pairLegA: mode === "pair" ? pairTickerA : undefined,
        pairLegB: mode === "pair" ? pairTickerB : undefined,
      });
    } finally { setEvaluating(false); }
  }, [inputSelection, mode, freqKey, hourlyRun, selectedTicker, pairTickerA, pairTickerB, filteredTickers, evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, evalSide, targetReturn, minHold, dateRange, basketTickers, basketMode, baskets, runMetric, stochCloseOnly]);

  // Input Series ("Metric…" runs the close-only stochastic on a metric) + the Stochastic
  // (close-only) switch, on both tabs. `where` keeps the switch testids distinct.
  const inputSeriesControls = (where: "opt" | "eval") => (
    <>
      <div className="flex flex-col gap-0.5">
        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
        <InputSeriesPicker value={inputSelection} onChange={onInputSelection} family="slow_stoch" label="" symbols={mode === "single" ? metricCoverageSymbols(selectedTicker) : mode === "pair" ? metricCoverageSymbols(pairTickerA, pairTickerB) : undefined} allowMetric />
      </div>
      <div className="flex flex-col gap-0.5">
        <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Stoch Range</label>
        <div className="flex gap-px items-center">
          <Hinted id="slowstoch-range-hl"><button
            type="button"
            data-testid={`slowstoch-range-hl${where === "eval" ? "-eval" : ""}`}
            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${!closeOnlyRun ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"} disabled:opacity-40`}
            onClick={() => setStochCloseOnly(false)}
            disabled={running || !!runMetric}
          >
            High/Low (classic)
          </button></Hinted>
          <Hinted id="slowstoch-range-close"><button
            type="button"
            data-testid={`slowstoch-range-close${where === "eval" ? "-eval" : ""}`}
            className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${closeOnlyRun ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"} disabled:opacity-40`}
            onClick={() => setStochCloseOnly(true)}
            disabled={running || !!runMetric}
          >
            Stochastic (close-only)
          </button></Hinted>
          <HintExplainer id="slowstoch-range" className="ml-1" />
        </div>
        {runMetric && (
          <span className="text-[9px] text-amber-300" data-testid={`slowstoch-close-only-note${where === "eval" ? "-eval" : ""}`}>
            A metric has no intrabar high/low, so it runs close-only.
          </span>
        )}
      </div>
    </>
  );

  // ── Eval label ──
  const evalLabel = useMemo(() => {
    const kind = evalSignalKind;
    const lbl = SIGNAL_KIND_LABELS[kind];
    const fam = closeOnlyRun ? "SlowStoch close-only" : "SlowStoch";
    if (kind === "kd_cross") return `${fam} ${lbl} (${evalKLength},${evalSmoothK},${evalSmoothD}) [${evalSide}]`;
    if (kind === "k_threshold") return `${fam} ${lbl} (${evalKLength},${evalSmoothK}) OB${evalOBThr}/OS${evalOSThr} [${evalSide}]`;
    return `${fam} ${lbl} (${evalKLength},${evalSmoothK},${evalSmoothD}) OB${evalOBThr}/OS${evalOSThr} [${evalSide}]`;
  }, [evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, evalSide, closeOnlyRun]);

  const evalTickerLabel = useMemo(() => {
    if (mode === "pair") return `${pairTickerA || "A"}/${pairTickerB || "B"}`;
    if (mode === "single") return selectedTicker || "—";
    return filteredTickers[0]?.ticker || "—";
  }, [mode, pairTickerA, pairTickerB, selectedTicker, filteredTickers]);

  // ── Table helpers ──
  const enrichedResults = useMemo(() => results.map(r => {
    const pickBest = (cat: "buy" | "sell") => {
      let bestCfg: StochConfigResult | null = null;
      let bestSummary: SignalSummary | null = null;
      let bestComp: CompositeScore | null = null;
      let bestScore = -Infinity, bestRank = -Infinity;
      for (const cfg of r.configs || []) {
        if (!cfg || !Array.isArray(cfg.categories)) continue;
        const catData = cfg.categories.find(c => c.category === cat);
        if (!catData || catData.summary.count === 0) continue;
        // Rank by picks the config; the shown Score stays the 0–100 blend.
        const rank = rankValueByMode(catData.summary, catData.composite.score, cat, scoreWeights);
        if (rank > bestRank) { bestRank = rank; bestScore = pickBestByRankMode(catData.summary, catData.composite.score, cat, scoreWeights); bestCfg = cfg; bestSummary = catData.summary; bestComp = catData.composite; }
      }
      return bestCfg && bestSummary && bestComp ? { cfg: bestCfg, summary: bestSummary, score: bestScore, comp: bestComp } : null;
    };
    return { tr: r, longBest: pickBest("buy"), shortBest: pickBest("sell") };
  }), [results, scoreWeights]);

  // Page-level filters (text box + firing) → baseResultRows → column filters → sort.
  const baseResultRows = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    return (query
      ? enrichedResults.filter(e => e.tr.ticker.toLowerCase().includes(query) || (e.tr.name && e.tr.name.toLowerCase().includes(query)))
      : enrichedResults
    ).filter(e => firingMatches(screenFiring.get(e.tr.ticker), e.tr.currentSignal.startsWith("→"), firingFilter, firingBars));
  }, [enrichedResults, filterText, screenFiring, firingFilter, firingBars]);

  const filteredSortedResults = useMemo(() => {
    const filtered = [...cfResults.apply(baseResultRows)];
    const { col, dir } = runSort;
    const useBand = returnMode === "band";
    const bestOf = (e: typeof enrichedResults[number]) =>
      e.longBest && e.shortBest
        ? (e.longBest.score >= e.shortBest.score ? { side: "Long", ...e.longBest } : { side: "Short", ...e.shortBest })
        : e.longBest ? { side: "Long", ...e.longBest }
        : e.shortBest ? { side: "Short", ...e.shortBest }
        : null;
    const valueOf = (e: typeof enrichedResults[number]): number | string | null => {
      if (col === "ticker") return e.tr.ticker;
      if (col === "currentSignal") return e.tr.currentSignal;
      if (col === "slowK") return e.tr.currentSlowK;
      if (col === "slowD") return e.tr.currentSlowD;
      if (col === "score") return Math.max(e.longBest?.score ?? -1, e.shortBest?.score ?? -1);
      const best = bestOf(e);
      if (!best) return null;
      if (col === "sigs") return best.summary.count;
      if (col === "bestConfig") return best.cfg.configLabel;
      if (col === "side") return best.side;
      if (col.startsWith("hit-")) {
        const label = col.slice(4);
        return useBand ? (best.summary.bandHitRate?.[label as HorizonLabel] ?? best.summary.hitRate[label as HorizonLabel]) : best.summary.hitRate[label as HorizonLabel];
      }
      if (col.startsWith("avg-")) return best.summary.avgReturn[col.slice(4) as HorizonLabel];
      return null;
    };
    const isMissing = (v: number | string | null): boolean =>
      v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v));
    filtered.sort((a, b) => {
      const av = valueOf(a), bv = valueOf(b);
      const am = isMissing(av), bm = isMissing(bv);
      if (am && bm) return 0;
      if (am) return 1;   // missing always last, regardless of direction
      if (bm) return -1;
      let d = 0;
      if (typeof av === "string" || typeof bv === "string") d = String(av).localeCompare(String(bv));
      else d = (av as number) - (bv as number);
      return dir === "asc" ? d : -d;
    });
    return filtered;
  }, [baseResultRows, cfResults.apply, runSort, returnMode]);

  const handleSort = (col: string) => {
    setRunSort(prev => prev.col === col ? { col, dir: prev.dir === "desc" ? "asc" : "desc" } : { col, dir: col === "ticker" ? "asc" : "desc" });
  };

  const handleExportCSV = () => {
    const horizons = FORWARD_HORIZONS;
    const cols = ["ticker", "name", "side", "currentSignal", "currentSlowK", "currentSlowD", "kind", "bestConfig", "score", "signals"];
    for (const h of horizons) cols.push(`hit_${h.label}`, `avg_${h.label}`, `pf_${h.label}`);
    const rows = [cols.join(",")];
    for (const e of filteredSortedResults) {
      for (const side of ["long", "short"]) {
        const best = side === "long" ? e.longBest : e.shortBest;
        if (!best) continue;
        const row: any[] = [e.tr.ticker, e.tr.name ?? "", side, e.tr.currentSignal, e.tr.currentSlowK, e.tr.currentSlowD, best.cfg.kind, best.cfg.configLabel, best.score, best.summary.count];
        for (const h of horizons) {
          const hitRate = returnMode === "band" ? (best.summary.bandHitRate?.[h.label] ?? best.summary.hitRate[h.label]) : best.summary.hitRate[h.label];
          row.push((hitRate * 100).toFixed(1) + "%", (best.summary.avgReturn[h.label] * 100).toFixed(2) + "%", best.summary.profitFactor[h.label].toFixed(2));
        }
        const escaped = row.map(v => {
          if (v == null) return "";
          const s = String(v);
          return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
        });
        rows.push(escaped.join(","));
      }
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `slowstoch-opt-${signalKind}-${gridSize}-${Date.now()}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
  };

  const horizons = [...FORWARD_HORIZONS];
  const isBand = returnMode === "band";

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">Slow Stochastic Optimizer</h2>
        <div className="flex gap-px">
          <Hinted id="slowstoch-view-optimize"><button
            data-testid="slowstoch-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="slowstoch-view-evaluate"><button
            data-testid="slowstoch-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize" ? "Search parameter space by hit rate" : "Score one specific setup"}
        </span>
        <div className="flex items-center gap-1">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
          <div className="flex items-center gap-0.5">
            {DATE_PRESETS.map((p: any) => (
              <Hinted key={p.value} id={`slowstoch-date-preset-${p.value}`}><button
                data-testid={`slowstoch-date-preset-${p.value}`}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                onClick={() => { setDatePreset(p.value); setDateRange(createDateRangeFromPreset(p.value)); }}
              >{p.label}</button></Hinted>
            ))}
          </div>
          <Hinted id="slowstoch-date-start" span><DateInput
            data-testid="slowstoch-date-start"
            value={dateRange.start}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <Hinted id="slowstoch-date-end" span><DateInput
            data-testid="slowstoch-date-end"
            value={dateRange.end}
            onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <PresetBar kind="slowstoch" {...rankPresetProps(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
        </div>
      </div>

      {/* Evaluate tab */}
      {activeTab === "evaluate" ? (
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode (single/pair) */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="slowstoch-eval-mode-single"><button data-testid="slowstoch-eval-mode-single" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setMode("single")}>Single</button></Hinted>
                  <Hinted id="slowstoch-eval-mode-pair"><button data-testid="slowstoch-eval-mode-pair" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setMode("pair")}>Pair</button></Hinted>
                </div>
              </div>
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker tickers={filteredTickers} value={isBasketTicker(selectedTicker) ? "" : selectedTicker} onChange={setSelectedTicker} label="Ticker" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={filteredTickers[0]?.ticker ?? null} />
                  </div>
                  {inputSeriesControls("eval")}
                </div>
              )}
              {mode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                </>
              )}
              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="slowstoch-eval-side-long"><button data-testid="slowstoch-eval-side-long" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("long")}>Long</button></Hinted>
                  <Hinted id="slowstoch-eval-side-short"><button data-testid="slowstoch-eval-side-short" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("short")}>Short</button></Hinted>
                </div>
              </div>
              {/* Signal Kind */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Kind</label>
                <div className="flex gap-px">
                  {ALL_SIGNAL_KINDS.map(k => (
                    <Hinted key={k} id={`slowstoch-eval-kind-${k}`}><button data-testid={`slowstoch-eval-kind-${k}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors whitespace-nowrap ${evalSignalKind === k ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setEvalSignalKind(k)}>{SIGNAL_KIND_LABELS[k]}</button></Hinted>
                  ))}
                </div>
              </div>
              {/* K Length */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">K Length</label>
                <Hinted id="slowstoch-eval-klength"><input data-testid="slowstoch-eval-klength" type="number" min={2} max={50} value={evalKLength} onChange={e => setEvalKLength(parseInt(e.target.value) || 14)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              {/* Smooth K */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Smooth K</label>
                <Hinted id="slowstoch-eval-smoothk"><input data-testid="slowstoch-eval-smoothk" type="number" min={1} max={20} value={evalSmoothK} onChange={e => setEvalSmoothK(parseInt(e.target.value) || 3)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              {/* Smooth D (not for k_threshold) */}
              {evalSignalKind !== "k_threshold" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Smooth D</label>
                  <Hinted id="slowstoch-eval-smoothd"><input data-testid="slowstoch-eval-smoothd" type="number" min={1} max={20} value={evalSmoothD} onChange={e => setEvalSmoothD(parseInt(e.target.value) || 3)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                </div>
              )}
              {/* OB/OS (not for kd_cross) */}
              {evalSignalKind !== "kd_cross" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">OB Thr</label>
                    <Hinted id="slowstoch-eval-ob"><input data-testid="slowstoch-eval-ob" type="number" min={50} max={99} value={evalOBThr} onChange={e => setEvalOBThr(parseInt(e.target.value) || 80)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">OS Thr</label>
                    <Hinted id="slowstoch-eval-os"><input data-testid="slowstoch-eval-os" type="number" min={1} max={49} value={evalOSThr} onChange={e => setEvalOSThr(parseInt(e.target.value) || 20)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
                  </div>
                </>
              )}
              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="slowstoch-eval-target"><input data-testid="slowstoch-eval-target" type="number" step={0.5} min={0.5} value={+(targetReturn * 100).toFixed(4)} onChange={e => setTargetReturn((parseFloat(e.target.value) || 5) / 100)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]" /></Hinted>
              </div>
              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="slowstoch-eval-hold"><input data-testid="slowstoch-eval-hold" type="number" min={0} value={minHold} onChange={e => setMinHold(parseInt(e.target.value) || 0)} className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="slowstoch-eval-run"><button
                  data-testid="slowstoch-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
                  disabled={evaluating}
                >
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {evalResult && (
              <div className="flex items-center gap-2">
                <Hinted id="plot-on-charts-eval" hint={hourlyRun ? HOURLY_PLOT_HINT : undefined}><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={!evalPlotTicker || evalPlotStale || hourlyRun}
                  onClick={plotEvalOnCharts}
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> Plot on Charts
                </button></Hinted>
              </div>
            )}
            <EvaluatorResultPanel result={evalResult} loading={evaluating} setupLabel={evalLabel} tickerLabel={evalTickerLabel} signalNote={runSignalNote} />
            {evalResult && evalPriceContext && evalResult.profiles?.length >= 10 ? (
              <HitConditionsPanel
                ticker={evalPriceContext.mode === "pair" ? (evalPriceContext.pairLegA || "") : (selectedTicker || filteredTickers[0]?.ticker || "")}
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
        // Optimize tab
        <div className="flex flex-col h-full bg-background text-foreground">
          {/* Toolbar */}
          <div className="flex items-center justify-between gap-3 px-4 py-1 border-b border-border flex-shrink-0">
            <span className="text-[11px] text-muted-foreground">Slow Stochastic · {SIGNAL_KIND_LABELS[signalKind]}</span>
            <PresetBar kind="slowstoch" {...rankPresetProps(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-border bg-card/50 flex-shrink-0 text-xs">
            {/* Mode */}
            <div className="flex items-center gap-1">
              <span className="text-muted-foreground">Mode:</span>
              <div className="flex rounded-md overflow-hidden border border-border">
                {(["single", "universe", "pair", "pairCombo", "basket"] as const).map(m => (
                  <Hinted key={m} id={`slowstoch-mode-${m}`}><button
                    onClick={() => setMode(m)} disabled={running}
                    data-testid={`slowstoch-mode-${m}`}
                    className={`px-2.5 py-1 text-xs ${mode === m ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"}`}
                  >
                    {m === "single" ? "Single" : m === "universe" ? "Universe" : m === "pair" ? "Pair (A/B)" : m === "pairCombo" ? "Pair Combo" : "Basket"}
                  </button></Hinted>
                ))}
              </div>
            </div>

            {mode === "pair" && (
              <div className="flex items-center gap-2">
                <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="A" />
                <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="B" />
                <span className="text-[10px] font-mono text-muted-foreground">Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span></span>
              </div>
            )}

            {mode === "basket" && (
              <div className="flex flex-col gap-2">
                <BasketPicker tickers={filteredTickers} value={basketTickers} onChange={setBasketTickers} disabled={running} testIdPrefix="slowstoch-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="slowstoch-basket-pin" />}
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                  <div className="flex gap-px" data-testid="slowstoch-basket-mode">
                    {(["stocks", "combined"] as const).map(m => (
                      <Hinted key={m} id={`slowstoch-basket-mode-${m}`}><button
                        data-testid={`slowstoch-basket-mode-${m}`}
                        className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                        onClick={() => setBasketMode(m)} disabled={running}
                      >{m === "stocks" ? "Stock by Stock" : "Combined"}</button></Hinted>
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
                {classFilter.universeSourceUI}
                <div className="flex items-center gap-1.5 w-full">
                  <span className="text-muted-foreground whitespace-nowrap">Class Filter:</span>
                  <div className="flex-1">{classFilter.classFilterUI}</div>
                </div>
                {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
              </div>
            )}
            {mode === "universe" && universePin.state && (
              <div className="w-full">
                <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="slowstoch-pin" />
              </div>
            )}

            {mode === "single" && (
              <div className="flex items-center gap-1.5">
                <UnifiedTickerPicker value={selectedTicker} onChange={e => setSelectedTicker(e)} tickers={filteredTickers} label="Ticker" />
                <Hinted id="slowstoch-refresh"><Button data-testid="slowstoch-refresh" size="sm" variant="outline" onClick={handleRefresh} disabled={refreshing || !selectedTicker} className="h-7 px-2 text-xs">
                  {refreshing ? "…" : "↻"}
                </Button></Hinted>
                {fetchedAt && <span className="text-[10px] text-muted-foreground">{formatEventTime(fetchedAt, tv)}</span>}
              </div>
            )}

            {/* Input Series on every scope (a metric runs on single / universe / basket names). */}
            {inputSeriesControls("opt")}

            {frequencyUI}

            {/* Signal */}
            <div className="flex items-center gap-1">
              <span className="text-muted-foreground">Signal:</span>
              <div className="flex rounded-md overflow-hidden border border-border">
                {ALL_SIGNAL_KINDS.map(k => (
                  <Hinted key={k} id={`slowstoch-signal-${k}`}><button onClick={() => setSignalKind(k)} data-testid={`slowstoch-signal-${k}`}
                    className={`px-2.5 py-1 text-xs whitespace-nowrap ${signalKind === k ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"}`}
                  >{SIGNAL_KIND_LABELS[k]}</button></Hinted>
                ))}
              </div>
              <HintExplainer id="slowstoch-signal" />
            </div>

            {/* Grid */}
            <div className="flex items-center gap-1">
              <span className="text-muted-foreground">Grid:</span>
              <div className="flex rounded-md overflow-hidden border border-border">
                {ALL_GRID_SIZES.map(g => (
                  <Hinted key={g} id={`slowstoch-grid-${g}`}><button onClick={() => setGridSize(g)} data-testid={`slowstoch-grid-${g}`}
                    className={`px-2.5 py-1 text-xs ${gridSize === g ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"}`}
                  >{GRID_SIZE_LABELS[g]}</button></Hinted>
                ))}
              </div>
              <span className="text-[10px] text-muted-foreground ml-1">~{combosCount.toLocaleString()} combos</span>
            </div>

            {/* Target */}
            <div className="flex items-center gap-1">
              <span className="text-muted-foreground">Target:</span>
              <Hinted id="slowstoch-return-mode"><select data-testid="slowstoch-return-mode" value={returnMode} onChange={e => setReturnMode(e.target.value as ReturnMode)} className="h-7 rounded-md bg-card border border-border px-1.5 text-xs">
                <option value="threshold">Threshold</option>
                <option value="band">Band</option>
              </select></Hinted>
              <HintExplainer id="slowstoch-return-mode" />
              {returnMode === "threshold" ? (
                <Hinted id="slowstoch-target"><select data-testid="slowstoch-target" value={targetReturn} onChange={e => setTargetReturn(parseFloat(e.target.value))} className="h-7 rounded-md bg-card border border-border px-1.5 text-xs">
                  {TARGET_RETURN_OPTIONS.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select></Hinted>
              ) : (
                <Hinted id="slowstoch-band"><select data-testid="slowstoch-band" value={`${bandMin}-${bandMax}`} onChange={e => {
                  const found = RETURN_BAND_PRESETS.find((p: any) => `${p.band.minReturn}-${p.band.maxReturn}` === e.target.value);
                  if (found) { setBandMin(found.band.minReturn); setBandMax(found.band.maxReturn); }
                }} className="h-7 rounded-md bg-card border border-border px-1.5 text-xs">
                  {RETURN_BAND_PRESETS.map((p: any) => <option key={p.label} value={`${p.band.minReturn}-${p.band.maxReturn}`}>{p.label}</option>)}
                </select></Hinted>
              )}
            </div>

            {/* Min hold */}
            <div className="flex items-center gap-1">
              <span className="text-muted-foreground">Min hold:</span>
              <Hinted id="slowstoch-min-hold"><input data-testid="slowstoch-min-hold" type="number" min={0} max={60} value={minHold} onChange={e => setMinHold(Math.max(0, Math.min(60, parseInt(e.target.value) || 0)))} className="h-7 w-12 rounded-md bg-card border border-border px-1.5 text-xs" /></Hinted>
              <span className="text-[10px] text-muted-foreground">d</span>
            </div>

            {/* Run/Cancel + CSV */}
            <div className="ml-auto flex items-center gap-2">
              {running ? (
                <Hinted id="slowstoch-cancel"><Button data-testid="slowstoch-cancel" onClick={handleCancel} size="sm" variant="destructive" className="h-7 px-3 text-xs">Cancel</Button></Hinted>
              ) : (
                <Hinted id="slowstoch-run"><Button
                  data-testid="slowstoch-run"
                  onClick={handleRun} size="sm"
                  disabled={mode === "single" ? !selectedTicker : mode === "pair" ? !pairTickerA || !pairTickerB || pairTickerA === pairTickerB : filteredTickers.length === 0}
                  className="h-7 px-3 text-xs"
                >Run Optimizer</Button></Hinted>
              )}
              {results.length > 0 && (
                <Hinted id="slowstoch-export-csv"><Button data-testid="slowstoch-export-csv" onClick={handleExportCSV} size="sm" variant="outline" className="h-7 px-2 text-xs">
                  <Download className="w-3.5 h-3.5 mr-1" />CSV
                </Button></Hinted>
              )}
            </div>
          </div>

          {/* Progress bar */}
          {running && (
            <div className="px-4 py-1.5 border-b border-border bg-muted/30 flex-shrink-0 text-xs flex items-center gap-3">
              <span>Tickers: {progress.current}/{progress.total}</span>
              {runningConfig && (
                <span className="text-muted-foreground">{runningConfig.ticker}: {runningConfig.done.toLocaleString()}/{runningConfig.total.toLocaleString()} configs</span>
              )}
              <div className="flex-1 h-1.5 bg-muted rounded overflow-hidden max-w-md">
                <div className="h-full bg-primary transition-all" style={{ width: `${progress.total ? Math.round(progress.current / progress.total * 100) : 0}%` }} />
              </div>
            </div>
          )}

          {/* Filter + rank-by bar */}
          {results.length > 0 && (
            <div className="px-4 py-1.5 border-b border-border flex-shrink-0 text-xs flex items-center gap-2">
              <Hinted id="slowstoch-filter-text"><input
                data-testid="slowstoch-filter-text"
                type="text" placeholder="Filter ticker or name…" value={filterText}
                onChange={e => setFilterText(e.target.value)}
                className="h-7 w-56 rounded-md bg-card border border-border px-2 text-xs"
              /></Hinted>
              <span className="text-muted-foreground">{filteredSortedResults.length} of {results.length} rows</span>
              <div className="flex items-center gap-1">
                <Filter className="w-3 h-3 text-muted-foreground" />
                <Hinted id="eval-firing-filter"><select
                  data-testid="eval-firing-filter"
                  value={firingFilter}
                  onChange={e => setFiringFilter(e.target.value as FiringFilter)}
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
                    onChange={e => setFiringBars(Math.max(0, Math.min(252, parseInt(e.target.value) || 0)))}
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
                    screenId="slow-stoch-signal"
                    presetKey={alertPresetKey("slowstoch")}
                    getConfig={() => captureInputs()}
                    route="/slow-stoch-optimizer"
                    defaultName={`Slow Stoch · ${lastScreen.label}`}
                    getSpec={() => {
                      const { tickerList, basketObj } = buildRunList();
                      if (!tickerList.length) return { error: "Nothing in scope to screen." };
                      if (hourlyRun) return { error: "Hourly runs aren't available as nightly alerts — use a daily, weekly or monthly frequency." };
                      if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                      const p = lastScreen.params;
                      return {
                        spec: {
                          tickerList, basketObj, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                          settings: { mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB, variant: priceVariantOf(inputSelection), ...(stochCloseOnly ? { closeOnly: true } : {}) },
                          screen: lastScreen,
                          // The page records firing only for names the grid-of-one sweep returns a row for.
                          opts: { kind: lastScreen.kind, grid: { kLength: [p.kLength], smoothK: [p.smoothK], smoothD: [p.smoothD], obThresholds: [p.obThreshold], osThresholds: [p.osThreshold] }, targetReturn, returnMode, bandMin, bandMax, minHold },
                          firingFilter: firingFilter === "all" ? "recent" : firingFilter, firingBars,
                          // Optional signal metric (absent = price): the close-only stochastic on the metric.
                          ...(runMetric ? { metric: runMetric } : {}),
                        },
                        summary: `Every night: check ${tickerList.length} name${tickerList.length === 1 ? "" : "s"} for ${lastScreen.label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                      };
                    }}
                    testIdPrefix="ss-screen-alert"
                  />
                )}
              </div>
              <div className="flex items-center gap-1 ml-auto">
                <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                <Hinted id="slowstoch-rank-by"><select
                  data-testid="slowstoch-rank-by"
                  value={rankBy} onChange={e => setRankBy(e.target.value)}
                  className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                >
                  {RANK_BY_OPTIONS.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="slowstoch-rank-min-signals" />
              </div>
            </div>
          )}

          {results.length > 0 && (
            <ColumnFilterBar cf={cfResults} shown={filteredSortedResults.length} total={baseResultRows.length} className="px-4 py-1 border-b border-border flex-shrink-0" />
          )}

          {results.length > 0 && (runSignalNote || closeOnlyRun) && (
            <div className="px-4 py-1 border-b border-border flex-shrink-0 text-[10px] font-mono text-amber-300" data-testid="slowstoch-signal-note">
              {[closeOnlyRun ? "Stochastic (close-only): %K = the close's position in its own N-bar close range" : null, runSignalNote].filter(Boolean).join(" · ")}
            </div>
          )}

          {/* Results table */}
          <div className="flex-1 overflow-auto">
            {results.length === 0 ? (
              rank.view ? (
                <div className="px-3 pt-2">
                  <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                    configHeader="Stoch setup" what="Slow Stoch config" testIdPrefix="slowstoch-rank" />
                </div>
              ) : (
              <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
                {running ? "Running optimizer…" : `Configure parameters and click Run Optimizer. Estimated ${combosCount.toLocaleString()} combos for ${SIGNAL_KIND_LABELS[signalKind]} (${gridSize}).`}
              </div>
              )
            ) : (
              <>
              {rank.view && (
                <div className="px-3 pt-2">
                  <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                    configHeader="Stoch setup" what="Slow Stoch config" testIdPrefix="slowstoch-rank" />
                </div>
              )}
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                  <tr>
                    {([
                      ["ticker", "Ticker", "text-left px-3"], ["currentSignal", optHeader("signalNow"), "text-left px-2"],
                      ["slowK", "%K now", "text-right px-2"], ["slowD", "%D now", "text-right px-2"],
                      ["score", optHeader("score"), "text-right px-2"], ["bestConfig", optHeader("bestConfig"), "text-left px-2"],
                      ["side", optHeader("side"), "text-left px-2"], ["sigs", optHeader("signals"), "text-right px-2"],
                      ...horizons.map((h: any) => [`hit-${h.label}`, optHeader("hit", { h: h.label, band: returnMode === "band" }), "text-right px-1.5"]),
                      ...horizons.map((h: any) => [`avg-${h.label}`, optHeader("avg", { h: h.label }), "text-right px-1.5"]),
                    ] as [string, string, string][]).map(([key, label, cls]) => (
                      <th key={key} className={`${cls} py-1.5 cursor-pointer hover:bg-accent`} onClick={() => handleSort(key)} data-testid={`slowstoch-col-${key}`}>
                        <span className="inline-flex items-center gap-0.5">
                          <Hinted id={`slowstoch-col-${key.replace(/-.*$/, "")}`} span><span>{label}</span></Hinted> {runSort.col === key && (runSort.dir === "asc" ? "▲" : "▼")}
                          <ColumnFilterButton cf={cfResults} columnKey={key} rows={baseResultRows} />
                        </span>
                      </th>
                    ))}
                    <th className="text-left px-2 py-1.5"><Hinted id="slowstoch-opt-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSortedResults.length === 0 && baseResultRows.length > 0 && cfResults.active.length > 0 && (
                    <tr><td colSpan={9 + horizons.length * 2} className="px-3 py-3 text-center text-muted-foreground italic">No rows match the column filters.</td></tr>
                  )}
                  {filteredSortedResults.map(e => {
                    const best = ssBestOf(e);
                    if (!best) {
                      return (
                        <tr key={e.tr.ticker} className="border-b border-border/50">
                          <td className="px-3 py-1.5 font-mono whitespace-nowrap">
                            {e.tr.ticker}
                            <OpenInChartsButton ticker={chartsSym(e.tr.ticker)} source="Slow Stochastic Optimizer" testId={`slowstoch-open-charts-${e.tr.ticker}`} className="ml-1.5" />
                          </td>
                          <td colSpan={12} className="px-2 py-1.5 text-muted-foreground italic">No qualifying signals</td>
                        </tr>
                      );
                    }
                    const isExpanded = expandedTicker === e.tr.ticker;
                    const plottable = canPlotTicker(e.tr.ticker);
                    const firing = screenFiring.get(e.tr.ticker);
                    const actions = (
                      <div className="flex items-center gap-1 whitespace-nowrap" onClick={ev => ev.stopPropagation()}>
                        <Hinted id="plot-on-charts-row" hint={hourlyRun ? HOURLY_PLOT_HINT : undefined}><button
                          type="button"
                          data-testid={`plot-on-charts-row-${e.tr.ticker}`}
                          disabled={!plottable || hourlyRun}
                          onClick={() => plotRowOnCharts(e.tr, best.cfg)}
                          className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                        ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                        <Hinted id="screen-config-row"><button
                          type="button"
                          data-testid={`screen-config-row-${e.tr.ticker}`}
                          disabled={running}
                          onClick={() => screenConfig(best.cfg)}
                          className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                        ><Filter className="w-3 h-3" /> Screen</button></Hinted>
                        {firing && (
                          <span className="text-[9px] font-mono text-muted-foreground" title={firing.lastDate ? `Last fired ${formatResearchBar(firing.lastDate, tv)}` : "Never fired"}>
                            {firing.barsAgo === null ? "never" : firing.barsAgo === 0 ? "fires today" : `${firing.barsAgo}b ago`}
                          </span>
                        )}
                      </div>
                    );
                    return (
                      <ResultRow
                        key={e.tr.ticker}
                        er={e}
                        best={best as any}
                        expanded={isExpanded}
                        onToggle={() => setExpandedTicker(isExpanded ? null : e.tr.ticker)}
                        horizons={horizons}
                        useBand={isBand}
                        priceContext={priceContextMap.get(e.tr.ticker)}
                        hitConditionsOpen={hitConditionsOpen}
                        toggleHitConditions={toggleHitConditions}
                        actions={actions}
                      />
                    );
                  })}
                </tbody>
              </table>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ──

interface ResultRowProps {
  er: any;
  best: any;
  expanded: boolean;
  onToggle: () => void;
  horizons: any[];
  useBand: boolean;
  priceContext?: PriceContext;
  hitConditionsOpen: Set<string>;
  toggleHitConditions: (key: string) => void;
  /** Plot / Screen hand-off buttons (rendered in the trailing Actions cell). */
  actions?: React.ReactNode;
}

function ResultRow({ er, best, expanded, onToggle, horizons, useBand, priceContext, hitConditionsOpen, toggleHitConditions, actions }: ResultRowProps) {
  const tr = er.tr as TickerStochResult;
  return (
    <React.Fragment>
      <tr className="border-b border-border/50 hover:bg-accent/40 cursor-pointer" onClick={onToggle}>
        <td className="px-3 py-1.5 font-mono font-semibold whitespace-nowrap">
          {tr.ticker}
          <OpenInChartsButton ticker={chartsSym(tr.ticker)} source="Slow Stochastic Optimizer" testId={`slowstoch-open-charts-${tr.ticker}`} className="ml-1.5" />
        </td>
        <td className="px-2 py-1.5">
          <span className={tr.currentSignal.startsWith("→ Buy") ? "text-emerald-400 font-semibold" : tr.currentSignal.startsWith("→ Sell") ? "text-rose-400 font-semibold" : "text-muted-foreground"}>
            {tr.currentSignal}
          </span>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">{tr.currentSlowK !== null ? tr.currentSlowK.toFixed(1) : "—"}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{tr.currentSlowD !== null ? tr.currentSlowD.toFixed(1) : "—"}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          <span style={{ backgroundColor: scoreBackgroundColor(best.score), color: scoreTextColor(best.score), padding: "1px 6px", borderRadius: 4, fontWeight: 600 }}>
            {typeof best.score === "number" && Number.isFinite(best.score) ? +best.score.toFixed(1) : best.score}
          </span>
        </td>
        <td className="px-2 py-1.5 max-w-[260px] truncate" title={best.cfg.configLabel}>{best.cfg.configLabel}</td>
        <td className="px-2 py-1.5"><span className={best.side === "Long" ? "text-emerald-400" : "text-rose-400"}>{best.side}</span></td>
        <td className="px-2 py-1.5 text-right tabular-nums">{best.summary.count}</td>
        {horizons.map((h: any) => {
          const hitRate = useBand ? (best.summary.bandHitRate?.[h.label] ?? best.summary.hitRate[h.label]) : best.summary.hitRate[h.label];
          return <td key={"hit" + h.label} className={`px-1.5 py-1.5 text-right tabular-nums ${hitRateColor(hitRate)}`}>{(hitRate * 100).toFixed(0)}%</td>;
        })}
        {horizons.map((h: any) => (
          <td key={"avg" + h.label} className="px-1.5 py-1.5 text-right tabular-nums">{pctSigned(best.summary.avgReturn[h.label] ?? 0)}</td>
        ))}
        <td className="px-2 py-1.5">{actions ?? null}</td>
      </tr>
      {expanded && (
        <tr className="border-b border-border/50 bg-muted/20">
          <td colSpan={9 + horizons.length * 2} className="px-3 py-2">
            <ExpandedDetail tr={tr} horizons={horizons} useBand={useBand} priceContext={priceContext} hitConditionsOpen={hitConditionsOpen} toggleHitConditions={toggleHitConditions} />
          </td>
        </tr>
      )}
    </React.Fragment>
  );
}

interface ExpandedDetailProps {
  tr: TickerStochResult;
  horizons: any[];
  useBand: boolean;
  priceContext?: PriceContext;
  hitConditionsOpen: Set<string>;
  toggleHitConditions: (key: string) => void;
}

function ExpandedDetail({ tr, horizons, useBand, priceContext, hitConditionsOpen, toggleHitConditions }: ExpandedDetailProps) {
  const topConfigs = useMemo(() => [...tr.configs].sort((a, b) => b.bestScore - a.bestScore).slice(0, 8), [tr.configs]);
  return (
    <div className="space-y-2">
      <div className="text-xs text-muted-foreground">Top configs for {tr.ticker} · {SIGNAL_KIND_LABELS[tr.kind]}</div>
      <table className="w-full text-[11px]">
        <thead>
          <tr className="border-b border-border">
            <th className="text-left px-2 py-1"><Hinted id="slowstoch-opt-col-config" hint={optHelp("config")} span><span>{optHeader("config")}</span></Hinted></th>
            <th className="text-left px-2 py-1"><Hinted id="slowstoch-opt-col-side" hint={optHelp("side")} span><span>{optHeader("side")}</span></Hinted></th>
            {/* Composite (0–100) here; the results table's Rank score is the 0.6 composite + 0.4 hit blend, same 0–100 scale. */}
            <th className="text-right px-2 py-1"><Hinted id="slowstoch-opt-col-score" hint={optHelp("score", { score: "composite" })} span><span>Composite score</span></Hinted></th>
            <th className="text-right px-2 py-1"><Hinted id="slowstoch-opt-col-signals" hint={optHelp("signals")} span><span>{optHeader("signals")}</span></Hinted></th>
            {horizons.map((h: any) => <th key={"hh" + h.label} className="text-right px-1.5 py-1"><Hinted id="slowstoch-opt-col-hit" hint={optHelp("hit", { h: h.label, band: useBand })} span><span>{optHeader("hit", { h: h.label, band: useBand })}</span></Hinted></th>)}
            <th className="text-right px-2 py-1"><Hinted id="slowstoch-opt-col-pfBest" hint={optHelp("pfBest")} span><span>{optHeader("pfBest")}</span></Hinted></th>
          </tr>
        </thead>
        <tbody>
          {topConfigs.map(cfg => {
            const bestCat = cfg.categories.reduce((a, b) => a.composite.score > b.composite.score ? a : b);
            const summary = bestCat.summary;
            const maxPF = Math.max(...horizons.map((h: any) => summary.profitFactor[h.label as HorizonLabel] ?? 0));
            const hitCondKey = `${tr.ticker}::${cfg.configLabel}::${bestCat.category}`;
            const isHCOpen = hitConditionsOpen.has(hitCondKey);
            const hasHC = !!(bestCat.profiles && bestCat.profiles.length >= 10 && priceContext);
            return (
              <React.Fragment key={cfg.configKey}>
                <tr className="border-b border-border/40">
                  <td className="px-2 py-1 truncate max-w-[280px]" title={cfg.configLabel}>{cfg.configLabel}</td>
                  <td className="px-2 py-1">
                    <span className={bestCat.category === "buy" ? "text-emerald-400" : "text-rose-400"}>
                      {bestCat.category === "buy" ? "Long" : "Short"}
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    <span style={{ backgroundColor: scoreBackgroundColor(bestCat.composite.score), color: scoreTextColor(bestCat.composite.score), padding: "1px 5px", borderRadius: 3, fontWeight: 600 }}>
                      {bestCat.composite.score}
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{summary.count}</td>
                  {horizons.map((h: any) => {
                    const hitRate = useBand ? (summary.bandHitRate?.[h.label as HorizonLabel] ?? summary.hitRate[h.label as HorizonLabel]) : summary.hitRate[h.label as HorizonLabel];
                    return <td key={"hh" + h.label + cfg.configKey} className={`px-1.5 py-1 text-right tabular-nums ${hitRateColor(hitRate)}`}>{(hitRate * 100).toFixed(0)}%</td>;
                  })}
                  <td className={`px-2 py-1 text-right tabular-nums ${profitFactorColor(maxPF)}`}>
                    {hasHC ? (
                      <Hinted id="slowstoch-hc"><button
                        type="button"
                        data-testid={`slowstoch-hc-${cfg.configKey}`}
                        onClick={() => toggleHitConditions(hitCondKey)}
                        className={`mr-2 px-1.5 py-0.5 rounded text-[9px] font-bold border align-middle ${isHCOpen ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}
                      >{isHCOpen ? "▾" : "▸"} HC</button></Hinted>
                    ) : null}
                    {maxPF.toFixed(2)}
                  </td>
                </tr>
                {isHCOpen && hasHC && priceContext && bestCat.profiles && (
                  <tr className="border-b border-border/40 bg-muted/10">
                    <td colSpan={5 + horizons.length} className="px-2 py-2">
                      <HitConditionsPanel
                        ticker={priceContext.mode === "pair" && priceContext.pairLegA ? priceContext.pairLegA : tr.ticker}
                        priceContext={priceContext}
                        signals={bestCat.profiles}
                        direction={bestCat.category}
                        title={`${cfg.configLabel} — ${bestCat.category === "buy" ? "Long" : "Short"}`}
                        useBand={useBand}
                      />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
