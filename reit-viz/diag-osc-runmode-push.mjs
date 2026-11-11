// Diag: does clicking Oscillators' basket run mode push into the workspace cache (→ autosave)?
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (t) => page.evaluate((s) => { const all = [...document.querySelectorAll(s)]; const e = all.find((x) => x.offsetParent !== null) || all[0]; e.click(); }, sel(t));
const state = () => page.evaluate(() => { const c = window.__ws.getCachedState('oscillators'); return { v: window.__ws.getCacheVersion(), mode: c?.mode, run: c?.basketRunMode }; });
await page.goto(`${BASE}/#/oscillators`, { waitUntil: 'networkidle2', timeout: 90000 });
await sleep(4000);
for (let i = 0; i < 5 && !(await page.$(sel('osc-basket-input'))); i++) { await click('optimizer-mode-basket'); await sleep(1500); }
await sleep(2500);
console.log('basket mode   ', JSON.stringify(await state()));
for (const m of ['combined', 'stocks', 'combined']) {
  await click(`osc-basket-mode-${m}`);
  await sleep(1200);
  console.log(`clicked ${m.padEnd(8)}`, JSON.stringify(await state()));
}
await browser.close();
