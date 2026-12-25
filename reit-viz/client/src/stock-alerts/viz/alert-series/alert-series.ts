// Charts' "Alert indicator" (docs/indicator-set-parity-plan.md §5 step 6): the alert engine's own series for an
// expression, on the bars a Charts pane holds. Both ways of computing it run Go's expr.ComputeLine:
// - the engine (docs/one-indicator-library-plan.md step 3 part 3), synchronously, when it is started in this thread:
//   the browser's main thread starts it for Charts, and a worker, a test or a script that starts it computes here too;
// - else PriceService.ComputeSeries, through vizActions/alert-series-actions.ts. Charts' indicators draw synchronously,
//   so this asks for a missing answer once (the expressions asked for in one tick on the same bars go in one call) and
//   tells the panes to draw again when it arrives (useAlertSeriesRev).
// Either way it keeps each answer by expression and bars.
import { useSyncExternalStore } from "react";
import type { OhlcBar } from "@/lib/indicators";
import { engineAlertLine, engineDays, engineStarted, type BarsLack, type EngineBars } from "@/lib/engine";
import { computeAlertSeries, type AlertSeries, type AlertSeriesBars } from "./alert-series-actions";

/** What the bars are: the stock's own candles or a line's closes standing in, and whether they carry volume. */
export type AlertSource = { candles: boolean; volume: boolean };

export type AlertSeriesResult =
  | { state: "pending" }
  | { state: "error"; message: string }
  | { state: "ok"; label: string; pane: string; data: { time: string; value: number }[] };

/** The latest answer for an expression, on whatever bars it was last asked on (the Indicators panel shows it). */
export type AlertSeriesStatus =
  | { state: "pending" }
  | { state: "error"; message: string }
  | { state: "ok"; label: string; pane: string };

type Fetcher = (bars: AlertSeriesBars, expressions: string[]) => Promise<AlertSeries[]>;

type Entry =
  | { state: "pending" }
  | { state: "error"; message: string; retryAt?: number }
  | { state: "ok"; label: string; pane: string; values: (number | null)[]; data?: { time: string; value: number }[] };

/** The engine takes at most this many expressions a call (compute_series.go). */
export const MAX_EXPRESSIONS_PER_CALL = 8;
/** A call that failed (not an expression the engine refused) is asked again after this long. */
const RETRY_MS = 30_000;
const MAX_ENTRIES = 64;

let fetcher: Fetcher = computeAlertSeries;
const cache = new Map<string, Entry>();
const lastByExpr = new Map<string, AlertSeriesStatus>();
const queued = new Map<string, { bars: AlertSeriesBars; exprs: string[] }>();
let flushScheduled = false;
let rev = 0;
const listeners = new Set<() => void>();

/** A bar's time as the engine reads it: a date stays as it is; Charts' intraday epoch seconds become RFC3339 UTC. */
export function engineTime(t: unknown): string {
  const n = typeof t === "number" ? t : typeof t === "string" && /^\d+$/.test(t) ? Number(t) : null;
  if (n !== null) return new Date(n * 1000).toISOString().replace(".000Z", "Z");
  return String(t);
}

/** The request's bars. Closes standing in as candles go as they are, flagged, and so does missing volume: the engine
 *  refuses what reads what the bars don't have rather than computing it on made-up values. */
export function alertSeriesBars(bars: readonly OhlcBar[], source: AlertSource): AlertSeriesBars {
  const withVolume = source.candles && source.volume;
  return {
    times: bars.map((b) => engineTime(b.time)),
    open: bars.map((b) => b.open),
    high: bars.map((b) => b.high),
    low: bars.map((b) => b.low),
    close: bars.map((b) => b.close),
    ...(withVolume ? { volume: bars.map((b) => (Number.isFinite(b.volume) ? (b.volume as number) : 0)) } : {}),
    closesOnly: !source.candles,
    noVolume: source.candles && !source.volume,
  };
}

