// Fit detector (docs/fit-to-window-plan.md, Phase 0). Opens pages at several
// window sizes and reports anything that is cut off instead of re-fitting:
//   hscroll  — the page itself scrolls sideways
//   xover    — a box overflows sideways (hidden, or a sideways scrollbar)
//   cut      — a control (button/input/select/tab/label) sticks out of the box
//              that clips it, or out of the window
//   yclip    — an overflow-hidden box whose content is taller than it
//   popup    — an open dialog / popover / menu that does not fit the window
//   trunc    — a tab / button / menu-item label cut to "…"
// Exempt by design: wide <table>s scrolling inside their own box, chart
// canvases, deliberate "…" truncation, anything under [data-fit-ignore].
//
// Charts (`/`) is also checked with each right-side panel open, every panel
// width seeded to its min and its max, and the left sidebar dragged to its
// min and max.
//
// Read-only: every non-GET /api request is refused inside the page (fetch +
// XHR + sendBeacon), except the read-only computation POSTs. The page-level
// patch avoids request interception, which breaks module workers.
//
// usage: node verify-fit.mjs [outDir] [--base=http://localhost:5210]
//          [--only=/,/data] [--vp=1920x1080,1024x640] [--no-states] [--quick]
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const args = process.argv.slice(2);
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3) || d;
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) || "fit-out");
const BASE = opt("base", process.env.FIT_BASE || "http://localhost:5210").replace(/\/$/, "");
const ONLY = opt("only", "").split(",").filter(Boolean);
const VPS = opt("vp", "1920x1080,1440x900,1280x800,1024x640").split(",").map((s) => s.split("x").map(Number));
const STATES = !args.includes("--no-states");
const SETTLE_MAX_MS = args.includes("--quick") ? 20_000 : 45_000;

const READ_POST = "/api/(batch-[a-z-]+|basket/(ohlc|series)|cohort-backtest|formula|liquidity/adv$|pairs-screen|quotes/live|rv-verdict-batch|yahoo-prices/closes)(\\?|$)";

const appSrc = fs.readFileSync(new URL("./client/src/App.tsx", import.meta.url), "utf8");
let routes = [...new Set([...appSrc.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]))].filter((r) => !r.includes(":"));
if (ONLY.length) routes = ONLY;
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Charts states: right-side panels + width extremes ──
const PANEL_KEYS = [
  "charts-indicators-width", "charts-attribution-picker-width", "charts-correlation-picker-width",
  "charts-quick-analyze-width", "charts-signal-analyzer-width",
];
const CHARTS_PANELS = [
  { name: "indicators", toggle: "toggle-indicators" },
  { name: "quick", toggle: "toggle-quick-analyze" },
  { name: "attribution", toggle: "toggle-attribution" },
  { name: "corr", toggle: "toggle-correlation-picker" },
  { name: "signal", toggle: "toggle-signal-analyzer" },
];

// ── In-page write guard (installed before any app script) ──
function installGuard(readPost) {
  const ok = new RegExp(readPost);
  const isApi = (u) => { try { return new URL(u, location.href).pathname.startsWith("/api/"); } catch { return false; } };
  const blocked = (window.__fitBlocked = []);
  const of = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    const method = (init?.method || (typeof input !== "string" && input?.method) || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && isApi(url) && !ok.test(new URL(url, location.href).pathname)) {
      blocked.push(`${method} ${url}`);
      return Promise.reject(new TypeError("blocked by verify-fit"));
    }
    return of(input, init);
  };
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u, ...r) { this.__fit = [String(m).toUpperCase(), u]; return oo.call(this, m, u, ...r); };
  XMLHttpRequest.prototype.send = function (b) {
    const [m, u] = this.__fit || [];
    if (m && m !== "GET" && isApi(u) && !ok.test(new URL(u, location.href).pathname)) { blocked.push(`${m} ${u} (xhr)`); this.abort(); return; }
    return os.call(this, b);
  };
  navigator.sendBeacon = (u) => { blocked.push(`BEACON ${u}`); return true; };
}

