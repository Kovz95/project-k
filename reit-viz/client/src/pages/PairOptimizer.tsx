// Reconstructed from recovered-bundle/PairOptimizer-Df5S8y_J.js on 2026-06-11
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { yieldMain } from "@/lib/yieldMain";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useAppContext } from "@/lib/appContext";
import { useWorkspaceState } from "@/lib/workspaceState";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { availableDefaultPseudoMetrics } from "@/lib/defaultEarningsMetric";
import MetricPicker from "@/components/MetricPicker";
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";
import { isMetricBacked } from "@shared/derivedMetrics";
import { getMetricScalar, getMetricInverseFlag } from "@/lib/metricHelpers";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly } from "@/lib/getDailyIndexFromWeekly";
import { computeSignalStats } from "@/lib/computeSignalStats";
import { scoreSignalStats } from "@/lib/scoreSignalStats";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { useWorkspaceStateEx } from "@/lib/workspaceState";
import { TARGET_RETURN_OPTIONS, BAND_OPTIONS } from "@/lib/optimizerConstants";
import { FORWARD_HORIZONS } from "@/lib/forwardHorizons";
import { Button } from "@/components/ui/button";
import { Download, LineChart } from "lucide-react";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { hitRateClass, formatPct, pfClass, pfTextColor, scoreTextColor, scoreBackgroundColor } from "@/lib/formattingHelpers";
import { useFrequency, isValidFrequency } from "@/lib/useFrequency";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { emptyClassFilters, applyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters } from "@/lib/dataService";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { toListingRow } from "@/lib/scopeListing";
import { useBaskets } from "@/lib/useBaskets";
import { isBasketTicker, extractBasketId, basketDisplayName } from "@/lib/basketUtils";
import { getCapWeightedBasketSeries, getCapWeightedPriceSeries } from "@/lib/basketAggregation";
// Compute kernel now lives in lib/pairSweep.ts, shared with
// workers/pairSweep.worker.ts.
import { runPairSweep, halfLifeTier, type PairResult, type PairSweepPayload } from "@/lib/pairSweep";
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { visibleClassKey, visibleLevelsOf } from "@/lib/classTaxonomy";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { PAIROPT_HINTS } from "@/lib/hints/pairOptimizer"; // registers the control-hint catalog
import { PS } from "@/lib/columns/pairStats";
import { G } from "@/lib/columns/glossary";
import { hasClassFilters as hasClfFilters } from "@/lib/classFilterCore";
import type { ScopeStart } from "@/lib/groupScope";

// ─── Constants ───────────────────────────────────────────────────────────────

interface HorizonDef { label: string; days: number; }
const FWD_HORIZONS = FORWARD_HORIZONS as HorizonDef[];

/** Size-weighted buy+sell hit rate at one horizon — what the "Hit/Band <h>" cell shows. */
function combinedHitRate(row: PairResult, label: string, returnMode: string): number | null {
  const buy: any = row.buySummary;
  const sell: any = row.sellSummary;
  const rateField = returnMode === "band" ? "bandHitRate" : "hitRate";
  const br = buy?.[rateField]?.[label] ?? buy?.hitRate[label];
  const sr = sell?.[rateField]?.[label] ?? sell?.hitRate[label];
  const combined = buy?.count > 0 && sell?.count > 0
    ? (br * buy.count + sr * sell.count) / (buy.count + sell.count)
    : buy?.count > 0 ? br : sr;
  return combined ?? null;
}
function pairProfitFactor(row: PairResult, label: string): number | null {
  const buy: any = row.buySummary;
  const sell: any = row.sellSummary;
  return (buy?.count > 0 ? buy.profitFactor[label] : sell?.profitFactor[label]) ?? null;
}

const DEFAULT_METRICS = [
  "P/E LTM", "P/E FY2", "P/S LTM", "P/S FY2", "EV/EBITDA LTM", "EV/EBITDA FY2",
  "P/E (FY1)", "P/FFO (FY1)", "P/AFFO (FY1)",
  "P/FFO LTM", "P/FFO FY2", "P/AFFO LTM", "P/AFFO FY2",
  "FFO Yield LTM", "FFO Yield FY1", "FFO Yield FY2", "AFFO Yield LTM", "AFFO Yield FY1", "AFFO Yield FY2",
  "Dividend Yield", "Implied Cap Rate",
];

const GROUP_BY_OPTIONS = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Sub-Sector" },
  { key: "industryGroup", label: "Industry Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Sub-Industry" },
];


// ─── Main Component ───────────────────────────────────────────────────────────

