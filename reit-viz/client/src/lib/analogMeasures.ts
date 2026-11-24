// What the Analogs tab can match on (docs/indicator-analogs-plan.md §A2). Every
// measure calls an existing compute function, unchanged; this file only gives
// each one a name, its settings and a comparable unit. Prices move over the
// years, so level indicators are compared as a distance from price, not a level.
// Pure, so the worker can use it.
import {
  computeADX, computeATRFromOHLC, computeAroon, computeBollingerBands, computeCCI, computeDonchian,
  computeKeltner, computeMACD, computeMADistance, computeROC, computeRSI, computeRollingAutocorr,
  computeSlowStochastic, computeSupertrend, computeWilliamsR, type DataPoint, type OhlcBar,
} from "@/lib/indicators";
import {
  computeBollingerBandwidth, computeBollingerPctB, computeChoppiness, computeDeMarker, computeEfficiencyRatio,
  computeHalfLife, computeHurst, computeRealizedVol, computeRegSlope, computeRobustZScore, computeRollingDrawdown,
  computeRollingKurtosis, computeRollingPercentile, computeRollingSkew, computeRollingZScore, computeTDREI,
  computeTTMSqueeze, computeVortex,
} from "@/lib/quantIndicators";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { downsampleOhlc, periodKey } from "@/lib/chartFrequency";

export type MatchMode = "near" | "nearPct" | "exact" | "range" | "percentile" | "decile" | "state";
export type ParamValue = number | string;

/** A condition's own timeframe, kept in its params as `tf` so it rides along into
 *  peer bands, rank runs and alerts. Absent = the run's bars. */
export type MeasureTf = "W" | "M";
export const TF_LABEL: Record<MeasureTf, string> = { W: "Weekly", M: "Monthly" };
const TF_FREQ: Record<MeasureTf, "weekly" | "monthly"> = { W: "weekly", M: "monthly" };
export const tfOf = (params: Record<string, ParamValue> | undefined): MeasureTf | null =>
  params?.tf === "W" || params?.tf === "M" ? params.tf : null;
/** `tfAt: "close"` = a week (month) counts on its own last close (Friday's, or the
 *  month-end's) instead of from the next bar. Absent = from the next bar. */
export const tfAtClose = (params: Record<string, ParamValue> | undefined): boolean => !!tfOf(params) && params?.tfAt === "close";
/** "(Fri close)" / "(month-end close)" for names, or "". */
export const tfCloseTag = (tf: MeasureTf) => (tf === "W" ? "(Fri close)" : "(month-end close)");
/** Timeframes coarser than the run's bars: the only ones a condition can pick. */
export function tfChoices(freq: string): MeasureTf[] {
  return freq === "daily" ? ["W", "M"] : freq === "weekly" ? ["M"] : [];
}

export interface MeasureParam {
  key: string;
  label: string;
  def: ParamValue;
  /** Present on a choice; otherwise it's a whole number. */
  options?: readonly string[];
  /** The page supplies the choices. */
  dynamic?: "macro" | "metric";
}

export interface MeasureDef {
  id: string;
  label: string;
  group: string;
  params: MeasureParam[];
  /** Added after a reading, such as %. */
  suffix: string;
  digits: number;
  /** "state" readings are categories: a date matches when it's equal to today. */
  kind: "number" | "state";
  mode: MatchMode;
  width: number;
  /** What each state value means. */
  states?: Record<number, string>;
  /** Readings come from the page, not the price bars. */
  external?: "macro" | "metric";
  series: (bars: OhlcBar[], p: Record<string, ParamValue>) => DataPoint[];
}

const closes = (bars: OhlcBar[]): DataPoint[] => bars.map((b) => ({ time: b.time, value: b.close }));
const num = (v: ParamValue) => Number(v);
const P = (key: string, label: string, def: number): MeasureParam => ({ key, label, def });

/** `a` as a % of the same bar's close. */
function pctOfClose(points: DataPoint[], bars: OhlcBar[]): DataPoint[] {
  const c = new Map(bars.map((b) => [b.time, b.close]));
  const out: DataPoint[] = [];
  for (const p of points) {
    const px = c.get(p.time);
    if (px && px > 0) out.push({ time: p.time, value: (p.value / px) * 100 });
  }
  return out;
}

