// Reconstructed from recovered-bundle/RSIRegimeOptimizer-DgnHrF3m.js on 2026-06-11
import { formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { getHint } from "@/lib/hints/types";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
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
import {
  filterByDateRange,
  defaultInputSelection,
  isBasketTicker,
} from "@/lib/optimizerInputSeries";
import { getTickers, getDates } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import type { TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { RankEntry, RankSide, MaPairRankRow } from "@/lib/maPairRanking";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
const buildBasketOhlc = buildBasketOhlcFn as any;
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { RSI_REGIME_DEFAULTS, rsiRegimeResample } from "@/lib/rsiRegimeDefaults";
import { HOURLY_MAX_NAMES } from "@/lib/hourlyRsiData";
import { HOURLY_PLOT_HINT } from "@/lib/hourlyBars";
import { weeklyDownsample as resampleWeekly, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly as getDailyIndexFromWeeklyFn } from "@/lib/getDailyIndexFromWeekly";
const getDailyIndexFromWeekly = getDailyIndexFromWeeklyFn as any;
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import {
  e as evaluateSignals,
  E as EvaluatorResultPanel,
  H as HitConditionsPanel,
} from "@/components/EvaluatorPanel";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";
import "@/lib/hints/rsiRegimeOptimizer"; // registers the control-hint catalog
import { Download, LineChart, Filter } from "lucide-react";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import * as React from "react";
import "@/lib/harsi";
import "@/lib/tva";
import { sendConfigToCharts, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";

type FiringFilter = "all" | "today" | "recent";
function handoffFreq(f: string): "weekly" | "monthly" | undefined {
  return f.startsWith("weekly") ? "weekly" : f.startsWith("monthly") ? "monthly" : undefined;
}
// Hover text for Plot / Screen lives in lib/hints/rsiRegimeOptimizer.ts.
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);
// Sweep kernel now lives in lib/rsiRegimeSweep.ts, shared with
// workers/rsiRegimeSweep.worker.ts.
import {
  RSI_CATEGORIES,
  RSI_PERIODS,
  OS_LEVELS,
  OB_LEVELS,
  computeRSI,
  classifyRSIZone,
  runRsiRegimeSweep,
  type RsiConfig,
  type RsiCategoryResult,
  type RsiSweepPayload,
  type RsiSweepResult,
  rsiWarmup,
} from "@/lib/rsiRegimeSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { isMetricInput, loadSignalSeries, inputMetricOf, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { runRsiRegimeItem, buildFiringInfo, firingMatches, detectRsiCategorySignals, RSI_TRANSITIONS, getBasketOhlc, fetchWorkbookSeriesForTicker, type FiringInfo } from "@/lib/rsiRegimeEngine";



// ── Types ─────────────────────────────────────────────────────────────────────


interface RsiTickerResult {
  ticker: string;
  name: string;
  configs: RsiConfig[];
  bestCategory: string;
  bestScore: number;
  currentSignal: string;
  currentRSI: number | null;
  priceContext: any;
}

/** Universe ranking adapter: one entry per config per side (the side's best-scoring category). */
function rsiRankEntries(row: RsiTickerResult): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of row?.configs ?? []) {
    const best: Record<RankSide, any> = { long: null, short: null };
    for (const cat of (cfg.categories ?? []) as any[]) {
      if (!cat?.summary || !(cat.summary.count > 0)) continue;
      const side: RankSide = RSI_CATEGORIES[cat.category as keyof typeof RSI_CATEGORIES]?.direction === "sell" ? "short" : "long";
      if (!best[side] || (cat.composite?.score ?? -Infinity) > (best[side].composite?.score ?? -Infinity)) best[side] = cat;
    }
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = best[side];
      if (!cat) continue;
      out.push({ label: cfg.configLabel, config: cfg.config, side, score: cat.composite?.score ?? 0, count: cat.summary.count, avgReturn: cat.summary.avgReturn, hitRate: cat.summary.hitRate });
    }
  }
  return out;
}

// ── Column filters (header popovers) ──────────────────────────────────────────
// Filter in DISPLAYED units: hit/avg fractions are shown ×100 as %; RSI is already 0–100.

const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);

/** Best config + its summary for a results row (same pick as the table cells). */
function rsiRowBest(row: RsiTickerResult) {
  const bestCfg = row.configs.reduce((a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b), row.configs[0]);
  const summary = (
    bestCfg?.categories.find((c) => c.category === bestCfg.bestCategory) ??
    bestCfg?.categories.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), bestCfg.categories[0])
  )?.summary;
  return { bestCfg, summary };
}

