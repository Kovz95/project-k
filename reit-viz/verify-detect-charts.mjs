// Phase 1 (C-1..C-18) of docs/technical-detection-verify-plan.md — Charts tab
// auto-detection overlays. Read-only: every prefs/kv/workspace/custom-chart
// request is blocked at the NETWORK level, so the chart mounts in the clean
// default layout and nothing this suite does can persist server-side.
//   QOL_BASE=http://localhost:5199 node verify-detect-charts.mjs   (default)
//   QOL_BASE=https://45.63.20.126  node verify-detect-charts.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const TICKER = process.env.QOL_TICKER || 'UDR';
const SHOT = process.env.QOL_SHOT || '';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 500)));
const notes = [];
page.on('console', (m) => { if (/\[ChartPane\]|\[SeededOverlays/.test(m.text())) notes.push(`[${phase}] ` + m.text().slice(0, 200)); });
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::/.test(m.text())) { const st = (m.stackTrace() || []).slice(0, 40).filter((f) => /\/src\//.test(f.url || '')).map((f) => `${(f.url || '').replace(/^.*\/src\//, 'src/').split('?')[0]}:${f.lineNumber}`).join(' < '); errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 220) + ' @ ' + st); } });
const cdp = await page.target().createCDPSession();
await cdp.send('Network.enable');
// DIAG: raw CDP exceptions carry the LWC call frames even when the page-side error object has no stack.
const cdpExceptions = [];
if (process.env.DIAG) {
  await cdp.send('Runtime.enable');
  cdp.on('Runtime.exceptionThrown', (ev) => {
    const d = ev.exceptionDetails || {}; const text = String((d.exception && d.exception.description) || d.text || '');
    if (!/Value is null/.test(text) || cdpExceptions.length >= 3) return;
    const frames = ((d.stackTrace && d.stackTrace.callFrames) || []).map((f) => `${f.functionName || '?'}@${(f.url || '').split('/').pop().split('?')[0]}:${f.lineNumber + 1}`);
    let parent = d.stackTrace && d.stackTrace.parent; const asyncFrames = [];
    while (parent && asyncFrames.length < 12) { for (const f of parent.callFrames || []) asyncFrames.push(`${f.functionName || '?'}@${(f.url || '').split('/').pop().split('?')[0]}:${f.lineNumber + 1}`); parent = parent.parent; }
    cdpExceptions.push({ phase, text: text.split(String.fromCharCode(10))[0], frames, asyncFrames });
  });
}
await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });

