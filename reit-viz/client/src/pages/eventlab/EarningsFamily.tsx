// Event Lab — Earnings family: "how has this name moved after a print like
// this one?" (docs/earnings-reaction-plan.md §4). Two views over
// lib/earningsReaction:
//   Playbook — one name: its latest print (or any past one), a band around
//              the reaction (± pp, run-up / drift / surprise filters), matched
//              prints with 7/14/20-day forward stats vs. two baselines, the
//              average path with the current print overlaid, peer pooling.
//   Screen   — who reported in the last N trading days (or reports in the
//              next N days), each with the conditional history at the primary
//              horizon and a Follow / Fade / Noise verdict; nightly alert.
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { EarningsMomentumPanel } from "@/components/EarningsMomentumPanel";
import { PairEarningsPanel } from "@/components/PairEarningsPanel";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import ClassificationFilters, { emptyClassFilters, serializeClassFilters, deserializeClassFilters, applyClassFilters, type ClassFilters } from "@/components/ClassificationFilters";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupScopeSlot } from "@/components/GroupScopeSlot";
import { basketOutsiders, basketSymbolOf } from "@/lib/basketMembers";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import { fsHead, type FsCtx } from "@/lib/forwardStatsColumns";
import { earnHead, fwdHead, type EarnColCtx } from "@/lib/earningsColumns";
import type { Hint } from "@/lib/hints/types";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useWorkspaceState } from "@/lib/workspaceState";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { apiRequest } from "@/lib/queryClient";
import { AddPairControl } from "@/components/AddPairControl";
import { usePairSet } from "@/lib/usePairSet";
import { splitPairKey } from "@/lib/wallPairs";
import { pairToCharts } from "@/lib/pairToCharts";
import { Play, Loader2, LineChart as LineChartIcon } from "lucide-react";
import {
  EARNINGS_HORIZONS, RUNUP_WINDOWS, SURPRISE_METRICS, REPORTED_SURPRISE_METRICS, REPORTED_SURPRISE_KIND_LABEL, SURPRISE_BARS, DEFAULT_SURPRISE, surpriseKey, surpriseLabel, loadPrintEvents, matchPrints, summarizePrints, verdictFor, screenRowStats, reactionBand, VERDICT_LABEL,
  measureKey, metricChangeAt, measureVerdict,
  type SurpriseBasis, type SurpriseConfig, type MeasureCfg,
  type LoadedPrints, type PrintEvent, type MatchFilter, type RunUpBars, type Verdict,
} from "@/lib/earningsReaction";
import "@/lib/hints/earningsReaction"; // registers the earnings-measure-* hints
import { Hinted } from "@/components/Hinted";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView, fmtChange, upVerb, PRICE_VIEW, type MetricView } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import { getMetricSeriesForTickers } from "@/lib/dataService";
import { PRICE_ONLY_NOTE } from "@/lib/earningsColumns";
import { onDataCleared } from "@/lib/dataCaches";

// Playbook stats table headers (lib/forwardStatsColumns): rows are horizons in trading days.
const EARN_FS_CTX: FsCtx = { counted: "matched prints with this horizon available", from: "the reaction close" };

type View = "playbook" | "screen";
type Pool = "off" | "subsector" | "sector" | "scope";
type Surprise = "any" | "beat" | "miss";

const HORIZON_CHOICES = [5, 7, 10, 14, 20, 30, 60];
const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const num = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const hit = (p: number | null | undefined) => (p == null || !Number.isFinite(p) ? "—" : `${(p * 100).toFixed(0)}%`);
const signCls = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-chart-2" : v < 0 ? "text-destructive" : "");
const verdictCls = (v: Verdict) => (v === "follow" ? "bg-chart-2/15 text-chart-2" : v === "fade" ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground");
const etToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const selectCls = "bg-background border border-border rounded px-1.5 py-1 text-xs";
const inputCls = "bg-background border border-border rounded px-1.5 py-1 text-xs w-16";
const lbl = "text-[9px] uppercase text-muted-foreground tracking-wider";

interface Settings {
  band: number;
  years: number;
  primaryH: number;
  minN: number;
  runUpOn: boolean; runUpBars: RunUpBars; runUpLo: number; runUpHi: number;
  driftOn: boolean; driftBars: number; driftLo: number; driftHi: number;
  surprise: Surprise;
  /** Surprise basis: Street FY1 revision on the workbook consensus (metric + bars) or FMP's GAAP EPS beat. */
  surpriseBasis: SurpriseBasis; surpriseMetric: string; surpriseBars: number;
  /** With a surprise sign: only prints with |surprise| ≥ this many %. */
  surpriseMin: number;
  pool: Pool;
  lastDays: number;
  upcoming: boolean;
  asOf: string;
  /** Pair screen: rows on leg A's prints, or on either leg's (reporter always on top). */
  pairPrints: "a" | "either";
}
const DEFAULTS: Settings = {
  band: 2, years: 0, primaryH: 14, minN: 10,
  runUpOn: false, runUpBars: 10, runUpLo: 3, runUpHi: 100,
  driftOn: false, driftBars: 5, driftLo: -100, driftHi: -2,
  surprise: "any", surpriseBasis: DEFAULT_SURPRISE.basis, surpriseMetric: DEFAULT_SURPRISE.metric, surpriseBars: DEFAULT_SURPRISE.bars, surpriseMin: 0,
  pool: "off", lastDays: 5, upcoming: false, asOf: "", pairPrints: "a",
};
const surpriseCfgOf = (s: Settings): SurpriseConfig => ({ basis: s.surpriseBasis, metric: s.surpriseMetric, bars: s.surpriseBars });

function buildFilter(s: Settings, reactionRet: number, excludeDate: string | null, requireHorizon: number): MatchFilter {
  return {
    reaction: reactionBand(reactionRet, s.band),
    runUp: s.runUpOn ? { bars: s.runUpBars, lo: s.runUpLo, hi: s.runUpHi } : null,
    drift: s.driftOn ? { bars: s.driftBars, lo: s.driftLo, hi: s.driftHi } : null,
    surprise: s.surprise,
    surpriseMin: s.surpriseMin,
    years: s.years,
    excludeDate: excludeDate ?? undefined,
    requireHorizon,
  };
}

/** Peers of a ticker for pooling. */
function peersOf(t: TickerMeta | undefined, all: TickerMeta[], pool: Pool, scope: TickerMeta[]): string[] {
  if (!t || pool === "off") return [];
  if (pool === "scope") return scope.map((x) => x.ticker).filter((x) => x !== t.ticker);
  const key = pool === "subsector" ? "subsector" : "sector";
  const v = (t as any)[key];
  if (!v) return [];
  return all.filter((x) => x.ticker !== t.ticker && (x as any)[key] === v).map((x) => x.ticker);
}

/** Load many names' prints with bounded concurrency (cached per ticker + asOf + surprise basis). */
const loadCache = new Map<string, Promise<LoadedPrints | null>>();
onDataCleared(() => loadCache.clear());
const LOAD_CACHE_MAX = 600;
/** Cache key of one load; a metric measure adds a suffix, so price keys are unchanged. */
const loadKey = (ticker: string, asOf: string, surprise: SurpriseConfig, relativeTo?: string, measure?: MeasureCfg | null): string => {
  const mk = relativeTo ? "" : measureKey(measure);
  return `${ticker}|${relativeTo ?? ""}|${asOf}|${surpriseKey(surprise)}${mk ? `|m:${mk}` : ""}`;
};
function loadCached(ticker: string, asOf: string, surprise: SurpriseConfig, relativeTo?: string, measure?: MeasureCfg | null): Promise<LoadedPrints | null> {
  const k = loadKey(ticker, asOf, surprise, relativeTo, measure);
  let p = loadCache.get(k);
  if (!p) {
    const m = relativeTo || !measureKey(measure) ? null : measure!;
    p = loadPrintEvents(ticker, { asOf: asOf || undefined, surprise, relativeTo, ...(m ? { measure: m } : {}) }).catch(() => null);
    loadCache.set(k, p);
    // A large group must not pin every name's history for the session.
    if (loadCache.size > LOAD_CACHE_MAX) loadCache.delete(loadCache.keys().next().value as string);
  }
  return p;
}
/** A screen subject: a name, or a pair keyed "A/B" with A's prints on the A ÷ B ratio. */
interface LoadSubject { ticker: string; legA?: string; legB?: string; priceOnly?: boolean }
async function loadMany(tickers: LoadSubject[], asOf: string, surprise: SurpriseConfig, onProgress?: (done: number, total: number) => void, cancel?: { current: boolean }, measure?: MeasureCfg | null): Promise<Map<string, LoadedPrints>> {
  const out = new Map<string, LoadedPrints>();
  const basisOf = (t: LoadSubject) => (t.priceOnly && surprise.basis !== "fmp" ? { ...surprise, basis: "fmp" as const } : surprise);
  // A metric measure: price-only names (no workbook record) and pair ratios have no metric
  // and are left out, never measured on price. The metric is BATCH-loaded for every name
  // not already cached (one request), never fetched name by name.
  const mk = measureKey(measure);
  if (mk) tickers = tickers.filter((t) => !t.priceOnly && !t.legB);
  const pts = new Map<string, ReadonlyArray<{ time: string; value: number }>>();
  if (mk && tickers.length) {
    const need = tickers.filter((t) => !loadCache.has(loadKey(t.ticker, asOf, basisOf(t), undefined, measure)));
    if (need.length) {
      const b = await getMetricSeriesForTickers(need.map((t) => t.ticker), [measure!.metric]).catch(() => ({} as Record<string, Record<string, Array<{ time: string; value: number }>>>));
      for (const t of need) pts.set(t.ticker, Object.values(b[t.ticker] ?? {})[0] ?? []);
    }
  }
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < tickers.length && !cancel?.current) {
      const t = tickers[next++];
      // The workbook bases need uploaded data; a price-only name has FMP's beat or nothing.
      const basis = basisOf(t);
      const L = await loadCached(t.legA ?? t.ticker, asOf, basis, t.legB, mk ? { ...measure!, pts: pts.get(t.ticker) ?? null } : null);
      if (L) out.set(t.ticker, L);
      done++; onProgress?.(done, tickers.length);
    }
  }));
  return out;
}

