// Lookback-window hover lines — per-indicator W toggles (Charts + Pairs).
// Usage: node verify-lookback-lines.mjs [BASE]   (default http://localhost:5210 — editable client over the prod API)
// Prod-safe: every non-GET /api request is aborted.
//
// Pixel probe: hover the price pane at logical L, then read the pane canvas
// column at timeScale.logicalToCoordinate(L − bars) for the indicator colour
// (the primitive draws a 1px dashed vline there) — W off ⇒ colour gone.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.argv[2] || 'http://localhost:5210';
const SHOT_DIR = process.env.SHOT_DIR || '.';

let pass = 0, fail = 0;
const check = (ok, label, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
await page.setRequestInterception(true);
let blocked = 0;
page.on('request', (r) => {
  const u = r.url();
  if (/\/api\//.test(u) && r.method() !== 'GET') { blocked++; return r.abort(); }
  r.continue();
});
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
const sel = (t) => `[data-testid="${t}"]`;
const waitFor = (t, ms = 30000) => page.waitForSelector(sel(t), { timeout: ms });
async function waitUntil(fn, ms = 60000, label = 'condition') {
  const s = Date.now();
  while (Date.now() - s < ms) { if (await fn()) return true; await sleep(400); }
  console.log('  (timeout waiting for ' + label + ')');
  return false;
}
// React-controlled input: go through the native value setter so the change
// isn't swallowed by React's value tracker.
const clearSearch = async () => {
  await page.$eval(sel('indicator-search'), (el) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);
};
const attr = (t, a) => page.$eval(sel(t), (el, a2) => el.getAttribute(a2), a).catch(() => null);
const cls = (t) => page.$eval(sel(t), (el) => el.className).catch(() => '');
const exists = (t) => page.$(sel(t)).then((h) => !!h);
const countRow = async () => ({ shown: Number(await attr('lookback-window-row', 'data-lookback-shown')), total: Number(await attr('lookback-window-row', 'data-lookback-total')) });

// In-page: pick the main chart (Charts: first __chartsPanes value; Pairs: first
// __pairsCharts), pick a hover logical near the right edge with ≥ 80 bars of
// room, hover there (DOM mouse event via puppeteer) and count canvas pixels of
// `hex` in the column `bars` behind the crosshair.
const chartGeom = (which) => page.evaluate((w) => {
  const chart = w === 'pairs'
    ? [...(window.__pairsCharts ?? [])][0]
    : window.__chartsPanes ? window.__chartsPanes.values().next().value : undefined;
  if (!chart) return null;
  const ts = chart.timeScale();
  let r = ts.getVisibleLogicalRange();
  if (!r) return null;
  if (r.to - r.from < 140) { ts.setVisibleLogicalRange({ from: r.to - 160, to: r.to }); r = ts.getVisibleLogicalRange(); }
  const L = Math.round(r.to - 70);
  const el = chart.chartElement();
  const rect = el.getBoundingClientRect();
  const x = ts.logicalToCoordinate(L);
  return { L, x, left: rect.left, top: rect.top, height: rect.height };
}, which);
const columnHits = (which, logical, hex, tol = 48) => page.evaluate((w, lg, hx, tl) => {
  const chart = w === 'pairs'
    ? [...(window.__pairsCharts ?? [])][0]
    : window.__chartsPanes ? window.__chartsPanes.values().next().value : undefined;
  if (!chart) return -1;
  const x = chart.timeScale().logicalToCoordinate(lg);
  if (x === null) return -2;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hx);
  const [tr, tg, tb] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  let best = 0;
  for (const c of chart.chartElement().querySelectorAll('canvas')) {
    if (c.width < 100 || c.height < 60) continue;
    const dpr = c.width / c.getBoundingClientRect().width;
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    const cx = Math.round(x * dpr);
    let hits = 0;
    try {
      const img = ctx.getImageData(Math.max(0, cx - 1), 0, 3, c.height).data;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i + 3] < 100) continue;
        if (Math.abs(img[i] - tr) <= tl && Math.abs(img[i + 1] - tg) <= tl && Math.abs(img[i + 2] - tb) <= tl) hits++;
      }
    } catch { continue; }
    best = Math.max(best, hits);
  }
  return best;
}, which, logical, hex, tol);
async function hoverAndCount(which, bars, hex) {
  const g = await chartGeom(which);
  if (!g || g.x === null) return { hits: -3, g };
  await page.mouse.move(g.left + g.x, g.top + g.height * 0.45);
  await sleep(250);
  await page.mouse.move(g.left + g.x + 1, g.top + g.height * 0.45);
  await sleep(350);
  const hits = await columnHits(which, g.L - bars, hex);
  return { hits, g };
}
const RSI = '#a855f7', MACD = '#0ea5e9', SMA = '#f59e0b';
const ON = 40, OFF = 6; // dashed 1px line over the pane height ≈ h/2 hits; noise is a handful

