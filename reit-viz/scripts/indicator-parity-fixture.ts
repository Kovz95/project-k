// Number fixtures for the indicator list (docs/indicator-set-parity-plan.md §3.2, step 3): for each engine expression,
// the line Charts draws for it, from Charts' own code. Writes stockalert/expr/testdata/indicator_parity.json.
//   npx tsx --tsconfig tsconfig.json scripts/indicator-parity-fixture.ts --write
// Read by scripts/indicator-parity.test.ts (is it still what Charts computes?) and
// stockalert/expr/indicator_parity_test.go (does the engine agree where the list says `same`, and differ where it says
// `differs`?).
//
// What Charts draws for an expression comes from the alert → Charts hand-off (viz/condition-indicators.ts), the same
// mapping the scan view's presets use, so the fixture proves the lines the scan view draws. Entries the hand-off
// doesn't draw (yet: step 5 makes it read the list) name their Charts indicator here (EXTRA); ChartPane's own paths
// (MAs; ATR, Stochastic, OBV and VWAP from lib/candleIndicators, on the stock's candles) and the indicators Charts
// draws as a level book or markers are read per bar (CUSTOM, CUSTOM_EXPR).
// The bars are the condition bridge's three sets (testdata/viz_parity.json), their first two as a pair (ratio candles
// by the engine's rule, indicator.RatioOHLCV) and the first by week, the last two stored here.
import fs from "node:fs";
import path from "node:path";
import { conditionCalls } from "@/stock-alerts/viz/condition-indicators";
import { computeLines, type OhlcBar } from "@/lib/indicatorCompute";
import { computeSMA, computeEMA, computeHMA } from "@/lib/indicators";
import { atrLine, obvLine, stochLines, vwapLine } from "@/lib/candleIndicators";
import { candleMaOptions, computeMaByType, type MaType } from "@/lib/maEngine";
import type { HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { computeMaSlopeSeries, defaultMaSlopeParams } from "@/lib/maSlope";
import { computeMacdSr, macdSrLevelsAt } from "@/lib/macdSrLevels";
import { computeTDSequential } from "@/lib/quantIndicators";
import { harsiAlert, HARSI_ALERT_MA_TYPES } from "@/lib/harsiAlert";
// Types only: importing the bridge's script would run its own --write.
import type { FixtureSeries } from "./condition-bridge-fixture";

export const FIXTURE = path.resolve(import.meta.dirname, "../../stockalert/expr/testdata/indicator_parity.json");
/** Bars compared at the end of each series: long past every warm-up on 900 bars. */
export const KEEP = 150;
/** The weekly set (the first series by week, 188 bars) is short: recursive lines (EMA-based, Wilder) still carry how
 *  each side seeded them, about 1e-4 on its last bars. So it's compared on its last 20 bars to 1e-3: wide enough for a
 *  seed, too narrow for a different formula (T3's input 3e-3, HMA's rounding 5e-3, √52 against √252 a factor of 2.2). */
export const WEEKLY_KEEP = 20;

export interface ParityCase {
  /** The list's entry (shared/indicatorCatalog.json). */
  id: string;
  /** The engine's operand, read with [-1]. */
  expression: string;
  /** What Charts drew, for messages: `registry:keltner {...} l1`. */
  charts: string;
  /** Per series (the bridge's three, the pair, then the first by week), the last KEEP bars (WEEKLY_KEEP on the weekly
   *  set); null where Charts draws nothing. */
  values: (number | null)[][];
  /** Charts marks only some bars (TD countdowns): compared there, however few. */
  sparse?: true;
}
export interface ParityFixture {
  note: string;
  keep: number;
  /** The pair's ratio candles: name, dates, [open, high, low, close, volume]. */
  ratio: FixtureSeries;
  /** The first series by week (Monday to Sunday, dated its last session): Charts reads some things off the bars'
   *  spacing (realized volatility annualizes by it). */
  weekly: FixtureSeries;
  weeklyKeep: number;
  cases: ParityCase[];
}

/** Which of Charts' lines is the engine function's (keys as computeLines gives them). */
const LINE: Record<string, string | ((l: Record<string, Map<string, number>>, t: string) => number | undefined)> = {
  rsi: "rsi", roc: "roc",
  macd_line: "macd", macd_signal: "signal", macd_histogram: "hist",
  cci: "l0", willr: "l0", td_demarker: "l0",
  stoch_k: "k", stoch_d: "d",
  adx: "adx", plus_di: "plus", minus_di: "minus",
  aroon_osc: (l, t) => { const u = l.up?.get(t), d = l.down?.get(t); return u === undefined || d === undefined ? undefined : u - d; },
  harsi_charts_rsi: "rsi",
  harsi_close: "close", harsi_rsi: "rsi", harsi_ma: "ma",
  keltner_middle: "l0", keltner_upper: "l1", keltner_lower: "l2",
  donchian_upper: "l0", donchian_lower: "l1", donchian_basis: "l2",
  supertrend_line: "l0", sar: "l0",
  ichimoku_conversion: "l0", ichimoku_base: "l1", ichimoku_lagging: "l2", ichimoku_span_b: "l3", ichimoku_span_a: "l4",
  // The cloud from Charts' two spans (Senkou A l4, Senkou B l3): its top, its bottom, and its colour (A above B: 1).
  ichimoku_cloud_top: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : Math.max(a, b); },
  ichimoku_cloud_bottom: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : Math.min(a, b); },
  ichimoku_cloud_signal: (l, t) => { const a = l.l4?.get(t), b = l.l3?.get(t); return a === undefined || b === undefined ? undefined : a > b ? 1 : a < b ? -1 : 0; },
  td_rei: "l0", vortex_plus: "plus", vortex_minus: "minus", choppiness: "l0", squeeze_momentum: "l0",
  robust_zscore: "l0", winsor_zscore: "l0", entropy: "l0", tdst_resistance: "l0", tdst_support: "l1",
  ind_response_pctile: "l0", ind_response_ratio: "l0", ind_leg_price_pct: "l0", ind_leg_move: "l0", ind_leg_analogs: "l0",
  hist_vol: "l0", zscore: "l0", percent_rank: "l0", skew: "l0", kurtosis: "l0", ma_distance_pct: "l0",
};
/** bbands names its line with type=. */
const bandLine = (expr: string) => ({ upper: "upper", middle: "basis", lower: "lower" })[/type\s*=\s*'(\w+)'/.exec(expr)?.[1] ?? "middle"] ?? "basis";

