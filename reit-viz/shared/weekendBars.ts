// Only trading days' prices, nothing on weekends (asked 2026-12-19; docs/one-price-source-plan.md, "Weekend bars").
// A daily bar dated Saturday or Sunday is a session only for:
//   - crypto, which trades every day (FMP's BTCUSD, ETHUSD; Yahoo's BTC-USD);
//   - India (NSE .NS, BSE .BO; viz's "-IN"), whose weekend bars are real sessions: Muhurat trading on a weekend
//     Diwali, Budget-day and special Saturday sessions. The alert worker keeps them too (stockalert calendar/weekend.go);
//   - a market that trades at weekends (Saudi Arabia, Qatar, Kuwait and Egypt trade Sunday to Thursday, Tel Aviv did
//     until 2026): told by its bars, at least 8 weekend bars and over a tenth of them. None was in either source on
//     2026-12-19.
// Every other listing, index and FX rate trades Monday to Friday, so its weekend bars are copies or snapshots: FMP's
// Sunday copy of Monday's bar (ASX around daylight-saving changes), Yahoo's Saturday bar for an FX rate on a weekend,
// a suspended listing's frozen price dated Sunday.
// Pure, for the server and its workers: server/weekendGuard.ts applies it where daily bars come in.

export type WeekendRule = "every-day" | "india" | "weekdays";

const CRYPTO = /^(BTC|ETH)USD$|-USD$/;
const INDIA = /\.(NS|BO)$|-IN$/;
/** At least this many weekend bars, and more than this share of a series': a market whose weekend sessions are regular. */
export const WEEKEND_MARKET_BARS = 8;
export const WEEKEND_MARKET_SHARE = 0.1;

export function weekendRule(symbol: string): WeekendRule {
  const s = String(symbol ?? "").trim().toUpperCase();
  if (CRYPTO.test(s)) return "every-day";
  if (INDIA.test(s)) return "india";
  return "weekdays";
}

/** A Saturday or Sunday: an ISO day (yyyy-mm-dd), its weekday read as written. */
export function isWeekendDay(iso: string): boolean {
  const s = String(iso);
  const w = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay();
  return w === 0 || w === 6;
}

/** What to do with a series' weekend bars: the indexes of those that can't be sessions (empty when none), and
 *  whether the series was kept whole because its weekend bars are regular sessions. */
export function weekendBarsToDrop(symbol: string, dates: readonly string[]): { drop: number[]; weekendMarket: boolean } {
  if (weekendRule(symbol) !== "weekdays") return { drop: [], weekendMarket: false };
  const drop: number[] = [];
  for (let i = 0; i < dates.length; i++) if (isWeekendDay(dates[i])) drop.push(i);
  if (drop.length >= WEEKEND_MARKET_BARS && drop.length > dates.length * WEEKEND_MARKET_SHARE) return { drop: [], weekendMarket: true };
  return { drop, weekendMarket: false };
}

/** The arrays of a daily series without the given indexes (each array the dates' length; others left as they are). */
export function withoutIndexes<T extends object>(data: T, drop: readonly number[], keys: readonly string[]): T {
  if (!drop.length) return data;
  const gone = new Set(drop);
  const out: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  for (const k of keys) {
    const a = out[k];
    if (Array.isArray(a)) out[k] = a.filter((_, i) => !gone.has(i));
  }
  return out as T;
}
