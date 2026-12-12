// Ported from stockalert/apps/ui/web/app/scheduler/_components/ExchangeScheduleTable.tsx (the Next UI, deleted in P8 Step 5).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Badge } from "@/stock-alerts/components/ui/badge";
import {
  useExchangeSchedule,
  useEvaluateExchange,
  useRunExchangeJob,
  type ExchangeScheduleRow,
} from "@/stock-alerts/lib/hooks/useScheduler";
import { toast } from "sonner";
import type { Timeframe } from "@/stock-alerts/lib/hooks/useScheduler";
import { updatePrices } from "@/stock-alerts/actions/price-database-actions";
import { ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { formatClockSeconds, formatDate, formatFull, formatRunCell, formatWallClockText, zoneCity, type TimeView } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";

// PriceService Timeframe enum values (server/stockAlerts/gen/price/v1/price.ts):
// TIMEFRAME_HOURLY=1, TIMEFRAME_DAILY=2, TIMEFRAME_WEEKLY=3, TIMEFRAME_MONTHLY=4
const PRICE_TIMEFRAME: Record<Timeframe, number> = {
  hourly: 1,
  daily: 2,
  weekly: 3,
  monthly: 4,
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

function plural(n: number, noun: string): string {
  return `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;
}

function formatCountdown(totalSeconds: number): string {
  if (totalSeconds <= 0) return "done";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// Relative label for a past timestamp ("just now", "5m ago", "2h ago", "3d ago"),
// falling back to a date for anything older than a week.
function formatRelativeTime(d: Date, nowMs: number, tz: string): string {
  const sec = Math.floor((nowMs - d.getTime()) / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(d, tz);
}

type LastRunDisplay = { relative: string; time: string | null; full: string | null };

// "Last Run" uses lastRunStart (RFC3339 UTC start of the run). Shows the relative
// label and the clock time (in the chosen zone, which the heading names) inline on
// one line; `full` is the complete date+time, kept as a title for extra context. When there is no run
// on record, returns a "Never run" placeholder.
function formatLastRun(row: ExchangeScheduleRow, nowMs: number, tv: TimeView): LastRunDisplay {
  if (!row.lastRunStart) return { relative: "Never run", time: null, full: null };
  const d = new Date(row.lastRunStart);
  if (Number.isNaN(d.getTime())) return { relative: "Never run", time: null, full: null };
  return {
    relative: formatRelativeTime(d, nowMs, tv.zone),
    time: formatClockSeconds(d, tv),
    full: formatFull(d, tv),
  };
}

// clockToMinutes parses the scheduler's "h:mm AM/PM" text (it writes Close
// (local) that way; the page shows it in the chosen clock) into minutes-since-midnight so
// "Close (local)" sorts chronologically rather than alphabetically. Blank or
// "—" values sort to the bottom (ascending).
function clockToMinutes(s: string): number {
  if (!s) return Number.POSITIVE_INFINITY;
  const m = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return Number.POSITIVE_INFINITY;
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === "PM") h += 12;
  return h * 60 + parseInt(m[2], 10);
}

type SortDir = "asc" | "desc";

// Per-column sort key extractor. Every accessor reads a field present on all rows
// (regardless of timeframe), so a sort key set on one tab is safe on the others.
const SORT_ACCESSORS: Record<string, (r: ExchangeScheduleRow) => number | string> = {
  exchange: (r) => r.exchange.toLowerCase(),
  symbol: (r) => r.symbol.toLowerCase(),
  region: (r) => r.region.toLowerCase(),
  // Hourly ranks open+scheduled above open+idle; other tabs never set hourlyNeeded.
  status: (r) => (r.isOpen ? (r.hourlyNeeded ? 2 : 1) : 0),
  nextRun: (r) => r.nextRunUnix || Number.POSITIVE_INFINITY,
  nextCandle: (r) => r.nextCandleUnix || Number.POSITIVE_INFINITY,
  localClose: (r) => clockToMinutes(r.localClose),
  candleClose: (r) => r.candleClose,
  localTz: (r) => r.localTz.toLowerCase(),
  timeRemaining: (r) => r.timeRemainingSeconds,
  lastRun: (r) => (r.lastRunStart ? Date.parse(r.lastRunStart) || 0 : Number.NEGATIVE_INFINITY),
  stocks: (r) => r.stocksExpected,
  alerts: (r) => r.alertsTied,
  priced: (r) => r.stocksPriced,
};

// A coming run or candle close, in the chosen zone (which the heading names).
function RunTime({ unix, tv, now }: { unix: number; tv: TimeView; now: Date }) {
  const at = new Date(unix * 1000);
  return (
    <time dateTime={at.toISOString()} title={formatFull(at, tv)} data-run-cell>
      {formatRunCell(at, tv, now)}
    </time>
  );
}

// SortableHead renders a clickable column header with an active/idle sort arrow.
function SortableHead({
  label,
  sortId,
  sortKey,
  sortDir,
  onSort,
  className,
  title,
}: {
  label: string;
  sortId: string;
  sortKey: string | null;
  sortDir: SortDir;
  onSort: (key: string) => void;
  className?: string;
  title?: string;
}) {
  const active = sortKey === sortId;
  return (
    <TableHead className={className} title={title}>
      <button
        type="button"
        onClick={() => onSort(sortId)}
        className="inline-flex items-center gap-1 select-none hover:text-foreground"
      >
        {label}
        {active ? (
          sortDir === "asc" ? (
            <ArrowUp className="size-3" />
          ) : (
            <ArrowDown className="size-3" />
          )
        ) : (
          <ArrowUpDown className="size-3 opacity-40" />
        )}
      </button>
    </TableHead>
  );
}

const REGIONS = ["All", "Asia-Pacific", "Europe", "Americas"] as const;

export function ExchangeScheduleTable({ timeframe }: { timeframe: Timeframe }) {
  const { data, isLoading, error } = useExchangeSchedule(timeframe);
  const schedule = data?.rows;
  const tv = useTimeView(), tz = tv.zone;
  const unscheduledAlerts = data?.unscheduledAlerts ?? 0;
  const evaluate = useEvaluateExchange();
  const runJob = useRunExchangeJob();
  const [regionFilter, setRegionFilter] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [runningExchange, setRunningExchange] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  // Live 1s tick so "Time Remaining" and "Last Run" stay fresh between the
  // 30–60s polls (the server sends a snapshot). anchorRef = when the current
  // data arrived; displayed remaining = snapshot − elapsed-since-anchor.
  const [nowMs, setNowMs] = useState<number | null>(null);
  const anchorRef = useRef<number | null>(null);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setNowMs(Date.now()));
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, []);
  useEffect(() => {
    if (schedule) anchorRef.current = Date.now();
  }, [schedule]);

  const effectiveNow = nowMs ?? anchorRef.current ?? 0;
  const now = new Date(effectiveNow || Date.now());
  const displayedRemaining = (snapshotSeconds: number): number => {
    if (nowMs === null || anchorRef.current === null) return snapshotSeconds;
    const elapsed = Math.floor((nowMs - anchorRef.current) / 1000);
    return Math.max(0, snapshotSeconds - elapsed);
  };

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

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
    const accessor = sortKey ? SORT_ACCESSORS[sortKey] : undefined;
    if (accessor) {
      // Explicit column sort (header clicked).
      const dir = sortDir === "asc" ? 1 : -1;
      rows.sort((a, b) => {
        const av = accessor(a);
        const bv = accessor(b);
        if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });
    } else if (timeframe === "hourly") {
      // Default — hourly: exchanges with a queued hourly job first (soonest
      // candle), then open but idle (no alert reads hourly bars), then closed;
      // alphabetical within the last two.
      const rank = (r: ExchangeScheduleRow) =>
        r.timeRemainingSeconds > 0 ? 0 : r.isOpen ? 1 : 2;
      rows.sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        if (ra === 0) return a.timeRemainingSeconds - b.timeRemainingSeconds;
        return a.exchange.localeCompare(b.exchange);
      });
    } else {
      // Default — daily/weekly: soonest run first, with 0 (done) at the end;
      // ties (exchanges that close together) by name, since the server's
      // order changes from one fetch to the next.
      rows.sort((a, b) => {
        const done = Number(a.timeRemainingSeconds === 0) - Number(b.timeRemainingSeconds === 0);
        if (done !== 0) return done;
        return a.timeRemainingSeconds - b.timeRemainingSeconds || a.exchange.localeCompare(b.exchange);
      });
    }
    return rows;
  }, [schedule, regionFilter, search, sortKey, sortDir, timeframe]);

  // Hourly: which exchanges the worker's hourly gate lets through. A row marked
  // needed with zero tickers means the gate is off (SCHEDULER_HOURLY_ALL_TICKERS,
  // or the server's alert lookup failed and it fell back to "run everywhere").
  const hourlySummary = useMemo(() => {
    if (timeframe !== "hourly" || !schedule) return null;
    const needed = schedule.filter((r) => r.hourlyNeeded);
    return {
      gateOff: needed.some((r) => r.hourlyTickersNeeded === 0),
      exchanges: needed.length,
      tickers: needed.reduce((n, r) => n + r.hourlyTickersNeeded, 0),
      openScheduled: needed.filter((r) => r.isOpen).length,
      open: schedule.filter((r) => r.isOpen).length,
    };
  }, [schedule, timeframe]);

  async function handleRunNow(row: ExchangeScheduleRow) {
    const exchange = row.symbol; // identifier passed to the backend (unchanged)
    // Large exchanges: a synchronous price update would exceed the gateway
    // timeout, so queue a background worker job (price update + evaluate +
    // Discord) instead. Returns immediately; results post to Discord and the
    // row's Last Run updates when the worker finishes.
    //
    // Decide on BOTH the display name and the symbol — the ASYNC set uses
    // display names, so a symbol≠name mismatch would otherwise send a big
    // exchange down the synchronous path into a gateway timeout.
    if (ASYNC_RUN_EXCHANGES.has(row.exchange) || ASYNC_RUN_EXCHANGES.has(row.symbol)) {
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
        {hourlySummary && (
          <p className="text-sm text-muted-foreground">
            {hourlySummary.gateOff ? (
              <>Hourly jobs run on every open exchange: the per-alert gate is off.</>
            ) : hourlySummary.exchanges === 0 ? (
              <>
                No alert reads hourly bars, so no hourly jobs run. Create an alert on
                the 1h timeframe, or with an <code>_hourly</code> condition, and the
                worker picks it up within 15 minutes.
              </>
            ) : (
              <>
                Hourly jobs run only on exchanges where an alert reads hourly bars:{" "}
                <span className="font-medium text-foreground">
                  {plural(hourlySummary.exchanges, "exchange")},{" "}
                  {plural(hourlySummary.tickers, "ticker")}
                </span>
                . {hourlySummary.openScheduled} of {hourlySummary.open} open
                exchanges are getting hourly jobs right now.
              </>
            )}
          </p>
        )}
        {unscheduledAlerts > 0 && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <span className="font-medium text-destructive">
              {plural(unscheduledAlerts, "alert")}
            </span>{" "}
            {timeframe === "hourly"
              ? unscheduledAlerts === 1
                ? "that reads hourly bars has"
                : "that read hourly bars have"
              : `on the ${timeframe} timeframe ${unscheduledAlerts === 1 ? "has" : "have"}`}{" "}
            a blank or unrecognized exchange, so no scheduled job ever evaluates{" "}
            {unscheduledAlerts === 1 ? "it" : "them"}. Edit{" "}
            {unscheduledAlerts === 1 ? "it" : "them"} and set the exchange.
          </div>
        )}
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
                {(() => {
                  const sp = { sortKey, sortDir, onSort: toggleSort };
                  return (
                    <>
                      <SortableHead label="Exchange" sortId="exchange" {...sp} />
                      <SortableHead label="Symbol" sortId="symbol" {...sp} />
                      <SortableHead label="Region" sortId="region" {...sp} />
                      <SortableHead label="Status" sortId="status" {...sp} />
                      {timeframe === "hourly" ? (
                        <>
                          <SortableHead label={`Next Run (${zoneCity(tz)})`} sortId="nextRun" {...sp} />
                          <SortableHead label={`Next Candle (${zoneCity(tz)})`} sortId="nextCandle" {...sp} />
                          <SortableHead label="Candle Close" sortId="candleClose" {...sp} />
                        </>
                      ) : (
                        <>
                          <SortableHead label={`Next Run (${zoneCity(tz)})`} sortId="nextRun" {...sp} />
                          <SortableHead label="Close (local)" sortId="localClose" {...sp} />
                        </>
                      )}
                      <SortableHead label="Local TZ" sortId="localTz" {...sp} />
                      <SortableHead label="Time Remaining" sortId="timeRemaining" {...sp} />
                      <SortableHead label={`Last Run (${zoneCity(tz)})`} sortId="lastRun" {...sp} />
                      <SortableHead
                        label="Stocks"
                        sortId="stocks"
                        title={
                          timeframe === "hourly"
                            ? "Tickers an hourly run fetches: only the ones an alert reads at hourly resolution"
                            : "Stocks on this exchange that a run price-updates"
                        }
                        {...sp}
                      />
                      <SortableHead
                        label="Alerts"
                        sortId="alerts"
                        title={
                          timeframe === "hourly"
                            ? "Alerts that read hourly bars (1h timeframe, an _hourly condition, or an hourly group). Any one of these turns hourly on for the exchange."
                            : "Alerts configured for this exchange + timeframe"
                        }
                        {...sp}
                      />
                      <SortableHead label="Priced" sortId="priced" title="Stocks that got price updates in the last run" {...sp} />
                      <TableHead className="text-right">Actions</TableHead>
                    </>
                  );
                })()}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={timeframe === "hourly" ? 14 : 13} className="text-center text-muted-foreground">
                    No exchanges found.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((row) => (
                  <TableRow key={row.symbol}>
                    <TableCell className="font-medium">{row.exchange}</TableCell>
                    <TableCell>{row.symbol}</TableCell>
                    <TableCell>{row.region}</TableCell>
                    <TableCell>
                      {!row.isOpen ? (
                        <Badge variant="secondary" className="text-xs">Closed</Badge>
                      ) : timeframe !== "hourly" ? (
                        <Badge variant="default" className="text-xs">Open</Badge>
                      ) : row.hourlyNeeded ? (
                        <Badge
                          variant="default"
                          className="text-xs"
                          title="An alert on this exchange reads hourly bars, so the worker queues an hourly job each candle."
                        >
                          Open · scheduled
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-xs"
                          title="No alert on this exchange reads hourly bars, so no hourly job is queued."
                        >
                          Open · idle
                        </Badge>
                      )}
                    </TableCell>
                    {timeframe === "hourly" ? (
                      <>
                        <TableCell className="tabular-nums">
                          {row.nextRunUnix ? (
                            <RunTime unix={row.nextRunUnix} tv={tv} now={now} />
                          ) : row.isOpen && !row.hourlyNeeded ? (
                            <span className="text-muted-foreground">No hourly alerts</span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {row.nextCandleUnix ? <RunTime unix={row.nextCandleUnix} tv={tv} now={now} /> : "—"}
                        </TableCell>
                        <TableCell className="tabular-nums">{row.candleClose || "—"}</TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {row.nextRunUnix ? <RunTime unix={row.nextRunUnix} tv={tv} now={now} /> : "—"}
                        </TableCell>
                        <TableCell className="tabular-nums">{formatWallClockText(row.localClose, tv.clock)}</TableCell>
                      </>
                    )}
                    <TableCell className="text-xs">{row.localTz}</TableCell>
                    <TableCell className="tabular-nums">
                      {timeframe === "hourly" && row.timeRemainingSeconds === 0
                        ? "—"
                        : formatCountdown(displayedRemaining(row.timeRemainingSeconds))}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {(() => {
                        const lr = formatLastRun(row, effectiveNow, tv);
                        return lr.time ? (
                          <span title={lr.full ?? undefined} className="tabular-nums">
                            {lr.relative}
                            <span className="text-muted-foreground"> · {lr.time}</span>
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
                        onClick={() => handleRunNow(row)}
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
