// The Book finder's test on prod (docs/long-short-candidates-plan.md: the rule in §4, fixed before it ran; the results
// in §10). Written by hand from verify-prod.yml what=finder (scripts/study-book-finder.ts) of 2026-12-22, the 200
// random books' rows; a new run replaces these numbers and the date. The Find tab shows the line for the judge and
// side picked.
import type { FindSide } from "./bookRatios";

export type FinderVerdict = "has worked" | "worked backwards" | "no record either way";

export interface FinderRecordRow {
  /** Passing names' outcome minus failing names', over 63 sessions: + = better for the side sought (a new short
   *  trailing the longs, a new long beating the shorts). */
  gap3: number;
  /** Newey-West t of gap3 over the month-ends, and on each half. */
  t3: number;
  t3a: number;
  t3b: number;
  /** The same over 21 sessions. */
  gap1: number;
  t1: number;
  /** Share of passing and failing names that did better than the other leg over 63 sessions. */
  passHit3: number;
  failHit3: number;
  verdict: FinderVerdict;
}

export const FINDER_RECORD = {
  ran: "2026-12-22",
  names: 71,
  months: 197,
  from: "2010-07-30",
  to: "2026-11-30",
  books: 200,
  longs: 3,
  shorts: 1,
  pass: 0.8,
  tf: "daily" as const,
  rows: {
    "trend:short": { gap3: 0.0021, t3: 0.28, t3a: 0.41, t3b: 0.07, gap1: 0.0006, t1: 0.2, passHit3: 0.53, failHit3: 0.5, verdict: "no record either way" },
    "trend:long": { gap3: 0.004, t3: 0.81, t3a: 0.87, t3b: 0.34, gap1: 0.0008, t1: 0.36, passHit3: 0.51, failHit3: 0.48, verdict: "no record either way" },
    "reversion:short": { gap3: -0.0031, t3: -0.84, t3a: -0.9, t3b: -0.35, gap1: 0.0002, t1: 0.14, passHit3: 0.48, failHit3: 0.51, verdict: "no record either way" },
    "reversion:long": { gap3: -0.0028, t3: -1.03, t3a: -1.46, t3b: -0.24, gap1: -0.0005, t1: -0.43, passHit3: 0.48, failHit3: 0.5, verdict: "no record either way" },
    "breakout:short": { gap3: -0.0021, t3: -0.49, t3a: 0.19, t3b: -0.74, gap1: -0.002, t1: -0.84, passHit3: 0.51, failHit3: 0.5, verdict: "no record either way" },
    "breakout:long": { gap3: 0.0024, t3: 0.83, t3a: 0.32, t3b: 0.8, gap1: 0.0001, t1: 0.04, passHit3: 0.5, failHit3: 0.49, verdict: "no record either way" },
  } as Record<string, FinderRecordRow>,
};

/** The record for a judge and side; null for a judge the test didn't run. */
export function finderRecord(judgeId: string, side: FindSide): FinderRecordRow | null {
  return FINDER_RECORD.rows[`${judgeId}:${side}`] ?? null;
}
