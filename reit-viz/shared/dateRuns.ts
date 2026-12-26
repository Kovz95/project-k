// Which days a list of values falls on, sent small: the global date indices of
// consecutive values as [first index, how many] runs. A daily series is one or
// two runs, so a reader can find the value at a date without a date per value.
// (docs/live-valuation-plan.md P4: counting bars back from the end of series
// that end on different days put them on different dates.)
export type DateRuns = [number, number][];

/** Ascending indices → runs. */
export function toDateRuns(idx: readonly number[]): DateRuns {
  const out: DateRuns = [];
  for (const i of idx) {
    const r = out[out.length - 1];
    if (r && i === r[0] + r[1]) r[1]++;
    else out.push([i, 1]);
  }
  return out;
}

/** How many values are dated at or before index `at`, and the last one's index (−1 = none). */
export function runsUpTo(runs: DateRuns, at: number): { count: number; last: number } {
  let count = 0, last = -1;
  for (const [from, n] of runs) {
    if (from > at) break;
    const k = Math.min(n, at - from + 1);
    count += k;
    last = from + k - 1;
  }
  return { count, last };
}