// ── 1. Charts ──────────────────────────────────────────────────────────────
await page.goto(`${BASE}/?kiosk=1#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); } catch {} });
await page.goto(`${BASE}/?kiosk=1#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitFor('toggle-indicators', 60000);
await waitUntil(() => page.evaluate(() => { const p = window.__chartsPanes; return p && p.size > 0; }), 60000, 'chart panes');
const hasPrice = () => page.evaluate(() => { const p = window.__chartsPanes; if (!p) return false; for (const c of p.values()) { try { for (const pn of c.panes()) if (pn.getSeries().length) return true; } catch {} } return false; });
if (!(await hasPrice())) { await page.click(sel('next-ticker')).catch(() => {}); await sleep(2500); }
await waitUntil(hasPrice, 30000, 'price series');
await page.click(sel('toggle-indicators'));
await waitFor('toggle-lookback-window', 15000);
check(await exists('lookback-window-row'), 'master row renders with the live count attributes');
const base = await countRow();
console.log(`  baseline lookback lines: ${base.shown} of ${base.total}`);

// RSI instance → W button + pixel line at L−14
if (!(await exists('inst-lookback-rsi-0'))) { await page.click(sel('toggle-rsi')); await waitFor('inst-lookback-rsi-0', 10000); }
check(await exists('inst-lookback-rsi-0'), 'RSI instance row shows a W (lookback) button beside L / P');
check((await attr('inst-lookback-rsi-0', 'data-lookback-bars')) === '14', 'RSI W button carries its window (14 bars)', String(await attr('inst-lookback-rsi-0', 'data-lookback-bars')));
let c = await countRow();
check(c.total >= base.total + 1 && c.shown === c.total, 'count row grew by the RSI line and everything is shown', `${c.shown} of ${c.total}`);
await sleep(600);
let r = await hoverAndCount('charts', 14, RSI);
check(r.hits >= ON, 'hover → RSI-coloured dashed line 14 bars behind the crosshair', `hits=${r.hits} L=${r.g?.L}`);
await page.screenshot({ path: `${SHOT_DIR}/lookback-rsi-on.png` });
// W off → line gone, other lines unaffected
await page.click(sel('inst-lookback-rsi-0'));
await sleep(700);
check(/line-through/.test(await cls('inst-lookback-rsi-0')), 'W click → button shows the off state (line-through)');
c = await countRow();
check(c.shown === c.total - 1, 'count row drops by one', `${c.shown} of ${c.total}`);
r = await hoverAndCount('charts', 14, RSI);
check(r.hits <= OFF, 'hover → RSI line gone at L−14', `hits=${r.hits}`);
await page.screenshot({ path: `${SHOT_DIR}/lookback-rsi-off.png` });
// SMA line W (MA rows)
if (!(await exists('ma-lookback-sma-0'))) { await page.click(sel('toggle-sma')); await waitFor('ma-lookback-sma-0', 10000); }
check(await exists('ma-lookback-sma-0'), 'SMA line row shows a W button');
const smaP = Number(await page.$eval(sel('ma-period-sma-0'), (el) => el.value));
await sleep(600);
r = await hoverAndCount('charts', smaP, SMA);
check(r.hits >= ON, `SMA ${smaP} draws its line at L−${smaP} while RSI stays off`, `hits=${r.hits}`);
const rsiStillOff = await columnHits('charts', r.g.L - 14, RSI);
check(rsiStillOff <= OFF, 'RSI line still off after another indicator was added', `hits=${rsiStillOff}`);
// all / none
await page.click(sel('lookback-none'));
await sleep(500);
c = await countRow();
check(c.shown === 0 && c.total >= 2, '"none" → 0 of N (master stays on)', `${c.shown} of ${c.total}; master=${await page.$eval(sel('toggle-lookback-window'), (el) => el.getAttribute('aria-checked') ?? el.getAttribute('data-state'))}`);
r = await hoverAndCount('charts', smaP, SMA);
check(r.hits <= OFF, '"none" → SMA line gone too', `hits=${r.hits}`);
await page.click(sel('lookback-all'));
await sleep(500);
c = await countRow();
check(c.shown === c.total, '"all" → every line back', `${c.shown} of ${c.total}`);
check(!/line-through/.test(await cls('inst-lookback-rsi-0')), '"all" cleared the RSI W off state');
r = await hoverAndCount('charts', 14, RSI);
check(r.hits >= ON, 'RSI line back after "all"', `hits=${r.hits}`);
// master off hides all + the all/none links
await page.click(sel('toggle-lookback-window'));
await sleep(500);
check(!(await exists('lookback-all')), 'master off → all/none links hidden');
r = await hoverAndCount('charts', 14, RSI);
check(r.hits <= OFF, 'master off → no RSI line', `hits=${r.hits}`);
await page.click(sel('toggle-lookback-window'));
await sleep(400);
// Mirror on own sub-pane: RSI's 14-bar line also on the RSI sub-chart
const subHits = (logical, hex, tol = 48) => page.evaluate((lg, hx, tl) => {
  const subs = [...(window.__subCharts ?? [])];
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hx);
  const [tr, tg, tb] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  let best = -1;
  for (const chart of subs) {
    let x;
    try { x = chart.timeScale().logicalToCoordinate(lg); } catch { continue; }
    if (x === null) continue;
    for (const c of chart.chartElement().querySelectorAll('canvas')) {
      if (c.width < 100 || c.height < 30) continue;
      const dpr = c.width / c.getBoundingClientRect().width;
      const ctx = c.getContext('2d');
      if (!ctx) continue;
      const cx = Math.round(x * dpr);
      let hits = 0;
      try {
        const img = ctx.getImageData(Math.max(0, cx - 1), 0, 3, c.height).data;
        for (let i = 0; i < img.length; i += 4) {
          if (img[i + 3] < 100) continue;
          if (Math.abs(img[i] - tr) <= tl && Math.abs(img[i + 1] - tg) <= tl && Math.abs(img[i + 2] - tb) <= tl) hits++;
        }
      } catch { continue; }
      best = Math.max(best, hits);
    }
  }
  return best;
}, logical, hex, tol);
check(await exists('toggle-lookback-mirror'), 'master row shows the "Also on indicator sub-panes" switch');
const mirrorChecked = () => page.$eval(sel('toggle-lookback-mirror'), (el) => (el.getAttribute('aria-checked') ?? el.getAttribute('data-state')) === 'true' || el.getAttribute('data-state') === 'checked');
check(await mirrorChecked(), 'mirror is ON by default (fresh profile)');
// The RSI series itself is the same purple and crosses the sampled column, so the
// sub-chart has a small non-zero floor — measure it with the mirror OFF and judge
// the line RELATIVE to that floor.
await page.click(sel('toggle-lookback-mirror'));
await sleep(900);
r = await hoverAndCount('charts', 14, RSI);
const subBefore = await subHits(r.g.L - 14, RSI);
check(subBefore >= 0 && subBefore <= 30, 'mirror off → RSI sub-chart has only its series pixels at L−14 (floor)', `subHits=${subBefore}`);
await page.click(sel('toggle-lookback-mirror'));
await sleep(900);
r = await hoverAndCount('charts', 14, RSI);
const subOn = await subHits(r.g.L - 14, RSI);
// The RSI sub-chart is short, so a dashed 1px line yields fewer hits than the price pane.
check(subOn >= subBefore + 30, 'mirror on → RSI sub-chart draws its own line at L−14 (parent hover drives it)', `subHits=${subOn} floor=${subBefore} priceHits=${r.hits}`);
check(r.hits >= ON, 'price-pane line unchanged with mirror on', `hits=${r.hits}`);
await page.screenshot({ path: `${SHOT_DIR}/lookback-mirror.png` });
await page.click(sel('inst-lookback-rsi-0'));
await sleep(900);
r = await hoverAndCount('charts', 14, RSI);
const subW = await subHits(r.g.L - 14, RSI);
check(subW <= subBefore + 6 && r.hits <= OFF, 'RSI W off hides the mirrored line too', `subHits=${subW} floor=${subBefore} priceHits=${r.hits}`);
await page.click(sel('inst-lookback-rsi-0'));
await page.click(sel('toggle-lookback-mirror'));
await sleep(900);
r = await hoverAndCount('charts', 14, RSI);
const subOff = await subHits(r.g.L - 14, RSI);
check(subOff <= subBefore + 6, 'mirror off → sub-chart line gone', `subHits=${subOff} floor=${subBefore}`);
await page.click(sel('toggle-lookback-mirror'));
await sleep(400);
// Built-in MACD now contributes [slow, slow+signal]
if (!(await exists('inst-lookback-macd-0'))) { await page.click(sel('toggle-macd')); await waitFor('inst-lookback-macd-0', 10000); }
check((await attr('inst-lookback-macd-0', 'data-lookback-bars')) === '26,35', 'built-in MACD declares two windows (26, 35)', String(await attr('inst-lookback-macd-0', 'data-lookback-bars')));
await sleep(800);
r = await hoverAndCount('charts', 26, MACD);
const m35 = await columnHits('charts', r.g.L - 35, MACD);
check(r.hits >= ON && m35 >= ON, 'MACD lines drawn at L−26 and L−35 (price pane)', `hits26=${r.hits} hits35=${m35}`);
await page.screenshot({ path: `${SHOT_DIR}/lookback-macd.png` });
// Registry defs: Ichimoku (3 windows), MACD S/R (2), OBV (none → disabled)
await page.type(sel('indicator-search'), 'Ichimoku');
await waitFor('toggle-ichimoku', 10000);
await page.click(sel('toggle-ichimoku'));
await waitFor('inst-lookback-ichimoku-0', 10000);
check((await attr('inst-lookback-ichimoku-0', 'data-lookback-bars')) === '9,26,52', 'Ichimoku declares conv/base/spanB windows (9, 26, 52)', String(await attr('inst-lookback-ichimoku-0', 'data-lookback-bars')));
await page.click(sel('toggle-ichimoku'));
await clearSearch();
await page.type(sel('indicator-search'), 'MACD S/R');
await waitFor('toggle-macdsr', 10000);
await page.click(sel('toggle-macdsr'));
await waitFor('inst-lookback-macdsr-0', 10000);
check((await attr('inst-lookback-macdsr-0', 'data-lookback-bars')) === '26,35', 'MACD S/R levels declare (26, 35)', String(await attr('inst-lookback-macdsr-0', 'data-lookback-bars')));
await page.click(sel('toggle-macdsr'));
await clearSearch();
await page.type(sel('indicator-search'), 'OBV');
await waitFor('toggle-obv', 10000);
await page.click(sel('toggle-obv'));
await waitFor('inst-lookback-obv-0', 10000);
check(await page.$eval(sel('inst-lookback-obv-0'), (el) => el.disabled), 'OBV (no window) → W button disabled');
await page.click(sel('toggle-obv'));
await clearSearch();
// Persistence: flag RSI W off AND L off (L is the long-shipped flag that rides
// the same instance object), reload — whatever the harness persists, both flags
// must agree. Under ?kiosk=1 with writes blocked nothing persists at all
// (AutoSaveManager skipped), so the check is skipped when RSI itself is gone.
await page.click(sel('inst-lookback-rsi-0'));
await page.click(sel('inst-labels-rsi-0'));
await sleep(900);
await page.reload({ waitUntil: 'networkidle2' });
await waitFor('toggle-indicators', 60000);
await waitUntil(hasPrice, 30000, 'price series after reload');
if (!(await exists('inst-lookback-rsi-0'))) { await page.click(sel('toggle-indicators')); await waitFor('toggle-lookback-window', 15000); }
if (await exists('inst-lookback-rsi-0')) {
  const wOff = /line-through/.test(await cls('inst-lookback-rsi-0'));
  const lOff = /line-through/.test(await cls('inst-labels-rsi-0'));
  check(wOff === lOff && wOff, 'RSI W-off survives a reload alongside L-off (same persisted instance)', `W=${wOff} L=${lOff}`);
  await page.click(sel('inst-lookback-rsi-0'));
  await page.click(sel('inst-labels-rsi-0'));
} else {
  console.log('  SKIP  reload persistence — nothing persists under ?kiosk=1 with /api writes blocked (RSI itself gone)');
}

