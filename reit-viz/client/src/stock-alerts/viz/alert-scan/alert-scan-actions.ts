// Client stub for server/stockAlerts/vizActions/alert-scan-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/alert-scan-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/alert-scan-actions";

export const { scanTickers } = remote<typeof M>("alert-scan-actions");
