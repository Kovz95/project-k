import { isNyseTradingDay } from "@shared/usMarketCalendar";

/** The next evening run: the first trading day whose hour ("23:05" UTC, the same date in New York) is still ahead. */
export function nextEveningRun(now: Date, at: string): string {
  const [h, m] = at.split(":").map(Number);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
  while (d <= now || !isNyseTradingDay(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}
