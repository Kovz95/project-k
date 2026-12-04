// Ported from stockalert/apps/ui/web/lib/store/discord-tickers.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { atomWithQuery } from "jotai-tanstack-query";
import { listTickerDiscordChannels } from "@/stock-alerts/actions/discord-ticker-actions";

export const TICKER_DISCORD_KEY = ["discord", "tickers"] as const;

export const tickerDiscordChannelsQueryAtom = atomWithQuery(() => ({
  queryKey: TICKER_DISCORD_KEY,
  queryFn: listTickerDiscordChannels,
}));
