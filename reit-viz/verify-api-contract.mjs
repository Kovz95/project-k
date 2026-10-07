// API contract test (docs/full-app-debug-plan.md, Phase 1.2): replays every /api
// request the app made during a crawl (verify-full-crawl.mjs --log-api) plus a
// hand-written list for read endpoints no page calls on load, against PROD
// (read-only: GETs + the read-only POST scans). Checks per response: status,
// JSON content-type + parse, no error payload, no "NaN"/"Infinity"/"undefined"
// strings, time; and endpoint-specific invariants (sorted trading dates,
// aligned metric arrays, OHLC ordering, correlations within [-1, 1], ...).
//
// usage: node verify-api-contract.mjs <crawl baseline.json> [outFile]
//   (NODE_TLS_REJECT_UNAUTHORIZED=0 for the self-signed prod cert)
import fs from "fs";

const BASE = (process.env.PROD_BASE || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const crawl = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : { results: [] };
const OUT = process.argv[3] || "api-contract.json";
const READ_POST = /\/api\/(batch-[a-z-]+|basket\/(ohlc|series)|cohort-backtest|formula|liquidity\/adv$|pairs-screen|quotes\/live|rv-verdict-batch|yahoo-prices\/closes)(\?|$)/;

// ── requests: crawl-observed + manual ──
const reqs = new Map();
const add = (method, url, body = null, pages = []) => {
  const k = `${method} ${url} ${body ?? ""}`;
  if (!reqs.has(k)) reqs.set(k, { method, url, body, pages: new Set() });
  for (const p of pages) reqs.get(k).pages.add(p);
};
for (const r of crawl.results || []) {
  for (const a of r.api || []) {
    if (a.method === "GET" || READ_POST.test(a.url)) add(a.method, a.url, a.body, [r.route]);
  }
}
const T = "PLD", T2 = "UDR";
const enc = encodeURIComponent;
for (const u of [
  "/api/tickers", "/api/dates", `/api/ticker/${T}`, `/api/ticker/${T}/ohlc`, `/api/ticker/${T}/metric/${enc("P/FFO (FY1)")}`,
  `/api/metric/${enc("Dividend Yield")}/latest`, `/api/scatter?x=${enc("P/FFO FY2")}&y=${enc("Dividend Yield")}`,
  `/api/scatter-backtest?x=${enc("P/FFO FY2")}&y=${enc("Dividend Yield")}&periods=4&step=63`,
  `/api/pairs?a=${T}&b=${T2}&metricA=close&metricB=close&zscore=60`, "/api/events", `/api/events/${T}`,
  "/api/macro/catalog", "/api/macro/series?ids=DGS10", "/api/macro/status",
  `/api/correlation/pairwise?a=${enc(T + ":close")}&b=${enc("MACRO:DGS10")}&window=60&mode=levels`,
  `/api/correlation/matrix?series=${[T, T2, "O"].map((t) => enc(t + ":close")).join(",")}&mode=returns&window=120`,
  "/api/earnings-calendar", "/api/stalls?limit=5", "/api/data/status", "/api/data/sources", "/api/source-health",
  "/api/series-audit", "/api/data/caprate-meta", "/api/data/fundamentals-meta", `/api/intraday/${T}?interval=60m&days=30`,
  `/api/yahoo-prices/${T}`, "/api/liquidity/adv-bulk?window=60", "/api/yahoo-search?q=prologis",
  "/api/classification-overrides", "/api/excluded-tickers/workbook", "/api/excluded-tickers/global", "/api/baskets",
  `/api/peer-relative?ticker=${T}&metric=${enc("P/FFO FY2")}&dimension=subindustry`, "/api/global-universe",
  "/api/performance", "/api/performance/monthly-seasonality", "/api/performance/event-returns?kind=earnings",
  "/api/performance/seasonal-patterns?minDays=5&maxDays=30&minYears=5", "/api/prewarm-status",
  "/api/yc/health", `/api/yc/dashboard?ticker=${T}&window=252`, "/api/yc/sector-heatmap", "/api/yc/curve-ranking",
  "/api/yc/data-freshness", "/api/yc/spread-ta?spread=2s10s",
  "/api/workspaces", "/api/ranking-templates", "/api/chart-view-templates", "/api/screener-presets",
  "/api/ma-optimizer-presets", "/api/custom-charts", `/api/annotations?ticker=${T}`,
]) add("GET", u);

// ── checks ──
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
function walk(v, f, p = "$") {
  f(v, p);
  if (Array.isArray(v)) { for (let i = 0; i < Math.min(v.length, 5000); i++) walk(v[i], f, `${p}[${i}]`); }
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, f, `${p}.${k}`);
}
let DATES = null, TICKERS = null;
const specific = [
  [/^\/api\/dates$/, (j, issues) => {
    DATES = j;
    if (!Array.isArray(j) || !j.length) return issues.push("not a non-empty array");
    for (let i = 1; i < j.length; i++) if (!(j[i] > j[i - 1])) { issues.push(`not strictly ascending at ${i}: ${j[i - 1]} → ${j[i]}`); break; }
    const wk = j.filter((d) => [0, 6].includes(new Date(d + "T12:00:00Z").getUTCDay()));
    if (wk.length) issues.push(`${wk.length} weekend dates e.g. ${wk.slice(0, 3)}`);
    const age = (Date.now() - Date.parse(j.at(-1) + "T21:00:00Z")) / 864e5;
    if (age > 4) issues.push(`last date ${j.at(-1)} is ${age.toFixed(1)} days old`);
  }],
  [/^\/api\/tickers$/, (j, issues) => {
    const list = Array.isArray(j) ? j : j?.tickers;
    TICKERS = list;
    if (!Array.isArray(list) || !list.length) return issues.push("no tickers");
    const dup = list.map((t) => t.ticker).filter((t, i, a) => a.indexOf(t) !== i);
    if (dup.length) issues.push("duplicate tickers " + dup.join(","));
    const noName = list.filter((t) => !t.name || t.name === t.ticker).map((t) => t.ticker);
    if (noName.length) issues.push(`${noName.length} tickers without a name: ${noName.slice(0, 8)}`);
    const noSector = list.filter((t) => !t.sector).map((t) => t.ticker);
    if (noSector.length) issues.push(`${noSector.length} tickers without a sector: ${noSector.slice(0, 8)}`);
  }],
  [/^\/api\/ticker\/[^/]+$/, (j, issues) => {
    if (!j?.dates || !j?.metrics) return issues.push("missing dates/metrics");
    const n = j.dates.length;
    const bad = Object.entries(j.metrics).filter(([, a]) => !Array.isArray(a) || a.length !== n).map(([k]) => k);
    if (bad.length) issues.push(`${bad.length} metric arrays not aligned to ${n} dates: ${bad.slice(0, 5)}`);
    const c = j.metrics.close || [];
    const nonpos = c.filter((v) => v != null && !(v > 0)).length;
    if (nonpos) issues.push(`${nonpos} non-positive closes`);
    const h = j.metrics.high, l = j.metrics.low;
    if (h && l) {
      let inv = 0, out = 0;
      for (let i = 0; i < n; i++) {
        if (h[i] != null && l[i] != null && h[i] < l[i]) inv++;
        if (h[i] != null && l[i] != null && c[i] != null && (c[i] > h[i] * 1.0001 || c[i] < l[i] * 0.9999)) out++;
      }
      if (inv) issues.push(`${inv} bars with high < low`);
      if (out) issues.push(`${out} bars with close outside [low, high]`);
    }
    // Big one-day jumps in close (possible bad print / missing split adjustment)
    let jumps = [];
    let prev = null;
    for (let i = 0; i < n; i++) { const v = c[i]; if (v == null) continue; if (prev != null && Math.abs(Math.log(v / prev)) > 0.4) jumps.push(`${j.dates[i]} ${prev}→${v}`); prev = v; }
    if (jumps.length) issues.push(`close jumps >40% in a day: ${jumps.slice(0, 4).join("; ")}`);
  }],
  [/^\/api\/correlation\//, (j, issues) => {
    // Correlation outputs only (payloads also carry level series / scatter points).
    let bad = 0;
    const isCorrPath = (p) => /^\$\.summary\.(correlation|spearmanCorrelation)$|^\$\.(rolling|crossCorr)\[\d+\]\.value$|^\$\.multiWindowRolling\.\d+\[\d+\]\.value$|^\$\.(matrix|correlations)(\[\d+\])+$/.test(p);
    walk(j, (v, p) => { if (typeof v === "number" && isCorrPath(p) && (v < -1.0000001 || v > 1.0000001)) bad++; });
    if (bad) issues.push(`${bad} correlation-like values outside [-1, 1]`);
  }],
  [/^\/api\/macro\/series/, (j, issues) => {
    walk(j, (v, p) => {
      if (Array.isArray(v) && v.length > 5 && v[0] && typeof v[0] === "object" && "date" in v[0]) {
        for (let i = 1; i < v.length; i++) if (!(v[i].date > v[i - 1].date)) { issues.push(`${p} dates not ascending at ${i}`); break; }
      }
    });
  }],
  [/^\/api\/earnings-calendar/, (j, issues) => {
    const rows = Array.isArray(j) ? j : j?.rows || j?.data || [];
    const bad = rows.filter((r) => r && r.date && !isDate(String(r.date).slice(0, 10)));
    if (bad.length) issues.push(`${bad.length} rows with a bad date`);
    const seen = new Map();
    for (const r of rows) { const k = r.symbol || r.ticker; if (!k) continue; seen.set(k, (seen.get(k) || 0) + 1); }
    const multi = [...seen].filter(([, c]) => c > 1).map(([k, c]) => `${k}×${c}`);
    if (multi.length) issues.push(`symbols listed more than once: ${multi.slice(0, 10).join(", ")}${multi.length > 10 ? ` (+${multi.length - 10})` : ""}`);
  }],
  [/^\/api\/batch-metrics/, (j, issues) => {
    const d = j?.data || {};
    const known = new Set((TICKERS || []).map((t) => t.ticker));
    const unknown = Object.keys(d).filter((t) => known.size && !known.has(t));
    if (unknown.length) issues.push(`tickers not in /api/tickers: ${unknown.slice(0, 6)}`);
  }],
];

