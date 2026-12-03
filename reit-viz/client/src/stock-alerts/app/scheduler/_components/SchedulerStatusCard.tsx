// Ported from stockalert/apps/ui/web/app/scheduler/_components/SchedulerStatusCard.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import {
  useSchedulerStatus,
  useQueueTasks,
  useStartScheduler,
  useStopScheduler,
  useExchangeSchedule,
} from "@/stock-alerts/lib/hooks/useScheduler";
import type { Timeframe } from "@/stock-alerts/lib/hooks/useScheduler";
import type { SchedulerStatusData } from "@/stock-alerts/actions/scheduler-actions";
import { toast } from "sonner";

function formatTimeAgo(iso: string | null): string {
  if (!iso) return "N/A";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function formatProcessAt(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** e.g. "124 (80 scheduled, 44 pending)" or just "124" if no breakdown */
function formatQueueSize(
  total: number,
  breakdown: SchedulerStatusData["queueBreakdown"]
): string {
  if (total === 0) return "0";
  if (!breakdown) return String(total);
  const parts: string[] = [];
  if (breakdown.scheduled > 0) parts.push(`${breakdown.scheduled} scheduled`);
  if (breakdown.pending > 0) parts.push(`${breakdown.pending} pending`);
  if (breakdown.active > 0) parts.push(`${breakdown.active} active`);
  if (breakdown.retry > 0) parts.push(`${breakdown.retry} retry`);
  if (breakdown.archived > 0) parts.push(`${breakdown.archived} archived`);
  if (parts.length === 0) return String(total);
  return `${total} (${parts.join(", ")})`;
}

export function SchedulerStatusCard({ timeframe }: { timeframe: Timeframe }) {
  const { data: status, isLoading: statusLoading, error: statusError } = useSchedulerStatus();
  const { data: queueTasks, isLoading: queueLoading } = useQueueTasks();
  const startMutation = useStartScheduler();
  const stopMutation = useStopScheduler();
  // Hourly tab only (same query the schedule table uses, so it's shared):
  // how many exchanges have an alert that reads hourly bars. Used to warn when
  // the hourly queue is stopped while hourly alerts exist.
  const { data: hourlySchedule } = useExchangeSchedule("hourly", {
    enabled: timeframe === "hourly",
  });
  const hourlyExchangesNeeded = useMemo(
    () => hourlySchedule?.rows.filter((r) => r.hourlyNeeded).length ?? 0,
    [hourlySchedule]
  );

  const enqueuedForTimeframe = useMemo(() => {
    if (!queueTasks) return [];
    return queueTasks.filter((t) => t.timeframe === timeframe);
  }, [queueTasks, timeframe]);

  // Per-timeframe queue breakdown (scheduled / pending / active) from the task list
  const queueBreakdownByTimeframe = useMemo(() => {
    const scheduled = enqueuedForTimeframe.filter((t) => t.state === "scheduled").length;
    const pending = enqueuedForTimeframe.filter((t) => t.state === "pending").length;
    const active = enqueuedForTimeframe.filter((t) => t.state === "active").length;
    return { scheduled, pending, active };
  }, [enqueuedForTimeframe]);

  // The specific tasks currently being processed (Asynq "active" state), so the
  // card can list which exchanges are running, not just a count.
  const activeForTimeframe = useMemo(
    () => enqueuedForTimeframe.filter((t) => t.state === "active"),
    [enqueuedForTimeframe]
  );

  async function handleStart() {
    const result = await startMutation.mutateAsync(timeframe);
    if (result.success) {
      toast.success(result.message);
    } else {
      toast.error(result.message);
    }
  }

  async function handleStop() {
    const result = await stopMutation.mutateAsync(timeframe);
    if (result.success) {
      toast.success(result.message);
    } else {
      toast.error(result.message);
    }
  }

  const isLoading = statusLoading || !status;
  const timeframeLabel =
    timeframe.charAt(0).toUpperCase() + timeframe.slice(1);

  // Per-cadence paused state — the Start/Stop buttons control only this tab's queue.
  const cadencePaused = status
    ? timeframe === "hourly"
      ? status.hourlyPaused
      : timeframe === "weekly"
        ? status.weeklyPaused
        : timeframe === "monthly"
          ? status.monthlyPaused
          : status.dailyPaused
    : false;

  if (statusError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Scheduler Status</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
            <p className="text-sm text-destructive">
              Failed to load scheduler status:{" "}
              {statusError instanceof Error ? statusError.message : String(statusError)}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Scheduler Status</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">Loading...</p>
        </CardContent>
      </Card>
    );
  }

  const statusVariant =
    status.status === "running"
      ? "default"
      : status.status === "error"
        ? "destructive"
        : "secondary";

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle>Scheduler Status</CardTitle>
        <Badge variant={statusVariant}>
          {status.status === "running"
            ? "Running"
            : status.status === "error"
              ? "Error"
              : status.status}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {status.lastError && status.lastError.message && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs">
            <p className="font-medium text-destructive">
              Last scheduler error (most recent, any cadence)
            </p>
            <p className="text-muted-foreground mt-1">
              {status.lastError.exchange || "—"} · {status.lastError.timeframe || "—"}
              {status.lastError.time ? ` · ${formatTimeAgo(status.lastError.time)}` : ""}
            </p>
            <p className="mt-1 font-mono break-words">{status.lastError.message}</p>
          </div>
        )}
        {timeframe === "hourly" && cadencePaused && hourlyExchangesNeeded > 0 && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs">
            <p className="font-medium text-destructive">Hourly queue is stopped</p>
            <p className="text-muted-foreground mt-1">
              {hourlyExchangesNeeded} exchange{hourlyExchangesNeeded === 1 ? "" : "s"}{" "}
              {hourlyExchangesNeeded === 1 ? "has" : "have"} alerts that read hourly bars,
              but no hourly job runs until you press Start Hourly. Creating an alert does
              not restart the queue.
            </p>
          </div>
        )}
        <div className="grid gap-3 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Queue ({timeframeLabel})</span>
            <Badge variant={cadencePaused ? "secondary" : "default"}>
              {cadencePaused ? "Stopped" : "Started"}
            </Badge>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Heartbeat</span>
            <span>{formatTimeAgo(status.heartbeat)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground" title={`${timeframeLabel} tasks in queue`}>
              Queue size ({timeframeLabel})
            </span>
            <span title={`${timeframeLabel}: scheduled, pending, active`}>
              {formatQueueSize(enqueuedForTimeframe.length, {
                ...queueBreakdownByTimeframe,
                retry: 0,
                archived: 0,
              })}
            </span>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tasks in progress ({timeframeLabel})</span>
              <span>{activeForTimeframe.length}</span>
            </div>
            {activeForTimeframe.length > 0 ? (
              <ul className="space-y-0.5">
                {activeForTimeframe.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-foreground truncate">{t.exchange}</span>
                    <Badge variant="default" className="text-xs">
                      running
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">None currently running</p>
            )}
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground" title="Asynq worker processes connected to Redis">
              Worker processes
            </span>
            <span>{status.workerProcesses}</span>
          </div>
        </div>

        <div className="rounded-md bg-muted p-3 text-sm">
          <p className="font-medium mb-2">
            Enqueued {timeframeLabel} Jobs
            {!queueLoading && (
              <span className="text-muted-foreground font-normal ml-2">
                ({enqueuedForTimeframe.length})
              </span>
            )}
          </p>
          {queueLoading ? (
            <p className="text-muted-foreground">Loading queue...</p>
          ) : enqueuedForTimeframe.length === 0 ? (
            <p className="text-muted-foreground">
              {timeframe === "hourly"
                ? "No hourly jobs in the queue. An exchange gets hourly jobs only while it is open and has an alert that reads hourly bars (1h timeframe or an _hourly condition). The worker re-checks every 15 minutes."
                : `No ${timeframe} jobs in the queue.`}
            </p>
          ) : (
            <ul className="space-y-2 max-h-48 overflow-y-auto">
              {enqueuedForTimeframe.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-2 text-muted-foreground"
                >
                  <span className="font-medium text-foreground truncate">
                    {t.exchange}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="text-xs">
                      {t.state}
                    </Badge>
                    {t.nextProcessAt && (
                      <span className="text-xs">
                        {formatProcessAt(t.nextProcessAt)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <Button
            size="sm"
            onClick={handleStart}
            disabled={startMutation.isPending}
          >
            {startMutation.isPending ? "Starting..." : `Start ${timeframeLabel}`}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={handleStop}
            disabled={stopMutation.isPending}
          >
            {stopMutation.isPending ? "Stopping..." : `Stop ${timeframeLabel}`}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
