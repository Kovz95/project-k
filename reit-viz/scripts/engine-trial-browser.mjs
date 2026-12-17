// The one-library trial (docs/one-indicator-library-plan.md step 1), in headless Chrome against the verify server
// (npx vite --config vite.verify.config.mts, port 5210): the engine's first and second load, starting it in the
// sweep's workers, the RSI Regime sweep in those workers with today's RSI and the engine's, and every list entry on
// one 2,500-bar pane on the page's own thread. The prices are the files in data/yahoo-cache, handed to the page
// through an exposed function (request interception would hold the workers' module requests). Counts only.
// Usage (from reit-viz/): node scripts/engine-trial-browser.mjs [--json out.json] [--base http://localhost:5210]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = arg("--base") ?? "http://localhost:5210";
const LIMIT = Number(arg("--limit") ?? Infinity);
const SKIP_LOADS = process.argv.includes("--skip-loads");

// Prices: ten years of daily adjusted closes per name (the page's default price run), and one name's 2,500 OHLCV bars.
const FROM = "2016-12-17";
const names = [];
let pane = null;
for (const f of fs.readdirSync("data/yahoo-cache").filter((f) => f.endsWith(".json")).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join("data/yahoo-cache", f), "utf8"));
  const i0 = j.dates.findIndex((d) => d >= FROM);
  if (i0 < 0) continue;
  const closes = j.adjCloses.slice(i0);
  if (closes.some((v) => v == null || !Number.isFinite(v)) || closes.length < 252) continue;
  if (names.length < LIMIT) names.push({ closes, dates: j.dates.slice(i0) });
  if (!pane && closes.length >= 2500 && j.volumes.slice(i0).some((v) => v > 0)) {
    const s = (k) => j[k].slice(-2500);
    pane = { dates: j.dates.slice(-2500), open: s("opens"), high: s("highs"), low: s("lows"), close: s("closes"), volume: s("volumes") };
  }
}
const fixture = JSON.parse(fs.readFileSync("../stockalert/expr/testdata/indicator_parity.json", "utf8"));
pane.expressions = [...new Set(fixture.cases.map((c) => c.expression))];
const bodies = { names: JSON.stringify(names), pane: JSON.stringify(pane) };
const BLANK = `${BASE}/src/lib/rsi.ts`; // any small file the server has: the page only needs its origin

