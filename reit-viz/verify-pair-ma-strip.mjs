// Browser suite for the "legs vs MA" strip on the pair ratio charts
// (components/pairs/PairMaStrip.tsx, lib/pairMaState.ts):
//   - Pairs (Compare): strip renders; leg / ratio distances + percentiles = a hand-rolled EMA / SMA
//     on the page's OWN leg series (getPairsData, dev server only); side = the legs' states;
//     MA change recomputes; swap swaps legs and flips the ratio; MA saved with the workspace; hint.
//   - Pair Rank: the pair detail shows the strip for the opened pair.
// Read-only: prefs / kv / workspaces writes are blocked at the network level (headless never autosaves anyway).
//   BASE=http://localhost:5210 node verify-pair-ma-strip.mjs [shotDir]
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const IS_DEV = /localhost|127\.0\.0\.1/.test(BASE);
const SHOT = process.argv[2] || '';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + String(e.stack || e).slice(0, 300)));
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|404|502|favicon/.test(t)) errs.push('CONSOLE: ' + t.slice(0, 300)); });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*'] });

const sel = (t) => `[data-testid="${t}"]`;
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));
let nPass = 0, nFail = 0;
const check = (ok, msg, extra = '') => { ok ? nPass++ : nFail++; console.log(`${ok ? 'PASS' : 'FAIL'}: ${msg}${extra ? '  — ' + extra : ''}`); };
async function waitUntil(fn, ms = 60000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await settle(400); } return false; }
const shot = async (name) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };
async function setControl(testid, value, blur = false) {
  await page.$eval(sel(testid), (el, v) => {
    const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  if (blur) { await page.focus(sel(testid)); await page.keyboard.press('Enter'); }
}
const readStrip = (tid) => page.$eval(sel(tid), (root, tid) => {
  const chip = (k) => { const el = root.querySelector(`[data-testid="${tid}-${k}"]`); return el ? { label: el.dataset.label, state: el.dataset.state, dist: +el.dataset.dist, pct: el.dataset.pct === '' ? null : +el.dataset.pct, q: +el.dataset.q, text: el.innerText } : null; };
  const roc = root.querySelector(`[data-testid="${tid}-roc"]`);
  return { side: root.dataset.side, a: chip('a'), b: chip('b'), ratio: chip('ratio'), roc: roc ? +roc.dataset.roc : null, sideText: root.querySelector(`[data-testid="${tid}-side"]`)?.innerText ?? '' };
}, tid);

// hand-rolled MA + own-history percentile at the last common date (independent of lib/pairMaState)
function manual(times, vals, type, len, at) {
  const k0 = times.findLastIndex((t) => t <= at); const v = vals.slice(0, k0 + 1);
  const ma = new Array(v.length).fill(NaN);
  if (type === 'EMA') { const k = 2 / (len + 1); let s = 0; for (let i = 0; i < len; i++) s += v[i]; s /= len; ma[len - 1] = s; for (let i = len; i < v.length; i++) { s = v[i] * k + s * (1 - k); ma[i] = s; } }
  else { let s = 0; for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= len) s -= v[i - len]; if (i >= len - 1) ma[i] = s / len; } }
  const dist = v.map((x, i) => (x / ma[i] - 1) * 100).filter(Number.isFinite);
  const x = dist[dist.length - 1];
  const below = dist.filter((d) => d < x).length, eq = dist.filter((d) => d === x).length;
  return { dist: x, pct: dist.length >= 252 ? (below + eq / 2) / dist.length : null };
}
async function pageLegs(A, B) {
  return page.evaluate(async (A, B) => {
    const ds = await import('/src/lib/dataService.ts');
    const d = await ds.getPairsData(A, B, 'close', 'close');
    return { a: d.priceA, b: d.priceB };
  }, A, B);
}
function expected(legs, type, len) {
  const bMap = new Map(legs.b.map((p) => [p.time, p.value]));
  const rt = [], rv = [];
  for (const p of legs.a) if (bMap.has(p.time) && p.value > 0 && bMap.get(p.time) > 0) { rt.push(p.time); rv.push(p.value / bMap.get(p.time)); }
  const at = rt[rt.length - 1];
  return {
    at,
    a: manual(legs.a.map((p) => p.time), legs.a.map((p) => p.value), type, len, at),
    b: manual(legs.b.map((p) => p.time), legs.b.map((p) => p.value), type, len, at),
    ratio: manual(rt, rv, type, len, at),
  };
}
const near = (x, y, tol) => x != null && y != null && Math.abs(x - y) <= tol;
const sideOf = (s) => (s.a.state === 'above' && s.b.state === 'above' ? 'bothAbove' : s.a.state === 'below' && s.b.state === 'below' ? 'bothBelow' : 'split');

