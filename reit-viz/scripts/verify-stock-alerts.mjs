// Stock Alerts section checker (docs/stock-alerts-merge-plan.md §6).
//
//   node scripts/verify-stock-alerts.mjs [vizBase] [oldSiteBase]
//   vizBase     default http://localhost:5210 (the verify server: client source,
//               /api/sa from source against the local alert stack)
//   oldSiteBase default "none": viz alone, each page renders its data before and
//               after its steps. The Next UI it used to compare against was
//               deleted in P8 Step 5; a URL of a site still running it (an old
//               local container) turns the side-by-side comparison back on.
//   Prod:  node scripts/verify-stock-alerts.mjs https://45-63-20-126.sslip.io
//   With the site login on (server/auth.ts), set VIZ_PASSWORD: the checker signs in
//   once and every tab and API read carries the session. CI runs it this way
//   (.github/workflows/verify-prod.yml); CHROME_PATH and PUPPETEER_DIR point it
//   at a browser and a puppeteer-core install other than this machine's.
//
// Read-only: in viz every non-GET /api call is refused except the listed read
// actions of /api/sa, and /api/kv + /api/workspaces are compared before and
// after. With an old site given, it is only read too, and each ported page is
// opened in viz and on the old site side by side to check that the two show the
// same text, before and after each of the page's steps (snapshots taken at the
// same moment and retried, since some pages show clocks). Then: no console errors, no failed /api/sa calls,
// and the section chrome (top nav entry, sidebar, links to unported pages,
// query handling, palette).
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { hidden, names, route, safeJson, scrub, SHOW_NAMES } from "./ci-redact.ts";
const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "http://localhost:5210").replace(/\/$/, "");
const OLD = (process.argv[3] || "none").replace(/\/$/, "");
/** No old site to compare with (prod since P8 Step 4; the default since Step 5). */
const NO_OLD = OLD === "none";
const OUT = process.env.VERIFY_OUT || path.join(os.tmpdir(), "verify-stock-alerts");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The site login: sign in once when it is on (a POST to /login, not /api, so the
// read-only guard below never sees it), then send the session everywhere.
const SESSION = await (async () => {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return "";
  if (!process.env.VIZ_PASSWORD) {
    console.error(`${BASE} has the login on: set VIZ_PASSWORD to run the checker against it.`);
    process.exit(2);
  }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) {
    console.error(`sign-in to ${BASE} failed: HTTP ${r.status}`);
    process.exit(2);
  }
  console.log(`signed in to ${BASE}`);
  return c.slice("viz_session=".length);
})();
const authHeaders = () => (SESSION ? { cookie: `viz_session=${SESSION}` } : {});
/** Gives a browser context the session cookie (no-op with the login off). */
async function signInContext(ctx) {
  if (!SESSION) return;
  const u = new URL(BASE);
  await ctx.setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
}

const TIMEFRAME_DAILY = 2; // price.v1.Timeframe

// Actions a page may call while it is checked. Anything else through /api/sa is refused.
const READ_ACTIONS = new Set([
  "breadth-actions.getBreadth",
  "discord-delivery-actions.getDiscordDelivery",
  "dashboard-actions.getDashboardStats",
  "dashboard-actions.getTriggerCountByDay",
  "dashboard-actions.getDashboardAlerts",
  "signal-actions.getSignalTable",
  "signal-actions.getSignalDetail",
  "signal-actions.getSignalStocks",
  "signal-actions.getDashboardSignals",
  "signal-actions.getLastSignals",
  "direction-actions.getDirectionRanks",
  "direction-actions.getDirectionPortfolios",
  "audit-actions.getAuditLog",
  "scheduler-actions.getSchedulerStatus",
  "scheduler-actions.getExchangeSchedule",
  "scheduler-actions.listExchangeHours",
  "scheduler-actions.listQueueTasks",
  "price-database-actions.getStockMetadataMap",
  "price-database-actions.getDatabaseStats",
  "price-database-actions.loadPriceData",
  "stock-database-actions.getFullStockMetadata",
  "portfolio-actions.listPortfolios",
  "inbox-actions.listInboxChannels",
  "inbox-actions.listInboxNotifications",
  "inbox-actions.getInboxTimeframeCounts",
  "inbox-actions.getRouteMatrix",
  "inbox-actions.listChannelRules",
  "alert-actions.listAlertsPaginated",
  "alert-actions.getTopTriggeredAlerts",
  "alert-actions.listAllAlertsForHistory",
  "alert-actions.searchAlerts",
  "alert-actions.searchAlertsStream",
  "alert-actions.getAlert",
  "alert-actions.getDistinctAlertConditions",
  "audit-actions.getAuditSummary",
  "audit-actions.getPerformanceMetrics",
  "audit-actions.getAlertHistory",
  "audit-actions.getFailedPriceData",
  "audit-actions.getDashboardStatsFromServer",
  "audit-actions.getTriggerCountByDayFromServer",
  "stock-database-actions.countSymbolsByFilters",
  "stock-database-actions.getSymbolsByFilters",
  "stock-database-actions.getIndustryFilterOptions",
  "stock-database-actions.getEtfFilterOptions",
  "alert-history-actions.searchStocks",
  "alert-history-actions.getTriggerHistoryByTicker",
  "scanner-actions.runScan",
  "alert-scan-actions.scanTickers",
  "scan-alert-actions.existingAlertKeys",
  "condition-history-actions.getConditionHistory",
  "universe-actions.matchUniverse",
  "scanner-actions.getIndicatorSeries",
  "scanner-actions.getResponseAnalogs",
  "scanner-preset-actions.listScannerPresets",
  "scanner-template-actions.listScannerTemplates",
  "mtf-setup-actions.listMtfSetups",
  "discord-hourly-actions.getHourlyDiscordConfig",
  "discord-hourly-actions.getDailyDiscordConfig",
  "discord-hourly-actions.getWeeklyDiscordConfig",
  "discord-hourly-actions.getMonthlyDiscordConfig",
  "discord-hourly-actions.resolveHourlyChannelForTicker",
  "discord-hourly-actions.resolveDailyChannelForTicker",
  "discord-hourly-actions.resolveWeeklyChannelForTicker",
  "discord-hourly-actions.resolveMonthlyChannelForTicker",
  "discord-custom-actions.listCustomDiscordChannels",
  "discord-ticker-actions.listTickerDiscordChannels",
  "valuation-actions.getValuationKeys",
  "valuation-actions.getWorkbookValuations",
]);

// viz's own reads that take a list in a body: daily prices, for Direction Ranks' charts.
const READ_POSTS = /\/api\/yahoo-prices\/bars(\?|$)/;

// Add Alert's save, which the checker presses in both tabs to compare what
// each would send: refused in viz like any write, and blocked in the old tab
// (blockOldSaves). Its body is kept for the comparison.
const SAVE_ACTION = "alert-actions.createAlertWithResult";

// ── page steps (run in each tab in turn, with that tab in front: a background
// tab renders no frames, and Puppeteer's clicks wait for one) ──
const typeInto = (selector, text) => async (pg) => {
  const ok = await waitFor(
    pg,
    () =>
      pg.evaluate((s) => {
        const el = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().height > 0 && !e.disabled);
        if (!el) return false;
        el.scrollIntoView({ block: "center" });
        el.focus();
        el.select?.();
        return document.activeElement === el;
      }, selector),
    30000,
    selector,
  );
  if (!ok) throw new Error(`no enabled ${selector}`);
  await pg.keyboard.type(text, { delay: 30 });
};
/** Clicks the first visible element matching `selector` whose text is `text` (or starts with it). */
const clickText = (selector, text, { prefix = false } = {}) => async (pg) => {
  const ok = await waitFor(
    pg,
    () =>
      pg.evaluate(
        (s, t, p) => {
          const el = [...document.querySelectorAll(s)].find((e) => {
            const x = e.textContent.replace(/\s+/g, " ").trim();
            return (p ? x.startsWith(t) : x === t) && e.getBoundingClientRect().height > 0;
          });
          if (!el) return false;
          el.scrollIntoView({ block: "center" });
          el.click();
          return true;
        },
        selector,
        text,
        prefix,
      ),
    30000,
    `"${text}" in ${selector}`,
  );
  if (!ok) throw new Error(`no ${selector} with text "${text}"`);
};
const seq = (...fns) => async (pg) => {
  for (const f of fns) {
    await f(pg);
    await sleep(400);
  }
};
/** Clicks the first visible element matching `selector`. */
const clickSel = (selector) => async (pg) => {
  const ok = await waitFor(
    pg,
    () =>
      pg.evaluate((s) => {
        const el = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().height > 0 && !e.disabled);
        if (!el) return false;
        el.scrollIntoView({ block: "center" });
        el.click();
        return true;
      }, selector),
    30000,
    selector,
  );
  if (!ok) throw new Error(`no enabled ${selector}`);
};
// A dialog renders outside the page's root, so a step reads it here and fails if it isn't right.
const dialogText = (pg) => pg.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.textContent.replace(/\s+/g, " ")).join(" "));
const dialogShows = (test, what) => async (pg) => {
  const ok = await waitFor(pg, async () => test(await dialogText(pg)), 30000, what);
  if (!ok) throw new Error(`the dialog doesn't show ${what}: ${(await dialogText(pg)).slice(0, 300)}`);
};
const closeDialog = async (pg) => {
  await pg.keyboard.press("Escape");
  if (!(await waitFor(pg, async () => !(await dialogText(pg)), 10000, "dialog closed"))) throw new Error("the dialog didn't close");
};
// The Scanner's scan view on Charts (viz/scan-chart/) sits outside the section's root, so a step reads it here.
const scanViewShows = (test, what) => async (pg) => {
  const read = () =>
    pg.evaluate(() => {
      const v = document.querySelector('[data-testid="scan-chart-view"]');
      return v ? { text: v.textContent.replace(/\s+/g, " "), charts: [...v.querySelectorAll('section[data-testid^="scan-chart-1"]')].map((c) => ({ tf: c.dataset.testid.slice(11), canvases: c.querySelectorAll("canvas").length })) } : null;
    });
  const ok = await waitFor(pg, async () => { const v = await read(); return !!v && test(v); }, 60000, what);
  if (!ok) throw new Error(`the scan view doesn't show ${what}: ${JSON.stringify(await read())?.slice(0, 400)}`);
};
// Radix Tabs switch on mousedown, not click.
const tab = (label) => async (pg) => {
  const handle = await pg.evaluateHandle((t) => [...document.querySelectorAll('[role="tab"]')].find((e) => e.textContent.trim() === t), label);
  const el = handle.asElement();
  if (!el) throw new Error(`no tab "${label}"`);
  await el.click();
};

// The pre-fill viz's "Create alert" sends for a Universal Screener RSI row (weekly bars).
const PREFILL_QUERY = new URLSearchParams({
  ticker: "AAPL",
  timeframe: "1wk",
  conditions: JSON.stringify([{ category: "rsi", type: "rsi_oversold", params: { rsiPeriod: 14, oversoldLevel: 30 } }]),
  once: "1",
  from: "the checker",
}).toString();
// A Scanner ready-made template's "Create alert" link (viz/scanner-templates.ts
// templateAlertHref): a ratio alert, pair left to pick, daily + weekly groups.
const HARSI_LINE = (op, level) => ({ category: "harsi_charts", type: "harsi_charts_level", params: { harsiChartsPeriod: 14, harsiChartsSmoothing: 1, harsiChartsOperator: op, harsiChartsLevel: level } });
const RSI_LEVEL = (op, level) => ({ category: "rsi", type: "rsi_level", params: { rsiPeriod: 14, rsiLevelOperator: op, rsiLevel: level } });
const TEMPLATE_ALERT_QUERY = new URLSearchParams({
  ratio: "1",
  timeframe: "1d",
  groups: JSON.stringify([
    { timeframe: "1d", conditions: [HARSI_LINE("<", 0), RSI_LEVEL("<", 50)] },
    { timeframe: "1wk", conditions: [HARSI_LINE(">", 0), RSI_LEVEL(">", 50)] },
  ]),
  once: "1",
  from: "Scanner template: Pairs: daily below 50, weekly above 50 (HARSI + RSI)",
}).toString();

