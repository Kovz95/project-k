// Ported from stockalert/apps/ui/web/app/alerts/add/_components/pullbackPreset.ts (the Next UI, deleted in P8 Step 5).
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

import {
  SETUP_TEMPLATES,
  builtinTrendRules,
  builtinTriggerRules,
  mirrorRule,
  ruleExpression,
  validateRule,
  PAIR_HISTORY_BARS,
  ruleHistoryError,
  type SetupRule,
  type SetupTemplate,
} from "@/stock-alerts/app/alerts/add/_components/setupRules";
import type { ConditionEntry, ConditionParams } from "@/stock-alerts/app/alerts/add/_components/types";

export type PullbackPair = "weekly_daily" | "daily_hourly";
export type PullbackDirection = "long" | "short";
export type PullbackTrendRule = "ema" | "ema_stack" | "supertrend";
export type PullbackRule = "rsi" | "ema_touch" | "stoch" | "off_extreme";

export interface PullbackSetup {
  pair: PullbackPair;
  direction: PullbackDirection;
  /** A built-in trend rule, or "custom" for `trendRows`. */
  trendRule: PullbackTrendRule | "custom";
  /** A built-in pullback rule, or "custom" for `triggerRows`. */
  pullbackRule: PullbackRule | "custom";
  /** Threshold for the built-in pullback rule (RSI / stoch level, or % off the extreme). */
  level: number;
  /** User-defined trend rows, used when trendRule is "custom". */
  trendRows: SetupRule[];
  /** User-defined trigger rows, used when pullbackRule is "custom". */
  triggerRows: SetupRule[];
  /**
   * Name of a setup with custom rows ("" = "Long setup" / "Short setup").
   * All-built-in setups keep their generated name, which Discord recognises.
   */
  name: string;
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
  trendRows: [],
  triggerRows: [],
  name: "",
};

export function pullbackPair(pair: PullbackPair) {
  return PULLBACK_PAIRS.find((p) => p.value === pair) ?? PULLBACK_PAIRS[0];
}

export function pullbackRuleInfo(rule: PullbackRule) {
  return PULLBACK_RULES.find((r) => r.value === rule) ?? PULLBACK_RULES[0];
}

/** Display names of the pair's timeframes, e.g. { higher: "Weekly", lower: "Daily" }. */
export function pairTimeframeLabels(pair: PullbackPair): { higher: string; lower: string } {
  const p = pullbackPair(pair);
  return {
    higher: p.higher === "weekly" ? "Weekly" : "Daily",
    lower: p.timeframe === "1d" ? "Daily" : "Hourly",
  };
}

/** True when either list is user-defined rows rather than a built-in rule. */
export function isCustomSetup(setup: PullbackSetup): boolean {
  return setup.trendRule === "custom" || setup.pullbackRule === "custom";
}

/** The name a custom setup gets when the user leaves it blank. */
export function defaultSetupName(direction: PullbackDirection): string {
  return direction === "long" ? "Long setup" : "Short setup";
}

/**
 * Alert name, e.g. "Pullback in uptrend · Weekly→Daily" for the built-ins, or
 * "Strong weekly, oversold daily · Weekly→Daily" for a setup with custom rows.
 */
export function pullbackAlertName(setup: PullbackSetup): string {
  const short = pullbackPair(setup.pair).short;
  if (isCustomSetup(setup)) return `${setup.name.trim() || defaultSetupName(setup.direction)} · ${short}`;
  const what = setup.direction === "long" ? "Pullback in uptrend" : "Bounce in downtrend";
  return `${what} · ${short}`;
}

/** True for a name pullbackAlertName produced, so re-applying may replace it. */
export function isPullbackAlertName(name: string): boolean {
  const n = name.trim();
  return /^(Pullback in uptrend|Bounce in downtrend) · /.test(n) || / · (Weekly→Daily|Daily→Hourly)$/.test(n);
}

