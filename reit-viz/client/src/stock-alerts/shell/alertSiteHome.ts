// On the alert app's own domain (stockalertappkovich.com, which serves viz
// since P8 Step 4), a bare "/" opens the Stock Alerts dashboard rather than
// viz's Charts: that address was the alert app's home. Only a bare "/": viz's
// own #/… links, a ?popout=inbox window and kiosk URLs are left alone. Old page
// paths (/inbox?channel=x) are redirected by the server (server/oldSiteRedirects.ts).
// Imported by main.tsx before App, so the router reads the hash it sets.
import { ALERT_SITE_HOSTS } from "@shared/stockAlertsOldSite";

if (
  typeof window !== "undefined" &&
  ALERT_SITE_HOSTS.includes(window.location.hostname) &&
  window.location.pathname === "/" &&
  !window.location.search &&
  (!window.location.hash || window.location.hash === "#" || window.location.hash === "#/")
) {
  window.history.replaceState(window.history.state, "", "/#/stock-alerts");
}