export default function PairOptimizer() {
  const [allTickers, setAllTickers] = useState<any[]>([]);
  const [selectedMetric, setSelectedMetric] = useState("P/FFO LTM");
  const [returnMode, setReturnMode] = useState("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.05);
  const [bandMax, setBandMax] = useState(0.1);
  const [buyThreshold, setBuyThreshold] = useState(-2);
  const [sellThreshold, setSellThreshold] = useState(2);
  const [signalType, setSignalType] = useState("breakout");
  const [mode, setMode] = useState("scan");
  const [groupBy, setGroupBy] = useState("subsector");
  const [spreadMethod, setSpreadMethod] = useState("ratio");
  const [tickerA, setTickerA] = useState("");
  const [tickerB, setTickerB] = useState("");
  const [showLoading, setShowLoading] = useState(false);
  const { frequency, setFrequency, frequencyUI } = useFrequency("pair", "daily", showLoading);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: "" });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<PairResult>("pair:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as PairResult[]);
  const [expandedPair, setExpandedPair] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState("score");
  const cancelRef = useRef(false);
  const tickerInitialized = useRef(false);
  const { universeTickers, isFiltered } = useAppContext();
  const filteredTickers = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers]
  );

  // Classification-filter + manual-ticker state for scan mode
  const [clfFilters, setClfFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [clfSearch, setClfSearch] = useState("");
  const [clfManualTickers, setClfManualTickers] = useState<Set<string>>(new Set());
  const [clfSource, setClfSource] = useState("workbook");
  // Blank start on Global (docs/global-blank-start-plan.md); a chosen basket counts as a pick.
  const [clfStart, setClfStart] = useState<ScopeStart>("all");
  const { metas: globalMetas } = useGlobalUniverse();
  const clfPool = useMemo(() => (clfSource === "global" ? globalMetas : (filteredTickers as any[])), [clfSource, globalMetas, filteredTickers]);
  const geo = useGeoFilter(clfPool, "pair-opt-clf-geo");
  const { baskets } = useBaskets();
  const basketScope = useBasketScope("reit-viz:basket-scope:pair-optimizer");
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, clfPool);
  const basketExtras = useMemo(
    () => geo.filterByGeo(applyClassFilters(basketOutside as any[], clfFilters, clfSearch, new Set())),
    [basketOutside, clfFilters, clfSearch, geo.filterByGeo]
  );
  // Pair labels are built from `.ticker`, so outside names go by their listing.
  const scanFilteredTickers = useMemo(
    () => {
      const hit = geo.filterByGeo(applyClassFilters(clfPool, clfFilters, clfSearch, clfManualTickers, { blank: clfSource === "global" && clfStart === "blank" && !basketScope.members, geoActive: geo.hasActiveGeo }))
        .filter((t: any) => basketScope.inScope(t.ticker) || (!!t.fdsTicker && basketScope.inScope(t.fdsTicker)));
      return [...(clfSource === "global" ? hit.map(toListingRow) : hit), ...basketExtras.map(toListingRow)];
    },
    [clfPool, clfSource, clfStart, clfFilters, clfSearch, clfManualTickers, geo.filterByGeo, geo.hasActiveGeo, basketScope.members, basketScope.inScope, basketExtras]
  );
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(allTickers.map((t: any) => t.ticker));
    return [...allTickers, ...scanFilteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [allTickers, scanFilteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact ? universePin.pick(pinPool, (t: any) => t.ticker) : scanFilteredTickers),
    [universePin.exact, universePin.pick, pinPool, scanFilteredTickers],
  );
  const pinLiveTickers = useMemo(() => scanFilteredTickers.map((t: any) => t.ticker), [scanFilteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  // Display label for pair legs: basket legs show the basket's name.
  const dispTicker = useCallback((tk: string) => basketDisplayName(tk, baskets as any[]), [baskets]);

  // Frequency the shown results were computed at (the selector can change after a
  // run). Half-life and z windows count bars of the spread series: trading days on
  // Daily and the "on daily" modes (z on the series forward-filled back to daily;
  // half-life fitted on the native weekly / monthly bars, converted to days),
  // weeks / months on Weekly / Monthly — docs/plain-english-headers-plan.md §B9.
  const [resultsFreq, setResultsFreq] = useState<string>(frequency);
  const barUnit: "days" | "bars" = resultsFreq === "weekly" || resultsFreq === "monthly" ? "bars" : "days";
  const barNote = resultsFreq === "weekly" ? " (1 bar = 1 week)" : resultsFreq === "monthly" ? " (1 bar = 1 month)" : "";
  const colLabel = useMemo(() => ({
    pair: "Pair",
    halfLife: PS.halfLife(barUnit),
    hurst: "Hurst (< 0.5 = reverting)",
    adf: "Stationarity p (ADF)",
    window: `Best z window (${barUnit})`,
    buySigs: "Long-A signals",
    sellSigs: "Short-A signals",
    hit: (h: string) => (returnMode === "band" ? G.inBand(h) : `Hit target at end ${h} %`),
    pf: (h: string) => `Profit factor ${h}`,
    score: "Score (0–100)",
  }), [barUnit, returnMode]);
  const halfLifeHint = useMemo(() => ({ ...PAIROPT_HINTS["pairopt-col-half-life"], note: `This run: ${barUnit}${barNote}.` }), [barUnit, barNote]);
  const windowHint = useMemo(() => ({ ...PAIROPT_HINTS["pairopt-col-window"], note: `This run: ${barUnit}${barNote}.` }), [barUnit, barNote]);

  // ── Column filters (results table) — displayed units: hit rates in %. ──
  const resultColumns = useMemo<FilterColumn<PairResult>[]>(() => [
    { key: "pair", type: "text", label: colLabel.pair, get: (r) => `${dispTicker(r.tickerA)} / ${dispTicker(r.tickerB)}` },
    { key: "halfLife", type: "num", label: colLabel.halfLife, get: (r) => r.halfLife },
    { key: "hurst", type: "num", label: colLabel.hurst, get: (r) => r.hurstExponent },
    { key: "adf", type: "num", label: colLabel.adf, get: (r) => r.adfPValue },
    { key: "window", type: "num", label: colLabel.window, get: (r) => r.bestWindow },
    { key: "buySigs", type: "num", label: colLabel.buySigs, get: (r) => (r.buySummary as any)?.count ?? null },
    { key: "sellSigs", type: "num", label: colLabel.sellSigs, get: (r) => (r.sellSummary as any)?.count ?? null },
    ...FWD_HORIZONS.map((h): FilterColumn<PairResult> => ({
      key: `hit-${h.label}`, type: "num", label: colLabel.hit(h.label),
      get: (r) => { const v = combinedHitRate(r, h.label, returnMode); return v == null ? null : v * 100; },
    })),
    ...FWD_HORIZONS.filter((_: HorizonDef, i: number) => i >= 2).map((h): FilterColumn<PairResult> => ({
      key: `pf-${h.label}`, type: "num", label: colLabel.pf(h.label), get: (r) => pairProfitFactor(r, h.label),
    })),
    { key: "score", type: "num", label: colLabel.score, get: (r) => r.compositeScore },
  ], [dispTicker, returnMode, colLabel]);
  const cf = useColumnFilters(resultColumns, { persistKey: "pair-opt-results" });

  const effectiveTickers = mode === "scan" ? pinnedUniverse : filteredTickers;
  const [availableMetrics, setAvailableMetrics] = useState<string[]>(DEFAULT_METRICS);
  const pairOptCommon = useMemo(() => [{ category: "Common", metrics: availableMetrics.filter((m) => !/\(Default\)$/.test(m)) }], [availableMetrics]);

  useEffect(() => {
    fetchWorkbookTickers().then((tickers: any[]) => {
      setAllTickers(tickers);
      if (tickers.length > 0 && !tickerInitialized.current) {
        setTickerA(tickers[0].ticker);
        setTickerB(tickers.length > 1 ? tickers[1].ticker : tickers[0].ticker);
      }
      if (tickers.length > 0) {
        // Offered when ANY ticker stores it (or its derived sources) — judging
        // by the first ticker alone hid e.g. P/AFFO for the whole universe.
        const stored = new Set<string>();
        for (const t of tickers) for (const m of t.metrics ?? []) stored.add(typeof m === "string" ? m : m.name || m);
        const filtered = DEFAULT_METRICS.filter((m) => isMetricBacked(m, (s) => stored.has(s)));
        // Default pseudo-metrics lead the list — the raw-tuple loaders alias
        // them per ticker; availability-probed so a default that resolves to
        // data-less metrics everywhere isn't offered (silent empty run).
        if (filtered.length > 0) {
          setAvailableMetrics([...availableDefaultPseudoMetrics(tickers), ...filtered]);
        }
      }
    });
  }, []);

  // ── Workspace state ──
  const serializeState = useCallback(
    () => ({
      selectedMetric,
      targetReturn,
      buyThreshold,
      sellThreshold,
      signalType,
      mode,
      groupBy,
      spreadMethod,
      tickerA,
      tickerB,
      results: persistedSnapshot(),
      expandedPair,
      sortBy,
      returnMode,
      bandMin,
      bandMax,
      frequency,
      colFilters: cf.filters,
    }),
    [selectedMetric, targetReturn, buyThreshold, sellThreshold, signalType, mode, groupBy, spreadMethod, tickerA, tickerB, results, expandedPair, sortBy, returnMode, bandMin, bandMax, frequency, cf.filters]
  );

  const hydrateState = useCallback(
    (state: any) => {
      if (!state) return;
      if (state.selectedMetric) setSelectedMetric(state.selectedMetric);
      if (typeof state.targetReturn === "number") setTargetReturn(state.targetReturn);
      if (typeof state.buyThreshold === "number") setBuyThreshold(state.buyThreshold);
      if (typeof state.sellThreshold === "number") setSellThreshold(state.sellThreshold);
      if (state.signalType) setSignalType(state.signalType);
      if (state.mode) setMode(state.mode);
      if (state.groupBy) setGroupBy(state.groupBy);
      if (state.spreadMethod) setSpreadMethod(state.spreadMethod);
      if (state.returnMode) setReturnMode(state.returnMode);
      if (typeof state.bandMin === "number") setBandMin(state.bandMin);
      if (typeof state.bandMax === "number") setBandMax(state.bandMax);
      if (state.tickerA) { setTickerA(state.tickerA); tickerInitialized.current = true; }
      if (state.tickerB) { setTickerB(state.tickerB); tickerInitialized.current = true; }
      if (Array.isArray(state.results)) setResults(state.results);
      if (state.expandedPair !== undefined) setExpandedPair(state.expandedPair);
      if (state.sortBy) setSortBy(state.sortBy);
      if (isValidFrequency(state.frequency)) { setFrequency(state.frequency); setResultsFreq(state.frequency); }
      if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    },
    [setFrequency, setResults, cf.setAll]
  );

  useWorkspaceState("pair-optimizer", serializeState, hydrateState);

  // Saved-workspace snapshot: settings only (run results are large and live in
  // useRunResultsState) + scan-mode class/geo/basket filters.
  const serializeWorkspace = useCallback(() => {
    const { results: _r, expandedPair: _e, ...settings } = serializeState() as any;
    return {
      ...settings,
      clfFilters: serializeClassFilters(clfFilters),
      clfSearch,
      clfManualTickers: [...clfManualTickers],
      geoNations: [...geo.state.nations],
      geoExchanges: [...geo.state.exchanges],
      basketId: basketScope.basketId,
      universePin: universePin.serialize(),
    };
  }, [serializeState, clfFilters, clfSearch, clfManualTickers, geo.state.nations, geo.state.exchanges, basketScope.basketId, universePin.serialize]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    const { results: _r, expandedPair: _e, ...settings } = state;
    hydrateState(settings);
    if (state.clfFilters !== undefined) setClfFilters(deserializeClassFilters(state.clfFilters));
    if (typeof state.clfSearch === "string") setClfSearch(state.clfSearch);
    if (Array.isArray(state.clfManualTickers)) setClfManualTickers(new Set(state.clfManualTickers));
    if (Array.isArray(state.geoNations)) geo.setNations(new Set(state.geoNations));
    if (Array.isArray(state.geoExchanges)) geo.setExchanges(new Set(state.geoExchanges));
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [hydrateState, geo.setNations, geo.setExchanges, basketScope.setBasketId, universePin.hydrate]);
  useWorkspaceTab("pair-optimizer", serializeWorkspace, restoreWorkspace);

  // Presets capture settings + the scan universe definition (class/geo/basket filters),
  // not the pair legs, results, view state or the page's saved-list pin.
  const captureForPreset = useCallback(() => {
    const { tickerA: _a, tickerB: _b, results: _r, expandedPair: _e, sortBy: _s, universePin: _p, ...rest } = serializeWorkspace() as any;
    return rest;
  }, [serializeWorkspace]);

  // ── Run pair analysis ──
  const runAnalysis = useCallback(async (
    pool: SweepPool,
    tA: string, tB: string, metric: string, dates: string[],
    tgtReturn: number, buyZ: number, sellZ: number,
    bandParam: { minReturn: number; maxReturn: number } | null,
    spread: string, sig: string, freq: string
  ): Promise<PairResult | null> => {
    try {
      const scalar = getMetricScalar(metric);
      const inverse = getMetricInverseFlag(metric) ? -1 : 1;
      // Leg resolver: workbook tuples for plain tickers; BASKET:<id> legs use
      // the size-weighted aggregate of the metric + a rebased price index,
      // re-keyed from dates onto the global index axis.
      const resolveLeg = async (tk: string): Promise<{ metricMap: Map<number, number>; closeMap: Map<number, number> } | null> => {
        if (isBasketTicker(tk)) {
          const id = extractBasketId(tk);
          const b = (baskets as any[]).find((x) => x.id === id) ?? (baskets as any[]).find((x) => x.name === id);
          if (!b || !b.tickers?.length) return null;
          const [metricAgg, priceAgg] = await Promise.all([
            getCapWeightedBasketSeries(b, metric),
            getCapWeightedPriceSeries(b),
          ]);
          if (!metricAgg.series.length || !Array.isArray(priceAgg) || !priceAgg.length) return null;
          const dateIdx = new Map<string, number>(dates.map((d, i) => [d, i]));
          const metricMap = new Map<number, number>();
          for (const p of metricAgg.series as { time: string; value: number }[]) {
            const i = dateIdx.get(p.time);
            if (i !== undefined && Number.isFinite(p.value)) metricMap.set(i, p.value * scalar * inverse);
          }
          const closeMap = new Map<number, number>();
          for (const p of priceAgg as { time: string; value: number }[]) {
            const i = dateIdx.get(p.time);
            if (i !== undefined && Number.isFinite(p.value)) closeMap.set(i, p.value);
          }
          return metricMap.size && closeMap.size ? { metricMap, closeMap } : null;
        }
        const data = await fetchWorkbookData(tk);
        if (!data) return null;
        const series = data[metric] || [];
        const closes = data.close || [];
        if (!series.length || !closes.length) return null;
        const metricMap = new Map<number, number>();
        for (const [idx, val] of series) metricMap.set(idx, val * scalar * inverse);
        const closeMap = new Map<number, number>();
        for (const [idx, val] of closes) closeMap.set(idx, val);
        return { metricMap, closeMap };
      };
      const [legA, legB] = await Promise.all([resolveLeg(tA), resolveLeg(tB)]);
      if (!legA || !legB) return null;

      // Post-fetch compute runs in a worker (Maps survive structured clone);
      // the inline fallback is the same lib kernel.
      const payload: PairSweepPayload = {
        tA, tB, metric, dates, inverse,
        mapA: legA.metricMap, mapB: legB.metricMap,
        mapCA: legA.closeMap, mapCB: legB.closeMap,
        tgtReturn, buyZ, sellZ, bandParam, spread, sig, freq,
      };
      return await pool.run<PairResult>(
        { type: "run", payload },
        async () => runPairSweep(payload),
      );
    } catch {
      return null;
    }
  }, [baskets]);

  const handleRun = useCallback(async () => {
    setShowLoading(true);
    setResults([]);
    setResultsFreq(frequency);
    cancelRef.current = false;

    const dates = await fetchGlobalDates();

    // Sweeps run in Web Workers (HARSI/Oscillators pattern).
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/pairSweep.worker.ts", import.meta.url), { type: "module" }));

    if (mode === "manual") {
      setProgress({ current: 0, total: 1, label: `${dispTicker(tickerA)}/${dispTicker(tickerB)}` });
      const result = await runAnalysis(
        sweepPool,
        tickerA, tickerB, selectedMetric, dates,
        targetReturn, buyThreshold, sellThreshold,
        returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null,
        spreadMethod, signalType, frequency
      );
      if (result) { setResults([result]); persistResults([result]); }
      setProgress({ current: 1, total: 1, label: "" });
    } else {
      const groupMap = new Map<string, any[]>();
      for (const t of effectiveTickers) {
        const group = t[groupBy] || "Other";
        if (!groupMap.has(group)) groupMap.set(group, []);
        groupMap.get(group)!.push(t);
      }
      const pairs: [string, string][] = [];
      for (const [, members] of groupMap) {
        if (members.length < 2) continue;
        for (let a = 0; a < members.length; a++) {
          for (let b = a + 1; b < members.length; b++) {
            pairs.push([members[a].ticker, members[b].ticker]);
          }
        }
      }
      setProgress({ current: 0, total: pairs.length, label: "Scanning pairs..." });
      // Lanes matched to the worker-pool width; slots keep result order stable.
      const slots: (PairResult | null)[] = new Array(pairs.length).fill(null);
      let completed = 0;
      const flush = () => setResults(slots.filter((r): r is PairResult => r != null));
      const runItem = async (i: number) => {
        const [pA, pB] = pairs[i];
        // Macrotask yield: with warm caches the fetch half resolves in
        // microtasks only — without this the loop never paints.
        await yieldMain();
        const result = await runAnalysis(
          sweepPool,
          pA, pB, selectedMetric, dates,
          targetReturn, buyThreshold, sellThreshold,
          returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null,
          spreadMethod, signalType, frequency
        );
        if (result && result.compositeScore > 0) slots[i] = result;
        completed++;
        setProgress({ current: completed, total: pairs.length, label: `${pA}/${pB}` });
        if (completed % 10 === 0 || completed === pairs.length) flush();
      };
      let nextIdx = 0;
      await Promise.all(
        Array.from({ length: Math.min(sweepPool.size, pairs.length) }, async () => {
          while (nextIdx < pairs.length && !cancelRef.current) {
            await runItem(nextIdx++);
          }
        })
      );
      flush();
      persistResults(slots.filter(Boolean) as any);
    }
    // Only after all dispatched work drains — terminating with a task in
    // flight leaves its pool.run promise unsettled forever.
    sweepPool.terminate();
    setShowLoading(false);
  }, [effectiveTickers, mode, tickerA, tickerB, selectedMetric, targetReturn, buyThreshold, sellThreshold, returnMode, bandMin, bandMax, spreadMethod, signalType, frequency, groupBy, runAnalysis, setResults, dispTicker]);
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  // ── Sorted results ──
  const sortedResults = useMemo(() => {
    const copy = [...results];
    if (sortBy === "score") copy.sort((a, b) => b.compositeScore - a.compositeScore);
    else if (sortBy === "halfLife") copy.sort((a, b) => a.halfLife - b.halfLife);
    else copy.sort((a, b) => a.hurstExponent - b.hurstExponent);
    return copy;
  }, [results, sortBy]);

  // Header click-sort (layers on top of the sortBy button order)
  const headerSort = useTableSort<(typeof sortedResults)[number]>("", "desc", "desc", "pairoptimizer");
  const filteredResults = useMemo(() => cf.apply(sortedResults), [cf.apply, sortedResults]);
  const displayResults = headerSort.apply(filteredResults, (row, key) => {
    if (key === "pair") return `${row.tickerA}/${row.tickerB}`;
    if (key === "halfLife") return row.halfLife;
    if (key === "hurst") return row.hurstExponent;
    if (key === "adf") return row.adfPValue;
    if (key === "window") return row.bestWindow;
    if (key === "buySigs") return row.buySummary?.count ?? null;
    if (key === "sellSigs") return row.sellSummary?.count ?? null;
    if (key === "score") return row.compositeScore;
    if (key.startsWith("hit-")) return combinedHitRate(row, key.slice(4), returnMode);
    if (key.startsWith("pf-")) return pairProfitFactor(row, key.slice(3));
    return null;
  });

  // ── CSV export ──
  const handleExportCsv = () => {
    const horizonCols = FWD_HORIZONS.filter((_: HorizonDef, i: number) => i >= 2);
    const rows = displayResults.map((r) => {
      const row: Record<string, any> = {
        tickerA: r.tickerA,
        tickerB: r.tickerB,
        metric: r.metric,
        halfLife: r.halfLife,
        adfPValue: r.adfPValue,
        hurstExponent: r.hurstExponent,
        bestWindow: r.bestWindow,
        compositeScore: r.compositeScore,
      };
      horizonCols.forEach((h: HorizonDef) => {
        row[`buy_hitRate_${h.label}`] = r.buySummary?.hitRate[h.label] ?? null;
        row[`sell_hitRate_${h.label}`] = r.sellSummary?.hitRate[h.label] ?? null;
      });
      return row;
    });
    const colKeys = Object.keys(rows[0] || {});
    const csv = [
      colKeys.join(","),
      ...rows.map((r) => colKeys.map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `pair_optimizer_${selectedMetric.replace(/[^a-zA-Z0-9]/g, "_")}.csv`;
    a.click();
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PresetBar kind="pair" captureInputs={captureForPreset} applyInputs={restoreWorkspace} universe={() => (mode === "scan" ? pinnedUniverse.map((t: any) => t.ticker) : null)} pin={universePin} />
      {/* ── Header ── */}
      <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
        <div className="flex items-center gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-foreground tracking-tight">Pair Optimizer</h2>
              {isFiltered && (
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-600/20 text-red-800 dark:text-red-400 border border-red-600/30">
                  {effectiveTickers.length}/{allTickers.length}
                </span>
              )}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Find mean-reverting pairs with optimal z-score entry/exit — half-life, Hurst, ADF stationarity
            </p>
          </div>

          {/* Metric */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Metric</label>
            {/* Shared searchable picker: the probed curated multiples pinned
                ("Common"), Default pseudo-metrics in their group, the whole
                universe searchable below. */}
            <MetricPicker
              value={selectedMetric}
              onChange={setSelectedMetric}
              extraMetrics={availableMetrics}
              frontGroups={pairOptCommon}
              dense
              disabled={showLoading}
              testId="pair-opt-metric"
              triggerClassName="h-7 text-xs font-mono min-w-[140px]"
            />
          </div>

          {/* Mode */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
            <div className="flex gap-px">
              {(["scan", "manual"] as const).map((m) => (
                <Hinted key={m} id={`pairopt-mode-${m}`}><button
                  data-testid={`pairopt-mode-${m}`}
                  className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${mode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                  onClick={() => setMode(m)}
                  disabled={showLoading}
                >
                  {m === "scan" ? "Group Scan" : "Manual Pair"}
                </button></Hinted>
              ))}
            </div>
          </div>

          {/* Universe source + classification filter (scan mode) */}
          {mode === "scan" && (
            <div className="flex flex-col gap-0.5 w-full mt-1">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Classification Filter</label>
              <ClassificationFiltersWithSource
                workbookTickers={filteredTickers}
                filters={clfFilters}
                onFiltersChange={setClfFilters}
                search={clfSearch}
                onSearchChange={setClfSearch}
                manualTickers={clfManualTickers}
                onManualTickersChange={setClfManualTickers}
                filteredCount={scanFilteredTickers.length}
                totalCount={filteredTickers.length}
                testIdPrefix="pair-opt-clf"
                source={clfSource}
                onSourceChange={setClfSource}
                start={clfStart}
                onStartChange={setClfStart}
                blank={clfSource === "global" && clfStart === "blank" && !basketScope.members && !hasClfFilters(clfFilters) && !clfSearch && clfManualTickers.size === 0 && !geo.hasActiveGeo}
                extraFilters={
                  <>
                    {geo.geoFilterUI}
                    <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
                    <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
                  </>
                }
              />
              {mode === "scan" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="pair-opt-pin" />
                </div>
              )}
            </div>
          )}

          {/* Manual pair pickers */}
          {mode === "manual" ? (
            <>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker A</label>
                <Hinted id="pairopt-ticker-a"><select
                  data-testid="pairopt-ticker-a"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 min-w-[80px]"
                  value={tickerA}
                  onChange={(e) => setTickerA(e.target.value)}
                  disabled={showLoading}
                >
                  {(effectiveTickers as any[]).map((t: any) => (
                    <option key={t.ticker} value={t.ticker}>{t.ticker}</option>
                  ))}
                  {(baskets as any[]).length > 0 && (
                    <optgroup label="Baskets (weighted aggregate)">
                      {(baskets as any[]).map((b: any) => (
                        <option key={b.id} value={`BASKET:${b.id}`}>🧺 {b.name}</option>
                      ))}
                    </optgroup>
                  )}
                </select></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Ticker B</label>
                <Hinted id="pairopt-ticker-b"><select
                  data-testid="pairopt-ticker-b"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 min-w-[80px]"
                  value={tickerB}
                  onChange={(e) => setTickerB(e.target.value)}
                  disabled={showLoading}
                >
                  {(effectiveTickers as any[]).map((t: any) => (
                    <option key={t.ticker} value={t.ticker}>{t.ticker}</option>
                  ))}
                  {(baskets as any[]).length > 0 && (
                    <optgroup label="Baskets (weighted aggregate)">
                      {(baskets as any[]).map((b: any) => (
                        <option key={b.id} value={`BASKET:${b.id}`}>🧺 {b.name}</option>
                      ))}
                    </optgroup>
                  )}
                </select></Hinted>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Group By</label>
              <Hinted id="pairopt-group-by"><select
                data-testid="pairopt-group-by"
                className="text-xs font-mono bg-background border border-border rounded px-2 py-1 min-w-[120px]"
                value={visibleClassKey(groupBy)}
                onChange={(e) => setGroupBy(e.target.value)}
                disabled={showLoading}
              >
                {visibleLevelsOf(GROUP_BY_OPTIONS).map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select></Hinted>
            </div>
          )}

          {/* Spread */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Spread</label>
            <div className="flex gap-px">
              {(["ratio", "difference"] as const).map((m) => (
                <Hinted key={m} id={`pairopt-spread-${m}`}><button
                  data-testid={`pairopt-spread-${m}`}
                  className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${spreadMethod === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                  onClick={() => setSpreadMethod(m)}
                  disabled={showLoading}
                >
                  {m === "ratio" ? "A / B" : "A − B"}
                </button></Hinted>
              ))}
            </div>
          </div>

          {/* Frequency */}
          <div title="Frequency at which the spread z-scores and signals are computed.">
            {frequencyUI}
          </div>

          {/* Return mode */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Measure</label>
            <div className="flex gap-px">
              {(["threshold", "band"] as const).map((m) => (
                <Hinted key={m} id={`pairopt-return-${m}`}><button
                  data-testid={`pairopt-return-${m}`}
                  className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${returnMode === m ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                  onClick={() => setReturnMode(m)}
                  disabled={showLoading}
                >
                  {m === "threshold" ? "Threshold" : "Band"}
                </button></Hinted>
              ))}
            </div>
          </div>

          {/* Target / Band params */}
          {returnMode === "threshold" ? (
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
              <Hinted id="pairopt-target"><select
                data-testid="pairopt-target"
                className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                value={targetReturn}
                onChange={(e) => setTargetReturn(Number(e.target.value))}
                disabled={showLoading}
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
                <Hinted id="pairopt-band"><select
                  data-testid="pairopt-band"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                  value={`${bandMin}-${bandMax}`}
                  onChange={(e) => {
                    const [min, max] = e.target.value.split("-").map(Number);
                    setBandMin(min);
                    setBandMax(max);
                  }}
                  disabled={showLoading}
                >
                  {BAND_OPTIONS.map((opt: any) => (
                    <option key={opt.label} value={`${opt.band.minReturn}-${opt.band.maxReturn}`}>{opt.label}</option>
                  ))}
                </select></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                <Hinted id="pairopt-band-min"><input
                  data-testid="pairopt-band-min"
                  type="number" step="1" min="0" max="100"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                  value={Math.round(bandMin * 100)}
                  onChange={(e) => setBandMin(Number(e.target.value) / 100)}
                  disabled={showLoading}
                /></Hinted>
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                <Hinted id="pairopt-band-max"><input
                  data-testid="pairopt-band-max"
                  type="number" step="1" min="0" max="100"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                  value={Math.round(bandMax * 100)}
                  onChange={(e) => setBandMax(Number(e.target.value) / 100)}
                  disabled={showLoading}
                /></Hinted>
              </div>
            </>
          )}

          {/* Buy/Sell sigma */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Buy σ</label>
            <Hinted id="pairopt-buy-sigma"><input
              data-testid="pairopt-buy-sigma"
              type="number" step="0.5"
              className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
              value={buyThreshold}
              onChange={(e) => setBuyThreshold(Number(e.target.value))}
              disabled={showLoading}
            /></Hinted>
          </div>
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Sell σ</label>
            <Hinted id="pairopt-sell-sigma"><input
              data-testid="pairopt-sell-sigma"
              type="number" step="0.5"
              className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
              value={sellThreshold}
              onChange={(e) => setSellThreshold(Number(e.target.value))}
              disabled={showLoading}
            /></Hinted>
          </div>

          {/* Signal type */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal</label>
            <div className="flex items-center gap-px">
              {(["breakout", "reversion", "both"] as const).map((s) => (
                <Hinted key={s} id={`pairopt-signal-${s}`}><button
                  data-testid={`pairopt-signal-${s}`}
                  className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${signalType === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
                  onClick={() => setSignalType(s)}
                  disabled={showLoading}
                >
                  {s === "breakout" ? "Breakout" : s === "reversion" ? "Reversion" : "Both"}
                </button></Hinted>
              ))}
              <HintExplainer id="pairopt-signal" className="ml-1" />
            </div>
          </div>

          {/* Run / Cancel */}
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
            {showLoading ? (
              <Hinted id="pairopt-cancel"><button
                data-testid="pairopt-cancel"
                className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700 dark:hover:bg-red-500"
                onClick={() => { cancelRef.current = true; }}
              >
                Cancel ({progress.current}/{progress.total})
              </button></Hinted>
            ) : (
              <Hinted id="pair-opt-run"><button
                className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                onClick={handleRun}
                data-testid="pair-opt-run"
              >
                Run Optimizer
              </button></Hinted>
            )}
          </div>
        </div>
      </div>

      {/* ── Results ── */}
      <div className="flex-1 overflow-auto px-4 py-3">
        {results.length === 0 && !showLoading && (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            {mode === "scan"
              ? `Scans all pairs within the same ${GROUP_BY_OPTIONS.find((o) => o.key === groupBy)?.label?.toLowerCase() || "group"} for mean-reversion signals`
              : 'Select two tickers and click "Run Optimizer" to test pair mean reversion'}
          </div>
        )}
        {showLoading && results.length === 0 && (
          <div className="flex items-center justify-center h-full">
            <div className="text-center">
              <div className="text-sm text-muted-foreground mb-2">Analyzing pairs...</div>
              <div className="text-xs font-mono text-muted-foreground">{progress.label}</div>
              <div className="text-xs font-mono text-muted-foreground mt-1">{progress.current}/{progress.total}</div>
              <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          </div>
        )}
        {sortedResults.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                {cf.active.length > 0 ? `${filteredResults.length} of ${sortedResults.length}` : sortedResults.length} pairs — {selectedMetric} ({spreadMethod === "ratio" ? "A/B" : "A−B"}) —{" "}
                {mode === "scan" ? `by ${GROUP_BY_OPTIONS.find((o) => o.key === groupBy)?.label || groupBy}` : "manual"} —{" "}
                {returnMode === "band" ? `band ${formatPct(bandMin)}–${formatPct(bandMax)}` : `target ${formatPct(targetReturn)}`}
              </h3>
              <div className="flex items-center gap-1">
                {(["score", "halfLife", "hurst"] as const).map((s) => (
                  <Hinted key={s} id={`pairopt-sort-${s}`}><button
                    data-testid={`pairopt-sort-${s}`}
                    className={`text-[9px] font-mono px-2 py-0.5 rounded ${sortBy === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border"}`}
                    onClick={() => setSortBy(s)}
                  >
                    {s === "score" ? "Score" : s === "halfLife" ? "Half-life" : "Hurst"}
                  </button></Hinted>
                ))}
                <HintExplainer id="pairopt-score" />
                <Hinted id="export-csv"><Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={handleExportCsv} data-testid="export-csv">
                  <Download className="w-3 h-3" />
                </Button></Hinted>
              </div>
            </div>

            <ColumnFilterBar cf={cf} shown={filteredResults.length} total={sortedResults.length} className="mb-1.5" />
            <div data-scroll-table="" className="overflow-auto max-h-[70vh] border border-border rounded">
              <table className="w-full text-[10px] font-mono">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr className="bg-card text-muted-foreground">
                    <th className="text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border" data-testid="pairopt-col-pair"><SortHeader label={colLabel.pair} columnKey="pair" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-pair"]} hintId="pairopt-col-pair" filter={<ColumnFilterButton cf={cf} columnKey="pair" rows={sortedResults} />} /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-half-life"><SortHeader label={colLabel.halfLife} columnKey="halfLife" sort={headerSort} hint={halfLifeHint} hintId="pairopt-col-half-life" filter={<ColumnFilterButton cf={cf} columnKey="halfLife" rows={sortedResults} />} align="center" /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-hurst"><SortHeader label={colLabel.hurst} columnKey="hurst" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-hurst"]} hintId="pairopt-col-hurst" filter={<ColumnFilterButton cf={cf} columnKey="hurst" rows={sortedResults} />} align="center" /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-adf"><SortHeader label={colLabel.adf} columnKey="adf" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-adf"]} hintId="pairopt-col-adf" filter={<ColumnFilterButton cf={cf} columnKey="adf" rows={sortedResults} />} align="center" /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-window"><SortHeader label={colLabel.window} columnKey="window" sort={headerSort} hint={windowHint} hintId="pairopt-col-window" filter={<ColumnFilterButton cf={cf} columnKey="window" rows={sortedResults} />} align="center" /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-buy-sigs"><SortHeader label={colLabel.buySigs} columnKey="buySigs" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-buy-sigs"]} hintId="pairopt-col-buy-sigs" filter={<ColumnFilterButton cf={cf} columnKey="buySigs" rows={sortedResults} />} align="center" /></th>
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-sell-sigs"><SortHeader label={colLabel.sellSigs} columnKey="sellSigs" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-sell-sigs"]} hintId="pairopt-col-sell-sigs" filter={<ColumnFilterButton cf={cf} columnKey="sellSigs" rows={sortedResults} />} align="center" /></th>
                    {FWD_HORIZONS.map((h: HorizonDef) => (
                      <th key={h.label} className="text-center px-2 py-1 font-bold" data-testid={`pairopt-col-hit-${h.label}`}>
                        <SortHeader label={colLabel.hit(h.label)} columnKey={`hit-${h.label}`} sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-hit"]} hintId="pairopt-col-hit" filter={<ColumnFilterButton cf={cf} columnKey={`hit-${h.label}`} rows={sortedResults} />} align="center" />
                      </th>
                    ))}
                    {FWD_HORIZONS.filter((_: HorizonDef, i: number) => i >= 2).map((h: HorizonDef) => (
                      <th key={`pf-${h.label}`} className="text-center px-2 py-1 font-bold" data-testid={`pairopt-col-pf-${h.label}`}><SortHeader label={colLabel.pf(h.label)} columnKey={`pf-${h.label}`} sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-pf"]} hintId="pairopt-col-pf" filter={<ColumnFilterButton cf={cf} columnKey={`pf-${h.label}`} rows={sortedResults} />} align="center" /></th>
                    ))}
                    <th className="text-center px-2 py-1 font-bold" data-testid="pairopt-col-score"><SortHeader label={colLabel.score} columnKey="score" sort={headerSort} hint={PAIROPT_HINTS["pairopt-col-score"]} hintId="pairopt-col-score" filter={<ColumnFilterButton cf={cf} columnKey="score" rows={sortedResults} />} align="center" /></th>
                  </tr>
                </thead>
                <tbody>
                  {displayResults.length === 0 && (
                    <tr><td colSpan={6 + FWD_HORIZONS.length * 2} className="px-2 py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                  )}
                  {displayResults.map((row) => {
                    const pairKey = `${row.tickerA}/${row.tickerB}`;
                    // Research view: the A/B ratio of the optimized metric + the best z window.
                    // (A−B spreads have no chart series — the ratio pane is shown instead.)
                    const plotPair = (e: React.MouseEvent) => {
                      e.stopPropagation();
                      const metric = row.metric || selectedMetric;
                      // The RUN's frequency (the picker may have moved since). W/D + M/D windows are daily
                      // bars, so they convert to the weekly / monthly bars Charts computes on.
                      const freq = resultsFreq.startsWith("weekly") ? "weekly" as const : resultsFreq.startsWith("monthly") ? "monthly" as const : undefined;
                      const zWin = resultsFreq.endsWith("_on_daily")
                        ? Math.max(2, Math.round(row.bestWindow / (resultsFreq === "monthly_on_daily" ? 21 : 5)))
                        : row.bestWindow;
                      sendConfigToCharts({
                        ticker: pairKey,
                        series: { kind: "ratio", a: row.tickerA, b: row.tickerB, metric },
                        label: `Pair ${dispTicker(row.tickerA)}/${dispTicker(row.tickerB)} ${metric} z ${row.bestWindow}${barUnit === "days" ? "d" : " bars"} ±${Math.abs(sellThreshold)}σ${spreadMethod === "ratio" ? "" : " (optimized on A−B; Charts shows A/B)"}`,
                        source: "research:pairopt",
                        indicators: [{ kind: "registry", id: "zscore", params: { window: zWin }, ...(freq ? { freq } : {}) }],
                      });
                    };
                    const isExpanded = expandedPair === pairKey;
                    const buy = row.buySummary;
                    const sell = row.sellSummary;
                    return (
                      <tr
                        key={pairKey}
                        className={`${isExpanded ? "bg-primary/10" : "hover:bg-ink/5"} cursor-pointer`}
                        onClick={() => setExpandedPair(isExpanded ? null : pairKey)}
                      >
                        <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {dispTicker(row.tickerA)} / {dispTicker(row.tickerB)}
                            <OpenInChartsButton
                              ticker={[row.tickerA, row.tickerB].map((t) => t.startsWith("BASKET:") ? t : t.toUpperCase()).join("/")}
                              label={pairKey.includes("BASKET:") ? `${dispTicker(row.tickerA)}/${dispTicker(row.tickerB)}` : undefined}
                              source="Pair Optimizer"
                              testId={`pairopt-open-charts-${pairKey}`}
                              className="ml-1.5"
                            />
                            <Hinted id="plot-on-charts-row"><button
                              type="button"
                              onClick={plotPair}
                              data-testid={`plot-on-charts-row-${pairKey}`}
                              className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                            >
                              <LineChart className="w-3 h-3" /> Plot
                            </button></Hinted>
                          </span>
                        </td>
                        <td className={`text-center px-2 py-1 ${["text-emerald-400 font-bold", "text-green-400", "text-yellow-300", "text-muted-foreground"][halfLifeTier(row.halfLife, resultsFreq)]}`}>
                          {row.halfLife === Infinity ? "∞" : `${row.halfLife}${barUnit === "days" ? "d" : ""}`}
                        </td>
                        <td className={`text-center px-2 py-1 ${row.hurstExponent < 0.4 ? "text-emerald-400 font-bold" : row.hurstExponent < 0.5 ? "text-green-400" : "text-orange-400"}`}>
                          {row.hurstExponent.toFixed(3)}
                        </td>
                        <td className={`text-center px-2 py-1 ${row.adfPValue <= 0.05 ? "text-emerald-400 font-bold" : row.adfPValue <= 0.1 ? "text-green-400" : "text-muted-foreground"}`}>
                          {row.adfPValue <= 0.01 ? "<.01" : row.adfPValue.toFixed(2)}
                        </td>
                        <td className="text-center px-2 py-1 text-foreground">{row.bestWindow}{barUnit === "days" ? "d" : ""}</td>
                        <td className="text-center px-2 py-1 text-foreground">{buy?.count}</td>
                        <td className="text-center px-2 py-1 text-foreground">{sell?.count}</td>
                        {FWD_HORIZONS.map((h: HorizonDef) => {
                          const rateField = returnMode === "band" ? "bandHitRate" : "hitRate";
                          const br = buy?.[rateField]?.[h.label] ?? buy?.hitRate[h.label];
                          const sr = sell?.[rateField]?.[h.label] ?? sell?.hitRate[h.label];
                          const combined = buy?.count > 0 && sell?.count > 0
                            ? (br * buy.count + sr * sell.count) / (buy.count + sell.count)
                            : buy?.count > 0 ? br : sr;
                          return (
                            <td key={h.label} className={`text-center px-2 py-1 ${hitRateClass(combined)}`}>
                              {formatPct(combined)}
                            </td>
                          );
                        })}
                        {FWD_HORIZONS.filter((_: HorizonDef, i: number) => i >= 2).map((h: HorizonDef) => {
                          const pf = buy?.count > 0 ? buy.profitFactor[h.label] : sell?.profitFactor[h.label];
                          return (
                            <td key={`pf-${h.label}`} className={`text-center px-2 py-1 ${pfTextColor(pf)}`}>
                              {pf >= 99 ? "∞" : pf?.toFixed(2)}
                            </td>
                          );
                        })}
                        <td className="text-center px-2 py-1">
                          <span
                            className="inline-block px-1.5 py-0.5 rounded font-bold"
                            style={{
                              backgroundColor: scoreBackgroundColor(row.compositeScore),
                              color: scoreTextColor(row.compositeScore),
                            }}
                          >
                            {row.compositeScore}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Expanded pair detail */}
            {expandedPair && (() => {
              const detail = (results as PairResult[]).find((r: PairResult) => `${r.tickerA}/${r.tickerB}` === expandedPair);
              if (!detail) return null;
              const renderSummaryTable = (summary: any, side: "buy" | "sell") => (
                <table className="w-full text-[10px] font-mono">
                  <thead>
                    <tr className="text-muted-foreground">
                      <th className="text-left px-1 py-0.5"><ColHead col="horizon" hintId="pairopt-dcol-horizon" label="Horizon" hint={PAIROPT_HINTS["pairopt-dcol-horizon"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="hitRate" align="center" hintId="pairopt-dcol-hit" label="% hit target at end" hint={PAIROPT_HINTS["pairopt-dcol-hit"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="winRate" align="center" hintId="pairopt-dcol-win" label="% positive at end" hint={PAIROPT_HINTS["pairopt-dcol-win"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="avgReturn" align="center" hintId="pairopt-dcol-avg" label="Avg return %" hint={PAIROPT_HINTS["pairopt-dcol-avg"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="medianReturn" align="center" hintId="pairopt-dcol-median" label="Median return %" hint={PAIROPT_HINTS["pairopt-dcol-median"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="avgPeak" align="center" hintId="pairopt-dcol-peak" label="Avg best point %" hint={PAIROPT_HINTS["pairopt-dcol-peak"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="avgTrough" align="center" hintId="pairopt-dcol-trough" label="Avg worst point %" hint={PAIROPT_HINTS["pairopt-dcol-trough"]} /></th>
                      <th className="text-center px-1 py-0.5"><ColHead col="profitFactor" align="center" hintId="pairopt-dcol-pf" label="Profit factor" hint={PAIROPT_HINTS["pairopt-dcol-pf"]} /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {FWD_HORIZONS.map((h: HorizonDef) => (
                      <tr key={h.label}>
                        <td className="px-1 py-0.5 text-foreground font-bold">{h.label}</td>
                        <td className={`text-center px-1 py-0.5 ${hitRateClass(summary.hitRate[h.label])}`}>{formatPct(summary.hitRate[h.label])}</td>
                        <td className={`text-center px-1 py-0.5 ${hitRateClass(summary.winRate[h.label])}`}>{formatPct(summary.winRate[h.label])}</td>
                        {/* Returns are already signed to the trade (computeSignalStats flips the sell side), so positive = profit on both sides. */}
                        <td className={`text-center px-1 py-0.5 ${summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{formatPct(summary.avgReturn[h.label])}</td>
                        <td className={`text-center px-1 py-0.5 ${summary.medianReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>{formatPct(summary.medianReturn[h.label])}</td>
                        <td className="text-center px-1 py-0.5 text-green-400">{formatPct(summary.avgPeak[h.label])}</td>
                        <td className="text-center px-1 py-0.5 text-red-400">{formatPct(summary.avgTrough[h.label])}</td>
                        <td className={`text-center px-1 py-0.5 ${pfTextColor(summary.profitFactor[h.label])}`}>
                          {summary.profitFactor[h.label] >= 99 ? "∞" : summary.profitFactor[h.label]?.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
              return (
                <div className="mt-4 border border-border rounded p-3 bg-card/50">
                  <h4 className="text-xs font-bold text-foreground mb-2">
                    {detail.tickerA} / {detail.tickerB} — Detailed Forward Returns ({selectedMetric})
                  </h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-[10px] font-mono text-emerald-400 font-bold mb-1">
                        BUY SPREAD (Long {detail.tickerA} / Short {detail.tickerB}) — {detail.buySummary?.count ?? 0} signals
                      </div>
                      {renderSummaryTable(detail.buySummary, "buy")}
                    </div>
                    <div>
                      <div className="text-[10px] font-mono text-red-400 font-bold mb-1">
                        SELL SPREAD (Short {detail.tickerA} / Long {detail.tickerB}) — {detail.sellSummary?.count ?? 0} signals
                      </div>
                      {renderSummaryTable(detail.sellSummary, "sell")}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
