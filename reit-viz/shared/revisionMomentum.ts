// Estimate revision momentum (Ranking › Est. revisions), shared by the server's
// /api/batch-revision-momentum and the client fallback in lib/dataService.
//
// revNd = % change in the estimate over the last N CALENDAR days, ending on the
// as-of date (the Ranking Date, or the latest data when none is set). The
// estimate is step-held: its value "N days ago" is the last print on or before
// that date. (It used to step back N data points, which on a daily series is
// ~1.4N calendar days and on a sparse series could be years, and it ignored the
// Ranking Date.)
//
// Fiscal-year roll (2026-11-26): FY1 / FY2 estimates step forward a year at the
// Q4 report (mostly February). That step is the growth spread to the next year,
// not a revision, but a raw % change counted it for up to 90 days afterwards.
// With `roll` given, the estimate is chain-linked across each roll exactly as
// the attribution pages do (shared/fyRoll.ts), so only genuine revisions count.
// The current estimate itself is never changed.
import { detectFyRolls, fyRollsFromDates, rollFactorsOn, type FyPoint } from "./fyRoll";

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
  /** Fiscal-year rolls removed inside the 90-day window (dates), when roll-adjusted. */
  rollsRemoved?: string[];
}

/** Sibling FY1 / FY2 series for the roll adjustment. */
export interface RevisionRollInput {
  period: "FY1" | "FY2";
  fy1: [number, number][];
  fy2: [number, number][];
  /** Exact roll days when the workbook recorded them (Bloomberg "fy_roll" events). */
  knownRolls?: string[];
}

const EMPTY: RevisionMomentum = { currentEstimate: null, asOfDate: null, rev30d: null, rev60d: null, rev90d: null, trailValues: [], trailDates: [] };

const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.parse(d.length === 10 ? `${d}T00:00:00Z` : d);

/** "FFO FY2" → its FY1/FY2 siblings and period; null for a metric without a fiscal-year roll. */
export function fyFamilyOf(metric: string): { fy1: string; fy2: string; period: "FY1" | "FY2" } | null {
  const m = /^(FFO|AFFO|EPS) FY([12])$/.exec(String(metric).trim());
  return m ? { fy1: `${m[1]} FY1`, fy2: `${m[1]} FY2`, period: m[2] === "1" ? "FY1" : "FY2" } : null;
}

/**
 * @param pairs    [dateIndex, value] points of the estimate (any order).
 * @param allDates the dataset's date axis (dateIndex → "YYYY-MM-DD").
 * @param asOf     optional "YYYY-MM-DD"; points after it are ignored.
 * @param roll     the estimate's FY1/FY2 siblings: chain-link across fiscal-year rolls.
 */
export function computeRevisionMomentum(pairs: [number, number][], allDates: string[], asOf?: string | null, roll?: RevisionRollInput | null): RevisionMomentum {
  const keep = ([idx, v]: [number, number]) => idx >= 0 && idx < allDates.length && Number.isFinite(v) && !!allDates[idx] && (!asOf || allDates[idx] <= asOf);
  const pts = pairs.filter(keep).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return { ...EMPTY };
  const [lastIdx, latestVal] = pts[pts.length - 1];
  const lastDate = allDates[lastIdx];
  const lastMs = toMs(lastDate);
  const out: RevisionMomentum = { ...EMPTY, currentEstimate: latestVal, asOfDate: lastDate };

  // Roll factors per point (1 = unadjusted). Detection sees only data up to the as-of date.
  let f: number[] = pts.map(() => 1);
  let rollDates: string[] = [];
  if (roll) {
    const toPts = (p: [number, number][]): FyPoint[] => p.filter(keep).sort((a, b) => a[0] - b[0]).map(([i, v]) => ({ time: allDates[i], value: v }));
    const s1 = toPts(roll.fy1), s2 = toPts(roll.fy2);
    if (s1.length > 1 && s2.length > 1) {
      const known = (roll.knownRolls ?? []).filter((d) => typeof d === "string" && (!asOf || d <= asOf));
      const info = known.length ? fyRollsFromDates(s1, s2, roll.period, known) : detectFyRolls(s1, s2, roll.period);
      if (info.dates.length) {
        f = rollFactorsOn(pts.map(([i]) => allDates[i]), info);
        rollDates = info.dates;
      }
    }
  }
  const adj = (k: number) => pts[k][1] * f[k];
  const fNow = f[pts.length - 1];

  const firstMs = toMs(allDates[pts[0][0]]);
  for (const lb of REVISION_LOOKBACK_DAYS) {
    const targetMs = lastMs - lb * DAY_MS;
    if (!(firstMs <= targetMs)) continue; // history doesn't reach back that far
    // Last print on or before the target date (step-held estimate).
    let past = -1;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (toMs(allDates[pts[i][0]]) <= targetMs) { past = i; break; }
    }
    if (past < 0 || adj(past) === 0) continue;
    const rev = ((adj(pts.length - 1) - adj(past)) / Math.abs(adj(past))) * 100;
    if (lb === 30) out.rev30d = rev; else if (lb === 60) out.rev60d = rev; else out.rev90d = rev;
  }
  if (roll) {
    const from = new Date(lastMs - 90 * DAY_MS).toISOString().slice(0, 10);
    out.rollsRemoved = rollDates.filter((d) => d > from && d <= lastDate);
  }
  // Sparkline on the same basis, scaled so its last point is today's estimate.
  const start = Math.max(0, pts.length - 120);
  out.trailValues = pts.slice(start).map((p, j) => p[1] * f[start + j] / fNow);
  out.trailDates = pts.slice(start).map((p) => allDates[p[0]]);
  return out;
}