// ── The sweep, runs in the page ──
function fitSweep() {
  const out = { hscroll: null, xover: [], cut: [], yclip: [], popup: [], trunc: [] };
  const MAX = 25;
  const W = window.innerWidth, H = window.innerHeight;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
  };
  const ignored = (el) => !!el.closest("[data-fit-ignore], .tv-lightweight-charts, canvas, svg, [data-radix-scroll-area-scrollbar]");
  const where = (el) => {
    const parts = [];
    let n = el;
    for (let i = 0; n && n !== document.body && i < 40; i++, n = n.parentElement) {
      const id = n.getAttribute?.("data-testid");
      if (id) { parts.push(`[${id}]`); if (parts.length >= 2) break; }
    }
    const cls = String(el.className?.baseVal ?? el.className ?? "").split(/\s+/).filter(Boolean).slice(0, 6).join(".");
    const txt = (el.innerText || el.value || el.getAttribute("aria-label") || el.title || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `${parts.reverse().join(" › ")} ${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${txt ? ` "${txt}"` : ""}`;
  };
  const se = document.scrollingElement;
  if (se.scrollWidth > W + 1) out.hscroll = { scrollWidth: se.scrollWidth, width: W };

  const tableInside = (el) => {
    for (const t of el.querySelectorAll("table")) {
      if (t.getBoundingClientRect().width > el.clientWidth + 2) return true;
    }
    return false;
  };
  const all = [...document.body.querySelectorAll("*")];
  for (const el of all) {
    if (out.xover.length >= MAX && out.yclip.length >= MAX) break;
    if (!(el instanceof HTMLElement) || ignored(el) || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (out.xover.length < MAX && cs.overflowX !== "visible" && el.clientWidth > 40 && el.scrollWidth > el.clientWidth + 2) {
      const ellipsis = cs.textOverflow === "ellipsis" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none");
      // A Radix ScrollArea viewport's inner table-wrapper overflows only if the content won't shrink.
      if (!ellipsis && !tableInside(el) && !el.querySelector(":scope > canvas, .tv-lightweight-charts")) {
        out.xover.push({ at: where(el), client: el.clientWidth, scroll: el.scrollWidth, overflowX: cs.overflowX });
      }
    }
    if (out.yclip.length < MAX && (cs.overflowY === "hidden" || cs.overflowY === "clip") && el.clientHeight >= 120 && el.scrollHeight > el.clientHeight + 24) {
      if (!(el.querySelector("canvas") && el.querySelectorAll("*").length < 60)) {
        out.yclip.push({ at: where(el), client: el.clientHeight, scroll: el.scrollHeight });
      }
    }
  }

  // Cut-off controls: clip rect = intersection of ancestors that clip.
  const CTRL = "button, input:not([type=hidden]), select, textarea, [role=combobox], [role=tab], [role=switch], [role=checkbox], label, a[href]";
  for (const el of document.querySelectorAll(CTRL)) {
    if (out.cut.length >= MAX) break;
    if (ignored(el) || !visible(el)) continue;
    const r0 = el.getBoundingClientRect();
    // Walk up. `top/bottom` is the element's still-visible vertical extent: a
    // vertical scroller trims it (scrolled out of view is fine), a hidden-Y box
    // that trims what's left is a defect. Horizontally any clipping or scrolling
    // box is a defect (sideways scroll is banned), except one scrolling a table.
    let top = r0.top, bottom = r0.bottom, left = r0.left, right = r0.right;
    let worst = null;
    const note = (kind, px, a) => { if (px > 2 && (!worst || px > worst.px)) worst = { kind, px: Math.round(px), by: a ? where(a) : "window" }; };
    let a = el.parentElement;
    for (; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const ox = cs.overflowX, oy = cs.overflowY;
      if (ox !== "visible" || oy !== "visible") {
        const ar = a.getBoundingClientRect();
        const tableScroller = ox !== "hidden" && ox !== "clip" && el.closest("table") && a.contains(el.closest("table"));
        if (tableScroller) {
          // Scrolled sideways out of view inside a table's own scroller: fine.
          left = Math.max(left, ar.left); right = Math.min(right, ar.right);
          if (right - left < 1) break;
        } else if (ox !== "visible") {
          note("right", right - ar.right, a);
          note("left", ar.left - left, a);
          left = Math.max(left, ar.left); right = Math.min(right, ar.right);
          if (right - left < 1) break;
        }
        if (oy === "auto" || oy === "scroll") {
          top = Math.max(top, ar.top); bottom = Math.min(bottom, ar.bottom);
          if (bottom - top < 1) break; // scrolled out of view inside a scroller: fine
        } else if (oy === "hidden" || oy === "clip") {
          note("bottom", bottom - ar.bottom, a);
          note("top", ar.top - top, a);
          top = Math.max(top, ar.top); bottom = Math.min(bottom, ar.bottom);
          if (bottom - top < 1) break;
        }
      }
      if (cs.position === "fixed") break;
    }
    if (bottom - top >= 1 && right - left >= 1) { note("right", right - W, null); note("bottom", bottom - H, null); }
    if (worst) out.cut.push({ at: where(el), [worst.kind]: worst.px, clipBy: worst.by.slice(0, 120) });
  }

  // Cut-off labels: "…"-truncated text on a tab, button, menu item or option
  // (the user reads "FUNDA…" as cut off). A select/combobox showing its chosen
  // value is exempt: the full value is one click away in its list.
  for (const el of document.querySelectorAll("*")) {
    if (out.trunc.length >= MAX) break;
    if (!(el instanceof HTMLElement) || ignored(el) || el.children.length > 2) continue;
    const cs = getComputedStyle(el);
    const clamped = cs.textOverflow === "ellipsis" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none");
    if (!clamped || el.scrollWidth <= el.clientWidth + 1 || !visible(el)) continue;
    const ctl = el.closest("button, [role=tab], [role=menuitem], [role=option], [cmdk-item], a[href], label");
    if (!ctl || ctl.matches("[role=combobox], [aria-haspopup=listbox]") || ctl.closest("[role=combobox]")) continue;
    out.trunc.push({ at: where(ctl), text: (el.textContent || "").trim().slice(0, 50), client: el.clientWidth, scroll: el.scrollWidth });
  }

  // Open pop-ups must sit inside the window and not overflow sideways.
  for (const p of document.querySelectorAll("[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [data-radix-popper-content-wrapper] > *")) {
    if (!visible(p)) continue;
    const r = p.getBoundingClientRect();
    const bad = r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1 || p.scrollWidth > p.clientWidth + 2;
    if (bad) out.popup.push({ at: where(p), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], win: [W, H], sw: p.scrollWidth, cw: p.clientWidth });
  }
  return out;
}

