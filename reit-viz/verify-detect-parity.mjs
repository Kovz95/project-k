// Phase 4 (X-1..X-6) of docs/technical-detection-verify-plan.md — parity hosts.
// Verifies the auto-detection overlays (auto trendlines / S/R / fib / fractal /
// patterns) and per-line MA frequency on every non-Charts host, and produces
// the D4 decision table (band-renderer hosts: toggle shown? draws?).
// Read-only: prefs/kv/workspace/custom-chart requests are blocked at the
// NETWORK level (no setRequestInterception — several hosts spawn workers).
//   QOL_BASE=http://localhost:5199 node verify-detect-parity.mjs   (default)
//   QOL_BASE=https://45.63.20.126  node verify-detect-parity.mjs   (prod)
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QOL_BASE || 'http://localhost:5199';
const SHOT = process.env.QOL_SHOT || '';

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const log = (...a) => console.log('[detect-parity]', ...a);
const settle = (ms = 1300) => new Promise((r) => setTimeout(r, ms));
let PASS = true, nPass = 0, nFail = 0;
const check = (cond, msg, extra = '') => { if (cond) nPass++; else { nFail++; PASS = false; } log((cond ? 'PASS' : 'FAIL') + ': ' + msg + (extra ? '  — ' + extra : '')); };
const sel = (t) => `[data-testid="${t}"]`;
const errs = []; let phase = 'boot';
const d4 = []; // rows: { host, toggle, shown, draws }

