// Cup & handle + flag/pennant families (added 2026-09-28) — browser probe.
// N-1 /pattern-screener universe scan with ONLY the six new checkboxes on → rows carry only new labels
// N-2 a new-family row → Charts: lands on the ticker, geometry seeded as pattern-screener:<key> segments
// N-3 Charts Pattern Recognition panel exposes the six new toggles and a rescan on the landed ticker runs clean
// N-4 unchecking one new key removes its rows on re-run
// Read-only against the backend: prefs/kv/workspaces/custom-charts/classification-overrides blocked at the
// NETWORK level. No basket is created.
//   QOL_BASE=http://localhost:5199 node verify-detect-newpatterns.mjs                       (dev)
//   QOL_BASE=https://45.63.20.126 NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-detect-newpatterns.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const SHOT = process.env.QOL_SHOT || '';

const OLD_KEYS = ['asc_triangle', 'desc_triangle', 'sym_triangle', 'rising_wedge', 'falling_wedge', 'rectangle', 'head_shoulders', 'inv_head_shoulders', 'double_top', 'double_bottom', 'triple_top', 'triple_bottom'];
const NEW_KEYS = ['cup_handle', 'inv_cup_handle', 'bull_flag', 'bear_flag', 'bull_pennant', 'bear_pennant'];
const NEW_LABEL = /Cup & Handle|Inv Cup & Handle|Bull Flag|Bear Flag|Bull Pennant|Bear Pennant/;
const OLD_LABEL = /Triangle|Wedge|Rectangle|H&S|Double|Triple/;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; const notes = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => {
  const t = m.text();
  if (/\[ChartPane\]|\[SeededOverlays/.test(t)) notes.push(`[${phase}] ` + t.slice(0, 220));
  if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(t)) errs.push(`[${phase}] CONSOLE: ` + t.slice(0, 300));
});
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[detect-newpatterns]', ...a);
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await fn()) return true; } catch {} await settle(400); }
  throw new Error('timeout waiting for ' + label);
}
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setCheckbox(testid, on) {
  const cur = await page.$eval(sel(testid), (el) => (el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'));
  if (cur !== on) { await page.click(sel(testid)); await settle(250); }
}
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };
async function section(id, fn) { phase = id; try { await fn(); } catch (e) { check(false, `${id} threw`, String(e.message || e).slice(0, 200)); await shot(`newpatterns-${id}-error`); } }
const curTicker = () => page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '');
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
const storeFor = async (key, tk) => page.evaluate(([k, t]) => { try { const s = JSON.parse(localStorage.getItem(k) || '{}'); return Array.isArray(s[t]) ? s[t] : null; } catch { return null; } }, [key, tk]);
// cells: Scope | Kind | Type | Dir | Conf | R² | Touch | Age | End | (chart btn)
const psRows = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="page-pattern-screener"] table tbody tr')]
  .map((tr, i) => ({ i, btn: !![...tr.querySelectorAll('button')].find((b) => /Chart/.test(b.innerText)), tds: [...tr.querySelectorAll('td')].map((td) => td.innerText.trim()) }))
  .filter((r) => r.tds.length >= 8));
const runAndWait = async (label, ms = 300000) => {
  await click('btn-run');
  await settle(1500);
  await waitUntil(async () => !/Running|Cancel/i.test(await page.$eval(sel('btn-run'), (el) => el.innerText).catch(() => 'Running')), ms, `${label} run to finish`);
  await settle(1000);
  return psRows();
};

await page.goto('about:blank');
await page.goto(`${BASE}/#/pattern-screener`, { waitUntil: 'networkidle2', timeout: 90000 });
await settle(1000);
await page.waitForSelector(sel('btn-run'), { timeout: 30000 });