const sel = (t) => `[data-testid="${t}"]`;
const log = (...a) => console.log('[detect-charts]', ...a);
const settle = (ms = 1300) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
let errMark = 0;
let inventoryDumped = false;
const errStep = async (label) => {
  if (errs.length > errMark) {
    log(`  ! ${errs.length - errMark} new error(s) after "${label}": ${errs.slice(errMark).map((e) => e.split(' at ')[0]).join(' | ').slice(0, 300)}`);
    errMark = errs.length;
    if (process.env.DIAG && !inventoryDumped) {
      inventoryDumped = true;
      const inv = await page.evaluate(() => {
        const out = []; const tkey = (t) => (typeof t === 'string' ? t : typeof t === 'number' ? String(t) : t && typeof t === 'object' ? `${t.year}-${t.month}-${t.day}` : String(t));
        out.push(`diagInstalled=${!!window.__diagInstalled} navEntries=${performance.getEntriesByType('navigation').length} ring=${(window.__ring || []).length}`);
        for (const [id, c] of window.__chartsPanes) { try { for (const pane of c.panes()) for (const s of pane.getSeries()) { let d = []; try { d = s.data(); } catch {} const times = d.map((x) => tkey(x.time)); let unsorted = 0, dup = 0; for (let i = 1; i < times.length; i++) { if (times[i] < times[i - 1]) unsorted++; else if (times[i] === times[i - 1]) dup++; } const o = s.options(); out.push(`${id}:${s.seriesType()}:"${o.title || ''}":n=${d.length}:unsorted=${unsorted}:dup=${dup}:visible=${o.visible !== false}:first=${times[0]}:last=${times[times.length - 1]}`); } } catch (e) { out.push(`${id}: ERR ${e}`); } }
        if (window.__ring) out.push('ring: ' + window.__ring.slice(-25).join(' || '));
        return out;
      }).catch((e) => ['inventory failed: ' + e]);
      log('DIAG inventory at first error:' + String.fromCharCode(10) + '  ' + inv.join(String.fromCharCode(10) + '  '));
    }
  }
};
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
async function waitUntil(fn, ms = 60000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < ms) { if (await fn()) return true; await settle(400); }
  throw new Error('timeout waiting for ' + label);
}
async function has(testid) { return (await page.$(sel(testid))) != null; }
async function click(testid, ms = 20000) { await page.waitForSelector(sel(testid), { timeout: ms }); await page.click(sel(testid)); }
async function setControl(testid, value) {
  await page.$eval(sel(testid), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function switchState(testid) { try { return await page.$eval(sel(testid), (el) => el.getAttribute('data-state') || el.getAttribute('aria-checked')); } catch { return null; } }
async function ensureOff(testid) { const st = await switchState(testid); if (st === 'checked' || st === 'true') { await page.click(sel(testid)); await settle(900); } }
async function ensureOn(testid) { const st = await switchState(testid); if (st !== 'checked' && st !== 'true') { await page.click(sel(testid)); await settle(900); } }
async function openSection(title, probeTid) {
  if (probeTid && (await has(probeTid))) return;
  const hs = await page.$$(`xpath/.//span[normalize-space(text())="${title}"]`);
  if (hs.length) { await hs[0].click(); await settle(600); }
}
// ── chart introspection (window.__chartsPanes = Map<paneId, IChartApi>) ──
const chartReady = async () => page.evaluate(() => {
  const m = window.__chartsPanes; if (!m || !m.size) return false;
  for (const [, c] of m) for (const p of c.panes()) for (const s of p.getSeries()) { try { if (s.data && s.data().length > 100) return true; } catch {} }
  return false;
});
const firstSeries = async () => page.evaluate(() => {
  const out = []; const m = window.__chartsPanes; if (!m || !m.size) return out;
  const chart = m.values().next().value;
  try {
    for (const pane of chart.panes()) for (const s of pane.getSeries()) {
      let o; try { o = s.options(); } catch { continue; }
      let n = 0, first = null, last = null; try { const d = s.data(); n = d.length; first = d[0]; last = d[d.length - 1]; } catch {}
      out.push({ type: (s.seriesType && s.seriesType()) || '', title: o.title || s.__labelsOffTitle || '', color: o.color || '', lineStyle: o.lineStyle, lineWidth: o.lineWidth, lastValueVisible: o.lastValueVisible, priceLineVisible: o.priceLineVisible, pointMarkersVisible: o.pointMarkersVisible, n, first, last });
    }
  } catch {}
  return out;
});
const allSeries = async () => page.evaluate(() => {
  const out = []; const m = window.__chartsPanes; if (!m || !m.size) return out;
  for (const [, chart] of m) { try { for (const pane of chart.panes()) for (const s of pane.getSeries()) { let o; try { o = s.options(); } catch { continue; } let n = 0, first = null, last = null; try { const d = s.data(); n = d.length; first = d[0]; last = d[d.length - 1]; } catch {} out.push({ type: (s.seriesType && s.seriesType()) || '', title: o.title || s.__labelsOffTitle || '', color: o.color || '', lineStyle: o.lineStyle, n, first, last }); } } catch {} }
  return out;
});
const lines = (fs) => fs.filter((s) => s.type === 'Line');
// S/R levels: dashed horizontal 2-point lines. Since keyTechnicals (347074f) they are
// coloured by side (support #26a69a / resistance #ef5350, #60a5fa when unsided) — the
// same palette as auto trendlines, so match on shape (flat + dashed), not colour alone.
const SR_COLORS = new Set(['#26a69a', '#ef5350', '#60a5fa']);
const srLines = (fs) => lines(fs).filter((s) => SR_COLORS.has(s.color) && s.n === 2 && s.lineStyle === 2 && Math.abs(s.first.value - s.last.value) < 1e-9);
const titled = (fs, re) => lines(fs).filter((s) => re.test(s.title));
const hexToRgb = (h) => { const x = h.replace('#', ''); return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)]; };
// pixel count of a colour (±tol) on the first pane's canvases; alpha>200
const ink = async (hex, tol = 28) => page.evaluate(([rgb, tol]) => {
  const pane = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid')));
  if (!pane) return -1;
  let n = 0;
  for (const c of pane.querySelectorAll('canvas')) {
    try {
      const ctx = c.getContext('2d'); const { data } = ctx.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) continue;
        if (Math.abs(data[i] - rgb[0]) <= tol && Math.abs(data[i + 1] - rgb[1]) <= tol && Math.abs(data[i + 2] - rgb[2]) <= tol) n++;
      }
    } catch {}
  }
  return n;
}, [hexToRgb(hex), tol]);
const totalInk = async () => page.evaluate(() => {
  const pane = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid')));
  if (!pane) return -1; let n = 0;
  for (const c of pane.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 3; i < data.length; i += 4) if (data[i] > 12) n++; } catch {} }
  return n;
});
const paneCount = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="chart-pane-"]')].filter((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))).length);
const shot = async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } };

// ── boot ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} });
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts data');
// DIAG=1: hook every series' setData/applyOptions (prototype patch, survives remounts), validate
// time ordering, and dump the full series inventory + call ring when LWC throws "Value is null" (D12).
if (process.env.DIAG) {
  await page.evaluate(() => {
    if (window.__diagInstalled) return; window.__diagInstalled = true;
    window.__ring = []; window.__diagDump = null;
    const m = window.__chartsPanes; const chart = m.values().next().value;
    const s0 = chart.panes()[0].getSeries()[0]; const SP = Object.getPrototypeOf(s0); const CP = Object.getPrototypeOf(chart);
    const tkey = (t) => (typeof t === 'string' ? t : typeof t === 'number' ? String(t) : t && typeof t === 'object' ? `${t.year}-${t.month}-${t.day}` : String(t));
    const push = (kind, self, extra) => { let t = ''; try { t = self.options().title || ''; } catch {} window.__ring.push(`${performance.now().toFixed(0)} ${kind} "${t}" ${extra}`); if (window.__ring.length > 80) window.__ring.shift(); };
    const oSet = SP.setData; SP.setData = function (d) {
      let unsorted = 0, dup = 0, types = new Set(); let prev = null;
      for (const x of d) { const k = tkey(x && x.time); types.add(typeof (x && x.time)); if (prev !== null) { if (k < prev) unsorted++; else if (k === prev) dup++; } prev = k; }
      push('setData', this, `n=${d.length} unsorted=${unsorted} dup=${dup} types=${[...types].join('/')} first=${tkey(d[0] && d[0].time)} last=${tkey(d[d.length - 1] && d[d.length - 1].time)}`);
      return oSet.call(this, d);
    };
    const oApply = SP.applyOptions; SP.applyOptions = function (o) { push('applyOptions', this, Object.keys(o).join(',')); return oApply.call(this, o); };
    const oRem = CP.removeSeries; CP.removeSeries = function (s) { push('removeSeries', s, ''); return oRem.call(this, s); };
    const oAdd = CP.addSeries; CP.addSeries = function (...a) { const s = oAdd.apply(this, a); push('addSeries', s, (a[1] && a[1].title) || ''); return s; };
    const onErr = (e) => {
      const err = e.reason || e.error; const msg = String((err && err.message) || e.message || e.reason || '');
      if (!/Value is null/.test(msg)) return;
      if (window.__diagDump && window.__diagDump.length >= 3) return;
      const inv = [];
      for (const [id, c] of window.__chartsPanes) { try { for (const pane of c.panes()) for (const s of pane.getSeries()) { let d = []; try { d = s.data(); } catch {} const times = d.map((x) => tkey(x.time)); let unsorted = 0; for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1]) unsorted++; inv.push(`${id}:${s.seriesType()}:"${(s.options().title || '')}":n=${d.length}:unsorted=${unsorted}:first=${times[0]}:last=${times[times.length - 1]}`); } } catch {} }
      window.__diagDump = (window.__diagDump || []).concat([{ kind: e.type, stack: String(err && err.stack || '').slice(0, 900), ring: window.__ring.slice(-40), inventory: inv }]);
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onErr);
    const oCE = console.error; console.error = function (...a) { try { const m = a.map(String).join(' '); if (/Value is null/.test(m)) onErr({ type: 'console', message: m, error: a.find((x) => x instanceof Error) }); } catch {} return oCE.apply(this, a); };
  });
}
const cur = await page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '?');
log('charts ready, ticker', cur, 'panes', await paneCount());
await click('toggle-indicators');
await settle(1200);
// clean slate on the panel
for (const t of ['toggle-auto-trendlines', 'toggle-sr-levels', 'toggle-fib-levels', 'toggle-fractal-lines']) { await openSection('Trend', t); await ensureOff(t); }
await openSection('Moving Averages', 'toggle-sma');
for (const k of ['sma', 'ema', 'hma']) await ensureOff(`toggle-${k}`);
await settle(800);
const base = await firstSeries();
const baseLines = lines(base).length;
log('baseline series', base.length, 'lines', baseLines, 'types', [...new Set(base.map((s) => s.type))].join(','));