async function newPage() {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  page.on('pageerror', (e) => errs.push(`[${phase}] PAGEERROR: ` + String(e.stack || e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::|Failed to load resource/.test(m.text())) errs.push(`[${phase}] CONSOLE: ` + m.text().slice(0, 300)); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*', '*api/custom-charts*', '*api/classification-overrides*'] });
  return page;
}
const H = (page) => ({
  has: async (t) => (await page.$(sel(t))) != null,
  click: async (t, ms = 20000) => { await page.waitForSelector(sel(t), { timeout: ms }); await page.click(sel(t)); },
  setControl: async (t, v) => page.$eval(sel(t), (el, v) => {
    const input = el.tagName === 'INPUT' || el.tagName === 'SELECT' ? el : el.querySelector('input,select');
    const proto = input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  }, v),
  state: async (t) => { try { return await page.$eval(sel(t), (el) => el.getAttribute('data-state') || el.getAttribute('aria-checked')); } catch { return null; } },
  waitUntil: async (fn, ms = 60000, label = 'condition') => { const s = Date.now(); while (Date.now() - s < ms) { if (await fn()) return true; await settle(400); } throw new Error('timeout waiting for ' + label); },
  openSection: async (title, probeTid) => {
    if (probeTid && (await page.$(sel(probeTid)))) return;
    const hs = await page.$$(`xpath/.//span[normalize-space(text())="${title}"]`);
    if (hs.length) { await hs[0].click(); await settle(600); }
  },
  // series of every chart in a window hook (Map → values, Set → items)
  series: async (hook) => page.evaluate((hk) => {
    const out = []; const h = window[hk]; if (!h) return out;
    const charts = typeof h.values === 'function' ? [...h.values()] : Array.isArray(h) ? h : [];
    for (const chart of charts) { try { for (const pane of chart.panes()) for (const s of pane.getSeries()) { let o; try { o = s.options(); } catch { continue; } let n = 0, first = null, last = null; try { const d = s.data(); n = d.length; first = d[0]; last = d[d.length - 1]; } catch {} out.push({ type: (s.seriesType && s.seriesType()) || '', title: o.title || s.__labelsOffTitle || '', color: o.color || '', lineStyle: o.lineStyle, lineWidth: o.lineWidth, pointMarkersVisible: o.pointMarkersVisible, n, first, last }); } } catch {} }
    return out;
  }, hook),
  hookReady: (hook, minPts = 50) => page.evaluate(([hk, mp]) => {
    const h = window[hk]; if (!h) return false;
    const charts = typeof h.values === 'function' ? [...h.values()] : [];
    for (const c of charts) { try { for (const p of c.panes()) for (const s of p.getSeries()) { if (s.data().length > mp) return true; } } catch {} }
    return false;
  }, [hook, minPts]),
  // signature of every canvas on the page: [nonTransparentPixels, rgbSum]
  sig: async (rootSel = 'body') => page.evaluate((rs) => {
    const root = document.querySelector(rs) || document.body; let n = 0, sum = 0;
    for (const c of root.querySelectorAll('canvas')) { try { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); for (let i = 0; i < data.length; i += 4) { if (data[i + 3] > 12) { n++; sum = (sum + data[i] + data[i + 1] + data[i + 2]) % 1000000007; } } } catch {} }
    return `${n}:${sum}`;
  }, rootSel),
  shot: async (name) => { if (SHOT) { try { await page.screenshot({ path: `${SHOT}/${name}.png` }); } catch {} } },
});
const lines = (fs) => fs.filter((s) => s.type === 'Line');
// S/R levels: dashed horizontal 2-point lines. ChartPane hosts (Correlation, Wall
// tiles) colour them by side since keyTechnicals (347074f) — support #26a69a /
// resistance #ef5350, #60a5fa when unsided (Pairs/PairDetailCharts) — the same
// palette as auto trendlines, so match on shape (flat + dashed), not colour alone.
const SR_COLORS = new Set(['#26a69a', '#ef5350', '#60a5fa']);
const srLines = (fs) => lines(fs).filter((s) => SR_COLORS.has(s.color) && s.n === 2 && s.lineStyle === 2 && s.first && s.last && Math.abs(s.first.value - s.last.value) < 1e-9);
const TREND = ['toggle-fractal-lines', 'toggle-auto-trendlines', 'toggle-sr-levels', 'toggle-fib-levels'];
async function ensure(page, h, t, on) { const st = await h.state(t); const isOn = st === 'checked' || st === 'true'; if (isOn !== on) { await page.click(sel(t)); await settle(900); } }
async function withTimeout(p, ms, label) { let to; const t = new Promise((_, rej) => { to = setTimeout(() => rej(new Error(`timeout: ${label}`)), ms); }); try { return await Promise.race([p, t]); } finally { clearTimeout(to); } }

// ═══════════════════════ X-1 Pairs ratio chart ═══════════════════════
async function x1() {
  phase = 'X-1'; const page = await newPage(); const h = H(page);
  try {
    await page.goto(`${BASE}/#/pairs`, { waitUntil: 'networkidle2', timeout: 90000 });
    await page.evaluate(() => { try { localStorage.clear(); } catch {} });
    await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
    await h.waitUntil(() => h.hookReady('__pairsCharts'), 120000, 'pairs chart');
    await settle(1500);
    await page.evaluate(() => { window.__patEvents = 0; window.addEventListener('reit-viz:patterns-detected', () => window.__patEvents++); });
    if (await h.has('pairs-indicators-toggle')) await h.click('pairs-indicators-toggle');
    await settle(1200);
    for (const t of TREND) { await h.openSection('Trend', t); if (await h.has(t)) await ensure(page, h, t, false); }
    const base = lines(await h.series('__pairsCharts')).filter((s) => s.n === 2).length;
    await ensure(page, h, 'toggle-auto-trendlines', true); await settle(1500);
    let fs = await h.series('__pairsCharts');
    const atl = lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2);
    check(atl.length >= 1 && atl.length <= 6, 'X-1 Pairs auto trendlines: 1..6 two-point #ef5350/#26a69a series', `${atl.length} (baseline 2-pt lines ${base})`);
    await ensure(page, h, 'toggle-auto-trendlines', false);
    await ensure(page, h, 'toggle-sr-levels', true); await settle(1500);
    fs = await h.series('__pairsCharts');
    const sr = srLines(fs);
    check(sr.length >= 1 && sr.length <= 6 && sr.every((s) => s.lineStyle === 2), 'X-1 Pairs S/R: 1..6 dashed horizontal series', `${sr.length}`);
    await ensure(page, h, 'toggle-sr-levels', false);
    await ensure(page, h, 'toggle-fib-levels', true); await settle(1500);
    fs = await h.series('__pairsCharts');
    const fib = lines(fs).filter((s) => s.n === 2 && s.lineStyle === 1 && s.first && s.last && Math.abs(s.first.value - s.last.value) < 1e-9);
    const purple = fib.filter((s) => /^#(c084fc|a855f7|7c3aed)$/i.test(s.color));
    check(fib.length === 10 && purple.length === 3, 'X-1 Pairs fib: 10 dotted levels incl. 3 purple extensions', `${fib.length}/${purple.length}`);
    await ensure(page, h, 'toggle-fib-levels', false);
    // fractal lines
    await ensure(page, h, 'toggle-fractal-lines', true); await settle(1500);
    fs = await h.series('__pairsCharts');
    const fr = lines(fs).filter((s) => /^Fractal (R|S)/.test(s.title));
    check(fr.length === 2, 'X-1 Pairs fractal R + S series', fr.map((s) => s.title).join(' | ') || 'none');
    await ensure(page, h, 'toggle-fractal-lines', false);
    // patterns
    await h.openSection('Pattern Recognition', 'patterns-master-switch');
    if (await h.has('patterns-master-switch')) {
      await ensure(page, h, 'patterns-master-switch', true); await settle(800);
      if (await h.has('patterns-rescan-btn')) { await h.click('patterns-rescan-btn'); await settle(2500); }
      const countTxt = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => '');
      const count = parseInt((countTxt.match(/\d+/) || ['0'])[0], 10);
      fs = await h.series('__pairsCharts');
      const polys = lines(fs).filter((s) => s.pointMarkersVisible && /^#(26a69a|ef5350|3b82f6)$/i.test(s.color));
      const ev = await page.evaluate(() => window.__patEvents);
      check(count > 0 && polys.length > 0, 'X-1 Pairs patterns detected + polylines drawn', `"${countTxt}", ${polys.length} polylines`);
      check(ev > 0, 'X-1 Pairs fires reit-viz:patterns-detected', `${ev} events`);
      await ensure(page, h, 'patterns-master-switch', false);
    } else check(false, 'X-1 Pairs panel exposes Pattern Recognition');
    // X-6 Pairs: SMA 200 D + W
    await h.openSection('Moving Averages', 'toggle-sma');
    await ensure(page, h, 'toggle-sma', true); await settle(600);
    await h.setControl('ma-period-sma-0', 200); await settle(500);
    await h.click('ma-add-sma'); await page.waitForSelector(sel('ma-period-sma-1'), { timeout: 8000 });
    await h.setControl('ma-period-sma-1', 200); await h.setControl('ma-freq-sma-1', 'weekly'); await settle(1800);
    fs = await h.series('__pairsCharts');
    const d200 = lines(fs).find((s) => /^SMA 200$/.test(s.title) && s.n > 50), w200 = lines(fs).find((s) => /^SMA 200W$/.test(s.title) && s.n > 50);
    check(!!d200 && !!w200, 'X-6 Pairs: SMA 200 and SMA 200W coexist', lines(fs).filter((s) => /^SMA/.test(s.title)).map((s) => `${s.title}(${s.n})`).join(' | '));
    await h.shot('parity-x1-pairs');
  } catch (e) { check(false, 'X-1 Pairs drive completed', String(e).slice(0, 200)); await h.shot('parity-x1-fail'); }
  await settle(1500); await page.close();
}

// ═══════════════════════ X-2 Correlation LWC grid ═══════════════════════
async function x2() {
  phase = 'X-2'; const page = await newPage(); const h = H(page);
  try {
    await page.goto(`${BASE}/#/correlation`, { waitUntil: 'networkidle2', timeout: 90000 });
    await page.evaluate(() => { try { localStorage.clear(); } catch {} });
    await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
    await settle(9000); // hydration gate
    await h.waitUntil(() => h.hookReady('__corrCharts'), 90000, 'correlation charts');
    await h.click('corr-toggle-indicators'); await settle(1500);
    for (const t of TREND) { await h.openSection('Trend', t); if (await h.has(t)) await ensure(page, h, t, false); }
    await ensure(page, h, 'toggle-sr-levels', true); await settle(1800);
    let fs = await h.series('__corrCharts');
    const sr = srLines(fs);
    check(sr.length >= 1, 'X-2 Correlation ChartPane draws S/R levels', `${sr.length} across ${await page.evaluate(() => window.__corrCharts?.size)} charts`);
    await ensure(page, h, 'toggle-sr-levels', false);
    await ensure(page, h, 'toggle-auto-trendlines', true); await settle(1800);
    fs = await h.series('__corrCharts');
    const atl = lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2);
    check(atl.length >= 1, 'X-2 Correlation ChartPane draws auto trendlines', `${atl.length}`);
    await ensure(page, h, 'toggle-auto-trendlines', false);
    await h.openSection('Pattern Recognition', 'patterns-master-switch');
    if (await h.has('patterns-master-switch')) {
      await ensure(page, h, 'patterns-master-switch', true); await settle(800);
      if (await h.has('patterns-rescan-btn')) { await h.click('patterns-rescan-btn'); await settle(2500); }
      const countTxt = await page.$eval(sel('patterns-detected-count'), (el) => el.innerText).catch(() => '');
      const saved = await page.evaluate(() => localStorage.getItem('reit-viz.patterns.v1') || '');
      let keys = []; try { keys = Object.keys(JSON.parse(saved)); } catch {}
      check(/\d+/.test(countTxt), 'X-2 Correlation pattern scan reports a count', `"${countTxt}"`);
      check(keys.length > 0 && keys.every((k) => k.startsWith('corr:')), 'X-2 pattern settings stored under corr: keys only (no leak into Charts keys)', keys.join(','));
      await ensure(page, h, 'patterns-master-switch', false);
    } else check(false, 'X-2 Correlation panel exposes Pattern Recognition');
    await h.shot('parity-x2-corr');
  } catch (e) { check(false, 'X-2 Correlation drive completed', String(e).slice(0, 200)); await h.shot('parity-x2-fail'); }
  await settle(1500); await page.close();
}

