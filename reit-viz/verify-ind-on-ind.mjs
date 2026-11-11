// P0 of docs/indicator-on-indicator-plan.md — indicator overlays compute on the
// source's MAIN line (RSI on ADX = RSI of the ADX line, not +DI), pane/chip
// titles name the line, and legacy overlays (no sourceLine) keep the first
// line with a one-click "use ADX" fix. Read-only (network-level write block).
//   QOL_BASE=http://localhost:5210 node verify-ind-on-ind.mjs   (default)
//   QOL_BASE=https://45.63.20.126  node verify-ind-on-ind.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5210';
const TICKER = process.env.QOL_TICKER || 'UDR';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1100 });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 240)); });
// Resource 404s are logged separately (the baked 5001 container lacks some routes).
const notFound = new Set();
page.on('response', (r) => { if (r.status() === 404) notFound.add(r.url().replace(/\?.*$/, '')); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/custom-charts*', '*api/classification-overrides*'] });
// /api/workspaces: GET allowed (the boot loader needs the list to apply a
// parked load), every write aborted — the run never saves a workspace.
await page.setRequestInterception(true);
page.on('request', (r) => { if (/\/api\/workspaces/.test(r.url()) && r.method() !== 'GET') r.abort(); else r.continue(); });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[ind-on-ind]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else nFail++; log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await settle(400); } throw new Error('timeout waiting for ' + label); }
async function tryWait(fn, ms, label) { try { return await waitUntil(fn, ms, label); } catch { return false; } }
async function has(t) { return (await page.$(sel(t))) != null; }
async function click(t, ms = 20000) { await page.waitForSelector(sel(t), { timeout: ms }); await page.click(sel(t)); }
async function setControl(t, v) {
  await page.$eval(sel(t), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
}
async function switchState(t) { try { return await page.$eval(sel(t), (el) => el.getAttribute('data-state') || el.getAttribute('aria-checked')); } catch { return null; } }
async function ensureOn(t) { const s = await switchState(t); if (s !== 'checked' && s !== 'true') { await page.click(sel(t)); await settle(900); } }
async function openSection(title, probeTid) {
  if (probeTid && (await has(probeTid))) return;
  const hs = await page.$$(`xpath/.//span[normalize-space(text())="${title}"]`);
  if (hs.length) { await hs[0].click(); await settle(600); }
}
const hoverPane = async () => { try { const b = await page.evaluate(() => { const el = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))); const r = el.getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.45 }; }); await page.mouse.move(b.x, b.y); await settle(300); } catch {} };
const chartReady = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} } return false; });
const subDom = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="sub-indicator-"]')].map((e) => e.getAttribute('data-testid')).filter((t) => !/-(transform-[a-z]+|resize|up|down|maximize|hide|close|readout)$/.test(t)));
const search = async (q) => { await setControl('indicator-search', q).catch(() => {}); await settle(500); };
const pickRadix = async (tid, re) => {
  await click(tid); await settle(500);
  for (const o of await page.$$('[role="option"]')) {
    const txt = (await o.evaluate((e) => e.textContent || '')).trim();
    if (re.test(txt)) { const r = await o.boundingBox(); if (r) { await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(400); return txt; } }
  }
  await page.keyboard.press('Escape'); return null;
};

// Series of every sub-chart, with full data for the ones whose title matches.
const seriesByTitle = (re) => page.evaluate((src) => {
  const rx = new RegExp(src); const out = [];
  for (const c of window.__subCharts ?? []) for (const p of c.panes()) for (const x of p.getSeries()) {
    let t = ''; try { t = x.options().title || ''; } catch { continue; }
    if (rx.test(t)) out.push({ title: t, data: x.data().map((d) => ({ time: d.time, value: d.value ?? d.close })) });
  }
  return out;
}, re.source);
const allTitles = () => page.evaluate(() => { const o = []; for (const c of window.__subCharts ?? []) for (const p of c.panes()) for (const x of p.getSeries()) { try { const t = x.options().title; if (t) o.push(t); } catch {} } return o; });
// RSI of a series, computed by the app's own engine (in-page module import).
const rsiOf = (data, period) => page.evaluate(async (d, n) => {
  const m = await import('/src/lib/indicators.ts');
  return m.computeRSI(d, n);
}, data, period);
const lastDiff = (a, b) => (a.length && b.length ? Math.abs(a[a.length - 1].value - b[b.length - 1].value) : NaN);

