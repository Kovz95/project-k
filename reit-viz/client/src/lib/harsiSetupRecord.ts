// Your HARSI pullback's test on prod (docs/long-short-candidates-plan.md §14.3, fixed before it ran; results in §14.7).
// Written by hand from verify-prod.yml what=harsisetup (scripts/study-harsi-setup.ts), run 50942763529 of 2026-12-22;
// a new run replaces these numbers and the date. The Book's grid and Find tab show the pairs' line when the HARSI is
// the judge, and Find shows the names' with its Own HARSI filter.

export type HarsiVerdict = "has worked" | "worked backwards" | "too rare to test" | "no record either way";

export interface HarsiRecordRow {
  /** Weeks with a chart in the setup, and the setups counted. */
  dates: number;
  setups: number;
  /** Mean outcome over 63 and 21 sessions (pairs: the ratio's log move for the side; names: vs the mean of all). */
  mean3: number;
  t3: number;
  t3a: number;
  t3b: number;
  mean1: number;
  t1: number;
  verdict: HarsiVerdict;
}

export const HARSI_RECORD = {
  ran: "2026-12-22",
  run: 50942763529,
  names: 71,
  pairs: 4970,
  weeks: 873,
  from: "2009-12-31",
  to: "2026-09-18",
  pairsLong: { dates: 659, setups: 2781, mean3: 0.0106, t3: 1.95, t3a: 1.38, t3b: 1.40, mean1: 0.0063, t1: 2.19, verdict: "no record either way" },
  pairsShort: { dates: 555, setups: 1976, mean3: 0.0065, t3: 1.18, t3a: 1.27, t3b: 0.50, mean1: 0.003, t1: 0.93, verdict: "no record either way" },
  namesLong: { dates: 37, setups: 51, mean3: -0.0074, t3: -1.13, t3a: -2.0, t3b: -0.02, mean1: 0.002, t1: 0.27, verdict: "too rare to test" },
  namesShort: { dates: 21, setups: 30, mean3: 0.0389, t3: 2.81, t3a: 1.55, t3b: 6.74, mean1: 0.0164, t1: 1.68, verdict: "too rare to test" },
} as const satisfies Record<string, unknown> & { pairsLong: HarsiRecordRow; pairsShort: HarsiRecordRow; namesLong: HarsiRecordRow; namesShort: HarsiRecordRow };

const pct = (x: number) => `${(100 * Math.abs(x)).toFixed(2)}%`;
const word = (v: HarsiVerdict) => (v === "no record either way" ? "No record either way" : v === "too rare to test" ? "Too rare to test" : v === "has worked" ? "It has worked" : "It has worked backwards");

/** The judge's record in words: pairs in the long setup (going up) and in the short one (going down). */
export function harsiJudgeRecordText(): string {
  const R = HARSI_RECORD, L = R.pairsLong, S = R.pairsShort;
  return `Its test (every ordered pair of the ${R.names} workbook REITs, each week ${R.from.slice(0, 4)}–${R.to.slice(0, 4)}): charts in the long setup went ${L.mean3 >= 0 ? "up" : "down"} ${pct(L.mean3)} on average over the next 3 months (t ${L.t3.toFixed(2)}; ${L.t3a.toFixed(2)} and ${L.t3b.toFixed(2)} in each half), and charts in the short setup ${S.mean3 >= 0 ? "went down" : "went up"} ${pct(S.mean3)} (t ${S.t3.toFixed(2)}). ${word(L.verdict)} on either side: a long setup isn't shown to keep a chart going up.`;
}

/** The Own HARSI column's record in words: names on their own against the mean of all. */
export function harsiOwnRecordText(): string {
  const R = HARSI_RECORD;
  return `Tested on the ${R.names} workbook REITs' own charts, each week ${R.from.slice(0, 4)}–${R.to.slice(0, 4)}: a name was in the long setup in ${R.namesLong.dates} weeks and the short in ${R.namesShort.dates}, too few to judge (the test needs ${40}).`;
}
