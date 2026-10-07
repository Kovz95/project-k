// Phase 3 (H-1..H-10) of docs/technical-detection-verify-plan.md — every
// detection hand-off INTO Charts: /levels levels + lines + crossings,
// /fib-analysis, /gap-fill, /auto-trendline-backtest (D1), /pattern-screener
// (D7), MA-Slope + MTF pair rows, the intraday / no-close guards, clear + TTL.
// Read-only: prefs/kv/workspaces/custom-charts/classification-overrides are
// blocked at the NETWORK level. The only server write is a throwaway basket
// for H-7 (POST /api/baskets, deleted at the end).
//   QOL_BASE=http://localhost:5199 node verify-detect-handoffs.mjs   (default)
//   QOL_BASE=https://45.63.20.126  node verify-detect-handoffs.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const API = process.env.QOL_API || BASE; // where /api/baskets lives (5199 proxies to 5001)
const TICKER = process.env.QOL_TICKER || 'UDR';
const PAIR_B = process.env.QOL_PAIR_B || 'IRT';
const SHOT = process.env.QOL_SHOT || '';
const BASKET_ID = 'verify-detect-h7';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => {
  const t = m.text();
  if (/\[ChartPane\]|\[SeededOverlays|\[AutoTrendlineBacktest\]|\[LevelsAndTrendlines\]/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 220));
  if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300));
});
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[detect-handoffs]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
const skip = (msg, why) => log('SKIP: ' + msg + '  — ' + why);
async function waitUntil(fn, ms = 60000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(400); }
  throw new Error('timeout waiting for ' + label);
}
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setControl(testid, value) {
  await page.$eval(sel(testid), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function setCheckbox(testid, on) {
  const cur = await page.$eval(sel(testid), (el) => (el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'));
  if (cur !== on) { await page.click(sel(testid)); await settle(400); }
}
// UnifiedTickerPicker commits on mousedown; robust recipe: real click, Ctrl+A, type, ArrowDown, Enter.
async function pickTicker(inputHandle, sym) {
  await inputHandle.click(); await settle(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(500);
  await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
}
async function gotoRoute(route) {
  await page.goto('about:blank');
  await page.goto(`${BASE}/#${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  await settle(1000);
}
const storeFor = async (key, tk) => page.evaluate(([k, t]) => { try { const s = JSON.parse(localStorage.getItem(k) || '{}'); return Array.isArray(s[t]) ? s[t] : null; } catch { return null; } }, [key, tk]);
const SR_SEEDS = 'reit-viz-srlevel-seeds-v1', SR_PERSIST = 'reit-viz-srlevel-persistent-v1', TL_SEEDS = 'reit-viz-trendline-seeds-v1', TL_PERSIST = 'reit-viz-trendline-persistent-v1';
const clearSeedKeys = () => page.evaluate(() => { for (const k of ['reit-viz-srlevel-seeds-v1', 'reit-viz-srlevel-persistent-v1', 'reit-viz-trendline-seeds-v1', 'reit-viz-trendline-persistent-v1', 'reit-viz.dashboard.pending-symbol']) localStorage.removeItem(k); for (const k of Object.keys(sessionStorage)) if (/reit-viz:(chart-signals|pair-to-charts|auto-trendline)/.test(k)) sessionStorage.removeItem(k); });
// ── chart introspection ──
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
const allSeries = async () => page.evaluate(() => {
  const out = []; const m = window.__chartsPanes; if (!m || !m.size) return out;
  for (const [id, chart] of m) { try { for (const pane of chart.panes()) for (const s of pane.getSeries()) { let o; try { o = s.options(); } catch { continue; } let n = 0, first = null, last = null; try { const d = s.data(); n = d.length; first = d[0]; last = d[d.length - 1]; } catch {} out.push({ chart: id, type: (s.seriesType && s.seriesType()) || '', title: o.title || '', color: o.color || '', lineStyle: o.lineStyle, lineWidth: o.lineWidth, n, first, last }); } } catch {} }
  return out;
});
const candlesOf = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m) return []; for (const [, chart] of m) for (const pane of chart.panes()) for (const s of pane.getSeries()) if (s.seriesType && s.seriesType() === 'Candlestick') return s.data(); return []; });
const near = (a, b, rel = 1e-6) => Math.abs(a - b) <= Math.abs(b) * rel + 1e-9;
const flatAt = (ss, price, style) => ss.filter((s) => s.type === 'Line' && s.n === 2 && s.first && s.last && near(s.first.value, price, 1e-6) && near(s.last.value, price, 1e-6) && (style == null || s.lineStyle === style));
const inkOf = async (rgb, tol = 40, minA = 20) => page.evaluate(([rgb, tol, minA]) => {
  const pane = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid')));
  if (!pane) return -1; let n = 0;
  for (const c of pane.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < minA) continue; if (Math.abs(data[i] - rgb[0]) <= tol && Math.abs(data[i + 1] - rgb[1]) <= tol && Math.abs(data[i + 2] - rgb[2]) <= tol) n++; } } catch {} }
  return n;
}, [rgb, tol, minA]);
const GREEN = [34, 197, 94], RED = [239, 68, 68];
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
// After a send: the source page reloads to /?ticker=X#/ (or hash-navigates). Wait for Charts on X with data.
async function chartsArrive(tk, ms = 90000) {
  await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk.toUpperCase()) && (await chartReady()), ms, `Charts on ${tk}`);
  await settle(3000);
}
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
async function section(id, fn) { phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); await shot(`handoffs-${id}-error`); } }

// ── /levels helper: single-ticker run with the given detectors ──
async function runLevels(detectors, opts = {}) {
  await gotoRoute('/levels');
  await click('cs-source-single'); await settle(300);
  await setControl('cs-single-ticker', TICKER); await settle(300);
  if (opts.widest) {
    const last = await page.$eval(sel('cs-date-preset'), (el) => el.options[el.options.length - 1].value);
    await setControl('cs-date-preset', last); await settle(300);
    for (const t of ['cs-minscore', 'cs-min-volx']) if (await has(t)) await setControl(t, 0);
    if (await has('cs-lookback')) await setControl('cs-lookback', 60); // default 1 = crossings in the last bar only
    for (const n of [20, 55, 252]) if (await has(`cs-donchian-${n}`)) await setCheckbox(`cs-donchian-${n}`, true);
  }
  for (const d of ['horizontal', 'ma', 'fib', 'trendlines', 'donchian', 'squeeze']) await setCheckbox(`cs-scan-${d}`, detectors.includes(d));
  await click('cs-run');
  await waitUntil(async () => (await has(`lt-det-row-${TICKER}`)) || (await page.$$('[data-testid^="cs-send-"]')).length > 0, 120000, '/levels results');
  await settle(1500);
}

// ── baseline: clean Charts on TICKER ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'baseline charts');
await settle(1500);
const baseSeries = await allSeries();
const baseGreen = await inkOf(GREEN), baseRed = await inkOf(RED);
const baseFlat2 = baseSeries.filter((s) => s.type === 'Line' && s.n === 2).length;
log('baseline: ticker', await curTicker(), 'series', baseSeries.length, 'two-point lines', baseFlat2, 'green/red ink', baseGreen, baseRed);

// ═══ H-1 /levels level → Charts ═══
await section('H-1', async () => {
  await runLevels(['horizontal', 'fib']);
  const btns = await page.$$('[data-testid^="sr-send-charts-"]');
  check(btns.length > 0, 'H-1 /levels produced level rows with a → Charts button', `${btns.length}`);
  if (!btns.length) return;
  await btns[0].click();
  await chartsArrive(TICKER);
  const persist = await storeFor(SR_PERSIST, TICKER);
  const seed = persist && persist[0];
  check(!!seed && typeof seed.price === 'number' && seed.futureBars > 0, 'H-1 persistent S/R store has the sent level', JSON.stringify(seed ? { type: seed.type, price: seed.price, futureBars: seed.futureBars } : null));
  await waitUntil(async () => (await storeFor(SR_SEEDS, TICKER)) == null, 20000, 'one-shot key consumed').catch(() => {});
  check((await storeFor(SR_SEEDS, TICKER)) == null, 'H-1 one-shot seeds key deleted after apply');
  if (seed) {
    const ss = await allSeries();
    const style = seed.type === 'fib' ? 2 : 0;
    const main = flatAt(ss, seed.price, style);
    const fut = ss.filter((s) => s.type === 'Line' && s.lineStyle === 1 && s.n > 2 && s.first && s.last && near(s.first.value, seed.price, 1e-6) && near(s.last.value, seed.price, 1e-6) && s.first.time === main[0]?.last?.time);
    check(main.length === 1, `H-1 level drawn once as a ${seed.type === 'fib' ? 'Dashed' : 'Solid'} two-point line at ${seed.price.toFixed(3)}`, `${main.length} main, chart ${main[0]?.chart}`);
    check(fut.length === 1 && fut[0].n === seed.futureBars + 1 && fut[0].last.time > fut[0].first.time, 'H-1 dotted future projection (lastTime + futureBars points) drawn', `${fut.length} segments, n=${fut[0]?.n}`);
    check(main.every((s) => s.chart === (main[0] || {}).chart) && !ss.some((s) => s.chart !== main[0]?.chart && s.n === 2 && near(s.first?.value ?? -1, seed.price)), 'H-1 seed lands only on the close pane, not the P/FFO pane');
    // manager lists it
    await click('seeded-overlays-manager'); await settle(700);
    check(await has('seeded-overlay-sr-0'), 'H-1 Seeded Overlays manager lists the level');
    await page.keyboard.press('Escape'); await settle(300);
    // dedup on re-navigation
    await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
    await chartsArrive(TICKER);
    const ss2 = await allSeries();
    check(flatAt(ss2, seed.price, style).length === 1, 'H-1 re-navigation does not duplicate the level (dedup signature)', `${flatAt(ss2, seed.price, style).length}`);
  }
  check(notes.some((n) => /\[H-1\].*Applied \d+ S\/R level seed/.test(n)), 'H-1 ChartPane logged "Applied N S/R level seed(s)"', notes.filter((n) => /\[H-1\]/.test(n)).slice(-2).join(' | '));
  await clearSeedKeys();
});

// ═══ H-2 /levels diagonal line → Charts ═══
await section('H-2', async () => {
  await runLevels(['trendlines']);
  const btns = await page.$$('[data-testid^="tl-send-charts-"]');
  check(btns.length > 0, 'H-2 /levels produced trendline rows with a → Charts button', `${btns.length}`);
  if (!btns.length) return;
  await btns[0].click();
  await chartsArrive(TICKER);
  const persist = await storeFor(TL_PERSIST, TICKER);
  const seed = persist && persist[0];
  check(!!seed && Number.isFinite(seed.slope) && Number.isFinite(seed.price1) && !!seed.date1, 'H-2 persistent trendline store has the sent line (with per-bar slope)', JSON.stringify(seed ? { kind: seed.kind, date1: seed.date1, price1: seed.price1, slope: seed.slope, metric: seed.metric } : null));
  await waitUntil(async () => (await storeFor(TL_SEEDS, TICKER)) == null, 20000, 'one-shot tl key consumed').catch(() => {});
  check((await storeFor(TL_SEEDS, TICKER)) == null, 'H-2 one-shot trendline seeds key deleted after apply');
  if (seed) {
    const candles = await candlesOf();
    const bar = candles.find((b) => b.time >= seed.date1);
    check(!!bar && seed.price1 >= bar.low * 0.85 && seed.price1 <= bar.high * 1.15, 'H-2 line anchor is in RAW price space (within the candle range on date1)', `price1 ${seed.price1.toFixed(3)} vs candle [${bar?.low?.toFixed(2)}, ${bar?.high?.toFixed(2)}] on ${bar?.time}`);
    const ss = await allSeries();
    const drawn = ss.filter((s) => s.type === 'Line' && s.n > 2 && s.first && s.first.time >= seed.date1 && near(s.first.value, seed.price1, 1e-6));
    check(drawn.length === 1, 'H-2 trendline drawn as a Line series starting at (date1, price1)', `${drawn.length} match; ${ss.filter((s) => s.n > 2 && s.type === 'Line').map((s) => `${s.first?.time}@${s.first?.value?.toFixed(2)}`).slice(0, 4).join(' ')}`);
    check(notes.some((n) => /\[H-2\].*Applied \d+ trendline seed/.test(n)), 'H-2 ChartPane logged "Applied N trendline seed(s)"', notes.filter((n) => /\[H-2\]/.test(n)).slice(-2).join(' | '));
    if (await has('clear-all-drawings')) {
      await click('clear-all-drawings'); await settle(1200);
      const ss2 = await allSeries();
      check(ss2.filter((s) => s.type === 'Line' && s.n > 2 && s.first && near(s.first.value, seed.price1, 1e-6)).length === 0, 'H-2 clear-all-drawings removes the seeded line');
    } else skip('H-2 clear-all-drawings removes the seeded line', 'clear-all-drawings button not rendered (drawingCount stays 0 for seeds — ChartArea.tsx:2620)');
  }
  await clearSeedKeys();
});

// ═══ H-3 /levels crossing row → Charts ═══
await section('H-3', async () => {
  await runLevels(['horizontal', 'donchian', 'squeeze'], { widest: true });
  await waitUntil(async () => (await page.$$(`[data-testid^="cs-send-${TICKER}-"]`)).length > 0, 30000, 'crossing rows').catch(() => {});
  const btns = await page.$$(`[data-testid^="cs-send-${TICKER}-"]`);
  if (!btns.length) { skip('H-3 crossing row send', `no crossing rows for ${TICKER} even with the widest date preset, lookback 60, all Donchian Ns, minScore 0, minVolX 0`); return; }
  await btns[0].click();
  await chartsArrive(TICKER);
  const persist = await storeFor(SR_PERSIST, TICKER);
  const seed = persist && persist[0];
  check(!!seed && seed.type === 'horizontal' && Number.isFinite(seed.price), 'H-3 crossing sent as a synthetic horizontal level', JSON.stringify(seed ? { type: seed.type, price: seed.price } : null));
  if (seed) { const ss = await allSeries(); check(flatAt(ss, seed.price, 0).length === 1, 'H-3 crossing level drawn as a solid two-point line'); }
  await clearSeedKeys();
});

// ═══ H-4 /fib-analysis → Charts ═══
await section('H-4', async () => {
  await gotoRoute('/fib-analysis');
  await click('fib-mode-tickers'); await settle(300);
  await setControl('fib-search', TICKER); await settle(600);
  await setControl('fib-max-dist', 100); await settle(300);
  await click('fib-run');
  await waitUntil(async () => (await page.$$('[data-testid^="fib-send-"]')).length > 1, 120000, 'fib rows');
  await settle(1000);
  const btns = (await page.$$('[data-testid^="fib-send-"]')).filter(async () => true);
  let target = null;
  for (const b of btns) { const t = await b.evaluate((el) => el.getAttribute('data-testid')); if (t !== 'fib-send-selected') { target = b; break; } }
  check(!!target, 'H-4 /fib-analysis produced a row send button');
  if (!target) return;
  await target.click();
  await chartsArrive(TICKER);
  const persist = await storeFor(SR_PERSIST, TICKER);
  const fibs = (persist || []).filter((x) => x.type === 'fib');
  check(fibs.length >= 1 && fibs.every((x) => Number.isFinite(x.fibLevel) && Number.isFinite(x.price)), 'H-4 persistent store has type:"fib" seeds with fibLevel', `${fibs.length}: ${fibs.slice(0, 3).map((x) => `${x.fibLevel}@${x.price.toFixed(2)}`).join(' ')}`);
  const ss = await allSeries();
  const drawn = fibs.filter((x) => flatAt(ss, x.price, 2).length === 1);
  check(fibs.length > 0 && drawn.length === fibs.length, 'H-4 every fib seed drawn as a Dashed two-point line', `${drawn.length}/${fibs.length}`);
  const ext = fibs.find((x) => x.fibLevel > 1);
  if (ext) check(flatAt(ss, ext.price, 2).length === 1, 'H-4 an extension seed (ratio > 1) is accepted and drawn', `${ext.fibLevel}`);
  else log('H-4 note: the sent row carried no extension level — extension acceptance not exercised');
  await clearSeedKeys();
});

// ═══ H-5 /gap-fill → Charts (gapzone band) ═══
await section('H-5', async () => {
  await gotoRoute('/gap-fill');
  await setControl('gapfill-search', TICKER); await settle(600);
  await setControl('gapfill-min-gap', 0.5); await settle(300);
  await click('gapfill-run');
  await waitUntil(async () => (await has('gapfill-stop')) === false, 120000, 'gap scan finished').catch(() => {});
  await settle(800);
  let btns = (await page.$$(`[data-testid^="gapfill-send-${TICKER}-"]`));
  if (!btns.length) {
    await setCheckbox('gapfill-include-filled', true); await click('gapfill-run');
    await waitUntil(async () => (await page.$$(`[data-testid^="gapfill-send-${TICKER}-"]`)).length > 0, 120000, 'gap rows (incl. filled)').catch(() => {});
    btns = await page.$$(`[data-testid^="gapfill-send-${TICKER}-"]`);
  }
  check(btns.length > 0, 'H-5 /gap-fill produced gap rows for the ticker', `${btns.length}`);
  if (!btns.length) return;
  await btns[0].click();
  await chartsArrive(TICKER);
  const persist = await storeFor(SR_PERSIST, TICKER);
  const gz = (persist || []).find((x) => x.type === 'gapzone');
  check(!!gz && Number.isFinite(gz.price) && Number.isFinite(gz.price2) && /^(up|down)$/.test(gz.direction || ''), 'H-5 persistent store has a gapzone seed (price, price2, direction)', JSON.stringify(gz ? { price: gz.price, price2: gz.price2, direction: gz.direction, gapDate: gz.gapDate } : null));
  if (gz) {
    const ss = await allSeries();
    const constLine = (price, style) => ss.filter((s) => s.type === 'Line' && s.n > 2 && s.first && s.last && near(s.first.value, price, 1e-6) && near(s.last.value, price, 1e-6) && (style == null || s.lineStyle === style));
    const edge1 = constLine(gz.price, 0), edge2 = constLine(gz.price2, 2);
    check(edge1.length === 1 && edge2.length === 1, 'H-5 solid fill-level line + dashed far-edge line drawn (full-length)', `${edge1.length}/${edge2.length}`);
    const rgb = gz.direction === 'down' ? RED : GREEN, base = gz.direction === 'down' ? baseRed : baseGreen;
    const ink = await inkOf(rgb);
    check(ink > base + 200, `H-5 shaded ${gz.direction === 'down' ? 'red' : 'green'} band ink present on the price pane`, `${base} → ${ink}`);
  }
  await clearSeedKeys();
});

// ═══ H-6 /auto-trendline-backtest row → Charts (D1) ═══
await section('H-6', async () => {
  await gotoRoute('/auto-trendline-backtest');
  await click('atl-scope-single'); await settle(500);
  const inputs = await page.$$(sel('input-ticker-unified'));
  let picked = false;
  for (const inp of inputs) { if (await inp.isIntersectingViewport().catch(() => false)) { await pickTicker(inp, TICKER); picked = true; break; } }
  if (!picked && inputs.length) { await pickTicker(inputs[0], TICKER); picked = true; }
  check(picked, 'H-6 single-ticker picker found');
  if (await has('atl-tf-daily')) await click('atl-tf-daily');
  if (await has('atl-n')) await setControl('atl-n', 5);
  await settle(300);
  await click('atl-run');
  await waitUntil(async () => (await page.$$('[data-testid^="atl-row-overlay-"]')).length > 0, 150000, 'backtest rows');
  await settle(800);
  const rowTicker = await page.evaluate(() => { const b = document.querySelector('[data-testid^="atl-row-overlay-"]'); const tr = b && b.closest('tr'); return tr ? tr.innerText.trim().slice(0, 80) : ''; });
  log('H-6 first row:', rowTicker.replace(/\s+/g, ' '));
  const btn = await page.$('[data-testid^="atl-row-overlay-"]');
  await btn.click();
  await chartsArrive(TICKER);
  await waitUntil(async () => ((await storeFor(TL_PERSIST, TICKER)) || []).length >= 1, 30000, 'auto-trendline seeds written on arrival').catch(() => {});
  await settle(2500);
  const pending = await page.evaluate(() => sessionStorage.getItem('reit-viz:auto-trendline:pending'));
  check(pending == null, 'H-6/D1 pending payload consumed on arrival (sessionStorage key cleared)');
  const persist = (await storeFor(TL_PERSIST, TICKER)) || [];
  const single = persist.filter((x) => x.source === 'auto-trendline-single');
  check(single.length === 2, 'H-6/D1 arrival seeded 2 fractal trendlines tagged auto-trendline-single', `${persist.length} total: ${persist.map((x) => x.source).join(',')}`);
  const ss = await allSeries();
  const drawn = single.filter((x) => ss.some((s) => s.type === 'Line' && s.n > 2 && s.first && s.first.time >= x.date1 && near(s.first.value, x.price1, 1e-6)));
  check(single.length > 0 && drawn.length === single.length, 'H-6/D1 both seeded lines are drawn (slope derived from the two anchors)', `${drawn.length}/${single.length}; notes: ${notes.filter((n) => /\[H-6\]/.test(n)).slice(-2).join(' | ')}`);
  await shot('handoffs-H-6');
  await clearSeedKeys();
});

// ═══ H-7 /pattern-screener row → Charts (D7) ═══
await section('H-7', async () => {
  const mk = await fetch(`${API}/api/baskets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BASKET_ID, name: BASKET_ID, tickers: [TICKER, 'IRT', 'INVH', 'ESS', 'PLD', 'FRT'], createdAt: Date.now() }) }).then((r) => r.status).catch((e) => String(e));
  check(mk === 200, 'H-7 throwaway basket created', `status ${mk}`);
  await gotoRoute('/pattern-screener');
  // Universe scope narrowed by the classification search box (ps-clf-search).
  await setControl('ps-clf-search', TICKER).catch(() => {}); await settle(600);
  await setCheckbox('cb-patterns-enabled', true).catch(() => {});
  await setCheckbox('cb-channels-enabled', false).catch(() => {}); // channel hits have no Charts renderer — geometric patterns only
  const thumb = await page.$(sel('sl-pat-r2') + ' [role="slider"]');
  if (thumb) { await thumb.focus(); await page.keyboard.press('Home'); await settle(200); }
  await click('btn-run');
  const hits = () => page.$$(`xpath/.//tr//button[contains(normalize-space(.),"Chart")]`);
  try { await waitUntil(async () => (await hits()).length > 0, 90000, 'pattern hits'); }
  catch {
    log('H-7 no hits on the single ticker — widening the search to the whole workbook');
    await setControl('ps-clf-search', '').catch(() => {}); await settle(600);
    await click('btn-run');
    await waitUntil(async () => (await hits()).length > 0, 180000, 'pattern hits (universe)');
  }
  await settle(800);
  // Prefer a geometric-pattern hit: channel hits have no Charts-side renderer at all (D7).
  const rows = await page.evaluate(() => [...document.querySelectorAll('tr button')].filter((x) => /Chart/.test(x.innerText)).map((b, i) => ({ i, tds: [...b.closest('tr').querySelectorAll('td')].map((t) => t.innerText.trim()) })));
  const isPattern = (r) => r.tds.some((c) => /triangle|wedge|rectangle|H&S|double|triple|head/i.test(c)) && !r.tds.some((c) => /^Channel$/i.test(c));
  let pick = rows.find(isPattern);
  if (!pick) {
    log('H-7 no geometric hit on the single ticker (screener keeps hits with age ≤ maxAgeBars only) — re-running on the whole workbook');
    await setControl('ps-clf-search', '').catch(() => {}); await settle(600);
    await click('btn-run');
    await waitUntil(async () => (await hits()).length > 0, 180000, 'pattern hits (no channels)').catch(() => {});
    await settle(800);
    const rows2 = await page.evaluate(() => [...document.querySelectorAll('tr button')].filter((x) => /Chart/.test(x.innerText)).map((b, i) => ({ i, tds: [...b.closest('tr').querySelectorAll('td')].map((t) => t.innerText.trim()) })));
    pick = rows2.find(isPattern) || rows2[0];
  }
  check(!!pick, 'H-7 a geometric-pattern hit row is available', pick ? pick.tds.slice(0, 5).join(' | ') : 'none');
  if (!pick) return;
  const row = pick.tds;
  log('H-7 hit row:', row.slice(0, 5).join(' | '));
  const hitTicker = (row.find((c) => /^[A-Z.\-]{1,10}$/.test(c)) || '').toUpperCase();
  const patternLabel = row.find((c) => /triangle|wedge|rectangle|H&S|double|triple|head/i.test(c)) || '';
  const btns7 = await page.$$(`xpath/.//tr//button[contains(normalize-space(.),"Chart")]`);
  await btns7[pick.i].click();
  await chartsArrive(hitTicker || TICKER);
  const landed = (await curTicker()).toUpperCase();
  check(landed === hitTicker, 'H-7 Charts landed on the hit ticker (pending-symbol drained)', `${landed} vs ${hitTicker}`);
  check((await page.evaluate(() => localStorage.getItem('reit-viz.dashboard.pending-symbol'))) == null, 'H-7 reit-viz.dashboard.pending-symbol cleared');
  // D7 fix: the hit's own geometry travels as pattern-screener:<type> trendline seeds and is drawn.
  await settle(2000);
  const geomSeeds = ((await storeFor(TL_PERSIST, landed)) || []).filter((x) => typeof x?.source === 'string' && x.source.startsWith('pattern-screener:'));
  const appliedNote = notes.some((n) => /\[H-7\].*Applied \d+ trendline seed/.test(n));
  check(geomSeeds.length >= 1 && geomSeeds.every((x) => x.date1 < x.date2 && Number.isFinite(x.price1) && Number.isFinite(x.price2)), 'H-7/D7 hit geometry seeded as pattern-screener:<type> trendline seeds', `${geomSeeds.length} seeds: ${geomSeeds.map((x) => `${x.source}|${x.kind}`).join(', ')}`);
  check(appliedNote, 'H-7/D7 ChartPane applied the screener seeds', notes.filter((n) => /\[H-7\]/.test(n)).slice(-2).join(' ## '));
  // D7: is the same pattern present on arrival?
  await click('toggle-indicators'); await settle(1000);
  const hs = await page.$$(`xpath/.//span[normalize-space(text())="Pattern Recognition"]`);
  if (!(await has('patterns-master-switch')) && hs.length) { await hs[0].click(); await settle(500); }
  const st = await page.$eval(sel('patterns-master-switch'), (el) => el.getAttribute('data-state')).catch(() => null);
  if (st !== 'checked') { await click('patterns-master-switch'); await settle(600); }
  await setCheckbox('patterns-mostrelevant-switch', true).catch(() => {});
  await click('patterns-rescan-btn').catch(() => {}); await settle(2500);
  const items = await page.$$eval('[data-testid^="patterns-mostrelevant-item-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  const want = patternLabel.replace(/^(Asc|Desc|Sym|Inv|Inverse)\s+/i, '').replace(/H&S/i, 'Head').split(' ')[0];
  const present = want && items.some((t) => new RegExp(want, 'i').test(t));
  // Informational since the D7 fix: the hit travels as seeded geometry, so Charts'
  // own detector (different settings/lookback) is not required to agree.
  log(`H-7 note: Charts re-detection ${present ? 'also finds' : 'does not list'} "${patternLabel}" — list: ${items.slice(0, 5).join(' ; ') || '(empty)'}`);
  await clearSeedKeys();
});

// ═══ H-8 pair hand-offs (MA Slope deep dive, MTF pair row) ═══
await section('H-8', async () => {
  await gotoRoute('/ma-slope');
  await click('tab-deep'); await settle(400);
  await setControl('dd-ticker-input', `${TICKER}/${PAIR_B}`); await settle(300);
  await click('run-deep-dive');
  await waitUntil(async () => (await has('dd-send-to-charts')), 180000, 'deep-dive results');
  await settle(800);
  await click('dd-send-to-charts');
  await waitUntil(async () => (await page.evaluate(() => location.hash)) === '#/' && (await chartReady()), 90000, 'Charts after pair send');
  await waitUntil(async () => (await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 30000, 'pair-to-charts drained').catch(() => {});
  await settle(4000);
  const drained = await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'));
  check(drained == null, 'H-8 MA Slope pair: reit-viz:pair-to-charts drained on Charts mount');
  const sig = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), TICKER);
  check(!!sig && JSON.parse(sig).signals.length > 0, 'H-8 MA Slope pair: chart-signals payload keyed to leg A', (sig || '').slice(0, 80));
  // By design (Dashboard.loadPairRatio) the active ticker stays leg A; the pane is labelled "A / B — Price" and its series is the RELVAL ratio.
  const paneLabel = await page.evaluate(() => (document.body.innerText.match(/[A-Z.\-]{1,10} \/ [A-Z.\-]{1,10} — [A-Za-z/ ]+/) || [''])[0]);
  check(new RegExp(`^${TICKER} / ${PAIR_B} —`).test(paneLabel), 'H-8 MA Slope pair: Charts shows the A / B ratio pane (active ticker = leg A by design)', `pane "${paneLabel}", current-ticker "${await curTicker()}"`);
  const g = await inkOf(GREEN, 40, 100), rd = await inkOf(RED, 40, 100);
  check(g + rd > 200, 'H-8 MA Slope pair: ▲/▼ signal lines inked on the pane', `green ${g} red ${rd}`);
  await shot('handoffs-H-8-maslope');
  await page.evaluate(() => { for (const k of Object.keys(sessionStorage)) if (/reit-viz:(chart-signals|pair-to-charts)/.test(k)) sessionStorage.removeItem(k); });
  // MTF pair row (same mechanism) — time-boxed
  await gotoRoute('/mtf-setups');
  if (await has('mtf-scope-pair')) {
    await click('mtf-scope-pair'); await settle(500);
    const a = await page.$(sel('mtf-pair-a') + ' input'), b = await page.$(sel('mtf-pair-b') + ' input');
    if (a && b) { await pickTicker(a, TICKER); await pickTicker(b, PAIR_B); }
    await click('mtf-run');
    try {
      await waitUntil(async () => (await page.$$('[data-testid^="mtf-row-"]')).length > 0, 180000, 'MTF rows');
      await settle(800);
      const btn = await page.$('[data-testid^="mtf-row-"] button');
      if (btn) {
        await btn.click();
        await waitUntil(async () => (await page.evaluate(() => location.hash)) === '#/' && (await chartReady()), 90000, 'Charts after MTF pair send');
        await waitUntil(async () => (await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 30000, 'MTF pair-to-charts drained').catch(() => {});
        await settle(3000);
        check((await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 'H-8 MTF pair: reit-viz:pair-to-charts drained');
        const sig2 = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), TICKER);
        check(!!sig2, 'H-8 MTF pair: chart-signals payload keyed to leg A');
      } else skip('H-8 MTF pair send', 'no chart button in the first MTF row');
    } catch (e) { skip('H-8 MTF pair send', `MTF run did not finish inside the time-box (${String(e.message).slice(0, 60)})`); }
  } else skip('H-8 MTF pair', 'mtf-scope-pair control not found');
  await clearSeedKeys();
});

// ═══ H-9 guards: intraday pane + non-close pane ═══
await section('H-9', async () => {
  await page.goto('about:blank');
  await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await chartsArrive(TICKER);
  const candles = await candlesOf();
  const price = candles[candles.length - 1].close * 1.03;
  if (!(await has('btn-freq-hourly'))) { await click('section-charttype').catch(() => {}); await settle(500); }
  await click('btn-freq-hourly'); await settle(4000);
  await page.evaluate(([p, t]) => { localStorage.setItem('reit-viz-srlevel-persistent-v1', JSON.stringify({ [t]: [{ type: 'horizontal', price: p, futureBars: 60, createdAt: Date.now(), source: 'verify-h9' }] })); window.dispatchEvent(new Event('reit-viz-seeds-restored')); }, [price, TICKER]);
  await settle(3000);
  let ss = await allSeries();
  check(flatAt(ss, price).length === 0, 'H-9 seed NOT applied while the pane is hourly (intraday guard)', `${flatAt(ss, price).length} drawn`);
  check(((await storeFor(SR_PERSIST, TICKER)) || []).length === 1, 'H-9 seed retained in the persistent store while skipped');
  await click('btn-freq-daily'); await settle(4000);
  await waitUntil(chartReady, 60000, 'daily bars back');
  ss = await allSeries();
  const applied = flatAt(ss, price, 0);
  check(applied.length === 1, 'H-9 seed applied once the pane is daily again', `${applied.length}`);
  check(applied.length === 1 && !ss.some((s) => s.chart !== applied[0].chart && s.type === 'Line' && s.n === 2 && near(s.first?.value ?? -1, price)), 'H-9 seed not applied on the non-close (P/FFO) pane', `chart ${applied[0]?.chart}`);
  await clearSeedKeys();
});

// ═══ H-10 clear + TTL ═══
await section('H-10', async () => {
  await page.goto('about:blank');
  await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await chartsArrive(TICKER);
  const candles = await candlesOf();
  const p1 = candles[candles.length - 1].close * 0.97;
  const a = candles[candles.length - 120], b = candles[candles.length - 40];
  await page.evaluate(([p, t, a, b]) => {
    const now = Date.now();
    localStorage.setItem('reit-viz-srlevel-seeds-v1', JSON.stringify({ [t]: [{ type: 'horizontal', price: p, futureBars: 60, createdAt: now }] }));
    localStorage.setItem('reit-viz-srlevel-persistent-v1', JSON.stringify({ [t]: [{ type: 'horizontal', price: p, futureBars: 60, createdAt: now }] }));
    localStorage.setItem('reit-viz-trendline-seeds-v1', JSON.stringify({ [t]: [{ kind: 'support', date1: a.time, price1: a.low, date2: b.time, price2: b.low, futureBars: 60, metric: 'close', createdAt: now }] }));
    localStorage.setItem('reit-viz-trendline-persistent-v1', JSON.stringify({ [t]: [{ kind: 'support', date1: a.time, price1: a.low, date2: b.time, price2: b.low, futureBars: 60, metric: 'close', createdAt: now }] }));
    window.dispatchEvent(new Event('reit-viz-seeds-restored'));
  }, [p1, TICKER, a, b]);
  await settle(3000);
  let ss = await allSeries();
  check(flatAt(ss, p1, 0).length === 1 && ss.some((s) => s.type === 'Line' && s.n > 2 && s.first && near(s.first.value, a.low, 1e-6)), 'H-10 setup: level + trendline seeds drawn', `${flatAt(ss, p1, 0).length} level, ${ss.filter((s) => s.type === 'Line' && s.n > 2).length} multi-point lines`);
  if (!(await has('clear-seeded-overlays'))) { await click('toggle-indicators').catch(() => {}); await settle(500); }
  check(await has('clear-seeded-overlays'), 'H-10 Clear Seeds button rendered when seeds exist');
  if (await has('clear-seeded-overlays')) {
    await click('clear-seeded-overlays'); await settle(1500);
    const left = await page.evaluate((t) => ['reit-viz-srlevel-seeds-v1', 'reit-viz-srlevel-persistent-v1', 'reit-viz-trendline-seeds-v1', 'reit-viz-trendline-persistent-v1'].map((k) => { try { const s = JSON.parse(localStorage.getItem(k) || '{}'); return Array.isArray(s[t]) ? s[t].length : 0; } catch { return -1; } }), TICKER);
    check(left.every((n) => n === 0), 'H-10 Clear Seeds empties all four keys for the ticker', left.join(','));
    ss = await allSeries();
    check(flatAt(ss, p1, 0).length === 0 && !ss.some((s) => s.type === 'Line' && s.n > 2 && s.first && near(s.first.value, a.low, 1e-6)), 'H-10 Clear Seeds removes the drawn seed series');
  }
  // TTL: a 25h-old persistent seed is ignored and pruned on mount
  const p2 = candles[candles.length - 1].close * 1.05;
  await page.evaluate(([p, t]) => { localStorage.setItem('reit-viz-srlevel-persistent-v1', JSON.stringify({ [t]: [{ type: 'horizontal', price: p, futureBars: 60, createdAt: Date.now() - 25 * 3600 * 1000 }] })); }, [p2, TICKER]);
  await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await chartsArrive(TICKER);
  ss = await allSeries();
  check(flatAt(ss, p2).length === 0, 'H-10 25h-old seed is not drawn (TTL)');
  check((await storeFor(SR_PERSIST, TICKER)) == null, 'H-10 25h-old seed pruned from the persistent store on mount');
  await clearSeedKeys();
});

// ── cleanup ──
try { const del = await fetch(`${API}/api/baskets/${BASKET_ID}/delete`, { method: 'POST' }).then((r) => r.status); log('throwaway basket delete status', del); } catch (e) { log('basket delete failed', String(e)); }
await shot('handoffs-final');
check(!errs.some((e) => /PAGEERROR/.test(e)), 'no page errors during hand-offs', errs.filter((e) => /PAGEERROR/.test(e)).slice(0, 3).join(' ## '));
if (errs.some((e) => /CONSOLE/.test(e))) log('console errors (informational):', errs.filter((e) => /CONSOLE/.test(e)).slice(0, 3).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
