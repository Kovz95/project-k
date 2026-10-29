// MACD S/R MTF — UI probe (Charts overlay + pane, Levels scan, Universal + wall via module import).
// Usage: node verify-macd-sr-ui.mjs [BASE]   (default http://localhost:5210 — editable client over the prod API)
// Prod-safe: every non-GET /api request is aborted.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.argv[2] || 'http://localhost:5210';
const SHOT_DIR = process.env.SHOT_DIR || '.';
const IS_PROD = /45\.63\.20\.126/.test(BASE);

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
const titles = () => page.evaluate(() => {
  const out = [];
  const panes = window.__chartsPanes;
  if (!panes) return out;
  for (const chart of panes.values()) {
    try { for (const p of chart.panes()) for (const s of p.getSeries()) { const t = s.options().title; if (t) out.push(t); } } catch {}
  }
  return out;
});
const canvasCount = () => page.evaluate(() => document.querySelectorAll('canvas').length);

// ── 1. Charts ──────────────────────────────────────────────────────────────
await page.goto(`${BASE}/?kiosk=1#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); } catch {} });
await page.goto(`${BASE}/?kiosk=1#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitFor('toggle-indicators', 60000);
await waitUntil(() => page.evaluate(() => { const p = window.__chartsPanes; return p && p.size > 0; }), 60000, 'chart panes');
// Fresh profile may have no active ticker → nudge the carousel.
const hasPrice = async () => (await titles()).length > 0 || (await page.evaluate(() => { const p = window.__chartsPanes; if (!p) return false; for (const c of p.values()) { try { for (const pn of c.panes()) if (pn.getSeries().length) return true; } catch {} } return false; }));
if (!(await hasPrice())) { await page.click(sel('next-ticker')).catch(() => {}); await sleep(2500); }
await waitUntil(hasPrice, 30000, 'price series');
await page.click(sel('toggle-indicators'));
await waitFor('indicator-search', 15000);
await page.type(sel('indicator-search'), 'MACD S/R');
await waitFor('toggle-macdsr', 10000);
check(!!(await page.$(sel('toggle-macdsr'))) && !!(await page.$(sel('toggle-macdsrosc'))), 'Charts panel lists both "MACD S/R" registry indicators (Trend section)');
const before = await titles();
const c0 = await canvasCount();
await page.click(sel('toggle-macdsr'));
await waitUntil(async () => (await titles()).some((t) => /^MACD [SR]/.test(t)), 20000, 'MACD S/R series');
const after = await titles();
const srTitles = after.filter((t) => /^MACD [SR]/.test(t));
check(srTitles.length > 0, 'overlay ON → level series titled "MACD S/R …" on the price pane', `${srTitles.length} levels: ${srTitles.slice(0, 4).join(' | ')}`);
check((await canvasCount()) === c0, 'overlay adds no canvas (draws on the price pane)');
await page.screenshot({ path: `${SHOT_DIR}/macdsr-charts-overlay.png` });
// TF2 → Weekly via the param select
const tf2 = await page.$(sel('inst-param-macdsr-0-tf2'));
check(!!tf2, 'TF2 param select renders (inst-param-macdsr-0-tf2)');
if (tf2) {
  await page.select(sel('inst-param-macdsr-0-tf2'), '2');
  const okW = await waitUntil(async () => (await titles()).some((t) => /^MACD [SR] W/.test(t)), 20000, 'weekly set');
  check(okW, 'TF2 = Weekly → weekly level series ("MACD S W" / "MACD R W") appear', (await titles()).filter((t) => / W/.test(t)).slice(0, 3).join(' | '));
  await page.select(sel('inst-param-macdsr-0-tf2'), '1');
  await sleep(1500);
  check(!(await titles()).some((t) => /^MACD [SR] D/.test(t)), 'TF2 = Daily on a daily chart is skipped (not coarser than the chart)');
  await page.select(sel('inst-param-macdsr-0-tf2'), '0');
}
// as-of replay: 60 bars ago
const asof = await page.$(sel('inst-param-macdsr-0-asOfBarsAgo'));
if (asof) {
  await page.evaluate((s) => { const el = document.querySelector(s); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, '60'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, sel('inst-param-macdsr-0-asOfBarsAgo'));
  const okA = await waitUntil(async () => (await titles()).some((t) => /^MACD [SR].*@\d{4}/.test(t)), 15000, 'as-of titles');
  check(okA, 'As of 60 bars ago → level titles carry "@date"', (await titles()).filter((t) => /@\d{4}/.test(t)).slice(0, 2).join(' | '));
  await page.evaluate((s) => { const el = document.querySelector(s); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, '0'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, sel('inst-param-macdsr-0-asOfBarsAgo'));
  await sleep(1200);
} else check(false, 'asOfBarsAgo param input renders');
// Oscillator pane
const c1 = await canvasCount();
await page.click(sel('toggle-macdsrosc'));
const okPane = await waitUntil(async () => (await canvasCount()) > c1, 20000, 'pane canvas');
check(okPane, 'oscillator ON → a new sub-pane (canvas count grows)', `${c1} → ${await canvasCount()}`);
check(!!(await page.$('[data-testid^="sub-indicator-"][data-testid*="macdsrosc"]')), 'sub-pane testid sub-indicator-*macdsrosc* present', await page.$$eval('[data-testid^="sub-indicator-"]', (els) => els.map((e) => e.dataset.testid).filter((t) => /macdsr/.test(t)).join(',')));
await page.screenshot({ path: `${SHOT_DIR}/macdsr-charts-pane.png` });
// Off again
await page.click(sel('toggle-macdsrosc'));
await waitUntil(async () => (await canvasCount()) === c1, 15000, 'pane removed');
check((await canvasCount()) === c1, 'oscillator OFF → sub-pane removed');
await page.click(sel('toggle-macdsr'));
await waitUntil(async () => !(await titles()).some((t) => /^MACD [SR]/.test(t)), 15000, 'overlay removed');
check(!(await titles()).some((t) => /^MACD [SR]/.test(t)), 'overlay OFF → level series removed');

// ── 2. Levels & Trendlines scan ────────────────────────────────────────────
await page.goto(`${BASE}/#/levels`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitFor('cs-run', 60000);
check(!!(await page.$(sel('cs-scan-macdsr'))) && !!(await page.$(sel('levels-watch-macdsr'))), 'Levels page has the "MACD S/R" method + "Watch MACD levels" button');
// Single-ticker scope
await page.click(sel('cs-source-single'));
await waitFor('cs-single-ticker', 10000);
const TICK = process.env.TICK || 'AVB';
await page.evaluate((s, v) => { const el = document.querySelector(s); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, sel('cs-single-ticker'), TICK);
await page.click(sel('levels-watch-macdsr'));
await sleep(300);
check(await page.$eval(sel('cs-scan-macdsr'), (el) => el.checked) && !(await page.$eval(sel('cs-scan-horizontal'), (el) => el.checked)), 'Watch MACD levels → only the MACD S/R method is on');
check(!!(await page.$(sel('cs-macdsr-config'))), 'MACD S/R config row (fast/slow/signal/MA/rule) renders when on');
// Wider lookback + include current so rows appear
await page.evaluate((s) => { const el = document.querySelector(s); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, '250'); el.dispatchEvent(new Event('input', { bubbles: true })); }, sel('cs-lookback'));
if (!(await page.$eval(sel('cs-include-current'), (el) => el.checked))) await page.click(sel('cs-include-current'));
await page.click(sel('cs-run'));
await waitUntil(async () => !!(await page.$(sel('cs-run'))) && (await page.$$('[data-testid^="cs-row-"]')).length > 0, 180000, 'levels rows');
const rows = await page.$$eval('[data-testid^="cs-row-"]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const macdRows = rows.filter((r) => /MACD (support|resistance)/i.test(r));
check(macdRows.length > 0, `Levels run on ${TICK}: MACD S/R rows present`, `${macdRows.length}/${rows.length} rows · e.g. ${macdRows[0]?.slice(0, 120)}`);
check(rows.every((r) => /MACD/.test(r)), 'with MACD-only methods, every row is a MACD row', rows.filter((r) => !/MACD/.test(r)).slice(0, 2).join(' || '));
check(macdRows.some((r) => /Intact/i.test(r)) && macdRows.some((r) => /Broke/i.test(r)), 'both Broke and Intact MACD rows (include current on, lookback 250)');
await page.screenshot({ path: `${SHOT_DIR}/macdsr-levels.png` });

// ── 3. Module probes (dev server only: /src imports) ───────────────────────
if (!IS_PROD) {
  const mod = await page.evaluate(async (tick) => {
    const cat = await import('/src/lib/universalSignalCatalog.ts');
    const eng = await import('/src/lib/macdSrLevels.ts');
    const wall = await import('/src/lib/wallScan.ts');
    const kt = await import('/src/lib/keyTechnicals.ts');
    const list = cat.UNIVERSAL_SIGNAL_CATALOG ?? cat.default ?? [];
    const ids = list.map((s) => s.id);
    const brk = list.find((s) => s.id === 'tech.macdsr_break');
    const crs = list.find((s) => s.id === 'tech.macdsr_cross');
    // Real bars via the app's own loader (the raw /api/ticker shape is {dates, metrics}).
    const { fetchTickerOHLCV } = await import('/src/lib/fetchTickerOHLCV.ts');
    const r = await fetchTickerOHLCV(tick, { freq: 'daily' });
    const dates = r?.dates ?? [], closes = r?.closes ?? [], highs = r?.highs ?? closes, lows = r?.lows ?? closes;
    const n = Math.min(dates.length, closes.length);
    const b = { subject: tick, dates: dates.slice(0, n), closes: closes.slice(0, n), highs: highs.slice(0, n), lows: lows.slice(0, n), opens: closes.slice(0, n) };
    const out = { ids: ids.length, hasBreak: !!brk, hasCross: !!crs, presets: brk?.paramPresets?.map((p) => p.id), n };
    if (brk && n > 100) {
      const p = brk.paramPresets[0].params;
      out.longBreaks = brk.detect(b, p, 'long').length; out.shortBreaks = brk.detect(b, p, 'short').length;
      out.longCross = crs.detect(b, p, 'long').length; out.shortCross = crs.detect(b, p, 'short').length;
      const e = eng.computeMacdSr({ highs: b.highs, lows: b.lows, closes: b.closes });
      // keyTechnicals.walkForwardBreaks keeps ONE event per bar (first wins) — dedupe the same way.
      const firstPerBar = new Map(); for (const x of e.breaks) if (!firstPerBar.has(x.idx)) firstPerBar.set(x.idx, x.direction);
      out.engineBreaksUp = [...firstPerBar.values()].filter((d) => d === 'up').length; out.engineBreaksDn = [...firstPerBar.values()].filter((d) => d === 'down').length; out.rawBreaks = e.breaks.length;
      out.engineCrossUp = e.crosses.filter((x) => x.dir === 'up').length;
      const k = kt.computeKeyTechnicals({ dates: b.dates, closes: b.closes, highs: b.highs, lows: b.lows }, { kinds: ['macdsr'], lookbackBars: 250 });
      out.ktLevels = k.macdSrLevels.length; out.ktEvents = k.events.filter((ev) => ev.kind === 'macdsr').length;
      const hits = wall.scanSeries(tick, b.dates.map((t, i) => ({ time: t, value: b.closes[i] })), { ...wall.DEFAULT_WALL_SCAN, patterns: false, trendlines: false, levels: false, macdSr: true, recentBars: 250 });
      out.wallKinds = [...new Set(hits.map((h) => h.kind))];
      out.wallHits = hits.length;
    }
    return out;
  }, TICK);
  console.log('  module probe:', JSON.stringify(mod));
  check(mod.hasBreak && mod.hasCross, 'Universal catalog has tech.macdsr_break + tech.macdsr_cross', `${mod.ids} signals, presets ${mod.presets}`);
  check(mod.n > 100, `ticker ${TICK} data loaded for the module probe`, `${mod.n} bars`);
  check(mod.longBreaks === mod.engineBreaksUp && mod.shortBreaks === mod.engineBreaksDn, 'Universal break signal == engine break stream, one event per bar (long=up, short=down)', `${mod.longBreaks}/${mod.shortBreaks} vs ${mod.engineBreaksUp}/${mod.engineBreaksDn}`);
  check(mod.longCross === mod.engineCrossUp && mod.longCross > 0, 'Universal cross signal == engine up-crosses', `${mod.longCross}`);
  check(mod.ktEvents > 0 && mod.ktLevels >= 0, 'keyTechnicals kind "macdsr" yields events + live levels', `${mod.ktEvents} events, ${mod.ktLevels} live`);
  check(Array.isArray(mod.wallKinds) && mod.wallKinds.includes('macdsr-intact') || mod.wallKinds?.includes('macdsr-break'), 'wall scan emits macdsr-break / macdsr-intact hits', `${mod.wallHits} hits: ${mod.wallKinds}`);
}

console.log(`\nblocked non-GET api requests: ${blocked}`);
const realErrors = errors.filter((e) => !/Object is disposed|ResizeObserver|favicon|net::ERR_FAILED|Failed to load resource/.test(e));
check(realErrors.length === 0, 'no page errors', realErrors.slice(0, 3).join(' || '));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