// cyrb53 over every bar's time and prices: equal bars share answers, and any changed bar asks again.
const barsKeys = new WeakMap<readonly OhlcBar[], string>();
function barsHash(bars: readonly OhlcBar[]): string {
  const known = barsKeys.get(bars);
  if (known) return known;
  let h1 = 0xdeadbeef ^ bars.length;
  let h2 = 0x41c6ce57 ^ bars.length;
  for (const b of bars) {
    const s = `${String(b.time)}|${b.open}|${b.high}|${b.low}|${b.close}|${b.volume ?? ""};`;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const key = `${bars.length}:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
  barsKeys.set(bars, key);
  return key;
}

/** The bars as the engine in the browser reads them, and what they lack: closes alone for a line's closes, candles with
 *  volume 0 when they have none (the engine then refuses what reads it, as the server does). Daily, weekly and monthly
 *  bars carry their days, as the server's carry their dates (a line's closes then go as candles that are the close,
 *  with no volume: what the engine makes of closes alone). */
function engineBarsOf(bars: readonly OhlcBar[], source: AlertSource): { bars: EngineBars | number[]; lack: BarsLack } {
  const day = engineDays(bars.map((b) => b.time));
  if (!source.candles) {
    const close = bars.map((b) => b.close);
    if (!day) return { bars: close, lack: "candles" };
    return { bars: { open: close, high: close, low: close, close, volume: new Float64Array(close.length), day }, lack: "candles" };
  }
  const volume = source.volume ? bars.map((b) => (Number.isFinite(b.volume) ? (b.volume as number) : 0)) : bars.map(() => 0);
  return {
    bars: { open: bars.map((b) => b.open), high: bars.map((b) => b.high), low: bars.map((b) => b.low), close: bars.map((b) => b.close), volume, ...(day ? { day } : {}) },
    lack: source.volume ? "nothing" : "volume",
  };
}

/** Tests: compute only on the server (the engine started in the test's thread for others stays out of it). */
let serverOnly = false;

/** The answer from the engine in this thread, or null when it isn't started here (or failed): then the server is
 *  asked. There is no TypeScript to fall back on, so this asks whether the engine is started, not whether Charts' own
 *  indicators are on it (chartsOnEngine). */
function computeHere(bars: readonly OhlcBar[], expr: string, source: AlertSource): Entry | null {
  if (serverOnly || !engineStarted()) return null;
  try {
    const { bars: b, lack } = engineBarsOf(bars, source);
    const r = engineAlertLine(expr, b, lack);
    if ("error" in r) return { state: "error", message: r.error };
    return { state: "ok", label: r.label, pane: r.pane, values: Array.from(r.values, (v) => (Number.isFinite(v) ? v : null)) };
  } catch {
    return null;
  }
}

const barsKeyOf = (bars: readonly OhlcBar[], source: AlertSource) => `${source.candles ? "c" : "l"}${source.volume ? "v" : ""}|${barsHash(bars)}`;

function bump() {
  rev++;
  for (const l of [...listeners]) l();
}

// What the panel says (alertSeriesStatus) changes apart from the drawn data: the engine here answers while a chart
// draws, which mustn't redraw the chart. Told once per task, after the draw.
let statusRev = 0;
const statusListeners = new Set<() => void>();
let statusBumpScheduled = false;
function statusBump() {
  if (statusBumpScheduled) return;
  statusBumpScheduled = true;
  queueMicrotask(() => {
    statusBumpScheduled = false;
    statusRev++;
    for (const l of [...statusListeners]) l();
  });
}

function settle(key: string, expr: string, entry: Entry) {
  cache.set(key, entry);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  const status: AlertSeriesStatus = entry.state === "ok" ? { state: "ok", label: entry.label, pane: entry.pane } : entry.state === "error" ? { state: "error", message: entry.message } : { state: "pending" };
  const was = lastByExpr.get(expr);
  lastByExpr.set(expr, status);
  if (JSON.stringify(was) !== JSON.stringify(status)) statusBump();
}

function flush() {
  flushScheduled = false;
  const jobs = [...queued];
  queued.clear();
  for (const [bk, q] of jobs) {
    for (let i = 0; i < q.exprs.length; i += MAX_EXPRESSIONS_PER_CALL) {
      const chunk = q.exprs.slice(i, i + MAX_EXPRESSIONS_PER_CALL);
      fetcher(q.bars, chunk)
        .then(
          (series) =>
            chunk.forEach((e, j) => {
              const s = series[j];
              settle(`${bk}|${e}`, e,
                !s ? { state: "error", message: "the engine sent no answer" }
                  : s.error ? { state: "error", message: s.error }
                    : s.values.length !== q.bars.times.length ? { state: "error", message: "the engine's series doesn't fit the bars" }
                      : { state: "ok", label: s.label, pane: s.pane, values: s.values });
            }),
          (err: unknown) =>
            chunk.forEach((e) => settle(`${bk}|${e}`, e, { state: "error", message: `the alert engine didn't answer: ${err instanceof Error ? err.message : String(err)}`, retryAt: Date.now() + RETRY_MS })),
        )
        .finally(bump);
    }
  }
}

