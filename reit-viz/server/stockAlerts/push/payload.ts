// What each device is sent (docs/phone-app-plan.md §5): the alerts it wants,
// by the in-app ping's rules (client lib/inbox-ping.ts) plus its own channel
// list, and the notification for them. /sw.js reads this payload.
import type { InboxChannelsData, InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { pingWorthy, pushText } from "@/stock-alerts/lib/inbox-ping";
import { inboxBadgeCount } from "@/stock-alerts/lib/inbox-badge";
import type { PushDevice } from "./store";
import type { TimeView } from "@/lib/timeFormat";

export type PushPayload = {
  title: string;
  body: string;
  /** Where tapping it opens the app. */
  url: string;
  /** Notifications with the same tag replace each other: one per alert or batch. */
  tag: string;
  /** The unread count for the app icon; absent when the channel list couldn't be read. */
  badge?: number;
  timestamp: number;
};

/**
 * Does this device want n? First the in-app rules (no routine worker status,
 * nothing only in muted channels). Then: failed and skipped jobs follow the
 * device's systemAlerts switch; alerts follow its channel list (null = every
 * channel).
 */
export function deviceWants(
  device: Pick<PushDevice, "channels" | "systemAlerts">,
  n: InboxNotificationData,
  channels: InboxChannelsData | undefined,
): boolean {
  if (!pingWorthy(n, channels)) return false;
  if (n.system) return device.systemAlerts;
  if (device.channels === null) return true;
  return n.channelIds.some((id) => device.channels!.includes(id));
}

/** The phone app's address for a section href ("/inbox?channel=x"). */
export function appUrl(href: string): string {
  const [path, query = ""] = href.split("?");
  const q = new URLSearchParams(query);
  q.set("app", "alerts");
  return `/?${q.toString()}#/stock-alerts${path === "/" ? "" : path}`;
}

/** `view`: the zone and clock to write times in (shared/timeZonePref.ts viewForDevice); without one they stay as stored, New York 12-hour. */
export function buildPayload(batch: InboxNotificationData[], channels: InboxChannelsData | undefined, now = Date.now(), view?: TimeView): PushPayload {
  const { title, body, href } = pushText(batch, view);
  const newest = batch.reduce((m, n) => Math.max(m, n.createdAt ? Date.parse(n.createdAt) || 0 : 0), 0);
  return {
    title,
    body,
    url: appUrl(href),
    tag: batch.length === 1 ? `inbox-${batch[0].id}` : `inbox-${batch[0].id}+${batch.length}`,
    ...(channels ? { badge: inboxBadgeCount(channels) } : {}),
    timestamp: newest || now,
  };
}
