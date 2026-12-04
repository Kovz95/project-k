// Client stub for server/stockAlerts/actions/discord-hourly-actions.ts: each function is a call to
// POST /api/sa/discord-hourly-actions/<fn>.
import type * as M from "../../../../server/stockAlerts/actions/discord-hourly-actions";
import { remote } from "@/stock-alerts/lib/remote";

export type * from "../../../../server/stockAlerts/actions/discord-hourly-actions";

export const {
  getHourlyDiscordConfig,
  copyDailyToHourly,
  updateHourlyChannelWebhook,
  resolveHourlyChannelForTicker,
  sendHourlyTestMessage,
  getDailyDiscordConfig,
  copyBaseToDaily,
  updateDailyChannelWebhook,
  resolveDailyChannelForTicker,
  sendDailyTestMessage,
  getWeeklyDiscordConfig,
  copyBaseToWeekly,
  updateWeeklyChannelWebhook,
  resolveWeeklyChannelForTicker,
  sendWeeklyTestMessage,
  getMonthlyDiscordConfig,
  copyBaseToMonthly,
  updateMonthlyChannelWebhook,
  resolveMonthlyChannelForTicker,
  sendMonthlyTestMessage,
} = remote<typeof M>("discord-hourly-actions");
