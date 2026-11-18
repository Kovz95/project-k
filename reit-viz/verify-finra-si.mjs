// FINRA short interest end-to-end (docs/finra-short-interest-plan.md F4.5).
// BASE = the client (verify Vite or prod); API defaults to BASE.
//   node verify-finra-si.mjs            (BASE=http://localhost:5212)
// Checks: status endpoint, series in the ticker catalog, Short Interest tab
// FINRA source (columns, values, CSV, Charts hand-off, backtest, saved state,
// switch back), Series Health row, and alerts under both sources.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5212';
const API = process.env.API || BASE;
const TICKER = process.env.TICKER || 'O';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };
const api = async (p, body) => {
  const r = await fetch(API + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
};

// ── API ──
const st = await api('/api/finra-si');
check('status: reports present', st.covered > 0 && /^\d{4}-\d{2}-\d{2}$/.test(st.latestSettlement), `${st.covered}/${st.names} · ${st.latestSettlement}`);
const mode = (await api('/api/data-mode')).active;
check(`status: ${mode} projected`, (st.projection?.[mode]?.tickers ?? 0) > 0, JSON.stringify(st.projection));
const tickers = await api('/api/tickers');
const meta = tickers.find((t) => t.ticker === TICKER);
const finraMetrics = (meta?.metrics ?? []).filter((m) => /FINRA/.test(m));
check(`${TICKER} lists FINRA series`, finraMetrics.includes('Shares Short (FINRA)') && finraMetrics.includes('Days to Cover (FINRA)'), finraMetrics.join(', '));
const hasPct = finraMetrics.includes('Short Interest% (FINRA)');
check(`${TICKER} lists % + Δ series`, hasPct && finraMetrics.includes('SI Δ Last Report (FINRA)'), hasPct ? '' : 'no market caps cached for it');
const sh = await api('/api/source-health');
check('source-health carries FINRA', !!sh.finraShortInterest && sh.finraShortInterest.covered === st.covered);

// ── Browser ──
const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'finra-csv-'));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1700, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
const sel = (t) => `[data-testid="${t}"]`;
const bodyText = () => page.evaluate(() => document.body.innerText);
const waitText = async (re, ms = 120000) => { await page.waitForFunction((s) => new RegExp(s).test(document.body.innerText), { timeout: ms }, re.source); };

await page.goto(`${BASE}/#/short-interest`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });
await page.waitForSelector(sel('si-source-finra'), { timeout: 90000 });
await page.click(sel('si-view-table'));
check('switch defaults to Workbook', await page.$eval(sel('si-source-workbook'), (e) => e.className.includes('bg-background')));
check('Workbook: no FINRA columns', !(await page.$(`th[data-col="dtc"]`)));

await page.click(sel('si-source-finra'));
await page.waitForSelector(`th[data-col="dtc"]`, { timeout: 30000 });
await page.waitForSelector(sel(`si-dtc-${TICKER}`), { timeout: 120000 });
await page.waitForFunction((t) => /\d/.test(document.querySelector(`[data-testid="si-dtc-${t}"]`)?.textContent ?? ''), { timeout: 120000 }, TICKER);
const dtcCells = await page.$$eval('[data-testid^="si-dtc-"]', (els) => els.map((e) => e.textContent.trim()));
const filled = dtcCells.filter((t) => /\d/.test(t)).length;
check('FINRA: days-to-cover filled', filled >= Math.min(20, st.covered), `${filled}/${dtcCells.length}`);
check('FINRA: headers', await page.$(`th[data-col="sharesShort"]`) !== null && /Days to cover/.test(await bodyText()));
check('FINRA: empty notice hidden', !(await page.$(sel('si-finra-empty'))));
// history columns (sparkline / %ile / z) fill for the % series
if (hasPct) {
  // the history query lands ~10 s after the switch (same as the workbook source);
  // wait for the %ile cell (the trend icon is also an svg polyline, so don't wait on that)
  await page.waitForFunction((t) => /\d+\.\d{2}% \d{1,3} [+-]\d/.test(document.querySelector(`[data-testid="si-row-${t}"]`)?.innerText.replace(/\s+/g, ' ') ?? ''), { timeout: 120000 }, TICKER).catch(() => {});
  check(`FINRA: ${TICKER} sparkline`, (await page.$$(`${sel(`si-row-${TICKER}`)} svg[preserveAspectRatio="none"] polyline`)).length === 1);
}
const row = await page.$eval(sel(`si-row-${TICKER}`), (e) => e.innerText.replace(/\s+/g, ' '));
check(`FINRA: ${TICKER} row has SI % + shares`, (!hasPct || /\d+\.\d{2}%/.test(row)) && /\d{1,3}(,\d{3}){2,}/.test(row), row);
// "4.81% 95 +2.0 …": %ile then signed z right after the SI %
if (hasPct) check(`FINRA: ${TICKER} %ile + z filled`, /\d+\.\d{2}% \d{1,3} [+-]\d+\.\d/.test(row), row);

