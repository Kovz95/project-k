// Ported from stockalert/apps/ui/web/app/scheduler/_components/TimeInfoBar.tsx (the Next UI, deleted in P8 Step 5).
import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { formatClockSeconds, formatDate, formatWeekday, zoneCity, zoneLabel } from "@/stock-alerts/lib/time-format";
import { TimeZonePicker } from "@/stock-alerts/viz/time-zone/TimeZonePicker";
import { useTimeZone } from "@/lib/timeZone";
import { clockChanges } from "@shared/marketHours";

const YEAR_MS = 366 * 86_400_000;

/** The zone's next clock change within a year ("Changes to BST on Mar 28, 2027"). */
function nextClockChange(tz: string, from: number): string {
  const next = clockChanges(tz, from, from + YEAR_MS)[0];
  if (!next) return "No clock changes in the next year";
  const noon = `${next.date}T12:00:00Z`; // after the change, which comes in the small hours
  return `Changes to ${zoneLabel(tz, noon)} on ${formatDate(noon, "UTC")}`;
}

export function TimeInfoBar() {
  const tz = useTimeZone();
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    // Populate immediately on the next frame (not synchronously in the effect
    // body, which would trigger a cascading render), then tick every second.
    const raf = requestAnimationFrame(() => setNow(new Date()));
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(interval);
    };
  }, []);

  const hour = now ? Math.floor(now.getTime() / 3_600_000) : null;
  const change = useMemo(() => (hour === null ? "" : nextClockChange(tz, hour * 3_600_000)), [tz, hour]);

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Current Time ({zoneCity(tz)})
          </CardTitle>
          <TimeZonePicker variant="link" />
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold tabular-nums" data-testid="scheduler-clock">
            {now ? formatClockSeconds(now, tz) : "--:--:-- --"}
          </span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Day of Week
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">
            {now ? formatWeekday(now, tz) : "---"}
          </span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Clock Changes
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">{now ? zoneLabel(tz, now) : "---"}</span>
          <p className="text-xs text-muted-foreground" data-testid="scheduler-clock-change">
            {change}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
