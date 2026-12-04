// Client stub for server/stockAlerts/actions/scanner-actions.ts: each function is a call to
// POST /api/sa/scanner-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/scanner-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/scanner-actions";

export const {
  getIndicatorSeries,
  getResponseAnalogs,
  runScan,
} = remote<typeof M>("scanner-actions");
