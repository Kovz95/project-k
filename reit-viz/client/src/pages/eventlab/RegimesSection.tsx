// Event Lab › Performance › Regimes (docs/macro-regimes-plan.md R1–R3): each name's
// returns split by the macro state known at the time — 10Y rising / falling, CPI
// accelerating, Fed hiking, curve, credit, any FRED series or any ticker — for one
// regime or two crossed, measured while the state lasts or after it starts. Every
// regime parameter is editable and a sensitivity grid shows how the result moves.
// Workbook names come from the server (with vs-subindustry); baskets, pairs and
// names outside the workbook run the same engine in a worker (absolute only).
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { resampleBars, resampleSeries, barsFor } from "@shared/barMode";
import { usePersistedSort } from "@/lib/useTableSort";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, Download, ExternalLink, Loader2, Play, Plus, SlidersHorizontal, X } from "lucide-react";
import { openPeriodInCharts } from "@/lib/periodCharts";
import { LiveTally, tallyLive, trackOfCourse } from "@/components/LiveTally";
import { CourseBadge, CourseRest, courseShare, regimeCourseHeader, regimeRestHeader, regimeCourseFilterLabel, regimeCourseHint, regimeRestHint } from "@/components/CourseBadge";
import { DirectionBadge, DirectionPairBadge, DIRECTION_HEADER, DIRECTION_FILTER_LABEL, directionHint, directionSort, directionValue, directionCsv, directionPairSort, directionPairValue, directionPairCsv } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { Hinted } from "@/components/Hinted";

/** Course / Rest header labels with hover (text from components/CourseBadge, P1.8); `h` = AFTER_LABEL[H]. */
const courseHead = (h: string) => <Hinted id="rg-col-course" hint={regimeCourseHint(h)} span><span className="whitespace-normal">{regimeCourseHeader(h)}</span></Hinted>;
const restHead = (h: string) => <Hinted id="rg-col-rest" hint={regimeRestHint(h)} span><span className="whitespace-normal">{regimeRestHeader(h)}</span></Hinted>;
import { AlertMeButton } from "@/components/AlertMeButton";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { RankCorrTable } from "@/components/ValidateTable";
import { G, GH } from "@/lib/columns/glossary";
import { compositeChartSymbol } from "./SeasonalSections";
import { PathPanel } from "./PathPanel";
import { loadLegCloses, mapPool } from "@/lib/pairLegSeries";
import { buildTimeline } from "@/lib/macroRegimesClient";
import { PerfGroupCalls } from "@/components/perf/PerfGroupCalls";
import { regimeScores, stateAt, regimeGroupRange } from "@/lib/perfGroupScores";
import type { Hint } from "@/lib/hints/types";
import {
  regimeStatHeader, regimeStatHint, regimeStatFilterLabel, gapHeader, gapHint, gapFilterLabel, LUCK_HEADER, LUCK_HINT, LUCK_FILTER_LABEL,
  RANK_POS, RANK_SCORE, RANK_BLOCKS, MATRIX_CORNER, sensCorner, rankAvgCol, rankScoreHint, type RegimeColCtx,
} from "@/lib/regimeColumns";
// Outcome metric (docs/metric-expansion-plan.md §3.4, M2): the page's metric + change mode.
import { PRICE_VIEW, fmtChange, groupWords, type MetricView } from "@/lib/metricView";

/** Default range widening for the Regimes group calls: nearest option to the prod walk-forward fit
 *  (10Y 91d preset, 2026-11-13: ×1.30 / ×1.26). Validate re-fits for other regimes. */
const REGIME_WIDEN_DEFAULTS = { bear: 1.25, bull: 1.25 };
import {
  DRIVERS, REGIME_PRESETS, DEFAULT_REGIME_SPEC, normalizeSpec, regimeTimeline, spells, timelineSummary, defaultConfirm, driverOf,
  labelDates, episodePaths, specLabel, MIN_EPISODES, MIN_DAYS, AFTER_H, AFTER_LABEL, barScale, type RankValidateResult,
  type DriverId, type RegimeSpec, type KnownPoint, type SensAxes, type SensCell, type Transform, type RegimeMode, type Timeline, type Freq, type RegimeCourse,
} from "@shared/macroRegimes";

type Measure = "during" | "after" | "rank";
type Horizon = (typeof AFTER_H)[number];

export interface RegimeCfg {
  spec: RegimeSpec;
  /** Second regime to cross with (R2); null = single regime. */
  spec2: RegimeSpec | null;
  /** Preset the spec came from (null once edited). */
  preset: string | null;
  basis: "rel" | "abs";
  hideFlat: boolean;
  showSens: boolean;
  /** While the state lasts (R1), after it starts (R3), or rank for today's state (R4). */
  measure: Measure;
  horizon: Horizon;
  /** Cross mode: the statistic each cell column shows. */
  crossStat: string;
}
/** presetKey of the macro-regime-flip alert: Performance reopens on Regimes with the alert's
 *  settings and outcome metric (PerfFamily useAlertApply). */
export const REGIME_ALERT_KEY = "page:macro-regime-flip";
export const REGIME_CFG_DEFAULTS: RegimeCfg = { spec: DEFAULT_REGIME_SPEC, spec2: null, preset: REGIME_PRESETS[0].key, basis: "rel", hideFlat: false, showSens: false, measure: "during", horizon: 21, crossStat: "Ann" };
export function hydrateRegimeCfg(x: any): RegimeCfg {
  if (!x || typeof x !== "object") return REGIME_CFG_DEFAULTS;
  return {
    spec: normalizeSpec(x.spec),
    spec2: x.spec2 && typeof x.spec2 === "object" ? normalizeSpec(x.spec2) : null,
    preset: typeof x.preset === "string" && REGIME_PRESETS.some((p) => p.key === x.preset) ? x.preset : null,
    basis: x.basis === "abs" ? "abs" : "rel",
    hideFlat: !!x.hideFlat,
    showSens: !!x.showSens,
    measure: x.measure === "after" || x.measure === "rank" ? x.measure : "during",
    horizon: (AFTER_H as readonly number[]).includes(x.horizon) ? x.horizon : 21,
    crossStat: typeof x.crossStat === "string" ? x.crossStat : "Ann",
  };
}

export interface RegimeComposite { key: string; isBasket?: boolean; isPair?: boolean; bars: { date: string; close: number }[] }

interface Props {
  /** Scope rows (workbook rows + price-only rows flagged `priceOnly`). */
  rows: any[];
  composites: RegimeComposite[];
  basketIdByName?: ReadonlyMap<string, string>;
  cfg: RegimeCfg;
  setCfg: (p: Partial<RegimeCfg>) => void;
  /** Group calls (docs/perf-group-calls-plan.md P5): scope names' vs-rest-of-scope bars from the page. */
  groupCalls?: { bars: Record<string, { date: string; close: number }[]> | null; scope: string[]; busy: boolean; busyText?: string } | null;
  /** The OUTCOME series (docs/metric-expansion-plan.md §3.4): price (default) or a metric with its
   *  change mode. The driver side is unchanged. */
  mv?: MetricView;
}

const STATE_COLORS = ["#f59e0b", "#38bdf8", "#71717a"];
const STATE_TEXT = ["text-amber-400", "text-sky-400", "text-zinc-400"];
const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const fmt = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const today = () => new Date().toISOString().slice(0, 10);
/** A change in the outcome's unit: price = the old "+1.2%"; a level metric "+12.3bp" / "+0.12pp" / "+0.12". */
type OutU = MetricView["unit"];
const pctU = (unit: OutU) => (v: number | null | undefined, d = 1) => (unit === "%" ? pct(v, d) : fmtChange(v, unit, d));
/** Tone with the outcome's favourable side: a multiple rising is red (upGreen = false). */
const toneU = (upGreen: boolean) => (v: number | null | undefined) => (upGreen ? tone(v) : tone(v == null ? v : -v));

// While-in stats (R1) and after-start stats (R3).
const DUR = ["Ann", "Avg", "Med", "Win", "Ep"] as const;
const AFT = ["Avg", "Med", "Win", "N", "Edge"] as const;
// Header text + hover per stat: lib/regimeColumns (docs/plain-english-headers-plan.md §D7).
// The after-mode stats get their own hover (they used to reuse the 21-day-block text).
/** Count-type stats show plain numbers and never take the Rel suffix. */
const isCount = (s: string) => s === "Ep" || s === "N";

// Chart says on Rank for today (docs/absolute-direction-plan.md): a stock row reads its own chart; a pair
// row (A/B) shows each leg ("A ▲▲ / B ▼") and sorts by long-leg score − short-leg score; a basket row "—".
type DirGet = (sym: string | null | undefined) => DirCell | null;
type DirRow = { ticker: string; isBasket?: boolean; isPair?: boolean };
const dirLegs = (get: DirGet, r: DirRow): [string, DirCell | null, string, DirCell | null] | null => {
  const pr = r.isPair ? splitPairSymbol(r.ticker) : null;
  return pr ? [pr[0], get(pr[0]), pr[1], get(pr[1])] : null;
};
const dirSortOf = (get: DirGet, r: DirRow): number | null => {
  if (r.isBasket) return null;
  const l = dirLegs(get, r);
  return l ? directionPairSort(l[1], l[3]) : directionSort(get(r.ticker));
};
const dirFilterOf = (get: DirGet, r: DirRow): string | null => {
  if (r.isBasket) return null;
  const l = dirLegs(get, r);
  return l ? directionPairValue(l[1], l[3]) : directionValue(get(r.ticker));
};
const dirCsvOf = (get: DirGet, r: DirRow): string => {
  if (r.isBasket) return "";
  const l = dirLegs(get, r);
  return l ? directionPairCsv(l[1], l[3]) : directionCsv(get(r.ticker));
};
const dirHint = (pairs: boolean): Hint => {
  const h = directionHint();
  return { ...h, read: `${h.read ?? ""}${pairs ? " Pair rows: each leg's own chart, A (long) / B (short), sorted by A's score minus B's, halved to the same −5..+5 scale as single names; hover a leg for its checks." : ""} Basket rows: —.` };
};
function ChartSaysCell({ get, r, testId }: { get: DirGet; r: DirRow; testId: string }) {
  if (r.isBasket) return <DirectionBadge cell={null} testId={testId} />;
  const l = dirLegs(get, r);
  if (!l) return <DirectionBadge cell={get(r.ticker)} testId={testId} />;
  return <DirectionPairBadge a={l[0]} b={l[2]} ca={l[1]} cb={l[3]} testId={testId} />;
}

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/** Number input that keeps what you type until it parses (so "0." or "-" don't snap back). */
function NumField({ value, onChange, step, min, max, w = "w-16", testId, title }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; w?: string; testId?: string; title?: string }) {
  const [draft, setDraft] = useState(String(value));
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; setDraft(String(value)); } }, [value]);
  return (
    <Input type="number" value={draft} step={step} min={min} max={max} title={title}
      onChange={(e) => { setDraft(e.target.value); const v = parseFloat(e.target.value); if (Number.isFinite(v)) { last.current = v; onChange(v); } }}
      className={`h-6 ${w} text-[11px] text-right`} data-testid={testId} />
  );
}

