// Phase 2 (SH-1..SH-4) of docs/screeners-verify-plan.md — screener hand-offs INTO Charts/Pairs:
// Fib pair rows → Charts RELVAL pane + srlevel seeds (S8), Pattern Screener pair/BASKET rows (S9),
// Liquidity Capacity rows (S14), and the JSON 404 guard for unknown /api/* (S10).
// Read-only: prefs / kv / workspaces / custom-charts / classification-overrides are blocked at the
// NETWORK level (no request interception — pages spawn workers); the only server write is a
// throwaway basket (deleted at the end).
//   QOL_BASE=http://localhost:5199 node verify-screeners-handoffs.mjs                 (default)
//   ONLY=SH-1,SH-2,SH-3,SH-4 node verify-screeners-handoffs.mjs                       (subset)
//   NODE_TLS_REJECT_UNAUTHORIZED=0 QOL_BASE=https://45.63.20.126 QOL_API=https://45.63.20.126 node verify-screeners-handoffs.mjs
// KIOSK: every navigation carries ?kiosk=1 (real query string, survives hash routing) so App
// never mounts AutoSaveManager — a fresh headless profile otherwise CREATES a new __autosave__
// workspace row on prod (leaked once on 2026-09-28 despite the network-level block).
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const IS_DEV = /localhost|127\.0\.0\.1/.test(BASE);
const API = process.env.QOL_API || BASE;
const A = process.env.QOL_TICKER || 'UDR';
const B = process.env.QOL_PAIR_B || 'IRT';
const SHOT = process.env.QOL_SHOT || '';
const BASKET_ID = 'verify-scr-handoffs';
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const NAV_MS = 90000;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
page.setDefaultTimeout(NAV_MS); page.setDefaultNavigationTimeout(NAV_MS);
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => {
  const t = m.text();
  if (/\[ChartPane\]|\[Dashboard\]|\[FibScreener\]|\[PatternScreener\]/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 220));
  if (!IS_DEV && /module script|dynamically imported module/.test(t)) return;
  if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|404|502/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300));
});
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[scr-handoffs]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + String(extra).slice(0, 300) : '')); };
const skip = (msg, why) => log('NOTE/SKIP: ' + msg + '  — ' + why);
async function waitUntil(fn, ms = 60000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(400); }
  throw new Error('timeout waiting for ' + label);
}
async function tryWait(fn, ms, label) { try { return await waitUntil(fn, ms, label); } catch { return false; } }
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setControl(testid, value) {
  await page.$eval(sel(testid), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? el : el.querySelector('input,select,textarea');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function radixSelect(triggerTid, optionText) {
  await click(triggerTid); await settle(500);
  let opt = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"${optionText}")]`);
  if (!opt.length) { await page.keyboard.press('Escape'); return false; }
  await opt[0].evaluate((el) => el.scrollIntoView({ block: 'center' })); await settle(200);
  const r = await opt[0].boundingBox(); if (!r) { await page.keyboard.press('Escape'); return false; }
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(500); return true;
}
async function clickButtonByText(re) {
  const handles = await page.$$('button');
  for (const h of handles) { const t = (await h.evaluate((e) => e.innerText)).trim(); if (re.test(t)) { await h.click(); return t; } }
  return null;
}
// Radix Tabs switch on pointerdown → real mouse click on the trigger's box
async function clickTab(re) {
  for (const h of await page.$$('[role="tab"]')) { const t = (await h.evaluate((e) => e.textContent)).trim(); if (re.test(t)) { const r = await h.boundingBox(); if (r) { await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); return true; } } }
  return false;
}
async function gotoRoute(route) {
  await page.goto('about:blank');
  await page.goto(`${BASE}/?kiosk=1#${route}`, { waitUntil: 'networkidle2', timeout: NAV_MS });
  await settle(1000);
}
const bodyText = () => page.evaluate(() => document.body.innerText);
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
const allSeries = async () => page.evaluate(() => {
  const out = []; const m = window.__chartsPanes; if (!m || !m.size) return out;
  for (const [id, chart] of m) { try { for (const pane of chart.panes()) for (const s of pane.getSeries()) { let o; try { o = s.options(); } catch { continue; } let n = 0, first = null, last = null; try { const d = s.data(); n = d.length; first = d[0]; last = d[d.length - 1]; } catch {} out.push({ chart: id, type: (s.seriesType && s.seriesType()) || '', title: o.title || '', lineStyle: o.lineStyle, n, first, last }); } } catch {} }
  return out;
});
const near = (a, b, rel = 1e-6) => Math.abs(a - b) <= Math.abs(b) * rel + 1e-9;
const flatAt = (ss, price, style) => ss.filter((s) => s.type === 'Line' && s.n === 2 && s.first && s.last && near(s.first.value, price, 1e-6) && near(s.last.value, price, 1e-6) && (style == null || s.lineStyle === style));
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
async function chartsArrive(tk, ms = NAV_MS) {
  await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk.toUpperCase()) && (await chartReady()), ms, `Charts on ${tk}`);
  await settle(3000);
}
const storeFor = async (key, tk) => page.evaluate(([k, t]) => { try { const s = JSON.parse(localStorage.getItem(k) || '{}'); return Array.isArray(s[t]) ? s[t] : null; } catch { return null; } }, [key, tk]);
const SR_PERSIST = 'reit-viz-srlevel-persistent-v1', TL_PERSIST = 'reit-viz-trendline-persistent-v1';
const clearHandoffKeys = () => page.evaluate(() => {
  for (const k of ['reit-viz-srlevel-seeds-v1', 'reit-viz-srlevel-persistent-v1', 'reit-viz-trendline-seeds-v1', 'reit-viz-trendline-persistent-v1', 'reit-viz.dashboard.pending-symbol']) localStorage.removeItem(k);
  for (const k of Object.keys(sessionStorage)) if (/reit-viz:(chart-signals|pair-to-charts|pair-remap-to-charts)/.test(k)) sessionStorage.removeItem(k);
});
const pairsLegs = () => page.evaluate(() => {
  const v = (t) => { const el = document.querySelector(`[data-testid="${t}"]`); if (!el) return ''; const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); return ((i && i.value) || el.textContent || '').trim().toUpperCase(); };
  const a = v('pairs-ticker-a'), b = v('pairs-ticker-b');
  if (a && b) return [a, b];
  const t = document.body.innerText.slice(0, 3000);
  const m = t.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  return m ? [m[1], m[2]] : null;
});
async function expectPairsPage(a, b, label) {
  await tryWait(async () => /#\/pairs/.test(page.url()), 30000, 'pairs route');
  await page.waitForSelector(sel('pairs-open-in-charts'), { timeout: 60000 }).catch(() => {});
  await settle(2500);
  const legs = await pairsLegs();
  const ok = !!legs && ((legs[0] === a && legs[1] === b) || (legs[0] === b && legs[1] === a));
  check(ok, `${label} → /pairs shows the clicked pair`, `${legs ? legs.join('/') : 'none'} vs ${a}/${b}`);
}
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
async function section(id, fn) {
  if (ONLY.length && !ONLY.some((o) => id.startsWith(o))) return;
  phase = id; const t0 = Date.now(); const e0 = errs.length;
  try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); await shot(`scr-handoffs-${id}-error`); }
  check(errs.length === e0, `${id} no new page/console errors`, errs.slice(e0, e0 + 3).join(' ## '));
  log(`${id} took ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
// Throwaway basket (server write; deleted in the finally below).
const BASKET_TICKERS = [A, B, 'INVH', 'ESS', 'CPT', 'MAA'];
let basketMade = false;
async function ensureBasket() {
  if (basketMade) return true;
  const st = await fetch(`${API}/api/baskets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BASKET_ID, name: BASKET_ID, tickers: BASKET_TICKERS, createdAt: Date.now() }) }).then((r) => r.status).catch((e) => String(e));
  basketMade = st === 200; log('throwaway basket create status', st); return basketMade;
}

