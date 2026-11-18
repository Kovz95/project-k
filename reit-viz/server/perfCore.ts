// Performance-route helpers (Event Lab › Performance): period / quarter / month /
// seasonal / event computations over one series' {dateIdx → value} map. Pure;
// moved out of server/routes.ts so tests can call them directly
// (docs/metric-expansion-plan.md M0). Every helper takes an optional ChangeSpec
// (shared/metricChange): absent = price % change, the exact arithmetic the
// routes always used, so price output is unchanged.
import { periodStartDate } from "@shared/periodStart";
import { scanSeasonalWindows, type SeasonalScanOpts } from "@shared/seasonalScan";
import { PRICE_CHANGE, changeBy, type ChangeSpec } from "@shared/metricChange";
import { coarseAxis, coarseIdxMap, type BarMode, type CoarseAxis } from "@shared/barMode";

// ── Daily / Weekly / Monthly bars (shared/barMode) ──
// Every helper below works on any sorted date axis, so weekly / monthly bars are just a
// coarser axis + the series re-keyed onto it. Axes are cached per daily-axis array.
const axisCache = new WeakMap<readonly string[], Map<BarMode, CoarseAxis>>();
export function perfAxis(dates: readonly string[], bar: BarMode): CoarseAxis {
  let m = axisCache.get(dates);
  if (!m) { m = new Map(); axisCache.set(dates, m); }
  let ax = m.get(bar);
  if (!ax) { ax = coarseAxis(dates, bar); m.set(bar, ax); }
  return ax;
}
/** Periods shorter than one bar have no value on that bar (1W on monthly bars would otherwise
 *  read as month-to-date): blanks the period and its Max / Min. */
export function perfDropSubBarPeriods(row: any, bar: BarMode): void {
  if (bar !== "monthly") return;
  for (const k of ["1W"]) { row[k] = null; row[`${k}Max`] = null; row[`${k}Min`] = null; }
}
/** The series on `bar` bars: daily returns the inputs untouched. */
export function perfBars(closeMap: Map<number, number>, dates: string[], bar: BarMode): { closeMap: Map<number, number>; dates: string[] } {
  if (bar === "daily") return { closeMap, dates };
  const ax = perfAxis(dates, bar);
  return { closeMap: coarseIdxMap(closeMap, ax), dates: ax.dates };
}

// ── Shared performance helpers (price-return computations) ──
// Reused by /api/performance, monthly-seasonality, event-returns, seasonal.
export function perfFindDateIdx(dates: string[], target: string): number {
  let lo = 0, hi = dates.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= target) { best = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best;
}
export function perfSubtractDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
export function perfCloseAt(closeMap: Map<number, number>, targetIdx: number, back = 20): number | null {
  for (let i = targetIdx; i >= Math.max(0, targetIdx - back); i--) {
    if (closeMap.has(i)) return closeMap.get(i)!;
  }
  return null;
}
export function perfCloseAtForward(closeMap: Map<number, number>, targetIdx: number, fwd = 20): number | null {
  for (let i = targetIdx; i <= targetIdx + fwd; i++) {
    if (closeMap.has(i)) return closeMap.get(i)!;
  }
  return null;
}
/** Change from the first value on/after `fromIdx` to the last on/before `toIdx`.
 *  Default (price) = % change, null on a zero start — identical to the old code. */
export function perfReturn(closeMap: Map<number, number>, fromIdx: number, toIdx: number, cs: ChangeSpec = PRICE_CHANGE): number | null {
  const f = perfCloseAtForward(closeMap, fromIdx);
  const t = perfCloseAt(closeMap, toIdx);
  return changeBy(f, t, cs);
}

