// Ported from stockalert/apps/ui/web/app/alerts/performance/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { useQueries } from "@tanstack/react-query";
import { getSignalPerformance } from "@/stock-alerts/actions/signal-performance-actions";
import { useSignalPerformance } from "@/stock-alerts/lib/hooks/useSignalPerformance";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Badge } from "@/stock-alerts/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { TrendingUpIcon } from "lucide-react";

const HORIZONS = [5, 10, 20, 60];
const LOOKBACKS = [30, 90, 180, 365];

function pct(v: number | null | undefined): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function tone(v: number | null | undefined): string {
  if (v == null) return "text-foreground";
  return v >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive";
}
function winTone(v: number | null | undefined): string {
  if (v == null) return "text-foreground";
  return v >= 50 ? "text-emerald-600 dark:text-emerald-400" : "text-foreground";
}

export default function PerformancePage() {
  const [lookback, setLookback] = React.useState(90);
  const [leaderHorizon, setLeaderHorizon] = React.useState(5);

  // Summary across horizons (topAlerts:1 keeps each payload tiny — we only need
  // the aggregate; the first call per horizon also backfills its outcomes).
  const horizonResults = useQueries({
    queries: HORIZONS.map((h) => ({
      queryKey: ["signal-performance", h, lookback, 1],
      queryFn: () => getSignalPerformance({ horizonDays: h, lookbackDays: lookback, topAlerts: 1 }),
      staleTime: 5 * 60_000,
    })),
  });

  const leader = useSignalPerformance(leaderHorizon, lookback, 50);
  const perAlert = leader.data?.perAlert ?? [];

  return (
    <div className="p-6 flex flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <TrendingUpIcon className="size-6" />
            Signal Performance
          </h1>
          <p className="text-muted-foreground text-sm">
            Did the alerts work? Realized forward return after each trigger — close
            on the trigger day vs N trading days later, from daily prices.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Window</span>
          <Select value={String(lookback)} onValueChange={(v) => setLookback(Number(v))}>
            <SelectTrigger className="h-8 w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOOKBACKS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  Last {d} days
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ── Return by horizon ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Forward return by horizon</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Horizon</TableHead>
                  <TableHead className="text-right">Avg return</TableHead>
                  <TableHead className="text-right">Median</TableHead>
                  <TableHead className="text-right">Win rate</TableHead>
                  <TableHead className="text-right">Triggers scored</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {HORIZONS.map((h, i) => {
                  const q = horizonResults[i];
                  const d = q.data;
                  return (
                    <TableRow key={h}>
                      <TableCell className="font-medium">{h}-day</TableCell>
                      {q.isLoading ? (
                        <TableCell colSpan={4}>
                          <Skeleton className="h-4 w-full" />
                        </TableCell>
                      ) : q.error ? (
                        <TableCell colSpan={4} className="text-destructive text-xs">
                          {q.error instanceof Error ? q.error.message : "Failed"}
                        </TableCell>
                      ) : !d || d.maturedCount === 0 ? (
                        <TableCell colSpan={4} className="text-muted-foreground text-xs">
                          No matured triggers
                        </TableCell>
                      ) : (
                        <>
                          <TableCell className={`text-right tabular-nums ${tone(d.avgReturnPct)}`}>
                            {pct(d.avgReturnPct)}
                          </TableCell>
                          <TableCell className={`text-right tabular-nums ${tone(d.medianReturnPct)}`}>
                            {pct(d.medianReturnPct)}
                          </TableCell>
                          <TableCell className={`text-right tabular-nums ${winTone(d.winRatePct)}`}>
                            {d.winRatePct == null ? "—" : `${d.winRatePct.toFixed(0)}%`}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {d.maturedCount.toLocaleString()}
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <p className="text-muted-foreground mt-3 text-[11px]">
            A flat average with a ~50% win rate means the triggers carried no edge over
            simply holding for the horizon.
          </p>
        </CardContent>
      </Card>

      {/* ── Leaderboard ── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base">Alert leaderboard</CardTitle>
            <p className="text-muted-foreground text-xs">
              Alerts ranked by average {leaderHorizon}-day return
              {leader.data ? ` · ${perAlert.length} shown` : ""}.
            </p>
          </div>
          <Select value={String(leaderHorizon)} onValueChange={(v) => setLeaderHorizon(Number(v))}>
            <SelectTrigger className="h-8 w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HORIZONS.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {h}-day horizon
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent>
          {leader.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : leader.error ? (
            <p className="text-destructive text-sm">
              {leader.error instanceof Error ? leader.error.message : "Failed to load leaderboard."}
            </p>
          ) : perAlert.length === 0 ? (
            <p className="text-muted-foreground rounded-lg border py-8 text-center text-sm">
              No scored triggers in this window yet.
            </p>
          ) : (
            <div className="max-h-[28rem] overflow-auto rounded-md border">
              <Table>
                <TableHeader className="bg-card sticky top-0">
                  <TableRow>
                    <TableHead className="w-8 text-right">#</TableHead>
                    <TableHead>Ticker</TableHead>
                    <TableHead>Alert</TableHead>
                    <TableHead className="text-right">Triggers</TableHead>
                    <TableHead className="text-right">Avg return</TableHead>
                    <TableHead className="text-right">Win rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {perAlert.map((a, i) => (
                    <TableRow key={a.alertId || `${a.ticker}-${a.alertName}-${i}`}>
                      <TableCell className="text-right text-muted-foreground text-xs tabular-nums">
                        {i + 1}
                      </TableCell>
                      <TableCell className="font-mono font-medium">{a.ticker}</TableCell>
                      <TableCell className="text-muted-foreground max-w-[16rem] truncate">
                        {a.alertName}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{a.count}</TableCell>
                      <TableCell className={`text-right tabular-nums ${tone(a.avgReturnPct)}`}>
                        {pct(a.avgReturnPct)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {a.winRatePct.toFixed(0)}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {leader.data && leader.data.computedNow > 0 && (
            <p className="text-muted-foreground mt-2 text-[11px]">
              <Badge variant="secondary" className="mr-1 text-[10px]">
                {leader.data.computedNow.toLocaleString()}
              </Badge>
              new outcomes computed this load (incremental backfill).
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-muted-foreground text-xs">
        Not trading advice — returns are gross of costs, slippage, and position sizing,
        and are limited to triggers whose ticker has daily price data.
      </p>
    </div>
  );
}
