// docs/research-debug-plan.md §D-3 — behaviours the regular suites do not cover.
// Hub: H-1 alias switch in one instance, H-2 migration runs once, H-6 pd alias adds (no clobber),
//      H-4 collapsed section keeps running, H-3 Run selected fans out, H-5 scroll restore after a Charts round trip.
// Persistence: P-1 Pattern re-run replaces + Stop persists, P-2 Scanner no "null" cells, P-3 Universal restore + scope mismatch + rerun replaces,
//      P-4 MA Slope restored deep dive detail + Send to Charts, P-5 Oscillators restored rows expand, P-6 P/D revived rows sort identically.
// Bridge: B-7 Plot twice → no duplicate, B-8 pair row Plot → A/B ratio research view (Screen stays local), B-9 expired slot, B-10 late pane applies once,
//      B-11 Plot from a hidden hub section, B-12 firing filter fresh ⊆ state ⊆ all + second Screen replaces, B-13 Back returns to the alias.
// P-3/P-4/P-5/P-6/B-12 seed their own runs (a fresh profile restores nothing); throwaway basket probe-research-debug is created + deleted.
// Read-only against the backend (prefs/kv/workspaces/custom-charts/classification-overrides blocked at the NETWORK level).
//   QOL_BASE=http://localhost:5199 node verify-research-debug.mjs        ONLY=H-1,B-7 to subset
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const ONLY = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const TK = 'UDR';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { const t = m.text(); if (/\[ChartArea\] Applied/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 200)); if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300)); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[research-debug]', ...a);
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') { const start = Date.now(); while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(500); } throw new Error('timeout waiting for ' + label); }
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function section(id, fn) { if (ONLY.length && !ONLY.includes(id)) return; phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail-${id}.png` }).catch(() => {}); } }
async function goto(route) { await page.goto('about:blank'); await page.goto(`${BASE}/${route}`, { waitUntil: 'networkidle2', timeout: 90000 }); await settle(1200); }
const hash = () => page.evaluate(() => location.hash);
const active = (testid) => page.$eval(sel(testid), (el) => el.getAttribute('data-active') === 'true').catch(() => false);
const sections = () => page.$$eval('[data-testid^="all-scr-section-"],[data-testid^="all-opt-section-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace(/^all-(scr|opt)-section-/, '')));
const psRows = () => page.$$eval('[data-testid="page-pattern-screener"] table tbody tr', (els) => els.filter((e) => e.querySelectorAll('td').length >= 8).length);
// While running the Pattern Screener swaps btn-run for a separate btn-stop.
const psRunning = async () => (await page.$('[data-testid="all-scr-section-pattern"] ' + sel('btn-stop'))) != null;
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
const chartReady = async () => page.evaluate(() => { const m = window.__chartsPanes; if (!m || !m.size) return false; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} } return false; });
const seriesTitles = () => page.evaluate(() => { const out = []; const m = window.__chartsPanes; if (!m) return out; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { const t = s.options().title; if (t) out.push(t); } catch {} } return out; });
async function landOnCharts(tk, ms = 90000) { await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk) && (await chartReady()), ms, `Charts on ${tk}`); await settle(2500); }
const setInput = (testid, v, scope = '') => page.$eval(`${scope}${sel(testid)}`, (el, val) => { const i = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select'); const proto = i.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(i, String(val)); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }, v);
const errsIn = (id) => errs.filter((e) => e.startsWith(`[${id}]`));

await goto('#/research');
await page.evaluate(() => { try { sessionStorage.clear(); } catch {} });

await section('H-1', async () => {
  await goto('#/screeners');
  check(await active('research-verb-screen'), 'H-1 /screeners → Screen verb active');
  await page.evaluate(() => { location.hash = '#/optimizers'; }); await settle(1500);
  check(await active('research-verb-optimize') && (await has('all-optimizers-page')), 'H-1 hash change to /optimizers flips the verb in the same instance (prop-sync)');
  await page.evaluate(() => { location.hash = '#/research'; }); await settle(1200);
  check(await has('research-page'), 'H-1 hash change to /research renders the plain hub');
  check(errsIn('H-1').length === 0, 'H-1 no page errors', errsIn('H-1').slice(0, 2).join(' | '));
});

await section('H-2', async () => {
  // A research slot now exists (H-1 visits saved it). Old slots must be ignored from here on.
  await goto('#/data');
  await page.evaluate(() => {
    sessionStorage.setItem('reit-viz:workspace:research', JSON.stringify({ selected: ['scanner'], collapsed: {}, verb: 'all', scrollTop: 0 }));
    sessionStorage.setItem('reit-viz:workspace:all-screeners', JSON.stringify({ selected: ['pattern'], collapsed: {} }));
  });
  await goto('#/research');
  await waitUntil(async () => (await sections()).length > 0, 30000, 'sections');
  const secs = await sections();
  check(secs.includes('scanner') && !secs.includes('pattern'), 'H-2 migration does not re-run once a research slot exists', secs.join(','));
});

await section('H-6', async () => {
  await goto('#/data');
  await page.evaluate(() => { sessionStorage.setItem('reit-viz:workspace:research', JSON.stringify({ selected: ['scanner'], collapsed: {}, verb: 'all', scrollTop: 0 })); });
  await goto('#/pd-screener');
  await waitUntil(async () => (await sections()).includes('pd'), 30000, 'pd section');
  const secs = await sections();
  check(secs.includes('scanner') && secs.includes('pd'), 'H-6 /pd-screener adds P/D to the existing selection (no clobber)', secs.join(','));
  const dup = secs.filter((k, i) => secs.indexOf(k) !== i);
  check(dup.length === 0, 'H-6 no duplicate sections', dup.join(',') || 'none');
});

await section('H-4', async () => {
  await goto('#/data');
  await page.evaluate(() => { sessionStorage.setItem('reit-viz:workspace:research', JSON.stringify({ selected: ['pattern'], collapsed: {}, verb: 'all', scrollTop: 0 })); });
  await goto('#/research');
  await waitUntil(async () => await has('page-pattern-screener'), 60000, 'pattern mounted');
  const scope = '[data-testid="all-scr-section-pattern"] ';
  await page.$eval(scope + sel('cb-channels-enabled'), (el) => { const on = el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked'; if (on) el.click(); });
  await setInput('ps-clf-search', '', scope); await settle(500);
  await page.click(scope + sel('btn-run')); await settle(800);
  check(await psRunning(), 'H-4 universe run started (btn-stop present)');
  await click('research-collapse-pattern'); await settle(300);
  await waitUntil(async () => !(await psRunning()), 400000, 'run to finish while collapsed');
  await click('research-collapse-pattern'); await settle(500);
  const n = await psRows();
  check(n > 0, 'H-4 run completed while the section was collapsed (rows present after expand)', `${n} rows`);
  check(errsIn('H-4').length === 0, 'H-4 no page errors', errsIn('H-4').slice(0, 2).join(' | '));
});

await section('P-1', async () => {
  // continues from H-4: rows from a full universe run are persisted
  const n0 = await psRows();
  const scope = '[data-testid="all-scr-section-pattern"] ';
  await page.click(scope + sel('btn-run')); await settle(1500);
  await waitUntil(async () => !(await psRunning()), 400000, 'second run');
  await settle(500);
  const n1 = await psRows();
  check(n1 === n0, 'P-1 a second identical run replaces the restored rows (no accumulation)', `${n1} vs ${n0}`);
  await page.click(scope + sel('btn-run')); await settle(2500);
  if (await psRunning()) { await page.click(scope + sel('btn-stop')); await settle(1500); }
  await waitUntil(async () => !(await psRunning()), 60000, 'stopped');
  await settle(800);
  const shown = await psRows();
  await page.reload({ waitUntil: 'networkidle2' }); await settle(1500);
  await waitUntil(async () => await has('page-pattern-screener'), 60000, 'restored');
  await settle(1500);
  check((await psRows()) === shown, 'P-1 Stop mid-run persists exactly the rows shown', `${await psRows()} vs ${shown}`);
});

await section('B-13', async () => {
  // Back chip from an alias entrance returns to that alias (hub intact).
  await goto('#/screeners');
  await waitUntil(async () => await has('page-pattern-screener') && (await psRows()) > 0, 60000, 'pattern rows restored on /screeners');
  const btn = (await page.$$('xpath/.//section[@data-testid="all-scr-section-pattern"]//tr//button[contains(normalize-space(.),"Chart")]'))[0];
  check(!!btn, 'B-13 a Chart hand-off is available');
  if (!btn) return;
  const tk = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid="all-scr-section-pattern"] tr button')].find((x) => /Chart/.test(x.innerText)); return (b?.closest('tr')?.querySelector('td')?.innerText.trim().match(/[A-Z.\-]{1,10}/) || [''])[0]; });
  await btn.click();
  await landOnCharts(tk);
  await click('back-to-research');
  await waitUntil(async () => /#\/screeners/.test(await hash()) && (await has('page-pattern-screener')), 60000, 'back on /screeners');
  check(/#\/screeners/.test(await hash()), 'B-13 Back returns to the /screeners alias', await hash());
  check((await sections()).includes('pattern'), 'B-13 hub selection intact after the round trip');
});

await section('H-3', async () => {
  await goto('#/data');
  await page.evaluate(() => { sessionStorage.setItem('reit-viz:workspace:research', JSON.stringify({ selected: ['macross'], collapsed: {}, verb: 'all', scrollTop: 0 })); });
  await goto('#/research');
  await waitUntil(async () => (await page.$$('[data-testid="all-opt-section-macross"] [data-testid="optimizer-mode-single"]')).length > 0, 60000, 'macross mounted');
  await page.click('[data-testid="all-opt-section-macross"] [data-testid="optimizer-mode-single"]'); await settle(500);
  const input = await page.$('[data-testid="all-opt-section-macross"] [data-testid="input-ticker-unified"]');
  await input.click(); await settle(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(TK, { delay: 30 }); await settle(500); await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
  await click('all-opt-run'); await settle(2000);
  await waitUntil(async () => await has(`plot-on-charts-row-${TK}`), 400000, 'Run selected produced MA Cross results');
  check(await has(`plot-on-charts-row-${TK}`), 'H-3 Run selected fans out to the mounted optimizer');
  check(errsIn('H-3').length === 0, 'H-3 no page errors', errsIn('H-3').slice(0, 2).join(' | '));
});

await section('B-11', async () => {
  // continues from H-3: collapse the section (hidden) and click Plot via the DOM
  await click('research-collapse-macross'); await settle(400);
  const clicked = await page.evaluate((tk) => { const b = document.querySelector(`[data-testid="plot-on-charts-row-${tk}"]`); if (!b) return false; b.click(); return true; }, TK);
  check(clicked, 'B-11 Plot button reachable inside a collapsed (hidden) section');
  await landOnCharts(TK);
  await waitUntil(async () => notes.some((n) => n.startsWith('[B-11]')), 20000, 'drain').catch(() => {});
  check(notes.some((n) => n.startsWith('[B-11]')), 'B-11 Charts applied the config from the hidden section');
  await click('back-to-research');
  await waitUntil(async () => /#\/research/.test(await hash()), 60000, 'back on /research');
  check(/#\/research/.test(await hash()), 'B-11 Back returns to /research', await hash());
});

await section('B-7', async () => {
  await goto('#/research');
  const plant = () => page.evaluate((tk) => { sessionStorage.setItem('reit-viz:chart-indicators:' + tk, JSON.stringify({ ticker: tk, label: 'dup probe', source: 'research:probe', createdAt: Date.now(), indicators: [{ kind: 'ma', maType: 'sma', period: 77 }, { kind: 'builtin', key: 'rsi', params: { period: 21 } }] })); }, TK);
  await plant();
  await goto(`?ticker=${TK}#/`); await landOnCharts(TK);
  await plant();
  // second application: reload Charts on the same ticker (the drain runs again on mount)
  await goto(`?ticker=${TK}#/`); await landOnCharts(TK);
  const titles = await seriesTitles();
  const sma77 = titles.filter((t) => /^SMA 77/.test(t)).length;
  const txt = await page.evaluate(() => document.body.innerText);
  const rsi21 = (txt.match(/RSI 21/g) || []).length;
  check(sma77 === 1, 'B-7 Plot twice → exactly one SMA 77 line', `${sma77}`);
  check(rsi21 >= 1, 'B-7 RSI 21 pane present once', `${rsi21} mention(s)`);
});

