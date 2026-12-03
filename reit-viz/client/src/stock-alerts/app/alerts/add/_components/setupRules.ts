// Ported from stockalert/apps/ui/web/app/alerts/add/_components/setupRules.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * User-defined rules for the "Pullback in trend" preset
 * (docs/CUSTOM_TREND_SETUP_PLAN.md). A setup is a list of trend rules plus a
 * list of trigger rules, all ANDed. Each rule is one row:
 *
 *   [timeframe] [indicator (period)] [operator] [number | indicator | itself N bars ago]
 *
 * and becomes one condition string, e.g. `rsi(14)_weekly[-1] < 50`.
 *
 * Timeframes are relative ("higher" / "lower"), so a setup works for either
 * pair: on Weekly→Daily "higher" emits `_weekly`, on Daily→Hourly `_daily`.
 * The lower timeframe is the alert's own and gets no suffix.
 *
 * Pure (no React, no runtime imports) so pullbackPreset.ts and types.ts can use
 * it. The Go side evaluates every operand × timeframe × comparison in
 * expr/custom_setup_rules_test.go: change the two together.
 */

export type RuleTimeframe = "higher" | "lower";
export type RuleOperator = ">" | "<" | ">=" | "<=";
export type HigherTimeframe = "weekly" | "daily";

export type OperandKind =
  | "close"
  | "high"
  | "low"
  | "sma"
  | "ema"
  | "wma"
  | "hma"
  | "rsi"
  | "stoch_k"
  | "willr"
  | "cci"
  | "roc"
  | "macd_line"
  | "macd_hist"
  | "adx"
  | "plus_di"
  | "minus_di"
  | "supertrend"
  | "from_high"
  | "from_low";

export interface SetupOperand {
  kind: OperandKind;
  /** Period / lookback, for kinds whose `defaultPeriod` isn't null. */
  period?: number;
  tf: RuleTimeframe;
}

export type RuleCompare =
  | { kind: "number"; value: number }
  | { kind: "operand"; operand: SetupOperand }
  /** The left operand's own value `bars` bars earlier (rising / falling). */
  | { kind: "ago"; bars: number };

export interface SetupRule {
  left: SetupOperand;
  op: RuleOperator;
  right: RuleCompare;
}

/**
 * How a rule on this operand changes in the opposite direction (mirrorRule).
 * Think of flipping the chart upside down:
 * - `reflect`: the operator flips; a number level reflects around `center`
 *   (RSI 30 ↔ 70) or, with `center: null`, stays put (Close > 100 → Close < 100).
 *   `swap` names the operand it turns into (High ↔ Low, % from high ↔ % from low).
 * - `swap_keep`: the operand turns into its counterpart and nothing else changes
 *   (+DI > 25 → −DI > 25).
 * - `fixed`: direction-free (ADX measures trend strength either way); unchanged.
 */
type MirrorRule =
  | { type: "reflect"; center: number | null; swap?: OperandKind }
  | { type: "swap_keep"; swap: OperandKind }
  | { type: "fixed" };

export interface OperandInfo {
  kind: OperandKind;
  label: string;
  group: "Price" | "Moving averages" | "Oscillators" | "Trend";
  /** Default period; null when the operand takes none. */
  defaultPeriod: number | null;
  /** What the period means, for the input's label. */
  periodLabel?: string;
  /** The indicator call before any timeframe suffix. */
  call: (period: number) => string;
  mirror: MirrorRule;
  /** Typical level for a new "compare to a number" row. */
  defaultLevel: number;
}

const SUPERTREND_CALL = "supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)";

