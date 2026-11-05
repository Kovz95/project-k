// Control-hint probe (docs/control-hints-plan.md §1.4). For each route: walk the
// visible interactive elements and report any without a hint (data-hint from
// Hinted, native title, aria-label / describedby), hover a sample of Hinted
// triggers and assert the Radix content mounts with the catalog text and no
// native title rides along. Pair Rank additionally opens two explainers.
//   node verify-hints.mjs                       (local 5210 Vite verify server, all T4 routes)
//   ROUTES=pair-rank,correlation node verify-hints.mjs
//   BASE=https://45.63.20.126 node verify-hints.mjs
// Misses inside shared components (phase T5) and the app shell are listed as
// "deferred" and do not fail the run; hover / explainer failures and page errors do.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const BASE = process.env.BASE || 'http://localhost:5210';
const DEFAULT_ROUTES = [
  'pair-rank', 'sigma-move', 'correlation', 'oscillators', 'universal-screener',
  'ma-crossover', 'roc-optimizer', 'combo-optimizer', 'momentum', 'dual-ma-optimizer', 'z-optimizer',
  'rsi-regime', 'harsi-optimizer', 'range-optimizer', 'tva-optimizer', 'pair-optimizer', 'slow-stoch-optimizer',
  'levels', 'ranking', 'mtf-setups', 'weekly-ranks',
];
const ROUTES = (process.env.ROUTES || DEFAULT_ROUTES.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const SHOT_DIR = process.env.SHOT_DIR || '.';
const HOVER_SAMPLE = +(process.env.HOVER_SAMPLE || 4);

// App shell + shared components (phase T5): reported, not failed.
const DEFERRED = /(^nav-|^status-|^stale-data-|^basket|-basket|-presets?$|-preset-|-filter-|^eval-|alert-me|alertme|-metric-picker|metric-picker|-picker|^cmdk|^ws-|^workspace|date-input|^tab-nav|^sidebar|(^|-)clf-|input-ticker-unified|manual-ticker-input|-ticker$|^optimizer-ticker$|family-|-date-start$|-date-end$|^input-ticker-search$|^btn-add-custom-ticker$|-search$)/i;
// Shared components whose controls carry no testid at all (PresetBar's select, InputSeriesPicker's select).
const DEFERRED_TEXT = /^(No presets saved|Close(HL\/2|$)|Select a preset)/;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1700, height: 1000 });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*/api/prefs*', '*/api/workspaces*'] });

