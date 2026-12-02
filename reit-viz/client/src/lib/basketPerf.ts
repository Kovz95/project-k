// Basket Performance math (docs/basket-performance-plan.md): period returns from a
// close series, basket summaries (equal-weight return, breadth, spread, best / worst
// members), the z of each member inside its basket, and how unusual a basket's move is
// against its own history.
//
// Pure (no imports): pages/BasketPerformance.tsx loads the data; scripts/test-basket-perf.ts
// tests this file. Days are epoch days (days since 1970-01-01, UTC).

export type PeriodKey = "1D" | "1W" | "1M" | "3M" | "6M" | "YTD" | "12M" | "custom";
export const PERIODS: PeriodKey[] = ["1D", "1W", "1M", "3M", "6M", "YTD", "12M"];
export const PERIOD_LABEL: Record<PeriodKey, string> = { "1D": "1D", "1W": "1W", "1M": "1M", "3M": "3M", "6M": "6M", YTD: "YTD", "12M": "12M", custom: "Custom" };

/** A start bar more than this many days before the period's start date means "not enough history". */
export const START_TOLERANCE_DAYS = 10;
/** A series whose last bar is this far before the as-of day is stale (no return). */
export const STALE_DAYS = 7;

export interface Series {
  days: ArrayLike<number>;
  values: ArrayLike<number>;
}

const DAY_MS = 86400000;
export const isoToDay = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const dayToIso = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
const ok = (v: number) => v === v && v > 0;

function monthsBack(day: number, months: number): number {
  const d = new Date(day * DAY_MS);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() - months, dom = d.getUTCDate();
  const target = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(dom, last));
  return Math.floor(target.getTime() / DAY_MS);
}

/** The calendar day a period starts from (its start close = the last close on or before it). */
export function periodStartDay(period: PeriodKey, endDay: number, customStart?: number): number {
  switch (period) {
    case "1W": return endDay - 7;
    case "1M": return monthsBack(endDay, 1);
    case "3M": return monthsBack(endDay, 3);
    case "6M": return monthsBack(endDay, 6);
    case "12M": return monthsBack(endDay, 12);
    case "YTD": return Math.floor(Date.UTC(new Date(endDay * DAY_MS).getUTCFullYear() - 1, 11, 31) / DAY_MS);
    case "custom": return customStart ?? NaN;
    default: return NaN; // 1D: the previous bar
  }
}

/** Index of the last valid bar on or before `day`, or -1. */
export function barAtOrBefore(s: Series, day: number): number {
  let lo = 0, hi = s.days.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.days[mid] <= day) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  while (ans >= 0 && !ok(s.values[ans])) ans--;
  return ans;
}

export interface PeriodReturn {
  ret: number;
  startDay: number;
  endDay: number;
}

/**
 * Return over a period ending at the last bar on or before `asOfDay`. null when the
 * series is stale, too short, or the period has no start bar close to its start date.
 */
export function periodReturn(s: Series, period: PeriodKey, asOfDay: number, customStart?: number): PeriodReturn | null {
  const e = barAtOrBefore(s, asOfDay);
  if (e < 0 || asOfDay - s.days[e] > STALE_DAYS) return null;
  const endDay = s.days[e];
  let st: number;
  if (period === "1D") {
    st = e - 1;
    while (st >= 0 && !ok(s.values[st])) st--;
  } else {
    const target = periodStartDay(period, endDay, customStart);
    if (!(target === target)) return null;
    st = barAtOrBefore(s, target);
    if (st >= 0 && target - s.days[st] > START_TOLERANCE_DAYS) return null;
  }
  if (st < 0 || st >= e) return null;
  return { ret: s.values[e] / s.values[st] - 1, startDay: s.days[st], endDay };
}

/** Trading bars a period spans on this series (for the move z): 1D = 1, 1W ≈ 5, … */
export function periodBars(s: Series, period: PeriodKey, asOfDay: number, customStart?: number): number {
  const e = barAtOrBefore(s, asOfDay);
  if (e < 0) return 0;
  if (period === "1D") return 1;
  const target = periodStartDay(period, s.days[e], customStart);
  const st = barAtOrBefore(s, target);
  return st >= 0 ? e - st : 0;
}

export const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export function stdev(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export interface MemberReturn {
  t: string;
  ret: number;
}

export interface BasketSummary {
  /** Members with a return over the period. */
  priced: number;
  /** Plain average of member returns. */
  equalRet: number;
  /** Share of priced members up over the period (0–1). */
  breadth: number;
  /** Best member minus worst. */
  spread: number;
  top: MemberReturn[];
  worst: MemberReturn[];
  /** Member → z of its return inside the basket ((r − mean) / sd). */
  z: Map<string, number>;
}

/** Summary of one basket's members over one period. `k` = how many best / worst to list. */
export function summarize(members: MemberReturn[], k = 5): BasketSummary {
  const ms = members.filter((m) => Number.isFinite(m.ret));
  const rets = ms.map((m) => m.ret);
  const sorted = [...ms].sort((a, b) => b.ret - a.ret || a.t.localeCompare(b.t));
  const m = mean(rets), sd = stdev(rets);
  const z = new Map<string, number>();
  if (ms.length >= 3 && sd > 0) for (const x of ms) z.set(x.t, (x.ret - m) / sd);
  const kk = Math.min(k, Math.floor(ms.length / 2) || (ms.length ? 1 : 0));
  return {
    priced: ms.length,
    equalRet: m,
    breadth: ms.length ? rets.filter((r) => r > 0).length / ms.length : NaN,
    spread: ms.length >= 2 ? sorted[0].ret - sorted[sorted.length - 1].ret : NaN,
    top: sorted.slice(0, ms.length >= 2 ? kk : ms.length),
    worst: ms.length >= 2 ? sorted.slice(-kk).reverse() : [],
    z,
  };
}

/**
 * How unusual the latest `bars`-bar return is for this series: z against every
 * `bars`-bar return over the previous `lookbackBars` bars (overlapping windows, the latest
 * excluded). NaN with fewer than `minSamples` past returns.
 */
export function moveZ(s: Series, bars: number, asOfDay: number, lookbackBars = 1260, minSamples = 30): number {
  if (bars < 1) return NaN;
  const e = barAtOrBefore(s, asOfDay);
  if (e < bars) return NaN;
  const v = (i: number) => s.values[i];
  if (!ok(v(e)) || !ok(v(e - bars))) return NaN;
  const latest = v(e) / v(e - bars) - 1;
  const past: number[] = [];
  const from = Math.max(bars, e - lookbackBars);
  for (let i = from; i < e; i++) {
    const a = v(i - bars), b = v(i);
    if (ok(a) && ok(b)) past.push(b / a - 1);
  }
  if (past.length < minSamples) return NaN;
  const sd = stdev(past);
  return sd > 0 ? (latest - mean(past)) / sd : NaN;
}

/** Share of `history` values at or below `x` (0–1); NaN with fewer than 20 values. */
export function percentileOf(x: number, history: number[]): number {
  const h = history.filter((v) => Number.isFinite(v));
  if (!Number.isFinite(x) || h.length < 20) return NaN;
  return h.filter((v) => v <= x).length / h.length;
}

/** z of each value against the others in the list ((v − mean) / sd); NaN where missing. */
export function zScores(values: number[]): number[] {
  const xs = values.filter((v) => Number.isFinite(v));
  const m = mean(xs), sd = stdev(xs);
  return values.map((v) => (Number.isFinite(v) && xs.length >= 3 && sd > 0 ? (v - m) / sd : NaN));
}
