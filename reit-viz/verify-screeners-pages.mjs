// Phase 1 (SP-1..SP-10) of docs/screeners-verify-plan.md — the screener PAGES:
// /screeners hub, /screener (Stock), /universal-screener, /scanner, /setups-screener,
// /pd-screener (P/D section), /ranker.
// Read-only against the backend: prefs/kv/workspaces/custom-charts/classification-overrides
// are blocked at the NETWORK level (no request interception — several pages spawn workers).
// A throwaway basket is created on the proxied backend and deleted afterwards.
//   QOL_BASE=http://localhost:5199 node verify-screeners-pages.mjs                 (default)
//   ONLY=HUB,STOCK,UNI,SCAN,SETUPS,PD,RANKER node verify-screeners-pages.mjs       (subset)
//   QOL_BASE=https://45.63.20.126 NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-screeners-pages.mjs   (prod)
// KIOSK: every navigation carries ?kiosk=1 (real query string, survives hash routing) so App
// never mounts AutoSaveManager — a fresh headless profile otherwise CREATES a new __autosave__
// workspace row on prod (leaked once on 2026-09-28 despite the network-level block).
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const API = process.env.QOL_API || BASE;
const IS_DEV = /localhost|127\.0\.0\.1/.test(BASE);
const ONLY = (process.env.ONLY || 'HUB,STOCK,UNI,SCAN,SETUPS,PD,RANKER').split(',').map((s) => s.trim().toUpperCase());
const SHOT = process.env.QOL_SHOT || '';
const BASKET_ID = 'probe-scr-pages';
const BASKET_NAME = 'Probe scr pages';
const BASKET_TICKERS = ['UDR', 'IRT', 'INVH', 'ESS', 'MAA', 'CPT', 'PLD', 'REXR', 'EGP', 'FR', 'O', 'NNN', 'ADC', 'WELL', 'VTR'];

let lastStep = 'boot';
const step = (label) => { lastStep = label; console.log('[scr-pages]   · ' + label); };
setTimeout(() => { console.log(`[scr-pages] WATCHDOG: no completion after 45 min — phase ${phase}, last step "${lastStep}"`); process.exit(2); }, 45 * 60 * 1000).unref();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[scr-pages]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0, phase = 'boot';
const errs = [];
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + String(extra).slice(0, 300) : '')); };
const note = (msg) => log('NOTE: ' + msg);
async function waitUntil(fn, ms = 60000, label = 'condition', stepMs = 500) {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(stepMs); }
  throw new Error('timeout waiting for ' + label);
}
async function tryWait(fn, ms, label) { try { return await waitUntil(fn, ms, label); } catch { return false; } }