export const OPERANDS: readonly OperandInfo[] = [
  { kind: "close", label: "Close", group: "Price", defaultPeriod: null, call: () => "Close", mirror: { type: "reflect", center: null }, defaultLevel: 100 },
  { kind: "high", label: "High", group: "Price", defaultPeriod: null, call: () => "High", mirror: { type: "reflect", center: null, swap: "low" }, defaultLevel: 100 },
  { kind: "low", label: "Low", group: "Price", defaultPeriod: null, call: () => "Low", mirror: { type: "reflect", center: null, swap: "high" }, defaultLevel: 100 },
  { kind: "sma", label: "SMA", group: "Moving averages", defaultPeriod: 50, call: (p) => `sma(${p})`, mirror: { type: "reflect", center: null }, defaultLevel: 100 },
  { kind: "ema", label: "EMA", group: "Moving averages", defaultPeriod: 20, call: (p) => `ema(${p})`, mirror: { type: "reflect", center: null }, defaultLevel: 100 },
  { kind: "wma", label: "WMA", group: "Moving averages", defaultPeriod: 20, call: (p) => `wma(${p})`, mirror: { type: "reflect", center: null }, defaultLevel: 100 },
  { kind: "hma", label: "HMA", group: "Moving averages", defaultPeriod: 20, call: (p) => `hma(${p})`, mirror: { type: "reflect", center: null }, defaultLevel: 100 },
  { kind: "rsi", label: "RSI", group: "Oscillators", defaultPeriod: 14, call: (p) => `rsi(${p})`, mirror: { type: "reflect", center: 50 }, defaultLevel: 50 },
  { kind: "stoch_k", label: "Stochastic %K", group: "Oscillators", defaultPeriod: 14, periodLabel: "%K period (slowing 3, 3)", call: (p) => `stoch_k(${p}, 3, 3)`, mirror: { type: "reflect", center: 50 }, defaultLevel: 20 },
  { kind: "willr", label: "Williams %R", group: "Oscillators", defaultPeriod: 14, call: (p) => `willr(${p})`, mirror: { type: "reflect", center: -50 }, defaultLevel: -80 },
  { kind: "cci", label: "CCI", group: "Oscillators", defaultPeriod: 20, call: (p) => `cci(${p})`, mirror: { type: "reflect", center: 0 }, defaultLevel: -100 },
  { kind: "roc", label: "ROC %", group: "Oscillators", defaultPeriod: 10, call: (p) => `roc(${p})`, mirror: { type: "reflect", center: 0 }, defaultLevel: 0 },
  { kind: "macd_line", label: "MACD line (12, 26, 9)", group: "Oscillators", defaultPeriod: null, call: () => "macd_line(12, 26, 9)", mirror: { type: "reflect", center: 0 }, defaultLevel: 0 },
  { kind: "macd_hist", label: "MACD histogram (12, 26, 9)", group: "Oscillators", defaultPeriod: null, call: () => "macd_histogram(12, 26, 9)", mirror: { type: "reflect", center: 0 }, defaultLevel: 0 },
  { kind: "adx", label: "ADX", group: "Trend", defaultPeriod: 14, call: (p) => `adx(${p})`, mirror: { type: "fixed" }, defaultLevel: 25 },
  { kind: "plus_di", label: "+DI", group: "Trend", defaultPeriod: 14, call: (p) => `plus_di(${p})`, mirror: { type: "swap_keep", swap: "minus_di" }, defaultLevel: 25 },
  { kind: "minus_di", label: "−DI", group: "Trend", defaultPeriod: 14, call: (p) => `minus_di(${p})`, mirror: { type: "swap_keep", swap: "plus_di" }, defaultLevel: 25 },
  { kind: "supertrend", label: "SuperTrend (10, 3) direction (+1 up, −1 down)", group: "Trend", defaultPeriod: null, call: () => SUPERTREND_CALL, mirror: { type: "reflect", center: 0 }, defaultLevel: 0 },
  { kind: "from_high", label: "% from the N-bar high (≤ 0)", group: "Trend", defaultPeriod: 20, periodLabel: "bars", call: (p) => `gap_pct(Close, highest(High, ${p}))`, mirror: { type: "reflect", center: 0, swap: "from_low" }, defaultLevel: -5 },
  { kind: "from_low", label: "% from the N-bar low (≥ 0)", group: "Trend", defaultPeriod: 20, periodLabel: "bars", call: (p) => `gap_pct(Close, lowest(Low, ${p}))`, mirror: { type: "reflect", center: 0, swap: "from_high" }, defaultLevel: 5 },
];

export const RULE_OPERATORS: readonly RuleOperator[] = [">", "<", ">=", "<="];

const MAX_PERIOD = 500;
const MAX_BARS_AGO = 100;

export function operandInfo(kind: OperandKind): OperandInfo {
  return OPERANDS.find((o) => o.kind === kind) ?? OPERANDS[0];
}

function periodOf(o: SetupOperand): number {
  return o.period ?? operandInfo(o.kind).defaultPeriod ?? 0;
}

