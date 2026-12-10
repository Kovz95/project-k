// The Stock Alerts phone app (docs/phone-app-plan.md §4): App.tsx renders this
// instead of viz when lib/phoneApp says so. The section's pages under a tab
// bar (Inbox · Alerts · Add · More), padded for the notch and home indicator,
// with the inbox live provider, toasts at the top, the unread count on the app
// icon, and the service worker that receives push notifications.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Router, Switch, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { Toaster } from "sonner";
import { CirclePlusIcon, InboxIcon, ListIcon, Loader2, MenuIcon, XIcon } from "lucide-react";
import Link, { navigateToSection, SECTION_BASE } from "@/stock-alerts/lib/nav";
import { InboxLiveProvider } from "@/stock-alerts/components/inbox/inbox-live-provider";
import { useInboxChannels } from "@/stock-alerts/lib/hooks/useInbox";
import { inboxBadgeCount } from "@/stock-alerts/lib/inbox-badge";
import { DiscordDeliveryBar } from "@/stock-alerts/viz/discord-delivery/DiscordDelivery";
import { closeShownNotifications, ensureServiceWorker, setAppBadge } from "@/stock-alerts/viz/phone/push-client";
import { reportTimeZone } from "@/stock-alerts/viz/phone/push-time-zone";
import { PHONE_DASHBOARD_PATH } from "@/stock-alerts/viz/phone/PhoneMore";
import { installPhoneAppHead, isIos, isStandalone, sectionHrefFromAppUrl } from "@/lib/phoneApp";
import { useResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { OTHER_ROUTES, PAGE_COMPONENTS, PORTED_ROUTES } from "./StockAlertsSection";
import { stockAlertsQueryClient } from "./queryClient";

installPhoneAppHead();

const PhoneMore = lazy(() => import("@/stock-alerts/viz/phone/PhoneMore"));

const TABS = [
  { href: "/inbox", label: "Inbox", Icon: InboxIcon, testid: "phone-tab-inbox" },
  { href: "/alerts", label: "Alerts", Icon: ListIcon, testid: "phone-tab-alerts" },
  { href: "/alerts/add", label: "Add", Icon: CirclePlusIcon, testid: "phone-tab-add" },
  { href: "/more", label: "More", Icon: MenuIcon, testid: "phone-tab-more" },
] as const;

/** The tab a section path belongs to: its own, else More. */
function tabFor(path: string): (typeof TABS)[number]["href"] {
  if (path === "/inbox") return "/inbox";
  if (path.startsWith("/alerts/add")) return "/alerts/add";
  if (path === "/alerts" || /^\/alerts\/[^/]+\/edit$/.test(path)) return "/alerts";
  return "/more";
}

const loading = (
  <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
    <Loader2 className="h-3.5 w-3.5 animate-spin" />
    Loading…
  </div>
);

function TabBar() {
  const [location] = useLocation();
  const active = tabFor(location);
  const { data } = useInboxChannels();
  const unread = inboxBadgeCount(data);
  return (
    <nav
      className="grid shrink-0 grid-cols-4 border-t border-border bg-card"
      // Space under the tabs for the home bar: iOS reports no inset without
      // viewport-fit=cover, and the bottom edge is where it takes its home swipe.
      style={{ paddingBottom: "max(env(safe-area-inset-bottom), 14px)" }}
      aria-label="Stock Alerts"
      data-testid="phone-tabs"
    >
      {TABS.map(({ href, label, Icon, testid }) => {
        const on = active === href;
        return (
          <Link
            key={href}
            href={href}
            className={cn(
              "relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px]",
              on ? "font-medium text-primary" : "text-muted-foreground",
            )}
            aria-current={on ? "page" : undefined}
            data-testid={testid}
          >
            <span className="relative">
              <Icon className="size-5" />
              {href === "/inbox" && unread > 0 && (
                <span
                  className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground tabular-nums"
                  data-testid="phone-tab-inbox-badge"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

const INSTALL_HINT_KEY = "stock-alerts:phone-install-hint-dismissed";

/** In Safari on an iPhone, not yet on the Home Screen: how to install. */
function InstallHint() {
  const [show, setShow] = useState(() => {
    try {
      return isIos() && !isStandalone() && localStorage.getItem(INSTALL_HINT_KEY) !== "1";
    } catch {
      return false;
    }
  });
  if (!show) return null;
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-border bg-primary/10 px-4 py-2.5 text-xs" data-testid="phone-install-hint">
      <p className="flex-1">
        For notifications, add this app to your Home Screen: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>,
        and open it from there.
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        className="-m-1 p-1 text-muted-foreground"
        onClick={() => {
          try {
            localStorage.setItem(INSTALL_HINT_KEY, "1");
          } catch {
            // fine: it shows again next time
          }
          setShow(false);
        }}
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

/** The app icon's badge follows the unread count. */
function AppBadge() {
  const { data } = useInboxChannels();
  const count = inboxBadgeCount(data);
  const loaded = data !== undefined;
  useEffect(() => {
    if (loaded) setAppBadge(count);
  }, [count, loaded]);
  return null;
}

function Pages() {
  const [location] = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  // A new page starts at the top, as in the section.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location]);
  return (
    <main ref={mainRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="phone-main">
      {location.startsWith("/discord") && <DiscordDeliveryBar />}
      <Suspense fallback={loading}>
        <Switch>
          <Route path="/">
            <Redirect to="/inbox" replace />
          </Route>
          <Route path="/more" component={PhoneMore} />
          <Route path={PHONE_DASHBOARD_PATH} component={PAGE_COMPONENTS["/"]} />
          {[...PORTED_ROUTES, ...OTHER_ROUTES]
            .filter((r) => r.path !== "/")
            .map((r) => (
              <Route key={r.path} path={r.path} component={r.component} />
            ))}
          <Route>
            <Redirect to="/inbox" replace />
          </Route>
        </Switch>
      </Suspense>
    </main>
  );
}

export default function PhoneApp() {
  const theme = useResolvedTheme();

  useEffect(() => {
    void ensureServiceWorker();
    void closeShownNotifications();
    void reportTimeZone();
    // A tapped notification, with the app already open (/sw.js posts it).
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "stock-alerts:open" && typeof e.data.url === "string") navigateToSection(sectionHrefFromAppUrl(e.data.url, window.location.origin));
    };
    // Back in front: what's in Notification Center is in the Inbox now, and the
    // phone may have moved to another time zone.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void closeShownNotifications();
      void reportTimeZone();
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <QueryClientProvider client={stockAlertsQueryClient}>
      <Router hook={useHashLocation}>
        {/* In the page's flow, filling #root (html, body and #root are 100% high),
            neither fixed nor sized in viewport units. On an iPhone (iOS 27.2) 100dvh
            came out taller than the screen (WebKit bugs 281063, 316008), cutting the
            tab bar off, and a fixed container was hit-tested 62 pt below where it was
            drawn (WebKit 301994's status-bar band), so the tabs couldn't be tapped. */}
        <div className="flex h-full flex-col bg-background" data-testid="phone-app">
          {/* Room for the status bar if iOS reports an inset (0 without viewport-fit=cover). */}
          <div className="shrink-0 bg-card" style={{ height: "env(safe-area-inset-top)" }} aria-hidden />
          <InstallHint />
          <Switch>
            <Route path={SECTION_BASE} nest>
              <>
                <Pages />
                <TabBar />
              </>
            </Route>
            <Route>
              <Redirect to={`${SECTION_BASE}/inbox`} replace />
            </Route>
          </Switch>
        </div>
      </Router>
      <InboxLiveProvider />
      <AppBadge />
      <Toaster theme={theme} position="top-center" offset={{ top: "calc(env(safe-area-inset-top) + 8px)" }} closeButton />
    </QueryClientProvider>
  );
}
