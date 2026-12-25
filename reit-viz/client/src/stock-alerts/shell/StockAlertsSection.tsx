// The Stock Alerts section (#/stock-alerts/...): the alert app's pages inside
// viz, with their own sidebar and query client (toasts and the inbox live
// provider are app-wide: ./StockAlertsLive). Mounted by App.tsx with
// <Route path="/stock-alerts" nest>, so paths below are the alert app's own.
// Plan: reit-viz/docs/stock-alerts-merge-plan.md §3.
import { lazy, Suspense, useEffect, useRef, type ComponentType } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import { Route, Switch, useLocation } from "wouter";
import { ExternalLink, Loader2 } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { InboxNavBadge } from "@/stock-alerts/components/inbox/inbox-nav-badge";
import { DiscordDeliveryBar, DiscordOffNote } from "@/stock-alerts/viz/discord-delivery/DiscordDelivery";
import { cn } from "@/lib/utils";
import { OLD_SITE, SECTION_GROUPS } from "./pages";
import { stockAlertsQueryClient } from "./queryClient";
import { AlertHealthRedirect, AlertHistoryRedirect, DISCORD_TIMEFRAME_REDIRECTS, PortfoliosRedirect } from "./redirects";

// The Discord custom and ticker stores read through jotai-tanstack-query's
// atomWithQuery, whose client comes from `queryClientAtom` (its own
// QueryClient by default, which the pages' mutations would never invalidate).
// The alert app binds it with <QueryClientAtomProvider>; that makes a new jotai
// store per mount, which here would reset the pages' state each time the
// section is left. So the section's client goes into the default store, which
// the alert atoms already use, before any page renders.
getDefaultStore().set(queryClientAtom, stockAlertsQueryClient);

// One entry per `ported: true` page in ./pages (the alert app's path → its page).
// The phone app (./PhoneApp.tsx) serves the same pages.
export const PAGE_COMPONENTS: Record<string, ComponentType> = {
  "/": lazy(() => import("@/stock-alerts/app/page")),
  "/scheduler": lazy(() => import("@/stock-alerts/app/scheduler/page")),
  // Two tabs with viz's Market Hours; the page itself is app/exchange-hours/page.
  "/exchange-hours": lazy(() => import("@/components/HoursPage").then((m) => ({ default: m.SectionHoursPage }))),
  "/database/stock": lazy(() => import("@/stock-alerts/app/database/stock/page")),
  "/indicators": lazy(() => import("@/stock-alerts/app/indicators/page")),
  "/price-database": lazy(() => import("@/stock-alerts/app/price-database/page")),
  "/inbox": lazy(() => import("@/stock-alerts/app/inbox/page")),
  "/inbox/channels": lazy(() => import("@/stock-alerts/app/inbox/channels/page")),
  "/alerts": lazy(() => import("@/stock-alerts/app/alerts/page")),
  "/alerts/audit": lazy(() => import("@/stock-alerts/app/alerts/audit/page")),
  "/alerts/screens": lazy(() => import("@/stock-alerts/viz/nightly-screens/NightlyScreensPage")),
  "/alerts/performance": lazy(() => import("@/stock-alerts/app/alerts/performance/page")),
  "/alerts/delete": lazy(() => import("@/stock-alerts/app/alerts/delete/page")),
  "/lists": lazy(() => import("@/stock-alerts/viz/lists/ListsPage")),
  "/alerts/add": lazy(() => import("@/stock-alerts/app/alerts/add/page")),
  "/scanner": lazy(() => import("@/stock-alerts/app/scanner/page")),
  "/breadth": lazy(() => import("@/stock-alerts/viz/breadth/BreadthPage")),
  "/direction": lazy(() => import("@/stock-alerts/viz/direction/DirectionPage")),
  "/discord": lazy(() => import("@/stock-alerts/app/discord/page")),
  "/discord/custom": lazy(() => import("@/stock-alerts/app/discord/custom/page")),
  "/discord/tickers": lazy(() => import("@/stock-alerts/app/discord/tickers/page")),
};

