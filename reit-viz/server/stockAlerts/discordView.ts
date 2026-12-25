// What the browser sees of a Discord channel: everything but its webhook URL, which is a secret (anyone holding it
// can post to the channel), the same rule as a portfolio's (./portfolioView.ts, docs/valuation-alerts-and-lists-plan.md
// L0). The pages learn only whether one is set; a new one goes in through a create or an update, and the test sends
// read the stored one on the discord service.
// Not an action module: actions/index.ts doesn't list this file, so the browser can't call it.
import { isLikelyDiscordWebhook } from "../../client/src/stock-alerts/lib/discord-webhook";

export const NOT_A_WEBHOOK = "That isn't a Discord webhook URL (https://discord.com/api/webhooks/…).";

const isSet = (url: string | undefined) => (url ?? "").trim() !== "";

/** A Discord webhook URL, and nothing else (blank isn't one). */
export function isDiscordWebhookUrl(url: string): boolean {
  const u = url.trim();
  return u !== "" && isLikelyDiscordWebhook(u);
}

/** A custom or ticker channel as the browser sees it. */
export function withoutWebhook<T extends { webhookUrl?: string }>(c: T): Omit<T, "webhookUrl"> & { webhookSet: boolean } {
  const { webhookUrl, ...rest } = c;
  return { ...rest, webhookSet: isSet(webhookUrl) };
}

/** A timeframe channel (hourly, daily, weekly, monthly) as the browser sees it: its `configured` already says
 *  whether a webhook is set. */
export function timeframeChannelView<T extends { webhookUrl?: string; configured: boolean }>(c: T): Omit<T, "webhookUrl"> {
  const { webhookUrl: _secret, ...rest } = c;
  return rest;
}

/**
 * The webhook a write sends on, or the reason it can't. `keep`: a blank field means "leave the stored one" (an update,
 * where the page no longer knows the stored URL), sent as undefined. Otherwise blank is sent as it was typed (a create
 * the discord service judges as before), except where `required` (setting a timeframe channel's webhook).
 */
export function webhookToSend(
  typed: string | undefined,
  opts: { keep?: boolean; required?: boolean } = {},
): { url: string | undefined } | { error: string } {
  const u = (typed ?? "").trim();
  if (!u) {
    if (opts.keep) return { url: undefined };
    if (opts.required) return { error: "Paste a Discord webhook URL first." };
    return { url: "" };
  }
  return isDiscordWebhookUrl(u) ? { url: u } : { error: NOT_A_WEBHOOK };
}
