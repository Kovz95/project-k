// A Pair Screener run: load every leg once onto the global date axis, then score
// tiles of two blocks on a worker pool. Rows come back in the order the old
// pair-by-pair loop gave, so ties sort the same.
import { getCloseLegMap, getDates, getTickers } from "@/lib/dataService";
import { loadBars } from "@/lib/yahooBars";
import { createSweepPool } from "@/lib/sweepPool";
import { screenTile, type CointTile, type PairResult, type PairScreenFilters, type PairScreenSettings } from "@/lib/pairsScreenerMath";
import { barKey, isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor } from "@shared/usMarketCalendar";

/** Legs per block. A job carries two blocks, so it stays a few MB at any run size. */
const TILE_LEGS = 64;
const LOAD_LANES = 6;

export interface CointRun {
  legs: string[];
  st: PairScreenSettings;
  /** Set past the keep-all size: only rows that pass are kept. */
  filters: PairScreenFilters | null;
  global: boolean;
  isCancelled: () => boolean;
  onLoad: (done: number, total: number) => void;
  onPairs: (donePairs: number, rowsSoFar: PairResult[]) => void;
}

/** Dense close per leg on `dates`, NaN where it has no bar. Legs with nothing stay out. */
async function loadCloses(run: CointRun, dates: string[]): Promise<Map<string, Float64Array>> {
  const { legs, global, isCancelled, onLoad } = run;
  const out = new Map<string, Float64Array>();
  const T = dates.length;
  const workbook = new Set((await getTickers()).map((t) => String(t.ticker).toUpperCase()));
  // Only a Global run goes through the bulk route; Workbook keeps its own loader.
  const bulk = global ? legs.filter((l) => !workbook.has(l.toUpperCase())) : [];
  const bulkSet = new Set(bulk);
  const single = legs.filter((l) => !bulkSet.has(l));
  let done = 0;
  if (bulk.length) {
    const at = new Map(dates.map((d, i) => [d, i]));
    const byId = new Map(bulk.map((l) => [l.toUpperCase(), l]));
    await loadBars(bulk, {
      fields: ["closes"], isCancelled,
      onChunk: (rows, n) => {
        for (const [sym, row] of Object.entries(rows)) {
          const leg = byId.get(sym.toUpperCase());
          if (!leg || !row.closes) continue;
          const arr = new Float64Array(T).fill(NaN);
          let any = false;
          for (let i = 0; i < row.dates.length; i++) {
            const gi = at.get(row.dates[i]);
            if (gi !== undefined && Number.isFinite(row.closes[i])) { arr[gi] = row.closes[i]; any = true; }
          }
          if (any) out.set(leg, arr);
        }
        done = n;
        onLoad(done, legs.length);
      },
    });
    done = bulk.length;
  }
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(LOAD_LANES, single.length) }, async () => {
    while (next < single.length && !isCancelled()) {
      const leg = single[next++];
      const m = await getCloseLegMap(leg, dates).catch(() => null);
      if (m) {
        const arr = new Float64Array(T).fill(NaN);
        for (const [i, v] of m) if (i < T) arr[i] = v;
        out.set(leg, arr);
      }
      onLoad(++done, legs.length);
    }
  }));
  return out;
}

export async function runCointScreen(run: CointRun): Promise<{ rows: PairResult[] }> {
  const { legs, st, filters, isCancelled, onPairs } = run;
  const dates = await getDates();
  let limit = dates.length;
  if (st.asOf) while (limit > 0 && dates[limit - 1] > st.asOf) limit--;
  // Weekly: week ids per date, and the unfinished last week left out (completed weeks only).
  let weekKey: Int32Array | null = null;
  if (st.bars === "weekly") {
    weekKey = Int32Array.from(dates, (d) => barKey(d.slice(0, 10), "weekly"));
    if (limit > 0 && !isPeriodComplete(dates[limit - 1].slice(0, 10), "weekly", holidayCalendarFor(...legs))) {
      const k = weekKey[limit - 1];
      while (limit > 0 && weekKey[limit - 1] === k) limit--;
    }
  }
  const closes = await loadCloses(run, dates);
  if (isCancelled()) return { rows: [] };

  const blocks = Math.ceil(legs.length / TILE_LEGS);
  const rangeOf = (b: number) => Array.from({ length: Math.min(TILE_LEGS, legs.length - b * TILE_LEGS) }, (_, k) => b * TILE_LEGS + k);
  const jobs: Array<[number, number]> = [];
  for (let a = 0; a < blocks; a++) for (let b = a; b < blocks; b++) jobs.push([a, b]);

  const pool = createSweepPool(() => new Worker(new URL("../workers/pairsCoint.worker.ts", import.meta.url), { type: "module" }));
  const rows: PairResult[] = [];
  const ords: number[] = [];
  const n = legs.length;
  let next = 0, done = 0;
  const lane = async () => {
    while (next < jobs.length && !isCancelled()) {
      const [a, b] = jobs[next++];
      const A = rangeOf(a), B = a === b ? [] : rangeOf(b);
      const all = [...A, ...B];
      // A leg with no bars still counts as pairs done, and scores nothing.
      const kept = all.filter((i) => closes.has(legs[i]));
      const keptA = kept.filter((i) => i < A[0] + A.length);
      const pairs = a === b ? (A.length * (A.length - 1)) / 2 : A.length * B.length;
      const tile: CointTile = {
        labels: kept.map((i) => legs[i]), series: kept.map((i) => closes.get(legs[i])!),
        crossAt: a === b ? 0 : keptA.length, limit, st, filters, weekKey,
      };
      const r = await pool.run<ReturnType<typeof screenTile>>({ type: "tile", tile }, async () => screenTile(tile));
      if (r) r.rows.forEach((row, k) => { rows.push(row); ords.push(kept[r.at[2 * k]] * n + kept[r.at[2 * k + 1]]); });
      done += pairs;
      onPairs(done, rows);
    }
  };
  await Promise.all(Array.from({ length: pool.size }, lane));
  pool.terminate();
  const perm = Array.from(rows.keys()).sort((x, y) => ords[x] - ords[y]);
  return { rows: perm.map((i) => rows[i]) };
}
