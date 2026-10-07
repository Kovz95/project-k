// §8.1 of docs/screeners-optimizers-merge-plan.md — results must survive a page reload.
// Covers the pages that used to keep results in plain component state (tier C):
//   PS-1 Scanner, PS-2 P/D Screener (inside the hub), PS-3 Setups Screener, PS-4 Universal Hit-Rate,
//   PS-5 MA Slope (Universe Scan + Deep Dive), PS-6 Oscillators.
// (Pattern Screener is covered by verify-research-hub.mjs R-3.)
// Each: run on a tiny scope → row count → reload → same count. A throwaway 3-name basket is
// created on the proxied backend for Setups/Universal and deleted afterwards. prefs/kv/workspaces/
// custom-charts/classification-overrides are blocked at the NETWORK level.
//   QOL_BASE=http://localhost:5199 node verify-research-persistence.mjs
//   ONLY=PS-1,PS-5 node verify-research-persistence.mjs
//   QOL_BASE=https://45.63.20.126 QOL_API=https://45.63.20.126 NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-research-persistence.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const API = process.env.QOL_API || BASE;
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const BASKET_ID = 'probe-research-persist';
const BASKET_TICKERS = ['UDR', 'IRT', 'INVH'];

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
const log = (...a) => console.log('[research-persist]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') { const start = Date.now(); while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(500); } throw new Error('timeout waiting for ' + label); }
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setControl(testid, value) {
  await page.$eval(sel(testid), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? el : el.querySelector('input,select,textarea');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function setNativeSelect(handle, re) {
  return handle.evaluate((s, src) => {
    const rx = new RegExp(src, 'i');
    const opt = [...s.options].find((o) => rx.test(o.textContent || '') || rx.test(o.value));
    if (!opt) return false;
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(s, opt.value);
    s.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }, re.source);
}
async function clickText(text, ms = 20000) {
  await waitUntil(async () => (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`)).length > 0, ms, `button "${text}"`);
  const b = (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`))[0];
  await b.click();
}
async function section(id, fn) { if (ONLY.length && !ONLY.includes(id)) return; phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); } }
async function goto(route) { await page.goto('about:blank'); await page.goto(`${BASE}/#${route}`, { waitUntil: 'networkidle2', timeout: 90000 }); await settle(1200); }
async function reload() { await page.reload({ waitUntil: 'networkidle2', timeout: 90000 }); await settle(1500); }
const rowCount = (scope = '') => page.$$eval(`${scope} table tbody tr`.trim(), (els) => els.filter((e) => e.querySelectorAll('td').length >= 3).length);
// For testids placed ON the <table> itself (ma-slope-scan-table, dd-config-table).
const tableRows = (testid) => page.$$eval(`[data-testid="${testid}"] tbody tr`, (els) => els.filter((e) => e.querySelectorAll('td').length >= 3).length);
const noBusy = async () => !(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /^(Cancel|Stop|Running|Scanning)/i.test(b.innerText.trim()) && !b.disabled)));

