// Is a week or month finished? (docs/one-price-source-plan.md step 7 part 2, choice F1: indicators read final bars
// only, everywhere; the bar still forming is drawn apart and labelled, never fed to an indicator.)
//
// The alert database stores a week or month once the daily bar of its last session is final
// (stockalert calendar.BarPeriodClosed), and its alerts read only those. viz holds final daily bars only (the store
// keeps nothing else, and every daily series is placed on the date axis of finished sessions), so a period is
// finished once no session of the market is left in it after the series' newest daily bar, or once the period's last
// day has passed. Without the market's holidays a holiday on a period's last weekday keeps it forming until the
// period's end has passed: late, never early.
// Pure, for the client and the server.
import { dayNumber, periodOfDay, type PeriodFreq } from "./periodBars";
import { holidayCalendarFor } from "./usMarketCalendar";
import { weekendRule } from "./weekendBars";

export interface FinishRule {
  /** Today (YYYY-MM-DD, UTC). */
  today: string;
  /** The market's full-day closures (shared/usMarketCalendar holidayCalendarFor); none = every weekday a session. */
  isHoliday?: (iso: string) => boolean;
  /** The market trades every day (crypto). India's weekend sessions are one-offs: not counted. */
  weekends?: boolean;
}

const DAY_MS = 86_400_000;
const isoOfDay = (d: number): string => new Date(d * DAY_MS).toISOString().slice(0, 10);

/** Today as the rule reads it: the UTC date. */
export function utcToday(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The rule for a symbol's bars: US holidays when every leg is US-listed, every day for crypto. A pair ("A/B")
 *  trades every day only when both legs do. */
export function finishRuleFor(symbol: string | null | undefined, today: string = utcToday()): FinishRule {
  const legs = String(symbol ?? "").split("/").map((s) => s.trim()).filter(Boolean);
  const weekends = legs.length > 0 && legs.every((s) => weekendRule(s) === "every-day");
  return { today, isHoliday: symbol ? holidayCalendarFor(symbol) : undefined, ...(weekends ? { weekends } : {}) };
}

/** The rule for bars whose symbol isn't known (a research engine's series): no holidays, and every day a session when
 *  the series' recent days hold a weekend one (crypto; India's special sessions too, which only makes a period
 *  finish later). */
export function finishRuleForDates(dates: readonly string[], today: string = utcToday()): FinishRule {
  for (let i = Math.max(0, dates.length - 60); i < dates.length; i++) {
    const d = dayNumber(String(dates[i] ?? "").slice(0, 10));
    if (!Number.isFinite(d)) continue;
    const dow = (((d + 4) % 7) + 7) % 7;
    if (dow === 0 || dow === 6) return { today, weekends: true };
  }
  return { today };
}

/** How many of a period series' newest entries to keep so that it ends at its last finished period: the period
 *  series' entries are stamped with (or index) their last daily day, `lastDay` the newest. 0 or 1 to drop. */
export function formingCount(lastDay: string | undefined, freq: PeriodFreq, rule: FinishRule): 0 | 1 {
  return lastDay && !periodFinished(String(lastDay).slice(0, 10), freq, rule) ? 1 : 0;
}

/** Is the week or month holding `lastDay` (a series' newest daily bar, or a period bar stamped with its last day)
 *  finished? A day that isn't a date is a period of its own: finished. */
export function periodFinished(lastDay: string, freq: PeriodFreq, rule: FinishRule): boolean {
  const d0 = dayNumber(lastDay);
  if (!Number.isFinite(d0)) return true;
  const p = periodOfDay(d0, freq);
  const t = dayNumber(rule.today);
  if (!Number.isFinite(t) || periodOfDay(t, freq) > p) return true;
  for (let d = d0 + 1; periodOfDay(d, freq) === p; d++) {
    const dow = (((d + 4) % 7) + 7) % 7; // 1970-01-01 (day 0) was a Thursday; 0 = Sunday
    if (!rule.weekends && (dow === 0 || dow === 6)) continue;
    if (rule.isHoliday?.(isoOfDay(d))) continue;
    return false;
  }
  return true;
}

/** Period bars (oldest first, each stamped with its last day: Charts' downsampleOhlc, the registry's resampler) split
 *  at the period still forming: `final` holds every finished one, `forming` the last when it isn't. */
export function splitForming<T extends { time: string | number }>(
  bars: readonly T[],
  freq: PeriodFreq,
  rule: FinishRule,
): { final: T[]; forming: T | null } {
  const last = bars[bars.length - 1];
  if (!last || typeof last.time !== "string" || periodFinished(last.time, freq, rule)) return { final: bars as T[], forming: null };
  return { final: bars.slice(0, -1), forming: last };
}
