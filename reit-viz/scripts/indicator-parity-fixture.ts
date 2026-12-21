// Number fixtures for the indicator list (docs/indicator-set-parity-plan.md §3.2, step 3): for each engine expression,
// the line Charts draws for it, from Charts' own code. Writes stockalert/expr/testdata/indicator_parity.json.
//   npx tsx --tsconfig tsconfig.json scripts/indicator-parity-fixture.ts --write
// Read by scripts/indicator-parity.test.ts (is it still what Charts computes?) and
// stockalert/expr/indicator_parity_test.go (does the engine agree where the list says `same`, and differ where it says
// `differs`?).
// Since one-indicator-library step 8 (2026-12-21) Charts computes every indicator with the engine (lib/engine/charts),
// so the fixture is written with it on: what it proves is the list's `draw` (which call, settings and line an
// expression becomes on Charts) and the code Charts runs around the engine (the hand-off, the registry, the tools still
// in TypeScript), no longer a second set of maths.
//
// What Charts draws for an expression, and which of its lines, comes from the indicator list's `draw` through the
// alert → Charts hand-off (viz/condition-indicators.ts operandDrawing), the same reading the scan view's presets use,
// so the fixture proves the lines the scan view draws (a `differs` entry's too, to show where it differs): Indicator
// Response's too, with the Input choice the list maps each input to. ChartPane's own paths (MAs; ATR, Stochastic, OBV
// and VWAP, on the stock's candles) and the indicators Charts draws as a level book or markers
// are read per bar (CUSTOM, CUSTOM_EXPR).
// The bars are the condition bridge's three sets (testdata/viz_parity.json), their first two as a pair (the ratio candles
// a Charts pair pane reads, lib/ratioCandles, which TestIndicatorParityRatioIsRatioOHLCV holds to the engine's
// indicator.RatioOHLCV) and the first by week, the last two stored here.
import fs from "node:fs";
import path from "node:path";
import { conditionCalls, operandDrawing } from "@/stock-alerts/viz/condition-indicators";
import { computeLines, type OhlcBar } from "@/lib/indicatorCompute";
import { computeHASignals, type HASmoothType } from "@/lib/indicators";
import { tvLineValueAt } from "@/lib/tvTrendlines";
import { harsiCellSeries } from "@/lib/harsiDeciles";
import {
  atrLine, computeBases, computeCusumChangePoints, computeEMA, computeFractalCrosses, computeFractalTrendlines, computeHeikinAshi,
  computeHMA, computeKalmanTrend, computeMaByType, computeMacdSr, computeMaSlopeSeries, computePSAR, computeSMA, computeSupertrend,
  computeTDSequential, computeTvTrendlines, fibLevelsAt, fractalLineSeries, harsiAlert, majorReadsAt, majorSeries, obvLine,
  rollingAutocorrOfSeries, stochLines, vwapLine,
} from "@/lib/engine/charts";
import { candleMaOptions, type MaType } from "@/lib/maEngine";
import type { HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { defaultMaSlopeParams } from "@/lib/maSlope";
import { macdSrLevelsAt } from "@/lib/macdSrLevels";
import { HARSI_ALERT_MA_TYPES } from "@/lib/harsiAlert";
import { ratioCandles } from "@/lib/ratioCandles";
import type { FractalCrossKind } from "@/lib/fractalTrendlines";
import { engineOnNode } from "../server/engine";
// Types only: importing the bridge's script would run its own --write.
import type { FixtureSeries } from "./condition-bridge-fixture";

export const FIXTURE = path.resolve(import.meta.dirname, "../../stockalert/expr/testdata/indicator_parity.json");
/** Bars compared at the end of each series: long past every warm-up on 900 bars. */
export const KEEP = 150;
/** The weekly set (the first series by week, 188 bars) is short: recursive lines (EMA-based, Wilder) still carry how
 *  each side seeded them, about 1e-4 on its last bars. So it's compared on its last 20 bars to 1e-3: wide enough for a
 *  seed, too narrow for a different formula (T3's input 3e-3, HMA's rounding 5e-3, √52 against √252 a factor of 2.2). */
export const WEEKLY_KEEP = 20;
/** The cent-priced set (`tickSeries`) is compared on its last 650 bars: a tie is rare enough that 150 bars can miss
 *  every one. From bar 550, past where KAMA's seed (to bar 333) and Indicator Response's first 500-bar history still
 *  show. */
export const TICKS_BARS = 1200;
export const TICKS_KEEP = 650;

/** A cent-priced stock near $3, made up here, so the same bars every time: real prices are whole cents, so a low can
 *  equal an earlier low or a stop, and a close the window's high or low, to the bit. The bridge's bars are mostly
 *  smooth: on its two real names the last 150 bars held no such tie, and what=indicators found two indicators that
 *  differed on one on prod's bars (SAR on a touch, Williams %R at its low; one-indicator-library-plan.md §2.6). */
export function tickSeries(): FixtureSeries {
  let seed = 20261217;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const cents = (x: number) => Math.round(x * 100) / 100;
  const s: FixtureSeries = { name: "TICKS", dates: [], bars: [] } as FixtureSeries;
  let close = 3;
  let day = Date.UTC(2021, 0, 4);
  while (s.bars.length < TICKS_BARS) {
    const wd = new Date(day).getUTCDay();
    if (wd !== 0 && wd !== 6) {
      const o = cents(close * (1 + (rnd() - 0.5) * 0.01));
      let c = cents(Math.max(0.5, o * (1 + (rnd() - 0.5) * 0.05)));
      const h = cents(Math.max(o, c) * (1 + rnd() * 0.012));
      const l = cents(Math.min(o, c) * (1 - rnd() * 0.012));
      const prev = s.bars[s.bars.length - 1];
      // Never a bar the same as the one before: a frozen price has no reading in the engine (E1), which isn't this set's
      // question.
      if (prev && prev[0] === o && prev[1] === h && prev[2] === l && prev[3] === c) c = cents(c + 0.01);
      s.dates.push(new Date(day).toISOString().slice(0, 10));
      s.bars.push([o, Math.max(h, c), Math.min(l, c), c, 1000 + Math.round(rnd() * 4000)]);
      close = c;
    }
    day += 86400000;
  }
  return s;
}

export interface ParityCase {
  /** The list's entry (shared/indicatorCatalog.json). */
  id: string;
  /** The engine's operand, read with [-1]. */
  expression: string;
  /** What Charts drew, for messages: `registry:keltner {...} l1`. */
  charts: string;
  /** Per series (the bridge's three, the pair, the cent-priced set, then the first by week), the last KEEP bars
   *  (TICKS_KEEP on the cent-priced set, WEEKLY_KEEP on the weekly set); null where Charts draws nothing. */
  values: (number | null)[][];
  /** Charts marks only some bars (TD countdowns): compared there, however few. */
  sparse?: true;
}
export interface ParityFixture {
  note: string;
  keep: number;
  /** The pair's ratio candles: name, dates, [open, high, low, close, volume]. */
  ratio: FixtureSeries;
  /** The cent-priced set (`tickSeries`). */
  ticks: FixtureSeries;
  ticksKeep: number;
  /** The first series by week (Monday to Sunday, dated its last session): Charts reads some things off the bars'
   *  spacing (realized volatility annualizes by it). */
  weekly: FixtureSeries;
  weeklyKeep: number;
  cases: ParityCase[];
}

type Lines = Record<string, Map<string, number>>;
/** The list's lines worked out from two of Charts' (condition-indicators.ts DrawSpec.lines "=…"): the name the fixture
 *  gives each, and how. */
const DERIVED: Record<string, { name: string; at: (l: Lines, t: string) => number | undefined }> = {
  "=up-down": { name: "up-down", at: (l, t) => { const u = l.up?.get(t), d = l.down?.get(t); return u === undefined || d === undefined ? undefined : u - d; } },
  // The cloud from Charts' two spans (Senkou A l4, Senkou B l3): its top, its bottom, and its colour (A above B: 1).
  "=cloud-top": { name: "cloud_top", at: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : Math.max(a, b); } },
  "=cloud-bottom": { name: "cloud_bottom", at: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : Math.min(a, b); } },
  "=cloud-signal": { name: "cloud_signal", at: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : a > b ? 1 : a < b ? -1 : 0; } },
  // Charts' Chikou (l2), drawn `displacement` bars back (caseOf shifts it).
  "=lagging": { name: "l2", at: (l, t) => l.l2?.get(t) },
};

