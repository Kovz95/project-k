// Weekly bars from daily bars + "last COMPLETED week" projection back onto the
// daily bars — the no-lookahead weekly value used by the Range optimizer's
// weekly-timeframe features and the HARSI weekly × daily decile study.
// Pure (worker-safe).

import { periodRanges, periodValues, type PeriodFreq } from "@shared/periodBars";

/** ISO week label ("2024-W05"): the same Monday-to-Sunday weeks as the one period rule (shared/periodBars.ts). */
export function isoWeekOf(dateStr: string): string {
  const a = new Date(dateStr + "T00:00:00Z");
  if (isNaN(a.getTime())) return dateStr;
  const t = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const w = Math.ceil(((t.getTime() - y0.getTime()) / 864e5 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(w).padStart(2, "0")}`;
}

export interface WeeklyFromDaily {
  closes: number[];
  highs: number[];
  lows: number[];
  /** For each daily bar, the index of its (possibly unfinished) week. */
  weekOfBar: number[];
  /** True when every week has exactly one bar (the input is already weekly or coarser). */
  oneBarPerWeek: boolean;
}

/** The bars of each period by the one period rule (shared/periodBars.ts, the alert database's): close = last
 *  close, high = the highest, low = the lowest above 0. */
function periodBarsFromDaily(dates: string[], closes: number[], highs: number[], lows: number[], freq: PeriodFreq): WeeklyFromDaily {
  const n = closes.length;
  const weekOfBar = new Array<number>(n);
  const c: number[] = [], h: number[] = [], l: number[] = [];
  const { start, end } = periodRanges(dates, freq, 0, n);
  for (let k = 0; k < start.length; k++) {
    const v = periodValues({ closes, highs, lows }, start[k], end[k]);
    c.push(v.close); h.push(v.high); l.push(v.low);
    for (let i = start[k]; i <= end[k]; i++) weekOfBar[i] = k;
  }
  return { closes: c, highs: h, lows: l, weekOfBar, oneBarPerWeek: c.length === n };
}

/** Week bars (Monday to Sunday): close = last close, high = max, low = min of the week. */
export function weeklyBarsFromDaily(dates: string[], closes: number[], highs: number[], lows: number[]): WeeklyFromDaily {
  return periodBarsFromDaily(dates, closes, highs, lows, "weekly");
}

/** Calendar-month bars in the same shape (weekOfBar = the bar's month index), so
 *  projectCompletedWeeks gives each day the last COMPLETED month (frequency plan F3 #9). */
export function monthlyBarsFromDaily(dates: string[], closes: number[], highs: number[], lows: number[]): WeeklyFromDaily {
  return periodBarsFromDaily(dates, closes, highs, lows, "monthly");
}

/** Project a series computed on the weekly bars back onto the daily bars:
 *  each day gets the PREVIOUS (completed) week's value — the current week
 *  isn't finished on any of its days. Already-weekly input is returned as-is
 *  (each bar is complete when it prints). */
export function projectCompletedWeeks(weekly: (number | null | undefined)[], wk: WeeklyFromDaily): (number | null)[] {
  if (wk.oneBarPerWeek) return weekly.map((v) => (v == null || !Number.isFinite(v) ? null : v));
  const out: (number | null)[] = new Array(wk.weekOfBar.length).fill(null);
  for (let i = 0; i < out.length; i++) {
    const k = wk.weekOfBar[i] - 1;
    const v = k >= 0 ? weekly[k] : null;
    out[i] = v == null || !Number.isFinite(v) ? null : v;
  }
  return out;
}
