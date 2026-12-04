// Client stub for server/stockAlerts/actions/discord-ticker-actions.ts: each function is a call to
// POST /api/sa/discord-ticker-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/discord-ticker-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/discord-ticker-actions";

export const {
  listTickerDiscordChannels,
  createTickerDiscordChannel,
  updateTickerDiscordChannel,
  deleteTickerDiscordChannel,
  sendTickerDiscordChannelTestMessage,
} = remote<typeof M>("discord-ticker-actions");