// ── boot ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts data');
await click('toggle-indicators'); await settle(1200);

// ── 1. ADX pane ──
phase = 'adx';
await search('ADX');
check(await has('toggle-adx'), 'ADX toggle found via search');
await hoverPane(); await ensureOn('toggle-adx');
check(await tryWait(async () => (await subDom()).some((t) => t.startsWith('sub-indicator-adx')), 15000, 'adx pane'), 'ADX sub-pane mounted', (await subDom()).join(','));
await search('');
await settle(800);

// ── 2. new RSI overlay on ADX → computes on the ADX line ──
phase = 'new-overlay';
await openSection('Indicator Overlays', 'overlay-type-select');
await pickRadix('overlay-type-select', /^RSI/i);
const srcPicked = await pickRadix('overlay-source-select', /ADX/i);
check(!!srcPicked, 'overlay source "ADX / DMI" selectable', srcPicked || '');
await hoverPane(); await click('add-overlay-btn'); await settle(2000);
await tryWait(async () => (await seriesByTitle(/^RSI14 on /)).length > 0, 15000, 'ovl rsi');
let ovl = (await seriesByTitle(/^RSI14 on /))[0];
check(!!ovl && /ADX \/ DMI · ADX$/.test(ovl.title), 'RSI overlay pane title names the ADX line', ovl?.title || (await allTitles()).join(' | '));
const adxLine = (await seriesByTitle(/^ADX 14/))[0];
const plusDi = (await seriesByTitle(/^\+DI$/))[0];
if (ovl && adxLine && plusDi) {
  const expAdx = await rsiOf(adxLine.data, 14);
  const expPlus = await rsiOf(plusDi.data, 14);
  const dA = lastDiff(ovl.data, expAdx), dP = lastDiff(ovl.data, expPlus);
  check(dA < 1e-6, 'RSI overlay == RSI(14) of the ADX line', `last ovl=${ovl.data.at(-1)?.value?.toFixed(4)} exp=${expAdx.at(-1)?.value?.toFixed(4)} diff=${dA}`);
  check(dP > 1e-3, 'RSI overlay is NOT RSI of +DI (old bug)', `diff vs +DI=${dP}`);
  check(ovl.data.length === expAdx.length, 'RSI overlay point count matches', `${ovl.data.length} vs ${expAdx.length}`);
} else check(false, 'ADX/+DI/overlay series found', (await allTitles()).join(' | '));
const chipLine = await page.$$eval('[data-testid^="ovl-line-"]', (els) => els.filter((e) => !e.getAttribute('data-testid').startsWith('ovl-line-fix-')).map((e) => e.textContent.trim()));
check(chipLine.some((t) => /ADX$/.test(t)), 'overlay chip shows "· ADX"', chipLine.join(','));
check(!(await page.$('[data-testid^="ovl-line-fix-"]')), 'no legacy fix button on a new overlay');

// ── 3. in-pane overlay (EMA) on ADX uses the ADX line too ──
phase = 'in-pane';
await pickRadix('overlay-type-select', /^EMA$/);
await pickRadix('overlay-source-select', /ADX/i);
await hoverPane(); await click('add-overlay-btn'); await settle(2000);
const ema = (await seriesByTitle(/^EMA\d+ on /))[0];
check(!!ema && /ADX \/ DMI · ADX$/.test(ema.title), 'in-pane EMA overlay title names the ADX line', ema?.title || (await allTitles()).join(' | '));
if (ema && adxLine) {
  const firstT = ema.data[0]?.time; const iAdx = adxLine.data.findIndex((d) => d.time === firstT);
  check(iAdx >= 0, 'EMA overlay is aligned on the ADX line dates');
}

