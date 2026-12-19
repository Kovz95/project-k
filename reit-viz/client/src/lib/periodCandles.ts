// Chart bars as weekly or monthly bars by the one period rule (shared/periodBars.ts, the alert database's): Charts'
// frequency switch (chartFrequency.downsampleOhlc), the indicator registry's resampler and a pair's leg periods
// (ratioCandles) all go through it. Pure.
import { periodRanges, periodValues, type PeriodFreq } from "@shared/periodBars";

type Bar = { time: string | number; open: number; high: number; low: number; close: number; volume?: number };

/** `bars` (oldest first, "YYYY-MM-DD" times) as one bar a week or month: the rule's values, drawn at the period's
 *  last day, carrying its first day's other fields. A bar without a date time is left out. */
export function periodCandles<T extends Bar>(bars: readonly T[], freq: PeriodFreq): T[] {
  const dated = bars.filter((b) => b && typeof b.time === "string");
  const dates = dated.map((b) => b.time as string);
  const cols = {
    opens: dated.map((b) => b.open),
    highs: dated.map((b) => b.high),
    lows: dated.map((b) => b.low),
    closes: dated.map((b) => b.close),
    volumes: dated.map((b) => b.volume),
  };
  const { start, end } = periodRanges(dates, freq);
  return start.map((s, k) => {
    const e = end[k];
    const v = periodValues(cols, s, e);
    const out = { ...dated[s], time: dated[e].time, open: v.open, high: v.high, low: v.low, close: v.close } as T;
    if (v.volume !== undefined || "volume" in dated[s]) out.volume = v.volume;
    return out;
  });
}
