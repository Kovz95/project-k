// Yahoo members for the basket index: a name with no workbook file still prices,
// from Yahoo bars laid onto the global date axis. Pure, so tests can reach it.
import { DenseSeries, type MemberSeries } from "./basketIndex";
import type { YahooPriceData } from "./yahooPrices";

/** What a basket really priced from. A page can't tell this from the index alone. */
export interface BasketCoverage {
  requested: number;
  /** Names priced from a workbook file. */
  workbook: number;
  /** Names priced from Yahoo (price and volume only). */
  yahoo: string[];
  /** Names with no prices anywhere. */
  unpriced: string[];
  /** Cold names still being fetched; they join on the next ask. */
  pending: string[];
  /** Set when a cap scheme had to fall back. */
  weightNote: string | null;
}

/** Index series for one Yahoo name, or null when no bar lands on the axis.
 *  Adjusted, because the index is return math: OHLC scale with the adjusted close
 *  so a dividend isn't read as a fall. Bars off the axis are dropped; their move
 *  shows up on the next shared date. */
export function yahooMemberSeries(
  ticker: string,
  y: YahooPriceData,
  dateIdx: Map<string, number>,
  n: number,
): Omit<MemberSeries, "cap"> | null {
  const len = y.dates?.length ?? 0;
  if (!len) return null;
  // Yahoo pads dead names with zero-volume repeats of the last close.
  let end = len;
  if (y.volumes?.length === len) {
    const floor = Math.max(0, end - 15);
    while (end > floor && !(y.volumes[end - 1] > 0)) end--;
  }
  const close = new Array<number | null>(n).fill(null);
  const open = new Array<number | null>(n).fill(null);
  const high = new Array<number | null>(n).fill(null);
  const low = new Array<number | null>(n).fill(null);
  const vol = new Array<number | null>(n).fill(null);
  const hasAdj = y.adjCloses?.length === len;
  let bars = 0;
  for (let i = 0; i < end; i++) {
    const gi = dateIdx.get(y.dates[i]);
    const raw = y.closes[i];
    if (gi === undefined || !(raw > 0)) continue;
    const adj = hasAdj ? y.adjCloses[i] : raw;
    const c = adj > 0 ? adj : raw;
    const f = c / raw;
    close[gi] = c;
    if (y.opens?.[i] > 0) open[gi] = y.opens[i] * f;
    if (y.highs?.[i] > 0) high[gi] = y.highs[i] * f;
    if (y.lows?.[i] > 0) low[gi] = y.lows[i] * f;
    if (Number.isFinite(y.volumes?.[i])) vol[gi] = y.volumes[i];
    bars++;
  }
  if (!bars) return null;
  return {
    ticker,
    close: new DenseSeries(close, n),
    open: new DenseSeries(open, n),
    high: new DenseSeries(high, n),
    low: new DenseSeries(low, n),
    vol: new DenseSeries(vol, n),
  };
}

/** Adjusted closes on the name's own calendar, dead tail cut. Null when empty. */
export function yahooOwnCloses(y: YahooPriceData): { dates: string[]; closeMap: Map<number, number> } | null {
  const len = y.dates?.length ?? 0;
  let end = len;
  if (y.volumes?.length === len) {
    const floor = Math.max(0, end - 15);
    while (end > floor && !(y.volumes[end - 1] > 0)) end--;
  }
  if (!end) return null;
  const dates = y.dates.slice(0, end);
  const closes = y.adjCloses?.length === len ? y.adjCloses : y.closes;
  const closeMap = new Map<number, number>();
  for (let i = 0; i < end; i++) if (closes[i] > 0) closeMap.set(i, closes[i]);
  return closeMap.size ? { dates, closeMap } : null;
}

/** Plain words for a cap scheme that lacked data. Null when nothing fell back. */
export function capWeightNote(members: Pick<MemberSeries, "ticker" | "cap" | "ev">[]): string | null {
  const noCap = members.filter((m) => !m.cap?.size && !m.ev?.size).length;
  if (!noCap) return null;
  if (noCap === members.length) return "No market-cap data for any member, so the basket is equal weight.";
  return `${noCap} of ${members.length} members have no market-cap data, so each takes the average weight of the rest.`;
}
