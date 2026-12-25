// Every condition Add Alert and the Scanner can write, as they write it: each
// condition type in the builder's catalog with the defaults the builder saves
// (addDefaults.ts), every MA type on the MA conditions, and the ready-made Scanner
// templates. Writes stockalert/expr/testdata/ui_conditions.json, which the engine's
// ui_conditions_test.go runs on real and synthetic bars: each must evaluate without
// an error, and hold on some bar and not on another. Before this, conditions that
// could never fire shipped unnoticed (reit-viz/docs/indicator-set-parity-plan.md §2.5).
//   npx tsx --tsconfig tsconfig.json scripts/ui-conditions-fixture.ts --write
// scripts/indicator-catalog.test.ts fails while the file is out of date.
import fs from "node:fs";
import path from "node:path";
import { ALL_CONDITIONS } from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";
import { resolveParamsForAdd } from "@/stock-alerts/app/alerts/add/_components/addDefaults";
import { conditionEntryToExpression, type ConditionCategory, type ConditionEntry, type ConditionParams } from "@/stock-alerts/app/alerts/add/_components/types";
import { MA_SLOPE_MA_TYPES, MA_TYPES } from "@/stock-alerts/lib/indicator-library";
import { BUILT_IN_SCANNER_TEMPLATES } from "@/stock-alerts/viz/scanner-templates";
import { conditionIndicators } from "@/stock-alerts/viz/condition-indicators";
import { ALERT_EXPR_ID, ALERT_EXPR_PRICE_ID } from "@/lib/indicatorRegistry";

export const UI_FIXTURE = path.resolve(import.meta.dirname, "../../stockalert/expr/testdata/ui_conditions.json");

/**
 * Settings the user types where the builder has no default (a price level), and
 * levels the builder's default can't reach on the test's bars, with why. Keyed by
 * condition type.
 */
export const TEST_SETTINGS: Record<string, { params: Partial<ConditionParams>; why: string }> = {
  price_above: { params: { priceValue: 100 }, why: "a price the user types" },
  price_below: { params: { priceValue: 100 }, why: "a price the user types" },
  price_equals: { params: { priceValue: 100 }, why: "a price the user types" },
  price_between: { params: { priceValue: 60, priceValue2: 75 }, why: "a price the user types" },
  approaching_from_above: { params: { priceValue: 70 }, why: "a price the user types" },
  approaching_from_below: { params: { priceValue: 70 }, why: "a price the user types" },
  ent_low: { params: { entLevel: 0.75 }, why: "the builder's 0.2 is below any 20-bar entropy on the test's bars (0.63 at the lowest)" },
  mad_compare: { params: { madLevel: 2 }, why: "the builder's 0 holds whenever the price moved at all" },
  ac_momentum: { params: { acSource: "rsi" }, why: "returns never correlate past the 95% band on the test's bars; the RSI's level, which persists, does" },
  hurst_level: { params: { hurstWindow: 60 }, why: "a 252-bar Hurst never passes 0.6 on the test's bars; a 60-bar one swings further" },
  val_above: { params: { valValue: 15 }, why: "a value the user types" },
  val_below: { params: { valValue: 15 }, why: "a value the user types" },
  val_cross_above: { params: { valValue: 15 }, why: "a value the user types" },
  val_cross_below: { params: { valValue: 15 }, why: "a value the user types" },
};
/** Condition types whose MA type is a setting: written once per type offered. */
const MA_TYPED = new Set(["price_above_ma", "price_below_ma", "price_cross_above_ma", "price_cross_below_ma", "price_near_ma", "ma_crossover"]);

export interface UiCondition {
  /** category/type[/variant] */
  id: string;
  label: string;
  expression: string;
  /** What Open in Charts draws as the Alert indicator for it (the engine's own line), and whether on the candles:
   *  ui_conditions_test.go computes each as PriceService.ComputeSeries would, and checks the place. */
  alertIndicators?: { expr: string; onPrice: boolean }[];
}

/** The condition with the Alert indicators Open in Charts hands over for it. */
function withAlertIndicators(c: UiCondition): UiCondition {
  const alertIndicators = conditionIndicators([c.expression]).indicators.flatMap((i) =>
    i.kind === "registry" && (i.id === ALERT_EXPR_ID || i.id === ALERT_EXPR_PRICE_ID) && i.text?.expr
      ? [{ expr: i.text.expr, onPrice: i.id === ALERT_EXPR_PRICE_ID }]
      : []);
  return alertIndicators.length ? { ...c, alertIndicators } : c;
}

function write(category: string, type: string, params: Partial<ConditionParams>): string {
  return conditionEntryToExpression({ id: "fixture", category, type, params } as unknown as ConditionEntry);
}
/** As the builder's "Add condition" saves it. */
function asAdded(category: string, type: string, params: Partial<ConditionParams>): string {
  return write(category, type, resolveParamsForAdd(category as ConditionCategory, type, { ...TEST_SETTINGS[type]?.params, ...params } as ConditionParams));
}

export function uiConditions(): UiCondition[] {
  const out: UiCondition[] = [];
  for (const c of ALL_CONDITIONS) {
    const id = `${c.category}/${c.type}`;
    if (c.category === "moving_average" && MA_TYPED.has(c.type)) {
      for (const maType of MA_TYPES) out.push({ id: `${id}/${maType}`, label: `${c.label} (${maType})`, expression: asAdded(c.category, c.type, { maType }) });
    } else if (c.category === "ma_slope_curve") {
      for (const maType of MA_SLOPE_MA_TYPES) out.push({ id: `${id}/${maType}`, label: `${c.label} (${maType})`, expression: asAdded(c.category, c.type, { maSlopeMaType: maType }) });
    } else {
      out.push({ id, label: c.label, expression: asAdded(c.category, c.type, {}) });
    }
  }
  for (const t of BUILT_IN_SCANNER_TEMPLATES) {
    for (const g of t.timeframeGroups ?? []) {
      for (const c of g.conditions) {
        // Saved as they are: a template's conditions carry their settings.
        out.push({ id: `template/${t.id}/${g.timeframe}/${c.type}`, label: `${t.name}: ${c.type}`, expression: write(c.category, c.type, c.params) });
      }
    }
  }
  return out;
}

export function fixtureText(): string {
  const conditions = uiConditions().map(withAlertIndicators);
  const empty = conditions.filter((c) => !c.expression.trim());
  if (empty.length) throw new Error(`these write nothing; give them a setting in TEST_SETTINGS: ${empty.map((c) => c.id).join(", ")}`);
  const note = "Written by reit-viz/scripts/ui-conditions-fixture.ts --write. Every condition Add Alert and the Scanner can write; ui_conditions_test.go runs each, and computes the Alert indicators Open in Charts draws for it.";
  return JSON.stringify({ note, conditions }, null, 1) + "\n";
}

if (process.argv.includes("--write")) {
  fs.writeFileSync(UI_FIXTURE, fixtureText());
  console.log(`wrote ${UI_FIXTURE}`);
}
