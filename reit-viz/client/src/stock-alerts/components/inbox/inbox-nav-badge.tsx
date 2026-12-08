// Ported from stockalert/apps/ui/web/components/inbox/inbox-nav-badge.tsx (the Next UI, deleted in P8 Step 5).
import { SidebarMenuBadge } from "@/stock-alerts/components/ui/sidebar";
import { useInboxChannels } from "@/stock-alerts/lib/hooks/useInbox";
import { inboxBadgeCount } from "@/stock-alerts/lib/inbox-badge";

// The sidebar's unread count (lib/inbox-badge.ts, shared with the phone app's
// icon badge and push notifications).
export { inboxBadgeCount };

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
