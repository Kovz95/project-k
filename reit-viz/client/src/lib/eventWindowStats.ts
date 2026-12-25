// Event Returns window stats (Event Lab › Performance › Event Returns), moved out of
// lib/dataService so the kernel is pure and testable (docs/metric-expansion-plan.md M2).
// Same rules as before: the event index is the date (or the next trading day), then the
// first close within 3 bars; post windows k bars after the event close (searched back ≤ 3
// bars), pre windows k bars before (searched forward ≤ 3 bars).
//
// `change` (metric runs): level → (later − earlier) × scale in the metric's unit, values
// ≤ 0 allowed. Omitted / pct = the old % arithmetic exactly.

// The event kinds and their windows (moved from lib/dataService, which re-exports them).
export type EventType = "earnings" | "ex_div" | "CPI" | "NFP" | "FOMC" | "GDP";
export const MACRO_EVENT_TYPES: EventType[] = ["CPI", "NFP", "FOMC", "GDP"];
export function isMacroEvent(et: EventType): boolean { return MACRO_EVENT_TYPES.includes(et); }
export const EVENT_WINDOWS_POST = [1, 5, 10, 21, 63] as const; // post-event: 1D, 1W, 2W, 1M, 3M
export const EVENT_WINDOWS_PRE = [-21, -10, -5, -1] as const; // pre-event: -1M, -2W, -1W, -1D
export const EVENT_WINDOWS = [...EVENT_WINDOWS_PRE, ...EVENT_WINDOWS_POST] as const;
export const EVENT_WINDOW_LABELS: Record<number, string> = {
  "-21": "-1M", "-10": "-2W", "-5": "-1W", "-1": "-1D",
  1: "+1D", 5: "+1W", 10: "+2W", 21: "+1M", 63: "+3M",
} as any;
/** Whether the event type supports pre-event windows */
export function eventHasPreWindows(et: EventType): boolean {
  return et === "earnings";
}

export interface EventStatsRow {
  eventCount: number;
  avg: Record<number, number | null>;
  winRate: Record<number, number | null>;
  median: Record<number, number | null>;
}

/** Last index whose date ≤ target, −1 if none (dataService findDateIdx). */
function findDateIdx(dates: string[], target: string): number {
  let lo = 0, hi = dates.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= target) { best = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best;
}

/** Fills a row's event count and per-window avg / win rate / median from a close
 *  series keyed by global date index. */
export function fillEventStats(
  row: EventStatsRow,
  closeMap: Map<number, number>,
  eventDates: string[],
  dates: string[],
  dateToIdx: Map<string, number>,
  windowsToUse: readonly number[],
  change?: { mode: "pct" | "level"; scale: number } | null,
  /** Window key (daily-denominated: 5 = 1W) → offset in bars; 0 = no value. Default = the key. */
  barsOf: (w: number) => number = (w) => w,
  /** "event" (daily): anchor on the event day's close. "before" (weekly / monthly bars): anchor
   *  on the last bar that closed BEFORE the event, so +1W / +1M hold the reaction and −1W / −1M
   *  are the run-up. Anchoring on the bar containing the event put up to a period of post-event
   *  moves into the "before" windows and dropped them from the "after" ones. */
  anchor: "event" | "before" = "event",
): void {
  const lvl = change?.mode === "level" ? change.scale : null;
  // For each event date, find the date index, then compute return for each window
  const windowReturns: Record<number, number[]> = {};
  for (const w of windowsToUse) windowReturns[w] = [];

  let counted = 0;
  for (const ed of eventDates) {
    // Find the event date index (or closest trading day on/after)
    let eventIdx = anchor === "before" ? undefined : dateToIdx.get(ed);
    if (anchor === "before") {
      const f = findDateIdx(dates, ed);
      const b = f >= 0 && dates[f] === ed ? f - 1 : f; // strictly before the event day
      let close: number | undefined;
      for (let i = b; i >= Math.max(0, b - 3); i--) if (closeMap.has(i)) { close = closeMap.get(i)!; eventIdx = i; break; }
      if (close === undefined || eventIdx === undefined) continue;
    } else if (eventIdx === undefined) {
      // Find next trading day
      const found = findDateIdx(dates, ed);
      if (found < 0) continue;
      // findDateIdx returns last date <= target; we want on or after
      eventIdx = found;
      if (dates[found] < ed && found + 1 < dates.length) eventIdx = found + 1;
    }

    // Check we have close data at this point
    let eventClose: number | undefined;
    for (let i = eventIdx; i <= Math.min(eventIdx + 3, dates.length - 1); i++) {
      if (closeMap.has(i)) { eventClose = closeMap.get(i)!; eventIdx = i; break; }
    }
    if (eventClose === undefined) continue;

    counted++;
    for (const w of windowsToUse) {
      if (w > 0) {
        // Post-event: return from event close to future close
        const off = barsOf(w);
        if (!off) continue;
        const futureIdx = eventIdx + off;
        if (futureIdx >= dates.length) continue;
        let futureClose: number | undefined;
        for (let i = futureIdx; i >= Math.max(futureIdx - 3, eventIdx + 1); i--) {
          if (closeMap.has(i)) { futureClose = closeMap.get(i)!; break; }
        }
        if (lvl !== null) {
          if (futureClose !== undefined) windowReturns[w].push((futureClose - eventClose) * lvl);
        } else if (futureClose !== undefined && eventClose !== 0) {
          windowReturns[w].push(((futureClose - eventClose) / eventClose) * 100);
        }
      } else {
        // Pre-event: return from past close to event close
        const off = barsOf(w); // negative
        if (!off) continue;
        const pastIdx = eventIdx + off;
        if (pastIdx < 0) continue;
        let pastClose: number | undefined;
        for (let i = pastIdx; i <= Math.min(pastIdx + 3, eventIdx - 1); i++) {
          if (closeMap.has(i)) { pastClose = closeMap.get(i)!; break; }
        }
        if (lvl !== null) {
          if (pastClose !== undefined) windowReturns[w].push((eventClose - pastClose) * lvl);
        } else if (pastClose !== undefined && pastClose !== 0) {
          windowReturns[w].push(((eventClose - pastClose) / pastClose) * 100);
        }
      }
    }
  }

  row.eventCount = counted;

  for (const w of windowsToUse) {
    const arr = windowReturns[w];
    if (arr.length === 0) continue;
    row.avg[w] = arr.reduce((s, v) => s + v, 0) / arr.length;
    row.winRate[w] = (arr.filter(v => v > 0).length / arr.length) * 100;
    const sorted = [...arr].sort((a, b) => a - b);
    row.median[w] = sorted.length % 2 === 0
      ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
      : sorted[Math.floor(sorted.length / 2)];
  }
}
