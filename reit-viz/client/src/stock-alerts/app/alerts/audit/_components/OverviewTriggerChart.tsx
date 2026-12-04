// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/OverviewTriggerChart.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/stock-alerts/components/ui/chart";
import { LineChart, Line, XAxis, YAxis, CartesianGrid } from "recharts";
import type { TriggerCountByDayRow } from "@/stock-alerts/actions/audit-actions";

const chartConfig = {
  date: { label: "Date" },
  count: { label: "Triggers", color: "hsl(var(--chart-1))" },
} satisfies ChartConfig;

type OverviewTriggerChartProps = {
  data: TriggerCountByDayRow[];
};

export function OverviewTriggerChart({ data }: OverviewTriggerChartProps) {
  if (data.length < 2) return null;

  return (
    <div>
      <h3 className="text-sm font-medium mb-2">Trigger count by day</h3>
      <ChartContainer config={chartConfig} className="h-[260px] w-full">
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="date" tick={{ fontSize: 10 }} />
          <YAxis tick={{ fontSize: 10 }} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Line
            type="monotone"
            dataKey="count"
            stroke="hsl(var(--chart-1))"
            strokeWidth={2}
            dot={false}
          />
        </LineChart>
      </ChartContainer>
    </div>
  );
}
