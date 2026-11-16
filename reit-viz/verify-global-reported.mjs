// Global Reported column probe. Prod: BASE=https://45-63-20-126.sslip.io node verify-global-reported.mjs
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


const last = await (await fetch(`${BASE}/api/earnings-last`)).json();
const byT = new Map(); for (const r of last.rows) for (const t of r.tickers ?? []) byT.set(t, r);
check(last.rows.length > 5000 && !last.stale, `earnings-last populated (${last.rows.length} names, stale=${last.stale})`);
const cal = (d) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() - 7); let y = x.getUTCFullYear(), q = Math.floor(x.getUTCMonth() / 3); if (q === 0) { q = 4; y--; } return `${q}Q${String(y).slice(2)}`; };
const settle = async (sel) => { let st = 0; for (let i = 0; i < 160 && st < 6; i++) { await wait(500); const n = await page.evaluate((s) => document.querySelectorAll(s).length, sel).catch(() => 0); st = n > 0 ? st + 1 : 0; } if (st < 6) throw new Error(`${sel} never settled`); };
const cells = (prefix) => page.$$eval(`[data-testid^="${prefix}"]`, (els, p) => els.map((e) => ({ id: e.getAttribute("data-testid").slice(p.length), t: e.innerText.trim().replace(/\s+/g, " "), title: e.title })), prefix);

// Workbook tab
await page.goto(`${BASE}/?kiosk=1#/universe`, { waitUntil: "domcontentloaded" });
await settle('[data-testid^="universe-fund-"]');
await wait(3000);
const wb = await cells("universe-fund-");
const wbFilled = wb.filter((c) => c.t !== "—");
console.log(`  workbook: ${wbFilled.length}/${wb.length} filled; sample ${wbFilled.slice(0, 6).map((c) => `${c.id}=${c.t}`).join(", ")}`);
check(wbFilled.length >= wb.length * 0.9, "≥90% of workbook rows have a report");
for (const t of ["DLR", "EQIX", "ADC", "RYN", "WY", "O", "PLD"]) {
  const c = wb.find((x) => x.id === t), r = byT.get(t);
  if (!c || !r) { check(false, `${t} present`, `${!!c} ${!!r}`); continue; }
  const day = new Date(r.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  check(c.t.includes(day) && /\dQ\d\d/.test(c.t), `${t} shows ${day} (${c.t})`);
  check(c.title.includes("Reported"), `${t} tooltip explains`, c.title);
}
const dlr = wb.find((x) => x.id === "DLR");
check(/3Q26/.test(dlr?.t ?? "") && /●/.test(dlr?.t ?? ""), "DLR: 3Q26 + upload-behind dot", dlr?.t);
// Reported-only filter: window → expected count from the API
const etToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const cutoff = (n) => { const d = new Date(etToday + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
await page.click('[data-testid="universe-fundamentals-only"]');
for (const n of [7, 30]) {
  await page.select('[data-testid="universe-reported-window"]', String(n));
  await wait(1500);
  const rows = (await cells("universe-fund-")).map((c) => c.id);
  const want = wb.filter((c) => (byT.get(c.id)?.date ?? "") >= cutoff(n)).length;
  console.log(`  last ${n}d: ${rows.length} rows (API says ${want})`);
  check(Math.abs(rows.length - want) <= 1 && rows.every((t) => (byT.get(t)?.date ?? "9") >= cutoff(n) || /3Q|2Q/.test("")), `Reported only, last ${n}d keeps only those names`);
}
await page.select('[data-testid="universe-reported-window"]', "0");
await wait(1500);
check((await cells("universe-fund-")).length === wb.length, "window 'any' keeps every name");
await page.click('[data-testid="universe-fundamentals-only"]');
await wait(800);
// Global tab
await page.goto(`${BASE}/?kiosk=1#/global-universe`, { waitUntil: "domcontentloaded" });
await settle('[data-testid^="global-universe-fund-"]');
await wait(3000);
const gl = await cells("global-universe-fund-");
const glFilled = gl.filter((c) => c.t !== "—");
console.log(`  global page 1: ${glFilled.length}/${gl.length} filled; sample ${glFilled.slice(0, 6).map((c) => `${c.id}=${c.t}`).join(", ")}`);
check(glFilled.length >= gl.length * 0.8, "≥80% of Global page-1 rows (largest caps) have a report");
for (let i = 0; i < 2; i++) { await page.click('[data-testid="global-universe-col-reported"]'); await wait(800); }
const top = (await cells("global-universe-fund-"))[0];
console.log(`  newest first: ${top.id}=${top.t}`);
check(top.t !== "—", "sort desc puts a dated row first");
// Global "Reported only": default window 14d; count + rows match the API
eq(await page.$eval('[data-testid="global-universe-reported-window"]', (e) => e.value), "14", "Global window defaults to 14d");
await page.click('[data-testid="global-universe-reported-only"]');
for (const n of [14, 7]) {
  await page.select('[data-testid="global-universe-reported-window"]', String(n));
  await wait(2000);
  const label = await page.$eval('[data-testid="global-universe-reported-only"]', (e) => e.parentElement.innerText.replace(/\s+/g, " "));
  const shown = Number((label.match(/\(([\d,]+)\)/) ?? [])[1]?.replace(/,/g, ""));
  const rows = await cells("global-universe-fund-");
  const allIn = rows.every((c) => c.t !== "—");
  console.log(`  global last ${n}d: label count ${shown}, page rows ${rows.length}`);
  check(shown > 0 && rows.length === Math.min(200, shown) && allIn, `Global Reported only last ${n}d filters rows`);
}
await page.click('[data-testid="global-universe-reported-only"]');
await wait(1000);
check((await cells("global-universe-fund-")).length === 200, "unchecking restores the full page");
check(errors.length === 0, "no page errors", errors.slice(0, 3).join(" | "));
check(blocked.length === 0, "no blocked store writes", blocked.join(", "));
await browser.close();
console.log(fail ? `${fail} FAILED` : "ALL OK");
process.exit(fail ? 1 : 0);
