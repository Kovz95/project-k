/**
 * "Pullback in trend" preset (docs/MTF_PULLBACK_PLAN.md P3): the higher
 * timeframe is still trending while the alert's own (lower) timeframe has
 * pulled back. Shared by the Add Alert form and the Scanner.
 *
 * The preset emits ordinary `mtf_pullback` condition entries, one expression
 * each: the trend legs carry a `_weekly` / `_daily` suffix (computed on the
 * higher timeframe), the pullback leg runs on the alert timeframe. The Go side
 * checks these exact strings in expr/mtf_pullback_preset_test.go, so change
 * both together.
 *
 * User-defined rows (docs/CUSTOM_TREND_SETUP_PLAN.md) are `custom_rule` legs:
 * the rule model and its strings live in setupRules.ts.
 */

import { ruleExpression, type SetupRule } from "./setupRules";
import type { ConditionEntry, ConditionParams } from "./types";

export type PullbackPair = "weekly_daily" | "daily_hourly";
export type PullbackDirection = "long" | "short";
export type PullbackTrendRule = "ema" | "ema_stack" | "supertrend";
export type PullbackRule = "rsi" | "ema_touch" | "stoch" | "off_extreme";

export interface PullbackSetup {
  pair: PullbackPair;
  direction: PullbackDirection;
  trendRule: PullbackTrendRule;
  pullbackRule: PullbackRule;
  /** Threshold for the pullback rule (RSI / stoch level, or % off the extreme). */
  level: number;
}

export const PULLBACK_PAIRS: readonly {
  value: PullbackPair;
  label: string;
  short: string;
  /** Suffix timeframe of the trend legs. */
  higher: "weekly" | "daily";
  /** Alert / scan timeframe the pullback runs on. */
  timeframe: "1d" | "1h";
}[] = [
  { value: "weekly_daily", label: "Weekly trend, daily pullback", short: "Weekly→Daily", higher: "weekly", timeframe: "1d" },
  { value: "daily_hourly", label: "Daily trend, hourly pullback", short: "Daily→Hourly", higher: "daily", timeframe: "1h" },
];

export const PULLBACK_TREND_RULES: readonly {
  value: PullbackTrendRule;
  label: Record<PullbackDirection, string>;
}[] = [
  {
    value: "ema",
    label: {
      long: "Price above the 20 EMA, 10 EMA above 20 EMA",
      short: "Price below the 20 EMA, 10 EMA below 20 EMA",
    },
  },
  {
    value: "ema_stack",
    label: { long: "EMA stack 10 > 20 > 50", short: "EMA stack 10 < 20 < 50" },
  },
  {
    value: "supertrend",
    label: { long: "SuperTrend (10, 3) up", short: "SuperTrend (10, 3) down" },
  },
];

export const PULLBACK_RULES: readonly {
  value: PullbackRule;
  label: Record<PullbackDirection, string>;
  /** What `level` means for this rule; null when the rule has no threshold. */
  levelLabel: string | null;
  defaultLevel: Record<PullbackDirection, number>;
}[] = [
  {
    value: "rsi",
    label: { long: "RSI(14) dips below", short: "RSI(14) rises above" },
    levelLabel: "RSI level",
    defaultLevel: { long: 40, short: 60 },
  },
  {
    value: "ema_touch",
    label: { long: "Low touches the 20 EMA", short: "High touches the 20 EMA" },
    levelLabel: null,
    defaultLevel: { long: 0, short: 0 },
  },
  {
    value: "stoch",
    label: { long: "Stochastic %K (14, 3, 3) below", short: "Stochastic %K (14, 3, 3) above" },
    levelLabel: "%K level",
    defaultLevel: { long: 20, short: 80 },
  },
  {
    value: "off_extreme",
    label: { long: "Close at least this % below the 20-bar high", short: "Close at least this % above the 20-bar low" },
    levelLabel: "% off",
    defaultLevel: { long: 5, short: 5 },
  },
];

export const DEFAULT_PULLBACK_SETUP: PullbackSetup = {
  pair: "weekly_daily",
  direction: "long",
  trendRule: "ema",
  pullbackRule: "rsi",
  level: 40,
};

export function pullbackPair(pair: PullbackPair) {
  return PULLBACK_PAIRS.find((p) => p.value === pair) ?? PULLBACK_PAIRS[0];
}

export function pullbackRuleInfo(rule: PullbackRule) {
  return PULLBACK_RULES.find((r) => r.value === rule) ?? PULLBACK_RULES[0];
}

/** Alert name, e.g. "Pullback in uptrend · Weekly→Daily". */
export function pullbackAlertName(setup: PullbackSetup): string {
  const what = setup.direction === "long" ? "Pullback in uptrend" : "Bounce in downtrend";
  return `${what} · ${pullbackPair(setup.pair).short}`;
}

