// Dashboard › Alert activity: triggers per day, stacked by signal. The day totals are
// the audit log's (GetTriggerCountByDay); what can't be put down to a signal shows as
// "Not identified" rather than vanishing.
import * as React from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { useIsMobile } from "@/hooks/use-mobile";
import { useTriggerCountByDay } from "@/stock-alerts/lib/hooks/useDashboard";
import { useDashboardSignals } from "@/stock-alerts/viz/signals/useDashboardSignals";
import { formatCalendarDay } from "@/lib/timeFormat";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/stock-alerts/components/ui/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/stock-alerts/components/ui/toggle-group";
import { stackSignals, type StackSeries } from "@/stock-alerts/viz/signals/activity";

const RANGES = [["90d", 90, "Last 3 months"], ["30d", 30, "Last 30 days"], ["7d", 7, "Last 7 days"]] as const;
type Range = (typeof RANGES)[number][0];

// The dataviz reference palette's order, whose neighbours stay apart for every kind
// of colour vision. Six signals get one each; the rest fold into "Other signals".
const VARS =
  "[--act-1:#257de0] [--act-2:#f47230] [--act-3:#00b894] [--act-4:#f2a600] [--act-5:#ee7fac] [--act-6:#008a17] [--act-other:#8a8f98] [--act-none:#c3c7cd] " +
  "dark:[--act-1:#338ced] dark:[--act-2:#e76624] dark:[--act-3:#00a888] dark:[--act-4:#d28e05] dark:[--act-5:#e24d8b] dark:[--act-6:#0aac23] dark:[--act-other:#7b818b] dark:[--act-none:#4a4f58]";
const color = (s: StackSeries, i: number) => (s.kind === "signal" ? `var(--act-${i + 1})` : `var(--act-${s.kind})`);

export function AlertActivityChart() {
  const isMobile = useIsMobile();
  const [range, setRange] = React.useState<Range>("30d");
  React.useEffect(() => {
    if (isMobile) setRange("7d");
  }, [isMobile]);

  const days = RANGES.find(([r]) => r === range)![1];
  const { data: totals, isLoading, error } = useTriggerCountByDay(days);
  const signals = useDashboardSignals();
  const { series, rows } = React.useMemo(
    () => stackSignals(totals ?? [], signals.data ? { activity: signals.data.activity, signals: signals.data.activitySignals } : null),
    [totals, signals.data],
  );
  const config: ChartConfig = Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: color(s, i) }]));

  return (
    <Card className={`@container/card ${VARS}`} data-testid="dashboard-activity">
      <CardHeader>
        <CardTitle>Alert activity over time</CardTitle>
        <CardDescription>Triggers per day, by signal</CardDescription>
        <CardAction>
          <ToggleGroup
            type="single"
            value={range}
            onValueChange={(v) => v && setRange(v as Range)}
            variant="outline"
            className="hidden data-[slot=toggle-group-item]:*:!px-4 @[767px]/card:flex"
          >
            {RANGES.map(([r, , label]) => <ToggleGroupItem key={r} value={r}>{label}</ToggleGroupItem>)}
          </ToggleGroup>
          <Select value={range} onValueChange={(v) => setRange(v as Range)}>
            <SelectTrigger className="flex w-40 data-[slot=select-value]:[&_*]:block data-[slot=select-value]:[&_*]:truncate @[767px]/card:hidden" size="sm" aria-label="Select time range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              {RANGES.map(([r, , label]) => <SelectItem key={r} value={r} className="rounded-lg">{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2 pt-2 sm:px-6">
        {error ? (
          <p className="text-sm text-destructive py-4">Failed to load activity data.</p>
        ) : isLoading ? (
          <div className="flex h-[250px] w-full items-center justify-center text-muted-foreground text-sm">Loading chart…</div>
        ) : rows.every((r) => r.total === 0) ? (
          <div className="flex h-[250px] w-full items-center justify-center text-muted-foreground text-sm border border-dashed rounded-lg">No triggers in this period.</div>
        ) : (
          <>
            <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 px-2 text-xs sm:px-0" aria-label="Legend" data-testid="dashboard-activity-legend">
              {series.map((s, i) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span className="inline-block size-2.5 rounded-sm" style={{ background: color(s, i) }} aria-hidden />
                  <span className="text-muted-foreground">{s.label}</span>
                  <span className="font-medium tabular-nums">{s.total.toLocaleString("en-US")}</span>
                </li>
              ))}
            </ul>
            <ChartContainer config={config} className="aspect-auto h-[250px] w-full">
              <BarChart data={rows} barCategoryGap="15%">
                <CartesianGrid vertical={false} />
                <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={(v) => formatCalendarDay(String(v), "monthDay")} />
                <YAxis width={32} allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                <ChartTooltip cursor={{ fillOpacity: 0.3 }} content={<DayTip series={series} />} />
                {series.map((s, i) => (
                  <Bar key={s.key} dataKey={s.key} stackId="day" fill={color(s, i)} stroke="hsl(var(--card))" strokeWidth={range === "90d" ? 0 : 1} isAnimationActive={false} />
                ))}
              </BarChart>
            </ChartContainer>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DayTip({ active, payload, series }: { active?: boolean; payload?: { payload?: Record<string, number | string> }[]; series: StackSeries[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{formatCalendarDay(String(row.date), "monthDay")}: {Number(row.total).toLocaleString("en-US")} triggers</div>
      {series.map((s, i) => Number(row[s.key]) > 0 && (
        <div key={s.key} className="flex items-center gap-2">
          <span className="inline-block size-2 rounded-sm" style={{ background: color(s, i) }} aria-hidden />
          <span className="text-muted-foreground">{s.label}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{row[s.key]}</span>
        </div>
      ))}
    </div>
  );
}
