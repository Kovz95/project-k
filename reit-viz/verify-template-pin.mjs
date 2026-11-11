// Verify templates' saved ticker list ("As defined (live)" vs "Exact saved list") on Heatmap.
// BASE=http://localhost:5210 DRIFT=1 node verify-template-pin.mjs   (dev: also simulates drift via serverPrefs)
// BASE=https://45.63.20.126 node verify-template-pin.mjs           (prod: save/apply/switch/delete round trip)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const DRIFT = process.env.DRIFT === '1';
const NAME = 'zz-pin-probe';
const KEY = 'reit-viz:heatmap:presets';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 300)));
const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[pin]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; log(ok ? 'PASS' : 'FAIL', msg); };
async function until(fn, ms = 90000, label = 'condition') {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(400); }
  throw new Error('timeout: ' + label);
}
const rowCount = () => page.$$eval('[data-testid^="heatmap-row-"]', (els) => els.length);
async function openPresets() {
  if (!(await page.$(sel('heatmap-presets-name')))) await page.click(sel('heatmap-presets'));
  await page.waitForSelector(sel('heatmap-presets-name'), { timeout: 10000 });
}
async function closePresets() { await page.keyboard.press('Escape'); await sleep(300); }

try {
  await page.goto(`${BASE}/#/heatmap`, { waitUntil: 'networkidle2', timeout: 90000 });
  await until(async () => (await rowCount()) > 5, 120000, 'heatmap rows');
  await sleep(1500);
  const n0 = await rowCount();
  log('rows live', n0);

  // Save
  await openPresets();
  await page.type(sel('heatmap-presets-name'), NAME);
  await page.click(sel('heatmap-presets-save'));
  await page.waitForSelector(sel(`heatmap-presets-count-${NAME}`), { timeout: 10000 });
  const countTxt = await page.$eval(sel(`heatmap-presets-count-${NAME}`), (e) => e.textContent);
  check(countTxt.includes(String(n0)), `saved template shows ${n0} names (${countTxt.trim()})`);

  if (DRIFT) {
    await sleep(2000); // the app's own debounced save
    // Shrink the saved list to 5 names (as if the definition gained names since).
    await page.evaluate(async (KEY, NAME) => {
      const sp = await import('/src/lib/serverPrefs.ts');
      const list = await sp.loadServerPref(KEY);
      const p = list.find((x) => x.name === NAME);
      p.universe.tickers = p.universe.tickers.slice(0, 5);
      sp.saveServerPref(KEY, list);
      await new Promise((r) => setTimeout(r, 2000)); // debounced POST
    }, KEY, NAME);
    await closePresets();
    await page.reload({ waitUntil: 'networkidle2' });
    await until(async () => (await rowCount()) > 5, 120000, 'rows after reload');
    await sleep(1500);
    await openPresets();
    log('after drift edit chip:', await page.$eval(sel(`heatmap-presets-count-${NAME}`), (e) => e.textContent).catch(() => 'none'));
    log('local:', await page.evaluate((K) => (localStorage.getItem(K) || '').slice(0, 200), KEY));
  }

  // Apply → choose exact
  await page.click(sel(`heatmap-presets-apply-${NAME}`));
  await page.waitForSelector(sel(`heatmap-presets-exact-${NAME}`), { timeout: 5000 });
  check(!!(await page.$(sel(`heatmap-presets-live-${NAME}`))), 'live/exact choice shown');
  await page.click(sel(`heatmap-presets-exact-${NAME}`));
  await page.waitForSelector(sel('heatmap-pin'), { timeout: 10000 });
  await sleep(1200);
  const expect = DRIFT ? 5 : n0;
  check((await page.$eval(sel('heatmap-pin'), (e) => e.dataset.mode)) === 'exact', 'banner in exact mode');
  check((await rowCount()) === expect, `exact rows = ${expect} (got ${await rowCount()})`);
  if (DRIFT) {
    const added = await page.$eval(sel('heatmap-pin-added'), (e) => e.textContent).catch(() => null);
    check(added && added.includes(String(n0 - 5)), `banner "+ new ${n0 - 5}" (${added})`);
  } else {
    check(!!(await page.$(sel('heatmap-pin-same'))), 'banner says same names');
  }

  // Persist across reload (workspace autosave)
  // Switch to live
  await page.click(sel('heatmap-pin-to-live'));
  await sleep(1200);
  check((await page.$eval(sel('heatmap-pin'), (e) => e.dataset.mode)) === 'live', 'switched to live');
  check((await rowCount()) === n0, `live rows = ${n0} (got ${await rowCount()})`);
  await page.click(sel('heatmap-pin-to-exact'));
  await sleep(1000);
  check((await rowCount()) === expect, 'back to exact');
  await page.click(sel('heatmap-pin-clear'));
  await sleep(1000);
  check(!(await page.$(sel('heatmap-pin'))) && (await rowCount()) === n0, 'dismiss → live, banner gone');
} catch (e) {
  failures++;
  log('ERROR', e.message);
  await page.screenshot({ path: 'verify-template-pin-error.png' }).catch(() => {});
} finally {
  // Cleanup: delete the probe template.
  try {
    await openPresets();
    const del = await page.$(sel(`heatmap-presets-delete-${NAME}`));
    if (del) { await page.evaluate((s) => document.querySelector(s).click(), sel(`heatmap-presets-delete-${NAME}`)); await sleep(1500); }
    log('cleanup', (await page.$(sel(`heatmap-presets-apply-${NAME}`))) ? 'FAILED - template still present' : 'template deleted');
  } catch (e) { log('cleanup error', e.message); }
  if (errors.length) log('page errors:', errors);
  log(failures ? `${failures} FAILURES` : 'ALL PASS');
  await browser.close();
  process.exit(failures ? 1 : 0);
}
