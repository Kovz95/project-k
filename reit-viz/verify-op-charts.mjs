// Phase 1 (C-1..C-9) of docs/oscillators-pairs-verify-plan.md — Charts oscillator
// sub-panes: built-in RSI/MACD/Stoch/ROC/ATR/OBV, registry oscillator panes, per-instance
// frequency, presets, hide/reorder/maximize, indicator-on-indicator overlay pane, band
// hosts (Macro), clear-all. Read-only (network-level write block).
//   QOL_BASE=http://localhost:5199 node verify-op-charts.mjs   (default)
//   QOL_BASE=https://45.63.20.126  node verify-op-charts.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const TICKER = process.env.QOL_TICKER || 'UDR';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1100 });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 240)); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[op-charts]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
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
async function ensureOff(t) { const s = await switchState(t); if (s === 'checked' || s === 'true') { await page.click(sel(t)); await settle(900); } }
async function openSection(title, probeTid) {
  if (probeTid && (await has(probeTid))) return;
  const hs = await page.$$(`xpath/.//span[normalize-space(text())="${title}"]`);
  if (hs.length) { await hs[0].click(); await settle(600); }
}
const hoverPane = async () => { try { const b = await page.evaluate(() => { const el = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))); const r = el.getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.45 }; }); await page.mouse.move(b.x, b.y); await settle(300); } catch {} };
const chartReady = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} } return false; });
// Sub-pane DOM ids (base keys only, suffix buttons filtered), in DOM order.
const subDom = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="sub-indicator-"]')].map((e) => e.getAttribute('data-testid')).filter((t) => !/-(transform-[a-z]+|resize|up|down|maximize|hide|close|readout)$/.test(t)));
const subVisible = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="sub-indicator-"]')].filter((e) => !/-(transform-[a-z]+|resize|up|down|maximize|hide|close|readout)$/.test(e.getAttribute('data-testid'))).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 20; }).map((e) => e.getAttribute('data-testid')));
// Series inventory of every sub-chart (window.__subCharts = Set<IChartApi>).
const subSeries = () => page.evaluate(() => {
  const out = []; const set = window.__subCharts; if (!set) return out;
  for (const c of set) { const s = []; try { for (const p of c.panes()) for (const x of p.getSeries()) { let o; try { o = x.options(); } catch { continue; } let n = 0; try { n = x.data().length; } catch {} s.push({ type: x.seriesType(), title: o.title || '', n, color: o.color || '', style: o.lineStyle }); } } catch {} out.push(s); }
  return out;
});
const findSub = (inv, re) => inv.find((s) => s.some((x) => re.test(x.title)));
const paneId = async (key) => (await subDom()).find((t) => t === `sub-indicator-${key}` || t.startsWith(`sub-indicator-${key}#`)) || null;
const sig = (s) => JSON.stringify(s.map((x) => `${x.type}|${x.title}|${x.n}`));
const newChart = (before, after) => { const b = new Set(before.map(sig)); return after.find((s) => !b.has(sig(s))) || null; };
const refCount = (s) => s.filter((x) => x.type === 'Line' && x.n === 2).length;
const dataSeries = (s) => s.filter((x) => x.n > 20);
const inkOf = (tid) => page.evaluate((t) => { const el = document.querySelector(`[data-testid="${t}"]`); if (!el) return -1; let n = 0; for (const c of el.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} } return n; }, tid);
const pageInk = () => page.evaluate(() => { let n = 0; for (const c of document.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} } return n; });
const search = async (q) => { await setControl('indicator-search', q).catch(() => {}); await settle(500); };

// ── boot ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts data');
log('charts ready', await page.$eval(sel('current-ticker'), (e) => e.innerText.trim()).catch(() => '?'), 'sub-panes at boot', (await subDom()).join(',') || 'none');
await click('toggle-indicators'); await settle(1200);
// clean slate
await openSection('Oscillators', 'toggle-rsi');
for (const k of ['rsi', 'macd', 'stochastic', 'roc']) await ensureOff(`toggle-${k}`);
await openSection('Volatility', 'toggle-atr'); await ensureOff('toggle-atr');
await openSection('Volume', 'toggle-obv'); await ensureOff('toggle-obv');
await settle(600);
const base = await subDom();
check(base.length === 0, 'baseline: no sub-panes after clean slate', base.join(','));

