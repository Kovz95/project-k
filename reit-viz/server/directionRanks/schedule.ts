// When Direction Ranks runs: ten minutes after each hourly candle of a New York session, and once in
// the evening when the day's closes are settled. Pure; New York clock throughout.
import { isNyseTradingDay } from "@shared/usMarketCalendar";

/** Minutes after midnight each hourly candle ends: 10:30 to 15:30, then the half-hour one at the close. */
export const CANDLE_ENDS = [630, 690, 750, 810, 870, 930, 960] as const;
const WAIT_MINS = 10;
/** 7:20 PM: after the evening price update (22:15 UTC) in summer and winter, and Daily Ranks' own run. */
export const EVENING = 19 * 60 + 20;

export interface Clock { date: string; mins: number }
export interface Slot {
  /** "2026-12-11 11:30", "2026-12-11 evening" */
  id: string;
  date: string;
  kind: "candle" | "evening";
  /** The candle it waits for: minutes after midnight, New York. */
  candle: number;
}

const back = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
/** The trading day before `date`. */
export function tradingDayBefore(date: string): string {
  for (let k = 1; k < 15; k++) { const d = back(date, k); if (isNyseTradingDay(d)) return d; }
  return back(date, 1);
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The newest run that is due at this moment. */
export function dueSlot(now: Clock): Slot {
  if (isNyseTradingDay(now.date)) {
    if (now.mins >= EVENING) return { id: `${now.date} evening`, date: now.date, kind: "evening", candle: 960 };
    const done = CANDLE_ENDS.filter((m) => now.mins >= m + WAIT_MINS).pop();
    if (done) return { id: `${now.date} ${hhmm(done)}`, date: now.date, kind: "candle", candle: done };
  }
  const d = tradingDayBefore(now.date);
  return { id: `${d} evening`, date: d, kind: "evening", candle: 960 };
}

/** The last session whose daily closes are settled. */
export const settledDay = (now: Clock): string => { const s = dueSlot(now); return s.kind === "evening" ? s.date : tradingDayBefore(s.date); };

/** Minutes until the next run. */
export function minutesToNext(now: Clock): number {
  const today = [...CANDLE_ENDS.map((m) => m + WAIT_MINS), EVENING];
  if (isNyseTradingDay(now.date)) { const next = today.find((m) => m > now.mins); if (next) return next - now.mins; }
  let d = now.date, k = 0;
  do { d = back(d, -1); k++; } while (!isNyseTradingDay(d) && k < 15);
  return k * 1440 + today[0] - now.mins;
}