let page;
async function fresh(route, clearStorage = true) {
  if (page) { try { await settle(1200); await page.close(); } catch {} }
  page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).split('\n').slice(0, 3).join(' | ').slice(0, 400)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource|module script/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 300)); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });
  await page.goto(`${BASE}/?kiosk=1#/${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  if (clearStorage) { await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} }); await page.reload({ waitUntil: 'networkidle2', timeout: 90000 }); }
  await settle(800);
  return page;
}
// Same-tab route change that remounts the target (Dashboard drains its hand-off keys on MOUNT).
async function gotoRoute(route) {
  await page.goto('about:blank');
  await page.goto(`${BASE}/?kiosk=1#/${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  await settle(1000);
}
const has = async (t) => (await page.$(sel(t))) != null;
const click = async (t, ms = 20000) => { await page.waitForSelector(sel(t), { timeout: ms }); await page.click(sel(t)); };
const text = async (t) => page.$eval(sel(t), (el) => el.innerText).catch(() => '');
const count = (prefix) => page.$$eval(`[data-testid^="${prefix}"]`, (els) => els.length);
const bodyText = () => page.evaluate(() => document.body.innerText);
const hash = () => page.evaluate(() => window.location.hash);
async function setControl(t, value) {
  await page.$eval(sel(t), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? el : el.querySelector('input,select,textarea');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
// Native <select> by element handle (for testid-less selects): pick the option whose text matches.
async function setNativeSelect(handle, re) {
  return handle.evaluate((el, src) => {
    const r = new RegExp(src, 'i');
    const opt = [...el.options].find((o) => r.test(o.textContent) || r.test(o.value));
    if (!opt) return false;
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, opt.value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, re.source);
}
async function clickButtonByText(re) {
  const handles = await page.$$('button');
  for (const h of handles) { const t = (await h.evaluate((e) => e.innerText)).trim(); if (re.test(t)) { await h.click(); return t; } }
  return null;
}
async function buttonByText(re) {
  const handles = await page.$$('button');
  for (const h of handles) { const t = (await h.evaluate((e) => e.innerText)).trim(); if (re.test(t)) return h; }
  return null;
}
// Radix Select: open the trigger (element handle or testid) and choose the option by text.
async function radixPick(trigger, optionText) {
  const h = typeof trigger === 'string' ? await page.$(sel(trigger)) : trigger;
  if (!h) return false;
  await h.click(); await settle(500);
  let opt = await page.$$(`xpath/.//*[@role="option" and normalize-space(.)="${optionText}"]`);
  const exact = opt.length > 0;
  if (!opt.length) opt = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"${optionText}")]`);
  if (!opt.length) { await page.keyboard.press('Escape'); return false; }
  if (exact) {
    // Exact match: click it directly (typeahead would stop at the first prefix match, e.g. "Probe scr pages 3").
    await opt[0].evaluate((el) => el.scrollIntoView({ block: 'center' })); await settle(200);
    const r0 = await opt[0].boundingBox();
    if (r0) { await page.mouse.click(r0.x + r0.width / 2, r0.y + r0.height / 2); await settle(500); return true; }
  }
  await page.keyboard.type(optionText.slice(0, 12), { delay: 40 }); await settle(300);
  const active = await page.evaluate(() => { const a = document.activeElement; return a && a.getAttribute('role') === 'option' ? a.textContent.trim() : null; });
  if (active && active.toUpperCase().startsWith(optionText.slice(0, 12).toUpperCase())) { await page.keyboard.press('Enter'); await settle(500); return true; }
  await opt[0].evaluate((el) => el.scrollIntoView({ block: 'center' })); await settle(200);
  const r = await opt[0].boundingBox(); if (!r) { await page.keyboard.press('Escape'); return false; }
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(500); return true;
}
// Nth Radix Select trigger (role=combobox) on the page.
const comboboxes = () => page.$$('button[role="combobox"]');
async function pickUnified(sym, index = 0) {
  const inputs = await page.$$(sel('input-ticker-unified'));
  const inp = inputs[index]; if (!inp) return false;
  await inp.click(); await settle(150); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(600); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await settle(500);
  return true;
}
const tableRows = () => page.$$eval('table tbody tr', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter((t) => t.length > 0));
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png`, fullPage: false }); } catch {} } };
const errsSince = (mark) => errs.slice(mark).filter((e) => /PAGEERROR/.test(e));
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
async function chartsArrive(tk, ms = 90000) {
  const ok = await tryWait(async () => (await curTicker()).toUpperCase().startsWith(tk.toUpperCase()) && (await chartReady()), ms, `Charts on ${tk}`);
  await settle(1500);
  return ok;
}
const pairsLegs = () => page.evaluate(() => {
  const v = (t) => { const el = document.querySelector(`[data-testid="${t}"]`); if (!el) return ''; const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); return ((i && i.value) || el.textContent || '').trim().toUpperCase(); };
  const a = v('pairs-ticker-a'), b = v('pairs-ticker-b');
  if (a && b) return [a, b];
  const t = document.body.innerText.slice(0, 3000);
  const m = t.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  return m ? [m[1], m[2]] : null;
});
async function section(id, fn) {
  phase = id; const t0 = Date.now();
  try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 220)); await shot(`scr-${id}-error`); }
  log(`${id} took ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

// ── throwaway basket ──
async function apiJson(path, method = 'GET', body) {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t.slice(0, 120) }; }
}
const SMALL_ID = 'probe-scr-pages-3', SMALL_NAME = 'Probe scr pages 3', SMALL_TICKERS = ['UDR', 'IRT', 'INVH'];
async function ensureBasket() {
  const r = await apiJson('/api/baskets', 'POST', { id: BASKET_ID, name: BASKET_NAME, tickers: BASKET_TICKERS, weights: {}, weighting: 'equal', createdAt: Date.now() }); log('basket upsert', r.status);
  const r2 = await apiJson('/api/baskets', 'POST', { id: SMALL_ID, name: SMALL_NAME, tickers: SMALL_TICKERS, weights: {}, weighting: 'equal', createdAt: Date.now() }); log('small basket upsert', r2.status);
}
async function removeBasket() {
  const r = await apiJson(`/api/baskets/${BASKET_ID}/delete`, 'POST'); log('basket delete', r.status);
  const r2 = await apiJson(`/api/baskets/${SMALL_ID}/delete`, 'POST'); log('small basket delete', r2.status);
}

await ensureBasket();
try {
  // ═══ HUB · SP-1 ═══
  if (ONLY.includes('HUB')) await section('SP-1', async () => {
    await fresh('screeners');
    await page.waitForSelector(sel('all-screeners-page'), { timeout: 30000 });
    const m = errs.length;
    check((await count('all-scr-section-')) === 0 && /Pick screeners/i.test(await bodyText()), 'SP-1 /screeners empty state');
    await click('all-scr-toggle-stock'); await settle(400);
    await click('all-scr-toggle-universal'); await settle(2500);
    const secs = await page.$$eval('[data-testid^="all-scr-section-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('all-scr-section-', '')));
    check(secs.join(',') === 'universal,stock', 'SP-1 two sections mount in REGISTRY order (universal before stock) regardless of click order', secs.join(','));
    await tryWait(() => has('universal-screener-page'), 30000, 'universal mounts');
    check((await has('universal-screener-page')) && (await has('btn-run-screen')), 'SP-1 hub sections mount the full pages (universal page + stock run button)');
    await gotoRoute('pd-screener');
    await page.waitForSelector(sel('all-screeners-page'), { timeout: 30000 });
    check(await has('all-scr-section-pd'), 'SP-1 /pd-screener alias preselects the P/D section (S15)');
    const ok = await tryWait(() => page.$$eval('button', (els) => els.some((b) => /Run screen/.test(b.innerText))), 30000, 'pd mounts');
    check(ok, 'SP-1 P/D section mounts its Run button');
    check(errsSince(m).length === 0, 'SP-1 no page errors', errsSince(m).join(' || '));
  });

  // ═══ STOCK · SP-2..SP-5 ═══
  if (ONLY.includes('STOCK')) await section('SP-2', async () => {
    await fresh('screener');
    await page.waitForSelector(sel('btn-run-screen'), { timeout: 30000 });
    const m = errs.length;
    // basket scope → throwaway basket
    const scoped = await radixPick('basket-scope-select', BASKET_NAME);
    check(scoped, 'SP-2 basket scope set to the throwaway basket');
    await settle(500);
    // Condition: default metric (P/FFO FY2) < 9999 → every ticker with a value matches
    await setControl('input-right-value', 9999); await settle(300);
    step('SP-2 run'); await click('btn-run-screen');
    const done = await tryWait(async () => (await text('text-match-count')) !== '' && !(await has('btn-cancel')), 180000, 'stock screen');
    const mc = await text('text-match-count');
    const mm = mc.match(/(\d+)\s+of\s+(\d+)/);
    const nMatch = mm ? parseInt(mm[1], 10) : 0, nScope = mm ? parseInt(mm[2], 10) : 0;
    check(done && nMatch > 0, 'SP-2 P/FFO FY2 < 9999 on the basket → matches', mc);
    check(nScope > 0 && nScope <= BASKET_TICKERS.length, 'SP-2 scope = basket size', `${nScope} vs ${BASKET_TICKERS.length}`);
    const rows = await page.$$eval('[data-testid^="row-ticker-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('row-ticker-', '')));
    check(rows.length === nMatch, 'SP-2 result rows = match count', `${rows.length}`);
    const first = rows[0];
    // S4: ticker link → Charts on that ticker
    step('SP-2 ticker link'); await click(`link-ticker-${first}`); await settle(800);
    check((await hash()) === '#/', 'SP-2 ticker link navigates to Charts', await hash());
    const arrived = await chartsArrive(first, 90000);
    check(arrived, 'SP-2 Charts current-ticker = the clicked ticker (S4)', `current-ticker=${await curTicker()}`);
    check(errsSince(m).length === 0, 'SP-2 no page errors', errsSince(m).join(' || '));

    // SP-3 RV filter
    phase = 'SP-3';
    await fresh('screener');
    await page.waitForSelector(sel('btn-run-screen'), { timeout: 30000 });
    const m3 = errs.length;
    await radixPick('basket-scope-select', BASKET_NAME); await settle(400);
    await setControl('input-right-value', 9999); await settle(200);
    await click('btn-toggle-rv-filter'); await settle(400);
    check(await has('btn-rv-filter-attractive'), 'SP-3 RV filter panel opens');
    let picked = 'attractive';
    await click('btn-rv-filter-attractive'); await settle(300);
    step('SP-3 run (attractive)'); await click('btn-run-screen');
    await tryWait(async () => !(await has('btn-cancel')) && ((await text('text-match-count')) !== '' || /No tickers|no matches|0 of/i.test(await bodyText())), 240000, 'rv screen');
    await settle(500);
    let labels = await page.$$eval('[data-testid^="rv-label-"]', (els) => els.map((e) => e.innerText.trim()));
    if (labels.length === 0) {
      note('no Attractive rows on this basket → retry with Neutral');
      picked = 'neutral';
      await click('btn-rv-filter-neutral'); await settle(300);
      step('SP-3 run (neutral)'); await click('btn-run-screen');
      await tryWait(async () => !(await has('btn-cancel')) && (await text('text-match-count')) !== '', 240000, 'rv screen 2');
      await settle(500);
      labels = await page.$$eval('[data-testid^="rv-label-"]', (els) => els.map((e) => e.innerText.trim()));
    }
    const body = await bodyText();
    check(!/RV filter failed/i.test(body), 'SP-3 no "RV filter failed" error (S1: client-side verdicts)');
    const want = picked === 'attractive' ? 'Attractive' : 'Neutral';
    check(labels.length > 0 && labels.every((l) => l === want), `SP-3 RV filter keeps only ${want} rows and shows the label`, `${labels.length} rows: ${[...new Set(labels)].join(',')}`);
    const mc3 = (await text('text-match-count')).match(/(\d+)\s+of/);
    check(mc3 && parseInt(mc3[1], 10) === labels.length && labels.length <= nMatch, 'SP-3 filtered count ≤ unfiltered count', `${mc3 && mc3[1]} ≤ ${nMatch}`);
    const pct = await page.$$eval('[data-testid^="rv-prem-pct-"]', (els) => els.map((e) => e.innerText.trim()));
    check(pct.some((p) => /^\d+$/.test(p)), 'SP-3 RV premium-percentile column populated', pct.slice(0, 5).join(','));
    check(errsSince(m3).length === 0, 'SP-3 no page errors', errsSince(m3).join(' || '));

    // SP-4 pairs mode
    phase = 'SP-4';
    await fresh('screener');
    await page.waitForSelector(sel('btn-run-screen'), { timeout: 30000 });
    const m4 = errs.length;
    await radixPick('basket-scope-select', BASKET_NAME); await settle(400);
    await click('btn-mode-pairs'); await settle(500);
    check(await has('btn-run-pairs-screen'), 'SP-4 pairs mode shows the pairs run button');
    step('SP-4 run pairs'); await click('btn-run-pairs-screen');
    const done4 = await tryWait(async () => (await text('text-pairs-count')) !== '' && (await count('row-pair-')) > 0, 240000, 'pairs screen');
    const nPairs = await count('row-pair-');
    check(done4 && nPairs > 0, 'SP-4 pairs screen on the basket returns pair rows', `${nPairs} rows · ${await text('text-pairs-count')}`);
    const pr = await page.$$eval('[data-testid^="row-pair-"]', (els) => els.slice(0, 1).map((e) => e.getAttribute('data-testid').replace('row-pair-', '')));
    const [pa, pb] = (pr[0] || '').split('-');
    step('SP-4 pair row click'); await page.click(sel(`row-pair-${pr[0]}`)); await settle(1500);
    check(/^#\/pairs/.test(await hash()), 'SP-4 pair row click navigates to /pairs (S5)', await hash());
    await tryWait(() => has('pairs-page'), 30000, 'pairs page');
    const legs = await tryWait(async () => { const l = await pairsLegs(); return l && l[0] === pa && l[1] === pb; }, 30000, 'legs');
    check(legs, 'SP-4 /pairs shows the clicked legs', `${JSON.stringify(await pairsLegs())} vs ${pa}/${pb}`);
    check(errsSince(m4).length === 0, 'SP-4 no page errors', errsSince(m4).join(' || '));

    // SP-5 Pair Combo
    phase = 'SP-5';
    await fresh('screener');
    await page.waitForSelector(sel('btn-run-screen'), { timeout: 30000 });
    const m5 = errs.length;
    await click('btn-mode-pairCombo'); await settle(600);
    check(await has('screener-paircombo'), 'SP-5 Pair Combo mode renders its leg picker (S16: no blank body)');
    check((await has('btn-run-pairs-screen')) && (await has('input-pairs-min-corr')), 'SP-5 Pair Combo shows the pairs controls');
    check(await has('input-ticker-unified'), 'SP-5 pair-combo add-leg picker present');
    for (const t of ['UDR', 'IRT', 'INVH']) { await pickUnified(t, 0); await settle(400); }
    const nLegs = await page.$$eval('[data-testid^="reit-viz:screener:paircombo-leg-"]:not([data-testid*="leg-remove-"])', (els) => els.length);
    check(nLegs === 3, 'SP-5 three legs added', `${nLegs}`);
    check(/3 pairs/.test(await text('screener-paircombo')), 'SP-5 3 legs → 3 pairs', (await text('screener-paircombo')).slice(0, 80));
    step('SP-5 run combo'); await click('btn-run-pairs-screen');
    await tryWait(async () => (await text('text-pairs-count')) !== '' && !(await has('btn-cancel')), 180000, 'combo screen');
    const nCombo = await count('row-pair-');
    check(nCombo > 0 && nCombo <= 3, 'SP-5 Pair Combo run returns only the leg-set pairs', `${nCombo} rows · ${await text('text-pairs-count')}`);
    const ids = await page.$$eval('[data-testid^="row-pair-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('row-pair-', '')));
    check(ids.every((id) => id.split('-').every((l) => ['UDR', 'IRT', 'INVH'].includes(l))), 'SP-5 combo rows are drawn from the leg set', ids.join(','));
    check(errsSince(m5).length === 0, 'SP-5 no page errors', errsSince(m5).join(' || '));
  });

  // ═══ UNI · SP-6 ═══
  if (ONLY.includes('UNI')) await section('SP-6', async () => {
    await fresh('universal-screener');
    await page.waitForSelector(sel('uhs-run'), { timeout: 30000 });
    const m = errs.length;
    await setControl('uhs-universe-mode', 'basket'); await settle(400);
    await tryWait(() => has('uhs-basket-select'), 10000, 'basket select');
    await setControl('uhs-basket-select', BASKET_ID); await settle(500);
    const uc = await text('uhs-universe-count');
    check(new RegExp(`\\b${BASKET_TICKERS.length}\\b`).test(uc), 'SP-6 universe count = basket size', uc);
    await click('uhs-signals-toggle'); await settle(300);
    check((await has('uhs-signals-popover')) && (await has('uhs-signals-reset')), 'SP-6 signals popover + Reset to defaults');
    await page.keyboard.press('Escape'); await click('uhs-signals-toggle'); await settle(200);
    step('SP-6 run'); await click('uhs-run');
    await settle(1500);
    const done = await tryWait(async () => (await count('uhs-row-')) > 0 && !/Cancel/.test(await text('uhs-run')), 300000, 'universal sweep');
    const n = await count('uhs-row-');
    check(done && n > 0, 'SP-6 universal sweep on the basket produces qualified rows', `${n} rows`);
    const rows = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.slice(0, 40).map((e) => ({ key: e.getAttribute('data-testid').replace('uhs-row-', ''), txt: e.innerText.replace(/\s+/g, ' ').slice(0, 120) })));
    const single = rows.find((r) => !r.key.includes('/'));
    check(!!single, 'SP-6 a single-mode row exists', rows[0] && rows[0].txt);
    const key = single ? single.key : rows[0].key;
    const chartBtn = await has(`uhs-chart-${key}`);
    check(chartBtn, 'SP-6 single row has a chart button');
    const tk = key.split('|')[0];
    step('SP-6 chart hand-off'); await click(`uhs-chart-${key}`); await settle(800);
    check((await hash()) === '#/', 'SP-6 chart button navigates to Charts', await hash());
    const arrived = await chartsArrive(tk, 90000);
    check(arrived, 'SP-6 Charts lands on the row ticker', `${await curTicker()} vs ${tk}`);
    const badge = await tryWait(async () => /Signals/i.test(await text('clear-chart-signals')), 20000, 'signals badge');
    check(badge, 'SP-6 Charts shows the "Signals (N)" badge for the emitted signals', await text('clear-chart-signals'));
    check(errsSince(m).length === 0, 'SP-6 no page errors', errsSince(m).join(' || '));

    // pair mode (S7): 3-ticker basket → 3 pairs; loosen qualification so a pair row exists.
    phase = 'SP-6p';
    await fresh('universal-screener');
    await page.waitForSelector(sel('uhs-run'), { timeout: 30000 });
    const mp = errs.length;
    await setControl('uhs-universe-mode', 'basket'); await settle(300);
    await setControl('uhs-basket-select', SMALL_ID); await settle(300);
    await click('uhs-mode-pair'); await settle(400);
    await setControl('uhs-hit-threshold', 0); await settle(150);
    const labelInput = async (re, v) => page.evaluate(([src, v]) => {
      const lab = [...document.querySelectorAll('label')].find((l) => new RegExp(src).test(l.textContent)); const i = lab && lab.querySelector('input'); if (!i) return false;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(i, String(v)); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true;
    }, [re.source, v]);
    check((await labelInput(/Min occ/, 1)) && (await labelInput(/Freq\/yr/, 0)), 'SP-6p Min occ → 1, Freq/yr → 0');
    step('SP-6p run pair sweep (3-ticker basket)'); await click('uhs-run'); await settle(1500);
    const doneP = await tryWait(async () => !/Cancel/.test(await text('uhs-run')) && /3 pairs/.test(await text('uhs-staleness')), 180000, 'pair sweep');
    check(doneP, 'SP-6p pair sweep on 3 pairs completes', await text('uhs-staleness'));
    if ((await count('uhs-row-')) === 0) { await click('uhs-view-library'); await settle(500); }
    const prow = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('uhs-row-', '')).find((k) => k.includes('/')));
    check(!!prow, 'SP-6p a qualified pair row exists (Hit% > 0, Min occ 1)', prow || `${await count('uhs-row-')} rows`);
    if (!prow) { note('SP-6p no pair rows qualified — hand-off skipped'); return; }
    check(await has(`uhs-chart-${prow}`), 'SP-6p pair row exposes a chart button (S7)');
    const [la, lb] = prow.split('|')[0].split('/');
    await click(`uhs-chart-${prow}`); await settle(800);
    check((await hash()) === '#/', 'SP-6p pair chart button navigates to Charts', await hash());
    const arrivedP = await chartsArrive(la, 90000);
    check(arrivedP, 'SP-6p Charts current-ticker = leg A with chart data', `${await curTicker()} vs ${la}`);
    const pairLabel = await tryWait(async () => new RegExp(la + '\\s*(/|÷|vs)\\s*' + lb, 'i').test(await bodyText()), 20000, 'pair label');
    const snippet = (await bodyText()).replace(/\s+/g, ' ').match(new RegExp(`.{0,40}${la}.{0,60}`, 'g')) || [];
    check(pairLabel, 'SP-6p RELVAL pane label A/B present on Charts', snippet.slice(0, 3).join(' | '));
    const badgeP = await tryWait(async () => /Signals/i.test(await text('clear-chart-signals')), 20000, 'pair signals badge');
    check(badgeP, 'SP-6p pair signals badge on Charts', await text('clear-chart-signals'));
    check(errsSince(mp).length === 0, 'SP-6p no page errors', errsSince(mp).join(' || '));
  });

  // ═══ SCAN · SP-7 ═══
  if (ONLY.includes('SCAN')) await section('SP-7', async () => {
    await fresh('scanner');
    await page.waitForSelector(sel('btn-scan'), { timeout: 30000 });
    const m = errs.length;
    const cbs = await comboboxes();
    check(cbs.length >= 1, 'SP-7 universe select present', `${cbs.length} comboboxes`);
    const okMode = await radixPick(cbs[0], 'Basket');
    check(okMode, 'SP-7 universe → Basket…');
    await settle(400);
    const cbs2 = await comboboxes();
    const okB = await radixPick(cbs2[1], `${BASKET_NAME} (${BASKET_TICKERS.length})`);
    check(okB, 'SP-7 basket → throwaway basket');
    step('SP-7 scan singles'); await click('btn-scan');
    const done = await tryWait(async () => (await count('singles-row-')) > 0 && !(await has('btn-cancel')), 240000, 'singles scan');
    const n = await count('singles-row-');
    check(done && n >= 5 && n <= BASKET_TICKERS.length, 'SP-7 singles scan on the 15-name basket yields rows (visible after the Min N ≥ 20 filter)', `${n} rows`);
    const first = await page.$$eval('[data-testid^="singles-row-"]', (els) => els[0].getAttribute('data-testid').replace('singles-row-', ''));
    step('SP-7 ticker cell → Charts'); await click(`singles-chart-${first}`); await settle(800);
    check((await hash()) === '#/', 'SP-7 singles ticker cell navigates to Charts (S13)', await hash());
    check(await chartsArrive(first, 90000), 'SP-7 Charts lands on the clicked ticker', await curTicker());
    check(errsSince(m).length === 0, 'SP-7 singles: no page errors', errsSince(m).join(' || '));

    phase = 'SP-7b';
    await fresh('scanner');
    await page.waitForSelector(sel('btn-scan'), { timeout: 30000 });
    const mb = errs.length;
    await radixPick((await comboboxes())[0], 'Basket'); await settle(400);
    // 3-ticker basket → 3 pairs keeps the pair scan short; Min N → 0 so thin-history pairs stay visible.
    await radixPick((await comboboxes())[1], `${SMALL_NAME} (${SMALL_TICKERS.length})`); await settle(300);
    // role=tab: the nav also has a "Pairs" button, so a text search would hit the wrong one.
    const tabs = await page.$$('[role="tab"]'); let tab = null;
    for (const t of tabs) { if ((await t.evaluate((e) => e.innerText)).trim() === 'Pairs') { await t.click(); tab = 'Pairs'; break; } }
    await settle(400);
    const tabState = await page.$$eval('[role="tab"]', (els) => els.map((e) => `${e.innerText.trim()}:${e.getAttribute('data-state')}`).join(','));
    check(tab === 'Pairs' && /Pairs:active/.test(tabState), 'SP-7b Pairs tab selected', tabState);
    const minN = await page.$('input[type="number"]');
    if (minN) { await minN.evaluate((el) => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, '0'); el.dispatchEvent(new Event('input', { bubbles: true })); }); }
    step('SP-7b scan pairs'); await click('btn-scan');
    const doneP = await tryWait(async () => (await count('pairs-row-')) > 0 && !(await has('btn-cancel')), 300000, 'pairs scan');
    const np = await count('pairs-row-');
    check(doneP && np > 0, 'SP-7b pairs scan yields rows', `${np} rows`);
    const pid = await page.$$eval('[data-testid^="pairs-row-"]', (els) => els[0].getAttribute('data-testid').replace('pairs-row-', ''));
    const [pa, pb] = pid.split('-');
    step('SP-7b pair cell → Pairs'); await click(`pairs-open-${pid}`); await settle(1500);
    check(/^#\/pairs/.test(await hash()), 'SP-7b pair cell navigates to /pairs (S13)', await hash());
    await tryWait(() => has('pairs-page'), 30000, 'pairs page');
    const legs = await tryWait(async () => { const l = await pairsLegs(); return l && l[0] === pa && l[1] === pb; }, 30000, 'legs');
    check(legs, 'SP-7b /pairs shows the clicked legs', `${JSON.stringify(await pairsLegs())} vs ${pa}/${pb}`);
    check(errsSince(mb).length === 0, 'SP-7b pairs: no page errors', errsSince(mb).join(' || '));
  });

  // ═══ SETUPS · SP-8 ═══
  if (ONLY.includes('SETUPS')) await section('SP-8', async () => {
    await fresh('setups-screener');
    await page.waitForSelector(sel('setups-screener-page'), { timeout: 30000 });
    const m = errs.length;
    await click('ss-univ-basket'); await settle(500);
    const selects = await page.$$('select');
    let okB = false;
    for (const s of selects) { if (await setNativeSelect(s, new RegExp(BASKET_NAME))) { okB = true; break; } }
    check(okB, 'SP-8 basket select → throwaway basket');
    await settle(500);
    const runBtn = await buttonByText(/^Run · \d+ tickers/);
    const runLabel = runBtn ? (await runBtn.evaluate((e) => e.innerText)).trim() : null;
    check(runBtn && new RegExp(`Run · ${BASKET_TICKERS.length} tickers`).test(runLabel), 'SP-8 Run button reflects the basket universe', runLabel);
    step('SP-8 run (knn, 3M)'); await runBtn.click();
    await settle(1500);
    const done = await tryWait(async () => { const t = await bodyText(); return (await tableRows()).length >= BASKET_TICKERS.length && !/Cancel/.test(t.slice(0, 4000)) || /Done|complete/i.test(t) && (await tableRows()).length > 0; }, 300000, 'setups screen');
    // Wait for no "running/pending" rows
    await tryWait(async () => !(await tableRows()).some((r) => /\b(running|pending)\b/i.test(r)), 120000, 'no pending rows');
    const rows = await tableRows();
    const okRows = rows.filter((r) => /\bok\b/.test(r) && /^[A-Z][A-Z0-9.]{0,6}\s/.test(r)); // main table rows (Top Setups rows start with a rank)
    const skipped = rows.filter((r) => /skipped|today z has NaN/i.test(r));
    check(rows.length > 0, 'SP-8 result table rendered', `${rows.length} rows`);
    check(okRows.length >= 1, 'SP-8 ≥1 row with status ok (E1 regression: time-dim NaN no longer skips every ticker)', `ok=${okRows.length} skipped=${skipped.length} · ${rows[0]}`);
    check(!rows.some((r) => /today z has NaN/i.test(r)), 'SP-8 no "today z has NaN" skips', skipped.slice(0, 2).join(' | '));
    const okTicker = (okRows[0] || '').split(' ')[0];
    step('SP-8 row → Similar Setups'); const trs = await page.$$('table tbody tr');
    let clicked = false;
    for (const tr of trs) { const t = (await tr.evaluate((e) => e.innerText)).trim(); if (t.startsWith(okTicker + ' ') || t.startsWith(okTicker + '\t')) { await tr.click(); clicked = true; break; } }
    await settle(1200);
    // The Setups shell normalizes the hash to #/similar-setups after mount; the ticker is read on mount (S3).
    check(clicked && /^#\/similar-setups/.test(await hash()), 'SP-8 ok row click navigates to /similar-setups', await hash());
    await tryWait(() => has('similar-setups-page'), 30000, 'similar setups');
    const shown = await tryWait(async () => { const v = await page.$$eval(sel('input-ticker-unified'), (els) => els.map((e) => e.value.toUpperCase())); return v.includes(okTicker); }, 20000, 'ticker in picker');
    check(shown, 'SP-8 Similar Setups single-ticker picker shows the hand-off ticker (S3: hash query)', JSON.stringify(await page.$$eval(sel('input-ticker-unified'), (els) => els.map((e) => e.value))));
    check(errsSince(m).length === 0, 'SP-8 no page errors', errsSince(m).join(' || '));
  });

  // ═══ PD · SP-9 ═══
  if (ONLY.includes('PD')) await section('SP-9', async () => {
    await fresh('pd-screener');
    await page.waitForSelector(sel('all-scr-section-pd'), { timeout: 30000 });
    const m = errs.length;
    await tryWait(() => page.$$eval('button', (els) => els.some((b) => /Run screen/.test(b.innerText))), 30000, 'pd mounts');
    const cbs = await comboboxes();
    check(cbs.length >= 1, 'SP-9 P/D universe select present', `${cbs.length}`);
    const okMode = await radixPick(cbs[0], 'Basket');
    check(okMode, 'SP-9 universe → Basket…'); await settle(400);
    const okB = await radixPick((await comboboxes())[1], `${BASKET_NAME} (${BASKET_TICKERS.length})`);
    check(okB, 'SP-9 basket → throwaway basket'); await settle(500);
    const runBtn = await buttonByText(/Run screen/);
    const disabled = runBtn ? await runBtn.evaluate((e) => e.disabled) : true;
    check(runBtn && !disabled, 'SP-9 Run screen enabled with the basket universe');
    step('SP-9 run'); await runBtn.click(); await settle(1500);
    await tryWait(async () => !(await page.$$eval('button', (els) => els.some((b) => /^Cancel$/.test(b.innerText.trim())))) && (await tableRows()).length > 0, 300000, 'pd screen');
    const rows = await tableRows();
    const verdicts = rows.filter((r) => /\b(Attractive|Neutral|Expensive)\b/.test(r));
    check(rows.length > 0 && rows.length <= BASKET_TICKERS.length, 'SP-9 P/D screen on the basket renders rows', `${rows.length}`);
    check(verdicts.length >= 1, 'SP-9 ≥1 row carries a verdict badge', `${verdicts.length} verdict rows · ${verdicts[0]}`);
    const tk = (verdicts[0] || rows[0]).split(' ')[0];
    // row anchor → /premium-discount
    const anchors = await page.$$('a[href="#/premium-discount"]');
    check(anchors.length === rows.length, 'SP-9 every row has the P/D hand-off link', `${anchors.length}/${rows.length}`);
    let target = null;
    for (const a of anchors) { const t = await a.evaluate((e) => e.closest('tr').innerText.split(/\s+/)[0]); if (t === tk) { target = a; break; } }
    step('SP-9 hand-off'); await (target || anchors[0]).click(); await settle(1500);
    check(/^#\/premium-discount/.test(await hash()), 'SP-9 row link navigates to /premium-discount', await hash());
    const shown = await tryWait(async () => (await page.$eval(sel('select-target'), (e) => e.value).catch(() => '')).toUpperCase() === tk, 30000, 'pd target');
    check(shown, 'SP-9 Premium/Discount page target = the clicked ticker', `${await page.$eval(sel('select-target'), (e) => e.value).catch(() => '?')} vs ${tk}`);
    check(errsSince(m).length === 0, 'SP-9 no page errors', errsSince(m).join(' || '));
  });

  // ═══ RANKER · SP-10 ═══
  if (ONLY.includes('RANKER')) await section('SP-10', async () => {
    await fresh('ranker');
    await page.waitForSelector(sel('ranker-page'), { timeout: 30000 });
    const m = errs.length;
    await tryWait(async () => /Run \(\d+ names\)/.test(await bodyText()), 30000, 'ranker ready');
    const ok = await radixPick('basket-scope-select', BASKET_NAME);
    check(ok, 'SP-10 basket scope → throwaway basket (<20 names)'); await settle(600);
    const noteVisible = await has('ranker-scope-note');
    const dis = await page.$eval(sel('ranker-run'), (e) => e.disabled).catch(() => null);
    check(noteVisible && dis === true, 'SP-10 under-20 scope shows the note and disables Run (S19)', `note=${noteVisible} disabled=${dis} · ${await text('ranker-scope-note')}`);
    const okAll = await radixPick('basket-scope-select', 'All');
    check(okAll, 'SP-10 basket scope → All'); await settle(600);
    const dis2 = await page.$eval(sel('ranker-run'), (e) => e.disabled).catch(() => null);
    check(dis2 === false && !(await has('ranker-scope-note')), 'SP-10 full universe enables Run and hides the note', `${await text('ranker-run')}`);
    step('SP-10 run (≤120 s)'); await click('ranker-run'); await settle(1500);
    const cancelTid = await has('ranker-cancel');
    check(cancelTid, 'SP-10 running state exposes ranker-cancel (S19)');
    const done = await tryWait(async () => (await has('ranker-weights')) || (await has('ranker-stats')), 120000, 'ranker run');
    if (done) check((await has('ranker-long')) && (await has('ranker-short')), 'SP-10 walk-forward produces long/short lists');
    else { note('SP-10 walk-forward did not finish within 120 s — cancelled'); if (await has('ranker-cancel')) await click('ranker-cancel'); await settle(1500); check(await has('ranker-run'), 'SP-10 cancel returns to Run'); }
    check(errsSince(m).length === 0, 'SP-10 no page errors', errsSince(m).join(' || '));
  });
} finally {
  await removeBasket();
  await browser.close();
}
if (errs.length) { log('captured errors:'); for (const e of errs) log('   ' + e); }
log(`DONE: ${nPass} passed, ${nFail} failed`);
process.exit(PASS ? 0 : 1);
