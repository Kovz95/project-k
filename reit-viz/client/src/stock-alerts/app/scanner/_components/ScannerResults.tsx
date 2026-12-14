// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerResults.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtomValue } from "jotai";
import { Button } from "@/stock-alerts/components/ui/button";
import { useTimeView } from "@/lib/timeZone";
import { DataTable } from "@/stock-alerts/components/ui/data-table";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { getScannerColumns, HIDDEN_SCANNER_COLUMNS } from "@/stock-alerts/app/scanner/_components/scannerResultsColumns";
import { conditionValueLabels, matchConditionValues } from "@/stock-alerts/app/scanner/_components/conditionValues";
import { scannerLastScanAtom } from "@/stock-alerts/lib/store/scanner";
import { ScannerResultsToolbar } from "@/stock-alerts/app/scanner/_components/ScannerResultsToolbar";

type ScannerResultsProps = {
  matches: ScanMatch[];
  onDownloadCsv: () => void;
  onCreateAlerts?: () => void;
  scanning?: boolean;
  scanProgress?: { batch: number; totalBatches: number } | null;
  onRowClick?: (match: ScanMatch) => void;
};

function ScannerResultsComponent({ matches, onDownloadCsv, onCreateAlerts, scanning, scanProgress, onRowClick }: ScannerResultsProps) {
  const tv = useTimeView();
  const lastScan = useAtomValue(scannerLastScanAtom);
  const hasMatchDates = React.useMemo(() => matches.some((m) => m.matchDate), [matches]);
  const valueLabels = React.useMemo(() => conditionValueLabels(matches), [matches]);
  const hasTicker2 = React.useMemo(
    () => matches.some((m) => m.isRatio || m.ticker2),
    [matches]
  );

  const sorted = React.useMemo(() => {
    if (!hasMatchDates) return matches;
    return [...matches].sort((a, b) => {
      if (a.matchDate && b.matchDate) {
        const cmp = b.matchDate.localeCompare(a.matchDate);
        if (cmp !== 0) return cmp;
      }
      return a.ticker.localeCompare(b.ticker);
    });
  }, [matches, hasMatchDates]);

  const columns = React.useMemo(
    () => getScannerColumns(hasMatchDates, valueLabels, hasTicker2, tv, lastScan ? { timeframe: lastScan.timeframe, groups: lastScan.groups, logic: lastScan.groupLogic } : null),
    [hasMatchDates, valueLabels, hasTicker2, tv, lastScan]
  );

  const statusLine =
    scanning && scanProgress
      ? `Scanning batch ${scanProgress.batch}/${scanProgress.totalBatches}…`
      : "Scan complete.";

  if (matches.length === 0) {
    return (
      <div className="space-y-4 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h3 className="font-semibold">Scan results (0 matches)</h3>
          {onCreateAlerts && !scanning && (
            <Button size="sm" variant="outline" onClick={onCreateAlerts} title="Alert on everything scanned, for when any of it starts to pass">
              Create alerts…
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{statusLine} No symbols matched your conditions.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h3 className="font-semibold">
          Scan results ({matches.length} matches){" "}
          {scanning && scanProgress && `— batch ${scanProgress.batch}/${scanProgress.totalBatches}`}
        </h3>
        <div className="flex flex-wrap gap-2">
          {onCreateAlerts && !scanning && (
            <Button size="sm" onClick={onCreateAlerts}>
              Create alerts…
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onDownloadCsv}>
            Download CSV
          </Button>
        </div>
      </div>
      {onRowClick && (
        <p className="text-[11px] text-muted-foreground">Click a row to chart its price and indicators.</p>
      )}
      <DataTable
        columns={columns}
        data={sorted}
        initialSorting={hasMatchDates ? [{ id: "matchDate", desc: true }] : []}
        initialColumnVisibility={HIDDEN_SCANNER_COLUMNS}
        toolbar={(table) => <ScannerResultsToolbar table={table} />}
        onRowClick={onRowClick}
      />
    </div>
  );
}

export const ScannerResults = React.memo(ScannerResultsComponent);

export function scanMatchesToCsv(matches: ScanMatch[]): string {
  const hasMatchDates = matches.some((m) => m.matchDate);
  const hasConditionValues = matches.some((m) => m.conditionValues);
  const valueLabels = conditionValueLabels(matches);
  const hasTicker2 = matches.some((m) => m.isRatio || m.ticker2);
  const csvCell = (s: string) =>
    s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
  const headers = [
    "ticker",
    ...(hasTicker2 ? ["ticker2"] : []),
    "name",
    ...(hasMatchDates ? ["matchDate"] : []),
    "exchange",
    "country",
    "assetType",
    "price",
    "rbicsEconomy",
    "rbicsSector",
    "rbicsSubsector",
    "rbicsIndustryGroup",
    "rbicsIndustry",
    "rbicsSubindustry",
    ...(hasConditionValues ? ["conditionValues"] : []),
  ];
  // One numeric column per indicator value after the fixed fields.
  const allHeaders = [...headers, ...valueLabels];
  const rows = matches.map((m) => {
    const values = matchConditionValues(m);
    return allHeaders
      .map((h, i) => {
        if (i >= headers.length) {
          const v = values[h];
          return v === undefined ? "" : String(v);
        }
        const v = (m as unknown as Record<string, unknown>)[h];
        return csvCell(v == null ? "" : String(v));
      })
      .join(",");
  });
  return [allHeaders.map(csvCell).join(","), ...rows].join("\r\n");
}
