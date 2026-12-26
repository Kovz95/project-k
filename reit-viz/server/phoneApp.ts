// The phone app's short address (docs/phone-app-plan.md §4): /app → the app's
// home. After the login gate like any page, so signing in comes back here.
import type { Express } from "express";
import { PHONE_APP_START } from "@shared/phoneApp";

export function installPhoneAppRoutes(app: Express): void {
  app.get("/app", (_req, res) => {
    res.set("Cache-Control", "no-store").redirect(302, PHONE_APP_START);
  });
}