/** The first number in the call: `td_rei(5)` → 5. */
const first = (expr: string) => Number(/\(\s*(\d+(?:\.\d+)?)/.exec(expr)![1]);
/** Keyword settings of an expression: `period=50, ma_type='EMA'` → { period: "50", ma_type: "EMA" }. */
const kw = (expr: string): Record<string, string> =>
  Object.fromEntries([...expr.matchAll(/([a-z_]+)\s*=\s*'?([\w.]+)'?/g)].map((m) => [m[1], m[2]]));

/** Entries Charts draws as something other than lines per bar (a level book, markers), or whose lines are one of
 *  several outputs: read per bar from the function Charts draws with. One value (or null) per bar. */
type Custom = { label: string; sparse?: true; values: (number | null)[] };
const perBar = (bars: OhlcBar[], line: { time: unknown; value: number }[], label: string): Custom => {
  const at = new Map(line.map((p) => [String(p.time), p.value]));
  return { label, values: bars.map((b) => at.get(String(b.time)) ?? null) };
};
/** Charts' own Stochastic pane (no slowing) on a stock's candles is the engine's stoch_k(k, 1, d): the hand-off draws
 *  stoch_k as the Slow Stochastic, so these are read off the built-in here. */
const CUSTOM_EXPR: Record<string, (bars: OhlcBar[]) => Custom> = {
  ...Object.fromEntries(
    ([[14, 3], [9, 5]] as const).flatMap(([k, d]) => (["k", "d"] as const).map((out) => [
      `stoch_${out}(${k}, 1, ${d})`,
      (bars: OhlcBar[]) => perBar(bars, stochLines(bars, k, d)[out], `charts.stochLines(candles, ${k}, ${d}) ${out} (builtin:stochastic)`),
    ])),
  ),
  // The autocorrelation Charts draws of a pane's own line (rollingAutocorrOfSeries; the pairs MiniChart, the band
  // indicators), here of the close.
  ...Object.fromEntries(([[1, 63], [5, 20]] as const).map(([lag, window]) => [
    `autocorr(lag=${lag}, timeperiod=${window}, source='level')`,
    (bars: OhlcBar[]) => perBar(bars, rollingAutocorrOfSeries(bars.map((b) => ({ time: b.time, value: b.close })), lag, window), `charts.rollingAutocorrOfSeries(closes, ${lag}, ${window})`),
  ])),
};
/** Charts' Fractal Trendlines tool is the engine's auto_trendline_* (indicator-gaps-plan.md step 4), its n the
 *  engine's length: these read the tool's own code, where the hand-off's cases (ENGINE_CASES) draw the engine's
 *  Auto Trendline. The line at each bar is the one the tool draws on a chart ending there, at its last bar; the events
 *  are the tool's walk-forward crosses (computeFractalCrosses, which the Auto-Trendline backtest reads) and the bars
 *  its pivots are confirmed on (a pivot at i is known at i + n). */
const FRACTAL_EVENTS: Record<string, FractalCrossKind[] | "high" | "low" | "both"> = {
  break_up: ["cross_above_upper"],
  break_down: ["cross_below_lower"],
  cross_upper: ["cross_above_upper", "cross_below_upper"],
  cross_lower: ["cross_above_lower", "cross_below_lower"],
  cross_any: ["cross_above_upper", "cross_below_upper", "cross_above_lower", "cross_below_lower"],
  resistance_changed: "high",
  support_changed: "low",
  new: "both",
};
const fractalCase = (out: string, length: number) => (bars: OhlcBar[]): Custom => {
  if (out === "upper" || out === "lower") {
    // The line drawn on a chart ending at each bar (indicator-catalog proves fractalLineSeries is that, bar by bar).
    const side = out === "upper" ? "resistance" : "support";
    return { label: `charts.fractalLineSeries(candles, ${length}, ${side})`, values: fractalLineSeries(bars, length, side) };
  }
  const ev = FRACTAL_EVENTS[out];
  const values: (number | null)[] = bars.map(() => 0);
  if (Array.isArray(ev)) {
    for (const c of computeFractalCrosses(bars, length)) if (ev.includes(c.kind)) values[c.barIdx] = 1;
    return { label: `charts.computeFractalCrosses(candles, ${length}) ${ev.join(" | ")}`, values };
  }
  const fr = computeFractalTrendlines(bars, length);
  const at = new Map(bars.map((b, i) => [String(b.time), i]));
  for (const p of [...(ev !== "low" ? fr.pivotHighs : []), ...(ev !== "high" ? fr.pivotLows : [])]) values[at.get(String(p.time))! + length] = 1;
  return { label: `charts.computeFractalTrendlines(candles, ${length}) ${ev} pivots, on the bar each is confirmed`, values };
};
const FRACTAL_EXPR: Record<string, (bars: OhlcBar[]) => Custom> = Object.fromEntries([
  ...[10, 3].flatMap((n) => ["upper", "lower", ...Object.keys(FRACTAL_EVENTS)].map((out) => [`auto_trendline_${out}(length=${n})`, fractalCase(out, n)])),
  // The engine's default (8) with no setting (its line's are ENGINE_CASES').
  ...["break_up", "break_down", "cross_any"].map((out) => [`auto_trendline_${out}()`, fractalCase(out, 8)]),
]);
// The round trip through the hand-off stays with ENGINE_CASES' expressions; these are the tool's own.
for (const e of Object.keys(FRACTAL_EXPR)) CUSTOM_EXPR[e] = FRACTAL_EXPR[e];

/** The numbers of an expression's call, in order: `sar_trend(0.02, 0.2)` → [0.02, 0.2]. */
const args = (expr: string): number[] => [...expr.matchAll(/[=(,]\s*(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
const tdMarks = (bars: OhlcBar[], combo: 0 | 1, aggressive = 0, deferral = 0) => {
  const at = new Map(bars.map((b, i) => [String(b.time), i]));
  return computeTDSequential(bars, 0, aggressive, combo, deferral).map((m) => ({ ...m, i: at.get(String(m.time))! }));
};
/** Charts' Heikin-Ashi candles (charts.computeHeikinAshi, from the close alone, as its HA pane draws them) at an
 *  expression's smoothing (Charts' Smooth): each candle's colour (1 green: close at or above open, -1 red), the flips
 *  its HA Signals arrows mark (computeHASignals; 0 on a candle with none), and how many candles in a row have been
 *  that colour (signed). */
const HA_SMOOTH: Record<string, HASmoothType> = { none: "none", sma: "SMA", ema: "EMA", wma: "WMA" };
const haCase = (out: "color" | "flip" | "streak") => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr);
  const smoothing = { type: HA_SMOOTH[k.smooth ?? "none"], period: Number(k.period ?? 10) };
  // The close line's points, as ChartPane hands it its series: a bar without a close isn't one.
  const closes = bars.filter((b) => Number.isFinite(b.close)).map((b) => ({ time: String(b.time), value: b.close }));
  const candles = computeHeikinAshi(closes, smoothing);
  const at = new Map(bars.map((b, i) => [String(b.time), i]));
  const color: (number | null)[] = bars.map(() => null);
  for (const c of candles) color[at.get(String(c.time))!] = c.close >= c.open ? 1 : -1;
  const label = `charts.computeHeikinAshi(closes, ${JSON.stringify(smoothing)})`;
  if (out === "color") return { label: `${label} colour`, values: color };
  if (out === "flip") {
    const from = candles.length > 1 ? at.get(String(candles[1].time))! : bars.length;
    const v: (number | null)[] = bars.map((_, i) => (i < from || color[i] === null ? null : 0));
    for (const s of computeHASignals(closes, smoothing)) v[at.get(s.time)!] = s.direction === "bullish" ? 1 : -1;
    return { label: `indicators.computeHASignals(closes, ${JSON.stringify(smoothing)})`, values: v };
  }
  let run = 0;
  return { label: `${label} colour, candles in a row`, values: color.map((c) => (c === null ? null : (run = Math.sign(run) === c ? run + c : c))) };
};
/** Charts' Fibonacci Levels (charts.fibLevelsAt, which Charts draws over 252 bars) at each bar: its swing's way (1 up),
 *  where the close sits in it (the retracement ratio × 100, from the later extreme), and the ratio of the level nearest
 *  the close (as the Fib screener's Nearest). */
const fibCase = (out: "direction" | "depth" | "nearest") => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr);
  const lookback = Number(k.lookback ?? first(expr));
  const reads = fibLevelsAt(
    { highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close), dates: bars.map((b) => String(b.time)) },
    lookback, bars.map((_, i) => i),
  );
  const values = bars.map((b, t) => {
    const r = reads.get(t);
    if (!r) return null;
    const { swing } = r, c = b.close;
    if (out === "direction") return swing.direction === "up" ? 1 : -1;
    const range = swing.swingHigh - swing.swingLow;
    if (out === "depth") {
      const d = swing.direction === "up" ? ((swing.swingHigh - c) / range) * 100 : ((c - swing.swingLow) / range) * 100;
      return Number.isFinite(d) ? d : null;
    }
    return r.levels[r.nearest]?.ratio ?? null;
  });
  return { label: `charts.fibLevelsAt(bars, ${lookback}, each bar) ${out}`, values };
};

