// Short Interest tab parity probe (docs/finra-short-interest-plan.md F4.1).
// `node verify-si-parity.mjs capture <file>` saves the Workbook-source engine
// rows + rendered Overview / Top Movers text; `compare <file>` re-runs and
// diffs. BASE defaults to the verify Vite (5210).
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const [mode, file] = process.argv.slice(2);
if (!['capture', 'compare'].includes(mode) || !file) { console.error('usage: capture|compare <file>'); process.exit(2); }

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1700, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

await page.goto(`${BASE}/#/short-interest`, { waitUntil: 'networkidle2', timeout: 90000 });
await page.evaluate(async () => { localStorage.clear(); for (const d of (await indexedDB.databases?.()) ?? []) indexedDB.deleteDatabase(d.name); });
await page.reload({ waitUntil: 'networkidle2', timeout: 90000 });

// Engine rows exactly as the page / alert build them (default source).
const engine = await page.evaluate(async () => {
  const eng = await import('/src/lib/shortInterestEngine.ts');
  const ds = await import('/src/lib/dataService.ts');
  const roster = await ds.getTickers();
  const [m, h] = await Promise.all([eng.fetchSiMetrics(), eng.fetchSiHistory(roster)]);
  const rows = eng.buildSiRows(roster, m, h);
  return rows.map((r) => {
    const o = {};
    for (const k of ['ticker', 'siPct', 'pctile3Y', 'z3Y', 'exSub', 'delta1W', 'delta1M', 'delta3M', 'delta6M', 'sparkline']) o[k] = r[k];
    return o;
  });
});

async function tableText() {
  await page.waitForFunction(() => /Avg SI/.test(document.body.innerText), { timeout: 120000 });
  // let the history columns (sparkline / %ile / z) fill: page text below the nav, stable for 3 s
  const grab = () => page.evaluate(() => {
    const t = document.body.innerText;
    const i = t.indexOf('Overview\nTop Movers');
    return (i >= 0 ? t.slice(i) : t) + '\n#svg:' + document.querySelectorAll('svg polyline').length;
  });
  let prev = '';
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const t = await grab();
    if (t === prev) return t;
    prev = t;
  }
  return prev;
}
await page.click('[data-testid="si-view-table"]');
const overview = await tableText();
await page.click('[data-testid="si-view-movers"]');
const movers = await tableText();

// The Source switch (Workbook | FINRA) is the one intended addition to the page text.
const stripSwitch = (t) => t.replace('Top Movers\nWorkbook\nFINRA\n', 'Top Movers\n');
const snap = { engine, overview: stripSwitch(overview), movers: stripSwitch(movers) };
if (mode === 'capture') {
  fs.writeFileSync(file, JSON.stringify(snap));
  console.log(`captured ${engine.length} rows, ${engine.filter((r) => r.siPct != null).length} with SI; overview ${overview.length} chars; errors ${errors.length}`);
} else {
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  let fails = 0;
  const e1 = JSON.stringify(old.engine), e2 = JSON.stringify(snap.engine);
  if (e1 !== e2) {
    fails++;
    const om = new Map(old.engine.map((r) => [r.ticker, JSON.stringify(r)]));
    const diffs = snap.engine.filter((r) => om.get(r.ticker) !== JSON.stringify(r)).slice(0, 5);
    console.log('ENGINE DIFF', old.engine.length, snap.engine.length, JSON.stringify(diffs).slice(0, 800));
  } else console.log(`engine rows identical (${snap.engine.length})`);
  for (const k of ['overview', 'movers']) {
    if (old[k] !== snap[k]) {
      fails++;
      const a = old[k].split('\n'), b = snap[k].split('\n');
      const i = a.findIndex((l, j) => l !== b[j]);
      console.log(`${k.toUpperCase()} DIFF at line ${i}:\n  old: ${a[i]}\n  new: ${b[i]}`);
    } else console.log(`${k} text identical (${snap[k].length} chars)`);
  }
  console.log(fails ? `PARITY FAIL (${fails})` : 'PARITY OK', 'pageerrors:', errors.length);
  process.exitCode = fails ? 1 : 0;
}
await browser.close();
