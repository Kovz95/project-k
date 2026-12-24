// Short Interest's FINRA source, end to end (docs/finra-si-check-plan.md).
//
//   node scripts/verify-finra-si.mjs [vizBase]
//   vizBase  default https://45-63-20-126.sslip.io (prod). With the site login on,
//            set VIZ_PASSWORD. SI_ONLY=server skips the browser;
//            SI_ONLY=page runs only the page, before anything warms its scans. CI runs it from
//            .github/workflows/verify-prod.yml (what=si); CHROME_PATH and
//            PUPPETEER_DIR point it at a browser and puppeteer-core.
//
// Each link the numbers pass through, in order, so a failure names the broken one:
//   L1  FINRA API → the shared store         (/api/finra-si)
//   L2  store → the active mode's ticker files (/api/finra-si projection, batch reads)
//   L3  market caps → the % series            (/api/market-caps/status, batch reads)
//   L4  ticker files → the table's reads      (/api/batch-metrics, /api/batch-series)
//   L5  the page                              (Sentiment › Short Interest, both sources)
// plus a spot check of a few names against FINRA's own API.
//
// Read-only. The browser refuses every non-GET /api call except the batch reads;
// /api/kv, /api/workspaces and /api/ticker-labels are compared before and after.
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { names, numbersOf, safeJson, SHOW_NAMES } from "./ci-redact.ts";