try {
  // ═══ SH-4 unknown /api/* → JSON 404 (S10) ═══
  await section('SH-4', async () => {
    await page.goto(`${BASE}/?kiosk=1#/`, { waitUntil: 'domcontentloaded', timeout: NAV_MS });
    const r = await page.evaluate(async () => { const res = await fetch('/api/nope-404-probe'); const ct = res.headers.get('content-type') || ''; const body = await res.text(); return { status: res.status, ct, body: body.slice(0, 120) }; });
    const isJson404 = r.status === 404 && /json/.test(r.ct) && /Not found/.test(r.body);
    if (IS_DEV && !isJson404) skip('SH-4 unknown /api/* → JSON 404', `dev proxy (Docker :5001 runs the pre-fix server) returned ${r.status} ${r.ct.split(';')[0]} — verify on prod`);
    else check(isJson404, 'SH-4 unknown /api/* → JSON 404 {error:"Not found"}', `${r.status} ${r.ct.split(';')[0]} ${r.body.slice(0, 60)}`);
  });

  // ═══ SH-3 Liquidity Capacity rows → Charts (upper-case) / Pairs (S14) ═══
  await section('SH-3', async () => {
    if (!(await ensureBasket())) { check(false, 'SH-3 throwaway basket created'); return; }
    await clearHandoffKeys().catch(() => {});
    await gotoRoute('/liquidity-capacity');
    await page.waitForSelector(sel('liquidity-capacity-page'), { timeout: 60000 });
    // scope to the throwaway basket (6 apartment REITs → tiny ADV batch, same subindustry → pairs); reload so the page reads it
    await page.evaluate((id) => { localStorage.setItem('reit-viz:basket-scope:liquidity-capacity', id); localStorage.setItem('reit-viz:liquidity-capacity:view-v1', JSON.stringify('pairs')); }, BASKET_ID);
    await page.reload({ waitUntil: 'networkidle2', timeout: NAV_MS }); await settle(1500);
    await page.waitForSelector(sel('liqcap-view-pairs'), { timeout: 60000 });
    // dev Docker image's /api/liquidity/adv predates medianUsdMM/p25UsdMM → the default "median" basis buckets nothing there; "mean" exists on both
    await setControl('liqcap-basis', 'mean').catch(() => {}); await settle(400);
    await click('liqcap-view-pairs'); await settle(600);
    await page.$eval(sel('liqcap-pair-samebucket'), (el) => { if (el.checked) el.click(); }).catch(() => {}); await settle(300);
    await setControl('liqcap-pair-minratio', 0).catch(() => {}); await settle(800);
    const pairTid = async () => page.$$eval('tr[data-testid^="liqcap-pair-"]', (els) => { const e = els.find((x) => /^liqcap-pair-[A-Za-z0-9.\-]+-[A-Za-z0-9.\-]+$/.test(x.getAttribute('data-testid'))); return e ? { tid: e.getAttribute('data-testid'), txt: e.innerText.replace(/\s+/g, ' ').slice(0, 80) } : null; });
    const gotP = await tryWait(async () => !!(await pairTid()), 150000, 'liqcap pair rows');
    check(gotP, 'SH-3 Liquidity Capacity pairs table rendered (basket scope)', (await bodyText()).match(/\d+ pairs · \d+ groups?/)?.[0] ?? '');
    if (gotP) {
      const pr = await pairTid();
      const m = pr.txt.match(/([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})(?![A-Z0-9])/);
      check(!!m, 'SH-3 a pair row names its legs', pr.txt);
      if (m) { await page.click(sel(pr.tid)); await expectPairsPage(m[1].toUpperCase(), m[2].toUpperCase(), 'SH-3 LiqCap pair row'); }
    }
    // names view → ticker button → Charts (upper-cased)
    await gotoRoute('/liquidity-capacity');
    await page.waitForSelector(sel('liqcap-view-names'), { timeout: 60000 });
    await click('liqcap-view-names'); await settle(600);
    const got = await tryWait(async () => (await page.$$('[data-testid^="liqcap-row-"]')).length > 0, 150000, 'liqcap rows');
    check(got, 'SH-3 Liquidity Capacity names table rendered');
    if (!got) return;
    const row = await page.$$eval('[data-testid^="liqcap-row-"]', (els) => { const e = els.find((x) => /^liqcap-row-[A-Za-z0-9.\-]+$/.test(x.getAttribute('data-testid'))); return e ? e.getAttribute('data-testid').replace('liqcap-row-', '') : null; });
    check(!!row, 'SH-3 a ticker row exists', row);
    if (!row) return;
    const btn = await page.$(`${sel(`liqcap-row-${row}`)} td button`);
    check(!!btn, 'SH-3 ticker cell has the Open-in-Charts button');
    if (!btn) return;
    await btn.click();
    await chartsArrive(row);
    const tk = await curTicker();
    check(tk === row.toUpperCase(), 'SH-3 Charts current-ticker is the upper-cased ticker', tk);
    await page.evaluate(() => localStorage.removeItem('reit-viz:basket-scope:liquidity-capacity'));
  });

  // ═══ SH-1 Fib pair row → Charts (S8): RELVAL pane + srlevel seeds on the anchor ═══
  await section('SH-1', async () => {
    if (!(await ensureBasket())) { check(false, 'SH-1 throwaway basket created'); return; }
    await gotoRoute('/fib-analysis');
    await page.waitForSelector(sel('fib-page'), { timeout: 60000 });
    await clearHandoffKeys();
    // scope: throwaway basket (BasketScopeSelect is a Radix Select); reload so the page reads the persisted scope
    await page.evaluate((id) => localStorage.setItem('reit-viz:basket-scope:fib', id), BASKET_ID);
    await page.reload({ waitUntil: 'networkidle2', timeout: NAV_MS }); await settle(1200);
    await click('fib-mode-pairs'); await settle(400);
    await setControl('fib-max-dist', 100).catch(() => {}); await settle(200);
    await setControl('fib-min-touches', 0).catch(() => {}); await settle(200);
    const bt = await bodyText();
    check(new RegExp(BASKET_ID).test(bt) || /\d+ pairs?/i.test(bt), 'SH-1 basket scope applied (pairs from the throwaway basket)', bt.match(/\d+ (pairs?|legs?)[^\n]{0,40}/i)?.[0] ?? bt.slice(0, 80));
    await click('fib-run');
    const got = await tryWait(async () => (await page.$$('[data-testid^="fib-send-"]')).length > 1 || (await page.$$('[data-testid^="fib-row-"]')).length > 0, 180000, 'fib pair rows');
    check(got, 'SH-1 fib pairs scan produced rows');
    if (!got) return;
    await settle(800);
    const info = await page.$$eval('[data-testid^="fib-send-"]', (els) => { for (const e of els) { const t = e.getAttribute('data-testid'); if (t === 'fib-send-selected') continue; const m = t.match(/^fib-send-(.+)-(\d+)$/); if (m && m[1].includes('/')) return { tid: t, key: m[1] }; } return null; });
    check(!!info, 'SH-1 a pair row has a → Charts send button', info?.tid);
    if (!info) return;
    const [legA, legB] = info.key.split('/');
    await page.click(sel(info.tid));
    await waitUntil(async () => (await page.evaluate(() => location.hash)) === '#/' && (await chartReady()), NAV_MS, 'Charts after fib pair send');
    await tryWait(async () => (await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 30000, 'pair-to-charts drained');
    await settle(4000);
    check((await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 'SH-1 reit-viz:pair-to-charts drained on Charts mount');
    const tk = await curTicker(); const txt = await bodyText(); const ss = await allSeries();
    const hasPairLabel = new RegExp(`${legA}\\s*/\\s*${legB}`, 'i').test(txt);
    check(tk.toUpperCase() === legA.toUpperCase() && hasPairLabel, 'SH-1 Charts current-ticker = leg A and the A/B RELVAL pane is labelled', `${tk} label=${hasPairLabel}`);
    check(ss.some((s) => s.type === 'Line' && s.n > 100), 'SH-1 RELVAL pane carries a data-bearing ratio line');
    const persist = await storeFor(SR_PERSIST, legA.toUpperCase());
    const fibs = (persist || []).filter((x) => x.type === 'fib');
    check(fibs.length >= 1, 'SH-1 srlevel persistent store holds type:"fib" seeds keyed to the anchor (leg A)', `${fibs.length}`);
    const applied = notes.some((n) => /\[SH-1\].*Applied \d+ S\/R level seed/.test(n));
    const drawn = fibs.filter((x) => flatAt(ss, x.price, 2).length >= 1);
    check(applied || (fibs.length > 0 && drawn.length > 0), 'SH-1 ChartPane applied the fib seeds on the RELVAL anchor (console note or dashed level lines)', `applied=${applied} drawn=${drawn.length}/${fibs.length}`);
    await clearHandoffKeys();
  });

  // ═══ SH-2 Pattern Screener pair row / BASKET row → Charts (S9) ═══
  await section('SH-2', async () => {
    if (!(await ensureBasket())) { check(false, 'SH-2 throwaway basket created'); return; }
    await gotoRoute('/pattern-screener');
    await page.waitForSelector(sel('page-pattern-screener'), { timeout: 60000 });
    await clearHandoffKeys();
    // loosen every detector so a hit is likely on 6 apartment REITs / their ratio (config is localStorage-only; reload to apply)
    await page.evaluate(() => localStorage.setItem('reit-viz.patternScreener.config.v1', JSON.stringify({ patternMinR2: 0.2, patternMinTouches: 2, patternMinBars: 10, channelMinR2: 0.2, channelMinContainment: 0.5, channelMinTouches: 2, minConfidence: 0.1, maxAgeBars: 400 })));
    await page.reload({ waitUntil: 'networkidle2', timeout: NAV_MS }); await settle(1200);
    // (a) BASKET scope: one BASKET:<name> row → Charts current ticker is the basket symbol
    await clickTab(/^Basket$/i); await settle(600);
    const okSel = await radixSelect('select-basket', BASKET_ID);
    check(okSel, 'SH-2 basket selected in the Pattern Screener', BASKET_ID);
    await click('btn-run');
    const done = await tryWait(async () => !(await has('btn-stop')) || (await page.$eval(sel('btn-run'), (el) => !el.disabled).catch(() => false)), 150000, 'pattern basket scan');
    await settle(800);
    const chartBtns = await page.$$('table tbody tr td button');
    let basketBtn = null;
    for (const b of chartBtns) { const rowTxt = await b.evaluate((e) => e.closest('tr')?.innerText || ''); if (/^BASKET:/i.test(rowTxt.trim()) && /Chart/.test(await b.evaluate((e) => e.innerText))) { basketBtn = b; break; } }
    if (!basketBtn) skip('SH-2a BASKET row → Charts', `scan finished=${done}; no BASKET hit rows (no pattern detected on the basket series) — protocol path exercised in SH-2c`);
    else {
      await basketBtn.click();
      await waitUntil(async () => (await page.evaluate(() => location.hash)) === '#/', 30000, 'Charts route');
      // The ticker label shows the basket's name (or BASKET:<id> on older builds).
      const isBasket = (t) => /^BASKET:/i.test(t) || t.toLowerCase() === String(BASKET_ID).toLowerCase();
      const arrived = await tryWait(async () => isBasket(await curTicker()) && (await chartReady()), NAV_MS, 'basket charts');
      check(arrived, 'SH-2a BASKET row → Charts current ticker is the basket symbol', await curTicker());
    }
    // (b) pair scope: A/B → Charts on leg A with trendline seeds
    await gotoRoute('/pattern-screener');
    await page.waitForSelector(sel('page-pattern-screener'), { timeout: 60000 });
    await clearHandoffKeys();
    await clickTab(/^Pair$/i); await settle(600);
    const inputs = await page.$$(sel('input-ticker-unified'));
    check(inputs.length >= 2, 'SH-2b pair pickers rendered', `${inputs.length}`);
    if (inputs.length >= 2) {
      for (const [h, sym] of [[inputs[0], A], [inputs[1], B]]) {
        await h.click(); await settle(200);
        await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
        await page.keyboard.type(sym, { delay: 30 }); await settle(600);
        await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
      }
      const runEnabled = await tryWait(() => page.$eval(sel('btn-run'), (el) => !el.disabled), 15000, 'pair run enabled');
      check(runEnabled, 'SH-2b pair scope run button enabled after picking both legs');
      if (runEnabled) {
        await click('btn-run');
        await tryWait(async () => !(await has('btn-stop')), 150000, 'pattern pair scan');
        await settle(800);
        const btns = await page.$$('table tbody tr td button');
        let pairBtn = null;
        for (const b of btns) { const rowTxt = await b.evaluate((e) => e.closest('tr')?.innerText || ''); if (rowTxt.includes(`${A}/${B}`) && /Chart/.test(await b.evaluate((e) => e.innerText))) { pairBtn = b; break; } }
        if (!pairBtn) skip('SH-2b pair row → Charts via UI', 'no pattern/channel hit on the A/B ratio — protocol path exercised in SH-2c');
        else {
          await pairBtn.click();
          await chartsArrive(A);
          check((await curTicker()).toUpperCase() === A, 'SH-2b pair row → Charts anchored on leg A', await curTicker());
          const tl = await storeFor(TL_PERSIST, A);
          // Pair-hit geometry is in ratio space: it is stored under leg A but tagged
          // metric "ratio" + pair "A/B", so Charts draws it only on the A/B ratio
          // pane, never on leg A's price pane (lib/seedPane, 4b562b5).
          const mine = (tl || []).filter((x) => /^pattern-screener:/.test(x.source || ''));
          check(mine.every((x) => x.metric === 'ratio' && String(x.pair || '').toUpperCase() === `${A}/${B}`.toUpperCase()), 'SH-2b pair row seeds are ratio-tagged for the A/B pane only', mine.map((x) => `${x.metric}|${x.pair}`).join(', ') || 'none');
        }
      }
    }
    // (c) protocol proof for the S9 splitter path (pair with a BASKET leg keeps the basket id intact)
    if (IS_DEV) {
      const r = await page.evaluate(async (id) => { try { const m = await import('/src/lib/pairSymbol.ts'); return { basket: m.splitPairSymbol(`BASKET:${id}/AVB`), plain: m.splitPairSymbol('udr/avb'), same: m.splitPairSymbol('AVB/AVB') }; } catch (e) { return { error: String(e) }; } }, BASKET_ID);
      check(!r.error && r.basket?.[0] === `BASKET:${BASKET_ID}` && r.plain?.[0] === 'udr' && r.same === null, 'SH-2c splitPairSymbol keeps BASKET legs intact and rejects A/A (S9/S12)', JSON.stringify(r).slice(0, 160));
    } else skip('SH-2c splitPairSymbol source proof', 'dev-only dynamic /src import');
    // (d) protocol path (what handleChartNavigate writes) → Dashboard: BASKET id token via pending-symbol, pair leg A + trendline seeds
    await gotoRoute('/pairs'); await settle(500);
    await clearHandoffKeys();
    await page.evaluate((id) => localStorage.setItem('reit-viz.dashboard.pending-symbol', `BASKET:${id}`), BASKET_ID);
    await gotoRoute('/');
    // Dashboard labels a BASKET:<id> ticker with the basket's NAME (tickerLabel) — accept either form
    const bk = await tryWait(async () => [BASKET_ID.toUpperCase(), `BASKET:${BASKET_ID}`.toUpperCase()].includes((await curTicker()).toUpperCase()) && (await chartReady()), NAV_MS, 'basket on Charts');
    check(bk, 'SH-2d pending-symbol BASKET:<id> → Charts loads the basket (Dashboard basket-aware gotoSymbol)', `${await curTicker()} · ${(await allSeries()).filter((x) => x.n > 100).length} data-bearing series`);
    await gotoRoute('/pairs'); await settle(500);
    await clearHandoffKeys();
    await page.evaluate((a) => {
      const d1 = '2025-01-06', d2 = '2025-06-02';
      const seeds = [{ kind: 'support', date1: d1, price1: 40, date2: d2, price2: 44, broken: false, futureBars: 1, metric: 'close', hidden: false, createdAt: Date.now(), source: 'pattern-screener:probe', label: 'probe' }];
      for (const store of ['reit-viz-trendline-seeds-v1', 'reit-viz-trendline-persistent-v1']) localStorage.setItem(store, JSON.stringify({ [a]: seeds }));
      localStorage.setItem('reit-viz.dashboard.pending-symbol', a);
    }, A);
    await gotoRoute('/');
    await chartsArrive(A);
    const tl = await storeFor(TL_PERSIST, A);
    check((await curTicker()).toUpperCase() === A && !!tl && tl.some((x) => x.source === 'pattern-screener:probe'), 'SH-2d pending-symbol leg A + trendline seed stored for A', `${await curTicker()} seeds=${tl ? tl.length : 0}`);
    check(notes.some((n) => n.includes('[SH-2]') && n.includes(`trendline seed(s) for ${A}`) && /Applied \d+ trendline/.test(n)), 'SH-2d ChartPane applied the trendline seed on leg A', notes.filter((n) => /\[SH-2\].*trendline/.test(n)).slice(-1).join(''));
    await clearHandoffKeys();
  });
} finally {
  if (basketMade) { const del = await fetch(`${API}/api/baskets/${BASKET_ID}/delete`, { method: 'POST' }).then((r) => r.status).catch((e) => String(e)); log('throwaway basket delete status', del); }
  if (notes.length) log('notes:', notes.slice(0, 8).join(' ## '));
  log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
  await settle(800);
  await browser.close();
  process.exit(PASS ? 0 : 1);
}
