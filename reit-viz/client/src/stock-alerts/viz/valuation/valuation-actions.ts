// Client stub for server/stockAlerts/vizActions/valuation-actions.ts (viz-owned).
import type * as M from "../../../../../server/stockAlerts/vizActions/valuation-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../../server/stockAlerts/vizActions/valuation-actions";

export const { getValuationKeys, getWorkbookValuations } = remote<typeof M>("valuation-actions");
