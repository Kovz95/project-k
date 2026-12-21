// Long/Short Book › Matrix › Charts (docs/long-short-candidates-plan.md §3.1): every long ÷ every short as a ratio
// chart, judged by Pair Rank's judge, plus the whole long leg ÷ the whole short leg.
//
// - The charts are price ratios (the closes Charts draws), on one axis: the union of the book names' bar dates.
// - A cell's call comes from lib/pairRank's scorePairChunk on a longs × shorts tile (`crossAt`), so a pair gets the
//   verdict Pair Rank gives it. Up = the judge prefers the long with at least its confidence floor and neutral band
//   (Pair Rank's "decided"), down = it prefers the short, anything else unclear. Unclear never counts as a pass.
// - The long leg and the short leg are each the weighted average of their names' daily price returns (as
//   lib/bookCorr's legReturns, on this axis), compounded; their ratio is judged the same way.
// - The shape readings (R² of the ratio's trend, distance below its high) are the engine's reg_r2 and drawdown,
//   through the door.
//
// No DOM: scorePairChunk runs here, in Pair Rank's worker, or under tsx (scripts/book-ratios.test.ts). Indicators are
// the engine's, so whichever thread scores must have it on.
import { JUDGE_PRESETS, minBarsForFreq, scorePairChunk, type ChunkPayload, type ChunkResult, type JudgeSpec } from "./pairRank";
import { engineBatchCloses } from "./engine";
import { chartsOnEngine } from "./engine/charts";

export type RatioTf = "daily" | "weekly" | "both";
export type RatioCall = "up" | "down" | "unclear";

/** A book name's prices: epoch days ascending, price closes aligned (NaN or ≤ 0 = no bar). */
export interface RatioLegInput {
  label: string;
  days: ArrayLike<number>;
  closes: ArrayLike<number>;
}

/** The shared axis: ISO dates, and per name the log close on each (NaN = no bar). */
export interface RatioPanel {
  dates: string[];
  labels: string[];
  series: Float64Array[];
}

const DAY_MS = 86_400_000;
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Bars a pair needs before it gets a call (Pair Rank's default floor, in trading days). */
export const RATIO_MIN_BARS = 126;
/** Bars a cell's small chart shows (6 months of daily bars). */
export const SPARK_BARS = 126;
/** Bars the long leg ÷ short leg chart shows (a year of daily bars). */
export const LEG_BARS = 252;
/** Trading days of history the judges read: 12-month momentum over a 12-month σ, the 200-day average and its slope,
 *  with room for the weekly charts. The Book loads its names from this far back. */
export const RATIO_HISTORY_DAYS = 780;
export const DEFAULT_PASS = 0.8;

export function ratioPanel(legs: RatioLegInput[], endDay?: number): RatioPanel {
  const end = endDay !== undefined && Number.isFinite(endDay) ? endDay : Infinity;
  const uniq: RatioLegInput[] = [];
  const named = new Set<string>();
  for (const l of legs) {
    if (!l || !l.label || named.has(l.label)) continue;
    named.add(l.label);
    uniq.push(l);
  }
  const seen = new Set<number>();
  for (const l of uniq) for (let i = 0; i < l.days.length; i++) if (l.closes[i] > 0 && l.days[i] <= end) seen.add(l.days[i]);
  const days = [...seen].sort((a, b) => a - b);
  const at = new Map(days.map((d, i) => [d, i] as const));
  const series = uniq.map((l) => {
    const a = new Float64Array(days.length).fill(NaN);
    for (let i = 0; i < l.days.length; i++) {
      const v = l.closes[i];
      const t = at.get(l.days[i]);
      if (t !== undefined && v > 0) a[t] = Math.log(v);
    }
    return a;
  });
  return { dates: days.map(isoOf), labels: uniq.map((l) => l.label), series };
}

// ── The judge ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RatioJudge {
  id: string;
  label: string;
  question: string;
  specs: JudgeSpec[];
  /** Pair Rank's neutral band and confidence floor for a decided call. */
  tau: number;
  confMin: number;
}

/** Pair Rank's presets that read the price ratio itself (Relative value reads valuation multiples). */
export const RATIO_JUDGES: RatioJudge[] = JUDGE_PRESETS
  .filter((p) => p.basis === "close" && p.specs.every((s) => !s.series))
  .map((p) => ({ id: p.id, label: p.label, question: p.question, specs: p.specs, tau: p.tau, confMin: p.confMin }));
export const DEFAULT_RATIO_JUDGE = "trend";

export function ratioJudge(id: string | undefined): RatioJudge {
  return RATIO_JUDGES.find((j) => j.id === id) ?? RATIO_JUDGES.find((j) => j.id === DEFAULT_RATIO_JUDGE) ?? RATIO_JUDGES[0];
}

/** Enough shared bars for the judge on this timeframe (Pair Rank's floor, counted in that timeframe's bars). */
export function minBarsOk(bars: number, freq: "daily" | "weekly"): boolean {
  return bars >= minBarsForFreq(RATIO_MIN_BARS, freq);
}

