// Light / dark theme crawl (docs/light-mode-plan.md T5). Every route in App.tsx, in
// both themes:
//   · screenshot per route × theme
//   · contrast finder: every visible text element (HTML text + SVG chart labels)
//     against its composited background; flags < 4.5:1 (normal) / < 3:1 (large)
//   · dark-canvas check (light theme): chart canvases that paint a dark background
//   · console errors
//
//   node verify-theme.mjs [base] [--only=/,/pairs] [--themes=light,dark] [--out=dir] [--wait-for=css]
//
// Write-safe: ?kiosk=1 (no AutoSaveManager), non-GET /api aborted except read-only
// computation POSTs, GET /api/workspaces + /api/custom-charts stubbed to [] (clean
// default layouts, nothing restored).
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const args = process.argv.slice(2);
const BASE = (args.find((a) => /^https?:/.test(a)) || "http://localhost:5210/").replace(/\/?$/, "/");
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const THEMES = ((args.find((a) => a.startsWith("--themes=")) || "").slice(9) || "light,dark").split(",");
const OUT = (args.find((a) => a.startsWith("--out=")) || "").slice(6) || path.join(process.env.TEMP || ".", "verify-theme");
const WAIT_FOR = (args.find((a) => a.startsWith("--wait-for=")) || "").slice(11);
const READ_POST = /\/api\/(batch-[a-z-]+|basket\/(ohlc|series)|cohort-backtest|formula|liquidity\/adv$|pairs-screen|quotes\/live|rv-verdict-batch|yahoo-prices\/closes)(\?|$)/;
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });

const appSrc = fs.readFileSync(new URL("./client/src/App.tsx", import.meta.url), "utf8");
let routes = [...new Set([...appSrc.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]))].filter((r) => !r.includes(":"));
// Charts is the default page (no <Route path="/">) — crawl it too.
if (!routes.includes("/")) routes.unshift("/");
if (ONLY.length) routes = routes.filter((r) => ONLY.includes(r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: "new",
  acceptInsecureCerts: true,
  args: ["--ignore-certificate-errors"],
  defaultViewport: { width: 1440, height: 900 },
  protocolTimeout: 240_000,
});