/** Close's position in a channel: 0 at the lower line, 100 at the upper. */
function channelPosition(upper: DataPoint[], lower: DataPoint[], bars: OhlcBar[]): DataPoint[] {
  const lo = new Map(lower.map((d) => [d.time, d.value]));
  const c = new Map(bars.map((b) => [b.time, b.close]));
  const out: DataPoint[] = [];
  for (const u of upper) {
    const l = lo.get(u.time), px = c.get(u.time);
    if (l == null || px == null || !(u.value > l)) continue;
    out.push({ time: u.time, value: ((px - l) / (u.value - l)) * 100 });
  }
  return out;
}

function spread(a: DataPoint[], b: DataPoint[]): DataPoint[] {
  const m = new Map(b.map((d) => [d.time, d.value]));
  const out: DataPoint[] = [];
  for (const p of a) {
    const v = m.get(p.time);
    if (v != null) out.push({ time: p.time, value: p.value - v });
  }
  return out;
}

const MA_TYPE: MeasureParam = { key: "maType", label: "Type", def: "SMA", options: MA_TYPES };
const ABOVE_BELOW = { 1: "above", [-1]: "below" };

const num1 = (id: string, label: string, group: string, params: MeasureParam[], o: Partial<MeasureDef>, series: MeasureDef["series"]): MeasureDef => ({
  id, label, group, params, suffix: "", digits: 2, kind: "number", mode: "near", width: 1, series, ...o,
});
const PCTILE = { mode: "percentile" as const, width: 10 };

