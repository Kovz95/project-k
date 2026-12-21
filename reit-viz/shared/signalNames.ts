// What a signal is called on the pages: "rsi(14)[-1] < 30" on 1D reads
// "RSI(14) under 30". The conditions are the one-sided ones stockalert/alert/signals.go
// writes. Anything this doesn't know reads as the condition itself.

export type SignalTimeframe = "hourly" | "daily" | "weekly" | "monthly";

export const TF_SHORT: Record<string, string> = { hourly: "1H", daily: "1D", weekly: "1W", monthly: "1M" };
export const TF_ORDER: Record<string, number> = { hourly: 0, daily: 1, weekly: 2, monthly: 3 };

/** How long one bar of a timeframe is called: "the bar before". */
export const tfShort = (tf: string): string => TF_SHORT[tf] ?? tf;

const CLOSED_UP = "Close[-1] > Close[-2]";
const CLOSED_DOWN = "Close[-1] < Close[-2]";

/** Names for functions whose own name says little. */
const FN_NAMES: Record<string, string> = {
  rsi: "RSI", sma: "SMA", ema: "EMA", hma: "HMA", wma: "WMA", roc: "ROC", atr: "ATR", cci: "CCI", adx: "ADX", mfi: "MFI", obv: "OBV", sar: "SAR",
  macd: "MACD", macd_line: "MACD line", macd_signal: "MACD signal line", macd_histogram: "MACD histogram", willr: "Williams %R",
  stoch_k: "Stochastic %K", stoch_d: "Stochastic %D", slow_stoch_k: "Slow stochastic %K", slow_stoch_d: "Slow stochastic %D",
  stoch_rsi_k: "Stochastic RSI %K", stoch_rsi_d: "Stochastic RSI %D", volume_ratio: "Volume ratio", harsi_close: "HARSI", harsi_rsi: "HARSI RSI",
  harsi_charts_rsi: "HARSI RSI (Charts)", supertrend: "SuperTrend", donchian_upper: "Donchian high", donchian_lower: "Donchian low",
  my_smoothed_rsi: "Smoothed RSI", connors_rsi: "Connors RSI", percent_rank: "Percent rank", hist_vol: "Historical volatility", zscore: "Z-score",
  bb_percent_b: "Bollinger %B", bb_width: "Bollinger bandwidth", efficiency_ratio: "Efficiency ratio", vhf: "VHF", drawdown: "Drawdown",
  minmax_norm: "Min-max position", iqr_position: "IQR position", rank_roc: "Rank rate of change", pctl_dispersion: "Percentile dispersion",
  band_persistence: "Band persistence", reg_slope: "Regression slope", reg_r2: "Regression R²", reg_residual: "Regression residual",
  hurst: "Hurst exponent", half_life: "Half-life", autocorr: "Autocorrelation",
  trend_template: "Trend Template", frac_diff: "Fractional difference",
  ha_color: "Heikin-Ashi colour", ha_flip: "Heikin-Ashi flip", ha_streak: "Heikin-Ashi streak",
  fib_direction: "Fibonacci swing", fib_depth: "Fibonacci depth", fib_nearest: "Nearest Fibonacci level",
  cusum_mean: "CUSUM mean shift", cusum_vol: "CUSUM volatility shift",
  base_open: "In a base", base_bars: "Bars in a base", base_top_pct: "% to the base's top", base_bottom_pct: "% to the base's bottom",
  base_break: "Base breakout",
  harsi_decile: "HARSI MTF decile",
  harsi_week_decile: "HARSI MTF weekly decile",
  major_support_pct: "% to major support",
  major_resistance_pct: "% to major resistance",
  major_updown: "Room up ÷ room down (major levels)",
};

/** Indicators that answer in their sign: 1 (or above 0) bullish, -1 bearish. */
const SIGNED: Record<string, string> = {
  supertrend: "SuperTrend", trend_magic_signal: "Trend Magic", ichimoku_cloud_signal: "Ichimoku cloud", kalman_roc_stoch_signal: "Kalman ROC stochastic",
  kalman_roc_stoch_crossover: "Kalman ROC stochastic cross", obv_macd_signal: "OBV MACD", pivot_sr: "Pivot support/resistance",
  pivot_sr_crossover: "Pivot level crossed", pivot_sr_proximity: "Near a pivot level", td_setup: "TD setup", td_countdown: "TD countdown",
  td_perfection: "TD perfection", td_combo: "TD combo", ind_leg_dir: "Indicator leg",
};

const COLUMNS: Record<string, string> = { close: "Price", open: "Open", high: "High", low: "Low", volume: "Volume" };

