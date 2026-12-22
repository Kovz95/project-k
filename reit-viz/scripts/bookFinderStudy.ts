// The Book finder's test (docs/long-short-candidates-plan.md §4, F3): did names the Find tab would have passed go on to
// beat the other leg of a book by more than names it would have failed? The rule was fixed in the plan before the
// first run; this file is it, pure, so scripts/book-finder-study.test.ts can hold it to the page and to a hand count.
// The command line (load from prod, made-up data, run, report) is scripts/study-book-finder.ts.
import { RATIO_MIN_BARS, callOf, minBarsOk, passes, ratioJudge, type RatioJudge, type RatioPanel } from "../client/src/lib/bookRatios";
import { pairIndexOf, scorePairsAtDates } from "../client/src/lib/pairRank";
import { neweyWestT } from "../client/src/lib/pairRankStats";

/** The rule's numbers, as §4 fixed them. */
export const RULE = {
  pass: 0.8,
  sets: 200,
  seed: 20261221,
  horizons: [21, 63] as const,
  /** Newey-West lag per horizon. */
  lags: { 21: 1, 63: 3 } as Record<number, number>,
  /** A date counts once this many names have RATIO_MIN_BARS bars. */
  minNames: 10,
  /** A name's close at entry or exit: its last within this many sessions at or before. */
  stale: 5,
  judges: ["trend", "reversion", "breakout"],
  /** The verdict's horizon. */
  verdictH: 63,
} as const;

export type Side = "short" | "long";

/** Month-ends: the last session of each calendar month on the axis. The axis's last day ends no month (it may be
 *  mid-month), so it is never one. */
export function monthEnds(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < dates.length; i++) if (dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7)) out.push(i);
  return out;
}

/** Each name's bars so far: own[i][t] = finite values of series i in [0, t]. */
function ownCounts(panel: RatioPanel): Int32Array[] {
  return panel.series.map((x) => {
    const c = new Int32Array(x.length);
    let k = 0;
    for (let t = 0; t < x.length; t++) { if (Number.isFinite(x[t])) k++; c[t] = k; }
    return c;
  });
}

/**
 * Every ordered pair's call at each date, from bars up to that date only: calls[d][i * n + j] is +1 when i ÷ j goes up,
 * −1 when it goes down, 0 unclear (the page's `callOf`, and unclear under RATIO_MIN_BARS shared bars). The scores
 * come from Pair Rank's walk-forward (`scorePairsAtDates`) for i < j; j ÷ i is the mirror.
 */
export function callGrid(panel: RatioPanel, judge: RatioJudge, ends: number[]): Int8Array[] {
  const n = panel.series.length;
  const val = scorePairsAtDates({
    dates: panel.dates, series: panel.series, specs: judge.specs, n, minBars: RATIO_MIN_BARS, freq: "daily",
    endIdxs: ends.map((e) => e + 1), partial: false,
  });
  const out = ends.map(() => new Int8Array(n * n));
  const ci = ends.map((_, k) => k);
  for (let i = 0; i < n; i++) {
    const a = panel.series[i];
    for (let j = i + 1; j < n; j++) {
      const b = panel.series[j];
      // Shared bars up to each date, in one walk.
      let shared = 0, t = 0;
      const p = pairIndexOf(n, i, j);
      for (const k of ci) {
        const e = ends[k];
        for (; t <= e; t++) if (Number.isFinite(a[t]) && Number.isFinite(b[t])) shared++;
        if (!minBarsOk(shared, "daily")) continue;
        const c = callOf(val.s[k][p], val.conf[k][p], judge.tau, judge.confMin);
        const v = c === "up" ? 1 : c === "down" ? -1 : 0;
        out[k][i * n + j] = v;
        out[k][j * n + i] = -v as -1 | 0 | 1;
      }
    }
  }
  return out;
}

