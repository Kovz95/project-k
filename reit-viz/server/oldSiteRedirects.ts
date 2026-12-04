// The alert app's old page addresses (stockalertappkovich.com/inbox?channel=x)
// answered with a 302 into viz's Stock Alerts section
// (/?channel=x#/stock-alerts/inbox), so bookmarks and old links keep working
// once that domain serves viz (reit-viz/docs/p8-one-stack-plan.md, Step 4).
// On any host: viz itself never uses these paths (its pages live after the #).
// Installed after the site login, so a visitor signs in first and then lands
// on the page they asked for.
import type { Express } from "express";
import { oldSiteTarget } from "@shared/stockAlertsOldSite";

export function installOldSiteRedirects(app: Express) {
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const q = req.originalUrl.indexOf("?");
    const to = oldSiteTarget(req.path, q >= 0 ? req.originalUrl.slice(q) : "");
    if (!to) return next();
    res.setHeader("Cache-Control", "no-store");
    // Marks the redirect, and lets server-p8-domain.yml find this code in the bundle.
    res.setHeader("x-viz-old-site", "1");
    res.redirect(302, to);
  });
}
