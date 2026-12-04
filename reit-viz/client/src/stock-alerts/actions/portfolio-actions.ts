// Client stub for server/stockAlerts/actions/portfolio-actions.ts: each function is a call to
// POST /api/sa/portfolio-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/portfolio-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/portfolio-actions";

export const {
  listPortfolios,
  sendPortfolioWebhookTest,
  createPortfolio,
  updatePortfolio,
  deletePortfolio,
  addStocksToPortfolio,
  removeStocksFromPortfolio,
  addPairToPortfolio,
  removePairFromPortfolio,
  importPortfolioCsv,
} = remote<typeof M>("portfolio-actions");