export const MEASURES: MeasureDef[] = [
  // ── Momentum ──
  num1("rsi", "RSI", "Momentum", [P("period", "Period", 14)], { digits: 1, width: 3 }, (b, p) => computeRSI(closes(b), num(p.period))),
  num1("stochk", "Slow Stochastic %K", "Momentum", [P("k", "%K", 14), P("d", "%D", 3), P("slow", "Slowing", 3)], { digits: 1, width: 7 }, (b, p) => computeSlowStochastic(b, num(p.k), num(p.d), num(p.slow)).k),
  num1("williamsr", "Williams %R", "Momentum", [P("period", "Period", 14)], { digits: 1, width: 7 }, (b, p) => computeWilliamsR(b, num(p.period))),
  num1("cci", "CCI", "Momentum", [P("period", "Period", 20)], { digits: 0, width: 25 }, (b, p) => computeCCI(b, num(p.period))),
  num1("roc", "Rate of change", "Momentum", [P("period", "Period", 12)], { suffix: "%", ...PCTILE }, (b, p) => computeROC(closes(b), num(p.period))),
  num1("macdline", "MACD line (% of price)", "Momentum", [P("fast", "Fast", 12), P("slow", "Slow", 26), P("signal", "Signal", 9)], { suffix: "%", ...PCTILE }, (b, p) => pctOfClose(computeMACD(closes(b), num(p.fast), num(p.slow), num(p.signal)).macdLine, b)),
  num1("macdhist", "MACD histogram (% of price)", "Momentum", [P("fast", "Fast", 12), P("slow", "Slow", 26), P("signal", "Signal", 9)], { suffix: "%", digits: 3, ...PCTILE }, (b, p) => pctOfClose(computeMACD(closes(b), num(p.fast), num(p.slow), num(p.signal)).histogram, b)),
  num1("demarker", "DeMarker", "Momentum", [P("period", "Period", 13)], { width: 0.07 }, (b, p) => computeDeMarker(b, num(p.period))),
  num1("tdrei", "TD REI", "Momentum", [P("period", "Period", 5)], { digits: 1, ...PCTILE }, (b, p) => computeTDREI(b, num(p.period))),
  num1("ttmmom", "TTM momentum (% of price)", "Momentum", [P("length", "Length", 20)], { suffix: "%", ...PCTILE }, (b, p) => pctOfClose(computeTTMSqueeze(b, num(p.length)).mom, b)),

  // ── Trend ──
  num1("madist", "Distance from moving average", "Trend", [P("period", "Period", 200), MA_TYPE], { suffix: "%", width: 1.5 }, (b, p) => computeMADistance(b, num(p.period), p.maType as MaType)),
  num1("adx", "ADX", "Trend", [P("period", "Period", 14)], { digits: 1, width: 3 }, (b, p) => computeADX(b, num(p.period)).adx),
  num1("dispread", "+DI minus −DI", "Trend", [P("period", "Period", 14)], { digits: 1, width: 5 }, (b, p) => { const x = computeADX(b, num(p.period)); return spread(x.plusDI, x.minusDI); }),
  num1("aroonosc", "Aroon up minus down", "Trend", [P("period", "Period", 14)], { digits: 0, width: 15 }, (b, p) => { const x = computeAroon(b, num(p.period)); return spread(x.up, x.down); }),
  num1("vortex", "Vortex + minus −", "Trend", [P("period", "Period", 14)], { width: 0.08 }, (b, p) => { const x = computeVortex(b, num(p.period)); return spread(x.plus, x.minus); }),
  num1("regslope", "Trend slope (annualized)", "Trend", [P("window", "Window", 63)], { suffix: "%", digits: 1, ...PCTILE }, (b, p) => computeRegSlope(b, num(p.window)).slope),
  num1("efficiency", "Efficiency ratio", "Trend", [P("period", "Period", 20)], { width: 0.08 }, (b, p) => computeEfficiencyRatio(b, num(p.period))),
  num1("supertrenddist", "Distance from Supertrend", "Trend", [P("period", "Period", 10), P("mult", "Multiplier", 3)], { suffix: "%", width: 1.5 }, (b, p) => {
    const c = new Map(b.map((x) => [x.time, x.close]));
    const out: DataPoint[] = [];
    for (const s of computeSupertrend(b, num(p.period), num(p.mult))) {
      const px = c.get(s.time);
      if (px && s.value > 0) out.push({ time: s.time, value: (px / s.value - 1) * 100 });
    }
    return out;
  }),

  // ── Volatility ──
  num1("atrpct", "ATR (% of price)", "Volatility", [P("period", "Period", 14)], { suffix: "%", ...PCTILE }, (b, p) => pctOfClose(computeATRFromOHLC(b, num(p.period)), b)),
  num1("realizedvol", "Realized volatility", "Volatility", [P("window", "Window", 21)], { suffix: "%", digits: 1, ...PCTILE }, (b, p) => computeRealizedVol(b, num(p.window))),
  num1("bbwidth", "Bollinger bandwidth", "Volatility", [P("period", "Period", 20), P("mult", "Width", 2)], { ...PCTILE }, (b, p) => computeBollingerBandwidth(b, num(p.period), num(p.mult))),
  num1("choppiness", "Choppiness", "Volatility", [P("window", "Window", 14)], { digits: 1, width: 5 }, (b, p) => computeChoppiness(b, num(p.window))),

  // ── Position ──
  num1("bbpctb", "Bollinger %B", "Position", [P("period", "Period", 20), P("mult", "Width", 2)], { width: 0.12 }, (b, p) => computeBollingerPctB(b, num(p.period), num(p.mult))),
  num1("bbpos", "Position in Bollinger Bands", "Position", [P("period", "Period", 20), P("mult", "Width", 2)], { suffix: "%", digits: 0, width: 12 }, (b, p) => { const x = computeBollingerBands(closes(b), num(p.period), num(p.mult)); return channelPosition(x.upper, x.lower, b); }),
  num1("keltnerpos", "Position in Keltner Channel", "Position", [P("period", "Period", 20), P("mult", "Width", 2)], { suffix: "%", digits: 0, width: 12 }, (b, p) => { const x = computeKeltner(b, num(p.period), num(p.mult)); return channelPosition(x.upper, x.lower, b); }),
  num1("donchianpos", "Position in Donchian Channel", "Position", [P("period", "Period", 20)], { suffix: "%", digits: 0, width: 12 }, (b, p) => { const x = computeDonchian(b, num(p.period)); return channelPosition(x.upper, x.lower, b); }),
  num1("drawdown", "Drawdown from high", "Position", [P("window", "Window", 252)], { suffix: "%", digits: 1, width: 3 }, (b, p) => computeRollingDrawdown(b, num(p.window))),
  num1("pctrank", "Price percentile", "Position", [P("window", "Window", 252)], { digits: 0, width: 8 }, (b, p) => computeRollingPercentile(b, num(p.window))),
  num1("zscore", "Z-score", "Position", [P("window", "Window", 63)], { width: 0.3 }, (b, p) => computeRollingZScore(b, num(p.window))),
  num1("robustz", "Robust z-score", "Position", [P("window", "Window", 63)], { width: 0.3 }, (b, p) => computeRobustZScore(b, num(p.window))),

  // ── Statistics ──
  num1("hurst", "Hurst exponent", "Statistics", [P("window", "Window", 252)], { width: 0.05 }, (b, p) => computeHurst(b, num(p.window))),
  num1("halflife", "Mean-reversion half-life", "Statistics", [P("window", "Window", 126)], { digits: 1, ...PCTILE }, (b, p) => computeHalfLife(b, num(p.window))),
  num1("skew", "Skew of returns", "Statistics", [P("window", "Window", 63)], { ...PCTILE }, (b, p) => computeRollingSkew(b, num(p.window))),
  num1("kurtosis", "Kurtosis of returns", "Statistics", [P("window", "Window", 63)], { ...PCTILE }, (b, p) => computeRollingKurtosis(b, num(p.window))),
  num1("autocorr", "Autocorrelation", "Statistics", [P("lag", "Lag", 6), P("window", "Window", 63)], { width: 0.1 }, (b, p) => computeRollingAutocorr(b, "returns", num(p.lag), num(p.window))),

  // ── State ──
  num1("supertrend", "Supertrend direction", "State", [P("period", "Period", 10), P("mult", "Multiplier", 3)], { kind: "state", mode: "state", width: 0, digits: 0, states: { 1: "up", [-1]: "down" } }, (b, p) => computeSupertrend(b, num(p.period), num(p.mult)).map((s) => ({ time: s.time, value: s.trend }))),
  num1("abovema", "Price vs moving average", "State", [P("period", "Period", 200), MA_TYPE], { kind: "state", mode: "state", width: 0, digits: 0, states: ABOVE_BELOW }, (b, p) => computeMADistance(b, num(p.period), p.maType as MaType).map((d) => ({ time: d.time, value: d.value >= 0 ? 1 : -1 }))),
  num1("squeeze", "TTM squeeze", "State", [P("length", "Length", 20)], { kind: "state", mode: "state", width: 0, digits: 0, states: { 1: "on", 0: "off" } }, (b, p) => { const x = computeTTMSqueeze(b, num(p.length)); return x.mom.map((m, i) => ({ time: m.time, value: x.sqzOn[i] ? 1 : 0 })); }),
];