/** Run the worker; inline fallback when a worker can't start. */
function runRegimeWorker<T>(type: "stats" | "sens", payload: any): Promise<T> {
  const inline = async (): Promise<T> => {
    const m = await import("@/lib/macroRegimesClient");
    if (type === "stats") return m.computeRegimeRows(payload) as T;
    const oc = payload.change?.mode === "level" ? payload.change : undefined;
    return m.sensitivityGrid(payload.known, payload.spec, payload.end, [{ dates: payload.item.dates, ret: m.dailyReturns(payload.item.closes, oc), excess: null }], 0, oc, payload.bar) as T;
  };
  return new Promise<T>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../../workers/macroRegimes.worker.ts", import.meta.url), { type: "module" }); }
    catch { inline().then(resolve, reject); return; }
    w.onmessage = (e) => { w.terminate(); if (e.data.type === "result") resolve(e.data.result as T); else reject(new Error(e.data.error)); };
    w.onerror = () => { w.terminate(); inline().then(resolve, reject); };
    w.postMessage({ type, payload });
  });
}

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error("The server doesn't have the regimes route yet");
  const j = JSON.parse(text);
  if (!res.ok) throw new Error(j?.error ?? `HTTP ${res.status}`);
  return j;
}

interface CatalogEntry { id: string; label: string; category: string; unit: string; freq?: string }

/** A known-when series for a spec, plus the server-resolved spec (custom label / unit / freq filled). */
function useKnown(spec: RegimeSpec | null) {
  const key = spec ? JSON.stringify(spec.driver === "CUSTOM" ? { driver: spec.driver, custom: spec.custom, transform: spec.transform } : { driver: spec.driver, transform: spec.transform }) : "";
  return useQuery({
    queryKey: ["/perf-regimes-known", key],
    enabled: !!spec,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const j = await getJson(`/api/performance/regimes/known?spec=${encodeURIComponent(JSON.stringify(spec))}`);
      return { known: j.known as KnownPoint[], resolved: j.spec as RegimeSpec };
    },
  });
}

/** The resolved spec's metadata with the page's current parameters. */
const withMeta = (spec: RegimeSpec, resolved: RegimeSpec | undefined): RegimeSpec => (spec.driver === "CUSTOM" && resolved?.custom ? { ...spec, custom: resolved.custom } : spec);