// Ported pages: path in the section (or an async function giving it), the
// element whose text must match the old site's (a selector, or { h1, up } for
// the element `up` levels above that heading, default 2: the page's own top
// element), when it has loaded, and steps to run in both tabs.
const PAGES = [
  {
    path: "/",
    name: "Dashboard",
    root: '[class*="@container/main"]',
    ready: (t) => /Active Alerts/.test(t) && /Which signals are working/.test(t) && /Recent triggers/.test(t) && /Most triggered/.test(t),
    settle: 2500, // the slower panels (signal performance)
  },
  {
    path: "/scheduler",
    name: "Scheduler",
    root: { h1: "Scheduler Status" },
    ready: (t) => /Scheduler Status/.test(t) && /NYSE/.test(t) && !/Loading/.test(t),
    steps: [
      { name: "Hourly", run: clickText('button[role="radio"], [data-slot="toggle-group-item"]', "Hourly") },
      { name: "Weekly", run: clickText('button[role="radio"], [data-slot="toggle-group-item"]', "Weekly") },
      // Its own ready: the search hides NYSE from the table, and the page's
      // other NYSE (the queue list) is empty on the Weekly tab after Friday's run.
      { name: "search NAS", run: typeInto('input[placeholder="Search exchanges..."]', "NAS"), ready: (t) => /Scheduler Status/.test(t) && /NASDAQ/.test(t) && !/Loading/.test(t) },
    ],
  },
  {
    path: "/exchange-hours",
    name: "ExchangeHours",
    root: { h1: "Exchange Hours" },
    ready: (t) => /NYSE/.test(t) && /Toronto|TSX/.test(t),
  },
  {
    path: "/database/stock",
    name: "Stock",
    root: { h1: "Stock Database" },
    ready: (t) => /Symbol list \([\d,]+ symbols\)/.test(t) && /Top exchanges by symbol count/.test(t),
    steps: [{ name: "search AAPL", run: typeInto('input[placeholder="Search symbols…"]', "AAPL"), ready: (t) => /AAPL/.test(t) }],
  },
  {
    path: "/indicators",
    name: "Indicators",
    root: { h1: "Indicator Library" },
    ready: (t) => /Indicator Library/.test(t) && /RSI/.test(t),
    steps: [
      {
        name: "search macd",
        run: typeInto('input[placeholder="Search indicators, signals, or expressions…"]', "macd"),
        // filtered: MACD shown, and well short of the full library (1,769 words locally)
        ready: (t) => /MACD/.test(t) && t.split(" ").length < 1400,
      },
    ],
  },
  {
    path: "/price-database",
    name: "PriceDatabase",
    root: { h1: "Price Database" },
    // Its database stats take ~2 min on prod (counts over every price table).
    loadMs: 300000,
    ready: (t) => /Total records|records/i.test(t) && /Load Data/.test(t) && !/Loading tickers/.test(t),
    steps: [
      {
        name: "AAPL in the ticker combobox",
        run: seq(typeInto('input[placeholder="Type a ticker or company name"]', "AAPL"), clickText('[role="option"]', "AAPL - ", { prefix: true })),      },
      { name: "Load Data", run: clickText("button", "Load Data"), ready: (t) => /Data table/.test(t) && /Analysis/.test(t) && !/Loading…/.test(t) },
      { name: "Analysis tab", run: tab("Analysis") },
    ],
  },
  {
    // The Starred view only: opening an unfiltered view marks it read (a write,
    // on both sites), and only ?view= and ?channel= live in the URL.
    path: "/inbox?view=starred",
    name: "Inbox",
    root: '[class*="grid-cols-[15rem_minmax(0,1fr)]"]',
    ready: (t) => /All alerts/.test(t) && /Starred/.test(t) && !/Loading/.test(t),
    settle: 2000,
    steps: [{ name: "ticker filter", run: typeInto('input[placeholder="Ticker"]', "AAPL") }],
  },
  {
    path: "/inbox/channels",
    name: "InAppChannels",
    root: { h1: "In-App Channels" },
    ready: (t) => /In-App Channels/.test(t) && /Import/.test(t) && !/Loading/.test(t),
    // Each tab only reads until one of its buttons is pressed.
    steps: ["Routing", "Conditions", "Tickers & Pairs", "Portfolios", "Screens", "System", "Test & Preview", "Import"].map((t) => ({ name: `${t} tab`, run: tab(t) })),
  },
  {
    path: "/alerts",
    name: "Alerts",
    root: { h1: "Alerts", up: 1 },
    ready: (t) => /[\d,]+ alerts?\b/.test(t) && !/Loading|updating/.test(t),
    steps: [{ name: "ticker search", run: typeInto('input[placeholder="e.g. AAPL or Apple"]', "A"), ready: (t) => /filters? active/.test(t) && !/Loading|updating/.test(t) }],
  },
  {
    // The first alert's edit form (opened, never saved).
    path: async () => `/alerts/${(await callRead("alert-actions", "listAlertsPaginated", [1, 1])).alerts[0].alertId}/edit`,
    name: "EditAlert",
    sidebar: false,
    root: { h1: "Edit alert" },
    ready: (t) => /Details/.test(t) && !/Loading/.test(t),
    settle: 2500,
  },
  {
    path: "/alerts/audit",
    name: "AlertMonitoring",
    root: { h1: "Alert Monitoring" },
    ready: (t) => /Overview/.test(t) && /Failed Data/.test(t) && !/Loading/.test(t),
    steps: ["By Ticker", "Browse", "Evaluation Log", "Errors", "Failed Data"].map((t) => ({ name: `${t} tab`, run: tab(t) })),
  },
  {
    path: "/alerts/performance",
    name: "SignalPerformance",
    root: '[data-testid="signal-performance-page"]',
    ready: (t) => /All signals/.test(t) && /How it's measured/.test(t),
    steps: [{ name: "By stock", run: clickText('button[role="radio"], [data-slot="toggle-group-item"]', "By stock"), ready: (t) => /Most fired|Signals/.test(t) && !/Loading/.test(t) }],
  },
  {
    // Searched and sorted only: nothing is selected or deleted.
    path: "/alerts/delete",
    name: "DeleteAlerts",
    root: { h1: "Delete Alerts", up: 1 },
    ready: (t) => /[\d,]+ alerts? found/.test(t) && !/Loading/.test(t),
    steps: [{ name: "ticker search", run: typeInto('input[placeholder="e.g. AAPL or Apple"]', "A"), ready: (t) => /[\d,]+ alerts? found/.test(t) && !/Loading/.test(t) }],
  },
  {
    // Lists (docs/valuation-alerts-and-lists-plan.md L4), the page that was Portfolios: viz's own, so there is no
    // old-site page to compare with. Read only: nothing is saved, switched, set, merged or imported. "Count first" is
    // the import's dry run, a GET that counts.
    path: "/lists",
    name: "Lists",
    vizOnly: true,
    root: '[data-testid="lists-page"]',
    // innerText: the index's group titles are upper-cased by CSS, so "Long/Short Book" reads in any case.
    ready: (t) => /Long\/Short Book/i.test(t) && /in the alert app|alert symbols unknown/.test(t) && /Lists that look the same/.test(t) && /The alert app's portfolios/.test(t),
    settle: 2000,
    steps: [
      {
        name: "a saved list",
        run: async (pg) => {
          const ok = await pg.evaluate(() => {
            const rows = [...document.querySelectorAll('[data-testid="lists-row"]')];
            const row = rows.find((r) => !r.dataset.id.startsWith("book:")) ?? rows[0];
            row?.click();
            return !!row;
          });
          if (!ok) throw new Error("no list rows");
        },
        ready: (t) => /Members/.test(t) && /Pairs/.test(t) && /Discord/.test(t) && /(A webhook is set|No webhook|Not in the alert app yet|Webhook unknown)/.test(t),
      },
      {
        name: "the import's counts",
        run: clickText("button", "Count first"),
        ready: (t) => /of the alert app's own portfolios: \d+ holdings/.test(t),
      },
    ],
  },
  {
    // Builds one alert in both tabs (a ticker, two conditions from the builder,
    // the Pullback in trend preset) and presses "Add alert": the save is blocked
    // in both, and what each would have sent is compared after the pages.
    path: "/alerts/add",
    name: "AddAlert",
    root: { h1: "Add Alert", up: 1 },
    ready: (t) => /Symbols:\s*[\d,]+/.test(t) && /Select a signal/.test(t),
    steps: [
      {
        name: "pick AAPL",
        run: seq(typeInto('input[placeholder="Search by ticker or company name"]', "AAPL"), clickText('[role="option"]', "AAPL - ", { prefix: true })),
        ready: (t) => /Selected: AAPL - Apple/.test(t),
      },
      {
        name: "Price Above 150",
        run: seq(
          clickText('button[role="combobox"]', "Select a signal", { prefix: true }),
          clickText('[role="option"]', "Price Above"),
          typeInto('input[placeholder="e.g. 150"]', "150"),
          clickText("button", "Add condition"),
        ),
        ready: (t) => /price_above: 150/.test(t),
      },
      {
        name: "RSI Oversold",
        run: seq(
          clickText('button[role="combobox"]', "Price", { prefix: true }),
          typeInto('input[placeholder="Click a group below, or type to search all"]', "RSI"),
          clickText("[data-radix-popper-content-wrapper] button", "RSI"),
          clickText('button[role="combobox"]', "Select a signal", { prefix: true }),
          clickText('[role="option"]', "RSI Oversold"),
          clickText("button", "Add condition"),
        ),
        ready: (t) => /rsi\(14\)\[-1\] < 30/.test(t),
      },
      {
        name: "Pullback in trend preset",
        run: seq(clickText("button", "Pullback in trend"), clickText("button", "Use this setup")),
        ready: (t) => /Conditions \(5\)/.test(t),
      },
      { name: "Add alert (save blocked)", run: clickText("button", "Add alert"), ready: (t) => /Conditions \(5\)/.test(t) },
    ],
  },
  {
    // Add Alert pre-filled from its URL, as viz's Charts and screeners open it
    // (P7): AAPL, weekly, RSI(14) below 30, alert once per setup. Its save is
    // blocked in both tabs and compared, like Add Alert's.
    path: `/alerts/add?${PREFILL_QUERY}`,
    name: "AddAlertPrefill",
    sidebar: false,
    root: { h1: "Add Alert", up: 1 },
    ready: (t) => /Selected: AAPL - Apple/.test(t) && /rsi\(14\)\[-1\] < 30/.test(t),
    steps: [{ name: "Add alert (save blocked)", run: clickText("button", "Add alert") }],
  },
  {
    // The same from a Scanner ready-made template's "Create alert": nothing is
    // pressed (there's no pair yet, so a save would only ask for one).
    path: `/alerts/add?${TEMPLATE_ALERT_QUERY}`,
    name: "AddAlertFromTemplate",
    sidebar: false,
    root: { h1: "Add Alert", up: 1 },
    ready: (t) =>
      // Shown only for a ratio alert (AlertTickerSection).
      /Ratio group — create every pair/.test(t) &&
      /1d \(Daily\)[\s\S]*harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] < 0[\s\S]*rsi\(14\)\[-1\] < 50[\s\S]*1wk \(Weekly\)[\s\S]*harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] > 0[\s\S]*rsi\(14\)\[-1\] > 50/.test(t),
    steps: [],
  },
  {
    // A small scan (8 named symbols, one condition): read-only. The save,
    // template and "create alerts" buttons aren't pressed.
    path: "/scanner",
    name: "Scanner",
    root: { h1: "Market Scanner", up: 2 },
    ready: (t) => /Run Scan/.test(t) && /Select a signal/.test(t),
    steps: [
      {
        name: "specific symbols",
        run: seq(
          clickText('button[role="combobox"]', "Filters & list"),
          clickText('[role="option"]', "Specific symbols"),
          typeInto('textarea[placeholder^="…or paste symbols"]', "AAPL, MSFT, NVDA, AMZN, META, GOOGL, TSLA, JPM"),
        ),
        ready: (t) => /8 symbols to scan/.test(t),
      },
      {
        name: "Price Above 200",
        run: seq(
          clickText('button[role="combobox"]', "Select a signal", { prefix: true }),
          clickText('[role="option"]', "Price Above"),
          typeInto('input[placeholder="e.g. 150"]', "200"),
          clickText("button", "Add condition"),
        ),
        ready: (t) => /price_above: 200/.test(t),
      },
      {
        name: "run the scan",
        run: clickText("button", "Run Scan"),
        ready: (t) => /Scan results \(\d+ match/.test(t) && !/Scanning/.test(t),
      },
      {
        // "Open in Charts" on a result (viz/scan-chart/, docs/scan-to-charts-plan.md): Charts opens the scan's own
        // view, the engine's daily bars with the strip, and its verdict must be the scan's. Back returns to the
        // Scanner with its results. Read only: the view asks scanner-actions.getIndicatorSeries.
        name: "open a result in Charts: the scan's view, then back",
        run: seq(
          clickSel('[data-testid="sa-open-scan-in-charts"]'),
          scanViewShows(
            (v) =>
              /Back to Scanner/.test(v.text) &&
              /Daily\s*· read/.test(v.text) &&
              /price_above: 200/.test(v.text) &&
              /Passes the scan on the bars marked below/.test(v.text) &&
              v.charts.length === 1 && v.charts[0].tf === "1d" && v.charts[0].canvases > 0,
            "one daily chart that passes the scan",
          ),
          clickSel('[data-testid="scan-chart-back"]'),
        ),
        ready: (t) => /Scan results \(\d+ match/.test(t),
      },
      {
        // "Create alerts…" (viz/scan-alerts.ts): one alert for each of the 8 scanned, less any you
        // already have. Read only: nothing is pressed but the choices, and the dialog is closed.
        name: "create alerts: everything scanned (nothing created)",
        run: seq(
          clickText("button", "Create alerts…"),
          clickSel('[data-testid="scan-alerts-which-all"]'),
          dialogShows((t) => {
            const m = t.match(/(\d+) new alerts?(?:; (\d+) (?:is|are) skipped)?/);
            return /Create alerts from this scan/.test(t) && /Everything scanned \(8\)/.test(t) && !/checking which ones/.test(t) && !!m && +m[1] + +(m[2] ?? 0) === 8;
          }, "8 alerts for the 8 scanned"),
        ),
        ready: (t) => /Scan results \(\d+ match/.test(t),
      },
      {
        name: "create alerts: one nightly scan alert (nothing saved)",
        run: seq(
          clickSel('[data-testid="scan-alerts-how-nightly"]'),
          dialogShows((t) => /It keeps this list of names/.test(t) && /Save scan alert/.test(t) && /all 8 stocks/.test(t), "the nightly scan alert's note"),
          closeDialog,
        ),
        ready: (t) => /Scan results \(\d+ match/.test(t),
      },
      {
        // Viz's ready-made template (viz/scanner-templates.ts). Loading it only
        // fills the conditions and switches to Ratio pairs: nothing is run or saved.
        name: "ready-made template: pairs daily below / weekly above 50",
        run: seq(
          clickText('[data-testid="scanner-template-select"]', "Load template…"),
          clickText('[role="option"]', "Pairs: daily below 50, weekly above 50 (HARSI + RSI)"),
          clickText('[data-testid="scanner-template-load"]', "Load"),
        ),
        ready: (t) =>
          /Pairs from/.test(t) &&
          /harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] < 0/.test(t) &&
          /harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] > 0/.test(t) &&
          /rsi\(14\)\[-1\] < 50/.test(t) &&
          /rsi\(14\)\[-1\] > 50/.test(t),
      },
      {
        // The opposite setup replaces the conditions above when loaded: daily > 0 / > 50,
        // then weekly < 0 / < 50, in that order (the first template has them the other way round).
        name: "ready-made template: pairs daily above / weekly below 50",
        run: seq(
          clickText('[data-testid="scanner-template-select"]', "Load template…"),
          clickText('[role="option"]', "Pairs: daily above 50, weekly below 50 (HARSI + RSI)"),
          clickText('[data-testid="scanner-template-load"]', "Load"),
        ),
        ready: (t) =>
          /Pairs from/.test(t) &&
          /1d \(Daily\)[\s\S]*harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] > 0[\s\S]*rsi\(14\)\[-1\] > 50[\s\S]*1wk \(Weekly\)[\s\S]*harsi_charts_rsi\(timeperiod=14, candle_smoothing=1\)\[-1\] < 0[\s\S]*rsi\(14\)\[-1\] < 50/.test(t),
      },
    ],
  },
  {
    // Its timeframe and channel tabs, and "Test Channel" (it only resolves
    // which channel AAPL routes to). Save, copy and "Send Test Message" post to
    // real Discord or change the config: never pressed, refused in viz, and
    // blocked in the old tab (blockOldSaves).
    path: "/discord",
    name: "DiscordChannels",
    root: { h1: "Discord Channel Management", up: 1 },
    ready: (t) => /Configured Channels/.test(t) && /Webhook URL|No economy channels/.test(t),
    steps: [
      ...["Daily", "Weekly", "Monthly", "Special Channels", "Economy Channels"].map((t) => ({ name: `${t} tab`, run: tab(t) })),
      {
        name: "Test Channel AAPL",
        run: seq(typeInto('input[placeholder="e.g. AAPL, MSFT, XOM"]', "AAPL"), clickText("button", "Test Channel")),
        ready: (t) => /Economy:\s*\S/.test(t) || /Could not determine/.test(t),
      },
    ],
  },
  {
    // The create form isn't submitted; no card's save, delete or test is pressed.
    path: "/discord/custom",
    name: "CustomChannels",
    root: { h1: "Custom Discord Channels", up: 2 },
    ready: (t) => /Existing channels/.test(t) && (/No custom channels yet/.test(t) || /Delete/.test(t.split("Existing channels")[1] ?? "")),
  },
  {
    path: "/discord/tickers",
    name: "TickerChannels",
    root: { h1: "Ticker Discord Channels", up: 2 },
    ready: (t) => /Existing channels/.test(t) && (/No ticker channels yet/.test(t) || /Delete/.test(t.split("Existing channels")[1] ?? "")),
  },
];

