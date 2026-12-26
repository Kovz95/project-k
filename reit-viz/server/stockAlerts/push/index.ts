// The server's push sender (docs/phone-app-plan.md §5). server/index.ts calls
// startPushWatcher() once at boot; the Verify server (vite.verify.config.mts)
// doesn't, so it stores sign-ups without sending. push-actions calls
// ensurePushWatcher() after each sign-up or removal.
import { inboxClient } from "../channel";
import { listInboxChannels } from "../actions/inbox-actions";
import { sendPush } from "./send";
import { pushStore } from "./store";
import { PushWatcher } from "./watcher";

let watcher: PushWatcher | null = null;

/** `timeZonePref` and `clockPref` read the app's saved time zone and clock choices, for the times in a notification. */
export function startPushWatcher(timeZonePref?: () => unknown, clockPref?: () => unknown): PushWatcher {
  watcher ??= new PushWatcher({
    store: pushStore(),
    stream: (req, opts) => inboxClient.streamNotifications(req, opts),
    listChannels: listInboxChannels,
    send: (target, payload) => sendPush(target, payload),
    timeZonePref,
    clockPref,
  });
  watcher.ensure();
  return watcher;
}

/** Starts or stops the sender after the device list changed (no-op where it isn't started). */
export function ensurePushWatcher(): void {
  watcher?.ensure();
}

export function pushWatcherRunning(): boolean {
  return watcher?.isRunning ?? false;
}
