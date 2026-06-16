import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { ScanMatch } from "../../../../../../gen/ts/price/v1/price";

const facetedFilterFn: FilterFn<ScanMatch> = (row, columnId, filterValue: string[]) => {
  if (!filterValue || filterValue.length === 0) return true;
  return filterValue.includes(String(row.getValue(columnId)));
};
facetedFilterFn.autoRemove = (val: unknown) => !val || (Array.isArray(val) && val.length === 0);

// FMP intraday bars are stored as true UTC. The ticker suffix identifies the
// exchange, so we can render each hourly bar in its own market's local time.
// Kept in sync with the Go/Python ingestion and the hourly_prices migration.
const SUFFIX_TZ: Record<string, string> = {
  "": "America/New_York", // US (no suffix)
  TO: "America/New_York",
  MX: "America/Mexico_City",
  SA: "America/Sao_Paulo",
  BA: "America/Argentina/Buenos_Aires",
  SN: "America/Santiago",
  CL: "America/Bogota",
  L: "Europe/London",
  IL: "Europe/London",
  IR: "Europe/Dublin",
  DE: "Europe/Berlin",
  F: "Europe/Berlin",
  BE: "Europe/Berlin",
  PA: "Europe/Paris",
  AS: "Europe/Amsterdam",
  BR: "Europe/Brussels",
  LS: "Europe/Lisbon",
  MI: "Europe/Rome",
  MC: "Europe/Madrid",
  SW: "Europe/Zurich",
  VI: "Europe/Vienna",
  ST: "Europe/Stockholm",
  CO: "Europe/Copenhagen",
  HE: "Europe/Helsinki",
  IC: "Atlantic/Reykjavik",
  OL: "Europe/Oslo",
  WA: "Europe/Warsaw",
  PR: "Europe/Prague",
  BD: "Europe/Budapest",
  AT: "Europe/Athens",
  IS: "Europe/Istanbul",
  JO: "Africa/Johannesburg",
  T: "Asia/Tokyo",
  HK: "Asia/Hong_Kong",
  SI: "Asia/Singapore",
  AX: "Australia/Sydney",
  TW: "Asia/Taipei",
  TWO: "Asia/Taipei",
  NS: "Asia/Kolkata",
  BO: "Asia/Kolkata",
  JK: "Asia/Jakarta",
  BK: "Asia/Bangkok",
  KL: "Asia/Kuala_Lumpur",
};

function tzForTicker(ticker: string): string {
  const suffix = ticker.includes(".") ? ticker.slice(ticker.lastIndexOf(".") + 1) : "";
  return SUFFIX_TZ[suffix] ?? "America/New_York";
}

/**
 * Format the scanner's match_date for display. Hourly values are RFC3339 UTC
 * instants; we render them in the bar's own exchange-local time as 12-hour with
 * a short timezone label (US is shown as "ET" per preference). Daily/weekly
 * values are date-only and shown unchanged.
 */
function formatMatchDate(value: unknown, ticker: string): string {
  if (typeof value !== "string" || value === "") return "";
  if (!value.includes("T")) return value; // date-only (daily/weekly)
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const tz = tzForTicker(ticker);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const label = tz === "America/New_York" ? "ET" : get("timeZoneName");
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return `${date} ${get("hour")}:${get("minute")} ${get("dayPeriod")} ${label}`;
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
      cell: ({ row, getValue }) => formatMatchDate(getValue(), row.original.ticker),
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
