// Ported from stockalert/apps/ui/web/lib/store/discord-custom.ts (the Next UI, deleted in P8 Step 5).
import { atomWithQuery } from "jotai-tanstack-query";
import { listCustomDiscordChannels } from "@/stock-alerts/actions/discord-custom-actions";

export const CUSTOM_DISCORD_KEY = ["discord", "custom"] as const;

export const customDiscordChannelsQueryAtom = atomWithQuery(() => ({
  queryKey: CUSTOM_DISCORD_KEY,
  queryFn: listCustomDiscordChannels,
}));