// ── 2. Pairs parity ───────────────────────────────────────────────────────
await page.goto(`${BASE}/?kiosk=1#/pairs`, { waitUntil: 'networkidle2', timeout: 90000 });
const pairsReady = await waitUntil(() => page.evaluate(() => (window.__pairsCharts?.size ?? 0) > 0), 60000, 'pairs chart');
if (pairsReady) {
  const btn = await page.$(sel('pairs-indicators-toggle'));
  if (btn) {
    await btn.click();
    await waitFor('toggle-lookback-window', 15000);
    check(await exists('lookback-window-row'), 'Pairs panel shows the same master row + count');
    if (!(await exists('inst-lookback-rsi-0'))) { await page.click(sel('toggle-rsi')); await waitFor('inst-lookback-rsi-0', 10000); }
    await sleep(1200);
    let pr = await hoverAndCount('pairs', 14, RSI);
    check(pr.hits >= ON, 'Pairs: RSI lookback line drawn at L−14', `hits=${pr.hits}`);
    await page.click(sel('inst-lookback-rsi-0'));
    await sleep(1200);
    pr = await hoverAndCount('pairs', 14, RSI);
    check(pr.hits <= OFF, 'Pairs: W off → line gone', `hits=${pr.hits}`);
    await page.click(sel('inst-lookback-rsi-0'));
    await sleep(900);
    // Mirror on the Pairs RSI sub-chart (PairsSubIndicatorChart lookbackEntries) —
    // on by default: measure the floor with it OFF, then back on.
    check(await mirrorChecked(), 'Pairs: mirror is ON by default');
    await page.click(sel('toggle-lookback-mirror'));
    await sleep(1200);
    pr = await hoverAndCount('pairs', 14, RSI);
    const pFloor = await subHits(pr.g.L - 14, RSI);
    await page.click(sel('toggle-lookback-mirror'));
    await sleep(1200);
    pr = await hoverAndCount('pairs', 14, RSI);
    const pOn = await subHits(pr.g.L - 14, RSI);
    check(pFloor >= 0 && pOn >= pFloor + 30, 'Pairs: mirror on → RSI sub-chart draws its own line at L−14', `subHits=${pOn} floor=${pFloor}`);
    await page.click(sel('toggle-lookback-mirror'));
    await sleep(1200);
    pr = await hoverAndCount('pairs', 14, RSI);
    const pOff = await subHits(pr.g.L - 14, RSI);
    check(pOff <= pFloor + 6, 'Pairs: mirror off → sub-chart line gone', `subHits=${pOff} floor=${pFloor}`);
    await page.click(sel('toggle-lookback-mirror'));
    await page.click(sel('toggle-rsi'));
  } else console.log('  (Pairs: no indicators toggle found — skipped)');
} else console.log('  (Pairs chart never appeared — skipped)');

await page.screenshot({ path: `${SHOT_DIR}/lookback-final.png` });
await browser.close();
console.log(`\n${pass} passed, ${fail} failed; blocked non-GET /api: ${blocked}; page errors: ${errors.length}`);
for (const e of errors.slice(0, 8)) console.log('  ERR ' + e);
process.exit(fail ? 1 : 0);
