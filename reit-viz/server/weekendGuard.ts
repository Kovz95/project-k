// Where daily bars come into viz, their weekend bars that can't be sessions are left out (shared/weekendBars.ts):
// the copy of the alert price store (server/bars/read.ts) and the Yahoo hub (server/yahooPrices.ts). What was left
// out is counted since boot, in /api/source-health (`weekendBars`).
import { weekendBarsToDrop, withoutIndexes } from "@shared/weekendBars";

/** A daily series' per-bar arrays. */
const BAR_KEYS = ["dates", "opens", "highs", "lows", "closes", "adjCloses", "volumes"] as const;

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

/** `data` without the weekend bars that can't be `symbol`'s sessions; `data` itself when there are none. A series
 *  whose days may be UTC days rather than the exchange's (a Yahoo file written before 2026-12-16: `exchangeDays`
 *  absent) is left as it is: a Sydney Monday dated Sunday there is a session, and that file is downloaded again
 *  whole when next fetched. */
export function withoutWeekendBars<T extends { dates: string[]; exchangeDays?: boolean }>(symbol: string, data: T): T {
  if (!data?.dates?.length || data.exchangeDays !== true) return data;
  return withoutIndexes(data, weekendDrops(symbol, data.dates), BAR_KEYS);
}
