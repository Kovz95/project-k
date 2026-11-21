// Theme switch behaviour (docs/light-mode-plan.md T5):
//   · Charts live switch: with an indicator + a measurement + a zoomed range on
//     screen, the NavBar toggle restyles everything in place — no rebuild (same
//     chart objects), same visible range, measurement still drawn, no errors
//   · toggle cycles Dark → Light → System; Command Palette theme commands work
//   · no flash: a stored "light" paints light at first paint
//   · persistence: survives reload; a second tab and a kiosk window follow
//   · System follows an emulated prefers-color-scheme change
//
//   node verify-theme-switch.mjs [base]
// Write-safe: non-GET /api aborted; workspaces / custom-charts GET stubbed to [].
import { createRequire } from "module";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const BASE = (process.argv[2] || "http://localhost:5210/").replace(/\/?$/, "/");

let fails = 0;
const check = (name, ok, detail = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: "new", acceptInsecureCerts: true, args: ["--ignore-certificate-errors"],
  defaultViewport: { width: 1600, height: 1000 }, protocolTimeout: 180_000,
});
const errors = [];
async function newPage(ctx = browser) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e?.message ?? e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const u = req.url();
    if (u.includes("/api/") && req.method() !== "GET") return req.abort();
    if (req.method() === "GET" && /\/api\/(workspaces|custom-charts)(\?|$)/.test(u)) return req.respond({ status: 200, contentType: "application/json", body: "[]" });
    req.continue();
  });
  return page;
}
const htmlClass = (p) => p.evaluate(() => document.documentElement.className);
const bodyBg = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);

