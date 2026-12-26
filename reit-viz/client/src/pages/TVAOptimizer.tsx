// Reconstructed from recovered-bundle/TVAOptimizer-D4A65F3C.js on 2026-06-11
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
  getScoreWeights,
  createDateRangeFromPreset,
  DATE_PRESETS,
  summarizeSignals,
  computeCompositeScore,
  computeForwardProfile,
  pickBestByRankMode,
  rankValueByMode,
  hitRateColor,
  pctSigned,
  scoreTextColor,
  scoreBackgroundColor,
  FORWARD_HORIZONS,
  defaultInputSelection,
  isBasketTicker,
  RANK_BY_OPTIONS,
} from "@/lib/forwardReturns";
import { filterByDateRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { getTickers, getDates, getTickerRaw } from "@/lib/dataService";
import { getDailyIndexFromWeekly } from "@/lib/getDailyIndexFromWeekly";
import { weeklyDownsample, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency, type Frequency } from "@/lib/useFrequency";
import { TVA_DEFAULTS, TVA_FREQS, TVA_SCREEN_DEFAULTS, tvaEnabledSignalTypes, tvaResample, tvaScreenSpec } from "@/lib/tvaDefaults";
import { firingScreenSummary } from "@/lib/screenAlertDefaults";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/tvaOptimizer"; // registers the control-hint catalog
import { BasketTickerPill } from "@/components/BasketTickerPill";
import { BasketPicker } from "@/components/BasketPicker";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Button } from "@/components/ui/button";
import { Download, LineChart, Filter } from "lucide-react";
import * as React from "react";
import "@/lib/harsi";
import { tvaCompute } from "@/lib/engine/charts";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// TVA has NO Charts renderer: "Plot" hands off dated entries only (from a
// Screen run or the Evaluate result). "Screen" re-runs the sweep on the current
// Optimize scope restricted to the config's signal type (the TVA kernel sweeps
// its fixed length/smo/mult/threshold grid and cannot take a single config) and
// records, per ticker, when the EXACT config last fired via detectTvaSignals —
// cheap, single-config — so the list can be filtered to names firing now.
// Firing helpers: lib/screenFiring.ts; series prep + exact-config firing: lib/tvaEngine.ts.
// Hover text for Plot / Screen lives in lib/hints/tvaOptimizer.ts.
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);
import { buildBacktestResult as buildEvalResult, EvaluatorPanelResult, EvaluatorPanelLoader as HitConditionsPanel } from "@/components/EvaluatorPanel";
const EvalResultPanel = EvaluatorPanelResult;

// tva compute function
const computeTva = tvaCompute as any;

// Sweep kernel + grid constants/types now live in lib/tvaSweep.ts, shared
// with workers/tvaSweep.worker.ts.
import {
  SIGNAL_TYPES,
  LENGTH_OPTIONS,
  SMO_OPTIONS,
  MULT_OPTIONS,
  THRESHOLD_OPTIONS,
  MIN_HISTORY_DAILY,
  MIN_HISTORY_WEEKLY,
  MIN_SIGNALS,
  TOP_N,
  detectTvaSignals,
  formatOsSignal,
  runTvaSweep,
  type TvaParams,
  type TvaDirectionResult,
  type TvaConfigResult,
  type TvaPriceContext,
  type TvaTickerResult,
  type SkippedEntry,
  type TvaSweepPayload,
  type TvaSweepResult,
} from "@/lib/tvaSweep";

/** Universe ranking adapter: the live run's full rankEntries, else (reloaded
 *  run) one entry per kept config per direction. */
const tvaRankExtract = (row: TvaTickerResult): RankEntry[] =>
  row?.rankEntries ??
  (Array.isArray(row?.configs) ? row.configs : []).flatMap((c: TvaConfigResult) =>
    (c.directions ?? []).map((d: TvaDirectionResult): RankEntry => ({
      label: c.configLabel,
      config: { length: c.length, smo: c.smo, mult: c.mult, threshold: c.threshold, signalType: c.signalType },
      side: d.direction === "short" ? "short" : "long",
      score: Number(d.composite?.score) || 0,
      count: d.summary?.count ?? 0,
      avgReturn: d.summary?.avgReturn,
      hitRate: d.summary?.hitRate,
    })));
import { createSweepPool } from "@/lib/sweepPool";
import { buildFiringInfo, firingMatches, type FiringInfo, type FiringFilter } from "@/lib/screenFiring";
import { loadTvaWork, tvaScreenFiring, fetchYahooVolumesByDate } from "@/lib/tvaEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { MaPairRankRow, RankEntry } from "@/lib/maPairRanking";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { alertRange, alertPresetKey } from "@/lib/alerts";





// ── Component ──────────────────────────────────────────────────────────────────

// ── Column-filter definitions (module level → stable identities) ──
const TVA_RESULT_COLUMNS: FilterColumn<any>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (e) => e.ticker },
  { key: "name", type: "text", label: "Name", get: (e) => e.name },
  { key: "signal", type: "cat", label: "TVA state now", get: (e) => formatOsSignal(e.currentOs) },
  { key: "dir", type: "cat", label: optFilterLabel("side"), get: (e) => (e.bestDirection ? String(e.bestDirection).toUpperCase() : null) },
  { key: "score", type: "num", label: optFilterLabel("score"), get: (e) => e.bestScore },
  { key: "config", type: "text", label: optFilterLabel("bestConfig"), get: (e) => e.bestConfigLabel },
];
type TvaConfigRow = { c: any; dir: any };
const TVA_CONFIG_COLUMNS: FilterColumn<TvaConfigRow>[] = [
  { key: "config", type: "text", label: optFilterLabel("config"), get: (r) => r.c.configLabel },
  { key: "dir", type: "cat", label: optFilterLabel("side"), get: (r) => (r.dir.direction === "long" ? "L" : "S") },
  { key: "sigs", type: "num", label: optFilterLabel("signals"), get: (r) => r.dir.summary.count },
  { key: "score", type: "num", label: "Composite score", get: (r) => r.dir.composite.score },
  ...(FORWARD_HORIZONS as unknown as any[]).map((h: any): FilterColumn<TvaConfigRow> => ({
    key: `hit-${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label }),
    get: (r) => { const v = r.dir.summary.hitRate[h.label]; return v == null ? null : v * 100; },
  })),
  ...(FORWARD_HORIZONS as unknown as any[]).map((h: any): FilterColumn<TvaConfigRow> => ({
    key: `ret-${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }),
    get: (r) => { const v = r.dir.summary.avgReturn[h.label]; return v == null ? null : v * 100; },
  })),
];

