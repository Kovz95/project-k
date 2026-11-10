// Gap Analysis engine (docs/gap-analysis-plan.md P0) — pure TS, safe in Web
// Workers and the alert worker. Finds every gap in an OHLC series, follows each
// one forward to its fill (or the end of data), snapshots the technical state on
// the bar BEFORE the gap, and aggregates fill rates / thresholds / time-to-fill
// / conditions.
//
// Gap types:
//   open  gap UP at t: open[t] > close[t-1]   fill level = close[t-1]
//                      filled when a bar (the gap bar included) trades ≤ it.
//   full  gap UP at t: low[t]  > high[t-1]    fill level = high[t-1]
//                      filled when a LATER bar's low ≤ it (the gap bar can't).
//   DOWN mirrors both.
//
// Censoring: "filled within h bars" is only decided for gaps with ≥ h bars of
// data after them (or that filled inside h). Time-to-fill is a Kaplan–Meier
// curve, so still-open gaps count as observed-without-fill up to their age.

import { wilderRSI } from "@/lib/rsi";
import { smaSeries } from "@/lib/maEngine";
import { trendTemplateHistory, type TrendFrame } from "@/lib/trendTemplate";

export type GapType = "open" | "full";
export type GapFreq = "hourly" | "daily" | "weekly" | "monthly";
export type GapDir = "up" | "down";
export type GapSizeUnit = "pct" | "atr";

export const GAP_HORIZONS: Record<GapFreq, number[]> = {
  hourly: [1, 3, 7, 35],      // 1h, ~half day, ~1 day, ~1 week
  daily: [1, 5, 20, 60],
  weekly: [1, 4, 13, 26],
  monthly: [1, 3, 6, 12],
};
export const BAR_UNIT: Record<GapFreq, string> = { hourly: "h", daily: "d", weekly: "w", monthly: "mo" };
export const BARS_PER_YEAR: Record<GapFreq, number> = { hourly: 252 * 7, daily: 252, weekly: 52, monthly: 12 };

/** Default size buckets (D5): % edges, and ATR-unit edges. */
export const DEFAULT_PCT_EDGES = [0.5, 1, 2, 3, 5];
export const DEFAULT_ATR_EDGES = [0.25, 0.5, 1, 2];

export interface GapBars {
  freq: GapFreq;
  /** Display key per bar: "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" (ET) for hourly. */
  keys: string[];
  /** Calendar date per bar (ET session date for hourly). */
  dates: string[];
  /** ET hour of bar start (hourly only). */
  hours?: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes?: number[] | null;
  isPair?: boolean;
  /** Sorted YYYY-MM-DD. */
  exDivDates?: string[];
  earningsDates?: string[];
}

export interface GapOpts {
  type: GapType;
  /** Minimum gap size in % (0 = any). */
  minPct: number;
  /** Minimum gap size in ATR(14) units (0 = off). */
  minAtr: number;
  /** Hourly only: "session" = first bar of each session; "every" = any bar. */
  hourlyMode: "session" | "every";
  includeExDiv: boolean;
  horizons: number[];
  /** Only gaps on/after this date are reported (indicators warm up on the full history). */
  fromDate?: string;
  /** Benchmark gap direction per bar key (+1 up, −1 down, 0 flat). */
  bench?: Record<string, number>;
}

/** Technical state on the bar BEFORE the gap (gap-bar facts are labeled). */
export interface GapSnapshot {
  rsi: number | null;
  d20: number | null;   // % above SMA20 (negative = below)
  d50: number | null;
  d200: number | null;
  slope50: number | null; // SMA50 % change over 10 bars
  atrPct: number | null;  // ATR14 as % of close
  atrRank: number | null; // percentile (0–100) of atrPct over the trailing year
  pctB: number | null;    // Bollinger(20,2) %B
  ret5: number | null;
  ret20: number | null;
  fromHigh: number | null; // % below the trailing-year high (≥ 0)
  fromLow: number | null;  // % above the trailing-year low (≥ 0)
  tt: number | null;       // Trend Template C1–C7 count (not hourly)
  thru50: boolean | null;  // the gap jumped across SMA50
  thru200: boolean | null;
  breakout: boolean | null; // gap-bar open beyond the prior 20-bar high (up) / low (down)
  relVol: number | null;   // gap-bar volume ÷ prior 20-bar average (gap bar)
  bench: number | null;    // benchmark gap direction that bar, signed with this gap (+1 same, −1 opposite, 0 flat)
  dow: number | null;      // 1=Mon … 5=Fri (daily)
  hour: number | null;     // ET hour (hourly)
}

