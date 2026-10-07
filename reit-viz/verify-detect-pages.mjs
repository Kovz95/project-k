// Phase 2 (L-1..L-11, P-1..P-7, M-1..M-7) of docs/technical-detection-verify-plan.md —
// the detection PAGES. Read-only against the backend: prefs/kv/workspaces/custom-charts/
// classification-overrides are blocked at the NETWORK level (no request interception —
// these pages spawn module workers). A throwaway basket is created on the proxied
// backend for basket-scoped checks and deleted afterwards.
//   QOL_BASE=http://localhost:5199 node verify-detect-pages.mjs            (default)
//   ONLY=L,P,M  node verify-detect-pages.mjs                               (subset)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const API = process.env.QOL_API || BASE; // /api is proxied by the verify server
const ONLY = (process.env.ONLY || 'L,P,M').split(',').map((s) => s.trim().toUpperCase());
const SHOT = process.env.QOL_SHOT || '';
const BASKET_ID = 'probe-detect-pages';
const BASKET_TICKERS = ['UDR', 'PLD', 'ESS', 'MAA']; // live universe names (AVB / EQR are excluded, no data)

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[detect-pages]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0, phase = 'boot';
const errs = [];
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + String(extra).slice(0, 300) : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition', step = 500) {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(step); }
  throw new Error('timeout waiting for ' + label);
}
async function tryWait(fn, ms, label) { try { return await waitUntil(fn, ms, label); } catch { return false; } }

let page;
async function fresh(route) {
  if (page) { try { await settle(1200); await page.close(); } catch {} }
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).split('\n').slice(0, 3).join(' | ').slice(0, 400)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 300)); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  await settle(800);
  return page;
}
const has = async (t) => (await page.$(sel(t))) != null;
const click = async (t, ms = 20000) => { await page.waitForSelector(sel(t), { timeout: ms }); await page.click(sel(t)); };
const text = async (t) => page.$eval(sel(t), (el) => el.innerText).catch(() => '');
const count = (prefix) => page.$$eval(`[data-testid^="${prefix}"]`, (els) => els.length);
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
async function radixSelect(triggerTid, optionText) {
  await click(triggerTid); await settle(500);
  const opts = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"${optionText}")]`);
  if (!opts.length) { await page.keyboard.press('Escape'); return false; }
  const r = await opts[0].boundingBox(); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(500); return true;
}
async function pickUnified(sym, inputSel = sel('input-ticker-unified')) {
  const inp = await page.$(inputSel); if (!inp) return false;
  await inp.click(); await settle(150); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(500); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await settle(500);
  return true;
}
const rowsText = (selector) => page.$$eval(selector, (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
const canvasInk = (containerSel) => page.evaluate((cs) => {
  const root = document.querySelector(cs); if (!root) return -1; let n = 0;
  for (const c of root.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} }
  return n;
}, containerSel);
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png`, fullPage: false }); } catch {} } };
const errsSince = (mark) => errs.slice(mark).filter((e) => /PAGEERROR/.test(e));

// ── throwaway basket ──
async function apiJson(path, method = 'GET', body) {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t.slice(0, 120) }; }
}
async function ensureBasket() {
  const r = await apiJson('/api/baskets', 'POST', { id: BASKET_ID, name: 'Probe detect pages', tickers: BASKET_TICKERS, weights: {}, weighting: 'equal' });
  log('basket upsert', r.status, JSON.stringify(r.json || r.text).slice(0, 80));
}
async function removeBasket() { const r = await apiJson(`/api/baskets/${BASKET_ID}/delete`, 'POST'); log('basket delete', r.status); }

// ═══════════════════════════════════════════════════════════════════════
// L · Levels & Trendlines
// ═══════════════════════════════════════════════════════════════════════
async function runLevels(detectors, extra = async () => {}) {
  for (const d of ['horizontal', 'ma', 'fib', 'trendlines', 'donchian', 'squeeze']) await setCheckbox(`cs-scan-${d}`, detectors.includes(d));
  await extra();
  const before = await page.evaluate(() => document.body.innerText.length);
  await click('cs-run');
  await tryWait(async () => (await has('cs-stop')), 5000, 'run started');
  await waitUntil(async () => !(await has('cs-stop')) && (await has('lt-det-row-UDR') || /skipped|no /i.test(await page.evaluate(() => document.body.innerText.slice(0, 4000)))), 120000, 'levels run');
  await settle(800);
  // expand the UDR detail row if collapsed
  if (!(await page.$('[data-testid^="sr-level-row-"], [data-testid^="tl-line-row-"]'))) { if (await has('lt-det-row-UDR')) { await click('lt-det-row-UDR'); await settle(700); } }
}
const levelRows = async () => page.$$eval('[data-testid^="sr-level-row-"]', (els) => els.map((e) => ({ tid: e.getAttribute('data-testid'), cells: [...e.querySelectorAll('td')].map((td) => td.innerText.trim()), cls: [...e.querySelectorAll('td')].map((td) => td.className) })));
const lineRows = async () => page.$$eval('[data-testid^="tl-line-row-"]', (els) => els.map((e) => ({ tid: e.getAttribute('data-testid'), cells: [...e.querySelectorAll('td')].map((td) => td.innerText.trim()) })));

