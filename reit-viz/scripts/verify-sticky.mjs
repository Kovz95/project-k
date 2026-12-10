// Frozen-header checker (docs/sticky-headers-plan.md).
//
//   node scripts/verify-sticky.mjs [baseUrl] [filter]
//   baseUrl defaults to http://localhost:5210 (verify server proxied to prod API).
//   filter: only run targets whose name contains it.
//
//   node scripts/verify-sticky.mjs [baseUrl] --crawl [route ...]
//   Crawl mode: open every route (or the ones given) in its default state and check EVERY
//   visible table with a <thead>. Reports per table: PASS / short / FAIL, plus "unfrozen"
//   for a tall table (>60% of the viewport, >15 rows) whose header doesn't stick at all.
//
// For each target: open the route, run its setup, find the header's real sticky
// container, scroll it, and check:
//   pinned  - the header's top stays at the container's top
//   onTop   - elementFromPoint at each visible header cell lands inside the header
//   opaque  - every header cell (or the sticky header itself) has an opaque background
//   column  - (frozen first column) scrolled sideways, the corner cell stays at the left edge
// A table that fits without any scrolling reports "short" (nothing to check).
import { createRequire } from "module";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = process.argv[2] || "http://localhost:5210";
const FILTER = process.argv[3] || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Clicks the LAST visible button whose text matches (page controls come after the nav bar).
const clickText = (re) => async (page) => {
  await page.evaluate((src) => {
    const rx = new RegExp(src, "i");
    const b = [...document.querySelectorAll("button,[role=tab]")].filter((x) => x.offsetParent && rx.test(x.textContent.trim())).pop();
    b?.click();
  }, re.source);
  await sleep(1200);
};
const clickId = (id) => async (page) => { const el = await page.$(`[data-testid="${id}"]`); if (el) await el.click(); await sleep(800); };
const waitRows = (sel, min = 30, ms = 240000) => async (page) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const n = await page.evaluate((s) => document.querySelector(s)?.querySelectorAll("tbody tr").length ?? 0, sel);
    if (n >= min) return;
    await sleep(2500);
  }
};

