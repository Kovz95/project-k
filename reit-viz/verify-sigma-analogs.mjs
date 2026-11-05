// Sigma › Live "Past moves" probe (docs/sigma-analogs-plan.md §4).
//   node verify-sigma-analogs.mjs                 (local 5210 Vite verify server)
//   BASE=https://45.63.20.126 node verify-sigma-analogs.mjs
// Prefs / workspaces are blocked so the probe never writes server state.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const BASE = process.env.BASE || 'http://localhost:5210';
const SHOT_DIR = process.env.SHOT_DIR || '.';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1800, height: 1000 });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*/api/prefs*', '*/api/workspaces*'] });

const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 300)); });
const log = (...a) => console.log('[sigma-analogs]', ...a);
let failures = 0;
const fail = (m) => { failures++; console.log('[sigma-analogs] FAIL', m); };
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(`${BASE}/#/sigma-move`, { waitUntil: 'networkidle2', timeout: 120000 });
await page.evaluate(() => { try { localStorage.clear(); } catch {} });
await page.goto(`${BASE}/#/sigma-move`, { waitUntil: 'networkidle2', timeout: 120000 });
await page.waitForSelector(sel('sigma-live-table'), { timeout: 120000 });
log('live table up');

// 1. Controls present with hints; explainer opens.
for (const t of ['sigma-analog-match', 'sigma-analog-direction', 'sigma-analog-earnings', 'sigma-analog-help']) {
  const ok = await page.$(sel(t));
  if (!ok) fail(`${t} missing`);
}
const hint = await page.$eval(sel('sigma-analog-match'), (e) => e.getAttribute('data-hint') || e.closest('[data-hint]')?.getAttribute('data-hint') || '');
if (!/band/i.test(hint)) fail('match select has no hint'); else log('match hint ok');
await page.click(sel('sigma-analog-help'));
const exText = await page.waitForSelector(sel('sigma-analog-explainer'), { timeout: 3000 }).then((h) => h.evaluate((e) => e.textContent)).catch(() => '');
if (!/Continues/.test(exText) || !/Base/.test(exText)) fail('explainer content missing'); else log('explainer ok');
await page.keyboard.press('Escape');
await sleep(300);

// 2. Wait for quotes to merge (σ-moves) and the analog N column to fill.
await page.waitForFunction(() => {
  const cells = [...document.querySelectorAll('[data-testid^="sigma-analog-n-"]')];
  return cells.length > 10 && cells.filter((c) => /^\d+$/.test(c.textContent.trim())).length >= 5;
}, { timeout: 180000 }).catch(() => fail('analog N cells did not populate within 180 s'));
const nStats = await page.evaluate(() => {
  const cells = [...document.querySelectorAll('[data-testid^="sigma-analog-n-"]')];
  const nums = cells.map((c) => c.textContent.trim()).filter((t) => /^\d+$/.test(t)).map(Number);
  return { rows: cells.length, filled: nums.length, max: Math.max(0, ...nums), zero: nums.filter((n) => n === 0).length };
});
log(`N cells: ${nStats.filled}/${nStats.rows} filled, max N ${nStats.max}, zeros ${nStats.zero}`);
if (nStats.filled < 5) fail('too few analog results');
await page.waitForFunction(() => !document.querySelector('[data-testid="sigma-analog-busy"]'), { timeout: 120000 }).catch(() => log('busy indicator still on (continuing)'));

// 3. Next-day cells: find a row with N ≥ 8 and check the median + continuation text.
const rich = await page.evaluate(() => {
  const out = [];
  for (const c of document.querySelectorAll('[data-testid^="sigma-analog-n-"]')) {
    const n = Number(c.textContent.trim());
    if (!Number.isFinite(n) || n < 8) continue;
    const t = c.getAttribute('data-testid').replace('sigma-analog-n-', '');
    const d1 = document.querySelector(`[data-testid="sigma-analog-1-${t}"]`)?.textContent.trim() || '';
    out.push({ t, n, d1 });
  }
  return out.sort((a, b) => b.n - a.n).slice(0, 5);
});
log('richest rows:', JSON.stringify(rich));
if (!rich.length) fail('no row with N ≥ 8 (expected on a 70-name REIT universe)');
else if (!/[+-]\d+\.\d%.*\d+% on/.test(rich[0].d1)) fail(`next-day cell text unexpected: "${rich[0].d1}"`);

