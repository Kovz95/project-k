// ─────────────────────────────────────────────────────────────────────────
// Indicator Response — "is price responding to this indicator move the way it
// did the last times this stock's indicator made a comparable move?"
//
// TypeScript port of Stock-market-alert-app/indicator/response_analog.go
// (keep the two in sync; verify-response-analog-engine.mts cross-checks).
//
// No overbought/oversold levels and no fixed window. The input indicator's own
// reversals define "legs":
//  1. A causal zigzag runs over the input. A leg runs from one confirmed pivot
//     to the next; a pivot is confirmed once the series retraces `reversal`
//     from the leg's extreme. The leg in progress at bar i runs from the last
//     confirmed pivot to bar i.
//  2. Analogs are completed legs in the same direction, within the last
//     `history` bars, whose total size reached ≥ (1 − tol) × the current leg's
//     size so far (M). For each analog, price's move is sampled at the FIRST
//     bar where that leg had covered M — like-for-like with the leg in progress.
//  3. The current price move (pivot → now) is ranked against the analog set.
//
// All price moves are percent and signed in the leg's direction: positive =
// price followed the indicator, negative = it went the other way.
//
// Causal: at bar i only pivots confirmed on or before i are used, so nothing
// repaints. The one whole-series quantity is the auto reversal threshold (a
// scale, not a signal); pass an explicit `reversal` to remove even that.
// ─────────────────────────────────────────────────────────────────────────

import type { OhlcBar } from "./indicators";
import { computeCCI, computeSlowStochastic, computeWilliamsR } from "./indicators";
import { wilderRSI } from "./rsi";
import { harsiCompute } from "./harsi";

export type Series = (number | null)[];

export interface ResponseAnalogParams {
  /** Lookback (bars) for analog legs. */
  history: number;
  /** Leg-reversal threshold in indicator units; ≤ 0 = auto (reversalMult × std-dev of input). */
  reversal: number;
  reversalMult?: number;
  /** An analog must have reached (1 − tol) × the current leg size. */
  tol?: number;
  /** pctile / ratio are null below this many analogs. */
  minAnalogs?: number;
}

export interface ResponseAnalogOut {
  /** Percentile rank (0..100) of the current price response among analogs. */
  pctile: Series;
  /** Current response ÷ median analog response (null when median ≤ 0). */
  ratio: Series;
  /** Price % from the leg's pivot to now, signed in the leg's direction. */
  pricePct: Series;
  /** Size of the current leg so far (indicator units, ≥ 0). */
  legMove: Series;
  /** Bars since the current leg's pivot. */
  legBars: Series;
  /** +1 up-leg, −1 down-leg. */
  legDir: Series;
  /** Number of analogs behind the comparison. */
  analogs: Series;
  /** Reversal threshold actually used. */
  reversal: number;
}

export interface AnalogLegDetail {
  start: number;
  end: number;
  /** Bar where this leg had covered the current leg's distance. */
  sample: number;
  /** Full size of the leg (indicator units). */
  indMove: number;
  /** Price % start → sample, signed in the leg's direction. */
  respPct: number;
  /** Price % start → end, signed in the leg's direction. */
  fullPct: number;
}