phase = 'C-1';
// ── C-1 Trendlines v2 (Auto Trendlines switch) ──
await openSection('Trend', 'toggle-auto-trendlines');
await ensureOn('toggle-auto-trendlines'); await settle(1500);
let fs = await firstSeries();
let atl = lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2);
check(atl.length >= 1 && atl.length <= 6, 'C-1 auto trendlines: 1..6 two-point series in #ef5350/#26a69a', `${atl.length}`);
check(atl.every((s) => s.lineStyle === 0 || s.lineStyle === 2), 'C-1 style Solid (intact) or Dashed (broken)', atl.map((s) => s.lineStyle).join(','));
await ensureOff('toggle-auto-trendlines'); await settle(1000);
fs = await firstSeries();
check(lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2).length === 0, 'C-1 off removes them');

phase = 'C-2';
// ── C-2 S/R levels ──
await ensureOn('toggle-sr-levels'); await settle(1500);
fs = await firstSeries();
const priceSeries = fs.find((s) => s.type === 'Candlestick' || s.type === 'Line' && s.n > 100);
let sr = srLines(fs);
check(sr.length >= 1 && sr.length <= 6, 'C-2 S/R: 1..6 dashed horizontal two-point series', `${sr.length}`);
check(sr.every((s) => s.lineStyle === 2 && s.lastValueVisible !== false && Math.abs(s.first.value - s.last.value) < 1e-9), 'C-2 dashed, axis label on, horizontal (same price at both ends)');
const srPrices = sr.map((s) => s.first.value);
const priceRange = await page.evaluate(() => {
  const m = window.__chartsPanes; const chart = m.values().next().value; let lo = Infinity, hi = -Infinity;
  for (const pane of chart.panes()) for (const s of pane.getSeries()) { const t = s.seriesType && s.seriesType(); if (t !== 'Candlestick') continue; for (const b of s.data()) { if (b.low < lo) lo = b.low; if (b.high > hi) hi = b.high; } }
  return [lo, hi];
});
check(srPrices.every((p) => p >= priceRange[0] * 0.98 && p <= priceRange[1] * 1.02), 'C-2 level prices inside the OHLC range', `${srPrices.map((p) => p.toFixed(2)).join(' ')} in [${priceRange.map((x) => x?.toFixed?.(1)).join(',')}]`);
const lastClose = await page.evaluate(() => {
  const chart = window.__chartsPanes.values().next().value;
  for (const pane of chart.panes()) for (const s of pane.getSeries()) { if (s.seriesType && s.seriesType() === 'Candlestick') { const d = s.data(); return d.length ? d[d.length - 1].close : null; } }
  return null;
});
check(lastClose != null && sr.every((s) => s.color === (s.first.value < lastClose ? '#26a69a' : '#ef5350')), 'C-2 coloured by side of last close (support green below, resistance red above)', `close ${lastClose?.toFixed?.(2)}: ${sr.map((s) => `${s.first.value.toFixed(2)}=${s.color}`).join(' ')}`);
await ensureOff('toggle-sr-levels'); await settle(900);