// In-page audit (stringified into the page).
function audit() {
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || "");
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1,
  });
  const rootBg = parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  const bgCache = new Map();
  const bgOf = (el) => {
    if (!el || el === document.documentElement) return rootBg;
    if (bgCache.has(el)) return bgCache.get(el);
    const own = parse(getComputedStyle(el).backgroundColor);
    const under = bgOf(el.parentElement);
    const v = own && own.a > 0 ? (own.a >= 0.999 ? { ...own, a: 1 } : over(own, under)) : under;
    bgCache.set(el, v);
    return v;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.visibility === "hidden" || cs.display === "none") return false;
      o *= +cs.opacity;
    }
    return o >= 0.6;
  };
  const describe = (el) => {
    const cls = (typeof el.className === "string" ? el.className : el.getAttribute("class") || "").split(/\s+/).filter((c) => /text-|bg-|fill-|opacity/.test(c)).slice(0, 4).join(".");
    const tid = el.closest("[data-testid]")?.getAttribute("data-testid") || "";
    return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${tid ? " @" + tid : ""}`;
  };
  const flags = [];
  let checked = 0;
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[aria-hidden='true'], [disabled], [aria-disabled='true'], canvas, script, style, noscript")) continue;
    const isSvgText = el.tagName === "text" || el.tagName === "tspan";
    if (!isSvgText) {
      let own = "";
      for (const n of el.childNodes) if (n.nodeType === 3) own += n.textContent;
      if (!own.trim()) continue;
    } else if (!el.textContent.trim()) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    let fg = parse(isSvgText ? cs.fill : cs.color);
    if (!fg || fg.a === 0) continue;
    const bg = bgOf(isSvgText ? el.closest("svg")?.parentElement : el);
    if (fg.a < 1) fg = over(fg, bg);
    checked++;
    const px = parseFloat(cs.fontSize) || 12;
    const bold = (+cs.fontWeight || 400) >= 600;
    const large = px >= 24 || (bold && px >= 18.66);
    const r = ratio(fg, bg);
    const min = large ? 3 : 4.5;
    if (r < min) {
      flags.push({
        r: +r.toFixed(2), min, text: (isSvgText ? el.textContent : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("")).trim().slice(0, 40),
        el: describe(el), fg: `rgb(${Math.round(fg.r)},${Math.round(fg.g)},${Math.round(fg.b)})`, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
      });
    }
  }
  // Canvases painting a dark background (light theme check).
  const darkCanvases = [];
  for (const c of document.querySelectorAll("canvas")) {
    const rr = c.getBoundingClientRect();
    if (rr.width < 60 || rr.height < 40 || !visible(c)) continue;
    let ctx;
    try { ctx = c.getContext("2d"); } catch { continue; }
    if (!ctx) continue;
    let data;
    try { data = ctx.getImageData(0, 0, c.width, c.height).data; } catch { continue; }
    let dark = 0, opaque = 0;
    for (let i = 0; i < data.length; i += 4 * 16) {
      if (data[i + 3] < 200) continue;
      opaque++;
      if (lum({ r: data[i], g: data[i + 1], b: data[i + 2] }) < 0.03) dark++;
    }
    const total = data.length / (4 * 16);
    if (opaque / total > 0.4 && dark / opaque > 0.5) darkCanvases.push(describe(c.parentElement || c));
  }
  return { checked, flags, darkCanvases, htmlClass: document.documentElement.className };
}

const report = [];
for (const route of routes) {
  for (const theme of THEMES) {
    const page = await browser.newPage();
    const errors = [];
    let inflight = 0, lastNet = Date.now();
    page.on("pageerror", (e) => errors.push(String(e?.message ?? e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const u = req.url();
      if (u.includes("/api/") && req.method() !== "GET" && !READ_POST.test(u)) return req.abort();
      if (req.method() === "GET" && /\/api\/(workspaces|custom-charts)(\?|$)/.test(u)) {
        return req.respond({ status: 200, contentType: "application/json", body: "[]" });
      }
      inflight++; lastNet = Date.now();
      req.continue();
    });
    const done = () => { inflight = Math.max(0, inflight - 1); lastNet = Date.now(); };
    page.on("requestfinished", done);
    page.on("requestfailed", done);
    const t0 = Date.now();
    let result = null;
    try {
      await page.goto(`${BASE}?kiosk=1&theme=${theme}#${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      // Settle: network quiet for 2.5 s (max 30 s), then a beat for charts to paint.
      while (Date.now() - t0 < 30_000 && !(inflight === 0 && Date.now() - lastNet > 2500)) await sleep(300);
      // --wait-for=<css>: slow client-side compute (Pair Ratios' 4,851 pairs) finishes
      // long after the network goes quiet — poll up to 3 min for the content to exist.
      if (WAIT_FOR) {
        const tw = Date.now();
        while (Date.now() - tw < 180_000 && !(await page.$(WAIT_FOR).catch(() => null))) await sleep(1000);
        if (!(await page.$(WAIT_FOR).catch(() => null))) errors.push(`wait-for: ${WAIT_FOR} never appeared`);
      }
      await sleep(1500);
      result = await page.evaluate(audit);
      await page.screenshot({ path: path.join(OUT, "shots", `${route.replace(/[^a-z0-9]+/gi, "_") || "_root"}-${theme}.png`) });
    } catch (e) {
      errors.push(`crawl: ${e?.message ?? e}`);
    }
    const real = errors.filter((t) => !/Failed to load resource|net::ERR_|Object is disposed|status of 4\d\d/.test(t));
    const serious = result ? result.flags.filter((f) => f.r < 3).length : null;
    report.push({ route, theme, ms: Date.now() - t0, ...result, serious, errors: real });
    console.log(`${route.padEnd(28)} ${theme.padEnd(5)} checked=${result?.checked ?? "-"} flags=${result?.flags.length ?? "-"} (<3:1 ${serious ?? "-"}) darkCanvas=${result?.darkCanvases.length ?? "-"} errors=${real.length}${result && !result.htmlClass.includes(theme) ? " CLASS=" + result.htmlClass : ""}`);
    await page.close().catch(() => {});
  }
}
await browser.close();
fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 1));

// Summary: totals per theme + most common light-theme offenders.
for (const theme of THEMES) {
  const rows = report.filter((r) => r.theme === theme);
  const sum = (k) => rows.reduce((a, r) => a + (Array.isArray(r[k]) ? r[k].length : r[k] ?? 0), 0);
  console.log(`\n${theme}: routes=${rows.length} flags=${sum("flags")} serious(<3:1)=${sum("serious")} darkCanvases=${sum("darkCanvases")} errors=${sum("errors")}`);
}
const tally = new Map();
for (const r of report.filter((x) => x.theme === "light")) for (const f of r.flags || []) {
  const k = `${f.el} fg=${f.fg} bg=${f.bg}`;
  const t = tally.get(k) || { n: 0, r: f.r, ex: f.text, routes: new Set() };
  t.n++; t.routes.add(r.route); tally.set(k, t);
}
console.log("\nTop light-theme offenders:");
for (const [k, t] of [...tally].sort((a, b) => b[1].n - a[1].n).slice(0, 40)) {
  console.log(`  ${String(t.n).padStart(4)}× r=${t.r} ${k} "${t.ex}" [${[...t.routes].slice(0, 4).join(" ")}${t.routes.size > 4 ? " …" : ""}]`);
}
console.log(`\nreport: ${path.join(OUT, "report.json")}  shots: ${path.join(OUT, "shots")}`);
