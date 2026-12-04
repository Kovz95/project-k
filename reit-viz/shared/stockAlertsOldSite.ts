// The alert app's old addresses, for when stockalertappkovich.com serves viz
// (reit-viz/docs/p8-one-stack-plan.md, Step 4). Its Next.js pages lived at real
// paths (/inbox?channel=x); viz's Stock Alerts section lives after the `#`
// (/#/stock-alerts/inbox). The server answers an old path with a 302 into the
// section (server/oldSiteRedirects.ts), and the client opens the section's
// dashboard for a bare "/" on the alert site's own host
// (client/src/stock-alerts/shell/alertSiteHome.ts).

/** Hosts that used to serve the alert app: a bare "/" there opens the Stock Alerts dashboard. */
export const ALERT_SITE_HOSTS = ["stockalertappkovich.com", "www.stockalertappkovich.com"];

/** Every page of the Next app (stockalert/apps/ui/web/app/**\/page.tsx) but "/". */
const OLD_PATHS = new Set([
  "/alerts",
  "/alerts/add",
  "/alerts/audit",
  "/alerts/delete",
  "/alerts/health",
  "/alerts/history",
  "/alerts/performance",
  "/database/stock",
  "/discord",
  "/discord/custom",
  "/discord/daily",
  "/discord/hourly",
  "/discord/monthly",
  "/discord/tickers",
  "/discord/weekly",
  "/exchange-hours",
  "/inbox",
  "/inbox/channels",
  "/indicators",
  "/portfolios",
  "/price-database",
  "/scanner",
  "/scheduler",
]);

/** /alerts/<id>/edit */
const EDIT = /^\/alerts\/[^/]+\/edit$/;

/**
 * Where an old address goes in viz, or null if it isn't one. The query moves
 * in front of the `#`, where the section reads it (wouter's hash routing keeps
 * a page's query in the real query string): /inbox?channel=x →
 * /?channel=x#/stock-alerts/inbox. A trailing slash is ignored.
 */
export function oldSiteTarget(pathname: string, search: string): string | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (!OLD_PATHS.has(p) && !EDIT.test(p)) return null;
  const q = search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : "";
  return `/${q}#/stock-alerts${p}`;
}

/** The paths, for tests. */
export const OLD_SITE_PATHS = [...OLD_PATHS];
