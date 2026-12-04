// Discord on/off: whether triggered alerts and job status messages go to
// Discord at all (DiscordConfigService.Get/SetDiscordDelivery; the worker reads
// the same switches before each send, stockalert/discord/delivery.go). The
// in-app inbox stores every alert either way.
//
// viz-owned: written here, not ported from the Next UI (which P8 deletes), so
// scripts/stock-alerts-port.mjs leaves this folder alone. Callable through the
// bridge as POST /api/sa/discord-delivery-actions/<fn> (./index.ts).
import { discordClient } from "../channel";
import type { DiscordDelivery } from "../gen/discord/v1/discord";

export type DiscordDeliveryData = {
  /** Triggered alerts go to Discord. */
  alertsEnabled: boolean;
  /** Job status messages (run started, complete, failed…) go to Discord. */
  statusEnabled: boolean;
  /** DISCORD_SEND_ENABLED on the server: false means nothing is sent, whatever the switches say. */
  serverSendEnabled: boolean;
  /** When the switches were last saved; null before the first change. */
  updatedAt: string | null;
};

function toData(d: DiscordDelivery): DiscordDeliveryData {
  return {
    alertsEnabled: d.alertsEnabled,
    statusEnabled: d.statusEnabled,
    serverSendEnabled: d.serverSendEnabled,
    updatedAt: d.updatedAt ? d.updatedAt.toISOString() : null,
  };
}

export async function getDiscordDelivery(): Promise<DiscordDeliveryData> {
  return toData(await discordClient.getDiscordDelivery({}));
}

/** Changes the switches given; the other keeps its value. */
export async function setDiscordDelivery(change: { alertsEnabled?: boolean; statusEnabled?: boolean }): Promise<DiscordDeliveryData> {
  const req: { alertsEnabled?: boolean; statusEnabled?: boolean } = {};
  if (typeof change?.alertsEnabled === "boolean") req.alertsEnabled = change.alertsEnabled;
  if (typeof change?.statusEnabled === "boolean") req.statusEnabled = change.statusEnabled;
  if (Object.keys(req).length === 0) throw new Error("Nothing to change");
  return toData(await discordClient.setDiscordDelivery(req));
}
