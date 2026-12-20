// Where a daily series' real bars end, for the bulk price routes (/api/yahoo-prices/bars and /closes) and baskets.
//
// Yahoo padded a dead or halted name with zero-volume repeats of its last close, so up to PHANTOM_TAIL_MAX of them are
// left off: the series ends at its last real bar and reads as stale. The copy of the alert store's answers (`source:
// "store"`) hold final bars only and are never trimmed: an FX rate or an index has no volume at all, and from the store
// switch (2026-12-19) until this every one lost its newest 15 days here. Goes with Yahoo (one price source step 8 part 3b).
export const PHANTOM_TAIL_MAX = 15;

export function phantomTailEnd(data: { dates: readonly string[]; volumes?: readonly number[]; source?: string }): number {
  const end = data.dates.length;
  const v = data.volumes;
  if (data.source === "store" || !v || v.length !== end) return end;
  let e = end;
  const floor = Math.max(0, end - PHANTOM_TAIL_MAX);
  while (e > floor && !(v[e - 1] > 0)) e--;
  return e;
}