// Not technical, so not computed from bars: the page loads them and carries them
// onto the bars with carryOnto.
MEASURES.push(
  num1("macro", "Macro series", "Macro and fundamentals", [{ key: "series", label: "Series", def: "DGS10", dynamic: "macro" }, P("change", "Change over bars (0 = level)", 0)], { external: "macro", ...PCTILE }, () => []),
  num1("metric", "Workbook metric", "Macro and fundamentals", [{ key: "metric", label: "Metric", def: "P/FFO (FY1)", dynamic: "metric" }], { external: "metric", ...PCTILE }, () => []),
);

export const MEASURE_BY_ID = new Map(MEASURES.map((m) => [m.id, m]));
export const MEASURE_GROUPS = [...new Set(MEASURES.map((m) => m.group))];

export function defaultParams(m: MeasureDef): Record<string, ParamValue> {
  return Object.fromEntries(m.params.map((p) => [p.key, p.def]));
}

/** "RSI 14", "Distance from moving average 200 SMA", "Weekly RSI 14". */
export function measureName(m: MeasureDef, params: Record<string, ParamValue>): string {
  if (m.id === "metric") return String(params.metric ?? m.label);
  if (m.id === "macro") return `${params.series}${Number(params.change) > 0 ? ` change over ${params.change} bars` : ""}`;
  const bits = m.params.map((p) => params[p.key] ?? p.def).join(" / ");
  const tf = m.external ? null : tfOf(params);
  const name = bits ? `${m.label} ${bits}` : m.label;
  return tf ? `${TF_LABEL[tf]} ${name}${tfAtClose(params) ? ` ${tfCloseTag(tf)}` : ""}` : name;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** The date the bar after the last one would carry: the next weekday for daily bars,
 *  a week on for weekly bars. Only its calendar period matters. */
function nextBarDate(bars: OhlcBar[]): string {
  const n = bars.length;
  const t = Date.parse(`${bars[n - 1].time}T00:00:00Z`);
  const gap = n > 1 ? (t - Date.parse(`${bars[n - 2].time}T00:00:00Z`)) / 864e5 : 1;
  if (gap > 5) return isoDay(t + 7 * 864e5);
  let d = t + 864e5;
  while ([0, 6].includes(new Date(d).getUTCDay())) d += 864e5;
  return isoDay(d);
}

/** A measure's readings on `bars`. With a coarser timeframe in params (`tf`), the
 *  measure runs on weekly or monthly bars, built exactly like the Charts W / M bars
 *  (lib/chartFrequency), and each bar gets the LAST COMPLETED week's or month's
 *  value: a week isn't finished on any of its own days, so it counts from the next
 *  bar on (the same timing as lib/completedWeeks and the MTF Deciles tab). Bars
 *  already that coarse are complete when they print, so they're used as they are.
 *
 *  `tfAt: "close"` also counts a week on its own last bar (normally Friday): that
 *  bar's close IS the week's close, so no later price is used. Whether a bar is its
 *  week's last is a calendar fact: the next bar falls in a new week, or, on the
 *  newest bar, the next weekday does (so a Friday close counts; a Thursday before a
 *  Good Friday only counts once the next bar arrives). Month-ends work the same way. */
export function measureSeries(m: MeasureDef, bars: OhlcBar[], params: Record<string, ParamValue>): DataPoint[] {
  const tf = m.external ? null : tfOf(params);
  if (!tf) return m.series(bars, params);
  const freq = TF_FREQ[tf];
  const coarse = downsampleOhlc(bars, freq);
  if (coarse.length >= bars.length) return m.series(bars, params);
  // Which coarse bar each bar belongs to (same keys downsampleOhlc groups by).
  const groupOf = new Int32Array(bars.length);
  let g = -1, cur = "";
  for (let i = 0; i < bars.length; i++) {
    const k = periodKey(String(bars[i].time), freq);
    if (k !== cur || g < 0) { g++; cur = k; }
    groupOf[i] = g;
  }
  const at = new Map(m.series(coarse, params).map((p) => [String(p.time), p.value]));
  const vals = coarse.map((b) => at.get(String(b.time)));
  const atClose = params.tfAt === "close";
  const n = bars.length;
  const lastDone = atClose && periodKey(nextBarDate(bars), freq) !== periodKey(String(bars[n - 1].time), freq);
  const out: DataPoint[] = [];
  for (let i = 0; i < n; i++) {
    const ownDone = atClose && (i + 1 < n ? groupOf[i + 1] !== groupOf[i] : lastDone);
    const k = ownDone ? groupOf[i] : groupOf[i] - 1;
    const v = k >= 0 ? vals[k] : undefined;
    if (v != null && Number.isFinite(v)) out.push({ time: bars[i].time, value: v });
  }
  return out;
}

const DAY = 86400000;

/** Days until a value of this frequency was public. A monthly figure dated the
 *  1st isn't known on the 1st, so it can't count as known then. */
export function publicationLagDays(freq: string | undefined): number {
  switch ((freq ?? "D").toUpperCase()[0]) {
    case "W": return 7;
    case "M": return 45;
    case "Q": return 100;
    default: return 1;
  }
}

/** Last value known on each bar date. Older than maxAgeDays counts as no reading. */
export function carryOnto(times: string[], points: { time: string; value: number }[], lagDays = 0, maxAgeDays = Infinity): DataPoint[] {
  const known = points
    .filter((p) => Number.isFinite(p.value))
    .map((p) => ({ at: Date.parse(p.time) + lagDays * DAY, value: p.value }))
    .sort((a, b) => a.at - b.at);
  const out: DataPoint[] = [];
  let k = -1;
  for (const time of times) {
    const t = Date.parse(time);
    while (k + 1 < known.length && known[k + 1].at <= t) k++;
    if (k >= 0 && t - known[k].at <= maxAgeDays * DAY) out.push({ time, value: known[k].value });
  }
  return out;
}

/** Change over `bars` bars. */
export function changeOver(points: DataPoint[], bars: number): DataPoint[] {
  if (!(bars > 0)) return points;
  return points.slice(bars).map((p, i) => ({ time: p.time, value: p.value - points[i].value }));
}

/** A reading as it should appear on the page. */
export function formatReading(m: MeasureDef, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (m.kind === "state") return m.states?.[v] ?? String(v);
  return `${v.toFixed(m.digits)}${m.suffix}`;
}
