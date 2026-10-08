// Reconstructed from recovered-bundle/RSIRegimeOptimizer-DgnHrF3m.js on 2026-06-11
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
  createDateRange,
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
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
const buildBasketOhlc = buildBasketOhlcFn as any;
const getBasketOhlc = getBasketOhlcFn as any;
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { weeklyDownsample as resampleWeekly, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly as getDailyIndexFromWeeklyFn } from "@/lib/getDailyIndexFromWeekly";
const getDailyIndexFromWeekly = getDailyIndexFromWeeklyFn as any;
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
const fetchWorkbookSeriesForTicker = fetchWorkbookSeriesForTickerFn as any;
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import {
  e as evaluateSignals,
  E as EvaluatorResultPanel,
  H as HitConditionsPanel,
} from "@/components/EvaluatorPanel";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { Download, LineChart, Filter } from "lucide-react";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import * as React from "react";
import "@/lib/harsi";
import "@/lib/tva";
import { sendConfigToCharts, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// "Screen" re-runs the sweep on the current Optimize scope in the config's
// signal mode (the RSI kernel sweeps its fixed period/OS/OB grid and cannot
// take a single config) and records, per ticker, when the EXACT config last
// fired (cheap single-config RSI pass on the same series the kernel used) so
// the table can be filtered to names firing now. In-memory only.
type FiringInfo = {
  barsAgo: number | null;
  lastDate: string | null;
  signals: { date: string; direction: "up" | "down" }[];
};
type FiringFilter = "all" | "today" | "recent";
const MAX_HANDOFF_SIGNALS = 300;
function buildFiringInfo(sigs: { index: number; direction: string }[], dates: string[]): FiringInfo {
  const sorted = [...sigs].filter((s) => s.index >= 0 && s.index < dates.length).sort((a, b) => a.index - b.index);
  const last = sorted[sorted.length - 1];
  const dir = (d: string): "up" | "down" => (d === "buy" || d === "long" || d === "up" ? "up" : "down");
  return {
    barsAgo: last ? dates.length - 1 - last.index : null,
    lastDate: last ? dates[last.index] ?? null : null,
    signals: sorted.slice(-MAX_HANDOFF_SIGNALS).map((s) => ({ date: dates[s.index], direction: dir(s.direction) })).filter((s) => !!s.date),
  };
}
function firingMatches(info: FiringInfo | undefined, arrowToday: boolean, filter: FiringFilter, bars: number): boolean {
  if (filter === "all") return true;
  if (!info) return arrowToday; // no Screen data for this row → fall back to the Current Signal column
  if (info.barsAgo === null) return false;
  return filter === "today" ? info.barsAgo === 0 : info.barsAgo <= Math.max(0, bars);
}
function handoffFreq(f: string): "weekly" | "monthly" | undefined {
  return f.startsWith("weekly") ? "weekly" : f.startsWith("monthly") ? "monthly" : undefined;
}
const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);
const RSI_TRANSITIONS = ["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"];

/** Signal indices of ONE RSI config/category on an RSI series (mirrors handleEvaluate's detection). */
function detectRsiCategorySignals(rsiValues: (number | null)[], category: string, os: number, ob: number, startIdx: number): { index: number; direction: string }[] {
  const out: { index: number; direction: string }[] = [];
  const direction = RSI_CATEGORIES[category as keyof typeof RSI_CATEGORIES]?.direction ?? "buy";
  if (RSI_TRANSITIONS.includes(category)) {
    for (let d = startIdx + 1; d < rsiValues.length; d++) {
      const cur = rsiValues[d], prev = rsiValues[d - 1];
      if (cur === null || prev === null) continue;
      const fired =
        (category === "enter_oversold" && cur <= os && prev > os) ||
        (category === "exit_oversold" && cur > os && prev <= os) ||
        (category === "enter_overbought" && cur >= ob && prev < ob) ||
        (category === "exit_overbought" && cur < ob && prev >= ob);
      if (fired) out.push({ index: d, direction });
    }
  } else {
    let prevZone: string | null = null;
    for (let d = startIdx; d < rsiValues.length; d++) {
      const v = rsiValues[d];
      if (v === null) continue;
      const zone = classifyRSIZone(v, os, ob);
      if (prevZone !== null && zone !== prevZone && zone === category) out.push({ index: d, direction });
      prevZone = zone;
    }
  }
  return out;
}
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
} from "@/lib/rsiRegimeSweep";
import { createSweepPool } from "@/lib/sweepPool";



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

