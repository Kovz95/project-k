// Ported from stockalert/apps/ui/web/lib/store/discord-tickers.ts (the Next UI, deleted in P8 Step 5).
import { atomWithQuery } from "jotai-tanstack-query";
import { listTickerDiscordChannels } from "@/stock-alerts/actions/discord-ticker-actions";

export const TICKER_DISCORD_KEY = ["discord", "tickers"] as const;

export const tickerDiscordChannelsQueryAtom = atomWithQuery(() => ({
  queryKey: TICKER_DISCORD_KEY,
  queryFn: listTickerDiscordChannels,
}));