/** Seeded draws, so a run repeats. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export interface StudySet { longs: number[]; shorts: number[] }

/** `count` books of nL longs and nS shorts, each drawn without replacement from n names, held fixed. */
export function randomSets(n: number, nL: number, nS: number, count: number, seed: number): StudySet[] {
  const r = rng(seed);
  const out: StudySet[] = [];
  for (let k = 0; k < count; k++) {
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < nL + nS && i < n; i++) { const j = i + Math.floor(r() * (n - i)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    out.push({ longs: idx.slice(0, nL), shorts: idx.slice(nL, nL + nS) });
  }
  return out;
}

/** A name's close at axis index t: its last within RULE.stale sessions at or before; NaN when none. Closes are raw
 *  (not logs). */
export function closeAt(closes: Float64Array, t: number): number {
  if (t >= closes.length) return NaN;
  for (let k = t; k >= 0 && k >= t - RULE.stale; k--) if (Number.isFinite(closes[k]) && closes[k] > 0) return closes[k];
  return NaN;
}

/** Price return from the session after the month-end `e` to `h` sessions later. */
export function forwardReturn(closes: Float64Array, e: number, h: number): number {
  const a = closeAt(closes, e + 1), b = closeAt(closes, e + 1 + h);
  return a > 0 && b > 0 ? b / a - 1 : NaN;
}

export interface SetDate {
  /** Mean outcome of passing names minus failing names; NaN without both. */
  spread: number;
  pass: number[];
  fail: number[];
}

/**
 * One set, one side, one date: each candidate's pass (the page's rule on the date's calls) and outcome (good for the
 * side sought: the longs' return minus the name's for a new short, the name's minus the shorts' for a new long).
 */
export function setDate(
  calls: Int8Array, n: number, own: Int32Array[], e: number, ret: Float64Array, set: StudySet, side: Side,
): SetDate | null {
  const judged = (i: number) => own[i][e] >= RATIO_MIN_BARS;
  const leg = (side === "short" ? set.longs : set.shorts).filter(judged);
  if (!leg.length) return null;
  const legRets = leg.map((i) => ret[i]).filter((x) => Number.isFinite(x));
  if (!legRets.length) return null;
  const legRet = legRets.reduce((a, b) => a + b, 0) / legRets.length;
  const inSet = new Set([...set.longs, ...set.shorts]);
  const pass: number[] = [], fail: number[] = [];
  for (let c = 0; c < n; c++) {
    if (inSet.has(c) || !judged(c) || !Number.isFinite(ret[c])) continue;
    let up = 0;
    // Up is good for the side sought: long ÷ the name for a new short, the name ÷ short for a new long.
    for (const o of leg) if ((side === "short" ? calls[o * n + c] : calls[c * n + o]) === 1) up++;
    const outcome = side === "short" ? legRet - ret[c] : ret[c] - legRet;
    (passes({ up, down: 0, n: leg.length }, RULE.pass) ? pass : fail).push(outcome);
  }
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  return { spread: pass.length && fail.length ? mean(pass) - mean(fail) : NaN, pass, fail };
}

export interface Summary {
  /** Dates with a spread. */
  dates: number;
  first: string;
  last: string;
  mean: number;
  t: number | null;
  t1: number | null;
  t2: number | null;
  mean1: number;
  mean2: number;
  passMean: number;
  failMean: number;
  passHit: number;
  failHit: number;
  /** Outcomes counted (set × date × name). */
  nPass: number;
  nFail: number;
  /** Average passing names per set and date. */
  passPerDate: number;
}

export type Verdict = "has worked" | "worked backwards" | "no record either way";

export function verdictOf(s: Pick<Summary, "t1" | "t2">): Verdict {
  if (s.t1 != null && s.t2 != null && s.t1 >= 2 && s.t2 >= 2) return "has worked";
  if (s.t1 != null && s.t2 != null && s.t1 <= -2 && s.t2 <= -2) return "worked backwards";
  return "no record either way";
}

const meanOf = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

/** A date series of spreads (NaN = no spread that date) into the rule's statistics. */
export function summarize(dates: string[], spreads: number[], pass: number[], fail: number[], lag: number, passCount: number, setDates: number): Summary {
  const ok = spreads.map((x, k) => ({ x, d: dates[k] })).filter((r) => Number.isFinite(r.x));
  const xs = ok.map((r) => r.x);
  const half = Math.floor(xs.length / 2);
  return {
    dates: xs.length,
    first: ok[0]?.d ?? "",
    last: ok[ok.length - 1]?.d ?? "",
    mean: meanOf(xs),
    t: neweyWestT(xs, lag),
    t1: neweyWestT(xs.slice(0, half), lag),
    t2: neweyWestT(xs.slice(half), lag),
    mean1: meanOf(xs.slice(0, half)),
    mean2: meanOf(xs.slice(half)),
    passMean: meanOf(pass),
    failMean: meanOf(fail),
    passHit: pass.length ? pass.filter((x) => x > 0).length / pass.length : NaN,
    failHit: fail.length ? fail.filter((x) => x > 0).length / fail.length : NaN,
    nPass: pass.length,
    nFail: fail.length,
    passPerDate: setDates ? passCount / setDates : NaN,
  };
}

export interface StudyInput {
  panel: RatioPanel;
  /** Raw closes per name, on the panel's axis. */
  closes: Float64Array[];
  book: StudySet;
  /** Random books (defaults to the rule's). */
  sets?: StudySet[];
  judges?: string[];
  /** Month-ends to score (defaults to every one the rule allows). */
  ends?: number[];
  onProgress?: (msg: string) => void;
}

export interface StudyRow {
  judge: string;
  side: Side;
  h: number;
  /** "random" = the 200 random books averaged at each date; "book" = your book alone. */
  who: "random" | "book";
  summary: Summary;
  verdict: Verdict | null;
}

/** The month-ends the rule scores: at least RULE.minNames names with RATIO_MIN_BARS bars. */
export function studyEnds(panel: RatioPanel): number[] {
  const own = ownCounts(panel);
  return monthEnds(panel.dates).filter((e) => own.filter((c) => c[e] >= RATIO_MIN_BARS).length >= RULE.minNames);
}

export function runStudy(input: StudyInput): StudyRow[] {
  const { panel, closes, book } = input;
  const n = panel.series.length;
  const own = ownCounts(panel);
  const ends = input.ends ?? studyEnds(panel);
  const sets = input.sets ?? randomSets(n, book.longs.length, book.shorts.length, RULE.sets, RULE.seed);
  const rows: StudyRow[] = [];
  for (const id of input.judges ?? RULE.judges) {
    const judge = ratioJudge(id);
    const t0 = Date.now();
    const grid = callGrid(panel, judge, ends);
    input.onProgress?.(`${judge.label}: ${ends.length} month-ends × ${(n * (n - 1)) / 2} pairs scored in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    for (const h of RULE.horizons) {
      const rets = ends.map((e) => Float64Array.from(closes, (c) => forwardReturn(c, e, h)));
      for (const side of ["short", "long"] as Side[]) {
        for (const who of ["random", "book"] as const) {
          const group = who === "random" ? sets : [book];
          const spreads: number[] = [];
          const pass: number[] = [], fail: number[] = [];
          let passCount = 0, setDates = 0;
          ends.forEach((e, k) => {
            const per: number[] = [];
            for (const set of group) {
              const r = setDate(grid[k], n, own, e, rets[k], set, side);
              if (!r) continue;
              setDates++;
              passCount += r.pass.length;
              pass.push(...r.pass);
              fail.push(...r.fail);
              if (Number.isFinite(r.spread)) per.push(r.spread);
            }
            spreads.push(per.length ? meanOf(per) : NaN);
          });
          const summary = summarize(ends.map((e) => panel.dates[e]), spreads, pass, fail, RULE.lags[h], passCount, setDates);
          rows.push({ judge: id, side, h, who, summary, verdict: who === "random" && h === RULE.verdictH ? verdictOf(summary) : null });
        }
      }
    }
  }
  return rows;
}