/** Median of a sample (mean of the middle two when even); null when empty. */
export function perfMedian(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// One row each, shared by the workbook scans and POST /api/performance/group.
// `closeMap` keys index `dates`, so a Yahoo name can run on its own calendar.
export const PERF_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export interface PerfMonthStats { ymRet: Map<string, number>; ymMaxRet: Map<string, number>; years: number }

export function perfPeriodContext(dates: string[], customStart?: string, customEnd?: string) {
const lastDate = dates[dates.length - 1];
const periodOffsets: Record<string, number> = { "1W": 7, "1M": 30, "3M": 91, "6M": 182, "12M": 365 };

let customFromIdx = -1, customToIdx = -1;
if (customStart && customEnd) {
  customFromIdx = perfFindDateIdx(dates, customStart);
  customToIdx = perfFindDateIdx(dates, customEnd);
}

const firstYear = parseInt(dates[0].slice(0, 4));
const lastYear = parseInt(lastDate.slice(0, 4));
const qRanges: { year: number; quarter: number; fromIdx: number; toIdx: number }[] = [];
for (let y = firstYear; y <= lastYear; y++) {
  for (const [q, from, to] of [[1, `${y}-01-01`, `${y}-03-31`], [2, `${y}-04-01`, `${y}-06-30`], [3, `${y}-07-01`, `${y}-09-30`], [4, `${y}-10-01`, `${y}-12-31`]] as [number, string, string][]) {
    const fi = perfFindDateIdx(dates, from), ti = perfFindDateIdx(dates, to);
    if (fi >= 0 && ti > fi) qRanges.push({ year: y, quarter: q, fromIdx: fi, toIdx: ti });
  }
}
  return { lastDate, periodOffsets, customFromIdx, customToIdx, qRanges };
}

/** Fills the period + quarter stats; returns each calendar quarter's return keyed "YYYY-Qn"
 *  (the subindustry-relative pass in GET /api/performance uses it). */
export function perfFillPeriodRow(row: any, closeMap: Map<number, number>, dates: string[], ctx: ReturnType<typeof perfPeriodContext>, cs: ChangeSpec = PRICE_CHANGE): Map<string, number> {
  const yqRet = new Map<string, number>();
  let lastIdx = -1;
  for (const idx of closeMap.keys()) if (idx > lastIdx) lastIdx = idx;
  if (lastIdx < 0) return yqRet;
  row.lastClose = closeMap.get(lastIdx) ?? null;
  const tickerLastDate = lastIdx < dates.length ? dates[lastIdx] : ctx.lastDate;
  // Sorted (idx, close) pairs once per ticker — used for the
  // intra-period excursion scan below.
  const sortedPts = [...closeMap.entries()].sort((a, b) => a[0] - b[0]);
  // Intra-period excursions: highest / lowest close TOUCHED within the
  // period, vs the period-start close ("did it hit X% at some point?"
  // — not just where it ended).
  const excursion = (startIdx: number, endIdx: number): { max: number; min: number } | null => {
    const startClose = perfCloseAtForward(closeMap, startIdx);
    if (startClose === null || (cs.mode === "pct" && startClose === 0)) return null;
    let max = -Infinity, min = Infinity;
    for (const [idx, close] of sortedPts) {
      if (idx <= startIdx || idx > endIdx) continue;
      const r = changeBy(startClose, close, cs);
      if (r === null) continue;
      if (r > max) max = r;
      if (r < min) min = r;
    }
    return max === -Infinity ? null : { max, min };
  };
  for (const key of Object.keys(ctx.periodOffsets)) {
    const startIdx = Math.max(0, perfFindDateIdx(dates, periodStartDate(tickerLastDate, key)));
    row[key] = perfReturn(closeMap, startIdx, lastIdx, cs);
    const exc = excursion(startIdx, lastIdx);
    row[`${key}Max`] = exc ? exc.max : null;
    row[`${key}Min`] = exc ? exc.min : null;
  }
  if (ctx.customFromIdx >= 0 && ctx.customToIdx >= 0) {
    row.custom = perfReturn(closeMap, ctx.customFromIdx, ctx.customToIdx, cs);
    const exc = excursion(ctx.customFromIdx, ctx.customToIdx);
    row.customMax = exc ? exc.max : null;
    row.customMin = exc ? exc.min : null;
  }
  const qReturns: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  for (const qr of ctx.qRanges) {
    const ret = perfReturn(closeMap, qr.fromIdx, qr.toIdx, cs);
    if (ret !== null) { qReturns[qr.quarter].push(ret); yqRet.set(`${qr.year}-Q${qr.quarter}`, ret); }
  }
  for (const q of [1, 2, 3, 4]) {
    const arr = qReturns[q];
    if (arr.length) row[`Q${q}`] = arr.reduce((s, v) => s + v, 0) / arr.length;
    row[`Q${q}Med`] = perfMedian(arr);
  }
  return yqRet;
}

/** Q1Rel..Q4Rel (avg) and Q1RelMed..Q4RelMed (median) of each year's quarter return minus
 *  that quarter's subindustry peer mean, self excluded, needing >= 2 other members (as Monthly). */
export function perfFillQuarterRel(rows: any[], yqByTicker: Map<string, Map<string, number>>): void {
  const groupAgg = new Map<string, Map<string, { sum: number; n: number }>>();
  for (const r of rows) {
    const yq = yqByTicker.get(r.ticker);
    if (!yq || !r.subindustry) continue;
    let agg = groupAgg.get(r.subindustry);
    if (!agg) { agg = new Map(); groupAgg.set(r.subindustry, agg); }
    for (const [k, ret] of yq) {
      const c = agg.get(k);
      if (c) { c.sum += ret; c.n += 1; } else agg.set(k, { sum: ret, n: 1 });
    }
  }
  for (const r of rows) {
    for (const q of [1, 2, 3, 4]) { r[`Q${q}Rel`] = null; r[`Q${q}RelMed`] = null; }
    const yq = yqByTicker.get(r.ticker);
    const agg = r.subindustry ? groupAgg.get(r.subindustry) : undefined;
    if (!yq || !agg) continue;
    const rel: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
    for (const [k, ret] of yq) {
      const c = agg.get(k);
      if (c && c.n >= 3) rel[+k.slice(-1)].push(ret - (c.sum - ret) / (c.n - 1));
    }
    for (const q of [1, 2, 3, 4]) {
      const arr = rel[q];
      if (arr.length) r[`Q${q}Rel`] = arr.reduce((s, v) => s + v, 0) / arr.length;
      r[`Q${q}RelMed`] = perfMedian(arr);
    }
  }
}

/** Month-end change per "YYYY-MM" and the intra-month peak change vs the prior month-end.
 *  Price (default): the exact % arithmetic of before. Level mode: (x − prior) × scale. */
export function perfMonthStats(closeMap: Map<number, number>, dates: string[], cs: ChangeSpec = PRICE_CHANGE): PerfMonthStats {
const monthEnd = new Map<string, { idx: number; close: number }>();
const monthHigh = new Map<string, number>();
const years = new Set<number>();
for (const [idx, close] of closeMap.entries()) {
  if (idx >= dates.length) continue;
  const d = dates[idx];
  const ym = d.slice(0, 7);
  const prev = monthEnd.get(ym);
  if (!prev || idx > prev.idx) monthEnd.set(ym, { idx, close });
  const hi = monthHigh.get(ym);
  if (hi === undefined || close > hi) monthHigh.set(ym, close);
  years.add(parseInt(d.slice(0, 4)));
}
const ymRet = new Map<string, number>();
const ymMaxRet = new Map<string, number>();
const sortedKeys = [...monthEnd.keys()].sort();
for (let i = 1; i < sortedKeys.length; i++) {
  const cur = monthEnd.get(sortedKeys[i])!;
  const prv = monthEnd.get(sortedKeys[i - 1])!;
  const hi = monthHigh.get(sortedKeys[i]);
  if (cs.mode === "level") {
    ymRet.set(sortedKeys[i], (cur.close - prv.close) * cs.scale);
    if (hi !== undefined) ymMaxRet.set(sortedKeys[i], (hi - prv.close) * cs.scale);
    continue;
  }
  if (!(prv.close > 0)) continue;
  ymRet.set(sortedKeys[i], (cur.close / prv.close - 1) * 100);
  if (hi !== undefined) ymMaxRet.set(sortedKeys[i], (hi / prv.close - 1) * 100);
}
return { ymRet, ymMaxRet, years: years.size };
}

export function perfFillMonthlyRow(row: any, rec: PerfMonthStats, agg: Map<string, { sum: number; n: number }> | undefined, touchPct: number): void {
  const MONTHS = PERF_MONTHS;
row.yearsOfData = rec.years;
const byMonth: Record<number, number[]> = {};
const relByMonth: Record<number, number[]> = {};
const maxByMonth: Record<number, number[]> = {};
for (const [ym, ret] of rec.ymRet) {
  const mo = parseInt(ym.slice(5, 7));
  (byMonth[mo] ||= []).push(ret);
  const mx = rec.ymMaxRet.get(ym);
  if (mx !== undefined) (maxByMonth[mo] ||= []).push(mx);
  const cell = agg?.get(ym);
  // Peer mean excluding self; needs at least 2 OTHER members.
  if (cell && cell.n >= 3) {
    (relByMonth[mo] ||= []).push(ret - (cell.sum - ret) / (cell.n - 1));
  }
}
for (let m = 1; m <= 12; m++) {
  const arr = byMonth[m];
  if (arr && arr.length) {
    row[MONTHS[m - 1]] = arr.reduce((s, v) => s + v, 0) / arr.length;
    row[`${MONTHS[m - 1]}Win`] = (arr.filter((v) => v > 0).length / arr.length) * 100;
    row[`${MONTHS[m - 1]}Med`] = perfMedian(arr);
  }
  const rel = relByMonth[m];
  if (rel && rel.length) {
    row[`${MONTHS[m - 1]}Rel`] = rel.reduce((s, v) => s + v, 0) / rel.length;
    row[`${MONTHS[m - 1]}RelMed`] = perfMedian(rel);
  }
  const mx = maxByMonth[m];
  if (mx && mx.length) {
    row[`${MONTHS[m - 1]}Hit`] = (mx.filter((v) => v >= touchPct).length / mx.length) * 100;
  }
}
}

// Scan grid / ranking live in shared/seasonalScan (also used by the client's
// basket + pair rows). Dates resolve to the last trading day on or before.
/** Years with data, last close date, and the window-return function the
 *  seasonal scan AND the in-window paths price with. */
export function seasonalPricing(closeMap: Map<number, number>, dates: string[], cs: ChangeSpec = PRICE_CHANGE) {
  const yearSet = new Set<number>();
  let lastIdx = -1;
  for (const idx of closeMap.keys()) if (idx < dates.length) { yearSet.add(parseInt(dates[idx].slice(0, 4))); if (idx > lastIdx) lastIdx = idx; }
  const years = [...yearSet].sort();
  // asOf = last close, so a window open today carries its return so far.
  const asOf = lastIdx >= 0 ? dates[lastIdx] : "";
  const returnFor = (sDate: string, eDate: string): number | null => {
    // A window ending after the last close hasn't finished: keep this year's
    // partial return out of the history (it used to count as a full year).
    if (eDate > asOf) return null;
    const si = perfFindDateIdx(dates, sDate);
    const ei = perfFindDateIdx(dates, eDate);
    if (si < 0 || ei <= si) return null;
    return perfReturn(closeMap, si, ei, cs);
  };
  return { years, asOf, returnFor };
}

export function perfFillSeasonalRow(row: any, closeMap: Map<number, number>, dates: string[], opts: SeasonalScanOpts, cs: ChangeSpec = PRICE_CHANGE): void {
const { years, asOf, returnFor } = seasonalPricing(closeMap, dates, cs);
row.yearsOfData = years.length;
if (years.length < opts.minYears) return;
const { bullish, bearish } = scanSeasonalWindows(years, returnFor, opts, asOf || undefined);
row.bullish = bullish;
row.bearish = bearish;
}
