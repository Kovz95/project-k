// The Inbox's unread number: the sidebar badge, the tab title, the phone
// app's icon badge and the badge a push notification sets
// (server/stockAlerts/push/). Plain code, so the server imports it too.
import type { InboxChannelsData } from "@/stock-alerts/actions/inbox-actions";

/**
 * Unread alerts across channels that aren't muted. Before any channel exists
 * it counts All alerts instead, so new alerts still show up.
 */
export function inboxBadgeCount(data: InboxChannelsData | undefined): number {
  if (!data) return 0;
  if (data.channels.length === 0) return data.allUnreadCount;
  return data.channels.reduce((sum, c) => sum + (c.muted ? 0 : c.unreadCount), 0);
}
