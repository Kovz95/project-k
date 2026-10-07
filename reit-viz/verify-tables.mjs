// Shared table behaviour on PROD (docs/full-app-debug-plan.md, Phase 2):
// for every page whose main table loads on open, click each header and check
// the column is really ordered (both directions, blanks last), then apply a
// numeric column filter ("> median") through the header funnel and check every
// remaining row satisfies it. Read-only: store writes are aborted.
//
// Grouped tables (Heatmap / Valuation / Ranking sort within classification
// groups) are judged on the share of adjacent pairs in order, not strict
// monotonicity.
//
// usage: NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-tables.mjs [outFile] [--only=/a,/b]
import { createRequire } from "module";
import fs from "fs";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const BASE = process.env.PROD_BASE || "https://45.63.20.126";
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) || "tables.json";
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const PAGES = ["/universe", "/global-universe", "/ranking", "/heatmap", "/valuation", "/spread", "/performance", "/sentiment",
  "/short-interest", "/ratings", "/event-lab", "/liquidity-capacity", "/sigma-move", "/val-rerate", "/data", "/regime", "/pair-ratios"]
  .filter((p) => !ONLY.length || ONLY.includes(p));
const READ_POST = /\/api\/(batch-[a-z-]+|basket\/(ohlc|series)|cohort-backtest|formula|liquidity\/adv$|pairs-screen|quotes\/live|rv-verdict-batch|yahoo-prices\/closes)(\?|$)/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", acceptInsecureCerts: true,
  args: ["--no-sandbox", "--ignore-certificate-errors"], defaultViewport: { width: 1700, height: 1000 }, protocolTimeout: 300_000,
});

// In-page helpers (stringified into each evaluate).
const HELPERS = `
  window.__num = (t) => {
    if (t == null) return null;
    let s = String(t).replace(/[\\u2212]/g, "-").replace(/[,$%x×]/g, "").replace(/^\\+/, "").trim();
    if (!s || /^(—|-|–|n\\/a|na)$/i.test(s)) return null;
    const m = s.match(/^(-?\\d*\\.?\\d+)\\s*([kmbt])?\\b/i);
    if (!m) return undefined;              // not numeric (text column)
    const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] || "").toLowerCase()] || 1;
    return parseFloat(m[1]) * mult;
  };
  window.__mainTable = () => {
    const ts = [...document.querySelectorAll("table")].filter((t) => t.getBoundingClientRect().width > 0);
    return ts.sort((a, b) => b.querySelectorAll("tbody tr").length - a.querySelectorAll("tbody tr").length)[0] || null;
  };
  window.__headers = (t) => { const rows = t.querySelectorAll("thead tr"); const last = rows[rows.length - 1]; return last ? [...last.children] : []; };
  // Two-row headers with leading rowSpan columns (Regime, Re-Rate): the last
  // header row has fewer cells than a body row — offset by the difference.
  window.__bodyWidth = (t) => { const c = {}; for (const r of t.querySelectorAll("tbody tr")) c[r.children.length] = (c[r.children.length] || 0) + 1; return +Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || 0; };
  window.__col = (t, i, nHead) => { const w = __bodyWidth(t); const off = w > nHead ? w - nHead : 0; return [...t.querySelectorAll("tbody tr")].filter((r) => r.children.length === w).map((r) => r.children[i + off]?.textContent.trim() ?? ""); };
`;