phase = 'C-3';
// ── C-3 Fib levels ──
await ensureOn('toggle-fib-levels'); await settle(1500);
fs = await firstSeries();
const fib = lines(fs).filter((s) => s.n === 2 && s.lineStyle === 1 && Math.abs(s.first.value - s.last.value) < 1e-9);
check(fib.length === 10, 'C-3 fib: 10 dotted horizontal series (7 retracements + 3 extensions)', `${fib.length}`);
const fibPrices = fib.map((s) => s.first.value).sort((a, b) => a - b);
const swingRange = await page.evaluate(() => {
  const m = window.__chartsPanes; const chart = m.values().next().value; let lo = Infinity, hi = -Infinity;
  for (const pane of chart.panes()) for (const s of pane.getSeries()) { const t = s.seriesType && s.seriesType(); if (t !== 'Candlestick') continue; const d = s.data().slice(-252); for (const b of d) { if (b.low < lo) lo = b.low; if (b.high > hi) hi = b.high; } }
  return [lo, hi];
});
check(fibPrices.length === 10 && (fibPrices[9] > swingRange[1] || fibPrices[0] < swingRange[0]), 'C-3 extensions extend past the 252-bar swing extremes', `${fibPrices[0]?.toFixed(1)}..${fibPrices[9]?.toFixed(1)} vs swing [${swingRange.map((x) => x?.toFixed?.(1)).join(',')}]`);
const purple = fib.filter((s) => /^#(c084fc|a855f7|7c3aed)$/i.test(s.color));
check(purple.length === 3, 'C-3 the 3 extensions use the purple palette', purple.map((s) => s.color).join(','));
await ensureOff('toggle-fib-levels'); await settle(900);

phase = 'C-4';
// ── C-4 Fractal lines ──
await ensureOn('toggle-fractal-lines'); await settle(1200);
await page.waitForSelector(sel('custom-fractal-period'), { timeout: 8000 }).catch(() => {});
await setControl('custom-fractal-period', 10); await settle(600);
if (await has('panel-fractal-tf-weekly')) { await click('panel-fractal-tf-weekly'); await settle(1200); }
fs = await firstSeries();
let fr = titled(fs, /^Fractal (R|S) \(n10, W\)/);
check(fr.length === 2, 'C-4 fractal R + S series titled "Fractal R/S (n10, W)"', titled(fs, /^Fractal/).map((s) => s.title).join(' | '));
check(fr.every((s) => s.lineWidth === 4 && s.pointMarkersVisible), 'C-4 width 4 with point markers');
const frBefore = fr.map((s) => s.last?.value);
const anchor = await page.evaluate(() => { const m = window.__chartsPanes; const chart = m.values().next().value; let d = []; for (const pane of chart.panes()) for (const s of pane.getSeries()) { if (s.seriesType && s.seriesType() === 'Candlestick') d = s.data(); } const i = Math.max(0, d.length - 130); return d[i]?.time; });
if (anchor) { await setControl('fractal-anchor-date', anchor); await settle(1500); }
fs = await firstSeries(); fr = titled(fs, /^Fractal (R|S) \(n10, W\) @/);
check(fr.length === 2 && fr.some((s, i) => Math.abs((s.last?.value ?? 0) - (frBefore[i] ?? 0)) > 1e-6), 'C-4 anchor date moves the lines (title carries "@ date", endpoint value changed)', fr.map((s) => s.title).join(' | '));
const anchorInk = await totalInk();
check(anchorInk > 0, 'C-4 canvas has ink with anchored fractal lines', `${anchorInk}`);
await ensureOff('toggle-fractal-lines'); await settle(900);
fs = await firstSeries();
check(titled(fs, /^Fractal/).length === 0, 'C-4 off removes fractal series');

phase = 'C-5';
// ── C-5 fractal toolbar tool ──
if (!(await has('fractal-toolbar'))) {
  await click('draw-menu').catch(() => {}); await settle(600);
  const item = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"Fractal Anchor")]`);
  if (item.length) { const r = await item[0].boundingBox(); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await settle(700); } else await page.keyboard.press('Escape');
}
if (await has('fractal-toolbar')) {
  await click('fractal-toolbar'); await settle(600);
  if (await has('fractal-period-20')) await click('fractal-period-20');
  await settle(400);
  const box = await page.evaluate(() => { const el = [...document.querySelectorAll('[data-testid^="chart-pane-"]')].find((d) => /^chart-pane-\d+$/.test(d.getAttribute('data-testid'))); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  for (const fy of [0.45, 0.6, 0.3]) {
    await page.mouse.move(box.x + box.w * 0.55, box.y + box.h * fy); await settle(200);
    await page.mouse.down(); await settle(60); await page.mouse.up(); await settle(1500);
    fs = await firstSeries();
    if (titled(fs, /^Fractal (R|S) \(n20/).length) break;
  }
  const fr20 = titled(fs, /^Fractal (R|S) \(n20/);
  check(fr20.length === 2 && fr20.every((s) => /@/.test(s.title)), 'C-5 toolbar tool: click on chart anchors n20 fractal lines', titled(fs, /^Fractal/).map((s) => s.title).join(' | '));
  await openSection('Trend', 'toggle-fractal-lines'); await ensureOff('toggle-fractal-lines'); await settle(600);
  await click('draw-menu').catch(() => {}); await settle(500);
  const none = await page.$$(`xpath/.//*[@role="option" and contains(normalize-space(.),"No tool")]`);
  if (none.length) { const r = await none[0].boundingBox(); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); } else await page.keyboard.press('Escape');
  await settle(400);
} else check(false, 'C-5 fractal-toolbar visible after choosing Fractal Anchor in the draw menu');