// A section path in viz: the query string goes in the real URL, before the
// hash (client/src/stock-alerts/lib/nav.tsx).
function vizUrl(sectionPath) {
  const [p, q] = sectionPath.split("?");
  return `${BASE}/${q ? `?${q}` : ""}#/stock-alerts${p === "/" ? "" : p}`;
}

/** Calls one of the READ_ACTIONS through viz's bridge (plain JSON results only). */
async function callRead(module, fn, args) {
  if (!READ_ACTIONS.has(`${module}.${fn}`)) throw new Error(`${module}.${fn} is not a read action`);
  const r = await fetch(`${BASE}/api/sa/${module}/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders() },
    body: JSON.stringify({ args }),
  });
  const body = JSON.parse(await r.text()); // a long call starts with heartbeat spaces
  if (body.error) throw new Error(`${module}.${fn}: ${body.error}`);
  return body.result;
}

/** The inbox badge's text from the API (components/inbox/inbox-nav-badge.tsx's count). */
async function expectedBadge() {
  const d = await callRead("inbox-actions", "listInboxChannels", []);
  const n = d.channels.length === 0 ? d.allUnreadCount : d.channels.reduce((s, c) => s + (c.muted ? 0 : c.unreadCount), 0);
  return n <= 0 ? "" : n > 99 ? "99+" : String(n);
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

async function snapshotStores() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const r = await fetch(BASE + p, { headers: authHeaders() });
      const j = await r.json();
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort().join("\n");
    } catch (e) {
      out[p] = `unreadable: ${e.message}`;
    }
  }
  return out;
}

async function guard(page, refused, saves = null) {
  const cdp = await page.createCDPSession();
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
  cdp.on("Fetch.requestPaused", async (ev) => {
    const { requestId, request } = ev;
    const m = request.url.match(/\/api\/sa\/([^/?]+)\/([^/?]+)/);
    const ok = request.method === "GET" || request.method === "HEAD" || (request.method === "POST" && ((m && READ_ACTIONS.has(`${m[1]}.${m[2]}`)) || READ_POSTS.test(request.url)));
    if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
    if (saves && m && `${m[1]}.${m[2]}` === SAVE_ACTION) {
      saves.push(await postBody(cdp, ev));
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    }
    refused.push(`${request.method} ${request.url.replace(BASE, "")}`);
    return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
}

async function postBody(cdp, { requestId, request }) {
  if (request.postData) return request.postData;
  if (!request.hasPostData) return "";
  return cdp.send("Fetch.getRequestPostData", { requestId }).then((r) => r.postData, () => "");
}

// The old site's tab: Next server actions POST to the page's own URL, so they
// can't be told apart by path. Any POST that carries alert conditions, except
// a scan (it has maxTickers), is blocked and its body kept.
//
// On the Discord pages every save, copy and test send would reach real Discord
// or its config, so there only the checker's own reads may leave: no
// arguments, the ticker it resolves ("AAPL"), or a lone React Query context
// (a page passing an action straight to useQuery; a mutation's context has a
// mutationKey instead). Anything else is blocked and kept in \`discordBlocked\`.
async function blockOldSaves(page, saves, discordBlocked) {
  const cdp = await page.createCDPSession();
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  cdp.on("Fetch.requestPaused", async (ev) => {
    const { requestId, request } = ev;
    if (request.method === "POST") {
      const body = await postBody(cdp, ev);
      if (body.includes('"conditions"') && !body.includes('"maxTickers"')) {
        saves.push(body);
        return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
      }
      if (new URL(request.url).pathname.startsWith("/discord")) {
        let args = null;
        try { args = JSON.parse(body); } catch {}
        const plain = JSON.stringify(args);
        const queryCtx = Array.isArray(args) && args.length === 1 && !!args[0] && typeof args[0] === "object" && "queryKey" in args[0];
        if (!(plain === "[]" || plain === '["AAPL"]' || queryCtx)) {
          discordBlocked.push(`${new URL(request.url).pathname} ${body.slice(0, 120)}`);
          return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
        }
      }
    }
    return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
  });
}

// The first argument of a captured save, from viz's bridge ({ args }, wire
// codec) or a Next server action (an array; undefined spelled "$undefined").
function saveArg(body, viz) {
  const plain = (v) => {
    if (v === "$undefined") return undefined;
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(plain);
    if (typeof v["__sa$"] === "string") return v["__sa$"] === "u" ? undefined : v.v;
    const o = {};
    for (const k of Object.keys(v).sort()) {
      const x = plain(v[k]);
      if (x !== undefined) o[k] = x;
    }
    return o;
  };
  try {
    const j = JSON.parse(body);
    return plain(viz ? j.args : j)[0];
  } catch {
    return null;
  }
}

// The text of a page's root, without chart axes and legends (their tick labels
// depend on the chart's width, which differs between the two layouts).
const textOf = (page, root) =>
  page.evaluate((r) => {
    const el =
      typeof r === "string"
        ? document.querySelector(r)
        : (() => {
            let el = [...document.querySelectorAll("h1")].find((h) => h.textContent.trim() === r.h1);
            for (let i = 0; el && i < (r.up ?? 2); i++) el = el.parentElement;
            return el;
          })();
    if (!el) return "";
    const clone = el.cloneNode(true);
    // [data-viz-only]: viz's own controls (the Inbox's Pop out buttons), which the old site lacks.
    clone.querySelectorAll("svg, .recharts-legend-wrapper, .recharts-tooltip-wrapper, [data-viz-only]").forEach((n) => n.remove());
    clone.style.position = "absolute";
    clone.style.left = "-99999px";
    document.body.appendChild(clone);
    const t = clone.innerText;
    clone.remove();
    return t.replace(/\s+/g, " ").trim();
  }, root);

async function waitFor(page, fn, ms = 60000, label = "") {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    // A page that reloads itself (viz does after a deploy) destroys the
    // execution context mid-call: keep polling.
    if (await fn().catch(() => false)) return true;
    await sleep(500);
  }
  console.log(`  (timed out waiting for ${label})`);
  return false;
}

// Live values: the scheduler's clock ticks per second in each tab on its own
// phase, and its "pending" rows show times that move with the minute. Two
// texts that differ only in clock times at most 90 s apart count as equal.
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
function clockOnlyDiffs(a, b) {
  const x = a.split(" "), y = b.split(" ");
  if (x.length !== y.length) return -1;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    const m1 = x[i].match(CLOCK), m2 = y[i].match(CLOCK);
    if (!m1 || !m2) return -1;
    const s = (m) => (Number(m[1]) % 12) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
    const d = Math.abs(s(m1) - s(m2));
    if (Math.min(d, 43200 - d) > 90) return -1;
    n++;
  }
  return n;
}

/** Same text in both tabs, sampled at the same moment; retried for clocks and refetches. */
async function compare(p, label, nu, old) {
  let a = "", b = "", live = -1;
  for (let i = 0; i < 8; i++) {
    [a, b] = await Promise.all([textOf(nu, p.root), textOf(old, p.root)]);
    if (a && a === b) break;
    await sleep(900 + 130 * i); // a different phase against each tab's clock every try
  }
  if (a && a !== b) live = clockOnlyDiffs(a, b);
  let detail = `${a.split(" ").length} words${live > 0 ? `, ${live} live clock value(s) within 90 s` : ""}`;
  if (!a || (a !== b && live < 0)) {
    const x = a.split(" "), y = b.split(" ");
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    detail = !a ? "new page has no text" : `first difference at word ${i}: new "${x.slice(Math.max(0, i - 3), i + 12).join(" ")}" vs old "${y.slice(Math.max(0, i - 3), i + 12).join(" ")}"`;
  }
  check(`${label}: same as the old site`, !!a && (a === b || live > 0), detail);
  const file = label.replace(/[^\w]+/g, "-");
  // One at a time, in front: a background tab's screenshot can wait forever for a frame.
  for (const [pg, side] of [[nu, "new"], [old, "old"]]) {
    await pg.bringToFront();
    await pg.screenshot({ path: path.join(OUT, `${side}-${file}.png`) });
  }
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  acceptInsecureCerts: true,
  // Both tabs keep running their timers while the other one is in front.
  args: ["--ignore-certificate-errors", "--window-size=1440,900", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", ...(process.env.CI ? ["--no-sandbox"] : [])],
  defaultViewport: { width: 1440, height: 900 },
  protocolTimeout: 180000,
});

await signInContext(browser.defaultBrowserContext());

try {
  const before = await snapshotStores();
  const page = await browser.newPage();
  const consoleErrors = [];
  const saFailures = [];
  const refused = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  const badResponses = [];
  const streams = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/sa/inbox/stream")) streams.push(`${r.status()} ${r.headers()["content-type"] ?? ""}`);
    if (r.url().includes("/api/sa/") && r.status() !== 200) saFailures.push(`${r.status()} ${r.url().replace(BASE, "")}`);
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url().replace(BASE, "")}`);
  });
  const vizSaves = [];
  const oldSaves = [];
  const oldDiscordBlocked = [];
  await guard(page, refused, vizSaves);
  const old = NO_OLD ? null : await browser.newPage();
  if (old) {
    await old.setViewport({ width: 1440, height: 900 });
    await blockOldSaves(old, oldSaves, oldDiscordBlocked);
  }
  const alertsBefore = (await callRead("alert-actions", "listAlertsPaginated", [1, 1])).totalCount;

  // VERIFY_PAGES=Name,Name checks only those pages (the chrome checks always run).
  const only = process.env.VERIFY_PAGES?.split(",");
  for (const p of PAGES.filter((x) => !only || only.includes(x.name))) {
    const at = typeof p.path === "function" ? await p.path() : p.path;
    if (!NO_OLD && p.vizOnly) continue; // no old-site page (the Lists page)
    if (NO_OLD) {
      // viz alone: the page and each of its steps render their data.
      await page.goto(vizUrl(at), { waitUntil: "domcontentloaded" });
      const ready = await waitFor(page, async () => p.ready(await textOf(page, p.root)), p.loadMs ?? 90000, `${p.name} data`);
      check(`${p.name}: renders its data`, ready);
      if (!ready) continue;
      await sleep(p.settle ?? 1500);
      await page.screenshot({ path: path.join(OUT, `new-${p.name.replace(/[^\w]+/g, "-")}.png`) });
      for (const s of p.steps ?? []) {
        const label = `${p.name} › ${s.name}`;
        try {
          await s.run(page);
        } catch (e) {
          check(`${label}: step runs`, false, e.message);
          break;
        }
        const r1 = await waitFor(page, async () => (s.ready ?? p.ready)(await textOf(page, p.root)), 60000, label);
        check(`${label}: renders`, r1);
        await sleep(1500);
      }
      continue;
    }
    await Promise.all([page.goto(vizUrl(at), { waitUntil: "domcontentloaded" }), old.goto(OLD + at, { waitUntil: "domcontentloaded" })]);
    const [ready, oldReady] = await Promise.all([
      waitFor(page, async () => p.ready(await textOf(page, p.root)), p.loadMs ?? 90000, `${p.name} data`),
      waitFor(old, async () => p.ready(await textOf(old, p.root)), p.loadMs ?? 90000, `old ${p.name}`),
    ]);
    check(`${p.name}: renders its data`, ready);
    if (!oldReady) {
      check(`${p.name}: old site page loaded`, false);
      continue;
    }
    await sleep(p.settle ?? 1500);
    await compare(p, p.name, page, old);

    for (const s of p.steps ?? []) {
      const label = `${p.name} › ${s.name}`;
      try {
        for (const pg of [page, old]) {
          await pg.bringToFront();
          await s.run(pg);
        }
      } catch (e) {
        check(`${label}: step runs`, false, e.message);
        break;
      }
      const isReady = s.ready ?? p.ready;
      const [r1, r2] = await Promise.all([
        waitFor(page, async () => isReady(await textOf(page, p.root)), 60000, label),
        waitFor(old, async () => isReady(await textOf(old, p.root)), 60000, `old ${label}`),
      ]);
      if (!r1 || !r2) check(`${label}: renders`, false, `${r1 ? "" : "new "}${r2 ? "" : "old"} not ready`);
      await sleep(1500);
      await compare(p, label, page, old);
    }
  }
  // The blocked saves (Add Alert, then the pre-filled Add Alert): the same alert from both sites.
  const savePages = PAGES.filter((x) => (!only || only.includes(x.name)) && x.steps?.some((st) => /save blocked/.test(st.name))).map((x) => x.name);
  savePages.forEach((name, i) => {
    if (NO_OLD) {
      // viz alone: the save was pressed, refused, and carried an alert.
      const b = vizSaves.length === savePages.length ? saveArg(vizSaves[i], true) : null;
      check(`${name}: the save sends an alert (blocked)`, !!b?.ticker, b ? `${b.ticker} ${b.timeframe}: "${b.name}"` : `${vizSaves.length} save(s)`);
      return;
    }
    const a = oldSaves.length === savePages.length ? saveArg(oldSaves[i], false) : null;
    const b = vizSaves.length === savePages.length ? saveArg(vizSaves[i], true) : null;
    const same = !!a && JSON.stringify(a) === JSON.stringify(b);
    check(
      `${name}: the save sends the same alert as the old site (blocked in both)`,
      same,
      same
        ? `${a.ticker} ${a.timeframe}${a.triggerOnChange ? ", once per setup" : ""}: ${a.conditions?.condition_1?.conditions?.length} conditions, "${a.name}"`
        : `old ${oldSaves.length} save(s) ${JSON.stringify(a)} / viz ${vizSaves.length} ${JSON.stringify(b)}`,
    );
    if (!same) for (const [k, v] of [["old", oldSaves], ["viz", vizSaves]]) console.log(`  ${k} save bodies: ${v.map((x) => x.slice(0, 600)).join(" || ")}`);
  });

  let oldBadge = null;
  if (old) {
    check("old site: no Discord save, copy or test send attempted (blocked if it were)", oldDiscordBlocked.length === 0, oldDiscordBlocked.slice(0, 3).join(" | "));

    // The old site's sidebar Inbox badge, to compare with viz's below.
    await old.goto(OLD + "/exchange-hours", { waitUntil: "domcontentloaded" });
    await waitFor(old, async () => /NYSE/.test(await textOf(old, { h1: "Exchange Hours" })), 60000, "old exchange hours");
    await sleep(3000); // the badge follows the channels query
    oldBadge = await old.evaluate(() => document.querySelector('[data-sidebar="menu-badge"]')?.textContent.trim() ?? "");
    await old.close();
  }
  await page.bringToFront();

  // ── section chrome ──
  await page.goto(`${BASE}/#/stock-alerts`, { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /Active Alerts/.test(await textOf(page, '[class*="@container/main"]')), 60000, "dashboard");
  const nav = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="nav-stock-alerts"]');
    return el ? { text: el.textContent.trim(), cls: el.className } : null;
  });
  check("top nav has Stock Alerts", !!nav && nav.text.includes("Stock Alerts"), nav?.text ?? "missing");
  const side = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="sa-sidebar"] a')].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href"), external: a.target === "_blank", current: a.getAttribute("aria-current") })),
  );
  // The ported pages, plus the viz-only ones (no old-site page to compare with).
  const VIZ_ONLY_PAGES = ["/breadth", "/direction", "/alerts/screens"];
  check("sidebar lists 21 pages", side.length === 21, `${side.length}`);
  const dash = side.find((s) => s.text === "Dashboard");
  check("sidebar: Dashboard is in viz and current", !!dash && !dash.external && dash.current === "page" && /#\/stock-alerts$/.test(dash.href), JSON.stringify(dash));
  const inViz = side.filter((s) => !s.external);
  const sidebarPages = PAGES.filter((p) => p.sidebar !== false);
  const want = [...sidebarPages.map((p) => p.path.split("?")[0]), ...VIZ_ONLY_PAGES].map((p) => vizUrl(p).replace(`${BASE}/`, ""));
  check(
    `sidebar: the ${sidebarPages.length} ported pages and ${VIZ_ONLY_PAGES.length} viz-only pages open in viz`,
    inViz.length === want.length && want.every((w) => inViz.some((s) => s.href.endsWith(w))),
    inViz.map((s) => s.href).join(" "),
  );
  const ext = side.filter((s) => s.external);
  const rest = 21 - want.length;
  check(rest ? `sidebar: the other ${rest} open the old site` : "sidebar: no page links out to the old site", ext.length === rest && ext.every((s) => s.href.startsWith("https://stockalertappkovich.com/")), `${ext.length} external`);

  // An unknown path inside the section (every page is ported since P6), then
  // back via the sidebar: the query string must be cleared (wouter's own
  // navigate keeps it).
  await page.goto(`${BASE}/?probe=1#/stock-alerts/no-such-page`, { waitUntil: "domcontentloaded" });
  const notMoved = await waitFor(page, async () => !!(await page.$('[data-testid="sa-not-moved"]')), 20000, "not-moved page");
  check("unknown path shows the old-site link", notMoved);
  await page.click('[data-testid="sa-nav-dashboard"]');
  await sleep(800);
  const after = await page.evaluate(() => ({ search: location.search, hash: location.hash }));
  check("sidebar link navigates and clears the query", after.search === "" && after.hash === "#/stock-alerts", JSON.stringify(after));
  const back = await waitFor(page, async () => /Active Alerts/.test(await textOf(page, '[class*="@container/main"]')), 20000, "dashboard after nav");
  check("dashboard renders after in-app navigation", back);
  await page.click('[data-testid="sa-nav-scheduler-status"]');
  const sched = await waitFor(page, async () => /NYSE/.test(await textOf(page, { h1: "Scheduler Status" })), 30000, "scheduler after nav");
  check("sidebar link to a P2 page renders it", sched);

  // The alert app's old paths redirect into Alert Monitoring's tabs (P4).
  // The old /discord/<timeframe> paths open that tab of Discord Channels (P6).
  for (const [from, to, at, label] of [
    ["/alerts/history?ticker=AAPL", "?tab=by-ticker&ticker=AAPL", "/alerts/audit", "Alert Monitoring"],
    ["/alerts/health", "?tab=errors", "/alerts/audit", "Alert Monitoring"],
    ["/discord/weekly", "?tf=weekly", "/discord", "Discord Channels"],
  ]) {
    await page.goto(vizUrl(from), { waitUntil: "domcontentloaded" });
    const landed = await waitFor(page, () => page.evaluate((q, h) => location.hash === h && location.search === q, to, `#/stock-alerts${at}`), 20000, `redirect ${from}`);
    const where = await page.evaluate(() => location.search + location.hash);
    check(`${from} redirects to ${label} ${to}`, landed, where);
  }
  // …and that tab is the one shown.
  const weeklyShown = await waitFor(page, async () => /Configure Weekly Channels/.test(await textOf(page, { h1: "Discord Channel Management", up: 1 })), 30000, "weekly tab");
  check("Discord Channels opens on the timeframe from ?tf=", weeklyShown);

  // ── cross-links (P7) ──
  // "Open in Charts" on an alert row: Charts opens its ticker as a research view.
  const openFrom = async (selector, source) => {
    const el = await page.$(selector);
    if (!el) return { ok: false, ticker: "", banner: "no link" };
    const ticker = await el.evaluate((b) => (b.getAttribute("aria-label") ?? "").replace(/^Open | on Charts$/g, ""));
    await el.click();
    const ok = await waitFor(
      page,
      () => page.evaluate((t) => location.hash === "#/" && (document.querySelector('[data-testid="research-view-label"]')?.textContent ?? "").includes(t), ticker),
      60000,
      `charts from ${source}`,
    );
    const banner = await page.evaluate(() => document.querySelector('[data-testid="research-view-label"]')?.textContent ?? "");
    return { ok: ok && banner.includes(`Stock Alerts ${source}`), ticker, banner };
  };
  await page.goto(vizUrl("/alerts"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => !!(await page.$('tbody [data-testid="sa-open-in-charts"]')), 60000, "alert row chart link");
  const fromRow = await openFrom('tbody [data-testid="sa-open-in-charts"]', "Alerts");
  // The row's ticker and the banner are yours: named only with SHOW_NAMES (ci-redact.ts; the log is public).
  check(`Alerts row "Open in Charts" opens ${SHOW_NAMES && fromRow.ticker ? fromRow.ticker : "its ticker"} on Charts`, fromRow.ok, hidden(fromRow.banner));

  // "Create alert" on Charts: Add Alert opens with that symbol, and the pre-fill clears the URL.
  const createBtn = await page.$('[data-testid="charts-create-alert"]');
  if (createBtn) await createBtn.click();
  const prefilled =
    !!createBtn &&
    (await waitFor(page, () => page.evaluate(() => location.hash === "#/stock-alerts/alerts/add" && location.search === "" && /Selected: \S+ - /.test(document.body.innerText)), 60000, "add alert pre-filled"));
  const selected = await page.evaluate(() => /Selected: ([^\n]+)/.exec(document.body.innerText)?.[1] ?? "");
  check(`Charts "Create alert" opens Add Alert with ${SHOW_NAMES && fromRow.ticker ? fromRow.ticker : "the symbol"}`, prefilled && selected.toUpperCase().startsWith(`${fromRow.ticker.split("/")[0]} - `), selected ? hidden(selected) : "nothing selected");

  // "Open in Charts" on an inbox card, when the Starred view has one (no other view is opened: it would mark alerts read).
  await page.goto(vizUrl("/inbox?view=starred"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /Starred/.test(await textOf(page, '[class*="grid-cols-[15rem_minmax(0,1fr)]"]')), 30000, "starred view");
  await sleep(2000);
  if (await page.$('[data-inbox-card] [data-testid="sa-open-in-charts"]')) {
    const fromCard = await openFrom('[data-inbox-card] [data-testid="sa-open-in-charts"]', "Inbox");
    check(`Inbox card "Open in Charts" opens ${SHOW_NAMES ? fromCard.ticker : "its ticker"} on Charts`, fromCard.ok, hidden(fromCard.banner));
  } else console.log("  (no starred alert: the inbox card's chart link isn't checked)");

  // ── Inbox timeframe colours (docs/inbox-timeframe-colors-plan.md) ──
  // The Starred view again (the card check above left for Charts). Colours are
  // compared with the filter's own dots, so no colour value is written here.
  await page.goto(vizUrl("/inbox?view=starred"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => !!(await page.$('[data-testid="inbox-tf-monthly"]')), 30000, "timeframe filter");
  await sleep(2000);
  const tfDots = await page.evaluate(() =>
    Object.fromEntries(
      ["hourly", "daily", "weekly", "monthly"].map((tf) => {
        const d = document.querySelector(`[data-testid="inbox-tf-${tf}"] [data-testid="inbox-tf-dot"]`);
        return [tf, d && d.getAttribute("data-timeframe") === tf ? getComputedStyle(d).backgroundColor : null];
      })
    )
  );
  const dotColours = Object.values(tfDots);
  check("Inbox filter: each timeframe chip has its own coloured dot", dotColours.every(Boolean) && new Set(dotColours).size === 4, JSON.stringify(tfDots));
  const readTfCards = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-inbox-card]")].map((card) => {
        const tag = card.querySelector('[data-testid="inbox-tf-tag"]');
        const stripe = card.querySelector('[data-testid="inbox-card-stripe"]');
        return {
          id: card.getAttribute("data-inbox-card"),
          tag: tag ? [tag.textContent.trim().toLowerCase(), tag.getAttribute("data-timeframe")] : null,
          stripe: stripe ? [stripe.getAttribute("data-stripe"), getComputedStyle(stripe).backgroundColor] : null,
        };
      })
    );
  const tfCards = await readTfCards();
  if (tfCards.length > 0) {
    const tagged = tfCards.filter((c) => c.tag);
    const badTag = tagged.filter((c) => !(c.tag[0] === c.tag[1] && c.tag[1] in tfDots));
    check(`Inbox cards: ${tagged.length} of ${tfCards.length} starred carry a timeframe tag that names its timeframe`, tagged.length > 0 && badTag.length === 0, JSON.stringify(badTag.slice(0, 3)));
    const badStripe = tfCards.filter((c) => !c.stripe || (c.stripe[0] === "timeframe" && c.stripe[1] !== tfDots[c.tag?.[1]] && c.tag));
    check("Inbox cards: stripes follow the timeframe colour (the default)", badStripe.length === 0 && tfCards.some((c) => c.stripe?.[0] === "timeframe"), JSON.stringify(badStripe.slice(0, 3)));
  } else console.log("  (no starred alert: only the filter's dots are checked)");
  // The setting (this browser's localStorage only): Channel, then back.
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Notifications")?.click());
  const settingShown = await waitFor(page, async () => !!(await page.$('[data-testid="inbox-card-color-channel"]')), 10000, "card stripe setting").catch(() => false);
  const startsOn = await page.evaluate(() => document.querySelector('[data-testid="inbox-card-color-timeframe"]')?.getAttribute("data-state"));
  check('Inbox "Card stripe" setting is there and starts on Timeframe', settingShown && startsOn === "on", String(startsOn));
  if (settingShown && tfCards.length > 0) {
    await page.click('[data-testid="inbox-card-color-channel"]');
    await sleep(500);
    const asChannel = await readTfCards();
    check('Inbox "Card stripe: Channel" switches every stripe to its channel', asChannel.every((c) => c.stripe && c.stripe[0] !== "timeframe"));
    await page.click('[data-testid="inbox-card-color-timeframe"]');
    await sleep(300);
  }
  await page.keyboard.press("Escape");

  // ── Inbox pop-out (docs/inbox-popout-plan.md) ──
  // The Starred view only, as everywhere here: an unfiltered view marks alerts read.
  await page.goto(vizUrl("/inbox?view=starred"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => !!(await page.$('[data-testid="inbox-popout"]')), 60000, "pop out button");
  const keepOnTopShown = await page.evaluate(() => ({ supported: "documentPictureInPicture" in window, shown: !!document.querySelector('[data-testid="inbox-keep-on-top"]') }));
  check("Inbox has Pop out, and Keep on top where the browser supports it", keepOnTopShown.supported === keepOnTopShown.shown, JSON.stringify(keepOnTopShown));
  // The pop-out's own URL in a guarded page of pop-out size (the button opens
  // the same URL in a named window; a window it opened couldn't be guarded
  // before its first request).
  const pop = await browser.newPage();
  await guard(pop, refused);
  pop.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`pop-out: ${m.text()}`); });
  await pop.setViewport({ width: 460, height: 800 });
  await pop.goto(`${BASE}/?popout=inbox&view=starred#/stock-alerts/inbox`, { waitUntil: "domcontentloaded" });
  const popReady = await waitFor(pop, () => pop.evaluate(() => !!document.querySelector('[data-testid="inbox-popout-return"]') && document.querySelector("h1")?.textContent.includes("Starred")), 60000, "pop-out");
  const popInfo = await pop.evaluate(() => ({
    title: document.title,
    vizChrome: !!document.querySelector('[data-testid="nav-tabs"], [data-testid="stock-alerts-section"], [data-testid="sa-sidebar"]'),
    picker: !!document.querySelector('[aria-label="Channel"]'),
    channelColumn: !!document.querySelector("aside"),
    popOutButton: !!document.querySelector('[data-testid="inbox-popout"], [data-testid="inbox-keep-on-top"]'),
  }));
  check(
    "pop-out window shows only the Inbox, compact (channel dropdown), titled with the inbox",
    popReady && !popInfo.vizChrome && popInfo.picker && !popInfo.channelColumn && !popInfo.popOutButton && /Inbox · Stock Alerts$/.test(popInfo.title),
    JSON.stringify(popInfo),
  );
  await pop.screenshot({ path: path.join(OUT, "new-inbox-popout.png") });
  // The main window hears it (and goes quiet while it's open).
  await page.bringToFront();
  await sleep(1500);
  const menuText = async () => {
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Notifications")?.click());
    await waitFor(page, async () => !!(await page.$('[data-testid="inbox-quiet-while-popped-out"]')), 10000, "notifications menu");
    const t = await page.evaluate(() => document.querySelector('[data-testid="inbox-quiet-while-popped-out"]')?.parentElement?.textContent ?? "");
    await page.keyboard.press("Escape");
    await sleep(300);
    return t;
  };
  const whileOpen = await menuText();
  await pop.close();
  await sleep(1500);
  const afterClose = await menuText();
  check("main window knows the pop-out is open, and when it closes", /open now/.test(whileOpen) && !/open now/.test(afterClose), `open: ${/open now/.test(whileOpen)}, after close: ${/open now/.test(afterClose)}`);

  // ── Breadth (docs/breadth-plan.md: viz-only, read-only) ──
  // Default settings: by sector, the 200-day SMA, stocks only.
  await page.evaluate(() => localStorage.removeItem("stock-alerts:breadth:v1"));
  // Nightly Screens (viz-only): viz's old Screen Alerts page. Reading it marks
  // nothing read; Run now, the switches and Mark read are left alone.
  await page.goto(`${BASE}/#/alerts`, { waitUntil: "domcontentloaded" });
  const screensReady = await waitFor(page, async () => /Your screens \(\d+\)/i.test(await textOf(page, '[data-testid="alerts-list"]')), 60000, "nightly screens");
  check("the old Screen Alerts address opens Nightly Screens", screensReady && /#\/stock-alerts\/alerts\/screens$/.test(page.url()), page.url());
  check("Nightly Screens: every result has reached the Inbox", !(await page.$('[data-testid="alerts-inbox-waiting"]')), await textOf(page, '[data-testid="alerts-inbox-waiting"]').catch(() => ""));

  {
    // ── Lists (docs/valuation-alerts-and-lists-plan.md L4) ──
    // The old Portfolios address opens Lists, and a page's list picker offers every saved list and the Book's three.
    // Counts only; the picker is opened and closed, nothing picked.
    const r = await fetch(`${BASE}/api/lists?book=1&symbols=0`, { headers: authHeaders() }).then((x) => x.json()).catch((e) => ({ error: e.message }));
    const want = r.error || !Array.isArray(r.lists) ? null : 1 + (r.book?.length ?? 0) + r.lists.length;
    // The auto baskets (server/lists/auto.ts): built on the server by the browser's rule, folded by kind on the Lists page
    // and in the picker (a group's rows only once opened or searched, so the picker's rows above don't count them).
    const ra = await fetch(`${BASE}/api/lists?auto=1&symbols=0`, { headers: authHeaders() }).then((x) => x.json()).catch((e) => ({ error: e.message }));
    const autoN = Array.isArray(ra.auto) ? ra.auto.length : null;
    check("the server builds the auto baskets as lists", autoN !== null && autoN > 0 && !ra.autoError, `${autoN ?? "?"} auto baskets${ra.autoError || ra.error ? `: ${scrub(String(ra.autoError ?? ra.error))}` : ""}`);
    await page.goto(vizUrl("/portfolios"), { waitUntil: "domcontentloaded" });
    const listsOpen = await waitFor(page, async () => !!(await page.$('[data-testid="lists-page"]')), 60000, "lists page");
    check("the old Portfolios address opens Lists", listsOpen && /#\/stock-alerts\/lists$/.test(page.url()), page.url().replace(BASE, ""));
    const autoGroups = await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="lists-auto-group"]').length > 0), 30000, "auto basket groups")
      .then(() => page.evaluate(() => ({ groups: document.querySelectorAll('[data-testid="lists-auto-group"]').length, open: document.querySelectorAll('[data-testid="lists-auto-group"][aria-expanded="true"]').length })))
      .catch(() => ({ groups: 0, open: 0 }));
    check("Lists: the auto baskets are listed, folded by kind", autoN === 0 || (autoGroups.groups > 0 && autoGroups.open <= 1), `${autoGroups.groups} groups, ${autoGroups.open} open`);
    await page.goto(vizUrl("/alerts/delete"), { waitUntil: "domcontentloaded" });
    let rows = 0, groups = 0;
    try {
      await clickSel('[data-testid="alert-filter-list"]')(page);
      await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="alert-filter-list-opt"]').length > 0), 30000, "list picker rows");
      rows = await page.evaluate(() => document.querySelectorAll('[data-testid="alert-filter-list-opt"]').length);
      groups = await page.evaluate(() => document.querySelectorAll('[data-testid="alert-filter-list-group"]').length);
      await page.keyboard.press("Escape");
    } catch (e) {
      check("Delete Alerts' list picker opens", false, e.message);
    }
    check("Delete Alerts' list picker offers All, the Book's three and every saved list", want !== null && rows === want, `${rows} rows, ${want ?? scrub(String(r.error ?? "no lists"))} wanted`);
    check("Delete Alerts' list picker offers the auto baskets, folded", autoN === 0 || groups > 0, `${groups} auto basket groups`);
    // The server's auto baskets are the browser's: Direction Ranks' group picker (built in the browser) folds the same
    // kinds with as many baskets each. Tags and the Book aside: the browser adds the Book's two baskets ("Book: longs",
    // "Book: shorts", docs/book-baskets-plan.md) and its own tag column, the Book's lists stand for them on the server.
    // Opening the picker picks nothing.
    const groupCounts = async (testId) => page.evaluate((id) => Object.fromEntries([...document.querySelectorAll(`[data-testid="${id}-group"]`)].map((b) => [b.dataset.group, Number(b.querySelector("span:last-child")?.textContent ?? "NaN")])), testId);
    let serverGroups = {}, browserGroups = {};
    try {
      await page.goto(vizUrl("/alerts/delete"), { waitUntil: "domcontentloaded" });
      await clickSel('[data-testid="alert-filter-list"]')(page);
      await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="alert-filter-list-group"]').length > 0), 30000, "list picker groups");
      serverGroups = await groupCounts("alert-filter-list");
      await page.keyboard.press("Escape");
      await page.goto(vizUrl("/direction"), { waitUntil: "domcontentloaded" });
      await clickSel('[data-testid="direction-group"]')(page);
      await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="direction-group-group"]').length > 0), 60000, "direction picker groups");
      browserGroups = await groupCounts("direction-group");
      await page.keyboard.press("Escape");
    } catch (e) {
      check("the auto baskets' pickers open", false, scrub(String(e.message)));
    }
    const kinds = (g) => Object.keys(g).filter((k) => k !== "Auto Tag" && k !== "Book").sort();
    const differ = [...new Set([...kinds(serverGroups), ...kinds(browserGroups)])].filter((k) => serverGroups[k] !== browserGroups[k]);
    check("the server builds the browser's auto baskets (each kind, as many baskets)", autoN === 0 || (kinds(browserGroups).length > 0 && differ.length === 0),
      `${kinds(serverGroups).length} kinds on the server, ${kinds(browserGroups).length} in the browser${differ.length ? `; differ: ${differ.map((k) => `${k} ${serverGroups[k] ?? 0}/${browserGroups[k] ?? 0}`).join(", ")}` : ""}`);
  }

  {
    // ── The alert engine asked from outside the Scanner (alerts-research-setups-overlap-plan.md §8) ──
    // The Stock Screener's alert conditions list the names the Scanner lists, and
    // say which ones it couldn't answer for.
    const scanNames = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "JPM", "O", "SPG", "PLD", "AMT"];
    const scanTest = "price_above_ma: 200 (SMA)";
    const uniNames = await callRead("universe-actions", "matchUniverse", [[...scanNames, "ZZZQ-NOT-LISTED"]]).catch((e) => ({ error: e.message }));
    check(
      "a viz universe becomes alert symbols, and the unknown name is listed",
      !uniNames.error && uniNames.matched.length === scanNames.length && uniNames.unmatched.map((u) => u.ticker).join() === "ZZZQ-NOT-LISTED",
      uniNames.error ?? `${uniNames.matched.length} matched, missing: ${uniNames.unmatched.map((u) => u.ticker).join(", ")}`,
    );
    const asScreener = await callRead("alert-scan-actions", "scanTickers", [{ tickers: [...scanNames, "ZZZQ-NOT-LISTED"], timeframe: "1d", conditions: [scanTest], logic: "AND", lookbackBars: 0 }]).catch((e) => ({ error: e.message }));
    const asScanner = await callRead("scanner-actions", "runScan", [{ timeframe: TIMEFRAME_DAILY, conditions: [scanTest], combinationLogic: "AND", tickers: scanNames, lookbackDays: 0 }]).catch((e) => ({ error: e.message }));
    const nameList = (rows) => (rows ?? []).map((m) => m.ticker).sort().join(", ");
    check(
      "Stock Screener alert condition: the same names as the Scanner",
      !asScreener.error && !asScanner.error && nameList(asScreener.matches) === nameList(asScanner.data),
      asScreener.error ?? asScanner.error ?? `screener: ${nameList(asScreener.matches) || "nobody"} / scanner: ${nameList(asScanner.data) || "nobody"}`,
    );
    check(
      "Stock Screener alert condition: every name is checked or named with a reason",
      !asScreener.error && asScreener.checked === scanNames.length && asScreener.unchecked.length === 1 && !!asScreener.unchecked[0].reason && /^\d{4}-/.test(asScreener.latestBar),
      asScreener.error ?? JSON.stringify({ checked: asScreener.checked, unchecked: asScreener.unchecked, latestBar: asScreener.latestBar }),
    );
    // "How did this do before?": the same dates as the Scanner over its longest
    // look-back. A name is above its average or below it, so the two scans give
    // every trading day, and a date is a day above that follows a day below. A
    // 20-day average, because the Scanner loads 400 days: a 200-day one leaves it
    // about 80 to compare, with hardly a crossing in them.
    const above = "price_above_ma: 20 (SMA)";
    const past = await callRead("condition-history-actions", "getConditionHistory", [{ ticker: "O", timeframe: "1d", groups: [{ timeframe: "1d", conditions: [above], logic: "AND" }] }]).catch((e) => ({ error: e.message }));
    const daysOf = async (condition) => {
      const r = await callRead("scanner-actions", "runScan", [{ timeframe: TIMEFRAME_DAILY, conditions: [condition], combinationLogic: "AND", tickers: ["O"], lookbackDays: 250 }]);
      if (r.error) throw new Error(r.error);
      return new Set(r.data.map((m) => m.matchDate.slice(0, 10)));
    };
    const [up, down] = await Promise.all([daysOf(above), daysOf("price_below_ma: 20 (SMA)")]).catch((e) => [null, e.message]);
    const days = up ? [...new Set([...up, ...down])].sort() : [];
    const crossed = days.filter((d, i) => i > 0 && up.has(d) && !up.has(days[i - 1]));
    const fired = (past.fires ?? []).map((f) => f.bar.slice(0, 10)).filter((d) => d > days[0] && d <= days.at(-1)).sort();
    check(
      "How did this do before: the same dates as the Scanner's look-back",
      !past.error && !!up && days.length > 200 && crossed.length > 0 && fired.join() === crossed.join(),
      past.error ?? (up ? `${fired.length} dates, the Scanner ${crossed.length}, over ${days.length} days${fired.join() === crossed.join() ? "" : `: ${fired.join(" ")} / ${crossed.join(" ")}`}` : down),
    );
    check(
      "How did this do before: four horizons, and never more results than signals",
      !past.error && past.horizons?.map((h) => h.days).join() === "5,10,20,60" && past.horizons.every((h) => h.signal.n <= past.fires.length && h.anyDay.n > h.signal.n),
      past.error ?? JSON.stringify(past.horizons?.map((h) => [h.days, h.signal.n, h.anyDay.n])),
    );
  }

  // Research's Scanner kept its address, and the hub links the alert one.
  await page.goto(`${BASE}/#/research`, { waitUntil: "domcontentloaded" });
  const hubLinks = await waitFor(page, () => page.evaluate(() => /Reversion Scanner/.test(document.querySelector('[data-testid="all-scr-toggle-scanner"]')?.textContent ?? "") && !!document.querySelector('[data-testid="research-link-alert-scanner"]')), 60000, "Research's tools");
  check("Research lists the Reversion Scanner and links the Alert Scanner", hubLinks);
  // Market Hours and Exchange Hours: one page, each address on its own tab.
  const hoursTabs = [];
  for (const [url, key] of [[`${BASE}/#/market-hours`, "market"], [vizUrl("/exchange-hours"), "exchange"]]) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    hoursTabs.push(await waitFor(page, () => page.evaluate((k) => document.querySelector(`[data-testid="hours-tab-${k}"]`)?.getAttribute("aria-selected") === "true", key), 60000, `hours tab ${key}`));
  }
  check("Market Hours and Exchange Hours each open on their own tab", hoursTabs.every(Boolean));

  await page.goto(vizUrl("/breadth"), { waitUntil: "domcontentloaded" });
  const breadthReady = await waitFor(page, async () => (await page.$$('[data-testid="breadth-row"]')).length > 0, 120000, "breadth rows");
  const breadthRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="breadth-row"]')].map((tr) => {
        const of = (sel) => /^(\d+) of (\d+)$/.exec(tr.querySelector(sel)?.getAttribute("title") ?? "");
        const a = of('[data-testid="breadth-pct-above"]');
        const b = of('[data-testid="breadth-pct-below"]');
        return { group: tr.querySelector("button")?.textContent ?? "", names: Number(tr.querySelector("[data-names]")?.getAttribute("data-names")), above: a ? +a[1] : NaN, below: b ? +b[1] : NaN, withData: a ? +a[2] : NaN };
      }),
    );
  const bRows = await breadthRows();
  const notSum = bRows.filter((r) => r.withData > 0 && r.above + r.below !== r.withData);
  check(`Breadth: ${bRows.length} sectors, above + below = names with data (one average)`, breadthReady && bRows.length > 5 && notSum.length === 0, notSum.slice(0, 3).map((r) => JSON.stringify(r)).join(" ") || `${bRows.length} rows`);
  // The same numbers as the service.
  const svc = await callRead("breadth-actions", "getBreadth", [{ groupBy: "rbics_sector", maType: "sma", periods: [200], combine: "all", filter: { assetType: "Stocks" } }]).catch((e) => ({ error: e.message }));
  const svcRows = new Map((svc.rows ?? []).map((r) => [r.group, r]));
  const differ = bRows.filter((r) => {
    const x = svcRows.get(r.group);
    return !x || x.names !== r.names || x.above !== r.above || x.withData !== r.withData;
  });
  check("Breadth: the table matches GetBreadth", !svc.error && svcRows.size === bRows.length && differ.length === 0, svc.error ?? (differ.slice(0, 3).map((r) => r.group).join(", ") || `${svcRows.size} groups`));
  // Two averages: names above both plus names below both is at most the names with data.
  await page.click('[data-testid="breadth-period-50"]');
  const twoReady = await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="breadth-table"] thead th').length === 10), 60000, "two averages");
  await sleep(500);
  const bTwo = await breadthRows();
  const badTwo = bTwo.filter((r) => r.above + r.below > r.withData);
  check("Breadth: two averages add a column each; above both + below both <= names with data", twoReady && bTwo.length > 5 && badTwo.length === 0, badTwo.slice(0, 3).map((r) => r.group).join(", ") || `${bTwo.length} rows`);
  // Drill-down: the history chart and every member.
  const top = bTwo[0];
  await page.click('[data-testid="breadth-row"] button');
  const detailReady = await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="breadth-history-chart"] .recharts-line') && document.querySelectorAll('[data-testid="breadth-member"]').length > 0), 120000, "breadth detail");
  const bDetail = await page.evaluate(() => ({
    title: document.querySelector('[data-testid="breadth-detail"] h2')?.textContent ?? "",
    lines: document.querySelectorAll('[data-testid="breadth-history-chart"] .recharts-line').length,
    members: document.querySelectorAll('[data-testid="breadth-member"]').length,
    chartLinks: document.querySelectorAll('[data-testid="breadth-member"] [data-testid="sa-open-in-charts"]').length,
  }));
  check(
    `Breadth: ${top?.group} opens its history (3 lines) and its ${top?.names} members, each with Open in Charts`,
    detailReady && bDetail.title === top?.group && bDetail.lines === 3 && bDetail.members === top?.names && bDetail.chartLinks === bDetail.members,
    JSON.stringify(bDetail),
  );
  await page.screenshot({ path: path.join(OUT, "new-breadth.png") });
  // One percentile (breadth-universe-plan.md §5): the table's and the drill-down's are the same reading.
  const pctiles = await page.evaluate((g) => {
    const row = [...document.querySelectorAll('[data-testid="breadth-row"]')].find((tr) => tr.querySelector("button")?.textContent === g);
    return {
      table: row?.querySelector('[data-testid="breadth-percentile"]')?.textContent ?? "",
      detail: document.querySelector('[data-testid="breadth-detail-pctile"]')?.textContent ?? "",
      oneYear: document.querySelector('[data-testid="breadth-detail-pctile-1y"]')?.textContent ?? "",
    };
  }, top?.group);
  check("Breadth: the table's percentile is the drill-down's, which adds the last year's", !!pctiles.table && pctiles.table === pctiles.detail && /over the last year/.test(pctiles.oneYear), JSON.stringify(pctiles));
  // The study (§6): its tables appear, and its counts add up.
  const studyReady = await waitFor(page, async () => (await page.$$('[data-testid="breadth-study-deciles-row"]')).length === 10, 180000, "breadth study");
  const sq = { groupBy: "rbics_sector", maType: "sma", periods: [50, 200], combine: "all", filter: { assetType: "Stocks" }, detailGroup: top?.group, study: true };
  const st = await callRead("breadth-actions", "getBreadth", [sq]).catch((e) => ({ error: e.message }));
  const study = st.detail?.study;
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const decN = sum((study?.deciles ?? []).map((b) => b.readings));
  const bandN = sum((study?.bands ?? []).map((b) => b.readings));
  const withDecile = (st.detail?.members ?? []).filter((m) => m.decile != null).length;
  const todayN = sum((study?.deciles ?? []).map((b) => b.membersToday));
  check(
    "Breadth: the study's deciles and bands add up (readings, members today)",
    studyReady && !st.error && study?.deciles.length === 10 && study?.bands.length === 8 && decN > 0 && decN <= bandN && todayN === withDecile && study.breadthQuintiles.length === 5,
    st.error ?? JSON.stringify({ decN, bandN, todayN, withDecile }),
  );
  await page.keyboard.press("Escape");
  // The averages with their own extra parameters or inputs (KAMA, FRAMA's highs and lows, T3, VWMA's volume, McGinley).
  const typeRows = [];
  for (const maType of ["kama", "frama", "t3", "vwma", "mcginley"]) {
    const r = await callRead("breadth-actions", "getBreadth", [{ groupBy: "all", maType, periods: [50], combine: "all", filter: { assetType: "Stocks" } }]).catch((e) => ({ error: e.message }));
    typeRows.push({ maType, withData: r.rows?.[0]?.withData ?? 0, pct: r.rows?.[0]?.pctAbove ?? null, error: r.error });
  }
  check("Breadth: KAMA, FRAMA, T3, VWMA and McGinley each count names", typeRows.every((t) => !t.error && t.withData > 1000 && t.pct != null), typeRows.map((t) => `${t.maType} ${t.error ?? `${t.withData} (${t.pct?.toFixed(0)}%)`}`).join(", "));
  // A viz universe: the names it holds, and exactly the ones the alert database doesn't.
  const uni = await callRead("breadth-actions", "getBreadth", [{ groupBy: "all", maType: "sma", periods: [200], combine: "all", filter: { assetType: "All" }, universe: ["O", "SPG", "O", "ZZZQ-NOT-LISTED"] }]).catch((e) => ({ error: e.message }));
  check(
    "Breadth: a universe counts its names once and lists the one it can't find",
    !uni.error && uni.requested === 3 && uni.rows?.[0]?.names === 2 && JSON.stringify(uni.unmatched?.map((u) => u.ticker)) === '["ZZZQ-NOT-LISTED"]',
    uni.error ?? JSON.stringify({ requested: uni.requested, names: uni.rows?.[0]?.names, unmatched: uni.unmatched }),
  );
  // The book, as the Book page's "Breadth" link opens it.
  await page.goto(vizUrl("/breadth?universe=book"), { waitUntil: "domcontentloaded" });
  const bookReady = await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="breadth-universe-label"]') || /has no names/.test(document.querySelector('[data-testid="breadth-page"]')?.textContent ?? "")), 120000, "breadth on the book");
  const bookView = await page.evaluate(() => ({
    label: document.querySelector('[data-testid="breadth-universe-label"]')?.textContent ?? "",
    picker: document.querySelector('[data-testid="breadth-universe"]')?.getAttribute("data-key") ?? "",
    note: document.querySelector('[data-testid="breadth-unmatched"]')?.textContent ?? "",
    query: location.search,
  }));
  check("Breadth: ?universe=book opens the book and drops the query", bookReady && bookView.picker === "book:all" && bookView.query === "", safeJson(bookView));
  await page.evaluate(() => localStorage.removeItem("stock-alerts:breadth:v1"));

  {
    // ── Signal Performance (docs/signal-performance-and-direction-ranks-plan.md) ──
    // The signals add up to the total row, the Dashboard shows the same verdicts, and one opens.
    await page.evaluate(() => ["stock-alerts:signal-performance:v1", "stock-alerts:direction:v1"].forEach((k) => localStorage.removeItem(k)));
    const q = { source: "live", windowDays: null, names: "all", timeframe: "all", retired: false };
    const table = await callRead("signal-actions", "getSignalTable", [q]).catch((e) => ({ error: e.message }));
    const dashSignals = await callRead("signal-actions", "getDashboardSignals", ["UTC"]).catch((e) => ({ error: e.message }));
    const addUp = (table.rows ?? []).reduce((a, r) => a + r.fired, 0);
    check("Signal Performance: the signals add up to the total", !table.error && table.rows.length > 0 && addUp === table.total.fired, table.error ?? `${table.rows.length} signals, ${addUp} fires, total ${table.total.fired}`);
    check("Signal Performance: every return and t value is a number or blank", !table.error && table.rows.every((r) => r.stats.every((h) => [h.ret, h.edge, h.t, h.beat].every((v) => v === null || Number.isFinite(v)))), table.error ?? "");
    const verdictOf = (rows) => (rows ?? []).filter((r) => !r.retired).map((r) => `${r.id}: ${r.verdict}`).sort().join("; ");
    // A signal's id is its timeframe and condition: in the log, the number of signals and of each verdict only.
    const verdictCounts = (rows) => {
      const n = {};
      for (const r of (rows ?? []).filter((x) => !x.retired)) n[r.verdict] = (n[r.verdict] ?? 0) + 1;
      return `${Object.values(n).reduce((a, b) => a + b, 0)} signals (${Object.entries(n).map(([v, c]) => `${v} ${c}`).join(", ")})`;
    };
    const same = verdictOf(dashSignals.rows) === verdictOf(table.rows);
    check("Dashboard and Signal Performance give each signal the same verdict", !dashSignals.error && same, dashSignals.error ? scrub(dashSignals.error) : SHOW_NAMES ? `${verdictOf(dashSignals.rows)} / ${verdictOf(table.rows)}` : `${verdictCounts(dashSignals.rows)} / ${verdictCounts(table.rows)}${same ? "" : ", not the same"}`);
    console.log(`  (record: ${JSON.stringify(table.firstDay)}, prices to ${table.pricesTo}, replay ${table.replayReady ? "ready" : "still running"}; headline ${table.headline?.text ? hidden(table.headline.text) : "none"})`);
    const one = (table.rows ?? []).find((r) => r.fired > 0);
    if (one) {
      const d = await callRead("signal-actions", "getSignalDetail", [one.id, q, one.judged.days]).catch((e) => ({ error: e.message }));
      check("Signal Performance: a signal's split by direction adds up to it", !d.error && d.byTrend.every((t) => t.rows.reduce((a, r) => a + r.fires, t.unknown) === d.totalTriggers), d.error ?? d.byTrend.map((t) => `${t.chart} ${t.rows.map((r) => r.fires).join("/")} + ${t.unknown} unknown of ${d.totalTriggers}`).join("; "));
      check("Signal Performance: most fires have a direction", !d.error && d.byTrend.every((t) => t.unknown <= d.totalTriggers / 2), d.error ?? "");
      await page.goto(vizUrl(`/alerts/performance?signal=${encodeURIComponent(one.id)}`), { waitUntil: "domcontentloaded" });
      const opened = await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="signal-detail"] [data-testid="signal-trends"]')), 120000, "signal detail");
      check(`Signal Performance: ?signal= opens ${SHOW_NAMES ? one.label : "its signal"}`, opened && (await textOf(page, '[data-testid="signal-detail"]')).includes(one.label));
    }

    // ── Direction Ranks: the page shows the hourly job's lists ──
    // Opening a group asks the server to keep it up to date; that is a write, refused here.
    const dir = await callRead("direction-actions", "getDirectionRanks", ["alerts"]).catch((e) => ({ error: e.message }));
    const lists = dir.data?.lists;
    check("Direction Ranks: the names with alerts have lists", !dir.error && !!lists && lists.names.length > 1, dir.error ? scrub(dir.error) : safeJson(dir.last));
    if (lists) {
      const n = lists.names.length;
      check("Direction Ranks: every pair is there, every score is within ±100", lists.p.every((c) => c.length === (n * (n - 1)) / 2) && [...lists.s, ...lists.p].every((c) => c.every((v) => v === null || Math.abs(v) <= 100)), `${n} names, ${lists.p[0]?.length} pairs`);
      console.log(`  (bars: ${JSON.stringify(lists.bars)}, made ${dir.data.madeAt}, dropped ${SHOW_NAMES ? dir.data.dropped.map((d) => `${d.t}: ${d.why}`).join("; ") || "none" : names(dir.data.dropped)}, next ${dir.nextAt})`);
      const age = Date.now() - Date.parse(dir.data.madeAt);
      check("Direction Ranks: no older than a long weekend", age < 4.5 * 86_400_000, `${(age / 3_600_000).toFixed(1)} h`);
      await page.goto(vizUrl("/direction"), { waitUntil: "domcontentloaded" });
      const dirReady = await waitFor(page, async () => (await page.$$('[data-testid="direction-row"]')).length === n, 60000, "direction rows");
      check(`Direction Ranks: Stocks lists all ${n} names`, dirReady);
      await page.click('[data-testid="direction-row"] button');
      const charts = await waitFor(page, () => page.evaluate(() => document.querySelectorAll('[data-testid="direction-sheet"] [data-testid="direction-price-chart"] svg').length === 3), 90000, "three charts");
      const scores = await page.evaluate(() => [...document.querySelectorAll('[data-testid="direction-chart"]')].map((e) => ({ tf: e.dataset.tf, own: Number(e.dataset.score), listed: Number(e.querySelector("h3 > span:last-child").textContent.replace("−", "-")) })));
      check("Direction Ranks: a stock's three charts give the list's own scores", charts && scores.every((x) => Math.abs(x.own - x.listed) <= 1), JSON.stringify(scores));
      await page.goto(vizUrl("/direction?tab=pairs"), { waitUntil: "domcontentloaded" });
      const pairsReady = await waitFor(page, async () => (await page.$$('[data-testid="pair-row"]')).length > 0 && /pairs/.test(await textOf(page, '[data-testid="pairs-count"]')), 60000, "pair rows");
      const perStock = await page.evaluate(() => { const c = {}; for (const r of document.querySelectorAll('[data-testid="pair-row"]')) for (const t of r.dataset.pair.split("/")) c[t] = (c[t] ?? 0) + 1; return Math.max(0, ...Object.values(c)); });
      check("Direction Ranks: Pairs opens with at most 3 pairs per stock", pairsReady && perStock <= 3, `${perStock}`);
    }
    await page.evaluate(() => ["stock-alerts:signal-performance:v1", "stock-alerts:direction:v1"].forEach((k) => localStorage.removeItem(k)));
  }

  // ── Valuation conditions (docs/valuation-alerts-and-lists-plan.md V3: viz-only, read-only) ──
  // Add Alert's Valuation category on a workbook name: the builder writes valuation(key='…') and the blocked save
  // carries it. The Scanner with one valuation condition on some workbook names and one name outside the workbook,
  // which is listed as not checked, never as a match or a miss. No names are printed (the log is public).
  {
    const wv = await callRead("valuation-actions", "getWorkbookValuations", []).catch((e) => ({ error: e.message }));
    check(
      "Valuations: the workbook's names and the series they hold",
      !wv.error && !wv.reason && wv.names > 0 && wv.symbols.length > 0 && wv.keys.length > 0 && wv.keys.every((k) => /^[a-z0-9_]+$/.test(k.key) && !!k.label),
      wv.error ?? wv.reason ?? `${wv.names} names, ${wv.symbols.length} symbols, ${wv.keys.length} series`,
    );
    const sym = wv.symbols?.[0];
    const outsider = ["AAPL", "MSFT", "NVDA"].find((t) => !wv.symbols?.includes(t));
    if (!wv.error && sym && outsider) {
      const keys = await callRead("valuation-actions", "getValuationKeys", [sym]).catch((e) => ({ error: e.message }));
      const none = await callRead("valuation-actions", "getValuationKeys", [outsider]).catch((e) => ({ error: e.message }));
      check("Valuations: a workbook name's series, and none outside the workbook, with why", !keys.error && keys.keys.length > 0 && !!keys.ticker && !none.error && none.keys.length === 0 && /^valuations are the workbook's \d+ names$/.test(none.reason ?? ""), keys.error ?? none.error ?? `${keys.keys.length} series; outside: ${none.reason}`);

      // Add Alert: ?ticker= picks the name (AddAlertPrefill), the builder fills the row.
      const VAL_ROW = /valuation\(key='[a-z0-9_]+'\)\[-1\] > 15/;
      const addRoot = { h1: "Add Alert", up: 1 };
      const pickValuation = seq(
        clickText('button[role="combobox"]', "Price", { prefix: true }),
        typeInto('input[placeholder="Click a group below, or type to search all"]', "Valuation"),
        clickSel('[data-radix-popper-content-wrapper] button[data-value="valuation"]'),
      );
      await page.goto(vizUrl(`/alerts/add?ticker=${encodeURIComponent(sym)}`), { waitUntil: "domcontentloaded" });
      const picked = await waitFor(page, async () => { const t = await textOf(page, addRoot); return t.includes(`Selected: ${sym} - `) && /Select a signal/.test(t); }, 90000, "add alert with a workbook name");
      let row = false;
      let rowErr = "";
      if (picked) {
        try {
          await seq(
            pickValuation,
            clickText('button[role="combobox"]', "Select a signal", { prefix: true }),
            clickText('[role="option"]', "Above a Value"),
            typeInto('input[placeholder="e.g. 15"]', "15"),
            clickText("button", "Add condition"),
          )(page);
          row = await waitFor(page, async () => VAL_ROW.test(await textOf(page, addRoot)), 30000, "valuation row");
        } catch (e) {
          rowErr = e.message;
        }
      }
      check("Add Alert: a workbook name's Valuation row writes valuation(key='…')", picked && row, rowErr || (picked ? (row ? "" : "no row") : "the name wasn't picked"));
      if (row) {
        const before = vizSaves.length;
        await clickText("button", "Add alert")(page).catch(() => {});
        await waitFor(page, async () => vizSaves.length > before, 20000, "valuation save");
        const b = vizSaves.length > before ? saveArg(vizSaves.at(-1), true) : null;
        const sent = JSON.stringify(b?.conditions ?? {});
        check("Add Alert: the save sends the valuation condition as written (blocked)", !!b && b.ticker === sym && VAL_ROW.test(sent), b ? (sent.match(/valuation\(key='[a-z0-9_]+'\)[^"]*/)?.[0] ?? "no valuation condition") : "no save");
      }

      // A name outside the workbook: the category says why, and nothing can be added.
      await page.goto(vizUrl(`/alerts/add?ticker=${encodeURIComponent(outsider)}`), { waitUntil: "domcontentloaded" });
      const pickedOut = await waitFor(page, async () => { const t = await textOf(page, addRoot); return t.includes(`Selected: ${outsider} - `) && /Select a signal/.test(t); }, 90000, "add alert outside the workbook");
      let note = "";
      if (pickedOut) {
        try {
          await seq(pickValuation, clickText('button[role="combobox"]', "Select a signal", { prefix: true }), clickText('[role="option"]', "Above a Value"))(page);
          await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="valuation-note"]')), 20000, "valuation note");
          note = await page.evaluate(() => document.querySelector('[data-testid="valuation-note"]')?.textContent.trim() ?? "");
        } catch (e) {
          note = e.message;
        }
      }
      const addOff = await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Add condition")?.disabled ?? null);
      check("Add Alert: a name outside the workbook gets the note, and no valuation row", pickedOut && /valuations are the workbook's \d+ names/.test(note) && addOff === true, `${note || "no note"}; Add condition ${addOff ? "off" : "on"}`);

      // The Scanner: some workbook names and the outsider, one valuation condition.
      const scanSyms = [...wv.symbols.slice(0, 7), outsider];
      const scanRoot = { h1: "Market Scanner", up: 2 };
      await page.goto(vizUrl("/scanner?probe=valuation"), { waitUntil: "domcontentloaded" });
      let scanned = await waitFor(page, async () => { const t = await textOf(page, scanRoot); return /Run Scan/.test(t) && /Select a signal/.test(t); }, 90000, "scanner");
      let scanErr = "";
      let cond = "";
      if (scanned) {
        try {
          await seq(
            clickText('button[role="combobox"]', "Filters & list"),
            clickText('[role="option"]', "Specific symbols"),
            typeInto('textarea[placeholder^="…or paste symbols"]', scanSyms.join(", ")),
          )(page);
          if (!(await waitFor(page, async () => new RegExp(`${scanSyms.length} symbols to scan`).test(await textOf(page, scanRoot)), 30000, "symbols"))) throw new Error("the symbols weren't taken");
          await seq(
            pickValuation,
            clickText('button[role="combobox"]', "Select a signal", { prefix: true }),
            clickText('[role="option"]', "Above Its Own Average"),
            clickText("button", "Add condition"),
          )(page);
          const AVG = /valuation\(key='([a-z0-9_]+)'\)\[-1\] > sma\(period=200, input=valuation\(key='\1'\)\)\[-1\]/;
          if (!(await waitFor(page, async () => AVG.test(await textOf(page, scanRoot)), 30000, "valuation condition"))) throw new Error("no valuation condition");
          cond = (await textOf(page, scanRoot)).match(AVG)[0];
          await clickText("button", "Run Scan")(page);
          scanned = await waitFor(page, async () => { const t = await textOf(page, scanRoot); return /Scan results \(\d+ match/.test(t) && !/Scanning/.test(t); }, 120000, "valuation scan");
        } catch (e) {
          scanErr = e.message;
          scanned = false;
        }
      }
      check("Scanner: a valuation condition scans the workbook's names", scanned, scanErr);
      if (scanned) {
        const shown = await page.evaluate(() => {
          document.querySelector('[data-testid="scan-unchecked-which"]')?.click();
          return { note: document.querySelector('[data-testid="scan-unchecked-note"]')?.textContent.replace(/\s+/g, " ").trim() ?? "" };
        });
        await sleep(300);
        const list = await page.evaluate(() => [...document.querySelectorAll('[data-testid="scan-unchecked-list"] li')].map((li) => li.textContent.trim()));
        const direct = await callRead("scanner-actions", "runScan", [{ timeframe: TIMEFRAME_DAILY, conditions: [cond], combinationLogic: "AND", tickers: scanSyms, lookbackDays: 0 }]).catch((e) => ({ error: e.message }));
        const notChecked = shown.note.match(/^(\d+) of (\d+) names couldn't be checked/);
        const outsiderListed = list.some((l) => l.startsWith(`${outsider}:`) && /not a workbook name/.test(l));
        const matched = new Set((direct.data ?? []).map((m) => m.ticker));
        check(
          "Scanner: the name outside the workbook is listed as not checked, with why, and is no match",
          !!notChecked && +notChecked[2] === scanSyms.length && outsiderListed && !matched.has(outsider),
          `${notChecked ? `${notChecked[1]} of ${notChecked[2]} not checked` : "no note"}; the outsider ${outsiderListed ? "listed with why" : "not listed"}`,
        );
        check(
          "Scanner: every name is checked or named with a reason (the engine's own count)",
          !direct.error && direct.checked + direct.unchecked.length === scanSyms.length && direct.unchecked.every((u) => !!u.reason) && !!notChecked && +notChecked[1] === direct.unchecked.length,
          direct.error ?? `${direct.checked} checked, ${direct.unchecked.length} not, ${matched.size} match`,
        );
      }
    }
  }

  // ── Valuation conditions on pairs (docs/valuation-alerts-and-lists-plan.md V4: viz-only, read-only) ──
  // A ratio's valuation is leg A's ÷ leg B's. The engine through the bridge: a pairs scan with one valuation condition
  // on two pairs of workbook names and one whose second leg is outside the workbook, which is listed as not checked,
  // naming the leg. Add Alert on a ratio of two workbook names: the Valuation row is written and the blocked save
  // carries it with both legs. No names are printed (the log is public).
  {
    const wv = await callRead("valuation-actions", "getWorkbookValuations", []).catch((e) => ({ error: e.message }));
    const syms = wv.symbols?.slice(0, 4) ?? [];
    const outsider = ["AAPL", "MSFT", "NVDA"].find((t) => !wv.symbols?.includes(t));
    const keySets = await Promise.all(syms.map((s) => callRead("valuation-actions", "getValuationKeys", [s]).then((k) => new Set((k.keys ?? []).map((x) => x.key)), () => new Set())));
    const shared = [...(keySets[0] ?? [])].find((k) => keySets.every((ks) => ks.has(k)));
    check("Pairs: four workbook names share a valuation series", !wv.error && syms.length === 4 && !!outsider && !!shared, wv.error ?? `${syms.length} names, ${shared ? "a series in common" : "none in common"}`);
    if (!wv.error && syms.length === 4 && outsider && shared) {
      const cond = `valuation(key='${shared}')[-1] > sma(period=200, input=valuation(key='${shared}'))[-1]`;
      const pairs = [{ ticker1: syms[0], ticker2: syms[1] }, { ticker1: syms[2], ticker2: syms[3] }, { ticker1: syms[0], ticker2: outsider }];
      const r = await callRead("scanner-actions", "runScan", [{ timeframe: TIMEFRAME_DAILY, conditions: [cond], combinationLogic: "AND", tickers: [], pairs, lookbackDays: 0 }]).catch((e) => ({ error: e.message }));
      const un = r.unchecked ?? [];
      const outsiderPair = un.find((u) => u.ticker === syms[0] && u.ticker2 === outsider);
      const workbookUnchecked = un.filter((u) => u.ticker2 !== outsider).length;
      check(
        "Pairs: the scan answers for every pair, and the one with a leg outside the workbook is not checked, naming the leg",
        !r.error && r.checked + un.length === pairs.length && !!outsiderPair && /second leg: no valuations: not a workbook name/.test(outsiderPair.reason ?? "") && workbookUnchecked === 0,
        // The reason with the pair's names taken out (the log is public).
        r.error ? "the scan failed" : `${r.checked} checked, ${un.length} not (${workbookUnchecked} of the workbook pairs); the outsider's pair ${outsiderPair ? `says "${[syms[0], outsider].reduce((s, t) => s.split(t).join("…"), outsiderPair.reason ?? "")}"` : "not listed"}`,
      );
      const matched = new Set((r.data ?? []).map((m) => `${m.ticker}/${m.ticker2 ?? ""}`));
      check("Pairs: the pair with a leg outside the workbook is no match", !r.error && ![...matched].some((m) => m.endsWith(`/${outsider}`)), `${matched.size} matches`);

      // Add Alert: ?ticker=A&ticker2=B makes a ratio alert (AddAlertPrefill).
      const AVG = new RegExp(`valuation\\(key='${shared}'\\)\\[-1\\] > sma\\(period=200, input=valuation\\(key='${shared}'\\)\\)\\[-1\\]`);
      const addRoot = { h1: "Add Alert", up: 1 };
      await page.goto(vizUrl(`/alerts/add?ticker=${encodeURIComponent(syms[0])}&ticker2=${encodeURIComponent(syms[1])}`), { waitUntil: "domcontentloaded" });
      const picked = await waitFor(page, async () => { const t = await textOf(page, addRoot); return t.includes(`Selected: ${syms[0]} - `) && t.includes(`Selected: ${syms[1]} - `) && /Select a signal/.test(t); }, 90000, "add alert on a ratio");
      let row = false;
      let rowErr = "";
      if (picked) {
        try {
          await seq(
            clickText('button[role="combobox"]', "Price", { prefix: true }),
            typeInto('input[placeholder="Click a group below, or type to search all"]', "Valuation"),
            clickSel('[data-radix-popper-content-wrapper] button[data-value="valuation"]'),
          )(page);
          // The series both legs hold: pick the shared one if another is shown first.
          await seq(clickText('button[role="combobox"]', "Select a signal", { prefix: true }), clickText('[role="option"]', "Above Its Own Average"))(page);
          await clickText("button", "Add condition")(page);
          row = await waitFor(page, async () => /valuation\(key='[a-z0-9_]+'\)\[-1\] > sma\(period=200, input=valuation\(key='[a-z0-9_]+'\)\)\[-1\]/.test(await textOf(page, addRoot)), 30000, "ratio valuation row");
        } catch (e) {
          rowErr = e.message;
        }
      }
      check("Add Alert: a ratio of two workbook names offers Valuation and writes its row", picked && row, rowErr ? "a step failed" : picked ? (row ? "" : "no row") : "the pair wasn't picked");
      if (row) {
        const before = vizSaves.length;
        await clickText("button", "Add alert")(page).catch(() => {});
        await waitFor(page, async () => vizSaves.length > before, 20000, "ratio valuation save");
        const b = vizSaves.length > before ? saveArg(vizSaves.at(-1), true) : null;
        const sent = JSON.stringify(b?.conditions ?? {});
        const ok = !!b && b.ratio === "Yes" && b.ticker1 === syms[0] && b.ticker2 === syms[1] && /valuation\(key='[a-z0-9_]+'\)\[-1\] > sma/.test(sent);
        check("Add Alert: the ratio's save sends both legs and the valuation condition (blocked)", ok, b ? `ratio ${b.ratio}, legs ${b.ticker1 === syms[0] && b.ticker2 === syms[1] ? "as picked" : "not as picked"}, ${/valuation\(/.test(sent) ? "a valuation condition" : "no valuation condition"}${AVG.test(sent) ? " on the shared series" : ""}` : "no save");
      }
    }
  }

  // ── Discord on/off (viz-only; read here, never pressed) ──
  // The two switches sit above each Discord page and show GetDiscordDelivery,
  // the sidebar's "alerts off" note follows them, and other pages have neither switch.
  const delivery = await callRead("discord-delivery-actions", "getDiscordDelivery", []).catch((e) => ({ error: e.message }));
  const ddSeen = [];
  for (const p of ["/discord", "/discord/custom", "/discord/tickers"]) {
    await page.goto(vizUrl(p), { waitUntil: "domcontentloaded" });
    await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="discord-delivery"][data-alerts]')), 60000, `Discord switches on ${p}`);
    ddSeen.push(
      await page.evaluate((p) => {
        const box = document.querySelector('[data-testid="discord-delivery"]');
        const sw = (id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-checked") ?? null;
        return { p, alerts: box?.getAttribute("data-alerts") ?? null, status: box?.getAttribute("data-status") ?? null, alertsSwitch: sw("discord-delivery-alerts"), statusSwitch: sw("discord-delivery-status"), note: !!document.querySelector('[data-testid="discord-off-note"]') };
      }, p),
    );
  }
  const ddWant = { alerts: String(delivery.alertsEnabled), status: String(delivery.statusEnabled) };
  check(
    "Discord on/off: both switches on each Discord page, matching GetDiscordDelivery",
    !delivery.error && ddSeen.every((d) => d.alerts === ddWant.alerts && d.status === ddWant.status && d.alertsSwitch === ddWant.alerts && d.statusSwitch === ddWant.status),
    delivery.error ?? `service ${JSON.stringify(ddWant)}, pages ${JSON.stringify(ddSeen.map(({ p, alertsSwitch, statusSwitch }) => [p, alertsSwitch, statusSwitch]))}`,
  );
  const ddNote = !(delivery.alertsEnabled && delivery.serverSendEnabled);
  check(`Discord on/off: the sidebar's "alerts off" note is ${ddNote ? "shown" : "hidden"}`, !delivery.error && ddSeen.every((d) => d.note === ddNote), JSON.stringify(ddSeen.map((d) => d.note)));
  await page.screenshot({ path: path.join(OUT, "new-discord-delivery.png") });
  await page.goto(vizUrl("/scheduler"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => (await page.$('[data-testid="sa-sidebar"]')) !== null, 60000, "scheduler page");
  await sleep(1000);
  check("Discord on/off: no switches on other pages", (await page.$('[data-testid="discord-delivery"]')) === null);

  // ── time zone and clock (docs/time-zone-plan.md, docs/clock-format-plan.md) ──
  // ?tz= and ?clock= show one page load in a zone and a clock and save nothing;
  // the picker is opened, never used. Every <time> on the Scheduler, the Exchange
  // Hours page and the Starred cards must read as that zone's clock, 12-hour or
  // 24-hour, worked out here from its datetime. A table cell leaves the zone to
  // its column's heading; any other time carries the abbreviation.
  const ZONES = [
    ["Europe/London", "London", /\b(GMT|BST)$/, "12h"],
    ["America/New_York", "New York", /\b(EST|EDT)$/, "12h"],
    ["Europe/London", "London", /\b(GMT|BST)$/, "24h"],
  ];
  for (const [tz, city, label, hours] of ZONES) {
    const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hourCycle: hours === "24h" ? "h23" : "h12" });
    const q = `tz=${tz}&clock=${hours}`;
    const as = `${city} time, ${hours === "24h" ? "24-hour" : "12-hour"}`;
    const readTimes = async () => {
      const times = await page.evaluate(() =>
        [...document.querySelectorAll("time[datetime]")].map((t) => ({
          at: t.getAttribute("datetime"),
          text: t.textContent.replace(/\s+/g, " ").trim(),
          cell: t.hasAttribute("data-run-cell") || t.hasAttribute("data-session-cell"),
        })),
      );
      const wrong = times.filter((t) => (!t.cell && !label.test(t.text)) || !t.text.includes(clock.format(new Date(t.at)).replace(/\s+/g, " ")));
      return { n: times.length, cells: times.filter((t) => t.cell).length, wrong: wrong.slice(0, 3).map((t) => `${t.at} shown as ${t.text}`) };
    };
    await page.goto(vizUrl(`/scheduler?${q}`), { waitUntil: "domcontentloaded" });
    const schedReady = await waitFor(page, async () => { const t = await textOf(page, { h1: "Scheduler Status" }); return /NYSE/.test(t) && !/Loading/.test(t); }, 60000, `scheduler in ${city}`);
    const schedText = await textOf(page, { h1: "Scheduler Status" });
    const queued = await readTimes();
    check(
      `time zone: Scheduler in ${as}`,
      schedReady && schedText.includes(`Current Time (${city})`) && schedText.includes(`Last Run (${city})`) && schedText.includes(`Next Run (${city})`) && queued.wrong.length === 0 && queued.cells > 40,
      queued.wrong.join(" | ") || `${queued.n - queued.cells} queued runs, ${queued.cells} exchanges' next runs`,
    );
    const bar = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="time-zone-nav"]');
      return { text: el?.textContent.trim() ?? "", clock: el?.getAttribute("data-clock") ?? "" };
    });
    check(`time zone: the top bar says ${city}'s zone and the ${hours} clock`, label.test(bar.text) && bar.clock === hours, JSON.stringify(bar));

    await page.goto(vizUrl(`/exchange-hours?${q}`), { waitUntil: "domcontentloaded" });
    const hoursReady = await waitFor(page, () => page.evaluate(() => !!document.querySelector("time[data-session-cell]")), 60000, `exchange hours in ${city}`);
    const hoursText = await textOf(page, { h1: "Exchange Hours" });
    const sessions = await readTimes();
    check(
      `time zone: Exchange Hours in ${as}`,
      hoursReady && hoursText.includes(`Open (${city})`) && hoursText.includes(`Close (${city})`) && !/\(ET\)|Eastern/.test(hoursText) && sessions.wrong.length === 0,
      sessions.wrong.join(" | ") || `${sessions.cells} opens and closes`,
    );

    await page.goto(vizUrl(`/inbox?view=starred&${q}`), { waitUntil: "domcontentloaded" });
    await waitFor(page, async () => /Starred/.test(await textOf(page, '[class*="grid-cols-[15rem_minmax(0,1fr)]"]')), 30000, "starred view");
    await sleep(2000);
    const cards = await readTimes();
    check(`time zone: Starred cards in ${as}`, cards.wrong.length === 0, cards.wrong.join(" | ") || `${cards.n} cards`);

    await page.goto(vizUrl(`/alerts?${q}`), { waitUntil: "domcontentloaded" });
    const alertsReady = await waitFor(page, () => page.evaluate((c) => [...document.querySelectorAll("th")].some((th) => th.textContent.includes(`Last Triggered (${c})`)), city), 60000, `alerts in ${city}`);
    check(`time zone: the Alerts headings say ${city}`, alertsReady);
  }
  // The rest of the app: Market Hours, and the dashboard's chart ending on that zone's today.
  for (const [tz, city] of [["Asia/Tokyo", "Tokyo"], ["America/Los_Angeles", "Los Angeles"]]) {
    await page.goto(`${BASE}/?tz=${tz}#/market-hours`, { waitUntil: "domcontentloaded" });
    check(`time zone: Market Hours in ${city} time`, await waitFor(page, () => page.evaluate((c) => document.body.innerText.includes(`${c} time`), city), 30000, `market hours in ${city}`));
    const days = await callRead("dashboard-actions", "getTriggerCountByDay", [7, tz]).catch((e) => [{ date: e.message }]);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    check(`time zone: activity by day ends on ${city}'s today`, days.length === 7 && days[6].date === today, `${days[0]?.date} … ${days[6]?.date}, today ${today}`);
  }
  await page.click('[data-testid="time-zone-nav"]');
  check(
    "time zone: the picker opens, with the 12-hour / 24-hour switch",
    await waitFor(page, () => page.evaluate(() => !!document.querySelector('[data-testid="time-zone-auto"]') && !!document.querySelector('[data-testid="clock-24h"]')), 10000, "time zone picker"),
  );
  await page.screenshot({ path: path.join(OUT, "new-time-zone.png") });
  await page.keyboard.press("Escape");

  // Every page of the section in each clock: no time written the other way. In
  // 24-hour there is no AM or PM; in 12-hour no hour from 13 to 23.
  const OTHER_WAY = { "24h": /\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:AM|PM)\b/g, "12h": /(?<![:\d])(?:1[3-9]|2[0-3]):[0-5]\d\b/g };
  for (const hours of ["24h", "12h"]) {
    const wrong = [];
    let opened = 0;
    for (const p of PAGES) {
      const at = typeof p.path === "function" ? await p.path() : p.path;
      const [pp, pq] = at.split("?");
      await page.goto(vizUrl(`${pp}?${pq ? `${pq}&` : ""}clock=${hours}`), { waitUntil: "domcontentloaded" });
      if (!(await waitFor(page, async () => p.ready(await textOf(page, p.root)), p.loadMs ?? 90000, `${p.name} in ${hours}`))) continue;
      opened++;
      await sleep(p.settle ?? 1500);
      const found = (await page.evaluate(() => document.body.innerText)).match(OTHER_WAY[hours]);
      if (found) wrong.push(`${p.name}: ${[...new Set(found)].slice(0, 4).join(", ")}`);
    }
    check(`clock: every page in ${hours === "24h" ? "24-hour" : "12-hour"}`, opened === PAGES.length && wrong.length === 0, wrong.join(" | ") || `${opened} of ${PAGES.length} pages`);
  }
  const tzSaves = refused.filter((r) => r.includes("time-zone") || r.includes("clock"));
  check("time zone: looking saved nothing", tzSaves.length === 0, tzSaves.join(" | "));

  await page.goto(vizUrl("/"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /Active Alerts/.test(await textOf(page, '[class*="@container/main"]')), 60000, "dashboard again");

  // ── inbox, app-wide (P3) ──
  // The unread badge (unmuted channels) on the top-nav entry and the sidebar's
  // Inbox entry, as the old site's sidebar shows it; the same count in the tab
  // title; and the live stream open.
  const wantBadge = await expectedBadge();
  let badges = null;
  await waitFor(
    page,
    async () => {
      badges = await page.evaluate(() => ({
        top: document.querySelector('[data-testid="nav-stock-alerts"] [data-slot="sidebar-menu-badge"]')?.textContent.trim() ?? "",
        side: document.querySelector('[data-testid="sa-nav-inbox"] [data-slot="sidebar-menu-badge"]')?.textContent.trim() ?? "",
        title: document.title,
      }));
      return badges.top === wantBadge && badges.side === wantBadge;
    },
    15000,
    "inbox badges",
  );
  check(
    "inbox badge on the top nav and the sidebar matches the old site",
    badges.top === wantBadge && badges.side === wantBadge && (oldBadge === null || oldBadge === wantBadge),
    `viz top "${badges.top}", sidebar "${badges.side}", ${oldBadge === null ? "" : `old site "${oldBadge}", `}from the API "${wantBadge}"`,
  );
  check(
    "tab title carries the unread count",
    wantBadge ? badges.title.startsWith(`(${wantBadge}) `) : !/^\(\d+\+?\) /.test(badges.title),
    badges.title,
  );
  check("live stream open (text/event-stream)", streams.some((s) => s.startsWith("200 text/event-stream")), streams.slice(0, 3).join(" | ") || "no request");

  // "?" on the inbox opens its own shortcuts and not viz's (it calls
  // preventDefault); elsewhere it still opens viz's.
  await page.goto(vizUrl("/inbox?view=starred"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /Starred/.test(await textOf(page, '[class*="grid-cols-[15rem_minmax(0,1fr)]"]')), 30000, "inbox");
  const pressHelp = async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("?");
    await sleep(600);
    const r = await page.evaluate(() => ({
      inbox: [...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Keyboard shortcuts")),
      // its own width (sm:max-w-md: 28rem, in viz's root font size, which
      // scales with the window), not viz's fit-to-window cap. offsetWidth:
      // the open animation scales the box.
      width: [...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent.includes("Keyboard shortcuts"))?.offsetWidth ?? 0,
      want: Math.round(28 * parseFloat(getComputedStyle(document.documentElement).fontSize)),
      viz: !!document.querySelector('[data-testid="shortcuts-help"]'),
    }));
    await page.keyboard.press("Escape");
    await sleep(400);
    return r;
  };
  const onInbox = await pressHelp();
  check('"?" on the inbox opens only its shortcuts', onInbox.inbox && !onInbox.viz, JSON.stringify(onInbox));
  check("an alert dialog keeps its own width (shortcuts: 28rem)", Math.abs(onInbox.width - onInbox.want) <= 1, `${onInbox.width}px, 28rem = ${onInbox.want}px`);
  await page.goto(vizUrl("/exchange-hours"), { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /NYSE/.test(await textOf(page, { h1: "Exchange Hours" })), 30000, "exchange hours");
  const elsewhere = await pressHelp();
  check('"?" elsewhere still opens viz\'s shortcuts', elsewhere.viz, JSON.stringify(elsewhere));

  // Kiosk walls get no live provider (no toasts, sounds or title count).
  // In its own browser context (own connection pool and cache): against the
  // local dev server this load sometimes never reached DOMContentLoaded after
  // the redirect checks above, in the same context.
  const kioskContext = await browser.createBrowserContext();
  await signInContext(kioskContext);
  const kiosk = await kioskContext.newPage();
  const kioskStreams = [];
  await guard(kiosk, refused);
  kiosk.on("request", (r) => { if (r.url().includes("/api/sa/inbox")) kioskStreams.push(r.url()); });
  const kioskLoaded = await kiosk.goto(`${BASE}/?kiosk=1#/`, { waitUntil: "domcontentloaded", timeout: 60000 }).then(() => true, (e) => e.message);
  await sleep(6000);
  await kioskContext.close();
  check(
    "kiosk mode opens no inbox stream",
    kioskLoaded === true && kioskStreams.length === 0,
    kioskLoaded === true ? kioskStreams.slice(0, 2).join(" ") : `kiosk page didn't load: ${kioskLoaded}`,
  );
  await page.bringToFront();
  await page.goto(`${BASE}/#/stock-alerts`, { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /Active Alerts/.test(await textOf(page, '[class*="@container/main"]')), 60000, "dashboard");

  // Styling that depends on Tailwind v3 rewrites + the container-queries plugin.
  const style = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-slot="card"]')];
    const grid = cards[0]?.parentElement;
    return {
      cards: cards.length,
      gradient: cards[0] ? getComputedStyle(cards[0]).backgroundImage : "",
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
    };
  });
  check("KPI cards use the gradient style", style.gradient.includes("gradient"), style.gradient.slice(0, 60));
  check("KPI grid is 4 columns at 1440px (container queries)", style.cols === 4, `${style.cols} columns`);

  // The Base UI combobox popup (Price Database): positioned and painted.
  await page.goto(`${BASE}/#/stock-alerts/price-database`, { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => !(await textOf(page, { h1: "Price Database" })).includes("Loading tickers") && !!(await page.$('input[placeholder="Type a ticker or company name"]')), 60000, "ticker input");
  await typeInto('input[placeholder="Type a ticker or company name"]', "MSFT")(page);
  await waitFor(page, async () => !!(await page.$('[role="option"]')), 20000, "combobox options");
  const popup = await page.evaluate(() => {
    const opt = document.querySelector('[role="option"]');
    const list = opt?.closest('[data-slot="combobox-content"]') ?? opt?.parentElement?.parentElement;
    const input = document.querySelector('input[placeholder="Type a ticker or company name"]');
    if (!opt || !list || !input) return null;
    const lr = list.getBoundingClientRect(), ir = input.closest('[data-slot="input-group"]')?.getBoundingClientRect() ?? input.getBoundingClientRect();
    // Base UI flips the popup above the input when there's no room below (as on the old site).
    const gap = lr.top >= ir.bottom - 2 ? lr.top - ir.bottom : ir.top - lr.bottom;
    return { bg: getComputedStyle(list).backgroundColor, leftAligned: Math.abs(lr.left - ir.left) <= 2, gap: Math.round(gap), width: Math.round(lr.width), inputWidth: Math.round(ir.width), options: document.querySelectorAll('[role="option"]').length };
  });
  check(
    "combobox popup is painted and anchored to the input (left-aligned, adjacent, input-wide)",
    !!popup && popup.bg !== "rgba(0, 0, 0, 0)" && popup.leftAligned && popup.gap >= -2 && popup.gap <= 12 && popup.width >= popup.inputWidth - 2,
    JSON.stringify(popup),
  );
  await page.screenshot({ path: path.join(OUT, "new-combobox.png") });
  await page.keyboard.press("Escape");

  // Command palette lists the section's pages.
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  await sleep(500);
  await page.keyboard.type("stock alerts");
  await sleep(600);
  const palette = await page.evaluate(() => ["Dashboard", "Scheduler Status", "Price Database"].filter((l) => !document.body.innerText.includes(`Stock Alerts › ${l}`)));
  check("command palette has the Stock Alerts pages", palette.length === 0, palette.length ? `missing ${palette.join(", ")}` : "");
  await page.keyboard.press("Escape");
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  await sleep(500);
  await page.keyboard.type("pop out");
  await sleep(600);
  check("command palette has \"Pop out the inbox\"", !!(await page.$('[data-testid="cmd-action-inbox-popout"]')));
  await page.keyboard.press("Escape");

  // Dark theme screenshots.
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "new-PriceDatabase-dark.png") });
  await page.goto(`${BASE}/#/stock-alerts/scheduler`, { waitUntil: "domcontentloaded" });
  await waitFor(page, async () => /NYSE/.test(await textOf(page, { h1: "Scheduler Status" })), 30000, "scheduler");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "new-Scheduler-dark.png") });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // "Failed to load resource" lines are reported through badResponses instead.
  const relevant = consoleErrors.filter((e) => !/favicon|ERR_BLOCKED_BY_CLIENT|net::ERR_FAILED|Failed to load resource/.test(e));
  check("no console errors", relevant.length === 0, relevant.slice(0, 5).map((e) => scrub(e)).join(" | "));
  const ours = badResponses.filter((r) => /\/api\/sa\/|stock-alerts/.test(r));
  check("no failed requests from the section", ours.length === 0, ours.slice(0, 5).map(route).join(" | "));
  if (badResponses.length) console.log(`  other failed requests (viz's own): ${[...new Set(badResponses.map(route))].slice(0, 8).join(", ")}`);
  check("no failed /api/sa calls", saFailures.length === 0, saFailures.slice(0, 5).join(" | "));
  // Opening Direction Ranks asks the server to bring a late list up to date: expected just after a candle ends.
  const saRefused = refused.filter((r) => r.includes("/api/sa/") && !r.includes("followDirectionRanks"));
  check("no unexpected /api/sa calls", saRefused.length === 0, saRefused.map(route).join(" | "));
  if (refused.length) console.log(`  refused (viz's own non-GET calls, expected in a guarded run): ${[...new Set(refused.map(route))].slice(0, 8).join(", ")}`);

  const alertsAfter = (await callRead("alert-actions", "listAlertsPaginated", [1, 1])).totalCount;
  check("no alerts created or deleted", alertsBefore === alertsAfter, `${alertsBefore} before, ${alertsAfter} after`);

  const afterStores = await snapshotStores();
  for (const k of Object.keys(before)) {
    // An unreadable store would compare equal and prove nothing.
    const readable = !before[k].startsWith("unreadable") && !afterStores[k].startsWith("unreadable");
    const same = before[k] === afterStores[k];
    check(`no writes to ${k}`, readable && same, !readable ? `${before[k]} / ${afterStores[k]}` : same ? `${before[k].split("\n").length} entries unchanged` : "CHANGED — check for a leak");
  }
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
