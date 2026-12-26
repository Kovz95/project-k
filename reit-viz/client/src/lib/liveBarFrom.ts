// A live quote's session so far as a bar (docs/one-price-source-plan.md step 7 part 2, F1), moved as it stood out of
// lib/liveBar.ts, which polls and imports React: the connector's price_bars (server/mcp/tools.ts) reads a quote the way
// Charts draws its day forming. Pure.

export interface LiveBar {
  /** The session's calendar day in its exchange's zone. */
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  /** The quote's market state: REGULAR (trading) or POST (after the close, the day not final yet). */
  state: string;
}

/** The fields of a live quote this reads (server/bars/quotes.ts LiveQuote). */
export interface QuoteLike {
  last: number | null;
  marketState: string | null;
  day?: string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
}

export const LIVE_STATES = new Set(["REGULAR", "POST"]);
const pos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The session's bar so far from a quote, or null: the market not trading (or just closed), no session day, no open,
 *  or a weekend day (the date axis has no weekend days: crypto's Saturday would never become a final bar on Charts). */
export function liveBarFrom(q: QuoteLike | null | undefined): LiveBar | null {
  if (!q || !LIVE_STATES.has(String(q.marketState)) || !pos(q.last) || !pos(q.open)) return null;
  const day = String(q.day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return null;
  // A quote's day high and low can lag its last price by a moment: the bar holds its open and last.
  const high = Math.max(pos(q.high) ? q.high : q.last, q.open, q.last);
  const low = Math.min(pos(q.low) ? q.low : q.last, q.open, q.last);
  return { time: day, open: q.open, high, low, close: q.last, state: String(q.marketState), ...(typeof q.volume === "number" && q.volume >= 0 ? { volume: q.volume } : {}) };
}
