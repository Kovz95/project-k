// Event Lab pair sets, end to end (docs/event-lab-pair-sets-plan.md).
//   node verify-eventlab-pairs.mjs                  (local 5210 Vite verify server)
//   BASE=https://45.63.20.126 node verify-eventlab-pairs.mjs
// Store writes are blocked at the network level and the kiosk flag keeps
// AutoSaveManager off, so the probe never writes server state.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const SHOT_DIR = process.env.SHOT_DIR || '.';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', acceptInsecureCerts: true, args: ['--no-sandbox', '--ignore-certificate-errors'], protocolTimeout: 300000 });
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const log = (...a) => console.log('[pairs]', ...a);
const check = (ok, m) => { if (ok) log('ok  ', m); else { failures++; log('FAIL', m); } };

async function open(family) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1800, height: 1000 });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e).slice(0, 300)));
  await page.goto(`${BASE}/?kiosk=1#/event-lab`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector(sel(`eventlab-family-${family}`), { timeout: 120000 });
  await page.click(sel(`eventlab-family-${family}`));
  await sleep(1500);
  return page;
}
const poll = async (fn, ms = 90000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) return v; await sleep(400); } };
const clickText = (page, tag, re) => page.evaluate((tag, src) => { const r = new RegExp(src); const b = [...document.querySelectorAll(tag)].find((x) => r.test(x.textContent.trim())); if (b) b.click(); return !!b; }, tag, re.source);
const count = (page, prefix) => page.$$eval(`[data-testid^="${prefix}"]`, (e) => e.length);

/** Opens the control and pastes `text` into it. */
async function paste(page, prefix, text) {
  await page.click(sel(`${prefix}-open`));
  await page.waitForSelector(sel(`${prefix}-paste-toggle`));
  await page.click(sel(`${prefix}-paste-toggle`));
  await page.waitForSelector(sel(`${prefix}-paste`));
  await page.type(sel(`${prefix}-paste`), text);
  await page.click(sel(`${prefix}-paste-add`));
  await sleep(300);
}
const closePop = async (page) => { await page.keyboard.press('Escape'); await sleep(300); };

const LEGS8 = 'WELL VTR O NNN PLD REXR EQR ESS';

if (!ONLY || ONLY.includes('perf')) {
  const page = await open('performance');
  await page.waitForSelector(sel('perf-pair-open'), { timeout: 120000 });
  await paste(page, 'perf-pair', LEGS8);
  const counter = await page.$eval(sel('perf-pair-count'), (e) => e.textContent);
  check(/8 legs/.test(counter) && /28 pairs/.test(counter), `8 legs form 28 pairs (${counter.trim()})`);

  // Unordered identity: the reverse of an existing pair is refused.
  await page.type(sel('perf-pair-quick'), 'VTR/WELL');
  await page.keyboard.press('Enter');
  const err = await poll(() => page.$eval(sel('perf-pair-error'), (e) => e.textContent).catch(() => ''), 3000);
  check(/already in the set/.test(err), `reverse of a pair is a duplicate ("${err}")`);
  await page.$eval(sel('perf-pair-quick'), (e) => e.focus());
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');

  // Flip and remove.
  await page.click(sel('perf-pair-flip-WELL-VTR'));
  await sleep(200);
  check(!!(await page.$(sel('perf-pair-chip-VTR-WELL'))) && !(await page.$(sel('perf-pair-chip-WELL-VTR'))), 'flip swaps the chip to VTR/WELL');
  await page.click(sel('perf-pair-remove-O-NNN'));
  await sleep(200);
  check(/27 pairs/.test(await page.$eval(sel('perf-pair-count'), (e) => e.textContent)), 'removing a combo leaves 27 pairs');
  await closePop(page);

  await page.waitForSelector(sel('perf-pairs-only'), { timeout: 30000 });
  await page.click(sel('perf-pairs-only'));
  for (const [label, re] of [['Periods', /^Periods$/], ['Monthly', /^Monthly$/], ['Event Returns', /^Event Returns$/]]) {
    await clickText(page, 'button', re);
    const tokens = () => page.evaluate(() => [...new Set(document.body.innerText.match(/\b[A-Z]{1,5}\/[A-Z]{1,5}\b/g) || [])]);
    const good = (u) => u.length === 27 && u.includes('VTR/WELL') && !u.includes('WELL/VTR') && !u.includes('O/NNN');
    await poll(async () => good(await tokens()), 30000);
    const uniq = await tokens();
    check(good(uniq), `${label} shows the 27 pair rows, flipped once, removed one gone (${uniq.length}${good(uniq) ? '' : ': ' + uniq.join(' ')})`);
  }
  await page.screenshot({ path: `${SHOT_DIR}/verify-pairs-perf.png` });
  check(!page.errors.length, `performance: no page errors ${page.errors[0] ?? ''}`);
  await page.close();
}

