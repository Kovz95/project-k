// What the browser sees of a portfolio (reit-viz/docs/valuation-alerts-and-lists-plan.md, L0): everything but its
// Discord webhook, which is a secret (anyone holding it can post to the channel). The browser learns only whether one
// is set. A list's webhook is set on the Lists page, through the alert app's SetListWebhook (server/lists/copy.ts).
// Not an action module: actions/index.ts doesn't list this file, so the browser can't call it.
import type { Portfolio } from "./gen/alert/v1/alert";

export type PortfolioView = Omit<Portfolio, "discordWebhook"> & { webhookSet: boolean };

export function portfolioView(p: Portfolio): PortfolioView {
  const { discordWebhook, ...rest } = p;
  return { ...rest, webhookSet: (discordWebhook ?? "").trim() !== "" };
}