// Basket for the basket-scoped pages.
const mk = await fetch(`${API}/api/baskets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BASKET_ID, name: BASKET_ID, tickers: BASKET_TICKERS, createdAt: Date.now() }) }).then((r) => r.status).catch((e) => String(e));
check(mk === 200, 'PS-0 throwaway basket created', `status ${mk}`);

await section('PS-1', async () => {
  await goto('/scanner');
  await click('btn-scan'); await settle(2000);
  await waitUntil(async () => !(await has('btn-cancel')) || (await page.$eval(sel('btn-cancel'), (el) => el.disabled)), 400000, 'scan finished');
  await settle(800);
  const n0 = await page.$$eval('[data-testid^="singles-row-"]', (els) => els.length);
  check(n0 > 0, 'PS-1 Scanner produced singles rows', `${n0}`);
  await reload();
  await waitUntil(async () => (await has('btn-scan')), 30000, 'scanner mounted');
  await settle(1500);
  const n1 = await page.$$eval('[data-testid^="singles-row-"]', (els) => els.length);
  check(n1 === n0, 'PS-1 Scanner rows survive reload', `${n1} vs ${n0}`);
});

await section('PS-2', async () => {
  await goto('/pd-screener');
  await waitUntil(async () => (await has('all-scr-section-pd')), 30000, 'pd section');
  const scope = '[data-testid="all-scr-section-pd"]';
  await clickText('Run screen'); await settle(2000);
  await waitUntil(async () => (await rowCount(scope)) > 0 && (await noBusy()), 300000, 'pd rows');
  await settle(800);
  const n0 = await rowCount(scope);
  check(n0 > 0, 'PS-2 P/D rows produced inside the hub', `${n0}`);
  await reload();
  await waitUntil(async () => (await has('all-scr-section-pd')), 30000, 'pd section restored');
  await settle(2000);
  const n1 = await rowCount(scope);
  check(n1 === n0, 'PS-2 P/D rows survive reload', `${n1} vs ${n0}`);
});

await section('PS-3', async () => {
  await goto('/setups-screener');
  await click('ss-univ-basket'); await settle(500);
  let ok = false;
  for (const s of await page.$$('select')) { if (await setNativeSelect(s, new RegExp(BASKET_ID))) { ok = true; break; } }
  check(ok, 'PS-3 basket selected');
  await clickText('Run'); await settle(2000);
  await waitUntil(async () => {
    const txt = await page.$eval(sel('setups-screener-page'), (el) => el.innerText);
    return (await rowCount('[data-testid="setups-screener-page"]')) >= BASKET_TICKERS.length && !/running|pending/i.test(txt.split('\n').filter((l) => /^(UDR|IRT|INVH)\b/.test(l)).join(' ')) && (await noBusy());
  }, 300000, 'setups rows ok');
  await settle(800);
  const n0 = await rowCount('[data-testid="setups-screener-page"]');
  check(n0 >= BASKET_TICKERS.length, 'PS-3 Setups rows produced', `${n0}`);
  await reload();
  await waitUntil(async () => (await has('setups-screener-page')), 30000, 'setups mounted');
  await settle(2000);
  const n1 = await rowCount('[data-testid="setups-screener-page"]');
  check(n1 === n0, 'PS-3 Setups rows survive reload', `${n1} vs ${n0}`);
});

await section('PS-4', async () => {
  await goto('/universal-screener');
  await setControl('uhs-universe-mode', 'basket'); await settle(500);
  await setControl('uhs-basket-select', BASKET_ID); await settle(500);
  await setControl('uhs-hit-threshold', 0).catch(() => {});
  await click('uhs-run'); await settle(2000);
  await waitUntil(async () => !(await page.$eval(sel('uhs-run'), (el) => el.disabled || /Running|Cancel/i.test(el.innerText))) && (await noBusy()), 400000, 'universal run');
  await settle(1000);
  const n0 = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length);
  const stamp0 = await page.evaluate(() => (document.body.innerText.match(/(ran|last run|as of|refreshed)[^\n]{0,60}/i) || [''])[0]);
  log('PS-4 universal rows', n0, '| stamp:', stamp0 || '(none)');
  await reload();
  await waitUntil(async () => (await has('uhs-run')), 30000, 'universal mounted');
  await waitUntil(async () => (await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length)) === n0, 30000, 'library restored').catch(() => {});
  const n1 = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length);
  check(n1 === n0, 'PS-4 Universal rows restored from the cached library after reload', `${n1} vs ${n0}`);
  if (n0 === 0) log('PS-4 note: zero qualified rows at thresholds on a 3-name basket — restore check is on an empty table');
});

await section('PS-5', async () => {
  await goto('/ma-slope');
  await click('freq-daily').catch(() => {});
  await setControl('scan-scope', 'list'); await settle(400);
  await setControl('ma-slope-list-input', 'PLD UDR'); await settle(400);
  // Same drive as verify-detect-pages M-1: EMA yields fresh inflections on these names.
  const mtOpts = await page.$$eval(sel('fixed-ma-type') + ' option', (els) => els.map((o) => o.value)).catch(() => []);
  if (mtOpts.includes('EMA')) await setControl('fixed-ma-type', 'EMA');
  await click('run-scan'); await settle(2000);
  await waitUntil(async () => (await tableRows('ma-slope-scan-table')) >= 2, 300000, 'scan rows');
  await waitUntil(async () => !/Running|Cancel|Scanning/i.test(await page.$eval(sel('run-scan'), (el) => el.innerText)) && (await noBusy()), 120000, 'scan idle');
  await settle(800);
  const n0 = await tableRows('ma-slope-scan-table');
  check(n0 > 0, 'PS-5 MA Slope scan rows produced', `${n0}`);
  await click('tab-deep'); await settle(400);
  await setControl('dd-ticker-input', 'PLD'); await settle(300);
  await click('run-deep-dive'); await settle(2000);
  await waitUntil(async () => (await tableRows('dd-config-table')) > 5, 300000, 'deep dive rows');
  await waitUntil(async () => !/Running|Cancel/i.test(await page.$eval(sel('run-deep-dive'), (el) => el.innerText)) && (await noBusy()), 120000, 'deep dive idle');
  await settle(800);
  const d0 = await tableRows('dd-config-table');
  check(d0 > 0, 'PS-5 MA Slope deep-dive rows produced', `${d0}`);
  await reload();
  await waitUntil(async () => (await has('run-scan')), 30000, 'ma-slope mounted');
  await settle(1500);
  const n1 = await tableRows('ma-slope-scan-table');
  check(n1 === n0, 'PS-5 MA Slope scan rows survive reload', `${n1} vs ${n0}`);
  await click('tab-deep'); await settle(800);
  const d1 = await tableRows('dd-config-table');
  check(d1 === d0, 'PS-5 MA Slope deep-dive rows survive reload', `${d1} vs ${d0}`);
});

await section('PS-6', async () => {
  await goto('/oscillators');
  await click('optimizer-mode-single').catch(() => {}); await settle(400);
  const input = await page.$(sel('input-ticker-unified'));
  if (input) {
    await input.click(); await settle(200);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
    await page.keyboard.type('UDR', { delay: 30 }); await settle(500);
    await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
  }
  await clickText('Run Optimizer'); await settle(2000);
  await waitUntil(async () => (await noBusy()) && (await rowCount()) > 0, 400000, 'oscillator results');
  await settle(800);
  const n0 = await rowCount();
  check(n0 > 0, 'PS-6 Oscillators result rows produced', `${n0}`);
  await reload();
  await waitUntil(async () => (await page.$$(`xpath/.//button[contains(normalize-space(.),"Run Optimizer")]`)).length > 0, 30000, 'oscillators mounted');
  await settle(1500);
  const n1 = await rowCount();
  check(n1 === n0, 'PS-6 Oscillators rows survive reload', `${n1} vs ${n0}`);
});

const del = await fetch(`${API}/api/baskets/${BASKET_ID}/delete`, { method: 'POST' }).then((r) => r.status).catch((e) => String(e));
check(del === 200, 'PS-0 throwaway basket deleted', `status ${del}`);
const gone = await fetch(`${API}/api/baskets`).then((r) => r.json()).then((j) => !(j.baskets || j).some((b) => b.id === BASKET_ID)).catch(() => false);
check(gone, 'PS-0 basket no longer listed');

log(`\n${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
if (errs.length) log('errors:', errs.slice(0, 5).join('\n'));
await browser.close();
process.exit(PASS ? 0 : 1);
