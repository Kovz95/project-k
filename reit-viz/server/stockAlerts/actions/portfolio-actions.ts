// Ported from stockalert/apps/ui/web/actions/portfolio-actions.ts (the Next UI, deleted in P8 Step 5).
// Read only since plan L5 (docs/valuation-alerts-and-lists-plan.md): the portfolios are viz's lists now, edited on
// the Lists page (server/lists/), and the alert app refuses its eight old portfolio writes. The read stays for
// In-App Channels' portfolio rules, the nightly scan alert (server/alerts/adapters.ts), the checker and the MCP tools.
import { alertClient } from "../channel";
import { portfolioView, type PortfolioView } from "../portfolioView";

export type { PortfolioView } from "../portfolioView";

/** Every portfolio, without its webhook (`webhookSet` says whether one is stored). */
export async function listPortfolios(): Promise<PortfolioView[]> {
  const response = await alertClient.listPortfolios({});
  return (response.portfolios ?? []).map(portfolioView);
}

// Kept for the MCP tools only: `edit_list` (server/mcp/siteTools.ts, another session's) calls these two by name for
// a portfolio the alert app still owns. None is left since the import and the alert app refuses them, so both answer
// its FAILED_PRECONDITION. They go when that tool drops the path; no page calls them (the client stub doesn't offer them).
export async function addStocksToPortfolio(portfolioId: string, tickers: string[]): Promise<PortfolioView | undefined> {
  const response = await alertClient.addStocksToPortfolio({ portfolioId, tickers });
  return response.portfolio ? portfolioView(response.portfolio) : undefined;
}

export async function removeStocksFromPortfolio(portfolioId: string, tickers: string[]): Promise<PortfolioView | undefined> {
  const response = await alertClient.removeStocksFromPortfolio({ portfolioId, tickers });
  return response.portfolio ? portfolioView(response.portfolio) : undefined;
}
