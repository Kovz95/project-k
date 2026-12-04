// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerResultsToolbar.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { Table } from "@tanstack/react-table";
import { XIcon } from "lucide-react";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { Input } from "@/stock-alerts/components/ui/input";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { GroupedMultiSelect } from "@/stock-alerts/components/ui/grouped-multi-select";
import type { OptionGroup } from "@/stock-alerts/lib/hierarchy-groups";
import { REGION_ORDER, regionOfCountry, regionOfExchange, type Region } from "@/stock-alerts/lib/geo-groups";

/**
 * Faceted filters over the scan results. Every option list is built from the
 * column's faceted row model — the rows that pass every *other* column's
 * filter — so the menus cascade: pick a European exchange and the Country
 * menu only lists European countries; pick a sector and the other five RBICS
 * levels narrow to it. Exchange and Country are grouped by region, each RBICS
 * level by its parent level.
 */

type Facet = { columnId: keyof ScanMatch & string; label: string };

const RBICS_LEVELS: (Facet & { parent: (keyof ScanMatch & string) | null })[] = [
  { columnId: "rbicsEconomy", label: "Economy", parent: null },
  { columnId: "rbicsSector", label: "Sector", parent: "rbicsEconomy" },
  { columnId: "rbicsSubsector", label: "Subsector", parent: "rbicsSector" },
  { columnId: "rbicsIndustryGroup", label: "Industry group", parent: "rbicsSubsector" },
  { columnId: "rbicsIndustry", label: "Industry", parent: "rbicsIndustryGroup" },
  { columnId: "rbicsSubindustry", label: "Subindustry", parent: "rbicsIndustry" },
];

const FILTER_LABELS: Record<string, string> = {
  exchange: "Exchange",
  country: "Country",
  assetType: "Type",
  ...Object.fromEntries(RBICS_LEVELS.map((l) => [l.columnId, l.label])),
};

const NOT_MATCHING = "Not in current results";

/**
 * Build grouped options for one column from its faceted rows. `groupOf`
 * names the group a row's value belongs to; `order` fixes the heading order
 * (alphabetical when omitted). Selected values that no longer occur are
 * appended under a "Not in current results" heading so they can be unchecked.
 */
