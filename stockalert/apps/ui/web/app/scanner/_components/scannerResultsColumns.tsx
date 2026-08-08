import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { ScanMatch } from "../../../../../../gen/ts/price/v1/price";

const facetedFilterFn: FilterFn<ScanMatch> = (row, columnId, filterValue: string[]) => {
  if (!filterValue || filterValue.length === 0) return true;
  return filterValue.includes(String(row.getValue(columnId)));
};
facetedFilterFn.autoRemove = (val: unknown) => !val || (Array.isArray(val) && val.length === 0);

/**
 * Format the scanner's match_date for display. Hourly values are RFC3339 UTC
 * instants which we render in US Eastern (ET) 12-hour time so every market's
 * bars are shown in one consistent, local-to-the-user timezone. Daily/weekly
 * values are date-only and shown unchanged. The raw ISO value backs sorting.
 */
function formatMatchDate(value: unknown): string {
  if (typeof value !== "string" || value === "") return "";
  if (!value.includes("T")) return value; // date-only (daily/weekly)
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")} ${get("dayPeriod")} ET`;
}

export function getScannerColumns(
  hasMatchDates: boolean,
  hasConditionValues: boolean,
  hasTicker2: boolean
): ColumnDef<ScanMatch>[] {
  const columns: ColumnDef<ScanMatch>[] = [
    {
      accessorKey: "ticker",
      header: hasTicker2 ? "Ticker 1" : "Ticker",
      enableSorting: true,
      enableColumnFilter: true,
    },
  ];

  if (hasTicker2) {
    columns.push({
      accessorKey: "ticker2",
      header: "Ticker 2",
      enableSorting: true,
      enableColumnFilter: true,
    });
  }

  columns.push({
    accessorKey: "name",
    header: hasTicker2 ? "Ratio" : "Name",
    enableSorting: true,
    enableColumnFilter: true,
  });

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

  if (hasConditionValues) {
    columns.push({
      accessorKey: "conditionValues",
      header: "Values",
      enableSorting: false,
      enableColumnFilter: false,
      cell: ({ getValue }) => {
        const v = getValue();
        return typeof v === "string" && v !== "" ? v : "—";
      },
    });
  }

  return columns;
}