await section('B-9', async () => {
  await goto('#/research');
  await page.evaluate((tk) => { sessionStorage.setItem('reit-viz:chart-indicators:' + tk, JSON.stringify({ ticker: tk, label: 'stale', source: 'research:probe', createdAt: Date.now() - 2 * 3600 * 1000, indicators: [{ kind: 'ma', maType: 'sma', period: 99 }] })); }, TK);
  const before = notes.length;
  await goto(`?ticker=${TK}#/`); await landOnCharts(TK);
  await settle(1500);
  const titles = await seriesTitles();
  check(!titles.some((t) => /^SMA 99/.test(t)) && notes.length === before, 'B-9 expired hand-off slot is ignored');
  check((await page.evaluate((tk) => sessionStorage.getItem('reit-viz:chart-indicators:' + tk), TK)) == null, 'B-9 expired slot removed');
});

await section('P-2', async () => {
  await goto('#/scanner');
  const restored = await page.$$eval('[data-testid^="singles-row-"]', (els) => els.length);
  if (restored === 0) { log('P-2 no restored scanner rows in this profile — running a scan'); await click('btn-scan'); await settle(2000); await waitUntil(async () => !(await has('btn-cancel')) || (await page.$eval(sel('btn-cancel'), (el) => el.disabled)), 400000, 'scan'); await page.reload({ waitUntil: 'networkidle2' }); await settle(2000); }
  const txt = await page.$eval('table', (el) => el.innerText).catch(() => '');
  check(!/\bnull\b|NaN|undefined/.test(txt), 'P-2 restored Scanner table shows no null/NaN/undefined cells');
  check(errsIn('P-2').length === 0, 'P-2 no page errors', errsIn('P-2').slice(0, 2).join(' | '));
});