function useFacetGroups(
  table: Table<ScanMatch>,
  columnId: string,
  groupOf: (row: ScanMatch) => string,
  order?: readonly string[]
): { groups: OptionGroup[]; selected: string[]; set: (v: string[]) => void } {
  const column = table.getColumn(columnId);
  const rows = column?.getFacetedRowModel().rows;
  const selected = (column?.getFilterValue() as string[] | undefined) ?? [];
  const groups = React.useMemo<OptionGroup[]>(() => {
    if (!column || !rows) return [];
    const counts = new Map<string, { group: string; count: number }>();
    for (const r of rows) {
      const v = r.original[columnId as keyof ScanMatch];
      if (v == null || v === "") continue;
      const key = String(v);
      const e = counts.get(key);
      if (e) e.count++;
      else counts.set(key, { group: groupOf(r.original), count: 1 });
    }
    const byGroup = new Map<string, OptionGroup["items"]>();
    for (const [value, e] of counts) {
      const list = byGroup.get(e.group);
      const item = { value, label: value, count: e.count };
      if (list) list.push(item);
      else byGroup.set(e.group, [item]);
    }
    const names = order
      ? [...order.filter((n) => byGroup.has(n)), ...[...byGroup.keys()].filter((n) => !order.includes(n)).sort()]
      : [...byGroup.keys()].sort((a, b) => a.localeCompare(b));
    const out: OptionGroup[] = names.map((name) => ({
      name,
      items: (byGroup.get(name) ?? []).sort((a, b) => a.value.localeCompare(b.value)),
    }));
    const missing = selected.filter((v) => !counts.has(v));
    if (missing.length > 0) {
      out.push({ name: NOT_MATCHING, items: missing.map((v) => ({ value: v, label: v, count: 0 })) });
    }
    return out;
    // `selected` is a fresh array each render; compare by content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [column, rows, columnId, groupOf, order, selected.join("\u0000")]);
  const set = React.useCallback(
    (v: string[]) => column?.setFilterValue(v.length > 0 ? v : undefined),
    [column]
  );
  return { groups, selected, set };
}

const exchangeGroupOf = (r: ScanMatch): Region => regionOfExchange(r.exchange);
const countryGroupOf = (r: ScanMatch): Region => regionOfCountry(r.country);

function RegionFacet({
  table,
  columnId,
  label,
  groupOf,
}: {
  table: Table<ScanMatch>;
  columnId: "exchange" | "country";
  label: string;
  groupOf: (r: ScanMatch) => string;
}) {
  const { groups, selected, set } = useFacetGroups(table, columnId, groupOf, REGION_ORDER);
  if (!table.getColumn(columnId)) return null;
  return <GroupedMultiSelect label={label} groups={groups} selected={selected} onChange={set} />;
}

function RbicsFacet({
  table,
  level,
}: {
  table: Table<ScanMatch>;
  level: (typeof RBICS_LEVELS)[number];
}) {
  const groupOf = React.useCallback(
    (r: ScanMatch) => (level.parent ? String(r[level.parent] ?? "") || "Unclassified" : "All economies"),
    [level.parent]
  );
  const { groups, selected, set } = useFacetGroups(table, level.columnId, groupOf);
  if (!table.getColumn(level.columnId)) return null;
  return <GroupedMultiSelect label={level.label} groups={groups} selected={selected} onChange={set} />;
}

function TypeFacet({ table }: { table: Table<ScanMatch> }) {
  const { groups, selected, set } = useFacetGroups(table, "assetType", () => "Asset type");
  if (!table.getColumn("assetType")) return null;
  return <GroupedMultiSelect label="Type" groups={groups} selected={selected} onChange={set} />;
}

/** Chips for every active faceted filter, each removable. */
function ActiveFilterChips({ table }: { table: Table<ScanMatch> }) {
  const active = table
    .getState()
    .columnFilters.filter((f) => Array.isArray(f.value) && (f.value as string[]).length > 0 && FILTER_LABELS[f.id]);
  if (active.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {active.flatMap((f) =>
        (f.value as string[]).map((v) => (
          <Badge key={`${f.id}:${v}`} variant="secondary" className="gap-1 pr-1 text-[11px] font-normal">
            <span className="text-muted-foreground">{FILTER_LABELS[f.id]}:</span> {v}
            <button
              type="button"
              aria-label={`Remove ${FILTER_LABELS[f.id]} ${v}`}
              className="rounded hover:bg-muted-foreground/20"
              onClick={() => {
                const col = table.getColumn(f.id);
                const next = (f.value as string[]).filter((x) => x !== v);
                col?.setFilterValue(next.length > 0 ? next : undefined);
              }}
            >
              <XIcon className="size-3" />
            </button>
          </Badge>
        ))
      )}
    </div>
  );
}

interface ScannerResultsToolbarProps {
  table: Table<ScanMatch>;
}

export function ScannerResultsToolbar({ table }: ScannerResultsToolbarProps) {
  const matchDateColumn = React.useMemo(
    () => table.getAllLeafColumns().find((column) => column.id === "matchDate"),
    [table]
  );
  const filtered = table.getFilteredRowModel().rows.length;
  const total = table.getPreFilteredRowModel().rows.length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Filter ticker..."
          className="h-8 w-32 text-xs"
          value={(table.getColumn("ticker")?.getFilterValue() as string) ?? ""}
          onChange={(e) => table.getColumn("ticker")?.setFilterValue(e.target.value || undefined)}
        />
        <Input
          placeholder="Filter name..."
          className="h-8 w-40 text-xs"
          value={(table.getColumn("name")?.getFilterValue() as string) ?? ""}
          onChange={(e) => table.getColumn("name")?.setFilterValue(e.target.value || undefined)}
        />
        {matchDateColumn && (
          <Input
            placeholder="Filter date..."
            className="h-8 w-32 text-xs"
            value={(matchDateColumn.getFilterValue() as string) ?? ""}
            onChange={(e) => matchDateColumn.setFilterValue(e.target.value || undefined)}
          />
        )}
        <RegionFacet table={table} columnId="exchange" label="Exchange" groupOf={exchangeGroupOf} />
        <RegionFacet table={table} columnId="country" label="Country" groupOf={countryGroupOf} />
        <TypeFacet table={table} />
        <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => table.resetColumnFilters()}>
          Reset filters
        </Button>
        {filtered !== total && (
          <span className="text-[11px] text-muted-foreground">
            {filtered} of {total} rows
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">RBICS</span>
        {RBICS_LEVELS.map((level) => (
          <RbicsFacet key={level.columnId} table={table} level={level} />
        ))}
      </div>
      <ActiveFilterChips table={table} />
    </div>
  );
}
