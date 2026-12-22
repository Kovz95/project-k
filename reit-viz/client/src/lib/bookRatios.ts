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
// The whole book against itself (plan §12): every name ÷ every other, ordered as Daily Ranks orders a "My Book" list
// (lib/dailyRank's rankGroup on these verdicts), each name marked "against you" by Daily Ranks' rule
// (lib/dailyPlaces' sidesWith), and the size Daily Ranks' rule gives its place (lib/dailySizing's planSizes) beside
// the Book's own.
//
// The finder (plan §3.2, F2): every name in the Book's pool against the other leg of the book. A new short is each of
// your longs ÷ the name (it passes when at least the pass share of those charts go up: your longs beat it); a new long
// is the name ÷ each of your shorts (it beats at least that share of them). Scored as F1's tiles, in blocks.
//
// No DOM: scorePairChunk runs here, in Pair Rank's worker, or under tsx (scripts/book-ratios.test.ts). Indicators are
// the engine's, so whichever thread scores must have it on.
import { JUDGE_PRESETS, minBarsForFreq, pairIndexOf, scorePairChunk, type ChunkPayload, type ChunkResult, type JudgeSpec } from "./pairRank";
import { rankGroup } from "./dailyRank";
import { sidesWith } from "./dailyPlaces";
import { DEFAULT_SIZES, planSizes, type SizeLine } from "./dailySizing";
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
  /** "harsi": your HARSI pullback (lib/harsiSetup), read on each chart's candles by the server, weekly and daily
   *  together; none: a Pair Rank judge on the closes. */
  kind?: "harsi";
}

/** Your HARSI pullback as a judge (plan §14.2): a chart is up when the long setup holds on it in full, down when the
 *  short one does; its score is the side with more of its four parts, in quarters (+1 = the whole long setup). */
export const HARSI_JUDGE: RatioJudge = {
  id: "harsi",
  label: "Your HARSI pullback",
  question: "Is the chart in your HARSI pullback: weekly back to 0 in a trend that holds, turning, with the daily stretched the other way?",
  specs: [],
  tau: 1,
  confMin: 0.5,
  kind: "harsi",
};

/** Pair Rank's presets that read the price ratio itself (Relative value reads valuation multiples), then yours. */
export const RATIO_JUDGES: RatioJudge[] = [
  ...JUDGE_PRESETS
    .filter((p) => p.basis === "close" && p.specs.every((s) => !s.series))
    .map((p) => ({ id: p.id, label: p.label, question: p.question, specs: p.specs, tau: p.tau, confMin: p.confMin })),
  HARSI_JUDGE,
];

/** The HARSI judge reads weekly and daily together: it has no timeframe setting, and runs as "daily". */
export function judgeTf(judge: RatioJudge, tf: RatioTf): RatioTf {
  return judge.kind === "harsi" ? "daily" : tf;
}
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

// ── The whole book against itself (plan §12) ─────────────────────────────────────────────────────────────────────

export type BookSideName = "long" | "short";
/** A book name in the whole-book grid: its side and the Book's size (% of capital, unsigned; null = not set). */
export interface WholeMember { label: string; side: BookSideName; size: number | null }

/** Every pair of `names` in Pair Rank's canonical order (pair p = pairAt(n, p), the lower index over the higher).
 *  Null under two names. */
export function wholePayload(panel: RatioPanel, names: string[], judge: RatioJudge, freq: "daily" | "weekly", today: string): ChunkPayload | null {
  const n = names.length;
  if (n < 2) return null;
  const idx = new Map(panel.labels.map((l, i) => [l, i] as const));
  const series = names.map((l) => {
    const i = idx.get(l);
    if (i === undefined) throw new Error(`no prices for ${l}`);
    return panel.series[i];
  });
  return { dates: panel.dates, series, specs: judge.specs, start: 0, end: (n * (n - 1)) / 2, n, minBars: RATIO_MIN_BARS, freq, today, partial: false };
}

export interface WholeCell {
  /** Row ÷ column. */
  a: string;
  b: string;
  /** Long ÷ short, long ÷ long, short ÷ short, or short ÷ long (the long ÷ short chart upside down). */
  kind: "ls" | "ll" | "ss" | "sl";
  call: RatioCall;
  daily?: RatioCall;
  weekly?: RatioCall;
  /** + = the row is ahead. */
  s: number;
  conf: number;
  /** The judge's reasons, written for the pair as it read it (`read` ÷ the other). */
  why: string;
  read: string;
  bars: number;
  thin: boolean;
}

const flip = (c: RatioCall): RatioCall => (c === "up" ? "down" : c === "down" ? "up" : "unclear");

/** The n × n cells, row-major; null on the diagonal. The judge scored each pair once, the lower index over the higher,
 *  so a cell below the diagonal is that verdict turned round (its score negated, up and down swapped). */
