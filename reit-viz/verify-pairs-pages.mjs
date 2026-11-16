// Phase 3 (R-1..R-13) of docs/oscillators-pairs-verify-plan.md — the PAIRS pages:
// /pairs, /pair-ratios, /pair-screener, /pair-optimizer, /pair-rank, Sentiment › Pair Gaps.
// Read-only against the backend: prefs/kv/workspaces/custom-charts/classification-overrides
// are blocked at the NETWORK level (no request interception — several pages spawn workers).
//   QOL_BASE=http://localhost:5199 node verify-pairs-pages.mjs                 (default)
//   ONLY=PAIRS,RATIOS,SCREENER,OPT,RANK,SENT node verify-pairs-pages.mjs       (subset)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const ONLY = (process.env.ONLY || 'PAIRS,RATIOS,SCREENER,OPT,RANK,SENT').split(',').map((s) => s.trim().toUpperCase());
const SHOT = process.env.QOL_SHOT || '';
const LEG_A = process.env.QOL_LEG_A || 'UDR';
const LEG_B = process.env.QOL_LEG_B || 'IRT';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[pairs-pages]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0, phase = 'boot';
const errs = [];
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + String(extra).slice(0, 300) : '')); };
const note = (msg) => log('NOTE: ' + msg);
async function waitUntil(fn, ms = 60000, label = 'condition', step = 500) {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(step); }
  throw new Error('timeout waiting for ' + label);
}
async function tryWait(fn, ms, label) { try { return await waitUntil(fn, ms, label); } catch { return false; } }

