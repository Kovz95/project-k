// The "Pullback in trend" builder (Add Alert's and the Scanner's PullbackPresetBuilder) through the connector:
// save_pullback_setup saves a setup by name as the builder's Save does (mtf-setup-actions.saveMtfSetup, with the
// payload lib/mtf-setup-types toSavedMtfSetup makes), and the builder lists it in both tabs. The setup is the
// builder's own, from its opening state (DEFAULT_PULLBACK_SETUP) with its own choices made, checked by its own
// validateSetup: so trend_rule or pullback_rule custom with no rows starts from the built-in's rows, as there. delete_saved's pullback_setup is its Delete.
import { z } from "zod";
import {
  DEFAULT_PULLBACK_SETUP, PULLBACK_PAIRS, PULLBACK_RULES, PULLBACK_TREND_RULES, applySetupTemplate, chooseSetupTrend, chooseSetupTrigger,
  pullbackAlertName, pullbackExpressions, pullbackPair, pullbackRuleInfo, updateSetup, validateSetup, type PullbackSetup,
} from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import { OPERANDS, RULE_OPERATORS, SETUP_TEMPLATES, operandInfo, type SetupOperand, type SetupRule } from "@/stock-alerts/app/alerts/add/_components/setupRules";
import { isSavedMtfSetup, toSavedMtfSetup, type SavedMtfSetup } from "@/stock-alerts/lib/mtf-setup-types";
import type { Kit } from "./siteTools";

const enumOf = (xs: readonly string[]) => xs as unknown as [string, ...string[]];
/** A row's operand as the builder stores it (lib/setupRules SetupOperand): a period left out reads the kind's own. */
const OPERAND = z.object({
  kind: z.enum(enumOf(OPERANDS.map((o) => o.kind))), tf: z.enum(["higher", "lower"]), period: z.number().optional(),
}).strict();
/** A custom row (SetupRule): the operand against a number, another operand, or its own value some bars earlier. */
const RULE = z.object({
  left: OPERAND, op: z.enum(enumOf(RULE_OPERATORS)),
  right: z.union([
    z.object({ kind: z.literal("number"), value: z.number() }).strict(),
    z.object({ kind: z.literal("operand"), operand: OPERAND }).strict(),
    z.object({ kind: z.literal("ago"), bars: z.number() }).strict(),
  ]),
}).strict();

interface Ask {
  name?: string; template?: string; pair: PullbackSetup["pair"]; direction?: PullbackSetup["direction"];
  trend_rule?: PullbackSetup["trendRule"]; pullback_rule?: PullbackSetup["pullbackRule"]; level?: number;
  trend_rows?: SetupRule[]; trigger_rows?: SetupRule[]; replace: boolean;
}

/** The builder's setup for what was asked: its opening state, then the form's own choices in its order (the pair,
 *  the direction, the trend list, the trigger list, all through the builder's updateSetup / chooseSetupTrend /
 *  chooseSetupTrigger), then what is typed (the threshold, the rows, the name). */
export function pullbackSetupOf(a: Ask): PullbackSetup {
  let s = updateSetup(DEFAULT_PULLBACK_SETUP, { pair: a.pair });
  if (a.template) {
    const own = (["direction", "trend_rule", "pullback_rule", "level", "trend_rows", "trigger_rows"] as const).filter((k) => a[k] !== undefined);
    if (own.length) throw new Error(`a template fills the direction and both lists, as the builder's Templates do: leave out ${own.join(", ")}`);
    s = applySetupTemplate(s, SETUP_TEMPLATES.find((x) => x.id === a.template)!);
    return a.name === undefined ? s : { ...s, name: a.name };
  }
  if (a.direction !== undefined) s = updateSetup(s, { direction: a.direction });
  if (a.trend_rule !== undefined) s = chooseSetupTrend(s, a.trend_rule);
  if (a.pullback_rule !== undefined) s = chooseSetupTrigger(s, a.pullback_rule);
  // The rows are edited only on a custom list, and the threshold only on a built-in rule that has one.
  if (s.trendRule !== "custom" && a.trend_rows) throw new Error("trend_rows are a custom trend's: give trend_rule: custom, or leave them out");
  if (s.pullbackRule !== "custom" && a.trigger_rows) throw new Error("trigger_rows are a custom trigger's: give pullback_rule: custom, or leave them out");
  if (s.pullbackRule === "custom" && a.level !== undefined) throw new Error("a custom trigger has no threshold: level is a built-in pullback rule's");
  if (s.pullbackRule !== "custom" && a.level !== undefined && pullbackRuleInfo(s.pullbackRule).levelLabel === null) throw new Error(`"${pullbackRuleInfo(s.pullbackRule).label[s.direction]}" takes no level`);
  if (a.level !== undefined) s = { ...s, level: a.level };
  if (a.trend_rows) s = { ...s, trendRows: a.trend_rows };
  if (a.trigger_rows) s = { ...s, triggerRows: a.trigger_rows };
  return a.name === undefined ? s : { ...s, name: a.name };
}

