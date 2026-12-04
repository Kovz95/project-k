// Ported from stockalert/apps/ui/web/lib/hooks/useDiscord.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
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
  type HourlyDiscordConfig,
  type ResolveHourlyResult,
} from "@/stock-alerts/actions/discord-hourly-actions";

/**
 * The four Discord timeframes share one config shape and one set of RPCs — only
 * the concrete action differs. These parameterized hooks dispatch by timeframe,
 * so the (formerly four identical) config pages collapse into one.
 */
export type DiscordTimeframe = "hourly" | "daily" | "weekly" | "monthly";

export const DISCORD_KEYS: Record<DiscordTimeframe, readonly string[]> = {
  hourly: ["discord", "hourly"],
  daily: ["discord", "daily"],
  weekly: ["discord", "weekly"],
  monthly: ["discord", "monthly"],
};

type CopyResult = { success: boolean; errorMessage?: string | null };

const CONFIG_FN: Record<DiscordTimeframe, () => Promise<HourlyDiscordConfig>> = {
  hourly: getHourlyDiscordConfig,
  daily: getDailyDiscordConfig,
  weekly: getWeeklyDiscordConfig,
  monthly: getMonthlyDiscordConfig,
};

const UPDATE_FN: Record<DiscordTimeframe, typeof updateHourlyChannelWebhook> = {
  hourly: updateHourlyChannelWebhook,
  daily: updateDailyChannelWebhook,
  weekly: updateWeeklyChannelWebhook,
  monthly: updateMonthlyChannelWebhook,
};

const RESOLVE_FN: Record<DiscordTimeframe, (ticker: string) => Promise<ResolveHourlyResult>> = {
  hourly: resolveHourlyChannelForTicker,
  daily: resolveDailyChannelForTicker,
  weekly: resolveWeeklyChannelForTicker,
  monthly: resolveMonthlyChannelForTicker,
};

const SENDTEST_FN: Record<DiscordTimeframe, typeof sendHourlyTestMessage> = {
  hourly: sendHourlyTestMessage,
  daily: sendDailyTestMessage,
  weekly: sendWeeklyTestMessage,
  monthly: sendMonthlyTestMessage,
};

// Copy source is asymmetric by design: hourly seeds from the daily config; the
// rest seed from the base mapping.
const COPY_FN: Record<DiscordTimeframe, () => Promise<CopyResult>> = {
  hourly: copyDailyToHourly,
  daily: copyBaseToDaily,
  weekly: copyBaseToWeekly,
  monthly: copyBaseToMonthly,
};

export function useDiscordConfig(tf: DiscordTimeframe) {
  return useQuery({
    queryKey: DISCORD_KEYS[tf],
    queryFn: () => CONFIG_FN[tf](),
  });
}

export function useUpdateChannelWebhook(tf: DiscordTimeframe) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelName, webhookUrl }: { channelName: string; webhookUrl: string }) =>
      UPDATE_FN[tf](channelName, webhookUrl),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DISCORD_KEYS[tf] }),
  });
}

export function useResolveChannelForTicker(tf: DiscordTimeframe) {
  return useMutation({
    mutationFn: (ticker: string) => RESOLVE_FN[tf](ticker),
  });
}

export function useSendTestMessage(tf: DiscordTimeframe) {
  return useMutation({
    mutationFn: (channelName: string) => SENDTEST_FN[tf](channelName),
  });
}

export function useCopyWebhooks(tf: DiscordTimeframe) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => COPY_FN[tf](),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DISCORD_KEYS[tf] }),
  });
}

export type { HourlyDiscordConfig, ResolveHourlyResult };