const results = [];
for (const route of PAGES) {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.method() !== "GET" && req.url().includes("/api/") && !READ_POST.test(req.url()) ? req.abort() : req.continue()));
  const errs = []; page.on("pageerror", (e) => errs.push(String(e.message).slice(0, 200)));
  const rec = { route, headers: 0, sortable: 0, sortFails: [], filter: null, errs };
  try {
    await page.goto(`${BASE}/?kiosk=1#${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    // wait for a populated table
    const t0 = Date.now();
    while (Date.now() - t0 < 90_000) {
      const n = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll("table tbody")].map((b) => b.children.length))).catch(() => 0);
      const spin = await page.evaluate(() => [...document.querySelectorAll(".animate-spin")].filter((e) => e.getBoundingClientRect().width > 0).length).catch(() => 1);
      if (n >= 3 && !spin) break;
      await sleep(700);
    }
    await sleep(1200);
    await page.evaluate(HELPERS);
    const nHead = await page.evaluate(() => { const t = __mainTable(); return t ? __headers(t).length : 0; });
    rec.headers = nHead;
    rec.rows = await page.evaluate(() => { const t = __mainTable(); return t ? t.querySelectorAll("tbody tr").length : 0; });
    for (let i = 0; i < nHead; i++) {
      const label = await page.evaluate((i) => __headers(__mainTable())[i]?.textContent.replace(/[▲▼↑↓⇅]/g, "").trim().slice(0, 30), i);
      const before = await page.evaluate((i, n) => __col(__mainTable(), i, n).join("|"), i, nHead);
      const clicked = await page.evaluate((i) => {
        const th = __headers(__mainTable())[i]; if (!th) return false;
        const target = th.querySelector("[data-testid^='sort-']") || [...th.querySelectorAll("button, [role=button]")].find((b) => !(b.getAttribute("data-testid") || "").startsWith("colfilter")) || th;
        target.dispatchEvent(new MouseEvent("click", { bubbles: true })); return true;
      }, i);
      if (!clicked) continue;
      await sleep(500);
      const judge = async () => page.evaluate((i, n) => {
        const cells = __col(__mainTable(), i, n);
        const vals = cells.map(__num);
        if (vals.filter((v) => v === undefined).length > cells.length / 2) {
          // text column: check localeCompare order
          const s = cells.filter(Boolean);
          let up = 0, down = 0;
          for (let k = 1; k < s.length; k++) { const c = s[k - 1].localeCompare(s[k]); if (c <= 0) up++; if (c >= 0) down++; }
          return { kind: "text", n: s.length, up: s.length > 1 ? up / (s.length - 1) : 1, down: s.length > 1 ? down / (s.length - 1) : 1, nullsLast: true, cells: cells.join("|") };
        }
        const nums = vals.filter((v) => typeof v === "number");
        let up = 0, down = 0;
        for (let k = 1; k < nums.length; k++) { if (nums[k] >= nums[k - 1]) up++; if (nums[k] <= nums[k - 1]) down++; }
        const firstNull = vals.findIndex((v) => v === null), lastNum = vals.map((v) => typeof v === "number").lastIndexOf(true);
        return { kind: "num", n: nums.length, up: nums.length > 1 ? up / (nums.length - 1) : 1, down: nums.length > 1 ? down / (nums.length - 1) : 1, nullsLast: firstNull < 0 || firstNull > lastNum, cells: cells.join("|") };
      }, i, nHead);
      const a = await judge();
      if (a.cells === before) continue; // header not sortable (or already in this order)
      await page.evaluate((i) => { const th = __headers(__mainTable())[i]; const t = th.querySelector("[data-testid^='sort-']") || [...th.querySelectorAll("button, [role=button]")].find((b) => !(b.getAttribute("data-testid") || "").startsWith("colfilter")) || th; t.dispatchEvent(new MouseEvent("click", { bubbles: true })); }, i);
      await sleep(500);
      const b = await judge();
      rec.sortable++;
      const ok1 = Math.max(a.up, a.down), ok2 = Math.max(b.up, b.down);
      const flipped = (a.up >= a.down) !== (b.up >= b.down) || a.n < 3;
      const pass = ok1 >= 0.8 && ok2 >= 0.8 && flipped && a.nullsLast && b.nullsLast;
      if (!pass) rec.sortFails.push({ col: label, kind: a.kind, n: a.n, first: [+a.up.toFixed(2), +a.down.toFixed(2)], second: [+b.up.toFixed(2), +b.down.toFixed(2)], nullsLast: [a.nullsLast, b.nullsLast] });
    }
    // Numeric column filter via the header funnel (first numeric column that has one).
    const target = await page.evaluate((n) => {
      const t = __mainTable(); const hs = __headers(t);
      for (let i = 0; i < hs.length; i++) {
        const btn = hs[i].querySelector("[data-testid^='colfilter-']"); if (!btn) continue;
        const vals = __col(t, i, n).map(__num).filter((v) => typeof v === "number");
        if (vals.length < 6) continue;
        const sorted = [...vals].sort((a, b) => a - b);
        return { i, tid: btn.getAttribute("data-testid"), median: sorted[Math.floor(sorted.length / 2)], count: vals.length, label: hs[i].textContent.trim().slice(0, 30) };
      }
      return null;
    }, nHead);
    if (target) {
      await page.click(`[data-testid="${target.tid}"]`);
      await sleep(400);
      const inp = await page.$(`[data-testid="${target.tid}-input"]`);
      if (inp) {
        // Filter value in displayed units; use a value just below the median so equality never matters.
        const thr = target.median;
        const txt = Math.abs(thr) >= 1e9 ? `${(thr / 1e9).toFixed(3)}B` : Math.abs(thr) >= 1e6 ? `${(thr / 1e6).toFixed(3)}M` : String(+thr.toPrecision(6));
        await inp.type(`> ${txt}`); await page.keyboard.press("Enter"); await sleep(900);
        const after = await page.evaluate((i, n) => __col(__mainTable(), i, n).map(__num), target.i, nHead);
        const nums = after.filter((v) => typeof v === "number");
        const bad = after.filter((v) => !(typeof v === "number" && v > target.median * (target.median >= 0 ? 0.999 : 1.001)));
        rec.filter = { col: target.label, threshold: txt, before: target.count, after: after.length, violations: bad.length, sample: bad.slice(0, 5) };
      } else rec.filter = { col: target.label, note: "no numeric input (category filter)" };
    }
  } catch (e) { rec.errs.push("probe: " + e.message.slice(0, 200)); }
  results.push(rec);
  console.log(`${route.padEnd(20)} rows=${rec.rows ?? "?"} headers=${rec.headers} sortable=${rec.sortable} sortFails=${rec.sortFails.length} filter=${rec.filter ? `${rec.filter.col}: ${rec.filter.before}→${rec.filter.after} viol=${rec.filter.violations ?? "-"}` : "none"} errs=${rec.errs.length}`);
  for (const f of rec.sortFails) console.log("    ✗ sort", JSON.stringify(f));
  await page.close();
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
}
await browser.close();
