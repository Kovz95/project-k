// Ported from stockalert/apps/ui/web/actions/discord-hourly-actions.ts (the Next UI, deleted in P8 Step 5).
import { discordClient } from "../channel";
import type { GetHourlyDiscordConfigResponse } from "../gen/discord/v1/discord";
import { timeframeChannelView, webhookToSend } from "../discordView";

/** Local type for hourly channel; matches proto HourlyChannelInfo to avoid runtime re-export in server actions. Its
 *  webhook stays on the server (../discordView.ts): `configured` says whether one is set. */
export type HourlyChannelInfo = {
  name: string;
  channelName: string;
  description: string;
  configured: boolean;
};

const channelsOf = (cs: { name: string; channelName: string; description: string; configured: boolean; webhookUrl: string }[] | undefined): HourlyChannelInfo[] =>
  (cs ?? []).map(timeframeChannelView);

export type HourlyDiscordConfig = {
  enableIndustryRouting: boolean;
  logRoutingDecisions: boolean;
  channels: HourlyChannelInfo[];
  configuredCount: number;
  totalCount: number;
};

export async function getHourlyDiscordConfig(): Promise<HourlyDiscordConfig> {
  const res: GetHourlyDiscordConfigResponse =
    await discordClient.getHourlyDiscordConfig({});
  return {
    enableIndustryRouting: res.enableIndustryRouting,
    logRoutingDecisions: res.logRoutingDecisions,
    channels: channelsOf(res.channels),
    configuredCount: res.configuredCount ?? 0,
    totalCount: res.totalCount ?? 0,
  };
}

export async function copyDailyToHourly(): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.copyDailyToHourly({});
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function updateHourlyChannelWebhook(
  channelName: string,
  webhookUrl: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const hook = webhookToSend(webhookUrl, { required: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateHourlyChannelWebhook({
    channelName,
    webhookUrl: hook.url ?? "",
  });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export type ResolveHourlyResult = {
  economy: string;
  hourlyChannelName: string;
  webhookConfigured: boolean;
};

export async function resolveHourlyChannelForTicker(
  ticker: string
): Promise<ResolveHourlyResult> {
  const res = await discordClient.resolveHourlyChannelForTicker({ ticker });
  return {
    economy: res.economy ?? "",
    hourlyChannelName: res.hourlyChannelName ?? "",
    webhookConfigured: res.webhookConfigured ?? false,
  };
}

export async function sendHourlyTestMessage(channelName: string): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.sendHourlyTestMessage({ channelName });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

// ---------------------------------------------------------------------------
// Daily Discord (same shape as hourly)
// ---------------------------------------------------------------------------

export async function getDailyDiscordConfig(): Promise<HourlyDiscordConfig> {
  const res = await discordClient.getDailyDiscordConfig({});
  return {
    enableIndustryRouting: res.enableIndustryRouting,
    logRoutingDecisions: res.logRoutingDecisions,
    channels: channelsOf(res.channels),
    configuredCount: res.configuredCount ?? 0,
    totalCount: res.totalCount ?? 0,
  };
}

export async function copyBaseToDaily(): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.copyBaseToDaily({});
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function updateDailyChannelWebhook(
  channelName: string,
  webhookUrl: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const hook = webhookToSend(webhookUrl, { required: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateDailyChannelWebhook({
    channelName,
    webhookUrl: hook.url ?? "",
  });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function resolveDailyChannelForTicker(
  ticker: string
): Promise<ResolveHourlyResult> {
  const res = await discordClient.resolveDailyChannelForTicker({ ticker });
  return {
    economy: res.economy ?? "",
    hourlyChannelName: res.hourlyChannelName ?? "",
    webhookConfigured: res.webhookConfigured ?? false,
  };
}

export async function sendDailyTestMessage(channelName: string): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.sendDailyTestMessage({ channelName });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

// ---------------------------------------------------------------------------
// Weekly Discord (same shape as hourly)
// ---------------------------------------------------------------------------

export async function getWeeklyDiscordConfig(): Promise<HourlyDiscordConfig> {
  const res = await discordClient.getWeeklyDiscordConfig({});
  return {
    enableIndustryRouting: res.enableIndustryRouting,
    logRoutingDecisions: res.logRoutingDecisions,
    channels: channelsOf(res.channels),
    configuredCount: res.configuredCount ?? 0,
    totalCount: res.totalCount ?? 0,
  };
}

export async function copyBaseToWeekly(): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.copyBaseToWeekly({});
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function updateWeeklyChannelWebhook(
  channelName: string,
  webhookUrl: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const hook = webhookToSend(webhookUrl, { required: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateWeeklyChannelWebhook({
    channelName,
    webhookUrl: hook.url ?? "",
  });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function resolveWeeklyChannelForTicker(
  ticker: string
): Promise<ResolveHourlyResult> {
  const res = await discordClient.resolveWeeklyChannelForTicker({ ticker });
  return {
    economy: res.economy ?? "",
    hourlyChannelName: res.hourlyChannelName ?? "",
    webhookConfigured: res.webhookConfigured ?? false,
  };
}

export async function sendWeeklyTestMessage(channelName: string): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.sendWeeklyTestMessage({ channelName });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

// ---------------------------------------------------------------------------
// Monthly Discord (same shape as hourly)
// ---------------------------------------------------------------------------

export async function getMonthlyDiscordConfig(): Promise<HourlyDiscordConfig> {
  const res = await discordClient.getMonthlyDiscordConfig({});
  return {
    enableIndustryRouting: res.enableIndustryRouting,
    logRoutingDecisions: res.logRoutingDecisions,
    channels: channelsOf(res.channels),
    configuredCount: res.configuredCount ?? 0,
    totalCount: res.totalCount ?? 0,
  };
}

export async function copyBaseToMonthly(): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.copyBaseToMonthly({});
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function updateMonthlyChannelWebhook(
  channelName: string,
  webhookUrl: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const hook = webhookToSend(webhookUrl, { required: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateMonthlyChannelWebhook({
    channelName,
    webhookUrl: hook.url ?? "",
  });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function resolveMonthlyChannelForTicker(
  ticker: string
): Promise<ResolveHourlyResult> {
  const res = await discordClient.resolveMonthlyChannelForTicker({ ticker });
  return {
    economy: res.economy ?? "",
    hourlyChannelName: res.hourlyChannelName ?? "",
    webhookConfigured: res.webhookConfigured ?? false,
  };
}

export async function sendMonthlyTestMessage(channelName: string): Promise<{
  success: boolean;
  errorMessage?: string;
}> {
  const res = await discordClient.sendMonthlyTestMessage({ channelName });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}