/** Charts' Change Points (CUSUM) (charts.computeCusumChangePoints, its markers): 1 on its up alarm of the pair,
 *  -1 on its down one, 0 on every other bar it tests (from the 31st return, its warm-up, on the closes above 0). */
const cusumCase = (up: "meanUp" | "volUp", down: "meanDown" | "volDown") => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = args(expr);
  const [dk, dh, db] = [Number(k.k ?? a[0] ?? 0.5), Number(k.h ?? a[1] ?? 5), Number(k.baseline ?? a[2] ?? 100)];
  const pts = bars.filter((b) => Number.isFinite(b.close) && b.close > 0).map((b) => ({ time: String(b.time), value: b.close }));
  const tested = new Set(pts.slice(31).map((p) => p.time));
  const values: (number | null)[] = bars.map((b) => (tested.has(String(b.time)) ? 0 : null));
  const at = new Map(bars.map((b, i) => [String(b.time), i]));
  for (const cp of computeCusumChangePoints(pts, dk, dh, db)) {
    if (cp.kind === up) values[at.get(cp.time)!] = 1;
    else if (cp.kind === down) values[at.get(cp.time)!] = -1;
  }
  return { label: `charts.computeCusumChangePoints(closes, ${dk}, ${dh}, ${db}) ${up} / ${down}`, values };
};

/** Charts' Kalman Trend (charts.computeKalmanTrend, its noise known at each bar): one of its lines, at each
 *  close above 0 from the 10th. */
const kalmanCase = (line: "trend" | "upper" | "lower" | "slopePct") => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = args(expr);
  const [w, band] = [Number(k.window ?? a[0] ?? 60), Number(k.band ?? a[1] ?? 2)];
  const res = computeKalmanTrend(bars.map((b) => ({ time: String(b.time), value: b.close })), w, band);
  const got = new Map(res[line].map((p) => [p.time, p.value]));
  return {
    label: `charts.computeKalmanTrend(closes, ${w}, ${band}).${line}`,
    values: bars.map((b) => got.get(String(b.time)) ?? null),
  };
};

/** What Charts' Trendlines v2 shows on a chart ending at each bar: its breaks on that bar, and its nearest lines there
 *  (the highest support line, the lowest resistance line, NaN for none). */
interface TvReads { breakUp: number[]; breakDown: number[]; support: number[]; resistance: number[] }
function tvReads(bars: OhlcBar[], cfg: { pivotPeriod: number; pivotCount: number }): TvReads {
  const n = bars.length, closes = bars.map((b) => b.close), highs = bars.map((b) => b.high), lows = bars.map((b) => b.low);
  const r: TvReads = { breakUp: new Array(n).fill(0), breakDown: new Array(n).fill(0), support: new Array(n).fill(NaN), resistance: new Array(n).fill(NaN) };
  for (let t = 0; t < n; t++) {
    const tv = computeTvTrendlines({ closes: closes.slice(0, t + 1), highs: highs.slice(0, t + 1), lows: lows.slice(0, t + 1) }, cfg);
    for (const b of tv.breaks) if (b.idx === t) (b.direction === "up" ? r.breakUp : r.breakDown)[t] = 1;
    for (const l of tv.lines) {
      const v = tvLineValueAt(l, t);
      if (l.kind === "support") { if (!(v <= r.support[t])) r.support[t] = v; }
      else if (!(v >= r.resistance[t])) r.resistance[t] = v;
    }
  }
  return r;
}
/** Charts' Trendlines v2 on each bar as it stands then (tvReads: what it draws on the bars up to each bar). */
const tl2Case = (pick: (r: TvReads, i: number, close: number) => number) => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = args(expr);
  const [period, pivots] = [Number(k.period ?? a[0] ?? 20), Number(k.pivots ?? a[1] ?? 3)];
  const r = tvReads(bars, { pivotPeriod: period, pivotCount: pivots });
  return {
    label: `charts.computeTvTrendlines(bars up to each bar, { pivotPeriod: ${period}, pivotCount: ${pivots} })`,
    values: bars.map((b, i) => { const v = pick(r, i, b.close); return Number.isFinite(v) ? v : null; }),
  };
};
const pctOfClose = (d: number, c: number) => (Number.isFinite(c) && c > 0 ? (d / c) * 100 : NaN);

/** What a bar knows about Charts' Bases, as of the bar. */
interface BaseReading {
  /** In a base: confirmed, or back inside after a break that failed. */
  open: boolean;
  /** Bars since the base's first bar, this one included (0 outside a base). */
  bars: number;
  /** From the close up to the top and down to the bottom, in % of the close (NaN outside a base or without a close). */
  topPct: number;
  bottomPct: number;
  /** 1 on the bar of a break up, -1 down (a break that later fails included), else 0. */
  brk: number;
}
/** Charts' Bases (charts.computeBases) read on each bar as known then: its walk's events up to the bar, none where more
 *  than 2% of the closes up to it aren't above 0. The walk is causal, so its events on the bars up to the last bar that
 *  rule lets through are the ones every earlier bar knew. */
const basesCase = (pick: (r: BaseReading) => number) => (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = Object.keys(k).length ? [] : args(expr);
  const [minBars, tight, maxH] = [Number(k.min_bars ?? a[0] ?? 126), Number(k.tightness ?? a[1] ?? 50), Number(k.max_height ?? a[2] ?? 40)];
  const closes = bars.map((b) => b.close);
  const badSoFar: number[] = [];
  closes.forEach((c, t) => badSoFar.push((t ? badSoFar[t - 1] : 0) + (c > 0 ? 0 : 1)));
  const known = (t: number) => !(badSoFar[t] > (t + 1) * 0.02);
  let upTo = closes.length - 1;
  while (upTo >= 0 && !known(upTo)) upTo--;
  const { events } = upTo < 0 ? { events: [] } : computeBases(closes.slice(0, upTo + 1), { minBars, maxTightness: tight / 100, maxHeightPct: maxH });
  const values: (number | null)[] = [];
  let e = 0, open = false, startIdx = 0, top = NaN, bottom = NaN;
  closes.forEach((c, t) => {
    let brk = 0;
    for (; e < events.length && events[e].idx === t; e++) {
      const ev = events[e];
      open = ev.kind === "confirmed" || ev.kind === "failed";
      if (ev.kind === "up") brk = 1;
      else if (ev.kind === "down") brk = -1;
      ({ startIdx, top, bottom } = ev);
    }
    const r: BaseReading = open
      ? { open, bars: t - startIdx + 1, topPct: c > 0 ? ((top - c) / c) * 100 : NaN, bottomPct: c > 0 ? ((c - bottom) / c) * 100 : NaN, brk }
      : { open, bars: 0, topPct: NaN, bottomPct: NaN, brk };
    const v = known(t) ? pick(r) : NaN;
    values.push(Number.isFinite(v) ? v : null);
  });
  return { label: `charts.computeBases(closes, { minBars: ${minBars}, maxTightness: ${tight / 100}, maxHeightPct: ${maxH} }), as of each bar`, values };
};

/** Charts' Major Levels read on each bar (charts.majorReadsAt on majorSeries, as its registry indicator reads the last
 *  bar). */
