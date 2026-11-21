// Basket / pair composite rows for Event Lab › Performance — pure, no DOM, so the page and
// workers/perfComposite.worker.ts run the SAME code (docs/eventlab-path-sparklines-plan.md S1.6).
// Moved verbatim from pages/eventlab/PerfFamily.tsx (2026-11-21); only the view type narrowed
// from MetricView to the three fields the pricing reads.
import { MONTHLY_LABELS } from "@/lib/monthlyLabels";
import { periodStartDate } from "@shared/periodStart";
import { scanSeasonalWindows, type SeasonalScanOpts } from "@shared/seasonalScan";
import { resampleBars, type BarMode } from "@shared/barMode";
import type { SeasonalPatternRow } from "@/lib/seasonalWindows";

export interface BasketBar { date: string; close: number }
/** The parts of a MetricView the composite pricing reads (a MetricView fits). */
export interface CompositeView { mode: "pct" | "level"; spec: { scale: number }; bar?: BarMode }
/** Only the name and member count are read. */
export interface CompositeSubject { id?: string; name: string; tickers: readonly unknown[] }

const PRICE: CompositeView = { mode: "pct", spec: { scale: 1 } };
const isCoarse = (mv: { bar?: BarMode } | null | undefined): boolean => !!mv?.bar && mv.bar !== "daily";

export function isoSubtractDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Last bar on or before `iso` (-1 if none): weekly / monthly bars price a period from
 *  the bar that closed before it starts (shared/barMode). */
export function lastBarAtOrBefore(bars: BasketBar[], iso: string): number {
  let lo = 0, hi = bars.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (bars[mid].date <= iso) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}
/** First bar index with date >= iso (or -1). */
export function firstBarAtOrAfter(bars: BasketBar[], iso: string): number {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date >= iso) { ans = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  return ans;
}

