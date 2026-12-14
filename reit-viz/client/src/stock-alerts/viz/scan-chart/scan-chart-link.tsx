// "Open in Charts" on a Scanner result (reit-viz/docs/scan-to-charts-plan.md): Charts opens the scan view, one
// chart per timeframe the scan read, with its indicators, on the engine's own bars (ScanChartView). Before any
// scan has run there is nothing to show but the name, so it falls back to the plain ChartLink.

import * as React from "react";
import { useAtomValue } from "jotai";
import { LineChart } from "lucide-react";
import { scannerLastScanAtom } from "@/stock-alerts/lib/store/scanner";
import { isPhoneApp } from "@/lib/phoneApp";
import { ChartLink } from "../chart-link";
import { SCAN_CHART_TF_NAME, scanChartSpec, stashScanChart } from "../scan-charts";

export interface ScanChartRow {
  ticker: string;
  ticker2?: string;
  isRatio?: boolean;
  exchange?: string;
  matchDate?: string;
}

export function ScanChartLink({ row, className }: { row: ScanChartRow; className?: string }) {
  const scan = useAtomValue(scannerLastScanAtom);
  // Charts is a desktop page: the phone app (docs/phone-app-plan.md) leaves it out.
  if (isPhoneApp || !row.ticker.trim()) return null;
  if (!scan) {
    return (
      <ChartLink
        ticker={row.ticker}
        ticker2={row.isRatio ? row.ticker2 : undefined}
        exchange={row.exchange}
        triggeredAt={row.matchDate || null}
        source="Scanner"
        className={className}
      />
    );
  }
  const spec = scanChartSpec(scan, row, { label: scan.label });
  const what = `${spec.name}: ${spec.panes.map((p) => SCAN_CHART_TF_NAME[p.tf].toLowerCase()).join(" and ")}, with the scan's indicators`;

  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Stamped now, so the hand-off isn't read as stale.
    stashScanChart({ ...spec, createdAt: Date.now() });
    window.location.hash = "#/";
  };

  return (
    <button
      type="button"
      onClick={open}
      className={`inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-primary ${className ?? "h-7 w-7"}`}
      title={`Open ${what} on Charts`}
      aria-label={`Open ${spec.name} on Charts`}
      data-testid="sa-open-scan-in-charts"
    >
      <LineChart className="h-4 w-4" />
    </button>
  );
}
