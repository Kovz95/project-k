// Client stub for server/stockAlerts/actions/alert-history-actions.ts: each function is a call to
// POST /api/sa/alert-history-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/alert-history-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/alert-history-actions";

export const {
  searchStocks,
  getTriggerHistoryByTicker,
} = remote<typeof M>("alert-history-actions");
