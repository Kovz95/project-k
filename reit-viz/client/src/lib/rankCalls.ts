// Weekly Ranks' call keys and the call log's append (docs/weekly-ranks-history-plan.md), moved as they stood out of
// ./rankHistory, which re-exports them. No imports at run time, so the server's tools read them as the page does.
import type { CallEvent } from "./rankHistory";

/** Newest events kept per list. */
export const LOG_CAP = 5000;

export function pinKey(a: string, b: string): string { return `${a}>${b}`; }
export function tieKey(a: string, b: string): string { return a < b ? `${a}≈${b}` : `${b}≈${a}`; }

/** Append an event, keeping the newest LOG_CAP. */
export function appendLog(log: CallEvent[], ...evs: CallEvent[]): CallEvent[] {
  const next = [...log, ...evs];
  return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
}
