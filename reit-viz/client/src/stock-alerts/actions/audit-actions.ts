// Client stub for server/stockAlerts/actions/audit-actions.ts: each function is a call to
// POST /api/sa/audit-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/audit-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/audit-actions";

export const {
  getDashboardStatsFromServer,
  getTriggerCountByDayFromServer,
  getAuditSummary,
  getPerformanceMetrics,
  getAlertHistory,
  getFailedPriceData,
  getAuditLog,
  clearAuditData,
} = remote<typeof M>("audit-actions");