// name, route, root (selector containing the table), setup steps, frozenCol
const TARGETS = [
  // Baselines: already frozen before this plan; must stay working.
  { name: "universe", route: "universe", root: "table", setup: [waitRows("table", 30, 90000)] },
  { name: "ranking", route: "ranking", root: '[data-testid="rank-table"]', setup: [clickText(/^Table$/), waitRows('[data-testid="rank-table"]', 30, 120000)] },
  // S0: TableWindow callers that were broken below 200 rows.
  { name: "fib", route: "fib-analysis", root: '[data-testid="fib-table-window"]', setup: [clickId("fib-run"), waitRows('[data-testid="fib-table-window"]')] },
  { name: "gapfill", route: "gap-fill", root: '[data-testid="gapfill-table-window"]', setup: [clickId("gapfill-run"), waitRows('[data-testid="gapfill-table-window"]')] },
  { name: "ma-slope-scan", route: "ma-slope", root: '[data-testid="ma-slope-scan-window"]', setup: [clickText(/^Universe Scan$/), clickId("run-scan"), waitRows('[data-testid="ma-slope-scan-window"]')] },
  { name: "gapan-log", route: "gap-analysis", root: '[data-testid="gapan-log-window"]', setup: [clickText(/^Universe$/), clickId("gapan-run"), async (p) => { await sleep(4000); }, clickText(/^Gap log$/), waitRows('[data-testid="gapan-log-window"]')] },
  { name: "gapan-names", route: "gap-analysis", root: '[data-testid="gapan-names-window"]', setup: [clickText(/^Universe$/), clickId("gapan-run"), async (p) => { await sleep(4000); }, clickText(/^By name$/), waitRows('[data-testid="gapan-names-window"]')] },
  // S1: "sticky" headers that were broken by an overflow-x wrapper, plus see-through headers.
  { name: "liquidity-names", route: "liquidity-capacity", root: "table", setup: [waitRows("table", 30, 150000)] },
  { name: "liquidity-pairs", route: "liquidity-capacity", root: '[data-testid="liqcap-pairs-table"]', setup: [clickId("liqcap-view-pairs"), waitRows('[data-testid="liqcap-pairs-table"]', 30, 150000)] },
  { name: "daily-ranks", route: "daily-ranks", root: '[data-testid="dr-table"]', frozenCol: true, setup: [clickId("dr-tab-today"), waitRows('[data-testid="dr-table"]', 30, 60000)] },
  { name: "daily-sizes", route: "daily-ranks", root: '[data-testid="dr-size-table"]', frozenCol: true, setup: [clickId("dr-tab-sizes"), waitRows('[data-testid="dr-size-table"]', 30, 60000)] },
  { name: "macro-sensitivity", route: "macro-sensitivity", root: '[data-testid="msens-table"]', setup: [clickId("msens-run"), waitRows('[data-testid="msens-table"]', 30, 240000)] },
  { name: "trend-template", route: "trend-template", root: '[data-testid="tt-table"]', setup: [clickId("tt-run"), waitRows('[data-testid="tt-table"]', 30, 240000)] },
  { name: "attribution-screen", route: "attribution-screener", root: '[data-testid="ascr-table"]', setup: [clickId("ascr-load"), waitRows('[data-testid="ascr-table"]', 30, 240000)] },
  { name: "regimes", route: "event-lab", root: '[data-testid="rg-rank-table"],[data-testid="rg-table"]', setup: [clickText(/^Performance$/), clickText(/^Regimes$/), waitRows('[data-testid="rg-rank-table"],[data-testid="rg-table"]', 30, 240000)] },
  { name: "scanner-singles", route: "scanner", root: '[data-testid="scanner-singles-window"]', setup: [waitRows('[data-testid="scanner-singles-window"]', 30, 150000)] },
  // S2: long lists that had no frozen header at all.
  { name: "seasonal-rank-bull", route: "event-lab", root: '[data-testid="srk-w-bull"]', setup: [clickText(/^Performance$/), clickText(/^Seasonal Rank$/), clickText(/^From Seasonal Patterns windows$/), waitRows('[data-testid="srk-w-bull"]', 30, 300000)] },
  { name: "seasonal-rank-bear", route: "event-lab", root: '[data-testid="srk-w-bear"]', setup: [clickText(/^Performance$/), clickText(/^Seasonal Rank$/), clickText(/^From Seasonal Patterns windows$/), waitRows('[data-testid="srk-w-bear"]', 30, 300000)] },
  { name: "earnings-screen", route: "earnings-reaction", root: '[data-testid="earnings-screen-table"]', setup: [clickId("earnings-view-screen"), clickId("earnings-run"), waitRows('[data-testid="earnings-screen-table"]', 30, 240000)] },
  { name: "yc-ranking", route: "yield-correlation", root: '[data-testid="yc-ranking-table"]', setup: [clickId("yc-tab-ranking"), waitRows('[data-testid="yc-ranking-table"]', 30, 240000)] },
  { name: "corr-disloc-pairs", route: "correlation", root: '[data-testid="disloc-results"]', setup: [clickId("disloc-mode-crosstf"), clickId("run-disloc-scan"), waitRows('[data-testid="disloc-results"]', 30, 300000)] },
  { name: "corr-disloc-idio", route: "correlation", root: '[data-testid="disloc-idio-results"]', setup: [clickId("disloc-mode-idio"), clickId("run-disloc-scan"), waitRows('[data-testid="disloc-idio-results"]', 30, 300000)] },
  // S3: optimizer results — frozen header AND frozen ticker column. Narrow window forces sideways scroll.
  { name: "opt-dualma", route: "dual-ma-optimizer", width: 1100, frozenCol: true, root: '[data-testid="dualma-results-table"]', setup: [clickId("dualma-mode-universe"), clickId("dualma-run"), waitRows('[data-testid="dualma-results-table"]', 30, 480000)] },
  { name: "opt-zscore", route: "z-optimizer", width: 1100, frozenCol: true, root: '[data-testid="z-heatmap-table"]', setup: [clickId("z-view-optimize"), clickId("optimizer-mode-universe"), clickId("optimizer-run"), waitRows('[data-testid="z-heatmap-table"]', 30, 480000)] },
  { name: "opt-oscillators", route: "oscillators", width: 1100, frozenCol: true, root: 'table:has([data-testid="osc-col-ticker"])', setup: [clickId("osc-view-optimize"), clickId("optimizer-mode-universe"), clickId("oscillators-run"), waitRows('table:has([data-testid="osc-col-ticker"])', 30, 480000)] },
  { name: "opt-rsi", route: "rsi-regime", width: 1100, frozenCol: true, root: 'table:has([data-testid="rsi-col-ticker"])', setup: [clickId("rsi-view-optimize"), clickId("optimizer-mode-universe"), clickId("rsi-run"), waitRows('table:has([data-testid="rsi-col-ticker"])', 30, 480000)] },
  { name: "opt-pair", route: "pair-optimizer", width: 1100, frozenCol: true, root: 'table:has([data-testid="pairopt-col-pair"])', setup: [clickId("pair-opt-run"), waitRows('table:has([data-testid="pairopt-col-pair"])', 30, 480000)] },
];

