// Phase 1 of docs/screeners-optimizers-merge-plan.md — the /research hub.
// R-1 hub renders: nav button, 28 toggles under 8 family groups, verb + family filters
// R-2 mount two tools; collapse keeps the page MOUNTED (results survive); expand
// R-3 persistence: pattern-screener run → collapse/expand → reload → Charts hand-off → Back to Research: rows unchanged
// R-4 alias entrances: /screeners (verb screen), /optimizers (verb optimize), /pd-screener (Valuation Screener P/D tab)
// R-5 migration: old all-screeners/all-optimizers workspace slots seed the hub once
// Read-only against the backend: prefs/kv/workspaces/custom-charts/classification-overrides blocked at the NETWORK level.
//   QOL_BASE=http://localhost:5199 node verify-research-hub.mjs
//   QOL_BASE=https://45.63.20.126 NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-research-hub.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const SHOT = process.env.QOL_SHOT || '';

const SCR = ['universal', 'scanner', 'stock', 'valscreen', 'macrosens', 'setups', 'pattern', 'gapfill', 'fib', 'liqcap', 'maslope', 'trendtemplate'];
const OPT = ['z', 'pairopt', 'momentum', 'rsi', 'combo', 'roc', 'macross', 'oscillators', 'range', 'harsi', 'slowstoch', 'dualma', 'tva', 'pca', 'levels', 'autotl'];
const FAMILIES = ['ma', 'oscillators', 'statistical', 'pairs', 'geometry', 'fundamental', 'analogs', 'liquidity'];
// From lib/researchRegistry: entries providing each verb.
const SCREEN_N = 23, OPTIMIZE_N = 17, EVALUATE_N = 19; // counted from lib/researchRegistry (Pair + P/D screeners folded into Stock / Valuation Screener, X4/X10)

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300)); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[research-hub]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') { const start = Date.now(); while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(400); } throw new Error('timeout waiting for ' + label); }
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setControl(testid, value) {
  await page.$eval(sel(testid), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function setCheckbox(testid, on) {
  const cur = await page.$eval(sel(testid), (el) => (el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'));
  if (cur !== on) { await page.click(sel(testid)); await settle(250); }
}
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
async function section(id, fn) { phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); await shot(`research-${id}-error`); } }
async function goto(route) { await page.goto('about:blank'); await page.goto(`${BASE}/#${route}`, { waitUntil: 'networkidle2', timeout: 90000 }); await settle(1000); }
const toggleIds = () => page.$$eval('[data-testid^="all-scr-toggle-"],[data-testid^="all-opt-toggle-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace(/^all-(scr|opt)-toggle-/, '')));
const psRows = () => page.$$eval('[data-testid="page-pattern-screener"] table tbody tr', (els) => els.filter((e) => e.querySelectorAll('td').length >= 8).length);
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
const chartReady = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} } return false; });

await goto('/research');
await page.evaluate(() => { try { sessionStorage.clear(); localStorage.removeItem('reit-viz:workspace:research'); } catch {} });
await goto('/research');