const majorCase = (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = Object.keys(k).length ? [] : args(expr);
  const cfg = { minTurns: Math.max(1, Math.round(Number(k.min_turns ?? a[0] ?? 2))), years: Number(k.years ?? a[1] ?? 5), swingAtr: Number(k.swing_atr ?? a[2] ?? 0) };
  const fn = expr.slice(0, expr.indexOf("("));
  const s = majorSeries({ times: bars.map((b) => String(b.time)), highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close) }, cfg);
  const reads = majorReadsAt(s, bars.map((_, m) => m));
  return {
    label: `charts.majorReadsAt(majorSeries(bars, ${JSON.stringify(cfg)}), each bar).${fn === "major_support_pct" ? "support.distPct" : fn === "major_resistance_pct" ? "resistance.distPct" : "upDown"}`,
    values: bars.map((_, m) => {
      const q = reads[m];
      const v = !q ? null : fn === "major_support_pct" ? q.support?.distPct : fn === "major_resistance_pct" ? q.resistance?.distPct : q.upDown;
      return v ?? null;
    }),
  };
};

/** Charts' HARSI MTF Deciles, own history (harsiDeciles.harsiCellSeries, as its registry indicator calls it), drawn as
 *  1 to 10, with its HARSI on the engine (the door), E1 included: the ranking and the weeks are the TypeScript's. */
const harsiDecileCase = (bars: OhlcBar[], expr: string): Custom => {
  const k = kw(expr), a = Object.keys(k).length ? [] : args(expr);
  const [rsiLength, minHistory] = [Number(k.timeperiod ?? a[0] ?? 7), Number(k.min_history ?? a[1] ?? 252)];
  const weekly = expr.startsWith("harsi_week_decile(");
  const ser = harsiCellSeries(
    { ticker: "", dates: bars.map((b) => String(b.time)), closes: bars.map((b) => b.close), highs: bars.map((b) => b.high), lows: bars.map((b) => b.low) },
    { minHistory, weeklyMode: "completed", harsi: { rsiLength } },
  );
  return {
    label: `harsiDeciles.harsiCellSeries(bars, { minHistory: ${minHistory}, harsi: { rsiLength: ${rsiLength} } }).own.${weekly ? "w" : "d"} + 1`,
    values: (weekly ? ser.own.w : ser.own.d).map((v) => (v == null ? null : v + 1)),
  };
};

const CUSTOM: Record<string, (bars: OhlcBar[], expr: string) => Custom> = {
  harsi_decile: harsiDecileCase,
  major_support_pct: majorCase,
  major_resistance_pct: majorCase,
  major_updown: majorCase,
  harsi_week_decile: harsiDecileCase,
  base_open: basesCase((r) => (r.open ? 1 : 0)),
  base_bars: basesCase((r) => r.bars),
  base_top_pct: basesCase((r) => r.topPct),
  base_bottom_pct: basesCase((r) => r.bottomPct),
  base_break: basesCase((r) => r.brk),
  trendlines_v2_break_up: tl2Case((r, i) => r.breakUp[i]),
  trendlines_v2_break_down: tl2Case((r, i) => r.breakDown[i]),
  trendlines_v2_support: tl2Case((r, i) => r.support[i]),
  trendlines_v2_resistance: tl2Case((r, i) => r.resistance[i]),
  trendlines_v2_support_pct: tl2Case((r, i, c) => pctOfClose(c - r.support[i], c)),
  trendlines_v2_resistance_pct: tl2Case((r, i, c) => pctOfClose(r.resistance[i] - c, c)),
  kalman_trend: kalmanCase("trend"),
  kalman_trend_upper: kalmanCase("upper"),
  kalman_trend_lower: kalmanCase("lower"),
  kalman_trend_slope: kalmanCase("slopePct"),
  cusum_mean: cusumCase("meanUp", "meanDown"),
  cusum_vol: cusumCase("volUp", "volDown"),
  ha_color: haCase("color"),
  ha_flip: haCase("flip"),
  ha_streak: haCase("streak"),
  fib_direction: fibCase("direction"),
  fib_depth: fibCase("depth"),
  fib_nearest: fibCase("nearest"),
  ...Object.fromEntries(["ma", "slope", "curve", "turn_up", "turn_dn", "bend_up", "bend_dn"].map((out) => [`ma_slope_curve_${out}`, (bars: OhlcBar[], expr: string): Custom => {
    const k = kw(expr);
    const params = { ...defaultMaSlopeParams(k.ma_type as MaType, Number(k.period)), slopeLookback: Number(k.slope_lookback ?? 3) };
    const r = computeMaSlopeSeries(bars.map((b) => b.close), params, { highs: bars.map((b) => b.high), lows: bars.map((b) => b.low) });
    const label = `charts.computeMaSlopeSeries ${params.maType} ${params.period} L${params.slopeLookback}`;
    if (out === "ma" || out === "slope") return { label: `${label} ${out}`, values: r[out] };
    if (out === "curve") return { label: `${label} curvature`, values: r.curvature };
    const [kind, direction] = out === "turn_up" ? ["slope", "up"] : out === "turn_dn" ? ["slope", "down"] : out === "bend_up" ? ["curvature", "up"] : ["curvature", "down"];
    const v: (number | null)[] = bars.map((_, i) => (r.warmupIdx < 0 || i < r.warmupIdx ? null : 0));
    for (const e of r.events) if (e.kind === kind && e.direction === direction && v[e.idx] !== null) v[e.idx] = 1;
    return { label: `${label} ${kind} ${direction} events`, values: v };
  }])),
  ...Object.fromEntries(["line", "signal", "support", "resistance", "support_count", "resistance_count", "break_down", "break_up", "new_level"].map((out) => [`macd_sr_${out}`, (bars: OhlcBar[], expr: string): Custom => {
    const k = kw(expr);
    const cfg = { fast: Number(k.fast), slow: Number(k.slow), signal: Number(k.signal), swing: Number(k.lookback), ...(k.break_rule ? { breakRule: k.break_rule as "wick" | "close" } : {}) };
    const r = computeMacdSr({ highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close) }, cfg);
    const label = `charts.computeMacdSr ${JSON.stringify(cfg)} ${out}`;
    if (out === "line") return { label, values: r.macd.map((x) => (Number.isFinite(x) ? x : null)) };
    if (out === "signal") return { label, values: r.signal.map((x) => (Number.isFinite(x) ? x : null)) };
    if (out === "break_down" || out === "break_up") {
      const dir = out === "break_down" ? "down" : "up";
      const hit = new Set(r.breaks.filter((b) => b.direction === dir).map((b) => b.idx));
      return { label, values: bars.map((_, i) => (hit.has(i) ? 1 : 0)) };
    }
    if (out === "new_level") {
      const made = new Set(r.history.filter((l) => l.tf === "chart").map((l) => l.createdIdx));
      return { label, values: bars.map((_, i) => (made.has(i) ? 1 : 0)) };
    }
    return {
      label,
      values: bars.map((_, i) => {
        const live = macdSrLevelsAt(r, i);
        const side = out.startsWith("support") ? "support" : "resistance";
        const prices = live.filter((l) => l.side === side).map((l) => l.price);
        if (out.endsWith("_count")) return prices.length;
        return prices.length ? (side === "support" ? Math.max(...prices) : Math.min(...prices)) : null;
      }),
    };
  }])),
  // The engine's own HARSI's flips: the arrows "HARSI (alert version)" draws, at the hand-off's settings.
  // The rest of its candles: their open, high and low.
  ...Object.fromEntries((["flip", "open", "high", "low"] as const).map((part) => [`harsi_${part}`, (bars: OhlcBar[], expr: string): Custom => {
    const d = conditionCalls(`${expr}[-1] > 0`)[0]?.drawn;
    if (!d || typeof d === "string" || d.kind !== "registry") throw new Error(`${expr}: Charts draws nothing (${d ?? "no call"})`);
    const p = d.params;
    const h = harsiAlert(bars, { period: p.rsiLength, smoothing: p.smoothing, maPeriod: p.maPeriod, maType: HARSI_ALERT_MA_TYPES[p.maType] });
    return { label: `charts.harsiAlert ${part} (registry:harsialert ${JSON.stringify(p)})`, values: h[part] };
  }])),
  // ChartPane's ATR pane, OBV pane and VWAP overlay on a stock's candles and volume (lib/candleIndicators).
  atr: (bars, expr) => perBar(bars, atrLine(bars, first(expr)), `charts.atrLine(candles, ${first(expr)})`),
  obv: (bars) => perBar(bars, obvLine(bars).line, "charts.obvLine(candles)"),
  vwap: (bars, expr) => perBar(bars, vwapLine(bars, first(expr)).line, `charts.vwapLine(candles, ${first(expr)})`),
  // The side Charts colours Parabolic SAR's dots and SuperTrend's line by: +1 below the price, −1 above.
  sar_trend: (bars, expr) => {
    const [step, max] = args(expr);
    return perBar(bars, computePSAR(bars, step, max).map((p) => ({ time: p.time, value: p.trend })), `charts.computePSAR(candles, ${step}, ${max}) trend`);
  },
  supertrend: (bars, expr) => {
    const [period, mult] = args(expr);
    return perBar(bars, computeSupertrend(bars, period, mult).map((p) => ({ time: p.time, value: p.trend })), `charts.computeSupertrend(candles, ${period}, ${mult}) trend`);
  },
  // Setup: Charts marks each count 1..9; a bar without a mark is 0 on the engine. Buy counts are positive there.
  td_setup: (bars) => {
    const v: (number | null)[] = bars.map((_, i) => (i < 4 ? null : 0));
    for (const m of tdMarks(bars, 0)) if (m.phase === "setup") v[m.i] = m.side === "buy" ? m.count : -m.count;
    return { label: "charts.computeTDSequential setup marks", values: v };
  },
  td_perfection: (bars) => {
    const v: (number | null)[] = bars.map((_, i) => (i < 4 ? null : 0));
    for (const m of tdMarks(bars, 0)) if (m.phase === "setup" && m.count === 9 && m.perfected) v[m.i] = m.side === "buy" ? 1 : -1;
    return { label: "charts.computeTDSequential perfected 9s", values: v };
  },
  // Countdown: Charts marks only the bars that count, so it's compared there (the engine holds the count between). The
  // countdown's settings are the hand-off's, from the list's draw: flavor → Countdown, deferral → 13th bar.
  ...Object.fromEntries(([["td_countdown", 0], ["td_combo", 1]] as const).map(([fn, combo]) => [fn, (bars: OhlcBar[], expr: string): Custom => {
    let p: Record<string, number> = {};
    if (!combo) {
      const d = conditionCalls(`${expr}[-1] > 0`)[0]?.drawn;
      if (!d || typeof d === "string" || d.kind !== "registry") throw new Error(`${expr}: Charts draws nothing (${d ?? "no call"})`);
      p = d.params;
    }
    const v: (number | null)[] = bars.map(() => null);
    for (const m of tdMarks(bars, combo, p.aggressive ?? 0, p.deferral ?? 0)) if (m.phase === "countdown") v[m.i] = m.side === "buy" ? m.count : -m.count;
    return { label: `charts.computeTDSequential ${combo ? "combo" : `countdown ${JSON.stringify(p)}`} marks`, sparse: true, values: v };
  }])),
};

