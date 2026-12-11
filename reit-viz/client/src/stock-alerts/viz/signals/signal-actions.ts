// Client stub for server/stockAlerts/vizActions/signal-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/signal-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/signal-actions";

export const { getSignalTable, getSignalDetail, getSignalStocks, getDashboardSignals, getLastSignals, setSignalRead } = remote<typeof M>("signal-actions");
