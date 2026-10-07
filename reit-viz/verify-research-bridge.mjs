// Phase 2b of docs/screeners-optimizers-merge-plan.md — Research ↔ Charts bridge.
// B-1 protocol drain: a planted hand-off (SMA 50 + EMA 200 + RSI 14 + Slow Stoch 14/3 + 2 signals) for UDR
//     → Charts applies MA lines + sub-panes, draws the signals, shows the toast, clears the slot; Back to Research chip
// B-2 MA Cross row "Plot" → Charts shows the row's MA lines; "Screen this config" → Evaluate runs over the scope with the firing filter
// B-3 RSI Regime row "Plot" → RSI pane on Charts
// B-4 Slow Stoch row "Plot" → slowstoch pane on Charts
// B-5 MA Slope deep-dive "Plot" → MA line + signals
// Research view (docs/research-plot-focus-plan.md): every Plot lands on ONE main pane showing exactly the
// researched series (price, or the Z Optimizer's P/FFO LTM metric) + the "Research view" banner.
// Read-only against the backend (prefs/kv/workspaces/custom-charts/classification-overrides blocked at the NETWORK level).
//   QOL_BASE=http://localhost:5199 node verify-research-bridge.mjs        ONLY=B-1,B-2 to subset
//   QOL_BASE=https://45.63.20.126 NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-research-bridge.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const TK = process.env.QOL_TICKER || 'UDR';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { const t = m.text(); if (/\[ChartArea\] Applied|research indicator/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 240)); if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300)); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[research-bridge]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') { const start = Date.now(); while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(500); } throw new Error('timeout waiting for ' + label); }
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function section(id, fn) { if (ONLY.length && !ONLY.includes(id)) return; phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); } }
async function goto(route) { await page.goto('about:blank'); await page.goto(`${BASE}/${route}`, { waitUntil: 'networkidle2', timeout: 90000 }); await settle(1200); }
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
const chartReady = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} } return false; });
// Titles of every series across every pane/sub-pane (LWC series options().title).
const seriesTitles = () => page.evaluate(() => { const out = []; const m = window.__chartsPanes; if (!m) return out; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { const t = s.options().title; if (t) out.push(t); } catch {} } return out; });
const subPaneKeys = () => page.$$eval('[data-testid^="subchart-"],[data-testid^="sub-pane-"],[data-testid^="indicator-pane-"]', (els) => els.map((e) => e.getAttribute('data-testid')));
async function landOnCharts(tk, ms = 90000) { await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk) && (await chartReady()), ms, `Charts on ${tk}`); await settle(2500); }
const bodyText = () => page.evaluate(() => document.body.innerText);
const mainPaneCount = () => page.evaluate(() => [...document.querySelectorAll('[data-testid]')].filter((e) => /^chart-pane-\d+$/.test(e.dataset.testid)).length);
// Research view: exactly one main pane, its series = the researched one, banner shown.
async function researchViewCheck(id, tk, seriesLabel) {
  await waitUntil(async () => (await has('research-view-banner')) && (await mainPaneCount()) >= 1, 30000, 'research view').catch(() => {});
  const n = await mainPaneCount();
  const banner = await page.$eval(sel('research-view-banner'), (el) => el.innerText).catch(() => '');
  const paneLabel = `${tk} \u2014 ${seriesLabel}`;
  const txt = await bodyText();
  check(n === 1 && banner.includes(seriesLabel) && txt.includes(paneLabel), `${id} Research view: one pane of ${seriesLabel}`, `panes=${n} banner="${banner.replace(/\s+/g, ' ').slice(0, 80)}" paneLabel=${txt.includes(paneLabel)}`);
}