function probe(rootSel) {
  const root = document.querySelector(rootSel);
  if (!root) return { status: "missing" };
  const table = root.tagName === "TABLE" ? root : root.querySelector("table");
  const head = table?.querySelector("thead");
  if (!head) return { status: "no-thead" };
  const ths = [...head.querySelectorAll("th")].filter((t) => t.offsetParent);
  // Sticky container = nearest ancestor whose overflow isn't visible/clip.
  let c = head.parentElement;
  const scrollish = (el) => { const s = getComputedStyle(el); return [s.overflowX, s.overflowY].some((v) => v !== "visible" && v !== "clip"); };
  while (c && c !== document.documentElement && !scrollish(c)) c = c.parentElement;
  if (!c || c === document.documentElement) c = document.scrollingElement;
  const vScroll = c.scrollHeight > c.clientHeight + 5;
  const isSticky = (el) => getComputedStyle(el).position === "sticky";
  const headSticky = isSticky(head) || (ths.length > 0 && ths.every(isSticky));
  // Is the table taller than any viewport it lives in? If the sticky container can't
  // scroll but an outer one can, the header scrolls away: broken.
  let outer = c.parentElement;
  while (outer && !(outer.scrollHeight > outer.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(outer).overflowY))) outer = outer.parentElement;
  const tableTall = table.getBoundingClientRect().height > window.innerHeight * 0.6;
  return {
    status: "ok", vScroll, headSticky, tableTall, outerScrolls: !!outer,
    container: `${c.tagName.toLowerCase()}.${String(c.className).split(/\s+/).slice(0, 4).join(".")}`,
    rows: table.querySelectorAll("tbody tr").length,
  };
}

function scrollAndCheck(rootSel) {
  const root = document.querySelector(rootSel);
  const table = root.tagName === "TABLE" ? root : root.querySelector("table");
  const head = table.querySelector("thead");
  let c = head.parentElement;
  const scrollish = (el) => { const s = getComputedStyle(el); return [s.overflowX, s.overflowY].some((v) => v !== "visible" && v !== "clip"); };
  while (c && c !== document.documentElement && !scrollish(c)) c = c.parentElement;
  if (!c || c === document.documentElement) c = document.scrollingElement;
  c.scrollTop = Math.min(600, c.scrollHeight - c.clientHeight);
  return true;
}

