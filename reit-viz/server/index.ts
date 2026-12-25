import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { installAuth } from "./auth";
import { installOldSiteRedirects } from "./oldSiteRedirects";
import { installPhoneAppRoutes } from "./phoneApp";
import { installMcp, MCP_OPEN_PATHS } from "./mcp";
import { createServer } from "http";
import fs from "fs";
import path from "path";

// Load ./.env (KEY=VALUE lines; gitignored) without overriding variables that are
// already set — e.g. FMP_API_KEY for the earnings calendar, live quotes and the
// yield-correlation dataset. Optional: every consumer falls back without it.
try {
  const envPath = path.join(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!m || line.trimStart().startsWith("#")) continue;
      const value = m[2].replace(/^(["'])(.*)\1$/, "$2");
      if (process.env[m[1]] === undefined) process.env[m[1]] = value;
    }
  }
} catch (e: any) {
  console.warn(`[env] could not read .env: ${e.message}`);
}

const app = express();
const httpServer = createServer(app);
// Node's default 5-min request timeout (408) cut off large workbook uploads
// (~450 MB at ~1 MB/s upstream). Match nginx's 1800s proxy timeouts.
httpServer.requestTimeout = 30 * 60 * 1000;

// Prevent unhandled errors from crashing the process
process.on("unhandledRejection", (reason: any) => {
  console.error("Unhandled Promise Rejection:", reason?.message || reason);
  // Don't exit — just log it
});
process.on("uncaughtException", (err: Error) => {
  console.error("Uncaught Exception:", err.message);
  // Only exit on truly fatal errors, not on connection resets
  if (err.message?.includes("ECONNRESET") || err.message?.includes("aborted") || err.message?.includes("EPIPE")) {
    console.error("(Non-fatal connection error, continuing...)");
    return;
  }
  // For other uncaught exceptions, let PM2 handle the restart
  process.exit(1);
});

// Enable gzip/brotli compression for all responses (big win for 1-2MB ticker JSON)
app.use(compression());

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    limit: "500mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      // Don't log response bodies — they can be megabytes for ticker data
      log(`${req.method} ${path} ${res.statusCode} in ${duration}ms`);
    }
  });

  next();
});

// Single-password login (server/auth.ts; on when the .env loaded above has
// VIZ_LOGIN_HASH). After the body parsers, before every route and the client.
// The MCP connector's endpoints (server/mcp) pass the gate and check their own callers.
const auth = installAuth(app, { log: (m) => log(m, "auth"), openPaths: MCP_OPEN_PATHS });
// Claude's connector, POST /mcp (docs/mcp-connector.md): on with the login, for whom a signed-in person allowed.
installMcp(app, { auth, port: parseInt(process.env.PORT || "5000", 10), log: (m) => log(m, "mcp") });
// The alert app's old page addresses → the Stock Alerts section (P8 Step 4).
installOldSiteRedirects(app);
// The Stock Alerts phone app's short address, /app (docs/phone-app-plan.md).
installPhoneAppRoutes(app);

