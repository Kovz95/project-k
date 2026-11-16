// Estimate revision momentum (Ranking › Est. revisions), shared by the server's
// /api/batch-revision-momentum and the client fallback in lib/dataService.
//
// revNd = % change in the estimate over the last N CALENDAR days, ending on the
// as-of date (the Ranking Date, or the latest data when none is set). The
// estimate is step-held: its value "N days ago" is the last print on or before
// that date. (It used to step back N data points, which on a daily series is
// ~1.4N calendar days and on a sparse series could be years, and it ignored the
// Ranking Date.)

export const REVISION_LOOKBACK_DAYS = [30, 60, 90] as const;

export interface RevisionMomentum {
  currentEstimate: number | null;
  /** Date of the estimate used as "now" (≤ as-of). */
  asOfDate: string | null;
  rev30d: number | null;
  rev60d: number | null;
  rev90d: number | null;
  trailValues: number[];
  trailDates: string[];
}

const EMPTY: RevisionMomentum = { currentEstimate: null, asOfDate: null, rev30d: null, rev60d: null, rev90d: null, trailValues: [], trailDates: [] };

const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.parse(d.length === 10 ? `${d}T00:00:00Z` : d);

/**
 * @param pairs    [dateIndex, value] points of the estimate (any order).
 * @param allDates the dataset's date axis (dateIndex → "YYYY-MM-DD").
 * @param asOf     optional "YYYY-MM-DD"; points after it are ignored.
 */
export function computeRevisionMomentum(pairs: [number, number][], allDates: string[], asOf?: string | null): RevisionMomentum {
  const pts = pairs
    .filter(([idx, v]) => idx >= 0 && idx < allDates.length && Number.isFinite(v) && !!allDates[idx] && (!asOf || allDates[idx] <= asOf))
    .sort((a, b) => a[0] - b[0]);
  if (!pts.length) return { ...EMPTY };
  const [lastIdx, latestVal] = pts[pts.length - 1];
  const lastDate = allDates[lastIdx];
  const lastMs = toMs(lastDate);
  const out: RevisionMomentum = { ...EMPTY, currentEstimate: latestVal, asOfDate: lastDate };
  const firstMs = toMs(allDates[pts[0][0]]);
  for (const lb of REVISION_LOOKBACK_DAYS) {
    const targetMs = lastMs - lb * DAY_MS;
    if (!(firstMs <= targetMs)) continue; // history doesn't reach back that far
    // Last print on or before the target date (step-held estimate).
    let past: number | null = null;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (toMs(allDates[pts[i][0]]) <= targetMs) { past = pts[i][1]; break; }
    }
    if (past == null || past === 0) continue;
    const rev = ((latestVal - past) / Math.abs(past)) * 100;
    if (lb === 30) out.rev30d = rev; else if (lb === 60) out.rev60d = rev; else out.rev90d = rev;
  }
  const trail = pts.slice(-120);
  out.trailValues = trail.map((p) => p[1]);
  out.trailDates = trail.map((p) => allDates[p[0]]);
  return out;
}
