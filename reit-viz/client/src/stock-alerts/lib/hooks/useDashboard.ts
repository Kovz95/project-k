// Ported from stockalert/apps/ui/web/lib/hooks/useDashboard.ts (the Next UI, deleted in P8 Step 5).
import { useQuery } from "@tanstack/react-query";
import { useTimeZone } from "@/lib/timeZone";
import {
  getDashboardStats,
  getTriggerCountByDay,
  getDashboardAlerts,
} from "@/stock-alerts/actions/dashboard-actions";

export const DASHBOARD_KEY = ["dashboard"] as const;

const DASHBOARD_ALERTS_PAGE_SIZE = 10;

export function useDashboardStats() {
  const tz = useTimeZone();
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "stats", tz],
    queryFn: () => getDashboardStats(tz),
    placeholderData: (prev) => prev,
  });
}

export function useTriggerCountByDay(days: number) {
  const tz = useTimeZone();
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "trigger-count-by-day", days, tz],
    queryFn: () => getTriggerCountByDay(days, tz),
  });
}

export function useDashboardAlerts() {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "alerts", 1, DASHBOARD_ALERTS_PAGE_SIZE],
    queryFn: () => getDashboardAlerts(DASHBOARD_ALERTS_PAGE_SIZE),
  });
}