const BASE = (process.argv[2] || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const OUT = process.env.VERIFY_OUT || path.join(os.tmpdir(), "verify-finra-si");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (BASE.startsWith("https://45.63.20.126")) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the bare IP's self-signed cert

const FINRA_SI = "Short Interest% (FINRA)";
const FINRA_SERIES = [FINRA_SI, "Days to Cover (FINRA)", "Shares Short (FINRA)", "SI Δ Last Report (FINRA)", "SI Δ 1M (FINRA)", "SI Δ 3M (FINRA)", "SI Δ 6M (FINRA)"];
const WORKBOOK_SI = "Short Interest%";
const isNonUs = (t) => /-[A-Z]{2,}$/i.test(t); // server/finraShortInterest.ts isNonUsListing
const DAY = 86400_000;

// ── sign in ──
const SESSION = await (async () => {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return "";
  if (!process.env.VIZ_PASSWORD) { console.error(`${BASE} has the login on: set VIZ_PASSWORD.`); process.exit(2); }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) { console.error(`sign-in to ${BASE} failed: HTTP ${r.status}`); process.exit(2); }
  console.log(`signed in to ${BASE}`);
  return c.slice("viz_session=".length);
})();
const auth = () => (SESSION ? { cookie: `viz_session=${SESSION}` } : {});
const timings = [];
const timed = async (label, f) => {
  const t0 = Date.now();
  try { return await f(); } finally { timings.push(`${label} ${((Date.now() - t0) / 1000).toFixed(1)}s`); }
};
const get = (p) => timed(`GET ${p}`, async () => {
  const r = await fetch(BASE + p, { headers: auth() });
  if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`);
  return r.json();
});
const post = (p, body) => timed(`POST ${p}`, async () => {
  const r = await fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json", ...auth() }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`POST ${p}: HTTP ${r.status}`);
  return r.json();
});

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const info = (label, v) => console.log(`      ${label}: ${typeof v === "string" ? v : safeJson(v)}`);
// Counts only in CI (ci-redact.ts): the log is public.
const short = names;

// SI_ONLY=page: the page alone (its scans stay cold, as after a restart); SI_ONLY=server: no browser.
const ONLY = process.env.SI_ONLY || (process.env.SERVER_ONLY === "1" ? "server" : "");
if (ONLY !== "page") {
  // ── L1: the store ──
  console.log("\n── L1 FINRA API → store ──");
  const status = await get("/api/finra-si").catch((e) => ({ error: e.message }));
  info("/api/finra-si", { ...status, projection: undefined });
  const settledDaysAgo = status.latestSettlement ? Math.round((Date.now() - Date.parse(status.latestSettlement)) / DAY) : null;
  check("L1 the last FINRA run worked", !status.error && status.lastRun?.ok === true, status.error ?? status.lastRun?.message ?? "no run recorded");
  check("L1 the latest settlement is under 35 days old", settledDaysAgo != null && settledDaysAgo <= 35, `${status.latestSettlement || "none"} (${settledDaysAgo ?? "?"} days)`);
  check("L1 FINRA covers most of the names asked for", status.names > 0 && status.covered / status.names >= 0.8, `${status.covered} of ${status.names}`);

  // ── L2: the projection into the active mode ──
  console.log("\n── L2 store → the active mode's ticker files ──");
  const dm = await get("/api/data-mode").catch((e) => ({ error: e.message }));
  const active = dm.active;
  info("data modes", dm);
  info("projection per mode", status.projection ?? null);
  const proj = status.projection?.[active];
  check(`L2 the active mode (${active}) has a projection`, !!proj && proj.tickers > 0, JSON.stringify(proj ?? null));
  check("L2 the projection is newer than the store", !!proj?.updatedAt && !!status.fetchedAt && proj.updatedAt >= status.fetchedAt, `projected ${proj?.updatedAt || "never"}, store ${status.fetchedAt || "never"}`);

  const tickers = (await get("/api/tickers")).map((t) => String(t.ticker));
  const usNames = tickers.filter((t) => !isNonUs(t));
  const dates = await get("/api/dates");
  const lastIdx = dates.length - 1;
  info("workbook", `${tickers.length} names, ${usNames.length} US · axis ${dates[0]} → ${dates[lastIdx]} (${dates.length} days)`);

  // ── L3 + L4: what the table reads ──
  console.log("\n── L3/L4 the table's reads ──");
  const bm = await post("/api/batch-metrics", { metrics: [...FINRA_SERIES, WORKBOOK_SI], dateIdx: lastIdx, avgDays: 0 }).catch((e) => ({ error: e.message }));
  const latest = bm.data ?? {};
  const has = (m) => usNames.filter((t) => latest[t]?.[m] != null);
  const counts = Object.fromEntries([...FINRA_SERIES, WORKBOOK_SI].map((m) => [m, has(m).length]));
  info("US names with a value at the last date", counts);
  const withShares = has("Shares Short (FINRA)");
  const withPct = new Set(has(FINRA_SI));
  const noPct = withShares.filter((t) => !withPct.has(t));
  check("L4 batch-metrics answers", !bm.error, bm.error ?? `${Object.keys(latest).length} names with any value`);
  check("L2 Shares Short (FINRA) reaches most US names", withShares.length >= 0.8 * usNames.length, `${withShares.length} of ${usNames.length}`);
  check("L3 the % reaches most names that have shares short (market caps)", withShares.length > 0 && withPct.size >= 0.9 * withShares.length, `${withPct.size} of ${withShares.length}${noPct.length ? ` · no %: ${short(noPct)}` : ""}`);

  const caps = await get("/api/market-caps/status").catch((e) => ({ error: e.message }));
  const noCap = (caps.tickers ?? []).filter((c) => !c.rows).map((c) => c.ticker);
  info("market caps", caps.error ?? { hasKey: caps.hasKey, cached: caps.cached, total: caps.total, stats: caps.stats, missing: short(noCap) });

  const bs = await post("/api/batch-series", { metrics: [FINRA_SI, "Shares Short (FINRA)"] }).catch((e) => ({ error: e.message }));
  const lastOf = (s) => (!s ? -1 : Array.isArray(s.i) ? s.i[s.i.length - 1] ?? -1 : Array.isArray(s) ? s[s.length - 1]?.[0] ?? -1 : -1);
  const ends = usNames.map((t) => ({ t, shares: lastOf(bs.data?.[t]?.["Shares Short (FINRA)"]), pct: lastOf(bs.data?.[t]?.[FINRA_SI]) })).filter((x) => x.shares >= 0);
  const short5 = ends.filter((x) => x.shares < lastIdx - 5).map((x) => `${x.t}→${dates[x.shares]}`);
  check("L4 the history runs to the axis end", !bs.error && ends.length > 0 && short5.length <= Math.max(2, 0.05 * ends.length), bs.error ?? `${ends.length - short5.length} of ${ends.length} reach ${dates[lastIdx]}${short5.length ? ` · short: ${short(short5)}` : ""}`);

  // ── spot check against FINRA ──
  console.log("\n── spot check vs FINRA's API ──");
  const picks = ["O", "SPG", "PLD", "EQIX", "PSA", "WELL", "AMT"].filter((t) => withShares.includes(t)).slice(0, 4);
  const cls = withShares.find((t) => /[.\-/][A-Z]$/.test(t));
  if (cls) picks.push(cls);
  if (picks.length) {
    const sym = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const from = new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10);
    const rows = await fetch("https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        limit: 5000,
        fields: ["symbolCode", "settlementDate", "currentShortPositionQuantity", "daysToCoverQuantity"],
        domainFilters: [{ fieldName: "symbolCode", values: picks.map(sym) }],
        dateRangeFilters: [{ fieldName: "settlementDate", startDate: from, endDate: new Date().toISOString().slice(0, 10) }],
      }),
    }).then(async (r) => (r.status === 204 ? [] : r.ok ? r.json() : Promise.reject(new Error(`FINRA ${r.status}`)))).catch((e) => ({ error: e.message }));
    if (rows.error) check("spot check: FINRA's API answers", false, rows.error);
    else {
      for (const [k, t] of picks.entries()) {
        const reps = rows.filter((r) => r.symbolCode === sym(t)).sort((a, b) => String(b.settlementDate).localeCompare(String(a.settlementDate)));
        const shares = latest[t]?.["Shares Short (FINRA)"];
        const dtc = latest[t]?.["Days to Cover (FINRA)"];
        const pct = latest[t]?.[FINRA_SI];
        // The table shows the latest report published by the axis end: one of FINRA's last two.
        const hit = reps.slice(0, 2).find((r) => r.currentShortPositionQuantity === shares);
        check(
          `spot ${SHOW_NAMES ? t : k + 1}: shares short and days to cover match a recent FINRA report`,
          !!hit && (hit.daysToCoverQuantity == null || dtc == null || Math.abs(hit.daysToCoverQuantity - dtc) < 0.011),
          SHOW_NAMES ? `viz ${shares} / ${dtc} d · FINRA ${reps.slice(0, 2).map((r) => `${String(r.settlementDate).slice(0, 10)} ${r.currentShortPositionQuantity} / ${r.daysToCoverQuantity} d`).join(" · ") || "none"} · % ${pct ?? "—"}`
            : `${reps.length ? `in FINRA's report of ${String(reps[0].settlementDate).slice(0, 10)}` : "in none of FINRA's last reports"}; % ${pct == null ? "missing" : "set"}`,
        );
      }
    }
  }

  info("server reads", timings.join(" · "));
}

// ── L5: the page ──
if (ONLY !== "server") {
  console.log("\n── L5 the page ──");
  const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
  const puppeteer = require("puppeteer-core");
  const snapshot = async () => {
    const out = {};
    for (const p of ["/api/kv", "/api/workspaces", "/api/ticker-labels"]) {
      try {
        const j = await get(p);
        const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
        out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? JSON.stringify(x).length}`).sort().join("\n");
      } catch (e) { out[p] = `unreadable: ${e.message}`; }
    }
    return out;
  };
  const before = await snapshot();
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    headless: true,
    acceptInsecureCerts: true,
    args: ["--ignore-certificate-errors", "--window-size=1600,1000", ...(process.env.CI ? ["--no-sandbox"] : [])],
    defaultViewport: { width: 1600, height: 1000 },
    protocolTimeout: 180000,
  });
  const refused = [], consoleErrors = [], failed = [];
  try {
    if (SESSION) {
      const u = new URL(BASE);
      await browser.defaultBrowserContext().setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
    }
    const page = await browser.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 200)}`));
    page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("/api/")) failed.push(`${r.status()} ${r.url().replace(BASE, "")}`); });
    const cdp = await page.createCDPSession();
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
    cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
      const p = request.url.replace(BASE, "");
      // The user's autosaved workspace would restore their own Short Interest source:
      // answer the workspace list with nothing, so the page opens on its default (Workbook).
      if (request.method === "GET" && /^\/api\/workspaces(\?|$)/.test(p)) {
        return cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from("[]").toString("base64") }).catch(() => {});
      }
      const read = request.method === "GET" || request.method === "HEAD" || /^\/api\/(batch-[a-z-]+|yahoo-prices\/(bars|closes)|basket\/(series|coverage|ohlc|weights)|liquidity\/adv)\b/.test(p);
      if (read) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
      refused.push(`${request.method} ${p}`);
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    });

    // Per column: the header and how many rows show a number.
    const fill = () => page.evaluate(() => {
      const heads = [...document.querySelectorAll("thead th")].map((th) => th.innerText.trim().replace(/\s+/g, " "));
      const rows = [...document.querySelectorAll('tr[data-testid^="si-row-"]')];
      const cols = heads.map((h, i) => ({ h, n: rows.filter((tr) => /\d/.test(tr.children[i]?.innerText ?? "")).length }));
      return { rows: rows.length, cols: cols.filter((c) => c.h), note: document.querySelector('[data-testid="si-finra-empty"]')?.textContent ?? "", coverage: document.querySelector('[data-testid="si-coverage"]')?.textContent ?? "" };
    });
    const waitFill = async (pred, ms) => {
      const t0 = Date.now();
      let f = await fill();
      while (!pred(f) && Date.now() - t0 < ms) { await sleep(1000); f = await fill(); }
      return { f, secs: Math.round((Date.now() - t0) / 1000) };
    };
    const colN = (f, re) => f.cols.find((c) => re.test(c.h))?.n ?? 0;

    await page.goto(`${BASE}/#/short-interest`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForSelector('[data-testid="si-source-finra"]', { timeout: 120000 });
    const pressed = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="si-source-"]')].find((b) => /shadow-sm/.test(b.className))?.getAttribute("data-testid") ?? "");
    const startedOn = await pressed();
    if (startedOn !== "si-source-workbook") await page.click('[data-testid="si-source-workbook"]');
    const isWb = (f) => !f.cols.some((c) => /days to cover/i.test(c.h));
    const isFi = (f) => f.cols.some((c) => /days to cover/i.test(c.h));
    const full = (f) => f.rows > 0 && colN(f, /^SI %/i) > 0 && colN(f, /own 3Y/i) > 0;
    const wb = await waitFill((f) => isWb(f) && full(f), 180000);
    info("Workbook", { ...wb.f, startedOn, secs: wb.secs });
    check("L5 Workbook source fills the table", isWb(wb.f) && full(wb.f), `${wb.secs}s · ${wb.f.rows} rows · ${wb.f.cols.map((c) => `${c.h} ${c.n}`).join(" · ")}`);
    await page.screenshot({ path: path.join(OUT, "si-workbook.png") });

    // Workbook → FINRA: when do rows appear, and when is every column (history included) filled?
    await page.click('[data-testid="si-source-finra"]');
    const t0 = Date.now();
    const rowsAt = await waitFill((f) => isFi(f) && f.rows > 0 && colN(f, /^SI %/i) > 0, 240000);
    await page.screenshot({ path: path.join(OUT, "si-finra-first.png") });
    const fi = await waitFill((f) => isFi(f) && full(f), 240000);
    const firstSecs = Math.round((Date.now() - t0) / 1000);
    info("FINRA (first switch)", { ...fi.f, rowsAfter: rowsAt.secs, filledAfter: firstSecs });
    check("L5 switching to FINRA shows rows within 15 s", isFi(rowsAt.f) && rowsAt.f.rows > 0 && rowsAt.secs <= 15, `rows after ${rowsAt.secs}s, every column after ${firstSecs}s`);
    const finraCols = fi.f.cols.filter((c) => !/^(ticker|name|company)$/i.test(c.h));
    const blank = finraCols.filter((c) => c.n === 0 && !/trend/i.test(c.h)).map((c) => c.h);
    check("L5 FINRA source fills every column", fi.f.rows > 0 && blank.length === 0, `${fi.f.rows} rows after ${fi.secs}s · ${fi.f.cols.map((c) => `${c.h} ${c.n}`).join(" · ")}${blank.length ? ` · blank: ${blank.join(", ")}` : ""}`);
    await page.screenshot({ path: path.join(OUT, "si-finra.png") });
    if (fi.f.note) info("empty note", fi.f.note);
    if (fi.f.coverage) info("coverage line (its numbers)", numbersOf(fi.f.coverage));

    // Back to Workbook and to FINRA again: both answers should now come from the cache.
    await page.click('[data-testid="si-source-workbook"]');
    const back = await waitFill((f) => isWb(f) && full(f), 120000);
    await page.click('[data-testid="si-source-finra"]');
    const again = await waitFill((f) => isFi(f) && full(f), 120000);
    info("switching again", `Workbook ${back.secs}s · FINRA ${again.secs}s`);
    check("L5 switching back and forth again is quick (≤ 5 s each)", back.secs <= 5 && again.secs <= 5, `Workbook ${back.secs}s · FINRA ${again.secs}s`);

    // Top Movers under FINRA
    await page.click('[data-testid="si-view-movers"]');
    await sleep(2500);
    const movers = await page.evaluate(() => document.querySelectorAll('[data-testid^="si-mover-up-"], [data-testid^="si-mover-down-"]').length);
    check("L5 FINRA Top Movers lists names", movers > 0, `${movers} movers`);
    await page.screenshot({ path: path.join(OUT, "si-finra-movers.png") });

    check("L5 no page errors", consoleErrors.filter((e) => /pageerror/.test(e)).length === 0, short(consoleErrors, 5));
    check("L5 no failed /api reads", failed.length === 0, short(failed, 8));
  } finally {
    await browser.close();
  }
  const after = await snapshot();
  const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
  check("read-only: stores unchanged (kv, workspaces, ticker labels)", changed.length === 0, changed.join(", ") || "unchanged");
  if (refused.length) info("refused (not sent)", short([...new Set(refused)], 10));
}

const failedChecks = results.filter((r) => !r.ok);
console.log(`\n${results.length - failedChecks.length}/${results.length} passed${failedChecks.length ? ` · failed: ${failedChecks.map((r) => r.name).join(" | ")}` : ""}`);
process.exit(failedChecks.length ? 1 : 0);
