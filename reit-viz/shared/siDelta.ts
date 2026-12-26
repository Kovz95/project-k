// SI Δ metrics, counted in exchange REPORTS rather than trading days.
//
// Short Interest% only changes on the twice-monthly settlement dates (15th and
// month-end) and is step-held in between, so a 5-trading-day "1W" change was
// zero ~half the time — and ALL the time once the latest report is more than a
// week old (e.g. a workbook uploaded before the next report publishes). Each
// distinct run of values is one report; "SI Δ Last Report" is the change vs the
// prior report, and 1M/3M/6M step back 2/6/12 reports (≈ the same spans).
//
// "SI Δ Last Report" was "SI Δ 1W" (a 5-trading-day change); the old name is
// kept as a hidden alias so saved layouts, screens, alerts and presets work.
// A report whose value exactly equals the previous one merges into it (rare at
// the stored precision).

export const SI_DELTA_REPORTS: Record<string, number> = {
  "SI Δ Last Report": 1,
  "SI Δ 1M": 2,
  "SI Δ 3M": 6,
  "SI Δ 6M": 12,
  "SI Δ 1W": 1, // legacy alias of "SI Δ Last Report"
};

/** Pickable SI Δ metric names (legacy aliases excluded). */
export const SI_DELTA_NAMES = ["SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M"];

type Pairs = ReadonlyArray<readonly [number, number]>;

function sortedPairs(pairs: Pairs): Pairs {
  for (let i = 1; i < pairs.length; i++) {
    if (pairs[i][0] < pairs[i - 1][0]) return [...pairs].sort((a, b) => a[0] - b[0]);
  }
  return pairs;
}

/** Δ vs `reportsBack` reports earlier at every stored point ([dateIdx, value] pairs). */
export function siDeltaSeries(pairs: Pairs, reportsBack: number): [number, number][] {
  const out: [number, number][] = [];
  const reports: number[] = [];
  for (const [idx, v] of sortedPairs(pairs)) {
    if (!Number.isFinite(v)) continue;
    if (reports.length === 0 || v !== reports[reports.length - 1]) reports.push(v);
    const r = reports.length - 1;
    if (r >= reportsBack) out.push([idx, v - reports[r - reportsBack]]);
  }
  return out;
}

/** Δ vs `reportsBack` reports earlier, as of `targetIdx` (null when there's not enough history). */
export function siDeltaAt(pairs: Pairs, targetIdx: number, reportsBack: number): number | null {
  const reports: number[] = [];
  for (const [idx, v] of sortedPairs(pairs)) {
    if (idx > targetIdx) break;
    if (!Number.isFinite(v)) continue;
    if (reports.length === 0 || v !== reports[reports.length - 1]) reports.push(v);
  }
  const r = reports.length - 1;
  return r >= reportsBack ? reports[r] - reports[r - reportsBack] : null;
}