// ═══════════════════════ X-3 Chart Wall tile ═══════════════════════
async function x3() {
  phase = 'X-3'; const page = await newPage(); const h = H(page);
  try {
    await page.goto(`${BASE}/#/wall/coverage/0`, { waitUntil: 'networkidle2', timeout: 90000 });
    await page.evaluate(() => { try { localStorage.clear(); } catch {} });
    await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
    await h.waitUntil(() => h.hookReady('__wallCharts'), 120000, 'wall tiles');
    await settle(2000);
    const tiles = await page.evaluate(() => window.__wallCharts?.size ?? 0);
    await h.click('wall-indicators-btn'); await settle(1200);
    await h.openSection('Moving Averages', 'toggle-sma');
    await ensure(page, h, 'toggle-sma', true); await settle(600);
    await h.setControl('ma-period-sma-0', 50); await settle(400);
    await h.click('ma-add-sma'); await page.waitForSelector(sel('ma-period-sma-1'), { timeout: 8000 });
    await h.setControl('ma-period-sma-1', 200); await settle(2000);
    let fs = await h.series('__wallCharts');
    const sma50 = lines(fs).filter((s) => /^SMA 50/.test(s.title) && s.n > 50).length, sma200 = lines(fs).filter((s) => /^SMA 200/.test(s.title) && s.n > 50).length;
    check(sma50 >= 1 && sma200 >= 1, 'X-3 wall tile draws SMA 50 + SMA 200', `${sma50}/${sma200} lines over ${tiles} tiles`);
    for (const t of TREND) await h.openSection('Trend', t);
    await ensure(page, h, 'toggle-sr-levels', true); await settle(2000);
    fs = await h.series('__wallCharts');
    const sr = srLines(fs);
    check(sr.length >= 1, 'X-3 wall tile draws S/R levels (metric tile → close-only detector)', `${sr.length} level series over ${tiles} tiles`);
    await ensure(page, h, 'toggle-sr-levels', false);
    await ensure(page, h, 'toggle-auto-trendlines', true); await settle(2000);
    fs = await h.series('__wallCharts');
    const atl = lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2);
    check(atl.length >= 1, 'X-3 wall tile draws auto trendlines', `${atl.length}`);
    await h.shot('parity-x3-wall');
  } catch (e) { check(false, 'X-3 Wall drive completed', String(e).slice(0, 200)); await h.shot('parity-x3-fail'); }
  await settle(1500); await page.close();
}