const log = (...a) => console.log('[hints]', ...a);
let failures = 0;
const fail = (m) => { failures++; console.log('[hints] FAIL', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const summary = [];

for (const route of ROUTES) {
  const errors = [];
  const onErr = (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 200));
  page.on('pageerror', onErr);
  try {
    // Hash routes don't reload the SPA, so a plain goto leaves the previous page's DOM
    // up until the lazy chunk arrives; reload to start every route from a clean app.
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2', timeout: 120000 });
    await page.reload({ waitUntil: 'networkidle2', timeout: 120000 });
  } catch (e) { fail(`${route}: navigation failed: ${String(e).slice(0, 120)}`); page.off('pageerror', onErr); continue; }
  // Wait until the page has settled: the count of visible interactive elements is
  // unchanged across three consecutive half-second polls (prod data loads are slow).
  await page.waitForFunction(() => {
    const count = [...document.querySelectorAll('button, select, input, th')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length;
    const w = window; const h = w.__hintProbe || (w.__hintProbe = { last: -1, stable: 0 });
    if (count === h.last) h.stable++; else { h.last = count; h.stable = 0; }
    return count > 10 && h.stable >= 3;
  }, { timeout: 90000, polling: 500 }).catch(() => log(`   ${route}: DOM did not settle within 90 s (continuing)`));
  await sleep(500);
  if (route === 'pair-rank') {
    await page.waitForSelector('[data-testid="prk-root"]', { timeout: 60000 }).catch(() => {});
    await page.click('[data-testid="prk-mode-ladder"]').catch(() => {});
    await sleep(300);
  }

  // 1. Coverage audit of visible interactive elements.
  const audit = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input, textarea, [role="tab"], [role="switch"], [role="checkbox"], th')];
    const rows = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.closest('[data-testid^="hint-"], [role="dialog"], [data-radix-popper-content-wrapper]')) continue;
      // Structural header cells (spacers / icon columns) have nothing to explain.
      if (el.tagName === 'TH' && !(el.textContent || '').trim() && !el.querySelector('button, svg')) continue;
      const own = el.getAttribute('data-hint') || el.getAttribute('title') || el.getAttribute('aria-describedby') || el.getAttribute('aria-label');
      const inherited = el.closest('[data-hint],[title]');
      const inner = el.querySelector('[data-hint],[title]');
      const tid = el.getAttribute('data-testid') || el.closest('[data-testid]')?.getAttribute('data-testid') || '';
      rows.push({ tag: el.tagName.toLowerCase(), tid, text: (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 28), hinted: !!(own || inherited || inner) });
    }
    return rows;
  });
  const unhinted = audit.filter((r) => !r.hinted);
  const isDeferred = (r) => DEFERRED.test(r.tid) || (!r.tid && DEFERRED_TEXT.test(r.text));
  const deferred = unhinted.filter(isDeferred);
  const misses = unhinted.filter((r) => !isDeferred(r));
  summary.push({ route, controls: audit.length, hinted: audit.length - unhinted.length, deferred: deferred.length, misses: misses.length });
  log(`${route}: ${audit.length} visible controls, ${audit.length - unhinted.length} hinted, ${deferred.length} deferred (shell / shared), ${misses.length} misses`);
  for (const m of misses.slice(0, 40)) log(`   miss: ${m.tag} ${m.tid || '(no testid)'} ${JSON.stringify(m.text)}`);
  if (misses.length > 40) log(`   … ${misses.length - 40} more`);

  // 2. Hover sample: Radix content mounts with the trigger's data-hint text; no native title alongside.
  const triggers = await page.$$eval('[data-hint-id]', (els) => els
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom < window.innerHeight; })
    .map((e) => e.getAttribute('data-hint-id')));
  // "?" explainer buttons carry data-hint for the audit but open a Popover, not a tooltip — skip them here.
  const pick = [...new Set(triggers)].filter((id) => !/-help$/.test(id)).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / HOVER_SAMPLE)) === 0).slice(0, HOVER_SAMPLE);
  let hoverOk = 0;
  for (const hid of pick) {
    const el = await page.$(`[data-hint-id="${hid}"]`);
    if (!el) continue;
    const expected = await el.evaluate((e) => e.getAttribute('data-hint') || '');
    const nativeTitle = await el.evaluate((e) => e.getAttribute('title'));
    if (nativeTitle) fail(`${route}/${hid}: native title alongside the Radix tooltip`);
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => !document.querySelector('[data-testid^="hint-"]'), { timeout: 2000 }).catch(() => {});
    await el.hover().catch(() => {});
    const shown = await page.waitForSelector(`[data-testid="hint-${hid}"]`, { timeout: 3000 }).then((h) => h.evaluate((e) => e.textContent.trim())).catch(() => null);
    if (shown == null) fail(`${route}/${hid}: tooltip did not mount`);
    else if (!shown.startsWith(expected.slice(0, 40))) fail(`${route}/${hid}: tooltip text differs`);
    else hoverOk++;
  }
  if (pick.length) log(`   hover sample: ${hoverOk}/${pick.length} ok`);
  else log('   hover sample: no Hinted triggers visible');
  await page.mouse.move(0, 0);

  // 3. Explainers: Pair Rank's two are checked in depth; elsewhere open the first "?" found.
  const helpIds = await page.$$eval('[data-testid$="-help"]', (els) => els.map((e) => e.getAttribute('data-testid')).filter(Boolean));
  if (route === 'pair-rank') {
    for (const id of ['prk-mode-help', 'prk-ladder-classic-help']) {
      const btn = await page.$(`[data-testid="${id}"]`);
      if (!btn) { fail(`${id} missing`); continue; }
      await btn.click();
      const body = await page.waitForSelector(`[data-testid="${id.replace(/-help$/, '')}-explainer"]`, { timeout: 3000 }).then((h) => h.evaluate((e) => e.textContent)).catch(() => '');
      if (id === 'prk-mode-help' && !(/Ladder/.test(body) && /Confluence/.test(body) && /Stack/.test(body) && /Finding/.test(body))) fail('mode explainer content wrong');
      if (id === 'prk-ladder-classic-help' && !(/Confluence/.test(body) && /−0\.18/.test(body))) fail('classic explainer content wrong');
      await page.keyboard.press('Escape');
      const closed = await page.waitForFunction((s) => !document.querySelector(s), { timeout: 2000 }, `[data-testid="${id.replace(/-help$/, '')}-explainer"]`).then(() => true).catch(() => false);
      if (!closed) fail(`${id}: explainer did not close on Escape`);
    }
    log('   explainers ok');
  } else if (helpIds.length) {
    const id = helpIds[0];
    const exSel = `[data-testid="${id.replace(/-help$/, '')}-explainer"]`;
    let body = '';
    for (let attempt = 0; attempt < 2 && !body; attempt++) {
      await page.click(`[data-testid="${id}"]`).catch(() => {});
      body = await page.waitForSelector(exSel, { timeout: 3000 }).then((h) => h.evaluate((e) => e.textContent)).catch(() => '');
      if (!body) await sleep(500);
    }
    if (!body || body.length < 40) fail(`${route}/${id}: explainer did not open`);
    else log(`   explainer ${id} ok (${helpIds.length} on page)`);
    await page.keyboard.press('Escape');
    await sleep(300);
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${SHOT_DIR}/hints-${route}.png` });
  page.off('pageerror', onErr);
  if (errors.length) { for (const e of errors.slice(0, 5)) fail(`${route}: ${e}`); }
}

console.log('\nroute                   controls  hinted  deferred  misses');
for (const s of summary) console.log(`${s.route.padEnd(24)}${String(s.controls).padStart(8)}${String(s.hinted).padStart(8)}${String(s.deferred).padStart(10)}${String(s.misses).padStart(8)}`);
await browser.close();
console.log(failures ? `[hints] ${failures} failure(s)` : '[hints] all checks passed');
process.exit(failures ? 1 : 0);
