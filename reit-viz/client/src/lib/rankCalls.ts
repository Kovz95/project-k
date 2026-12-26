// Weekly Ranks' call keys, the call log's append and a call's note on it (docs/weekly-ranks-history-plan.md), moved as they stood out of
// ./rankHistory, which re-exports them. No imports at run time, so the server's tools read them as the page does.
import type { CallEvent } from "./rankHistory";

/** Newest events kept per list. */
export const LOG_CAP = 5000;

export function pinKey(a: string, b: string): string { return `${a}>${b}`; }
export function tieKey(a: string, b: string): string { return a < b ? `${a}≈${b}` : `${b}≈${a}`; }

export const sameTie = (x: [string, string], a: string, b: string) => (x[0] === a && x[1] === b) || (x[0] === b && x[1] === a);

/** Set the note on the latest `add` of this call (so the log keeps the reason). */
export function noteLastAdd(log: CallEvent[], kind: "pin" | "tie", a: string, b: string, note: string): CallEvent[] {
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e.op !== "add" || e.kind !== kind) continue;
    const match = kind === "pin" ? e.a === a && e.b === b : sameTie([e.a, e.b], a, b);
    if (match) {
      const next = log.slice();
      next[i] = { ...e, note: note || undefined };
      return next;
    }
  }
  return log;
}

/** Append an event, keeping the newest LOG_CAP. */
export function appendLog(log: CallEvent[], ...evs: CallEvent[]): CallEvent[] {
  const next = [...log, ...evs];
  return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
}
