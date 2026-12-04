// Client stub for server/stockAlerts/actions/discord-custom-actions.ts: each function is a call to
// POST /api/sa/discord-custom-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/discord-custom-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/discord-custom-actions";

export const {
  listCustomDiscordChannels,
  createCustomDiscordChannel,
  updateCustomDiscordChannel,
  deleteCustomDiscordChannel,
  sendCustomDiscordChannelTestMessage,
} = remote<typeof M>("discord-custom-actions");
