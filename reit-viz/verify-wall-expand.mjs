// Wall tile double-click expand (like a Charts pane): dbl-click → tile fills the grid,
// others hidden (still mounted); dbl-click again / Esc / restore chip → grid; paging resets.
// Read-only: every store endpoint blocked at the NETWORK level + ?kiosk=1 (no AutoSaveManager).
//   BASE=http://localhost:5199 node verify-wall-expand.mjs      (WALL=coverage)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const BASE = process.env.BASE || 'http://localhost:5199';
const WALL = process.env.WALL || 'coverage';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nPass = 0, nFail = 0;
const check = (ok, msg, extra = '') => { ok ? nPass++ : nFail++; console.log(`[wall-expand] ${ok ? 'PASS' : 'FAIL'}: ${msg}${extra ? '  — ' + extra : ''}`); };

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true, defaultViewport: { width: 1920, height: 1040 } });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

async function waitFor(fn, ms = 90000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await page.evaluate(fn).catch(() => null); if (v) return v; await sleep(300); } return null; }
const rect = (tid) => page.$eval(`[data-testid="${tid}"]`, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vis: el.offsetParent !== null }; });
const tileIds = () => page.$$eval('[data-testid^="wall-tile-"]', (els) => els.map((e) => e.dataset.testid).filter((t) => /^wall-tile-\d+$/.test(t)));
const visibleTiles = () => page.$$eval('[data-testid^="wall-tile-"]', (els) => els.filter((e) => /^wall-tile-\d+$/.test(e.dataset.testid) && e.offsetParent !== null).length);
const canvasW = (tid) => page.$eval(`[data-testid="${tid}"] canvas`, (c) => c.getBoundingClientRect().width);
async function dblOnChart(tid) {
  const r = await rect(tid);
  // middle of the chart body (below the 18px header strip)
  // `count: 2` = two press/release pairs → a real dblclick (`clickCount` only sets event.detail).
  await page.mouse.click(r.x + r.w / 2, r.y + 18 + (r.h - 18) / 2, { count: 2 });
  await sleep(900);
}

await page.goto(`${BASE}/?kiosk=1#/wall/${WALL}/1`, { waitUntil: 'domcontentloaded' });
const ready = await waitFor(() => { const t = [...document.querySelectorAll('[data-testid^="wall-tile-"]')].filter((e) => /^wall-tile-\d+$/.test(e.dataset.testid)); return t.length >= 2 && t.filter((x) => x.querySelector('canvas')).length === t.length ? t.length : null; });
check(!!ready, 'wall page rendered with charts in every tile', `${ready} tiles`);
if (ready) {
  await sleep(1500);
  const ids = await tileIds();
  const target = ids[Math.min(2, ids.length - 1)];
  const grid0 = await rect('wall-grid');
  const tile0 = await rect(target);
  const cw0 = await canvasW(target);
  const n0 = await visibleTiles();

  await dblOnChart(target);
  const tile1 = await rect(target);
  const exp = await page.$eval(`[data-testid="${target}"]`, (e) => e.dataset.expanded);
  check(exp === '1', `double-click expands ${target}`);
  check(Math.abs(tile1.w - grid0.w) <= 4 && Math.abs(tile1.h - grid0.h) <= 4, 'expanded tile fills the whole grid', `${Math.round(tile0.w)}×${Math.round(tile0.h)} → ${Math.round(tile1.w)}×${Math.round(tile1.h)} (grid ${Math.round(grid0.w)}×${Math.round(grid0.h)})`);
  check((await visibleTiles()) === 1, 'other tiles hidden while expanded', `${await visibleTiles()} visible`);
  const cw1 = await canvasW(target);
  check(cw1 > cw0 * 1.5, 'chart canvas resized to the expanded size', `${Math.round(cw0)} → ${Math.round(cw1)}px`);
  check(await page.$('[data-testid="wall-restore"]') != null, 'restore chip shown in the header');
  const mounted = await page.$$eval('[data-testid^="wall-tile-"]', (els) => els.filter((e) => /^wall-tile-\d+$/.test(e.dataset.testid) && e.querySelector('canvas')).length);
  check(mounted === ids.length, 'hidden tiles stay mounted (no reload on restore)', `${mounted}/${ids.length}`);

  await dblOnChart(target);
  const tile2 = await rect(target);
  check((await visibleTiles()) === n0 && Math.abs(tile2.w - tile0.w) <= 4, 'second double-click restores the grid', `${await visibleTiles()} visible, w ${Math.round(tile2.w)}`);

  await dblOnChart(ids[0]);
  check((await visibleTiles()) === 1, 'expand again (tile 1)');
  await page.keyboard.press('Escape'); await sleep(700);
  check((await visibleTiles()) === n0, 'Esc restores the grid');

  await dblOnChart(ids[0]);
  await page.click('[data-testid="wall-restore"]'); await sleep(700);
  check((await visibleTiles()) === n0, 'restore chip restores the grid');

  const hasNext = await page.$eval('[data-testid="wall-next"]', (b) => !b.disabled).catch(() => false);
  if (hasNext) {
    await dblOnChart(ids[0]);
    await page.keyboard.press('ArrowRight');
    await waitFor(() => /^2\//.test(document.querySelector('[data-testid="wall-page"]')?.textContent || ''), 20000);
    await sleep(2500);
    const exp2 = await page.$$eval('[data-expanded="1"]', (els) => els.length);
    check(exp2 === 0, 'paging resets the expanded tile');
  }
  const hl = await page.$eval('[data-testid^="wall-tile-label-"]', (e) => e.getAttribute('data-testid'));
  check(!!hl, 'header labels still present');
}
check(errs.length === 0, 'no page errors', errs.slice(0, 2).join(' | '));
console.log(`[wall-expand] ${nPass} passed, ${nFail} failed`);
await sleep(1500);
await browser.close();
process.exit(nFail ? 1 : 0);
