// Pure dividend-spread math (import-free so scripts/test-div-spread.ts can run it).
export interface TimeValueLike { time: string; value: number }

/** Yield series (percent) minus the rate forward-filled onto the yield's dates:
 *  the last rate known on or before each date, never looked ahead. */
export function spreadSeries(yieldPts: TimeValueLike[], rate: TimeValueLike[]): TimeValueLike[] {
  const r = rate.filter((p) => Number.isFinite(p.value)).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  const out: TimeValueLike[] = [];
  let k = 0, last = NaN;
  for (const p of yieldPts) {
    if (!Number.isFinite(p.value)) continue;
    while (k < r.length && r[k].time <= p.time) { last = r[k].value; k++; }
    if (Number.isFinite(last)) out.push({ time: p.time, value: p.value - last });
  }
  return out;
}
