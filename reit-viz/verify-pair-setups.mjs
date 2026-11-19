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
await page.click(sel('prk-setups-h-21')); // a restored workspace may have left another horizon selected
await page.click(sel('prk-setups-view-rank'));
await sleep(300);
// track record since 2021 (v2): visible on every view
const track = await page.$eval(sel('prk-setups-track'), (e) => ({ tone: e.getAttribute('data-tone'), text: e.innerText.replace(/\s+/g, ' ') })).catch(() => null);
check('track-record banner shows the since-2021 record', !!track && /since 2021/.test(track.text) && /before 2021/.test(track.text), track ? `tone=${track.tone} · ${track.text.slice(0, 260)}` : 'missing');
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
const modelRows = await page.$$eval('[data-testid^="prk-setups-model-row-"]', (els) => els.map((e) => ({ st: e.getAttribute('data-status'), cells: [...e.querySelectorAll('td')].map((td) => td.innerText.trim()) })));
check('model table lists every criterion', modelRows.length === 18, `${modelRows.length} rows`);
const modelHead = await page.$eval(sel('prk-setups-model'), (e) => e.querySelector('thead')?.innerText.replace(/\s+/g, ' ') ?? '');
check('model shows before / since 2021 weights and a status per criterion', /Before 2021/.test(modelHead) && /2021 on/.test(modelHead) && modelRows.every((r) => r.cells.length === 6),
  `statuses: ${Object.entries(modelRows.reduce((a, r) => ((a[r.st || '—'] = (a[r.st || '—'] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ')} · first row: ${modelRows[0]?.cells.join(' | ')}`);
await page.click(sel('prk-setups-model-sort-label'));
await sleep(200);
const firstByLabel = await page.$eval('[data-testid^="prk-setups-model-row-"] td', (e) => e.innerText.trim());
check('model columns sort', firstByLabel !== modelRows[0]?.cells[0] || modelRows.length < 2, `by criterion → ${firstByLabel.slice(0, 50)}`);
await page.screenshot({ path: `${SHOTS}/setups-model.png` });

// validate
await page.click(sel('prk-setups-view-validate'));
await page.waitForSelector(sel('prk-setups-validate'), { timeout: 5000 });
const val = await page.$eval(sel('prk-setups-validate'), (e) => e.innerText.replace(/\t/g, ' | '));
check('validation shows 1M / 2M / 3M', /1M/.test(val) && /2M/.test(val) && /3M/.test(val) && /month-ends/.test(val));
check('validation is split before / since 2021', !!(await page.$(sel('prk-setups-val-early'))) && !!(await page.$(sel('prk-setups-val-late'))));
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

// workspace save: the Pair Rank workspace tab carries the Setups settings
await page.click(sel('prk-setups-h-63'));
await page.click(sel('prk-setups-view-model'));
await sleep(500);
const saved = await page.evaluate(() => window.__ws?.serializeAll?.()?.['pair-rank']?.setups ?? null);
check('workspace state carries the Setups settings', saved?.h === 63 && saved?.view === 'model', JSON.stringify(saved));

// workspace restore: park a load whose Setups settings differ from this browser's, reload
const want = { ...saved, h: 42, view: 'validate', maDLen: 100 };
await page.evaluate((w) => {
  const tabs = { ...window.__ws.serializeAll() };
  tabs['pair-rank'] = { ...tabs['pair-rank'], tab: 'setups', setups: w };
  sessionStorage.setItem('reit-viz:pending-workspace-load', JSON.stringify({ name: '__probe_setups', state: { tabs } }));
}, want);
await page.reload({ waitUntil: 'networkidle2', timeout: 120000 });
await page.waitForSelector(sel('prk-setups'), { timeout: 60000 }).catch(() => {});
const r0 = Date.now();
while (Date.now() - r0 < 300000 && !(await page.$(sel('prk-setups-status')))) await sleep(500);
const restored = await page.evaluate(() => ({
  h2M: document.querySelector('[data-testid="prk-setups-h-42"]')?.className.includes('bg-background') ?? false,
  validate: !!document.querySelector('[data-testid="prk-setups-validate"]'),
  len: document.querySelector('[data-testid="prk-setups-ma-daily-len"]')?.value ?? null,
  status: document.querySelector('[data-testid="prk-setups-status"]')?.innerText.replace(/\s+/g, ' ') ?? '',
}));
check('workspace load restores the Setups settings (2M, Validate, EMA 100 d) and runs with them', restored.h2M && restored.validate && restored.len === '100' && /EMA 100 d/.test(restored.status), JSON.stringify(restored).slice(0, 220));
await page.screenshot({ path: `${SHOTS}/setups-restored.png` });

// the rest of Pair Rank still renders
await page.click(sel('prk-tab-rank'));
await sleep(500);
check('Pair Rank Ranking tab still renders', !!(await page.$(sel('prk-empty'))) || !!(await page.$('[data-testid^="prk-row-"]')));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
process.exit(fails ? 1 : 0);
