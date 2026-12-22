// Daily Ranks' ninth way of judging: your HARSI pullback (docs/long-short-candidates-plan.md §14.4, F4b). Each pair's
// verdict on a day is the Book's HARSI judge's score on the pair's own chart (+ the long setup's parts in quarters, −
// the short's: lib/harsiSetup.ts), and each name's reading against cash is its own chart's score. A pair is always read
// on one chart, the alphabetically first name ÷ the other, and turned over where the list has them the other way: the
// HARSI of B ÷ A is close to the mirror of A ÷ B's but not exactly, so the order a group's names come in changes nothing. Read as of each day: the candles up to it, its week counted once the market has no session
// left in it (shared/formingPeriod), so a list rebuilt for a past day is the one that day would have made, and the
// Book's judge (POST /api/harsi-setup with that day) reads the same.
//
// Pure: the nightly worker (lib/dailyRankRun.ts) loads the candles and calls these. The engine must be on in the thread.
import { finishRuleFor, periodFinished } from "@shared/formingPeriod";
import type { OhlcBar } from "./indicators";
import { HARSI_SETUP, lastIndexOn, pairInput, readingWith, setupScore, setupSeries, singleInput, type SetupSeries } from "./harsiSetup";

export const HARSI_METHOD_ID = "harsi";
/** Names a HARSI setup ranks at most: every pair is a chart of its own (about 7 ms each), so 200 names take a few
 *  minutes a night where Pair Rank's closes take seconds. */
export const HARSI_MAX_NAMES = 200;
/** Daily bars read before the first day a list needs: the HARSI's Wilder RSI, its Heikin-Ashi open and a 20-week EMA
 *  forget where they started long before this (server/harsiSetup.ts HARSI_KEEP_BARS, the Book's). */
export const HARSI_LEAD_BARS = 2520;
/** In every HARSI setup's hash (lib/dailyRank setupHash): raise it when the rule's numbers change, so a stretch of
 *  history never mixes lists from two rules. */
export const HARSI_RECIPE = 1;
export const harsiRecipeKey = (): string => `harsi:${HARSI_RECIPE}:${JSON.stringify(HARSI_SETUP)}`;

/** A chart's score as of each day (NaN: no reading then). `symbol` is the chart's ("A", or "A/B" for a pair), for
 *  its market's calendar. */
export function scoresOn(s: SetupSeries, days: readonly string[], symbol: string): Float64Array {
  const out = new Float64Array(days.length).fill(NaN);
  if (!s.days.length) return out;
  const rule = finishRuleFor(symbol, days[0]);
  for (let k = 0; k < days.length; k++) {
    const i = lastIndexOn(s.days, days[k]);
    if (i < 0) continue;
    out[k] = setupScore(readingWith(s, i, periodFinished(s.days[i], "weekly", { ...rule, today: days[k] })));
  }
  return out;
}

export interface HarsiPairDays {
  /** Per day asked: each pair's score in Pair Rank's order (pairAt / pairIndexOf: i < j, + = i ahead). */
  s: Float32Array[];
  /** 1 where the pair's chart has a reading that day, else 0. */
  conf: Float32Array[];
}

/** Every pair of `names` on each day. A name without candles (null) leaves its pairs unread. */
export function harsiPairScores(names: readonly string[], bars: ReadonlyArray<readonly OhlcBar[] | null>, days: readonly string[]): HarsiPairDays {
  const n = names.length, P = (n * (n - 1)) / 2;
  const s = days.map(() => new Float32Array(P)), conf = days.map(() => new Float32Array(P));
  let p = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++, p++) {
      if (!bars[i]?.length || !bars[j]?.length) continue;
      // The chart: the alphabetically first ÷ the other; + means the first is ahead.
      const flip = names[j] < names[i];
      const [x, y] = flip ? [j, i] : [i, j];
      const input = pairInput(bars[x]!, bars[y]!);
      if (input.daily.length < 2) continue;
      const v = scoresOn(setupSeries(input), days, `${names[x]}/${names[y]}`);
      for (let k = 0; k < days.length; k++) if (v[k] === v[k]) { s[k][p] = flip ? -v[k] : v[k]; conf[k][p] = 1; }
    }
  }
  return { s, conf };
}

/** Each name's own chart on each day, as Daily Ranks' readings run (−100 … +100), or null: per day, per name. */
export function harsiOwnScores(names: readonly string[], bars: ReadonlyArray<readonly OhlcBar[] | null>, days: readonly string[]): Array<Array<number | null>> {
  const out = days.map(() => names.map((): number | null => null));
  names.forEach((t, i) => {
    const b = bars[i];
    if (!b || b.length < 2) return;
    const v = scoresOn(setupSeries(singleInput(b)), days, t);
    for (let k = 0; k < days.length; k++) if (v[k] === v[k]) out[k][i] = 100 * v[k];
  });
  return out;
}