export interface ResponseAnalogDetail {
  bar: number;
  reversal: number;
  history: number;
  minAnalogs: number;
  /** +1 / −1; 0 when no leg is established yet. */
  dir: number;
  legStart: number;
  move: number | null;
  bars: number;
  pricePct: number | null;
  pctile: number | null;
  ratio: number | null;
  median: number | null;
  analogs: AnalogLegDetail[];
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Minimum valid bars inside the trailing window before the auto reversal
 *  threshold counts as warmed up (mirrors Go's autoReversalMinBars). */
export const AUTO_REVERSAL_MIN_BARS = 30;

/** Per-bar population std-dev of the non-null entries of x over the trailing
 *  `window` bars ending at that bar; null until minCount valid entries. Causal. */
function trailingStdDev(x: Series, window: number, minCount: number): Series {
  const n = x.length;
  const out: Series = new Array<number | null>(n).fill(null);
  const w = Math.max(1, Math.floor(window));
  let sum = 0, sumSq = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    if (isNum(v)) { sum += v; sumSq += v * v; cnt++; }
    const j = i - w;
    if (j >= 0) { const u = x[j]; if (isNum(u)) { sum -= u; sumSq -= u * u; cnt--; } }
    if (cnt >= minCount && cnt >= 2) {
      const mean = sum / cnt;
      out[i] = Math.sqrt(Math.max(0, sumSq / cnt - mean * mean));
    }
  }
  return out;
}

function median(sorted: number[]): number {
  const m = sorted.length;
  return m % 2 === 1 ? sorted[(m - 1) / 2] : (sorted[m / 2 - 1] + sorted[m / 2]) / 2;
}

type Leg = { start: number; end: number; dir: 1 | -1 };

function run(
  x: Series,
  closes: number[],
  p: ResponseAnalogParams,
  detailAt: number,
): { out: ResponseAnalogOut; detail: ResponseAnalogDetail | null } {
  const n = closes.length;
  const nulls = (): Series => new Array<number | null>(n).fill(null);
  const out: ResponseAnalogOut = {
    pctile: nulls(), ratio: nulls(), pricePct: nulls(), legMove: nulls(),
    legBars: nulls(), legDir: nulls(), analogs: nulls(), reversal: 0,
  };
  if (x.length !== n || n === 0) return { out, detail: null };

  const history = Math.max(1, Math.floor(p.history || 500));
  const tol = Math.min(0.95, Math.max(0, p.tol ?? 0.2));
  const minAnalogs = Math.max(1, Math.floor(p.minAnalogs ?? 3));
  // Leg-reversal threshold per bar: an explicit `reversal` is a constant; auto
  // (reversal <= 0) is reversalMult × the trailing-`history`-bar std-dev of the
  // input ending at bar i — causal (no repaint) and the same on every surface
  // once ≥ history bars are loaded. Mirrors the Go engine.
  const fixed = p.reversal;
  let thr: Series | null = null;
  if (!(fixed > 0)) {
    const mult = p.reversalMult && p.reversalMult > 0 ? p.reversalMult : 1;
    thr = trailingStdDev(x, history, AUTO_REVERSAL_MIN_BARS).map((v) => (v == null ? null : v * mult));
  }
  const rev = (i: number): number | null => (thr ? thr[i] : fixed);
  out.reversal = rev(n - 1) ?? 0;

  const detail: ResponseAnalogDetail | null =
    detailAt >= 0 && detailAt < n
      ? { bar: detailAt, reversal: rev(detailAt) ?? 0, history, minAnalogs, dir: 0, legStart: -1, move: null, bars: 0, pricePct: null, pctile: null, ratio: null, median: null, analogs: [] }
      : null;

  const valid = (i: number) => isNum(x[i]) && Number.isFinite(closes[i]) && closes[i] > 0;

  let dir: 0 | 1 | -1 = 0;
  let pivotIdx = -1, extIdx = -1, extVal = 0;
  let maxIdx = -1, minIdx = -1;
  const legs: Leg[] = [];
  const resp: number[] = [];

  for (let i = 0; i < n; i++) {
    if (!valid(i)) continue;
    const reversal = rev(i);
    if (reversal == null || !(reversal > 0)) continue; // auto threshold not warmed up yet
    const v = x[i] as number;

    if (dir === 0) {
      if (maxIdx < 0 || v >= (x[maxIdx] as number)) maxIdx = i;
      if (minIdx < 0 || v <= (x[minIdx] as number)) minIdx = i;
      if ((x[maxIdx] as number) - (x[minIdx] as number) >= reversal) {
        if (maxIdx > minIdx) { dir = 1; pivotIdx = minIdx; extIdx = maxIdx; }
        else { dir = -1; pivotIdx = maxIdx; extIdx = minIdx; }
        extVal = x[extIdx] as number;
      }
    } else if (dir === 1) {
      if (v > extVal) { extVal = v; extIdx = i; }
      else if (extVal - v >= reversal) {
        legs.push({ start: pivotIdx, end: extIdx, dir: 1 });
        dir = -1; pivotIdx = extIdx; extIdx = i; extVal = v;
      }
    } else {
      if (v < extVal) { extVal = v; extIdx = i; }
      else if (v - extVal >= reversal) {
        legs.push({ start: pivotIdx, end: extIdx, dir: -1 });
        dir = 1; pivotIdx = extIdx; extIdx = i; extVal = v;
      }
    }
    if (dir === 0 || pivotIdx < 0 || !valid(pivotIdx)) continue;

    const fd = dir;
    const move = (v - (x[pivotIdx] as number)) * fd;
    out.legDir[i] = fd;
    out.legBars[i] = i - pivotIdx;
    const wantDetail = detail !== null && i === detailAt;
    if (wantDetail) { detail!.dir = dir; detail!.legStart = pivotIdx; detail!.bars = i - pivotIdx; }
    if (move <= 0) continue;
    out.legMove[i] = move;
    const cur = (closes[i] / closes[pivotIdx] - 1) * 100 * fd;
    out.pricePct[i] = cur;
    if (wantDetail) { detail!.move = move; detail!.pricePct = cur; }

    resp.length = 0;
    const minStart = i - history;
    const need = move * (1 - tol);
    for (const lg of legs) {
      if (lg.dir !== dir || lg.start < minStart || lg.end > pivotIdx) continue;
      if (!valid(lg.start) || !valid(lg.end)) continue;
      const total = ((x[lg.end] as number) - (x[lg.start] as number)) * fd;
      if (total < need) continue;
      let k = lg.end;
      for (let j = lg.start + 1; j <= lg.end; j++) {
        if (valid(j) && ((x[j] as number) - (x[lg.start] as number)) * fd >= move) { k = j; break; }
      }
      const r = (closes[k] / closes[lg.start] - 1) * 100 * fd;
      resp.push(r);
      if (wantDetail) {
        detail!.analogs.push({
          start: lg.start, end: lg.end, sample: k, indMove: total, respPct: r,
          fullPct: (closes[lg.end] / closes[lg.start] - 1) * 100 * fd,
        });
      }
    }
    out.analogs[i] = resp.length;
    if (wantDetail && resp.length > 0) detail!.median = median([...resp].sort((a, b) => a - b));
    if (resp.length < minAnalogs) continue;

    const sorted = [...resp].sort((a, b) => a - b);
    let below = 0, ties = 0;
    for (const r of sorted) { if (r < cur) below++; else if (r === cur) ties++; }
    const pct = ((below + 0.5 * ties) / sorted.length) * 100;
    out.pctile[i] = pct;
    const med = median(sorted);
    if (med > 0) out.ratio[i] = cur / med;
    if (wantDetail) { detail!.pctile = pct; detail!.ratio = out.ratio[i]; }
  }
  return { out, detail };
}

/** Full-length series outputs (the chart indicator / screener path). */
export function computeResponseAnalog(input: Series, closes: number[], p: ResponseAnalogParams): ResponseAnalogOut {
  return run(input, closes, p, -1).out;
}

/** The comparison behind bar `at` (negative = last bar): current leg + analogs. */
export function responseAnalogDetailAt(input: Series, closes: number[], p: ResponseAnalogParams, at = -1): ResponseAnalogDetail | null {
  const n = closes.length;
  if (n === 0) return null;
  const idx = at < 0 || at >= n ? n - 1 : at;
  return run(input, closes, p, idx).detail;
}

// ─── Input sources ──────────────────────────────────────────────────────────
// The `source` param of the chart indicator / screener signal is numeric (the
// registry's `options` params are), so the mapping lives here.

export const RESPONSE_SOURCES: { value: number; label: string; short: string }[] = [
  { value: 0, label: "RSI (centred, −50..50)", short: "RSI" },
  { value: 1, label: "HARSI RSI (HA close)", short: "HARSI" },
  { value: 2, label: "HARSI %K", short: "HARSI %K" },
  { value: 3, label: "Slow Stoch %K", short: "Stoch %K" },
  { value: 4, label: "Williams %R", short: "%R" },
  { value: 5, label: "CCI", short: "CCI" },
  { value: 6, label: "Close", short: "Close" },
];

export function responseSourceLabel(source: number, period: number): string {
  const s = RESPONSE_SOURCES.find((r) => r.value === source) ?? RESPONSE_SOURCES[0];
  return s.value === 6 ? s.short : `${s.short} ${period}`;
}

function alignByTime(bars: OhlcBar[], pts: { time: string; value: number }[]): Series {
  const idx = new Map<string, number>();
  bars.forEach((b, i) => idx.set(String(b.time), i));
  const out: Series = new Array<number | null>(bars.length).fill(null);
  for (const p of pts) {
    const i = idx.get(String(p.time));
    if (i !== undefined && Number.isFinite(p.value)) out[i] = p.value;
  }
  return out;
}

/** Resolve the input indicator series (aligned to `bars`) for a source id. */
export function resolveResponseInput(bars: OhlcBar[], source: number, period: number): Series {
  const closes = bars.map((b) => b.close);
  const per = Math.max(2, Math.floor(period || 14));
  switch (source) {
    case 1:
    case 2: {
      const h = harsiCompute(closes, bars.map((b) => b.high), bars.map((b) => b.low), { rsiLength: per, stochLength: per });
      const s = source === 1 ? h.rsi : h.stochK;
      return closes.map((_, i) => (isNum(s[i]) ? (s[i] as number) : null));
    }
    case 3:
      return alignByTime(bars, computeSlowStochastic(bars, per, 3, 3).k);
    case 4:
      return alignByTime(bars, computeWilliamsR(bars, per));
    case 5:
      return alignByTime(bars, computeCCI(bars, per));
    case 6:
      return closes.map((c) => (Number.isFinite(c) ? c : null));
    case 0:
    default:
      return wilderRSI(closes, per).map((v) => (isNum(v) ? v - 50 : null));
  }
}

/** One-call convenience: resolve the input and run the engine on `bars`. */
export function computeResponseAnalogOnBars(bars: OhlcBar[], source: number, period: number, p: ResponseAnalogParams): ResponseAnalogOut {
  return computeResponseAnalog(resolveResponseInput(bars, source, period), bars.map((b) => b.close), p);
}
