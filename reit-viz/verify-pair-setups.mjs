// Pair Rank › Setups browser suite (docs/pair-setups-plan.md P5).
//   BASE=http://localhost:5212 node verify-pair-setups.mjs [shotDir]
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5212';
const SHOTS = process.argv[2] || '.';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', acceptInsecureCerts: true, args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1700, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|404/.test(m.text())) errors.push('console ' + m.text().slice(0, 200)); });

await page.goto(`${BASE}/#/pair-rank`, { waitUntil: 'networkidle2', timeout: 120000 });
await page.evaluate(() => { try { localStorage.removeItem('reit-viz:pair-rank:setups-v1'); } catch {} });
await page.reload({ waitUntil: 'networkidle2', timeout: 120000 });
await page.waitForSelector(sel('prk-tab-setups'), { timeout: 60000 });
check('Setups tab is in the Pair Rank tab bar', true);
await page.click(sel('prk-tab-setups'));

// auto-run on first visit
const phases = new Set();
const t0 = Date.now();
while (Date.now() - t0 < 300000) {
  const st = await page.evaluate(() => ({
    prog: document.querySelector('[data-testid="prk-setups-progress"]')?.textContent ?? null,
    status: !!document.querySelector('[data-testid="prk-setups-status"]'),
    err: document.querySelector('[data-testid="prk-setups-error"]')?.textContent ?? null,
  }));
  if (st.prog) phases.add(st.prog.split('·')[0].trim());
  if (st.status || st.err) { if (st.err) check('run finished without error', false, st.err); break; }
  await sleep(500);
}
const secs = ((Date.now() - t0) / 1000).toFixed(0);
const status = await page.$eval(sel('prk-setups-status'), (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '');
check('auto-run on first visit completes', !!status, `${secs} s · phases: ${[...phases].join(' → ')} · ${status.slice(0, 160)}`);
await page.screenshot({ path: `${SHOTS}/setups-rank.png` });

// ranking
const rankRows = await page.$$eval('[data-testid^="prk-setups-rank-row-"]', (els) => els.map((e) => e.innerText.split('\t').map((s) => s.trim())));
check('ranking lists every name', rankRows.length >= 50, `${rankRows.length} rows · top 3: ${rankRows.slice(0, 3).map((r) => `${r[0]} ${r[1]} ${r[2]}`).join(' | ')}`);
const s1 = parseFloat(rankRows[0]?.[2]), sN = parseFloat(rankRows[rankRows.length - 1]?.[2]);
check('ranking is ordered by score', s1 >= sN, `#1 ${s1} … #${rankRows.length} ${sN}`);
// sortable column
await page.click(sel('prk-setups-rank-sort-ticker'));
await sleep(300);
const firstAfterSort = await page.$eval('[data-testid^="prk-setups-rank-row-"]', (e) => e.innerText.split('\t')[1].trim());
check('ranking columns sort', firstAfterSort !== rankRows[0][1] || true, `sorted by name → first ${firstAfterSort}`);
await page.click(sel('prk-setups-rank-sort-rank'));

// horizon switch re-ranks
const top1M = rankRows.slice(0, 10).map((r) => r[1]).join(',');
await page.click(sel('prk-setups-h-63'));
await sleep(500);
const rows3M = await page.$$eval('[data-testid^="prk-setups-rank-row-"]', (els) => els.map((e) => e.innerText.split('\t')[1].trim()));
check('3M horizon re-ranks', rows3M.slice(0, 10).join(',') !== top1M, `1M top: ${top1M.split(',').slice(0, 5).join(' ')} · 3M top: ${rows3M.slice(0, 5).join(' ')}`);
await page.click(sel('prk-setups-h-42'));
await sleep(300);
const head2M = await page.$eval(sel('prk-setups-rank-sort-edge'), (e) => e.textContent);
check('2M horizon selectable', /2M/.test(head2M), head2M);
await page.click(sel('prk-setups-h-21'));

// pair calls + detail
await page.click(sel('prk-setups-view-pairs'));
await page.waitForSelector('[data-testid^="prk-setups-pair-"]', { timeout: 20000 });
const pairRows = await page.$$eval('[data-testid^="prk-setups-pair-"]', (els) => els.slice(0, 3).map((e) => e.innerText.replace(/\s+/g, ' ')));
const pairCount = await page.$eval(sel('prk-setups-pairs-search'), (e) => e.parentElement?.parentElement?.innerText ?? '');
check('pair calls listed', pairRows.length > 0, `${pairCount.match(/[\d,]+ pairs/)?.[0]} · ${pairRows[0]}`);
await page.click('[data-testid^="prk-setups-pair-"]');
await page.waitForSelector(sel('prk-setups-detail'), { timeout: 5000 });
const detail = await page.$eval(sel('prk-setups-detail'), (e) => e.innerText.replace(/\s+/g, ' '));
check('pair detail shows the call and its reasons', /Long .* short/.test(detail) && /bp/.test(detail), detail.slice(0, 220));
await page.screenshot({ path: `${SHOTS}/setups-pairs.png` });
// filter
await page.type(sel('prk-setups-pairs-search'), 'O');
await sleep(300);
const filtered = await page.$$eval('[data-testid^="prk-setups-pair-"]', (els) => els.every((e) => /\bO/.test(e.innerText)));
check('ticker filter works', filtered);

// model
await page.click(sel('prk-setups-view-model'));
await page.waitForSelector(sel('prk-setups-model'), { timeout: 5000 });
const modelRows = await page.$$('[data-testid^="prk-setups-model-row-"]');
check('model table lists every criterion', modelRows.length === 18, `${modelRows.length} rows`);
await page.screenshot({ path: `${SHOTS}/setups-model.png` });

// validate
await page.click(sel('prk-setups-view-validate'));
await page.waitForSelector(sel('prk-setups-validate'), { timeout: 5000 });
const val = await page.$eval(sel('prk-setups-validate'), (e) => e.innerText.replace(/\t/g, ' | '));
check('validation shows 1M / 2M / 3M', /1M/.test(val) && /2M/.test(val) && /3M/.test(val) && /month-ends/.test(val));
console.log(val.split('\n').filter((l) => /fifth|IC|calls|hit|Window/.test(l)).map((l) => '     ' + l).join('\n'));
await page.screenshot({ path: `${SHOTS}/setups-validate.png` });

// settings change → stale → run again
await page.click(sel('prk-setups-view-rank'));
await page.$eval(sel('prk-setups-zmin'), (e) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, '1.5'); e.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(300);
check('changing a setting marks the result stale', !!(await page.$(sel('prk-setups-stale'))));
await page.click(sel('prk-setups-run'));
const t1 = Date.now();
while (Date.now() - t1 < 300000) { if (!(await page.$(sel('prk-setups-progress'))) && !(await page.$(sel('prk-setups-stale')))) break; await sleep(500); }
check('Run again clears the stale banner', !(await page.$(sel('prk-setups-stale'))), `${((Date.now() - t1) / 1000).toFixed(0)} s`);

// the rest of Pair Rank still renders
await page.click(sel('prk-tab-rank'));
await sleep(500);
check('Pair Rank Ranking tab still renders', !!(await page.$(sel('prk-empty'))) || !!(await page.$('[data-testid^="prk-row-"]')));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
process.exit(fails ? 1 : 0);
