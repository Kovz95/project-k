// The inbox unread count (unmuted channels) on viz's top-nav "Stock Alerts"
// entry; the same badge as the section sidebar's Inbox entry.
import { QueryClientProvider } from "@tanstack/react-query";
import { InboxNavBadge } from "@/stock-alerts/components/inbox/inbox-nav-badge";
import { stockAlertsQueryClient } from "./queryClient";

export default function StockAlertsNavBadge() {
  return (
    <QueryClientProvider client={stockAlertsQueryClient}>
      <InboxNavBadge />
    </QueryClientProvider>
  );
}
