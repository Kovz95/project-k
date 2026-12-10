// The phones (and browsers) signed up for Stock Alerts push notifications
// (docs/phone-app-plan.md §5), and the last inbox id the sender handled, in
// data/push-devices.json (VIZ_PUSH_DIR overrides the folder, for tests). On
// prod that's /opt/reit-viz/data, which the deploy backs up. Written whole,
// through a temp file, on every change.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type PushKeys = { p256dh: string; auth: string };

export type PushDevice = {
  id: string;
  /** The push service's address for this device (a capability URL). */
  endpoint: string;
  keys: PushKeys;
  /** "iPhone", "Mac · Chrome"…: from the device's user agent at sign-up. */
  name: string;
  /** null: every channel that isn't muted (the in-app ping's rule); else only these channel ids. */
  channels: string[] | null;
  /** Failed and skipped jobs (worker status at warning or error), as in-app. */
  systemAlerts: boolean;
  /** The zone the device was in when the app was last opened; null until it says (docs/time-zone-plan.md §13). */
  timeZone: string | null;
  createdAt: string;
  lastSentAt: string | null;
  /** The last send's error ("403 BadJwtToken"…); null after a success. */
  lastError: string | null;
};

type PushFile = { version: 1; lastId: number; devices: PushDevice[] };

export const pushDir = (): string => process.env.VIZ_PUSH_DIR || path.join(process.cwd(), "data");

const empty = (): PushFile => ({ version: 1, lastId: 0, devices: [] });

export class PushStore {
  private cache: PushFile | null = null;
  constructor(readonly file: string = path.join(pushDir(), "push-devices.json")) {}

  private load(): PushFile {
    if (this.cache) return this.cache;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.cache = {
        version: 1,
        lastId: Number.isSafeInteger(raw?.lastId) && raw.lastId > 0 ? raw.lastId : 0,
        devices: Array.isArray(raw?.devices) ? raw.devices.filter(isDevice).map((d: PushDevice) => ({ ...d, timeZone: d.timeZone ?? null })) : [],
      };
    } catch {
      this.cache = empty();
    }
    return this.cache;
  }

  private save(): void {
    const data = this.load();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  devices(): PushDevice[] {
    return this.load().devices.map((d) => ({ ...d }));
  }

  find(endpoint: string): PushDevice | undefined {
    const d = this.load().devices.find((x) => x.endpoint === endpoint);
    return d ? { ...d } : undefined;
  }

  lastId(): number {
    return this.load().lastId;
  }

  setLastId(id: number): void {
    const data = this.load();
    if (!Number.isSafeInteger(id) || id <= data.lastId) return;
    data.lastId = id;
    this.save();
  }

  /** Adds a device, or updates the one with this endpoint (keeping its id and history). */
  upsert(input: { endpoint: string; keys: PushKeys; name: string; channels: string[] | null; systemAlerts: boolean; timeZone?: string | null }, now = new Date()): PushDevice {
    const data = this.load();
    const at = data.devices.findIndex((d) => d.endpoint === input.endpoint);
    const prev = at >= 0 ? data.devices[at] : undefined;
    const device: PushDevice = {
      id: prev?.id ?? crypto.randomUUID(),
      endpoint: input.endpoint,
      keys: { p256dh: input.keys.p256dh, auth: input.keys.auth },
      name: input.name,
      channels: input.channels,
      systemAlerts: input.systemAlerts,
      timeZone: input.timeZone ?? prev?.timeZone ?? null,
      createdAt: prev?.createdAt ?? now.toISOString(),
      lastSentAt: prev?.lastSentAt ?? null,
      lastError: prev?.lastError ?? null,
    };
    if (at >= 0) data.devices[at] = device;
    else data.devices.push(device);
    this.save();
    return { ...device };
  }

  /** Changes a device's settings; undefined if there's none with this endpoint. */
  update(endpoint: string, change: { channels?: string[] | null; systemAlerts?: boolean; name?: string; timeZone?: string }): PushDevice | undefined {
    const d = this.load().devices.find((x) => x.endpoint === endpoint);
    if (!d) return undefined;
    if (change.channels !== undefined) d.channels = change.channels;
    if (change.systemAlerts !== undefined) d.systemAlerts = change.systemAlerts;
    if (change.name !== undefined) d.name = change.name;
    if (change.timeZone !== undefined) d.timeZone = change.timeZone;
    this.save();
    return { ...d };
  }

  /** Removes the device with this id or endpoint. True if there was one. */
  remove(idOrEndpoint: string): boolean {
    const data = this.load();
    const before = data.devices.length;
    data.devices = data.devices.filter((d) => d.id !== idOrEndpoint && d.endpoint !== idOrEndpoint);
    if (data.devices.length === before) return false;
    this.save();
    return true;
  }

  /** A send's outcome, on the device it went to. */
  recordResult(id: string, error: string | null, now = new Date()): void {
    const d = this.load().devices.find((x) => x.id === id);
    if (!d) return;
    if (error) d.lastError = error;
    else {
      d.lastSentAt = now.toISOString();
      d.lastError = null;
    }
    this.save();
  }
}

function isDevice(d: unknown): d is PushDevice {
  const x = d as PushDevice;
  return (
    !!x &&
    typeof x.id === "string" &&
    typeof x.endpoint === "string" &&
    typeof x.keys?.p256dh === "string" &&
    typeof x.keys?.auth === "string" &&
    (x.channels === null || (Array.isArray(x.channels) && x.channels.every((c) => typeof c === "string")))
  );
}

let shared: PushStore | null = null;
/** The server's store (data/push-devices.json). */
export function pushStore(): PushStore {
  shared ??= new PushStore();
  return shared;
}