const MA = (n: number) => (t: string) => `${t}(${n})`;
const MA_TYPES = ["sma", "ema", "wma", "dema", "tema", "kama", "alma", "lsma", "slsma", "hma", "frama", "t3"];
/** Each entry at its usual settings and one other. */
/** The engine's own indicators' cases, by list entry. */
const ENGINE_CASES: Record<string, string[]> = {
  linear_reg: ["linear_reg(14)", "linear_reg(timeperiod=30)"],
  rma: ["rma(14)", "rma(30)"],
  trima: ["trima(20)", "trima(11)"],
  vwma: ["vwma(20)", "vwma(period=10)"],
  zlema: ["zlema(20)", "zlema(9)"],
  vidya: ["vidya(14)", "vidya(30)"],
  mcginley: ["mcginley(14)", "mcginley(25)"],
  kalman_ma: ["kalman()", "kalman(sharp=40, k_period=0.5)"],
  mom: ["mom(10)", "mom(21)"],
  stoch_rsi: ["stoch_rsi_k(14)", "stoch_rsi_d(14)", "stoch_rsi_k(21, fast_k_period=7)", "stoch_rsi_d(21, fast_k_period=7, fast_d_period=5)"],
  cmo: ["cmo(14)", "cmo(9)"],
  mfi: ["mfi(14)", "mfi(10)"],
  trix: ["trix(15)", "trix(9)"],
  ppo: ["ppo(12, 26)", "ppo(fast_period=5, slow_period=35)"],
  ult_osc: ["ult_osc(7, 14, 28)", "ult_osc(period1=5, period2=10, period3=20)"],
  fisher: ["fisher(9)", "fisher(9, type='trigger')", "fisher(14)"],
  connors_rsi: ["connors_rsi(3, 2, 100)", "connors_rsi(rsi_period=5, streak_period=3, rank_period=50)"],
  ewo: ["ewo()", "ewo(sma1_length=8, sma2_length=21, source='HL2', use_percent=False)"],
  coppock: ["coppock(10, 14, 11)", "coppock(wma_period=8, roc1=12, roc2=9)"],
  elder_ray: ["elder_bull(13)", "elder_bear(13)", "elder_bull(period=21)"],
  klinger: ["klinger(34, 55, 13)", "klinger_signal(34, 55, 13)", "klinger_signal(fast=20, slow=40, signal=9)"],
  kalman_roc_stoch: ["kalman_roc_stoch()", "kalman_roc_stoch(ma_type='EMA', smooth_len=8, kal_src='HLC3', roc_len=5)"],
  obv_macd: ["obv_macd()", "obv_macd(ma_type='EMA', ma_len=12, window_len=20)"],
  my_smoothed_rsi: ["my_smoothed_rsi(14)", "my_smoothed_rsi(21, smooth=5)"],
  trend_magic: ["trend_magic()", "trend_magic(cci_period=14, atr_multiplier=2, atr_period=10, price_type='HLC')"],
  ma_slopes: ["slope_sma(timeperiod=20)", "slope_ema(timeperiod=50)", "slope_hma(timeperiod=14)"],
  linear_reg_slope: ["linear_reg_slope(14)", "linear_reg_slope(30)"],
  natr: ["natr(14)", "natr(7)"],
  stddev: ["stddev(20)", "stddev(10, 2)"],
  anchored_vwap: ["anchored_vwap()"],
  volume_ratio: ["volume_ratio(20)", "volume_ratio(50)"],
  ad: ["ad()"],
  cmf: ["cmf(20)", "cmf(10)"],
  chaikin_osc: ["chaikin_osc(3, 10)", "chaikin_osc(fast=5, slow=20)"],
  rolling_median: ["rolling_median(20)", "rolling_median(timeperiod=50)"],
  mad: ["mad(20)", "mad(timeperiod=10)"],
  ma_spread_zscore: ["ma_spread_zscore()", "ma_spread_zscore(ma_length=50, ma_type='EMA', use_percent=True, spread_mean_window=100)"],
  pivot_sr: ["pivot_sr()", "pivot_sr_proximity()", "pivot_sr(left_bars=3, right_bars=3, buffer_percent=1)", "pivot_sr_proximity(left_bars=3, right_bars=3, proximity_threshold=2)"],
  auto_trendlines: ["auto_trendline_upper()", "auto_trendline_lower()", "auto_trendline_upper(length=14)"],
};

