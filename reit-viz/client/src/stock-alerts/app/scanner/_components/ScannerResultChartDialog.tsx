// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerResultChartDialog.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/stock-alerts/components/ui/dialog";
import { ExternalLinkIcon } from "lucide-react";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { Timeframe } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { ScannerResultChart, type ChartMarker } from "@/stock-alerts/app/scanner/_components/ScannerResultChart";
import { ResponseAnalogPanel } from "@/stock-alerts/app/scanner/_components/ResponseAnalogPanel";
import { formatMatchDate } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useResponseAnalogs } from "@/stock-alerts/lib/hooks/useResponseAnalogs";
import { analogConditionOf } from "@/stock-alerts/app/scanner/_components/responseAnalogRows";

function timeframeLabel(tf: Timeframe): string {
  switch (tf) {
    case Timeframe.TIMEFRAME_HOURLY:
      return "Hourly";
    case Timeframe.TIMEFRAME_WEEKLY:
      return "Weekly";
    case Timeframe.TIMEFRAME_MONTHLY:
      return "Monthly";
    default:
      return "Daily";
  }
}

type Props = {
  match: ScanMatch | null;
  conditions: string[];
  timeframe: Timeframe;
  onOpenChange: (open: boolean) => void;
};

export function ScannerResultChartDialog({ match, conditions, timeframe, onOpenChange }: Props) {
  const tv = useTimeView();
  const open = match !== null;
  const tvUrl = match
    ? `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(match.ticker)}`
    : "#";

  // If the scan used an ind_response_* / ind_leg_* condition, also fetch the
  // analog legs behind it (all such operands in one scan share one input, so
  // the first is representative).
  const analogCondition = React.useMemo(() => analogConditionOf(conditions), [conditions]);
  const analogs = useResponseAnalogs({
    ticker: match?.ticker ?? null,
    timeframe,
    condition: analogCondition,
    // Explain the bar the scan matched on (lookback scans match past bars).
    barTime: match?.matchDate || null,
    enabled: open,
  });
  const analogData = analogs.data && "data" in analogs.data ? analogs.data.data : null;
  const analogError =
    analogs.data && "error" in analogs.data ? analogs.data.error : analogs.error ? String(analogs.error) : null;

  // Mark each analog's start on the candles (A1, A2, …) and the current leg's start.
  const markers = React.useMemo<ChartMarker[]>(() => {
    if (!analogData) return [];
    const up = analogData.direction > 0;
    const out: ChartMarker[] = analogData.analogs.flatMap((a, i) =>
      a.startTime
        ? [
            {
              time: a.startTime,
              text: `A${i + 1}`,
              color: "#FF6D00",
              position: up ? "belowBar" : "aboveBar",
              shape: up ? "arrowUp" : "arrowDown",
            } as ChartMarker,
          ]
        : []
    );
    if (analogData.legStartTime) {
      out.push({
        time: analogData.legStartTime,
        text: "leg start",
        color: "#AA00FF",
        position: up ? "belowBar" : "aboveBar",
        shape: up ? "arrowUp" : "arrowDown",
      });
    }
    return out;
  }, [analogData]);

  // Fetch enough bars for the analogs' window to be chartable (never fewer
  // than the chart's normal window).
  const maxBars = analogCondition && analogData ? Math.max(750, analogData.history + 50) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[min(1100px,95vw)]"
        // The chart's ResizeObserver handles width; avoid focus-stealing on open.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {match && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <span>{match.ticker}</span>
                {match.name && (
                  <span className="text-sm font-normal text-muted-foreground">{match.name}</span>
                )}
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  {timeframeLabel(timeframe)}
                </span>
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-3">
                <span>
                  {match.exchange}
                  {match.matchDate ? ` · matched ${formatMatchDate(match.matchDate, tv)}` : ""}
                </span>
                <a
                  href={tvUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  Open in TradingView <ExternalLinkIcon className="size-3" />
                </a>
              </DialogDescription>
            </DialogHeader>
            <div className="max-h-[80vh] space-y-3 overflow-y-auto">
              <ScannerResultChart
                ticker={match.ticker}
                timeframe={timeframe}
                conditions={conditions}
                matchDate={match.matchDate || null}
                enabled={open}
                maxBars={maxBars}
                markers={markers}
              />
              {analogCondition && (
                <ResponseAnalogPanel data={analogData} isPending={analogs.isPending} error={analogError} />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
