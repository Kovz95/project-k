// Where daily bars come into viz, their weekend bars that can't be sessions are left out (shared/weekendBars.ts):
// the copy of the alert price store's reader (server/bars/daily.ts), which every daily price in viz comes through since
// one price source step 8 part 3b. What was left out is counted since boot, in /api/source-health (`weekendBars`).
import { weekendBarsToDrop } from "@shared/weekendBars";

const stats = {
  since: new Date().toISOString(),
  /** Bars left out, and the series they were in (a series read twice counts twice). */
  dropped: 0,
  series: 0,
  /** Series kept whole: weekend sessions in over a tenth of their bars, 8 at least (a market that trades at weekends). */
  weekendMarkets: 0,
  /** The newest weekend day left out. */
  newest: "",
};
export const weekendGuardStats = () => ({ ...stats });

/** The indexes of `dates` (a `symbol`'s daily bars, exchange days) that are weekend bars and can't be sessions, counted. */
export function weekendDrops(symbol: string, dates: readonly string[]): number[] {
  const { drop, weekendMarket } = weekendBarsToDrop(symbol, dates);
  if (weekendMarket) stats.weekendMarkets++;
  if (!drop.length) return drop;
  stats.dropped += drop.length;
  stats.series++;
  const last = dates[drop[drop.length - 1]];
  if (last > stats.newest) stats.newest = last;
  return drop;
}
