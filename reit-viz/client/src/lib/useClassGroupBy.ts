// "Group by" state for a table grouped by classification levels
// (docs/universe-group-by-plan.md): Universe › Workbook and Universe › Global.
// Keys: reit-viz:<pageKey>:groupBy / :groupNested / :collapsed-v1.
import { useMemo } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { ALL_CLASS_KEYS, visibleClassKey, type ClassTaxonomy } from "@/lib/classTaxonomy";

export function useClassGroupBy(pageKey: string, tax: ClassTaxonomy) {
  const [groupByRaw, setGroupBy] = usePersistedState<string>(`reit-viz:${pageKey}:groupBy`, "none");
  const [groupNested, setGroupNested] = usePersistedState<boolean>(`reit-viz:${pageKey}:groupNested`, true);
  // A saved level the data hides (Subsector under BICS) shows as its visible twin.
  const groupBy: string =
    groupByRaw === "none" || !(ALL_CLASS_KEYS as string[]).includes(groupByRaw) ? "none" : visibleClassKey(groupByRaw, tax);
  // Nested = every level from the top down to the picked one; off = that level only.
  const groupLevels = useMemo<string[]>(() => {
    if (groupBy === "none") return [];
    const at = tax.keys.indexOf(groupBy as (typeof tax.keys)[number]);
    if (at < 0) return [];
    return groupNested ? tax.keys.slice(0, at + 1) : [groupBy];
  }, [groupBy, groupNested, tax]);
  const groups = useCollapsedGroups(`reit-viz:${pageKey}:collapsed-v1`);
  /** The picked level is the top one, where Nested changes nothing. */
  const atTopLevel = groupBy !== "none" && tax.keys.indexOf(groupBy as (typeof tax.keys)[number]) === 0;
  return { groupByRaw, groupBy, setGroupBy, groupNested, setGroupNested, groupLevels, groups, atTopLevel };
}
