// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AlertIndustryFilters.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useMemo } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Field, FieldGroup, FieldLegend, FieldContent } from "@/stock-alerts/components/ui/field";
import { GroupedMultiSelect } from "@/stock-alerts/components/ui/grouped-multi-select";
import { buildCascadingOptions, type HierarchyLevel } from "@/stock-alerts/lib/hierarchy-groups";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { COUNTRY_CODE_TO_NAME } from "@/stock-alerts/app/alerts/add/_components/constants";
import type { IndustryFilters } from "@/stock-alerts/app/alerts/add/_components/types";
import {
  addAlertExchangesAtom,
  addAlertCountryAtom,
  addAlertIndustryFiltersAtom,
} from "@/stock-alerts/lib/store/add-alert";

type FilterLevel = keyof IndustryFilters;

const LEVELS: HierarchyLevel<FullStockMetadataRow, FilterLevel>[] = [
  { key: "economies", label: "Economy", get: (r) => r.rbicsEconomy },
  { key: "sectors", label: "Sector", get: (r) => r.rbicsSector },
  { key: "subsectors", label: "Subsector", get: (r) => r.rbicsSubsector },
  { key: "industryGroups", label: "Industry Group", get: (r) => r.rbicsIndustryGroup },
  { key: "industries", label: "Industry", get: (r) => r.rbicsIndustry },
  { key: "subindustries", label: "Subindustry", get: (r) => r.rbicsSubindustry },
];

/**
 * Rows passing the form's exchange / country choice — the same matching the
 * `countSymbols` server action applies (exchange "All" is a no-op; country is
 * a code the metadata may store as either the code or the display name).
 */
export function applyAddAlertBaseFilters(
  rows: FullStockMetadataRow[],
  exchanges: string[],
  country: string
): FullStockMetadataRow[] {
  let out = rows;
  const ex = exchanges.filter((e) => e !== "All");
  if (ex.length > 0) out = out.filter((r) => ex.includes(r.exchange));
  if (country && country !== "All") {
    const name = COUNTRY_CODE_TO_NAME[country];
    const upper = name?.toUpperCase();
    out = out.filter((r) => r.country === country || r.country === name || r.country.toUpperCase() === upper);
  }
  return out;
}

export function AlertIndustryFilters() {
  const exchanges = useAtomValue(addAlertExchangesAtom);
  const country = useAtomValue(addAlertCountryAtom);
  const filters = useAtomValue(addAlertIndustryFiltersAtom);
  const setFilters = useSetAtom(addAlertIndustryFiltersAtom);
  const { data: metadata, isLoading } = useFullStockMetadata();

  const rows = useMemo(() => {
    const all = (metadata ?? []).filter((r) => !r.assetType || r.assetType.toLowerCase() !== "etf");
    return applyAddAlertBaseFilters(all, exchanges, country);
  }, [metadata, exchanges, country]);

  // Every level cascades on all the others (not just its parents), grouped
  // under the parent level's value.
  const options = useMemo(() => buildCascadingOptions(rows, LEVELS, filters), [rows, filters]);

  const hasAnyFilter = LEVELS.some((l) => filters[l.key].length > 0);

  return (
    <FieldGroup>
      <div className="flex items-center justify-between">
        <FieldLegend>Industry Filters (RBICS)</FieldLegend>
        {hasAnyFilter && (
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground underline"
            onClick={() =>
              setFilters({
                economies: [],
                sectors: [],
                subsectors: [],
                industryGroups: [],
                industries: [],
                subindustries: [],
              })
            }
          >
            Clear all
          </button>
        )}
      </div>

      {LEVELS.map(({ key, label }) => (
        <Field key={key}>
          <FieldLegend>{label}</FieldLegend>
          <FieldContent>
            <GroupedMultiSelect
              label={label}
              groups={options[key].groups}
              stale={options[key].stale}
              selected={filters[key]}
              onChange={(v) => setFilters({ ...filters, [key]: v })}
              chips
              placeholder={
                isLoading
                  ? "Loading…"
                  : options[key].groups.length === 0
                    ? "No options available"
                    : `Select ${label.toLowerCase()}…`
              }
              disabled={isLoading}
            />
          </FieldContent>
        </Field>
      ))}
    </FieldGroup>
  );
}