// CSV
await page.click('button:has(svg.lucide-download)').catch(async () => {
  const btns = await page.$$('button');
  for (const b of btns) if ((await b.evaluate((e) => e.textContent.trim())) === 'CSV') { await b.click(); break; }
});
await new Promise((r) => setTimeout(r, 2500));
const csvFile = fs.readdirSync(dl).find((f) => f.endsWith('.csv'));
const csv = csvFile ? fs.readFileSync(path.join(dl, csvFile), 'utf8') : '';
check('CSV: FINRA filename + columns', !!csvFile && /finra/.test(csvFile) && /Days to cover,Shares short$/m.test(csv.split('\n')[0]), `${csvFile} · ${csv.split('\n')[0]}`);
const csvRow = csv.split('\n').find((l) => l.startsWith(TICKER + ','));
check(`CSV: ${TICKER} row ends with DTC + shares`, !!csvRow && /,\d+\.\d{2},\d+$/.test(csvRow), csvRow);

// Top Movers under FINRA
await page.click(sel('si-view-movers'));
await new Promise((r) => setTimeout(r, 1500));
const movers = await page.$$(`[data-testid^="si-mover-"]`);
check('FINRA: Top Movers render', !hasPct || movers.length > 0, `${movers.length} rows`);
await page.click(sel('si-view-table'));

// Backtest modal
await page.waitForSelector(sel(`si-bt-open-${TICKER}`));
await page.click(sel(`si-bt-open-${TICKER}`));
await waitText(/Short Interest Verdict Backtest — \S+ · FINRA/, 20000).then(() => check('backtest: FINRA title', true)).catch(() => check('backtest: FINRA title', false));
await new Promise((r) => setTimeout(r, 4000));
const bt = await bodyText();
check('backtest: ran on FINRA series', hasPct ? /SI \d+\.\d{2}% · \d+th %ile/.test(bt) : true, (bt.match(/SI \d+\.\d{2}%[^\n]{0,60}/) || [''])[0]);
await page.keyboard.press('Escape');
await new Promise((r) => setTimeout(r, 500));

// Saved state (session page state, saved on in-app navigation): away and back keeps FINRA
await page.evaluate(() => { location.hash = '#/ratings'; });
await new Promise((r) => setTimeout(r, 2500));
await page.evaluate(() => { location.hash = '#/short-interest'; });
await page.waitForSelector(sel('si-source-finra'));
await new Promise((r) => setTimeout(r, 2000));
check('navigate away + back keeps FINRA source', await page.$eval(sel('si-source-finra'), (e) => e.className.includes('bg-background')));

// Row click → Charts with the FINRA series
await page.waitForSelector(sel(`si-row-${TICKER}`), { timeout: 120000 });
await page.click(sel(`si-row-${TICKER}`));
await waitText(/Short Interest% \(FINRA\)|Short Interest \(FINRA\)/, 60000).then(() => check('row click → Charts shows FINRA series', true)).catch(async () => check('row click → Charts shows FINRA series', false, (await page.evaluate(() => location.hash))));

// Back to Workbook: columns gone
await page.goto(`${BASE}/#/short-interest`, { waitUntil: 'networkidle2' });
await page.waitForSelector(sel('si-source-workbook'));
await page.click(sel('si-source-workbook'));
await new Promise((r) => setTimeout(r, 1500));
check('switch back: FINRA columns gone', !(await page.$(`th[data-col="dtc"]`)));

// Series Health row
await page.goto(`${BASE}/#/`, { waitUntil: 'networkidle2' });
const shText = await page.evaluate(async () => (await (await fetch('/api/source-health')).json()).finraShortInterest?.latestSettlement);
check('Series Health data reachable from the client', !!shText, shText);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();

// ── Alerts: FINRA + workbook through the nightly adapter ──
if (process.env.SKIP_ALERTS !== '1') {
  const names = tickers.filter((t) => !/-[A-Z]{2,}$/.test(t.ticker)).map((t) => t.ticker);
  const mk = (source) => api('/api/alerts', {
    name: `verify-finra-si ${source}`, screenId: 'short-interest', route: '/short-interest', mode: 'every',
    spec: { tickers: names, colFilters: source === 'finra' ? { dtc: '>=0' } : { siPct: '>=0' }, ...(source === 'finra' ? { source } : {}) },
  });
  const a1 = (await mk('finra')).alert, a2 = (await mk('workbook')).alert;
  try {
    const run = await api('/api/alerts/run', { ids: [a1.id, a2.id] });
    check('alerts: run started', run.started === true, run.message ?? '');
    for (let i = 0; i < 180; i++) { await new Promise((r) => setTimeout(r, 2000)); if (!(await api('/api/alerts')).run?.running) break; }
    const hits = async (id) => (await api(`/api/alerts/hits?alertId=${id}&limit=2000`)).hits ?? [];
    const h1 = await hits(a1.id), h2 = await hits(a2.id);
    const runs1 = (await api(`/api/alerts/runs/${a1.id}`)).runs ?? [];
    check('alert FINRA: hits with FINRA label + DTC', h1.length > 0 && h1.every((h) => /^SI \(FINRA\)/.test(h.label)) && /days to cover/.test(h1[0].detail ?? ''), `${h1.length} hits · ${h1[0]?.label ?? JSON.stringify(runs1[0] ?? {}).slice(0, 200)}`);
    check('alert workbook: unchanged label', h2.length > 0 && h2.every((h) => /^SI \d/.test(h.label)) && !/days to cover/.test(h2[0].detail ?? ''), `${h2.length} hits · ${h2[0]?.label}`);
  } finally {
    await api(`/api/alerts/${a1.id}/delete`, {});
    await api(`/api/alerts/${a2.id}/delete`, {});
  }
}

console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
process.exit(fails ? 1 : 0);
