/**
 * The name and group each indicator picker shows, from the one indicator list (shared/indicatorCatalog.json;
 * reit-viz/docs/indicator-set-parity-plan.md §5 step 9, choice F1). Charts' indicator panel and Add Alert's
 * "Indicator type" (which the Scanner and the Indicator Library share) read them here, so the same indicator has the
 * same name, under the same group, in both. Each picker keeps its own layout.
 *
 * Tests: scripts/indicator-catalog.test.ts (every picker item is named and grouped, names don't repeat in a picker,
 * and each Add Alert category sits beside the indicator its conditions compute).
 */
import catalog from "@shared/indicatorCatalog.json";

export interface PickerName {
  name: string;
  group: string;
  /** A Charts item whose maths differ from the engine's (`differs`): how, from the list's note. */
  differs?: string;
}

interface NamedEntry {
  id: string;
  label: string;
  group: string;
  status: string;
  note?: string;
  charts?: string[];
  conditions?: string[];
  names?: Record<string, string>;
}

const list = catalog as unknown as {
  groups: string[];
  conditionsOnly: Record<string, { label: string; group: string }>;
  entries: NamedEntry[];
};

/** The groups, in the order both pickers show them. */
export const INDICATOR_GROUPS: readonly string[] = list.groups;

/** Sort key for a group (one the list doesn't name sorts last). */
export function indicatorGroupRank(group: string): number {
  const i = INDICATOR_GROUPS.indexOf(group);
  return i === -1 ? INDICATOR_GROUPS.length : i;
}

const byChartsKey = new Map<string, PickerName>();
const byCategory = new Map<string, PickerName>();
for (const e of list.entries) {
  for (const k of e.charts ?? []) {
    byChartsKey.set(k, { name: e.names?.[k] ?? e.label, group: e.group, ...(e.status === "differs" ? { differs: e.note ?? "" } : {}) });
  }
  for (const c of e.conditions ?? []) byCategory.set(c, { name: e.names?.[c] ?? e.label, group: e.group });
}
for (const [c, v] of Object.entries(list.conditionsOnly)) byCategory.set(c, { name: v.label, group: v.group });

/** A Charts indicator's picker name and group: `registry:<id>`, `builtin:<key>` or `ma:<key>`. */
export function chartsPickerName(key: string): PickerName | undefined {
  return byChartsKey.get(key);
}

/** An Add Alert category's picker name and group. */
export function conditionPickerName(category: string): PickerName | undefined {
  return byCategory.get(category);
}

/** A Charts indicator's name for a heading or a row: the list's, else the given fallback (a key the list lacks fails its test). */
export function chartsName(key: string, fallback: string): string {
  return byChartsKey.get(key)?.name ?? fallback;
}