const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  protocolTimeout: 900_000,
  args: ["--no-first-run"],
});
const report = { names: names.length };
try {
  const page = await browser.newPage();
  await page.exposeFunction("trialData", (k) => bodies[k]);
  page.on("console", (m) => console.log("[page]", m.text().slice(0, 300)));
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
  page.on("workercreated", (w) => console.log("[worker created]"));
  if (!SKIP_LOADS) {
    const cdp = await page.createCDPSession();
    await cdp.send("Network.clearBrowserCache"); // a fresh profile anyway; this makes the first load a cold one
    await cdp.detach();
  }

  // ── Load: first (nothing cached) and second (a new page load) ──
  const load = async () => {
    await page.goto(BLANK, { waitUntil: "load" });
    return page.evaluate(async () => {
      const b = await import("/src/lib/engine/browser.ts");
      const e = await import("/src/lib/engine/index.ts");
      const t0 = performance.now();
      const mod = await b.engineModule();
      const t1 = performance.now();
      await b.engineReady(mod);
      const t2 = performance.now();
      return { fetchAndCompileMs: t1 - t0, startMs: t2 - t1, memoryMb: e.engineMemoryBytes() / 2 ** 20 };
    });
  };
  if (SKIP_LOADS) await page.goto(BLANK, { waitUntil: "load" });
  else {
  report.firstLoad = await load();
  report.secondLoad = await load();
  report.thirdLoad = await load();
  }
  console.log("loads", report.firstLoad, report.secondLoad, report.thirdLoad);

  // ── Workers: start the engine from the page's compiled module, then the sweep with each RSI ──
  report.workers = await page.evaluate(async () => {
    const b = await import("/src/lib/engine/browser.ts");
    const mod = await b.engineModule();
    const names = JSON.parse(await window.trialData("names"));
    const W = Math.min(Math.max(2, navigator.hardwareConcurrency || 4), 8); // the sweep pool's own rule
    const ws = Array.from({ length: W }, () => new Worker("/src/lib/engine/trial.worker.ts", { type: "module" }));
    const ask = (w, msg, want) => new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`no ${want} in 300 s`)), 300_000);
      w.onmessage = (ev) => { if (ev.data.type === want) { clearTimeout(timer); res(ev.data); } };
      w.onerror = (ev) => { clearTimeout(timer); rej(new Error(`worker error: ${ev.message || ev.type} ${ev.filename || ""}:${ev.lineno || ""}`)); };
      w.postMessage(msg);
    });
    console.log("workers: " + W + ", names " + names.length);
    const starts = await Promise.all(ws.map((w) => ask(w, { type: "start", module: mod }, "started")));
    console.log("started " + starts.map((x) => x.ms.toFixed(0)).join(","));
    const parts = ws.map((_, k) => names.filter((_, i) => i % W === k));
    await Promise.all(ws.map((w, k) => ask(w, { type: "names", names: parts[k] }, "ready")));
    const sweep = async (impl) => {
      const outs = await Promise.all(ws.map((w) => ask(w, { type: "sweep", impl }, "swept")));
      const ms = Math.max(...outs.map((o) => o.ms)); // the pool finishes with its slowest worker (sweep time only)
      console.log("swept " + impl + " " + ms.toFixed(0) + " ms");
      const results = new Array(names.length);
      outs.forEach((o, k) => o.results.forEach((r, j) => { results[j * W + k] = r; }));
      return { ms, results, memory: outs.map((o) => o.memory) };
    };
    const rounds = { ts: [], engine: [] };
    let ts, en;
    for (let r = 0; r < 2; r++) {
      ts = await sweep("ts"); rounds.ts.push(ts.ms);
      en = await sweep("engine"); rounds.engine.push(en.ms);
    }
    const differing = [];
    ts.results.forEach((r, i) => { if (r.hash !== en.results[i].hash) differing.push(i); });
    const sameBest = differing.filter((i) => ts.results[i].best === en.results[i].best && ts.results[i].signal === en.results[i].signal).length;
    ws.forEach((w) => w.terminate());
    return {
      workers: W, startMs: starts.map((s) => s.ms), memoryMbAtStart: starts.map((s) => s.memory / 2 ** 20),
      sweepMs: rounds, identical: names.length - differing.length, differing, differingWithSameBestAndSignal: sameBest,
      memoryMbAfterEngineSweep: en.memory.map((m) => m / 2 ** 20),
    };
  });
  const wk = report.workers;
  wk.slower = wk.sweepMs.engine[1] / wk.sweepMs.ts[1] - 1;
  console.log("workers", wk);

  // ── One pane on the page's thread: every list entry through the engine, every Charts indicator through Charts ──
  report.onePane = await page.evaluate(async () => {
    const e = await import("/src/lib/engine/index.ts");
    await (await import("/src/lib/engine/browser.ts")).engineReady();
    const ic = await import("/src/lib/indicatorCompute.ts");
    const rsi = await import("/src/lib/rsi.ts");
    const p = JSON.parse(await window.trialData("pane"));
    const bars = { open: p.open, high: p.high, low: p.low, close: p.close, volume: p.volume };
    const per = [];
    const errors = [];
    const runEngine = (rec) => { for (const x of p.expressions) { const t0 = performance.now(); try { e.engineSeries(x, bars); } catch (err) { if (rec) errors.push(String(err).slice(0, 120)); } if (rec) per.push(performance.now() - t0); } };
    runEngine(false);
    let t0 = performance.now(); runEngine(true); const engineMs = performance.now() - t0;
    const ohlc = p.close.map((c, i) => ({ time: p.dates[i], open: p.open[i], high: p.high[i], low: p.low[i], close: c, volume: p.volume[i] }));
    const cat = ic.computeCatalog();
    const perC = [];
    const runCharts = (rec) => { for (const c of cat) { const t1 = performance.now(); ic.computeLines(c.id, ohlc); if (rec) perC.push(performance.now() - t1); } };
    runCharts(false);
    t0 = performance.now(); runCharts(true); const chartsMs = performance.now() - t0;
    const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
    const p90 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length * 0.9)]; };
    // The bridge alone, and RSI: one closes-only line of 2,500 bars.
    const closes = p.close;
    const each = (f) => { for (let k = 0; k < 20; k++) f(); const t = performance.now(); for (let k = 0; k < 200; k++) f(); return (performance.now() - t) / 200; };
    return {
      expressions: p.expressions.length, engineMs, engineMedianMs: med(per), engineP90Ms: p90(per), engineErrors: errors.length, errorSamples: errors.slice(0, 3),
      chartsIndicators: cat.length, chartsMs, chartsMedianMs: med(perC), chartsP90Ms: p90(perC),
      oneLine: { bridgeOnlyMs: each(() => e.engineSeries("close", closes)), engineRsiMs: each(() => e.engineSeries("rsi(14)", closes)), todaysRsiMs: each(() => rsi.wilderRSI(closes, 14)) },
      memoryMb: e.engineMemoryBytes() / 2 ** 20,
    };
  });
  console.log("one pane", report.onePane);
  report.chrome = await browser.version();
} finally {
  await browser.close();
}
const out = arg("--json");
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
