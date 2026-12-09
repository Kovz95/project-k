// Premium ÷ Discount tab of the Valuation Screener (docs/valuation-pairs-consolidation-plan.md X4):
// the former pages/PremiumDiscountScreener.tsx body. Its own Universe picker and
// classification row are replaced by the shell's shared scope; alert screen id,
// templates store, workspace keys, result persistence and testids unchanged.
// Reconstructed from recovered-bundle/PremiumDiscountScreener-D60ZbT1-.js on 2026-06-11
import { getClassTaxonomy } from "@/lib/classTaxonomy";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";

import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { availableDefaultPseudoMetrics } from "@/lib/defaultEarningsMetric";
import { useUniverseDefaults } from "@/lib/universeDefaults";
import type { ScreenerScope } from "@/components/valuation/screenerScope";

import { metricDecimals, fixedNoNegZero } from "@/lib/dataService";
/** Growth differential Δg / growth gap (percentage points after the ×gMult
 *  scaling below): signed, the growth metric's decimals, "pp". */
function fmtDeltaG(v: number, growthMetric: string): string {
  if (!Number.isFinite(v)) return "—";
  const s = fixedNoNegZero(v, metricDecimals(growthMetric));
  return `${parseFloat(s) > 0 ? "+" : ""}${s}pp`;
}
import { CLASSIFICATION_KEYS } from "@/lib/classificationKeys";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { Filter, ChevronUp, ChevronDown, X, Loader2, Search, ExternalLink } from "lucide-react";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { P as PlayIcon } from "@/lib/play";
import { PagePresets } from "@/components/PagePresets";
import { useColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";

import { VALUATION_METRICS, GROWTH_METRICS, CLASSIFICATION_LABELS, revivePdRow, PD_COLUMNS, PD_COLUMN_HELP, pdScreenRow } from "@/lib/pdScreenEngine";
import { Hinted } from "@/components/Hinted";
import MetricPicker, { inCategories, VALUATION_CATEGORIES } from "@/components/MetricPicker";

const PDS_LABELS: Record<string, string> = Object.fromEntries([...VALUATION_METRICS, ...GROWTH_METRICS].map((m) => [m.id, m.label]));
const pdsMetricLabel = (m: string) => PDS_LABELS[m] ?? m;
const PDS_VAL_COMMON = [{ category: "Common", metrics: VALUATION_METRICS.map((m) => m.id) }];
const PDS_GROWTH_COMMON = [{ category: "Common", metrics: GROWTH_METRICS.map((m) => m.id) }];
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";

function verdictScore(verdict: string): number {
  if (verdict === "Attractive") return 2;
  if (verdict === "Neutral") return 1;
  if (verdict === "Expensive") return 0;
  return -1;
}

function VerdictBadge({ verdict }: { verdict: string }) {
  const cls = verdict === "Attractive"
    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
    : verdict === "Expensive"
    ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
    : verdict === "Neutral"
    ? "bg-amber-500/10 text-amber-300 dark:text-amber-300/90 border-amber-500/30"
    : "bg-ink/5 text-muted-foreground border-ink/10";
  return (
    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cls}`}>
      {verdict}
    </span>
  );
}

/** Premium ÷ Discount tab of the Valuation Screener — the former P/D Screener page
 *  body. Its Universe picker (workbook / basket / classification) is the shell's
 *  shared scope now (classification cascade + search + manual + geo + basket). */
export function PremiumDiscountScreenerTab({ scope }: { scope: ScreenerScope }) {
  const { available, valuationMetric, growthMetric } = useUniverseDefaults();
  // ── Scope (shared; owned by pages/ValuationScreener)
  const { allTickers, filteredPool, classFilters, setClassFilters, search: classSearch, setSearch: setClassSearch, manualTickers, setManualTickers, geo } = scope;
  const loading = !scope.loaded;
  const universePin = useUniversePin();
  const [peerDimension, setPeerDimension] = useState("subindustry");
  const [valuationMetricSel, setValuationMetricSel] = useState(valuationMetric);
  const [growthMetricSel, setGrowthMetricSel] = useState(growthMetric);
  const valLockedRef = useRef(false);
  const growthLockedRef = useRef(false);
  const [sigmaFactor, setSigmaFactor] = useState(0.2);
  const [verdictFilter, setVerdictFilter] = useState("all");
  const [searchText, setSearchText] = useState("");
  const [sortState, setSortState] = useState({ key: "score", dir: -1 });
  const cf = useColumnFilters(PD_COLUMNS, { persistKey: "pd-screener" });
  const [results, setResults] = useState<any[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, currentTask: "" });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelRef = useRef(false);

  // ── Persistence: screen results survive unmount / refresh / navigation.
  // A screen still running at save time is not persisted (its remaining rows
  // land on the unmounted component), so the restore reads as "not run yet".
  const serializeState = useCallback(
    () => ({ results: running ? [] : results }),
    [results, running],
  );
  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (Array.isArray(state.results)) {
      setResults(state.results.filter((r: any) => r && typeof r.ticker === "string").map(revivePdRow));
    }
  }, []);
  useWorkspaceState("pd-screener", serializeState, hydrateState, { resultFields: ["results"] });


  // ── Saved workspace: settings only (screen results stay in useWorkspaceState).
  const serializeWorkspace = useCallback(() => ({
    peerDimension,
    valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter, searchText, sortState,
    classFilters: serializeClassFilters(classFilters),
    classSearch,
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    colFilters: cf.filters,
    universePin: universePin.serialize(),
  }), [peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter, searchText, sortState, classFilters, classSearch, manualTickers, geo.state.nations, geo.state.exchanges, cf.filters, universePin.serialize]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (typeof s.peerDimension === "string") setPeerDimension(s.peerDimension);
    if (typeof s.valuationMetricSel === "string") { valLockedRef.current = true; setValuationMetricSel(s.valuationMetricSel); }
    if (typeof s.growthMetricSel === "string") { growthLockedRef.current = true; setGrowthMetricSel(s.growthMetricSel); }
    if (typeof s.sigmaFactor === "number" && Number.isFinite(s.sigmaFactor)) setSigmaFactor(s.sigmaFactor);
    if (typeof s.verdictFilter === "string") setVerdictFilter(s.verdictFilter);
    if (typeof s.searchText === "string") setSearchText(s.searchText);
    if (s.sortState && typeof s.sortState.key === "string" && (s.sortState.dir === 1 || s.sortState.dir === -1)) setSortState({ key: s.sortState.key, dir: s.sortState.dir });
    if (s.classFilters !== undefined) setClassFilters(deserializeClassFilters(s.classFilters));
    if (typeof s.classSearch === "string") setClassSearch(s.classSearch);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers));
    if (Array.isArray(s.geoNations)) geo.setNations(new Set(s.geoNations));
    if (Array.isArray(s.geoExchanges)) geo.setExchanges(new Set(s.geoExchanges));
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [geo.setNations, geo.setExchanges, cf.setAll, universePin.hydrate]);
  useWorkspaceTab("pd-screener", serializeWorkspace, restoreWorkspace);

  useEffect(() => {
    if (available.size !== 0) {
      if (!valLockedRef.current && !available.has(valuationMetricSel)) setValuationMetricSel(valuationMetric);
      if (!growthLockedRef.current && !available.has(growthMetricSel)) setGrowthMetricSel(growthMetric);
    }
  }, [available, valuationMetric, growthMetric, valuationMetricSel, growthMetricSel]);

  // Growth-slot default pseudo-metrics — fetchPeerRelative resolves them per
  // target ticker before hitting the server; availability-probed so a
  // data-less default isn't offered.
  const defaultGrowthOptions = useMemo(
    () => availableDefaultPseudoMetrics(allTickers as any[], ["growth", "growthFy1"]),
    [allTickers],
  );


  // The screen runs on the shared scope (basket scope included), or on a template's
  // exact saved list taken from the whole workbook (lib/universePin).
  const liveTickers = useMemo(() => filteredPool.map((t: any) => t.ticker as string), [filteredPool]);
  const poolTickers = useMemo(() => allTickers.map((t: any) => t.ticker as string), [allTickers]);
  const universeTickers = useMemo(
    () => (universePin.exact ? universePin.pick(poolTickers, (t) => t) : liveTickers),
    [universePin.exact, universePin.pick, poolTickers, liveTickers],
  );


  async function runScreen() {
    if (universeTickers.length === 0) {
      setErrorMsg("Scope is empty — widen the classification / basket scope above.");
      return;
    }
    cancelRef.current = false;
    setErrorMsg(null);
    setRunning(true);
    setResults([]);
    setProgress({ done: 0, total: universeTickers.length, currentTask: "starting…" });
    const output: any[] = [];
    const tickerMap = new Map(allTickers.map(t => [t.ticker, t]));
    for (let i = 0; i < universeTickers.length && !cancelRef.current; i++) {
      const ticker = universeTickers[i];
      const meta = tickerMap.get(ticker);
      const peerClass = meta && meta[peerDimension] || "";
      setProgress({ done: i, total: universeTickers.length, currentTask: ticker });
      output.push(await pdScreenRow(ticker, meta, { peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor }));
      setResults([...output]);
    }
    setProgress({ done: universeTickers.length, total: universeTickers.length, currentTask: "" });
    setRunning(false);
  }

  // baseResults = verdict chip + search (feeds the column-filter popovers);
  // column filters on top, then sort.
  const baseResults = useMemo(() => {
    let rows = results;
    if (verdictFilter !== "all") rows = rows.filter(r => r.verdict === verdictFilter);
    if (searchText) {
      const q = searchText.toUpperCase();
      rows = rows.filter(r => r.ticker.includes(q) || r.name.toUpperCase().includes(q) || r.peerClass.toUpperCase().includes(q));
    }
    return rows;
  }, [results, verdictFilter, searchText]);
  const colFilteredResults = useMemo(() => cf.apply(baseResults), [cf.apply, baseResults]);

  const filteredResults = useMemo(() => {
    const rows = colFilteredResults;
    const dir = sortState.dir;
    return [...rows].sort((a, b) => {
      const ak = a[sortState.key];
      const bk = b[sortState.key];
      if (sortState.key === "verdict") return dir * (verdictScore(a.verdict) - verdictScore(b.verdict));
      if (ak == null && bk == null) return 0;
      if (ak == null || (typeof ak === "number" && !Number.isFinite(ak))) return 1;
      if (bk == null || (typeof bk === "number" && !Number.isFinite(bk))) return -1;
      if (typeof ak === "string") return dir * ak.localeCompare(bk);
      return dir * (ak - bk);
    });
  }, [colFilteredResults, sortState]);

  // Verdict-chip counts intentionally cover the whole screen (pre-filter scope).
  const counts = useMemo(() => {
    let a = 0, e = 0, n = 0, d = 0;
    for (const r of results) {
      if (r.verdict === "Attractive") a++;
      else if (r.verdict === "Expensive") e++;
      else if (r.verdict === "Neutral") n++;
      else d++;
    }
    return { a, e, n, d };
  }, [results]);

  function handleSort(key: string) {
    setSortState(s => ({ key, dir: s.key === key && s.dir === -1 ? 1 : -1 }));
  }

  // Called as a plain render function (not <SortTh/>): a component declared in
  // the page body remounts every render, closing the column-filter popover.
  // Header text comes from PD_COLUMNS (same words as the filter chips) unless overridden;
  // the hover definition from PD_COLUMN_HELP.
  function SortTh({ k, label, align = "left" }: { k: string; label?: string; align?: "left" | "right" }) {
    const active = sortState.key === k;
    const text = label ?? PD_COLUMNS.find((c) => c.key === k)?.label ?? k;
    const help = PD_COLUMN_HELP[k];
    const body = <span className="whitespace-normal max-w-[8rem] leading-tight">{text}</span>;
    return (
      <th
        key={k}
        data-col={k}
        className={`px-2 py-1.5 cursor-pointer select-none hover:bg-ink/5 align-bottom ${align === "right" ? "text-right" : "text-left"}`}
        onClick={() => handleSort(k)}
      >
        <span className={`inline-flex items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""}`}>
          <span className="inline-flex items-center gap-1">
            {help ? <Hinted id={`pd-col-${k}`} hint={help} span>{body}</Hinted> : body}
            {active && (sortState.dir === -1 ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
          </span>
          <ColumnFilterButton cf={cf} columnKey={k} rows={baseResults} />
        </span>
      </th>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="border-b border-border bg-card/40 backdrop-blur">
        <div className="px-3 py-2 flex items-center gap-3 flex-wrap text-[11px]">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Filter className="w-3.5 h-3.5 text-amber-400" />
            <span data-testid="pds-tab-title">Premium ÷ Discount</span>
          </div>
          <PagePresets
            storageKey="reit-viz:pd-screener:presets"
            capture={() => ({
              peerDimension,
              valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter,
              classFilters: serializeClassFilters(classFilters),
              manualTickers: [...manualTickers],
              colFilters: cf.filters,
            })}
            apply={(cfg) => {
              if (typeof cfg?.peerDimension === "string") setPeerDimension(cfg.peerDimension);
              if (typeof cfg?.valuationMetricSel === "string") { valLockedRef.current = true; setValuationMetricSel(cfg.valuationMetricSel); }
              if (typeof cfg?.growthMetricSel === "string") { growthLockedRef.current = true; setGrowthMetricSel(cfg.growthMetricSel); }
              if (typeof cfg?.sigmaFactor === "number") setSigmaFactor(cfg.sigmaFactor);
              if (typeof cfg?.verdictFilter === "string") setVerdictFilter(cfg.verdictFilter);
              if (cfg?.classFilters) setClassFilters(deserializeClassFilters(cfg.classFilters));
              if (Array.isArray(cfg?.manualTickers)) setManualTickers(new Set(cfg.manualTickers));
              if (cfg?.colFilters !== undefined) cf.setAll(cfg.colFilters);
            }}
            testIdPrefix="pdscreener-presets"
            universe={() => universeTickers}
            pin={universePin}
          />
          <div className="h-5 w-px bg-border" />
          <span className="text-muted-foreground">Valuation</span>
          {/* Searchable (All | Market | Fundamentals): the curated lists stay
              pinned under "Common"; every other Valuation / Yields (or Growth +
              Default growth) metric is below. */}
          <MetricPicker
            value={valuationMetricSel}
            onChange={v => { valLockedRef.current = true; setValuationMetricSel(v); }}
            testId="pds-val-metric"
            include={inCategories(...VALUATION_CATEGORIES)}
            frontGroups={PDS_VAL_COMMON}
            labelOf={pdsMetricLabel}
            triggerClassName="h-7 min-w-[165px] text-[11px]"
          />
          <span className="text-muted-foreground">Growth</span>
          <MetricPicker
            value={growthMetricSel}
            onChange={v => { growthLockedRef.current = true; setGrowthMetricSel(v); }}
            testId="pds-growth-metric"
            include={(m, c) => c === "Growth" || (c === "Default" && /growth/i.test(m))}
            frontGroups={PDS_GROWTH_COMMON}
            labelOf={pdsMetricLabel}
            triggerClassName="h-7 min-w-[265px] text-[11px]"
          />
          <ValuationAsOfChip metrics={[valuationMetricSel]} tickers={universeTickers} testId="pds-asof-chip" />
          <span className="text-muted-foreground">Peers by</span>
          <Select value={peerDimension} onValueChange={setPeerDimension}>
            <SelectTrigger className="h-7 w-auto min-w-[165px] text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CLASSIFICATION_KEYS.filter((k: string) => getClassTaxonomy().isVisible(k)).map((k: string) => <SelectItem key={k} value={k}>{CLASSIFICATION_LABELS[k]}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">σ band</span>
          <Input
            type="number" step="0.05" value={sigmaFactor}
            onChange={e => setSigmaFactor(Math.max(0.05, parseFloat(e.target.value) || 0.2))}
            className="h-7 w-16 shrink-0 px-1.5 text-[11px]"
          />
          <div className="flex-1" />
          {running ? (
            <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { cancelRef.current = true; }}>
              <X className="w-3 h-3 mr-1" />Cancel
            </Button>
          ) : (
            <Button size="sm" className="h-7 text-[11px]" onClick={runScreen} disabled={loading || universeTickers.length === 0} data-testid="pd-run">
              <PlayIcon className="w-3 h-3 mr-1" />Run screen
            </Button>
          )}
          <AlertMeButton
            screenId="pd-screener"
            route="/pd-screener"
            presetKey="reit-viz:pd-screener:presets"
            defaultName={`P/D · ${valuationMetricSel} vs ${growthMetricSel} · ${verdictFilter === "all" ? "Attractive/Expensive" : verdictFilter}`}
            getSpec={() => {
              if (universeTickers.length === 0) return { error: "Scope is empty — widen the classification / basket scope above." };
              const byT = new Map(allTickers.map((t: any) => [t.ticker, t]));
              return {
                spec: {
                  items: universeTickers.map((t: string) => { const m: any = byT.get(t); return { ticker: t, name: m?.name, [peerDimension]: m?.[peerDimension] }; }),
                  settings: { peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor },
                  verdicts: verdictFilter === "all" ? ["Attractive", "Expensive"] : [verdictFilter],
                  colFilters: cf.filters,
                },
                summary: `Every night: rerun the screen on ${universeTickers.length} names and report names whose verdict newly becomes ${verdictFilter === "all" ? "Attractive or Expensive" : verdictFilter}${cf.active.length ? ` (and pass ${cf.active.length} column filter${cf.active.length === 1 ? "" : "s"})` : ""}.`,
              };
            }}
            getConfig={() => ({
              peerDimension,
              valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter,
              classFilters: serializeClassFilters(classFilters),
              manualTickers: [...manualTickers],
              colFilters: cf.filters,
            })}
            testIdPrefix="pd-alert"
          />
        </div>
        <div className="px-3 pb-2 flex items-center gap-3 text-[10px] text-muted-foreground">
          <span>
            Universe:{" "}
            <span className={`font-mono ${universeTickers.length === 0 ? "text-rose-400" : "text-foreground"}`}>
              {universeTickers.length}
            </span>{" "}
            tickers
            {universeTickers.length === 0 && (
              <span className="ml-2 text-rose-400">
                — widen the scope above
              </span>
            )}
          </span>
          {running && (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
              Computing {progress.done}/{progress.total} · {progress.currentTask}
            </span>
          )}
          {running && progress.total > 0 && (
            <div className="flex-1 h-1 bg-ink/5 rounded overflow-hidden max-w-xs">
              <div className="h-full bg-amber-400/70" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          )}
          {errorMsg && <span className="text-rose-400">{errorMsg}</span>}
        </div>
        {universePin.state && (
          <div className="px-3 pb-2">
            <UniversePinBanner pin={universePin} liveTickers={liveTickers} available={poolTickers} testIdPrefix="pdscreener-pin" />
          </div>
        )}
        {results.length > 0 && (
          <div className="px-3 pb-2 flex items-center gap-2 flex-wrap text-[11px] border-t border-border/50 pt-2">
            <span className="text-muted-foreground">Verdict</span>
            {["all", "Attractive", "Neutral", "Expensive"].map(v => (
              <button
                key={v}
                onClick={() => setVerdictFilter(v)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                  verdictFilter === v
                    ? v === "Attractive" ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/50"
                    : v === "Expensive" ? "bg-rose-500/20 text-rose-200 border-rose-500/50"
                    : v === "Neutral" ? "bg-amber-500/20 text-amber-200 border-amber-500/50"
                    : "bg-ink/10 text-foreground border-ink/30"
                    : "bg-transparent text-muted-foreground border-ink/10 hover:bg-ink/5"
                }`}
              >
                {v === "all" ? "All" : v}
                {v !== "all" && (
                  <span className="ml-1 opacity-60">
                    ({v === "Attractive" ? counts.a : v === "Expensive" ? counts.e : counts.n})
                  </span>
                )}
              </button>
            ))}
            <div className="h-4 w-px bg-border mx-1" />
            <Search className="w-3 h-3 text-muted-foreground" />
            <Input
              value={searchText}
              onChange={e => setSearchText(e.target.value)}
              placeholder="ticker / name / peer class"
              className="h-7 w-44 text-[11px]"
            />
            <span className="text-muted-foreground ml-auto">
              Showing <span className="text-foreground">{filteredResults.length}</span> / {results.length} ·{" "}
              <span className="text-emerald-400">{counts.a}</span> attractive ·{" "}
              <span className="text-amber-400">{counts.n}</span> neutral ·{" "}
              <span className="text-rose-400">{counts.e}</span> expensive
              {counts.d > 0 && <> · <span className="text-muted-foreground">{counts.d}</span> n/a</>}
            </span>
          </div>
        )}
      </div>
      {results.length > 0 && (
        <ColumnFilterBar cf={cf} shown={filteredResults.length} total={baseResults.length} className="px-3 py-1 border-b border-border bg-card/40" />
      )}
      <div className="flex-1 overflow-auto">
        {results.length === 0 && !running ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-sm gap-2">
            <Filter className="w-10 h-10 opacity-30" />
            <div>
              Pick a scope and metrics above, then click{" "}
              <span className="text-foreground font-medium">Run screen</span>.
            </div>
            <div className="text-[10px] opacity-70 max-w-md text-center">
              Each ticker is screened the same way the P/D page screens a single ticker: today's premium vs peer median is
              compared to the historical distribution of premiums seen at this ticker's current growth differential. Same
              metrics, same band, same verdict math.
            </div>
          </div>
        ) : (
          <table className="w-full text-[11px] font-mono">
            <thead className="sticky top-0 z-20 bg-card text-muted-foreground border-b border-border [&_th]:bg-card">
              <tr>
                {SortTh({ k: "ticker", label: "Ticker" })}
                {SortTh({ k: "name", label: "Name" })}
                {SortTh({ k: "peerClass", label: `Peer ${CLASSIFICATION_LABELS[peerDimension]}` })}
                {SortTh({ k: "verdict" })}
                {SortTh({ k: "score", align: "right" })}
                {SortTh({ k: "lastP", align: "right" })}
                {SortTh({ k: "premGap", align: "right" })}
                {SortTh({ k: "premPctile", align: "right" })}
                {SortTh({ k: "lastG", align: "right" })}
                {SortTh({ k: "growthGap", align: "right" })}
                {SortTh({ k: "growthPctile", align: "right" })}
                {SortTh({ k: "n", align: "right" })}
                <th className="px-2 py-1.5 text-left align-bottom">
                  <span className="inline-flex items-center gap-1">
                    Rationale
                    <ColumnFilterButton cf={cf} columnKey="rationale" rows={baseResults} />
                  </span>
                </th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {filteredResults.map(row => (
                <tr key={row.ticker} className="border-b border-border/30 hover:bg-ink/5" data-testid={`pd-row-${row.ticker}`} data-verdict={row.verdict}>
                  <td className="px-2 py-1 font-semibold text-foreground whitespace-nowrap">
                    {row.ticker}
                    <OpenInChartsButton ticker={row.ticker} source="Valuation Screener · Premium ÷ Discount" testId={`pd-open-charts-${row.ticker}`} className="ml-1.5" />
                    <ValuationRowMark ticker={row.ticker} metrics={[valuationMetricSel]} />
                  </td>
                  <td className="px-2 py-1 text-foreground/70 truncate max-w-[180px]">{row.name}</td>
                  <td className="px-2 py-1 text-foreground dark:text-foreground/60 truncate max-w-[160px]">{row.peerClass}</td>
                  <td className="px-2 py-1"><VerdictBadge verdict={row.verdict} /></td>
                  <td className={`px-2 py-1 text-right font-semibold ${row.score > 0 ? "text-emerald-300" : row.score < 0 ? "text-rose-300" : "text-foreground/70"}`}>
                    {row.score > 0 ? `+${row.score}` : row.score}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {Number.isFinite(row.lastP) ? `${row.lastP > 0 ? "+" : ""}${row.lastP.toFixed(1)}%` : "—"}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.premGap < 0 ? "text-emerald-300 dark:text-emerald-300/80" : row.premGap > 0 ? "text-rose-300 dark:text-rose-300/80" : ""}`}>
                    {Number.isFinite(row.premGap) ? `${row.premGap > 0 ? "+" : ""}${row.premGap.toFixed(1)}` : "—"}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.premPctile != null && row.premPctile <= 25 ? "text-emerald-300" : row.premPctile != null && row.premPctile >= 75 ? "text-rose-300" : ""}`}>
                    {row.premPctile != null ? `${row.premPctile.toFixed(0)}%` : "—"}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {fmtDeltaG(row.lastG, growthMetricSel)}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.growthGap > 0 ? "text-emerald-300 dark:text-emerald-300/80" : row.growthGap < 0 ? "text-rose-300 dark:text-rose-300/80" : ""}`}>
                    {fmtDeltaG(row.growthGap, growthMetricSel)}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.growthPctile != null && row.growthPctile >= 75 ? "text-emerald-300" : row.growthPctile != null && row.growthPctile <= 25 ? "text-rose-300" : ""}`}>
                    {row.growthPctile != null ? `${row.growthPctile.toFixed(0)}%` : "—"}
                  </td>
                  <td className="px-2 py-1 text-right text-foreground dark:text-foreground/60">{row.n || "—"}</td>
                  <td className="px-2 py-1 text-foreground dark:text-foreground/55 text-[10px] italic truncate max-w-[260px]" title={row.rationale}>
                    {row.rationale}
                  </td>
                  <td className="px-2 py-1 text-right">
                    <a
                      href="#/premium-discount"
                      onClick={() => {
                        try {
                          sessionStorage.setItem("pd-screener-handoff", JSON.stringify({
                            ticker: row.ticker, valMetric: valuationMetricSel,
                            growthMetric: growthMetricSel, dimension: peerDimension,
                          }));
                        } catch {}
                      }}
                      className="inline-flex items-center gap-0.5 text-[10px] text-amber-400 hover:text-amber-300"
                      title="Open in Premium/Discount page"
                    >
                      open <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
