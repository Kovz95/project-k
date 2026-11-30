// Reconstructed from recovered-bundle/DualMAOptimizer-Cbga92QD.js on 2026-06-11
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { getTickers, getDates } from "@/lib/dataService";
import type { TickerMeta } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { computeMA, MA_TYPES } from "@/lib/movingAverages";
import type { MAType } from "@/lib/movingAverages";
import { filterByDateRange, resampleWeekly, createDateRange, getWorkbookSeries, isBasketTicker } from "@/lib/optimizerInputSeries";
import { defaultInputSelection } from "@/lib/optimizerInputSeries";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";

import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { loadDualMaSeries, dualMaScreenRow, resampleDualMaSeries } from "@/lib/dualMaEngine";
import { inputMetricOf, isMetricInput, loadSignalSeries, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertPresetKey } from "@/lib/alerts";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { B as BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import CartesianGrid from "@/components/CartesianGrid";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { Button } from "@/components/ui/button";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/dualMaOptimizer";
import { DUALMA_COL, DUALMA_PLOT_ROW, DUALMA_SCREEN_ROW, DUALMA_PLOT_EVAL, DUALMA_PLOT_SCREEN } from "@/lib/hints/dualMaOptimizer";
import type { Hint } from "@/lib/hints/types";
import { Switch } from "@/components/ui/switch";
import { Download, LineChart as LineChartIcon, Filter } from "lucide-react";
import * as React from "react";
import { sendConfigToCharts, toChartMaType, type HandoffIndicator, type HandoffFreq } from "@/lib/chartIndicatorHandoff";
import { yieldMain } from "@/lib/yieldMain";
import {
  ResponsiveContainer,
  LineChart,
  XAxis,
  YAxis,
  Tooltip,
  Line,
} from "recharts";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useChartTheme, themed, guardLine } from "@/lib/chartTheme";
// Grid-search kernel + types now live in lib/dualMaSweep.ts, shared with
// workers/dualMaSweep.worker.ts.
import {
  SLOPE_METHODS,
  GRID_CONFIGS,
  countGridCombos,
  computeSlopeSignal,
  buyHoldReturn,
  calcStats,
  runBacktest,
  barsPerYearFor,
  runGridSearch,
  runDualMaSweep,
  paramsLabel,
  type DualMAParams,
  type TradeRecord,
  type BacktestStats,
  type BacktestResult,
  type ParamResult,
  type TickerResult,
  type GridConfig,
} from "@/lib/dualMaSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";

// ── Default state ──

const DEFAULT_CFG = {
  biasMAType: "EMA",
  biasLen: 50,
  triggerMAType: "WMA",
  triggerLen: 20,
  slopeMethod: "diff",
  slopeLookback: 5,
  slopeMinPct: 0.001,
  allowShort: true,
  gridSize: "quick",
  topK: 10,
  mode: "single",
};

// ── Research → Charts / Screen (docs §8.2/§8.3, Phase 2b) ──

const miniBtnCls = "inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] font-mono hover:bg-muted/50 disabled:opacity-40 disabled:cursor-not-allowed";
const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";

const handoffFreqOf = (f: string): HandoffFreq =>
  f === "weekly" || f === "weekly_on_daily" ? "weekly" : f === "monthly" || f === "monthly_on_daily" ? "monthly" : "chart";

/** Only plain symbols reach Charts with indicators — no A/B pairs, no BASKET: synthetics. */
const plottable = (t: string | undefined | null): t is string => !!t && !t.includes("/") && !isBasketTicker(t);
/** Plot opens the Charts research view — a ticker's price or a pair's A/B ratio; combined baskets have no chartable series. */
const plotOk = (t: string | undefined | null): t is string => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);

/** Bias MA + trigger MA lines — the two series the DualMA rule is read off. */
function dualMaHandoff(p: DualMAParams, frequency: string): { indicators: HandoffIndicator[]; label: string } {
  const freq = handoffFreqOf(frequency);
  const indicators: HandoffIndicator[] = [];
  const push = (type: string, period: number) => {
    const k = toChartMaType(type);
    if (k && period > 0 && !indicators.some((d) => d.kind === "ma" && d.maType === k && d.period === period)) indicators.push({ kind: "ma", maType: k, period, freq });
  };
  push(p.biasMAType, p.biasLen);
  push(p.triggerMAType, p.triggerLen);
  return { indicators, label: `DualMA ${p.biasMAType} ${p.biasLen} bias × ${p.triggerMAType} ${p.triggerLen} trigger` };
}

/** One fixed config evaluated on one ticker of the screen scope. */
interface ScreenRow {
  ticker: string;
  name: string;
  stats: BacktestStats;
  /** Most recent entry of the rule (null = never entered). */
  lastEntry: { side: "long" | "short"; date: string; barsAgo: number } | null;
  /** Position the rule holds on the last bar. */
  inPosition: "long" | "short" | null;
}

type FiringFilter = "all" | "today" | "within";

// ── Column filters (header funnels) — filter in the units the cells show ──

const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);
const statCols = <T,>(stats: (r: T) => BacktestStats | undefined): FilterColumn<T>[] => [
  { key: "nTrades", type: "num", label: optFilterLabel("trades"), get: (r) => stats(r)?.nTrades },
  { key: "hitRate", type: "num", label: optFilterLabel("winRate"), get: (r) => pct100(stats(r)?.hitRate) },
  { key: "meanRet", type: "num", label: optFilterLabel("avgTrade"), get: (r) => pct100(stats(r)?.meanRet) },
  { key: "sharpe", type: "num", label: "Sharpe", get: (r) => stats(r)?.sharpe },
  { key: "profitFactor", type: "num", label: optFilterLabel("pf"), get: (r) => stats(r)?.profitFactor },
  { key: "maxDD", type: "num", label: optFilterLabel("maxDD"), get: (r) => pct100(stats(r)?.maxDD) },
  { key: "totalReturn", type: "num", label: optFilterLabel("totalReturn"), get: (r) => pct100(stats(r)?.totalReturn) },
];
const RESULT_COLUMNS: FilterColumn<TickerResult>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "bestParams", type: "text", label: "Best params", get: (r) => (r.topK[0] ? paramsLabel(r.topK[0].params) : null) },
  ...statCols<TickerResult>((r) => r.topK[0]?.stats),
  {
    key: "vsBH", type: "num", label: optFilterLabel("vsBH"),
    get: (r) => { const s = r.topK[0]?.stats; return s ? pct100(s.totalReturn - s.buyHoldReturn) : null; },
  },
];
type TopKRow = ParamResult & { idx: number };
const TOPK_COLUMNS: FilterColumn<TopKRow>[] = [
  { key: "params", type: "text", label: "Params", get: (r) => paramsLabel(r.params) },
  ...statCols<TopKRow>((r) => r.stats),
];
type TradeRow = TradeRecord & { idx: number };
const TRADE_COLUMNS: FilterColumn<TradeRow>[] = [
  { key: "side", type: "cat", label: "Long / short", get: (t) => t.side },
  { key: "entryIdx", type: "num", label: "Entry bar #", get: (t) => t.entryIdx },
  { key: "exitIdx", type: "num", label: "Exit bar #", get: (t) => t.exitIdx },
  { key: "bars", type: "num", label: "Bars held", get: (t) => t.bars },
  { key: "entryPrice", type: "num", label: "Entry price", get: (t) => t.entryPrice },
  { key: "exitPrice", type: "num", label: "Exit price", get: (t) => t.exitPrice },
  { key: "ret", type: "num", label: "Trade return %", get: (t) => pct100(t.ret) },
];
const SCREEN_COLUMNS: FilterColumn<ScreenRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "lastEntry", type: "date", label: "Last entry", get: (r) => r.lastEntry?.date },
  { key: "lastSide", type: "cat", label: "Last side", get: (r) => r.lastEntry?.side },
  { key: "barsAgo", type: "num", label: "Bars since entry", get: (r) => r.lastEntry?.barsAgo },
  { key: "position", type: "cat", label: "Position now", get: (r) => r.inPosition ?? "flat" },
  ...statCols<ScreenRow>((r) => r.stats).filter((c) => c.key === "nTrades" || c.key === "hitRate" || c.key === "sharpe" || c.key === "totalReturn"),
];

/** Header label + funnel (module-level so the popover survives re-renders). */
function FH<T>({ label, cf, k, rows, hint }: { label: React.ReactNode; cf: ColumnFilters<T>; k: string; rows: T[]; hint?: Hint | string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {hint ? <Hinted id={`dualma-col-${k}`} hint={hint} span><span>{label}</span></Hinted> : label}
      <ColumnFilterButton cf={cf} columnKey={k} rows={rows} />
    </span>
  );
}

// ── Formatters ──

function fmtNum(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "–" : v.toFixed(2);
}

function fmtPct(v: number | null | undefined, decimals = 1): string {
  return v == null || !Number.isFinite(v) ? "–" : (v * 100).toFixed(decimals) + "%";
}

function fmtPctSigned(v: number | null | undefined, decimals = 1): string {
  if (v == null || !Number.isFinite(v)) return "–";
  const s = (v * 100).toFixed(decimals) + "%";
  return v >= 0 ? "+" + s : s;
}

function sharpeColor(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v)
    ? "text-muted-foreground"
    : v >= 1 ? "text-emerald-400" : v >= 0.5 ? "text-green-400" : v >= 0 ? "text-yellow-400" : "text-red-400";
}

function signedColor(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v)
    ? "text-muted-foreground"
    : v >= 0 ? "text-green-400" : "text-red-400";
}

function drawdownColor(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v)
    ? "text-muted-foreground"
    : v >= -0.05 ? "text-green-400" : v >= -0.15 ? "text-yellow-400" : "text-red-400";
}