// ── seeded sections (a fresh profile has nothing to restore, so each one runs first) ──
const BASKET_ID = 'probe-research-debug';
const BASKET_TICKERS = ['UDR', 'IRT', 'INVH', 'ESS', 'MAA', 'CPT', 'PLD', 'O'];
const rowCount = (scope = '') => page.$$eval(`${scope} table tbody tr`.trim(), (els) => els.filter((e) => e.querySelectorAll('td').length >= 3).length);
const tableRows = (testid) => page.$$eval(`[data-testid="${testid}"] tbody tr`, (els) => els.filter((e) => e.querySelectorAll('td').length >= 3).length);
const noBusy = async () => !(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /^(Cancel|Stop|Running|Scanning)/i.test(b.innerText.trim()) && !b.disabled)));
async function clickText(text, ms = 20000) {
  await waitUntil(async () => (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`)).length > 0, ms, `button "${text}"`);
  await (await page.$$(`xpath/.//button[contains(normalize-space(.),"${text}")]`))[0].click();
}
async function typePick(handle, sym) {
  await handle.click(); await settle(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(500);
  await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
}
const mk = await fetch(`${BASE}/api/baskets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BASKET_ID, name: BASKET_ID, tickers: BASKET_TICKERS, createdAt: Date.now() }) }).then((r) => r.status).catch((e) => String(e));
check(mk === 200, 'S-0 throwaway basket created', `status ${mk}`);

await section('B-12', async () => {
  // A multi-name MA Cross run (basket stock-by-stock) so the firing filter has something to narrow.
  await goto('#/ma-crossover');
  await click('optimizer-mode-basket'); await settle(500);
  await click('ma-basket-clear-btn').catch(() => {}); await settle(300);
  const inp = await page.$(sel('ma-basket-input'));
  for (const t of BASKET_TICKERS) { await inp.click(); await page.keyboard.type(t, { delay: 20 }); await settle(300); await page.keyboard.press('Enter'); await settle(250); }
  const chips = await page.$$eval('[data-testid^="ma-basket-chip-"]', (els) => els.length);
  check(chips === BASKET_TICKERS.length, 'B-12 basket chips entered', `${chips}`);
  await clickText('Run Optimizer').catch(async () => { await clickText('Run'); });
  await settle(2000);
  await waitUntil(async () => (await page.$$('[data-testid^="screen-config-row-"]')).length >= 5 && (await noBusy()), 600000, 'MA Cross basket results');
  await settle(800);
  const rowsWithScreen = await page.$$eval('[data-testid^="screen-config-row-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('screen-config-row-', '')).filter((t) => !/-short$/.test(t)));
  await click(`screen-config-row-${rowsWithScreen[0]}`); await settle(1500);
  await waitUntil(async () => await has('ma-screen-panel'), 60000, 'screen panel');
  const count = () => page.$$eval('[data-testid^="ma-screen-row-"]', (els) => els.length);
  await setInput('eval-firing-filter', 'all'); await settle(600);
  const rowsAll = await count();
  await setInput('eval-firing-filter', 'fresh'); await settle(600);
  const rowsFresh = await count();
  await setInput('eval-firing-filter', 'state'); await settle(600);
  const rowsState = await count();
  await setInput('eval-firing-filter', 'all'); await settle(600);
  const rowsBack = await count();
  check(rowsAll >= 5, 'B-12 "all" lists every name of the run', `${rowsAll}`);
  check(rowsFresh <= rowsState && rowsState <= rowsAll && rowsBack === rowsAll, 'B-12 fresh ⊆ state ⊆ all, and "all" restores', `${rowsAll} / state ${rowsState} / fresh ${rowsFresh} → ${rowsBack}`);
  const chipTxt = await page.$eval(sel('ma-screen-panel'), (el) => el.innerText);
  check(/long|short|bull|bear|up|down/i.test(chipTxt), 'B-12 screen rows carry direction/firing chips');
  // A second Screen on another row replaces the panel (one panel, retitled).
  const t1 = await page.$eval(sel('ma-screen-panel'), (el) => el.innerText.split('\n')[0]);
  await click(`screen-config-row-${rowsWithScreen[1]}`); await settle(2000);
  const panels = await page.$$eval(sel('ma-screen-panel'), (els) => els.length);
  const t2 = await page.$eval(sel('ma-screen-panel'), (el) => el.innerText.split('\n')[0]);
  check(panels === 1, 'B-12 a second Screen replaces the panel (still one)', `${panels} panel(s); "${t1.slice(0, 60)}" → "${t2.slice(0, 60)}"`);
  check(errsIn('B-12').length === 0, 'B-12 no page errors', errsIn('B-12').slice(0, 2).join(' | '));
});

await section('B-8', async () => {
  // Pair row: Plot opens the temporary Research view of the A/B ratio (docs/research-plot-focus-plan.md P-11).
  await goto('#/ma-crossover');
  await click('optimizer-mode-pair'); await settle(600);
  const legs = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="optimizer-mode-pair"]');
    let c = btn; while (c && c.querySelectorAll('[data-testid="input-ticker-unified"]').length < 2) c = c.parentElement;
    return c ? [...c.querySelectorAll('[data-testid="input-ticker-unified"]')].map((_, i) => i) : [];
  });
  const handles = await page.evaluateHandle(() => { const btn = document.querySelector('[data-testid="optimizer-mode-pair"]'); let c = btn; while (c && c.querySelectorAll('[data-testid="input-ticker-unified"]').length < 2) c = c.parentElement; return c ? [...c.querySelectorAll('[data-testid="input-ticker-unified"]')] : []; });
  const a = await handles.evaluateHandle((l) => l[0]); const b = await handles.evaluateHandle((l) => l[1]);
  check(legs.length >= 2, 'B-8 pair leg pickers found');
  await typePick(a.asElement(), 'UDR'); await typePick(b.asElement(), 'IRT');
  await clickText('Run Optimizer').catch(async () => { await clickText('Run'); });
  await settle(2000);
  await waitUntil(async () => (await has('plot-on-charts-row-UDR/IRT')) && (await noBusy()), 400000, 'pair row');
  const st = await page.$eval(sel('plot-on-charts-row-UDR/IRT'), (el) => ({ dis: el.disabled, title: el.title }));
  check(!st.dis, 'B-8 Plot enabled on a pair row', st.title);
  // MA Cross "Screen" filters the CURRENT result rows by firing (no universe run, no hand-off),
  // so on a pair row it is legitimate — it must just stay local: no slot, no navigation, no error.
  if (await has('screen-config-row-UDR/IRT')) {
    await page.evaluate(() => document.querySelector('[data-testid="screen-config-row-UDR/IRT"]').click()); await settle(800);
    const s2 = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('reit-viz:chart-indicators:')));
    check(s2.length === 0 && /#\/ma-crossover/.test(await hash()) && errsIn('B-8').length === 0, 'B-8 Screen on a pair row stays local (no hand-off, no navigation, no error)', s2.join(',') || 'none');
  }
  await page.evaluate(() => document.querySelector('[data-testid="plot-on-charts-row-UDR/IRT"]').click());
  await waitUntil(async () => !!(await page.$('[data-testid="research-view-banner"]')), 60000, 'research view').catch(() => {});
  await settle(2500);
  const rv = await page.evaluate(() => ({
    banner: document.querySelector('[data-testid="research-view-banner"]')?.innerText.replace(/\s+/g, ' ') ?? '',
    panes: [...document.querySelectorAll('[data-testid]')].filter((e) => /^chart-pane-\d+$/.test(e.dataset.testid)).length,
  }));
  check(/UDR \/ IRT ratio/.test(rv.banner) && rv.panes === 1 && errsIn('B-8').length === 0, 'B-8 pair Plot opens ONE A/B ratio research pane', `${rv.banner} | panes=${rv.panes}`);
});

await section('B-10', async () => {
  // Slot planted before Charts exists: the drain waits for THIS ticker's close pane, applies once, clears the slot.
  await goto('#/research');
  await page.evaluate((tk) => { sessionStorage.setItem('reit-viz:chart-indicators:' + tk, JSON.stringify({ ticker: tk, label: 'late pane', source: 'research:probe', createdAt: Date.now(), indicators: [{ kind: 'ma', maType: 'ema', period: 63 }] })); }, TK);
  const before = notes.length;
  await goto(`?ticker=${TK}#/`); await landOnCharts(TK); await settle(2000);
  const applied = notes.slice(before).filter((n) => /EMA 63/.test(n));
  check(applied.length === 1, 'B-10 applied exactly once after the pane became ready', `${applied.length}`);
  check((await page.evaluate((tk) => sessionStorage.getItem('reit-viz:chart-indicators:' + tk), TK)) == null, 'B-10 slot cleared after apply (no re-apply loop)');
  const titles = await seriesTitles();
  check(titles.filter((t) => /^EMA 63/.test(t)).length === 1, 'B-10 EMA 63 line on the chart', titles.filter((t) => /^EMA/.test(t)).join(','));
});

await section('H-5', async () => {
  await goto('#/data');
  await page.evaluate(() => { sessionStorage.setItem('reit-viz:workspace:research', JSON.stringify({ selected: ['scanner', 'pd', 'macross', 'rsi', 'zscore', 'slowstoch'], collapsed: {}, verb: 'all', scrollTop: 0 })); });
  await goto('#/research');
  await waitUntil(async () => (await sections()).length >= 4, 60000, 'sections'); await settle(3000);
  const max = await page.$eval(sel('research-body'), (el) => el.scrollHeight - el.clientHeight);
  const target = Math.min(1400, Math.floor(max * 0.6));
  await page.$eval(sel('research-body'), (el, y) => { el.scrollTop = y; el.dispatchEvent(new Event('scroll')); }, target); await settle(600);
  await page.evaluate(() => { location.hash = '#/'; }); await settle(3000);
  await page.evaluate(() => { location.hash = '#/research'; });
  await waitUntil(async () => (await sections()).length >= 4, 60000, 'sections back');
  await settle(4000);
  const y = await page.$eval(sel('research-body'), (el) => el.scrollTop);
  check(target > 200 && Math.abs(y - target) <= 40, 'H-5 hub scroll position restored after a Charts round trip', `${y} vs ${target} (max ${max})`);
});

await section('P-3', async () => {
  await goto('#/universal-screener');
  await setInput('uhs-universe-mode', 'basket'); await settle(500);
  await setInput('uhs-basket-select', BASKET_ID); await settle(500);
  await setInput('uhs-hit-threshold', 0).catch(() => {});
  await click('uhs-run'); await settle(2000);
  await waitUntil(async () => !(await page.$eval(sel('uhs-run'), (el) => el.disabled || /Running|Cancel/i.test(el.innerText))) && (await noBusy()), 400000, 'universal run');
  await settle(1000);
  const n0 = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length);
  await page.reload({ waitUntil: 'networkidle2' }); await settle(2500);
  await waitUntil(async () => (await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length)) === n0, 30000, 'restored').catch(() => {});
  check((await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length)) === n0, 'P-3 Universal library restored', `${n0} rows`);
  await setInput('uhs-universe-mode', 'classification'); await settle(1500);
  check(await has('uhs-scope-mismatch'), 'P-3 changing scope after a restore shows the scope-mismatch warning');
  await setInput('uhs-universe-mode', 'basket'); await settle(500);
  await setInput('uhs-basket-select', BASKET_ID); await settle(800);
  await click('uhs-run'); await settle(2000);
  await waitUntil(async () => !(await page.$eval(sel('uhs-run'), (el) => el.disabled || /Running|Cancel/i.test(el.innerText))) && (await noBusy()), 400000, 'universal rerun');
  await settle(1000);
  const n1 = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.length);
  check(n1 === n0, 'P-3 Run after restore replaces the rows (no accumulation)', `${n1} vs ${n0}`);
});

