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
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource|Failed to load module script/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 240)); });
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
    if (re.test(txt)) {
      await o.evaluate((e) => e.scrollIntoView({ block: 'center' })); await settle(250);
      const r = await o.boundingBox();
      if (!r) continue;
      // The list can still be scrolling — make sure the point is ON this option.
      const onIt = await o.evaluate((e, x, y) => e.contains(document.elementFromPoint(x, y)), r.x + r.width / 2, r.y + r.height / 2);
      if (!onIt) { await page.keyboard.press('Escape'); await settle(300); return null; }
      await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(400);
      // Confirm the trigger now shows the choice.
      const now = await page.$eval(sel(tid), (e) => e.textContent.trim()).catch(() => '');
      return re.test(now.replace(/^·\s*/, '')) || re.test(now) ? txt : null;
    }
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
  check(ovlApply, 'overlay (ovl:) panes also get an Apply button (chaining, P4)');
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

// Series types of the sub-chart holding a series whose title matches.
const chartTypesWith = (re) => page.evaluate((src) => {
  const rx = new RegExp(src);
  for (const c of window.__subCharts ?? []) {
    const ss = []; for (const p of c.panes()) for (const x of p.getSeries()) { let t = ''; try { t = x.options().title || ''; } catch {} ss.push({ type: x.seriesType(), title: t, n: x.data().length }); }
    if (ss.some((s) => rx.test(s.title))) return ss;
  }
  return null;
}, re.source);
// harsiCompute via in-page module import (dev server only; prod is bundled).
const harsiOf = (closes, highs, lows, params) => page.evaluate(async (c, h, l, p) => {
  const [hm, rm] = await Promise.all([import('/src/lib/harsi.ts'), import('/src/lib/indicatorRegistry.ts')]);
  return hm.harsiCompute(c, h, l, rm.harsiOptsFromParams(p)).rsi;
}, closes, highs, lows, params).catch(() => null);
const HARSI_P = { rsiLength: 14, candleSmoothing: 1, rsiSmoothed: 1, stochLength: 14, smoothK: 3, smoothD: 3, stochFit: 80, ob: 20 };

