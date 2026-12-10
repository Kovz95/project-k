// Ported from stockalert/apps/ui/web/components/dashboard-recent-triggers.tsx (the Next UI, deleted in P8 Step 5).
import Link from "@/stock-alerts/lib/nav";
import { useAuditLog } from "@/stock-alerts/lib/hooks/useAudit";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { ChevronRightIcon, ZapIcon } from "lucide-react";
import { formatStamp, zoneLabel } from "@/stock-alerts/lib/time-format";
import { useTimeZone } from "@/lib/timeZone";
import { formatCondition } from "@/stock-alerts/app/alerts/audit/_components/formatCondition";

const DAYS = 7;
const LIMIT = 12;

/**
 * The dashboard's answer to "what just fired?" — the most recent triggered
 * evaluations, with the ticker, the alert, and the condition that tripped it.
 */
export function DashboardRecentTriggers() {
  const tz = useTimeZone();
  const { data, isLoading, error } = useAuditLog({
    days: DAYS,
    page: 1,
    pageSize: LIMIT,
    sortField: "timestamp",
    sortDirection: "desc",
    statusFilter: "triggered",
  });

  const rows = data?.rows ?? [];

  return (
    <div className="px-4 lg:px-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Recent triggers</h2>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/alerts/audit?tab=evaluation-log">
            View all
            <ChevronRightIcon className="ml-1 size-4" />
          </Link>
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : error ? (
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load recent triggers."}
        </p>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 rounded-lg border py-8 text-center">
          <ZapIcon className="text-muted-foreground size-6" />
          <p className="text-sm font-medium">No triggers in the last {DAYS} days</p>
          <p className="text-muted-foreground text-xs">
            When an alert fires it shows here — ticker, timeframe, and the condition that tripped it.
          </p>
        </div>
      ) : (
        <div className="divide-border/70 divide-y rounded-lg border">
          {rows.map((r) => {
            const reason = formatCondition(r.triggerReason);
            const hasReason = reason && reason !== "N/A";
            return (
              <div
                key={r.id}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/alerts/audit?tab=by-ticker&ticker=${encodeURIComponent(r.ticker)}`}
                      className="font-mono font-medium hover:underline"
                    >
                      {r.ticker}
                    </Link>
                    {r.timeframe && (
                      <Badge variant="outline" className="text-[10px]">
                        {r.timeframe}
                      </Badge>
                    )}
                    {(r.alertName || r.stockName) && (
                      <span className="text-muted-foreground truncate text-sm">
                        {r.alertName || r.stockName}
                      </span>
                    )}
                  </div>
                  {hasReason && (
                    <p
                      className="text-muted-foreground mt-0.5 truncate font-mono text-xs"
                      title={reason}
                    >
                      {reason.replace(/\n/g, " · ")}
                    </p>
                  )}
                </div>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {formatStamp(r.timestamp, tz)} {r.timestamp ? zoneLabel(tz, r.timestamp) : ""}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