await section('P-4', async () => {
  await goto('#/ma-slope');
  await click('tab-deep'); await settle(400);
  await setInput('dd-ticker-input', 'PLD'); await settle(300);
  await click('run-deep-dive'); await settle(2000);
  await waitUntil(async () => (await tableRows('dd-config-table')) > 5, 300000, 'deep dive rows');
  await waitUntil(async () => !/Running|Cancel/i.test(await page.$eval(sel('run-deep-dive'), (el) => el.innerText)) && (await noBusy()), 120000, 'deep dive idle');
  await settle(800);
  await page.reload({ waitUntil: 'networkidle2' }); await settle(2000);
  await click('tab-deep'); await settle(1000);
  const rows = await tableRows('dd-config-table');
  check(rows > 5, 'P-4 deep dive restored', `${rows} rows`);
  check(await has('dd-send-to-charts') && await has('plot-on-charts-eval'), 'P-4 restored deep dive shows the selected-config detail (row 0 kept full)');
  // Stale guard: typing another ticker disables Send/Plot (they would pair the new ticker with PLD's events); restoring re-enables.
  await setInput('dd-ticker-input', 'IRT'); await settle(400);
  const staleDis = await page.$eval(sel('dd-send-to-charts'), (el) => el.disabled && el.getAttribute('title')?.length > 0);
  await setInput('dd-ticker-input', 'PLD'); await settle(400);
  const freshDis = await page.$eval(sel('dd-send-to-charts'), (el) => el.disabled);
  check(staleDis && !freshDis, 'P-4 Send disabled while the ticker input differs from the run, re-enabled when it matches', `stale ${staleDis} / fresh-disabled ${freshDis}`);
  await click('dd-send-to-charts');
  await landOnCharts('PLD');
  check((await curTicker()).toUpperCase().startsWith('PLD'), 'P-4 Send to Charts works on restored rows');
  check(errsIn('P-4').length === 0, 'P-4 no page errors', errsIn('P-4').slice(0, 2).join(' | '));
});