let firstRows = [];
await section('N-1', async () => {
  await setCheckbox('cb-patterns-enabled', true);
  await setCheckbox('cb-channels-enabled', false);
  for (const k of OLD_KEYS) await setCheckbox(`cb-pat-${k}`, false);
  for (const k of NEW_KEYS) { check(await has(`cb-pat-${k}`), `N-1 checkbox cb-pat-${k} present`); await setCheckbox(`cb-pat-${k}`, true); }
  const thumb = await page.$(sel('sl-pat-r2') + ' [role="slider"]');
  if (thumb) { await thumb.focus(); await page.keyboard.press('Home'); await settle(200); }
  const runLabel = await page.$eval(sel('btn-run'), (el) => el.innerText);
  const nScope = parseInt((runLabel.match(/\((\d+)\)/) || [])[1] || '0', 10);
  check(nScope >= 20, 'N-1 universe scope resolves to the workbook', runLabel);
  firstRows = await runAndWait('N-1');
  const patternRows = firstRows.filter((r) => /pattern/i.test(r.tds[1]));
  const labels = patternRows.map((r) => r.tds[2]);
  const tally = {}; for (const l of labels) tally[l] = (tally[l] ?? 0) + 1;
  check(patternRows.length > 0, 'N-1 new-family rows produced on the universe scan', `${patternRows.length} rows: ${JSON.stringify(tally)}`);
  check(labels.every((l) => NEW_LABEL.test(l)) && !labels.some((l) => OLD_LABEL.test(l)), 'N-1 every row is one of the six new labels (old keys unchecked)', [...new Set(labels)].join(','));
  check(patternRows.every((r) => /^(Bull|Bear|Neutral|▲|▼|—|L|S|[+-]?1|0|Long|Short)/i.test(r.tds[3]) || r.tds[3].length > 0), 'N-1 direction cell populated', [...new Set(patternRows.map((r) => r.tds[3]))].join(','));
  check(patternRows.every((r) => parseFloat(r.tds[4]) >= 0 && parseFloat(r.tds[4]) <= 100), 'N-1 confidence within 0..100%', patternRows.slice(0, 3).map((r) => `${r.tds[2]}:${r.tds[4]}`).join(' '));
  check(patternRows.every((r) => r.btn), 'N-1 every new-family row has a Chart hand-off button');
  await shot('N-1-rows');
  check(errs.filter((e) => /\[N-1\]/.test(e)).length === 0, 'N-1 no page errors', errs.filter((e) => /\[N-1\]/.test(e)).slice(0, 2).join(' | '));
});

let landedTicker = '', landedKey = '';
await section('N-2', async () => {
  const cands = firstRows.filter((r) => /pattern/i.test(r.tds[1]) && r.btn && !r.tds[0].includes('/') && !/^BASKET/i.test(r.tds[0]));
  const pick = cands.find((r) => /Cup/.test(r.tds[2])) || cands.find((r) => /Flag/.test(r.tds[2])) || cands[0];
  check(!!pick, 'N-2 a single-ticker new-family row is available for the hand-off', pick ? pick.tds.slice(0, 5).join(' | ') : 'none');
  if (!pick) return;
  const hitTicker = (pick.tds[0].match(/[A-Z.\-]{1,10}/) || [''])[0].toUpperCase();
  const label = pick.tds[2];
  // Rows carry the detector label "Inverse Cup & Handle"; the screener checkbox says "Inv Cup & Handle".
  landedKey = /Inv(erse)? Cup/.test(label) ? 'inv_cup_handle' : /Cup/.test(label) ? 'cup_handle' : /Bull Flag/.test(label) ? 'bull_flag' : /Bear Flag/.test(label) ? 'bear_flag' : /Bull Pennant/.test(label) ? 'bull_pennant' : 'bear_pennant';
  log('N-2 hit row:', pick.tds.slice(0, 5).join(' | '));
  const btns = await page.$$(`xpath/.//tr//button[contains(normalize-space(.),"Chart")]`);
  const rowBtns = await page.evaluate(() => [...document.querySelectorAll('[data-testid="page-pattern-screener"] table tbody tr')].map((tr) => !![...tr.querySelectorAll('button')].find((b) => /Chart/.test(b.innerText))));
  // map the row index to the nth Chart button
  let nth = 0; for (let i = 0; i < pick.i; i++) if (rowBtns[i]) nth++;
  await btns[nth].click();
  await waitUntil(async () => (await curTicker()).toUpperCase().startsWith(hitTicker) && (await chartReady()), 90000, `Charts on ${hitTicker}`);
  await settle(3000);
  landedTicker = (await curTicker()).toUpperCase();
  check(landedTicker === hitTicker, 'N-2 Charts landed on the hit ticker', `${landedTicker} vs ${hitTicker}`);
  const seeds = ((await storeFor('reit-viz-trendline-persistent-v1', landedTicker)) || []).filter((x) => typeof x?.source === 'string' && x.source.startsWith('pattern-screener:'));
  const srcs = [...new Set(seeds.map((x) => x.source))];
  check(seeds.length >= 3 && srcs.length === 1 && srcs[0] === `pattern-screener:${landedKey}`, `N-2 geometry seeded as pattern-screener:${landedKey} segments`, `${seeds.length} seeds: ${srcs.join(',')}`);
  check(seeds.every((x) => x.date1 < x.date2 && Number.isFinite(x.price1) && Number.isFinite(x.price2)), 'N-2 every seed is a forward 2-point segment with finite prices');
  const expectMin = /cup/.test(landedKey) ? 8 : 3; // cup: ≤8 arc segments + 2 handle + 1 rim; flag: pole + 2 bounds
  check(seeds.length >= expectMin, `N-2 seed count ≥ ${expectMin} for a ${landedKey}`, `${seeds.length}`);
  const applied = notes.some((n) => /\[N-2\].*Applied \d+ trendline seed/.test(n));
  check(applied, 'N-2 ChartPane applied the screener seeds', notes.filter((n) => /\[N-2\]/.test(n)).slice(-2).join(' ## '));
  await shot('N-2-charts');
  check(errs.filter((e) => /\[N-2\]/.test(e)).length === 0, 'N-2 no page errors', errs.filter((e) => /\[N-2\]/.test(e)).slice(0, 2).join(' | '));
});