export interface GapEvent {
  sym: string;
  i: number;
  key: string;
  date: string;
  dir: GapDir;
  sizePct: number;
  sizeAtr: number | null;
  fillLevel: number;
  /** The gap's near edge on the gap bar (open for open gaps, low/high for full gaps). */
  edge: number;
  gapOpen: number;
  gapClose: number;
  filled: boolean;
  /** 0 = filled on the gap bar itself. */
  barsToFill: number | null;
  fillKey: string | null;
  /** Hourly: the fill came in the same session as the gap. */
  sameSession: boolean | null;
  /** Bars of data after the gap bar. */
  avail: number;
  /** Deepest retracement into the gap, 0–100 (100 = filled). */
  maxFillPct: number;
  /** Furthest move away from the fill, % of the gap-bar open, before the fill (or to the end). */
  maePct: number;
  /** Return from the gap-bar close at each horizon, signed with the gap (+ = continuation). */
  fwd: (number | null)[];
  /** Gap bar closed in the gap's direction (gap bar). */
  closedWith: boolean;
  earnings: boolean;
  exDiv: boolean;
  snap: GapSnapshot;
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** First index with arr[idx] >= x (sorted asc). */
function lowerBound(arr: string[], x: string): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
  return lo;
}
/** Any date in arr within [from, to] (inclusive) — or (from, to] when openLeft. */
function anyDateIn(arr: string[] | undefined, from: string, to: string, openLeft: boolean): boolean {
  if (!arr || !arr.length) return false;
  const k = lowerBound(arr, from);
  for (let j = k; j < arr.length && arr[j] <= to; j++) {
    if (openLeft && arr[j] === from) continue;
    return true;
  }
  return false;
}

/** Wilder ATR on OHLC. out[i] after bar i; null before `period` bars. */
export function atrSeries(h: number[], l: number[], c: number[], period = 14): (number | null)[] {
  const n = c.length;
  const out = new Array<number | null>(n).fill(null);
  if (n <= period) return out;
  const tr = (i: number) => (i === 0 ? h[0] - l[0] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr(i);
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < n; i++) { atr = (atr * (period - 1) + tr(i)) / period; out[i] = atr; }
  return out;
}

/** Benchmark gap direction per bar key (same gap type; |gap| < 0.1% = flat). */
export function benchGapDirs(b: GapBars, type: GapType): Record<string, number> {
  const out: Record<string, number> = {};
  for (let t = 1; t < b.closes.length; t++) {
    let s = 0;
    if (type === "open") {
      const g = b.opens[t] / b.closes[t - 1] - 1;
      if (fin(g) && Math.abs(g) >= 0.001) s = g > 0 ? 1 : -1;
    } else {
      if (b.lows[t] > b.highs[t - 1]) s = 1;
      else if (b.highs[t] < b.lows[t - 1]) s = -1;
    }
    out[b.keys[t]] = s;
  }
  return out;
}

const TT_FRAME: Partial<Record<GapFreq, TrendFrame>> = { daily: "daily", weekly: "weekly", monthly: "monthly" };