/** Why the Alert indicator draws no workbook valuation (valuation-alerts-and-lists-plan.md V3): a chart's bars carry no
 *  valuation inputs (the engine here and ComputeSeries both refuse it), and Charts draws the series itself. */
export const VALUATION_NOT_A_LINE = "drawn as the metric on Charts: valuation() reads the workbook's series, which a chart's bars don't carry. Add the metric (P/FFO (FY1) and the like) as a series instead";

/** The engine's series for `expr` on these bars: drawn data (from the engine in this thread, or the server's once it
 *  has come: until then "pending", and it is asked for), or why there is none. Call it while drawing;
 *  useAlertSeriesRev redraws when a server answer arrives. */
export function alertSeriesFor(bars: readonly OhlcBar[], expr: string, source: AlertSource): AlertSeriesResult {
  const e = expr.trim();
  if (!e) return { state: "error", message: "no expression" };
  if (!bars.length) return { state: "error", message: "no bars" };
  if (/\bvaluation\s*\(/i.test(e)) {
    lastByExpr.set(e, { state: "error", message: VALUATION_NOT_A_LINE });
    return { state: "error", message: VALUATION_NOT_A_LINE };
  }
  const bk = barsKeyOf(bars, source);
  const key = `${bk}|${e}`;
  // Not known yet, still asked of the server, or a server call that failed: the engine here answers if it's on.
  const known = cache.get(key);
  const here = !known || known.state === "pending" || (known.state === "error" && known.retryAt !== undefined) ? computeHere(bars, e, source) : null;
  if (here) settle(key, e, here);
  const hit = here ?? known;
  if (hit && !(hit.state === "error" && hit.retryAt !== undefined && Date.now() >= hit.retryAt)) {
    // Most recently used last, so the oldest goes first.
    cache.delete(key);
    cache.set(key, hit);
    if (hit.state !== "ok") return hit.state === "error" ? { state: "error", message: hit.message } : hit;
    hit.data ??= bars.flatMap((b, i) => {
      const v = hit.values[i];
      return typeof v === "number" && Number.isFinite(v) ? [{ time: b.time, value: v }] : [];
    });
    return { state: "ok", label: hit.label, pane: hit.pane, data: hit.data };
  }
  cache.set(key, { state: "pending" });
  if (!lastByExpr.has(e) || lastByExpr.get(e)?.state === "error") lastByExpr.set(e, { state: "pending" });
  let q = queued.get(bk);
  if (!q) queued.set(bk, (q = { bars: alertSeriesBars(bars, source), exprs: [] }));
  if (!q.exprs.includes(e)) q.exprs.push(e);
  if (!flushScheduled) {
    flushScheduled = true;
    queueMicrotask(flush);
  }
  return { state: "pending" };
}

/** The latest answer for an expression, or undefined when it hasn't been asked for. */
export function alertSeriesStatus(expr: string): AlertSeriesStatus | undefined {
  return lastByExpr.get(expr.trim());
}

export function subscribeAlertSeries(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const noSubscribe = () => () => {};

/** Changes each time an answer arrives, while `active`: a chart that draws Alert indicators puts it in its effect's
 *  dependencies, so it draws again with the answer. */
export function useAlertSeriesRev(active: boolean): number {
  return useSyncExternalStore(active ? subscribeAlertSeries : noSubscribe, () => (active ? rev : 0), () => 0);
}

const subscribeStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
};
/** Rerenders when what alertSeriesStatus says changes (for the panel's notes). */
export function useAlertSeriesStatusRev(): number {
  return useSyncExternalStore(subscribeStatus, () => statusRev, () => 0);
}

/** Tests: whether the engine in this thread may answer (false: only the server does). */
export function alertSeriesServerOnlyForTests(v: boolean): void {
  serverOnly = v;
}

/** Tests only: answer with this instead of the alert engine, from an empty store (and, with serverOnly, never from the
 *  engine in this thread). */
export function resetAlertSeriesForTests(f: Fetcher, opts: { serverOnly?: boolean } = {}): void {
  fetcher = f;
  serverOnly = opts.serverOnly ?? false;
  cache.clear();
  lastByExpr.clear();
  queued.clear();
  flushScheduled = false;
}
