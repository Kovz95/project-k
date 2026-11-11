// Optimizer basket mode: preset saves the exact list + the linked basket; apply live vs exact.
// BASE=… ONLY=zscore node verify-basket-pin.mjs   (ONLY optional: comma list of page keys)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const PAGES = [
  // key, route, basket mode button testid, BasketPicker testIdPrefix, banner testIdPrefix
  { key: 'zscore', route: 'z-optimizer', modeBtn: 'optimizer-mode-basket', bp: 'zscore-basket', pin: 'zs-basket-pin' },
  ...(process.env.PAGES_JSON ? JSON.parse(process.env.PAGES_JSON) : []),
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const PRESET = 'zz-pin-probe';
const BASKET = 'zz-pin-basket';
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
const chips = (bp) => page.$$eval(`[data-testid^="${bp}-chip-"]`, (els) => els.map((e) => e.dataset.testid.split('-chip-')[1]));
const pinMode = (p) => page.evaluate((s) => document.querySelector(s)?.dataset.mode ?? null, sel(p));

await page.goto(`${BASE}/#/heatmap`, { waitUntil: 'networkidle2', timeout: 90000 });
const all = await page.evaluate(async () => (await (await fetch('/api/tickers')).json()).map((t) => t.ticker));
const T = all.slice(0, 5);
console.log('tickers', T.join(','));

for (const P of PAGES) {
  if (ONLY && !ONLY.includes(P.key)) continue;
  console.log(`── ${P.key}`);
  try {
    await page.goto(`${BASE}/#/${P.route}`, { waitUntil: 'networkidle2', timeout: 90000 });
    await page.waitForSelector(sel(P.modeBtn), { timeout: 60000 });
    await sleep(2500); // let the page's own restore settle before switching mode
    for (let i = 0; i < 5 && !(await page.$(sel(`${P.bp}-input`))); i++) { await click(P.modeBtn); await sleep(1500); }
    await page.waitForSelector(sel(`${P.bp}-input`), { timeout: 10000 });
    if (await page.$(sel(`${P.bp}-clear-btn`))) await click(`${P.bp}-clear-btn`);
    // 4 names, saved as a basket (links the list)
    await page.type(sel(`${P.bp}-input`), T.slice(0, 4).join(' ') + ' ');
    await sleep(300);
    await click(`${P.bp}-save-btn`);
    await page.type(sel(`${P.bp}-save-name-input`), BASKET);
    await click(`${P.bp}-save-confirm-btn`);
    await sleep(500);
    check(!!(await page.$(sel(`${P.bp}-source`))), 'list linked to saved basket');
    // Save preset
    await click('shared-preset-save-new');
    await page.type(sel('shared-preset-name'), PRESET);
    await click('shared-preset-save-confirm');
    await sleep(800);
    const label = await page.$eval(sel('shared-preset-select'), (s) => s.options[s.selectedIndex]?.textContent || '');
    check(/4 names/.test(label), `preset saved with 4 names ("${label}")`);
    // Basket gains a 5th member (edit → unlink → re-save same name → relinked, basket updated)
    await page.type(sel(`${P.bp}-input`), T[4] + ' ');
    await sleep(300);
    await click(`${P.bp}-save-btn`);
    await page.type(sel(`${P.bp}-save-name-input`), BASKET);
    await click(`${P.bp}-save-confirm-btn`);
    await sleep(500);
    check((await chips(P.bp)).length === 5 && !!(await page.$(sel(`${P.bp}-source`))), 'basket now has 5, linked');
    // Apply exact
    await click('shared-preset-apply');
    await page.waitForSelector(sel('shared-preset-exact'), { timeout: 5000 });
    await click('shared-preset-exact');
    await sleep(800);
    check((await pinMode(P.pin)) === 'exact', 'banner exact');
    let c = await chips(P.bp);
    check(c.length === 4, `exact → 4 chips (${c.join(',')})`);
    const added = await page.$eval(sel(`${P.pin}-added`), (e) => e.textContent).catch(() => null);
    check(added && added.includes('1'), `banner + new 1 (${added})`);
    // Live → basket's current 5
    await click(`${P.pin}-to-live`);
    await sleep(800);
    c = await chips(P.bp);
    check((await pinMode(P.pin)) === 'live' && c.length === 5, `live → 5 chips (${c.join(',')})`);
    await click(`${P.pin}-to-exact`);
    await sleep(800);
    check((await chips(P.bp)).length === 4, 'back to exact → 4');
    // Leaving basket mode clears the basket pin
    await click(P.uniBtn || 'optimizer-mode-universe').catch(() => {});
    await sleep(600);
    await click(P.modeBtn);
    await sleep(600);
    check(!(await page.$(sel(P.pin))), 'mode switch away clears the basket pin');
  } catch (e) { failures++; console.log('ERROR', e.message); await page.screenshot({ path: `verify-basket-pin-${P.key}-error.png` }); }
  finally {
    try {
      const v = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].find((o) => o.textContent.includes('zz-pin-probe'))?.value || '').catch(() => '');
      if (v) { await page.select(sel('shared-preset-select'), v); await click('shared-preset-delete'); await sleep(300); await click('shared-preset-delete-yes'); await sleep(1200); }
      if (await page.$(sel(`${P.bp}-load-btn`))) {
        await click(`${P.bp}-load-btn`); await sleep(300);
        if (await page.$(sel(`${P.bp}-delete-${BASKET}`))) { await click(`${P.bp}-delete-${BASKET}`); await sleep(1200); }
      }
      const left = await page.evaluate(async (B) => { try { const j = await (await fetch('/api/baskets')).json(); return (j.baskets || j).filter((b) => b.name === B).map((b) => b.id); } catch { return []; } }, BASKET);
      for (const id of left) await page.evaluate((id) => fetch(`/api/baskets/${encodeURIComponent(id)}/delete`, { method: 'POST' }), id);
      const presetLeft = await page.$eval(sel('shared-preset-select'), (s) => [...s.options].some((o) => o.textContent.includes('zz-pin-probe'))).catch(() => false);
      console.log('cleanup:', presetLeft ? 'PRESET LEFT' : 'preset deleted', '| basket', left.length ? `removed via API (${left.length})` : 'deleted');
    } catch (e) { console.log('cleanup error', e.message); }
  }
}
if (errors.length) console.log('page errors:', errors);
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
await browser.close();
process.exit(failures ? 1 : 0);
