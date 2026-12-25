// The peer benchmark of a "Relative to peers" run, on the bars its forward returns are read on.
//
// An optimizer reads a signal's forward returns on the name's daily series (lib/forwardReturns
// computeForwardProfile), also when the signals come from weekly or monthly bars: a weekly signal is scored from
// the daily close of its week's last day. So the benchmark it takes off has to be on those same daily bars. Until
// 2026-12-25 the MA Cross runs handed over the benchmark on the signal's bars (weekly on a weekly run), and the
// function ignored it either way.

/** A peer series on the date axis, placed on a price series' own days: one value per entry of `globalIndices`
 *  (the date-axis position of each of its bars, -1 where it has none), a missing day taking the last value before
 *  it. Leading days before the peers' first value stay NaN, and a return read from one stays the name's own. */
export function benchmarkOnBars(peerSeries: ArrayLike<number>, globalIndices: readonly number[]): number[] {
  const out = new Array<number>(globalIndices.length);
  let carry = NaN;
  for (let i = 0; i < globalIndices.length; i++) {
    const g = globalIndices[i];
    const v = g >= 0 ? peerSeries[g] : NaN;
    if (Number.isFinite(v)) carry = v;
    out[i] = carry;
  }
  return out;
}
