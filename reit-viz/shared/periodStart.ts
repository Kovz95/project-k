// Period start for the 1W / 1M / 3M / 6M / 12M return columns: calendar
// months (as Bloomberg's "3M Price Chg%" etc.), not 30/91/182/365 days — the
// day counts started 1-2 trading days early and the 3M/6M returns differed
// from Bloomberg's by up to ~4pp on volatile names. Day clamped to month end.
export function periodStartDate(lastDate: string, key: string): string {
  const d = new Date(lastDate + "T00:00:00Z");
  if (key === "1W") { d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10); }
  const months = key === "12M" ? 12 : parseInt(key, 10);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, dim));
  return d.toISOString().slice(0, 10);
}