export default function TVAOptimizer() {
  const [allTickers, setAllTickers] = useState<any[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [runMode, setRunMode] = useState<"single" | "universe" | "pair" | "pairCombo" | "basket">("single");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState<"stocks" | "combined">("tva-basket-mode", "stocks");
  const { baskets } = useBaskets();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [inputSelection, setInputSelection] = usePersistedState<any>("tva-input-selection", defaultInputSelection);
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<TvaTickerResult>("tva:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as TvaTickerResult[]);
  const rank = useUniverseRanking({ storageKey: "tva:pairRanking", results, running, extract: tvaRankExtract, partialNote: "from the saved run (each name's top 6 configs only): re-run for the full ranking" });
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("tva-optimizer");
  const scoreWeights = useMemo(() => ({ ...(getScoreWeights as any)(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [filterText, setFilterText] = useState("");
  // Column filters: per-ticker results list + the expanded ticker's config grid
  // (only one ticker expands at a time, so one filter state serves it).
  const cfResults = useColumnFilters<any>(TVA_RESULT_COLUMNS, { persistKey: "tva-opt-results" });
  const cfConfigs = useColumnFilters<TvaConfigRow>(TVA_CONFIG_COLUMNS, { persistKey: "tva-opt-configs" });
  const [expandedRows, setExpandedRows] = useState(new Set<string>());
  const toggleRow = useCallback((key: string) => {
    setExpandedRows(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);
  const [datePreset, setDatePreset] = useState(TVA_DEFAULTS.datePreset);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // from 2000 to today (createDateRange's own default), so a first run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState<{ start: string; end: string }>(() => (createDateRangeFromPreset as any)(TVA_DEFAULTS.datePreset));
  const [targetReturn, setTargetReturn] = useState(TVA_DEFAULTS.targetReturn);
  const [includeRegime, setIncludeRegime] = useState(TVA_DEFAULTS.includeRegime);
  const [includeThreshold, setIncludeThreshold] = useState(TVA_DEFAULTS.includeThreshold);
  const [includeDivergence, setIncludeDivergence] = useState(TVA_DEFAULTS.includeDivergence);
  const [view, setView] = useState<"optimize" | "evaluate">("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("tva:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceCtx, setEvalPriceCtx] = useState<TvaPriceContext | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  // Why an Evaluate produced nothing (silent early-returns looked like a dead button).
  const [evalNote, setEvalNote] = useState("");
  const [signalType, setSignalType] = useState(TVA_SCREEN_DEFAULTS.signalType);
  const [length, setLength] = useState(TVA_SCREEN_DEFAULTS.length);
  const [smo, setSmo] = useState(TVA_SCREEN_DEFAULTS.smo);
  const [mult, setMult] = useState(TVA_SCREEN_DEFAULTS.mult);
  const [threshold, setThreshold] = useState(TVA_SCREEN_DEFAULTS.threshold);
  const [minHold, setMinHold] = useState(0);
  // Screen-this-config: pending spec + per-ticker firing info (in-memory).
  const screenRef = useRef<{ params: TvaParams; label: string } | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<{ params: TvaParams; label: string } | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(TVA_SCREEN_DEFAULTS.firingBars);

  const cancelRef = useRef(false);
  const tickerInitRef = useRef(false);

  const { universeTickers } = useUniverse();
  const filteredAllTickers = useMemo(
    () => (universeTickers ? allTickers.filter(e => universeTickers.has(e.ticker)) : allTickers),
    [allTickers, universeTickers]
  );

  const classFilter = useOptimizerClassFilter(filteredAllTickers, runMode === "universe", "tva-clf");
  const pairComboPicker = usePairComboPicker(filteredAllTickers.map(e => e.ticker), runMode === "pairCombo", "tva-pc");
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
  const filteredTickers = pinnedUniverse;

  // D / W / M only: the engine scores a weekly / monthly signal at its week- / month-end
  // daily close either way, so W/D and M/D were duplicates of W and M (frequency plan B11).
  const { frequency, frequencyUI, setFrequency } = useFrequency("tva", TVA_DEFAULTS.frequency, running, TVA_FREQS);
  const resampleMode = tvaResample(frequency);

  useEffect(() => {
    (getTickers as any)().then((tickers: any[]) => {
      setAllTickers(tickers);
      if (tickers.length > 0 && !tickerInitRef.current) {
        setSelectedTicker(tickers[0].ticker);
        tickerInitRef.current = true;
      }
      if (tickers.length > 0) {
        setPairTickerA(prev => prev || tickers[0].ticker);
        setPairTickerB(prev => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  const getWorkspaceState = useCallback(() => ({
    selectedTicker,
    pairTickerA,
    pairTickerB,
    basketTickers,
    basketSourceId,
    basketMode,
    mode: runMode,
    frequency,
    targetReturn,
    includeRegime,
    includeThreshold,
    includeDivergence,
    pairCombo: pairComboPicker.serialize(),
    inputSelection,
    expandedTicker,
    sortBy,
    expandedRows: [...expandedRows],
    colFilters: cfResults.filters,
    colFiltersConfigs: cfConfigs.filters,
    universePin: universePin.serialize(),
  }), [selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, runMode, frequency, targetReturn, includeRegime, includeThreshold, includeDivergence, pairComboPicker, inputSelection, expandedTicker, sortBy, expandedRows, cfResults.filters, cfConfigs.filters, universePin.serialize, basketSourceId]);

  const restoreWorkspaceState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    // Only restore a NON-EMPTY ticker: a saved "" would clobber the
    // auto-selected ticker and set tickerInitRef, leaving single-mode Run a
    // silent no-op until the user picks one manually (every other optimizer
    // guards this with truthiness too).
    if (typeof state.selectedTicker === "string" && state.selectedTicker) { setSelectedTicker(state.selectedTicker); tickerInitRef.current = true; }
    if (typeof state.pairTickerA === "string") setPairTickerA(state.pairTickerA);
    if (typeof state.pairTickerB === "string") setPairTickerB(state.pairTickerB);
    if (state.mode === "single" || state.mode === "universe" || state.mode === "pair" || state.mode === "pairCombo" || state.mode === "basket") setRunMode(state.mode);
    if (state.pairCombo) pairComboPicker.hydrate(state.pairCombo);
    if (Array.isArray(state.basketTickers)) setBasketTickers(state.basketTickers.filter((t: any) => typeof t === "string"));
    if (typeof state.basketSourceId === "string") setBasketSourceId(state.basketSourceId);
    if (state.basketMode === "stocks" || state.basketMode === "combined") setBasketMode(state.basketMode);
    if (state.frequency === "daily" || state.frequency === "weekly" || state.frequency === "monthly" || state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily") setFrequency(state.frequency as any);
    else if (state.timeframe === "weekly") setFrequency("weekly");
    if (typeof state.targetReturn === "number") setTargetReturn(state.targetReturn);
    if (typeof state.includeRegime === "boolean") setIncludeRegime(state.includeRegime);
    if (typeof state.includeThreshold === "boolean") setIncludeThreshold(state.includeThreshold);
    if (typeof state.includeDivergence === "boolean") setIncludeDivergence(state.includeDivergence);
    if (state.inputSelection && typeof state.inputSelection === "object") {
      const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes
      if (sel) setInputSelection(sel);
    }
    if (typeof state.expandedTicker === "string" || state.expandedTicker === null) setExpandedTicker(state.expandedTicker);
    if (typeof state.sortBy === "string") setSortBy(state.sortBy);
    if (Array.isArray(state.expandedRows)) setExpandedRows(new Set(state.expandedRows.filter((t: any) => typeof t === "string")));
    if (state.colFilters !== undefined) cfResults.setAll(state.colFilters);
    if (state.colFiltersConfigs !== undefined) cfConfigs.setAll(state.colFiltersConfigs);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [pairComboPicker, setBasketMode, setFrequency, setInputSelection, cfResults.setAll, cfConfigs.setAll, universePin.hydrate]);

  const [wsSave, wsLoad] = useRankWorkspace(getWorkspaceState, restoreWorkspaceState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("tva-optimizer", wsSave, wsLoad);

  // Presets capture settings only — not the run target or view state.
  const captureForPreset = useCallback(() => {
    const { selectedTicker: _t, pairTickerA: _a, pairTickerB: _b, expandedTicker: _e, sortBy: _s, expandedRows: _x, ...rest } = getWorkspaceState() as any;
    return rest;
  }, [getWorkspaceState]);

  const enabledSignalTypes = useMemo(() => tvaEnabledSignalTypes({ includeRegime, includeThreshold, includeDivergence }), [includeRegime, includeThreshold, includeDivergence]);

  const handleCancel = useCallback(() => { cancelRef.current = true; }, []);

  // ── Evaluate single setup ──────────────────────────────────────────────────

  const handleEvaluate = useCallback(async () => {
    if (evaluating) return;
    setEvalNote(""); setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceCtx(null);
    try {
      if (runMode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
        setEvaluating(false); return;
      }
      if (runMode === "single" && !selectedTicker) { setEvaluating(false); return; }

      const globalDates = await (getDates as any)();
      let prices: number[], volumes: number[], highs: number[], lows: number[], dates: string[], globalIndices: number[];
      let rawVolumes: number[] | null = null;

      if (runMode === "pair") {
        const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
        if (!ratio || ratio.indices.length < MIN_HISTORY_DAILY) { setEvaluating(false); return; }
        const rawA = withPriceVariant(await (fetchTickerOHLCV as any)(pairTickerA), priceVariantOf(inputSelection));
        if (!rawA) { setEvaluating(false); return; }
        const filteredA = (filterByDateRange as any)(rawA, dateRange);
        const volMap = new Map<string, number>();
        for (let i = 0; i < filteredA.dates.length; i++) {
          const v = filteredA.volumes[i];
          if (Number.isFinite(v) && v > 0) volMap.set(filteredA.dates[i], v);
        }
        dates = ratio.indices.map((idx: number) => globalDates[idx] || "");
        const volArr = dates.map((d: string) => volMap.get(d) ?? 0);
        prices = ratio.prices.slice(); volumes = volArr;
        highs = prices.slice(); lows = prices.slice(); globalIndices = ratio.indices.slice();
      } else if (runMode === "basket") {
        if (basketTickers.length === 0) { setEvaluating(false); return; }
        if (basketMode === "combined") {
          const def = (buildBasketOhlc as any)(basketTickers, baskets);
          const data = await (getBasketOhlc as any)(def, dateRange);
          if (!data || data.closes.length < MIN_HISTORY_DAILY) { setEvaluating(false); return; }
          prices = data.closes; volumes = data.volumes; rawVolumes = data.volumes;
          highs = data.highs; lows = data.lows; dates = data.priceDates;
          const idxMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
          globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
        } else {
          const raw = withPriceVariant(await (fetchTickerOHLCV as any)(basketTickers[0]), priceVariantOf(inputSelection));
          if (!raw) { setEvaluating(false); return; }
          const filtered = (filterByDateRange as any)(raw, dateRange);
          if (filtered.adjCloses.length < MIN_HISTORY_DAILY) { setEvaluating(false); return; }
          prices = filtered.adjCloses; volumes = filtered.volumes; rawVolumes = filtered.volumes;
          highs = filtered.highs.map((h: number, i: number) => {
            const c = filtered.closes[i], adj = filtered.adjCloses[i];
            return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? h * (adj / c) : h;
          });
          lows = filtered.lows.map((lo: number, i: number) => {
            const c = filtered.closes[i], adj = filtered.adjCloses[i];
            return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? lo * (adj / c) : lo;
          });
          dates = filtered.dates.slice(0, filtered.adjCloses.length);
          const idxMap = new Map<string, number>();
          for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
          globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
        }
      } else {
        const ticker = runMode === "single" ? selectedTicker : (filteredAllTickers[0]?.ticker ?? "");
        if (!ticker) { setEvalNote("Pick a ticker first."); setEvaluating(false); return; }
        const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
        if (!raw) { setEvalNote(`No price history for ${ticker}.`); setEvaluating(false); return; }
        const filtered = (filterByDateRange as any)(raw, dateRange);
        if (filtered.adjCloses.length < MIN_HISTORY_DAILY) { setEvalNote(`${ticker}: fewer than ${MIN_HISTORY_DAILY} daily bars in the selected range.`); setEvaluating(false); return; }
        // Workbook OHLCV volume = "Volume (shares)" (Bloomberg); names without it fall back to Yahoo
        // volumes by date (the scan path already does), and say so instead of
        // returning silently when neither source has any.
        const sumVol = (arr: number[]) => arr.reduce((a: number, v: number) => a + (Number.isFinite(v) ? v : 0), 0);
        let vols: number[] = filtered.volumes;
        if (sumVol(vols) <= 0) {
          const ym = await fetchYahooVolumesByDate(ticker);
          vols = (filtered.dates as string[]).map((d) => ym.get(String(d).slice(0, 10)) ?? 0);
        }
        if (sumVol(vols) <= 0) { setEvalNote(`No daily volume for ${ticker} — TVA needs volume (neither the workbook nor the alert price store has any).`); setEvaluating(false); return; }
        prices = filtered.adjCloses; volumes = vols; rawVolumes = vols;
        highs = filtered.highs.map((h: number, i: number) => {
          const c = filtered.closes[i], adj = filtered.adjCloses[i];
          return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? h * (adj / c) : h;
        });
        lows = filtered.lows.map((lo: number, i: number) => {
          const c = filtered.closes[i], adj = filtered.adjCloses[i];
          return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? lo * (adj / c) : lo;
        });
        dates = filtered.dates.slice(0, filtered.adjCloses.length);
        const idxMap = new Map<string, number>();
        for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
        globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
      }

      // Weekly / monthly: detect on coarse bars (summed volume), then score each signal at its
      // week- / month-end DAILY close, the same way the grid does (tvaEngine.loadTvaWork).
      // Pairs stay daily (the engine forces it).
      let sigPrices = prices, sigVolumes = volumes;
      let toDaily: number[] | null = null;
      if ((resampleMode === "weekly" || resampleMode === "monthly") && runMode !== "pair") {
        const ds = (weeklyDownsample as any)({ dates, closes: prices, adjCloses: prices, highs, lows, volumes }, resampleMode);
        if (ds.adjCloses.length < (resampleMode === "monthly" ? 24 : MIN_HISTORY_WEEKLY)) {
          setEvalNote(`Fewer than ${resampleMode === "monthly" ? 24 : MIN_HISTORY_WEEKLY} ${resampleMode} bars in the selected range.`);
          setEvaluating(false); return;
        }
        sigPrices = ds.adjCloses; sigVolumes = ds.volumes; toDaily = ds.dailyIndexMap;
      }
      const signals = detectTvaSignals(sigPrices, sigVolumes, { length, smo, mult, threshold, signalType });
      const side = evalSide === "long" ? "long" : "short";
      const coarseIdx = evalSide === "long" ? signals.longIdx.slice() : signals.shortIdx.slice();
      const signalIdx = toDaily ? coarseIdx.map((i: number) => toDaily![i] ?? -1).filter((i: number) => i >= 0) : coarseIdx;
      signalIdx.sort((a: number, b: number) => a - b);

      const evalRes = (buildEvalResult as any)(prices, dates, signalIdx, side, targetReturn, minHold, null, "3M");
      setEvalResult(evalRes);
      setEvalRanKey(startKey);
      setEvalPriceCtx({
        prices,
        highs,
        lows,
        volumes: runMode === "pair" ? volumes : rawVolumes,
        dates,
        globalIndices,
        benchmarkPrices: null,
        mode: runMode === "pair" ? "pair" : "single",
        pairLegA: runMode === "pair" ? pairTickerA : undefined,
        pairLegB: runMode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [inputSelection, evaluating, runMode, selectedTicker, pairTickerA, pairTickerB, filteredAllTickers, basketTickers, basketMode, baskets, dateRange, length, smo, mult, threshold, signalType, evalSide, targetReturn, minHold, resampleMode]);

  // ── Run optimization ───────────────────────────────────────────────────────

  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { tickerEntries: Array<{ ticker: string; name: string; pairA?: string; pairB?: string }>; combinedBasketDef: any } => {
    let tickerEntries: Array<{ ticker: string; name: string; pairA?: string; pairB?: string }>;
    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickerEntries: [], combinedBasketDef: null };
      const label = `${pairTickerA}/${pairTickerB}`;
      tickerEntries = [{ ticker: label, name: label }];
    } else if (runMode === "single") {
      const found = filteredAllTickers.find(t => t.ticker === selectedTicker);
      tickerEntries = found ? [found] : (selectedTicker ? [{ ticker: selectedTicker, name: selectedTicker }] : []);
    } else if (runMode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { tickerEntries: [], combinedBasketDef: null };
        const def = (buildBasketOhlc as any)(basketTickers, baskets);
        tickerEntries = [{ ticker: `BASKET:${def.name}`, name: `BASKET:${def.name}` }];
      } else {
        tickerEntries = basketTickers.map(t => filteredAllTickers.find(e => e.ticker.toUpperCase() === t.toUpperCase()) ?? { ticker: t, name: t });
      }
    } else if (runMode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) return { tickerEntries: [], combinedBasketDef: null };
      tickerEntries = pairComboPicker.pairs.map((p: any) => ({ ticker: p.label, name: p.label, pairA: p.a, pairB: p.b }));
    } else {
      tickerEntries = filteredTickers;
    }
    const combinedBasketDef = runMode === "basket" && basketMode === "combined" ? (buildBasketOhlc as any)(basketTickers, baskets) : null;
    return { tickerEntries, combinedBasketDef };
  };

  const handleRun = useCallback(async () => {
    if (running) return;
    // Screen-this-config: a pending spec restricts THIS run to the config's
    // signal type and records per-ticker firing info; a normal run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    const runSignalTypes = screen ? [screen.params.signalType] : enabledSignalTypes;
    cancelRef.current = false;
    setRunning(true);
    setResults([]);
    if (!screen) rank.clear();
    setSkipped([]);
    setExpandedTicker(null);

    const { tickerEntries, combinedBasketDef } = buildRunList();
    if (tickerEntries.length === 0) { setRunning(false); return; }

    if (runSignalTypes.length === 0) {
      setSkipped([{ ticker: "ALL", reason: "No signal type selected" }]);
      setRunning(false);
      return;
    }

    setProgress({ current: 0, total: tickerEntries.length });

    const allSkipped: SkippedEntry[] = [];
    const globalDates = (runMode === "pair" || runMode === "pairCombo") ? await (getDates as any)() : [];

    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/tvaSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (TvaTickerResult | null)[] = new Array(tickerEntries.length).fill(null);
    let completed = 0;
    const flush = () => setResults(slots.filter((r): r is TvaTickerResult => r != null));

    const runItem = async (s: number) => {
      const entry = tickerEntries[s];
      try {
        const work = await loadTvaWork(entry, {
          runMode, resampleMode, frequency: frequency as string, dateRange, pairTickerA, pairTickerB, variant: priceVariantOf(inputSelection),
        }, { globalDates, combinedBasketDef });
        if ("skip" in work) {
          allSkipped.push({ ticker: entry.ticker, reason: work.skip });
          return;
        }
        let { freq, workPrices, workVolumes, dailyPrices, rawVolumes2, workDates, workGlobalIndices, weeklyResult, weeklyResampled } = work;
        const legA = runMode === "pairCombo" ? entry.pairA! : pairTickerA;
        const legB = runMode === "pairCombo" ? entry.pairB! : pairTickerB;
        // Grid search runs in a worker; inline fallback is the same kernel.
        const payload: TvaSweepPayload = {
          workPrices, workVolumes, dailyPrices, weeklyResult, weeklyResampled,
          frequency: frequency as string, freq, enabledSignalTypes: runSignalTypes, targetReturn,
        };
        const sweep = await sweepPool.run<TvaSweepResult>(
          { type: "run", payload },
          () => runTvaSweep(payload),
        );
        if (!sweep) {
          allSkipped.push({ ticker: entry.ticker, reason: "no signals met thresholds" });
          return;
        }
        if (screen) firingMap.set(entry.ticker, tvaScreenFiring(work, screen.params));
        const { topConfigs, bestConfigLabel, bestDirection, bestScore, currentOs, currentBullP, currentBearP } = sweep;

        const finalDailyPrices = (runMode === "pair" || runMode === "pairCombo") ? workPrices : dailyPrices;
        let finalDates: string[];
        let finalGlobalIndices: number[];

        if (runMode !== "pair" && runMode !== "pairCombo" && (freq === "weekly" || freq === "monthly") && !(frequency as string).endsWith("_on_daily")) {
          try {
            const gDates = globalDates.length > 0 ? globalDates : await (getDates as any)();
            if (globalDates.length === 0) globalDates.push(...gDates);
            const raw2 = withPriceVariant(await (fetchTickerOHLCV as any)(entry.ticker), priceVariantOf(inputSelection));
            finalDates = raw2 ? raw2.dates : workDates;
            const gMap = new Map<string, number>();
            for (let i = 0; i < gDates.length; i++) gMap.set(gDates[i], i);
            finalGlobalIndices = finalDates.map((d: string) => gMap.get(d) ?? -1);
          } catch {
            finalDates = workDates;
            finalGlobalIndices = workDates.map(() => -1);
          }
        } else {
          finalDates = (runMode === "pair" || runMode === "pairCombo") ? workDates : workDates;
          finalGlobalIndices = workGlobalIndices;
        }

        const priceCtx: TvaPriceContext = {
          prices: finalDailyPrices,
          highs: finalDailyPrices.slice(),
          lows: finalDailyPrices.slice(),
          volumes: (runMode === "pair" || runMode === "pairCombo") ? workVolumes : rawVolumes2,
          dates: finalDates,
          globalIndices: finalGlobalIndices,
          benchmarkPrices: null,
          mode: (runMode === "pair" || runMode === "pairCombo") ? "pair" : "single",
          pairLegA: (runMode === "pair" || runMode === "pairCombo") ? legA : undefined,
          pairLegB: (runMode === "pair" || runMode === "pairCombo") ? legB : undefined,
        };

        slots[s] = {
          ticker: entry.ticker,
          name: entry.name || entry.ticker,
          configs: topConfigs,
          rankEntries: sweep.rankEntries,
          bestConfigLabel,
          bestDirection,
          bestScore,
          currentOs,
          currentBullP,
          currentBearP,
          priceContext: priceCtx,
        };
      } catch (err: any) {
        allSkipped.push({ ticker: entry.ticker, reason: err?.message || "error" });
      } finally {
        completed++;
        setProgress({ current: completed, total: tickerEntries.length });
        if (completed % 3 === 0 || completed === tickerEntries.length) {
          flush();
          if (screen) setScreenFiring(new Map(firingMap));
        }
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickerEntries.length) }, async () => {
        while (nextIdx < tickerEntries.length && !cancelRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    setSkipped(allSkipped);
    flush();
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) persistResults(slots.filter(Boolean) as any);
    if (!screen) rank.finish(slots.filter(Boolean));
    if (screen) setScreenFiring(new Map(firingMap));
    setRunning(false);
  }, [rank.clear, rank.finish, inputSelection, running, runMode, filteredAllTickers, selectedTicker, pairTickerA, pairTickerB, basketTickers, basketMode, baskets, filteredTickers, enabledSignalTypes, targetReturn, frequency, resampleMode, dateRange, pairComboPicker.pairs]);
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  // ── Research → Charts / Screen hand-offs ──
  const configParams = (c: any): TvaParams => ({
    length: c.length, smo: c.smo, mult: c.mult, threshold: c.threshold ?? 0.5, signalType: c.signalType,
  });

  /** Plot a row's dated entries (TVA has no Charts indicator; needs a Screen run for this row). */
  const plotRowOnCharts = useCallback((ticker: string, cfg: any) => {
    const info = screenFiring.get(ticker);
    if (!canPlotTicker(ticker) || !info || info.signals.length === 0) return;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker,
      label: `TVA ${cfg?.configLabel ?? screenLabel ?? ""}`.trim(),
      source: "research:tva",
      indicators: [],
      signals: info.signals,
    });
  }, [inputSelection, screenFiring, screenLabel]);

  /** Copy a row's best config into the Evaluate inputs and re-run the sweep on the current scope for that signal type + exact-config firing. */
  const screenConfig = useCallback((cfg: any) => {
    if (running || !cfg) return;
    const p = configParams(cfg);
    setSignalType(p.signalType); setLength(p.length); setSmo(p.smo); setMult(p.mult); setThreshold(p.threshold);
    setFiringFilter("recent");
    screenRef.current = { params: p, label: cfg.configLabel ?? `${p.signalType} L=${p.length} smo=${p.smo} m=${p.mult}` };
    void handleRun();
  }, [running, handleRun]);
  /** Universe ranking → Screen: the real config (by label) from the name where it scored best; the ranking's identity config has the same fields. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs?.find((c) => c.configLabel === r.label) ?? (r.config ? { ...r.config, configLabel: r.label } : undefined);
    if (cfg) screenConfig(cfg);
  };

  const evalPlotTicker = useMemo(() => {
    const t = runMode === "pair" ? "" : runMode === "single" ? selectedTicker : runMode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : filteredAllTickers[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [runMode, selectedTicker, basketMode, basketTickers, filteredAllTickers]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, signalType, length, smo, mult, threshold]),
    [evalPlotTicker, evalSide, signalType, length, smo, mult, threshold]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    if (signals.length === 0) return;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalPlotTicker,
      label: `TVA ${SIGNAL_TYPES.find((s) => s.key === signalType)?.label ?? signalType} L=${length} smo=${smo} m=${mult}${signalType === "threshold_cross" ? ` k=${threshold}` : ""}`,
      source: "research:tva",
      indicators: [],
      signals,
    });
  }, [inputSelection, evalResult, evalPlotTicker, evalPlotStale, evalSide, signalType, length, smo, mult, threshold]);

  // ── Sorted/filtered results ────────────────────────────────────────────────

  const rankedResults = useMemo(() => {
    return results.map(e => {
      const sortedConfigs = [...e.configs.map((c: any) => {
        let best = -Infinity, bestRank = -Infinity, bestDir = c.directions[0];
        for (const dir of c.directions) {
          const side = dir.direction === "long" ? "buy" : "sell";
          // Rank by picks the direction/config; the shown Score stays the 0–100 blend.
          const rk = rankValueByMode(dir.summary, dir.composite.score, side, scoreWeights);
          if (rk > bestRank) { bestRank = rk; best = (pickBestByRankMode as any)(dir.summary, dir.composite.score, side, scoreWeights); bestDir = dir; }
        }
        return { ...c, bestScore: best, bestRank, bestDirection: bestDir.direction };
      })].sort((a: any, b: any) => (b.bestRank ?? b.bestScore) - (a.bestRank ?? a.bestScore));
      const top = sortedConfigs[0];
      return { ...e, configs: sortedConfigs, bestScore: top ? top.bestScore : e.bestScore, bestDirection: top ? top.bestDirection : e.bestDirection, bestConfigLabel: top ? top.configLabel : e.bestConfigLabel };
    });
  }, [results, scoreWeights]);

  // Page-level filters (text box + firing) → baseResults → column filters → sort.
  const baseResults = useMemo(() => {
    const q = filterText.trim().toUpperCase();
    let list = rankedResults;
    if (q) list = list.filter(e => e.ticker.toUpperCase().includes(q) || e.name.toUpperCase().includes(q));
    // "Firing now" filter — TVA's Current Signal is a regime (BULL/BEAR), not an
    // event, so without Screen data nothing counts as firing today.
    if (firingFilter !== "all") list = list.filter(e => firingMatches(screenFiring.get(e.ticker), false, firingFilter, firingBars));
    return list;
  }, [rankedResults, filterText, firingFilter, firingBars, screenFiring]);

  const displayResults = useMemo(() => {
    const sorted = [...cfResults.apply(baseResults)];
    sorted.sort((a, b) =>
      sortBy === "ticker" ? a.ticker.localeCompare(b.ticker)
        : sortBy === "signal" ? formatOsSignal(a.currentOs).localeCompare(formatOsSignal(b.currentOs))
        : b.bestScore - a.bestScore
    );
    return sorted;
  }, [baseResults, cfResults.apply, sortBy]);

  // Expanded ticker's config × direction grid (rows for the column filters).
  const expandedConfigRows = useMemo<TvaConfigRow[]>(() => {
    const e = expandedTicker ? rankedResults.find(r => r.ticker === expandedTicker) : null;
    return e ? e.configs.flatMap((c: any) => c.directions.map((dir: any) => ({ c, dir }))) : [];
  }, [rankedResults, expandedTicker]);
  const shownConfigRows = useMemo(() => cfConfigs.apply(expandedConfigRows), [cfConfigs.apply, expandedConfigRows]);

  // ── CSV export ─────────────────────────────────────────────────────────────

  const handleExportCsv = useCallback(() => {
    const rows: any[][] = [
      ["Ticker", "Name", "Current OS", "Current Bull P", "Current Bear P", "Current Signal", "Best Config", "Best Direction", "Best Score",
        ...(FORWARD_HORIZONS as unknown as any[]).flatMap(({ label }: any) => [`HitRate_${label}`, `AvgRet_${label}`, `PF_${label}`])]
    ];
    for (const e of displayResults) {
      const topConf = e.configs[0];
      if (!topConf) continue;
      const topDir = topConf.directions.find((d: any) => d.direction === e.bestDirection) ?? topConf.directions[0];
      if (!topDir) continue;
      const s = topDir.summary;
      rows.push([e.ticker, e.name, e.currentOs?.toFixed(4) ?? "", e.currentBullP?.toFixed(0) ?? "", e.currentBearP?.toFixed(0) ?? "",
        formatOsSignal(e.currentOs), e.bestConfigLabel, e.bestDirection, e.bestScore.toFixed(1),
        ...(FORWARD_HORIZONS as unknown as any[]).flatMap(({ label }: any) => [
          (s.hitRate[label] * 100).toFixed(1) + "%",
          (s.avgReturn[label] * 100).toFixed(2) + "%",
          (s.profitFactor[label] || 0).toFixed(2),
        ])
      ]);
    }
    const csv = rows.map(r => r.map((v: any) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `tva-optimizer-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }, [displayResults]);

  // ── Computed labels for evaluate ──────────────────────────────────────────

  const evalSetupLabel = useMemo(() => {
    const base = `${SIGNAL_TYPES.find(s => s.key === signalType)?.label ?? signalType} L=${length} smo=${smo} m=${mult}`;
    return signalType === "threshold_cross" ? `${base} k=${threshold}` : base;
  }, [signalType, length, smo, mult, threshold]);

  const evalTickerLabel = useMemo(() =>
    runMode === "pair" ? `${pairTickerA || "A"}/${pairTickerB || "B"}`
      : runMode === "single" ? selectedTicker || "—"
      : filteredAllTickers[0]?.ticker || "—",
    [runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers]
  );

  // ── JSX ────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full text-foreground bg-background">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">TVA Optimizer</h2>
        <div className="flex gap-px">
          <Hinted id="tva-view-optimize"><button
            data-testid="tva-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${view === "optimize" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setView("optimize")}
          >Optimize</button></Hinted>
          <Hinted id="tva-view-evaluate"><button
            data-testid="tva-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${view === "evaluate" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            onClick={() => setView("evaluate")}
          >Evaluate</button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {view === "optimize" ? "Search parameter space by hit rate" : "Score one specific setup"}
        </span>
      </div>

      {view === "evaluate" ? (
        <>
          {/* Evaluate controls */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="tva-eval-mode-single"><button data-testid="tva-eval-mode-single" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === "single" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setRunMode("single")}>Single</button></Hinted>
                  <Hinted id="tva-eval-mode-pair"><button data-testid="tva-eval-mode-pair" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === "pair" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setRunMode("pair")}>Pair</button></Hinted>
                </div>
              </div>

              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={(isBasketTicker as any)(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker tickers={filteredAllTickers} value={(isBasketTicker as any)(selectedTicker) ? "" : selectedTicker} onChange={setSelectedTicker} label="Ticker" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={filteredAllTickers[0]?.ticker ?? null} />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                    <InputSeriesPicker value={inputSelection as any} onChange={setInputSelection as any} family="tva" label="" />
                  </div>
                </div>
              )}

              {runMode === "pair" && (
                <>
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} label="Ticker A" />
                  <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} label="Ticker B" />
                </>
              )}

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="tva-eval-side-long"><button data-testid="tva-eval-side-long" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("long")}>Long</button></Hinted>
                  <Hinted id="tva-eval-side-short"><button data-testid="tva-eval-side-short" className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`} onClick={() => setEvalSide("short")}>Short</button></Hinted>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Type</label>
                <div className="flex gap-px">
                  {SIGNAL_TYPES.map(s => (
                    <Hinted key={s.key} id={`tva-eval-signal-${s.key}`}><button data-testid={`tva-eval-signal-${s.key}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${signalType === s.key ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                      onClick={() => setSignalType(s.key)}>{s.label}</button></Hinted>
                  ))}
                  <HintExplainer id="tva-signal" />
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Length</label>
                <Hinted id="tva-eval-length"><select data-testid="tva-eval-length" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={length} onChange={e => setLength(parseInt(e.target.value))}>
                  {LENGTH_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                </select></Hinted>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Smo</label>
                <Hinted id="tva-eval-smo"><select data-testid="tva-eval-smo" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={smo} onChange={e => setSmo(parseInt(e.target.value))}>
                  {SMO_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                </select></Hinted>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mult</label>
                <Hinted id="tva-eval-mult"><select data-testid="tva-eval-mult" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={mult} onChange={e => setMult(parseInt(e.target.value))}>
                  {MULT_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                </select></Hinted>
              </div>

              {signalType === "threshold_cross" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Threshold k</label>
                  <Hinted id="tva-eval-threshold"><select data-testid="tva-eval-threshold" className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground" value={threshold} onChange={e => setThreshold(parseFloat(e.target.value))}>
                    {THRESHOLD_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                  </select></Hinted>
                </div>
              )}

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="tva-eval-target"><select data-testid="tva-eval-target" className="text-xs font-mono bg-background border border-border rounded px-2 py-1" value={targetReturn} onChange={e => setTargetReturn(parseFloat(e.target.value))}>
                  {[0.02, 0.03, 0.05, 0.07, 0.1, 0.15].map(v => <option key={v} value={v}>{(v * 100).toFixed(0)}%</option>)}
                </select></Hinted>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="tva-eval-hold"><input data-testid="tva-eval-hold" type="number" min={0} value={minHold} onChange={e => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]" /></Hinted>
              </div>

              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {(DATE_PRESETS as unknown as any[]).map((p: any) => (
                    <Hinted key={p.value} id={`tva-eval-date-preset-${p.value}`}><button data-testid={`tva-eval-date-preset-${p.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                      onClick={() => { setDatePreset(p.value); setDateRange((createDateRangeFromPreset as any)(p.value)); }}
                    >{p.label}</button></Hinted>
                  ))}
                  <Hinted id="tva-eval-date-start" span><DateInput data-testid="tva-eval-date-start" value={dateRange.start}
                    onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
                    className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" /></Hinted>
                  <span className="text-[10px] font-mono text-muted-foreground">→</span>
                  <Hinted id="tva-eval-date-end" span><DateInput data-testid="tva-eval-date-end" value={dateRange.end}
                    onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
                    className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" /></Hinted>
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">&nbsp;</label>
                <Hinted id="tva-eval-run"><button data-testid="tva-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate} disabled={evaluating}>
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
                {evalNote && <div data-testid="tva-eval-note" className="text-[10px] text-amber-400 mt-1 max-w-[18rem]">{evalNote}</div>}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-4 space-y-3">
            {evalResult && (
              <div className="flex items-center gap-2">
                <Hinted id="plot-on-charts-eval"><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={!evalPlotTicker || !(evalResult.signals?.length > 0) || evalPlotStale}
                  onClick={plotEvalOnCharts}
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> Plot entries on Charts
                </button></Hinted>
              </div>
            )}
            <EvalResultPanel result={evalResult} loading={evaluating} setupLabel={evalSetupLabel} tickerLabel={evalTickerLabel} />
            {evalResult && evalPriceCtx && evalResult.profiles.length >= 10 && (
              <HitConditionsPanel
                ticker={evalPriceCtx.mode === "pair" ? evalPriceCtx.pairLegA || "" : selectedTicker || filteredAllTickers[0]?.ticker || ""}
                priceContext={evalPriceCtx}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalSetupLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            )}
          </div>
        </>
      ) : (
        <>
          <PresetBar kind="tva" {...rankPresetProps(captureForPreset, restoreWorkspaceState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />

          {/* Optimize header */}
          <div className="px-4 py-2 border-b border-border flex items-center justify-between bg-card/30 flex-shrink-0">
            <div>
              <h2 className="text-sm font-bold font-mono">TVA Optimizer</h2>
              <p className="text-[10px] font-mono text-muted-foreground">
                Trend Volume Accumulations (LuxAlgo) — grid search across length × smo × mult × threshold × signal type
              </p>
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-end gap-3 px-4 py-2 border-b border-border bg-card/30 flex-shrink-0">
            {/* Mode */}
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
              <div className="flex gap-px">
                {(["single", "universe", "pair", "pairCombo", "basket"] as const).map(m => (
                  <Hinted key={m} id={`optimizer-mode-${m}`}><button
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${runMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                    onClick={() => setRunMode(m)} disabled={running}
                    data-testid={`optimizer-mode-${m}`}
                  >{m === "single" ? "Single Ticker" : m === "universe" ? "Universe" : m === "pair" ? "Pair (A/B)" : m === "pairCombo" ? "Pair Combo" : "Basket"}</button></Hinted>
                ))}
              </div>
            </div>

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
                <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="tva-pin" />
              </div>
            )}

            {runMode === "single" && (
              <div className="flex items-end gap-2">
                <div className="flex items-end gap-2">
                  <div className={(isBasketTicker as any)(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker tickers={filteredAllTickers} value={(isBasketTicker as any)(selectedTicker) ? "" : selectedTicker} onChange={setSelectedTicker} disabled={running} label="Ticker" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill activeTicker={selectedTicker} onSelectTicker={setSelectedTicker} fallbackTicker={filteredAllTickers[0]?.ticker ?? null} />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                    <InputSeriesPicker value={inputSelection as any} onChange={setInputSelection as any} family="tva" label="" />
                  </div>
                </div>
              </div>
            )}

            {runMode === "pair" && (
              <div className="flex items-end gap-2">
                <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerA} onChange={setPairTickerA} disabled={running} label="A" />
                <UnifiedTickerPicker tickers={filteredAllTickers} value={pairTickerB} onChange={setPairTickerB} disabled={running} label="B" />
                <span className="text-[10px] font-mono text-muted-foreground pb-1">
                  Ratio: <span className="text-foreground font-bold">{pairTickerA || "A"}/{pairTickerB || "B"}</span>
                </span>
              </div>
            )}

            {runMode === "basket" && (
              <div className="flex flex-col gap-2">
                <BasketPicker tickers={filteredAllTickers} value={basketTickers} onChange={setBasketTickers} disabled={running} testIdPrefix="tva-basket" sourceId={basketSourceId} onSourceChange={setBasketSourceId} />
                {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="tva-basket-pin" />}
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket Run Mode</label>
                  <div className="flex gap-px" data-testid="tva-basket-mode">
                    {(["stocks", "combined"] as const).map(m => (
                      <Hinted key={m} id={`tva-basket-mode-${m}`}><button data-testid={`tva-basket-mode-${m}`}
                        className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${basketMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                        onClick={() => setBasketMode(m)} disabled={running}
                      >{m === "stocks" ? "Stock by Stock" : "Combined"}</button></Hinted>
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

            {runMode !== "pair" && runMode !== "pairCombo" && frequencyUI}

            {/* Date range */}
            <div className="flex items-center gap-1">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
              <div className="flex items-center gap-0.5">
                {(DATE_PRESETS as unknown as any[]).map((p: any) => (
                  <Hinted key={p.value} id={`tva-date-preset-${p.value}`}><button data-testid={`tva-date-preset-${p.value}`}
                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${datePreset === p.value ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}
                    onClick={() => { setDatePreset(p.value); setDateRange((createDateRangeFromPreset as any)(p.value)); }}
                  >{p.label}</button></Hinted>
                ))}
                <Hinted id="tva-date-start" span><DateInput data-testid="tva-date-start" value={dateRange.start}
                  onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, start: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" /></Hinted>
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <Hinted id="tva-date-end" span><DateInput data-testid="tva-date-end" value={dateRange.end}
                  onChange={v => { setDatePreset("custom"); setDateRange({ ...dateRange, end: v }); }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5" /></Hinted>
              </div>
            </div>

            {/* Target return */}
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target Return</label>
              <Hinted id="tva-target"><select data-testid="tva-target" className="text-xs font-mono bg-background border border-border rounded px-2 py-1" value={targetReturn} onChange={e => setTargetReturn(parseFloat(e.target.value))} disabled={running}>
                {[0.02, 0.03, 0.05, 0.07, 0.1, 0.15].map(v => <option key={v} value={v}>{(v * 100).toFixed(0)}%</option>)}
              </select></Hinted>
            </div>

            {/* Signal types */}
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Types</label>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <Hinted id="tva-signal-regime"><label className="flex items-center gap-1 cursor-pointer"><input data-testid="tva-signal-regime" type="checkbox" checked={includeRegime} onChange={e => setIncludeRegime(e.target.checked)} disabled={running} /> Regime</label></Hinted>
                <Hinted id="tva-signal-threshold"><label className="flex items-center gap-1 cursor-pointer"><input data-testid="tva-signal-threshold" type="checkbox" checked={includeThreshold} onChange={e => setIncludeThreshold(e.target.checked)} disabled={running} /> Threshold</label></Hinted>
                <Hinted id="tva-signal-divergence"><label className="flex items-center gap-1 cursor-pointer"><input data-testid="tva-signal-divergence" type="checkbox" checked={includeDivergence} onChange={e => setIncludeDivergence(e.target.checked)} disabled={running} /> Divergence</label></Hinted>
                <HintExplainer id="tva-signal" />
              </div>
            </div>

            {/* Run/Cancel + CSV */}
            <div className="flex items-end gap-2 ml-auto">
              {running ? (
                <Hinted id="tva-cancel"><button data-testid="tva-cancel" className="text-xs font-mono font-bold px-4 py-1 rounded bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleCancel}>Cancel</button></Hinted>
              ) : (
                <Hinted id="tva-run"><button className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleRun}
                  disabled={runMode === "single" ? !selectedTicker : runMode === "pair" ? !pairTickerA || !pairTickerB || pairTickerA === pairTickerB : filteredTickers.length === 0}
                  data-testid="tva-run">Run Optimization</button></Hinted>
              )}
              <Hinted id="tva-export-csv"><Button data-testid="tva-export-csv" variant="outline" size="sm" onClick={handleExportCsv} disabled={results.length === 0}>
                <Download className="w-3 h-3 mr-1" /> CSV
              </Button></Hinted>
            </div>
          </div>

          {/* Progress */}
          {running && (
            <div className="px-4 py-1 text-[10px] font-mono text-muted-foreground border-b border-border bg-card/20">
              Running… {progress.current} / {progress.total}
              <div className="h-1 bg-background rounded overflow-hidden mt-1">
                <div className="h-full bg-primary transition-all" style={{ width: `${progress.current / Math.max(1, progress.total) * 100}%` }} />
              </div>
            </div>
          )}

          {/* Results */}
          <div className="flex-1 overflow-auto">
            {rankedResults.length > 0 && (
              <div className="sticky top-0 z-10 bg-background">
              <div className="px-4 py-2 flex items-center gap-3 border-b border-border bg-card/10 text-[10px] font-mono">
                <span className="text-muted-foreground">{displayResults.length} tickers</span>
                <Hinted id="tva-filter-text"><input data-testid="tva-filter-text" type="text" placeholder="Filter ticker…" value={filterText} onChange={e => setFilterText(e.target.value)}
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-40" /></Hinted>
                <span className="text-muted-foreground">Sort:</span>
                <Hinted id="tva-sort"><select data-testid="tva-sort" className="text-xs font-mono bg-background border border-border rounded px-2 py-1" value={sortBy} onChange={e => setSortBy(e.target.value)}>
                  <option value="score">Best Score</option>
                  <option value="ticker">Ticker A-Z</option>
                  <option value="signal">Current Signal</option>
                </select></Hinted>
                <div className="flex items-center gap-1">
                  <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                  <Hinted id="tva-rank-by"><select data-testid="tva-rank-by" value={rankBy} onChange={e => setRankBy(e.target.value)}
                    className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5">
                    {(RANK_BY_OPTIONS as unknown as any[]).map((opt: any) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="tva-rank-min-signals" />
                </div>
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
                      screenId="tva-signal"
                      presetKey={alertPresetKey("tva")}
                      getConfig={() => captureForPreset()}
                      route="/tva-optimizer"
                      defaultName={`TVA · ${lastScreen.label}`}
                      getSpec={() => {
                        const { tickerEntries, combinedBasketDef } = buildRunList();
                        if (!tickerEntries.length) return { error: "Nothing in scope to screen." };
                        if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                        return {
                          spec: tvaScreenSpec({
                            tickerEntries, combinedBasketDef, range: alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                            state: { runMode, resampleMode, frequency: frequency as string, dateRange, pairTickerA, pairTickerB },
                            variant: priceVariantOf(inputSelection), screen: lastScreen, targetReturn, firingFilter, firingBars,
                          }),
                          summary: firingScreenSummary(tickerEntries.length, lastScreen.label, firingFilter, firingBars),
                        };
                      }}
                      testIdPrefix="tva-screen-alert"
                    />
                  )}
                </div>
                {skipped.length > 0 && <span className="text-muted-foreground ml-auto">{skipped.length} skipped</span>}
              </div>
              <ColumnFilterBar cf={cfResults} shown={displayResults.length} total={baseResults.length} className="px-4 py-1 border-b border-border" />
              {/* Column header strip (widths mirror the row spans below) */}
              <div className="flex items-center border-b border-border bg-card/30 text-[9px] font-mono uppercase text-muted-foreground" data-testid="tva-results-header">
                <div className="flex-1 min-w-0 px-4 py-1 flex items-center gap-3">
                  <span className="w-16 inline-flex items-center gap-0.5">Ticker<ColumnFilterButton cf={cfResults} columnKey="ticker" rows={baseResults} /></span>
                  <span className="flex-1 inline-flex items-center gap-0.5">Name<ColumnFilterButton cf={cfResults} columnKey="name" rows={baseResults} /></span>
                  <span className="w-12 inline-flex items-center justify-center gap-0.5 text-center"><Hinted id="tva-col-tva-state-now" hint="BULL / BEAR / FLAT = sign of the TVA oscillator on the last bar." span><span>TVA state now</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="signal" rows={baseResults} /></span>
                  <span className="w-16 inline-flex items-center justify-center gap-0.5 text-center"><Hinted id="tva-col-side" hint={optHelp("side")} span><span>{optHeader("side")}</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="dir" rows={baseResults} /></span>
                  <span className="w-12 inline-flex items-center justify-center gap-0.5 text-center"><Hinted id="tva-col-score" hint={optHelp("score", { score: "blend" })} span><span>{optHeader("score")}</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="score" rows={baseResults} /></span>
                  <span className="hidden md:inline-flex items-center gap-0.5 max-w-[280px]"><Hinted id="tva-col-bestConfig" hint={optHelp("bestConfig")} span><span>{optHeader("bestConfig")}</span></Hinted><ColumnFilterButton cf={cfResults} columnKey="config" rows={baseResults} /></span>
                </div>
              </div>
              </div>
            )}

            {rank.view && (
              <div className="px-4 pt-2">
                <MaPairRankingPanel ranking={rank.view.ranking} note={rank.view.note} onScreen={rank.view.hasRows ? screenFromRanking : undefined} configHeader="TVA setup" what="TVA config" testIdPrefix="tva-rank" />
              </div>
            )}

            {displayResults.length === 0 && baseResults.length > 0 && cfResults.active.length > 0 && (
              <div className="p-6 text-xs font-mono text-muted-foreground text-center">No rows match the column filters.</div>
            )}

            {rankedResults.length === 0 && !running && (
              <div className="p-6 text-xs font-mono text-muted-foreground text-center">
                Configure the grid and click Run Optimization. TVA needs price data with non-zero volume — tickers without volume will be skipped.
              </div>
            )}

            {displayResults.map(e => {
              const isExpanded = expandedTicker === e.ticker;
              const signal = formatOsSignal(e.currentOs);
              const topCfg = e.configs[0];
              const plottable = canPlotTicker(e.ticker);
              const firing = screenFiring.get(e.ticker);
              const canPlotRow = plottable && !!firing && firing.signals.length > 0;
              return (
                <div key={e.ticker} className="border-b border-border">
                  <div className="flex items-center">
                  {/* A div acting as the row button (not a <button>) so the Charts icon can sit inside it. */}
                  <Hinted id="tva-row" side="top"><div role="button" tabIndex={0} aria-expanded={isExpanded}
                    className="flex-1 min-w-0 px-4 py-2 flex items-center gap-3 hover:bg-accent/30 text-left cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    data-testid={`tva-row-${e.ticker}`}
                    onClick={() => setExpandedTicker(isExpanded ? null : e.ticker)}
                    onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); setExpandedTicker(isExpanded ? null : e.ticker); } }}>
                    <span className="font-mono text-xs font-bold min-w-16 whitespace-nowrap">
                      {e.ticker}
                      <OpenInChartsButton ticker={chartsSym(e.ticker)} source="TVA Optimizer" testId={`tva-open-charts-${e.ticker}`} className="ml-1.5" />
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground flex-1 truncate">{e.name}</span>
                    <span className={`font-mono text-[10px] font-bold w-12 text-center ${signal === "BULL" ? "text-green-700 dark:text-green-500" : signal === "BEAR" ? "text-red-700 dark:text-red-400" : "text-muted-foreground"}`}>{signal}</span>
                    <span className={`font-mono text-[10px] w-16 text-center ${e.bestDirection === "long" ? "text-green-700 dark:text-green-500" : "text-red-700 dark:text-red-400"}`}>{e.bestDirection.toUpperCase()}</span>
                    <span className="font-mono text-xs font-bold w-12 text-center rounded px-1 py-0.5"
                      style={{ backgroundColor: (scoreBackgroundColor as any)(e.bestScore), color: (scoreTextColor as any)(e.bestScore) }}>
                      {e.bestScore.toFixed(0)}
                    </span>
                    <span className="font-mono text-[9px] text-muted-foreground hidden md:inline truncate max-w-[280px]">{e.bestConfigLabel}</span>
                  </div></Hinted>
                  {/* Research → Charts / Screen hand-offs (sibling of the row button — no nested buttons) */}
                  <div className="flex items-center gap-1 px-2 whitespace-nowrap">
                    <Hinted id="plot-on-charts-row"><button
                      type="button"
                      data-testid={`plot-on-charts-row-${e.ticker}`}
                      disabled={!canPlotRow}
                      onClick={() => plotRowOnCharts(e.ticker, topCfg)}
                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                    ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                    <Hinted id="screen-config-row"><button
                      type="button"
                      data-testid={`screen-config-row-${e.ticker}`}
                      disabled={running || !topCfg}
                      onClick={() => screenConfig(topCfg)}
                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                    ><Filter className="w-3 h-3" /> Screen</button></Hinted>
                    {firing && (
                      <span className="text-[9px] font-mono text-muted-foreground" title={firing.lastDate ? `Last fired ${firing.lastDate}` : "Never fired"}>
                        {firing.barsAgo === null ? "never" : firing.barsAgo === 0 ? "fires today" : `${firing.barsAgo}b ago`}
                      </span>
                    )}
                  </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 py-2 bg-card/20">
                      <div className="text-[10px] font-mono text-muted-foreground mb-1">
                        Top {e.configs.length} configs (best per signal type/length/smo/mult/threshold):
                      </div>
                      <ColumnFilterBar cf={cfConfigs} shown={shownConfigRows.length} total={expandedConfigRows.length} className="py-1" />
                      <table className="w-full text-[10px] font-mono" data-testid="tva-config-table">
                        <thead className="text-muted-foreground">
                          <tr className="border-b border-border">
                            <th className="text-left p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-config" hint={optHelp("config")} span><span>{optHeader("config")}</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey="config" rows={expandedConfigRows} /></span></th>
                            <th className="p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-side" hint={optHelp("side")} span><span>{optHeader("side")}</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey="dir" rows={expandedConfigRows} /></span></th>
                            <th className="p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-signals" hint={optHelp("signals")} span><span>{optHeader("signals")}</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey="sigs" rows={expandedConfigRows} /></span></th>
                            <th className="p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-composite" hint={{ ...optHelp("score", { score: "composite" }), note: "The results strip above ranks by the blended Score (0.6 × composite + 0.4 × mean hit rate), on this same 0–100 scale." }} span><span>Composite score</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey="score" rows={expandedConfigRows} /></span></th>
                            <th className="p-1"><Hinted id="tva-col-hc" hint={optHelp("hc")} span><span>{optHeader("hc")}</span></Hinted></th>
                            {(FORWARD_HORIZONS as unknown as any[]).map((h: any) => <th key={h.label} className="p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-hit" hint={optHelp("hit", { h: h.label })} span><span>{optHeader("hit", { h: h.label })}</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey={`hit-${h.label}`} rows={expandedConfigRows} /></span></th>)}
                            {(FORWARD_HORIZONS as unknown as any[]).map((h: any) => <th key={h.label + "ret"} className="p-1"><span className="inline-flex items-center gap-0.5"><Hinted id="tva-col-avg" hint={optHelp("avg", { h: h.label })} span><span>{optHeader("avg", { h: h.label })}</span></Hinted><ColumnFilterButton cf={cfConfigs} columnKey={`ret-${h.label}`} rows={expandedConfigRows} /></span></th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {shownConfigRows.length === 0 && expandedConfigRows.length > 0 && (
                            <tr><td colSpan={5 + (FORWARD_HORIZONS as unknown as any[]).length * 2} className="p-2 text-center text-muted-foreground italic">No rows match the column filters.</td></tr>
                          )}
                          {shownConfigRows.map(({ c, dir }: TvaConfigRow) => {
                              const rowKey = `${e.ticker}::${c.configLabel}::${dir.direction}`;
                              const expanded = expandedRows.has(rowKey);
                              const hasHC = !!(dir.profiles && dir.profiles.length >= 10 && e.priceContext);
                              const sideLabel = dir.direction === "long" ? "buy" : "sell";
                              const colSpan = 5 + (FORWARD_HORIZONS as unknown as any[]).length * 2;
                              return (
                                <React.Fragment key={c.configLabel + dir.direction}>
                                  <tr className="border-b border-border/30">
                                    <td className="p-1 truncate max-w-[260px]">{c.configLabel}</td>
                                    <td className={`p-1 text-center ${dir.direction === "long" ? "text-green-700 dark:text-green-500" : "text-red-700 dark:text-red-400"}`}>{dir.direction === "long" ? "L" : "S"}</td>
                                    <td className="p-1 text-center">{dir.summary.count}</td>
                                    <td className="p-1 text-center"
                                      style={{ color: (scoreTextColor as any)(dir.composite.score), backgroundColor: (scoreBackgroundColor as any)(dir.composite.score) }}>
                                      {dir.composite.score.toFixed(0)}
                                    </td>
                                    <td className="p-1 text-center">
                                      {hasHC ? (
                                        <Hinted id="tva-hc"><button type="button" onClick={() => toggleRow(rowKey)}
                                          data-testid={`tva-hc-${rowKey}`}
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${expanded ? "bg-violet-500/25 text-violet-200 border-violet-400/40" : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"}`}>
                                          {expanded ? "▾" : "▸"}
                                        </button></Hinted>
                                      ) : (
                                        <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>
                                      )}
                                    </td>
                                    {(FORWARD_HORIZONS as unknown as any[]).map((h: any) => (
                                      <td key={h.label} className="p-1 text-center" style={{ color: (hitRateColor as any)(dir.summary.hitRate[h.label]) }}>
                                        {(dir.summary.hitRate[h.label] * 100).toFixed(0)}%
                                      </td>
                                    ))}
                                    {(FORWARD_HORIZONS as unknown as any[]).map((h: any) => (
                                      <td key={h.label + "ret"} className="p-1 text-center">
                                        {(pctSigned as any)(dir.summary.avgReturn[h.label])}
                                      </td>
                                    ))}
                                  </tr>
                                  {expanded && hasHC && e.priceContext && dir.profiles && (
                                    <tr>
                                      <td colSpan={colSpan} className="p-2 bg-card/10">
                                        <HitConditionsPanel
                                          ticker={e.priceContext.mode === "pair" && e.priceContext.pairLegA || e.ticker}
                                          priceContext={e.priceContext}
                                          signals={dir.profiles}
                                          direction={sideLabel}
                                          title={`${c.configLabel} — ${dir.direction.toUpperCase()}`}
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
                  )}
                </div>
              );
            })}

            {skipped.length > 0 && !running && (
              <div className="p-4 text-[10px] font-mono text-muted-foreground border-t border-border">
                <details>
                  <summary className="cursor-pointer">Skipped ({skipped.length})</summary>
                  <ul className="mt-2 space-y-0.5">
                    {skipped.map((e, i) => <li key={i}>{e.ticker}: {e.reason}</li>)}
                  </ul>
                </details>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}


