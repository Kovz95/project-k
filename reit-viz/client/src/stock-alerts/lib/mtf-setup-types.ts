// Ported from stockalert/apps/ui/web/lib/mtf-setup-types.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * Saved "Pullback in trend" setups (docs/CUSTOM_TREND_SETUP_PLAN.md P3).
 *
 * Storage is shared with scanner presets and templates: a saved setup is a row
 * in the `scanner_presets` table (PriceService.*ScannerPreset, opaque JSON
 * payload) keyed by `setup::<name>`, with `kind: "mtf_setup"` in the payload.
 * scanner-preset-actions.ts skips the prefix so setups never show up as
 * scanner presets.
 *
 * A setup stores its rules, not condition strings, so it reopens editable, and
 * it stores no timeframe pair: rows say "higher" / "lower", so the same setup
 * loads onto Weekly→Daily or Daily→Hourly. Alerts already created from a setup
 * keep their own strings and don't change when the setup is edited.
 *
 * No "use client"/"use server" directive: the server actions import the prefix
 * and the guard, and the builder imports the conversions.
 */

import type { PullbackSetup } from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import {
  OPERANDS,
  RULE_OPERATORS,
  type SetupOperand,
  type SetupRule,
} from "@/stock-alerts/app/alerts/add/_components/setupRules";

export const MTF_SETUP_PREFIX = "setup::";

export type SavedMtfSetup = {
  kind: "mtf_setup";
  name: string;
  direction: PullbackSetup["direction"];
  trendRule: PullbackSetup["trendRule"];
  pullbackRule: PullbackSetup["pullbackRule"];
  /** Built-in pullback threshold; null when unset (JSON has no NaN). */
  level: number | null;
  trendRows: SetupRule[];
  triggerRows: SetupRule[];
  savedAt: string;
};

const TREND_RULES = new Set(["ema", "ema_stack", "supertrend", "custom"]);
const PULLBACK_RULES = new Set(["rsi", "ema_touch", "stoch", "off_extreme", "custom"]);
const OPERAND_KINDS = new Set<string>(OPERANDS.map((o) => o.kind));
const OPERATORS = new Set<string>(RULE_OPERATORS);

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function isOperand(v: unknown): v is SetupOperand {
  return (
    isObj(v) &&
    OPERAND_KINDS.has(v.kind as string) &&
    (v.tf === "higher" || v.tf === "lower") &&
    (v.period === undefined || isNum(v.period))
  );
}

function isRule(v: unknown): v is SetupRule {
  if (!isObj(v) || !isOperand(v.left) || !OPERATORS.has(v.op as string) || !isObj(v.right)) return false;
  const r = v.right;
  switch (r.kind) {
    case "number":
      return isNum(r.value);
    case "operand":
      return isOperand(r.operand);
    case "ago":
      return isNum(r.bars);
    default:
      return false;
  }
}

/**
 * Whether a stored payload is a usable saved setup. A row edited by hand or
 * written by older code is skipped rather than crashing the builder.
 */
export function isSavedMtfSetup(v: unknown): v is SavedMtfSetup {
  return (
    isObj(v) &&
    v.kind === "mtf_setup" &&
    typeof v.name === "string" &&
    v.name.trim() !== "" &&
    (v.direction === "long" || v.direction === "short") &&
    TREND_RULES.has(v.trendRule as string) &&
    PULLBACK_RULES.has(v.pullbackRule as string) &&
    (v.level === null || isNum(v.level)) &&
    Array.isArray(v.trendRows) &&
    v.trendRows.every(isRule) &&
    Array.isArray(v.triggerRows) &&
    v.triggerRows.every(isRule)
  );
}

/** The builder's setup as a saved setup (the pair is left out on purpose). */
export function toSavedMtfSetup(setup: PullbackSetup): SavedMtfSetup {
  return {
    kind: "mtf_setup",
    name: setup.name.trim(),
    direction: setup.direction,
    trendRule: setup.trendRule,
    pullbackRule: setup.pullbackRule,
    level: Number.isFinite(setup.level) ? setup.level : null,
    trendRows: structuredClone(setup.trendRows),
    triggerRows: structuredClone(setup.triggerRows),
    savedAt: new Date().toISOString(),
  };
}

/**
 * The builder's setup after loading a saved one: everything but the pair,
 * which stays as the user has it. `defaultLevel` gives the built-in pullback
 * threshold when the saved one is unset.
 */
export function loadSavedMtfSetup(
  setup: PullbackSetup,
  saved: SavedMtfSetup,
  defaultLevel: (rule: Exclude<PullbackSetup["pullbackRule"], "custom">, direction: PullbackSetup["direction"]) => number
): PullbackSetup {
  const level =
    saved.level ?? (saved.pullbackRule === "custom" ? setup.level : defaultLevel(saved.pullbackRule, saved.direction));
  return {
    ...setup,
    direction: saved.direction,
    trendRule: saved.trendRule,
    pullbackRule: saved.pullbackRule,
    level,
    trendRows: structuredClone(saved.trendRows),
    triggerRows: structuredClone(saved.triggerRows),
    name: saved.name,
  };
}