/** Events that read better as a phrase than as "x == 1". */
const EVENTS: Record<string, (args: string) => string> = {
  auto_trendline_new: () => "New trendline drawn",
  auto_trendline_resistance_changed: () => "New resistance line drawn",
  auto_trendline_support_changed: () => "New support line drawn",
  auto_trendline_break_up: () => "Broke above resistance line",
  auto_trendline_break_down: () => "Broke below support line",
  macd_sr_new_support: () => "New MACD support level",
  macd_sr_new_resistance: () => "New MACD resistance level",
  macd_sr_break_up: () => "Broke above MACD resistance",
  macd_sr_break_down: () => "Broke below MACD support",
  squeeze_on: () => "TTM squeeze on",
  squeeze_off: () => "TTM squeeze off",
  crossover: (a) => cross(a, "above"),
  crossunder: (a) => cross(a, "below"),
  rising: (a) => `${operand(splitArgs(a)[0] ?? a)} rising`,
  falling: (a) => `${operand(splitArgs(a)[0] ?? a)} falling`,
};

function cross(args: string, way: "above" | "below"): string {
  const [a, b] = splitArgs(args);
  return a && b ? `${operand(a)} crossed ${way} ${operand(b)}` : `Crossed ${way}`;
}

/** Split "ema(10), sma(50)" at its top-level commas. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(" || s[i] === "[") depth++;
    else if (s[i] === ")" || s[i] === "]") depth--;
    else if (s[i] === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Splits at a top-level " and " / " or ". */