if (!ONLY || ONLY.includes('study')) {
  const page = await open('study');
  await page.waitForSelector(sel('button-mode-pairs'), { timeout: 120000 });
  await page.click(sel('button-mode-pairs'));
  await page.waitForSelector(sel('study-pair-open'));
  await paste(page, 'study-pair', 'WELL VTR O NNN PLD');
  await closePop(page);
  const run = await page.$eval(sel('button-run-study'), (e) => e.textContent);
  check(/Run on 10 pairs/.test(run), `run button counts the set (${run.trim()})`);
  check(!!(await page.$(sel('study-pair-set-note'))), 'note says the pickers are ignored');
  await page.click(sel('button-run-study'));
  await poll(() => page.$(sel('study-cross-table')));
  const rows = await count(page, 'row-ticker-');
  check(rows === 10, `10 pair rows ranked (${rows})`);
  const read = (key) => page.$eval(`[data-testid="row-ticker-${key}"]`, (tr) => [...tr.querySelectorAll('td')].slice(3, 7).map((td) => td.textContent.trim()));
  const inSet = await read('WELL/VTR');
  log('WELL/VTR in the set:', inSet.join(' | '));
  await page.click(sel('button-expand-WELL/VTR'));
  await poll(() => page.$(sel('study-cross-events-WELL/VTR')), 5000);
  check(!!(await page.$(sel('study-cross-events-WELL/VTR'))), 'a pair row expands to its event log');
  await page.screenshot({ path: `${SHOT_DIR}/verify-pairs-study.png` });

  // Parity: the same pair run alone gives the same count.
  await page.click(sel('study-pair-open'));
  await page.waitForSelector(sel('study-pair-clear-all'));
  await page.click(sel('study-pair-clear-all'));
  await closePop(page);
  const pick = async (wrap, sym) => {
    const input = await page.$(`${sel(wrap)} input`);
    await input.click();
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type(sym);
    await sleep(500);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await sleep(400);
  };
  await pick('study-picker-a', 'WELL');
  await pick('study-picker-b', 'VTR');
  await page.click(sel('button-run-study'));
  await poll(() => page.$(sel('study-pairs-event-log')));
  const body = await page.evaluate(() => document.querySelector('[data-testid="study-pairs-event-log"]')?.querySelectorAll('tbody tr').length ?? 0);
  const n = Number(inSet[0]);
  const shownAll = await page.evaluate(() => document.body.innerText.match(/(\d+) events?\b/i)?.[1]);
  check(n > 0 && (Number(shownAll) === n || body === n), `single run matches the set row: N ${n} vs ${shownAll ?? body}`);
  check(!page.errors.length, `study: no page errors ${page.errors[0] ?? ''}`);
  await page.close();
}

if (!ONLY || ONLY.includes('sigma')) {
  const page = await open('sigma');
  await page.waitForSelector(sel('sigma-pair-open'), { timeout: 120000 });
  await paste(page, 'sigma-pair', 'WELL VTR O NNN');
  await closePop(page);
  const ok = await poll(() => page.evaluate(() => (document.body.innerText.match(/\b[A-Z]{1,5}\/[A-Z]{1,5}\b/g) || []).length >= 6), 120000);
  check(ok, '4 legs show 6 pair rows');
  const study = await poll(() => page.$(`[data-testid="sigma-study-WELL/VTR"]`), 60000);
  if (study) {
    await page.evaluate(() => document.querySelector('[data-testid="sigma-study-WELL/VTR"]').click());
    const landed = await poll(() => page.$(sel('study-pairs-event-log')).then(async (h) => h || (await page.evaluate(() => /no (events|matches)|0 events/i.test(document.body.innerText)))), 60000);
    const mode = await page.$eval(sel('button-mode-pairs'), (e) => e.className).catch(() => '');
    check(!!landed && /bg-primary/.test(mode), 'pair row opens Event Study in pairs mode on the ratio');
  } else log('skip: no σ-move on WELL/VTR right now, so no study button');
  check(!page.errors.length, `sigma: no page errors ${page.errors[0] ?? ''}`);
  await page.close();
}