function rsiResultColumns(returnMode: string): FilterColumn<RsiTickerResult>[] {
  const hz = FORWARD_HORIZONS.filter((_, i) => i >= 2);
  const sum = (r: RsiTickerResult) => rsiRowBest(r).summary ?? null;
  return [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "rsi", type: "num", label: "RSI now", get: (r) => r.currentRSI },
    { key: "currentSignal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => r.currentSignal },
    { key: "bestConfig", type: "text", label: optFilterLabel("bestConfig"), get: (r) => rsiRowBest(r).bestCfg?.configLabel ?? null },
    { key: "bestSignal", type: "cat", label: optFilterLabel("bestSignal"), get: (r) => r.bestCategory },
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `hit_${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label, band: returnMode === "band" }),
      get: (r) => {
        const s = sum(r);
        if (!s) return null;
        return pct100(returnMode === "band" ? (s as any).bandHitRate?.[h.label] ?? (s.hitRate as Record<string, number>)[h.label] : (s.hitRate as Record<string, number>)[h.label]);
      },
    })),
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `avg_${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }), get: (r) => pct100((sum(r)?.avgReturn as Record<string, number> | undefined)?.[h.label]),
    })),
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `pf_${h.label}`, type: "num", label: optFilterLabel("pf", { h: h.label }), get: (r) => (sum(r)?.profitFactor as Record<string, number> | undefined)?.[h.label] ?? null,
    })),
    { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => r.bestScore },
  ];
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function RSIRegimeOptimizer() {
  const tv = useTimeView();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [returnMode, setReturnMode] = useState(RSI_REGIME_DEFAULTS.returnMode);
  const [targetReturn, setTargetReturn] = useState(RSI_REGIME_DEFAULTS.targetReturn);
  const [bandMin, setBandMin] = useState(RSI_REGIME_DEFAULTS.bandMin);
  const [bandMax, setBandMax] = useState(RSI_REGIME_DEFAULTS.bandMax);
  const [signalMode, setSignalMode] = useState(RSI_REGIME_DEFAULTS.signalMode);
  const [runMode, setRunMode] = useState("single");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState("rsi-basket-mode", "stocks");
  const { baskets } = useBaskets();
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [inputSelection, setInputSelection] = usePersistedState(
    "rsi-regime-input-selection",
    defaultInputSelection
  );
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<RsiTickerResult>("rsi:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as RsiTickerResult[]);
  const rank = useUniverseRanking({ storageKey: "rsi:pairRanking", results, running, extract: rsiRankEntries });
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedConfigs, setExpandedConfigs] = usePersistedExpanded<Set<string>>("rsi-configs", new Set<string>());
  const toggleExpandedConfig = useCallback((key: string) => {
    setExpandedConfigs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [datePreset, setDatePreset] = useState(RSI_REGIME_DEFAULTS.datePreset);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // from 2000 to today (createDateRange's own default, as Date objects the date boxes couldn't show), so a first
  // run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState<any>(() => createDateRangeFromPreset(RSI_REGIME_DEFAULTS.datePreset));
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("rsi-regime-optimizer");
  const scoreWeights = useMemo(() => ({ ...(getScoreWeights as any)(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const cancelRef = useRef(false);
  // Metric switch (docs/metric-expansion-plan.md M5): runs tag themselves; a switch bumps the
  // token so an in-flight run / evaluate on the old series can't land under the new one.
  const runTokenRef = useRef(0);
  /** Input Series change: switching to / from / between metrics clears the results (and the
   *  Evaluate result) and invalidates any run in flight. Handler, not an effect, so preset /
   *  workspace hydration keeps its restored rows. */
  const onInputSelection = (next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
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
  /** "Signal on {metric} · returns on price" (pairs / combined baskets stay on price). */
  const runSignalNote = !inputMetricOf(inputSelection) ? null
    : runMode === "pair" || runMode === "pairCombo" || (runMode === "basket" && basketMode === "combined") ? "Pairs and combined baskets run on price"
    : signalNote(inputSelection);
  const tickerInitRef = useRef(false);
  const [activeTab, setActiveTab] = useState("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("rsi:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalSignalMode, setEvalSignalMode] = useState("exit_oversold");
  const [evalRsiPeriod, setEvalRsiPeriod] = useState(14);
  const [evalOsLevel, setEvalOsLevel] = useState(30);
  const [evalObLevel, setEvalObLevel] = useState(70);
  const [minHold, setMinHold] = useState(0);
  // Screen-this-config: pending spec + per-ticker firing info (in-memory).
  const screenRef = useRef<{ period: number; os: number; ob: number; category: string; label: string } | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<{ period: number; os: number; ob: number; category: string; label: string } | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(5);

  const { universeTickers, isFiltered } = useUniverse();
  const filteredByUniverse = useMemo(
    () => (universeTickers ? allTickers.filter((e) => universeTickers.has(e.ticker)) : allTickers),
    [allTickers, universeTickers]
  );
  const classFilter = useOptimizerClassFilter(
    filteredByUniverse,
    runMode === "universe",
    "rsiregime-clf"
  );
  const pairComboPicker = usePairComboPicker(allTickers, runMode === "pairCombo", "rsi-pc");
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(allTickers.map((t: any) => t.ticker));
    return [...allTickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [allTickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && runMode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, runMode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: runMode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const universeTicks = pinnedUniverse;
  const { frequency, setFrequency, frequencyUI } = useFrequency("rsiregime", RSI_REGIME_DEFAULTS.frequency, running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs. Single names
    // also get the hourly pilot (H, D/H; docs/frequency-coverage-plan.md "Hourly").
    runMode === "pair" || runMode === "pairCombo" ? ["daily"]
      : runMode === "basket" ? ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]
      : ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly", "daily_on_hourly"]);
  const hourlyRun = frequency === "hourly" || frequency === "daily_on_hourly";
  const resampleMode = rsiRegimeResample(frequency);

  useEffect(() => {
    getTickers().then((tickers) => {
      setAllTickers(tickers);
      if (tickers.length > 0 && !tickerInitRef.current) {
        setSelectedTicker(tickers[0].ticker);
      }
      if (tickers.length > 0) {
        setPairTickerA((prev) => prev || tickers[0].ticker);
        setPairTickerB((prev) => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (
      filteredByUniverse.length > 0 &&
      selectedTicker &&
      allTickers.some((e) => e.ticker === selectedTicker) &&
      !filteredByUniverse.find((e) => e.ticker === selectedTicker)
    ) {
      setSelectedTicker(filteredByUniverse[0].ticker);
    }
  }, [filteredByUniverse, selectedTicker, allTickers]);

  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { tickers: any[]; combinedBasket: any } => {
    let tickers: any[];
    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickers: [], combinedBasket: null };
      tickers = [{ ticker: `${pairTickerA}/${pairTickerB}`, name: `${pairTickerA}/${pairTickerB}` }];
    } else if (runMode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) return { tickers: [], combinedBasket: null };
      tickers = pairComboPicker.pairs.map((p: any) => ({
        ticker: p.label,
        name: p.label,
        pairA: p.a,
        pairB: p.b,
      }));
    } else if (runMode === "single") {
      tickers = filteredByUniverse.filter((t) => t.ticker === selectedTicker);
    } else if (runMode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { tickers: [], combinedBasket: null };
        const basket = buildBasketOhlc(basketTickers, baskets);
        tickers = [{ ticker: `BASKET:${(basket as any).name}`, name: `BASKET:${(basket as any).name}` }];
      } else {
        tickers = basketTickers.map(
          (t) =>
            filteredByUniverse.find((v) => v.ticker.toUpperCase() === t.toUpperCase()) ?? {
              ticker: t,
              name: t,
            }
        );
      }
    } else {
      tickers = universeTicks;
    }
    const combinedBasket =
      runMode === "basket" && basketMode === "combined"
        ? buildBasketOhlc(basketTickers, baskets)
        : null;
    return { tickers, combinedBasket };
  };

  const handleRunOptimizer = useCallback(async () => {
    // Screen-this-config: a pending spec forces THIS run's signal mode to the
    // config's category family and records per-ticker firing info; a normal
    // run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    const runSignalMode = screen ? (RSI_TRANSITIONS.includes(screen.category) ? "transition" : "zone") : signalMode;
    setRunning(true);
    setResults([]);
    if (!screen) rank.clear();
    cancelRef.current = false;
    const runToken = ++runTokenRef.current;

    const dates = await getDates();
    const { tickers, combinedBasket } = buildRunList();

    if (tickers.length === 0) {
      setRunning(false);
      return;
    }
    // Hourly pilot: intraday history comes per name and the cache holds 60.
    if (hourlyRun && tickers.length > HOURLY_MAX_NAMES) {
      setRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickers.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    setProgress({ current: 0, total: tickers.length });

    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/rsiRegimeSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (RsiTickerResult | null)[] = new Array(tickers.length).fill(null);
    let completed = 0;
    const flush = () => setResults(slots.filter((r): r is RsiTickerResult => r != null));

    const runItem = async (i: number) => {
      const ticker = tickers[i];
      try {
        const r = await runRsiRegimeItem(ticker, {
          runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency: frequency as string, resampleMode, returnMode, bandMin, bandMax, targetReturn, runSignalMode,
        }, screen, { dates, combinedBasket, sweep: (payload) => sweepPool.run<RsiSweepResult>({ type: "run", payload }, () => runRsiRegimeSweep(payload)) });
        if (runToken !== runTokenRef.current) return; // input series switched mid-run: drop
        if (r?.firing) firingMap.set(ticker.ticker, r.firing);
        if (r?.slot) slots[i] = r.slot;
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickers.length });
        if ((completed % 5 === 0 || completed === tickers.length) && runToken === runTokenRef.current) {
          flush();
          if (screen) setScreenFiring(new Map(firingMap));
        }
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickers.length) }, async () => {
        while (nextIdx < tickers.length && !cancelRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();
    if (runToken !== runTokenRef.current) { setRunning(false); return; }

    flush();
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) {
      const finalRows = slots.filter(Boolean) as any;
      persistResults(finalRows);
      rank.finish(finalRows);
    }
    if (screen) setScreenFiring(new Map(firingMap));
    setRunning(false);
  }, [
    rank.clear,
    rank.finish,
    filteredByUniverse,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    basketTickers,
    runMode,
    signalMode,
    targetReturn,
    returnMode,
    bandMin,
    bandMax,
    frequency,
    resampleMode,
    universeTicks,
    dateRange,
    pairComboPicker.pairs,
    inputSelection,
    basketMode,
    baskets,
  ]);
  useOptimizerRunAll(handleRunOptimizer); // unified /optimizers "Run selected" fan-out

  // ── Research → Charts / Screen hand-offs ──
  const rsiIndicator = useCallback((period: number): HandoffIndicator => ({
    kind: "builtin", key: "rsi", params: { period }, freq: handoffFreq(frequency as string),
  }), [frequency]);

  /** Plot a result row's best config (+ dated entries when a Screen run computed them). */
  const plotRowOnCharts = useCallback((ticker: string, cfg: RsiConfig | undefined) => {
    if (!cfg || !canPlotTicker(ticker)) return;
    const catLabel = RSI_CATEGORIES[cfg.bestCategory as keyof typeof RSI_CATEGORIES]?.label ?? cfg.bestCategory;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker,
      // Metric run: the RSI was computed on the metric — plot that series (single names only).
      ...(!ticker.includes("/") && !ticker.startsWith("BASKET:") && metricHandoffSeries(inputSelection) ? { series: metricHandoffSeries(inputSelection) } : {}),
      label: `${cfg.configLabel} · ${catLabel}`,
      source: "research:rsi",
      indicators: [rsiIndicator(cfg.config.rsiPeriod)],
      signals: screenFiring.get(ticker)?.signals,
    });
  }, [inputSelection, rsiIndicator, screenFiring]);

  /** Copy a row's best config into the Evaluate inputs and re-run the sweep on the current scope in its signal mode + exact-config firing. */
  const screenConfig = useCallback((cfg: RsiConfig | undefined) => {
    if (running || !cfg) return;
    const { rsiPeriod, oversoldLevel, overboughtLevel } = cfg.config;
    setEvalSignalMode(cfg.bestCategory);
    setEvalRsiPeriod(rsiPeriod); setEvalOsLevel(oversoldLevel); setEvalObLevel(overboughtLevel);
    setFiringFilter("recent");
    const catLabel = RSI_CATEGORIES[cfg.bestCategory as keyof typeof RSI_CATEGORIES]?.label ?? cfg.bestCategory;
    screenRef.current = { period: rsiPeriod, os: oversoldLevel, ob: overboughtLevel, category: cfg.bestCategory, label: `${cfg.configLabel} · ${catLabel}` };
    void handleRunOptimizer();
  }, [running, handleRunOptimizer]);

  /** Universe ranking → Screen: look up the real config in the top name's row by label. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs.find((c) => c.configLabel === r.label);
    if (cfg) screenConfig(cfg);
  };

  const evalPlotTicker = useMemo(() => {
    const t = runMode === "pair" ? "" : runMode === "single" ? selectedTicker : runMode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : filteredByUniverse[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [runMode, selectedTicker, basketMode, basketTickers, filteredByUniverse]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, frequency]),
    [evalPlotTicker, evalSide, evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    const label = RSI_CATEGORIES[evalSignalMode as keyof typeof RSI_CATEGORIES]?.label ?? evalSignalMode;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalPlotTicker,
      ...(metricHandoffSeries(inputSelection) ? { series: metricHandoffSeries(inputSelection) } : {}),
      label: `RSI(${evalRsiPeriod}) ${evalOsLevel}/${evalObLevel} · ${label}`,
      source: "research:rsi",
      indicators: [rsiIndicator(evalRsiPeriod)],
      signals,
    });
  }, [inputSelection, evalResult, evalPlotTicker, evalPlotStale, evalSide, evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, rsiIndicator]);

  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    const evalToken = runTokenRef.current;
    setEvalPriceContext(null);
    try {
      const dates = await getDates();
      let prices: number[], globalIndices: number[];
      // Metric runs (docs/metric-expansion-plan.md M5): `prices` hold the metric the RSI is
      // computed on, `outcome` the traded price on the same bars. Null = price run.
      let outcome = null as number[] | null;
      const loadSplit = async (sym: string, dateMap: Map<string, number>): Promise<boolean> => {
        const ss = await loadSignalSeries(sym, inputSelection, { dateRange, minBars: 252 });
        if (!ss) return false;
        const out: number[] = [];
        for (let c = 0; c < ss.dates.length; c++) {
          const idx = dateMap.get(ss.dates[c]);
          if (idx != null && idx >= 0) {
            globalIndices.push(idx);
            prices.push(ss.signal[c]);
            out.push(ss.price[c]);
          }
        }
        outcome = out;
        return true;
      };

      if (runMode === "pair") {
        if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return;
        const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
        if (!ratio || ratio.indices.length < 252) return;
        const filteredIdx: number[] = [];
        const filteredPrices: number[] = [];
        for (let c = 0; c < ratio.indices.length; c++) {
          const d = dates[ratio.indices[c]] || "";
          if (d >= dateRange.start && d <= dateRange.end) {
            filteredIdx.push(ratio.indices[c]);
            filteredPrices.push(ratio.prices[c]);
          }
        }
        if (filteredIdx.length < 252) return;
        globalIndices = filteredIdx;
        prices = filteredPrices;
      } else if (runMode === "basket") {
        if (basketTickers.length === 0) {
          setEvaluating(false);
          return;
        }
        if (basketMode === "combined") {
          const basket = buildBasketOhlc(basketTickers, baskets);
          const bar = await getBasketOhlc(basket, dateRange);
          if (!bar || (bar as any).closes.length < 252) {
            setEvaluating(false);
            return;
          }
          const dateMap = new Map<string, number>();
          for (let c = 0; c < dates.length; c++) dateMap.set(dates[c], c);
          globalIndices = [];
          prices = [];
          for (let c = 0; c < (bar as any).priceDates.length; c++) {
            const idx = dateMap.get((bar as any).priceDates[c]) ?? -1;
            if (idx >= 0) {
              globalIndices.push(idx);
              prices.push((bar as any).closes[c]);
            }
          }
          if (globalIndices.length < 252) {
            setEvaluating(false);
            return;
          }
        } else {
          const t0 = basketTickers[0];
          if (!t0) {
            setEvaluating(false);
            return;
          }
          const dateMap = new Map<string, number>();
          for (let l = 0; l < dates.length; l++) dateMap.set(dates[l], l);
          globalIndices = [];
          prices = [];
          if (isMetricInput(inputSelection)) {
            if (!(await loadSplit(t0, dateMap))) {
              setEvaluating(false);
              return;
            }
          } else if (inputSelection.kind === "workbook") {
            const series = await fetchWorkbookSeriesForTicker(t0, inputSelection, { dateRange });
            if (!series || (series as any).closes.length < 252) {
              setEvaluating(false);
              return;
            }
            for (let c = 0; c < (series as any).closes.length; c++) {
              const idx = dateMap.get((series as any).priceDates[c] ?? "");
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push((series as any).closes[c]);
              }
            }
          } else {
            const raw = withPriceVariant(await (fetchTickerOHLCV as any)(t0), priceVariantOf(inputSelection));
            if (!raw || (raw as any).adjCloses.length < 252) {
              setEvaluating(false);
              return;
            }
            const filtered = (filterByDateRange as any)(raw, dateRange);
            if (!filtered || filtered.adjCloses.length < 252) {
              setEvaluating(false);
              return;
            }
            const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
            for (let p = 0; p < filtered.adjCloses.length; p++) {
              const idx = dateMap.get(filteredDates[p]);
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push(filtered.adjCloses[p]);
              }
            }
          }
          if (globalIndices.length < 252) {
            setEvaluating(false);
            return;
          }
        }
      } else {
        const tickerSym =
          runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
        if (!tickerSym) return;
        const dateMap = new Map<string, number>();
        for (let l = 0; l < dates.length; l++) dateMap.set(dates[l], l);
        globalIndices = [];
        prices = [];
        if (isMetricInput(inputSelection)) {
          if (!(await loadSplit(tickerSym, dateMap))) return;
        } else if (inputSelection.kind === "workbook") {
          const series = await fetchWorkbookSeriesForTicker(tickerSym, inputSelection, {
            dateRange,
          });
          if (!series || (series as any).closes.length < 252) return;
          for (let c = 0; c < (series as any).closes.length; c++) {
            const idx = dateMap.get((series as any).priceDates[c] ?? "");
            if (idx != null && idx >= 0) {
              globalIndices.push(idx);
              prices.push((series as any).closes[c]);
            }
          }
        } else {
          const raw = withPriceVariant(await (fetchTickerOHLCV as any)(tickerSym), priceVariantOf(inputSelection));
          if (!raw || (raw as any).adjCloses.length < 252) return;
          const filtered = (filterByDateRange as any)(raw, dateRange);
          if (!filtered || filtered.adjCloses.length < 252) return;
          const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
          for (let p = 0; p < filtered.adjCloses.length; p++) {
            const idx = dateMap.get(filteredDates[p]);
            if (idx != null && idx >= 0) {
              globalIndices.push(idx);
              prices.push(filtered.adjCloses[p]);
            }
          }
        }
        if (globalIndices.length < 252) return;
      }

      // Apply the frequency toggle (grid parity — Evaluate previously ignored
      // it and always ran daily). Weekly/monthly resample the series; W/D
      // computes weekly RSI projected back onto daily bars.
      const evalFreq = runMode === "pair" ? "daily" : (frequency as string);
      const dailyDates = globalIndices.map((idx) => dates[idx] || "");
      if (evalFreq === "weekly" || evalFreq === "monthly") {
        const ds = (resampleWeekly as any)(
          { dates: dailyDates, closes: prices, adjCloses: prices },
          evalFreq
        ) as any;
        if ((ds.closes as number[]).length < (evalFreq === "monthly" ? 24 : 52)) {
          setEvaluating(false);
          return;
        }
        const remapped = (ds.dailyIndexMap as number[]).map((di) => globalIndices[di]);
        prices = ds.closes as number[];
        globalIndices = remapped;
        // Same index map for the traded price (step-held metric, last bar of each period).
        const oc: number[] | null = outcome;
        if (oc) outcome = (ds.dailyIndexMap as number[]).map((di) => oc[di]);
      }
      const tickerDates = globalIndices.map((idx) => dates[idx] || "");
      let rsiValues: (number | null)[];
      if (evalFreq.endsWith("_on_daily")) {
        const wk = weeklyDownsamplePrices(prices, dailyDates, evalFreq === "monthly_on_daily" ? "monthly" : undefined);
        const wRsi = computeRSI(wk.prices, evalRsiPeriod);
        rsiValues = ((resampleWeekly as any).expandWeeklyToDaily(
          wRsi.map((v: number | null) => (v === null ? NaN : v)),
          wk.weekIndex,
          prices.length
        ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
      } else {
        rsiValues = computeRSI(prices, evalRsiPeriod);
      }
      const signalIndices: number[] = [];
      const isTransition =
        evalSignalMode === "enter_oversold" ||
        evalSignalMode === "exit_oversold" ||
        evalSignalMode === "enter_overbought" ||
        evalSignalMode === "exit_overbought";
      const evalCoarse = evalFreq === "weekly" || evalFreq === "monthly" ? evalFreq : null;
      const startIdx = rsiWarmup(evalRsiPeriod, evalFreq, evalCoarse ?? "daily");

      if (isTransition) {
        for (let d = startIdx + 1; d < prices.length; d++) {
          if (rsiValues[d] === null || rsiValues[d - 1] === null) continue;
          const cur = rsiValues[d]!;
          const prev = rsiValues[d - 1]!;
          const fired: string[] = [];
          if (cur <= evalOsLevel && prev > evalOsLevel) fired.push("enter_oversold");
          if (cur > evalOsLevel && prev <= evalOsLevel) fired.push("exit_oversold");
          if (cur >= evalObLevel && prev < evalObLevel) fired.push("enter_overbought");
          if (cur < evalObLevel && prev >= evalObLevel) fired.push("exit_overbought");
          if (fired.includes(evalSignalMode)) signalIndices.push(d);
        }
      } else {
        let prevZone: string | null = null;
        for (let d = startIdx; d < prices.length; d++) {
          if (rsiValues[d] === null) continue;
          const zone = classifyRSIZone(rsiValues[d]!, evalOsLevel, evalObLevel);
          if (prevZone === null) {
            prevZone = zone;
            continue;
          }
          if (zone !== prevZone && zone === evalSignalMode) signalIndices.push(d);
          prevZone = zone;
        }
      }

      signalIndices.sort((a, b) => a - b);
      // Outcomes on PRICE: the metric only decides when a signal fires.
      const tradePrices: number[] = outcome ?? prices;
      const evalRes = evaluateSignals(
        tradePrices,
        tickerDates,
        signalIndices,
        evalSide,
        targetReturn,
        minHold,
        undefined,
        "3M",
        evalCoarse // horizons stay calendar time on weekly / monthly bars
      );
      if (evalToken !== runTokenRef.current) return; // input series switched: drop the stale result
      setEvalResult(evalRes);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: tradePrices,
        highs: tradePrices.slice(),
        lows: tradePrices.slice(),
        volumes: null,
        dates: tickerDates,
        globalIndices: globalIndices.slice(),
        benchmarkPrices: null,
        mode: runMode === "pair" ? "pair" : "single",
        pairLegA: runMode === "pair" ? pairTickerA : undefined,
        pairLegB: runMode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [
    runMode,
    pairTickerA,
    pairTickerB,
    selectedTicker,
    filteredByUniverse,
    evalSignalMode,
    evalRsiPeriod,
    evalOsLevel,
    evalObLevel,
    evalSide,
    targetReturn,
    minHold,
    dateRange,
    inputSelection,
    basketTickers,
    basketMode,
    baskets,
    frequency,
  ]);

  const evalSetupLabel = useMemo(() => {
    const label =
      RSI_CATEGORIES[evalSignalMode as keyof typeof RSI_CATEGORIES]?.label ?? evalSignalMode;
    return `RSI(${evalRsiPeriod}) OS=${evalOsLevel} OB=${evalObLevel} [${label}] [${evalSide}]`;
  }, [evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, evalSide]);

  const evalTickerLabel = useMemo(
    () =>
      runMode === "pair"
        ? `${pairTickerA || "A"}/${pairTickerB || "B"}`
        : runMode === "single"
        ? selectedTicker || "—"
        : filteredByUniverse[0]?.ticker || "—",
    [runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse]
  );

  const resultColumns = useMemo(() => rsiResultColumns(returnMode), [returnMode]);
  const cfResults = useColumnFilters(resultColumns, { persistKey: "rsi-regime-opt-results" });

  const getWorkspaceState = useCallback(
    () => ({
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      targetReturn,
      signalMode,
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
      colFilters: cfResults.filters,
      universePin: universePin.serialize(),
    }),
    [
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      targetReturn,
      signalMode,
      runMode,
      results,
      expandedTicker,
      sortBy,
      returnMode,
      bandMin,
      bandMax,
      frequency,
      pairComboPicker,
      inputSelection,
      cfResults.filters,
      universePin.serialize,
    ]
  );

  const restoreWorkspaceState = useCallback(
    (state: any) => {
      if (!state) return;
      if (state.selectedTicker) {
        setSelectedTicker(state.selectedTicker);
        tickerInitRef.current = true;
      }
      if (state.pairTickerA) setPairTickerA(state.pairTickerA);
      if (state.pairTickerB) setPairTickerB(state.pairTickerB);
      if (
        state.mode === "single" ||
        state.mode === "universe" ||
        state.mode === "pair" ||
        state.mode === "pairCombo" ||
        state.mode === "basket"
      )
        setRunMode(state.mode);
      if (state.pairCombo) pairComboPicker.hydrate(state.pairCombo);
      if (Array.isArray(state.basketTickers))
        setBasketTickers(state.basketTickers.filter((t: any) => typeof t === "string"));
      if (typeof state.basketSourceId === "string") setBasketSourceId(state.basketSourceId);
      if (state.basketMode === "stocks" || state.basketMode === "combined")
        setBasketMode(state.basketMode);
      if (typeof state.targetReturn === "number") setTargetReturn(state.targetReturn);
      if (state.returnMode) setReturnMode(state.returnMode);
      if (typeof state.bandMin === "number") setBandMin(state.bandMin);
      if (typeof state.bandMax === "number") setBandMax(state.bandMax);
      if (state.signalMode) setSignalMode(state.signalMode);
      if (Array.isArray(state.results)) setResults(state.results);
      if (state.expandedTicker !== undefined) setExpandedTicker(state.expandedTicker);
      if (state.sortBy) setSortBy(state.sortBy);
      if (
        state.frequency === "daily" ||
        state.frequency === "weekly" ||
        state.frequency === "monthly" ||
        state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily" ||
        state.frequency === "hourly" || state.frequency === "daily_on_hourly"
      )
        setFrequency(state.frequency);
      else if (state.timeframe === "weekly") setFrequency("weekly");
      if (state.inputSelection && typeof state.inputSelection === "object") {
        const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (state.colFilters !== undefined) cfResults.setAll(state.colFilters);
      if ("universePin" in state) universePin.hydrate(state.universePin);
    },
    [setFrequency, setInputSelection, cfResults.setAll, universePin.hydrate]
  );

  const [wsSave, wsLoad] = useRankWorkspace(getWorkspaceState, restoreWorkspaceState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("rsi-regime-optimizer", wsSave, wsLoad);

  // Presets capture settings only — not the run target, results, or view state.
  const captureForPreset = useCallback(() => {
    const { selectedTicker: _t, pairTickerA: _a, pairTickerB: _b, results: _r, expandedTicker: _e, sortBy: _s, ...rest } = getWorkspaceState() as any;
    return rest;
  }, [getWorkspaceState]);

  // Recompute results with updated rank weights
  const rankedResults = useMemo(
    () =>
      results
        .map((r) => ({
          ...r,
          configs: r.configs.map((cfg) => {
            let bestScore = -Infinity, bestRank = -Infinity;
            let bestCat = cfg.categories[0];
            for (const cat of cfg.categories) {
              const dir =
                RSI_CATEGORIES[cat.category as keyof typeof RSI_CATEGORIES]?.direction ?? "buy";
              // Rank by picks the signal; the shown Score stays the 0–100 blend.
              const rk = rankValueByMode(cat.summary, cat.composite.score, dir, scoreWeights);
              if (rk > bestRank) {
                bestRank = rk;
                bestScore = (pickBestByRankMode as any)(cat.summary, cat.composite.score, dir, scoreWeights);
                bestCat = cat;
              }
            }
            return { ...cfg, bestScore, bestRank, bestCategory: bestCat.category };
          }),
        }))
        .map((r) => {
          const best = r.configs.reduce(
            (a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b),
            r.configs[0]
          );
          return {
            ...r,
            bestScore: best?.bestScore ?? r.bestScore,
            bestCategory:
              RSI_CATEGORIES[best?.bestCategory as keyof typeof RSI_CATEGORIES]?.label ??
              best?.bestCategory ??
              r.bestCategory,
          };
        }),
    [results, scoreWeights]
  );

  const sortedResults = useMemo(() => {
    // "Firing now" filter: Screen data when present, else the transition arrows in Current Signal.
    const list = rankedResults.filter((r) =>
      firingMatches(screenFiring.get(r.ticker), r.currentSignal.includes("→") || r.currentSignal.includes("←"), firingFilter, firingBars)
    );
    if (sortBy === "score") list.sort((a, b) => b.bestScore - a.bestScore);
    else if (sortBy === "ticker") list.sort((a, b) => a.ticker.localeCompare(b.ticker));
    else if (sortBy === "rsi") list.sort((a, b) => (b.currentRSI ?? 0) - (a.currentRSI ?? 0));
    else list.sort((a, b) => a.currentSignal.localeCompare(b.currentSignal));
    return list;
  }, [rankedResults, sortBy, screenFiring, firingFilter, firingBars]);

  // Click-to-sort on any data column. Initial key "" keeps the sortBy/RANK-BY order
  // until the user clicks a header.
  const sort = useTableSort<(typeof sortedResults)[number]>("", "desc", "desc", "rsiregime");
  const rowSummary = (row: (typeof sortedResults)[number]) => {
    const bestCfg = row.configs.reduce(
      (a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b),
      row.configs[0]
    );
    const summary = (
      bestCfg?.categories.find((c) => c.category === bestCfg.bestCategory) ??
      bestCfg?.categories.reduce(
        (a, b) => (a.composite.score > b.composite.score ? a : b),
        bestCfg.categories[0]
      )
    )?.summary;
    return { bestCfg, summary };
  };
  // Page-level firing filter (sortedResults) → column filters → header sort.
  const filteredResults = useMemo(() => cfResults.apply(sortedResults) as typeof sortedResults,[cfResults.apply, sortedResults]);
  const displayRows = sort.apply(filteredResults, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "rsi": return row.currentRSI;
      case "currentSignal": return row.currentSignal;
      case "bestSignal": return row.bestCategory;
      case "score": return row.bestScore;
      case "bestConfig": {
        const { bestCfg } = rowSummary(row);
        return bestCfg?.configLabel ?? null;
      }
      default: {
        const { summary } = rowSummary(row);
        if (!summary) return null;
        if (key.startsWith("hit_")) {
          const label = key.slice(4);
          return returnMode === "band"
            ? (summary as any).bandHitRate?.[label] ?? (summary.hitRate as Record<string, number>)[label]
            : (summary.hitRate as Record<string, number>)[label];
        }
        if (key.startsWith("avg_")) return (summary.avgReturn as Record<string, number>)[key.slice(4)];
        if (key.startsWith("pf_")) return (summary.profitFactor as Record<string, number>)[key.slice(3)];
        return null;
      }
    }
  });

  const handleExportCsv = () => {
    const horizons = FORWARD_HORIZONS.filter((_, i) => i >= 2);
    const rows = displayRows.map((r) => {
      const bestCfg = r.configs.reduce(
        (a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b),
        r.configs[0]
      );
      const summary = (
        bestCfg?.categories.find((c) => c.category === bestCfg.bestCategory) ??
        bestCfg?.categories.reduce(
          (a, b) => (a.composite.score > b.composite.score ? a : b),
          bestCfg.categories[0]
        )
      )?.summary;
      const row: Record<string, any> = {
        ticker: r.ticker,
        name: r.name,
        currentRSI: r.currentRSI ?? null,
        currentSignal: r.currentSignal,
        bestCategory: r.bestCategory,
        bestScore: r.bestScore,
      };
      horizons.forEach((h) => {
        row[`hitRate_${h.label}`] = summary?.hitRate[h.label] ?? null;
        row[`avgReturn_${h.label}`] = summary?.avgReturn[h.label] ?? null;
      });
      return row;
    });
    const keys = Object.keys(rows[0] || {});
    const csv = [
      keys.join(","),
      ...rows.map((r) =>
        keys.map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(",")
      ),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "rsi_regime_optimizer.csv";
    a.click();
  };

  const rsiColorClass = (rsi: number | null) => {
    if (rsi === null) return "text-muted-foreground";
    if (rsi <= 30) return "text-emerald-400";
    if (rsi <= 40) return "text-green-400";
    if (rsi >= 70) return "text-red-400";
    if (rsi >= 60) return "text-orange-400";
    return "text-yellow-400";
  };

  const signalBadgeClass = (signal: string) => {
    if (signal.includes("Oversold")) return "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30";
    if (signal.includes("Neutral Low")) return "bg-green-600/20 text-green-800 dark:text-green-400 border-green-600/30";
    if (signal.includes("Neutral High")) return "bg-orange-600/20 text-orange-800 dark:text-orange-400 border-orange-600/30";
    if (signal.includes("Overbought")) return "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
    if (signal.includes("Neutral")) return "bg-yellow-600/20 text-yellow-800 dark:text-yellow-400 border-yellow-600/30";
    if (signal.includes("→")) return "bg-blue-600/20 text-blue-800 dark:text-blue-400 border-blue-600/30";
    if (signal.includes("←")) return "bg-purple-600/20 text-purple-400 border-purple-600/30";
    return "bg-muted text-muted-foreground border-border";
  };

  const configCount =
    RSI_PERIODS.length *
    OS_LEVELS.filter((os) => OB_LEVELS.some((ob) => os < ob)).length *
    OB_LEVELS.length;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header bar */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">RSI Regime</h2>
        <div className="flex gap-px">
          <Hinted id="rsi-view-optimize"><button
            data-testid="rsi-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "optimize"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("optimize")}
          >
            Optimize
          </button></Hinted>
          <Hinted id="rsi-view-evaluate"><button
            data-testid="rsi-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "evaluate"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("evaluate")}
          >
            Evaluate
          </button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize"
            ? "Search RSI parameter space by hit rate"
            : "Score one specific RSI setup"}
        </span>
        <div className="flex items-center gap-1">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            DATE RANGE
          </label>
          <div className="flex items-center gap-0.5">
            {DATE_PRESETS.map((p: any) => (
              <Hinted key={p.value} id={`rsi-date-preset-${p.value}`}><button
                data-testid={`rsi-date-preset-${p.value}`}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                  datePreset === p.value
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground border border-border hover:text-foreground"
                }`}
                onClick={() => {
                  setDatePreset(p.value);
                  setDateRange(createDateRangeFromPreset(p.value));
                }}
              >
                {p.label}
              </button></Hinted>
            ))}
          </div>
          <Hinted id="rsi-date-start" span><DateInput
            data-testid="rsi-date-start"
            value={dateRange.start}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, start: v });
            }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <Hinted id="rsi-date-end" span><DateInput
            data-testid="rsi-date-end"
            value={dateRange.end}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, end: v });
            }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
        </div>
      </div>

      {activeTab === "evaluate" ? (
        <>
          {/* Evaluate toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Mode
                </label>
                <div className="flex gap-px">
                  <Hinted id="rsi-eval-mode-single"><button
                    data-testid="rsi-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "single"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("single")}
                  >
                    Single
                  </button></Hinted>
                  <Hinted id="rsi-eval-mode-pair"><button
                    data-testid="rsi-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "pair"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("pair")}
                  >
                    Pair
                  </button></Hinted>
                </div>
              </div>

              {/* Single ticker */}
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
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket
                    </label>
                    <BasketTickerPill
                      activeTicker={selectedTicker}
                      onSelectTicker={setSelectedTicker}
                      fallbackTicker={filteredByUniverse[0]?.ticker ?? null}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Input Series
                    </label>
                    <InputSeriesPicker
                      value={inputSelection}
                      onChange={onInputSelection}
                      family="rsi_regime"
                      label=""
                      symbols={metricCoverageSymbols(selectedTicker)} allowMetric
                    />
                  </div>
                </div>
              )}

              {/* Pair tickers */}
              {runMode === "pair" && (
                <>
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerA}
                    onChange={setPairTickerA}
                    label="Ticker A"
                  />
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerB}
                    onChange={setPairTickerB}
                    label="Ticker B"
                  />
                </>
              )}

              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Side
                </label>
                <div className="flex gap-px">
                  <Hinted id="rsi-eval-side-long"><button
                    data-testid="rsi-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "long"
                        ? "bg-emerald-700 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button></Hinted>
                  <Hinted id="rsi-eval-side-short"><button
                    data-testid="rsi-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "short"
                        ? "bg-red-600 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button></Hinted>
                </div>
              </div>

              {/* Signal Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  Signal Mode <HintExplainer id="rsi-eval-signal-mode" />
                </label>
                <Hinted id="rsi-eval-signal-mode"><select
                  data-testid="rsi-eval-signal-mode"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                  value={evalSignalMode}
                  onChange={(e) => setEvalSignalMode(e.target.value)}
                >
                  <optgroup label="Zone Entry">
                    <option value="oversold">Oversold Zone</option>
                    <option value="neutral_low">Neutral Low Zone</option>
                    <option value="neutral">Neutral Zone</option>
                    <option value="neutral_high">Neutral High Zone</option>
                    <option value="overbought">Overbought Zone</option>
                  </optgroup>
                  <optgroup label="Transitions">
                    <option value="enter_oversold">Enter Oversold</option>
                    <option value="exit_oversold">Exit Oversold</option>
                    <option value="enter_overbought">Enter Overbought</option>
                    <option value="exit_overbought">Exit Overbought</option>
                  </optgroup>
                </select></Hinted>
              </div>

              {/* RSI Length */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  RSI Length
                </label>
                <Hinted id="rsi-eval-period"><input
                  data-testid="rsi-eval-period"
                  type="number"
                  min={2}
                  max={100}
                  value={evalRsiPeriod}
                  onChange={(e) => setEvalRsiPeriod(parseInt(e.target.value) || 14)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>

              {/* OS */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  OS
                </label>
                <Hinted id="rsi-eval-os"><input
                  data-testid="rsi-eval-os"
                  type="number"
                  min={1}
                  max={49}
                  value={evalOsLevel}
                  onChange={(e) => setEvalOsLevel(parseInt(e.target.value) || 30)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]"
                /></Hinted>
              </div>

              {/* OB */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  OB
                </label>
                <Hinted id="rsi-eval-ob"><input
                  data-testid="rsi-eval-ob"
                  type="number"
                  min={51}
                  max={99}
                  value={evalObLevel}
                  onChange={(e) => setEvalObLevel(parseInt(e.target.value) || 70)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]"
                /></Hinted>
              </div>

              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Target %
                </label>
                <Hinted id="rsi-eval-target"><input
                  data-testid="rsi-eval-target"
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>

              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Hold
                </label>
                <Hinted id="rsi-eval-hold"><input
                  data-testid="rsi-eval-hold"
                  type="number"
                  min={0}
                  value={minHold}
                  onChange={(e) => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>

              {/* Evaluate button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {" "}
                </label>
                <Hinted id="rsi-eval-run"><button
                  data-testid="rsi-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
                  disabled={evaluating}
                >
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>

          {/* Evaluate results */}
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
            <EvaluatorResultPanel
              result={evalResult}
              loading={evaluating}
              setupLabel={evalSetupLabel}
              tickerLabel={evalTickerLabel}
              signalNote={runMode === "pair" || (runMode === "basket" && basketMode === "combined") ? null : signalNote(inputSelection)}
            />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <HitConditionsPanel
                ticker={
                  evalPriceContext.mode === "pair"
                    ? evalPriceContext.pairLegA || ""
                    : selectedTicker || filteredByUniverse[0]?.ticker || ""
                }
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalSetupLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          <PresetBar kind="rsi-regime" {...rankPresetProps(captureForPreset, restoreWorkspaceState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />

          {/* Optimize toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              {/* Title */}
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">RSI Regime</h2>
                  {isFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                      {filteredByUniverse.length}/{allTickers.length}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Classify RSI regimes and transitions, measure forward returns from each zone
                </p>
              </div>

              {/* Signal Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Signal Mode
                </label>
                <div className="flex items-center gap-px">
                  {["zone", "transition"].map((m) => (
                    <Hinted key={m} id={`rsi-signal-mode-${m}`}><button
                      data-testid={`rsi-signal-mode-${m}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        signalMode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setSignalMode(m)}
                      disabled={running}
                    >
                      {m === "zone" ? "Zone Entry" : "Transition"}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="rsi-signal-mode" className="ml-1" />
                </div>
              </div>

              {/* Run Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Mode
                </label>
                <div className="flex gap-px">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((m) => (
                    <Hinted key={m} id={`optimizer-mode-${m}`}><button
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        runMode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setRunMode(m)}
                      disabled={running}
                      data-testid={`optimizer-mode-${m}`}
                    >
                      {m === "single"
                        ? "Single Ticker"
                        : m === "universe"
                        ? "Universe"
                        : m === "pair"
                        ? "Pair (A/B)"
                        : m === "pairCombo"
                        ? "Pair Combo"
                        : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {/* Pair mode controls */}
              {runMode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerA}
                    onChange={setPairTickerA}
                    disabled={running}
                    label="A"
                  />
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerB}
                    onChange={setPairTickerB}
                    disabled={running}
                    label="B"
                  />
                  <span className="text-[10px] font-mono text-muted-foreground pb-1">
                    Ratio:{" "}
                    <span className="text-foreground font-bold">
                      {pairTickerA || "A"}/{pairTickerB || "B"}
                    </span>
                  </span>
                </div>
              )}

              {/* Pair combo */}
              {runMode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Pair Combo — Leg Set
                  </label>
                  {pairComboPicker.ui}
                </div>
              )}

              {/* Basket */}
              {runMode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredByUniverse}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={running}
                    testIdPrefix="rsi-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="rsiregime-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket Run Mode
                    </label>
                    <div
                      className="flex gap-px"
                      data-testid="rsi-basket-mode"
                    >
                      {["stocks", "combined"].map((m) => (
                        <Hinted key={m} id={`rsi-basket-mode-${m}`}><button
                          data-testid={`rsi-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                            basketMode === m
                              ? "bg-primary text-primary-foreground"
                              : "bg-background text-muted-foreground hover:text-foreground border border-border"
                          }`}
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

              {/* Frequency UI */}
              {frequencyUI}

              {/* Universe classification filter */}
              {runMode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Classification Filter
                  </label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {runMode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="rsiregime-pin" />
                </div>
              )}

              {/* Single ticker controls */}
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Ticker
                    </label>
                    <UnifiedTickerPicker tickers={filteredByUniverse} value={selectedTicker} onChange={setSelectedTicker} disabled={running} label="" testId="rsi-ticker" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Input Series
                    </label>
                    <InputSeriesPicker
                      value={inputSelection}
                      onChange={onInputSelection}
                      family="rsi_regime"
                      label=""
                      symbols={metricCoverageSymbols(selectedTicker)} allowMetric
                    />
                  </div>
                </div>
              )}

              {/* Return Measure */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Return Measure
                </label>
                <div className="flex gap-px">
                  {["threshold", "band"].map((m) => (
                    <Hinted key={m} id={`rsi-return-${m}`}><button
                      data-testid={`rsi-return-${m}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        returnMode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setReturnMode(m)}
                      disabled={running}
                    >
                      {m === "threshold" ? "Threshold" : "Band"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Target
                  </label>
                  <Hinted id="rsi-target"><select
                    data-testid="rsi-target"
                    className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                    value={targetReturn}
                    onChange={(e) => setTargetReturn(Number(e.target.value))}
                    disabled={running}
                  >
                    {TARGET_RETURN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Band
                    </label>
                    <Hinted id="rsi-band"><select
                      data-testid="rsi-band"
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
                        <option
                          key={p.label}
                          value={`${p.band.minReturn}-${p.band.maxReturn}`}
                        >
                          {p.label}
                        </option>
                      ))}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Min %
                    </label>
                    <Hinted id="rsi-band-min"><input
                      data-testid="rsi-band-min"
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMin * 100)}
                      onChange={(e) => setBandMin(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Max %
                    </label>
                    <Hinted id="rsi-band-max"><input
                      data-testid="rsi-band-max"
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMax * 100)}
                      onChange={(e) => setBandMax(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                </>
              )}

              {/* Run/Cancel button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {" "}
                </label>
                {running ? (
                  <Hinted id="rsi-cancel"><button
                    data-testid="rsi-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => {
                      cancelRef.current = true;
                    }}
                  >
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="rsi-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={handleRunOptimizer}
                    data-testid="rsi-run"
                  >
                    Run Optimizer
                  </button></Hinted>
                )}
              </div>
            </div>
          </div>

          {/* Results area */}
          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                Classifies RSI regimes (oversold / neutral / overbought) and measures forward
                returns from each zone entry or transition
              </div>
            )}

            {running && results.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">
                    Computing RSI regimes...
                  </div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} tickers × {configCount} configs
                  </div>
                  <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{
                        width: `${
                          progress.total > 0
                            ? (progress.current / progress.total) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {sortedResults.length === 0 && rank.view && (
              <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                configHeader="RSI setup" what="RSI config" testIdPrefix="rsi-rank" />
            )}
            {sortedResults.length > 0 && (
              <div>
                {/* Results header */}
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {displayRows.length}{displayRows.length !== sortedResults.length ? ` of ${sortedResults.length}` : ""} tickers — RSI {signalMode} —{" "}
                    {returnMode === "band"
                      ? `band ${pct(bandMin)}–${pct(bandMax)}`
                      : `target ${pct(targetReturn)}`}
                    {runSignalNote && <span data-testid="rsi-signal-note" className="ml-2 normal-case font-normal text-[10px] text-amber-300">{runSignalNote}</span>}
                  </h3>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-1 mr-2">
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
                          screenId="rsi-regime-signal"
                          presetKey={alertPresetKey("rsi-regime")}
                          getConfig={() => captureForPreset()}
                          route="/rsi-regime"
                          defaultName={`RSI Regime · ${lastScreen.label}`}
                          getSpec={() => {
                            const { tickers, combinedBasket } = buildRunList();
                            if (!tickers.length) return { error: "Nothing in scope to screen." };
                            if (hourlyRun) return { error: "Hourly runs (the pilot) aren't available as nightly alerts — use a daily, weekly or monthly frequency." };
                            if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                            return {
                              spec: {
                                tickers, combinedBasket, ...alertRange(dateRange, datePreset, (createDateRangeFromPreset as any)),
                                settings: {
                                  runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, returnMode, bandMin, bandMax, targetReturn,
                                  runSignalMode: RSI_TRANSITIONS.includes(lastScreen.category) ? "transition" : "zone",
                                },
                                screen: lastScreen,
                                firingFilter: firingFilter === "all" ? "recent" : firingFilter, firingBars,
                                ...(inputMetricOf(inputSelection) ? { metric: inputMetricOf(inputSelection) } : {}),
                              },
                              summary: `Every night: check ${tickers.length} name${tickers.length === 1 ? "" : "s"} for ${lastScreen.label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                            };
                          }}
                          testIdPrefix="rsi-screen-alert"
                        />
                      )}
                    </div>
                    {["score", "rsi", "signal", "ticker"].map((s) => (
                      <Hinted key={s} id={`rsi-sort-${s}`}><button
                        data-testid={`rsi-sort-${s}`}
                        className={`text-[9px] font-mono px-2 py-0.5 rounded ${
                          sortBy === s
                            ? "bg-primary text-primary-foreground"
                            : "bg-background text-muted-foreground border border-border"
                        }`}
                        onClick={() => setSortBy(s)}
                      >
                        {s === "score"
                          ? "Score"
                          : s === "rsi"
                          ? "RSI"
                          : s === "signal"
                          ? "Signal"
                          : "Ticker"}
                      </button></Hinted>
                    ))}
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">
                        RANK BY
                      </label>
                      <Hinted id="rsi-rank-by"><select
                        data-testid="rsi-rank-by"
                        value={rankBy}
                        onChange={(e) => setRankBy(e.target.value)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        {RANK_BY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="rsi-rank-min-signals" />
                    </div>
                    <Hinted id="export-csv"><Button
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 text-[11px]"
                      onClick={handleExportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>

                {/* Results table */}
                {rank.view && (
                  <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                    configHeader="RSI setup" what="RSI config" testIdPrefix="rsi-rank" />
                )}
                <ColumnFilterBar cf={cfResults} shown={displayRows.length} total={sortedResults.length} className="mb-1" />
                <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border" data-testid="rsi-col-ticker">
                          <SortHeader label="Ticker" columnKey="ticker" sort={sort} hint={getHint("rsi-col-ticker")} hintId="rsi-col-ticker" filter={<ColumnFilterButton cf={cfResults} columnKey="ticker" rows={sortedResults} />} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="rsi-col-rsi">
                          <SortHeader label="RSI now" columnKey="rsi" sort={sort} hint={getHint("rsi-col-rsi")} hintId="rsi-col-rsi" filter={<ColumnFilterButton cf={cfResults} columnKey="rsi" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="rsi-col-current-signal">
                          <SortHeader label={optHeader("signalNow")} columnKey="currentSignal" sort={sort} hint={getHint("rsi-col-current-signal")} hintId="rsi-col-current-signal" filter={<ColumnFilterButton cf={cfResults} columnKey="currentSignal" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="rsi-col-best-config">
                          <SortHeader label={optHeader("bestConfig")} columnKey="bestConfig" sort={sort} hint={getHint("rsi-col-best-config")} hintId="rsi-col-best-config" filter={<ColumnFilterButton cf={cfResults} columnKey="bestConfig" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold" data-testid="rsi-col-best-signal">
                          <SortHeader label={optHeader("bestSignal")} columnKey="bestSignal" sort={sort} hint={getHint("rsi-col-best-signal")} hintId="rsi-col-best-signal" filter={<ColumnFilterButton cf={cfResults} columnKey="bestSignal" rows={sortedResults} />} align="center" />
                        </th>
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={h.label} className="text-center px-2 py-1 font-bold" data-testid={`rsi-col-hit-${h.label}`}>
                            <SortHeader
                              label={optHeader("hit", { h: h.label, band: returnMode === "band" })}
                              columnKey={`hit_${h.label}`}
                              sort={sort}
                              hint={getHint("rsi-col-hit")} hintId="rsi-col-hit"
                              filter={<ColumnFilterButton cf={cfResults} columnKey={`hit_${h.label}`} rows={sortedResults} />}
                              align="center"
                            />
                          </th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={`avg-${h.label}`} className="text-center px-2 py-1 font-bold" data-testid={`rsi-col-avg-${h.label}`}>
                            <SortHeader label={optHeader("avg", { h: h.label })} columnKey={`avg_${h.label}`} sort={sort} hint={getHint("rsi-col-avg")} hintId="rsi-col-avg" filter={<ColumnFilterButton cf={cfResults} columnKey={`avg_${h.label}`} rows={sortedResults} />} align="center" />
                          </th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={`pf-${h.label}`} className="text-center px-2 py-1 font-bold" data-testid={`rsi-col-pf-${h.label}`}>
                            <SortHeader label={optHeader("pf", { h: h.label })} columnKey={`pf_${h.label}`} sort={sort} hint={getHint("rsi-col-pf")} hintId="rsi-col-pf" filter={<ColumnFilterButton cf={cfResults} columnKey={`pf_${h.label}`} rows={sortedResults} />} align="center" />
                          </th>
                        ))}
                        <th className="text-center px-2 py-1 font-bold" data-testid="rsi-col-score">
                          <SortHeader label={optHeader("score")} columnKey="score" sort={sort} hint={getHint("rsi-col-score")} hintId="rsi-col-score" filter={<ColumnFilterButton cf={cfResults} columnKey="score" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-left px-2 py-1 font-bold"><Hinted id="rsi-opt-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayRows.length === 0 && (
                        <tr>
                          <td colSpan={7 + FORWARD_HORIZONS.filter((_, i) => i >= 2).length * 3} className="px-2 py-2 text-muted-foreground">
                            No rows match the column filters.
                          </td>
                        </tr>
                      )}
                      {displayRows.map((row) => {
                        const isExpanded = expandedTicker === row.ticker;
                        const bestCfg = row.configs.reduce(
                          (a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b),
                          row.configs[0]
                        );
                        const summary = (
                          bestCfg?.categories.find(
                            (c) => c.category === bestCfg.bestCategory
                          ) ??
                          bestCfg?.categories.reduce(
                            (a, b) =>
                              a.composite.score > b.composite.score ? a : b,
                            bestCfg.categories[0]
                          )
                        )?.summary;
                        return (
                          <tr
                            key={row.ticker}
                            className={`${
                              isExpanded ? "bg-primary/10" : "hover:bg-ink/5"
                            } cursor-pointer`}
                            onClick={() =>
                              setExpandedTicker(isExpanded ? null : row.ticker)
                            }
                          >
                            <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                              {row.ticker}
                              <OpenInChartsButton ticker={chartsSym(row.ticker)} source="RSI Regime" testId={`rsi-open-charts-${row.ticker}`} className="ml-1.5" />
                            </td>
                            <td
                              className={`text-center px-2 py-1 font-bold ${rsiColorClass(
                                row.currentRSI
                              )}`}
                            >
                              {row.currentRSI !== null ? row.currentRSI.toFixed(1) : "–"}
                            </td>
                            <td className="text-center px-2 py-1">
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${signalBadgeClass(
                                  row.currentSignal
                                )}`}
                              >
                                {row.currentSignal}
                              </span>
                            </td>
                            <td className="text-center px-2 py-1 text-muted-foreground">
                              {bestCfg?.configLabel}
                            </td>
                            <td className="text-center px-2 py-1 text-primary font-bold">
                              {row.bestCategory}
                            </td>
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => {
                              const val = summary
                                ? returnMode === "band"
                                  ? (summary as any).bandHitRate?.[h.label] ??
                                    summary.hitRate[h.label]
                                  : summary.hitRate[h.label]
                                : 0;
                              return (
                                <td
                                  key={h.label}
                                  className={`text-center px-2 py-1 ${
                                    summary ? hitRateColor(val) : ""
                                  }`}
                                >
                                  {summary ? pct(val) : "–"}
                                </td>
                              );
                            })}
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                              <td
                                key={`avg-${h.label}`}
                                className={`text-center px-2 py-1 ${
                                  summary
                                    ? summary.avgReturn[h.label] >= 0
                                      ? "text-green-400"
                                      : "text-red-400"
                                    : ""
                                }`}
                              >
                                {summary ? pctSigned(summary.avgReturn[h.label]) : "–"}
                              </td>
                            ))}
                            {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                              <td
                                key={`pf-${h.label}`}
                                className={`text-center px-2 py-1 ${
                                  summary ? profitFactorColor(summary.profitFactor[h.label]) : ""
                                }`}
                              >
                                {summary
                                  ? summary.profitFactor[h.label] >= 99
                                    ? "∞"
                                    : summary.profitFactor[h.label].toFixed(2)
                                  : "–"}
                              </td>
                            ))}
                            <td className="text-center px-2 py-1">
                              <span
                                className="inline-block px-1.5 py-0.5 rounded font-bold"
                                style={{
                                  backgroundColor: scoreBackgroundColor(row.bestScore),
                                  color: scoreTextColor(row.bestScore),
                                }}
                              >
                                {row.bestScore}
                              </span>
                            </td>
                            <td className="px-2 py-1">
                              {(() => {
                                const plottable = canPlotTicker(row.ticker);
                                const firing = screenFiring.get(row.ticker);
                                return (
                                  <div className="flex items-center gap-1 whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                                    <Hinted id="plot-on-charts-row" hint={hourlyRun ? HOURLY_PLOT_HINT : undefined}><button
                                      type="button"
                                      data-testid={`plot-on-charts-row-${row.ticker}`}
                                      disabled={!plottable || !bestCfg || hourlyRun}
                                      onClick={() => plotRowOnCharts(row.ticker, bestCfg)}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                                    <Hinted id="screen-config-row"><button
                                      type="button"
                                      data-testid={`screen-config-row-${row.ticker}`}
                                      disabled={running || !bestCfg}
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

                {/* Expanded detail */}
                {expandedTicker &&
                  (() => {
                    const row = rankedResults.find((r) => r.ticker === expandedTicker);
                    if (!row) return null;
                    const sortedConfigs = [...row.configs].sort(
                      (a, b) => b.bestScore - a.bestScore
                    );
                    return (
                      <div className="border border-border rounded p-3 bg-card/50 mb-4">
                        <h4 className="text-xs font-bold text-foreground mb-1">
                          {row.ticker} — {row.name} — RSI{" "}
                          {row.currentRSI !== null ? row.currentRSI.toFixed(1) : "N/A"}
                        </h4>
                        <p className="text-[9px] text-muted-foreground mb-3">
                          {sortedConfigs.length} configurations tested — showing top results
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {sortedConfigs.slice(0, 6).map((cfg, cfgIdx) => {
                            const bestCat =
                              cfg.categories.find(
                                (c) => c.category === cfg.bestCategory
                              ) ??
                              cfg.categories.reduce(
                                (a, b) =>
                                  a.composite.score > b.composite.score ? a : b,
                                cfg.categories[0]
                              );
                            return (
                              <div
                                key={cfg.configLabel}
                                className="border border-border/50 rounded p-2"
                              >
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold text-foreground">
                                    {cfg.configLabel}
                                  </span>
                                  <span className="text-[9px] text-muted-foreground">
                                    → {bestCat.label}
                                  </span>
                                  <span
                                    className="ml-auto inline-block px-1.5 py-0.5 rounded text-[9px] font-bold"
                                    style={{
                                      backgroundColor: scoreBackgroundColor(cfg.bestScore),
                                      color: scoreTextColor(cfg.bestScore),
                                    }}
                                  >
                                    {cfg.bestScore}
                                  </span>
                                </div>
                                {cfg.categories
                                  .filter((cat) => cat.summary.count > 0)
                                  .sort((a, b) => b.composite.score - a.composite.score)
                                  .map((cat) => {
                                    const expandKey = `${row.ticker}::${cfg.configLabel}::${cat.category}`;
                                    const isExpKey = expandedConfigs.has(expandKey);
                                    const hasProfiles = !!(
                                      cat.profiles &&
                                      cat.profiles.length >= 10 &&
                                      row.priceContext
                                    );
                                    const catDir =
                                      RSI_CATEGORIES[
                                        cat.category as keyof typeof RSI_CATEGORIES
                                      ]?.direction === "sell"
                                        ? "sell"
                                        : "buy";
                                    return (
                                      <div key={cat.category} className="mt-1">
                                        <div className="flex items-center gap-1 mb-0.5">
                                          <span
                                            className={`text-[9px] font-bold ${signalBadgeClass(
                                              cat.label
                                            )
                                              .split(" ")
                                              .filter((s) => s.startsWith("text-"))
                                              .join(" ")}`}
                                          >
                                            {cat.label}
                                          </span>
                                          <span className="text-[8px] text-muted-foreground">
                                            {cat.summary.count} signals
                                          </span>
                                          {hasProfiles ? (
                                            <Hinted id="rsi-hc" className="ml-auto"><button
                                              type="button"
                                              data-testid={`rsi-hc-${expandKey}`}
                                              onClick={() =>
                                                toggleExpandedConfig(expandKey)
                                              }
                                              className={`ml-auto px-1.5 py-0.5 rounded text-[8px] font-bold border ${
                                                isExpKey
                                                  ? "bg-violet-500/25 text-violet-200 border-violet-400/40"
                                                  : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"
                                              }`}
                                            >
                                              {isExpKey ? "▾" : "▸"} Hit Conditions
                                            </button></Hinted>
                                          ) : null}
                                        </div>
                                        <table className="w-full text-[9px] font-mono">
                                          <thead>
                                            <tr className="text-muted-foreground">
                                              <th className="text-left px-1 py-0.5"><Hinted id="rsi-win-col-horizon" hint={optHelp("horizon")} span><span>{optHeader("horizon")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-hit" hint={optHelp("hit")} span><span>{optHeader("hit")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-win" hint={optHelp("win")} span><span>{optHeader("win")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-avg" hint={optHelp("avg")} span><span>{optHeader("avg")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-median" hint={optHelp("median")} span><span>{optHeader("median")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-pathHigh" hint={optHelp("pathHigh")} span><span>{optHeader("pathHigh")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-pathLow" hint={optHelp("pathLow")} span><span>{optHeader("pathLow")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="rsi-win-col-pf" hint={optHelp("pf")} span><span>{optHeader("pf")}</span></Hinted></th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {FORWARD_HORIZONS.map((h) => (
                                              <tr key={h.label}>
                                                <td className="px-1 py-0.5 text-foreground font-bold">
                                                  {h.label}
                                                </td>
                                                <td
                                                  className={`text-center px-1 py-0.5 ${hitRateColor(
                                                    cat.summary.hitRate[h.label]
                                                  )}`}
                                                >
                                                  {pct(cat.summary.hitRate[h.label])}
                                                </td>
                                                <td
                                                  className={`text-center px-1 py-0.5 ${hitRateColor(
                                                    cat.summary.winRate[h.label]
                                                  )}`}
                                                >
                                                  {pct(cat.summary.winRate[h.label])}
                                                </td>
                                                <td
                                                  className={`text-center px-1 py-0.5 ${
                                                    cat.summary.avgReturn[h.label] >= 0
                                                      ? "text-green-400"
                                                      : "text-red-400"
                                                  }`}
                                                >
                                                  {pctSigned(
                                                    cat.summary.avgReturn[h.label]
                                                  )}
                                                </td>
                                                <td
                                                  className={`text-center px-1 py-0.5 ${
                                                    cat.summary.medianReturn[h.label] >= 0
                                                      ? "text-green-400"
                                                      : "text-red-400"
                                                  }`}
                                                >
                                                  {pctSigned(
                                                    cat.summary.medianReturn[h.label]
                                                  )}
                                                </td>
                                                <td className="text-center px-1 py-0.5 text-green-400">
                                                  {pctSigned(
                                                    cat.summary.avgPeak[h.label]
                                                  )}
                                                </td>
                                                <td className="text-center px-1 py-0.5 text-red-400">
                                                  {pctSigned(
                                                    cat.summary.avgTrough[h.label]
                                                  )}
                                                </td>
                                                <td
                                                  className={`text-center px-1 py-0.5 ${profitFactorColor(
                                                    cat.summary.profitFactor[h.label]
                                                  )}`}
                                                >
                                                  {cat.summary.profitFactor[h.label] >= 99
                                                    ? "∞"
                                                    : cat.summary.profitFactor[
                                                        h.label
                                                      ].toFixed(2)}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                        {isExpKey &&
                                        row.priceContext &&
                                        cat.profiles ? (
                                          <div className="mt-2">
                                            <HitConditionsPanel
                                              ticker={row.ticker}
                                              priceContext={row.priceContext}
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
