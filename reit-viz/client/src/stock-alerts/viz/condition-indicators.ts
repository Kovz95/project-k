// An alert's conditions → the indicators viz's Charts draws for them (merge
// plan P7), for "Open in Charts" from the alert pages. Only indicators both
// apps define the same way are carried (viz/condition-bridge.ts and its tests
// compare them), plus the moving averages Charts has. The rest are named in
// `omitted`, so the hand-off says what it left out. The alert app's own HARSI
// (harsi_*) is drawn as Charts' "HARSI (alert version)", a copy of the engine's;
// Charts' own HARSI is computed differently, and is what harsi_charts_* reads.

import type { HandoffFreq, HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { MA_KEYS } from "@/components/ChartPane";
import { getIndicatorDef } from "@/lib/indicatorRegistry";
import { HARSI_ALERT_MA_TYPES } from "@/lib/harsiAlert";

export interface ConditionIndicators {
  indicators: HandoffIndicator[];
  /** Indicators in the conditions that Charts doesn't draw, e.g. ["HARSI"]. */
  omitted: string[];
}

const MA_SET = new Set<string>(MA_KEYS);
const num = (s: string | undefined, d: number) => {
  const n = Number(s);
  return s !== undefined && Number.isFinite(n) && n > 0 ? n : d;
};

/** The bars an alert runs on, as a Charts indicator frequency. */
export function timeframeFreq(timeframe: string | undefined): HandoffFreq | undefined {
  if (timeframe === "1wk" || timeframe === "weekly") return "weekly";
  if (timeframe === "1mo" || timeframe === "monthly") return "monthly";
  return undefined;
}

// ── Reading a condition ─────────────────────────────────────────────────────

interface Call {
  name: string;
  positional: string[];
  named: Record<string, string>;
  /** The `_weekly` on `ema(20)_weekly[-1]`. */
  timeframe?: string;
}

/** Split "14, input=obv(), 3" at its top-level commas. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Every function call in a (lower-case) condition, the ones inside other calls too. */
function callsIn(s: string): Call[] {
  const out: Call[] = [];
  const re = /\b([a-z_][a-z0-9_]*)\(/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[1] === "and" || m[1] === "or" || m[1] === "not") continue;
    let depth = 1, end = re.lastIndex;
    for (; end < s.length && depth > 0; end++) depth += s[end] === "(" ? 1 : s[end] === ")" ? -1 : 0;
    const call: Call = { name: m[1], positional: [], named: {}, timeframe: /^_(hourly|daily|weekly|monthly)\b/.exec(s.slice(end))?.[1] };
    for (const a of splitArgs(s.slice(re.lastIndex, end - 1))) {
      const kw = /^([a-z0-9_]+)\s*=\s*(.*)$/.exec(a);
      if (kw) call.named[kw[1]] = kw[2].replace(/["']/g, "");
      else call.positional.push(a.replace(/["']/g, ""));
    }
    out.push(call);
  }
  return out;
}

/** Functions of another series: what they read is drawn, and they have no line of their own to name. */
const TRANSFORMS = new Set([
  "crossover", "crossunder", "cross", "rising", "falling", "change", "highest", "lowest", "slope", "bars_since", "streak",
  "gap", "gap_pct", "converging", "bars_to_cross", "relative_gap",
]);

/** An average's own settings beyond its length, at the values both apps use. */
const MA_DEFAULTS: Record<string, string[]> = { alma: ["0.85", "6"], lsma: ["0"], slsma: ["0"], t3: ["0.7"], kama: ["0.666", "0.0645"], frama: ["1", "198"] };

/** The statistics the engine computes as Charts does (since 2026-12-15, reit-viz/docs/indicator-set-parity-plan.md §5
 *  step 4): their Charts indicator and name. */
const STATISTICS: Record<string, { id: string; label: string }> = {
  zscore: { id: "zscore", label: "Z-score" },
  robust_zscore: { id: "robustz", label: "Robust z-score" },
  winsor_zscore: { id: "winsorz", label: "Winsorized z-score" },
  percent_rank: { id: "pctrank", label: "Percent rank" },
  skew: { id: "skew", label: "Skew" },
  kurtosis: { id: "kurtosis", label: "Kurtosis" },
  entropy: { id: "entropy", label: "Entropy" },
};
export const STATISTIC_FUNCTIONS: ReadonlySet<string> = new Set(Object.keys(STATISTICS));

/** A statistic on the close, as Charts' indicator at the engine's settings, or why it isn't drawn: Charts' reads the
 *  chart's own close, and its panel takes settings within its limits. The z-scores take their input first and their
 *  lookback second (`zscore(rsi(14), 20)`); the others take only the window positionally (entropy's bins are named). */
function statistic(c: Call): HandoffIndicator | string {
  const { id, label } = STATISTICS[c.name];
  const zFamily = c.name.endsWith("zscore");
  const input = c.named.input ?? (zFamily ? c.positional[0] : undefined);
  if (input !== undefined && input !== "close") return `${label} of another series`;
  const at = zFamily ? 1 : 0;
  // Read as written, not defaulted when odd: the engine would run a 0 or a fraction its own way.
  const given = (v: string | undefined, d: number) => (v === undefined ? d : Number(v));
  const params: Record<string, number> = {
    window: given(c.named[zFamily ? "lookback" : "timeperiod"] ?? c.positional[at], c.name === "percent_rank" ? 252 : 20),
  };
  if (c.name === "winsor_zscore") params.clipPct = Math.round(given(c.named.limit, 0.05) * 1e6) / 1e4;
  if (c.name === "entropy") params.bins = given(c.named.bins, 8);
  if (c.name === "percent_rank") {
    const smoothed = (len: string | undefined, kind: string | undefined, d: number) => given(len, d) >= 2 && !!kind && kind !== "none";
    if (smoothed(c.named.smooth, c.named.smooth_type, 0) || smoothed(c.named.output_smooth_len, c.named.output_smooth, 3)) return `${label}, smoothed`;
  }
  const def = getIndicatorDef(id);
  const ok = !!def && Object.entries(params).every(([k, v]) => {
    const p = def.params.find((x) => x.key === k);
    return !!p && (k === "clipPct" ? Number.isFinite(v) : Number.isInteger(v)) && v >= p.min && v <= p.max;
  });
  return ok ? { kind: "registry", id, params } : `${label} at settings Charts' panel doesn't take`;
}

/** The engine's Ichimoku functions (indicator/ichimoku.go). */
export const ICHIMOKU_FUNCTIONS: ReadonlySet<string> = new Set([
  "ichimoku_conversion", "ichimoku_base", "ichimoku_span_a", "ichimoku_span_b", "ichimoku_lagging",
  "ichimoku_cloud_top", "ichimoku_cloud_bottom", "ichimoku_cloud_signal",
]);
/** The ones that read the leading spans: drawn `displacement` bars ahead only with `visual=True`. */
const ICHIMOKU_SPANS = new Set(["ichimoku_span_a", "ichimoku_span_b", "ichimoku_cloud_top", "ichimoku_cloud_bottom", "ichimoku_cloud_signal"]);

/** Ichimoku at the engine's settings, read as the engine reads them, with its spans drawn where the engine reads them.
 *  The engine takes a span on the bar it is worked out for, or, with `visual=True` (every cloud condition Add Alert
 *  writes), `displacement` bars later, where a chart draws it. Charts draws the spans `displacement` bars ahead, so
 *  an unshifted span is drawn with a displacement of 0. Each function reads only its own keywords (the Tenkan
 *  `periods`, not `conversion_periods`; Span B `periods`, not `span_b_periods`); the others it ignores, and so does
 *  this. A number given by position, or a keyword it doesn't know, leaves the engine's line. */
function ichimokuOf(c: Call, title: string): HandoffIndicator | string {
  const known = new Set(["periods", "conversion_periods", "base_periods", "span_b_periods", "displacement", "visual"]);
  if (c.positional.length || !Object.keys(c.named).every((k) => known.has(k))) return title;
  // Read as written, not defaulted when odd: a displacement of 0 is a real one.
  const given = (k: string, d: number) => (c.named[k] === undefined ? d : Number(c.named[k]));
  const visual = /^true$/i.test(c.named.visual ?? "");
  const displacement = given("displacement", 26);
  const params = {
    conv: c.name === "ichimoku_conversion" ? given("periods", 9) : given("conversion_periods", 9),
    base: c.name === "ichimoku_base" ? given("periods", 26) : given("base_periods", 26),
    spanB: c.name === "ichimoku_span_b" ? given("periods", 52) : given("span_b_periods", 52),
    displacement: ICHIMOKU_SPANS.has(c.name) && !visual ? 0 : displacement,
  };
  const def = getIndicatorDef("ichimoku");
  const ok = !!def && Number.isInteger(displacement) && displacement >= 0 && Object.entries(params).every(([k, v]) => {
    const p = def.params.find((x) => x.key === k);
    return !!p && Number.isInteger(v) && v >= p.min && v <= p.max;
  });
  return ok ? { kind: "registry", id: "ichimoku", params } : "Ichimoku at settings Charts' panel doesn't take";
}

/** The engine's own HARSI functions (`harsi` is harsi_flip's alias). */
export const HARSI_ALERT_FUNCTIONS: ReadonlySet<string> = new Set(["harsi_flip", "harsi", "harsi_close", "harsi_rsi", "harsi_ma"]);

/** The engine's own HARSI as Charts' "HARSI (alert version)" at the engine's settings, or why it isn't drawn. Read as
 *  the parser reads them (expr/parser.go): `period` wins over `timeperiod`; harsi_flip takes the RSI length and the
 *  smoothing positionally, harsi_close and harsi_rsi only the length (a second number is dropped, so the smoothing is
 *  1), and harsi_ma's first number is its MA's length, the RSI's being harsi_period. Every setting is spelled out, so
 *  a condition on the close and one on its MA at the same lengths share a pane. */
function harsiAlertOf(c: Call): HandoffIndicator | string {
  const label = "HARSI (alert version)";
  // Read as written, not defaulted when odd: the engine would run a 0 its own way.
  const given = (v: string | undefined, d: number) => (v === undefined ? d : Number(v));
  const isMa = c.name === "harsi_ma";
  const isFlip = c.name === "harsi_flip" || c.name === "harsi";
  const rsiLength = given(isMa ? c.named.harsi_period : c.named.period ?? c.positional[0] ?? c.named.timeperiod, 14);
  const smoothing = given(isFlip ? c.positional[1] ?? c.named.smoothing : c.named.smoothing, 1);
  const maType = isMa ? (c.named.ma_type ?? "EMA").toUpperCase() : "EMA";
  const maPeriod = isMa ? given(c.named.period ?? c.positional[0], 9) : 9;
  const typeAt = (HARSI_ALERT_MA_TYPES as readonly string[]).indexOf(maType);
  if (typeAt < 0) return `${label} with a ${maType} average`;
  const params = { rsiLength, smoothing, maType: typeAt, maPeriod };
  const def = getIndicatorDef("harsialert");
  const ok = !!def && Object.entries(params).every(([k, v]) => {
    const p = def.params.find((x) => x.key === k);
    return !!p && Number.isInteger(v) && v >= p.min && v <= p.max;
  });
  return ok ? { kind: "registry", id: "harsialert", params } : `${label} at settings Charts' panel doesn't take`;
}

/** What Charts draws for one function, or the name to say wasn't drawn. */
function drawn(c: Call): HandoffIndicator | string {
  const p = (i: number, d: number, ...names: string[]) => num(names.map((n) => c.named[n]).find((v) => v !== undefined) ?? c.positional[i], d);
  const registry = (id: string, params: Record<string, number>): HandoffIndicator => ({ kind: "registry", id, params });
  const input = c.named.input ?? (/^[a-z]/.test(c.positional[0] ?? "") && c.positional[0] !== "df" ? c.positional[0] : undefined);
  const ofPrice = input === undefined || input === "close";
  const title = c.name.toUpperCase();

  if (STATISTICS[c.name]) return statistic(c);
  if (HARSI_ALERT_FUNCTIONS.has(c.name)) return harsiAlertOf(c);
  if (MA_SET.has(c.name)) {
    if (!ofPrice) return `${title} of another series`;
    const at = c.positional[0] === "df" ? 1 : 0;
    const { input: _i, timeperiod: _t, period: _p, length: _l, ...rest } = c.named;
    const extra = [...c.positional.slice(at + 1), ...Object.values(rest)].map((v) => String(Number(v)));
    if (extra.some((v) => !(MA_DEFAULTS[c.name] ?? []).includes(v))) return `${title} with its own settings`;
    return { kind: "ma", maType: c.name, period: p(at, 20, "timeperiod", "period", "length") };
  }
  switch (c.name) {
    case "rsi":
      return ofPrice ? { kind: "builtin", key: "rsi", params: { period: p(0, 14, "timeperiod", "period") } } : "RSI of another series";
    case "roc":
      return ofPrice ? { kind: "builtin", key: "roc", params: { period: p(0, 12, "timeperiod", "period") } } : "ROC of another series";
    case "macd": case "macd_line": case "macd_signal": case "macd_histogram":
      return { kind: "builtin", key: "macd", params: { fast: p(0, 12, "fast_period", "fast"), slow: p(1, 26, "slow_period", "slow"), signal: p(2, 9, "signal_period", "signal") } };
    case "bbands": case "bb":
      return ofPrice ? { kind: "builtin", key: "bollinger", params: { period: p(0, 20, "timeperiod", "period"), mult: p(1, 2, "std_dev") } } : "Bollinger Bands of another series";
    case "obv":
      return { kind: "builtin", key: "obv", params: {} };
    case "adx": case "plus_di": case "minus_di":
      return registry("adx", { period: p(0, 14, "timeperiod", "period") });
    case "cci":
      return registry("cci", { period: p(0, 20, "timeperiod", "period") });
    case "willr":
      return registry("williamsr", { period: p(0, 14, "timeperiod", "period") });
    case "aroon_osc":
      return registry("aroon", { period: p(0, 14, "timeperiod", "period") });
    case "stoch_k": case "stoch_d":
      return registry("slowstoch", { kPeriod: p(0, 5, "fast_k_period"), slowing: p(1, 3, "slow_k_period"), dPeriod: p(2, 3, "slow_d_period") });
    case "slow_stoch_k": case "slow_stoch_d": // its %K smoothing is always 3
      return registry("slowstoch", { kPeriod: p(0, 14, "smooth_k"), slowing: 3, dPeriod: p(1, 3, "smooth_d") });
    case "supertrend": case "supertrend_line": case "supertrend_upper": case "supertrend_lower":
      return registry("supertrend", { period: p(0, 10, "period", "timeperiod"), mult: p(1, 3, "multiplier") });
    case "sar": case "psar":
      return registry("psar", { step: p(0, 0.02, "acceleration"), max: p(1, 0.2, "max_acceleration") });
    case "keltner_upper": case "keltner_middle": case "keltner_lower":
      return registry("keltner", { period: p(0, 20, "timeperiod", "period"), mult: p(1, 2, "mult"), atrPeriod: p(2, 10, "atr_period") });
    case "donchian_upper": case "donchian_lower": case "donchian_basis":
      return num(c.named.offset ?? c.positional[1], 0) ? `${title} with an offset` : registry("donchian", { period: p(0, 20, "length", "period") });
    case "td_demarker":
      return registry("demarker", { period: p(0, 13, "timeperiod", "period") });
    case "harsi_charts_rsi": case "harsi_charts_color": case "harsi_charts_flip":
      return registry("harsi", { rsiLength: p(0, 14, "timeperiod", "period"), candleSmoothing: p(1, 1, "candle_smoothing"), stochFit: p(2, 80, "scale") });
  }
  if (ICHIMOKU_FUNCTIONS.has(c.name)) return ichimokuOf(c, title);
  if (c.name.startsWith("macd_sr_") && p(3, 6, "lookback") === 6 && !c.named.ma_type && !c.named.signal_ma_type) {
    return registry("macdsr", { fast: p(0, 12, "fast", "fast_period"), slow: p(1, 26, "slow", "slow_period"), signal: p(2, 9, "signal", "signal_period"), maxLevels: p(-1, 20, "max_levels") });
  }
  return c.name.startsWith("harsi") ? "HARSI" : title;
}

// ── An alert's conditions ───────────────────────────────────────────────────

/** One indicator a condition reads: the engine function, and what Charts draws for it (a name when nothing). */
export interface ConditionCall {
  name: string;
  /** The `_weekly` on `ema(20)_weekly[-1]`. */
  timeframe?: string;
  drawn: HandoffIndicator | string;
}

/** Every indicator one condition reads (transforms left out, the shorthand forms spelled out). */
export function conditionCalls(raw: string): ConditionCall[] {
  const lower = raw.trim().toLowerCase();
  if (!lower) return [];
  // The shorthand forms (stockalert/expr/catalog.go): MACD is 12/26/9, the bands 20 / 2.
  if (/^macd_(bullish_crossover|bearish_crossover|histogram_positive)\b/.test(lower)) {
    return [{ name: "macd", drawn: { kind: "builtin", key: "macd", params: { fast: 12, slow: 26, signal: 9 } } }];
  }
  if (/^price_(above_upper|below_lower)_band\b/.test(lower)) {
    return [{ name: "bbands", drawn: { kind: "builtin", key: "bollinger", params: { period: 20, mult: 2 } } }];
  }
  const ma = (type: string, period: number): ConditionCall => {
    const t = type.toLowerCase();
    return { name: t, drawn: MA_SET.has(t) ? { kind: "ma", maType: t, period } : t.toUpperCase() };
  };
  // "price_above_ma: 200 (SMA)", "ma_crossover: 50 > 200"
  const price = /^price_(?:above|below|cross_above|cross_below)_ma:\s*(\d+)\s*(?:\(\s*(\w+)\s*\))?/.exec(lower);
  if (price) return [ma(price[2] ?? "sma", num(price[1], 200))];
  const cross = /^ma_cross(?:over|under):\s*(\d+)\s*[<>]\s*(\d+)\s*(?:\(\s*(\w+)\s*\))?/.exec(lower);
  if (cross) return [ma(cross[3] ?? "sma", num(cross[1], 50)), ma(cross[3] ?? "sma", num(cross[2], 200))];
  const rsi = /^rsi_(oversold|overbought)\b(?:.*\((\d+)\))?/.exec(lower);
  if (rsi) return [{ name: "rsi", drawn: { kind: "builtin", key: "rsi", params: { period: num(rsi[2], 14) } } }];

  const calls = callsIn(lower);
  if (calls.length) return calls.filter((c) => !TRANSFORMS.has(c.name)).map((c) => ({ name: c.name, ...(c.timeframe ? { timeframe: c.timeframe } : {}), drawn: drawn(c) }));
  const name = /^([a-z_]+?)(?:_(?:hourly|daily|weekly|monthly))?(?:\(|:|\[|\s|$)/.exec(lower)?.[1];
  return name && !["close", "open", "high", "low", "volume"].includes(name) ? [{ name, drawn: name.toUpperCase() }] : [];
}

export function conditionIndicators(conditions: string[], timeframe?: string): ConditionIndicators {
  const out: HandoffIndicator[] = [];
  const omitted = new Set<string>();
  const add = (d: HandoffIndicator, tf: string | undefined = timeframe) => {
    const freq = timeframeFreq(tf);
    const withFreq = freq ? { ...d, freq } : d;
    const key = JSON.stringify(withFreq);
    if (!out.some((x) => JSON.stringify(x) === key)) out.push(withFreq);
  };
  for (const raw of conditions) {
    for (const c of conditionCalls(raw)) {
      if (typeof c.drawn === "string") omitted.add(c.drawn);
      else add(c.drawn, c.timeframe ?? timeframe);
    }
  }
  return { indicators: out, omitted: [...omitted] };
}
