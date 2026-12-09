// Path charts for Event Lab › Performance — data side (docs/perf-path-charts-plan.md P1).
//
// Every path is built in the browser from the same closes the tables price
// with (shared/perfPaths reproduces the table rules, golden-tested):
//   workbook names  → closes on the global date axis (getDates + the ticker's close map),
//   price-only names → their Yahoo closes on their own calendar (as the group route does),
//   baskets / pairs  → their composite bars (already loaded for the composite rows).
import { useMemo } from "react";
import { useSparkQueue, SPARK_PENDING, type SparkState, type SparkTask } from "@/lib/sparkQueue";
import { getDates, getCloseIndexMap, getMetricSeries, getEventDatesFor, type EventType } from "@/lib/dataService";
import {
  periodsSpark, quarterSpark, monthSpark, eventDetail, periodDetail, quarterDetail, monthDetail, resample,
  periodsSparkComposite, periodDetailComposite, calendarDetailComposite, quarterSparkComposite, monthSparkComposite, seasonalSparkLive, seasonalSparkCompositeLive, type SparkWithLive,
  QUARTER_POINTS, MONTH_POINTS,
  type PeriodsSpark, type CalendarSpark, type PathSet, type PathChange,
} from "@shared/perfPaths";
import { resampleSeries, barsFor, BAR_UNIT, type BarMode } from "@shared/barMode";
import { onDataCleared } from "@/lib/dataCaches";

/** Closes on a date axis + which table's pricing rules apply ("composite" = basket / pair rows, priced client-side). */
export interface PathSource { dates: string[]; c: Float64Array; rules: "server" | "composite"; bars?: Array<{ date: string; close: number }> }
export interface PathRowLike { ticker: string; isBasket?: boolean; isPair?: boolean; priceOnly?: boolean }
export type BarsByName = Record<string, Array<{ date: string; close: number }>> | undefined;

const srcCache = new Map<string, Promise<PathSource | null>>();
onDataCleared(() => srcCache.clear());
const compSrc = new WeakMap<object, PathSource>();
const compSrcLevel = new WeakMap<object, PathSource>();
function fromBars(bars: Array<{ date: string; close: number }>, rules: PathSource["rules"], keepNonPositive = false): PathSource {
  return { dates: bars.map((b) => b.date), c: Float64Array.from(bars, (b) => (keepNonPositive ? (Number.isFinite(b.close) ? b.close : NaN) : b.close > 0 ? b.close : NaN)), rules, bars };
}
/** Composite bars on the global date axis — how getPairEventReturns prices pair events. */
async function onGlobalAxis(bars: Array<{ date: string; close: number }>, keepNonPositive = false): Promise<{ dates: string[]; c: Float64Array }> {
  const dates = await getDates();
  const idx = new Map(dates.map((d, i) => [d, i] as [string, number]));
  const c = new Float64Array(dates.length).fill(NaN);
  for (const b of bars) { const i = idx.get(b.date); if (i !== undefined && (keepNonPositive ? Number.isFinite(b.close) : b.close > 0)) c[i] = b.close; }
  return { dates, c };
}
/** The closes a row's table cells were priced from. */
/** `metric` (docs/metric-expansion-plan.md §1.4): default price. Baskets / pairs use
 *  whatever bars the caller priced (barsByName). A price-only (Yahoo) name has no
 *  other metric → null, never a silent fallback to price. */
export function pathSource(row: PathRowLike, barsByName?: BarsByName, metric = "close"): Promise<PathSource | null> {
  return pathSourceOrPending(row, barsByName, metric).then((r) => (r === SPARK_PENDING ? null : r));
}

/** pathSource, but a composite whose bars haven't arrived yet answers SPARK_PENDING (the
 *  sparkline queue retries it when the bars land) instead of null ("no data", final). */