// ═══════════════════════ X-4 PairDetailCharts (/pair-ratios) ═══════════════════════
async function x4() {
  phase = 'X-4'; const page = await newPage(); const h = H(page);
  try {
    await page.goto(`${BASE}/#/pair-ratios`, { waitUntil: 'networkidle2', timeout: 90000 });
    await page.evaluate(() => { try { localStorage.clear(); } catch {} });
    await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
    await h.waitUntil(() => h.has('pair-detail-btn-0'), 120000, 'pair table');
    await settle(800);
    await h.click('pair-detail-btn-0');
    await h.waitUntil(() => h.hookReady('__pairRatioCharts'), 120000, 'pair ratio charts');
    await settle(1500);
    await h.click('pair-ratios-indicators-toggle'); await settle(1200);
    for (const t of TREND) { await h.openSection('Trend', t); if (await h.has(t)) await ensure(page, h, t, false); }
    await ensure(page, h, 'toggle-sr-levels', true); await settle(1800);
    let fs = await h.series('__pairRatioCharts');
    const sr = srLines(fs);
    check(sr.length >= 1, 'X-4 PairDetailCharts draws S/R levels', `${sr.length}`);
    await ensure(page, h, 'toggle-sr-levels', false);
    await ensure(page, h, 'toggle-auto-trendlines', true); await settle(1800);
    fs = await h.series('__pairRatioCharts');
    const atl = lines(fs).filter((s) => (s.color === '#ef5350' || s.color === '#26a69a') && s.n === 2);
    check(atl.length >= 1, 'X-4 PairDetailCharts draws auto trendlines', `${atl.length}`);
    await ensure(page, h, 'toggle-auto-trendlines', false);
    await ensure(page, h, 'toggle-fib-levels', true); await settle(1800);
    fs = await h.series('__pairRatioCharts');
    const fib = lines(fs).filter((s) => s.n === 2 && s.lineStyle === 1 && s.first && s.last && Math.abs(s.first.value - s.last.value) < 1e-9);
    check(fib.length >= 10, 'X-4 PairDetailCharts draws the fib ladder', `${fib.length}`);
    await ensure(page, h, 'toggle-fib-levels', false);
    await h.shot('parity-x4-pairratios');
  } catch (e) { check(false, 'X-4 PairDetailCharts drive completed', String(e).slice(0, 200)); await h.shot('parity-x4-fail'); }
  await settle(1500); await page.close();
}