try {
  // ── Live switch on Charts (not kiosk: the NavBar toggle must be visible) ──
  const ctx = await browser.createBrowserContext();
  const page = await newPage(ctx);
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload({ waitUntil: "domcontentloaded" });
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(() => {
      const p = window.__chartsPanes && [...window.__chartsPanes.values()][0];
      if (!p) return false;
      try { return p.panes()[0].getSeries().some((s) => s.data().length > 200); } catch { return false; }
    });
    if (ok) break;
    await sleep(500);
  }
  await sleep(1500);
  check("starts dark (default)", (await htmlClass(page)).includes("dark"), await htmlClass(page));
  check("toggle shows Dark", (await page.$eval('[data-testid="theme-toggle"]', (b) => b.dataset.themePref)) === "dark");

  // Indicator on
  await page.click('[data-testid="toggle-indicators"]');
  await sleep(800);
  const sma = await page.$('[data-testid="toggle-sma"]');
  if (sma) { await sma.click(); await sleep(800); }
  await page.click('[data-testid="toggle-indicators"]').catch(() => {});
  await sleep(500);
  // Zoom: a known logical range
  const paneId = await page.evaluate(() => [...window.__chartsPanes.keys()].sort((a, b) => a - b)[0]);
  await page.evaluate((id) => {
    const c = window.__chartsPanes.get(id);
    const r = c.timeScale().getVisibleLogicalRange();
    c.timeScale().setVisibleLogicalRange({ from: r.to - 300, to: r.to });
  }, paneId);
  await sleep(600);
  // Measurement
  await page.click('[data-testid="draw-menu"]');
  await sleep(300);
  await page.evaluate(() => { const o = [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim() === "Measure"); o?.click(); });
  await sleep(500);
  const box = await page.evaluate((id) => document.querySelector(`[data-testid="chart-pane-${id}"]`).getBoundingClientRect().toJSON(), paneId);
  await page.mouse.move(box.left + box.width * 0.4, box.top + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.left + box.width * 0.6, box.top + box.height * 0.35, { steps: 8 });
  await page.mouse.up();
  await sleep(400);
  await page.mouse.move(5, 5);

  const snapshot = () => page.evaluate((id) => {
    const charts = [...window.__chartsPanes.values()];
    const c = window.__chartsPanes.get(id);
    const r = c.timeScale().getVisibleLogicalRange();
    // Teal/red measurement pixels in this pane
    const el = document.querySelector(`[data-testid="chart-pane-${id}"]`);
    let teal = 0;
    for (const cv of el.querySelectorAll("canvas")) {
      let d; try { d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; } catch { continue; }
      for (let i = 0; i < d.length; i += 16) if (Math.abs(d[i] - 8) < 30 && Math.abs(d[i + 1] - 153) < 35 && Math.abs(d[i + 2] - 129) < 35 && d[i + 3] > 100) teal++;
    }
    window.__themeProbeCharts = window.__themeProbeCharts || charts;
    return {
      n: charts.length,
      same: charts.every((ch, i) => window.__themeProbeCharts[i] === ch),
      from: +r.from.toFixed(2), to: +r.to.toFixed(2),
      text: c.options().layout.textColor,
      grid: c.options().grid.horzLines.color,
      teal,
    };
  }, paneId);
  const before = await snapshot();
  errors.length = 0;
  await page.click('[data-testid="theme-toggle"]'); // dark → light
  await sleep(1200);
  const after = await snapshot();
  check("toggle → Light: <html> class light", (await htmlClass(page)).includes("light"));
  check("page background turned light", /rgb\(24[0-9], 24[0-9], 2[45][0-9]\)/.test(await bodyBg(page)), await bodyBg(page));
  check("charts restyled in place (same chart objects, none rebuilt)", after.same && after.n === before.n, { before: before.n, after: after.n, same: after.same });
  check("visible range unchanged", after.from === before.from && after.to === before.to, { before: [before.from, before.to], after: [after.from, after.to] });
  check("axis text + grid colours changed for light", after.text !== before.text && after.grid !== before.grid, { before: [before.text, before.grid], after: [after.text, after.grid] });
  check("measurement still drawn after the switch", after.teal > 50, { before: before.teal, after: after.teal });
  check("toggle shows Light; stored", (await page.$eval('[data-testid="theme-toggle"]', (b) => b.dataset.themePref)) === "light"
    && (await page.evaluate(() => localStorage.getItem("reit-viz:theme"))) === "light");

  // Second tab follows (storage event)
  const tab2 = await newPage(ctx);
  await tab2.goto(`${BASE}?kiosk=1`, { waitUntil: "domcontentloaded" });
  await sleep(1500);
  check("kiosk window opens in the stored Light", (await htmlClass(tab2)).includes("light"));
  await page.bringToFront();
  await page.click('[data-testid="theme-toggle"]'); // light → system
  await sleep(600);
  check("toggle → System", (await page.$eval('[data-testid="theme-toggle"]', (b) => b.dataset.themePref)) === "system");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await sleep(600);
  check("System + OS light → light", (await htmlClass(page)).includes("light"), await htmlClass(page));
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await sleep(600);
  check("System + OS dark → dark", (await htmlClass(page)).includes("dark"), await htmlClass(page));
  const back = await snapshot();
  check("back on dark: chart colours restored exactly", back.text === before.text && back.grid === before.grid, { before: [before.text, before.grid], back: [back.text, back.grid] });
  await page.click('[data-testid="theme-toggle"]'); // system → dark (explicit)
  await sleep(800);
  check("toggle → Dark (cycle complete)", (await page.$eval('[data-testid="theme-toggle"]', (b) => b.dataset.themePref)) === "dark");
  check("other tab followed the explicit Dark (storage event)", (await htmlClass(tab2)).includes("dark"), await htmlClass(tab2));

  // Command palette
  await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
  await sleep(500);
  let palette = await page.$('[data-testid="command-palette-input"]');
  if (palette) {
    await palette.type("theme light");
    await sleep(400);
    const cmd = await page.$('[data-testid="cmd-theme-light"]');
    check("palette offers Theme: Light", !!cmd);
    if (cmd) { await cmd.click(); await sleep(600); }
    check("palette command applied Light", (await htmlClass(page)).includes("light") && (await page.evaluate(() => localStorage.getItem("reit-viz:theme"))) === "light");
  } else {
    check("command palette opens (Ctrl+K)", false);
  }

  // Reload keeps Light
  await page.reload({ waitUntil: "domcontentloaded" });
  check("reload keeps Light", (await htmlClass(page)).includes("light"));
  const real = errors.filter((t) => !/Failed to load resource|net::ERR_|Object is disposed|status of 4\d\d/.test(t));
  check("no console errors across the switches", real.length === 0, real.slice(0, 4));
  await ctx.close();

  // ── No flash: stored light paints light at first paint (CPU throttled) ──
  const ctx2 = await browser.createBrowserContext();
  const p2 = await newPage(ctx2);
  await p2.evaluateOnNewDocument(() => { try { localStorage.setItem("reit-viz:theme", "light"); } catch {} });
  const cdp = await p2.createCDPSession();
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  // Record the <html> class the moment <body> is inserted — before any module
  // (React, lib/theme) has run, so only the inline boot script can have set it.
  await p2.evaluateOnNewDocument(() => {
    const obs = new MutationObserver(() => {
      if (document.body && !window.__firstBodyClass) {
        window.__firstBodyClass = document.documentElement.className || "(none)";
        window.__appRanFirst = !!window.__chartsPanes || document.getElementById("root")?.childElementCount > 0;
        obs.disconnect();
      }
    });
    obs.observe(document, { childList: true, subtree: true });
  });
  await p2.goto(`${BASE}?kiosk=1`, { waitUntil: "domcontentloaded" });
  await sleep(300);
  const fp = await p2.evaluate(() => ({ cls: window.__firstBodyClass, appRanFirst: window.__appRanFirst }));
  check("no flash: <html> already light when <body> first appears (before the app runs)", fp.cls === "light" && fp.appRanFirst === false, fp);
  await ctx2.close();
} catch (e) {
  fails++;
  console.log("FAIL exception —", e?.message ?? e);
}
await browser.close();
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