/** Every gap in `b`, followed to its fill, with the pre-gap snapshot. */
export function detectGaps(sym: string, b: GapBars, o: GapOpts): GapEvent[] {
  const n = b.closes.length;
  const out: GapEvent[] = [];
  if (n < 3) return out;
  const { opens: O, highs: H, lows: L, closes: C } = b;
  const V = b.volumes && b.volumes.length === n ? b.volumes : null;
  const hourly = b.freq === "hourly";
  const year = BARS_PER_YEAR[b.freq];

  const atr = atrSeries(H, L, C, 14);
  const rsi = wilderRSI(C, 14);
  const s20 = smaSeries(C, 20), s50 = smaSeries(C, 50), s200 = smaSeries(C, 200);
  let tt: (number | null)[] | null = null;
  const frame = TT_FRAME[b.freq];
  if (frame && !b.isPair) {
    try { tt = trendTemplateHistory(C.map((close, i) => ({ time: b.dates[i], close, high: H[i], low: L[i] })), frame); } catch { tt = null; }
  }

  const pct = (a: number | null | undefined, ref: number | null | undefined) => (fin(a) && fin(ref) && ref !== 0 ? (a / ref - 1) * 100 : null);

  const snapshot = (t: number, dir: GapDir, fillLevel: number, edge: number): GapSnapshot => {
    const p = t - 1;
    const c = C[p];
    // Bollinger %B (20, 2σ) on closes.
    let pctB: number | null = null;
    if (p >= 19 && fin(s20[p])) {
      let ss = 0;
      for (let k = p - 19; k <= p; k++) ss += (C[k] - (s20[p] as number)) ** 2;
      const sd = Math.sqrt(ss / 20);
      if (sd > 0) pctB = (c - ((s20[p] as number) - 2 * sd)) / (4 * sd);
    }
    // Trailing-year range and ATR% rank.
    const w0 = Math.max(0, p - year + 1);
    let hi = -Infinity, lo = Infinity;
    for (let k = w0; k <= p; k++) { if (H[k] > hi) hi = H[k]; if (L[k] < lo) lo = L[k]; }
    const enough = p - w0 + 1 >= Math.min(year, 20);
    const atrPct = fin(atr[p]) && c > 0 ? ((atr[p] as number) / c) * 100 : null;
    let atrRank: number | null = null;
    if (atrPct != null && p - w0 >= 20) {
      let below = 0, cnt = 0;
      for (let k = Math.max(w0, 14); k <= p; k++) {
        const a = atr[k];
        if (!fin(a) || !(C[k] > 0)) continue;
        cnt++;
        if ((a / C[k]) * 100 <= atrPct) below++;
      }
      if (cnt >= 20) atrRank = (below / cnt) * 100;
    }
    // Gap jumped across an MA: prior close on one side, gap-bar open on the other.
    const across = (ma: number | null | undefined) => {
      if (!fin(ma)) return null;
      return dir === "up" ? fillLevel <= ma && edge > ma : fillLevel >= ma && edge < ma;
    };
    let breakout: boolean | null = null;
    if (p >= 19) {
      let h20 = -Infinity, l20 = Infinity;
      for (let k = p - 19; k <= p; k++) { if (H[k] > h20) h20 = H[k]; if (L[k] < l20) l20 = L[k]; }
      breakout = dir === "up" ? edge > h20 : edge < l20;
    }
    let relVol: number | null = null;
    if (V && p >= 19) {
      let sv = 0;
      for (let k = p - 19; k <= p; k++) sv += V[k] || 0;
      const avg = sv / 20;
      if (avg > 0 && fin(V[t])) relVol = V[t] / avg;
    }
    const bs = o.bench ? o.bench[b.keys[t]] : undefined;
    let dow: number | null = null;
    if (b.freq === "daily") {
      const d = new Date(b.dates[t] + "T12:00:00Z").getUTCDay();
      dow = d >= 1 && d <= 5 ? d : null;
    }
    return {
      rsi: rsi[p] ?? null,
      d20: pct(c, s20[p]), d50: pct(c, s50[p]), d200: pct(c, s200[p]),
      slope50: p >= 10 ? pct(s50[p], s50[p - 10]) : null,
      atrPct, atrRank, pctB,
      ret5: p >= 5 ? pct(c, C[p - 5]) : null,
      ret20: p >= 20 ? pct(c, C[p - 20]) : null,
      fromHigh: enough && hi > 0 ? (1 - c / hi) * 100 : null,
      fromLow: enough && lo > 0 ? (c / lo - 1) * 100 : null,
      tt: tt ? tt[p] ?? null : null,
      thru50: across(s50[p]), thru200: across(s200[p]),
      breakout, relVol,
      bench: bs === undefined ? null : bs === 0 ? 0 : (bs > 0) === (dir === "up") ? 1 : -1,
      dow,
      hour: hourly && b.hours ? b.hours[t] ?? null : null,
    };
  };

  for (let t = 1; t < n; t++) {
    if (o.fromDate && b.dates[t] < o.fromDate) continue;
    const newSession = b.dates[t] !== b.dates[t - 1];
    if (hourly && o.hourlyMode === "session" && !newSession) continue;
    const pc = C[t - 1], ph = H[t - 1], pl = L[t - 1];
    const hh = H[t], ll = L[t], cc = C[t];
    // Full gaps don't need the open (some workbook series lack it): fall back to the close.
    const op = fin(O[t]) && O[t] > 0 ? O[t] : o.type === "full" ? cc : NaN;
    if (![pc, ph, pl, op, hh, ll, cc].every((v) => fin(v) && v > 0)) continue;

    let dir: GapDir | null = null, fillLevel = 0, edge = 0;
    if (o.type === "open") {
      if (op > pc) { dir = "up"; fillLevel = pc; edge = op; }
      else if (op < pc) { dir = "down"; fillLevel = pc; edge = op; }
    } else {
      if (ll > ph) { dir = "up"; fillLevel = ph; edge = ll; }
      else if (hh < pl) { dir = "down"; fillLevel = pl; edge = hh; }
    }
    if (!dir) continue;
    const sizePct = (Math.abs(edge - fillLevel) / fillLevel) * 100;
    if (sizePct < o.minPct || sizePct <= 0) continue;
    const a = atr[t - 1];
    const sizeAtr = fin(a) && a > 0 ? Math.abs(edge - fillLevel) / a : null;
    if (o.minAtr > 0 && (sizeAtr == null || sizeAtr < o.minAtr)) continue;

    const prevDate = b.dates[t - 1], date = b.dates[t];
    const exDiv = newSession && anyDateIn(b.exDivDates, prevDate, date, true);
    if (exDiv && !o.includeExDiv) continue;
    const earnings = newSession && anyDateIn(b.earningsDates, prevDate, date, false);

    // Follow the gap forward.
    const up = dir === "up";
    const span = Math.abs(edge - fillLevel);
    let filled = false, fillIdx = -1;
    let deepest = edge;              // up: lowest low seen; down: highest high
    let away = op;                   // up: highest high; down: lowest low (before the fill)
    const start = o.type === "open" ? t : t + 1;
    if (o.type === "full") away = up ? Math.max(away, hh) : Math.min(away, ll);
    for (let u = start; u < n; u++) {
      const lu = L[u], hu = H[u];
      if (!fin(lu) || !fin(hu)) continue;
      if (up) {
        if (hu > away) away = hu;
        if (lu < deepest) deepest = lu;
        if (lu <= fillLevel) { filled = true; fillIdx = u; break; }
      } else {
        if (lu < away) away = lu;
        if (hu > deepest) deepest = hu;
        if (hu >= fillLevel) { filled = true; fillIdx = u; break; }
      }
    }
    const maxFillPct = filled ? 100 : span > 0 ? Math.max(0, Math.min(100, (Math.abs(edge - deepest) / span) * 100)) : 0;
    const maePct = up ? (away / op - 1) * 100 : (1 - away / op) * 100;
    const fwd = o.horizons.map((h) => {
      const k = t + h;
      if (k >= n || !(C[k] > 0)) return null;
      const r = (C[k] / cc - 1) * 100;
      return up ? r : -r;
    });

    out.push({
      sym, i: t, key: b.keys[t], date, dir,
      sizePct, sizeAtr, fillLevel, edge, gapOpen: op, gapClose: cc,
      filled,
      barsToFill: filled ? fillIdx - t : null,
      fillKey: filled ? b.keys[fillIdx] : null,
      sameSession: hourly && filled ? b.dates[fillIdx] === date : null,
      avail: n - 1 - t,
      maxFillPct,
      maePct: Math.max(0, maePct),
      fwd,
      closedWith: up ? cc > op : cc < op,
      earnings, exDiv,
      snap: snapshot(t, dir, fillLevel, edge),
    });
  }
  return out;
}

