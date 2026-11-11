// Read-only: does the deployed Oscillators workspace state carry basketRunMode / basketSourceId?
import { createRequire } from 'module';
const require = createRequire('C:/Users/NickK/AppData/Roaming/npm/node_modules/');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'https://45.63.20.126';
const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--ignore-certificate-errors'], acceptInsecureCerts: true });
const pg = await b.newPage();
await pg.goto(`${BASE}/#/oscillators`, { waitUntil: 'networkidle2', timeout: 90000 });
await new Promise((r) => setTimeout(r, 6000));
console.log(JSON.stringify(await pg.evaluate(() => {
  const c = window.__ws.serializeAll().oscillators;
  return c ? { hasRunMode: 'basketRunMode' in c, run: c.basketRunMode, hasSource: 'basketSourceId' in c } : null;
})));
await b.close();