/** The operand's reference without an index, e.g. `rsi(14)_weekly` or `Close`. */
export function operandRef(o: SetupOperand, higher: HigherTimeframe): string {
  const base = operandInfo(o.kind).call(periodOf(o));
  return o.tf === "higher" ? `${base}_${higher}` : base;
}

function formatNumber(n: number): string {
  // Round away float noise from mirroring (2 × 50 − 30.1 = 69.9 not 69.89999…).
  return String(Math.round(n * 1e6) / 1e6);
}

/**
 * The condition string for one rule, e.g. `rsi(14)_weekly[-1] < 50`.
 *
 * "N bars ago" on the higher timeframe is written as a `change` computed on
 * that timeframe's bars: `change(ema(20), 2)_weekly[-1] < 0`. Indexing the
 * suffixed operand (`ema(20)_weekly[-3]`) would be wrong: the index counts the
 * alert's own bars after the weekly series is carried forward onto them, so
 * on a daily alert it means 2 days ago and is the same weekly value all week.
 */
export function ruleExpression(rule: SetupRule, higher: HigherTimeframe): string {
  const left = operandRef(rule.left, higher);
  switch (rule.right.kind) {
    case "number":
      return `${left}[-1] ${rule.op} ${formatNumber(rule.right.value)}`;
    case "operand":
      return `${left}[-1] ${rule.op} ${operandRef(rule.right.operand, higher)}[-1]`;
    case "ago": {
      const { bars } = rule.right;
      if (rule.left.tf === "higher") {
        const call = operandInfo(rule.left.kind).call(periodOf(rule.left));
        return `change(${call}, ${bars})_${higher}[-1] ${rule.op} 0`;
      }
      return `${left}[-1] ${rule.op} ${left}[-${1 + bars}]`;
    }
  }
}

/** Readable operand, e.g. "Weekly RSI(14)" (labels name the pair's timeframes). */
export function operandLabel(o: SetupOperand, tfLabels: Record<RuleTimeframe, string>): string {
  const info = operandInfo(o.kind);
  const name = info.defaultPeriod === null ? info.label : `${info.label}(${periodOf(o)})`;
  return `${tfLabels[o.tf]} ${name}`;
}

/** Readable rule, e.g. "Weekly RSI(14) < 50" or "Weekly EMA(20) < 1 bar ago". */
export function ruleLabel(rule: SetupRule, tfLabels: Record<RuleTimeframe, string>): string {
  const left = operandLabel(rule.left, tfLabels);
  switch (rule.right.kind) {
    case "number":
      return `${left} ${rule.op} ${formatNumber(rule.right.value)}`;
    case "operand":
      return `${left} ${rule.op} ${operandLabel(rule.right.operand, tfLabels)}`;
    case "ago":
      return `${left} ${rule.op} ${rule.right.bars} bar${rule.right.bars === 1 ? "" : "s"} ago`;
  }
}

function validateOperand(o: SetupOperand, where: string): string | null {
  const info = operandInfo(o.kind);
  if (info.defaultPeriod === null) return null;
  const p = periodOf(o);
  if (!Number.isInteger(p) || p < 1 || p > MAX_PERIOD) {
    return `${where}: ${info.periodLabel ?? "period"} must be a whole number from 1 to ${MAX_PERIOD}.`;
  }
  return null;
}

function sameOperand(a: SetupOperand, b: SetupOperand): boolean {
  return a.kind === b.kind && a.tf === b.tf && periodOf(a) === periodOf(b);
}

/** Why a rule can't be used yet, or null when it's complete. */
export function validateRule(rule: SetupRule): string | null {
  const left = validateOperand(rule.left, "Indicator");
  if (left) return left;
  switch (rule.right.kind) {
    case "number":
      return Number.isFinite(rule.right.value) ? null : "Enter a number to compare to.";
    case "operand":
      if (sameOperand(rule.left, rule.right.operand)) return "The rule compares an indicator to itself.";
      return validateOperand(rule.right.operand, "Compared indicator");
    case "ago": {
      const b = rule.right.bars;
      return Number.isInteger(b) && b >= 1 && b <= MAX_BARS_AGO
        ? null
        : `Bars ago must be a whole number from 1 to ${MAX_BARS_AGO}.`;
    }
  }
}

