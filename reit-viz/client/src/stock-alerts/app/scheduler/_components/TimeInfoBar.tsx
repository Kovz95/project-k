// Ported from stockalert/apps/ui/web/app/scheduler/_components/TimeInfoBar.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { useEffect, useState } from "react";

function getEasternTime(): Date {
  return new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/New_York" })
  );
}

function isDST(): boolean {
  // Eastern is on daylight time when its short tz abbreviation is EDT (vs EST).
  const tzStr = new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "short",
  });
  return tzStr.includes("EDT");
}

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function TimeInfoBar() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    // Populate immediately on the next frame (not synchronously in the effect
    // body, which would trigger a cascading render), then tick every second.
    const raf = requestAnimationFrame(() => setNow(getEasternTime()));
    const interval = setInterval(() => setNow(getEasternTime()), 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(interval);
    };
  }, []);

  const dst = now ? isDST() : null;

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Current Time (ET)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold tabular-nums">
            {now
              ? now.toLocaleTimeString("en-US", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: true,
                })
              : "--:--:-- --"}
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
            {now ? DAYS[now.getDay()] : "---"}
          </span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">
            DST Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          <span className="text-xl font-semibold">
            {dst === null ? "---" : dst ? "EDT (Daylight)" : "EST (Standard)"}
          </span>
        </CardContent>
      </Card>
    </div>
  );
}
