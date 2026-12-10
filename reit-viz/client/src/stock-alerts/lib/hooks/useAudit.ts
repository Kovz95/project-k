// Ported from stockalert/apps/ui/web/lib/hooks/useAudit.ts (the Next UI, deleted in P8 Step 5).
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTimeZone } from "@/lib/timeZone";
import {
  getAuditSummary,
  getPerformanceMetrics,
  getAlertHistory,
  getFailedPriceData,
  getAuditLog,
  getTriggerCountByDayFromServer,
  clearAuditData,
} from "@/stock-alerts/actions/audit-actions";
import type { AuditLogParams } from "@/stock-alerts/actions/audit-actions";
import { DASHBOARD_KEY } from "@/stock-alerts/lib/hooks/useDashboard";

export const AUDIT_KEY = ["audit"] as const;

export function useAuditSummary(days: number) {
  return useQuery({
    queryKey: [...AUDIT_KEY, "summary", days],
    queryFn: () => getAuditSummary(days),
  });
}

export function usePerformanceMetrics(days: number) {
  return useQuery({
    queryKey: [...AUDIT_KEY, "metrics", days],
    queryFn: () => getPerformanceMetrics(days),
  });
}

export function useAlertHistory(alertId: string, limit: number = 100) {
  return useQuery({
    queryKey: [...AUDIT_KEY, "history", alertId, limit],
    queryFn: () => getAlertHistory(alertId, limit),
    enabled: !!alertId?.trim(),
  });
}

export function useFailedPriceData(days: number) {
  return useQuery({
    queryKey: [...AUDIT_KEY, "failed", days],
    queryFn: () => getFailedPriceData(days),
  });
}

export function useAuditLog(params: AuditLogParams) {
  return useQuery({
    queryKey: [...AUDIT_KEY, "log", params],
    queryFn: () => getAuditLog(params),
  });
}

export function useTriggerCountByDay(days: number) {
  const tz = useTimeZone();
  return useQuery({
    queryKey: [...AUDIT_KEY, "trigger-count-by-day", days, tz],
    queryFn: () => getTriggerCountByDayFromServer(days, tz),
  });
}

export function useClearAuditData() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: clearAuditData,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: AUDIT_KEY });
      // Dashboard KPIs/activity chart derive from the same audit data, so
      // refresh them too after a clear.
      queryClient.invalidateQueries({ queryKey: DASHBOARD_KEY });
    },
  });
}