/** Pair Rank's "decided": confidence at least the floor and the score outside the neutral band. */
export function callOf(s: number, conf: number, tau: number, confMin: number): RatioCall {
  if (!(conf >= confMin)) return "unclear";
  if (s >= tau) return "up";
  if (s <= -tau) return "down";
  return "unclear";
}

/** Up on daily and weekly: both must agree. */
export function bothCall(daily: RatioCall, weekly: RatioCall): RatioCall {
  return daily === weekly ? daily : "unclear";
}

/** Every long ÷ every short in one Pair Rank tile: the long block first, then the short block (`crossAt`); pair p is
 *  long ⌊p ÷ S⌋ over short p mod S. Null when a side is empty. */
export function tilePayload(panel: RatioPanel, longs: string[], shorts: string[], judge: RatioJudge, freq: "daily" | "weekly", today: string): ChunkPayload | null {
  if (!longs.length || !shorts.length) return null;
  const idx = new Map(panel.labels.map((l, i) => [l, i] as const));
  const pick = (l: string) => {
    const i = idx.get(l);
    if (i === undefined) throw new Error(`no prices for ${l}`);
    return panel.series[i];
  };
  return {
    dates: panel.dates,
    series: [...longs.map(pick), ...shorts.map(pick)],
    specs: judge.specs,
    start: 0,
    end: longs.length * shorts.length,
    n: longs.length + shorts.length,
    crossAt: longs.length,
    minBars: RATIO_MIN_BARS,
    freq,
    today,
    partial: false,
  };
}

/** The tile, scored here (the inline path; the page sends the same payload to Pair Rank's worker first). */
export function scoreTile(payload: ChunkPayload): ChunkResult {
  return scorePairChunk(payload);
}

// ── Legs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LegMember { label: string; weight: number }

/**
 * One side of the book as a log index on the panel's axis: each bar, the weighted average of its names' simple price
 * returns, each from the name's own previous bar, compounded. A bar where names holding less than `minCover` of the
 * side's weight have a return (a holiday in their market) is NaN and the index carries over it. The index starts at 0
 * on the first bar where names holding `minCover` of the weight have a price.
 */
export function legLogIndex(panel: RatioPanel, members: LegMember[], minCover = 0.5): Float64Array {
  const rows: { x: Float64Array; w: number }[] = [];
  for (const m of members) {
    const i = panel.labels.indexOf(m.label);
    if (i >= 0 && m.weight > 0) rows.push({ x: panel.series[i], w: m.weight });
  }
  const T = panel.dates.length;
  const out = new Float64Array(T).fill(NaN);
  if (!rows.length) return out;
  const total = rows.reduce((a, r) => a + r.w, 0);
  const prev = new Float64Array(rows.length).fill(NaN);
  let level = NaN;
  for (let t = 0; t < T; t++) {
    let present = 0, sw = 0, sr = 0;
    for (let k = 0; k < rows.length; k++) {
      const v = rows[k].x[t];
      if (v !== v) continue;
      present += rows[k].w;
      const p = prev[k];
      if (p === p) { sw += rows[k].w; sr += rows[k].w * Math.expm1(v - p); }
      prev[k] = v;
    }
    if (level !== level) {
      if (present >= minCover * total) { level = 0; out[t] = 0; }
      continue;
    }
    if (sw > 0 && sw >= minCover * total) {
      level += Math.log1p(sr / sw);
      out[t] = level;
    }
  }
  return out;
}

/** The long leg ÷ the short leg as one Pair Rank pair (series 0 over series 1). */
export function legPayload(dates: string[], longLeg: Float64Array, shortLeg: Float64Array, judge: RatioJudge, freq: "daily" | "weekly", today: string): ChunkPayload {
  return { dates, series: [longLeg, shortLeg], specs: judge.specs, start: 0, end: 1, n: 2, minBars: RATIO_MIN_BARS, freq, today, partial: false };
}

// ── Charts and their shape ───────────────────────────────────────────────────────────────────────────────────────

/** The last `bars` bars both series have, as the ratio a ÷ b rebased to 1 at the first of them, with their dates. */
export function sparkOf(a: Float64Array, b: Float64Array, dates: string[], bars: number): { dates: string[]; values: Float64Array } {
  const xs: number[] = [];
  const ds: string[] = [];
  for (let t = a.length - 1; t >= 0 && xs.length < bars; t--) {
    const u = a[t], v = b[t];
    if (u === u && v === v) { xs.push(u - v); ds.push(dates[t]); }
  }
  xs.reverse();
  ds.reverse();
  const values = new Float64Array(xs.length);
  for (let k = 0; k < xs.length; k++) values[k] = Math.exp(xs[k] - xs[0]);
  return { dates: ds, values };
}

