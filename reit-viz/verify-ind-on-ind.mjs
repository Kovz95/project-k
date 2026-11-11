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
// A click that lands while a previous Radix popover is still closing doesn't
// open the next one — retry once.
const addOverlay = async () => {
  const before = await page.$$eval('[data-testid^="ovl-lookback-"], [data-testid="indicator-overlays-section"] span.rounded.bg-muted', (e) => e.length).catch(() => 0);
  for (let i = 0; i < 2; i++) {
    await settle(500); await hoverPane(); await click('add-overlay-btn'); await settle(2000);
    const after = await page.$$eval('[data-testid^="ovl-lookback-"], [data-testid="indicator-overlays-section"] span.rounded.bg-muted', (e) => e.length).catch(() => 0);
    if (after > before) return true;
  }
  return false;
};
const pickRadix = async (tid, re) => (await pickRadixOnce(tid, re)) ?? (await settle(600), await pickRadixOnce(tid, re));
const pickRadixOnce = async (tid, re) => {
  await click(tid); await settle(500);
  for (const o of await page.$$('[role="option"]')) {
    const txt = (await o.evaluate((e) => e.textContent || '')).trim();
    if (re.test(txt)) { await o.evaluate((e) => e.scrollIntoView({ block: 'center' })); await settle(150); const r = await o.boundingBox(); if (r) { await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(400); return txt; } }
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
// RSI of a series: the app's own engine via in-page module import under the
// dev server; on prod (bundled, no /src) a verbatim copy of computeRSI.
function rsiLocal(data, period) {
  if (data.length < period + 1) return [];
  const out = []; let g = 0, l = 0;
  for (let i = 1; i <= period; i++) { const c = data[i].value - data[i - 1].value; if (c > 0) g += c; else l += Math.abs(c); }
  g /= period; l /= period;
  out.push({ time: data[period].time, value: l === 0 ? 100 : 100 - 100 / (1 + g / l) });
  for (let i = period + 1; i < data.length; i++) {
    const c = data[i].value - data[i - 1].value;
    g = (g * (period - 1) + (c > 0 ? c : 0)) / period; l = (l * (period - 1) + (c < 0 ? -c : 0)) / period;
    out.push({ time: data[i].time, value: l === 0 ? 100 : 100 - 100 / (1 + g / l) });
  }
  return out;
}
const rsiOf = async (data, period) => {
  try {
    return await page.evaluate(async (d, n) => (await import('/src/lib/indicators.ts')).computeRSI(d, n), data, period);
  } catch { return rsiLocal(data, period); }
};
const lastDiff = (a, b) => (a.length && b.length ? Math.abs(a[a.length - 1].value - b[b.length - 1].value) : NaN);

// ── boot ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts data');
await click('toggle-indicators'); await settle(1200);

// ── 1. ADX pane ──
// Series titles are what this probe reads — force the toolbar Labels toggle
// to "on" (prod can default to hover/off, which blanks every title).
const ensureLabelsOn = async () => {
  for (let i = 0; i < 3; i++) {
    const m = await page.$eval(sel('toggle-axis-labels'), (e) => e.getAttribute('data-mode')).catch(() => 'on');
    if (m === 'on') return true;
    await page.click(sel('toggle-axis-labels')); await settle(700);
  }
  return false;
};
check(await ensureLabelsOn(), 'toolbar Labels forced on (titles readable)');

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
await addOverlay();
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
} else check(false, 'ADX/+DI/overlay series found', (await allTitles()).join(' | ') + ' · diag ' + JSON.stringify(await page.evaluate(() => {
  const s = window.__subCharts; if (!s) return 'no __subCharts';
  return [...s].map((c) => { try { return c.panes().map((p) => p.getSeries().map((x) => { try { return `${x.seriesType()}:${x.options().title}:${x.data().length}`; } catch (e) { return 'err ' + e.message; } })); } catch (e) { return 'chart err ' + e.message; } });
})).slice(0, 600));
const chipLine = await page.$$eval('[data-testid^="ovl-line-"]', (els) => els.filter((e) => !e.getAttribute('data-testid').startsWith('ovl-line-fix-')).map((e) => e.textContent.trim()));
check(chipLine.some((t) => /ADX$/.test(t)), 'overlay chip shows "· ADX"', chipLine.join(','));
check(!(await page.$('[data-testid^="ovl-line-fix-"]')), 'no legacy fix button on a new overlay');

// ── 3. in-pane overlay (EMA) on ADX uses the ADX line too ──
phase = 'in-pane';
await pickRadix('overlay-type-select', /^EMA$/);
await pickRadix('overlay-source-select', /ADX/i);
await addOverlay();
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
  await ensureLabelsOn();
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

// ── P1-a. "Apply indicator to this…" header button opens the form preset ──
phase = 'p1-apply';
{
  // Close the panel first so the request is consumed on (re)mount.
  if (await has('overlay-type-select')) { await click('toggle-indicators').catch(() => {}); await settle(800); }
  const applyBtn = await page.evaluate(() => [...document.querySelectorAll('[data-testid$="-apply"]')].map((e) => e.getAttribute('data-testid')).find((t) => /^sub-indicator-adx/.test(t)) || null);
  check(!!applyBtn, 'ADX sub-pane header has an "Apply indicator" button', applyBtn || 'none');
  const ovlApply = await page.evaluate(() => [...document.querySelectorAll('[data-testid$="-apply"]')].some((e) => /^sub-indicator-ovl:/.test(e.getAttribute('data-testid'))));
  check(!ovlApply, 'overlay (ovl:) panes have no Apply button (no chaining yet)');
  if (applyBtn) {
    await page.click(sel(applyBtn)); await settle(1500);
    const srcTxt = await page.$eval(sel('overlay-source-select'), (e) => e.textContent.trim()).catch(() => '');
    check(/ADX/.test(srcTxt), 'form opens with ADX preselected as the source', srcTxt);
    const lineTxt = await page.$eval(sel('overlay-line-select'), (e) => e.textContent.trim()).catch(() => '');
    check(/ADX \(main\)/.test(lineTxt), 'Line dropdown shows, defaulting to "ADX (main)"', lineTxt || 'no overlay-line-select');
    const inView = await page.$eval(sel('indicator-overlays-section'), (e) => { const r = e.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }).catch(() => false);
    check(inView, 'Indicator Overlays section scrolled into view');
  }
}

// ── P1-b. pick the +DI line explicitly ──
phase = 'p1-line';
{
  const picked = await pickRadix('overlay-line-select', /\+DI/);
  check(!!picked, 'Line dropdown lists +DI', picked || '');
  const tp = await pickRadix('overlay-type-select', /^RSI/i); const tTxt = await page.$eval(sel('overlay-type-select'), (e) => e.textContent.trim()).catch(() => '?'); log('p1 type pick ->', tp, '| trigger:', tTxt);
  await addOverlay();
  const pl = (await seriesByTitle(/^RSI14 on .*· \+DI$/))[0];
  const plusS = (await seriesByTitle(/^\+DI$/))[0];
  check(!!pl, 'new RSI overlay on the +DI line renders, titled "· +DI"', (await allTitles()).filter((t) => /^RSI14 on/.test(t)).join(' | '));
  if (pl && plusS) { const exp = await rsiOf(plusS.data, 14); check(lastDiff(pl.data, exp) < 1e-6, 'it equals RSI(14) of +DI', `diff=${lastDiff(pl.data, exp)}`); }
}

// ── P1-c. change an existing overlay's line from its chip ──
phase = 'p1-chip';
{
  const chipIds = await page.$$eval('button[data-testid^="ovl-line-"]', (els) => els.filter((e) => !e.getAttribute('data-testid').startsWith('ovl-line-fix-')).map((e) => [e.getAttribute('data-testid'), e.textContent.trim()]));
  const plusChip = chipIds.find(([, t]) => /\+DI/.test(t));
  check(!!plusChip, 'the +DI overlay chip has an editable line control', JSON.stringify(chipIds));
  if (plusChip) {
    const got = await pickRadix(plusChip[0], /−DI/);
    await settle(1800);
    const mi = (await seriesByTitle(/^RSI14 on .*· −DI$/))[0];
    const minusS = (await seriesByTitle(/^-DI$/))[0];
    check(!!got && !!mi, 'chip switched the overlay to −DI (title "· −DI")', (await allTitles()).filter((t) => /^RSI14 on/.test(t)).join(' | '));
    if (mi && minusS) { const exp = await rsiOf(minusS.data, 14); check(lastDiff(mi.data, exp) < 1e-6, 'it now equals RSI(14) of −DI', `diff=${lastDiff(mi.data, exp)}`); }
  }
}

// ── 5. single-line source (RSI) unaffected ──
phase = 'single';
await openSection('Oscillators', 'toggle-rsi');
await hoverPane(); await ensureOn('toggle-rsi'); await settle(1200);
await openSection('Indicator Overlays', 'overlay-type-select');
await pickRadix('overlay-type-select', /^ROC/i);
const rsiSrc = await pickRadix('overlay-source-select', /^RSI/i);
check(!(await has('overlay-line-select')), 'no Line dropdown for a single-line source (RSI)');
if (rsiSrc) {
  await addOverlay();
  const roc = (await seriesByTitle(/^ROC\d+ on RSI/))[0];
  check(!!roc && !/·/.test(roc.title), 'ROC on RSI: no line suffix for a single-line source', roc?.title || (await allTitles()).join(' | '));
} else check(false, 'RSI selectable as an overlay source');

if (notFound.size) log('404s (info):', [...notFound].slice(0, 8).join(', '));
check(errs.length === 0, 'no page errors', errs.slice(0, 5).join(' || '));
log(`DONE ${nPass} pass / ${nFail} fail`);
await browser.close();
process.exit(nFail ? 1 : 0);