function splitBool(s: string): { op: "and" | "or"; parts: string[] } | null {
  for (const op of ["or", "and"] as const) {
    const parts: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(" || s[i] === "[") depth++;
      else if (s[i] === ")" || s[i] === "]") depth--;
      else if (depth === 0 && s.slice(i, i + op.length + 2).toLowerCase() === ` ${op} `) {
        parts.push(s.slice(start, i));
        start = i + op.length + 2;
        i = start - 1;
      }
    }
    if (parts.length) return { op, parts: [...parts, s.slice(start)].map(strip) };
  }
  return null;
}

/** Removes brackets around the whole text. */
function strip(s: string): string {
  let c = s.trim();
  while (c.startsWith("(") && c.endsWith(")")) {
    let depth = 0;
    for (let i = 0; i < c.length - 1; i++) {
      if (c[i] === "(") depth++;
      else if (c[i] === ")") depth--;
      if (depth === 0) return c;
    }
    c = c.slice(1, -1).trim();
  }
  return c;
}

interface Comparison { left: string; op: string; right: string }

function comparison(s: string): Comparison | null {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(" || s[i] === "[") depth++;
    else if (s[i] === ")" || s[i] === "]") depth--;
    else if (depth === 0 && "<>=!".includes(s[i])) {
      const op = s[i + 1] === "=" ? s.slice(i, i + 2) : s[i];
      return { left: s.slice(0, i).trim(), op, right: s.slice(i + op.length).trim() };
    }
  }
  return null;
}

/** "ema(20)_weekly[-1]" → "weekly EMA(20)"; "Close[-1]" → "Price". */
function operand(raw: string): string {
  let s = raw.trim();
  const back = /\[-(\d+)\]$/.exec(s);
  const ago = back && back[1] !== "1" ? ` ${Number(back[1]) - 1} bar${back[1] === "2" ? "" : "s"} ago` : "";
  if (back) s = s.slice(0, back.index);
  const tf = /_(hourly|daily|weekly|monthly)$/i.exec(s);
  if (tf) s = s.slice(0, tf.index);
  const prefix = tf ? `${tf[1].toLowerCase()} ` : "";
  if (/^-?[\d.]+$/.test(s)) return s;
  const col = COLUMNS[s.toLowerCase()];
  if (col) return `${prefix}${prefix ? col.toLowerCase() : col}${ago}`;
  const call = /^([a-z_][a-z0-9_]*)\((.*)\)$/i.exec(s);
  if (!call) return raw.trim();
  const fn = call[1].toLowerCase();
  const name = FN_NAMES[fn] ?? (fn.length <= 5 ? fn.toUpperCase() : fn.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));
  // The numbers are what tells two of them apart; keyword names are noise.
  const args = splitArgs(call[2]).map((a) => a.replace(/^[a-z_0-9]+\s*=\s*/i, "")).filter((a) => !/^(true|false)$/i.test(a)).map((a) => (/[a-z]/i.test(a) ? operand(a.replace(/['"]/g, "")) : a));
  return `${prefix}${name}${args.length ? `(${args.join(", ")})` : ""}${ago}`;
}

const isNumber = (s: string) => /^-?[\d.]+$/.test(s);

function one(c: string): string {
  const cmp = comparison(c);
  if (!cmp) return c;
  const call = /^([a-z_][a-z0-9_]*)\((.*)\)(?:_(?:hourly|daily|weekly|monthly))?(?:\[-1\])?$/i.exec(cmp.left);
  const fn = call?.[1].toLowerCase() ?? "";
  if (fn === "harsi_flip" || fn === "harsi_charts_flip") {
    const name = fn === "harsi_flip" ? "HARSI" : "HARSI (Charts)";
    if (cmp.op === "==" && cmp.right === "2") return `${name} turned up`;
    if (cmp.op === "==" && cmp.right === "1") return `${name} turned down`;
    return `${name} turned`;
  }
  if (SIGNED[fn]) {
    const sides: Record<string, string> = { "== 1": "bullish", "> 0": "bullish", "== -1": "bearish", "< 0": "bearish", "!= 0": "either way" };
    const side = sides[`${cmp.op} ${cmp.right}`];
    if (side) return `${SIGNED[fn]} ${side}`;
  }
  if (/^auto_trendline_cross_/.test(fn) && cmp.op === "==") {
    return fn.endsWith("upper") ? "Crossed the resistance line" : fn.endsWith("lower") ? "Crossed the support line" : "Crossed a trendline";
  }
  if (EVENTS[fn] && cmp.op === "==" && cmp.right === "1") return EVENTS[fn](call![2]);
  const word: Record<string, string> = isNumber(cmp.right)
    ? { ">": "over", ">=": "at or over", "<": "under", "<=": "at or under", "==": "at", "!=": "not" }
    : { ">": "above", ">=": "at or above", "<": "below", "<=": "at or below", "==": "equal to", "!=": "not equal to" };
  return `${operand(cmp.left)} ${word[cmp.op] ?? cmp.op} ${operand(cmp.right)}`;
}

/** x above y now, and not above it the bar before: a cross. */
function crossOf(parts: string[]): string | null {
  if (parts.length !== 2) return null;
  const [a, b] = parts.map(comparison);
  if (!a || !b) return null;
  const now = /\[-1\]$/, before = /\[-2\]$/;
  if (!now.test(a.left) || !before.test(b.left)) return null;
  if (a.left.replace(now, "") !== b.left.replace(before, "")) return null;
  if (!isNumber(a.right) && a.right.replace(now, "") !== b.right.replace(before, "")) return null;
  if (a.op[0] === ">" && b.op[0] === "<") return `${operand(a.left)} crossed above ${operand(a.right)}`;
  if (a.op[0] === "<" && b.op[0] === ">") return `${operand(a.left)} crossed below ${operand(a.right)}`;
  return null;
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The signal in words, without its timeframe. */
export function signalName(condition: string): string {
  const c = strip(condition);
  if (c.startsWith("[")) {
    // Several timeframes: "[weekly] … and [daily] …".
    return c.split(/\s+(?=(?:and |or )?\[(?:hourly|daily|weekly|monthly)\] )/).map((p) => {
      const m = /^(and |or )?\[(\w+)\] (.*)$/.exec(p.trim());
      return m ? `${m[1] ?? ""}${tfShort(m[2])} ${signalName(m[3])}` : p;
    }).join(" ");
  }
  const bool = splitBool(c);
  if (!bool) return one(c);
  // How a two-way event says which way price went through (signals.go byClose).
  const last = bool.parts[bool.parts.length - 1];
  if (bool.op === "and" && bool.parts.length === 2 && (last === CLOSED_UP || last === CLOSED_DOWN)) {
    return `${signalName(bool.parts[0])} going ${last === CLOSED_UP ? "up" : "down"}`;
  }
  // "x != 0 and x > 0": the second half says it all.
  const side = comparison(last), whole = comparison(bool.parts[0]);
  if (bool.op === "and" && bool.parts.length === 2 && side?.right === "0" && side.left === whole?.left && whole.right === "0" && whole.op === "!=") return one(last);
  return crossOf(bool.parts) ?? bool.parts.map((p, i) => (i ? lowerFirst(signalName(p)) : signalName(p))).join(` ${bool.op} `);
}

/** "1D RSI(14) under 30". */
export const signalLabel = (timeframe: string, condition: string): string =>
  condition.startsWith("[") ? signalName(condition) : `${tfShort(timeframe)} ${signalName(condition)}`;

/** The name a signal is filed under, to group rows by indicator: "RSI", "HARSI". */
export function signalFamily(condition: string): string {
  const name = signalName(condition).replace(/^(1[HDWM]|weekly|daily|hourly|monthly) /i, "");
  return /^(New trendline|Crossed (a trendline|the)|Broke (above|below) (resistance|support) line|New (resistance|support) line)/.test(name)
    ? "Trendlines"
    : /MACD (support|resistance)/.test(name) ? "MACD levels"
    : Object.values(SIGNED).find((n) => name.startsWith(n)) ?? (/^[A-Za-z%.]+(?: (?:RSI|%[KDR]|line|histogram))?/.exec(name)?.[0] ?? name);
}
