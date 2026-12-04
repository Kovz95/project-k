// Mounted once for the whole of viz (App.tsx, lazily): the inbox live
// provider, which holds one EventSource on /api/sa/inbox/stream per tab,
// adds alerts to the cached feeds, refreshes unread counts, shows toasts
// (plus desktop notifications and sound when turned on in the Inbox's
// Notifications menu) and puts the unread count in the tab title; and the
// sonner Toaster the Stock Alerts pages use. Both share the section's query
// client. (reit-viz/docs/stock-alerts-merge-plan.md §3) It also joins the
// Inbox pop-out's channel: presence (quiet here while one is open), refetch on
// changes made in another window, and the pop-out's links, which open here
// (docs/inbox-popout-plan.md).
import { useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { InboxLiveProvider } from "@/stock-alerts/components/inbox/inbox-live-provider";
import { useResolvedTheme } from "@/lib/theme";
import { connectInboxBus, connectMainWindow } from "@/stock-alerts/viz/inbox-window";
import { stockAlertsQueryClient } from "./queryClient";

export default function StockAlertsLive() {
  const theme = useResolvedTheme();
  useEffect(() => {
    const offBus = connectInboxBus(stockAlertsQueryClient);
    const offLinks = connectMainWindow();
    return () => {
      offBus();
      offLinks();
    };
  }, []);
  return (
    <QueryClientProvider client={stockAlertsQueryClient}>
      <InboxLiveProvider />
      {/* Clear of viz's 24 px status bar. */}
      <Toaster theme={theme} position="bottom-right" offset={{ bottom: 40 }} closeButton />
    </QueryClientProvider>
  );
}
