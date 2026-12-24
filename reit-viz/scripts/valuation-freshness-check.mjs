// Price ÷ earnings multiples on the latest close, checked on a running viz
// (docs/live-valuation-plan.md P5).
//
//   node scripts/valuation-freshness-check.mjs [vizBase]
//   vizBase  default https://45-63-20-126.sslip.io (prod). With the site login on,
//            set VIZ_PASSWORD. VALUATION_ONLY=server skips the browser. CI runs it
//            from .github/workflows/verify-prod.yml (what=valuation); CHROME_PATH and
//            PUPPETEER_DIR point it at a browser and puppeteer-core. Needs Node 22.18+
//            (it imports the app's own rules from shared/*.ts).
//
//   V1  the daily price update reaches the last finished session, or says why not
//   V2  every name and every price ÷ earnings series is on that day at the last workbook
//       multiple × the price move (= today's close ÷ the held estimate), within 1e-6, or is
//       listed with its reason; estimates are held, EV stops at the workbook's day
//   V3  names that reported their Q4 after the workbook have FY1 on the workbook's FY2 estimate
//   V4  /api/valuation-asof says the same days
//   V5  the pages: the as-of chip with those days, EV marked held, nothing failing, and an
//       open tab that picks up a price update
//
// Read-only: the browser refuses every non-GET /api call but known reads, and /api/kv,
// /api/workspaces and /api/ticker-labels are compared before and after. Prints names,
// dates, counts and relative differences, never workbook values; takes no screenshots.
import { createRequire } from "module";
import { fyLabelOf, nextYearSeries } from "../shared/fyLabels.ts";
import { classifyPriceSeries, priceEarningsEstimate } from "../shared/valuationRules.ts";
import { isNyseTradingDay, nyClock } from "../shared/usMarketCalendar.ts";

