// Ported from stockalert/apps/ui/web/lib/discord-webhook.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * Lenient check that a string looks like a Discord webhook URL. An empty string
 * is considered valid (a portfolio may intentionally be left unassigned).
 */
export function isLikelyDiscordWebhook(url: string): boolean {
  const u = url.trim();
  if (!u) return true;
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    const okHost =
      host === "discord.com" ||
      host === "discordapp.com" ||
      host === "ptb.discord.com" ||
      host === "canary.discord.com";
    return (
      parsed.protocol === "https:" &&
      okHost &&
      /\/api\/(v\d+\/)?webhooks\/\d+\//.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}
