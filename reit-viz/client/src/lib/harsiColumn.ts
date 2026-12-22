// Your HARSI pullback as a column beside the Rank Matrix's rankings and Vs models' models (docs/long-short-candidates-
// plan.md §14.5, F4c): today's cells from the Book's route, words for a cell, and its month-end history. Pure: no
// fetching (lib/rankMatrixRun's colHarsi asks the server), so a test can run it.
import type { RMCell } from "./rankMatrix";
import type { RMOhlc } from "./rankMatrixRun";
import type { OhlcBar } from "./indicators";
import type { HarsiAnswer } from "./harsiSetupClient";
import { PART_KEYS, setupScore, setupSeries, singleInput, type SetupReading } from "./harsiSetup";
import { scoresOn } from "./dailyHarsi";
import { monthEndIdx } from "./signalRank";

/** Month-ends of history the column carries: ten years (the Rank Matrix's Validate reads five; Vs models' rebuilt
 *  month-ends go back to your first recorded point). */
export const HARSI_HIST_YEARS = 10;

/** A reading in a few words. */
export function harsiCellText(r: SetupReading): string {
  const n = PART_KEYS.length;
  if (r.long.setup) return "your long setup";
  if (r.short.setup) return "your short setup";
  if (!r.long.met && !r.short.met) return "no part of either side";
  return r.long.met >= r.short.met ? `${r.long.met} of ${n} long parts` : `${r.short.met} of ${n} short parts`;
}

/** The route's answers (in `tickers`' order) as cells: the score in quarters, + long, − short. A name without a
 *  reading has no cell. */
export function harsiCells(tickers: readonly string[], answers: readonly (HarsiAnswer | undefined)[] | null): Map<string, RMCell> {
  const cells = new Map<string, RMCell>();
  if (answers) tickers.forEach((t, i) => { const r = answers[i]?.reading; if (r) cells.set(t, { v: setupScore(r), text: harsiCellText(r) }); });
  return cells;
}

/** Each name's score as of the last day of each finished month (the month of its newest bar isn't one), the last
 *  `years` × 12 of them, on these bars: ym → name → score. The week counts as finished by the same rule as everywhere
 *  (lib/dailyHarsi's scoresOn). Pauses every 25 names so the page keeps answering. */
export async function histHarsi(px: Map<string, RMOhlc>, years: number, cancelled: () => boolean = () => false): Promise<Map<string, Map<string, number>>> {
  const hist = new Map<string, Map<string, number>>();
  let k = 0;
  for (const [t, o] of px) {
    if (cancelled()) break;
    if (++k % 25 === 0) await new Promise((r) => setTimeout(r, 0));
    const lastYm = o.dates[o.dates.length - 1]?.slice(0, 7) ?? "";
    const ends = monthEndIdx(o.dates).filter((i) => o.dates[i].slice(0, 7) < lastYm).slice(-years * 12);
    if (!ends.length) continue;
    const bars: OhlcBar[] = o.dates.map((time, i) => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] }));
    const days = ends.map((i) => o.dates[i]);
    const v = scoresOn(setupSeries(singleInput(bars)), days, t);
    days.forEach((d, j) => { if (v[j] === v[j]) { const ym = d.slice(0, 7); (hist.get(ym) ?? hist.set(ym, new Map()).get(ym)!).set(t, v[j]); } });
  }
  return hist;
}
