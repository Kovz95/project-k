// Reconstructed from recovered-bundle/SetupsScreener-BjAZdHTT.js on 2026-06-11
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { listedBaskets } from "@/lib/autoBaskets";
import { useLocation } from "wouter";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useBaskets } from "@/lib/baskets";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { fetchOhlcSeries } from "@/lib/fetchOhlcSeries";
import { fetchCloseSeries } from "@/lib/fetchCloseSeries";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { useClassTaxonomy, visibleClassKey } from "@/lib/classLevels";
import { computeClassTaxonomy } from "@/lib/classTaxonomy";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { listingPool, manualToListing, priceOnlySet, type ListingRow } from "@/lib/scopeListing";
import { ScopeStartToggle, ScopeBlankLine } from "@/components/ScopeStartToggle";
import { restoredScopeStart, type ScopeStart } from "@/lib/groupScope";
import { useTableWindow } from "@/lib/useTableWindow";
import { PriceOnlyBadge, ScopeSummary } from "@/components/ScopeSummary";
import {
  defaultFeatures,
  featurePresets,
  algoMeta,
  algoKeys,
  featureMeta,
  timeFeatureMeta,
  featureKeys,
  computeTimeDim,
  dispatchAlgo,
} from "@/lib/similarSetupsAlgorithms";
import { computeFeatures } from "@/lib/engine/charts";
import { Play as PlayIcon } from "@/lib/icons";
import { Sparkles, Zap, Loader2, X, AlertCircle } from "lucide-react";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import { Hinted } from "@/components/Hinted";

import { normalizeZ, computeWeightedStats, alignBenchCloses, loadOhlcData, analyzeOneTicker, analyzeConsensus, getHorizonStats, compositeScore, SETUPS_NON_NUMERIC_KEYS, SETUPS_STATUSES, reviveSetupsRow, STATUS_LABEL, fin, setupsColumns, allSetupsColumns, setupsColHead, type AlgoKey, type Horizon, type SortDir, type UniverseMode, type TickerRow, type HorizonStats, type TickerResult } from "@/lib/setupsScreenEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import DateInput from "@/components/DateInput";
import MetricFeatureSlots from "@/components/MetricFeatureSlots";
import { metricFeatureKeys } from "@/lib/similarMetricFeatures";


// ─── TopSetupsList mini-component ─────────────────────────────────────────────