// ── Column filters (header popovers) ──────────────────────────────────────────
// Filter in DISPLAYED units: hit/avg fractions are shown ×100 as %; RSI is already 0–100.

const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);

/** Best config + its summary for a results row (same pick as the table cells). */
function rsiRowBest(row: RsiTickerResult) {
  const bestCfg = row.configs.reduce((a, b) => (a.bestScore > b.bestScore ? a : b), row.configs[0]);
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
    { key: "rsi", type: "num", label: "RSI", get: (r) => r.currentRSI },
    { key: "currentSignal", type: "cat", label: "Current Signal", get: (r) => r.currentSignal },
    { key: "bestConfig", type: "text", label: "Best Config", get: (r) => rsiRowBest(r).bestCfg?.configLabel ?? null },
    { key: "bestSignal", type: "cat", label: "Best Signal", get: (r) => r.bestCategory },
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `hit_${h.label}`, type: "num", label: `${returnMode === "band" ? "Band" : "Hit"} ${h.label} %`,
      get: (r) => {
        const s = sum(r);
        if (!s) return null;
        return pct100(returnMode === "band" ? (s as any).bandHitRate?.[h.label] ?? (s.hitRate as Record<string, number>)[h.label] : (s.hitRate as Record<string, number>)[h.label]);
      },
    })),
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `avg_${h.label}`, type: "num", label: `Avg ${h.label} %`, get: (r) => pct100((sum(r)?.avgReturn as Record<string, number> | undefined)?.[h.label]),
    })),
    ...hz.map((h): FilterColumn<RsiTickerResult> => ({
      key: `pf_${h.label}`, type: "num", label: `PF ${h.label}`, get: (r) => (sum(r)?.profitFactor as Record<string, number> | undefined)?.[h.label] ?? null,
    })),
    { key: "score", type: "num", label: "Score", get: (r) => r.bestScore },
  ];
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function RSIRegimeOptimizer() {
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [returnMode, setReturnMode] = useState("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.05);
  const [bandMax, setBandMax] = useState(0.1);
  const [signalMode, setSignalMode] = useState("zone");
  const [runMode, setRunMode] = useState("single");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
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
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedConfigs, setExpandedConfigs] = useState<Set<string>>(new Set());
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
  const [datePreset, setDatePreset] = useState("10y");
  const [dateRange, setDateRange] = useState(() => (createDateRange as any)());
  const scoreWeights = useMemo(() => (getScoreWeights as any)(rankBy), [rankBy]);
  const cancelRef = useRef(false);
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
  const universeTicks = classFilter.filteredTickers;
  const { frequency, setFrequency, frequencyUI } = useFrequency("rsiregime", "daily", running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs.
    runMode === "pair" || runMode === "pairCombo" ? ["daily"] : undefined);
  const resampleMode = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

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

  const handleRunOptimizer = useCallback(async () => {
    // Screen-this-config: a pending spec forces THIS run's signal mode to the
    // config's category family and records per-ticker firing info; a normal
    // run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    const runSignalMode = screen ? (RSI_TRANSITIONS.includes(screen.category) ? "transition" : "zone") : signalMode;
    setRunning(true);
    setResults([]);
    cancelRef.current = false;

    const dates = await getDates();
    let tickers: any[];

    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
        setRunning(false);
        return;
      }
      tickers = [{ ticker: `${pairTickerA}/${pairTickerB}`, name: `${pairTickerA}/${pairTickerB}` }];
    } else if (runMode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) {
        setRunning(false);
        return;
      }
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
        if (basketTickers.length === 0) {
          setRunning(false);
          return;
        }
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

    if (tickers.length === 0) {
      setRunning(false);
      return;
    }

    setProgress({ current: 0, total: tickers.length });
    const combinedBasket =
      runMode === "basket" && basketMode === "combined"
        ? buildBasketOhlc(basketTickers, baskets)
        : null;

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
        let globalIndices: number[], prices: number[];

        if (runMode === "pair" || runMode === "pairCombo") {
          const legA = runMode === "pairCombo" ? ticker.pairA : pairTickerA;
          const legB = runMode === "pairCombo" ? ticker.pairB : pairTickerB;
          const ratio = await getYahooPairsRatio(legA, legB, dates);
          if (!ratio || ratio.indices.length < 252) return;
          const filteredIdx: number[] = [];
          const filteredPrices: number[] = [];
          for (let k = 0; k < ratio.indices.length; k++) {
            const d = dates[ratio.indices[k]] || "";
            if (d >= dateRange.start && d <= dateRange.end) {
              filteredIdx.push(ratio.indices[k]);
              filteredPrices.push(ratio.prices[k]);
            }
          }
          if (filteredIdx.length < 252) return;
          globalIndices = filteredIdx;
          prices = filteredPrices;
        } else if (combinedBasket) {
          const bar = await getBasketOhlc(combinedBasket, dateRange);
          if (!bar || (bar as any).closes.length < 252) return;
          const dateMap = new Map<string, number>();
          for (let x = 0; x < dates.length; x++) dateMap.set(dates[x], x);
          globalIndices = [];
          prices = [];
          for (let x = 0; x < (bar as any).priceDates.length; x++) {
            const idx = dateMap.get((bar as any).priceDates[x]) ?? -1;
            if (idx >= 0) {
              globalIndices.push(idx);
              prices.push((bar as any).closes[x]);
            }
          }
          if (globalIndices.length < 252) return;
        } else {
          globalIndices = [];
          prices = [];
          const dateMap = new Map<string, number>();
          for (let m = 0; m < dates.length; m++) dateMap.set(dates[m], m);

          if (inputSelection.kind === "workbook") {
            const series = await fetchWorkbookSeriesForTicker(ticker.ticker, inputSelection, {
              dateRange,
            });
            if (!series || (series as any).closes.length < 252) return;
            for (let x = 0; x < (series as any).closes.length; x++) {
              const idx = dateMap.get((series as any).priceDates[x] ?? "");
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push((series as any).closes[x]);
              }
            }
          } else {
            const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker.ticker), priceVariantOf(inputSelection));
            if (!raw || (raw as any).adjCloses.length < 252) return;
            const filtered = (filterByDateRange as any)(raw, dateRange);
            if (!filtered || filtered.adjCloses.length < 252) return;
            const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
            for (let j = 0; j < filtered.adjCloses.length; j++) {
              const idx = dateMap.get(filteredDates[j]);
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push(filtered.adjCloses[j]);
              }
            }
          }
          if (globalIndices.length < 252) return;
        }

        const tickerDates = globalIndices.map((idx) => dates[idx] || "");
        const freqForCalc =
          runMode === "pair" || runMode === "pairCombo" ? "daily" : (frequency as string);
        const freqForResample =
          runMode === "pair" || runMode === "pairCombo" ? "daily" : resampleMode;
        const weekly = (resampleWeekly as any)(
          { dates: tickerDates, closes: prices, adjCloses: prices },
          freqForResample
        ) as any;
        const rawPrices = prices;
        let weeklyExpanded: (number | null)[] | null = null;
        let computePrices: number[];
        if (freqForCalc.endsWith("_on_daily")) {
          // weeklyDownsamplePrices, NOT the OHLCV downsampler: this needs the
          // { prices, weekIndex } shape (the old call produced garbage and W/D
          // silently yielded zero signals).
          weeklyExpanded = weeklyDownsamplePrices(prices, tickerDates, freqForCalc === "monthly_on_daily" ? "monthly" : undefined) as any;
          computePrices = prices;
        } else {
          computePrices = (weekly as any).closes as number[];
        }
        const minLen = freqForResample === "weekly" ? 52 : freqForResample === "monthly" ? 24 : 252;
        if (
          (freqForCalc.endsWith("_on_daily") ? prices.length : computePrices.length) < minLen
        )
          return;

        const payload: RsiSweepPayload = {
          prices, computePrices, weeklyExpanded, weekly,
          freqForCalc, freqForResample: freqForResample as string,
          signalMode: runSignalMode, returnMode, bandMin, bandMax, targetReturn,
        };
        const sweep = await sweepPool.run<RsiSweepResult>(
          { type: "run", payload },
          () => runRsiRegimeSweep(payload),
        );
        if (!sweep) return;
        const { configs, bestConfig, currentSignal } = sweep;
        if (screen) {
          // Exact-config RSI pass on the same series the kernel used → last-fired bar + dated entries.
          let rsiValues: (number | null)[];
          let barDates: string[];
          if (freqForCalc.endsWith("_on_daily") && weeklyExpanded) {
            const wRsi = computeRSI((weeklyExpanded as any).prices, screen.period);
            rsiValues = (expandWeeklyToDaily(
              wRsi.map((v: number | null) => (v === null ? NaN : v)),
              (weeklyExpanded as any).weekIndex,
              prices.length,
            ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
            barDates = tickerDates;
          } else {
            rsiValues = computeRSI(computePrices, screen.period);
            barDates = freqForResample === "daily" ? tickerDates : ((weekly as any).dates as string[]) ?? tickerDates;
          }
          const sigs = detectRsiCategorySignals(rsiValues, screen.category, screen.os, screen.ob, screen.period + 126);
          firingMap.set(ticker.ticker, buildFiringInfo(sigs, barDates));
        }

        const priceContext = {
          prices: rawPrices,
          highs: rawPrices.slice(),
          lows: rawPrices.slice(),
          volumes: null,
          dates: globalIndices.map((idx) => dates[idx] || ""),
          globalIndices: globalIndices.slice(),
          benchmarkPrices: null,
          mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
          pairLegA:
            runMode === "pairCombo"
              ? ticker.pairA
              : runMode === "pair"
              ? pairTickerA
              : undefined,
          pairLegB:
            runMode === "pairCombo"
              ? ticker.pairB
              : runMode === "pair"
              ? pairTickerB
              : undefined,
        };

        slots[i] = {
          ticker: ticker.ticker,
          name: ticker.name,
          configs,
          bestCategory:
            RSI_CATEGORIES[bestConfig.bestCategory as keyof typeof RSI_CATEGORIES]?.label ??
            bestConfig.bestCategory,
          bestScore: bestConfig.bestScore,
          currentSignal,
          currentRSI: sweep.currentRSI,
          priceContext,
        };
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickers.length });
        if (completed % 5 === 0 || completed === tickers.length) {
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

    flush();
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) persistResults(slots.filter(Boolean) as any);
    if (screen) setScreenFiring(new Map(firingMap));
    setRunning(false);
  }, [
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
    setEvalPriceContext(null);
    try {
      const dates = await getDates();
      let prices: number[], globalIndices: number[];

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
          if (inputSelection.kind === "workbook") {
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
        if (inputSelection.kind === "workbook") {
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
      const startIdx = evalRsiPeriod + 126;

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
      const evalRes = evaluateSignals(
        prices,
        tickerDates,
        signalIndices,
        evalSide,
        targetReturn,
        minHold,
        undefined,
        "3M"
      );
      setEvalResult(evalRes);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices,
        highs: prices.slice(),
        lows: prices.slice(),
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
    }),
    [
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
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
        state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily"
      )
        setFrequency(state.frequency);
      else if (state.timeframe === "weekly") setFrequency("weekly");
      if (state.inputSelection && typeof state.inputSelection === "object") {
        const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (state.colFilters !== undefined) cfResults.setAll(state.colFilters);
    },
    [setFrequency, setInputSelection, cfResults.setAll]
  );

  useWorkspaceTab("rsi-regime-optimizer", getWorkspaceState, restoreWorkspaceState);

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
            let bestScore = -Infinity;
            let bestCat = cfg.categories[0];
            for (const cat of cfg.categories) {
              const dir =
                RSI_CATEGORIES[cat.category as keyof typeof RSI_CATEGORIES]?.direction ?? "buy";
              const score = (pickBestByRankMode as any)(cat.summary, cat.composite.score, dir, scoreWeights);
              if (score > bestScore) {
                bestScore = score;
                bestCat = cat;
              }
            }
            return { ...cfg, bestScore, bestCategory: bestCat.category };
          }),
        }))
        .map((r) => {
          const best = r.configs.reduce(
            (a, b) => (a.bestScore > b.bestScore ? a : b),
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
      (a, b) => (a.bestScore > b.bestScore ? a : b),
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
        (a, b) => (a.bestScore > b.bestScore ? a : b),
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
    if (signal.includes("Oversold")) return "bg-emerald-600/20 text-emerald-400 border-emerald-600/30";
    if (signal.includes("Neutral Low")) return "bg-green-600/20 text-green-400 border-green-600/30";
    if (signal.includes("Neutral High")) return "bg-orange-600/20 text-orange-400 border-orange-600/30";
    if (signal.includes("Overbought")) return "bg-red-600/20 text-red-400 border-red-600/30";
    if (signal.includes("Neutral")) return "bg-yellow-600/20 text-yellow-400 border-yellow-600/30";
    if (signal.includes("→")) return "bg-blue-600/20 text-blue-400 border-blue-600/30";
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
          <button
            data-testid="rsi-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "optimize"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("optimize")}
          >
            Optimize
          </button>
          <button
            data-testid="rsi-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "evaluate"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("evaluate")}
          >
            Evaluate
          </button>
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
              <button
                key={p.value}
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
              </button>
            ))}
          </div>
          <DateInput
            data-testid="rsi-date-start"
            value={dateRange.start}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, start: v });
            }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          />
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <DateInput
            data-testid="rsi-date-end"
            value={dateRange.end}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, end: v });
            }}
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
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Mode
                </label>
                <div className="flex gap-px">
                  <button
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "single"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("single")}
                  >
                    Single
                  </button>
                  <button
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "pair"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("pair")}
                  >
                    Pair
                  </button>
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
                      onChange={setInputSelection}
                      family="rsi_regime"
                      label=""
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
                  <button
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "long"
                        ? "bg-emerald-600 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button>
                  <button
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "short"
                        ? "bg-red-600 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button>
                </div>
              </div>

              {/* Signal Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Signal Mode
                </label>
                <select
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
                </select>
              </div>

              {/* RSI Length */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  RSI Length
                </label>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={evalRsiPeriod}
                  onChange={(e) => setEvalRsiPeriod(parseInt(e.target.value) || 14)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                />
              </div>

              {/* OS */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  OS
                </label>
                <input
                  type="number"
                  min={1}
                  max={49}
                  value={evalOsLevel}
                  onChange={(e) => setEvalOsLevel(parseInt(e.target.value) || 30)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]"
                />
              </div>

              {/* OB */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  OB
                </label>
                <input
                  type="number"
                  min={51}
                  max={99}
                  value={evalObLevel}
                  onChange={(e) => setEvalObLevel(parseInt(e.target.value) || 70)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[55px]"
                />
              </div>

              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Target %
                </label>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                />
              </div>

              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Hold
                </label>
                <input
                  type="number"
                  min={0}
                  value={minHold}
                  onChange={(e) => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                />
              </div>

              {/* Evaluate button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {" "}
                </label>
                <button
                  data-testid="rsi-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
                  disabled={evaluating}
                >
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button>
              </div>
            </div>
          </div>

          {/* Evaluate results */}
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {evalResult && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={!evalPlotTicker || evalPlotStale}
                  onClick={plotEvalOnCharts}
                  title={!evalPlotTicker ? "Combined baskets have no chartable series" : evalPlotStale ? EVAL_STALE_TITLE : PLOT_TITLE}
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> Plot on Charts
                </button>
              </div>
            )}
            <EvaluatorResultPanel
              result={evalResult}
              loading={evaluating}
              setupLabel={evalSetupLabel}
              tickerLabel={evalTickerLabel}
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
          <PresetBar kind="rsi-regime" captureInputs={captureForPreset} applyInputs={restoreWorkspaceState} />

          {/* Optimize toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              {/* Title */}
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-foreground tracking-tight">RSI Regime</h2>
                  {isFiltered && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-400 border border-red-600/30">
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
                <div className="flex gap-px">
                  {["zone", "transition"].map((m) => (
                    <button
                      key={m}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        signalMode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setSignalMode(m)}
                      disabled={running}
                    >
                      {m === "zone" ? "Zone Entry" : "Transition"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Run Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Mode
                </label>
                <div className="flex gap-px">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((m) => (
                    <button
                      key={m}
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
                    </button>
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
                  />
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket Run Mode
                    </label>
                    <div
                      className="flex gap-px"
                      data-testid="rsi-basket-mode"
                    >
                      {["stocks", "combined"].map((m) => (
                        <button
                          key={m}
                          data-testid={`rsi-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                            basketMode === m
                              ? "bg-primary text-primary-foreground"
                              : "bg-background text-muted-foreground hover:text-foreground border border-border"
                          }`}
                          onClick={() => setBasketMode(m)}
                          disabled={running}
                          title={
                            m === "stocks"
                              ? "Run optimizer on each basket constituent separately"
                              : "Run optimizer on a single synthetic series using the basket's weighting scheme"
                          }
                        >
                          {m === "stocks" ? "Stock by Stock" : "Combined"}
                        </button>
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
                </div>
              )}

              {/* Single ticker controls */}
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Ticker
                    </label>
                    <select
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 min-w-[80px]"
                      value={selectedTicker}
                      onChange={(e) => setSelectedTicker(e.target.value)}
                      disabled={running}
                    >
                      {filteredByUniverse.map((t) => (
                        <option key={t.ticker} value={t.ticker}>
                          {t.ticker}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Input Series
                    </label>
                    <InputSeriesPicker
                      value={inputSelection}
                      onChange={setInputSelection}
                      family="rsi_regime"
                      label=""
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
                    <button
                      key={m}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        returnMode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setReturnMode(m)}
                      disabled={running}
                    >
                      {m === "threshold" ? "Threshold" : "Band"}
                    </button>
                  ))}
                </div>
              </div>

              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Target
                  </label>
                  <select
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
                  </select>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Band
                    </label>
                    <select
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
                    </select>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Min %
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMin * 100)}
                      onChange={(e) => setBandMin(Number(e.target.value) / 100)}
                      disabled={running}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Max %
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMax * 100)}
                      onChange={(e) => setBandMax(Number(e.target.value) / 100)}
                      disabled={running}
                    />
                  </div>
                </>
              )}

              {/* Run/Cancel button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {" "}
                </label>
                {running ? (
                  <button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-500"
                    onClick={() => {
                      cancelRef.current = true;
                    }}
                  >
                    Cancel ({progress.current}/{progress.total})
                  </button>
                ) : (
                  <button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={handleRunOptimizer}
                    data-testid="rsi-run"
                  >
                    Run Optimizer
                  </button>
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

            {sortedResults.length > 0 && (
              <div>
                {/* Results header */}
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {displayRows.length}{displayRows.length !== sortedResults.length ? ` of ${sortedResults.length}` : ""} tickers — RSI {signalMode} —{" "}
                    {returnMode === "band"
                      ? `band ${pct(bandMin)}–${pct(bandMax)}`
                      : `target ${pct(targetReturn)}`}
                  </h3>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-1 mr-2" title="Firing now — Screen this config computes when each name last fired the exact config; without it the transition arrows in Current Signal are used">
                      <Filter className="w-3 h-3 text-muted-foreground" />
                      <select
                        data-testid="eval-firing-filter"
                        value={firingFilter}
                        onChange={(e) => setFiringFilter(e.target.value as FiringFilter)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        <option value="all">All</option>
                        <option value="today">Fires today</option>
                        <option value="recent">Fired within N bars</option>
                      </select>
                      {firingFilter === "recent" && (
                        <input
                          type="number" min={0} max={252}
                          data-testid="eval-firing-bars"
                          value={firingBars}
                          onChange={(e) => setFiringBars(Math.max(0, Math.min(252, parseInt(e.target.value) || 0)))}
                          className="h-6 w-12 text-[10px] font-mono bg-background border border-border rounded px-1"
                        />
                      )}
                      {screenLabel && (
                        <span data-testid="screen-config-label" className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/30">
                          Screen: {screenLabel}
                        </span>
                      )}
                    </div>
                    {["score", "rsi", "signal", "ticker"].map((s) => (
                      <button
                        key={s}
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
                      </button>
                    ))}
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">
                        RANK BY
                      </label>
                      <select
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
                      </select>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 text-[11px]"
                      onClick={handleExportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button>
                  </div>
                </div>

                {/* Results table */}
                <ColumnFilterBar cf={cfResults} shown={displayRows.length} total={sortedResults.length} className="mb-1" />
                <div className="overflow-x-auto border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead>
                      <tr className="bg-card text-muted-foreground">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-10 border-r border-border">
                          <SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="ticker" rows={sortedResults} />} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold">
                          <SortHeader label="RSI" columnKey="rsi" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="rsi" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold">
                          <SortHeader label="Current Signal" columnKey="currentSignal" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="currentSignal" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold">
                          <SortHeader label="Best Config" columnKey="bestConfig" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="bestConfig" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-center px-2 py-1 font-bold">
                          <SortHeader label="Best Signal" columnKey="bestSignal" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="bestSignal" rows={sortedResults} />} align="center" />
                        </th>
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={h.label} className="text-center px-2 py-1 font-bold">
                            <SortHeader
                              label={`${returnMode === "band" ? "Band" : "Hit"} ${h.label}`}
                              columnKey={`hit_${h.label}`}
                              sort={sort}
                              filter={<ColumnFilterButton cf={cfResults} columnKey={`hit_${h.label}`} rows={sortedResults} />}
                              align="center"
                            />
                          </th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={`avg-${h.label}`} className="text-center px-2 py-1 font-bold">
                            <SortHeader label={`Avg ${h.label}`} columnKey={`avg_${h.label}`} sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey={`avg_${h.label}`} rows={sortedResults} />} align="center" />
                          </th>
                        ))}
                        {FORWARD_HORIZONS.filter((_, i) => i >= 2).map((h) => (
                          <th key={`pf-${h.label}`} className="text-center px-2 py-1 font-bold">
                            <SortHeader label={`PF ${h.label}`} columnKey={`pf_${h.label}`} sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey={`pf_${h.label}`} rows={sortedResults} />} align="center" />
                          </th>
                        ))}
                        <th className="text-center px-2 py-1 font-bold">
                          <SortHeader label="Score" columnKey="score" sort={sort} filter={<ColumnFilterButton cf={cfResults} columnKey="score" rows={sortedResults} />} align="center" />
                        </th>
                        <th className="text-left px-2 py-1 font-bold">Actions</th>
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
                          (a, b) => (a.bestScore > b.bestScore ? a : b),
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
                              isExpanded ? "bg-primary/10" : "hover:bg-white/5"
                            } cursor-pointer`}
                            onClick={() =>
                              setExpandedTicker(isExpanded ? null : row.ticker)
                            }
                          >
                            <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border">
                              {row.ticker}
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
                                    <button
                                      type="button"
                                      data-testid={`plot-on-charts-row-${row.ticker}`}
                                      disabled={!plottable || !bestCfg}
                                      onClick={() => plotRowOnCharts(row.ticker, bestCfg)}
                                      title={plottable ? PLOT_TITLE : "Combined baskets have no chartable series"}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><LineChart className="w-3 h-3" /> Plot</button>
                                    <button
                                      type="button"
                                      data-testid={`screen-config-row-${row.ticker}`}
                                      disabled={running || !bestCfg}
                                      onClick={() => screenConfig(bestCfg)}
                                      title={SCREEN_TITLE}
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><Filter className="w-3 h-3" /> Screen</button>
                                    {firing && (
                                      <span className="text-[9px] font-mono text-muted-foreground" title={firing.lastDate ? `Last fired ${firing.lastDate}` : "Never fired"}>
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
                                            <button
                                              type="button"
                                              onClick={() =>
                                                toggleExpandedConfig(expandKey)
                                              }
                                              className={`ml-auto px-1.5 py-0.5 rounded text-[8px] font-bold border ${
                                                isExpKey
                                                  ? "bg-violet-500/25 text-violet-200 border-violet-400/40"
                                                  : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"
                                              }`}
                                              title="Profile what other indicators looked like at hit-bars vs miss-bars"
                                            >
                                              {isExpKey ? "▾" : "▸"} Hit Conditions
                                            </button>
                                          ) : null}
                                        </div>
                                        <table className="w-full text-[9px] font-mono">
                                          <thead>
                                            <tr className="text-muted-foreground">
                                              <th className="text-left px-1 py-0.5">Hz</th>
                                              <th className="text-center px-1 py-0.5">Hit</th>
                                              <th className="text-center px-1 py-0.5">Win</th>
                                              <th className="text-center px-1 py-0.5">Avg</th>
                                              <th className="text-center px-1 py-0.5">Med</th>
                                              <th className="text-center px-1 py-0.5">Peak</th>
                                              <th className="text-center px-1 py-0.5">Trough</th>
                                              <th className="text-center px-1 py-0.5">PF</th>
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
