// Control sweep (docs/full-app-debug-plan.md, Phase 3): on each page, click
// every visible control (buttons, switches, tabs, checkboxes, selects) and
// record whether anything changed — page text, chart series / canvas ink, an
// opened menu / dialog — or whether it threw. Destructive or persisting
// controls (delete, remove, clear, reset, save, upload, export, exclude …) are
// skipped. Store writes are aborted; ?kiosk=1 (no autosave).
//
// Output per control: effect = changed | opened | inert | error | skipped.
// "inert" = nothing observable changed — reviewed by hand (some controls only
// matter in another state, e.g. a toggle whose section is empty).
//
// usage: NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-controls.mjs <outDir> --only=/a,/b [--max=150]
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const BASE = process.env.PROD_BASE || "https://45.63.20.126";
const args = process.argv.slice(2);
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) || "controls-out");
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const MAX = parseInt((args.find((a) => a.startsWith("--max=")) || "--max=150").slice(6), 10);
const READ_POST = /\/api\/(batch-[a-z-]+|basket\/(ohlc|series)|cohort-backtest|formula|liquidity\/adv$|pairs-screen|quotes\/live|rv-verdict-batch|yahoo-prices\/closes)(\?|$)/;
const SKIP = /pop|page-pop|popout|pop-out|delete|remove|clear|reset|wipe|upload|\bhide\b|duplicate|create|new basket|add to basket|load .*file|choose file|\bsave\b|save as|export|download|csv|exclude|restore|rename|\bmove\b|import|log ?out|sign ?out|replace|merge|apply to all|discard|refresh data|re-?parse|ingest|drop|trash|undo|redo|copy link|share|print|full ?screen|new tab|open in|kiosk|close all|^×$|^x$/i;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", acceptInsecureCerts: true,
  args: ["--no-sandbox", "--ignore-certificate-errors"], defaultViewport: { width: 1700, height: 1050 }, protocolTimeout: 300_000,
});

const FINGERPRINT = () => {
  // page text + every form control's current value / checked / pressed state
  const vals = [...document.querySelectorAll("select, input, [role=switch], [role=checkbox], [aria-pressed], [data-state]")].map((e) => `${e.value ?? ""}${e.checked ? 1 : 0}${e.getAttribute("aria-checked") ?? ""}${e.getAttribute("aria-pressed") ?? ""}${e.getAttribute("data-state") ?? ""}`).join(",");
  const text = (document.querySelector("main, #root")?.innerText ?? "") + vals;
  let h = 0; for (let i = 0; i < text.length; i += 7) h = (h * 31 + text.charCodeAt(i)) | 0;
  let series = 0, points = 0;
  try { const m = window.__chartsPanes; if (m) for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { series++; try { points += s.data().length; } catch {} } } catch {}
  let ink = 0;
  for (const cv of document.querySelectorAll("canvas")) {
    const r = cv.getBoundingClientRect(); if (r.width < 50 || r.height < 30) continue;
    // whole canvas, strided (a corner sample missed markers / range changes)
    try { const ctx = cv.getContext("2d"); if (!ctx) continue; const d = ctx.getImageData(0, 0, cv.width, cv.height).data; for (let i = 0; i < d.length; i += 4 * 37) ink += d[i] + d[i + 1] + d[i + 2]; } catch {}
  }
  const svgs = document.querySelectorAll("svg path, svg rect, svg circle").length;
  const overlays = document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]').length;
  return { h, len: text.length, series, points, ink, svgs, overlays, hash: location.hash };
};

const LIST = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight * 3 && cs.visibility !== "hidden" && cs.display !== "none" && !e.closest("[aria-hidden=true]"); };
  const els = [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], [role="combobox"], [role="radio"], input[type="checkbox"], input[type="radio"], select')]
    .filter((e) => vis(e) && !e.disabled && !e.closest("nav, header[data-navbar], [data-testid='status-bar'], [data-radix-popper-content-wrapper]"));
  const seen = new Set();
  return els.map((e, i) => {
    const label = (e.getAttribute("data-testid") || e.getAttribute("aria-label") || e.getAttribute("title") || e.innerText || e.value || "").trim().replace(/\s+/g, " ").slice(0, 60);
    const key = (e.getAttribute("data-testid") || "") + "|" + label + "|" + e.tagName;
    e.setAttribute("data-ctl-idx", String(i));
    return { idx: i, label, testid: e.getAttribute("data-testid") || "", tag: e.tagName.toLowerCase(), role: e.getAttribute("role") || "", key, dup: seen.has(key) ? true : (seen.add(key), false) };
  });
};

