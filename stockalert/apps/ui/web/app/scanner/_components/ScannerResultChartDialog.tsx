"use client";

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { ExternalLinkIcon } from "lucide-react";
import type { ScanMatch } from "../../../../../../gen/ts/price/v1/price";
import { Timeframe } from "../../../../../../gen/ts/price/v1/price";
import { ScannerResultChart } from "./ScannerResultChart";

function timeframeLabel(tf: Timeframe): string {
  switch (tf) {
    case Timeframe.TIMEFRAME_HOURLY:
      return "Hourly";
    case Timeframe.TIMEFRAME_WEEKLY:
      return "Weekly";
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
  const open = match !== null;
  const tvUrl = match
    ? `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(match.ticker)}`
    : "#";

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
                  {match.matchDate ? ` · matched ${match.matchDate}` : ""}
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
            <ScannerResultChart
              ticker={match.ticker}
              timeframe={timeframe}
              conditions={conditions}
              matchDate={match.matchDate || null}
              enabled={open}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
