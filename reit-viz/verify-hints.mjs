// Control-hint probe (docs/control-hints-plan.md §1.4). Walks the Pair Rank page's
// interactive elements, reports any without a hint, hovers a sample and asserts the
// Radix content mounts with the catalog text, opens an explainer.
//   node verify-hints.mjs            (local 5210, Vite verify server)
//   BASE=https://45.63.20.126 node verify-hints.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const BASE = process.env.BASE || 'http://localhost:5210';
const ROUTES = (process.env.ROUTES || 'pair-rank').split(',');
const SHOT_DIR = process.env.SHOT_DIR || '.';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1700, height: 1000 });
// Never touch server prefs / workspaces from a probe.
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*/api/prefs*', '*/api/workspaces*'] });

const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 300)));
const log = (...a) => console.log('[hints]', ...a);
let failures = 0;
const fail = (m) => { failures++; console.log('[hints] FAIL', m); };

for (const route of ROUTES) {
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.waitForSelector('[data-testid="prk-root"]', { timeout: 60000 });
  // Let the scope resolve so the toolbar has settled.
  await page.waitForFunction(() => /\d+ legs/.test(document.querySelector('[data-testid="prk-scope-count"]')?.textContent || ''), { timeout: 60000 }).catch(() => log('scope count did not settle (prod data may be slow); continuing'));

  // Switch to ladder mode so the rung controls render too.
  await page.click('[data-testid="prk-mode-ladder"]');
  await new Promise((r) => setTimeout(r, 300));

  // 1. Coverage: every visible interactive element has a hint (data-hint from Hinted, native title, or aria-describedby).
  const audit = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input, [role="tab"], th')];
    const rows = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const own = el.getAttribute('data-hint') || el.getAttribute('title') || el.getAttribute('aria-describedby') || el.getAttribute('aria-label');
      const inherited = el.closest('[data-hint],[title]');
      const inner = el.querySelector('[data-hint],[title]');
      const tid = el.getAttribute('data-testid') || el.closest('[data-testid]')?.getAttribute('data-testid') || '';
      rows.push({ tag: el.tagName.toLowerCase(), tid, text: (el.textContent || '').trim().slice(0, 30), hinted: !!(own || inherited || inner) });
    }
    return rows;
  });
  // Shared components (plan T5) and the app shell are outside this page's catalog;
  // the preset cards already print their label, question and judges.
  const DEFERRED = /^(nav-|status-|stale-data-|basket-scope-|prk-presets$|prk-filter-|prk-card-)/;
  const misses = audit.filter((r) => !r.hinted && !DEFERRED.test(r.tid));
  const deferred = audit.filter((r) => !r.hinted && DEFERRED.test(r.tid));
  log(`${route}: ${audit.length} visible controls, ${audit.length - misses.length - deferred.length} hinted, ${deferred.length} deferred (shell / shared components), ${misses.length} misses`);
  for (const m of misses) fail(`miss: ${m.tag} ${m.tid || '(no testid)'} ${JSON.stringify(m.text)}`);

  // 2. Hover sample: the Radix content must mount and carry the catalog text.
  const sample = ['prk-run', 'prk-tau', 'prk-ladder-rule', 'prk-ladder-classic', 'prk-aggregation', 'prk-preset', 'prk-mode-ladder'];
  for (const tid of sample) {
    const el = await page.$(`[data-testid="${tid}"]`);
    if (!el) { fail(`${tid}: not on page`); continue; }
    const expected = await page.evaluate((t) => { const e = document.querySelector(`[data-testid="${t}"]`); return (e.getAttribute('data-hint') || e.closest('[data-hint]')?.getAttribute('data-hint') || ''); }, tid);
    if (!expected) { fail(`${tid}: no data-hint attribute`); continue; }
    // Park the pointer and let the previous tooltip finish its exit animation; a
    // tooltip from the toolbar's first row can sit over a second-row control and
    // would otherwise swallow the hover (probe artifact, not a product issue).
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => !document.querySelector('[data-testid^="hint-"]'), { timeout: 2000 }).catch(() => {});
    await el.hover();
    try {
      await page.waitForSelector(`[data-testid="hint-${tid}"]`, { timeout: 3000 });
      const shown = await page.$eval(`[data-testid="hint-${tid}"]`, (e) => e.textContent.trim());
      const ok = shown.startsWith(expected.slice(0, 40));
      if (!ok) fail(`${tid}: tooltip text differs\n   want: ${expected.slice(0, 80)}\n   got:  ${shown.slice(0, 80)}`);
      else log(`  hover ok: ${tid} → "${shown.slice(0, 70)}…"`);
      // Native title must NOT also be present (double tooltip).
      const nativeTitle = await el.evaluate((e) => e.getAttribute('title'));
      if (nativeTitle) fail(`${tid}: still carries a native title alongside the Radix tooltip`);
    } catch {
      fail(`${tid}: tooltip did not mount within 3 s`);
    }
  }
  await page.screenshot({ path: `${SHOT_DIR}/hints-${route}-hover.png` });

  // 3. Explainer: click the mode "?" and check the three rules + finding render.
  await page.mouse.move(0, 0);
  const help = await page.$('[data-testid="prk-mode-help"]');
  if (!help) fail('prk-mode-help button missing');
  else {
    await help.click();
    await page.waitForSelector('[data-testid="prk-mode-explainer"]', { timeout: 3000 }).catch(() => fail('explainer did not open'));
    const body = await page.$eval('[data-testid="prk-mode-explainer"]', (e) => e.textContent).catch(() => '');
    for (const w of ['Ladder', 'Confluence', 'Stack', 'Finding']) if (!body.includes(w)) fail(`explainer missing "${w}"`);
    const rows = await page.$$eval('[data-testid="prk-mode-explainer"] tbody tr', (t) => t.length);
    log(`  explainer rows: ${rows}`);
    await page.screenshot({ path: `${SHOT_DIR}/hints-${route}-explainer.png` });
    await page.keyboard.press('Escape');
    const closed = await page.waitForFunction(() => !document.querySelector('[data-testid="prk-mode-explainer"]'), { timeout: 2000 }).then(() => true).catch(() => false);
    if (!closed) fail('explainer did not close on Escape');
  }

  // 4. The classic button explainer and the Aligned explainer (Aligned only after a run; just check the classic one mounts).
  const classicHelp = await page.$('[data-testid="prk-ladder-classic-help"]');
  if (!classicHelp) fail('prk-ladder-classic-help missing');
  else {
    await classicHelp.click();
    const txt = await page.waitForSelector('[data-testid="prk-ladder-classic-explainer"]', { timeout: 3000 }).then((h) => h.evaluate((e) => e.textContent)).catch(() => '');
    if (!/Confluence/.test(txt) || !/−0\.18/.test(txt)) fail('classic explainer content wrong');
    else log('  classic explainer ok');
    await page.keyboard.press('Escape');
  }
}

if (errors.length) { log('page errors:'); for (const e of errors) log('  ', e); failures += errors.length; }
await browser.close();
console.log(failures ? `[hints] ${failures} failure(s)` : '[hints] all checks passed');
process.exit(failures ? 1 : 0);
