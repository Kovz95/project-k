// Client stub for server/stockAlerts/vizActions/alert-series-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/alert-series-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/alert-series-actions";

export const { computeAlertSeries } = remote<typeof M>("alert-series-actions");