/**
 * About how many bars of each timeframe are loaded when an alert is checked,
 * less a margin for holidays: the alert's own timeframe per
 * apps/scheduler/internal/handler/common.go sinceDateForTimeframe (daily 365
 * days, hourly 90 days), the other per alert/checker.go secondaryLookback
 * (weekly 5 years, daily 750 days). The scanner's lookbacks are kept aligned
 * with these. A rule needing more bars never computes, so it would never fire.
 * Keyed by the pair's higher timeframe.
 */
export const PAIR_HISTORY_BARS: Record<HigherTimeframe, Record<RuleTimeframe, number>> = {
  weekly: { higher: 250, lower: 240 }, // Weekly→Daily
  daily: { higher: 500, lower: 350 }, // Daily→Hourly
};

/** Bars an operand needs before its first value (approximate, conservative). */
function barsNeeded(o: SetupOperand): number {
  const p = periodOf(o);
  switch (o.kind) {
    case "close":
    case "high":
    case "low":
      return 1;
    case "macd_line":
    case "macd_hist":
      return 35;
    case "supertrend":
      return 11;
    case "stoch_k":
      return p + 5;
    case "adx":
      return 2 * p;
    case "hma":
      return p + Math.ceil(Math.sqrt(p));
    case "from_high":
    case "from_low":
      return p;
    default:
      return p + 1;
  }
}

/**
 * Why a rule could never fire with the history alerts load on this pair, or
 * null. `limits` is PAIR_HISTORY_BARS for the pair.
 */
export function ruleHistoryError(
  rule: SetupRule,
  limits: Record<RuleTimeframe, number>,
  tfLabels: Record<RuleTimeframe, string>
): string | null {
  const sides: [SetupOperand, number][] = [[rule.left, rule.right.kind === "ago" ? rule.right.bars : 0]];
  if (rule.right.kind === "operand") sides.push([rule.right.operand, 0]);
  for (const [o, extra] of sides) {
    const need = barsNeeded(o) + extra;
    const have = limits[o.tf];
    if (need > have) {
      const tf = tfLabels[o.tf].toLowerCase();
      return `${operandLabel(o, tfLabels)}${extra ? ` vs ${extra} bars ago` : ""} needs about ${need} ${tf} bars, but alerts load about ${have}, so it would never fire.`;
    }
  }
  return null;
}

const FLIP: Record<RuleOperator, RuleOperator> ={ ">": "<", "<": ">", ">=": "<=", "<=": ">=" };

function mirrorOperand(o: SetupOperand): SetupOperand {
  const m = operandInfo(o.kind).mirror;
  const swap = m.type === "fixed" ? undefined : m.swap;
  return swap ? { ...o, kind: swap } : { ...o };
}

/**
 * The same rule for the opposite direction (see MirrorRule). Mirroring a
 * built-in long rule gives its short rule: `rsi(14)[-1] < 40` →
 * `rsi(14)[-1] > 60`, `Low[-1] <= ema(20)[-1]` → `High[-1] >= ema(20)[-1]`.
 */
export function mirrorRule(rule: SetupRule): SetupRule {
  const m = operandInfo(rule.left.kind).mirror;
  if (m.type === "fixed") return structuredClone(rule);
  const left = mirrorOperand(rule.left);
  const right: RuleCompare =
    rule.right.kind === "operand" ? { kind: "operand", operand: mirrorOperand(rule.right.operand) } : { ...rule.right };
  if (m.type === "swap_keep") return { left, op: rule.op, right };
  if (right.kind === "number" && m.center !== null) right.value = 2 * m.center - right.value;
  return { left, op: FLIP[rule.op], right };
}

// --- Built-ins as rule lists ------------------------------------------------
// "Custom" starts from the selected built-in, so the built-ins double as
// templates. These produce the same strings as pullbackPreset.ts's
// mtfPullbackExpression, except SuperTrend, which reads `> 0` / `< 0` here
// instead of `== 1` / `== -1` (rows have no `==`; the series is only ±1).

const lower = (kind: OperandKind, period?: number): SetupOperand => ({ kind, period, tf: "lower" });
const higher = (kind: OperandKind, period?: number): SetupOperand => ({ kind, period, tf: "higher" });
const vsNumber = (value: number): RuleCompare => ({ kind: "number", value });
const vs = (operand: SetupOperand): RuleCompare => ({ kind: "operand", operand });

