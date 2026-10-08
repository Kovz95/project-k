// Reconstructed from recovered-bundle/PremiumDiscountScreener-D60ZbT1-.js on 2026-06-11
import { getClassTaxonomy, taxonomyLabelMap } from "@/lib/classTaxonomy";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { isMetricUnavailable } from "@/lib/metricCategories";
import { useBaskets } from "@/lib/useBaskets";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { availableDefaultPseudoMetrics } from "@/lib/defaultEarningsMetric";
import { useUniverseDefaults } from "@/lib/universeDefaults";
import { fetchPeerRelative } from "@/lib/fetchPeerRelative";
import { fetchGlobalDatesList } from "@/lib/fetchGlobalDatesList";
import { computePeerDelta } from "@/lib/computePeerDelta";
import { metricMultiplier, metricDecimals, fixedNoNegZero } from "@/lib/dataService";

/** Growth differential Δg / growth gap (percentage points after the ×gMult
 *  scaling below): signed, the growth metric's decimals, "pp". */
function fmtDeltaG(v: number, growthMetric: string): string {
  if (!Number.isFinite(v)) return "—";
  const s = fixedNoNegZero(v, metricDecimals(growthMetric));
  return `${parseFloat(s) > 0 ? "+" : ""}${s}pp`;
}
import { computePairDelta } from "@/lib/rvVerdict";
import { CLASSIFICATION_KEYS } from "@/lib/classificationKeys";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { Filter, ChevronUp, ChevronDown, X, Loader2, Search, ExternalLink } from "lucide-react";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { P as PlayIcon } from "@/lib/play";
import { PagePresets } from "@/components/PagePresets";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { isFreshTime } from "@/lib/freshness";

const VALUATION_METRICS = [
  { id: "P/FFO FY2", label: "P/FFO FY2" },
  { id: "P/FFO LTM", label: "P/FFO LTM" },
  { id: "P/AFFO FY2", label: "P/AFFO FY2" },
  { id: "P/AFFO LTM", label: "P/AFFO LTM" },
  { id: "EV/EBITDA FY2", label: "EV/EBITDA FY2" },
  { id: "EV/EBITDA LTM", label: "EV/EBITDA LTM" },
  { id: "P/E FY2", label: "P/E FY2" },
  { id: "P/E LTM", label: "P/E LTM" },
  { id: "P/S FY2", label: "P/S FY2" },
  { id: "P/S LTM", label: "P/S LTM" },
  { id: "Dividend Yield", label: "Dividend Yield" },
  { id: "FFO Yield FY2", label: "FFO Yield FY2" },
  { id: "FFO Yield LTM", label: "FFO Yield LTM" },
  { id: "AFFO Yield FY2", label: "AFFO Yield FY2" },
  { id: "AFFO Yield LTM", label: "AFFO Yield LTM" },
  { id: "Implied Cap Rate", label: "Implied Cap Rate" },
];

const GROWTH_METRICS = [
  { id: "FY1 EPS Growth", label: "FY1 EPS Growth" },
  { id: "FY2 EPS Growth", label: "FY2 EPS Growth" },
  { id: "FY1 FFO Growth", label: "FY1 FFO Growth" },
  { id: "FY2 FFO Growth", label: "FY2 FFO Growth" },
  { id: "FY1 AFFO Growth", label: "FY1 AFFO Growth" },
  { id: "FY2 AFFO Growth", label: "FY2 AFFO Growth" },
  { id: "FY1 EBITDA Growth", label: "FY1 EBITDA Growth" },
  { id: "FY2 EBITDA Growth", label: "FY2 EBITDA Growth" },
  { id: "Sales LTM YoY%", label: "Sales LTM YoY %" },
];

const CLASSIFICATION_LABELS: Record<string, string> = taxonomyLabelMap({
  economy: "Economy",
  sector: "Sector",
  subsector: "Subsector",
  industryGroup: "Industry Group",
  industry: "Industry",
  subindustry: "Subindustry",
});