async function settle(page) {
  const t0 = Date.now();
  let last = -1, stable = 0;
  while (Date.now() - t0 < SETTLE_MAX_MS) {
    await sleep(700);
    let s;
    try {
      s = await page.evaluate(() => ({
        n: document.querySelectorAll("*").length,
        spin: [...document.querySelectorAll(".animate-spin")].filter((e) => e.getBoundingClientRect().width > 0).length,
      }));
    } catch { continue; }
    if (s.spin === 0 && Math.abs(s.n - last) < 5) { if (++stable >= 3) return true; } else stable = 0;
    last = s.n;
  }
  return false;
}

async function newPage(browser, [w, h], localStorageSeed) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h });
  await page.evaluateOnNewDocument(installGuard, READ_POST);
  if (localStorageSeed) {
    await page.evaluateOnNewDocument((seed) => {
      try { for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); } catch {}
    }, localStorageSeed);
  }
  page.__errors = [];
  page.on("pageerror", (e) => page.__errors.push(String(e.message || e).slice(0, 200)));
  return page;
}

async function dragBy(page, testid, dx) {
  const h = await page.$(`[data-testid="${testid}"]`);
  if (!h) return false;
  const b = await h.boundingBox();
  if (!b) return false;
  const x = b.x + b.width / 2, y = b.y + Math.min(b.height / 2, 200);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y);
  await page.mouse.up();
  await sleep(400);
  return true;
}