/** The template whose name (for this pair) is `name`, if any. */
export function templateByName(name: string, pair: PullbackPair): SetupTemplate | undefined {
  const { higher, lower } = pairTimeframeLabels(pair);
  return SETUP_TEMPLATES.find((t) => t.name(higher.toLowerCase(), lower.toLowerCase()) === name.trim());
}

/** The setup with a template's rows, direction and name (pair unchanged). */
export function applySetupTemplate(setup: PullbackSetup, template: SetupTemplate): PullbackSetup {
  const { higher, lower } = pairTimeframeLabels(setup.pair);
  return {
    ...setup,
    direction: template.direction,
    trendRule: "custom",
    pullbackRule: "custom",
    trendRows: structuredClone(template.trend),
    triggerRows: structuredClone(template.trigger),
    name: template.name(higher.toLowerCase(), lower.toLowerCase()),
  };
}

/**
 * The builder's own choices (PullbackPresetBuilder's update, chooseTrend and chooseTrigger), moved here as they
 * stood so that the connector's save_pullback_setup makes the setup the builder would. A new direction or built-in
 * pullback rule resets that rule's threshold to its default for the direction (RSI 40 long / 60 short, etc.). A new
 * pair renames a template's setup ("Strong weekly, …" → "Strong daily, …").
 */
export function updateSetup(prev: PullbackSetup, patch: Partial<PullbackSetup>): PullbackSetup {
  const next = { ...prev, ...patch };
  if ((patch.direction !== undefined || patch.pullbackRule !== undefined) && next.pullbackRule !== "custom") {
    next.level = pullbackRuleInfo(next.pullbackRule).defaultLevel[next.direction];
  }
  if (patch.pair !== undefined && patch.pair !== prev.pair) {
    next.name = renameForPair(prev.name, prev.pair, patch.pair);
  }
  return next;
}

/** The trend list's choice: Custom starts from the built-in that was selected. */
export function chooseSetupTrend(prev: PullbackSetup, value: string): PullbackSetup {
  return value === "custom"
    ? {
        ...prev,
        trendRule: "custom",
        trendRows: prev.trendRule === "custom" ? prev.trendRows : builtinTrendRules(prev.trendRule, prev.direction),
      }
    : { ...prev, trendRule: value as PullbackTrendRule };
}

/** The trigger list's choice: a built-in goes through updateSetup, Custom starts from the built-in's rows. */
export function chooseSetupTrigger(prev: PullbackSetup, value: string): PullbackSetup {
  if (value !== "custom") return updateSetup(prev, { pullbackRule: value as PullbackRule });
  if (prev.pullbackRule === "custom") return prev;
  const info = pullbackRuleInfo(prev.pullbackRule);
  const level = Number.isFinite(prev.level) ? prev.level : info.defaultLevel[prev.direction];
  return {
    ...prev,
    pullbackRule: "custom",
    triggerRows: builtinTriggerRules(prev.pullbackRule, prev.direction, level),
  };
}

/**
 * A new pair keeps a template's name in step ("Strong weekly, oversold daily"
 * becomes "Strong daily, oversold hourly"); any other name stays.
 */
export function renameForPair(name: string, from: PullbackPair, to: PullbackPair): string {
  const t = templateByName(name, from);
  if (!t) return name;
  const { higher, lower } = pairTimeframeLabels(to);
  return t.name(higher.toLowerCase(), lower.toLowerCase());
}

/**
 * The setup for the opposite direction: custom rows go through mirrorRule,
 * built-in rules take their other-direction variant (the built-in threshold
 * reflects: RSI 35 ↔ 65), and a template's name becomes its mirror's.
 */