// ── C-1 built-in panes with reference lines ──
phase = 'C-1';
const builtins = [
  { key: 'rsi', section: 'Oscillators', title: /^RSI 14/, refs: 2 },
  { key: 'macd', section: 'Oscillators', title: /MACD|Signal/i, refs: 1 },
  { key: 'stochastic', section: 'Oscillators', title: /%K|%D|Stoch/i, refs: 2 },
  { key: 'roc', section: 'Oscillators', title: /^ROC/, refs: 1 },
  { key: 'atr', section: 'Volatility', title: /^ATR/, refs: 0 },
  { key: 'obv', section: 'Volume', title: /^OBV/, refs: 0 },
];
for (const b of builtins) {
  await openSection(b.section, `toggle-${b.key}`);
  const invBefore = await subSeries();
  await hoverPane(); await ensureOn(`toggle-${b.key}`);
  const appeared = await tryWait(async () => !!(await paneId(b.key)), 15000, `${b.key} pane`);
  await settle(800);
  const inv = await subSeries();
  const s = newChart(invBefore, inv) || findSub(inv, b.title);
  const ink = await inkOf(await paneId(b.key));
  check(appeared && !!s && dataSeries(s).length >= 1, `C-1 ${b.key}: sub-pane mounted with a data series`, s ? s.map((x) => `${x.title}(${x.n})`).join('|') : `charts=${inv.length}`);
  check(!!s && refCount(s) >= b.refs, `C-1 ${b.key}: ≥${b.refs} reference line(s)`, s ? `refs=${refCount(s)}` : '');
  check(ink > 500, `C-1 ${b.key}: pane canvas has ink`, `${ink}`);
}
check((await subDom()).length === 6, 'C-1 six built-in sub-panes present', (await subDom()).join(','));
for (const b of builtins) if (b.key !== 'rsi' && b.key !== 'roc') { await openSection(b.section, `toggle-${b.key}`); await ensureOff(`toggle-${b.key}`); }
await settle(600);

// ── C-3 second RSI instance at weekly ──
phase = 'C-3';
await openSection('Oscillators', 'toggle-rsi');
if (await has('inst-add-rsi')) {
  await hoverPane(); await click('inst-add-rsi'); await page.waitForSelector(sel('inst-param-rsi-1-period'), { timeout: 8000 }).catch(() => {});
  await setControl('inst-freq-rsi-1', 'weekly').catch(() => {}); await settle(1800);
  const dom = await subDom(); const inv = await subSeries();
  const wk = findSub(inv, /^RSI 14W/);
  check(dom.filter((t) => t.startsWith('sub-indicator-rsi')).length === 2, 'C-3 second RSI instance gets its own pane', dom.join(','));
  check(!!wk, 'C-3 weekly instance series titled "RSI 14W"', inv.flat().filter((x) => /^RSI/.test(x.title)).map((x) => `${x.title}(${x.n})`).join('|'));
  if (wk) { const d = wk.find((x) => /^RSI 14W/.test(x.title)); const daily = inv.flat().find((x) => /^RSI 14$/.test(x.title)); check(!!daily && !!d && d.n < daily.n, 'C-3 weekly RSI has fewer points than daily', `${d?.n} < ${daily?.n}`); }
  // C-4 preset on instance 0
  phase = 'C-4';
  if (await has('inst-preset-rsi-7')) {
    const nBefore = (await subDom()).filter((t) => t.startsWith('sub-indicator-rsi')).length;
    await click('inst-preset-rsi-7'); await settle(1500);
    const inv2 = await subSeries(); const nAfter = (await subDom()).filter((t) => t.startsWith('sub-indicator-rsi')).length;
    const v0 = await page.$eval(sel('inst-param-rsi-0-period'), (el) => el.value).catch(() => '?');
    check(!!inv2.flat().find((x) => /^RSI 7/.test(x.title)) && (v0 === '7' || nAfter === nBefore + 1), 'C-4 preset 7 yields an RSI 7 series (sets the period or adds an instance)', `inst0=${v0} panes ${nBefore}->${nAfter}`);
  } else check(false, 'C-4 inst-preset-rsi-7 present');
  for (let i = 5; i >= 1; i--) { if (await has(`inst-remove-rsi-${i}`)) { await click(`inst-remove-rsi-${i}`); await settle(700); } }
  check((await subDom()).filter((t) => t.startsWith('sub-indicator-rsi')).length === 1, 'C-3 removing the extra instances drops their panes', (await subDom()).join(','));
} else check(false, 'C-3 inst-add-rsi present');