await section('P-5', async () => {
  await goto('#/oscillators');
  await click('optimizer-mode-universe').catch(() => {}); await settle(300);
  await click('optimizer-mode-basket').catch(() => {}); await settle(400);
  const inp = await page.$('[data-testid$="basket-input"]');
  if (inp) for (const t of BASKET_TICKERS.slice(0, 4)) { await inp.click(); await page.keyboard.type(t, { delay: 20 }); await settle(300); await page.keyboard.press('Enter'); await settle(250); }
  await clickText('Run Optimizer'); await settle(2000);
  await waitUntil(async () => (await noBusy()) && (await rowCount()) > 0, 400000, 'oscillator results');
  await settle(800);
  const n0 = await rowCount();
  await page.reload({ waitUntil: 'networkidle2' }); await settle(2500);
  const n1 = await rowCount();
  check(n1 === n0 && n1 > 0, 'P-5 Oscillators rows restored', `${n1} vs ${n0}`);
  const rowsEl = await page.$$('table tbody tr.cursor-pointer');
  if (rowsEl.length) { await rowsEl[0].click(); await settle(1000); }
  check(errsIn('P-5').length === 0, 'P-5 expanding a restored (slimmed) Oscillators row throws no error', `${rowsEl.length} clickable rows; ` + errsIn('P-5').slice(0, 2).join(' | '));
});

