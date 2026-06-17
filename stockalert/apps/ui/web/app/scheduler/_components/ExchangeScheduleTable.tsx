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

// Relative label for a past timestamp ("just now", "5m ago", "2h ago", "3d ago"),
// falling back to a local date for anything older than a week.
function formatRelativeTime(d: Date, nowMs: number): string {
  const sec = Math.floor((nowMs - d.getTime()) / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString();
}

type LastRunDisplay = { relative: string; exact: string | null };

// "Last Run" uses lastRunStart (RFC3339 UTC start of the run). The relative label
// shows inline; `exact` is the full local date+time (with seconds) for the hover
// tooltip. When there is no run on record, returns a "Never run" placeholder.
function formatLastRun(row: ExchangeScheduleRow): LastRunDisplay {
  if (!row.lastRunStart) return { relative: "Never run", exact: null };
  const d = new Date(row.lastRunStart);
  if (Number.isNaN(d.getTime())) return { relative: "Never run", exact: null };
  return {
    relative: formatRelativeTime(d, Date.now()),
    exact: d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }),
  };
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
                    <TableHead>Next Run (ET)</TableHead>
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
                <TableHead title="Stocks on this exchange that a run price-updates">Stocks</TableHead>
                <TableHead title="Alerts configured for this exchange + timeframe">Alerts</TableHead>
                <TableHead title="Stocks that got price updates in the last run">Priced</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={timeframe === "hourly" ? 15 : 13} className="text-center text-muted-foreground">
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
                        <TableCell className="tabular-nums">{row.nextRunEt || "—"}</TableCell>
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
                    <TableCell>
                      {(() => {
                        const lr = formatLastRun(row);
                        return lr.exact ? (
                          <span title={lr.exact} className="cursor-default tabular-nums">
                            {lr.relative}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{lr.relative}</span>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="tabular-nums">{row.stocksExpected.toLocaleString()}</TableCell>
                    <TableCell className="tabular-nums">{row.alertsTied.toLocaleString()}</TableCell>
                    <TableCell className="tabular-nums">
                      {row.stocksPriced < 0 ? "—" : row.stocksPriced.toLocaleString()}
                    </TableCell>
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
