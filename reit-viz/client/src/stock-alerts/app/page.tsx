// Ported from stockalert/apps/ui/web/app/page.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { DashboardSectionCards } from "@/stock-alerts/components/dashboard-section-cards";
import { AlertActivityChart } from "@/stock-alerts/components/alert-activity-chart";
import { DashboardSignalPerformance } from "@/stock-alerts/components/dashboard-signal-performance";
import { DashboardRecentTriggers } from "@/stock-alerts/components/dashboard-recent-triggers";
import { DashboardTopTriggered } from "@/stock-alerts/components/dashboard-top-triggered";

export default function Page() {
  return (
    <div className="@container/main flex flex-1 flex-col gap-2">
      <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
        <DashboardSectionCards />
        <div className="px-4 lg:px-6">
          <AlertActivityChart />
        </div>
        <DashboardSignalPerformance />
        <DashboardRecentTriggers />
        <DashboardTopTriggered />
      </div>
    </div>
  );
}