// ── 4. legacy overlay (no sourceLine) keeps +DI, chip offers the fix ──
phase = 'legacy';
// Simulate a workspace saved before sourceLine existed: serialize the live
// workspace (window.__ws), strip sourceLine, and load it through the app's own
// parked-load path (lib/workspaceIO PENDING_LOAD_KEY → reload).
const stripped = await page.evaluate(async () => {
  const state = { tabs: await window.__ws.serializeAll() }; // WorkspaceManager shape
  const json = JSON.stringify(state);
  const n = (json.match(/"sourceLine"/g) || []).length;
  const legacy = JSON.parse(json.replace(/,"sourceLine":"[^"]*"/g, ''));
  sessionStorage.setItem('reit-viz:pending-workspace-load', JSON.stringify({ name: 'ind-on-ind probe', state: legacy }));
  return n;
});
log('legacy: stripped', stripped, 'sourceLine field(s) from the serialized workspace');
if (stripped > 0) {
  await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
  await waitUntil(chartReady, 90000, 'charts data after reload');
  await tryWait(async () => (await seriesByTitle(/^RSI14 on /)).length > 0, 30000, 'ovl rsi after reload');
  await settle(1500);
  log('legacy diag:', JSON.stringify(await page.evaluate(async () => {
    const s = await window.__ws?.serializeAll?.();
    const j = JSON.stringify(s ?? {});
    return { pending: sessionStorage.getItem('reit-viz:pending-workspace-load')?.length ?? 0, ovl: (j.match(/indicatorOverlays/g) || []).length, srcLine: (j.match(/sourceLine/g) || []).length, hash: location.hash, sub: [...document.querySelectorAll('[data-testid^="sub-indicator-"]')].length };
  })), 'titles:', (await allTitles()).join(' | '));
  ovl = (await seriesByTitle(/^RSI14 on /))[0];
  const plus2 = (await seriesByTitle(/^\+DI$/))[0];
  check(!!ovl && /· \+DI$/.test(ovl.title), 'legacy RSI overlay title says "· +DI"', ovl?.title || (await allTitles()).join(' | '));
  if (ovl && plus2) { const exp = await rsiOf(plus2.data, 14); check(lastDiff(ovl.data, exp) < 1e-6, 'legacy RSI overlay still == RSI of +DI (unchanged result)', `diff=${lastDiff(ovl.data, exp)}`); }
  if (!(await page.$('[data-testid^="ovl-line-fix-"]'))) { await click('toggle-indicators').catch(() => {}); await settle(1000); await openSection('Indicator Overlays', 'overlay-type-select'); }
  const fixIds = await page.$$eval('[data-testid^="ovl-line-fix-"]', (els) => els.map((e) => e.getAttribute('data-testid')));
  check(fixIds.length >= 1, 'legacy overlay chip shows the "use ADX" fix button', `${fixIds.length}`);
  if (fixIds.length) {
    const rsiFix = fixIds.find((t) => /-rsi-/.test(t)) || fixIds[0];
    await hoverPane(); await click(rsiFix); await settle(2000);
    const after = (await seriesByTitle(/^RSI14 on /))[0];
    const adx2 = (await seriesByTitle(/^ADX 14/))[0];
    check(!!after && /· ADX$/.test(after.title), 'after fix: title names the ADX line', after?.title || '');
    if (after && adx2) { const exp = await rsiOf(adx2.data, 14); check(lastDiff(after.data, exp) < 1e-6, 'after fix: RSI overlay == RSI of the ADX line', `diff=${lastDiff(after.data, exp)}`); }
    check(!(await has(rsiFix)), 'after fix: fix button gone for that overlay');
  }
} else check(false, 'found persisted overlay state in localStorage to simulate a legacy overlay');

// ── 5. single-line source (RSI) unaffected ──
phase = 'single';
await openSection('Oscillators', 'toggle-rsi');
await hoverPane(); await ensureOn('toggle-rsi'); await settle(1200);
await openSection('Indicator Overlays', 'overlay-type-select');
await pickRadix('overlay-type-select', /^ROC/i);
const rsiSrc = await pickRadix('overlay-source-select', /^RSI/i);
if (rsiSrc) {
  await hoverPane(); await click('add-overlay-btn'); await settle(2000);
  const roc = (await seriesByTitle(/^ROC\d+ on RSI/))[0];
  check(!!roc && !/·/.test(roc.title), 'ROC on RSI: no line suffix for a single-line source', roc?.title || (await allTitles()).join(' | '));
} else check(false, 'RSI selectable as an overlay source');

if (notFound.size) log('404s (info):', [...notFound].slice(0, 8).join(', '));
check(errs.length === 0, 'no page errors', errs.slice(0, 5).join(' || '));
log(`DONE ${nPass} pass / ${nFail} fail`);
await browser.close();
process.exit(nFail ? 1 : 0);