await section('R-1', async () => {
  check(await has('research-page'), 'R-1 /research renders research-page');
  check(await has('nav-research') && (await page.$eval(sel('nav-research'), (el) => el.getAttribute('data-active') || el.className.includes('amber'))), 'R-1 nav Research button present and active');
  check(!(await has('nav-screeners')) && !(await has('nav-optimizers')), 'R-1 old Screeners/Optimizers nav buttons gone');
  const ids = await toggleIds();
  const missing = [...SCR, ...OPT].filter((k) => !ids.includes(k));
  check(ids.length === 28 && missing.length === 0, 'R-1 28 tool toggles (12 screeners + 16 optimizers, legacy testid prefixes kept)', missing.length ? 'missing ' + missing.join(',') : ids.length + ' toggles');
  const groups = await page.$$eval('[data-testid^="research-group-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('research-group-', '')));
  check(FAMILIES.every((f) => groups.includes(f)) && groups.length === 8, 'R-1 8 family groups', groups.join(','));
  await click('research-verb-optimize'); await settle(300);
  const opt = await toggleIds();
  check(opt.length === OPTIMIZE_N && opt.includes('maslope') && !opt.includes('pattern'), `R-1 verb filter Optimize → ${OPTIMIZE_N} tools (MA Slope in, Pattern out)`, `${opt.length}`);
  await click('research-verb-screen'); await settle(300);
  const scr = await toggleIds();
  check(scr.length === SCREEN_N && scr.includes('macross') && !scr.includes('dualma'), `R-1 verb filter Screen → ${SCREEN_N} tools (MA Cross current-signal in, DualMA out)`, `${scr.length}`);
  await click('research-verb-evaluate'); await settle(300);
  check((await toggleIds()).length === EVALUATE_N, `R-1 verb filter Evaluate → ${EVALUATE_N} tools`);
  await click('research-verb-all'); await settle(300);
  await click('research-family-ma'); await settle(300);
  const ma = await toggleIds();
  check(ma.length === 4 && ['macross', 'dualma', 'maslope', 'trendtemplate'].every((k) => ma.includes(k)), 'R-1 family filter Moving Averages → MA Cross, DualMA, MA Slope, Trend Template', ma.join(','));
  await click('research-family-all'); await settle(300);
  check((await toggleIds()).length === 28, 'R-1 family filter All → 28');
  check(errs.filter((e) => /\[R-1\]/.test(e)).length === 0, 'R-1 no page errors', errs.filter((e) => /\[R-1\]/.test(e)).slice(0, 2).join(' | '));
});

await section('R-2', async () => {
  await click('all-scr-toggle-pattern'); await click('all-opt-toggle-macross'); await settle(500);
  await waitUntil(async () => (await has('page-pattern-screener')) && (await page.$$('[data-testid="all-opt-section-macross"] [data-testid^="optimizer-mode-"]')).length > 0, 60000, 'both sections mounted');
  check(await has('all-scr-section-pattern') && await has('all-opt-section-macross'), 'R-2 both sections mounted with their pages');
  check(!(await page.$eval(sel('all-opt-run'), (el) => el.disabled)), 'R-2 Run selected enabled once an optimizer is mounted');
  await click('research-collapse-pattern'); await settle(400);
  const collapsedAttr = await page.$eval(sel('all-scr-section-pattern'), (el) => el.getAttribute('data-collapsed'));
  const stillMounted = await has('page-pattern-screener');
  const hiddenNow = await page.$eval(sel('page-pattern-screener'), (el) => { let n = el; while (n) { if (n.hidden) return true; n = n.parentElement; } return false; });
  check(collapsedAttr === 'true' && stillMounted && hiddenNow, 'R-2 collapsed section keeps its page MOUNTED (hidden, not unmounted)');
  await click('research-collapse-pattern'); await settle(400);
  check(!(await page.$eval(sel('page-pattern-screener'), (el) => { let n = el; while (n) { if (n.hidden) return true; n = n.parentElement; } return false; })), 'R-2 expand shows it again');
  check(errs.filter((e) => /\[R-2\]/.test(e)).length === 0, 'R-2 no page errors', errs.filter((e) => /\[R-2\]/.test(e)).slice(0, 2).join(' | '));
});

await section('R-3', async () => {
  // Narrow to a few names and run the pattern screener inside the hub.
  const root = '[data-testid="all-scr-section-pattern"] ';
  await page.$eval(root + sel('ps-clf-search'), (el) => { const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(i, 'FR'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await settle(800);
  await page.$eval(root + sel('cb-channels-enabled'), (el) => { const on = el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'; if (on) el.click(); });
  const thumb = await page.$(root + sel('sl-pat-r2') + ' [role="slider"]');
  if (thumb) { await thumb.focus(); await page.keyboard.press('Home'); await settle(200); }
  await page.click(root + sel('btn-run')); await settle(1500);
  await waitUntil(async () => !/Running|Stop/i.test(await page.$eval(root + sel('btn-run'), (el) => el.innerText).catch(() => 'Running')), 240000, 'pattern run');
  await settle(800);
  let n0 = await psRows();
  if (n0 === 0) {
    log('R-3 no hits on FR* — widening to the whole workbook');
    await page.$eval(root + sel('ps-clf-search'), (el) => { const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle(800); await page.click(root + sel('btn-run')); await settle(1500);
    await waitUntil(async () => !/Running|Stop/i.test(await page.$eval(root + sel('btn-run'), (el) => el.innerText).catch(() => 'Running')), 300000, 'pattern run (universe)');
    await settle(800); n0 = await psRows();
  }
  check(n0 > 0, 'R-3 pattern rows produced inside the hub', `${n0} rows`);
  await click('research-collapse-pattern'); await settle(400); await click('research-collapse-pattern'); await settle(400);
  check((await psRows()) === n0, 'R-3 rows survive collapse/expand', `${await psRows()} vs ${n0}`);
  await page.reload({ waitUntil: 'networkidle2' }); await settle(1500);
  await waitUntil(async () => await has('page-pattern-screener'), 60000, 'hub restored after reload');
  await settle(1500);
  check(await has('all-scr-section-pattern') && await has('all-opt-section-macross'), 'R-3 hub selection restored after reload');
  check((await psRows()) === n0, 'R-3 rows survive a page reload (persisted results)', `${await psRows()} vs ${n0}`);
  // Hand-off to Charts and back.
  const btns = await page.$$('xpath/.//section[@data-testid="all-scr-section-pattern"]//tr//button[contains(normalize-space(.),"Chart")]');
  check(btns.length > 0, 'R-3 a row exposes the Chart hand-off');
  if (btns.length) {
    const tk = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid="all-scr-section-pattern"] tr button')].find((x) => /Chart/.test(x.innerText)); const td = b?.closest('tr')?.querySelector('td'); return (td?.innerText.trim().match(/[A-Z.\-]{1,10}/) || [''])[0]; });
    await btns[0].click();
    await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk) && (await chartReady()), 90000, `Charts on ${tk}`);
    await settle(2000);
    check((await curTicker()).toUpperCase() === tk, 'R-3 Charts landed on the hit ticker', `${await curTicker()} vs ${tk}`);
    check(await has('back-to-research'), 'R-3 Charts shows the Back to Research chip');
    await click('back-to-research');
    await waitUntil(async () => await has('research-page'), 60000, 'back on /research');
    await waitUntil(async () => await has('page-pattern-screener'), 60000, 'pattern section restored');
    await settle(1500);
    check((await psRows()) === n0, 'R-3 rows unchanged after the Charts round trip', `${await psRows()} vs ${n0}`);
    check(!(await has('back-to-research')), 'R-3 chip is gone on the hub');
  }
  await shot('R-3-hub');
  check(errs.filter((e) => /\[R-3\]/.test(e)).length === 0, 'R-3 no page errors', errs.filter((e) => /\[R-3\]/.test(e)).slice(0, 2).join(' | '));
});

await section('R-4', async () => {
  await goto('/screeners');
  check(await has('all-screeners-page'), 'R-4 /screeners alias renders with the legacy page testid');
  check((await page.$eval(sel('research-verb-screen'), (el) => el.getAttribute('data-active'))) === 'true' && (await toggleIds()).length === SCREEN_N, 'R-4 /screeners presets the Screen verb filter');
  await goto('/optimizers');
  check(await has('all-optimizers-page'), 'R-4 /optimizers alias renders with the legacy page testid');
  check((await page.$eval(sel('research-verb-optimize'), (el) => el.getAttribute('data-active'))) === 'true' && (await toggleIds()).length === OPTIMIZE_N, 'R-4 /optimizers presets the Optimize verb filter');
  await goto('/pd-screener');
  await waitUntil(async () => await has('vscr-tab-pd'), 30000, 'P/D tab');
  check(await has('valuation-screener-page') && (await page.$eval(sel('vscr-tab-pd'), (el) => el.getAttribute('data-active'))) === 'true', 'R-4 /pd-screener opens the Valuation Screener on its P/D tab');
  check(errs.filter((e) => /\[R-4\]/.test(e)).length === 0, 'R-4 no page errors', errs.filter((e) => /\[R-4\]/.test(e)).slice(0, 2).join(' | '));
});

await section('R-5', async () => {
  await goto('/data');
  await page.evaluate(() => {
    sessionStorage.removeItem('reit-viz:workspace:research');
    sessionStorage.setItem('reit-viz:workspace:all-screeners', JSON.stringify({ selected: ['pd', 'pair'], collapsed: { pair: true } }));
    sessionStorage.setItem('reit-viz:workspace:all-optimizers', JSON.stringify({ selected: ['pair', 'macross'], collapsed: {} }));
  });
  await goto('/research');
  await waitUntil(async () => await has('all-opt-section-macross'), 30000, 'migrated sections');
  await settle(500);
  const secs = await page.$$eval('[data-testid^="all-scr-section-"],[data-testid^="all-opt-section-"]', (els) => els.map((e) => [e.getAttribute('data-testid').replace(/^all-(scr|opt)-section-/, ''), e.getAttribute('data-collapsed') === 'true']));
  const keys = secs.map((s) => s[0]);
  check(['valscreen', 'stock', 'pairopt', 'macross'].every((k) => keys.includes(k)) && keys.length === 4, 'R-5 old hub selections migrate (scr pd → valscreen, scr pair → stock, opt pair → pairopt)', keys.join(','));
  check(secs.find((s) => s[0] === 'stock')?.[1] === true, 'R-5 collapsed state migrates too');
  check(errs.filter((e) => /\[R-5\]/.test(e)).length === 0, 'R-5 no page errors', errs.filter((e) => /\[R-5\]/.test(e)).slice(0, 2).join(' | '));
});

log(`\n${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
if (errs.length) log('errors:', errs.slice(0, 5).join('\n'));
await browser.close();
process.exit(PASS ? 0 : 1);
