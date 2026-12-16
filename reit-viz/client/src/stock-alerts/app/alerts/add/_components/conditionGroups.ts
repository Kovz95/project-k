// Ported from stockalert/apps/ui/web/app/alerts/add/_components/conditionGroups.ts (the Next UI, deleted in P8 Step 5).
/**
 * Indicator grouping and names for the condition builder: which group each condition category belongs to, its name,
 * and the order the groups appear in. Since step 9 of reit-viz/docs/indicator-set-parity-plan.md (choice F1) they come
 * from the one indicator list (shared/indicatorCatalog.json, via lib/indicatorNames.ts), so Charts' indicator panel
 * shows the same indicator under the same name and group.
 *
 * Consumed by:
 *   - `conditionCatalog.ts` → `GROUPED_CATEGORY_OPTIONS` (the "Indicator type"
 *     dropdown in the Add-Alert / Scanner condition builder)
 *   - `lib/indicator-library.ts` (the /indicators reference page)
 *
 * A category the list doesn't place fails scripts/indicator-catalog.test.ts; until then it shows under "Other".
 */
import type { ConditionCategory } from "@/stock-alerts/app/alerts/add/_components/types";
import { INDICATOR_GROUPS, conditionPickerName, indicatorGroupRank } from "@/lib/indicatorNames";

export const INDICATOR_GROUP_ORDER: readonly string[] = INDICATOR_GROUPS;

export type IndicatorGroupName = string;

/** Where a category the list doesn't place shows (last). */
export const OTHER_GROUP = "Other";

/** The category's group in the list. */
export function categoryGroup(category: ConditionCategory | string): IndicatorGroupName {
  return conditionPickerName(category)?.group ?? OTHER_GROUP;
}

/** The category's name in the list, else its id. */
export function categoryName(category: ConditionCategory | string): string {
  return conditionPickerName(category)?.name ?? category;
}

/** Sort key for a group name (unknown names sort last). */
export function groupRank(group: string): number {
  return indicatorGroupRank(group);
}
