// Smoke crawl of every page wired with the template saved-list pin: page loads,
// no page errors, main thread stays responsive (render-loop guard).
// BASE=http://localhost:5210 node verify-pin-crawl.mjs   |  BASE=https://45.63.20.126 node verify-pin-crawl.mjs
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://localhost:5210';
const ROUTES = [
  'heatmap', 'screener', 'pair-screener', 'pattern-screener', 'setups-screener', 'gap-fill', 'fib-analysis', 'mtf-setups',
  'performance', 'sigma-move', 'price-action', 'earnings-reaction', 'gap-analysis', 'ma-slope',
  'pca', 'macro-sensitivity', 'liquidity-capacity', 'val-rerate', 'valuation-workbench', 'levels', 'pair-rank',
  'attribution-screener', 'pd-screener', 'scanner', 'similar-setups', 'auto-trendline-backtest',
  'z-optimizer', 'pair-optimizer', 'momentum', 'ma-crossover', 'rsi-regime', 'combo-optimizer', 'roc-optimizer',
  'oscillators', 'range-optimizer', 'harsi-optimizer', 'slow-stoch-optimizer', 'dual-ma-optimizer', 'tva-optimizer',
  'universal-screener', 'correlation',
];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
let errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
await page.goto(`${BASE}/#/heatmap`, { waitUntil: 'networkidle2', timeout: 90000 });
for (const r of ROUTES) {
  errs = [];
  await page.goto(`${BASE}/#/${r}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await sleep(6000);
  // Responsiveness: a trivial evaluate must return quickly (a render loop starves it).
  const t = Date.now();
  const ok = await Promise.race([page.evaluate(() => document.body.innerText.length).then(() => true), sleep(8000).then(() => false)]);
  const ms = Date.now() - t;
  const presets = await page.evaluate(() => !!document.querySelector('[data-testid$="presets"],[data-testid="shared-preset-select"]') || /Templates|Presets/.test(document.body.innerText)).catch(() => false);
  const boundary = await page.evaluate(() => /Something went wrong|Unexpected Application Error/i.test(document.body.innerText)).catch(() => false);
  const fail = !ok || errs.length > 0 || boundary;
  if (fail) bad++;
  console.log(`${fail ? 'FAIL' : 'ok  '} ${r.padEnd(26)} eval ${ms}ms presets=${presets}${boundary ? ' ERROR-BOUNDARY' : ''}${errs.length ? ' errors: ' + errs.join(' | ') : ''}`);
  if (!ok) { await page.close().catch(() => {}); break; }
}
console.log(bad ? `${bad} FAILED` : 'ALL OK');
await browser.close();
process.exit(bad ? 1 : 0);