(async () => {
  // Data-source modes: create data/modes/<mode>/ and move a pre-modes dataset
  // into its vendor's folder before any route reads data (server/dataMode.ts).
  const { ensureModeLayout, modeDataDir, onDataModeChanged } = await import("./dataMode");
  const layout = ensureModeLayout();
  // Classification overrides became ONE store for both modes (2026-12-01): fold the old
  // per-mode files into data/classification-overrides.json before any route reads them.
  try {
    const { migrateClassOverridesToShared } = await import("./classificationOverrides");
    migrateClassOverridesToShared();
  } catch (e) {
    console.error("[class-overrides] migration to the shared file failed:", e);
  }
  const { scheduleDataMigrations, markMigrationsNotApplicable } = await import("./dataMigrations");
  for (const m of layout.created) markMigrationsNotApplicable(modeDataDir(m), `${m} folder created empty`);

  // Every indicator is the alert engine's (client/src/lib/engine/charts), with no TypeScript behind it since
  // one-indicator-library step 8: the server's own thread starts it now, so a route that reads one (the pairs screen's
  // MA state, Signal Performance's direction, Chart says on demand) finds it on. Each also awaits it.
  void import("./engine").then(({ engineOnNode }) => engineOnNode());
  await registerRoutes(httpServer, app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // Unknown /api/* must never fall through to the SPA index.html (clients
  // then choke on "Unexpected token '<'"); answer with a JSON 404 instead.
  app.use("/api/{*path}", (req: Request, res: Response) => {
    res.status(404).json({ error: "Not found", path: req.originalUrl });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.SKIP_CLIENT === "1") {
    // API only (verify runs serve the client from vite.verify.config.mts). The alert
    // worker reads the global universe file straight from this server, so serve that.
    app.use("/data", express.static(path.join(process.cwd(), "client", "public", "data")));
  } else if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // Serve the API and the client on PORT (default 5000) and LISTEN_HOST
  // (default 0.0.0.0). On prod viz runs in a container (P8 Step 3,
  // Dockerfile.runtime: PORT 3000, 0.0.0.0 inside) that compose publishes on
  // 127.0.0.1 only, so the port is reachable only through nginx. pm2 used to
  // set LISTEN_HOST=127.0.0.1 for the same reason (docs/p8-one-stack-plan.md).
  const port = parseInt(process.env.PORT || "5000", 10);
  const host = process.env.LISTEN_HOST || "0.0.0.0";
  httpServer.listen(
    {
      port,
      host,
      // SO_REUSEPORT doesn't exist on Windows (listen → ENOTSUP).
      reusePort: process.platform !== "win32",
    },
    () => {
      log(`serving on ${host}:${port}`);
    },
  );

  // Push notifications for the Stock Alerts phone app (docs/phone-app-plan.md §5):
  // one stream of new alerts while any device is signed up (server/stockAlerts/push).
  void Promise.all([import("./stockAlerts/push"), import("./storage"), import("@shared/timeZonePref")])
    .then(([{ startPushWatcher }, { storage }, { TIME_ZONE_KEY, CLOCK_KEY }]) =>
      startPushWatcher(
        () => JSON.parse(storage.getPref(TIME_ZONE_KEY) ?? "null"),
        () => JSON.parse(storage.getPref(CLOCK_KEY) ?? "null"),
      ))
    .catch((e) => console.error("[push] could not start:", e?.message ?? e));

  // Nightly global-universe $ ADV refresh (production-gated; ADV_NIGHTLY=1 to
  // opt in elsewhere). Catch-up pass shortly after boot, then daily pre-open.
  const { scheduleNightlyAdv, installYahooSymbolAliases } = await import("./advNightly");
  installYahooSymbolAliases();
  scheduleNightlyAdv();
  // The Global Universe joined with the alert app's listings (server/universeSync.ts),
  // built once shortly after boot so the server's own loaders list it too; pages
  // ask for it themselves. A down alert stack leaves the file in charge.
  setTimeout(() => {
    void import("./universeSync")
      .then(async ({ liveGlobalUniverse }) => liveGlobalUniverse((await import("./dataMode")).getActiveMode()))
      .catch(() => {});
  }, 15_000);
  // Global RS ratings for the Trend Template (reads the cache the ADV job fills).
  const { scheduleNightlyRs } = await import("./rsNightly");
  scheduleNightlyRs();

  // One-time stored-data migrations (server/dataMigrations.ts), shortly after boot.
  // (the active mode only; a mode switch runs them for the mode switched to)
  scheduleDataMigrations(modeDataDir());
  onDataModeChanged(() => scheduleDataMigrations(modeDataDir(), 5_000));

  // FMP market-cap history for cap-weighted baskets: warm after boot + every 12 h.
  const { scheduleMarketCapWarm } = await import("./marketCaps");
  scheduleMarketCapWarm();

  // Daily yield-correlation dataset rebuild (FRED + FMP/Yahoo) at 23:30 UTC.
  const { scheduleYieldCorrNightly } = await import("./yieldCorr");
  scheduleYieldCorrNightly();
})();