// ── Pairs (Compare) ──
await page.goto(`${BASE}/#/pairs`, { waitUntil: 'domcontentloaded' });
const shown = await waitUntil(async () => (await page.$(sel('pairs-ma-strip-a'))) != null, 90000);
check(shown, 'Pairs: legs-vs-MA strip renders under the stats bar');
if (shown) {
  await settle(800);
  // the strip is read with whatever MA this browser had; set EMA 50 explicitly
  await setControl('pairs-ma-strip-ma-type', 'EMA'); await setControl('pairs-ma-strip-ma-len', '50', true); await settle(600);
  let s = await readStrip('pairs-ma-strip');
  const A = s.a.label, B = s.b.label;
  console.log(`  pair ${A}/${B}:`, s.a.text, '|', s.b.text, '|', s.ratio.text, '|', s.sideText);
  check(s.ratio.label === `${A}/${B}`, 'ratio chip is A/B', s.ratio.label);
  check(s.side === sideOf(s), 'side badge = the two legs\' states', `${s.side} · "${s.sideText}"`);
  check([s.a, s.b, s.ratio].every((c) => c.pct == null || (c.q === Math.min(4, Math.floor(c.pct * 5)) + 1)), 'quintile = percentile bucket on every chip');
  check(s.roc != null && Number.isFinite(s.roc), '14-week ratio change shown', String(s.roc));
  await shot('pairs-ma-strip');
  if (IS_DEV) {
    const legs = await pageLegs(A, B);
    const e = expected(legs, 'EMA', 50);
    check(near(s.a.dist, e.a.dist, 0.001) && near(s.b.dist, e.b.dist, 0.001), `EMA 50 leg distances = hand-rolled EMA on the page's own ${A} / ${B} series (as of ${e.at})`, `${s.a.dist} / ${s.b.dist} vs ${e.a.dist.toFixed(3)} / ${e.b.dist.toFixed(3)}`);
    check(near(s.ratio.dist, e.ratio.dist, 0.001), 'EMA 50 ratio distance = hand-rolled', `${s.ratio.dist} vs ${e.ratio.dist.toFixed(3)}`);
    check(near(s.a.pct, e.a.pct, 1e-4) && near(s.b.pct, e.b.pct, 1e-4) && near(s.ratio.pct, e.ratio.pct, 1e-4), 'distance percentiles = brute-force own-history percentile', `${s.a.pct}/${s.b.pct}/${s.ratio.pct} vs ${e.a.pct?.toFixed(4)}/${e.b.pct?.toFixed(4)}/${e.ratio.pct?.toFixed(4)}`);
    // MA change → recompute
    await setControl('pairs-ma-strip-ma-type', 'SMA'); await setControl('pairs-ma-strip-ma-len', '20', true); await settle(800);
    const s2 = await readStrip('pairs-ma-strip');
    const e2 = expected(legs, 'SMA', 20);
    check(near(s2.a.dist, e2.a.dist, 0.001) && near(s2.ratio.dist, e2.ratio.dist, 0.001) && s2.a.dist !== s.a.dist, 'switching to SMA 20 recomputes (= hand-rolled SMA 20)', `${A} ${s2.a.dist} vs ${e2.a.dist.toFixed(3)} · ratio ${s2.ratio.dist} vs ${e2.ratio.dist.toFixed(3)}`);
    const ws = await page.evaluate(() => window.__ws?.serializeAll?.()?.pairs?.pairMa ?? null);
    check(ws && ws.type === 'SMA' && ws.len === 20, 'MA setting is in the Pairs workspace state', JSON.stringify(ws));
    await setControl('pairs-ma-strip-ma-type', 'EMA'); await setControl('pairs-ma-strip-ma-len', '50', true); await settle(800);
  }
  // swap
  s = await readStrip('pairs-ma-strip');
  await page.click(sel('pairs-swap'));
  const swapped = await waitUntil(async () => (await readStrip('pairs-ma-strip')).a?.label === B, 60000);
  const sw = swapped ? await readStrip('pairs-ma-strip') : null;
  check(!!sw && sw.a.dist === s.b.dist && sw.b.dist === s.a.dist && sw.side === s.side, 'swap: legs trade places, side unchanged', sw ? `${sw.a.label} ${sw.a.dist} / ${sw.b.label} ${sw.b.dist} · ${sw.side}` : 'no swap');
  check(!!sw && sw.ratio.label === `${B}/${A}` && (Math.abs(s.ratio.dist) < 0.25 || Math.sign(sw.ratio.dist) === -Math.sign(s.ratio.dist)), 'swap: ratio becomes B/A on the other side of its MA', sw ? `${s.ratio.dist} → ${sw.ratio.dist}` : '');
  await page.click(sel('pairs-swap')); await settle(1500);
  // hint
  await page.hover(sel('pairs-ma-strip-side'));
  const hint = await waitUntil(async () => (await page.$(sel('hint-pairs-ma-strip-side'))) != null, 5000);
  const hintTxt = hint ? await page.$eval(sel('hint-pairs-ma-strip-side'), (el) => el.innerText) : '';
  check(hint && /can't show this/.test(hintTxt) && /since 2021/.test(hintTxt), 'side badge hint explains what the ratio can\'t show + the study result', hintTxt.slice(0, 90));
  await page.mouse.move(5, 5);
}

