// Ported from stockalert/apps/ui/web/actions/discord-ticker-actions.ts (the Next UI, deleted in P8 Step 5).
import { discordClient } from "../channel";
import { webhookToSend, withoutWebhook } from "../discordView";

// The channel's webhook stays on the server (../discordView.ts): the page sees only `webhookSet`.
export type TickerDiscordChannel = {
  name: string;
  channelName: string;
  description: string;
  webhookSet: boolean;
  tickers: string[];
  enabled: boolean;
  createdAt: string | null;
  timeframes: string[];
  pairs: string[];
};

export type MutationResult = {
  success: boolean;
  errorMessage?: string;
  channel?: TickerDiscordChannel;
};

function toTickerChannel(proto: {
  name: string;
  channelName: string;
  description: string;
  webhookUrl: string;
  tickers: string[];
  enabled: boolean;
  createdAt?: Date | undefined;
  timeframes: string[];
  pairs: string[];
}): TickerDiscordChannel {
  return withoutWebhook({
    name: proto.name,
    channelName: proto.channelName,
    description: proto.description,
    webhookUrl: proto.webhookUrl,
    tickers: proto.tickers ?? [],
    enabled: proto.enabled,
    createdAt: proto.createdAt ? proto.createdAt.toISOString() : null,
    timeframes: proto.timeframes ?? [],
    pairs: proto.pairs ?? [],
  });
}

export async function listTickerDiscordChannels(): Promise<TickerDiscordChannel[]> {
  const res = await discordClient.listTickerDiscordChannels({});
  return (res.channels ?? []).map(toTickerChannel);
}

export async function createTickerDiscordChannel(input: {
  name: string;
  webhookUrl: string;
  description: string;
  tickers: string[];
  enabled: boolean;
  timeframes: string[];
  pairs: string[];
}): Promise<MutationResult> {
  const hook = webhookToSend(input.webhookUrl);
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.createTickerDiscordChannel({ ...input, webhookUrl: hook.url ?? "" });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
    channel: res.channel ? toTickerChannel(res.channel) : undefined,
  };
}

export async function updateTickerDiscordChannel(
  name: string,
  patch: {
    webhookUrl?: string;
    description?: string;
    tickers?: string[];
    enabled?: boolean;
    timeframes?: string[];
    pairs?: string[];
  }
): Promise<MutationResult> {
  // The *Set flags tell the server which repeated fields to apply. Omitting a
  // field leaves it unchanged; passing it replaces that list wholesale. A blank
  // webhook leaves the stored one: the page doesn't know it.
  const hook = webhookToSend(patch.webhookUrl, { keep: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateTickerDiscordChannel({
    name,
    webhookUrl: hook.url,
    description: patch.description,
    tickers: patch.tickers ?? [],
    tickersSet: patch.tickers !== undefined,
    enabled: patch.enabled,
    timeframes: patch.timeframes ?? [],
    timeframesSet: patch.timeframes !== undefined,
    pairs: patch.pairs ?? [],
    pairsSet: patch.pairs !== undefined,
  });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
    channel: res.channel ? toTickerChannel(res.channel) : undefined,
  };
}

export async function deleteTickerDiscordChannel(
  name: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const res = await discordClient.deleteTickerDiscordChannel({ name });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function sendTickerDiscordChannelTestMessage(
  name: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const res = await discordClient.sendTickerDiscordChannelTestMessage({ name });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}