// ═══════════════════════ X-5 band-renderer hosts (D4 decision table) ═══════════════════════
const HOSTS = [
  { host: 'Macro', url: '/#/macro', panel: 'toggle-indicators', root: '[data-testid="macro-page"]', prep: async (page, h) => { await settle(3000); const qv = await page.$$('xpath/.//*[text()="Yield Curve"]'); if (qv.length) await qv[0].click(); await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('[data-testid="macro-page"] canvas').length > 0), 90000, 'macro chart'); await settle(3000); } },
  { host: 'MacroRegime', url: '/#/regime', panel: 'regime-indicators-toggle', root: 'body', prep: async (page, h) => { await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('canvas').length > 0), 90000, 'regime chart'); await settle(3000); } },
  { host: 'PremiumDiscount', url: '/#/premium-discount', panel: 'pd-indicators-toggle', root: 'body', prep: async (page, h) => { await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('canvas').length > 0), 90000, 'pd chart'); await settle(3000); } },
  { host: 'RatesForward', url: '/#/rates-forward', panel: 'rates-indicators-toggle', root: '[data-testid="rates-forward-page"]', prep: async (page, h) => { await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('canvas').length > 0), 90000, 'rates chart'); await settle(3000); } },
  { host: 'Attribution', url: '/#/attribution', panel: 'attr-indicators-toggle', root: 'body', prep: async (page, h) => { await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('canvas').length > 0), 90000, 'attribution chart'); await settle(3000); } },
  { host: 'PD-subplots (Charts)', url: '/?ticker=UDR#/', panel: 'pd-subplots-indicators-toggle', root: 'body', prep: async (page, h) => { await h.waitUntil(() => h.hookReady('__chartsPanes'), 90000, 'charts'); await h.click('toggle-pd-ratio'); await h.waitUntil(() => h.has('pd-subplots-indicators-toggle'), 60000, 'pd subplots panel toggle'); await settle(3000); } },
  { host: 'Levels', url: '/#/levels', panel: 'levels-indicators-toggle', root: 'body', prep: async (page, h) => { await settle(2000); if (await h.has('cs-source-single')) await h.click('cs-source-single'); if (await h.has('cs-single-ticker')) { await h.setControl('cs-single-ticker', 'UDR'); await settle(500); } await h.click('cs-run'); await h.waitUntil(() => h.has('lt-combined-chart'), 120000, 'levels chart'); await settle(3000); } },
];
async function x5() {
  for (const def of HOSTS) {
    phase = `X-5 ${def.host}`; const page = await newPage(); const h = H(page);
    try {
      await withTimeout((async () => {
        await page.goto(`${BASE}${def.url}`, { waitUntil: 'networkidle2', timeout: 90000 });
        await def.prep(page, h);
        if (!(await h.has(def.panel))) throw new Error(`panel toggle ${def.panel} missing`);
        await h.click(def.panel); await settle(1500);
        for (const t of TREND) {
          await h.openSection('Trend', t);
          const shown = await h.has(t);
          let draws = null;
          let note = '';
          if (shown) {
            await ensure(page, h, t, false); await settle(800);
            const s0 = await h.sig(def.root); await settle(1500); const s0b = await h.sig(def.root);
            const c0 = await page.evaluate((rs) => (document.querySelector(rs) || document.body).querySelectorAll('canvas').length, def.root);
            await ensure(page, h, t, true); await settle(2200);
            const s1 = await h.sig(def.root);
            const c1 = await page.evaluate((rs) => (document.querySelector(rs) || document.body).querySelectorAll('canvas').length, def.root);
            if (t === 'toggle-fractal-lines') await h.shot(`parity-x5-${def.host.replace(/[^a-z]/gi, '')}-fractal-on`);
            await ensure(page, h, t, false); await settle(1500);
            const s2 = await h.sig(def.root);
            // Compare lit-pixel counts with tolerance: "draws" when ON adds ink
            // that OFF removes again (rgb sums drift by anti-aliasing/crosshair
            // and a panel open can shift the layout by ~1%).
            const n0 = +s0.split(':')[0], n1 = +s1.split(':')[0], n2 = +s2.split(':')[0];
            const tol = Math.max(200, n0 * 0.01);
            if (n1 - Math.max(n0, n2) > tol && Math.abs(n2 - n0) <= tol * 2) draws = true;
            else if (Math.abs(n1 - n0) <= tol && Math.abs(n2 - n0) <= tol) draws = false;
            else draws = null;
            note = `canvases ${c0}→${c1}${s0 === s0b ? '' : ' (baseline drifted)'} s0=${s0} s1=${s1} s2=${s2}`;
          }
          d4.push({ host: def.host, toggle: t.replace('toggle-', ''), shown, draws, note });
        }
        await h.shot(`parity-x5-${def.host.replace(/[^a-z]/gi, '')}`);
      })(), 200000, def.host);
    } catch (e) { d4.push({ host: def.host, toggle: '(drive)', shown: null, draws: null, err: String(e).slice(0, 160) }); await h.shot(`parity-x5-${def.host.replace(/[^a-z]/gi, '')}-fail`); }
    await settle(1200); await page.close();
  }
  const rows = d4.filter((r) => r.shown !== null);
  check(rows.length > 0, 'X-5 D4 table collected for band-renderer hosts', `${rows.length} rows`);
}

