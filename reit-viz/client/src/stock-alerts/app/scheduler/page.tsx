// Ported from stockalert/apps/ui/web/app/scheduler/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState } from "react";
import { SchedulerStatusCard } from "@/stock-alerts/app/scheduler/_components/SchedulerStatusCard";
import { TimeInfoBar } from "@/stock-alerts/app/scheduler/_components/TimeInfoBar";
import { ExchangeScheduleTable } from "@/stock-alerts/app/scheduler/_components/ExchangeScheduleTable";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/stock-alerts/components/ui/toggle-group";
import type { Timeframe } from "@/stock-alerts/lib/hooks/useScheduler";

export type { Timeframe };

export default function SchedulerPage() {
  const [timeframe, setTimeframe] = useState<Timeframe>("daily");

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Scheduler Status</h1>
        <ToggleGroup
          type="single"
          value={timeframe}
          onValueChange={(v) => v && setTimeframe(v as Timeframe)}
          variant="outline"
          size="sm"
        >
          <ToggleGroupItem value="hourly">Hourly</ToggleGroupItem>
          <ToggleGroupItem value="daily">Daily</ToggleGroupItem>
          <ToggleGroupItem value="weekly">Weekly</ToggleGroupItem>
          <ToggleGroupItem value="monthly">Monthly</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <TimeInfoBar />

      <SchedulerStatusCard timeframe={timeframe} />

      <ExchangeScheduleTable timeframe={timeframe} />
    </div>
  );
}
