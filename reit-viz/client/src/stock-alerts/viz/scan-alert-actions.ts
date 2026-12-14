// Client stub for server/stockAlerts/vizActions/scan-alert-actions.ts (viz-owned).
import type * as M from "../../../../server/stockAlerts/vizActions/scan-alert-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/vizActions/scan-alert-actions";

export const { existingAlertKeys, createScanAlerts } = remote<typeof M>("scan-alert-actions");
