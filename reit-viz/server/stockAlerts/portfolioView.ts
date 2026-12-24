// What the browser sees of a portfolio (reit-viz/docs/valuation-alerts-and-lists-plan.md, L0): everything but its
// Discord webhook, which is a secret (anyone holding it can post to the channel). The page learns only whether one
// is set; a new one goes in through the update, and the test send reads the stored one on the server.
// Not an action module: actions/index.ts doesn't list this file, so the browser can't call it.
import type { Portfolio } from "./gen/alert/v1/alert";
import { isLikelyDiscordWebhook } from "../../client/src/stock-alerts/lib/discord-webhook";

export type PortfolioView = Omit<Portfolio, "discordWebhook"> & { webhookSet: boolean };

export function portfolioView(p: Portfolio): PortfolioView {
  const { discordWebhook, ...rest } = p;
  return { ...rest, webhookSet: (discordWebhook ?? "").trim() !== "" };
}

export function portfolioViewOf(p: Portfolio | undefined): PortfolioView | undefined {
  return p ? portfolioView(p) : undefined;
}

/** A Discord webhook URL, and nothing else: the only address the server will post a test message to. */
export function isDiscordWebhookUrl(url: string): boolean {
  const u = url.trim();
  return u !== "" && isLikelyDiscordWebhook(u);
}

/**
 * The webhook an update writes. The browser sends a new one, asks to clear it, or neither (it no longer knows the
 * stored one): then the stored one is kept, since UpdatePortfolio writes the field whatever it holds.
 */
export function webhookToWrite(
  stored: string,
  change: { discordWebhook?: string; clearWebhook?: boolean },
): string {
  if (change.clearWebhook) return "";
  const typed = (change.discordWebhook ?? "").trim();
  if (!typed) return stored;
  if (!isDiscordWebhookUrl(typed)) throw new Error("That isn't a Discord webhook URL (https://discord.com/api/webhooks/…).");
  return typed;
}