export const CASES: { id: string; expression: string }[] = [
  ...MA_TYPES.flatMap((t) => [MA(20), MA(37)].map((f) => ({ id: t, expression: f(t) }))),
  ...["rsi(14)", "rsi(9)"].map((expression) => ({ id: "rsi", expression })),
  ...["roc(12)", "roc(25)"].map((expression) => ({ id: "roc", expression })),
  ...["(12, 26, 9)", "(8, 21, 5)", "(fast=8, slow=21, signal=5)"].flatMap((a) => ["macd_line", "macd_signal", "macd_histogram"].map((f) => ({ id: "macd", expression: f + a }))),
  ...["(20, 2", "(14, 2.5"].flatMap((a) => ["upper", "middle", "lower"].map((t) => ({ id: "bollinger", expression: `bbands${a}, type='${t}')` }))),
  ...["cci(20)", "cci(14)"].map((expression) => ({ id: "cci", expression })),
  ...["willr(14)", "willr(21)"].map((expression) => ({ id: "willr", expression })),
  ...["td_demarker(13)", "td_demarker(8)"].map((expression) => ({ id: "td_demarker", expression })),
  ...["(5, 3, 3)", "(14, 3, 3)"].flatMap((a) => ["stoch_k", "stoch_d"].map((f) => ({ id: "stoch", expression: f + a }))),
  ...Object.keys(CUSTOM_EXPR).map((expression) => ({ id: expression.startsWith("autocorr") ? "autocorr" : expression.startsWith("auto_trendline") ? "auto_trendlines" : "stoch", expression })),
  // Pine's Slow Stochastic, Charts' Slow Stochastic with %K smoothed by 3 (step 5).
  ...["(14, 3)", "(smooth_k=9, smooth_d=5)"].flatMap((a) => ["slow_stoch_k", "slow_stoch_d"].map((f) => ({ id: "stoch", expression: f + a }))),
  ...["(14)", "(10)"].flatMap((a) => ["adx", "plus_di", "minus_di"].map((f) => ({ id: "adx", expression: f + a }))),
  ...["aroon_osc(14)", "aroon_osc(25)", "aroon_up(14)", "aroon_up(25)", "aroon_down(14)", "aroon_down(25)"].map((expression) => ({ id: "aroon", expression })),
  ...["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)", "harsi_charts_rsi(timeperiod=7, candle_smoothing=3)"].map((expression) => ({ id: "harsi_charts", expression })),
  // Charts' Simple RSI, and its %K and %D (one-indicator-library-plan.md, step 3 part 2 batch C).
  ...["harsi_charts_rsi(14, rsi_type='simple')", "harsi_charts_rsi(timeperiod=9, candle_smoothing=2, scale=50, rsi_type='simple')",
    "harsi_charts_k(14)", "harsi_charts_k(stoch_length=10, smooth_k=5, candle_smoothing=3)", "harsi_charts_k(21, 1)",
    "harsi_charts_d(14)", "harsi_charts_d(10, 5, 3, 4)", "harsi_charts_d(stoch_length=21, smooth_k=1, smooth_d=1)"].map((expression) => ({ id: "harsi_charts", expression })),
  ...["(period=14, smoothing=1)", "(period=7, smoothing=3)"].flatMap((a) => ["harsi_close", "harsi_rsi", "harsi_flip"].map((f) => ({ id: "harsi_alert", expression: f + a }))),
  ...["(14)", "(7, 3)", "(period=10, smoothing=2)"].flatMap((a) => ["harsi_open", "harsi_high", "harsi_low"].map((f) => ({ id: "harsi_alert", expression: f + a }))),
  ...["(period=9, ma_type='EMA', harsi_period=14, smoothing=1)", "(period=20, ma_type='SMA', harsi_period=7, smoothing=3)",
    "(period=16, ma_type='HMA', harsi_period=14, smoothing=2)", "(period=10, ma_type='WMA', harsi_period=14, smoothing=1)",
    "(period=14, ma_type='RMA', harsi_period=21, smoothing=1)"].map((a) => ({ id: "harsi_alert", expression: `harsi_ma${a}` })),
  ...["keltner_upper", "keltner_middle", "keltner_lower"].map((f) => ({ id: "keltner", expression: `${f}(20, 2, 10)` })),
  ...["(20)", "(55)"].flatMap((a) => ["donchian_upper", "donchian_lower", "donchian_basis"].map((f) => ({ id: "donchian", expression: f + a }))),
  ...["supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)", "supertrend_line(period=7, multiplier=2, use_hl2=True, use_builtin_atr=True)"].map((expression) => ({ id: "supertrend", expression })),
  ...["sar(0.02, 0.2)", "sar(0.03, 0.3)", "sar_trend(0.02, 0.2)", "sar_trend(0.03, 0.3)"].map((expression) => ({ id: "psar", expression })),
  ...["supertrend(period=10, multiplier=3)", "supertrend(period=7, multiplier=2)"].map((expression) => ({ id: "supertrend", expression })),
  // Ichimoku: unshifted spans (Charts draws them with a displacement of 0) and visual ones (drawn ahead, as Add Alert's
  // cloud conditions read them), the cloud as Add Alert writes it, and the lagging span (Charts' Chikou, drawn back).
  ...["ichimoku_conversion(periods=9)", "ichimoku_conversion(periods=20)", "ichimoku_base(periods=26)", "ichimoku_base(periods=40)",
    "ichimoku_span_a(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26)",
    "ichimoku_span_a(conversion_periods=9, base_periods=26, displacement=26, visual=True)",
    "ichimoku_span_a(conversion_periods=7, base_periods=22, displacement=22, visual=True)",
    "ichimoku_span_b(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26)",
    "ichimoku_span_b(periods=44, displacement=22, visual=True)",
    ...["ichimoku_cloud_top", "ichimoku_cloud_bottom", "ichimoku_cloud_signal"].flatMap((f) => [
      `${f}(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26, visual=True)`,
      `${f}(conversion_periods=7, base_periods=22, span_b_periods=44, displacement=22)`]),
    "ichimoku_lagging(displacement=26, visual=True)"].map((expression) => ({ id: "ichimoku", expression })),
  // Gap 3 (docs/indicator-gaps-plan.md §3.1): each of these takes the other side's form as a setting.
  ...["td_rei(5)", "td_rei(8)", "td_rei(5, filter='off')", "td_rei(timeperiod=8, filter='off')"].map((expression) => ({ id: "td_rei", expression })),
  { id: "vortex", expression: "vortex_plus(14)" }, { id: "vortex", expression: "vortex_minus(14)" },
  { id: "choppiness", expression: "choppiness(14)" },
  { id: "ttm_squeeze", expression: "squeeze_momentum(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)" },
  { id: "ttm_squeeze", expression: "squeeze_momentum(14)" },
  { id: "robust_zscore", expression: "robust_zscore(Close, lookback=63)" },
  ...["winsor_zscore(Close, lookback=63, limit=0.05)", "winsor_zscore(Close, lookback=20, limit=0.1)"].map((expression) => ({ id: "winsor_zscore", expression })),
  ...["entropy(timeperiod=63, bins=8)", "entropy(timeperiod=20, bins=5)"].map((expression) => ({ id: "entropy", expression })),
  ...["zscore(Close, lookback=63)", "zscore(Close, lookback=20)"].map((expression) => ({ id: "zscore", expression })),
  ...["percent_rank(timeperiod=252)", "percent_rank(timeperiod=63)"].map((expression) => ({ id: "percent_rank", expression })),
  ...["skew(timeperiod=63)", "skew(timeperiod=20)"].map((expression) => ({ id: "skew", expression })),
  ...["kurtosis(timeperiod=63)", "kurtosis(timeperiod=20)"].map((expression) => ({ id: "kurtosis", expression })),
  ...["tdst_resistance", "tdst_support", "tdst_resistance(hl='true_range')", "tdst_support(hl='true_range')"].map((expression) => ({ id: "tdst", expression })),
  // Ported from Charts (step 8): positional and named settings, and other than the defaults.
  ...["bb_percent_b(20, 2)", "bb_percent_b(timeperiod=10, std_dev=1.5)"].map((expression) => ({ id: "bb_pctb", expression })),
  ...["bb_width(20, 2)", "bb_width(timeperiod=50, std_dev=2.5)"].map((expression) => ({ id: "bb_width", expression })),
  ...["drawdown(252)", "drawdown(timeperiod=63)"].map((expression) => ({ id: "drawdown", expression })),
  ...["efficiency_ratio(20)", "efficiency_ratio(timeperiod=10)"].map((expression) => ({ id: "eff_ratio", expression })),
  ...["vhf(28)", "vhf(timeperiod=12)"].map((expression) => ({ id: "vhf", expression })),
  ...["minmax_norm(63)", "minmax_norm(timeperiod=20)"].map((expression) => ({ id: "minmax", expression })),
  ...["iqr_position(63)", "iqr_position(timeperiod=20)"].map((expression) => ({ id: "iqr_pos", expression })),
  ...["rank_roc(63, 10)", "rank_roc(timeperiod=26, lookback=4)"].map((expression) => ({ id: "rank_roc", expression })),
  ...["pctl_dispersion(63, 90, 10)", "pctl_dispersion(timeperiod=20, upper=75, lower=25)"].map((expression) => ({ id: "pctl_disp", expression })),
  ...["band_persistence(63, 20)", "band_persistence(timeperiod=26, pct=10)"].map((expression) => ({ id: "persistence", expression })),
  ...["reg_slope(63)", "reg_slope(timeperiod=20)", "reg_r2(63)", "reg_r2(timeperiod=20)"].map((expression) => ({ id: "reg_slope", expression })),
  ...["trend_template()", "trend_template('weekly')", "trend_template(frame='monthly')", "trend_template(above_low=25, within_high=15, slope_months=2)"].map((expression) => ({ id: "trend_template", expression })),
  ...["frac_diff(0.4)", "frac_diff(1)", "frac_diff(d=0.7)", "frac_diff(0.1)"].map((expression) => ({ id: "frac_diff", expression })),
  // Charts' Heikin-Ashi candles and Fibonacci swing, as numbers (indicator-gaps-plan.md step 4 part 2).
  ...["ha_color()", "ha_flip()", "ha_streak()", "ha_color(smooth='ema', period=10)", "ha_flip(smooth='sma', period=5)",
    "ha_streak(smooth='wma', period=8)", "ha_flip(smooth='ema', period=21)"].map((expression) => ({ id: "heikin_ashi", expression })),
  ...["fib_direction(252)", "fib_depth(252)", "fib_nearest(252)", "fib_direction(lookback=63)", "fib_depth(lookback=100)",
    "fib_nearest(63)"].map((expression) => ({ id: "fib_levels", expression })),
  // Charts' Change Points (CUSUM) as its alarms (indicator-gaps-plan.md step 5).
  ...["cusum_mean()", "cusum_vol()", "cusum_mean(0.5, 5, 100)", "cusum_vol(0.5, 5, 100)", "cusum_mean(k=0.3, h=3, baseline=50)",
    "cusum_vol(k=0.3, h=3, baseline=50)", "cusum_mean(0.2, 2, 30)", "cusum_vol(0.2, 2, 30)"].map((expression) => ({ id: "cusum", expression })),
  // Charts' Bases, read on each bar as known then (indicator-gaps-plan.md step 5).
  ...["base_open()", "base_bars()", "base_break()", "base_open(40)", "base_bars(30, 60, 25)", "base_break(20, 70, 30)",
    "base_top_pct(30, 60, 30)", "base_bottom_pct(30, 60, 30)", "base_open(min_bars=20, tightness=80, max_height=15)",
    "base_break(min_bars=20, tightness=80, max_height=15)", "base_top_pct(min_bars=52, tightness=50, max_height=40)"]
    .map((expression) => ({ id: "bases", expression })),
  // HARSI MTF's own-history deciles (indicator-gaps-plan.md step 5).
  ...["harsi_decile()", "harsi_decile(7, 252)", "harsi_decile(14, 100)", "harsi_decile(timeperiod=5, min_history=40)",
    "harsi_week_decile()", "harsi_week_decile(7, 100)", "harsi_week_decile(timeperiod=10, min_history=60)"]
    .map((expression) => ({ id: "harsi_mtf", expression })),
  // Charts' Major Levels on each bar (indicator-gaps-plan.md step 5).
  ...["major_support_pct()", "major_resistance_pct()", "major_updown()", "major_support_pct(3, 10, 0)",
    "major_resistance_pct(1, 2, 3)", "major_updown(min_turns=2, years=3, swing_atr=4)", "major_support_pct(min_turns=1, years=1, swing_atr=2)"]
    .map((expression) => ({ id: "major_levels", expression })),
  // Charts' Kalman Trend, its noise known at each bar (indicator-gaps-plan.md step 6).
  ...["kalman_trend()", "kalman_trend_upper()", "kalman_trend_lower()", "kalman_trend_slope()", "kalman_trend(20)",
    "kalman_trend_upper(120, 1.5)", "kalman_trend_lower(window=10, band=3)", "kalman_trend_slope(window=200)", "kalman_trend(5, 0.5)"]
    .map((expression) => ({ id: "kalman_charts", expression })),
  // Charts' Trendlines v2 on each bar as it stands then (indicator-gaps-plan.md step 6).
  ...["trendlines_v2_support()", "trendlines_v2_resistance()", "trendlines_v2_break_up()", "trendlines_v2_break_down()",
    "trendlines_v2_support_pct()", "trendlines_v2_resistance_pct()", "trendlines_v2_support(10, 4)", "trendlines_v2_break_up(period=5, pivots=6)",
    "trendlines_v2_resistance_pct(period=30, pivots=2)", "trendlines_v2_break_down(8, 5)", "trendlines_v2_resistance(3, 6)"]
    .map((expression) => ({ id: "trendlines_v2", expression })),
  ...["percentile(252, 50)", "percentile(timeperiod=63, percentile=80)", "percentile(timeperiod=40, percentile=20, method='nearest')"].map((expression) => ({ id: "pctl_bands", expression })),
  ...["reg_residual(63)", "reg_residual(timeperiod=20)"].map((expression) => ({ id: "reg_resid", expression })),
  ...["hurst(252)", "hurst(timeperiod=60)"].map((expression) => ({ id: "hurst", expression })),
  ...["half_life(126)", "half_life(timeperiod=40)"].map((expression) => ({ id: "half_life", expression })),
  ...["autocorr(6, 63)", "autocorr(lag=1, timeperiod=30)", "autocorr(6, 63, source='rsi')", "autocorr(lag=2, timeperiod=40, source='rsi_change', rsi_period=10)"].map((expression) => ({ id: "autocorr", expression })),
  // Indicator Response: on RSI, and as Add Alert writes it, on harsi_rsi (RSI − 50: Charts' RSI input); then each other
  // input Charts offers, and settings other than the defaults.
  ...["rsi(14)", "harsi_rsi(14)"].flatMap((input) => ["ind_response_pctile", "ind_response_ratio", "ind_leg_price_pct", "ind_leg_move", "ind_leg_analogs"]
    .map((f) => ({ id: "ind_response", expression: `${f}(${input}, 500)` }))),
  ...["willr(14)", "cci(20)", "slow_stoch_k(14)", "harsi_charts_rsi(14)", "harsi_charts_k(14)", "harsi_charts_k(9)", "Close"].map((input) => ({ id: "ind_response", expression: `ind_response_pctile(${input}, 500)` })),
  ...["cci(20)", "harsi_charts_rsi(14)"].map((input) => ({ id: "ind_response", expression: `ind_leg_move(${input}, 500)` })),
  { id: "ind_response", expression: "ind_response_pctile(rsi(21), 250, 5)" },
  { id: "ind_response", expression: "ind_response_ratio(rsi(14), history=300, tol=0.3, min_analogs=5)" },
  ...["(ma_type='EMA', period=50, slope_lookback=3)", "(ma_type='SMA', period=20, slope_lookback=5)"].flatMap((a) =>
    ["ma", "slope", "curve", "turn_up", "turn_dn", "bend_up", "bend_dn"].map((o) => ({ id: "ma_slope_curve", expression: `ma_slope_curve_${o}${a}` }))),
  // The other MA types Charts' MA Slope and the engine compute alike (one-indicator-library-plan.md, step 3 part 2 batch B).
  ...["WMA", "HMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"].flatMap((t) =>
    ["ma", "slope", "turn_up"].map((o) => ({ id: "ma_slope_curve", expression: `ma_slope_curve_${o}(ma_type='${t}', period=20, slope_lookback=3)` }))),
  ...["(fast=12, slow=26, signal=9, lookback=6)", "(fast=8, slow=21, signal=5, lookback=4)", "(fast=12, slow=26, signal=9, lookback=6, break_rule='close')"].flatMap((a) =>
    ["line", "signal", "support", "resistance", "support_count", "resistance_count", "break_down", "break_up", "new_level"].map((o) => ({ id: "macd_sr", expression: `macd_sr_${o}${a}` }))),
  ...["td_setup", "td_perfection", "td_countdown", "td_countdown(flavor='standard')", "td_countdown(deferral='off')", "td_countdown(flavor='aggressive')"].map((expression) => ({ id: "td_sequential", expression })),
  { id: "td_combo", expression: "td_combo" },
  ...["atr(14)", "atr(21)"].map((expression) => ({ id: "atr", expression })),
  { id: "obv", expression: "obv" },
  ...["vwap(20)", "vwap(10)"].map((expression) => ({ id: "vwap", expression })),
  ...["ma_distance_pct(200, ma_type='SMA')", "ma_distance_pct(50)", "ma_distance_pct(50, sign='signed')", "ma_distance_pct(200, ma_type='SMA', sign='signed')"].map((expression) => ({ id: "ma_distance", expression })),
  ...["hist_vol(timeperiod=21)", "hist_vol(timeperiod=63)", "hist_vol(21, 52)", "hist_vol(timeperiod=63, annual=12)"].map((expression) => ({ id: "hist_vol", expression })),
  // The engine's own indicators on Charts (one-indicator-library step 3 part 3b): drawn by the engine, so these prove
  // the round trip, an alert's call → Charts' settings → the call Charts' indicator sends, at defaults and not.
  ...Object.entries(ENGINE_CASES).flatMap(([id, exprs]) => exprs.map((expression) => ({ id, expression }))),
];