/** True for a name pullbackAlertName produced, so re-applying may replace it. */
export function isPullbackAlertName(name: string): boolean {
  return /^(Pullback in uptrend|Bounce in downtrend) · /.test(name.trim());
}

/** Leg types of the `mtf_pullback` category, one expression each. */
export type MtfPullbackType =
  | "trend_price_ema"
  | "trend_ema_10_20"
  | "trend_ema_20_50"
  | "trend_supertrend"
  | "pullback_rsi"
  | "pullback_ema_touch"
  | "pullback_stoch"
  | "pullback_off_extreme"
  | "custom_rule";

const SUPERTREND = "supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)";

/**
 * The expression for one `mtf_pullback` leg (called from
 * conditionEntryToExpression). Long legs read "above / up / dips", short legs
 * mirror them.
 */
export function mtfPullbackExpression(type: string, params: ConditionParams): string {
  const higher = params.mtfHigherTimeframe ?? "weekly";
  const long = (params.mtfDirection ?? "long") === "long";
  const up = long ? ">" : "<";
  const level = params.mtfLevel;
  switch (type as MtfPullbackType) {
    case "trend_price_ema":
      return `Close[-1] ${up} ema(20)_${higher}[-1]`;
    case "trend_ema_10_20":
      return `ema(10)_${higher}[-1] ${up} ema(20)_${higher}[-1]`;
    case "trend_ema_20_50":
      return `ema(20)_${higher}[-1] ${up} ema(50)_${higher}[-1]`;
    case "trend_supertrend":
      return `${SUPERTREND}_${higher}[-1] == ${long ? "1" : "-1"}`;
    case "pullback_rsi":
      return `rsi(14)[-1] ${long ? "<" : ">"} ${level ?? (long ? 40 : 60)}`;
    case "pullback_ema_touch":
      return long ? "Low[-1] <= ema(20)[-1]" : "High[-1] >= ema(20)[-1]";
    case "pullback_stoch":
      return `stoch_k(14, 3, 3)[-1] ${long ? "<" : ">"} ${level ?? (long ? 20 : 80)}`;
    case "pullback_off_extreme": {
      const pct = Math.abs(level ?? 5);
      return long
        ? `gap_pct(Close, highest(High, 20))[-1] <= -${pct}`
        : `gap_pct(Close, lowest(Low, 20))[-1] >= ${pct}`;
    }
    case "custom_rule":
      return params.mtfRule ? ruleExpression(params.mtfRule, higher) : "";
    default:
      return "";
  }
}

function trendTypes(rule: PullbackTrendRule): MtfPullbackType[] {
  switch (rule) {
    case "ema":
      return ["trend_price_ema", "trend_ema_10_20"];
    case "ema_stack":
      return ["trend_ema_10_20", "trend_ema_20_50"];
    case "supertrend":
      return ["trend_supertrend"];
  }
}

function pullbackType(rule: PullbackRule): MtfPullbackType {
  switch (rule) {
    case "rsi":
      return "pullback_rsi";
    case "ema_touch":
      return "pullback_ema_touch";
    case "stoch":
      return "pullback_stoch";
    case "off_extreme":
      return "pullback_off_extreme";
  }
}

/** The preset's condition entries: trend legs first, then the pullback leg. */
export function pullbackEntries(setup: PullbackSetup): ConditionEntry[] {
  const params: ConditionParams = {
    mtfHigherTimeframe: pullbackPair(setup.pair).higher,
    mtfDirection: setup.direction,
    mtfLevel: setup.level,
  };
  return [...trendTypes(setup.trendRule), pullbackType(setup.pullbackRule)].map((type) => ({
    id: crypto.randomUUID(),
    category: "mtf_pullback" as const,
    type,
    params: { ...params },
  }));
}

/**
 * Entries for a user-defined setup: one `custom_rule` leg per row, trend rows
 * first. Each leg carries the pair's higher timeframe and the direction like
 * the built-in legs, so AddAlertForm's replace-on-apply and its
 * timeframe/AND warnings treat both the same.
 */
export function customSetupEntries(
  pair: PullbackPair,
  direction: PullbackDirection,
  trend: SetupRule[],
  trigger: SetupRule[]
): ConditionEntry[] {
  const higher = pullbackPair(pair).higher;
  const leg = (rule: SetupRule, role: "trend" | "trigger"): ConditionEntry => ({
    id: crypto.randomUUID(),
    category: "mtf_pullback",
    type: "custom_rule",
    params: {
      mtfHigherTimeframe: higher,
      mtfDirection: direction,
      mtfRule: structuredClone(rule),
      mtfRole: role,
    },
  });
  return [...trend.map((r) => leg(r, "trend")), ...trigger.map((r) => leg(r, "trigger"))];
}

/** The preset's expressions, in order (for previews and the Scanner). */
export function pullbackExpressions(setup: PullbackSetup): string[] {
  return pullbackEntries(setup).map((e) => mtfPullbackExpression(e.type, e.params));
}
