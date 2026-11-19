// Pair Rank › Setups › Log browser suite (docs/pair-setups-log.md).
//   BASE=http://localhost:5211 node verify-setups-log.mjs [shotDir]
// Prod-safe: creates only its own logs ("TEST verify-setups-log", and the one the Start button
// makes when no log matches the tab) and deletes them; any other log is left untouched and
// the suite checks the id list is the same before and after.
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5211';
const SHOTS = process.argv[2] || '.';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };
const sel = (t) => `[data-testid="${t}"]`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (m, u, b) => { const r = await fetch(BASE + u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
const waitIdle = async () => { for (let i = 0; i < 300; i++) { const r = await api('GET', '/api/setups-log'); if (!r.state.running) return r; await sleep(2000); } throw new Error('log run never finished'); };

// New York date/time, the NYSE month-ends (same rules as shared/usMarketCalendar, re-derived here)
const ny = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, mins: (Number(p.hour) % 24) * 60 + Number(p.minute) }; };

const before = (await api('GET', '/api/setups-log')).logs.map((l) => l.id);
console.log(`existing logs: ${before.length ? before.join(', ') : 'none'}`);
const made = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', acceptInsecureCerts: true, args: ['--no-sandbox', '--ignore-certificate-errors'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1700, height: 1000 });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*api/prefs*', '*api/kv*', '*api/workspaces*'] });
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|404|blocked/i.test(m.text())) errors.push('console ' + m.text().slice(0, 200)); });

  await page.goto(`${BASE}/#/pair-rank`, { waitUntil: 'networkidle2', timeout: 120000 });
  await page.evaluate(() => { try { localStorage.setItem('reit-viz:pair-rank:setups-v1', JSON.stringify({ view: 'log', h: 21 })); } catch {} });
  await page.reload({ waitUntil: 'networkidle2', timeout: 120000 });
  await page.waitForSelector(sel('prk-tab-setups'), { timeout: 60000 });
  await page.click(sel('prk-tab-setups'));
  await page.waitForSelector(sel('prk-setups-log'), { timeout: 60000 });
  check('Log view opens (saved view = log) before the run finishes', true);
  await page.waitForFunction(() => document.querySelector('[data-testid="prk-setups-log-start"]') || document.querySelector('[data-testid="prk-setups-log-current"]') || document.querySelector('[data-testid="prk-setups-log-unavailable"]'), { timeout: 60000 });
  const unavailable = await page.$eval(sel('prk-setups-log-unavailable'), (e) => e.textContent).catch(() => null);
  check('the server answers /api/setups-log', !unavailable, unavailable ?? '');
  // the view switch carries a Log button once the run is in
  await page.waitForSelector(sel('prk-setups-view-log'), { timeout: 300000 });
  check('Log is in the view switch', true);

  // ── A. the Start button logs the tab's names + settings ──
  const startBtn = await page.$(sel('prk-setups-log-start'));
  if (startBtn) {
    const desc = await page.evaluate(() => document.querySelector('[data-testid="prk-setups-log-start"]').parentElement.parentElement.innerText.replace(/\s+/g, ' '));
    await startBtn.click();
    await page.waitForSelector(sel('prk-setups-log-current'), { timeout: 30000 });
    const id = Number(await page.$eval(sel('prk-setups-log-bar'), (e) => e.getAttribute('data-log-id')));
    if (!before.includes(id)) made.push(id);
    const lg = (await api('GET', '/api/setups-log')).logs.find((l) => l.id === id);
    check('Start creates a server log for the tab\'s names + settings', !!lg && !before.includes(id) && lg.active && lg.startFrom === ny().date, `id ${id} · ${lg?.spec.legs.length} names · ${desc.slice(0, 120)}`);
    const status = await page.$eval(sel('prk-setups-log-status'), (e) => e.innerText);
    const next = await page.$eval(sel('prk-setups-log-next'), (e) => e.textContent);
    const empty = await page.$eval(sel('prk-setups-log-empty'), (e) => e.innerText).catch(() => '');
    check('new log: status, next month-end and an empty-state note', /^\d{4}-\d{2}-\d{2}$/.test(next) && next >= ny().date && /0 logged/.test(status) && empty.includes(next), `${status.replace(/\s+/g, ' ')} · ${empty.slice(0, 90)}`);
    // delete through the UI
    await page.evaluate(() => { window.confirm = () => true; });
    await page.click(sel('prk-setups-log-delete'));
    await page.waitForFunction((id) => !document.querySelector(`[data-testid="prk-setups-log-bar"][data-log-id="${id}"]`), { timeout: 20000 }, id);
    const still = (await api('GET', '/api/setups-log')).logs.some((l) => l.id === id);
    check('Delete (after confirm) removes the log on the server', !still);
    if (!still) made.splice(made.indexOf(id), 1);
  } else {
    check('Start button hidden: the tab\'s setup is already logged', !!(await page.$(sel('prk-setups-log-current'))));
  }

  // ── B. a TEST log with a back-filled month-end, scored in the UI ──
  const legs = ['AMT', 'ARE', 'DLR', 'EQIX', 'ESS', 'MAA', 'O', 'PLD', 'PSA', 'SPG', 'VTR', 'WELL'];
  const c = await api('POST', '/api/setups-log', { name: 'TEST verify-setups-log', spec: { legs, settings: { zMin: 0.5 } } });
  const tid = c.log.id;
  if (!before.includes(tid)) made.push(tid);
  await waitIdle();
  // last month-end before today = the previous month's last trading day in the server's data
  const vnq = (await api('POST', '/api/yahoo-prices/bars', { tickers: ['VNQ'], fields: ['closes'] })).results.VNQ.dates;
  const asOf = vnq.filter((d, i) => i < vnq.length - 1 && vnq[i + 1].slice(0, 7) !== d.slice(0, 7) && d < ny().date.slice(0, 7) + '-01').pop();
  const r = await api('POST', '/api/setups-log/run', { id: tid, asOf });
  const idle = await waitIdle();
  const tl = idle.logs.find((l) => l.id === tid);
  check(`back-fill ${asOf} runs the engine on the server`, r.started && tl.entries.length === 1 && tl.entries[0].manual && /logged .*back-filled/.test(tl.lastStatus), tl.lastStatus);

  await page.reload({ waitUntil: 'networkidle2', timeout: 120000 });
  await page.waitForSelector(sel('prk-tab-setups'), { timeout: 60000 });
  await page.click(sel('prk-tab-setups'));
  await page.waitForSelector(sel('prk-setups-log-bar'), { timeout: 60000 });
  if (await page.$(sel('prk-setups-log-select'))) await page.select(sel('prk-setups-log-select'), String(tid));
  await page.waitForFunction((id) => document.querySelector(`[data-testid="prk-setups-log-bar"][data-log-id="${id}"]`), { timeout: 20000 }, tid);
  await page.waitForSelector(sel(`prk-setups-log-row-${asOf}`), { timeout: 120000 });
  const mismatch = !!(await page.$(sel('prk-setups-log-mismatch')));
  check('a log with other names/settings than the tab says so', mismatch);

  // independent scoring in Node: union axis of the logged legs, entry = first bar after asOf
  const ent = (await api('GET', `/api/setups-log/${tid}/entries`)).entries[0];
  const bars = (await api('POST', '/api/yahoo-prices/bars', { tickers: ent.payload.legs, fields: ['closes', 'adjCloses'] })).results;
  const now = ny();
  for (const k of Object.keys(bars)) { const b = bars[k]; const n = b.dates.length; if (b.dates[n - 1] === now.date && now.mins < 16 * 60 + 30) for (const f of ['dates', 'closes', 'adjCloses']) b[f] = b[f].slice(0, -1); }
  const axis = [...new Set(ent.payload.legs.flatMap((l) => bars[l]?.dates ?? []))].sort();
  const e = axis.findIndex((d) => d > asOf);
  const score = (h) => {
    const x = Math.min(e + h, axis.length - 1);
    const px = (l, d) => { const b = bars[l]; const k = b ? b.dates.indexOf(d) : -1; return k >= 0 && b.closes[k] > 0 && b.adjCloses[k] > 0 ? b.adjCloses[k] : NaN; };
    const ret = (i) => Math.log(px(ent.payload.legs[i], axis[x]) / px(ent.payload.legs[i], axis[e]));
    const P = ent.payload.horizons.find((H) => H.h === h);
    const calls = [];
    for (const [i, j, , z] of P.pairs) if (Math.abs(z) >= ent.payload.zMin) { const y = ret(i) - ret(j); const [lo, sh] = z >= 0 ? [i, j] : [j, i]; calls.push({ key: `${ent.payload.legs[lo]}-${ent.payload.legs[sh]}`, s: Number.isFinite(y) ? (z >= 0 ? y : -y) * 1e4 : null }); }
    const ok = calls.filter((c) => c.s != null);
    return { status: e + h <= axis.length - 1 ? 'closed' : 'open', n: ok.length, mean: ok.reduce((a, c) => a + c.s, 0) / ok.length, calls };
  };
  for (const h of [21, 63]) {
    await page.click(sel(`prk-setups-h-${h}`));
    await sleep(400);
    const row = await page.$eval(sel(`prk-setups-log-row-${asOf}`), (el) => ({ status: el.getAttribute('data-status'), calls: Number(el.getAttribute('data-calls')), spread: el.getAttribute('data-spread'), kind: el.getAttribute('data-kind'), text: el.innerText.replace(/\s+/g, ' ') }));
    const want = score(h);
    const spreadOk = want.n === 0 ? row.spread === '' : Math.abs(Number(row.spread) - want.mean) < 1e-6;
    check(`${h}d row = independent scoring (status, calls, mean spread)`, row.status === want.status && row.calls === want.n && spreadOk && row.kind === 'back-filled', `${row.text} · node: ${want.status} ${want.n} calls ${want.n ? want.mean.toFixed(2) : '—'} bp`);
    const detail = await page.$$eval('[data-testid^="prk-setups-log-call-"]', (els) => els.map((el) => ({ key: el.getAttribute('data-testid').replace('prk-setups-log-call-', ''), s: el.getAttribute('data-spread') })));
    const bad = detail.filter((d) => { const w = want.calls.find((c) => c.key === d.key); return !w || (w.s == null ? d.s !== '' : Math.abs(Number(d.s) - w.s) > 1e-6); });
    check(`${h}d detail: every call's spread = node`, detail.length === Math.min(60, want.calls.length) && !bad.length, `${detail.length} calls shown${bad.length ? ` · ${bad.length} differ: ${bad.slice(0, 3).map((b) => b.key).join(' ')}` : ''}`);
    const rec = await page.$eval(sel('prk-setups-log-record'), (el) => ({ months: Number(el.getAttribute('data-months')), open: Number(el.getAttribute('data-open')), text: el.innerText.replace(/\s+/g, ' ') }));
    check(`${h}d record leaves the back-filled month out`, rec.months === 0 && rec.open === 0, rec.text.slice(0, 140));
  }
  const rank = await page.$$eval('[data-testid^="prk-setups-log-rank-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  check('detail ranking shows the top and bottom names', rank.length >= 5, rank.slice(0, 2).join(' | '));
  await page.screenshot({ path: `${SHOTS}/setups-log.png`, fullPage: false });

  // pause / resume through the UI
  await page.click(sel('prk-setups-log-toggle'));
  await page.waitForFunction(() => document.querySelector('[data-testid="prk-setups-log-active"]')?.getAttribute('data-active') === '0', { timeout: 20000 });
  const paused = (await api('GET', '/api/setups-log')).logs.find((l) => l.id === tid);
  await page.click(sel('prk-setups-log-toggle'));
  await page.waitForFunction(() => document.querySelector('[data-testid="prk-setups-log-active"]')?.getAttribute('data-active') === '1', { timeout: 20000 });
  const resumed = (await api('GET', '/api/setups-log')).logs.find((l) => l.id === tid);
  check('Pause / Resume toggle the log (resume restarts from today)', !paused.active && resumed.active && resumed.startFrom === ny().date && resumed.entries.length === 1);
  check('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
} finally {
  for (const id of made) await api('POST', `/api/setups-log/${id}/delete`).catch(() => {});
  const after = (await api('GET', '/api/setups-log')).logs.map((l) => l.id);
  check('cleanup: the log list is as before', JSON.stringify(after) === JSON.stringify(before), `before [${before}] after [${after}]`);
  await browser.close();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
process.exit(fails ? 1 : 0);
