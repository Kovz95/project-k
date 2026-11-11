// Does a page's optimizer mode survive a reload (AutoSaveManager __autosave__ restore)?
// BASE=… node verify-reload-mode.mjs   (local 5210 only: it changes the autosaved mode)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const PAGES = [
  { route: 'z-optimizer', basket: 'optimizer-mode-basket', single: 'optimizer-mode-single', bp: 'zscore-basket' },
  { route: 'oscillators', basket: 'optimizer-mode-basket', single: 'optimizer-mode-single', bp: 'osc-basket', runMode: true },
];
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
await page.goto(`${BASE}/#/heatmap`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.evaluate(() => localStorage.setItem('reit-viz:allow-automated-autosave', '1'));
await page.reload({ waitUntil: 'domcontentloaded' }); // the flag is read at module import
for (const P of PAGES) {
  try {
    await page.goto(`${BASE}/#/${P.route}`, { waitUntil: 'networkidle2', timeout: 90000 });
    await sleep(3000);
    for (let i = 0; i < 5 && !(await page.$(sel(`${P.bp}-input`))); i++) { await click(P.basket); await sleep(1500); }
    if (P.runMode) { await click('osc-basket-mode-combined'); await sleep(300); }
    // Reload only after an autosave that STARTED after the last change has completed.
    await page.waitForResponse((r) => r.request().method() === 'POST' && /api\/workspaces/.test(r.url()), { timeout: 30000 });
    await sleep(500);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(6000);
    check(!!(await page.$(sel(`${P.bp}-input`))), `${P.route}: basket mode survives reload`);
    if (P.runMode) {
      const rm = await page.evaluate(() => document.querySelector('[data-testid="osc-basket-mode-combined"]')?.className.includes('bg-primary'));
      check(!!rm, `${P.route}: Combined survives reload`);
    }
    // put it back
    await click(P.single).catch(() => {});
    if (P.runMode) { await click(P.basket).catch(() => {}); await sleep(500); await click('osc-basket-mode-stocks').catch(() => {}); await click(P.single).catch(() => {}); }
    await sleep(4000);
  } catch (e) { failures++; console.log('ERROR', P.route, e.message); }
}
if (errors.length) console.log('page errors:', errors);
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
await browser.close();
process.exit(failures ? 1 : 0);
