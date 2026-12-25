// Client stub for server/stockAlerts/actions/alert-actions.ts: each function is a call to
// POST /api/sa/alert-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/alert-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/alert-actions";

export const {
  listAlertsPaginated,
  getTopTriggeredAlerts,
  listAllAlertsForHistory,
  searchAlerts,
  searchAlertsStream,
  getAlert,
  getDistinctAlertConditions,
  createAlert,
  createAlertWithResult,
  createAlertsBulk,
  updateAlert,
  deleteAlert,
  bulkDeleteAlerts,
  setAlertsPaused,
} = remote<typeof M>("alert-actions");