function measure(rootSel, frozenCol) {
  const root = document.querySelector(rootSel);
  const table = root.tagName === "TABLE" ? root : root.querySelector("table");
  const head = table.querySelector("thead");
  let c = head.parentElement;
  const scrollish = (el) => { const s = getComputedStyle(el); return [s.overflowX, s.overflowY].some((v) => v !== "visible" && v !== "clip"); };
  while (c && c !== document.documentElement && !scrollish(c)) c = c.parentElement;
  if (!c || c === document.documentElement) c = document.scrollingElement;
  const cr = c === document.scrollingElement ? { top: 0, left: 0, right: innerWidth, bottom: innerHeight } : c.getBoundingClientRect();
  // Sticky on the <thead>, or (older pages) on each <th>: measure whichever sticks.
  const firstTh = head.querySelector("th");
  const hr = (getComputedStyle(head).position === "sticky" || !firstTh ? head : firstTh).getBoundingClientRect();
  const borderTop = c === document.scrollingElement ? 0 : parseFloat(getComputedStyle(c).borderTopWidth) || 0;
  const pinned = Math.abs(hr.top - (cr.top + borderTop)) <= 1.5 && c.scrollTop > 0;
  const alpha = (el) => { const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/); if (!m) return 0; const p = m[1].split(/[ ,/]+/).filter(Boolean); return p.length >= 4 ? parseFloat(p[3]) : 1; };
  const ths = [...head.querySelectorAll("th")].filter((t) => t.offsetParent);
  const seeThrough = ths.filter((t) => alpha(t) < 1 && !(getComputedStyle(head).position === "sticky" && alpha(head) >= 1) && !(alpha(t.parentElement) >= 1 && getComputedStyle(head).position === "sticky")).map((t) => t.innerText.trim().slice(0, 20));
  const covered = [];
  for (const t of ths) {
    const r = t.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, cr.left + 2), cr.right - 2);
    const y = r.top + r.height / 2;
    if (r.right < cr.left || r.left > cr.right) continue;
    const el = document.elementFromPoint(x, y);
    if (el && !head.contains(el)) covered.push(t.innerText.trim().slice(0, 20));
  }
  let column = null;
  if (frozenCol && c.scrollWidth > c.clientWidth + 5) {
    c.scrollLeft = Math.min(400, c.scrollWidth - c.clientWidth);
    const corner = ths[0].getBoundingClientRect();
    const borderLeft = parseFloat(getComputedStyle(c).borderLeftWidth) || 0;
    column = Math.abs(corner.left - (cr.left + borderLeft)) <= 1.5;
    c.scrollLeft = 0;
  }
  return { pinned, headTop: Math.round(hr.top - cr.top), scrollTop: Math.round(c.scrollTop), seeThrough: seeThrough.slice(0, 6), seeThroughN: seeThrough.length, covered: covered.slice(0, 6), coveredN: covered.length, column };
}

const CRAWL_ROUTES = ["universe", "global-universe", "baskets", "ranking", "relative-strength", "weekly-ranks", "daily-ranks", "book", "market-hours", "pair-rank", "alerts", "pairs", "pair-ratios", "pair-screener", "scanner", "regime", "yield-correlation", "macro-sensitivity", "correlation", "premium-discount", "pd-screener", "distributions", "val-rerate", "heatmap", "event-lab", "performance", "short-interest", "research", "universal-screener", "ma-slope", "gap-analysis", "gap-fill", "fib-analysis", "trend-template", "rank-matrix", "liquidity-capacity", "screener", "ratings", "setups-screener", "pattern-screener", "z-optimizer", "pair-optimizer", "momentum", "ma-crossover", "rsi-regime", "combo-optimizer", "roc-optimizer", "oscillators", "range-optimizer", "harsi-optimizer", "slow-stoch-optimizer", "dual-ma-optimizer", "tva-optimizer", "levels", "auto-trendline-backtest", "price-action", "sigma-move", "earnings-reaction", "guidance-walk", "fundamental-drivers", "valuation-workbench", "attribution", "valuation-screener", "attribution-screener", "similar-setups", "mtf-setups", "analogs", "data", "pca"];

// Tag every visible, non-nested table that has a header; return how many.
function tagTables() {
  const ts = [...document.querySelectorAll("table")].filter((t) => t.offsetParent && t.querySelector("thead") && !t.parentElement.closest("td") && t.querySelectorAll("tbody tr").length > 0);
  ts.forEach((t, i) => t.setAttribute("data-sticky-idx", String(i)));
  return ts.map((t) => (t.closest("[data-testid]")?.getAttribute("data-testid") || t.querySelector("th")?.innerText.trim().slice(0, 24) || "?"));
}
function resetScroll(sel) {
  const t = document.querySelector(sel); let c = t?.parentElement;
  while (c && c !== document.documentElement) { if (c.scrollTop) c.scrollTop = 0; if (c.scrollLeft) c.scrollLeft = 0; c = c.parentElement; }
}