/** The pair as a Charts pair pane's indicators read it (lib/ratioCandles). */
export function ratioOf(a: FixtureSeries, b: FixtureSeries): FixtureSeries {
  const candles = (s: FixtureSeries): OhlcBar[] =>
    s.dates.map((time, i) => ({ time, open: s.bars[i][0], high: s.bars[i][1], low: s.bars[i][2], close: s.bars[i][3], volume: s.bars[i][4] }));
  const r = ratioCandles(candles(a), candles(b));
  return { name: `${a.name}/${b.name}`, dates: r.map((x) => String(x.time)), bars: r.map((x) => [x.open, x.high, x.low, x.close, x.volume ?? 0]) };
}

export function weeklyOf(d: FixtureSeries): FixtureSeries {
  const out: FixtureSeries = { name: `${d.name} weekly`, dates: [], bars: [] };
  let week = "";
  d.dates.forEach((date, i) => {
    const t = new Date(`${date.slice(0, 10)}T00:00:00Z`);
    const monday = new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    const [o, h, l, c, v] = d.bars[i];
    if (monday !== week) {
      week = monday;
      out.dates.push(date);
      out.bars.push([o, h, l, c, v]);
      return;
    }
    const b = out.bars[out.bars.length - 1];
    out.dates[out.dates.length - 1] = date;
    out.bars[out.bars.length - 1] = [b[0], Math.max(b[1], h), Math.min(b[2], l), c, b[4] + v];
  });
  return out;
}