export function wholeCells(members: WholeMember[], judge: RatioJudge, tf: RatioTf, daily: ChunkResult | null, weekly: ChunkResult | null): Array<WholeCell | null> {
  const n = members.length;
  const out: Array<WholeCell | null> = new Array(n * n).fill(null);
  const read = (r: ChunkResult | null, p: number, freq: "daily" | "weekly") => {
    if (!r) return null;
    const thin = !minBarsOk(r.bars[p], freq);
    return { call: thin ? ("unclear" as RatioCall) : callOf(r.s[p], r.conf[p], judge.tau, judge.confMin), s: r.s[p], conf: r.conf[p], why: r.whys[p] ?? "", bars: r.bars[p], thin };
  };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const lo = Math.min(i, j), hi = Math.max(i, j), turn = i > j;
      const p = pairIndexOf(n, lo, hi);
      const d = tf === "weekly" ? null : read(daily, p, "daily");
      const w = tf === "daily" ? null : read(weekly, p, "weekly");
      const main = (tf === "weekly" ? w : d) ?? { call: "unclear" as RatioCall, s: 0, conf: 0, why: "", bars: 0, thin: true };
      const call = tf === "both" ? bothCall(d?.call ?? "unclear", w?.call ?? "unclear") : main.call;
      const sa = members[i].side, sb = members[j].side;
      out[i * n + j] = {
        a: members[i].label,
        b: members[j].label,
        kind: sa === "long" ? (sb === "long" ? "ll" : "ls") : sb === "long" ? "sl" : "ss",
        call: turn ? flip(call) : call,
        ...(tf === "both" ? { daily: turn ? flip(d?.call ?? "unclear") : d?.call ?? "unclear", weekly: turn ? flip(w?.call ?? "unclear") : w?.call ?? "unclear" } : {}),
        s: turn ? -main.s : main.s,
        conf: main.conf,
        why: tf === "both" ? `Daily:\n${d?.why ?? ""}\nWeekly:\n${w?.why ?? ""}` : main.why,
        read: members[lo].label,
        bars: main.bars,
        thin: tf === "both" ? !!(d?.thin || w?.thin) : main.thin,
      };
    }
  }
  return out;
}

export interface WholeRank {
  t: string;
  side: BookSideName;
  /** Place, 1 = beats the others by the most (Daily Ranks' order); `of` = names placed. */
  place: number;
  of: number;
  /** Average margin over its pairs, −100…+100 (Daily Ranks' `s`). */
  margin: number;
  /** Pairs won, lost and too close to call. */
  w: number;
  l: number;
  c: number;
  /** Daily Ranks' rule: does the order side with the position? */
  call: "with" | "against" | "close";
}

/** The whole book in Daily Ranks' order, from one timeframe's verdicts (one session, no five-day average). A pair with
 *  too little shared history counts for neither name; a name with no pair judged is left unranked. */
export function wholeRank(members: WholeMember[], r: ChunkResult, judge: RatioJudge, freq: "daily" | "weekly"): { rows: WholeRank[]; unranked: string[] } {
  const conf = Float32Array.from(r.conf, (c, p) => (minBarsOk(r.bars[p], freq) ? c : 0));
  const g = rankGroup({
    names: members.map((m) => m.label),
    days: [{ s: r.s, conf }],
    specs: judge.specs,
    confMin: judge.confMin,
    tau: judge.tau,
    alone: members.map(() => null),
    cashLine: false,
    vol: members.map(() => null),
  });
  const side = new Map(members.map((m) => [m.label, m.side] as const));
  const of = g.rows.length;
  const rows = g.rows.map((x): WholeRank => {
    const sd = side.get(x.t)!;
    return { t: x.t, side: sd, place: x.r, of, margin: x.s, w: x.w, l: x.l, c: x.c, call: sidesWith(x.s, sd === "long" ? 1 : -1, judge.tau) };
  });
  return { rows, unranked: g.unranked };
}

export interface WholeSizes {
  /** Each ranked name's line: suggested size (% of capital), the Book's, the change and Daily Ranks' act. */
  lines: Map<string, SizeLine>;
  /** The Book's own totals, which the suggestion keeps. */
  longPct: number;
  shortPct: number;
}

/** The sizes Daily Ranks' rule gives these places (lib/dailySizing's planSizes: conviction from the place, toward the
 *  name's side), on the Book's own long and short totals, so it only moves size within each side. The Book has no
 *  volatility, own reading or trading-volume caps here, so those parts of Daily Ranks' Sizes are left out. Null unless
 *  every ranked name has a size. */
