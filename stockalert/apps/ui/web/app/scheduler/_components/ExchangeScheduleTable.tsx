"use client";

import { useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  useExchangeSchedule,
  useEvaluateExchange,
  useRunExchangeJob,
  type ExchangeScheduleRow,
} from "@/lib/hooks/useScheduler";
import { toast } from "sonner";
import type { Timeframe } from "@/lib/hooks/useScheduler";
import { updatePrices } from "@/actions/price-database-actions";

// PriceService Timeframe enum values (gen/ts/price/v1/price.ts):
// TIMEFRAME_HOURLY=1, TIMEFRAME_DAILY=2, TIMEFRAME_WEEKLY=3
const PRICE_TIMEFRAME: Record<Timeframe, number> = {
  hourly: 1,
  daily: 2,
  weekly: 3,
};

// Exchanges large enough that a synchronous price update would exceed the
// PriceService gateway timeout (~10 min). For these, "Run now" queues a
// background worker job (full price-update + evaluate + Discord, 90 min budget)
// instead of running synchronously. Tunable as the universe changes.
const ASYNC_RUN_EXCHANGES = new Set<string>([
  "NYSE",
  "NASDAQ",
  "TOKYO",
  "NYSE ARCA",
  "HONG KONG",
]);

function formatCountdown(totalSeconds: number): string {
  if (totalSeconds <= 0) return "done";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatLastRun(row: ExchangeScheduleRow): string {
  if (!row.lastRunDate) return "—";
  return row.lastRunDate;
}

const REGIONS = ["All", "Asia-Pacific", "Europe", "Americas"] as const;

export function ExchangeScheduleTable({ timeframe }: { timeframe: Timeframe }) {
  const { data: schedule, isLoading, error } = useExchangeSchedule(timeframe);
  const evaluate = useEvaluateExchange();
  const runJob = useRunExchangeJob();
  const [regionFilter, setRegionFilter] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [runningExchange, setRunningExchange] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!schedule) return [];
    let rows = [...schedule];
    if (regionFilter !== "All") {
      rows = rows.filter((r) => r.region === regionFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.exchange.toLowerCase().includes(q) ||
          r.symbol.toLowerCase().includes(q)
      );
    }
    // For hourly: open exchanges first (soonest candle), then closed (alphabetical).
    // For daily/weekly: soonest run first, with 0 (done) at the end.
    if (timeframe === "hourly") {
      rows.sort((a, b) => {
        const aOpen = a.timeRemainingSeconds > 0;
        const bOpen = b.timeRemainingSeconds > 0;
        if (aOpen && !bOpen) return -1;
        if (!aOpen && bOpen) return 1;
        if (aOpen && bOpen) return a.timeRemainingSeconds - b.timeRemainingSeconds;
        return a.exchange.localeCompare(b.exchange);
      });
    } else {
      rows.sort((a, b) => {
        if (a.timeRemainingSeconds === 0 && b.timeRemainingSeconds === 0) return 0;
        if (a.timeRemainingSeconds === 0) return 1;
        if (b.timeRemainingSeconds === 0) return -1;
        return a.timeRemainingSeconds - b.timeRemainingSeconds;
      });
    }
    return rows;
  }, [schedule, regionFilter, search]);

  async function handleRunNow(exchange: string) {
    // Large exchanges: a synchronous price update would exceed the gateway
    // timeout, so queue a background worker job (price update + evaluate +
    // Discord) instead. Returns immediately; results post to Discord and the
    // row's Last Run updates when the worker finishes.
    if (ASYNC_RUN_EXCHANGES.has(exchange)) {
      setRunningExchange(exchange);
      const toastId = toast.loading(`Queuing ${exchange} (${timeframe})…`);
      try {
        const res = await runJob.mutateAsync({ exchange, timeframe });
        if (res.success) {
          toast.success(
            `${exchange} queued — updating prices and evaluating in the background. ` +
              `Triggered alerts post to Discord; "Last Run" updates when it finishes.`,
            { id: toastId, duration: 8000 }
          );
        } else {
          toast.error(res.message, { id: toastId });
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to queue job", {
          id: toastId,
        });
      } finally {
        setRunningExchange(null);
      }
      return;
    }

    setRunningExchange(exchange);
    const toastId = toast.loading(`Updating prices for ${exchange} (${timeframe})…`);
    try {
      // 1. Refresh prices first so alerts evaluate against the latest data.
      //    This runs on the PriceService route (longer Envoy timeout); large
      //    exchanges can take several minutes.
      await updatePrices({
        timeframe: PRICE_TIMEFRAME[timeframe],
        exchanges: [exchange],
        tickers: [],
      });

      // 2. Evaluate alerts now that prices are current.
      toast.loading(`Evaluating ${exchange} (${timeframe})…`, { id: toastId });
      const result = await evaluate.mutateAsync({ exchange, timeframe });
      if (result.success) {
        toast.success(
          `${exchange} complete — prices refreshed · ${result.alertsTriggered}/${result.alertsTotal} triggered · ${result.durationSeconds.toFixed(1)}s`,
          { id: toastId }
        );
      } else {
        toast.error(result.message, { id: toastId });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Run failed", { id: toastId });
    } finally {
      setRunningExchange(null);
    }
  }

  const timeframeLabel =
    timeframe.charAt(0).toUpperCase() + timeframe.slice(1);

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Exchange Schedule — {timeframeLabel}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">Loading...</p>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Exchange Schedule — {timeframeLabel}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">
            Failed to load exchange schedule:{" "}
            {error instanceof Error ? error.message : String(error)}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Exchange Schedule — {timeframeLabel}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            placeholder="Search exchanges..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:max-w-xs"
          />
          <Select value={regionFilter} onValueChange={setRegionFilter}>
            <SelectTrigger className="sm:w-[180px]">
              <SelectValue placeholder="Region" />
            </SelectTrigger>
            <SelectContent>
              {REGIONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="rounded-md border overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Exchange</TableHead>
                <TableHead>Symbol</TableHead>
                <TableHead>Region</TableHead>
                {timeframe === "hourly" ? (
                  <>
                    <TableHead>Status</TableHead>
                    <TableHead>Next Candle (ET)</TableHead>
                    <TableHead>Next Candle (UTC)</TableHead>
                    <TableHead>Candle Close</TableHead>
                  </>
                ) : (
                  <>
                    <TableHead>Run (ET)</TableHead>
                    <TableHead>Run (UTC)</TableHead>
                    <TableHead>Close (ET)</TableHead>
                  </>
                )}
                <TableHead>Local TZ</TableHead>
                <TableHead>Time Remaining</TableHead>
                <TableHead>Last Run</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={timeframe === "hourly" ? 11 : 10} className="text-center text-muted-foreground">
                    No exchanges found.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((row) => (
                  <TableRow key={row.symbol}>
                    <TableCell className="font-medium">{row.exchange}</TableCell>
                    <TableCell>{row.symbol}</TableCell>
                    <TableCell>{row.region}</TableCell>
                    {timeframe === "hourly" ? (
                      <>
                        <TableCell>
                          {row.timeRemainingSeconds > 0 ? (
                            <Badge variant="default" className="text-xs">Open</Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">Closed</Badge>
                          )}
                        </TableCell>
                        <TableCell className="tabular-nums">{row.runTimeEt || "—"}</TableCell>
                        <TableCell className="tabular-nums">{row.runTimeUtc || "—"}</TableCell>
                        <TableCell className="tabular-nums">{row.candleClose || "—"}</TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="tabular-nums">{row.runTimeEt}</TableCell>
                        <TableCell className="tabular-nums">{row.runTimeUtc}</TableCell>
                        <TableCell className="tabular-nums">{row.localClose}</TableCell>
                      </>
                    )}
                    <TableCell className="text-xs">{row.localTz}</TableCell>
                    <TableCell className="tabular-nums">
                      {timeframe === "hourly" && row.timeRemainingSeconds === 0
                        ? "—"
                        : formatCountdown(row.timeRemainingSeconds)}
                    </TableCell>
                    <TableCell>{formatLastRun(row)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={runningExchange !== null}
                        onClick={() => handleRunNow(row.symbol)}
                      >
                        {runningExchange === row.symbol ? "Running…" : "Run now"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