/** Entries the hand-off doesn't draw yet: their Charts indicator, named here. */
const EXTRA: Record<string, (expr: string) => HandoffIndicator> = {
  td_rei: (e) => ({ kind: "registry", id: "tdrei", params: { period: first(e) } }),
  vortex_plus: (e) => ({ kind: "registry", id: "vortex", params: { period: first(e) } }),
  vortex_minus: (e) => ({ kind: "registry", id: "vortex", params: { period: first(e) } }),
  choppiness: (e) => ({ kind: "registry", id: "choppiness", params: { period: first(e) } }),
  // Charts' squeeze has one length for both bands.
  squeeze_momentum: (e) => {
    const k = kw(e);
    if (k.bb_length !== k.kc_length) throw new Error(`${e}: Charts' TTM Squeeze takes one length`);
    return { kind: "registry", id: "ttmsqueeze", params: { length: Number(k.bb_length), bbMult: Number(k.bb_mult), kcMult: Number(k.kc_mult) } };
  },
  robust_zscore: (e) => ({ kind: "registry", id: "robustz", params: { window: Number(kw(e).lookback) } }),
  winsor_zscore: (e) => ({ kind: "registry", id: "winsorz", params: { window: Number(kw(e).lookback), clipPct: Math.round(Number(kw(e).limit) * 1e6) / 1e4 } }),
  entropy: (e) => ({ kind: "registry", id: "entropy", params: { window: Number(kw(e).timeperiod), bins: Number(kw(e).bins) } }),
  tdst_resistance: () => ({ kind: "registry", id: "tdst", params: {} }),
  tdst_support: () => ({ kind: "registry", id: "tdst", params: {} }),
  hist_vol: (e) => ({ kind: "registry", id: "realizedvol", params: { window: Number(kw(e).timeperiod) } }),
  zscore: (e) => ({ kind: "registry", id: "zscore", params: { window: Number(kw(e).lookback) } }),
  percent_rank: (e) => ({ kind: "registry", id: "pctrank", params: { window: Number(kw(e).timeperiod) } }),
  skew: (e) => ({ kind: "registry", id: "skew", params: { window: Number(kw(e).timeperiod) } }),
  kurtosis: (e) => ({ kind: "registry", id: "kurtosis", params: { window: Number(kw(e).timeperiod) } }),
  ma_distance_pct: (e) => {
    if (kw(e).ma_type !== "SMA") throw new Error(`${e}: only SMA is mapped`);
    return { kind: "registry", id: "madist", params: { period: first(e), maType: 0 } };
  },
  // Indicator Response on RSI(14) (Charts' source 0, centred on 0; legs don't move with the centre). `show` picks the line.
  ...Object.fromEntries(["ind_response_pctile", "ind_response_ratio", "ind_leg_price_pct", "ind_leg_move", "ind_leg_analogs"].map((f, show) => [f,
    (expr: string): HandoffIndicator => ({ kind: "registry", id: "indresp", params: { source: 0, period: 14, history: Number(/,\s*(\d+)\)/.exec(expr)?.[1] ?? 500), show } })])),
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
const CUSTOM_EXPR: Record<string, (bars: OhlcBar[]) => Custom> = Object.fromEntries(
  ([[14, 3], [9, 5]] as const).flatMap(([k, d]) => (["k", "d"] as const).map((out) => [
    `stoch_${out}(${k}, 1, ${d})`,
    (bars: OhlcBar[]) => perBar(bars, stochLines(bars, k, d)[out], `candleIndicators.stochLines(candles, ${k}, ${d}) ${out} (builtin:stochastic)`),
  ])),
);
const tdMarks = (bars: OhlcBar[], combo: 0 | 1) => {
  const at = new Map(bars.map((b, i) => [String(b.time), i]));
  return computeTDSequential(bars, 0, 0, combo).map((m) => ({ ...m, i: at.get(String(m.time))! }));
};
const CUSTOM: Record<string, (bars: OhlcBar[], expr: string) => Custom> = {
  ...Object.fromEntries(["ma", "slope", "curve", "turn_up", "turn_dn", "bend_up", "bend_dn"].map((out) => [`ma_slope_curve_${out}`, (bars: OhlcBar[], expr: string): Custom => {
    const k = kw(expr);
    const params = { ...defaultMaSlopeParams(k.ma_type as MaType, Number(k.period)), slopeLookback: Number(k.slope_lookback ?? 3) };
    const r = computeMaSlopeSeries(bars.map((b) => b.close), params, { highs: bars.map((b) => b.high), lows: bars.map((b) => b.low) });
    const label = `maSlope.computeMaSlopeSeries ${params.maType} ${params.period} L${params.slopeLookback}`;
    if (out === "ma" || out === "slope") return { label: `${label} ${out}`, values: r[out] };
    if (out === "curve") return { label: `${label} curvature`, values: r.curvature };
    const [kind, direction] = out === "turn_up" ? ["slope", "up"] : out === "turn_dn" ? ["slope", "down"] : out === "bend_up" ? ["curvature", "up"] : ["curvature", "down"];
    const v: (number | null)[] = bars.map((_, i) => (r.warmupIdx < 0 || i < r.warmupIdx ? null : 0));
    for (const e of r.events) if (e.kind === kind && e.direction === direction && v[e.idx] !== null) v[e.idx] = 1;
    return { label: `${label} ${kind} ${direction} events`, values: v };
  }])),
  ...Object.fromEntries(["line", "signal", "support", "resistance", "support_count", "resistance_count", "break_down", "break_up", "new_level"].map((out) => [`macd_sr_${out}`, (bars: OhlcBar[], expr: string): Custom => {
    const k = kw(expr);
    const cfg = { fast: Number(k.fast), slow: Number(k.slow), signal: Number(k.signal), swing: Number(k.lookback) };
    const r = computeMacdSr({ highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close) }, cfg);
    const label = `macdSrLevels.computeMacdSr ${JSON.stringify(cfg)} ${out}`;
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
  harsi_flip: (bars, expr) => {
    const d = conditionCalls(`${expr}[-1] > 0`)[0]?.drawn;
    if (!d || typeof d === "string" || d.kind !== "registry") throw new Error(`${expr}: Charts draws nothing (${d ?? "no call"})`);
    const p = d.params;
    const h = harsiAlert(bars, { period: p.rsiLength, smoothing: p.smoothing, maPeriod: p.maPeriod, maType: HARSI_ALERT_MA_TYPES[p.maType] });
    return { label: `harsiAlert.harsiAlert flip (registry:harsialert ${JSON.stringify(p)})`, values: h.flip };
  },
  // ChartPane's ATR pane, OBV pane and VWAP overlay on a stock's candles and volume (lib/candleIndicators).
  atr: (bars, expr) => perBar(bars, atrLine(bars, first(expr)), `candleIndicators.atrLine(candles, ${first(expr)})`),
  obv: (bars) => perBar(bars, obvLine(bars).line, "candleIndicators.obvLine(candles)"),
  vwap: (bars, expr) => perBar(bars, vwapLine(bars, first(expr)).line, `candleIndicators.vwapLine(candles, ${first(expr)})`),
  // Setup: Charts marks each count 1..9; a bar without a mark is 0 on the engine. Buy counts are positive there.
  td_setup: (bars) => {
    const v: (number | null)[] = bars.map((_, i) => (i < 4 ? null : 0));
    for (const m of tdMarks(bars, 0)) if (m.phase === "setup") v[m.i] = m.side === "buy" ? m.count : -m.count;
    return { label: "quantIndicators.computeTDSequential setup marks", values: v };
  },
  td_perfection: (bars) => {
    const v: (number | null)[] = bars.map((_, i) => (i < 4 ? null : 0));
    for (const m of tdMarks(bars, 0)) if (m.phase === "setup" && m.count === 9 && m.perfected) v[m.i] = m.side === "buy" ? 1 : -1;
    return { label: "quantIndicators.computeTDSequential perfected 9s", values: v };
  },
  // Countdown: Charts marks only the bars that count, so it's compared there (the engine holds the count between).
  ...Object.fromEntries(([["td_countdown", 0], ["td_combo", 1]] as const).map(([fn, combo]) => [fn, (bars: OhlcBar[]): Custom => {
    const v: (number | null)[] = bars.map(() => null);
    for (const m of tdMarks(bars, combo)) if (m.phase === "countdown") v[m.i] = m.side === "buy" ? m.count : -m.count;
    return { label: `quantIndicators.computeTDSequential ${combo ? "combo" : "countdown"} marks`, sparse: true, values: v };
  }])),
};

const MA = (n: number) => (t: string) => `${t}(${n})`;
const MA_TYPES = ["sma", "ema", "wma", "dema", "tema", "kama", "alma", "lsma", "slsma", "hma", "frama", "t3"];
/** Each entry at its usual settings and one other. */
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
  ...Object.keys(CUSTOM_EXPR).map((expression) => ({ id: "stoch", expression })),
  ...["(14)", "(10)"].flatMap((a) => ["adx", "plus_di", "minus_di"].map((f) => ({ id: "adx", expression: f + a }))),
  ...["aroon_osc(14)", "aroon_osc(25)"].map((expression) => ({ id: "aroon", expression })),
  ...["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)", "harsi_charts_rsi(timeperiod=7, candle_smoothing=3)"].map((expression) => ({ id: "harsi_charts", expression })),
  ...["(period=14, smoothing=1)", "(period=7, smoothing=3)"].flatMap((a) => ["harsi_close", "harsi_rsi", "harsi_flip"].map((f) => ({ id: "harsi_alert", expression: f + a }))),
  ...["(period=9, ma_type='EMA', harsi_period=14, smoothing=1)", "(period=20, ma_type='SMA', harsi_period=7, smoothing=3)",
    "(period=16, ma_type='HMA', harsi_period=14, smoothing=2)", "(period=10, ma_type='WMA', harsi_period=14, smoothing=1)",
    "(period=14, ma_type='RMA', harsi_period=21, smoothing=1)"].map((a) => ({ id: "harsi_alert", expression: `harsi_ma${a}` })),
  ...["keltner_upper", "keltner_middle", "keltner_lower"].map((f) => ({ id: "keltner", expression: `${f}(20, 2, 10)` })),
  ...["(20)", "(55)"].flatMap((a) => ["donchian_upper", "donchian_lower", "donchian_basis"].map((f) => ({ id: "donchian", expression: f + a }))),
  ...["supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)", "supertrend_line(period=7, multiplier=2, use_hl2=True, use_builtin_atr=True)"].map((expression) => ({ id: "supertrend", expression })),
  ...["sar(0.02, 0.2)", "sar(0.03, 0.3)"].map((expression) => ({ id: "psar", expression })),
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
  { id: "td_rei", expression: "td_rei(5)" },
  { id: "vortex", expression: "vortex_plus(14)" }, { id: "vortex", expression: "vortex_minus(14)" },
  { id: "choppiness", expression: "choppiness(14)" },
  { id: "ttm_squeeze", expression: "squeeze_momentum(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)" },
  { id: "robust_zscore", expression: "robust_zscore(Close, lookback=63)" },
  ...["winsor_zscore(Close, lookback=63, limit=0.05)", "winsor_zscore(Close, lookback=20, limit=0.1)"].map((expression) => ({ id: "winsor_zscore", expression })),
  ...["entropy(timeperiod=63, bins=8)", "entropy(timeperiod=20, bins=5)"].map((expression) => ({ id: "entropy", expression })),
  ...["zscore(Close, lookback=63)", "zscore(Close, lookback=20)"].map((expression) => ({ id: "zscore", expression })),
  ...["percent_rank(timeperiod=252)", "percent_rank(timeperiod=63)"].map((expression) => ({ id: "percent_rank", expression })),
  ...["skew(timeperiod=63)", "skew(timeperiod=20)"].map((expression) => ({ id: "skew", expression })),
  ...["kurtosis(timeperiod=63)", "kurtosis(timeperiod=20)"].map((expression) => ({ id: "kurtosis", expression })),
  { id: "tdst", expression: "tdst_resistance" }, { id: "tdst", expression: "tdst_support" },
  ...["ind_response_pctile", "ind_response_ratio", "ind_leg_price_pct", "ind_leg_move", "ind_leg_analogs"].map((f) => ({ id: "ind_response", expression: `${f}(rsi(14), 500)` })),
  ...["(ma_type='EMA', period=50, slope_lookback=3)", "(ma_type='SMA', period=20, slope_lookback=5)"].flatMap((a) =>
    ["ma", "slope", "curve", "turn_up", "turn_dn", "bend_up", "bend_dn"].map((o) => ({ id: "ma_slope_curve", expression: `ma_slope_curve_${o}${a}` }))),
  ...["(fast=12, slow=26, signal=9, lookback=6)", "(fast=8, slow=21, signal=5, lookback=4)"].flatMap((a) =>
    ["line", "signal", "support", "resistance", "support_count", "resistance_count", "break_down", "break_up", "new_level"].map((o) => ({ id: "macd_sr", expression: `macd_sr_${o}${a}` }))),
  ...["td_setup", "td_perfection", "td_countdown"].map((expression) => ({ id: "td_sequential", expression })),
  { id: "td_combo", expression: "td_combo" },
  ...["atr(14)", "atr(21)"].map((expression) => ({ id: "atr", expression })),
  { id: "obv", expression: "obv" },
  ...["vwap(20)", "vwap(10)"].map((expression) => ({ id: "vwap", expression })),
  // Listed as `differs`: here so the test says when one starts agreeing.
  { id: "ma_distance", expression: "ma_distance_pct(200, ma_type='SMA')" },
  ...["hist_vol(timeperiod=21)", "hist_vol(timeperiod=63)"].map((expression) => ({ id: "hist_vol", expression })),
];

export function ratioOf(a: FixtureSeries, b: FixtureSeries): FixtureSeries {
  const at = new Map(b.dates.map((d, i) => [d, i]));
  const out: FixtureSeries = { name: `${a.name}/${b.name}`, dates: [], bars: [] };
  a.dates.forEach((d, i) => {
    const j = at.get(d);
    if (j === undefined) return;
    const [o, h, l, c] = b.bars[j];
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) return;
    out.dates.push(d);
    out.bars.push([a.bars[i][0] / o, a.bars[i][1] / h, a.bars[i][2] / l, a.bars[i][3] / c, 0]);
  });
  return out;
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

function caseOf(c: { id: string; expression: string }, series: FixtureSeries[], keeps: number[]): ParityCase {
  const fn = /^([a-z_]+)/.exec(c.expression)![1];
  if (CUSTOM_EXPR[c.expression]) {
    const runs = series.map((s) => CUSTOM_EXPR[c.expression](barsOf(s)));
    return { id: c.id, expression: c.expression, charts: runs[0].label, values: runs.map((r, k) => tail(r.values, keeps[k])) };
  }
  if (CUSTOM[fn]) {
    const runs = series.map((s) => CUSTOM[fn](barsOf(s), c.expression));
    return { id: c.id, expression: c.expression, charts: runs[0].label, values: runs.map((r, k) => tail(r.values, keeps[k])), ...(runs[0].sparse ? { sparse: true as const } : {}) };
  }
  const call = conditionCalls(`${c.expression}[-1] > 0`)[0];
  const drawn = EXTRA[fn]?.(c.expression) ?? call?.drawn;
  if (!drawn || typeof drawn === "string") throw new Error(`${c.expression}: Charts draws nothing (${drawn ?? "no call"})`);
  const line = drawn.kind === "ma" ? "ma" : fn === "bbands" ? bandLine(c.expression) : LINE[fn];
  if (!line) throw new Error(`${c.expression}: which of Charts' lines is ${fn}?`);
  // Charts draws Ichimoku's lagging span (the close) `displacement` bars back; the engine reads it on its own bar. (The
  // spans the hand-off draws where the engine reads them.)
  const shift = fn === "ichimoku_lagging" && drawn.kind === "registry" ? -(drawn.params.displacement ?? 26) : 0;
  const values = series.map((s, si) => {
    const lines = chartsLines(drawn, barsOf(s));
    const at = (t: string) => (typeof line === "function" ? line(lines, t) : lines[line]?.get(t));
    const out: (number | null)[] = [];
    for (let i = s.dates.length - keeps[si]; i < s.dates.length; i++) {
      const t = shift ? s.dates[i + shift] : s.dates[i];
      const v = t === undefined ? undefined : at(t);
      out.push(v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(12)));
    }
    return out;
  });
  const label = drawn.kind === "ma" ? `ma:${drawn.maType} ${drawn.period}` : `${drawn.kind}:${"id" in drawn ? drawn.id : (drawn as any).key} ${JSON.stringify((drawn as any).params)}`;
  return { id: c.id, expression: c.expression, charts: `${label} ${typeof line === "function" ? (fn === "aroon_osc" ? "up-down" : fn.replace(/^ichimoku_/, "")) : line}${shift ? ` (drawn ${-shift} bars back)` : ""}`, values };
}

export function buildFixture(base: FixtureSeries[], ratio?: FixtureSeries): ParityFixture {
  const pair = ratio ?? ratioOf(base[0], base[1]);
  const weekly = weeklyOf(base[0]);
  const series = [...base, pair, weekly];
  const keeps = [...series.slice(0, -1).map(() => KEEP), WEEKLY_KEEP];
  return {
    note: "Generated by reit-viz/scripts/indicator-parity-fixture.ts from Charts' own code: rewrite it with --write when Charts changes. The bars: testdata/viz_parity.json's series, then `ratio`, then `weekly`.",
    keep: KEEP,
    ratio: pair,
    weekly,
    weeklyKeep: WEEKLY_KEEP,
    cases: CASES.map((c) => caseOf(c, series, keeps)),
  };
}

export const serialise = (f: ParityFixture): string =>
  `{\n"note": ${JSON.stringify(f.note)},\n"keep": ${f.keep},\n"ratio": ${JSON.stringify(f.ratio)},\n"weekly": ${JSON.stringify(f.weekly)},\n"weeklyKeep": ${f.weeklyKeep},\n"cases": [\n${f.cases.map((c) => JSON.stringify(c)).join(",\n")}\n]\n}\n`;
export const readParity = (): ParityFixture => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
/** The condition bridge's bars (testdata/viz_parity.json). */
export const bridgeSeries = (): FixtureSeries[] => JSON.parse(fs.readFileSync(path.resolve(path.dirname(FIXTURE), "viz_parity.json"), "utf8")).series;

if (process.argv.includes("--write")) {
  fs.writeFileSync(FIXTURE, serialise(buildFixture(bridgeSeries())));
  console.log(`wrote ${FIXTURE}`);
}
