// Client stub for server/stockAlerts/actions/price-database-actions.ts: each function is a call to
// POST /api/sa/price-database-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/price-database-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/price-database-actions";

export const {
  getStockMetadataMap,
  getDatabaseStats,
  loadPriceData,
  updatePrices,
} = remote<typeof M>("price-database-actions");