// ═══════════════════════ X-6 Macro: SMA 200 D + W ═══════════════════════
async function x6() {
  phase = 'X-6'; const page = await newPage(); const h = H(page);
  try {
    await page.goto(`${BASE}/#/macro`, { waitUntil: 'networkidle2', timeout: 90000 });
    await settle(3000);
    const qv = await page.$$('xpath/.//*[text()="Yield Curve"]'); if (qv.length) await qv[0].click();
    await h.waitUntil(() => page.evaluate(() => document.querySelectorAll('[data-testid="macro-page"] canvas').length > 0), 90000, 'macro chart');
    await settle(3000);
    await h.click('toggle-indicators'); await settle(1500);
    await h.openSection('Moving Averages', 'toggle-sma');
    await ensure(page, h, 'toggle-sma', false);
    const s0 = await h.sig('[data-testid="macro-page"]');
    await ensure(page, h, 'toggle-sma', true); await settle(800);
    await h.setControl('ma-period-sma-0', 200); await settle(2000);
    const s1 = await h.sig('[data-testid="macro-page"]');
    await h.click('ma-add-sma'); await page.waitForSelector(sel('ma-period-sma-1'), { timeout: 8000 });
    await h.setControl('ma-period-sma-1', 200); await settle(600);
    const s1b = await h.sig('[data-testid="macro-page"]');
    await h.setControl('ma-freq-sma-1', 'weekly'); await settle(2200);
    const s2 = await h.sig('[data-testid="macro-page"]');
    check(s1 !== s0, 'X-6 Macro: SMA 200 draws on the band renderer', `${s0} → ${s1}`);
    check(s2 !== s1b, 'X-6 Macro: second SMA 200 line at weekly frequency draws a distinct line', `${s1b} → ${s2}`);
    const freqVal = await page.$eval(sel('ma-freq-sma-1'), (el) => (el.tagName === 'SELECT' ? el : el.querySelector('select')).value).catch(() => null);
    check(freqVal === 'weekly', 'X-6 Macro: second line frequency control holds "weekly" (title "SMA 200W" is canvas-only on the band renderer)', String(freqVal));
    await h.shot('parity-x6-macro');
  } catch (e) { check(false, 'X-6 Macro drive completed', String(e).slice(0, 200)); await h.shot('parity-x6-fail'); }
  await settle(1500); await page.close();
}

await x1(); await x2(); await x3(); await x4(); await x5(); await x6();

log('D4 table (host × toggle → shown / draws):');
for (const r of d4) log(`  ${r.host.padEnd(22)} ${String(r.toggle).padEnd(16)} shown=${r.shown} draws=${r.draws}${r.note ? '  ' + r.note : ''}${r.err ? '  err=' + r.err : ''}`);
check(errs.length === 0, 'no page/console errors', errs.slice(0, 4).join(' ## '));
log(`${nPass} passed, ${nFail} failed — ${PASS ? 'PASS' : 'FAIL'}`);
await settle(1500);
await browser.close();
process.exit(PASS ? 0 : 1);