// ── C-5 hide / reorder / maximize ──
phase = 'C-5';
{
  let dom = await subDom(); const rsiId = await paneId('rsi'), rocId = await paneId('roc');
  check(!!rsiId && !!rocId, 'C-5 rsi + roc panes present for ordering', dom.join(','));
  const before = dom.slice();
  if (rsiId && rocId && dom.indexOf(rocId) > dom.indexOf(rsiId) && (await has(`${rocId}-up`))) { await click(`${rocId}-up`); await settle(1000); dom = await subDom(); check(dom.indexOf(rocId) < dom.indexOf(rsiId), 'C-5 reorder: ROC moves above RSI', `${before.join(',')} -> ${dom.join(',')}`); await click(`${rocId}-down`).catch(() => {}); await settle(800); }
  else check(false, 'C-5 reorder arrows present', dom.join(','));
  if (rsiId && (await has(`${rsiId}-maximize`))) {
    await click(`${rsiId}-maximize`); await settle(1200);
    const vis = await subVisible();
    check(vis.length === 1 && vis[0] === rsiId, 'C-5 maximize leaves only the RSI pane visible', vis.join(','));
    await click(`${rsiId}-maximize`).catch(() => {}); await settle(1000);
    check((await subVisible()).length >= 2, 'C-5 maximize again restores the other panes');
  } else check(false, 'C-5 maximize button present');
  if (rocId && (await has(`${rocId}-hide`))) {
    await click(`${rocId}-hide`); await settle(1000);
    const after = await subDom();
    check(!after.includes(rocId), 'C-5 hide removes the ROC pane from the DOM', after.join(','));
    // hidden panes are re-shown from the Current Layout chip menu (layout-menu-<paneId>-<subKey>) → chip-hide toggles
    if (!(await page.$('[data-testid^="layout-menu-"]'))) { await click('section-layout').catch(() => {}); await settle(700); }
    const menuIds = await page.$$eval('[data-testid^="layout-menu-"]', (els) => els.map((e) => e.getAttribute('data-testid')));
    const rocMenu = menuIds.find((t) => /roc/i.test(t));
    if (rocMenu) { await click(rocMenu); await settle(500); if (await has('chip-hide')) { await click('chip-hide'); await settle(1200); } else await page.keyboard.press('Escape'); }
    check(!!(await paneId('roc')), 'C-5 chip menu re-shows the hidden pane', `menu=${rocMenu || 'none of ' + menuIds.join(',')} panes=${(await subDom()).join(',')}`);
  } else check(false, 'C-5 hide button present');
}

// ── C-2 registry oscillator panes ──
phase = 'C-2';
const registry = [
  { id: 'cci', q: 'CCI', title: /CCI/i, refs: 2 },
  { id: 'williamsr', q: 'Williams', title: /Williams|%R/i, refs: 2 },
  { id: 'slowstoch', q: 'Slow Stoch', title: /Slow|%K|%D/i, refs: 2 },
  { id: 'madist', q: 'from MA', title: /MA|dist/i, refs: 1 },
  { id: 'demarker', q: 'DeMarker', title: /DeMark/i, refs: 2 },
  { id: 'tdrei', q: 'REI', title: /REI/i, refs: 2 },
  { id: 'ttmsqueeze', q: 'TTM', title: /TTM|Squeeze/i, refs: 0 },
];
for (const r of registry) {
  await search(r.q);
  if (!(await has(`toggle-${r.id}`))) { check(false, `C-2 ${r.id}: toggle-${r.id} found via search`); continue; }
  const before = (await subDom()).length; const invB = await subSeries();
  await hoverPane(); await ensureOn(`toggle-${r.id}`);
  const appeared = await tryWait(async () => (await subDom()).some((t) => t.startsWith(`sub-indicator-${r.id}`)), 15000, `${r.id} pane`);
  await settle(900);
  const dom = await subDom(); const key = dom.find((t) => t.startsWith(`sub-indicator-${r.id}`));
  const inv = await subSeries(); const s = newChart(invB, inv) || findSub(inv, r.title);
  const ink = key ? await inkOf(key) : -1;
  check(appeared && dom.length === before + 1, `C-2 ${r.id}: adds exactly one sub-pane`, `${before} → ${dom.length} (${key})`);
  check(!!s && (dataSeries(s).length >= 1 || s.some((x) => x.type === 'Histogram')) && refCount(s) >= r.refs && ink > 300, `C-2 ${r.id}: data series + ≥${r.refs} ref lines + ink`, s ? `${s.map((x) => `${x.type}:${x.title}(${x.n})`).join('|')} ink=${ink}` : `no chart matched ${r.title}`);
  await ensureOff(`toggle-${r.id}`); await settle(600);
}
await search('');