export interface ShapeRead {
  /** The ratio's change over the chart (last ÷ first − 1). */
  chg: number;
  /** R² of the straight-line trend of the log ratio over the chart (engine reg_r2); NaN on a short chart. */
  r2: number;
  /** % below the chart's highest point (engine drawdown, ≤ 0); NaN on a short chart. */
  offHigh: number;
}

/** Shape readings for charts of `bars` points each. A shorter chart gets only its change. Without the engine in this
 *  thread R² and the distance below the high are NaN. */
export function shapeReads(charts: Float64Array[], bars: number): ShapeRead[] {
  const out: ShapeRead[] = charts.map((c) => ({ chg: c.length > 1 ? c[c.length - 1] / c[0] - 1 : NaN, r2: NaN, offHigh: NaN }));
  const full = charts.map((c, i) => ({ c, i })).filter((x) => x.c.length === bars && bars >= 3);
  if (!full.length || !chartsOnEngine()) return out;
  const last = (line: Float64Array | undefined) => (line && line.length ? line[line.length - 1] : NaN);
  try {
    const r2 = engineBatchCloses(`reg_r2(${bars})`, full.map((x) => x.c), () => {});
    const dd = engineBatchCloses(`drawdown(${bars})`, full.map((x) => x.c), () => {});
    full.forEach((x, k) => {
      out[x.i].r2 = last(r2[k]);
      out[x.i].offHigh = last(dd[k]);
    });
  } catch {
    // The engine refused (it isn't started here): the change alone.
  }
  return out;
}

// ── The grid ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RatioCell {
  long: string;
  short: string;
  call: RatioCall;
  /** Each timeframe's own call, when both were judged. */
  daily?: RatioCall;
  weekly?: RatioCall;
  /** The judge's score (+ = the long) and confidence, on the call's timeframe (daily when both). */
  s: number;
  conf: number;
  why: string;
  /** Bars the pair shares on the judged timeframe. */
  bars: number;
  /** Too few shared bars for the judge (under Pair Rank's floor on that timeframe): unclear for want of history. */
  thin: boolean;
}

/** Cells from the scored tiles, row-major (longs × shorts). `daily` is required for daily and both, `weekly` for weekly
 *  and both. */
export function cellsOf(longs: string[], shorts: string[], judge: RatioJudge, tf: RatioTf, daily: ChunkResult | null, weekly: ChunkResult | null): RatioCell[] {
  const S = shorts.length;
  const cells: RatioCell[] = [];
  for (let i = 0; i < longs.length; i++) {
    for (let j = 0; j < S; j++) {
      const p = i * S + j;
      const read = (r: ChunkResult | null, freq: "daily" | "weekly") => {
        if (!r) return null;
        const thin = !minBarsOk(r.bars[p], freq);
        return { call: thin ? ("unclear" as RatioCall) : callOf(r.s[p], r.conf[p], judge.tau, judge.confMin), s: r.s[p], conf: r.conf[p], why: r.whys[p] ?? "", bars: r.bars[p], thin };
      };
      const d = tf === "weekly" ? null : read(daily, "daily");
      const w = tf === "daily" ? null : read(weekly, "weekly");
      const main = (tf === "weekly" ? w : d) ?? { call: "unclear" as RatioCall, s: 0, conf: 0, why: "", bars: 0, thin: true };
      cells.push({
        long: longs[i],
        short: shorts[j],
        call: tf === "both" ? bothCall(d?.call ?? "unclear", w?.call ?? "unclear") : main.call,
        ...(tf === "both" ? { daily: d?.call ?? "unclear", weekly: w?.call ?? "unclear" } : {}),
        s: main.s,
        conf: main.conf,
        why: tf === "both" ? `Daily:\n${d?.why ?? ""}\nWeekly:\n${w?.why ?? ""}` : main.why,
        bars: main.bars,
        thin: tf === "both" ? !!(d?.thin || w?.thin) : main.thin,
      });
    }
  }
  return cells;
}

export interface Tally {
  /** Charts going up (the long beating the short). */
  up: number;
  down: number;
  /** Charts judged, unclear included. */
  n: number;
}

/** Per long (its row), per short (its column) and overall: how many charts go up. */
export function tallies(cells: RatioCell[], longs: string[], shorts: string[]): { rows: Tally[]; cols: Tally[]; all: Tally } {
  const blank = (): Tally => ({ up: 0, down: 0, n: 0 });
  const rows = longs.map(blank), cols = shorts.map(blank), all = blank();
  const S = shorts.length;
  cells.forEach((c, p) => {
    const i = Math.floor(p / S), j = p % S;
    for (const t of [rows[i], cols[j], all]) {
      t.n++;
      if (c.call === "up") t.up++;
      else if (c.call === "down") t.down++;
    }
  });
  return { rows, cols, all };
}

/** At least `threshold` of the charts go up (8 of 10 at 0.8; 9 of 11). */
export function passes(t: Tally, threshold: number): boolean {
  return t.n > 0 && t.up >= Math.ceil(threshold * t.n - 1e-9);
}
