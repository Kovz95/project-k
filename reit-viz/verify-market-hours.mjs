// Market Hours page probe. Local: start `npx vite --config vite.verify.config.mts`, then
//   node verify-market-hours.mjs
// Prod: BASE=https://45.63.20.126 EXPECT_FEED=1 node verify-market-hours.mjs
import { createRequire } from "module";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const BASE = process.env.BASE ?? "http://localhost:5210";
const SHOT = process.env.SHOT ?? "";
const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new",
  acceptInsecureCerts: true, args: ["--ignore-certificate-errors", "--no-sandbox"], defaultViewport: { width: 1600, height: 1000 },
});
const page = await browser.newPage();
await page.emulateTimezone("America/Los_Angeles"); // must not affect the page
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
let fail = 0;
const check = (ok, msg, extra = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${msg}${ok ? "" : "  " + extra}`); if (!ok) fail++; };
const eq = (got, want, msg) => check(JSON.stringify(got) === JSON.stringify(want), msg, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cell = (id) => page.$eval(`[data-testid="${id}"]`, (e) => e.innerText.trim().replace(/\s+/g, " "));
const setDate = async (d) => {
  await page.$eval('[data-testid="mh-date"]', (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, d);
  await wait(150);
};

// Never touch shared state: a fresh profile can otherwise autosave defaults over the user's
// workspace. Kiosk skips AutoSaveManager; writes are blocked and workspace reads stubbed
// (which also avoids the restore reload). After a prod run, diff /api/workspaces anyway.
const STORES = /\/api\/(prefs|workspaces|custom-charts|classification-overrides)/;
const blocked = [];
await page.setRequestInterception(true);
page.on("request", (req) => {
  const url = req.url();
  if (!STORES.test(url)) return req.continue();
  if (req.method() !== "GET") { blocked.push(`${req.method()} ${url}`); return req.abort(); }
  if (/\/api\/(workspaces|custom-charts)/.test(url)) return req.respond({ status: 200, contentType: "application/json", body: "[]" });
  return req.continue();
});

await page.goto(`${BASE}/?kiosk=1#/market-hours`, { waitUntil: "domcontentloaded" });
// A fresh profile reloads once at boot (lib/dataModeBoot), which kills a plain waitForSelector.
// Poll until the table has survived a few seconds.
let stable = 0;
for (let i = 0; i < 120 && stable < 6; i++) {
  await wait(500);
  const has = await page.evaluate(() => !!document.querySelector('[data-testid="mh-table"]')).catch(() => false);
  stable = has ? stable + 1 : 0;
}
if (stable < 6) throw new Error("Market Hours table never settled");
eq((await page.$$('[data-testid^="mh-row-"]')).length, 13, "13 markets listed");
const clock = await cell("mh-clock");
check(/^\d{1,2}:\d\d:\d\d[ap]m (GMT|BST)/.test(clock), "London clock shows a zone", clock);
const londonHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", hourCycle: "h12" }).format(new Date()).replace(/\D.*/, "");
check(clock.startsWith(`${londonHour}:`), "clock is London time in a Los Angeles browser", `${clock} vs ${londonHour}`);
check((await page.$('[data-testid="mh-col-next"]')) !== null, "live view has a Next column");
if (SHOT) await page.screenshot({ path: `${SHOT}-live.png` });

const GOLDEN = [
  ["2026-11-17", "2:30pm", "12:00am", "11:00pm−1d"],
  ["2027-03-16", "1:30pm", "12:00am", "11:00pm−1d"],
  ["2027-03-30", "2:30pm", "1:00am", "12:00am"],
  ["2027-04-06", "2:30pm", "1:00am", "1:00am"],
  ["2027-10-05", "2:30pm", "1:00am", "12:00am"],
  ["2027-11-02", "1:30pm", "12:00am", "11:00pm−1d"],
];
for (const [d, us, tk, asx] of GOLDEN) {
  await setDate(d);
  eq([await cell("mh-open-us"), await cell("mh-open-jpx"), await cell("mh-open-asx")], [us, tk, asx], `${d} opens`);
}
await setDate("2026-11-17");
eq(await cell("mh-open-lse"), "8:00am", "LSE open");
eq(await cell("mh-close-b3"), "8:55pm", "B3 winter close");
await setDate("2027-03-15");
eq(await cell("mh-close-b3"), "7:55pm", "B3 close follows the US change");
await setDate("2026-12-07");
check((await page.$eval('[data-testid="mh-row-us"]', (e) => e.innerText)).includes("2:00am"), "US overnight appears from 7 Dec");
await setDate("2026-11-14");
eq(await cell("mh-status-us"), "Weekend", "Saturday reads Weekend");
eq(await cell("mh-open-us"), "—", "no open at the weekend");
await setDate("2027-03-26");
eq(await cell("mh-status-lse"), "Holiday", "Good Friday from the manual list");
check((await page.$('[data-testid="mh-col-next"]')) === null, "no Next column on another date");
await setDate("2027-06-15");
await page.click('[data-testid="mh-local"]');
await wait(150);
eq([await cell("mh-open-us"), await cell("mh-open-jpx")], ["9:30am", "9:00am"], "local toggle shows exchange time");
await page.click('[data-testid="mh-local"]');

// A clock-change Sunday has a 23-hour axis, and every lane still fits.
await setDate("2027-03-28");
eq(await page.$$eval('[data-testid="mh-timeline"] .ml-24 > span', (x) => x.length), 8, "23-hour day draws 8 ticks at 3h");
await setDate("2027-06-15");
const lane = await page.$$eval('[data-testid="mh-lane-lse"] [data-kind="core"]', (x) => x.map((e) => e.style.left));
check(lane.length === 1 && Math.abs(parseFloat(lane[0]) - (8 / 24) * 100) < 0.1, "LSE timeline block starts at 08:00", String(lane));
const wrap = await page.$$eval('[data-testid="mh-lane-asx"] [data-kind="core"]', (x) => x.map((e) => [parseFloat(e.style.left), parseFloat(e.style.width)]));
check(wrap.length > 0 && wrap.every(([l, w]) => l >= 0 && l + w <= 100.01), "ASX blocks stay inside the day", JSON.stringify(wrap));
if (SHOT) await page.screenshot({ path: `${SHOT}-date.png` });

check((await page.$$('[data-testid="mh-gap"]')).length >= 1, "US/UK gap note present");
const change = await cell("mh-change-2027-03-14");
check(change.includes("NYSE 2:30pm–9:00pm → 1:30pm–8:00pm"), "clock change shows the London effect", change);

// Sorting.
await page.click('[data-testid="mh-today"]');
await wait(200);
const rowIds = () => page.$$eval('[data-testid^="mh-row-"]', (x) => x.map((e) => e.dataset.testid));
await page.click('[data-testid="mh-col-close"] button');
await wait(150);
const ids1 = await rowIds();
await page.click('[data-testid="mh-col-close"] button');
await wait(150);
check(JSON.stringify(ids1) !== JSON.stringify(await rowIds()), "Close column sorts both ways");

// The page scrolls inside the app shell, and the route answers JSON.
eq(await page.$eval('[data-testid="mh-page"]', (e) => getComputedStyle(e).overflowY), "auto", "page root scrolls");
const api = await page.evaluate(async () => { const r = await fetch("/api/market-holidays"); return [r.status, r.headers.get("content-type"), await r.text()]; });
check(api[0] === 200 && /json/.test(api[1] ?? ""), "holiday route answers JSON, not HTML", api.slice(0, 2).join(" "));
if (/json/.test(api[1] ?? "")) {
  const body = JSON.parse(api[2]);
  console.log("  holiday feed:", body.fetchedAt ? new Date(body.fetchedAt).toISOString() : "none", Object.entries(body.exchanges).map(([k, v]) => `${k}:${v.rows.length}/${v.coveredThrough}`).join(" "));
  if (process.env.EXPECT_FEED) {
    check(!!body.fetchedAt, "holiday feed fetched from FMP");
    check(body.exchanges.us.rows.some((r) => r.date === "2026-11-26" && r.closed), "Thanksgiving comes through the feed");
    check(body.exchanges.lse.rows.some((r) => r.date === "2026-12-24" && r.adjClose === "12:30"), "LSE half day comes through the feed");
  }
}
if (blocked.length) console.log("  blocked writes:", blocked.join(" | "));
const page24 = await page.$eval('[data-testid="mh-page"]', (e) => e.innerText.match(/(?<![:\d])\b\d\d:\d\d\b(?![:ap])/g));
eq(page24, null, "no 24-hour times left on the page");
eq(errors, [], "no console or page errors");
await browser.close();
console.log(fail ? `\n${fail} FAILED` : "\nAll page checks passed");
process.exit(fail ? 1 : 0);
