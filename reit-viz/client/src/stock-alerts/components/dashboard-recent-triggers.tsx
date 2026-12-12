// Dashboard › Recent triggers: what just fired, on which side, what it measured, and
// what the stock has done since against its group.
import Link from "@/stock-alerts/lib/nav";
import { Button } from "@/stock-alerts/components/ui/button";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { ChevronRightIcon, ZapIcon } from "lucide-react";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import { reading, ReadMark, signed, tone } from "@/stock-alerts/viz/signals/signal-bits";
import { useDashboardSignals } from "@/stock-alerts/viz/signals/useDashboardSignals";

export function DashboardRecentTriggers() {
  const tv = useTimeView();
  const { data, error } = useDashboardSignals();
  const rows = data?.recent ?? [];

  return (
    <div className="px-4 lg:px-6" data-testid="dashboard-recent">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Recent triggers</h2>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/alerts/audit?tab=evaluation-log">
            View all
            <ChevronRightIcon className="ml-1 size-4" />
          </Link>
        </Button>
      </div>

      {error && !data ? (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Failed to load recent triggers."}</p>
      ) : !data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 rounded-lg border py-8 text-center">
          <ZapIcon className="text-muted-foreground size-6" />
          <p className="text-sm font-medium">Nothing has fired yet</p>
          <p className="text-muted-foreground text-xs">When an alert fires it shows here, with what it measured and how the stock has done since.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm" data-testid="dashboard-recent-table">
            <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
              <tr>
                <th className="text-left">Name</th>
                <th className="text-left">What fired</th>
                <th className="text-right">Measured</th>
                <th className="text-left">Read as</th>
                <th className="text-right" title="From the first price after the alert to the newest close">Since</th>
                <th className="text-right" title="The same, less the rest of its country and sector">vs group</th>
                <th className="text-left">When</th>
                <th aria-label="Chart" />
              </tr>
            </thead>
            <tbody className="[&_td]:px-3 [&_td]:py-2">
              {rows.map((r, i) => {
                const [a, b] = r.symbol.split("/");
                return (
                  <tr key={i} className="border-b last:border-0 hover:bg-muted/40">
                    <td>
                      <Link href={`/alerts/audit?tab=by-ticker&ticker=${encodeURIComponent(a)}`} className="font-mono font-medium hover:underline">{r.symbol}</Link>
                      <span className="text-muted-foreground block max-w-[14rem] truncate text-[11px]" title={r.name}>{r.name}</span>
                    </td>
                    <td className="whitespace-nowrap">
                      <Link href={`/alerts/performance?signal=${encodeURIComponent(r.signal)}`} className="hover:underline">{r.signalLabel}</Link>
                      {r.repeat && <span className="text-muted-foreground ml-1.5 text-[11px]">still true</span>}
                    </td>
                    <td className="text-right tabular-nums">{reading(r.reading) || "—"}</td>
                    <td className="text-muted-foreground text-xs"><ReadMark read={r.read} /></td>
                    <td className={cn("text-right tabular-nums", tone(r.since))}>{signed(r.since)}</td>
                    <td className={cn("text-right tabular-nums", tone(r.excessSince))}>{signed(r.excessSince)}</td>
                    <td className="text-muted-foreground whitespace-nowrap text-xs">{r.firedAtMs ? formatMoment(r.firedAtMs, tv) : formatCalendarDay(r.day)}</td>
                    <td className="text-right">
                      <ChartLink ticker={a} ticker2={b} triggeredAt={r.firedAtMs ? new Date(r.firedAtMs).toISOString() : r.day} source="Dashboard" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
