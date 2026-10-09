// Phase 4 (H-1..H-8) of docs/oscillators-pairs-verify-plan.md — pair hand-offs INTO
// Charts (pair-to-charts RELVAL pane, pair-remap-to-charts remap + markers on the
// anchor leg), navigateToPairs from other surfaces, basket legs (P5), Event Lab pair
// show-on-chart (P3), pair modes on five pages, Sidebar pair math spread (P12), and
// the persistence of chart-signal slots (P2, documented). Read-only: prefs / kv /
// workspaces / custom-charts / classification-overrides are blocked at the NETWORK
// level; the only server write is a throwaway basket (deleted at the end).
//   QOL_BASE=http://localhost:5199 node verify-pairs-handoffs.mjs   (default)
//   NODE_TLS_REJECT_UNAUTHORIZED=0 QOL_BASE=https://45.63.20.126 QOL_API=https://45.63.20.126 node verify-pairs-handoffs.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const IS_DEV = /localhost|127\.0\.0\.1/.test(BASE); // source-level proofs (dynamic /src imports) only exist on the Vite dev server
const API = process.env.QOL_API || BASE;
const A = process.env.QOL_TICKER || 'UDR';
const B = process.env.QOL_PAIR_B || 'IRT';
const SHOT = process.env.QOL_SHOT || '';
const BASKET_ID = 'verify-pairs-h4';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => {
  const t = m.text();
  if (/\[ChartPane\]|\[Dashboard\]|\[Pairs\]/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 220));
  // 502s are the proxied /api/basket/ohlc upstream timing out for a throwaway basket — logged as a note, not an app error
  if (!IS_DEV && /module script|dynamically imported module/.test(t)) return; // dev-only /src imports attempted on a bundled build
  if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|404|502/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300));
  else if (/502/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 160));
});
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[pairs-handoffs]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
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
async function typeEnter(testid, text) {
  const h = await page.$(sel(testid)); const input = (await h.evaluate((el) => el.tagName)) === 'INPUT' ? h : await h.$('input');
  await input.click(); await settle(150);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(text, { delay: 20 }); await settle(200); await page.keyboard.press('Enter'); await settle(600);
}
// UnifiedTickerPicker commits on mousedown; robust recipe: real click, Ctrl+A, type, ArrowDown, Enter.
async function pickTicker(inputHandle, sym) {
  await inputHandle.click(); await settle(200);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.type(sym, { delay: 30 }); await settle(600);
  await page.keyboard.press('ArrowDown'); await settle(150); await page.keyboard.press('Enter'); await settle(500);
}
async function pickerInput(testid) { const root = await page.$(sel(testid)); if (!root) return null; const tag = await root.evaluate((el) => el.tagName); return tag === 'INPUT' ? root : (await root.$('input')) ?? root; }
async function radixSelect(triggerTid, optionText) {
  // Close any popover left open (a cmdk leg picker's items are role="option" too).
  if (await page.$('[cmdk-input]')) { await page.keyboard.press('Escape'); await settle(300); }
  await click(triggerTid); await settle(500);
  let opt = await page.$$(`xpath/.//*[@role="option" and normalize-space(.)="${optionText}"]`);
  if (!opt.length) opt = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"${optionText}")]`);
  if (!opt.length) { log(`radixSelect ${optionText}: no option found`); await page.keyboard.press('Escape'); return false; }
  // Long lists: the option may sit outside the viewport (Radix's own viewport does not follow scrollIntoView
  // reliably in headless). Use Radix's keyboard path: typeahead jumps to the option, Enter selects it.
  // Typeahead only for plain-ASCII labels — "A−B" (U+2212 minus) can't be typed as a key.
  if (/^[ -~]+$/.test(optionText)) {
    await page.keyboard.type(optionText, { delay: 40 }); await settle(300);
    const active = await page.evaluate(() => { const a = document.activeElement; return a && a.getAttribute('role') === 'option' ? a.textContent.trim() : null; });
    if (active && active.toUpperCase().startsWith(optionText.toUpperCase())) { await page.keyboard.press('Enter'); await settle(500); return true; }
  }
  await opt[0].evaluate((el) => el.scrollIntoView({ block: 'center' })); await settle(200);
  const r = await opt[0].boundingBox(); if (!r || r.y < 0 || r.y > 990) { log(`radixSelect ${optionText}: option box ${JSON.stringify(r)} (${opt.length} matches)`); await page.keyboard.press('Escape'); return false; }
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(500); return true;
}
async function gotoRoute(route) {
  await page.goto('about:blank');
  await page.goto(`${BASE}/#${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  await settle(1000);
}
const bodyText = () => page.evaluate(() => document.body.innerText);
// ── chart introspection ──
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
const allSeries = async () => page.evaluate(() => {
  const out = []; const m = window.__chartsPanes; if (!m || !m.size) return out;
  for (const [id, chart] of m) { try { for (const pane of chart.panes()) for (const s of pane.getSeries()) { let o; try { o = s.options(); } catch { continue; } let n = 0, last = null; try { const d = s.data(); n = d.length; last = d[d.length - 1]; } catch {} out.push({ chart: id, type: (s.seriesType && s.seriesType()) || '', title: o.title || s.__labelsOffTitle || '', n, last }); } } catch {} }
  return out;
});
const inkOf = async (rgb, tol = 40, minA = 20) => page.evaluate(([rgb, tol, minA]) => {
  const panes = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].filter((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid')));
  let n = 0;
  for (const pane of panes) for (const c of pane.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < minA) continue; if (Math.abs(data[i] - rgb[0]) <= tol && Math.abs(data[i + 1] - rgb[1]) <= tol && Math.abs(data[i + 2] - rgb[2]) <= tol) n++; } } catch {} }
  return n;
}, [rgb, tol, minA]);
const GREEN = [34, 197, 94], RED = [239, 68, 68];
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
async function chartsArrive(tk, ms = 90000) {
  await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(tk.toUpperCase()) && (await chartReady()), ms, `Charts on ${tk}`);
  await settle(3000);
}
const pairsLegs = () => page.evaluate(() => {
  // /pairs leg pickers carry the legs as input values (TickerPicker testIds pairs-ticker-a/b)
  const v = (t) => { const el = document.querySelector(`[data-testid="${t}"]`); if (!el) return ''; const i = el.tagName === 'INPUT' ? el : el.querySelector('input'); return ((i && i.value) || el.textContent || '').trim().toUpperCase(); };
  const a = v('pairs-ticker-a'), b = v('pairs-ticker-b');
  if (a && b) return [a, b];
  const t = document.body.innerText.slice(0, 3000);
  const m = t.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  return m ? [m[1], m[2]] : null;
});
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
async function section(id, fn) {
  if (ONLY.length && !ONLY.some((o) => id.startsWith(o))) return;
  phase = id; const t0 = Date.now();
  try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); await shot(`pairs-${id}-error`); }
  log(`${id} took ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
const clearSession = () => page.evaluate(() => { for (const k of Object.keys(sessionStorage)) if (/reit-viz:(chart-signals|pair-to-charts|pair-remap-to-charts)/.test(k)) sessionStorage.removeItem(k); localStorage.removeItem('reit-viz.dashboard.pending-symbol'); });
const relvalLanding = async (a, b) => {
  const tk = await curTicker(); const ss = await allSeries(); const txt = await bodyText();
  const hasPairLabel = new RegExp(`${a}\\s*/\\s*${b}`, 'i').test(txt);
  const bigLine = ss.filter((s) => s.type === 'Line' && s.n > 100);
  return { tk, hasPairLabel, lines: bigLine.length, titles: ss.filter((s) => s.n > 100).map((s) => s.title).slice(0, 6) };
};
const recentDate = async () => page.evaluate(() => { const m = window.__chartsPanes; for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { const d = s.data(); if (d.length > 100) return d[d.length - 30].time; } catch {} } return null; });

// ═══ boot: prime Charts once so the app shell + workbook are loaded ═══
await page.goto(`${BASE}/?ticker=${A}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${A}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts boot');
const REF_DATE = await recentDate();
log('booted on', await curTicker(), 'ref date', REF_DATE);

// ═══ H-1 pair-to-charts writers → RELVAL pane ═══
await section('H-1a', async () => {
  await clearSession();
  await gotoRoute('/pair-ratios');
  await page.waitForSelector(sel('pair-ratios-page'), { timeout: 30000 });
  await tryWait(async () => (await has('pair-row-0')), 120000, 'pair-ratios rows');
  const rowTxt = await page.$eval(sel('pair-row-0'), (el) => el.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
  const legs = rowTxt.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  check(!!legs, 'H-1a /pair-ratios first row names a pair', rowTxt.slice(0, 80));
  if (!legs) return;
  await click('pair-row-0');
  const payload = await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'));
  await chartsArrive(legs[1]);
  const r = await relvalLanding(legs[1], legs[2]);
  check(r.tk.toUpperCase() === legs[1].toUpperCase(), 'H-1a Charts current-ticker = leg A', `${r.tk} (payload ${payload ?? 'drained'})`);
  check(r.hasPairLabel && r.lines >= 1, 'H-1a RELVAL pane rendered (pair label + a data-bearing line series)', `${r.lines} lines, titles ${r.titles.join(' | ')}`);
  check((await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-to-charts'))) == null, 'H-1a pair-to-charts drained on mount');
});
await section('H-1b', async () => {
  await clearSession();
  await gotoRoute('/mtf-setups');
  await page.waitForSelector(sel('mtf-run'), { timeout: 30000 });
  await click('mtf-scope-pair').catch(() => {}); await settle(400);
  const pa = await pickerInput('mtf-pair-a'), pb = await pickerInput('mtf-pair-b');
  if (!pa || !pb) { check(false, 'H-1b mtf pair pickers present'); return; }
  await pickTicker(pa, A); await pickTicker(pb, B);
  // prod keeps Run disabled while the legs' hourly data loads — clicking early starts nothing
  await tryWait(() => page.$eval(sel('mtf-run'), (el) => !el.disabled), 120000, 'mtf-run enabled');
  await click('mtf-run');
  await tryWait(() => page.$eval(sel('mtf-run'), (el) => /cancel/i.test(el.innerText) || el.disabled), 15000, 'mtf scan started');
  const got = await tryWait(async () => (await page.$$('[data-testid^="mtf-row-"]')).length > 0, 240000, 'mtf pair rows');
  check(got, 'H-1b MTF pair scan produced rows');
  if (!got) return;
  const btn = await page.$(`[data-testid^="mtf-row-"] button`);
  check(!!btn, 'H-1b row has an open-on-chart button');
  if (!btn) return;
  await btn.click();
  await chartsArrive(A);
  const r = await relvalLanding(A, B);
  const sig = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), A);
  check(r.tk.toUpperCase() === A && r.hasPairLabel, 'H-1b MTF pair → Charts RELVAL pane on leg A', `${r.tk} label=${r.hasPairLabel}`);
  check(!!sig && /MTF/i.test(sig), 'H-1b MTF wrote chart-signals keyed to leg A', (sig || '').slice(0, 80));
  const ink = (await inkOf(GREEN)) + (await inkOf(RED));
  check(ink > 0, 'H-1b entry markers (vertical lines) inked on the pane', `${ink} px`);
});
await section('H-1c', async () => {
  await clearSession();
  await gotoRoute('/ma-slope');
  await page.waitForSelector(sel('ma-slope-page'), { timeout: 30000 });
  await click('freq-daily').catch(() => {});
  await setControl('scan-scope', 'pairs').catch(() => {});
  await settle(400);
  if (!(await has('ma-slope-pairs-input'))) { check(false, 'H-1c ma-slope pairs textarea present'); return; }
  await setControl('ma-slope-pairs-input', `${A}/${B}`); await settle(300);
  await click('run-scan');
  const got = await tryWait(async () => (await page.$$eval('table tbody tr', (els) => els.filter((e) => /Chart/.test(e.innerText)).length)) > 0, 240000, 'ma-slope pair rows');
  check(got, 'H-1c MA Slope pair scan produced a row with a Chart button');
  if (!got) return;
  const btn = await page.$$(`xpath/.//tbody//button[normalize-space(text())="Chart"]`);
  await btn[0].click();
  await chartsArrive(A);
  const r = await relvalLanding(A, B);
  const sig = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), A);
  check(r.tk.toUpperCase() === A && r.hasPairLabel, 'H-1c MA Slope pair → Charts RELVAL pane on leg A', `${r.tk} label=${r.hasPairLabel}`);
  check(!!sig && /MA Slope/.test(sig), 'H-1c MA Slope wrote chart-signals keyed to leg A', (sig || '').slice(0, 80));
});

