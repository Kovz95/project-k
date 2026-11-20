// Weekly bars from daily bars + "last COMPLETED week" projection back onto the
// daily bars — the no-lookahead weekly value used by the Range optimizer's
// weekly-timeframe features and the HARSI weekly × daily decile study.
// Pure (worker-safe).

/** ISO week key ("2024-W05") for grouping daily bars into weeks. */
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

/** ISO-week bars: close = last close, high = max, low = min of the week. */
export function weeklyBarsFromDaily(dates: string[], closes: number[], highs: number[], lows: number[]): WeeklyFromDaily {
  const n = closes.length;
  const weekOfBar = new Array<number>(n);
  const wC: number[] = [], wH: number[] = [], wL: number[] = [];
  let curKey = "";
  for (let i = 0; i < n; i++) {
    const key = isoWeekOf(dates[i] ?? "");
    if (key !== curKey || wC.length === 0) {
      curKey = key;
      wC.push(closes[i]); wH.push(highs[i]); wL.push(lows[i]);
    } else {
      const k = wC.length - 1;
      wC[k] = closes[i];
      if (highs[i] > wH[k]) wH[k] = highs[i];
      if (lows[i] < wL[k]) wL[k] = lows[i];
    }
    weekOfBar[i] = wC.length - 1;
  }
  return { closes: wC, highs: wH, lows: wL, weekOfBar, oneBarPerWeek: wC.length === n };
}

/** Calendar-month bars in the same shape (weekOfBar = the bar's month index), so
 *  projectCompletedWeeks gives each day the last COMPLETED month (frequency plan F3 #9). */
export function monthlyBarsFromDaily(dates: string[], closes: number[], highs: number[], lows: number[]): WeeklyFromDaily {
  const n = closes.length;
  const weekOfBar = new Array<number>(n);
  const mC: number[] = [], mH: number[] = [], mL: number[] = [];
  let curKey = "";
  for (let i = 0; i < n; i++) {
    const key = (dates[i] ?? "").slice(0, 7);
    if (key !== curKey || mC.length === 0) {
      curKey = key;
      mC.push(closes[i]); mH.push(highs[i]); mL.push(lows[i]);
    } else {
      const k = mC.length - 1;
      mC[k] = closes[i];
      if (highs[i] > mH[k]) mH[k] = highs[i];
      if (lows[i] < mL[k]) mL[k] = lows[i];
    }
    weekOfBar[i] = mC.length - 1;
  }
  return { closes: mC, highs: mH, lows: mL, weekOfBar, oneBarPerWeek: mC.length === n };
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
