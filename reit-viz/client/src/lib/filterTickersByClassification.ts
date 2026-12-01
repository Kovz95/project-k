// Filter a ticker-meta list by classification dimension sets + free-text
// search + manually added tickers. Used by the classification filter bars on
// SimilarSetups / Trendlines / SupportResistance / PairsScreener / L&T.
// Custom tag columns (`tag:<id>` keys, docs/custom-tags-plan.md) filter too.
import { activeFilterKeys, matchesFilterKeys, tagSearchText } from "@/lib/tickerTagsCore";

const CLASS_DIMS = [
  "economy",
  "sector",
  "subsector",
  "industryGroup",
  "industry",
  "subindustry",
] as const;

/**
 * Returns tickers that match every non-empty classification dimension AND the
 * search text; tickers named in manualTickers are always included (union).
 * With no criteria at all, returns the full list (callers gate on
 * "no filters" themselves when they want an empty default).
 */
export function filterTickersByClassification(
  tickers: any[],
  classFilters?: Record<string, Set<string> | undefined>,
  industrySearch?: string,
  manualTickers?: Set<string> | string[] | null
): any[] {
  const list = Array.isArray(tickers) ? tickers : [];
  const search = (industrySearch ?? "").trim().toLowerCase();
  const manual = new Set(
    Array.from(manualTickers ?? []).map((t) => String(t).toUpperCase())
  );

  const activeDims = activeFilterKeys(classFilters as Record<string, unknown> | undefined);

  if (activeDims.length === 0 && !search) {
    // No class chips and no search: nothing to union the manual names with —
    // manual-only means just those names (not the whole list, which would turn
    // a 3-leg pair combo into every pair in the universe).
    return manual.size === 0 ? list : list.filter((t) => manual.has(String(t?.ticker ?? "").toUpperCase()));
  }

  const matched = list.filter((t) => {
    if (!t) return false;
    if (manual.has(String(t.ticker ?? "").toUpperCase())) return true;
    if (activeDims.length && !matchesFilterKeys(t, classFilters as Record<string, unknown>, activeDims)) return false;
    if (search) {
      const hay = `${t.ticker ?? ""} ${t.name ?? ""} ${CLASS_DIMS.map((d) => t[d] ?? "").join(" ")} ${tagSearchText(t)}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  return matched;
}