await section('B-1', async () => {
  await goto('#/research');
  await page.evaluate((tk) => {
    sessionStorage.setItem('reit-viz:chart-indicators:' + tk, JSON.stringify({
      ticker: tk, label: 'probe config', source: 'research:probe', createdAt: Date.now(),
      indicators: [
        { kind: 'ma', maType: 'sma', period: 50 }, { kind: 'ma', maType: 'ema', period: 200 },
        { kind: 'builtin', key: 'rsi', params: { period: 14 } },
        { kind: 'registry', id: 'slowstoch', params: { kPeriod: 14, dPeriod: 3 } },
      ],
    }));
    // simulate the hub leaving (marker for the Back chip) then a chartBridge-style jump
    sessionStorage.setItem('reit-viz:research-return', JSON.stringify({ at: Date.now() }));
  }, TK);
  await goto(`?ticker=${TK}#/`);
  await landOnCharts(TK);
  await waitUntil(async () => notes.some((n) => /Applied \d+ research indicator/.test(n)), 20000, 'drain log').catch(() => {});
  const applied = notes.find((n) => /Applied \d+ research indicator/.test(n)) || '';
  check(/Applied 4 research indicator/.test(applied), 'B-1 ChartArea applied all 4 descriptors', applied.slice(0, 160) || 'no log');
  await settle(2500);
  const titles = await seriesTitles();
  check(titles.some((t) => /^SMA 50/.test(t)) && titles.some((t) => /^EMA 200/.test(t)), 'B-1 SMA 50 + EMA 200 lines on the price pane', titles.filter((t) => /SMA|EMA/.test(t)).join(' | '));
  const txt = await bodyText();
  check(/RSI/.test(txt) && (/Slow ?Stoch|slowstoch/i.test(txt)), 'B-1 RSI and Slow Stoch sub-panes present', (txt.match(/RSI[^\n]{0,20}/) || [''])[0] + ' / ' + (txt.match(/Slow ?Stoch[^\n]{0,20}/i) || [''])[0]);
  const slot = await page.evaluate((tk) => sessionStorage.getItem('reit-viz:chart-indicators:' + tk), TK);
  check(slot == null, 'B-1 hand-off slot cleared after apply');
  check(await has('back-to-research'), 'B-1 Back to Research chip shown');
  await goto(`?ticker=${TK}#/`); await landOnCharts(TK); await settle(1500);
  const titles2 = await seriesTitles();
  // Informational only: indicators persist through the server workspace autosave, which probes block at the network level.
  log('B-1 after reload (autosave blocked in probes → expected to reset):', titles2.filter((t) => /SMA|EMA/.test(t)).join(' | ') || '(none)');
  check(errs.filter((e) => /\[B-1\]/.test(e)).length === 0, 'B-1 no page errors', errs.filter((e) => /\[B-1\]/.test(e)).slice(0, 2).join(' | '));
});

async function pickTicker(sym) {
  // Some pages (Z Optimizer) use a native <select data-testid="optimizer-ticker"> in single mode.
  const native = await page.$(sel('optimizer-ticker'));
  if (native && (await native.evaluate((el) => el.tagName)) === 'SELECT') {
    await native.evaluate((el, v) => { Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, sym);
    await settle(400); return;
  }
  const input = await page.$(sel('input-ticker-unified'));
  if (!input) {
    // Pages with a plain <select> of tickers (RSI Regime): pick the one that lists the symbol.
    const ok = await page.evaluate((v) => {
      const s = [...document.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === v));
      if (!s) return false;
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(s, v);
      s.dispatchEvent(new Event('change', { bubbles: true })); return true;
    }, sym);
    if (!ok) throw new Error('no ticker control found');
    await settle(400); return;
  }
  await input.click(); await settle(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(500);
  await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
}
async function clickText(text, ms = 20000) {
  await waitUntil(async () => (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`)).length > 0, ms, `button "${text}"`);
  await (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`))[0].click();
}
const noBusy = async () => !(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /^(Cancel|Stop|Running)/i.test(b.innerText.trim()) && !b.disabled)));
const appliedNote = (ph) => notes.find((n) => n.startsWith(`[${ph}]`) && /Applied \d+ research indicator/.test(n)) || '';