// ── C-6 indicator-on-indicator overlay pane (ovl:) ──
phase = 'C-6';
await openSection('Indicator Overlays', 'overlay-type-select');
if ((await has('overlay-type-select')) && (await has('overlay-source-select'))) {
  const dbg = await page.evaluate(() => { const el = document.querySelector('[data-testid="overlay-source-select"]'); const t = document.querySelector('[data-testid="overlay-type-select"]'); return { srcTag: el && el.tagName, srcHtml: ((el && el.outerHTML) || '').slice(0, 300), typeTag: t && t.tagName, typeOpts: [...((t && t.querySelectorAll('option')) || [])].map((o) => o.value).join(',') }; });
  log('C-6 overlay controls:', JSON.stringify(dbg));
  // Radix Select: click the trigger, then a real mouse click on the [role=option] bounding box.
  const pickRadix = async (tid, re) => {
    await click(tid); await settle(500);
    const opts = await page.$$('[role="option"]');
    for (const o of opts) { const txt = (await o.evaluate((e) => e.textContent || '')).trim(); if (re.test(txt)) { const r = await o.boundingBox(); if (r) { await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(400); return txt; } } }
    await page.keyboard.press('Escape'); return null;
  };
  const isRadix = dbg.srcTag === 'BUTTON';
  let picked = null;
  if (isRadix) { await pickRadix('overlay-type-select', /^RSI/i); picked = await pickRadix('overlay-source-select', /ROC|RSI/i); }
  else {
    const srcs = await page.$$eval(sel('overlay-source-select') + ' option', (els) => els.map((o) => [o.value, o.textContent]));
    const src = srcs.find(([v]) => /roc|rsi/i.test(v)) || srcs.find(([v]) => v);
    if (src) { await setControl('overlay-type-select', 'rsi'); await setControl('overlay-source-select', src[0]); picked = src[0]; }
  }
  if (picked) {
    const before = (await subDom()).length;
    await hoverPane(); await click('add-overlay-btn'); await settle(1800);
    const dom = await subDom();
    check(dom.some((t) => t.startsWith('sub-indicator-ovl:')) && dom.length === before + 1, 'C-6 RSI-on-indicator overlay renders as its own ovl: pane', `source=${picked} panes=${dom.join(',')}`);
  } else check(false, 'C-6 an overlay source is available', JSON.stringify(dbg).slice(0, 200));
} else check(false, 'C-6 Indicator Overlays controls present');

// ── C-9 clear-all ──
phase = 'C-9';
if (!(await has('clear-all'))) { await click('section-layout').catch(() => {}); await settle(600); }
if (await has('clear-all')) { await hoverPane(); await click('clear-all'); await settle(2500); await waitUntil(chartReady, 60000, 'after clear-all'); check((await subDom()).length === 0, 'C-9 clear-all removes every sub-pane', (await subDom()).join(',')); }
else check(false, 'C-9 clear-all present');

// ── C-7 band hosts: Macro ──
phase = 'C-7';
await page.goto(`${BASE}/#/macro`, { waitUntil: 'networkidle2', timeout: 90000 });
await settle(3000); await tryWait(async () => (await pageInk()) > 2000, 60000, 'macro ink');
if (await has('toggle-indicators')) {
  await click('toggle-indicators'); await settle(1200);
  const res = {};
  for (const [k, section] of [['rsi', 'Oscillators'], ['macd', 'Oscillators'], ['stochastic', 'Oscillators'], ['roc', 'Oscillators']]) {
    await openSection(section, `toggle-${k}`);
    await ensureOff(`toggle-${k}`); const b = await pageInk();
    await ensureOn(`toggle-${k}`); await settle(1500); const a = await pageInk();
    await ensureOff(`toggle-${k}`);
    res[k] = `${b}→${a}`;
    check(a > b * 1.01, `C-7 Macro band host: ${k} band adds ink`, `${b} → ${a}`);
  }
} else check(false, 'C-7 Macro toggle-indicators present');

// ── C-8 ──
check(errs.length === 0, 'C-8 no page/console errors', errs.slice(0, 4).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
