// The Stock Alerts section (#/stock-alerts/...): the alert app's pages inside
// viz, with their own sidebar, query client and toasts. Mounted by App.tsx with
// <Route path="/stock-alerts" nest>, so paths below are the alert app's own.
// Plan: reit-viz/docs/stock-alerts-merge-plan.md §3.
import { lazy, Suspense, useEffect, useRef } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch, useLocation } from "wouter";
import { Toaster } from "sonner";
import { ExternalLink, Loader2 } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { useResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { OLD_SITE, SECTION_GROUPS } from "./pages";
import { stockAlertsQueryClient } from "./queryClient";

const Dashboard = lazy(() => import("@/stock-alerts/app/page"));

function Sidebar() {
  const [location] = useLocation();
  return (
    <aside className="w-48 flex-shrink-0 overflow-y-auto border-r border-border bg-card py-2 text-xs" data-testid="sa-sidebar">
      {SECTION_GROUPS.map((g) => (
        <div key={g.label} className="mb-2">
          <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{g.label}</div>
          {g.pages.map(({ path, label, icon: Icon, ported }) => {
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
              </Link>
            );
          })}
        </div>
      ))}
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
  const theme = useResolvedTheme();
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
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </div>
            }
          >
            <Switch>
              <Route path="/" component={Dashboard} />
              <Route component={NotMovedYet} />
            </Switch>
          </Suspense>
        </main>
      </div>
      <Toaster theme={theme} position="bottom-right" closeButton />
    </QueryClientProvider>
  );
}
