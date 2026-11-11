// Oscillators: basket run mode (stocks / combined) round-trips through a preset and a reload.
// BASE=… node verify-osc-runmode.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const NAME = 'zz-pin-probe';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', msg); };
const click = (t) => page.evaluate((s) => { const all = [...document.querySelectorAll(s)]; const e = all.find((x) => x.offsetParent !== null) || all[0]; if (!e) throw new Error('missing ' + s); e.click(); }, sel(t));
const runMode = () => page.evaluate(() => ['stocks', 'combined'].find((m) => document.querySelector(`[data-testid="osc-basket-mode-${m}"]`)?.className.includes('bg-primary')) ?? null);

try {
  await page.goto(`${BASE}/#/oscillators`, { waitUntil: 'networkidle2', timeout: 90000 });
  const T = await page.evaluate(async () => (await (await fetch('/api/tickers')).json()).map((t) => t.ticker).slice(0, 3));
  await sleep(2500);
  for (let i = 0; i < 5 && !(await page.$(sel('osc-basket-input'))); i++) { await click('optimizer-mode-basket'); await sleep(1500); }
  if (await page.$(sel('osc-basket-clear-btn'))) await click('osc-basket-clear-btn');
  await page.type(sel('osc-basket-input'), T.join(' ') + ' ');
  await click('osc-basket-mode-combined'); await sleep(400);
  check((await runMode()) === 'combined', 'set Combined');
  await click('shared-preset-save-new');
  await page.type(sel('shared-preset-name'), NAME);
  await click('shared-preset-save-confirm'); await sleep(800);
  await click('osc-basket-mode-stocks'); await sleep(400);
  check((await runMode()) === 'stocks', 'switched to Stock by Stock');
  await click('shared-preset-apply'); await sleep(300);
  if (await page.$(sel('shared-preset-exact'))) await click('shared-preset-exact');
  await sleep(800);
  check((await runMode()) === 'combined', 'preset restores Combined');
  await click('osc-basket-mode-stocks'); await sleep(500);
} catch (e) { failures++; console.log('ERROR', e.message); await page.screenshot({ path: 'verify-osc-runmode-error.png' }); }
finally {
  try {
    const v = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].find((o) => o.textContent.includes('zz-pin-probe'))?.value || '');
    if (v) { await page.select(sel('shared-preset-select'), v); await click('shared-preset-delete'); await sleep(300); await click('shared-preset-delete-yes'); await sleep(1200); }
    const left = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].some((o) => o.textContent.includes('zz-pin-probe')));
    console.log('cleanup:', left ? 'PRESET LEFT' : 'preset deleted');
  } catch (e) { console.log('cleanup error', e.message); }
}
if (errors.length) console.log('page errors:', errors);
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
await browser.close();
process.exit(failures ? 1 : 0);
