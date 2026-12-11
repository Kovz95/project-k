// Client stub for server/stockAlerts/vizActions/direction-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/direction-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/direction-actions";

export const { getDirectionRanks, followDirectionRanks, getDirectionPortfolios } = remote<typeof M>("direction-actions");
