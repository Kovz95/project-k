// Nightly alerts re-run at the frequency the page ran on (docs/frequency-coverage-plan.md F1-A).
// HTTP is stubbed; the adapters are the real ones the nightly runner calls.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-alert-freq.ts
let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

// ── Browser stand-ins and a fake server ──
const BASE = "http://alerts.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
// Inherit from globalThis so module loaders that read self.Int8Array etc. still work.
g.window = Object.assign(Object.create(globalThis), { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "alerts.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout });
g.self = g.window;

const dates: string[] = [];
for (const d = new Date("2023-01-02T00:00:00Z"); dates.length < 600; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
let px = 50;
const close = dates.map(() => (px *= 1 + (rnd() - 0.5) * 0.05));
const open = close.map((c, i) => (i ? close[i - 1] : c));
const high = close.map((c, i) => Math.max(c, open[i]) * 1.01);
const low = close.map((c, i) => Math.min(c, open[i]) * 0.99);

const asked: { path: string; query: string; body: any }[] = [];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
g.fetch = async (u: any, init?: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push({ path: p, query: url.search, body: init?.body ? JSON.parse(init.body) : null });
  if (p === "/api/tickers") return json([{ ticker: "TEST", name: "Test REIT", subindustry: "REIT" }]);
  if (p === "/api/baskets") return json({ baskets: [] });
  if (p.startsWith("/api/excluded-tickers/")) return json({ tickers: [] });
  if (p === "/api/data-mode") return json({ active: "factset" });
  if (p === "/api/ticker/TEST") return json({ dates, metrics: { close, open, high, low } });
  // A second leg on every other date, for pair alerts.
  if (p === "/api/ticker/PEER") { const k = dates.map((_, i) => i).filter((i) => i % 2 === 0); return json({ dates: k.map((i) => dates[i]), metrics: { close: k.map((i) => 20 + Math.sin(i / 9) * 3), open: k.map((i) => 20 + Math.sin(i / 9) * 3), high: k.map((i) => 24), low: k.map((i) => 16) } }); }
  if (p === "/api/performance/seasonal-patterns") return json([]);
  if (p === "/api/performance/group") return json({ rows: [], missing: [], pending: [] });
  if (p === "/api/performance/regimes") return json({ summary: { today: -1 }, names: [], rows: [] });
  return json({ error: "not stubbed" }, 404);
};

async function main() {
  const { ADAPTERS } = await import("../server/alerts/adapters");
  const { downsampleOhlc } = await import("../client/src/lib/chartFrequency");
  const { MEASURE_BY_ID } = await import("../client/src/lib/analogMeasures");

  // ── Analogs: bands read on weekly bars are checked on weekly bars ──
  const band = { measure: "rsi", params: { period: 14 }, kind: "value", lo: null, hi: null, direction: "any" };
  const daily = dates.map((time, i) => ({ time, open: open[i], high: high[i], low: low[i], close: close[i] }));
  const rsiLast = (bars: any[]) => { const r = MEASURE_BY_ID.get("rsi")!.series(bars, { period: 14 }) as { value: number }[]; return r[r.length - 1].value; };
  // detail = "RSI (14) 37.3": the reading is the LAST number.
  const readingOf = (hit: any) => Number((String(hit?.detail ?? "").match(/-?\d+(?:\.\d+)?/g) ?? []).pop());
  const hd = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [band], setup: "t" }))[0];
  const hw = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [band], setup: "t", freq: "weekly" }))[0];
  const hm = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [band], setup: "t", freq: "monthly" }))[0];
  const wantD = rsiLast(daily), wantW = rsiLast(downsampleOhlc(daily, "weekly")), wantM = rsiLast(downsampleOhlc(daily, "monthly"));
  check("analogs: no freq = daily reading (old alerts unchanged)", Math.abs(readingOf(hd) - wantD) < 0.06 && !/\(/.test(hd?.label ?? ""), { got: readingOf(hd), want: wantD, label: hd?.label });
  check("analogs: weekly alert reads weekly RSI", Math.abs(readingOf(hw) - wantW) < 0.06 && /\(weekly\)/.test(hw?.label ?? ""), { got: readingOf(hw), want: wantW, label: hw?.label });
  check("analogs: monthly alert reads monthly RSI", Math.abs(readingOf(hm) - wantM) < 0.06 && /\(monthly\)/.test(hm?.label ?? ""), { got: readingOf(hm), want: wantM });
  check("analogs: the three readings differ", new Set([readingOf(hd), readingOf(hw), readingOf(hm)].map((v) => v.toFixed(1))).size === 3);

  // ── Analogs: a condition's own timeframe (weekly RSI on daily bars) and pair setups ──
  const { measureSeries } = await import("../client/src/lib/analogMeasures");
  const { fetchTickerOHLCV } = await import("../client/src/lib/fetchTickerOHLCV");
  const { ratioOhlcv } = await import("../client/src/lib/analogPair");
  const rsiM = MEASURE_BY_ID.get("rsi")!;
  const wBand = { ...band, params: { period: 14, tf: "W" } };
  const ht = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [wBand], setup: "t" }))[0];
  const wantT = measureSeries(rsiM, daily, { period: 14, tf: "W" }).at(-1)!.value;
  check("analogs: weekly-timeframe band reads last completed week", Math.abs(readingOf(ht) - wantT) < 0.06 && /^Weekly RSI 14 /.test(ht?.detail ?? "") && Math.abs(wantT - wantW) > 0.05, { got: readingOf(ht), want: wantT, liveWeek: wantW, detail: ht?.detail });
  const cParams = { period: 14, tf: "W", tfAt: "close" };
  const hc = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [{ ...band, params: cParams }], setup: "t" }))[0];
  check("analogs: Friday-close band keeps its timing", Math.abs(readingOf(hc) - measureSeries(rsiM, daily, cParams).at(-1)!.value) < 0.06 && /^Weekly RSI 14 \(Fri close\) /.test(hc?.detail ?? ""), hc?.detail);
  const hp = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [band], setup: "t", pairB: "PEER" }))[0];
  const r = ratioOhlcv(await fetchTickerOHLCV("TEST"), await fetchTickerOHLCV("PEER"));
  const ratioBars = r.dates.map((time, i) => ({ time, open: r.opens[i], high: r.highs[i], low: r.lows[i], close: r.closes[i] }));
  const wantP = rsiLast(ratioBars);
  check("analogs: pair alert reads the ratio's RSI", hp?.subject === "TEST/PEER" && Math.abs(readingOf(hp) - wantP) < 0.06 && ratioBars.length === 300, { subject: hp?.subject, got: readingOf(hp), want: wantP, bars: ratioBars.length });
  const hpw = (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [wBand], setup: "t", pairB: "PEER" }))[0];
  check("analogs: pair + weekly timeframe", Math.abs(readingOf(hpw) - measureSeries(rsiM, ratioBars, { period: 14, tf: "W" }).at(-1)!.value) < 0.06, hpw?.detail);
  check("analogs: missing pair leg skips, not throws", (await ADAPTERS.analogs({ tickers: ["TEST"], bands: [band], setup: "t", pairB: "NOPE" })).length === 0);

  // ── Seasonal Upcoming: the scan and the out-of-workbook rows both ask for the bars ──
  const seasonalSpec = { tickers: ["TEST", "OUTSIDE"], minYears: 5, minDays: 30, maxDays: 90, steps: 2, grid: "semimonth", top: 5, distinct: true, view: null, lookaheadDays: 14, dirFilter: "all" };
  asked.length = 0;
  await ADAPTERS["seasonal-upcoming"]({ ...seasonalSpec, bar: "weekly" });
  const scan = asked.find((a) => a.path === "/api/performance/seasonal-patterns");
  const group = asked.find((a) => a.path === "/api/performance/group");
  check("seasonal: weekly alert scans weekly bars", !!scan && /[?&]bar=weekly\b/.test(scan.query), scan?.query);
  check("seasonal: weekly alert's group rows ask for weekly bars", group?.body?.bar === "weekly", group?.body);
  asked.length = 0;
  await ADAPTERS["seasonal-upcoming"](seasonalSpec);
  const oldScan = asked.find((a) => a.path.startsWith("/data/performance-seasonal") || a.path === "/api/performance/seasonal-patterns");
  check("seasonal: no bar = the old daily request", !!oldScan && !/bar=/.test(oldScan.query) && !asked.some((a) => a.body?.bar), oldScan?.path + (oldScan?.query ?? ""));

  // ── Regime flip: the "best before" ranking runs on the page's bars ──
  const regimeSpec = { spec: { driver: "dgs10", transform: "chg91" } };
  asked.length = 0;
  await ADAPTERS["macro-regime-flip"]({ ...regimeSpec, bar: "monthly" }).catch(() => []);
  const rq = asked.find((a) => a.path === "/api/performance/regimes");
  check("regime flip: monthly alert asks for monthly bars", !!rq && /[?&]bar=monthly\b/.test(rq.query), rq?.query);
  asked.length = 0;
  await ADAPTERS["macro-regime-flip"](regimeSpec).catch(() => []);
  const rq0 = asked.find((a) => a.path === "/api/performance/regimes");
  check("regime flip: no bar = the old daily request", !!rq0 && !/bar=/.test(rq0.query), rq0?.query);

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
