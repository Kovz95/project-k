// Push notifications for the phone app (docs/phone-app-plan.md §5): signing a
// device up, its settings, a test send, removal. Devices are kept by viz
// (../push/store.ts), not the alert stack; the sender is ../push/watcher.ts.
//
// Written in viz, not ported from the Next UI. Callable through the bridge as
// POST /api/sa/push-actions/<fn> (./index.ts). A device is named by its push
// endpoint, which only that browser knows; endpoints and keys never go back
// to the client.
import { ensurePushWatcher, pushWatcherRunning } from "../push";
import { appUrl } from "../push/payload";
import { endpointProblem, keysProblem, sendPush, vapidKeys } from "../push/send";
import { pushStore, type PushDevice } from "../push/store";
import { isTimeZone } from "@shared/timeZonePref";

export type PushDeviceData = {
  id: string;
  name: string;
  /** null: every channel that isn't muted; else only these. */
  channels: string[] | null;
  systemAlerts: boolean;
  createdAt: string;
  lastSentAt: string | null;
  lastError: string | null;
  /** The device asking. */
  isThis: boolean;
};

export type PushStatusData = {
  /** The VAPID public key a browser subscribes with. */
  publicKey: string;
  /** The server is sending (false on a server that only stores sign-ups, like the Verify server). */
  sending: boolean;
  devices: PushDeviceData[];
};

export type PushTestResult = { ok: true } | { ok: false; error: string };

function toData(d: PushDevice, endpoint: string): PushDeviceData {
  return {
    id: d.id,
    name: d.name,
    channels: d.channels ? [...d.channels] : null,
    systemAlerts: d.systemAlerts,
    createdAt: d.createdAt,
    lastSentAt: d.lastSentAt,
    lastError: d.lastError,
    isThis: endpoint !== "" && d.endpoint === endpoint,
  };
}

function status(endpoint: string): PushStatusData {
  return {
    publicKey: vapidKeys().publicKey,
    sending: pushWatcherRunning(),
    devices: pushStore()
      .devices()
      .map((d) => toData(d, endpoint)),
  };
}

function cleanChannels(v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v) || v.length > 500 || !v.every((c) => typeof c === "string" && c.length > 0 && c.length <= 100)) {
    throw new Error("channels must be null or a list of channel ids");
  }
  return [...new Set(v as string[])];
}

const cleanName = (v: unknown): string => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : "This device");

/** The key to subscribe with, and the devices signed up (endpoint: the asking device's, to mark it). */
export async function getPushStatus(endpoint = ""): Promise<PushStatusData> {
  return status(typeof endpoint === "string" ? endpoint : "");
}

/** Signs a device up, or updates its subscription and settings if it's signed up already. */
export async function subscribePush(input: {
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  name?: string;
  channels?: string[] | null;
  systemAlerts?: boolean;
  /** The zone the device is in. */
  timeZone?: string;
}): Promise<PushStatusData> {
  const sub = input?.subscription;
  const problem = endpointProblem(sub?.endpoint) ?? keysProblem({ endpoint: sub?.endpoint, keys: sub?.keys });
  if (problem) throw new Error(problem);
  const store = pushStore();
  const prev = store.find(sub.endpoint);
  store.upsert({
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    name: input.name !== undefined ? cleanName(input.name) : (prev?.name ?? cleanName(undefined)),
    channels: input.channels !== undefined ? cleanChannels(input.channels) : (prev?.channels ?? null),
    systemAlerts: typeof input.systemAlerts === "boolean" ? input.systemAlerts : (prev?.systemAlerts ?? true),
    timeZone: isTimeZone(input.timeZone) ? input.timeZone : null,
  });
  ensurePushWatcher();
  return status(sub.endpoint);
}

/** Changes the asking device's settings, or records the zone it's in (viz/phone/push-time-zone.ts). */
export async function updatePushDevice(endpoint: string, change: { channels?: string[] | null; systemAlerts?: boolean; timeZone?: string }): Promise<PushStatusData> {
  const next: { channels?: string[] | null; systemAlerts?: boolean; timeZone?: string } = {};
  if (change && "channels" in change) next.channels = cleanChannels(change.channels);
  if (typeof change?.systemAlerts === "boolean") next.systemAlerts = change.systemAlerts;
  if (isTimeZone(change?.timeZone)) next.timeZone = change.timeZone;
  if (!pushStore().update(endpoint, next)) throw new Error("This device isn't signed up for notifications");
  return status(endpoint);
}

/** Removes a device (id), or the asking one (its endpoint). */
export async function removePushDevice(id: string, endpoint = ""): Promise<PushStatusData> {
  pushStore().remove(id);
  ensurePushWatcher();
  return status(endpoint);
}

/** Sends a test notification to the asking device. */
export async function sendTestPush(endpoint: string): Promise<PushTestResult> {
  const store = pushStore();
  const device = store.find(endpoint);
  if (!device) return { ok: false, error: "This device isn't signed up for notifications" };
  const now = Date.now();
  const res = await sendPush(device, {
    title: "Stock Alerts",
    body: "Test notification: triggered alerts will arrive like this.",
    url: appUrl("/inbox"),
    tag: `test-${now}`,
    timestamp: now,
  });
  if (res.ok) {
    store.recordResult(device.id, null);
    return { ok: true };
  }
  if (res.gone) {
    store.remove(device.id);
    ensurePushWatcher();
    return { ok: false, error: `The subscription has ended (${res.error}). Turn notifications on again.` };
  }
  store.recordResult(device.id, res.error);
  return { ok: false, error: res.error };
}