const routes = ONLY.length ? ONLY : ["/"];
const all = [];
for (const route of routes) {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on("request", (req) => (req.method() !== "GET" && req.url().includes("/api/") && !READ_POST.test(req.url()) ? req.abort() : req.continue()));
  const errs = []; page.on("pageerror", (e) => errs.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED|ERR_ABORTED|Failed to load resource/.test(m.text())) errs.push("console: " + m.text().slice(0, 200)); });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.goto(`${BASE}/?kiosk=1#${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  // settle: no spinner for 3 s, capped at 60 s
  const t0 = Date.now(); let quiet = 0;
  while (Date.now() - t0 < 60_000 && quiet < 3) { await sleep(1000); const s = await page.evaluate(() => [...document.querySelectorAll(".animate-spin")].filter((e) => e.getBoundingClientRect().width > 0).length).catch(() => 1); quiet = s ? 0 : quiet + 1; }
  await page.screenshot({ path: path.join(OUT, `${route.replace(/\W+/g, "_") || "root"}-0.png`) });
  const ctrls = (await page.evaluate(LIST)).filter((c) => !c.dup).slice(0, MAX);
  const res = [];
  for (const c of ctrls) {
    if (SKIP.test(c.label) || SKIP.test(c.testid)) { res.push({ ...c, effect: "skipped" }); continue; }
    const errBefore = errs.length;
    // re-find by testid/label (DOM re-renders), else by the stamped index
    const handle = await page.evaluateHandle((c) => {
      const all = [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], [role="combobox"], [role="radio"], input[type="checkbox"], input[type="radio"], select')];
      return (c.testid && all.find((e) => e.getAttribute("data-testid") === c.testid)) ||
        all.find((e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60) === c.label && e.tagName.toLowerCase() === c.tag) ||
        document.querySelector(`[data-ctl-idx="${c.idx}"]`);
    }, c);
    const el = handle.asElement();
    if (!el) { res.push({ ...c, effect: "gone" }); continue; }
    const before = await page.evaluate(FINGERPRINT);
    c.nBefore = await page.evaluate(() => document.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], select, input').length);
    try {
      if (c.tag === "select") {
        const opts = await el.evaluate((s) => [...s.options].map((o) => o.value));
        const cur = await el.evaluate((s) => s.value);
        const next = opts.find((v) => v !== cur);
        if (next === undefined) { res.push({ ...c, effect: "single-option" }); continue; }
        await el.select(next);
      } else {
        await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
        await el.click({ delay: 20 });
      }
    } catch (e) { res.push({ ...c, effect: "unclickable", note: e.message.slice(0, 80) }); continue; }
    await sleep(900);
    const after = await page.evaluate(FINGERPRINT);
    let effect = "inert";
    if (after.overlays > before.overlays) effect = "opened";
    else if (after.h !== before.h || after.series !== before.series || after.points !== before.points || Math.abs(after.ink - before.ink) > 2000 || after.svgs !== before.svgs || after.hash !== before.hash) effect = "changed";
    if (errs.length > errBefore) effect = "error";
    res.push({ ...c, effect, err: errs.slice(errBefore).join(" | ") || undefined, nav: after.hash !== before.hash ? after.hash : undefined });
    // A collapse toggle (sidebar section) hides the controls after it — click again to re-open.
    const nAfter = await page.evaluate(() => document.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], select, input').length);
    if (effect === "changed" && c.nBefore !== undefined && nAfter < c.nBefore - 5) { try { await el.click({ delay: 20 }); await sleep(600); } catch {} }
    // undo side effects: close overlays, return to the route
    if (after.overlays) { await page.keyboard.press("Escape"); await sleep(250); }
    if ((await page.evaluate(() => location.hash)) !== `#${route}`) { await page.goto(`${BASE}/?kiosk=1#${route}`, { waitUntil: "domcontentloaded" }); await sleep(4000); }
  }
  await page.screenshot({ path: path.join(OUT, `${route.replace(/\W+/g, "_") || "root"}-1.png`) });
  const count = (e) => res.filter((r) => r.effect === e).length;
  console.log(`${route.padEnd(22)} controls=${res.length} changed=${count("changed")} opened=${count("opened")} inert=${count("inert")} error=${count("error")} skipped=${count("skipped")} other=${res.length - ["changed", "opened", "inert", "error", "skipped"].reduce((s, e) => s + count(e), 0)} pageErrors=${errs.length}`);
  for (const r of res.filter((r) => r.effect === "error")) console.log(`    ERROR ${r.label} [${r.testid}] ${r.err}`);
  for (const r of res.filter((r) => r.effect === "inert")) console.log(`    inert  ${r.label} [${r.testid}] ${r.tag}${r.role ? "/" + r.role : ""}`);
  all.push({ route, controls: res, errs });
  fs.writeFileSync(path.join(OUT, "controls.json"), JSON.stringify(all, null, 1));
  await page.close();
}
await browser.close();