/** An operand given a period its kind doesn't take (Close, High, Low, SuperTrend): the builder offers none. */
const periodless = (rows: SetupRule[]): SetupOperand | undefined =>
  rows.flatMap((r) => [r.left, ...(r.right.kind === "operand" ? [r.right.operand] : [])]).find((o) => o.period !== undefined && operandInfo(o.kind).defaultPeriod === null);

export function pullbackSetupTool(k: Kit): void {
  const { tool, api, sa } = k;
  // A setup of the same name is written over, as the builder's Save does ("Updated setup"): so it takes a yes.
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  tool("save_pullback_setup", {
    title: "Save a Pullback in trend setup",
    description: [
      "Save a \"Pullback in trend\" setup by name, as the builder's Save does on Add Alert and on the Scanner: both list it, and loading it fills the builder (its pair stays as picked there).",
      "A setup is a direction, a trend rule (ema, ema_stack, supertrend, or custom with `trend_rows`) and a trigger (rsi, ema_touch, stoch, off_extreme with its `level`, or custom with `trigger_rows`), or one of the builder's `template`s, which fill both lists. Custom without rows starts from the built-in's rows, as on the page.",
      "A row compares an operand ({kind, tf: higher or lower, period}) to a number, another operand, or its own value `bars` earlier. `pair` (weekly_daily or daily_hourly) is what the rows are checked against, as the builder checks them; it isn't saved.",
      "A setup of this `name` is replaced only with `replace: true`. The answer gives the conditions it makes on that pair; create_alerts makes the alert. delete_saved (`pullback_setup`) deletes one.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80).optional(),
      template: z.enum(enumOf(SETUP_TEMPLATES.map((t) => t.id))).optional(),
      pair: z.enum(enumOf(PULLBACK_PAIRS.map((p) => p.value))).default(DEFAULT_PULLBACK_SETUP.pair),
      direction: z.enum(["long", "short"]).optional(),
      trend_rule: z.enum(enumOf([...PULLBACK_TREND_RULES.map((r) => r.value), "custom"])).optional(),
      pullback_rule: z.enum(enumOf([...PULLBACK_RULES.map((r) => r.value), "custom"])).optional(),
      level: z.number().optional(),
      trend_rows: z.array(RULE).max(12).optional(), trigger_rows: z.array(RULE).max(12).optional(),
      replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a Pullback in trend setup" },
  }, (async (a: Ask) => {
    const setup = pullbackSetupOf(a);
    // The builder's Save wants a name and a setup it would apply.
    if (!setup.name.trim()) throw new Error("give the setup a `name`: the builder saves only a named setup");
    const odd = periodless([...setup.trendRows, ...setup.triggerRows]);
    if (odd) throw new Error(`${operandInfo(odd.kind).label} takes no period`);
    const why = validateSetup(setup);
    if (why) throw new Error(why);
    const payload = toSavedMtfSetup(setup);
    if (!isSavedMtfSetup(payload)) throw new Error("this setup isn't one the builder could load again");
    const have = await sa<SavedMtfSetup[]>(api, "mtf-setup-actions", "listMtfSetups", []);
    const twin = have.find((x) => x.name === payload.name);
    if (twin && !a.replace) return { saved: false, already_there: { name: twin.name, direction: twin.direction, saved_at: twin.savedAt }, note: "a setup of this name is saved: give another `name`, or `replace: true` to write over it as the builder's Save would" };
    await sa<void>(api, "mtf-setup-actions", "saveMtfSetup", [payload]);
    const rows = (rule: string, n: number) => (rule === "custom" ? `custom: ${n} rule${n === 1 ? "" : "s"}` : rule);
    return {
      saved: true, name: payload.name, ...(twin ? { replaced: true } : {}), direction: payload.direction,
      trend: rows(payload.trendRule, payload.trendRows.length), trigger: rows(payload.pullbackRule, payload.triggerRows.length),
      ...(payload.pullbackRule !== "custom" && pullbackRuleInfo(payload.pullbackRule).levelLabel ? { level: payload.level } : {}),
      // What the builder's Apply would hand Add Alert on this pair.
      on: pullbackPair(setup.pair).short, conditions: pullbackExpressions(setup), alert_name: pullbackAlertName(setup),
      setups_now: have.length + (twin ? 0 : 1),
    };
  }), true);
}