// ─── Aggregation ────────────────────────────────────────────────────────────

/** true/false = filled within h bars or not; null = too recent to know. */
export function fillWithin(e: Pick<GapEvent, "filled" | "barsToFill" | "avail">, h: number): boolean | null {
  if (e.filled && (e.barsToFill as number) <= h) return true;
  if (e.avail >= h) return false;
  return null;
}

export interface RateCell { h: number; rate: number | null; n: number }

export function ratesAt(events: GapEvent[], horizons: number[]): RateCell[] {
  return horizons.map((h) => {
    let yes = 0, n = 0;
    for (const e of events) { const f = fillWithin(e, h); if (f === null) continue; n++; if (f) yes++; }
    return { h, rate: n ? (yes / n) * 100 : null, n };
  });
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface GapSummary {
  n: number;
  filledEver: number;
  everRate: number | null;
  sameBarRate: number | null;
  rates: RateCell[];
  medianBars: number | null;
  open: number;
  avgSize: number | null;
}

export function summarize(events: GapEvent[], horizons: number[]): GapSummary {
  let filled = 0, sameBar = 0;
  const bars: number[] = [];
  for (const e of events) {
    if (e.filled) { filled++; bars.push(e.barsToFill as number); if (e.barsToFill === 0) sameBar++; }
  }
  return {
    n: events.length,
    filledEver: filled,
    everRate: events.length ? (filled / events.length) * 100 : null,
    sameBarRate: events.length ? (sameBar / events.length) * 100 : null,
    rates: ratesAt(events, horizons),
    medianBars: median(bars),
    open: events.length - filled,
    avgSize: mean(events.map((e) => e.sizePct)),
  };
}

/** Kaplan–Meier cumulative fill % for k = 0..maxBars. */
export function survivalCurve(events: GapEvent[], maxBars: number): number[] {
  const K = Math.max(0, Math.floor(maxBars));
  const fills = new Array(K + 1).fill(0);
  const cens = new Array(K + 1).fill(0);
  for (const e of events) {
    const t = e.filled ? (e.barsToFill as number) : e.avail;
    if (t > K) continue;
    if (e.filled) fills[t]++; else cens[t]++;
  }
  let atRisk = events.length, S = 1;
  const out: number[] = [];
  for (let k = 0; k <= K; k++) {
    if (atRisk > 0) S *= 1 - fills[k] / atRisk;
    out.push((1 - S) * 100);
    atRisk -= fills[k] + cens[k];
  }
  return out;
}

export interface Bucket { label: string; lo: number; hi: number }

export function makeBuckets(edges: number[], unit: GapSizeUnit): Bucket[] {
  const e = [...new Set(edges.filter((x) => fin(x) && x > 0))].sort((a, b) => a - b);
  const suf = unit === "pct" ? "%" : "×ATR";
  const out: Bucket[] = [];
  let prev = 0;
  for (const x of e) { out.push({ label: `${fmtEdge(prev)}–${fmtEdge(x)}${suf}`, lo: prev, hi: x }); prev = x; }
  out.push({ label: `${fmtEdge(prev)}${suf}+`, lo: prev, hi: Infinity });
  return out;
}
function fmtEdge(x: number): string { return Number.isInteger(x) ? String(x) : String(+x.toFixed(2)); }

export const sizeOf = (e: GapEvent, unit: GapSizeUnit): number | null => (unit === "pct" ? e.sizePct : e.sizeAtr);

export interface BucketRow {
  label: string;
  dir: GapDir | "all";
  n: number;
  rates: RateCell[];
  everRate: number | null;
  medianBars: number | null;
  avgMaxFill: number | null;
  avgMae: number | null;
  /** Average signed forward return at each horizon (+ = continuation). */
  avgFwd: (number | null)[];
  /** % of gaps reaching 25 / 50 / 75 / 100% of the gap. */
  ladder: [number, number, number, number] | null;
}

export function bucketRow(label: string, dir: GapDir | "all", evs: GapEvent[], horizons: number[]): BucketRow {
  const s = summarize(evs, horizons);
  const lad = (p: number) => (evs.length ? (evs.filter((e) => e.maxFillPct >= p).length / evs.length) * 100 : 0);
  return {
    label, dir, n: evs.length, rates: s.rates, everRate: s.everRate, medianBars: s.medianBars,
    avgMaxFill: mean(evs.map((e) => e.maxFillPct)),
    avgMae: mean(evs.map((e) => e.maePct)),
    avgFwd: horizons.map((_, k) => mean(evs.map((e) => e.fwd[k]).filter(fin))),
    ladder: evs.length ? [lad(25), lad(50), lad(75), lad(100)] : null,
  };
}

export function bucketTable(events: GapEvent[], buckets: Bucket[], unit: GapSizeUnit, horizons: number[], splitDir: boolean): BucketRow[] {
  const rows: BucketRow[] = [];
  const dirs: Array<GapDir | "all"> = splitDir ? ["up", "down"] : ["all"];
  for (const d of dirs) {
    for (const bk of buckets) {
      const evs = events.filter((e) => {
        if (d !== "all" && e.dir !== d) return false;
        const s = sizeOf(e, unit);
        return s != null && s >= bk.lo && s < bk.hi;
      });
      if (evs.length) rows.push(bucketRow(bk.label, d, evs, horizons));
    }
  }
  return rows;
}

export interface ThresholdPoint { x: number; rate: number | null; n: number }

/** Fill rate at horizon h for gaps with size ≥ x, x stepped up to the 95th percentile. */
export function thresholdCurve(events: GapEvent[], unit: GapSizeUnit, h: number, steps = 30): ThresholdPoint[] {
  const pts: Array<{ s: number; f: boolean }> = [];
  for (const e of events) {
    const s = sizeOf(e, unit); const f = fillWithin(e, h);
    if (s == null || f === null) continue;
    pts.push({ s, f });
  }
  if (!pts.length) return [];
  pts.sort((a, b) => b.s - a.s); // descending: prefix = "size ≥ x"
  const asc = pts.map((p) => p.s).sort((a, b) => a - b);
  const top = asc[Math.min(asc.length - 1, Math.floor(asc.length * 0.95))];
  const lo = asc[0];
  const out: ThresholdPoint[] = [];
  let idx = 0, yes = 0;
  const xs: number[] = [];
  for (let k = 0; k <= steps; k++) xs.push(lo + ((top - lo) * k) / steps);
  // Walk thresholds from high to low, extending the prefix.
  for (let k = xs.length - 1; k >= 0; k--) {
    const x = xs[k];
    while (idx < pts.length && pts[idx].s >= x) { if (pts[idx].f) yes++; idx++; }
    out.push({ x, rate: idx ? (yes / idx) * 100 : null, n: idx });
  }
  return out.reverse();
}

export interface TimelineRow { period: string; up: number; down: number; n: number; rate: number | null; eligible: number }

export function timeline(events: GapEvent[], h: number, by: "year" | "month" | "auto" = "auto"): TimelineRow[] {
  if (!events.length) return [];
  let mode = by;
  if (mode === "auto") {
    const ds = events.map((e) => e.date).sort();
    const yrs = (Date.parse(ds[ds.length - 1]) - Date.parse(ds[0])) / (365.25 * 864e5);
    mode = yrs > 3 ? "year" : "month";
  }
  const m = new Map<string, TimelineRow & { yes: number }>();
  for (const e of events) {
    const k = mode === "year" ? e.date.slice(0, 4) : e.date.slice(0, 7);
    let r = m.get(k);
    if (!r) { r = { period: k, up: 0, down: 0, n: 0, rate: null, eligible: 0, yes: 0 }; m.set(k, r); }
    r.n++; if (e.dir === "up") r.up++; else r.down++;
    const f = fillWithin(e, h);
    if (f !== null) { r.eligible++; if (f) r.yes++; }
  }
  return [...m.values()].sort((a, b) => a.period.localeCompare(b.period))
    .map(({ yes, ...r }) => ({ ...r, rate: r.eligible ? (yes / r.eligible) * 100 : null }));
}

// ─── Conditions ─────────────────────────────────────────────────────────────

export interface ConditionDef {
  key: string;
  label: string;
  /** Measured on the gap bar itself rather than the bar before. */
  gapBar?: boolean;
  freqs?: GapFreq[];
  order: string[];
  bucket: (e: GapEvent) => string | null;
}

const band = (v: number | null, edges: number[], labels: string[]): string | null => {
  if (v == null || !Number.isFinite(v)) return null;
  for (let k = 0; k < edges.length; k++) if (v < edges[k]) return labels[k];
  return labels[edges.length];
};
const yesNo = (v: boolean | null) => (v == null ? null : v ? "Yes" : "No");
const aboveBelow = (v: number | null) => (v == null ? null : v >= 0 ? "Above" : "Below");
const DOW = ["", "Mon", "Tue", "Wed", "Thu", "Fri"];

export const GAP_CONDITIONS: ConditionDef[] = [
  { key: "dir", label: "Direction", order: ["Up", "Down"], bucket: (e) => (e.dir === "up" ? "Up" : "Down") },
  { key: "rsi", label: "RSI(14)", order: ["<30", "30–50", "50–70", "≥70"], bucket: (e) => band(e.snap.rsi, [30, 50, 70], ["<30", "30–50", "50–70", "≥70"]) },
  { key: "d20", label: "Price vs SMA20", order: ["Above", "Below"], bucket: (e) => aboveBelow(e.snap.d20) },
  { key: "d50", label: "Price vs SMA50", order: ["Above", "Below"], bucket: (e) => aboveBelow(e.snap.d50) },
  { key: "d200", label: "Price vs SMA200", order: ["Above", "Below"], bucket: (e) => aboveBelow(e.snap.d200) },
  { key: "dist50", label: "Distance from SMA50", order: ["<−5%", "−5–0%", "0–5%", "≥5%"], bucket: (e) => band(e.snap.d50, [-5, 0, 5], ["<−5%", "−5–0%", "0–5%", "≥5%"]) },
  { key: "slope50", label: "SMA50 slope (10 bars)", order: ["Falling", "Flat", "Rising"], bucket: (e) => band(e.snap.slope50, [-0.5, 0.5], ["Falling", "Flat", "Rising"]) },
  { key: "atrRank", label: "Volatility (ATR% rank, 1y)", order: ["Low (<33)", "Mid", "High (≥67)"], bucket: (e) => band(e.snap.atrRank, [33, 67], ["Low (<33)", "Mid", "High (≥67)"]) },
  { key: "pctB", label: "Bollinger %B", order: ["<0", "0–0.5", "0.5–1", ">1"], bucket: (e) => band(e.snap.pctB, [0, 0.5, 1.0000001], ["<0", "0–0.5", "0.5–1", ">1"]) },
  { key: "ret5", label: "Prior 5-bar return", order: ["<−5%", "−5–0%", "0–5%", "≥5%"], bucket: (e) => band(e.snap.ret5, [-5, 0, 5], ["<−5%", "−5–0%", "0–5%", "≥5%"]) },
  { key: "ret20", label: "Prior 20-bar return", order: ["<−10%", "−10–0%", "0–10%", "≥10%"], bucket: (e) => band(e.snap.ret20, [-10, 0, 10], ["<−10%", "−10–0%", "0–10%", "≥10%"]) },
  { key: "fromHigh", label: "Below 1-year high", order: ["<5%", "5–15%", "15–30%", "≥30%"], bucket: (e) => band(e.snap.fromHigh, [5, 15, 30], ["<5%", "5–15%", "15–30%", "≥30%"]) },
  { key: "fromLow", label: "Above 1-year low", order: ["<5%", "5–15%", "15–30%", "≥30%"], bucket: (e) => band(e.snap.fromLow, [5, 15, 30], ["<5%", "5–15%", "15–30%", "≥30%"]) },
  { key: "tt", label: "Trend Template (C1–C7 passing)", freqs: ["daily", "weekly", "monthly"], order: ["0–2", "3–5", "6", "7 (all)"], bucket: (e) => band(e.snap.tt, [3, 6, 7], ["0–2", "3–5", "6", "7 (all)"]) },
  { key: "thru50", label: "Gap jumped across SMA50", order: ["Yes", "No"], bucket: (e) => yesNo(e.snap.thru50) },
  { key: "thru200", label: "Gap jumped across SMA200", order: ["Yes", "No"], bucket: (e) => yesNo(e.snap.thru200) },
  { key: "breakout", label: "Opened beyond 20-bar high/low", order: ["Yes", "No"], bucket: (e) => yesNo(e.snap.breakout) },
  { key: "relVol", label: "Gap-bar relative volume", gapBar: true, order: ["<1×", "1–2×", "≥2×"], bucket: (e) => band(e.snap.relVol, [1, 2], ["<1×", "1–2×", "≥2×"]) },
  { key: "closedWith", label: "Gap bar closed with the gap", gapBar: true, order: ["Yes", "No"], bucket: (e) => (e.closedWith ? "Yes" : "No") },
  { key: "earnings", label: "Earnings gap", order: ["Yes", "No"], bucket: (e) => (e.earnings ? "Yes" : "No") },
  { key: "bench", label: "Benchmark gapped", order: ["Same way", "Flat", "Opposite"], bucket: (e) => (e.snap.bench == null ? null : e.snap.bench > 0 ? "Same way" : e.snap.bench < 0 ? "Opposite" : "Flat") },
  { key: "dow", label: "Day of week", freqs: ["daily"], order: DOW.slice(1), bucket: (e) => (e.snap.dow ? DOW[e.snap.dow] : null) },
  { key: "hour", label: "Hour of day (ET)", freqs: ["hourly"], order: ["9", "10", "11", "12", "13", "14", "15"], bucket: (e) => (e.snap.hour == null ? null : String(e.snap.hour)) },
];

export interface ConditionRow { bucket: string; n: number; rate: number | null; lift: number | null; medianBars: number | null; total: number }
export interface ConditionResult { def: ConditionDef; rows: ConditionRow[] }

/** Each condition bucket's fill rate within h bars vs the baseline of all decided gaps. */
export function analyzeConditions(events: GapEvent[], h: number, freq: GapFreq): { baseline: number | null; baseN: number; results: ConditionResult[] } {
  const base = ratesAt(events, [h])[0];
  const results: ConditionResult[] = [];
  for (const def of GAP_CONDITIONS) {
    if (def.freqs && !def.freqs.includes(freq)) continue;
    const m = new Map<string, { n: number; yes: number; total: number; bars: number[] }>();
    for (const e of events) {
      const k = def.bucket(e);
      if (k == null) continue;
      let r = m.get(k);
      if (!r) { r = { n: 0, yes: 0, total: 0, bars: [] }; m.set(k, r); }
      r.total++;
      if (e.filled) r.bars.push(e.barsToFill as number);
      const f = fillWithin(e, h);
      if (f === null) continue;
      r.n++; if (f) r.yes++;
    }
    if (!m.size) continue;
    const keys = [...def.order.filter((k) => m.has(k)), ...[...m.keys()].filter((k) => !def.order.includes(k))];
    const rows = keys.map((k) => {
      const r = m.get(k)!;
      const rate = r.n ? (r.yes / r.n) * 100 : null;
      return { bucket: k, n: r.n, total: r.total, rate, lift: rate != null && base.rate != null ? rate - base.rate : null, medianBars: median(r.bars) };
    });
    // A condition with one populated bucket says nothing.
    if (rows.length < 2) continue;
    results.push({ def, rows });
  }
  return { baseline: base.rate, baseN: base.n, results };
}

// ─── By name / open gaps ────────────────────────────────────────────────────

export interface NameMeta { sym: string; name: string; lastClose: number; lastKey: string; bars: number; firstDate: string }

export interface NameRow {
  sym: string;
  name: string;
  n: number;
  up: number;
  down: number;
  rates: RateCell[];
  everRate: number | null;
  medianBars: number | null;
  openNow: number;
  /** Nearest open gap's fill level as % from the last close (signed: + = above price). */
  nearestPct: number | null;
  avgSize: number | null;
}

export function byName(events: GapEvent[], metas: NameMeta[], horizons: number[]): NameRow[] {
  const groups = new Map<string, GapEvent[]>();
  for (const e of events) { let g = groups.get(e.sym); if (!g) { g = []; groups.set(e.sym, g); } g.push(e); }
  const out: NameRow[] = [];
  for (const m of metas) {
    const evs = groups.get(m.sym) ?? [];
    const s = summarize(evs, horizons);
    let nearest: number | null = null;
    for (const e of evs) {
      if (e.filled || !(m.lastClose > 0)) continue;
      const p = (e.fillLevel / m.lastClose - 1) * 100;
      if (nearest == null || Math.abs(p) < Math.abs(nearest)) nearest = p;
    }
    out.push({
      sym: m.sym, name: m.name, n: evs.length,
      up: evs.filter((e) => e.dir === "up").length, down: evs.filter((e) => e.dir === "down").length,
      rates: s.rates, everRate: s.everRate, medianBars: s.medianBars, openNow: s.open,
      nearestPct: nearest, avgSize: s.avgSize,
    });
  }
  return out;
}

export interface FillOdds { n: number; rate: number | null; everRate: number | null; medianBars: number | null; bucket: string; h: number }

/** Historical odds for a gap of this direction and size, from the same name's past gaps. */
export function fillOdds(history: GapEvent[], dir: GapDir, sizePct: number, edges: number[], h: number, beforeDate?: string): FillOdds | null {
  const bks = makeBuckets(edges, "pct");
  const bk = bks.find((b) => sizePct >= b.lo && sizePct < b.hi);
  if (!bk) return null;
  const evs = history.filter((e) => e.dir === dir && e.sizePct >= bk.lo && e.sizePct < bk.hi && (!beforeDate || e.date < beforeDate));
  if (!evs.length) return { n: 0, rate: null, everRate: null, medianBars: null, bucket: bk.label, h };
  const s = summarize(evs, [h]);
  return { n: evs.length, rate: s.rates[0].rate, everRate: s.everRate, medianBars: s.medianBars, bucket: bk.label, h };
}
