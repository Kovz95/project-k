// Basket Performance — every auto basket (sector, subindustry, tags…) and every saved
// basket side by side: returns over each period, the best and worst members, breadth,
// spread, how unusual each basket's move is for it, and (per basket) each member's z
// inside the basket and its valuation against basket peers.
//
// Plan: docs/basket-performance-plan.md. Math: lib/basketPerf.ts (pure, tested by
// scripts/test-basket-perf.ts). Basket returns use the basket's own index
// (/api/basket/ohlc, its weighting: auto baskets are market-cap weighted, monthly
// rebalance), or the plain average of members with "Equal". Member closes load through
// lib/bookCorrLoad (workbook closes, else Yahoo), the same source as the Long/Short Book.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { BreadthLinkButton } from "@/stock-alerts/viz/breadth-link";
import MetricPicker from "@/components/MetricPicker";
import { PagePresets, type BuiltinPreset } from "@/components/PagePresets";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/basketPerformance"; // registers the page's control hints
import { useUniverse } from "@/lib/universeContext";
import { useBaskets, type Basket } from "@/lib/useBaskets";
import { AUTO_BASKET_GROUP_LABELS, groupAutoBaskets, isAutoBasketId, listedBaskets } from "@/lib/autoBaskets";
import { fetchBasketOhlcFor } from "@/lib/basketMetricSeries";
import { ensureSeries, type SeriesCache } from "@/lib/bookCorrLoad";
import { getMultiMetricForAllTickers, getMetricTrailingForTickers, type MetricTrail } from "@/lib/dataService";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useClassTaxonomy } from "@/lib/classLevels";
import { useClassGroupBy } from "@/lib/useClassGroupBy";
import { GroupByBar } from "@/components/GroupByBar";
import { useBasketMemberRows } from "@/lib/useBasketMemberRows";
import { basketGroupKey, memberValueGetter } from "@/lib/basketGroups";
import { allGroupKeys, buildClassGroups, flattenGroups, type GroupNode } from "@/lib/universeGroups";
import { BASKET_PERF_HINTS } from "@/lib/hints/basketPerformance";
import type { ClassTaxonomy } from "@/lib/classTaxonomy";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { onDataCleared } from "@/lib/dataCaches";
import { useDataRev } from "@/lib/dataRefresh";
import {
  PERIODS, PERIOD_LABEL, dayToIso, isoToDay, moveZ, percentileOf, periodBars, periodReturn, periodStartDay, summarize, zScores,
  type BasketSummary, type PeriodKey, type Series,
} from "@/lib/basketPerf";

// ── Basket sets ─────────────────────────────────────────────────────────────

const MINE = "mine";
const DEFAULT_SETS = ["Auto Sect", "Auto Sub", "Auto Tag", MINE];
const SET_SHORT: Record<string, string> = {
  "Auto Econ": "Economy", "Auto Sect": "Sector", "Auto Subsect": "Subsector", "Auto IndGrp": "Ind. group",
  "Auto Ind": "Industry", "Auto Sub": "Subindustry", "Auto Ctry": "Country", "Auto Exch": "Exchange", "Auto Tag": "Tags", [MINE]: "My baskets",
};
const isSplit = (b: Basket) => /^auto:subindustry:.+:(country|exchange):/.test(b.id);

/** Ready-made starting points (partial settings; anything left out keeps its current value). */
const BUILTIN_PRESETS: BuiltinPreset[] = [
  { name: "Sector leaders · 3M", title: "Sectors ranked by 3-month return, basket weights, vs the REIT universe", config: { sets: ["Auto Sect"], sortPeriod: "3M", sortCol: "ret", sortDir: "desc", weighting: "basket", bench: "universe" } },
  { name: "Subindustry momentum · 1M", title: "Subindustries ranked by 1-month return", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "1M", sortCol: "ret", sortDir: "desc", weighting: "basket" } },
  { name: "Year to date", title: "Sectors and subindustries ranked by YTD return", config: { sets: ["Auto Sect", "Auto Sub"], splits: false, sortPeriod: "YTD", sortCol: "ret", sortDir: "desc" } },
  { name: "Unusual moves · 1M", title: "Subindustries ranked by Move z: 1-month moves that are unusual for each basket", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "1M", sortCol: "z", sortDir: "desc" } },
  { name: "Equal-weight subindustries · 12M", title: "Every name counts the same; ranked by 12-month return", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "12M", sortCol: "ret", sortDir: "desc", weighting: "equal", bench: "universe-eq" } },
  { name: "My baskets vs VNQ", title: "Your saved baskets and tags against VNQ, ranked by 3-month return", config: { sets: ["mine", "Auto Tag"], sortPeriod: "3M", sortCol: "ret", sortDir: "desc", bench: "VNQ" } },
];
type Weighting = "basket" | "equal";
type Bench = string; // "universe" | "universe-eq" | "VNQ" | "SPY" | a basket id

// Module caches: kept while the app is open, so switching tabs doesn't refetch.
const seriesCache: SeriesCache = new Map();
const indexCache = new Map<string, Promise<Series | null>>();
onDataCleared(() => { seriesCache.clear(); indexCache.clear(); });

function basketKey(b: Pick<Basket, "tickers" | "weighting" | "rebalance" | "customWeights" | "volLookback">): string {
  return JSON.stringify([[...b.tickers].sort(), b.weighting, b.rebalance, b.customWeights ?? {}, b.volLookback]);
}
function loadIndex(b: Basket): Promise<Series | null> {
  const k = basketKey(b);
  let p = indexCache.get(k);
  if (!p) {
    p = fetchBasketOhlcFor(b).then((r) => {
      if (!r || !r.closes?.length) return null;
      const days: number[] = [], values: number[] = [];
      for (let i = 0; i < r.priceDates.length; i++) {
        const d = isoToDay(r.priceDates[i]);
        const v = Number(r.closes[i]);
        if (!Number.isFinite(d) || !(v > 0) || (days.length && d <= days[days.length - 1])) continue;
        days.push(d); values.push(v);
      }
      return days.length ? { days, values } : null;
    }).catch(() => null);
    indexCache.set(k, p);
    p.then((s) => { if (!s) indexCache.delete(k); });
  }
  return p;
}

