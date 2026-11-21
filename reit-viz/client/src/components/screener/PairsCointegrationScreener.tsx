// "Cointegration" mode of the Stock Screener (docs/valuation-pairs-consolidation-plan.md §21): the
// former /pair-screener page body, verbatim — OLS-residual / log-ratio cointegration screen over
// every pair of the scope (ADF p-value, half-life, |z|, stability, walk-forward win rate, as-of),
// universe or pair-combo scope, workbook or global source, class / geo / basket filters, CSV,
// nightly alert `pair-screener`, templates, workspace key `pair-screener`, Open-in-Pairs. Hosted by
// pages/Screener.tsx; /pair-screener aliases there. (Body reconstructed from
// recovered-bundle/PairsScreener-BeEnKZ3a.js on 2026-06-11.)
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import * as React from "react";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { useLocation } from "wouter";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { filterTickersByClassification } from "@/lib/classificationFilters";
import { emptyClassFilters } from "@/lib/dataService";
import { getPairsData } from "@/lib/dataService";
import { universeSignature } from "@/lib/universeSignature";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ShieldAlert, ShieldCheck, Shield, Download, Play, Square, ExternalLink, ArrowUpDown, ChevronUp, ChevronDown, Loader2 } from "lucide-react";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { pairScreenerColumns, emptyClassFiltersLocal, MIN_HISTORY, MIN_WEEKLY, BATCH_SIZE, SPREAD_Z_WINDOW, KEEP_ALL_PAIRS, adfTest, computeOlsResiduals, computeRatioResiduals, computeOlsResidualsSingle, computeZScore, runBacktest, screenPair, pairPassesFilters, type PairResult, type ClassFilters } from "@/lib/pairsScreenerEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { runCointScreen } from "@/lib/pairsCointRun";
import { SAVE_ROWS } from "@/lib/pairsScreenerMath";
import { scopeLabel } from "@/lib/groupScope";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { SourceToggle } from "@/components/SourceToggle";
import { PagedRowsBar, usePagedRows } from "@/components/PagedRows";
import DateInput from "@/components/DateInput";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";


