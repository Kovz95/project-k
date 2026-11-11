// Saved-list round trip on an agent-wired PagePresets page (Screener) and a PresetBar optimizer (Z-Score).
// BASE=http://localhost:5210 node verify-template-pin-pages.mjs  |  BASE=https://45.63.20.126 …
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const NAME = 'zz-pin-probe';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', msg); };
const click = (t) => page.evaluate((s) => document.querySelector(s).click(), sel(t));
const pinInfo = (p) => page.evaluate((s) => { const e = document.querySelector(s); return e ? { mode: e.dataset.mode, count: e.querySelector('[data-testid$="-count"]')?.textContent } : null; }, sel(p));

// ── Screener (PagePresets) ──
try {
  await page.goto(`${BASE}/#/screener`, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.waitForSelector(sel('screener-presets'), { timeout: 60000 });
  await sleep(4000);
  await click('screener-presets');
  await page.waitForSelector(sel('screener-presets-name'));
  await page.type(sel('screener-presets-name'), NAME);
  await click('screener-presets-save');
  await page.waitForSelector(sel(`screener-presets-count-${NAME}`), { timeout: 8000 });
  const chip = await page.$eval(sel(`screener-presets-count-${NAME}`), (e) => e.textContent);
  const n = Number((chip.match(/\d+/) || [])[0]);
  check(n > 0, `screener template saved ${n} names`);
  await click(`screener-presets-apply-${NAME}`);
  await page.waitForSelector(sel(`screener-presets-exact-${NAME}`), { timeout: 5000 });
  await click(`screener-presets-exact-${NAME}`);
  await page.waitForSelector(sel('screener-pin'), { timeout: 8000 });
  await sleep(800);
  let info = await pinInfo('screener-pin');
  check(info?.mode === 'exact' && Number(info.count) === n, `screener banner exact, ${info?.count} names`);
  check(!!(await page.$(sel('screener-pin-same'))), 'screener: same names as saved');
  await click('screener-pin-to-live'); await sleep(600);
  info = await pinInfo('screener-pin');
  check(info?.mode === 'live', 'screener switched to live');
  await click('screener-pin-clear'); await sleep(400);
} catch (e) { failures++; console.log('ERROR screener', e.message); await page.screenshot({ path: 'verify-pin-screener-error.png' }); }
finally {
  try {
    if (!(await page.$(sel('screener-presets-name')))) await click('screener-presets');
    await sleep(500);
    if (await page.$(sel(`screener-presets-delete-${NAME}`))) { await click(`screener-presets-delete-${NAME}`); await sleep(1500); }
    console.log('cleanup screener:', (await page.$(sel(`screener-presets-apply-${NAME}`))) ? 'FAILED' : 'deleted');
    await page.keyboard.press('Escape');
  } catch (e) { console.log('cleanup screener error', e.message); }
}

// ── Z-Score optimizer (PresetBar) ──
try {
  await page.goto(`${BASE}/#/z-optimizer`, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.waitForSelector(sel('optimizer-mode-universe'), { timeout: 60000 });
  await click('optimizer-mode-universe');
  await sleep(4000);
  await click('shared-preset-save-new');
  await page.waitForSelector(sel('shared-preset-name'));
  await page.type(sel('shared-preset-name'), NAME);
  await click('shared-preset-save-confirm');
  await sleep(800);
  const label = await page.$eval(sel('shared-preset-select'), (s) => s.options[s.selectedIndex]?.textContent || '');
  const n = Number((label.match(/(\d+) names/) || [])[1]);
  check(label.includes(NAME) && n > 0, `z-opt preset saved with ${n} names ("${label}")`);
  await click('shared-preset-apply');
  await page.waitForSelector(sel('shared-preset-exact'), { timeout: 5000 });
  await click('shared-preset-exact');
  await page.waitForSelector(sel('zs-pin'), { timeout: 8000 });
  await sleep(800);
  const info = await pinInfo('zs-pin');
  check(info?.mode === 'exact' && Number(info.count) === n, `z-opt banner exact, ${info?.count} names`);
  await click('zs-pin-to-live'); await sleep(600);
  check((await pinInfo('zs-pin'))?.mode === 'live', 'z-opt switched to live');
} catch (e) { failures++; console.log('ERROR z-opt', e.message); await page.screenshot({ path: 'verify-pin-zopt-error.png' }); }
finally {
  try {
    const sel2 = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].find((o) => o.textContent.includes('zz-pin-probe'))?.value || '');
    if (sel2) {
      await page.select(sel('shared-preset-select'), sel2);
      await click('shared-preset-delete'); await sleep(300);
      await click('shared-preset-delete-yes'); await sleep(1500);
    }
    const still = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].some((o) => o.textContent.includes('zz-pin-probe')));
    console.log('cleanup z-opt:', still ? 'FAILED' : 'deleted');
  } catch (e) { console.log('cleanup z-opt error', e.message); }
}
if (errors.length) console.log('page errors:', errors);
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
await browser.close();
process.exit(failures ? 1 : 0);
