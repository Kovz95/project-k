// Daily Ranks' Track record and Over time tabs, their rules (moved from components/dailyRanks/RecordTab.tsx and
// OverTimeTab.tsx as they stood): pure, so the tabs and the connector's daily_ranks read a list's record one way.
import { RECORD_HORIZONS, type AloneRecord, type DailyRecord, type DailyTest, type PairRecord } from "@/lib/dailyRankRecord";
import type { DailyHistory } from "@/lib/dailyRanksApi";
import type { Proof } from "@/lib/dailyRanksWords";

/** Each horizon, in words. */
export const AHEAD: Record<number, string> = { 5: "1 week", 21: "1 month", 63: "3 months" };
/** Six results' worth of days that don't share a return window. */
export const apart = (l: { h: number; n: number }) => l.n / l.h >= 6;
/** One horizon's row of both tables. */
export interface Line { h: number; n: number; pair: PairRecord; alone: AloneRecord }

/** A table's Reading cell. */
export function verdictWord(t: number | null, n: number, proof: Proof): string {
  if (t == null) return n ? "not a test" : "no results yet";
  return proof === "some" ? "promising" : t <= -2 ? "worked backwards" : t >= 2 ? "mixed" : "could be luck";
}

/** The live or filled-in-later days' rows, one per horizon. */
export const recordLines = (record: DailyRecord | null | undefined, k: "live" | "rebuilt"): Line[] => (record ? RECORD_HORIZONS.map((h) => ({ h, n: record[k][h].days, pair: record[k][h].pair, alone: record[k][h].alone })) : []);

/** The ten-year test's rows (month-ends, judged). */
export const testLines = (test: DailyTest): Line[] => [{ h: 21, n: test.months, pair: test.h21.pair, alone: test.h21.alone }, { h: 63, n: test.months, pair: test.h63.pair, alone: test.h63.alone }];

/** One row of Over time's table. */
export interface HistoryRow { t: string; now: number; best: number; worst: number; avg: number; back20: number | null; top: number; a: number | null; days: number }

export function historyRows(h: DailyHistory, order: string[]): HistoryRow[] {
  const D = h.dates.length;
  return order.map((t) => {
    const v = h.r[t] ?? [], x = v.filter((q): q is number => q != null), last = h.a[t]?.[D - 1] ?? null;
    // In the top fifth of the list as it was that day.
    let top = 0; v.forEach((q, d) => { if (q != null && q <= Math.max(1, Math.floor(h.counts[d] / 5))) top++; });
    return { t, now: v[D - 1] ?? NaN, best: Math.min(...x), worst: Math.max(...x), avg: x.reduce((p, q) => p + q, 0) / x.length, back20: v[D - 21] ?? null, top: x.length ? top / x.length : 0, a: last, days: x.length };
  });
}
