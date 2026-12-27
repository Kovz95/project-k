// Ported from stockalert/apps/ui/web/components/market-data-filters.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { GroupedMultiSelect } from "@/stock-alerts/components/ui/grouped-multi-select";
import { buildCascadingOptions, type HierarchyLevel, type OptionGroup } from "@/stock-alerts/lib/hierarchy-groups";
import { groupByRegion, regionOfCountry, regionOfExchange } from "@/stock-alerts/lib/geo-groups";
import type { FullStockMetadataRow } from "@/stock-alerts/actions/stock-database-actions";
import type {
  StockDatabaseFiltersState,
  AssetTypeFilter,
} from "@/stock-alerts/app/database/stock/_components/types";

/**
 * Shared market-data / RBICS / ETF filter controls, used by every page that
 * narrows the stock universe: the Scanner, the Stock Database, and the Alerts /
 * Delete-Alerts sidebars. Every field is a click-through group menu (Country
 * and Exchange grouped by region, each RBICS / ETF level grouped under its
 * parent level) and every option list cascades on all the other selections:
 * pick a European exchange and Country only lists European countries; pick a
 * subindustry and Economy narrows to the one it belongs to.
 *
 * Generic over `T extends StockDatabaseFiltersState`: callers pass their full
 * filter state (e.g. AlertFiltersState) and the merge `{ ...filters, ...patch }`
 * preserves any page-specific fields the component doesn't touch. It renders the
 * fields only — no card, header, or Clear button — so each consumer supplies its
 * own chrome.
 */

type RbicsKey = "economies" | "sectors" | "subsectors" | "industryGroups" | "industries" | "subindustries";
const RBICS_LEVELS: HierarchyLevel<FullStockMetadataRow, RbicsKey>[] = [
  { key: "economies", label: "Economy", get: (r) => r.rbicsEconomy },
  { key: "sectors", label: "Sector", get: (r) => r.rbicsSector },
  { key: "subsectors", label: "Subsector", get: (r) => r.rbicsSubsector },
  { key: "industryGroups", label: "Industry group", get: (r) => r.rbicsIndustryGroup },
  { key: "industries", label: "Industry", get: (r) => r.rbicsIndustry },
  { key: "subindustries", label: "Subindustry", get: (r) => r.rbicsSubindustry },
];

type EtfKey = "issuers" | "assetClasses" | "focuses" | "niches";
const ETF_LEVELS: HierarchyLevel<FullStockMetadataRow, EtfKey>[] = [
  { key: "issuers", label: "Issuer", get: (r) => r.etfIssuer },
  { key: "assetClasses", label: "Asset class", get: (r) => r.etfAssetClass },
  { key: "focuses", label: "Focus", get: (r) => r.etfFocus },
  { key: "niches", label: "Niche", get: (r) => r.etfNiche },
];

function countBy(rows: FullStockMetadataRow[], get: (r: FullStockMetadataRow) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const v = get(r);
    if (!v) continue;
    m.set(v, (m.get(v) ?? 0) + 1);
  }
  return m;
}

