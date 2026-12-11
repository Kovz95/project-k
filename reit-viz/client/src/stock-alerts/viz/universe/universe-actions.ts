// Client stub for server/stockAlerts/vizActions/universe-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/universe-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/universe-actions";

export const { matchUniverse } = remote<typeof M>("universe-actions");