if (process.argv.includes("--crawl")) {
  const given = process.argv.slice(process.argv.indexOf("--crawl") + 1);
  const routes = given.length ? given : CRAWL_ROUTES;
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", args: ["--window-size=1900,1100"] });
  const all = [];
  const queue = [...routes];
  const worker = async () => {
    while (queue.length) {
      const route = queue.shift();
      const page = await browser.newPage();
      await page.setViewport({ width: 1900, height: 1100 });
      try {
        await page.goto(`${BASE}/#/${route}`, { waitUntil: "domcontentloaded" });
        await sleep(12000);
        const labels = await page.evaluate(tagTables);
        for (let i = 0; i < labels.length; i++) {
          const sel = `[data-sticky-idx="${i}"]`;
          const out = { route, table: labels[i] };
          const p = await page.evaluate(probe, sel);
          Object.assign(out, { rows: p.rows, container: p.container });
          if (p.status !== "ok") out.verdict = `FAIL: ${p.status}`;
          else if (!p.headSticky) out.verdict = p.tableTall && p.rows > 15 ? "unfrozen" : "short";
          else if (!p.vScroll && !(p.tableTall && p.outerScrolls)) out.verdict = "short";
          else if (!p.vScroll) out.verdict = "FAIL: sticky container does not scroll";
          else {
            await page.evaluate(scrollAndCheck, sel); await sleep(300);
            const m = await page.evaluate(measure, sel, false);
            const bad = [];
            if (!m.pinned) bad.push(`not pinned (headTop ${m.headTop}, scrollTop ${m.scrollTop})`);
            if (m.coveredN) bad.push(`covered: ${m.covered.join("|")}`);
            if (m.seeThroughN) bad.push(`see-through: ${m.seeThrough.join("|")}`);
            out.verdict = bad.length ? `FAIL: ${bad.join(", ")}` : "PASS";
            await page.evaluate(resetScroll, sel);
          }
          console.log(JSON.stringify(out)); all.push(out);
        }
        if (!labels.length) { const o = { route, verdict: "no tables" }; console.log(JSON.stringify(o)); all.push(o); }
      } catch (e) { const o = { route, verdict: `ERROR: ${String(e).slice(0, 120)}` }; console.log(JSON.stringify(o)); all.push(o); }
      await page.close();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await browser.close();
  const count = (re) => all.filter((r) => re.test(r.verdict)).length;
  console.log(`
crawl: ${routes.length} routes, ${all.filter((r) => r.table).length} tables: PASS ${count(/^PASS/)}, short ${count(/^short/)}, unfrozen ${count(/^unfrozen/)}, FAIL ${count(/^(FAIL|ERROR)/)}`);
  process.exit(count(/^(FAIL|ERROR)/) ? 1 : 0);
}

const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", args: ["--window-size=1900,1100"] });
const results = [];
for (const T of TARGETS.filter((t) => t.name.includes(FILTER))) {
  const page = await browser.newPage();
  await page.setViewport({ width: T.width ?? 1900, height: 1100 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  let out = { name: T.name };
  try {
    await page.goto(`${BASE}/#/${T.route}`, { waitUntil: "domcontentloaded" });
    await sleep(9000);
    for (const step of T.setup ?? []) await step(page);
    await sleep(1500);
    const p = await page.evaluate(probe, T.root);
    out = { ...out, ...p };
    if (p.status === "ok") {
      if (!p.vScroll && !(p.tableTall && p.outerScrolls)) out.verdict = "short";
      else if (!p.vScroll) out.verdict = "FAIL: sticky container does not scroll (header scrolls away with the page)";
      else if (!p.headSticky) out.verdict = "FAIL: header not sticky";
      else {
        await page.evaluate(scrollAndCheck, T.root);
        await sleep(400);
        const m = await page.evaluate(measure, T.root, !!T.frozenCol);
        out = { ...out, ...m };
        const bad = [];
        if (!m.pinned) bad.push("not pinned");
        if (m.coveredN) bad.push(`covered x${m.coveredN}`);
        if (m.seeThroughN) bad.push(`see-through x${m.seeThroughN}`);
        if (m.column === false) bad.push("first column not frozen");
        out.verdict = bad.length ? `FAIL: ${bad.join(", ")}` : "PASS";
      }
    } else out.verdict = `FAIL: ${p.status}`;
  } catch (e) {
    out.verdict = `ERROR: ${String(e).slice(0, 160)}`;
  }
  if (errors.length) out.errors = errors.slice(0, 3);
  console.log(JSON.stringify(out));
  results.push(out);
  await page.close();
}
await browser.close();
const fails = results.filter((r) => !/^(PASS|short)$/.test(r.verdict ?? ""));
console.log(`\n${results.length - fails.length}/${results.length} pass or short; ${fails.length} fail`);
process.exitCode = fails.length ? 1 : 0;
