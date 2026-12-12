// Ported from stockalert/apps/ui/web/app/scanner/_components/scannerResultsColumns.tsx (the Next UI, deleted in P8 Step 5).
import type { ColumnDef, FilterFn } from "@tanstack/react-table";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { matchConditionValues, shortValueLabel, valueColumnId } from "@/stock-alerts/app/scanner/_components/conditionValues";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { TestSetupButton, type TestableSetup } from "@/stock-alerts/viz/test-setup";
import { ConditionHistoryButton } from "@/stock-alerts/viz/history/condition-history";
import { formatMatchDate, type TimeView } from "@/lib/timeFormat";

const facetedFilterFn: FilterFn<ScanMatch> = (row, columnId, filterValue: string[]) => {
  if (!filterValue || filterValue.length === 0) return true;
  return filterValue.includes(String(row.getValue(columnId)));
};
facetedFilterFn.autoRemove = (val: unknown) => !val || (Array.isArray(val) && val.length === 0);

/** Match dates filter on the text shown (in the chosen zone), not the stored UTC moment. */
const matchDateFilterFn =
  (tv: TimeView): FilterFn<ScanMatch> =>
  (row, columnId, filterValue: string) =>
    formatMatchDate(row.getValue(columnId), tv)
      .replace(/\s+/g, " ") // Intl puts a narrow space before AM/PM
      .toLowerCase()
      .includes(String(filterValue ?? "").trim().toLowerCase());

/** Columns present (filterable, exportable) but hidden from the grid by default. */
export const HIDDEN_SCANNER_COLUMNS: Record<string, boolean> = {
  rbicsEconomy: false,
  rbicsSubsector: false,
  rbicsIndustryGroup: false,
  rbicsSubindustry: false,
};

export function getScannerColumns(
  hasMatchDates: boolean,
  valueLabels: string[],
  hasTicker2: boolean,
  tv: TimeView,
  /** The conditions that ran, for "Test this setup" and "How did this do before?". */
  ran: Pick<TestableSetup, "timeframe" | "groups" | "logic"> | null = null
): ColumnDef<ScanMatch>[] {
  const columns: ColumnDef<ScanMatch>[] = [
    {
      accessorKey: "ticker",
      header: hasTicker2 ? "Ticker 1" : "Ticker",
      enableSorting: true,
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1">
          {row.original.ticker}
          <ChartLink
            ticker={row.original.ticker}
            ticker2={row.original.isRatio ? row.original.ticker2 : undefined}
            exchange={row.original.exchange}
            triggeredAt={row.original.matchDate || null}
            source="Scanner"
            className="h-5 w-5"
          />
          {ran && (
            <TestSetupButton
              setup={{
                ...ran,
                ticker: row.original.ticker,
                ticker2: row.original.isRatio ? row.original.ticker2 : undefined,
                exchange: row.original.exchange,
              }}
              className="h-5 w-5"
            />
          )}
          {ran && (
            <ConditionHistoryButton
              setup={{ ...ran, ticker: row.original.ticker, ticker2: row.original.isRatio ? row.original.ticker2 : undefined }}
              className="h-5 w-5"
            />
          )}
        </span>
      ),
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
      enableSorting: true, // by the moment itself
      enableColumnFilter: true,
      filterFn: matchDateFilterFn(tv),
      cell: ({ getValue }) => formatMatchDate(getValue(), tv),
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
    // All six RBICS levels are filterable from the toolbar; only Sector and
    // Industry are visible by default (see HIDDEN_SCANNER_COLUMNS) so the
    // grid does not widen. The CSV export carries all six regardless.
    {
      accessorKey: "rbicsEconomy",
      header: "RBICS Economy",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "rbicsSector",
      header: "RBICS Sector",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "rbicsSubsector",
      header: "RBICS Subsector",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
    {
      accessorKey: "rbicsIndustryGroup",
      header: "RBICS Industry Group",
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
    {
      accessorKey: "rbicsSubindustry",
      header: "RBICS Subindustry",
      enableSorting: true,
      enableColumnFilter: true,
      filterFn: facetedFilterFn,
    },
  );

  // One sortable numeric column per indicator operand in the scan (parsed out
  // of the server's "label=value, …" display string), so results can be ranked
  // by e.g. ind_response_ratio or rsi(14) by clicking the header.
  for (const label of valueLabels) {
    const short = shortValueLabel(label);
    columns.push({
      id: valueColumnId(label),
      accessorFn: (row) => matchConditionValues(row)[label],
      header: () => (
        <span className="font-mono text-[10px] leading-tight break-all" title={label}>
          {short}
        </span>
      ),
      enableSorting: true,
      enableColumnFilter: false,
      sortingFn: "basic",
      sortUndefined: "last",
      cell: ({ getValue }) => {
        const v = getValue();
        return typeof v === "number" ? (
          <span className="tabular-nums">{formatConditionValue(v)}</span>
        ) : (
          "—"
        );
      },
    });
  }

  return columns;
}

/** Same rendering rule as the server: 2 decimals for ordinary magnitudes, trailing zeros trimmed. */
function formatConditionValue(v: number): string {
  const abs = Math.abs(v);
  if (abs !== 0 && (abs < 0.01 || abs >= 1e7)) return v.toPrecision(4).replace(/\.?0+(e|$)/, "$1");
  return v.toFixed(2).replace(/\.?0+$/, "");
}