export function PairsCointegrationScreener() {
  const { filteredTickersList, isFiltered, totalCount, allTickers } = useUniverse();
  const [, navigateTo] = useLocation();
  const workspaceState = useWorkspaceTab as any;
  const { metas } = useGlobalUniverse();
  const universePin = useUniversePin();

  const [model, setModel] = useState<"ols" | "ratio">("ols");
  const [scope, setScope] = useState<"universe" | "pairCombo">("universe");
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFiltersLocal);
  const [classSearch, setClassSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [source, setSource] = useState<"workbook" | "global">("workbook");
  const { metas: globalMetas } = useGlobalUniverse();

  const [olsResidWindow, setOlsResidWindow] = useState(52);
  const [betaLookback, setBetaLookback] = useState(52);
  const [verifyDays, setVerifyDays] = useState(1500);
  const [pMax, setPMax] = useState(0.1);
  const [hlMin, setHlMin] = useState(5);
  const [hlMax, setHlMax] = useState(60);
  const [absZMin, setAbsZMin] = useState(1.5);
  const [stableOnly, setStableOnly] = useState(false);
  const [minWinRate, setMinWinRate] = useState(0.55);
  const [btResidMode, setBtResidMode] = useState<"rolling" | "insample">("rolling");
  const [btRollingWindow, setBtRollingWindow] = useState(252);
  // Daily or weekly bars (frequency plan F3 low): the day settings convert to weeks.
  const [bars, setBars] = useState<"daily" | "weekly">("daily");

  // "As of": screen on the bars up to this date (what the screen would have
  // shown that day); "View" then opens /pairs with the ratio chart's trendlines
  // anchored there. Empty = today. Nightly alerts can't take it.
  const [asOf, setAsOf] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; phase?: "load" | "score" }>({ current: 0, total: 0 });
  const [runNote, setRunNote] = useState<string | null>(null);
  const [allResults, setAllResults] = useState<PairResult[]>([]);
  const cancelRef = useRef(false);

  const [sortKey, setSortKey] = useState("pValue");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  // Header + hover per column (lib/columns/pairStats); filter labels match the headers.
  const zBasis = model === "ols" ? "olsResid" as const : "logRatio" as const;
  const zHeader = PS.z(zBasis, `${olsResidWindow}d`);
  const colHint = useMemo(() => ({
    ticker: { does: "Leg A / leg B. View opens the pair on the Pairs page." },
    pValue: PSH.cointP(model === "ols" ? "the full history (residual of ln A on ln B)" : "the full history (log ratio, 1:1 hedge)"),
    adfStat: PSH.adf(),
    halfLife: PSH.halfLife("days", "From the AR(1) fit on the full-history spread. ∞ = no reversion."),
    hedgeRatio: model === "ols" ? PSH.hedgeRatio() : { ...PSH.hedgeRatio(), note: "Fixed at 1 in Raw log-ratio mode." },
    absZ: { ...PSH.z(zBasis, `${olsResidWindow} days`), note: "Shown signed; the column sorts by |z|." },
    backtestWinRate: { does: "Backtest of past |z| entries on this spread with your entry threshold and exits (z back to 0, |z| ≥ 3 stop, or 4× half-life bars, max 60): trades · win % (avg bps per trade).", note: "Gross: no trading costs applied." },
    pValueRecent: { does: `Cointegration p on the last ${verifyDays} days only.`, read: "Green shield = both the full-history and the recent p are ≤ your p max; amber = only the full history passes." },
  }) as Record<string, Hint>, [model, zBasis, olsResidWindow, verifyDays]);
  const cointFilterCols = useMemo(() => pairScreenerColumns(zHeader), [zHeader]);
  const cf = useColumnFilters(cointFilterCols, { persistKey: "pairs-screener" });

  // Results the workspace snapshot carries: frozen while a run is in progress.
  // The live array changed every batch, and each change re-serialised (JSON)
  // every accumulated result — quadratic main-thread work over a scan.
  const savedResultsRef = useRef<PairResult[]>(allResults);
  if (!running) savedResultsRef.current = allResults.length > SAVE_ROWS ? [] : allResults;
  const resultsForSave = savedResultsRef.current;

  const getWorkspaceState = useCallback(() => ({
    model, scope, source,
    pcFiltersSer: {
      economy: Array.from(classFilters.economy),
      sector: Array.from(classFilters.sector),
      subsector: Array.from(classFilters.subsector),
      industryGroup: Array.from(classFilters.industryGroup),
      industry: Array.from(classFilters.industry),
      subindustry: Array.from(classFilters.subindustry),
    },
    pcClassSearch: classSearch,
    pcManualTickersSer: Array.from(manualTickers),
    olsResidWindow, betaLookback, verifyDays, pMax, hlMin, hlMax, absZMin,
    stableOnly, minWinRate, btResidMode, btRollingWindow, sortKey, sortDir, bars,
    colFilters: cf.filters,
    asOf,
    universePin: universePin.serialize(),
    allResults: resultsForSave,
  }), [universePin.serialize, model, scope, source, asOf, classFilters, classSearch, manualTickers, olsResidWindow, betaLookback, verifyDays, pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate, btResidMode, btRollingWindow, sortKey, sortDir, bars, cf.filters, resultsForSave]);

  const restoreWorkspaceState = useCallback((state: any) => {
    if (!state) return;
    if (state.model === "ols" || state.model === "ratio") setModel(state.model);
    if (state.source === "workbook" || state.source === "global") setSource(state.source);
    if (typeof state.asOf === "string") setAsOf(state.asOf);
    if (state.scope === "universe" || state.scope === "pairCombo") setScope(state.scope);
    if (state.pcFiltersSer && typeof state.pcFiltersSer === "object") {
      const s = state.pcFiltersSer;
      setClassFilters({
        economy: new Set(Array.isArray(s.economy) ? s.economy : []),
        sector: new Set(Array.isArray(s.sector) ? s.sector : []),
        subsector: new Set(Array.isArray(s.subsector) ? s.subsector : []),
        industryGroup: new Set(Array.isArray(s.industryGroup) ? s.industryGroup : []),
        industry: new Set(Array.isArray(s.industry) ? s.industry : []),
        subindustry: new Set(Array.isArray(s.subindustry) ? s.subindustry : []),
      });
    }
    if (typeof state.pcClassSearch === "string") setClassSearch(state.pcClassSearch);
    if (Array.isArray(state.pcManualTickersSer)) setManualTickers(new Set(state.pcManualTickersSer));
    if (typeof state.olsResidWindow === "number") setOlsResidWindow(state.olsResidWindow);
    if (typeof state.betaLookback === "number") setBetaLookback(state.betaLookback);
    if (typeof state.verifyDays === "number") setVerifyDays(state.verifyDays);
    if (typeof state.pMax === "number") setPMax(state.pMax);
    if (typeof state.hlMin === "number") setHlMin(state.hlMin);
    if (typeof state.hlMax === "number") setHlMax(state.hlMax);
    if (typeof state.absZMin === "number") setAbsZMin(state.absZMin);
    if (typeof state.stableOnly === "boolean") setStableOnly(state.stableOnly);
    if (typeof state.minWinRate === "number") setMinWinRate(state.minWinRate);
    if (state.btResidMode === "rolling" || state.btResidMode === "insample") setBtResidMode(state.btResidMode);
    if (typeof state.btRollingWindow === "number") setBtRollingWindow(state.btRollingWindow);
    setBars(state.bars === "weekly" ? "weekly" : "daily");
    if (state.sortKey) setSortKey(state.sortKey);
    if (state.sortDir) setSortDir(state.sortDir);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if (Array.isArray(state.allResults)) setAllResults(state.allResults);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [cf.setAll, universePin.hydrate]);

  const universeSignatureVal = universeSignature as any;
  (useWorkspaceTab as any)("pair-screener", getWorkspaceState, restoreWorkspaceState, { universeSig: universeSignatureVal, resultFields: ["allResults"] });

  useEffect(() => () => { cancelRef.current = true; }, []);

  const geo = useGeoFilter((source === "global" ? metas : filteredTickersList) as any[], "screener-paircombo-filter-geo");
  const pairComboTickers = useMemo(() => {
    const totalFilters = classFilters.economy.size + classFilters.sector.size + classFilters.subsector.size + classFilters.industryGroup.size + classFilters.industry.size + classFilters.subindustry.size + manualTickers.size + (classSearch.trim().length > 0 ? 1 : 0);
    if (totalFilters === 0 && !geo.hasActiveGeo) return [];
    const picked = (filterTickersByClassification as any)(source === "global" ? metas : filteredTickersList, classFilters, classSearch, manualTickers)
      .filter((t: any) => geo.matchesGeo(t.ticker.toUpperCase()));
    // Global rows go by their listing, never a row id.
    return [...new Set<string>(picked.map((t: any) => (source === "global" ? scopeLabel(t) : t.ticker).toUpperCase()))];
  }, [filteredTickersList, metas, source, classFilters, classSearch, manualTickers, geo.matchesGeo, geo.hasActiveGeo]);

  const basketScope = useBasketScope("reit-viz:basket-scope:pair-screener");
  // A selected basket's names outside the workbook run too, price-only.
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers as any[], (source === "global" ? metas : filteredTickersList) as any[]);
  // Leg set under the live definition (universe / pair-combo filters, basket, outsiders).
  const liveTickerList = useMemo(() => {
    const base: string[] = scope === "pairCombo" || source === "global" ? pairComboTickers : filteredTickersList.map((t: any) => t.ticker);
    const kept = base.filter((t) => basketScope.inScope(t));
    return [...new Set([...kept, ...basketOutside.map((m) => scopeLabel(m).toUpperCase())])];
  }, [scope, source, pairComboTickers, filteredTickersList, basketOutside, basketScope.members, basketScope.inScope]);
  // Broadest leg pool (workbook names, the global listings on Global, basket outsiders):
  // a template's exact saved list picks its legs from these (lib/universePin).
  const legPool = useMemo(() => [...new Set<string>([
    ...(allTickers as any[]).map((t: any) => String(t.ticker).toUpperCase()),
    ...(source === "global" ? (metas as any[]).map((m: any) => scopeLabel(m).toUpperCase()) : []),
    ...basketOutside.map((m) => scopeLabel(m).toUpperCase()),
  ])], [allTickers, source, metas, basketOutside]);
  const tickerList = useMemo(
    () => (universePin.exact ? universePin.pick(legPool, (t) => t) : liveTickerList),
    [universePin.exact, universePin.pick, legPool, liveTickerList],
  );

  const totalPairs = useMemo(() => {
    const n = tickerList.length;
    return n * (n - 1) / 2;
  }, [tickerList]);

  const handleRun = useCallback(async () => {
    if (tickerList.length < 2) return;
    setRunning(true);
    setAllResults([]);
    cancelRef.current = false;

    let lastPaint = 0;
    const total = totalPairs;
    const st = { betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, asOf: /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : undefined, ...(bars === "weekly" ? { bars } : {}) };
    const filters = total > KEEP_ALL_PAIRS ? { pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate } : null;
    setProgress({ current: 0, total, phase: "load" });
    try {
      const { rows } = await runCointScreen({
        legs: tickerList, st, filters, global: source === "global",
        isCancelled: () => cancelRef.current,
        onLoad: (done, n) => setProgress({ current: done, total: n, phase: "load" }),
        onPairs: (done, rowsSoFar) => {
          setProgress({ current: done, total, phase: "score" });
          // Repaint at most ~4×/s, and rarely once the list is large.
          const every = rowsSoFar.length > 20_000 ? 5_000 : 250;
          if (performance.now() - lastPaint > every) { lastPaint = performance.now(); setAllResults(rowsSoFar.slice()); }
        },
      });
      setAllResults(rows);
      setRunNote(null);
    } catch (e: any) {
      setRunNote(e?.message ?? String(e));
    }
    setRunning(false);
  }, [tickerList, totalPairs, betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, scope, asOf, pMax, hlMin, hlMax, stableOnly, minWinRate, source, bars]);

  const handleCancel = useCallback(() => { cancelRef.current = true; }, []);

  // Page-level composite filters → baseRows (column filters apply on top, before sort).
  const baseResults = useMemo(() => {
    return allResults.filter(t => pairPassesFilters(t, { pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate }));
  }, [allResults, pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate]);

  const filteredResults = useMemo(() => {
    const filtered = cf.apply(baseResults);
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "pValue": return (a.pValue - b.pValue) * dir;
        case "adfStat": {
          const fa = Number.isFinite(a.adfStat) ? a.adfStat : Infinity;
          const fb = Number.isFinite(b.adfStat) ? b.adfStat : Infinity;
          return (fa - fb) * dir;
        }
        case "pValueRecent": return (a.pValueRecent - b.pValueRecent) * dir;
        case "halfLife": return (a.halfLife - b.halfLife) * dir;
        case "absZ": return (Math.abs(a.currentZ) - Math.abs(b.currentZ)) * dir;
        case "hedgeRatio": return (a.hedgeRatio - b.hedgeRatio) * dir;
        case "backtestWinRate": {
          const fa = Number.isFinite(a.backtestWinRate) ? a.backtestWinRate : -Infinity;
          const fb = Number.isFinite(b.backtestWinRate) ? b.backtestWinRate : -Infinity;
          return (fa - fb) * dir;
        }
        case "ticker": return (a.tickerA + "/" + a.tickerB).localeCompare(b.tickerA + "/" + b.tickerB) * dir;
        default: return 0;
      }
    });
  }, [baseResults, cf.apply, sortKey, sortDir]);
  const resultsPager = usePagedRows(filteredResults);

  const handleSort = useCallback((key: string) => {
    if (key === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir(key === "absZ" || key === "hedgeRatio" || key === "backtestWinRate" ? "desc" : "asc"); }
  }, [sortKey]);

  const SortIcon = ({ col }: { col: string }) => {
    if (col !== sortKey) return <ArrowUpDown className="w-3 h-3 opacity-40" />;
    return sortDir === "asc" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />;
  };

  const handleViewPair = useCallback((tickerA: string, tickerB: string) => {
    // `useWorkspaceTab` is a hook, not a store — the old `(useWorkspaceTab as any)
    // .getCachedState?.()/pushState?.()` calls were undefined no-ops, so "View"
    // landed on /pairs showing the previous pair. Use the shared hand-off.
    navigateToPairs(tickerA, tickerB, "close", /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? { anchorDate: asOf } : undefined);
  }, [asOf]);

  const handleExportCsv = useCallback(() => {
    const header = `Ticker A,Ticker B,Model,Coint p (full),ADF (full),Coint p (recent),ADF (recent),Half-Life (d),Half-Life Recent (d),Hedge Ratio,${model === "ols" ? "Current OLS Z" : "Current Ratio Z"},Stable,BT Trades,BT Win%,BT Avg P&L (bps)`;
    const rows = filteredResults.map(r => {
      const stable = r.pValue <= pMax && r.pValueRecent <= pMax ? "YES" : "NO";
      return [r.tickerA, r.tickerB, model === "ols" ? "OLS" : "Ratio", r.pValue, r.adfStat,
        r.pValueRecent, Number.isFinite(r.adfStatRecent) ? r.adfStatRecent : "",
        r.halfLife, Number.isFinite(r.halfLifeRecent) ? r.halfLifeRecent : "Inf",
        r.hedgeRatio, Number.isFinite(r.currentZ) ? r.currentZ.toFixed(2) : "", stable,
        r.backtestN, Number.isFinite(r.backtestWinRate) ? (r.backtestWinRate * 100).toFixed(1) : "",
        Number.isFinite(r.backtestAvgPnL) ? (r.backtestAvgPnL * 1e4).toFixed(1) : ""
      ].join(",");
    });
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `pair_screener_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }, [filteredResults, pMax, model]);

  const pValueColor = (p: number) => p <= 0.01 ? "text-emerald-400" : p <= 0.05 ? "text-green-400" : p <= 0.1 ? "text-yellow-400" : "text-muted-foreground";
  const zColor = (z: number) => { const u = Math.abs(z); return Number.isFinite(z) ? u >= 2.5 ? "text-red-400" : u >= 2 ? "text-orange-400" : u >= 1.5 ? "text-yellow-400" : "text-muted-foreground" : "text-muted-foreground"; };
  const winRateColor = (wr: number, n: number) => !Number.isFinite(wr) || n < 5 ? "text-muted-foreground" : wr >= 0.65 ? "text-emerald-400" : wr >= 0.55 ? "text-green-400" : wr >= 0.45 ? "text-yellow-400" : "text-red-400";

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b border-border bg-card/50 flex-shrink-0">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Shield className="w-4 h-4 text-primary" />
          Pairs Cointegration Screener
        </div>
        <PagePresets
          storageKey="reit-viz:pair-screener:presets"
          label="Templates"
          testIdPrefix="pairscreener-presets"
          capture={() => { const { allResults: _r, ...cfg } = getWorkspaceState() as any; return cfg; }}
          apply={restoreWorkspaceState}
          universe={() => tickerList}
          pin={universePin}
        />

        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div>
                <ToggleGroup type="single" value={model} onValueChange={v => { if (v === "ols" || v === "ratio") { setModel(v); setAllResults([]); } }} className="h-7" data-testid="screener-model">
                  <ToggleGroupItem value="ols" aria-label="OLS Residual Z" className="h-7 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground" data-testid="screener-model-ols">OLS Z</ToggleGroupItem>
                  <ToggleGroupItem value="ratio" aria-label="Raw Log-Ratio" className="h-7 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground" data-testid="screener-model-ratio">Raw Ratio</ToggleGroupItem>
                </ToggleGroup>
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">
              <div className="font-semibold mb-1">Cointegration model</div>
              <div className="mb-1"><span className="font-mono">OLS Z</span>: log(A) = α + β·log(B) + ε; tests ε stationarity. β estimated. β-weighted hedge.</div>
              <div><span className="font-mono">Raw Ratio</span>: tests stationarity of log(A) − log(B) directly. β = 1 (equal-dollar long/short). Stricter test — only finds 1:1 cointegration.</div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <div className="flex items-center gap-1" data-testid="screener-scope-toggle">
          <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Scope</span>
          <button data-testid="screener-scope-universe" onClick={() => setScope("universe")} disabled={running}
            className={`text-[10px] font-mono font-bold px-2 py-1 rounded ${scope === "universe" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            title="Use the global Universe filter">Universe</button>
          <button data-testid="screener-scope-paircombo" onClick={() => setScope("pairCombo")} disabled={running}
            className={`text-[10px] font-mono font-bold px-2 py-1 rounded ${scope === "pairCombo" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground border border-border"}`}
            title="Build a custom leg-set without changing the global Universe">Pair combo</button>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {scope === "universe"
            ? <Badge variant={isFiltered ? "default" : "secondary"} className="font-mono">{isFiltered ? "Universe filter ON" : "All tickers"}</Badge>
            : <Badge variant="default" className="font-mono" data-testid="screener-paircombo-badge">Pair combo</Badge>
          }
          <span className="text-muted-foreground font-mono">
            {tickerList.length} tickers · {totalPairs.toLocaleString()} pairs
            {runNote && <span className="text-rose-400 ml-1" data-testid="screener-run-note">{runNote}</span>}
            {totalPairs > KEEP_ALL_PAIRS && <span className="text-amber-400 ml-1" data-testid="screener-keep-note">(keeps only pairs passing the screen, so changing a filter needs a new run)</span>}
          </span>
          {scope === "universe" && !isFiltered && totalCount > 50 && <span className="text-amber-400 text-[11px]">(tip: filter the Universe to keep this fast)</span>}
          {scope === "pairCombo" && totalPairs >= 50 && <span className="text-amber-400 text-[11px]" title="Each pair is a full cointegration + ADF test. Large scans take a while.">⚠ large scan</span>}
        </div>

        <div className="flex-1" />

        <label className="flex items-center gap-1 text-[10px] text-muted-foreground uppercase tracking-wider" title="As of: screen on the bars up to this date (cointegration, z-scores and the backtest as they stood that day); 'View' then opens the pair with its Fractal Trendlines / Trendlines v2 anchored there. Empty = today.">
          As of
          <DateInput className="h-7 w-36 text-xs" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="screener-asof" />
          {asOf && (<button type="button" className="normal-case text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setAsOf("")} title="Back to today" data-testid="screener-asof-clear">Latest</button>)}
        </label>
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground uppercase tracking-wider">
          Basket
          <BasketScopeSelect scope={basketScope} className="h-7 w-[150px] text-xs" />
        </label>
        {running
          ? <Button size="sm" variant="destructive" onClick={handleCancel} data-testid="screener-cancel"><Square className="w-3 h-3 mr-1" /> Cancel ({progress.current}/{progress.total})</Button>
          : <Button size="sm" onClick={handleRun} disabled={tickerList.length < 2} data-testid="screener-run"><Play className="w-3 h-3 mr-1" /> Run Screen</Button>
        }
        {!running && (
          <AlertMeButton
            screenId="pair-screener"
            route="/pair-screener"
            presetKey="reit-viz:pair-screener:presets"
            defaultName={`Pair Screener · ${model.toUpperCase()} · ${tickerList.length} names`}
            getSpec={() => {
              if (tickerList.length < 2) return { error: "Need at least 2 names in scope." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                spec: {
                  tickers: tickerList,
                  settings: { betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, ...(bars === "weekly" ? { bars } : {}) },
                  filters: { pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate },
                },
                summary: `Every night: test the ${(tickerList.length * (tickerList.length - 1)) / 2} pairs and report pairs that newly pass the screen (p ≤ ${pMax}, half-life ${hlMin}–${hlMax}, |z| ≥ ${absZMin}). A large group stops on its time budget, says how far it got, and carries on the next night.`,
              };
            }}
            getConfig={() => { const { allResults: _r, ...cfg } = getWorkspaceState() as any; return cfg; }}
            testIdPrefix="pairscreener-alert"
          />
        )}
        <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={filteredResults.length === 0} data-testid="screener-csv"><Download className="w-3 h-3 mr-1" /> CSV</Button>
      </div>

      {/* Pair combo filter */}
      {scope === "universe" && source === "workbook" && (
        <div className="px-3 py-1 border-b border-border bg-card/10 flex-shrink-0">
          <SourceToggle scope={{ source, setSource, testIdPrefix: "screener-universe" }} />
        </div>
      )}
      {(scope === "pairCombo" || source === "global") && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border bg-card/10 flex-shrink-0">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mr-1">Pair legs</label>
          <ClassificationFiltersWithSource
            workbookTickers={allTickers as any}
            filters={classFilters as any}
            onFiltersChange={setClassFilters as any}
            search={classSearch}
            onSearchChange={setClassSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={pairComboTickers.length}
            totalCount={(allTickers as any).length}
            testIdPrefix="screener-paircombo-filter"
            source={source}
            onSourceChange={(s) => setSource(s as "workbook" | "global")}
            extraFilters={geo.geoFilterUI}
          />
          <span className="text-[10px] font-mono text-muted-foreground ml-auto">
            {pairComboTickers.length < 2
              ? "Pick at least two legs to generate pairs."
              : <>{pairComboTickers.length} legs → <span className="text-cyan-400 font-bold">{totalPairs.toLocaleString()}</span> unordered pairs (A/B == B/A)</>
            }
          </span>
        </div>
      )}

      {universePin.state && (
        <div className="px-3 pt-1.5 flex-shrink-0">
          <UniversePinBanner pin={universePin} liveTickers={liveTickerList} available={legPool} testIdPrefix="pairscreener-pin" />
        </div>
      )}

      {/* Settings bar */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-3 py-2 border-b border-border bg-card/30 flex-shrink-0 text-xs">
        <div className="flex flex-col gap-0.5" title="Bar size: daily closes, or each pair's last joint close of every COMPLETED week. The day settings convert to weeks (÷5) and half-lives come back in trading days, so the filters keep their meaning. Weekly smooths day-to-day noise and lines up cross-calendar pairs.">
          <span className="text-[10px] text-muted-foreground">Bars</span>
          <div className="flex rounded border border-border overflow-hidden h-7">
            {(["daily", "weekly"] as const).map((b) => (
              <button key={b} type="button" onClick={() => setBars(b)} data-testid={`screener-bars-${b}`}
                className={`px-2 text-[11px] ${bars === b ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>{b === "daily" ? "D" : "W"}</button>
            ))}
          </div>
        </div>
        <NumericField label="OLS Resid Window" value={olsResidWindow} onChange={setOlsResidWindow} min={20} max={520} testId="screener-ols-window" />
        <NumericField label="Beta Lookback" value={betaLookback} onChange={setBetaLookback} min={20} max={520} testId="screener-beta-lookback" />
        <NumericField label="Verify Window (d)" value={verifyDays} onChange={setVerifyDays} min={252} max={4000} testId="screener-verifydays" />

        <div className="h-7 w-px bg-border mx-1" />
        <div className="flex items-center gap-1 text-muted-foreground"><ChevronDown className="w-3 h-3" />Tradeable composite filters:</div>

        <NumericField label="Coint p ≤" value={pMax} onChange={setPMax} step={0.01} min={0.01} max={0.5} testId="screener-pmax" />
        <NumericField label="Half-Life min (d)" value={hlMin} onChange={setHlMin} min={1} max={500} testId="screener-hlmin" />
        <NumericField label="Half-Life max (d)" value={hlMax} onChange={setHlMax} min={1} max={500} testId="screener-hlmax" />
        <NumericField label="|Z| ≥" value={absZMin} onChange={setAbsZMin} step={0.1} min={0} max={5} testId="screener-absz" />

        <div className="h-7 w-px bg-border mx-1" />

        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div>
                <NumericField label="Min Win %" value={Math.round(minWinRate * 100)} onChange={v => setMinWinRate(Math.max(0, Math.min(100, v)) / 100)} step={1} min={0} max={100} testId="screener-min-winrate" />
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">
              <div className="font-semibold mb-1">Real-P&L backtest filter</div>
              <div>Simulates entries on every historical |Z| crossing of the threshold above, exits at Z=0 (TP), |Z|≥3 (stop), or 4×half-life bars (max 60). Only pairs whose historical trades produced a (gross) win rate ≥ this threshold will pass. Set to 0 to disable (stats still computed for display). Requires ≥5 completed trades. No transaction costs applied.</div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <div className="h-7 w-px bg-border mx-1" />

        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-2">
                <Switch checked={stableOnly} onCheckedChange={setStableOnly} data-testid="screener-stable-only" />
                <span className="text-muted-foreground select-none">Stable only</span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">
              Show only pairs cointegrated at p ≤ pMax on BOTH the full sample AND the recent {verifyDays}-day window. Filters out pairs whose long-run cointegration is dragged down by stale historical regimes.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <div className="h-7 w-px bg-border mx-1" />

        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground select-none">BT β:</span>
                <select value={btResidMode} onChange={e => setBtResidMode(e.target.value as any)}
                  className="h-7 px-2 text-xs bg-background border border-border rounded" data-testid="screener-bt-resid-mode">
                  <option value="rolling">Rolling (OOS)</option>
                  <option value="insample">Full-sample (in-sample)</option>
                </select>
                {btResidMode === "rolling" && (
                  <input type="number" min={60} max={1500} step={20} value={btRollingWindow}
                    onChange={e => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 60 && v <= 1500) setBtRollingWindow(v); }}
                    className="h-7 w-16 px-2 text-xs bg-background border border-border rounded"
                    data-testid="screener-bt-rolling-window" title="Rolling β window (bars)" />
                )}
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-sm text-xs leading-relaxed">
              <strong>Backtest hedge ratio (β) estimation:</strong><br />
              <strong>Rolling (default)</strong>: β estimated at each bar using only the prior {btRollingWindow}-bar window — strict backward-looking, no look-ahead bias. Win rates and avg P&L are out-of-sample-honest.<br />
              <strong>Full-sample</strong>: β estimated once on the entire price history. Matches the ADF cointegration test exactly, but the backtest "knows" the optimal hedge ratio at each historical entry. Useful for comparison against the legacy behavior.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      {/* Progress */}
      {running && (
        <div className="px-3 py-1.5 border-b border-border bg-card/40 flex-shrink-0">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span className="font-mono">{progress.phase === "load" ? "Loading" : "Scanning"} {progress.current.toLocaleString()} / {progress.total.toLocaleString()} {progress.phase === "load" ? "names" : "pairs"}</span>
            <span className="font-mono text-foreground">{progress.total > 0 ? (progress.current / progress.total * 100).toFixed(1) : "0.0"}%</span>
          </div>
          <div className="h-1 bg-muted rounded mt-1 overflow-hidden">
            <div className="h-full bg-primary transition-all duration-200" style={{ width: `${progress.total > 0 ? progress.current / progress.total * 100 : 0}%` }} />
          </div>
        </div>
      )}

      {/* Results */}
      <div className="flex-1 overflow-auto">
        {allResults.length === 0 && !running ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            <div className="text-center max-w-md p-6">
              <Shield className="w-8 h-8 mx-auto mb-3 opacity-50" />
              <div className="font-semibold text-foreground mb-1">No screen run yet</div>
              <div className="text-xs leading-relaxed">
                The screener iterates every unordered pair from the active Universe (currently <span className="font-mono text-foreground">{tickerList.length}</span> tickers · <span className="font-mono text-foreground">{totalPairs.toLocaleString()}</span> pairs), runs an Engle-Granger ADF test on the{model === "ols" ? " OLS residuals (log A vs log B), with an estimated hedge ratio," : " raw log-ratio (log A − log B), forcing a 1:1 hedge,"} and ranks pairs that are cointegrated, mean-revert quickly, and are currently dislocated.<br /><br />
                Tip: shape the universe on the Universe tab first.
              </div>
            </div>
          </div>
        ) : (
          <>
          <ColumnFilterBar cf={cf} shown={filteredResults.length} total={baseResults.length} className="px-3 py-1 border-b border-border bg-card/30" />
          <table className="w-full text-xs font-mono">
            <thead className="sticky top-0 bg-card border-b border-border z-20 [&_th]:bg-card">
              <tr className="text-left text-muted-foreground">
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("ticker")}><div className="flex items-center gap-1"><ColHead col="ticker" label="Pair" hint={colHint.ticker} /> <SortIcon col="ticker" /><ColumnFilterButton cf={cf} columnKey="ticker" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("pValue")}><div className="flex items-center gap-1"><ColHead col="pValue" label={PS.cointP} hint={colHint.pValue} /> <SortIcon col="pValue" /><ColumnFilterButton cf={cf} columnKey="pValue" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("adfStat")}><div className="flex items-center gap-1"><ColHead col="adfStat" label={PS.adf} hint={colHint.adfStat} /> <SortIcon col="adfStat" /><ColumnFilterButton cf={cf} columnKey="adfStat" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("halfLife")}><div className="flex items-center gap-1"><ColHead col="halfLife" label={PS.halfLife("days")} hint={colHint.halfLife} /> <SortIcon col="halfLife" /><ColumnFilterButton cf={cf} columnKey="halfLife" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("hedgeRatio")}><div className="flex items-center gap-1"><ColHead col="hedgeRatio" label={PS.hedgeRatio} hint={colHint.hedgeRatio} />{model === "ratio" && <span className="text-muted-foreground dark:text-muted-foreground/60">(=1)</span>} <SortIcon col="hedgeRatio" /><ColumnFilterButton cf={cf} columnKey="hedgeRatio" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("absZ")}><div className="flex items-center gap-1"><ColHead col="absZ" label={zHeader} hint={colHint.absZ} /> <SortIcon col="absZ" /><ColumnFilterButton cf={cf} columnKey="absZ" rows={baseResults} /></div></th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("backtestWinRate")}>
                  <div className="flex items-center gap-1"><ColHead col="backtestWinRate" label="Backtest: trades · win %" hint={colHint.backtestWinRate} /> <SortIcon col="backtestWinRate" /><ColumnFilterButton cf={cf} columnKey="backtestWinRate" rows={baseResults} /></div>
                </th>
                <th className="px-3 py-2 cursor-pointer hover:text-foreground" onClick={() => handleSort("pValueRecent")}><div className="flex items-center gap-1"><ColHead col="pValueRecent" label={PS.recentCointP} hint={colHint.pValueRecent} /> <SortIcon col="pValueRecent" /><ColumnFilterButton cf={cf} columnKey="pValueRecent" rows={baseResults} /></div></th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {filteredResults.length === 0 ? (
                <tr><td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">
                  {running ? <span>Scanning… filters will populate once results arrive.</span> : baseResults.length > 0 ? <span>No pairs match the column filters.</span> : <span>No pairs pass the current composite filters. Try loosening p, half-life, or |Z| thresholds.</span>}
                </td></tr>
              ) : resultsPager.shown.map(row => {
                const key = `${row.tickerA}-${row.tickerB}`;
                const stableFullOk = row.pValue <= pMax;
                const stableRecentOk = Number.isFinite(row.pValueRecent) && row.pValueRecent <= pMax;
                const recentP = Number.isFinite(row.pValueRecent) ? row.pValueRecent.toFixed(2) : "—";
                return (
                  <tr key={key} className="border-b border-border/40 hover:bg-accent/40" data-testid={`screener-row-${key}`}>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <span className="text-foreground font-semibold">{row.tickerA}</span>
                      <span className="text-muted-foreground mx-1">/</span>
                      <span className="text-foreground font-semibold">{row.tickerB}</span>
                      <OpenInChartsButton ticker={`${String(row.tickerA).toUpperCase()}/${String(row.tickerB).toUpperCase()}`} source="Pair Screener · Cointegration" className="ml-1.5"
                        testId={`coint-open-charts-${key}`} />
                    </td>
                    <td className={`px-3 py-1.5 ${pValueColor(row.pValue)}`}>{row.pValue.toFixed(2)}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{row.adfStat.toFixed(2)}</td>
                    <td className="px-3 py-1.5 text-foreground">{Number.isFinite(row.halfLife) ? row.halfLife.toFixed(1) : "∞"}</td>
                    <td className={`px-3 py-1.5 ${model === "ratio" ? "text-muted-foreground dark:text-muted-foreground/50" : "text-muted-foreground"}`}>{row.hedgeRatio.toFixed(3)}</td>
                    <td className={`px-3 py-1.5 font-semibold ${zColor(row.currentZ)}`}>{Number.isFinite(row.currentZ) ? row.currentZ.toFixed(2) : "—"}</td>
                    <td className="px-3 py-1.5">
                      {row.backtestN > 0 && Number.isFinite(row.backtestWinRate)
                        ? <div className="flex items-center gap-1.5">
                            <span className="text-muted-foreground dark:text-muted-foreground/80">{row.backtestN}</span>
                            <span className="text-muted-foreground dark:text-muted-foreground/60">·</span>
                            <span className={`font-semibold ${winRateColor(row.backtestWinRate, row.backtestN)}`}>{(row.backtestWinRate * 100).toFixed(0)}%</span>
                            {Number.isFinite(row.backtestAvgPnL) && <span className="text-muted-foreground dark:text-muted-foreground/60 text-[10px]">({(row.backtestAvgPnL * 1e4).toFixed(0)}bps)</span>}
                          </div>
                        : <span className="text-muted-foreground">—</span>
                      }
                    </td>
                    <td className="px-3 py-1.5">
                      {stableFullOk && stableRecentOk
                        ? <div className="flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-500" /><span className="text-emerald-700 dark:text-emerald-500">{recentP}</span></div>
                        : stableFullOk && !stableRecentOk
                          ? <div className="flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5 text-amber-700 dark:text-amber-500" /><span className="text-amber-700 dark:text-amber-500">{recentP}</span></div>
                          : <div className="flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-muted-foreground" /><span className="text-muted-foreground">{recentP}</span></div>
                      }
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => handleViewPair(row.tickerA, row.tickerB)} data-testid={`screener-view-${key}`}>
                        View <ExternalLink className="w-3 h-3 ml-1" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <PagedRowsBar pager={resultsPager} testId="pairs-screener-pager" />
          </>
        )}
      </div>

      {/* Footer */}
      <div className="border-t border-border px-3 py-1.5 text-[11px] font-mono text-muted-foreground bg-card/40 flex items-center gap-4 flex-shrink-0">
        <span>Total scanned: <span className="text-foreground">{allResults.length.toLocaleString()}</span></span>
        <span>Passing filters: <span className="text-foreground">{filteredResults.length.toLocaleString()}</span></span>
        <span className="text-muted-foreground dark:text-muted-foreground/60">Model: {model === "ols" ? "OLS Residual Z" : "Raw Log-Ratio (β=1)"} · OLS resid {olsResidWindow}d · β-lookback {betaLookback}d · MacKinnon CV (1%/5%/10% = -3.96/-3.37/-3.07)</span>
      </div>
    </div>
  );
}

// ── Numeric field helper ───────────────────────────────────────────────────────

function NumericField({ label, value, onChange, min, max, step = 1, testId }: {
  label: string; value: number; onChange: (v: number) => void;
  min?: number; max?: number; step?: number; testId?: string;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <Input type="number" value={value} min={min} max={max} step={step}
        onChange={e => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) onChange(v); }}
        className="h-7 w-24 text-xs font-mono" data-testid={testId} />
    </label>
  );
}
export default PairsCointegrationScreener;
