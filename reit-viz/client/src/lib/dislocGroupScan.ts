// A dislocation scan over a group of any size (docs/group-scope-plan.md §2.6).
// One worker loads and packs, then a few scan stripes of the pairs. Scans that
// fit the workbook keep runDislocationScan, so their numbers can't move.
import { resolveSeriesDataStatic, type DataPoint } from "./macroStatic";
import { RealWorkerPool } from "./realWorkerPool";
import type { DislocationRow, DislocationScanResult, IdioRow, PackedLeg, ScanMode, ScanParams, ScanSkipped } from "./dislocKernel";

/** Bars a group run looks back on. The z-scores need history, not all of it. */
export const HISTORY_YEARS = 10;
/** Each scan worker holds its own copy of the packed legs. */
const COPY_BUDGET_BYTES = 800e6;
const MAX_STRIPES = 6;

export const groupHistoryLabel = `last ${HISTORY_YEARS} years`;

export interface GroupScanReport {
  missing: string[];
  stale: string[];
  tooShort: string[];
  /** First date asked for, and the names loaded as Yahoo bars (dividend-adjusted), so a row's
   *  chart can read the same series (lib/dislocDetail). */
  since: string;
  bars: ReadonlySet<string>;
}

export interface GroupScanName {
  /** Shown everywhere, and what the loader is asked for. */
  label: string;
  inWorkbook: boolean;
  subindustry?: string;
}

export interface GroupScanOptions {
  names: GroupScanName[];
  mode: ScanMode;
  window: number;
  zThreshold: number;
  anchorThreshold: number;
  minBaselineCorr: number;
  slopeBars?: number;
  baseTf?: "daily" | "weekly";
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, phase: "load" | "scan") => void;
}

const newWorker = () => new Worker(new URL("../workers/dislocScan.worker.ts", import.meta.url), { type: "module" });

function legBytes(legs: PackedLeg[]): number {
  let n = 0;
  for (const l of legs) n += (l.day.t.length + l.week.t.length + l.logPx.t.length) * 12;
  return n;
}

/** Stripes get whichever groups come next, so hand out the largest first. */
export function idioGroups(legs: { ticker: string }[], subOf: Map<string, string>): { group: string; members: number[]; pairs: number }[] {
  const byGroup = new Map<string, number[]>();
  legs.forEach((l, i) => {
    const g = subOf.get(l.ticker);
    if (!g) return;
    const list = byGroup.get(g);
    if (list) list.push(i);
    else byGroup.set(g, [i]);
  });
  return [...byGroup.entries()]
    .filter(([, m]) => m.length >= 4)
    .map(([group, members]) => ({ group, members, pairs: (members.length * (members.length - 1)) / 2 }))
    .sort((a, b) => b.pairs - a.pairs);
}

export async function runGroupDislocationScan(opts: GroupScanOptions): Promise<DislocationScanResult & { report: GroupScanReport }> {
  const { names, mode, window, zThreshold, anchorThreshold, minBaselineCorr, slopeBars = 20, signal, onProgress } = opts;
  const t0 = performance.now();
  const seen = new Set<string>();
  const uniq = names.filter((n) => n.label && !seen.has(n.label) && seen.add(n.label));
  if (uniq.length < 2) throw new Error("Need at least 2 tickers to scan.");
  const totalPairs = (uniq.length * (uniq.length - 1)) / 2;

  const given: { label: string; points: DataPoint[] }[] = [];
  const book = uniq.filter((n) => n.inWorkbook);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < book.length) {
      const n = book[next++];
      const points = await resolveSeriesDataStatic(`${n.label}:close`).catch(() => [] as DataPoint[]);
      given.push({ label: n.label, points });
    }
  }));

  const since = new Date(Date.now() - HISTORY_YEARS * 365.25 * 86400000).toISOString().slice(0, 10);
  const ids = uniq.filter((n) => !n.inWorkbook).map((n) => ({ id: n.label, label: n.label }));
  const pools: RealWorkerPool[] = [];
  const abort = () => pools.forEach((p) => p.terminate());
  const aborted = new Promise<never>((_, reject) => {
    const stop = () => { abort(); reject(new DOMException("Aborted", "AbortError")); };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
  aborted.catch(() => {});

  try {
    const loader = new RealWorkerPool(newWorker, 1);
    pools.push(loader);
    const loaded = await Promise.race([aborted, loader.run<{ legs: PackedLeg[]; missing: string[]; stale: string[]; tooShort: string[] }>(
      { type: "load", ids, given, window, since, origin: self.location.origin },
      (m) => onProgress?.(m.done, m.total, "load"),
    )]);
    loader.terminate();
    if (!loaded) throw new Error("The scan's loader returned nothing.");
    const { legs, missing, stale, tooShort } = loaded;
    const params: ScanParams = { mode, window, zThreshold, anchorThreshold, minBaselineCorr, slopeBars, ...(opts.baseTf === "weekly" ? { baseTf: "weekly" as const } : {}) };

    const subOf = new Map(uniq.map((n) => [n.label, n.subindustry ?? ""]));
    const groups = mode === "idio" ? idioGroups(legs, subOf) : undefined;
    const pairTotal = groups ? groups.reduce((s, g) => s + g.pairs, 0) : (legs.length * (legs.length - 1)) / 2;
    const fit = Math.max(1, Math.floor(COPY_BUDGET_BYTES / Math.max(1, legBytes(legs))));
    const cores = Math.max(1, ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4) - 1);
    const work = groups ? groups.length : legs.length;
    const stripes = Math.max(1, Math.min(MAX_STRIPES, cores, fit, work));

    const scanners = new RealWorkerPool(newWorker, stripes);
    pools.push(scanners);
    let done = 0;
    const parts = await Promise.race([aborted, Promise.all(Array.from({ length: stripes }, (_, stripe) =>
      scanners.run<{ rows: DislocationRow[]; idioRows: IdioRow[]; skipped: ScanSkipped }>(
        { type: "scan", legs, stripe, stripes, params, groups },
        (m) => { done += m.done; onProgress?.(done, pairTotal, "scan"); },
      ),
    ))]);
    scanners.terminate();

    const rows: DislocationRow[] = [];
    const idioRows: IdioRow[] = [];
    const skipped: ScanSkipped = { noHourly: 0, shortHistory: 0 };
    for (const p of parts) {
      if (!p) continue;
      for (const r of p.rows) rows.push(r);
      for (const r of p.idioRows) idioRows.push(r);
      skipped.noHourly += p.skipped.noHourly;
      skipped.shortHistory += p.skipped.shortHistory;
    }
    const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;
    rows.sort(byScore).forEach((r, i) => { r.rank = i + 1; });
    idioRows.sort(byScore).forEach((r, i) => { r.rank = i + 1; });
    return {
      mode, rows, idioRows, totalPairs,
      scannedPairs: mode === "idio" ? 0 : pairTotal,
      tickers: legs.length, window,
      durationMs: Math.round(performance.now() - t0),
      skipped,
      report: { missing, stale, tooShort, since, bars: new Set(ids.map((x) => x.label)) },
    };
  } finally {
    abort();
  }
}