if (!ONLY || ONLY.includes('earnings')) {
  const page = await open('earnings');
  await page.waitForSelector(sel('earnings-vs-input'), { timeout: 120000 });
  const pick = async (t, sym) => {
    await page.click(sel(t));
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type(sym);
    await sleep(500);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await sleep(400);
  };
  const input = await page.$(`${sel('earnings-picker')} input`);
  await input.click();
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('WELL'); await sleep(500);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  const srcOf = () => page.$eval(sel('earnings-source'), (e) => e.textContent).catch(() => '');
  const own = await poll(async () => { const s = await srcOf(); return /^\d+ prints/.test(s) && !/relative/.test(s) ? s : null; });
  await pick('earnings-vs-input', 'VTR');
  const rel = await poll(async () => { const s = await srcOf(); return /relative to VTR/.test(s) ? s : null; });
  const nOf = (s) => Number((s || '').match(/(\d+) prints/)?.[1]);
  log(`own: ${nOf(own)} prints, relative: ${nOf(rel)} prints`);
  check(nOf(rel) > 0 && nOf(rel) <= nOf(own), `relative mode keeps WELL's prints (${nOf(own)} own, ${nOf(rel)} on shared dates)`);
  check(await page.$eval(sel('earnings-pool'), (e) => e.disabled), 'peer pooling is off for a ratio');
  await page.screenshot({ path: `${SHOT_DIR}/verify-pairs-earnings-playbook.png` });
  await page.click(sel('earnings-vs-clear'));

  await clickText(page, 'button', /^Screen$/);
  await page.waitForSelector(sel('earnings-pair-open'));
  await paste(page, 'earnings-pair', LEGS8);
  await closePop(page);
  const runTxt = await page.$eval(sel('earnings-run'), (e) => e.textContent);
  check(/Run 28 pairs/.test(runTxt), `screen run counts the set (${runTxt.trim()})`);
  await page.select(sel('earnings-pair-prints'), 'either');
  await sleep(300);
  check(/Run 56 pairs/.test(await page.$eval(sel('earnings-run'), (e) => e.textContent)), 'either leg doubles the rows');
  await page.select(sel('earnings-pair-prints'), 'a');
  await page.$eval(sel('earnings-lastdays'), (e) => e.focus());
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('70');
  await sleep(200);
  await page.click(sel('earnings-run'));
  await poll(() => page.$eval(sel('earnings-run'), (e) => /Run 28/.test(e.textContent)).catch(() => false), 240000);
  const rows = await page.$$eval('[data-testid^="earnings-row-"]', (e) => e.map((x) => x.getAttribute('data-testid').slice(13)));
  check(rows.length > 0 && rows.every((r) => r.includes('/')), `screen lists pair rows (${rows.length}: ${rows.slice(0, 4).join(', ')})`);
  await page.screenshot({ path: `${SHOT_DIR}/verify-pairs-earnings-screen.png` });
  if (rows.length) {
    await page.click(sel(`earnings-row-${rows[0]}`));
    const [a, b] = rows[0].split('/');
    const s = await poll(async () => { const x = await srcOf(); return x.includes(`relative to ${b}`) ? x : null; }, 30000);
    check(!!s, `row opens the Playbook on ${a} relative to ${b}`);
  }
  check(!page.errors.length, `earnings: no page errors ${page.errors[0] ?? ''}`);
  await page.close();
}

await browser.close();
log(failures ? `${failures} FAILED` : 'all checks passed');
process.exit(failures ? 1 : 0);