// Result rows carry NaN in these slots when a ticker had no peer class or the
// computation failed; JSON round-trips NaN as null, so put NaN back on restore
// (the table's Number.isFinite checks and the "n/a" sort ordering both key
// off the original NaN shape).
const PD_NAN_FIELDS = ["lastP", "lastG", "premGap", "growthGap"] as const;
function revivePdRow(r: any): any {
  const out = { ...r };
  for (const k of PD_NAN_FIELDS) if (out[k] === null) out[k] = NaN;
  return out;
}

// Raw row values (NaN = n/a; the filter treats non-finite numbers as blank).
const PD_COLUMNS: FilterColumn<any>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "name", type: "text", label: "Name", get: (r) => r.name },
  { key: "peerClass", type: "cat", label: "Peer", get: (r) => r.peerClass || null },
  { key: "verdict", type: "cat", label: "Verdict", get: (r) => r.verdict || null },
  { key: "score", type: "num", label: "Score", get: (r) => r.score },
  { key: "lastP", type: "num", label: "Prem %", get: (r) => r.lastP },
  { key: "premGap", type: "num", label: "Prem gap", get: (r) => r.premGap },
  { key: "premPctile", type: "num", label: "Prem pct", get: (r) => r.premPctile },
  { key: "lastG", type: "num", label: "Growth Δ (pp)", get: (r) => r.lastG },
  { key: "growthGap", type: "num", label: "Growth gap", get: (r) => r.growthGap },
  { key: "growthPctile", type: "num", label: "Growth pct", get: (r) => r.growthPctile },
  { key: "n", type: "num", label: "n", get: (r) => r.n },
  { key: "rationale", type: "text", label: "Rationale", get: (r) => r.rationale },
];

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
    ? "bg-amber-500/10 text-amber-300/90 border-amber-500/30"
    : "bg-white/5 text-muted-foreground border-white/10";
  return (
    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cls}`}>
      {verdict}
    </span>
  );
}

export default function PremiumDiscountScreener() {
  const { available, valuationMetric, growthMetric } = useUniverseDefaults();
  const [allTickers, setAllTickers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { baskets } = useBaskets();
  const [universeMode, setUniverseMode] = useState<"workbook" | "basket" | "classification">("workbook");
  const [selectedBasket, setSelectedBasket] = useState("");
  const [classKey, setClassKey] = useState("subindustry");
  const [classValue, setClassValue] = useState("");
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

  // ── 6-level classification + Country/Exchange filters (narrow the pool before
  // the screen runs, same pattern as Ranking). classFilters persist to
  // localStorage; the geo filter persists via its own storage key.
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => {
    try {
      const s = localStorage.getItem("pdscreener-class-filters-v1");
      if (s) return deserializeClassFilters(JSON.parse(s));
    } catch {}
    return emptyClassFilters();
  });
  useEffect(() => {
    try { localStorage.setItem("pdscreener-class-filters-v1", JSON.stringify(serializeClassFilters(classFilters))); } catch {}
  }, [classFilters]);
  const [classSearch, setClassSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geo = useGeoFilter(allTickers, "pdscreener-geo");

  // ── Saved workspace: settings only (screen results stay in useWorkspaceState).
  const serializeWorkspace = useCallback(() => ({
    universeMode, selectedBasket, classKey, classValue, peerDimension,
    valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter, searchText, sortState,
    classFilters: serializeClassFilters(classFilters),
    classSearch,
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    colFilters: cf.filters,
  }), [universeMode, selectedBasket, classKey, classValue, peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter, searchText, sortState, classFilters, classSearch, manualTickers, geo.state.nations, geo.state.exchanges, cf.filters]);
  const restoreWorkspace = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (s.universeMode === "workbook" || s.universeMode === "basket" || s.universeMode === "classification") setUniverseMode(s.universeMode);
    if (typeof s.selectedBasket === "string") setSelectedBasket(s.selectedBasket);
    if (typeof s.classKey === "string") setClassKey(s.classKey);
    if (typeof s.classValue === "string") setClassValue(s.classValue);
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
  }, [geo.setNations, geo.setExchanges, cf.setAll]);
  useWorkspaceTab("pd-screener", serializeWorkspace, restoreWorkspace);

  const clfActive = useMemo(
    () =>
      Object.values(classFilters).some((s) => s.size > 0) ||
      classSearch !== "" ||
      manualTickers.size > 0 ||
      geo.hasActiveGeo,
    [classFilters, classSearch, manualTickers, geo.hasActiveGeo],
  );

  const filteredPool = useMemo(
    () => geo.filterByGeo(applyClassFilters(allTickers, classFilters, classSearch, manualTickers)),
    [allTickers, classFilters, classSearch, manualTickers, geo.filterByGeo],
  );

  useEffect(() => {
    if (available.size !== 0) {
      if (!valLockedRef.current && !available.has(valuationMetricSel)) setValuationMetricSel(valuationMetric);
      if (!growthLockedRef.current && !available.has(growthMetricSel)) setGrowthMetricSel(growthMetric);
    }
  }, [available, valuationMetric, growthMetric, valuationMetricSel, growthMetricSel]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchWorkbookTickers().then((tickers: any[]) => {
      if (active) { setAllTickers(tickers); setLoading(false); }
    }).catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  // Growth-slot default pseudo-metrics — fetchPeerRelative resolves them per
  // target ticker before hitting the server; availability-probed so a
  // data-less default isn't offered.
  const defaultGrowthOptions = useMemo(
    () => availableDefaultPseudoMetrics(allTickers as any[], ["growth", "growthFy1"]),
    [allTickers],
  );

  const universeTickers = useMemo(() => {
    if (universeMode === "workbook") return filteredPool.map(t => t.ticker);
    if (universeMode === "basket") {
      const basket = baskets.find(b => b.id === selectedBasket);
      if (!basket) return [];
      // Active classification/geo filters also narrow basket screens.
      if (!clfActive) return basket.tickers;
      const allowed = new Set(filteredPool.map(t => String(t.ticker).toUpperCase()));
      return basket.tickers.filter(t => allowed.has(String(t).toUpperCase()));
    }
    return classValue ? filteredPool.filter(t => t[classKey] === classValue).map(t => t.ticker) : [];
  }, [universeMode, selectedBasket, baskets, classKey, classValue, filteredPool, clfActive]);

  const classValues = useMemo(() => {
    const s = new Set<string>();
    for (const t of allTickers) { const v = t[classKey]; if (v) s.add(v); }
    return Array.from(s).sort();
  }, [allTickers, classKey]);

  async function runScreen() {
    if (universeTickers.length === 0) {
      setErrorMsg("Universe is empty — pick a basket or classification value.");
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
      if (!peerClass) {
        output.push({
          ticker, name: meta?.name || ticker, peerClass: "—", verdict: "—", score: 0,
          lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
          premPctile: null, growthPctile: null, n: 0,
          rationale: `no ${CLASSIFICATION_LABELS[peerDimension]} classification`,
        });
        setResults([...output]);
        continue;
      }
      try {
        const [valData, growthData] = await Promise.all([
          fetchPeerRelative(ticker, peerDimension, peerClass, valuationMetricSel, "median", undefined, fetchGlobalDatesList),
          fetchPeerRelative(ticker, peerDimension, peerClass, growthMetricSel, "median", undefined, fetchGlobalDatesList),
        ]);
        // Peer-relative series arrive RAW from the server. The "abs" growth gap
        // must be scaled to percentage points for decimal-stored growth metrics;
        // the "pct" premium is a fraction and is shown with a % suffix, so ×100.
        // computePairDelta expects {time,value} points — pair the deltas with the
        // response's date axis, dropping indices where either side had no data.
        const dates: string[] = (valData as any).dates ?? (growthData as any).dates ?? [];
        const gMult = metricMultiplier(growthMetricSel);
        const valDeltaArr = computePeerDelta(valData.targetSeries, valData.groupSeries, "pct");
        // computePeerDelta tolerates nulls internally; the cast just satisfies its number[] signature.
        const growthDeltaArr = computePeerDelta(
          growthData.targetSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
          growthData.groupSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
          "abs",
        );
        const toPoints = (arr: number[], scale: number, src: { targetSeries: any[]; groupSeries: any[] }) =>
          arr
            .map((v, i) => ({ time: dates[i], value: v * scale, ok: src.targetSeries?.[i] != null && src.groupSeries?.[i] != null }))
            .filter((pt) => pt.ok && pt.time && Number.isFinite(pt.value))
            .map(({ time, value }) => ({ time, value }));
        const valPts = toPoints(valDeltaArr, 100, valData);
        const growthPts = toPoints(growthDeltaArr, 1, growthData);
        // No CURRENT verdict from a series that stopped printing (shared
        // freshness rule — same as lib/rvVerdict's "no current print").
        const stale = [[valPts, valuationMetricSel], [growthPts, growthMetricSel]].some(
          ([pts, m]) => !(pts as { time: string }[]).length
            || !isFreshTime(m as string, (pts as { time: string }[])[(pts as { time: string }[]).length - 1].time, dates),
        );
        if (stale) {
          output.push({
            ticker, name: meta?.name || ticker, peerClass, verdict: "—", score: 0,
            lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
            premPctile: null, growthPctile: null, n: 0,
            rationale: "no current print (stale series)",
          });
          setResults([...output]);
          continue;
        }
        const result = computePairDelta(valPts, growthPts, sigmaFactor);
        const nP = result.premGivenGrowth?.n ?? 0;
        const nG = result.growthGivenPrem?.n ?? 0;
        output.push({
          ticker, name: meta?.name || ticker, peerClass, verdict: result.label, score: result.score,
          lastP: result.lastP, lastG: result.lastG, premGap: result.premGap, growthGap: result.growthGap,
          premPctile: result.premGivenGrowth?.todayPctile ?? null,
          growthPctile: result.growthGivenPrem?.todayPctile ?? null,
          n: Math.min(nP || 0, nG || 0), rationale: result.rationale,
        });
      } catch (err: any) {
        output.push({
          ticker, name: meta?.name || ticker, peerClass, verdict: "—", score: 0,
          lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
          premPctile: null, growthPctile: null, n: 0,
          rationale: err?.message ? `error: ${err.message}` : "computation failed",
        });
      }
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
  function SortTh({ k, label, align = "left" }: { k: string; label: string; align?: "left" | "right" }) {
    const active = sortState.key === k;
    return (
      <th
        key={k}
        className={`px-2 py-1.5 cursor-pointer select-none hover:bg-white/5 ${align === "right" ? "text-right" : "text-left"}`}
        onClick={() => handleSort(k)}
      >
        <span className={`inline-flex items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""}`}>
          <span className="inline-flex items-center gap-1">
            {label}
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
            P/D Screener
          </div>
          <PagePresets
            storageKey="reit-viz:pd-screener:presets"
            capture={() => ({
              universeMode, selectedBasket, classKey, classValue, peerDimension,
              valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter,
              classFilters: serializeClassFilters(classFilters),
              manualTickers: [...manualTickers],
              colFilters: cf.filters,
            })}
            apply={(cfg) => {
              if (cfg?.universeMode === "workbook" || cfg?.universeMode === "basket" || cfg?.universeMode === "classification") setUniverseMode(cfg.universeMode);
              if (typeof cfg?.selectedBasket === "string") setSelectedBasket(cfg.selectedBasket);
              if (typeof cfg?.classKey === "string") setClassKey(cfg.classKey);
              if (typeof cfg?.classValue === "string") setClassValue(cfg.classValue);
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
          />
          <div className="h-5 w-px bg-border" />
          <span className="text-muted-foreground">Universe</span>
          <Select value={universeMode} onValueChange={v => setUniverseMode(v as any)}>
            <SelectTrigger className="h-7 w-auto min-w-[170px] text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="workbook">Entire workbook</SelectItem>
              <SelectItem value="basket">Basket…</SelectItem>
              <SelectItem value="classification">Classification…</SelectItem>
            </SelectContent>
          </Select>
          {universeMode === "basket" && (
            <Select value={selectedBasket} onValueChange={setSelectedBasket}>
              <SelectTrigger className="h-7 w-auto min-w-[210px] text-[11px]"><SelectValue placeholder="Pick basket…" /></SelectTrigger>
              <SelectContent>
                {baskets.length === 0
                  ? <SelectItem value="__empty" disabled>No baskets saved yet</SelectItem>
                  : baskets.map(b => <SelectItem key={b.id} value={b.id}>{b.name} ({b.tickers.length})</SelectItem>)
                }
              </SelectContent>
            </Select>
          )}
          {universeMode === "classification" && (
            <>
              <Select value={classKey} onValueChange={k => { setClassKey(k); setClassValue(""); }}>
                <SelectTrigger className="h-7 w-auto min-w-[165px] text-[11px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CLASSIFICATION_KEYS.filter((k: string) => getClassTaxonomy().isVisible(k)).map((k: string) => <SelectItem key={k} value={k}>{CLASSIFICATION_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={classValue} onValueChange={setClassValue}>
                <SelectTrigger className="h-7 w-auto min-w-[265px] text-[11px]"><SelectValue placeholder={`Pick ${CLASSIFICATION_LABELS[classKey]}…`} /></SelectTrigger>
                <SelectContent>
                  {classValues.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </>
          )}
          <div className="h-5 w-px bg-border" />
          <span className="text-muted-foreground">Valuation</span>
          <Select value={valuationMetricSel} onValueChange={v => { valLockedRef.current = true; setValuationMetricSel(v); }}>
            <SelectTrigger className="h-7 w-auto min-w-[165px] text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {VALUATION_METRICS.filter(m => !isMetricUnavailable(m.id)).map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">Growth</span>
          <Select value={growthMetricSel} onValueChange={v => { growthLockedRef.current = true; setGrowthMetricSel(v); }}>
            <SelectTrigger className="h-7 w-auto min-w-[265px] text-[11px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {defaultGrowthOptions.length > 0 && (
                <SelectGroup>
                  <SelectLabel className="text-[10px]">Default</SelectLabel>
                  {defaultGrowthOptions.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectGroup>
              )}
              <SelectGroup>
                <SelectLabel className="text-[10px]">Growth</SelectLabel>
                {GROWTH_METRICS.filter(m => !isMetricUnavailable(m.id)).map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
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
            className="h-7 w-16 text-[11px]"
          />
          <div className="flex-1" />
          {running ? (
            <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { cancelRef.current = true; }}>
              <X className="w-3 h-3 mr-1" />Cancel
            </Button>
          ) : (
            <Button size="sm" className="h-7 text-[11px]" onClick={runScreen} disabled={loading || universeTickers.length === 0}>
              <PlayIcon className="w-3 h-3 mr-1" />Run screen
            </Button>
          )}
        </div>
        {/* Classification + Country/Exchange pool filters */}
        <div className="px-3 pb-1.5 flex items-center gap-1.5 flex-wrap">
          <ClassificationFilters
            filters={classFilters}
            onFiltersChange={setClassFilters}
            search={classSearch}
            onSearchChange={setClassSearch}
            manualTickers={manualTickers}
            onManualTickersChange={setManualTickers}
            filteredCount={filteredPool.length}
            totalCount={allTickers.length}
            testIdPrefix="pdscr"
            extraFilters={geo.geoFilterUI}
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
                {universeMode === "basket" ? "— pick a basket above" : universeMode === "classification" ? `— pick a ${CLASSIFICATION_LABELS[classKey]}` : "— workbook is empty"}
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
            <div className="flex-1 h-1 bg-white/5 rounded overflow-hidden max-w-xs">
              <div className="h-full bg-amber-400/70" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          )}
          {errorMsg && <span className="text-rose-400">{errorMsg}</span>}
        </div>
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
                    : "bg-white/10 text-foreground border-white/30"
                    : "bg-transparent text-muted-foreground border-white/10 hover:bg-white/5"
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
              Pick a universe and metrics above, then click{" "}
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
            <thead className="sticky top-0 bg-card/95 backdrop-blur text-muted-foreground border-b border-border">
              <tr>
                {SortTh({ k: "ticker", label: "Ticker" })}
                {SortTh({ k: "name", label: "Name" })}
                {SortTh({ k: "peerClass", label: `Peer ${CLASSIFICATION_LABELS[peerDimension]}` })}
                {SortTh({ k: "verdict", label: "Verdict" })}
                {SortTh({ k: "score", label: "Score", align: "right" })}
                {SortTh({ k: "lastP", label: "Prem %", align: "right" })}
                {SortTh({ k: "premGap", label: "Prem gap", align: "right" })}
                {SortTh({ k: "premPctile", label: "Prem pct", align: "right" })}
                {SortTh({ k: "lastG", label: "Growth Δ", align: "right" })}
                {SortTh({ k: "growthGap", label: "Growth gap", align: "right" })}
                {SortTh({ k: "growthPctile", label: "Growth pct", align: "right" })}
                {SortTh({ k: "n", label: "n", align: "right" })}
                <th className="px-2 py-1.5 text-left">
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
                <tr key={row.ticker} className="border-b border-border/30 hover:bg-white/5">
                  <td className="px-2 py-1 font-semibold text-foreground">{row.ticker}</td>
                  <td className="px-2 py-1 text-foreground/70 truncate max-w-[180px]">{row.name}</td>
                  <td className="px-2 py-1 text-foreground/60 truncate max-w-[160px]">{row.peerClass}</td>
                  <td className="px-2 py-1"><VerdictBadge verdict={row.verdict} /></td>
                  <td className={`px-2 py-1 text-right font-semibold ${row.score > 0 ? "text-emerald-300" : row.score < 0 ? "text-rose-300" : "text-foreground/70"}`}>
                    {row.score > 0 ? `+${row.score}` : row.score}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {Number.isFinite(row.lastP) ? `${row.lastP > 0 ? "+" : ""}${row.lastP.toFixed(1)}%` : "—"}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.premGap < 0 ? "text-emerald-300/80" : row.premGap > 0 ? "text-rose-300/80" : ""}`}>
                    {Number.isFinite(row.premGap) ? `${row.premGap > 0 ? "+" : ""}${row.premGap.toFixed(1)}` : "—"}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.premPctile != null && row.premPctile <= 25 ? "text-emerald-300" : row.premPctile != null && row.premPctile >= 75 ? "text-rose-300" : ""}`}>
                    {row.premPctile != null ? `${row.premPctile.toFixed(0)}%` : "—"}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {fmtDeltaG(row.lastG, growthMetricSel)}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.growthGap > 0 ? "text-emerald-300/80" : row.growthGap < 0 ? "text-rose-300/80" : ""}`}>
                    {fmtDeltaG(row.growthGap, growthMetricSel)}
                  </td>
                  <td className={`px-2 py-1 text-right ${row.growthPctile != null && row.growthPctile >= 75 ? "text-emerald-300" : row.growthPctile != null && row.growthPctile <= 25 ? "text-rose-300" : ""}`}>
                    {row.growthPctile != null ? `${row.growthPctile.toFixed(0)}%` : "—"}
                  </td>
                  <td className="px-2 py-1 text-right text-foreground/60">{row.n || "—"}</td>
                  <td className="px-2 py-1 text-foreground/55 text-[10px] italic truncate max-w-[260px]" title={row.rationale}>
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
