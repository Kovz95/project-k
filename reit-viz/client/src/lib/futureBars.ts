// Future bars past the last bar on a chart axis — the Charts Measure tool's
// "drag into the blank space" support (docs/measure-future-plan.md).
//
// The blank space right of the last bar has logical indexes but no dates, so a
// point there is stored as "N bars past the last bar" and given a PROJECTED date
// by stepping the axis's own cadence forward on the NYSE calendar (prod axes have
// no holiday rows, so this matches the dates the axis will actually print):
//   daily   → next NYSE trading day
//   weekly  → last trading day of the next Mon–Sun week (W bars are stamped with
//             their period's last trading date, see chartFrequency.downsampleSeries)
//   monthly → last trading day of the next month
//   quarterly → last trading day of the next calendar quarter
//   other   → + the axis's median gap in calendar days
import { isNyseTradingDay, lastNyseTradingDayOfMonth, nextNyseTradingDay } from "@shared/usMarketCalendar";

export type AxisCadence = "D" | "W" | "M" | "Q" | { gapDays: number };

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const ms = (s: string) => Date.parse(`${s.slice(0, 10)}T12:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(ms(s) + n * DAY_MS);
const pad = (n: number) => String(n).padStart(2, "0");

/** True for a "YYYY-MM-DD…" date string (business-day axes; hourly epoch numbers are not). */
export function isDateKey(t: unknown): t is string {
  return typeof t === "string" && ISO_DAY.test(t) && Number.isFinite(ms(t));
}

/** The axis cadence from the median gap of its last ~60 bars; null when it can't be told. */
export function inferAxisCadence(axis: readonly (string | number)[]): AxisCadence | null {
  const tail: number[] = [];
  for (let i = Math.max(0, axis.length - 61); i < axis.length; i++) {
    const t = axis[i];
    if (isDateKey(t)) tail.push(ms(t));
  }
  if (tail.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    const g = (tail[i] - tail[i - 1]) / DAY_MS;
    if (g > 0) gaps.push(g);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const med = gaps[Math.floor(gaps.length / 2)];
  if (med <= 4) return "D";
  if (med <= 10) return "W";
  if (med >= 25 && med <= 35) return "M";
  if (med >= 80 && med <= 100) return "Q";
  return { gapDays: Math.max(1, Math.round(med)) };
}

/** Last NYSE trading day of the Mon–Sun week after the one `date` falls in. */
function nextWeekEnd(date: string): string {
  const dow = new Date(ms(date)).getUTCDay(); // 0 = Sun
  const nextMonday = addDays(date, 7 - ((dow + 6) % 7));
  for (let k = 4; k >= 0; k--) {
    const d = addDays(nextMonday, k);
    if (isNyseTradingDay(d)) return d;
  }
  return addDays(nextMonday, 4);
}

/** Last NYSE trading day of the month `monthsAhead` after the month `date` falls in. */
function monthEndAhead(date: string, monthsAhead: number): string {
  const y = +date.slice(0, 4), m = +date.slice(5, 7) - 1 + monthsAhead;
  return lastNyseTradingDayOfMonth(`${y + Math.floor(m / 12)}-${pad((m % 12) + 1)}-01`);
}

function stepFor(cadence: AxisCadence): (date: string) => string {
  if (cadence === "D") return nextNyseTradingDay;
  if (cadence === "W") return nextWeekEnd;
  if (cadence === "M") return (d) => monthEndAhead(d, 1);
  if (cadence === "Q") {
    return (d) => {
      const m = +d.slice(5, 7); // 1..12
      const qEnd = Math.ceil(m / 3) * 3;
      return monthEndAhead(d, qEnd - m + 3);
    };
  }
  const n = cadence.gapDays;
  return (d) => addDays(d, n);
}

/**
 * Memoized projector: `at(n)` is the date `n` bars after `lastTime` (n = 0 → lastTime).
 * Each date is computed once, so a long drag doesn't redo the calendar per mousemove.
 */
export function makeFutureCalendar(lastTime: string, cadence: AxisCadence): (ahead: number) => string {
  const step = stepFor(cadence);
  const dates: string[] = [lastTime.slice(0, 10)];
  return (ahead: number) => {
    const n = Math.max(0, Math.floor(ahead));
    while (dates.length <= n) dates.push(step(dates[dates.length - 1]));
    return dates[n];
  };
}

/** The projected date `ahead` bars past the axis's last bar (null on a non-date axis). */
export function projectAxisTime(axis: readonly (string | number)[], ahead: number): string | null {
  const last = axis[axis.length - 1];
  if (!isDateKey(last)) return null;
  const cadence = inferAxisCadence(axis);
  if (!cadence) return null;
  return makeFutureCalendar(last, cadence)(ahead);
}

/** Compound annual rate for a % move over `days` calendar days (null when undefined). */
export function annualizedPct(pctChange: number, days: number): number | null {
  if (!Number.isFinite(pctChange) || !Number.isFinite(days) || days <= 0) return null;
  const growth = 1 + pctChange / 100;
  if (growth <= 0) return null;
  const r = (Math.pow(growth, 365.25 / days) - 1) * 100;
  return Number.isFinite(r) ? r : null;
}