export function wholeSizes(rows: WholeRank[], members: WholeMember[], tau: number): WholeSizes | null {
  const size = new Map(members.map((m) => [m.label, m.size] as const));
  if (!rows.length || rows.some((r) => !(size.get(r.t)! > 0))) return null;
  let longPct = 0, shortPct = 0;
  for (const r of rows) { if (r.side === "long") longPct += size.get(r.t)!; else shortPct += size.get(r.t)!; }
  const plan = planSizes(
    rows.map((r) => ({ t: r.t, s: r.margin, place: r.place, of: r.of, a: null, v: null, held: r.side === "long" ? 1 : -1, now: size.get(r.t)!, capPct: null })),
    { ...DEFAULT_SIZES, longPct, shortPct, maxPct: Math.max(longPct, shortPct, 0.01), useAbs: false, useVol: false, useCap: false, heldOnly: true },
    tau,
  );
  return { lines: new Map(plan.lines.map((l) => [l.t, l] as const)), longPct, shortPct };
}

/** A name the grid highlights: the order is against its side, the nightly list is, or Daily Ranks' rule would change
 *  its size by more than its band. */
export function outOfLine(rank: WholeRank | undefined, nightly: "with" | "against" | "close" | null, size: SizeLine | undefined): boolean {
  return rank?.call === "against" || nightly === "against" || (!!size && (size.act === "add" || size.act === "trim" || size.act === "close"));
}

// ── The finder (plan §3.2, F2) ───────────────────────────────────────────────────────────────────────────────────

/** What the finder looks for: a new short (judged against your longs) or a new long (against your shorts). */
export type FindSide = "short" | "long";

/** A candidate against one name on the other leg, on the ratio whose rise is good for the side sought: your long ÷ the
 *  candidate for a new short, the candidate ÷ your short for a new long. `s` is the judge's score on that ratio. */
export interface FindCell {
  other: string;
  call: RatioCall;
  daily?: RatioCall;
  weekly?: RatioCall;
  s: number;
  conf: number;
  why: string;
  bars: number;
  thin: boolean;
}

export interface FindRow {
  t: string;
  /** One per name on the other leg, in book order. */
  cells: FindCell[];
  up: number;
  down: number;
  n: number;
  pass: boolean;
  /** The judge's average score over the charts with enough history (+ = good for the side sought); NaN when none. */
  strength: number;
}

/** The ratio a finder cell draws, as [numerator, denominator]. */
export function findRatio(side: FindSide, cand: string, other: string): [string, string] {
  return side === "short" ? [other, cand] : [cand, other];
}

/** One block of candidates against the other leg, as one tile: book longs × candidates for a new short, candidates ×
 *  book shorts for a new long. Null when either is empty. */
export function findPayload(panel: RatioPanel, side: FindSide, others: string[], cands: string[], judge: RatioJudge, freq: "daily" | "weekly", today: string): ChunkPayload | null {
  return side === "short" ? tilePayload(panel, others, cands, judge, freq, today) : tilePayload(panel, cands, others, judge, freq, today);
}

/** The block's rows, in candidate order, from its scored tiles (as `cellsOf` reads them). */
export function findRows(side: FindSide, others: string[], cands: string[], judge: RatioJudge, tf: RatioTf, daily: ChunkResult | null, weekly: ChunkResult | null, threshold: number): FindRow[] {
  const longs = side === "short" ? others : cands;
  const shorts = side === "short" ? cands : others;
  const cells = cellsOf(longs, shorts, judge, tf, daily, weekly);
  const S = shorts.length;
  return cands.map((t, k) => {
    const mine: FindCell[] = others.map((o, q) => {
      const c = cells[side === "short" ? q * S + k : k * S + q];
      return {
        other: o, call: c.call, ...(c.daily ? { daily: c.daily, weekly: c.weekly } : {}),
        s: c.s, conf: c.conf, why: c.why, bars: c.bars, thin: c.thin,
      };
    });
    const tally: Tally = { up: 0, down: 0, n: mine.length };
    let ss = 0, sn = 0;
    for (const c of mine) {
      if (c.call === "up") tally.up++;
      else if (c.call === "down") tally.down++;
      if (!c.thin && c.s === c.s) { ss += c.s; sn++; }
    }
    return { t, cells: mine, up: tally.up, down: tally.down, n: tally.n, pass: passes(tally, threshold), strength: sn ? ss / sn : NaN };
  });
}

/** Passing names first, then most charts up, then the strongest; a tie by name. */
export function rankFind(rows: FindRow[]): FindRow[] {
  const str = (r: FindRow) => (r.strength === r.strength ? r.strength : -Infinity);
  return [...rows].sort((a, b) => Number(b.pass) - Number(a.pass) || b.up - a.up || str(b) - str(a) || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

/** A row's cells with the ones going up first, then unclear, then down; book order within each. */
export function cellsUpFirst(cells: FindCell[]): FindCell[] {
  const rank = { up: 0, unclear: 1, down: 2 } as const;
  return cells.map((c, i) => ({ c, i })).sort((a, b) => rank[a.c.call] - rank[b.c.call] || a.i - b.i).map((x) => x.c);
}
