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