// ── Formatting ──────────────────────────────────────────────────────────────

const fmtPct = (x: number, dp = 1) => (Number.isFinite(x) ? `${x > 0 ? "+" : ""}${(x * 100).toFixed(dp)}%` : "—");
const fmtZ = (z: number) => (Number.isFinite(z) ? `${z > 0 ? "+" : ""}${z.toFixed(1)}` : "—");
const tone = (x: number) => (!Number.isFinite(x) ? "text-muted-foreground" : x > 0 ? "text-emerald-700 dark:text-emerald-400" : x < 0 ? "text-rose-700 dark:text-rose-400" : "");
/** Heat background: green / red, stronger with |x| / scale (capped). */
const heat = (x: number, scale: number): React.CSSProperties | undefined => {
  if (!Number.isFinite(x) || !(scale > 0)) return undefined;
  const a = Math.min(0.28, (Math.abs(x) / scale) * 0.28);
  return { backgroundColor: x >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})` };
};
const zTone = (z: number) => (!Number.isFinite(z) ? "text-muted-foreground" : z >= 2 ? "text-emerald-700 dark:text-emerald-400 font-semibold" : z <= -2 ? "text-rose-700 dark:text-rose-400 font-semibold" : Math.abs(z) >= 1 ? "text-foreground" : "text-muted-foreground");
const shortName = (b: Basket) => b.name.replace(/^Auto [A-Za-z]+: /, "");

interface Row {
  b: Basket;
  set: string;
  rets: Record<PeriodKey, number>;
  summary: BasketSummary;
  vsBench: number;
  moveZ: number;
  noData: boolean;
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function BasketPerformance() {
  const { allTickers } = useUniverse();
  const workbookSet = useMemo(() => new Set(allTickers.map((t) => t.ticker.toUpperCase())), [allTickers]);
  const nameOf = useMemo(() => new Map(allTickers.map((t) => [t.ticker.toUpperCase(), t.name ?? ""])), [allTickers]);
  const { baskets } = useBaskets();

  // ── Controls ──
  const [sets, setSets] = useState<string[]>(DEFAULT_SETS);
  const [splits, setSplits] = useState(false);
  const [sortPeriod, setSortPeriod] = useState<PeriodKey>("3M");
  const [weighting, setWeighting] = useState<Weighting>("basket");
  const [bench, setBench] = useState<Bench>("universe");
  const [customStart, setCustomStart] = useState("");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [metric, setMetric] = useState("P/FFO FY2");
  const [sortCol, setSortCol] = useState<string>("ret");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  // Group by (docs/universe-group-by-plan.md §14): the open basket's members under
  // classification headers. One setting for every basket; folds per basket.
  const tax = useClassTaxonomy();
  const memberGroup = useClassGroupBy("basket-performance", tax);
  const { setGroupBy, setGroupNested } = memberGroup;
  const memberRows = useBasketMemberRows();

  /** Apply saved settings (a workspace, a preset, or a built-in's partial config). */
  const applySettings = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (Array.isArray(s.sets)) setSets(s.sets.filter((x: unknown) => typeof x === "string"));
    if (typeof s.splits === "boolean") setSplits(s.splits);
    if (typeof s.sortPeriod === "string" && ([...PERIODS, "custom"] as string[]).includes(s.sortPeriod)) setSortPeriod(s.sortPeriod as PeriodKey);
    if (s.weighting === "basket" || s.weighting === "equal") setWeighting(s.weighting);
    if (typeof s.bench === "string") setBench(s.bench);
    if (typeof s.customStart === "string") setCustomStart(s.customStart);
    if (typeof s.search === "string") setSearch(s.search);
    if (typeof s.metric === "string") setMetric(s.metric);
    if (typeof s.sortCol === "string") setSortCol(s.sortCol);
    if (s.sortDir === "asc" || s.sortDir === "desc") setSortDir(s.sortDir);
    // Workspaces only: presets leave Group by as it is.
    if (typeof s.groupBy === "string") setGroupBy(s.groupBy);
    if (typeof s.groupNested === "boolean") setGroupNested(s.groupNested);
  }, [setGroupBy, setGroupNested]);
  useWorkspaceTab(
    "basket-performance",
    () => ({ sets, splits, sortPeriod, weighting, bench, customStart, search, metric, sortCol, sortDir, groupBy: memberGroup.groupByRaw, groupNested: memberGroup.groupNested }),
    applySettings,
  );
  /** A preset: every setting except the search box (a passing filter, not a view). */
  const capturePreset = () => ({ sets, splits, sortPeriod, weighting, bench, customStart, metric, sortCol, sortDir });

  // ── Which baskets ──
  const grouped = useMemo(() => {
    const listed = listedBaskets(baskets);
    const autos = listed.filter((b) => isAutoBasketId(b.id));
    const mine = listed.filter((b) => !isAutoBasketId(b.id));
    const out: [string, Basket[]][] = groupAutoBaskets(autos);
    if (mine.length) out.push([MINE, mine]);
    return out;
  }, [baskets]);
  const setKeys = useMemo(() => grouped.map(([k]) => k), [grouped]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: { set: string; b: Basket }[] = [];
    for (const [k, bs] of grouped) {
      if (!sets.includes(k)) continue;
      for (const b of bs) {
        if (k === "Auto Sub" && !splits && isSplit(b)) continue;
        if (q && !b.name.toLowerCase().includes(q) && !b.tickers.some((t) => t.toLowerCase() === q)) continue;
        out.push({ set: k, b });
      }
    }
    return out;
  }, [grouped, sets, splits, search]);
  const benchBasket = useMemo<Basket | null>(() => {
    if (bench === "universe" || bench === "universe-eq") {
      return { id: "bp:universe", name: "REIT universe", tickers: allTickers.map((t) => t.ticker.toUpperCase()), createdAt: 0, updatedAt: 0, weighting: "market_cap", rebalance: "monthly", customWeights: {}, volLookback: 60 };
    }
    return baskets.find((b) => b.id === bench) ?? null;
  }, [bench, allTickers, baskets]);

  // ── Load prices ──
  const [loading, setLoading] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [dataRev, setDataRev] = useState(0);
  const storeRev = useDataRev(); // the nightly price update, under an open page
  const indexes = useRef(new Map<string, Series | null>());
  const runId = useRef(0);
  const memberSyms = useMemo(() => {
    const s = new Set<string>();
    for (const { b } of shown) for (const t of b.tickers) s.add(t.toUpperCase());
    if (benchBasket && bench === "universe-eq") for (const t of benchBasket.tickers) s.add(t);
    if (bench === "VNQ" || bench === "SPY") s.add(bench);
    return [...s].sort();
  }, [shown, benchBasket, bench]);
  const loadKey = JSON.stringify([memberSyms, shown.map(({ b }) => basketKey(b)), benchBasket ? basketKey(benchBasket) : "", customStart]);

  useEffect(() => {
    if (!allTickers.length) return;
    const id = ++runId.current;
    const ctrl = new AbortController();
    (async () => {
      const now = new Date();
      const today = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
      const earliest = Math.min(periodStartDay("12M", today), periodStartDay("YTD", today), customStart ? isoToDay(customStart) : Infinity) - 21;
      // 3M sparklines and the 12M column both fit in this window.
      setLoading({ done: 0, total: memberSyms.length, phase: "Loading member prices" });
      await ensureSeries(memberSyms.map((sym) => ({ sym, workbook: workbookSet.has(sym), since: dayToIso(earliest) })), seriesCache, {
        signal: ctrl.signal,
        onProgress: (done, total) => { if (id === runId.current) setLoading({ done, total, phase: "Loading member prices" }); },
      });
      if (id !== runId.current) return;
      // Basket indexes (the basket's own weighting), 6 at a time.
      const want: Basket[] = [...shown.map(({ b }) => b), ...(benchBasket ? [benchBasket] : [])];
      let done = 0;
      setLoading({ done: 0, total: want.length, phase: "Loading basket indexes" });
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(6, want.length) }, async () => {
        while (next < want.length && !ctrl.signal.aborted) {
          const b = want[next++];
          const s = await loadIndex(b);
          indexes.current.set(basketKey(b), s);
          done++;
          if (id === runId.current) setLoading({ done, total: want.length, phase: "Loading basket indexes" });
        }
      }));
      if (id !== runId.current) return;
      setLoading(null);
      setDataRev((r) => r + 1);
    })().catch(() => { if (id === runId.current) setLoading(null); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, allTickers.length, storeRev]);

  // ── Compute ──
  const memberSeries = useCallback((t: string): Series | null => {
    const c = seriesCache.get(t);
    return c ? { days: c.days, values: c.closes } : null;
  }, []);
  const asOfDay = useMemo(() => {
    let m = -Infinity;
    for (const t of memberSyms) {
      const s = memberSeries(t);
      if (s && s.days.length) m = Math.max(m, s.days[s.days.length - 1]);
    }
    return m > -Infinity ? m : NaN;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberSyms, dataRev]);
  const cs = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? isoToDay(customStart) : undefined;
  const periods: PeriodKey[] = cs !== undefined ? [...PERIODS, "custom"] : PERIODS;
  const activeSort: PeriodKey = sortPeriod === "custom" && cs === undefined ? "3M" : sortPeriod;

  const memberRet = useCallback((t: string, p: PeriodKey) => {
    const s = memberSeries(t);
    return s ? periodReturn(s, p, asOfDay, cs)?.ret ?? NaN : NaN;
  }, [memberSeries, asOfDay, cs]);

  const basketRet = useCallback((b: Basket, p: PeriodKey, equal: boolean): number => {
    if (equal) return summarize(b.tickers.map((t) => ({ t, ret: memberRet(t.toUpperCase(), p) }))).equalRet;
    const s = indexes.current.get(basketKey(b));
    return s ? periodReturn(s, p, asOfDay, cs)?.ret ?? NaN : NaN;
  }, [memberRet, asOfDay, cs]);

  const benchRets = useMemo(() => {
    const out = {} as Record<PeriodKey, number>;
    for (const p of periods) {
      if (bench === "VNQ" || bench === "SPY") out[p] = memberRet(bench, p);
      else out[p] = benchBasket ? basketRet(benchBasket, p, bench === "universe-eq") : NaN;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bench, benchBasket, basketRet, memberRet, dataRev, cs]);

  const rows: Row[] = useMemo(() => {
    if (!(asOfDay === asOfDay)) return [];
    return shown.map(({ set, b }) => {
      const rets = {} as Record<PeriodKey, number>;
      for (const p of periods) rets[p] = basketRet(b, p, weighting === "equal");
      const members = b.tickers.map((t) => ({ t: t.toUpperCase(), ret: memberRet(t.toUpperCase(), activeSort) }));
      const summary = summarize(members, 5);
      const idx = indexes.current.get(basketKey(b));
      const mz = idx ? moveZ(idx, periodBars(idx, activeSort, asOfDay, cs), asOfDay) : NaN;
      return { b, set, rets, summary, vsBench: rets[activeSort] - benchRets[activeSort], moveZ: mz, noData: summary.priced === 0 && !Number.isFinite(rets[activeSort]) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, basketRet, memberRet, weighting, activeSort, benchRets, asOfDay, dataRev, cs]);

  // Heat scale per period: the 90th percentile of |return| across rows.
  const scale = useMemo(() => {
    const out = {} as Record<PeriodKey, number>;
    for (const p of periods) {
      const xs = rows.map((r) => Math.abs(r.rets[p])).filter(Number.isFinite).sort((a, b) => a - b);
      out[p] = xs.length ? xs[Math.floor(xs.length * 0.9)] || xs[xs.length - 1] : 0;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const sortVal = (r: Row): number | string => {
    switch (sortCol) {
      case "name": return r.b.name;
      case "n": return r.b.tickers.length;
      case "vs": return r.vsBench;
      case "breadth": return r.summary.breadth;
      case "spread": return r.summary.spread;
      case "z": return r.moveZ;
      case "ret": return r.rets[activeSort];
      default: return PERIODS.includes(sortCol as PeriodKey) || sortCol === "custom" ? r.rets[sortCol as PeriodKey] : r.rets[activeSort];
    }
  };
  const sortRows = (list: Row[]) => [...list].sort((a, b) => {
    const x = sortVal(a), y = sortVal(b);
    if (typeof x === "string" || typeof y === "string") return (sortDir === "asc" ? 1 : -1) * String(x).localeCompare(String(y));
    const fx = Number.isFinite(x), fy = Number.isFinite(y);
    if (!fx || !fy) return fx === fy ? 0 : fx ? -1 : 1; // blanks last
    return sortDir === "asc" ? (x as number) - (y as number) : (y as number) - (x as number);
  });
  const clickSort = (col: string) => {
    if (sortCol === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortCol(col); setSortDir(col === "name" ? "asc" : "desc"); }
    if (PERIODS.includes(col as PeriodKey) || col === "custom") setSortPeriod(col as PeriodKey);
  };

  const groups = useCollapsedGroups("basket-perf-groups");
  const bySet = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) { const a = m.get(r.set) ?? []; a.push(r); m.set(r.set, a); }
    return [...m.entries()];
  }, [rows]);
  const asOfIso = asOfDay === asOfDay ? dayToIso(asOfDay) : "";
  const benchLabel = bench === "universe" ? "REIT universe (cap-wtd)" : bench === "universe-eq" ? "REIT universe (equal)" : bench === "VNQ" || bench === "SPY" ? bench : benchBasket?.name ?? bench;
  const colCount = 3 + periods.length + 7;

  return (
    <div className="h-full overflow-y-auto" data-testid="basket-perf-page">
      <div className="p-3 space-y-2 max-w-[2000px]">
        {/* Header */}
        <div className="flex items-center gap-2 flex-wrap">
          <TrendingUp className="w-4 h-4 text-primary" />
          <h1 className="text-sm font-semibold">Basket Performance</h1>
          <span className="text-[11px] text-muted-foreground">What's working in each sector and basket, and who's leading and lagging inside it.</span>
          <HintExplainer id="bp-view" />
          <PagePresets
            storageKey="reit-viz:basket-performance:presets"
            testIdPrefix="bp-presets"
            capture={capturePreset}
            apply={(c) => applySettings({ ...c, search: "" })}
            builtins={BUILTIN_PRESETS}
            className="ml-2"
          />
          <span className="ml-auto text-[10px] text-muted-foreground" data-testid="bp-status">
            {loading ? (
              <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{loading.phase} {loading.done}/{loading.total}</span>
            ) : asOfIso ? `${rows.length} baskets · prices to ${asOfIso} · vs ${benchLabel}` : ""}
          </span>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2 flex-wrap text-[11px] border border-border/40 rounded p-2 bg-card/40">
          <span className="text-muted-foreground">Baskets</span>
          {setKeys.map((k) => (
            <Hinted key={k} id="bp-set"><button
              type="button"
              onClick={() => setSets((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))}
              className={`px-2 py-0.5 rounded border ${sets.includes(k) ? "bg-primary/15 border-primary/50 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
              title={k === MINE ? "Your saved baskets" : AUTO_BASKET_GROUP_LABELS[k] ?? k}
              data-testid={`bp-set-${k.replace(/\s+/g, "-")}`}
            >
              {SET_SHORT[k] ?? k}
            </button></Hinted>
          ))}
          {sets.includes("Auto Sub") && (
            <Hinted id="bp-splits"><label className="flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={splits} onChange={(e) => setSplits(e.target.checked)} data-testid="bp-splits" />
              <span>Country / exchange splits</span>
            </label></Hinted>
          )}
          <span className="w-px h-4 bg-border mx-1" />
          <span className="text-muted-foreground">Rank by</span>
          <Hinted id="bp-sort-period"><select value={activeSort} onChange={(e) => { setSortPeriod(e.target.value as PeriodKey); setSortCol("ret"); setSortDir("desc"); }} data-testid="bp-sort-period"
            className="h-6 bg-background border border-border rounded px-1 text-[11px]">
            {periods.map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
          </select></Hinted>
          <Hinted id="bp-weighting"><div className="inline-flex rounded border border-border/60 overflow-hidden" data-testid="bp-weighting">
            {(["basket", "equal"] as Weighting[]).map((w) => (
              <button key={w} type="button" onClick={() => setWeighting(w)} data-testid={`bp-weighting-${w}`}
                className={`px-2 py-0.5 ${weighting === w ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                {w === "basket" ? "Basket weights" : "Equal"}
              </button>
            ))}
          </div></Hinted>
          <span className="text-muted-foreground">vs</span>
          <Hinted id="bp-bench"><select value={bench} onChange={(e) => setBench(e.target.value)} data-testid="bp-bench"
            className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[220px]">
            <option value="universe">REIT universe (cap-wtd)</option>
            <option value="universe-eq">REIT universe (equal)</option>
            <option value="VNQ">VNQ</option>
            <option value="SPY">SPY</option>
            <optgroup label="A basket">
              {listedBaskets(baskets).filter((b) => !isSplit(b)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </optgroup>
          </select></Hinted>
          <span className="text-muted-foreground">Custom from</span>
          <Hinted id="bp-custom-start"><span><DateInput value={customStart} onChange={(v) => setCustomStart(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "")} max={asOfIso || undefined} data-testid="bp-custom-start" /></span></Hinted>
          <Hinted id="bp-search"><input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a basket or ticker…"
            className="h-6 w-48 shrink-0 px-2 text-[11px] bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid="bp-search"
          /></Hinted>
        </div>

        {/* Table */}
        <div className="border border-border/40 rounded overflow-auto max-h-[calc(100vh-190px)]" data-scroll-table="">
          <table className="w-full text-[11px]" data-testid="bp-table">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
              <tr className="[&>th]:px-1.5 [&>th]:py-1 [&>th]:font-normal [&>th]:whitespace-nowrap">
                <th className="w-4" />
                <th className="text-left"><SortBtn col="name" label="Basket" sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-basket" /></th>
                <th className="text-right"><SortBtn col="n" label="Names" sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-names" /></th>
                {periods.map((p) => (
                  <th key={p} className={`text-right ${p === activeSort ? "text-foreground" : ""}`}>
                    <SortBtn col={p} label={p === "custom" ? `Since ${customStart.slice(5)}` : PERIOD_LABEL[p]} sortCol={sortCol === "ret" ? activeSort : sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-period" />
                  </th>
                ))}
                <th className="text-right"><SortBtn col="vs" label={`vs bench ${PERIOD_LABEL[activeSort]}`} sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-vs" /></th>
                <th className="text-right"><SortBtn col="breadth" label="Up %" sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-breadth" /></th>
                <th className="text-right"><SortBtn col="spread" label="Spread" sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-spread" /></th>
                <th className="text-right"><SortBtn col="z" label="Move z" sortCol={sortCol} sortDir={sortDir} onSort={clickSort} hintId="bp-col-movez" /></th>
                <th className="text-left"><Hinted id="bp-col-top" span><span>Top 5 ({PERIOD_LABEL[activeSort]})</span></Hinted></th>
                <th className="text-left"><Hinted id="bp-col-worst" span><span>Worst 5 ({PERIOD_LABEL[activeSort]})</span></Hinted></th>
                <th />
              </tr>
              <tr className="text-[10px] [&>td]:px-1.5 [&>td]:py-0.5 border-b border-border/40" data-testid="bp-bench-row">
                <td />
                <td className="text-left italic">{benchLabel}</td>
                <td />
                {periods.map((p) => <td key={p} className={`text-right font-mono ${tone(benchRets[p])}`}>{fmtPct(benchRets[p])}</td>)}
                <td colSpan={7} />
              </tr>
            </thead>
            <tbody>
              {bySet.map(([set, list]) => {
                const gk = `set:${set}`;
                const collapsed = groups.isCollapsed(gk);
                return (
                  <Fragment key={set}>
                    <tr className="bg-accent/50 border-b border-border/40 cursor-pointer hover:bg-accent/70" onClick={() => groups.toggle(gk)} data-testid={`bp-group-${set.replace(/\s+/g, "-")}`}>
                      <td colSpan={colCount} className="px-2 py-1">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          {set === MINE ? "My baskets" : AUTO_BASKET_GROUP_LABELS[set] ?? set}
                          <span className="font-normal text-muted-foreground">({list.length})</span>
                        </span>
                      </td>
                    </tr>
                    {!collapsed && sortRows(list).map((r) => (
                      <Fragment key={r.b.id}>
                        <BasketRow
                          r={r} periods={periods} activeSort={activeSort} scale={scale} nameOf={nameOf}
                          expanded={expanded === r.b.id}
                          onToggle={() => setExpanded((e) => (e === r.b.id ? null : r.b.id))}
                        />
                        {expanded === r.b.id && (
                          <tr data-testid={`bp-detail-${r.b.id}`}>
                            <td colSpan={colCount} className="p-0 border-b border-border/40 bg-card/30">
                              <MemberTable
                                b={r.b} periods={periods} activeSort={activeSort} asOfDay={asOfDay} customStart={cs}
                                basketRets={r.rets} summary={r.summary} memberRet={memberRet} memberSeries={memberSeries}
                                nameOf={nameOf} metric={metric} setMetric={setMetric}
                                grouping={{ ...memberGroup, tax, rows: memberRows }}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </Fragment>
                );
              })}
              {!rows.length && (
                <tr><td colSpan={colCount} className="px-3 py-8 text-center text-muted-foreground">
                  {loading ? "Loading…" : shown.length ? "No prices yet." : "No baskets match. Turn on a basket set above."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function SortBtn({ col, label, sortCol, sortDir, onSort, hintId }: { col: string; label: string; sortCol: string; sortDir: "asc" | "desc"; onSort: (c: string) => void; hintId: string }) {
  const on = sortCol === col;
  return (
    <Hinted id={hintId}><button type="button" onClick={() => onSort(col)} className={`hover:text-foreground ${on ? "text-foreground font-semibold" : ""}`} data-testid={`bp-sort-${col}`}>
      {label}{on ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
    </button></Hinted>
  );
}

// ── One basket row ──────────────────────────────────────────────────────────

function BasketRow({ r, periods, activeSort, scale, nameOf, expanded, onToggle }: {
  r: Row; periods: PeriodKey[]; activeSort: PeriodKey; scale: Record<PeriodKey, number>; nameOf: Map<string, string>; expanded: boolean; onToggle: () => void;
}) {
  const s = r.summary;
  return (
    <tr className={`border-b border-border/20 hover:bg-accent/20 ${r.noData ? "opacity-50" : ""}`} data-testid={`bp-row-${r.b.id}`}>
      <td className="px-1 py-1">
        <Hinted id="bp-expand"><button type="button" onClick={onToggle} className="text-muted-foreground hover:text-foreground" aria-label={`${expanded ? "Hide" : "Show"} members of ${r.b.name}`} data-testid={`bp-expand-${r.b.id}`}>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button></Hinted>
      </td>
      <td className="px-1.5 py-1 whitespace-nowrap max-w-[260px] truncate" title={r.b.name}>
        <button type="button" onClick={onToggle} className="hover:underline text-left">{shortName(r.b)}</button>
      </td>
      <td className="px-1.5 py-1 text-right font-mono text-muted-foreground" title={`${s.priced} of ${r.b.tickers.length} with prices for ${PERIOD_LABEL[activeSort]}`}>{r.b.tickers.length}</td>
      {periods.map((p) => (
        <td key={p} className={`px-1.5 py-1 text-right font-mono ${tone(r.rets[p])} ${p === activeSort ? "font-semibold" : ""}`} style={heat(r.rets[p], scale[p])} data-testid={`bp-ret-${r.b.id}-${p}`}>
          {fmtPct(r.rets[p])}
        </td>
      ))}
      <td className={`px-1.5 py-1 text-right font-mono ${tone(r.vsBench)}`} data-testid={`bp-vs-${r.b.id}`}>{fmtPct(r.vsBench)}</td>
      <td className="px-1.5 py-1 text-right font-mono" data-testid={`bp-breadth-${r.b.id}`}>{Number.isFinite(s.breadth) ? `${Math.round(s.breadth * 100)}%` : "—"}</td>
      <td className="px-1.5 py-1 text-right font-mono text-muted-foreground" data-testid={`bp-spread-${r.b.id}`}>{Number.isFinite(s.spread) ? `${(s.spread * 100).toFixed(1)}` : "—"}</td>
      <td className={`px-1.5 py-1 text-right font-mono ${zTone(r.moveZ)}`} data-testid={`bp-movez-${r.b.id}`}>{fmtZ(r.moveZ)}</td>
      <td className="px-1.5 py-1"><Chips list={s.top} nameOf={nameOf} testId={`bp-top-${r.b.id}`} basketRet={r.rets[activeSort]} /></td>
      <td className="px-1.5 py-1"><Chips list={s.worst} nameOf={nameOf} testId={`bp-worst-${r.b.id}`} basketRet={r.rets[activeSort]} /></td>
      <td className="px-1 py-1 whitespace-nowrap"><OpenInChartsButton ticker={`BASKET:${r.b.id}`} source="Basket Performance" testId={`bp-chart-${r.b.id}`} /><BreadthLinkButton universe={`basket:${r.b.id}`} label={r.b.name.replace(/^Auto [^:]+:\s*/, "")} className="ml-1 align-middle" testId={`bp-breadth-link-${r.b.id}`} /></td>
    </tr>
  );
}

function Chips({ list, nameOf, testId, basketRet }: { list: { t: string; ret: number }[]; nameOf: Map<string, string>; testId: string; basketRet: number }) {
  if (!list.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1" data-testid={testId}>
      {list.map((m) => <MemberChip key={m.t} m={m} name={nameOf.get(m.t) ?? ""} basketRet={basketRet} />)}
    </div>
  );
}

function MemberChip({ m, name, basketRet }: { m: { t: string; ret: number }; name: string; basketRet: number }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded border border-border/50 hover:bg-accent font-mono text-[10px] whitespace-nowrap" title={name}>
          <span className="font-semibold">{m.t}</span>
          <span className={tone(m.ret)}>{fmtPct(m.ret, 0)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2 text-[11px] space-y-1" align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
        <div><span className="font-mono font-semibold">{m.t}</span> <span className="text-muted-foreground">{name}</span></div>
        <div>Return <span className={tone(m.ret)}>{fmtPct(m.ret)}</span> · vs basket <span className={tone(m.ret - basketRet)}>{fmtPct(m.ret - basketRet)}</span></div>
        <div className="flex items-center gap-1 pt-1"><OpenInChartsButton ticker={m.t} source="Basket Performance" /> <span>Chart {m.t}</span></div>
      </PopoverContent>
    </Popover>
  );
}

// ── Members of one basket ───────────────────────────────────────────────────

function MemberTable(props: {
  b: Basket; periods: PeriodKey[]; activeSort: PeriodKey; asOfDay: number; customStart?: number;
  basketRets: Record<PeriodKey, number>; summary: BasketSummary;
  memberRet: (t: string, p: PeriodKey) => number; memberSeries: (t: string) => Series | null;
  nameOf: Map<string, string>; metric: string; setMetric: (m: string) => void;
  grouping: MemberGrouping;
}) {
  const { b, periods, activeSort, asOfDay, basketRets, summary, memberRet, memberSeries, nameOf, metric, grouping } = props;
  const tickers = useMemo(() => [...new Set(b.tickers.map((t) => t.toUpperCase()))], [b.tickers]);
  // Valuation on the page's as-of day: value, z vs basket peers, percentile vs own last 5 years.
  const asOfIso = asOfDay === asOfDay ? dayToIso(asOfDay) : undefined;
  const [val, setVal] = useState<{ metric: string; v: Map<string, number>; pct: Map<string, number> } | null>(null);
  useEffect(() => {
    let alive = true;
    setVal(null);
    (async () => {
      const [rows, trail] = await Promise.all([
        getMultiMetricForAllTickers([metric], asOfIso).catch(() => [] as any[]),
        getMetricTrailingForTickers(tickers, metric, 1260, asOfIso).catch(() => ({} as Record<string, MetricTrail>)),
      ]);
      if (!alive) return;
      const v = new Map<string, number>();
      for (const r of rows) {
        const x = r.values?.[metric];
        if (tickers.includes(String(r.ticker).toUpperCase()) && typeof x === "number" && Number.isFinite(x)) v.set(String(r.ticker).toUpperCase(), x);
      }
      const pct = new Map<string, number>();
      for (const t of tickers) {
        const h = trail[t]?.values ?? [];
        const x = v.get(t);
        if (x !== undefined) pct.set(t, percentileOf(x, h));
      }
      setVal({ metric, v, pct });
    })();
    return () => { alive = false; };
  }, [tickers, metric, asOfIso]);
  const valZ = useMemo(() => {
    const m = new Map<string, number>();
    if (!val) return m;
    const zs = zScores(tickers.map((t) => val.v.get(t) ?? NaN));
    tickers.forEach((t, i) => m.set(t, zs[i]));
    return m;
  }, [val, tickers]);

  const [sortCol, setSortCol] = useState<string>(activeSort);
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const rows = useMemo(() => {
    const get = (t: string): number | string => {
      if (sortCol === "t") return t;
      if (sortCol === "z") return summary.z.get(t) ?? NaN;
      if (sortCol === "x") return memberRet(t, activeSort) - basketRets[activeSort];
      if (sortCol === "val") return val?.v.get(t) ?? NaN;
      if (sortCol === "valz") return valZ.get(t) ?? NaN;
      if (sortCol === "pct") return val?.pct.get(t) ?? NaN;
      return memberRet(t, sortCol as PeriodKey);
    };
    return [...tickers].sort((a, c) => {
      const x = get(a), y = get(c);
      if (typeof x === "string" || typeof y === "string") return (dir === "asc" ? 1 : -1) * String(x).localeCompare(String(y));
      const fx = Number.isFinite(x), fy = Number.isFinite(y);
      if (!fx || !fy) return fx === fy ? 0 : fx ? -1 : 1;
      return dir === "asc" ? (x as number) - (y as number) : (y as number) - (x as number);
    });
  }, [tickers, sortCol, dir, memberRet, summary, activeSort, basketRets, val, valZ]);

  // Group by: members in the table's order under classification headers. Each
  // header averages its members' returns (equal weight); sorting by a period or
  // vs basket orders the groups by that average.
  const { groupLevels, groups } = grouping;
  const tree = useMemo<GroupNode<string>[] | null>(() => {
    if (groupLevels.length === 0) return null;
    const orderBy = (periods as string[]).includes(sortCol) ? sortCol : sortCol === "x" ? activeSort : null;
    const sums: Record<string, (t: string) => number | null> = {};
    for (const p of periods) sums[p] = (t) => { const x = memberRet(t, p); return Number.isFinite(x) ? x : null; };
    return buildClassGroups(rows, groupLevels, {
      get: memberValueGetter(grouping.rows),
      sums,
      order: orderBy ? { sum: orderBy, dir, stat: "mean" } : undefined,
    });
  }, [rows, groupLevels, grouping.rows, periods, memberRet, sortCol, dir, activeSort]);
  const draw = useMemo(() => (tree ? flattenGroups(tree, (k) => groups.isCollapsed(basketGroupKey(b.id, k))) : null), [tree, groups, b.id]);
  const groupKeys = useMemo(() => (tree ? allGroupKeys(tree).map((k) => basketGroupKey(b.id, k)) : []), [tree, b.id]);
  const allFolded = groups.allCollapsed(groupKeys);
  const meanOf = (n: GroupNode<string>, p: PeriodKey) => { const s = n.sums[p]; return s && s.known > 0 ? s.total / s.known : NaN; };

  const memberRow = (t: string, depth: number) => {
    const ex = memberRet(t, activeSort) - basketRets[activeSort];
    const z = summary.z.get(t) ?? NaN;
    const v = val?.v.get(t);
    const vz = valZ.get(t) ?? NaN;
    const pct = val?.pct.get(t) ?? NaN;
    return (
      <tr key={t} className="border-b border-border/20" data-testid={`bp-member-${b.id}-${t}`} data-depth={depth}>
        <td className="px-1.5 py-1 whitespace-nowrap" style={depth ? { paddingLeft: 6 + depth * 14 } : undefined}>
          <span className="font-mono font-semibold">{t}</span>
          <OpenInChartsButton ticker={t} source="Basket Performance" className="ml-1" />
          <ValuationRowMark ticker={t} metrics={[metric]} />
          <span className="ml-1 text-muted-foreground truncate">{nameOf.get(t) ?? ""}</span>
        </td>
        {periods.map((p) => { const x = memberRet(t, p); return <td key={p} className={`px-1.5 py-1 text-right font-mono ${tone(x)}`} data-testid={`bp-mret-${t}-${p}`}>{fmtPct(x)}</td>; })}
        <td className={`px-1.5 py-1 text-right font-mono ${tone(ex)}`}>{fmtPct(ex)}</td>
        <td className={`px-1.5 py-1 text-right font-mono ${zTone(z)}`} data-testid={`bp-mz-${t}`}>{fmtZ(z)}</td>
        <td className="px-1.5 py-1 text-right font-mono">{v === undefined ? (val ? "—" : "…") : v.toFixed(1)}</td>
        <td className={`px-1.5 py-1 text-right font-mono ${Number.isFinite(vz) ? (vz <= -1 ? "text-emerald-700 dark:text-emerald-400" : vz >= 1 ? "text-rose-700 dark:text-rose-400" : "") : "text-muted-foreground"}`}
          title={Number.isFinite(vz) ? (vz < 0 ? "Cheaper than its basket peers (lower multiple)" : "Richer than its basket peers") : ""}>{fmtZ(vz)}</td>
        <td className="px-1.5 py-1 text-right font-mono text-muted-foreground">{Number.isFinite(pct) ? `${Math.round(pct * 100)}%` : "—"}</td>
        <td className="px-1.5 py-1"><Spark s={memberSeries(t)} asOfDay={asOfDay} /></td>
      </tr>
    );
  };
  const groupRow = (n: GroupNode<string>, depth: number) => {
    const key = basketGroupKey(b.id, n.key);
    const folded = groups.isCollapsed(key);
    const ex = meanOf(n, activeSort) - basketRets[activeSort];
    const path = n.levels.map((lv, j) => `${grouping.tax.label(lv)}: ${n.values[j]}`).join(" › ");
    return (
      <tr key={`g${n.key}`} className="bg-accent/40 border-b border-border/30 cursor-pointer hover:bg-accent/60" onClick={() => groups.toggle(key)}
        data-testid="bp-grouprow" data-basket={b.id} data-group-key={n.key} data-depth={depth} data-count={n.count} data-collapsed={folded ? "true" : "false"}>
        <td className="px-1.5 py-1 whitespace-nowrap" style={{ paddingLeft: 6 + depth * 14 }} title={`${path}\n${n.count} member${n.count === 1 ? "" : "s"}. Returns: the members' average, each counting the same.`}>
          <Hinted id="bp-grouprow" span><span className="inline-flex items-center gap-1 font-semibold">
            {folded ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span data-testid="bp-grouprow-name">{n.trail.join(" › ")}</span>
            <span className="font-normal text-muted-foreground" data-testid="bp-grouprow-count">· {n.count}</span>
          </span></Hinted>
        </td>
        {periods.map((p) => {
          const m = meanOf(n, p);
          const s = n.sums[p];
          return (
            <td key={p} className={`px-1.5 py-1 text-right font-mono ${tone(m)}`} data-testid={`bp-grouprow-ret-${p}`} data-value={Number.isFinite(m) ? m : undefined}
              title={s ? `Average of ${s.known} of ${n.count} members with a price` : undefined}>{fmtPct(m)}</td>
          );
        })}
        <td className={`px-1.5 py-1 text-right font-mono ${tone(ex)}`} data-testid="bp-grouprow-vs" data-value={Number.isFinite(ex) ? ex : undefined}>{fmtPct(ex)}</td>
        <td colSpan={5} />
      </tr>
    );
  };

  const head = (col: string, label: string, { hintId: hint }: { hintId: string }, right = true) => (
    <th className={`px-1.5 py-1 font-normal whitespace-nowrap ${right ? "text-right" : "text-left"}`}>
      <Hinted id={hint}><button type="button" className={`hover:text-foreground ${sortCol === col ? "text-foreground font-semibold" : ""}`}
        onClick={() => { if (sortCol === col) setDir((d) => (d === "asc" ? "desc" : "asc")); else { setSortCol(col); setDir(col === "t" ? "asc" : "desc"); } }}
        data-testid={`bp-msort-${col}`}>{label}{sortCol === col ? (dir === "asc" ? " ▲" : " ▼") : ""}</button></Hinted>
    </th>
  );
  return (
    <div className="p-2 space-y-1.5" data-testid={`bp-members-${b.id}`}>
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        <span className="font-semibold">{b.name}</span>
        <span className="text-muted-foreground">{tickers.length} names · weighting {b.weighting.replace("_", " ")}</span>
        <span className="ml-auto text-muted-foreground">Valuation</span>
        <MetricPicker value={metric} onChange={props.setMetric} symbols={tickers} testId="bp-metric" triggerClassName="h-6 min-w-[150px] font-mono text-[11px]" />
        <ValuationAsOfChip metrics={[metric]} tickers={tickers} asOf={asOfIso} testId="bp-asof-chip" />
        <Hinted id="bp-open-ranking"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" data-testid="bp-open-ranking"
          onClick={() => {
            // Ranking's basket scope reads this key when it mounts (components/BasketScopeSelect).
            try { localStorage.setItem("reit-viz:basket-scope:ranking", b.id); } catch { /* ignore */ }
            window.location.hash = "#/ranking";
          }}>
          Open on Ranking
        </Button></Hinted>
      </div>
      <GroupByBar
        prefix="bp"
        levels={grouping.tax.keys.map((k) => ({ key: k, label: grouping.tax.label(k) }))}
        groupBy={grouping.groupBy}
        onGroupBy={grouping.setGroupBy}
        nested={grouping.groupNested}
        onNested={grouping.setGroupNested}
        atTopLevel={grouping.atTopLevel}
        groupCount={tree ? groupKeys.length : null}
        nameCount={tickers.length}
        allCollapsed={allFolded}
        onToggleAll={() => (allFolded ? groups.expand(groupKeys) : groups.collapse(groupKeys))}
        hint={BASKET_PERF_HINTS["bp-group-by"]}
        className="rounded border"
      />
      <div className="overflow-auto max-h-[50vh]">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-card text-muted-foreground">
            <tr>
              {head("t", "Ticker", { hintId: "bp-mcol-ticker" }, false)}
              {periods.map((p) => <Fragment key={p}>{head(p, p === "custom" ? "Custom" : PERIOD_LABEL[p], { hintId: "bp-mcol-period" })}</Fragment>)}
              {head("x", `vs basket ${PERIOD_LABEL[activeSort]}`, { hintId: "bp-mcol-excess" })}
              {head("z", "z in basket", { hintId: "bp-mcol-z" })}
              {head("val", metric, { hintId: "bp-mcol-val" })}
              {head("valz", "vs peers z", { hintId: "bp-mcol-valz" })}
              {head("pct", "%ile own 5y", { hintId: "bp-mcol-pct" })}
              <th className="px-1.5 py-1 font-normal text-left"><Hinted id="bp-mcol-spark" span><span>3M</span></Hinted></th>
            </tr>
          </thead>
          <tbody>
            {draw
              ? draw.map((it) => (it.kind === "group" ? groupRow(it.node, it.depth) : memberRow(it.row, it.depth)))
              : rows.map((t) => memberRow(t, 0))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A tiny 3-month close line. */
/** Group by state from the page (useClassGroupBy) with the taxonomy and member rows. */
type MemberGrouping = ReturnType<typeof useClassGroupBy> & { tax: ClassTaxonomy; rows: Map<string, Record<string, unknown>> };

function Spark({ s, asOfDay }: { s: Series | null; asOfDay: number }) {
  if (!s || !(asOfDay === asOfDay)) return null;
  const from = periodStartDay("3M", asOfDay);
  const pts: number[] = [];
  for (let i = 0; i < s.days.length; i++) if (s.days[i] >= from && s.days[i] <= asOfDay && s.values[i] > 0) pts.push(s.values[i]);
  if (pts.length < 2) return null;
  const lo = Math.min(...pts), hi = Math.max(...pts), w = 80, h = 18;
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${hi === lo ? h / 2 : h - ((v - lo) / (hi - lo)) * h}`).join(" ");
  const up = pts[pts.length - 1] >= pts[0];
  return <svg width={w} height={h} className="block"><polyline points={d} fill="none" strokeWidth="1.2" className={up ? "stroke-emerald-500" : "stroke-rose-500"} /></svg>;
}