/** Median of a sample (mean of the middle two when even); null when empty. */
function medianOf(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function barReturn(bars: BasketBar[], fromIdx: number, toIdx: number, mv: CompositeView = PRICE): number | null {
  if (fromIdx < 0 || toIdx <= fromIdx || toIdx >= bars.length) return null;
  const a = bars[fromIdx].close, b = bars[toIdx].close;
  // Level change of a metric (vs-scope excess bars on a level metric): (b − a) × scale.
  if (mv.mode === "level") return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * mv.spec.scale : null;
  return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
}

/** Periods + seasonality row for a basket composite. */
export function basketPerfRow(basket: CompositeSubject, bars: BasketBar[], customStart?: string, customEnd?: string, mv: CompositeView = PRICE): any {
  const lvl = mv.mode === "level" ? mv.spec.scale : null;
  const row: any = {
    ticker: basket.name,
    name: `Basket · ${basket.tickers.length} members`,
    isBasket: true,
    economy: "", sector: "", subsector: "", industryGroup: "", industry: "", subindustry: "",
    "1W": null, "1M": null, "3M": null, "6M": null, "12M": null,
    custom: null, Q1: null, Q2: null, Q3: null, Q4: null, lastClose: null,
  };
  if (bars.length < 2) return row;
  const lastIdx = bars.length - 1;
  const lastDate = bars[lastIdx].date;
  const periodOffsets: Record<string, number> = { "1W": 7, "1M": 30, "3M": 91, "6M": 182, "12M": 365 };
  // Intra-period excursion (highest/lowest close touched vs the period start).
  const excursion = (fromIdx: number, toIdx: number): { max: number; min: number } | null => {
    if (fromIdx < 0 || toIdx <= fromIdx || toIdx >= bars.length) return null;
    const base = bars[fromIdx].close;
    if (lvl !== null ? !Number.isFinite(base) : !(base > 0)) return null;
    let max = -Infinity, min = Infinity;
    for (let k = fromIdx + 1; k <= toIdx; k++) {
      const r = lvl !== null ? (bars[k].close - base) * lvl : (bars[k].close / base - 1) * 100;
      if (!Number.isFinite(r)) continue;
      if (r > max) max = r;
      if (r < min) min = r;
    }
    return max === -Infinity ? null : { max, min };
  };
  for (const [key, days] of Object.entries(periodOffsets)) {
    // Shorter than one bar (1W on monthly bars): no value, as on the server.
    if (mv.bar === "monthly" && days < 28) { row[key] = null; row[`${key}Max`] = null; row[`${key}Min`] = null; continue; }
    // As the per-ticker server rows: last bar ≤ the calendar period start (first bar if none).
    const fromIdx = Math.max(0, lastBarAtOrBefore(bars, periodStartDate(lastDate, key)));
    row[key] = barReturn(bars, fromIdx, lastIdx, mv);
    const exc = excursion(fromIdx, lastIdx);
    row[`${key}Max`] = exc ? exc.max : null;
    row[`${key}Min`] = exc ? exc.min : null;
  }
  if (customStart && customEnd) {
    const fromIdx = lastBarAtOrBefore(bars, customStart);
    const toIdx = lastBarAtOrBefore(bars, customEnd);
    row.custom = barReturn(bars, fromIdx, toIdx, mv);
    const exc = excursion(fromIdx, toIdx);
    row.customMax = exc ? exc.max : null;
    row.customMin = exc ? exc.min : null;
  }
  // Average return per calendar quarter across years
  const qReturns: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  let i = 0;
  while (i < bars.length) {
    const y = bars[i].date.slice(0, 4);
    const q = Math.floor((Number(bars[i].date.slice(5, 7)) - 1) / 3) + 1;
    let j = i;
    while (j + 1 < bars.length &&
      bars[j + 1].date.slice(0, 4) === y &&
      Math.floor((Number(bars[j + 1].date.slice(5, 7)) - 1) / 3) + 1 === q) j++;
    // From the previous quarter's last bar (the prior quarter-end close), as the server rows.
    const ret = i > 0 ? barReturn(bars, i - 1, j, mv) : null;
    if (ret !== null) qReturns[q].push(ret);
    i = j + 1;
  }
  for (const q of [1, 2, 3, 4]) {
    const arr = qReturns[q];
    if (arr.length) row[`Q${q}`] = arr.reduce((s, v) => s + v, 0) / arr.length;
    row[`Q${q}Med`] = medianOf(arr);
  }
  return row;
}

/** Monthly-seasonality row for a basket composite (avg return per calendar month). */
/** `touchPct` is in the view's change unit (bp … on a level metric). */
export function basketMonthlyRow(basket: CompositeSubject, bars: BasketBar[], touchPct = 3, mv: CompositeView = PRICE): any {
  const lvl = mv.mode === "level" ? mv.spec.scale : null;
  const row: any = { ticker: basket.name, name: `Basket · ${basket.tickers.length} members`, isBasket: true, yearsOfData: 0 };
  for (const m of MONTHLY_LABELS) row[m] = null;
  if (bars.length < 2) return row;
  const byMonth: Record<number, number[]> = {};
  const maxByMonth: Record<number, number[]> = {};
  const years = new Set<string>();
  let i = 0;
  while (i < bars.length) {
    const ym = bars[i].date.slice(0, 7);
    let j = i;
    while (j + 1 < bars.length && bars[j + 1].date.slice(0, 7) === ym) j++;
    // The month runs from the previous month's last bar (the prior month-end close), as the server rows.
    const base = i - 1;
    const ret = base >= 0 ? barReturn(bars, base, j, mv) : null;
    if (ret !== null) {
      const m = Number(ym.slice(5, 7)) - 1;
      (byMonth[m] ??= []).push(ret);
      // Intra-month peak vs the month's base bar.
      let hi = -Infinity;
      for (let k = i; k <= j; k++) {
        const r = lvl !== null ? (bars[k].close - bars[base].close) * lvl : (bars[k].close / bars[base].close - 1) * 100;
        if (r > hi) hi = r;
      }
      if (hi !== -Infinity) (maxByMonth[m] ??= []).push(hi);
      years.add(ym.slice(0, 4));
    }
    i = j + 1;
  }
  MONTHLY_LABELS.forEach((label: string, m: number) => {
    const arr = byMonth[m];
    if (arr?.length) {
      row[label] = arr.reduce((s, v) => s + v, 0) / arr.length;
      row[`${label}Win`] = (arr.filter((v) => v > 0).length / arr.length) * 100;
      row[`${label}Med`] = medianOf(arr);
    }
    const mx = maxByMonth[m];
    if (mx?.length) {
      row[`${label}Hit`] = (mx.filter((v) => v >= touchPct).length / mx.length) * 100;
    }
  });
  row.yearsOfData = years.size;
  return row;
}

/** Seasonal-pattern row for a basket / pair composite — the same scan as the
 *  server (shared/seasonalScan); dates resolve to the first bar on or after. */
export function basketSeasonalRow(basket: CompositeSubject, bars: BasketBar[], opts: SeasonalScanOpts, mv: CompositeView = PRICE): SeasonalPatternRow {
  const row: any = { ticker: basket.name, name: `Basket · ${basket.tickers.length} members`, isBasket: true, yearsOfData: 0, bullish: [], bearish: [] };
  if (bars.length < 30) return row;
  const { years, asOf, returnFor } = barsSeasonalPricing(bars, mv);
  row.yearsOfData = years.length;
  if (years.length < opts.minYears) return row;
  const { bullish, bearish } = scanSeasonalWindows(years, returnFor, opts, asOf);
  row.bullish = bullish;
  row.bearish = bearish;
  return row;
}

/** Years, last bar date and window-return function for composite bars — the
 *  scan and the in-window path chart both price with this. */
export function barsSeasonalPricing(bars: BasketBar[], mv: CompositeView = PRICE) {
  const years = [...new Set(bars.map((b) => parseInt(b.date.slice(0, 4))))].sort();
  const asOfBar = bars[bars.length - 1].date;
  // Weekly / monthly bars: the server's rule (bar on or before each date, nothing past the
  // last bar); the start bar must sit within one bar of the date (history check).
  const slack = mv.bar === "monthly" ? 35 : 10;
  const coarseReturnFor = (sDate: string, eDate: string): number | null => {
    if (eDate > asOfBar) return null;
    const si = lastBarAtOrBefore(bars, sDate);
    const ei = lastBarAtOrBefore(bars, eDate);
    if (si < 0 || ei <= si) return null;
    if (bars[si].date < isoSubtractDays(sDate, slack)) return null;
    return barReturn(bars, si, ei, mv);
  };
  if (isCoarse(mv)) return { years, asOf: asOfBar, returnFor: coarseReturnFor };
  const returnFor = (sDate: string, eDate: string): number | null => {
    const si = firstBarAtOrAfter(bars, sDate);
    const ei = firstBarAtOrAfter(bars, eDate);
    // A window running past the data (this year's, still open) has ei < 0 and
    // stays out of the history; its so-far return comes via asOf.
    if (si < 0 || ei < 0 || ei <= si) return null;
    // Guard: the located start must still be near the target (a composite
    // whose history starts mid-range would otherwise fabricate returns).
    if (bars[si].date > isoSubtractDays(sDate, -7)) return null;
    return barReturn(bars, si, ei, mv);
  };
  return { years, asOf: bars[bars.length - 1].date, returnFor };
}

// ── Pair ratio bars from leg arrays (the worker's input form) ───────────────
/** One leg as parallel arrays (structured-clone friendly; values as a Float64Array). */
export interface PackedLeg { sym: string; dates: string[]; values: Float64Array }

/** A ÷ B on the dates both legs share (positive prices only) — lib/pairLegSeries.ratioBars
 *  on packed legs. `bIndex` (date → B value) can be passed in to reuse it across pairs. */
export function ratioBarsPacked(a: PackedLeg, b: PackedLeg, bIndex?: Map<string, number>): BasketBar[] {
  const byDate = bIndex ?? new Map(b.dates.map((d, i) => [d, b.values[i]] as [string, number]));
  const bars: BasketBar[] = [];
  for (let i = 0; i < a.dates.length; i++) {
    const v = byDate.get(a.dates[i]);
    const av = a.values[i];
    if (v != null && v > 0 && av > 0) bars.push({ date: a.dates[i], close: av / v });
  }
  return bars;
}

// ── Row-building kernels (run in the worker; the page's inline fallback calls the same) ──
export interface CompositeRowsOpts {
  customStart?: string;
  customEnd?: string;
  scan: SeasonalScanOpts;
  /** Monthly › Hit threshold in the view's change unit. */
  touchNum: number;
  /** Bars the rows are priced on (the composite bars are daily; resampled here). */
  bar: BarMode;
}
export interface CompositeRowsResult { perf: any[]; monthly: any[]; seasonal: SeasonalPatternRow[]; skipped: string[] }
type Progress = (done: number, total: number) => void;

/** One pair per def: A ÷ B ratio bars (never kept), then the Periods / Monthly / Seasonal rows,
 *  priced on price (pairs are price only) on the page's bars. Same rules as the old inline loop. */
export function buildPairRows(legs: PackedLeg[], defs: ReadonlyArray<{ def: string; legs: readonly [string, string] | null }>, o: CompositeRowsOpts, onProgress?: Progress): CompositeRowsResult {
  const bySym = new Map(legs.map((l) => [l.sym, l] as [string, PackedLeg]));
  const bIdx = new Map<string, Map<string, number>>();
  const indexOf = (l: PackedLeg) => { let m = bIdx.get(l.sym); if (!m) { m = new Map(l.dates.map((d, i) => [d, l.values[i]] as [string, number])); bIdx.set(l.sym, m); } return m; };
  const view: CompositeView = { mode: "pct", spec: { scale: 1 }, ...(o.bar !== "daily" ? { bar: o.bar } : {}) };
  const perf: any[] = [], monthly: any[] = [], seasonal: SeasonalPatternRow[] = [], skipped: string[] = [];
  for (let i = 0; i < defs.length; i++) {
    const { def, legs: ab } = defs[i];
    if (onProgress && i % 50 === 49) onProgress(i + 1, defs.length);
    const a = ab ? bySym.get(ab[0]) : undefined, b = ab ? bySym.get(ab[1]) : undefined;
    const daily = a?.dates.length && b?.dates.length ? ratioBarsPacked(a, b, indexOf(b)) : [];
    const bars = resampleBars(daily, o.bar);
    if (!ab || bars.length < 30) { skipped.push(def); continue; }
    try {
      const pseudo: CompositeSubject = { id: `PAIR:${def}`, name: def, tickers: ab };
      const brand = (row: any) => row && Object.assign(row, { name: "Pair · ratio", isPair: true });
      perf.push(brand(basketPerfRow(pseudo, bars, o.customStart || undefined, o.customEnd || undefined, view)));
      monthly.push(brand(basketMonthlyRow(pseudo, bars, o.touchNum, view)));
      seasonal.push(brand(basketSeasonalRow(pseudo, bars, o.scan, view)));
    } catch { skipped.push(def); }
  }
  onProgress?.(defs.length, defs.length);
  return { perf: perf.filter(Boolean), monthly: monthly.filter(Boolean), seasonal: seasonal.filter(Boolean), skipped };
}

/** One basket per item (its daily composite bars, the metric's bars on a metric run). */
export function buildBasketRows(items: ReadonlyArray<{ subject: CompositeSubject; bars: BasketBar[] }>, o: CompositeRowsOpts & { view: CompositeView }): CompositeRowsResult {
  const perf: any[] = [], monthly: any[] = [], seasonal: SeasonalPatternRow[] = [], skipped: string[] = [];
  for (const { subject, bars } of items) {
    try {
      const cb = resampleBars(bars, o.bar);
      perf.push(basketPerfRow(subject, cb, o.customStart || undefined, o.customEnd || undefined, o.view));
      monthly.push(basketMonthlyRow(subject, cb, o.touchNum, o.view));
      seasonal.push(basketSeasonalRow(subject, cb, o.scan, o.view));
    } catch { skipped.push(subject.name); }
  }
  return { perf, monthly, seasonal, skipped };
}

/** Bars ⇄ parallel arrays for the worker hop. */
export function packBarsArr(bars: readonly BasketBar[]): { dates: string[]; values: Float64Array } {
  return { dates: bars.map((b) => b.date), values: Float64Array.from(bars, (b) => b.close) };
}
export function unpackBarsArr(p: { dates: string[]; values: Float64Array }): BasketBar[] {
  const out: BasketBar[] = new Array(p.dates.length);
  for (let i = 0; i < p.dates.length; i++) out[i] = { date: p.dates[i], close: p.values[i] };
  return out;
}

/** Seasonal rows only, keyed by subject id (the "vs rest of scope" / "vs own sub-industry" excess
 *  rows: one scan per name — 144 scans held the main thread for seconds). */
export function buildSeasonalRows(items: ReadonlyArray<{ subject: CompositeSubject; bars: BasketBar[] }>, o: { scan: SeasonalScanOpts; bar: BarMode; view: CompositeView }): Array<{ id: string; row: SeasonalPatternRow }> {
  const out: Array<{ id: string; row: SeasonalPatternRow }> = [];
  for (const { subject, bars } of items) {
    try { out.push({ id: subject.id ?? subject.name, row: basketSeasonalRow(subject, resampleBars(bars, o.bar), o.scan, o.view) }); } catch { /* skip */ }
  }
  return out;
}
