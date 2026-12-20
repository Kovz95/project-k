// The rows the bulk price routes send (/api/yahoo-prices/bars and /closes, server/routes.ts), from a hub answer.
// Every answer is the copy of the store's (final bars only), so a series runs to its last bar: no zero-volume tail is
// trimmed. That trim was for Yahoo, which padded dead names with zero-volume repeats; on the store it cut the newest
// 15 bars off every FX rate and index, whose volume is 0 (one price source step 8 part 3b).
import type { YahooPriceData } from "../yahooPrices";

export const BAR_FIELDS = ["opens", "highs", "lows", "closes", "adjCloses", "volumes"] as const;
export type BarField = (typeof BAR_FIELDS)[number];

/** One name's row for /bars: its dates from `from` (YYYY-MM-DD, "" = all) and the fields asked for (adjusted closes
 *  fall back to the closes); null without a bar. */
export function barsRow(data: YahooPriceData, from: string, want: readonly BarField[]): { row: Record<string, unknown>; last: string } | null {
  const end = data.dates?.length ?? 0;
  if (!end) return null;
  let start = 0;
  if (from) while (start < end && data.dates[start] < from) start++;
  const row: Record<string, unknown> = { dates: data.dates.slice(start, end) };
  for (const f of want) {
    const col = (f === "adjCloses" && data.adjCloses?.length !== end ? data.closes : data[f]) as number[] | undefined;
    if (Array.isArray(col)) row[f] = col.slice(start, end);
  }
  return { row, last: data.dates[end - 1] };
}

/** One name's tail for /closes: its last `days` dates and adjusted closes (else closes); null without a bar. */
export function closesTail(data: YahooPriceData, days: number): { dates: string[]; closes: number[] } | null {
  const end = data.dates?.length ?? 0;
  if (!end) return null;
  const closes = data.adjCloses?.length === end ? data.adjCloses : data.closes;
  if (!Array.isArray(closes)) return null;
  const n = Math.min(days, end);
  return { dates: data.dates.slice(end - n, end), closes: closes.slice(end - n, end) };
}