export function MarketDataFilters<T extends StockDatabaseFiltersState>({
  data,
  filters,
  onFiltersChange,
}: {
  data: FullStockMetadataRow[];
  filters: T;
  onFiltersChange: (next: T) => void;
}) {
  const isEtf = (r: FullStockMetadataRow) => r.assetType === "ETF" || !!r.etfIssuer;
  const isStock = (r: FullStockMetadataRow) => r.assetType === "Stock" || (!!r.rbicsEconomy && !r.etfIssuer);

  // Rows passing the asset-type choice (the geography and classification
  // menus all cascade on it).
  const typed = React.useMemo(() => {
    if (filters.assetType === "Stocks") return data.filter(isStock);
    if (filters.assetType === "ETFs") return data.filter(isEtf);
    if (filters.assetType === "Futures") return data.filter((r) => r.assetType === "Future");
    return data;
  }, [data, filters.assetType]);

  // Country options from rows passing Exchange; Exchange options from rows
  // passing Country — so each narrows the other.
  const countryGroups = React.useMemo(() => {
    const rows =
      filters.exchanges.length > 0 ? typed.filter((r) => filters.exchanges.includes(r.exchange)) : typed;
    const counts = countBy(rows, (r) => r.country);
    return groupByRegion([...counts.keys()], regionOfCountry, counts);
  }, [typed, filters.exchanges]);
  const exchangeGroups = React.useMemo(() => {
    const rows =
      filters.countries.length > 0 ? typed.filter((r) => filters.countries.includes(r.country)) : typed;
    const counts = countBy(rows, (r) => r.exchange);
    return groupByRegion([...counts.keys()], regionOfExchange, counts);
  }, [typed, filters.countries]);

  // Classification menus cascade on geography too.
  const geoRows = React.useMemo(
    () =>
      typed.filter(
        (r) =>
          (filters.countries.length === 0 || filters.countries.includes(r.country)) &&
          (filters.exchanges.length === 0 || filters.exchanges.includes(r.exchange))
      ),
    [typed, filters.countries, filters.exchanges]
  );
  const stocksOnly = React.useMemo(() => geoRows.filter(isStock), [geoRows]);
  const etfsOnly = React.useMemo(() => geoRows.filter(isEtf), [geoRows]);

  const rbics = React.useMemo(
    () =>
      buildCascadingOptions(stocksOnly, RBICS_LEVELS, {
        economies: filters.economies,
        sectors: filters.sectors,
        subsectors: filters.subsectors,
        industryGroups: filters.industryGroups,
        industries: filters.industries,
        subindustries: filters.subindustries,
      }),
    [
      stocksOnly,
      filters.economies,
      filters.sectors,
      filters.subsectors,
      filters.industryGroups,
      filters.industries,
      filters.subindustries,
    ]
  );
  const etf = React.useMemo(
    () =>
      buildCascadingOptions(etfsOnly, ETF_LEVELS, {
        issuers: filters.issuers,
        assetClasses: filters.assetClasses,
        focuses: filters.focuses,
        niches: filters.niches,
      }),
    [etfsOnly, filters.issuers, filters.assetClasses, filters.focuses, filters.niches]
  );

  const update = (patch: Partial<StockDatabaseFiltersState>) => {
    onFiltersChange({ ...filters, ...patch });
  };

  const field = (
    label: string,
    groups: OptionGroup[],
    selected: string[],
    onChange: (v: string[]) => void,
    stale?: string[]
  ) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <GroupedMultiSelect
        label={label}
        groups={groups}
        selected={selected}
        onChange={onChange}
        chips
        stale={stale}
        placeholder={`All ${label.toLowerCase()}`}
      />
    </div>
  );

  return (
    <>
      {field("Country", countryGroups, filters.countries, (v) => update({ countries: v }))}
      {field("Exchange", exchangeGroups, filters.exchanges, (v) => update({ exchanges: v }))}

      <div className="space-y-2">
        <Label className="text-xs">Asset type</Label>
        <Select
          value={filters.assetType}
          onValueChange={(v) => update({ assetType: v as AssetTypeFilter })}
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="All">All</SelectItem>
            <SelectItem value="Stocks">Stocks</SelectItem>
            <SelectItem value="ETFs">ETFs</SelectItem>
            <SelectItem value="Futures">Futures</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {(filters.assetType === "All" || filters.assetType === "Stocks") && (
        <>
          <div className="border-t pt-2 mt-2">
            <Label className="text-xs font-medium text-muted-foreground">Stock (RBICS)</Label>
          </div>
          {RBICS_LEVELS.map((l) =>
            <React.Fragment key={l.key}>
              {field(l.label, rbics[l.key].groups, filters[l.key], (v) => update({ [l.key]: v }), rbics[l.key].stale)}
            </React.Fragment>
          )}
        </>
      )}

      {(filters.assetType === "All" || filters.assetType === "ETFs") && (
        <>
          <div className="border-t pt-2 mt-2">
            <Label className="text-xs font-medium text-muted-foreground">ETF</Label>
          </div>
          {ETF_LEVELS.map((l) =>
            <React.Fragment key={l.key}>
              {field(l.label, etf[l.key].groups, filters[l.key], (v) => update({ [l.key]: v }), etf[l.key].stale)}
            </React.Fragment>
          )}
        </>
      )}
    </>
  );
}
