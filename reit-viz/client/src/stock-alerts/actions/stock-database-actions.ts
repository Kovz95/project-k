// Client stub for server/stockAlerts/actions/stock-database-actions.ts: each function is a call to
// POST /api/sa/stock-database-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/stock-database-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/stock-database-actions";

export const {
  previewDeleteTicker,
  deleteTicker,
  getFullStockMetadata,
  countSymbolsByFilters,
  getSymbolsByFilters,
  getIndustryFilterOptions,
  getEtfFilterOptions,
} = remote<typeof M>("stock-database-actions");
