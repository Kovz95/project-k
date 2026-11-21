// Runs lib/perfCompositeRows in workers/perfComposite.worker.ts (docs/eventlab-path-sparklines-plan.md
// S1.6), falling back to the same kernel inline when a worker can't start. One worker per run,
// terminated when the run ends or the caller's query is cancelled.
import {
  buildPairRows, buildBasketRows, buildSeasonalRows, packBarsArr,
  type PackedLeg, type CompositeRowsOpts, type CompositeRowsResult, type CompositeView, type CompositeSubject, type BasketBar,
} from "@/lib/perfCompositeRows";
import type { LegPoint } from "@/lib/pairLegSeries";
import { yieldMain } from "@/lib/yieldMain";

let seq = 0;

/** How long a new worker may take to say it loaded before the run falls back to inline. */
const READY_MS = 8000;

/** Runs `msg` in a fresh worker; `fallback` runs the same kernel inline when the worker can't
 *  start, errors while loading, or never reports ready (a module that fails to evaluate would
 *  otherwise leave the rows "building" forever). */
function inWorker<R = CompositeRowsResult>(
  msg: Record<string, unknown>,
  fallback: () => Promise<R>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<R> {
  let w: Worker;
  try { w = new Worker(new URL("../workers/perfComposite.worker.ts", import.meta.url), { type: "module" }); } catch { return fallback(); }
  const id = ++seq;
  return new Promise<R>((resolve, reject) => {
    let ready = false, settled = false;
    const finish = () => { settled = true; clearTimeout(watchdog); w.terminate(); signal?.removeEventListener("abort", onAbort); };
    const toInline = () => { if (settled) return; finish(); fallback().then(resolve, reject); };
    const onAbort = () => { if (settled) return; finish(); reject(new DOMException("cancelled", "AbortError")); };
    const watchdog = setTimeout(() => { if (!ready) toInline(); }, READY_MS);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort);
    w.onmessage = (e) => {
      const m = e.data;
      if (!m) return;
      if (m.type === "ready") { ready = true; return; }
      if (m.id !== id) return;
      ready = true;
      if (m.type === "progress") { onProgress?.(m.done, m.total); return; }
      if (settled) return;
      finish();
      if (m.type === "result") resolve(m.result as R);
      else reject(new Error(m.error));
    };
    // A load / evaluation error before the worker ran anything: do it inline instead.
    w.onerror = (e) => { if (!ready) { e.preventDefault?.(); toInline(); return; } if (settled) return; finish(); reject(new Error(e.message || "perf composite worker failed")); };
    w.postMessage({ ...msg, id });
  });
}

export function packLeg(sym: string, pts: readonly LegPoint[]): PackedLeg {
  return { sym, dates: pts.map((p) => p.time), values: Float64Array.from(pts, (p) => p.value) };
}

/** Pair rows for a pair set from its legs' closes (each leg fetched once). */
export async function runPairRows(
  legSeries: ReadonlyMap<string, readonly LegPoint[]>,
  defs: ReadonlyArray<{ def: string; legs: readonly [string, string] | null }>,
  opts: CompositeRowsOpts,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<CompositeRowsResult> {
  const legs = [...legSeries].filter(([, s]) => s.length).map(([sym, s]) => packLeg(sym, s));
  // Inline fallback: same kernel in slices, so the page still paints between them.
  const inline = async (): Promise<CompositeRowsResult> => {
    const out: CompositeRowsResult = { perf: [], monthly: [], seasonal: [], skipped: [] };
    for (let i = 0; i < defs.length; i += 25) {
      if (signal?.aborted) throw new DOMException("cancelled", "AbortError");
      const r = buildPairRows(legs, defs.slice(i, i + 25), opts);
      out.perf.push(...r.perf); out.monthly.push(...r.monthly); out.seasonal.push(...r.seasonal); out.skipped.push(...r.skipped);
      onProgress?.(Math.min(defs.length, i + 25), defs.length);
      await yieldMain();
    }
    return out;
  };
  return inWorker({ type: "pairs", legs, defs, opts }, inline, onProgress, signal);
}

/** Basket rows from each basket's daily composite bars. */
export async function runBasketRows(
  items: ReadonlyArray<{ subject: CompositeSubject; bars: BasketBar[] }>,
  opts: CompositeRowsOpts & { view: CompositeView },
  signal?: AbortSignal,
): Promise<CompositeRowsResult> {
  const packed = items.map((it) => ({ subject: { id: it.subject.id, name: it.subject.name, tickers: [...it.subject.tickers].map(String) }, ...packBarsArr(it.bars) }));
  return inWorker({ type: "baskets", items: packed, opts }, async () => buildBasketRows(items, opts), undefined, signal);
}

/** Seasonal rows only (the excess "vs rest of scope" / "vs own sub-industry" rows), off the
 *  main thread; keyed by each subject's id. */
export async function runSeasonalRows(
  items: ReadonlyArray<{ subject: CompositeSubject; bars: BasketBar[] }>,
  opts: { scan: CompositeRowsOpts["scan"]; bar: CompositeRowsOpts["bar"]; view: CompositeView },
  signal?: AbortSignal,
): Promise<Array<{ id: string; row: import("@/lib/seasonalWindows").SeasonalPatternRow }>> {
  const packed = items.map((it) => ({ subject: { id: it.subject.id, name: it.subject.name, tickers: [...it.subject.tickers].map(String) }, ...packBarsArr(it.bars) }));
  return inWorker({ type: "seasonal", items: packed, opts }, async () => buildSeasonalRows(items, opts), undefined, signal);
}