const results = [];
// /api/tickers + /api/dates first: later checks use them.
const first = (r) => (/^\/api\/(tickers|dates)$/.test(r.url) ? 0 : 1);
const list = [...reqs.values()].sort((a, b) => first(a) - first(b));
console.log(`${list.length} requests`);
for (const r of list) {
  const t0 = Date.now();
  const rec = { method: r.method, url: r.url, pages: [...r.pages], issues: [] };
  try {
    const resp = await fetch(BASE + r.url, {
      method: r.method, headers: { "content-type": "application/json", "accept-encoding": "gzip" },
      body: r.method === "POST" ? r.body || "{}" : undefined,
    });
    rec.status = resp.status;
    const ct = resp.headers.get("content-type") || "";
    const text = await resp.text();
    rec.ms = Date.now() - t0;
    rec.bytes = text.length;
    if (resp.status >= 400) rec.issues.push(`HTTP ${resp.status}: ${text.slice(0, 160)}`);
    if (!/json/.test(ct)) rec.issues.push(`content-type ${ct}`);
    let j = null;
    try { j = JSON.parse(text); } catch { if (/json/.test(ct)) rec.issues.push("invalid JSON"); }
    if (j != null) {
      if (j && typeof j === "object" && !Array.isArray(j) && j.error) rec.issues.push(`error payload: ${String(j.error).slice(0, 160)}`);
      let strBad = 0, numTotal = 0, nullTotal = 0;
      walk(j, (v) => {
        if (typeof v === "number") numTotal++;
        else if (v === null) nullTotal++;
        else if (typeof v === "string" && /^(NaN|-?Infinity|undefined)$/.test(v)) strBad++;
      });
      if (strBad) rec.issues.push(`${strBad} "NaN"/"Infinity"/"undefined" strings`);
      rec.nums = numTotal; rec.nulls = nullTotal;
      const path = r.url.split("?")[0];
      for (const [re, fn] of specific) if (re.test(path)) { try { fn(j, rec.issues); } catch (e) { rec.issues.push("check threw: " + e.message); } }
    }
    if (rec.ms > 5000) rec.issues.push(`slow: ${(rec.ms / 1000).toFixed(1)}s`);
  } catch (e) {
    rec.issues.push("fetch failed: " + e.message);
  }
  results.push(rec);
  if (rec.issues.length) console.log(`✗ ${r.method} ${r.url.slice(0, 110)} → ${rec.issues.join(" | ").slice(0, 300)}`);
}
fs.writeFileSync(OUT, JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 1));
const bad = results.filter((r) => r.issues.length);
console.log(`\n${results.length} requests, ${bad.length} with issues → ${OUT}`);