// ── Main component ──

export default function DualMAOptimizer() {
  const ct = useChartTheme();
  const ctDark = ct.theme === "dark";
  const [tickers, setTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = useState("stocks");
  const { baskets } = useBaskets();
  const tickerSetRef = useRef(false);
  const [inputSelection, setInputSelection] = usePersistedState("dual-ma-input-selection", defaultInputSelection);
  const [savedCfg, setSavedCfg] = usePersistedState("dualma:cfg", DEFAULT_CFG);
  const [mode, setMode] = useState<string>(savedCfg.mode ?? "single");
  const [gridSize, setGridSize] = useState<string>(savedCfg.gridSize ?? "quick");
  const [topK] = useState<number>(savedCfg.topK ?? 10);
  const cfgRef = savedCfg;
  const [biasMAType, setBiasMAType] = useState<string>(savedCfg.biasMAType ?? "EMA");
  const [biasLen, setBiasLen] = useState<number>(savedCfg.biasLen ?? (cfgRef as any).emaLen ?? 50);
  const [triggerMAType, setTriggerMAType] = useState<string>(savedCfg.triggerMAType ?? "WMA");
  const [triggerLen, setTriggerLen] = useState<number>(savedCfg.triggerLen ?? (cfgRef as any).wmaLen ?? 20);
  const [slopeMethod, setSlopeMethod] = useState<string>(savedCfg.slopeMethod ?? "diff");
  const [slopeLookback, setSlopeLookback] = useState<number>(savedCfg.slopeLookback ?? 5);
  const [slopeMinPct, setSlopeMinPct] = useState<number>(savedCfg.slopeMinPct ?? 0.001);
  const [allowShort, setAllowShort] = useState<boolean>(savedCfg.allowShort ?? true);
  const [evalTicker, setEvalTicker] = useState("");
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<TickerResult>("dualma:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as TickerResult[]);
  const [evalResult, setEvalResult] = usePersistedState<BacktestResult | null>("dualma:evalResult", null);
  // Ticker + dated entries of the last Evaluate run (the BacktestResult only
  // carries bar indices) — what "Plot" sends to Charts as entry markers.
  const [evalEntries, setEvalEntries] = usePersistedState<{ ticker: string; entries: { date: string; side: "long" | "short" }[] } | null>("dualma:evalEntries", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  // "Screen this config": the fixed config run across the optimize scope.
  const { results: screenRows, setResults: setScreenRows, persistResults: persistScreenRows } =
    useRunResultsState<ScreenRow>("dualma:screenRows", (r) => r);
  const [screenCfg, setScreenCfg] = usePersistedState<{ params: DualMAParams; scope: string; frequency: string } | null>("dualma:screenCfg", null);
  const [screening, setScreening] = useState(false);
  const [screenProgress, setScreenProgress] = useState({ current: 0, total: 0 });
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("within");
  const [firingBars, setFiringBars] = useState(5);
  const screenCancelRef = useRef(false);
  const [activeTab, setActiveTab] = useState("optimize");
  const [running, setRunning] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState("sharpe");
  const [sortAsc, setSortAsc] = useState(false);
  // Column filters (header funnels) — one per table; only the small filter
  // objects persist (sessionStorage + workspace tab), never the result rows.
  const cfResults = useColumnFilters(RESULT_COLUMNS, { persistKey: "dualma-opt-results" });
  const cfTopK = useColumnFilters(TOPK_COLUMNS, { persistKey: "dualma-opt-topk" });
  const cfTrades = useColumnFilters(TRADE_COLUMNS, { persistKey: "dualma-opt-trades" });
  const cfScreen = useColumnFilters(SCREEN_COLUMNS, { persistKey: "dualma-opt-screen" });
  const [dateRange] = useState(() => createDateRange());
  const cancelRef = useRef(false);
  // Run token (docs/metric-expansion-plan.md M5): bumped on a metric switch so an in-flight
  // run / evaluate / screen drops its results instead of landing them under the new input.
  const runTokenRef = useRef(0);
  const { universeTickers, isFiltered } = useUniverse();
  const filteredTickers = useMemo(
    () => (universeTickers ? tickers.filter(t => universeTickers.has(t.ticker)) : tickers),
    [tickers, universeTickers]
  );
  const classFilter = useOptimizerClassFilter(filteredTickers, mode === "universe", "dualma-clf");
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
  const pairComboPicker = usePairComboPicker(filteredTickers.map(t => t.ticker), mode === "pairCombo", "dualma-pc");
  const { frequency, setFrequency, frequencyUI } = useFrequency("dualma", "daily", running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs.
    // W/D and M/D ran on plain weekly / monthly bars (= W, M), so only D/W/M are offered (B11).
    mode === "pair" || mode === "pairCombo" ? ["daily"] : ["daily", "weekly", "monthly"]);

  useEffect(() => {
    getTickers().then(t => {
      setTickers(t);
      if (t.length > 0 && !tickerSetRef.current) {
        setSelectedTicker(t[0].ticker);
        setEvalTicker(t[0].ticker);
      }
      if (t.length > 0) {
        setPairTickerA(a => a || t[0].ticker);
        setPairTickerB(a => a || (t[1]?.ticker ?? t[0].ticker));
      }
    });
  }, []);

  const combosCount = useMemo(() => countGridCombos(GRID_CONFIGS[gridSize] ?? GRID_CONFIGS.quick), [gridSize]);

  useEffect(() => {
    setSavedCfg((c: typeof DEFAULT_CFG) => ({
      ...c,
      mode, gridSize,
      biasMAType, biasLen, triggerMAType, triggerLen,
      slopeMethod, slopeLookback, slopeMinPct, allowShort,
    }));
  }, [mode, gridSize, biasMAType, biasLen, triggerMAType, triggerLen, slopeMethod, slopeLookback, slopeMinPct, allowShort, setSavedCfg]);

  const serializeState = useCallback(
    () => ({
      selectedTicker, pairTickerA, pairTickerB,
      basketTickers, basketSourceId, basketMode, mode, gridSize, results: persistedSnapshot(),
      expandedTicker, sortKey, sortAsc, evalTicker,
      evalBiasMAType: biasMAType, evalBiasLen: biasLen,
      evalTriggerMAType: triggerMAType, evalTriggerLen: triggerLen,
      evalSlopeMethod: slopeMethod, evalSlopeLookback: slopeLookback,
      evalSlopeMinPct: slopeMinPct, evalAllowShort: allowShort,
      frequency, pairCombo: pairComboPicker.serialize(),
      inputSelection,
      colFilters: { results: cfResults.filters, topK: cfTopK.filters, trades: cfTrades.filters, screen: cfScreen.filters },
      universePin: universePin.serialize(),
    }),
    [
      selectedTicker, pairTickerA, pairTickerB,
      basketTickers, basketSourceId, basketMode, mode, gridSize, results,
      expandedTicker, sortKey, sortAsc, evalTicker,
      biasMAType, biasLen, triggerMAType, triggerLen,
      slopeMethod, slopeLookback, slopeMinPct, allowShort,
      frequency, pairComboPicker, inputSelection,
      cfResults.filters, cfTopK.filters, cfTrades.filters, cfScreen.filters, universePin.serialize,
    ]
  );

  const hydrateState = useCallback(
    (saved: any) => {
      if (!saved) return;
      if (saved.selectedTicker && typeof saved.selectedTicker === "string") {
        setSelectedTicker(saved.selectedTicker);
        tickerSetRef.current = true;
      }
      if (saved.evalTicker && typeof saved.evalTicker === "string") setEvalTicker(saved.evalTicker);
      if (saved.pairTickerA && typeof saved.pairTickerA === "string") setPairTickerA(saved.pairTickerA);
      if (saved.pairTickerB && typeof saved.pairTickerB === "string") setPairTickerB(saved.pairTickerB);
      if (saved.mode === "single" || saved.mode === "universe" || saved.mode === "pair" || saved.mode === "pairCombo" || saved.mode === "basket") setMode(saved.mode);
      if (saved.gridSize === "quick" || saved.gridSize === "standard" || saved.gridSize === "deep") setGridSize(saved.gridSize);
      if (saved.pairCombo) pairComboPicker.hydrate(saved.pairCombo);
      if (Array.isArray(saved.basketTickers)) setBasketTickers(saved.basketTickers.filter((t: any) => typeof t === "string"));
      if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
      if (saved.basketMode === "stocks" || saved.basketMode === "combined") setBasketMode(saved.basketMode);
      if (Array.isArray(saved.results)) setResults(saved.results);
      if (saved.expandedTicker !== undefined) setExpandedTicker(saved.expandedTicker);
      if (saved.sortKey && typeof saved.sortKey === "string") setSortKey(saved.sortKey);
      if (typeof saved.sortAsc === "boolean") setSortAsc(saved.sortAsc);
      if (typeof saved.evalBiasLen === "number") setBiasLen(saved.evalBiasLen);
      if (typeof saved.evalTriggerLen === "number") setTriggerLen(saved.evalTriggerLen);
      if (typeof saved.evalBiasMAType === "string" && MA_TYPES.includes(saved.evalBiasMAType)) setBiasMAType(saved.evalBiasMAType);
      if (typeof saved.evalTriggerMAType === "string" && MA_TYPES.includes(saved.evalTriggerMAType)) setTriggerMAType(saved.evalTriggerMAType);
      if (typeof saved.evalEmaLen === "number" && saved.evalBiasLen == null) setBiasLen(saved.evalEmaLen);
      if (typeof saved.evalWmaLen === "number" && saved.evalTriggerLen == null) setTriggerLen(saved.evalWmaLen);
      if (saved.evalSlopeMethod === "diff" || saved.evalSlopeMethod === "ols" || saved.evalSlopeMethod === "diff_pct") setSlopeMethod(saved.evalSlopeMethod);
      if (typeof saved.evalSlopeLookback === "number") setSlopeLookback(saved.evalSlopeLookback);
      if (typeof saved.evalSlopeMinPct === "number") setSlopeMinPct(saved.evalSlopeMinPct);
      if (typeof saved.evalAllowShort === "boolean") setAllowShort(saved.evalAllowShort);
      if (saved.frequency === "daily" || saved.frequency === "weekly" || saved.frequency === "monthly" || saved.frequency === "weekly_on_daily" || saved.frequency === "monthly_on_daily") setFrequency(saved.frequency);
      if (saved.inputSelection && typeof saved.inputSelection === "object") {
        const sel = parseInputSelection(saved.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (saved.colFilters && typeof saved.colFilters === "object") {
        const cfs = saved.colFilters;
        if (cfs.results !== undefined) cfResults.setAll(cfs.results);
        if (cfs.topK !== undefined) cfTopK.setAll(cfs.topK);
        if (cfs.trades !== undefined) cfTrades.setAll(cfs.trades);
        if (cfs.screen !== undefined) cfScreen.setAll(cfs.screen);
      }
      if ("universePin" in saved) universePin.hydrate(saved.universePin);
    },
    [pairComboPicker, setResults, setFrequency, setInputSelection, cfResults.setAll, cfTopK.setAll, cfTrades.setAll, cfScreen.setAll, universePin.hydrate]
  );

  useWorkspaceTab("dual-ma-optimizer", serializeState, hydrateState);

  // Presets capture settings only — not the run target, results, or view state.
  const captureForPreset = useCallback(() => {
    const {
      selectedTicker: _t, pairTickerA: _a, pairTickerB: _b, results: _r,
      expandedTicker: _e, sortKey: _sk, sortAsc: _sa, evalTicker: _et,
      ...rest
    } = serializeState() as any;
    return rest;
  }, [serializeState]);

  const handleRun = useCallback(async () => {
    setRunning(true);
    setResults([]);
    cancelRef.current = false;
    const token = ++runTokenRef.current;
    const dates = mode === "pair" || mode === "pairCombo" ? await getDates() : [];
    const gridCfg = GRID_CONFIGS[gridSize] ?? GRID_CONFIGS.quick;
    let tickerList: Array<{ ticker: string; name: string; pairA?: string; pairB?: string }>;

    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) { setRunning(false); return; }
      tickerList = [{ ticker: `${pairTickerA}/${pairTickerB}`, name: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) { setRunning(false); return; }
      tickerList = pairComboPicker.pairs.map((r: any) => ({ ticker: r.label, name: r.label, pairA: r.a, pairB: r.b }));
    } else if (mode === "single") {
      tickerList = filteredTickers.filter(t => t.ticker === selectedTicker);
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) { setRunning(false); return; }
        const bkt = buildBasketOhlc(basketTickers, baskets);
        tickerList = [{ ticker: `BASKET:${bkt.name}`, name: `BASKET:${bkt.name}` }];
      } else {
        tickerList = basketTickers.map(t => filteredTickers.find(m => m.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t });
      }
    } else {
      tickerList = pinnedUniverse;
    }

    if (tickerList.length === 0) { setRunning(false); return; }

    const basketObj = mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, baskets) : null;
    setProgress({ current: 0, total: tickerList.length });

    // Grid searches run in Web Workers (HARSI/Oscillators pattern); slots keep
    // the results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/dualMaSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (TickerResult | null)[] = new Array(tickerList.length).fill(null);
    let completed = 0;
    const flush = () => { if (token === runTokenRef.current) setResults(slots.filter((r): r is TickerResult => r != null)); };

    const runItem = async (i: number) => {
      const item = tickerList[i];
      try {
        const isPair = mode === "pair" || mode === "pairCombo";
        const pA = isPair ? (item.pairA ?? pairTickerA) : "";
        const pB = isPair ? (item.pairB ?? pairTickerB) : "";
        let prices: number[] | null = null;
        let priceDates: string[] | null = null;
        // Metric input (M5): signal on the metric, trades on the aligned price. Per-ticker
        // items only; pairs and the combined basket run on price.
        let tradePrices: number[] | null = null;

        if (isPair) {
          const allDates = dates.length ? dates : await getDates();
          const ratio = await getYahooPairsRatio(pA, pB, allDates);
          prices = ratio && ratio.prices.length >= 50 ? ratio.prices : null;
        } else if (basketObj && mode === "basket") {
          const ohlc = await getBasketOhlc(basketObj, dateRange);
          if (!ohlc || ohlc.closes.length < 50) return;
          prices = ohlc.closes;
          priceDates = ohlc.dates;
        } else if (isMetricInput(inputSelection)) {
          const ss = await loadSignalSeries(item.ticker, inputSelection, { dateRange, minBars: 50 });
          if (!ss) return;
          prices = ss.signal;
          priceDates = ss.dates;
          tradePrices = ss.price;
        } else if (inputSelection.kind === "workbook") {
          const ws = await getWorkbookSeries(item.ticker, inputSelection, { dateRange });
          if (!ws || ws.closes.length < 50) return;
          prices = ws.closes;
          priceDates = ws.dates;
        } else {
          const raw = withPriceVariant(await (fetchTickerOHLCV as any)(item.ticker), priceVariantOf(inputSelection));
          if (!raw || raw.adjCloses.length < 50) return;
          const filtered = filterByDateRange(raw, dateRange);
          prices = filtered.adjCloses;
          priceDates = filtered.dates;
        }

        if (!prices) return;

        let series = prices;
        let trade: number[] | null = null;
        if (tradePrices && priceDates) {
          const r = resampleDualMaSeries(prices, priceDates, frequency as string, tradePrices);
          series = r.prices;
          trade = r.tradePrices ?? null;
        } else if (!isPair && priceDates && (frequency === "weekly" || frequency === "monthly")) {
          series = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency).closes;
        } else if (!isPair && priceDates && frequency.endsWith("_on_daily")) {
          series = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined).prices;
        }

        if (series.length < (frequency.startsWith("monthly") ? 24 : 50)) return;

        const s = series;
        const bpy = barsPerYearFor(isPair ? "daily" : frequency);
        const topResults = (await sweepPool.run<ParamResult[]>(
          trade ? { type: "run", prices: s, cfg: gridCfg, topK, barsPerYear: bpy, tradePrices: trade } : { type: "run", prices: s, cfg: gridCfg, topK, barsPerYear: bpy },
          () => runDualMaSweep(s, gridCfg, topK, bpy, trade),
        )) ?? [];
        if (topResults.length === 0) return;
        slots[i] = { ticker: item.ticker, name: (item as any).name ?? item.ticker, topK: topResults };
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickerList.length });
        if (completed % 5 === 0 || completed === tickerList.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickerList.length) }, async () => {
        while (nextIdx < tickerList.length && !cancelRef.current && token === runTokenRef.current) {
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
    setRunning(false);
  }, [filteredTickers, selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, baskets, mode, gridSize, topK, frequency, dateRange, pairComboPicker.pairs, pinnedUniverse, inputSelection]);
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalEntries(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    const token = runTokenRef.current;
    try {
      let prices: number[];
      let priceDates: string[];
      // Metric input (M5): `prices` is the signal, `tradePrices` what the backtest trades.
      let tradePrices: number[] | null = null;
      // Symbol the run is on (for the Charts hand-off); "" when not plottable.
      let usedTicker = "";

      if (mode === "basket") {
        if (basketTickers.length === 0) { setEvaluating(false); return; }
        if (basketMode === "combined") {
          const bkt = buildBasketOhlc(basketTickers, baskets);
          const ohlc = await getBasketOhlc(bkt, dateRange);
          if (!ohlc || ohlc.closes.length < 50) { setEvaluating(false); return; }
          prices = ohlc.closes;
          priceDates = ohlc.dates;
        } else {
          const first = basketTickers[0];
          usedTicker = first;
          const ss = isMetricInput(inputSelection) ? await loadSignalSeries(first, inputSelection, { dateRange, minBars: 50 }) : null;
          if (isMetricInput(inputSelection)) {
            if (!ss) { setEvaluating(false); return; }
            prices = ss.signal; priceDates = ss.dates; tradePrices = ss.price;
          } else {
            const raw = withPriceVariant(await (fetchTickerOHLCV as any)(first), priceVariantOf(inputSelection));
            if (!raw || raw.adjCloses.length < 50) { setEvaluating(false); return; }
            const filtered = filterByDateRange(raw, dateRange);
            prices = filtered.adjCloses;
            priceDates = filtered.dates;
          }
        }
      } else {
        const ticker = evalTicker || selectedTicker || filteredTickers[0]?.ticker;
        if (!ticker) { setEvaluating(false); return; }
        usedTicker = ticker;
        if (isMetricInput(inputSelection)) {
          const ss = await loadSignalSeries(ticker, inputSelection, { dateRange, minBars: 50 });
          if (!ss) { setEvaluating(false); return; }
          prices = ss.signal; priceDates = ss.dates; tradePrices = ss.price;
        } else if (inputSelection.kind === "workbook") {
          const ws = await getWorkbookSeries(ticker, inputSelection, { dateRange });
          if (!ws || ws.closes.length < 50) { setEvaluating(false); return; }
          prices = ws.closes;
          priceDates = ws.dates;
        } else {
          const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
          if (!raw || raw.adjCloses.length < 50) { setEvaluating(false); return; }
          const filtered = filterByDateRange(raw, dateRange);
          prices = filtered.adjCloses;
          priceDates = filtered.dates;
        }
      }

      // Bar-aligned dates of the resampled series (entry indices → dates).
      let evalDates: string[] = priceDates;
      if (tradePrices) {
        const r = resampleDualMaSeries(prices, priceDates, frequency as string, tradePrices);
        prices = r.prices; evalDates = r.dates; tradePrices = r.tradePrices ?? null;
      } else if (frequency === "weekly" || frequency === "monthly") {
        const rs = resampleWeekly({ dates: priceDates, closes: prices, adjCloses: prices }, frequency);
        prices = rs.closes;
        evalDates = Array.isArray(rs.dates) ? rs.dates : priceDates;
      } else if (frequency.endsWith("_on_daily")) {
        const ds = weeklyDownsamplePrices(prices, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
        prices = ds.prices;
        evalDates = ds.weekIndex.map((i) => priceDates[i] ?? "");
      }

      if (prices.length < (frequency.startsWith("monthly") ? 24 : 50)) { setEvaluating(false); return; }

      const result = runBacktest(prices, {
        biasMAType, biasLen, triggerMAType, triggerLen,
        slopeMethod, slopeLookback, slopeMinPct, allowShort,
      }, barsPerYearFor(frequency), tradePrices);
      if (token !== runTokenRef.current) return; // input switched mid-evaluate
      setEvalResult(result);
      setEvalRanKey(startKey);
      setEvalEntries({
        ticker: usedTicker,
        entries: result.trades.map((t) => ({ date: evalDates[t.entryIdx] ?? "", side: t.side })).filter((e) => !!e.date),
      });
    } catch {} finally {
      setEvaluating(false);
    }
  }, [evalTicker, selectedTicker, filteredTickers, biasMAType, biasLen, triggerMAType, triggerLen, slopeMethod, slopeLookback, slopeMinPct, allowShort, frequency, dateRange, inputSelection, mode, basketTickers, basketMode, baskets, setEvalEntries]);

  // ── "Screen this config" (docs §8.2 item 1) ──
  // Evaluate here is single-ticker, so the screen is that same fixed-config
  // backtest (runBacktest, the Evaluate engine) run over the optimize scope —
  // one ticker at a time on the main thread (two MAs + one pass per ticker,
  // ~1 ms each), yielding between tickers. Pair modes and the combined basket
  // have no per-ticker series to screen.
  const screenScope = useMemo((): { list: Array<{ ticker: string; name: string }>; label: string } | null => {
    const meta = (t: any): { ticker: string; name: string } => ({ ticker: t.ticker, name: t.name ?? t.ticker });
    if (mode === "universe") return { list: pinnedUniverse.map(meta), label: "universe" };
    if (mode === "basket" && basketMode === "stocks")
      return { list: basketTickers.map((t) => { const m = filteredTickers.find((x) => x.ticker.toUpperCase() === t.toUpperCase()); return m ? meta(m) : { ticker: t, name: t }; }), label: "basket" };
    if (mode === "single") {
      const t = filteredTickers.find((m) => m.ticker === selectedTicker);
      return t ? { list: [meta(t)], label: t.ticker } : null;
    }
    return null;
  }, [mode, basketMode, basketTickers, filteredTickers, selectedTicker, pinnedUniverse]);
  const screenUnavailable = screenScope ? null : "Screen needs a ticker scope (Single / Universe / Basket stock-by-stock) — pair and combined-basket runs have no per-ticker series";

  // Input Series change (M5): a metric switch clears every result table and invalidates
  // in-flight runs (handler, not an effect: preset hydration keeps restored results).
  const onInputSelectionChange = useCallback((next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      runTokenRef.current++;
      setResults([]);
      setEvalResult(null);
      setEvalEntries(null);
      setEvalRanKey(null);
      setScreenRows([]);
    }
    setInputSelection(next);
  }, [inputSelection, setInputSelection, setResults, setEvalResult, setEvalEntries, setScreenRows]);
  const metricNote = signalNote(inputSelection);

  const loadTickerSeries = useCallback((ticker: string) => loadDualMaSeries(ticker, { inputSelection, dateRange, frequency: frequency as string }), [inputSelection, dateRange, frequency]);

  const runScreen = useCallback(async (params: DualMAParams) => {
    if (screening || !screenScope || screenScope.list.length === 0) return;
    screenCancelRef.current = false;
    setScreening(true);
    setScreenRows([]);
    setScreenCfg({ params, scope: `${screenScope.label} (${screenScope.list.length})`, frequency });
    setScreenProgress({ current: 0, total: screenScope.list.length });
    const bpy = barsPerYearFor(frequency);
    const rows: ScreenRow[] = [];
    const token = runTokenRef.current;
    try {
      for (let i = 0; i < screenScope.list.length && !screenCancelRef.current && token === runTokenRef.current; i++) {
        const item = screenScope.list[i];
        try {
          const s = await loadTickerSeries(item.ticker);
          if (s) {
            const { stats, lastEntry, inPosition } = dualMaScreenRow(s, params, bpy);
            rows.push({ ticker: item.ticker, name: item.name, stats, lastEntry, inPosition });
          }
        } catch {}
        setScreenProgress({ current: i + 1, total: screenScope.list.length });
        if ((i + 1) % 5 === 0 && token === runTokenRef.current) { setScreenRows([...rows]); await yieldMain(); }
      }
    } finally {
      if (token === runTokenRef.current) {
        setScreenRows([...rows]);
        persistScreenRows(rows);
      }
      setScreening(false);
    }
  }, [screening, screenScope, frequency, loadTickerSeries, setScreenRows, persistScreenRows, setScreenCfg]);

  /** Row verb: copy the row's best config into the Evaluate inputs, hop to Evaluate, screen the scope with it. */
  const screenFromRow = useCallback((r: TickerResult) => {
    const p = r.topK[0]?.params;
    if (!p || !screenScope) return;
    setBiasMAType(p.biasMAType); setBiasLen(p.biasLen);
    setTriggerMAType(p.triggerMAType); setTriggerLen(p.triggerLen);
    setSlopeMethod(p.slopeMethod); setSlopeLookback(p.slopeLookback);
    setSlopeMinPct(p.slopeMinPct); setAllowShort(p.allowShort);
    if (plottable(r.ticker)) setEvalTicker(r.ticker);
    setActiveTab("evaluate");
    void runScreen(p);
  }, [screenScope, runScreen]);

  // Page-level "firing now" filter → baseFiringRows → column filters → sort.
  const baseFiringRows = useMemo(() => {
    const fires = (r: ScreenRow) =>
      firingFilter === "all" ? true
        : !r.lastEntry ? false
        : firingFilter === "today" ? r.lastEntry.barsAgo === 0
        : r.lastEntry.barsAgo <= firingBars;
    return screenRows.filter(fires);
  }, [screenRows, firingFilter, firingBars]);
  const firingRows = useMemo(() => {
    return cfScreen.apply(baseFiringRows).slice().sort((a, b) => {
      const ba = a.lastEntry ? a.lastEntry.barsAgo : Infinity;
      const bb = b.lastEntry ? b.lastEntry.barsAgo : Infinity;
      return ba - bb || (b.stats.sharpe || 0) - (a.stats.sharpe || 0);
    });
  }, [baseFiringRows, cfScreen.apply]);

  const plotRow = useCallback((ticker: string, p: DualMAParams, signals?: { date: string; direction: "up" | "down"; label?: string }[]) => {
    if (!plotOk(ticker)) return;
    const { indicators, label } = dualMaHandoff(p, frequency);
    if (!indicators.length) return;
    // Metric run (M5): plot the signal series (the metric) the MAs were computed on.
    const mSeries = isBasketTicker(ticker) ? undefined : metricHandoffSeries(inputSelection);
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection), ticker, ...(mSeries ? { series: mSeries } : {}), label, source: "research:dualma", indicators, signals: signals && signals.length ? signals : undefined });
  }, [inputSelection, frequency]);

  // Evaluate "Plot": the evaluated ticker + its entry dates (when the run recorded them).
  const evalPlotTicker = evalEntries?.ticker || (mode === "basket" ? (basketMode === "stocks" ? basketTickers[0] ?? "" : "") : evalTicker || selectedTicker);
  // Params come from evalResult itself; the ticker scope + hand-off frequency
  // are read from live inputs, so a change since the run makes Plot stale.
  const evalPlotKey = JSON.stringify([mode === "basket" ? (basketMode === "stocks" ? basketTickers[0] ?? "" : "") : evalTicker || selectedTicker || filteredTickers[0]?.ticker || "", frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;
  const evalPlotOk = !!evalResult && !evalPlotStale && plottable(evalPlotTicker);

  const tradeRowsAll = useMemo<TradeRow[]>(() => (evalResult?.trades ?? []).map((t, idx) => ({ ...t, idx })), [evalResult]);
  const tradeRowsFiltered = useMemo(() => cfTrades.apply(tradeRowsAll), [cfTrades.apply, tradeRowsAll]);
  const tradeRowsShown = useMemo(() => tradeRowsFiltered.slice(-50), [tradeRowsFiltered]);

  const sortedResults = useMemo(() => {
    const arr = [...cfResults.apply(results)];
    arr.sort((a, b) => {
      const ta = a.topK[0], tb = b.topK[0];
      if (!ta || !tb) return 0;
      let va: number, vb: number;
      switch (sortKey) {
        case "sharpe": va = ta.stats.sharpe; vb = tb.stats.sharpe; break;
        case "totalReturn": va = ta.stats.totalReturn; vb = tb.stats.totalReturn; break;
        case "hitRate": va = ta.stats.hitRate; vb = tb.stats.hitRate; break;
        case "profitFactor": va = ta.stats.profitFactor; vb = tb.stats.profitFactor; break;
        case "maxDD": va = ta.stats.maxDD; vb = tb.stats.maxDD; break;
        case "nTrades": va = ta.stats.nTrades; vb = tb.stats.nTrades; break;
        case "meanRet": va = ta.stats.meanRet; vb = tb.stats.meanRet; break;
        case "vsBH": va = ta.stats.totalReturn - ta.stats.buyHoldReturn; vb = tb.stats.totalReturn - tb.stats.buyHoldReturn; break;
        case "ticker": return sortAsc ? a.ticker.localeCompare(b.ticker) : b.ticker.localeCompare(a.ticker);
        case "bestParams": {
          const pa = paramsLabel(ta.params), pb = paramsLabel(tb.params);
          return sortAsc ? pa.localeCompare(pb) : pb.localeCompare(pa);
        }
        default: va = ta.stats.sharpe; vb = tb.stats.sharpe;
      }
      if (!Number.isFinite(va)) va = -Infinity;
      if (!Number.isFinite(vb)) vb = -Infinity;
      return sortAsc ? va - vb : vb - va;
    });
    return arr;
  }, [results, sortKey, sortAsc, cfResults.apply]);

  function handleSortClick(key: string) {
    if (sortKey === key) setSortAsc(a => !a);
    else { setSortKey(key); setSortAsc(false); }
  }

  function sortIcon(key: string) {
    if (sortKey !== key) return null;
    return <span className="ml-0.5">{sortAsc ? "↑" : "↓"}</span>;
  }

  const handleExportCSV = () => {
    if (sortedResults.length === 0) return;
    const rows = sortedResults.map(r => {
      const top = r.topK[0];
      return top ? {
        ticker: r.ticker, name: r.name,
        params: paramsLabel(top.params),
        nTrades: top.stats.nTrades, hitRate: top.stats.hitRate,
        meanRet: top.stats.meanRet, sharpe: top.stats.sharpe,
        profitFactor: top.stats.profitFactor, maxDD: top.stats.maxDD,
        totalReturn: top.stats.totalReturn, buyHoldReturn: top.stats.buyHoldReturn,
      } : null;
    }).filter(Boolean) as any[];
    const keys = Object.keys(rows[0] ?? {});
    const csv = [keys.join(","), ...rows.map(r => keys.map(k => `"${String(r[k] ?? "")}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "dualma_optimizer.csv";
    a.click();
  };

  const equityChartData = useMemo(() => {
    if (!evalResult) return [];
    const step = Math.max(1, Math.floor(evalResult.equity.length / 500));
    return evalResult.equity
      .filter((_, i) => i % step === 0)
      .map((v, i) => ({ bar: i * step, equity: +v.toFixed(4) }));
  }, [evalResult]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">DualMA Optimizer</h2>
        <div className="flex gap-px">
          <Hinted id="dualma-view-optimize"><button data-testid="dualma-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="dualma-view-evaluate"><button data-testid="dualma-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${activeTab === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setActiveTab("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize" ? "Grid-search EMA/WMA parameter space" : "Run one specific DualMA config"}
        </span>
      </div>

      {/* Optimize tab */}
      {activeTab === "optimize" && (
        <>
          <PresetBar kind="dualma" captureInputs={captureForPreset} applyInputs={hydrateState} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Grid Size */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Grid Size</label>
                <div className="flex gap-px">
                  {(["quick", "standard", "deep"] as const).map(s => (
                    <Hinted key={s} id={`dualma-grid-size-${s}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${gridSize === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setGridSize(s)}
                      disabled={running}
                      data-testid={`dualma-grid-size-${s}`}
                    >
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </button></Hinted>
                  ))}
                </div>
                <span className="text-[9px] font-mono text-muted-foreground inline-flex items-center gap-1">{combosCount} combos<HintExplainer id="dualma-grid-size" /></span>
              </div>

              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px flex-wrap">
                  {(["single", "universe", "pair", "pairCombo", "basket"] as const).map(m => (
                    <Hinted key={m} id={`dualma-mode-${m}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setMode(m)}
                      disabled={running}
                      data-testid={`dualma-mode-${m}`}
                    >
                      {m === "single" ? "Single" : m === "universe" ? "Universe" : m === "pair" ? "Pair" : m === "pairCombo" ? "Pair Combo" : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {frequencyUI}

              {/* Single mode */}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredTickers}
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
                      fallbackTicker={filteredTickers[0]?.ticker ?? null}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                    <InputSeriesPicker
                      value={inputSelection}
                      onChange={onInputSelectionChange}
                      family="dual_ma"
                      label=""
                      symbols={metricCoverageSymbols(selectedTicker)} allowMetric
                    />
                  </div>
                </div>
              )}

              {/* Pair mode */}
              {mode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="A" />
                  <UnifiedTickerPicker tickers={filteredTickers} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="B" />
                </div>
              )}

              {/* Pair combo mode */}
              {mode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pair Combo — Leg Set</label>
                  {pairComboPicker.ui}
                </div>
              )}

              {/* Basket mode */}
              {mode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredTickers}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={running}
                    testIdPrefix="dualma-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="dualma-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                    <div className="flex gap-px" data-testid="dualma-basket-mode">
                      {(["stocks", "combined"] as const).map(m => (
                        <Hinted key={m} id={`dualma-basket-mode-${m}`}><button
                         
                          data-testid={`dualma-basket-mode-${m}`}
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

              {/* Universe classification filter */}
              {mode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
                  {classFilter.universeSourceUI}
                  {classFilter.classFilterUI}
                  {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {mode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="dualma-pin" />
                </div>
              )}

              {isFiltered && (
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30 self-end mb-1">
                  {filteredTickers.length}/{tickers.length}
                </span>
              )}

              {/* Run / Cancel */}
              <div className="flex flex-col gap-0.5 ml-auto">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                {running ? (
                  <Hinted id="dualma-cancel"><button data-testid="dualma-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => { cancelRef.current = true; }}
                  >
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="dualma-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={handleRun}
                    data-testid="dualma-run"
                  >
                    Run
                  </button></Hinted>
                )}
              </div>
            </div>
          </div>

          {/* Results */}
          <div className="flex-1 overflow-auto px-4 py-3">
            {results.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                EMA-bias + WMA-trigger dual moving average strategy grid search
              </div>
            )}
            {running && results.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">Running grid search…</div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} tickers × {combosCount} combos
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
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {sortedResults.length} tickers — {gridSize} grid — top-{topK} per ticker
                    {metricNote && <span className="ml-2 normal-case font-normal text-amber-300" data-testid="dualma-signal-note">{metricNote}{mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketMode === "combined") ? " (pairs and combined baskets run on price)" : ""}</span>}
                  </h3>
                  <div className="flex items-center gap-1">
                    <Hinted id="dualma-export-csv"><Button data-testid="dualma-export-csv" variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={handleExportCSV}>
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>
                <ColumnFilterBar cf={cfResults} shown={sortedResults.length} total={results.length} className="mb-1" />
                <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono" data-testid="dualma-results-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground">
                        <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border cursor-pointer" onClick={() => handleSortClick("ticker")}>
                          <FH hint={DUALMA_COL.ticker} label={<>Ticker {sortIcon("ticker")}</>} cf={cfResults} k="ticker" rows={results} />
                        </th>
                        <th className="text-left px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("bestParams")}>
                          <FH hint={DUALMA_COL.bestParams} label={<>Best params {sortIcon("bestParams")}</>} cf={cfResults} k="bestParams" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("nTrades")}>
                          <FH hint={DUALMA_COL.nTrades} label={<>{optHeader("trades")} {sortIcon("nTrades")}</>} cf={cfResults} k="nTrades" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("hitRate")}>
                          <FH hint={DUALMA_COL.hitRate} label={<>{optHeader("winRate")} {sortIcon("hitRate")}</>} cf={cfResults} k="hitRate" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("meanRet")}>
                          <FH hint={DUALMA_COL.meanRet} label={<>{optHeader("avgTrade")} {sortIcon("meanRet")}</>} cf={cfResults} k="meanRet" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("sharpe")}>
                          <FH hint={DUALMA_COL.sharpe} label={<>Sharpe {sortIcon("sharpe")}</>} cf={cfResults} k="sharpe" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("profitFactor")}>
                          <FH hint={DUALMA_COL.profitFactor} label={<>{optHeader("pf")} {sortIcon("profitFactor")}</>} cf={cfResults} k="profitFactor" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("maxDD")}>
                          <FH hint={DUALMA_COL.maxDD} label={<>{optHeader("maxDD")} {sortIcon("maxDD")}</>} cf={cfResults} k="maxDD" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("totalReturn")}>
                          <FH hint={DUALMA_COL.totalReturn} label={<>{optHeader("totalReturn")} {sortIcon("totalReturn")}</>} cf={cfResults} k="totalReturn" rows={results} />
                        </th>
                        <th className="text-center px-2 py-1 font-bold cursor-pointer" onClick={() => handleSortClick("vsBH")}>
                          <FH hint={DUALMA_COL.vsBH} label={<>{optHeader("vsBH")} {sortIcon("vsBH")}</>} cf={cfResults} k="vsBH" rows={results} />
                        </th>
                        <th className="text-right px-2 py-1 font-bold"><Hinted id="dualma-col-actions" hint={DUALMA_COL.actions} span><span>Actions</span></Hinted></th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedResults.length === 0 && (
                        <tr><td colSpan={11} className="px-2 py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                      )}
                      {sortedResults.map(r => {
                        const top = r.topK[0];
                        if (!top) return null;
                        const expanded = expandedTicker === r.ticker;
                        const vsAlpha =
                          Number.isFinite(top.stats.totalReturn) && Number.isFinite(top.stats.buyHoldReturn)
                            ? top.stats.totalReturn - top.stats.buyHoldReturn
                            : NaN;
                        return (
                          <React.Fragment key={r.ticker}>
                            <tr
                              className={`${expanded ? "bg-primary/10" : "hover:bg-ink/5"} cursor-pointer border-b border-border/30`}
                              onClick={() => setExpandedTicker(expanded ? null : r.ticker)}
                            >
                              <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                                {r.ticker}
                                <OpenInChartsButton ticker={chartsSym(r.ticker)} source="DualMA Optimizer" testId={`dualma-open-charts-${r.ticker}`} className="ml-1.5" />
                                <span className="ml-1 text-[8px] text-muted-foreground">{expanded ? "▲" : "▼"}</span>
                              </td>
                              <td className="px-2 py-1 text-muted-foreground max-w-[200px] truncate">{paramsLabel(top.params)}</td>
                              <td className="text-center px-2 py-1">{top.stats.nTrades}</td>
                              <td className={`text-center px-2 py-1 ${top.stats.hitRate >= 0.5 ? "text-green-400" : "text-red-400"}`}>{fmtPct(top.stats.hitRate)}</td>
                              <td className={`text-center px-2 py-1 ${signedColor(top.stats.meanRet)}`}>{fmtPctSigned(top.stats.meanRet)}</td>
                              <td className={`text-center px-2 py-1 ${sharpeColor(top.stats.sharpe)}`}>{fmtNum(top.stats.sharpe)}</td>
                              <td className={`text-center px-2 py-1 ${top.stats.profitFactor >= 1 ? "text-green-400" : "text-red-400"}`}>
                                {Number.isFinite(top.stats.profitFactor) ? top.stats.profitFactor > 99 ? "∞" : fmtNum(top.stats.profitFactor) : "–"}
                              </td>
                              <td className={`text-center px-2 py-1 ${drawdownColor(top.stats.maxDD)}`}>{fmtPct(top.stats.maxDD)}</td>
                              <td className={`text-center px-2 py-1 ${signedColor(top.stats.totalReturn)}`}>{fmtPctSigned(top.stats.totalReturn)}</td>
                              <td className={`text-center px-2 py-1 ${Number.isFinite(vsAlpha) ? vsAlpha >= 0 ? "text-green-400" : "text-red-400" : "text-muted-foreground"}`}>
                                {Number.isFinite(vsAlpha) ? fmtPctSigned(vsAlpha) : "–"}
                              </td>
                              <td className="text-right px-2 py-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <Hinted id={`plot-on-charts-row-${r.ticker}`} hint={plotOk(r.ticker) ? DUALMA_PLOT_ROW : { does: "Combined baskets have no chartable series" }}><button
                                  type="button"
                                  className={`${miniBtnCls} mr-1`}
                                  data-testid={`plot-on-charts-row-${r.ticker}`}
                                  disabled={!plotOk(r.ticker)}
                                 
                                  onClick={() => plotRow(r.ticker, top.params)}
                                >
                                  <LineChartIcon className="w-3 h-3" /> Plot
                                </button></Hinted>
                                <Hinted id={`screen-config-row-${r.ticker}`} hint={screenUnavailable ? { does: screenUnavailable } : DUALMA_SCREEN_ROW}><button
                                  type="button"
                                  className={miniBtnCls}
                                  data-testid={`screen-config-row-${r.ticker}`}
                                  disabled={!!screenUnavailable || screening}
                                 
                                  onClick={() => screenFromRow(r)}
                                >
                                  <Filter className="w-3 h-3" /> Screen
                                </button></Hinted>
                              </td>
                            </tr>
                            {expanded && (
                              <tr className="bg-card/50">
                                <td colSpan={11} className="px-3 py-2">
                                  <div className="text-[9px] font-mono text-muted-foreground mb-1 uppercase tracking-wider">
                                    Top-{r.topK.length} configs (sorted by Sharpe)
                                  </div>
                                  <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                                    {(() => {
                                      const topRows: TopKRow[] = r.topK.map((res, idx) => ({ ...res, idx }));
                                      const topShown = cfTopK.apply(topRows);
                                      return (<>
                                    <ColumnFilterBar cf={cfTopK} shown={topShown.length} total={topRows.length} className="mb-1" />
                                    <table className="w-full text-[9px] font-mono" data-testid="dualma-topk-table">
                                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                                        <tr className="text-muted-foreground border-b border-border/30">
                                          <th className="text-left px-1 py-0.5"><Hinted id="dualma-col-rank" hint={optHelp("rank")} span><span>{optHeader("rank")}</span></Hinted></th>
                                          <th className="text-left px-1 py-0.5"><FH hint={DUALMA_COL.bestParams} label="Params" cf={cfTopK} k="params" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.nTrades} label={optHeader("trades")} cf={cfTopK} k="nTrades" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.hitRate} label={optHeader("winRate")} cf={cfTopK} k="hitRate" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.meanRet} label={optHeader("avgTrade")} cf={cfTopK} k="meanRet" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.sharpe} label="Sharpe" cf={cfTopK} k="sharpe" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.profitFactor} label={optHeader("pf")} cf={cfTopK} k="profitFactor" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.maxDD} label={optHeader("maxDD")} cf={cfTopK} k="maxDD" rows={topRows} /></th>
                                          <th className="text-center px-1 py-0.5"><FH hint={DUALMA_COL.totalReturn} label={optHeader("totalReturn")} cf={cfTopK} k="totalReturn" rows={topRows} /></th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {topShown.length === 0 && (
                                          <tr><td colSpan={9} className="px-1 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                                        )}
                                        {topShown.map((res) => (
                                          <tr key={res.idx} className="hover:bg-ink/5 border-b border-border/10">
                                            <td className="px-1 py-0.5 text-muted-foreground">{res.idx + 1}</td>
                                            <td className="px-1 py-0.5 text-foreground max-w-[220px] truncate">{paramsLabel(res.params)}</td>
                                            <td className="text-center px-1 py-0.5">{res.stats.nTrades}</td>
                                            <td className={`text-center px-1 py-0.5 ${res.stats.hitRate >= 0.5 ? "text-green-400" : "text-red-400"}`}>{fmtPct(res.stats.hitRate)}</td>
                                            <td className={`text-center px-1 py-0.5 ${signedColor(res.stats.meanRet)}`}>{fmtPctSigned(res.stats.meanRet)}</td>
                                            <td className={`text-center px-1 py-0.5 ${sharpeColor(res.stats.sharpe)}`}>{fmtNum(res.stats.sharpe)}</td>
                                            <td className={`text-center px-1 py-0.5 ${res.stats.profitFactor >= 1 ? "text-green-400" : "text-red-400"}`}>
                                              {Number.isFinite(res.stats.profitFactor) ? res.stats.profitFactor > 99 ? "∞" : fmtNum(res.stats.profitFactor) : "–"}
                                            </td>
                                            <td className={`text-center px-1 py-0.5 ${drawdownColor(res.stats.maxDD)}`}>{fmtPct(res.stats.maxDD)}</td>
                                            <td className={`text-center px-1 py-0.5 ${signedColor(res.stats.totalReturn)}`}>{fmtPctSigned(res.stats.totalReturn)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                      </>);
                                    })()}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Evaluate tab */}
      {activeTab === "evaluate" && (
        <>
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Ticker */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker</label>
                {/* Shared picker (workbook list + Global switch + Yahoo symbols) in place
                    of a workbook-only <select>: Evaluate loads prices via fetchTickerOHLCV. */}
                <Hinted id="dualma-eval-ticker" span>
                  <UnifiedTickerPicker
                    tickers={filteredTickers}
                    value={evalTicker || selectedTicker}
                    onChange={setEvalTicker}
                    disabled={evaluating}
                    label=""
                    testId="dualma-eval-ticker"
                  />
                </Hinted>
              </div>

              {/* Input Series */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                <InputSeriesPicker
                  value={inputSelection}
                  onChange={onInputSelectionChange}
                  family="dual_ma"
                  label=""
                  disabled={evaluating}
                  symbols={metricCoverageSymbols(evalTicker || selectedTicker)} allowMetric
                />
              </div>

              {frequencyUI}

              {/* Bias MA */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Bias MA</label>
                <Hinted id="dualma-bias-ma-type"><select data-testid="dualma-bias-ma-type"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1"
                  value={biasMAType}
                  onChange={e => setBiasMAType(e.target.value)}
                  disabled={evaluating}
                >
                  {(MA_TYPES as string[]).map((t: string) => <option key={t} value={t}>{t}</option>)}
                </select></Hinted>
                <HintExplainer id="dualma-bias-ma-type" />
              </div>

              {/* Bias Len */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Bias Len</label>
                <Hinted id="dualma-bias-len"><input data-testid="dualma-bias-len"
                  type="number" min={2} max={500} step={1} value={biasLen}
                  onChange={e => setBiasLen(Math.max(2, parseInt(e.target.value, 10) || 50))}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                  disabled={evaluating}
                /></Hinted>
              </div>

              {/* Trigger MA */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Trigger MA</label>
                <Hinted id="dualma-trigger-ma-type"><select data-testid="dualma-trigger-ma-type"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1"
                  value={triggerMAType}
                  onChange={e => setTriggerMAType(e.target.value)}
                  disabled={evaluating}
                >
                  {(MA_TYPES as string[]).map((t: string) => <option key={t} value={t}>{t}</option>)}
                </select></Hinted>
              </div>

              {/* Trigger Len */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Trigger Len</label>
                <Hinted id="dualma-trigger-len"><input data-testid="dualma-trigger-len"
                  type="number" min={2} max={500} step={1} value={triggerLen}
                  onChange={e => setTriggerLen(Math.max(2, parseInt(e.target.value, 10) || 20))}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                  disabled={evaluating}
                /></Hinted>
              </div>

              {/* Slope Method */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slope Method</label>
                <Hinted id="dualma-slope-method"><select data-testid="dualma-slope-method"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1"
                  value={slopeMethod}
                  onChange={e => setSlopeMethod(e.target.value)}
                  disabled={evaluating}
                >
                  {Object.entries(SLOPE_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></Hinted>
                <HintExplainer id="dualma-slope-method" />
              </div>

              {/* Slope LB */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slope LB</label>
                <Hinted id="dualma-slope-lb"><input data-testid="dualma-slope-lb"
                  type="number" min={1} max={100} step={1} value={slopeLookback}
                  onChange={e => setSlopeLookback(Math.max(1, parseInt(e.target.value, 10) || 5))}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 w-[65px]"
                  disabled={evaluating}
                /></Hinted>
              </div>

              {/* Min Slope% (diff_pct only) */}
              {slopeMethod === "diff_pct" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min Slope%</label>
                  <Hinted id="dualma-slope-min-pct"><input data-testid="dualma-slope-min-pct"
                    type="number" min={0} max={1} step={1e-4} value={slopeMinPct}
                    onChange={e => setSlopeMinPct(parseFloat(e.target.value) || 0.001)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                    disabled={evaluating}
                  /></Hinted>
                </div>
              )}

              {/* Allow Short */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Allow Short</label>
                <div className="flex items-center gap-1 py-1">
                  <Hinted id="dualma-allow-short"><Switch data-testid="dualma-allow-short" checked={allowShort} onCheckedChange={setAllowShort} disabled={evaluating} /></Hinted>
                  <span className="text-[10px] font-mono text-muted-foreground">{allowShort ? "Yes" : "No"}</span>
                </div>
              </div>

              {/* Evaluate button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="dualma-evaluate"><button
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
                  disabled={evaluating}
                  data-testid="dualma-evaluate"
                >
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>

          {/* Eval results */}
          <div className="flex-1 overflow-auto p-4 space-y-4">
            {!evalResult && !evaluating && (
              <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
                Configure params above and click Evaluate
              </div>
            )}
            {evaluating && (
              <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
                Running backtest…
              </div>
            )}
            {evalResult && (
              <>
                <div className="border border-border rounded p-3 bg-card/50">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      {paramsLabel(evalResult.params)}{evalEntries?.ticker ? ` — ${evalEntries.ticker}` : ""}
                      {metricNote && mode !== "pair" && mode !== "pairCombo" && !(mode === "basket" && basketMode === "combined") && <span className="ml-2 normal-case text-amber-300" data-testid="dualma-eval-signal-note">{metricNote}</span>}
                    </div>
                    <Hinted id="plot-on-charts-eval" hint={evalPlotOk ? DUALMA_PLOT_EVAL : { does: evalPlotStale ? EVAL_STALE_TITLE : "Only single symbols can carry indicators to Charts (not pairs or combined baskets)" }}><button
                      type="button"
                      className={`${miniBtnCls} ml-auto`}
                      data-testid="plot-on-charts-eval"
                      disabled={!evalPlotOk}
                     
                      onClick={() =>
                        !evalPlotStale && plotRow(
                          evalPlotTicker,
                          evalResult.params,
                          (evalEntries?.entries ?? []).map((e) => ({ date: e.date, direction: e.side === "long" ? "up" : "down", label: `${e.side} entry` })),
                        )
                      }
                    >
                      <LineChartIcon className="w-3 h-3" /> Plot
                    </button></Hinted>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                    {[
                      { label: "Trades", value: String(evalResult.stats.nTrades) },
                      { label: "Win rate", value: fmtPct(evalResult.stats.hitRate), color: evalResult.stats.hitRate >= 0.5 ? "text-green-400" : "text-red-400" },
                      { label: "Avg trade", value: fmtPctSigned(evalResult.stats.meanRet), color: signedColor(evalResult.stats.meanRet) },
                      { label: "Sharpe", value: fmtNum(evalResult.stats.sharpe), color: sharpeColor(evalResult.stats.sharpe) },
                      { label: "Profit Factor", value: Number.isFinite(evalResult.stats.profitFactor) ? evalResult.stats.profitFactor > 99 ? "∞" : fmtNum(evalResult.stats.profitFactor) : "–", color: evalResult.stats.profitFactor >= 1 ? "text-green-400" : "text-red-400" },
                      { label: "Max DD", value: fmtPct(evalResult.stats.maxDD), color: drawdownColor(evalResult.stats.maxDD) },
                      { label: "Total return", value: fmtPctSigned(evalResult.stats.totalReturn), color: signedColor(evalResult.stats.totalReturn) },
                      { label: "Buy & Hold", value: fmtPctSigned(evalResult.stats.buyHoldReturn), color: signedColor(evalResult.stats.buyHoldReturn) },
                      { label: "Ann. Return", value: fmtPctSigned(evalResult.stats.annualReturn), color: signedColor(evalResult.stats.annualReturn) },
                      { label: "Ann. Vol", value: fmtPct(evalResult.stats.annualVol) },
                      { label: "Time in market", value: fmtPct(evalResult.stats.timeInMarket) },
                      { label: "Avg winning trade", value: fmtPctSigned(evalResult.stats.winRet), color: "text-green-400" },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="flex flex-col gap-0.5">
                        <span className="text-[8px] font-mono text-muted-foreground uppercase tracking-wider">{label}</span>
                        <span className={`text-[12px] font-mono font-bold ${color ?? "text-foreground"}`}>{value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {equityChartData.length > 1 && (
                  <div className="border border-border rounded p-3 bg-card/50">
                    <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-2">Equity Curve</div>
                    <ResponsiveContainer width="100%" height={200}>
                      <LineChart data={equityChartData} margin={{ top: 4, right: 12, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={themed("rgba(255,255,255,0.06)", ct.theme)} />
                        <XAxis dataKey="bar" tick={{ fontSize: 9, fill: ctDark ? "#888" : ct.text }} tickLine={false} axisLine={false} />
                        <YAxis tick={{ fontSize: 9, fill: ctDark ? "#888" : ct.text }} tickLine={false} axisLine={false} tickFormatter={(v: any) => v.toFixed(2)} width={44} />
                        <Tooltip
                          contentStyle={{ background: ctDark ? "#1a1a2e" : ct.tooltipBg, border: `1px solid ${ctDark ? "#333" : ct.tooltipBorder}`, borderRadius: 4, fontSize: 10 }}
                          formatter={(v: any) => [v.toFixed(4), "Equity"]}
                          labelFormatter={(v: any) => `Bar ${v}`}
                        />
                        <Line type="monotone" dataKey="equity" stroke={guardLine("#3b82f6", ct.theme)} strokeWidth={1.5} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {evalResult.trades.length > 0 && (
                  <div className="border border-border rounded p-3 bg-card/50">
                    <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-2">
                      Last {tradeRowsShown.length} of {tradeRowsFiltered.length} Trades
                    </div>
                    <ColumnFilterBar cf={cfTrades} shown={tradeRowsFiltered.length} total={tradeRowsAll.length} className="mb-1" />
                    <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                      <table className="w-full text-[9px] font-mono" data-testid="dualma-trades-table">
                        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                          <tr className="text-muted-foreground border-b border-border/30">
                            <th className="text-left px-1 py-0.5"><Hinted id="dualma-col-trade-num" hint="Trade number, oldest first." span><span>Trade #</span></Hinted></th>
                            <th className="text-center px-1 py-0.5"><FH hint="Long or short trade." label="Long / short" cf={cfTrades} k="side" rows={tradeRowsAll} /></th>
                            <th className="text-center px-1 py-0.5"><FH hint="Index of the entry bar in the run's price series (bar number, not a date)." label="Entry bar #" cf={cfTrades} k="entryIdx" rows={tradeRowsAll} /></th>
                            <th className="text-center px-1 py-0.5"><FH hint="Index of the exit bar in the run's price series (bar number, not a date)." label="Exit bar #" cf={cfTrades} k="exitIdx" rows={tradeRowsAll} /></th>
                            <th className="text-center px-1 py-0.5"><FH hint="Trade length in bars at the run's frequency." label="Bars held" cf={cfTrades} k="bars" rows={tradeRowsAll} /></th>
                            <th className="text-right px-1 py-0.5"><FH hint="Close on the entry bar." label="Entry price" cf={cfTrades} k="entryPrice" rows={tradeRowsAll} /></th>
                            <th className="text-right px-1 py-0.5"><FH hint="Close on the exit bar (the last bar for a position still open)." label="Exit price" cf={cfTrades} k="exitPrice" rows={tradeRowsAll} /></th>
                            <th className="text-right px-1 py-0.5"><FH hint="Trade return from entry to exit, sign-adjusted for shorts." label="Trade return %" cf={cfTrades} k="ret" rows={tradeRowsAll} /></th>
                          </tr>
                        </thead>
                        <tbody>
                          {tradeRowsShown.length === 0 && (
                            <tr><td colSpan={8} className="px-1 py-2 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                          )}
                          {tradeRowsShown.map((t) => {
                            const globalIdx = t.idx;
                            return (
                              <tr
                                key={globalIdx}
                                className={`border-b border-border/10 ${t.ret >= 0 ? "hover:bg-green-900/10" : "hover:bg-red-900/10"}`}
                              >
                                <td className="px-1 py-0.5 text-muted-foreground">{globalIdx + 1}</td>
                                <td className="text-center px-1 py-0.5">
                                  <span className={`px-1 rounded text-[8px] font-bold ${t.side === "long" ? "bg-blue-600/20 text-blue-800 dark:text-blue-400" : "bg-orange-600/20 text-orange-800 dark:text-orange-400"}`}>
                                    {t.side}
                                  </span>
                                </td>
                                <td className="text-center px-1 py-0.5">{t.entryIdx}</td>
                                <td className="text-center px-1 py-0.5">{t.exitIdx}</td>
                                <td className="text-center px-1 py-0.5">{t.bars}</td>
                                <td className="text-right px-1 py-0.5">{t.entryPrice.toFixed(2)}</td>
                                <td className="text-right px-1 py-0.5">{t.exitPrice.toFixed(2)}</td>
                                <td className={`text-right px-1 py-0.5 font-bold ${t.ret >= 0 ? "text-green-400" : "text-red-400"}`}>
                                  {fmtPctSigned(t.ret)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Screen this config — the fixed config across the optimize scope, with a firing filter */}
            {(screenCfg || screening) && (
              <div className="border border-amber-500/30 rounded p-3 bg-amber-500/5" data-testid="dualma-screen">
                <div className="flex items-center gap-2 flex-wrap mb-2">
                  <Filter className="w-3 h-3 text-amber-400" />
                  <span className="text-[10px] font-mono font-bold text-foreground">
                    Screen — {screenCfg ? paramsLabel(screenCfg.params) : "…"} — {screenCfg?.scope ?? ""} — {screenCfg?.frequency ?? frequency}
                  </span>
                  {screening && (
                    <span className="text-[9px] font-mono text-muted-foreground" data-testid="dualma-screen-progress">
                      {screenProgress.current}/{screenProgress.total}
                    </span>
                  )}
                  {screening ? (
                    <Hinted id="dualma-screen-cancel"><button type="button" className={miniBtnCls} onClick={() => { screenCancelRef.current = true; }} data-testid="dualma-screen-cancel">Cancel</button></Hinted>
                  ) : (
                    <Hinted id="dualma-screen-rerun" hint={screenUnavailable ? { does: screenUnavailable } : undefined}><button type="button" className={miniBtnCls} disabled={!screenCfg || !!screenUnavailable}
                      onClick={() => { if (screenCfg) void runScreen(screenCfg.params); }} data-testid="dualma-screen-rerun">Re-run</button></Hinted>
                  )}
                  <label className="ml-auto flex items-center gap-1 text-[10px] font-mono text-muted-foreground">
                    Firing now
                    <Hinted id="eval-firing-filter"><select
                      data-testid="eval-firing-filter"
                      className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 text-foreground"
                      value={firingFilter}
                      onChange={(e) => setFiringFilter(e.target.value as FiringFilter)}
                    >
                      <option value="all">all</option>
                      <option value="today">fires today</option>
                      <option value="within">fired within N bars</option>
                    </select></Hinted>
                  </label>
                  {firingFilter === "within" && (
                    <Hinted id="eval-firing-bars"><input
                      type="number" min={1} max={250} step={1}
                      data-testid="eval-firing-bars"
                      className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 w-14"
                      value={firingBars}
                      onChange={(e) => setFiringBars(Math.max(1, Math.min(250, parseInt(e.target.value, 10) || 1)))}
                    /></Hinted>
                  )}
                  <span className="text-[10px] font-mono text-muted-foreground" data-testid="dualma-screen-count">
                    {firingRows.length} / {screenRows.length}
                  </span>
                  {!screening && screenCfg && (
                    <AlertMeButton
                      screenId="dual-ma-signal"
                      presetKey={alertPresetKey("dualma")}
                      getConfig={() => captureForPreset()}
                      route="/dual-ma-optimizer"
                      defaultName={`Dual MA · ${paramsLabel(screenCfg.params)}`}
                      getSpec={() => {
                        if (!screenScope || screenCfg.scope !== `${screenScope.label} (${screenScope.list.length})`) return { error: "The scope changed since this screen ran — re-run the screen first." };
                        if (screenCfg.frequency !== frequency) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                        const label = paramsLabel(screenCfg.params);
                        return {
                          spec: {
                            list: screenScope.list, params: screenCfg.params, label,
                            settings: { inputSelection, frequency: frequency as string },
                            ...(inputMetricOf(inputSelection) ? { metric: inputMetricOf(inputSelection) } : {}),
                            firingFilter: firingFilter === "all" ? "within" : firingFilter, firingBars,
                          },
                          summary: `Every night: check ${screenScope.list.length} name${screenScope.list.length === 1 ? "" : "s"} for a new ${label} entry ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                        };
                      }}
                      testIdPrefix="dualma-screen-alert"
                    />
                  )}
                </div>
                {baseFiringRows.length === 0 ? (
                  <div className="text-[10px] font-mono text-muted-foreground px-1 py-2">
                    {screening ? "Screening…" : screenRows.length ? "No names fire this config under the current filter." : "No results."}
                  </div>
                ) : (
                  <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
                    <ColumnFilterBar cf={cfScreen} shown={firingRows.length} total={baseFiringRows.length} className="mb-1" />
                    <table className="w-full text-[10px] font-mono" data-testid="dualma-screen-table">
                      <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                        <tr className="text-muted-foreground border-b border-border/30">
                          <th className="text-left px-2 py-1 font-bold"><FH label="Ticker" cf={cfScreen} k="ticker" rows={baseFiringRows} /></th>
                          <th className="text-left px-2 py-1 font-bold">
                            <span className="inline-flex items-center gap-0.5">
                              <Hinted id="dualma-col-last-entry" hint="Side and date of the parameter set's most recent entry on this name." span><span>Last entry</span></Hinted>
                              <ColumnFilterButton cf={cfScreen} columnKey="lastSide" rows={baseFiringRows} />
                              <ColumnFilterButton cf={cfScreen} columnKey="lastEntry" rows={baseFiringRows} />
                            </span>
                          </th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint="Bars since that last entry, at the run's frequency." label="Bars since entry" cf={cfScreen} k="barsAgo" rows={baseFiringRows} /></th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint="Long / short / flat on the last bar." label="Position now" cf={cfScreen} k="position" rows={baseFiringRows} /></th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint={DUALMA_COL.nTrades} label={optHeader("trades")} cf={cfScreen} k="nTrades" rows={baseFiringRows} /></th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint={DUALMA_COL.hitRate} label={optHeader("winRate")} cf={cfScreen} k="hitRate" rows={baseFiringRows} /></th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint={DUALMA_COL.sharpe} label="Sharpe" cf={cfScreen} k="sharpe" rows={baseFiringRows} /></th>
                          <th className="text-center px-2 py-1 font-bold"><FH hint={DUALMA_COL.totalReturn} label={optHeader("totalReturn")} cf={cfScreen} k="totalReturn" rows={baseFiringRows} /></th>
                          <th className="text-right px-2 py-1 font-bold">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {firingRows.length === 0 && (
                          <tr><td colSpan={9} className="px-2 py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                        )}
                        {firingRows.map((r) => (
                          <tr key={r.ticker} className="border-b border-border/10 hover:bg-ink/5" data-testid={`dualma-screen-row-${r.ticker}`}>
                            <td className="px-2 py-1 font-bold text-foreground whitespace-nowrap">
                              {r.ticker}
                              <OpenInChartsButton ticker={chartsSym(r.ticker)} source="DualMA Optimizer" testId={`dualma-screen-open-charts-${r.ticker}`} className="ml-1.5" />
                            </td>
                            <td className="px-2 py-1">
                              {r.lastEntry ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className={`px-1 rounded text-[8px] font-bold ${r.lastEntry.side === "long" ? "bg-blue-600/20 text-blue-800 dark:text-blue-400" : "bg-orange-600/20 text-orange-800 dark:text-orange-400"}`}>{r.lastEntry.side}</span>
                                  <span className="text-muted-foreground">{r.lastEntry.date}</span>
                                </span>
                              ) : <span className="text-muted-foreground">—</span>}
                            </td>
                            <td className="text-center px-2 py-1">{r.lastEntry ? r.lastEntry.barsAgo : "—"}</td>
                            <td className="text-center px-2 py-1">{r.inPosition ?? "flat"}</td>
                            <td className="text-center px-2 py-1">{r.stats.nTrades}</td>
                            <td className={`text-center px-2 py-1 ${r.stats.hitRate >= 0.5 ? "text-green-400" : "text-red-400"}`}>{fmtPct(r.stats.hitRate)}</td>
                            <td className={`text-center px-2 py-1 ${sharpeColor(r.stats.sharpe)}`}>{fmtNum(r.stats.sharpe)}</td>
                            <td className={`text-center px-2 py-1 ${signedColor(r.stats.totalReturn)}`}>{fmtPctSigned(r.stats.totalReturn)}</td>
                            <td className="text-right px-2 py-1 whitespace-nowrap">
                              <Hinted id={`plot-on-charts-screen-${r.ticker}`} hint={DUALMA_PLOT_SCREEN}><button
                                type="button"
                                className={miniBtnCls}
                                data-testid={`plot-on-charts-screen-${r.ticker}`}
                                disabled={!plottable(r.ticker) || !screenCfg}
                               
                                onClick={() => {
                                  if (!screenCfg) return;
                                  plotRow(r.ticker, screenCfg.params, r.lastEntry ? [{ date: r.lastEntry.date, direction: r.lastEntry.side === "long" ? "up" : "down", label: `${r.lastEntry.side} entry` }] : undefined);
                                }}
                              >
                                <LineChartIcon className="w-3 h-3" /> Plot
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
