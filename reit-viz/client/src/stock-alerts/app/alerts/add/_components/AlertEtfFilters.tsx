// Ported from stockalert/apps/ui/web/app/alerts/add/_components/AlertEtfFilters.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useMemo } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Field, FieldGroup, FieldLegend, FieldContent } from "@/stock-alerts/components/ui/field";
import { GroupedMultiSelect } from "@/stock-alerts/components/ui/grouped-multi-select";
import { buildCascadingOptions, type HierarchyLevel } from "@/stock-alerts/lib/hierarchy-groups";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import { useFullStockMetadata } from "@/stock-alerts/lib/hooks/useStockDatabase";
import { applyAddAlertBaseFilters } from "@/stock-alerts/app/alerts/add/_components/AlertIndustryFilters";
import type { EtfFilters } from "@/stock-alerts/app/alerts/add/_components/types";
import {
  addAlertExchangesAtom,
  addAlertCountryAtom,
  addAlertEtfFiltersAtom,
} from "@/stock-alerts/lib/store/add-alert";

type EtfFilterLevel = keyof EtfFilters;

const LEVELS: HierarchyLevel<FullStockMetadataRow, EtfFilterLevel>[] = [
  { key: "etfIssuers", label: "ETF Issuer", get: (r) => r.etfIssuer },
  { key: "assetClasses", label: "Asset Class", get: (r) => r.etfAssetClass },
  { key: "etfFocuses", label: "ETF Focus", get: (r) => r.etfFocus },
  { key: "etfNiches", label: "ETF Niche", get: (r) => r.etfNiche },
];

export function AlertEtfFilters() {
  const exchanges = useAtomValue(addAlertExchangesAtom);
  const country = useAtomValue(addAlertCountryAtom);
  const filters = useAtomValue(addAlertEtfFiltersAtom);
  const setFilters = useSetAtom(addAlertEtfFiltersAtom);
  const { data: metadata, isLoading } = useFullStockMetadata();

  const rows = useMemo(() => {
    const etfs = (metadata ?? []).filter((r) => r.assetType && r.assetType.toLowerCase() === "etf");
    return applyAddAlertBaseFilters(etfs, exchanges, country);
  }, [metadata, exchanges, country]);

  const options = useMemo(() => buildCascadingOptions(rows, LEVELS, filters), [rows, filters]);

  const hasAnyFilter = LEVELS.some((l) => filters[l.key].length > 0);

  return (
    <FieldGroup>
      <div className="flex items-center justify-between">
        <FieldLegend>ETF Filters</FieldLegend>
        {hasAnyFilter && (
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground underline"
            onClick={() => setFilters({ etfIssuers: [], assetClasses: [], etfFocuses: [], etfNiches: [] })}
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