// 4. Sort by Next day desc: first non-thin row should have the largest median.
await page.click(sel('sigma-analog-head-1'));
await sleep(400);
const order = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="sigma-analog-1-"]')].slice(0, 6).map((c) => c.textContent.trim()));
log('after sort (first 6):', JSON.stringify(order));
const vals = order.map((s) => parseFloat(s)).filter((v) => Number.isFinite(v));
if (vals.length >= 2 && !(vals[0] >= vals[1])) fail('sort by Next day is not descending');

// 5. Open the richest row's panel.
if (rich.length) {
  const t = rich[0].t;
  await page.click(sel(`sigma-analog-n-${t}`));
  const panel = await page.waitForSelector(sel(`sigma-analog-panel-${t}`), { timeout: 5000 }).catch(() => null);
  if (!panel) fail('panel did not open');
  else {
    const txt = await panel.evaluate((e) => e.textContent);
    const events = await page.$$eval(`[data-testid="sigma-analog-events-${t}"] tbody tr`, (r) => r.length);
    const stats = await page.$$eval(`[data-testid="sigma-analog-stats-${t}"] tbody tr`, (r) => r.length);
    const path = await page.$(sel('sigma-analog-path'));
    log(`panel ${t}: ${events} event rows, ${stats} stat rows, path ${path ? 'yes' : 'no'}`);
    if (stats !== 3) fail('expected 3 horizon rows');
    if (events < 1) fail('no event rows');
    if (!/past days/.test(txt) || !/earnings days excluded/.test(txt)) fail('panel summary line wrong');
    await page.screenshot({ path: `${SHOT_DIR}/sigma-analogs-panel.png` });

    // 6. Toggle earnings exclusion off → N should not decrease.
    await page.click(sel('sigma-analog-earnings'));
    await page.waitForFunction((tt, prev) => {
      const c = document.querySelector(`[data-testid="sigma-analog-n-${tt}"]`);
      return c && /^\d+$/.test(c.textContent.trim()) && Number(c.textContent.trim()) >= prev && !document.querySelector('[data-testid="sigma-analog-busy"]');
    }, { timeout: 60000 }, t, rich[0].n).catch(() => fail('N did not settle after toggling earnings'));
    const n2 = await page.$eval(sel(`sigma-analog-n-${t}`), (e) => Number(e.textContent.trim()));
    log(`N with earnings included: ${n2} (was ${rich[0].n})`);
    if (n2 < rich[0].n) fail('including earnings days reduced N');
    await page.click(sel('sigma-analog-earnings'));
    await sleep(500);

    // 7. Full study hand-off carries the band.
    const studyBtn = await page.$(sel(`sigma-analog-panel-study-${t}`));
    if (!studyBtn) fail('panel study button missing');
    else {
      await studyBtn.click();
      // The Study family is a lazy chunk and auto-runs on arrival; give prod time to paint.
      await page.waitForFunction(() => /[+−]\d(\.\d)?–\d(\.\d)?σ 1d \(\d+d\)/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
      await page.waitForSelector(sel('input-sigma-max'), { timeout: 15000 }).catch(() => {});
      const label = await page.evaluate(() => document.body.innerText.match(/[+−]\d(\.\d)?–\d(\.\d)?σ 1d \(\d+d\)/)?.[0] || '');
      log('study condition label:', label || '(not found)');
      if (!label) fail('study did not show a band condition label');
      const maxInput = await page.$(sel('input-sigma-max'));
      const maxVal = maxInput ? await maxInput.evaluate((e) => e.value) : '';
      log('σ max input:', maxVal);
      if (!maxVal) fail('σ max input empty after hand-off');
      await page.screenshot({ path: `${SHOT_DIR}/sigma-analogs-study.png` });
    }
  }
}

if (errors.length) { log('page errors:'); for (const e of errors.slice(0, 10)) log('  ', e); failures += errors.length; }
await browser.close();
console.log(failures ? `[sigma-analogs] ${failures} failure(s)` : '[sigma-analogs] all checks passed');
process.exit(failures ? 1 : 0);
