// Price loading + worker dispatch for the Long/Short Book (pages/Book.tsx).
//
// Same sources as the Correlation page's group runs, so the numbers agree:
//   - a workbook name: its workbook close series (resolveSeriesDataStatic);
//   - any other symbol (Global, Yahoo): Yahoo bars, adjusted closes for the
//     correlation, raw closes for the since-added return (dividends excluded,
//     like Weekly Ranks › Scorecard).
// Loaded series stay in a per-page cache, so a quick lookup or a settings
// change doesn't refetch the whole scope.
import { loadBars } from "@/lib/yahooBars";
import { resolveSeriesDataStatic } from "@/lib/macroStatic";
import { createSweepPool } from "@/lib/sweepPool";
import { computeBookCorr, cutSeries, isoToDay, type BookCorrResult, type BookCorrTask, type BookSeries } from "@/lib/bookCorr";

export interface CachedSeries {
  label: string;
  days: Int32Array;
  /** Closes the correlation runs on. */
  values: Float64Array;
  /** Raw closes for position returns (= values for workbook names). */
  closes: Float64Array;
  /** First date asked for ("" = full history). */
  since: string;
  source: "workbook" | "yahoo";
}

export type SeriesCache = Map<string, CachedSeries>;

export interface LoadRequest {
  /** Upper-case symbol; also the label everywhere on the page. */
  sym: string;
  workbook: boolean;
  /** Earliest date needed. */
  since: string;
}

export interface LoadReport {
  missing: string[];
  stale: string[];
}

const covers = (c: CachedSeries | undefined, since: string) => !!c && (c.since === "" || c.since <= since);

function fromPoints(sym: string, pts: { time: string; value: number }[]): CachedSeries | null {
  const days: number[] = [];
  const vals: number[] = [];
  for (const p of pts) {
    const d = isoToDay(p.time);
    if (!Number.isFinite(d) || !(Number(p.value) > 0)) continue;
    if (days.length && d <= days[days.length - 1]) continue; // keep ascending, drop repeats
    days.push(d);
    vals.push(Number(p.value));
  }
  if (!days.length) return null;
  const values = Float64Array.from(vals);
  return { label: sym, days: Int32Array.from(days), values, closes: values, since: "", source: "workbook" };
}

/** Load what the cache doesn't already cover. Never throws for a single bad name. */
export async function ensureSeries(
  reqs: LoadRequest[],
  cache: SeriesCache,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<LoadReport> {
  const { signal, onProgress } = opts;
  const todo = reqs.filter((r, i, a) => a.findIndex((x) => x.sym === r.sym) === i && !covers(cache.get(r.sym), r.since));
  const report: LoadReport = { missing: [], stale: [] };
  if (!todo.length) return report;
  const total = todo.length;
  let done = 0;
  const tick = (n = 1) => { done += n; onProgress?.(Math.min(done, total), total); };

  // Workbook names: 6 lanes, like the Correlation page.
  const wb = todo.filter((r) => r.workbook);
  let next = 0;
  const wbFailed: LoadRequest[] = [];
  await Promise.all(Array.from({ length: Math.min(6, wb.length) }, async () => {
    while (next < wb.length && !signal?.aborted) {
      const r = wb[next++];
      try {
        const s = fromPoints(r.sym, await resolveSeriesDataStatic(`${r.sym}:close`));
        if (s) cache.set(r.sym, s);
        else wbFailed.push(r);
      } catch {
        wbFailed.push(r);
      }
      tick();
    }
  }));
  if (signal?.aborted) return report;

  // Everything else, plus workbook names with no stored closes: Yahoo bars, grouped by start date.
  const yahoo = [...todo.filter((r) => !r.workbook), ...wbFailed];
  const bySince = new Map<string, string[]>();
  for (const r of yahoo) {
    const list = bySince.get(r.since) ?? [];
    list.push(r.sym);
    bySince.set(r.since, list);
  }
  for (const [since, syms] of bySince) {
    if (signal?.aborted) break;
    const seen = new Set<string>();
    const rep = await loadBars(syms, {
      since,
      fields: ["closes", "adjCloses"],
      isCancelled: () => !!signal?.aborted,
      onChunk: (rows) => {
        let n = 0;
        for (const sym of syms) {
          const row = rows[sym];
          if (!row || seen.has(sym)) continue;
          seen.add(sym);
          n++;
          const raw = row.closes ?? [];
          const adj = row.adjCloses?.length === row.dates.length ? row.adjCloses : raw;
          const days: number[] = [], v: number[] = [], c: number[] = [];
          for (let i = 0; i < row.dates.length; i++) {
            const d = isoToDay(row.dates[i]);
            const a = Number(adj[i]), p = Number(raw[i]);
            if (!Number.isFinite(d) || !(a > 0)) continue;
            if (days.length && d <= days[days.length - 1]) continue;
            days.push(d); v.push(a); c.push(p > 0 ? p : NaN);
          }
          if (days.length) {
            cache.set(sym, { label: sym, days: Int32Array.from(days), values: Float64Array.from(v), closes: Float64Array.from(c), since, source: "yahoo" });
          }
        }
        if (n) tick(n);
      },
    });
    report.missing.push(...rep.missing.map((m) => m.toUpperCase()));
    report.stale.push(...rep.stale.map((m) => m.toUpperCase()));
  }
  onProgress?.(total, total);
  return report;
}

/** Series for the kernel, in request order (names with no data are left out). With
 *  `endDay`, each is cut there so the window ends on that day (an "as of" view). */
export function seriesFor(syms: string[], cache: SeriesCache, endDay?: number): BookSeries[] {
  const out: BookSeries[] = [];
  const seen = new Set<string>();
  for (const s of syms) {
    if (seen.has(s)) continue;
    seen.add(s);
    const c = cache.get(s);
    if (c) out.push(cutSeries({ label: c.label, days: c.days, values: c.values }, endDay));
  }
  return out;
}

/** The kernel in a worker (inline when workers are unavailable). */
export async function runBookCorr(task: BookCorrTask): Promise<BookCorrResult> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/bookCorr.worker.ts", import.meta.url), { type: "module" }), 1);
  try {
    const r = await pool.run<BookCorrResult>({ type: "run", task }, async () => computeBookCorr(task));
    if (!r) throw new Error("Correlation returned nothing");
    return r;
  } finally {
    pool.terminate();
  }
}