// ── P2. HARSI as a Charts indicator ──
phase = 'p2-harsi';
await search('HARSI');
check(await has('toggle-harsi'), 'HARSI toggle found via indicator search');
if (await has('toggle-harsi')) {
  await hoverPane(); await ensureOn('toggle-harsi');
  check(await tryWait(async () => (await subDom()).some((t) => /^sub-indicator-harsi(#|$)/.test(t)), 15000, 'harsi pane'), 'HARSI sub-pane mounted', (await subDom()).join(','));
  await settle(1200);
  const types = await chartTypesWith(/^HARSI 14$/);
  check(!!types, 'HARSI pane has the "HARSI 14" RSI line', (await allTitles()).filter((t) => /HARSI|%K|%D/.test(t)).join(' | '));
  if (types) {
    check(types.some((s) => s.type === 'Candlestick' && s.n > 100), 'HARSI pane draws Heikin-Ashi candles', types.map((s) => `${s.type}:${s.title}(${s.n})`).join(' | '));
    check(['%K', '%D'].every((t) => types.some((s) => s.title === t)), 'HARSI pane draws %K and %D');
    check(types.filter((s) => s.type === 'Line' && s.n === 2).length >= 3, 'HARSI pane has 0 / ±20 reference lines');
  }
  // Parity with lib/harsi on the pane's OHLC (main candlestick series).
  const ohlc = await page.evaluate(() => { for (const [, c] of window.__chartsPanes ?? []) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.seriesType() === 'Candlestick' && s.data().length > 100) return s.data().map((d) => ({ time: d.time, o: d.open, h: d.high, l: d.low, c: d.close })); } catch {} } return null; });
  const line = (await seriesByTitle(/^HARSI 14$/))[0];
  if (ohlc && line) {
    const exp = await harsiOf(ohlc.map((b) => b.c), ohlc.map((b) => b.h), ohlc.map((b) => b.l), HARSI_P);
    if (exp) {
      const lastExp = [...exp].reverse().find((v) => v !== null);
      const d = Math.abs(line.data.at(-1).value - lastExp);
      check(d < 1e-6, 'HARSI line == lib/harsi harsiCompute().rsi (optimizer/screens engine)', `chart=${line.data.at(-1).value.toFixed(4)} engine=${lastExp?.toFixed(4)}`);
    } else log('INFO: HARSI engine parity skipped (no /src modules on a bundled build)');
  } else log('INFO: HARSI parity skipped — no candlestick main series', !!ohlc, !!line);
}
await search('');

// ── P3. any registry indicator as an overlay target ──
phase = 'p3-reg';
await openSection('Indicator Overlays', 'overlay-type-select');
{
  // HARSI on the ADX line → own pane, tagged "(1-line input)".
  const tp = await pickRadix('overlay-type-select', /^HARSI \(Heikin-Ashi RSI\)/);
  check(!!tp && /1-line input/.test(tp), 'type list offers HARSI, tagged "(1-line input)"', tp || '');
  check(await has('overlay-reg-params'), 'registry target shows its params editor');
  check(await has('overlay-reg-param-rsiLength'), 'HARSI params editor has RSI length');
  await pickRadix('overlay-source-select', /ADX/i);
  check(await addOverlay(), 'HARSI-on-ADX overlay added');
  await tryWait(async () => (await seriesByTitle(/^HARSI 14 on ADX/)).length > 0, 15000, 'harsi on adx');
  const ho = (await seriesByTitle(/^HARSI 14 on ADX/))[0];
  check(!!ho && /HARSI 14 on ADX \/ DMI · ADX \(1-line input\)$/.test(ho.title), 'HARSI-on-ADX pane title names line + tag', ho?.title || (await allTitles()).filter((t) => /on ADX/.test(t)).join(' | '));
  const hoTypes = await chartTypesWith(/^HARSI 14 on ADX/);
  check(!!hoTypes && hoTypes.some((s) => s.type === 'Candlestick' && s.n > 100), 'HARSI-on-ADX draws HA candles', hoTypes ? hoTypes.map((s) => `${s.type}(${s.n})`).join(',') : '');
  const adx3 = (await seriesByTitle(/^ADX 14$/))[0];
  if (ho && adx3) {
    const v = adx3.data.map((d) => d.value);
    const exp = await harsiOf(v, v, v, HARSI_P);
    if (exp) {
      const lastExp = [...exp].reverse().find((x) => x !== null);
      check(Math.abs(ho.data.at(-1).value - lastExp) < 1e-6, 'HARSI-on-ADX == harsiCompute(ADX, ADX, ADX).rsi', `chart=${ho.data.at(-1).value.toFixed(4)} engine=${lastExp?.toFixed(4)}`);
    } else log('INFO: HARSI-on-ADX parity skipped (bundled build)');
  }

  // CCI (OHLC indicator) on ADX with an edited param → title uses the param.
  await pickRadix('overlay-type-select', /^CCI \(1-line input\)/);
  await setControl('overlay-reg-param-period', 10); await settle(400);
  await pickRadix('overlay-source-select', /ADX/i);
  check(await addOverlay(), 'CCI-on-ADX overlay added');
  await settle(1500);
  const cci = (await seriesByTitle(/^CCI 10 on ADX/))[0];
  check(!!cci, 'CCI-on-ADX uses the edited period (title "CCI 10 on …")', (await allTitles()).filter((t) => /^CCI/.test(t)).join(' | '));

  // Close-only indicator: no tag.
  const er = await pickRadix('overlay-type-select', /^Efficiency Ratio/);
  check(!!er && !/1-line input/.test(er), 'close-only targets carry no "(1-line input)" tag', er || '');
  await pickRadix('overlay-source-select', /ADX/i);
  await addOverlay(); await settle(1500);
  const erS = (await seriesByTitle(/^ER 20 on ADX/))[0];
  check(!!erS && !/1-line input/.test(erS.title), 'Efficiency Ratio on ADX renders, untagged', erS?.title || (await allTitles()).filter((t) => /^ER/.test(t)).join(' | '));

  // Chip shows the registry label.
  const regChips = await page.$$eval('[data-testid^="ovl-chip-reg-"]', (els) => els.map((e) => e.textContent.trim()));
  check(regChips.some((t) => /^HARSI/.test(t)) && regChips.some((t) => /^CCI 10/.test(t)), 'overlay chips show registry labels', regChips.join(' | '));
}

// ── P4. chaining: RSI on a Z-score of ADX, depth cap, cascade remove ──
phase = 'p4-chain';
{
  const chipIdsNow = () => page.$$eval('[data-testid^="ovl-lookback-"]', (els) => els.map((e) => e.getAttribute('data-testid').slice('ovl-lookback-'.length)));
  // Level 1: Z 63 on ADX.
  await pickRadix('overlay-type-select', /^Z-Score \(own pane\)/);
  await setControl('overlay-custom-period', 63); await settle(300);
  await pickRadix('overlay-source-select', /^ADX/);
  check(await addOverlay(), 'P4 level 1: Z 63 on ADX added');
  await tryWait(async () => (await seriesByTitle(/^Z 63 on ADX \/ DMI · ADX$/)).length > 0, 15000, 'z on adx');
  const z = (await seriesByTitle(/^Z 63 on ADX \/ DMI · ADX$/))[0];
  check(!!z, 'P4 level 1 pane renders', (await allTitles()).filter((t) => /^Z /.test(t)).join(' | '));

  // Level 2: RSI on that Z pane.
  await pickRadix('overlay-type-select', /^RSI/);
  await setControl('overlay-custom-period', 14); await settle(300);
  const src2 = await pickRadix('overlay-source-select', /^↳ Z 63 on ADX/);
  check(!!src2, 'P4 source list offers the Z overlay pane ("↳ Z 63 on ADX …")', src2 || '');
  check(await addOverlay(), 'P4 level 2: RSI on the Z pane added');
  await tryWait(async () => (await seriesByTitle(/^RSI14 on Z 63 on ADX/)).length > 0, 15000, 'rsi on z');
  const r2 = (await seriesByTitle(/^RSI14 on Z 63 on ADX \/ DMI · ADX$/))[0];
  check(!!r2, 'P4 level 2 title chains: "RSI14 on Z 63 on ADX / DMI · ADX"', (await allTitles()).filter((t) => /on Z 63/.test(t)).join(' | '));
  if (r2 && z) { const exp = await rsiOf(z.data, 14); check(lastDiff(r2.data, exp) < 1e-6, 'P4 level 2 == RSI(14) of the Z-score line', `diff=${lastDiff(r2.data, exp)}`); }

  // Level 3: ROC on the RSI-on-Z pane (allowed: source depth 2 < 3).
  await pickRadix('overlay-type-select', /^ROC/);
  const src3 = await pickRadix('overlay-source-select', /^↳ RSI14 on Z 63/);
  check(!!src3, 'P4 depth-2 pane offered as a source', src3 || '');
  check(await addOverlay(), 'P4 level 3: ROC on RSI on Z added');
  await tryWait(async () => (await seriesByTitle(/^ROC14 on RSI14 on Z 63/)).length > 0, 15000, 'roc on rsi on z');
  check((await seriesByTitle(/^ROC14 on RSI14 on Z 63 on ADX/)).length > 0, 'P4 level 3 pane renders', (await allTitles()).filter((t) => /^ROC14 on RSI14/.test(t)).join(' | '));

  // Depth cap: the level-3 pane is NOT offered as a source; no Apply button on it.
  await click('overlay-source-select'); await settle(500);
  const srcOpts = await page.$$eval('[role="option"]', (els) => els.map((e) => e.textContent.trim()));
  await page.keyboard.press('Escape'); await settle(300);
  check(!srcOpts.some((t) => /^↳ ROC14 on RSI14/.test(t)), 'P4 depth cap: level-3 pane not offered as a source', srcOpts.filter((t) => t.startsWith('↳')).join(' | '));
  const applyIds = await page.evaluate(() => [...document.querySelectorAll('[data-testid$="-apply"]')].map((e) => e.getAttribute('data-testid')));
  const ovlApply = applyIds.filter((t) => t.startsWith('sub-indicator-ovl:'));
  check(ovlApply.length >= 1, 'P4 overlay panes below the cap have an Apply button', `${ovlApply.length}`);
  check(!ovlApply.some((t) => /roc-14/.test(t) && /rsi-14/.test(t) && /zscore/.test(t)), 'P4 the level-3 pane has no Apply button', ovlApply.join(','));

  // Chained source with several lines: HARSI-on-ADX pane → Line picker lists HARSI's lines.
  await pickRadix('overlay-type-select', /^Z-Score \(own pane\)/);
  const hsrc = await pickRadix('overlay-source-select', /^↳ HARSI \(Heikin-Ashi RSI\) on ADX/);
  if (hsrc) {
    await settle(400);
    const lt = await page.$eval(sel('overlay-line-select'), (e) => e.textContent.trim()).catch(() => '');
    check(/HARSI RSI \(main\)/.test(lt), 'P4 chained HARSI source: Line picker defaults to "HARSI RSI (main)"', lt || 'no line select');
    await pickRadix('overlay-line-select', /%K/);
    check(await addOverlay(), 'P4 Z on HARSI-on-ADX %K added');
    await tryWait(async () => (await seriesByTitle(/^Z 63 on HARSI .* · %K$/)).length > 0, 15000, 'z on harsi k');
    check((await seriesByTitle(/^Z 63 on HARSI .* · %K$/)).length > 0, 'P4 Z on the HARSI pane\'s %K line renders, titled "· %K"', (await allTitles()).filter((t) => /^Z 63 on HARSI/.test(t)).join(' | '));
  } else check(false, 'P4 HARSI-on-ADX pane offered as a source');

  // Cascade: removing the Z overlay removes RSI-on-Z and ROC-on-RSI-on-Z too.
  const before = await chipIdsNow();
  const zId = before.find((id) => /zscore-63/.test(id) && !/ovl:/.test(id) && /^adx/.test(id));
  if (zId) {
    const removeBtn = await page.evaluateHandle((id) => document.querySelector(`[data-testid="ovl-lookback-${id}"]`)?.parentElement?.querySelector('button:last-of-type'), zId);
    await hoverPane(); await removeBtn.asElement()?.click(); await settle(2000);
    const after = await chipIdsNow();
    const gone = before.filter((id) => !after.includes(id));
    check(gone.length === 3 && gone.every((id) => id === zId || id.includes(zId)), 'P4 removing Z also removes its 2 chained overlays', `removed ${gone.length}: ${gone.join(' , ')}`);
    check((await seriesByTitle(/on Z 63 on ADX/)).length === 0, 'P4 chained panes are gone from the chart');
  } else check(false, 'P4 found the Z-on-ADX chip to remove', before.join(' , '));
}

// ── Band hosts (Macro / Levels): lib/bandIndicators module probe ──
// Real LWC chart on a detached div, synthetic series. Covers the registry
// register self-recursion fix (ADX used to draw +DI only), sourceLine, and
// reg: overlays. Dev server only (needs /src modules).
phase = 'band';
{
  const r = await page.evaluate(async () => {
    try {
      const { renderBandIndicators } = await import('/src/lib/bandIndicators.ts');
      // Minimal fake IChartApi: series keep their options + data; any other
      // method is a no-op returning a chainable stub.
      const stub = () => new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : stub()), apply: () => stub() });
      const mkSeries = (opts) => {
        let d = []; let o = { ...opts };
        return new Proxy({}, { get: (_, k) => ({
          setData: (x) => { d = x; }, data: () => d, options: () => o,
          applyOptions: (x) => { o = { ...o, ...x }; }, seriesType: () => 'Line',
        })[k] ?? stub() });
      };
      const chart = new Proxy({}, { get: (_, k) => (k === 'addSeries' ? (_kind, opts) => mkSeries(opts) : k === 'remove' ? () => {} : stub()) });
      const div = { remove() {} };
      const data = []; let v = 100; const d0 = Date.UTC(2020, 0, 1);
      for (let i = 0; i < 500; i++) { v *= 1 + Math.sin(i / 9) * 0.01 + ((i * 7919) % 13 - 6) / 900; data.push({ time: new Date(d0 + i * 864e5).toISOString().slice(0, 10), value: v }); }
      const titles = [];
      renderBandIndicators(chart, data, {
        registry: { adx: { enabled: true } },
        indicatorOverlays: [
          { id: 'b1', source: 'adx', sourceLine: 'adx', type: 'rsi', period: 14 },
          { id: 'b2', source: 'adx', type: 'rsi', period: 14 },
          { id: 'b3', source: 'adx', sourceLine: 'adx', type: 'reg:harsi', period: 14 },
          { id: 'b4', source: 'adx', sourceLine: 'adx', type: 'zscore', period: 63 },
          { id: 'b5', source: 'ovl:b4', type: 'rsi', period: 14 },
        ],
      }, (s) => { try { const t = s.options().title; if (t) titles.push(t); } catch {} });
      chart.remove(); div.remove();
      return { titles };
    } catch (e) { return { err: String(e) }; }
  });
  if (r.err && /Failed to fetch dynamically imported module|import/.test(r.err)) log('INFO: band-host module probe skipped (bundled build)');
  else {
    const t = r.titles ?? [];
    check(['+DI', '-DI', 'ADX 14'].every((x) => t.includes(x)), 'band host: ADX draws all three lines (register self-recursion fixed)', t.join(' | ') || r.err);
    check(t.includes('RSI14 on ADX / DMI · ADX'), 'band host: RSI overlay with sourceLine uses the ADX line');
    check(t.includes('RSI14 on ADX / DMI · +DI'), 'band host: legacy overlay keeps the first line (+DI)');
    check(t.some((x) => /^HARSI 14 on ADX \/ DMI · ADX \(1-line input\)$/.test(x)), 'band host: reg:harsi overlay renders, tagged');
    check(t.includes('Z 63 on ADX / DMI · ADX'), 'band host: Z-score overlay now renders (was a no-op there)');
    check(t.includes('RSI14 on Z 63 on ADX / DMI · ADX'), 'band host: chained overlay (RSI on the Z band) renders');
  }
}

if (notFound.size) log('404s (info):', [...notFound].slice(0, 8).join(', '));
check(errs.length === 0, 'no page errors', errs.slice(0, 5).join(' || '));
log(`DONE ${nPass} pass / ${nFail} fail`);
await browser.close();
process.exit(nFail ? 1 : 0);