const barsOf = (s: FixtureSeries): OhlcBar[] =>
  s.dates.map((time, i) => ({ time, open: s.bars[i][0], high: s.bars[i][1], low: s.bars[i][2], close: s.bars[i][3], volume: s.bars[i][4] }) as OhlcBar);

/** Charts' lines for one drawn indicator, keyed by time. MAs take ChartPane's own paths (SMA/EMA/HMA from indicators.ts). */
function chartsLines(d: HandoffIndicator, bars: OhlcBar[]): Record<string, Map<string, number>> {
  const keyed = (lines: Record<string, { time: unknown; value: number }[]>) =>
    Object.fromEntries(Object.entries(lines).map(([k, pts]) => [k, new Map(pts.filter((p) => Number.isFinite(p.value)).map((p) => [String(p.time), p.value]))]));
  if (d.kind === "ma") {
    const pts = bars.map((b) => ({ time: b.time, value: b.close }));
    const core = { sma: computeSMA, ema: computeEMA, hma: computeHMA }[d.maType];
    if (core) return keyed({ ma: core(pts as any, d.period) as any });
    // ChartPane's extra MAs on a stock's candles: FRAMA and T3 take candleMaOptions there.
    const v = computeMaByType(bars.map((b) => b.close), d.period, d.maType.toUpperCase() as MaType, candleMaOptions(bars.map((b) => b.high), bars.map((b) => b.low)));
    return keyed({ ma: bars.flatMap((b, i) => (v[i] != null && Number.isFinite(v[i]) ? [{ time: b.time, value: v[i] as number }] : [])) });
  }
  if (d.kind === "builtin") {
    const id = { bollinger: "bb" }[d.key as string] ?? d.key;
    return keyed(computeLines(id, bars, d.params) as any);
  }
  if (d.kind === "registry") return keyed(computeLines(d.id, bars, d.params) as any);
  throw new Error(`can't compute ${JSON.stringify(d)}`);
}

const tail = (v: (number | null)[], keep: number) =>
  v.slice(-keep).map((x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Number(x.toPrecision(12))));

export function caseOf(c: { id: string; expression: string }, series: FixtureSeries[], keeps: number[]): ParityCase {
  const fn = /^([a-z_][a-z0-9_]*)/.exec(c.expression)![1];
  if (CUSTOM_EXPR[c.expression]) {
    const runs = series.map((s) => CUSTOM_EXPR[c.expression](barsOf(s)));
    return { id: c.id, expression: c.expression, charts: runs[0].label, values: runs.map((r, k) => tail(r.values, keeps[k])) };
  }
  if (CUSTOM[fn]) {
    const runs = series.map((s) => CUSTOM[fn](barsOf(s), c.expression));
    return { id: c.id, expression: c.expression, charts: runs[0].label, values: runs.map((r, k) => tail(r.values, keeps[k])), ...(runs[0].sparse ? { sparse: true as const } : {}) };
  }
  const call = operandDrawing(c.expression);
  const drawn = call?.drawn;
  if (!drawn || typeof drawn === "string") throw new Error(`${c.expression}: Charts draws nothing (${drawn ?? "no call"})`);
  const line = call!.line;
  if (!line || line === "marks" || line.startsWith("!") || (line.startsWith("=") && !DERIVED[line])) {
    throw new Error(`${c.expression}: the list names no line of Charts' to read (${line ?? "none"}): read it in CUSTOM`);
  }
  const derived = DERIVED[line];
  // Charts draws Ichimoku's lagging span (the close) `displacement` bars back; the engine reads it on its own bar. (The
  // spans the hand-off draws where the engine reads them.)
  const shift = line === "=lagging" && drawn.kind === "registry" ? -(drawn.params.displacement ?? 26) : 0;
  const values = series.map((s, si) => {
    const lines = chartsLines(drawn, barsOf(s));
    const at = (t: string) => (derived ? derived.at(lines, t) : lines[line]?.get(t));
    const out: (number | null)[] = [];
    for (let i = s.dates.length - keeps[si]; i < s.dates.length; i++) {
      const t = shift ? s.dates[i + shift] : s.dates[i];
      const v = t === undefined ? undefined : at(t);
      out.push(v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(12)));
    }
    return out;
  });
  const label = drawn.kind === "ma" ? `ma:${drawn.maType} ${drawn.period}` : `${drawn.kind}:${"id" in drawn ? drawn.id : (drawn as any).key} ${JSON.stringify((drawn as any).params)}`;
  return { id: c.id, expression: c.expression, charts: `${label} ${derived ? derived.name : line}${shift ? ` (drawn ${-shift} bars back)` : ""}`, values };
}

export function buildFixture(base: FixtureSeries[], ratio?: FixtureSeries): ParityFixture {
  const pair = ratio ?? ratioOf(base[0], base[1]);
  const weekly = weeklyOf(base[0]);
  const ticks = tickSeries();
  const series = [...base, pair, ticks, weekly];
  const keeps = [...base.map(() => KEEP), KEEP, TICKS_KEEP, WEEKLY_KEEP];
  return {
    note: "Generated by reit-viz/scripts/indicator-parity-fixture.ts from Charts' own code: rewrite it with --write when Charts changes. The bars: testdata/viz_parity.json's series, then `ratio`, `ticks` and `weekly`.",
    keep: KEEP,
    ratio: pair,
    ticks,
    ticksKeep: TICKS_KEEP,
    weekly,
    weeklyKeep: WEEKLY_KEEP,
    cases: CASES.map((c) => caseOf(c, series, keeps)),
  };
}

export const serialise = (f: ParityFixture): string =>
  `{\n"note": ${JSON.stringify(f.note)},\n"keep": ${f.keep},\n"ratio": ${JSON.stringify(f.ratio)},\n"ticks": ${JSON.stringify(f.ticks)},\n"ticksKeep": ${f.ticksKeep},\n"weekly": ${JSON.stringify(f.weekly)},\n"weeklyKeep": ${f.weeklyKeep},\n"cases": [\n${f.cases.map((c) => JSON.stringify(c)).join(",\n")}\n]\n}\n`;
export const readParity = (): ParityFixture => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
/** The condition bridge's bars (testdata/viz_parity.json). */
export const bridgeSeries = (): FixtureSeries[] => JSON.parse(fs.readFileSync(path.resolve(path.dirname(FIXTURE), "viz_parity.json"), "utf8")).series;

if (process.argv.includes("--write")) {
  // Charts' indicators are the engine's: they draw only where it is on (Charts' main thread, or here).
  await engineOnNode();
  fs.writeFileSync(FIXTURE, serialise(buildFixture(bridgeSeries())));
  console.log(`wrote ${FIXTURE}`);
}
