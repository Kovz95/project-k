// Client stub for server/stockAlerts/actions/scheduler-actions.ts: each function is a call to
// POST /api/sa/scheduler-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/scheduler-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/scheduler-actions";

export const {
  listQueueTasks,
  listExchangeHours,
  getSchedulerStatus,
  getExchangeSchedule,
  startScheduler,
  stopScheduler,
  runExchangeJob,
  evaluateExchange,
} = remote<typeof M>("scheduler-actions");