const results = [];
const slug = (s) => (s.replace(/\W+/g, "_").replace(/^_|_$/g, "") || "root");
async function record(page, route, vp, state) {
  let d;
  try { d = await page.evaluate(fitSweep); } catch (e) { d = { error: e.message }; }
  const blocked = await page.evaluate(() => window.__fitBlocked || []).catch(() => []);
  const shot = `shots/${slug(route)}_${vp.join("x")}_${slug(state)}.png`;
  try { await page.screenshot({ path: path.join(OUT, shot) }); } catch {}
  const n = (d.hscroll ? 1 : 0) + (d.xover?.length || 0) + (d.cut?.length || 0) + (d.yclip?.length || 0) + (d.popup?.length || 0) + (d.trunc?.length || 0);
  const rec = { route, vp: vp.join("x"), state, findings: n, ...d, blocked, errors: page.__errors.slice(0, 5), shot };
  results.push(rec);
  console.log(`${route.padEnd(24)} ${rec.vp.padEnd(9)} ${state.padEnd(22)} total=${n} hscroll=${d.hscroll ? 1 : 0} xover=${d.xover?.length ?? "?"} cut=${d.cut?.length ?? "?"} yclip=${d.yclip?.length ?? "?"} popup=${d.popup?.length ?? "?"} trunc=${d.trunc?.length ?? "?"}${blocked.length ? ` blockedWrites=${blocked.length}` : ""}`);
  fs.writeFileSync(path.join(OUT, "fit.json"), JSON.stringify(results, null, 1));
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: "new", acceptInsecureCerts: true,
  userDataDir: path.join(OUT, "profile"),
  args: ["--no-sandbox", "--ignore-certificate-errors"], protocolTimeout: 300_000,
});

for (const route of routes) {
  for (const vp of VPS) {
    const page = await newPage(browser, vp);
    try {
      await page.goto(`${BASE}/#${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    } catch (e) { page.__errors.push("goto: " + e.message); }
    await settle(page);
    await record(page, route, vp, "base");

    if (route === "/" && STATES) {
      // Left sidebar at its min and its max.
      if (await dragBy(page, "sidebar-resize-handle", -2000)) await record(page, route, vp, "left-min");
      if (await dragBy(page, "sidebar-resize-handle", 2000)) await record(page, route, vp, "left-max");
      await dragBy(page, "sidebar-resize-handle", -2000);
      await page.close();
      // Each right panel with every panel width seeded to min, then max.
      for (const [label, val] of [["min", "1"], ["max", "99999"]]) {
        const seed = Object.fromEntries(PANEL_KEYS.map((k) => [k, val]));
        const p2 = await newPage(browser, vp, seed);
        try { await p2.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded", timeout: 90_000 }); } catch {}
        await settle(p2);
        for (const pnl of CHARTS_PANELS) {
          const btn = await p2.$(`[data-testid="${pnl.toggle}"]`);
          if (!btn) { console.log(`  (no ${pnl.toggle})`); continue; }
          await btn.click().catch(() => {});
          await sleep(900);
          await record(p2, route, vp, `${pnl.name}-${label}`);
          await btn.click().catch(() => {}); // close it again
          await sleep(300);
        }
        await p2.close();
      }
      continue;
    }
    await page.close();
  }
}
await browser.close();

// Summary by route (worst viewport).
const byRoute = {};
for (const r of results) {
  const k = r.route;
  byRoute[k] = byRoute[k] || { total: 0, states: 0 };
  byRoute[k].total += r.findings;
  byRoute[k].states++;
}
fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(byRoute, null, 1));
const tot = results.reduce((s, r) => s + r.findings, 0);
console.log(`\nDONE ${results.length} page states, ${tot} findings → ${path.join(OUT, "fit.json")}`);