/** Long rules for each built-in trend rule (pullbackPreset.ts PullbackTrendRule). */
const LONG_TREND_RULES: Record<"ema" | "ema_stack" | "supertrend", SetupRule[]> = {
  ema: [
    { left: lower("close"), op: ">", right: vs(higher("ema", 20)) },
    { left: higher("ema", 10), op: ">", right: vs(higher("ema", 20)) },
  ],
  ema_stack: [
    { left: higher("ema", 10), op: ">", right: vs(higher("ema", 20)) },
    { left: higher("ema", 20), op: ">", right: vs(higher("ema", 50)) },
  ],
  supertrend: [{ left: higher("supertrend"), op: ">", right: vsNumber(0) }],
};

/** Long rule for each built-in pullback rule; `level` as in PullbackSetup. */
function longTriggerRules(rule: "rsi" | "ema_touch" | "stoch" | "off_extreme", level: number): SetupRule[] {
  switch (rule) {
    case "rsi":
      return [{ left: lower("rsi", 14), op: "<", right: vsNumber(level) }];
    case "ema_touch":
      return [{ left: lower("low"), op: "<=", right: vs(lower("ema", 20)) }];
    case "stoch":
      return [{ left: lower("stoch_k", 14), op: "<", right: vsNumber(level) }];
    case "off_extreme":
      return [{ left: lower("from_high", 20), op: "<=", right: vsNumber(-Math.abs(level)) }];
  }
}

/** A built-in trend rule as editable rows. */
export function builtinTrendRules(
  rule: "ema" | "ema_stack" | "supertrend",
  direction: "long" | "short"
): SetupRule[] {
  const rules = structuredClone(LONG_TREND_RULES[rule]);
  return direction === "long" ? rules : rules.map(mirrorRule);
}

/**
 * A built-in pullback rule as editable rows. `level` is the threshold as the
 * preset holds it for that direction (RSI 40 long / 60 short; % off is
 * unsigned), so the short rule is built from the mirrored long level.
 */
export function builtinTriggerRules(
  rule: "rsi" | "ema_touch" | "stoch" | "off_extreme",
  direction: "long" | "short",
  level: number
): SetupRule[] {
  if (direction === "long") return longTriggerRules(rule, level);
  // Mirror a long rule whose level reflects back to `level`.
  const longLevel = rule === "rsi" || rule === "stoch" ? 100 - level : level;
  return longTriggerRules(rule, longLevel).map(mirrorRule);
}

// --- Starter templates ------------------------------------------------------

export interface SetupTemplate {
  id: string;
  /** Name for the pair, e.g. ("weekly", "daily") → "Strong weekly, oversold daily". */
  name: (higherLabel: string, lowerLabel: string) => string;
  direction: "long" | "short";
  trend: SetupRule[];
  trigger: SetupRule[];
  /** The template for the opposite direction (mirrorRule of every row). */
  mirrorId: string;
}

// The price filter is on the higher timeframe's MA (like the built-in "Price
// vs weekly 20 EMA"), not the 50-day: an oversold daily RSI usually means price
// is already under its 50-day, so a lower-timeframe MA filter would rarely
// hold together with the trigger.
const STRONG_TREND: SetupRule[] = [
  { left: higher("rsi", 14), op: ">", right: vsNumber(50) },
  { left: lower("close"), op: ">", right: vs(higher("ema", 20)) },
];
const OVERSOLD_TRIGGER: SetupRule[] = [{ left: lower("rsi", 14), op: "<", right: vsNumber(30) }];

/**
 * Pullback-in-trend setups, like the built-ins: the trigger goes against the
 * trend (an oversold dip while the higher timeframe is strong, an overbought
 * bounce while it is weak).
 */
export const SETUP_TEMPLATES: readonly SetupTemplate[] = [
  {
    id: "strong_oversold",
    name: (h, l) => `Strong ${h}, oversold ${l}`,
    direction: "long",
    trend: STRONG_TREND,
    trigger: OVERSOLD_TRIGGER,
    mirrorId: "weak_overbought",
  },
  {
    id: "weak_overbought",
    name: (h, l) => `Weak ${h}, overbought ${l}`,
    direction: "short",
    trend: STRONG_TREND.map(mirrorRule),
    trigger: OVERSOLD_TRIGGER.map(mirrorRule),
    mirrorId: "strong_oversold",
  },
];
