// Client stub for server/stockAlerts/actions/signal-performance-actions.ts: each function is a call to
// POST /api/sa/signal-performance-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/signal-performance-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/signal-performance-actions";

export const {
  getSignalPerformance,
} = remote<typeof M>("signal-performance-actions");