export function pathSourceOrPending(row: PathRowLike, barsByName?: BarsByName, metric = "close"): Promise<PathSource | null | typeof SPARK_PENDING> {
  const isPrice = metric === "close";
  if (row.isBasket || row.isPair) {
    // On a metric run the caller's composite bars are the metric's (values can be ≤ 0).
    const bars = barsByName?.[row.ticker];
    if (bars === undefined) return Promise.resolve(SPARK_PENDING);
    if (bars.length <= 2) return Promise.resolve(null);
    // One source per bars array (a name's 5+ windows each asked for it, rebuilding ~5k points).
    const memo = isPrice ? compSrc : compSrcLevel;
    let src = memo.get(bars);
    if (!src) { src = fromBars(bars, "composite", !isPrice); memo.set(bars, src); }
    return Promise.resolve(src);
  }
  if (!isPrice && row.priceOnly) return Promise.resolve(null);
  const key = `${row.priceOnly ? "y" : "w"}|${row.ticker.toUpperCase()}${isPrice ? "" : `|${metric}`}`;
  let p = srcCache.get(key);
  if (!p) {
    p = (async () => {
      if (!isPrice) {
        // A stored metric, on the global date axis (each value on its own date).
        const [dates, pts] = await Promise.all([getDates(), getMetricSeries(row.ticker, metric, { slim: true })]);
        const idx = new Map(dates.map((d, i) => [d, i] as [string, number]));
        const c = new Float64Array(dates.length).fill(NaN);
        let n = 0;
        for (const q of pts) { const i = idx.get(q.time.slice(0, 10)); if (i !== undefined && Number.isFinite(q.value)) { c[i] = q.value; n++; } }
        return n > 2 ? { dates, c, rules: "server" as const } : null;
      }
      if (row.priceOnly) {
        const pts = await getMetricSeries(row.ticker, "close");
        const bars = pts.filter((q) => Number.isFinite(q.value) && q.value > 0).map((q) => ({ date: q.time.slice(0, 10), close: q.value }));
        return bars.length > 2 ? fromBars(bars, "server") : null;
      }
      const [dates, map] = await Promise.all([getDates(), getCloseIndexMap(row.ticker)]);
      // A workbook row is in the table because it has closes, so an empty answer means the
      // load failed (the loaders fall back to an empty record): an error the queue retries and
      // then offers to retry — not a final "—".
      if (!map.size) throw new Error(`couldn't load ${row.ticker}'s closes`);
      const c = new Float64Array(dates.length).fill(NaN);
      for (const [i, v] of map) if (i < dates.length && Number.isFinite(v) && v !== 0) c[i] = v;
      return { dates, c, rules: "server" as const };
    })();
    // Only a source that loaded stays cached: a failure (or an empty answer, which a flaky
    // fetch can also produce) is asked again next time — it used to stick until a reload.
    const mine = p;
    p.then((r) => { if (!r && srcCache.get(key) === mine) srcCache.delete(key); }, () => { if (srcCache.get(key) === mine) srcCache.delete(key); });
    srcCache.set(key, p);
  }
  return p;
}

/** The source on weekly / monthly bars (shared/barMode): last close of each week / month.
 *  Coarse bars always price the server way ("bar on or before"), which is also how the
 *  composite rows price on coarse bars, so paths end on the table cells. */
export function onBars(src: PathSource, bar?: BarMode): PathSource {
  if (!bar || bar === "daily") return src;
  const r = resampleSeries(src.dates, Array.from(src.c, (v) => (Number.isFinite(v) ? v : null)), bar);
  const c = Float64Array.from(r.values, (v) => (v == null ? NaN : v));
  return { dates: r.dates, c, rules: "server" };
}

export type PerfPathView = "periods" | "seasonality" | "monthly" | "events";
export type Spark =
  | { kind: "periods"; data: PeriodsSpark }
  | { kind: "calendar"; data: CalendarSpark }
  | { kind: "events"; mean: number[]; zero: number; n: number };

/** `metric` / `change` (docs/metric-expansion-plan.md M2): the path of that metric, priced with
 *  its change rule (level = (b − a) × scale; calendar sparklines add segments). Omitted = price. */