// ── Pair Rank detail ──
await page.goto(`${BASE}/#/pair-rank`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector(sel('prk-run'), { timeout: 60000 });
await settle(1500);
await page.click(sel('prk-run'));
const ran = await waitUntil(async () => (await page.$$('[data-testid^="prk-row-"]')).length > 0 && !(await page.$(sel('prk-cancel'))), 300000);
check(ran, 'Pair Rank run produced ranked rows');
if (ran) {
  const opened = await page.evaluate(() => { const b = document.querySelector('tr[data-testid^="prk-row-"] td button.text-emerald-300'); if (!b) return null; b.click(); return b.innerText; });
  const got = opened && await waitUntil(async () => (await page.$(sel('prk-detail-ma-strip-a'))) != null, 60000);
  check(!!got, 'Pair Rank: opening a pair detail shows the legs-vs-MA strip', String(opened));
  if (got) {
    await settle(800);
    const s = await readStrip('prk-detail-ma-strip');
    const m = String(opened).match(/^([^/\s]+)\/([^\s]+)/);
    check(m && s.a.label === m[1] && s.b.label === m[2] && s.ratio.label === `${m[1]}/${m[2]}`, 'strip legs = the opened pair', `${s.a.label}/${s.b.label}`);
    check(s.side === sideOf(s) && Number.isFinite(s.a.dist) && Number.isFinite(s.ratio.dist), 'strip values present, side consistent', `${s.a.text} | ${s.b.text} | ${s.ratio.text} | ${s.sideText}`);
    await shot('prk-detail-ma-strip');
  }
}

check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
console.log(`\n${nFail ? 'FAILED' : 'ALL OK'} — ${nPass} passed, ${nFail} failed`);
await browser.close();
process.exit(nFail ? 1 : 0);
