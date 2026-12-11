// Ported from stockalert/apps/ui/web/components/dashboard-top-triggered.tsx (the Next UI, deleted in P8 Step 5).
import Link from "@/stock-alerts/lib/nav";
import { useDashboardAlerts } from "@/stock-alerts/lib/hooks/useDashboard";
import { Button } from "@/stock-alerts/components/ui/button";
import { AlertsTable } from "@/stock-alerts/app/alerts/_components/AlertsTable";
import { AlertsLoading } from "@/stock-alerts/app/alerts/_components/AlertsLoading";
import { ChevronRightIcon } from "lucide-react";
import { useDashboardSignals } from "@/stock-alerts/viz/signals/useDashboardSignals";

function Header() {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-lg font-semibold">Most triggered (30 days)</h2>
        <p className="text-muted-foreground text-xs">
          Alerts ranked by how often they fired in the last 30 days, and on which side.
        </p>
      </div>
      <Button variant="ghost" size="sm" asChild>
        <Link href="/alerts">
          View all
          <ChevronRightIcon className="ml-1 size-4" />
        </Link>
      </Button>
    </div>
  );
}

/**
 * Leaderboard of the alerts that fired most in the last 30 days
 * (GetTopTriggeredAlerts). This is NOT the set of currently-active alerts — the
 * KPI cards carry that count — so it's labelled by what it actually is.
 */
export function DashboardTopTriggered() {
  const { data, isLoading, error } = useDashboardAlerts();
  const signals = useDashboardSignals();

  if (isLoading) {
    return (
      <div className="px-4 lg:px-6">
        <Header />
        <AlertsLoading />
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-4 lg:px-6">
        <Header />
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load alerts."}
        </p>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  if (data.error) {
    return (
      <div className="px-4 lg:px-6">
        <Header />
        <p className="text-sm text-amber-600 dark:text-amber-500">{data.error}</p>
      </div>
    );
  }

  if (data.alerts.length === 0) {
    return (
      <div className="px-4 lg:px-6">
        <Header />
        <p className="text-muted-foreground rounded-lg border py-6 text-center text-sm">
          No alerts have triggered in the last 30 days.{" "}
          <Link href="/alerts" className="text-primary underline">
            View all alerts
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="px-4 lg:px-6">
      <Header />
      <AlertsTable
        alerts={data.alerts}
        triggerCountByAlertId={data.triggerCountByAlertId}
        sidesByAlertId={signals.data?.sides}
      />
      {data.totalCount > data.alerts.length && (
        <p className="text-muted-foreground mt-2 text-xs">
          Showing {data.alerts.length} of {data.totalCount} triggered alerts.{" "}
          <Link href="/alerts" className="text-primary underline">
            View all
          </Link>
        </p>
      )}
    </div>
  );
}