// ═══ H-2 pair-remap-to-charts → remapped layout + markers on the anchor leg (P4) ═══
await section('H-2', async () => {
  await clearSession();
  // seed a signal slot for leg A BEFORE the remap
  await page.evaluate(([t, d]) => sessionStorage.setItem(`reit-viz:chart-signals:${t}`, JSON.stringify({ ticker: t, label: 'probe', signals: [{ date: d, direction: 'up', label: '▲' }, { date: d, direction: 'down', label: '▼' }] })), [A, REF_DATE]);
  await gotoRoute('/pairs');
  await page.waitForSelector(sel('pairs-open-in-charts'), { timeout: 60000 });
  await settle(2500);
  const legs = (await pairsLegs()) || ['ESS', 'MAA'];
  await click('pairs-open-in-charts');
  await waitUntil(async () => /\//.test(await curTicker()) && (await chartReady()), 90000, 'remapped Charts');
  await settle(4000);
  const tk = await curTicker();
  check(/\//.test(tk), 'H-2 Charts active ticker is the pair after remap', tk);
  check((await page.evaluate(() => sessionStorage.getItem('reit-viz:pair-remap-to-charts'))) == null, 'H-2 pair-remap-to-charts drained');
  // markers keyed to THIS pair's leg A: re-seed for the actual leg A of the remapped pair and reload state via a fresh remap
  const legA = tk.split('/')[0].trim().toUpperCase();
  await page.evaluate(([t, d]) => sessionStorage.setItem(`reit-viz:chart-signals:${t}`, JSON.stringify({ ticker: t, label: 'probe', signals: [{ date: d, direction: 'up', label: '▲' }, { date: d, direction: 'down', label: '▼' }] })), [legA, REF_DATE]);
  await page.evaluate((p) => sessionStorage.setItem('reit-viz:pair-remap-to-charts', p), tk);
  await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
  await waitUntil(async () => /\//.test(await curTicker()) && (await chartReady()), 90000, 'remapped Charts (reload)');
  await settle(4000);
  const g = await inkOf(GREEN), r = await inkOf(RED);
  check(g + r > 0, 'H-2/P4 chart-signal markers keyed to leg A render on the remapped "A/B" layout', `green ${g} red ${r} px (ticker ${await curTicker()})`);
});

// ═══ H-3 navigateToPairs from other surfaces ═══
async function expectPairsPage(a, b, label) {
  await tryWait(async () => /#\/pairs/.test(page.url()), 30000, 'pairs route');
  await page.waitForSelector(sel('pairs-open-in-charts'), { timeout: 60000 }).catch(() => {});
  await settle(2500);
  const legs = await pairsLegs();
  const ok = !!legs && ((legs[0] === a && legs[1] === b) || (legs[0] === b && legs[1] === a));
  if (!ok) await shot(`fail-${label.replace(/\W+/g, '_')}`);
  check(ok, `${label} → /pairs shows the clicked pair`, `${legs ? legs.join('/') : 'none'} vs ${a}/${b} @ ${page.url().replace(/^.*#/, '#')}`);
}
await section('H-3a', async () => {
  await gotoRoute('/heatmap');
  await page.waitForSelector(sel('heatmap-view-mode'), { timeout: 60000 });
  const ok = await radixSelect('heatmap-view-mode', 'Pair');
  check(ok, 'H-3a Heatmap view mode → Pair Matrix option');
  const got = await tryWait(async () => (await page.$$('[data-testid^="heatmap-matrix-cell-"]')).length > 0, 120000, 'matrix cells');
  check(got, 'H-3a pair matrix cells rendered');
  if (!got) return;
  const cell = await page.$$eval('[data-testid^="heatmap-matrix-cell-"]', (els) => { const e = els.find((x) => /-?\d/.test(x.innerText)); return e ? { tid: e.getAttribute('data-testid'), txt: e.innerText.trim() } : null; });
  check(!!cell && Number.isFinite(parseFloat(cell.txt)), 'H-6a matrix cell carries a finite z', cell ? `${cell.tid}: ${cell.txt}` : 'none');
  if (!cell) return;
  // tickers can contain hyphens (SUPR-GB); take the legs from the detail heading instead of splitting the test id
  await page.click(sel(cell.tid)); await settle(1500);
  const heading = await page.$eval(sel('heatmap-pair-detail'), (el) => el.innerText.replace(/\s+/g, ' ').slice(0, 120)).catch(() => '');
  const hm = heading.match(/([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})/);
  if (await has('heatmap-pair-detail-open-pairs')) { await click('heatmap-pair-detail-open-pairs'); if (hm) await expectPairsPage(hm[1], hm[2], 'H-3a Heatmap cell'); else { await tryWait(async () => /#\/pairs/.test(page.url()), 30000, 'pairs'); check(/#\/pairs/.test(page.url()), 'H-3a Heatmap cell → /pairs route', heading); } }
  else check(false, 'H-3a heatmap pair detail opened', cell.tid);
});
await section('H-3b', async () => {
  await gotoRoute('/ranking');
  await page.waitForSelector(sel('rank-mode-pairs'), { timeout: 60000 });
  await click('rank-mode-pairs'); await settle(1500);
  const got = await tryWait(async () => (await page.$$eval('table tbody tr', (els) => els.filter((e) => /\//.test(e.innerText)).length)) > 0, 180000, 'ranking pair rows');
  check(got, 'H-6b Ranking pairs mode renders pair rows');
  if (!got) return;
  const rowTxt = await page.$$eval('table tbody tr', (els) => els.find((e) => /\//.test(e.innerText)).innerText.replace(/\s+/g, ' '));
  const m = rowTxt.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
  const rows = await page.$$('table tbody tr'); for (const r of rows) { if (/\//.test(await r.evaluate((e) => e.innerText))) { await r.click(); break; } }
  await settle(1500);
  if (await has('rank-pair-detail-open-pairs')) { await click('rank-pair-detail-open-pairs'); await expectPairsPage(m[1], m[2], 'H-3b Ranking pair row'); }
  else check(false, 'H-3b ranking pair detail opened', rowTxt.slice(0, 60));
});
await section('H-3c', async () => {
  await gotoRoute('/distributions');
  await page.waitForSelector(sel('dist-mode-pair'), { timeout: 60000 });
  await click('dist-mode-pair'); await settle(600);
  await typeEnter('dist-pair-input', `${A}/${B}`);
  const got = await tryWait(async () => (await has(`dist-pair-card-${A}-${B}`)), 120000, 'dist pair card');
  check(got, 'H-6c Distributions pair card rendered', `${A}/${B}`);
  if (!got) return;
  const cardTxt = await page.$eval(sel(`dist-pair-card-${A}-${B}`), (el) => el.innerText.replace(/\s+/g, ' ').slice(0, 120));
  check(/z|σ|%/i.test(cardTxt), 'H-6c pair card carries stats', cardTxt);
  await click(`dist-pair-card-${A}-${B}`); await settle(1500);
  if (await has('dist-pair-detail-open-pairs')) { await click('dist-pair-detail-open-pairs'); await expectPairsPage(A, B, 'H-3c Distributions pair card'); }
  else check(false, 'H-3c distributions pair detail opened');
});
await section('H-3d', async () => {
  await gotoRoute('/levels');
  await page.waitForSelector(sel('cs-run'), { timeout: 30000 });
  await click('cs-source-pair'); await settle(300);
  await setControl('cs-pair-a', A); await setControl('cs-pair-b', B); await settle(200);
  for (const d of ['horizontal', 'ma', 'fib', 'trendlines', 'donchian', 'squeeze']) { try { const cur = await page.$eval(sel(`cs-scan-${d}`), (el) => el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked'); if (cur !== (d === 'horizontal')) await page.click(sel(`cs-scan-${d}`)); } catch {} }
  await click('cs-run');
  await tryWait(async () => !(await has('cs-stop')), 180000, 'levels pair run');
  const got = await tryWait(async () => (await has('sr-send-charts-0')), 20000, 'level rows');
  check(got, 'H-3d Levels pair mode produced level rows');
  if (!got) return;
  await click('sr-send-charts-0');
  // Since the research view (a648caf) a Levels pair row opens CHARTS on a
  // temporary one-pane view of the A/B ratio with the level drawn — not /pairs.
  await tryWait(async () => /#\/(\?|$)/.test(page.url().replace(/^[^#]*/, '')), 30000, 'charts route');
  const banner = await tryWait(async () => {
    const t = await page.evaluate(() => document.body.innerText);
    const flat = t.replace(/\s+/g, ' ');
    return flat.includes('Research view') && (flat.includes(`${A} / ${B} ratio`) || flat.includes(`${B} / ${A} ratio`));
  }, 30000, 'research view banner');
  if (!banner) await shot('fail-H-3d-banner');
  check(banner, 'H-3d Levels pair send → Charts research view of the A/B ratio', page.url().replace(/^.*#/, '#'));
});
await section('H-3e', async () => {
  await gotoRoute('/pair-rank');
  await page.waitForSelector(sel('prk-run'), { timeout: 30000 });
  // shrink the scope: add just a few names so the scan is quick
  for (const t of [A, B, 'PLD', 'INVH']) { if (await has('prk-add-input')) { await typeEnter('prk-add-input', t); } }
  await click('prk-run');
  const got = await tryWait(async () => (await page.$$('[data-testid^="prk-row-"]')).filter(Boolean).length > 0 && !(await has('prk-cancel')), 240000, 'pair-rank rows');
  check(got, 'H-3e Pair Rank run produced ranked rows');
  if (!got) return;
  const rowTid = await page.$$eval('[data-testid^="prk-row-"]', (els) => els.map((e) => e.getAttribute('data-testid')).find((t) => /^prk-row-[A-Z0-9.\-]+$/.test(t)));
  if (!rowTid) { check(false, 'H-3e a prk-row-<ticker> row exists'); return; }
  await page.click(sel(rowTid)); await settle(1200);
  const detailBtn = await page.$(`[data-testid^="prk-row-detail-"] button`);
  // open the pair detail via any "vs" button inside the expanded row, then the Pairs hand-off
  const opened = await tryWait(async () => (await has('prk-detail-open-pairs')), 8000, 'prk detail');
  if (!opened) { const b = await page.$$(`xpath/.//*[starts-with(@data-testid,"prk-row-detail-")]//button`); if (b.length) { await b[0].click(); await settle(1200); } }
  if (await has('prk-detail-open-pairs')) {
    const txt = await page.$eval(sel('prk-detail'), (el) => el.innerText.replace(/\s+/g, ' ').slice(0, 120)).catch(() => '');
    const m = txt.match(/\b([A-Z][A-Z0-9.\-]{0,9})\s*\/\s*([A-Z][A-Z0-9.\-]{0,9})\b/);
    await click('prk-detail-open-pairs');
    if (m) await expectPairsPage(m[1], m[2], 'H-3e Pair Rank detail'); else { await tryWait(async () => /#\/pairs/.test(page.url()), 30000, 'pairs'); check(/#\/pairs/.test(page.url()), 'H-3e Pair Rank detail → /pairs route'); }
  } else check(false, 'H-3e pair detail with open-in-Pairs reachable from the ranked row', rowTid);
});

// ═══ H-4 basket legs survive the pair-to-charts writer (P5) ═══
await section('H-4', async () => {
  const mk = await fetch(`${API}/api/baskets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BASKET_ID, name: BASKET_ID, tickers: [B, 'INVH', 'ESS'], createdAt: Date.now() }) }).then((r) => r.status).catch((e) => String(e));
  check(mk === 200, 'H-4 throwaway basket created', `status ${mk}`);
  // unit-level: the shared splitter used by MTF/MaSlope keeps BASKET:<id> legs intact
  const r = await page.evaluate(async (id) => {
    try {
      const mod = await import('/src/lib/pairSymbol.ts');
      return { plain: mod.splitPairSymbol('UDR/IRT'), basket: mod.splitPairSymbol(`UDR/BASKET:${id}`), auto: mod.splitPairSymbol('WELL/BASKET:auto:subindustry:Health Care REITs'), bad: mod.splitPairSymbol('UDR'), anchor: mod.pairAnchor(`UDR/BASKET:${id}`) };
    } catch (e) { return { error: String(e) }; }
  }, BASKET_ID);
  if (!IS_DEV) log('SKIP: H-4/P5 splitPairSymbol keeps basket legs (colons + spaces) intact — source-level proof, dev server only'); else
  check(!r.error && r.plain?.[1] === 'IRT' && r.basket?.[1] === `BASKET:${BASKET_ID}` && r.auto?.[1] === 'BASKET:auto:subindustry:Health Care REITs' && r.bad === null && r.anchor === 'UDR', 'H-4/P5 splitPairSymbol keeps basket legs (colons + spaces) intact', JSON.stringify(r).slice(0, 200));
  // the two writers import it (source-level proof through the dev server)
  const uses = await page.evaluate(async () => { const out = {}; for (const f of ['/src/pages/MTFSetups.tsx', '/src/pages/MaSlope.tsx', '/src/pages/eventlab/StudyFamily.tsx', '/src/components/ChartArea.tsx']) { try { const t = await (await fetch(f)).text(); out[f] = /splitPairSymbol|pairAnchor/.test(t); } catch { out[f] = 'fetch-failed'; } } return out; });
  if (!IS_DEV) log('SKIP: H-4/P5 MTF + MaSlope writers and ChartArea use the shared pair-symbol helper — source-level proof, dev server only'); else
  check(uses['/src/pages/MTFSetups.tsx'] === true && uses['/src/pages/MaSlope.tsx'] === true && uses['/src/components/ChartArea.tsx'] === true, 'H-4/P5 MTF + MaSlope writers and ChartArea use the shared pair-symbol helper', JSON.stringify(uses));
  // end-to-end: hand Dashboard a basket-leg payload and confirm it builds the RELVAL pane (Charts accepts BASKET legs)
  await page.evaluate(([a, id]) => sessionStorage.setItem('reit-viz:pair-to-charts', JSON.stringify({ tickerA: a, tickerB: `BASKET:${id}`, metric: 'close' })), [A, BASKET_ID]);
  // Dashboard drains the key on MOUNT — a same-URL goto from Charts is not a remount, so bounce through about:blank.
  await page.goto('about:blank');
  await page.goto(`${BASE}/#/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await tryWait(async () => (await chartReady()) && (await curTicker()).toUpperCase() === A, 90000, 'basket-leg RELVAL');
  await settle(3000);
  const txt = await bodyText(); const ss = await allSeries();
  check(new RegExp(`${A}\\s*/\\s*(${BASKET_ID}|BASKET)`, 'i').test(txt) && ss.some((s) => s.type === 'Line' && s.n > 100), 'H-4 Dashboard builds a RELVAL pane for a BASKET leg', `ticker ${await curTicker()}, lines ${ss.filter((s) => s.n > 100).length}`);
});

// ═══ H-5 Event Lab Study family pair → Charts RELVAL (P3) ═══
await section('H-5', async () => {
  await clearSession();
  await gotoRoute('/price-action');
  await page.waitForSelector(sel('button-mode-pairs'), { timeout: 60000 });
  await click('button-mode-pairs'); await settle(600);
  const pa = await pickerInput('study-picker-a'), pb = await pickerInput('study-picker-b');
  if (!pa || !pb) { check(false, 'H-5 study pair pickers present'); return; }
  await pickTicker(pa, A); await pickTicker(pb, B);
  await click('button-run-study');
  const got = await tryWait(async () => (await has('button-show-on-chart')), 180000, 'study result');
  check(got, 'H-5 study on a pair ran (show-on-chart button visible)');
  if (!got) return;
  await click('button-show-on-chart');
  await chartsArrive(A);
  const r = await relvalLanding(A, B);
  const sig = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), A);
  check(r.tk.toUpperCase() === A && r.hasPairLabel, 'H-5/P3 Study pair show-on-chart lands on the A/B RELVAL pane (not leg A alone)', `${r.tk} label=${r.hasPairLabel} titles ${r.titles.join(' | ')}`);
  check(!!sig && /Pair/.test(sig), 'H-5 chart-signals keyed to leg A carry the Pair label', (sig || '').slice(0, 80));
});

// ═══ H-6 remaining pair modes (Heatmap/Ranking/Distributions covered in H-3) ═══
await section('H-6d', async () => {
  await gotoRoute('/spread');
  await page.waitForSelector(sel('spread-mode-pair'), { timeout: 60000 });
  await click('spread-mode-pair'); await settle(600);
  // legs are Radix Selects
  const okA = await radixSelect('spread-ticker-a', 'WELL'); const okB = await radixSelect('spread-ticker-b', 'VTR');
  if (!okA || !okB) log('H-6d note: could not pick WELL/VTR via the selects', okA, okB);
  const got = await tryWait(async () => (await page.$$('[data-testid^="spread-row-"]')).length > 0 || (await has('spread-pair-panel')), 120000, 'spread pair rows');
  const txt = await page.$eval(sel('spread-pair-panel'), (el) => el.innerText.replace(/\s+/g, ' ').slice(0, 160)).catch(() => '');
  check(got && /WELL/.test(txt) && /VTR/.test(txt), 'H-6d Div Spread pair mode renders the WELL/VTR panel', txt.slice(0, 100));
});
await section('H-6e', async () => {
  await gotoRoute('/val-rerate');
  await page.waitForSelector(sel('rerate-pair-input'), { timeout: 60000 });
  await typeEnter('rerate-pair-input', `${A}/${B}`);
  const got = await tryWait(async () => (await has(`rerate-pair-chip-${A}-${B}`)) || (await page.$$('[data-testid^="rerate-pair-row-"]')).length > 0, 120000, 'rerate pair row');
  const rows = await page.$$eval('[data-testid^="rerate-pair-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 100)));
  check(got && rows.length > 0, 'H-6e Re-Rate pinned pair row rendered', rows[0] || 'none');
});

// ═══ H-7 Sidebar "Pairs & Formula" spread keeps negative points (P12) ═══
await section('H-7', async () => {
  await clearSession();
  await page.goto(`${BASE}/?ticker=${A}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await waitUntil(chartReady, 90000, 'charts');
  if (!(await has('pf-mode-pair'))) { const hs = await page.$$(`xpath/.//*[contains(normalize-space(text()),"Pairs & Formula")]`); if (hs.length) { await hs[0].click(); await settle(600); } }
  if (!(await has('pf-mode-pair'))) { check(false, 'H-7 Pairs & Formula section reachable'); return; }
  await click('pf-mode-pair'); await settle(400);
  // cmdk leg pickers: open popover, type, click the [cmdk-item] by bounding box
  // Pickers focus their own search box on open (popover.tsx) — type + Enter like a user.
  // (Querying the first [cmdk-input] on the page hit another picker's box.)
  const pickLeg = async (tid, sym) => {
    await click(tid); await settle(600);
    await page.keyboard.type(sym, { delay: 30 }); await settle(600);
    await page.keyboard.press('Enter'); await settle(700);
    return (await page.$eval(sel(tid), (e) => e.textContent.trim())) === sym;
  };
  const okA = await pickLeg('pf-leg-a', A), okB = await pickLeg('pf-leg-b', B);
  const legTxt = await page.evaluate(() => ['pf-leg-a', 'pf-leg-b'].map((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.trim()));
  check(okA && okB && legTxt[0] === A && legTxt[1] === B, 'H-7 both legs picked in Pairs & Formula', `${okA}/${okB} → ${legTxt.join(' / ')}`);
  const before = (await allSeries()).length;
  const pickOut = async (label) => radixSelect('pf-output', label);
  check(await pickOut('A−B'), 'H-7 output = A−B (spread) selectable');
  await click('pf-add'); await settle(3000);
  const afterSpread = await allSeries();
  check(afterSpread.length > before, 'H-7 pair-math spread series added to the chart', `${before} → ${afterSpread.length}: ${afterSpread.filter((x) => x.n > 50).map((x) => x.title).join(' | ').slice(0, 160)}`);
  check(await pickOut('A/B'), 'H-7 output = A/B (ratio) selectable');
  await click('pf-add'); await settle(3000);
  const afterRatio = await allSeries();
  check(afterRatio.length > afterSpread.length, 'H-7 pair-math ratio series added', `${afterSpread.length} → ${afterRatio.length}`);
  const added = afterRatio.filter((x) => x.type === 'Line' && x.n > 50 && !afterSpread.some((y) => y.title === x.title && y.n === x.n));
  const spreadS = afterSpread.filter((x) => x.type === 'Line' && x.n > 50).slice(-1)[0];
  if (spreadS && added[0]) check(spreadS.n >= added[0].n, 'H-7/P12 spread keeps at least as many points as the ratio (close legs are positive → equal expected)', `spread ${spreadS.n} vs ratio ${added[0].n}`);
  // engine-level: alignSeries keeps non-positive points only with keepNonPositive
  const u = await page.evaluate(async () => { try { const m = await import('/src/lib/pairMath.ts'); const a = [{ time: '2024-01-01', value: -3 }, { time: '2024-01-02', value: 2 }]; const b = [{ time: '2024-01-01', value: 1 }, { time: '2024-01-02', value: 1 }]; return { def: m.alignSeries(a, b).length, keep: m.alignSeries(a, b, { keepNonPositive: true }).length, spread: m.computeSpread(m.alignSeries(a, b, { keepNonPositive: true })).map((p) => p.value) }; } catch (e) { return { error: String(e) }; } });
  if (!IS_DEV) log('SKIP: H-7/P12 alignSeries default drops the negative point; keepNonPositive keeps it and the spread is signed — source-level proof, dev server only'); else
  check(u.def === 1 && u.keep === 2 && JSON.stringify(u.spread) === '[-4,1]', 'H-7/P12 alignSeries default drops the negative point; keepNonPositive keeps it and the spread is signed', JSON.stringify(u));
});

// ═══ H-8 chart-signal slots persist for the session (documented) ═══
await section('H-8', async () => {
  await page.evaluate(([t, d]) => sessionStorage.setItem(`reit-viz:chart-signals:${t}`, JSON.stringify({ ticker: t, label: 'persist-probe', signals: [{ date: d, direction: 'up', label: '▲' }] })), [A, REF_DATE]);
  await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
  await tryWait(async () => (await chartReady()) && (await curTicker()).toUpperCase() === A, 90000, 'charts after reload');
  await settle(3000);
  const still = await page.evaluate((t) => sessionStorage.getItem(`reit-viz:chart-signals:${t}`), A);
  const g = await inkOf(GREEN);
  check(!!still && /persist-probe/.test(still) && g > 0, 'H-8 chart-signals slot survives a reload and still draws (no dismiss path exists — clearChartSignals has no caller; documented)', `slot=${!!still} green ${g}`);
});

// ═══ cleanup ═══
const del = await fetch(`${API}/api/baskets/${BASKET_ID}/delete`, { method: 'POST' }).then((r) => r.status).catch((e) => String(e));
log('throwaway basket delete status', del);
check(errs.length === 0, 'no page/console errors overall', errs.slice(0, 5).join(' ## '));
if (notes.length) log('notes:', notes.slice(0, 6).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