export function mirrorSetup(setup: PullbackSetup): PullbackSetup {
  const direction: PullbackDirection = setup.direction === "long" ? "short" : "long";
  const reflects = setup.pullbackRule === "rsi" || setup.pullbackRule === "stoch";
  const t = templateByName(setup.name, setup.pair);
  const mirror = t && SETUP_TEMPLATES.find((m) => m.id === t.mirrorId);
  const { higher, lower } = pairTimeframeLabels(setup.pair);
  return {
    ...setup,
    direction,
    level: reflects && Number.isFinite(setup.level) ? 100 - setup.level : setup.level,
    trendRows: setup.trendRows.map(mirrorRule),
    triggerRows: setup.triggerRows.map(mirrorRule),
    name: mirror ? mirror.name(higher.toLowerCase(), lower.toLowerCase()) : setup.name,
  };
}

/** Why the setup can't be applied yet, or null when it can. */
export function validateSetup(setup: PullbackSetup): string | null {
  const lists: [string, boolean, SetupRule[]][] = [
    ["Trend", setup.trendRule === "custom", setup.trendRows],
    ["Trigger", setup.pullbackRule === "custom", setup.triggerRows],
  ];
  for (const [what, custom, rows] of lists) {
    if (!custom) continue;
    if (rows.length === 0) return `${what}: add at least one rule, or pick a built-in rule.`;
    for (let i = 0; i < rows.length; i++) {
      const err =
        validateRule(rows[i]) ??
        ruleHistoryError(rows[i], PAIR_HISTORY_BARS[pullbackPair(setup.pair).higher], pairTimeframeLabels(setup.pair));
      if (err) return `${what} rule ${i + 1}: ${err}`;
    }
  }
  if (setup.pullbackRule !== "custom" && pullbackRuleInfo(setup.pullbackRule).levelLabel !== null && !Number.isFinite(setup.level)) {
    return "Enter the pullback threshold.";
  }
  return null;
}

/**
 * Whether any condition reads the higher timeframe. Without one the alert is
 * single-timeframe: no `_<tf>` operand, so no `multi_timeframe` channel.
 */
export function readsHigherTimeframe(setup: PullbackSetup): boolean {
  if (setup.trendRule !== "custom") return true;
  return [...setup.trendRows, ...(setup.pullbackRule === "custom" ? setup.triggerRows : [])].some(
    (r) => r.left.tf === "higher" || (r.right.kind === "operand" && r.right.operand.tf === "higher")
  );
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

/**
 * The preset's condition entries: trend legs first, then the trigger leg(s).
 * A built-in rule gives its fixed leg types; custom rows give one
 * `custom_rule` leg each (carrying the row and its role). Every leg carries
 * the pair's higher timeframe and the direction, so AddAlertForm's
 * replace-on-apply and its timeframe/AND warnings treat both kinds the same.
 */
export function pullbackEntries(setup: PullbackSetup): ConditionEntry[] {
  const base: ConditionParams = {
    mtfHigherTimeframe: pullbackPair(setup.pair).higher,
    mtfDirection: setup.direction,
  };
  const builtin = (type: MtfPullbackType): ConditionEntry => ({
    id: crypto.randomUUID(),
    category: "mtf_pullback",
    type,
    params: { ...base, mtfLevel: setup.level },
  });
  const custom = (rule: SetupRule, role: "trend" | "trigger"): ConditionEntry => ({
    id: crypto.randomUUID(),
    category: "mtf_pullback",
    type: "custom_rule",
    params: { ...base, mtfRule: structuredClone(rule), mtfRole: role },
  });
  const trend =
    setup.trendRule === "custom"
      ? setup.trendRows.map((r) => custom(r, "trend"))
      : trendTypes(setup.trendRule).map(builtin);
  const trigger =
    setup.pullbackRule === "custom"
      ? setup.triggerRows.map((r) => custom(r, "trigger"))
      : [builtin(pullbackType(setup.pullbackRule))];
  return [...trend, ...trigger];
}

/** The preset's expressions, in order (for previews and the Scanner). */
export function pullbackExpressions(setup: PullbackSetup): string[] {
  return pullbackEntries(setup).map((e) => mtfPullbackExpression(e.type, e.params));
}
