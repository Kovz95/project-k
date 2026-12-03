// Ported from stockalert/apps/ui/web/components/dashboard-signal-performance.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { useSignalPerformance } from "@/stock-alerts/lib/hooks/useSignalPerformance";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";

const HORIZONS = [5, 10, 20];

function pct(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function tone(v: number | null): string {
  if (v == null) return "text-foreground";
  return v >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive";
}

export function DashboardSignalPerformance() {
  const [horizon, setHorizon] = React.useState(5);
  const { data, isLoading, error } = useSignalPerformance(horizon);

  return (
    <div className="px-4 lg:px-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Signal performance</h2>
          <p className="text-muted-foreground text-xs">
            Did the alerts work? Realized forward return after each trigger.
          </p>
        </div>
        <Select value={String(horizon)} onValueChange={(v) => setHorizon(Number(v))}>
          <SelectTrigger className="h-8 w-36">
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
      </div>

      {isLoading ? (
        <Skeleton className="h-28 w-full rounded-lg" />
      ) : error ? (
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to compute performance."}
        </p>
      ) : !data || data.maturedCount === 0 ? (
        <div className="text-muted-foreground rounded-lg border py-8 text-center text-sm">
          No triggers with a realized {horizon}-day return in the last{" "}
          {data?.lookbackDays ?? 90} days yet.
        </div>
      ) : (
        <div className="rounded-lg border">
          <div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
            <Stat label={`Avg ${horizon}-day return`} value={pct(data.avgReturnPct)} valueClass={tone(data.avgReturnPct)} />
            <Stat label="Median return" value={pct(data.medianReturnPct)} valueClass={tone(data.medianReturnPct)} />
            <Stat
              label="Win rate"
              value={data.winRatePct == null ? "—" : `${data.winRatePct.toFixed(0)}%`}
              valueClass={
                data.winRatePct != null && data.winRatePct >= 50
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-foreground"
              }
            />
            <Stat label="Triggers scored" value={data.maturedCount.toLocaleString()} sub={`last ${data.lookbackDays}d`} />
          </div>

          {data.perAlert.length > 0 && (
            <div className="border-t px-4 py-3">
              <p className="text-muted-foreground mb-2 text-xs font-medium">Best alerts by avg return</p>
              <div className="space-y-1">
                {data.perAlert.slice(0, 3).map((a) => (
                  <div key={a.alertId || `${a.ticker}-${a.alertName}`} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-medium">{a.ticker}</span>{" "}
                      <span className="text-muted-foreground">{a.alertName}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3 tabular-nums">
                      <span className={tone(a.avgReturnPct)}>{pct(a.avgReturnPct)}</span>
                      <span className="text-muted-foreground text-xs">{a.winRatePct.toFixed(0)}% · n={a.count}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-muted-foreground border-t px-4 py-2 text-[11px]">
            Close on the trigger day vs {horizon} trading days later, from daily prices — every trigger
            with price data in the last {data.lookbackDays} days. Not trading advice — no costs,
            slippage, or position sizing.
          </p>
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  valueClass,
  sub,
}: {
  label: string;
  value: string;
  valueClass?: string;
  sub?: string;
}) {
  return (
    <div className="bg-card px-4 py-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${valueClass ?? ""}`}>{value}</div>
      {sub && <div className="text-muted-foreground text-[11px]">{sub}</div>}
    </div>
  );
}
