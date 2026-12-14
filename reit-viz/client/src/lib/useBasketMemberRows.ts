// Basket member → classified row (docs/universe-group-by-plan.md §13): what the
// Baskets tab groups members by. Both universes, with reclassifications applied;
// names hidden from the Global list and delisted ones still read their class.
import { useMemo } from "react";
import { useUniverse } from "@/lib/universeContext";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { memberRowLookup } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";

export function useBasketMemberRows(): Map<string, ScopeRow> {
  const { allTickers } = useUniverse();
  const { metas, hidden, delisted } = useGlobalUniverse();
  return useMemo(
    () => memberRowLookup(allTickers as ScopeRow[], [...metas, ...(hidden ?? []), ...(delisted ?? [])] as ScopeRow[]),
    [allTickers, metas, hidden, delisted],
  );
}