await section('N-3', async () => {
  if (!landedTicker) { log('N-3 skipped: no Charts landing'); return; }
  // Pattern Recognition panel: open it, enable, run a rescan, confirm the six toggles.
  if (!(await has('patterns-master-switch'))) {
    if (await has('toggle-indicators')) { await click('toggle-indicators'); await settle(800); }
    const hs = await page.$$(`xpath/.//span[normalize-space(text())="Pattern Recognition"]`);
    if (hs.length) { await hs[0].click(); await settle(600); }
  }
  const st = await page.$eval(sel('patterns-master-switch'), (el) => el.getAttribute('data-state') || el.getAttribute('aria-checked')).catch(() => null);
  if (st !== 'checked' && st !== 'true') { await page.click(sel('patterns-master-switch')); await settle(900); }
  await click('patterns-advanced-toggle').catch(() => {}); await settle(500);
  const keys = await page.$$eval('[data-testid^="patterns-toggle-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('patterns-toggle-', '')));
  check(NEW_KEYS.every((k) => keys.includes(k)) && keys.length === 18, 'N-3 Charts pattern panel lists the six new toggles (18 total)', keys.join(','));
  if (await has('patterns-rescan-btn')) {
    await click('patterns-rescan-btn'); await settle(3000);
    const items = await page.$$eval('[data-testid^="patterns-mostrelevant-item-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    log('N-3 most-relevant on', landedTicker, ':', items.slice(0, 5).join(' | ') || '(none)');
    check(true, 'N-3 rescan ran on the landed ticker', `${items.length} items`);
  }
  check(errs.filter((e) => /\[N-3\]/.test(e)).length === 0, 'N-3 no page errors after rescan', errs.filter((e) => /\[N-3\]/.test(e)).slice(0, 2).join(' | '));
});

await section('N-4', async () => {
  const tally = {}; for (const r of firstRows.filter((r) => /pattern/i.test(r.tds[1]))) tally[r.tds[2]] = (tally[r.tds[2]] ?? 0) + 1;
  const [label] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0] || [];
  if (!label) { log('N-4 skipped: no rows'); return; }
  const key = /Inv Cup/.test(label) ? 'inv_cup_handle' : /Cup/.test(label) ? 'cup_handle' : /Bull Flag/.test(label) ? 'bull_flag' : /Bear Flag/.test(label) ? 'bear_flag' : /Bull Pennant/.test(label) ? 'bull_pennant' : 'bear_pennant';
  await page.goto('about:blank');
  await page.goto(`${BASE}/#/pattern-screener`, { waitUntil: 'networkidle2', timeout: 90000 });
  await settle(1000);
  await page.waitForSelector(sel('btn-run'), { timeout: 30000 });
  const persisted = await page.$eval(sel(`cb-pat-${key}`), (el) => (el.type === 'checkbox' ? el.checked : el.getAttribute('data-state') === 'checked' || el.getAttribute('aria-checked') === 'true'));
  check(persisted === true, `N-4 config persisted (${key} still checked after reload)`);
  await setCheckbox(`cb-pat-${key}`, false);
  const rows = await runAndWait('N-4');
  const labels = rows.filter((r) => /pattern/i.test(r.tds[1])).map((r) => r.tds[2]);
  check(!labels.includes(label), `N-4 unchecking ${key} removes its rows on re-run`, `${tally[label]} → ${labels.filter((l) => l === label).length}; remaining ${[...new Set(labels)].join(',') || 'none'}`);
  await setCheckbox(`cb-pat-${key}`, true);
});

log(`\n${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
if (errs.length) log('errors:', errs.slice(0, 5).join('\n'));
await browser.close();
process.exit(PASS ? 0 : 1);
