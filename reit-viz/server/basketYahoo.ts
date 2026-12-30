// Yahoo members for the basket index: a name with no workbook file still prices,
// from Yahoo bars laid onto the global date axis. Pure, so tests can reach it.
import { DenseSeries, type MemberSeries } from "./basketIndex";
import type { YahooPriceData } from "./yahooPrices";
import { priceSymbolOf } from "@shared/priceSymbol";

type CapRecord = Parameters<typeof priceSymbolOf>[0] & { marketCapMM?: number | null };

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
 *  Price return, to match workbook closes: Yahoo's open, high, low and close are
 *  split-adjusted but not dividend-adjusted, so they are used as they come, never
 *  adjClose. One basis means a mixed basket doesn't blend price and total return.
 *  Bars off the axis are dropped; their move shows up on the next shared date. */
export function yahooMemberSeries(
  ticker: string,
  y: YahooPriceData,
  dateIdx: Map<string, number>,
  n: number,
): Omit<MemberSeries, "cap"> | null {
  const len = y.dates?.length ?? 0;
  if (!len) return null;
  // The store's final bars, to the last one (Yahoo's zero-volume padding of dead names was cut here until step 8 part 3b).
  const end = len;
  const close = new Array<number | null>(n).fill(null);
  const open = new Array<number | null>(n).fill(null);
  const high = new Array<number | null>(n).fill(null);
  const low = new Array<number | null>(n).fill(null);
  const vol = new Array<number | null>(n).fill(null);
  let bars = 0;
  for (let i = 0; i < end; i++) {
    const gi = dateIdx.get(y.dates[i]);
    const c = y.closes[i];
    if (gi === undefined || !(c > 0)) continue;
    close[gi] = c;
    if (y.opens?.[i] > 0) open[gi] = y.opens[i];
    if (y.highs?.[i] > 0) high[gi] = y.highs[i];
    if (y.lows?.[i] > 0) low[gi] = y.lows[i];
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

/** Price-return closes (split-adjusted, no dividends, like workbook closes) on the
 *  name's own calendar. Null when empty. */
export function yahooOwnCloses(y: YahooPriceData): { dates: string[]; closeMap: Map<number, number> } | null {
  const end = y.dates?.length ?? 0;
  if (!end) return null;
  const dates = y.dates.slice(0, end);
  const closeMap = new Map<number, number>();
  for (let i = 0; i < end; i++) if (y.closes[i] > 0) closeMap.set(i, y.closes[i]);
  return closeMap.size ? { dates, closeMap } : null;
}

/** Market cap in dollars by every key a basket might store for a global name: row
 *  id, listing or price symbol. A snapshot from the universe file, not a history. */
export function capSnapshotIndex(records: CapRecord[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    const mm = Number(r.marketCapMM);
    if (!(mm > 0)) continue;
    const dollars = mm * 1e6;
    for (const k of [r.ticker, r.fdsTicker, priceSymbolOf(r)]) {
      if (k && !out.has(k.toUpperCase())) out.set(k.toUpperCase(), dollars);
    }
  }
  return out;
}

/** A name off the workbook in a cap scheme (docs/book-baskets-plan.md B1b): FMP's market cap history (by date) laid
 *  onto the date axis. A listing quoted in dollars takes FMP's caps as they are, as a workbook name does. Any other
 *  keeps the universe file's level today (`snapshot`, the scheme's old figure for it) and takes FMP's history for its
 *  shape: FMP's caps are in the listing's own currency. Null when there is nothing to use (no history, or a listing in
 *  another currency with no snapshot): the name then keeps the snapshot, or the average of the others. */
export function outsideCapSeries(
  byDate: Map<string, number> | undefined,
  axis: Map<string, number>,
  opts: { usd: boolean; snapshot?: number },
): Map<number, number> | null {
  if (!byDate?.size) return null;
  let scale = 1;
  if (!opts.usd) {
    if (!(opts.snapshot && opts.snapshot > 0)) return null;
    let lastDay = "", last = 0;
    for (const [d, v] of byDate) if (v > 0 && d > lastDay) { lastDay = d; last = v; }
    if (!(last > 0)) return null;
    scale = opts.snapshot / last;
  }
  const out = new Map<number, number>();
  for (const [d, v] of byDate) {
    const i = axis.get(d);
    if (i !== undefined && v > 0) out.set(i, v * scale);
  }
  return out.size ? out : null;
}

/** Plain words for a cap scheme that lacked data. Null when nothing fell back. */
export function capWeightNote(members: Pick<MemberSeries, "ticker" | "cap" | "ev" | "capSnapshot">[]): string | null {
  const noCap = members.filter((m) => !m.cap?.size && !m.ev?.size && !m.capSnapshot).length;
  const snap = members.filter((m) => !m.cap?.size && !m.ev?.size && m.capSnapshot).length;
  const lines: string[] = [];
  if (snap) lines.push(`${snap} of ${members.length} members use a current market-cap snapshot from the universe file on every date, not their cap history.`);
  if (noCap === members.length) lines.push("No market-cap data for any member, so the basket is equal weight.");
  else if (noCap) lines.push(`${noCap} of ${members.length} members have no market-cap data, so each takes the average weight of the rest.`);
  return lines.length ? lines.join(" ") : null;
}
