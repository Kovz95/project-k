// The Valuation Screener's ONE scope (docs/valuation-pairs-consolidation-plan.md X4):
// classification / search / manual names / country-exchange / basket, owned by
// pages/ValuationScreener.tsx and read by both tab bodies.
import type { Dispatch, SetStateAction } from "react";
import type { ClassFilters } from "@/components/ClassificationFilters";
import type { GeoFilterResult } from "@/lib/useGeoFilter";
import type { BasketScope } from "@/components/BasketScopeSelect";
import type { TickerMeta } from "@/lib/fetchWorkbookTickers";

export interface ScreenerScope {
  /** Workbook tickers (fetched once by the shell) and whether that fetch has settled. */
  allTickers: TickerMeta[];
  loaded: boolean;
  /** allTickers ∩ the global universe. */
  universeNarrowed: TickerMeta[];
  /** universeNarrowed after classification / search / manual / geo / basket scope. */
  filteredPool: TickerMeta[];
  classFilters: ClassFilters;
  setClassFilters: Dispatch<SetStateAction<ClassFilters>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  manualTickers: Set<string>;
  setManualTickers: Dispatch<SetStateAction<Set<string>>>;
  geo: GeoFilterResult;
  basketScope: BasketScope;
}
