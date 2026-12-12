// Dashboard › Which signals are working: a row per signal with its verdict, what it
// did 5 and 20 days on, and how busy it has been. Each opens its record on Signal
// Performance (docs/signal-performance-and-direction-ranks-plan.md §5.2).
import * as React from "react";
import { ChevronRightIcon } from "lucide-react";
import Link, { useRouter } from "@/stock-alerts/lib/nav";
import { Button } from "@/stock-alerts/components/ui/button";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { useTimeView } from "@/lib/timeZone";
import { EdgeCell, LastFired, ReadMark, VerdictBadge } from "@/stock-alerts/viz/signals/signal-bits";
import { useDashboardSignals } from "@/stock-alerts/viz/signals/useDashboardSignals";

const performance = (id: string) => `/alerts/performance?signal=${encodeURIComponent(id)}`;

export function DashboardSignalPerformance() {
  const tv = useTimeView();
  const router = useRouter();
  const { data, error } = useDashboardSignals();
  const at = (row: NonNullable<typeof data>["rows"][number], days: number) => row.stats.find((h) => h.days === days)!;

  return (
    <div className="px-4 lg:px-6" data-testid="dashboard-signals">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Which signals are working</h2>
          {data && (
            <p className="text-sm text-muted-foreground" data-testid="dashboard-signals-headline">
              {data.headline.text} {data.headline.detail}
            </p>
          )}
        </div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/alerts/performance">
            Signal Performance
            <ChevronRightIcon className="ml-1 size-4" />
          </Link>
        </Button>
      </div>

      {error && !data ? (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Failed to load the signals."}</p>
      ) : !data ? (
        <div className="space-y-2">
          <Skeleton className="h-40 w-full rounded-lg" />
          <p className="text-xs text-muted-foreground">The first visit after a restart takes a minute or two.</p>
        </div>
      ) : data.rows.length === 0 ? (
        <p className="rounded-lg border py-8 text-center text-sm text-muted-foreground">No active alerts to judge.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm" data-testid="dashboard-signals-table">
              <thead className="whitespace-nowrap border-b bg-muted/40 text-xs [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
                <tr>
                  <th className="text-left">Signal</th>
                  <th className="text-left">Read as</th>
                  <th className="text-left">Verdict</th>
                  <th className="text-right" title="How far it beat its group by more than usual, in the direction it is read">After 5 days</th>
                  <th className="text-right" title="How far it beat its group by more than usual, in the direction it is read">After 20 days</th>
                  <th className="text-right">Fired today</th>
                  <th className="text-right">Last 7 days</th>
                  <th className="text-left">Last fired</th>
                </tr>
              </thead>
              <tbody className="[&_td]:px-3 [&_td]:py-2">
                {data.rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer border-b last:border-0 hover:bg-muted/40" onClick={() => router.push(performance(r.id))} data-testid="dashboard-signal-row">
                    <td className="whitespace-nowrap">
                      <Link href={performance(r.id)} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{r.label}</Link>
                    </td>
                    <td className="text-xs text-muted-foreground"><ReadMark read={r.read} /></td>
                    <td><VerdictBadge v={r} read={r.read} /></td>
                    <EdgeCell h={at(r, 5)} />
                    <EdgeCell h={at(r, 20)} />
                    <td className="text-right tabular-nums">{r.today || <span className="text-muted-foreground">0</span>}</td>
                    <td className="text-right tabular-nums">{r.week || <span className="text-muted-foreground">0</span>}</td>
                    <td className="whitespace-nowrap text-xs text-muted-foreground"><LastFired ms={r.lastMs} day={r.lastDay} tv={tv} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            The percentages are how far the stock beat the rest of its country and sector by more than it usually does, in the direction the signal is read, from the next open. They come from your
            alerts once there are enough of them, and from the same signal run back over past prices until then. No costs are taken off.
          </p>
        </>
      )}
    </div>
  );
}