const BASE = (process.argv[2] || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = { accept: "application/json" };
let SESSION = "";
{
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (st?.enabled) {
    if (!process.env.VIZ_PASSWORD) { console.error(`${BASE} has the login on: set VIZ_PASSWORD.`); process.exit(2); }
    const r = await fetch(`${BASE}/login`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
    const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
    if (!c) { console.error(`sign-in to ${BASE} failed: HTTP ${r.status}`); process.exit(2); }
    headers.cookie = c; SESSION = c.slice("viz_session=".length);
  }
}
const get = async (p) => { const r = await fetch(BASE + p, { headers }); if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`); return r.json(); };
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  — ${d}` : ""}`);
};
const info = (label, v) => console.log(`      ${label}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
// Counts only, unless SHOW_NAMES=1 (never in CI): the repository is public, and a list of tickers or series names
// says which names the workbook holds. Until 2026-12-24 every run printed the multiples stopped inside the workbook.
const few = (a, n = 12) => (process.env.SHOW_NAMES === "1" ? `${a.length}${a.length ? `: ${a.slice(0, n).join("; ")}${a.length > n ? " …" : ""}` : ""}` : `${a.length}`);
const snapshot = async () => JSON.stringify([await get("/api/kv"), (await get("/api/workspaces")).map((w) => [w.id, w.updatedAt]), await get("/api/ticker-labels").catch(() => null)]);
const before = await snapshot();

// ── V1: the price update ─────────────────────────────────────────────────────
let ext = await get("/api/price-extension");
for (let i = 0; i < 20 && !(await get("/api/data/status")).dataStamp; i++) { await sleep(15_000); ext = await get("/api/price-extension"); } // a rebuild in progress
const status = await get("/api/data/status");
const extended = ext.state === "extended", wbLast = extended ? ext.workbookLastDate : status.workbookLastDate, through = extended ? ext.extendedThrough : wbLast;
const back = (d) => { const x = new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10); return isNyseTradingDay(x) ? x : back(x); };
const ny = nyClock(), latest = isNyseTradingDay(ny.date) && ny.mins >= 16 * 60 + 20 ? ny.date : back(ny.date);
// The nightly run is at 22:15 UTC: until it has finished, the session before is the newest due.
const due = Date.now() >= Date.parse(`${latest}T22:45:00Z`) ? latest : back(latest);
console.log(`${BASE}: mode ${status.mode}, workbook to ${wbLast}, prices through ${through}; last finished session ${latest}`);
if (extended) info("last run", ext.lastRun);
check("V1 prices reach the last finished session", through >= due && through <= latest, `through ${through}; due ${due}, newest possible ${latest}`);
const skipped = ext.skipped ?? {}, rolled = extended ? ext.rolled ?? {} : {};
info("names not updated", few(Object.entries(skipped).map(([t, why]) => `${t} (${why})`)));
if (ext.alertDb?.error) info("alert price database not read", ext.alertDb.error);

// ── V2 / V3: every series ────────────────────────────────────────────────────
const metas = await get("/api/tickers"), asof = await get("/api/valuation-asof");
const stat = { names: metas.length, series: 0, current: 0, formula: 0, formulaOff: 0 };
const wrong = [], missing = [], estWrong = [], evMoved = [], asofWrong = [], rollWrong = [], stoppedInWorkbook = [], nta = [];
const last = (a, max) => { let i = Math.min(max, a.length - 1); while (i >= 0 && a[i] == null) i--; return i; };
const near = (a, b) => a === b || (a != null && b != null && Math.abs(a / b - 1) <= 1e-6);
for (const { ticker: t, metrics = [] } of metas) {
  const own = metrics.filter((m) => !m.includes(" · "));
  const pe = own.filter((m) => classifyPriceSeries(m) === "price-earnings"), ev = own.filter((m) => classifyPriceSeries(m) === "held-ev");
  if (own.some((m) => /EPRA NTA/i.test(m) && /^P\b/.test(m))) nta.push(t);
  const est = [...new Set([...pe.map((m) => priceEarningsEstimate(m)?.estimateMetric), ...own.filter((m) => fyLabelOf(m) && classifyPriceSeries(m) === "carry")])].filter((m) => m && own.includes(m));
  if (!pe.length) continue;
  const d = await get(`/api/ticker/${encodeURIComponent(t)}?${["close", ...pe, ...est, ...ev].map((m) => `m=${encodeURIComponent(m)}`).join("&")}`);
  const D = d.dates, n = D.indexOf(wbLast) + 1, N = D.length;
  const S = (m) => d.metrics[m] && Array.from({ length: N }, (_, i) => d.metrics[m][i] ?? null);
  const close = S("close"); if (!close) continue;
  const c0 = last(close, n - 1), end = last(close, N - 1), upd = !skipped[t];
  if (upd && D[end] !== through) missing.push(`${t} close ends ${D[end]}`);
  const roll = rolled[t] ? D.indexOf(rolled[t]) : -1, has = (m) => !!d.metrics[m];
  const asT = asof.tickers[t.toUpperCase()];
  if (asT?.price !== D[end]) asofWrong.push(`${t} price ${asT?.price} vs ${D[end]}`);
  if ((asT?.rolled ?? null) !== (rolled[t] ?? null)) asofWrong.push(`${t} rolled ${asT?.rolled} vs ${rolled[t]}`);
  /** What the rules give series `m` on new day i: undefined = it stopped in the workbook. */
  const expected = (m, i, move) => {
    const a = S(m), at = a ? last(a, n - 1) : -1;
    if (at < 0 || at < c0 - 10) return undefined;
    return move ? (close[i] == null ? null : (a[at] * close[i]) / close[at]) : a[at];
  };
  const onDay = (m, i, move) => {
    const src = roll >= 0 && i >= roll ? nextYearSeries(m, has) : null;
    if (!src) return expected(m, i, move);
    const next = expected(src, i, move), e = priceEarningsEstimate(src)?.estimateMetric;
    return next !== undefined ? next : e && has(e) && expected(e, i, false) !== undefined ? null : expected(m, i, move);
  };
  for (const m of pe) {
    const a = S(m); if (!a || last(a, N - 1) < 0) continue;
    stat.series++;
    const e = S(priceEarningsEstimate(m)?.estimateMetric), w = last(a, n - 1);
    if (e && w >= 0 && e[w] > 0 && close[w]) { stat.formula++; if (Math.abs(close[w] / e[w] / a[w] - 1) > 0.005) stat.formulaOff++; }
    if (!upd) { if (last(a, N - 1) >= end) stat.current++; continue; }
    let bad = null, stopped = false;
    for (let i = n; i < N; i++) {
      const x = onDay(m, i, true);
      if (x === undefined) stopped = true;
      if (!near(a[i], x ?? null)) { bad = `${t} ${m} ${D[i]}: ${a[i] == null || x == null ? (x == null ? "has a value, none expected" : "empty") : `off ${((a[i] / x - 1) * 100).toFixed(4)} %`}`; break; }
    }
    if (bad) { wrong.push(bad); if (roll >= 0 && nextYearSeries(m, has)) rollWrong.push(bad); }
    else if (stopped || last(a, N - 1) < end) { stoppedInWorkbook.push(`${t} ${m} ${D[last(a, N - 1)]}`); if (!asT?.older?.[m] && last(a, N - 1) < end) asofWrong.push(`${t} ${m} not listed as older`); }
    else stat.current++;
  }
  for (const m of est) { const a = S(m); if (!a || !upd) continue; for (let i = n; i < N; i++) { const x = onDay(m, i, false); if (x !== undefined && a[i] !== null && a[i] !== x) { estWrong.push(`${t} ${m} ${D[i]}`); break; } } }
  for (const m of ev) { const a = S(m); if (a && last(a, N - 1) >= n) evMoved.push(`${t} ${m}`); }
}
info("checked", `${stat.names} names, ${stat.series} price ÷ earnings series: ${stat.current} on their name's last close`);
info("stopped inside the workbook, so nothing to hold", few(stoppedInWorkbook, 30));
info("multiples equal to close ÷ the stored estimate on their last workbook day", `${stat.formula - stat.formulaOff} of ${stat.formula}`);
check("V2 every updated name's close is on the last day", !missing.length, few(missing));
check("V2 every price ÷ earnings series is the last close ÷ the held estimate", stat.series > 0 && !wrong.length, few(wrong));
check("V2 estimates are held at the workbook's values", !estWrong.length, few(estWrong));
check("V2 EV series stop at the workbook's day", !evMoved.length, few(evMoved));
const q4 = Object.entries(rolled);
info("names whose FY1 moved to the next year (Q4 reported since the workbook)", few(q4.map(([t, d]) => `${t} ${d}`), 40));
check("V3 their FY1 multiples use the workbook's FY2 estimate from that day", !rollWrong.length && q4.every(([, d]) => d > wbLast && d <= through), few(rollWrong));
check("V4 the as-of endpoint gives the same days", !asofWrong.length && asof.workbookLastDate === wbLast, few(asofWrong));
if (nta.length) info("P / EPRA NTA is back in the workbook: check its units (plan §9)", few(nta));

// ── V5: the pages ────────────────────────────────────────────────────────────
if (process.env.VALUATION_ONLY !== "server") {
  const PRICE = `price ${through.slice(5)}`, E = wbLast.slice(5);
  const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--window-size=1600,1000", "--no-sandbox"], defaultViewport: { width: 1600, height: 1000 }, protocolTimeout: 180000 });
  const refused = new Set(), errors = [], failed = new Set();
  let route = "", fakeStamp = "";
  try {
    const u = new URL(BASE);
    if (SESSION) await browser.defaultBrowserContext().setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(`${route}: ${e.message.slice(0, 200)}`));
    page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("/api/")) failed.add(`${r.status()} ${r.url().replace(BASE, "").slice(0, 120)}`); });
    const cdp = await page.createCDPSession();
    const json = (requestId, body) => cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") }).catch(() => {});
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: ["*/api/prefs*", "*/api/custom-charts*", "*/api/classification-overrides*", "*/api/exclusions*", "*/api/alerts*", "*/api/ticker-labels/*"] });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
    cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
      const p = request.url.replace(BASE, ""), reading = request.method === "GET" || request.method === "HEAD";
      if (request.method === "GET" && /^\/api\/workspaces(\?|$)/.test(p)) return json(requestId, []); // the saved view isn't opened
      if (fakeStamp && /^\/api\/data\/status/.test(p)) return json(requestId, { ...status, dataStamp: fakeStamp });
      if (reading || /^\/api\/(batch-[a-z-]+|yahoo-prices\/(bars|closes)|sa\/[a-z0-9-]+\/(get|list|search)[A-Za-z0-9]*)\b/.test(p)) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
      refused.add(`${request.method} ${p}`);
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    });
    const chips = () => page.evaluate(() => [...document.querySelectorAll('[data-testid*="asof-chip"],[data-testid*="series-asof"]')].filter((e) => e.getBoundingClientRect().width).map((e) => [e.dataset.testid, e.textContent.trim().slice(0, 140)]));
    const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? "", sel);
    const open = async (r, wait) => {
      route = r; await page.goto("about:blank"); await page.goto(`${BASE}/#/${r}`, { waitUntil: "domcontentloaded", timeout: 180000 }).catch(() => {});
      if (wait) await page.waitForFunction((id) => document.querySelector(`[data-testid="${id}"]`), { timeout: 60000 }, wait).catch(() => {});
      await sleep(wait ? 2500 : 6000);
    };
    // These open on a valuation: the chip must be there with the right days.
    const WITH = { heatmap: "heatmap-asof-chip", ranking: "rank-asof-chip", scatter: "scatter-asof-chip", "valuation-workbench": "vwb-asof-chip", "premium-discount": "pd-asof-chip", "attribution-screener": "ascr-asof-chip", "pd-screener": "pds-asof-chip", "val-rerate": "vrr-asof-chip", screener: "screener-asof-chip", "universal-screener": "uhs-asof-chip" };
    for (const [r, id] of Object.entries(WITH)) {
      await open(r, id);
      const mine = (await chips()).find(([t]) => t === id)?.[1] ?? "", held = await page.evaluate(() => document.querySelectorAll('[data-testid="ev-held"]').length);
      check(`V5 #/${r}: the chip has the right days`, mine.includes(PRICE) && mine.includes(E), `${mine || "none"}${held ? `; EV held marks ${held}` : ""}`);
      if (r === "heatmap" && extended) check("V5 Heatmap marks its EV columns held", held > 0, `${held}`);
    }
    // The rest open on price, a pair or an empty form: no errors, and any chip they show is right.
    const REST = ["walls", "weekly-ranks", "book", "rank-matrix", "correlation", "pca", "pairs", "pair-rank", "pair-ratios", "pair-screener", "macro-sensitivity", "regime", "event-lab", "sigma-move", "earnings-reaction", "scanner", "fib-analysis", "trend-template", "gap-analysis", "z-optimizer", "pair-optimizer", "momentum", "ma-crossover", "roc-optimizer", "combo-optimizer", "rsi-regime", "oscillators", "range-optimizer", "harsi-optimizer", "slow-stoch-optimizer", "dual-ma-optimizer", "tva-optimizer", "levels", "auto-trendline-backtest", "price-action", "similar-setups", "mtf-setups", "setups-screener", "analogs", "ma-slope", "pattern-screener", "basket-performance", "baskets", "data", "performance", "setups"];
    const blank = [], wrongChip = []; let shown = 0;
    for (const r of REST) {
      await open(r);
      const c = await chips(), len = await page.evaluate(() => document.body.innerText.length);
      if (len < 300) blank.push(r);
      for (const [t, s] of c) { shown++; if (/price/.test(s) && !s.includes(PRICE)) wrongChip.push(`${r} ${t}: ${s}`); }
    }
    check(`V5 ${REST.length} more pages render, and the ${shown} chips on them have the right days`, !blank.length && !wrongChip.length, [...blank.map((r) => `${r} is blank`), ...wrongChip].join("; "));
    // A multiple picked by hand.
    for (const [r, id, m, want] of [["pairs", "pairs-metric-a", "P/FFO FY2", PRICE], ["pairs", "pairs-metric-a", "EV/EBITDA FY2", `EV as of ${E}`], ["pair-ratios", "ratio-metric", "P/AFFO FY2", PRICE], ["ma-slope", "ma-slope-metric-metric", "P/FFO FY2", PRICE]]) {
      await open(r);
      await page.evaluate((i) => document.querySelector(`[data-testid="${i}"]`)?.click(), id); await sleep(1000);
      await page.keyboard.type(m); await sleep(1000);
      const ok = await page.evaluate((i, m) => { const o = document.querySelector(`[data-testid="${i}-opt-${m}"]`); o?.click(); return !!o; }, id, m); await sleep(5000);
      const c = await chips();
      check(`V5 #/${r} after picking ${m}`, ok && c.some(([, t]) => t.includes(want)), c.length ? c.map(([, t]) => t).join(" | ") : `picked ${ok}, no chip`);
    }
    // Charts, opened from a Heatmap cell.
    await open("heatmap", "heatmap-asof-chip");
    await page.evaluate(() => [...document.querySelectorAll("td[title*='Charts']")][0]?.click()); await sleep(12000); route = "charts";
    const cc = (await chips()).filter(([t]) => t === "charts-asof-chip");
    check("V5 Charts: one chip in the toolbar, right days", cc.length === 1 && cc[0][1].includes(PRICE), cc.map(([, t]) => t).join(" | ") || "none");
    // A price update landing under an open tab.
    await open("heatmap", "heatmap-asof-chip"); await sleep(3000);
    let reads = 0; const count = (q) => { if (/\/api\/(batch-|ticker\/|valuation-asof)/.test(q.url())) reads++; };
    page.on("request", count);
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await sleep(4000);
    const idle = reads; reads = 0; fakeStamp = new Date().toISOString();
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await sleep(9000);
    check("V5 an open tab refetches when the data changed, and only then", idle === 0 && reads > 0 && !!(await text('[data-testid="data-refresh-reload"]')), `without a change ${idle} reads, with one ${reads}`);
    page.off("request", count); fakeStamp = "";
    // The Global Universe's own date, and Series Health.
    await open("global-universe", "gu-export-date");
    check("V5 Global Universe names its export's date", !!asof.globalUniverse?.exportDate && (await text('[data-testid="gu-export-date"]')).includes(asof.globalUniverse.exportDate), asof.globalUniverse?.exportDate ?? "none");
    await page.click('[data-testid="data-manager-btn"]');
    await page.waitForSelector('[data-testid="series-health-toggle"]', { timeout: 60000 });
    if (!(await page.$('[data-testid="series-health-price-update"]'))) await page.click('[data-testid="series-health-toggle"]');
    if (extended) {
      await page.waitForSelector('[data-testid="series-health-held-ev"]', { timeout: 90000 }).catch(() => {});
      check("V5 Series Health lists EV as held", /held at the workbook value/.test(await text('[data-testid="series-health-held-ev"]')));
      if (q4.length) check("V5 Series Health lists the names whose FY1 moved on", q4.every(([t]) => t) && (await text('[data-testid="series-health-rolled"]')).includes(q4[0][0]));
    }
    check("V5 no page errors", !errors.length, few(errors, 8));
    check("V5 no failed /api reads", !failed.size, few([...failed]));
    info("requests refused", [...refused].join(", ") || "none");
  } finally { await browser.close(); }
}

check("the stores are unchanged (kv, workspaces, ticker labels)", before === (await snapshot()));
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
