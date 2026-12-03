// Ported from stockalert/apps/ui/web/components/inbox/inbox-nav-badge.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { SidebarMenuBadge } from "@/stock-alerts/components/ui/sidebar";
import { useInboxChannels } from "@/stock-alerts/lib/hooks/useInbox";
import type { InboxChannelsData } from "@/stock-alerts/actions/inbox-actions";

/**
 * The sidebar's unread count: unread alerts across channels that aren't
 * muted. Before any channel exists it counts All alerts instead, so new
 * alerts still show up.
 */
export function inboxBadgeCount(data: InboxChannelsData | undefined): number {
  if (!data) return 0;
  if (data.channels.length === 0) return data.allUnreadCount;
  return data.channels.reduce((sum, c) => sum + (c.muted ? 0 : c.unreadCount), 0);
}

export function InboxNavBadge() {
  const { data } = useInboxChannels();
  const count = inboxBadgeCount(data);
  if (count <= 0) return null;
  return (
    <SidebarMenuBadge className="bg-primary text-primary-foreground" aria-label={`${count} unread`}>
      {count > 99 ? "99+" : count}
    </SidebarMenuBadge>
  );
}