interface ScreenRow {
  ticker: string; legA?: string; legB?: string; name: string; group: string;
  reportDate: string; timing: string; reactionDate: string;
  reactionRet: number; gapRet: number | null; runUp10: number | null; driftSoFar: number | null; barsSince: number;
  surprisePct: number | null; surpriseBars: number | null; surpriseKind?: string | null;
  n: number; pooled: boolean; median: number | null; pUp: number | null; edge: number | null; verdict: Verdict;
  upcoming?: boolean; nextPrintDate?: string | null;
}

export default function EarningsFamily({ initialTicker }: { initialTicker?: string }) {
  const { data: allTickers = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const { universeTickers } = useUniverse();
  const universeNarrowed = useMemo(() => (universeTickers ? allTickers.filter((t: any) => universeTickers.has(t.ticker)) : allTickers), [allTickers, universeTickers]);
  const [view, setView] = useState<View>("playbook");
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }));
  const sCfg = useMemo(() => surpriseCfgOf(settings), [settings.surpriseBasis, settings.surpriseMetric, settings.surpriseBars]);
  const sKey = surpriseKey(sCfg);
  const sLabel = surpriseLabel(sCfg);
  // Measure (docs/metric-expansion-partial-plan.md P1): price by default. Saved only off price.
  const [mMetric, setMMetric] = useState("close");
  const [mChange, setMChange] = useState<ChangeMode | undefined>(undefined);
  const mView = useMemo(() => metricView(mMetric, mChange), [mMetric, mChange]);
  const mCfg = useMemo<MeasureCfg | null>(() => (mView.isPrice ? null : { metric: mView.metric, mode: mView.mode }), [mView]);
  const mKey = measureKey(mCfg);

  // ── Scope (Screen view + "scope" pooling) ──
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const geo = useGeoFilter(universeNarrowed, "earnings-geo");
  const basketScope = useBasketScope("reit-viz:basket-scope:earnings-reaction");
  const scopedWorkbook = useMemo(
    () => geo.filterByGeo(applyClassFilters(universeNarrowed as any[], classFilters, search, manualTickers)).filter((t: TickerMeta) => basketScope.inScope(t.ticker)) as TickerMeta[],
    [universeNarrowed, classFilters, search, manualTickers, geo.filterByGeo, basketScope.members],
  );
  // Global group: price-only names carry their listing and read prints from FMP.
  const group = useGroupScope(universeNarrowed as any[], "earnings");
  const { hydrate: hydrateGroup } = group;
  const liveScoped = useMemo(() => {
    if (group.source !== "global") {
      const extra = basketOutsiders(basketScope.members, allTickers as any[]).map((t) => ({ ticker: t, name: t, priceOnly: true }));
      return extra.length ? ([...scopedWorkbook, ...extra] as unknown as TickerMeta[]) : scopedWorkbook;
    }
    const out: any[] = [];
    for (const m of group.members) {
      const sym = basketSymbolOf(m);
      if (sym) out.push({ ...m, ticker: sym, priceOnly: !m.inWorkbook });
    }
    return out as TickerMeta[];
  }, [group.source, group.members, scopedWorkbook, basketScope.members, allTickers]);
  // A template's exact saved list replaces the live definition (lib/universePin).
  // Pool = every workbook name + basket outsiders + the global group's whole pool.
  const universePin = useUniversePin();
  const scopePool = useMemo(() => {
    const out: any[] = [...(allTickers as any[])];
    for (const t of basketOutsiders(basketScope.members, allTickers as any[])) out.push({ ticker: t, name: t, priceOnly: true });
    if (group.source === "global") {
      for (const m of group.pool) {
        const sym = basketSymbolOf(m);
        if (sym) out.push({ ...m, ticker: sym, priceOnly: !m.inWorkbook });
      }
    }
    return out as TickerMeta[];
  }, [allTickers, basketScope.members, group.source, group.pool]);
  const scoped = useMemo(
    () => (universePin.exact ? universePin.pick(scopePool, (t) => t.ticker) : liveScoped),
    [universePin.exact, universePin.pick, scopePool, liveScoped],
  );
  const liveScopedTickers = useMemo(() => liveScoped.map((t) => t.ticker), [liveScoped]);
  const poolTickers = useMemo(() => scopePool.map((t) => t.ticker), [scopePool]);

  // ── Pairs: the Screen's pair set, the Playbook's "relative to" name ──
  const pairSet = usePairSet("event-lab:earnings");
  const { hydrate: hydratePairSet } = pairSet;
  const earnPairs = pairSet.pairs;
  const pairMode = earnPairs.length > 0;
  // The group control lives on the Screen view, so a hand-off must land there.
  useEffect(() => { if (group.source === "global") setView("screen"); }, [group.source]);
  const pairSetAB = useMemo<Array<[string, string]>>(() => {
    const legSet = new Set(pairSet.legs);
    return earnPairs.map((p) => splitPairKey(p, legSet)).filter((ab): ab is [string, string] => !!ab).map((ab) => [ab[0], ab[1]]);
  }, [earnPairs, pairSet.legs]);
  const subjects = useMemo<Array<LoadSubject & { name?: string; subsector?: string }>>(() => {
    if (!pairMode) return scoped as any[];
    const legSet = new Set(pairSet.legs);
    const out: Array<LoadSubject & { name: string; subsector: string }> = [];
    for (const p of earnPairs) {
      const ab = splitPairKey(p, legSet);
      if (!ab) continue;
      out.push({ ticker: p, legA: ab[0], legB: ab[1], name: "Pair ratio", subsector: "Pair" });
      if (settings.pairPrints === "either") out.push({ ticker: `${ab[1]}/${ab[0]}`, legA: ab[1], legB: ab[0], name: "Pair ratio", subsector: "Pair" });
    }
    return out;
  }, [pairMode, scoped, earnPairs, pairSet.legs, settings.pairPrints]);

  // ── Playbook state ──
  const [ticker, setTicker] = useState(initialTicker ?? "");
  const [vsTicker, setVsTicker] = useState("");
  const effVs = vsTicker && vsTicker !== ticker ? vsTicker : "";
  const [loaded, setLoaded] = useState<LoadedPrints | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selectedPrint, setSelectedPrint] = useState<string | null>(null);
  const [live, setLive] = useState<{ last: number; prev: number; asOfTime: string | null } | null>(null);
  const [peerData, setPeerData] = useState<Map<string, LoadedPrints>>(new Map());
  const [peerProgress, setPeerProgress] = useState<[number, number] | null>(null);
  const meta = useMemo(() => allTickers.find((t: any) => t.ticker === ticker), [allTickers, ticker]);
  useEffect(() => { if (!ticker && universeNarrowed.length) setTicker(universeNarrowed[0].ticker); }, [ticker, universeNarrowed]);
  useEffect(() => { if (initialTicker) { setTicker(initialTicker); setView("playbook"); } }, [initialTicker]);

  // Load the name's prints (as-of aware).
  useEffect(() => {
    if (!ticker) return;
    let cancelled = false;
    setLoading(true); setErr(null); setLive(null); setSelectedPrint(null);
    // A measure switch must never leave the old measure's numbers under the new headers.
    const wantKey = effVs ? "" : mKey;
    setLoaded((prev) => (prev && (prev.measure?.key ?? "") !== wantKey ? null : prev));
    loadCached(ticker, settings.asOf, sCfg, effVs || undefined, effVs ? null : mCfg).then((L) => {
      if (cancelled) return;
      setLoaded(L);
      if (!L) setErr(effVs ? `No shared price history for ${ticker} and ${effVs}.` : `No price history for ${ticker}.`);
      else if (!L.events.length) setErr(`No earnings prints found for ${ticker} (workbook dates + FMP).`);
      else if (L.measure && !L.measure.available) setErr(`No ${L.measure.metric} series for ${ticker}: nothing to measure (never falls back to price).`);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [ticker, effVs, settings.asOf, sKey, mKey]);

  // A print after the series end (reported, reaction bar not in the data yet) → live quote.
  useEffect(() => {
    if (!loaded || settings.asOf || !loaded.nextPrintDate || loaded.nextPrintDate > etToday()) { setLive(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const rel = loaded.relativeTo;
        const resp = await apiRequest("POST", "/api/quotes/live", { symbols: rel ? [loaded.ticker, rel] : [loaded.ticker] });
        const data = await resp.json();
        const quote = (sym: string) => (data?.quotes ?? []).find((x: any) => x.symbol === sym);
        const q = quote(loaded.ticker);
        const usable = (x: any) => x && x.last != null && x.previousClose != null && x.previousClose > 0;
        if (cancelled || !usable(q)) return;
        if (!rel) { setLive({ last: q.last, prev: q.previousClose, asOfTime: q.regularMarketTime ?? null }); return; }
        const r = quote(rel);
        if (usable(r) && r.last > 0) setLive({ last: q.last / r.last, prev: q.previousClose / r.previousClose, asOfTime: q.regularMarketTime ?? null });
      } catch { /* history-only */ }
    })();
    return () => { cancelled = true; };
  }, [loaded, settings.asOf]);

  // Peer pooling data.
  // Peers of a ratio are not defined, so relative mode never pools.
  const playPool: Pool = effVs ? "off" : settings.pool;
  const peerTickers = useMemo(() => peersOf(meta, allTickers as TickerMeta[], playPool, scoped), [meta, allTickers, playPool, scoped]);
  useEffect(() => {
    if (!peerTickers.length) { setPeerData(new Map()); setPeerProgress(null); return; }
    const cancel = { current: false };
    setPeerProgress([0, peerTickers.length]);
    // Pooled peers use the same measure (batch-loaded); the analysis drops any peer whose load is another measure's.
    loadMany(peerTickers.map((t) => ({ ticker: t })), settings.asOf, sCfg, (d, t) => setPeerProgress([d, t]), cancel, mCfg).then((m) => { if (!cancel.current) { setPeerData(m); setPeerProgress(null); } });
    return () => { cancel.current = true; };
  }, [peerTickers, settings.asOf, sKey, mKey]);

  // The print under analysis: a selected past print, else the live one, else the latest closed one.
  const current = useMemo(() => {
    if (!loaded) return null;
    if (selectedPrint) { const e = loaded.events.find((x) => x.reportDate === selectedPrint); if (e) return { kind: "past" as const, e, reactionRet: e.reactionRet }; }
    if (live && loaded.nextPrintDate) {
      const c = loaded.closes, n = c.length;
      const ru = (k: number) => (n - 1 - k >= 0 ? (c[n - 1] / c[n - 1 - k] - 1) * 100 : null);
      return { kind: "live" as const, reportDate: loaded.nextPrintDate, reactionRet: (live.last / live.prev - 1) * 100, runUp: { 5: ru(5), 10: ru(10), 20: ru(20) } as Record<RunUpBars, number | null> };
    }
    const e = loaded.events[loaded.events.length - 1];
    return e ? { kind: "past" as const, e, reactionRet: e.reactionRet } : null;
  }, [loaded, selectedPrint, live]);

  const analysis = useMemo(() => {
    if (!loaded || !current) return null;
    const exclude = current.kind === "past" ? current.e.reportDate : null;
    const filter = buildFilter(settings, current.reactionRet, exclude, settings.primaryH);
    const own = matchPrints(loaded.events, filter);
    const ownAll = loaded.events;
    const runKey = loaded.measure?.key ?? "";
    const peerEvents = [...peerData.values()].filter((L) => (L.measure?.key ?? "") === runKey).flatMap((L) => L.events);
    const pooledMatched = playPool !== "off" ? [...own, ...matchPrints(peerEvents, filter)] : own;
    const pooledAll = playPool !== "off" ? [...ownAll, ...peerEvents] : ownAll;
    const usePooled = playPool !== "off";
    const summary = loaded.measure
      ? summarizePrints(usePooled ? pooledMatched : own, usePooled ? pooledAll : ownAll, EARNINGS_HORIZONS, null, loaded.measure)
      : summarizePrints(usePooled ? pooledMatched : own, usePooled ? pooledAll : ownAll, EARNINGS_HORIZONS, { closes: loaded.closes });
    const ownSummary = usePooled ? (loaded.measure ? summarizePrints(own, ownAll, EARNINGS_HORIZONS, null, loaded.measure) : summarizePrints(own, ownAll, EARNINGS_HORIZONS, { closes: loaded.closes })) : summary;
    const st = summary.stats.find((s) => s.horizon === settings.primaryH);
    // Follow / Fade thresholds are price-tuned: hidden on a metric measure.
    const verdict: Verdict = measureVerdict(!!loaded.measure, current.reactionRet, st, settings.minN) ?? "noise";
    return { filter, own, matched: usePooled ? pooledMatched : own, summary, ownSummary, usePooled, verdict, band: filter.reaction! };
  }, [loaded, current, settings, peerData, playPool]);

  // The LOADED data's measure (headers, units, colours): price until a metric load exists.
  const runView: MetricView = useMemo(() => (loaded?.measure ? metricView(loaded.measure.metric, loaded.measure.mode) : PRICE_VIEW), [loaded]);
  const runIsM = !runView.isPrice;

  // Drift so far for a past print = the last known forward return (a metric: its change since the bar before the reaction bar).
  const driftSoFar = (e: PrintEvent, L: LoadedPrints) => {
    const last = L.closes.length - 1;
    const bars = last - e.reactionIdx;
    if (L.measure) { const ret = bars > 0 ? metricChangeAt(L.measure, e.reactionIdx - 1, last) : null; return ret != null ? { ret, bars } : null; }
    return bars > 0 ? { ret: (L.closes[last] / L.closes[e.reactionIdx] - 1) * 100, bars } : null;
  };

  // Chart data: average path + the current print's own path.
  const pathData = useMemo(() => {
    if (!analysis) return [];
    const cur = current?.kind === "past" ? current.e.path : null;
    return analysis.summary.avgPath.map((p) => ({ day: p.day, avg: p.cumret, n: p.n, cur: cur && Number.isFinite(cur[p.day]) ? cur[p.day] : null }));
  }, [analysis, current]);

  // Matched prints table.
  // Headers + hover text: lib/earningsColumns (plain-English plan §D10). Filter labels = headers.
  const runMctx = useMemo(() => (runIsM ? { metric: runView.metric, unit: runView.unit, upVerb: upVerb(runView) } : {}), [runIsM, runView]);
  const mh = (k: string) => earnHead(k, { h: settings.primaryH, sLabel, upcoming: false, ...runMctx });
  const matchedCols = useMemo<FilterColumn<PrintEvent>[]>(() => [
    { key: "ticker", type: "text", label: mh("ticker").filterLabel, get: (r) => r.ticker },
    { key: "reportDate", type: "date", label: mh("matchedReportDate").filterLabel, get: (r) => r.reportDate },
    { key: "timing", type: "cat", label: mh("timing").filterLabel, get: (r) => r.timing + (r.timingInferred ? "*" : "") },
    { key: "reactionRet", type: "num", label: mh("reactionRet").filterLabel, get: (r) => r.reactionRet },
    { key: "gapRet", type: "num", label: mh("gapRet").filterLabel, get: (r) => r.gapRet },
    { key: "runUp10", type: "num", label: mh("runUp10").filterLabel, get: (r) => r.runUp[10] },
    { key: "surprise", type: "num", label: mh("surprise").filterLabel, get: (r) => r.surprisePct },
    ...HORIZON_CHOICES.map((h) => ({ key: `f${h}`, type: "num" as const, label: fwdHead(h, runIsM ? runMctx : null).filterLabel, get: (r: PrintEvent) => r.fwd[h] })),
  ], [sLabel, runMctx]);
  const cfMatched = useColumnFilters(matchedCols, { persistKey: "earnings-matched" });
  const sortMatched = useTableSort<PrintEvent>("reportDate", "desc", "desc", "earnings-matched");
  const matchedRows = useMemo(() => {
    if (!analysis) return [];
    return sortMatched.apply(cfMatched.apply(analysis.matched), (r, k) => {
      if (k === "ticker") return r.ticker;
      if (k === "reportDate") return r.reportDate;
      if (k === "timing") return r.timing;
      if (k === "reactionRet") return r.reactionRet;
      if (k === "gapRet") return r.gapRet;
      if (k === "runUp10") return r.runUp[10];
      if (k === "surprise") return r.surprisePct;
      const m = k.match(/^f(\d+)$/); return m ? r.fwd[Number(m[1])] : null;
    });
  }, [analysis, cfMatched.apply, sortMatched]);

  const printSignal = (e: PrintEvent, d?: number) => ({ date: e.reactionDate, value: e.reactionRet, direction: e.reactionRet >= 0 ? "up" : "down", label: `${e.reactionRet >= 0 ? "▲" : "▼"} ${pct(e.reactionRet, d)}` });
  const chartPrint = (e: PrintEvent) => {
    if (loaded?.relativeTo && e.ticker === loaded.ticker) {
      pairToCharts(e.ticker, loaded.relativeTo, `Earnings ${e.ticker}/${loaded.relativeTo} · print ${e.reportDate} (${e.timing}) reaction ${pct(e.reactionRet)}`, [printSignal(e)]);
      return;
    }
    sendConfigToCharts({
      ticker: e.ticker,
      label: `Earnings ${e.ticker} · print ${e.reportDate} (${e.timing}) reaction ${pct(e.reactionRet)}`,
      source: "research:earnings",
      indicators: [],
      signals: [{ ticker: e.ticker, date: e.reactionDate, direction: e.reactionRet >= 0 ? "up" : "down", type: "earnings", label: `${e.reactionRet >= 0 ? "▲" : "▼"} print ${pct(e.reactionRet, 1)}` }],
    });
  };
  const chartAllMatched = () => {
    if (!analysis || !loaded) return;
    const own = analysis.matched.filter((e) => e.ticker === loaded.ticker);
    if (loaded.relativeTo) {
      pairToCharts(loaded.ticker, loaded.relativeTo, `Earnings ${loaded.ticker}/${loaded.relativeTo} · ${own.length} prints like ${pct(current?.reactionRet ?? 0, 1)}`, own.map((e) => printSignal(e, 1)));
      return;
    }
    if (!own.length) { navigateToTicker(loaded.ticker); return; }
    sendConfigToCharts({
      ticker: loaded.ticker,
      label: `Earnings ${loaded.ticker} · ${own.length} prints like ${pct(current?.reactionRet ?? 0, 1)}`,
      source: "research:earnings",
      indicators: [],
      signals: own.map((e) => ({ ticker: e.ticker, date: e.reactionDate, direction: e.reactionRet >= 0 ? "up" : "down", type: "earnings", label: `${e.reactionRet >= 0 ? "▲" : "▼"} ${pct(e.reactionRet, 1)}` })),
    });
  };

  // ── Screen view ──
  const [rows, setRows] = useState<ScreenRow[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const cancelRef = useRef({ current: false });
  const [lastRunAsOf, setLastRunAsOf] = useState("");
  // The measure the rows were computed on (null = price): headers / units / colours read it,
  // never the live control. A token drops a run that a measure switch has superseded.
  const [rowsMeasure, setRowsMeasure] = useState<{ metric: string; mode?: ChangeMode } | null>(null);
  const [screenNoMetric, setScreenNoMetric] = useState(0);
  const runTokenRef = useRef(0);

  const runScreen = useCallback(async () => {
    if (running || !subjects.length) return;
    cancelRef.current = { current: false };
    const token = ++runTokenRef.current;
    // Pair ratios stay on price, so a pair screen ignores the measure.
    const runM: MeasureCfg | null = pairMode ? null : mCfg;
    setRunning(true); setRows([]); setScreenNoMetric(0); setProgress([0, subjects.length]); setLastRunAsOf(settings.asOf);
    try {
      const poolMode: Pool = pairMode ? "off" : settings.pool;
      const data = await loadMany(subjects, settings.asOf, sCfg, (d, t) => setProgress([d, t]), cancelRef.current, runM);
      if (token !== runTokenRef.current) return;
      let noMetric = 0;
      if (runM) {
        // Names with no series for the metric (or outside the workbook) are left out, never shown on price.
        for (const t of subjects) {
          const L = data.get(t.ticker);
          if (L?.measure && !L.measure.available) { data.delete(t.ticker); noMetric++; }
          else if (!L && t.priceOnly) noMetric++;
        }
      }
      const groupKey = poolMode === "sector" ? "sector" : "subsector";
      const byGroup = new Map<string, PrintEvent[]>();
      if (poolMode !== "off") for (const t of subjects) { const L = data.get(t.ticker); if (!L) continue; const g = poolMode === "scope" ? "*" : String((t as any)[groupKey] ?? ""); byGroup.set(g, [...(byGroup.get(g) ?? []), ...L.events]); }
      const today = etToday();
      const out: ScreenRow[] = [];
      for (const t of subjects) {
        const L = data.get(t.ticker); if (!L || !L.events.length) continue;
        const name = (t as any).name ?? "";
        const group = String((t as any).subsector ?? (t as any).sector ?? "");
        if (settings.upcoming) {
          // Reports in the next N calendar days: show the run-up so far and the history of prints after such a run-up.
          const nd = L.nextPrintDate;
          if (!nd) continue;
          const days = Math.round((new Date(nd).getTime() - new Date(settings.asOf || today).getTime()) / 86400000);
          if (days < 0 || days > settings.lastDays) continue;
          const c = L.closes, n = c.length;
          const ru10 = n - 11 >= 0 ? (c[n - 1] / c[n - 11] - 1) * 100 : null;
          const f: MatchFilter = { runUp: ru10 != null ? { bars: 10, lo: ru10 >= 0 ? Math.max(0, ru10 - settings.band) : ru10 - settings.band, hi: ru10 >= 0 ? ru10 + settings.band : Math.min(0, ru10 + settings.band) } : null, years: settings.years, requireHorizon: settings.primaryH, surprise: "any" };
          const own = matchPrints(L.events, f);
          const g = poolMode === "scope" ? "*" : group;
          // Pooled rows: the all-prints baseline is pooled with the same peers (screenRowStats);
          // no run-up (too little history) → no direction → Noise, not a guessed "down".
          const peerAll = poolMode !== "off" && own.length < settings.minN ? (byGroup.get(g) ?? []).filter((e) => e.ticker !== t.ticker) : [];
          const pool = peerAll.length ? matchPrints(peerAll, f) : [];
          const rs = screenRowStats(own, pool, L.events, peerAll, settings.primaryH, ru10, settings.minN);
          const s = rs.s;
          out.push({ ticker: t.ticker, legA: t.legA, legB: t.legB, name, group, reportDate: nd, timing: "", reactionDate: "", reactionRet: NaN, gapRet: null, runUp10: ru10, driftSoFar: null, barsSince: 0, surprisePct: null, surpriseBars: null,
            n: s?.count ?? 0, pooled: rs.pooled, median: s?.median ?? null, pUp: s?.pUp ?? null, edge: rs.edge,
            verdict: rs.verdict, upcoming: true, nextPrintDate: nd });
          continue;
        }
        const e = L.events[L.events.length - 1];
        const barsSince = L.closes.length - 1 - e.reactionIdx;
        if (barsSince > settings.lastDays) continue;
        const f = buildFilter(settings, e.reactionRet, e.reportDate, settings.primaryH);
        const own = matchPrints(L.events, f);
        const g = poolMode === "scope" ? "*" : group;
        const peerAll = poolMode !== "off" && own.length < settings.minN ? (byGroup.get(g) ?? []).filter((x) => x.ticker !== t.ticker) : [];
        const pool = peerAll.length ? matchPrints(peerAll, f) : [];
        const rs = screenRowStats(own, pool, L.events, peerAll, settings.primaryH, e.reactionRet, settings.minN);
        const s = rs.s;
        const d = driftSoFar(e, L);
        out.push({ ticker: t.ticker, legA: t.legA, legB: t.legB, name, group, reportDate: e.reportDate, timing: e.timing + (e.timingInferred ? "*" : ""), reactionDate: e.reactionDate, reactionRet: e.reactionRet, gapRet: e.gapRet, runUp10: e.runUp[10], driftSoFar: d?.ret ?? null, barsSince,
          surprisePct: e.surprisePct, surpriseBars: e.surpriseBars, surpriseKind: e.surpriseKind ?? null, n: s?.count ?? 0, pooled: rs.pooled, median: s?.median ?? null, pUp: s?.pUp ?? null,
          edge: rs.edge, verdict: rs.verdict });
      }
      if (token !== runTokenRef.current) return;
      // Follow / Fade is price-tuned: a metric run carries no verdict (Noise, and the column is hidden).
      if (runM) for (const r of out) r.verdict = measureVerdict(true, r.reactionRet, undefined) ?? "noise";
      setRows(out);
      setRowsMeasure(runM ? { metric: runM.metric, mode: runM.mode } : null);
      setScreenNoMetric(noMetric);
    } finally { setRunning(false); setProgress(null); }
  }, [running, subjects, pairMode, settings, sCfg, mCfg]);

  /** Measure switch: clear the Screen (and drop an in-flight run) so the old measure's rows
   *  never sit under the new headers; the Playbook reloads by itself. */
  const changeMeasure = useCallback((metric: string, change: ChangeMode | undefined) => {
    setMMetric(metric);
    setMChange(change);
    runTokenRef.current++;
    cancelRef.current.current = true;
    setRows([]); setRowsMeasure(null); setScreenNoMetric(0);
  }, []);

  // Screen headers + hover text: lib/earningsColumns (§D10). Filter labels = headers.
  const scrView: MetricView = useMemo(() => (rowsMeasure ? metricView(rowsMeasure.metric, rowsMeasure.mode) : PRICE_VIEW), [rowsMeasure]);
  const scrIsM = !scrView.isPrice;
  const scrMctx = useMemo(() => (scrIsM ? { metric: scrView.metric, unit: scrView.unit, upVerb: upVerb(scrView) } : {}), [scrIsM, scrView]);
  const sh = (k: string) => earnHead(k, { h: settings.primaryH, sLabel, upcoming: settings.upcoming, ...scrMctx } satisfies EarnColCtx);
  const screenCols = useMemo<FilterColumn<ScreenRow>[]>(() => [
    { key: "ticker", type: "text", label: sh("ticker").filterLabel, get: (r) => r.ticker },
    { key: "name", type: "text", label: sh("name").filterLabel, get: (r) => r.name },
    { key: "group", type: "cat", label: sh("group").filterLabel, get: (r) => r.group },
    { key: "reportDate", type: "date", label: sh("reportDate").filterLabel, get: (r) => r.reportDate },
    { key: "timing", type: "cat", label: sh("timing").filterLabel, get: (r) => r.timing },
    { key: "reactionRet", type: "num", label: sh("reactionRet").filterLabel, get: (r) => (Number.isFinite(r.reactionRet) ? r.reactionRet : null) },
    { key: "gapRet", type: "num", label: sh("gapRet").filterLabel, get: (r) => r.gapRet },
    { key: "runUp10", type: "num", label: sh("runUp10").filterLabel, get: (r) => r.runUp10 },
    { key: "driftSoFar", type: "num", label: sh("driftSoFar").filterLabel, get: (r) => r.driftSoFar },
    { key: "surprisePct", type: "num", label: sh("surprise").filterLabel, get: (r) => r.surprisePct },
    { key: "n", type: "num", label: sh("n").filterLabel, get: (r) => r.n },
    { key: "median", type: "num", label: sh("median").filterLabel, get: (r) => r.median },
    { key: "pUp", type: "num", label: sh("pUp").filterLabel, get: (r) => (r.pUp == null ? null : r.pUp * 100) },
    { key: "edge", type: "num", label: sh("edge").filterLabel, get: (r) => r.edge },
    { key: "verdict", type: "cat", label: sh("verdict").filterLabel, get: (r) => VERDICT_LABEL[r.verdict] },
  ], [sLabel, settings.primaryH, settings.upcoming, scrMctx]);
  const cfScreen = useColumnFilters(screenCols, { persistKey: "earnings-screen" });
  const sortScreen = useTableSort<ScreenRow>("reactionRet", "asc", "desc", "earnings-screen");
  const screenRows = useMemo(() => sortScreen.apply(cfScreen.apply(rows), (r, k) => {
    switch (k) {
      case "ticker": return r.ticker; case "name": return r.name; case "group": return r.group; case "reportDate": return r.reportDate; case "timing": return r.timing;
      case "reactionRet": return Number.isFinite(r.reactionRet) ? r.reactionRet : null; case "gapRet": return r.gapRet; case "runUp10": return r.runUp10; case "driftSoFar": return r.driftSoFar;
      case "surprisePct": return r.surprisePct; case "n": return r.n; case "median": return r.median; case "pUp": return r.pUp; case "edge": return r.edge; case "verdict": return r.verdict === "follow" ? 2 : r.verdict === "fade" ? 1 : 0;
      default: return null;
    }
  }), [rows, cfScreen.apply, sortScreen]);

  // ── Persistence ──
  const serializeWorkspace = useCallback(() => ({
    view, settings, ticker, vsTicker, pairSet: pairSet.state, classFilters: serializeClassFilters(classFilters), search, manualTickers: [...manualTickers], groupScope: group.serialize(),
    geoNations: [...geo.state.nations], geoExchanges: [...geo.state.exchanges], basketId: basketScope.basketId,
    colFiltersMatched: cfMatched.filters, colFiltersScreen: cfScreen.filters,
    universePin: universePin.serialize(),
    // Measure: saved only off price (absent = price, so old snapshots load unchanged).
    ...(mMetric !== "close" ? { metric: mMetric, ...(mChange ? { changeMode: mChange } : {}) } : {}),
  }), [view, settings, ticker, vsTicker, pairSet.state, classFilters, search, manualTickers, group.serialize, geo.state.nations, geo.state.exchanges, basketScope.basketId, cfMatched.filters, cfScreen.filters, universePin.serialize, mMetric, mChange]);
  const restoreWorkspace = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    if (c.view === "playbook" || c.view === "screen") setView(c.view);
    if (c.settings && typeof c.settings === "object") setSettings({ ...DEFAULTS, ...c.settings });
    setMMetric(normalizeMetricParam(c.metric));
    setMChange(parseChangeParam(c.changeMode));
    if (typeof c.ticker === "string" && c.ticker) setTicker(c.ticker);
    if (typeof c.vsTicker === "string") setVsTicker(c.vsTicker);
    if (c.pairSet !== undefined) hydratePairSet(c.pairSet);
    hydrateGroup(c.groupScope);
    if (c.classFilters) setClassFilters(deserializeClassFilters(c.classFilters));
    if (typeof c.search === "string") setSearch(c.search);
    if (Array.isArray(c.manualTickers)) setManualTickers(new Set(c.manualTickers));
    if (Array.isArray(c.geoNations)) geo.setNations(new Set(c.geoNations));
    if (Array.isArray(c.geoExchanges)) geo.setExchanges(new Set(c.geoExchanges));
    if (c.basketId !== undefined) basketScope.setBasketId(String(c.basketId ?? ""));
    if (c.colFiltersMatched !== undefined) cfMatched.setAll(c.colFiltersMatched);
    if (c.colFiltersScreen !== undefined) cfScreen.setAll(c.colFiltersScreen);
    if ("universePin" in c) universePin.hydrate(c.universePin);
  }, [geo.setNations, geo.setExchanges, basketScope.setBasketId, cfMatched.setAll, cfScreen.setAll, hydratePairSet, hydrateGroup, universePin.hydrate]);
  useWorkspaceTab("earnings-reaction", serializeWorkspace, restoreWorkspace);
  // A metric run's rows carry their measure (absent = price), so restored rows keep their own headers.
  const serializeRows = useCallback(() => ({ rows: running ? [] : rows, lastRunAsOf, ...(rowsMeasure && !running ? { measure: rowsMeasure } : {}) }), [rows, running, lastRunAsOf, rowsMeasure]);
  const hydrateRows = useCallback((s: any) => {
    if (Array.isArray(s?.rows)) setRows(s.rows);
    if (typeof s?.lastRunAsOf === "string") setLastRunAsOf(s.lastRunAsOf);
    const m = s?.measure && typeof s.measure.metric === "string" ? normalizeMetricParam(s.measure.metric) : "close";
    setRowsMeasure(m !== "close" ? { metric: m, mode: parseChangeParam(s.measure.mode) } : null);
  }, []);
  useWorkspaceState("earnings-reaction", serializeRows, hydrateRows, { resultFields: ["rows"] });

  const presetConfig = () => ({ settings, pairSet: pairSet.state, classFilters: serializeClassFilters(classFilters), search, manualTickers: [...manualTickers], basketId: basketScope.basketId, groupScope: group.serialize(),
    ...(mMetric !== "close" ? { metric: mMetric, ...(mChange ? { changeMode: mChange } : {}) } : {}) });
  const applyPreset = (c: any) => { if (c?.groupScope) hydrateGroup(c.groupScope); if (c?.pairSet !== undefined) hydratePairSet(c.pairSet); if (c?.settings) setSettings({ ...DEFAULTS, ...c.settings });
    if (c && typeof c === "object") { const m = normalizeMetricParam(c.metric); const ch = parseChangeParam(c.changeMode); if (m !== mMetric || ch !== mChange) changeMeasure(m, ch); } if (c?.classFilters) setClassFilters(deserializeClassFilters(c.classFilters)); if (typeof c?.search === "string") setSearch(c.search); if (Array.isArray(c?.manualTickers)) setManualTickers(new Set(c.manualTickers)); if (c?.basketId !== undefined) basketScope.setBasketId(String(c.basketId ?? "")); };

  const poolBlocked = view === "playbook" ? !!effVs : pairMode;
  const st = analysis?.summary.stats.find((s) => s.horizon === settings.primaryH);
  const curDrift = current?.kind === "past" && loaded ? driftSoFar(current.e, loaded) : null;
  // Formatting for a view: price keeps the exact old strings / colours; a metric reads in its
  // unit, green on its favourable side (a multiple rising = richening = red).
  const fmtOf = (v: MetricView) => ({
    f: (x: number | null | undefined, d = 2) => (v.isPrice ? pct(x, d) : fmtChange(x, v.unit, d)),
    tone: (x: number | null | undefined) => (v.isPrice || v.upGreen || x == null || !Number.isFinite(x) ? signCls(x) : signCls(-x)),
    diff: (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(2)} ${v.isPrice || v.unit === "%" ? "pp" : v.unit || "units"}`),
  });
  const RF = fmtOf(runView);
  const SF = fmtOf(scrView);
  const earnFsCtx: FsCtx = runIsM ? { ...EARN_FS_CTX, from: "the close before the reaction bar", metric: runView.metric, unit: runView.unit, upVerb: upVerb(runView) } : EARN_FS_CTX;
  const priceOnlyCell = <span className="text-[10px] text-muted-foreground italic" title={PRICE_ONLY_NOTE}>price only</span>;
  const driftUnit = mView.isPrice || mView.unit === "%" ? "%" : mView.unit || "units";

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="earnings-reaction-page">
      {/* Header: view toggle + shared settings */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex rounded overflow-hidden border border-border/60 h-7">
          {(["playbook", "screen"] as View[]).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} data-testid={`earnings-view-${v}`}
              className={`px-2.5 text-[11px] font-medium ${view === v ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"}`}>
              {v === "playbook" ? "Playbook" : "Screen"}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-muted-foreground">How a name moved after prints like the current one — reaction-day band, run-up, drift, surprise (Street revision on the workbook consensus, any metric); 7 / 14 / 20-day paths vs. its own print history.</span>
        <div className="ml-auto flex items-center gap-2">
          <PagePresets storageKey="reit-viz:earnings-reaction:presets" label="Templates" testIdPrefix="earnings-presets" capture={presetConfig} apply={applyPreset}
            universe={() => (pairMode ? [] : scoped.map((t) => t.ticker))} pin={universePin} />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
        <div className="flex flex-col"><span className={lbl} title="Historical prints whose reaction-day move was within ± this many points of the current one (never crossing zero when the move is at least this big)">Reaction band ± pp</span>
          <input type="number" step={0.5} min={0.5} className={inputCls} value={settings.band} onChange={(e) => set("band", Math.max(0.5, Number(e.target.value) || 2))} data-testid="earnings-band" /></div>
        <div className="flex flex-col"><span className={lbl}>Primary horizon</span>
          <select className={selectCls} value={settings.primaryH} onChange={(e) => set("primaryH", Number(e.target.value))} data-testid="earnings-horizon">{HORIZON_CHOICES.map((h) => <option key={h} value={h}>{h} days</option>)}</select></div>
        {/* Measure (docs/metric-expansion-partial-plan.md P1): what the forward stats / path measure. Price is the default. */}
        <div className="flex flex-col" data-testid="earnings-measure-wrap">
          <Hinted id="earnings-measure" span><span className={lbl}>Measure</span></Hinted>
          <MetricChangeControl
            metric={mMetric}
            changeMode={mChange}
            onChange={(v) => {
              const m = normalizeMetricParam(v.metric);
              if (m === mMetric && v.changeMode === mChange) return;
              changeMeasure(m, v.changeMode);
            }}
            testIdPrefix="earnings-measure"
            pickerProps={{ symbols: view === "playbook" ? metricCoverageSymbols(ticker) : undefined }}
          />
        </div>
        <div className="flex flex-col"><span className={lbl}>Years</span>
          <select className={selectCls} value={settings.years} onChange={(e) => set("years", Number(e.target.value))} data-testid="earnings-years"><option value={0}>All</option><option value={3}>3</option><option value={5}>5</option><option value={10}>10</option></select></div>
        <div className="flex flex-col"><span className={lbl} title="Pool matched prints from peers when the name's own count is thin (Playbook: always pooled when on; Screen: pooled when n < min)">Pool peers</span>
          <select className={selectCls} value={poolBlocked ? "off" : settings.pool} disabled={poolBlocked} title={poolBlocked ? "Peers of a pair ratio are not defined, so pooling is off." : undefined} onChange={(e) => set("pool", e.target.value as Pool)} data-testid="earnings-pool"><option value="off">Off</option><option value="subsector">Sub-sector</option><option value="sector">Sector</option><option value="scope">Whole scope</option></select></div>
        <div className="flex flex-col"><span className={lbl}>Min n</span>
          <input type="number" min={3} className={inputCls} value={settings.minN} onChange={(e) => set("minN", Math.max(3, Number(e.target.value) || 10))} data-testid="earnings-minn" /></div>
        <div className="flex flex-col"><span className={lbl} title={settings.surpriseBasis === "revision"
            ? "Surprise = the Street's FY1 consensus for this metric N trading days after the reaction bar vs. the bar before it (Bloomberg / FactSet workbook consensus, chain-linked across the fiscal-year roll). The workbooks carry no quarterly actuals, so this revision stands in for actual-vs-consensus."
            : settings.surpriseBasis === "reported"
              ? "Surprise = the quarter's REPORTED value from the uploaded fundamentals (the metric's concept, mapped per company in Data Management) vs the Street the bar before the print: the next-quarter consensus when the workbook carries one (EPS / Revenue / EBITDA); else, on the Q4 print, the reported fiscal year vs the FY consensus; else the same quarter a year earlier (a YoY stand-in — the cell's tooltip says which)."
              : "Surprise = FMP's GAAP EPS actual vs. estimate (a weak REIT signal)."}>Surprise</span>
          <span className="flex items-center gap-1">
            <select className={selectCls} value={settings.surpriseBasis} onChange={(e) => { const b = e.target.value as SurpriseBasis; setSettings((s) => ({ ...s, surpriseBasis: b, surpriseMetric: b === "reported" && !REPORTED_SURPRISE_METRICS.some((m) => m.key === s.surpriseMetric) ? "auto" : s.surpriseMetric })); }} data-testid="earnings-surprise-basis" title="Where the surprise comes from">
              <option value="revision">Street revision (workbook consensus)</option><option value="reported">Reported actual vs Street (uploaded fundamentals)</option><option value="fmp">EPS beat (FMP GAAP)</option></select>
            {settings.surpriseBasis !== "fmp" && (
              <select className={selectCls} value={settings.surpriseMetric} onChange={(e) => set("surpriseMetric", e.target.value)} data-testid="earnings-surprise-metric" title={settings.surpriseBasis === "reported" ? "Reported metric (its concept in the uploaded fundamentals)" : "Consensus metric"}>
                {(settings.surpriseBasis === "reported" ? REPORTED_SURPRISE_METRICS : SURPRISE_METRICS).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
            )}
            {settings.surpriseBasis === "revision" && (
              <select className={selectCls} value={settings.surpriseBars} onChange={(e) => set("surpriseBars", Number(e.target.value))} data-testid="earnings-surprise-bars" title="Trading days after the reaction bar the revision is measured over">
                {SURPRISE_BARS.map((b) => <option key={b} value={b}>+{b}d</option>)}</select>
            )}
            <select className={selectCls} value={settings.surprise} onChange={(e) => set("surprise", e.target.value as Surprise)} data-testid="earnings-surprise" title="Only prints with this surprise sign (Any = no surprise filter)">
              <option value="any">Any sign</option><option value="beat">{settings.surpriseBasis === "revision" ? "Raised" : "Beat"}</option><option value="miss">{settings.surpriseBasis === "revision" ? "Cut" : "Miss"}</option></select>
            {settings.surprise !== "any" && <><span className="text-[10px] text-muted-foreground">≥</span><input type="number" step={0.5} min={0} className={inputCls} value={settings.surpriseMin} onChange={(e) => set("surpriseMin", Math.max(0, Number(e.target.value) || 0))} title="Minimum |surprise| %" data-testid="earnings-surprise-min" /><span className="text-[10px] text-muted-foreground">%</span></>}
          </span></div>
        <label className="flex items-end gap-1 text-[11px]"><input type="checkbox" checked={settings.runUpOn} onChange={(e) => set("runUpOn", e.target.checked)} data-testid="earnings-runup-on" />
          <span className="flex flex-col"><span className={lbl}>Run-up into the print</span>
            <span className="flex items-center gap-1">
              <select className={selectCls} value={settings.runUpBars} onChange={(e) => set("runUpBars", Number(e.target.value) as RunUpBars)}>{RUNUP_WINDOWS.map((b) => <option key={b} value={b}>{b}d</option>)}</select>
              <input type="number" className={inputCls} value={settings.runUpLo} onChange={(e) => set("runUpLo", Number(e.target.value))} title="min %" /><span>to</span>
              <input type="number" className={inputCls} value={settings.runUpHi} onChange={(e) => set("runUpHi", Number(e.target.value))} title="max %" /><span>%</span>
            </span></span></label>
        <label className="flex items-end gap-1 text-[11px]"><input type="checkbox" checked={settings.driftOn} onChange={(e) => set("driftOn", e.target.checked)} data-testid="earnings-drift-on" />
          <span className="flex flex-col"><span className={lbl}>Drift after the print</span>
            <span className="flex items-center gap-1">
              <select className={selectCls} value={settings.driftBars} onChange={(e) => set("driftBars", Number(e.target.value))}>{[1, 3, 5, 7, 10].map((b) => <option key={b} value={b}>{b}d</option>)}</select>
              <input type="number" className={inputCls} value={settings.driftLo} onChange={(e) => set("driftLo", Number(e.target.value))} title={`min ${driftUnit}`} /><span>to</span>
              <input type="number" className={inputCls} value={settings.driftHi} onChange={(e) => set("driftHi", Number(e.target.value))} title={`max ${driftUnit}`} /><span>{driftUnit}</span>
            </span></span></label>
        <div className="flex flex-col"><span className={lbl} title="Replay as of this date: prices and prints cut there, 'last N days' measured from it. Empty = latest. Nightly alerts can't take it.">As of</span>
          <span className="flex items-center gap-1"><DateInput className="h-[26px] w-28 text-xs px-1" value={settings.asOf} onChange={(v) => set("asOf", v || "")} data-testid="earnings-asof" />
            {settings.asOf && <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => set("asOf", "")} data-testid="earnings-asof-clear">Latest</button>}</span></div>
      </div>

      {view === "playbook" && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1 min-w-[260px]" data-testid="earnings-picker">
              <UnifiedTickerPicker tickers={universeNarrowed as any} value={ticker} onChange={(t) => setTicker(t.toUpperCase())} label="Ticker" />
            </div>
            <div className="flex flex-col gap-1 min-w-[220px]" data-testid="earnings-vs" title="Measure the reaction relative to this name: prices become Ticker ÷ this name. Prints, timing and surprise stay the Ticker's.">
              <UnifiedTickerPicker tickers={universeNarrowed as any} value={vsTicker} onChange={(t) => setVsTicker(t.toUpperCase())} label="Relative to (optional)" placeholder="Reaction vs another name…" testId="earnings-vs-input" />
            </div>
            {vsTicker && <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground pb-1.5" onClick={() => setVsTicker("")} title="Back to the name's own reaction" data-testid="earnings-vs-clear">Clear</button>}
            {vsTicker && !effVs && <span className="text-[10px] text-red-400 pb-1.5">Pick a different name.</span>}
            {loaded && <span className="text-[10px] text-muted-foreground" data-testid="earnings-source">{loaded.relativeTo ? `relative to ${loaded.relativeTo} · ` : ""}{loaded.events.length} prints · {loaded.source.timed} timed by FMP · surprise: {sLabel}{loaded.surprise.available ? "" : " (no series for this name)"} · series to {loaded.dates[loaded.dates.length - 1]}{loaded.nextPrintDate ? ` · next print ${loaded.nextPrintDate}` : ""}</span>}
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
            {peerProgress && <span className="text-[10px] text-muted-foreground">pooling peers {peerProgress[0]}/{peerProgress[1]}…</span>}
            {err && <span className="text-xs text-destructive">{err}</span>}
            {effVs && !mView.isPrice && <span className="text-[10px] text-muted-foreground" data-testid="earnings-measure-rel-note">Relative to another name measures the price ratio; the Measure applies to a name's own prints.</span>}
          </div>

          {loaded && current && analysis && (
            <>
              {/* Current print card */}
              <Card data-testid="earnings-current">
                <CardContent className="pt-3 pb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <Badge variant="secondary">{loaded.relativeTo ? `${loaded.ticker}/${loaded.relativeTo}` : loaded.ticker}</Badge>
                  {current.kind === "live" ? (
                    <>
                      <span>Print <b>{current.reportDate}</b> · <span className="text-amber-400">live reaction</span> <b className={signCls(current.reactionRet)}>{pct(current.reactionRet)}</b> (quote vs. prior close)</span>
                      <span className="text-muted-foreground">run-up 10d {pct(current.runUp[10])}</span>
                    </>
                  ) : (
                    <>
                      <span>Print <b>{current.e.reportDate}</b> ({current.e.timing}{current.e.timingInferred ? "*" : ""}) → reaction <b>{current.e.reactionDate}</b> <b className={signCls(current.e.reactionRet)}>{pct(current.e.reactionRet)}</b></span>
                      <span className="text-muted-foreground" data-testid="earnings-current-surprise" title={current.e.surprisePre != null ? (loaded.surprise.basis === "reported" ? `reported ${num(current.e.surprisePost, 3)} vs Street ${num(current.e.surprisePre, 3)}${current.e.surpriseKind ? ` (${REPORTED_SURPRISE_KIND_LABEL[current.e.surpriseKind]})` : ""}` : `consensus ${num(current.e.surprisePre, 3)} → ${num(current.e.surprisePost, 3)}`) : undefined}>gap {pct(current.e.gapRet)} · run-up 10d {pct(current.e.runUp[10])} · {surpriseLabel(loaded.surprise)} <b className={signCls(current.e.surprisePct)}>{pct(current.e.surprisePct, 1)}</b>{current.e.surpriseKind ? <span className="ml-1 text-[9px]" data-testid="earnings-current-surprise-kind">({REPORTED_SURPRISE_KIND_LABEL[current.e.surpriseKind]})</span> : null}{current.e.surpriseBars != null && current.e.surpriseBars < loaded.surprise.bars && loaded.surprise.basis === "revision" ? ` (${current.e.surpriseBars}d so far)` : ""}{current.e.surprisePct == null && loaded.surprise.basis === "revision" && loaded.surprise.available && loaded.surprise.consensusTo && current.e.reactionDate > loaded.surprise.consensusTo ? ` (consensus known to ${loaded.surprise.consensusTo} — refresh the workbook)` : ""}</span>
                      {curDrift && <span className="text-muted-foreground">{runIsM ? `${runView.metric} since the print: ` : "since: "}<b className={RF.tone(curDrift.ret)}>{RF.f(curDrift.ret)}</b> over {curDrift.bars} bars</span>}
                      {selectedPrint && <button type="button" className="text-[10px] underline text-muted-foreground" onClick={() => setSelectedPrint(null)} data-testid="earnings-back-latest">back to latest print</button>}
                    </>
                  )}
                  <span className="ml-auto flex items-center gap-2">
                    <span className="text-muted-foreground">{runIsM ? "price-reaction " : ""}band [{num(analysis.band.lo, 1)}, {num(analysis.band.hi, 1)}]% → <b data-testid="earnings-n">{analysis.summary.n}</b> prints{analysis.usePooled ? ` (own ${analysis.own.length})` : ""}</span>
                    {runIsM ? (
                      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-muted text-muted-foreground" data-testid="earnings-verdict-hidden"
                        title={`Follow / Fade is hidden on a metric: its thresholds (median ≥ 1%, 60% of prints) are tuned for price returns. At ${settings.primaryH}d: median ${RF.f(st?.median)}; ${hit(st?.pUp)} of ${st?.count ?? 0} matched prints ${upVerb(runView)}.`}>
                        {runView.metric} · {settings.primaryH}d median {RF.f(st?.median)} · {hit(st?.pUp)} {upVerb(runView)}
                      </span>
                    ) : (
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${verdictCls(analysis.verdict)}`} data-testid="earnings-verdict" title={`At ${settings.primaryH}d after the reaction close: median ${pct(st?.median)}; ${hit(st?.pUp)} of ${st?.count ?? 0} matched prints were up. Follow = they kept going the reaction's way (median ≥ 1% and ≥ 60% of them that way); Fade = they reversed by the same test; Noise = neither, or too few prints.`}>{VERDICT_LABEL[analysis.verdict]} · {settings.primaryH}d median {pct(st?.median)} · {hit(st?.pUp)} up</span>
                    )}
                    <Button size="sm" variant="outline" className="h-6 text-[11px] px-2 gap-1" onClick={chartAllMatched} data-testid="earnings-chart-all"><LineChartIcon className="w-3 h-3" /> Chart</Button>
                  </span>
                </CardContent>
              </Card>

              {/* Stats */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-muted-foreground">{runIsM ? `Change in ${runView.label} after prints like this one` : "Forward returns after prints like this one"}{analysis.usePooled ? ` (pooled: ${settings.pool})` : ""} — vs. every print and vs. every day</CardTitle></CardHeader>
                <CardContent className="pt-0 overflow-auto">
                  <table className="w-full text-xs border-collapse" data-testid="earnings-stats-table">
                    <thead><tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("horizon", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("prints", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("mean", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("median", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("pUp", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("p25p75", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom text-muted-foreground"><ColHead {...fsHead("allPrintsMedian", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom text-muted-foreground"><ColHead {...fsHead("anyDayMedian", earnFsCtx)} /></th>
                      <th className="py-1 pr-3 align-bottom"><ColHead {...fsHead("vsAllPrints", earnFsCtx)} /></th>
                    </tr></thead>
                    <tbody>
                      {analysis.summary.stats.map((s) => {
                        const bp = analysis.summary.baselinePrints.find((b) => b.horizon === s.horizon)!;
                        const bd = analysis.summary.baselineAllDays.find((b) => b.horizon === s.horizon)!;
                        const edge = Number.isFinite(s.median) && Number.isFinite(bp.median) ? s.median - bp.median : NaN;
                        return (
                          <tr key={s.horizon} className={`border-b border-border/50 ${s.horizon === settings.primaryH ? "bg-primary/5" : ""}`} data-testid={`earnings-stat-${s.horizon}`}>
                            <td className="py-1 pr-3 font-medium">{s.horizon}d</td><td className="py-1 pr-3">{s.count}</td>
                            <td className={`py-1 pr-3 ${RF.tone(s.mean)}`}>{RF.f(s.mean)}</td><td className={`py-1 pr-3 font-semibold ${RF.tone(s.median)}`}>{RF.f(s.median)}</td>
                            <td className="py-1 pr-3">{hit(s.pUp)}</td><td className="py-1 pr-3 text-muted-foreground">{RF.f(s.p25)} / {RF.f(s.p75)}</td>
                            <td className="py-1 pr-3 text-muted-foreground">{RF.f(bp.median)} ({bp.count})</td><td className="py-1 pr-3 text-muted-foreground">{RF.f(bd.median)}</td>
                            <td className={`py-1 pr-3 font-semibold ${RF.tone(edge)}`}>{RF.diff(edge)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="mt-1 text-[10px] text-muted-foreground">{runIsM
                    ? `${runView.metric} change from the close before the reaction bar (its last value before the market saw the print) to h trading days after the reaction bar (BMO: the report day; AMC: the next bar; * = timing inferred), in ${runView.unit === "%" ? "% change" : runView.unit || "own units"}. vs all prints = matched median − all-prints median. % ${upVerb(runView)} counts rises in the metric whatever the reaction's direction. Prints are matched on the PRICE reaction band; Follow / Fade is hidden (price-tuned thresholds).`
                    : "Returns are close-to-close from the reaction bar (BMO: the report day; AMC: the next bar; * = timing inferred). vs all prints = matched median − all-prints median. % up counts positive returns whatever the reaction's direction."}</div>
                </CardContent>
              </Card>

              {/* Path */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-muted-foreground">{runIsM ? `Average ${runView.metric} path after matched prints (day 0 = reaction bar, measured from the close before it)` : "Average path after matched prints (day 0 = reaction close)"}{current.kind === "past" ? " — this print's own path overlaid" : ""}</CardTitle></CardHeader>
                <CardContent className="pt-0 h-56" data-testid="earnings-path">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={pathData} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v) => (runIsM ? RF.f(Number(v), 1) : `${Number(v).toFixed(1)}%`)} />
                      <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }} formatter={(v: any, k: any) => [runIsM ? RF.f(Number(v)) : `${Number(v).toFixed(2)}%`, k === "avg" ? "Avg matched" : "This print"]} labelFormatter={(v) => `Day ${v}`} />
                      <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                      <ReferenceLine x={settings.primaryH} stroke="hsl(var(--primary))" strokeDasharray="2 2" />
                      <Line type="monotone" dataKey="avg" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="cur" stroke="hsl(var(--chart-3))" strokeWidth={1.5} dot={false} connectNulls={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              {/* Matched prints */}
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-muted-foreground">Matched prints ({analysis.matched.length}) — click a row to analyse that print, ticker to chart it</CardTitle></CardHeader>
                <CardContent className="pt-0 overflow-auto max-h-[70vh]" data-scroll-table="">
                  <ColumnFilterBar cf={cfMatched} shown={matchedRows.length} total={analysis.matched.length} className="pb-1" />
                  <table className="w-full text-xs border-collapse" data-testid="earnings-matched-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-left text-muted-foreground border-b border-border">
                      {([["ticker", mh("ticker")], ["reportDate", mh("matchedReportDate")], ["timing", mh("timing")], ["reactionRet", mh("reactionRet")], ["gapRet", mh("gapRet")], ["runUp10", mh("runUp10")], ["surprise", mh("surprise")],
                        ...HORIZON_CHOICES.map((h) => [`f${h}`, { ...fwdHead(h, runIsM ? runMctx : null), hintId: `col-earn-f${h}` }])] as [string, { label: string; hint: Hint; hintId: string }][]).map(([k, c]) => (
                        <th key={k} className="py-1 pr-2 font-medium align-bottom"><SortHeader label={<span className="inline-block whitespace-normal max-w-[7rem] text-left">{c.label}</span>} hint={c.hint} hintId={c.hintId} columnKey={k} sort={sortMatched} filter={<ColumnFilterButton cf={cfMatched} columnKey={k} rows={analysis.matched} />} /></th>
                      ))}
                    </tr></thead>
                    <tbody>
                      {matchedRows.map((e) => (
                        <tr key={`${e.ticker}-${e.reportDate}`} className="border-b border-border/40 hover:bg-muted/30 cursor-pointer" onClick={() => { if (e.ticker === loaded.ticker) setSelectedPrint(e.reportDate); else setTicker(e.ticker); }} data-testid={`earnings-print-${e.ticker}-${e.reportDate}`}>
                          <td className="py-1 pr-2 font-semibold"><button type="button" className="hover:underline text-primary" onClick={(ev) => { ev.stopPropagation(); chartPrint(e); }} title="Open in Charts with this print marked">{e.ticker}</button></td>
                          {runIsM ? (
                            <><td className="py-1 pr-2">{e.reportDate}</td><td className="py-1 pr-2">{priceOnlyCell}</td>
                            <td className="py-1 pr-2">{priceOnlyCell}</td><td className="py-1 pr-2">{priceOnlyCell}</td></>
                          ) : (
                            <><td className="py-1 pr-2">{e.reportDate}</td><td className="py-1 pr-2 text-muted-foreground">{e.timing}{e.timingInferred ? "*" : ""}</td>
                          <td className={`py-1 pr-2 font-semibold ${signCls(e.reactionRet)}`}>{pct(e.reactionRet)}</td><td className={`py-1 pr-2 ${signCls(e.gapRet)}`}>{pct(e.gapRet)}</td></>
                          )}
                          <td className={`py-1 pr-2 ${signCls(e.runUp[10])}`}>{pct(e.runUp[10])}</td><td className={`py-1 pr-2 ${signCls(e.surprisePct)}`} title={e.surpriseKind ? `${sLabel} — ${REPORTED_SURPRISE_KIND_LABEL[e.surpriseKind]} (${num(e.surprisePost, 3)} vs ${num(e.surprisePre, 3)})` : sLabel}>{pct(e.surprisePct, 1)}</td>
                          {HORIZON_CHOICES.map((h) => <td key={h} className={`py-1 pr-2 ${RF.tone(e.fwd[h])} ${h === settings.primaryH ? "font-semibold" : ""}`}>{RF.f(e.fwd[h])}</td>)}
                        </tr>
                      ))}
                      {matchedRows.length === 0 && <tr><td colSpan={7 + HORIZON_CHOICES.length} className="py-3 text-center text-muted-foreground">No past print inside this band — widen it or pool peers.</td></tr>}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}

      {view === "screen" && (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            <GroupScopeSlot scope={group}>
              <ClassificationFilters filters={classFilters} onFiltersChange={setClassFilters} search={search} onSearchChange={setSearch} manualTickers={manualTickers} onManualTickersChange={setManualTickers}
                filteredCount={scoped.length} totalCount={universeNarrowed.length} testIdPrefix="earnings" extraFilters={geo.geoFilterUI} />
              <BasketScopeSelect scope={basketScope} />
            </GroupScopeSlot>
            <AddPairControl tickers={universeNarrowed as any[]} set={pairSet} basketScope={basketScope} scopeTickers={scoped.map((t) => t.ticker)} testIdPrefix="earnings-pair" buttonClassName="h-7 px-2 text-[11px]" />
            {pairMode && (
              <select className={selectCls} value={settings.pairPrints} onChange={(e) => set("pairPrints", e.target.value as Settings["pairPrints"])} title="Which prints make a row. Either leg adds rows on B's prints, read as B/A so the reporter is always on top." data-testid="earnings-pair-prints">
                <option value="a">Prints: leg A</option><option value="either">Prints: either leg</option>
              </select>
            )}
          </div>
          {universePin.state && !pairMode && (
            <UniversePinBanner pin={universePin} liveTickers={liveScopedTickers} available={poolTickers} testIdPrefix="earnings-pin" />
          )}
          {group.source === "global" && group.priceOnlyCount > 0 && settings.surpriseBasis !== "fmp" && (
            <div className="text-[10px] text-yellow-400" data-testid="earnings-group-basis-note">
              The {group.priceOnlyCount.toLocaleString()} price-only names use FMP's EPS beat as their surprise. They have no consensus or reported data here.
            </div>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col"><span className={lbl}>Window</span>
              <select className={selectCls} value={settings.upcoming ? "next" : "last"} onChange={(e) => set("upcoming", e.target.value === "next")} data-testid="earnings-window"><option value="last">Reported in the last</option><option value="next">Reports in the next</option></select></div>
            <div className="flex flex-col"><span className={lbl}>{settings.upcoming ? "Calendar days" : "Trading days"}</span>
              <input type="number" min={1} className={inputCls} value={settings.lastDays} onChange={(e) => set("lastDays", Math.max(1, Number(e.target.value) || 5))} data-testid="earnings-lastdays" /></div>
            <span className="text-[10px] text-muted-foreground max-w-[520px]">{settings.upcoming ? "Names about to report: their 10-day run-up and how past prints after a similar run-up played out." : "Names that just reported: the reaction and how past prints in the same band played out at the primary horizon. Follow = history continued the move, Fade = it reversed."}</span>
            <div className="ml-auto flex items-center gap-2">
              {running ? (
                <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { cancelRef.current.current = true; }} data-testid="earnings-cancel"><Loader2 className="w-3 h-3 mr-1 animate-spin" />Cancel {progress ? `${progress[0]}/${progress[1]}` : ""}</Button>
              ) : (
                <Button size="sm" className="h-7 text-[11px]" onClick={() => void runScreen()} disabled={!subjects.length} data-testid="earnings-run"><Play className="w-3 h-3 mr-1" />Run {subjects.length} {pairMode ? "pairs" : "names"}</Button>
              )}
              <AlertMeButton
                screenId="earnings-reaction"
                route="/earnings-reaction"
                presetKey="reit-viz:earnings-reaction:presets"
                defaultName={`Earnings reaction · ${subjects.length} ${pairMode ? "pairs" : "names"} · ${settings.primaryH}d`}
                getSpec={() => {
                  if (!subjects.length) return { error: "Nothing in scope — pick a universe or basket first." };
                  if (settings.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
                  if (!pairMode && !mView.isPrice) return { error: "The nightly alert posts Follow / Fade verdicts, which are price-only — set Measure back to Price to create it." };
                  return {
                    spec: { tickers: subjects.map((t) => t.ticker), pairs: pairMode, groups: Object.fromEntries(subjects.map((t) => [t.ticker, String((t as any).subsector ?? (t as any).sector ?? "")])), band: settings.band, years: settings.years, primaryH: settings.primaryH, minN: settings.minN, pool: pairMode ? "off" : settings.pool, lastDays: settings.lastDays, surprise: settings.surprise, surpriseMin: settings.surpriseMin, surpriseCfg: sCfg, runUp: settings.runUpOn ? { bars: settings.runUpBars, lo: settings.runUpLo, hi: settings.runUpHi } : null },
                    summary: `Every night: for the ${subjects.length} ${pairMode ? "pairs whose top leg" : "names that"} reported in the last ${settings.lastDays} trading days, match past prints within ±${settings.band} pp of the reaction${settings.surprise !== "any" ? ` with a ${settings.surprise === "beat" ? "positive" : "negative"} ${sLabel}${settings.surpriseMin > 0 ? ` of ≥ ${settings.surpriseMin}%` : ""}` : ""} and post the ones whose ${settings.primaryH}-day history says Follow or Fade (n ≥ ${settings.minN}).`,
                  };
                }}
                getConfig={presetConfig}
                testIdPrefix="earnings-alert"
              />
            </div>
          </div>
          {rows.length > 0 && lastRunAsOf && <div className="text-[10px] text-amber-400">Rows are as of {lastRunAsOf}.</div>}
          {pairMode && !mView.isPrice && <div className="text-[10px] text-muted-foreground" data-testid="earnings-measure-pair-note">Pair screens measure the price ratio; the Measure applies to single names.</div>}
          {scrIsM && (
            <div className="text-[10px] text-muted-foreground" data-testid="earnings-measure-screen-note">
              Measured on {scrView.label}: Since print, the median, % {upVerb(scrView)} and vs all prints read its change across the print. Reaction day, open gap and BMO / AMC are price only. Follow / Fade is hidden on a metric (its thresholds are tuned for price returns).
              {screenNoMetric > 0 ? ` ${screenNoMetric} name${screenNoMetric === 1 ? "" : "s"} with no ${scrView.metric} series left out.` : ""}
            </div>
          )}
          <ColumnFilterBar cf={cfScreen} shown={screenRows.length} total={rows.length} />
          <div className="overflow-auto max-h-[70vh] border border-border rounded" data-scroll-table="">
            <table className="w-full text-xs border-collapse" data-testid="earnings-screen-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-left text-muted-foreground border-b border-border">
                {([["ticker", "ticker"], ["name", "name"], ["group", "group"], ["reportDate", "reportDate"], ["timing", "timing"], ["reactionRet", "reactionRet"], ["gapRet", "gapRet"], ["runUp10", "runUp10"], ["driftSoFar", "driftSoFar"], ["surprisePct", "surprise"], ["n", "n"], ["median", "median"], ["pUp", "pUp"], ["edge", "edge"], ["verdict", "verdict"]] as const).filter(([k]) => !(scrIsM && k === "verdict")).map(([k, ck]) => { const c = sh(ck); return (
                  <th key={k} className="py-1 px-2 font-medium align-bottom"><SortHeader label={<span className="inline-block whitespace-normal max-w-[7rem] text-left">{c.label}</span>} hint={c.hint} hintId={c.hintId} columnKey={k} sort={sortScreen} filter={<ColumnFilterButton cf={cfScreen} columnKey={k} rows={rows} />} /></th>
                ); })}
              </tr></thead>
              <tbody>
                {screenRows.map((r) => (
                  <tr key={r.ticker} className="border-b border-border/40 hover:bg-muted/30 cursor-pointer" onClick={() => { setTicker(r.legA ?? r.ticker); setVsTicker(r.legB ?? ""); setView("playbook"); }} data-testid={`earnings-row-${r.ticker}`} title="Open in the Playbook">
                    <td className="py-1 px-2 font-semibold text-primary whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.legA && r.legB ? `${r.legA}/${r.legB}`.toUpperCase() : r.ticker} source="Event Lab · Earnings" testId={`earnings-open-charts-${r.ticker}`} className="ml-1.5" /></td><td className="py-1 px-2 text-muted-foreground truncate max-w-[160px]">{r.name}</td><td className="py-1 px-2 text-muted-foreground truncate max-w-[140px]">{r.group}</td>
                    {scrIsM ? (
                      <><td className="py-1 px-2">{r.reportDate}</td><td className="py-1 px-2">{priceOnlyCell}</td>
                      <td className="py-1 px-2">{priceOnlyCell}</td><td className="py-1 px-2">{priceOnlyCell}</td></>
                    ) : (
                      <><td className="py-1 px-2">{r.reportDate}</td><td className="py-1 px-2 text-muted-foreground">{r.timing}</td>
                    <td className={`py-1 px-2 font-semibold ${signCls(r.reactionRet)}`}>{Number.isFinite(r.reactionRet) ? pct(r.reactionRet) : "—"}</td><td className={`py-1 px-2 ${signCls(r.gapRet)}`}>{pct(r.gapRet)}</td></>
                    )}
                    <td className={`py-1 px-2 ${signCls(r.runUp10)}`}>{pct(r.runUp10)}</td><td className={`py-1 px-2 ${SF.tone(r.driftSoFar)}`}>{r.driftSoFar == null ? "—" : `${SF.f(r.driftSoFar)} (${r.barsSince}b)`}</td>
                    <td className={`py-1 px-2 ${signCls(r.surprisePct)}`} title={r.surpriseKind ? `${sLabel} — ${REPORTED_SURPRISE_KIND_LABEL[r.surpriseKind as keyof typeof REPORTED_SURPRISE_KIND_LABEL]}` : sLabel}>{pct(r.surprisePct, 1)}{r.surpriseBars != null && settings.surpriseBasis === "revision" && r.surpriseBars < settings.surpriseBars ? <span className="ml-1 text-[9px] text-muted-foreground">{r.surpriseBars}d</span> : null}</td>
                    <td className="py-1 px-2">{r.n}{r.pooled ? <span className="ml-1 text-[9px] text-muted-foreground" title="Pooled with peers">pool</span> : null}</td>
                    <td className={`py-1 px-2 font-semibold ${SF.tone(r.median)}`} data-testid={`earnings-row-median-${r.ticker}`}>{SF.f(r.median)}</td><td className="py-1 px-2">{hit(r.pUp)}</td><td className={`py-1 px-2 ${SF.tone(r.edge)}`}>{SF.diff(r.edge)}</td>
                    {!scrIsM && <td className="py-1 px-2"><span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${verdictCls(r.verdict)}`}>{VERDICT_LABEL[r.verdict]}</span></td>}
                  </tr>
                ))}
                {rows.length === 0 && !running && <tr><td colSpan={15} className="py-4 text-center text-muted-foreground" data-testid="earnings-screen-empty">Run the screen to list the names that {settings.upcoming ? "report" : "reported"} in the window.</td></tr>}
                {rows.length > 0 && screenRows.length === 0 && <tr><td colSpan={15} className="py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>}
              </tbody>
            </table>
          </div>
          {!pairMode && <EarningsMomentumPanel tickers={scoped.map((t) => t.ticker)} surprise={surpriseCfgOf(settings)} surpriseLabel={surpriseLabel(surpriseCfgOf(settings))} />}
          <PairEarningsPanel scope={scoped as any[]} pairSet={pairSetAB} surprise={surpriseCfgOf(settings)} surpriseLabel={surpriseLabel(surpriseCfgOf(settings))} />
        </>
      )}
    </div>
  );
}