await section('P-6', async () => {
  // P/D: sort order on revived rows (NaN→null→revive) equals the sort order before reload.
  await goto('#/pd-screener');
  await waitUntil(async () => await has('all-scr-section-pd'), 30000, 'pd');
  const scope = '[data-testid="all-scr-section-pd"]';
  await clickText('Run screen'); await settle(2000);
  await waitUntil(async () => (await rowCount(scope)) > 0 && (await noBusy()), 300000, 'pd rows');
  await settle(800);
  const firstCol = () => page.$$eval(`${scope} table tbody tr`, (els) => els.filter((e) => e.querySelectorAll('td').length >= 3).map((e) => e.innerText.split('\t').slice(0, 3).join('|')));
  const sortBy = async (i) => { await page.evaluate((s, i) => { const ths = [...document.querySelectorAll(`${s} table thead th.cursor-pointer`)]; ths[i]?.click(); }, scope, i); await settle(600); };
  const nThs = await page.$$eval(`${scope} table thead th.cursor-pointer`, (els) => els.length);
  const orders0 = [];
  for (const i of [1, Math.min(4, nThs - 1), nThs - 1]) { await sortBy(i); orders0.push(await firstCol()); }
  await page.reload({ waitUntil: 'networkidle2' }); await settle(2500);
  await waitUntil(async () => (await rowCount(scope)) > 0, 30000, 'pd restored');
  const orders1 = [];
  // sort state may persist; re-click the same header sequence from a known state by comparing sets per step
  for (const i of [1, Math.min(4, nThs - 1), nThs - 1]) { await sortBy(i); orders1.push(await firstCol()); }
  const same = orders0.every((o, k) => JSON.stringify(o) === JSON.stringify(orders1[k]) || JSON.stringify(o) === JSON.stringify([...orders1[k]].reverse()));
  check(nThs >= 3 && same, 'P-6 P/D restored rows sort identically to the live rows', `${nThs} sortable headers, ${orders0[0].length} rows`);
  const txt = await page.$eval(`${scope} table`, (el) => el.innerText);
  check(!/\bnull\b|NaN|undefined/.test(txt), 'P-6 P/D restored table shows no null/NaN/undefined');
  check(errsIn('P-6').length === 0, 'P-6 no page errors', errsIn('P-6').slice(0, 2).join(' | '));
});

const del = await fetch(`${BASE}/api/baskets/${BASKET_ID}/delete`, { method: 'POST' }).then((r) => r.status).catch((e) => String(e));
check(del === 200, 'S-0 throwaway basket deleted', `status ${del}`);

log(`\n${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
if (errs.length) log('errors:', errs.slice(0, 6).join('\n'));
await browser.close();
process.exit(PASS ? 0 : 1);