export interface SparkOpts { customStart?: string; customEnd?: string; eventType?: EventType; barsByName?: BarsByName; metric?: string; change?: PathChange; /** Weekly / monthly bars; absent = daily. */ bar?: BarMode }

/** The event path on this source: daily = the table's global-axis rule; weekly / monthly =
 *  the coarse bars, −1M … +3M in bars. */
async function eventPathOn(raw: PathSource, src: PathSource, row: PathRowLike, o: SparkOpts): Promise<PathSet | null> {
  const evDates = await getEventDatesFor((row.isPair ? row.ticker.split("/")[0] : row.ticker), o.eventType!);
  const bar = o.bar && o.bar !== "daily" ? o.bar : null;
  if (bar) return eventDetail(src.dates, src.c, evDates, barsFor(21, bar), barsFor(63, bar), o.change, BAR_UNIT[bar]);
  const ax = raw.rules === "composite" && raw.bars ? await onGlobalAxis(raw.bars, !!o.metric && o.metric !== "close") : raw;
  return eventDetail(ax.dates, ax.c, evDates, undefined, undefined, o.change);
}

async function sparkFor(view: PerfPathView, row: PathRowLike, o: SparkOpts): Promise<Spark | null | typeof SPARK_PENDING> {
  const raw = await pathSourceOrPending(row, o.barsByName, o.metric);
  if (raw === SPARK_PENDING || !raw) return raw;
  const src = onBars(raw, o.bar);
  const ch = o.change;
  const comp = src.rules === "composite";
  const custom = o.customStart && o.customEnd ? { from: o.customStart, to: o.customEnd } : undefined;
  if (view === "periods") {
    const d = comp ? periodsSparkComposite(src.dates, src.c, 64, custom, ch) : periodsSpark(src.dates, src.c, 64, custom, ch);
    // Shorter than one bar (1W on monthly): blank, as the table.
    if (d && o.bar === "monthly") d.finals["1W"] = null;
    return d ? { kind: "periods", data: d } : null;
  }
  if (view === "seasonality") return { kind: "calendar", data: comp ? quarterSparkComposite(src.dates, src.c, ch) : quarterSpark(src.dates, src.c, ch) };
  if (view === "monthly") return { kind: "calendar", data: comp ? monthSparkComposite(src.dates, src.c, ch) : monthSpark(src.dates, src.c, ch) };
  if (!o.eventType) return null;
  const d = await eventPathOn(raw, src, row, o);
  if (!d) return null;
  // 85 bars → 43 points (day 0 stays a point: index 21 → 21 · 42 / 84 = 10.5 → kept as the zero marker fraction).
  return { kind: "events", mean: resample(d.mean.map((v) => (Number.isFinite(v) ? v : 0)), 43), zero: d.zeroIndex! / (d.mean.length - 1), n: d.instances.length };
}

/** A table's sparklines by row id (ticker / window key): state + retry + on-screen watch. */
export interface SparkLookup<T> {
  get(id: string): SparkState<T>;
  subscribe(id: string, cb: () => void): () => void;
  retry(id: string): void;
  watch(id: string, el: Element | null): void;
}

/** Sparklines for a Performance table (docs/eventlab-path-sparklines-plan.md S1). `rows` in
 *  RENDER order (groups as drawn, collapsed groups left out) and uncapped: on-screen cells go
 *  first, the rest fill in behind. Cached per row + settings. */
