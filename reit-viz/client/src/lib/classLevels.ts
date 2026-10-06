// React bindings for the classification levels the app shows (logic in
// classTaxonomy.ts): 4 Bloomberg BICS levels, or all 6 for FactSet data.
import { useMemo } from "react";
import { useUniverse } from "@/lib/universeContext";
import { computeClassTaxonomy, visibleLevelsOf, type ClassTaxonomy } from "@/lib/classTaxonomy";

export * from "@/lib/classTaxonomy";

/** The app's classification levels for the loaded universe (re-renders on change). */
export function useClassTaxonomy(): ClassTaxonomy {
  const { allTickers } = useUniverse();
  return useMemo(() => computeClassTaxonomy(allTickers as any[]), [allTickers]);
}

/** Filter + relabel a page's own level list ({key|value|field, label, …}). */
export function useVisibleLevels<T extends Record<string, any>>(
  list: readonly T[],
  keyField: keyof T = "key" as keyof T,
): T[] {
  const tax = useClassTaxonomy();
  return useMemo(() => visibleLevelsOf(list, keyField, undefined, tax), [list, keyField, tax]);
}
