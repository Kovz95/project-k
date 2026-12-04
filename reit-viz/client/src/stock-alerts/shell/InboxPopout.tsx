// The Inbox pop-out window (docs/inbox-popout-plan.md §4): App.tsx renders
// this instead of viz when lib/popout says so. Only the Inbox page, its live
// provider and sonner's toaster: no nav bar, status bar, workspace autosave
// or viz shortcuts. Links that leave the Inbox open in the viz window it came
// from (lib/nav.tsx → ../viz/main-window.ts).
import { lazy, Suspense, useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Router, Switch } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { Toaster } from "sonner";
import { Loader2 } from "lucide-react";
import { InboxLiveProvider } from "@/stock-alerts/components/inbox/inbox-live-provider";
import { connectInboxBus, rememberPopoutGeometry } from "@/stock-alerts/viz/inbox-window";
import { useResolvedTheme } from "@/lib/theme";
import { stockAlertsQueryClient } from "./queryClient";

const InboxPage = lazy(() => import("@/stock-alerts/app/inbox/page"));

const loading = (
  <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
    <Loader2 className="h-3.5 w-3.5 animate-spin" />
    Loading…
  </div>
);

export default function InboxPopout() {
  const theme = useResolvedTheme();
  useEffect(() => {
    // The live provider puts the unread count in front: "(3) Inbox · Stock Alerts".
    document.title = "Inbox · Stock Alerts";
    const offBus = connectInboxBus(stockAlertsQueryClient);
    const offGeometry = rememberPopoutGeometry();
    return () => {
      offBus();
      offGeometry();
    };
  }, []);

  return (
    <QueryClientProvider client={stockAlertsQueryClient}>
      <Router hook={useHashLocation}>
        <div className="h-screen overflow-y-auto" data-testid="inbox-popout-window">
          <Suspense fallback={loading}>
            {/* Nested like the section (base /stock-alerts), so the Inbox's links
                resolve as they do there. Any other address: the pop-out only
                shows the Inbox. */}
            <Switch>
              <Route path="/stock-alerts" nest>
                <Switch>
                  <Route path="/inbox" component={InboxPage} />
                  <Route>
                    <Redirect to="/inbox" replace />
                  </Route>
                </Switch>
              </Route>
              <Route>
                <Redirect to="/stock-alerts/inbox" replace />
              </Route>
            </Switch>
          </Suspense>
        </div>
      </Router>
      <InboxLiveProvider />
      <Toaster theme={theme} position="bottom-right" closeButton />
    </QueryClientProvider>
  );
}