// Routes that aren't sidebar entries: Edit (linked from the alerts table), the
// two old paths that now redirect into Alert Monitoring, the old Portfolios
// page (now Lists), and the old /discord/<timeframe> paths, now tabs of
// Discord Channels.
export const OTHER_ROUTES: { path: string; component: ComponentType }[] = [
  { path: "/alerts/:id/edit", component: lazy(() => import("@/stock-alerts/app/alerts/[id]/edit/page")) },
  { path: "/alerts/history", component: AlertHistoryRedirect },
  { path: "/alerts/health", component: AlertHealthRedirect },
  { path: "/portfolios", component: PortfoliosRedirect },
  ...DISCORD_TIMEFRAME_REDIRECTS,
];

export const PORTED_ROUTES = SECTION_GROUPS.flatMap((g) => g.pages)
  .filter((p) => p.ported && PAGE_COMPONENTS[p.path])
  .map((p) => ({ path: p.path, component: PAGE_COMPONENTS[p.path] }));

function Sidebar() {
  const [location] = useLocation();
  return (
    <aside className="flex w-48 flex-shrink-0 flex-col border-r border-border bg-card text-xs" data-testid="sa-sidebar">
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
      {SECTION_GROUPS.map((g) => (
        <div key={g.label} className="mb-2">
          <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {g.label}
            {g.label === "Discord" && <DiscordOffNote />}
          </div>
          {g.pages.map(({ path, label, icon: Icon, ported, badge }) => {
            const testid = `sa-nav-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
            const cls = "mx-1 flex items-center gap-2 rounded px-2 py-1.5";
            if (!ported) {
              return (
                <a
                  key={path}
                  href={OLD_SITE + path}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(cls, "text-muted-foreground hover:bg-muted hover:text-foreground")}
                  title={`${label} hasn't moved into viz yet: opens on ${OLD_SITE.replace("https://", "")}`}
                  data-testid={testid}
                >
                  <Icon className="h-3.5 w-3.5 flex-shrink-0" />
                  <span className="flex-1 truncate">{label}</span>
                  <ExternalLink className="h-3 w-3 flex-shrink-0 opacity-60" />
                </a>
              );
            }
            const active = location === path;
            return (
              <Link
                key={path}
                href={path}
                className={cn(cls, active ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                aria-current={active ? "page" : undefined}
                data-testid={testid}
              >
                <Icon className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="flex-1 truncate">{label}</span>
                {badge && <InboxNavBadge />}
              </Link>
            );
          })}
        </div>
      ))}
      </div>
    </aside>
  );
}

/** A path the section doesn't serve (yet): point at the old site. */
function NotMovedYet() {
  const [location] = useLocation();
  const page = SECTION_GROUPS.flatMap((g) => g.pages).find((p) => p.path === location);
  return (
    <div className="p-6 text-sm" data-testid="sa-not-moved">
      <p className="mb-2">{page ? `${page.label} hasn't moved into viz yet.` : `There's no Stock Alerts page at ${location}.`}</p>
      <a href={OLD_SITE + location + window.location.search} className="text-primary underline" target="_blank" rel="noreferrer">
        Open it on {OLD_SITE.replace("https://", "")}
      </a>
    </div>
  );
}

export default function StockAlertsSection() {
  const [location] = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  // Next scrolled to the top on navigation; the page scroller here is <main>.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location]);

  return (
    <QueryClientProvider client={stockAlertsQueryClient}>
      <div className="flex h-full min-h-0" data-testid="stock-alerts-section">
        <Sidebar />
        <main ref={mainRef} className="h-full min-w-0 flex-1 overflow-y-auto">
          {/* viz-owned: the Discord on/off switches, above every Discord page. */}
          {location.startsWith("/discord") && <DiscordDeliveryBar />}
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </div>
            }
          >
            <Switch>
              {[...PORTED_ROUTES, ...OTHER_ROUTES].map((r) => (
                <Route key={r.path} path={r.path} component={r.component} />
              ))}
              <Route component={NotMovedYet} />
            </Switch>
          </Suspense>
        </main>
      </div>
    </QueryClientProvider>
  );
}