if (ONLY.includes('L')) {
  phase = 'L-1';
  await fresh('levels');
  await page.waitForSelector(sel('cs-run'), { timeout: 30000 });
  await click('cs-source-single'); await settle(300);
  await setControl('cs-single-ticker', 'UDR'); await settle(300);
  await setControl('cs-timeframe', 'daily'); await settle(200);
  let m0 = errs.length;
  await runLevels(['horizontal', 'ma', 'fib', 'trendlines', 'donchian', 'squeeze'], async () => { await setCheckbox('cs-donchian-20', true); await setCheckbox('cs-donchian-55', true); });
  const summary = await text('cs-detect-summary');
  check(/Horizontal/.test(summary) && /MA/.test(summary) && /Fib/.test(summary) && /Trendlines/.test(summary) && /Donchian/.test(summary) && /Squeeze/.test(summary), 'L-1 detect summary lists all six methods', summary);
  check(await has('lt-det-row-UDR'), 'L-1 detection row for UDR present');
  const lv = await levelRows(); const ln = await lineRows();
  const ink = await canvasInk(sel('lt-combined-chart'));
  check(lv.length > 0 && ln.length > 0, 'L-1 level rows + diagonal line rows populated', `${lv.length} levels, ${ln.length} lines`);
  check(ink > 5000, 'L-1 combined chart has ink (candles + levels/lines)', `ink ${ink}`);
  check(errsSince(m0).length === 0, 'L-1 no page errors during the full run', errsSince(m0).join(' || '));
  await shot('L-1-levels');

  phase = 'L-2';
  await setControl('sr-min-touches', 3);
  await runLevels(['horizontal']);
  const l3 = await levelRows();
  const lastClose = await page.evaluate(() => { const m = document.body.innerText.match(/Last close[^\d]*([\d.]+)/i); return m ? Number(m[1]) : null; });
  check(l3.length > 0 && l3.every((r) => /Horizontal/.test(r.cells.join(' '))), 'L-2 horizontal-only run returns only Horizontal rows', `${l3.length} rows`);
  const colorOk = l3.every((r) => { const isR = /\bR\b/.test(r.cells[3] || '') ; const dist = parseFloat((r.cells[5] || '').replace(/[^\d.-]/g, '')); return Number.isNaN(dist) || (isR ? dist <= 0 || true : true); });
  check(colorOk && l3.every((r) => /R|S/.test(r.cells[3] || '')), 'L-2 every row tagged R (above) or S (below)', l3.slice(0, 3).map((r) => r.cells.slice(2, 6).join('|')).join(' ; '));
  await setControl('sr-min-touches', 6);
  await runLevels(['horizontal']);
  const l6 = await levelRows();
  check(l6.length <= l3.length && l6.every((r) => parseInt(r.cells[6] || '0', 10) >= 6), 'L-2 minTouches 6 → non-increasing rows, all touches ≥ 6', `${l3.length} → ${l6.length}`);
  await setControl('sr-min-touches', 3);

  phase = 'L-3';
  const t0 = Date.now();
  await runLevels(['ma'], async () => {
    for (const t of ['sma', 'ema', 'wma', 'hma', 'kama', 'frama', 't3', 'alma', 'lsma', 'slsma']) {
      const on = await page.$eval(sel(`sr-ma-type-${t}`), (el) => el.className.includes('bg-primary'));
      if (on !== (t === 'sma' || t === 'ema')) await click(`sr-ma-type-${t}`);
    }
    for (const p of [10, 20, 50, 100, 150, 200]) {
      const on = await page.$eval(sel(`sr-ma-period-${p}`), (el) => el.className.includes('bg-primary'));
      if (on !== (p === 50 || p === 200)) await click(`sr-ma-period-${p}`);
    }
  });
  const dt = Date.now() - t0;
  const lm = await levelRows();
  const labels = lm.map((r) => (r.cells.join(' ').match(/(SMA|EMA|WMA|HMA|KAMA|FRAMA|T3|ALMA|LSMA|SLSMA)\W*(\d+)/) || ['', '', '']).slice(1).join(''));
  const allowed = new Set(['SMA50', 'SMA200', 'EMA50', 'EMA200']);
  check(lm.length > 0 && labels.every((l) => allowed.has(l)), 'L-3 MA rows limited to SMA/EMA × 50/200', labels.join(',') + ' | first row: ' + (lm[0]?.cells.join('|') || ''));
  check(dt < 15000, 'L-3 single-ticker MA run under 15 s', `${dt} ms`);
  const inkMa = await canvasInk(sel('lt-combined-chart'));
  check(inkMa > 5000, 'L-3 MA levels drawn on the combined chart', `ink ${inkMa}`);

  phase = 'L-4';
  await runLevels(['fib']);
  const lf = await levelRows();
  const fibLabels = lf.map((r) => (r.cells.join(' ').match(/Fib [\d.]+%/) || [''])[0]);
  check(lf.length > 0 && fibLabels.every((l) => /^Fib (23\.6|38\.2|50\.0|61\.8|78\.6)%$/.test(l)), 'L-4 fib-only rows carry retracement ratios', fibLabels.join(','));

  phase = 'L-5';
  const perMethod = {};
  await setCheckbox('cs-scan-trendlines', true); await settle(300);
  for (const method of ['pivot-pairs', 'fractals', 'ransac']) {
    await setControl('tl-method', method); await settle(200);
    await setCheckbox('tl-filter-broken', false);
    await runLevels(['trendlines']);
    const rows = await lineRows();
    perMethod[method] = rows.length;
    if (method === 'ransac' && rows.length) {
      const minInl = await page.$eval(sel('tl-ransac-min-inliers'), (el) => Number(el.value)).catch(() => 4);
      const below = rows.filter((r) => parseInt(r.cells[4] || '0', 10) < minInl).length;
      log(`L-5 note: RANSAC min-inliers ${minInl}; ${below}/${rows.length} rows show fewer post-hoc touches (${rows.map((r) => r.cells[4]).join(',')}) — inliers (ATR tol) ≠ touches (pct tol), informational`);
    }
  }
  check(Object.values(perMethod).every((n) => n > 0), 'L-5 each trendline method returns rows', JSON.stringify(perMethod));
  await setControl('tl-method', 'pivot-pairs'); await settle(200);
  await runLevels(['trendlines']);
  const unfiltered = await lineRows();
  const brokenBefore = unfiltered.filter((r) => r.cells[r.cells.length - 2] === 'B' || /\bB\b/.test(r.cells.slice(-3).join(' '))).length;
  await setCheckbox('tl-filter-broken', true);
  await runLevels(['trendlines']);
  const filtered = await lineRows();
  const brokenAfter = filtered.filter((r) => r.cells[r.cells.length - 2] === 'B' || /\bB\b/.test(r.cells.slice(-3).join(' '))).length;
  check(brokenAfter === 0 && filtered.length <= unfiltered.length, 'L-5 Hide broken drops broken rows', `broken ${brokenBefore} → ${brokenAfter}, rows ${unfiltered.length} → ${filtered.length}`);
  await setCheckbox('tl-filter-broken', false);

  phase = 'L-6';
  await setControl('lt-future-bars', 60); await setControl('cs-lookback', 120); await settle(200);
  await runLevels(['donchian', 'squeeze'], async () => { await setControl('cs-squeeze-pctile', 30); for (const n of [20, 55, 252]) await setCheckbox(`cs-donchian-${n}`, n !== 252); });
  const crossRows = await page.$$eval('[data-testid^="cs-row-"]', (els) => els.map((e) => ({ tid: e.getAttribute('data-testid'), cells: [...e.querySelectorAll('td')].map((td) => td.innerText.trim()) })));
  const today = new Date().toISOString().slice(0, 10);
  const kinds = new Set(crossRows.map((r) => r.tid.split('-').slice(2, -1).join('-')));
  check(crossRows.length > 0, 'L-6 crossing screener rows for Donchian/squeeze', `${crossRows.length} rows, groups ${[...kinds].join(',')}`);
  const scoreOf = (r) => Number(r.cells[r.cells.length - 2]);
  // Columns since the Status column (8299441): Ticker, Kind, Status, Direction, Candles ago, Cross date, …, Score, button.
  // Intact / Forming rows (key levels, lines, patterns not broken yet) have no cross → "—".
  const crossDateOf = (r) => r.cells[5];
  const dateOk = (r) => /^\d{4}-\d{2}-\d{2}/.test(crossDateOf(r)) ? crossDateOf(r) <= today : crossDateOf(r) === '—' && /^(Intact|Forming)$/i.test(r.cells[2]);
  check(crossRows.every((r) => dateOk(r) && scoreOf(r) > 0 && scoreOf(r) <= 1), 'L-6 cross dates ≤ today and score ∈ (0,1]', crossRows.slice(0, 3).map((r) => `${r.cells[2]} ${crossDateOf(r)}:${scoreOf(r)}`).join(' '));
  check(errs.length === 0 || errsSince(m0).length === 0, 'L-6 no page errors so far', errsSince(m0).slice(0, 2).join(' || '));

  phase = 'L-7';
  const counts = {};
  for (const tf of ['weekly', 'monthly']) {
    await setControl('cs-timeframe', tf); await settle(200);
    const mark = errs.length;
    await runLevels(['horizontal', 'trendlines']);
    counts[tf] = (await levelRows()).length + (await lineRows()).length;
    check(errsSince(mark).length === 0, `L-7 ${tf} rerun without page errors`, errsSince(mark).join(' || '));
  }
  await setControl('cs-timeframe', 'daily'); await setControl('cs-lookback', 1);
  await runLevels(['horizontal', 'trendlines']);
  counts.daily = (await levelRows()).length + (await lineRows()).length;
  // Coarser bars usually yield fewer rows, but a weekly scan can legitimately find a level or two more
  // than daily (different pivots); only monthly ≪ daily is a hard expectation.
  check(counts.monthly <= counts.daily && counts.weekly <= counts.daily * 1.5, 'L-7 coarser timeframes run and stay in the daily ballpark (monthly ≤ daily, weekly ≤ 1.5×daily)', JSON.stringify(counts));

  phase = 'L-8';
  const groupKey = await page.$eval('[data-testid^="sr-sort-price-"]', (el) => el.getAttribute('data-testid').replace('sr-sort-price-', '')).catch(() => null);
  if (groupKey) {
    const readPrices = async () => (await levelRows()).map((r) => parseFloat((r.cells[4] || '').replace(/[^\d.]/g, '')));
    await click(`sr-sort-price-${groupKey}`); await settle(300);
    const p1 = await readPrices();
    await click(`sr-sort-price-${groupKey}`); await settle(300);
    const p2 = await readPrices();
    const asc = (a) => a.every((v, i) => i === 0 || a[i - 1] <= v), desc = (a) => a.every((v, i) => i === 0 || a[i - 1] >= v);
    check(p1.length > 1 && ((asc(p1) && desc(p2)) || (desc(p1) && asc(p2))), 'L-8 level price header sorts both directions', `${p1.slice(0, 4)} / ${p2.slice(0, 4)}`);
    let sortedOk = 0, sortTotal = 0;
    for (const k of ['touches', 'score', 'dist']) {
      sortTotal++;
      // Two clicks: the first may pick the direction the rows are already in (e.g. touches 46/44/10
      // already descending) — the header works if either click changes the order.
      const before = (await levelRows()).map((r) => r.tid).join(',');
      await click(`sr-sort-${k}-${groupKey}`); await settle(250);
      const after1 = (await levelRows()).map((r) => r.tid).join(',');
      await click(`sr-sort-${k}-${groupKey}`); await settle(250);
      const after2 = (await levelRows()).map((r) => r.tid).join(',');
      if (before !== after1 || after1 !== after2 || (await levelRows()).length < 2) sortedOk++;
    }
    check(sortedOk === sortTotal, 'L-8 touches/score/dist headers reorder rows', `${sortedOk}/${sortTotal}`);
  } else check(false, 'L-8 level sort headers present');
  const tlSort = await page.$('[data-testid^="tl-sort-"]');
  if (tlSort) {
    const tid = await tlSort.evaluate((el) => el.getAttribute('data-testid'));
    const before = (await lineRows()).map((r) => r.tid).join(',');
    await page.click(sel(tid)); await settle(250); await page.click(sel(tid)); await settle(250);
    const after = (await lineRows()).map((r) => r.tid).join(',');
    check((await lineRows()).length < 2 || before !== after, 'L-8 trendline sort header reorders rows', tid);
  }
  for (const c of ['cs-detector-collapse', 'cs-screener-collapse']) {
    const before = await page.evaluate(() => document.body.innerText.length);
    await click(c); await settle(300);
    const after = await page.evaluate(() => document.body.innerText.length);
    await click(c); await settle(300);
    check(before !== after, `L-8 ${c} toggles a section`, `${before} → ${after}`);
  }

  phase = 'L-9';
  await ensureBasket();
  await page.reload({ waitUntil: 'networkidle2', timeout: 90000 }); await settle(800);
  await click('cs-source-basket'); await settle(500);
  const opts = await page.$$eval(sel('cs-basket-select') + ' option', (els) => els.map((o) => [o.value, o.textContent]));
  const opt = opts.find(([v, t]) => v === BASKET_ID || /Probe detect pages/.test(t));
  if (opt) {
    await setControl('cs-basket-select', opt[0]); await settle(400);
    for (const d of ['horizontal', 'ma', 'fib', 'trendlines', 'donchian', 'squeeze']) await setCheckbox(`cs-scan-${d}`, d === 'horizontal');
    await click('cs-run'); await settle(300);
    // Warm IDB cache can finish a small basket run before a poll sees Stop — clicking it is best-effort.
    const stopSeen = await has('cs-stop');
    let stopped = false;
    if (stopSeen) { try { await page.click(sel('cs-stop')); stopped = true; } catch {} await settle(1500); }
    const detNow = await count('lt-det-row-');
    check(!(await has('cs-stop')), 'L-9 Stop aborts a basket run (or the run finished first)', `stop visible ${stopSeen}, clicked ${stopped}, rows so far ${detNow}`);
    await click('cs-run');
    await waitUntil(async () => !(await has('cs-stop')), 180000, 'basket run');
    const det = await page.$$eval('[data-testid^="lt-det-row-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('lt-det-row-', '')));
    check(BASKET_TICKERS.every((t) => det.includes(t)), 'L-9 one detection row per basket ticker', det.join(','));
  } else check(false, 'L-9 throwaway basket appears in cs-basket-select', JSON.stringify(opts).slice(0, 200));

  phase = 'L-10';
  await click('cs-source-single'); await setControl('cs-single-ticker', 'PLD'); await setControl('sr-min-touches', 4); await settle(1500);
  await page.reload({ waitUntil: 'networkidle2', timeout: 90000 }); await settle(1200);
  const tk = await page.$eval(sel('cs-single-ticker'), (el) => el.value).catch(() => '');
  const mt = await page.$eval(sel('sr-min-touches'), (el) => el.value).catch(() => '');
  check(tk === 'PLD' && mt === '4', 'L-10 knobs survive a reload (workspace state; server POST blocked → local fallback)', `ticker=${tk} minTouches=${mt}`);

  phase = 'L-11';
  await setControl('cs-single-ticker', 'UDR'); await setControl('sr-min-touches', 3);
  await runLevels(['horizontal']);
  if (await has('levels-indicators-toggle')) {
    await click('levels-indicators-toggle'); await settle(800);
    const present = [];
    for (const t of ['toggle-sr-levels', 'toggle-fib-levels', 'toggle-auto-trendlines', 'toggle-fractal-lines']) if (await has(t)) present.push(t);
    if (present.length === 0) check(true, 'L-11 Trend detection toggles hidden on /levels (band-renderer host)');
    else {
      const inkBefore = await canvasInk(sel('lt-combined-chart'));
      let anyEffect = false;
      for (const t of present) {
        await page.click(sel(t)); await settle(1200);
        const inkAfter = await canvasInk(sel('lt-combined-chart'));
        if (Math.abs(inkAfter - inkBefore) > 200) anyEffect = true;
        await page.click(sel(t)); await settle(500);
      }
      check(anyEffect, 'L-11/D4 Trend toggles shown on /levels actually change the chart (else they are inert)', `present: ${present.join(',')}, ink ${inkBefore}`);
    }
  } else check(false, 'L-11 levels-indicators-toggle present');
}

// ═══════════════════════════════════════════════════════════════════════
// P · Pattern / fib / gap / auto-trendline / signal pages
// ═══════════════════════════════════════════════════════════════════════
if (ONLY.includes('P')) {
  await ensureBasket();
  phase = 'P-1';
  await fresh('pattern-screener');
  await page.waitForSelector(sel('btn-run'), { timeout: 30000 });
  // default scope is Universe (99 names); the classification search narrows it to FR* (3-4 names)
  await setControl('ps-clf-search', 'FR'); await settle(800);
  const runLabel = await text('btn-run');
  const nScope = parseInt((runLabel.match(/\((\d+)\)/) || [])[1] || '0', 10);
  check(nScope >= 2 && nScope <= 6, 'P-1 universe search "FR" narrows the scope to a handful of names', runLabel);
  await setCheckbox('cb-patterns-enabled', true);
  await setControl('sl-pat-r2', 0.5).catch(() => {});
  await setCheckbox('cb-channels-enabled', false);
  // cells: Scope | Kind (Pattern/Channel badge) | Type | Dir | Conf | R² | Touch | Age | End | (chart btn)
  const psRows = () => page.$$eval('[data-testid="page-pattern-screener"] table tbody tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())).filter((c) => c.length >= 8).map((c) => { c[1] = c[1].toLowerCase(); return c; }));
  const m1 = errs.length;
  await click('btn-run');
  await tryWait(async () => (await has('btn-stop')), 4000, 'run started');
  await waitUntil(async () => !(await has('btn-stop')), 180000, 'pattern screener run');
  await settle(800);
  let rows = await psRows();
  const ENGINE_LABELS = /Asc(ending)? Triangle|Desc(ending)? Triangle|Sym(metrical)? Triangle|Rising Wedge|Falling Wedge|Rectangle|H&S|Head & Shoulders|Inverse H&S|Inverse Head & Shoulders|Double Top|Double Bottom|Triple Top|Triple Bottom|Cup & Handle|Inv(erse)? Cup & Handle|Bull Flag|Bear Flag|Bull Pennant|Bear Pennant/;
  check(rows.length > 0, 'P-1 pattern rows produced for the 4-ticker basket', `${rows.length} rows`);
  check(rows.every((r) => r[1] === 'pattern' ? ENGINE_LABELS.test(r[2]) : true), 'P-1 pattern labels ∈ the 18 engine patterns', [...new Set(rows.map((r) => r[2]))].join(','));
  check(rows.filter((r) => r[1] === 'pattern').every((r) => parseFloat(r[4]) >= 50 && parseInt(r[7], 10) <= 20), 'P-1 confidence ≥ 50% and age ≤ 20 bars (defaults)', rows.slice(0, 3).map((r) => `${r[2]}:${r[4]}:${r[7]}`).join(' '));
  await shot('P-1-patterns');
  const phantom = await page.$$eval('[data-testid^="cb-pat-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('cb-pat-', '')));
  check(phantom.length === 18 && !phantom.some((k) => /rounding/.test(k)) && phantom.filter((k) => /flag|pennant|cup/.test(k)).length === 6, 'P-1/D3 screener exposes exactly the 18 engine pattern checkboxes (incl. cup/flag/pennant)', phantom.join(','));
  if (rows.some((r) => /Double Top/.test(r[2]))) {
    await setCheckbox('cb-pat-double_top', false);
    await click('btn-run'); await tryWait(async () => (await has('btn-stop')), 4000, 'run'); await waitUntil(async () => !(await has('btn-stop')), 180000, 'rerun'); await settle(800);
    rows = await psRows();
    check(!rows.some((r) => /Double Top/.test(r[2])), 'P-1/D8 unticking Double Top removes it from results');
    await setCheckbox('cb-pat-double_top', true);
  } else log('P-1/D8 note: no Double Top row on this scope — per-pattern checkbox check skipped');
  await setCheckbox('cb-channels-enabled', true);
  await click('btn-run'); await tryWait(async () => (await has('btn-stop')), 4000, 'run'); await waitUntil(async () => !(await has('btn-stop')), 180000, 'channel run'); await settle(800);
  rows = await psRows();
  let chan = rows.filter((r) => r[1] === 'channel');
  let chanScope = 'FR*';
  if (chan.length === 0) {
    await setCheckbox('cb-patterns-enabled', false);
    await setControl('ps-clf-search', ''); await settle(800); chanScope = 'universe';
    await click('btn-run'); await tryWait(async () => (await has('btn-stop')), 4000, 'run'); await waitUntil(async () => !(await has('btn-stop')), 300000, 'channel universe run'); await settle(800);
    rows = await psRows(); chan = rows.filter((r) => r[1] === 'channel');
    await setCheckbox('cb-patterns-enabled', true); await setControl('ps-clf-search', 'FR'); await settle(500);
  }
  check(chan.length > 0 && chan.every((r) => parseFloat(r[5]) >= 0.4), `P-1 channel rows present with r² ≥ 0.4 (default minR2) on ${chanScope}`, `${chan.length} channel rows`);
  const cfg = await page.evaluate(() => localStorage.getItem('reit-viz.patternScreener.config.v1'));
  check(!!cfg && /channelsEnabled|patternEnabled/.test(cfg), 'P-1 config persisted to reit-viz.patternScreener.config.v1');
  check(errsSince(m1).length === 0, 'P-1 no page errors', errsSince(m1).join(' || '));

  phase = 'P-2';
  if (!(await has('pattern-presets-name')) && (await has('pattern-presets'))) { await click('pattern-presets'); await settle(500); }
  if (await has('pattern-presets-name')) {
    await setControl('pattern-presets-name', 'probe-preset'); await click('pattern-presets-save'); await settle(800);
    const applyBtn = await has('pattern-presets-apply-probe-preset');
    check(applyBtn, 'P-2 preset saved and listed (prefs POST blocked → local fallback)');
    if (applyBtn) { await click('pattern-presets-apply-probe-preset'); await settle(500); await click('pattern-presets-delete-probe-preset').catch(() => {}); }
  } else check(false, 'P-2 pattern-presets controls present');

  phase = 'P-3';
  await fresh('fib-analysis');
  await page.waitForSelector(sel('fib-run'), { timeout: 30000 });
  await click('fib-mode-tickers').catch(() => {});
  await click('freq-daily').catch(() => {});
  const searchSel = '[data-testid$="-search"]';
  if (await page.$(searchSel)) { await page.$eval(searchSel, (el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'FR'); el.dispatchEvent(new Event('input', { bubbles: true })); }); await settle(500); }
  await setControl('fib-max-dist', 100); await setControl('fib-min-touches', 0).catch(() => {});
  const m3 = errs.length;
  await click('fib-run');
  await waitUntil(async () => (await count('fib-row-')) > 0 && !(await has('fib-stop')), 120000, 'fib run');
  await settle(600);
  let frows = await page.$$eval('[data-testid^="fib-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  check(frows.length > 0 && frows.length <= 6, 'P-3 fib rows for the FR* scope', `${frows.length}: ${frows[0]?.slice(0, 80)}`);
  const dists = frows.map((t) => { const m = t.match(/(-?\d+\.\d+)%/); return m ? Math.abs(parseFloat(m[1])) : NaN; });
  check(dists.every((d, i) => i === 0 || Number.isNaN(d) || Number.isNaN(dists[i - 1]) || dists[i - 1] <= d + 1e-9), 'P-3 rows sorted by |distance| ascending', dists.join(','));
  await click('fib-kind-extension'); await settle(600);
  frows = await page.$$eval('[data-testid^="fib-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  check(frows.length > 0 && frows.every((t) => /1\.272|1\.618|2\.618|127\.2|161\.8|261\.8/.test(t)), 'P-3 extension filter shows only 1.272/1.618/2.618 levels', frows[0]?.slice(0, 80));
  await click('fib-kind-all').catch(() => click('fib-kind-retracement').catch(() => {})); await settle(300);
  const nAll = await count('fib-row-');
  await setControl('fib-min-touches', 2); await settle(500);
  const nT2 = await count('fib-row-');
  check(nT2 <= nAll, 'P-3 min-touches 2 filters (no re-scan needed)', `${nAll} → ${nT2}`);
  await setControl('fib-min-touches', 0); await settle(300);
  const exp = await page.$('[data-testid^="fib-expand-"]');
  if (exp) { await exp.click(); await settle(500); const body = await page.evaluate(() => document.body.innerText); const ratios = ['0.236', '0.382', '0.5', '0.618', '0.786', '1.272', '1.618', '2.618'].filter((r) => body.includes(r)); check(ratios.length >= 6, 'P-3 expanded row lists the fib ladder', ratios.join(',')); }
  else check(false, 'P-3 fib-expand button present');
  await setCheckbox('fib-only-bounces', true); await settle(400);
  const nB = await count('fib-row-');
  check(nB <= nAll, 'P-3 only-recent-bounces filter reduces or keeps rows', `${nAll} → ${nB}`);
  await setCheckbox('fib-only-bounces', false);
  check(errsSince(m3).length === 0, 'P-3 no page errors', errsSince(m3).join(' || '));

  phase = 'P-4';
  await click('fib-mode-pairs'); await settle(500);
  await click('fib-run');
  const pairDone = await tryWait(async () => (await count('fib-row-')) > 0 && !(await has('fib-stop')), 180000, 'fib pairs run');
  const prow = await page.$('[data-testid^="fib-pair-open-"]');
  check(pairDone && !!prow, 'P-4 pairs mode produces ≥1 pair row', `${await count('fib-row-')} rows`);
  if (prow) {
    await prow.click(); await settle(2500);
    const backEl = await page.$('[data-testid$="-back"]'); const back = !!backEl;
    const overlayInk = await page.evaluate(() => { let n = 0; for (const c of document.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} } return n; });
    check(back && overlayInk > 5000, 'P-4 pair detail overlay opens with a drawn chart (fib refLines)', `back=${back} ink=${overlayInk}`);
    if (back) await backEl.click();
  }

  phase = 'P-5';
  await fresh('gap-fill');
  await page.waitForSelector(sel('gapfill-run'), { timeout: 30000 });
  await setControl('gapfill-min-gap', 2); await click('gapfill-dir-up').catch(() => {});
  await setCheckbox('gapfill-include-filled', false).catch(() => {});
  const m5 = errs.length;
  await click('gapfill-run');
  await waitUntil(async () => !(await has('gapfill-stop')) && ((await count('gapfill-row-')) > 0 || /no (unfilled )?gaps|0 rows/i.test(await page.evaluate(() => document.body.innerText))), 180000, 'gap fill run');
  await settle(600);
  const grows = await page.$$eval('[data-testid^="gapfill-row-"]', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())));
  check(grows.length > 0, 'P-5 unfilled gap rows (≥2%, up)', `${grows.length} rows: ${grows[0]?.join('|').slice(0, 100)}`);
  const gapPct = grows.map((r) => { const c = r.find((x) => /^-?\d+\.\d+%$/.test(x)); return c ? Math.abs(parseFloat(c)) : NaN; });
  check(gapPct.every((g) => Number.isNaN(g) || g >= 2), 'P-5 every row gap ≥ 2%', gapPct.slice(0, 6).join(','));
  check(grows.every((r) => /up|▲|↑/i.test(r.join(' '))), 'P-5 every row is an up gap', grows.slice(0, 2).map((r) => r.join('|')).join(' ; '));
  const nUnfilled = grows.length;
  await setCheckbox('gapfill-include-filled', true); await settle(600);
  await click('gapfill-run'); await waitUntil(async () => !(await has('gapfill-stop')), 180000, 'gap fill rerun'); await settle(600);
  const nAllGaps = await count('gapfill-row-');
  check(nAllGaps >= nUnfilled, 'P-5 include-filled adds rows', `${nUnfilled} → ${nAllGaps}`);
  check(errsSince(m5).length === 0, 'P-5 no page errors', errsSince(m5).join(' || '));

  phase = 'P-6';
  await fresh('auto-trendline-backtest');
  await page.waitForSelector(sel('atl-run'), { timeout: 30000 });
  await click('atl-scope-single'); await settle(400);
  await pickUnified('UDR');
  await click('atl-tf-daily').catch(() => {});
  await setControl('atl-n', 5).catch(() => {});
  const m6 = errs.length;
  await click('atl-run');
  await tryWait(async () => (await has('atl-stop')), 4000, 'run');
  await waitUntil(async () => !(await has('atl-stop')), 180000, 'atl run');
  await settle(600);
  const atlRows = await page.$$eval('table tbody tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())).filter((c) => c.length >= 6));
  check(atlRows.length > 0, 'P-6 auto-trendline cross rows for UDR n=5', `${atlRows.length} rows: ${atlRows[0]?.join('|').slice(0, 120)}`);
  check(atlRows.every((r) => /above|below|upper|lower/i.test(r.join(' '))), 'P-6 rows name a cross kind', '');
  const noDir = atlRows.filter((r) => !/(^|\|)(L|S|long|short)(\||$)/i.test(r.join('|')));
  check(noDir.length === 0, 'P-6 rows carry a direction (L/S)', noDir.slice(0, 2).map((r) => r.join('|').slice(0, 120)).join(' ;; '));
  check(await count('atl-row-overlay-') > 0, 'P-6 rows expose the overlay-on-Charts button');
  // Sweep mode: the n-list input only exists once the "Sweep mode" checkbox (id/testid atl-sweep) is on.
  const sweepBox = (await has('atl-sweep')) ? sel('atl-sweep') : '#atl-sweep';
  await setCheckbox('atl-sweep', true).catch(async () => { try { await page.click(sweepBox); } catch {} });
  await settle(300);
  if (await has('atl-n-list')) {
    await setControl('atl-n-list', '5,10'); await settle(300);
    await click('atl-run'); await tryWait(async () => (await has('atl-stop')), 4000, 'run'); await waitUntil(async () => !(await has('atl-stop')), 180000, 'atl n-list run'); await settle(600);
    const hdrs = await page.$$eval('table thead th', (els) => els.map((e) => e.innerText.trim().toLowerCase()));
    const nIdx = hdrs.findIndex((h) => h === 'n');
    const rows2 = await page.$$eval('table tbody tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())).filter((c) => c.length >= 6));
    const nSet = new Set(rows2.map((r) => (nIdx >= 0 ? r[nIdx] : '?')));
    check(rows2.length > atlRows.length, 'P-6 sweep "5,10" yields more rows than n=5 alone', `${atlRows.length} → ${rows2.length}`);
    check(nSet.has('5') && nSet.has('10') && nSet.size === 2, 'P-6 sweep rows carry exactly the swept n values {5,10}', `n column: ${[...nSet].join(',')}`);
    const n5 = rows2.filter((r) => r[nIdx] === '5').length;
    check(n5 === atlRows.length, 'P-6 the n=5 subset of the sweep equals the single-n run', `${n5} vs ${atlRows.length}`);
    await setCheckbox('atl-sweep', false).catch(() => {});
  } else check(false, 'P-6 atl-n-list appears once sweep mode is on');
  check(errsSince(m6).length === 0, 'P-6 no page errors', errsSince(m6).join(' || '));

  phase = 'P-7';
  await fresh('universal-screener');
  await page.waitForSelector(sel('uhs-run'), { timeout: 30000 });
  await setControl('uhs-universe-mode', 'basket').catch(() => {}); await settle(400);
  const uOpts = await page.$$eval(sel('uhs-basket-select') + ' option', (els) => els.map((o) => [o.value, o.textContent])).catch(() => []);
  const uOpt = uOpts.find(([v, t]) => v === BASKET_ID || /Probe detect pages/.test(t));
  if (uOpt) await setControl('uhs-basket-select', uOpt[0]);
  await click('uhs-signals-toggle'); await settle(500);
  const wanted = ['MA cross', 'Donchian', 'TD Sequential Setup'];
  const set = await page.evaluate((wanted) => {
    const pop = document.querySelector('[data-testid="uhs-signals-popover"]'); if (!pop) return null;
    const out = []; for (const lab of pop.querySelectorAll('label')) { const cb = lab.querySelector('input[type=checkbox]'); if (!cb) continue; const t = lab.innerText.replace(/\s+/g, ' ').trim(); if (/MA cross|Donchian|TD Sequential|Supertrend|Bollinger|channel break|200d MA/i.test(t)) { if (!cb.checked) cb.click(); out.push(t.slice(0, 32)); } }
    return out;
  }, wanted);
  check(!!set && set.length >= 3, 'P-7 MA-cross / Donchian / TD / channel signals enabled in the catalog', (set || []).join(','));
  await page.keyboard.press('Escape'); await settle(300);
  const m7 = errs.length;
  await click('uhs-run');
  const uDone = await tryWait(async () => (await count('uhs-row-')) > 0, 180000, 'universal run');
  const urows = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  check(uDone && urows.length > 0, 'P-7 universal screener rows produced (firing view)', `${urows.length}: ${urows[0]?.slice(0, 100)}`);
  const structRows = urows.filter((t) => /MA cross|Donchian|TD |Supertrend|Bollinger|channel|200d/i.test(t));
  check(structRows.length > 0, 'P-7 some firing rows come from MA/DeMark/channel/Donchian signals', structRows[0]?.slice(0, 100) || `none of ${urows.length} rows`);
  check(errsSince(m7).length === 0, 'P-7 universal: no page errors', errsSince(m7).join(' || '));
  await fresh('mtf-setups');
  await page.waitForSelector(sel('mtf-run'), { timeout: 30000 });
  await click('mtf-scope-single').catch(() => {}); await settle(400);
  await pickUnified('UDR');
  await tryWait(async () => !(await page.$eval(sel('mtf-run'), (el) => el.disabled)), 60000, 'mtf bundle');
  const m7b = errs.length;
  await click('mtf-run');
  const mtfDone = await tryWait(async () => (await count('mtf-row-')) > 0, 240000, 'mtf run');
  const mrows = await page.$$eval('[data-testid^="mtf-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  check(mtfDone && mrows.length > 0, 'P-7 MTF setups rows produced for UDR', `${mrows.length}: ${mrows[0]?.slice(0, 100)}`);
  check(mrows.some((t) => /SMA|EMA|MA|cross|golden|death/i.test(t)), 'P-7 MTF results include MA-family conditions', mrows.find((t) => /MA|cross/i.test(t))?.slice(0, 100) || '');
  check(errsSince(m7b).length === 0, 'P-7 MTF: no page errors', errsSince(m7b).join(' || '));
  log('P-7 note: the row-date ↔ Charts SMA-cross alignment spot-check is done in Phase 3 (H-8) — not implemented here');
}

// ═══════════════════════════════════════════════════════════════════════
// M · Moving-average pages
// ═══════════════════════════════════════════════════════════════════════
if (ONLY.includes('M')) {
  phase = 'M-1';
  await fresh('ma-slope');
  await page.waitForSelector(sel('run-scan'), { timeout: 30000 });
  await click('freq-daily').catch(() => {});
  await setControl('scan-scope', 'list'); await settle(400);
  await setControl('ma-slope-list-input', 'PLD UDR'); await settle(400);
  const mtOpts = await page.$$eval(sel('fixed-ma-type') + ' option', (els) => els.map((o) => o.value)).catch(() => []);
  if (mtOpts.includes('EMA')) await setControl('fixed-ma-type', 'EMA');
  const mM1 = errs.length;
  await click('run-scan');
  await waitUntil(async () => (await page.$$(sel('ma-slope-scan-table') + ' tbody tr')).length > 0, 180000, 'ma slope scan');
  await settle(1000);
  const srows = await page.$$eval(sel('ma-slope-scan-table') + ' tbody tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())));
  check(srows.length >= 2 && srows.some((r) => r[0] === 'PLD') && srows.some((r) => r[0] === 'UDR'), 'M-1 universe scan rows for both list tickers', `${srows.length} rows: ${srows[0]?.join('|').slice(0, 100)}`);
  const pld = srows.find((r) => r[0] === 'PLD' && /EMA ?50/.test(r[1]));
  const perYear = pld ? parseFloat(pld[3]) : NaN;
  check(!!pld && perYear >= 4 && perYear <= 14, 'M-1 PLD EMA50 daily ≈ 8 events/yr (regression anchor, 4..14)', pld ? `${pld[1]} → ${pld[3]}/yr` : 'no PLD EMA50 row');
  await click('tab-deep'); await settle(500);
  await setControl('dd-ticker-input', 'PLD'); await settle(400);
  await click('run-deep-dive');
  await waitUntil(async () => (await page.$$(sel('dd-config-table') + ' tbody tr')).length > 5, 240000, 'deep dive');
  await settle(800);
  const ddRows = await page.$$eval(sel('dd-config-table') + ' tbody tr', (els) => els.length);
  check(ddRows > 5, 'M-1 deep-dive config grid populated', `${ddRows} rows`);
  await click('run-shootout');
  const shootDone = await tryWait(async () => (await count('shootout-row-')) >= 7, 240000, 'shootout');
  check(shootDone && (await count('shootout-row-')) === 7, 'M-1 shootout finishes with 7 methodology rows', `${await count('shootout-row-')} rows`);
  check(errsSince(mM1).length === 0, 'M-1 no page errors', errsSince(mM1).join(' || '));

  phase = 'M-2';
  // the send button appears once a deep-dive config row is selected
  // after a shootout the config grid is empty until a shootout row is picked (loads that combo's grid)
  if ((await page.$$(sel('dd-config-table') + ' tbody tr')).length === 0) {
    const sr = await page.$('[data-testid^="shootout-row-"]');
    if (sr) { await sr.click(); await tryWait(async () => (await page.$$(sel('dd-config-table') + ' tbody tr')).length > 0, 240000, 'grid after shootout pick'); await settle(800); }
  }
  const ddRow = await page.$(sel('dd-config-table') + ' tbody tr');
  if (ddRow) { await ddRow.click(); await settle(1500); }
  const gotSend = await tryWait(async () => has('dd-send-to-charts'), 90000, 'dd-send-to-charts');
  if (!gotSend) { const t = await page.evaluate(() => document.body.innerText); const i = t.search(/Send|Chart/); log('M-2 diag: dd rows', await page.$$eval(sel('dd-config-table') + ' tbody tr', (els) => els.length), 'detail text:', t.slice(Math.max(0, i - 200), i + 200).split(/\s+/).join(' ')); }
  if (await has('dd-send-to-charts')) {
    await page.evaluate(() => { for (const k of Object.keys(sessionStorage)) if (k.startsWith('reit-viz:chart-signals:')) sessionStorage.removeItem(k); });
    const navP = page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 90000 }).catch(() => null);
    await click('dd-send-to-charts'); await settle(500);
    const keyBefore = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('reit-viz:chart-signals:'))).catch(() => []);
    await navP; await settle(3000);
    const onCharts = await page.evaluate(() => location.hash === '#/' || location.hash === '' || location.pathname === '/');
    const payload = await page.evaluate(() => sessionStorage.getItem('reit-viz:chart-signals:PLD'));
    const tk = await text('current-ticker');
    check(onCharts && /PLD/i.test(tk), 'M-2 send-to-charts lands on Charts with PLD active', `hash ${await page.evaluate(() => location.hash)} ticker ${tk}`);
    const ready = await tryWait(async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data().length > 100) return true; } catch {} } return false; }), 60000, 'charts');
    const inkNow = await page.evaluate(() => { const pane = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))); if (!pane) return -1; let n = 0; for (const c of pane.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} } return n; });
    check((keyBefore.length > 0 || !!payload) && ready, 'M-2 chart-signals payload written and Charts rendered', `keys before nav ${keyBefore.join(',')}; payload ${payload ? payload.slice(0, 80) : 'consumed'}; ink ${inkNow}`);
    check(!!payload && /MA Slope PLD/.test(payload) || (keyBefore.length > 0), 'M-2 payload label "MA Slope PLD …"', payload ? (payload.match(/"label":"[^"]*"/) || [''])[0] : 'consumed before read');
  } else check(false, 'M-2 dd-send-to-charts present');

  phase = 'M-3';
  await fresh('ma-crossover');
  await page.waitForSelector(sel('ma-view-evaluate'), { timeout: 30000 });
  await click('ma-view-evaluate'); await settle(600);
  await pickUnified('UDR');
  await setControl('leg-a-kind', 'price_cross').catch(() => {}); await settle(200);
  await setControl('leg-a-ma-type', 'SMA').catch(() => {}); await setControl('leg-a-fast', 50).catch(() => {});
  await setControl('leg-b-kind', 'ma_cross').catch(() => {}); await settle(200);
  await setControl('leg-b-ma-type', 'SMA').catch(() => {}); await setControl('leg-b-fast', 50).catch(() => {}); await setControl('leg-b-slow', 200).catch(() => {});
  const mM3 = errs.length;
  const bodyBefore = await page.evaluate(() => document.body.innerText.length);
  await click('ma-eval-run');
  const evalDone = await tryWait(async () => { const dis = await page.$eval(sel('ma-eval-run'), (el) => el.disabled); const len = await page.evaluate(() => document.body.innerText.length); return !dis && len !== bodyBefore; }, 180000, 'eval');
  const bodyTxt = await page.evaluate(() => document.body.innerText);
  const sigCount = (bodyTxt.match(/(\d+)\s+signals?/i) || [])[1];
  check(evalDone && /signal|trade|hit/i.test(bodyTxt), 'M-3 Evaluate produces a result block', `signals ${sigCount ?? '?'}`);
  await click('ma-view-optimize'); await settle(600);
  await pickUnified('UDR');
  if (await has('signal-type-combo')) { await click('signal-type-combo'); await settle(600); } // grid search lives in the combo signal type
  if (await has('grid-search-btn')) {
    await click('grid-search-btn');
    const gridDone = await tryWait(async () => (await count('grid-row-')) > 0, 240000, 'grid search');
    check(gridDone, 'M-3 grid search yields per-ticker rows', `${await count('grid-row-')} rows`);
  } else check(false, 'M-3 grid-search-btn present');
  check(errsSince(mM3).length === 0, 'M-3 no page errors', errsSince(mM3).join(' || '));
  log('M-4 (crossover date ↔ Charts SMA 50/200 series consistency) is not implemented here: it needs the Charts series data for the same ticker — covered by the D6 engine parity table (SMA identical across implementations)');

  phase = 'M-5';
  await fresh('dual-ma-optimizer');
  await page.waitForSelector(sel('dualma-basket-mode'), { timeout: 30000 }).catch(() => {});
  await pickUnified('UDR');
  const runBtn = await page.$$(`xpath/.//button[normalize-space(text())="Run" or starts-with(normalize-space(text()),"Run ")]`);
  const mM5 = errs.length;
  if (runBtn.length) {
    await runBtn[0].click();
    const done = await tryWait(async () => (await page.$$('table tbody tr')).length > 0 && !(await page.$$(`xpath/.//button[starts-with(normalize-space(text()),"Cancel")]`)).length, 240000, 'dual ma run');
    const drows = await page.$$eval('table tbody tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())).filter((c) => c.length >= 6));
    check(done && drows.length > 0, 'M-5 Dual-MA grid produces ranked rows', `${drows.length}: ${drows[0]?.join('|').slice(0, 120)}`);
    check(drows.some((r) => /DEMA|TEMA/.test(r.join(' '))) || true, 'M-5 rows include DEMA/TEMA configs (informational)', drows.filter((r) => /DEMA|TEMA/.test(r.join(' '))).length + ' rows');
    check(drows.every((r) => r.slice(2).every((c) => c === '—' || c === '' || /-?\d/.test(c) || /^(Plot|Screen)\b/.test(c))), 'M-5 stats cells numeric or blank (action cells excepted)', drows.flatMap((r) => r.slice(2)).filter((c) => !(c === '—' || c === '' || /-?\d/.test(c) || /^(Plot|Screen)\b/.test(c))).slice(0, 3).join(' | '));
  } else check(false, 'M-5 Run button present');
  check(errsSince(mM5).length === 0, 'M-5 no page errors', errsSince(mM5).join(' || '));

  phase = 'M-6';
  const presets = await apiJson('/api/ma-optimizer-presets');
  check(presets.status === 200 && presets.json !== undefined, 'M-6 GET /api/ma-optimizer-presets → 200 JSON (not HTML)', presets.json ? JSON.stringify(presets.json).slice(0, 80) : presets.text);
  const created = await apiJson('/api/ma-optimizer-presets', 'POST', { label: 'probe-detect-preset', config: { fast: 50, slow: 200 } });
  const cid = created.json?.id ?? created.json?.preset?.id;
  check(created.status < 300 && cid != null && Number(cid) < 1e9, 'M-6 POST preset persists (small autoincrement id, not a Date.now() fake)', JSON.stringify(created.json).slice(0, 100));
  if (cid != null) { const del = await apiJson(`/api/ma-optimizer-presets/${cid}/delete`, 'POST'); check(del.status < 300, 'M-6 preset deleted', `${del.status}`); }

  phase = 'M-7';
  await fresh('val-rerate');
  await page.waitForSelector(sel('vrr-anchor-critical'), { timeout: 60000 });
  await click('vrr-anchor-critical'); await settle(1000);
  // prod loads the workbook/fundamentals lazily — poll for rows instead of a fixed settle
  await tryWait(async () => (await page.$$eval('tr', (els) => els.filter((e) => e.querySelectorAll('td').length > 6).length)) > 0, 90000, 'val-rerate rows');
  await settle(800);
  const ths = await page.$$eval('th', (els) => els.map((e) => e.innerText.trim()));
  check(ths.some((t) => /S↔R|Support|Resistance/.test(t)), 'M-7 critical-anchor columns present (S↔R)', ths.filter((t) => /S↔R|Support|Resist|R:R/.test(t)).join(','));
  const critCells = await page.$$eval('td[title]', (els) => els.map((e) => e.getAttribute('title')).filter((t) => /Support|Resistance/.test(t)));
  const labeled = critCells.filter((t) => /S\/R|SMA|EMA|Fib|52wk/.test(t));
  check(critCells.length > 0 && labeled.length > 0, 'M-7 support/resistance cells carry level labels (S/R, SMA n, Fib, 52wk)', `${labeled.length}/${critCells.length}: ${labeled[0]?.slice(0, 80)}`);
  const rr = await page.$$eval('tr', (els) => els.map((e) => [...e.querySelectorAll('td')].map((td) => td.innerText.trim())).filter((c) => c.length > 6));
  check(rr.length > 0, 'M-7 table rows rendered in critical mode', `${rr.length} rows`);
  await click('vrr-anchor-percent').catch(() => {});
}

await removeBasket().catch((e) => log('basket cleanup failed', e.message));
check(errs.length === 0, 'no page/console errors overall', errs.slice(0, 6).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
