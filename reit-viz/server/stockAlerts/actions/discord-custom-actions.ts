// Ported from stockalert/apps/ui/web/actions/discord-custom-actions.ts (the Next UI, deleted in P8 Step 5).
import { discordClient } from "../channel";
import { webhookToSend, withoutWebhook } from "../discordView";

// The channel's webhook stays on the server (../discordView.ts): the page sees only `webhookSet`.
export type CustomDiscordChannel = {
  name: string;
  channelName: string;
  description: string;
  webhookSet: boolean;
  condition: string;
  enabled: boolean;
  createdAt: string | null;
};

export type MutationResult = {
  success: boolean;
  errorMessage?: string;
  channel?: CustomDiscordChannel;
};

function toCustomChannel(proto: {
  name: string;
  channelName: string;
  description: string;
  webhookUrl: string;
  condition: string;
  enabled: boolean;
  createdAt?: Date | undefined;
}): CustomDiscordChannel {
  return withoutWebhook({
    name: proto.name,
    channelName: proto.channelName,
    description: proto.description,
    webhookUrl: proto.webhookUrl,
    condition: proto.condition,
    enabled: proto.enabled,
    createdAt: proto.createdAt ? proto.createdAt.toISOString() : null,
  });
}

export async function listCustomDiscordChannels(): Promise<CustomDiscordChannel[]> {
  const res = await discordClient.listCustomDiscordChannels({});
  return (res.channels ?? []).map(toCustomChannel);
}

export async function createCustomDiscordChannel(input: {
  name: string;
  webhookUrl: string;
  description: string;
  condition: string;
  enabled: boolean;
}): Promise<MutationResult> {
  const hook = webhookToSend(input.webhookUrl);
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.createCustomDiscordChannel({ ...input, webhookUrl: hook.url ?? "" });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
    channel: res.channel ? toCustomChannel(res.channel) : undefined,
  };
}

export async function updateCustomDiscordChannel(
  name: string,
  patch: {
    webhookUrl?: string;
    description?: string;
    condition?: string;
    enabled?: boolean;
  }
): Promise<MutationResult> {
  // A blank webhook leaves the stored one: the page doesn't know it.
  const hook = webhookToSend(patch.webhookUrl, { keep: true });
  if ("error" in hook) return { success: false, errorMessage: hook.error };
  const res = await discordClient.updateCustomDiscordChannel({ name, ...patch, webhookUrl: hook.url });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
    channel: res.channel ? toCustomChannel(res.channel) : undefined,
  };
}

export async function deleteCustomDiscordChannel(
  name: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const res = await discordClient.deleteCustomDiscordChannel({ name });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}

export async function sendCustomDiscordChannelTestMessage(
  name: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const res = await discordClient.sendCustomDiscordChannelTestMessage({ name });
  return {
    success: res.success,
    errorMessage: res.errorMessage || undefined,
  };
}
