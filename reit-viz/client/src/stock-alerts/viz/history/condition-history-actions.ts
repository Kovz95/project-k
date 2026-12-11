// Client stub for server/stockAlerts/vizActions/condition-history-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/condition-history-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/condition-history-actions";

export const { getConditionHistory } = remote<typeof M>("condition-history-actions");