let page;
async function fresh(route, clearStorage = true) {
  if (page) { try { await settle(1200); await page.close(); } catch {} }
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).split('\n').slice(0, 3).join(' | ').slice(0, 400)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 300)); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  if (clearStorage) { await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} }); await page.reload({ waitUntil: 'networkidle2', timeout: 90000 }); }
  await settle(800);
  return page;
}
const has = async (t) => (await page.$(sel(t))) != null;
const click = async (t, ms = 20000) => { await page.waitForSelector(sel(t), { timeout: ms }); await page.click(sel(t)); };
const text = async (t) => page.$eval(sel(t), (el) => el.innerText).catch(() => '');
const count = (prefix) => page.$$eval(`[data-testid^="${prefix}"]`, (els) => els.length);
const bodyText = () => page.evaluate(() => document.body.innerText);
async function setControl(t, value) {
  await page.$eval(sel(t), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? el : el.querySelector('input,select,textarea');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function setCheckbox(t, on) {
  const cur = await page.$eval(sel(t), (el) => el.type === 'checkbox' ? el.checked : (el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'));
  if (cur !== on) { await page.click(sel(t)); await settle(250); }
}
async function clickButtonByText(re) {
  const handles = await page.$$('button');
  for (const h of handles) { const t = (await h.evaluate((e) => e.innerText)).trim(); if (re.test(t)) { await h.click(); return t; } }
  return null;
}
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
// Charts registered by usePairChartSync are exposed as window.<key> (Map or Set of IChartApi).
const pairChartSeries = (key) => page.evaluate((k) => {
  const reg = window[k]; if (!reg) return null;
  const charts = reg instanceof Map ? [...reg.values()] : reg instanceof Set ? [...reg] : Array.isArray(reg) ? reg : [];
  const out = [];
  for (const c of charts) { try { for (const p of c.panes()) for (const s of p.getSeries()) { let n = 0, last = null; try { const d = s.data(); n = d.length; last = d[d.length - 1]; } catch {} const o = s.options(); out.push({ type: s.seriesType(), title: o.title || '', n, last }); } } catch {} }
  return out;
}, key);
const chartsReady = (key) => page.evaluate((k) => {
  const reg = window[k]; if (!reg) return false;
  const charts = reg instanceof Map ? [...reg.values()] : reg instanceof Set ? [...reg] : Array.isArray(reg) ? reg : [];
  for (const c of charts) { try { for (const p of c.panes()) for (const s of p.getSeries()) { if (s.data && s.data().length > 50) return true; } } catch {} }
  return false;
}, key);
const canvasInk = (containerSel) => page.evaluate((cs) => {
  const root = cs ? document.querySelector(cs) : document; if (!root) return -1; let n = 0;
  for (const c of root.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} }
  return n;
}, containerSel);
const errsSince = (n) => errs.slice(n);
// Visible chart cards = one `pairs-chart-<id>-log` button each; the card's canvases give a pixel signature.
const visibleChartIds = () => page.$$eval('[data-testid^="pairs-chart-"][data-testid$="-log"]', (els) => els.map((e) => e.getAttribute('data-testid').replace(/^pairs-chart-/, '').replace(/-log$/, '')));
const chartSig = (id) => page.evaluate((id) => {
  const btn = document.querySelector(`[data-testid="pairs-chart-${id}-log"]`); if (!btn) return null;
  let node = btn; for (let i = 0; i < 8 && node; i++) { if (node.querySelector && node.querySelector('canvas')) break; node = node.parentElement; }
  if (!node) return null; let sig = 0, k = 0;
  for (const c of node.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) sig += (i % 9973); k++; } catch {} }
  return `${k}:${sig}`;
}, id);

const CHART_IDS = ['prices', 'ratio', 'logRatio', 'zscore', 'spreadZ', 'olsResidZ', 'percentileRank', 'correlation', 'spread', 'rollingBeta', 'betaAdjSpread', 'rollingR2', 'olsScatter', 'residence', 'signalAnalyzer'];

// ═══ /pairs — R-1..R-8 ═══
if (ONLY.includes('PAIRS')) {
  phase = 'R-1';
  await fresh('pairs');
  await page.waitForSelector(sel('pairs-page'), { timeout: 30000 });
  const ready = await tryWait(() => chartsReady('__pairCharts'), 120000, 'pairs charts');
  const body0 = await bodyText();
  const legMatch = body0.match(/\b([A-Z]{2,6})\s*\/\s*([A-Z]{2,6})\b/);
  check(ready, 'R-1 /pairs default pair renders chart data', `legs seen: ${legMatch ? legMatch[0] : '?'}`);
  let fs = await pairChartSeries('__pairCharts') || [];
  check(fs.some((s) => s.n > 50), 'R-1 ratio/price series carry data', `${fs.length} series, e.g. ${fs.slice(0, 3).map((s) => `${s.type}:${s.title}:${s.n}`).join(' | ')}`);

  // R-2 chart picker → all 15 defs
  phase = 'R-2';
  await click('pairs-chart-picker-btn'); await settle(500);
  const toggles = await page.$$eval('[data-testid^="pairs-chart-toggle-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('pairs-chart-toggle-', '')));
  check(CHART_IDS.every((id) => toggles.includes(id)), 'R-2 chart picker lists all 15 chart defs', `${toggles.length}: ${toggles.join(',')}`);
  await click('pairs-chart-picker-all'); await settle(4000);
  await page.keyboard.press('Escape'); await settle(500);
  const readouts = await visibleChartIds();
  const ink = await canvasInk(null);
  check(readouts.length >= 10, 'R-2 "all" shows the line charts', `${readouts.length} charts: ${readouts.join(',')}; ink ${ink}`);
  const analog = await count('analog-panel-');
  const residence = await count('pairs-residence-row-');
  check(analog >= 1, 'R-5 Predictive Signals panel renders', `${analog} analog panels`);
  check(residence >= 1, 'R-6 residence panel renders rows', `${residence} rows`);
  await click('pairs-chart-picker-btn'); await settle(400); await click('pairs-chart-picker-reset'); await settle(1500); await page.keyboard.press('Escape'); await settle(300);
  const readouts2 = (await visibleChartIds()).length;
  check(readouts2 < readouts.length, 'R-2 reset returns to the default chart set', `${readouts.length} → ${readouts2}`);

  // R-3 templates
  phase = 'R-3';
  if (await has('pairs-template-btn')) {
    await click('pairs-template-btn'); await settle(500);
    const nT = await count('pairs-template-');
    check(nT >= 3, 'R-3 templates menu lists presets', `${nT}`);
    if (await has('pairs-template-1')) { await click('pairs-template-1'); await settle(2500); }
    await page.keyboard.press('Escape');
    const readouts3 = (await visibleChartIds()).length;
    check(readouts3 >= 1 && (await chartsReady('__pairCharts')), 'R-3 applying a template keeps charts rendering', `${readouts3} charts`);
  } else check(false, 'R-3 pairs-template-btn present');

  // R-4 z window / bands / EG mode change the z series
  phase = 'R-4';
  await click('pairs-chart-picker-btn'); await settle(300);
  if (await has('pairs-chart-toggle-zscore')) { const on = await page.$eval(sel('pairs-chart-toggle-zscore'), (el) => el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true' || el.checked); if (!on) await click('pairs-chart-toggle-zscore'); }
  if (await has('pairs-chart-toggle-olsResidZ')) { const on = await page.$eval(sel('pairs-chart-toggle-olsResidZ'), (el) => el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true' || el.checked); if (!on) await click('pairs-chart-toggle-olsResidZ'); }
  await page.keyboard.press('Escape'); await settle(2500);
  const zSig = () => chartSig('zscore');
  const olsSig = () => chartSig('olsResidZ');
  const z0 = await zSig();
  check(!!z0, 'R-4 z-score chart is visible', `${z0}`);
  const zBtns = await page.$$eval('[data-testid^="pairs-z-"]', (els) => els.map((e) => e.getAttribute('data-testid')).filter((t) => t !== 'pairs-z-custom' && t !== 'pairs-z-models-btn'));
  let zChanged = false, used = '';
  for (const b of zBtns.slice(0, 4)) { await page.click(sel(b)); await settle(2200); const z1 = await zSig(); if (z1 && z1 !== z0) { zChanged = true; used = b; break; } }
  check(zChanged, 'R-4 changing the z window redraws the z-score chart', `${z0} → ${await zSig()} via ${used || zBtns.slice(0, 4).join(',')}`);
  // Bands static/expanding is consumed by the EXTRA OLS-Z plots (ExtraOlsZChart), not the main z chart.
  // The add button lives in the "z models" popover; the new plot appears as a new chart card.
  const idsBefore = await visibleChartIds();
  if (await has('pairs-z-models-btn')) { await click('pairs-z-models-btn'); await settle(500); }
  if (await has('pairs-add-extra-olsz')) { await click('pairs-add-extra-olsz'); await settle(500); }
  await page.keyboard.press('Escape'); await settle(2500);
  const extraId = (await visibleChartIds()).find((id) => !idsBefore.includes(id)) || null;
  note(`R-4 extra OLS-Z chart id: ${extraId}`);
  const rowSig = () => (extraId ? chartSig(extraId) : Promise.resolve(null));
  const zA = await rowSig();
  if (await has('pairs-bands-expanding')) { await click('pairs-bands-expanding'); await settle(2500); }
  const zB = await rowSig();
  check(!!zA && zB !== zA, 'R-4 expanding bands mode redraws the extra OLS-Z plot', `${zA} → ${zB}`);
  if (await has('pairs-bands-static')) { await click('pairs-bands-static'); await settle(1200); }
  // EG β mode drives the Beta-Adjusted Spread chart only — make sure it is visible first.
  if (!(await has('pairs-chart-toggle-betaAdjSpread'))) { await click('pairs-chart-picker-btn').catch(() => {}); await settle(600); }
  if (await has('pairs-chart-toggle-betaAdjSpread')) { const on = await page.$eval(sel('pairs-chart-toggle-betaAdjSpread'), (el) => el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true' || el.checked === true); if (!on) { await click('pairs-chart-toggle-betaAdjSpread'); await settle(2500); } }
  await page.keyboard.press('Escape').catch(() => {}); await settle(400);
  // EG β mode: rolling vs in-sample — should change SOME visible chart (the Beta-Adjusted Spread plot)
  const allSig = async () => { const ids = await visibleChartIds(); const parts = []; for (const id of ids) parts.push(`${id}=${await chartSig(id)}`); parts.push(`extra=${await rowSig()}`); return parts.join(' '); };
  const eC = await allSig();
  if (await has('pairs-eg-insample')) { await click('pairs-eg-insample'); await settle(2500); }
  const eD = await allSig();
  check(eD !== eC, 'R-4 EG β mode (rolling → in-sample) changes at least one visible chart', eD === eC ? 'no chart changed — egBetaMode has no consumer in Pairs.tsx (state + two buttons only)' : 'changed');
  if (await has('pairs-eg-rolling')) { await click('pairs-eg-rolling'); await settle(800); }
  const extraRemove = await page.$$eval('[data-testid^="pairs-extra-olsz-"][data-testid$="-remove"]', (els) => els.length ? els[0].getAttribute('data-testid') : null);
  if (extraRemove) { await page.click(sel(extraRemove)); await settle(500); }

  // R-7 indicators panel on the ratio (parity spot check: RSI sub-pane)
  phase = 'R-7';
  if (await has('pairs-indicators-toggle')) {
    await click('pairs-indicators-toggle'); await settle(1200);
    if (!(await has('toggle-rsi'))) { const hs = await page.$$('xpath/.//span[normalize-space(text())="Oscillators"]'); if (hs.length) { await hs[0].click(); await settle(500); } }
    if (await has('toggle-rsi')) {
      const st = await page.$eval(sel('toggle-rsi'), (el) => el.getAttribute('data-state'));
      if (st !== 'checked') { await click('toggle-rsi'); }
      await tryWait(async () => (await count('pairs-sub-indicator-rsi')) > 0, 10000, 'rsi sub-pane');
      check((await count('pairs-sub-indicator-rsi')) > 0, 'R-7 RSI sub-pane appears under the ratio chart');
      await click('toggle-rsi'); await settle(600);
    } else check(false, 'R-7 toggle-rsi present in the Pairs indicators panel');
    await click('pairs-indicators-toggle').catch(() => {}); await settle(400);
  } else check(false, 'R-7 pairs-indicators-toggle present');

  // R-8 open in Charts (remap)
  phase = 'R-8';
  const bodyBefore = await bodyText();
  const legs = bodyBefore.match(/\b([A-Z]{2,6})\s*\/\s*([A-Z]{2,6})\b/);
  await click('pairs-open-in-charts');
  const remapKey = await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-remap-to-charts'));
  check(!!remapKey && /^[A-Z.\-]+\/[A-Z.\-]+$/i.test(remapKey), 'R-8 pairs-open-in-charts writes reit-viz:pair-remap-to-charts', `${remapKey}`);
  const arrived = await tryWait(async () => { const t = await page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => ''); return /\//.test(t); }, 45000, 'charts remap');
  const cur = await page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '?');
  check(arrived && cur.toUpperCase() === String(remapKey).toUpperCase(), 'R-8 Charts arrives with activeTicker = "A/B" (layout remapped)', `current-ticker ${cur}`);
  const paneN = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="chart-pane-"]')].filter((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))).length);
  check(paneN >= 1, 'R-8 remapped layout has panes', `${paneN}`);
  await shot('pairs-r8');
}

// ═══ /pair-ratios — R-9 ═══
if (ONLY.includes('RATIOS')) {
  phase = 'R-9';
  await fresh('pair-ratios');
  await page.waitForSelector(sel('pair-ratios-page'), { timeout: 30000 });
  await tryWait(async () => (await count('pair-row-')) > 0, 120000, 'pair rows');
  const nRows = await count('pair-row-');
  check(nRows > 0, 'R-9 /pair-ratios renders pair rows', `${nRows}`);
  const hdrs = await page.$$eval('thead th', (els) => els.map((e) => e.innerText.trim()));
  // Select the z column by its sort key (data-col="zscore"), not its header text —
  // headers are plain English and carry the lookback ("z (log ratio, 1Y)").
  const zIdx = await page.$$eval('thead th', (els) => els.findIndex((e) => !!e.querySelector('[data-col="zscore"]')));
  const row0 = await page.$eval(sel('pair-row-0'), (el) => [...el.querySelectorAll('td')].map((td) => td.innerText.trim()));
  const tableZ = parseFloat((row0[zIdx] || '').replace(/[^\d.\-+]/g, ''));
  check(Number.isFinite(tableZ), 'R-9 row 0 has a numeric Z-Score', `hdrs=${hdrs.join('|')} row0=${row0.slice(0, 4).join('|')}`);
  await setControl('pair-search', LEG_A).catch(() => {}); await settle(1200);
  const nRows2 = await count('pair-row-');
  check(nRows2 <= nRows, 'R-9 search narrows the table', `${nRows} → ${nRows2}`);
  await setControl('pair-search', '').catch(() => {}); await settle(800);
  // detail overlay + z golden
  await click('pair-detail-btn-0');
  const opened = await tryWait(() => has('pair-detail-back'), 20000, 'detail overlay');
  check(opened, 'R-9 detail overlay opens from the expand button');
  await tryWait(() => chartsReady('__pairRatioCharts'), 60000, 'ratio detail charts');
  await settle(1500);
  const det = await pairChartSeries('__pairRatioCharts') || [];
  // series titles are blank on MiniChart — take the last value of every data-bearing series
  const boldZ = await page.evaluate(() => [...document.querySelectorAll('span,div')].filter((s) => /font-bold/.test(String(s.className)) && /^-?\d+\.\d\d$/.test((s.innerText || '').trim())).map((s) => parseFloat(s.innerText)));
  const cand = [...det.filter((s) => s.n > 20).map((s) => s.last?.value), ...boldZ].filter((v) => Number.isFinite(v));
  const match = cand.find((v) => Math.abs(v - tableZ) <= 0.011);
  check(match !== undefined, 'R-9 golden: detail rolling z (last) == table row z', `table ${tableZ} vs detail ${cand.map((v) => v.toFixed(3)).join(',')}`);
  check(det.some((s) => /ratio/i.test(s.title) && s.n > 50) || det.length >= 2, 'R-9 detail draws ratio + z charts', det.map((s) => `${s.title}:${s.n}`).join(' | '));
  await click('pair-detail-back'); await settle(600);
  check(!(await has('pair-detail-back')), 'R-9 back closes the overlay');
}

// ═══ /pair-screener — R-10 ═══
if (ONLY.includes('SCREENER')) {
  phase = 'R-10';
  await fresh('pair-screener');
  await page.waitForSelector(sel('screener-run'), { timeout: 30000 });
  await click('screener-model-ols').catch(() => {});
  // small scope: pair-combo legs (own picker) — fall back to universe if the picker is not driveable
  await click('screener-scope-paircombo').catch(() => {}); await settle(600);
  let legsOk = false;
  // pair-combo legs: the classification filter's manual-ticker input (testid manual-ticker-input, Enter adds)
  if (await has('manual-ticker-input')) {
    for (const t of [LEG_A, LEG_B, 'INVH', 'ESS']) { await page.click(sel('manual-ticker-input')); await page.keyboard.type(t, { delay: 20 }); await page.keyboard.press('Enter'); await settle(400); }
    await settle(800);
    const body = await bodyText();
    const m = body.match(/(\d+)\s+legs\s*→/) || body.match(/(\d+)\s+tickers\s*·\s*(\d+)\s+pairs/);
    legsOk = !!m && +m[1] >= 4;
    note(`pair-combo legs via manual-ticker-input: ${m ? m[0] : '?'}`);
  }
  if (!legsOk) { await click('screener-scope-universe'); await settle(400); note('R-10 running on the universe scope (pair-combo legs not driveable headless)'); }
  const m10 = errs.length;
  await click('screener-run');
  await tryWait(() => has('screener-cancel'), 5000, 'run start');
  const done = await tryWait(async () => (await count('screener-row-')) > 0 && !(await has('screener-cancel')), 300000, 'screener rows');
  let rows = await count('screener-row-');
  if (!done && rows === 0) { await click('screener-cancel').catch(() => {}); await settle(1500); rows = await count('screener-row-'); }
  check(rows > 0, 'R-10 pair screener produces rows', `${rows} rows (completed ${done})`);
  const before = rows;
  await setCheckbox('screener-stable-only', true).catch(() => {}); await settle(800);
  const after = await count('screener-row-');
  check(after <= before, 'R-10 "stable only" filters (≤ rows)', `${before} → ${after}`);
  await setCheckbox('screener-stable-only', false).catch(() => {}); await settle(500);
  const firstView = await page.$$eval('[data-testid^="screener-view-"]', (els) => els.length ? els[0].getAttribute('data-testid') : null);
  const firstRowTxt = firstView ? await page.$eval(sel(firstView.replace('screener-view-', 'screener-row-')), (el) => el.innerText.replace(/\s+/g, ' ').trim()).catch(() => '') : '';
  const m = firstRowTxt.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/?\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  check(!!firstView, 'R-10 rows expose a View button', `${firstView} row="${firstRowTxt.slice(0, 60)}"`);
  if (firstView) {
    await page.click(sel(firstView));
    const landed = await tryWait(() => has('pairs-page'), 30000, '/pairs');
    await tryWait(() => chartsReady('__pairCharts'), 60000, 'pairs charts after View');
    await settle(1500);
    const body = await bodyText();
    const pairInBody = m ? (body.includes(`${m[1]}/${m[2]}`) || body.includes(`${m[1]} / ${m[2]}`) || (body.includes(m[1]) && body.includes(m[2]))) : false;
    check(landed && pairInBody, 'R-10/P1 View lands on /pairs showing the clicked pair', `expected ${m ? m[1] + '/' + m[2] : '?'}; page shows ${(body.match(/\b[A-Z]{2,6}\s*\/\s*[A-Z]{2,6}\b/) || ['?'])[0]}`);
  }
  check(errsSince(m10).filter((e) => /PAGEERROR/.test(e)).length === 0, 'R-10 no page errors', errsSince(m10).slice(0, 2).join(' || '));
}

// ═══ /pair-optimizer — R-11 ═══
if (ONLY.includes('OPT')) {
  phase = 'R-11';
  await fresh('pair-optimizer');
  await settle(1500);
  const m11 = errs.length;
  // narrow the scope through the class-filter search when available
  const search = await page.$('[data-testid*="clf-search"], input[placeholder*="search" i]');
  if (search) { await search.click(); await page.keyboard.type('FR', { delay: 30 }); await settle(800); note('R-11 scope narrowed via class-filter search "FR"'); }
  const runLabel = await clickButtonByText(/^run optimizer$|^run sweep$|^run$/i);
  check(!!runLabel, 'R-11 run button found', runLabel);
  const gotRows = await tryWait(async () => (await page.$$('table tbody tr')).length > 0, 240000, 'optimizer rows');
  const nRows = (await page.$$('table tbody tr')).length;
  check(gotRows && nRows > 0, 'R-11 pair optimizer produces config rows (worker)', `${nRows} rows`);
  const workerUsed = await page.evaluate(() => (performance.getEntriesByType('resource').some((r) => /pairSweep\.worker|worker/.test(r.name))));
  note(`R-11 worker script requested: ${workerUsed}`);
  check(errsSince(m11).filter((e) => /PAGEERROR/.test(e)).length === 0, 'R-11 no page errors', errsSince(m11).slice(0, 2).join(' || '));
}

// ═══ /pair-rank — R-12 ═══
if (ONLY.includes('RANK')) {
  phase = 'R-12';
  await fresh('pair-rank');
  await page.waitForSelector(sel('prk-root'), { timeout: 30000 });
  const m12 = errs.length;
  const legs = ['UDR', 'IRT', 'INVH', 'ESS', 'MAA', 'CPT'];
  for (const t of legs) { await page.click(sel('prk-add-input')); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.type(t, { delay: 20 }); await page.keyboard.press('Enter'); await settle(300); }
  const scopeTxt = await text('prk-scope-count');
  note(`R-12 scope: "${scopeTxt.replace(/\s+/g, ' ').slice(0, 60)}"`);
  await click('prk-run');
  const ranked = await tryWait(async () => (await count('prk-row-')) >= 4, 240000, 'rank rows');
  const nRank = await count('prk-row-');
  check(ranked, 'R-12 run ranks the legs (rank table rows)', `${nRank} rows`);
  for (const tab of ['matrix', 'logic', 'calls']) {
    if (await has(`prk-tab-${tab}`)) { await click(`prk-tab-${tab}`); await settle(1200); const ink = await canvasInk(null); const txt = (await bodyText()).length; check(txt > 200, `R-12 tab ${tab} renders`, `body ${txt} chars, ink ${ink}`); }
    else check(false, `R-12 prk-tab-${tab} present`);
  }
  if (await has('prk-tab-rank')) { await click('prk-tab-rank'); await settle(500); }
  if (await has('prk-row-detail-UDR')) { await click('prk-row-detail-UDR'); await settle(1500); check(await has('prk-detail'), 'R-12 row detail opens (pair charts)'); await click('prk-detail-close').catch(() => {}); await settle(400); }
  if (await has('prk-tab-validate')) {
    await click('prk-tab-validate'); await settle(800);
    await setControl('prk-val-years', 1).catch(() => {});
    const hasRun = await has('prk-val-run');
    if (hasRun) await click('prk-val-run');
    const valDone = await tryWait(async () => (await count('prk-val-summary-')) > 0 || (await count('prk-val-row-')) > 0, 420000, 'validate rows');
    check(hasRun && valDone, 'R-12 Validate (prk-val-run, 1y) produces walk-forward rows', `summaries ${await count('prk-val-summary-')}, rows ${await count('prk-val-row-')}`);
  } else check(false, 'R-12 prk-tab-validate present');
  check(errsSince(m12).filter((e) => /PAGEERROR/.test(e)).length === 0, 'R-12 no page errors', errsSince(m12).slice(0, 2).join(' || '));
}

// ═══ Sentiment › Pair Gaps — R-13 ═══
if (ONLY.includes('SENT')) {
  phase = 'R-13';
  await fresh('sentiment');
  await tryWait(() => has('sentiment-family-pairs'), 30000, 'sentiment families');
  if (await has('sentiment-family-pairs')) {
    await click('sentiment-family-pairs');
    // SentimentPairs is a lazy chunk — prod can take several seconds to fetch it.
    await tryWait(() => has('sentpair-input'), 30000, 'sentpair-input');
    check(await has('sentpair-input'), 'R-13 Pair Gaps family mounts (sentpair-input)');
    if (await has('sentpair-input')) {
      await setControl('sentpair-input', `${LEG_A}/${LEG_B}`); await settle(300);
      await click('sentpair-add').catch(() => page.keyboard.press('Enter'));
      const card = await tryWait(async () => (await count('sentpair-card-')) > 0, 60000, 'sentpair card');
      check(card, 'R-13 adding A/B renders a gap card', `${await count('sentpair-card-')} cards`);
      const open = await page.$$eval('[data-testid^="sentpair-open-"]', (els) => els.length ? els[0].getAttribute('data-testid') : null);
      if (open) { await page.click(sel(open)); const det = await tryWait(() => has('sentpair-detail'), 30000, 'sentpair detail'); check(det, 'R-13 gap section opens the detail overlay'); await click('sentpair-detail-back').catch(() => {}); }
      else note('R-13 no gap section button rendered for this pair (no SI/Buy% series?)');
    }
  } else check(false, 'R-13 sentiment-family-pairs present');
}

check(errs.filter((e) => /PAGEERROR/.test(e)).length === 0, 'no page errors overall', errs.filter((e) => /PAGEERROR/.test(e)).slice(0, 4).join(' ## '));
if (errs.length) log('console/page errors:', errs.slice(0, 6).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
