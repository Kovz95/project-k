// The push sender (docs/phone-app-plan.md §5): while any device is signed up,
// one InboxService StreamNotifications call for the whole server, resumed
// from the last id it handled (kept in the devices file, so alerts stored
// during a restart still go out). Alerts arriving together (a scheduler run
// stores its batch at once) wait BATCH_MS and go out as one notification per
// device.
//
// After an outage nothing floods the phone: a stream too far behind
// (resync) skips ahead, and an alert older than MAX_AGE_MS isn't pushed (it's
// in the Inbox).
import type { InboxChannelsData, InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { toInboxNotificationData } from "@/stock-alerts/lib/inbox-convert";
import { viewForDevice } from "@shared/timeZonePref";
import type { StreamNotificationsRequest, StreamNotificationsResponse } from "../gen/inbox/v1/inbox";
import { buildPayload, deviceWants, type PushPayload } from "./payload";
import type { SendResult, PushTarget } from "./send";
import type { PushStore } from "./store";

export type PushWatcherDeps = {
  store: PushStore;
  stream: (req: StreamNotificationsRequest, opts: { signal: AbortSignal }) => AsyncIterable<StreamNotificationsResponse>;
  listChannels: () => Promise<InboxChannelsData>;
  send: (target: PushTarget, payload: PushPayload) => Promise<SendResult>;
  /** The app's saved time zone choice ("auto" or a zone), read before each send. */
  timeZonePref?: () => unknown;
  /** The app's saved clock ("12h" or "24h"), read before each send. */
  clockPref?: () => unknown;
  log?: (msg: string) => void;
  batchMs?: number;
  maxAgeMs?: number;
  retryMinMs?: number;
  retryMaxMs?: number;
  now?: () => number;
};

export const BATCH_MS = 2_000;
export const MAX_AGE_MS = 15 * 60 * 1000;

export class PushWatcher {
  private running = false;
  private abort: AbortController | null = null;
  private wake: (() => void) | null = null;
  private pending: InboxNotificationData[] = [];
  private pendingMax = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> = Promise.resolve();
  /** Resolves when the stream loop has ended (tests). */
  done: Promise<void> = Promise.resolve();

  constructor(private deps: PushWatcherDeps) {}

  private get log() {
    return this.deps.log ?? ((m: string) => console.log(`[push] ${m}`));
  }
  private now() {
    return (this.deps.now ?? Date.now)();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Starts the stream if a device is signed up, stops it if none is. */
  ensure(): void {
    const any = this.deps.store.devices().length > 0;
    if (any && !this.running) {
      this.running = true;
      this.done = this.loop();
    } else if (!any && this.running) {
      this.stop();
    }
  }

  stop(): void {
    this.running = false;
    this.abort?.abort();
    this.wake?.();
  }

  /** Sends whatever is waiting now (tests; and stop). */
  async flushNow(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.queueFlush();
    }
    await this.flushing;
  }

  private async loop(): Promise<void> {
    const min = this.deps.retryMinMs ?? 2_000;
    const max = this.deps.retryMaxMs ?? 60_000;
    let delay = min;
    this.log(`watching for new alerts (from id ${this.deps.store.lastId() || "now"})`);
    while (this.running) {
      const abort = new AbortController();
      this.abort = abort;
      try {
        const afterId = this.deps.store.lastId();
        for await (const ev of this.deps.stream({ afterId }, { signal: abort.signal })) {
          delay = min;
          if (ev.notification) this.onNotification(toInboxNotificationData(ev.notification));
          else if (ev.heartbeat) this.onHeartbeat(Number(ev.heartbeat.latestId), ev.heartbeat.resync);
        }
      } catch (e) {
        if (!abort.signal.aborted) this.log(`stream: ${e instanceof Error ? e.message : String(e)}; retrying in ${Math.round(delay / 1000)} s`);
      }
      if (!this.running) break;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, delay);
        this.wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
      this.wake = null;
      delay = Math.min(delay * 2, max);
    }
    await this.flushNow();
    this.log("stopped (no devices signed up)");
  }

  private onNotification(n: InboxNotificationData): void {
    if (n.id <= Math.max(this.deps.store.lastId(), this.pendingMax)) return;
    this.pending.push(n);
    this.pendingMax = n.id;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.queueFlush();
    }, this.deps.batchMs ?? BATCH_MS);
  }

  private onHeartbeat(latestId: number, resync: boolean): void {
    if (resync) this.log(`too far behind to replay: skipping to id ${latestId}`);
    // Caught up: with nothing waiting, this is the position (a resync skips
    // ahead; what's waiting still goes out and moves it itself).
    if (this.pending.length === 0 && !this.timer) this.deps.store.setLastId(latestId);
  }

  private timeZonePref(): unknown {
    try {
      return this.deps.timeZonePref?.();
    } catch (e) {
      this.log(`time zone setting unavailable (${e instanceof Error ? e.message : e}): using each device's own`);
      return undefined;
    }
  }

  private clockPref(): unknown {
    try {
      return this.deps.clockPref?.();
    } catch (e) {
      this.log(`clock setting unavailable (${e instanceof Error ? e.message : e}): using 12-hour`);
      return undefined;
    }
  }

  private queueFlush(): void {
    const batch = this.pending;
    const maxId = this.pendingMax;
    this.pending = [];
    this.flushing = this.flushing.then(() => this.flush(batch, maxId)).catch((e) => this.log(`send failed: ${e?.message ?? e}`));
  }

  private async flush(batch: InboxNotificationData[], maxId: number): Promise<void> {
    const now = this.now();
    const maxAge = this.deps.maxAgeMs ?? MAX_AGE_MS;
    const fresh = batch.filter((n) => !n.createdAt || now - Date.parse(n.createdAt) <= maxAge);
    if (fresh.length < batch.length) this.log(`skipped ${batch.length - fresh.length} alert(s) older than ${Math.round(maxAge / 60000)} min`);
    const devices = this.deps.store.devices();
    if (fresh.length > 0 && devices.length > 0) {
      let channels: InboxChannelsData | undefined;
      try {
        channels = await this.deps.listChannels();
      } catch (e) {
        this.log(`channel list unavailable (${e instanceof Error ? e.message : e}): sending without mute rules or badge`);
      }
      const pref = this.timeZonePref(), clock = this.clockPref();
      await Promise.all(
        devices.map(async (device) => {
          const wanted = fresh.filter((n) => deviceWants(device, n, channels));
          if (wanted.length === 0) return;
          const res = await this.deps.send(device, buildPayload(wanted, channels, now, viewForDevice(pref, clock, device.timeZone)));
          if (res.ok) {
            this.deps.store.recordResult(device.id, null);
          } else if (res.gone) {
            this.deps.store.remove(device.id);
            this.log(`${device.name}: subscription ended (${res.error}); removed`);
          } else {
            this.deps.store.recordResult(device.id, res.error);
            this.log(`${device.name}: ${res.error}`);
          }
        }),
      );
      this.ensure(); // the last device may have gone
    }
    this.deps.store.setLastId(maxId);
  }
}