export function usePerfSparks(view: string, rows: PathRowLike[], o: SparkOpts, enabled: boolean): SparkLookup<Spark> {
  const v = (["periods", "seasonality", "monthly", "events"] as const).includes(view as PerfPathView) ? (view as PerfPathView) : null;
  const optKey = `${v}|${o.customStart ?? ""}|${o.customEnd ?? ""}|${o.eventType ?? ""}${o.metric && o.metric !== "close" ? `|${o.metric}|${o.change?.mode ?? ""}|${o.change?.scale ?? ""}` : ""}${o.bar && o.bar !== "daily" ? `|${o.bar}` : ""}`;
  const tickKey = rows.map((r) => r.ticker).join(",");
  // Tasks read the latest options through the closure built with them (rebuilt when they change).
  const tasks = useMemo<SparkTask<Spark>[]>(
    () => (v ? rows.map((row) => ({ key: `${optKey}|${row.ticker}`, run: () => sparkFor(v, row, o) })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [v, optKey, tickKey, o.barsByName],
  );
  const q = useSparkQueue<Spark>(tasks, enabled && !!v, o.barsByName);
  return useMemo(() => ({
    get: (t: string) => q.get(`${optKey}|${t}`),
    subscribe: (t: string, cb: () => void) => q.subscribe(`${optKey}|${t}`, cb),
    retry: (t: string) => q.retry(`${optKey}|${t}`),
    watch: (t: string, el: Element | null) => q.watch(`${optKey}|${t}`, el),
  }), [q, optKey]);
}

/** The detail PathSet for one cell (key = "1M" / "Q2" / "Mar" / "events"). */
export async function pathDetailFor(view: PerfPathView, row: PathRowLike, key: string, o: SparkOpts): Promise<PathSet | null> {
  const raw = await pathSource(row, o.barsByName, o.metric);
  if (!raw) return null;
  const src = onBars(raw, o.bar);
  const ch = o.change;
  const comp = src.rules === "composite";
  const custom = o.customStart && o.customEnd ? { from: o.customStart, to: o.customEnd } : undefined;
  if (view === "periods") return comp ? periodDetailComposite(src.dates, src.c, key, custom, ch) : periodDetail(src.dates, src.c, key, custom, ch);
  if (view === "seasonality") { const q = +key.replace("Q", ""); return comp ? calendarDetailComposite(src.dates, src.c, "quarter", q, QUARTER_POINTS, ch) : quarterDetail(src.dates, src.c, q, undefined, ch); }
  if (view === "monthly") { const m = MONTH_INDEX[key] ?? 1; return comp ? calendarDetailComposite(src.dates, src.c, "month", m, MONTH_POINTS, ch) : monthDetail(src.dates, src.c, m, undefined, ch); }
  if (!o.eventType) return null;
  return eventPathOn(raw, src, row, o);
}
const MONTH_INDEX: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

/** Average-path sparklines for seasonal windows (Seasonal Patterns / Upcoming / Seasonal Rank rows),
 *  with this year's live path (C3). Items in render order, uncapped (see usePerfSparks). */
export function useSeasonalSparksLive(items: Array<{ key: string; row: PathRowLike; startMMDD: string; days: number }>, barsByName: BarsByName, enabled = true, metric = "close", change?: PathChange, bar?: BarMode): SparkLookup<SparkWithLive> {
  // Metric runs (docs/metric-expansion-plan.md M1 / M2): the metric's path with its change rule
  // (% or level); the cache key carries the metric and the rule.
  const mk = (metric === "close" ? "" : `|${metric}|${change?.mode ?? "pct"}|${change?.scale ?? 1}`) + (bar && bar !== "daily" ? `|${bar}` : "");
  const sig = items.map((i) => i.key).join(",");
  const tasks = useMemo<SparkTask<SparkWithLive>[]>(
    () => items.map((it) => ({
      key: it.key + mk,
      run: async () => {
        const raw = await pathSourceOrPending(it.row, barsByName, metric);
        if (raw === SPARK_PENDING || !raw) return raw;
        const src = onBars(raw, bar);
        return (src.rules === "composite" ? seasonalSparkCompositeLive : seasonalSparkLive)(src.dates, src.c, it.startMMDD, it.days, 40, metric === "close" ? undefined : change);
      },
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig, mk, barsByName],
  );
  const q = useSparkQueue<SparkWithLive>(tasks, enabled, barsByName);
  return useMemo(() => ({
    get: (k: string) => q.get(k + mk),
    subscribe: (k: string, cb: () => void) => q.subscribe(k + mk, cb),
    retry: (k: string) => q.retry(k + mk),
    watch: (k: string, el: Element | null) => q.watch(k + mk, el),
  }), [q, mk]);
}
