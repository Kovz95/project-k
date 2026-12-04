// Client stub for server/stockAlerts/actions/dashboard-actions.ts: each function is a call to
// POST /api/sa/dashboard-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/dashboard-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/dashboard-actions";

export const {
  getDashboardStats,
  getTriggerCountByDay,
  getDashboardAlerts,
} = remote<typeof M>("dashboard-actions");
