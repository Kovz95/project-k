import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { ScanMatch } from "../../../../../../gen/ts/price/v1/price";

const facetedFilterFn: FilterFn<ScanMatch> = (row, columnId, filterValue: string[]) => {
  if (!filterValue || filterValue.length === 0) return true;
  return filterValue.includes(String(row.getValue(columnId)));
};
facetedFilterFn.autoRemove = (val: unknown) => !val || (Array.isArray(val) && val.length === 0);

/**
 * Format the scanner's match_date for display.
 *
 * Hourly bars arrive as RFC3339 strings whose wall-clock time is US/Eastern but
 * are labelled UTC ("Z") by the backend (e.g. "2026-06-15T15:30:00Z" is really
 * 3:30 PM ET, the day's final bar). We therefore read the wall-clock fields
 * as-is via the UTC getters — which avoids any browser-local timezone shift —
 * and render them as 12-hour Eastern. Daily/weekly values are date-only
 * ("YYYY-MM-DD") and are shown unchanged.
 */
function formatMatchDate(value: unknown): string {
  if (typeof value !== "string" || value === "") return "";
  if (!value.includes("T")) return value; // date-only (daily/weekly)
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const hours24 = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${date} ${hours12}:${minutes} ${period} ET`;
}

export function getScannerColumns(hasMatchDates: boolean): ColumnDef<ScanMatch>[] {
  const columns: ColumnDef<ScanMatch>[] = [
    {
      accessorKey: "ticker",
      header: "Ticker",
      enableSorting: true,
      enableColumnFilter: true,
    },
    {
      accessorKey: "name",
      header: "Name",
      enableSorting: true,
      enableColumnFilter: true,
    },
  ];

  if (hasMatchDates) {
    columns.push({
      accessorKey: "matchDate",
      header: "Match Date",
      enableSorting: true,
      enableColumnFilter: true,
      cell: ({ getValue }) => formatMatchDate(getValue()),
    });
  }

  columns.push(
    {
      accessorKey: "exchange",
      header: "Exchange",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "country",
      header: "Country",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "assetType",
      header: "Type",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "price",
      header: "Price",
      enableSorting: true,
      enableColumnFilter: false,
      cell: ({ getValue }) => {
        const v = getValue();
        return typeof v === "number" ? v.toFixed(2) : String(v ?? "");
      },
    },
    {
      accessorKey: "rbicsSector",
      header: "RBICS Sector",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "rbicsIndustry",
      header: "RBICS Industry",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
  );

  return columns;
}
