// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/OverviewTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useAtomValue } from "jotai";
import { usePerformanceMetrics, useAuditSummary, useTriggerCountByDay } from "@/stock-alerts/lib/hooks/useAudit";
import { auditDaysAtom } from "@/stock-alerts/lib/store/audit";
import { OverviewKpiCards } from "@/stock-alerts/app/alerts/audit/_components/OverviewKpiCards";
import { OverviewTriggerChart } from "@/stock-alerts/app/alerts/audit/_components/OverviewTriggerChart";
import { OverviewSuccessRateChart } from "@/stock-alerts/app/alerts/audit/_components/OverviewSuccessRateChart";

export function OverviewTab() {
  const days = useAtomValue(auditDaysAtom);
  const { data: metrics, isLoading: metricsLoading } = usePerformanceMetrics(days);
  const { data: summaryRows } = useAuditSummary(days);
  const { data: triggerData } = useTriggerCountByDay(days);

  if (metricsLoading) {
    return <p className="text-muted-foreground text-sm">Loading metrics...</p>;
  }

  if (!metrics) {
    return <p className="text-muted-foreground text-sm">No audit data for the selected period.</p>;
  }

  return (
    <div className="space-y-6">
      <OverviewKpiCards metrics={metrics} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {triggerData && <OverviewTriggerChart data={triggerData} />}
        {summaryRows && <OverviewSuccessRateChart summaryRows={summaryRows} />}
      </div>
    </div>
  );
}
