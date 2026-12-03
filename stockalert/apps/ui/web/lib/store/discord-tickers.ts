"use client";

import { atomWithQuery } from "jotai-tanstack-query";
import { listTickerDiscordChannels } from "@/actions/discord-ticker-actions";

export const TICKER_DISCORD_KEY = ["discord", "tickers"] as const;

export const tickerDiscordChannelsQueryAtom = atomWithQuery(() => ({
  queryKey: TICKER_DISCORD_KEY,
  queryFn: listTickerDiscordChannels,
}));