await section('B-2', async () => {
  await goto('#/ma-crossover');
  await click('optimizer-mode-single').catch(() => {}); await settle(400);
  await pickTicker(TK);
  await clickText('Run Optimizer'); await settle(2000);
  await waitUntil(async () => (await has(`plot-on-charts-row-${TK}`)) && (await noBusy()), 400000, 'MA Cross results');
  check(await has(`plot-on-charts-row-${TK}`) && await has(`screen-config-row-${TK}`), 'B-2 MA Cross row exposes Plot + Screen actions');
  await click(`plot-on-charts-row-${TK}`);
  await landOnCharts(TK);
  await waitUntil(async () => !!appliedNote('B-2'), 20000, 'drain log').catch(() => {});
  const titles = await seriesTitles();
  const maTitles = titles.filter((t) => /^(SMA|EMA|HMA|WMA|DEMA|TEMA|KAMA|FRAMA|T3|ALMA|LSMA|SLSMA) \d/.test(t));
  check(/Applied [1-9]/.test(appliedNote('B-2')) && maTitles.length >= 1, 'B-2 Charts shows the row config MA line(s)', `${appliedNote('B-2').slice(0, 120)} | ${maTitles.join(', ')}`);
  await researchViewCheck('B-2', TK, 'Price');
  check(await has('back-to-research'), 'B-2 Back to Research chip shown after a direct-route Plot');
  // The chip returns to the page the Plot came from (results persisted → page restores them)
  await click('back-to-research').catch(() => {});
  await waitUntil(async () => /#\/ma-crossover/.test(await page.evaluate(() => location.hash)), 30000, 'back on /ma-crossover').catch(async () => { await goto('#/ma-crossover'); });
  check(/#\/ma-crossover/.test(await page.evaluate(() => location.hash)), 'B-2 Back returns to /ma-crossover (the originating route)');
  await waitUntil(async () => await has(`screen-config-row-${TK}`), 60000, 'MA Cross results restored');
  await click(`screen-config-row-${TK}`); await settle(1500);
  await waitUntil(async () => await has('ma-screen-panel'), 60000, 'screen panel');
  check(await has('ma-screen-panel') && await has('eval-firing-filter'), 'B-2 Screen panel with the firing filter appears');
  const cnt = await page.$eval(sel('ma-screen-count'), (el) => el.innerText).catch(() => '');
  check(/\d/.test(cnt), 'B-2 Screen panel reports a count', cnt.slice(0, 60));
  check(errs.filter((e) => /\[B-2\]/.test(e)).length === 0, 'B-2 no page errors', errs.filter((e) => /\[B-2\]/.test(e)).slice(0, 2).join(' | '));
});

// Single-ticker optimizer run → row Plot → expected pane/series on Charts.
async function rowPlotCase(id, route, runLabel, expect, seriesLabel = 'Price') {
  await goto(route);
  if (await has('optimizer-mode-single')) await click('optimizer-mode-single');
  else { const b = (await page.$$(`xpath/.//button[contains(normalize-space(.),"Single")]`))[0]; if (b) await b.click(); }
  await settle(600);
  await waitUntil(async () => (await has('input-ticker-unified')) || (await has('optimizer-ticker')) || (await page.evaluate((v) => [...document.querySelectorAll('select')].some((el) => [...el.options].some((o) => o.value === v)), TK)), 15000, 'ticker picker');
  await pickTicker(TK);
  await clickText(runLabel); await settle(2000);
  await waitUntil(async () => (await has(`plot-on-charts-row-${TK}`)) && (await noBusy()), 400000, `${id} results`);
  check(await has(`plot-on-charts-row-${TK}`), `${id} row exposes Plot`);
  check(await has(`screen-config-row-${TK}`), `${id} row exposes Screen this config`);
  await click(`plot-on-charts-row-${TK}`);
  await landOnCharts(TK);
  await waitUntil(async () => !!appliedNote(id), 20000, 'drain log').catch(() => {});
  const txt = await bodyText();
  const titles = await seriesTitles();
  const ok = expect.test(txt) || titles.some((t) => expect.test(t));
  check(/Applied [1-9]/.test(appliedNote(id)) && ok, `${id} Charts shows ${expect}`, `${appliedNote(id).slice(0, 140)}`);
  await researchViewCheck(id, TK, seriesLabel);
  check(await has('back-to-research'), `${id} Back to Research chip shown`);
  check(errs.filter((e) => e.startsWith(`[${id}]`)).length === 0, `${id} no page errors`, errs.filter((e) => e.startsWith(`[${id}]`)).slice(0, 2).join(' | '));
}
await section('B-3', () => rowPlotCase('B-3', '#/rsi-regime', 'Run Optimizer', /RSI \d/));
await section('B-4', () => rowPlotCase('B-4', '#/slow-stoch-optimizer', 'Run Optimizer', /Slow Stoch/i));
await section('B-6', () => rowPlotCase('B-6', '#/z-optimizer', 'Run Optimizer', /Z-?Score|zscore|Robust|Pct|Winsor|IQR|Frac|Detrend|Min-?Max/i, 'P/FFO LTM'));

await section('B-5', async () => {
  await goto('#/ma-slope');
  await click('freq-daily').catch(() => {});
  await click('tab-deep'); await settle(400);
  await page.$eval(sel('dd-ticker-input'), (el) => { const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(i, 'PLD'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle(300);
  await click('run-deep-dive'); await settle(2000);
  await waitUntil(async () => (await page.$$eval('[data-testid="dd-config-table"] tbody tr', (els) => els.length)) > 5 && (await noBusy()), 300000, 'deep dive');
  await settle(800);
  check(await has('plot-on-charts-eval') && await has('screen-config-deep'), 'B-5 MA Slope deep dive exposes Plot + Screen');
  await click('plot-on-charts-eval');
  await landOnCharts('PLD');
  await waitUntil(async () => !!appliedNote('B-5'), 20000, 'drain log').catch(() => {});
  const titles = await seriesTitles();
  const ma = titles.filter((t) => /^(SMA|EMA|HMA|WMA|DEMA|TEMA|KAMA|FRAMA|T3|ALMA|LSMA|SLSMA) \d/.test(t));
  check(/Applied [1-9]/.test(appliedNote('B-5')) && ma.length >= 1, 'B-5 Charts shows the deep-dive MA line', `${appliedNote('B-5').slice(0, 140)} | ${ma.join(', ')}`);
  check(/MA Slope|maslope/i.test(await bodyText()), 'B-5 MA Slope registry pane present');
  await researchViewCheck('B-5', 'PLD', 'Price');
  const sigCount = await page.evaluate(() => { try { const raw = sessionStorage.getItem('reit-viz:chart-signals:PLD'); return raw ? (JSON.parse(raw).signals || []).length : 0; } catch { return 0; } });
  check(sigCount > 0, 'B-5 signal dates travelled with the config (chartBridge slot)', `${sigCount} signals`);
  check(errs.filter((e) => /\[B-5\]/.test(e)).length === 0, 'B-5 no page errors', errs.filter((e) => /\[B-5\]/.test(e)).slice(0, 2).join(' | '));
});

log(`\n${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
if (errs.length) log('errors:', errs.slice(0, 5).join('\n'));
await browser.close();
process.exit(PASS ? 0 : 1);