export function RegimesSection({ rows, composites, basketIdByName, cfg, setCfg, groupCalls, mv: mvIn }: Props) {
  // Outcome metric (M2). Price = every request, header and number exactly as before.
  const mv = mvIn ?? PRICE_VIEW;
  const onMetric = !mv.isPrice;
  // Weekly / monthly bars (shared/barMode) ride mv.params (`bar`) and key every query.
  const bar = mv.bar ?? "daily";
  // Bar-aware words for the notes (the server scales its block / min-days / per-year the same way).
  const bs = barScale(bar);
  const barUnit = bar === "weekly" ? "weeks" : bar === "monthly" ? "months" : "days";
  const barAdj = bar === "weekly" ? "weekly" : bar === "monthly" ? "monthly" : "daily";
  const blockWord = `${bs.block}-${bar === "weekly" ? "week" : bar === "monthly" ? "month" : "day"}`;
  const barTag = bar === "daily" ? "" : `_${bar}`;
  const mKey = (onMetric ? `${mv.metric}|${mv.mode}` : "") + (bar === "daily" ? "" : `@${bar}`);
  const mQuery = Object.keys(mv.params).length ? `&${new URLSearchParams(mv.params).toString()}` : "";
  /** Client-side change rule (getMetricSeries units); undefined on price. */
  const cChange = useMemo(() => (onMetric ? { mode: mv.mode, scale: mv.spec.scale } : undefined), [onMetric, mv.mode, mv.spec.scale]);
  const fv = useMemo(() => pctU(mv.unit), [mv.unit]);
  const tv = useMemo(() => toneU(mv.upGreen), [mv.upGreen]);
  const spec = useMemo(() => normalizeSpec(cfg.spec), [cfg.spec]);
  const spec2 = useMemo(() => (cfg.spec2 ? normalizeSpec(cfg.spec2) : null), [cfg.spec2]);
  const cross = !!spec2;
  const after = cfg.measure === "after";
  const rank = cfg.measure === "rank";
  const H = cfg.horizon;
  const specKey = JSON.stringify(spec), spec2Key = spec2 ? JSON.stringify(spec2) : "";
  const dKey = useDebounced(`${specKey}|${spec2Key}`, 400);
  const [dSpecKey, dSpec2Key] = dKey.split("|");
  const dSpec = useMemo(() => JSON.parse(dSpecKey) as RegimeSpec, [dSpecKey]);
  const dSpec2 = useMemo(() => (dSpec2Key ? (JSON.parse(dSpec2Key) as RegimeSpec) : null), [dSpec2Key]);
  const end = useMemo(today, []);
  // Group calls: today's state (the timeline is point-in-time — each day's state uses released data only).
  const rel = cfg.basis === "rel";

  const catalogQ = useQuery({
    queryKey: ["/api/macro/catalog"],
    staleTime: 60 * 60 * 1000,
    queryFn: async () => ((await getJson("/api/macro/catalog")) as CatalogEntry[]).filter((c) => c && c.id),
  });

  // ── Data ──
  const serverQ = useQuery({
    queryKey: ["/perf-regimes", dSpecKey, dSpec2Key, ...(mKey ? [mKey] : [])],
    staleTime: 10 * 60 * 1000,
    // Keep the old rows only while re-running the SAME outcome (never price rows under a metric's headers).
    placeholderData: (prev: any, prevQuery: any) => ((prevQuery?.queryKey?.[3] ?? "") === mKey ? prev : undefined),
    queryFn: () => getJson(`/api/performance/regimes?spec=${encodeURIComponent(dSpecKey)}${dSpec2Key ? `&spec2=${encodeURIComponent(dSpec2Key)}` : ""}${mQuery}`),
  });
  const k1 = useKnown(dSpec), k2 = useKnown(dSpec2);
  const rSpec = useMemo(() => withMeta(dSpec, k1.data?.resolved), [dSpec, k1.data]);
  const rSpec2 = useMemo(() => (dSpec2 ? withMeta(dSpec2, k2.data?.resolved) : null), [dSpec2, k2.data]);
  const tl1 = useMemo(() => (k1.data ? regimeTimeline(k1.data.known, rSpec, end) : null), [k1.data, rSpec, end]);
  const tl2 = useMemo(() => (rSpec2 && k2.data ? regimeTimeline(k2.data.known, rSpec2, end) : null), [k2.data, rSpec2, end]);
  const tl = useMemo<Timeline | null>(() => (k1.data && (!dSpec2 || k2.data) ? buildTimeline(k1.data.known, rSpec, end, k2.data?.known ?? null, rSpec2) : null), [k1.data, k2.data, rSpec, rSpec2, dSpec2, end]);
  const gcState = useMemo(() => (tl ? stateAt({ start: tl.start, state: tl.state, names: tl.names, valid: tl.valid }, end) : -1), [tl, end]);
  const gcRangeFor = useCallback((mem: string[]) => (groupCalls?.bars && tl && gcState >= 0 ? regimeGroupRange(groupCalls.bars, { start: tl.start, state: tl.state, names: tl.names, valid: tl.valid }, mem, gcState, barsFor(21, bar), cChange) : null), [groupCalls?.bars, tl, gcState, cChange, bar]);
  const gcScores = useMemo(() => (groupCalls?.bars && tl && gcState >= 0 ? regimeScores(groupCalls.bars, { start: tl.start, state: tl.state, names: tl.names, valid: tl.valid }, gcState, undefined, barsFor(126, bar), cChange, bar) : null), [groupCalls?.bars, tl, gcState, cChange, bar]);
  const summary = useMemo(() => (tl ? timelineSummary(tl) : null), [tl]);
  const names: string[] = tl?.names ?? serverQ.data?.names ?? driverOf(spec).dirNames;

  // Price-only scope names (outside the workbook): closes from the leg loader.
  const priceOnly = useMemo(() => rows.filter((r) => r.priceOnly).map((r) => String(r.ticker)), [rows]);
  // Names outside the workbook have price only: a metric run leaves them out (listed in the note).
  const poQ = useQuery({
    queryKey: ["/perf-regimes-po", priceOnly.join(","), bar],
    enabled: priceOnly.length > 0 && !onMetric,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const out: { key: string; dates: string[]; closes: number[] }[] = [];
      await mapPool(priceOnly, 6, async (sym) => {
        const pts = await loadLegCloses(sym).catch(() => []);
        if (pts.length > 250) { const r = resampleSeries(pts.map((p) => p.time), pts.map((p) => p.value), bar); out.push({ key: sym, dates: r.dates, closes: r.values as number[] }); }
      });
      return out;
    },
  });
  const items = useMemo(() => [
    ...(onMetric ? [] : poQ.data ?? []),
    ...composites.filter((c) => c.bars.length > 250).map((c) => { const b = resampleBars(c.bars, bar); return { key: c.key, dates: b.map((x) => x.date), closes: b.map((x) => x.close) }; }),
  ], [poQ.data, composites, onMetric, bar]);
  const itemsKey = useMemo(() => items.map((i) => `${i.key}:${i.dates.length}`).join("|"), [items]);
  const workerQ = useQuery({
    queryKey: ["/perf-regimes-w", dSpecKey, dSpec2Key, itemsKey, ...(mKey ? [mKey] : [])],
    enabled: !!k1.data && (!dSpec2 || !!k2.data) && items.length > 0,
    staleTime: 10 * 60 * 1000,
    placeholderData: (prev: any) => prev,
    // Composite (basket) bars on a metric run are the basket's metric: the same change rule.
    queryFn: () => runRegimeWorker<Record<string, Record<string, number | null>>>("stats", { known: k1.data!.known, spec: rSpec, known2: k2.data?.known ?? null, spec2: rSpec2, end, items, ...(cChange ? { change: cChange } : {}), ...(bar !== "daily" ? { bar } : {}) }),
  });

  // ── Rows ──
  // A metric run: workbook names without the metric and names outside the workbook are left
  // out (listed in the caveat line), never filled in with price.
  const noMetricRows = useMemo(() => {
    if (!onMetric) return [] as string[];
    const scope = new Set(rows.filter((r) => !r.priceOnly).map((r) => String(r.ticker)));
    const wbNo = ((serverQ.data?.rows ?? []) as any[]).filter((r) => r.noMetric && scope.has(r.ticker)).map((r) => String(r.ticker));
    return [...wbNo, ...rows.filter((r) => r.priceOnly).map((r) => String(r.ticker))].sort();
  }, [onMetric, rows, serverQ.data]);
  const allRows = useMemo(() => {
    const scope = new Set(rows.filter((r) => !r.priceOnly).map((r) => String(r.ticker)));
    const wb = ((serverQ.data?.rows ?? []) as any[]).filter((r) => scope.has(r.ticker) && !(onMetric && r.noMetric));
    const w = workerQ.data ?? {};
    const po = onMetric ? [] : rows.filter((r) => r.priceOnly && w[r.ticker]).map((r) => ({ ticker: r.ticker, name: r.name || r.ticker, priceOnly: true, ...w[r.ticker] }));
    const comp = composites.filter((c) => w[c.key]).map((c) => ({ ticker: c.key, name: c.isPair ? "Pair · ratio" : "Basket", isBasket: c.isBasket, isPair: c.isPair, ...w[c.key] }));
    return [...wb, ...po, ...comp];
  }, [rows, serverQ.data, workerQ.data, composites, onMetric]);
  // Chart says (Rank for today): each stock's / pair leg's own-chart up/down — lib/useAbsDirection.
  const dirSyms = useMemo(() => (rank ? allRows.flatMap((r: any) => (r.isBasket ? [] : r.isPair ? splitPairSymbol(r.ticker) ?? [] : [String(r.ticker)])) : []), [allRows, rank]);
  const { get: dirOf } = useAbsDirection(dirSyms);
  const anyPairRow = allRows.some((r: any) => r.isPair);

  // Visible states: those that can occur and have days; the flat / middle ones optionally hidden.
  const visible = useMemo(() => {
    if (!tl || !summary) return cross ? [] : [0, 1, 2];
    return tl.valid.filter((k) => {
      if (summary.share[k] <= 0) return false;
      if (!cfg.hideFlat) return true;
      return cross ? (k / 3 | 0) !== 2 && k % 3 !== 2 : k !== 2;
    });
  }, [tl, summary, cfg.hideFlat, cross]);

  const statsList: readonly string[] = after ? AFT : DUR;
  const crossStat = statsList.includes(cfg.crossStat) ? cfg.crossStat : statsList[0];
  const field = (k: number, s: string) => (after ? `a${k}h${H}${s}` : `s${k}${s}`) + (rel && !isCount(s) ? "Rel" : "");
  /** Course of today's spell at the chosen horizon and basis (shared/macroRegimes regimeCourseAll). */
  const courseOf = (r: any): RegimeCourse | null => r.course?.[H]?.[rel ? "rel" : "abs"] ?? null;
  const spreadField = after ? `asp${H}${rel ? "Rel" : ""}` : rel ? "spreadRel" : "spread";
  const luckField = rel ? "luckRel" : "luck";
  const basisLbl = rel ? " vs Subind" : "";
  const colCtx: RegimeColCtx = { after, h: AFTER_LABEL[H], rel, ...(onMetric ? { metric: mv.metric, unit: mv.unit } : {}) };
  const rankAvgDef = rankAvgCol(onMetric ? { metric: mv.metric, unit: mv.unit } : undefined);
  const statLbl = (s: string) => regimeStatHeader(s, colCtx);
  const thinField = (k: number) => (after ? `a${k}h${H}N` : `s${k}Ep`);

  const filterCols = useMemo<FilterColumn<any>[]>(() => {
    const cols: FilterColumn<any>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
      { key: "course", type: "num", label: regimeCourseFilterLabel(AFTER_LABEL[H]), get: (r) => courseShare(courseOf(r)) },
      { key: "rest", type: "num", label: regimeRestHeader(AFTER_LABEL[H]), get: (r) => courseOf(r)?.restMean ?? null },
    ];
    if (rank) {
      const sf = rel ? "Rel" : "";
      const bl = rel ? " (vs subind)" : "";
      cols.push({ key: "rankScore", type: "num", label: `${RANK_SCORE.header}${bl}`, get: (r) => r[`rankScore${sf}`] ?? null });
      cols.push({ key: "rankAvg", type: "num", label: `${rankAvgDef.header}${bl}`, get: (r) => r[`rankAvg${sf}`] ?? null });
      cols.push({ key: "rankBlocks", type: "num", label: RANK_BLOCKS.header, get: (r) => r[`rankBlocks${sf}`] ?? null });
      cols.push({ key: "chart", type: "cat", label: DIRECTION_FILTER_LABEL, get: (r) => dirFilterOf(dirOf, r) });
      return cols;
    }
    for (const k of visible) for (const s of statsList) {
      if (cross && s !== crossStat) continue;
      const f = field(k, s);
      cols.push({ key: `c${k}${s}`, type: "num", label: regimeStatFilterLabel(names[k], s, colCtx), get: (r) => r[f] ?? null });
    }
    if (!cross) {
      cols.push({ key: "spread", type: "num", label: gapFilterLabel(names[0], names[1], colCtx), get: (r) => r[spreadField] ?? null });
      if (!after) cols.push({ key: "luck", type: "num", label: LUCK_FILTER_LABEL, get: (r) => r[luckField] ?? null });
    }
    return cols;
  }, [visible, statsList, cross, crossStat, names, rel, after, rank, H, basisLbl, spreadField, luckField, mKey, mv.unit, dirOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const cf = useColumnFilters(filterCols, { persistKey: "perf-regimes" });
  const [sortKey, setSortKey] = usePersistedSort("regimes:key", "spread");
  const [sortAsc, setSortAsc] = usePersistedSort("regimes:asc", false);
  const effSortKey = filterCols.some((c) => c.key === sortKey) ? sortKey : rank ? "rankScore" : cross ? (filterCols[2]?.key ?? "ticker") : "spread";
  const sortVal = (r: any, k: string): number | string | null => {
    if (k === "ticker" || k === "name") return String(r[k] ?? "");
    if (k === "spread") return r[spreadField] ?? null;
    if (k === "luck") return r[luckField] ?? null;
    if (k === "course") return courseShare(courseOf(r));
    if (k === "rest") return courseOf(r)?.restMean ?? null;
    if (k === "chart") return dirSortOf(dirOf, r);
    if (k === "rankScore" || k === "rankAvg" || k === "rankBlocks") return r[`${k}${rel ? "Rel" : ""}`] ?? null;
    const m = /^c(\d)([A-Za-z]+)$/.exec(k);
    return m ? r[field(+m[1], m[2])] ?? null : null;
  };
  const shown = useMemo(() => {
    const f = cf.apply(allRows);
    return [...f].sort((a, b) => {
      const x = sortVal(a, effSortKey), y = sortVal(b, effSortKey);
      if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1;
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return sortAsc ? c : -c;
    });
  }, [allRows, cf, effSortKey, sortAsc, rel, after, rank, H, crossStat, dirOf]); // eslint-disable-line react-hooks/exhaustive-deps

  // `hint` = hover definition from lib/regimeColumns (rendered through Hinted; no native title).
  const th = (k: string, text: React.ReactNode, cls = "text-right", hint?: Hint) => (
    <th className={`px-1.5 py-1 font-medium align-bottom ${hint ? "" : "whitespace-nowrap"} ${cls}`} data-col={k}>
      <span className="inline-flex items-center gap-0.5">
        <button className="hover:text-foreground text-left" onClick={() => { if (effSortKey === k) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(k === "ticker" || k === "name" || k === "luck"); } }} data-testid={`rg-sort-${k}`}>
          {hint ? <Hinted id={`rg-col-${k.replace(/^c\d/, "c")}`} hint={hint} span><span className="whitespace-normal leading-tight inline-block max-w-[7rem]">{text}</span></Hinted> : text}{effSortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}
        </button>
        <ColumnFilterButton cf={cf} columnKey={k} rows={allRows} />
      </span>
    </th>
  );

  // ── Row selection: sensitivity target (during) / path panel (after) / matrix (cross) ──
  const [sel, setSel] = useState<string>("");
  const [pathState, setPathState] = useState<number | null>(null);
  const selRow = sel ? allRows.find((r) => r.ticker === sel) : null;
  const selItem = selRow && (selRow.isBasket || selRow.isPair || selRow.priceOnly) ? items.find((i) => i.key === selRow.ticker) : null;
  const scopeTickers = useMemo(() => rows.filter((r) => !r.priceOnly).map((r) => String(r.ticker)), [rows]);
  const showSens = cfg.showSens && !cross;
  const sensQ = useQuery({
    queryKey: ["/perf-regimes-sens", dSpecKey, scopeTickers.join(","), selItem ? "" : sel, ...(mKey ? [mKey] : [])],
    enabled: showSens,
    staleTime: 10 * 60 * 1000,
    placeholderData: (prev: any) => prev,
    queryFn: () => getJson("/api/performance/regimes/sensitivity", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: dSpec, tickers: scopeTickers, ticker: selItem ? undefined : sel || undefined, ...mv.params }) }) as Promise<{ axes: SensAxes; cells: SensCell[]; names: number; ticker: string | null }>,
  });
  const sensOneQ = useQuery({
    queryKey: ["/perf-regimes-sens-one", dSpecKey, selItem?.key ?? "", ...(mKey ? [mKey] : [])],
    enabled: showSens && !!selItem && !!k1.data,
    staleTime: 10 * 60 * 1000,
    queryFn: () => runRegimeWorker<{ axes: SensAxes; cells: SensCell[] }>("sens", { known: k1.data!.known, spec: rSpec, end, item: selItem, ...(cChange ? { change: cChange } : {}), ...(bar !== "daily" ? { bar } : {}) }),
  });

  const loadPath = async (r: any, k: number) => {
    if (!tl) return null;
    const it = items.find((i) => i.key === r.ticker);
    let dates: string[], closes: number[];
    if (it) { dates = it.dates; closes = it.closes; }
    else { const pts = await loadLegCloses(r.ticker, mv.metric); const rs = resampleSeries(pts.map((p) => p.time), pts.map((p) => p.value), bar); dates = rs.dates; closes = rs.values as number[]; }
    if (!dates.length) return null;
    // 1M before → 6M after the start, in this view's bars.
    return episodePaths(dates, closes, labelDates(dates, tl), k, names[k], barsFor(21, bar), barsFor(126, bar), cChange?.mode === "level" ? cChange : undefined);
  };

  usePublishRankSettings("regime", { spec, spec2, basis: cfg.basis }, "Regimes");
  const [valYears, setValYears] = useState(10);
  const valQ = useQuery({
    queryKey: ["/perf-regimes-validate", dSpecKey, dSpec2Key, scopeTickers.join(","), valYears, cfg.basis, ...(mKey ? [mKey] : [])],
    enabled: false,
    queryFn: () => getJson("/api/performance/regimes/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: dSpec, spec2: dSpec2, tickers: scopeTickers, years: valYears, basis: cfg.basis, ...mv.params }) }) as Promise<RankValidateResult & { basis: string; ms: number }>,
  });

  const csv = () => {
    if (rank) {
      const cols = ["ticker", "name", "rankScore", "rankAvg", "rankBlocks", "rankScoreRel", "rankAvgRel", "rankBlocksRel"];
      const lines = shown.map((r) => [...cols.map((c) => { const v = r[c]; return v == null ? "" : typeof v === "number" ? v.toFixed(4) : JSON.stringify(String(v)); }), JSON.stringify(dirCsvOf(dirOf, r))].join(","));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([[[...cols, "chart_says"].join(","), ...lines].join("\n")], { type: "text/csv" }));
      a.download = `regime_rank${barTag}_${end}.csv`;
      a.click();
      return;
    }
    const stats = statsList.filter((s) => !cross || s === crossStat);
    const cols = ["ticker", "name", ...visible.flatMap((k) => stats.flatMap((s) => (isCount(s) ? [field(k, s)] : [(after ? `a${k}h${H}${s}` : `s${k}${s}`), (after ? `a${k}h${H}${s}Rel` : `s${k}${s}Rel`)]))), ...(cross ? [] : after ? [`asp${H}`, `asp${H}Rel`] : ["spread", "spreadRel", "luck", "luckRel"])];
    const head = cols.map((c) => { const m = /^[sa](\d)(?:h\d+)?(.*)$/.exec(c); return m && !c.startsWith("asp") ? `${names[+m[1]]} ${m[2]}` : c; });
    const lines = shown.map((r) => cols.map((c) => { const v = r[c]; return v == null ? "" : typeof v === "number" ? v.toFixed(4) : JSON.stringify(String(v)); }).join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" }));
    a.download = `regimes_${cross ? "cross" : spec.driver}_${cfg.measure}${barTag}_${end}.csv`;
    a.click();
  };

  const loading = serverQ.isLoading || k1.isLoading || (cross && k2.isLoading);
  const err = (serverQ.error ?? k1.error ?? k2.error) as Error | null;
  const busy = serverQ.isFetching || workerQ.isFetching || poQ.isFetching;
  const noRelRows = rel && allRows.some((r) => r.isBasket || r.isPair || r.priceOnly);
  const secondDefault = (): RegimeSpec => (["CPI", "CORE_CPI"].includes(spec.driver) ? REGIME_PRESETS[0].spec : REGIME_PRESETS.find((p) => p.key === "cpi-trend")!.spec);
  const colCount = 2 + (cross ? visible.length : visible.length * statsList.length + (after ? 1 : 2)) + 2;
  // Course of today's spell: ↺ against this name's usual move in the state / ✓ on it.
  const courseCells = (r: any) => {
    const c = courseOf(r);
    return (
      <>
        <td className="px-1.5 text-right whitespace-nowrap border-l border-border" data-testid={`rg-course-${r.ticker}`}>
          {c ? <CourseBadge course={c} bull={c.dir > 0} compact ctx="regime" unit={mv.unit} /> :<span className="text-muted-foreground dark:text-muted-foreground/85" title={summary && summary.daysIn ? `Today's spell is ${summary.daysIn} calendar days old — past the +${AFTER_LABEL[H]} horizon, or this name has no finished past spells${rel && (r.isBasket || r.isPair || r.priceOnly) ? " (no subindustry peers: switch to Absolute)" : ""}` : "No current spell"}>—</span>}
        </td>
        <td className="px-1.5 text-right" data-testid={`rg-rest-${r.ticker}`}>{c ? <CourseRest course={c} bull={c.dir > 0} ctx="regime" unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
      </>
    );
  };

  return (
    <div data-testid="regimes-view" className="text-xs">
      {groupCalls && (
        <PerfGroupCalls
          title={tl && gcState >= 0 ? `in the current regime: ${tl.names[gcState] ?? gcState}${onMetric ? ` · ${mv.metric}` : ""}` : "— no current regime reading"}
          scores={gcScores}
          busy={groupCalls.busy || !tl}
          busyText={groupCalls.busy ? groupCalls.busyText : "Building the regime timeline…"}
          scope={groupCalls.scope}
          fmtScore={(x) => fv(x, 1)}
          scoreNote={`Score = each name's ${onMetric ? `${mv.mode === "level" ? "per-year" : "annualised"} excess change in ${mv.metric}` : "annualised excess return"} vs the equal-weight rest of the scope on past days in today's state (${tl && gcState >= 0 ? tl.names[gcState] : "—"}, ${specLabel(rSpec)}${rSpec2 ? " × " + specLabel(rSpec2) : ""}); the state each day is the one known at the prior close; ≥ ${bs.minDays} ${barUnit} in the state.`}
          validateMsg={groupCalls.bars && tl ? { view: "regimes", bars: groupCalls.bars, tl: { start: tl.start, state: tl.state, names: tl.names, valid: tl.valid }, ...(cChange ? { change: cChange } : {}), ...(bar !== "daily" ? { bar } : {}) } : null}
          outcomeLabel={onMetric ? `the group's excess change in ${mv.metric} over the next month` : "the group's excess return over the next month"}
          rangeFor={gcRangeFor}
          widenDefaults={REGIME_WIDEN_DEFAULTS}
          unit={mv.unit}
          words={groupWords(mv)}
          finding={!onMetric && cfg.preset === REGIME_PRESETS[0].key && !cfg.spec2 ?"Validated 2026-11-13 on prod (10Y yield 91d change, 166 monthly checks 2013–2026): 311 calls came true 51% of the time with a mean excess of −0.70% (t −0.6) — no edge. Read the calls as how groups have behaved in this state, not a forecast." : undefined}
        />
      )}
      {/* Presets */}
      <div className="flex items-center gap-1 flex-wrap px-3 py-1.5 border-b border-border bg-card">
        <span className="font-semibold mr-1">Regimes</span>
        <span className="order-last ml-auto flex items-center gap-2 text-[10px] text-muted-foreground" data-testid="rg-links">
          <a href="#/macro-sensitivity" className="inline-flex items-center gap-0.5 hover:text-foreground" title="Beta of each name to a macro factor (per 100bp) — the sensitivity view of the same question">Macro Sensitivity<ExternalLink className="w-2.5 h-2.5" /></a>
          <a href="#/macro-regime" className="inline-flex items-center gap-0.5 hover:text-foreground" title="The macro tape itself: growth × inflation quadrants">Macro Regime<ExternalLink className="w-2.5 h-2.5" /></a>
          <AlertMeButton screenId="macro-regime-flip" route="/performance" defaultName={`Regime flip · ${specLabel(spec)}${spec2 ? ` × ${specLabel(spec2)}` : ""}${onMetric ? ` (${mv.metric})` : ""}`}
            // Optional outcome metric (absent = price): the "best before" list ranks on it.
            getSpec={() => ({ spec: { spec, spec2, basis: cfg.basis, ...(onMetric ? { metric: mv.metric, change: mv.mode } : {}), ...(bar !== "daily" ? { bar } : {}) }, summary: `Every night: label ${specLabel(spec)}${spec2 ? ` crossed with ${specLabel(spec2)}` : ""}; alert when it enters a new state, with the names that ranked best in that state before${onMetric ? ` on ${mv.label}` : ""}.` })}
            // Reopen: Regimes view with these settings and the outcome metric (absent = price).
            presetKey={REGIME_ALERT_KEY}
            getConfig={() => ({ regimes: cfg, ...(onMetric ? { metric: mv.metric, changeMode: mv.mode } : {}), ...(bar !== "daily" ? { barMode: bar } : {}) })}
            testIdPrefix="rg-alert" />
        </span>
        {REGIME_PRESETS.map((p) => (
          <button key={p.key} onClick={() => setCfg({ spec: p.spec, preset: p.key })}
            className={`px-2 py-0.5 rounded border text-[11px] ${cfg.preset === p.key ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
            data-testid={`rg-preset-${p.key}`}>{p.label}</button>
        ))}
      </div>

      <ParamBar spec={spec} setSpec={(s) => setCfg({ spec: s, preset: null })} catalog={catalogQ.data ?? []} testPrefix="rg" resolvedLabel={k1.data?.resolved ? driverOf(withMeta(spec, k1.data.resolved)).label : undefined}
        lead={cross ? <span className="text-[11px] font-semibold text-foreground mr-1">Regime A</span> : null} />
      {spec2 && (
        <ParamBar spec={spec2} setSpec={(s) => setCfg({ spec2: s })} catalog={catalogQ.data ?? []} testPrefix="rg2" resolvedLabel={k2.data?.resolved ? driverOf(withMeta(spec2, k2.data.resolved)).label : undefined}
          lead={<span className="flex items-center gap-1 mr-1">
            <span className="text-[11px] font-semibold text-foreground">× Regime B</span>
            <select value="" onChange={(e) => { const p = REGIME_PRESETS.find((x) => x.key === e.target.value); if (p) setCfg({ spec2: p.spec }); }} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="rg2-preset">
              <option value="">preset…</option>
              {REGIME_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </span>}
          trail={<button onClick={() => setCfg({ spec2: null })} className="text-muted-foreground hover:text-foreground" title="Stop crossing" data-testid="rg2-remove"><X className="w-3.5 h-3.5" /></button>} />
      )}

      {/* View controls */}
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap px-3 py-1.5 border-b border-border bg-card/40" data-testid="rg-view">
        {!spec2 && (
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setCfg({ spec2: secondDefault() })} data-testid="rg-cross-add" title="Cross with a second regime: each name's returns in every combination, e.g. rates up AND inflation cooling">
            <Plus className="w-3 h-3 mr-1" />Cross with…
          </Button>
        )}
        <div className="flex items-center bg-muted rounded p-0.5" data-testid="rg-measure">
          {([["during", "While in regime", "Returns on days spent in each state"], ["after", "After it starts", "Forward returns from the first close of each new spell of a state"], ["rank", "Rank for today", "Rank names by how they did, from their own past spells, in TODAY's state — with a walk-forward Validate"]] as const).map(([k, l, t]) => (
            <button key={k} title={t} onClick={() => setCfg({ measure: k })} className={`px-2 py-0.5 rounded text-[11px] ${cfg.measure === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`rg-measure-${k}`}>{l}</button>
          ))}
        </div>
        {(
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground" title={after ? "Forward horizon after each start (and of the “Regime: on track?” column)" : "Horizon of the “Regime: on track?” column: does today's spell keep this name's usual move over the first +1W / +1M / +3M / +6M?"}>{after ? "horizon" : "course horizon"}
            {AFTER_H.map((h) => (
              <button key={h} onClick={() => setCfg({ horizon: h })} className={`px-1.5 py-0.5 rounded border text-[10px] ${H === h ? "border-primary bg-primary/15 text-foreground" : "border-border"}`} data-testid={`rg-h-${h}`}>+{AFTER_LABEL[h]}</button>
            ))}
          </span>
        )}
        {!loading && !err && <LiveTally counts={tallyLive(shown.map((r) => trackOfCourse(courseOf(r))))} noun={`current spells (+${AFTER_LABEL[H]} horizon)`} expected="each name's usual move in this state" testId="rg-live-tally" updating={busy} />}
        {cross && !rank && (
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">cells show
            <select value={crossStat} onChange={(e) => setCfg({ crossStat: e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid="rg-cross-stat">
              {statsList.map((s) => <option key={s} value={s}>{statLbl(s)}</option>)}
            </select>
          </label>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex items-center bg-muted rounded p-0.5" data-testid="rg-basis">
            {([["rel", "vs Subind", "Return minus the self-excluded subindustry peer mean, same days — who does better than its peers in the regime (REITs as a group all react to rates)"], ["abs", "Absolute", "The name's own return"]] as const).map(([k, l, t]) => (
              <button key={k} title={t} onClick={() => setCfg({ basis: k })} className={`px-2 py-0.5 rounded text-[11px] ${cfg.basis === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`rg-basis-${k}`}>{l}</button>
            ))}
          </div>
          <label className="flex items-center gap-1 text-[11px]" title="Hide the flat / middle state (and its combinations)"><input type="checkbox" checked={cfg.hideFlat} onChange={(e) => setCfg({ hideFlat: e.target.checked })} data-testid="rg-hide-flat" /> hide flat / middle</label>
          <Button size="sm" variant={showSens ? "default" : "outline"} className="h-6 px-2 text-[11px]" disabled={cross} onClick={() => setCfg({ showSens: !cfg.showSens })} data-testid="rg-sens-toggle"
            title={cross ? "Sensitivity works on a single regime" : "How the spread changes as you move the regime's two main parameters"}>
            <SlidersHorizontal className="w-3 h-3 mr-1" />Sensitivity
          </Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!shown.length} onClick={csv} data-testid="rg-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>
        </div>
      </div>

      {/* Regime strips + summary */}
      {tl1 && <RegimeStrip tl={tl1} end={end} spec={rSpec} label={cross ? "A" : undefined} testId="rg-strip" />}
      {tl2 && rSpec2 && <RegimeStrip tl={tl2} end={end} spec={rSpec2} label="B" testId="rg-strip2" />}
      {cross && tl && summary && (
        <div className="px-3 py-1 border-b border-border text-[11px]" data-testid="rg-cross-today">
          Both today: <b>{summary.today >= 0 ? names[summary.today] : "no reading"}</b>{summary.since && <span className="text-muted-foreground"> since {summary.since} ({summary.daysIn}d)</span>}
        </div>
      )}
      <div className="px-3 py-1 text-[10px] text-amber-400 dark:text-amber-400/90 border-b border-border" data-testid="rg-caveat">
        {rank
          ? `Rank for today: each name scored on its own past ${blockWord} blocks in today's state (${summary && summary.today >= 0 ? names[summary.today] : "—"}) — t-stat of the block returns, shrunk when there are few blocks. Run Validate to see whether this has ranked names well before; compare it with the placebo.`
          : after
          ? "After it starts: forward returns from the first close of each new spell. Starts close together overlap; Starts counts those whose horizon has finished. \"vs any day\" = minus the average forward return from any day. Few starts — read Starts before the average."
          : "Regimes are long and few: count Spells, not days. One cycle (e.g. 2022's hikes) can carry a whole column. Chance of gap = share of time-shifted copies of this regime series that produce a gap at least this wide; under 0.05 is unusual, but with ~100 names on screen some will be by chance."}
        {cross && <span> Crossing splits history into up to 9 cells, so each has fewer spells — faded cells have fewer than {MIN_EPISODES}.</span>}
        {noRelRows && <span className="text-muted-foreground"> Baskets, pairs and names outside the workbook have no subindustry peers — switch to Absolute for their numbers.</span>}
      </div>
      {onMetric && (
        <div className="px-3 py-1 text-[10px] border-b border-border text-muted-foreground" data-testid="rg-metric-note">
          <b className="text-foreground">Outcome: {mv.label}.</b>{" "}
          {mv.mode === "level"
            ? `Level changes are added up, not compounded: "Per year" = the average ${barAdj} change × ${bs.perYear}, months and after-start figures are sums of changes, all in ${mv.unit || "the metric's own units"}.`
            : `% changes of ${mv.metric}, compounded like price.`}
          {" "}Up = {mv.words.up.toLowerCase()}, down = {mv.words.down.toLowerCase()}{mv.words.upGood === false ? " (a rise shows red)" : ""}. The regime itself (the driver) is unchanged.
          {noMetricRows.length > 0 && <span title={noMetricRows.join(", ")}> {noMetricRows.length} name{noMetricRows.length === 1 ? "" : "s"} with no {mv.metric} left out: {noMetricRows.slice(0, 10).join(", ")}{noMetricRows.length > 10 ? ` … +${noMetricRows.length - 10}` : ""}.</span>}
          {composites.length === 0 ? null : <span> Basket rows use each basket's weighted-average {mv.metric}; pair rows are price only for now and are left out.</span>}
        </div>
      )}

      {cross && !rank && tl?.cross && summary && (
        <CrossMatrix tl={tl} summary={summary} rows={shown} sel={selRow} field={(k) => field(k, crossStat)} stat={crossStat} statLbl={statLbl(crossStat)} basisLbl={isCount(crossStat) ? "" : basisLbl} hideFlat={cfg.hideFlat} fv={fv} tv={tv} upGreen={mv.upGreen} />
      )}

      {showSens && (
        <SensitivityPanel
          q={selItem ? sensOneQ : sensQ} rel={rel && !selItem} names={names} target={sel} setTarget={setSel}
          options={allRows.map((r) => r.ticker)} isComposite={!!selItem}
          onPick={(patch) => setCfg({ spec: normalizeSpec({ ...spec, ...patch }), preset: null })}
          fv={fv} upGreen={mv.upGreen} unitLbl={mv.unit === "%" ? "%/yr" : `${mv.unit || "chg"}/yr`}
        />
      )}

      {err && <div className="px-3 py-3 text-[11px] text-rose-400" data-testid="rg-error">{err.message}</div>}
      {loading && !err && <div className="flex items-center gap-2 px-3 py-6 text-muted-foreground justify-center"><Loader2 className="w-3.5 h-3.5 animate-spin" />Labelling regimes and pricing every name…</div>}

      {!loading && !err && (
        <>
          {rank && <ValidatePanel q={valQ} years={valYears} setYears={setValYears} rel={rel} todayName={summary && summary.today >= 0 ? names[summary.today] : null} unit={mv.unit} metric={onMetric ? mv.metric : undefined} />}
          <ColumnFilterBar cf={cf} shown={shown.length} total={allRows.length} className="px-3 py-1 border-b border-border bg-card/30" />
          <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
            {rank ? (
              <table className="w-full text-xs" data-testid="rg-rank-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-1.5 py-1 text-right font-medium align-bottom" data-col="rank"><Hinted id="rg-col-rank" hint={RANK_POS.hint} span><span>{RANK_POS.header}</span></Hinted></th>
                    {th("ticker", "Ticker", "text-left")}
                    {th("name", "Name", "text-left")}
                    {th("rankScore", RANK_SCORE.header, "text-right", { ...rankScoreHint(onMetric ? { metric: mv.metric } : undefined), note: regimeStatHint("Avg", { ...colCtx, after: false, h: "" }).note })}
                    {th("rankAvg", rankAvgDef.header, "text-right", { ...rankAvgDef.hint, note: regimeStatHint("Avg", { ...colCtx, after: false, h: "" }).note })}
                    {th("rankBlocks", RANK_BLOCKS.header, "text-right", RANK_BLOCKS.hint)}
                    {th("course", courseHead(AFTER_LABEL[H]), "text-right border-l border-border")}
                    {th("rest", restHead(AFTER_LABEL[H]), "text-right")}
                    {th("chart", DIRECTION_HEADER, "text-left", dirHint(anyPairRow))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => {
                    const f = rel ? "Rel" : "";
                    const comp = compositeChartSymbol(r, basketIdByName);
                    const sym = comp ? comp.sym : r.isBasket ? null : r.ticker;
                    return (
                      <tr key={r.ticker} className="border-b border-border/40 hover:bg-muted/40" data-testid={`rg-rank-row-${r.ticker}`}>
                        <td className="px-1.5 py-1 text-right font-mono text-muted-foreground">{i + 1}</td>
                        <td className={`px-1.5 font-mono font-semibold whitespace-nowrap ${r.isBasket ? "text-amber-300" : ""}`}>{r.ticker}<OpenInChartsButton ticker={sym} label={comp?.label} source="Event Lab · Regime Rank" testId={`rg-rank-chart-${r.ticker}`} className="ml-1.5" /></td>
                        <td className="px-1.5 text-muted-foreground max-w-[220px] truncate" title={r.name}>{r.name}</td>
                        <td className={`px-1.5 text-right font-mono tabular-nums font-semibold ${tv(r[`rankScore${f}`])}`} data-testid={`rg-rank-score-${r.ticker}`}>{fmt(r[`rankScore${f}`], 2)}</td>
                        <td className={`px-1.5 text-right font-mono tabular-nums ${tv(r[`rankAvg${f}`])}`}>{fv(r[`rankAvg${f}`], 2)}</td>
                        <td className="px-1.5 text-right font-mono tabular-nums text-muted-foreground">{fmt(r[`rankBlocks${f}`])}</td>
                        {courseCells(r)}
                        <td className="px-1.5"><ChartSaysCell get={dirOf} r={r} testId={`rg-chart-says-${r.ticker}`} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
            <table className="w-full text-xs" data-testid="rg-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border text-muted-foreground">
                {!cross && (
                  <tr>
                    <th colSpan={2} className="px-1.5 py-0.5 text-left text-[10px] font-normal">{busy && <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />updating…</span>}</th>
                    {visible.map((k) => (
                      <th key={k} colSpan={statsList.length} className={`px-1.5 py-0.5 text-center text-[11px] font-semibold border-l border-border ${STATE_TEXT[k]}`} data-testid={`rg-state-head-${k}`}>
                        {names[k]}{summary?.today === k ? " · now" : ""}
                        <span className="font-normal text-muted-foreground"> · {after ? `after it starts${rel ? ", vs subind" : ""}` : `while in it${rel ? ", vs subind" : ""}`}</span>
                      </th>
                    ))}
                    <th colSpan={after ? 1 : 2} className="px-1.5 py-0.5 text-center text-[11px] font-semibold border-l border-border">{names[0]} − {names[1]}</th>
                  </tr>
                )}
                {cross && (
                  <tr>
                    <th colSpan={2} className="px-1.5 py-0.5 text-left text-[10px] font-normal">{busy && <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />updating…</span>}</th>
                    <th colSpan={visible.length} className="px-1.5 py-0.5 text-center text-[11px] font-semibold border-l border-border" data-testid="rg-cross-stat-head">
                      {statLbl(crossStat)}{rel && !isCount(crossStat) ? " · vs subind" : ""} <span className="font-normal text-muted-foreground">· each column = regime A state / regime B state</span>
                    </th>
                  </tr>
                )}
                <tr>
                  {th("ticker", "Ticker", "text-left")}
                  {th("name", "Name", "text-left")}
                  {cross
                    ? visible.map((k) => th(`c${k}${crossStat}`, <span className="inline-block leading-tight text-[10px]" data-testid={`rg-cell-head-${k}`}><span className={STATE_TEXT[(k / 3) | 0]}>{tl?.cross?.names1[(k / 3) | 0]}</span><br /><span className={STATE_TEXT[k % 3]}>{tl?.cross?.names2[k % 3]}</span>{summary?.today === k ? <span className="text-foreground"> · now</span> : null}</span>, "text-right border-l border-border", { ...regimeStatHint(crossStat, colCtx), does: `${names[k]}: ${regimeStatHint(crossStat, colCtx).does}` }))
                    : visible.map((k) => (
                      <Fragment key={k}>
                        {statsList.map((s, si) => <Fragment key={s}>{th(`c${k}${s}`, statLbl(s), `text-right ${si === 0 ? "border-l border-border" : ""}`, regimeStatHint(s, colCtx))}</Fragment>)}
                      </Fragment>
                    ))}
                  {!cross && th("spread", gapHeader(colCtx), "text-right border-l border-border", gapHint(names[0], names[1], colCtx))}
                  {!cross && !after && th("luck", LUCK_HEADER, "text-right", LUCK_HINT)}
                  {th("course", courseHead(AFTER_LABEL[H]), "text-right border-l border-border")}
                  {th("rest", restHead(AFTER_LABEL[H]), "text-right")}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const comp = compositeChartSymbol(r, basketIdByName);
                  const sym = comp ? comp.sym : r.isBasket ? null : r.ticker;
                  const luck = r[luckField];
                  const isSel = sel === r.ticker;
                  const cellStats = cross ? [crossStat] : statsList;
                  return (
                    <Fragment key={r.ticker}>
                      <tr className={`border-b border-border/40 cursor-pointer ${isSel ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-muted/40"}`}
                        onClick={() => { setSel(isSel && after ? "" : r.ticker); if (after) setPathState(pathState ?? visible[0] ?? 0); }}
                        title={after ? "Show every start's path" : cross ? "Show this name in the matrix" : "Use this name in the sensitivity grid"}
                        data-testid={`rg-row-${r.ticker}`}>
                        <td className={`px-1.5 py-1 font-mono font-semibold whitespace-nowrap ${r.isBasket ? "text-amber-300" : ""}`}>
                          {r.ticker}
                          <span onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={sym} label={comp?.label} source="Event Lab · Regimes" testId={`rg-chart-${r.ticker}`} className="ml-1.5" /></span>
                          {tl1 && !cross && sym && (
                            <button className="ml-1 inline-flex items-center text-muted-foreground hover:text-primary align-middle"
                              title={`Period in Charts: ${r.ticker} with every ${tl1.names[0]} (amber) and ${tl1.names[1]} (blue) spell shaded`}
                              onClick={(e) => { e.stopPropagation(); openPeriodInCharts(sym, `${r.ticker} · ${specLabel(rSpec)}`, "Event Lab · Regimes", spells(tl1).map((s) => ({ from: s.from, to: s.to, state: s.state, label: tl1.names[s.state] })), "Max"); }}
                              data-testid={`rg-period-${r.ticker}`}>
                              <CalendarRange className="w-3 h-3" />
                            </button>
                          )}
                        </td>
                        <td className="px-1.5 text-muted-foreground max-w-[180px] truncate" title={r.name}>{r.name}</td>
                        {visible.map((k) => cellStats.map((s, si) => {
                          const v = r[field(k, s)];
                          const thin = (r[thinField(k)] ?? 0) < MIN_EPISODES;
                          const days = r[`s${k}Days`];
                          return (
                            <td key={`${k}${s}`} className={`px-1.5 text-right font-mono tabular-nums ${si === 0 ? "border-l border-border" : ""} ${isCount(s) || s === "Win" ? "text-muted-foreground" : tv(v)} ${thin ? "opacity-40" : ""}`}
                              title={after ? `${names[k]}: ${fmt(r[`a${k}Starts`])} starts, ${fmt(r[`a${k}h${H}N`])} with +${AFTER_LABEL[H]} finished${thin ? ` — thin: fewer than ${MIN_EPISODES}` : ""}`
                                : `${fmt(days)} ${onMetric ? "change" : "return"} days in ${names[k]} across ${fmt(r[`s${k}Ep`])} spells${thin ? ` — thin: fewer than ${MIN_EPISODES} spells` : ""}${(days ?? 0) < MIN_DAYS ? ` — under ${MIN_DAYS} days, no annualised figure` : ""}`}
                              data-testid={`rg-cell-${r.ticker}-c${k}${s}`}>
                              {isCount(s) || s === "Win" ? fmt(v) : fv(v, s === "Ann" ? 1 : 2)}
                            </td>
                          );
                        }))}
                        {!cross && <td className={`px-1.5 text-right font-mono tabular-nums font-semibold border-l border-border ${tv(r[spreadField])} ${(r[thinField(0)] ?? 0) < MIN_EPISODES || (r[thinField(1)] ?? 0) < MIN_EPISODES ? "opacity-40" : ""}`} data-testid={`rg-cell-${r.ticker}-spread`}>{fv(r[spreadField], after ? 2 : 1)}</td>}
                        {!cross && !after && <td className={`px-1.5 text-right font-mono tabular-nums ${luck != null && luck < 0.05 ? "text-emerald-400 font-semibold" : "text-muted-foreground"}`} data-testid={`rg-cell-${r.ticker}-luck`}>{luck == null ? "—" : luck.toFixed(2)}</td>}
                        {courseCells(r)}
                      </tr>
                      {after && isSel && tl && (
                        <tr className="border-b border-border" data-testid={`rg-path-row-${r.ticker}`}>
                          <td colSpan={colCount} className="p-0">
                            <PathPanel
                              ticker={r.ticker} name={r.name}
                              title={`After ${names[pathState ?? visible[0] ?? 0]} starts`}
                              subtitle={`each start, −1M … +6M ${bar === "daily" ? "trading days" : `in ${bar} bars`}, rebased at the start ${onMetric ? "value" : "close"}`}
                              queryKey={["/perf-regimes-path", dSpecKey, dSpec2Key, r.ticker, pathState ?? visible[0] ?? 0, ...(onMetric ? [mKey, mv.spec.scale] : [])]}
                              unit={mv.unit}
                              metric={onMetric ? mv.metric : undefined}
                              load={() => loadPath(r, pathState ?? visible[0] ?? 0)}
                              keys={visible.map((k) => names[k])}
                              activeKey={names[pathState ?? visible[0] ?? 0]}
                              onKey={(key) => setPathState(visible.find((k) => names[k] === key) ?? 0)}
                              onClose={() => setSel("")}
                              tableNote={`The bold average uses starts with the full +6M finished; the table's absolute Avg at +${AFTER_LABEL[H]} uses every start whose +${AFTER_LABEL[H]} has finished, so the two can differ a little. Amber = a start still running.`}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            )}
          </div>
          {!shown.length && <div className="text-center py-6 text-muted-foreground" data-testid="rg-empty">{allRows.length ? "No rows match the column filters." : "No names in scope."}</div>}
        </>
      )}
    </div>
  );
}

// ─── Regime Rank Validate (R4) ───────────────────────────────────────────────

function ValidatePanel({ q, years, setYears, rel, todayName, unit = "%", metric }: {
  q: { data?: RankValidateResult & { basis: string; ms: number }; isFetching: boolean; error: unknown; refetch: () => unknown };
  years: number; setYears: (y: number) => void; rel: boolean; todayName: string | null;
  /** Outcome metric (M2): the top − bottom spread is in its unit. */
  unit?: OutU; metric?: string;
}) {
  const v = q.data;
  const r1 = v?.real[0];
  const verdict = !v || !r1 || r1.icT === null ? null
    : r1.icT >= 2 && r1.icT > 1.5 * (v.placeboMedAbsT[0] ?? 0) ? "Has ranked names in the right order before, beyond what shifted regimes give"
    : r1.icT > 0 ? "No reliable edge: within what time-shifted regimes produce by chance"
    : "No edge: the names that did well in this state before did not keep doing better";
  return (
    <div className="px-3 py-2 border-b border-border bg-card/30 space-y-1.5" data-testid="rg-validate">
      <div className="flex items-center gap-2 flex-wrap text-[11px]">
        <b>Validate</b>
        <span className="text-muted-foreground">walk the rank forward: at each month-end, take the state then, score every name on blocks completed by then{rel ? " (vs Subind)" : ""}, and measure the next 1M / 3M{metric ? ` change in ${metric}` : ""}. Placebo = the same walk with the regime series shifted in time (5 shifts).</span>
        <label className="flex items-center gap-1 ml-auto">last
          <select value={years} onChange={(e) => setYears(+e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="rg-val-years">
            {[5, 8, 10, 0].map((y) => <option key={y} value={y}>{y ? `${y} yrs` : "all history"}</option>)}
          </select>
        </label>
        <Button size="sm" className="h-6 px-2 text-[11px]" disabled={q.isFetching} onClick={() => q.refetch()} data-testid="rg-val-run">
          {q.isFetching ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Play className="w-3 h-3 mr-1" />}Run
        </Button>
      </div>
      {q.error ? <div className="text-[11px] text-rose-400" data-testid="rg-val-error">{(q.error as Error).message}</div> : null}
      {v && (
        <>
          <div className="text-[11px]" data-testid="rg-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">· {v.names} names · {v.rebalances} month-ends {v.from} → {v.to} · {(v.ms / 1000).toFixed(1)}s{todayName ? ` · today's state: ${todayName}` : ""}</span></div>
          <RankCorrTable testId="rg-val-table" rowHeader={{ label: "Horizon", hint: "Forward horizon tested, with the number of month-end dates behind it." }}
            horizons={[""]} stats={["ic", "icT", "icPos", "spread", "spreadT"]} bucket="fifth" periods="dates" spreadUnit={unit}
            extra={[{ col: "chance-t", label: G.chanceAbsT, hint: { ...GH.chanceAbsT(), does: "Median |rank corr. t| across the 5 time-shifted regime series: what chance looks like here." } }]}
            rows={v.real.map((h, hi) => ({
              testId: `rg-val-h${h.h}`,
              label: <>+{AFTER_LABEL[h.h]} <span className="text-muted-foreground">({h.dates} dates)</span></>,
              cells: [{ ic: h.icMean, icT: h.icT, icPos: h.icHit, spread: h.lsMean, spreadT: h.lsT }],
              extra: [<span key="c" className="text-muted-foreground">{v.placeboMedAbsT[hi] == null ? "—" : v.placeboMedAbsT[hi]!.toFixed(2)}</span>],
            }))} />
        </>
      )}
    </div>
  );
}

// ─── Parameter bar (one per regime) ──────────────────────────────────────────

function ParamBar({ spec, setSpec, catalog, testPrefix: tp, lead, trail, resolvedLabel }: {
  spec: RegimeSpec; setSpec: (s: RegimeSpec) => void; catalog: CatalogEntry[]; testPrefix: string;
  lead?: React.ReactNode; trail?: React.ReactNode; resolvedLabel?: string;
}) {
  const drv = driverOf(spec);
  const set = (p: Partial<RegimeSpec>) => setSpec(normalizeSpec({ ...spec, ...p }));
  const unit = drv.changeUnit === "%chg" ? "%" : drv.changeUnit;
  const custom = spec.driver === "CUSTOM" ? spec.custom : undefined;
  const seriesValue = custom ? (custom.kind === "ticker" ? "__ticker" : "__fred") : spec.driver;
  const pickBuiltin = (d: Exclude<DriverId, "CUSTOM">) => setSpec(normalizeSpec({ ...spec, driver: d, custom: undefined, transform: DRIVERS[d].index ? "yoy" : "level", ...DRIVERS[d].def, confirmDays: defaultConfirm(d) }));
  const pickCustom = (c: { kind: "fred" | "ticker"; id: string; label?: string; freq?: string; unit?: string }) => {
    const cu = { kind: c.kind, id: c.id, label: c.label ?? c.id, freq: (["D", "W", "M", "Q"].includes(c.freq ?? "") ? c.freq : "D") as Freq, unit: c.unit ?? "" };
    const d = driverOf({ driver: "CUSTOM", custom: cu });
    // Custom series have no natural lines: start on "vs own history".
    setSpec(normalizeSpec({ ...spec, driver: "CUSTOM", custom: cu, mode: spec.mode === "level" ? "percentile" : spec.mode, ...d.def, confirmDays: defaultConfirm({ driver: "CUSTOM", custom: cu }) }));
  };
  const [tickerDraft, setTickerDraft] = useState(custom?.kind === "ticker" ? custom.id : "");
  useEffect(() => { if (custom?.kind === "ticker") setTickerDraft(custom.id); }, [custom?.kind, custom?.id]);
  const byCat = useMemo(() => {
    const m = new Map<string, CatalogEntry[]>();
    for (const c of catalog) { const a = m.get(c.category || "Other") ?? []; a.push(c); m.set(c.category || "Other", a); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalog]);
  return (
    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap px-3 py-1.5 border-b border-border bg-card/40" data-testid={`${tp}-params`}>
      {lead}
      <label className="flex items-center gap-1 text-[11px] text-muted-foreground">Series
        <select value={seriesValue} onChange={(e) => {
          const v = e.target.value;
          if (v === "__fred") pickCustom({ kind: "fred", id: catalog.find((c) => c.id === "VIXCLS")?.id ?? catalog[0]?.id ?? "DGS10", label: "VIX", freq: "D", unit: "Idx" });
          else if (v === "__ticker") pickCustom({ kind: "ticker", id: tickerDraft || "TLT" });
          else pickBuiltin(v as Exclude<DriverId, "CUSTOM">);
        }} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid={`${tp}-driver`}>
          {Object.values(DRIVERS).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          <option value="__fred">Other FRED series…</option>
          <option value="__ticker">A ticker (its price)…</option>
        </select>
      </label>
      {custom?.kind === "fred" && (
        <select value={custom.id} onChange={(e) => { const c = catalog.find((x) => x.id === e.target.value); if (c) pickCustom({ kind: "fred", id: c.id, label: c.label, freq: c.freq, unit: c.unit }); }}
          className="h-6 max-w-[260px] bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid={`${tp}-fred`}>
          {!catalog.some((c) => c.id === custom.id) && <option value={custom.id}>{custom.label || custom.id}</option>}
          {byCat.map(([cat, list]) => <optgroup key={cat} label={cat}>{list.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.id})</option>)}</optgroup>)}
        </select>
      )}
      {custom?.kind === "ticker" && (
        <Input value={tickerDraft} onChange={(e) => setTickerDraft(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === "Enter" && tickerDraft.trim()) pickCustom({ kind: "ticker", id: tickerDraft.trim() }); }}
          onBlur={() => { if (tickerDraft.trim() && tickerDraft.trim() !== custom.id) pickCustom({ kind: "ticker", id: tickerDraft.trim() }); }}
          placeholder="e.g. TLT, ^VIX, VNQ" className="h-6 w-28 text-[11px] font-mono" data-testid={`${tp}-ticker`} title="Any workbook name or Yahoo symbol; press Enter" />
      )}
      {custom?.kind === "ticker" && (
        <GlobalPickButton testId={`${tp}-ticker-global`} className="h-6" onPick={(sym) => { setTickerDraft(sym); pickCustom({ kind: "ticker", id: sym }); }} />
      )}
      {custom && resolvedLabel && <span className="text-[10px] text-muted-foreground" data-testid={`${tp}-resolved`}>{resolvedLabel}{drv.changeUnit === "%chg" ? " · changes in %" : ""}</span>}
      {drv.index && (
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground">as
          <select value={spec.transform} onChange={(e) => set({ transform: e.target.value as Transform })} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid={`${tp}-transform`}>
            <option value="yoy">YoY %</option>
            <option value="ann3m">3M annualised %</option>
            <option value="ann6m">6M annualised %</option>
          </select>
        </label>
      )}
      <div className="flex items-center bg-muted rounded p-0.5" data-testid={`${tp}-mode`}>
        {([["direction", "Direction", "Rising / falling: the change over a window, with a flat band"], ["level", "Level", "Above / below fixed lines"], ["percentile", "vs own history", "High / low against the series' own PAST values"]] as [RegimeMode, string, string][]).map(([k, l, t]) => (
          <button key={k} title={t} onClick={() => set({ mode: k })} className={`px-2 py-0.5 rounded text-[11px] ${spec.mode === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`${tp}-mode-${k}`}>{l}</button>
        ))}
      </div>
      {spec.mode === "direction" && (
        <>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">change over
            {[[30, "1M"], [61, "2M"], [91, "3M"], [182, "6M"], [365, "12M"]].map(([d, l]) => (
              <button key={d} onClick={() => set({ lookbackDays: d as number })} className={`px-1.5 py-0.5 rounded border text-[10px] ${spec.lookbackDays === d ? "border-primary bg-primary/15 text-foreground" : "border-border"}`} data-testid={`${tp}-lb-${l}`}>{l}</button>
            ))}
            <NumField value={spec.lookbackDays} onChange={(v) => set({ lookbackDays: v })} min={5} max={730} w="w-14" testId={`${tp}-lookback`} title="Calendar days" />d
          </span>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title={`A change within ± this many ${unit} counts as ${drv.dirNames[2]}`}>flat band ±
            <NumField value={spec.band} onChange={(v) => set({ band: Math.max(0, v) })} step={drv.changeUnit === "bp" ? 5 : drv.changeUnit === "%chg" ? 1 : 0.05} min={0} testId={`${tp}-band`} />{unit}
          </label>
        </>
      )}
      {spec.mode === "level" && (
        <>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">upper ≥<NumField value={spec.hi} onChange={(v) => set({ hi: v })} step={0.25} testId={`${tp}-hi`} />{drv.unit}</label>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Set equal to the upper line for two states">lower &lt;<NumField value={spec.lo} onChange={(v) => set({ lo: v })} step={0.25} testId={`${tp}-lo`} />{drv.unit}</label>
        </>
      )}
      {spec.mode === "percentile" && (
        <>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">vs past
            <select value={spec.pctYears} onChange={(e) => set({ pctYears: +e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid={`${tp}-pct-years`}>
              {[3, 5, 10, 0].map((y) => <option key={y} value={y}>{y ? `${y} yrs` : "all history"}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">high ≥<NumField value={spec.pctHi} onChange={(v) => set({ pctHi: v })} min={1} max={99} w="w-12" testId={`${tp}-pct-hi`} />th pct</label>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">low ≤<NumField value={spec.pctLo} onChange={(v) => set({ pctLo: v })} min={1} max={99} w="w-12" testId={`${tp}-pct-lo`} />th</label>
        </>
      )}
      <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="A new state must hold this many calendar days before it takes over — stops daily noise around a line from flipping the regime back and forth">confirm
        <NumField value={spec.confirmDays} onChange={(v) => set({ confirmDays: Math.max(0, Math.round(v)) })} min={0} max={120} w="w-14" testId={`${tp}-confirm`} />days
      </label>
      {trail && <span className="ml-auto">{trail}</span>}
    </div>
  );
}

// ─── Regime strip ────────────────────────────────────────────────────────────

function RegimeStrip({ tl, end, spec, label, testId }: { tl: Timeline; end: string; spec: RegimeSpec; label?: string; testId: string }) {
  const sp = useMemo(() => spells(tl), [tl]);
  const summary = useMemo(() => timelineSummary(tl), [tl]);
  const names = tl.names;
  const t0 = Date.parse(tl.start), t1 = Date.parse(end);
  const W = 1000, Hh = 44;
  const xOf = (iso: string) => ((Date.parse(iso) - t0) / Math.max(1, t1 - t0)) * W;
  const line = useMemo(() => {
    const pts: [number, number][] = [];
    for (let i = 0; i < tl.x.length; i += 7) if (Number.isFinite(tl.x[i])) pts.push([i, tl.x[i]]);
    if (!pts.length) return "";
    const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
    const n = tl.x.length;
    return pts.map(([i, v]) => `${((i / Math.max(1, n - 1)) * W).toFixed(1)},${(Hh - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (Hh - 8)).toFixed(1)}`).join(" ");
  }, [tl]);
  const years: number[] = [];
  for (let y = +tl.start.slice(0, 4) + 1; y <= +end.slice(0, 4); y++) years.push(y);
  const DRV = driverOf(spec);
  const cu = DRV.changeUnit === "%chg" ? "%" : DRV.changeUnit;
  const metricTxt = summary.metric == null ? "" : spec.mode === "direction" ? ` · ${spec.lookbackDays}d change ${summary.metric >= 0 ? "+" : ""}${summary.metric.toFixed(DRV.changeUnit === "pp" ? 2 : DRV.changeUnit === "%chg" ? 1 : 0)}${cu}` : spec.mode === "percentile" ? ` · ${summary.metric.toFixed(0)}th percentile` : "";
  const valueTxt = summary.value == null ? "" : DRV.changeUnit === "%chg" && !DRV.unit ? summary.value.toFixed(2) : `${summary.value.toFixed(2)}${DRV.unit}`;
  return (
    <div className="px-3 py-1.5 border-b border-border" data-testid={testId}>
      <div className="flex items-center gap-3 flex-wrap text-[11px] mb-1">
        {label && <b className="text-foreground">{label}</b>}
        <span data-testid={`${testId}-today`}>Today: <b className={summary.today >= 0 ? STATE_TEXT[summary.today] : ""}>{summary.today >= 0 ? names[summary.today] : "no reading"}</b>
          {summary.since && <span className="text-muted-foreground"> since {summary.since} ({summary.daysIn}d)</span>}</span>
        <span className="text-muted-foreground">{DRV.label}{spec.mode !== "percentile" && DRV.index ? ` (${spec.transform === "yoy" ? "YoY" : spec.transform === "ann3m" ? "3M ann." : "6M ann."})` : ""} {valueTxt}{metricTxt}</span>
        <span className="text-muted-foreground" data-testid={`${testId}-shares`}>History: {tl.valid.map((k) => <span key={k} className="mr-2"><span className={STATE_TEXT[k]}>{names[k]}</span> {(summary.share[k] * 100).toFixed(0)}% · {summary.episodes[k]} spells</span>)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${Hh + 12}`} preserveAspectRatio="none" className="w-full h-[56px]">
        {sp.map((s, i) => (
          <rect key={i} x={xOf(s.from)} y={0} width={Math.max(0.5, xOf(s.to) - xOf(s.from) + W / Math.max(1, (t1 - t0) / 86400000))} height={Hh} fill={STATE_COLORS[s.state]} fillOpacity={0.35}>
            <title>{`${names[s.state]}: ${s.from} → ${s.to} (${s.days}d)`}</title>
          </rect>
        ))}
        {line && <polyline points={line} fill="none" stroke="#e4e4e7" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />}
        {years.map((y) => { const x = xOf(`${y}-01-01`); return <g key={y}><line x1={x} x2={x} y1={Hh} y2={Hh + 3} stroke="#71717a" vectorEffect="non-scaling-stroke" />{y % 2 === 0 && <text x={x + 2} y={Hh + 11} fontSize={9} fill="#a1a1aa">{y}</text>}</g>; })}
      </svg>
    </div>
  );
}

// ─── Cross matrix (R2) ───────────────────────────────────────────────────────

function CrossMatrix({ tl, summary, rows, sel, field, stat, statLbl, basisLbl, hideFlat, fv = pct, tv = tone, upGreen = true }: {
  tl: Timeline; summary: ReturnType<typeof timelineSummary>; rows: any[]; sel: any | null; field: (k: number) => string;
  stat: string; statLbl: string; basisLbl: string; hideFlat: boolean;
  /** Outcome formatting / tone (M2); defaults = price. */
  fv?: (v: number | null | undefined, d?: number) => string; tv?: (v: number | null | undefined) => string; upGreen?: boolean;
}) {
  const c = tl.cross!;
  const r1 = [0, 1, 2].slice(0, c.n1).filter((i) => !(hideFlat && i === 2));
  const r2 = [0, 1, 2].slice(0, c.n2).filter((j) => !(hideFlat && j === 2));
  const med = (k: number) => {
    const v = rows.map((r) => r[field(k)]).filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const val = (k: number) => (sel ? sel[field(k)] ?? null : med(k));
  const vals = r1.flatMap((i) => r2.map((j) => val(i * 3 + j))).filter((v): v is number => v != null);
  const maxAbs = Math.max(1e-9, ...vals.map(Math.abs));
  const count = isCount(stat) || stat === "Win";
  const bg = (v0: number | null) => { const v = v0 == null || upGreen ? v0 : -v0; return v == null || count ? "transparent" : v >= 0 ? `rgba(52,211,153,${0.1 + 0.5 * Math.min(1, v / maxAbs)})` : `rgba(248,113,113,${0.1 + 0.5 * Math.min(1, -v / maxAbs)})`; };
  return (
    <div className="px-3 py-2 border-b border-border bg-card/30" data-testid="rg-matrix">
      <div className="text-[11px] mb-1"><b>{sel ? sel.ticker : "Median of the names shown"}</b> <span className="text-muted-foreground">· {statLbl}{basisLbl} in each combination{sel ? " (click the row again in the table to change)" : " — click a row to see that name"}</span></div>
      <table className="text-[11px]">
        <thead>
          <tr className="text-muted-foreground"><th className="pr-3 text-left font-normal"><Hinted id="rg-col-matrix-corner" span hint={{ does: "Rows = the first regime's states (A), columns = the second regime's states (B). Each cell is one combination.", read: "Outlined = today's combination." }}><span>{MATRIX_CORNER}</span></Hinted></th>{r2.map((j) => <th key={j} className={`px-3 text-right font-medium ${STATE_TEXT[j]}`}>{c.names2[j]}</th>)}</tr>
        </thead>
        <tbody>
          {r1.map((i) => (
            <tr key={i}>
              <td className={`pr-3 ${STATE_TEXT[i]}`}>{c.names1[i]}</td>
              {r2.map((j) => {
                const k = i * 3 + j;
                const v = val(k);
                const thin = summary.episodes[k] < MIN_EPISODES;
                return (
                  <td key={j} className={`px-3 py-0.5 text-right font-mono tabular-nums ${summary.today === k ? "outline outline-2 outline-primary" : ""} ${thin ? "opacity-40" : ""}`} style={{ background: bg(v) }}
                    title={`${tl.names[k]}: ${(summary.share[k] * 100).toFixed(0)}% of days, ${summary.episodes[k]} spells${summary.today === k ? " — today" : ""}${thin ? ` — thin: fewer than ${MIN_EPISODES} spells` : ""}`}
                    data-testid={`rg-matrix-${k}`}>
                    <div className={count ? "" : tv(v)}>{v == null ? "—" : count ? v.toFixed(0) : fv(v, stat === "Ann" ? 1 : 2)}</div>
                    <div className="text-[9px] text-muted-foreground">{(summary.share[k] * 100).toFixed(0)}% · {summary.episodes[k]} sp</div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[10px] text-muted-foreground mt-1">Outlined = today. Small print = share of history and spells in each combination (faded = fewer than {MIN_EPISODES}).</div>
    </div>
  );
}

// ─── Sensitivity panel ───────────────────────────────────────────────────────

function SensitivityPanel({ q, rel, names, target, setTarget, options, isComposite, onPick, fv = pct, upGreen = true, unitLbl = "%/yr" }: {
  q: { data?: { axes: SensAxes; cells: SensCell[]; names?: number }; isFetching: boolean; error: unknown };
  rel: boolean; names: string[]; target: string; setTarget: (t: string) => void; options: string[]; isComposite: boolean;
  onPick: (patch: Partial<RegimeSpec>) => void;
  /** Outcome formatting (M2); defaults = price. */
  fv?: (v: number | null | undefined, d?: number) => string; upGreen?: boolean; unitLbl?: string;
}) {
  const g = q.data;
  // From the data, not the picker: while a name's grid loads, the previous (scope) grid stays on screen.
  const one = g ? g.cells.some((c) => c.one) : !!target;
  const val = (c: SensCell) => (one ? (rel ? c.one?.spreadRel : c.one?.spread) : rel ? c.medSpreadRel : c.medSpread) ?? null;
  const vals = g ? g.cells.map(val).filter((v): v is number => v !== null) : [];
  const maxAbs = Math.max(1, ...vals.map(Math.abs));
  const bg = (v0: number | null) => { const v = v0 === null || upGreen ? v0 : -v0; return v === null ? "transparent" : v >= 0 ? `rgba(52,211,153,${0.12 + 0.5 * Math.min(1, v / maxAbs)})` : `rgba(248,113,113,${0.12 + 0.5 * Math.min(1, -v / maxAbs)})`; };
  return (
    <div className="px-3 py-2 border-b border-border bg-card/30" data-testid="rg-sens">
      <div className="flex items-center gap-2 flex-wrap mb-1.5 text-[11px]">
        <b>Sensitivity</b>
        <span className="text-muted-foreground">{names[0]} − {names[1]} spread{rel ? " vs Subind" : ""} ({unitLbl}, while in regime) as the two main parameters move. Click a cell to use its settings.</span>
        <label className="flex items-center gap-1 ml-auto">for
          <select value={target} onChange={(e) => setTarget(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="rg-sens-target">
            <option value="">median of the names in scope</option>
            {options.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        {q.isFetching && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
      </div>
      {isComposite && <div className="text-[10px] text-muted-foreground mb-1">Composite / outside-workbook row: absolute returns (no subindustry peers).</div>}
      {q.error ? <div className="text-[11px] text-rose-400">{(q.error as Error).message}</div> : g ? (
        <table className="text-[11px]" data-testid="rg-sens-grid">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left pr-3 font-normal"><Hinted id="rg-col-sens-corner" span hint={{ does: "Rows and columns are the regime's two main parameters; each cell shows the gap between the first two states with those settings.", read: "Click a cell to use its settings." }}><span>{sensCorner(g.axes.rowLabel, g.axes.colLabel)}</span></Hinted></th>
              {g.axes.cols.map((c) => <th key={c.label} className="px-2 text-right font-medium">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {g.axes.rows.map((r, i) => (
              <tr key={r.label}>
                <td className="pr-3 text-muted-foreground">{r.label}</td>
                {g.axes.cols.map((c, j) => {
                  const cell = g.cells.find((x) => x.i === i && x.j === j)!;
                  const v = cell.ok ? val(cell) : null;
                  const thin = cell.ok && (cell.episodes[0] < MIN_EPISODES || cell.episodes[1] < MIN_EPISODES);
                  const luck = one ? (rel ? cell.one?.luckRel : cell.one?.luck) : null;
                  const title = !cell.ok ? "Not a valid combination" : [
                    ...(thin ? [`Thin: fewer than ${MIN_EPISODES} spells in a state`] : []),
                    `${names[0]}: ${cell.episodes[0]} spells, ${(cell.share[0] * 100).toFixed(0)}% of days · ${names[1]}: ${cell.episodes[1]} spells, ${(cell.share[1] * 100).toFixed(0)}%`,
                    one ? `luck ${luck == null ? "—" : luck.toFixed(2)}` : `${fmt(rel ? cell.posShareRel : cell.posShare)}% of ${cell.names} names have a positive spread`,
                  ].join("\n");
                  return (
                    <td key={c.label} className={`px-2 py-0.5 text-right font-mono tabular-nums ${cell.ok ? "cursor-pointer hover:outline hover:outline-1 hover:outline-foreground/40" : "text-muted-foreground dark:text-muted-foreground/85"} ${cell.current ? "outline outline-2 outline-primary" : ""} ${thin ? "opacity-40" : ""}`}
                      style={{ background: bg(v) }} title={title} onClick={() => cell.ok && onPick({ ...r.patch, ...c.patch })} data-testid={`rg-sens-${i}-${j}`}>
                      {cell.ok ? fv(v) : "·"}{one && luck != null && luck < 0.05 ? "*" : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="text-[11px] text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Running every combination…</div>}
      <div className="text-[10px] text-muted-foreground mt-1">Outlined = current settings. A result that only holds in one cell is fragile; one that keeps its sign across the grid is sturdier. {one ? "* = luck under 0.05." : "Hover a cell for spell counts and how many names agree."} Faded = fewer than {MIN_EPISODES} spells in a state.</div>
    </div>
  );
}