phase = 'C-6..C-9';
// ── C-6..C-9 Pattern Recognition ──
await openSection('Pattern Recognition', 'patterns-master-switch');
if (await has('patterns-master-switch')) {
  // prod data load is intermittent — never scan a blank chart
  await waitUntil(chartReady, 60000, 'chart data before pattern scan');
  await waitUntil(async () => (await totalInk()) > 5000, 30000, 'candle ink before pattern scan');
  const inkBefore = await totalInk();
  await ensureOn('patterns-master-switch'); await settle(600);
  const sensThumb = await page.$(sel('patterns-sensitivity-slider') + ' [role="slider"]');
  if (sensThumb) { await sensThumb.focus(); for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight'); await settle(300); }
  const readCount = async () => { const t = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => ''); return { t, n: parseInt((t.match(/\d+/) || ['0'])[0], 10) }; };
  let countTxt = '', count = 0;
  for (let attempt = 0; attempt < 3 && count === 0; attempt++) {
    await click('patterns-rescan-btn');
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) { ({ t: countTxt, n: count } = await readCount()); if (count > 0) break; await settle(500); }
    if (count === 0) await waitUntil(chartReady, 30000, 'chart data (rescan retry)');
  }
  fs = await firstSeries();
  const polys = lines(fs).filter((s) => s.pointMarkersVisible && /^#(26a69a|ef5350|3b82f6)$/i.test(s.color));
  check(count > 0, 'C-6 patterns detected count > 0 after rescan', `"${countTxt}"`);
  // "Main lines only" mode draws just the recent key patterns — "N detected · 0 drawn (main lines)" is legit.
  const mainLinesNone = /·\s*0 drawn \(main lines\)/.test(countTxt);
  if (mainLinesNone) log(`C-6 note: main-lines mode, no recent key pattern to draw ("${countTxt}") — drawing checks skipped`);
  check(polys.length > 0 || mainLinesNone, 'C-6 pattern polylines are Line series with point markers', `${polys.length} polylines`);
  // Only neckline patterns (double/triple tops/bottoms, head & shoulders, cup &
  // handle) have a dashed neckline; they also draw a 3+-point zigzag. Triangles,
  // wedges and channels are 2-point solid boundaries — no neckline expected.
  const zigzag = polys.some((s) => s.n >= 3);
  check(!zigzag || polys.some((s) => s.lineStyle === 2) || count === 0 || mainLinesNone, 'C-6 neckline patterns draw a dashed neckline', polys.map((s) => `${s.lineStyle === 2 ? 'dashed' : 'solid'}/${s.n}pts`).join(','));
  const inkAfter = await totalInk();
  check(inkAfter > inkBefore || mainLinesNone, 'C-6 canvas ink increased (markers/labels)', `${inkBefore} → ${inkAfter}`);
  await ensureOn('patterns-mostrelevant-switch'); await settle(800);
  const mrItems = await page.$$eval('[data-testid^="patterns-mostrelevant-item-"]', (els) => els.map((e) => e.innerText.trim()));
  check(mrItems.length > 0 && mrItems.length <= 12, 'C-6 most-relevant list populated (≤ maxPatterns)', `${mrItems.length}: ${mrItems.slice(0, 3).join(' | ')}`);
  // sensitivity to strict → count non-increasing
  if (sensThumb) { await sensThumb.focus(); await page.keyboard.press('Home'); await settle(300); await click('patterns-rescan-btn'); await settle(2500); }
  const strictTxt = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => '');
  const strictCount = parseInt((strictTxt.match(/\d+/) || ['0'])[0], 10);
  check(strictCount <= count, 'C-6 sensitivity 0 → fewer or equal patterns', `${count} → ${strictCount}`);
  if (sensThumb) { await sensThumb.focus(); await page.keyboard.press('End'); await settle(300); }
  // C-7 timeframe
  await click('patterns-timeframe-weekly'); await settle(400); await click('patterns-rescan-btn'); await settle(2500);
  const wkTxt = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => '');
  check(/\d+/.test(wkTxt) && errs.length === 0, 'C-7 weekly rescan completes without errors', `"${wkTxt}"`);
  await click('patterns-timeframe-both'); await settle(400); await click('patterns-rescan-btn'); await settle(2500);
  const bothTxt = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => '');
  const bothCount = parseInt((bothTxt.match(/\d+/) || ['0'])[0], 10);
  const wkCount = parseInt((wkTxt.match(/\d+/) || ['0'])[0], 10);
  check(bothCount >= wkCount, 'C-7 "both" ≥ weekly alone (union)', `${wkCount} → ${bothCount}`);
  await click('patterns-timeframe-daily'); await settle(400);
  // C-8 per-key toggles + phantom keys gone (D3)
  await click('patterns-advanced-toggle').catch(() => {}); await settle(500);
  const keys = await page.$$eval('[data-testid^="patterns-toggle-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('patterns-toggle-', '')));
  const phantom = keys.filter((k) => /rounding/.test(k));
  const flagCup = keys.filter((k) => /flag|pennant|cup/.test(k));
  check(keys.length === 18 && phantom.length === 0 && flagCup.length === 6, 'C-8/D3 exactly the 18 engine pattern toggles (incl. cup/flag/pennant), no phantom keys', keys.join(','));
  if (await has('patterns-toggle-double_top')) {
    await ensureOff('patterns-toggle-double_top'); await click('patterns-rescan-btn'); await settle(2500);
    const items = await page.$$eval('[data-testid^="patterns-mostrelevant-item-"]', (els) => els.map((e) => e.innerText));
    check(!items.some((t) => /double top/i.test(t)), 'C-8 double_top off → no Double Top in the list');
    await ensureOn('patterns-toggle-double_top');
  }
  // C-9 persistence
  const saved = await page.evaluate(() => localStorage.getItem('reit-viz.patterns.v1'));
  check(!!saved && /sensitivity/.test(saved) && !/"corr:/.test(saved), 'C-9 reit-viz.patterns.v1 persisted, no corr: keys', (saved || '').slice(0, 80));
  await ensureOff('patterns-master-switch'); await settle(800);
} else check(false, 'C-6 Pattern Recognition panel present on Charts');

phase = 'C-10';
// ── C-10 TD Sequential / TDST ──
await openSection('Trend', 'toggle-tdseq');
if (!(await has('toggle-tdseq'))) { await setControl('indicator-search', 'TD'); await settle(600); }
if (await has('toggle-tdseq')) {
  const inkBefore = await totalInk();
  await ensureOn('toggle-tdseq'); await settle(1800);
  const inkAfter = await totalInk();
  check(inkAfter > inkBefore, 'C-10 TD Sequential adds marker ink', `${inkBefore} → ${inkAfter}`);
  if (await has('inst-param-tdseq-0-signalsOnly')) {
    await setControl('inst-param-tdseq-0-signalsOnly', 1); await settle(1500);
    const inkSig = await totalInk();
    check(inkSig < inkAfter, 'C-10 signalsOnly reduces marker ink', `${inkAfter} → ${inkSig}`);
  } else check(false, 'C-10 inst-param-tdseq-0-signalsOnly control present');
  await ensureOff('toggle-tdseq'); await settle(800);
} else check(false, 'C-10 toggle-tdseq present');
if (await has('toggle-tdst')) {
  await ensureOn('toggle-tdst'); await settle(1500);
  fs = await firstSeries();
  const tdst = titled(fs, /^TDST (R|S)/);
  check(tdst.length === 2 && tdst.every((s) => s.lineStyle === 2), 'C-10 TDST R + S dashed series', tdst.map((s) => `${s.title}:${s.lineStyle}`).join(' | '));
  await ensureOff('toggle-tdst'); await settle(600);
} else check(false, 'C-10 toggle-tdst present');
await setControl('indicator-search', '').catch(() => {});

phase = 'C-11';
// ── C-11 MA lines, 12 types ──
await openSection('Moving Averages', 'toggle-sma');
const MA_KEYS = ['sma', 'ema', 'hma', 'wma', 'dema', 'tema', 'kama', 'frama', 't3', 'alma', 'lsma', 'slsma'];
const colors = {};
for (const k of MA_KEYS) {
  await ensureOn(`toggle-${k}`); await settle(700);
}
await settle(1500);
fs = await firstSeries();
let okTypes = 0; const missing = [];
for (const k of MA_KEYS) {
  const s = titled(fs, new RegExp('^' + k.toUpperCase() + ' \\d+')).find((x) => x.n > 50);
  if (s) { okTypes++; colors[k] = s.color; } else missing.push(k);
}
check(okTypes === 12, 'C-11 one data-bearing series per MA type (12/12)', missing.length ? 'missing ' + missing.join(',') : '');
check(new Set(Object.values(colors)).size === Object.keys(colors).length, 'C-11 distinct colours per type');
let inked = 0; for (const [k, c] of Object.entries(colors)) { const n = await ink(c, 30); if (n > 0) inked++; }
check(inked >= 10, 'C-11 ink present for ≥10 of the MA colours', `${inked}/${Object.keys(colors).length}`);
for (const k of MA_KEYS) if (k !== 'sma') { await ensureOff(`toggle-${k}`); await settle(300); }
await settle(800);

phase = 'C-12';
// ── C-12 per-line frequency ──
await errStep('before C-12');
await setControl('ma-period-sma-0', 200); await settle(600); await errStep('sma-0 period 200');
await click('ma-add-sma'); await page.waitForSelector(sel('ma-period-sma-1'), { timeout: 8000 }); await errStep('ma-add-sma');
await setControl('ma-period-sma-1', 200); await settle(600); await errStep('sma-1 period 200');
await setControl('ma-freq-sma-1', 'weekly'); await settle(1800); await errStep('sma-1 weekly');
fs = await firstSeries();
const d200 = titled(fs, /^SMA 200(?!W|M)/)[0], w200 = titled(fs, /^SMA 200W/)[0];
check(!!d200 && !!w200, 'C-12 SMA 200 and SMA 200W coexist', titled(fs, /^SMA/).map((s) => s.title).join(' | '));
if (d200 && w200) {
  const distinct = await page.evaluate(() => { const m = window.__chartsPanes; const chart = m.values().next().value; const out = {}; for (const pane of chart.panes()) for (const s of pane.getSeries()) { const t = s.options().title || ''; if (/^SMA 200/.test(t)) out[t] = new Set(s.data().map((d) => d.value)).size; } return out; });
  const dK = Object.keys(distinct).find((t) => !/W$/.test(t)), wK = Object.keys(distinct).find((t) => /W$/.test(t));
  check(dK && wK && distinct[wK] < distinct[dK], 'C-12 weekly line has fewer distinct values than daily', JSON.stringify(distinct));
}
// switch chart frequency to weekly → W suffix disappears (no-op at/below bar freq)
if (!(await has('btn-freq-weekly'))) { await click('section-charttype').catch(() => {}); await settle(500); }
if (await has('btn-freq-weekly')) {
  await click('btn-freq-weekly'); await settle(2500); await errStep('chart weekly');
  fs = await firstSeries();
  check(titled(fs, /^SMA 200W/).length === 0 && titled(fs, /^SMA 200/).length >= 1, 'C-12 on a weekly chart the W suffix is a no-op', titled(fs, /^SMA/).map((s) => s.title).join(' | '));
  await click('btn-freq-daily'); await settle(2500); await errStep('chart daily');
} else check(false, 'C-12 btn-freq-weekly present');
if (await has('ma-remove-sma-1')) { await click('ma-remove-sma-1'); await settle(600); await errStep('remove sma-1'); }

phase = 'C-14';
// ── C-14 Find Best MA ──
await openSection('Moving Averages', 'toggle-sma');
if (await has('find-best-ma-toggle')) {
  await click('find-best-ma-toggle'); await settle(500);
  await click('find-best-ma-mode-sr'); await settle(300);
  await click('find-best-ma-run');
  await waitUntil(async () => (await has('find-best-ma-row-0')) || (await has('find-best-ma-error')), 60000, 'find best MA results');
  const rows = await page.$$eval('[data-testid^="find-best-ma-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  check(rows.length > 0, 'C-14 Find Best MA returns ranked rows', rows.slice(0, 2).join(' | '));
  const top = rows[0] || '';
  const m = top.match(/\b(SMA|EMA|WMA|HMA|DEMA|TEMA|KAMA|FRAMA|T3|ALMA|LSMA|SLSMA)\s*(\d+)/i);
  const before = await firstSeries();
  await click('find-best-ma-add-0'); await settle(1800);
  fs = await firstSeries();
  const addedTitle = m ? new RegExp('^' + m[1].toUpperCase() + ' ' + m[2] + '(?!\\d)') : /$^/;
  check(!!m && titled(fs, addedTitle).length === 1, 'C-14 Add draws the winner as a line titled with its type + period', `top="${top.slice(0, 40)}" → ${titled(fs, /^[A-Z0-9]+ \d+/).map((s) => s.title).join(' | ')}`);
  check(titled(fs, /^SMA 200(?!W|M)/).length === 1, 'C-14/D2 existing SMA 200 line survives the add (setMaLines path)');
  // D2: DEMA/TEMA rows must add too — find the first DEMA/TEMA row
  const idx = rows.findIndex((r) => /\b(DEMA|TEMA)\s*\d+/i.test(r));
  if (idx >= 0) {
    const mm = rows[idx].match(/\b(DEMA|TEMA)\s*(\d+)/i);
    await click(`find-best-ma-add-${idx}`); await settle(1800);
    fs = await firstSeries();
    check(titled(fs, new RegExp('^' + mm[1].toUpperCase() + ' ' + mm[2] + '(?!\\d)')).length === 1, 'C-14/D2 a DEMA/TEMA candidate adds a line', rows[idx].slice(0, 40));
    await ensureOff(`toggle-${mm[1].toLowerCase()}`);
  } else log('C-14/D2 note: no DEMA/TEMA row among the ranked results — skipped');
  if (m) await ensureOff(`toggle-${m[1].toLowerCase()}`);
  await settle(600);
} else check(false, 'C-14 find-best-ma panel present');
await ensureOff('toggle-sma'); await settle(500);

phase = 'C-15';
// ── C-15 MA-derived registry indicators ──
await openSection('Oscillators', 'toggle-madist');
if (!(await has('toggle-madist'))) { await setControl('indicator-search', 'MA'); await settle(600); }
const subPanes = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="sub-indicator-"]')].map((e) => e.getAttribute('data-testid')).filter((t) => !/-(close|hide|maximize|resize|up|down|readout)$/.test(t)));
if (await has('toggle-madist')) {
  const before = (await subPanes()).length;
  await ensureOn('toggle-madist'); await settle(1500);
  check((await subPanes()).length === before + 1, 'C-15 madist adds one sub-pane', (await subPanes()).join(','));
  await ensureOff('toggle-madist'); await settle(600);
} else check(false, 'C-15 toggle-madist present');
await setControl('indicator-search', 'slope').catch(() => {}); await settle(500);
if (await has('toggle-maslope')) {
  const before = (await subPanes()).length;
  await ensureOn('toggle-maslope'); await settle(1500);
  check((await subPanes()).length === before + 1, 'C-15 maslope adds one sub-pane');
  await ensureOff('toggle-maslope'); await settle(600);
} else check(false, 'C-15 toggle-maslope present');
await setControl('indicator-search', 'ichimoku').catch(() => {}); await settle(500);
if (await has('toggle-ichimoku')) {
  const inkBefore = await totalInk();
  await ensureOn('toggle-ichimoku'); await settle(1800);
  fs = await firstSeries();
  const ichi = lines(fs).filter((s) => /tenkan|kijun|senkou|chikou|ichimoku/i.test(s.title));
  const inkAfter = await totalInk();
  check(inkAfter > inkBefore, 'C-15 ichimoku adds ink (cloud + lines)', `${inkBefore} → ${inkAfter}`);
  check(ichi.length >= 4, 'C-15 ichimoku draws ≥4 titled line series', ichi.map((s) => s.title).join(' | '));
  await ensureOff('toggle-ichimoku'); await settle(600);
} else check(false, 'C-15 toggle-ichimoku present');
await setControl('indicator-search', '').catch(() => {});

phase = 'C-16';
// ── C-16 ticker / frequency survival ──
await openSection('Trend', 'toggle-auto-trendlines');
await ensureOn('toggle-auto-trendlines'); await ensureOn('toggle-sr-levels'); await settle(1500);
fs = await firstSeries();
const srBefore = srLines(fs).map((s) => s.first.value);
await click('next-ticker'); await settle(3500);
await waitUntil(chartReady, 60000, 'next ticker data');
const t2 = await page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '?');
fs = await firstSeries();
const srAfter = srLines(fs).map((s) => s.first.value);
check(t2 !== cur && srAfter.length >= 1 && JSON.stringify(srAfter) !== JSON.stringify(srBefore), 'C-16 overlays recompute for the next ticker', `${cur}→${t2}: ${srBefore.length}→${srAfter.length} levels`);
if (await has('btn-freq-weekly')) {
  await click('btn-freq-weekly'); await settle(3000); await errStep('C-16 chart weekly');
  fs = await firstSeries();
  const srW = srLines(fs);
  check(srW.length >= 0 && !errs.some((e) => /PAGEERROR/.test(e)), 'C-16 weekly frequency recompute without page errors', `${srW.length} levels`);
  await click('btn-freq-daily'); await settle(2500);
}
await click('prev-ticker'); await settle(3000);

