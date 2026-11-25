// Disloc › Chart: the pair's ratio and the expanding z of its log spread. Same legs, join and
// points as the scan that flagged the row, so the last z is the row's Spread z.
import { resolveSeriesDataStatic, type DataPoint } from "./macroStatic";
import { strideBack } from "./dislocKernel";
import { loadBars } from "./yahooBars";

/** What a group run read: its first date, and the names it took from Yahoo. */
export interface DislocRunSource { since: string; bars: ReadonlySet<string> }

export interface DislocDetail {
  ratio: { time: string; value: number }[];
  z: { time: string; value: number | null }[];
  lastZ: number | null;
  /** Legs on dividend-adjusted closes since `since` (a group run's Yahoo names). */
  adjusted: string[];
}

/** The scan's leg: a workbook name's stored close, or a Yahoo name's bars exactly as the run loads them. */
export async function loadDislocLeg(label: string, run?: DislocRunSource | null): Promise<DataPoint[]> {
  if (!run?.bars.has(label)) return (await resolveSeriesDataStatic(`${label}:close`)) ?? [];
  let pts: DataPoint[] = [];
  await loadBars([label], {
    since: run.since, fields: ["adjCloses"],
    onChunk: (rows) => {
      for (const r of Object.values(rows)) if (r.adjCloses) pts = r.dates.map((time, i) => ({ time, value: r.adjCloses![i] }));
    },
  });
  return pts;
}

/** Ratio and expanding log-spread z (population σ). Weekly base = every 5th joined day back from the latest, as the scan takes them. */
export function dislocSpread(a: DataPoint[], b: DataPoint[], weekly = false): Omit<DislocDetail, "adjusted"> {
  const ok = (v: number) => Number.isFinite(v) && v > 0;
  const mb = new Map(b.filter((p) => ok(p.value)).map((p) => [p.time, p.value]));
  const joined = a.filter((p) => ok(p.value) && mb.has(p.time));
  const days = weekly ? strideBack({ x: joined.map((_, i) => i), y: joined.map((_, i) => i) }, 5).x : joined.map((_, i) => i);
  const ratio = days.map((i) => ({ time: String(joined[i].time), value: joined[i].value / mb.get(joined[i].time)! }));
  let s = 0, s2 = 0, lastZ: number | null = null;
  // Differences of the two logs, the scan's arithmetic.
  const spread = days.map((i) => Math.log(joined[i].value) - Math.log(mb.get(joined[i].time)!));
  const c = spread[0] ?? 0; // running sums of small numbers
  const z = ratio.map((pt, k) => {
    const v = spread[k] - c;
    s += v; s2 += v * v;
    const n = k + 1, mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
    const value = n < 30 || sd < 1e-9 ? null : (v - mean) / sd;
    if (value != null) lastZ = value;
    return { time: pt.time, value };
  });
  return { ratio, z, lastZ };
}

export async function loadDislocDetail(a: string, b: string, run?: DislocRunSource | null, weekly = false): Promise<DislocDetail> {
  const [sa, sb] = await Promise.all([loadDislocLeg(a, run), loadDislocLeg(b, run)]);
  return { ...dislocSpread(sa, sb, weekly), adjusted: [a, b].filter((l) => run?.bars.has(l)) };
}