function TopSetupsList({ title, tone, rows, horizon, consensus, onOpen }: { title: string; tone: "long" | "short"; rows: TickerResult[]; horizon: Horizon; consensus: boolean; onOpen: (ticker: string) => void }) {
  const colorClass = tone === "long" ? "text-green-400" : "text-red-400";
  const retColor = (v: number | undefined) => Number.isFinite(v ?? NaN) ? ((v ?? 0) >= 0 ? "text-green-400" : "text-red-400") : "text-muted-foreground dark:text-muted-foreground/85";
  return (
    <div className="bg-card px-3 py-2">
      <div className={`text-[10px] font-mono uppercase tracking-wider mb-1 ${colorClass}`}>{title} · {horizon}</div>
      {rows.length === 0 ? (
        <div className="text-[10px] font-mono text-muted-foreground py-1">(none)</div>
      ) : (
        <table className="w-full text-[10px] font-mono">
          <thead><tr className="text-muted-foreground dark:text-muted-foreground/85">
            <th className="text-left font-normal py-0.5 pr-2 align-bottom"><Hinted id="col-ss-top-rank" hint={{ does: "Rank by setup score (highest first for longs, lowest first for shorts)." }} span><span>Rank</span></Hinted></th>
            {(["ticker", "composite", "median", "hitLong", "hitShort"] as const).map((k, i, arr) => {
              const h = setupsColHead(k, horizon, consensus);
              return (
                <th key={k} data-col={k} className={`${k === "ticker" ? "text-left" : "text-right"} font-normal py-0.5 ${i === arr.length - 1 ? "" : "pr-2"} align-bottom`}>
                  <Hinted id={`col-ss-top-${k}`} hint={h.hint} span><span className="inline-block whitespace-normal">{h.label}</span></Hinted>
                </th>
              );
            })}
          </tr></thead>
          <tbody>
            {rows.map((row, idx) => {
              const h = getHorizonStats(row, horizon);
              return (
                <tr key={row.ticker} onClick={() => onOpen(row.ticker)} className="hover:bg-accent/30 cursor-pointer border-t border-border/30">
                  <td className="py-0.5 pr-2 text-muted-foreground dark:text-muted-foreground/85">{idx + 1}</td>
                  <td className="py-0.5 pr-2 text-foreground font-semibold whitespace-nowrap">
                    {row.ticker}
                    <OpenInChartsButton ticker={row.ticker} source="Setups Screener" testId={`setups-top-${tone}-open-charts-${row.ticker}`} className="ml-1.5" />
                  </td>
                  <td className={`text-right py-0.5 pr-2 ${retColor(row.composite)}`}>{Number.isFinite(row.composite ?? NaN) ? (row.composite! >= 0 ? "+" : "") + row.composite!.toFixed(2) : "—"}</td>
                  <td className={`text-right py-0.5 pr-2 ${retColor(h.med)}`}>{Number.isFinite(h.med ?? NaN) ? `${(h.med! >= 0 ? "+" : "")}${h.med!.toFixed(1)}%` : "—"}</td>
                  <td className="text-right py-0.5 pr-2 text-green-400">{Number.isFinite(h.hL ?? NaN) ? `${h.hL!.toFixed(0)}` : "—"}</td>
                  <td className="text-right py-0.5 text-red-400">{Number.isFinite(h.hS ?? NaN) ? `${h.hS!.toFixed(0)}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function SetupsScreener() {
  const { baskets } = useBaskets();
  const [, navigate] = useLocation();
  const [workbookTickers, setWorkbookTickers] = useState<TickerRow[]>([]);

  useEffect(() => {
    let active = true;
    fetchWorkbookTickers().then((tickers: TickerRow[]) => { if (active) setWorkbookTickers(tickers); }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Universe controls
  const [universeMode, setUniverseMode] = useState<UniverseMode>("all");
  const [classifyDim, setClassifyDim] = useState("sector");
  const [classifyVal, setClassifyVal] = useState("");
  const [basketId, setBasketId] = useState("");
  const universePin = useUniversePin();
  const { metas: globalMetas, loading: globalLoading, error: globalError } = useGlobalUniverse();
  const [globalDim, setGlobalDim] = useState("sector");
  const [globalDimVal, setGlobalDimVal] = useState("");
  // Blank start on Global (docs/global-blank-start-plan.md): picking the Global mode sets
  // Blank; a saved Global view without it reopens as "all" (as it showed).
  const [globalStart, setGlobalStart] = useState<ScopeStart>("all");
  const classTax = useClassTaxonomy();
  const excludedWb = useExcludedTickers("workbook");
  // Global rows carry their listing, so results never show a row id.
  const globalPool = useMemo(
    () => (universeMode === "global" ? listingPool(workbookTickers as any[], globalMetas as any[], excludedWb) : []),
    [universeMode, workbookTickers, globalMetas, excludedWb],
  );
  const globalTax = useMemo(() => computeClassTaxonomy(globalPool as any[]), [globalPool]);
  const priceOnly = useMemo(() => priceOnlySet(globalPool), [globalPool]);

  // Algo controls
  const [algo, setAlgo] = useState<AlgoKey>("knn");
  const [dtwWindow, setDtwWindow] = useState(60);
  const [kernelH, setKernelH] = useState(0);
  const [regimeK, setRegimeK] = useState(5);
  const [nNeighbors, setNNeighbors] = useState(20);
  const [exclusion, setExclusion] = useState(252);
  // Daily or completed weekly bars (frequency plan F3 low).
  const [setupsBars, setSetupsBars] = useState<"daily" | "weekly">("daily");
  const [enabledFeatures, setEnabledFeatures] = useState<Set<string>>(() => new Set(defaultFeatures as string[]));
  const [selectedHorizon, setSelectedHorizon] = useState<Horizon>("3M");
  const [consensusMode, setConsensusMode] = useState(false);
  const [consensusPresets, setConsensusPresets] = useState<Set<string>>(() => new Set(Object.keys(featurePresets as object).filter(k => k !== "Classic (6)")));

  // Sort
  const [sortCol, setSortCol] = useState("composite");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // Run state
  const [isRunning, setIsRunning] = useState(false);
  // "As of": analyze the bars up to this date (what the screen showed that day). Empty = today.
  const [asOf, setAsOf] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<TickerResult[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelRef = useRef(false);

  // ── Persistence: screen results survive unmount / refresh / navigation.
  // A run in flight at save time is not persisted (its batches land on the
  // unmounted component), so the restore reads as "not run yet". A cancelled
  // run persists as-is (its pending rows are what the table showed). Horizon
  // + consensus mode ride along: both gate which columns the table renders
  // for the restored rows.
  const serializeState = useCallback(
    () => ({
      results: isRunning ? [] : results,
      selectedHorizon,
      consensusMode,
    }),
    [results, isRunning, selectedHorizon, consensusMode],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (state.selectedHorizon === "1M" || state.selectedHorizon === "3M" || state.selectedHorizon === "6M" || state.selectedHorizon === "1Y") {
      setSelectedHorizon(state.selectedHorizon);
    }
    if (typeof state.consensusMode === "boolean") setConsensusMode(state.consensusMode);
    if (Array.isArray(state.results)) {
      setResults(
        state.results
          .filter((r: any) => r && typeof r.ticker === "string" && SETUPS_STATUSES.has(r.status))
          .map(reviveSetupsRow),
      );
    }
  }, []);
  useWorkspaceState("setups-screener", serializeState, hydrateState, { resultFields: ["results"] });

  // Classify dimension values
  const classifyValues = useMemo(() => {
    const vals = new Set<string>();
    for (const t of workbookTickers) { const v = t[classifyDim]; if (v) vals.add(String(v)); }
    return Array.from(vals).sort();
  }, [workbookTickers, classifyDim]);

  const globalDimValues = useMemo(() => {
    const vals = new Set<string>();
    for (const m of globalPool) { const v = m[globalDim]; if (v) vals.add(String(v)); }
    return Array.from(vals).sort();
  }, [globalPool, globalDim]);

  useEffect(() => {
    if (universeMode === "classification" && classifyValues.length && !classifyValues.includes(classifyVal)) setClassifyVal(classifyValues[0]);
  }, [universeMode, classifyValues, classifyVal]);

  const baseUniverseTickers = useMemo(() => {
    if (universeMode === "global") {
      if (globalDimVal) return globalPool.filter(m => String(m[globalDim] ?? "") === globalDimVal).map(m => m.ticker);
      return globalPool.map(m => m.ticker);
    }
    if (workbookTickers.length === 0) return [];
    if (universeMode === "all") return workbookTickers.map(t => t.ticker);
    if (universeMode === "classification" && classifyVal) return workbookTickers.filter(t => String(t[classifyDim] ?? "") === classifyVal).map(t => t.ticker);
    if (universeMode === "basket" && basketId) { const b = baskets.find(b => b.id === basketId); return b ? b.tickers : []; }
    return [];
  }, [workbookTickers, universeMode, classifyDim, classifyVal, basketId, baskets, globalPool, globalDim, globalDimVal]);

  // ── 6-level classification + Country/Exchange filters, applied to whatever
  // pool the universe mode resolves (same pattern as Ranking). classFilters
  // persist to localStorage; geo persists via its own storage key.
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => {
    try {
      const s = localStorage.getItem("setups-class-filters-v1");
      if (s) return deserializeClassFilters(JSON.parse(s));
    } catch {}
    return emptyClassFilters();
  });
  useEffect(() => {
    try { localStorage.setItem("setups-class-filters-v1", JSON.stringify(serializeClassFilters(classFilters))); } catch {}
  }, [classFilters]);
  const [classSearch, setClassSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geoPool = universeMode === "global" ? (globalPool as any[]) : (workbookTickers as any[]);
  const geo = useGeoFilter(geoPool, "setups-geo");

  const clfActive = useMemo(
    () =>
      Object.values(classFilters).some((s) => s.size > 0) ||
      classSearch !== "" ||
      manualTickers.size > 0 ||
      geo.hasActiveGeo,
    [classFilters, classSearch, manualTickers, geo.hasActiveGeo],
  );

  const blankGlobal = universeMode === "global" && globalStart === "blank" && !globalDimVal;
  // Universe under the live definition (mode, basket / class value, class + geo filters, typed names).
  const liveUniverseTickers = useMemo(() => {
    if (!clfActive) return blankGlobal ? [] : baseUniverseTickers;
    const metaBy = new Map<string, any>();
    for (const m of workbookTickers) metaBy.set(String(m.ticker).toUpperCase(), m);
    for (const m of globalMetas as any[]) { const k = String(m.ticker).toUpperCase(); if (!metaBy.has(k)) metaBy.set(k, m); }
    for (const m of globalPool) metaBy.set(String(m.ticker).toUpperCase(), m);
    const metas = baseUniverseTickers.map(t => metaBy.get(String(t).toUpperCase()) ?? { ticker: t });
    const filtered = geo.filterByGeo(applyClassFilters(metas as any[], classFilters, classSearch, manualToListing(manualTickers, globalPool), { blank: blankGlobal, geoActive: geo.hasActiveGeo }));
    return filtered.map((m: any) => m.ticker);
  }, [baseUniverseTickers, clfActive, blankGlobal, geo.hasActiveGeo, workbookTickers, globalMetas, globalPool, classFilters, classSearch, manualTickers, geo.filterByGeo]);
  // A template's exact saved list replaces the live definition (lib/universePin). The run
  // takes plain symbols, so the saved list runs as-is.
  const universeTickers = universePin.tickers ?? liveUniverseTickers;
  const scopeRows = useMemo<ListingRow[]>(() => {
    if (universeMode !== "global") return [];
    const by = new Map(globalPool.map((m) => [m.ticker, m] as const));
    return universeTickers.map((t) => by.get(t) ?? { ticker: t });
  }, [universeMode, universeTickers, globalPool]);

  const handleRun = async () => {
    if (universeTickers.length === 0) { setErrorMsg("Universe is empty"); return; }
    setErrorMsg(null);
    setIsRunning(true);
    cancelRef.current = false;
    setProgress({ done: 0, total: universeTickers.length });
    setResults(universeTickers.map(ticker => ({ ticker, status: "pending" })));

    let benchDates: string[] = [], benchCloses: number[] = [];
    try {
      const spyData = await fetchOhlcSeries("SPY");
      benchDates = spyData.dates; benchCloses = spyData.closes;
    } catch { /**/ }

    const algoParams = { n: nNeighbors, dtwWindow, kernelH, regimeK };
    const presetsMap: Record<string, string[]> = {};
    if (consensusMode) {
      for (const key of Object.keys(featurePresets as object)) {
        if (consensusPresets.has(key)) presetsMap[key] = (featurePresets as Record<string, string[]>)[key];
      }
      if (Object.keys(presetsMap).length === 0) { setErrorMsg("Consensus mode requires at least one selected preset"); setIsRunning(false); return; }
    }

    const BATCH = consensusMode ? 4 : 6;
    const queue = [...universeTickers];
    let done = 0;

    while (queue.length > 0 && !cancelRef.current) {
      const batch = queue.splice(0, BATCH);
      const inBatch = new Set(batch);
      setResults(prev => prev.map(r => inBatch.has(r.ticker) ? { ...r, status: "running" } : r));
      const batchResults = await Promise.all(batch.map(ticker =>
        consensusMode
          ? analyzeConsensus({ ticker, benchDates, benchClosesArr: benchCloses, algo, algoParams, exclusion, presets: presetsMap, asOf: asOf || undefined, bars: setupsBars })
          : analyzeOneTicker({ ticker, benchDates, benchClosesArr: benchCloses, enabled: enabledFeatures, algo, algoParams, exclusion, asOf: asOf || undefined, bars: setupsBars })
      ));
      done += batchResults.length;
      setProgress({ done, total: universeTickers.length });
      setResults(prev => {
        const updated = prev.slice();
        const byTicker = new Map(batchResults.map((r) => [r.ticker, r]));
        for (let k = 0; k < updated.length; k++) { const r = byTicker.get(updated[k].ticker); if (r) updated[k] = r; }
        return updated;
      });
    }
    setIsRunning(false);
    cancelRef.current = false;
  };

  const handleCancel = () => { cancelRef.current = true; };

  const resultsWithComposite = useMemo(() => results.map(r => r.status === "ok" ? { ...r, composite: compositeScore(r, selectedHorizon, consensusMode) } : r), [results, selectedHorizon, consensusMode]);

  const cfColumns = useMemo(() => setupsColumns(selectedHorizon, consensusMode), [selectedHorizon, consensusMode]);
  const cf = useColumnFilters(cfColumns, { persistKey: "setups-screener" });

  // ── Saved workspace: settings only (screen results stay in useWorkspaceState).
  const serializeWorkspace = useCallback(() => ({
    universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart,
    algo, dtwWindow, kernelH, regimeK, nNeighbors, exclusion,
    ...(setupsBars === "weekly" ? { setupsBars } : {}),
    enabledFeatures: [...enabledFeatures],
    selectedHorizon, consensusMode,
    consensusPresets: [...consensusPresets],
    sortCol, sortDir,
    asOf,
    classFilters: serializeClassFilters(classFilters),
    classSearch,
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    colFilters: cf.filters,
    universePin: universePin.serialize(),
  }), [universePin.serialize, asOf, universeMode, classifyDim, classifyVal, basketId, globalDim, globalDimVal, globalStart, algo, dtwWindow, kernelH, regimeK, nNeighbors, exclusion, setupsBars, enabledFeatures, selectedHorizon, consensusMode, consensusPresets, sortCol, sortDir, classFilters, classSearch, manualTickers, geo.state.nations, geo.state.exchanges, cf.filters]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    if (typeof s.asOf === "string") setAsOf(s.asOf);
    if (s.universeMode === "all" || s.universeMode === "classification" || s.universeMode === "basket" || s.universeMode === "global") setUniverseMode(s.universeMode);
    if (typeof s.classifyDim === "string") setClassifyDim(visibleClassKey(s.classifyDim));
    if (typeof s.classifyVal === "string") setClassifyVal(s.classifyVal);
    if (typeof s.basketId === "string") setBasketId(s.basketId);
    if (typeof s.globalDim === "string") setGlobalDim(visibleClassKey(s.globalDim));
    if (typeof s.globalDimVal === "string") setGlobalDimVal(s.globalDimVal);
    const savedStart = restoredScopeStart({ start: s.globalStart, source: s.universeMode === "global" ? "global" : undefined });
    if (savedStart) setGlobalStart(savedStart);
    if (typeof s.algo === "string" && s.algo) setAlgo(s.algo);
    if (num(s.dtwWindow)) setDtwWindow(s.dtwWindow);
    if (num(s.kernelH)) setKernelH(s.kernelH);
    if (num(s.regimeK)) setRegimeK(s.regimeK);
    if (num(s.nNeighbors)) setNNeighbors(s.nNeighbors);
    if (num(s.exclusion)) setExclusion(s.exclusion);
    setSetupsBars(s.setupsBars === "weekly" ? "weekly" : "daily");
    if (Array.isArray(s.enabledFeatures)) setEnabledFeatures(new Set(s.enabledFeatures));
    if (s.selectedHorizon === "1M" || s.selectedHorizon === "3M" || s.selectedHorizon === "6M" || s.selectedHorizon === "1Y") setSelectedHorizon(s.selectedHorizon);
    if (typeof s.consensusMode === "boolean") setConsensusMode(s.consensusMode);
    if (Array.isArray(s.consensusPresets)) setConsensusPresets(new Set(s.consensusPresets));
    if (typeof s.sortCol === "string") setSortCol(s.sortCol);
    if (s.sortDir === "asc" || s.sortDir === "desc") setSortDir(s.sortDir);
    if (s.classFilters !== undefined) setClassFilters(deserializeClassFilters(s.classFilters));
    if (typeof s.classSearch === "string") setClassSearch(s.classSearch);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers));
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges));
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [geo.setNations, geo.setExchanges, cf.setAll, universePin.hydrate]);
  useWorkspaceTab("setups-screener", serializeWorkspace, restoreWorkspace);
  const filteredResults = useMemo(() => cf.apply(resultsWithComposite), [cf.apply, resultsWithComposite]);

  const sortedResults = useMemo(() => {
    // Status sorts the WHOLE list (the ok/other split below intentionally
    // pins non-ok rows to the bottom for every other column).
    if (sortCol === "status") {
      return [...filteredResults].sort((a, b) =>
        sortDir === "asc" ? a.status.localeCompare(b.status) : b.status.localeCompare(a.status));
    }
    const ok = filteredResults.filter(r => r.status === "ok");
    const other = filteredResults.filter(r => r.status !== "ok");
    const getVal = (r: TickerResult): number | string => {
      const h = getHorizonStats(r, selectedHorizon);
      switch (sortCol) {
        case "ticker": return r.ticker;
        case "median": return h.med ?? NaN;
        case "mean": return h.mean ?? NaN;
        case "p25": return h.p25 ?? NaN;
        case "p75": return h.p75 ?? NaN;
        case "hitLong": return h.hL ?? NaN;
        case "hitLongEdge": return (h.hL ?? NaN) - (h.bL ?? NaN);
        case "hitShort": return h.hS ?? NaN;
        case "hitShortEdge": return (h.hS ?? NaN) - (h.bS ?? NaN);
        case "n": return r.matchN ?? NaN;
        case "composite": return r.composite ?? NaN;
        case "agreement": return r.consensus_agreement ?? NaN;
        case "dispersion": return (selectedHorizon === "1M" ? r.consensus_sd1M : selectedHorizon === "3M" ? r.consensus_sd3M : selectedHorizon === "6M" ? r.consensus_sd6M : r.consensus_sd1Y) ?? NaN;
        case "snr": return r.consensus_snr ?? NaN;
        case "validPresets": return r.consensus_validPresets ?? NaN;
        case "verdict": return r.consensus_verdict ?? "";
        default: return NaN;
      }
    };
    ok.sort((a, b) => {
      const va = getVal(a), vb = getVal(b);
      if (typeof va === "string" && typeof vb === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      const na = typeof va === "number" ? va : NaN;
      const nb = typeof vb === "number" ? vb : NaN;
      if (!Number.isFinite(na) && !Number.isFinite(nb)) return 0;
      if (!Number.isFinite(na)) return 1;
      if (!Number.isFinite(nb)) return -1;
      return sortDir === "asc" ? na - nb : nb - na;
    });
    return [...ok, ...other];
  }, [filteredResults, sortCol, sortDir, selectedHorizon]);

  const win = useTableWindow(sortedResults.length, 20);

  const topLong = useMemo(() => [...resultsWithComposite].filter(r => r.status === "ok" && Number.isFinite(r.composite ?? NaN)).sort((a, b) => (b.composite ?? -Infinity) - (a.composite ?? -Infinity)).slice(0, 10), [resultsWithComposite]);
  const topShort = useMemo(() => [...resultsWithComposite].filter(r => r.status === "ok" && Number.isFinite(r.composite ?? NaN)).sort((a, b) => (a.composite ?? Infinity) - (b.composite ?? Infinity)).slice(0, 10), [resultsWithComposite]);

  const handleOpenTicker = (ticker: string) => navigate(`/similar-setups?ticker=${encodeURIComponent(ticker)}`);
  const applyPreset = (name: string) => {
    if (name === "__none__") return;
    const features = (featurePresets as Record<string, string[]>)[name];
    // A preset swaps the price features; metric features (P13) stay.
    if (features) setEnabledFeatures((prev) => new Set([...features, ...metricFeatureKeys(prev)]));
  };

  const universeLabelText = universeMode === "global"
    ? globalLoading ? "Global (loading…)" : `Global · ${globalDimVal || "all"} (${universeTickers.length})`
    : universeMode === "classification" ? `${classifyDim}=${classifyVal} (${universeTickers.length})`
    : universeMode === "basket" ? (() => { const b = baskets.find(b => b.id === basketId); return b ? `${b.name} (${b.tickers.length})` : "(pick basket)"; })()
    : `All (${workbookTickers.length})`;

  const sortHeader = (col: string, align: "left" | "right" = "right") => {
    const h = setupsColHead(col, selectedHorizon, consensusMode);
    return (
      <th className={`font-normal py-1 px-2 align-bottom ${align === "right" ? "text-right" : "text-left"}`}>
        <ColHead label={h.label} hint={h.hint} hintId={`col-ss-${col}`} col={col} align={align}
          active={sortCol === col} dir={sortDir === "asc" ? "asc" : "desc"}
          onSort={() => { if (sortCol === col) setSortDir(sortDir === "asc" ? "desc" : "asc"); else { setSortCol(col); setSortDir(col === "ticker" ? "asc" : "desc"); } }}
          filter={<ColumnFilterButton cf={cf} columnKey={col} rows={resultsWithComposite} />} />
      </th>
    );
  };

  const fmtRet = (v: number | undefined) => Number.isFinite(v ?? NaN) ? `${v! >= 0 ? "+" : ""}${v!.toFixed(1)}%` : "—";
  const fmtEdge = (v: number | undefined) => Number.isFinite(v ?? NaN) ? `${v! >= 0 ? "+" : ""}${v!.toFixed(0)}pp` : "—";
  const fmtNum = (v: number | undefined) => Number.isFinite(v ?? NaN) ? v!.toFixed(2) : "—";
  const retColor = (v: number | undefined) => Number.isFinite(v ?? NaN) ? ((v! >= 0) ? "text-green-400" : "text-red-400") : "text-muted-foreground dark:text-muted-foreground/85";
  const edgeColor = (v: number | undefined, positive: boolean) => Number.isFinite(v ?? NaN) ? (positive ? ((v! >= 0) ? "text-green-400 dark:text-green-400/80" : "text-red-400 dark:text-red-400/85") : ((v! >= 0) ? "text-red-400 dark:text-red-400/85" : "text-green-400 dark:text-green-400/80")) : "text-muted-foreground dark:text-muted-foreground/85";

  return (
    <div className="flex flex-col h-full bg-background overflow-auto" data-testid="setups-screener-page">
      {/* Header bar */}
      <div className="px-3 py-2 border-b border-border flex items-center gap-3 flex-wrap bg-card">
        <Sparkles className="w-4 h-4 text-amber-400" />
        <h1 className="text-sm font-mono font-semibold text-foreground">
          Setups Screener · <span className="text-amber-300">{universeLabelText}</span>
        </h1>
        <PagePresets
          storageKey="reit-viz:setups-screener:presets"
          capture={() => ({
            universeMode, algo, selectedHorizon,
            enabledFeatures: [...enabledFeatures],
            consensusPresets: [...consensusPresets],
            classFilters: serializeClassFilters(classFilters),
            manualTickers: [...manualTickers],
            colFilters: cf.filters,
          })}
          apply={(cfg) => {
            if (typeof cfg?.universeMode === "string") setUniverseMode(cfg.universeMode as UniverseMode);
            if (typeof cfg?.algo === "string") setAlgo(cfg.algo as AlgoKey);
            if (typeof cfg?.selectedHorizon === "string") setSelectedHorizon(cfg.selectedHorizon as Horizon);
            if (Array.isArray(cfg?.enabledFeatures)) setEnabledFeatures(new Set(cfg.enabledFeatures));
            if (Array.isArray(cfg?.consensusPresets)) setConsensusPresets(new Set(cfg.consensusPresets));
            if (cfg?.classFilters) setClassFilters(deserializeClassFilters(cfg.classFilters));
            if (Array.isArray(cfg?.manualTickers)) setManualTickers(new Set(cfg.manualTickers));
            if (cfg?.colFilters !== undefined) cf.setAll(cfg.colFilters);
          }}
          testIdPrefix="setups-presets"
          universe={() => universeTickers}
          pin={universePin}
        />
        {isRunning && (
          <span className="text-[10px] font-mono text-muted-foreground flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />{progress.done}/{progress.total}
          </span>
        )}
        {!isRunning && results.length > 0 && (
          <span className="text-[10px] font-mono text-muted-foreground">
            {results.filter(r => r.status === "ok").length} ok · {results.filter(r => r.status === "skipped").length} skipped · {results.filter(r => r.status === "error").length} error
          </span>
        )}
        <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85">
          horizon: <span className="text-foreground">{selectedHorizon}</span> · {(algoMeta as Record<string, { label: string }>)[algo]?.label} · {consensusMode ? <span className="text-amber-300">consensus ({consensusPresets.size} presets)</span> : <>features {enabledFeatures.size}</>}
        </span>
      </div>

      {universePin.state && (
        <div className="px-3 pt-1.5">
          <UniversePinBanner pin={universePin} liveTickers={liveUniverseTickers} testIdPrefix="setups-pin" />
        </div>
      )}

      {/* Controls bar */}
      <div className="px-3 py-2 border-b border-border bg-card/60 flex items-center gap-3 flex-wrap">
        <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Universe</span>
        <div className="flex rounded border border-border overflow-hidden">
          {(["all", "classification", "basket", "global"] as UniverseMode[]).map(mode => (
            <button key={mode} onClick={() => { if (mode === "global" && universeMode !== "global") setGlobalStart("blank"); setUniverseMode(mode); }}
              className={`text-[11px] font-mono px-2.5 py-1 transition-colors ${universeMode === mode ? "bg-amber-500/15 text-amber-300 border-r border-border last:border-r-0" : "bg-card text-muted-foreground hover:text-foreground hover:bg-accent border-r border-border last:border-r-0"}`}
              data-testid={`ss-univ-${mode}`}
              title={mode === "global" ? "FactSet/RBICS GLOBAL universe (~9,000 tickers, priced from the alert price store)" : undefined}>
              {mode}
            </button>
          ))}
        </div>

        {universeMode === "classification" && (
          <>
            <select value={classifyDim} onChange={e => setClassifyDim(e.target.value)} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
              {classTax.keys.map(d => <option key={d} value={d}>{classTax.label(d)}</option>)}
            </select>
            <select value={classifyVal} onChange={e => setClassifyVal(e.target.value)} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground max-w-[200px]">
              {classifyValues.length === 0 && <option value="">(load…)</option>}
              {classifyValues.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </>
        )}
        {universeMode === "basket" && (
          <select value={basketId} onChange={e => setBasketId(e.target.value)} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground max-w-[260px]">
            <option value="">(pick basket)</option>
            {listedBaskets(baskets, basketId).map(b => <option key={b.id} value={b.id}>{b.name} · {b.tickers.length}</option>)}
          </select>
        )}
        {universeMode === "global" && (
          <>
            <select value={globalDim} onChange={e => { setGlobalDim(e.target.value); setGlobalDimVal(""); }} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground" disabled={globalLoading}>
              {globalTax.keys.map(d => <option key={d} value={d}>{globalTax.label(d)}</option>)}
            </select>
            <select value={globalDimVal} onChange={e => setGlobalDimVal(e.target.value)} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground max-w-[220px]" disabled={globalLoading}>
              <option value="">{globalStart === "blank" ? "(no group)" : `(all ${globalLoading ? "" : globalPool.length.toLocaleString()})`}</option>
              {globalDimValues.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
            {globalError && <span className="text-[10px] text-rose-400" title={globalError}>load error</span>}
            <ScopeStartToggle start={globalStart} onChange={setGlobalStart} testIdPrefix="ss-global" />
          </>
        )}

        <span className="w-px h-5 bg-border" />
        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Algo</label>
        <select value={algo} onChange={e => setAlgo(e.target.value)} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground" title={(algoMeta as Record<string, { tooltip: string }>)[algo]?.tooltip}>
          {(algoKeys as string[]).map(k => <option key={k} value={k}>{(algoMeta as Record<string, { label: string }>)[k]?.label}</option>)}
        </select>
        <button onClick={() => setConsensusMode(v => !v)}
          className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${consensusMode ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"}`}
          title="Run all selected presets per ticker and aggregate.">
          Consensus {consensusMode ? "ON" : "OFF"}
        </button>

        {algo === "dtw" && (
          <>
            <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">W</label>
            <select value={dtwWindow} onChange={e => setDtwWindow(Number(e.target.value))} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
              {[20, 30, 40, 60, 90, 120, 180, 252].map(v => <option key={v} value={v}>{v}b</option>)}
            </select>
          </>
        )}
        {algo === "kernel" && (
          <>
            <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">h</label>
            <select value={kernelH} onChange={e => setKernelH(Number(e.target.value))} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
              <option value={0}>auto</option>
              {[0.5, 1, 1.5, 2, 3].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </>
        )}
        {algo === "regime" && (
          <>
            <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">K</label>
            <select value={regimeK} onChange={e => setRegimeK(Number(e.target.value))} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
              {[2, 3, 4, 5, 6, 8, 10, 12].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </>
        )}

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">N</label>
        <select value={nNeighbors} onChange={e => setNNeighbors(Number(e.target.value))} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
          {[10, 20, 30, 50, 100].map(v => <option key={v} value={v}>{v}</option>)}
        </select>

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider" title="Bar size: daily, or completed weekly bars — every feature on weekly bars, analogs matched week to week, forward 1M / 3M / 6M / 1Y = 4 / 13 / 26 / 52 weeks; day-of-week features are skipped. Needs 2 years of weekly history.">Bars</label>
        <div className="flex rounded border border-border overflow-hidden">
          {(["daily", "weekly"] as const).map((b) => (
            <button key={b} type="button" onClick={() => setSetupsBars(b)} data-testid={`setups-bars-${b}`}
              className={`text-[11px] font-mono px-1.5 py-0.5 ${setupsBars === b ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{b === "daily" ? "D" : "W"}</button>
          ))}
        </div>

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Excl</label>
        <select value={exclusion} onChange={e => setExclusion(Number(e.target.value))} className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground">
          <option value={63}>3M</option><option value={126}>6M</option>
          <option value={252}>1Y</option><option value={504}>2Y</option>
        </select>

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Horizon</label>
        <div className="flex rounded border border-border overflow-hidden">
          {(["1M", "3M", "6M", "1Y"] as Horizon[]).map(h => (
            <button key={h} onClick={() => setSelectedHorizon(h)}
              className={`text-[11px] font-mono px-2 py-0.5 transition-colors ${selectedHorizon === h ? "bg-amber-500/15 text-amber-300 border-r border-border last:border-r-0" : "bg-card text-muted-foreground hover:text-foreground hover:bg-accent border-r border-border last:border-r-0"}`}>
              {h}
            </button>
          ))}
        </div>

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Preset</label>
        <select onChange={e => { applyPreset(e.target.value); e.target.value = "__none__"; }} defaultValue="__none__" className="text-[10px] font-mono px-2 py-0.5 bg-background border border-border rounded text-foreground">
          <option value="__none__">(apply preset…)</option>
          {Object.keys(featurePresets as object).map(k => <option key={k} value={k}>{k}</option>)}
        </select>

        <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1" title="Analyze the bars up to this date, so the screen shows what it showed that day. Empty = today.">
          As of
          <DateInput className="h-6 w-28 text-[10px] px-1" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="setups-asof" />
          {asOf && (<button type="button" className="normal-case text-[10px] hover:text-foreground" onClick={() => setAsOf("")} title="Back to today" data-testid="setups-asof-clear">Latest</button>)}
        </label>
        <div className="flex-1" />
        {isRunning ? (
          <button onClick={handleCancel} className="text-[11px] font-mono px-3 py-1 rounded bg-red-500/15 text-red-300 border border-red-500/60 hover:bg-red-500/25 flex items-center gap-1">
            <X className="w-3 h-3" />Cancel
          </button>
        ) : (
          <button onClick={handleRun} disabled={universeTickers.length === 0} data-testid="setups-run"
            className="text-[11px] font-mono px-3 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/60 hover:bg-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1">
            <PlayIcon className="w-3 h-3" />Run · {universeTickers.length} tickers
          </button>
        )}
        <AlertMeButton
          screenId="setups-screener"
          route="/setups-screener"
          presetKey="reit-viz:setups-screener:presets"
          defaultName={`Setups · ${consensusMode ? "consensus" : algo} · ${selectedHorizon}${cf.active.length ? " · filtered" : " · top 10"}`}
          getSpec={() => {
            if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
            if (universeTickers.length === 0) return { error: "Universe is empty" };
            const presets: Record<string, string[]> = {};
            if (consensusMode) {
              for (const key of Object.keys(featurePresets as object)) if (consensusPresets.has(key)) presets[key] = (featurePresets as Record<string, string[]>)[key];
              if (Object.keys(presets).length === 0) return { error: "Consensus mode requires at least one selected preset" };
            }
            return {
              spec: {
                tickers: universeTickers, consensusMode, presets, algo, exclusion, horizon: selectedHorizon, ...(setupsBars === "weekly" ? { bars: "weekly" } : {}),
                enabled: [...enabledFeatures], algoParams: { n: nNeighbors, dtwWindow, kernelH, regimeK },
                colFilters: cf.active.length ? cf.filters : null, topN: 10,
              },
              summary: `Every night: run the analog screen on ${universeTickers.length} names and report names that newly ${cf.active.length ? `pass ${cf.active.length === 1 ? "the column filter" : `all ${cf.active.length} column filters`}` : `enter the top 10 by ${selectedHorizon} composite`}.`,
            };
          }}
          getConfig={() => serializeWorkspace()}
          testIdPrefix="setups-alert"
        />
      </div>

      {/* Classification + Country/Exchange pool filters */}
      <div className="px-3 py-1.5 border-b border-border bg-card/40 flex items-center gap-1.5 flex-wrap">
        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={classSearch}
          onSearchChange={setClassSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={universeTickers.length}
          totalCount={baseUniverseTickers.length}
          testIdPrefix="setups"
          tickerPoolOverride={universeMode === "global" ? globalPool : undefined}
          extraFilters={geo.geoFilterUI}
        />
        {universeMode === "global" && !globalLoading && <div className="w-full">{blankGlobal && !clfActive ? <ScopeBlankLine testIdPrefix="ss-global" /> : <ScopeSummary rows={scopeRows} testIdPrefix="setups-scope" />}</div>}
      </div>

      {/* Metric features (P13): added to every name's feature vector; consensus runs the presets only. */}
      {!consensusMode && (
        <div className="px-3 py-1.5 border-b border-border">
          <MetricFeatureSlots enabled={enabledFeatures} onChange={setEnabledFeatures} testIdPrefix="setups-mfeat" disabled={isRunning} />
        </div>
      )}

      {/* Consensus preset row */}
      {consensusMode && (
        <div className="px-3 py-2 border-b border-border bg-amber-500/5 flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-mono text-amber-300 uppercase tracking-wider mr-1">Consensus presets</span>
          {Object.keys(featurePresets as object).map(key => {
            const active = consensusPresets.has(key);
            return (
              <button key={key} onClick={() => setConsensusPresets(prev => { const s = new Set(prev); s.has(key) ? s.delete(key) : s.add(key); return s; })}
                className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${active ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"}`}>
                {key}
              </button>
            );
          })}
          <button onClick={() => setConsensusPresets(new Set(Object.keys(featurePresets as object)))} className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent ml-2">All</button>
          <button onClick={() => setConsensusPresets(new Set())} className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent">None</button>
          <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 ml-2">{consensusPresets.size} preset{consensusPresets.size === 1 ? "" : "s"} selected · per-ticker runs {consensusPresets.size}× algorithm</span>
        </div>
      )}

      {/* Progress bar */}
      {isRunning && progress.total > 0 && (
        <div className="px-3 py-1 border-b border-border bg-card/40">
          <div className="h-1.5 bg-border rounded overflow-hidden">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${progress.done / progress.total * 100}%` }} />
          </div>
        </div>
      )}

      {/* Error message */}
      {errorMsg && (
        <div className="px-3 py-2 border-b border-border bg-red-500/5 text-red-400 text-[11px] font-mono flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5" />{errorMsg}
        </div>
      )}

      {/* Top setups panels */}
      {results.length > 0 && (topLong.length + topShort.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-border border-b border-border">
          <TopSetupsList title="Top long setups" tone="long" rows={topLong} horizon={selectedHorizon} consensus={consensusMode} onOpen={handleOpenTicker} />
          <TopSetupsList title="Top short setups" tone="short" rows={topShort} horizon={selectedHorizon} consensus={consensusMode} onOpen={handleOpenTicker} />
        </div>
      )}

      {/* Main table */}
      <div className="flex-1 min-h-0 overflow-auto" ref={win.scrollRef}>
        {results.length === 0 && !isRunning && (
          <div className="px-3 py-8 text-center text-[11px] font-mono text-muted-foreground">
            Set up the universe and parameters above, then click <span className="text-amber-300">Run</span> to screen.<br />
            First run fetches OHLCV per ticker (cached on later runs).
          </div>
        )}
        {results.length > 0 && (
          <>
          <ColumnFilterBar cf={cf} shown={sortedResults.length} total={resultsWithComposite.length} className="px-3 py-1 border-b border-border" />
          <table className="w-full text-[10px] font-mono">
            <thead className="sticky top-0 bg-card border-b border-border z-20 [&_th]:bg-card">
              <tr className="text-muted-foreground dark:text-muted-foreground/85">
                {sortHeader("ticker", "left")}
                {sortHeader("composite")}
                {sortHeader("median")}
                {!consensusMode && sortHeader("mean")}
                {!consensusMode && (selectedHorizon === "1M" || selectedHorizon === "3M") && sortHeader("p25")}
                {!consensusMode && (selectedHorizon === "1M" || selectedHorizon === "3M") && sortHeader("p75")}
                {sortHeader("hitLong")}
                {sortHeader("hitLongEdge")}
                {sortHeader("hitShort")}
                {sortHeader("hitShortEdge")}
                {consensusMode && sortHeader("agreement")}
                {consensusMode && sortHeader("dispersion")}
                {consensusMode && sortHeader("snr")}
                {consensusMode && sortHeader("validPresets")}
                {!consensusMode && sortHeader("n")}
                {consensusMode && sortHeader("verdict", "left")}
                {sortHeader("status", "left")}
              </tr>
            </thead>
            <tbody ref={win.bodyRef}>
              {win.padTop > 0 && <tr data-spacer aria-hidden="true" style={{ height: win.padTop }}><td colSpan={20} /></tr>}
              {sortedResults.length === 0 && (
                <tr><td colSpan={20} className="py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>
              )}
              {sortedResults.slice(win.first, win.last).map(row => {
                const h = getHorizonStats(row, selectedHorizon);
                const longEdge = (h.hL ?? NaN) - (h.bL ?? NaN);
                const shortEdge = (h.hS ?? NaN) - (h.bS ?? NaN);
                const sdCol = selectedHorizon === "1M" ? row.consensus_sd1M : selectedHorizon === "3M" ? row.consensus_sd3M : selectedHorizon === "6M" ? row.consensus_sd6M : row.consensus_sd1Y;
                return (
                  <tr key={row.ticker} onClick={() => row.status === "ok" && handleOpenTicker(row.ticker)} data-testid={`setups-row-${row.ticker}`} data-status={row.status}
                    className={`border-t border-border/40 ${row.status === "ok" ? "hover:bg-accent/30 cursor-pointer" : "opacity-60"}`}>
                    <td className="text-foreground py-0.5 px-2 font-semibold whitespace-nowrap">{row.ticker}<OpenInChartsButton ticker={row.ticker} source="Setups Screener" testId={`setups-open-charts-${row.ticker}`} className="ml-1.5" /><CreateAlertButton prefill={{ symbol: row.ticker, from: "Setups Screener" }} className="ml-1.5" testId={`setups-create-alert-${row.ticker}`} />{priceOnly.has(row.ticker) && <> <PriceOnlyBadge /></>}</td>
                    <td className={`text-right py-0.5 px-2 ${retColor(row.composite)}`}>{fmtNum(row.composite)}</td>
                    <td className={`text-right py-0.5 px-2 ${retColor(h.med)}`}>{fmtRet(h.med)}</td>
                    {!consensusMode && <td className={`text-right py-0.5 px-2 ${retColor(h.mean)}`}>{fmtRet(h.mean)}</td>}
                    {!consensusMode && (selectedHorizon === "1M" || selectedHorizon === "3M") && <td className={`text-right py-0.5 px-2 ${retColor(h.p25)}`}>{fmtRet(h.p25)}</td>}
                    {!consensusMode && (selectedHorizon === "1M" || selectedHorizon === "3M") && <td className={`text-right py-0.5 px-2 ${retColor(h.p75)}`}>{fmtRet(h.p75)}</td>}
                    <td className="text-right py-0.5 px-2 text-green-400">{Number.isFinite(h.hL ?? NaN) ? `${h.hL!.toFixed(0)}%` : "—"}</td>
                    <td className={`text-right py-0.5 px-2 ${edgeColor(longEdge, true)}`}>{fmtEdge(longEdge)}</td>
                    <td className="text-right py-0.5 px-2 text-red-400">{Number.isFinite(h.hS ?? NaN) ? `${h.hS!.toFixed(0)}%` : "—"}</td>
                    <td className={`text-right py-0.5 px-2 ${edgeColor(shortEdge, false)}`}>{fmtEdge(shortEdge)}</td>
                    {consensusMode && (
                      <>
                        <td className="text-right py-0.5 px-2 text-muted-foreground">{Number.isFinite(row.consensus_agreement ?? NaN) ? `${Math.round(row.consensus_agreement! * 100)}%` : "—"}</td>
                        <td className="text-right py-0.5 px-2 text-muted-foreground">{Number.isFinite(sdCol ?? NaN) ? `±${sdCol!.toFixed(1)}pp` : "—"}</td>
                        <td className="text-right py-0.5 px-2 text-muted-foreground">{fmtNum(row.consensus_snr)}</td>
                        <td className="text-right py-0.5 px-2 text-muted-foreground">{row.consensus_validPresets ?? "—"}{row.consensus_totalPresets ? `/${row.consensus_totalPresets}` : ""}</td>
                      </>
                    )}
                    {!consensusMode && <td className="text-right py-0.5 px-2 text-muted-foreground">{row.matchN ?? "—"}</td>}
                    {consensusMode && (
                      <td className="py-0.5 px-2" title={row.consensus_verdict}>
                        {(() => {
                          const verdict = row.consensus_verdict ?? "";
                          const dir = row.consensus_direction;
                          if (!verdict) return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
                          const cls = verdict.startsWith("Strong") && dir === "long" ? "text-green-300 font-semibold"
                            : verdict.startsWith("Strong") && dir === "short" ? "text-red-300 font-semibold"
                            : verdict.startsWith("Moderate") && dir === "long" ? "text-green-400 dark:text-green-400/90"
                            : verdict.startsWith("Moderate") && dir === "short" ? "text-red-400 dark:text-red-400/90"
                            : verdict.startsWith("Weak") && dir === "long" ? "text-green-400 dark:text-green-400/70"
                            : verdict.startsWith("Weak") && dir === "short" ? "text-red-400 dark:text-red-400/85"
                            : "text-muted-foreground";
                          return <span className={cls}>{verdict}</span>;
                        })()}
                      </td>
                    )}
                    <td className="py-0.5 px-2 text-muted-foreground">
                      {row.status === "running" && <span className="text-amber-300">running…</span>}
                      {row.status === "pending" && <span className="text-muted-foreground dark:text-muted-foreground/85">queued</span>}
                      {row.status === "ok" && <span className="text-green-400 dark:text-green-400/80">ok</span>}
                      {row.metricNote && <span className="ml-1 text-amber-300 dark:text-amber-300/80" title={`Metric feature left out: ${row.metricNote}`} data-testid="setups-mfeat-note">· no metric</span>}
                      {row.status === "skipped" && <span className="text-muted-foreground" title={row.errorMsg}>skipped</span>}
                      {row.status === "error" && <span className="text-red-400" title={row.errorMsg}>error</span>}
                    </td>
                  </tr>
                );
              })}
              {win.padBottom > 0 && <tr data-spacer aria-hidden="true" style={{ height: win.padBottom }}><td colSpan={20} /></tr>}
            </tbody>
          </table>
          </>
        )}
      </div>
    </div>
  );
}