phase = 'C-17';
// ── C-17 clear all ──
await ensureOn('toggle-fib-levels'); await settle(1200);
fs = await firstSeries();
const detectLinesBefore = lines(fs).filter((s) => s.n === 2).length;
if (!(await has('clear-all'))) { await click('section-layout').catch(() => {}); await settle(600); }
if (await has('clear-all')) {
  await click('clear-all'); await settle(2500);
  await waitUntil(chartReady, 60000, 'after clear-all');
  fs = await firstSeries();
  const after = lines(fs).filter((s) => s.n === 2).length;
  check(detectLinesBefore > 0 && after === 0, 'C-17 clear-all removes every detection series', `${detectLinesBefore} → ${after}`);
} else check(false, 'C-17 clear-all present');

phase = 'C-18';
// ── C-18 seeded overlays manager (in-Charts fractal seeding) ──
await page.goto(`${BASE}/?ticker=${TICKER}#/`, { waitUntil: 'networkidle2', timeout: 90000 });
await waitUntil(chartReady, 90000, 'charts data (C-18 reload)');
await settle(1500);
await page.evaluate(() => { for (const k of ['reit-viz-srlevel-seeds-v1', 'reit-viz-srlevel-persistent-v1', 'reit-viz-trendline-seeds-v1', 'reit-viz-trendline-persistent-v1']) localStorage.removeItem(k); });
if (await has('seeded-overlays-manager')) {
  await click('seeded-overlays-manager'); await settle(700);
  await page.waitForSelector(sel('atl-overlay-run'), { timeout: 8000 });
  const setCheckbox = async (t, on) => { const cur = await page.$eval(sel(t), (el) => el.type === 'checkbox' ? el.checked : (el.getAttribute('data-state') === 'checked')); if (cur !== on) await page.click(sel(t)); };
  const setSwitchOff = async (t) => setCheckbox(t, false);
  const storeFor = async (key) => page.evaluate((k) => { try { const s = JSON.parse(localStorage.getItem(k) || '{}'); const ks = Object.keys(s); return { keys: ks, arr: ks.length ? s[ks[0]] : [] }; } catch { return { keys: [], arr: [] }; } }, key);
  await setControl('atl-overlay-n', 5).catch(() => {});
  await setControl('atl-overlay-tf', 'daily').catch(() => {});
  await setSwitchOff('atl-overlay-multi'); await settle(300);
  const linesBeforeSeed = lines(await allSeries()).length;
  await click('atl-overlay-run');
  await waitUntil(async () => (await page.$$('[data-testid^="seeded-overlay-tl-"]')).length > 0, 30000, 'single seeds');
  await settle(1500);
  const tlItems = await page.$$eval('[data-testid^="seeded-overlay-tl-"]', (els) => els.map((e) => e.getAttribute('data-testid')).filter((t) => /^seeded-overlay-tl-\d+$/.test(t)));
  const st1 = await storeFor('reit-viz-trendline-persistent-v1');
  const persisted = st1.arr.map((x) => x.source);
  check(tlItems.length === 2 && persisted.every((s) => s === 'auto-trendline-single') && persisted.length === 2, 'C-18 single mode seeds 2 trendlines tagged auto-trendline-single', `${tlItems.length} items, store keys ${st1.keys.join(',')} (ticker ${cur}), sources ${persisted.join(',')}`);
  const tkNow = await page.$eval(sel('current-ticker'), (el) => el.innerText.trim()).catch(() => '?');
  let as = await allSeries();
  // each seeded trendline = main segment (many points) + dotted future segment
  const seedDelta = lines(as).length - linesBeforeSeed;
  check(seedDelta >= 2, 'C-18 seeded trendlines drawn as series (any chart)', `+${seedDelta} line series, ticker ${tkNow}, charts ${await paneCount()}`);
  await click('seeds-hide-all'); await settle(1500);
  as = await allSeries();
  const hiddenLines = lines(as).length - linesBeforeSeed;
  await click('seeds-show-all'); await settle(1500);
  as = await allSeries();
  const shownLines = lines(as).length - linesBeforeSeed;
  check(hiddenLines < shownLines && hiddenLines <= 0, 'C-18 hide-all removes / show-all restores series', `+${hiddenLines} → +${shownLines}`);
  // multi
  await setCheckbox('atl-overlay-multi', true);
  await setControl('atl-overlay-max-diag', 4).catch(() => {}); await setControl('atl-overlay-max-horz', 3).catch(() => {}); await settle(300);
  await click('atl-overlay-run'); await settle(3000);
  const tlS = await storeFor('reit-viz-trendline-persistent-v1'), srS = await storeFor('reit-viz-srlevel-persistent-v1');
  const multi = { tl: tlS.arr.filter((x) => x.source === 'auto-trendline-multi').length, sr: srS.arr.filter((x) => x.source === 'auto-trendline-multi').length, single: tlS.arr.filter((x) => x.source === 'auto-trendline-single').length };
  // multi = TradingView lines live on the last bar (0 is valid at n=5 when the name has none) + srLevels horizontals
  check(multi.tl + multi.sr >= 1 && multi.tl <= 8 && multi.sr <= 6 && multi.single === 0, 'C-18 multi: ≤4 TradingView lines/side + ≤3 S/R levels/side, single seeds replaced', JSON.stringify(multi));
  await click('atl-overlay-clear'); await settle(1000);
  const cleared = (await storeFor('reit-viz-trendline-persistent-v1')).arr.length + (await storeFor('reit-viz-srlevel-persistent-v1')).arr.length;
  check(cleared === 0, 'C-18 atl-overlay-clear strips auto-trendline-* seeds', `${cleared} left`);
  if (await has('seeds-delete-all')) { await click('seeds-delete-all'); await settle(600); }
} else check(false, 'C-18 seeded-overlays-manager present');

await shot('detect-charts-final');
if (process.env.DIAG) {
  for (const x of cdpExceptions) log(`CDP exception [${x.phase}] ${x.text}` + String.fromCharCode(10) + '  frames: ' + x.frames.join(' < ') + String.fromCharCode(10) + '  async: ' + x.asyncFrames.join(' < '));
  const dump = await page.evaluate(() => window.__diagDump).catch(() => null);
  if (dump) { log('DIAG DUMP (first occurrence):'); log(dump[0].stack); log('ring:' + '\n  ' + dump[0].ring.join('\n  ')); log('inventory:' + '\n  ' + dump[0].inventory.join('\n  ')); }
  else log('DIAG: no Value-is-null error this run');
}
check(errs.length === 0, 'no page/console errors', errs.slice(0, 4).join(' ## '));
if (notes.length) log('notes:', notes.slice(0, 8).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
