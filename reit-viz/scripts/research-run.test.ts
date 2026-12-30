// Research runs (server/alerts/research.ts): a Research page's own engine run in the screens' worker, answering the
// page's rows. Here the run itself, on the real engine and the page's own code, against a small fake site.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/research-run.test.ts
import "./fixed-clock"; // first: the fake site's prices end today
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { engineOnNode } from "../server/engine";
import { MA_CROSS_DEFAULTS as D, MA_CROSS_PRESETS, MA_TYPES, maCrossTimeframe } from "@/lib/maCrossDefaults";
import { FORWARD_HORIZONS, createDateRangeFromPreset } from "@/lib/forwardReturns";
import { FAST_PERIODS, SLOW_PERIODS, MA_TYPES as SWEEP_TYPES } from "@/lib/maSweep";

// ── Browser stand-ins (the worker's) and a fake site ──
const BASE = "http://research.test";
const g = globalThis as any;
const mem = new Map<string, string>();
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
g.sessionStorage = g.localStorage;
g.window = { location: { pathname: "/", origin: BASE, href: `${BASE}/`, search: "", hash: "", host: "research.test" }, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout };
g.self = g.window;

// Thirteen years of weekdays up to today: the page's "10y" is ten years to the day, about 2,609 of them.
const axis: string[] = [];
for (const d = new Date(Date.now() - 13 * 365.25 * 86_400_000); d.getTime() <= Date.now(); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) axis.push(d.toISOString().slice(0, 10));
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
/** A walk with long swings, so averages cross both ways many times. */
const walk = (n = axis.length) => { let p = 100; return Array.from({ length: n }, (_, i) => (p *= 1 + Math.sin(i / 90) * 0.004 + (rnd() - 0.5) * 0.03)); };
const series: Record<string, number[]> = { AAA: walk(), BBB: walk(), NEW: walk(120) };
// Peer groups (the workbook's sub-sector): AAA and BBB are each other's; T1's only peer T2 has T1's own prices, so
// read against it T1 has no relative return; SOLO has no peer.
series.T1 = walk();
series.T2 = series.T1.slice();
series.SOLO = walk();
// NOVOL trades without volume (a volume-driven page skips it and says why).
series.NOVOL = walk();
const SUBSECTOR: Record<string, string> = { AAA: "Office", BBB: "Office", T1: "Twins", T2: "Twins", SOLO: "Alone", NEW: "New", NOVOL: "Quiet" };
const asked: string[] = [];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
/** A combined basket's index as the fake site answers it (the site's own is server/basketIndex.ts: equal weights at
 *  the start, then held): 100 times the members' average growth since the first bar. Members are whole-history names. */
const basketIndex = (tickers: string[]) => {
  const members = tickers.map((t) => series[t]).filter((c) => c && c.length === axis.length);
  return members.length ? axis.map((_, i) => (100 * members.reduce((sum, c) => sum + c[i] / c[0], 0)) / members.length) : [];
};
/** Each basket the site was asked for: its definition and the date range. */
const basketAsks: { basket: Record<string, unknown>; dateRange?: { start: string | null; end: string | null } }[] = [];
/** A name's 60-minute bars as GET /api/intraday/:ticker answers them (server/intradayPrices.ts, from the price store):
 *  seven a session from 14:30 UTC, each with its session day, around that day's close. AAA and BBB have the last 300
 *  sessions (2,100 bars), NEW the last 80 (560: under the pages' 700, so skipped). */
const intraday: Record<string, { timestamps: number[]; opens: number[]; highs: number[]; lows: number[]; closes: number[]; volumes: number[]; days: string[] }> = {};
for (const [t, sessions] of [["AAA", 300], ["BBB", 300], ["NEW", 80]] as const) {
  const days = axis.slice(-sessions), daily = series[t].slice(-sessions), out = { timestamps: [] as number[], opens: [] as number[], highs: [] as number[], lows: [] as number[], closes: [] as number[], volumes: [] as number[], days: [] as string[] };
  let prev = daily[0];
  days.forEach((day, i) => {
    for (let j = 0; j < 7; j++) {
      const k = i * 7 + j, close = daily[i] * (1 + 0.012 * Math.sin(k / 3.3 + t.length) + 0.006 * Math.sin(k / 1.7));
      out.timestamps.push(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), 14, 30) / 1000 + j * 3600);
      out.opens.push(prev); out.highs.push(Math.max(prev, close) * 1.002); out.lows.push(Math.min(prev, close) * 0.998); out.closes.push(close);
      out.volumes.push(1e5 + 4e4 * Math.sin(k / 2)); out.days.push(day);
      prev = close;
    }
  });
  intraday[t] = out;
}
g.fetch = async (u: any, init?: { body?: unknown }) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push(p);
  // POST /api/basket/ohlc (server/routes.ts): the basket's bars inside the date range.
  if (p === "/api/basket/ohlc") {
    const body = JSON.parse(String(init?.body ?? "{}"));
    basketAsks.push(body);
    const index = basketIndex(body.basket?.tickers ?? []), start = body.dateRange?.start, end = body.dateRange?.end;
    return json(index.map((close, i) => ({ date: axis[i], open: close, high: close * 1.01, low: close * 0.99, close, volume: 1e6 })).filter((b) => (!start || b.date >= start) && (!end || b.date <= end)));
  }
  if (p === "/api/classification-overrides") return json({ overrides: {} });
  if (p === "/api/dates") return json(axis);
  // A name whose file is damaged (a series that isn't a list): a page's loader throws on it.
  if (p === "/api/ticker/BOOM") return json({ dates: ["2020-01-02"], metrics: { close: 5, "FFO FY2": 7 } });
  if (p === "/api/data/status") return json({ lastDate: axis.at(-1) });
  if (p === "/api/tickers") return json(Object.keys(series).map((ticker) => ({ ticker, name: ticker, subsector: SUBSECTOR[ticker] })));
  const t = /^\/api\/ticker\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (t && (series[t] || offList[t])) {
    const c = series[t] ?? offList[t].close;
    return json({ dates: axis.slice(-c.length), metrics: { close: c, Close: c, Open: c, High: offList[t]?.high ?? c.map((v) => v * 1.01), Low: c.map((v) => v * 0.99),
      // A multiple, a yield and an estimate, for the pages that read a metric.
      "P/FFO LTM": c.map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5), "Dividend Yield": c.map((v, k) => 0.04 + Math.sin(k / 70) * 0.012 + (v % 5) / 900), "FFO FY2": c.map((v, k) => 5 + Math.sin(k / 45) * 0.8 + (v % 3) / 40),
      Volume: c.map((v, k) => (t === "NOVOL" || noWorkbookVolume.has(t) ? 0 : Math.round(1e6 * (1 + 0.6 * Math.sin(k / 9) + 0.3 * Math.sin(v))))) } });
  }
  // The alert price store's daily bars (server/yahooPrices.ts): the volume a name's workbook lacks.
  const sv = /^\/api\/yahoo-prices\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (sv && storeVolumes[sv]) return json({ dates: axis.slice(-storeVolumes[sv].length), volumes: storeVolumes[sv] });
  // A name against its peers (server/routes.ts peerRelativeSeries): the name's series, and the median of the other
  // names of its class on each day.
  if (p === "/api/peer-relative") {
    const q = url.searchParams, t9 = String(q.get("ticker")), dim = String(q.get("dimension")), cls = String(q.get("peerClass")), metric = String(q.get("metric"));
    const of = (name: string): number[] | null => {
      const c = series[name];
      if (!c || c.length !== axis.length) return null;
      return metric === "P/FFO LTM" ? c.map((v, k2) => 14 + Math.sin(k2 / 55) * 4 + (v % 7) / 5) : metric === "Dividend Yield" ? c.map((v, k2) => 0.04 + Math.sin(k2 / 70) * 0.012 + (v % 5) / 900) : null;
    };
    const peers = dim === "subsector" ? Object.keys(series).filter((name) => name !== t9 && SUBSECTOR[name] === cls).map(of).filter(Boolean) as number[][] : [];
    const median = (xs: number[]) => { const o = [...xs].sort((a, b) => a - b), m = o.length; return m % 2 ? o[(m - 1) / 2] : (o[m / 2 - 1] + o[m / 2]) / 2; };
    return json({ targetSeries: of(t9) ?? axis.map(() => null), groupSeries: axis.map((_, i) => (peers.length ? median(peers.map((x) => x[i])) : null)), dates: axis, peerClass: cls, n: peers.length });
  }
  // The macro catalog's series (lib/macroStatic fetchMacroSeries), filled by the test that reads them.
  if (p === "/api/macro/catalog") return json(Object.values(macroSeries).map((x) => x.meta));
  if (p === "/api/macro/series") return json(Object.fromEntries(String(url.searchParams.get("ids")).split(",").filter((id) => macroSeries[id]).map((id) => [id, macroSeries[id]])));
  // The price store's bars for a group run (server/yahooPrices.ts, POST /api/yahoo-prices/bars): the names a test put
  // in storeBars, from `since`; any other name is missing.
  if (p === "/api/yahoo-prices/bars") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { tickers: string[]; since?: string };
    const results: Record<string, { dates: string[]; adjCloses: number[] }> = {}, missing: string[] = [];
    for (const t2 of body.tickers) {
      const b = storeBars[t2];
      if (!b) { missing.push(t2); continue; }
      const keep = b.dates.map((d, k) => k).filter((k) => !body.since || b.dates[k] >= body.since);
      results[t2] = { dates: keep.map((k) => b.dates[k]), adjCloses: keep.map((k) => b.closes[k]) };
    }
    return json({ results, missing });
  }
  const hourlyOf = /^\/api\/intraday\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (hourlyOf && url.searchParams.get("interval") === "60m") return intraday[hourlyOf] ? json(intraday[hourlyOf]) : json({ error: "no hourly prices: FMP has none" }, 404);
  return json({ error: "not stubbed" }, 404);
};
const macroSeries: Record<string, { data: { time: string; value: number }[]; meta: Record<string, unknown> }> = {};
/** The price store's daily volume by name, and the names whose workbook carries none: a test fills them, and takes
 *  them away again. */
const storeVolumes: Record<string, number[]> = {};
const noWorkbookVolume = new Set<string>();
/** Names the price store holds and the workbook doesn't, as a group run's bar loader reads them: a test fills them,
 *  and takes them away again. */
const storeBars: Record<string, { dates: string[]; closes: number[] }> = {};
/** Names the site answers at /api/ticker/:t but lists nowhere (not in /api/tickers), each with its own highs: a test
 *  fills them, and takes them away again. */
const offList: Record<string, { close: number[]; high: number[] }> = {};

/** The settings the connector's research_optimize sends for MA Cross (server/mcp/researchTools.ts): the page's defaults with what was asked. */
const settingsFor = (over: Record<string, unknown> = {}) => ({
  mode: "basket", pairTickerA: "", pairTickerB: "", timeframeMode: maCrossTimeframe(D.frequency), frequency: D.frequency,
  returnBasis: D.returnBasis, peerLevel: D.peerLevel, scopeTypes: ["SMA"], signalType: "crossover", signalFamily: D.signalFamily,
  framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma, slopeLookback: D.slopeLookback,
  indicatorSource: D.indicatorSource, indicatorSourcePeriod: D.indicatorSourcePeriod, maType: D.maType, legA: D.legA, legB: D.legB,
  returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: D.minHold, ...over,
});

let run: (spec: any) => Promise<any>;
before(async () => {
  await engineOnNode();
  run = (await import("../server/alerts/research")).RESEARCH["research-ma-cross"] as typeof run;
});

test("the page's defaults are one module: the sweep's types and the presets a run can read", () => {
  assert.equal(SWEEP_TYPES, MA_TYPES, "lib/maSweep re-exports the list, it doesn't keep its own");
  for (const p of MA_CROSS_PRESETS) assert.equal(typeof createDateRangeFromPreset(p).start, p === "all" ? "object" : "string", `${p} is a preset the date range knows`);
  assert.ok((MA_CROSS_PRESETS as readonly string[]).includes(D.datePreset));
  assert.deepEqual([maCrossTimeframe("daily"), maCrossTimeframe("weekly"), maCrossTimeframe("monthly"), maCrossTimeframe("weekly_on_daily")], ["daily", "weekly", "monthly", "daily"]);
});

test("research-ma-cross: the optimizer's own run for each name, its best configurations and both sides", async () => {
  const out = await run({ list: [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }], settings: settingsFor(), datePreset: "10y", top: 2 });
  assert.equal(out.asked, 4);
  assert.deepEqual(out.rows.map((r: any) => [r.ticker, !!r.none]), [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]], "in the order asked; too little history or no prices is said, not dropped");
  const a = out.rows[0];
  // Fast 10, 20, 50 against slow 50, 100, 200, less 50 against 50.
  assert.equal(a.swept, FAST_PERIODS.length * SLOW_PERIODS.length - 1);
  assert.ok(a.bars > 2590 && a.bars < 2625, `ten years of weekdays (${a.bars} bars)`);
  assert.equal(a.from.slice(0, 4), String(Number(a.to.slice(0, 4)) - 10), "ten years back, not 2,520 days");
  assert.deepEqual([a.to, a.from >= createDateRangeFromPreset("10y").start!], [axis.at(-1), true]);
  assert.equal(a.configs.length, 2, "the top asked for");
  assert.ok(a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore, "best first, and the first is the name's best");
  for (const c of a.configs) {
    assert.match(c.label, /^SMA \d+\/\d+$/);
    assert.deepEqual(c.sides.map((s: any) => s.side), ["golden_cross", "death_cross"]);
    for (const s of c.sides) {
      assert.ok(s.signals > 0, "a walk with swings crosses both ways");
      assert.equal(s.summary.count, s.signals);
      // Rates are fractions, one a horizon, as the page keeps them: the tool turns them into percent.
      assert.deepEqual(Object.keys(s.summary), ["count", "hitRate", "avgReturn", "medianReturn", "winRate", "avgPeak", "avgTrough"]);
      assert.deepEqual(Object.keys(s.summary.hitRate), FORWARD_HORIZONS.map((h) => h.label));
      for (const h of FORWARD_HORIZONS) assert.ok(s.summary.hitRate[h.label] >= 0 && s.summary.hitRate[h.label] <= 1);
      assert.ok(FORWARD_HORIZONS.some((h) => h.label === s.bestHorizon));
      assert.equal(s.profiles, undefined, "no per-signal profiles");
    }
    assert.equal(typeof c.now, "string", "what the configuration says today");
  }
  assert.equal(a.priceContext, undefined, "no price arrays");
  assert.ok(JSON.stringify(out).length < 12_000, "small enough to read");
});

test("research-ma-cross: what was asked changes the run (price cross, weekly bars, a harder target)", async () => {
  const base = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor(), datePreset: "10y", top: 1 })).rows[0];
  const px = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor({ signalType: "price_cross" }), datePreset: "10y", top: 1 })).rows[0];
  assert.match(px.configs[0].label, /^Price × SMA \d+$/);
  assert.ok(px.swept > base.swept, "a price cross sweeps every period from 2 to 200");
  const wk = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor({ frequency: "weekly", timeframeMode: maCrossTimeframe("weekly") }), datePreset: "10y", top: 1 })).rows[0];
  assert.ok(wk.bars > 500 && wk.bars < 530, `weekly bars (${wk.bars})`);
  const hard = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor({ targetReturn: 0.5 }), datePreset: "10y", top: 9 })).rows[0];
  const easy = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor(), datePreset: "10y", top: 9 })).rows[0];
  const reached = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + (s.summary.hitRate["6M"] ?? 0), 0), 0);
  assert.ok(reached(hard) < reached(easy), "fewer signals reach 50% than 5%");
  const all = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor(), datePreset: "all", top: 1 })).rows[0];
  assert.ok(all.bars > base.bars, "all = the whole history");
});

// ── Relative to peers (fixed 2026-12-25: Optimize took the peers' median and never read it) ──
const sidesOf = (row: any) => row.configs.flatMap((c: any) => c.sides.filter((s: any) => s.signals > 0));

test("research-ma-cross, relative basis: returns are read against the peers' median; the target rate stays the name's own", async () => {
  const list = [{ ticker: "AAA", name: "Alpha", subsector: "Office" }, { ticker: "SOLO", name: "Solo", subsector: "Alone" }];
  const abs = await run({ list, settings: settingsFor(), datePreset: "10y", top: 9 });
  const rel = await run({ list, settings: settingsFor({ returnBasis: "relative" }), datePreset: "10y", top: 9 });
  assert.deepEqual([abs.rows.map((r: any) => r.peers), rel.rows.map((r: any) => [r.ticker, r.peers])], [[undefined, undefined], [["AAA", true], ["SOLO", false]]], "said only when asked: whether the name had peers");
  // AAA has a peer (BBB): its averages move, by label, and its target rates don't.
  const byKey = (row: any) => new Map(row.configs.flatMap((c: any) => c.sides.map((s: any) => [`${c.label}|${s.side}`, s])));
  const [a0, a1] = [byKey(abs.rows[0]), byKey(rel.rows[0])];
  let moved = 0;
  for (const [k, s] of a0) {
    const r = a1.get(k) as any;
    if (!r || !(s as any).signals) continue;
    assert.deepEqual(r.summary.hitRate, (s as any).summary.hitRate, `${k}: the target is the name's own path`);
    assert.deepEqual([r.summary.avgPeak, r.summary.avgTrough], [(s as any).summary.avgPeak, (s as any).summary.avgTrough]);
    if (Math.abs(r.summary.avgReturn["3M"] - (s as any).summary.avgReturn["3M"]) > 1e-6) moved++;
  }
  assert.ok(moved > 0, "the relative basis changes the average returns");
  // SOLO has no peer: its numbers are its own on either basis.
  assert.deepEqual(rel.rows[1].configs, abs.rows[1].configs);
});

test("research-ma-cross, relative basis: a name read against a peer with its own prices has no relative return, on daily, weekly and monthly bars", async () => {
  for (const frequency of ["daily", "weekly", "monthly"]) {
    const over = { returnBasis: "relative", frequency, timeframeMode: maCrossTimeframe(frequency) };
    const row = (await run({ list: [{ ticker: "T1", name: "Twin", subsector: "Twins" }], settings: settingsFor(over), datePreset: "all", top: 9 })).rows[0];
    assert.equal(row.peers, true);
    const sides = sidesOf(row);
    assert.ok(sides.length > 0, `${frequency}: signals to read`);
    for (const s of sides) {
      for (const h of FORWARD_HORIZONS) {
        // The benchmark sits on the daily bars the returns are read on: on weekly bars it used to sit on the weekly ones.
        assert.ok(Math.abs(s.summary.avgReturn[h.label] ?? 0) < 1e-9 && Math.abs(s.summary.medianReturn[h.label] ?? 0) < 1e-9, `${frequency} ${s.side} ${h.label}: ${s.summary.avgReturn[h.label]}`);
      }
    }
    // The same run on the absolute basis does move: the zeros above are the benchmark's doing.
    const own = (await run({ list: [{ ticker: "T1", name: "Twin", subsector: "Twins" }], settings: settingsFor({ frequency, timeframeMode: maCrossTimeframe(frequency) }), datePreset: "all", top: 9 })).rows[0];
    assert.ok(sidesOf(own).some((s: any) => Math.abs(s.summary.avgReturn["3M"]) > 1e-3), `${frequency}: its own returns aren't zero`);
  }
});

// ── The ROC optimizer's relative basis reads the same function, on the same daily bars ──
test("ROC, relative basis: the benchmark is on the daily bars in every frequency (weekly and monthly had none)", async () => {
  const [{ loadRocWork }, { runRocSweep }, ds, { defaultInputSelection }] = await Promise.all([
    import("@/lib/rocEngine"), import("@/lib/rocSweep"), import("@/lib/dataService"), import("@/lib/optimizerInputSeries"),
  ]);
  const dates = await ds.getDates();
  for (const frequency of ["daily", "weekly", "monthly"]) {
    const base = { mode: "basket", pairTickerA: "", pairTickerB: "", dateRange: { start: null, end: null }, inputSelection: defaultInputSelection, timeframeMode: maCrossTimeframe(frequency), frequency, peerLevel: "subsector" };
    const sweepOf = async (returnBasis: string) => {
      const w = await loadRocWork({ ticker: "T1", name: "Twin", subsector: "Twins" }, { ...base, returnBasis }, { dates, combinedBasket: null });
      assert.ok(w, `${frequency}: the name loads`);
      if (returnBasis === "relative") assert.equal(w.benchmarkBase?.length, w.rawCloses.length, `${frequency}: one benchmark value a daily bar`);
      else assert.equal(w.benchmarkBase, null);
      const out = await runRocSweep({ ...w, frequency, barMultiplier: frequency === "monthly" ? 21 : frequency === "weekly" ? 5 : 1, signalType: "zero_cross", returnMode: "threshold", bandMin: 0.05, bandMax: 0.1, targetReturn: 0.05, minHold: 0 });
      return (out?.configs ?? []).flatMap((c) => c.categories.filter((k) => k.summary.count > 0));
    };
    const rel = await sweepOf("relative");
    assert.ok(rel.length > 0, `${frequency}: signals to read`);
    for (const k of rel) for (const h of FORWARD_HORIZONS) assert.ok(Math.abs(k.summary.avgReturn[h.label]) < 1e-9, `${frequency} ${k.category} ${h.label}: ${k.summary.avgReturn[h.label]}`);
    assert.ok((await sweepOf("absolute")).some((k) => Math.abs(k.summary.avgReturn["3M"]) > 1e-3), `${frequency}: its own returns aren't zero`);
  }
});

// ── RSI Regime (server/alerts/research.ts "research-rsi-regime") ──
import fs from "node:fs";
import { RSI_REGIME_DEFAULTS as R, RSI_SIGNAL_MODES, rsiRegimeResample } from "@/lib/rsiRegimeDefaults";
import { RSI_PERIODS, OS_LEVELS, OB_LEVELS, RSI_CATEGORIES } from "@/lib/rsiRegimeSweep";

/** The settings research_optimize sends for RSI Regime: the page's defaults with what was asked. */
const rsiSettings = (over: Record<string, unknown> = {}) => ({
  runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: R.frequency, resampleMode: rsiRegimeResample(R.frequency),
  returnMode: R.returnMode, bandMin: R.bandMin, bandMax: R.bandMax, targetReturn: R.targetReturn, runSignalMode: R.signalMode, ...over,
});

test("the RSI Regime page opens on the range of the preset it shows as picked", () => {
  const page = fs.readFileSync("client/src/pages/RSIRegimeOptimizer.tsx", "utf8");
  assert.match(page, /useState<any>\(\(\) => createDateRangeFromPreset\(RSI_REGIME_DEFAULTS\.datePreset\)\)/, "10Y lit and ten years read (it opened on every bar since 2000)");
  assert.doesNotMatch(page, /createDateRange as any\)\(\)/);
  assert.deepEqual([...RSI_SIGNAL_MODES], ["zone", "transition"]);
  assert.deepEqual([rsiRegimeResample("weekly"), rsiRegimeResample("monthly"), rsiRegimeResample("weekly_on_daily"), rsiRegimeResample("daily")], ["weekly", "monthly", "daily", "daily"]);
});

test("every page that opens with a date preset lit reads that preset's range (five opened on every bar there was)", async () => {
  const dir = "client/src/pages";
  const checked: string[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".tsx"))) {
    const page = fs.readFileSync(`${dir}/${f}`, "utf8");
    const preset = /const \[datePreset, setDatePreset\] = useState(?:<[^>]*>)?\(([^)]+)\);/.exec(page)?.[1];
    const range = /const \[dateRange(?:, setDateRange)?\] = useState[^\n]*/.exec(page)?.[0];
    if (!preset || !range) continue;
    checked.push(f);
    // The Z-Score page's helper takes no argument: it is its own preset's range (lib/zscoreEngine DEFAULT_PRESET).
    if (range.includes("createDefaultDateRange()")) { assert.equal(preset, JSON.stringify((await import("@/lib/zscoreEngine")).DEFAULT_PRESET), f); continue; }
    assert.ok(new RegExp(`\\w\\)?\\(${preset.replace(/[.$]/g, "\\$&")}\\)`).test(range), `${f}: lit ${preset}, but its range is ${range.slice(range.indexOf("useState"))}`);
  }
  for (const must of ["SlowStochOptimizer.tsx", "TVAOptimizer.tsx", "HarsiOptimizer.tsx", "ComboOptimizer.tsx", "MomentumOptimizer.tsx", "RSIRegimeOptimizer.tsx", "Oscillators.tsx", "ROCOptimizer.tsx", "MACrossoverOptimizer.tsx", "ZScoreOptimizer.tsx"]) assert.ok(checked.includes(must), `${must} is read`);
  // The range itself: ten years to the day, as text the date boxes can show.
  const r = createDateRangeFromPreset("10y");
  assert.match(String(r.start), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(Number(String(r.end).slice(0, 4)) - Number(String(r.start).slice(0, 4)), 10);
});

test("research-rsi-regime: the optimizer's own run for each name, its zones and where the RSI stands", async () => {
  const run2 = (await import("../server/alerts/research")).RESEARCH["research-rsi-regime"] as (spec: any) => Promise<any>;
  const out = await run2({ list: [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "BBB", name: "Beta" }], settings: rsiSettings(), datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [3, [["AAA", false], ["NEW", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.equal(a.swept, RSI_PERIODS.length * OS_LEVELS.length * OB_LEVELS.length, "every period against every oversold and overbought level");
  assert.ok(a.bars > 2590 && a.bars < 2625, `ten years of daily bars (${a.bars})`);
  assert.ok(a.now.rsi > 0 && a.now.rsi < 100 && typeof a.now.signal === "string", "the RSI today and its reading");
  assert.equal(a.now.config, a.configs[0].label, "read on the name's best configuration, as the page reads it");
  assert.equal(a.configs.length, 2);
  assert.ok(a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore);
  for (const c of a.configs) {
    assert.match(c.label, /^RSI\((7|14|21)\) (20|25|30|35)\/(65|70|75|80)$/);
    // Zone mode: the five zones, each read the page's way.
    assert.deepEqual(c.sides.map((s: any) => [s.side, s.direction]), ["oversold", "neutral_low", "neutral", "neutral_high", "overbought"].map((z) => [z, RSI_CATEGORIES[z as "oversold"].direction]));
    assert.ok(c.sides.some((s: any) => s.signals > 0));
    for (const s of c.sides) {
      assert.equal(s.summary.count, s.signals);
      assert.equal(s.profiles, undefined);
      if (s.signals) for (const h of FORWARD_HORIZONS) assert.ok(s.summary.hitRate[h.label] >= 0 && s.summary.hitRate[h.label] <= 1);
    }
  }
  assert.ok(JSON.stringify(out).length < 30_000, "small enough to read");
});

test("research-rsi-regime: transitions, weekly bars and a harder target each change the run", async () => {
  const run2 = (await import("../server/alerts/research")).RESEARCH["research-rsi-regime"] as (spec: any) => Promise<any>;
  const one = async (over: Record<string, unknown>, preset = "10y") => (await run2({ list: [{ ticker: "AAA", name: "Alpha" }], settings: rsiSettings(over), datePreset: preset, top: 48 })).rows[0];
  const zone = await one({});
  const tr = await one({ runSignalMode: "transition" });
  assert.deepEqual(tr.configs[0].sides.map((s: any) => [s.side, s.direction]), ["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"].map((z) => [z, RSI_CATEGORIES[z as "oversold"].direction]));
  const wk = await one({ frequency: "weekly", resampleMode: rsiRegimeResample("weekly") });
  // The row's bars are the daily prices the returns are read on, whatever the RSI's bars; a weekly RSI signals less.
  const count = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + s.signals, 0), 0);
  assert.ok(count(wk) > 0 && count(wk) < count(zone), "weekly bars: fewer signals than daily");
  const reached = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + (s.summary.hitRate["6M"] ?? 0), 0), 0);
  assert.ok(reached(await one({ targetReturn: 0.5 })) < reached(zone), "fewer signals reach 50% than 5%");
  assert.ok((await one({}, "all")).bars > zone.bars, "all = the whole history");
});

// ── Oscillators (server/alerts/research.ts "research-oscillators"; lib/oscillatorsRun, moved out of the page) ──
import { OSCILLATORS_DEFAULTS as O, OSC_FAMILIES, STOCH_SIGNAL_MODES, STOCH_GRID, EWO_GRID, STOCH_PERIODS, SMOOTH_K_OPTIONS, SMOOTH_D_OPTIONS, OS_OPTIONS, OB_OPTIONS } from "@/lib/oscillatorsDefaults";

/** The settings research_optimize sends for Oscillators (the page's `runSettings`): its defaults with what was asked. */
const oscSettings = (over: Record<string, unknown> = {}) => ({
  frequency: O.frequency as string, stochSignalMode: O.stochSignalMode, closeOnly: false,
  returnMode: O.returnMode, bandMin: O.bandMin, bandMax: O.bandMax, targetReturn: O.targetReturn, minHold: O.minHold, hourly: false, ...over,
});

test("the Oscillators page reads its settings, grids and sweep from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/Oscillators.tsx", "utf8");
  assert.match(page, /useState<any>\(\(\) => bo\(OSCILLATORS_DEFAULTS\.datePreset\)\)/, "the page opens on the lit preset's range (it opened on every bar since 2000)");
  assert.match(page, /const sweep = runStochSweep\(priceData, runSettings, stochGrid, !!screen\);/, "the Stochastic sweep is the module's");
  assert.equal(page.split("pool.run(ewoTaskOf(label, ticker.name, priceData, runSettings, ewoGrid))").length - 1, 2, "both EWO branches hand their worker the module's task");
  // Nothing of the sweep is left behind to drift: no grid, no label and no forward profile of the Stochastic in the page.
  for (const gone of ["const STOCH_PERIODS", "const EWO_FAST_PARAMS", "const SIGNAL_LABELS", "const stochCfgLabel", "stochGrid.periods", "const ewoParams"]) assert.ok(!page.includes(gone), gone);
  assert.deepEqual([[...OSC_FAMILIES], [...STOCH_SIGNAL_MODES], O.subMode, O.stochSignalMode], [["stoch", "ewo"], ["cross_out_of_band", "k_crosses_d_in_zone"], "stoch", "cross_out_of_band"]);
  assert.deepEqual([EWO_GRID.fast.length, EWO_GRID.fast[0], EWO_GRID.fast.at(-1), EWO_GRID.slow.length, EWO_GRID.slow[0], EWO_GRID.slow.at(-1), EWO_GRID.thr], [50, 2, 100, 99, 4, 200, [0, 0.25, 0.5, 1, 1.5, 2]]);
});

test("research-oscillators, Stochastic: the page's sweep for each name, buy and sell sides, %K today", async () => {
  const runO = (await import("../server/alerts/research")).RESEARCH["research-oscillators"] as (spec: any) => Promise<any>;
  const out = await runO({ family: "stoch", list: [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }], settings: oscSettings(), datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.equal(a.swept, STOCH_PERIODS.length * SMOOTH_K_OPTIONS.length * SMOOTH_D_OPTIONS.length * OS_OPTIONS.length * OB_OPTIONS.length);
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1), `ten years of daily bars (${a.bars})`);
  assert.ok(a.now.value >= 0 && a.now.value <= 100 && typeof a.now.signal === "string", "%K today and its reading");
  assert.equal(a.now.config, a.configs[0].label, "read on the name's best configuration, which is listed first");
  assert.ok(a.configs.length === 2 && a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore);
  for (const c of a.configs) {
    assert.match(c.label, /^Stoch\((5|14|21),(1|3|5),(3|5)\) (15|20|25)\/(75|80|85)$/);
    assert.deepEqual(c.sides.map((s: any) => [s.side, s.direction, s.label]), [["buy", "buy", "Buy Signal"], ["sell", "sell", "Sell Signal"]]);
    for (const s of c.sides) {
      assert.ok(s.signals > 0 && s.summary.count === s.signals && s.profiles === undefined);
      for (const h of FORWARD_HORIZONS) assert.ok(s.summary.hitRate[h.label] >= 0 && s.summary.hitRate[h.label] <= 1);
    }
  }
  // What was asked changes the run.
  const one = async (over: Record<string, unknown>, preset = "10y") => (await runO({ family: "stoch", list: [{ ticker: "AAA", name: "Alpha" }], settings: oscSettings(over), datePreset: preset, top: 162 })).rows[0];
  const count = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + s.signals, 0), 0);
  const base = await one({});
  const wk = await one({ frequency: "weekly" });
  assert.ok(wk.bars > 500 && wk.bars < 530 && count(wk) < count(base), `weekly bars (${wk.bars}), fewer signals`);
  assert.notEqual(count(await one({ stochSignalMode: "k_crosses_d_in_zone" })), count(base), "the other signal reads other bars");
  assert.ok(count(await one({ minHold: 20 })) < count(base), "a minimum hold skips signals inside it");
  assert.match((await one({ closeOnly: true })).configs[0].label, /^Stoch close-only\(/);
  assert.ok((await one({}, "all")).bars > base.bars);
});

test("the moved Stochastic sweep and the nightly screen's own pass find the same signals for a configuration", async () => {
  const [eng, runMod, ds] = await Promise.all([import("@/lib/oscillatorsEngine"), import("@/lib/oscillatorsRun"), import("@/lib/dataService")]);
  const allDates = await ds.getDates();
  const priceData = (await eng.fetchOscTickerData("AAA", allDates, { pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y") }))!;
  let checked = 0;
  for (const frequency of ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]) for (const stochSignalMode of STOCH_SIGNAL_MODES) for (const closeOnly of [false, true]) {
    for (const [kLen, sk, sd, os, ob] of [[14, 3, 3, 20, 80], [5, 1, 3, 15, 75], [21, 5, 5, 25, 85]]) {
      // lib/oscillatorsEngine oscScreenFiring is the page's pass for one configuration, moved out earlier for the nightly alert.
      const theirs = eng.oscScreenFiring({ family: "stoch", kLen, sk, sd, os, ob, label: "x" } as any, priceData, { frequency, stochSignalMode, closeOnly });
      const mine = runMod.runStochSweep(priceData, oscSettings({ frequency, stochSignalMode, closeOnly }) as any, { periods: [kLen], smoothK: [sk], smoothD: [sd], os: [os], ob: [ob] }, true);
      assert.deepEqual(mine?.firing ?? null, theirs, `${frequency} ${stochSignalMode} closeOnly=${closeOnly} ${kLen},${sk},${sd} ${os}/${ob}`);
      // And the grid's own row for that configuration counts those signals (no minimum hold: every one is read).
      if (mine && theirs) {
        const cfg = runMod.runStochSweep(priceData, oscSettings({ frequency, stochSignalMode, closeOnly }) as any, STOCH_GRID)!.configs.find((c: any) => c.configKey === `${kLen}_${sk}_${sd}_${os}_${ob}`);
        assert.equal(Math.min(cfg.categories[0].summary.count + cfg.categories[1].summary.count, eng.MAX_HANDOFF_SIGNALS), theirs.signals.length, `${frequency} ${stochSignalMode} ${kLen},${sk},${sd} ${os}/${ob}: the grid's row counts the same signals`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 50, `${checked} configurations compared`);
});

test("research-oscillators, EWO: the kernels the page's worker runs, handed the page's own task", async () => {
  const runO = (await import("../server/alerts/research")).RESEARCH["research-oscillators"] as (spec: any) => Promise<any>;
  const [runMod, pool, eng, ds] = await Promise.all([import("@/lib/oscillatorsRun"), import("@/lib/workerPool"), import("@/lib/oscillatorsEngine"), import("@/lib/dataService")]);
  // The task is the page's: the daily kernel's for daily bars, the coarse one's with its variant and mode otherwise.
  const pd = (await eng.fetchOscTickerData("AAA", await ds.getDates(), { pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y") }))!;
  const params = { ewoFast: EWO_GRID.fast, ewoSlow: EWO_GRID.slow, ewoThresholdPct: EWO_GRID.thr, targetReturn: O.targetReturn, returnMode: O.returnMode, bandMin: O.bandMin, bandMax: O.bandMax, minHold: O.minHold };
  assert.deepEqual(runMod.ewoTaskOf("AAA", "Alpha", pd, oscSettings() as any, EWO_GRID), { type: "run", ticker: "AAA", name: "Alpha", closes: pd.closes, highs: pd.highs, lows: pd.lows, params });
  assert.deepEqual(runMod.ewoTaskOf("AAA", "Alpha", pd, oscSettings({ frequency: "monthly_on_daily" }) as any, EWO_GRID), { type: "coarse", variant: "wod", mode: "monthly", ticker: "AAA", name: "Alpha", closes: pd.closes, highs: pd.highs, lows: pd.lows, dates: pd.priceDates, params });
  assert.deepEqual([(runMod.ewoTaskOf("A", "A", pd, oscSettings({ frequency: "weekly" }) as any, EWO_GRID) as any).variant, (runMod.ewoTaskOf("A", "A", pd, oscSettings({ frequency: "weekly" }) as any, EWO_GRID) as any).mode], ["period", "weekly"]);
  assert.deepEqual((runMod.ewoTaskOf("A", "A", pd, oscSettings({ frequency: "hourly", hourly: true }) as any, EWO_GRID) as any).params.barsPerDay, 7, "hourly bars run the daily kernel, seven bars a day");
  // The run: every fast under every slow with each threshold, the best configurations, the EWO today.
  const grid = EWO_GRID.fast.reduce((n, f) => n + EWO_GRID.slow.filter((sl) => f < sl).length, 0) * EWO_GRID.thr.length;
  const out = await runO({ family: "ewo", list: [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }], settings: oscSettings(), datePreset: "10y", top: 2 });
  const a = out.rows[0];
  assert.deepEqual([out.rows.map((r: any) => [r.ticker, !!r.none]), a.swept], [[["AAA", false], ["NEW", true]], grid]);
  assert.ok(grid > 20_000, `${grid} configurations a name`);
  // The kernel's own answer for the same task: its best configuration is the one "now" is read on, listed first.
  const direct = await pool.runEwoDailyScan(runMod.ewoTaskOf("AAA", "Alpha", pd, oscSettings() as any, EWO_GRID) as any, () => false);
  assert.deepEqual([a.now.config, a.now.signal, a.now.value, a.configs[0].label, a.bestScore], [direct.bestConfigLabel, direct.currentSignal, direct.currentValue, direct.bestConfigLabel, direct.bestScore]);
  for (const c of a.configs) {
    assert.match(c.label, /^EWO\(\d+,\d+\) thr [\d.]+%$/);
    assert.deepEqual(c.sides.map((s: any) => s.direction), ["buy", "sell"]);
    for (const s of c.sides) assert.equal(s.profiles, undefined);
  }
  const wk = (await runO({ family: "ewo", list: [{ ticker: "AAA", name: "Alpha" }], settings: oscSettings({ frequency: "weekly" }), datePreset: "10y", top: 1 })).rows[0];
  assert.ok(wk.bars > 500 && wk.bars < 530, `weekly: the kernel's own weekly bars (${wk.bars})`);
  assert.ok(JSON.stringify(out).length < 12_000);
});

// ── ROC (server/alerts/research.ts "research-roc"; lib/rocEngine runRocItem, moved out of the page) ──
import { ROC_DEFAULTS as RD, ROC_PRESETS, ROC_SIGNAL_TYPES, rocTimeframe } from "@/lib/rocDefaults";
import { ZERO_CROSS_PERIODS, FAST_SLOW_PAIRS, THRESHOLD_VALUES, SLOPE_LOOKBACKS } from "@/lib/rocSweep";
import { ROC_SIGNAL_HANDLERS, SIGNAL_META } from "@/lib/rocSignalDetect";

/** The settings research_optimize sends for ROC (the page's `runSettings`): its defaults with what was asked. */
const rocSettings = (over: Record<string, unknown> = {}) => ({
  mode: "basket", pairTickerA: "", pairTickerB: "", hourlyRun: false, timeframeMode: rocTimeframe(RD.frequency), frequency: RD.frequency as string,
  returnBasis: RD.returnBasis as string, peerLevel: RD.peerLevel, signalType: RD.signalType, returnMode: RD.returnMode, bandMin: RD.bandMin, bandMax: RD.bandMax, targetReturn: RD.targetReturn, minHold: RD.minHold, ...over,
});

test("the ROC page reads its settings and its per-name run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8");
  assert.match(page, /const row = await runRocItem\(tickersToRun\[i\], runSettings, \{/, "the page's Optimize run is the module's");
  assert.match(page, /sweep: \(payload\) => sweepPool\.run<RocSweepResult>\(\{ type: "run", payload \}, \(\) => runRocSweep\(payload\)\)/, "on the page's own worker pool");
  // Nothing of the run is left behind to drift: the page builds no sweep payload and loads no prices for Optimize.
  const optimize = page.slice(page.indexOf("const runOptimize = useCallback"), page.indexOf("const runEvaluate = useCallback"));
  for (const gone of ["const payload: RocSweepPayload", "downsampleWeekly(", "benchmarkOnBars(", "getGroupMedianByIndex(", "loadHourlyOhlc(", "fetchTickerPriceData("]) assert.ok(!optimize.includes(gone), gone);
  for (const from of ["useState(ROC_DEFAULTS.minHold)", "useState(ROC_DEFAULTS.signalType)", "useState(ROC_DEFAULTS.targetReturn)", "useState(ROC_DEFAULTS.bandMin)", "useState(ROC_DEFAULTS.datePreset)", "createDateRangeFromPreset(ROC_DEFAULTS.datePreset)", 'useFrequency("roc", ROC_DEFAULTS.frequency', "rocTimeframe(frequency)"]) assert.ok(page.includes(from), from);
  // The signal types are the sweep's own words, and the presets ones the date range knows.
  assert.deepEqual([...ROC_SIGNAL_TYPES].sort(), Object.keys(ROC_SIGNAL_HANDLERS).sort());
  for (const p of ROC_PRESETS) assert.equal(typeof createDateRangeFromPreset(p).start, p === "all" ? "object" : "string");
  assert.deepEqual([RD.signalType, RD.minHold, RD.datePreset, RD.bandMin, RD.bandMax], ["zero_cross", 1, "10y", 0.03, 0.07]);
});

test("research-roc: the optimizer's own run for each name, its best configurations, both sides and the ROC today", async () => {
  const runR = (await import("../server/alerts/research")).RESEARCH["research-roc"] as (spec: any) => Promise<any>;
  const out = await runR({ list: [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }], settings: rocSettings(), datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]], "in the order asked; too little history or no prices is said, not dropped");
  const a = out.rows[0];
  assert.equal(a.swept, ZERO_CROSS_PERIODS.length, "a zero cross for every period");
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1), `ten years of daily bars (${a.bars})`);
  assert.ok(a.configs.length === 2 && a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore, "best first, and the first is the name's best");
  // Now: read on the best configuration, the rate of change over its period on the bars the run read.
  const p = a.configs[0].config.period as number;
  assert.equal(a.now.config, a.configs[0].label);
  const tail = series.AAA;
  assert.ok(Math.abs(a.now.roc - (tail.at(-1)! / tail.at(-1 - p)! - 1)) < 1e-6, `ROC(${p}) today is the last close against the close ${p} bars before`);
  assert.equal(a.now.signal, a.now.roc > 0 ? "ROC Above 0 (Bull)" : "ROC Below 0 (Bear)");
  assert.equal(a.now.slowRoc, undefined, "no slow period on a zero cross");
  for (const c of a.configs) {
    assert.match(c.label, /^ROC\(\d+\) cross 0$/);
    assert.deepEqual(c.sides.map((s: any) => [s.side, s.direction, s.label]), ["roc_zero_up", "roc_zero_down"].map((k) => [k, SIGNAL_META[k].direction, SIGNAL_META[k].label]));
    for (const s of c.sides) {
      assert.ok(s.signals > 0 && s.summary.count === s.signals && s.profiles === undefined && s.signalDates === undefined, "counts, no per-signal profiles or dates");
      for (const h of FORWARD_HORIZONS) assert.ok(s.summary.hitRate[h.label] >= 0 && s.summary.hitRate[h.label] <= 1);
    }
  }
  assert.equal(a.priceContext, undefined, "no price arrays");
  assert.ok(JSON.stringify(out).length < 12_000, "small enough to read");
});

test("research-roc: each signal type sweeps its own grid, and what was asked changes the run", async () => {
  const runR = (await import("../server/alerts/research")).RESEARCH["research-roc"] as (spec: any) => Promise<any>;
  const one = async (over: Record<string, unknown>, preset = "10y") => (await runR({ list: [{ ticker: "AAA", name: "Alpha", subsector: "Office" }], settings: rocSettings(over), datePreset: preset, top: 50 })).rows[0];
  const count = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + s.signals, 0), 0);
  const base = await one({});
  const grid: Record<string, number> = {
    zero_cross: ZERO_CROSS_PERIODS.length, threshold_cross: ZERO_CROSS_PERIODS.length * THRESHOLD_VALUES.length, threshold_reversion: ZERO_CROSS_PERIODS.length * THRESHOLD_VALUES.length,
    fast_slow_cross: FAST_SLOW_PAIRS.length, slope_curvature: ZERO_CROSS_PERIODS.length * SLOPE_LOOKBACKS.length,
  };
  for (const signalType of ROC_SIGNAL_TYPES) {
    const r = await one({ signalType });
    // The sweep leaves out a configuration with under three signals (a ±10% level on a short period is rarely crossed).
    assert.ok(r.swept <= grid[signalType] && r.swept >= grid[signalType] - 3, `${signalType}: its grid on ten years of bars, less the configurations that hardly signalled (${r.swept} of ${grid[signalType]})`);
    assert.ok(r.configs.every((c: any) => c.sides.reduce((n: number, x: any) => n + x.signals, 0) >= 3));
    assert.deepEqual(r.configs[0].sides.map((s: any) => s.side), [...ROC_SIGNAL_HANDLERS[signalType]], `${signalType}: its own sides, in the page's order`);
    assert.ok(r.configs.every((c: any) => c.config.signalType === signalType));
    assert.equal(typeof r.now.signal, "string");
    assert.equal(r.now.slowRoc !== undefined, signalType === "fast_slow_cross", `${signalType}: the slow rate of change only where there is a slow period`);
  }
  const wk = await one({ frequency: "weekly", timeframeMode: rocTimeframe("weekly") });
  assert.ok(wk.bars > 500 && wk.bars < 530 && count(wk) < count(base), `weekly bars (${wk.bars}), fewer signals`);
  assert.ok(count(await one({ minHold: 40 })) < count(base), "a minimum hold skips signals inside it");
  const reached = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + (s.summary.hitRate["6M"] ?? 0), 0), 0);
  assert.ok(reached(await one({ targetReturn: 0.5 })) < reached(base), "fewer signals reach 50% than 5%");
  assert.ok((await one({}, "all")).bars > base.bars, "all = the whole history");
  // The relative basis: said whether the name had peers; a twin read against its own prices has no relative return.
  const rel = await runR({ list: [{ ticker: "AAA", name: "Alpha", subsector: "Office" }, { ticker: "SOLO", name: "Solo", subsector: "Alone" }, { ticker: "T1", name: "Twin", subsector: "Twins" }], settings: rocSettings({ returnBasis: "relative" }), datePreset: "all", top: 8 });
  assert.deepEqual([rel.rows.map((r: any) => [r.ticker, r.peers]), base.peers], [[["AAA", true], ["SOLO", false], ["T1", true]], undefined]);
  for (const s of sidesOf(rel.rows[2])) for (const h of FORWARD_HORIZONS) assert.ok(Math.abs(s.summary.avgReturn[h.label] ?? 0) < 1e-9, `T1 ${s.side} ${h.label}`);
  assert.ok(sidesOf(rel.rows[0]).some((s: any) => Math.abs(s.summary.avgReturn["3M"]) > 1e-4), "a name with a real peer has a relative return");
  // On weekly and monthly bars too: the peers are found, and read on the daily bars the returns are read on.
  for (const frequency of ["weekly", "monthly"]) {
    const row = (await runR({ list: [{ ticker: "T1", name: "Twin", subsector: "Twins" }], settings: rocSettings({ returnBasis: "relative", frequency, timeframeMode: rocTimeframe(frequency) }), datePreset: "all", top: 8 })).rows[0];
    assert.equal(row.peers, true, `${frequency}: the name's peers are found`);
    const sides = sidesOf(row);
    assert.ok(sides.length > 0, `${frequency}: signals to read`);
    for (const s of sides) for (const h of FORWARD_HORIZONS) assert.ok(Math.abs(s.summary.avgReturn[h.label] ?? 0) < 1e-9, `${frequency} ${s.side} ${h.label}`);
  }
});

// ── Slow Stochastic (server/alerts/research.ts "research-slow-stoch"; the page's own load and sweep modules) ──
import { SLOW_STOCH_DEFAULTS as SD, SLOW_STOCH_GRID_SIZES, SLOW_STOCH_SIGNAL_KINDS, slowStochFreqKey } from "@/lib/slowStochDefaults";
import { STOCH_GRIDS as SLOW_GRIDS, countCombos } from "@/lib/slowStochSweep";

/** What research_optimize sends for Slow Stochastic: the page's defaults with what was asked. */
const slowSpec = (over: { settings?: Record<string, unknown>; opts?: Record<string, unknown>; gridSize?: string } = {}) => ({
  settings: { mode: "basket", frequency: SD.frequency as string, freqKey: slowStochFreqKey(SD.frequency), pairTickerA: "", pairTickerB: "", ...over.settings },
  opts: { kind: SD.signalKind as string, targetReturn: SD.targetReturn, returnMode: SD.returnMode, bandMin: SD.bandMin, bandMax: SD.bandMax, minHold: SD.minHold, ...over.opts },
  gridSize: over.gridSize ?? SD.gridSize,
});

test("the Slow Stochastic page reads its settings from the module a run elsewhere reads, and its run is the load and sweep modules", () => {
  const page = fs.readFileSync("client/src/pages/SlowStochOptimizer.tsx", "utf8");
  for (const from of ["useState<SignalKind>(SLOW_STOCH_DEFAULTS.signalKind)", "useState<GridSize>(SLOW_STOCH_DEFAULTS.gridSize)", "useState(SLOW_STOCH_DEFAULTS.datePreset)", "useState(SLOW_STOCH_DEFAULTS.targetReturn)", "useState(SLOW_STOCH_DEFAULTS.minHold)", "useState(SLOW_STOCH_DEFAULTS.closeOnly)", 'useFrequency("slowstoch", SLOW_STOCH_DEFAULTS.frequency', "slowStochFreqKey(frequency)"]) assert.ok(page.includes(from), from);
  assert.match(page, /const series: SeriesData \| null = await loadSlowStochSeries\(item, \{/);
  assert.match(page, /\(\) => runStochOptimizer\(item\.ticker, item\.name \?\? item\.ticker, s\.closes, s\.highs, s\.lows, itemOpts,/);
  assert.match(page, /const opts: OptimizerOptions = \{ kind: screen\?\.kind \?\? signalKind, grid: screenGrid \?\? STOCH_GRIDS\[gridSize\], targetReturn, returnMode, bandMin, bandMax, minHold,/);
  assert.deepEqual([[...SLOW_STOCH_SIGNAL_KINDS], [...SLOW_STOCH_GRID_SIZES].sort(), SD.signalKind, SD.gridSize, SD.minHold], [["kd_cross", "k_threshold", "kd_cross_in_zone"], Object.keys(SLOW_GRIDS).sort(), "kd_cross_in_zone", "deep", 1]);
});

test("research-slow-stoch: the page's sweep for each name, its grid, both sides, %K and %D today", async () => {
  const runS = (await import("../server/alerts/research")).RESEARCH["research-slow-stoch"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }];
  const out = await runS({ ...slowSpec(), list, datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.equal(a.swept, countCombos(SLOW_GRIDS.deep, "kd_cross_in_zone"), "the deep grid, every configuration");
  assert.equal(a.swept, 720);
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1), `ten years of daily bars (${a.bars})`);
  assert.ok(a.now.k >= 0 && a.now.k <= 100 && a.now.d >= 0 && a.now.d <= 100 && typeof a.now.signal === "string", "%K, %D and the reading today");
  assert.equal(a.now.config, a.configs[0].label, "read on the name's best configuration, which is listed first");
  assert.ok(a.configs.length === 2 && a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore);
  for (const c of a.configs) {
    assert.match(c.label, /^KD Zone\(\d+,\d+,\d+\) OB\d+\/OS\d+$/);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.direction, x.label]), [["buy", "buy", "Buy Signal"], ["sell", "sell", "Sell Signal"]]);
    assert.ok(c.signals >= c.sides.reduce((n: number, x: any) => n + x.signals, 0), "every signal found; a side counts the ones a minimum hold keeps");
    for (const x of c.sides) { assert.ok(x.summary.count === x.signals && x.profiles === undefined); if (x.signals) for (const h of FORWARD_HORIZONS) assert.ok(x.summary.hitRate[h.label] >= 0 && x.summary.hitRate[h.label] <= 1); }
  }
  assert.ok(JSON.stringify(out).length < 12_000, "small enough to read");
  // What was asked changes the run: each signal on each grid sweeps that grid, weekly bars, a minimum hold, closes only.
  const one = async (over: Parameters<typeof slowSpec>[0], preset = "10y") => (await runS({ ...slowSpec(over), list: list.slice(0, 1), datePreset: preset, top: 800 })).rows[0];
  const count = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, x: any) => m + x.signals, 0), 0);
  for (const kind of SLOW_STOCH_SIGNAL_KINDS) for (const gridSize of SLOW_STOCH_GRID_SIZES) {
    const r = await one({ opts: { kind }, gridSize });
    assert.equal(r.swept, countCombos(SLOW_GRIDS[gridSize], kind), `${kind} on ${gridSize}`);
    assert.equal(r.now.config, r.configs[0].label, `${kind} on ${gridSize}: the best first`);
  }
  const base = await one({ gridSize: "standard" });
  const wk = await one({ gridSize: "standard", settings: { frequency: "weekly", freqKey: "weekly" } });
  assert.ok(wk.bars > 500 && wk.bars < 530 && count(wk) < count(base), `weekly bars (${wk.bars}), fewer signals`);
  assert.ok(count(await one({ gridSize: "standard", opts: { minHold: 30 } })) < count(base), "a minimum hold skips signals inside it");
  assert.notEqual(count(await one({ gridSize: "standard", settings: { closeOnly: true } })), count(base), "on closes alone the Stochastic reads other bars");
  assert.ok((await one({ gridSize: "quick" }, "all")).bars > base.bars, "all = the whole history");
  await assert.rejects(() => runS({ ...slowSpec({ gridSize: "huge" }), list, datePreset: "10y", top: 1 }), /no Slow Stochastic grid "huge"/);
});

// ── TVA (server/alerts/research.ts "research-tva"; the page's own load and sweep modules) ──
import { TVA_DEFAULTS as TD, TVA_FREQS, TVA_SIGNAL_KEYS, tvaEnabledSignalTypes, tvaResample } from "@/lib/tvaDefaults";
import { SIGNAL_TYPES as TVA_TYPES, LENGTH_OPTIONS, SMO_OPTIONS, MULT_OPTIONS, THRESHOLD_OPTIONS, TOP_N, MIN_SIGNALS } from "@/lib/tvaSweep";

const tvaSpec = (over: { settings?: Record<string, unknown>; enabledSignalTypes?: string[]; targetReturn?: number } = {}) => ({
  settings: { runMode: "basket", resampleMode: tvaResample(TD.frequency), frequency: TD.frequency as string, pairTickerA: "", pairTickerB: "", ...over.settings },
  enabledSignalTypes: over.enabledSignalTypes ?? tvaEnabledSignalTypes(TD), targetReturn: over.targetReturn ?? TD.targetReturn,
});

test("the TVA page reads its settings from the module a run elsewhere reads, and its run is the load and sweep modules", () => {
  const page = fs.readFileSync("client/src/pages/TVAOptimizer.tsx", "utf8");
  for (const from of ["useState(TVA_DEFAULTS.includeRegime)", "useState(TVA_DEFAULTS.includeThreshold)", "useState(TVA_DEFAULTS.targetReturn)", "useState(TVA_DEFAULTS.datePreset)", 'useFrequency("tva", TVA_DEFAULTS.frequency, running, TVA_FREQS)', "tvaResample(frequency)", "tvaEnabledSignalTypes({ includeRegime, includeThreshold })"]) assert.ok(page.includes(from), from);
  assert.ok(!page.includes("const TVA_FREQS"), "the page keeps no list of its own");
  assert.match(page, /const work = await loadTvaWork\(entry, \{/);
  assert.match(page, /\(\) => runTvaSweep\(payload\),/);
  assert.deepEqual([[...TVA_SIGNAL_KEYS], tvaEnabledSignalTypes(TD), tvaEnabledSignalTypes({ includeRegime: false, includeThreshold: true }), [...TVA_FREQS]],
    [TVA_TYPES.map((t) => t.key), ["regime", "threshold_cross"], ["threshold_cross"], ["daily", "weekly", "monthly"]]);
  // "Bull / Bear Divergence" is gone from the page, the sweep and the lists: as the page defined it, bull pressure
  // less bear pressure is never under 0, so the two never crossed.
  assert.ok(!/[Dd]ivergence/.test(page) && !fs.readFileSync("client/src/lib/tvaSweep.ts", "utf8").includes("divergence"), "no divergence type left on the page or in the sweep");
});

test("research-tva: the page's sweep for each name, its six best, long and short sides, and why a name is skipped", async () => {
  const runT = (await import("../server/alerts/research")).RESEARCH["research-tva"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "NOVOL", name: "No volume" }, { ticker: "BBB", name: "Beta" }];
  const out = await runT({ ...tvaSpec(), list, datePreset: "10y", top: 20 });
  assert.deepEqual(out.rows.map((r: any) => [r.ticker, r.why ?? null]), [["AAA", null], ["NEW", "insufficient history"], ["NOVOL", "no volume (workbook or alert price store)"], ["BBB", null]], "a skipped name carries the page's own reason");
  const a = out.rows[0];
  const grid = LENGTH_OPTIONS.length * SMO_OPTIONS.length * MULT_OPTIONS.length;
  assert.ok(a.swept > 0 && a.swept <= grid * (2 + THRESHOLD_OPTIONS.length), `the configurations with ${MIN_SIGNALS} signals on a side (${a.swept})`);
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1));
  assert.ok(a.configs.length > 0 && a.configs.length <= TOP_N, `the sweep keeps ${TOP_N}`);
  assert.equal(a.now.config, a.configs[0].label);
  assert.ok(Number.isFinite(a.now.os) && Number.isFinite(a.now.bull) && Number.isFinite(a.now.bear));
  assert.equal(a.now.signal, a.now.os > 0 ? "BULL" : a.now.os < 0 ? "BEAR" : "FLAT");
  // The reading is the oscillator's sign on the best configuration: the module's own detection on the page's load says the same.
  const [tvaEng, tvaSw, fr2, ois2] = await Promise.all([import("@/lib/tvaEngine"), import("@/lib/tvaSweep"), import("@/lib/forwardReturns"), import("@/lib/optimizerInputSeries")]);
  const work = await tvaEng.loadTvaWork({ ticker: "AAA", name: "Alpha" }, { ...tvaSpec().settings, dateRange: fr2.createDateRangeFromPreset("10y"), variant: null } as any, { globalDates: [], combinedBasketDef: null });
  assert.ok(!("skip" in work) && ois2.defaultInputSelection.kind === "close");
  const direct = tvaSw.detectTvaSignals((work as any).workPrices, (work as any).workVolumes, a.configs[0].config);
  assert.deepEqual([a.now.os, a.now.bull, a.now.bear], [direct.currentOs, direct.currentBullP, direct.currentBearP].map((v) => +v.toPrecision(6)));
  const t1 = (await runT({ ...tvaSpec(), list: [{ ticker: "T1", name: "Twin" }], datePreset: "10y", top: 1 })).rows[0];
  assert.deepEqual([a.now.signal, t1.now.signal, t1.now.os < 0, t1.now.bull > 0], ["BULL", "BEAR", true, true], "read off the oscillator, not the bull pressure");
  for (let k = 1; k < a.configs.length; k++) assert.ok(a.configs[k - 1].score >= a.configs[k].score, "best first");
  for (const c of a.configs) {
    assert.ok(TVA_TYPES.some((t) => c.label.startsWith(`${t.label} · L=`)), c.label);
    assert.ok(c.sides.length >= 1 && c.sides.length <= 2);
    for (const x of c.sides) {
      assert.deepEqual([x.direction, x.label], [x.side === "long" ? "buy" : "sell", x.side]);
      assert.ok(x.signals >= MIN_SIGNALS && x.summary.count === x.signals && x.profiles === undefined);
    }
  }
  assert.ok(JSON.stringify(out).length < 30_000);
  // One signal type, weekly bars, a harder target.
  const one = async (over: Parameters<typeof tvaSpec>[0], preset = "10y") => (await runT({ ...tvaSpec(over), list: list.slice(0, 1), datePreset: preset, top: 6 })).rows[0];
  const regime = await one({ enabledSignalTypes: ["regime"] });
  assert.ok(regime.swept <= grid && regime.configs.every((c: any) => c.label.startsWith("Regime Flip · ") && c.config.signalType === "regime"));
  const thr = await one({ enabledSignalTypes: ["threshold_cross"] });
  assert.ok(thr.configs.every((c: any) => c.label.startsWith("Threshold Cross · ") && THRESHOLD_OPTIONS.includes(c.config.threshold)));
  const wk = await one({ settings: { frequency: "weekly", resampleMode: "weekly" } });
  assert.ok(wk.bars > 500 && wk.bars < 530, `weekly bars (${wk.bars})`);
  const reached = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, x: any) => m + (x.summary.hitRate["6M"] ?? 0), 0), 0);
  assert.ok(reached(await one({ enabledSignalTypes: ["regime"], targetReturn: 0.5 })) < reached(regime), "fewer signals reach 50% than 5%");
  assert.ok((await one({}, "all")).bars > a.bars, "all = the whole history");
});

// ── Dual MA (server/alerts/research.ts "research-dual-ma"; lib/dualMaEngine runDualMaItem, moved out of the page) ──
import { DUAL_MA_DEFAULT_CFG as DC, DUAL_MA_FREQS, DUAL_MA_FREQUENCY, DUAL_MA_GRID_SIZES } from "@/lib/dualMaDefaults";
import { GRID_CONFIGS as DUAL_GRIDS, barsPerYearFor, countGridCombos, paramsLabel, runBacktest } from "@/lib/dualMaSweep";

const dualSpec = (over: { settings?: Record<string, unknown>; gridSize?: string } = {}) => ({
  settings: { mode: "basket", pairTickerA: "", pairTickerB: "", frequency: DUAL_MA_FREQUENCY as string, topK: DC.topK, ...over.settings }, gridSize: over.gridSize ?? DC.gridSize,
});

test("the Dual MA page reads its configuration and its per-name run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/DualMAOptimizer.tsx", "utf8");
  assert.match(page, /const DEFAULT_CFG = DUAL_MA_DEFAULT_CFG;/);
  assert.match(page, /const row = await runDualMaItem\(tickerList\[i\], runSettings, \{/, "the page's Optimize run is the module's");
  assert.match(page, /\(\) => runDualMaSweep\(s, cfg, k, bpy, trade\),/, "on the page's own worker pool, with the module's search as its fallback");
  const optimize = page.slice(page.indexOf("const handleRun = useCallback"), page.indexOf("useOptimizerRunAll(handleRun)"));
  for (const gone of ["getYahooPairsRatio(", "loadSignalSeries(", "getWorkbookSeries(", "fetchTickerOHLCV", "resampleWeekly(", "barsPerYearFor("]) assert.ok(!optimize.includes(gone), gone);
  for (const from of ['useFrequency("dualma", DUAL_MA_FREQUENCY', '? ["daily"] : DUAL_MA_FREQS);']) assert.ok(page.includes(from), from);
  assert.deepEqual([[...DUAL_MA_GRID_SIZES].sort(), DC.gridSize, DC.topK, [...DUAL_MA_FREQS]], [Object.keys(DUAL_GRIDS).sort(), "quick", 10, ["daily", "weekly", "monthly"]]);
});

test("research-dual-ma: the page's grid search for each name, its best by Sharpe, and the best one's position today", async () => {
  const runD = (await import("../server/alerts/research")).RESEARCH["research-dual-ma"] as (spec: any) => Promise<any>;
  const [eng, ois] = await Promise.all([import("@/lib/dualMaEngine"), import("@/lib/optimizerInputSeries")]);
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }];
  const out = await runD({ ...dualSpec(), list, top: 3 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [3, [["AAA", false], ["NEW", false], ["GONE", true]]], "the page takes a name with 50 bars");
  const a = out.rows[0];
  assert.deepEqual([a.grid, a.kept, a.configs.length], [countGridCombos(DUAL_GRIDS.quick), DC.topK, 3]);
  assert.ok(a.bars === series.AAA.length && a.from === axis[0] && a.to === axis.at(-1), "every bar there is: the page has no date range");
  for (let k = 1; k < a.configs.length; k++) assert.ok(a.configs[k - 1].stats.sharpe >= a.configs[k].stats.sharpe, "best Sharpe first");
  // Each configuration's numbers are the backtest's own, on the series the page's Screen loads for the name.
  const s = (await eng.loadDualMaSeries("AAA", { inputSelection: ois.defaultInputSelection, dateRange: ois.createDateRange(), frequency: "daily" }))!;
  const six = (v: number) => +v.toPrecision(6);
  for (const c of a.configs) {
    assert.equal(c.label, paramsLabel(c.config));
    assert.equal(c.config.maOpts, undefined);
    const direct = runBacktest(s.prices, c.config, barsPerYearFor("daily"));
    assert.deepEqual(c.stats, Object.fromEntries(Object.entries(direct.stats).map(([k, v]) => [k, v === Infinity ? "inf" : Number.isFinite(v) ? six(v as number) : null])), c.label);
    assert.ok(c.stats.nTrades > 0 && c.stats.hitRate >= 0 && c.stats.hitRate <= 1 && c.stats.maxDD <= 0 && c.stats.timeInMarket > 0 && c.stats.timeInMarket <= 1);
  }
  // Now: the best configuration's open position and last entry, as the page's Screen reads them.
  const best = runBacktest(s.prices, a.configs[0].config, barsPerYearFor("daily"));
  const pos = best.position[s.prices.length - 1];
  const last = best.trades.at(-1)!;
  assert.deepEqual(a.now, { config: a.configs[0].label, position: pos === 1 ? "long" : pos === -1 ? "short" : null, lastEntry: { side: last.side, date: s.dates[last.entryIdx], barsAgo: s.prices.length - 1 - last.entryIdx } });
  assert.ok(JSON.stringify(out).length < 12_000);
  // The grids, weekly and monthly bars, and a name too short for monthly bars.
  const one = async (over: Parameters<typeof dualSpec>[0], ticker = "AAA") => (await runD({ ...dualSpec(over), list: [{ ticker, name: ticker }], top: 1 })).rows[0];
  const std = await one({ gridSize: "standard" });
  assert.equal(std.grid, countGridCombos(DUAL_GRIDS.standard));
  assert.ok(std.configs[0].stats.sharpe >= a.configs[0].stats.sharpe, "a wider grid's best is at least the narrower one's");
  const wk = await one({ settings: { frequency: "weekly" } });
  assert.ok(wk.bars > 660 && wk.bars < 700 && wk.now, `weekly bars over the whole history (${wk.bars})`);
  assert.ok((await one({ settings: { frequency: "monthly" } })).bars > 150);
  assert.equal((await one({ settings: { frequency: "monthly" } }, "NEW")).none, true, "under 24 monthly bars");
  await assert.rejects(() => runD({ ...dualSpec({ gridSize: "huge" }), list, top: 1 }), /no Dual MA grid "huge"/);
});

// ── HARSI (server/alerts/research.ts "research-harsi"; lib/harsiSweep runHarsiSweep, moved out of the page's worker) ──
import { GRID_PRESETS as HARSI_GRIDS, GRID_SIZES as HARSI_SIZES, HARSI_DEFAULTS as HD, SIGNAL_KINDS as HARSI_KINDS, countCombos as harsiCombos, harsiResample } from "@/lib/harsiDefaults";

const harsiSpec = (over: { settings?: Record<string, unknown>; params?: Record<string, unknown>; gridSize?: string } = {}) => ({
  settings: { runMode: "basket", frequency: HD.frequency as string, resampleMode: harsiResample(HD.frequency), pairTickerA: "", pairTickerB: "", ...over.settings },
  params: { kind: HD.signalKind, rsiSmoothed: HD.rsiSmoothed, candleSmoothing: HD.candleSmoothing, stochFit: HD.stochFit, targetReturn: HD.targetReturn, returnMode: HD.returnMode, bandMin: HD.bandMin, bandMax: HD.bandMax, minHold: HD.minHold, ...over.params },
  gridSize: over.gridSize ?? HD.gridSize,
});

test("the HARSI page and its worker read the sweep, the grids and the settings from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/HarsiOptimizer.tsx", "utf8");
  const worker = fs.readFileSync("client/src/workers/harsiOptimizer.worker.ts", "utf8");
  assert.match(worker, /const result = runHarsiSweep\(msg, \(configsDone, configsTotal\) => \(self as any\)\.postMessage\(\{ type: "progress", id: msg\.id, configsDone, configsTotal \}\)\);/);
  for (const gone of ["harsiCompute", "computeForwardProfile", "function run(", "detectRsiThresholdSignals"]) assert.ok(!worker.includes(gone), `the worker keeps no kernel of its own: ${gone}`);
  for (const gone of ["const GRID_PRESETS", "function countCombos", "const SIGNAL_KINDS", "const GRID_SIZES ="]) assert.ok(!page.includes(gone), gone);
  for (const from of ["useState(HARSI_DEFAULTS.signalKind)", "useState(HARSI_DEFAULTS.gridSize)", "useState(HARSI_DEFAULTS.rsiSmoothed)", "useState(HARSI_DEFAULTS.candleSmoothing)", "useState(HARSI_DEFAULTS.stochFit)", "useState(HARSI_DEFAULTS.minHold)", "useState(HARSI_DEFAULTS.datePreset)", 'useFrequency("harsi", HARSI_DEFAULTS.frequency', "harsiResample(frequency)", "grid: screen?.grid ?? GRID_PRESETS[gridSize],"]) assert.ok(page.includes(from), from);
  assert.match(page, /const data: any = await loadHarsiItemData\(ticker, \{/);
  assert.deepEqual([[...HARSI_KINDS], [...HARSI_SIZES], Object.keys(HARSI_GRIDS), HD.signalKind, HD.gridSize], [["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"], ["quick", "standard", "deep"], ["quick", "standard", "deep"], "rsi_threshold", "deep"]);
  assert.deepEqual([harsiCombos(HARSI_GRIDS.deep, "rsi_threshold"), harsiCombos(HARSI_GRIDS.deep, "ha_flip"), harsiCombos(HARSI_GRIDS.deep, "stoch_kd_cross"), harsiCombos(HARSI_GRIDS.deep, "composite")], [448, 210, 12096, 36288]);
});

test("research-harsi: the worker's kernel for each name, its grid, both sides, and the RSI and Stochastic today", async () => {
  const runH = (await import("../server/alerts/research")).RESEARCH["research-harsi"] as (spec: any) => Promise<any>;
  const [hEng, hSw, ds, pv] = await Promise.all([import("@/lib/harsiEngine"), import("@/lib/harsiSweep"), import("@/lib/dataService"), import("@/lib/priceVariant")]);
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }];
  const out = await runH({ ...harsiSpec(), list, datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.equal(a.swept, harsiCombos(HARSI_GRIDS.deep, "rsi_threshold"), "the deep grid, every configuration");
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1), `ten years of daily bars (${a.bars})`);
  assert.ok(a.configs.length === 2 && a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore && a.now.config === a.configs[0].label);
  for (const c of a.configs) {
    assert.match(c.label, /^CL\d+ RSI\d+ OB\d+\/OS-\d+$/);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.direction, x.label]), [["buy", "buy", "Buy Signal"], ["sell", "sell", "Sell Signal"]]);
    for (const x of c.sides) assert.ok(x.summary.count === x.signals && x.profiles === undefined);
  }
  // "Now" is the kernel's own, on the data the page's loader gives: the same call, read directly.
  const data = (await hEng.loadHarsiItemData({ ticker: "AAA" } as any, { ...harsiSpec().settings, dateRange: createDateRangeFromPreset("10y"), variant: pv.priceVariantOf({ kind: "close", series: "close" }) } as any, { dates: await ds.getDates(), combinedBasket: null }))!;
  const direct: any = hSw.runHarsiSweep({ type: "run", ticker: "AAA", name: "Alpha", closes: data.closes, highs: data.highs, lows: data.lows, params: { ...harsiSpec().params, grid: HARSI_GRIDS.deep } });
  assert.deepEqual(a.now, { config: [...direct.configs].sort((x: any, y: any) => y.bestScore - x.bestScore)[0].configLabel, signal: direct.currentSignal, rsi: direct.currentRsi, k: direct.currentStochK, d: direct.currentStochD, haClose: direct.currentHaClose });
  assert.ok(a.now.rsi >= -50 && a.now.rsi <= 50, "the RSI is centred on 0");
  assert.ok(JSON.stringify(out).length < 12_000);
  // Every signal sweeps its own grid (the quick one, and the two light ones on the deep one too); the best is first.
  const one = async (over: Parameters<typeof harsiSpec>[0], preset = "10y") => (await runH({ ...harsiSpec(over), list: list.slice(0, 1), datePreset: preset, top: 500 })).rows[0];
  const count = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, x: any) => m + x.signals, 0), 0);
  for (const kind of HARSI_KINDS) {
    const r = await one({ params: { kind }, gridSize: "quick" });
    assert.equal(r.swept, harsiCombos(HARSI_GRIDS.quick, kind), `${kind} on quick`);
    assert.equal(r.now.config, r.configs[0].label, `${kind}: read on the best configuration`);
  }
  assert.equal((await one({ params: { kind: "ha_flip" } })).swept, 210);
  assert.equal((await one({ params: { kind: "ha_flip" }, gridSize: "quick" })).now.signal.match(/^(Green|Red|Flat)$/)?.length, 2, "a flip run reads the candle's colour");
  const base = await one({ gridSize: "standard" });
  const wk = await one({ gridSize: "standard", settings: { frequency: "weekly", resampleMode: "weekly" } });
  assert.ok(wk.bars > 500 && wk.bars < 530 && count(wk) < count(base), `weekly bars (${wk.bars}), fewer signals`);
  assert.ok(count(await one({ gridSize: "standard", params: { minHold: 30 } })) < count(base), "a minimum hold skips signals inside it");
  assert.ok((await one({ gridSize: "quick" }, "all")).bars > base.bars);
  await assert.rejects(() => runH({ ...harsiSpec({ gridSize: "huge" }), list, datePreset: "10y", top: 1 }), /no HARSI grid "huge"/);
});

// ── Z-Score (server/alerts/research.ts "research-zscore"; lib/zscoreEngine runZscoreItem, moved out of the page) ──
import { ZSCORE_DEFAULTS as ZD, Z_SIGNAL_TYPES, Z_TRANSFORMS, zFreqKey } from "@/lib/zscoreDefaults";
import { CANDIDATE_WINDOWS, CANDIDATE_D, standardizedSignal } from "@/lib/zscoreSweep";
import { DATE_PRESETS as Z_PRESETS, DEFAULT_PRESET as Z_PRESET } from "@/lib/zscoreEngine";

const zSettings = (over: Record<string, unknown> = {}) => ({
  mode: "basket", pairTickerA: "", pairTickerB: "", selectedMetric: ZD.selectedMetric, freqKey: zFreqKey(ZD.frequency), frequency: ZD.frequency as string,
  buyThreshold: ZD.buyThreshold, sellThreshold: ZD.sellThreshold, targetReturn: ZD.targetReturn, band: null, signalType: ZD.signalType as string, transform: ZD.transform as string, ...over,
});

test("the Z-Score page reads its settings and its per-name run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/ZScoreOptimizer.tsx", "utf8");
  assert.match(page, /const row = await runZscoreItem\(tickerList\[si\], runSettings, \{/, "the page's Optimize run is the module's");
  assert.match(page, /sweep: \(payload\) => sweepPool\.run<WindowResult\[\]>\(\{ type: "run", payload \}, \(\) => runZscoreSweep\(payload\)\)/);
  const optimize = page.slice(page.indexOf("const runOptimizer = useCallback"), page.indexOf("useOptimizerRunAll(runOptimizer)"));
  for (const gone of ["getTickerSlim(", "priceOnlyZSeries(", "getYahooPairsRatio(", "resampleWeekly(", "const payload: ZscoreSweepPayload", "metricSign("]) assert.ok(!optimize.includes(gone), gone);
  for (const from of ["useState(ZSCORE_DEFAULTS.selectedMetric)", "useState<TransformKind>(ZSCORE_DEFAULTS.transform)", "useState(ZSCORE_DEFAULTS.buyThreshold)", "useState(ZSCORE_DEFAULTS.sellThreshold)", "(ZSCORE_DEFAULTS.signalType)", "useState(ZSCORE_DEFAULTS.targetReturn)", "useState(ZSCORE_DEFAULTS.datePreset)", "createDateRangeFromPreset(ZSCORE_DEFAULTS.datePreset)", 'useFrequency("zs", ZSCORE_DEFAULTS.frequency', "zFreqKey(frequency)"]) assert.ok(page.includes(from), from);
  // The transforms are the page's menu, and the opening preset one of the page's own.
  assert.equal(ZD.datePreset, Z_PRESET, "the opening preset is the engine's own (the defaults module can't import it: types only)");
  const menu = [...page.slice(page.indexOf('<option value="none">None (Z-Score)</option>') - 200).matchAll(/<option value="([a-z]+)">/g)].map((m) => m[1]);
  for (const t of Z_TRANSFORMS) assert.ok(menu.includes(t), `the page offers ${t}`);
  assert.deepEqual([[...Z_SIGNAL_TYPES], ZD.datePreset, Z_PRESETS.some((x) => x.value === ZD.datePreset), ZD.selectedMetric, ZD.buyThreshold, ZD.sellThreshold], [["breakout", "reversion", "both"], Z_PRESET, true, "P/FFO LTM", -2, 2]);
});

test("research-zscore: every window for each name, its buy and sell crossings, and the page's best window first", async () => {
  const runZ = (await import("../server/alerts/research")).RESEARCH["research-zscore"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }];
  const out = await runZ({ list, settings: zSettings(), datePreset: "10y", top: 20 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.deepEqual([a.swept, a.configs.map((w: any) => w.window).sort((x: number, y: number) => x - y)], [CANDIDATE_WINDOWS.length, [...CANDIDATE_WINDOWS]], "every window fits ten years of bars");
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1));
  assert.deepEqual([a.configs[0].window, a.configs[0].score], [a.bestWindow, a.bestScore], "the page's best window leads");
  for (let k = 1; k < a.configs.length; k++) assert.ok(a.configs[k - 1].score >= a.configs[k].score);
  for (const w of a.configs) {
    assert.deepEqual(w.sides.map((x: any) => [x.side, x.direction, x.label]), [["buy_breakout", "buy", "Buy (breakout)"], ["sell_breakout", "sell", "Sell (breakout)"]]);
    for (const x of w.sides) assert.ok(x.summary.count === x.signals && x.profiles === undefined);
    assert.equal(w.d, undefined, "no frac-diff order without that transform");
  }
  // A window's buys are the bars its z-score fell through the buy level: counted here from the metric itself.
  const metric = series.AAA.map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(-a.bars);
  for (const w of a.configs.slice(0, 3)) {
    const zs = standardizedSignal(metric, w.window, "none", 0.4);
    let buys = 0, sells = 0;
    for (let i = 1; i < zs.length; i++) { const p = zs[i - 1], z = zs[i]; if (p == null || z == null) continue; if (p >= ZD.buyThreshold && z < ZD.buyThreshold) buys++; if (p <= ZD.sellThreshold && z > ZD.sellThreshold) sells++; }
    assert.deepEqual(w.sides.map((x: any) => x.signals), [buys, sells], `window ${w.window}`);
  }
  assert.ok(JSON.stringify(out).length < 40_000);
  // What was asked changes the run.
  const one = async (over: Record<string, unknown>, preset = "10y", ticker = "AAA") => (await runZ({ list: [{ ticker, name: ticker }], settings: zSettings(over), datePreset: preset, top: 20 })).rows[0];
  const both = await one({ signalType: "both" });
  assert.deepEqual(both.configs[0].sides.map((x: any) => [x.side, x.direction]), [["buy_breakout", "buy"], ["sell_breakout", "sell"], ["buy_reversion", "buy"], ["sell_reversion", "sell"]]);
  const rev = await one({ signalType: "reversion" });
  assert.deepEqual(rev.configs[0].sides.map((x: any) => x.side), ["buy_reversion", "sell_reversion"]);
  const byWindow = (r: any) => new Map(r.configs.map((w: any) => [w.window, w]));
  for (const [win, w] of byWindow(both)) assert.deepEqual([(w as any).sides[2].signals, (w as any).sides[3].signals], (byWindow(rev).get(win) as any).sides.map((x: any) => x.signals), `window ${win}: "both" reads the reversions a reversion run reads`);
  // A yield is turned over: its cheap side is a high yield, so its signals aren't the multiple's.
  const yieldRun = await one({ selectedMetric: "Dividend Yield" });
  assert.ok(yieldRun.swept === CANDIDATE_WINDOWS.length && JSON.stringify(yieldRun.configs) !== JSON.stringify(a.configs));
  assert.equal((await one({ selectedMetric: "No Such Metric" })).none, true, "a metric the name hasn't is a skipped name");
  const fd = await one({ transform: "fracdiff" });
  assert.ok(fd.configs.every((w: any) => CANDIDATE_D.includes(w.d)), "the frac-diff order each window settled on");
  const wk = await one({ frequency: "weekly", freqKey: "weekly" });
  assert.ok(wk.swept < CANDIDATE_WINDOWS.length && wk.configs.every((w: any) => w.window <= 0.8 * 530), `weekly bars: the windows that fit (${wk.swept})`);
  const tight = await one({ buyThreshold: -1, sellThreshold: 1 });
  const count = (r: any) => r.configs.reduce((n: number, w: any) => n + w.sides.reduce((m: number, x: any) => m + x.signals, 0), 0);
  assert.ok(count(tight) > count(a), "nearer levels are crossed more often");
  assert.ok((await one({}, "all")).bars > a.bars, "all = the whole history");
  // Scores are whole numbers, so windows tie: the page's best is the last of equal scores, and it still leads.
  let tiedAtTheTop = 0;
  for (const ticker of ["AAA", "BBB", "T1", "SOLO"]) for (const over of [{}, { signalType: "both" }, { signalType: "reversion" }, { buyThreshold: -1, sellThreshold: 1 }, { targetReturn: 0.5 }, { frequency: "monthly", freqKey: "monthly" }]) {
    const r = await one(over, "10y", ticker);
    assert.equal(r.configs[0].window, r.bestWindow, `${ticker} ${JSON.stringify(over)}`);
    if (r.configs[1] && r.configs[1].score === r.configs[0].score) tiedAtTheTop++;
  }
  assert.ok(tiedAtTheTop > 0, "at least one of these runs ties at the top");
});

// ── Momentum (server/alerts/research.ts "research-momentum"; lib/momentumEngine runMomentumItem, moved out of the page) ──
import { MOMENTUM_DEFAULTS as MD, MOM_BUY_CATEGORIES, momConfigLabel, momFreqKey } from "@/lib/momentumDefaults";
import { MOMENTUM_HORIZONS, REVISION_HORIZONS, SIGNAL_CATEGORY_META as MOM_CLASSES } from "@/lib/momentumSweep";

const momSettings = (over: Record<string, unknown> = {}) => ({
  runMode: "basket", pairTickerA: "", pairTickerB: "", inputSelection: MD.inputSelection, frequency: MD.frequency as string, freqKey: momFreqKey(MD.frequency),
  selectedRevMetric: MD.selectedRevMetric, rollAdj: MD.rollAdjust, momThreshold: MD.momThreshold, revThreshold: MD.revThreshold,
  returnMode: MD.returnMode, bandMin: MD.bandMin, bandMax: MD.bandMax, targetReturn: MD.targetReturn, minHold: MD.minHold, ...over,
});

test("the Momentum page reads its settings and its per-name run from the modules a run elsewhere reads", async () => {
  const page = fs.readFileSync("client/src/pages/MomentumOptimizer.tsx", "utf8");
  assert.match(page, /const row = await runMomentumItem\(tickersToRun\[s\], runSettings, \{/, "the page's Optimize run is the module's");
  assert.match(page, /sweep: \(payload\) => sweepPool\.run<MomentumSweepResult>\(\{ type: "run", payload \}, \(\) => runMomentumSweep\(payload\)\)/);
  const optimize = page.slice(page.indexOf("const runOptimizer = useCallback"), page.indexOf("useOptimizerRunAll(runOptimizer)"));
  for (const gone of ["loadRevisionValues(", "signalOntoAxis(", "isPriceOnlyName(", "const payload: MomentumSweepPayload", "fetchWorkbookSeriesForTicker("]) assert.ok(!optimize.includes(gone), gone);
  for (const from of ["useState(MOMENTUM_DEFAULTS.selectedRevMetric)", "useState(MOMENTUM_DEFAULTS.momThreshold)", "useState(MOMENTUM_DEFAULTS.revThreshold)", "useState(MOMENTUM_DEFAULTS.minHold)", "useState(MOMENTUM_DEFAULTS.targetReturn)", "useState(MOMENTUM_DEFAULTS.datePreset)", 'usePersistedState<any>("momentum-input-selection", MOMENTUM_DEFAULTS.inputSelection)', 'useFrequency("mom", MOMENTUM_DEFAULTS.frequency', "momFreqKey(frequency)", "=> momConfigLabel(c);"]) assert.ok(page.includes(from), from);
  assert.ok(!page.includes("const MOM_BUY_CATEGORIES"), "the buy classes are the module's");
  // The app-wide roll switch's own default is the module's (no storage here: its default).
  assert.equal((await import("@/lib/attribution")).getRollAdjust(), MD.rollAdjust);
  assert.deepEqual([[...MOM_BUY_CATEGORIES].sort(), Object.keys(MOM_CLASSES).length, MD.selectedRevMetric, MD.momThreshold, MD.revThreshold, MD.minHold], [["momentum_buy", "oversold_quality", "reversal_buy"], 6, "FFO FY2", 0.2, 0.02, 0]);
});

test("research-momentum: each name's classes by look-back, with and without the estimate, and the class it is in today", async () => {
  const runM = (await import("../server/alerts/research")).RESEARCH["research-momentum"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }];
  const out = await runM({ list, settings: momSettings(), datePreset: "10y", top: 2 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none])], [4, [["AAA", false], ["NEW", true], ["GONE", true], ["BBB", false]]]);
  const a = out.rows[0];
  assert.deepEqual([a.swept, a.revisions], [MOMENTUM_HORIZONS.length * REVISION_HORIZONS.length, true], "every momentum look-back with every revision look-back");
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1));
  assert.ok(a.configs.length === 2 && a.configs[0].score >= a.configs[1].score && a.configs[0].score === a.bestScore);
  assert.deepEqual([a.now.config, MOM_CLASSES[a.configs[0].best].label], [a.configs[0].label, a.bestCategory]);
  assert.ok(a.now.signal === "None" || Object.values(MOM_CLASSES).some((c) => c.label === a.now.signal), a.now.signal);
  for (const c of a.configs) {
    assert.equal(c.label, momConfigLabel(c.config));
    assert.match(c.label, /^Mom (1M|3M|6M|1Y) × Rev (21|42|63)d \(FFO FY2\)$/);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.direction, x.label]), Object.keys(MOM_CLASSES).map((k) => [k, MOM_BUY_CATEGORIES.includes(k) ? "buy" : "sell", MOM_CLASSES[k].label]));
    for (const x of c.sides) assert.ok(x.summary.count === x.signals && x.profiles === undefined && x.entries === undefined, "counts, no per-signal profiles or entries");
    assert.ok(c.sides.some((x: any) => x.signals > 0));
  }
  assert.ok(JSON.stringify(out).length < 30_000);
  // Without the estimate: one configuration a momentum look-back, and no class that needs a revision.
  const one = async (over: Record<string, unknown>, preset = "10y") => (await runM({ list: list.slice(0, 1), settings: momSettings(over), datePreset: preset, top: 12 })).rows[0];
  const bare = await one({ selectedRevMetric: "No Such Estimate" });
  assert.deepEqual([bare.swept, bare.revisions], [MOMENTUM_HORIZONS.length, false]);
  const signals = (r: any, cls: string) => r.configs.reduce((n: number, c: any) => n + (c.sides.find((x: any) => x.side === cls)?.signals ?? 0), 0);
  for (const needsRevision of ["momentum_sell", "reversal_sell", "oversold_quality", "value_trap"]) assert.equal(signals(bare, needsRevision), 0, `${needsRevision} needs a revision`);
  const full = await one({});
  assert.ok(signals(full, "value_trap") + signals(full, "oversold_quality") + signals(full, "momentum_sell") + signals(full, "reversal_sell") > 0, "with the estimate, the revision classes are entered");
  // What was asked changes the run.
  const all = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, x: any) => m + x.signals, 0), 0);
  assert.notEqual(all(await one({ momThreshold: 0.05 })), all(full), "a narrower share of the year counts fewer bars as top or bottom");
  assert.notEqual(signals(await one({ revThreshold: 0.5 }), "value_trap"), signals(full, "value_trap"), "a revision has to be larger to count");
  const wk = await one({ frequency: "weekly", freqKey: "weekly" });
  assert.ok(wk.swept === 12 && all(wk) < all(full), "weekly bars: fewer entries");
  assert.ok((await one({}, "all")).bars > full.bars, "all = the whole history");
});

// ── Combo (server/alerts/research.ts "research-combo"; lib/comboEngine runComboItem, moved out of the page) ──
import { COMBO_DEFAULTS as CD, COMBO_DIRECTIONS, COMBO_HORIZONS, COMBO_MAX_FILTERS, COMBO_RANK_BY, comboResample } from "@/lib/comboDefaults";
import { buildTriggers, buildFilters, computeIndicators, detectTriggerSignals, evalFilterCondition, runComboSweep } from "@/lib/comboSweep";
import { comboScoreWeights, loadComboInput, runComboItem } from "@/lib/comboEngine";
import { RANK_BY_OPTIONS, getScoreWeights } from "@/lib/forwardReturns";
import { clipArraysByDateRange } from "@/lib/clipArraysByDateRange";
import { defaultInputSelection } from "@/lib/optimizerInputSeries";

const comboSettings = (over: Record<string, unknown> = {}) => ({
  runMode: "basket", pairTickerA: "", pairTickerB: "", frequency: CD.frequency as string, resampleMode: comboResample(CD.frequency),
  direction: CD.direction as string, minSignals: CD.minSignals, maxFilters: CD.maxFilters, minLift: CD.minLift, topN: CD.topN,
  horizon: CD.horizon as string, targetReturn: CD.targetReturn, minHold: CD.minHold, ...over,
});

test("the Combo page reads its settings and its per-name run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/ComboOptimizer.tsx", "utf8");
  assert.match(page, /const row = await runComboItem\(tickerList\[idx\], runSettings, \{/, "the page's Optimize run is the module's");
  assert.match(page, /sweep: \(payload\) => sweepPool\.run<ComboSweepResult>\(\{ type: "run", payload \}, \(\) => runComboSweep\(payload\)\)/);
  const optimize = page.slice(page.indexOf("const handleRun = useCallback"), page.indexOf("useOptimizerRunAll(handleRun)"));
  for (const gone of ["loadComboInput(", "getYahooPairsRatio(", "getBasketOhlc(", "weeklyDownsample(", "const payload: ComboSweepPayload", "clipArraysByDateRange("]) assert.ok(!optimize.includes(gone), gone);
  for (const from of ["(COMBO_DEFAULTS.horizon)", "useState(COMBO_DEFAULTS.rankBy)", "(COMBO_DEFAULTS.direction)", "useState(COMBO_DEFAULTS.maxFilters)", "useState(COMBO_DEFAULTS.targetReturn)", "useState(COMBO_DEFAULTS.minSignals)", "useState(COMBO_DEFAULTS.minLift)", "useState(COMBO_DEFAULTS.minHold)", "useState(COMBO_DEFAULTS.topN)", "useState(COMBO_DEFAULTS.datePreset)", 'useFrequency("combo", COMBO_DEFAULTS.frequency', "const resampleMode = comboResample(frequency);", "useMemo(() => comboScoreWeights(rankBy), [rankBy])", "COMBO_DIRECTIONS.map(d =>", "COMBO_HORIZONS.map(h =>", "COMBO_MAX_FILTERS.map(n =>"]) assert.ok(page.includes(from), from);
  // The choices are the page's, and the order of combinations its Rank by's.
  assert.deepEqual([[...COMBO_DIRECTIONS], [...COMBO_HORIZONS], [...COMBO_MAX_FILTERS], [...COMBO_RANK_BY].sort()], [["both", "buy", "sell"], ["1M", "2M", "3M", "6M"], [0, 1, 2], RANK_BY_OPTIONS.map((o) => o.value).sort()]);
  for (const r of COMBO_RANK_BY) assert.deepEqual(comboScoreWeights(r), { ...getScoreWeights(r), minSignals: 0 });
  assert.deepEqual([comboResample("weekly"), comboResample("monthly"), comboResample("weekly_on_daily"), comboResample("daily")], ["weekly", "monthly", "daily", "daily"]);
  assert.deepEqual([CD.horizon, CD.direction, CD.maxFilters, CD.minSignals, CD.minLift, CD.minHold, CD.topN, CD.targetReturn], ["3M", "both", 2, 15, 0, 1, 10, 0.05]);
  // What the tool says is swept is what the sweep builds.
  const T = buildTriggers(), F = buildFilters(), buys = T.filter((t) => t.direction === "buy").length;
  const told = fs.readFileSync("server/mcp/researchTools.ts", "utf8");
  for (const said of [`${T.length} of them, ${buys} read as buys and ${T.length - buys} as sells`, `${F.length} of them`, `up to ${(T.length * (1 + F.length + (F.length * (F.length - 1)) / 2)).toLocaleString("en-US")} combinations a name`]) assert.ok(told.includes(said), said);
});

test("research-combo: each name's best combinations in the page's order, counted again from the bars, against the trigger alone", async () => {
  const runC = (await import("../server/alerts/research")).RESEARCH["research-combo"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "GONE", name: "No prices" }, { ticker: "BBB", name: "Beta" }];
  const out = await runC({ list, settings: comboSettings(), rankBy: CD.rankBy, datePreset: "10y", top: 3 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none, r.why ?? null])], [4, [["AAA", false, null], ["NEW", true, null], ["GONE", true, null], ["BBB", false, null]]]);
  const a = out.rows[0];
  assert.ok(a.bars > 2590 && a.bars < 2625 && a.to === axis.at(-1) && a.horizon === "3M");
  assert.ok(a.combos.length === 3 && a.kept === CD.topN && a.triggerSignals > 100);
  assert.ok(JSON.stringify(out).length < 30_000);
  for (const c of a.combos) assert.ok(c.profiles === undefined && c.signalIndices === undefined, "no per-signal profiles or indices");

  // The page's own run, asked directly: the same combinations in the same order.
  const T = buildTriggers(), F = buildFilters(), globalDates = axis;
  const direct = async (ticker: string, over: Record<string, unknown> = {}, rankBy = CD.rankBy, preset = "10y") => runComboItem({ ticker }, {
    ...comboSettings(over), dateRange: createDateRangeFromPreset(preset), inputSelection: defaultInputSelection, allTriggers: T, allFilters: F, scoreWeights: comboScoreWeights(rankBy),
  } as any, { globalDates, combinedBasket: null, sweep: async (p) => runComboSweep(p) });
  const one = async (over: Record<string, unknown> = {}, rankBy = CD.rankBy, preset = "10y", ticker = "AAA", top = 50) => (await runC({ list: [{ ticker, name: ticker }], settings: comboSettings(over), rankBy, datePreset: preset, top })).rows[0];
  const key = (c: any) => `${c.trigger ?? c.triggerLabel} | ${(c.filters ?? c.filterLabels).join(" & ")}`;
  const page = (await direct("AAA"))!;
  assert.deepEqual(a.combos.map(key), page.topCombos.slice(0, 3).map(key));
  assert.deepEqual([a.triggerSignals, a.kept], [page.triggerCount, page.topCombos.length]);
  // A longer list starts with the page's ten (the sweep cuts after it has ordered them).
  const long = await one();
  assert.ok(long.combos.length > CD.topN && long.combos.length <= 50);
  assert.deepEqual(long.combos.slice(0, CD.topN).map(key), page.topCombos.map(key));

  // Each combination, counted again from the bars: the trigger's events that pass every filter and have an outcome
  // at the horizon, and its trigger alone as the baseline.
  const ohlcv = (await loadComboInput("AAA", globalDates, defaultInputSelection as any))!;
  const prices: number[] = (clipArraysByDateRange as any)(ohlcv.priceDates, createDateRangeFromPreset("10y"), ohlcv.closes).arrays[0];
  const ind = computeIndicators(prices), days = FORWARD_HORIZONS.find((h) => h.label === "3M")!.days;
  const count = (trigger: string, filters: string[]) => {
    const t = T.find((x) => x.label === trigger)!;
    return detectTriggerSignals(t, prices, ind).filter((i) => filters.every((f) => evalFilterCondition(F.find((x) => x.label === f)!, i, prices, ind) === true)).filter((i) => i + days < prices.length).length;
  };
  let filtered = 0;
  for (const c of long.combos) {
    const t = T.find((x) => x.label === c.trigger)!;
    assert.ok(t && c.direction === t.direction && c.kind === t.kind, c.trigger);
    assert.ok(c.filters.length <= CD.maxFilters && c.filters.every((f: string) => F.some((x) => x.label === f)));
    assert.equal(c.signals, count(c.trigger, c.filters), key(c));
    assert.equal(c.baselineSignals, count(c.trigger, []), `${key(c)}: its trigger alone`);
    assert.ok(c.signals >= CD.minSignals && c.summary.count === c.signals);
    if (c.filters.length) { filtered++; assert.ok(c.summary.hitRate["3M"] - c.baselineHitRate >= CD.minLift / 100 - 1e-9, "a filtered combination is no worse than its trigger"); }
    else assert.equal(c.summary.hitRate["3M"], c.baselineHitRate, "a trigger alone is its own baseline");
    for (const k of ["hitRate", "avgReturn", "medianReturn", "winRate"]) assert.equal(Object.keys(c.summary[k]).length, FORWARD_HORIZONS.length);
  }
  assert.ok(filtered > 5, "filters made the list");

  // Every filter the page sweeps reaches a list somewhere, and most triggers: none is dropped on the way to the run.
  const seenT = new Set<string>(), seenF = new Set<string>();
  for (const ticker of ["AAA", "BBB", "T1", "SOLO"]) for (const rankBy of ["avgReturn", "profitFactor", "hitRate"]) for (const direction of ["buy", "sell"]) {
    for (const c of (await one({ direction, minSignals: 3, minLift: -100 }, rankBy, "all", ticker)).combos) { seenT.add(c.trigger); for (const f of c.filters) seenF.add(f); }
  }
  assert.deepEqual([...seenF].sort(), F.map((f) => f.label).sort(), "every filter the sweep builds is run");
  assert.ok(seenT.size >= 20 && [...seenT].every((t) => T.some((x) => x.label === t)));

  // What was asked changes the run.
  const alone = await one({ maxFilters: 0 });
  assert.ok(alone.combos.length > 0 && alone.combos.every((c: any) => c.filters.length === 0), "no filters: triggers alone");
  const buys = await one({ direction: "buy" }), sells = await one({ direction: "sell" });
  assert.ok(buys.combos.every((c: any) => c.direction === "buy") && sells.combos.every((c: any) => c.direction === "sell"));
  assert.ok(buys.triggerSignals + sells.triggerSignals === long.triggerSignals, "the two directions are the whole");
  const strict = await one({ minSignals: 60 });
  assert.ok(strict.combos.every((c: any) => c.signals >= 60) && strict.combos.length < long.combos.length);
  const lifted = await one({ minLift: 10 });
  assert.ok(lifted.combos.every((c: any) => !c.filters.length || c.summary.hitRate["3M"] - c.baselineHitRate >= 0.1 - 1e-9));
  const m1 = await one({ horizon: "1M" });
  assert.ok(m1.horizon === "1M" && m1.combos[0].baselineHitRate != null && m1.combos.map(key).join() !== long.combos.map(key).join(), "another horizon judges differently");
  for (const rankBy of ["hitRate", "profitFactor"]) {
    const r = await one({}, rankBy), d = (await direct("AAA", { topN: 50 }, rankBy))!;
    assert.deepEqual(r.combos.map(key), d.topCombos.map(key), `rank by ${rankBy}: the page's order`);
  }
  // A combination has no blended score, so the page's "composite" is the mean share that reached the target: the
  // same order as hitRate. The other two order differently.
  assert.equal((await one({}, "hitRate")).combos.map(key).join(), long.combos.map(key).join(), "composite is hitRate's order on this page");
  for (const rankBy of ["avgReturn", "profitFactor"]) assert.notEqual((await one({}, rankBy)).combos.map(key).join(), long.combos.map(key).join(), `${rankBy} orders differently`);
  const tgt = await one({ targetReturn: 0.2 });
  assert.ok(tgt.combos[0].summary.hitRate["3M"] < long.combos[0].summary.hitRate["3M"], "a higher target is reached less often");
  // Weekly bars: far fewer events, so fewer than the page's 15 a combination on these series (said, not dropped).
  const wk = await one({ frequency: "weekly", resampleMode: "weekly", minSignals: 3 });
  assert.ok(wk.bars > 500 && wk.bars < 540 && wk.triggerSignals < long.triggerSignals / 3 && wk.combos.every((c: any) => c.signals >= 3), "weekly bars: fewer events");
  assert.match((await one({ frequency: "weekly", resampleMode: "weekly" })).why, /^no trigger, alone or filtered, had 15 signals/);
  const mo = await one({ frequency: "monthly", resampleMode: "monthly", minSignals: 3 });
  assert.ok(mo.bars > 115 && mo.bars < 125);
  assert.ok((await one({}, CD.rankBy, "all")).bars > long.bars, "all = the whole history");
  // No combination with enough signals: the name is skipped, and says that was why (a short history says nothing).
  const none = (await runC({ list: list.slice(0, 2), settings: comboSettings({ minSignals: 400 }), rankBy: CD.rankBy, datePreset: "10y", top: 3 })).rows;
  assert.deepEqual(none.map((r: any) => [r.ticker, r.none, r.why ?? null]), [["AAA", true, "no trigger, alone or filtered, had 400 signals with an outcome at 3M"], ["NEW", true, null]]);
});

// ── MA Slope (server/alerts/research.ts "research-ma-slope"; the page's deep dive, lib/maSlopeSweep) ──
import { MA_SLOPE_DEFAULTS as MSD, MA_SLOPE_DET_DEFAULTS as SDET, MA_SLOPE_HOLDOUT_PCTS, MA_SLOPE_MEASURES, MA_SLOPE_NORMALIZATIONS, MA_SLOPE_THRESHOLD_MODES, MA_SLOPE_TREND_FILTERS, SLOPE_HORIZONS as SLOPE_H } from "@/lib/maSlopeDefaults";
import { defaultMaSlopeParams, configLabel as slopeLabel } from "@/lib/maSlope";
import { SLOPE_HORIZONS as DATA_HORIZONS, defaultPrimaryHorizon, loadSlopeSeriesFor } from "@/lib/maSlopeData";
import { deepDiveGrid, evalConfig, runDeepDiveSweep } from "@/lib/maSlopeSweep";
import { DEFAULT_PERIODS } from "@/lib/findBestMA";
import { MA_TYPES as ENGINE_MA_TYPES } from "@/lib/maEngine";

const slopeSettings = (over: Record<string, unknown> = {}) => ({ ddTypes: [] as string[], ddPeriods: [...MSD.ddPeriods], det: { ...SDET }, minEvents: MSD.minEvents, holdoutPct: MSD.holdoutPct as number, ...over });

test("the MA Slope page reads its settings and its deep dive's grid from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/MaSlope.tsx", "utf8");
  assert.match(page, /const results = await runDeepDiveSweep\(\{\s+data,\s+\.\.\.deepDiveGrid\(settings, primaryH, prefill\),/, "the page's deep dive asks the module for its grid");
  const dive = page.slice(page.indexOf("const runDeepDive = async"), page.indexOf("// ── MA Cross Evaluate <-> Deep Dive"));
  for (const gone of ["const baseTypes", "const basePeriods", "holdoutFrac:", "baseParams:"]) assert.ok(!dive.includes(gone), gone);
  for (const from of ["freq: MA_SLOPE_DEFAULTS.freq,", "minEvents: MA_SLOPE_DEFAULTS.minEvents,", "holdoutPct: MA_SLOPE_DEFAULTS.holdoutPct,", "ddPeriods: [...MA_SLOPE_DEFAULTS.ddPeriods],", "MA_SLOPE_HOLDOUT_PCTS.map((p) =>", "const d = defaultMaSlopeParams();"]) assert.ok(page.includes(from), from);
  // The detection defaults are the engine's own (it spreads the module), and the rest the page's.
  const { maType, period, ...det } = defaultMaSlopeParams();
  assert.deepEqual([maType, period, det], ["EMA", 50, SDET]);
  assert.deepEqual([[...MSD.ddPeriods], MSD.minEvents, MSD.holdoutPct, MSD.freq], [[...DEFAULT_PERIODS], 10, 30, "daily"]);
  // The values themselves, as the page had them before they moved here.
  assert.deepEqual(SDET, { slopeLookback: 3, measure: "diff", normalization: "ma", thresholdMode: "mad", thresholdK: 0.3, tCrit: 2, confirmBars: 1, minBarsBetween: 5, detectCurvature: true, trendFilter: "off" });
  assert.deepEqual([SLOPE_H.daily.map((h) => h.bars), SLOPE_H.weekly.map((h) => h.bars), SLOPE_H.monthly.map((h) => h.bars), SLOPE_H.hourly.map((h) => h.bars)], [[5, 10, 21, 42, 63, 126], [1, 2, 4, 8, 13, 26], [1, 2, 3, 6, 12], [7, 14, 33, 65, 130]]);
  assert.equal(DATA_HORIZONS, SLOPE_H, "one table of horizons");
  for (const f of ["daily", "weekly", "monthly"] as const) assert.equal(SLOPE_H[f].find((h) => h.label === MSD.primaryHorizon)!.bars, defaultPrimaryHorizon(f), `${f}: the page's opening horizon`);
  // The choices are the page's controls'.
  for (const [choices, re] of [[MA_SLOPE_MEASURES, /<option value="(diff|regress|kalman)">/g], [MA_SLOPE_NORMALIZATIONS, /<option value="(ma|atr)">/g], [MA_SLOPE_THRESHOLD_MODES, /<option value="(mad|tstat)">/g], [MA_SLOPE_TREND_FILTERS, /<option value="(off|counter|with)">/g]] as const) {
    assert.deepEqual([...new Set([...page.matchAll(re)].map((m) => m[1]))].sort(), [...choices].sort());
  }
  assert.deepEqual([...MA_SLOPE_HOLDOUT_PCTS], [0, 20, 30, 40]);
  // What the tool says is swept is the grid.
  const told = fs.readFileSync("server/mcp/researchTools.ts", "utf8");
  assert.ok(told.includes(`${ENGINE_MA_TYPES.length} types × ${DEFAULT_PERIODS.length} lengths = ${ENGINE_MA_TYPES.length * DEFAULT_PERIODS.length} configurations`));
  assert.deepEqual([...MA_TYPES].sort(), [...ENGINE_MA_TYPES].sort(), "the types the tool names are the engine's");
});

test("research-ma-slope: the deep dive's sweep for each name, ranked as the page ranks it, with its holdout", async () => {
  const runS = (await import("../server/alerts/research")).RESEARCH["research-ma-slope"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "GONE", name: "No prices" }];
  const spec = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({ list, freq: "daily", metric: "close", settings: slopeSettings(settings), primaryH: 21, top: 3, ...over });
  const out = await runS(spec());
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none, r.why ?? null])], [2, [["AAA", false, null], ["GONE", true, "no price data"]]]);
  const a = out.rows[0];
  assert.deepEqual([a.swept, a.horizon, a.bars, a.to], [ENGINE_MA_TYPES.length * DEFAULT_PERIODS.length, "1M", axis.length, axis.at(-1)], "every type and length, on every bar the name has");
  assert.ok(a.ranked > 20 && a.ranked < a.swept && a.configs.length === 3 && JSON.stringify(out).length < 12_000);

  // The page's own sweep, asked directly: the same configurations in the same order, number for number.
  const got = await loadSlopeSeriesFor("AAA", "daily", undefined, "close");
  assert.ok(got.ok);
  const data = (got as any).data;
  const direct = async (settings: Record<string, unknown> = {}, primaryH = 21, d = data) => runDeepDiveSweep({ data: d, ...deepDiveGrid(slopeSettings(settings) as any, primaryH) });
  const page = await direct();
  assert.deepEqual(a.configs.map((c: any) => [c.label, c.side, c.rankN, c.score, c.edge]), page.slice(0, 3).map((e) => [slopeLabel(e.params), e.side, e.rankN, +e.score.toPrecision(6), +e.edge.toPrecision(6)]));
  assert.equal(a.ranked, page.filter((e) => !e.insufficient).length);
  for (let k = 1; k < a.configs.length; k++) assert.ok(a.configs[k - 1].score >= a.configs[k].score, "best first");
  for (const c of a.configs) {
    const e = page.find((x) => slopeLabel(x.params) === c.label)!;
    // The edge is the turns' mean against every bar's, on the side read, in the window the ranking saw.
    assert.ok(c.rankWindow === "train" && c.holdout && c.holdout.trainN === c.rankN && c.rankN >= MSD.minEvents && !c.insufficient);
    assert.ok(c.holdout.splitDate > a.from && c.holdout.splitDate < a.to && [true, false, null].includes(c.holdout.confirmed));
    assert.equal(c.holdout.confirmed, c.holdout.hoN >= 3 ? c.holdout.hoEdge > 0 : null, "held = the edge was still there in the bars the ranking never saw");
    assert.ok(c.nUp === e.upStudy.events.length && c.nDown === e.downStudy.events.length && c.rankN <= (c.side === "up" ? c.nUp : c.nDown));
    assert.deepEqual(c.horizons.map((h: any) => h.horizon), SLOPE_H.daily.map((h) => h.label));
    const study = c.side === "up" ? e.upStudy : e.downStudy;
    assert.deepEqual(c.horizons.map((h: any) => h.count), study.stats.map((s) => s.count));
    assert.ok(c.last && c.last.date <= a.to && c.last.barsSince === e.barsSinceLast);
    assert.equal(c.events, undefined, "no per-turn list");
  }
  // One configuration by hand: the same call the sweep makes.
  const top1 = a.configs[0], one = evalConfig(data, { ...SDET, maType: top1.maType, period: top1.period }, 21, MSD.minEvents, MSD.holdoutPct / 100);
  assert.deepEqual([top1.edge, top1.tStat, top1.rankPUp], [+one.edge.toPrecision(6), +one.tStat.toPrecision(6), +one.rankPUp.toPrecision(6)]);

  // What was asked changes the run.
  const run1 = async (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}, top = 50) => (await runS({ ...spec(over, settings), list: list.slice(0, 1), top })).rows[0];
  const small = await run1({}, { ddTypes: ["EMA", "SMA"], ddPeriods: [20, 50] });
  assert.deepEqual([small.swept, small.configs.map((c: any) => c.label).sort()], [4, ["EMA 20", "EMA 50", "SMA 20", "SMA 50"]]);
  const whole = await run1({}, { holdoutPct: 0, ddTypes: ["EMA"] });
  assert.ok(whole.configs.every((c: any) => c.rankWindow === "full" && c.holdout === null), "no holdout: ranked on every bar");
  const ema = await run1({}, { ddTypes: ["EMA"] });
  assert.ok(whole.configs.find((c: any) => c.label === "EMA 50").rankN > ema.configs.find((c: any) => c.label === "EMA 50").rankN, "the holdout keeps turns out of the ranking");
  const strict = await run1({}, { minEvents: 40, ddTypes: ["EMA"] });
  assert.ok(strict.ranked < ema.ranked && strict.configs.some((c: any) => c.insufficient && c.score === null), "too few turns: listed, not ranked");
  assert.ok(strict.configs.findIndex((c: any) => c.insufficient) >= strict.ranked, "after the ranked ones");
  const h3 = await run1({ primaryH: 63 }, { ddTypes: ["EMA"] });
  assert.ok(h3.horizon === "3M" && h3.configs.map((c: any) => c.edge).join() !== ema.configs.map((c: any) => c.edge).join());
  const gated = await run1({}, { ddTypes: ["EMA"], det: { ...SDET, thresholdMode: "tstat" } }), raw = await run1({}, { ddTypes: ["EMA"], det: { ...SDET, thresholdK: 0 } });
  const turns = (r: any) => r.configs.reduce((n: number, c: any) => n + c.nUp + c.nDown, 0);
  assert.ok(turns(raw) > turns(ema) && turns(gated) !== turns(ema), "the dead zone and the gate decide what a turn is");
  assert.ok(turns(await run1({}, { ddTypes: ["EMA"], det: { ...SDET, trendFilter: "counter" } })) < turns(ema), "counter-trend turns only");
  const wk = await run1({ freq: "weekly", primaryH: 4 }, { ddTypes: ["EMA"] });
  assert.ok(wk.bars > 660 && wk.bars < 690 && wk.horizon === "1M" && wk.configs[0].horizons.length === 6);
  const mo = await run1({ freq: "monthly", primaryH: 1 }, { ddTypes: ["EMA"], minEvents: 3 });
  assert.ok(mo.bars > 150 && mo.bars < 160 && mo.horizon === "1M" && mo.swept < DEFAULT_PERIODS.length, "an average too long for the bars isn't swept");
  // Turns read on a metric, returns on price; a metric no name has is the loader's own reason.
  const onMetric = await run1({ metric: "P/FFO LTM" }, { ddTypes: ["EMA"] });
  assert.ok(onMetric.metric === "P/FFO LTM" && turns(onMetric) !== turns(ema));
  assert.equal((await run1({ metric: "No Such Metric" })).why, "no No Such Metric");
});

// ── Range (server/alerts/research.ts "research-range"; lib/rangeEngine rangeSingleRun, moved out of the page) ──
import { RANGE_BINS, RANGE_COMBO_SIZES, RANGE_DEFAULTS as RGD, RANGE_HORIZONS, rangeFreqMode } from "@/lib/rangeDefaults";
import { HORIZON_OPTIONS, defaultIndicators, rangeSingleRun, rangeWarmup } from "@/lib/rangeEngine";
import { runRangeSearch } from "@/lib/rangeSearch";
import { DEFAULT_INPUT_SELECTION } from "@/lib/inputSeriesSelector";

const rangeSettings = (over: Record<string, unknown> = {}) => ({
  freqMode: rangeFreqMode(RGD.frequency), horizonDays: RGD.horizonDays, bins: RGD.bins as number, comboSize: RGD.comboSize as number, minHits: RGD.minHits,
  minLiftPct: RGD.minLiftPct, walkForwardEnabled: RGD.walkForwardEnabled, trainPct: RGD.trainPct, ...over,
});

test("the Range page reads its settings and its single-name run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/RangeOptimizer.tsx", "utf8");
  assert.match(page, /const run = await rangeSingleRun\(selectedTicker, \{\s+inputSelection, freqMode, activeIndicators, horizonDays, bins, comboSize, minHits, minLiftPct, walkForwardEnabled, trainPct,\s+\}, \{ onCompute: /, "the page's Single run is the module's");
  assert.match(page, /captureRunMeta\(selectedTicker, run\.dates\);\s+await dispatchWorker\(run\.payload, run\.transfers\);/);
  const single = page.slice(page.indexOf("const runSingle = async"), page.indexOf("const runPair = async"));
  for (const gone of ["fetchTickerOHLCV", "weeklyDownsampleObj(", "computeIndicatorSeries(", "flattenFeatureMatrix(", "minLift:", "Insufficient history"]) assert.ok(!single.includes(gone), gone);
  for (const from of ["useState<number>(RANGE_DEFAULTS.comboSize)", "useState<number>(RANGE_DEFAULTS.bins)", "useState(RANGE_DEFAULTS.horizonDays)", "useState(RANGE_DEFAULTS.minHits)", "useState(RANGE_DEFAULTS.minLiftPct)", "useState(RANGE_DEFAULTS.walkForwardEnabled)", "useState(RANGE_DEFAULTS.trainPct)", 'useFrequency("range", RANGE_DEFAULTS.frequency', "const freqMode = rangeFreqMode(frequency);", "RANGE_COMBO_SIZES.map((n) =>", "RANGE_BINS.map((n) =>"]) assert.ok(page.includes(from), from);
  // The values themselves, as the page had them before they moved.
  assert.deepEqual([RGD.comboSize, RGD.bins, RGD.horizonDays, RGD.minHits, RGD.minLiftPct, RGD.walkForwardEnabled, RGD.trainPct, RGD.frequency], [2, 5, 21, 30, 1.5, false, 70, "daily"]);
  assert.deepEqual([[...RANGE_COMBO_SIZES], [...RANGE_BINS], RANGE_HORIZONS.map((h) => [h.days, h.label])], [[2, 3], [3, 4, 5, 10], [[5, "1W"], [10, "2W"], [21, "1M"], [42, "2M"], [63, "3M"], [126, "6M"]]]);
  assert.equal(HORIZON_OPTIONS, RANGE_HORIZONS, "one table of horizons");
  assert.deepEqual([rangeFreqMode("weekly"), rangeFreqMode("monthly"), rangeFreqMode("weekly_on_daily"), rangeFreqMode("daily")], ["weekly", "monthly", "daily", "daily"]);
  // What the tool says is searched is what the page opens with.
  assert.deepEqual(defaultIndicators().map((i) => i.kind), ["rsi", "roc", "stoch_k", "ma_slope", "price_vs_ma", "ma_spread"]);
});

test("research-range: each name's long and short ranges as the page's Single run finds them, with its walk-forward", async () => {
  const runR = (await import("../server/alerts/research")).RESEARCH["research-range"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "Newly listed" }, { ticker: "BBB", name: "Beta" }];
  const out = await runR({ list, settings: rangeSettings(), top: 3 });
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none, r.why ?? null])], [3, [["AAA", false, null], ["NEW", true, `Insufficient history for NEW (need ≥${rangeWarmup("daily")} daily bars).`], ["BBB", false, null]]]);
  const a = out.rows[0];
  assert.deepEqual([a.bars, a.to, a.features.length, a.walkForward, a.longs.length, a.shorts.length], [axis.length, axis.at(-1), 6, false, 3, 3]);
  assert.ok(JSON.stringify(out).length < 12_000);

  // The page's own run, asked directly: the same ranges in the same order, number for number.
  const direct = async (over: Record<string, unknown> = {}, ticker = "AAA") => {
    const run = await rangeSingleRun(ticker, { ...rangeSettings(over), inputSelection: DEFAULT_INPUT_SELECTION, activeIndicators: defaultIndicators() } as any);
    return { run, result: runRangeSearch(run.payload) };
  };
  const one = async (over: Record<string, unknown> = {}, top = 50, ticker = "AAA") => (await runR({ list: [{ ticker, name: ticker }], settings: rangeSettings(over), top })).rows[0];
  const page = await direct();
  const key = (b: any) => (b.parts as any[]).map((x) => x.display ?? x).join(" + ");
  assert.deepEqual(a.longs.map(key), page.result.longs.slice(0, 3).map(key));
  assert.deepEqual(a.shorts.map(key), page.result.shorts.slice(0, 3).map(key));
  assert.deepEqual([a.longsFound, a.shortsFound, a.swept, a.baselineN, a.baselineMean], [page.result.longs.length, page.result.shorts.length, page.result.totalBuckets, page.result.baselineN, +page.result.baselineMean.toPrecision(6)]);
  // Every range: enough bars in it, far enough from every bar's mean, on its side, strongest first.
  const all = await one();
  for (const [side, sign] of [["longs", 1], ["shorts", -1]] as const) {
    const bands = all[side] as any[];
    assert.ok(bands.length > 5);
    for (let k = 0; k < bands.length; k++) {
      const b = bands[k];
      assert.ok(b.hits >= RGD.minHits && sign * b.lift >= RGD.minLiftPct / 100 - 1e-9 && b.parts.length === RGD.comboSize, key(b));
      assert.ok(Math.abs(b.lift - (b.meanReturn - all.baselineMean)) < 1e-6, "lift = the range's mean less every bar's");
      assert.ok(b.winRate >= 0 && b.winRate <= 1 && typeof b.currentlyIn === "boolean" && b.oosHits === undefined);
      if (k) assert.ok(sign * bands[k - 1].lift >= sign * b.lift, "strongest first");
    }
  }
  // The baseline, counted again from the name's closes: the mean return 21 bars on, from the warm-up to the last bar with one.
  const closes: number[] = page.run.payload.single.closes;
  let sum = 0, n = 0;
  for (let t = rangeWarmup("daily"); t + RGD.horizonDays < closes.length; t++) { sum += closes[t + RGD.horizonDays] / closes[t] - 1; n++; }
  assert.ok(Math.abs(all.baselineN - n) <= 1 && Math.abs(all.baselineMean - sum / n) < 2e-4, `the baseline is every eligible bar's return (${all.baselineN} against ${n})`);

  // What was asked changes the run.
  const triple = await one({ comboSize: 3 });
  assert.ok(triple.longs.every((b: any) => b.parts.length === 3) && triple.swept > all.swept);
  const coarse = await one({ bins: 3 });
  assert.ok(coarse.swept < all.swept && coarse.longs[0].parts[0].includes("/3)"), "three buckets an indicator");
  assert.ok((await one({ minHits: 150 })).longsFound < all.longsFound && (await one({ minLiftPct: 6 })).longsFound < all.longsFound);
  const h6 = await one({ horizonDays: 126 });
  assert.ok(h6.baselineN < all.baselineN && h6.longs.map(key).join() !== all.longs.map(key).join(), "a longer horizon leaves fewer bars with an outcome");
  const wf = await one({ walkForwardEnabled: true, trainPct: 60 }), wfPage = (await direct({ walkForwardEnabled: true, trainPct: 60 })).result;
  assert.ok(wf.walkForward && wf.baselineN < all.baselineN && wf.oosBaselineN > 500 && wf.baselineN + wf.oosBaselineN <= all.baselineN + 1);
  assert.deepEqual(wf.longs.slice(0, 5).map((b: any) => [key(b), b.oosHits, b.oosLift]), wfPage.longs.slice(0, 5).map((b) => [key(b), b.oosHits, b.oosLift == null ? null : +b.oosLift.toPrecision(6)]));
  assert.ok(wf.longs.some((b: any) => b.oosHits > 0 && typeof b.oosMean === "number"));
  assert.deepEqual([wf.baselineMean, wf.oosBaselineMean, wf.baselineN, wf.oosBaselineN], [+wfPage.baselineMean.toPrecision(6), +wfPage.oosBaselineMean!.toPrecision(6), wfPage.baselineN, wfPage.oosBaselineN], "each part's own baseline");
  assert.notEqual(wf.baselineMean, wf.oosBaselineMean);
  const wk = await one({ freqMode: "weekly", minHits: 10 });
  assert.ok(wk.bars > 660 && wk.bars < 690 && wk.baselineN < 700);
  assert.match((await one({ freqMode: "monthly" }, 3, "NEW")).why, /^Insufficient history for NEW \(need ≥24 monthly bars\)\.$/);
});

// ── Pair optimizer (server/alerts/research.ts "research-pair-opt"; lib/pairOptEngine, moved out of the page) ──
import { GROUP_BY_OPTIONS, PAIR_MODES, PAIR_OPT_DEFAULTS as PD, PAIR_SIGNALS, PAIR_SPREADS } from "@/lib/pairOptDefaults";
import { runPairAnalysis, scanPairsOf } from "@/lib/pairOptEngine";
import { Z_SCORE_WINDOWS, rollingZScore, runPairSweep } from "@/lib/pairSweep";
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";

const pairSettings = (over: Record<string, unknown> = {}) => ({
  mode: PD.mode as string, groupBy: PD.groupBy, selectedMetric: PD.selectedMetric, targetReturn: PD.targetReturn, buyThreshold: PD.buyThreshold, sellThreshold: PD.sellThreshold,
  returnMode: PD.returnMode, bandMin: PD.bandMin, bandMax: PD.bandMax, spreadMethod: PD.spreadMethod as string, signalType: PD.signalType as string, frequency: PD.frequency as string, ...over,
});

test("the Pair optimizer page reads its settings, its pair analysis and its scan's pairs from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/PairOptimizer.tsx", "utf8");
  assert.match(page, /\): Promise<PairResult \| null> => runPairAnalysis\(\s+\/\/[^\n]*\n\s+\{ baskets: baskets as any\[\], sweep: \(payload\) => pool\.run<PairResult>\(\{ type: "run", payload \}, async \(\) => runPairSweep\(payload\)\) \},\s+tA, tB, metric, dates, tgtReturn, buyZ, sellZ, bandParam, spread, sig, freq,\s+\), \[baskets\]\);/, "the page's analysis is the module's");
  assert.ok(page.includes("const pairs = scanPairsOf(effectiveTickers, groupBy);"), "and its scan's pairs");
  for (const gone of ["const resolveLeg", "fetchWorkbookData(", "getMetricScalar(", "const groupMap", "const payload: PairSweepPayload", "const GROUP_BY_OPTIONS"]) assert.ok(!page.includes(gone), gone);
  for (const from of ["useState(PAIR_OPT_DEFAULTS.selectedMetric)", "useState(PAIR_OPT_DEFAULTS.returnMode)", "useState(PAIR_OPT_DEFAULTS.targetReturn)", "useState(PAIR_OPT_DEFAULTS.buyThreshold)", "useState(PAIR_OPT_DEFAULTS.sellThreshold)", "useState<string>(PAIR_OPT_DEFAULTS.signalType)", "useState<string>(PAIR_OPT_DEFAULTS.mode)", "useState(PAIR_OPT_DEFAULTS.groupBy)", "useState<string>(PAIR_OPT_DEFAULTS.spreadMethod)", 'useFrequency("pair", PAIR_OPT_DEFAULTS.frequency', "PAIR_SPREADS.map((m) =>", "PAIR_SIGNALS.map((s) =>"]) assert.ok(page.includes(from), from);
  // The values themselves, as the page had them before they moved.
  assert.deepEqual([PD.selectedMetric, PD.returnMode, PD.targetReturn, PD.bandMin, PD.bandMax, PD.buyThreshold, PD.sellThreshold, PD.signalType, PD.mode, PD.groupBy, PD.spreadMethod, PD.frequency], ["P/FFO LTM", "threshold", 0.05, 0.05, 0.1, -2, 2, "breakout", "scan", "subsector", "ratio", "daily"]);
  assert.deepEqual([[...PAIR_SPREADS], [...PAIR_SIGNALS], [...PAIR_MODES], GROUP_BY_OPTIONS.map((o) => o.key)], [["ratio", "difference"], ["breakout", "reversion", "both"], ["scan", "manual"], ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"]]);
  // What the tool says is swept is what the kernel sweeps.
  assert.deepEqual([Z_SCORE_WINDOWS[0], Z_SCORE_WINDOWS.at(-1)], [21, 504]);
});

test("research-pair-opt: a scan's pairs inside each group, the one pair of manual mode, and a pair's signals counted again", async () => {
  const runP = (await import("../server/alerts/research")).RESEARCH["research-pair-opt"] as (spec: any) => Promise<any>;
  const metas = [{ ticker: "AAA", name: "Alpha", subsector: "Office", sector: "REIT" }, { ticker: "BBB", name: "Beta", subsector: "Office", sector: "REIT" }, { ticker: "T1", name: "Twin 1", subsector: "Twins", sector: "REIT" }, { ticker: "SOLO", name: "Solo", subsector: "Alone", sector: "REIT" }, { ticker: "NEW", name: "New", subsector: "Office", sector: "REIT" }];
  const out = await runP({ list: metas, settings: pairSettings(), maxPairs: 20 });
  // The scan: every two names that share the group, in the list's order; the pairs that scored, best first.
  assert.deepEqual(out.summary, { pairs: 3, read: 3, scored: out.rows.length, groupBy: "subsector" });
  assert.deepEqual(scanPairsOf(metas, "subsector"), [["AAA", "BBB"], ["AAA", "NEW"], ["BBB", "NEW"]]);
  // A name with no value at that level is in the page's "Other" group, with the others like it.
  assert.deepEqual(scanPairsOf([{ ticker: "P" }, { ticker: "Q", subsector: "" }, { ticker: "R", subsector: "Other" }, { ticker: "S", subsector: "Office" }], "subsector"), [["P", "Q"], ["P", "R"], ["Q", "R"]]);
  assert.equal(out.asked, 5);
  assert.ok(out.rows.length >= 2 && out.rows.every((r: any) => r.score > 0), "a scan keeps the pairs that scored");
  assert.deepEqual(out.rows.map((r: any) => r.score), [...out.rows.map((r: any) => r.score)].sort((a, b) => b - a), "best first");
  for (const r of out.rows) {
    assert.equal(r.ticker, `${r.legA}/${r.legB}`);
    assert.ok(Z_SCORE_WINDOWS.includes(r.bestWindow));
    assert.deepEqual(r.sides.map((x: any) => [x.side, x.direction]), [["buy_breakout", "buy"], ["sell_breakout", "sell"]]);
  }
  // Each row is the module's own answer for that pair, the sweep on this thread.
  const dates = axis;
  const direct = await runPairAnalysis({ baskets: [], sweep: async (p) => runPairSweep(p) }, "AAA", "BBB", PD.selectedMetric, dates, PD.targetReturn, PD.buyThreshold, PD.sellThreshold, null, PD.spreadMethod, PD.signalType, PD.frequency);
  const ab = out.rows.find((r: any) => r.ticker === "AAA/BBB");
  assert.ok(direct && ab);
  assert.deepEqual([ab.score, ab.bestWindow, ab.bestHorizon, ab.halfLife, ab.hurst, ab.sides[0].signals, ab.sides[1].signals], [direct!.compositeScore, direct!.bestWindow, direct!.bestHorizon, direct!.halfLife, direct!.hurstExponent, direct!.buySummary!.count, direct!.sellSummary!.count]);

  // Counted again from the test site's own series: the ratio of the two metrics, its z-score over the bars before
  // each bar, the crossings out through each level, and what a week did to long AAA, short BBB.
  const metric = (c: number[]) => c.map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5);
  const [mA, mB] = [metric(series.AAA), metric(series.BBB)];
  const ratio = mA.map((v, k) => v / mB[k]);
  const zAt = (k: number, win: number) => {
    const w = ratio.slice(Math.max(0, k - win), k);
    if (w.length < 2) return null;
    const mean = w.reduce((a, b) => a + b, 0) / w.length, sd = Math.sqrt(Math.max(0, w.reduce((a, b) => a + b * b, 0) / w.length - mean * mean));
    return sd > 0 ? (ratio[k] - mean) / sd : null;
  };
  const hedge = series.AAA.map((v, k) => v / series.AAA[0] - series.BBB[k] / series.BBB[0] + 1);
  const buys: number[] = [], sells: number[] = [];
  for (let k = 1; k < ratio.length; k++) {
    const [p, z] = [zAt(k - 1, ab.bestWindow), zAt(k, ab.bestWindow)];
    if (p === null || z === null) continue;
    if (p >= PD.buyThreshold && z < PD.buyThreshold) buys.push(k);
    if (p <= PD.sellThreshold && z > PD.sellThreshold) sells.push(k);
  }
  assert.equal(ab.sides[0].signals, buys.length, "buy signals: the z-score going down through the buy level");
  assert.equal(ab.sides[1].signals, sells.length, "sell signals: up through the sell level");
  // A horizon that runs past the newest bar is read to the newest bar, as the page's kernel reads it; a sell's
  // return is the hedged price's fall.
  const wk = (at: number[], sign: number) => at.map((k) => { const x = Math.min(k + 5, hedge.length - 1); return sign * (hedge[x] - hedge[k]) / Math.abs(hedge[k]); }).reduce((a, b) => a + b, 0) / at.length;
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${a} against ${b}`);
  near(ab.sides[0].summary.avgReturn["1W"], wk(buys, 1));
  near(ab.sides[1].summary.avgReturn["1W"], wk(sells, -1));

  // Manual mode: the two names as one pair in the order given, kept whatever it scored; three names are refused.
  const one = await runP({ list: [metas[1], metas[0]], settings: pairSettings({ mode: "manual" }), maxPairs: 20 });
  assert.deepEqual([one.summary, one.rows.map((r: any) => r.ticker)], [{ pairs: 1, read: 1, scored: 1, groupBy: null }, ["BBB/AAA"]]);
  await assert.rejects(runP({ list: metas.slice(0, 3), settings: pairSettings({ mode: "manual" }), maxPairs: 20 }), /one pair is two names, and 3 were given/);
  // A pair the page has no result for says so (here a leg the site doesn't hold).
  const none = await runP({ list: [metas[0], { ticker: "ZZZ", name: "Gone", subsector: "Office" }], settings: pairSettings({ mode: "manual" }), maxPairs: 20 });
  assert.deepEqual([none.summary.scored, none.rows.length, none.rows[0].ticker, none.rows[0].none], [0, 1, "AAA/ZZZ", true]);
  assert.match(none.rows[0].why, /no result for this pair on P\/FFO LTM/);

  // What was asked changes the run.
  const both = await runP({ list: metas, settings: pairSettings({ signalType: "both" }), maxPairs: 20 });
  assert.deepEqual(both.rows[0].sides.map((x: any) => x.side), ["buy_breakout", "sell_breakout", "buy_reversion", "sell_reversion"]);
  const rev = await runP({ list: metas.slice(0, 2), settings: pairSettings({ mode: "manual", signalType: "reversion" }), maxPairs: 20 });
  assert.deepEqual(rev.rows[0].sides.map((x: any) => x.side), ["buy_reversion", "sell_reversion"]);
  assert.notEqual(rev.rows[0].sides[0].signals + rev.rows[0].sides[1].signals, 0);
  const sector = await runP({ list: metas, settings: pairSettings({ groupBy: "sector" }), maxPairs: 4 });
  assert.deepEqual([sector.summary.pairs, sector.summary.groupBy, sector.rows.length], [10, "sector", 4], "one sector: every two of the five, the best four listed");
  assert.ok(sector.summary.scored > 4);
  const lone = await runP({ list: [metas[0], metas[3]], settings: pairSettings(), maxPairs: 20 });
  assert.deepEqual([lone.summary, lone.rows], [{ pairs: 0, read: 0, scored: 0, groupBy: "subsector" }, []], "no two names share a sub-sector");
  const base = JSON.stringify(ab);
  for (const over of [{ spreadMethod: "difference" }, { frequency: "weekly" }, { selectedMetric: "Dividend Yield" }, { buyThreshold: -1, sellThreshold: 1 }, { targetReturn: 0.1 }]) {
    const o = await runP({ list: metas.slice(0, 2), settings: pairSettings({ mode: "manual", ...over }), maxPairs: 20 });
    assert.notEqual(JSON.stringify(o.rows[0]), base, JSON.stringify(over));
  }

});

// ── Fractal Trendline backtest (server/alerts/research.ts "research-auto-trendline"; lib/autoTrendlineEngine) ──
import { ATL_CROSS_KINDS, ATL_DEFAULTS as AD, ATL_FREQS, ATL_HORIZONS, ATL_N_MAX, ATL_N_MIN, parseNList } from "@/lib/autoTrendlineDefaults";
import { ALL_CROSS_KINDS, HORIZONS as ATL_ENGINE_HORIZONS, atlScanItem } from "@/lib/autoTrendlineEngine";
import { computeFractalCrosses } from "@/lib/engine/charts";
import { TRENDLINE_DIRECTION_MAP } from "@/lib/trendlineDirectionMap";

const atlSpec = (over: { settings?: Record<string, unknown>; primaryHorizon?: string; top?: number } = {}) => ({
  settings: { minBars: AD.minBars, nValues: [AD.n], minSignals: AD.minSignals, enabledKinds: [...ATL_CROSS_KINDS] as string[], timeframe: AD.timeframe as string, scopeMode: AD.scopeMode, ...over.settings },
  primaryHorizon: over.primaryHorizon ?? AD.primaryHorizon, top: over.top ?? 20,
});

test("the Fractal Trendline backtest page reads its settings and its length list from the module a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/AutoTrendlineBacktest.tsx", "utf8");
  for (const from of ["useState(ATL_DEFAULTS.n)", "useState(ATL_DEFAULTS.sweepMode)", "useState(ATL_DEFAULTS.nList)", "(ATL_DEFAULTS.scopeMode)", "(ATL_DEFAULTS.timeframe)", "useState(ATL_DEFAULTS.minSignals)", "useState(ATL_DEFAULTS.minBars)",
    "useState(ATL_DEFAULTS.primaryHorizon)", "useState(ATL_DEFAULTS.sortKey)", "(ATL_DEFAULTS.sortDir)", "ATL_FREQS.map((tf) =>", "sweepMode ? parseNList(nList) : [n]"]) assert.ok(page.includes(from), from);
  assert.ok(!page.includes("function parseNList"), "the page's own copy is gone");
  // What the page hands its scan of one name.
  assert.ok(page.includes("await atlScanItem(row, { minBars, nValues, minSignals, enabledKinds, timeframe, scopeMode, inputSelection }, { globalDates, baskets, isCancelled: () => cancelRef.current });"));
  // The values themselves, as the page had them before they moved.
  assert.deepEqual([AD.n, AD.sweepMode, AD.nList, AD.scopeMode, AD.timeframe, AD.minSignals, AD.minBars, AD.primaryHorizon, AD.sortKey, AD.sortDir], [10, false, "5,8,10,15,20", "universe", "daily", 5, 252, "1M", "hitRate", "desc"]);
  assert.deepEqual([[...ATL_FREQS], ATL_N_MIN, ATL_N_MAX], [["daily", "weekly", "monthly"], 2, 50]);
  assert.deepEqual(ATL_HORIZONS, [{ days: 5, label: "1W" }, { days: 10, label: "2W" }, { days: 21, label: "1M" }, { days: 42, label: "2M" }, { days: 63, label: "3M" }, { days: 126, label: "6M" }]);
  assert.deepEqual([...ATL_CROSS_KINDS], ["cross_above_upper", "cross_above_lower", "cross_below_upper", "cross_below_lower"]);
  // The engine's horizons and kinds are the module's, and the page's inputs clamp to the module's limits.
  assert.equal(ATL_ENGINE_HORIZONS, ATL_HORIZONS);
  assert.equal(ALL_CROSS_KINDS, ATL_CROSS_KINDS);
  assert.ok(page.includes("setN(Math.max(2, Math.min(50, Number(e.target.value) || 10)))"));
  // The list rule, as the page had it: whole numbers inside the limits, each once, in the order typed; nothing usable is 10.
  assert.deepEqual([parseNList("5,8,10,15,20"), parseNList("8 8, 3.6\n70,x,1"), parseNList("abc"), parseNList("")], [[5, 8, 10, 15, 20], [8, 4, 50, 2], [10], [2]]);
});

test("research-auto-trendline: the page's scan of each name, its rows in the page's opening order, and a row counted again", async () => {
  const runA = (await import("../server/alerts/research")).RESEARCH["research-auto-trendline"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "NEW", name: "New" }, { ticker: "ZZZ", name: "Gone" }];
  const out = await runA({ list, ...atlSpec() });
  assert.equal(out.asked, 3);
  // A name the page's scan skips carries the scan's own reason.
  assert.deepEqual(out.rows.slice(1), [{ ticker: "NEW", none: true, why: "only 120 bars" }, { ticker: "ZZZ", none: true, why: "only 0 bars" }]);
  const a = out.rows[0];
  assert.deepEqual([a.ticker, a.swept, a.found, a.horizon, a.lines.length], ["AAA", 4, 4, "1M", 4]);
  // The page's opening order: the share that went the trade's way at the horizon, highest first.
  assert.deepEqual(a.lines.map((x: any) => x.hitRate["1M"]), [...a.lines.map((x: any) => x.hitRate["1M"])].sort((p, q) => q - p));
  for (const x of a.lines) assert.equal(x.direction, TRENDLINE_DIRECTION_MAP[x.kind]);
  // The rows are the page's own scan of that name.
  const direct = await atlScanItem({ ticker: "AAA", name: "Alpha" }, { ...atlSpec().settings, inputSelection: DEFAULT_INPUT_SELECTION }, { globalDates: [], baskets: [] }) as { rows: any[] };
  for (const x of a.lines) {
    const d = direct.rows.find((r) => r.kind === x.kind && r.n === x.n)!;
    assert.deepEqual([x.count, x.nUsed, x.lastSignalDate, x.barsSinceLast], [d.count, d.nUsed, d.lastSignalDate, d.barsSinceLast]);
    for (const h of ATL_HORIZONS) for (const k of ["hitRate", "avgReturn", "medReturn"] as const) assert.ok(Math.abs(x[k][h.label] - d[k][h.label]) <= 1e-6 * Math.max(1, Math.abs(d[k][h.label])), `${x.kind} ${k} ${h.label}`);
  }

  // Counted again from the test site's bars: the crosses of each kind, and what the close did a month after each.
  const near = (x: number, y: number) => assert.ok(Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y)), `${x} against ${y}`);
  const c = series.AAA;
  const crosses = computeFractalCrosses(c.map((v) => ({ high: v * 1.01, low: v * 0.99, close: v })), AD.n);
  for (const x of a.lines) {
    const mine = crosses.filter((k) => k.kind === x.kind);
    assert.equal(x.count, mine.length, `${x.kind}: every cross of the kind`);
    const rets = mine.filter((k) => k.barIdx + 21 < c.length).map((k) => c[k.barIdx + 21] / c[k.barIdx] - 1);
    const sign = x.direction === "short" ? -1 : 1;
    assert.equal(x.nUsed["1M"], rets.length, "crosses with a month after them");
    near(x.hitRate["1M"], rets.filter((r) => sign * r > 0).length / rets.length);
    near(x.avgReturn["1M"], sign * rets.reduce((p, q) => p + q, 0) / rets.length);
    assert.equal(x.lastSignalDate, axis[mine.at(-1)!.barIdx]);
    assert.equal(x.barsSinceLast, c.length - 1 - mine.at(-1)!.barIdx);
  }

  // What was asked changes the run: a sweep's lengths, the kinds read, the horizon the rows are ordered at, the top, the bars.
  const sweep = (await runA({ list: list.slice(0, 1), ...atlSpec({ settings: { nValues: [5, 20] }, top: 50 }) })).rows[0];
  assert.deepEqual([sweep.swept, sweep.found, [...new Set(sweep.lines.map((x: any) => x.n))].sort((p: number, q: number) => p - q)], [8, 8, [5, 20]]);
  const longs = (await runA({ list: list.slice(0, 1), ...atlSpec({ settings: { enabledKinds: ["cross_above_upper", "cross_above_lower"] } }) })).rows[0];
  assert.deepEqual([longs.swept, longs.lines.map((x: any) => x.direction)], [2, ["long", "long"]]);
  const six6 = (await runA({ list: list.slice(0, 1), ...atlSpec({ primaryHorizon: "1W", top: 2 }) })).rows[0];
  assert.deepEqual([six6.horizon, six6.lines.length, six6.found], ["1W", 2, 4]);
  assert.deepEqual(six6.lines.map((x: any) => x.hitRate["1W"]), [...a.lines.map((x: any) => x.hitRate["1W"])].sort((p, q) => q - p).slice(0, 2));
  const weekly = (await runA({ list: list.slice(0, 1), ...atlSpec({ settings: { timeframe: "weekly" } }) })).rows[0];
  assert.notDeepEqual(weekly.lines.map((x: any) => x.count), a.lines.map((x: any) => x.count));
  // A name none of whose kinds came often enough, which the page lists nothing for, says so; a short history the page takes when asked to.
  const rare = (await runA({ list: list.slice(0, 2), ...atlSpec({ settings: { minSignals: 400, minBars: 100 } }) })).rows;
  assert.deepEqual(rare, [{ ticker: "AAA", none: true, why: "no kind of cross came 400 times or more" }, { ticker: "NEW", none: true, why: "no kind of cross came 400 times or more" }]);
  const short = (await runA({ list: [list[1]], ...atlSpec({ settings: { minSignals: 1, minBars: 100, nValues: [3] }, primaryHorizon: "6M" }) })).rows[0];
  assert.ok(short.lines?.length > 0, "120 bars are enough when 100 are asked for");
  // Every cross is counted, with or without an outcome: none of these has six months after it.
  const young = computeFractalCrosses(series.NEW.map((v) => ({ high: v * 1.01, low: v * 0.99, close: v })), 3);
  for (const x of short.lines) assert.deepEqual([x.count, x.nUsed["6M"], x.hitRate["6M"]], [young.filter((k) => k.kind === x.kind).length, 0, null]);
  // With no outcome to order by, the rows keep the scan's order: the page's kinds in its order.
  assert.deepEqual(short.lines.map((x: any) => x.kind), ATL_CROSS_KINDS.filter((k) => young.some((y) => y.kind === k)));
});

// ── PCA (server/alerts/research.ts "research-pca"; lib/pcaRun, moved out of the page) ──
import { DEFAULT_FUNDAMENTAL_METRICS, PCA_CLUSTERS, PCA_COMPONENTS, PCA_DEFAULTS as PCD, PCA_MIN_OBS_FLOOR, PCA_MODE_VALUES, PCA_RET_FREQS, PCA_STANDARDIZE, pcaDefaultMetrics, pcaMinObsEff } from "@/lib/pcaDefaults";
import { pcaWorkbookRun } from "@/lib/pcaRun";

const pcaSettings = (over: Record<string, unknown> = {}) => ({
  mode: PCD.mode as string, selectedMetrics: [] as string[], weeklyRet: false, minObsEff: pcaMinObsEff(PCD.minObs, false), numComponents: PCD.numComponents, standardizeMode: PCD.standardizeMode as string, kClusters: PCD.kClusters, ...over,
});

test("the PCA page reads its settings and its workbook run from the modules a run elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/PCA.tsx", "utf8");
  assert.ok(page.includes("const done = await pcaWorkbookRun(universeTickers, { mode, selectedMetrics, weeklyRet, minObsEff, numComponents, standardizeMode, kClusters }, {\n        sectorByTicker, isCancelled: () => cancelRef.current, onProgress: setProgress,\n      });"));
  assert.ok(page.includes("if (!done) return;\n      if (done.residualTicker) setResidualTicker(done.residualTicker);\n      setResult(done.result);"));
  for (const gone of ["buildPriceMatrix", "buildFundamentalsMatrix", "toLogReturns", "const DEFAULT_FUNDAMENTAL_METRICS", "interface PcaRun", "Need at least 3 tickers in the universe"]) assert.ok(!page.includes(gone), gone);
  for (const from of ['"pca.mode", PCA_DEFAULTS.mode', '"pca.minObs", PCA_DEFAULTS.minObs', '"pca.retFreq", PCA_DEFAULTS.retFreq', "pcaMinObsEff(minObs, weeklyRet)", '"pca.numComponents", PCA_DEFAULTS.numComponents', "PCA_DEFAULTS.standardizeMode,", '"pca.kClusters", PCA_DEFAULTS.kClusters',
    "pcaDefaultMetrics(DEFAULT_FUNDAMENTAL_METRICS)", "pcaDefaultMetrics(present)", "useState<string>(PCA_DEFAULTS.residSortKey)", "(PCA_DEFAULTS.residSortDir)"]) assert.ok(page.includes(from), from);
  // The values themselves, as the page had them before they moved, and the limits its inputs clamp to.
  assert.deepEqual([PCD.mode, PCD.minObs, PCD.retFreq, PCD.numComponents, PCD.standardizeMode, PCD.kClusters, PCD.residSortKey, PCD.residSortDir], ["factors", 120, "daily", 3, "correlation", 4, "z", "desc"]);
  assert.deepEqual([[...PCA_MODE_VALUES], [...PCA_RET_FREQS], [...PCA_STANDARDIZE], PCA_MIN_OBS_FLOOR, PCA_COMPONENTS, PCA_CLUSTERS], [["factors", "clustering", "residual", "fundamentals"], ["daily", "weekly"], ["correlation", "covariance"], 20, { min: 1, max: 10 }, { min: 2, max: 12 }]);
  for (const clamp of ["setMinObs(Math.max(20, parseInt(e.target.value) || 20))", "setNumComponents(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))", "setKClusters(Math.max(2, Math.min(12, parseInt(e.target.value) || 2)))"]) assert.ok(page.includes(clamp), clamp);
  assert.deepEqual([pcaMinObsEff(120, false), pcaMinObsEff(120, true), pcaMinObsEff(500, true)], [120, 26, 100]);
  assert.deepEqual([DEFAULT_FUNDAMENTAL_METRICS.length, DEFAULT_FUNDAMENTAL_METRICS.slice(0, 3), pcaDefaultMetrics(["a", "b", "c", "d", "e", "f", "g"])], [20, ["P/E FY2", "P/FFO FY2", "P/AFFO FY2"], ["a", "b", "c", "d", "e", "f"]]);
  // The page's modes are the module's.
  assert.deepEqual([...page.matchAll(/\{ value: "(\w+)", label: /g)].map((m) => m[1]), [...PCA_MODE_VALUES]);
});

test("research-pca: the page's run on the group, a row a name, in each mode", async () => {
  const runP = (await import("../server/alerts/research")).RESEARCH["research-pca"] as (spec: any) => Promise<any>;
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW", "ZZZ"].map((ticker) => ({ ticker, name: ticker }));
  const names = (r: any) => r.rows.filter((x: any) => !x.none).map((x: any) => x.ticker);
  // The run answers six significant figures.
  const near = (x: number, y: number, tol = 5e-6) => assert.ok(Math.abs(x - y) <= tol * Math.max(1, Math.abs(y)), `${x} against ${y}`);

  // Factors, on the five names with the whole history: the run's rows are the page's own run's loadings.
  const five = list.slice(0, 5);
  const f = await runP({ list: five, settings: pcaSettings() });
  const direct = (await pcaWorkbookRun(five.map((m) => m.ticker), pcaSettings() as any, { sectorByTicker: {} }))!.result;
  assert.deepEqual(names(f), direct.pointLabels);
  assert.deepEqual([f.asked, f.summary.run], [5, "workbook"]);
  f.rows.slice(0, 5).forEach((x: any, i: number) => { assert.equal(x.loadings.length, PCD.numComponents); x.loadings.forEach((v: number, c: number) => near(v, direct.pca.loadings[i][c])); assert.equal(x.cluster, undefined); assert.equal("sScore" in x, false); });
  assert.deepEqual([f.summary.mode, f.summary.names, f.summary.observations, f.summary.from, f.summary.to, f.summary.components, f.summary.variance.length], ["factors", 5, axis.length - 1, axis[1], axis.at(-1), 3, 5]);
  near(f.summary.cumulative.at(-1), 1);
  // Counted again from the test site's closes: the first component is the top eigenvector of the names' return
  // correlations, and its share of the variance is its eigenvalue over the number of names.
  const rets = five.map((m) => series[m.ticker].slice(1).map((v, k) => Math.log(v / series[m.ticker][k])));
  const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
  const z = rets.map((r) => { const m = mean(r), sd = Math.sqrt(mean(r.map((v) => (v - m) ** 2))); return r.map((v) => (v - m) / sd); });
  const corr = z.map((a) => z.map((b) => mean(a.map((v, k) => v * b[k]))));
  const v1 = f.rows.slice(0, 5).map((x: any) => x.loadings[0] as number);
  near(Math.hypot(...direct.pca.loadings.map((l) => l[0])), 1, 1e-9);
  const lambda = f.summary.variance[0] * 5;
  corr.forEach((row, i) => near(row.reduce((p, c, k) => p + c * v1[k], 0), lambda * v1[i], 1e-4));
  assert.ok(f.summary.variance.every((v: number, k: number) => k === 0 || v <= f.summary.variance[k - 1] + 1e-12), "largest first");

  // Clustering: every name in one of k groups, and two names with the same prices in the same one.
  const twins = [list[0], list[1], list[2], { ticker: "T2", name: "T2" }, list[3], list[4]];
  const cl = await runP({ list: twins, settings: pcaSettings({ mode: "clustering", kClusters: 3 }) });
  const byName = Object.fromEntries(cl.rows.map((x: any) => [x.ticker, x.cluster]));
  assert.ok(cl.rows.every((x: any) => x.cluster >= 1 && x.cluster <= 3));
  assert.equal(byName.T1, byName.T2);
  assert.equal(Object.values(cl.summary.clusterSizes as Record<string, number>).reduce((p, q) => p + q, 0), 6);
  assert.deepEqual(cl.summary.clusterSizes, cl.rows.reduce((acc: Record<string, number>, x: any) => ({ ...acc, [x.cluster]: (acc[x.cluster] ?? 0) + 1 }), {}));

  // Residual: the page's own residual rows, in its table's opening order (the s-score's size, largest first).
  const res = await runP({ list: five, settings: pcaSettings({ mode: "residual", numComponents: 2 }) });
  const dres = (await pcaWorkbookRun(five.map((m) => m.ticker), pcaSettings({ mode: "residual", numComponents: 2 }) as any, { sectorByTicker: {} }))!;
  const sizes = res.rows.map((x: any) => (x.sScore == null ? -Infinity : Math.abs(x.sScore)));
  assert.deepEqual(sizes, [...sizes].sort((p, q) => q - p));
  assert.equal(res.rows[0].ticker, dres.residualTicker, "the name the page's residual chart opens on is first");
  for (const x of res.rows) {
    const d = dres.result.residuals!.find((r) => r.ticker === x.ticker)!;
    if (Number.isFinite(d.residualZ)) near(x.sScore, d.residualZ); else assert.equal(x.sScore, null);
    if (Number.isFinite(d.halfLife)) near(x.halfLife, d.halfLife); else assert.equal(x.halfLife, null);
    assert.equal(x.betas.length, 2); x.betas.forEach((b: number, c: number) => near(b, d.betas[c]));
  }

  // What was asked changes the run: weekly returns, covariance, the components answered.
  const wk = await runP({ list: five, settings: pcaSettings({ weeklyRet: true, minObsEff: pcaMinObsEff(PCD.minObs, true) }) });
  assert.ok(wk.summary.observations > axis.length / 5 - 10 && wk.summary.observations < axis.length / 5 + 10, `${wk.summary.observations} weeks`);
  const cov = await runP({ list: five, settings: pcaSettings({ standardizeMode: "covariance" }) });
  assert.notDeepEqual(cov.rows[0].loadings, f.rows[0].loadings);
  const one = await runP({ list: five, settings: pcaSettings({ numComponents: 1 }) });
  assert.deepEqual([one.rows[0].loadings.length, one.summary.components, one.summary.variance.length], [1, 1, 5]);
  // The window is the one every name kept shares: a short history shortens it for all, and a higher bar drops the name.
  const withNew = await runP({ list: [...five, list[5]], settings: pcaSettings() });
  assert.deepEqual([names(withNew).length, withNew.summary.observations], [6, 119]);
  const bar = await runP({ list: [...five, list[5]], settings: pcaSettings({ minObsEff: 500 }) });
  assert.deepEqual([names(bar).length, bar.summary.observations, bar.rows.at(-1)], [5, axis.length - 1, { ticker: "NEW", none: true }]);
  // The page's own refusal, as it words it.
  await assert.rejects(runP({ list: [list[0], list[1]], settings: pcaSettings() }), /Need at least 3 tickers in the universe\./);

  // Fundamentals: a snapshot of the metrics across the names: each name's scores, each metric's loadings.
  const metrics = ["P/FFO LTM", "Dividend Yield", "FFO FY2"];
  const fu = await runP({ list, settings: pcaSettings({ mode: "fundamentals", selectedMetrics: metrics }) });
  const dfu = (await pcaWorkbookRun(list.slice(0, 6).map((m) => m.ticker), pcaSettings({ mode: "fundamentals", selectedMetrics: metrics }) as any, { sectorByTicker: {} }))!.result;
  assert.deepEqual(names(fu), dfu.pointLabels);
  fu.rows.slice(0, dfu.pointLabels.length).forEach((x: any, i: number) => x.scores.forEach((v: number, c: number) => near(v, dfu.pca.scores[i][c])));
  assert.deepEqual([fu.summary.metrics, fu.summary.from, fu.summary.observations, fu.summary.metricLoadings.length], [metrics, null, dfu.pointLabels.length, 3]);
  fu.summary.metricLoadings.forEach((row: number[], v: number) => row.forEach((x, c) => near(x, dfu.pca.loadings[v][c])));
  assert.deepEqual(fu.rows.filter((x: any) => x.none), [...dfu.dropped.map((ticker) => ({ ticker, none: true, why: "over half its metrics are missing" })), { ticker: "ZZZ", none: true, why: "not a workbook name: fundamentals reads the workbook" }]);
  // No metrics named: the ones the page opens with, read from the workbook as the page reads them. This site's
  // workbook lists none, so the run says what the page says.
  await assert.rejects(runP({ list, settings: pcaSettings({ mode: "fundamentals" }) }), /Select at least 2 fundamental metrics\./);
  const worker = fs.readFileSync("server/alerts/research.ts", "utf8"), page = fs.readFileSync("client/src/pages/PCA.tsx", "utf8");
  assert.ok(worker.includes("df.pcaDefaultMetrics(df.DEFAULT_FUNDAMENTAL_METRICS.filter((m: string) => dm.isMetricBacked(m, (x: string) => metricSet.has(x))))"));
  assert.ok(page.includes("const present = DEFAULT_FUNDAMENTAL_METRICS.filter((m) => isMetricBacked(m, (s) => metricSet.has(s)));") && page.includes("pcaDefaultMetrics(present)"), "the page's own rule");

});

test("research-pca's other runs are the page's: its group run (a name outside the workbook) and its run on a metric's changes", async () => {
  const runP = (await import("../server/alerts/research")).RESEARCH["research-pca"] as (spec: any) => Promise<any>;
  const { pcaGroupCompute } = await import("@/lib/pcaGroupRun");
  const { pcaGroupGiven, pcaGroupResult, pcaMetricRun, METRIC_MIN_COVERAGE } = await import("@/lib/pcaRun");
  const { PCA_GROUP_RUN_NAMES } = await import("@/lib/pcaDefaults");
  const { metricView } = await import("@/lib/metricView");
  const { GROUP_PCA_BARS } = await import("@/lib/pcaMath");
  const { sinceForWindow } = await import("@/lib/yahooBars");
  const near = (x: number, y: number, tol = 5e-6) => assert.ok(Math.abs(x - y) <= tol * Math.max(1, Math.abs(y)), `${x} against ${y}`);
  const named = (ts: string[]) => ts.map((ticker) => ({ ticker, name: ticker }));
  const kept = (r: any) => r.rows.filter((x: any) => !x.none);
  const five = named(["AAA", "BBB", "T1", "SOLO", "NOVOL"]);
  // The store's names, built from the workbook's walks (no draw from the site's random walk, which later tests read):
  // OFF1 has the whole history, SHORT 200 bars (under the group's usual history), GONE stopped 30 bars ago; ZZZ it
  // doesn't hold.
  storeBars.OFF1 = { dates: axis.slice(), closes: series.BBB.map((v, k) => v * (1 + 0.02 * Math.sin(k / 13))) };
  storeBars.SHORT = { dates: axis.slice(-200), closes: series.AAA.slice(-200).map((v, k) => v * (1.1 + 0.01 * Math.cos(k / 7))) };
  storeBars.GONE = { dates: axis.slice(0, -30), closes: series.SOLO.slice(0, -30).map((v, k) => v * (1 + 0.015 * Math.sin(k / 5))) };
  try {
    const others = ["OFF1", "SHORT", "GONE", "ZZZ"];
    const ask = (over: Record<string, unknown> = {}) => ({ given: [] as any[], ids: others.map((t) => ({ id: t, label: t })), since: sinceForWindow(GROUP_PCA_BARS), origin: BASE,
      minObs: PCD.minObs, numComponents: PCD.numComponents, kClusters: PCD.kClusters, standardizeMode: PCD.standardizeMode as "correlation", mode: "factors" as const, returns: "daily" as const, ...over });

    // A name outside the workbook sends the run to the page's group run: the workbook names' closes as the page
    // gathers them, the others' from the store, the page's worker's run, and the page's reading of its answer.
    const res = await runP({ list: named([...five.map((m) => m.ticker), ...others]), settings: pcaSettings({ mode: "residual", numComponents: 2 }) });
    const given = await pcaGroupGiven(five.map((m) => m.ticker));
    assert.deepEqual(given.map((x) => x.label), five.map((m) => m.ticker), "the workbook names in the order asked");
    const out = await pcaGroupCompute(ask({ given, mode: "residual", numComponents: 2 }));
    const d = pcaGroupResult(out, { mode: "residual", numComponents: 2 }, {});
    assert.deepEqual([out.tickers, out.missing, out.tooShort, out.stale, out.bars], [[...five.map((m) => m.ticker), "OFF1"], ["ZZZ"], ["SHORT"], ["GONE"], GROUP_PCA_BARS]);
    assert.deepEqual([res.summary.run, res.summary.names, res.summary.observations, res.summary.from, res.summary.to], ["group", 6, GROUP_PCA_BARS - 1, axis.at(-GROUP_PCA_BARS + 1), axis.at(-1)]);
    assert.equal(kept(res)[0].ticker, d.residualTicker, "the name the page's residual chart opens on is first");
    for (const x of kept(res)) {
      const r = d.result.residuals!.find((y) => y.ticker === x.ticker)!;
      if (Number.isFinite(r.residualZ)) near(x.sScore, r.residualZ); else assert.equal(x.sScore, null);
      x.betas.forEach((b: number, c: number) => near(b, r.betas[c]));
    }
    // A name left out says why, in the page's words.
    assert.deepEqual(res.rows.filter((x: any) => x.none), [
      { ticker: "SHORT", none: true, why: "a short history, which would shrink everyone's window" },
      { ticker: "GONE", none: true, why: "stopped trading" },
      { ticker: "ZZZ", none: true, why: "no prices" },
    ]);

    // Counted again from the site's closes: the first factor is the top eigenvector of the six names' return
    // correlations over the group run's window (its last three years), the store's closes for OFF1.
    const six6 = [...five.map((m) => series[m.ticker]), storeBars.OFF1.closes].map((c) => c.slice(-GROUP_PCA_BARS));
    const f = await runP({ list: named([...five.map((m) => m.ticker), "OFF1"]), settings: pcaSettings() });
    assert.deepEqual([f.summary.run, kept(f).map((x: any) => x.ticker)], ["group", [...five.map((m) => m.ticker), "OFF1"]]);
    const rets = six6.map((c) => c.slice(1).map((v, k) => Math.log(v / c[k])));
    const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
    const z = rets.map((r) => { const m = mean(r), sd = Math.sqrt(mean(r.map((v) => (v - m) ** 2))); return r.map((v) => (v - m) / sd); });
    const corr = z.map((a) => z.map((b) => mean(a.map((v, k) => v * b[k]))));
    const v1 = kept(f).map((x: any) => x.loadings[0] as number), lambda = f.summary.variance[0] * 6;
    corr.forEach((row, i) => near(row.reduce((p, c, k) => p + c * v1[k], 0), lambda * v1[i], 1e-4));
    // Weekly: week-end closes over the same window.
    const wk = await runP({ list: named([...five.map((m) => m.ticker), "OFF1"]), settings: pcaSettings({ weeklyRet: true, minObsEff: pcaMinObsEff(PCD.minObs, true) }) });
    assert.ok(wk.summary.run === "group" && Math.abs(wk.summary.observations - GROUP_PCA_BARS / 5) < 4, `${wk.summary.observations} weeks`);
    // Fundamentals stays the workbook's, and a name outside it says so.
    const fu = await runP({ list: named([...five.map((m) => m.ticker), "OFF1"]), settings: pcaSettings({ mode: "fundamentals", selectedMetrics: ["P/FFO LTM", "Dividend Yield", "FFO FY2"] }) });
    assert.deepEqual([fu.summary.run, fu.rows.at(-1)], ["workbook", { ticker: "OFF1", none: true, why: "not a workbook name: fundamentals reads the workbook" }]);

    // A metric: its daily changes on the workbook names, by the page's run (metricView of the metric and its change).
    const m = await runP({ list: named([...five.map((x) => x.ticker), "OFF1"]), settings: pcaSettings(), metric: "P/FFO LTM" });
    const dm = (await pcaMetricRun(five.map((x) => x.ticker), metricView("P/FFO LTM"), pcaSettings() as any, { sectorByTicker: {}, offBook: 1 }))!.result;
    assert.deepEqual([m.summary.run, m.summary.metric, kept(m).map((x: any) => x.ticker), dm.metric!.offBook], ["metric", dm.metric!.label, dm.pointLabels, 1]);
    kept(m).forEach((x: any, i: number) => x.loadings.forEach((v: number, c: number) => near(v, dm.pca.loadings[i][c])));
    assert.deepEqual(m.rows.filter((x: any) => x.none), [{ ticker: "OFF1", none: true, why: "not a workbook name: it has no P/FFO LTM" }]);
    const price = await runP({ list: five, settings: pcaSettings() });
    assert.notDeepEqual(kept(m)[0].loadings, kept(price)[0].loadings, "the metric's changes, not the price's returns");
    // The change as asked: a level change in place of the metric's own.
    const lv = await runP({ list: five, settings: pcaSettings(), metric: "Dividend Yield", change: "level" });
    const dlv = (await pcaMetricRun(five.map((x) => x.ticker), metricView("Dividend Yield", "level"), pcaSettings() as any, { sectorByTicker: {}, offBook: 0 }))!.result;
    kept(lv).forEach((x: any, i: number) => x.loadings.forEach((v: number, c: number) => near(v, dlv.pca.loadings[i][c])));
    const pc = await runP({ list: five, settings: pcaSettings(), metric: "Dividend Yield", change: "pct" });
    assert.notDeepEqual(kept(pc).map((x: any) => x.loadings), kept(lv).map((x: any) => x.loadings));
    // A metric the workbook doesn't carry: the page's own refusal.
    await assert.rejects(runP({ list: five, settings: pcaSettings(), metric: "Nothing Here" }), /Nothing Here: no usable history PCA needs daily changes\./);
    assert.equal(METRIC_MIN_COVERAGE, 0.7);
  } finally {
    for (const t of ["OFF1", "SHORT", "GONE"]) delete storeBars[t];
  }

  // The page calls the modules, and its worker the group run's; their old blocks are gone.
  const page = fs.readFileSync("client/src/pages/PCA.tsx", "utf8"), wkr = fs.readFileSync("client/src/workers/pca.worker.ts", "utf8"), worker = fs.readFileSync("server/alerts/research.ts", "utf8");
  for (const call of [
    "const done = await pcaMetricRun(universeTickers, sv, { mode, weeklyRet, minObsEff, numComponents, standardizeMode, kClusters }, {\n          sectorByTicker, offBook: scopeNames.length - universeTickers.length, isCancelled: () => cancelRef.current, onProgress: setProgress,\n        });",
    "const given = await pcaGroupGiven(scopeNames.filter((n) => n.inWorkbook).map((n) => n.label));",
    "const done = pcaGroupResult(out, { mode, numComponents }, sectorByTicker);",
    "const groupRun = global || scopeNames.length > PCA_GROUP_RUN_NAMES || scopeNames.some((n) => !n.inWorkbook);",
    "{Math.round(METRIC_MIN_COVERAGE * 100)}%",
  ]) assert.ok(page.includes(call), call);
  for (const gone of ["densityGate", "toMetricChanges", "thinCoverage", "getMetricSeries", "const METRIC_MIN_COVERAGE", "const GROUP_RUN_NAMES", "computePCA"]) assert.ok(!page.includes(gone), gone);
  assert.ok(wkr.includes('const result = await pcaGroupCompute(msg as PcaGroupAsk, (p) => post({ type: "progress", ...p }));'));
  for (const gone of ["prepGroupPrices", "loadBars", "computePCA"]) assert.ok(!wkr.includes(gone), gone);
  // The group run loads what the worker loaded, and no more: lib/pcaMath and the bar loader.
  assert.deepEqual([...fs.readFileSync("client/src/lib/pcaGroupRun.ts", "utf8").matchAll(/^import [^;]+? from "([^"]+)";/gms)].map((x) => x[1]), ["@/lib/pcaMath", "@/lib/yahooBars"]);
  // The worker picks the run as the page does: more names than the page's own run takes go to the group run too.
  assert.equal(PCA_GROUP_RUN_NAMES, 150);
  assert.ok(worker.includes("(offBook.length > 0 || names.length > df.PCA_GROUP_RUN_NAMES)"));
});

// ── Screen (server/mcp/researchScreen.ts): a page's "Screen this config", run by its nightly screen's own adapter ──
import { ADAPTERS } from "../server/alerts/adapters";
import { subjectMetas, type Subject } from "../server/mcp/researchSubject";
import { buildBasketOhlc } from "../client/src/lib/basketOhlc";
import { SCREENS, type ScreenAsk } from "../server/mcp/researchScreen";
import { RSI_CATEGORIES as RSI_CATS, RSI_SCREEN_DEFAULTS, RSI_TRANSITIONS as RSI_TRANS, rsiConfigLabel, rsiScreenOf, rsiScreenSummary } from "@/lib/rsiRegimeDefaults";
import { RSI_CATEGORIES as SWEEP_CATS } from "@/lib/rsiRegimeSweep";
import { RSI_TRANSITIONS as ENGINE_TRANS } from "@/lib/rsiRegimeEngine";
import { defaultInputSelection as OPENING_INPUT } from "@/lib/optimizerInputSeries";
import { defaultInputSelection as PURE_INPUT } from "@/lib/optimizerInputDefaults";
import { wilderRSI } from "@/lib/engine/charts";

/** The spec the connector's research_screen sends for a page, after the wire (JSON), run by the nightly adapter. */
const screenHits = async (page: string, ask: Partial<ScreenAsk>, settings: Record<string, unknown>, tickers: { ticker: string; name: string }[], joined: Record<string, unknown> = {}) => {
  const p = SCREENS.find((x) => x.key === page)!;
  const c: ScreenAsk = { frequency: p.defaults.frequency, period: p.defaults.datePreset, firingFilter: "recent", firingBars: p.defaults.firingBars, ...ask };
  // `joined`: what the page's `prepare` reads off the site and joins to the settings (a catalog's entry).
  const spec = JSON.parse(JSON.stringify(p.spec(c, { ...p.settings.parse(settings), ...joined }, tickers)));
  return { spec, hits: await ADAPTERS[p.kind](spec) };
};

test("the RSI Regime page names and saves a screened configuration through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/RSIRegimeOptimizer.tsx", "utf8");
  assert.ok(page.includes("screenRef.current = rsiScreenOf(rsiPeriod, oversoldLevel, overboughtLevel, cfg.bestCategory);"), "Screen this config");
  assert.match(page, /spec: rsiScreenSpec\(\{\s+tickers, combinedBasket, range: alertRange\(dateRange, datePreset, \(createDateRangeFromPreset as any\)\),\s+state: \{ runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, returnMode, bandMin, bandMax, targetReturn \},\s+screen: lastScreen, firingFilter, firingBars, metric: inputMetricOf\(inputSelection\),\s+\}\),\s+summary: rsiScreenSummary\(tickers\.length, lastScreen\.label, firingFilter, firingBars\),/, "Alert me saves the module's spec");
  for (const from of ["useState(RSI_SCREEN_DEFAULTS.category)", "useState(RSI_SCREEN_DEFAULTS.period)", "useState(RSI_SCREEN_DEFAULTS.os)", "useState(RSI_SCREEN_DEFAULTS.ob)", "useState(RSI_SCREEN_DEFAULTS.firingBars)"]) assert.ok(page.includes(from), from);
  assert.deepEqual(RSI_SCREEN_DEFAULTS, { period: 14, os: 30, ob: 70, category: "exit_oversold", firingBars: 5 }, "as the page had them");
  // The sweep names a configuration by the module's rule, so a screen's label is the page's.
  const sweep = fs.readFileSync("client/src/lib/rsiRegimeSweep.ts", "utf8");
  assert.equal(sweep.split("configLabel: rsiConfigLabel(period, osLevel, obLevel),").length - 1, 2);
  assert.deepEqual([rsiConfigLabel(14, 30, 70), rsiScreenOf(14, 30, 70, "exit_oversold"), rsiScreenOf(7, 20, 80, "overbought").label],
    ["RSI(14) 30/70", { period: 14, os: 30, ob: 70, category: "exit_oversold", label: "RSI(14) 30/70 · Exit Oversold" }, "RSI(7) 20/80 · Overbought Zone"]);
  assert.equal(rsiScreenSummary(1, "X", "today", 5) + rsiScreenSummary(3, "X", "recent", 7), "Every night: check 1 name for X firing on the latest bar.Every night: check 3 names for X firing within 7 bars.");
  // One list of categories and crossings, and one opening input, wherever they are read.
  assert.equal(SWEEP_CATS, RSI_CATS); assert.equal(ENGINE_TRANS, RSI_TRANS); assert.equal(OPENING_INPUT, PURE_INPUT);
  assert.deepEqual([Object.keys(RSI_CATS), RSI_TRANS, PURE_INPUT], [["oversold", "neutral_low", "neutral", "neutral_high", "overbought", "enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"], ["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"], { kind: "close", series: "close" }]);
});

test("research_screen, RSI Regime: the names firing one configuration, as the nightly screen finds them, counted again from the closes", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker, subsector: SUBSECTOR[ticker] }));
  // Counted again from the test site's closes: the RSI, the signal's last occurrence, and how many bars ago it was.
  // The five zones: at or under the oversold level, at or over the overbought one, and between them neutral within
  // five points of their midpoint, neutral low under that and neutral high over it.
  const zoneOf = (v: number, os: number, ob: number) => (v <= os ? "oversold" : v >= ob ? "overbought" : v < (os + ob) / 2 - 5 ? "neutral_low" : v > (os + ob) / 2 + 5 ? "neutral_high" : "neutral");
  const lastFired = (ticker: string, period: number, os: number, ob: number, signal: string): number | null => {
    const c = series[ticker], rsi = wilderRSI(c, period);
    let last: number | null = null, prevZone: string | null = null;
    for (let d = 1; d < c.length; d++) {
      const [cur, prev] = [rsi[d], rsi[d - 1]];
      if (cur == null || !Number.isFinite(cur)) continue;
      if (RSI_TRANS.includes(signal)) {
        if (prev == null || !Number.isFinite(prev)) continue;
        if ((signal === "enter_oversold" && cur <= os && prev > os) || (signal === "exit_oversold" && cur > os && prev <= os) || (signal === "enter_overbought" && cur >= ob && prev < ob) || (signal === "exit_overbought" && cur < ob && prev >= ob)) last = d;
      } else {
        const zone = zoneOf(cur, os, ob);
        if (prevZone !== null && zone !== prevZone && zone === signal) last = d;
        prevZone = zone;
      }
    }
    return last;
  };
  let fired = 0, quiet = 0;
  for (const [settings, ask] of [
    [{ signal: "exit_oversold" }, { firingBars: 30 }], [{ signal: "enter_overbought" }, { firingBars: 60 }], [{ signal: "neutral" }, { firingBars: 3 }], [{ signal: "oversold" }, { firingBars: 250 }],
    [{ signal: "exit_overbought", rsi_period: 7, oversold: 25, overbought: 75 }, { firingBars: 20 }], [{ signal: "neutral_high", rsi_period: 21 }, { firingFilter: "today" }], [{ signal: "overbought", overbought: 65 }, { firingBars: 120 }],
  ] as [Record<string, any>, Partial<ScreenAsk>][]) {
    const { hits, spec } = await screenHits("rsi", ask, settings, list);
    const [period, os, ob] = [settings.rsi_period ?? 14, settings.oversold ?? 30, settings.overbought ?? 70];
    const within = ask.firingFilter === "today" ? 0 : ask.firingBars!;
    const want = list.filter((m) => m.ticker !== "NEW").map((m) => ({ t: m.ticker, at: lastFired(m.ticker, period, os, ob, settings.signal) }))
      .filter((x) => x.at != null && series[x.t].length - 1 - x.at! <= within);
    assert.deepEqual(hits.map((h) => h.subject).sort(), want.map((x) => x.t).sort(), JSON.stringify([settings, ask]));
    for (const h of hits) {
      const x = want.find((w) => w.t === h.subject)!, ago = series[x.t].length - 1 - x.at!;
      assert.deepEqual([h.date, h.detail, h.direction], [axis[x.at!], ago === 0 ? "fired on the latest bar" : `fired ${ago} bar${ago === 1 ? "" : "s"} ago`, (RSI_CATS as any)[settings.signal].direction === "sell" ? -1 : 1]);
    }
    fired += hits.length; quiet += list.length - hits.length;
    // The spec is the page's own: its screen, its firing rule, the preset's range, the page's opening input.
    assert.deepEqual([spec.screen, spec.firingFilter, spec.firingBars, spec.datePreset, spec.rollingEnd, spec.settings.runSignalMode, spec.settings.inputSelection, spec.combinedBasket],
      [rsiScreenOf(period, os, ob, settings.signal), ask.firingFilter ?? "recent", ask.firingBars ?? RSI_SCREEN_DEFAULTS.firingBars, "10y", false, RSI_TRANS.includes(settings.signal) ? "transition" : "zone", PURE_INPUT, null]);
  }
  assert.ok(fired >= 8 && quiet >= 8, `${fired} fired, ${quiet} did not: both happen`);
  // Too little history fires nothing; weekly bars are read as weeks.
  assert.deepEqual((await screenHits("rsi", { firingBars: 250 }, { signal: "neutral" }, [list[5]])).hits, []);
  const wk = await screenHits("rsi", { frequency: "weekly", firingBars: 8 }, { signal: "neutral" }, list.slice(0, 4));
  assert.equal(wk.spec.settings.resampleMode, "weekly");
  assert.ok(wk.hits.every((h) => /fired (on the latest bar|[0-8] bars? ago)/.test(h.detail ?? "")), JSON.stringify(wk.hits.map((h) => h.detail)));
  // The screen is the page's own run of the configuration: its firing info for a name is the hit's.
  const { runRsiRegimeItem } = await import("@/lib/rsiRegimeEngine");
  const one = await screenHits("rsi", { firingBars: 250 }, { signal: "exit_oversold" }, list.slice(0, 1));
  const st = { ...one.spec.settings, dateRange: createDateRangeFromPreset("10y") };
  const direct = await runRsiRegimeItem(list[0], st, one.spec.screen, { dates: axis, combinedBasket: null });
  assert.deepEqual([one.hits[0].date, one.hits.length], [direct!.firing!.lastDate, 1]);

});

// ── Screen: Oscillators and Slow Stochastic (their nightly screens' own adapters) ──
import { OSC_SCREEN_DEFAULTS, ewoCfgLabel, oscScreenSpec, stochCfgLabel as PURE_STOCH_LABEL } from "@/lib/oscillatorsDefaults";
import { stochCfgLabel as RUN_STOCH_LABEL } from "@/lib/oscillatorsRun";
import { SLOW_STOCH_KIND_LABELS, SLOW_STOCH_SCREEN_DEFAULTS, slowStochCfgLabel, slowStochScreenOf, slowStochScreenSpec } from "@/lib/slowStochDefaults";
import { rsiScreenSpec } from "@/lib/rsiRegimeDefaults";
import { firingScreenSummary, savedFiringFilter } from "@/lib/screenAlertDefaults";
import { stochSeries } from "@/lib/engine/charts";

test("the Oscillators and Slow Stochastic pages name and save a screened configuration through the modules a screen elsewhere reads", () => {
  const osc = fs.readFileSync("client/src/pages/Oscillators.tsx", "utf8");
  assert.match(osc, /spec: oscScreenSpec\(\{\s+tickerList, combinedBasket, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\), dateRange, pairTickerA, pairTickerB,\s+frequency, stochSignalMode, screen: lastScreen, firingFilter, firingBars, metric: runMetric, closeOnly: stochCloseOnly,\s+\}\),\s+summary: firingScreenSummary\(tickerList\.length, lastScreen\.label, firingFilter, firingBars\),/);
  for (const from of ["useState(OSC_SCREEN_DEFAULTS.stochK)", "useState(OSC_SCREEN_DEFAULTS.stochSmoothK)", "useState(OSC_SCREEN_DEFAULTS.stochSmoothD)", "useState(OSC_SCREEN_DEFAULTS.stochOS)", "useState(OSC_SCREEN_DEFAULTS.stochOB)",
    "useState(OSC_SCREEN_DEFAULTS.ewoFast)", "useState(OSC_SCREEN_DEFAULTS.ewoSlow)", "useState(OSC_SCREEN_DEFAULTS.ewoThreshPct)", "useState(OSC_SCREEN_DEFAULTS.firingBars)"]) assert.ok(osc.includes(from), from);
  assert.deepEqual(OSC_SCREEN_DEFAULTS, { stochK: 14, stochSmoothK: 3, stochSmoothD: 3, stochOS: 20, stochOB: 80, ewoFast: 5, ewoSlow: 34, ewoThreshPct: 0, firingBars: 5 }, "as the page had them");
  // Both sweeps name a configuration by the module's rules.
  assert.equal(RUN_STOCH_LABEL, PURE_STOCH_LABEL);
  assert.equal(fs.readFileSync("client/src/lib/workerPool.ts", "utf8").split("configLabel: ewoCfgLabel(fast, slow, thr),").length - 1, 2);
  assert.deepEqual([PURE_STOCH_LABEL(false, 14, 3, 3, 20, 80), PURE_STOCH_LABEL(true, 5, 1, 3, 15, 85), ewoCfgLabel(5, 34, 0.25)], ["Stoch(14,3,3) 20/80", "Stoch close-only(5,1,3) 15/85", "EWO(5,34) thr 0.25%"]);

  const ss = fs.readFileSync("client/src/pages/SlowStochOptimizer.tsx", "utf8");
  assert.ok(ss.includes("screenRef.current = slowStochScreenOf(cfg.kind, p);"), "Screen this config");
  assert.match(ss, /spec: slowStochScreenSpec\(\{\s+tickerList, basketObj, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+state: \{ mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB \}, variant: priceVariantOf\(inputSelection\), closeOnly: stochCloseOnly,\s+screen: lastScreen, sweep: \{ targetReturn, returnMode, bandMin, bandMax, minHold \}, firingFilter, firingBars, metric: runMetric,\s+\}\),\s+summary: firingScreenSummary\(tickerList\.length, lastScreen\.label, firingFilter, firingBars\),/);
  for (const from of ["useState<SignalKind>(SLOW_STOCH_SCREEN_DEFAULTS.signalKind)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.kLength)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.smoothK)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.smoothD)",
    "useState(SLOW_STOCH_SCREEN_DEFAULTS.obThreshold)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.osThreshold)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.firingBars)", "const SIGNAL_KIND_LABELS = SLOW_STOCH_KIND_LABELS;"]) assert.ok(ss.includes(from), from);
  assert.deepEqual(SLOW_STOCH_SCREEN_DEFAULTS, { signalKind: "kd_cross_in_zone", kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20, firingBars: 5 }, "as the page had them");
  assert.deepEqual(SLOW_STOCH_KIND_LABELS, { kd_cross: "K-D Cross", k_threshold: "K OB/OS Cross", kd_cross_in_zone: "K-D Cross in Zone" });
  const sweep = fs.readFileSync("client/src/lib/slowStochSweep.ts", "utf8");
  for (const kind of ["kd_cross", "k_threshold", "kd_cross_in_zone"]) assert.ok(sweep.includes(`processSignals(signals, slowStochCfgLabel("${kind}", prm), `), `${kind}: the sweep names it by the module's rule`);
  const prm = { kLength: 14, smoothK: 3, smoothD: 5, obThreshold: 80, osThreshold: 20 };
  assert.deepEqual([slowStochCfgLabel("kd_cross", prm), slowStochCfgLabel("k_threshold", prm), slowStochCfgLabel("kd_cross_in_zone", prm), slowStochScreenOf("k_threshold", prm).label],
    ["K-D Cross(14,3,5)", "K Thr(14,3) OB80/OS20", "KD Zone(14,3,5) OB80/OS20", "K Thr(14,3) OB80/OS20 · K OB/OS Cross"]);
  // What each page saves, key for key (the nightly screens read these specs): a saved screen never keeps "all",
  // a metric and closes-alone are saved only when asked for.
  const range = { datePreset: "custom", rollingEnd: true }, dr = { start: "2020-01-01", end: "2026-12-26" };
  const oscScreen = { family: "stoch" as const, kLen: 14, sk: 3, sd: 3, os: 20, ob: 80, label: "Stoch(14,3,3) 20/80" };
  assert.equal(JSON.stringify(oscScreenSpec({ tickerList: [{ ticker: "A" }], combinedBasket: null, range, dateRange: dr, pairTickerA: "A", pairTickerB: "B", frequency: "weekly", stochSignalMode: "k_crosses_d_in_zone", screen: oscScreen, firingFilter: "all", firingBars: 7, metric: "P/FFO LTM", closeOnly: true })),
    JSON.stringify({ tickerList: [{ ticker: "A" }], combinedBasket: null, datePreset: "custom", rollingEnd: true, dateRange: dr, pairTickerA: "A", pairTickerB: "B", frequency: "weekly", stochSignalMode: "k_crosses_d_in_zone", screen: oscScreen, firingFilter: "recent", firingBars: 7, metric: "P/FFO LTM", closeOnly: true }));
  assert.deepEqual(Object.keys(oscScreenSpec({ tickerList: [], combinedBasket: null, range, dateRange: dr, pairTickerA: "", pairTickerB: "", frequency: "daily", stochSignalMode: "cross_out_of_band", screen: oscScreen, firingFilter: "today", firingBars: 5, metric: null, closeOnly: false })),
    ["tickerList", "combinedBasket", "datePreset", "rollingEnd", "dateRange", "pairTickerA", "pairTickerB", "frequency", "stochSignalMode", "screen", "firingFilter", "firingBars"]);
  const ssScreen = slowStochScreenOf("k_threshold", prm);
  assert.equal(JSON.stringify(slowStochScreenSpec({ tickerList: [{ ticker: "A" }], basketObj: null, range, state: { mode: "single", frequency: "weekly", freqKey: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B" }, variant: "hl2", closeOnly: true,
    screen: ssScreen, sweep: { targetReturn: 0.07, returnMode: "band", bandMin: 0.02, bandMax: 0.09, minHold: 2 }, firingFilter: "all", firingBars: 9, metric: "Dividend Yield" })),
    JSON.stringify({ tickerList: [{ ticker: "A" }], basketObj: null, datePreset: "custom", rollingEnd: true, settings: { mode: "single", frequency: "weekly", freqKey: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B", variant: "hl2", closeOnly: true },
      screen: ssScreen, opts: { kind: "k_threshold", grid: { kLength: [14], smoothK: [3], smoothD: [5], obThresholds: [80], osThresholds: [20] }, targetReturn: 0.07, returnMode: "band", bandMin: 0.02, bandMax: 0.09, minHold: 2 },
      firingFilter: "recent", firingBars: 9, metric: "Dividend Yield" }));
  const rsiState = { runMode: "single", pairTickerA: "A", pairTickerB: "B", dateRange: dr, inputSelection: { kind: "close", series: "close" }, frequency: "weekly", resampleMode: "weekly", returnMode: "band", bandMin: 0.02, bandMax: 0.09, targetReturn: 0.07 };
  assert.equal(JSON.stringify(rsiScreenSpec({ tickers: [{ ticker: "A" }], combinedBasket: null, range, state: rsiState, screen: rsiScreenOf(7, 25, 75, "enter_overbought"), firingFilter: "all", firingBars: 9, metric: "Dividend Yield" })),
    JSON.stringify({ tickers: [{ ticker: "A" }], combinedBasket: null, datePreset: "custom", rollingEnd: true, settings: { ...rsiState, runSignalMode: "transition" }, screen: rsiScreenOf(7, 25, 75, "enter_overbought"), firingFilter: "recent", firingBars: 9, metric: "Dividend Yield" }));
  // The firing rule and the save dialog's line, shared by the optimizer pages.
  assert.deepEqual([savedFiringFilter("all"), savedFiringFilter("today"), savedFiringFilter("recent"), firingScreenSummary(2, "X", "all", 4)], ["recent", "today", "recent", "Every night: check 2 names for X firing within 4 bars."]);
});

test("research_screen, Oscillators and Slow Stochastic: the names firing one configuration, counted again from the bars", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  // %K crossing up out of oversold is a buy, down out of overbought a sell: the last such bar, and its side.
  const lastCross = (ticker: string, k: number, sk: number, sd: number, os: number, ob: number, closeOnly = false) => {
    const c = series[ticker], h = closeOnly ? c : c.map((v) => v * 1.01), l = closeOnly ? c : c.map((v) => v * 0.99);
    const line = stochSeries(h, l, c, k, sd, sk).k;
    let last: { at: number; dir: number } | null = null;
    for (let i = 1; i < c.length; i++) {
      const [cur, prev] = [line[i], line[i - 1]];
      if (cur == null || prev == null) continue;
      if (prev <= os && cur > os) last = { at: i, dir: 1 }; else if (prev >= ob && cur < ob) last = { at: i, dir: -1 };
    }
    return last;
  };
  const check = (hits: any[], within: number, cfg: [number, number, number, number, number, boolean?], what: string) => {
    const want = list.filter((m) => m.ticker !== "NEW").map((m) => ({ t: m.ticker, x: lastCross(m.ticker, ...cfg) })).filter((w) => w.x && series[w.t].length - 1 - w.x.at <= within);
    assert.deepEqual(hits.map((h) => h.subject).sort(), want.map((w) => w.t).sort(), what);
    for (const h of hits) {
      const w = want.find((y) => y.t === h.subject)!, ago = series[w.t].length - 1 - w.x!.at;
      assert.deepEqual([h.date, h.direction, h.detail], [axis[w.x!.at], w.x!.dir, ago === 0 ? "fired on the latest bar" : `fired ${ago} bar${ago === 1 ? "" : "s"} ago`], `${what} ${h.subject}`);
    }
    return hits.length;
  };
  let fired = 0;
  // Oscillators, the Stochastic.
  for (const [settings, bars, cfg] of [
    [{}, 10, [14, 3, 3, 20, 80]], [{ k_period: 5, smooth_k: 1, smooth_d: 3, oversold: 25, overbought: 75 }, 3, [5, 1, 3, 25, 75]], [{ k_period: 21, smooth_k: 5, close_only: true }, 30, [21, 5, 3, 20, 80, true]],
  ] as [Record<string, any>, number, [number, number, number, number, number, boolean?]][]) {
    const { hits, spec } = await screenHits("oscillators", { firingBars: bars }, settings, list);
    fired += check(hits, bars, cfg, `oscillators ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.screen.label, spec.screen.family, spec.stochSignalMode, spec.firingFilter, spec.firingBars, spec.datePreset, spec.closeOnly ?? false],
      [PURE_STOCH_LABEL(!!settings.close_only, cfg[0], cfg[1], cfg[2], cfg[3], cfg[4]), "stoch", "cross_out_of_band", "recent", bars, "10y", !!settings.close_only]);
  }
  // Slow Stochastic, %K crossing a level: the same crossings.
  for (const [settings, bars, cfg] of [
    [{ signal: "k_threshold" }, 10, [14, 3, 3, 20, 80]], [{ signal: "k_threshold", k_length: 5, smooth_k: 1, overbought: 75, oversold: 25 }, 3, [5, 1, 3, 25, 75]],
  ] as [Record<string, any>, number, [number, number, number, number, number, boolean?]][]) {
    const { hits, spec } = await screenHits("slowstoch", { firingBars: bars }, settings, list);
    fired += check(hits, bars, cfg, `slowstoch ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.screen.kind, spec.opts.kind, spec.opts.grid, spec.settings.mode, spec.settings.variant],
      ["k_threshold", "k_threshold", { kLength: [cfg[0]], smoothK: [cfg[1]], smoothD: [cfg[2]], obThresholds: [cfg[4]], osThresholds: [cfg[3]] }, "basket", null]);
    assert.deepEqual(spec.screen, slowStochScreenOf("k_threshold", { kLength: cfg[0], smoothK: cfg[1], smoothD: cfg[2], obThreshold: cfg[4], osThreshold: cfg[3] }), "the screen asked for, unchanged");
  }
  assert.ok(fired >= 6, `${fired} fired`);
  // The other signals and the EWO: each is the page's own firing for the configuration, name by name.
  const eng = await import("@/lib/oscillatorsEngine"), ss = await import("@/lib/slowStochEngine"), sf = await import("@/lib/screenFiring");
  const full = list.slice(0, 5);
  for (const settings of [{ stoch_signals: "k_crosses_d_in_zone" }, { family: "ewo" }, { family: "ewo", ewo_fast: 10, ewo_slow: 50, ewo_threshold_pct: 1 }] as Record<string, any>[]) {
    const { hits, spec } = await screenHits("oscillators", { firingBars: 40 }, settings, full);
    const want: string[] = [];
    for (const m of full) {
      const data = await eng.fetchOscTickerData(m.ticker, axis, { pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y") });
      const info = data && eng.oscScreenFiring(spec.screen, data, { frequency: "daily", stochSignalMode: spec.stochSignalMode });
      if (info && eng.firingMatches(info, false, "recent", 40)) want.push(`${m.ticker}|${info.lastDate}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`).sort(), want.sort(), JSON.stringify(settings));
    assert.equal(spec.screen.family, settings.family ?? "stoch");
    if (settings.family === "ewo") assert.equal(spec.screen.label, ewoCfgLabel(settings.ewo_fast ?? 5, settings.ewo_slow ?? 34, settings.ewo_threshold_pct ?? 0));
  }
  const zone = await screenHits("oscillators", { firingBars: 40 }, { stoch_signals: "k_crosses_d_in_zone" }, full), band = await screenHits("oscillators", { firingBars: 40 }, {}, full);
  assert.notDeepEqual(zone.hits.map((h) => h.date), band.hits.map((h) => h.date), "the two Stochastic signals fire on different bars");
  for (const settings of [{ signal: "kd_cross" }, { signal: "kd_cross_in_zone" }, { signal: "kd_cross_in_zone", close_only: true }] as Record<string, any>[]) {
    const { hits, spec } = await screenHits("slowstoch", { firingBars: 15 }, settings, full);
    const want: string[] = [];
    for (const m of full) {
      const data = await ss.loadSlowStochSeries(m, { ...spec.settings, dateRange: createDateRangeFromPreset("10y") }, { globalDates: axis, basketObj: null });
      const info = data && ss.slowStochFiring(data, spec.screen);
      if (info && sf.firingMatches(info, false, "recent", 15)) want.push(`${m.ticker}|${info.lastDate}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`).sort(), want.sort(), JSON.stringify(settings));
    assert.ok(hits.length > 0, `${JSON.stringify(settings)} fires on the test site`);
    assert.equal(spec.settings.closeOnly, settings.close_only ? true : undefined);
  }
  // Oscillators on weekly bars: the page's own firing on weeks, which daily bars don't give.
  const oscWk = await screenHits("oscillators", { frequency: "weekly", firingBars: 12 }, {}, full), oscDay = await screenHits("oscillators", { firingBars: 12 }, {}, full);
  const wantWk: string[] = [];
  for (const m of full) {
    const data = await eng.fetchOscTickerData(m.ticker, axis, { pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y") });
    const info = data && eng.oscScreenFiring(oscWk.spec.screen, data, { frequency: "weekly", stochSignalMode: "cross_out_of_band" });
    if (info && eng.firingMatches(info, false, "recent", 12)) wantWk.push(`${m.ticker}|${info.lastDate}`);
  }
  assert.deepEqual([oscWk.spec.frequency, oscWk.hits.map((h) => `${h.subject}|${h.date}`).sort()], ["weekly", wantWk.sort()]);
  assert.notDeepEqual(oscWk.hits.map((h) => h.date), oscDay.hits.map((h) => h.date));
  assert.deepEqual(JSON.parse(JSON.stringify(createDateRangeFromPreset("10y"))), oscDay.spec.dateRange, "the preset's range, as the page's state holds it");
  // Weekly bars, and the newest bar alone.
  const wk = await screenHits("slowstoch", { frequency: "weekly", firingFilter: "today" }, { signal: "kd_cross" }, full);
  assert.deepEqual([wk.spec.settings.freqKey, wk.spec.firingFilter, wk.hits.every((h) => h.detail === "fired on the latest bar")], ["weekly", "today", true]);
});

// ── research_screen, the next three pages: ROC, TVA and HARSI (server/mcp/researchScreen.ts SCREENS) ──
import { ROC_SCREEN_DEFAULTS, buildConfigLabel as PURE_ROC_LABEL, rocConfigOf, rocScreenOf, rocScreenSpec } from "@/lib/rocDefaults";
import { BEAR_CATEGORIES as ROC_BEAR, BULL_CATEGORIES as ROC_BULL, buildConfigLabel as SWEEP_ROC_LABEL } from "@/lib/rocSweep";
import { TVA_SCREEN_DEFAULTS, TVA_SIGNAL_TYPES, tvaCfgLabel, tvaParamsOf, tvaScreenOf, tvaScreenSpec } from "@/lib/tvaDefaults";
import { HARSI_SCREEN_DEFAULTS, harsiCfgName, harsiScreenSpec, parseHarsiConfig } from "@/lib/harsiDefaults";
import { harsiCompute as doorHarsi, tvaCompute as doorTva } from "@/lib/engine/charts";

test("the ROC, TVA and HARSI pages name and save a screened configuration through the modules a screen elsewhere reads", async () => {
  const src = (f: string) => fs.readFileSync(f, "utf8");
  const [rocPage, tvaPage, harsiPage] = [src("client/src/pages/ROCOptimizer.tsx"), src("client/src/pages/TVAOptimizer.tsx"), src("client/src/pages/HarsiOptimizer.tsx")];
  // Each page's "Alert me" saves the module's spec, with the shared line.
  assert.match(rocPage, /spec: rocScreenSpec\(\{\s+tickersToRun, combinedBasket, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+state: \{ mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency: frequency as string, returnBasis, peerLevel \},\s+screen: lastScreen, sweep: \{ returnMode, bandMin, bandMax, targetReturn, minHold \},\s+firingFilter, firingBars, metric: inputMetric,\s+\}\),\s+summary: firingScreenSummary\(tickersToRun\.length, lastScreen\.label, firingFilter, firingBars\),/);
  assert.match(tvaPage, /spec: tvaScreenSpec\(\{\s+tickerEntries, combinedBasketDef, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+state: \{ runMode, resampleMode, frequency: frequency as string, dateRange, pairTickerA, pairTickerB \},\s+variant: priceVariantOf\(inputSelection\), screen: lastScreen, targetReturn, firingFilter, firingBars,\s+\}\),\s+summary: firingScreenSummary\(tickerEntries\.length, lastScreen\.label, firingFilter, firingBars\),/);
  assert.match(harsiPage, /spec: harsiScreenSpec\(\{\s+tickerList, combinedBasket, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+state: \{ runMode, frequency: frequency as string, resampleMode, dateRange, pairTickerA, pairTickerB \},\s+variant: priceVariantOf\(inputSelection\), screen: lastScreen, firing: \{ candleSmoothing, rsiSmoothed, stochFit \},\s+firingFilter, firingBars, metric: runMetric,\s+\}\),\s+summary: firingScreenSummary\(tickerList\.length, lastScreen\.label, firingFilter, firingBars\),/);
  for (const page of [rocPage, tvaPage, harsiPage]) for (const gone of ['firingFilter === "all" ? "recent"', "Every night: check"]) assert.ok(!page.includes(gone), gone);
  // The Evaluate inputs and the firing window open on the modules' values, which are the pages' old ones.
  assert.ok(rocPage.includes("useState(ROC_SCREEN_DEFAULTS.firingBars)"));
  for (const from of ["signalType", "length", "smo", "mult", "threshold", "firingBars"]) assert.ok(tvaPage.includes(`useState(TVA_SCREEN_DEFAULTS.${from})`), from);
  for (const from of ["signalKind", "candleLength", "rsiLength", "stochLength", "smoothK", "smoothD", "ob", "os", "confirmation", "lookback", "firingBars"]) assert.ok(harsiPage.includes(`useState(HARSI_SCREEN_DEFAULTS.${from})`), from);
  assert.deepEqual([ROC_SCREEN_DEFAULTS, TVA_SCREEN_DEFAULTS, HARSI_SCREEN_DEFAULTS], [
    { firingBars: 5 }, { signalType: "regime", length: 20, smo: 5, mult: 5, threshold: 0.5, firingBars: 5 },
    { signalKind: "rsi_threshold", candleLength: 14, rsiLength: 14, stochLength: 14, smoothK: 3, smoothD: 3, ob: 20, os: -20, confirmation: 0, lookback: 5, firingBars: 5 },
  ], "as the pages had them");
  // The pages screen a row's configuration under the name its sweep gave it; the sweeps name by the modules.
  assert.ok(rocPage.includes("screenRef.current = { config: { ...c }, label: cfg.configLabel };"));
  assert.ok(tvaPage.includes("screenRef.current = { params: p, label: cfg.configLabel ??"));
  assert.ok(harsiPage.includes("const spec = parseHarsiConfig(cfg, GRID_PRESETS[gridSize]);") && !harsiPage.includes("function parseHarsiConfig"), "the page's parser is the module's");
  assert.equal(SWEEP_ROC_LABEL, PURE_ROC_LABEL, "one function");
  assert.ok(src("client/src/lib/rocSweep.ts").includes("configLabel: buildConfigLabel(cfg),"));
  assert.ok(src("client/src/lib/tvaSweep.ts").includes("const label = tvaCfgLabel(params);"));
  assert.equal(TVA_TYPES, TVA_SIGNAL_TYPES, "one list");
  const hSweep = src("client/src/lib/harsiSweep.ts");
  for (const call of ['...harsiCfgName("rsi_threshold", { cl, rl, ob, os }),', '...harsiCfgName("stoch_kd_cross", { cl, rl, sl, sk, sd, ob, os }),', '...harsiCfgName("ha_flip", { cl, cs, conf }),', '...harsiCfgName("composite", { cl, rl, sl, sk, sd, ob, os, lb }),']) assert.ok(hSweep.includes(call), call);
  assert.ok(!/label: `CL|key: `\$\{cl\}/.test(hSweep), "the sweep keeps no name of its own");

  // On the real sweeps: every configuration a sweep makes is the one the module makes from its values, under the
  // same name. So a screen made off the page is the one a click on that row would make.
  const research = (await import("../server/alerts/research")).RESEARCH as Record<string, (spec: any) => Promise<any>>;
  const one = [{ ticker: "AAA", name: "Alpha" }];
  let seen = 0;
  for (const signalType of ROC_SIGNAL_TYPES) {
    const out = await research["research-roc"]({ list: one, settings: rocSettings({ signalType }), datePreset: "10y", top: 50 });
    for (const c of out.rows[0].configs as any[]) {
      const made = rocConfigOf(c.config.signalType, { period: c.config.period, slowPeriod: c.config.slowPeriod ?? 999, threshold: c.config.threshold ?? 9, slopeLookback: c.config.slopeLookback ?? 99 });
      assert.deepEqual(rocScreenOf(made), { config: c.config, label: c.label }, c.label);
      seen++;
    }
  }
  const tvaTypes: string[] = [];
  for (const type of TVA_SIGNAL_TYPES.map((t) => t.key)) {
    const row = (await research["research-tva"]({ ...tvaSpec({ enabledSignalTypes: [type] }), list: one, datePreset: "10y", top: 50 })).rows[0];
    if (row.none) continue;
    tvaTypes.push(type);
    for (const c of row.configs as any[]) {
      assert.deepEqual(tvaScreenOf(tvaParamsOf(c.config.signalType, { ...c.config, threshold: type === "threshold_cross" ? c.config.threshold : 0.5 })), { params: c.config, label: c.label }, c.label);
      assert.deepEqual([tvaCfgLabel(c.config), c.config.signalType, type === "threshold_cross" ? c.config.threshold > 0 : c.config.threshold === 0], [c.label, type, true]);
      seen++;
    }
  }
  assert.deepEqual(tvaTypes, ["regime", "threshold_cross"]);
  const [hEng, hSw, ds] = await Promise.all([import("@/lib/harsiEngine"), import("@/lib/harsiSweep"), import("@/lib/dataService")]);
  const data = (await hEng.loadHarsiItemData(one[0] as any, { runMode: "basket", frequency: "daily", resampleMode: "daily", pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y"), variant: null } as any, { dates: await ds.getDates(), combinedBasket: null }))!;
  for (const kind of HARSI_KINDS) {
    const grid = HARSI_GRIDS.quick;
    const r = hSw.runHarsiSweep({ type: "run", ticker: "AAA", name: "AAA", closes: data.closes, highs: data.highs, lows: data.lows, params: { ...harsiSpec({ params: { kind } }).params, grid }, frequency: "daily", timeframe: "daily" } as any) as any;
    assert.ok(r.configs.length > 0, kind);
    for (const c of r.configs as any[]) {
      const spec = parseHarsiConfig(c, grid)!;
      assert.equal(spec.label, `${c.configLabel} · ${kind}`);
      assert.deepEqual(harsiCfgName(kind, { cl: spec.candleLength, rl: spec.rsiLength, sl: spec.stochLength, sk: spec.smoothK, sd: spec.smoothD, ob: spec.ob, os: spec.os, cs: spec.candleSmoothing ?? undefined, conf: spec.confirmation, lb: spec.lookback }),
        { label: c.configLabel, key: c.configKey }, `${kind} ${c.configKey}`);
      seen++;
    }
  }
  assert.ok(seen > 60, `${seen} configurations`);

  // What each page saves, key for key (the nightly screens read these specs).
  const range = { datePreset: "custom", rollingEnd: true }, dr = { start: "2020-01-01", end: "2026-12-26" };
  const rocScreen = rocScreenOf({ signalType: "threshold_cross", period: 20, threshold: 0.1 });
  assert.equal(JSON.stringify(rocScreenSpec({ tickersToRun: [{ ticker: "A" }], combinedBasket: null, range, state: { mode: "single", pairTickerA: "A", pairTickerB: "B", dateRange: dr, inputSelection: { kind: "close", series: "close" }, timeframeMode: "weekly", frequency: "weekly", returnBasis: "relative", peerLevel: "sector" },
    screen: rocScreen, sweep: { returnMode: "band", bandMin: 0.02, bandMax: 0.09, targetReturn: 0.07, minHold: 2 }, firingFilter: "all", firingBars: 9, metric: "Dividend Yield" })),
    JSON.stringify({ tickersToRun: [{ ticker: "A" }], combinedBasket: null, datePreset: "custom", rollingEnd: true, settings: { mode: "single", pairTickerA: "A", pairTickerB: "B", dateRange: dr, inputSelection: { kind: "close", series: "close" }, timeframeMode: "weekly", frequency: "weekly", returnBasis: "relative", peerLevel: "sector" },
      screen: { config: { signalType: "threshold_cross", period: 20, threshold: 0.1 }, label: "ROC(20) cross ±+10.0%" }, sweep: { returnMode: "band", bandMin: 0.02, bandMax: 0.09, targetReturn: 0.07, minHold: 2 }, firingFilter: "recent", firingBars: 9, metric: "Dividend Yield" }));
  const tvaScreen = tvaScreenOf(tvaParamsOf("threshold_cross", { length: 30, smo: 3, mult: 7, threshold: 0.7 }));
  assert.equal(JSON.stringify(tvaScreenSpec({ tickerEntries: [{ ticker: "A" }], combinedBasketDef: null, range, state: { runMode: "single", resampleMode: "weekly", frequency: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B" }, variant: "hl2", screen: tvaScreen, targetReturn: 0.07, firingFilter: "today", firingBars: 9 })),
    JSON.stringify({ tickerEntries: [{ ticker: "A" }], combinedBasketDef: null, datePreset: "custom", rollingEnd: true, settings: { runMode: "single", resampleMode: "weekly", frequency: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B", variant: "hl2" },
      screen: { params: { length: 30, smo: 3, mult: 7, threshold: 0.7, signalType: "threshold_cross" }, label: "Threshold Cross · L=30 smo=3 m=7 k=0.7" }, targetReturn: 0.07, firingFilter: "today", firingBars: 9 }));
  const hScreen = parseHarsiConfig({ kind: "ha_flip", ...(({ key, label }) => ({ configKey: key, configLabel: label }))(harsiCfgName("ha_flip", { cl: 21, cs: 4, conf: 2 })) }, HARSI_GRIDS.deep)!;
  assert.equal(JSON.stringify(harsiScreenSpec({ tickerList: [{ ticker: "A" }], combinedBasket: null, range, state: { runMode: "single", frequency: "weekly", resampleMode: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B" }, variant: "hl2", screen: hScreen, firing: { candleSmoothing: 4, rsiSmoothed: false, stochFit: 100 }, firingFilter: "all", firingBars: 9, metric: "Dividend Yield" })),
    JSON.stringify({ tickerList: [{ ticker: "A" }], combinedBasket: null, datePreset: "custom", rollingEnd: true, settings: { runMode: "single", frequency: "weekly", resampleMode: "weekly", dateRange: dr, pairTickerA: "A", pairTickerB: "B", variant: "hl2" },
      screen: hScreen, firing: { candleSmoothing: 4, rsiSmoothed: false, stochFit: 100 }, firingFilter: "recent", firingBars: 9, metric: "Dividend Yield" }));
  assert.deepEqual([hScreen.label, hScreen.candleLength, hScreen.candleSmoothing, hScreen.confirmation, hScreen.rsiLength, hScreen.grid.candleSmoothing], ["CL21 Smooth4 Confirm2 · ha_flip", 21, 4, 2, 5, [4]]);
  for (const spec of [rocScreenSpec({ tickersToRun: [], combinedBasket: null, range, state: { mode: "basket", pairTickerA: "", pairTickerB: "", dateRange: dr, inputSelection: null, timeframeMode: "daily", frequency: "daily", returnBasis: "absolute", peerLevel: "subsector" }, screen: rocScreen, sweep: { returnMode: "threshold", bandMin: 0, bandMax: 0, targetReturn: 0.05, minHold: 1 }, firingFilter: "recent", firingBars: 5, metric: null }),
    harsiScreenSpec({ tickerList: [], combinedBasket: null, range, state: { runMode: "basket", frequency: "daily", resampleMode: "daily", dateRange: dr, pairTickerA: "", pairTickerB: "" }, variant: null, screen: hScreen, firing: { candleSmoothing: 1, rsiSmoothed: true, stochFit: 80 }, firingFilter: "recent", firingBars: 5, metric: null })]) assert.ok(!("metric" in spec), "a metric is saved only when the run was on one");
});

test("research_screen, ROC, TVA and HARSI: the names firing one configuration, counted again from the bars", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const agoText = (ago: number) => (ago === 0 ? "fired on the latest bar" : `fired ${ago} bar${ago === 1 ? "" : "s"} ago`);
  // A page's hits against the last signal counted here: the names, the bar, the side, how long ago.
  const held = (hits: any[], want: { t: string; at: number; dir: number; n: number }[], within: number, what: string) => {
    const firing = want.filter((w) => w.n - 1 - w.at <= within);
    assert.deepEqual(hits.map((h) => h.subject).sort(), firing.map((w) => w.t).sort(), what);
    for (const h of hits) {
      const w = firing.find((y) => y.t === h.subject)!;
      assert.deepEqual([h.date, h.direction, h.detail], [axis[axis.length - w.n + w.at], w.dir, agoText(w.n - 1 - w.at)], `${what} ${h.subject}`);
    }
    return hits.length;
  };
  let fired = 0;

  // ── ROC, from the closes: the rate of change over n bars in percent, and the last bar it crossed, either way.
  // The bars are the ten years the screen reads; a signal needs the period and 126 bars before it.
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY);
  const rocLast = (ticker: string, n: number, up: (prev: number, cur: number) => boolean, down: (prev: number, cur: number) => boolean) => {
    const c = series[ticker].slice(from);
    const roc = c.map((v, i) => (i >= n ? ((v - c[i - n]) / c[i - n]) * 100 : null));
    let last: { at: number; dir: number } | null = null;
    for (let i = Math.max(1, n + 126); i < c.length; i++) {
      const [cur, prev] = [roc[i], roc[i - 1]];
      if (cur == null || prev == null) continue;
      if (up(prev, cur)) last = { at: i, dir: 1 };
      if (down(prev, cur)) last = last && last.at === i ? last : { at: i, dir: -1 };
    }
    return last && { ...last, n: c.length };
  };
  const rocNames = list.filter((m) => m.ticker !== "NEW");
  for (const [settings, bars, n, up, down] of [
    [{}, 15, 14, (p: number, c: number) => p <= 0 && c > 0, (p: number, c: number) => p >= 0 && c < 0],
    [{ roc_period: 50 }, 40, 50, (p: number, c: number) => p <= 0 && c > 0, (p: number, c: number) => p >= 0 && c < 0],
    [{ signal: "threshold_cross", roc_period: 10, threshold_pct: 2 }, 30, 10, (p: number, c: number) => p <= 2 && c > 2, (p: number, c: number) => p >= -2 && c < -2],
    // A reversion's sides are its detector's own: coming back up inside the lower level is the long side, falling
    // back inside the upper one the short.
    [{ signal: "threshold_reversion", roc_period: 10, threshold_pct: 2 }, 30, 10, (p: number, c: number) => p <= -2 && c > -2, (p: number, c: number) => p >= 2 && c < 2],
  ] as [Record<string, any>, number, number, (p: number, c: number) => boolean, (p: number, c: number) => boolean][]) {
    const { hits, spec } = await screenHits("roc", { firingBars: bars }, settings, list);
    const want = rocNames.map((m) => ({ t: m.ticker, x: rocLast(m.ticker, n, up, down) })).filter((w) => w.x).map((w) => ({ t: w.t, ...w.x! }));
    fired += held(hits, want, bars, `roc ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.screen, spec.settings.mode, spec.settings.returnBasis, spec.settings.timeframeMode, spec.sweep.minHold, spec.firingFilter, spec.firingBars, spec.datePreset],
      [rocScreenOf(rocConfigOf(settings.signal ?? "zero_cross", { period: n, slowPeriod: 50, threshold: (settings.threshold_pct ?? 5) / 100, slopeLookback: 5 })), "basket", "absolute", "daily", 1, "recent", bars, "10y"]);
  }
  // Every signal sits on the side its own detector and label give it: the Long / Short rows, the Grid Search and the
  // Screen read these lists, the Optimize table the detector's words. The two reversions were the other way round
  // until 2026-12-26.
  for (const c of ROC_BULL) assert.equal(SIGNAL_META[c].direction, "buy", c);
  for (const c of ROC_BEAR) assert.equal(SIGNAL_META[c].direction, "sell", c);
  assert.deepEqual([ROC_BULL.length, ROC_BEAR.length, ROC_BULL.includes("roc_thresh_up_rev"), ROC_BEAR.includes("roc_thresh_down_rev"), Object.keys(SIGNAL_META).filter((c) => !ROC_BULL.includes(c) && !ROC_BEAR.includes(c))], [6, 6, true, true, []]);
  assert.equal(SCREENS.find((p) => p.key === "roc")!.caution, undefined, "nothing left to warn of");
  // The other two signal types, weekly bars and a longer hold: each is the page's own grid of one, name by name.
  const [rEng, rSw] = await Promise.all([import("@/lib/rocEngine"), import("@/lib/rocSweep")]);
  for (const [ask, settings] of [[{ firingBars: 30 }, { signal: "fast_slow_cross", roc_period: 10, slow_period: 30 }], [{ firingBars: 10 }, { signal: "slope_curvature", roc_period: 20, slope_lookback: 3 }],
    [{ frequency: "weekly", firingBars: 48 }, {}], [{ frequency: "monthly", period: "all", firingBars: 12 }, { roc_period: 5 }], [{ firingBars: 60 }, { min_hold_bars: 40, roc_period: 5 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("roc", ask, settings, rocNames);
    const want: string[] = [];
    for (const m of rocNames) {
      const w = await rEng.loadRocWork(m, { ...spec.settings, dateRange: createDateRangeFromPreset(spec.datePreset) }, { dates: axis, combinedBasket: null });
      if (!w) continue;
      const info = rEng.rocScreenFiring(await rSw.runRocGridSweep({ ...w, frequency: spec.settings.frequency, gridConfigs: [spec.screen.config], ...spec.sweep } as any, () => {}), w.workingDates);
      if (rEng.firingMatches(info, false, spec.firingFilter, spec.firingBars)) want.push(`${m.ticker}|${info.lastDate}|${info.signals.at(-1)?.direction === "down" ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `roc ${JSON.stringify([ask, settings])}`);
    assert.ok(want.length > 0, `some name fires ${JSON.stringify(settings)}`);
    fired += hits.length;
  }
  const hold1 = await screenHits("roc", { firingBars: 2500 }, { roc_period: 5 }, [list[0]]), hold40 = await screenHits("roc", { firingBars: 2500 }, { roc_period: 5, min_hold_bars: 40 }, [list[0]]);
  assert.deepEqual([hold1.spec.sweep.minHold, hold40.spec.sweep.minHold, hold1.hits.length, hold40.hits.length], [1, 40, 1, 1]);

  // ── TVA, the regime flip: the oscillator's line from the engine, its crossings of 0 counted here, on the bars
  // the page loads. A name without volume has no reading, and the page keeps a name only when its sweep has a result.
  const [tEng, tSw, sf] = await Promise.all([import("@/lib/tvaEngine"), import("@/lib/tvaSweep"), import("@/lib/screenFiring")]);
  const tvaWork = async (ticker: string, frequency = "daily") => tEng.loadTvaWork({ ticker, name: ticker }, { runMode: "basket", resampleMode: tvaResample(frequency), frequency, dateRange: createDateRangeFromPreset("10y"), pairTickerA: "", pairTickerB: "", variant: null } as any, { globalDates: [], combinedBasketDef: null });
  for (const [settings, bars, cfg] of [[{}, 20, [20, 5, 5]], [{ length: 10, smoothing: 3, multiplier: 7 }, 8, [10, 3, 7]]] as [Record<string, any>, number, [number, number, number]][]) {
    const { hits, spec } = await screenHits("tva", { firingBars: bars }, settings, list);
    const want: { t: string; at: number; dir: number; n: number }[] = [];
    for (const m of list) {
      const w = await tvaWork(m.ticker);
      if ("skip" in w) continue;
      const os = doorTva(w.workPrices, w.workVolumes, cfg[0], cfg[1], cfg[2]).os as number[];
      let last: { at: number; dir: number } | null = null;
      for (let x = Math.max(cfg[0], cfg[1]) + 1; x < os.length; x++) {
        if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
        if (os[x - 1] <= 0 && os[x] > 0) last = { at: x, dir: 1 }; else if (os[x - 1] >= 0 && os[x] < 0) last = { at: x, dir: -1 };
      }
      if (last) want.push({ t: m.ticker, ...last, n: os.length });
    }
    assert.deepEqual(want.map((w) => w.t), ["AAA", "BBB", "T1", "SOLO"], "the names with volume and history");
    fired += held(hits, want, bars, `tva ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.screen, spec.settings, spec.targetReturn, spec.firingFilter, spec.firingBars, spec.datePreset], [
      { params: { length: cfg[0], smo: cfg[1], mult: cfg[2], threshold: 0, signalType: "regime" }, label: `Regime Flip · L=${cfg[0]} smo=${cfg[1]} m=${cfg[2]}` },
      { runMode: "basket", resampleMode: "daily", frequency: "daily", dateRange: JSON.parse(JSON.stringify(createDateRangeFromPreset("10y"))), pairTickerA: "", pairTickerB: "", variant: null }, TD.targetReturn, "recent", bars, "10y"]);
  }
  // The other two signals and weekly bars: the page's own firing for the configuration, name by name.
  for (const [ask, settings] of [[{ firingBars: 30 }, { signal: "threshold_cross", threshold: 0.7 }], [{ firingBars: 30 }, { length: 30 }], [{ frequency: "weekly", firingBars: 12 }, {}], [{ frequency: "weekly", firingFilter: "today" }, { signal: "threshold_cross", threshold: 0.7 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("tva", ask, settings, list);
    const want: string[] = [];
    for (const m of list) {
      const w = await tvaWork(m.ticker, spec.settings.frequency);
      if ("skip" in w) continue;
      const sweep = await tSw.runTvaSweep({ workPrices: w.workPrices, workVolumes: w.workVolumes, dailyPrices: w.dailyPrices, weeklyResult: w.weeklyResult, weeklyResampled: w.weeklyResampled, frequency: spec.settings.frequency, freq: w.freq, enabledSignalTypes: [spec.screen.params.signalType], targetReturn: spec.targetReturn } as any);
      if (!sweep) continue;
      const info = tEng.tvaScreenFiring(w, spec.screen.params);
      if (sf.firingMatches(info, false, spec.firingFilter, spec.firingBars)) want.push(`${m.ticker}|${info.lastDate}|${info.signals.at(-1)?.direction === "down" ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `tva ${JSON.stringify([ask, settings])}`);
    if (settings.signal === "threshold_cross") assert.deepEqual([spec.screen.params.threshold, spec.screen.label], [0.7, "Threshold Cross · L=20 smo=5 m=5 k=0.7"]);
    fired += hits.length;
  }

  // ── HARSI, the RSI's levels: the centred RSI line from the engine, its crossings back through the two levels
  // counted here, on the bars the page loads.
  const [hEng, ds] = await Promise.all([import("@/lib/harsiEngine"), import("@/lib/dataService")]);
  const dates = await ds.getDates();
  const harsiData = async (ticker: string, frequency = "daily") => hEng.loadHarsiItemData({ ticker, name: ticker } as any, { runMode: "basket", frequency, resampleMode: harsiResample(frequency), pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset("10y"), variant: null } as any, { dates, combinedBasket: null });
  const deep = HARSI_GRIDS.deep;
  for (const [settings, bars, cfg] of [[{}, 15, [14, 14, 20, -20]], [{ candle_length: 8, rsi_length: 7, overbought: 15, oversold: -15 }, 6, [8, 7, 15, -15]], [{ rsi_length: 21, overbought: 25, oversold: -25, candle_smoothing: 3 }, 40, [14, 21, 25, -25]]] as [Record<string, any>, number, [number, number, number, number]][]) {
    const { hits, spec } = await screenHits("harsi", { firingBars: bars }, settings, list);
    const want: { t: string; at: number; dir: number; n: number }[] = [];
    for (const m of list) {
      const d = await harsiData(m.ticker);
      if (!d) continue;
      // What the signal doesn't read is the deep grid's first value (the page's parser), which sets the warm-up.
      const rsi = doorHarsi(d.closes, d.highs, d.lows, { candleLength: cfg[0], candleSmoothing: settings.candle_smoothing ?? 1, rsiLength: cfg[1], rsiSmoothed: HD.rsiSmoothed, stochLength: deep.stochLength[0], smoothK: deep.smoothK[0], smoothD: deep.smoothD[0], stochFit: HD.stochFit }).rsi as (number | null)[];
      let last: { at: number; dir: number } | null = null;
      for (let i = Math.max(1, Math.max(cfg[0], cfg[1], deep.stochLength[0]) + 30); i < rsi.length; i++) {
        const [cur, prev] = [rsi[i], rsi[i - 1]];
        if (cur == null || prev == null) continue;
        if (prev <= cfg[3] && cur > cfg[3]) last = { at: i, dir: 1 }; else if (prev >= cfg[2] && cur < cfg[2]) last = { at: i, dir: -1 };
      }
      if (last) want.push({ t: m.ticker, ...last, n: rsi.length });
    }
    assert.ok(want.length >= 4, "the names with history");
    fired += held(hits, want, bars, `harsi ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.screen.kind, spec.screen.label, spec.screen.candleLength, spec.screen.rsiLength, spec.screen.ob, spec.screen.os, spec.screen.candleSmoothing, spec.screen.stochLength, spec.firing, spec.settings.runMode, spec.settings.variant],
      ["rsi_threshold", `CL${cfg[0]} RSI${cfg[1]} OB${cfg[2]}/OS${cfg[3]} · rsi_threshold`, cfg[0], cfg[1], cfg[2], cfg[3], null, deep.stochLength[0], { candleSmoothing: settings.candle_smoothing ?? 1, rsiSmoothed: true, stochFit: 80 }, "basket", null]);
  }
  // The other signals and weekly bars: the page's own firing for the configuration, name by name.
  for (const [ask, settings] of [[{ firingBars: 40 }, { signal: "stoch_kd_cross" }], [{ firingBars: 60 }, { signal: "stoch_kd_cross", stoch_length: 21, smooth_k: 5, smooth_d: 2 }], [{ firingBars: 10 }, { signal: "ha_flip", candle_smoothing: 3, confirmation: 1 }], [{ firingBars: 10 }, { signal: "ha_flip" }], [{ firingBars: 60 }, { signal: "composite", lookback: 8 }],
    [{ frequency: "weekly", firingBars: 12 }, {}], [{ frequency: "weekly", firingFilter: "today" }, { signal: "ha_flip" }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("harsi", ask, settings, list);
    const want: string[] = [];
    for (const m of list) {
      const d = await harsiData(m.ticker, spec.settings.frequency);
      const info = d && await hEng.harsiScreenFiring(spec.screen, d, spec.firing);
      if (info && sf.firingMatches(info, false, spec.firingFilter, spec.firingBars)) want.push(`${m.ticker}|${info.lastDate}|${info.signals.at(-1)?.direction === "down" ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `harsi ${JSON.stringify([ask, settings])}`);
    if (settings.signal === "stoch_kd_cross") assert.deepEqual([spec.screen.stochLength, spec.screen.smoothK, spec.screen.smoothD, spec.screen.label], [settings.stoch_length ?? 14, settings.smooth_k ?? 3, settings.smooth_d ?? 3, `CL14 RSI14 Stoch${settings.stoch_length ?? 14} K${settings.smooth_k ?? 3}/D${settings.smooth_d ?? 3} OB20/OS-20 · stoch_kd_cross`]);
    if (settings.signal === "ha_flip") assert.deepEqual([spec.screen.candleSmoothing, spec.firing.candleSmoothing, spec.screen.confirmation], [settings.candle_smoothing ?? 1, settings.candle_smoothing ?? 1, settings.confirmation ?? 0]);
    fired += hits.length;
  }
  const flip = await screenHits("harsi", { firingBars: 10 }, { signal: "ha_flip" }, list), smooth = await screenHits("harsi", { firingBars: 10 }, { signal: "ha_flip", candle_smoothing: 5, confirmation: 2 }, list);
  assert.notDeepEqual(flip.hits.map((h) => `${h.subject}|${h.date}`), smooth.hits.map((h) => `${h.subject}|${h.date}`), "the smoothing and the confirmation move the flips");
  assert.ok(fired >= 30, `${fired} fired`);
});

// ── research_screen, the Evaluate tabs' screens: Momentum, Z-Score, Combo and Dual MA ──
import { MOM_SCREEN_DEFAULTS, MOMENTUM_HORIZONS as PURE_MOM_HORIZONS, momEvalCfg, momScreenLabel } from "@/lib/momentumDefaults";
import { MOMENTUM_HORIZONS as SWEEP_MOM_HORIZONS } from "@/lib/momentumSweep";
import { Z_SCREEN_DEFAULTS, Z_TRANSFORM_LABELS, zScreenLabel } from "@/lib/zscoreDefaults";
import { COMBO_SCREEN_DEFAULTS, buildFilters as PURE_FILTERS, buildTriggers as PURE_TRIGGERS, comboScreenLabel } from "@/lib/comboDefaults";
import { buildFilters as SWEEP_FILTERS, buildTriggers as SWEEP_TRIGGERS } from "@/lib/comboSweep";
import { DUAL_MA_SCREEN_DEFAULTS, SLOPE_METHODS as PURE_SLOPES, dualMaScreenSpec, dualMaScreenSummary, paramsLabel as PURE_PARAMS_LABEL } from "@/lib/dualMaDefaults";
import { SLOPE_METHODS as SWEEP_SLOPES, paramsLabel as SWEEP_PARAMS_LABEL } from "@/lib/dualMaSweep";
import { MA_TYPES as DUAL_MA_TYPES } from "@/lib/movingAverages";
import { MA_TYPES as PURE_MA_TYPES } from "@/lib/maCrossDefaults";
import { evalScreenSpec } from "@/lib/screenAlertDefaults";

test("the Momentum, Z-Score, Combo and Dual MA pages name and save a screened configuration through the modules a screen elsewhere reads", () => {
  const src = (f: string) => fs.readFileSync(f, "utf8");
  const [mom, zp, combo, dual] = ["MomentumOptimizer", "ZScoreOptimizer", "ComboOptimizer", "DualMAOptimizer"].map((f) => src(`client/src/pages/${f}.tsx`));
  // Each page's "Alert me" saves the shared shape, with the shared line.
  assert.match(mom, /spec: evalScreenSpec\(\{\s+tickers: screenScope\.tickers, cfg: screenMeta\.cfg, label: screenMeta\.label, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+settings: momScreenSettings, metric: inputMetricOf\(inputSelection\), firingMode, firingN,\s+\}\),\s+summary: firingScreenSummary\(screenScope\.tickers\.length, screenMeta\.label, firingMode, firingN\),/);
  assert.match(zp, /spec: evalScreenSpec\(\{\s+tickers: screenScope\.tickers, cfg: screenMeta\.cfg, label: screenMeta\.label, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset\),\s+settings: zScreenSettings, firingMode, firingN,\s+\}\),\s+summary: firingScreenSummary\(screenScope\.tickers\.length, screenMeta\.label, firingMode, firingN\),/);
  assert.match(combo, /spec: evalScreenSpec\(\{\s+tickers: screenScope\.tickers, cfg: screenMeta\.cfg, label: screenMeta\.label, range: alertRange\(dateRange, datePreset, createDateRangeFromPreset as any\),\s+settings: comboScreenSettings, firingMode, firingN,\s+\}\),\s+summary: firingScreenSummary\(screenScope\.tickers\.length, screenMeta\.label, firingMode, firingN\),/);
  assert.match(dual, /spec: dualMaScreenSpec\(\{\s+list: screenScope\.list, params: screenCfg\.params, label, inputSelection, frequency: frequency as string,\s+metric: inputMetricOf\(inputSelection\), firingFilter, firingBars,\s+\}\),\s+summary: dualMaScreenSummary\(screenScope\.list\.length, label, firingFilter, firingBars\),/);
  for (const page of [mom, zp, combo, dual]) for (const gone of ['firingMode === "all" ? "recent"', 'firingFilter === "all" ? "within"', "Every night: check"]) assert.ok(!page.includes(gone), gone);
  // The labels, the Evaluate inputs and the firing windows are the modules'.
  for (const line of ["const momConfigLabel = momScreenLabel;", "useMemo((): ScreenCfg => momEvalCfg({ signalMode, lookback: momentumLookback, threshold: evalThreshold, side: evalSide, revMetric: evalRevMetric, revLookback: evalRevLookback }, rollAdj),",
    "useState<SignalMode>(MOM_SCREEN_DEFAULTS.signalMode)", "useState(MOM_SCREEN_DEFAULTS.lookback)", "useState(MOM_SCREEN_DEFAULTS.threshold)", "useState(MOM_SCREEN_DEFAULTS.revMetric)", "useState(MOM_SCREEN_DEFAULTS.revLookback)", 'useState<"long" | "short">(MOM_SCREEN_DEFAULTS.side)', '"mom:firing-n", MOM_SCREEN_DEFAULTS.firingN)']) assert.ok(mom.includes(line), line);
  for (const line of ["zScreenLabel({ transform, frequency, metric: selectedMetric }, window, d, threshold, sigType, side),", "const windowLabelFor = zWindowLabel;", "const TRANSFORM_LABELS = Z_TRANSFORM_LABELS;", "useMemo((): ScreenCfg => zEvalCfg({ window: evalWindow, threshold: evalThreshold, signalType: evalSignalType, side: evalSide, transform, fracDiffD: evalFracDiffD }), [",
    "useState(Z_SCREEN_DEFAULTS.fracDiffD)", "useState(Z_SCREEN_DEFAULTS.window)", "useState(Z_SCREEN_DEFAULTS.threshold)", '(Z_SCREEN_DEFAULTS.signalType)', '(Z_SCREEN_DEFAULTS.side)', '"zscore:firing-n", Z_SCREEN_DEFAULTS.firingN)']) assert.ok(zp.includes(line), line);
  for (const line of ["const comboConfigLabel = comboScreenLabel;", "useMemo((): ScreenCfg => comboEvalCfg(evalTriggerKey, evalFilterKeys, evalDirection), [", '(COMBO_SCREEN_DEFAULTS.direction)', '"combo:firing-n", COMBO_SCREEN_DEFAULTS.firingN)']) assert.ok(combo.includes(line), line);
  for (const line of ["useState<FiringFilter>(DUAL_MA_SCREEN_DEFAULTS.firingFilter)", "useState(DUAL_MA_SCREEN_DEFAULTS.firingBars)", "const label = paramsLabel(screenCfg.params);"]) assert.ok(dual.includes(line), line);
  assert.deepEqual([MOM_SCREEN_DEFAULTS, Z_SCREEN_DEFAULTS, COMBO_SCREEN_DEFAULTS, DUAL_MA_SCREEN_DEFAULTS], [
    { signalMode: "momentum", lookback: 63, threshold: 0.05, side: "long", revMetric: "FFO FY2", revLookback: 63, firingN: 5 }, { window: 63, threshold: 2, signalType: "breakout", side: "long", fracDiffD: 0.4, firingN: 5 },
    { direction: "long", firingN: 5 }, { firingFilter: "within", firingBars: 5 }], "as the pages had them");
  // What moved is one thing, read from both places.
  assert.deepEqual([PURE_MOM_HORIZONS === SWEEP_MOM_HORIZONS, PURE_TRIGGERS === SWEEP_TRIGGERS, PURE_FILTERS === SWEEP_FILTERS, PURE_SLOPES === SWEEP_SLOPES, PURE_PARAMS_LABEL === SWEEP_PARAMS_LABEL], [true, true, true, true, true]);
  assert.deepEqual([...PURE_MA_TYPES].sort(), [...DUAL_MA_TYPES].sort(), "the average types a Dual MA configuration takes");
  assert.deepEqual([momScreenLabel(momEvalCfg({ signalMode: "momentum", lookback: 63, threshold: 0.05, side: "long", revMetric: "FFO FY2", revLookback: 63 }, true)), momScreenLabel({ signalMode: "percentile", lookback: 40, threshold: 0.8, side: "short", revMetric: "x", revLookback: 21, cross: "up" }),
    zScreenLabel({ transform: "none", frequency: "weekly", metric: "P/FFO LTM" }, 52, undefined, -2, "breakout", "long"), Z_TRANSFORM_LABELS.fracdiff, comboScreenLabel({ triggerKey: "RSI(14)↑30", filterKeys: ["Px>MA200", "RSI<40"], direction: "long" }),
    PURE_PARAMS_LABEL({ biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 20, slopeMethod: "diff_pct", slopeLookback: 5, slopeMinPct: 0.001, allowShort: false }), dualMaScreenSummary(1, "x", "today", 5)],
    ["Mom 3M >5% cross [long]", "Pctile 40d ↑80th cross [short]", "Z-Score 52w (1Y) breakout ±2.0σ [long] on P/FFO LTM", "Frac-Diff→Z", "RSI(14)↑30 ∧ Px>MA200 ∧ RSI<40 [long]", "EMA50/WMA20 · Diff + Magnitude(5, 0.10%) · long-only", "Every night: check 1 name for a new x entry on the latest bar."]);
  // What the three Evaluate screens save, key for key; a metric only when the run was on one, never "all".
  const range = { datePreset: "custom", rollingEnd: true };
  assert.equal(JSON.stringify(evalScreenSpec({ tickers: ["A"], cfg: { a: 1 }, label: "L", range, settings: { s: 1 }, metric: "P/FFO LTM", firingMode: "all", firingN: 9 })),
    JSON.stringify({ tickers: ["A"], cfg: { a: 1 }, label: "L", datePreset: "custom", rollingEnd: true, settings: { s: 1 }, metric: "P/FFO LTM", firingMode: "recent", firingN: 9 }));
  const dp = { biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 20, slopeMethod: "diff", slopeLookback: 5, slopeMinPct: 0.001, allowShort: true };
  assert.equal(JSON.stringify(dualMaScreenSpec({ list: [{ ticker: "A", name: "A" }], params: dp, label: "L", inputSelection: { kind: "close", series: "close" }, frequency: "weekly", metric: "P/FFO LTM", firingFilter: "all", firingBars: 9 })),
    JSON.stringify({ list: [{ ticker: "A", name: "A" }], params: dp, label: "L", settings: { inputSelection: { kind: "close", series: "close" }, frequency: "weekly" }, metric: "P/FFO LTM", firingFilter: "within", firingBars: 9 }));
  assert.deepEqual(Object.keys(dualMaScreenSpec({ list: [], params: dp, label: "", inputSelection: null, frequency: "daily", metric: null, firingFilter: "today", firingBars: 1 })), ["list", "params", "label", "settings", "firingFilter", "firingBars"]);
  assert.deepEqual(Object.keys(evalScreenSpec({ tickers: [], cfg: {}, label: "", range, settings: {}, metric: null, firingMode: "today", firingN: 1 })), ["tickers", "cfg", "label", "datePreset", "rollingEnd", "settings", "firingMode", "firingN"]);
});

test("research_screen, Momentum, Z-Score, Combo and Dual MA: the names firing one configuration, as each page's own evaluator finds them", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const agoText = (ago: number) => `fired ${ago === 0 ? "on the latest bar" : `${ago} bar${ago === 1 ? "" : "s"} ago`}`;
  let fired = 0;
  // ── Momentum, the return itself: counted again from the closes of the ten years the screen reads. The return
  // over L bars crossing up to at or over the level (long), or falling under it (short).
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY);
  for (const [settings, bars, L, thr, up] of [[{}, 30, 63, 0.05, true], [{ lookback_days: 21, threshold_pct: -3, signal_side: "short" }, 15, 21, -0.03, false], [{ lookback_days: 126, threshold_pct: 10 }, 60, 126, 0.1, true]] as [Record<string, any>, number, number, number, boolean][]) {
    const { hits, spec } = await screenHits("momentum", { firingBars: bars }, settings, list);
    const want: Record<string, { at: number; n: number }> = {};
    for (const m of list.filter((x) => x.ticker !== "NEW")) {
      const c = series[m.ticker].slice(from);
      let prev: boolean | null = null, last = -1;
      for (let i = L; i < c.length; i++) {
        const above = (c[i] - c[i - L]) / c[i - L] >= thr;
        if (prev !== null && (up ? !prev && above : prev && !above)) last = i;
        prev = above;
      }
      if (last >= 0 && c.length - 1 - last <= bars) want[m.ticker] = { at: last, n: c.length };
    }
    assert.deepEqual(hits.map((h) => h.subject).sort(), Object.keys(want).sort(), `momentum ${JSON.stringify(settings)}`);
    for (const h of hits) assert.deepEqual([h.date, h.direction], [axis[axis.length - want[h.subject].n + want[h.subject].at], up ? 1 : -1], `${h.subject}`);
    assert.deepEqual([spec.cfg, spec.label, spec.settings.frequency, spec.settings.freqKey, spec.settings.inputSelection, spec.firingMode, spec.firingN, spec.datePreset, spec.tickers],
      [{ signalMode: "momentum", lookback: L, threshold: thr, side: up ? "long" : "short", revMetric: "FFO FY2", revLookback: 63, rollAdjust: true }, `Mom ${L === 63 ? "3M" : L === 21 ? "1M" : "6M"} >${(thr * 100).toFixed(0)}% cross [${up ? "long" : "short"}]`, "daily", "daily", { kind: "ohlcv", series: "close" }, "recent", bars, "10y", list.map((m) => m.ticker)]);
    fired += hits.length;
  }
  // Each page's other configurations, weekly bars and the newest bar: the page's own evaluator and its own
  // firing rule, name by name.
  const [mEng, zEng, cEng, dEng, dSw, ois, ds] = await Promise.all([import("@/lib/momentumEngine"), import("@/lib/zscoreEngine"), import("@/lib/comboEngine"), import("@/lib/dualMaEngine"), import("@/lib/dualMaSweep"), import("@/lib/optimizerInputSeries"), import("@/lib/dataService")]);
  const dates = await ds.getDates();
  const evalPages: [string, { evalTicker: (t: string, d: string[], cfg: any, st: any) => Promise<{ dates: string[]; signalIndices: number[] } | null>; firingPass: (b: number | null, m: any, n: number) => boolean; rangeFor: (p: string) => any }, [Partial<ScreenAsk>, Record<string, any>][]][] = [
    ["momentum", { evalTicker: mEng.evalMomScreenTicker, firingPass: mEng.firingPass, rangeFor: (p) => createDateRangeFromPreset(p) }, [
      [{ firingBars: 40 }, { mode: "percentile", threshold_pct: 20 }], [{ firingBars: 120 }, { mode: "revision", threshold_pct: 2 }], [{ frequency: "weekly", firingBars: 20 }, {}], [{ frequency: "monthly", period: "all", firingBars: 12 }, { lookback_days: 126 }], [{ firingFilter: "today" }, { lookback_days: 21, threshold_pct: 0 }]]],
    ["z", { evalTicker: zEng.evalZScreenTicker, firingPass: zEng.firingPass, rangeFor: (p) => zEng.createDateRangeFromPreset(p) }, [
      [{ firingBars: 60 }, {}], [{ firingBars: 60 }, { signal: "reversion", level: 1.5, signal_side: "short" }], [{ firingBars: 250 }, { metric: "close", transform: "robustz", window: 126, signal: "both" }], [{ firingBars: 250 }, { transform: "fracdiff", frac_diff_d: 0.3 }],
      [{ frequency: "weekly", firingBars: 26 }, { window: 52 }], [{ firingBars: 30 }, { metric: "Dividend Yield", level: 1 }]]],
    ["combo", { evalTicker: cEng.evalComboScreenTicker, firingPass: cEng.firingPass, rangeFor: (p) => createDateRangeFromPreset(p) }, [
      [{ firingBars: 60 }, { trigger: "Golden 20/50" }], [{ firingBars: 120 }, { trigger: "RSI(14)↑30", filters: ["Px<MA200"] }], [{ firingBars: 60 }, { trigger: "Death 20/50" }], [{ firingBars: 120 }, { trigger: "ROC(20)↑0", filters: ["RSI>60", "MA50↗"], signal_side: "short" }],
      [{ frequency: "weekly", firingBars: 30 }, { trigger: "Px↑MA20" }]]],
  ];
  for (const [page, eng, cases] of evalPages) {
    let pageFired = 0;
    for (const [ask, settings] of cases) {
      const { hits, spec } = await screenHits(page, ask, settings, list);
      const st = { ...spec.settings, dateRange: eng.rangeFor(spec.datePreset) };
      const want: string[] = [];
      for (const m of list) {
        let r = null;
        try { r = await eng.evalTicker(m.ticker, dates, spec.cfg, st); } catch { /* as the page */ }
        if (!r || !r.signalIndices.length) continue;
        const lastIdx = r.signalIndices.at(-1)!, since = r.dates.length - 1 - lastIdx;
        if (eng.firingPass(since, spec.firingMode, spec.firingN)) want.push(`${m.ticker}|${r.dates[lastIdx]}|${(spec.cfg.side ?? spec.cfg.direction) === "short" ? -1 : 1}`);
      }
      assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `${page} ${JSON.stringify([ask, settings])}`);
      pageFired += hits.length;
    }
    assert.ok(pageFired >= 3, `${page}: ${pageFired} fired`);
    fired += pageFired;
  }
  // What each of the three saves for what was asked.
  const z = (await screenHits("z", { frequency: "weekly" }, { transform: "fracdiff", window: 52, level: 1.5, signal: "both", signal_side: "short", frac_diff_d: 0.3 }, list)).spec;
  assert.deepEqual([z.cfg, z.label, z.settings.selectedMetric, z.settings.freqKey, z.settings.frequency], [{ window: 52, threshold: 1.5, signalType: "both", side: "short", transform: "fracdiff", fracDiffD: 0.3 }, "Frac-Diff→Z 52w (1Y) d=0.3 both ±1.5σ [short] on P/FFO LTM", "P/FFO LTM", "weekly", "weekly"]);
  const co = (await screenHits("combo", {}, { trigger: "Death 50/200", filters: ["RSI>70"] }, list)).spec, coLong = (await screenHits("combo", {}, { trigger: "Death 50/200", signal_side: "long" }, list)).spec;
  assert.deepEqual([co.cfg, co.label, coLong.cfg.direction, co.settings.inputSelection, co.settings.frequency], [{ triggerKey: "Death 50/200", filterKeys: ["RSI>70"], direction: "short" }, "Death 50/200 ∧ RSI>70 [short]", "long", { kind: "close", series: "close" }, "daily"]);
  const comboPage = SCREENS.find((p) => p.key === "combo")!;
  assert.match(comboPage.refuse!(comboPage.settings.parse({ trigger: "Golden 10/50", filters: ["RSI<30", "RSI under 30"] }))!, /no filter "RSI under 30"/);
  assert.throws(() => comboPage.settings.parse({ trigger: "Golden cross" }));
  assert.throws(() => comboPage.settings.parse({}), "a trigger has to be named");

  // ── Dual MA: the page's own series and backtest of the configuration, its last entry and where it stands.
  const dualPage = SCREENS.find((p) => p.key === "dualma")!;
  for (const [ask, settings] of [[{ firingBars: 30 }, {}], [{ firingBars: 60 }, { bias_type: "SMA", bias_length: 100, trigger_type: "EMA", trigger_length: 10, slope: "ols", slope_lookback: 10 }], [{ firingBars: 60 }, { allow_short: false, slope: "diff_pct", slope_min_pct: 0.05 }],
    [{ frequency: "weekly", firingBars: 20 }, { bias_length: 20, trigger_length: 5 }], [{ firingFilter: "today" }, { bias_length: 10, trigger_length: 3 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("dualma", ask, settings, list);
    const st = { ...spec.settings, dateRange: (ois as any).createDateRange() }, bpy = dSw.barsPerYearFor(st.frequency);
    const want: string[] = [];
    for (const m of list) {
      let row = null;
      try { const s = await dEng.loadDualMaSeries(m.ticker, st); if (s) row = dEng.dualMaScreenRow(s, spec.params, bpy); } catch { /* as the page */ }
      const e = row?.lastEntry;
      if (!e || (spec.firingFilter === "today" ? e.barsAgo !== 0 : e.barsAgo > spec.firingBars)) continue;
      want.push(`${m.ticker}|${e.date}|${e.side === "short" ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `dualma ${JSON.stringify([ask, settings])}`);
    assert.deepEqual([spec.label, spec.firingFilter, "datePreset" in spec, spec.settings.inputSelection, spec.list.length], [PURE_PARAMS_LABEL(spec.params), ask.firingFilter === "today" ? "today" : "within", false, { kind: "close", series: "close" }, list.length]);
    if (settings.allow_short === false) assert.ok(hits.every((h) => h.direction === 1) && spec.params.slopeMinPct === 0.0005, "long entries only");
    fired += hits.length;
  }
  assert.deepEqual((await screenHits("dualma", {}, {}, list)).spec.params, { biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 20, slopeMethod: "diff", slopeLookback: 5, slopeMinPct: 0.001, allowShort: true });
  assert.match(dualPage.refuse!(dualPage.settings.parse({ bias_length: 20, trigger_length: 20 }))!, /trigger_length has to be under bias_length/);
  assert.ok(fired >= 25, `${fired} fired`);
  void agoText;
});

// ── Screen, the scanner pages and MA Cross (B4) ────────────────────────────────────────────────────────────────
import { maSignalDetailText, MA_FRESH_SIGNAL_TYPES, PRICE_CROSS_PERIODS as PURE_PX_PERIODS, FAST_PERIODS as PURE_FAST, SLOW_PERIODS as PURE_SLOW, maCrossLabel as PURE_MA_LABEL } from "@/lib/maCrossDefaults";
import { PRICE_CROSS_PERIODS as SWEEP_PX_PERIODS } from "@/lib/maSweep";
import { hasFreshInfo as ENGINE_FRESH } from "@/lib/maCrossEngine";
import { SCAN_DATE_PRESETS, typedNamesScope } from "@/lib/scanScopeDefaults";
import { DATE_PRESETS as PAGE_DATE_PRESETS } from "@/lib/datePresets";
import { applyScope, savedScopeFields } from "@/lib/groupScope";
import { GAP_FILL_DEFAULTS } from "@/lib/gapFillDefaults";
import { FIB_DEFAULTS } from "@/lib/fibDefaults";
import { DEFAULT_FIB_CONFIG } from "@/lib/fibAnalysis";
import { MA_SLOPE_SCAN_DEFAULTS, slopePrimaryHorizon } from "@/lib/maSlopeDefaults";

test("the MA Cross, Gap Fill, Fibonacci and MA Slope pages save their screens through the modules a screen elsewhere reads", () => {
  const src = (f: string) => fs.readFileSync(f, "utf8");
  // MA Cross: the page's "Alert me", the sweep's names and the engine's "fresh" all read the one module.
  const ma = src("client/src/pages/MACrossoverOptimizer.tsx"), sweep = src("client/src/lib/maSweep.ts");
  for (const line of ["spec: maCrossScreenSpec({", "maScope: optimizerMaScope, screen: screenCfg, firingFilter, metric: inputMetric,", "summary: maCrossScreenSummary(list.length, screenCfg, firingFilter),",
    "useState<FiringFilter>(MA_CROSS_SCREEN_DEFAULTS.firingFilter)", "setFiringFilter(MA_CROSS_SCREEN_DEFAULTS.firingFilter);", "setScreenCfg({ label: data.cfg.configLabel, config: c, side, signalType: c.signalType ?? signalType });"]) assert.ok(ma.includes(line), line);
  for (const line of ["configLabel: maCrossLabel(fastType, slowType, fast, slow),", "configLabel: maPriceCrossLabel(type, period),", "export { FAST_PERIODS, SLOW_PERIODS, PRICE_CROSS_PERIODS };"]) assert.ok(sweep.includes(line), line);
  assert.ok(FAST_PERIODS === PURE_FAST && SLOW_PERIODS === PURE_SLOW && SWEEP_PX_PERIODS === PURE_PX_PERIODS, "the sweep's grid is the module's");
  assert.deepEqual([PURE_PX_PERIODS.length, PURE_PX_PERIODS[0], PURE_PX_PERIODS[99], PURE_MA_LABEL("SMA", "SMA", 10, 50), PURE_MA_LABEL("EMA", "SMA", 20, 100)], [100, 2, 200, "SMA 10/50", "EMA20/SMA100"]);
  for (const t of ["crossover", "price_cross", "combo", "triple_price", "ma_stack", "ma_slope", "indicator_ma"]) assert.equal(ENGINE_FRESH(t), MA_FRESH_SIGNAL_TYPES.includes(t), t);
  // A signal's own figures as one line: the page's table, its Screen and the nightly card word them with one function.
  assert.ok(ma.includes("return maSignalDetailText(tr.currentDetailByConfig?.[label], money);") && fs.readFileSync("server/alerts/adapters.ts", "utf8").includes("const d = maSignalDetailText(slot?.currentDetailByConfig?.[label], !metric);"));
  assert.deepEqual([
    maSignalDetailText({ price: 51.234, fastMA: 49.1, slowMA: 1234.5, fastType: "SMA", slowType: "EMA", fastPeriod: 50, slowPeriod: 200, freq: "daily" }),
    maSignalDetailText({ price: 9.87654, ma: 10.5, maType: "HMA", fastPeriod: 20, freq: "weekly" }), maSignalDetailText({ price: 14.2, ma: 13.9, maType: "SMA", fastPeriod: 50, freq: "monthly_on_daily" }, false),
    maSignalDetailText({ price: 3.2, freq: "weekly_on_daily" }), maSignalDetailText({ price: NaN, ma: 2, maType: "SMA", fastPeriod: 10, freq: "monthly" }), maSignalDetailText({}), maSignalDetailText(null),
  ], ["SMA50 $49.10 vs EMA200 $1235 · daily", "$9.877 vs HMA20 $10.50 · weekly", "14.20 vs SMA50 13.90 · monthly→daily", "$3.200 · weekly→daily", "– vs SMA10 $2.000 · monthly", null, null]);
  assert.deepEqual([ENGINE_FRESH("crossover"), ENGINE_FRESH("price_cross"), ENGINE_FRESH("ma_slope")], [true, true, false]);

  // Gap Fill and Fibonacci: state from the modules, "Alert me" through them, the presets the menus offer.
  const gap = src("client/src/pages/GapFillScreener.tsx"), fib = src("client/src/pages/FibScreener.tsx");
  for (const line of ["useState(GAP_FILL_DEFAULTS.datePreset)", "useState(GAP_FILL_DEFAULTS.minGapPct)", "(GAP_FILL_DEFAULTS.dirFilter)", "useState(GAP_FILL_DEFAULTS.includeFilled)", "(GAP_FILL_DEFAULTS.bars)",
    "spec: gapFillScreenSpec(scanPool, { datePreset, minGapPct, dirFilter, bars }),", "summary: gapFillScreenSummary(scanPool.length, { minGapPct, dirFilter, bars }),", "{DATE_PRESETS.map((p) => (<option key={p.key} value={p.key}>{p.label}</option>))}"]) assert.ok(gap.includes(line), line);
  for (const line of ["(FIB_DEFAULTS.mode)", "(FIB_DEFAULTS.freq)", "useState(FIB_DEFAULTS.datePreset)", "useState(FIB_DEFAULTS.lookbackBars)", "useState(FIB_DEFAULTS.tolPct)", "useState(FIB_DEFAULTS.bounceThreshPct)", "useState(FIB_DEFAULTS.bounceLookahead)",
    "useState(FIB_DEFAULTS.holdBars)", "useState(FIB_DEFAULTS.recentBounceBars)", "useState(FIB_DEFAULTS.maxAbsDistPct)", "useState(FIB_DEFAULTS.minTouchesFilter)", "useState(FIB_DEFAULTS.onlyRecentBounces)", "(FIB_DEFAULTS.levelKind)",
    "for (const t of scanPool) yield fibNameTarget(t);", "return { spec: fibScreenSpec([...iterTargets()], screen), summary: fibScreenSummary(targetCount, screen) };",
    "const screen = { mode, freq, datePreset, metric: metricSel, lookbackBars, tolPct, bounceThreshPct, bounceLookahead, holdBars, recentBounceBars, levelKind, maxAbsDistPct, minTouchesFilter, onlyRecentBounces };"]) assert.ok(fib.includes(line), line);
  assert.deepEqual([...SCAN_DATE_PRESETS], PAGE_DATE_PRESETS.map((p) => p.key), "the scanners' own date menu");
  assert.deepEqual([GAP_FILL_DEFAULTS.datePreset, FIB_DEFAULTS.datePreset].map((p) => (SCAN_DATE_PRESETS as readonly string[]).includes(p)), [true, true]);
  // The page's on-screen percents, ÷ 100, are the engine's own defaults.
  assert.deepEqual({ lookbackBars: FIB_DEFAULTS.lookbackBars, tolerancePct: FIB_DEFAULTS.tolPct / 100, bounceLookahead: FIB_DEFAULTS.bounceLookahead, bounceThresholdPct: FIB_DEFAULTS.bounceThreshPct / 100, holdBars: FIB_DEFAULTS.holdBars,
    recentBounceBars: FIB_DEFAULTS.recentBounceBars }, DEFAULT_FIB_CONFIG);

  // MA Slope: the Scan and its alert build one mode; the page's settings start from the module.
  const slope = src("client/src/pages/MaSlope.tsx");
  for (const line of ["const mode = maSlopeScanMode(settings) as ScanMode;", "spec: maSlopeScreenSpec({ targets, liveBasketId: live ? scope.basketId : null, freq, settings, primaryHorizonBars: primaryH, metric: onMetric ? metricSel : null }),",
    "fixedType: MA_SLOPE_SCAN_DEFAULTS.fixedType as MaType,", "fixedPeriod: MA_SLOPE_SCAN_DEFAULTS.fixedPeriod,", "scanKind: MA_SLOPE_SCAN_DEFAULTS.scanKind,", "autoTypes: [...MA_SLOPE_SCAN_DEFAULTS.autoTypes] as MaType[],",
    "autoPeriods: [...MA_SLOPE_SCAN_DEFAULTS.autoPeriods],", "freshBars: MA_SLOPE_SCAN_DEFAULTS.freshBars,", "useState<number>(() => defaultPrimaryHorizon(loadSettings().freq))"]) assert.ok(slope.includes(line), line);
  assert.equal(slope.split("maSlopeScanMode(settings)").length - 1, 1, "the Scan builds its mode in one place; the alert's spec builds it from the same settings");
  for (const f of ["daily", "weekly", "monthly", "hourly"] as const) assert.equal(defaultPrimaryHorizon(f), slopePrimaryHorizon(f));
  assert.deepEqual([slopePrimaryHorizon("daily"), slopePrimaryHorizon("weekly"), slopePrimaryHorizon("monthly"), MA_SLOPE_SCAN_DEFAULTS.fixedType, MA_SLOPE_SCAN_DEFAULTS.freshBars], [21, 4, 1, "EMA", 3]);

  // "Exactly these names" as a group scope: restored by the page's own rules, it is those names, listed or not.
  const pool = [{ ticker: "AAA", name: "A" }, { ticker: "BBB", name: "B" }, { ticker: "CCC", name: "C" }];
  const f = savedScopeFields(typedNamesScope(["BBB", "ZZZ", "AAA"]));
  assert.deepEqual([f.source, f.start, f.limit, [...f.manual!], [...f.nations!], [...f.exchanges!]], ["workbook", "blank", null, ["BBB", "ZZZ", "AAA"], [], []]);
  const members = applyScope(pool, { filters: f.filters!, nations: f.nations!, exchanges: f.exchanges!, manual: f.manual!, limit: f.limit ?? null, start: f.start! });
  assert.deepEqual(members.map((m) => m.ticker).sort(), ["AAA", "BBB", "ZZZ"]);
  assert.deepEqual(applyScope(pool, { filters: f.filters!, nations: new Set(), exchanges: new Set(), manual: new Set(), limit: null, start: "blank" }), [], "a blank start with nothing typed is nothing");
});

test("research_screen, MA Cross, Gap Fill, Fibonacci and MA Slope: what each page's own scan finds now", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY);
  const sma = (c: number[], n: number) => c.map((_, i) => (i < n - 1 ? null : c.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n));
  let found = 0;
  // ── MA Cross on simple averages, counted again from the closes of the ten years the run reads: where the fast
  // average stands against the slow one on the last bar, and whether the newest change of side came within the
  // engine's window (63 bars for two averages, 21 for the price against one).
  for (const [settings, fastN, slowN, window] of [[{}, 50, 200, 63], [{ fast: 10, slow: 50 }, 10, 50, 63], [{ fast: 20, slow: 100 }, 20, 100, 63], [{ signal: "price_cross", length: 20 }, 1, 20, 21], [{ signal: "price_cross", length: 100 }, 1, 100, 21]] as [Record<string, any>, number, number, number][]) {
    const want: Record<string, { side: 1 | -1; fresh: boolean }> = {};
    for (const m of list) {
      const c = series[m.ticker].slice(from), fast = fastN === 1 ? c : sma(c, fastN), slow = sma(c, slowN), last = c.length - 1;
      if (fast[last] == null || slow[last] == null) continue;
      let fresh = false;
      for (let i = last; i > Math.max(0, last - window); i--) {
        if (fast[i] == null || slow[i] == null || fast[i - 1] == null || slow[i - 1] == null) continue;
        if ((fast[i]! > slow[i]!) !== (fast[i - 1]! > slow[i - 1]!)) { fresh = true; break; }
      }
      want[m.ticker] = { side: fast[last]! > slow[last]! ? 1 : -1, fresh };
    }
    for (const side of ["long", "short"] as const) for (const cross of ["fresh", "standing"] as const) {
      const { hits, spec } = await screenHits("macross", {}, { ...settings, signal_side: side, cross }, list);
      const names = Object.keys(want).filter((t) => want[t].side === (side === "long" ? 1 : -1) && (cross === "standing" || want[t].fresh)).sort();
      assert.deepEqual(hits.map((h) => h.subject).sort(), names, `macross ${JSON.stringify(settings)} ${side} ${cross}`);
      assert.ok(hits.every((h) => h.direction === (side === "long" ? 1 : -1) && /^[▲▼] /.test(h.label)), "each hit's side and its signal");
      // The card's detail is the configuration and the signal's own figures, worded as the page's table words them.
      const figures = fastN === 1 ? new RegExp(`^Price × SMA ${slowN} · \\$[\\d.]+ vs SMA${slowN} \\$[\\d.]+ · daily$`) : new RegExp(`^SMA ${fastN}/${slowN} · SMA${fastN} \\$[\\d.]+ vs SMA${slowN} \\$[\\d.]+ · daily$`);
      for (const h of hits) assert.match(h.detail, figures, `${h.subject}: ${h.detail}`);
      assert.deepEqual([spec.screen.label, spec.firingFilter, spec.settings.scopeTypes], [fastN === 1 ? `Price × SMA ${slowN}` : `SMA ${fastN}/${slowN}`, cross === "standing" ? "state" : "fresh", ["SMA"]]);
      found += hits.length;
    }
    assert.ok(Object.keys(want).length >= 5, "the names with enough bars each stand on a side");
  }
  // Two types, and weekly bars: every name with enough bars stands long or short, never both.
  for (const [ask, settings] of [[{}, { ma_type: "EMA", slow_type: "SMA", fast: 20, slow: 100 }], [{ frequency: "weekly" }, { fast: 10, slow: 50 }], [{ frequency: "monthly", period: "all" }, { signal: "price_cross", ma_type: "HMA", length: 12 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const long = (await screenHits("macross", ask, { ...settings, signal_side: "long", cross: "standing" }, list)).hits.map((h) => h.subject);
    const short = (await screenHits("macross", ask, { ...settings, signal_side: "short", cross: "standing" }, list)).hits.map((h) => h.subject);
    assert.deepEqual([...long, ...short].sort(), ["AAA", "BBB", "NOVOL", "SOLO", "T1"], `macross ${JSON.stringify([ask, settings])}`);
    const fresh = (await screenHits("macross", ask, { ...settings, signal_side: "long", cross: "fresh" }, list)).hits.map((h) => h.subject);
    assert.ok(fresh.every((t) => long.includes(t)), "a fresh cross is on the side it crossed to");
  }

  // ── Gap Fill: a name with jumps in it, its gaps counted again from its bars. A gap up is a low over the bar
  // before's high; it is open while no later low has come back to that high.
  let p = 100;
  series.GAPS = axis.map((_, i) => (p *= 1 + (i % 97 === 50 ? 0.06 : i % 131 === 70 ? -0.06 : (rnd() - 0.5) * 0.01)));
  const gl = [...list, { ticker: "GAPS", name: "GAPS" }];
  for (const [period, days, settings] of [["1y", 252, {}], ["5y", 1260, { min_gap_pct: 3, direction: "up" }], ["2y", 504, { direction: "down" }], ["10y", 2520, { min_gap_pct: 4.5 }]] as [string, number, Record<string, any>][]) {
    const { hits, spec } = await screenHits("gapfill", { period }, settings, gl);
    const start = new Date(Date.now() - Math.round(days * (365.25 / 252)) * 86_400_000).toISOString().slice(0, 10);
    const k0 = axis.findIndex((d) => d >= start), c = series.GAPS.slice(k0), d = axis.slice(k0), H = c.map((v) => v * 1.01), L = c.map((v) => v * 0.99);
    const min = settings.min_gap_pct ?? 0.5, dir = settings.direction ?? "both", want: string[] = [];
    for (let t = 1; t < c.length; t++) {
      const up = L[t] > H[t - 1], down = H[t] < L[t - 1];
      if (!up && !down) continue;
      const level = up ? H[t - 1] : L[t - 1], size = (Math.abs((up ? L[t] : H[t]) - level) / level) * 100;
      if (size < min || (dir !== "both" && dir !== (up ? "up" : "down"))) continue;
      let filled = false;
      for (let u = t + 1; u < c.length; u++) if (up ? L[u] <= level : H[u] >= level) { filled = true; break; }
      if (!filled) want.push(`GAPS|${d[t]}|${up ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `gapfill ${period} ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.items.length, spec.datePreset, spec.minGapPct, spec.dirFilter, "bars" in spec], [7, period, min, dir, false]);
    found += hits.length;
  }
  // Weekly: completed weeks only; every gap listed is a weekly one.
  const gw = await screenHits("gapfill", { frequency: "weekly", period: "5y" }, { min_gap_pct: 1 }, gl);
  assert.ok(gw.spec.bars === "weekly" && gw.hits.every((h) => h.subject === "GAPS" && /^open weekly gap (up|down) /.test(h.label)), "weekly gaps");

  // ── Fibonacci: the page's own scan and table filter, name by name.
  const [fibEng, dp] = await Promise.all([import("@/lib/fibScreenEngine"), import("@/lib/datePresets")]);
  for (const [ask, settings] of [[{}, {}], [{}, { within_pct: 10 }], [{ period: "2y" }, { within_pct: 6, levels: "retracement", lookback_bars: 120 }], [{ frequency: "weekly", period: "10y" }, { within_pct: 8, levels: "extension" }],
    [{}, { within_pct: 15, min_touches: 2 }], [{ frequency: "monthly", period: "10y" }, { within_pct: 20, lookback_bars: 36, only_recent_bounces: true, recent_bounce_bars: 12 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("fib", ask, settings, list);
    const want: string[] = [];
    for (const item of spec.targets) {
      let r: any;
      try { r = await fibEng.fibScanItem(item, { dateRange: dp.getDateRangeFromPreset(spec.datePreset), freq: spec.freq, fibCfg: spec.fibCfg, metric: null }, { globalDates: [] }); } catch { continue; }
      const row = "skip" in r ? null : fibEng.fibDisplayRow(r.row, spec.filters);
      if (row) want.push(`${item.key}|${row.nearest.kind}|${row.nearest.ratio}|${row.nearest.distancePct >= 0 ? 1 : -1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.key}|${h.direction}`).sort(), want.sort(), `fib ${JSON.stringify([ask, settings])}`);
    const within = settings.within_pct ?? 3;
    for (const h of hits) assert.ok(Number(/\(([\d.]+)% away\)/.exec(h.label)![1]) <= within + 0.005, `${h.subject} is within ${within}%: ${h.label}`);
    if (settings.levels && settings.levels !== "all") assert.ok(hits.every((h) => h.label.includes(` ${settings.levels} `)), "only the kind of level asked for");
    found += hits.length;
  }
  // A wider reach never loses a name.
  const near = (await screenHits("fib", {}, { within_pct: 2 }, list)).hits.map((h) => h.subject), far = (await screenHits("fib", {}, { within_pct: 12 }, list)).hits.map((h) => h.subject);
  assert.ok(near.every((t) => far.includes(t)) && far.length > near.length, `${near.length} within 2%, ${far.length} within 12%`);

  // ── MA Slope: the page's own Scan on the fixed configuration; a hit is a fresh turn of that average.
  const slopeSweep = await import("@/lib/maSlopeSweep");
  for (const [ask, settings] of [[{}, { fresh_bars: 30 }], [{}, { ma_type: "SMA", length: 20, fresh_bars: 15 }], [{ frequency: "weekly" }, { length: 10, fresh_bars: 12, horizon: "3M" }], [{}, { ma_type: "HMA", length: 30, fresh_bars: 10, threshold_k: 0, curvature: false }],
    [{ frequency: "monthly" }, { length: 6, fresh_bars: 12, horizon: "1Y", min_events: 3, holdout_pct: 0 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("maslope", ask, settings, list);
    const rows = await slopeSweep.runUniverseScan({ tickers: spec.targets, freq: spec.freq, mode: spec.mode, freshBars: spec.freshBars, primaryHorizonBars: spec.primaryHorizonBars, minEvents: spec.minEvents, holdoutFrac: spec.holdoutFrac });
    const fresh = rows.filter((r: any) => r.fresh && r.status === "ok" && r.best?.lastEvent).map((r: any) => `${r.ticker}|${r.best.lastEvent.dailyDate}|${r.best.lastEvent.direction === "up" ? 1 : -1}`);
    const got = hits.map((h) => `${h.subject}|${h.date}|${h.direction}`);
    assert.ok(got.every((x) => fresh.includes(x)), `maslope ${JSON.stringify([ask, settings])}: each hit is a fresh turn of the page's scan`);
    assert.ok(hits.every((h) => h.label.includes(`${spec.mode.params.maType.toUpperCase()} ${spec.mode.params.period}`) && /slope flip|curvature flip/.test(h.label)), "each hit names the average");
    if (settings.curvature === false) assert.ok(hits.every((h) => h.label.includes("slope flip")), "no curvature turns when they aren't detected");
    assert.deepEqual([spec.universe, spec.mode.kind, "metric" in spec], [{ kind: "list" }, "fixed", false]);
    assert.deepEqual([spec.mode.params.maType, spec.mode.params.period, spec.freshBars, spec.mode.params.detectCurvature, spec.mode.params.thresholdK], [settings.ma_type ?? "EMA", settings.length ?? 50, settings.fresh_bars ?? 3, settings.curvature ?? true, settings.threshold_k ?? 0.3]);
    found += hits.length;
  }
  // A longer window never loses a name.
  const few = (await screenHits("maslope", {}, { ma_type: "SMA", length: 20, fresh_bars: 3 }, list)).hits.map((h) => h.subject), many = (await screenHits("maslope", {}, { ma_type: "SMA", length: 20, fresh_bars: 60 }, list)).hits.map((h) => h.subject);
  assert.ok(few.every((t) => many.includes(t)) && many.length >= 3, `${few.length} within 3 bars, ${many.length} within 60`);
  delete series.GAPS;
  assert.ok(found >= 40, `${found} found`);
});

// ── Screen: the Reversion Scanner and Fractal Trendline (B4) ───────────────────────────────────────────────────
import { ATL_SCREEN_DEFAULTS, atlScreenSpec } from "@/lib/autoTrendlineDefaults";
import { SCANNER_DEFAULTS, SCANNER_PAIR_ALERT as PURE_PAIR_RULE, scannerScreenSpec } from "@/lib/scannerDefaults";
import { SCANNER_PAIR_ALERT as ROW_PAIR_RULE } from "@/lib/scannerPairRow";

test("the Reversion Scanner and Fractal Trendline pages save their screens through the modules a screen elsewhere reads", () => {
  const src = (f: string) => fs.readFileSync(f, "utf8");
  const sc = src("client/src/pages/Scanner.tsx"), tl = src("client/src/pages/AutoTrendlineBacktest.tsx");
  for (const line of ["useState<ScanMode>(SCANNER_DEFAULTS.scanMode)", '(SCANNER_DEFAULTS.scanBars)', "useState(SCANNER_DEFAULTS.minN)", "const [pairRule, setPairRule] = useState(SCANNER_PAIR_ALERT);", "spec: scannerScreenSpec({",
    'tickers: activeTickers, mode: scanMode, minN, pairRule, universe: universeMode === "classification" && !universePin.exact ? alertUniverseOfScope(group.serialize()) : { kind: "list" },', "metric: isPriceMetric(metric) ? null : metric, bars: effScanBars,",
    "summary: scannerScreenSummary({ names: activeTickers.length, mode: scanMode, minN, pairRule, metric: isPriceMetric(metric) ? null : metric }),", 'const effScanBars: "daily" | "weekly" = scanMode === "singles" ? scanBars : "daily";']) assert.ok(sc.includes(line), line);
  assert.ok(ROW_PAIR_RULE === PURE_PAIR_RULE, "the pair rule the rows score against is the module's");
  assert.deepEqual([SCANNER_DEFAULTS, PURE_PAIR_RULE], [{ scanMode: "singles", scanBars: "daily", minN: 20 }, { minN: 100, minTradeHit: 75, minMovePct: 3, top: 25 }]);
  for (const line of ["useState(ATL_SCREEN_DEFAULTS.liveOnly)", "useState(ATL_SCREEN_DEFAULTS.liveMaxBars)", "spec: atlScreenSpec({", "tickers: tickerList, baskets: usedBaskets, settings: { minBars, nValues, minSignals, enabledKinds, timeframe, scopeMode, inputSelection },",
    "colFilters: cf.active.length ? cf.filters : null, primaryHorizon, firingBars: liveMaxBars, metric,", "filtered = filtered.filter((r: BacktestRow) => r.barsSinceLast <= liveMaxBars);"]) assert.ok(tl.includes(line), line);
  assert.deepEqual(ATL_SCREEN_DEFAULTS, { liveOnly: false, liveMaxBars: 20 });
  // The builders, on what a page can hold that a screen made elsewhere doesn't send: column filters, a price-only
  // row, a metric; the scanner's metric on singles only, weekly bars.
  assert.equal(JSON.stringify(atlScreenSpec({ tickers: [{ ticker: "A", name: "a", sector: "S" }, { ticker: "P", name: "p", priceOnly: true, x: 1 }], baskets: [{ id: "b" }],
    settings: { minBars: 100, nValues: [5, 8], minSignals: 3, enabledKinds: new Set(["cross_above_upper"]), timeframe: "weekly", scopeMode: "universe", inputSelection: { kind: "workbook", metric: "M" } },
    colFilters: { hitRate: { min: 0.6 } }, primaryHorizon: "3M", firingBars: 7, metric: "M" })),
    JSON.stringify({ tickers: [{ ticker: "A", name: "a", sector: "S" }, { ticker: "P", name: "p" }], baskets: [{ id: "b" }],
      settings: { minBars: 100, nValues: [5, 8], minSignals: 3, enabledKinds: ["cross_above_upper"], timeframe: "weekly", scopeMode: "universe", inputSelection: { kind: "workbook", metric: "M" } },
      colFilters: { hitRate: { min: 0.6 } }, primaryHorizon: "3M", firingBars: 7, metric: "M" }));
  const rule = { minN: 50, minTradeHit: 60, minMovePct: 2, top: 9 };
  assert.equal(JSON.stringify(scannerScreenSpec({ tickers: ["A", "B"], mode: "singles", minN: 15, pairRule: rule, universe: { kind: "class", source: "global" }, metric: "P/FFO", bars: "weekly" })),
    JSON.stringify({ tickers: ["A", "B"], mode: "singles", minN: 15, pairRule: rule, universe: { kind: "class", source: "global" }, metric: "P/FFO", bars: "weekly" }));
  assert.deepEqual(Object.keys(scannerScreenSpec({ tickers: ["A", "B"], mode: "pairs", minN: 15, pairRule: rule, universe: { kind: "list" }, metric: "P/FFO", bars: "daily" })), ["tickers", "mode", "minN", "pairRule", "universe"]);
});

test("research_screen, the Reversion Scanner and Fractal Trendline: what each page's own scan finds now", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  let found = 0;
  // ── The Reversion Scanner: the page's own row for each name and each pair, and the table's "hide small" rule.
  const scan = await import("@/lib/scannerEngine");
  for (const [ask, settings] of [[{}, {}], [{}, { min_n: 5 }], [{}, { min_n: 400 }], [{ frequency: "weekly" }, { min_n: 10 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("scanner", ask, settings, list);
    const want: string[] = [];
    for (const t of spec.tickers as string[]) {
      const prices = await scan.loadScannerPrices(t);
      if (!prices) continue;
      const r = scan.scannerSingleRow(t, "—", prices, undefined, spec.bars === "weekly" ? "weekly" : "daily") as any;
      if (!scan.scannerRowShown(r, true, spec.minN) || (r.direction !== "long" && r.direction !== "short")) continue;
      want.push(`${t}|${r.bestSignal}|${r.bestBucketLabel}|${r.direction === "long" ? 1 : -1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.key.split("|").slice(0, 3).join("|")}|${h.direction}`).sort(), want.sort(), `scanner ${JSON.stringify([ask, settings])}`);
    assert.ok(hits.every((h) => /^[▲▼] (LONG|SHORT) · /.test(h.label) && / · n \d+ · /.test(h.detail)), "each hit says its side, its signal and its sample");
    assert.deepEqual([spec.mode, spec.universe, "metric" in spec, spec.bars ?? "daily", spec.minN], ["singles", { kind: "list" }, false, ask.frequency ?? "daily", settings.min_n ?? 20]);
    found += hits.length;
  }
  assert.ok((await screenHits("scanner", {}, { min_n: 5 }, list)).hits.length >= (await screenHits("scanner", {}, { min_n: 400 }, list)).hits.length, "a higher sample floor never adds a name");
  for (const settings of [{ mode: "pairs", pair_min_samples: 20, pair_min_worked_pct: 50, pair_min_move_pct: 0.5, pair_top: 4 }, { mode: "pairs", pair_min_samples: 20, pair_min_worked_pct: 50, pair_min_move_pct: 0.5, pair_top: 50 }, { mode: "pairs" }]) {
    const { hits, spec } = await screenHits("scanner", {}, settings, list);
    const prices = new Map<string, any>();
    for (const t of spec.tickers as string[]) { const p = await scan.loadScannerPrices(t); if (p) prices.set(t, p); }
    const legs = (spec.tickers as string[]).filter((t) => prices.has(t)), scored: [string, number][] = [];
    for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
      const r = scan.scannerPairRow(legs[i], legs[j], "—", "—", prices.get(legs[i]), prices.get(legs[j])) as any;
      if (!scan.scannerRowShown(r, true, spec.minN) || (r.direction !== "long_ratio" && r.direction !== "short_ratio")) continue;
      const score = scan.scannerPairAlertScore(r, spec.pairRule);
      if (score != null) scored.push([`${legs[i]}/${legs[j]}|${r.direction === "long_ratio" ? 1 : -1}`, score]);
    }
    const want = scored.sort((x, y) => y[1] - x[1]).slice(0, spec.pairRule.top).map((x) => x[0]);
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.direction}`).sort(), [...want].sort(), `scanner ${JSON.stringify(settings)}`);
    assert.ok(hits.length <= spec.pairRule.top && hits.every((h) => /LONG A \/ SHORT B|SHORT A \/ LONG B/.test(h.label)), "pairs say which leg is long");
    assert.deepEqual(spec.pairRule, { minN: settings.pair_min_samples ?? 100, minTradeHit: settings.pair_min_worked_pct ?? 75, minMovePct: settings.pair_min_move_pct ?? 3, top: settings.pair_top ?? 25 });
    found += hits.length;
  }

  // ── Fractal Trendline: the crosses counted again from the bars. A row is listed when the newest cross of its
  // kind on its length came within the window.
  const KINDS: Record<string, string> = { breakout: "cross_above_upper", bounce: "cross_above_lower", rejection: "cross_below_upper", breakdown: "cross_below_lower" };
  for (const [ask, settings, lengths] of [[{}, {}, [10]], [{ firingBars: 60 }, { length: 5, min_crosses: 3 }, [5]], [{ firingBars: 120 }, { sweep: true, lengths: "5,20", bounce: false, breakdown: false }, [5, 20]], [{ firingBars: 250 }, { length: 15, min_crosses: 1, rejection: false }, [15]]] as [Partial<ScreenAsk>, Record<string, any>, number[]][]) {
    const { hits, spec } = await screenHits("autotl", ask, settings, list);
    const window = ask.firingBars ?? 20, minCrosses = settings.min_crosses ?? 5, want: string[] = [];
    for (const m of list) {
      const c = series[m.ticker];
      if (c.length < 252) continue;
      for (const n of lengths) {
        const crosses = computeFractalCrosses(c.map((v) => ({ high: v * 1.01, low: v * 0.99, close: v })), n);
        for (const [name, kind] of Object.entries(KINDS)) {
          if (settings[name] === false) continue;
          const mine = crosses.filter((k) => k.kind === kind);
          if (mine.length < minCrosses || c.length - 1 - mine.at(-1)!.barIdx > window) continue;
          want.push(`${m.ticker}|${n}|${kind}|${axis[axis.length - c.length + mine.at(-1)!.barIdx]}|${kind.startsWith("cross_below") ? -1 : 1}`);
        }
      }
    }
    assert.deepEqual(hits.map((h) => `${h.key}|${h.direction}`).sort(), want.sort(), `autotl ${JSON.stringify([ask, settings])}`);
    assert.deepEqual([spec.settings.nValues, spec.firingBars, spec.settings.scopeMode, spec.colFilters, spec.baskets, "metric" in spec, spec.settings.minSignals, spec.settings.minBars], [lengths, window, "basket", null, [], false, minCrosses, 252]);
    found += hits.length;
  }
  // Weekly and monthly bars: each hit is a row of the page's own scan whose newest cross is inside the window.
  const atl = await import("@/lib/autoTrendlineEngine");
  for (const [ask, settings] of [[{ frequency: "weekly", firingBars: 30 }, { length: 5, min_crosses: 2 }], [{ frequency: "monthly", firingBars: 24 }, { length: 3, min_crosses: 1 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("autotl", ask, settings, list);
    const want: string[] = [];
    for (const t of spec.tickers) {
      const r = await atl.atlScanItem(t, spec.settings, { globalDates: [], baskets: [] }).catch(() => null) as any;
      for (const row of r && "rows" in r ? r.rows : []) if (row.barsSinceLast <= spec.firingBars) want.push(`${row.ticker}|${row.n}|${row.kind}|${row.lastSignalDate}`);
    }
    assert.deepEqual(hits.map((h) => h.key).sort(), want.sort(), `autotl ${JSON.stringify([ask, settings])}`);
    assert.equal(spec.settings.timeframe, ask.frequency);
    found += hits.length;
  }
  assert.ok(found >= 15, `${found} found`);
});

// ── Screen: the Pattern Screener (B4) ──────────────────────────────────────────────────────────────────────────
import { PATTERN_DEFS as PURE_PATTERNS, PATTERN_SCREEN_CONFIG, PATTERN_DIRECTIONS, patternNameItem, patternScreenSpec } from "@/lib/patternScreenDefaults";
import { PATTERN_DEFS as ENGINE_PATTERNS, matchesDirectionFilter } from "@/lib/patternScreenEngine";

test("the Pattern Screener page saves its screen through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/PatternScreener.tsx", "utf8");
  for (const line of ["const CHANNEL_TYPES: ChannelTypeDef[] = PATTERN_CHANNEL_TYPES;", "const DEFAULT_CONFIG: ScreenerConfig = { ...PATTERN_SCREEN_CONFIG, patternEnabled: { ...PATTERN_SCREEN_CONFIG.patternEnabled }, channelLookbacks: [...PATTERN_SCREEN_CONFIG.channelLookbacks], channelTypes: { ...PATTERN_SCREEN_CONFIG.channelTypes } };",
    "useState(PATTERN_SCREEN_DEFAULTS.scope)", "useState(PATTERN_SCREEN_DEFAULTS.displayMode)", "spec: patternScreenSpec(workItems, config, displayMode),", "summary: patternScreenSummary(workItems.length, config),",
    "getConfig={() => ({ ...config, colFilters: cf.filters })}", "onClick={() => setConfig({ ...DEFAULT_CONFIG })}"]) assert.ok(page.includes(line), line);
  assert.ok(ENGINE_PATTERNS === PURE_PATTERNS, "the engine's pattern list is the module's");
  assert.deepEqual([PURE_PATTERNS.length, Object.keys(PATTERN_SCREEN_CONFIG.patternEnabled), Object.values(PATTERN_SCREEN_CONFIG.patternEnabled).every(Boolean), PATTERN_SCREEN_CONFIG.channelTypes],
    [18, PURE_PATTERNS.map((p) => p.id), true, { regression: true, parallel: true, "log-regression": false }]);
  // The builders, on what a page can hold that a screen made elsewhere doesn't send: a label that isn't the key.
  assert.equal(JSON.stringify(patternScreenSpec([{ key: "K", label: "L", source: { kind: "pair", a: "A", b: "B" }, extra: 1 } as any], { minConfidence: 0.5 }, "all")),
    JSON.stringify({ items: [{ key: "K", label: "L", source: { kind: "pair", a: "A", b: "B" } }], config: { minConfidence: 0.5 }, displayMode: "all" }));
  assert.deepEqual(patternNameItem("T", "T US"), { key: "T", label: "T US", source: { kind: "ticker", ticker: "T" } });
  // The direction filter's words are the ones the engine reads.
  assert.deepEqual(PATTERN_DIRECTIONS.map((f) => [1, -1, 0].filter((d) => matchesDirectionFilter(d, f))), [[1, -1, 0], [1], [-1], [0]]);
});

test("research_screen, the Pattern Screener: what the page's own detectors find now", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const eng = await import("@/lib/patternScreenEngine");
  let found = 0;
  for (const [ask, settings] of [[{}, { max_age_bars: 60, min_confidence_pct: 30 }], [{}, { display: "all", max_age_bars: 120, min_confidence_pct: 20 }], [{}, { display: "all", max_age_bars: 120, min_confidence_pct: 20, direction: "bull" }],
    [{}, { display: "all", max_age_bars: 120, min_confidence_pct: 20, channels: false }], [{}, { display: "all", max_age_bars: 120, min_confidence_pct: 20, patterns: false, channel_types: ["regression"] }],
    [{ frequency: "weekly" }, { display: "all", max_age_bars: 40, min_confidence_pct: 20 }], [{}, { display: "all", max_age_bars: 120, min_confidence_pct: 20, pattern_types: ["sym_triangle", "rectangle"], channels: false }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("pattern", ask, settings, list);
    // The page's own scan of each item and its table filters: every hit listed is one of those.
    const patternOpts = eng.buildPatternOptions(spec.config), channelOpts = eng.buildChannelOptions(spec.config), pass = new Set<string>();
    for (const item of spec.items) {
      let loaded;
      try { loaded = await eng.loadPatternItem(item.source); } catch { continue; }
      const res = eng.scanPatternItem(item.key, item.label, loaded, spec.config, patternOpts, channelOpts);
      if (res.status !== "ok") continue;
      for (const h of spec.displayMode === "all" ? res.hits : res.hits.slice(0, 1)) if (eng.passesHitFilters(h, spec.config)) pass.add(h.kind === "pattern" ? `${item.key}|pattern|${h.type}|${h.startTime}` : `${item.key}|channel|${h.label}`);
    }
    assert.ok(hits.every((h) => pass.has(h.key)), `pattern ${JSON.stringify([ask, settings])}: each hit is one the page's table would show`);
    // Nothing the page's table shows from the newest bars is left out: a hit that ended inside the window is listed.
    assert.ok(hits.length <= pass.size && (pass.size === 0 || hits.length > 0 || settings.max_age_bars < 60), `${hits.length} of ${pass.size}`);
    if (spec.displayMode === "latest") assert.equal(new Set(hits.map((h) => h.subject)).size, hits.length, "one hit a name");
    if (settings.direction === "bull") assert.ok(hits.every((h) => h.direction === 1), "only hits that lean up");
    if (settings.channels === false) assert.ok(hits.every((h) => !h.label.endsWith(" channel")), "no channels");
    if (settings.patterns === false) assert.ok(hits.every((h) => h.label.endsWith(" channel")), "channels only");
    if (settings.pattern_types) assert.ok(hits.every((h) => ["Sym Triangle", "Rectangle"].some((n) => h.label.includes(n))), "only the patterns asked for");
    assert.ok(hits.every((h) => Number(/conf (\d+)%/.exec(h.detail)![1]) >= settings.min_confidence_pct - 1), "the confidence asked for");
    assert.deepEqual([spec.config.timeframe, spec.config.maxAgeBars, spec.config.minConfidence, spec.items.length, spec.items[0], spec.displayMode], [ask.frequency ?? "daily", settings.max_age_bars, settings.min_confidence_pct / 100, 6, { key: "AAA", label: "AAA", source: { kind: "ticker", ticker: "AAA" } }, settings.display ?? "latest"]);
    found += hits.length;
  }
  assert.ok(found >= 10, `${found} found`);
});

// ── Range's nightly screen (server/alerts/adapters.ts "range-bands"; lib/rangeDefaults, moved out of the engine) ──
import * as RANGE_PURE from "@/lib/rangeDefaults";
import * as RANGE_ENGINE from "@/lib/rangeEngine";

test("the Range page saves its screen through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/RangeOptimizer.tsx", "utf8");
  for (const line of ["defaultName={`Range · ${rangeScreenLabel(activeIndicators, horizonDays)}`}", "summary: rangeScreenSummary(tickers.length),",
    "spec: rangeScreenSpec({ tickers, inputSelection, freqMode, activeIndicators, metric: inputMetricOf(inputSelection), horizonDays, bins, comboSize, minHits, minLiftPct }),",
    "useState<Indicator[]>(() => defaultIndicators())", "getConfig={() => captureInputs()}"]) assert.ok(page.includes(line), line);
  // The engine hands on the module's own indicator pieces, so the page, the engine and a screen made elsewhere build one thing.
  for (const name of ["DEFAULT_HARSI_OPTS", "createIndicator", "defaultIndicators", "genId", "getFmtType", "getIndicatorLabel", "getMaLabel", "harsiIndicatorLabel"] as const) assert.ok(RANGE_ENGINE[name] === RANGE_PURE[name], name);
  assert.deepEqual(RANGE_PURE.RANGE_INPUT_SELECTION, DEFAULT_INPUT_SELECTION, "the input the page opens on");
  // The indicators the page opens with, under ids that are the same on every build.
  const open = RANGE_PURE.rangeOpeningIndicators(), fresh = defaultIndicators();
  assert.deepEqual(open.map(({ id: _id, ...rest }) => rest), fresh.map(({ id: _id, ...rest }) => rest));
  assert.deepEqual([open.map((i) => i.id), JSON.stringify(open) === JSON.stringify(RANGE_PURE.rangeOpeningIndicators())], [["open-1", "open-2", "open-3", "open-4", "open-5", "open-6"], true]);
  assert.deepEqual(open.map((i) => [i.label, i.fmt]), [["RSI(14)", "num0"], ["ROC(20)", "pct"], ["Stoch %K(14,3)", "num0"], ["EMA(50) slope(5)", "pct"], ["Px vs SMA(200)", "pct"], ["SMA(50) / SMA(200) spread", "pct"]]);
  // The labels and defaults of the kinds the opening list doesn't hold, as the engine had them.
  assert.deepEqual(["stoch_d", "stoch_kd", "ma_spread", "harsi_rsi", "harsi_stoch_kd", "price_vs_ma"].map((kind) => RANGE_PURE.createIndicator(kind as "rsi").label),
    ["Stoch %D(14,3)", "Stoch %K−%D(14,3)", "EMA(20) / EMA(50) spread", "HARSI rsi (rsi 7, stoch 14)", "HARSI stoch_kd (rsi 7, stoch 14)", "Px vs SMA(50)"]);
  assert.deepEqual([RANGE_PURE.getIndicatorLabel({ ...open[0], timeframe: "weekly" }), RANGE_PURE.getIndicatorLabel({ ...open[1], timeframe: "monthly" }), RANGE_PURE.createIndicator("roc").period, RANGE_PURE.createIndicator("ma_slope").slopeLookback],
    ["RSI(14) [W]", "ROC(20) [M]", 10, 5]);
  // The builders, on what the page can hold that a screen made elsewhere doesn't send: a metric, two indicators.
  const two = open.slice(0, 2);
  assert.equal(JSON.stringify(RANGE_PURE.rangeScreenSpec({ tickers: ["A", "B"], inputSelection: { kind: "workbook", metric: "M" }, freqMode: "weekly", activeIndicators: two, metric: "M", horizonDays: 10, bins: 4, comboSize: 2, minHits: 12, minLiftPct: 2.5 })),
    JSON.stringify({ tickers: ["A", "B"], inputSelection: { kind: "workbook", metric: "M" }, freqMode: "weekly", activeIndicators: two, metric: "M", payload: { features: two, horizonDays: 10, bins: 4, comboSize: 2, minHits: 12, minLift: 0.025 }, topBands: 25 }));
  assert.ok(!("metric" in RANGE_PURE.rangeScreenSpec({ tickers: [], inputSelection: null, freqMode: "daily", activeIndicators: two, metric: null, horizonDays: 5, bins: 3, comboSize: 2, minHits: 5, minLiftPct: 0 })));
  assert.deepEqual([RANGE_PURE.rangeScreenLabel(two, 10), RANGE_PURE.rangeScreenLabel(open, 21), RANGE_PURE.rangeScreenSummary(7)],
    ["RSI(14) + ROC(20) · 10d", "RSI(14) + ROC(20) + Stoch %K(14,3) + EMA(50) slope(5) + Px v · 21d", "Every night: rerun this range search on 7 names and report names that newly sit in one of the top 25 long or short bands."]);
});

test("research_screen, Range: the names sitting in one of the pool's strongest bands now, each bucket counted again from the name's own readings", async () => {
  // A pool wide enough that some name sits in a top band today: twelve more walks, for this test only.
  const more = new Array(12).fill(0).map((_, i) => `RG${String(i + 1).padStart(2, "0")}`);
  for (const t of more) series[t] = walk();
  const HELD = ["AAA", "BBB", "T1", "SOLO", "NOVOL", ...more];
  const list = [...HELD, "NEW"].map((ticker) => ({ ticker, name: ticker }));
  let found = 0;
  const counts: number[] = [];
  try {
  for (const [ask, settings] of [[{}, {}], [{}, { min_lift_pct: 0, min_hits: 1500 }], [{}, { combo_size: 3, bins: 3, min_lift_pct: 0, min_hits: 1500 }], [{}, { horizon_bars: 63, min_hits: 1000, min_lift_pct: 0.5 }],
    [{ frequency: "weekly" }, { min_hits: 300, min_lift_pct: 0 }], [{}, { bins: 10, min_hits: 300, min_lift_pct: 0.2 }], [{ frequency: "monthly" }, { min_hits: 60, min_lift_pct: 0, bins: 3 }]] as [Partial<ScreenAsk>, Record<string, number>][]) {
    const { hits, spec } = await screenHits("range", ask, settings, list);
    const bins = settings.bins ?? 5, combo = settings.combo_size ?? 2, horizon = settings.horizon_bars ?? 21, freq = ask.frequency ?? "daily";
    assert.deepEqual([spec.tickers, spec.freqMode, spec.inputSelection, spec.topBands, spec.payload.horizonDays, spec.payload.bins, spec.payload.comboSize, spec.payload.minHits, spec.payload.minLift, spec.activeIndicators.length, spec.payload.features.length, "metric" in spec],
      [list.map((t) => t.ticker), freq, { kind: "ohlcv", series: "close" }, 25, horizon, bins, combo, settings.min_hits ?? 30, (settings.min_lift_pct ?? 1.5) / 100, 6, 6, false]);
    // The pool as the page builds it, asked directly: the same bands, and who sits in each now.
    const pool = (await Promise.all(spec.tickers.map((t: string) => RANGE_ENGINE.rangePoolItem(t, { inputSelection: spec.inputSelection, freqMode: spec.freqMode, activeIndicators: spec.activeIndicators })))).filter(Boolean) as NonNullable<Awaited<ReturnType<typeof RANGE_ENGINE.rangePoolItem>>>[];
    assert.deepEqual(pool.map((d) => d.ticker), HELD, "a name with too little history is left out of the pool, as on the page");
    const res = runRangeSearch({ mode: "pool", ...spec.payload, warmupBars: rangeWarmup(freq), pool });
    const want: string[] = [];
    for (const [side, bands, by] of [["long", res.longs, res.longsByTicker], ["short", res.shorts, res.shortsByTicker]] as const) {
      for (const [i, names] of by ?? []) if (i < 25) for (const t of names) want.push(`${t}|${side}|${bands[i].parts.map((x) => x.display).join(" ∧ ")}`);
    }
    assert.deepEqual(hits.map((h) => h.key).sort(), want.sort(), `range ${JSON.stringify([ask, settings])}: the names in the top 25 bands of each side`);
    // Each hit, counted again from the name's own readings: its newest reading of each indicator in the band falls
    // in the bucket the band names, by its rank among that name's eligible bars.
    const labels = spec.activeIndicators.map((i: { label: string }) => i.label);
    for (const h of hits) {
      const d = pool.find((x) => x.ticker === h.subject)!;
      const parts = h.key.split("|")[2].split(" ∧ ");
      assert.equal(parts.length, combo);
      assert.ok(h.direction === (h.key.split("|")[1] === "long" ? 1 : -1) && h.label.includes(` in ${h.key.split("|")[1]} band #`) && h.detail.startsWith(`${horizon}d mean `), h.label);
      for (const part of parts) {
        const m = /^(.*) Q(\d+)\/(\d+) \(per-ticker\)$/.exec(part)!;
        const fi = labels.indexOf(m[1]), q = Number(m[2]);
        assert.ok(fi >= 0 && Number(m[3]) === bins, part);
        const at = (t: number) => d.featureSeriesFlat[fi * d.featureSeriesLen + t];
        const sample: number[] = [];
        for (let t = rangeWarmup(freq); t < d.featureSeriesLen - horizon; t++) if (Number.isFinite(at(t))) sample.push(at(t));
        const now = at(d.featureSeriesLen - 1), below = sample.filter((v) => v <= now).length / sample.length;
        assert.ok(below >= (q - 1) / bins - 0.01 && below <= q / bins + 0.01, `${h.subject} ${part}: ${(below * 100).toFixed(1)}% of its readings are at or under today's`);
      }
    }
    // A name sits in one bucket of each combination, so in no more bands a side than there are combinations.
    const combos = combo === 2 ? 15 : 20;
    for (const t of pool.map((d) => d.ticker)) assert.ok(hits.filter((h) => h.subject === t).length <= combos, t);
    found += hits.length; counts.push(hits.length);
  }
  } finally { for (const t of more) delete series[t]; }
  assert.ok(found >= 100 && counts.filter(Boolean).length >= 5, `${counts} found`);
  // No name with enough history: the page's own message.
  await assert.rejects(() => screenHits("range", {}, {}, [{ ticker: "NEW", name: "NEW" }]), /No tickers had sufficient history\./);
});

// ── Macro Sensitivity's nightly screen (server/alerts/adapters.ts "macro-sensitivity"; lib/macroSensDefaults) ──
import * as MACRO_PURE from "@/lib/macroSensDefaults";
import { LOOKBACKS as ENGINE_LOOKBACKS, loadMacroSensInputs, macroSensRow } from "@/lib/macroSensEngine";
import { FREQ_ORDER as SENS_FREQ_ORDER } from "@/lib/macroSensitivity";

test("the Macro Sensitivity page resolves its menus and saves its screen through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/MacroSensitivity.tsx", "utf8");
  for (const line of ["const { nativeFreq, effFreq, effRoll, effRegime, marketSym } = macroSensEffective({ factorSource, factorMeta, freq, rollWindow, regimeWindow, marketCtrl, customMarket });",
    "defaultName={`Macro Sens · ${macroSensScreenLabel(factorSource, macroId, factorTicker, effFreq)}`}", "const factorName = macroSensFactorName(factorSource, macroId, factorTicker);",
    "spec: macroSensScreenSpec({ targets, factorSource, macroId, factorTicker, factorMeta, effFreq, marketSym, lag, lookback, effRoll, effRegime, ySettings }),",
    "summary: macroSensScreenSummary(targets.length, factorName, marketSym, yMv.isPrice ? null : yMv.label),",
    "useState<FactorSource>(MACRO_SENS_DEFAULTS.factorSource)", "useState(MACRO_SENS_DEFAULTS.macroId)", "useState(MACRO_SENS_DEFAULTS.factorTicker)", "useState<SensFreq>(MACRO_SENS_DEFAULTS.freq)", "useState(MACRO_SENS_DEFAULTS.lookback)",
    "useState<MarketCtrl>(MACRO_SENS_DEFAULTS.marketCtrl)", "useState(MACRO_SENS_DEFAULTS.customMarket)", "useState(MACRO_SENS_DEFAULTS.lag)", "useState<number | null>(MACRO_SENS_DEFAULTS.rollWindow)", "useState<number | null>(MACRO_SENS_DEFAULTS.regimeWindow)",
    "placeholder={String(ROLL_DEFAULT[effFreq])}", "placeholder={String(REGIME_DEFAULT[effFreq])}", "() => (universePin.exact && universePin.tickers ? universePin.tickers : liveTargets),"]) assert.ok(page.includes(line), line);
  assert.ok(ENGINE_LOOKBACKS === MACRO_PURE.LOOKBACKS, "the engine's lookbacks are the module's");
  assert.deepEqual([MACRO_PURE.MACRO_SENS_FREQS, MACRO_PURE.LOOKBACKS.map((l) => [l.key, l.years]), MACRO_PURE.MACRO_SENS_DEFAULTS, MACRO_PURE.MACRO_SENS_HI_PCTILE, MACRO_PURE.MACRO_SENS_LO_PCTILE],
    [SENS_FREQ_ORDER, [["1y", 1], ["3y", 3], ["5y", 5], ["10y", 10], ["all", null]], { factorSource: "macro", macroId: "DGS10", factorTicker: "TLT", freq: "weekly", lookback: "5y", marketCtrl: "SPY", customMarket: "RSP", lag: 0, rollWindow: null, regimeWindow: null }, 90, 10]);
  // The bars are never shorter than the factor prints on; a typed window stands; the control is the menu's or the typed symbol.
  const eff = (over: Record<string, unknown> = {}) => MACRO_PURE.macroSensEffective({ factorSource: "macro", factorMeta: null, freq: "weekly", rollWindow: null, regimeWindow: null, marketCtrl: "SPY", customMarket: "RSP", ...over } as never);
  assert.deepEqual(eff(), { nativeFreq: "daily", effFreq: "weekly", effRoll: 52, effRegime: 26, marketSym: "SPY" });
  assert.deepEqual(eff({ factorMeta: { freq: "M" }, freq: "daily" }), { nativeFreq: "monthly", effFreq: "monthly", effRoll: 36, effRegime: 6, marketSym: "SPY" });
  assert.deepEqual(eff({ factorMeta: { freq: "W" }, freq: "quarterly", rollWindow: 20, regimeWindow: 3 }), { nativeFreq: "weekly", effFreq: "quarterly", effRoll: 20, effRegime: 3, marketSym: "SPY" });
  assert.deepEqual(eff({ factorMeta: { freq: "Q" }, factorSource: "ticker", freq: "daily" }), { nativeFreq: "daily", effFreq: "daily", effRoll: 252, effRegime: 126, marketSym: "SPY" }, "a ticker factor is daily, whatever the catalog entry left over says");
  assert.deepEqual([eff({ marketCtrl: "none" }).marketSym, eff({ marketCtrl: "VNQ" }).marketSym, eff({ marketCtrl: "custom", customMarket: " iwm " }).marketSym, eff({ marketCtrl: "custom", customMarket: "  " }).marketSym], [null, "VNQ", "IWM", null]);
  assert.deepEqual([MACRO_PURE.macroSensFactorName("macro", "DGS2", " tlt "), MACRO_PURE.macroSensFactorName("ticker", "DGS2", " tlt "), MACRO_PURE.macroSensScreenLabel("ticker", "DGS2", "hyg", "monthly")], ["DGS2", "TLT", "HYG · monthly"]);
  assert.equal(JSON.stringify(MACRO_PURE.macroSensScreenSpec({ targets: ["A"], factorSource: "ticker", macroId: "DGS10", factorTicker: " tlt ", factorMeta: undefined, effFreq: "daily", marketSym: null, lag: 2, lookback: "all", effRoll: 252, effRegime: 126, ySettings: { yMetric: "P/FFO", yChange: "level" } })),
    JSON.stringify({ targets: ["A"], settings: { factorSource: "ticker", macroId: "DGS10", factorTicker: " tlt ", factorMeta: null, effFreq: "daily", marketSym: null, lag: 2, lookback: "all", effRoll: 252, effRegime: 126, yMetric: "P/FFO", yChange: "level" }, factorName: "TLT", hiPctile: 90, loPctile: 10 }));
  assert.deepEqual([MACRO_PURE.macroSensScreenSummary(3, "DGS10", "SPY", null), MACRO_PURE.macroSensScreenSummary(1, "TLT", null, "P/FFO (level)")],
    ["Every night: re-run this regression on 3 symbols and report names whose rolling β to DGS10 (controlling for SPY) enters the top or bottom 10% of its own history.",
      "Every night: re-run this regression on 1 symbols (Y = change in P/FFO (level)) and report names whose rolling β to TLT enters the top or bottom 10% of its own history."]);
});

test("research_screen, Macro Sensitivity: the names whose rolling β stands in the top or bottom tenth of its own history, counted again from the closes", async () => {
  // A daily rate and a monthly index, on the site's own days (their own generator: the walks above stay as they are).
  let ms = 4242;
  const mr = () => (ms = (ms * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let rate = 4;
  macroSeries.RATE = { data: axis.map((time, i) => ({ time, value: (rate += Math.sin(i / 120) * 0.004 + (mr() - 0.5) * 0.08) })), meta: { id: "RATE", label: "A rate", category: "Rates", unit: "%", freq: "D" } };
  let level = 250;
  macroSeries.INDEXM = { data: axis.filter((d, i) => i === 0 || d.slice(0, 7) !== axis[i - 1].slice(0, 7)).map((time) => ({ time, value: (level *= 1 + (mr() - 0.45) * 0.01) })), meta: { id: "INDEXM", label: "A monthly index", category: "Inflation", unit: "index", freq: "M" } };
  // Twelve more walks, for this test only: enough names that some stand at an extreme today.
  const more = new Array(12).fill(0).map((_, i) => `MS${String(i + 1).padStart(2, "0")}`);
  for (const t of more) series[t] = walk();
  const HELD = ["AAA", "T1", "SOLO", "NOVOL", ...more];
  const list = [...HELD, "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const metaOf = (id: string) => macroSeries[id].meta;
  const ohlcv = (await import("@/lib/fetchTickerOHLCV")).fetchTickerOHLCV;
  const { periodKey } = await import("@/lib/macroSensitivity");
  let found = 0;
  const counts: number[] = [];
  try {
    for (const [ask, settings] of [
      [{}, { factor: "RATE", market_control: "none" }], [{ frequency: "daily", period: "3y" }, { factor: "RATE", market_control: "none", roll_window: 120 }],
      [{ frequency: "monthly", period: "all" }, { factor: "RATE", market_control: "none", lag: 1 }], [{}, { factor: "RATE", market_control: "BBB" }],
      [{}, { factor: "INDEXM", market_control: "none" }], [{ frequency: "quarterly", period: "10y" }, { factor: "RATE", market_control: "none" }],
      [{ period: "10y" }, { factor_ticker: "bbb", market_control: "none", roll_window: 40 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
      const { hits, spec } = await screenHits("macrosens", ask, settings, list, settings.factor_ticker ? {} : { factor_meta: metaOf(settings.factor) });
      const st = spec.settings, monthlyFactor = settings.factor === "INDEXM";
      const bars = monthlyFactor ? "monthly" : ask.frequency ?? "weekly";
      assert.deepEqual([spec.targets, st.factorSource, st.macroId, st.factorTicker, st.factorMeta, st.effFreq, st.marketSym, st.lag, st.lookback, st.effRoll, st.effRegime, spec.factorName, spec.hiPctile, spec.loPctile, "yMetric" in st],
        [list.map((t) => t.ticker), settings.factor_ticker ? "ticker" : "macro", settings.factor ?? "DGS10", settings.factor_ticker ? "BBB" : "TLT", settings.factor_ticker ? null : metaOf(settings.factor), bars, settings.market_control === "BBB" ? "BBB" : null,
          settings.lag ?? 0, ask.period ?? "5y", settings.roll_window ?? MACRO_PURE.ROLL_DEFAULT[bars as "weekly"], MACRO_PURE.REGIME_DEFAULT[bars as "weekly"], settings.factor_ticker ? "BBB" : settings.factor, 90, 10, false], JSON.stringify([ask, settings]));
      // The page's own row of each name: every hit is one whose rolling β stands at an extreme, and none is left out.
      const inp = await loadMacroSensInputs(st);
      assert.ok(!("error" in inp));
      const want: string[] = [];
      for (const t of spec.targets) {
        const r = await macroSensRow(t, inp as never) as any;
        if (t === "NEW") assert.ok(!r || "skip" in r, "a name with too little history is skipped");
        if (!r || "skip" in r || r.rollPctile == null) continue;
        if (r.rollPctile >= 90) want.push(`${t}|hi`); else if (r.rollPctile <= 10) want.push(`${t}|lo`);
      }
      assert.deepEqual(hits.map((h) => h.key).sort(), want.sort(), `macrosens ${JSON.stringify([ask, settings])}`);
      assert.ok(hits.every((h) => h.direction === (h.key.endsWith("|hi") ? 1 : -1) && h.label.includes(` rolling β to ${spec.factorName} at ${h.key.endsWith("|hi") ? "a high" : "a low"} (`) && h.detail.startsWith("rolling β ")
        && h.detail.endsWith(st.marketSym ? " · ctrl BBB" : ")")), "each hit's side, line and detail");
      // Counted again from the closes, where no market control stands beside the factor: the rolling slope of the
      // name's log returns on the factor's changes over each window of bars, and where the newest stands among them.
      if (!st.marketSym) {
        const factor = settings.factor_ticker ? await ohlcv("BBB").then((o: any) => o.dates.map((time: string, i: number) => ({ time, value: Math.log(o.adjCloses[i]) }))) : macroSeries[settings.factor].data.map((d) => ({ time: d.time, value: monthlyFactor ? Math.log(d.value) : d.value }));
        const last = (dates: string[], values: number[]) => { const m = new Map<string, number>(); dates.forEach((d, i) => m.set(periodKey(d, bars as "weekly"), values[i])); return m; };
        const f = last(factor.map((d: { time: string }) => d.time), factor.map((d: { value: number }) => d.value));
        const again: string[] = [];
        for (const t of HELD) {
          const o = await ohlcv(t) as any, y = last(o.dates, o.adjCloses.map((v: number) => Math.log(v)));
          const keys = [...y.keys()].filter((key) => f.has(key)).sort();
          const lag = st.lag as number, W = st.effRoll as number, xs: number[] = [], ys: number[] = [];
          for (let i = 1 + lag; i < keys.length; i++) { ys.push(y.get(keys[i])! - y.get(keys[i - 1])!); xs.push(f.get(keys[i - lag])! - f.get(keys[i - lag - 1])!); }
          const slopes: number[] = [];
          for (let end = W; end <= xs.length; end++) {
            const x = xs.slice(end - W, end), yy = ys.slice(end - W, end), mx = x.reduce((a, b) => a + b, 0) / W, my = yy.reduce((a, b) => a + b, 0) / W;
            let sxy = 0, sxx = 0;
            for (let q = 0; q < W; q++) { sxy += (x[q] - mx) * (yy[q] - my); sxx += (x[q] - mx) ** 2; }
            slopes.push(sxy / sxx);
          }
          const now = slopes.at(-1)!, pct = slopes.filter((v) => v <= now + 1e-12 * Math.abs(now)).length / slopes.length * 100;
          if (pct >= 90) again.push(`${t}|hi`); else if (pct <= 10) again.push(`${t}|lo`);
        }
        assert.deepEqual(hits.map((h) => h.key).sort(), again.sort(), `macrosens ${JSON.stringify([ask, settings])}: counted again`);
      }
      found += hits.length; counts.push(hits.length);
    }
  } finally { for (const t of more) delete series[t]; delete macroSeries.RATE; delete macroSeries.INDEXM; }
  // Each case's hits were held to the page's rows and to the recount above, whatever their number. How many cases
  // have a hit depends on the day's walks (the site's days end today, so every walk is drawn again each day): on
  // 2026-12-28 no name stood at an extreme on weekly or daily bars. The monthly and quarterly cases always have some.
  assert.ok(found >= 12 && counts.filter(Boolean).length >= 2, `${counts} found`);
  // What the page refuses, the screen refuses in the page's words.
  await assert.rejects(() => screenHits("macrosens", { frequency: "quarterly", period: "1y" }, { factor: "RATE", market_control: "none" }, list), /A 1Y lookback holds too few quarterly periods for a regression\. Choose a longer lookback\./);
  await assert.rejects(() => screenHits("macrosens", {}, { factor: "NOPE", market_control: "none" }, list), /Factor series has no usable data\./);
});

// ── Levels & Trendlines' nightly screen (server/alerts/adapters.ts "levels-breakouts"; lib/levelsDefaults) ──
import * as LEVELS_PURE from "@/lib/levelsDefaults";
import { KEY_DEFAULTS as ENGINE_KEY_DEFAULTS } from "@/lib/keyTechnicals";
import { DEFAULT_SR_CONFIG as ENGINE_SR_CONFIG } from "@/lib/srLevels";
import { D as COMPONENT_SR_CONFIG } from "@/components/SupportResistance";
import { D as ENGINE_TL_CONFIG, TrendlinesPanel as ENGINE_TL_PANEL } from "@/lib/trendlines";
import { MA_TYPES as ENGINE_MA_TYPES } from "@/lib/maEngine";
import { scanLevelsItem } from "@/lib/levelsScreenEngine";
import { getDateRangeFromPreset as levelsDateRange } from "@/lib/datePresets";

test("the Levels & Trendlines page builds its detectors' configs and saves its screen through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/LevelsAndTrendlines.tsx", "utf8");
  for (const line of ["const { anyLevelScan, anyBreakoutScan, anyDetector, trendlinesOnly, levelsOnly, macdSrOnly } = levelsDetectors({ scanHorizontal, scanMA, scanFib, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, scanPatterns, scanMacdSr });",
    "() => levelsSrConfig({ srTolerancePct, srBounceThresholdPct, srBounceLookahead, srHoldBars, srMinTouches, srPivotLeft, srPivotRight, scanHorizontal, scanMA, scanFib, maTypesList, maPeriodsList }),",
    "() => levelsTrendlineConfig({ tlTvPeriod, tlTvCount, tlTvTolPct, topN, tlFilterBroken }),", "useMemo(() => levelsMacdSrConfig({ macdSrFast, macdSrSlow, macdSrSignal, macdSrOscMa, macdSrSigMa, macdSrBreakRule }), [",
    "return levelsUniverseLabel(chips, queuedCount);", "defaultName={levelsScreenName({ trendlinesOnly, levelsOnly, macdSrOnly }, scopeLabel)}", "spec: levelsScreenSpec({",
    'items: alertUniverse.kind === "pairCombo" ? [] : [...iterRunItems()],', "universe: alertUniverse,", "datePreset, dateRange,\n                      anyLevelScan, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi,", "scanHorizontal, scanMacdSr, macdSrConfig, lookback, timeframe, srConfig, trendlineConfig, topN, minScore, source,",
    "metric: metricSel || null,", "summary: levelsScreenSummary({ trendlinesOnly, levelsOnly, universeKind: alertUniverse.kind, queuedCount, scopeLabel, lookback }),", "const ALL_MA_PERIODS = LEVELS_MA_PERIODS;", "{LEVELS_DONCHIAN_NS.map((n) => ({ n, lbl:",
    "const ALL_MA_TYPES: string[] = [...MA_TYPES];", "useState(LEVELS_DEFAULTS.source)", "useState(LEVELS_DEFAULTS.datePreset)", "useState(() => getDateRangeFromPreset(LEVELS_DEFAULTS.datePreset))", "useState(LEVELS_DEFAULTS.timeframe)",
    ...["scanHorizontal", "scanMA", "scanFib", "scanTrendlines", "scanDonchian", "squeezePctile", "scanSqueeze", "scanPatterns", "patternSens", "scanMacdSr", "macdSrFast", "macdSrSlow", "macdSrSignal", "lookback", "breakPctUi", "minScore", "topN",
      "srTolerancePct", "srBounceThresholdPct", "srBounceLookahead", "srHoldBars", "srMinTouches", "srPivotLeft", "srPivotRight", "tlTvPeriod", "tlTvCount", "tlTvTolPct", "tlFilterBroken"].map((key) => `useState(LEVELS_DEFAULTS.${key})`),
    "useState<number[]>(LEVELS_DEFAULTS.donchianNs)", "useState<string[]>(LEVELS_DEFAULTS.maTypesList)", "useState<number[]>(LEVELS_DEFAULTS.maPeriodsList)", 'useState<"EMA" | "SMA">(LEVELS_DEFAULTS.macdSrOscMa)', 'useState<"EMA" | "SMA">(LEVELS_DEFAULTS.macdSrSigMa)',
    'useState<"wick" | "close">(LEVELS_DEFAULTS.macdSrBreakRule)',
    // A nightly screen reopens through the page's templates, with the page's saved settings less the range's two days.
    'screenId="levels-breakouts"\n              route="/levels"\n              presetKey="reit-viz:levels:presets"\n              getConfig={() => levelsAlertConfig(serializeWorkspace())}\n              defaultName=']) assert.ok(page.includes(line), line);
  assert.deepEqual([LEVELS_PURE.levelsAlertConfig({ datePreset: "3y", dateRange: { start: "a", end: "b" }, lookback: 5 }), LEVELS_PURE.levelsAlertConfig({ source: "universe" })], [{ datePreset: "3y", lookback: 5 }, { source: "universe" }]);
  // The detectors hand on the module's own opening configs, so the page, the scan and a screen made elsewhere build one thing.
  assert.ok(ENGINE_KEY_DEFAULTS === LEVELS_PURE.KEY_DEFAULTS && ENGINE_SR_CONFIG === LEVELS_PURE.DEFAULT_SR_CONFIG && COMPONENT_SR_CONFIG === LEVELS_PURE.DEFAULT_SR_CONFIG && ENGINE_TL_CONFIG === LEVELS_PURE.TrendlinesPanel && ENGINE_TL_PANEL === LEVELS_PURE.TrendlinesPanel);
  assert.deepEqual([LEVELS_PURE.KEY_DEFAULTS, LEVELS_PURE.TrendlinesPanel, Object.keys(LEVELS_PURE.DEFAULT_SR_CONFIG).length, LEVELS_PURE.DEFAULT_SR_CONFIG.maTypes, LEVELS_PURE.DEFAULT_SR_CONFIG.maPeriods, LEVELS_PURE.DEFAULT_SR_CONFIG.fibLookbackBars, LEVELS_PURE.DEFAULT_SR_CONFIG.pivotClusterPct], [
    { maxDiagonals: 3, levelsPerSide: 2, maxPatterns: 2, lookbackBars: 20, patternSensitivity: 60, maxLevelDistPct: 0.15, patternMaxAgeBars: 120, breakPct: 0.005 },
    { tvPivotPeriod: 20, tvPivotCount: 3, tvMaxLines: 3, tvTolPct: 0, tvKeepBrokenBars: 250, topN: 10, filterBrokenLines: false }, 17, ["SMA", "EMA", "WMA", "HMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"], [20, 50, 100, 200], 252, 0.01]);
  assert.deepEqual([...ENGINE_MA_TYPES].sort(), [...MA_TYPES].sort(), "the page's MA types are the ones a screen's setting is held to");
  const D9 = LEVELS_PURE.LEVELS_DEFAULTS;
  assert.deepEqual(D9, { source: "universe", datePreset: "3y", timeframe: "daily", scanHorizontal: true, scanMA: true, scanFib: true, scanTrendlines: true, scanDonchian: true, donchianNs: [20, 55, 252], scanSqueeze: true, squeezePctile: 20,
    scanPatterns: true, patternSens: 60, scanMacdSr: false, macdSrFast: 12, macdSrSlow: 26, macdSrSignal: 9, macdSrOscMa: "EMA", macdSrSigMa: "EMA", macdSrBreakRule: "wick", lookback: 20, breakPctUi: 0.5, minScore: 0, topN: 3,
    srTolerancePct: 0.5, srBounceThresholdPct: 1.5, srBounceLookahead: 5, srHoldBars: 5, srMinTouches: 3, srPivotLeft: 5, srPivotRight: 5, maTypesList: LEVELS_PURE.DEFAULT_SR_CONFIG.maTypes, maPeriodsList: [20, 50, 100, 200],
    tlTvPeriod: 20, tlTvCount: 3, tlTvTolPct: 0, tlFilterBroken: false });
  assert.deepEqual([[...LEVELS_PURE.LEVELS_DONCHIAN_NS], LEVELS_PURE.LEVELS_MA_PERIODS], [[20, 55, 252], [10, 20, 50, 100, 150, 200]]);
  // The builders: percents typed become fractions, the switches become the detector's, the rest is the opening config.
  const sr = LEVELS_PURE.levelsSrConfig({ ...D9, srTolerancePct: 1.25, srBounceThresholdPct: 3, srBounceLookahead: 8, srHoldBars: 4, srMinTouches: 2, srPivotLeft: 7, srPivotRight: 6, scanMA: false, maTypesList: ["EMA"], maPeriodsList: [50] });
  assert.deepEqual(sr, { ...LEVELS_PURE.DEFAULT_SR_CONFIG, tolerancePct: 0.0125, bounceThresholdPct: 0.03, bounceLookahead: 8, holdBars: 4, minTouches: 2, pivotLeft: 7, pivotRight: 6, enableHorizontal: true, enableMA: false, enableFib: true, maTypes: ["EMA"], maPeriods: [50] });
  assert.deepEqual(LEVELS_PURE.levelsTrendlineConfig({ tlTvPeriod: 10, tlTvCount: 4, tlTvTolPct: 0.5, topN: 5, tlFilterBroken: true }), { tvPivotPeriod: 10, tvPivotCount: 4, tvMaxLines: 3, tvTolPct: 0.005, tvKeepBrokenBars: 250, topN: 5, filterBrokenLines: true });
  assert.deepEqual(LEVELS_PURE.levelsMacdSrConfig({ macdSrFast: 8, macdSrSlow: 21, macdSrSignal: 5, macdSrOscMa: "SMA", macdSrSigMa: "EMA", macdSrBreakRule: "close" }), { fast: 8, slow: 21, signal: 5, oscMa: "SMA", sigMa: "EMA", breakRule: "close" });
  const off = { scanHorizontal: false, scanMA: false, scanFib: false, scanTrendlines: false, scanDonchian: false, donchianNs: [20], scanSqueeze: false, scanPatterns: false, scanMacdSr: false };
  const det = (over: Record<string, unknown>) => { const d = LEVELS_PURE.levelsDetectors({ ...off, ...over } as never); return [d.anyLevelScan, d.anyBreakoutScan, d.anyDetector, d.trendlinesOnly, d.levelsOnly, d.macdSrOnly]; };
  assert.deepEqual([det({}), det({ scanTrendlines: true }), det({ scanHorizontal: true }), det({ scanMacdSr: true }), det({ scanDonchian: true, donchianNs: [] }), det({ scanDonchian: true }), det({ scanHorizontal: true, scanFib: true }), det({ scanTrendlines: true, scanSqueeze: true }), det({ scanMacdSr: true, scanMA: true }), det({ scanTrendlines: true, scanFib: true })], [
    [false, false, false, false, false, false], [false, false, true, true, false, false], [true, false, true, false, true, false], [false, false, true, false, false, true], [false, false, false, false, false, false],
    [false, true, true, false, false, false], [true, false, true, false, false, false], [false, true, true, false, false, false], [true, false, true, false, false, false], [true, false, true, false, false, false]]);
  assert.deepEqual([LEVELS_PURE.levelsUniverseLabel([], 6), LEVELS_PURE.levelsUniverseLabel(["Office"], 1), LEVELS_PURE.levelsUniverseLabel(["Office", "Retail", "Lab", "Hotel"], 40)], ["universe (6)", "Office (1)", "Office, Retail +2 (40)"]);
  const none = { trendlinesOnly: false, levelsOnly: false, macdSrOnly: false };
  assert.deepEqual([LEVELS_PURE.levelsScreenName({ ...none, trendlinesOnly: true }, "x"), LEVELS_PURE.levelsScreenName({ ...none, levelsOnly: true }, "x"), LEVELS_PURE.levelsScreenName({ ...none, macdSrOnly: true }, "x"), LEVELS_PURE.levelsScreenName(none, "x")],
    ["Trendline breaks · x", "Level breaks · x", "MACD S/R breaks · x", "Levels breakouts · x"]);
  const sum = (over: Record<string, unknown>) => LEVELS_PURE.levelsScreenSummary({ trendlinesOnly: false, levelsOnly: false, universeKind: "list", queuedCount: 2, scopeLabel: "universe (2)", lookback: 20, ...over } as never);
  assert.deepEqual([sum({}), sum({ trendlinesOnly: true, queuedCount: 1, lookback: 1 }), sum({ levelsOnly: true, universeKind: "basket" }), sum({ universeKind: "pairCombo" })], [
    "Every night: run these detectors on 2 names and report NEW breaks (levels, trendlines, Donchian / squeeze breakouts, pattern breakouts) within 20 bars.",
    "Every night: re-draw the Trendlines v2 lines on 1 name and report NEW breaks — support lines broken down, resistance lines broken up — within 1 bar.",
    "Every night: re-detect the horizontal support / resistance levels on universe (2) (live membership, 2 today) and report NEW breaks — support broken down, resistance broken up — within 20 bars.",
    "Every night: run these detectors on universe (2) (legs re-filtered nightly, 2 today) and report NEW breaks (levels, trendlines, Donchian / squeeze breakouts, pattern breakouts) within 20 bars."]);
  // The spec: a custom range is kept, a preset is measured again each night; a metric is written only when one is read.
  const specOf = (over: Record<string, unknown>) => LEVELS_PURE.levelsScreenSpec({ items: [{ ticker: "A", name: "A" }], universe: { kind: "list" }, datePreset: "3y", dateRange: { start: "2020-01-01", end: "2021-01-01" }, anyLevelScan: true, scanTrendlines: false,
    scanDonchian: true, donchianNs: [20], scanSqueeze: false, squeezePctile: 15, scanPatterns: false, patternSens: 40, breakPctUi: 1, scanHorizontal: true, scanMacdSr: false, macdSrConfig: { fast: 1 }, lookback: 5, timeframe: "weekly", srConfig: { a: 1 },
    trendlineConfig: { b: 2 }, topN: 4, minScore: 0.2, source: "universe", metric: null, ...over } as never);
  assert.equal(JSON.stringify(specOf({})), JSON.stringify({ items: [{ ticker: "A", name: "A" }], universe: { kind: "list" }, datePreset: "3y", dateRange: null, params: { anyLevelScan: true, scanTrendlines: false, scanDonchian: true, donchianNs: [20],
    scanSqueeze: false, squeezePctile: 15, scanPatterns: false, patternSens: 40, breakPctUi: 1, includeCurrent: false, scanHorizontal: true, scanMacdSr: false, macdSrConfig: { fast: 1 }, lookback: 5, timeframe: "weekly", srConfig: { a: 1 }, trendlineConfig: { b: 2 },
    topN: 4, minScore: 0.2, source: "universe" } }));
  assert.deepEqual([specOf({ datePreset: "custom" }).dateRange, specOf({ metric: "P/FFO" }).params.metric], [{ start: "2020-01-01", end: "2021-01-01" }, "P/FFO"]);
});

test("research_screen, Levels & Trendlines: the breaks the page's own scan finds in the window, and N-bar highs and lows counted again from the bars", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const ohlcv = (await import("@/lib/fetchTickerOHLCV")).fetchTickerOHLCV;
  const D9 = LEVELS_PURE.LEVELS_DEFAULTS;
  let found = 0;
  const kinds = new Set<string>();
  for (const [ask, settings] of [[{}, {}], [{ firingFilter: "today" }, {}], [{ frequency: "weekly", firingBars: 8 }, { macd_levels: true }], [{ frequency: "monthly", period: "10y", firingBars: 6 }, {}],
    [{ firingBars: 40 }, { horizontal: false, ma_levels: false, fib_levels: false, donchian: false, squeeze: false, patterns: false }],
    [{ firingBars: 60 }, { horizontal: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false, ma_types: ["SMA", "EMA"], ma_periods: "50, 20", break_pct: 1 }],
    [{ firingBars: 30 }, { ma_levels: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false, sr_min_touches: 2, sr_tolerance_pct: 1, min_score: 0.3 }],
    [{ firingBars: 30, period: "5y" }, { horizontal: false, ma_levels: false, fib_levels: false, trendlines: false, donchian: false, squeeze: false, patterns: false, macd_levels: true, macd_fast: 8, macd_slow: 21, macd_break: "close" }],
  ] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("levels", ask, settings, list);
    const p9 = spec.params, lookback = ask.firingFilter === "today" ? 1 : ask.firingBars ?? 20, bars = ask.frequency ?? "daily", on = (key: string, def: boolean) => settings[key] ?? def;
    assert.deepEqual([spec.items, spec.universe, spec.datePreset, spec.dateRange, p9.lookback, p9.timeframe, p9.source, p9.includeCurrent, "metric" in p9, p9.scanHorizontal, p9.srConfig.enableMA, p9.srConfig.enableFib, p9.scanTrendlines, p9.scanDonchian, p9.scanSqueeze,
      p9.scanPatterns, p9.scanMacdSr, p9.anyLevelScan, p9.breakPctUi, p9.minScore, p9.srConfig.minTouches, p9.srConfig.tolerancePct, p9.srConfig.maTypes, p9.srConfig.maPeriods, p9.macdSrConfig, p9.topN, p9.trendlineConfig.topN],
    [list, { kind: "list" }, ask.period ?? "3y", null, lookback, bars, "universe", false, false, on("horizontal", true), on("ma_levels", true), on("fib_levels", true), on("trendlines", true), on("donchian", true), on("squeeze", true),
      on("patterns", true), on("macd_levels", false), on("horizontal", true) || on("ma_levels", true) || on("fib_levels", true), settings.break_pct ?? 0.5, settings.min_score ?? 0, settings.sr_min_touches ?? 3, (settings.sr_tolerance_pct ?? 0.5) / 100,
      settings.ma_types ?? D9.maTypesList, settings.ma_periods ? [20, 50] : [20, 50, 100, 200], { fast: settings.macd_fast ?? 12, slow: settings.macd_slow ?? 26, signal: 9, oscMa: "EMA", sigMa: "EMA", breakRule: settings.macd_break ?? "wick" }, 3, 3],
    JSON.stringify([ask, settings]));
    // The page's own scan of each name on the page's own settings object, built here from the page's opening
    // values, without what is still in play (as the page's alert asks): every break inside the window is listed,
    // and nothing else is.
    const st = { ...D9, scanHorizontal: on("horizontal", true), scanMA: on("ma_levels", true), scanFib: on("fib_levels", true), scanTrendlines: on("trendlines", true), scanDonchian: on("donchian", true), scanSqueeze: on("squeeze", true),
      scanPatterns: on("patterns", true), scanMacdSr: on("macd_levels", false), macdSrFast: settings.macd_fast ?? 12, macdSrSlow: settings.macd_slow ?? 26, macdSrBreakRule: settings.macd_break ?? "wick", breakPctUi: settings.break_pct ?? 0.5,
      minScore: settings.min_score ?? 0, srMinTouches: settings.sr_min_touches ?? 3, srTolerancePct: settings.sr_tolerance_pct ?? 0.5, maTypesList: settings.ma_types ?? D9.maTypesList, maPeriodsList: settings.ma_periods ? [20, 50] : D9.maPeriodsList };
    const want: string[] = [];
    for (const item of list) {
      const r = await scanLevelsItem(item as never, { anyLevelScan: st.scanHorizontal || st.scanMA || st.scanFib, scanTrendlines: st.scanTrendlines, scanDonchian: st.scanDonchian, donchianNs: st.donchianNs, scanSqueeze: st.scanSqueeze, squeezePctile: st.squeezePctile,
        scanPatterns: st.scanPatterns, patternSens: st.patternSens, breakPctUi: st.breakPctUi, includeCurrent: false, scanHorizontal: st.scanHorizontal, scanMacdSr: st.scanMacdSr, macdSrConfig: LEVELS_PURE.levelsMacdSrConfig(st), lookback,
        dateRange: levelsDateRange(ask.period ?? "3y"), timeframe: bars, srConfig: LEVELS_PURE.levelsSrConfig(st), trendlineConfig: LEVELS_PURE.levelsTrendlineConfig(st), topN: st.topN, minScore: st.minScore, source: "universe" }, { globalDates: [], baskets: [] });
      for (const x of r.crossRows) if ((x.status === "broke" || x.status === "failed") && x.crossDate && (x.candlesAgo ?? 0) <= lookback) want.push(`${item.ticker}|${x.kind}|${x.subtype}|${x.direction}|${x.crossDate}`);
    }
    // (Two levels broken on one bar are two rows of one kind.)
    assert.deepEqual(hits.map((h) => h.key).sort(), want.sort(), `levels ${JSON.stringify([ask, settings])}`);
    for (const h of hits) {
      const [, kind, , dir] = h.key.split("|");
      kinds.add(kind);
      assert.ok(h.direction === (dir === "up" ? 1 : dir === "down" ? -1 : 0) && h.label.startsWith(dir === "up" ? "▲ " : dir === "down" ? "▼ " : "• ") && /^(line|level) /.test(h.detail), h.label);
      if (settings.trendlines !== false && settings.horizontal === false && !settings.macd_levels && !settings.ma_types) assert.equal(kind, "trendline", "trendlines alone");
      if (settings.ma_types) assert.match(h.label, /^[▲▼] MA: (SMA|EMA)\((20|50)\) break$/, "only the averages asked for");
      if (settings.macd_fast) assert.match(h.label, /^[▲▼] MACD (support|resistance) break$/, "MACD levels alone");
      if (settings.sr_min_touches) assert.match(h.label, /^[▲▼] Horizontal break$/, "horizontal levels alone");
    }
    found += hits.length;
  }
  assert.ok(found >= 40 && ["level", "breakout", "pattern", "trendline"].every((key) => kinds.has(key)), `${found} found, kinds ${[...kinds]}`);

  // N-bar highs and lows alone, counted again from the bars: the newest bar in the window whose close is beyond the
  // N bars before it, where the bar before wasn't beyond its own.
  for (const [firingBars, lengths] of [[20, "20,55,252"], [90, "55, 20"], [250, "252"]] as [number, string][]) {
    const { hits } = await screenHits("levels", { firingBars }, { horizontal: false, ma_levels: false, fib_levels: false, trendlines: false, squeeze: false, patterns: false, donchian_lengths: lengths }, list);
    const again: string[] = [];
    for (const t of list.map((x) => x.ticker)) {
      const o = await ohlcv(t) as any, from = (levelsDateRange("3y").start as Date).toISOString().slice(0, 10);
      const idx = o.dates.map((d: string, i: number) => i).filter((i: number) => o.dates[i] >= from);
      const c = idx.map((i: number) => o.closes[i]), hi = idx.map((i: number) => o.highs[i]), lo = idx.map((i: number) => o.lows[i]), dates = idx.map((i: number) => o.dates[i]), n = c.length;
      for (const N of lengths.split(",").map(Number)) {
        if (n <= N + 1) continue;
        const top = (t0: number) => Math.max(...hi.slice(t0 - N, t0)), bottom = (t0: number) => Math.min(...lo.slice(t0 - N, t0));
        for (let lb = 0; lb < firingBars; lb++) {
          const at = n - 1 - lb;
          if (at < N + 1) break;
          if (c[at] > top(at) && c[at - 1] <= top(at - 1)) { again.push(`${t}|breakout|New ${N}d High|up|${dates[at]}`); break; }
          if (c[at] < bottom(at) && c[at - 1] >= bottom(at - 1)) { again.push(`${t}|breakout|New ${N}d Low|down|${dates[at]}`); break; }
        }
      }
    }
    assert.deepEqual(hits.map((h) => h.key).sort(), again.sort(), `N-bar highs and lows within ${firingBars} bars of ${lengths}`);
    assert.ok(firingBars === 20 || hits.length >= 3, `${hits.length} highs and lows within ${firingBars} bars`);
  }
});

// ── The Valuation Screener's two nightly screens (server/alerts/adapters.ts "pd-screener", "attribution-screener") ──
import * as PD_PURE from "@/lib/pdDefaults";
import * as ATTR_PURE from "@/lib/attributionScreenDefaults";
import { ATTR_STATES as BT_STATES, ATTR_STATE_LABELS as BT_LABELS, classifyAttrState } from "@/lib/attributionBacktest";
import { ATTR_FIELDS as SC_FIELDS, ATTR_MEASURES as SC_MEASURES, ATTR_PRESETS as SC_PRESETS } from "@/lib/attributionScreen";
import { pdScreenRow } from "@/lib/pdScreenEngine";
import { BASIS_FAMILIES as ATTR_BASES, BASIS_PERIODS as ATTR_BASIS_PERIODS } from "@/lib/attributionDefaults";

test("the Valuation Screener's tabs save their screens through the modules a screen elsewhere reads", () => {
  const pd = fs.readFileSync("client/src/components/valuation/PremiumDiscountScreenerTab.tsx", "utf8"), at = fs.readFileSync("client/src/components/valuation/AttributionScreenerTab.tsx", "utf8");
  for (const line of ["useState(PD_SCREEN_DEFAULTS.peerDimension)", "useState(PD_SCREEN_DEFAULTS.sigmaFactor)", "useState(PD_SCREEN_DEFAULTS.verdictFilter)", "{PD_SCREEN_VERDICTS.map(v => (",
    "onChange={e => setSigmaFactor(Math.max(PD_SCREEN_MIN_BAND, parseFloat(e.target.value) || PD_SCREEN_DEFAULTS.sigmaFactor))}", "defaultName={`P/D · ${pdScreenLabel(valuationMetricSel, growthMetricSel, verdictFilter)}`}",
    "spec: pdScreenSpec({ tickers: universeTickers, rowOf: (t) => byT.get(t), peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor, verdictFilter, colFilters: cf.filters }),",
    "summary: pdScreenSummary(universeTickers.length, verdictFilter, cf.active.length),", "const { available, valuationMetric, growthMetric } = useUniverseDefaults();", "useState(valuationMetric)", "useState(growthMetric)"]) assert.ok(pd.includes(line), line);
  // The metrics the tab opens on are the universe defaults, which read the module's two names.
  const ud = fs.readFileSync("client/src/lib/universeDefaults.ts", "utf8");
  assert.ok(ud.includes("valuationMetric: UNIVERSE_VAL_METRIC,") && ud.includes("growthMetric:    UNIVERSE_GROWTH_METRIC,"));
  for (const line of ["const WINDOWS = ATTR_SCREEN_WINDOWS;", "const HORIZONS = ATTR_SCREEN_HORIZONS;", "const LOOKBACKS = ATTR_SCREEN_LOOKBACKS;", "useState<BasisMode>(ATTR_SCREEN_DEFAULTS.basisMode)", "useState<BasisPeriod>(ATTR_SCREEN_DEFAULTS.basisPeriod)",
    "useState(ATTR_SCREEN_DEFAULTS.windowDays)", "useState(ATTR_SCREEN_DEFAULTS.threshold)", "useState(ATTR_SCREEN_DEFAULTS.horizon)", "useState<AttrMeasure>(ATTR_SCREEN_DEFAULTS.measure)", "useState(ATTR_SCREEN_DEFAULTS.lookback)",
    "useState<GroupField>(ATTR_SCREEN_DEFAULTS.groupField as GroupField)", "useState<AttrCondition>(ATTR_SCREEN_DEFAULTS.cond)", "useState(ATTR_SCREEN_DEFAULTS.condLabel)", "defaultName={`Attribution · ${attrScreenLabel(condLabel)}`}",
    'spec: attrScreenSpec({ targets, universe: live ? { kind: "basket", id: basketScope.basketId } : { kind: "list" }, groupField, basisMode, basisPeriod, windowDays, threshold, horizon, measure, lookback, cond }),',
    "summary: attrScreenSummary(targets.length, cond),", "if (p) { setCond(p.cond); setCondLabel(p.label); }"]) assert.ok(at.includes(line), line);
  // The engines hand on the module's own vocabulary.
  assert.ok(BT_STATES === ATTR_PURE.ATTR_STATES && BT_LABELS === ATTR_PURE.ATTR_STATE_LABELS && SC_FIELDS === ATTR_PURE.ATTR_FIELDS && SC_MEASURES === ATTR_PURE.ATTR_MEASURES && SC_PRESETS === ATTR_PURE.ATTR_PRESETS);
  assert.deepEqual([ATTR_PURE.ATTR_STATES, ATTR_PURE.ATTR_PRESETS.map((x) => x.key), ATTR_PURE.ATTR_MEASURES.map((x) => x.key), ATTR_PURE.ATTR_FIELDS.map((x) => x.key), ATTR_PURE.ATTR_PRESETS[0].cond, ATTR_PURE.ATTR_PRESETS[3].cond], [
    ["rev-rally", "compression", "rerate-rally", "derate-selloff", "rev-selloff", "mixed"], ["compression", "hollow", "revmom", "revsell", "xderate", "xrerate", "peerlag", "cheapimp"], ["peers", "scope", "drift", "abs"],
    ["tot", "mult", "est", "multShare", "multPct", "estPct", "levelPct", "multVsPeers", "estVsPeers"], { states: ["compression"], clauses: [{ field: "est", op: "gte", value: 1 }] }, { states: ["rev-selloff"], clauses: [{ field: "est", op: "lte", value: -2 }] }]);
  assert.deepEqual([ATTR_PURE.ATTR_SCREEN_DEFAULTS, ATTR_PURE.ATTR_SCREEN_WINDOWS.map((w) => w.days), ATTR_PURE.ATTR_SCREEN_HORIZONS.map((w) => w.days), ATTR_PURE.ATTR_SCREEN_LOOKBACKS.map((l) => [l.key, l.years]), ATTR_PURE.ATTR_SCREEN_ENTER_DAYS], [
    { basisMode: "auto", basisPeriod: "FY2", windowDays: 63, threshold: 0.6, horizon: 63, measure: "peers", lookback: "all", groupField: "subindustry", cond: ATTR_PURE.ATTR_PRESETS[0].cond, condLabel: "Compression" },
    [21, 63, 126, 252], [21, 63, 126, 252], [["5y", 5], ["10y", 10], ["all", null]], 5]);
  assert.deepEqual([ATTR_PURE.attrScreenLabel("Custom"), ATTR_PURE.attrScreenLabel(""), ATTR_PURE.attrScreenSummary(3, { states: ["compression", "rev-rally"], clauses: [{ field: "est", op: "gte", value: 1 }] }), ATTR_PURE.attrScreenSummary(1, { states: [], clauses: [] })], [
    "Custom", "state entries", "Every night: screen these 3 names and report the ones that ENTERED Compression / Revision-led rally (matching the condition's clauses) in the last 5 days.",
    "Every night: screen these 1 names and report the ones that ENTERED any state in the last 5 days."]);
  assert.equal(JSON.stringify(ATTR_PURE.attrScreenSpec({ targets: ["A"], universe: { kind: "basket", id: "b" }, groupField: "sector", basisMode: "EPS", basisPeriod: "FY1", windowDays: 21, threshold: 0.7, horizon: 126, measure: "abs", lookback: "10y", cond: { states: [], clauses: [] } })),
    JSON.stringify({ targets: ["A"], universe: { kind: "basket", id: "b" }, groupField: "sector", basisMode: "EPS", basisPeriod: "FY1", windowDays: 21, threshold: 0.7, horizon: 126, measure: "abs", lookbackYears: 10, cond: { states: [], clauses: [] }, enterDays: 5 }));
  assert.equal(ATTR_PURE.attrScreenSpec({ targets: [], universe: { kind: "list" }, groupField: "x", basisMode: "auto", basisPeriod: "FY2", windowDays: 63, threshold: 0.6, horizon: 63, measure: "peers", lookback: "all", cond: { states: [], clauses: [] } }).lookbackYears, null);
  // P/D: "all" on a nightly screen is the two verdicts worth a card; a name without a row keeps its ticker.
  assert.deepEqual([PD_PURE.PD_SCREEN_DEFAULTS, [...PD_PURE.PD_SCREEN_VERDICTS], PD_PURE.PD_SCREEN_MIN_BAND, PD_PURE.UNIVERSE_VAL_METRIC, PD_PURE.UNIVERSE_GROWTH_METRIC], [{ peerDimension: "subindustry", sigmaFactor: 0.2, verdictFilter: "all" }, ["all", "Attractive", "Neutral", "Expensive"], 0.05, "P/FFO FY2", "FY2 FFO Growth"]);
  const rows = new Map<string, any>([["A", { ticker: "A", name: "Alpha", sector: "REIT", subindustry: "Office" }]]);
  assert.equal(JSON.stringify(PD_PURE.pdScreenSpec({ tickers: ["A", "Q"], rowOf: (t) => rows.get(t), peerDimension: "sector", valuationMetricSel: "V", growthMetricSel: "G", sigmaFactor: 0.35, verdictFilter: "Neutral", colFilters: { verdict: ["Neutral"] } })),
    JSON.stringify({ items: [{ ticker: "A", name: "Alpha", sector: "REIT" }, { ticker: "Q" }], settings: { peerDimension: "sector", valuationMetricSel: "V", growthMetricSel: "G", sigmaFactor: 0.35 }, verdicts: ["Neutral"], colFilters: { verdict: ["Neutral"] } }));
  assert.deepEqual([PD_PURE.pdScreenSpec({ tickers: [], rowOf: () => null, peerDimension: "x", valuationMetricSel: "V", growthMetricSel: "G", sigmaFactor: 0.2, verdictFilter: "all", colFilters: {} }).verdicts, PD_PURE.pdScreenLabel("V", "G", "all"), PD_PURE.pdScreenLabel("V", "G", "Expensive"),
    PD_PURE.pdScreenSummary(4, "all", 0), PD_PURE.pdScreenSummary(1, "Attractive", 1), PD_PURE.pdScreenSummary(2, "Neutral", 2)], [["Attractive", "Expensive"], "V vs G · Attractive/Expensive", "V vs G · Expensive",
    "Every night: rerun the screen on 4 names and report names whose verdict newly becomes Attractive or Expensive.", "Every night: rerun the screen on 1 names and report names whose verdict newly becomes Attractive (and pass 1 column filter).",
    "Every night: rerun the screen on 2 names and report names whose verdict newly becomes Neutral (and pass 2 column filters)."]);
  assert.deepEqual([ATTR_BASES, ATTR_BASIS_PERIODS], [["FFO", "AFFO", "EPS", "EPRA", "Default"], ["FY0", "FY1", "FY2", "LTM", "ACT"]]);
});

test("research_screen, the Valuation Screener: each tab's hits as the tab's own rows give them, the premium and the state counted again from the series", async () => {
  // A peer group wide enough for a verdict: ten more Office names, for this test only.
  const more = new Array(10).fill(0).map((_, i) => `VS${String(i + 1).padStart(2, "0")}`);
  for (const t of more) { series[t] = walk(); SUBSECTOR[t] = "Office"; }
  const office = ["AAA", "BBB", ...more];
  const metaOf = (t: string) => ({ ticker: t, name: t, subsector: SUBSECTOR[t] });
  const list = [...office, "SOLO", "NEW"].map(metaOf);
  let pdFound = 0, attrFound = 0;
  const verdicts = new Set<string>(), states = new Set<string>();
  try {
    // ── Premium ÷ Discount
    const valOf = (t: string) => series[t].map((v, i) => 14 + Math.sin(i / 55) * 4 + (v % 7) / 5);
    for (const settings of [{ verdict: "all" }, { verdict: "Neutral" }, { verdict: "Attractive", band: 0.5 }, { verdict: "Expensive", band: 0.05 }] as Record<string, any>[]) {
      const { hits, spec } = await screenHits("valscreen", {}, { valuation_metric: "P/FFO LTM", growth_metric: "Dividend Yield", peers_by: "subsector", ...settings }, list);
      assert.deepEqual([spec.items, spec.settings, spec.verdicts, spec.colFilters], [list.map((m) => ({ ticker: m.ticker, name: m.name, subsector: m.subsector })),
        { peerDimension: "subsector", valuationMetricSel: "P/FFO LTM", growthMetricSel: "Dividend Yield", sigmaFactor: settings.band ?? 0.2 }, settings.verdict === "all" ? ["Attractive", "Expensive"] : [settings.verdict], {}]);
      // The tab's own row of each name, on the tab's own settings object: a hit is a name whose verdict is one asked for.
      const want: string[] = [];
      for (const m of list) {
        const r = await pdScreenRow(m.ticker, m, { peerDimension: "subsector", valuationMetricSel: "P/FFO LTM", growthMetricSel: "Dividend Yield", sigmaFactor: settings.band ?? 0.2 });
        verdicts.add(r.verdict);
        if (spec.verdicts.includes(r.verdict)) want.push(`${m.ticker}|${r.verdict}`);
        // SOLO has no peer and NEW too little history: neither has a verdict.
        if (m.ticker === "SOLO" || m.ticker === "NEW") assert.equal(r.verdict, "—", `${m.ticker}: ${r.rationale}`);
        // The premium today, counted again: the name's multiple over the median of the other Office names', less one.
        if (office.includes(m.ticker)) {
          const others = office.filter((x) => x !== m.ticker).map((x) => valOf(x).at(-1)!).sort((a, b) => a - b);
          const med = (others[others.length / 2 - 1] + others[others.length / 2]) / 2 || others[(others.length - 1) / 2];
          assert.ok(Math.abs(r.lastP - (valOf(m.ticker).at(-1)! / med - 1) * 100) < 1e-6, `${m.ticker}: premium ${r.lastP}`);
        }
      }
      assert.deepEqual(hits.map((h) => h.key).sort(), want.sort(), `P/D ${JSON.stringify(settings)}`);
      assert.ok(hits.every((h) => h.direction === (h.key.endsWith("|Attractive") ? 1 : h.key.endsWith("|Expensive") ? -1 : 0) && h.label.endsWith(" vs Office (P/FFO LTM vs Dividend Yield)") && h.detail.startsWith("premium gap ")), "each hit's side and line");
      pdFound += hits.length;
    }
    assert.ok(pdFound >= 8 && verdicts.size >= 3, `${pdFound} P/D hits, verdicts ${[...verdicts]}`);

    // ── Attribution: the newest state of each name, and how long it has held, counted again from the price, the
    // multiple and the estimate the tab loads for the basis (its loader carries the estimate across fiscal-year
    // rolls, which isn't what is counted here: the split, the state, its days and the condition are).
    const names = [...office, "T1", "SOLO", "NOVOL", "NEW"].map(metaOf);
    const { loadBasisAligned } = await import("@/lib/attribution");
    const aligned = new Map<string, { dates: string[]; close: number[]; estimate: number[]; multiple: number[] }>();
    for (const m of names) { const res = await loadBasisAligned(m.ticker, "auto", "FY2"); if (res) aligned.set(m.ticker, res.aligned as never); }
    const splitOf = (t: string, w: number, thr: number) => {
      const a = aligned.get(t)!;
      return (i: number) => {
        const tot = Math.log(a.close[i] / a.close[i - w]) * 100, est = Math.log(a.estimate[i] / a.estimate[i - w]) * 100, mult = Math.log(a.multiple[i] / a.multiple[i - w]) * 100;
        return { tot, est, mult, multShare: Math.abs(mult) / (Math.abs(mult) + Math.abs(est)) * 100, state: classifyAttrState({ est, mult }, thr) };
      };
    };
    for (const [ask, settings] of [[{}, {}], [{}, { preset: "revsell" }], [{}, { preset: "revmom", window_days: 21, group_by: "subsector" }], [{ period: "5y" }, { preset: "hollow", threshold: 0.75, window_days: 126 }], [{}, { preset: "cheapimp", window_days: 252 }],
      [{}, { preset: "compression", window_days: 21, basis: "FFO" }], [{}, { preset: "revsell", window_days: 21 }], [{}, { preset: "compression", window_days: 21, threshold: 0.5 }], [{}, { preset: "revsell", window_days: 126, threshold: 0.5 }],
      [{}, { preset: "hollow", window_days: 21 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
      const { hits, spec } = await screenHits("valattr", ask, settings, names);
      const preset = ATTR_PURE.ATTR_PRESETS.find((x) => x.key === (settings.preset ?? "compression"))!, w = settings.window_days ?? 63, thr = settings.threshold ?? 0.6;
      assert.deepEqual(spec, { targets: names.map((m) => m.ticker), universe: { kind: "list" }, groupField: settings.group_by ?? "subindustry", basisMode: settings.basis ?? "auto", basisPeriod: "FY2", windowDays: w, threshold: thr, horizon: 63, measure: "peers",
        lookbackYears: ask.period === "5y" ? 5 : null, cond: preset.cond, enterDays: 5 }, JSON.stringify([ask, settings]));
      for (const h of hits) {
        const [t, state, since] = h.key.split("|");
        states.add(state);
        const a = aligned.get(t)!, n = a.dates.length, at = splitOf(t, w, thr);
        const now = at(n - 1);
        assert.ok(Math.abs(now.tot - (now.mult + now.est)) < 1e-6, `${t}: the move is the re-rating plus the revision`);
        assert.equal(now.state, state, `${t}: its state today`);
        let days = 1;
        while (days < 12 && at(n - 1 - days).state === state) days++;
        assert.ok(days <= 5 && since === a.dates[n - days], `${t}: entered ${days} bars ago, on ${since}`);
        if (preset.cond.states.length) assert.ok((preset.cond.states as string[]).includes(state));
        // The preset's clauses on the move, the re-rating and the revision.
        for (const cl of preset.cond.clauses) if (cl.field === "tot" || cl.field === "mult" || cl.field === "est") assert.ok(cl.op === "gte" ? now[cl.field] >= cl.value - 1e-6 : now[cl.field] <= cl.value + 1e-6, `${t}: ${cl.field} ${now[cl.field]}`);
        assert.ok(h.direction === 0 && h.label === `entered ${ATTR_PURE.ATTR_STATE_LABELS[state as "mixed"].label}` && h.detail.startsWith("FFO FY2 · mult ") && h.date === since, h.label);
      }
      assert.equal(new Set(hits.map((h) => h.subject)).size, hits.length, "one state a name");
      // Where the condition reads only the move's own split, every name is counted again: none is left out.
      if (preset.cond.clauses.every((cl) => ["tot", "mult", "est", "multShare"].includes(cl.field))) {
        const again: string[] = [];
        for (const m of names) {
          const a = aligned.get(m.ticker);
          if (!a || a.dates.length <= w + 20) continue;
          const n = a.dates.length, at = splitOf(m.ticker, w, thr), now = at(n - 1);
          let days = 1;
          while (days < 12 && n - 1 - days - w >= 0 && at(n - 1 - days).state === now.state) days++;
          if (days > 5 || (preset.cond.states.length && !(preset.cond.states as string[]).includes(now.state))) continue;
          if (!preset.cond.clauses.every((cl) => (cl.op === "gte" ? now[cl.field as "tot"] >= cl.value : now[cl.field as "tot"] <= cl.value))) continue;
          again.push(`${m.ticker}|${now.state}|${a.dates[n - days]}`);
        }
        assert.deepEqual(hits.map((h) => h.key).sort(), again.sort(), `attribution ${JSON.stringify([ask, settings])}: counted again`);
      }
      attrFound += hits.length;
    }
    assert.ok(attrFound >= 3, `${attrFound} attribution hits, states ${[...states]}`);
  } finally { for (const t of more) { delete series[t]; delete SUBSECTOR[t]; } }
});

// ─── The Stock Screener (pages/Screener.tsx, kind stock-screener) ─────────────────────────────────────────────
import * as STOCK_PURE from "@/lib/stockScreenerDefaults";
import * as STOCK_ENGINE from "@/lib/stockScreenerEngine";
import * as PAIR_MATH from "@/lib/pairMath";
import * as DERIVED_PURE from "@/lib/derivedDefaults";
import { computeRvVerdictBatch } from "@/lib/rvVerdict";

test("the Stock Screener page saves its screen through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/Screener.tsx", "utf8");
  for (const line of ["useState<StockScreenRvFilter>(STOCK_SCREEN_RV_DEFAULTS.filter)", "useState<string>(STOCK_SCREEN_RV_DEFAULTS.dimension)", "useState(STOCK_SCREEN_RV_DEFAULTS.valMetric)", "useState(STOCK_SCREEN_RV_DEFAULTS.growthMetric)",
    "useState(STOCK_SCREEN_RV_DEFAULTS.band)", "defaultName={`Screener · ${stockScreenLabel(conditions)}`}", "const alertNames = stockScreenNames(conditions, scopedTickers);",
    "spec: stockScreenSpec({ names: alertNames, conditions, rvFilter, rvDimension, rvValMetric, rvGrowthMetric, rvBand }),", "summary: stockScreenSummary(alertNames.length, conditions.length, rvFilter),",
    "const newConds = stockScreenTemplateConditions(tpl, () => Math.random().toString(36).slice(2));", "useState<ScreenerCondition[]>([newCondition()])",
    // The page still refuses what the tool has no way to send: no condition, a broken alert condition, an empty scope, an as-of day.
    'if (conditions.length === 0) return { error: "Add at least one condition." };', "const problem = conditionsProblem(conditions);", 'if (alertNames.length === 0) return { error: "Nothing in scope to screen." };',
    // The editor row's own edits, which a condition built outside the page repeats (stockScreenCondition).
    "onChange({ ...c, ...partial });", "patch({ leftMetric: v })", "patch({ leftIndicator: v })", "patch({ operator: v as Operator })", "patch({ rightType: rt })", "patch({ rightValue: parseFloat(e.target.value) || 0 })", "patch({ rightMetric: v })",
    "patch({ rightIndicator: v })", "patch({ rightPercentile: Math.max(1, Math.min(99, parseInt(e.target.value) || 50)) })", "patch({ lookbackDays: parseInt(v) })", 'patch({ lookbackMode: "preset", lookbackPresetDays: c.lookbackPresetDays ?? 21 })',
    "patch({ lookbackPresetDays: p.days })", 'patch({ freq: f.value === "daily" ? undefined : f.value })', "onChange({ type: t, period: value?.period ?? INDICATOR_DEFAULTS[t] ?? 20 });", "onChange({ type: value.type, period: Math.max(1, p) });",
    '<SelectItem value="0.25">±0.25σ (tight)</SelectItem>', '<SelectItem value="0.5">±0.50σ</SelectItem>', '<SelectItem value="0.75">±0.75σ</SelectItem>', '<SelectItem value="1">±1.00σ (wide)</SelectItem>',
  ]) assert.ok(page.includes(line), line);
  assert.equal((page.match(/<SelectItem value="[\d.]+">±/g) ?? []).length, STOCK_PURE.STOCK_SCREEN_RV_BANDS.length, "the band menu's choices");
  assert.deepEqual([STOCK_PURE.STOCK_SCREEN_RV_DEFAULTS, STOCK_PURE.STOCK_SCREEN_RV_BANDS, [...STOCK_PURE.STOCK_SCREEN_RV_FILTERS]], [{ filter: "all", dimension: "subindustry", valMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth", band: 0.5 },
    [0.25, 0.5, 0.75, 1], ["all", "attractive", "expensive", "neutral"]]);
  // The engine and the pair maths hand on what moved out of them: one object each, not a copy.
  const engine = fs.readFileSync("client/src/lib/stockScreenerEngine.ts", "utf8");
  assert.ok(engine.includes('export * from "@/lib/stockScreenerDefaults";') && !/^export (function|const) (conditionLabel|newCondition|conditionNeedsWorkbook|conditionsProblem)\b/m.test(engine));
  for (const name of Object.keys(STOCK_PURE)) assert.ok((STOCK_ENGINE as Record<string, unknown>)[name] === (STOCK_PURE as Record<string, unknown>)[name], name);
  assert.ok(PAIR_MATH.DERIVED_DEFS === DERIVED_PURE.DERIVED_DEFS && PAIR_MATH.DERIVED_GROUPS === DERIVED_PURE.DERIVED_GROUPS && DERIVED_PURE.DERIVED_DEFS.length === 11);
  // A condition built outside the page: a new condition with the row's edits on it, and nothing else changed.
  const fresh = STOCK_PURE.newCondition();
  assert.deepEqual({ ...fresh, id: "" }, { id: "", leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 15, lookbackDays: 252, unitsV: 2 });
  assert.deepEqual(STOCK_PURE.stockScreenCondition("c1", { metric: "close", operator: ">", value: 12.5 }), { ...fresh, id: "c1", leftMetric: "close", operator: ">", rightValue: 12.5 });
  // A value left empty is the editor's 0, not a new condition's 15.
  assert.equal(STOCK_PURE.stockScreenCondition("c0", { metric: "close", operator: ">" }).rightValue, 0);
  assert.deepEqual(STOCK_PURE.stockScreenCondition("c2", { metric: "close", operator: ">", versusMetric: "Open", versusIndicator: { type: "EMA", period: 9 }, indicator: { type: "RSI", period: 14 }, freq: "weekly", anyWithinDays: 21 }),
    { ...fresh, id: "c2", leftMetric: "close", operator: ">", rightType: "metric", rightMetric: "Open", rightIndicator: { type: "EMA", period: 9 }, leftIndicator: { type: "RSI", period: 14 }, freq: "weekly", lookbackMode: "preset", lookbackPresetDays: 21 });
  assert.deepEqual(STOCK_PURE.stockScreenCondition("c3", { metric: "close", operator: "<", percentile: 150, percentileDays: 63, freq: "daily" }), { ...fresh, id: "c3", leftMetric: "close", rightType: "percentile", rightPercentile: 99, lookbackDays: 63 });
  assert.deepEqual([STOCK_PURE.stockScreenIndicator("RSI"), STOCK_PURE.stockScreenIndicator("OBV"), STOCK_PURE.stockScreenIndicator("SMA", 0), STOCK_PURE.STOCK_SCREEN_INDICATORS.length, STOCK_PURE.STOCK_SCREEN_INDICATORS.includes("None" as never)],
    [{ type: "RSI", period: 14 }, { type: "OBV", period: 1 }, { type: "SMA", period: 1 }, STOCK_PURE.INDICATOR_TYPES.length - 1, false]);
  assert.deepEqual(STOCK_PURE.stockScreenTemplateConditions(STOCK_PURE.SCREENER_TEMPLATES[1], (i) => `t${i}`), [
    { leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 14, lookbackDays: 252, id: "t0", unitsV: 2 }, { leftMetric: "Dividend Yield", operator: ">", rightType: "value", rightValue: 4, lookbackDays: 252, id: "t1", unitsV: 2 }]);
  // The name, the names a run takes and the line under "Alert me".
  const wb = STOCK_PURE.stockScreenCondition("a", { metric: "P/FFO FY2", operator: "<", value: 15 }), px = STOCK_PURE.stockScreenCondition("b", { metric: "close", operator: ">", value: 1 });
  const scoped = [{ ticker: "A", sector: "S" }, { ticker: "B", sector: "T", priceOnly: true }];
  assert.deepEqual([STOCK_PURE.stockScreenNames([px], scoped), STOCK_PURE.stockScreenNames([px, wb], scoped), STOCK_PURE.stockScreenLabel([wb, px]), STOCK_PURE.stockScreenLabel(new Array(9).fill(wb)).length],
    [scoped, [scoped[0]], "P/FFO FY2 < 15 ∧ close > 1", 80]);
  assert.deepEqual(STOCK_PURE.stockScreenSpec({ names: scoped, conditions: [px], rvFilter: "neutral", rvDimension: "sector", rvValMetric: "V", rvGrowthMetric: "G", rvBand: 0.75 }), {
    tickers: [{ ticker: "A", sector: "S" }, { ticker: "B", sector: "T", priceOnly: true }], conditions: [px], labels: ["close > 1"], rv: { filter: "neutral", dimension: "sector", valMetric: "V", growthMetric: "G", band: 0.75 } });
  assert.equal(STOCK_PURE.stockScreenSpec({ names: scoped, conditions: [px], rvFilter: "all", rvDimension: "sector", rvValMetric: "V", rvGrowthMetric: "G", rvBand: 0.75 }).rv, null);
  assert.deepEqual([STOCK_PURE.stockScreenSummary(12, 1, "all"), STOCK_PURE.stockScreenSummary(3, 2, "expensive")],
    ["Every night: screen 12 names and report names that newly match all 1 condition.", "Every night: screen 3 names and report names that newly match all 2 conditions and are RV-expensive."]);
});

test("research_screen, the Stock Screener: the names passing each condition, counted again from the series", async () => {
  // More names for this test only: twelve Office walks.
  const more = new Array(12).fill(0).map((_, i) => `SS${String(i + 1).padStart(2, "0")}`);
  for (const t of more) { series[t] = walk(); SUBSECTOR[t] = "Office"; }
  // Whatever the walks did: one name ends well above its 50-bar average and one well below.
  series.SS12 = series.SS12.map((v, i2, xs) => (i2 >= xs.length - 10 ? v * 1.3 : v));
  series.SS11 = series.SS11.map((v, i2, xs) => (i2 >= xs.length - 10 ? v * 0.7 : v));
  const names = ["AAA", "BBB", "T1", "T2", "SOLO", "NEW", ...more];
  const list = names.map((t) => ({ ticker: t, name: t, subsector: SUBSECTOR[t] }));
  const closes = (t: string) => series[t];
  const sma = (xs: number[], n: number, at = xs.length - 1) => (at + 1 < n ? null : xs.slice(at + 1 - n, at + 1).reduce((a, b) => a + b, 0) / n);
  // Two names are off the workbook, price-only on the page: T2, and SS12, which the first condition passes.
  const off = new Set(["T2", "SS12"]), joined = { workbook_names: names.filter((t) => !off.has(t)) };
  const pffo = (t: string) => series[t].map((v, i2) => 14 + Math.sin(i2 / 55) * 4 + (v % 7) / 5);
  // NEW's 120 bars are read as the date axis's first 120 days (the site's series carry no dates of their own), so its
  // newest value is years old: by the page's freshness rule it has no reading now, and passes nothing.
  const current = names.filter((t) => t !== "NEW");
  const keys = (hits: { key: string }[]) => hits.map((h) => h.key).sort();
  let found = 0;
  try {
    // The fake site's P/FFO series of a name, read the way the test rebuilds it.
    const probe = await STOCK_ENGINE.evaluateCondition("AAA", STOCK_PURE.stockScreenCondition("p", { metric: "P/FFO LTM", operator: ">", value: 0 }));
    assert.ok(Math.abs(probe.leftVal! - pffo("AAA").at(-1)!) < 1e-9, "the multiple the screen reads is the series' newest value");

    // 1. Close above its own 50-bar average: a price condition, so every name is read, the two off the workbook as price-only.
    const a = await screenHits("stock", {}, { conditions: [{ metric: "close", is: ">", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 50 }] }, list, joined);
    assert.deepEqual(a.spec.tickers, list.map((m) => ({ ticker: m.ticker, subindustry: undefined, ...(off.has(m.ticker) ? { priceOnly: true } : {}) })).map((x) => JSON.parse(JSON.stringify(x))));
    const wantA = current.filter((t) => closes(t).at(-1)! > sma(closes(t), 50)!);
    assert.deepEqual(await STOCK_ENGINE.evaluateCondition("NEW", a.spec.conditions[0]), { leftVal: null, pass: false, matchDate: null }, "a stale series has no reading");
    assert.deepEqual(keys(a.hits), [...wantA].sort(), "close > SMA(50)");
    assert.ok(wantA.includes("SS12") && !wantA.includes("SS11"), `${wantA.length} of ${current.length} above their average`);
    assert.ok(a.hits.every((h) => h.subject === h.key && h.label === "matches close > SMA(50) of close" && /^close > SMA\(50\) of close: [\d,.]+$/.test(h.detail ?? "")), "each hit's line");
    found += a.hits.length;

    // 2. A multiple under the 30th percentile of its own last 252 bars: a workbook metric, so the price-only names are left out.
    const b = await screenHits("stock", {}, { conditions: [{ metric: "P/FFO LTM", is: "<", percentile: 30, percentile_days: 252 }] }, list, joined);
    assert.deepEqual(b.spec.tickers.map((x: { ticker: string }) => x.ticker), names.filter((t) => !off.has(t)));
    const pctl = (xs: number[], pct: number, days: number) => { const w = xs.slice(-days).sort((x, y) => x - y); return w[Math.max(0, Math.min(w.length - 1, Math.round((pct / 100) * (w.length - 1))))]; };
    const wantB = current.filter((t) => !off.has(t) && pffo(t).at(-1)! < pctl(pffo(t), 30, 252));
    assert.deepEqual(keys(b.hits), [...wantB].sort(), "P/FFO under its 30th percentile");
    found += b.hits.length;
    // The percentile is the window's value at the rounded rank (the page's rule), on a short window where rounding
    // and cutting the rank differ: each name's pass counted again, for a spread of percentiles.
    let reads = 0, roundMatters = 0;
    for (const t of current.filter((x) => !off.has(x))) for (const pct of [8, 13, 18, 23, 28, 33, 38, 43, 48, 53, 58, 63, 68, 73, 78, 83, 88, 93]) {
      const got = await STOCK_ENGINE.evaluateCondition(t, STOCK_PURE.stockScreenCondition("q", { metric: "P/FFO LTM", operator: "<", percentile: pct, percentileDays: 21 }));
      const w = pffo(t).slice(-21).sort((x, y) => x - y), last = pffo(t).at(-1)!;
      assert.equal(got.pass, last < w[Math.round((pct / 100) * 20)], `${t} under its ${pct}th percentile of 21 bars`);
      reads++;
      if ((last < w[Math.round((pct / 100) * 20)]) !== (last < w[Math.floor((pct / 100) * 20)])) roundMatters++;
    }
    assert.ok(reads >= 250 && roundMatters >= 1, `${roundMatters} of ${reads} readings turn on the rank's rounding`);

    // 3. A yield at or over a value: the value is in percent, as the page shows a yield.
    const yields = current.filter((t) => !off.has(t)).map((t) => [t, (0.04 + Math.sin((axis.length - 1) / 70) * 0.012 + (closes(t).at(-1)! % 5) / 900) * 100] as const);
    const cut = Math.round([...yields].sort((x, y) => x[1] - y[1])[Math.floor(yields.length / 2)][1] * 100) / 100;
    const cHits = await screenHits("stock", {}, { conditions: [{ metric: "Dividend Yield", is: ">=", value: cut }] }, list, joined);
    assert.deepEqual(keys(cHits.hits), yields.filter(([, y]) => y >= cut).map(([t]) => t).sort(), `yield ≥ ${cut}%`);
    assert.ok(cHits.hits.length >= 1 && cHits.hits.length < yields.length, `${cHits.hits.length} of ${yields.length} over the cut`);

    // 4. A 20-bar average crossing above the 50-bar one on any of the last 63 bars; the hit's date is the newest such bar.
    const d = await screenHits("stock", {}, { conditions: [{ metric: "close", indicator: "SMA", indicator_period: 20, is: "crosses_above", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 50, any_within_days: 63 }] }, list, joined);
    const crossOn = (t: string): string | null => {
      // A short series is read as the axis's first days (above).
      const xs = closes(t), dates = axis.slice(0, xs.length);
      // The left side is the 20-bar average's own series (it starts at bar 20), and "any in 63" is its last 63 bars.
      const left = xs.map((_, i2) => sma(xs, 20, i2)).map((v, i2) => ({ v, i: i2 })).filter((p) => p.v != null);
      for (let j = left.length - 1; j >= Math.max(0, left.length - 63); j--) {
        const i2 = left[j].i, r = sma(xs, 50, i2), rPrev = sma(xs, 50, i2 - 1), l = left[j].v!, lPrev = j > 0 ? left[j - 1].v : null;
        if (r == null) continue;
        // The right side's bar before: its own previous bar, or itself where it has none.
        if (lPrev != null && lPrev <= (rPrev ?? r) && l > r) return dates[i2];
      }
      return null;
    };
    // "Any in" a stretch reads a series' own last bars and has no freshness rule: NEW's 2014 bars count, with their
    // date (the page does the same; noted, not changed here).
    const wantD = names.filter((t) => crossOn(t));
    assert.ok(wantD.includes("NEW") && crossOn("NEW")! < "2015", "a stale series still passes on its own last bars");
    assert.deepEqual(keys(d.hits), [...wantD].sort(), "SMA(20) crossed above SMA(50) within 63 bars");
    for (const h of d.hits) assert.equal(h.date, crossOn(h.key), `${h.key}: the bar it crossed on`);
    assert.ok(wantD.length >= 1, `${wantD.length} crossed`);
    // The stretch's edge, bar for bar: a name whose newest cross is A bars back passes "any in A" and not "any in A − 1".
    const crossCond = (days: number) => ({ ...d.spec.conditions[0], lookbackPresetDays: days });
    let edges = 0;
    for (const t of current) {
      const xs = closes(t), left = xs.map((_, i2) => sma(xs, 20, i2)).map((v, i2) => ({ v, i: i2 })).filter((p) => p.v != null);
      let age: number | null = null;
      for (let j = left.length - 1; j >= 1 && age == null; j--) {
        const i2 = left[j].i, r = sma(xs, 50, i2), rPrev = sma(xs, 50, i2 - 1);
        if (r != null && left[j - 1].v! <= (rPrev ?? r) && left[j].v! > r) age = left.length - j;
      }
      if (age == null || age < 2) continue;
      const [inside, outside] = [await STOCK_ENGINE.evaluateCondition(t, crossCond(age)), await STOCK_ENGINE.evaluateCondition(t, crossCond(age - 1))];
      assert.deepEqual([inside.pass, outside.pass], [true, false], `${t}: its newest cross is ${age} bars back`);
      edges++;
    }
    assert.ok(edges >= 8, `${edges} names' edges read`);
    found += d.hits.length;

    // 5. Two conditions: a name passes both or isn't listed; the workbook one leaves the price-only names out.
    const both = await screenHits("stock", {}, { conditions: [{ metric: "close", is: ">", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 50 }, { metric: "Dividend Yield", is: ">=", value: cut }] }, list, joined);
    assert.deepEqual(keys(both.hits), wantA.filter((t) => !off.has(t) && yields.find(([y]) => y === t)![1] >= cut).sort(), "both conditions");
    assert.ok(both.hits.every((h) => h.label === "matches all 2 conditions"));

    // 6. Weekly bars: the same condition on each name's completed weeks (the engine's own weeks), the average counted here.
    const w = await screenHits("stock", { frequency: "weekly" }, { conditions: [{ metric: "close", is: ">", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 30 }] }, list, joined);
    assert.equal(w.spec.conditions[0].freq, "weekly");
    const weekly = (t: string) => STOCK_ENGINE.seriesOnBars(closes(t).map((value, i2) => ({ time: axis.slice(-closes(t).length)[i2], value })), "weekly").map((p) => p.value);
    const wantW = current.filter((t) => { const xs = weekly(t), m = sma(xs, 30); return m != null && xs.at(-1)! > m; });
    assert.deepEqual(keys(w.hits), [...wantW].sort(), "weekly close > its 30-week average");
    assert.ok(weekly("AAA").length < closes("AAA").length / 4, "weeks, not days");

    // 7. The verdict filter: of the names passing, the workbook ones whose verdict is the one asked for; a price-only name passes unjudged.
    for (const filter of ["attractive", "expensive", "neutral"] as const) {
      const r = await screenHits("stock", {}, { conditions: [{ metric: "close", is: ">", versus_metric: "close", versus_indicator: "SMA", versus_indicator_period: 50 }], rv_filter: filter, rv_peers_by: "subsector", rv_valuation_metric: "P/FFO LTM",
        rv_growth_metric: "Dividend Yield", rv_band: 0.5 }, list, joined);
      assert.deepEqual([r.spec.rv, r.spec.tickers.find((x: { ticker: string }) => x.ticker === "AAA")], [{ filter, dimension: "subsector", valMetric: "P/FFO LTM", growthMetric: "Dividend Yield", band: 0.5 }, { ticker: "AAA", subsector: "Office" }]);
      const judged = await computeRvVerdictBatch(wantA.filter((t) => !off.has(t)).map((t) => ({ ticker: t, peerClass: SUBSECTOR[t] })), "subsector", "P/FFO LTM", "Dividend Yield", 0.5);
      const label = filter === "attractive" ? "Attractive" : filter === "expensive" ? "Expensive" : "Neutral";
      const wantR = [...wantA.filter((t) => off.has(t)), ...judged.filter((v) => v.label === label).map((v) => v.ticker)];
      assert.deepEqual(keys(r.hits), wantR.sort(), `RV ${filter}`);
      assert.ok(r.hits.every((h) => off.has(h.key) ? !/RV/.test(h.label) : h.label.endsWith(` · RV ${label}`)), "a judged name's line says its verdict");
      assert.ok(keys(r.hits).includes("SS12"), "the price-only name passes unjudged");
      found += r.hits.length;
    }
    assert.ok(found >= 4, `${found} hits in all`);
  } finally { for (const t of more) { delete series[t]; delete SUBSECTOR[t]; } }
});

// ─── Universal Hit-Rate (pages/UniversalScreener.tsx, kind universal-screener; its library: research-universal-sweep) ──
import * as UNI_PURE from "@/lib/universalSweepDefaults";
import * as UNI_ENGINE from "@/lib/universalSweep";
import { UNIVERSAL_SIGNAL_CATALOG, defaultEnabledSignalIds } from "@/lib/universalSignalCatalog";
import { HORIZONS as SIGNAL_HORIZONS } from "@/lib/signalUtils";
import { RESEARCH } from "../server/alerts/research";

test("the Universal Hit-Rate page saves its screen and switches bars through the module a screen elsewhere reads", () => {
  const page = fs.readFileSync("client/src/pages/UniversalScreener.tsx", "utf8"), engine = fs.readFileSync("client/src/lib/universalSweep.ts", "utf8");
  for (const line of ["setSettings((prev) => universalBarModeSettings(prev, next));", "defaultName={`Universal · ${universalScreenLabel(cf.apply(rows).length, cf.active.length > 0)}`}",
    "return { spec: universalScreenSpec(lib, built), summary: universalScreenSummary(lib, built) };", "if (lib.length > UNIVERSAL_MAX_SETUPS) return { error:", "const lib = cf.apply(rows);", "const built = rowsSettings();",
    // The page's Run, which the sweep's research run repeats: the settings with its default signals when none is picked.
    "settings.enabledSignalIds.length > 0 ? settings.enabledSignalIds : defaultEnabledSignalIds(),", "settings: resolvedSettings,", "priceOnly,",
    // The inputs the settings built outside the page repeat.
    'set("hitRateThreshold", (parseFloat(e.target.value) || 0) / 100)', 'set("targetPct", parseFloat(e.target.value) || 0)', 'set("minOccurrences", Math.max(1, Math.round(parseFloat(e.target.value) || 1)))',
    'set("freqFloorPerYear", parseFloat(e.target.value) || 0)', 'set("firingLookbackBars", Math.max(1, Math.round(parseFloat(e.target.value) || 1)))',
    '(settings.barMode === "monthly" ? HORIZONS.filter((h) => !["1W", "2W"].includes(h.label)) : HORIZONS)']) assert.ok(page.includes(line), line);
  assert.ok(engine.includes('export { BAR_MODE_DEFAULTS, DEFAULT_SWEEP_SETTINGS, type SweepSettings };') && UNI_ENGINE.DEFAULT_SWEEP_SETTINGS === UNI_PURE.DEFAULT_SWEEP_SETTINGS && UNI_ENGINE.BAR_MODE_DEFAULTS === UNI_PURE.BAR_MODE_DEFAULTS);
  assert.deepEqual([[...UNI_PURE.UNIVERSAL_HORIZONS], UNI_PURE.UNIVERSAL_SUB_MONTH_HORIZONS, UNI_PURE.UNIVERSAL_MAX_SETUPS, [...UNI_PURE.UNIVERSAL_SINGLE_FAMILIES, "pair"]],
    [SIGNAL_HORIZONS.map((h) => h.label), ["1W", "2W"], 10000, UNI_PURE.DEFAULT_SWEEP_SETTINGS.families]);
  const D = UNI_PURE.DEFAULT_SWEEP_SETTINGS, B = UNI_PURE.BAR_MODE_DEFAULTS;
  assert.deepEqual(D, { mode: "single", barMode: "daily", horizon: "3M", hitRateThreshold: 0.5, minOccurrences: 8, freqFloorPerYear: 4, valuationFreqFloorPerYear: 2, targetPct: 5, cooldown: 10, firingLookbackBars: 5,
    families: ["technical", "event", "valuation", "fundamental", "pair"], enabledSignalIds: [], pairCohortDim: "subindustry", pairSource: "cohort", maxPairs: 400, minYearsData: 2 });
  // The bar switch: the knobs at the old bars' defaults move, a customized one stays, and monthly has no sub-month horizon.
  assert.deepEqual(UNI_PURE.universalBarModeSettings(D, "weekly"), { ...D, barMode: "weekly", ...B.weekly });
  assert.deepEqual(UNI_PURE.universalBarModeSettings({ ...D, cooldown: 7, horizon: "2W" }, "monthly"), { ...D, barMode: "monthly", ...B.monthly, cooldown: 7, horizon: "1M" });
  assert.equal(UNI_PURE.universalBarModeSettings(D, "daily"), D);
  // Settings built outside the page: the opening settings on the bars asked for, then what was given.
  assert.deepEqual(UNI_PURE.universalSweepSettings({ barMode: "daily" }), D);
  assert.deepEqual(UNI_PURE.universalSweepSettings({ barMode: "weekly", horizon: "1M", hitRatePct: 65, targetPct: 3, minOccurrences: 12.4, minPerYear: 1.5, firingBars: 0, families: ["technical"], signals: ["a", "b"] }),
    { ...D, barMode: "weekly", ...B.weekly, horizon: "1M", hitRateThreshold: 0.65, targetPct: 3, minOccurrences: 12, freqFloorPerYear: 1.5, firingLookbackBars: 1, families: ["technical"], enabledSignalIds: ["a", "b"] });
  // What "Alert me" saves: the library slim, the settings its rows were built with.
  const lib = [{ key: "k", subject: "A", allHorizons: [1], recentSignalDates: ["d"], hitRate: 0.6 }, { key: "j", subject: "A", allHorizons: [2], recentSignalDates: [], hitRate: 0.7 }];
  assert.deepEqual(UNI_PURE.universalScreenSpec(lib, D), { rows: [{ key: "k", subject: "A", allHorizons: [], recentSignalDates: [], hitRate: 0.6 }, { key: "j", subject: "A", allHorizons: [], recentSignalDates: [], hitRate: 0.7 }], settings: D });
  assert.deepEqual([UNI_PURE.universalScreenLabel(2, false), UNI_PURE.universalScreenLabel(1, true), UNI_PURE.universalScreenSummary(lib, { ...D, barMode: undefined }), UNI_PURE.universalScreenSummary(lib.slice(0, 1), { ...D, barMode: "weekly", firingLookbackBars: 2 })],
    ["2 setups", "1 setups (filtered)", "Every night: re-detect 2 qualified setups across 1 subjects on daily bars and report each new firing (within 5 bars).",
      "Every night: re-detect 1 qualified setup across 1 subjects on weekly bars and report each new firing (within 2 bars)."]);
});

test("research_screen, Universal Hit-Rate: the library is the page's own sweep of each name, and the screen lists its setups firing now", async () => {
  const names = ["AAA", "BBB", "T1", "T2", "SOLO"];
  const list = names.map((t) => ({ ticker: t, name: t }));
  const p = SCREENS.find((x) => x.key === "universal")!;
  const slim = <T extends object>(r: T) => ({ ...r, allHorizons: [], recentSignalDates: [] });
  const libraryOf = async (ask: Partial<ScreenAsk>, settings: Record<string, unknown>) => {
    const c: ScreenAsk = { frequency: "daily", period: "", firingFilter: "recent", firingBars: 0, ...ask };
    const s = { ...p.settings.parse(settings), workbook_names: names.filter((t) => t !== "T2") } as Record<string, any>;
    const spec = JSON.parse(JSON.stringify(p.library!.spec(c, s, list)));
    const data = await RESEARCH[p.library!.kind](spec) as { rows: any[]; settings: UNI_PURE.SweepSettings; names: number; signals: number };
    return { c, s, spec, data };
  };

  // The page's opening settings.
  const { c, s, spec, data } = await libraryOf({}, {});
  assert.deepEqual([spec.tickers, spec.priceOnly, spec.settings], [names, ["T2"], UNI_PURE.DEFAULT_SWEEP_SETTINGS]);
  // None picked = the screener's default signals, as the page resolves them.
  assert.deepEqual([data.settings, data.names, data.signals], [{ ...UNI_PURE.DEFAULT_SWEEP_SETTINGS, enabledSignalIds: defaultEnabledSignalIds() }, 5, defaultEnabledSignalIds().length]);
  assert.ok(data.rows.length >= 30, `${data.rows.length} qualified setups`);
  // Each name's rows are what the page's own kernel gives for it: its bundle, evaluated on the resolved settings.
  for (const t of names) {
    const bundle = await UNI_ENGINE.buildSingleBundle(t, Math.round(data.settings.minYearsData * 252), []);
    const own = bundle ? await UNI_ENGINE.evaluateBundle(bundle, data.settings, async () => {}) : [];
    const got = data.rows.filter((r) => r.subject === t);
    // The valuation family reads series the bundle above wasn't given: held on the rest.
    const rest = (rows: any[]) => rows.filter((r) => r.family !== "valuation" && r.family !== "fundamental").map(slim).sort((x, y) => x.key.localeCompare(y.key));
    assert.deepEqual(JSON.parse(JSON.stringify(rest(got))), JSON.parse(JSON.stringify(rest(own))), `${t}: the sweep's rows`);
  }
  // What qualifying means, counted on each row: over the hit rate, enough signals, enough a year, and firing now is a
  // signal within the stretch, on the bar its date says.
  const D = data.settings;
  for (const r of data.rows) {
    const floor = r.family === "valuation" ? D.valuationFreqFloorPerYear : r.family === "fundamental" ? Math.min(D.valuationFreqFloorPerYear, 0.3) : D.freqFloorPerYear;
    assert.ok(r.hitRate > D.hitRateThreshold && r.occurrences >= D.minOccurrences && r.freqPerYear >= floor - 1e-9 && r.horizon === "3M" && r.mode === "single", `${r.key}: qualified`);
    // The page's rule (universalSweep.ts): firing within N bars is a signal on one of the last N, 0 to N - 1 bars ago.
    assert.equal(r.firingNow, r.lastSignalBarsAgo != null && r.lastSignalBarsAgo < D.firingLookbackBars, `${r.key}: firing now`);
    if (r.lastSignalBarsAgo != null) assert.equal(r.lastSignalDate, axis[axis.length - 1 - r.lastSignalBarsAgo], `${r.key}: the bar it last fired on`);
    assert.deepEqual([r.allHorizons, r.recentSignalDates, r.key], [[], [], `${r.subject}|${r.signalId}|${r.presetId}|${r.direction}`]);
  }
  const firing = data.rows.filter((r) => r.firingNow);
  assert.ok(firing.length >= 3 && firing.length < data.rows.length, `${firing.length} of ${data.rows.length} firing now`);

  // The screen on that library: the nightly kind re-detects each setup, and lists the ones firing, each once.
  Object.assign(s, p.library!.join(data));
  const screenSpec = JSON.parse(JSON.stringify(p.spec(c, s, list)));
  assert.deepEqual([screenSpec.rows.length, screenSpec.settings, p.label(s, c, names.length)], [data.rows.length, JSON.parse(JSON.stringify(data.settings)), `${data.rows.length} setups`]);
  const hits = await ADAPTERS[p.kind](screenSpec);
  assert.deepEqual(hits.map((h) => h.key).sort(), firing.map((r) => `${r.key}|${r.lastSignalDate}`).sort(), "the firing setups");
  for (const h of hits) {
    const r = firing.find((x) => `${x.key}|${x.lastSignalDate}` === h.key)!;
    assert.deepEqual([h.subject, h.direction, h.date, h.label.endsWith(` ${r.signalLabel} ${r.paramsLabel} (${r.direction})`), (h.detail ?? "").includes(`${r.occurrences} times · ${r.lastSignalBarsAgo} bars ago`)],
      [r.subject, r.direction === "short" ? -1 : 1, r.lastSignalDate, true, true], h.key);
  }

  // A higher bar keeps a subset; one signal alone reads only that signal, with the same record for it.
  const strict = await libraryOf({}, { hit_rate_pct: 75, min_occurrences: 20 });
  const base = new Map(data.rows.map((r) => [r.key, r]));
  assert.ok(strict.data.rows.length >= 1 && strict.data.rows.length < data.rows.length, `${strict.data.rows.length} at 75% and 20 signals`);
  for (const r of strict.data.rows) { assert.ok(r.hitRate > 0.75 && r.occurrences >= 20, r.key); assert.deepEqual(r, base.get(r.key), `${r.key}: the same record`); }
  assert.deepEqual(strict.data.rows.map((r) => r.key).sort(), data.rows.filter((r) => r.hitRate > 0.75 && r.occurrences >= 20).map((r) => r.key).sort());
  const one = data.rows[0].signalId as string;
  const only = await libraryOf({}, { signals: [one] });
  assert.deepEqual([only.spec.settings.enabledSignalIds, only.data.signals, only.data.rows.map((r) => r.key).sort()], [[one], 1, data.rows.filter((r) => r.signalId === one).map((r) => r.key).sort()]);
  // A family switched off reads none of its signals.
  const fam = await libraryOf({}, { families: ["event"] });
  assert.ok(fam.data.rows.length >= 1 && fam.data.rows.every((r) => r.family === "event"));
  assert.deepEqual(fam.data.rows.map((r) => r.key).sort(), data.rows.filter((r) => r.family === "event").map((r) => r.key).sort());
  // Weekly bars: the page's weekly knobs, rows on weekly bars' own horizons.
  const weekly = await libraryOf({ frequency: "weekly" }, { families: ["technical"] });
  assert.deepEqual([weekly.spec.settings.barMode, weekly.spec.settings.cooldown, weekly.spec.settings.firingLookbackBars, weekly.spec.settings.minOccurrences], ["weekly", 2, 2, 8]);
  assert.ok(weekly.data.rows.length >= 1 && weekly.data.rows.every((r) => r.family === "technical" && r.occurrences >= 8));

  // What the run refuses: an unknown signal (with the list of them), pairs, no names.
  await assert.rejects(libraryOf({}, { signals: ["tech.nope"] }), new RegExp(`not a signal the screener has: tech\\.nope; its signals are ${UNIVERSAL_SIGNAL_CATALOG[0].id.replace(".", "\\.")}`));
  await assert.rejects(RESEARCH[p.library!.kind]({ tickers: ["AAA"], settings: { ...UNI_PURE.DEFAULT_SWEEP_SETTINGS, mode: "pair" } }), /single names: pairs run on the page/);
  await assert.rejects(RESEARCH[p.library!.kind]({ tickers: [], settings: UNI_PURE.DEFAULT_SWEEP_SETTINGS }), /no names to sweep/);
  // The spec keeps a library slim whatever the run answered: the page's own builder.
  const fat = { ...p.settings.parse({}), ...p.library!.join({ rows: [{ key: "k", subject: "AAA", allHorizons: [{ label: "3M" }], recentSignalDates: ["2026-01-02"] }], settings: UNI_PURE.DEFAULT_SWEEP_SETTINGS }) };
  assert.deepEqual(p.spec(c, fat, list), { rows: [{ key: "k", subject: "AAA", allHorizons: [], recentSignalDates: [] }], settings: UNI_PURE.DEFAULT_SWEEP_SETTINGS });
  // A library that can't be screened.
  assert.throws(() => p.library!.join({ rows: [] }), /no setup qualified on these names/);
  assert.throws(() => p.library!.join({ rows: new Array(UNI_PURE.UNIVERSAL_MAX_SETUPS + 1).fill({}) }), /10001 setups qualified, over the 10000 a screen re-detects/);
});

// ─── Evaluate (B3): one configuration's record, signal by signal ──────────────────────────────────────────────
import { EVALUATE } from "../server/mcp/researchEvaluate";
import { RSI_EVAL_DEFAULTS as RSI_EVAL_D } from "@/lib/rsiRegimeDefaults";
import { rsiWarmup as rsiWarmupOf } from "@/lib/rsiRegimeSweep";

/** A record counted again from closes and the bars the signal fired on: each horizon's returns in percent, a hit as
 *  the best close inside the window reaching the target (a short: the worst), and the page's table of them. */
const HZ: [string, number][] = [["1W", 5], ["2W", 10], ["1M", 21], ["3M", 63], ["6M", 126], ["1Y", 252]];
function recountRecord(closes: number[], dates: string[], fired: number[], side: "long" | "short", targetPct: number, minHold: number, barsOf: (days: number) => number = (d) => d) {
  const kept: number[] = [];
  for (const i of fired) if (!(minHold > 0 && kept.length && i < kept[kept.length - 1] + minHold)) kept.push(i);
  const per = kept.map((i) => {
    const returns: Record<string, number | null> = {}, hit: Record<string, boolean> = {}, worst: Record<string, number | null> = {};
    for (const [h, days] of HZ) {
      const steps = barsOf(days), exit = steps > 0 ? closes[i + steps] : NaN;
      if (!(exit > 0)) { returns[h] = null; hit[h] = false; worst[h] = null; continue; }
      returns[h] = (exit / closes[i] - 1) * 100;
      const path = closes.slice(i + 1, i + steps + 1).map((p) => (p / closes[i] - 1) * 100), up = Math.max(...path), down = Math.min(...path);
      hit[h] = (side === "long" ? up : -down) >= targetPct;
      worst[h] = Math.min(0, side === "long" ? down : -up);
    }
    return { date: dates[i], entry: closes[i], returns, hit, worst };
  });
  const horizons = HZ.filter(([, days]) => barsOf(days) > 0).map(([h]) => {
    const rets = per.map((x) => x.returns[h]).filter((v): v is number => v != null), n = rets.length;
    if (!n) return { horizon: h, count: 0, hitRate: 0, winRate: 0, avgReturn: 0, medianReturn: 0, stdReturn: 0, tStat: 0, avgTrough: 0 };
    const mean = rets.reduce((x, y) => x + y, 0) / n, std = n > 1 ? Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1)) : 0;
    const sorted = [...rets].sort((x, y) => x - y), median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const troughs = per.map((x) => x.worst[h]).filter((v): v is number => v != null);
    return { horizon: h, count: n, hitRate: per.filter((x) => x.returns[h] != null && x.hit[h]).length / n, winRate: rets.filter((v) => (side === "long" ? v > 0 : v < 0)).length / n, avgReturn: mean, medianReturn: median,
      stdReturn: std, tStat: n > 1 && std > 0 ? mean / (std / Math.sqrt(n)) : 0, avgTrough: troughs.length ? troughs.reduce((x, y) => x + y, 0) / troughs.length : 0 };
  });
  const threeMonth = per.map((x) => x.returns["3M"]).filter((v): v is number => v != null);
  return { per, horizons, total: threeMonth.length ? threeMonth.reduce((x, y) => x + (side === "long" ? y : -y), 0) : null, totalOver: threeMonth.length };
}
const near = (got: unknown, want: number | null, what: string) => {
  if (want == null) return assert.equal(got, null, what);
  assert.ok(typeof got === "number" && Math.abs(got - want) <= 1e-5 * Math.max(1, Math.abs(want)), `${what}: ${got} against ${want}`);
};
/** A run's row held to a recount, figure for figure. */
function holdRecord(row: Record<string, any>, want: ReturnType<typeof recountRecord>, what: string) {
  assert.deepEqual([row.signals, row.first, row.last, row.totalOver], [want.per.length, want.per[0]?.date ?? null, want.per.at(-1)?.date ?? null, want.totalOver], `${what}: the signals`);
  near(row.total, want.total, `${what}: the running total`);
  assert.deepEqual(row.horizons.map((h: any) => [h.horizon, h.count]), want.horizons.map((h) => [h.horizon, h.count]), `${what}: the horizons`);
  for (const [i, h] of want.horizons.entries()) for (const k of ["hitRate", "winRate", "avgReturn", "medianReturn", "stdReturn", "tStat", "avgTrough"] as const) near(row.horizons[i][k], h[k], `${what}: ${h.horizon} ${k}`);
  assert.deepEqual(row.record.map((x: any) => [x.n, x.date]), want.per.map((x, i) => [i + 1, x.date]), `${what}: each signal's bar`);
  for (const [i, x] of want.per.entries()) {
    near(row.record[i].entry, x.entry, `${what}: signal ${i + 1}'s entry`);
    for (const [h] of HZ) { near(row.record[i].returns[h] ?? null, x.returns[h], `${what}: signal ${i + 1} ${h}`); assert.equal(!!row.record[i].hit[h], x.hit[h], `${what}: signal ${i + 1} ${h} hit`); }
  }
}

test("the RSI Regime page evaluates through the module the connector's run calls", () => {
  const page = fs.readFileSync("client/src/pages/RSIRegimeOptimizer.tsx", "utf8"), mod = fs.readFileSync("client/src/lib/rsiRegimeEvaluate.ts", "utf8");
  assert.match(page, /const out = await rsiEvaluateRun\(\{ runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency,\s+evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(evalToken !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/);
  for (const line of ['useState<"long" | "short">(RSI_EVAL_DEFAULTS.side)', "useState(RSI_EVAL_DEFAULTS.minHold)", "useState(RSI_SCREEN_DEFAULTS.category)", "useState(RSI_SCREEN_DEFAULTS.period)", "useState(RSI_SCREEN_DEFAULTS.os)", "useState(RSI_SCREEN_DEFAULTS.ob)",
    "useState(RSI_REGIME_DEFAULTS.targetReturn)"]) assert.ok(page.includes(line), line);
  // The page keeps no second copy of the handler's work: the RSI and the record are computed in the module alone.
  const handler = page.slice(page.indexOf("const handleEvaluate = useCallback"), page.indexOf("const evalSetupLabel"));
  assert.ok(!/computeRSI|evaluateSignals|fetchTickerOHLCV|getYahooPairsRatio/.test(handler) && mod.includes("const evalRes = evaluateSignals(") && mod.includes("rsiValues = computeRSI(prices, evalRsiPeriod);"));
  assert.deepEqual(RSI_EVAL_D, { side: "long", minHold: 0 });
  const e = EVALUATE.find((x) => x.key === "rsi")!;
  assert.deepEqual([e.kind, e.defaults], ["research-rsi-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }]);
});

test("research_evaluate, RSI Regime: each name's record counted again from its closes, signal by signal", async () => {
  const e = EVALUATE.find((x) => x.key === "rsi")!, sc = SCREENS.find((x) => x.key === "rsi")!;
  const names = ["AAA", "BBB", "T1", "NEW"];
  const run = async (ask: Partial<{ frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }>, settings: Record<string, unknown>) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const data = await RESEARCH[e.kind]({ list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[]; asked: number };
    return { c, s, data };
  };
  // The RSI by its definition (Wilder): the first average is the plain mean of the first `period` changes.
  const rsiOf = (xs: number[], n: number): (number | null)[] => {
    const out: (number | null)[] = xs.map(() => null);
    let up = 0, down = 0;
    for (let i = 1; i <= n; i++) { const ch = xs[i] - xs[i - 1]; up += Math.max(ch, 0) / n; down += Math.max(-ch, 0) / n; }
    out[n] = down === 0 ? 100 : 100 - 100 / (1 + up / down);
    for (let i = n + 1; i < xs.length; i++) { const ch = xs[i] - xs[i - 1]; up = (up * (n - 1) + Math.max(ch, 0)) / n; down = (down * (n - 1) + Math.max(-ch, 0)) / n; out[i] = down === 0 ? 100 : 100 - 100 / (1 + up / down); }
    return out;
  };
  const inRange = (t: string, preset: string) => {
    const start = createDateRangeFromPreset(preset).start, from = start ? axis.findIndex((d) => d >= start) : 0;
    return { closes: series[t].slice(from), dates: axis.slice(from) };
  };
  const crossings = (rsi: (number | null)[], mode: string, os: number, ob: number, from: number) => {
    const out: number[] = [];
    for (let d = from + 1; d < rsi.length; d++) {
      const cur = rsi[d], prev = rsi[d - 1];
      if (cur == null || prev == null) continue;
      if ((mode === "enter_oversold" && cur <= os && prev > os) || (mode === "exit_oversold" && cur > os && prev <= os) || (mode === "enter_overbought" && cur >= ob && prev < ob) || (mode === "exit_overbought" && cur < ob && prev >= ob)) out.push(d);
    }
    return out;
  };
  let signals = 0;
  for (const [ask, settings] of [
    [{}, { signal: "exit_oversold" }], [{ side: "short" as const, targetPct: 3 }, { signal: "enter_overbought", rsi_period: 7, overbought: 75 }], [{ minHold: 15, period: "5y" }, { signal: "enter_oversold", oversold: 35 }],
    [{ period: "all", targetPct: 10 }, { signal: "exit_overbought", rsi_period: 21, overbought: 65 }],
  ] as [Parameters<typeof run>[0], Record<string, any>][]) {
    const { c, s, data } = await run(ask, settings);
    assert.equal(data.asked, 4);
    // NEW's bars are read as the axis's first days (the site's series carry no dates of their own): none in a dated range, and under a year of bars in all of it.
    assert.deepEqual(data.rows.filter((r) => r.none).map((r) => r.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of ["AAA", "BBB", "T1"]) {
      const row = data.rows.find((r) => r.ticker === t), { closes, dates } = inRange(t, c.period);
      const rsi = rsiOf(closes, s.rsi_period), fired = crossings(rsi, s.signal, s.oversold, s.overbought, rsiWarmupOf(s.rsi_period, "daily", "daily"));
      assert.deepEqual([row.bars, row.from, row.to], [closes.length, dates[0], dates.at(-1)], `${t}: the bars read`);
      holdRecord(row, recountRecord(closes, dates, fired, c.side, c.targetPct, c.minHold), `${t} ${JSON.stringify({ ...ask, ...settings })}`);
      signals += row.signals;
    }
  }
  assert.ok(signals >= 150, `${signals} signals counted again`);

  // A zone: the RSI entering it from another. Weekly bars: the last close of each week, horizons in weeks.
  const zone = await run({ frequency: "weekly", targetPct: 5 }, { signal: "oversold" });
  const wk = zone.data.rows.find((r) => r.ticker === "AAA");
  assert.ok(wk.signals >= 3 && wk.bars < series.AAA.length / 4 && wk.horizons.length === 6, `${wk.signals} weekly signals on ${wk.bars} bars`);
  const daily = (await run({}, { signal: "oversold" })).data.rows.find((r) => r.ticker === "AAA");
  assert.ok(daily.signals > wk.signals, "more entries on daily bars than on weekly");
  // Each zone on daily bars, counted again: a signal is the bar the RSI is first in the zone, never each bar it stays there.
  const zoneOf = (v: number, os: number, ob: number) => (v <= os ? "oversold" : v >= ob ? "overbought" : v < (os + ob) / 2 - 5 ? "neutral_low" : v > (os + ob) / 2 + 5 ? "neutral_high" : "neutral");
  let entries = 0, stays = 0;
  for (const z of ["oversold", "neutral_low", "neutral", "neutral_high", "overbought"]) {
    const { c, s, data } = await run({ period: "5y" }, { signal: z, rsi_period: 9, oversold: 32, overbought: 68 });
    for (const t of ["AAA", "BBB", "T1"]) {
      const { closes, dates } = inRange(t, c.period), rsi = rsiOf(closes, s.rsi_period), fired: number[] = [];
      let prev: string | null = null;
      for (let d = rsiWarmupOf(s.rsi_period, "daily", "daily"); d < rsi.length; d++) {
        if (rsi[d] == null) continue;
        const now = zoneOf(rsi[d]!, s.oversold, s.overbought);
        if (prev !== null && now !== prev && now === z) fired.push(d);
        if (prev !== null && now === z) stays++;
        prev = now;
      }
      holdRecord(data.rows.find((r) => r.ticker === t), recountRecord(closes, dates, fired, c.side, c.targetPct, c.minHold), `${t} zone ${z}`);
      entries += fired.length;
    }
  }
  assert.ok(entries >= 100 && stays > entries * 2, `${entries} zone entries counted again, ${stays} bars spent in the zones`);
  // Min hold thins the signals, and never adds one; the target only moves the hits.
  const base = (await run({}, { signal: "exit_oversold" })).data.rows.find((r) => r.ticker === "AAA");
  const held = (await run({ minHold: 40 }, { signal: "exit_oversold" })).data.rows.find((r) => r.ticker === "AAA");
  const easy = (await run({ targetPct: 1 }, { signal: "exit_oversold" })).data.rows.find((r) => r.ticker === "AAA");
  assert.ok(held.signals < base.signals && held.record.every((x: any) => base.record.some((y: any) => y.date === x.date)));
  assert.deepEqual([easy.signals, easy.horizons.map((h: any) => h.avgReturn)], [base.signals, base.horizons.map((h: any) => h.avgReturn)]);
  assert.ok(easy.horizons.every((h: any, i: number) => h.hitRate >= base.horizons[i].hitRate) && easy.horizons.some((h: any, i: number) => h.hitRate > base.horizons[i].hitRate), "an easier target is hit at least as often");
});

// ── research_evaluate, the next four pages: Slow Stochastic, TVA, Oscillators and ROC ──
import { SLOW_STOCH_EVAL_DEFAULTS as SS_EVAL_D } from "@/lib/slowStochDefaults";
import { TVA_EVAL_DEFAULTS as TVA_EVAL_D } from "@/lib/tvaDefaults";
import { OSC_EVAL_DEFAULTS as OSC_EVAL_D, oscFreqKey } from "@/lib/oscillatorsDefaults";
import { ROC_EVAL_DEFAULTS as ROC_EVAL_D } from "@/lib/rocDefaults";

test("the Slow Stochastic, TVA, Oscillators and ROC pages evaluate through the modules the connector's runs call", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const pages = {
    slowstoch: { page: read("client/src/pages/SlowStochOptimizer.tsx"), mod: read("client/src/lib/slowStochEvaluate.ts"), handler: "const handleEvaluate = useCallback", after: "const inputSeriesControls",
      call: /const out = await slowStochEvaluateRun\(\{ mode, pairTickerA, pairTickerB, selectedTicker, filteredTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, freqKey, hourlyRun, runMetric, stochCloseOnly,\s+evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(evalToken !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /computeSlowStoch|kdCrossSignals|evaluateSignals|fetchTickerSeries/, kept: ["const { slowK, slowD } = computeSlowStoch(closes, highs, lows, evalKLength, evalSmoothK, evalSmoothD);", "const evalResult = evaluateSignals(px ?? closes, priceDates, signalIndices, evalSide, targetReturn, minHold, undefined, \"3M\","],
      state: ['useState<"long" | "short">(SLOW_STOCH_EVAL_DEFAULTS.side)', "useState(SLOW_STOCH_DEFAULTS.minHold)", "useState(SLOW_STOCH_DEFAULTS.targetReturn)", "useState(SLOW_STOCH_SCREEN_DEFAULTS.kLength)"] },
    tva: { page: read("client/src/pages/TVAOptimizer.tsx"), mod: read("client/src/lib/tvaEvaluate.ts"), handler: "const handleEvaluate = useCallback", after: "}, [inputSelection, evaluating, runMode",
      call: /const out = await tvaEvaluateRun\(\{ runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, resampleMode,\s+length, smo, mult, threshold, signalType, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \("note" in out\) \{ setEvalNote\(out\.note\); return; \}\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceCtx\(out\.priceContext\);/,
      own: /detectTvaSignals|buildEvalResult|fetchTickerOHLCV|fetchYahooVolumesByDate/, kept: ["const signals = detectTvaSignals(sigPrices, sigVolumes, { length, smo, mult, threshold, signalType });", "const evalRes = (buildEvalResult as any)(prices, dates, signalIdx, side, targetReturn, minHold, null, \"3M\");"],
      state: ['useState<"long" | "short">(TVA_EVAL_DEFAULTS.side)', "useState(TVA_EVAL_DEFAULTS.minHold)", "useState(TVA_DEFAULTS.targetReturn)", "useState(TVA_SCREEN_DEFAULTS.length)"] },
    oscillators: { page: read("client/src/pages/Oscillators.tsx"), mod: read("client/src/lib/oscillatorsEvaluate.ts"), handler: "const runEvaluate = useCallback", after: "const evalLabel = useMemo",
      call: /const out = await oscEvaluateRun\(\{ mode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, dateRange, frequency, ht, hourlyRun, runMetric, closeOnlyRun,\s+subMode, stochSignalMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, ewoFast, ewoSlow, ewoThreshPct, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \("note" in out\) \{ setEvalNote\(out\.note\); return; \}\s+if \(evalToken !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /\bKt\(|\bwo\(|\bFt\(|\bhr\(|fetchTickerData\(/, kept: ["const signals = wo(kArr, dArr, stochOS, stochOB, stochSignalMode, warmup);", "const signals = Ft(ewoVals, thrAbs, warmup);", "const result = hr(outPrices, datesArr, signalIndices, evalSide, targetReturn, minHold, null, \"3M\","],
      state: ["useState<string>(OSC_EVAL_DEFAULTS.side)", "useState(OSCILLATORS_DEFAULTS.minHold)", "useState(OSCILLATORS_DEFAULTS.targetReturn)", "useState(OSC_SCREEN_DEFAULTS.stochK)", "const ht = oscFreqKey(frequency as string);",
        "return oscFetchTickerData(ticker, allDates, { hourlyRun, pairTickerA, pairTickerB, dateRange, runMetric });"] },
    roc: { page: read("client/src/pages/ROCOptimizer.tsx"), mod: read("client/src/lib/rocEvaluate.ts"), handler: "const runEvaluate = useCallback", after: "}, [\n    mode,\n    pairTickerA,",
      call: /const out = await rocEvaluateRun\(\{ mode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, userBaskets, inputSelection, dateRange, frequency, timeframeMode, hourlyRun,\s+signalType, period, slowPeriod, threshold, slopeLookback, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(runToken !== inputRunRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /detectSignals\(|buildBacktestResult\(|fetchTickerPriceData\(|rocWarmup\(/, kept: ["const detected = detectSignals(workingCloses, handler, opts, startIdx);", "const evalResultData = buildBacktestResult(workPx ?? workingCloses, workingDates, signalIndices, evalSide, targetReturn, minHold, undefined, \"3M\","],
      state: ['useState<"long" | "short">(ROC_EVAL_DEFAULTS.side)', "useState(ROC_DEFAULTS.minHold)", "useState(ROC_DEFAULTS.targetReturn)", "useState(ROC_DEFAULTS.period)"] },
  };
  for (const [key, p] of Object.entries(pages)) {
    assert.match(p.page, p.call, `${key}: the page calls the module with its own state`);
    for (const line of p.state) assert.ok(p.page.includes(line), `${key}: ${line}`);
    // The page keeps no second copy of the handler's work: the signals and the record are computed in the module alone.
    const from = p.page.indexOf(p.handler), to = p.page.indexOf(p.after, from);
    assert.ok(from > 0 && to > from, `${key}: the handler is where it was`);
    assert.ok(!p.own.test(p.page.slice(from, to)), `${key}: the handler computes nothing itself`);
    for (const line of p.kept) assert.ok(p.mod.includes(line), `${key}: ${line}`);
  }
  assert.deepEqual([SS_EVAL_D, TVA_EVAL_D, OSC_EVAL_D, ROC_EVAL_D], [{ side: "long" }, { side: "long", minHold: 0 }, { side: "long" }, { side: "long" }]);
  assert.deepEqual(["daily", "weekly", "monthly", "weekly_on_daily", "60m"].map(oscFreqKey), ["daily", "weekly", "monthly", "daily", "daily"]);
  assert.deepEqual(EVALUATE.slice(0, 5).map((e) => [e.key, e.kind, e.defaults]), [
    ["rsi", "research-rsi-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }],
    ["slowstoch", "research-slow-stoch-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 1 }],
    ["tva", "research-tva-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }],
    ["oscillators", "research-oscillators-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }],
    ["roc", "research-roc-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 1 }],
  ]);
});

test("research_evaluate, Slow Stochastic, TVA, Oscillators and ROC: each name's record counted again from its bars, signal by signal", async () => {
  type Ask = Partial<{ frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }>;
  const evalRun = async (key: string, ask: Ask, settings: Record<string, unknown>, names: string[]) => {
    const e = EVALUATE.find((x) => x.key === key)!, sc = SCREENS.find((x) => x.key === key)!;
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const data = await RESEARCH[e.kind]({ list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[]; asked: number };
    return { c, s, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const inRange = (t: string, preset: string) => {
    const start = createDateRangeFromPreset(preset).start, from = start ? axis.findIndex((d) => d >= start) : 0;
    return { closes: series[t].slice(from), dates: axis.slice(from), from };
  };
  const names = ["AAA", "BBB", "T1", "NEW"], full = ["AAA", "BBB", "T1"];
  const heldTo = (r: Awaited<ReturnType<typeof evalRun>>, t: string, fired: number[], what: string) => {
    const { closes, dates } = inRange(t, r.c.period), row = r.row(t);
    assert.deepEqual([row.bars, row.from, row.to], [closes.length, dates[0], dates.at(-1)], `${what} ${t}: the bars read`);
    holdRecord(row, recountRecord(closes, dates, fired, r.c.side, r.c.targetPct, r.c.minHold), `${what} ${t}`);
    return row.signals as number;
  };
  const tally: Record<string, number> = {};

  // ── Slow Stochastic: %K and %D from the engine on the bars in the range (highs and lows as the test site gives
  // them, or the closes alone), the crossings counted here. A signal needs the three lengths and 20 bars before it.
  const stochOn = (t: string, preset: string, k: number, sk: number, sd: number, closeOnly: boolean) => {
    const { closes: c } = inRange(t, preset), h = closeOnly ? c : c.map((v) => v * 1.01), l = closeOnly ? c : c.map((v) => v * 0.99);
    return stochSeries(h, l, c, k, sd, sk);
  };
  const stochFired = (line: { k: (number | null)[]; d: (number | null)[] }, kind: string, os: number, ob: number, side: "long" | "short", start: number) => {
    const out: number[] = [];
    for (let i = Math.max(1, start); i < line.k.length; i++) {
      const [k, kp, d, dp] = [line.k[i], line.k[i - 1], line.d[i], line.d[i - 1]];
      if (k == null || kp == null) continue;
      let dir = 0;
      if (kind === "k_threshold" || kind === "cross_out_of_band") dir = kp <= os && k > os ? 1 : kp >= ob && k < ob ? -1 : 0;
      else if (d == null || dp == null) continue;
      else if (kind === "kd_cross") dir = kp <= dp && k > d ? 1 : kp >= dp && k < d ? -1 : 0;
      else dir = kp <= dp && k > d && k < os && d < os ? 1 : kp >= dp && k < d && k > ob && d > ob ? -1 : 0;
      if (dir === (side === "long" ? 1 : -1)) out.push(i);
    }
    return out;
  };
  for (const [ask, settings] of [
    [{}, { signal: "k_threshold" }], [{ side: "short" as const, targetPct: 3 }, { signal: "kd_cross", k_length: 5, smooth_k: 1, smooth_d: 3 }], [{ minHold: 12, period: "5y" }, { signal: "kd_cross", k_length: 21, smooth_k: 5 }],
    [{ period: "all", targetPct: 8 }, { signal: "kd_cross_in_zone", close_only: true, overbought: 75, oversold: 25 }], [{ side: "short" as const }, { signal: "k_threshold", overbought: 90, oversold: 10 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("slowstoch", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const line = stochOn(t, r.c.period, r.s.k_length, r.s.smooth_k, r.s.smooth_d, r.s.close_only);
      tally.slowstoch = (tally.slowstoch ?? 0) + heldTo(r, t, stochFired(line, r.s.signal, r.s.oversold, r.s.overbought, r.c.side, r.s.k_length + r.s.smooth_k + r.s.smooth_d + 20), `slowstoch ${JSON.stringify([ask, settings])}`);
    }
  }
  // Weekly bars: fewer bars and fewer crossings, horizons in weeks.
  const ssWk = (await evalRun("slowstoch", { frequency: "weekly" }, { signal: "kd_cross" }, ["AAA"])).row("AAA"), ssDay = (await evalRun("slowstoch", {}, { signal: "kd_cross" }, ["AAA"])).row("AAA");
  assert.ok(ssWk.bars < ssDay.bars / 4 && ssWk.signals >= 5 && ssWk.signals < ssDay.signals && ssWk.horizons.length === 6, `${ssWk.signals} weekly crossings on ${ssWk.bars} bars`);

  // ── Oscillators, the Stochastic: the same line and crossings, a signal after the three lengths and 5 bars.
  for (const [ask, settings] of [
    [{}, {}], [{ side: "short" as const, minHold: 10 }, { k_period: 5, smooth_k: 1, smooth_d: 3, oversold: 25, overbought: 75 }], [{ period: "5y", targetPct: 3 }, { stoch_signals: "k_crosses_d_in_zone", k_period: 21 }],
    [{ side: "short" as const, period: "all" }, { close_only: true, k_period: 9 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("oscillators", ask, settings, names);
    for (const t of full) {
      const line = stochOn(t, r.c.period, r.s.k_period, r.s.smooth_k, r.s.smooth_d, r.s.close_only);
      tally.stoch = (tally.stoch ?? 0) + heldTo(r, t, stochFired(line, r.s.stoch_signals, r.s.oversold, r.s.overbought, r.c.side, r.s.k_period + r.s.smooth_k + r.s.smooth_d + 5), `oscillators ${JSON.stringify([ask, settings])}`);
    }
    // Under a year of bars: the page says so in a note, which the run keeps.
    assert.match(r.row("NEW").why, /No usable price data for NEW \(need ≥252 daily bars in the selected range\)/);
    assert.equal(r.row("NEW").none, true);
  }
  // The EWO by its definition: the fast average of the bar's midpoint less the slow one (the midpoint of the test
  // site's high and low is the close), crossing the threshold, a share of the last price, either way.
  const sma = (xs: number[], n: number) => xs.map((_, i) => (i >= n - 1 ? xs.slice(i - n + 1, i + 1).reduce((p, q) => p + q, 0) / n : null));
  for (const [ask, settings] of [
    [{}, { family: "ewo" }], [{ side: "short" as const, targetPct: 8 }, { family: "ewo", ewo_fast: 10, ewo_slow: 50 }], [{ period: "5y", minHold: 20 }, { family: "ewo", ewo_fast: 8, ewo_slow: 21, ewo_threshold_pct: 1 }],
    [{ side: "short" as const }, { family: "ewo", ewo_threshold_pct: 0.5 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("oscillators", ask, settings, full);
    for (const t of full) {
      const { closes: c } = inRange(t, r.c.period), fast = sma(c, r.s.ewo_fast), slow = sma(c, r.s.ewo_slow), thr = (r.s.ewo_threshold_pct / 100) * Math.abs(c.at(-1)!), fired: number[] = [];
      for (let i = Math.max(r.s.ewo_fast, r.s.ewo_slow) + 5; i < c.length; i++) {
        if (fast[i] == null || slow[i] == null || fast[i - 1] == null || slow[i - 1] == null) continue;
        const cur = fast[i]! - slow[i]!, prev = fast[i - 1]! - slow[i - 1]!;
        if (r.c.side === "long" ? prev <= thr && cur > thr : !(prev <= thr && cur > thr) && prev >= -thr && cur < -thr) fired.push(i);
      }
      tally.ewo = (tally.ewo ?? 0) + heldTo(r, t, fired, `ewo ${JSON.stringify([ask, settings])}`);
    }
  }
  const oscWk = (await evalRun("oscillators", { frequency: "weekly" }, {}, ["AAA"])).row("AAA"), oscDay = (await evalRun("oscillators", {}, {}, ["AAA"])).row("AAA");
  assert.ok(oscWk.bars < oscDay.bars / 4 && oscWk.signals >= 3 && oscWk.signals < oscDay.signals, `${oscWk.signals} weekly signals on ${oscWk.bars} bars`);

  // ── ROC, from the closes: the rate of change over n bars in percent, its crossings counted here. A signal needs
  // the period and 126 bars before it.
  const rocFired = (t: string, preset: string, n: number, hit: (prev: number, cur: number) => boolean) => {
    const { closes: c } = inRange(t, preset), roc = c.map((v, i) => (i >= n ? ((v - c[i - n]) / c[i - n]) * 100 : null)), out: number[] = [];
    for (let i = Math.max(1, n + 126); i < c.length; i++) if (roc[i] != null && roc[i - 1] != null && hit(roc[i - 1]!, roc[i]!)) out.push(i);
    return out;
  };
  for (const [ask, settings, hit] of [
    [{}, {}, (p: number, c: number) => p <= 0 && c > 0], [{ side: "short" as const, targetPct: 3 }, { roc_period: 50 }, (p: number, c: number) => p >= 0 && c < 0],
    [{ period: "5y", minHold: 15 }, { signal: "threshold_cross", roc_period: 10, threshold_pct: 2 }, (p: number, c: number) => p <= 2 && c > 2],
    [{ side: "short" as const, period: "all" }, { signal: "threshold_cross", roc_period: 10, threshold_pct: 2 }, (p: number, c: number) => p >= -2 && c < -2],
    // A reversion: coming back up inside the lower level is the long side, falling back inside the upper one the short.
    [{}, { signal: "threshold_reversion", roc_period: 10, threshold_pct: 2 }, (p: number, c: number) => p <= -2 && c > -2], [{ side: "short" as const }, { signal: "threshold_reversion", roc_period: 10, threshold_pct: 2 }, (p: number, c: number) => p >= 2 && c < 2],
  ] as [Ask, Record<string, any>, (p: number, c: number) => boolean][]) {
    const r = await evalRun("roc", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) tally.roc = (tally.roc ?? 0) + heldTo(r, t, rocFired(t, r.c.period, r.s.roc_period, hit), `roc ${JSON.stringify([ask, settings])}`);
  }
  // The other two signal types and weekly bars run, on fewer signals than a zero cross of a short period.
  const rocZero = (await evalRun("roc", {}, { roc_period: 5 }, ["AAA"])).row("AAA");
  for (const [ask, settings] of [[{}, { signal: "fast_slow_cross", roc_period: 10, slow_period: 30 }], [{}, { signal: "slope_curvature", roc_period: 20, slope_lookback: 3 }], [{ frequency: "weekly" }, { roc_period: 5 }], [{ frequency: "monthly", period: "all" }, { roc_period: 3 }]] as [Ask, Record<string, any>][]) {
    const row = (await evalRun("roc", ask, settings, ["AAA"])).row("AAA");
    // Monthly bars have no horizon under a month.
    assert.ok(row.signals >= 2 && row.signals !== rocZero.signals && row.record.length === row.signals && row.horizons.length === (ask.frequency === "monthly" ? 4 : 6), `roc ${JSON.stringify([ask, settings])}: ${row.signals} signals, ${row.horizons.length} horizons`);
    // Weekly and monthly bars are the name's own weeks and months, not its days.
    if (ask.frequency) assert.ok(row.bars < rocZero.bars / (ask.frequency === "monthly" ? 15 : 4), `roc ${ask.frequency}: ${row.bars} bars`);
  }

  // ── TVA, the regime flip: the oscillator's line from the engine on the bars the page loads, its crossings of 0
  // counted here. Up through 0 is the long side.
  const [tEng] = await Promise.all([import("@/lib/tvaEngine")]);
  const tvaBars = async (ticker: string, preset: string) => tEng.loadTvaWork({ ticker, name: ticker }, { runMode: "basket", resampleMode: "daily", frequency: "daily", dateRange: createDateRangeFromPreset(preset), pairTickerA: "", pairTickerB: "", variant: null } as any, { globalDates: [], combinedBasketDef: null });
  for (const [ask, settings] of [[{}, {}], [{ side: "short" as const, targetPct: 3 }, { length: 10, smoothing: 3, multiplier: 7 }], [{ period: "5y", minHold: 10 }, { length: 30 }]] as [Ask, Record<string, any>][]) {
    const r = await evalRun("tva", ask, settings, [...names, "NOVOL"]);
    for (const t of full) {
      const w = await tvaBars(t, r.c.period) as any;
      const os = doorTva(w.workPrices, w.workVolumes, r.s.length, r.s.smoothing, r.s.multiplier).os as number[], fired: number[] = [];
      for (let x = Math.max(r.s.length, r.s.smoothing) + 1; x < os.length; x++) {
        if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
        if (r.c.side === "long" ? os[x - 1] <= 0 && os[x] > 0 : !(os[x - 1] <= 0 && os[x] > 0) && os[x - 1] >= 0 && os[x] < 0) fired.push(x);
      }
      tally.tva = (tally.tva ?? 0) + heldTo(r, t, fired, `tva ${JSON.stringify([ask, settings])}`);
    }
    // No volume, or under a year of bars: the page's own note.
    assert.match(r.row("NOVOL").why, /No daily volume for NOVOL/);
    assert.match(r.row("NEW").why, /NEW: fewer than \d+ daily bars in the selected range/);
  }
  // The pressure crossing its threshold, and weekly bars scored on the daily closes: fewer signals than the flips.
  const tvaFlip = (await evalRun("tva", {}, {}, ["AAA"])).row("AAA");
  const tvaThr = (await evalRun("tva", {}, { signal: "threshold_cross", threshold: 0.5 }, ["AAA"])).row("AAA"), tvaWk = (await evalRun("tva", { frequency: "weekly" }, {}, ["AAA"])).row("AAA");
  assert.ok(tvaThr.signals >= 1 && tvaThr.signals !== tvaFlip.signals && tvaThr.record.length === tvaThr.signals, `${tvaThr.signals} threshold crossings`);
  assert.ok(tvaWk.signals >= 2 && tvaWk.signals < tvaFlip.signals && tvaWk.bars === tvaFlip.bars, `${tvaWk.signals} weekly flips, scored on ${tvaWk.bars} daily bars`);

  assert.ok(tally.slowstoch >= 300 && tally.stoch >= 150 && tally.ewo >= 100 && tally.roc >= 150 && tally.tva >= 60, JSON.stringify(tally));
});

// ── research_evaluate, the next four pages: HARSI, Z-Score, Momentum and Combo ──
import { HARSI_EVAL_DEFAULTS as HARSI_EVAL_D } from "@/lib/harsiDefaults";
import { Z_EVAL_DEFAULTS as Z_EVAL_D } from "@/lib/zscoreDefaults";

test("the HARSI, Z-Score, Momentum and Combo pages evaluate through the modules the connector's runs call", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const pages = {
    harsi: { page: read("client/src/pages/HarsiOptimizer.tsx"), mod: read("client/src/lib/harsiEvaluate.ts"), handler: "const handleEvaluate = useCallback", after: "const evalSetupLabel",
      call: /const out = await harsiEvaluateRun\(\{ runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, resampleMode, hourlyRun, runMetric, candleSmoothing, rsiSmoothed, stochFit, evalSignalKind, evalCandleLen, evalRsiLen, evalStochLen, evalSmoothK, evalSmoothD, evalObThreshold, evalOsThreshold, evalConfirmation, evalCompositeLookback, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(evalToken !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /harsiCompute|detectRsiThresholdSignals|detectHaFlip|evaluateSignals|loadTickerData\(/, kept: ["signals = detectHaFlip(indicators.haClose, indicators.haOpen, evalConfirmation, warmup);", "const warmup = Math.max(evalCandleLen, evalRsiLen, evalStochLen) + 30;", "return loadHarsiTickerData(ticker, freqMode, dates, dr, priceVariantOf(inputSelection));"],
      state: ["useState<string>(HARSI_EVAL_DEFAULTS.side)", "useState(HARSI_DEFAULTS.minHold)", "useState(HARSI_DEFAULTS.targetReturn)", "useState(HARSI_SCREEN_DEFAULTS.candleLength)"] },
    z: { page: read("client/src/pages/ZScoreOptimizer.tsx"), mod: read("client/src/lib/zscoreEvaluate.ts"), handler: "const handleEvaluate = useCallback", after: "const evalLabel = useMemo",
      call: /const out = await zEvaluateRun\(\{ mode, pairTickerA, pairTickerB, selectedTicker, tickers, basketTickers, basketMode, baskets, selectedMetric, dateRange, frequency, freqKey, transform, evalFracDiffD, evalSignalType, evalWindow, evalThreshold, evalSide, targetReturn, evalHold \}\);\s+if \(!out\) return;\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /standardizedSignal|evaluateSignals|getTickerSlim|priceOnlyZSeries/, kept: ["const zScores = standardizedSignal(metricVals, evalWindow, transform, evalFracDiffD);", "if (doBreakout && prevZ >= lo && z < lo) buyIdx.push(i);", "const result = evaluateSignals(priceVals, dates, signalIndices, evalSide, targetReturn, evalHold, undefined, \"3M\","],
      state: ['useState<"long" | "short">(Z_SCREEN_DEFAULTS.side)', "useState(Z_EVAL_DEFAULTS.minHold)", "useState(ZSCORE_DEFAULTS.targetReturn)", "useState(Z_SCREEN_DEFAULTS.window)"] },
    momentum: { page: read("client/src/pages/MomentumOptimizer.tsx"), mod: read("client/src/lib/momentumEvaluate.ts"), handler: "const runEvaluate = useCallback", after: "const setupLabel = useMemo",
      call: /const out = await momEvaluateRun\(\{ runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, freqKey, rollAdj, signalMode, momentumLookback, evalThreshold, evalRevLookback, evalRevMetric, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(token !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/,
      own: /computeMomentumReturn|computePercentileRank|evaluateSignals|fetchSeriesData/, kept: ["const fetchSeriesData = async (", "({ revValues, hasRevisions } = await loadRevisionValues(ticker, evalRevMetric, globalIndices, globalDates, rollAdj));", "const pctile = computePercentileRank(mom, i, window);"],
      state: ['useState<"long" | "short">(MOM_SCREEN_DEFAULTS.side)', "useState(MOMENTUM_DEFAULTS.minHold)", "useState(MOMENTUM_DEFAULTS.targetReturn)", "useState(MOM_SCREEN_DEFAULTS.lookback)", "evalSide, targetReturn, minHold, filteredByUniverse, frequency, freqKey, rollAdj, inputSelection]);"] },
    combo: { page: read("client/src/pages/ComboOptimizer.tsx"), mod: read("client/src/lib/comboEvaluate.ts"), handler: "const handleEvaluate = useCallback", after: "}, [allTriggers, allFilters, evalTriggerKey",
      call: /const out = await comboEvaluateRun\(\{ allTriggers, allFilters, evalTriggerKey, evalFilterKeys, evalDirection, runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, targetReturn, minHold, horizon \}\);\s+if \(!out\) return;\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceCtx\(out\.priceContext\);/,
      own: /detectTriggerSignals|evalFilterCondition|evaluateSignals|loadComboInput/, kept: ["const signalIndices = detectTriggerSignals(trigger, workPrices, indCache);", "if (evalFilterCondition(filt, si, workPrices, indCache) !== true) { pass = false; break; }"],
      state: ['useState<"long" | "short">(COMBO_SCREEN_DEFAULTS.direction)', "useState(COMBO_DEFAULTS.minHold)", "useState(COMBO_DEFAULTS.targetReturn)", 'useState<"1M" | "2M" | "3M" | "6M">(COMBO_DEFAULTS.horizon)'] },
  };
  for (const [key, p] of Object.entries(pages)) {
    assert.match(p.page, p.call, `${key}: the page calls the module with its own state`);
    for (const line of p.state) assert.ok(p.page.includes(line), `${key}: ${line}`);
    const from = p.page.indexOf(p.handler), to = p.page.indexOf(p.after, from);
    assert.ok(from > 0 && to > from, `${key}: the handler is where it was`);
    assert.ok(!p.own.test(p.page.slice(from, to)), `${key}: the handler computes nothing itself`);
    for (const line of p.kept) assert.ok(p.mod.includes(line), `${key}: ${line}`);
  }
  // Momentum's loader sat beside its handler, which alone called it: it went with it.
  assert.ok(!pages.momentum.page.includes("fetchSeriesData"));
  assert.deepEqual([HARSI_EVAL_D, Z_EVAL_D, CD.horizon], [{ side: "long" }, { minHold: 0 }, "3M"]);
  assert.deepEqual(EVALUATE.slice(5, 9).map((e) => [e.key, e.kind, e.defaults]), [
    ["harsi", "research-harsi-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 1 }],
    ["z", "research-zscore-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }],
    ["momentum", "research-momentum-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }],
    ["combo", "research-combo-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 1 }],
  ]);
});

test("research_evaluate, HARSI, Z-Score, Momentum and Combo: each name's record counted again from its bars, signal by signal", async () => {
  type Ask = Partial<{ frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }>;
  const evalRun = async (key: string, ask: Ask, settings: Record<string, unknown>, names: string[]) => {
    const e = EVALUATE.find((x) => x.key === key)!, sc = SCREENS.find((x) => x.key === key)!;
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const data = await RESEARCH[e.kind]({ list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[]; asked: number };
    return { c, s, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const inRange = (t: string, preset: string) => {
    const start = createDateRangeFromPreset(preset).start, from = start ? axis.findIndex((d) => d >= start) : 0;
    return { closes: series[t].slice(from), dates: axis.slice(from), from };
  };
  const names = ["AAA", "BBB", "T1", "NEW"], full = ["AAA", "BBB", "T1"];
  const heldTo = (r: Awaited<ReturnType<typeof evalRun>>, t: string, fired: number[], what: string, bars?: { closes: number[]; dates: string[] }) => {
    const { closes, dates } = bars ?? inRange(t, r.c.period), row = r.row(t);
    assert.deepEqual([row.bars, row.from, row.to], [closes.length, dates[0], dates.at(-1)], `${what} ${t}: the bars read`);
    holdRecord(row, recountRecord(closes, dates, fired, r.c.side, r.c.targetPct, r.c.minHold), `${what} ${t}`);
    return row.signals as number;
  };
  const tally: Record<string, number> = {};

  // ── HARSI, the RSI line coming back through a level: the line from the engine on the bars in the range, its
  // crossings counted here. Back up through the oversold level is the long side. A signal needs the longest of the
  // three lengths and 30 bars before it.
  for (const [ask, settings] of [
    [{}, {}], [{ side: "short" as const, targetPct: 3 }, { rsi_length: 7, overbought: 15, oversold: -15 }], [{ period: "5y", minHold: 10 }, { candle_length: 28, rsi_length: 5, overbought: 30, oversold: -30 }],
    [{ side: "short" as const, period: "all" }, { candle_smoothing: 5 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("harsi", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const { closes: c } = inRange(t, r.c.period);
      const rsi = doorHarsi(c, c.map((v) => v * 1.01), c.map((v) => v * 0.99), { candleLength: r.s.candle_length, candleSmoothing: r.s.candle_smoothing, rsiLength: r.s.rsi_length, rsiSmoothed: HD.rsiSmoothed,
        stochLength: r.s.stoch_length, smoothK: r.s.smooth_k, smoothD: r.s.smooth_d, stochFit: HD.stochFit }).rsi as (number | null)[];
      const fired: number[] = [];
      for (let i = Math.max(r.s.candle_length, r.s.rsi_length, r.s.stoch_length) + 30; i < rsi.length; i++) {
        const cur = rsi[i], prev = rsi[i - 1];
        if (cur == null || prev == null) continue;
        const dir = prev <= r.s.oversold && cur > r.s.oversold ? 1 : prev >= r.s.overbought && cur < r.s.overbought ? -1 : 0;
        if (dir === (r.c.side === "long" ? 1 : -1)) fired.push(i);
      }
      tally.harsi = (tally.harsi ?? 0) + heldTo(r, t, fired, `harsi ${JSON.stringify([ask, settings])}`);
    }
  }
  // The other three signals run; a colour that has to hold longer flips no more often; weekly bars are weeks.
  const hDay = (await evalRun("harsi", {}, {}, ["AAA"])).row("AAA");
  const flip0 = (await evalRun("harsi", {}, { signal: "ha_flip" }, ["AAA"])).row("AAA"), flip3 = (await evalRun("harsi", {}, { signal: "ha_flip", confirmation: 3 }, ["AAA"])).row("AAA");
  assert.ok(flip0.signals >= 20 && flip3.signals >= 5 && flip3.signals <= flip0.signals && flip0.signals !== hDay.signals, `${flip0.signals} flips, ${flip3.signals} held three bars`);
  for (const signal of ["stoch_kd_cross", "composite"]) {
    const row = (await evalRun("harsi", {}, { signal }, ["AAA"])).row("AAA");
    assert.ok(row.signals >= 2 && row.record.length === row.signals && row.signals !== hDay.signals, `harsi ${signal}: ${row.signals} signals`);
  }
  const hWk = (await evalRun("harsi", { frequency: "weekly" }, {}, ["AAA"])).row("AAA");
  assert.ok(hWk.bars < hDay.bars / 4 && hWk.signals >= 2 && hWk.signals < hDay.signals, `${hWk.signals} weekly signals on ${hWk.bars} bars`);
  // On weekly bars a horizon is calendar time (1Y is fifty weeks, not 252 of them): a signal fourteen months old has its year.
  const yearOld = (row: any) => row.record.filter((x: any) => Date.parse(row.to) - Date.parse(x.date) > 430 * 864e5);
  assert.ok(yearOld(hWk).length >= 1 && yearOld(hWk).every((x: any) => x.returns["1Y"] != null) && hWk.horizons.at(-1).count === yearOld(hWk).length, "weekly horizons count weeks");

  // ── Z-Score: the z-score by its definition (the value against the mean and the population σ of the `window`
  // values before it), its crossings of ±level counted here. Going below −level is a long breakout, coming back
  // above it a long reversion; the short side mirrors them at +level. Read on the metric, traded on the price.
  const zOf = (xs: number[], w: number) => xs.map((v, i) => {
    const sl = xs.slice(Math.max(0, i - w), i), n = sl.length;
    if (n < 2) return null;
    const mean = sl.reduce((p, q) => p + q, 0) / n, sd = Math.sqrt(Math.max(0, sl.reduce((p, q) => p + q * q, 0) / n - mean * mean));
    return sd > 0 ? (v - mean) / sd : null;
  });
  const metricOf = (t: string, metric: string) => series[t].map((v, k) => (metric === "close" ? v : metric === "P/FFO LTM" ? 14 + Math.sin(k / 55) * 4 + (v % 7) / 5 : -(0.04 + Math.sin(k / 70) * 0.012 + (v % 5) / 900)));
  for (const [ask, settings] of [
    [{}, {}], [{ side: "short" as const, targetPct: 3 }, { metric: "close", window: 21, level: 1.5 }], [{ period: "5y", minHold: 10 }, { signal: "reversion", window: 126, level: 1 }],
    [{ side: "short" as const, period: "all" }, { signal: "both", level: 1.5 }], [{}, { metric: "close", signal: "reversion", signal_side: "long", window: 252 }],
    // A yield is read upside down (a high yield is cheap, as a low multiple is).
    [{ targetPct: 3 }, { metric: "Dividend Yield", level: 1.5 }], [{ side: "short" as const }, { metric: "Dividend Yield", signal: "both", window: 126, level: 1.5 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("z", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const { from } = inRange(t, r.c.period), z = zOf(metricOf(t, r.s.metric).slice(from), r.s.window), lo = -r.s.level, hi = r.s.level, fired: number[] = [];
      let prev: number | null = null;
      for (let i = 0; i < z.length; i++) {
        const cur = z[i];
        if (cur == null) { prev = null; continue; }
        if (prev != null) {
          const brk = r.s.signal !== "reversion", rev = r.s.signal !== "breakout";
          const hit = r.c.side === "long" ? (brk && prev >= lo && cur < lo) || (rev && prev < lo && cur >= lo) : (brk && prev <= hi && cur > hi) || (rev && prev > hi && cur <= hi);
          if (hit) fired.push(i);
        }
        prev = cur;
      }
      tally.z = (tally.z ?? 0) + heldTo(r, t, fired, `z ${JSON.stringify([ask, settings])}`);
    }
  }
  // Another way of standardizing, and weekly bars: each runs, on other signals than the plain z-score on days.
  const zDay = (await evalRun("z", {}, {}, ["AAA"])).row("AAA");
  for (const [ask, settings] of [[{}, { transform: "robustz" }], [{}, { transform: "fracdiff", frac_diff_d: 0.3 }], [{ frequency: "weekly" }, {}], [{ frequency: "monthly", period: "all" }, { window: 21, level: 1 }]] as [Ask, Record<string, any>][]) {
    const row = (await evalRun("z", ask, settings, ["AAA"])).row("AAA");
    assert.ok(row.signals >= 1 && row.record.length === row.signals && (ask.frequency ? row.bars < zDay.bars / 4 : row.bars === zDay.bars), `z ${JSON.stringify([ask, settings])}: ${row.signals} signals on ${row.bars} bars`);
  }

  // ── Momentum: the return over the lookback crossing its level, counted here from the closes: up through it is the
  // long side, down the short. The percentile is the share of the last year's returns below today's.
  const retOf = (c: number[], L: number) => c.map((v, i) => (i >= L && c[i - L] > 0 ? (v - c[i - L]) / c[i - L] : null));
  const crossed = (vals: (number | null)[], start: number, level: number, side: "long" | "short") => {
    const out: number[] = [];
    let prevAbove: boolean | null = null;
    for (let i = start; i < vals.length; i++) {
      const v = vals[i];
      if (v == null) { prevAbove = null; continue; }
      const above = v >= level;
      if (prevAbove !== null && (side === "long" ? !prevAbove && above : prevAbove && !above)) out.push(i);
      prevAbove = above;
    }
    return out;
  };
  for (const [ask, settings] of [
    [{}, {}], [{ side: "short" as const, targetPct: 3 }, { lookback_days: 21, threshold_pct: 0 }], [{ period: "5y", minHold: 10 }, { lookback_days: 126, threshold_pct: -5 }], [{ side: "short" as const, period: "all" }, { lookback_days: 252, threshold_pct: 10 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("momentum", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const { closes: c } = inRange(t, r.c.period);
      tally.momentum = (tally.momentum ?? 0) + heldTo(r, t, crossed(retOf(c, r.s.lookback_days), r.s.lookback_days, r.s.threshold_pct / 100, r.c.side), `momentum ${JSON.stringify([ask, settings])}`);
    }
  }
  for (const [ask, settings] of [[{}, { mode: "percentile", threshold_pct: 80 }], [{ side: "short" as const }, { mode: "percentile", lookback_days: 21, threshold_pct: 20 }]] as [Ask, Record<string, any>][]) {
    const r = await evalRun("momentum", ask, settings, full);
    for (const t of full) {
      const { closes: c } = inRange(t, r.c.period), mom = retOf(c, r.s.lookback_days);
      const pct = mom.map((cur, i) => {
        const win = mom.slice(Math.max(0, i - 251), i + 1).filter((v): v is number => v != null);
        return cur == null || win.length < 10 ? null : win.filter((v) => v < cur).length / win.length;
      });
      tally.percentile = (tally.percentile ?? 0) + heldTo(r, t, crossed(pct, r.s.lookback_days + 252, r.s.threshold_pct / 100, r.c.side), `momentum ${JSON.stringify([ask, settings])}`);
    }
  }
  // An estimate's revision, and weekly bars.
  const mDay = (await evalRun("momentum", {}, {}, ["AAA"])).row("AAA");
  const mRev = (await evalRun("momentum", {}, { mode: "revision", rev_metric: "FFO FY2", threshold_pct: 0 }, ["AAA"])).row("AAA"), mWk = (await evalRun("momentum", { frequency: "weekly" }, {}, ["AAA"])).row("AAA");
  assert.ok(mRev.signals >= 3 && mRev.signals !== mDay.signals && mRev.bars === mDay.bars, `${mRev.signals} revision crossings`);
  // The revision by its definition: the estimate's change over the lookback as a share of where it stood, crossing its level.
  const ffo = (t: string) => series[t].map((v, k) => 5 + Math.sin(k / 45) * 0.8 + (v % 3) / 40);
  for (const [ask, settings] of [[{}, { mode: "revision", threshold_pct: 0 }], [{ side: "short" as const, period: "5y", minHold: 10 }, { mode: "revision", rev_lookback_days: 21, threshold_pct: 2 }]] as [Ask, Record<string, any>][]) {
    const r = await evalRun("momentum", ask, settings, full);
    for (const t of full) {
      const { from } = inRange(t, r.c.period), x = ffo(t).slice(from), L = r.s.rev_lookback_days;
      const rev = x.map((v, i) => (i >= L && Math.abs(x[i - L]) >= 1e-9 ? (v - x[i - L]) / Math.abs(x[i - L]) : null));
      tally.revision = (tally.revision ?? 0) + heldTo(r, t, crossed(rev, L, r.s.threshold_pct / 100, r.c.side), `momentum ${JSON.stringify([ask, settings])}`);
    }
  }
  assert.ok(mWk.bars < mDay.bars / 4 && mWk.signals >= 1, `${mWk.signals} weekly crossings on ${mWk.bars} bars`);
  assert.equal((await evalRun("momentum", {}, { mode: "revision", rev_metric: "No Such Estimate" }, ["AAA"])).row("AAA").none, true, "a name without the estimate has no record");

  // ── Combo: a trigger with its filters. The signals are the ones the page's Screen finds for the configuration
  // (lib/comboEngine evalComboScreenTicker, the nightly screen's own pass), and the record is counted from them.
  const cEng = await import("@/lib/comboEngine"), cSw = await import("@/lib/comboSweep");
  const trig = cSw.buildTriggers(), filt = cSw.buildFilters();
  const buy = trig.find((x) => x.direction === "buy")!, sell = trig.find((x) => x.direction === "sell")!, other = trig.filter((x) => x.direction === "buy")[3];
  for (const [ask, settings] of [
    [{}, { trigger: buy.label }], [{ targetPct: 3 }, { trigger: sell.label }], [{ period: "5y", minHold: 10 }, { trigger: other.label, filters: [filt[0].label] }],
    [{ period: "all" }, { trigger: buy.label, filters: [filt[1].label, filt[4].label], signal_side: "short" }], [{ frequency: "weekly" }, { trigger: buy.label }],
  ] as [Ask, Record<string, any>][]) {
    const e = EVALUATE.find((x) => x.key === "combo")!, sc = SCREENS.find((x) => x.key === "combo")!;
    const s = sc.settings.parse(settings), side = sc.asked(s).signal_side as "long" | "short";
    const r = await evalRun("combo", { ...ask, side }, settings, names);
    assert.equal(side, settings.signal_side ?? (trig.find((x) => x.label === settings.trigger)!.direction === "buy" ? "long" : "short"), "a trigger's own side unless one is given");
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const own = (await cEng.evalComboScreenTicker(t, axis, { triggerKey: s.trigger, filterKeys: s.filters, direction: side }, { inputSelection: defaultInputSelection, dateRange: createDateRangeFromPreset(r.c.period), frequency: r.c.frequency }))!;
      if (r.c.frequency === "daily") assert.deepEqual([own.prices.length, own.dates[0]], [inRange(t, r.c.period).closes.length, inRange(t, r.c.period).dates[0]], "the Screen's bars are the range's");
      // Weekly horizons count weeks: a horizon's trading days over five, rounded (1W is one bar, 1M four, 1Y fifty).
      const want = r.c.frequency === "weekly"
        ? recountRecord(own.prices, own.dates, own.signalIndices, side, r.c.targetPct, r.c.minHold, (d) => Math.round(d / 5))
        : recountRecord(own.prices, own.dates, own.signalIndices, side, r.c.targetPct, r.c.minHold);
      holdRecord(r.row(t), want, `combo ${JSON.stringify([ask, settings])} ${t}`);
      tally.combo = (tally.combo ?? 0) + r.row(t).signals;
    }
    void e;
  }
  // A filter only ever takes signals away.
  const bare = (await evalRun("combo", {}, { trigger: buy.label }, ["AAA"])).row("AAA"), filtered = (await evalRun("combo", {}, { trigger: buy.label, filters: [filt[0].label, filt[2].label] }, ["AAA"])).row("AAA");
  assert.ok(filtered.signals <= bare.signals && filtered.record.every((x: any) => bare.record.some((y: any) => y.date === x.date)), `${filtered.signals} of ${bare.signals} pass the filters`);

  assert.ok(tally.harsi >= 150 && tally.z >= 150 && tally.momentum >= 100 && tally.percentile >= 30 && tally.revision >= 30 && tally.combo >= 100, JSON.stringify(tally));
});

// ── research_evaluate, MA Cross and Dual MA ──
import { MA_CROSS_EVAL_DEFAULTS as MA_EVAL_D } from "@/lib/maCrossDefaults";

test("the MA Cross and Dual MA pages evaluate through the modules the connector's runs call", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const ma = read("client/src/pages/MACrossoverOptimizer.tsx"), maMod = read("client/src/lib/maCrossEvaluate.ts"), dm = read("client/src/pages/DualMAOptimizer.tsx"), dmMod = read("client/src/lib/dualMaEvaluate.ts");
  assert.match(ma, /const out = await maCrossEvaluateRun\(\{ mode, pairTickerA, pairTickerB, selectedTicker, tickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, returnBasis, peerLevel, signalType, maType, evalSlowMaType, evalFastPeriod, evalSlowPeriod, evalMidPeriod, evalWithPrice, legA, legB, signalFamily, slopeLookback, indicatorSource, indicatorSourcePeriod, framaFC, framaSC, t3Vf, almaOffset, almaSigma, evalSide, targetReturn, minHold \}\);\s+if \(!out\) return;\s+if \(runToken !== inputRunRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalPriceContext\(out\.priceContext\);/);
  assert.match(dm, /const out = await dualMaEvaluateRun\(\{ mode, evalTicker, selectedTicker, filteredTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency,\s+biasMAType, biasLen, triggerMAType, triggerLen, slopeMethod, slopeLookback, slopeMinPct, allowShort \}\);\s+if \(!out\) return;\s+if \(token !== runTokenRef\.current\) return;[^\n]*\s+setEvalResult\(out\.result\);\s+setEvalRanKey\(startKey\);\s+setEvalEntries\(out\.entries\);\s+\} catch \{\} finally \{/);
  for (const line of ['useState<"long" | "short">(MA_CROSS_EVAL_DEFAULTS.side)', "useState(MA_CROSS_EVAL_DEFAULTS.fastPeriod)", "useState(MA_CROSS_EVAL_DEFAULTS.slowPeriod)", "useState(MA_CROSS_EVAL_DEFAULTS.midPeriod)", "useState(MA_CROSS_EVAL_DEFAULTS.withPrice)",
    "useState(MA_CROSS_EVAL_DEFAULTS.slowMaType)", "useState(MA_CROSS_DEFAULTS.minHold)", "useState(MA_CROSS_DEFAULTS.targetReturn)"]) assert.ok(ma.includes(line), line);
  // Neither page keeps a second copy of its handler's work.
  const maHandler = ma.slice(ma.indexOf("const runEvaluate = useCallback"), ma.indexOf("const setupLabel = useMemo")), dmHandler = dm.slice(dm.indexOf("const handleEvaluate = useCallback"), dm.indexOf('// ── "Screen this config"'));
  assert.ok(maHandler.length > 300 && !/computeMA\(|tripleStateAt|buildBacktestResult\(|fetchTickerPriceData\(|detectSlopeCurvatureSignals/.test(maHandler));
  assert.ok(dmHandler.length > 300 && !/runBacktest\(|loadSignalSeries\(|fetchTickerOHLCV|resampleDualMaSeries/.test(dmHandler));
  for (const line of ["const result = buildBacktestResult(", "const st = tripleStateAt(signalType, evalWithPrice, workClose[i], A[i], B[i], C[i]);", "const start = evalSlowPeriod + 5;"]) assert.ok(maMod.includes(line), line);
  for (const line of ["const result = runBacktest(prices, {", "}, barsPerYearFor(frequency), tradePrices);", "return { result, dates: evalDates, entries: {"]) assert.ok(dmMod.includes(line), line);
  assert.deepEqual(MA_EVAL_D, { side: "long", fastPeriod: 50, slowPeriod: 200, midPeriod: 100, withPrice: false, slowMaType: "SMA" });
  const e = Object.fromEntries(EVALUATE.map((x) => [x.key, x]));
  assert.deepEqual([e.macross.kind, e.macross.defaults, Object.keys(e.macross.screenOnly ?? {}), e.macross.trades], ["research-ma-cross-evaluate", { frequency: "daily", datePreset: "10y", side: "long", targetPct: 5, minHold: 0 }, ["cross"], undefined]);
  assert.deepEqual([e.dualma.kind, e.dualma.defaults.frequency, typeof e.dualma.trades, e.dualma.screenOnly], ["research-dual-ma-evaluate", "daily", "string", undefined]);
  assert.deepEqual(EVALUATE.slice(9, 11).map((x) => x.key), ["macross", "dualma"]);
});

test("research_evaluate, MA Cross and Dual MA: the crossings counted again from the closes, and each trade held to its bars", async () => {
  type Ask = Partial<{ frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }>;
  const evalRun = async (key: string, ask: Ask, settings: Record<string, unknown>, names: string[]) => {
    const e = EVALUATE.find((x) => x.key === key)!, sc = SCREENS.find((x) => x.key === key)!;
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const spec = e.trades ? { list: names.map((ticker) => ({ ticker, name: ticker })), settings: e.settings(c, s) } : { list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) };
    const data = await RESEARCH[e.kind](spec) as { rows: any[]; asked: number };
    return { c, s, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const inRange = (t: string, preset: string) => {
    const start = createDateRangeFromPreset(preset).start, from = start ? axis.findIndex((d) => d >= start) : 0;
    return { closes: series[t].slice(from), dates: axis.slice(from) };
  };
  const names = ["AAA", "BBB", "T1", "NEW"], full = ["AAA", "BBB", "T1"];
  const sma = (xs: number[], n: number) => xs.map((_, i) => (i >= n - 1 ? xs.slice(i - n + 1, i + 1).reduce((p, q) => p + q, 0) / n : null));
  /** The bars where `above` turns to the side asked for, from `start` on. */
  const turns = (above: (boolean | null)[], start: number, side: "long" | "short") => {
    const out: number[] = [];
    let prev: boolean | null = null;
    for (let i = start; i < above.length; i++) {
      const cur = above[i];
      if (cur == null) continue;
      if (prev !== null && cur !== prev && (side === "long" ? cur : !cur)) out.push(i);
      prev = cur;
    }
    return out;
  };
  let crossings = 0;
  // A fast average against a slow one, both written out here: the fast above the slow is the long side. A signal
  // needs the slow length and 5 bars before it.
  for (const [ask, settings] of [
    [{}, {}], [{ side: "short" as const, targetPct: 3 }, { fast: 10, slow: 50 }], [{ period: "5y", minHold: 20 }, { fast: 20, slow: 100 }], [{ period: "all", side: "short" as const }, { fast: 20, slow: 50 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("macross", ask, settings, names);
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"], JSON.stringify(settings));
    for (const t of full) {
      const { closes: c, dates } = inRange(t, r.c.period), fast = sma(c, r.s.fast), slow = sma(c, r.s.slow), row = r.row(t);
      const fired = turns(c.map((_, i) => (fast[i] == null || slow[i] == null ? null : fast[i]! > slow[i]!)), r.s.slow + 5, r.c.side);
      assert.deepEqual([row.bars, row.from, row.to], [c.length, dates[0], dates.at(-1)], `macross ${t}: the bars read`);
      holdRecord(row, recountRecord(c, dates, fired, r.c.side, r.c.targetPct, r.c.minHold), `macross ${JSON.stringify([ask, settings])} ${t}`);
      crossings += row.signals;
    }
  }
  // The price against one average.
  for (const [ask, settings] of [[{}, { signal: "price_cross" }], [{ side: "short" as const, minHold: 5 }, { signal: "price_cross", length: 20 }], [{ period: "5y" }, { signal: "price_cross", length: 100 }]] as [Ask, Record<string, any>][]) {
    const r = await evalRun("macross", ask, settings, full);
    for (const t of full) {
      const { closes: c, dates } = inRange(t, r.c.period), ma = sma(c, r.s.length);
      const fired = turns(c.map((v, i) => (ma[i] == null ? null : v > ma[i]!)), r.s.length + 5, r.c.side);
      holdRecord(r.row(t), recountRecord(c, dates, fired, r.c.side, r.c.targetPct, r.c.minHold), `macross ${JSON.stringify([ask, settings])} ${t}`);
      crossings += r.row(t).signals;
    }
  }
  assert.ok(crossings >= 250, `${crossings} crossings counted again`);
  // Another type of average, two types, and weekly bars: other signals than the plain one on days; weekly horizons count weeks.
  const maDay = (await evalRun("macross", {}, { fast: 20, slow: 50 }, ["AAA"])).row("AAA");
  for (const settings of [{ fast: 20, slow: 50, ma_type: "EMA" }, { fast: 20, slow: 50, ma_type: "EMA", slow_type: "SMA" }, { fast: 20, slow: 50, ma_type: "HMA" }] as Record<string, any>[]) {
    const row = (await evalRun("macross", {}, settings, ["AAA"])).row("AAA");
    assert.ok(row.signals >= 5 && row.bars === maDay.bars && JSON.stringify(row.record.map((x: any) => x.date)) !== JSON.stringify(maDay.record.map((x: any) => x.date)), `macross ${JSON.stringify(settings)}: ${row.signals} signals`);
  }
  // Two types: the fast average of one (the page's own line for it), the slow of the other, written out here.
  {
    const maSw = await import("@/lib/maSweep");
    const r = await evalRun("macross", { period: "5y" }, { fast: 20, slow: 50, ma_type: "EMA", slow_type: "SMA" }, full);
    for (const t of full) {
      const { closes: c, dates } = inRange(t, "5y"), fast = maSw.computeMA(c, 20, "EMA", {}), slow = sma(c, 50);
      holdRecord(r.row(t), recountRecord(c, dates, turns(c.map((_, i) => (fast[i] == null || slow[i] == null ? null : fast[i]! > slow[i]!)), 55, "long"), "long", 5, 0), `macross EMA 20 over SMA 50 ${t}`);
    }
  }
  const maWk = (await evalRun("macross", { frequency: "weekly" }, { fast: 10, slow: 50 }, ["AAA"])).row("AAA");
  const yearOld = (row: any) => row.record.filter((x: any) => Date.parse(row.to) - Date.parse(x.date) > 430 * 864e5);
  assert.ok(maWk.bars < maDay.bars / 4 && maWk.signals >= 2 && yearOld(maWk).length >= 1 && yearOld(maWk).every((x: any) => x.returns["1Y"] != null), `${maWk.signals} weekly crossings on ${maWk.bars} bars`);

  // ── Dual MA: a backtest. Its trades are the page's own backtest of the configuration on the name's closes since
  // 2000 (lib/dualMaSweep runBacktest, which the Screen's pass runs too), and each is held to its bars here: the
  // prices on its dates, its return from them, one position at a time, and the statistics counted from the trades.
  const dSw = await import("@/lib/dualMaSweep"), dEng = await import("@/lib/dualMaEngine"), ois = await import("@/lib/optimizerInputSeries");
  let trades = 0, shorts = 0;
  for (const [ask, settings] of [
    [{}, {}], [{}, { bias_type: "SMA", bias_length: 100, trigger_type: "EMA", trigger_length: 10, allow_short: false }], [{}, { slope: "diff_pct", slope_lookback: 10, slope_min_pct: 0.5, bias_length: 30, trigger_length: 5 }],
    [{ frequency: "weekly" }, { bias_length: 30, trigger_length: 10 }],
  ] as [Ask, Record<string, any>][]) {
    const r = await evalRun("dualma", ask, settings, names);
    const params = { biasMAType: r.s.bias_type, biasLen: r.s.bias_length, triggerMAType: r.s.trigger_type, triggerLen: r.s.trigger_length, slopeMethod: r.s.slope, slopeLookback: r.s.slope_lookback, slopeMinPct: r.s.slope_min_pct / 100, allowShort: r.s.allow_short };
    for (const t of full) {
      const row = r.row(t), what = `dualma ${JSON.stringify([ask, settings])} ${t}`;
      // The page's Screen reads the same series and runs the same backtest: its statistics are the run's.
      const own = (await dEng.loadDualMaSeries(t, { inputSelection: defaultInputSelection, dateRange: (ois as any).createDateRange(), frequency: r.c.frequency } as any))!;
      const screen = dEng.dualMaScreenRow(own, params as any, dSw.barsPerYearFor(r.c.frequency as any));
      assert.deepEqual([row.bars, row.from, row.to, row.stats.nTrades, row.trades.length], [own.prices.length, own.dates[0], own.dates.at(-1), screen.stats.nTrades, screen.stats.nTrades], `${what}: the Screen's bars and trades`);
      for (const k of ["hitRate", "meanRet", "totalReturn", "sharpe", "maxDD", "timeInMarket", "buyHoldReturn"] as const) near(row.stats[k], Number.isFinite(screen.stats[k]) ? screen.stats[k] : null, `${what}: ${k}`);
      if (r.c.frequency === "daily") assert.deepEqual([row.bars, row.from], [series[t].length, axis[0]], `${what}: every bar the site holds`);
      // Each trade on its bars.
      const at = new Map(own.dates.map((d, i) => [d, i] as const));
      let lastExit = -1;
      for (const x of row.trades) {
        const i = at.get(x.entry)!, j = at.get(x.exit)!;
        assert.ok(i != null && j != null && j >= i && i >= lastExit && x.bars === j - i, `${what}: trade ${x.n} on its bars, after the one before`);
        near(x.entryPrice, own.prices[i], `${what}: trade ${x.n} entry`); near(x.exitPrice, own.prices[j], `${what}: trade ${x.n} exit`);
        near(x.ret, x.side === "long" ? (own.prices[j] - own.prices[i]) / own.prices[i] : (own.prices[i] - own.prices[j]) / own.prices[i], `${what}: trade ${x.n} return`);
        lastExit = j;
      }
      // The statistics, from the trades.
      const rets = row.trades.map((x: any) => x.ret as number), wins = rets.filter((v: number) => v > 0);
      assert.equal(row.stats.nWins, wins.length, `${what}: wins`);
      if (rets.length) { near(row.stats.hitRate, wins.length / rets.length, `${what}: win rate`); near(row.stats.meanRet, rets.reduce((p: number, q: number) => p + q, 0) / rets.length, `${what}: average trade`); near(row.stats.totalReturn, rets.reduce((p: number, q: number) => p * (1 + q), 1) - 1, `${what}: total return`); }
      near(row.stats.buyHoldReturn, own.prices.at(-1)! / own.prices[0] - 1, `${what}: buy and hold`);
      if (!r.s.allow_short) assert.ok(row.trades.every((x: any) => x.side === "long"), `${what}: no shorts`);
      trades += row.trades.length; shorts += row.trades.filter((x: any) => x.side === "short").length;
    }
    assert.deepEqual(r.data.rows.filter((x) => x.none).map((x) => x.ticker), ask.frequency === "weekly" ? ["NEW"] : [], `${JSON.stringify(settings)}: 120 bars are enough for days, not for weeks`);
  }
  assert.ok(trades >= 150 && shorts >= 30, `${trades} trades held to their bars, ${shorts} of them short`);
  // The entries are the bias turning with the price crossing the trigger average: a longer bias trades less.
  const quick = (await evalRun("dualma", {}, { bias_length: 20, trigger_length: 5 }, ["AAA"])).row("AAA"), slow = (await evalRun("dualma", {}, { bias_length: 200, trigger_length: 50 }, ["AAA"])).row("AAA");
  assert.ok(quick.trades.length > slow.trades.length && slow.trades.length >= 3, `${quick.trades.length} trades on 20/5, ${slow.trades.length} on 200/50`);
});

// ── MA Slope's Evaluate: the Deep Dive's panel for one configuration ──
import { SLOPE_SIDES, slopeConditioners, slopeEventLog, slopeHorizonRows, slopeStudyOf } from "@/lib/maSlopeEvaluate";

test("the MA Slope page's panel reads its pieces from the module the connector's run calls", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const page = read("client/src/pages/MaSlope.tsx"), mod = read("client/src/lib/maSlopeEvaluate.ts");
  for (const line of ["return slopeStudyOf(deepSelected, ddSide);", "(selectedStudy ? slopeEventLog(selectedStudy) : [])",
    "() => slopeConditioners(deepDataRef.current, deepSelected, ddSide, primaryH, settings.holdoutPct),", "{slopeHorizonRows(study).map(({ stats: s, base, edge, t }) => {", "<td className=\"text-right pr-3\">{fmtT(t)}</td>"]) assert.ok(page.includes(line), line);
  // The page keeps no second copy of what the module does.
  assert.ok(!/analyzeConditioners|study\.baseline\.find|tStatOf|\.events\]\.reverse\(\)|case "curvUp": return/.test(page));
  for (const line of ["const edge = s.count > 0 && base && Number.isFinite(base.mean) ? s.mean - base.mean : NaN;", "return { stats: s, base, edge, t: tStatOf(s) };", "[...study.events].reverse()",
    "if (side !== \"up\" && side !== \"down\") return null;", "return analyzeConditioners(data, e.params, side, primaryH, holdoutPct / 100);", "case \"curvDown\": return e.curvDownStudy;"]) assert.ok(mod.includes(line), line);
  assert.deepEqual(SLOPE_SIDES, ["up", "down", "curvUp", "curvDown"]);
  const e = EVALUATE.find((x) => x.key === "maslope")!;
  assert.deepEqual([e.kind, e.defaults.frequency, typeof e.study, e.trades, Object.keys(e.screenOnly ?? {})], ["research-ma-slope-evaluate", MSD.freq, "string", undefined, ["fresh_bars"]]);
  assert.equal(EVALUATE.findIndex((x) => x.key === "maslope"), 11);
  // The run is the deep dive on a grid of the one configuration, on the price.
  const sc = SCREENS.find((x) => x.key === "maslope")!;
  assert.deepEqual(e.settings({ frequency: "daily", period: "", side: "long", targetPct: 0, minHold: 0 }, sc.settings.parse({})),
    { freq: "daily", metric: "close", primaryH: defaultPrimaryHorizon("daily"), settings: { ddTypes: [MA_SLOPE_SCAN_DEFAULTS.fixedType], ddPeriods: [MA_SLOPE_SCAN_DEFAULTS.fixedPeriod], det: { ...SDET }, minEvents: MSD.minEvents, holdoutPct: MSD.holdoutPct } });
  assert.deepEqual(e.settings({ frequency: "monthly", period: "", side: "long", targetPct: 0, minHold: 0 }, sc.settings.parse({ ma_type: "HMA", length: 9, horizon: "1y", holdout_pct: 0, min_events: 4, threshold_k: 0, curvature: false })),
    { freq: "monthly", metric: "close", primaryH: 12, settings: { ddTypes: ["HMA"], ddPeriods: [9], det: { ...SDET, thresholdK: 0, detectCurvature: false }, minEvents: 4, holdoutPct: 0 } });
});

test("research_evaluate, MA Slope: each side's table counted again from its turns and the closes, and a conditioner split by hand", async () => {
  const e = EVALUATE.find((x) => x.key === "maslope")!, sc = SCREENS.find((x) => x.key === "maslope")!;
  const run = async (frequency: string, settings: Record<string, unknown>, names: string[]) => {
    const spec = { list: names.map((ticker) => ({ ticker, name: ticker })), ...e.settings({ frequency, period: "", side: "long", targetPct: 0, minHold: 0 }, sc.settings.parse(settings)) };
    const data = await RESEARCH[e.kind](spec) as { rows: any[]; asked: number };
    return { spec, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(xs.reduce((p, q) => p + (q - m) * (q - m), 0) / (xs.length - 1)); };
  const med = (xs: number[]) => { const s = [...xs].sort((p, q) => p - q), k = (s.length - 1) / 2; return (s[Math.floor(k)] + s[Math.ceil(k)]) / 2; };
  const close = (x: number | null, y: number, what: string) => assert.ok(x != null && Math.abs(x - y) <= 6e-6 * Math.abs(y) + 1e-12, `${what}: ${x} against ${y}`);

  const out = await run("daily", { ma_type: "EMA", length: 10 }, ["AAA", "BBB", "GONE"]);
  assert.deepEqual([out.data.asked, out.data.rows.map((r) => [r.ticker, !!r.none, r.why ?? null])], [3, [["AAA", false, null], ["BBB", false, null], ["GONE", true, "no price data"]]]);
  let turnsCounted = 0, splits = 0;
  for (const t of ["AAA", "BBB"]) {
    const a = out.row(t), got = await loadSlopeSeriesFor(t, "daily", undefined, "close");
    assert.ok(got.ok);
    const data = (got as any).data, closes: number[] = data.closes, dates: string[] = data.dailyDates, n = closes.length;
    // The summary is the configuration as the deep dive evaluates it: the same call the sweep makes.
    const one = evalConfig(data, { ...SDET, maType: "EMA", period: 10 }, 21, MSD.minEvents, MSD.holdoutPct / 100);
    assert.deepEqual([a.label, a.maType, a.period, a.horizon, a.bars, a.from, a.to], ["EMA 10", "EMA", 10, "1M", n, dates[0], dates.at(-1)]);
    assert.deepEqual([a.side, a.edge, a.tStat, a.score, a.rankN, a.rankWindow, a.nUp, a.nDown, a.holdout.trainN, a.holdout.hoN, a.last.date],
      [one.side, +one.edge.toPrecision(6), +one.tStat.toPrecision(6), Number.isFinite(one.score) ? +one.score.toPrecision(6) : null, one.rankN, "train", one.nUp, one.nDown, one.holdout!.trainN, one.holdout!.hoN, one.lastEvent!.dailyDate]);
    // Four sides, curvature being on by default; each the panel's own pieces.
    assert.deepEqual(a.studies.map((s: any) => s.side), ["up", "down", "curvUp", "curvDown"]);
    assert.deepEqual([a.studies[0].events, a.studies[1].events], [a.nUp, a.nDown]);
    for (const st of a.studies) {
      const study = slopeStudyOf(one, st.side)!;
      // The side's own study on the configuration, read off it by name: no side shows another's turns.
      const own = { up: one.upStudy, down: one.downStudy, curvUp: one.curvUpStudy!, curvDown: one.curvDownStudy! }[st.side as "up"];
      assert.deepEqual(st.log.map((x: any) => x.date), own.events.map((x) => x.date).reverse(), `${t} ${st.side}: its own turns, newest first`);
      assert.deepEqual(st.log.map((x: any) => x.date), slopeEventLog(study).map((x) => x.date));
      assert.deepEqual(st.horizons.map((h: any) => [h.horizon, h.count]), slopeHorizonRows(study).map((r, k) => [SLOPE_H.daily[k].label, r.stats.count]));
      // Newest first, every turn once, each on a bar of the name.
      assert.ok(st.log.length === Math.min(st.events, 500) && st.events < 500 && st.log.every((x: any, k: number) => k === 0 || x.date < st.log[k - 1].date) && st.log.every((x: any) => dates.includes(x.date)));
      // Counted again: a turn's return to a horizon is the close that many bars on against the close at the turn, in
      // percent; a turn too near the end has none. The table is over the turns that have one.
      const at = st.log.map((x: any) => dates.indexOf(x.date));
      for (const { label, bars } of SLOPE_H.daily) {
        const fwd = at.map((i: number) => (i + bars < n ? (closes[i + bars] / closes[i] - 1) * 100 : null));
        st.log.forEach((x: any, k: number) => (fwd[k] == null ? assert.equal(x.fwd[label], null, `${t} ${st.side} ${x.date} ${label}`) : close(x.fwd[label], fwd[k]!, `${t} ${st.side} ${x.date} ${label}`)));
        const have = fwd.filter((v: number | null): v is number => v != null), h = st.horizons.find((z: any) => z.horizon === label);
        assert.equal(h.count, have.length);
        if (!have.length) continue;
        // Every bar's return over the same horizon, on the bars that have every horizon ahead of them.
        const every: number[] = [];
        for (let i = 0; i + 126 < n; i++) every.push((closes[i + bars] / closes[i] - 1) * 100);
        close(h.mean, mean(have), `${t} ${st.side} ${label} mean`); close(h.median, med(have), `${t} ${st.side} ${label} median`);
        close(h.pUp, have.filter((v) => v > 0).length / have.length, `${t} ${st.side} ${label} share up`);
        close(h.base, mean(every), `${t} ${st.side} ${label} every bar`); close(h.edge, mean(have) - mean(every), `${t} ${st.side} ${label} edge`);
        if (have.length >= 2) close(h.t, mean(have) / (sd(have) / Math.sqrt(have.length)), `${t} ${st.side} ${label} t`);
        assert.ok(h.p25 <= h.median && h.median <= h.p75);
        turnsCounted += have.length;
      }
      assert.ok(st.log.every((x: any) => typeof x.slope === "number" && (st.side === "up" ? x.slope > 0 : st.side === "down" ? x.slope < 0 : true)), `${st.side}: the slope at a turn has the turn's sign`);
    }
    // The conditioners: the slope's two sides, each the module's own answer, strongest first.
    assert.deepEqual(a.conditioners.map((c: any) => c.side), ["up", "down"]);
    const sma200 = closes.map((_, i) => (i >= 199 ? mean(closes.slice(i - 199, i + 1)) : null));
    const splitAt = Math.floor(n * (1 - MSD.holdoutPct / 100));
    for (const cd of a.conditioners) {
      const direct = slopeConditioners(data, one, cd.side, 21, MSD.holdoutPct)!;
      assert.deepEqual([cd.nTrain, cd.nHoldout, cd.rows.map((r: any) => r.id)], [direct.nTrain, direct.nHoldout, direct.rows.map((r) => r.id)]);
      assert.equal(cd.rows.length, 9);
      const st = a.studies.find((s: any) => s.side === cd.side);
      // Counted again from the side's turns: a turn is in the earlier part when it and its horizon end before the
      // holdout begins, in the holdout when it falls there, and a return is read the trade's way.
      const evs = st.log.map((x: any) => dates.indexOf(x.date)).filter((i: number) => i + 21 < n).map((i: number) => ({ i, fav: ((closes[i + 21] / closes[i] - 1) * 100) * (cd.side === "up" ? 1 : -1) }));
      const train = evs.filter((x: any) => x.i < splitAt && x.i + 21 < splitAt), hold = evs.filter((x: any) => x.i >= splitAt);
      assert.deepEqual([cd.nTrain, cd.nHoldout], [train.length, hold.length], `${t} ${cd.side}: the turns before the holdout and in it`);
      // One conditioner by hand: the price above its 200-bar average at the turn.
      const row = cd.rows.find((r: any) => r.id === "px-above-long");
      // A turn before the average has a reading is in neither split.
      const read = train.filter((x: any) => sma200[x.i] != null), on = read.filter((x: any) => closes[x.i] > sma200[x.i]!), off = read.filter((x: any) => !(closes[x.i] > sma200[x.i]!));
      assert.deepEqual([row.on.n, row.off.n], [on.length, off.length], `${t} ${cd.side}: turns above and below the long average`);
      for (const [got, want] of [[row.on, on], [row.off, off]] as [any, any[]][]) if (want.length) {
        close(got.mean, mean(want.map((x) => x.fav)), `${t} ${cd.side} split mean`); close(got.hit, want.filter((x) => x.fav > 0).length / want.length, `${t} ${cd.side} split right`);
      }
      if (on.length >= 5 && off.length >= 5) {
        close(row.upliftMean, mean(on.map((x: any) => x.fav)) - mean(off.map((x: any) => x.fav)), `${t} ${cd.side} uplift`);
        close(row.upliftHit, (on.filter((x: any) => x.fav > 0).length / on.length - off.filter((x: any) => x.fav > 0).length / off.length) * 100, `${t} ${cd.side} uplift in right share`);
        splits++;
      } else assert.equal(row.upliftMean, null, "a split too thin has no uplift");
      for (const r of cd.rows) {
        assert.ok(r.on.n + r.off.n <= cd.nTrain && [true, false, null].includes(r.confirmed));
        if (r.upliftMean != null && r.oosUplift != null) assert.equal(r.confirmed, Math.sign(r.oosUplift) === Math.sign(r.upliftMean) && r.upliftMean !== 0);
        else assert.equal(r.confirmed, null);
      }
      const strength = cd.rows.map((r: any) => (r.upliftMean == null ? -1 : Math.abs(r.upliftMean)));
      assert.ok(strength.every((v: number, k: number) => k === 0 || v <= strength[k - 1] + 1e-9), "strongest first, the unmeasured last");
    }
  }
  assert.ok(turnsCounted > 1500 && splits >= 2, `${turnsCounted} returns counted again, ${splits} conditioner splits`);

  // What was asked changes the run.
  const base = out.row("AAA");
  const slow = (await run("daily", { ma_type: "SMA", length: 50 }, ["AAA"])).row("AAA");
  assert.ok(slow.label === "SMA 50" && slow.nUp + slow.nDown < base.nUp + base.nDown, "a longer average turns less often");
  // Too few turns on the side read: said, with no score, and its tables still given.
  const few = (await run("daily", { ma_type: "SMA", length: 50, min_events: 100 }, ["AAA"])).row("AAA");
  assert.deepEqual([few.insufficient, few.score, few.studies.length, few.studies[0].events], [true, null, 4, slow.nUp]);
  const noCurv = (await run("daily", { ma_type: "EMA", length: 10, curvature: false }, ["AAA"])).row("AAA");
  assert.deepEqual([noCurv.studies.map((s: any) => s.side), noCurv.nUp, noCurv.nDown], [["up", "down"], base.nUp, base.nDown], "curvature off: the slope's two sides, the same turns");
  const whole = (await run("daily", { ma_type: "EMA", length: 10, holdout_pct: 0 }, ["AAA"])).row("AAA");
  assert.deepEqual([whole.rankWindow, whole.holdout, whole.conditioners.map((c: any) => c.nHoldout)], ["full", null, [0, 0]]);
  assert.ok(whole.conditioners[0].nTrain > base.conditioners[0].nTrain && whole.conditioners[0].rows.every((r: any) => r.oosUplift === null && r.confirmed === null), "no holdout: every turn in the split, nothing to confirm on");
  const h3 = (await run("daily", { ma_type: "EMA", length: 10, horizon: "3M" }, ["AAA"])).row("AAA");
  assert.ok(h3.horizon === "3M" && h3.edge !== base.edge && h3.conditioners[0].nTrain < base.conditioners[0].nTrain, "a longer horizon: fewer turns reach it before the holdout");
  assert.deepEqual(h3.studies[0].horizons, base.studies[0].horizons, "the sides' tables are every horizon either way");
  const raw = (await run("daily", { ma_type: "EMA", length: 10, threshold_k: 0 }, ["AAA"])).row("AAA");
  assert.ok(raw.nUp + raw.nDown > base.nUp + base.nDown, "no dead zone: a bare change of sign is a turn");
  // A side with more than 500 turns: the newest 500 are sent, and the count and the table are of them all.
  const busy = (await run("daily", { ma_type: "SMA", length: 2, slope_lookback: 1, threshold_k: 0, min_bars_between: 0 }, ["AAA"])).row("AAA");
  const most = [...busy.studies].sort((p: any, q: any) => q.events - p.events)[0];
  {
    const d = ((await loadSlopeSeriesFor("AAA", "daily", undefined, "close")) as any).data;
    const whole = slopeStudyOf(evalConfig(d, { ...SDET, slopeLookback: 1, thresholdK: 0, minBarsBetween: 0, maType: "SMA", period: 2 }, 21, MSD.minEvents, MSD.holdoutPct / 100), most.side)!.events.map((x) => x.date);
    assert.deepEqual(most.log.map((x: any) => x.date), whole.reverse().slice(0, 500), "the newest 500, not the oldest");
  }
  assert.ok(most.events > 500 && most.log.length === 500 && most.horizons[0].count > 500 && most.log.every((x: any, k: number) => k === 0 || x.date < most.log[k - 1].date), `${busy.studies.map((x: any) => x.events)} turns a side`);
  // Weekly and monthly bars: the horizons are those bars' own.
  const wk = (await run("weekly", { ma_type: "EMA", length: 10 }, ["AAA"])).row("AAA");
  assert.deepEqual([wk.horizon, wk.studies[0].horizons.map((h: any) => h.horizon), Object.keys(wk.studies[0].log[0].fwd)], ["1M", SLOPE_H.weekly.map((h) => h.label), SLOPE_H.weekly.map((h) => h.label)]);
  assert.ok(wk.bars > 660 && wk.bars < 690);
  const mo = (await run("monthly", { ma_type: "EMA", length: 5, min_events: 3 }, ["AAA"])).row("AAA");
  assert.deepEqual([mo.horizon, mo.studies[0].horizons.map((h: any) => h.horizon)], ["1M", SLOPE_H.monthly.map((h) => h.label)]);
  // A name with too few bars is the loader's own reason or a configuration with no ranking, never a made-up table.
  const young = (await run("daily", { ma_type: "EMA", length: 10 }, ["NEW"])).row("NEW");
  assert.ok(young.none ? typeof young.why === "string" || young.why === undefined : young.insufficient === true, JSON.stringify(young).slice(0, 200));
});

test("research_evaluate, Universal Hit-Rate: the page's table whole, each setup with every horizon and its latest signals", async () => {
  const names = ["AAA", "BBB", "T1", "T2", "SOLO"], list = names.map((t) => ({ ticker: t, name: t }));
  const e = EVALUATE.find((x) => x.key === "universal")!, sc = SCREENS.find((x) => x.key === "universal")!;
  assert.deepEqual([e.kind, sc.library!.kind, typeof e.table, e.trades, e.study, e.screenOnly, e.defaults.frequency], ["research-universal-sweep", "research-universal-sweep", "string", undefined, undefined, undefined, "daily"]);
  assert.deepEqual(EVALUATE.map((x) => x.key).slice(11, 13), ["maslope", "universal"]);
  const run = async (frequency: string, settings: Record<string, unknown>, full: boolean) => {
    const c: ScreenAsk = { frequency, period: "", firingFilter: "recent", firingBars: 0 };
    const s = { ...sc.settings.parse(settings), workbook_names: names.filter((t) => t !== "T2") } as Record<string, any>;
    const spec = JSON.parse(JSON.stringify({ ...sc.library!.spec(c, s, list), ...(full ? { full: true } : {}) }));
    return await RESEARCH[sc.library!.kind](spec) as { rows: any[]; settings: UNI_PURE.SweepSettings };
  };
  const whole = await run("daily", {}, true), slim = await run("daily", {}, false);
  // The same setups as the Screen's library, each with what the library drops.
  const byKey = (rows: any[]) => [...rows].sort((x, y) => x.key.localeCompare(y.key));
  assert.deepEqual(byKey(whole.rows).map((r) => r.key), byKey(slim.rows).map((r) => r.key));
  assert.deepEqual(JSON.parse(JSON.stringify(byKey(whole.rows).map((r) => ({ ...r, allHorizons: [], recentSignalDates: [] })))), JSON.parse(JSON.stringify(byKey(slim.rows))));
  assert.ok(whole.rows.length >= 30);
  // Each name's rows are the page's own kernel's, whole.
  for (const t of names) {
    const bundle = await UNI_ENGINE.buildSingleBundle(t, Math.round(whole.settings.minYearsData * 252), []);
    const own = bundle ? await UNI_ENGINE.evaluateBundle(bundle, whole.settings, async () => {}) : [];
    const rest = (rows: any[]) => rows.filter((r) => r.family !== "valuation" && r.family !== "fundamental").sort((x, y) => x.key.localeCompare(y.key));
    assert.deepEqual(JSON.parse(JSON.stringify(rest(whole.rows.filter((r) => r.subject === t)))), JSON.parse(JSON.stringify(rest(own))), `${t}: the sweep's rows, whole`);
  }
  let withDates = 0;
  for (const r of whole.rows) {
    // Every horizon of the bars, the one the setup qualified at among them with the row's own numbers.
    assert.deepEqual(r.allHorizons.map((h: any) => h.horizon), HZ.map(([l]) => l), r.key);
    const at = r.allHorizons.find((h: any) => h.horizon === r.horizon);
    assert.deepEqual([at.hitRate, at.winRate, at.avgReturn, at.medianReturn, at.tStat], [r.hitRate, r.winRate, r.avgReturn, r.medianReturn, r.tStat], `${r.key}: its horizon's row`);
    // A longer horizon has no more finished signals than a shorter one, and none has more than there were.
    assert.ok(r.allHorizons.every((h: any, k: number) => h.count <= r.occurrences && (k === 0 || h.count <= r.allHorizons[k - 1].count)), `${r.key}: signals a horizon`);
    // The latest counted signals: at most 20, each a bar of the name, oldest first. The last signal is the condition's
    // newest firing, counted or inside another's cooldown, so it is never older than the newest counted one.
    assert.ok(r.recentSignalDates.length === Math.min(20, r.occurrences) && r.recentSignalDates.every((d: string, k: number) => axis.includes(d) && (k === 0 || d > r.recentSignalDates[k - 1])), r.key);
    if (r.recentSignalDates.length) { assert.ok(r.recentSignalDates.at(-1) <= r.lastSignalDate, `${r.key}: the newest counted is no newer than the last signal`); withDates++; }
  }
  assert.equal(withDates, whole.rows.length, "every setup carries its latest counted signals");
  assert.ok(whole.rows.some((r) => r.recentSignalDates.at(-1) < r.lastSignalDate) && whole.rows.some((r) => r.recentSignalDates.at(-1) === r.lastSignalDate), "some last signals fell inside a cooldown, some were counted");
  // Weekly bars: the weekly bars' own horizons.
  const wk = await run("weekly", { families: ["technical"] }, true);
  assert.ok(wk.rows.length >= 1 && wk.rows.every((r) => r.allHorizons.length === 6 && r.allHorizons.some((h: any) => h.horizon === r.horizon)));
});

// ── The Reversion Scanner's Signal Analyzer and Fibonacci's ladder: a name's own view ──
test("the Reversion Scanner and Fibonacci pages read their name views' pieces from the libraries the connector's runs call", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const sc = read("client/src/pages/Scanner.tsx"), fb = read("client/src/pages/FibScreener.tsx");
  assert.ok(sc.includes("const activeBucketIdx = scannerActiveBucket(buckets, curVal);") && !/buckets\.findIndex\(b => curVal != null/.test(sc));
  assert.ok(fb.includes("{fibLadder(row).map(({ level: l, nearest }) => (") && fb.includes('className={nearest ? "font-bold" : ""}') && !/\[\.\.\.row\.levels\]\.sort\(\(a, b\) => b\.price - a\.price\)\.map/.test(fb));
  assert.ok(read("client/src/lib/scannerSingle.ts").includes("return buckets.findIndex(b => curVal != null && curVal >= b.low && curVal < b.high);"));
  assert.ok(read("client/src/lib/fibScreenEngine.ts").includes("return [...row.levels].sort((a, b) => b.price - a.price).map((l) => ({ level: l, nearest: Math.abs(l.distancePct) === row.absDist }));"));
  const e = Object.fromEntries(EVALUATE.map((x) => [x.key, x]));
  assert.deepEqual([e.scanner.kind, typeof e.scanner.detail?.why, Object.keys(e.scanner.screenOnly ?? {}), e.scanner.defaults.frequency, e.scanner.defaults.datePreset],
    ["research-scanner-evaluate", "string", ["mode", "min_n", "pair_min_samples", "pair_min_worked_pct", "pair_min_move_pct", "pair_top"], "daily", ""]);
  assert.deepEqual([e.fib.kind, typeof e.fib.detail?.why, Object.keys(e.fib.screenOnly ?? {}), e.fib.defaults.frequency, e.fib.defaults.datePreset], ["research-fib-evaluate", "string", ["within_pct", "min_touches", "only_recent_bounces"], "daily", "5y"]);
  assert.deepEqual(EVALUATE.map((x) => x.key).slice(13, 15), ["scanner", "fib"]);
});

test("research_evaluate, the Reversion Scanner: a name's buckets counted again from its closes", async () => {
  const eng = await import("@/lib/scannerEngine"), single = await import("@/lib/scannerSingle");
  const e = EVALUATE.find((x) => x.key === "scanner")!, sc = SCREENS.find((x) => x.key === "scanner")!;
  const run = async (frequency: string, names: string[]) => {
    const metas = names.map((ticker) => ({ ticker, name: ticker })), c = { frequency, period: "", side: "long" as const, targetPct: 0, minHold: 0 };
    const spec = e.detail!.spec({ c, s: sc.settings.parse({}), metas, screenAsk: { frequency, period: "", firingFilter: "recent", firingBars: 0 }, sc });
    assert.deepEqual(spec, { list: metas, bars: frequency });
    const data = await RESEARCH[e.kind](spec) as { rows: any[]; asked: number };
    return { data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const close = (x: number | null, y: number, what: string) => assert.ok(x != null && Math.abs(x - y) <= 6e-6 * Math.abs(y) + 1e-12, `${what}: ${x} against ${y}`);
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const out = await run("daily", ["AAA", "BBB", "NEW", "GONE"]);
  // A name with under 250 bars, or none, has no analysis: said, not made up.
  assert.deepEqual([out.data.asked, out.data.rows.map((r) => [r.ticker, !!r.none])], [4, [["AAA", false], ["BBB", false], ["NEW", true], ["GONE", true]]]);
  let counted = 0;
  for (const t of ["AAA", "BBB"]) {
    const a = out.row(t), prices = (await eng.loadScannerPrices(t))!, direct = eng.analyzeTicker(prices, t, undefined, "daily")!;
    const v = prices.map((p) => p.value), n = v.length;
    assert.deepEqual([a.n, a.from, a.to, a.price, a.over, a.halfLife], [n, prices[0].time, prices.at(-1)!.time, +v.at(-1)!.toPrecision(6), "20d", direct.halfLifeDays == null ? null : +direct.halfLifeDays.toPrecision(6)]);
    assert.deepEqual(a.signals.map((s: any) => s.signal), ["price_z", "dist_200ma", "rsi14", "pct"]);
    for (const s of a.signals) {
      const mine = direct.buckets[s.signal as "pct"], value = direct.currentSignals.find((x) => x.signal === s.signal)!.value;
      assert.deepEqual([s.buckets.map((b: any) => [b.label, b.n]), s.active, s.label], [mine.map((b) => [b.label, b.n]), mine.findIndex((b) => value != null && value >= b.low && value < b.high), eng.signalLabel(s.signal)]);
      // Every day with a reading is in one bucket and no more.
      assert.ok(s.active >= 0 && s.buckets.reduce((k: number, b: any) => k + b.n, 0) <= n && s.buckets.every((b: any) => b.fwd.map((f: any) => f.h).join() === "5d,10d,20d,60d"), `${t} ${s.signal}`);
    }
    // One reading by hand: the distance from the 200-day average, bucket by bucket.
    const dist = v.map((x, i) => (i >= 199 ? (x - mean(v.slice(i - 199, i + 1))) / mean(v.slice(i - 199, i + 1)) * 100 : null));
    const got = a.signals.find((s: any) => s.signal === "dist_200ma");
    close(got.value, dist.at(-1)!, `${t} distance now`);
    single.DIST200_BINS.forEach(([lo, hi, label], k) => {
      const days = dist.map((d, i) => (d != null && d >= lo && d < hi ? i : -1)).filter((i) => i >= 0), b = got.buckets[k];
      assert.deepEqual([b.label, b.n], [label, days.length], `${t} ${label}: its days`);
      // A bucket above the average reverts by falling, one below by rising; a day with no change counts for neither.
      const above = (lo === -Infinity ? hi - 5 : hi === Infinity ? lo + 5 : (lo + hi) / 2) > 0;
      for (const [slot, h] of [["5d", 5], ["10d", 10], ["20d", 20], ["60d", 60]] as [string, number][]) {
        const rets = days.filter((i) => i + h < n).map((i) => (v[i + h] - v[i]) / v[i] * 100), f = b.fwd.find((x: any) => x.h === slot);
        if (!rets.length) { assert.deepEqual([f.avg, f.hit], [null, null], `${t} ${label} ${slot}: no day old enough`); continue; }
        const moved = rets.filter((r) => r !== 0);
        close(f.avg, mean(rets), `${t} ${label} ${slot} average`);
        close(f.hit, moved.filter((r) => (above ? r < 0 : r > 0)).length / moved.length * 100, `${t} ${label} ${slot} reverted`);
        counted += rets.length;
      }
      // Quality: the 20-day average's size, the reverted share over a coin toss, more days counting for more; none under 20 days.
      const f20 = b.fwd.find((x: any) => x.h === "20d");
      // (From the answer's own six-figure numbers, so to five figures.)
      if (b.n >= 20 && f20.avg != null && f20.hit != null) { const q = Math.abs(f20.avg) * (f20.hit - 50) * Math.log10(b.n + 1) / 100; assert.ok(Math.abs(b.quality - q) <= 1e-4 * Math.abs(q) + 1e-9, `${t} ${label} quality: ${b.quality} against ${q}`); } else assert.equal(b.quality, 0);
      // The prices a bucket maps to today: the average's level moved by the bucket's edges.
      const ma = mean(v.slice(n - 200));
      close(b.priceLow, ma * (1 + (lo === -Infinity ? -50 : lo) / 100), `${t} ${label} low price`); close(b.priceHigh, ma * (1 + (hi === Infinity ? 60 : hi) / 100), `${t} ${label} high price`);
    });
    // The best reading now is the analyzer's own pick, with its own words.
    if (direct.bestNow) assert.deepEqual([a.best.signal, a.best.bucket, a.best.direction, a.best.n, a.best.rationale, a.best.expectedMove], [direct.bestNow.signal, direct.bestNow.bucket.label, direct.bestNow.direction, direct.bestNow.bucket.n, direct.bestNow.rationale, +direct.bestNow.expectedMove20dPct.toPrecision(6)]);
    else assert.equal(a.best, null);
  }
  assert.ok(counted > 20_000, `${counted} returns counted again`);
  // Weekly bars: completed weeks, the weekly windows and the weekly horizons.
  const wk = (await run("weekly", ["AAA"])).row("AAA"), w = eng.analyzeTicker((await eng.loadScannerPrices("AAA"))!, "AAA", undefined, "weekly")!;
  assert.deepEqual([wk.n, wk.over, wk.signals[0].buckets[0].fwd.map((f: any) => f.h), wk.signals.map((s: any) => s.buckets.map((b: any) => b.n))], [w.n, "4w", ["1w", "2w", "4w", "12w"], eng.SIGNAL_TYPES_LIST.map((s) => w.buckets[s].map((b) => b.n))]);
  assert.ok(wk.n > 660 && wk.n < 690);
});

test("research_evaluate, Fibonacci: a name's ladder is the page's own, every level, with the nearest of the kind asked for", async () => {
  const fibEng = await import("@/lib/fibScreenEngine"), dp = await import("@/lib/datePresets");
  const e = EVALUATE.find((x) => x.key === "fib")!, sc = SCREENS.find((x) => x.key === "fib")!;
  const run = async (ask: { frequency?: string; period?: string }, settings: Record<string, unknown>, names: string[]) => {
    const metas = names.map((ticker) => ({ ticker, name: ticker })), frequency = ask.frequency ?? e.defaults.frequency, period = ask.period ?? e.defaults.datePreset;
    const spec = JSON.parse(JSON.stringify(e.detail!.spec({ c: { frequency, period, side: "long", targetPct: 0, minHold: 0 }, s: sc.settings.parse(settings), metas, screenAsk: { frequency, period, firingFilter: "recent", firingBars: 0 }, sc })));
    const data = await RESEARCH[e.kind](spec) as { rows: any[]; asked: number };
    return { spec, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const close = (x: number | null, y: number, what: string) => assert.ok(x != null && Math.abs(x - y) <= 6e-6 * Math.abs(y) + 1e-12, `${what}: ${x} against ${y}`);
  const names = ["AAA", "BBB", "T1", "GONE"];
  let levels = 0, touched = 0;
  for (const [ask, settings] of [[{}, {}], [{ period: "2y" }, { levels: "retracement", lookback_bars: 120 }], [{ frequency: "weekly", period: "10y" }, { levels: "extension", tolerance_pct: 1.5 }], [{ frequency: "monthly", period: "10y" }, { lookback_bars: 36, bounce_pct: 4 }]] as [any, any][]) {
    const { spec, data, row } = await run(ask, settings, names);
    // The page's own spec for these names: the swing's settings as the engine reads them (percents as fractions).
    assert.deepEqual([spec.targets.map((t: any) => t.key), spec.freq, spec.datePreset, spec.fibCfg.lookbackBars, spec.filters.levelKind], [names, ask.frequency ?? "daily", ask.period ?? "5y", settings.lookback_bars ?? 252, settings.levels ?? "all"]);
    assert.equal(data.asked, 4);
    const gone = row("GONE");
    assert.ok(gone.none && typeof gone.why === "string" && gone.why.length > 3, "a name with no prices carries the page's own reason");
    for (const t of ["AAA", "BBB", "T1"]) {
      const a = row(t), r = await fibEng.fibScanItem({ key: t, ticker: t, name: t }, { dateRange: dp.getDateRangeFromPreset(spec.datePreset), freq: spec.freq, fibCfg: spec.fibCfg, metric: null }, { globalDates: [] }) as { row: any };
      assert.ok(!a.none && r.row, `${t} ${JSON.stringify([ask, settings])}`);
      // Every level of the page's row, none filtered out, the highest price first.
      assert.equal(a.levels.length, r.row.levels.length);
      assert.ok(a.levels.every((l: any, k: number) => k === 0 || l.price <= a.levels[k - 1].price), "highest price first");
      assert.deepEqual(a.levels.map((l: any) => [l.ratio, l.kind, l.touchCount, l.lastTouchDate, l.recentBounce]).sort(), r.row.levels.map((l: any) => [l.ratio, l.kind, l.touchCount, l.lastTouchDate, l.recentBounce]).sort());
      // Each level's own record, field for field: the shares, the average bounce and the score.
      const six = (v: number) => +v.toPrecision(6), byLevel = (ls: any[]) => [...ls].sort((x, y) => x.ratio - y.ratio || String(x.kind).localeCompare(y.kind));
      assert.deepEqual(byLevel(a.levels).map((l: any) => [l.bounceReverseRate, l.holdRate, l.avgBounceMagnitudePct, l.compositeScore, l.recentBounceDate]),
        byLevel(r.row.levels).map((l: any) => [six(l.bounceReverseRate), six(l.holdRate), six(l.avgBounceMagnitudePct), six(l.compositeScore), l.recentBounceDate]), `${t}: each level's record`);
      assert.deepEqual([a.price, a.swingDirection, a.swingHighDate, a.swingLowDate], [+r.row.currentPrice.toPrecision(6), r.row.swingDirection, r.row.swingHighDate, r.row.swingLowDate]);
      // The swing by hand: the highest high and the lowest low of the window's last bars, and which came last.
      assert.ok(a.swingHigh > a.swingLow && a.price > 0 && (a.swingDirection === "up") === (a.swingHighDate > a.swingLowDate), `${t}: an up swing ends at its high`);
      for (const l of a.levels) {
        // How far the price is from a level, by hand; shares are shares; a level never touched has no record.
        // (From the answer's own six-figure prices, so to their precision.)
        { const d = (a.price - l.price) / l.price * 100; assert.ok(Math.abs(l.distancePct - d) <= 2e-4 + 1e-4 * Math.abs(d), `${t} ${l.ratio} ${l.kind}: price against level: ${l.distancePct} against ${d}`); }
        assert.ok(l.bounceReverseRate >= 0 && l.bounceReverseRate <= 1 && l.holdRate >= 0 && l.holdRate <= 1 && l.touchCount >= 0);
        if (l.touchCount === 0) assert.deepEqual([l.bounceReverseRate, l.holdRate, l.lastTouchDate, l.recentBounce], [0, 0, null, false]);
        else touched++;
        // Inside the swing a retracement, beyond it an extension.
        assert.equal(l.kind, l.price <= a.swingHigh * (1 + 1e-9) && l.price >= a.swingLow * (1 - 1e-9) ? "retracement" : "extension", `${t} ${l.ratio}: ${l.kind} at ${l.price} against ${a.swingLow}–${a.swingHigh}`);
        levels++;
      }
      // One nearest: the level of the kind asked for that the price is closest to, however far.
      const pool = a.levels.filter((l: any) => (settings.levels ?? "all") === "all" || l.kind === settings.levels), nearest = a.levels.filter((l: any) => l.nearest);
      const least = Math.min(...pool.map((l: any) => Math.abs(l.distancePct)));
      assert.ok(nearest.length >= 1 && nearest.every((l: any) => Math.abs(l.distancePct) === least), `${t}: the nearest ${settings.levels ?? "level"}`);
    }
  }
  assert.ok(levels > 100 && touched > 20, `${levels} levels, ${touched} of them touched`);
  // The shares differ on some touched level, so one read for the other would show.
  const seen = (await run({}, {}, ["AAA", "BBB", "T1"])).data.rows.flatMap((r: any) => r.levels);
  assert.ok(seen.some((l: any) => l.touchCount > 0 && l.holdRate !== l.bounceReverseRate), "a level whose held share isn't its bounced share");
});

// ── Gap Analysis: the page's Run and its tabs ──
import { dateRangeAsOf } from "@/lib/datePresets";
import { filterGapEvents } from "@/lib/gapAnalysisRun";
import { GAP_DEFAULT_SETTINGS as GAP_S, GAP_DEFAULT_VIEW as GAP_V, GAP_HORIZONS as GAP_HZ, GAP_RANGE_KEYS, GAP_MAX_EVENTS, parseGapEdges } from "@/lib/gapAnalysisDefaults";

test("the Gap Analysis page runs and filters through the modules the connector's run calls", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const page = read("client/src/pages/GapAnalysis.tsx"), views = read("client/src/components/gapAnalysis/GapViews.tsx"), mod = read("client/src/lib/gapAnalysisRun.ts"), lib = read("client/src/lib/gapAnalysis.ts");
  for (const line of ["await gapAnalysisRun({", "targets, s, out, cancel: cancelRef, lanes: Math.max(RUN_LANES, pool.size),", "detect: (sym, bars, opts) => pool.run<GapEvent[]>({ type: \"detect\", sym, bars, opts }, async () => detectGaps(sym, bars, opts)),",
    "const filtered = useMemo(() => filterGapEvents(events, v, symFilter, cond), [events, v.dir, v.earnings, symFilter, cond]);", "const DEFAULT_SETTINGS = GAP_DEFAULT_SETTINGS;", "const DEFAULT_VIEW = GAP_DEFAULT_VIEW;", "const parseEdges = parseGapEdges;",
    "truncated: out.truncated, names: metaOut.length", "const RANGE_PRESETS = [...DATE_PRESETS.filter((p) => p.days >= 252), { label: \"All\", key: \"all\", days: 0 }];"]) assert.ok(page.includes(line), line);
  // The page keeps no second copy of the run or the filter, and the Summary tab none of its three groups.
  assert.ok(!/loadGapBars\(|benchGapDirs\(|forEachBounded\(|GAP_CONDITIONS\.find|MAX_EVENTS = /.test(page));
  assert.ok(views.includes("const cols = useMemo(() => gapSummaryGroups(events, horizons), [events, horizons]);") && !/label: "All gaps"/.test(views));
  for (const line of ["const fromDate = s.datePreset === \"all\" ? undefined : isoDay(dateRangeAsOf(getDateRangeFromPreset(s.datePreset), s.asOf || undefined).start);", "if (\"bars\" in b) bench = benchGapDirs(b.bars, s.type);",
    "if (collected.length + evs.length > GAP_MAX_EVENTS) { out.truncated = true; a.cancel.current = true; return; }", "if (def && def.bucket(e) !== cond!.bucket) return false;", "{ key: \"all\", label: \"All gaps\", s: summarize(events, horizons), evs: events },"]) assert.ok(mod.includes(line), line);
  // One table of horizons and edges: the engine re-exports the defaults module's.
  assert.ok(lib.includes('export { GAP_HORIZONS, BAR_UNIT, DEFAULT_PCT_EDGES, DEFAULT_ATR_EDGES };') && !/export const GAP_HORIZONS/.test(lib));
  assert.deepEqual([GAP_S, GAP_V, GAP_MAX_EVENTS], [{ scope: "single", single: "O", pairsText: "", freq: "daily", type: "open", minPct: 0.5, minAtr: 0, datePreset: "5y", asOf: "", hourlyMode: "session", pairFill: "close", includeExDiv: false, bench: "SPY" },
    { dir: "both", earnings: "all", unit: "pct", pctEdges: "0.5, 1, 2, 3, 5", atrEdges: "0.25, 0.5, 1, 2", hIdx: 2, splitDir: true, bySize: false }, 150_000]);
  // The date ranges the tool offers are the page's menu: a year or more, or every bar.
  assert.deepEqual([...GAP_RANGE_KEYS], [...PAGE_DATE_PRESETS.filter((p) => p.days >= 252).map((p) => p.key), "all"]);
  const e = EVALUATE.find((x) => x.key === "gapfill")!;
  assert.deepEqual([e.kind, typeof e.detail?.why, typeof e.detail?.summary, Object.keys(e.own!.settings.shape), e.own!.frequencies, e.own!.periods, e.defaults.frequency, e.defaults.datePreset],
    ["research-gap-evaluate", "string", "function", ["gap", "min_gap_pct", "min_gap_atr", "benchmark", "direction", "earnings", "size_unit", "size_edges", "horizon", "split_by_direction"], ["daily", "weekly", "monthly"], GAP_RANGE_KEYS, "daily", "5y"]);
  assert.deepEqual(EVALUATE.map((x) => x.key).slice(15, 16), ["gapfill"]);
  // The tabs' filter, on gaps made by hand: the direction, the earnings days kept or left out, one name, one
  // condition's bucket (the direction condition's own).
  const ev = (sym: string, dir: "up" | "down", earnings: boolean) => ({ sym, dir, earnings }) as never;
  const evs = [ev("A", "up", false), ev("A", "down", true), ev("B", "up", true), ev("B", "down", false), ev("B", "up", false)];
  const kept = (v: { dir: "both" | "up" | "down"; earnings: "all" | "only" | "exclude" }, sym: string | null = null, cond: { key: string; bucket: string } | null = null) => filterGapEvents(evs, v, sym, cond).map((e) => evs.indexOf(e));
  assert.deepEqual([kept({ dir: "both", earnings: "all" }), kept({ dir: "up", earnings: "all" }), kept({ dir: "down", earnings: "all" }), kept({ dir: "both", earnings: "only" }), kept({ dir: "both", earnings: "exclude" }), kept({ dir: "up", earnings: "exclude" }),
    kept({ dir: "both", earnings: "all" }, "B"), kept({ dir: "both", earnings: "only" }, "B"), kept({ dir: "both", earnings: "all" }, null, { key: "dir", bucket: "Down" }), kept({ dir: "both", earnings: "all" }, null, { key: "no such condition", bucket: "x" })],
    [[0, 1, 2, 3, 4], [0, 2, 4], [1, 3], [1, 2], [0, 3, 4], [0, 4], [2, 3, 4], [2], [1, 3], [0, 1, 2, 3, 4]]);
});

test("research_evaluate, Gap Analysis: every gap found again from the bars, and each table counted again from the gaps", async () => {
  const G = await import("@/lib/gapAnalysis"), bars = await import("@/lib/gapBars");
  const e = EVALUATE.find((x) => x.key === "gapfill")!, sc = SCREENS.find((x) => x.key === "gapfill")!;
  const run = async (ask: { frequency?: string; period?: string }, settings: Record<string, unknown>, names: string[]) => {
    const metas = names.map((ticker) => ({ ticker, name: ticker })), frequency = ask.frequency ?? e.defaults.frequency, period = ask.period ?? e.defaults.datePreset;
    const s = e.own!.settings.parse(settings);
    const spec = JSON.parse(JSON.stringify(e.detail!.spec({ c: { frequency, period, side: "long", targetPct: 0, minHold: 0 }, s, metas, screenAsk: { frequency, period, firingFilter: "recent", firingBars: 0 }, sc })));
    const data = await RESEARCH[e.kind](spec) as Record<string, any>;
    return { spec, data, row: (t: string) => data.rows.find((r: any) => r.ticker === t) };
  };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const close = (x: number | null, y: number, what: string) => assert.ok(x != null && Math.abs(x - y) <= 6e-6 * Math.abs(y) + 1e-12, `${what}: ${x} against ${y}`);
  const names = ["T1", "AAA", "BBB", "GONE"];
  // A gap smaller than a tenth of a percent counts, so that walks with small steps have gaps to count.
  const { spec, data, row } = await run({}, { min_gap_pct: 0.1, benchmark: "" }, names);
  assert.deepEqual([spec.settings, spec.view], [{ freq: "daily", type: "open", minPct: 0.1, minAtr: 0, datePreset: "5y", bench: "" }, { dir: "both", earnings: "all", unit: "pct", hIdx: 2, splitDir: true }]);
  assert.deepEqual([data.asked, data.truncated, data.horizon, data.horizons, row("GONE").none, typeof row("GONE").why], [4, false, "20d", ["1d", "5d", "20d", "60d"], true, "string"]);
  // Each name's gaps, found again from its bars: an open beyond the prior close by the least size, on or after the
  // range's first day; filled when a bar from the gap bar on trades back to the prior close.
  const hz = GAP_HZ.daily;
  let total = 0, filledTotal = 0;
  const all: { sym: string; dir: string; filled: boolean; barsToFill: number | null; avail: number; size: number; date: string }[] = [];
  for (const t of names.slice(0, 3)) {
    const a = row(t), got = await bars.loadGapBars(t, "daily", { pairFill: "close" }) as { bars: any; meta: any };
    const b = got.bars, n = b.closes.length;
    // The range's first day, as the page works it out.
    const from = dateRangeAsOf(levelsDateRange("5y"), undefined).start.toISOString().slice(0, 10);
    const mine: typeof all = [];
    for (let i = 1; i < n; i++) {
      const prev = b.closes[i - 1], o = b.opens[i];
      const dir = o > prev ? "up" : o < prev ? "down" : null;
      if (!dir) continue;
      const size = Math.abs(o - prev) / prev * 100;
      if (size < 0.1 || b.dates[i] < from) continue;
      let fill: number | null = null;
      for (let k = i; k < n; k++) if (dir === "up" ? b.lows[k] <= prev : b.highs[k] >= prev) { fill = k - i; break; }
      mine.push({ sym: t, dir, filled: fill != null, barsToFill: fill, avail: n - 1 - i, size, date: b.dates[i] });
    }
    // The answer's log is the name's gaps, newest first, 500 at most; the counts are of them all.
    const newest = [...mine].reverse().slice(0, 500);
    assert.deepEqual(a.log.map((x: any) => [x.date, x.dir, x.filled, x.barsToFill]), newest.map((x) => [x.date, x.dir, x.filled, x.barsToFill]), `${t}: its gaps`);
    a.log.forEach((x: any, k: number) => close(x.sizePct, newest[k].size, `${t} ${x.date} size`));
    assert.ok(mine.length > 500 && a.log.length === 500, `${t}: ${mine.length} gaps, the newest 500 sent`);
    assert.deepEqual([a.n, a.up, a.down, a.openNow, a.bars, a.to], [mine.length, mine.filter((x) => x.dir === "up").length, mine.filter((x) => x.dir === "down").length, mine.filter((x) => !x.filled).length, n, b.keys[n - 1]]);
    // A fill within a horizon is decided for the gaps that filled inside it or have that many bars after them.
    hz.forEach((h, k) => {
      const decided = mine.filter((x) => (x.filled && x.barsToFill! <= h) || x.avail >= h), yes = decided.filter((x) => x.filled && x.barsToFill! <= h);
      assert.deepEqual([a.rates[k].h, a.rates[k].n], [`${h}d`, decided.length], `${t} ${h}d: the gaps old enough to say`);
      if (decided.length) close(a.rates[k].rate, yes.length / decided.length * 100, `${t} ${h}d fill rate`);
    });
    if (mine.length) close(a.everRate, mine.filter((x) => x.filled).length / mine.length * 100, `${t} ever filled`);
    total += mine.length; filledTotal += mine.filter((x) => x.filled).length; all.push(...mine);
  }
  assert.ok(total > 300 && filledTotal > 100, `${total} gaps found again, ${filledTotal} of them filled`);
  // The pooled Summary: all, up and down, counted from every name's gaps.
  assert.deepEqual(data.summary.map((g: any) => [g.key, g.n, g.filledEver, g.open]), (["all", "up", "down"] as const).map((k) => { const xs = all.filter((x) => k === "all" || x.dir === k); return [k, xs.length, xs.filter((x) => x.filled).length, xs.filter((x) => !x.filled).length]; }));
  const g0 = data.summary[0];
  close(g0.everRate, filledTotal / total * 100, "pooled ever filled"); close(g0.sameBarRate, all.filter((x) => x.barsToFill === 0).length / total * 100, "pooled filled on the gap bar"); close(g0.avgSize, mean(all.map((x) => x.size)), "pooled average size");
  assert.deepEqual([data.gaps, data.gapsBeforeView], [total, total]);
  // By period: each year's gaps, and its fill rate at the horizon over the gaps old enough to say.
  for (const r of data.timeline) {
    const xs = all.filter((x) => x.date.startsWith(r.period)), decided = xs.filter((x) => (x.filled && x.barsToFill! <= 20) || x.avail >= 20);
    assert.deepEqual([r.n, r.up, r.down, r.eligible], [xs.length, xs.filter((x) => x.dir === "up").length, xs.filter((x) => x.dir === "down").length, decided.length], `timeline ${r.period}`);
    if (decided.length) close(r.rate, decided.filter((x) => x.filled && x.barsToFill! <= 20).length / decided.length * 100, `timeline ${r.period} rate`);
  }
  assert.equal(data.timeline.reduce((k: number, r: any) => k + r.n, 0), total);
  // By size: each bucket's gaps, up and down apart, every gap in one bucket.
  const edges = [0, ...parseGapEdges(GAP_V.pctEdges), Infinity];
  for (const b of data.bySize) {
    const k = data.bySize.filter((x: any) => x.dir === b.dir).indexOf(b);
    assert.ok(k >= 0 && (b.dir === "up" || b.dir === "down"));
    const lo = edges.find((_, i) => `${edges[i]}–${edges[i + 1]}%` === b.label || `${edges[i]}%+` === b.label)!, hi = edges[edges.indexOf(lo) + 1];
    assert.equal(b.n, all.filter((x) => x.dir === b.dir && x.size >= lo && x.size < hi).length, `${b.dir} ${b.label}`);
  }
  assert.equal(data.bySize.reduce((k: number, b: any) => k + b.n, 0), total);
  // The conditions: the baseline is the pooled fill rate at the horizon; a condition's buckets hold each gap once at most.
  const decided20 = all.filter((x) => (x.filled && x.barsToFill! <= 20) || x.avail >= 20);
  close(data.conditions.baseline, decided20.filter((x) => x.filled && x.barsToFill! <= 20).length / decided20.length * 100, "baseline");
  assert.equal(data.conditions.baseN, decided20.length);
  const dirCond = data.conditions.results.find((c: any) => c.key === "dir");
  assert.deepEqual(dirCond.rows.map((r: any) => [r.bucket, r.total]), [["Up", all.filter((x) => x.dir === "up").length], ["Down", all.filter((x) => x.dir === "down").length]]);
  for (const c of data.conditions.results) { assert.ok(c.rows.length >= 2 && c.rows.reduce((k: number, r: any) => k + r.total, 0) <= total, c.key); for (const r of c.rows) if (r.rate != null) assert.ok(Math.abs(r.lift - (r.rate - data.conditions.baseline)) <= 2e-4, `${c.key} ${r.bucket} against the baseline: ${r.lift}`); }
  assert.ok(data.conditions.results.length >= 10 && !data.conditions.results.some((c: any) => c.key === "bench" || c.key === "hour"), "no benchmark asked for, daily bars: neither condition");

  // What was asked changes the run: the view's filters, the gap's kind, the least size, the bars, the range.
  const up = (await run({}, { min_gap_pct: 0.1, benchmark: "", direction: "up" }, names)).data;
  assert.deepEqual([up.gaps, up.gapsBeforeView, up.summary[2].n], [all.filter((x) => x.dir === "up").length, total, 0]);
  const big = (await run({}, { min_gap_pct: 1, benchmark: "" }, names)).data;
  assert.equal(big.gaps, all.filter((x) => x.size >= 1).length);
  const full = (await run({}, { min_gap_pct: 0.1, benchmark: "", gap: "full" }, names)).data;
  assert.ok(full.gaps < total, "a full gap is rarer than an open one");
  const together = (await run({}, { min_gap_pct: 0.1, benchmark: "", split_by_direction: false, size_edges: "1, 3" }, names)).data;
  assert.deepEqual(together.bySize.map((b: any) => [b.label, b.dir, b.n]), [["0–1%", "all", all.filter((x) => x.size < 1).length], ["1–3%", "all", all.filter((x) => x.size >= 1 && x.size < 3).length], ["3%+", "all", all.filter((x) => x.size >= 3).length]].filter((x) => x[2]));
  const h1 = (await run({}, { min_gap_pct: 0.1, benchmark: "", horizon: 1 }, names)).data;
  assert.ok(h1.horizon === "1d" && h1.conditions.baseline < data.conditions.baseline, "a shorter horizon: fewer gaps filled inside it");
  const wkRun = await run({ frequency: "weekly", period: "10y" }, { min_gap_pct: 0.1, benchmark: "" }, names), wk = wkRun.data;
  assert.deepEqual([wk.horizons, wk.horizon], [["1w", "4w", "13w", "26w"], "13w"]);
  // Weekly bars are the name's weeks, and a fill within a horizon is counted in weeks: found again from them.
  for (const t of ["T1", "AAA"]) {
    const a = wkRun.row(t), b = ((await bars.loadGapBars(t, "weekly", { pairFill: "close" })) as { bars: any }).bars, n = b.closes.length;
    const from = dateRangeAsOf(levelsDateRange("10y"), undefined).start.toISOString().slice(0, 10);
    const mine: { filled: boolean; barsToFill: number | null; avail: number; i: number; up: boolean }[] = [];
    for (let i = 1; i < n; i++) {
      const prev = b.closes[i - 1], o = b.opens[i];
      if (o === prev || Math.abs(o - prev) / prev * 100 < 0.1 || b.dates[i] < from) continue;
      let fill: number | null = null;
      for (let k = i; k < n; k++) if (o > prev ? b.lows[k] <= prev : b.highs[k] >= prev) { fill = k - i; break; }
      mine.push({ filled: fill != null, barsToFill: fill, avail: n - 1 - i, i, up: o > prev });
    }
    assert.ok(n < 700 && mine.length > 50, `${t}: ${n} weeks, ${mine.length} gaps`);
    // The return with the gap, from the gap bar's close to the close each horizon's weeks on.
    const newest = [...mine].reverse();
    let fwdSeen = 0;
    a.log.forEach((x: any, j: number) => GAP_HZ.weekly.forEach((h) => {
      const g = newest[j], k = g.i + h;
      assert.deepEqual(Object.keys(x.fwd), ["1w", "4w", "13w", "26w"]);
      if (k >= n) return assert.equal(x.fwd[`${h}w`], null, `${t} ${x.date} ${h}w: not that many weeks yet`);
      const r = (b.closes[k] / b.closes[g.i] - 1) * 100;
      close(x.fwd[`${h}w`], g.up ? r : -r, `${t} ${x.date} ${h}w return with the gap`); fwdSeen++;
    }));
    assert.ok(fwdSeen > 150, `${fwdSeen} returns found again`);
    assert.deepEqual([a.bars, a.n, a.openNow], [n, mine.length, mine.filter((x) => !x.filled).length], `${t} weekly`);
    GAP_HZ.weekly.forEach((h, k) => {
      const decided = mine.filter((x) => (x.filled && x.barsToFill! <= h) || x.avail >= h);
      assert.deepEqual([a.rates[k].h, a.rates[k].n], [`${h}w`, decided.length], `${t} ${h}w: the gaps old enough to say`);
      if (decided.length) close(a.rates[k].rate, decided.filter((x) => x.filled && x.barsToFill! <= h).length / decided.length * 100, `${t} ${h}w fill rate`);
    });
  }
  const allBars = (await run({ period: "all" }, { min_gap_pct: 0.1, benchmark: "" }, names)).data;
  assert.ok(allBars.gaps > total, "every bar holds more gaps than five years");
  // A benchmark: its own gap that bar, as a condition.
  const withBench = (await run({}, { min_gap_pct: 0.1, benchmark: "BBB" }, ["AAA", "T1"])).data;
  assert.ok(withBench.conditions.results.some((c: any) => c.key === "bench"), "the benchmark condition");
});

// ── Valuation Screener › Attribution: "Study this setup" ──
import {
  ATTR_STUDY_DEFAULTS, ATTR_STUDY_MAX_EVENTS, ATTR_SCREEN_LOOKBACKS as ATTR_LB, ATTR_SCREEN_DEFAULTS as ATTR_D, ATTR_PRESETS as ATTR_P, ATTR_STATES as ATTR_ST,
  attrLookbackStart, attrStudyHorizons, attrStudyParams, attrStudyVerdict,
} from "@/lib/attributionScreenDefaults";
import { attrClauseOf } from "../server/mcp/researchEvaluate";

test("the Attribution tab's study asks, dates and judges through the module the connector's run reads", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  const tab = read("client/src/components/valuation/AttributionScreenerTab.tsx"), adapters = read("server/alerts/adapters.ts"), run = read("server/alerts/research.ts");
  for (const line of ["const lookbackStart = attrLookbackStart;", "const [cooldown, setCooldown] = useState(ATTR_STUDY_DEFAULTS.cooldown);", "const [edgeOnly, setEdgeOnly] = useState(ATTR_STUDY_DEFAULTS.edgeOnly);",
    "const studyHorizons = useMemo(() => attrStudyHorizons(horizon), [horizon]);", "const params: StudyParams = attrStudyParams({ windowDays, threshold, cond: c, horizons: studyHorizons, cooldown, edgeOnly, startDate });",
    "const verdictOf = attrStudyVerdict;", "const res = await getClient().study(params);", "const hIdx = study ? Math.max(0, study.horizons.indexOf(horizon)) : 0;"]) assert.ok(tab.includes(line), line);
  // The tab keeps no second copy of them.
  assert.ok(!/maxEvents: 3000|new Set\(\[21, 63, 126|Too few events|setUTCFullYear/.test(tab));
  // One Load for the nightly screen and the study: the tab's rule for a name it leaves out.
  assert.ok(adapters.includes("if (res && res.aligned.dates.length > spec.windowDays + 20) inputs.push({ ticker: t, group: groupOf.get(t) ?? \"—\", basis: `${res.basis} ${spec.basisPeriod}`, ...res.aligned });"));
  assert.equal(adapters.split("loadBasisAligned(t, spec.basisMode, spec.basisPeriod)").length, 2, "one Load");
  assert.ok(adapters.includes("const { inputs } = await attributionInputs(tickers, spec);") && run.includes("const { inputs, skipped } = await attributionInputs(names, spec);"));
  assert.ok(run.includes("const hIdx = Math.max(0, res.horizons.indexOf(spec.horizon)), m = spec.measure as keyof typeof res.stats;"));

  assert.deepEqual([ATTR_STUDY_DEFAULTS, ATTR_STUDY_MAX_EVENTS], [{ cooldown: 21, edgeOnly: true }, 3000]);
  assert.deepEqual([attrStudyHorizons(63), attrStudyHorizons(21), attrStudyHorizons(252), attrStudyHorizons(5)], [[21, 63, 126], [21, 63, 126], [21, 63, 126, 252], [5, 21, 63, 126]]);
  const cond = { states: ["compression" as const], clauses: [{ field: "est" as const, op: "gte" as const, value: 1 }] };
  assert.deepEqual(attrStudyParams({ windowDays: 126, threshold: 0.7, cond, horizons: [21, 63, 126], cooldown: 10, edgeOnly: false, startDate: "2020-01-02" }),
    { window: 126, shareThreshold: 0.7, cond, horizons: [21, 63, 126], cooldown: 10, edgeOnly: false, startDate: "2020-01-02", maxEvents: 3000 });
  // The look-back's first day: that many years back from today, to the day; every bar for "all" and for a key it isn't.
  const today = new Date(), back = (y: number) => { const d = new Date(today); d.setUTCFullYear(d.getUTCFullYear() - y); return d.toISOString().slice(0, 10); };
  assert.deepEqual([ATTR_LB.map((l) => l.key), attrLookbackStart("5y"), attrLookbackStart("10y"), attrLookbackStart("all"), attrLookbackStart("3y")], [["5y", "10y", "all"], back(5), back(10), "", ""]);
  // The verdict: 20 events at least, then the by-month t of the edge over the all-days average.
  const v = (n: number, mean: number, tClust: number | null, base: number | null = 0) => attrStudyVerdict({ n, mean, tClust } as never, base == null ? null : { mean: base } as never).label;
  assert.deepEqual([attrStudyVerdict(null, null).label, v(19, 5, 9), v(20, 5, 2), v(20, 5, -2), v(20, 1, 2.5, 3), v(20, -1, 2.5, null), v(20, 5, 1.99), v(20, 5, 1.5), v(20, 1, -1.7, 2), v(20, 5, 1.49), v(20, 5, null)],
    ["Too few events", "Too few events", "Bullish edge", "Bullish edge", "Bearish edge", "Bearish edge", "Weak bullish", "Weak bullish", "Weak bearish", "No reliable edge", "No reliable edge"]);
  // A clause as the tool takes it.
  assert.deepEqual([attrClauseOf("est >= 1"), attrClauseOf(" multShare<=80.5 "), attrClauseOf("mult <= -5"), attrClauseOf("est > 1"), attrClauseOf("price >= 1"), attrClauseOf("est >= one"), attrClauseOf("est >= 1 and tot <= 2")],
    [{ field: "est", op: "gte", value: 1 }, { field: "multShare", op: "lte", value: 80.5 }, { field: "mult", op: "lte", value: -5 }, null, null, null, null]);
  const e = EVALUATE.find((x) => x.key === "valattr")!, sc = SCREENS.find((x) => x.key === "valattr")!;
  assert.deepEqual([e.kind, typeof e.detail?.why, typeof e.detail?.summary, Object.keys(e.own!.settings.shape), e.own!.frequencies, e.own!.periods, e.defaults.frequency, e.defaults.datePreset, sc.hub],
    ["research-valattr-evaluate", "string", "function", [...Object.keys(sc.settings.shape), "states", "clauses", "cooldown_bars", "first_day_only"], ["daily"], ["5y", "10y", "all"], "daily", ATTR_D.lookback, "valscreen"]);
  assert.deepEqual(EVALUATE.map((x) => x.key).slice(16), ["valattr"]);
});

test("research_evaluate, the Attribution tab's study: every event found again from the series, and each table counted again from the events", async () => {
  const { loadBasisAligned } = await import("@/lib/attribution");
  const e = EVALUATE.find((x) => x.key === "valattr")!, sc = SCREENS.find((x) => x.key === "valattr")!;
  const run = async (period: string, settings: Record<string, unknown>, names: string[]) => {
    const metas = names.map((ticker) => ({ ticker, name: ticker }));
    const s = e.own!.settings.parse({ group_by: "subsector", ...settings });
    assert.equal(e.own!.refuse?.(s), undefined);
    const spec = JSON.parse(JSON.stringify(e.detail!.spec({ c: { frequency: "daily", period, side: "long", targetPct: 0, minHold: 0 }, s, metas, screenAsk: { frequency: "daily", period, firingFilter: "recent", firingBars: 0 }, sc })));
    const data = await RESEARCH[e.kind](spec) as Record<string, any>;
    return { spec, data, row: (t: string) => data.rows.find((r: any) => r.ticker === t) };
  };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const median = (xs: number[]) => { const o = [...xs].sort((a, b) => a - b), k = o.length; return k % 2 ? o[(k - 1) / 2] : (o[k / 2 - 1] + o[k / 2]) / 2; };
  const close = (x: number | null, y: number, what: string) => assert.ok(x != null && Math.abs(x - y) <= 6e-6 * Math.abs(y) + 1e-9, `${what}: ${x} against ${y}`);
  const names = ["AAA", "BBB", "T1", "T2", "SOLO", "NEW", "GONE"];

  // Each name's series as the tab loads them, and its split on each bar: the price's log move over the window, the
  // estimate's, and the multiple's (price ÷ estimate here, so the two add up to the price's).
  type S = { dates: string[]; c: number[]; tot: number[]; est: number[]; mult: number[] };
  const W = 63, seriesOf = new Map<string, S>();
  for (const t of names.slice(0, 6)) {
    const a = (await loadBasisAligned(t, "auto", "FY2"))!.aligned, n = a.dates.length;
    const tot = new Array(n).fill(NaN), est = new Array(n).fill(NaN), mult = new Array(n).fill(NaN);
    for (let i = W; i < n; i++) { tot[i] = Math.log(a.close[i] / a.close[i - W]) * 100; est[i] = Math.log(a.estimate[i] / a.estimate[i - W]) * 100; mult[i] = Math.log(a.multiple[i] / a.multiple[i - W]) * 100; }
    seriesOf.set(t, { dates: a.dates, c: a.close, tot, est, mult });
  }
  // A state, by the tab's rule: the driver with the threshold's share of the move names it.
  const stateOf = (est: number, mult: number, thr: number) => {
    const d = Math.abs(est) + Math.abs(mult);
    if (d < 1e-9) return "mixed";
    const share = Math.abs(est) / d;
    return share >= thr ? (est > 0 ? "rev-rally" : "rev-selloff") : 1 - share >= thr ? (mult > 0 ? "rerate-rally" : est > 0 ? "compression" : "derate-selloff") : "mixed";
  };
  type Ev = { t: string; i: number; date: string };
  const eventsOf = (on: (s: S, i: number) => boolean, o: { cooldown: number; edgeOnly: boolean; from: string }): Ev[] => {
    const out: Ev[] = [];
    for (const [t, s] of seriesOf) {
      const start = Math.max(W, o.from ? s.dates.findIndex((d) => d >= o.from) : 0);
      let last = -Infinity, prev = start > 0 ? on(s, start - 1) : false;
      for (let i = start; i < s.dates.length; i++) {
        const now = on(s, i);
        if (now && (!o.edgeOnly || !prev) && i - last >= o.cooldown) { out.push({ t, i, date: s.dates[i] }); last = i; }
        prev = now;
      }
    }
    return out;
  };
  const fwd = (ev: Ev, h: number) => { const s = seriesOf.get(ev.t)!; return ev.i + h < s.c.length ? Math.log(s.c[ev.i + h] / s.c[ev.i]) * 100 : null; };

  // A condition built by hand: the price up 5% or more over the window while the estimate fell.
  const on1 = (s: S, i: number) => Number.isFinite(s.tot[i]) && s.tot[i] >= 5 && s.est[i] <= 0;
  const { spec, data, row } = await run("all", { measure: "abs", clauses: ["tot >= 5", "est <= 0"] }, names);
  assert.deepEqual(spec, { list: names.map((ticker) => ({ ticker, name: ticker })), groupField: "subsector", basisMode: "auto", basisPeriod: "FY2", windowDays: 63, threshold: 0.6, horizon: 63, measure: "abs", lookback: "all",
    cond: { states: [], clauses: [{ field: "tot", op: "gte", value: 5 }, { field: "est", op: "lte", value: 0 }] }, cooldown: 21, edgeOnly: true });
  const mine = eventsOf(on1, { cooldown: 21, edgeOnly: true, from: "" });
  assert.ok(mine.length > 25, `${mine.length} events found again`);
  assert.deepEqual([data.asked, data.loaded, data.events, data.names, data.horizons, data.horizon, data.measure, data.eventsListed], [7, 6, mine.length, new Set(mine.map((x) => x.t)).size, [21, 63, 126], 63, "abs", mine.length]);
  const sorted = [...mine].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  assert.deepEqual([data.firstDate, data.lastDate], [sorted[0].date, sorted.at(-1)!.date]);
  assert.deepEqual(row("GONE"), { ticker: "GONE", none: true, why: "no price and estimate history on this basis longer than the window" });
  // Each name: its events newest first, the split on each and what the price did after.
  for (const [t, s] of seriesOf) {
    const a = row(t), own = mine.filter((x) => x.t === t).reverse();
    assert.deepEqual([a.group, a.basis, a.bars, a.from, a.to, a.n, a.listed, a.lastDate], [SUBSECTOR[t], "FFO FY2", s.dates.length, s.dates[0], s.dates.at(-1), own.length, own.length, own[0]?.date ?? null], t);
    assert.deepEqual(a.log.map((x: any) => x.date), own.map((x) => x.date), `${t}: its events`);
    a.log.forEach((x: any, k: number) => {
      const ev = own[k];
      close(x.tot, s.tot[ev.i], `${t} ${x.date} price move`); close(x.est, s.est[ev.i], `${t} ${x.date} revisions`); close(x.mult, s.mult[ev.i], `${t} ${x.date} re-rating`);
      assert.ok(Math.abs(x.tot - x.mult - x.est) < 1e-3, "the two add up to the price's move");
      assert.equal(x.state, stateOf(s.est[ev.i], s.mult[ev.i], 0.6), `${t} ${x.date} state`);
      assert.deepEqual(Object.keys(x.fwd), ["21", "63", "126"]);
      for (const h of [21, 63, 126]) { const r = fwd(ev, h); if (r == null) assert.equal(x.fwd[h], null, `${t} ${x.date} ${h}d: not that many days yet`); else close(x.fwd[h], r, `${t} ${x.date} ${h}d after`); }
    });
    // Its line of the By name table, at the horizon asked for.
    const got = own.map((x) => fwd(x, 63)).filter((x): x is number => x != null);
    if (!got.length) assert.equal(a.stat, null, `${t}: no event old enough`);
    else { assert.equal(a.stat.n, got.length); close(a.stat.mean, mean(got), `${t} average`); close(a.stat.median, median(got), `${t} median`); close(a.stat.hit, got.filter((x) => x > 0).length / got.length * 100, `${t} positive`); }
    // Whether it meets the condition on its last bar, and for how many bars running.
    let days = 0; for (let j = s.dates.length - 1; j >= 0 && on1(s, j); j--) days++;
    assert.deepEqual(a.firing ? a.firing.days : 0, days, `${t}: meets it now`);
  }
  assert.deepEqual(data.firingNow.map((f: any) => f.ticker).sort(), [...seriesOf].filter(([, s]) => on1(s, s.dates.length - 1)).map(([t]) => t).sort());
  // Pooled, the price's own move after the events at each horizon, and every tenth day's as the baseline.
  [21, 63, 126].forEach((h, k) => {
    const got = mine.map((x) => fwd(x, h)).filter((x): x is number => x != null), st = data.stats.abs[k];
    assert.equal(st.n, got.length, `${h}d: the events old enough`); close(st.mean, mean(got), `${h}d average`); close(st.median, median(got), `${h}d median`); close(st.hit, got.filter((x) => x > 0).length / got.length * 100, `${h}d positive`);
    const base: number[] = [];
    for (const [, s] of seriesOf) for (let i = W; i < s.dates.length - 1; i += 10) if (i + h < s.c.length) base.push(Math.log(s.c[i + h] / s.c[i]) * 100);
    assert.equal(data.baseline.abs[k].n, base.length, `${h}d: the baseline's days`); close(data.baseline.abs[k].mean, mean(base), `${h}d all-days average`);
    // Against the name's own drift: the same move less its average bar's, that many bars over.
    const drift = mine.map((x) => { const s = seriesOf.get(x.t)!, r = fwd(x, h); return r == null ? null : r - Math.log(s.c.at(-1)! / s.c[0]) * 100 / (s.c.length - 1) * h; }).filter((x): x is number => x != null);
    close(data.stats.drift[k].mean, mean(drift), `${h}d against drift`);
  });
  // Peers are the other names given in the name's group: no group here has two others, so no reading; the scope has.
  assert.deepEqual([data.stats.peers, data.stats.scope.every((x: any) => x && x.n > 0)], [[null, null, null], true]);
  // The breakdowns at the horizon and measure asked for: every event in one group and one year.
  for (const [rows, keyOf] of [[data.byGroup, (x: Ev) => SUBSECTOR[x.t]], [data.byYear, (x: Ev) => x.date.slice(0, 4)]] as [any[], (x: Ev) => string][]) {
    assert.equal(rows.reduce((k: number, r: any) => k + r.n, 0), mine.length);
    for (const r of rows) {
      const xs = sorted.filter((x) => keyOf(x) === r.key), got = xs.map((x) => fwd(x, 63)).filter((x): x is number => x != null);
      assert.deepEqual([r.n, r.lastDate, r.stat?.n ?? 0], [xs.length, xs.at(-1)!.date, got.length], `breakdown ${r.key}`);
      if (got.length) close(r.stat.mean, mean(got), `breakdown ${r.key} average`);
    }
  }
  // The verdict is the tab's rule on the pooled line and its baseline.
  const st63 = data.stats.abs[1], t = st63.tClust, edge = st63.mean - data.baseline.abs[1].mean;
  assert.equal(data.verdict.label, st63.n < 20 ? "Too few events" : t != null && Math.abs(t) >= 2 ? (edge > 0 ? "Bullish edge" : "Bearish edge") : t != null && Math.abs(t) >= 1.5 ? (edge > 0 ? "Weak bullish" : "Weak bearish") : "No reliable edge");

  // What was asked changes the study. Every day the condition holds, a day apart at least:
  const every = (await run("all", { measure: "abs", clauses: ["tot >= 5", "est <= 0"], cooldown_bars: 1, first_day_only: false }, names)).data;
  const days = [...seriesOf].reduce((k, [, s]) => k + s.dates.filter((_, i) => i >= W && on1(s, i)).length, 0);
  assert.ok(days > mine.length * 3 && every.events === days, `${every.events} days against ${days}`);
  assert.deepEqual([every.eventsListed, every.rows.filter((r: any) => !r.none).every((r: any) => r.log.length === Math.min(500, r.listed))], [Math.min(days, 3000), true]);
  // A longer wait between a name's events:
  const slow = (await run("all", { measure: "abs", clauses: ["tot >= 5", "est <= 0"], cooldown_bars: 252 }, names)).data;
  assert.equal(slow.events, eventsOf(on1, { cooldown: 252, edgeOnly: true, from: "" }).length);
  // The history from five years back:
  const five = (await run("5y", { measure: "abs", clauses: ["tot >= 5", "est <= 0"] }, names)).data, from5 = attrLookbackStart("5y");
  const mine5 = eventsOf(on1, { cooldown: 21, edgeOnly: true, from: from5 });
  assert.ok(mine5.length < mine.length && five.events === mine5.length && five.firstDate >= from5, `${five.events} events since ${from5}`);
  // A state with a clause (the Compression preset, the tab's opening condition), at a threshold of its own:
  const preset = await run("all", { measure: "abs", threshold: 0.55 }, names);
  assert.deepEqual([preset.spec.cond, preset.spec.threshold], [ATTR_P[0].cond, 0.55]);
  const onC = (s: S, i: number) => Number.isFinite(s.tot[i]) && stateOf(s.est[i], s.mult[i], 0.55) === "compression" && s.est[i] >= 1;
  const mineC = eventsOf(onC, { cooldown: 21, edgeOnly: true, from: "" });
  assert.ok(mineC.length > 10 && preset.data.events === mineC.length, `${preset.data.events} compression events against ${mineC.length}`);
  assert.ok(preset.data.rows.filter((r: any) => !r.none).every((r: any) => r.log.every((x: any) => x.state === "compression" && x.est >= 1)));
  // States alone, any of them:
  const two = await run("all", { measure: "abs", states: ["rev-rally", "rev-selloff"] }, names);
  assert.deepEqual(two.spec.cond, { states: ["rev-rally", "rev-selloff"], clauses: [] });
  assert.equal(two.data.events, eventsOf((s, i) => Number.isFinite(s.tot[i]) && /^rev-/.test(stateOf(s.est[i], s.mult[i], 0.6)), { cooldown: 21, edgeOnly: true, from: "" }).length);
  // The horizon asked for is read with the study's three; the measure asked for is the one the lines are in.
  const year = (await run("all", { measure: "drift", horizon_days: 252, clauses: ["tot >= 5", "est <= 0"] }, names)).data;
  assert.deepEqual([year.horizons, year.horizon, year.measure, Object.keys(year.rows[0].log[0].fwd)], [[21, 63, 126, 252], 252, "drift", ["21", "63", "126", "252"]]);
  const sA = seriesOf.get("AAA")!, a252 = mine.filter((x) => x.t === "AAA").map((x) => fwd(x, 252)).filter((x): x is number => x != null).map((r) => r - Math.log(sA.c.at(-1)! / sA.c[0]) * 100 / (sA.c.length - 1) * 252);
  close(year.rows[0].stat.mean, mean(a252), "a name's line against its drift, a year on");
  // A longer window leaves out a name without that much history, and says so.
  const long = await run("all", { measure: "abs", window_days: 126, clauses: ["tot >= 5"] }, names);
  assert.deepEqual([long.data.loaded, long.data.rows.filter((r: any) => r.none).map((r: any) => r.ticker)], [5, ["NEW", "GONE"]]);
  // One group for every name (a level the workbook here doesn't carry): the peers are then the scope's other names.
  const one = (await run("all", { measure: "peers", group_by: "sector", clauses: ["tot >= 5", "est <= 0"] }, names)).data;
  assert.ok(one.stats.peers[1].n > 0 && one.byGroup.length === 1);
  one.stats.peers.forEach((x: any, k: number) => close(x.mean, one.stats.scope[k].mean, "peers are the scope"));
  // A condition every bar meets: more events than the study lists (its newest 3,000), each name's count still its
  // own; every name meets it now, and has since its first bar with a window behind it.
  const always = (await run("all", { measure: "abs", clauses: ["tot >= -1000"], cooldown_bars: 1, first_day_only: false }, names)).data;
  const bars = [...seriesOf].reduce((k, [, s]) => k + s.dates.length - W, 0);
  assert.ok(bars > 3000 && always.events === bars && always.eventsListed === 3000, `${always.events} events, ${always.eventsListed} listed`);
  for (const [t, s] of seriesOf) assert.deepEqual([always.rows.find((r: any) => r.ticker === t).n, always.rows.find((r: any) => r.ticker === t).firing?.days], [s.dates.length - W, s.dates.length - W], `${t}: every bar`);
  assert.deepEqual([always.rows.reduce((k: number, r: any) => k + (r.listed ?? 0), 0), always.firingNow.length, always.firingNow[0].days, always.firingNow[0].ticker], [3000, 6, 120 - W, "NEW"]);
  // The verdict reads the edge over the all-days average, not the events' own average: here the events lost a little
  // against the scope and the ordinary day lost more, so the edge is up.
  const edgy = (await run("all", { measure: "scope", clauses: ["est >= 0"], cooldown_bars: 1, first_day_only: false }, names)).data, es = edgy.stats.scope[1], eb = edgy.baseline.scope[1];
  assert.ok(es.n >= 20 && es.mean < 0 && es.mean - eb.mean > 0 && es.tClust >= 2, `${es.mean} against ${eb.mean}, t ${es.tClust}`);
  assert.equal(edgy.verdict.label, "Bullish edge");
  // A name whose data can't be read (the tab's loader throws on it) is left out with why, like one without the series.
  await assert.rejects(loadBasisAligned("BOOM", "auto", "FY2"));
  const boom = (await run("all", { measure: "abs" }, ["AAA", "BOOM"])).data;
  assert.deepEqual([boom.loaded, boom.rows.map((r: any) => [r.ticker, !!r.none, typeof r.why])], [1, [["AAA", false, "undefined"], ["BOOM", true, "string"]]]);
  // The basis asked for is the one loaded: this workbook carries an FY2 FFO estimate and no other.
  const eps = (await run("all", { measure: "abs", basis: "EPS" }, names)).data, fy1 = (await run("all", { measure: "abs", basis_period: "FY1" }, names)).data;
  assert.deepEqual([eps.loaded, eps.rows.every((r: any) => r.none && r.why), fy1.loaded, (await run("all", { measure: "abs", basis: "FFO" }, names)).data.loaded], [0, true, 0, 6]);
  // No name with the series: no study, each name with why.
  const none = (await run("all", { measure: "abs" }, ["GONE", "GONE2"])).data;
  assert.deepEqual([none.loaded, none.events, none.rows.map((r: any) => [r.ticker, r.none])], [0, 0, [["GONE", true], ["GONE2", true]]]);
  assert.equal(ATTR_ST.length, 6);
});

// ── MA Cross, widened (B5): the page's other five signals on Optimize ──
import { MA_BEAR_CATEGORIES, MA_BULL_CATEGORIES, MA_CROSS_LIMITS, MA_INDICATOR_SOURCES, MA_SIGNAL_FAMILIES, MA_SIGNAL_TYPES } from "@/lib/maCrossDefaults";
import { CROSSOVER_DEFS, PRICE_CROSS_DEFS, COMBO_DEFS, TRIPLE_DEFS, TRIPLE_PERIODS, SLOPE_SIGNAL_META, FAMILY_SIGNALS, legLabel, type ComboLeg } from "@/lib/maSweep";
import { OPTIMIZE as OPT, maLegOf, maLegText } from "../server/mcp/researchTools";

test("MA Cross's signals, families, sides and limits are one module the page and the connector read", () => {
  const page = fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8");
  for (const line of ["{MA_SIGNAL_TYPES.map((t) => (", "{MA_SIGNAL_FAMILIES.map((t) => (", "const BULL_CATEGORIES = MA_BULL_CATEGORIES;", "const BEAR_CATEGORIES = MA_BEAR_CATEGORIES;"]) assert.ok(page.includes(line), line);
  assert.ok(!/\["crossover", "price_cross", "triple_price"|\["death_cross", "price_below"/.test(page), "the page keeps no second copy");
  assert.deepEqual([[...MA_SIGNAL_TYPES], [...MA_SIGNAL_FAMILIES], [...MA_INDICATOR_SOURCES]],
    [["crossover", "price_cross", "triple_price", "ma_stack", "combo", "slope_curvature", "indicator_cross"], ["price_cross", "slope", "curvature", "all"], ["roc", "rsi", "momentum", "price"]]);
  // The families are the sweep's, and the Source menu's options the list's.
  assert.deepEqual(Object.keys(FAMILY_SIGNALS), [...MA_SIGNAL_FAMILIES]);
  for (const src of MA_INDICATOR_SOURCES) assert.ok(page.includes(`<option value="${src}">`), `the Source menu offers ${src}`);
  // Every side the sweep makes is a long one or a short one, and a slope signal's own direction says the same.
  const sides = [...Object.keys(CROSSOVER_DEFS), ...Object.keys(PRICE_CROSS_DEFS), ...Object.keys(COMBO_DEFS), ...Object.keys(TRIPLE_DEFS), ...Object.keys(SLOPE_SIGNAL_META)];
  assert.deepEqual([...new Set(sides)].sort(), [...MA_BULL_CATEGORIES, ...MA_BEAR_CATEGORIES].sort());
  for (const [k, v] of Object.entries(SLOPE_SIGNAL_META)) assert.equal(MA_BEAR_CATEGORIES.includes(k), v.direction === "sell", k);
  // The limits are the page's inputs'.
  const lim = (testid: string) => { const at = page.indexOf(`data-testid="${testid}"`), tag = page.slice(page.lastIndexOf("<input", at), page.indexOf("/>", at)); return [Number(/min=\{?"?([\d.]+)/.exec(tag)![1]), Number(/max=\{?"?([\d.]+)/.exec(tag)![1])]; };
  assert.deepEqual([lim("slope-lookback"), lim("indicator-source-period"), lim("frama-fc"), lim("frama-sc"), lim("t3-vf"), lim("alma-offset"), lim("alma-sigma")],
    [[...MA_CROSS_LIMITS.slopeLookback], [...MA_CROSS_LIMITS.indicatorPeriod], [...MA_CROSS_LIMITS.framaFC], [...MA_CROSS_LIMITS.framaSC], [...MA_CROSS_LIMITS.t3Vf], [...MA_CROSS_LIMITS.almaOffset], [...MA_CROSS_LIMITS.almaSigma]]);
  assert.ok(page.includes('min="2" max="400" step="1" data-testid={tid("fast")}') && page.includes('min="2" max="400" step="1" data-testid={tid("slow")}'));
  assert.deepEqual([...MA_CROSS_LIMITS.legPeriod], [2, 400]);
  // A combo leg in the tool's words is the page's own label for it, both ways, for every type and both kinds.
  let legs = 0;
  for (const maType of MA_TYPES) for (const slow of MA_TYPES) for (const polarity of ["above", "below"] as const) for (const [fast, slowP] of [[2, 5], [50, 200], [400, 400], [35, 350]]) {
    const ma: ComboLeg = { kind: "ma_cross", maType, ...(slow !== maType ? { slowMaType: slow } : {}), fastPeriod: fast, slowPeriod: slowP, polarity };
    const px: ComboLeg = { kind: "price_cross", maType, fastPeriod: fast, slowPeriod: D.legA.slowPeriod, polarity };
    for (const leg of [ma, px]) { assert.deepEqual(maLegOf(legLabel(leg)), leg, legLabel(leg)); assert.equal(maLegText(leg as never), legLabel(leg)); legs++; }
  }
  assert.ok(legs > 2000);
  // (A leg's type is read by its name's start: no type's name starts another's.)
  for (const t of MA_TYPES) for (const u of MA_TYPES) assert.ok(t === u || !u.startsWith(t), `${t} and ${u}`);
  assert.deepEqual([maLegOf(legLabel(D.legA)), maLegOf(legLabel(D.legB)), maLegOf(" px<EMA20 "), maLegOf("T350 > SLSMA200")],
    [D.legA, D.legB, { kind: "price_cross", maType: "EMA", fastPeriod: 20, slowPeriod: 200, polarity: "below" }, { kind: "ma_cross", maType: "T3", slowMaType: "SLSMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" }]);
  for (const bad of ["SMA1 > SMA5", "SMA401 > SMA5", "SMA50 = SMA200", "ZMA50 > SMA200", "Px > Px", "SMA50 > Px", "SMA50", "Px > SMA", "Px > SMA5.5", ""]) assert.equal(maLegOf(bad), null, bad);
  // The tool's entry: every signal, the settings each reads, the three-average sets counted in its words.
  const p = OPT[0];
  assert.deepEqual([p.key, Object.keys(p.settings.shape), (p.settings.shape.signal as any)._def.innerType.options, p.sweeps.includes(`${TRIPLE_PERIODS.length} sets of lengths`)],
    ["macross", ["signal", "ma_types", "min_hold_bars", "basis", "peers_by", "metric", "family", "slope_lookback", "indicator", "indicator_period", "leg_a", "leg_b", "frama_fc", "frama_sc", "t3_vf", "alma_offset", "alma_sigma"], [...MA_SIGNAL_TYPES], true]);
  const dflt = p.settings.parse({}) as Record<string, unknown>;
  assert.deepEqual(dflt, { signal: "crossover", ma_types: "all", min_hold_bars: 0, basis: "absolute", peers_by: "subsector", metric: "close", family: "slope", slope_lookback: 5, indicator: "roc", indicator_period: 12,
    leg_a: "Px > SMA50", leg_b: "SMA50 > SMA200", frama_fc: 1, frama_sc: 198, t3_vf: 0.7, alma_offset: 0.85, alma_sigma: 6 });
  // Asked of nothing, the spec is the page's own state.
  assert.deepEqual(p.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, dflt).settings, settingsFor({ scopeTypes: [...MA_TYPES] }));
});

test("research-ma-cross, the other signals: three averages, a stack and a two-leg combo, each signal counted again from the closes", async () => {
  const eng = await import("@/lib/maCrossEngine"), ds = await import("@/lib/dataService");
  const p = OPT[0];
  const go = async (settings: Record<string, unknown>, ticker = "AAA", top = 50) => {
    const s = p.settings.parse(settings) as Record<string, unknown>;
    assert.equal(p.refuse?.(s as never), undefined, JSON.stringify(settings));
    const spec = JSON.parse(JSON.stringify(p.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, s as never)));
    return (await run({ ...spec, list: [{ ticker, name: ticker }], datePreset: "10y", top })).rows[0];
  };
  // The closes the run reads: the name's own, over the ten years.
  const px = (await eng.fetchTickerPriceData("AAA", await ds.getDates(), createDateRangeFromPreset("10y")))!.closes, n = px.length;
  const sma = (len: number) => px.map((_, i) => (i < len - 1 ? null : px.slice(i - len + 1, i + 1).reduce((a, b) => a + b, 0) / len));
  const BURN = 126;
  // Three averages: an entry is the bar the state turns bullish or bearish, from the longest average's length and 126 bars on.
  const count3 = (trip: number[], state: (i: number, a: number, b: number, c: number) => number, minHold = 0) => {
    const [A, B, C] = trip.map(sma);
    let prev: number | null = null, bull = 0, bear = 0, holdUntil = -1;
    for (let i = trip[2] + BURN; i < n; i++) {
      if (A[i] == null || B[i] == null || C[i] == null) continue;
      const st = state(i, A[i]!, B[i]!, C[i]!);
      if (prev !== null && st !== prev && st !== 0 && i >= holdUntil) { if (st === 1) bull++; else bear++; if (minHold > 0) holdUntil = i + minHold; }
      prev = st;
    }
    return [bull, bear];
  };
  const triple = await go({ signal: "triple_price", ma_types: "SMA" });
  assert.deepEqual([triple.swept, triple.configs.length, triple.configs.map((c: any) => c.label).sort()], [TRIPLE_PERIODS.length, TRIPLE_PERIODS.length, TRIPLE_PERIODS.map((t) => `Px vs SMA ${t.join("/")}`).sort()]);
  let counted = 0;
  for (const trip of TRIPLE_PERIODS) {
    const c = triple.configs.find((x: any) => x.label === `Px vs SMA ${trip.join("/")}`);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.label, x.direction, x.signals]),
      (([bull, bear]) => [["px3_bull", "Price > 3 MAs", "buy", bull], ["px3_bear", "Price < 3 MAs", "sell", bear]])(count3(trip, (i, a, b, c2) => (px[i] > Math.max(a, b, c2) ? 1 : px[i] < Math.min(a, b, c2) ? -1 : 0))), c.label);
    counted += c.sides[0].signals + c.sides[1].signals;
    assert.equal(typeof c.now, "string");
  }
  assert.ok(counted > 400, `${counted} entries counted again`);
  // A stack: the three in order, and with the price beyond them too.
  const stack = await go({ signal: "ma_stack", ma_types: "SMA" });
  assert.equal(stack.swept, TRIPLE_PERIODS.length * 2);
  for (const trip of TRIPLE_PERIODS) for (const withPrice of [false, true]) {
    const c = stack.configs.find((x: any) => x.label === `SMA ${trip.join("/")} stack${withPrice ? " +Px" : ""}`);
    const [bull, bear] = count3(trip, (i, a, b, c2) => (a > b && b > c2 ? (!withPrice || px[i] > Math.max(a, b, c2) ? 1 : 0) : a < b && b < c2 ? (!withPrice || px[i] < Math.min(a, b, c2) ? -1 : 0) : 0));
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.direction, x.signals]), [["stack_bull", "buy", bull], ["stack_bear", "sell", bear]], c.label);
  }
  // A wait after a signal thins them, by the same count.
  const held = await go({ signal: "triple_price", ma_types: "SMA", min_hold_bars: 30 }), trip0 = TRIPLE_PERIODS[0];
  const [hb, hs] = count3(trip0, (i, a, b, c2) => (px[i] > Math.max(a, b, c2) ? 1 : px[i] < Math.min(a, b, c2) ? -1 : 0), 30), [fb, fs2] = count3(trip0, (i, a, b, c2) => (px[i] > Math.max(a, b, c2) ? 1 : px[i] < Math.min(a, b, c2) ? -1 : 0));
  assert.deepEqual(held.configs.find((x: any) => x.label === `Px vs SMA ${trip0.join("/")}`).sides.map((x: any) => x.signals), [hb, hs]);
  assert.ok(hb + hs < fb + fs2, "fewer with a wait");
  // Every type: a set of lengths for each.
  assert.equal((await go({ signal: "triple_price" }, "AAA", 1)).swept, TRIPLE_PERIODS.length * MA_TYPES.length);

  // A combo: on while both legs hold; its bull side is the bar it turns on, its bear side the bar it turns off.
  const combo = async (legA: string, legB: string, on: (i: number) => boolean | null, start: number) => {
    const r = await go({ signal: "combo", leg_a: legA, leg_b: legB });
    let prev: boolean | null = null, bull = 0, bear = 0;
    for (let i = start; i < n; i++) { const now = on(i); if (now === null) continue; if (prev !== null && now !== prev) { if (now) bull++; else bear++; } prev = now; }
    assert.deepEqual([r.swept, r.configs.length, r.configs[0].label, r.configs[0].sides.map((x: any) => [x.side, x.label, x.direction, x.signals])],
      [1, 1, `${legA} ∧ ${legB}`, [["combo_bull", "Combo Bull", "buy", bull], ["combo_bear", "Combo Bear", "sell", bear]]], `${legA} and ${legB}`);
    return bull + bear;
  };
  // A leg's burn-in: its longest length × 1.25 and its square root, then the length's own 126 bars.
  const burn = (len: number) => Math.ceil(len * 1.25) + Math.ceil(Math.sqrt(len)) + BURN;
  const s20 = sma(20), s50 = sma(50), s100 = sma(100), s200 = sma(200);
  const both = await combo("Px > SMA50", "SMA50 > SMA200", (i) => (s50[i] == null || s200[i] == null ? null : px[i] > s50[i]! && s50[i]! > s200[i]!), burn(200));
  const other = await combo("Px < SMA20", "SMA50 < SMA100", (i) => (s20[i] == null || s50[i] == null || s100[i] == null ? null : !(px[i] > s20[i]!) && !(s50[i]! > s100[i]!)), burn(100));
  assert.ok(both > 10 && other > 10 && both !== other, `${both} and ${other} turns counted again`);
  // What a signal doesn't read is refused, not dropped; a leg the page couldn't write is refused with how to write one.
  const no = (settings: Record<string, unknown>) => p.refuse?.(p.settings.parse(settings) as never);
  assert.match(no({ signal: "crossover", family: "all" })!, /^family: not read by crossover \(family is slope_curvature and indicator_cross's\)/);
  assert.match(no({ signal: "slope_curvature", indicator: "rsi", leg_a: "Px > EMA20" })!, /^indicator, leg_a: not read by slope_curvature/);
  assert.match(no({ signal: "combo", ma_types: "EMA" })!, /ma_types isn't read by combo/);
  assert.match(no({ signal: "combo", leg_b: "SMA50 over SMA200" })!, /^leg_b: write a leg as the page does, "Px > SMA50" or "SMA50 > SMA200"/);
  assert.match(no({ peers_by: "sector" })!, /peers_by is read on the relative basis/);
  assert.deepEqual([no({ signal: "indicator_cross", indicator: "rsi", family: "all", slope_lookback: 9 }), no({ basis: "relative", peers_by: "sector" }), no({ signal: "combo" }), no({ frama_fc: 4, alma_sigma: 3 })], [undefined, undefined, undefined, undefined]);
});

test("research-ma-cross, an average's own turns and an indicator against its average: each turn counted again, and what was asked reaching the sweep", async () => {
  const eng = await import("@/lib/maCrossEngine"), ds = await import("@/lib/dataService");
  const p = OPT[0];
  const go = async (settings: Record<string, unknown>, top = 50) => {
    const s = p.settings.parse(settings) as Record<string, unknown>;
    assert.equal(p.refuse?.(s as never), undefined, JSON.stringify(settings));
    const spec = JSON.parse(JSON.stringify(p.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, s as never)));
    return (await run({ ...spec, list: [{ ticker: "AAA", name: "AAA" }], datePreset: "10y", top })).rows[0];
  };
  const px = (await eng.fetchTickerPriceData("AAA", await ds.getDates(), createDateRangeFromPreset("10y")))!.closes, n = px.length;
  const sma = (len: number) => px.map((_, i) => (i < len - 1 ? null : px.slice(i - len + 1, i + 1).reduce((a, b) => a + b, 0) / len));
  // A turn: the reading goes from at or under nought to over it (up), or from at or over it to under (down).
  const turns = (xs: number[], from: number) => {
    let prev = NaN, up = 0, down = 0;
    for (let i = 0; i < xs.length; i++) { const v = xs[i]; if (!Number.isFinite(v)) continue; if (Number.isFinite(prev) && i >= from) { if (prev <= 0 && v > 0) up++; if (prev >= 0 && v < 0) down++; } prev = v; }
    return [up, down];
  };
  const slopeOf = (ma: (number | null)[], look: number) => ma.map((v, i) => (i < look || v == null || ma[i - look] == null ? NaN : v / ma[i - look]! - 1));
  const curveOf = (slope: number[]) => slope.map((v, i) => (i < 1 || !Number.isFinite(v) || !Number.isFinite(slope[i - 1]) ? NaN : v - slope[i - 1]));
  const crosses = (ma: (number | null)[], from: number) => {
    let prev: boolean | null = null, up = 0, down = 0;
    for (let i = from; i < n; i++) { if (ma[i] == null) continue; const above: boolean = px[i] > ma[i]! ? true : px[i] < ma[i]! ? false : prev ?? true; if (prev !== null && above !== prev) { if (above) up++; else down++; } prev = above; }
    return [up, down];
  };
  const lenOf = (label: string) => Number(/\((\d+)\)/.exec(label)![1]);
  // The slope's turns, over the page's five bars and over twelve.
  for (const look of [5, 12]) {
    const r = await go({ signal: "slope_curvature", ma_types: "SMA", slope_lookback: look });
    assert.deepEqual([r.swept, r.configs.length], [100, 50]);
    for (const c of r.configs) {
      assert.match(c.label, /^SMA\(\d+\) Slope$/);
      const len = lenOf(c.label), [up, down] = turns(slopeOf(sma(len), look), len + 126);
      assert.deepEqual(c.sides.map((x: any) => [x.side, x.label, x.direction, x.signals]), [["slope_up", "MA Slope Turn Up", "buy", up], ["slope_down", "MA Slope Turn Down", "sell", down]], `${c.label}, over ${look} bars`);
    }
  }
  // Its curvature's turns, and the price crossing it.
  const curv = await go({ signal: "slope_curvature", ma_types: "SMA", family: "curvature" });
  for (const c of curv.configs.slice(0, 15)) {
    const len = lenOf(c.label), [up, down] = turns(curveOf(slopeOf(sma(len), 5)), len + 126);
    assert.deepEqual([/ Curvature$/.test(c.label), c.sides.map((x: any) => [x.side, x.direction, x.signals])], [true, [["accel_up", "buy", up], ["accel_down", "sell", down]]], c.label);
  }
  const cross = await go({ signal: "slope_curvature", ma_types: "SMA", family: "price_cross" });
  for (const c of cross.configs.slice(0, 15)) {
    const len = lenOf(c.label), [up, down] = crosses(sma(len), len + 126);
    assert.deepEqual([/ Price Cross$/.test(c.label), c.sides.map((x: any) => [x.side, x.direction, x.signals])], [true, [["price_above", "buy", up], ["price_below", "sell", down]]], c.label);
  }
  // All: the three families' six sides on one average, each the count its own family gave.
  const all = await go({ signal: "slope_curvature", ma_types: "SMA", family: "all" });
  for (const c of all.configs.slice(0, 10)) {
    const len = lenOf(c.label), ma = sma(len), sl = slopeOf(ma, 5);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.signals]), ((a, b, d) => [["price_above", a[0]], ["price_below", a[1]], ["slope_up", b[0]], ["slope_down", b[1]], ["accel_up", d[0]], ["accel_down", d[1]]])(crosses(ma, len + 126), turns(sl, len + 126), turns(curveOf(sl), len + 126)), c.label);
  }
  // An indicator against its own average. On the price itself it is the average's own signals again.
  const onPrice = await go({ signal: "indicator_cross", ma_types: "SMA", indicator: "price", family: "price_cross" });
  const byLen = new Map(cross.configs.map((c: any) => [lenOf(c.label), c.sides.map((x: any) => x.signals)]));
  let same = 0;
  for (const c of onPrice.configs) { const m = /^Price × SMA(\d+) Price Cross$/.exec(c.label); assert.ok(m, c.label); if (byLen.has(Number(m![1]))) { assert.deepEqual(c.sides.map((x: any) => x.signals), byLen.get(Number(m![1])), c.label); same++; } }
  assert.ok(same > 20, `${same} averages read both ways`);
  let moved = 0;
  // On a rate of change, counted again: the indicator, its average over the bars it has, and the crossings.
  const roc = await go({ signal: "indicator_cross", ma_types: "SMA", indicator: "roc", indicator_period: 12, family: "price_cross" });
  const ind = px.map((v, i) => (i < 12 ? NaN : v / px[i - 12] - 1));
  for (const c of roc.configs.slice(0, 10)) {
    const m = /^ROC\(12\) × SMA(\d+) Price Cross$/.exec(c.label)!, len = Number(m[1]);
    // The average starts at the indicator's first value.
    const ma = ind.map((_, i) => (i < 12 + len - 1 ? null : ind.slice(i - len + 1, i + 1).reduce((a, b) => a + b, 0) / len));
    let prev: boolean | null = null, up = 0, down = 0;
    for (let i = len + 126 + 12; i < n; i++) { if (ma[i] == null) continue; const above: boolean = ind[i] > ma[i]! ? true : ind[i] < ma[i]! ? false : prev ?? true; if (prev !== null && above !== prev) { if (above) up++; else down++; } prev = above; }
    assert.deepEqual(c.sides.map((x: any) => x.signals), [up, down], c.label);
  }
  // Another indicator, another period and another family are other runs.
  // Its average's slope and curvature turns, read on the average's plain change over the look-back (the average
  // crosses nought, where a ratio is the wrong way round: fixed 2026-12-27).
  for (const [fam, sides] of [["slope", ["slope_up", "slope_down"]], ["curvature", ["accel_up", "accel_down"]]] as [string, string[]][]) {
    const r = await go({ signal: "indicator_cross", ma_types: "SMA", indicator: "roc", indicator_period: 12, family: fam });
    assert.ok(r.configs.length >= 12);
    for (const c of r.configs.slice(0, 12)) {
      const len = Number(/^ROC\(12\) × SMA(\d+) /.exec(c.label)![1]);
      const ma = ind.map((_, i) => (i < 12 + len - 1 ? null : ind.slice(i - len + 1, i + 1).reduce((a, b) => a + b, 0) / len));
      const d = ma.map((v, i) => (i < 5 || v == null || ma[i - 5] == null ? NaN : v - ma[i - 5]!));
      const [up, down] = turns(fam === "slope" ? d : curveOf(d), len + 126 + 12);
      assert.deepEqual(c.sides.map((x: any) => [x.side, x.signals]), [[sides[0], up], [sides[1], down]], c.label);
      // Not the ratio's turns, which the page counted before.
      if (fam === "slope") { const [rUp, rDown] = turns(slopeOf(ma, 5), len + 126 + 12); assert.ok(rUp + rDown > 0); if (rUp !== up || rDown !== down) moved++; }
    }
  }
  assert.ok(moved >= 6, `${moved} of 12 lengths counted other turns on the ratio`);
  const rsi = await go({ signal: "indicator_cross", ma_types: "SMA", indicator: "rsi", indicator_period: 14, family: "slope" }), mom = await go({ signal: "indicator_cross", ma_types: "SMA", indicator: "momentum", indicator_period: 20, family: "all" });
  assert.ok(rsi.configs.every((c: any) => /^RSI\(14\) × SMA\d+ Slope$/.test(c.label) && c.sides.length === 2) && mom.configs.every((c: any) => /^Momentum\(20\) × SMA\d+ All$/.test(c.label) && c.sides.length === 6));
  // An average's own parameters reach it: a FRAMA with other constants and an ALMA with another offset turn elsewhere.
  const turnsOf = (r: any) => JSON.stringify(r.configs.map((c: any) => [c.label, c.sides.map((x: any) => x.signals)]).sort());
  assert.notEqual(turnsOf(await go({ signal: "slope_curvature", ma_types: "FRAMA" })), turnsOf(await go({ signal: "slope_curvature", ma_types: "FRAMA", frama_fc: 4, frama_sc: 60 })));
  assert.notEqual(turnsOf(await go({ signal: "slope_curvature", ma_types: "ALMA" })), turnsOf(await go({ signal: "slope_curvature", ma_types: "ALMA", alma_offset: 0.5, alma_sigma: 3 })));
  assert.notEqual(turnsOf(await go({ signal: "slope_curvature", ma_types: "T3" })), turnsOf(await go({ signal: "slope_curvature", ma_types: "T3", t3_vf: 0.3 })));
});

// ── MA Cross's other five signals on Screen and Evaluate (the plan's B5) ──
/** A simple average written out: none before it has its bars. */
const plainSma = (c: number[], n: number) => c.map((_, i) => (i < n - 1 ? null : c.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n));

test("research_screen, MA Cross's other signals: each name's line now counted again from the closes, fresh or standing", async () => {
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL", "NEW"].map((ticker) => ({ ticker, name: ticker }));
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY);
  type Line = { side: 1 | -1 | 0; fresh: boolean };
  /** What a screen should list, from each name's line. */
  const hold = async (settings: Record<string, any>, lineOf: (c: number[]) => Line | null, label: string, found: RegExp, hasFresh = true) => {
    const want: Record<string, Line> = {};
    for (const m of list) { const line = lineOf(series[m.ticker].slice(from)); if (line) want[m.ticker] = line; }
    let hitsSeen = 0;
    for (const side of ["long", "short"] as const) for (const cross of ["fresh", "standing"] as const) {
      const { hits, spec } = await screenHits("macross", {}, { ...settings, signal_side: side, cross }, list);
      const names = Object.keys(want).filter((t) => want[t].side === (side === "long" ? 1 : -1) && (cross === "standing" || !hasFresh || want[t].fresh)).sort();
      assert.deepEqual(hits.map((h) => h.subject).sort(), names, `${label} ${side} ${cross}`);
      assert.ok(hits.every((h) => h.direction === (side === "long" ? 1 : -1) && found.test(h.label) && h.detail.startsWith(label)), `${label}: ${hits.map((h) => `${h.label} | ${h.detail}`).join("; ")}`);
      assert.deepEqual([spec.screen, spec.firingFilter], [{ label, side, signalType: settings.signal }, cross === "standing" ? "state" : "fresh"]);
      hitsSeen += hits.length;
    }
    return { want, hits: hitsSeen };
  };
  /** Whether the state on the last bar was entered within the engine's 63 bars. */
  const entered = (st: (i: number) => number | null, last: number) => {
    const cur = st(last);
    for (let i = last; i > Math.max(0, last - 63); i--) { const s = st(i), ps = st(i - 1); if (s === null || ps === null) continue; if (s !== cur) return false; if (ps !== cur) return true; }
    return false;
  };
  let lines = 0, freshSeen = 0, standingOnly = 0;
  const tally = (r: { want: Record<string, Line> }) => { for (const v of Object.values(r.want)) { if (v.side !== 0) { lines++; if (v.fresh) freshSeen++; else standingOnly++; } } };

  // ── The price against three averages: over all three is long, under all three short, between them neither.
  for (const trip of [[50, 100, 200], [5, 20, 50], [10, 50, 100]]) {
    const r = await hold({ signal: "triple_price", lengths: trip.join("/") }, (c) => {
      const [A, B, C] = trip.map((n) => plainSma(c, n)), last = c.length - 1;
      const st = (i: number) => (i < 0 || A[i] == null || B[i] == null || C[i] == null ? null : c[i] > Math.max(A[i]!, B[i]!, C[i]!) ? 1 : c[i] < Math.min(A[i]!, B[i]!, C[i]!) ? -1 : 0);
      const cur = st(last);
      return cur === null ? null : { side: cur as 1 | -1 | 0, fresh: cur !== 0 && entered(st, last) };
    }, `Px vs SMA ${trip.join("/")}`, /^[▲▼] (Turned (Above|Below) 3 MAs|(Above|Below) All 3 MAs)$/);
    assert.ok(Object.keys(r.want).length >= 5);
    tally(r);
  }
  // ── Three averages lined up, shortest on top (long) or on the bottom (short); with the price beyond them where asked.
  for (const [trip, withPrice] of [[[50, 100, 200], false], [[5, 20, 50], false], [[10, 20, 50], true], [[20, 50, 100], true]] as [number[], boolean][]) {
    const r = await hold({ signal: "ma_stack", lengths: trip.join("/"), with_price: withPrice }, (c) => {
      const [A, B, C] = trip.map((n) => plainSma(c, n)), last = c.length - 1;
      const st = (i: number) => (i < 0 || A[i] == null || B[i] == null || C[i] == null ? null
        : A[i]! > B[i]! && B[i]! > C[i]! ? (!withPrice || c[i] > A[i]! ? 1 : 0) : A[i]! < B[i]! && B[i]! < C[i]! ? (!withPrice || c[i] < A[i]! ? -1 : 0) : 0);
      const cur = st(last);
      return cur === null ? null : { side: cur as 1 | -1 | 0, fresh: cur !== 0 && entered(st, last) };
    }, `SMA ${trip.join("/")} stack${withPrice ? " +Px" : ""}`, /^[▲▼] (Bullish|Bearish) Stack( Formed)?$/);
    tally(r);
  }
  // ── A combo: long while both legs hold, short while they don't; fresh where that changed within 63 bars.
  for (const [legA, legB, on] of [
    ["Px > SMA50", "SMA50 > SMA200", (c: number[], i: number, m: (n: number) => (number | null)[]) => (m(50)[i] == null || m(200)[i] == null ? null : c[i] > m(50)[i]! && m(50)[i]! > m(200)[i]!)],
    ["Px < SMA20", "SMA10 > SMA50", (c: number[], i: number, m: (n: number) => (number | null)[]) => (m(20)[i] == null || m(10)[i] == null || m(50)[i] == null ? null : !(c[i] > m(20)[i]!) && m(10)[i]! > m(50)[i]!)],
    ["SMA20 < SMA100", "Px > SMA10", (c: number[], i: number, m: (n: number) => (number | null)[]) => (m(20)[i] == null || m(100)[i] == null || m(10)[i] == null ? null : !(m(20)[i]! > m(100)[i]!) && c[i] > m(10)[i]!)],
  ] as [string, string, (c: number[], i: number, m: (n: number) => (number | null)[]) => boolean | null][]) {
    const r = await hold({ signal: "combo", leg_a: legA, leg_b: legB }, (c) => {
      const kept = new Map<number, (number | null)[]>(), m = (n: number) => kept.get(n) ?? (kept.set(n, plainSma(c, n)), kept.get(n)!), last = c.length - 1;
      const now = on(c, last, m);
      if (now === null) return null;
      let fresh = false;
      for (let i = last; i > Math.max(0, last - 63); i--) { const a = on(c, i, m), b = i >= 1 ? on(c, i - 1, m) : null; if (a === null || b === null) continue; if (a !== b) { fresh = true; break; } }
      return { side: now ? 1 : -1, fresh };
    }, `${legA} ∧ ${legB}`, /^[▲▼] Combo (Bull|Bear|On|Off)$/);
    assert.ok(Object.values(r.want).every((v) => v.side !== 0), "a combo is on or off");
    tally(r);
  }
  assert.ok(lines >= 30 && freshSeen >= 5 && standingOnly >= 5, `${lines} lines counted again, ${freshSeen} fresh and ${standingOnly} standing only`);

  // ── An average's own reading. No fresh cross: a name is listed wherever it stands, on either `cross`. The sweep
  // keeps a configuration with three turns from the length and 126 bars on, on a name with five bars past that.
  const zero = (xs: number[], start: number) => { let prev = NaN, k = 0; for (let i = 0; i < xs.length; i++) { const v = xs[i]; if (!Number.isFinite(v)) continue; if (Number.isFinite(prev) && i >= start && ((prev <= 0 && v > 0) || (prev >= 0 && v < 0))) k++; prev = v; } return k; };
  const ratio = (ma: (number | null)[], look: number) => ma.map((v, i) => (i < look || v == null || ma[i - look] == null || ma[i - look] === 0 ? NaN : v / ma[i - look]! - 1));
  const step = (xs: number[]) => xs.map((v, i) => (i < 1 || !Number.isFinite(v) || !Number.isFinite(xs[i - 1]) ? NaN : v - xs[i - 1]));
  const flips = (x: number[], ma: (number | null)[], start: number) => { let prev: boolean | null = null, k = 0; for (let i = start; i < x.length; i++) { if (ma[i] == null) continue; const above: boolean = x[i] > ma[i]! ? true : x[i] < ma[i]! ? false : prev ?? true; if (prev !== null && above !== prev) k++; prev = above; } return k; };
  let slopes = 0;
  for (const [len, look] of [[50, 5], [20, 5], [100, 12], [200, 5]]) {
    const base = { signal: "slope_curvature", length: len, slope_lookback: look };
    const kept = (c: number[]) => c.length > len + 126 + 5;
    const a = await hold({ ...base, family: "price_cross" }, (c) => { const ma = plainSma(c, len), last = c.length - 1; return kept(c) && flips(c, ma, len + 126) >= 3 ? { side: c[last] > ma[last]! ? 1 : -1, fresh: false } : null; }, `SMA(${len}) Price Cross`, /^[▲▼] (Above|Below) MA$/, false);
    const b = await hold({ ...base, family: "slope" }, (c) => { const sl = ratio(plainSma(c, len), look), last = c.length - 1; return kept(c) && zero(sl, len + 126) >= 3 ? { side: sl[last] > 0 ? 1 : -1, fresh: false } : null; }, `SMA(${len}) Slope`, /^[▲▼] Slope (Up|Down)$/, false);
    const d = await hold({ ...base, family: "curvature" }, (c) => { const cv = step(ratio(plainSma(c, len), look)), last = c.length - 1; return kept(c) && zero(cv, len + 126) >= 3 ? { side: cv[last] > 0 ? 1 : -1, fresh: false } : null; }, `SMA(${len}) Curvature`, /^[▲▼] Curvature (Up|Down)$/, false);
    for (const r of [a, b, d]) { assert.deepEqual(Object.keys(r.want).sort(), ["AAA", "BBB", "NOVOL", "SOLO", "T1"], `${len}: the names with the bars`); slopes += r.hits; }
  }
  assert.ok(slopes >= 100, `${slopes} listings of a slope, a curvature or the price's side`);
  // The line is the newest bar's: a name whose average's slope turns on that very bar is listed on the side it turned to.
  {
    const c = series.BBB.slice(), n = c.length, ma = plainSma(c, 20), before = ma[n - 2]! - ma[n - 7]!, sum19 = c.slice(n - 20, n - 1).reduce((p, q) => p + q, 0);
    // The newest close that puts the average just past where it stood five bars before, against the way it was going.
    c[n - 1] = 20 * ma[n - 6]! * (before > 0 ? 0.999 : 1.001) - sum19;
    assert.ok(c[n - 1] > 0 && before !== 0);
    series.TURN = c;
    const turned = plainSma(c, 20), now = turned[n - 1]! / turned[n - 6]! - 1;
    assert.notEqual(Math.sign(now), Math.sign(before), "the slope changed side on the newest bar");
    for (const side of ["long", "short"] as const) {
      const { hits } = await screenHits("macross", {}, { signal: "slope_curvature", length: 20, family: "slope", signal_side: side }, [{ ticker: "TURN", name: "TURN" }]);
      assert.deepEqual(hits.map((h) => `${h.subject} ${h.label}`), (now > 0) === (side === "long") ? [`TURN ${now > 0 ? "▲ Slope Up" : "▼ Slope Down"}`] : [], `the newest bar's slope, ${side}`);
    }
    delete series.TURN;
  }

  // ── An indicator against its own average: the rate of change over 12 bars, a momentum, and the price itself.
  const ind = { roc: (c: number[], p: number) => c.map((v, i) => (i < p ? NaN : v / c[i - p] - 1)), momentum: (c: number[], p: number) => c.map((v, i) => (i < p ? NaN : v - c[i - p])), price: (c: number[]) => c.slice() };
  // The average starts at the indicator's first value.
  const avgOf = (x: number[], len: number, burn: number) => x.map((_, i) => (i < burn + len - 1 ? null : x.slice(i - len + 1, i + 1).reduce((p, q) => p + q, 0) / len));
  // An indicator's average is read by its plain change over the look-back, in its turns as in its line now.
  const change = (ma: (number | null)[], look: number) => ma.map((v, i) => (i < look || v == null || ma[i - look] == null ? NaN : v - ma[i - look]!));
  for (const [kind, period, len, look, name] of [["roc", 12, 50, 5, "ROC(12)"], ["momentum", 10, 20, 3, "Momentum(10)"], ["price", 12, 34, 5, "Price"]] as ["roc" | "momentum" | "price", number, number, number, string][]) {
    const burn = kind === "price" ? 0 : period, base = { signal: "indicator_cross", ma_type: "SMA", length: len, slope_lookback: look, indicator: kind, ...(kind === "price" ? {} : { indicator_period: period }) };
    const parts = (c: number[]) => { const x = ind[kind](c, period), ma = avgOf(x, len, burn); return { x, ma, last: c.length - 1, start: len + 126 + burn, ok: c.length > len + 126 + burn + 5 }; };
    const tag = kind === "roc" ? "ROC12" : kind === "momentum" ? "MOM10" : "Px";
    const a = await hold({ ...base, family: "price_cross" }, (c) => { const q = parts(c); return q.ok && flips(q.x, q.ma, q.start) >= 3 ? { side: q.x[q.last] > q.ma[q.last]! ? 1 : -1, fresh: false } : null; },
      `${name} × SMA${len} Price Cross`, new RegExp(`^[▲▼] ${tag} (Above|Below) MA$`), false);
    // The line on the last bar is the average's plain change over the look-back, and its change's change.
    const b = await hold({ ...base, family: "slope" }, (c) => { const q = parts(c); return q.ok && zero(change(q.ma, look), q.start) >= 3 ? { side: q.ma[q.last]! - q.ma[q.last - look]! > 0 ? 1 : -1, fresh: false } : null; },
      `${name} × SMA${len} Slope`, /^[▲▼] Slope (Up|Down)$/, false);
    const d = await hold({ ...base, family: "curvature" }, (c) => { const q = parts(c), now = q.ma[q.last]! - q.ma[q.last - look]!, before = q.ma[q.last - 1]! - q.ma[q.last - 1 - look]!;
      return q.ok && zero(step(change(q.ma, look)), q.start) >= 3 ? { side: now - before > 0 ? 1 : -1, fresh: false } : null; }, `${name} × SMA${len} Curvature`, /^[▲▼] Curvature (Up|Down)$/, false);
    for (const r of [a, b, d]) assert.deepEqual(Object.keys(r.want).sort(), ["AAA", "BBB", "NOVOL", "SOLO", "T1"], `${name}: the names with the bars`);
  }
  // All three readings under one name: each name stands long or short on whichever scored best on it, never both; and the answer says so.
  for (const settings of [{ signal: "slope_curvature", family: "all" }, { signal: "indicator_cross", family: "all", indicator: "rsi", indicator_period: 14 }]) {
    const long = (await screenHits("macross", {}, { ...settings, signal_side: "long" }, list)).hits, short = (await screenHits("macross", {}, { ...settings, signal_side: "short" }, list)).hits;
    assert.deepEqual([...long, ...short].map((h) => h.subject).sort(), ["AAA", "BBB", "NOVOL", "SOLO", "T1"], JSON.stringify(settings));
    assert.ok([...long, ...short].every((h) => / (Above|Below) MA$|^[▲▼] (Slope|Curvature) (Up|Down)$/.test(h.label)));
    const sc = SCREENS.find((x) => x.key === "macross")!;
    assert.match(sc.caution!(sc.settings.parse(settings))!, /^family all: each name's line is one of three readings/);
    // An indicator's figures come worded as prices, as the page's table words them: said with the answer too.
    assert.deepEqual([sc.caution!(sc.settings.parse({ ...settings, family: "slope" })), / they are the indicator's values, not prices$/.test(sc.caution!(sc.settings.parse(settings))!)],
      settings.signal === "indicator_cross" ? ["a row's detail gives the indicator and its average with a $, as the page's table writes them: they are the indicator's values, not prices", true] : [undefined, false]);
    if (settings.signal === "indicator_cross") assert.ok([...long, ...short].every((h) => /^RSI\(14\) × SMA50 All · \$[\d.]+ vs SMA50 \$[\d.]+ · daily$/.test(h.detail)), long[0]?.detail ?? short[0]?.detail);
  }
  assert.equal(SCREENS.find((x) => x.key === "macross")!.caution!(SCREENS.find((x) => x.key === "macross")!.settings.parse({ signal: "indicator_cross", indicator: "price" })), undefined, "on the price they are prices");
  assert.equal(SCREENS.find((x) => x.key === "macross")!.caution!(SCREENS.find((x) => x.key === "macross")!.settings.parse({})), undefined);
  // Another type of average and weekly bars: other lines than the plain one on days.
  const sides = async (ask: Partial<ScreenAsk>, settings: Record<string, any>) => Object.fromEntries((await Promise.all((["long", "short"] as const).map(async (side) => (await screenHits("macross", ask, { ...settings, signal_side: side, cross: "standing" }, list)).hits.map((h) => [h.subject, `${side} ${h.detail}`])))).flat());
  const day = await sides({}, { signal: "triple_price", lengths: "10/50/100" });
  for (const [ask, settings] of [[{}, { signal: "triple_price", lengths: "10/50/100", ma_type: "HMA" }], [{ frequency: "weekly" }, { signal: "triple_price", lengths: "10/50/100" }], [{}, { signal: "ma_stack", lengths: "10/50/100" }]] as [Partial<ScreenAsk>, Record<string, any>][])
    assert.notDeepEqual(await sides(ask, settings), day, JSON.stringify([ask, settings]));
});

test("research_evaluate, MA Cross's other signals: every turn to the side asked counted again from the closes, and each record held to its bars", async () => {
  type Ask = Partial<{ frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }>;
  const e = EVALUATE.find((x) => x.key === "macross")!, sc = SCREENS.find((x) => x.key === "macross")!;
  const evalRun = async (ask: Ask, settings: Record<string, unknown>, names: string[]) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    assert.equal(sc.refuse?.(s), undefined, JSON.stringify(settings));
    const data = await RESEARCH[e.kind]({ list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[] };
    return { c, s, data, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const inRange = (t: string, preset: string) => { const start = createDateRangeFromPreset(preset).start, from = start ? axis.findIndex((d) => d >= start) : 0; return { closes: series[t].slice(from), dates: axis.slice(from) }; };
  const full = ["AAA", "BBB", "T1"];
  let counted = 0;
  const check = async (ask: Ask, settings: Record<string, any>, firedOf: (c: number[], side: "long" | "short") => number[], names = full) => {
    const r = await evalRun(ask, settings, names);
    for (const t of names) {
      const { closes: c, dates } = inRange(t, r.c.period), fired = firedOf(c, r.c.side);
      holdRecord(r.row(t), recountRecord(c, dates, fired, r.c.side, r.c.targetPct, r.c.minHold), `macross ${JSON.stringify([ask, settings])} ${t}`);
      counted += r.row(t).signals;
    }
    return r;
  };
  // ── Three averages. A signal is the bar the state turns to the side asked, from the longest length and 5 bars on.
  const turnsTo = (st: (i: number) => number | null, n: number, start: number, side: "long" | "short") => {
    const out: number[] = [];
    let prev: number | null = null;
    for (let i = start; i < n; i++) { const s = st(i); if (s === null) continue; if (prev !== null && s !== prev && s === (side === "long" ? 1 : -1)) out.push(i); prev = s; }
    return out;
  };
  for (const [ask, settings, trip] of [
    [{}, { signal: "triple_price" }, [50, 100, 200]], [{ side: "short" as const }, { signal: "triple_price", lengths: "5/20/50" }, [5, 20, 50]], [{ period: "5y", minHold: 15, targetPct: 3 }, { signal: "triple_price", lengths: "10/50/100" }, [10, 50, 100]],
  ] as [Ask, Record<string, any>, number[]][])
    await check(ask, settings, (c, side) => { const [A, B, C] = trip.map((n) => plainSma(c, n)); return turnsTo((i) => (A[i] == null || B[i] == null || C[i] == null ? null : c[i] > Math.max(A[i]!, B[i]!, C[i]!) ? 1 : c[i] < Math.min(A[i]!, B[i]!, C[i]!) ? -1 : 0), c.length, trip[2] + 5, side); });
  for (const [ask, settings, trip, withPrice] of [
    [{}, { signal: "ma_stack" }, [50, 100, 200], false], [{ side: "short" as const }, { signal: "ma_stack", lengths: "5/20/50", with_price: true }, [5, 20, 50], true], [{ period: "all" }, { signal: "ma_stack", lengths: "10/20/50", with_price: true }, [10, 20, 50], true],
    [{ minHold: 10 }, { signal: "ma_stack", lengths: "20/50/100" }, [20, 50, 100], false],
  ] as [Ask, Record<string, any>, number[], boolean][])
    await check(ask, settings, (c, side) => { const [A, B, C] = trip.map((n) => plainSma(c, n));
      return turnsTo((i) => (A[i] == null || B[i] == null || C[i] == null ? null : A[i]! > B[i]! && B[i]! > C[i]! ? (!withPrice || c[i] > A[i]! ? 1 : 0) : A[i]! < B[i]! && B[i]! < C[i]! ? (!withPrice || c[i] < A[i]! ? -1 : 0) : 0), c.length, trip[2] + 5, side); });
  // With the price asked beyond the averages there are other signals than without.
  const stackDates = async (with_price: boolean) => JSON.stringify((await evalRun({}, { signal: "ma_stack", lengths: "5/20/50", with_price }, ["AAA"])).row("AAA").record.map((x: any) => x.date));
  assert.notEqual(await stackDates(true), await stackDates(false));

  // ── A combo: long is the bar both legs become true, short the bar they stop being. A leg's burn-in is its
  // longest length × 1.25 and its square root; a signal needs the longer leg's and 5 bars.
  const burn = (len: number) => Math.ceil(len * 1.25) + Math.ceil(Math.sqrt(len));
  const onOff = (on: (i: number) => boolean | null, n: number, start: number, side: "long" | "short") => {
    const out: number[] = [];
    let prev: boolean | null = null;
    for (let i = start; i < n; i++) { const now = on(i); if (now === null) continue; if (prev !== null && now !== prev && (side === "long" ? now : !now)) out.push(i); prev = now; }
    return out;
  };
  for (const [ask, settings, longest, on] of [
    [{}, { signal: "combo" }, 200, (c: number[], m: (n: number) => (number | null)[]) => (i: number) => (m(50)[i] == null || m(200)[i] == null ? null : c[i] > m(50)[i]! && m(50)[i]! > m(200)[i]!)],
    [{ side: "short" as const }, { signal: "combo" }, 200, (c: number[], m: (n: number) => (number | null)[]) => (i: number) => (m(50)[i] == null || m(200)[i] == null ? null : c[i] > m(50)[i]! && m(50)[i]! > m(200)[i]!)],
    [{ period: "5y", minHold: 8 }, { signal: "combo", leg_a: "Px < SMA20", leg_b: "SMA10 > SMA50" }, 50, (c: number[], m: (n: number) => (number | null)[]) => (i: number) => (m(20)[i] == null || m(10)[i] == null || m(50)[i] == null ? null : !(c[i] > m(20)[i]!) && m(10)[i]! > m(50)[i]!)],
    [{ side: "short" as const, targetPct: 8 }, { signal: "combo", leg_a: "SMA20 < SMA100", leg_b: "Px > SMA10" }, 100, (c: number[], m: (n: number) => (number | null)[]) => (i: number) => (m(20)[i] == null || m(100)[i] == null || m(10)[i] == null ? null : !(m(20)[i]! > m(100)[i]!) && c[i] > m(10)[i]!)],
  ] as [Ask, Record<string, any>, number, (c: number[], m: (n: number) => (number | null)[]) => (i: number) => boolean | null][])
    await check(ask, settings, (c, side) => { const kept = new Map<number, (number | null)[]>(), m = (n: number) => kept.get(n) ?? (kept.set(n, plainSma(c, n)), kept.get(n)!); return onOff(on(c, m), c.length, burn(longest) + 5, side); });

  // ── An average's own turns, from its length and 5 bars on: the price crossing it, its slope turning (the average
  // over the average `slope_lookback` bars before, less one, going over or under nought), and that slope's change turning.
  const ratio = (ma: (number | null)[], look: number) => ma.map((v, i) => (i < look || v == null || ma[i - look] == null || ma[i - look] === 0 ? NaN : v / ma[i - look]! - 1));
  const step = (xs: number[]) => xs.map((v, i) => (i < 1 || !Number.isFinite(v) || !Number.isFinite(xs[i - 1]) ? NaN : v - xs[i - 1]));
  const zeroAt = (xs: number[], start: number, up: boolean) => { const out: number[] = []; let prev = NaN; for (let i = 0; i < xs.length; i++) { const v = xs[i]; if (!Number.isFinite(v)) continue; if (Number.isFinite(prev) && i >= start && (up ? prev <= 0 && v > 0 : prev >= 0 && v < 0)) out.push(i); prev = v; } return out; };
  const flipAt = (x: number[], ma: (number | null)[], start: number, up: boolean) => { const out: number[] = []; let prev: boolean | null = null; for (let i = start; i < x.length; i++) { if (ma[i] == null) continue; const above: boolean = x[i] > ma[i]! ? true : x[i] < ma[i]! ? false : prev ?? true; if (prev !== null && above !== prev && above === up) out.push(i); prev = above; } return out; };
  const merged = (...lists: number[][]) => [...new Set(lists.flat())].sort((p, q) => p - q);
  // An indicator's average is read by its plain change (it crosses nought, where a ratio means nothing).
  const change = (ma: (number | null)[], look: number) => ma.map((v, i) => (i < look || v == null || ma[i - look] == null ? NaN : v - ma[i - look]!));
  const family = (x: number[], ma: (number | null)[], look: number, start: number, fam: string, side: "long" | "short", slope: (ma: (number | null)[], look: number) => number[] = ratio) => {
    const up = side === "long", sl = slope(ma, look);
    return merged(fam === "price_cross" || fam === "all" ? flipAt(x, ma, start, up) : [], fam === "slope" || fam === "all" ? zeroAt(sl, start, up) : [], fam === "curvature" || fam === "all" ? zeroAt(step(sl), start, up) : []);
  };
  for (const [ask, settings] of [
    [{}, { signal: "slope_curvature" }], [{ side: "short" as const }, { signal: "slope_curvature", length: 20, family: "slope", slope_lookback: 12 }], [{ period: "5y" }, { signal: "slope_curvature", length: 100, family: "curvature" }],
    [{ side: "short" as const, minHold: 5 }, { signal: "slope_curvature", length: 34, family: "price_cross" }], [{ minHold: 10 }, { signal: "slope_curvature", length: 50, family: "all" }], [{ side: "short" as const }, { signal: "slope_curvature", length: 20, family: "all", slope_lookback: 3 }],
  ] as [Ask, Record<string, any>][]) {
    const s = sc.settings.parse(settings) as Record<string, any>;
    await check(ask, settings, (c, side) => family(c, plainSma(c, s.length), s.slope_lookback, s.length + 5, s.family, side));
  }
  // All is the three families' turns together, each bar once.
  {
    const one = async (fam: string) => (await evalRun({}, { signal: "slope_curvature", length: 50, family: fam }, ["AAA"])).row("AAA").record.map((x: any) => x.date) as string[];
    const [all, a, b, d] = await Promise.all(["all", "price_cross", "slope", "curvature"].map(one));
    assert.deepEqual(all, [...new Set([...a, ...b, ...d])].sort());
    assert.ok(all.length > Math.max(a.length, b.length, d.length) && a.length > 5 && b.length > 5 && d.length > 5);
  }

  // ── An indicator against its own average (which starts at the indicator's first value), from the average's
  // length, the indicator's period and 5 bars on.
  const roc = (c: number[], p: number) => c.map((v, i) => (i < p ? NaN : v / c[i - p] - 1)), mom = (c: number[], p: number) => c.map((v, i) => (i < p ? NaN : v - c[i - p]));
  const avgOf = (x: number[], len: number, burnIn: number) => x.map((_, i) => (i < burnIn + len - 1 ? null : x.slice(i - len + 1, i + 1).reduce((p, q) => p + q, 0) / len));
  for (const [ask, settings, of] of [
    [{}, { signal: "indicator_cross", family: "price_cross" }, roc], [{ side: "short" as const }, { signal: "indicator_cross", family: "price_cross", length: 20, indicator_period: 20 }, roc],
    [{ period: "5y" }, { signal: "indicator_cross", family: "price_cross", indicator: "momentum", indicator_period: 10, length: 34 }, mom], [{}, { signal: "indicator_cross" }, roc],
    [{ side: "short" as const, minHold: 5 }, { signal: "indicator_cross", family: "curvature", indicator: "momentum", indicator_period: 10, length: 20, slope_lookback: 3 }, mom], [{}, { signal: "indicator_cross", family: "all", length: 20 }, roc],
    [{ side: "short" as const }, { signal: "indicator_cross", family: "slope", length: 100, slope_lookback: 10 }, roc], [{}, { signal: "indicator_cross", family: "slope", indicator: "momentum", indicator_period: 20, length: 34 }, mom], [{}, { signal: "indicator_cross", family: "curvature", length: 50 }, roc],
  ] as [Ask, Record<string, any>, (c: number[], p: number) => number[]][]) {
    const s = sc.settings.parse(settings) as Record<string, any>;
    await check(ask, settings, (c, side) => { const x = of(c, s.indicator_period); return family(x, avgOf(x, s.length, s.indicator_period), s.slope_lookback, s.length + s.indicator_period + 5, s.family, side, change); });
  }
  // On the price itself an indicator's average is the price's own: the same crossings and the same slope turns as the
  // average's own (a ratio and a change turn on the same bars above nought). Its curvature is the change's change.
  for (const fam of ["price_cross", "slope"]) {
    const own = (await evalRun({}, { signal: "slope_curvature", length: 34, family: fam }, ["AAA"])).row("AAA"), onPrice = (await evalRun({}, { signal: "indicator_cross", indicator: "price", length: 34, family: fam }, ["AAA"])).row("AAA");
    assert.deepEqual(onPrice.record.map((x: any) => x.date), own.record.map((x: any) => x.date), fam);
    assert.ok(own.signals > 10);
  }
  await check({}, { signal: "indicator_cross", indicator: "price", length: 34, family: "curvature" }, (c, side) => family(c, plainSma(c, 34), 5, 34 + 5, "curvature", side, change));
  assert.ok(counted >= 1800, `${counted} signals counted again`);

  // Why an indicator's slope is its plain change (fixed 2026-12-27: it was read as a ratio, the average over the
  // average some bars before, less one). Under nought a ratio is the wrong way round: on these closes a rate of
  // change's average is under nought on hundreds of bars, and on each of them the two readings disagree, so the
  // ratio's turns were not the average's.
  {
    const { closes: c } = inRange("AAA", "10y"), x = roc(c, 12), ma = avgOf(x, 50, 12), byRatio = ratio(ma, 5), plain = change(ma, 5);
    const under = ma.map((v, i) => (v != null && v < 0 && ma[i - 5] != null && ma[i - 5]! < 0 && plain[i] !== 0 ? i : -1)).filter((i) => i >= 0);
    assert.ok(under.length > 200 && under.every((i) => Math.sign(byRatio[i]) === -Math.sign(plain[i])), `${under.length} bars under nought, each read the other way by a ratio`);
    assert.notDeepEqual(zeroAt(byRatio, 67, true), zeroAt(plain, 67, true));
    // The run's turns are the plain change's (held figure for figure above), and not the ratio's.
    const row = (await evalRun({}, { signal: "indicator_cross", family: "slope" }, ["AAA"])).row("AAA"), dates = inRange("AAA", "10y").dates;
    assert.deepEqual(row.record.map((r: any) => r.date), zeroAt(plain, 67, true).map((i) => dates[i]));
    assert.notDeepEqual(row.record.map((r: any) => r.date), zeroAt(byRatio, 67, true).map((i) => dates[i]));
  }
  // A name with too little history has no record; weekly bars and another type are other records.
  const short = await evalRun({}, { signal: "triple_price" }, ["AAA", "NEW"]);
  assert.deepEqual(short.data.rows.filter((x) => x.none).map((x) => x.ticker), ["NEW"]);
  const dayRow = (await evalRun({}, { signal: "triple_price", lengths: "5/20/50" }, ["AAA"])).row("AAA");
  const wk = (await evalRun({ frequency: "weekly" }, { signal: "triple_price", lengths: "5/20/50" }, ["AAA"])).row("AAA"), ema = (await evalRun({}, { signal: "triple_price", lengths: "5/20/50", ma_type: "EMA" }, ["AAA"])).row("AAA");
  assert.ok(wk.bars < dayRow.bars / 4 && wk.signals >= 3 && ema.signals >= 5 && JSON.stringify(ema.record.map((x: any) => x.date)) !== JSON.stringify(dayRow.record.map((x: any) => x.date)), `${wk.signals} weekly and ${ema.signals} EMA signals`);
});

test("MA Cross on a metric and on projected bars: signals read on the metric, or against weekly averages carried onto the days, and what followed on the price", async () => {
  const e = EVALUATE.find((x) => x.key === "macross")!, sc = SCREENS.find((x) => x.key === "macross")!, op = OPT[0];
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from), priceOf = (t: string) => series[t].slice(from);
  const evalRun = async (ask: Record<string, any>, settings: Record<string, unknown>, names: string[]) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    assert.equal(sc.refuse?.(s), undefined, JSON.stringify(settings));
    const data = await RESEARCH[e.kind]({ list: names.map((ticker) => ({ ticker, name: ticker })), datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[] };
    return { c, s, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const optRun = async (frequency: string, settings: Record<string, unknown>, ticker = "AAA", top = 200) => {
    const s = op.settings.parse(settings) as Record<string, unknown>;
    assert.equal(op.refuse?.(s as never), undefined, JSON.stringify(settings));
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, s as never)));
    return (await run({ ...spec, list: [{ ticker, name: ticker }], datePreset: "10y", top })).rows[0];
  };
  /** The bars a series changes side of its average, from `start` on: [to above, to below]. */
  const sidesAt = (x: number[], ma: (number | null)[], start: number) => {
    const up: number[] = [], down: number[] = [];
    let prev: boolean | null = null;
    for (let i = start; i < x.length; i++) { if (ma[i] == null) continue; const above = x[i] > ma[i]!; if (prev !== null && above !== prev) (above ? up : down).push(i); prev = above; }
    return [up, down];
  };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const names = ["AAA", "BBB", "T1"];

  // ── A metric as the input series. Evaluate: each bar the metric crossed its own average, and the price's return after it.
  let onMetric = 0;
  for (const [ask, settings] of [[{}, { signal: "price_cross", length: 20, metric: "P/FFO LTM" }], [{ side: "short", minHold: 5 }, { signal: "price_cross", length: 50, metric: "P/FFO LTM" }], [{}, { fast: 10, slow: 50, metric: "P/FFO LTM" }]] as [Record<string, any>, Record<string, any>][]) {
    const r = await evalRun(ask, settings, names);
    for (const t of names) {
      const m = metricOf(t), px = priceOf(t), cross = settings.signal === "price_cross";
      const fast = cross ? m : plainSma(m, r.s.fast).map((v) => v ?? NaN), slow = plainSma(m, cross ? r.s.length : r.s.slow), [up, down] = sidesAt(fast, slow.map((v, i) => (Number.isFinite(fast[i]) ? v : null)), (cross ? r.s.length : r.s.slow) + 5);
      holdRecord(r.row(t), recountRecord(px, dates, r.c.side === "long" ? up : down, r.c.side, r.c.targetPct, r.c.minHold), `macross on a metric ${JSON.stringify([ask, settings])} ${t}`);
      onMetric += r.row(t).signals;
    }
    // Not the price's own crossings: the same configuration on the price is another record.
    const { metric: _m, ...onPrice } = settings;
    assert.notDeepEqual((await evalRun(ask, onPrice, ["AAA"])).row("AAA").record.map((x: any) => x.date), r.row("AAA").record.map((x: any) => x.date));
  }
  assert.ok(onMetric >= 150, `${onMetric} crossings of a metric counted again`);
  // The price by any of its names is the price; another metric is another record.
  const closeDates = async (metric?: string) => (await evalRun({}, { signal: "price_cross", length: 20, ...(metric ? { metric } : {}) }, ["AAA"])).row("AAA").record.map((x: any) => x.date);
  assert.deepEqual([await closeDates("close"), await closeDates("Close"), await closeDates("price")], [await closeDates(), await closeDates(), await closeDates()]);
  assert.notDeepEqual(await closeDates("Dividend Yield"), await closeDates("P/FFO LTM"));
  // A name that doesn't carry the metric has no record.
  assert.deepEqual((await evalRun({}, { signal: "price_cross", metric: "No Such Metric" }, ["AAA"])).row("AAA").none, true);

  // Optimize on the metric: each configuration's crossings from its length and 126 bars on, and a side's average
  // return to a month on: the price's, 21 bars after the bar the metric crossed.
  const om = await optRun("daily", { signal: "price_cross", ma_types: "SMA", metric: "P/FFO LTM" });
  assert.equal(om.swept, 100);
  let checked = 0;
  for (const c of om.configs.filter((_: any, k: number) => k % 9 === 0)) {
    const len = Number(/^Price × SMA (\d+)$/.exec(c.label)![1]), m = metricOf("AAA"), px = priceOf("AAA"), [up, down] = sidesAt(m, plainSma(m, len), len + 126);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.signals]), [["price_above", up.length], ["price_below", down.length]], c.label);
    for (const [k, at] of [up, down].entries()) {
      const after = at.filter((i) => i + 21 < px.length).map((i) => px[i + 21] / px[i] - 1);
      if (after.length) { near(c.sides[k].summary.avgReturn["1M"], mean(after), `${c.label} ${c.sides[k].side}: the price's return a month on`); checked++; }
    }
  }
  assert.ok(checked >= 10, `${checked} sides' returns held to the price`);
  const noMetric = await optRun("daily", { signal: "price_cross", ma_types: "SMA", metric: "No Such Metric" });
  assert.deepEqual([noMetric.none, noMetric.why], [true, 'no "No Such Metric" on this name, or under a year of it']);
  assert.match(op.allSkipped!(op.settings.parse({ metric: "No Such Metric" })), /^no name asked for could be read on "No Such Metric"/);
  // On the price a name with too little history is just that: no reason about a metric.
  const young = await optRun("daily", { signal: "price_cross", ma_types: "SMA" }, "NEW");
  assert.deepEqual([young.none, "why" in young], [true, false]);

  // Screen on the metric: where the metric stands against its average now; the card says which series it read.
  const list = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  for (const len of [20, 100]) {
    const want = Object.fromEntries(list.map((x) => { const m = metricOf(x.ticker), ma = plainSma(m, len); return [x.ticker, m.at(-1)! > ma.at(-1)! ? "long" : "short"]; }));
    for (const side of ["long", "short"] as const) {
      const { hits, spec } = await screenHits("macross", {}, { signal: "price_cross", length: len, metric: "P/FFO LTM", signal_side: side, cross: "standing" }, list);
      assert.deepEqual(hits.map((h) => h.subject).sort(), list.map((x) => x.ticker).filter((t) => want[t] === side).sort(), `P/FFO LTM against its ${len}-bar average, ${side}`);
      assert.ok(hits.every((h) => h.detail.startsWith(`Price × SMA ${len} on P/FFO LTM · `) && !h.detail.includes("$") && h.key.startsWith("P/FFO LTM|")), hits[0]?.detail);
      assert.deepEqual([spec.metric, spec.settings.inputSelection], ["P/FFO LTM", { kind: "workbook", metric: "P/FFO LTM" }]);
    }
  }
  const plain = (await screenHits("macross", {}, { signal: "price_cross", length: 20, cross: "standing" }, list)).spec;
  assert.deepEqual(["metric" in plain, plain.settings.inputSelection], [false, { kind: "close", series: "close" }]);

  // ── Projected bars. The averages are read on finished weeks' closes and carried onto the days from each week's
  // last bar on; the signal is the daily close against that. A week counts once no weekday is left in it.
  const weekOf = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`) / 864e5; return Math.floor((t + 3) / 7); };
  const weekEnds = (ds: string[]) => {
    const ends: number[] = [];
    for (let i = 0; i < ds.length; i++) if (i === ds.length - 1 || weekOf(ds[i + 1]) !== weekOf(ds[i])) ends.push(i);
    const last = ds.at(-1)!, today = new Date().toISOString().slice(0, 10);
    if (weekOf(today) === weekOf(last) && new Date(`${last}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
    return ends;
  };
  assert.equal(weekOf("2026-12-21"), weekOf("2026-12-27"), "a week runs Monday to Sunday"); assert.notEqual(weekOf("2026-12-27"), weekOf("2026-12-28"));
  const projected = (px: number[], len: number) => {
    const ends = weekEnds(dates), wk = ends.map((i) => px[i]), ma = plainSma(wk, len), out: (number | null)[] = px.map(() => null);
    let k = -1;
    for (let a = 0; a < px.length; a++) { while (k + 1 < ends.length && ends[k + 1] <= a) k++; if (k >= 0) out[a] = ma[k]; }
    return out;
  };
  let onWeeks = 0;
  for (const [ask, settings] of [[{}, { signal: "price_cross", length: 10 }], [{ side: "short", minHold: 5 }, { signal: "price_cross", length: 30 }], [{}, { signal: "price_cross", length: 4 }]] as [Record<string, any>, Record<string, any>][]) {
    const r = await evalRun({ ...ask, frequency: "weekly_on_daily" }, settings, names);
    for (const t of names) {
      const px = priceOf(t), [up, down] = sidesAt(px, projected(px, r.s.length), r.s.length + 5);
      assert.equal(r.row(t).bars, px.length, "daily bars");
      holdRecord(r.row(t), recountRecord(px, dates, r.c.side === "long" ? up : down, r.c.side, r.c.targetPct, r.c.minHold), `macross W/D ${JSON.stringify([ask, settings])} ${t}`);
      onWeeks += r.row(t).signals;
    }
  }
  assert.ok(onWeeks >= 150, `${onWeeks} crossings of a weekly average on daily bars counted again`);
  // Optimize: a length is in weeks, and a configuration starts five days a week of it (21 at least) and 126 bars in.
  const ow = await optRun("weekly_on_daily", { signal: "price_cross", ma_types: "SMA" });
  let sweptW = 0;
  for (const c of ow.configs.filter((_: any, k: number) => k % 7 === 0)) {
    const len = Number(/^Price × SMA (\d+)$/.exec(c.label)![1]), px = priceOf("AAA"), [up, down] = sidesAt(px, projected(px, len), Math.max(len * 5, 21) + 126);
    assert.deepEqual(c.sides.map((x: any) => [x.side, x.signals]), [["price_above", up.length], ["price_below", down.length]], `W/D ${c.label}`);
    sweptW++;
  }
  assert.ok(sweptW >= 6 && ow.bars === priceOf("AAA").length, `${sweptW} configurations on ${ow.bars} daily bars`);
  // Other bars are other runs: weekly averages carried onto days are neither the daily nor the weekly run, nor the monthly projection.
  const first = (r: any) => JSON.stringify(r.configs.map((c: any) => [c.label, c.sides.map((x: any) => x.signals)]).sort());
  const od = await optRun("daily", { signal: "price_cross", ma_types: "SMA" }), owk = await optRun("weekly", { signal: "price_cross", ma_types: "SMA" }), omd = await optRun("monthly_on_daily", { signal: "price_cross", ma_types: "SMA" });
  assert.equal(new Set([first(ow), first(od), first(owk), first(omd)]).size, 4);
  assert.ok(omd.bars === od.bars && owk.bars < od.bars / 4, "projected runs keep the daily bars");
  // Screen: where the close stands against the newest finished week's average.
  for (const len of [10, 40]) {
    const want = Object.fromEntries(list.map((x) => { const px = priceOf(x.ticker), ma = projected(px, len); return [x.ticker, px.at(-1)! > ma.at(-1)! ? "long" : "short"]; }));
    for (const side of ["long", "short"] as const) {
      const { hits, spec } = await screenHits("macross", { frequency: "weekly_on_daily" }, { signal: "price_cross", length: len, signal_side: side, cross: "standing" }, list);
      assert.deepEqual(hits.map((h) => h.subject).sort(), list.map((x) => x.ticker).filter((t) => want[t] === side).sort(), `W/D against a ${len}-week average, ${side}`);
      assert.ok(hits.every((h) => h.detail.endsWith(" · weekly→daily")), hits[0]?.detail);
      assert.deepEqual([spec.settings.frequency, spec.settings.timeframeMode], ["weekly_on_daily", "daily"]);
    }
  }
  // The bars each entry offers are the page's Frequency buttons, in their order.
  const page = fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8");
  assert.ok(page.includes('{["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"].map((t) => ('));
  assert.deepEqual([op.frequencies, sc.frequencies], [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]]);
});

test("an average's slope: the ratio less one above nought as it always was, the right way round under nought, and an indicator's average by its plain change", async () => {
  const sw = await import("@/lib/maSweep");
  // Above nought, where a price's average is: the old ratio to the bit, on every bar.
  const px = series.AAA.slice(-600), ma = plainSma(px, 20);
  for (const look of [1, 5, 12]) assert.deepEqual(sw.slopeSeries(ma, look, "relative"), sw.rocSeries(ma, look), `look-back ${look}`);
  assert.deepEqual(sw.detectSlopeCurvatureSignals(px, ma, 5, ["slope_up", "slope_down", "accel_up", "accel_down"], 30), sw.detectSlopeCurvatureSignals(px, ma, 5, ["slope_up", "slope_down", "accel_up", "accel_down"], 30, "relative"), "relative is what is read unless asked");
  // Under nought: a rising average has a rising slope. The plain ratio said the opposite on every bar.
  const neg = [-10, -9, -8, -9, -10, -8, -8, -7];
  assert.deepEqual(sw.slopeSeries(neg, 1, "relative").map(Math.sign), [NaN, 1, 1, -1, -1, 1, 0, 1]);
  assert.deepEqual(sw.rocSeries(neg, 1).map(Math.sign), [NaN, -1, -1, 1, 1, -1, 0, -1]);
  assert.deepEqual(sw.slopeSeries(neg, 1, "change"), [NaN, 1, 1, -1, -1, 2, 0, 1]);
  near(sw.slopeAt(neg, 1, 1, "relative"), 0.1, "a tenth up from ten under"); near(sw.slopeAt([10, 11], 1, 1, "relative"), 0.1, "a tenth up from ten over");
  // No reading from a missing value, before the look-back, or (relative) from nought; a change from nought is a change.
  assert.deepEqual([sw.slopeAt([null, 5], 1, 1, "relative"), sw.slopeAt([5, null], 1, 1, "change"), sw.slopeAt([5, 6], 0, 1, "change"), sw.slopeAt([0, 6], 1, 1, "relative"), sw.slopeAt([0, 6], 1, 1, "change"), sw.slopeAt([NaN, 6], 1, 1, "change")], [NaN, NaN, NaN, NaN, 6, NaN]);
  assert.deepEqual(sw.slopeSeries(neg, 0, "change").every(Number.isNaN), true);
  // The turns of an average that crosses nought, as an indicator's does: counted on its plain change. It turns up
  // at bar 3 (under nought) and down at bar 6 (over it); a ratio put a down turn at 3 and an up turn at 8, where it falls.
  const wave = [-0.03, -0.04, -0.05, -0.04, -0.01, 0.02, 0.01, -0.01, -0.03];
  const turnsOf = (measure: "relative" | "change") => { const d = sw.detectSlopeCurvatureSignals(wave, wave, 1, ["slope_up", "slope_down"], 0, measure); return [d.slope_up, d.slope_down]; };
  assert.deepEqual(turnsOf("change"), [[3], [6]]);
  assert.deepEqual(turnsOf("relative"), [[3], [6]], "the relative measure carries the earlier value's sign, so it turns on the same bars here");
  assert.deepEqual([sw.findZeroCrossings(sw.rocSeries(wave, 1), "up"), sw.findZeroCrossings(sw.rocSeries(wave, 1), "down")], [[8], [3]], "what the ratio counted");
  // Curvature on the change is the change's change; a start bar is kept.
  const acc = sw.detectSlopeCurvatureSignals(wave, wave, 1, ["accel_up", "accel_down"], 0, "change");
  const dd = wave.map((v, i) => (i < 2 ? NaN : v - 2 * wave[i - 1] + wave[i - 2]));
  const ups: number[] = [], downs: number[] = []; let prev = NaN;
  for (let i = 0; i < dd.length; i++) { const v = dd[i]; if (!Number.isFinite(v)) continue; if (Number.isFinite(prev)) { if (prev <= 0 && v > 0) ups.push(i); if (prev >= 0 && v < 0) downs.push(i); } prev = v; }
  assert.deepEqual([acc.accel_up, acc.accel_down], [ups, downs]);
  assert.ok(ups.length + downs.length >= 2);
  assert.deepEqual(sw.detectSlopeCurvatureSignals(wave, wave, 1, ["slope_up", "slope_down"], 4, "change").slope_up, []);
  // Each reader names its measure: an indicator's turns (the sweep and Evaluate) on the change, like its line now.
  const sweep = fs.readFileSync("client/src/lib/maSweep.ts", "utf8"), ev = fs.readFileSync("client/src/lib/maCrossEvaluate.ts", "utf8");
  for (const [src, line] of [[sweep, 'detectSlopeCurvatureSignals(indSeries, maArr, slopeLookback, famSignals, start, "change");'], [ev, 'detectSlopeCurvatureSignals(indSeries, indMA, slopeLookback, famSignals, start, "change");'],
    [sweep, 'const d = slopeAt(indMA, last, slopeLookback, "change");'], [sweep, 'const s = slopeAt(maArr, last, slopeLookback, "relative");'], [sweep, 'const d1 = slopeAt(indMA, last, slopeLookback, "change");'], [sweep, 'const d2 = slopeAt(indMA, last - 1, slopeLookback, "change");'],
    [sweep, 'const s1 = slopeAt(maArr, last, slopeLookback, "relative");'], [sweep, 'const s2 = slopeAt(maArr, last - 1, slopeLookback, "relative");'], [sweep, "detectSlopeCurvatureSignals(sigPrices, maArr, slopeLookback, famSignals, start);"], [ev, "detectSlopeCurvatureSignals(workClose, maArr, slopeLookback, famSignals, start);"],
    [sweep, "const slope = slopeSeries(ma, slopeLookback, measure);"]] as [string, string][]) assert.ok(src.includes(line), line);
});

test("MA Cross on pairs and on the names as one basket: the ratio's and the index's own crossings counted again, on each of the four runs", async () => {
  const e = EVALUATE.find((x) => x.key === "macross")!, sc = SCREENS.find((x) => x.key === "macross")!, op = OPT[0];
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const priceOf = (t: string) => series[t].slice(from);
  /** A pair as one series: the price of A over the price of B. */
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]);
  const indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const sidesAt = (x: number[], ma: (number | null)[], start: number) => {
    const up: number[] = [], down: number[] = [];
    let prev: boolean | null = null;
    for (let i = start; i < x.length; i++) { if (ma[i] == null) continue; const above = x[i] > ma[i]!; if (prev !== null && above !== prev) (above ? up : down).push(i); prev = above; }
    return [up, down];
  };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1";

  // What a run is handed for each: a pair by its label with its legs, a basket as one row, as the page's own
  // buildRunList makes them; and the page's basket definition with no weighting given.
  assert.deepEqual(subjectMetas(pairsOf("AAA/BBB", "T1/SOLO")), [{ ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }, { ticker: "T1/SOLO", name: "T1/SOLO", pairA: "T1", pairB: "SOLO" }]);
  assert.deepEqual(subjectMetas(basketOf(...BASKET)), [{ ticker: basketRow, name: basketRow }]);
  assert.equal(subjectMetas({ kind: "names" }), null);
  assert.deepEqual((basketOf(...BASKET) as { def: unknown }).def, buildBasketOhlc(BASKET, []), "the page's own definition of a combined basket");
  const page = fs.readFileSync("client/src/pages/MACrossoverOptimizer.tsx", "utf8");
  for (const line of ["list = pairCombo.pairs.map((d: any) => ({ ticker: d.label, name: d.label, pairA: d.a, pairB: d.b }));", "const def = buildBasketOhlc(basketTickers, baskets);", "list = [{ ticker: `BASKET:${def.name}`, name: `BASKET:${def.name}` }];",
    'mode === "pair" || mode === "pairCombo" ? ["daily"] : undefined);', 'const runOnPriceMode = mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketMode === "combined");']) assert.ok(page.includes(line), line);
  assert.equal(fs.readFileSync("client/src/lib/usePairComboPicker.tsx", "utf8").includes("const label = `${a}/${b}`;"), true, "a pair's label on the page");

  // ── Optimize. Each configuration's crossings of the series' own average, from its length and 126 bars on, and a
  // side's average return a month on: the ratio's, or the index's.
  const optRun = async (subject: Subject, settings: Record<string, unknown> = { signal: "price_cross", ma_types: "SMA" }) => {
    const s = op.settings.parse(settings) as Record<string, unknown>;
    assert.equal(op.refuse?.(s as never), undefined);
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, s as never, subject)));
    return { spec, rows: (await run({ ...spec, list: subjectMetas(subject), datePreset: "10y", top: 200 })).rows as any[] };
  };
  const holdSweep = (row: any, x: number[], what: string) => {
    assert.deepEqual([row.swept, row.bars, row.from, row.to], [100, x.length, dates[0], dates.at(-1)], what);
    let sides = 0;
    for (const c of row.configs.filter((_: any, k: number) => k % 9 === 0)) {
      const len = Number(/^Price × SMA (\d+)$/.exec(c.label)![1]), [up, down] = sidesAt(x, plainSma(x, len), len + 126);
      assert.deepEqual(c.sides.map((y: any) => [y.side, y.signals]), [["price_above", up.length], ["price_below", down.length]], `${what} ${c.label}`);
      for (const [k, at] of [up, down].entries()) {
        const after = at.filter((i) => i + 21 < x.length).map((i) => x[i + 21] / x[i] - 1);
        if (after.length) { near(c.sides[k].summary.avgReturn["1M"], mean(after), `${what} ${c.label} ${c.sides[k].side}: the series' own return a month on`); sides++; }
      }
    }
    assert.ok(sides >= 10, `${what}: ${sides} sides' returns held to the series`);
  };
  const onPairs = await optRun(pairsOf("AAA/BBB", "BBB/AAA", "T1/SOLO", "AAA/NEW", "AAA/GONE", "T1/T2"));
  assert.deepEqual([onPairs.spec.settings.mode, "combinedBasket" in onPairs.spec, onPairs.spec.settings.frequency], ["pairCombo", false, "daily"]);
  assert.deepEqual(onPairs.rows.map((r) => [r.ticker, !!r.none]), [["AAA/BBB", false], ["BBB/AAA", false], ["T1/SOLO", false], ["AAA/NEW", true], ["AAA/GONE", true], ["T1/T2", false]], "a leg with under a year of days, or no prices, is no pair");
  holdSweep(onPairs.rows[0], ratioOf("AAA", "BBB"), "AAA/BBB");
  holdSweep(onPairs.rows[1], ratioOf("BBB", "AAA"), "BBB/AAA");
  holdSweep(onPairs.rows[2], ratioOf("T1", "SOLO"), "T1/SOLO");
  // The ratio, not either leg: neither leg's own run has the pair's crossings.
  const legs = await run({ ...JSON.parse(JSON.stringify(op.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, op.settings.parse({ signal: "price_cross", ma_types: "SMA" }) as never))), list: [{ ticker: "AAA", name: "AAA" }, { ticker: "BBB", name: "BBB" }], datePreset: "10y", top: 200 });
  const counts = (r: any) => JSON.stringify(r.configs.map((c: any) => [c.label, c.sides.map((y: any) => y.signals)]).sort());
  assert.equal(new Set([counts(onPairs.rows[0]), counts(onPairs.rows[1]), counts(legs.rows[0]), counts(legs.rows[1])]).size, 4);
  // A pair of two names with the same prices is a flat line at one: it never crosses its average.
  assert.ok(onPairs.rows[5].configs.every((c: any) => c.sides.every((y: any) => y.signals === 0)), "T1/T2 is one throughout");
  // The other signals read a pair too: a fast average against a slow one.
  const crossed = (await optRun(pairsOf("AAA/BBB"), { signal: "crossover", ma_types: "SMA" })).rows[0];
  const x0 = ratioOf("AAA", "BBB"), golden = sidesAt(plainSma(x0, 50).map((v) => v ?? NaN), plainSma(x0, 200), 200 + 126);
  assert.deepEqual(crossed.configs.find((c: any) => c.label === "SMA 50/200").sides.map((y: any) => y.signals), [golden[0].length, golden[1].length], "SMA 50/200 on the ratio");

  basketAsks.length = 0;
  const onBasket = await optRun(basketOf(...BASKET));
  assert.deepEqual([onBasket.spec.settings.mode, onBasket.spec.combinedBasket], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }]);
  assert.deepEqual(onBasket.rows.map((r) => r.ticker), [basketRow], "one row: the basket");
  holdSweep(onBasket.rows[0], indexOf(BASKET), "the basket");
  // The site was asked for the basket as the page asks: its definition and the run's date range.
  assert.deepEqual(basketAsks, [{ basket: { name: "AAA+BBB+T1", tickers: BASKET }, dateRange: createDateRangeFromPreset("10y") }]);
  // The index, not its members each on their own; and another basket is another index.
  const other = await optRun(basketOf("AAA", "SOLO"));
  assert.equal(new Set([counts(onBasket.rows[0]), counts(other.rows[0]), counts(legs.rows[0]), counts(legs.rows[1])]).size, 4);
  holdSweep(other.rows[0], indexOf(["AAA", "SOLO"]), "another basket");
  // A basket on weekly bars: the index's own weeks.
  const sW = op.settings.parse({ signal: "price_cross", ma_types: "SMA" });
  const weekly = (await run({ ...JSON.parse(JSON.stringify(op.spec({ frequency: "weekly", period: "10y", target_return_pct: 5 }, sW as never, basketOf(...BASKET)))), list: subjectMetas(basketOf(...BASKET)), datePreset: "10y", top: 5 })).rows[0];
  assert.ok(weekly.bars > 400 && weekly.bars < indexOf(BASKET).length / 4, `${weekly.bars} weekly bars of the index`);
  // A basket none of whose names has prices is no series.
  assert.deepEqual((await optRun(basketOf("GONE", "NOPE"))).rows.map((r) => [r.ticker, r.none]), [["BASKET:GONE+NOPE", true]]);

  // ── Screen. Where the series stands against its average now; the row is the pair, or the basket.
  const hitsOf = async (subject: Subject, settings: Record<string, unknown>) => {
    const c: ScreenAsk = { frequency: sc.defaults.frequency, period: sc.defaults.datePreset, firingFilter: "recent", firingBars: sc.defaults.firingBars };
    const spec = JSON.parse(JSON.stringify(sc.spec(c, sc.settings.parse(settings), subjectMetas(subject)!, subject)));
    return { spec, hits: await ADAPTERS[sc.kind](spec) };
  };
  const pairList = ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA", "AAA/NEW"];
  const stood = new Set<string>();
  for (const len of [20, 100]) {
    const want = Object.fromEntries(pairList.filter((l) => l !== "AAA/NEW").map((l) => { const [a, b] = l.split("/"), x = ratioOf(a, b); return [l, x.at(-1)! > plainSma(x, len).at(-1)! ? "long" : "short"]; }));
    for (const side of Object.values(want)) stood.add(side);
    for (const side of ["long", "short"] as const) {
      const { hits, spec } = await hitsOf(pairsOf(...pairList), { signal: "price_cross", length: len, signal_side: side, cross: "standing" });
      assert.deepEqual(hits.map((h) => h.subject).sort(), Object.keys(want).filter((l) => want[l] === side).sort(), `pairs against their ${len}-bar average, ${side}`);
      assert.deepEqual([spec.settings.mode, spec.combinedBasket, spec.list.length, spec.list[0]], ["pairCombo", null, 5, { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }]);
      assert.ok(hits.every((h) => h.key === `${h.subject}|Price × SMA ${len}|${side === "long" ? "buy" : "short"}`), hits[0]?.key);
    }
    const idx = indexOf(BASKET), wantB = idx.at(-1)! > plainSma(idx, len).at(-1)! ? "long" : "short";
    for (const side of ["long", "short"] as const) {
      const { hits, spec } = await hitsOf(basketOf(...BASKET), { signal: "price_cross", length: len, signal_side: side, cross: "standing" });
      assert.deepEqual(hits.map((h) => h.subject), side === wantB ? [basketRow] : [], `the basket against its ${len}-bar average, ${side}`);
      assert.deepEqual([spec.settings.mode, spec.combinedBasket, spec.list], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [{ ticker: basketRow, name: basketRow }]]);
    }
  }
  assert.deepEqual([...stood].sort(), ["long", "short"], "pairs stood on both sides");

  // ── Evaluate. Every bar the series crossed its average to the side asked, and what the series did after each.
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const data = await RESEARCH[e.kind]({ list: subjectMetas(subject), datePreset: c.period, settings: e.settings(c, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  let counted = 0;
  for (const [ask, settings] of [[{}, { signal: "price_cross", length: 20 }], [{ side: "short", minHold: 5 }, { signal: "price_cross", length: 50 }], [{ targetPct: 3 }, { fast: 10, slow: 50 }]] as [Record<string, any>, Record<string, any>][]) {
    const cross = settings.signal === "price_cross";
    const fired = (x: number[], side: string, s: Record<string, any>) => {
      const fast = cross ? x : plainSma(x, s.fast).map((v) => v ?? NaN), slow = plainSma(x, cross ? s.length : s.slow), [up, down] = sidesAt(fast, slow.map((v, i) => (Number.isFinite(fast[i]) ? v : null)), (cross ? s.length : s.slow) + 5);
      return side === "long" ? up : down;
    };
    const r = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b);
      assert.equal(r.row(label).bars, x.length);
      holdRecord(r.row(label), recountRecord(x, dates, fired(x, r.c.side, r.s), r.c.side, r.c.targetPct, r.c.minHold), `macross on a pair ${JSON.stringify([ask, settings])} ${label}`);
      counted += r.row(label).signals;
    }
    assert.equal(r.row("AAA/NEW").none, true, "a leg with under a year of days");
    const rb = await evalRun(basketOf(...BASKET), ask, settings), idx = indexOf(BASKET);
    assert.deepEqual(rb.rows.map((y) => y.ticker), [basketRow]);
    holdRecord(rb.row(basketRow), recountRecord(idx, dates, fired(idx, rb.c.side, rb.s), rb.c.side, rb.c.targetPct, rb.c.minHold), `macross on a basket ${JSON.stringify([ask, settings])}`);
    counted += rb.row(basketRow).signals;
    // Not a member's own record, nor the pair's.
    const alone = (await RESEARCH[e.kind]({ list: [{ ticker: "AAA", name: "AAA" }], datePreset: r.c.period, settings: e.settings(r.c, r.s) }) as { rows: any[] }).rows[0];
    assert.equal(new Set([alone, r.row("AAA/BBB"), rb.row(basketRow)].map((y) => JSON.stringify(y.record.map((z: any) => z.date)))).size, 3);
  }
  assert.ok(counted >= 150, `${counted} crossings of a ratio or an index counted again`);
});

test("RSI Regime on a metric, on projected bars, on pairs and on the names as one basket: the RSI of that series, each signal counted again", async () => {
  const e = EVALUATE.find((x) => x.key === "rsi")!, sc = SCREENS.find((x) => x.key === "rsi")!, op = OPT.find((x) => x.key === "rsi")!;
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const priceOf = (t: string) => series[t].slice(from), metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from);
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1";
  // The RSI by its definition (Wilder): the first average is the plain mean of the first `period` changes.
  const rsiOf = (xs: number[], n: number): (number | null)[] => {
    const out: (number | null)[] = xs.map(() => null);
    if (xs.length <= n) return out;
    let up = 0, down = 0;
    for (let i = 1; i <= n; i++) { const ch = xs[i] - xs[i - 1]; up += Math.max(ch, 0) / n; down += Math.max(-ch, 0) / n; }
    out[n] = down === 0 ? 100 : 100 - 100 / (1 + up / down);
    for (let i = n + 1; i < xs.length; i++) { const ch = xs[i] - xs[i - 1]; up = (up * (n - 1) + Math.max(ch, 0)) / n; down = (down * (n - 1) + Math.max(-ch, 0)) / n; out[i] = down === 0 ? 100 : 100 - 100 / (1 + up / down); }
    return out;
  };
  // The bars a signal fires on, from `start` on: a crossing of a level, or the RSI entering a zone.
  const zoneOf = (v: number, os: number, ob: number) => (v <= os ? "oversold" : v >= ob ? "overbought" : v < (os + ob) / 2 - 5 ? "neutral_low" : v > (os + ob) / 2 + 5 ? "neutral_high" : "neutral");
  const firedOn = (rsi: (number | null)[], signal: string, os: number, ob: number, start: number) => {
    const out: number[] = [];
    if (RSI_TRANS.includes(signal)) {
      for (let d = start + 1; d < rsi.length; d++) {
        const cur = rsi[d], prev = rsi[d - 1];
        if (cur == null || prev == null) continue;
        if ((signal === "enter_oversold" && cur <= os && prev > os) || (signal === "exit_oversold" && cur > os && prev <= os) || (signal === "enter_overbought" && cur >= ob && prev < ob) || (signal === "exit_overbought" && cur < ob && prev >= ob)) out.push(d);
      }
      return out;
    }
    let prev: string | null = null;
    for (let d = start; d < rsi.length; d++) {
      if (rsi[d] == null) continue;
      const now = zoneOf(rsi[d]!, os, ob);
      if (prev !== null && now !== prev && now === signal) out.push(d);
      prev = now;
    }
    return out;
  };
  // Projected bars: the RSI on finished weeks' closes, carried onto the days from each week's last bar on. A week
  // counts once no weekday is left in it.
  const weekOf = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7);
  const weekEnds = (ds: string[]) => {
    const ends: number[] = [];
    for (let i = 0; i < ds.length; i++) if (i === ds.length - 1 || weekOf(ds[i + 1]) !== weekOf(ds[i])) ends.push(i);
    const last = ds.at(-1)!, today = new Date().toISOString().slice(0, 10);
    if (weekOf(today) === weekOf(last) && new Date(`${last}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
    return ends;
  };
  const projectedRsi = (xs: number[], n: number) => {
    const ends = weekEnds(dates), wk = rsiOf(ends.map((i) => xs[i]), n), out: (number | null)[] = xs.map(() => null);
    let k = -1;
    for (let a = 0; a < xs.length; a++) { while (k + 1 < ends.length && ends[k + 1] <= a) k++; if (k >= 0) out[a] = wk[k]; }
    return out;
  };

  // ── Evaluate. The signal's bars on the series asked for, and what the price (or the ratio, or the index) did after.
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const list = subjectMetas(subject) ?? ["AAA", "BBB", "T1"].map((ticker) => ({ ticker, name: ticker }));
    const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const names: Subject = { kind: "names" };
  let counted = 0;
  for (const [ask, settings] of [[{}, { signal: "exit_oversold" }], [{ side: "short", targetPct: 3 }, { signal: "enter_overbought", rsi_period: 7, overbought: 75 }], [{ minHold: 10 }, { signal: "neutral", rsi_period: 9 }]] as [Record<string, any>, Record<string, any>][]) {
    const start = (n: number) => rsiWarmupOf(n, "daily", "daily");
    // A metric: the RSI of the metric, and the price's return after each signal.
    const m = await evalRun(names, ask, { ...settings, metric: "P/FFO LTM" });
    for (const t of ["AAA", "BBB", "T1"]) {
      const fired = firedOn(rsiOf(metricOf(t), m.s.rsi_period), m.s.signal, m.s.oversold, m.s.overbought, start(m.s.rsi_period));
      holdRecord(m.row(t), recountRecord(priceOf(t), dates, fired, m.c.side, m.c.targetPct, m.c.minHold), `rsi on a metric ${JSON.stringify([ask, settings])} ${t}`);
      counted += m.row(t).signals;
    }
    // Not the price's own signals.
    assert.notDeepEqual((await evalRun(names, ask, settings)).row("AAA").record.map((x: any) => x.date), m.row("AAA").record.map((x: any) => x.date));
    // Pairs: the RSI of the ratio, and the ratio's own return.
    const p = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b), fired = firedOn(rsiOf(x, p.s.rsi_period), p.s.signal, p.s.oversold, p.s.overbought, start(p.s.rsi_period));
      assert.equal(p.row(label).bars, x.length);
      holdRecord(p.row(label), recountRecord(x, dates, fired, p.c.side, p.c.targetPct, p.c.minHold), `rsi on a pair ${JSON.stringify([ask, settings])} ${label}`);
      counted += p.row(label).signals;
    }
    assert.equal(p.row("AAA/NEW").none, true, "a leg with under a year of days");
    // A basket: the RSI of the index, and the index's own return.
    const b = await evalRun(basketOf(...BASKET), ask, settings), idx = indexOf(BASKET);
    assert.deepEqual(b.rows.map((y) => y.ticker), [basketRow]);
    holdRecord(b.row(basketRow), recountRecord(idx, dates, firedOn(rsiOf(idx, b.s.rsi_period), b.s.signal, b.s.oversold, b.s.overbought, start(b.s.rsi_period)), b.c.side, b.c.targetPct, b.c.minHold), `rsi on a basket ${JSON.stringify([ask, settings])}`);
    counted += b.row(basketRow).signals;
    // Projected bars: the weekly RSI carried onto the days, the signals and the returns on the days.
    const w = await evalRun(names, { ...ask, frequency: "weekly_on_daily" }, settings);
    for (const t of ["AAA", "BBB", "T1"]) {
      const px = priceOf(t), fired = firedOn(projectedRsi(px, w.s.rsi_period), w.s.signal, w.s.oversold, w.s.overbought, rsiWarmupOf(w.s.rsi_period, "weekly_on_daily", "daily"));
      assert.equal(w.row(t).bars, px.length, "daily bars");
      holdRecord(w.row(t), recountRecord(px, dates, fired, w.c.side, w.c.targetPct, w.c.minHold), `rsi W/D ${JSON.stringify([ask, settings])} ${t}`);
      counted += w.row(t).signals;
    }
    // And a basket on projected bars: the index's weeks.
    const bw = await evalRun(basketOf(...BASKET), { ...ask, frequency: "weekly_on_daily" }, settings);
    holdRecord(bw.row(basketRow), recountRecord(idx, dates, firedOn(projectedRsi(idx, bw.s.rsi_period), bw.s.signal, bw.s.oversold, bw.s.overbought, rsiWarmupOf(bw.s.rsi_period, "weekly_on_daily", "daily")), bw.c.side, bw.c.targetPct, bw.c.minHold), `rsi W/D on a basket ${JSON.stringify([ask, settings])}`);
  }
  assert.ok(counted >= 200, `${counted} signals counted again`);
  assert.deepEqual([rsiWarmupOf(14, "weekly_on_daily", "daily"), rsiWarmupOf(14, "monthly_on_daily", "daily"), rsiWarmupOf(14, "daily", "daily")], [14 * 5 + 126, 14 * 21 + 126, 14 + 126]);
  // A name that doesn't carry the metric has no record; the price by any of its names is the price.
  assert.equal((await evalRun(names, {}, { signal: "exit_oversold", metric: "No Such Metric" })).row("AAA").none, true);
  const datesOf = async (metric?: string) => (await evalRun(names, {}, { signal: "exit_oversold", ...(metric ? { metric } : {}) })).row("AAA").record.map((x: any) => x.date);
  assert.deepEqual([await datesOf("close"), await datesOf("price")], [await datesOf(), await datesOf()]);

  // ── Screen. The names whose signal last fired within the window, on the series asked for.
  const hitsOf = async (subject: Subject, ask: Partial<ScreenAsk>, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
    const c: ScreenAsk = { frequency: sc.defaults.frequency, period: sc.defaults.datePreset, firingFilter: "recent", firingBars: sc.defaults.firingBars, ...ask };
    const spec = JSON.parse(JSON.stringify(sc.spec(c, sc.settings.parse(settings), subjectMetas(subject) ?? list!, subject)));
    return { spec, hits: await ADAPTERS[sc.kind](spec) };
  };
  const agoOf = (rsi: (number | null)[], settings: Record<string, any>, start: number) => { const f = firedOn(rsi, settings.signal, settings.oversold ?? 30, settings.overbought ?? 70, start); return f.length ? rsi.length - 1 - f.at(-1)! : null; };
  const five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  let screened = 0;
  for (const [settings, within] of [[{ signal: "exit_oversold" }, 60], [{ signal: "neutral" }, 10], [{ signal: "enter_overbought", overbought: 65 }, 120]] as [Record<string, any>, number][]) {
    const n = settings.rsi_period ?? 14;
    // A metric.
    const onMetric = await hitsOf(names, { firingBars: within }, { ...settings, metric: "P/FFO LTM" }, five);
    const wantM = five.map((x) => x.ticker).filter((t) => { const ago = agoOf(rsiOf(metricOf(t), n), settings, rsiWarmupOf(n, "daily", "daily")); return ago != null && ago <= within; });
    assert.deepEqual(onMetric.hits.map((h) => h.subject).sort(), wantM.sort(), `rsi screen on a metric ${JSON.stringify(settings)}`);
    assert.deepEqual([onMetric.spec.metric, onMetric.spec.settings.inputSelection], ["P/FFO LTM", { kind: "workbook", metric: "P/FFO LTM" }]);
    assert.ok(onMetric.hits.every((h) => h.key.startsWith("P/FFO LTM|") && h.label.endsWith(" on P/FFO LTM")), onMetric.hits[0]?.label);
    // Pairs.
    const labels = ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA", "AAA/NEW"];
    const onPairs = await hitsOf(pairsOf(...labels), { firingBars: within }, settings);
    const wantP = labels.filter((l) => l !== "AAA/NEW").filter((l) => { const [a, b] = l.split("/"), ago = agoOf(rsiOf(ratioOf(a, b), n), settings, rsiWarmupOf(n, "daily", "daily")); return ago != null && ago <= within; });
    assert.deepEqual(onPairs.hits.map((h) => h.subject).sort(), wantP.sort(), `rsi screen on pairs ${JSON.stringify(settings)}`);
    assert.deepEqual([onPairs.spec.settings.runMode, onPairs.spec.combinedBasket, onPairs.spec.tickers[0]], ["pairCombo", null, { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }]);
    // A basket.
    const onBasket = await hitsOf(basketOf(...BASKET), { firingBars: within }, settings), agoB = agoOf(rsiOf(indexOf(BASKET), n), settings, rsiWarmupOf(n, "daily", "daily"));
    assert.deepEqual(onBasket.hits.map((h) => h.subject), agoB != null && agoB <= within ? [basketRow] : [], `rsi screen on a basket ${JSON.stringify(settings)}`);
    assert.deepEqual([onBasket.spec.settings.runMode, onBasket.spec.combinedBasket, onBasket.spec.tickers], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [{ ticker: basketRow, name: basketRow }]]);
    // Projected bars.
    const onWeeks = await hitsOf(names, { firingBars: within, frequency: "weekly_on_daily" }, settings, five);
    const wantW = five.map((x) => x.ticker).filter((t) => { const ago = agoOf(projectedRsi(priceOf(t), n), settings, rsiWarmupOf(n, "weekly_on_daily", "daily")); return ago != null && ago <= within; });
    assert.deepEqual(onWeeks.hits.map((h) => h.subject).sort(), wantW.sort(), `rsi screen W/D ${JSON.stringify(settings)}`);
    assert.deepEqual([onWeeks.spec.settings.frequency, onWeeks.spec.settings.resampleMode], ["weekly_on_daily", "daily"]);
    screened += onMetric.hits.length + onPairs.hits.length + onBasket.hits.length + onWeeks.hits.length;
  }
  assert.ok(screened >= 8, `${screened} firing series held to the recount`);
  const plain = (await hitsOf(names, {}, { signal: "exit_oversold" }, five)).spec;
  assert.deepEqual(["metric" in plain, plain.settings.inputSelection, plain.settings.runMode, plain.combinedBasket], [false, { kind: "close", series: "close" }, "basket", null]);

  // ── Optimize. A configuration's crossings on the series asked for, counted again from its warm-up on.
  const run2 = RESEARCH[op.kind] as (spec: any) => Promise<any>;
  const optRun = async (subject: Subject, frequency: string, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, op.settings.parse(settings) as never, subject)));
    return { spec, rows: (await run2({ ...spec, list: subjectMetas(subject) ?? list, datePreset: "10y", top: 48 })).rows as any[] };
  };
  const holdSweep = (row: any, rsiFor: (n: number) => (number | null)[], startOf: (n: number) => number, what: string) => {
    assert.equal(row.swept, 48, what);
    let sides = 0;
    for (const c of row.configs.filter((_: any, k: number) => k % 5 === 0)) {
      const [, n, os, ob] = /^RSI\((\d+)\) (\d+)\/(\d+)$/.exec(c.label)!.map(Number), rsi = rsiFor(n);
      for (const s of c.sides) { assert.equal(s.signals, firedOn(rsi, s.side, os, ob, startOf(n)).length, `${what} ${c.label} ${s.side}`); sides++; }
    }
    assert.ok(sides >= 30, `${what}: ${sides} sides counted again`);
  };
  const daily = (n: number) => rsiWarmupOf(n, "daily", "daily"), carried = (n: number) => rsiWarmupOf(n, "weekly_on_daily", "daily");
  for (const signals of ["transition", "zone"]) {
    const onNames = await optRun(names, "daily", { signals }, [{ ticker: "AAA", name: "AAA" }]);
    holdSweep(onNames.rows[0], (n) => rsiOf(priceOf("AAA"), n), daily, `rsi ${signals} on a name`);
    const onMetric = await optRun(names, "daily", { signals, metric: "P/FFO LTM" }, [{ ticker: "AAA", name: "AAA" }]);
    assert.deepEqual([onMetric.spec.metric, onMetric.spec.settings.runMode], ["P/FFO LTM", "basket"]);
    holdSweep(onMetric.rows[0], (n) => rsiOf(metricOf("AAA"), n), daily, `rsi ${signals} on a metric`);
    const onPairs = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily", { signals });
    assert.deepEqual([onPairs.spec.settings.runMode, "combinedBasket" in onPairs.spec, onPairs.rows.map((r) => [r.ticker, !!r.none])], ["pairCombo", false, [["AAA/BBB", false], ["T1/SOLO", false], ["AAA/NEW", true]]]);
    holdSweep(onPairs.rows[0], (n) => rsiOf(ratioOf("AAA", "BBB"), n), daily, `rsi ${signals} on a pair`);
    holdSweep(onPairs.rows[1], (n) => rsiOf(ratioOf("T1", "SOLO"), n), daily, `rsi ${signals} on another pair`);
    const onBasket = await optRun(basketOf(...BASKET), "daily", { signals });
    assert.deepEqual([onBasket.spec.settings.runMode, onBasket.spec.combinedBasket, onBasket.rows.map((r) => r.ticker)], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
    holdSweep(onBasket.rows[0], (n) => rsiOf(indexOf(BASKET), n), daily, `rsi ${signals} on a basket`);
    const onWeeks = await optRun(names, "weekly_on_daily", { signals }, [{ ticker: "AAA", name: "AAA" }]);
    assert.deepEqual([onWeeks.spec.settings.frequency, onWeeks.spec.settings.resampleMode, onWeeks.rows[0].bars], ["weekly_on_daily", "daily", priceOf("AAA").length]);
    holdSweep(onWeeks.rows[0], (n) => projectedRsi(priceOf("AAA"), n), carried, `rsi ${signals} W/D`);
  }
  // A side's average return a month on is the price's after a metric's signal, and the ratio's own on a pair.
  const tr = await optRun(names, "daily", { signals: "transition", metric: "P/FFO LTM" }, [{ ticker: "AAA", name: "AAA" }]);
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  let held = 0;
  for (const c of tr.rows[0].configs.filter((_: any, k: number) => k % 7 === 0)) {
    const [, n, os, ob] = /^RSI\((\d+)\) (\d+)\/(\d+)$/.exec(c.label)!.map(Number), px = priceOf("AAA");
    for (const s of c.sides) {
      const after = firedOn(rsiOf(metricOf("AAA"), n), s.side, os, ob, daily(n)).filter((i) => i + 21 < px.length).map((i) => px[i + 21] / px[i] - 1);
      if (after.length) { near(s.summary.avgReturn["1M"], mean(after), `${c.label} ${s.side}: the price's return a month after the metric's signal`); held++; }
    }
  }
  assert.ok(held >= 10, `${held} sides' returns held to the price`);
  // A name without the metric says why; without one, too little history is just that.
  const none = (await optRun(names, "daily", { metric: "No Such Metric" }, [{ ticker: "AAA", name: "AAA" }])).rows[0];
  assert.deepEqual([none.none, none.why], [true, 'no "No Such Metric" on this name, or under a year of it']);
  const young = (await optRun(names, "daily", {}, [{ ticker: "NEW", name: "NEW" }])).rows[0];
  assert.deepEqual([young.none, "why" in young], [true, false]);
  // The bars each entry offers are the page's Frequency buttons for a list of names, less the hourly ones.
  const page = fs.readFileSync("client/src/pages/RSIRegimeOptimizer.tsx", "utf8");
  assert.ok(page.includes(': runMode === "basket" ? ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]'));
  assert.ok(page.includes('runMode === "pair" || runMode === "pairCombo" ? ["daily"]') && page.includes(': runMode === "pair" || runMode === "pairCombo" || (runMode === "basket" && basketMode === "combined") ? "Pairs and combined baskets run on price"'));
  // Optimize also lists the page's hourly pilot, H and D/H (single names on the price); the Screen doesn't.
  assert.deepEqual([op.frequencies, sc.frequencies], [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly", "daily_on_hourly"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]]);
});

// ── ROC widened (the plan's B5): a metric as the input, the projected bars, pairs and the names as one basket ──
import { downsampleWeeklyLocal as ROC_WEEKS } from "@/lib/rocEngine";
import { mapWeeklyToDaily as ROC_CARRY, rocWarmup as rocWarmupOf } from "@/lib/rocSweep";
import { pairInRange as ROC_PAIR_RANGE } from "@/lib/rocEngine";
import { weeklyDownsamplePrices as SHARED_WEEKS } from "@/lib/weeklyDownsample";

test("ROC on a metric, on projected bars, on pairs and on the names as one basket: the rate of change of that series, each signal counted again", async () => {
  const e = EVALUATE.find((x) => x.key === "roc")!, sc = SCREENS.find((x) => x.key === "roc")!, op = OPT.find((x) => x.key === "roc")!;
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const priceOf = (t: string) => series[t].slice(from), metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from);
  // A pair is read inside the date range, as a name is.
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" };
  // The rate of change over n bars, in percent.
  const rocOf = (xs: number[], n: number): (number | null)[] => xs.map((v, i) => (i >= n ? ((v - xs[i - n]) / xs[i - n]) * 100 : null));
  // The bars a signal's side fires on, from `start` on: the ROC crossing nought, a level, or coming back inside one.
  type Cfg = { signal: string; roc_period: number; threshold_pct?: number };
  const crossed = (cfg: Cfg, bull: boolean) => {
    const thr = cfg.threshold_pct ?? 5;
    if (cfg.signal === "zero_cross") return bull ? (p: number, c: number) => p <= 0 && c > 0 : (p: number, c: number) => p >= 0 && c < 0;
    if (cfg.signal === "threshold_cross") return bull ? (p: number, c: number) => p <= thr && c > thr : (p: number, c: number) => p >= -thr && c < -thr;
    return bull ? (p: number, c: number) => p <= -thr && c > -thr : (p: number, c: number) => p >= thr && c < thr;
  };
  const firedOn = (roc: (number | null)[], cfg: Cfg, bull: boolean, start: number) => {
    const hit = crossed(cfg, bull), out: number[] = [];
    for (let i = Math.max(1, start); i < roc.length; i++) { const cur = roc[i], prev = roc[i - 1]; if (cur != null && prev != null && Number.isFinite(cur) && Number.isFinite(prev) && hit(prev, cur)) out.push(i); }
    return out;
  };
  // A signal needs the period and half a year of bars before it; on the projected bars the period is in weeks.
  const daily = (n: number) => n + 126, carried = (n: number) => Math.max(n * 5, 21) + 126;
  assert.deepEqual([rocWarmupOf(14, "daily", "daily"), rocWarmupOf(14, "weekly_on_daily", "daily"), rocWarmupOf(3, "weekly_on_daily", "daily"), rocWarmupOf(14, "monthly_on_daily", "daily")], [daily(14), carried(14), carried(3), 14 * 21 + 126]);
  // Projected bars: the ROC on each finished week's last close, carried onto the days from each week's last bar on.
  // A week counts once no weekday is left in it.
  const weekOf = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7);
  const projectedRoc = (xs: number[], ds: string[], n: number) => {
    const ends: number[] = [];
    for (let i = 0; i < ds.length; i++) if (i === ds.length - 1 || weekOf(ds[i + 1]) !== weekOf(ds[i])) ends.push(i);
    const newest = ds.at(-1)!, today = new Date().toISOString().slice(0, 10);
    if (weekOf(today) === weekOf(newest) && new Date(`${newest}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
    const wk = rocOf(ends.map((i) => xs[i]), n), out: (number | null)[] = xs.map(() => null);
    let k = -1;
    for (let a = 0; a < xs.length; a++) { while (k + 1 < ends.length && ends[k + 1] <= a) k++; if (k >= 0) out[a] = wk[k]; }
    return out;
  };

  // ── Evaluate. The signal's bars on the series asked for, and what the price (or the ratio, or the index) did after.
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const list = subjectMetas(subject) ?? ["AAA", "BBB", "T1"].map((ticker) => ({ ticker, name: ticker }));
    const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    return { c, s: s as Cfg & Record<string, any>, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  let counted = 0;
  for (const [ask, settings] of [[{}, {}], [{ side: "short", targetPct: 3 }, { roc_period: 50 }], [{ minHold: 15 }, { signal: "threshold_cross", roc_period: 10, threshold_pct: 2 }],
    [{ side: "short" }, { signal: "threshold_reversion", roc_period: 10, threshold_pct: 2 }]] as [Record<string, any>, Record<string, any>][]) {
    const what = JSON.stringify([ask, settings]);
    // A metric: the ROC of the metric, and the price's return after each signal.
    const m = await evalRun(names, ask, { ...settings, metric: "P/FFO LTM" }), bull = m.c.side === "long", n = m.s.roc_period;
    for (const t of ["AAA", "BBB", "T1"]) {
      holdRecord(m.row(t), recountRecord(priceOf(t), dates, firedOn(rocOf(metricOf(t), n), m.s, bull, daily(n)), m.c.side, m.c.targetPct, m.c.minHold), `roc on a metric ${what} ${t}`);
      counted += m.row(t).signals;
    }
    // Not the price's own signals.
    assert.notDeepEqual((await evalRun(names, ask, settings)).row("AAA").record.map((x: any) => x.date), m.row("AAA").record.map((x: any) => x.date));
    // Pairs: the ROC of the ratio and the ratio's own return, inside the date range.
    const p = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b);
      assert.deepEqual([p.row(label).bars, p.row(label).from], [x.length, dates[0]], "the date range's bars");
      holdRecord(p.row(label), recountRecord(x, dates, firedOn(rocOf(x, n), p.s, bull, daily(n)), p.c.side, p.c.targetPct, p.c.minHold), `roc on a pair ${what} ${label}`);
      counted += p.row(label).signals;
    }
    assert.equal(p.row("AAA/NEW").none, true, "a leg with under a year of days");
    // A basket: the ROC of the index, and the index's own return.
    const b = await evalRun(basketOf(...BASKET), ask, settings), idx = indexOf(BASKET);
    assert.deepEqual(b.rows.map((y) => y.ticker), [basketRow]);
    holdRecord(b.row(basketRow), recountRecord(idx, dates, firedOn(rocOf(idx, n), b.s, bull, daily(n)), b.c.side, b.c.targetPct, b.c.minHold), `roc on a basket ${what}`);
    counted += b.row(basketRow).signals;
    // Projected bars: the weekly ROC carried onto the days, the signals and the returns on the days. A period in
    // weeks, so a short one.
    const short = { ...settings, roc_period: Math.min(n, 12) };
    const w = await evalRun(names, { ...ask, frequency: "weekly_on_daily" }, short);
    for (const t of ["AAA", "BBB", "T1"]) {
      const px = priceOf(t);
      assert.equal(w.row(t).bars, px.length, "daily bars");
      holdRecord(w.row(t), recountRecord(px, dates, firedOn(projectedRoc(px, dates, w.s.roc_period), w.s, bull, carried(w.s.roc_period)), w.c.side, w.c.targetPct, w.c.minHold), `roc W/D ${what} ${t}`);
      counted += w.row(t).signals;
    }
    // A metric on projected bars, and a basket on them: the metric's weeks, the index's weeks.
    const mw = await evalRun(names, { ...ask, frequency: "weekly_on_daily" }, { ...short, metric: "P/FFO LTM" });
    holdRecord(mw.row("AAA"), recountRecord(priceOf("AAA"), dates, firedOn(projectedRoc(metricOf("AAA"), dates, mw.s.roc_period), mw.s, bull, carried(mw.s.roc_period)), mw.c.side, mw.c.targetPct, mw.c.minHold), `roc W/D on a metric ${what}`);
    const bw = await evalRun(basketOf(...BASKET), { ...ask, frequency: "weekly_on_daily" }, short);
    holdRecord(bw.row(basketRow), recountRecord(idx, dates, firedOn(projectedRoc(idx, dates, bw.s.roc_period), bw.s, bull, carried(bw.s.roc_period)), bw.c.side, bw.c.targetPct, bw.c.minHold), `roc W/D on a basket ${what}`);
    counted += mw.row("AAA").signals + bw.row(basketRow).signals;
  }
  assert.ok(counted >= 300, `${counted} signals counted again`);
  // A pair's bars move with the date range as a name's do (the page read every day both legs have until 2026-12-28);
  // "all" keeps every day, and a range with under a year of days has no record.
  const oneY = await evalRun(pairsOf("AAA/BBB"), { period: "3y" }, {}), nameY = await evalRun(names, { period: "3y" }, {});
  assert.deepEqual([oneY.row("AAA/BBB").bars, oneY.row("AAA/BBB").from, nameY.row("AAA").bars < 800], [nameY.row("AAA").bars, nameY.row("AAA").from, true]);
  assert.deepEqual([(await evalRun(pairsOf("AAA/BBB"), { period: "all" }, {})).row("AAA/BBB").bars, (await evalRun(pairsOf("AAA/BBB"), { period: { days: 200 } }, {})).row("AAA/BBB").none], [axis.length, true]);
  const cut = ROC_PAIR_RANGE([3, 5, 9, 12], [1, 2, 3, 4], axis, { start: axis[5], end: axis[9] });
  assert.deepEqual([cut, ROC_PAIR_RANGE([3, 5], [1, 2], axis, null).closes, ROC_PAIR_RANGE([3, 5], [1, 2], axis, { start: null, end: null }).globalIndexMap],
    [{ closes: [2, 3], priceDates: [axis[5], axis[9]], globalIndexMap: [5, 9] }, [1, 2], [3, 5]]);
  // A name that doesn't carry the metric has no record; the price by any of its names is the price.
  assert.equal((await evalRun(names, {}, { metric: "No Such Metric" })).row("AAA").none, true);
  const datesOf = async (metric?: string) => (await evalRun(names, {}, metric ? { metric } : {})).row("AAA").record.map((x: any) => x.date);
  assert.deepEqual([await datesOf("close"), await datesOf("price")], [await datesOf(), await datesOf()]);

  // ── Screen. The names whose configuration last fired, either way, within the window, on the series asked for.
  const hitsOf = async (subject: Subject, ask: Partial<ScreenAsk>, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
    const c: ScreenAsk = { frequency: sc.defaults.frequency, period: sc.defaults.datePreset, firingFilter: "recent", firingBars: sc.defaults.firingBars, ...ask };
    const spec = JSON.parse(JSON.stringify(sc.spec(c, sc.settings.parse(settings), subjectMetas(subject) ?? list!, subject)));
    return { spec, hits: await ADAPTERS[sc.kind](spec) };
  };
  // The last bar it crossed, either way, and which way.
  const lastOf = (roc: (number | null)[], cfg: Cfg, start: number) => {
    const up = firedOn(roc, cfg, true, start).at(-1), down = firedOn(roc, cfg, false, start).at(-1);
    if (up == null && down == null) return null;
    return (up ?? -1) >= (down ?? -1) ? { at: up!, dir: 1 } : { at: down!, dir: -1 };
  };
  const heldHits = (hits: any[], want: { subject: string; last: { at: number; dir: number } | null; ds: string[] }[], within: number, what: string) => {
    const firing = want.filter((x) => x.last && x.ds.length - 1 - x.last.at <= within);
    assert.deepEqual(hits.map((h) => h.subject).sort(), firing.map((x) => x.subject).sort(), what);
    for (const h of hits) { const x = firing.find((y) => y.subject === h.subject)!; assert.deepEqual([h.date, h.direction], [x.ds[x.last!.at], x.last!.dir], `${what} ${h.subject}`); }
    return hits.length;
  };
  const five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  let screened = 0;
  for (const [settings, within] of [[{}, 15], [{ roc_period: 50 }, 40], [{ signal: "threshold_cross", roc_period: 10, threshold_pct: 2 }, 30], [{ signal: "threshold_reversion", roc_period: 10, threshold_pct: 2 }, 30]] as [Record<string, any>, number][]) {
    const cfg = sc.settings.parse(settings) as Cfg, n = cfg.roc_period, what = JSON.stringify(settings);
    // A metric.
    const onMetric = await hitsOf(names, { firingBars: within }, { ...settings, metric: "P/FFO LTM" }, five);
    screened += heldHits(onMetric.hits, five.map((x) => ({ subject: x.ticker, last: lastOf(rocOf(metricOf(x.ticker), n), cfg, daily(n)), ds: dates })), within, `roc screen on a metric ${what}`);
    assert.deepEqual([onMetric.spec.metric, onMetric.spec.settings.inputSelection, onMetric.spec.settings.mode], ["P/FFO LTM", { kind: "workbook", metric: "P/FFO LTM" }, "basket"]);
    assert.ok(onMetric.hits.every((h) => h.key.startsWith("P/FFO LTM|") && h.detail.startsWith("on P/FFO LTM · ")), onMetric.hits[0]?.detail);
    // Pairs.
    const labels = ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA", "AAA/NEW"];
    const onPairs = await hitsOf(pairsOf(...labels), { firingBars: within }, settings);
    screened += heldHits(onPairs.hits, labels.filter((l) => l !== "AAA/NEW").map((l) => { const [a, b] = l.split("/"); return { subject: l, last: lastOf(rocOf(ratioOf(a, b), n), cfg, daily(n)), ds: dates }; }), within, `roc screen on pairs ${what}`);
    assert.deepEqual([onPairs.spec.settings.mode, onPairs.spec.combinedBasket, onPairs.spec.tickersToRun[0]], ["pairCombo", null, { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }]);
    // A basket.
    const onBasket = await hitsOf(basketOf(...BASKET), { firingBars: within }, settings);
    screened += heldHits(onBasket.hits, [{ subject: basketRow, last: lastOf(rocOf(indexOf(BASKET), n), cfg, daily(n)), ds: dates }], within, `roc screen on a basket ${what}`);
    assert.deepEqual([onBasket.spec.settings.mode, onBasket.spec.combinedBasket, onBasket.spec.tickersToRun], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [{ ticker: basketRow, name: basketRow }]]);
    // Projected bars.
    const wn = Math.min(n, 12), onWeeks = await hitsOf(names, { firingBars: within, frequency: "weekly_on_daily" }, { ...settings, roc_period: wn }, five);
    screened += heldHits(onWeeks.hits, five.map((x) => ({ subject: x.ticker, last: lastOf(projectedRoc(priceOf(x.ticker), dates, wn), { ...cfg, roc_period: wn }, carried(wn)), ds: dates })), within, `roc screen W/D ${what}`);
    assert.deepEqual([onWeeks.spec.settings.frequency, onWeeks.spec.settings.timeframeMode], ["weekly_on_daily", "daily"]);
  }
  assert.ok(screened >= 12, `${screened} firing series held to the recount`);
  const plain = (await hitsOf(names, {}, {}, five)).spec;
  assert.deepEqual(["metric" in plain, plain.settings.inputSelection, plain.settings.mode, plain.combinedBasket], [false, { kind: "close", series: "close" }, "basket", null]);

  // ── Optimize. A configuration's crossings on the series asked for, counted again from its warm-up on.
  const run2 = RESEARCH[op.kind] as (spec: any) => Promise<any>;
  const optRun = async (subject: Subject, frequency: string, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, op.settings.parse(settings) as never, subject)));
    return { spec, rows: (await run2({ ...spec, list: subjectMetas(subject) ?? list, datePreset: "10y", top: 50 })).rows as any[] };
  };
  const holdSweep = (row: any, signal: string, rocFor: (n: number) => (number | null)[], startOf: (n: number) => number, what: string) => {
    let sides = 0;
    assert.ok(row.swept >= 5, `${what}: ${row.swept} configurations`);
    for (const c of row.configs) {
      const cfg: Cfg = { signal, roc_period: c.config.period, threshold_pct: (c.config.threshold ?? 0.05) * 100 }, roc = rocFor(cfg.roc_period);
      for (const s of c.sides) { assert.equal(s.signals, firedOn(roc, cfg, s.direction === "buy", startOf(cfg.roc_period)).length, `${what} ${c.label} ${s.side}`); sides++; }
    }
    assert.ok(sides >= 10, `${what}: ${sides} sides counted again`);
  };
  const one = [{ ticker: "AAA", name: "AAA" }];
  for (const signal of ["zero_cross", "threshold_cross"]) {
    holdSweep((await optRun(names, "daily", { signal }, one)).rows[0], signal, (n) => rocOf(priceOf("AAA"), n), daily, `roc ${signal} on a name`);
    const onMetric = await optRun(names, "daily", { signal, metric: "P/FFO LTM" }, one);
    assert.deepEqual([onMetric.spec.metric, onMetric.spec.settings.mode], ["P/FFO LTM", "basket"]);
    holdSweep(onMetric.rows[0], signal, (n) => rocOf(metricOf("AAA"), n), daily, `roc ${signal} on a metric`);
    const onPairs = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily", { signal });
    assert.deepEqual([onPairs.spec.settings.mode, "combinedBasket" in onPairs.spec, onPairs.rows.map((r) => [r.ticker, !!r.none, r.bars ?? null])], ["pairCombo", false, [["AAA/BBB", false, dates.length], ["T1/SOLO", false, dates.length], ["AAA/NEW", true, null]]]);
    holdSweep(onPairs.rows[0], signal, (n) => rocOf(ratioOf("AAA", "BBB"), n), daily, `roc ${signal} on a pair`);
    holdSweep(onPairs.rows[1], signal, (n) => rocOf(ratioOf("T1", "SOLO"), n), daily, `roc ${signal} on another pair`);
    const onBasket = await optRun(basketOf(...BASKET), "daily", { signal });
    assert.deepEqual([onBasket.spec.settings.mode, onBasket.spec.combinedBasket, onBasket.rows.map((r) => r.ticker)], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
    holdSweep(onBasket.rows[0], signal, (n) => rocOf(indexOf(BASKET), n), daily, `roc ${signal} on a basket`);
    const onWeeks = await optRun(names, "weekly_on_daily", { signal }, one);
    assert.deepEqual([onWeeks.spec.settings.frequency, onWeeks.spec.settings.timeframeMode, onWeeks.rows[0].bars], ["weekly_on_daily", "daily", priceOf("AAA").length]);
    holdSweep(onWeeks.rows[0], signal, (n) => projectedRoc(priceOf("AAA"), dates, n), carried, `roc ${signal} W/D`);
  }
  // A side's average return a month on is the price's after a metric's signal, and the ratio's own on a pair.
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  let held = 0;
  for (const [row, signalOn, returnOn] of [
    [(await optRun(names, "daily", { metric: "P/FFO LTM" }, one)).rows[0], metricOf("AAA"), priceOf("AAA")],
    [(await optRun(pairsOf("AAA/BBB"), "daily", {})).rows[0], ratioOf("AAA", "BBB"), ratioOf("AAA", "BBB")],
  ] as [any, number[], number[]][]) {
    for (const c of row.configs) for (const s of c.sides) {
      const after = firedOn(rocOf(signalOn, c.config.period), { signal: "zero_cross", roc_period: c.config.period }, s.direction === "buy", daily(c.config.period)).filter((i) => i + 21 < returnOn.length).map((i) => returnOn[i + 21] / returnOn[i] - 1);
      if (after.length) { near(s.summary.avgReturn["1M"], mean(after), `${c.label} ${s.side}: the return a month after the signal`); held++; }
    }
  }
  assert.ok(held >= 20, `${held} sides' returns held`);
  // A name without the metric says why; without one, too little history is just that.
  const none = (await optRun(names, "daily", { metric: "No Such Metric" }, one)).rows[0];
  assert.deepEqual([none.none, none.why], [true, 'no "No Such Metric" on this name, or under a year of it']);
  const young = (await optRun(names, "daily", {}, [{ ticker: "NEW", name: "NEW" }])).rows[0];
  assert.deepEqual([young.none, "why" in young], [true, false]);
  // A pair inside another date range, in Optimize and in the Screen: three years' bars as a name has them, and a
  // range with under a year of days is skipped.
  const pairSpec = JSON.parse(JSON.stringify(op.spec({ frequency: "daily", period: "3y", target_return_pct: 5 }, op.settings.parse({}) as never, pairsOf("AAA/BBB"))));
  const three = createDateRangeFromPreset("3y").start as string, from3 = axis.findIndex((d) => d >= three);
  const pair3 = (await run2({ ...pairSpec, list: subjectMetas(pairsOf("AAA/BBB")), datePreset: "3y", top: 50 })).rows[0];
  assert.deepEqual([pair3.bars, pair3.from], [axis.length - from3, axis[from3]]);
  holdSweep(pair3, "zero_cross", (n) => rocOf(series.AAA.slice(from3).map((v, i) => v / series.BBB.slice(from3)[i]), n), daily, "roc on a pair over three years");
  assert.equal((await run2({ ...pairSpec, list: subjectMetas(pairsOf("AAA/BBB")), datePreset: { days: 200 }, top: 5 })).rows[0].none, true);
  const tenYearHits = await hitsOf(pairsOf("AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA"), { firingBars: 2000 }, {});
  assert.equal(tenYearHits.hits.length, 4, "each pair crossed within the ten years");
  const shortSpec = { ...tenYearHits.spec, datePreset: undefined, settings: { ...tenYearHits.spec.settings, dateRange: { start: axis[axis.length - 200], end: axis.at(-1) } } };
  assert.deepEqual(await ADAPTERS[sc.kind](shortSpec), [], "under a year of days: no pair is read");
  // A range that ends 300 bars back: the last cross is the last one inside it, counted from its own last bar.
  const to3 = axis.length - 300, threeSpec = { ...tenYearHits.spec, datePreset: undefined, settings: { ...tenYearHits.spec.settings, dateRange: { start: axis[from3], end: axis[to3 - 1] } } };
  const cfg0 = sc.settings.parse({}) as Cfg, cutOf = (t: string) => series[t].slice(from3, to3);
  const inside = await ADAPTERS[sc.kind](threeSpec);
  heldHits(inside, ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA"].map((l) => { const [a, b] = l.split("/"); return { subject: l, last: lastOf(rocOf(cutOf(a).map((v, i) => v / cutOf(b)[i]), cfg0.roc_period), cfg0, daily(cfg0.roc_period)), ds: axis.slice(from3, to3) }; }), 2000, "roc screen on pairs inside a range");
  assert.ok(inside.length === 4 && inside.every((h: any) => h.date <= axis[to3 - 1]), "no cross from after the range");

  // ── The week still forming, on the projected bars: left out, as the page's weekly and monthly bars leave it out
  // (the page kept it until 2026-12-28). Three weeks of bars ending on a Wednesday, read that Wednesday.
  const ds = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15", "2026-01-16", "2026-01-19", "2026-01-20", "2026-01-21"];
  const px = [100, 101, 102, 103, 104, 103, 102, 101, 100, 99, 98, 99, 110];
  const wk = ROC_WEEKS(px, ds, undefined, { today: "2026-01-21" }), onDays = ROC_CARRY(1, wk.prices, wk.weekIndex, px.length);
  assert.deepEqual([wk.prices, wk.weekIndex], [[104, 99], [4, 9]], "two finished weeks");
  for (const bar of [10, 11, 12]) near(onDays[bar], (99 / 104 - 1) * 100, `bar ${bar} of the forming week reads the last finished one`);
  // No cross on the forming week's bars, whatever its price does; the week counts once it is over.
  const next = ROC_WEEKS([...px, 111], [...ds, "2026-01-22"], undefined, { today: "2026-01-22" });
  assert.deepEqual(next.weekIndex, [4, 9]);
  const done = ROC_WEEKS([...px, 111, 112], [...ds, "2026-01-22", "2026-01-23"], undefined, { today: "2026-01-23" }), onDone = ROC_CARRY(1, done.prices, done.weekIndex, px.length + 2);
  assert.deepEqual([done.prices, done.weekIndex], [[104, 99, 112], [4, 9, 14]], "its last session's bar finishes it");
  near(onDone[13], (99 / 104 - 1) * 100, "the day before the week's last");
  near(onDone[14], (112 / 99 - 1) * 100, "the week's last bar reads the week");
  assert.deepEqual(ROC_WEEKS(px, ds, undefined, { today: "2026-02-02" }).weekIndex, [4, 9, 12], "a week long past is finished");
  // It is the shared resampler, the one period rule's, in weeks and in months; null keeps the forming one.
  assert.deepEqual(ROC_WEEKS(px, ds, undefined, null), { prices: [104, 99, 110], weekIndex: [4, 9, 12] });
  for (const mode of [undefined, "monthly"]) assert.deepEqual(ROC_WEEKS(priceOf("AAA"), dates, mode), SHARED_WEEKS(priceOf("AAA"), dates, mode), String(mode));
  const engSrc = fs.readFileSync("client/src/lib/rocEngine.ts", "utf8"), evalSrc = fs.readFileSync("client/src/lib/rocEvaluate.ts", "utf8");
  assert.ok(engSrc.includes("  return weeklyDownsamplePrices(prices, dates, mode, finish);\n}") && !/getUTCDay\(\) \|\| 7\)\);\n    const jan1[\s\S]*weekPrices\.push/.test(engSrc), "no second copy of the grouping");
  // Every pair branch cuts the ratio by the date range: the two in the engine, and Evaluate's.
  assert.equal(engSrc.split("const inRange = pairInRange(validIdxs, validIdxs.map((j) => idxMap.get(j)!), dates, dateRange);").length - 1, 2);
  assert.ok(evalSrc.includes("const inRange = pairInRange(ratio.indices, ratio.prices, dates, dateRange);") && !evalSrc.includes("closes = ratio.prices;"));

  // The bars each entry offers are the page's Frequency buttons for a list of names, less the hourly ones.
  const page = fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8");
  assert.ok(page.includes('mode === "pair" || mode === "pairCombo" ? ["daily"]') && page.includes(': (mode === "basket" && basketMode === "combined") || inputMetricOf(inputSelection) ? undefined')
    && page.includes(': ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"]);'));
  assert.deepEqual([op.frequencies, sc.frequencies], [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]]);
});

// ── Oscillators on a pair: inside the date range (the page read every day both legs have until 2026-12-28) ──
import { fetchOscTickerData as OSC_FETCH } from "@/lib/oscillatorsEngine";
import { oscEvaluateRun as OSC_EVALUATE } from "@/lib/oscillatorsEvaluate";
import { pairInRange as SHARED_PAIR_RANGE } from "@/lib/optimizerInputSeries";

test("Oscillators on a pair: the ratio inside the date range in its fetch, its Screen and its Evaluate", async () => {
  const ratio = series.AAA.map((v, i) => v / series.BBB[i]);
  const tenY = createDateRangeFromPreset("10y"), from10 = axis.findIndex((d) => d >= (tenY.start as string));
  const from3 = axis.findIndex((d) => d >= (createDateRangeFromPreset("3y").start as string)), to3 = axis.length - 300;
  const fetchPair = (dateRange: unknown, ticker = "__PAIR__:AAA:BBB", legs = ["", ""]) => OSC_FETCH(ticker, axis, { pairTickerA: legs[0], pairTickerB: legs[1], dateRange });
  // The fetch every run of the page goes through: the range's days, each at its place on the date axis.
  for (const [what, dateRange, lo, hi] of [["ten years", tenY, from10, axis.length], ["a range that ends early", { start: axis[from3], end: axis[to3 - 1] }, from3, to3], ["All", { start: null, end: null }, 0, axis.length], ["no range", null, 0, axis.length]] as [string, unknown, number, number][]) {
    const got = (await fetchPair(dateRange))!;
    assert.deepEqual([got.closes.length, got.priceDates[0], got.priceDates.at(-1), got.globalIndices[0], got.globalIndices.at(-1)], [hi - lo, axis[lo], axis[hi - 1], lo, hi - 1], what);
    assert.deepEqual([got.closes, got.highs, got.lows, got.volumes], [ratio.slice(lo, hi), ratio.slice(lo, hi), ratio.slice(lo, hi), []], `${what}: the ratio, its own high and low`);
  }
  // The page's Pair mode names its legs beside the ticker; under a year of days in the range is skipped, as a name is.
  assert.deepEqual((await fetchPair(tenY, "__PAIR__", ["AAA", "BBB"]))!.closes, ratio.slice(from10));
  assert.deepEqual([await fetchPair({ start: axis[axis.length - 200], end: axis.at(-1) }), await OSC_FETCH("AAA", axis, { pairTickerA: "", pairTickerB: "", dateRange: { start: axis[axis.length - 200], end: axis.at(-1) } }), await fetchPair(tenY, "__PAIR__:AAA:NEW")], [null, null, null]);
  // A name's bars are as they were.
  assert.deepEqual((await OSC_FETCH("AAA", axis, { pairTickerA: "", pairTickerB: "", dateRange: tenY }))!.closes, series.AAA.slice(from10));
  // One rule for both pages: ROC's is this one.
  assert.equal(ROC_PAIR_RANGE, SHARED_PAIR_RANGE);
  const engine = fs.readFileSync("client/src/lib/oscillatorsEngine.ts", "utf8");
  assert.ok(engine.includes("const inRange = pairInRange(ratio.indices, ratio.prices, allDates, dateRange);") && engine.includes("if (inRange.closes.length < 252) return null;") && !engine.includes("closes: ratio.prices,"));

  // %K of the ratio (its high and low are the ratio) crossing up out of oversold or down out of overbought.
  const crossings = (c: number[], k: number, sk: number, sd: number, os: number, ob: number, start: number) => {
    const line = stochSeries(c, c, c, k, sd, sk).k, out: { at: number; dir: number }[] = [];
    for (let i = Math.max(1, start); i < c.length; i++) {
      const [cur, prev] = [line[i], line[i - 1]];
      if (cur == null || prev == null) continue;
      if (prev <= os && cur > os) out.push({ at: i, dir: 1 }); else if (prev >= ob && cur < ob) out.push({ at: i, dir: -1 });
    }
    return out;
  };
  // ── The Screen (the nightly kind): the last crossing inside the range, counted from the range's last bar.
  const sc = SCREENS.find((x) => x.key === "oscillators")!, pairs = [["AAA", "BBB"], ["BBB", "AAA"], ["T1", "SOLO"], ["SOLO", "AAA"]];
  const rows = pairs.map(([a, b]) => ({ ticker: `__PAIR__:${a}:${b}`, name: `${a}/${b}`, pairA: a, pairB: b }));
  const base = JSON.parse(JSON.stringify(sc.spec({ frequency: "daily", period: "10y", firingFilter: "recent", firingBars: 3000 }, sc.settings.parse({}), rows)));
  let held = 0;
  for (const [what, lo, hi] of [["ten years", from10, axis.length], ["a range that ends early", from3, to3]] as [string, number, number][]) {
    const spec = { ...base, datePreset: undefined, dateRange: { start: axis[lo], end: axis[hi - 1] } };
    const hits = await ADAPTERS[sc.kind](spec), ds = axis.slice(lo, hi);
    assert.equal(hits.length, 4, `${what}: every pair crossed inside it`);
    for (const h of hits) {
      const [a, b] = String(h.subject).split("/"), c = series[a].slice(lo, hi).map((v, i) => v / series[b].slice(lo, hi)[i]), last = crossings(c, 14, 3, 3, 20, 80, 1).at(-1)!, ago = c.length - 1 - last.at;
      assert.deepEqual([h.date, h.direction, h.detail], [ds[last.at], last.dir, ago === 0 ? "fired on the latest bar" : `fired ${ago} bar${ago === 1 ? "" : "s"} ago`], `${what} ${h.subject}`);
      assert.ok(h.date! <= axis[hi - 1], "no crossing from after the range");
      held++;
    }
  }
  assert.equal(held, 8);
  assert.deepEqual(await ADAPTERS[sc.kind]({ ...base, datePreset: undefined, dateRange: { start: axis[axis.length - 200], end: axis.at(-1) } }), [], "under a year of days: no pair is read");

  // ── Evaluate, the page's Pair mode: each crossing up out of oversold inside the range, from its warm-up on.
  const D = OSC_SCREEN_DEFAULTS;
  for (const [what, lo, hi] of [["ten years", from10, axis.length], ["a range that ends early", from3, to3]] as [string, number, number][]) {
    const out = await OSC_EVALUATE({ mode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", selectedTicker: "", filteredAllTickers: [], dateRange: { start: axis[lo], end: axis[hi - 1] }, frequency: "daily", ht: "daily", hourlyRun: false,
      runMetric: null, closeOnlyRun: false, subMode: "stoch", stochSignalMode: "cross_out_of_band", stochK: D.stochK, stochSmoothK: D.stochSmoothK, stochSmoothD: D.stochSmoothD, stochOS: D.stochOS, stochOB: D.stochOB,
      ewoFast: D.ewoFast, ewoSlow: D.ewoSlow, ewoThreshPct: D.ewoThreshPct, evalSide: "long", targetReturn: 0.05, minHold: 0 }) as { result: any; priceContext: any };
    const c = ratio.slice(lo, hi), ds = axis.slice(lo, hi), want = crossings(c, D.stochK, D.stochSmoothK, D.stochSmoothD, D.stochOS, D.stochOB, D.stochK + D.stochSmoothK + D.stochSmoothD + 5).filter((x) => x.dir === 1);
    assert.deepEqual([out.priceContext.mode, out.priceContext.dates.length, out.priceContext.dates[0], out.priceContext.dates.at(-1), out.priceContext.globalIndices[0]], ["pair", hi - lo, axis[lo], axis[hi - 1], lo], `${what}: the bars read`);
    assert.deepEqual(out.result.signals.map((x: any) => x.date), want.map((x) => ds[x.at]), `${what}: each signal's bar`);
    assert.ok(want.length >= 10, `${want.length} crossings`);
    for (const [i, x] of want.entries()) near(out.result.signals[i].entryPrice, c[x.at], `${what}: signal ${i + 1}'s entry is the ratio`);
  }
  const short = await OSC_EVALUATE({ mode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", selectedTicker: "", filteredAllTickers: [], dateRange: { start: axis[axis.length - 200], end: axis.at(-1) }, frequency: "daily", ht: "daily", hourlyRun: false,
    runMetric: null, closeOnlyRun: false, subMode: "stoch", stochSignalMode: "cross_out_of_band", stochK: D.stochK, stochSmoothK: D.stochSmoothK, stochSmoothD: D.stochSmoothD, stochOS: D.stochOS, stochOB: D.stochOB,
    ewoFast: D.ewoFast, ewoSlow: D.ewoSlow, ewoThreshPct: D.ewoThreshPct, evalSide: "long", targetReturn: 0.05, minHold: 0 });
  assert.ok(short && "note" in short, "under a year of days: the page's own note");
});

// ── Oscillators widened (the plan's B5): a metric as the input, the projected bars, pairs and the names as one basket ──
test("Oscillators on a metric, on projected bars, on pairs and on the names as one basket: the Stochastic of that series, each crossing counted again", async () => {
  const e = EVALUATE.find((x) => x.key === "oscillators")!, sc = SCREENS.find((x) => x.key === "oscillators")!, op = OPT.find((x) => x.key === "oscillators")!;
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const priceOf = (t: string) => series[t].slice(from), metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from);
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" };
  // The bars a series is read on: a name and a basket with the test site's high and low (1% either side), a metric and
  // a ratio as their own high and low.
  type Bars = { h: number[]; l: number[]; c: number[] };
  const withRange = (c: number[]): Bars => ({ h: c.map((v) => v * 1.01), l: c.map((v) => v * 0.99), c }), flat = (c: number[]): Bars => ({ h: c, l: c, c });
  type Cfg = { k: number; sk: number; sd: number; os: number; ob: number };
  const cfgOf = (s: Record<string, any>): Cfg => ({ k: s.k_period, sk: s.smooth_k, sd: s.smooth_d, os: s.oversold, ob: s.overbought });
  // %K crossing up out of oversold (a buy) or down out of overbought (a sell), from `start` on.
  const crossed = (line: (number | null)[], cfg: Cfg, start: number) => {
    const out: { at: number; dir: number }[] = [];
    for (let i = Math.max(1, start); i < line.length; i++) {
      const [cur, prev] = [line[i], line[i - 1]];
      if (cur == null || prev == null) continue;
      if (prev <= cfg.os && cur > cfg.os) out.push({ at: i, dir: 1 }); else if (prev >= cfg.ob && cur < cfg.ob) out.push({ at: i, dir: -1 });
    }
    return out;
  };
  const dailyK = (b: Bars, cfg: Cfg) => stochSeries(b.h, b.l, b.c, cfg.k, cfg.sd, cfg.sk).k;
  // Projected bars: the Stochastic on each finished week's last bar (its high, low and close), carried onto the days
  // from that bar on. A week counts once no weekday is left in it.
  const weekOf = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7);
  const weeklyK = (b: Bars, cfg: Cfg, ds: string[] = dates) => {
    const ends: number[] = [];
    for (let i = 0; i < ds.length; i++) if (i === ds.length - 1 || weekOf(ds[i + 1]) !== weekOf(ds[i])) ends.push(i);
    const newest = ds.at(-1)!, today = new Date().toISOString().slice(0, 10);
    if (weekOf(today) === weekOf(newest) && new Date(`${newest}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
    const wk = stochSeries(ends.map((i) => b.h[i]), ends.map((i) => b.l[i]), ends.map((i) => b.c[i]), cfg.k, cfg.sd, cfg.sk).k, out: (number | null)[] = b.c.map(() => null);
    let j = -1;
    for (let a = 0; a < b.c.length; a++) { while (j + 1 < ends.length && ends[j + 1] <= a) j++; if (j >= 0) out[a] = wk[j]; }
    return out;
  };
  const lengths = (cfg: Cfg) => cfg.k + cfg.sk + cfg.sd, carried = (cfg: Cfg) => Math.max(lengths(cfg) * 5, 21) + 126;

  // ── Evaluate: a signal after the three lengths and 5 bars; on the projected bars, the lengths in weeks and half a year.
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
    const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const s = sc.settings.parse(settings);
    const list = subjectMetas(subject) ?? ["AAA", "BBB", "T1"].map((ticker) => ({ ticker, name: ticker }));
    const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c, s) }) as { rows: any[] };
    return { c, s: s as Record<string, any>, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const sideOf = (xs: { at: number; dir: number }[], side: string) => xs.filter((x) => x.dir === (side === "long" ? 1 : -1)).map((x) => x.at);
  let counted = 0;
  for (const [ask, settings] of [[{}, {}], [{ side: "short", minHold: 10 }, { k_period: 5, smooth_k: 1, smooth_d: 3, oversold: 25, overbought: 75 }], [{ targetPct: 3 }, { k_period: 21 }]] as [Record<string, any>, Record<string, any>][]) {
    const what = JSON.stringify([ask, settings]);
    // A metric: %K of the metric (its own high and low), and the price's return after each signal.
    const m = await evalRun(names, ask, { ...settings, metric: "P/FFO LTM" }), cfg = cfgOf(m.s);
    for (const t of ["AAA", "BBB", "T1"]) {
      holdRecord(m.row(t), recountRecord(priceOf(t), dates, sideOf(crossed(dailyK(flat(metricOf(t)), cfg), cfg, lengths(cfg) + 5), m.c.side), m.c.side, m.c.targetPct, m.c.minHold), `oscillators on a metric ${what} ${t}`);
      counted += m.row(t).signals;
    }
    assert.notDeepEqual((await evalRun(names, ask, settings)).row("AAA").record.map((x: any) => x.date), m.row("AAA").record.map((x: any) => x.date));
    // Pairs: %K of the ratio and the ratio's own return, inside the date range.
    const p = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b);
      assert.deepEqual([p.row(label).bars, p.row(label).from], [x.length, dates[0]]);
      holdRecord(p.row(label), recountRecord(x, dates, sideOf(crossed(dailyK(flat(x), cfg), cfg, lengths(cfg) + 5), p.c.side), p.c.side, p.c.targetPct, p.c.minHold), `oscillators on a pair ${what} ${label}`);
      counted += p.row(label).signals;
    }
    assert.deepEqual([p.row("AAA/NEW").none, typeof p.row("AAA/NEW").why], [true, "string"], "a leg with under a year of days: the page's own note");
    // Projected bars: the weekly %K carried onto the days, the signals and the returns on the days.
    const w = await evalRun(names, { ...ask, frequency: "weekly_on_daily" }, settings);
    for (const t of ["AAA", "BBB", "T1"]) {
      const px = priceOf(t);
      assert.equal(w.row(t).bars, px.length, "daily bars");
      holdRecord(w.row(t), recountRecord(px, dates, sideOf(crossed(weeklyK(withRange(px), cfg), cfg, carried(cfg)), w.c.side), w.c.side, w.c.targetPct, w.c.minHold), `oscillators W/D ${what} ${t}`);
      counted += w.row(t).signals;
    }
    // A metric on projected bars.
    const mw = await evalRun(names, { ...ask, frequency: "weekly_on_daily" }, { ...settings, metric: "P/FFO LTM" });
    holdRecord(mw.row("AAA"), recountRecord(priceOf("AAA"), dates, sideOf(crossed(weeklyK(flat(metricOf("AAA")), cfg), cfg, carried(cfg)), mw.c.side), mw.c.side, mw.c.targetPct, mw.c.minHold), `oscillators W/D on a metric ${what}`);
    counted += mw.row("AAA").signals;
  }
  assert.ok(counted >= 300, `${counted} signals counted again`);
  // On a metric the page reads the Stochastic on closes alone and names the metric to its handler; the EWO reads a metric too.
  assert.deepEqual([e.settings({ frequency: "daily", side: "long", targetPct: 5, minHold: 0, period: "10y" } as never, sc.settings.parse({ metric: "P/FFO LTM" })).closeOnlyRun, e.settings({ frequency: "daily", side: "long", targetPct: 5, minHold: 0, period: "10y" } as never, sc.settings.parse({})).runMetric], [true, null]);
  const ewoPlain = (await evalRun(names, {}, { family: "ewo" })).row("AAA"), ewoMetric = (await evalRun(names, {}, { family: "ewo", metric: "P/FFO LTM" })).row("AAA");
  assert.ok(ewoMetric.signals > 0 && JSON.stringify(ewoMetric.record.map((x: any) => x.date)) !== JSON.stringify(ewoPlain.record.map((x: any) => x.date)), "the EWO of the metric fires on other bars");
  near(ewoMetric.record[0].entry, priceOf("AAA")[dates.indexOf(ewoMetric.record[0].date)], "and its entry is the price");
  assert.equal((await evalRun(names, {}, { metric: "No Such Metric" })).row("AAA").none, true);

  // ── Screen: the last crossing, either way, within the window.
  const hitsOf = async (subject: Subject, ask: Partial<ScreenAsk>, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
    const c: ScreenAsk = { frequency: sc.defaults.frequency, period: sc.defaults.datePreset, firingFilter: "recent", firingBars: sc.defaults.firingBars, ...ask };
    const spec = JSON.parse(JSON.stringify(sc.spec(c, sc.settings.parse(settings), subjectMetas(subject) ?? list!, subject)));
    return { spec, hits: await ADAPTERS[sc.kind](spec) };
  };
  const heldHits = (hits: any[], want: { subject: string; last: { at: number; dir: number } | undefined }[], within: number, what: string) => {
    const firing = want.filter((x) => x.last && dates.length - 1 - x.last.at <= within);
    assert.deepEqual(hits.map((h) => h.subject).sort(), firing.map((x) => x.subject).sort(), what);
    for (const h of hits) { const x = firing.find((y) => y.subject === h.subject)!; assert.deepEqual([h.date, h.direction], [dates[x.last!.at], x.last!.dir], `${what} ${h.subject}`); }
    return hits.length;
  };
  const five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  let screened = 0;
  for (const [settings, within] of [[{}, 15], [{ k_period: 5, smooth_k: 1, smooth_d: 3, oversold: 25, overbought: 75 }, 5], [{ k_period: 21, smooth_k: 5 }, 40]] as [Record<string, any>, number][]) {
    const cfg = cfgOf(sc.settings.parse(settings)), what = JSON.stringify(settings);
    const onMetric = await hitsOf(names, { firingBars: within }, { ...settings, metric: "P/FFO LTM" }, five);
    screened += heldHits(onMetric.hits, five.map((x) => ({ subject: x.ticker, last: crossed(dailyK(flat(metricOf(x.ticker)), cfg), cfg, 1).at(-1) })), within, `oscillators screen on a metric ${what}`);
    assert.deepEqual([onMetric.spec.metric, onMetric.spec.tickerList.length, onMetric.spec.combinedBasket], ["P/FFO LTM", 5, null]);
    assert.ok(onMetric.hits.every((h) => h.key.startsWith("P/FFO LTM|") && h.label.endsWith(" on P/FFO LTM")), onMetric.hits[0]?.label);
    const labels = ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA", "AAA/NEW"];
    const onPairs = await hitsOf(pairsOf(...labels), { firingBars: within }, settings);
    screened += heldHits(onPairs.hits, labels.filter((l) => l !== "AAA/NEW").map((l) => { const [a, b] = l.split("/"); return { subject: l, last: crossed(dailyK(flat(ratioOf(a, b)), cfg), cfg, 1).at(-1) }; }), within, `oscillators screen on pairs ${what}`);
    assert.deepEqual([onPairs.spec.tickerList[0], onPairs.spec.combinedBasket, "metric" in onPairs.spec], [{ ticker: "__PAIR__:AAA:BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }, null, false]);
    const onBasket = await hitsOf(basketOf(...BASKET), { firingBars: within }, settings);
    screened += heldHits(onBasket.hits, [{ subject: basketRow, last: crossed(dailyK(withRange(indexOf(BASKET)), cfg), cfg, 1).at(-1) }], within, `oscillators screen on a basket ${what}`);
    assert.deepEqual([onBasket.spec.combinedBasket, onBasket.spec.tickerList], [{ name: "AAA+BBB+T1", tickers: BASKET }, [{ ticker: basketRow, name: basketRow }]]);
    const onWeeks = await hitsOf(names, { firingBars: within, frequency: "weekly_on_daily" }, settings, five);
    screened += heldHits(onWeeks.hits, five.map((x) => ({ subject: x.ticker, last: crossed(weeklyK(withRange(priceOf(x.ticker)), cfg), cfg, 1).at(-1) })), within, `oscillators screen W/D ${what}`);
    assert.equal(onWeeks.spec.frequency, "weekly_on_daily");
  }
  assert.ok(screened >= 12, `${screened} firing series held to the recount`);

  // ── Optimize, the Stochastic: every third of the fifty best configurations' buys and sells, counted from its warm-up
  // (the three lengths and half a year) on.
  const run2 = RESEARCH[op.kind] as (spec: any) => Promise<any>;
  const optRun = async (subject: Subject, frequency: string, settings: Record<string, unknown>, list?: { ticker: string; name: string }[], period = "10y") => {
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period, target_return_pct: 5 }, op.settings.parse(settings) as never, subject)));
    return { spec, rows: (await run2({ ...spec, list: subjectMetas(subject) ?? list, datePreset: period, top: 162 })).rows as any[] };
  };
  const holdSweep = (row: any, lineFor: (cfg: Cfg) => (number | null)[], startOf: (cfg: Cfg) => number, what: string, every = 3) => {
    assert.equal(row.swept, 162, what);
    let sides = 0;
    for (const c of (row.configs as any[]).filter((_, k) => k % every === 0)) {
      const [, k, sk, sd, os, ob] = /^Stoch(?: close-only)?\((\d+),(\d+),(\d+)\) (\d+)\/(\d+)$/.exec(c.label)!.map(Number), cfg = { k, sk, sd, os, ob }, xs = crossed(lineFor(cfg), cfg, startOf(cfg));
      for (const s of c.sides) { assert.equal(s.signals, xs.filter((x) => x.dir === (s.direction === "buy" ? 1 : -1)).length, `${what} ${c.label} ${s.side}`); sides++; }
    }
    assert.ok(sides >= 30, `${what}: ${sides} sides counted again`);
  };
  const one = [{ ticker: "AAA", name: "AAA" }], half = (cfg: Cfg) => lengths(cfg) + 126;
  holdSweep((await optRun(names, "daily", {}, one)).rows[0], (cfg) => dailyK(withRange(priceOf("AAA")), cfg), half, "oscillators on a name");
  const onMetric = await optRun(names, "daily", { metric: "P/FFO LTM" }, one);
  assert.deepEqual([onMetric.spec.metric, onMetric.spec.settings.closeOnly, onMetric.rows[0].configs[0].label.startsWith("Stoch close-only(")], ["P/FFO LTM", true, true]);
  holdSweep(onMetric.rows[0], (cfg) => dailyK(flat(metricOf("AAA")), cfg), half, "oscillators on a metric");
  const onPairs = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily", {});
  assert.deepEqual(["combinedBasket" in onPairs.spec, onPairs.rows.map((r) => [r.ticker, !!r.none, r.bars ?? null])], [false, [["AAA/BBB", false, dates.length], ["T1/SOLO", false, dates.length], ["AAA/NEW", true, null]]]);
  holdSweep(onPairs.rows[0], (cfg) => dailyK(flat(ratioOf("AAA", "BBB")), cfg), half, "oscillators on a pair");
  holdSweep(onPairs.rows[1], (cfg) => dailyK(flat(ratioOf("T1", "SOLO")), cfg), half, "oscillators on another pair");
  const onBasket = await optRun(basketOf(...BASKET), "daily", {});
  assert.deepEqual([onBasket.spec.combinedBasket, onBasket.rows.map((r) => r.ticker)], [{ name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
  holdSweep(onBasket.rows[0], (cfg) => dailyK(withRange(indexOf(BASKET)), cfg), half, "oscillators on a basket");
  // Projected bars, every listed configuration on four names over three date ranges: a configuration starts its
  // three lengths in weeks (× 5 bars) and half a year in, so a crossing before that is in no count.
  let early = 0;
  for (const period of ["10y", "5y", "3y"]) {
    const start = createDateRangeFromPreset(period).start as string, lo = axis.findIndex((d) => d >= start), ds = axis.slice(lo);
    const onWeeks = await optRun(names, "weekly_on_daily", {}, ["AAA", "BBB", "T1", "SOLO"].map((ticker) => ({ ticker, name: ticker })), period);
    assert.deepEqual([onWeeks.spec.settings.frequency, onWeeks.rows[0].bars], ["weekly_on_daily", ds.length]);
    for (const row of onWeeks.rows) {
      const bars = withRange(series[row.ticker].slice(lo));
      holdSweep(row, (cfg) => weeklyK(bars, cfg, ds), carried, `oscillators W/D ${period} ${row.ticker}`, 1);
      for (const c of row.configs as any[]) {
        const [, k, sk, sd, os, ob] = /^Stoch\((\d+),(\d+),(\d+)\) (\d+)\/(\d+)$/.exec(c.label)!.map(Number), cfg = { k, sk, sd, os, ob };
        early += crossed(weeklyK(bars, cfg, ds), cfg, half(cfg)).filter((x) => x.at < carried(cfg)).length;
      }
    }
  }
  assert.ok(early >= 5, `${early} crossings in the weeks before a configuration starts, left out`);
  // A side's average return a month on is the price's after a metric's signal, and the ratio's own on a pair.
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  let held = 0;
  for (const [row, bars, returnOn] of [[onMetric.rows[0], flat(metricOf("AAA")), priceOf("AAA")], [onPairs.rows[0], flat(ratioOf("AAA", "BBB")), ratioOf("AAA", "BBB")]] as [any, Bars, number[]][]) {
    for (const c of (row.configs as any[]).filter((_, k) => k % 3 === 0)) {
      const [, k, sk, sd, os, ob] = /^Stoch(?: close-only)?\((\d+),(\d+),(\d+)\) (\d+)\/(\d+)$/.exec(c.label)!.map(Number), cfg = { k, sk, sd, os, ob };
      for (const s of c.sides) {
        const after = crossed(dailyK(bars, cfg), cfg, half(cfg)).filter((x) => x.dir === (s.direction === "buy" ? 1 : -1) && x.at + 21 < returnOn.length).map((x) => returnOn[x.at + 21] / returnOn[x.at] - 1);
        if (after.length) { near(s.summary.avgReturn["1M"], mean(after), `${c.label} ${s.side}: the return a month after the signal`); held++; }
      }
    }
  }
  assert.ok(held >= 40, `${held} sides' returns held`);
  // The EWO runs on each too, on its own grid; a name without the metric says why, a short basket is skipped.
  for (const [what, subject, settings] of [["a metric", names, { family: "ewo", metric: "P/FFO LTM" }], ["a pair", pairsOf("AAA/BBB"), { family: "ewo" }], ["a basket", basketOf(...BASKET), { family: "ewo" }]] as [string, Subject, Record<string, unknown>][]) {
    const r = (await optRun(subject, "daily", settings, one)).rows[0];
    assert.ok(!r.none && r.swept > 1000 && r.bars === dates.length && /^EWO\(/.test(r.configs[0].label), `the EWO on ${what}: ${r.swept} configurations`);
  }
  const none = (await optRun(names, "daily", { metric: "No Such Metric" }, one)).rows[0];
  assert.deepEqual([none.none, none.why], [true, 'no "No Such Metric" on this name, or under a year of it']);
  assert.deepEqual([(await optRun(basketOf("NEW", "NEW2"), "daily", {})).rows[0].none, (await optRun(names, "daily", {}, [{ ticker: "NEW", name: "NEW" }])).rows[0].none], [true, true]);

  // The bars each entry offers are the page's Frequency buttons for a list of names, less the hourly ones; the page's
  // Evaluate has a Pair mode and no combined basket.
  const page = fs.readFileSync("client/src/pages/Oscillators.tsx", "utf8"), evalMod = fs.readFileSync("client/src/lib/oscillatorsEvaluate.ts", "utf8");
  assert.ok(page.includes('mode === "pair" || mode === "pairCombo" ? ["daily"]') && page.includes(": priceOnlyMode || pickedMetric ? undefined") && page.includes(': ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"]'));
  assert.ok(page.includes("const closeOnlyRun = stochCloseOnly || !!runMetric;") && page.includes("const runMetric = priceOnlyMode ? null : pickedMetric;"));
  assert.ok(evalMod.includes('mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";') && !/basket/i.test(evalMod.slice(evalMod.indexOf("export async function oscEvaluateRun"))));
  assert.deepEqual([op.frequencies, sc.frequencies, Object.keys(e.subjects ?? {}), Object.keys(sc.subjects ?? {})], [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["pairs"], ["pairs", "basket"]]);
});

// ── Slow Stochastic and HARSI widened (the plan's B5): a metric as the input, pairs and the names as one basket ──
test("Slow Stochastic and HARSI on a metric, on pairs and on the names as one basket: the indicator of that series, each signal counted again", async () => {
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
  const priceOf = (t: string) => series[t].slice(from), metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from);
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" };
  // The bars a series is read on: a name and a basket with the test site's high and low (1% either side), a metric and
  // a ratio as their own high and low.
  type Bars = { h: number[]; l: number[]; c: number[] };
  const withRange = (c: number[]): Bars => ({ h: c.map((v) => v * 1.01), l: c.map((v) => v * 0.99), c }), flat = (c: number[]): Bars => ({ h: c, l: c, c });
  type Sig = { at: number; dir: number };
  const sideOf = (xs: Sig[], side: string) => xs.filter((x) => x.dir === (side === "long" || side === "buy" ? 1 : -1)).map((x) => x.at);
  // The sweeps' wait: after a signal counted, the next `hold` bars count none, either way.
  const heldApart = (xs: Sig[], hold: number) => { const out: Sig[] = []; let until = -1; for (const x of xs) { if (hold > 0 && x.at < until) continue; out.push(x); if (hold > 0) until = x.at + hold; } return out; };
  const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const three = ["AAA", "BBB", "T1"], five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker })), one = [{ ticker: "AAA", name: "AAA" }];
  const labels = ["AAA/BBB", "BBB/AAA", "T1/SOLO", "SOLO/AAA", "AAA/NEW"];
  // The series each subject is read on, and the series what followed is read on.
  const subjects: { what: string; subject: Subject; settings: Record<string, unknown>; rows: { row: string; bars: Bars; returnOn: number[] }[]; none?: string }[] = [
    { what: "a metric", subject: names, settings: { metric: "P/FFO LTM" }, rows: three.map((t) => ({ row: t, bars: flat(metricOf(t)), returnOn: priceOf(t) })) },
    { what: "pairs", subject: pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), settings: {}, rows: [["AAA", "BBB"], ["T1", "SOLO"]].map(([a, b]) => ({ row: `${a}/${b}`, bars: flat(ratioOf(a, b)), returnOn: ratioOf(a, b) })), none: "AAA/NEW" },
    { what: "a basket", subject: basketOf(...BASKET), settings: {}, rows: [{ row: basketRow, bars: withRange(indexOf(BASKET)), returnOn: indexOf(BASKET) }] },
  ];

  for (const page of ["slowstoch", "harsi"] as const) {
    const e = EVALUATE.find((x) => x.key === page)!, sc = SCREENS.find((x) => x.key === page)!, op = OPT.find((x) => x.key === page)!;
    // The page's signals on a series, from `start` on: the line from the engine, the crossings counted here.
    const signalsOf = (b: Bars, s: Record<string, any>, start: number): Sig[] => {
      const out: Sig[] = [];
      if (page === "harsi") {
        // The RSI line (centred on 0) coming back up through the oversold level is a buy, down through the overbought one a sell.
        const rsi = doorHarsi(b.c, b.h, b.l, { candleLength: s.candle_length, candleSmoothing: s.candle_smoothing ?? HD.candleSmoothing, rsiLength: s.rsi_length, rsiSmoothed: HD.rsiSmoothed, stochLength: s.stoch_length ?? 14, smoothK: s.smooth_k ?? 3, smoothD: s.smooth_d ?? 3, stochFit: HD.stochFit }).rsi as (number | null)[];
        for (let i = Math.max(1, start); i < rsi.length; i++) {
          const cur = rsi[i], prev = rsi[i - 1];
          if (cur == null || prev == null) continue;
          if (prev <= s.oversold && cur > s.oversold) out.push({ at: i, dir: 1 }); else if (prev >= s.overbought && cur < s.overbought) out.push({ at: i, dir: -1 });
        }
        return out;
      }
      const line = stochSeries(b.h, b.l, b.c, s.k_length, s.smooth_d, s.smooth_k);
      for (let i = Math.max(1, start); i < line.k.length; i++) {
        const [k, kp, d, dp] = [line.k[i], line.k[i - 1], line.d[i], line.d[i - 1]];
        if (k == null || kp == null) continue;
        let dir = 0;
        if (s.signal === "k_threshold") dir = kp <= s.oversold && k > s.oversold ? 1 : kp >= s.overbought && k < s.overbought ? -1 : 0;
        else if (d == null || dp == null) continue;
        else if (s.signal === "kd_cross") dir = kp <= dp && k > d ? 1 : kp >= dp && k < d ? -1 : 0;
        else dir = kp <= dp && k > d && k < s.oversold && d < s.oversold ? 1 : kp >= dp && k < d && k > s.overbought && d > s.overbought ? -1 : 0;
        if (dir) out.push({ at: i, dir });
      }
      return out;
    };
    // Evaluate and Screen read a configuration from its own lengths and a few bars on.
    const ownStart = (s: Record<string, any>) => (page === "harsi" ? Math.max(s.candle_length, s.rsi_length, s.stoch_length) + 30 : s.k_length + s.smooth_k + s.smooth_d + 20);
    const cases: [Record<string, any>, Record<string, any>][] = page === "harsi"
      ? [[{}, {}], [{ side: "short", targetPct: 3 }, { rsi_length: 7, overbought: 15, oversold: -15 }], [{ minHold: 10 }, { candle_length: 21, rsi_length: 9, overbought: 25, oversold: -25 }]]
      : [[{}, { signal: "k_threshold" }], [{ side: "short", targetPct: 3 }, { signal: "kd_cross", k_length: 5, smooth_k: 1, smooth_d: 3 }], [{ minHold: 10 }, { signal: "kd_cross_in_zone", k_length: 9, overbought: 75, oversold: 25 }]];

    // ── Evaluate: the signals to the side asked for on the series, and what the price (or the ratio, or the index) did after.
    const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
      const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
      const s = sc.settings.parse(settings) as Record<string, any>;
      const list = subjectMetas(subject) ?? three.map((ticker) => ({ ticker, name: ticker }));
      const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c as never, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
      return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
    };
    let counted = 0;
    for (const [ask, settings] of cases) {
      for (const x of subjects) {
        const r = await evalRun(x.subject, ask, { ...settings, ...x.settings }), what = `${page} on ${x.what} ${JSON.stringify([ask, settings])}`;
        assert.deepEqual(r.rows.filter((y) => !y.none).map((y) => y.ticker), x.rows.map((y) => y.row), what);
        for (const y of x.rows) {
          assert.deepEqual([r.row(y.row).bars, r.row(y.row).from], [dates.length, dates[0]], `${what} ${y.row}: daily bars inside the date range`);
          holdRecord(r.row(y.row), recountRecord(y.returnOn, dates, sideOf(signalsOf(y.bars, r.s, ownStart(r.s)), r.c.side), r.c.side, r.c.targetPct, r.c.minHold), `${what} ${y.row}`);
          counted += r.row(y.row).signals;
        }
        if (x.none) assert.equal(r.row(x.none).none, true, `${what}: a leg with under a year of days`);
      }
      // A metric's signals aren't the price's own, and an entry is the price.
      const plain = (await evalRun(names, ask, settings)).row("AAA"), onMetric = (await evalRun(names, ask, { ...settings, metric: "P/FFO LTM" })).row("AAA");
      assert.notDeepEqual(plain.record.map((y: any) => y.date), onMetric.record.map((y: any) => y.date), `${page} ${JSON.stringify(settings)}: other bars on the metric`);
      near(onMetric.record[0].entry, priceOf("AAA")[dates.indexOf(onMetric.record[0].date)], `${page}: an entry on the price`);
    }
    assert.ok(counted >= 150, `${page}: ${counted} signals counted again`);
    // A metric on weekly bars: the metric's weeks, entries at the price's weekly closes. A name without the metric has no record.
    const wk = (await evalRun(names, { frequency: "weekly" }, { ...cases[0][1], metric: "P/FFO LTM" })).row("AAA"), day = (await evalRun(names, {}, { ...cases[0][1], metric: "P/FFO LTM" })).row("AAA");
    assert.ok(wk.bars < day.bars / 4 && wk.signals >= 1 && wk.signals < day.signals, `${page}: ${wk.signals} weekly signals on ${wk.bars} bars of the metric`);
    for (const y of wk.record) near(y.entry, priceOf("AAA")[dates.indexOf(y.date)], `${page}: a weekly entry on the price`);
    assert.equal((await evalRun(names, {}, { ...cases[0][1], metric: "No Such Metric" })).row("AAA").none, true);
    const datesOf = async (metric?: string) => (await evalRun(names, {}, { ...cases[0][1], ...(metric ? { metric } : {}) })).row("AAA").record.map((y: any) => y.date);
    assert.deepEqual([await datesOf("close"), await datesOf("price")], [await datesOf(), await datesOf()], "the price by any of its names is the price");

    // ── Screen: the last signal, either way, within the window.
    const hitsOf = async (subject: Subject, ask: Partial<ScreenAsk>, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
      const c: ScreenAsk = { frequency: sc.defaults.frequency, period: sc.defaults.datePreset, firingFilter: "recent", firingBars: sc.defaults.firingBars, ...ask };
      const s = sc.settings.parse(settings) as Record<string, any>;
      const spec = JSON.parse(JSON.stringify(sc.spec(c, s, subjectMetas(subject) ?? list!, subject)));
      return { s, spec, hits: await ADAPTERS[sc.kind](spec) };
    };
    const heldHits = (hits: any[], want: { subject: string; last: Sig | undefined }[], within: number, what: string) => {
      const firing = want.filter((x) => x.last && dates.length - 1 - x.last.at <= within);
      assert.deepEqual(hits.map((h) => h.subject).sort(), firing.map((x) => x.subject).sort(), what);
      for (const h of hits) { const x = firing.find((y) => y.subject === h.subject)!; assert.deepEqual([h.date, h.direction], [dates[x.last!.at], x.last!.dir], `${what} ${h.subject}`); }
      return hits.length;
    };
    const modeKey = page === "harsi" ? "runMode" : "mode", basketKey = page === "harsi" ? "combinedBasket" : "basketObj";
    let screened = 0;
    for (const [[, settings], within] of cases.map((c, i) => [c, [15, 5, 60][i]] as const)) {
      const what = `${page} screen ${JSON.stringify(settings)}`;
      const onMetric = await hitsOf(names, { firingBars: within }, { ...settings, metric: "P/FFO LTM" }, five);
      screened += heldHits(onMetric.hits, five.map((x) => ({ subject: x.ticker, last: signalsOf(flat(metricOf(x.ticker)), onMetric.s, ownStart(onMetric.s)).at(-1) })), within, `${what} on a metric`);
      assert.deepEqual([onMetric.spec.metric, onMetric.spec.tickerList.length, onMetric.spec[basketKey], onMetric.spec.settings[modeKey]], ["P/FFO LTM", 5, null, "basket"]);
      assert.ok(onMetric.hits.every((h) => h.key.startsWith("P/FFO LTM|") && h.label.endsWith(" on P/FFO LTM")), onMetric.hits[0]?.label);
      const onPairs = await hitsOf(pairsOf(...labels), { firingBars: within }, settings);
      screened += heldHits(onPairs.hits, labels.filter((l) => l !== "AAA/NEW").map((l) => { const [a, b] = l.split("/"); return { subject: l, last: signalsOf(flat(ratioOf(a, b)), onPairs.s, ownStart(onPairs.s)).at(-1) }; }), within, `${what} on pairs`);
      assert.deepEqual([onPairs.spec.tickerList[0], onPairs.spec[basketKey], "metric" in onPairs.spec, onPairs.spec.settings[modeKey]], [{ ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }, null, false, "pairCombo"]);
      const onBasket = await hitsOf(basketOf(...BASKET), { firingBars: within }, settings);
      screened += heldHits(onBasket.hits, [{ subject: basketRow, last: signalsOf(withRange(indexOf(BASKET)), onBasket.s, ownStart(onBasket.s)).at(-1) }], within, `${what} on a basket`);
      assert.deepEqual([onBasket.spec[basketKey], onBasket.spec.tickerList, onBasket.spec.settings[modeKey]], [{ name: "AAA+BBB+T1", tickers: BASKET }, [{ ticker: basketRow, name: basketRow }], "basket"]);
    }
    assert.ok(screened >= 6, `${page}: ${screened} firing series held to the recount`);
    const plainSpec = (await hitsOf(names, {}, cases[0][1], five)).spec;
    assert.deepEqual(["metric" in plainSpec, plainSpec[basketKey], plainSpec.settings[modeKey]], [false, null, "basket"]);

    // ── Optimize, the standard grid: each listed configuration's buys and sells on the series, counted from the
    // sweep's own start on, a signal inside the wait left out; and a side's average return a month on.
    const run2 = RESEARCH[op.kind] as (spec: any) => Promise<any>;
    const optRun = async (subject: Subject, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
      const s = op.settings.parse({ grid: "standard", ...settings }) as Record<string, any>;
      const spec = JSON.parse(JSON.stringify(op.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, s as never, subject)));
      return { s, spec, rows: (await run2({ ...spec, list: subjectMetas(subject) ?? list, datePreset: "10y", top: 400 })).rows as any[] };
    };
    // A configuration read back from its row, and the bar the sweep reads it from: Slow Stochastic from the grid's
    // longest lengths and 20 bars, HARSI from three times the configuration's longest length (60 bars at least).
    const cfgOf = (c: any, signal: string): Record<string, any> => {
      if (page === "slowstoch") return { signal, k_length: c.config.kLength, smooth_k: c.config.smoothK, smooth_d: c.config.smoothD, overbought: c.config.obThreshold, oversold: c.config.osThreshold };
      const [, cl, rl, ob, os] = /^CL(\d+) RSI(\d+) OB(-?\d+)\/OS(-?\d+)$/.exec(c.label)!.map(Number);
      return { candle_length: cl, rsi_length: rl, overbought: ob, oversold: os };
    };
    const sweepStart = (cfg: Record<string, any>) => (page === "slowstoch" ? 21 + 3 + 5 + 20 : Math.max(60, Math.max(cfg.candle_length, cfg.rsi_length, 14) * 3));
    const holdSweep = (row: any, s: Record<string, any>, bars: Bars, returnOn: number[], what: string) => {
      let sides = 0, returns = 0;
      for (const c of (row.configs as any[]).filter((_, k) => k % 4 === 0)) {
        const cfg = cfgOf(c, s.signal), kept = heldApart(signalsOf(bars, cfg, sweepStart(cfg)), s.min_hold_bars);
        for (const side of c.sides) {
          const at = sideOf(kept, side.direction);
          assert.equal(side.signals, at.length, `${what} ${c.label} ${side.direction}`);
          sides++;
          const after = at.filter((i) => i + 21 < returnOn.length).map((i) => returnOn[i + 21] / returnOn[i] - 1);
          if (after.length && after.length === at.length) { near(side.summary.avgReturn["1M"], mean(after), `${what} ${c.label} ${side.direction}: the return a month on`); returns++; }
        }
      }
      return [sides, returns];
    };
    const signalsSwept = page === "slowstoch" ? [{ signal: "k_threshold" }, { signal: "kd_cross", min_hold_bars: 10 }, { signal: "kd_cross_in_zone" }] : [{ signal: "rsi_threshold" }, { signal: "rsi_threshold", min_hold_bars: 10 }];
    let sides = 0, returns = 0;
    for (const settings of signalsSwept) {
      for (const x of subjects) {
        const r = await optRun(x.subject, { ...settings, ...x.settings }, three.map((ticker) => ({ ticker, name: ticker }))), what = `${page} sweep on ${x.what} ${JSON.stringify(settings)}`;
        assert.deepEqual(r.rows.map((y) => [y.ticker, !!y.none]), [...x.rows.map((y) => [y.row, false]), ...(x.none ? [[x.none, true]] : [])], what);
        assert.deepEqual([r.spec.settings[modeKey], r.spec.metric ?? null, r.spec.combinedBasket ?? null], [x.subject.kind === "pairs" ? "pairCombo" : "basket", x.settings.metric ?? null, x.subject.kind === "basket" ? { name: "AAA+BBB+T1", tickers: BASKET } : null], what);
        for (const y of x.rows.slice(0, 2)) {
          const row = r.rows.find((z) => z.ticker === y.row);
          assert.equal(row.bars, dates.length, `${what} ${y.row}: daily bars inside the date range`);
          const [a, b] = holdSweep(row, r.s, y.bars, y.returnOn, `${what} ${y.row}`);
          sides += a; returns += b;
        }
      }
    }
    assert.ok(sides >= 150 && returns >= 60, `${page}: ${sides} sides counted again, ${returns} sides' returns held`);
    // A name without the metric says why; without one, too little history is just that; a short basket is skipped.
    const none = (await optRun(names, { metric: "No Such Metric" }, one)).rows[0];
    assert.deepEqual([none.none, none.why], [true, 'no "No Such Metric" on this name, or under a year of it']);
    const young = (await optRun(names, {}, [{ ticker: "NEW", name: "NEW" }])).rows[0];
    assert.deepEqual([young.none, "why" in young, (await optRun(basketOf("NEW", "NEW2"), {})).rows[0].none], [true, false, true]);

    // The page offers pairs and its combined basket daily bars alone, and its Evaluate has a Pair mode and a combined basket.
    const src = fs.readFileSync(page === "harsi" ? "client/src/pages/HarsiOptimizer.tsx" : "client/src/pages/SlowStochOptimizer.tsx", "utf8"), m = page === "harsi" ? "runMode" : "mode";
    assert.ok(src.includes(`${m} === "pair" || ${m} === "pairCombo" || (${m} === "basket" && basketMode === "combined") ? ["daily"]`) && src.includes(': inputMetricOf(inputSelection) ? ["daily", "weekly", "monthly"] : ["daily", "weekly", "monthly", "hourly"]);'), `${page}: the page's Frequency rule`);
    const evalMod = fs.readFileSync(page === "harsi" ? "client/src/lib/harsiEvaluate.ts" : "client/src/lib/slowStochEvaluate.ts", "utf8");
    assert.ok(evalMod.includes(`${m} === "pair"`) && evalMod.includes('basketMode === "combined"') && evalMod.includes("getBasketOhlc("), `${page}: Evaluate's pair and combined basket`);
    for (const entry of [op, sc, e]) {
      // Optimize lists hourly bars too (single names on the price); the Screen and Evaluate keep the three.
      assert.deepEqual([entry.frequencies, Object.keys(entry.subjects ?? {})], [entry === op ? ["daily", "weekly", "monthly", "hourly"] : undefined, ["pairs", "basket"]], `${page}: daily, weekly and monthly bars; pairs and a basket`);
      assert.match(entry.subjects!.basket!.refuse({ frequency: "weekly" } as never, {}) ?? "", /a basket runs on daily bars here/);
      assert.equal(entry.subjects!.basket!.refuse({ frequency: "daily" } as never, {}), undefined);
    }
  }
});

// ── Z-Score and Momentum on a pair: the ratio inside the date range (the pages read it on every day both legs
// have until 2026-12-28) ──
import { runZscoreItem as Z_ITEM } from "@/lib/zscoreEngine";
import { runZscoreSweep as Z_SWEEP } from "@/lib/zscoreSweep";
import { zEvaluateRun as Z_EVALUATE } from "@/lib/zscoreEvaluate";
import { runMomentumItem as MOM_ITEM } from "@/lib/momentumEngine";
import { runMomentumSweep as MOM_SWEEP } from "@/lib/momentumSweep";
import { momEvaluateRun as MOM_EVALUATE } from "@/lib/momentumEvaluate";

test("Z-Score and Momentum on a pair: the ratio inside the date range, in the Optimize run and in Evaluate", async () => {
  const ratio = series.AAA.map((v, i) => v / series.BBB[i]);
  const from10 = axis.findIndex((d) => d >= (createDateRangeFromPreset("10y").start as string));
  const from3 = axis.findIndex((d) => d >= (createDateRangeFromPreset("3y").start as string)), to3 = axis.length - 300;
  // The ranges as each page writes them: a start and an end; "All" is no start on Momentum (the shared presets) and
  // 1900 on Z-Score (its own).
  const ranges: [string, unknown, number, number][] = [
    ["ten years", { start: axis[from10], end: axis.at(-1) }, from10, axis.length], ["a range that ends early", { start: axis[from3], end: axis[to3 - 1] }, from3, to3],
    ["All", { start: null, end: null }, 0, axis.length], ["Z-Score's All", { start: "1900-01-01", end: axis.at(-1) }, 0, axis.length],
  ];
  const short = { start: axis[axis.length - 200], end: axis.at(-1) };
  const pairRow = { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" };
  const heldBars = (ctx: any, lo: number, hi: number, what: string) => {
    assert.deepEqual([ctx.mode, ctx.prices.length, ctx.dates[0], ctx.dates.at(-1), ctx.globalIndices[0], ctx.globalIndices.at(-1)], ["pair", hi - lo, axis[lo], axis[hi - 1], lo, hi - 1], `${what}: the bars read`);
    assert.deepEqual(ctx.prices, ratio.slice(lo, hi), `${what}: the ratio`);
  };

  // ── Z-Score, Optimize: what the sweep is handed, and the row's bars. Pair Combo rows carry their legs; the page's
  // Pair mode names them in its state.
  const zOp = OPT.find((x) => x.key === "z")!;
  const zSettings = (zOp.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, zOp.settings.parse({ metric: "close" }) as never) as any).settings;
  for (const [what, dateRange, lo, hi] of ranges) {
    let handed: any = null;
    const slot = await Z_ITEM(pairRow, { ...zSettings, mode: "pairCombo", dateRange }, { globalDates: axis, basketObj: null, sweep: async (p) => { handed = p; return Z_SWEEP(p); } });
    assert.deepEqual([handed.metricSeries, handed.priceSeries], [ratio.slice(lo, hi), ratio.slice(lo, hi)], `z ${what}: the sweep's series`);
    heldBars(slot.priceContext, lo, hi, `z ${what}`);
  }
  const zPair = await Z_ITEM({ ticker: "AAA/BBB", name: "AAA/BBB" }, { ...zSettings, mode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", dateRange: ranges[1][1] }, { globalDates: axis, basketObj: null, sweep: async (p) => Z_SWEEP(p) });
  heldBars(zPair.priceContext, from3, to3, "z, the page's Pair mode");
  // Under a year of days in the range is skipped, as a name is; a name's bars are as they were.
  const zSweep = async (p: any) => Z_SWEEP(p);
  assert.deepEqual([await Z_ITEM(pairRow, { ...zSettings, mode: "pairCombo", dateRange: short }, { globalDates: axis, basketObj: null, sweep: zSweep }),
    await Z_ITEM({ ticker: "AAA", name: "AAA" }, { ...zSettings, selectedMetric: "P/FFO LTM", dateRange: short }, { globalDates: axis, basketObj: null, sweep: zSweep })], [null, null]);
  const zName = await Z_ITEM({ ticker: "AAA", name: "AAA" }, { ...zSettings, selectedMetric: "P/FFO LTM", dateRange: ranges[1][1] }, { globalDates: axis, basketObj: null, sweep: zSweep });
  assert.deepEqual([zName.priceContext.prices.length, zName.priceContext.dates[0], zName.priceContext.dates.at(-1)], [to3 - from3, axis[from3], axis[to3 - 1]]);

  // ── Z-Score, Evaluate, the page's Pair mode: the z-score of the ratio by its definition (against the mean and the
  // population σ of the `window` values before it) going under −2, inside the range.
  const zOf = (xs: number[], w: number) => xs.map((v, i) => {
    const sl = xs.slice(Math.max(0, i - w), i), n = sl.length;
    if (n < 2) return null;
    const mean = sl.reduce((p, q) => p + q, 0) / n, sd = Math.sqrt(Math.max(0, sl.reduce((p, q) => p + q * q, 0) / n - mean * mean));
    return sd > 0 ? (v - mean) / sd : null;
  });
  const zEval = (dateRange: unknown) => Z_EVALUATE({ mode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", selectedTicker: "", tickers: [], basketTickers: [], basketMode: "separate", baskets: [],
    selectedMetric: "close", dateRange, frequency: "daily", freqKey: "daily", transform: "none", evalFracDiffD: 0.4, evalSignalType: "breakout", evalWindow: 63, evalThreshold: 2, evalSide: "long", targetReturn: 0.05, evalHold: 0 });
  let zSignals = 0;
  for (const [what, dateRange, lo, hi] of ranges) {
    const out = (await zEval(dateRange))!, c = ratio.slice(lo, hi), ds = axis.slice(lo, hi), z = zOf(c, 63), want: number[] = [];
    let prev: number | null = null;
    for (let i = 0; i < z.length; i++) { const cur = z[i]; if (cur == null) { prev = null; continue; } if (prev != null && prev >= -2 && cur < -2) want.push(i); prev = cur; }
    heldBars(out.priceContext, lo, hi, `z evaluate ${what}`);
    assert.deepEqual(out.result.signals.map((x: any) => x.date), want.map((i) => ds[i]), `z evaluate ${what}: each signal's bar`);
    for (const [k, i] of want.entries()) near(out.result.signals[k].entryPrice, c[i], `z evaluate ${what}: signal ${k + 1}'s entry is the ratio`);
    zSignals += want.length;
  }
  assert.ok(zSignals >= 20, `${zSignals} signals counted again`);
  assert.equal(await zEval({ start: axis[axis.length - 40], end: axis.at(-1) }), null, "under fifty days in the range: the page's own floor for a pair, on the days it reads");

  // ── Momentum, Optimize: the same of its run.
  const mOp = OPT.find((x) => x.key === "momentum")!;
  const mSettings = (mOp.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, mOp.settings.parse({}) as never) as any).settings;
  for (const [what, dateRange, lo, hi] of ranges) {
    let handed: any = null;
    const slot = await MOM_ITEM(pairRow, { ...mSettings, runMode: "pairCombo", dateRange }, { globalDates: axis, combinedBasket: null, sweep: async (p) => { handed = p; return MOM_SWEEP(p); } });
    assert.deepEqual([handed.closes, handed.effectivePrices, handed.hasRevisions], [ratio.slice(lo, hi), ratio.slice(lo, hi), false], `momentum ${what}: the sweep's series`);
    heldBars(slot.priceContext, lo, hi, `momentum ${what}`);
  }
  const mSweep = async (p: any) => MOM_SWEEP(p);
  const mPair = await MOM_ITEM({ ticker: "AAA/BBB", name: "AAA/BBB" }, { ...mSettings, runMode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", dateRange: ranges[1][1] }, { globalDates: axis, combinedBasket: null, sweep: mSweep });
  heldBars(mPair.priceContext, from3, to3, "momentum, the page's Pair mode");
  assert.deepEqual([await MOM_ITEM(pairRow, { ...mSettings, runMode: "pairCombo", dateRange: short }, { globalDates: axis, combinedBasket: null, sweep: mSweep }),
    await MOM_ITEM({ ticker: "AAA", name: "AAA" }, { ...mSettings, dateRange: short }, { globalDates: axis, combinedBasket: null, sweep: mSweep })], [null, null]);
  const mName = await MOM_ITEM({ ticker: "AAA", name: "AAA" }, { ...mSettings, dateRange: ranges[1][1] }, { globalDates: axis, combinedBasket: null, sweep: mSweep });
  assert.deepEqual(mName.priceContext.prices, series.AAA.slice(from3, to3));

  // ── Momentum, Evaluate, the page's Pair mode: the ratio's return over 63 bars coming up through 5%, inside the range.
  const mEval = (dateRange: unknown) => MOM_EVALUATE({ runMode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", selectedTicker: "", filteredByUniverse: [], basketTickers: [], basketMode: "separate", baskets: [],
    inputSelection: mSettings.inputSelection, dateRange, frequency: "daily", freqKey: "daily", rollAdj: true, signalMode: "momentum", momentumLookback: 63, evalThreshold: 0.05, evalRevLookback: 63, evalRevMetric: "FFO FY2", evalSide: "long", targetReturn: 0.05, minHold: 0 });
  let mSignals = 0;
  for (const [what, dateRange, lo, hi] of ranges) {
    const out = (await mEval(dateRange))!, c = ratio.slice(lo, hi), ds = axis.slice(lo, hi), want: number[] = [];
    let prevAbove: boolean | null = null;
    for (let i = 63; i < c.length; i++) { const above = (c[i] - c[i - 63]) / c[i - 63] >= 0.05; if (prevAbove !== null && !prevAbove && above) want.push(i); prevAbove = above; }
    heldBars(out.priceContext, lo, hi, `momentum evaluate ${what}`);
    assert.deepEqual(out.result.signals.map((x: any) => x.date), want.map((i) => ds[i]), `momentum evaluate ${what}: each signal's bar`);
    for (const [k, i] of want.entries()) near(out.result.signals[k].entryPrice, c[i], `momentum evaluate ${what}: signal ${k + 1}'s entry is the ratio`);
    mSignals += want.length;
  }
  assert.ok(mSignals >= 20, `${mSignals} signals counted again`);
  assert.equal(await mEval(short), null, "under a year of days: no record, as a name has none");

  // One rule for the four pages that had none: ROC's and Oscillators' is this one. Combo already clips a pair by its range.
  for (const file of ["client/src/lib/zscoreEngine.ts", "client/src/lib/zscoreEvaluate.ts", "client/src/lib/momentumEngine.ts", "client/src/lib/momentumEvaluate.ts"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.ok(src.includes("const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);") && !src.includes("ratio.prices.slice()") && !src.includes("closes: ratio.prices,"), file);
  }
  for (const file of ["client/src/lib/comboEngine.ts", "client/src/lib/comboEvaluate.ts"]) assert.match(fs.readFileSync(file, "utf8"), /const clipped = clipArraysByDateRange\(pairDates, dateRange, pairData\.prices, pairIndices\);/, file);
});

// ── Z-Score and Momentum widened (the plan's B5): the projected bars, pairs and the names as one basket ──
import { subjectSettled as SETTLED } from "../server/mcp/researchSubject";

// ── TVA on a pair: the ratio and leg A's volume inside the date range (the page read the ratio on every day both
// legs have, with no volume before the range, until 2026-12-28) ──
import { loadTvaWork as TVA_WORK } from "@/lib/tvaEngine";
import { tvaEvaluateRun as TVA_EVALUATE } from "@/lib/tvaEvaluate";
import { MIN_HISTORY_DAILY as TVA_MIN_DAILY } from "@/lib/tvaSweep";

test("TVA on a pair: the ratio and leg A's volume inside the date range, in the Optimize load and in Evaluate", async () => {
  const ratio = series.AAA.map((v, i) => v / series.BBB[i]);
  // Leg A's volume as the site answers it (the fixture's own formula).
  const volA = series.AAA.map((v, k) => Math.round(1e6 * (1 + 0.6 * Math.sin(k / 9) + 0.3 * Math.sin(v))));
  const from10 = axis.findIndex((d) => d >= (createDateRangeFromPreset("10y").start as string));
  const from3 = axis.findIndex((d) => d >= (createDateRangeFromPreset("3y").start as string)), to3 = axis.length - 300;
  const ranges: [string, unknown, number, number][] = [
    ["ten years", createDateRangeFromPreset("10y"), from10, axis.length], ["a range that ends early", { start: axis[from3], end: axis[to3 - 1] }, from3, to3], ["All", { start: null, end: null }, 0, axis.length],
  ];
  const short = { start: axis[axis.length - 200], end: axis.at(-1) };
  assert.ok(TVA_MIN_DAILY > 200 && TVA_MIN_DAILY <= 300, "the page's floor is about a year of days");
  const st = (runMode: string, dateRange: unknown, over: Record<string, unknown> = {}) => ({ runMode, resampleMode: "daily", frequency: "daily", dateRange, pairTickerA: "", pairTickerB: "", variant: null, ...over }) as any;
  const pairRow = { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" };
  const heldWork = (w: any, lo: number, hi: number, what: string) => {
    assert.ok(!("skip" in w), `${what}: ${w.skip}`);
    assert.deepEqual([w.freq, w.workDates.length, w.workDates[0], w.workDates.at(-1), w.workGlobalIndices[0], w.workGlobalIndices.at(-1), w.workGlobalIndices.length], ["daily", hi - lo, axis[lo], axis[hi - 1], lo, hi - 1, hi - lo], `${what}: the bars read`);
    assert.deepEqual([w.workPrices, w.dailyPrices], [ratio.slice(lo, hi), ratio.slice(lo, hi)], `${what}: the ratio`);
    assert.deepEqual(w.workVolumes, volA.slice(lo, hi), `${what}: leg A's volume on those days`);
    assert.ok(w.workVolumes.every((v: number) => v > 0), `${what}: no bar without volume`);
  };

  // ── Optimize: the page's load, for a Pair Combo row and for the page's Pair mode.
  for (const [what, dateRange, lo, hi] of ranges) {
    heldWork(await TVA_WORK(pairRow, st("pairCombo", dateRange), { globalDates: axis.slice(), combinedBasketDef: null }), lo, hi, `tva ${what}`);
    heldWork(await TVA_WORK({ ticker: "AAA/BBB", name: "AAA/BBB" }, st("pair", dateRange, { pairTickerA: "AAA", pairTickerB: "BBB" }), { globalDates: axis.slice(), combinedBasketDef: null }), lo, hi, `tva ${what}, the page's Pair mode`);
  }
  // Under the page's floor inside the range: skipped as a name is, each with the page's reason; a leg without volume too.
  assert.deepEqual([await TVA_WORK(pairRow, st("pairCombo", short), { globalDates: axis.slice(), combinedBasketDef: null }), await TVA_WORK({ ticker: "AAA", name: "AAA" }, st("basket", short), { globalDates: [], combinedBasketDef: null })],
    [{ skip: "insufficient pair history" }, { skip: "insufficient history" }]);
  assert.deepEqual(await TVA_WORK({ ticker: "NOVOL/BBB", name: "NOVOL/BBB", pairA: "NOVOL", pairB: "BBB" }, st("pairCombo", ranges[0][1]), { globalDates: axis.slice(), combinedBasketDef: null }), { skip: "no leg A volume (NOVOL)" });
  // A second leg listed later: the pair's days are the ones both legs have, and leg A's volume is read by its day.
  const lateFrom = axis.length - 1500;
  series.TLATE = series.BBB.map((v, i) => (i < lateFrom ? NaN : v));
  try {
    const late = await TVA_WORK({ ticker: "AAA/TLATE", name: "AAA/TLATE", pairA: "AAA", pairB: "TLATE" }, st("pairCombo", ranges[2][1]), { globalDates: axis.slice(), combinedBasketDef: null }) as any;
    assert.deepEqual([late.workDates[0], late.workPrices, late.workVolumes], [axis[lateFrom], ratio.slice(lateFrom), volA.slice(lateFrom)], "a later second leg");
  } finally { delete series.TLATE; }
  // A name's bars are as they were.
  const name = await TVA_WORK({ ticker: "AAA", name: "AAA" }, st("basket", ranges[1][1]), { globalDates: [], combinedBasketDef: null }) as any;
  assert.deepEqual([name.workPrices, name.workVolumes, name.workDates[0], name.workDates.at(-1)], [series.AAA.slice(from3, to3), volA.slice(from3, to3), axis[from3], axis[to3 - 1]]);

  // ── Evaluate, the page's Pair mode: the oscillator on the ratio and leg A's volume inside the range (the engine's
  // line on those bars), its crossings of 0 counted here.
  const tEval = (dateRange: unknown, evalSide = "long") => TVA_EVALUATE({ runMode: "pair", pairTickerA: "AAA", pairTickerB: "BBB", selectedTicker: "", filteredAllTickers: [], basketTickers: [], basketMode: "separate", baskets: [],
    inputSelection: defaultInputSelection, dateRange, resampleMode: "daily", length: 15, smo: 3, mult: 5, threshold: 0, signalType: "regime", evalSide, targetReturn: 0.05, minHold: 0 } as any);
  let signals = 0;
  for (const [what, dateRange, lo, hi] of ranges) for (const side of ["long", "short"]) {
    const out = (await tEval(dateRange, side)) as any, c = ratio.slice(lo, hi), v = volA.slice(lo, hi), ds = axis.slice(lo, hi);
    assert.ok(out && !("note" in out), `tva evaluate ${what}`);
    const ctx = out.priceContext;
    assert.deepEqual([ctx.mode, ctx.pairLegA, ctx.pairLegB, ctx.prices.length, ctx.dates[0], ctx.dates.at(-1), ctx.globalIndices[0], ctx.globalIndices.at(-1)], ["pair", "AAA", "BBB", hi - lo, axis[lo], axis[hi - 1], lo, hi - 1], `tva evaluate ${what}: the bars read`);
    assert.deepEqual([ctx.prices, ctx.volumes], [c, v], `tva evaluate ${what}: the ratio and leg A's volume`);
    const os = doorTva(c, v, 15, 3, 5).os as number[], want: number[] = [];
    for (let x = 16; x < os.length; x++) {
      if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
      if (side === "long" ? os[x - 1] <= 0 && os[x] > 0 : !(os[x - 1] <= 0 && os[x] > 0) && os[x - 1] >= 0 && os[x] < 0) want.push(x);
    }
    assert.deepEqual(out.result.signals.map((x: any) => x.date), want.map((i) => ds[i]), `tva evaluate ${what} ${side}: each signal's bar`);
    for (const [k, i] of want.entries()) near(out.result.signals[k].entryPrice, c[i], `tva evaluate ${what}: signal ${k + 1}'s entry is the ratio`);
    signals += want.length;
  }
  assert.ok(signals >= 60, `${signals} signals counted again`);
  assert.equal(await tEval(short), null, "under the page's floor inside the range: no record, as its other pair exits answer");

  // One rule: the pages that had none read a pair through it.
  for (const file of ["client/src/lib/tvaEngine.ts", "client/src/lib/tvaEvaluate.ts"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.ok(src.includes("const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);") && !src.includes("ratio.prices.slice()") && !src.includes("ratio.indices.slice()"), file);
  }
});

test("Z-Score and Momentum on projected bars, on pairs and on the names as one basket: the reading of that series, each signal counted again", async () => {
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from), n = dates.length;
  const priceOf = (t: string) => series[t].slice(from), metricOf = (t: string) => series[t].map((v, k) => 14 + Math.sin(k / 55) * 4 + (v % 7) / 5).slice(from);
  const ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" };
  const three = ["AAA", "BBB", "T1"], five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  // Projected bars: a reading on each finished week's last bar, carried onto the days from that bar on. A week counts
  // once no weekday is left in it.
  const weekOf = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7);
  const ends: number[] = [];
  for (let i = 0; i < n; i++) if (i === n - 1 || weekOf(dates[i + 1]) !== weekOf(dates[i])) ends.push(i);
  if (weekOf(new Date().toISOString().slice(0, 10)) === weekOf(dates[n - 1]) && new Date(`${dates[n - 1]}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
  const carried = <T,>(weekly: T[], before: T): T[] => { const out: T[] = []; let k = -1; for (let a = 0; a < n; a++) { while (k + 1 < ends.length && ends[k + 1] <= a) k++; out.push(k >= 0 ? weekly[k] : before); } return out; };
  const evalOf = (page: string) => {
    const e = EVALUATE.find((x) => x.key === page)!, sc = SCREENS.find((x) => x.key === page)!;
    return async (subject: Subject, ask: Record<string, any>, settings: Record<string, unknown>) => {
      const c = { frequency: e.defaults.frequency, period: e.defaults.datePreset, side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
      const s = sc.settings.parse(settings) as Record<string, any>;
      // As the tool does: the side is the configuration's own, and a pair's or a basket's settings are the page's.
      c.side = s.signal_side;
      Object.assign(s, SETTLED(e.subjects, subject, s));
      const list = subjectMetas(subject) ?? three.map((ticker) => ({ ticker, name: ticker }));
      const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c as never, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
      return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
    };
  };
  const optOf = (page: string) => {
    const op = OPT.find((x) => x.key === page)!;
    return async (subject: Subject, frequency: string, settings: Record<string, unknown>, list?: { ticker: string; name: string }[]) => {
      const s = op.settings.parse(settings) as Record<string, any>;
      Object.assign(s, SETTLED(op.subjects, subject, s));
      const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, s as never, subject)));
      return { s, spec, rows: (await (RESEARCH[op.kind] as (x: any) => Promise<any>)({ ...spec, list: subjectMetas(subject) ?? list, datePreset: "10y", top: 30 })).rows as any[] };
    };
  };

  // ── Z-Score. The z-score by its definition: the value against the mean and the population σ of the `window`
  // values before it. Under −level is a long breakout, back over it a long reversion; the short side mirrors at +level.
  const zOf = (xs: number[], w: number) => xs.map((v, i) => {
    const sl = xs.slice(Math.max(0, i - w), i), m = sl.length;
    if (m < 2) return null;
    const mean = sl.reduce((p, q) => p + q, 0) / m, sd = Math.sqrt(Math.max(0, sl.reduce((p, q) => p + q * q, 0) / m - mean * mean));
    return sd > 0 ? (v - mean) / sd : null;
  });
  const zFired = (z: (number | null)[], s: Record<string, any>) => {
    const lo = -s.level, hi = s.level, brk = s.signal !== "reversion", rev = s.signal !== "breakout", out: number[] = [];
    let prev: number | null = null;
    for (let i = 0; i < z.length; i++) {
      const cur = z[i];
      if (cur == null) { prev = null; continue; }
      if (prev != null && (s.signal_side === "long" ? (brk && prev >= lo && cur < lo) || (rev && prev < lo && cur >= lo) : (brk && prev <= hi && cur > hi) || (rev && prev > hi && cur <= hi))) out.push(i);
      prev = cur;
    }
    return out;
  };
  // The metric on finished weeks, carried onto the days (the first days carry the first value).
  const zProjected = (m: number[]) => carried(ends.map((i) => m[i]), m[0]);
  const zEval = evalOf("z");
  let zCounted = 0;
  for (const [ask, settings] of [[{}, {}], [{ targetPct: 3 }, { signal: "reversion", level: 1.5, signal_side: "short" }], [{ minHold: 10 }, { signal: "both", window: 126, level: 1.5 }]] as [Record<string, any>, Record<string, any>][]) {
    const what = JSON.stringify([ask, settings]);
    // Projected bars, on the page's metric: the returns are the price's, on the days.
    const w = await zEval(names, { ...ask, frequency: "weekly_on_daily" }, settings);
    for (const t of three) {
      assert.equal(w.row(t).bars, n, "daily bars");
      holdRecord(w.row(t), recountRecord(priceOf(t), dates, zFired(zOf(zProjected(metricOf(t)), w.s.window), w.s), w.c.side, w.c.targetPct, w.c.minHold), `z W/D ${what} ${t}`);
      zCounted += w.row(t).signals;
    }
    assert.notDeepEqual(w.row("AAA").record.map((x: any) => x.date), (await zEval(names, ask, settings)).row("AAA").record.map((x: any) => x.date), `z ${what}: other bars than the daily z-score's`);
    // Pairs: the z-score of the ratio, whatever metric the page holds, and the ratio's own return.
    const p = await zEval(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    assert.equal(p.s.metric, "close", "settled on the price");
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b);
      assert.deepEqual([p.row(label).bars, p.row(label).from], [n, dates[0]]);
      holdRecord(p.row(label), recountRecord(x, dates, zFired(zOf(x, p.s.window), p.s), p.c.side, p.c.targetPct, p.c.minHold), `z on a pair ${what} ${label}`);
      zCounted += p.row(label).signals;
    }
    assert.equal(p.row("AAA/NEW").none, true, "a leg with too few days");
    // A basket: the z-score of the index, daily and on projected bars.
    const idx = indexOf(BASKET);
    for (const [frequency, line] of [["daily", idx], ["weekly_on_daily", zProjected(idx)]] as [string, number[]][]) {
      const b = await zEval(basketOf(...BASKET), { ...ask, frequency }, settings);
      assert.deepEqual(b.rows.map((y) => y.ticker), [basketRow]);
      holdRecord(b.row(basketRow), recountRecord(idx, dates, zFired(zOf(line, b.s.window), b.s), b.c.side, b.c.targetPct, b.c.minHold), `z on a basket ${frequency} ${what}`);
      zCounted += b.row(basketRow).signals;
    }
  }
  assert.ok(zCounted >= 150, `${zCounted} z-score signals counted again`);
  // The Screen on projected bars: the last signal on the side read, within the window.
  let zScreened = 0;
  for (const [settings, within] of [[{}, 120], [{ signal: "both", level: 1.5 }, 60], [{ signal: "reversion", signal_side: "short", window: 126 }, 250]] as [Record<string, any>, number][]) {
    const { hits, spec } = await screenHits("z", { frequency: "weekly_on_daily", firingBars: within }, settings, five), s = SCREENS.find((x) => x.key === "z")!.settings.parse(settings) as Record<string, any>;
    const want = five.map((x) => ({ t: x.ticker, last: zFired(zOf(zProjected(metricOf(x.ticker)), s.window), s).at(-1) })).filter((x) => x.last != null && n - 1 - x.last <= within);
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`).sort(), want.map((x) => `${x.t}|${dates[x.last!]}`).sort(), `z screen W/D ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.settings.frequency, spec.settings.freqKey], ["weekly_on_daily", "daily"]);
    zScreened += hits.length;
  }
  assert.ok(zScreened >= 3, `${zScreened} names firing on projected bars`);
  // Optimize: each window's buys (the z-score going under the buy level) and sells (over the sell level).
  const zOpt = optOf("z");
  const holdWindows = (row: any, line: number[], what: string) => {
    let sides = 0;
    for (const w of row.configs as any[]) {
      const z = zOf(line, w.window);
      let buys = 0, sells = 0;
      for (let i = 1; i < z.length; i++) { const p = z[i - 1], cur = z[i]; if (p == null || cur == null) continue; if (p >= -2 && cur < -2) buys++; if (p <= 2 && cur > 2) sells++; }
      assert.deepEqual(w.sides.map((x: any) => [x.side, x.signals]), [["buy_breakout", buys], ["sell_breakout", sells]], `${what} window ${w.window}`);
      sides += 2;
    }
    assert.ok(sides >= 10, `${what}: ${sides} sides counted again`);
  };
  const zw = await zOpt(names, "weekly_on_daily", {}, three.map((ticker) => ({ ticker, name: ticker })));
  assert.deepEqual([zw.spec.settings.frequency, zw.spec.settings.freqKey, zw.spec.settings.mode, "combinedBasket" in zw.spec], ["weekly_on_daily", "daily", "basket", false]);
  for (const t of three) { const row = zw.rows.find((r) => r.ticker === t); assert.equal(row.bars, n); holdWindows(row, zProjected(metricOf(t)), `z sweep W/D ${t}`); }
  const zp = await zOpt(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily", {});
  assert.deepEqual([zp.spec.settings.mode, zp.spec.settings.selectedMetric, "combinedBasket" in zp.spec, zp.rows.map((r) => [r.ticker, !!r.none, r.bars ?? null])], ["pairCombo", "close", false, [["AAA/BBB", false, n], ["T1/SOLO", false, n], ["AAA/NEW", true, null]]]);
  holdWindows(zp.rows[0], ratioOf("AAA", "BBB"), "z sweep on a pair");
  holdWindows(zp.rows[1], ratioOf("T1", "SOLO"), "z sweep on another pair");
  for (const frequency of ["daily", "weekly_on_daily"]) {
    const zb = await zOpt(basketOf(...BASKET), frequency, {});
    assert.deepEqual([zb.spec.settings.mode, zb.spec.combinedBasket, zb.rows.map((r) => r.ticker)], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
    holdWindows(zb.rows[0], frequency === "daily" ? indexOf(BASKET) : zProjected(indexOf(BASKET)), `z sweep on a basket ${frequency}`);
  }
  assert.equal((await zOpt(basketOf("NEW", "NEW2"), "daily", {})).rows[0].none, true, "a basket with under a year of bars");
  // The week still forming is in no reading: a collapse on the newest bar isn't one until its week is finished
  // (on a day whose week is finished the two are the same, and this holds either way).
  series.ZFORM = series.AAA.map((v, i) => (i === series.AAA.length - 1 ? v * 0.5 : v));
  try {
    const zf = await zOpt(names, "weekly_on_daily", { metric: "close" }, [{ ticker: "ZFORM", name: "ZFORM" }]);
    assert.equal(zf.rows[0].bars, n);
    holdWindows(zf.rows[0], zProjected(priceOf("ZFORM")), "z sweep W/D, a collapse on the newest bar");
  } finally { delete series.ZFORM; }

  // ── Momentum. The return over the look-back; on projected bars the return over the look-back's weeks, carried
  // onto the days. Up through the level is the long side, down the short. The percentile is the share of the last
  // year's readings below today's.
  const retOf = (c: number[], L: number): (number | null)[] => c.map((v, i) => (i >= L && c[i - L] > 0 ? (v - c[i - L]) / c[i - L] : null));
  const retProjected = (c: number[], L: number) => carried(retOf(ends.map((i) => c[i]), Math.max(1, Math.round(L / 5))), null);
  const pctOf = (mom: (number | null)[]) => mom.map((cur, i) => {
    const win = mom.slice(Math.max(0, i - 251), i + 1).filter((v): v is number => v != null);
    return cur == null || win.length < 10 ? null : win.filter((v) => v < cur).length / win.length;
  });
  const crossed = (vals: (number | null)[], start: number, level: number, side: string) => {
    const out: number[] = [];
    let prevAbove: boolean | null = null;
    for (let i = start; i < vals.length; i++) {
      const v = vals[i];
      if (v == null) { prevAbove = null; continue; }
      const above = v >= level;
      if (prevAbove !== null && (side === "long" ? !prevAbove && above : prevAbove && !above)) out.push(i);
      prevAbove = above;
    }
    return out;
  };
  const momFired = (c: number[], s: Record<string, any>, projected = false) => {
    const mom = projected ? retProjected(c, s.lookback_days) : retOf(c, s.lookback_days);
    return s.mode === "percentile" ? crossed(pctOf(mom), s.lookback_days + 252, s.threshold_pct / 100, s.signal_side) : crossed(mom, s.lookback_days, s.threshold_pct / 100, s.signal_side);
  };
  const mEval = evalOf("momentum");
  let mCounted = 0;
  for (const [ask, settings] of [[{}, {}], [{ targetPct: 3 }, { lookback_days: 21, threshold_pct: 0, signal_side: "short" }], [{ minHold: 10 }, { mode: "percentile", threshold_pct: 80 }]] as [Record<string, any>, Record<string, any>][]) {
    const what = JSON.stringify([ask, settings]);
    const w = await mEval(names, { ...ask, frequency: "weekly_on_daily" }, settings);
    for (const t of three) {
      assert.equal(w.row(t).bars, n, "daily bars");
      holdRecord(w.row(t), recountRecord(priceOf(t), dates, momFired(priceOf(t), w.s, true), w.c.side, w.c.targetPct, w.c.minHold), `momentum W/D ${what} ${t}`);
      mCounted += w.row(t).signals;
    }
    const p = await mEval(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), ask, settings);
    for (const label of ["AAA/BBB", "T1/SOLO"]) {
      const [a, b] = label.split("/"), x = ratioOf(a, b);
      assert.deepEqual([p.row(label).bars, p.row(label).from], [n, dates[0]]);
      holdRecord(p.row(label), recountRecord(x, dates, momFired(x, p.s), p.c.side, p.c.targetPct, p.c.minHold), `momentum on a pair ${what} ${label}`);
      mCounted += p.row(label).signals;
    }
    assert.equal(p.row("AAA/NEW").none, true, "a leg with under a year of days");
    const idx = indexOf(BASKET);
    for (const frequency of ["daily", "weekly_on_daily"]) {
      const b = await mEval(basketOf(...BASKET), { ...ask, frequency }, settings);
      assert.deepEqual(b.rows.map((y) => y.ticker), [basketRow]);
      holdRecord(b.row(basketRow), recountRecord(idx, dates, momFired(idx, b.s, frequency !== "daily"), b.c.side, b.c.targetPct, b.c.minHold), `momentum on a basket ${frequency} ${what}`);
      mCounted += b.row(basketRow).signals;
    }
  }
  assert.ok(mCounted >= 150, `${mCounted} momentum signals counted again`);
  let mScreened = 0;
  for (const [settings, within] of [[{}, 60], [{ lookback_days: 21, threshold_pct: 0, signal_side: "short" }, 15], [{ mode: "percentile", threshold_pct: 80 }, 120]] as [Record<string, any>, number][]) {
    const { hits, spec } = await screenHits("momentum", { frequency: "weekly_on_daily", firingBars: within }, settings, five), s = SCREENS.find((x) => x.key === "momentum")!.settings.parse(settings) as Record<string, any>;
    const want = five.map((x) => ({ t: x.ticker, last: momFired(priceOf(x.ticker), s, true).at(-1) })).filter((x) => x.last != null && n - 1 - x.last <= within);
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`).sort(), want.map((x) => `${x.t}|${dates[x.last!]}`).sort(), `momentum screen W/D ${JSON.stringify(settings)}`);
    assert.deepEqual([spec.settings.frequency, spec.settings.freqKey], ["weekly_on_daily", "daily"]);
    mScreened += hits.length;
  }
  assert.ok(mScreened >= 3, `${mScreened} names firing on projected bars`);
  // Optimize without an estimate (a pair and a basket have none): a bar is in the top or the bottom share of its
  // own year's readings, and a signal is the class changing. Counted from the look-back and a year on.
  const classes = (mom: (number | null)[], L: number, share: number) => {
    const pct = pctOf(mom), count: Record<string, number> = { momentum_buy: 0, reversal_buy: 0 };
    let prev: string | null = null;
    for (let i = L + 252; i < mom.length; i++) {
      if (mom[i] == null || pct[i] == null) continue;
      const cls = pct[i]! <= share ? "reversal_buy" : pct[i]! >= 1 - share ? "momentum_buy" : null;
      if (cls && cls !== prev) count[cls]++;
      if (cls) prev = cls;
    }
    return count;
  };
  const holdClasses = (row: any, c: number[], projected: boolean, share: number, what: string) => {
    assert.deepEqual([row.swept, row.revisions, row.configs.length], [4, false, 4], `${what}: one configuration a look-back, no estimate read`);
    for (const cfg of row.configs as any[]) {
      const L = cfg.config.lookback, want = classes(projected ? retProjected(c, L) : retOf(c, L), L, share);
      assert.deepEqual(Object.fromEntries(cfg.sides.map((x: any) => [x.side, x.signals])), { momentum_buy: want.momentum_buy, momentum_sell: 0, reversal_buy: want.reversal_buy, reversal_sell: 0, oversold_quality: 0, value_trap: 0 }, `${what} look-back ${L}`);
    }
    return row.configs.reduce((sum: number, cfg: any) => sum + cfg.sides.reduce((m: number, x: any) => m + x.signals, 0), 0) as number;
  };
  const mOpt = optOf("momentum");
  let entered = 0;
  for (const share of [0.2, 0.1]) {
    const mw = await mOpt(names, "weekly_on_daily", { revision_metric: "No Such Estimate", momentum_share: share }, three.map((ticker) => ({ ticker, name: ticker })));
    assert.deepEqual([mw.spec.settings.frequency, mw.spec.settings.freqKey, mw.spec.settings.runMode], ["weekly_on_daily", "daily", "basket"]);
    for (const t of three) { const row = mw.rows.find((r) => r.ticker === t); assert.equal(row.bars, n); entered += holdClasses(row, priceOf(t), true, share, `momentum sweep W/D ${t} share ${share}`); }
    const mp = await mOpt(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily", { momentum_share: share });
    assert.deepEqual([mp.spec.settings.runMode, "combinedBasket" in mp.spec, mp.rows.map((r) => [r.ticker, !!r.none, r.bars ?? null])], ["pairCombo", false, [["AAA/BBB", false, n], ["T1/SOLO", false, n], ["AAA/NEW", true, null]]]);
    entered += holdClasses(mp.rows[0], ratioOf("AAA", "BBB"), false, share, `momentum sweep on a pair share ${share}`) + holdClasses(mp.rows[1], ratioOf("T1", "SOLO"), false, share, `momentum sweep on another pair share ${share}`);
    for (const frequency of ["daily", "weekly_on_daily"]) {
      const mb = await mOpt(basketOf(...BASKET), frequency, { momentum_share: share });
      assert.deepEqual([mb.spec.settings.runMode, mb.spec.combinedBasket, mb.rows.map((r) => r.ticker)], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
      entered += holdClasses(mb.rows[0], indexOf(BASKET), frequency !== "daily", share, `momentum sweep on a basket ${frequency} share ${share}`);
    }
  }
  assert.ok(entered >= 300, `${entered} class entries counted again`);
  // With the estimate a name's projected run reads its revisions too: every look-back against every revision look-back.
  const full = (await mOpt(names, "weekly_on_daily", {}, [{ ticker: "AAA", name: "AAA" }])).rows[0];
  assert.deepEqual([full.swept, full.revisions], [12, true]);

  // The pages' own rules: a pair runs on daily bars, anything else on the page's five; the screen needs single names.
  for (const [file, m] of [["client/src/pages/ZScoreOptimizer.tsx", "mode"], ["client/src/pages/MomentumOptimizer.tsx", "runMode"]]) {
    const src = fs.readFileSync(file, "utf8");
    assert.ok(src.includes(`${m} === "pair" || ${m} === "pairCombo" ? ["daily"] : undefined);`), `${file}: the Frequency rule`);
    assert.ok(src.includes(`if (${m} === "basket" && basketMode === "stocks") return basketTickers.length ? { tickers: basketTickers`) && src.includes("Screen needs a single-ticker scope"), `${file}: the Screen's scope`);
  }
  for (const page of ["z", "momentum"]) {
    const op = OPT.find((x) => x.key === page)!, sc = SCREENS.find((x) => x.key === page)!, e = EVALUATE.find((x) => x.key === page)!;
    assert.deepEqual([op.frequencies, sc.frequencies, Object.keys(op.subjects ?? {}), sc.subjects, Object.keys(e.subjects ?? {})],
      [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["pairs", "basket"], undefined, ["pairs", "basket"]], page);
    assert.equal(op.subjects!.basket!.refuse({ frequency: "weekly_on_daily" } as never, {}), undefined, "a basket on any of the page's bars");
  }
});

// ── Combo on projected bars, on pairs and on the names as one basket ──
test("Combo on projected bars, on pairs and on the names as one basket: the triggers and filters read on that series, each signal counted again", async () => {
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from), n = dates.length;
  const priceOf = (t: string) => series[t].slice(from), ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" }, three = ["AAA", "BBB", "T1"];
  const T = buildTriggers(), F = buildFilters();
  // A period's last bar, for the weeks (Monday to Sunday) and the months that are finished: one counts once no
  // weekday is left in it after the newest bar.
  const weekOf = (d: string) => String(Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7)), monthOf = (d: string) => d.slice(0, 7);
  const endsOf = (periodOf: (d: string) => string) => {
    const ends: number[] = [];
    for (let i = 0; i < n; i++) if (i === n - 1 || periodOf(dates[i + 1]) !== periodOf(dates[i])) ends.push(i);
    for (let t = Date.parse(`${dates[n - 1]}T00:00:00Z`) + 864e5; periodOf(new Date(t).toISOString().slice(0, 10)) === periodOf(dates[n - 1]); t += 864e5) {
      const dow = new Date(t).getUTCDay();
      if (dow !== 0 && dow !== 6) { ends.pop(); break; }
    }
    return ends;
  };
  const ENDS: Record<string, number[] | null> = { daily: null, weekly_on_daily: endsOf(weekOf), monthly_on_daily: endsOf(monthOf) };
  assert.ok(ENDS.weekly_on_daily!.length > 500 && ENDS.monthly_on_daily!.length > 115 && ENDS.monthly_on_daily!.length < 121);
  // The readings a trigger and a filter look at (the page's own: an RSI, three rates of change, four averages and
  // two slopes), on the series itself or on its finished periods' closes, each carried onto the days from the
  // period's last bar on. The days before the first finished period, and a period with no reading yet, have none.
  const cacheOf = (x: number[], frequency: string) => {
    const ends = ENDS[frequency];
    if (!ends) return computeIndicators(x);
    const w = computeIndicators(ends.map((i) => x[i]));
    const carry = <V,>(weekly: V[], none: V): V[] => { const out: V[] = []; let k = -1; for (let a = 0; a < n; a++) { while (k + 1 < ends.length && ends[k + 1] <= a) k++; const v = k >= 0 ? weekly[k] : none; out.push(v == null || !Number.isFinite(v as number) ? none : v); } return out; };
    const each = <V,>(m: Map<number, V[]>, none: V) => new Map([...m.entries()].map(([p, arr]) => [p, carry(arr, none)]));
    return { rsi14: carry(w.rsi14, null), rocByPeriod: each(w.rocByPeriod, NaN), smaByPeriod: each(w.smaByPeriod, null), slopeByPeriod: each(w.slopeByPeriod, null) };
  };
  const firedOf = (x: number[], frequency: string, trigger: string, filters: string[]) => {
    const cache = cacheOf(x, frequency), t = T.find((y) => y.label === trigger)!;
    return detectTriggerSignals(t, x, cache as never).filter((i) => filters.every((f) => evalFilterCondition(F.find((y) => y.label === f)!, i, x, cache as never) === true));
  };
  // The carry is the test's own: a projected reading changes on a period's last bar and nowhere else.
  {
    const c = cacheOf(priceOf("AAA"), "weekly_on_daily"), ma = c.smaByPeriod.get(20)!, ends = new Set(ENDS.weekly_on_daily!);
    for (let i = 1; i < n; i++) if (ma[i] !== ma[i - 1]) assert.ok(ends.has(i), `a 20-week average moved on ${dates[i]}, inside a week`);
    const k = ENDS.weekly_on_daily![40], closes = ENDS.weekly_on_daily!.slice(21, 41).map((i) => priceOf("AAA")[i]);
    near(ma[k], closes.reduce((p, q) => p + q, 0) / 20, "the average of twenty weekly closes");
    assert.equal(ma[ENDS.weekly_on_daily![18]], null, "nineteen weeks: no reading");
  }

  // ── Evaluate: one trigger with its filters, the record from the bars it fired on.
  const e = EVALUATE.find((x) => x.key === "combo")!, sc = SCREENS.find((x) => x.key === "combo")!;
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, any>) => {
    const s = sc.settings.parse(settings) as Record<string, any>;
    const c = { frequency: e.defaults.frequency, period: "10y", side: sc.asked(s).signal_side as "long" | "short", targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    Object.assign(s, SETTLED(e.subjects, subject, s));
    const list = subjectMetas(subject) ?? three.map((ticker) => ({ ticker, name: ticker }));
    const data = await RESEARCH[e.kind]({ list, datePreset: c.period, settings: e.settings(c as never, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  const CONFIGS: [Record<string, any>, Record<string, any>][] = [
    [{}, { trigger: "Px↑MA20" }], [{ targetPct: 3 }, { trigger: "ROC(20)↓0" }], [{ minHold: 10 }, { trigger: "RSI(14)↑30", filters: ["Px<MA50"] }],
    [{}, { trigger: "Golden 10/50", filters: ["ROC(20)>+5%"] }], [{ targetPct: 8 }, { trigger: "Px↓MA50", filters: ["MA50↘", "RSI<40"], signal_side: "long" }],
  ];
  let counted = 0;
  const seen: Record<string, number> = {};
  for (const [ask, settings] of CONFIGS) {
    const what = JSON.stringify([ask, settings]), fired = (x: number[], frequency: string) => firedOf(x, frequency, settings.trigger, settings.filters ?? []);
    const daily = await evalRun(names, ask, settings);
    // Projected bars: the readings are the weeks' or the months', the bars and the returns the days'.
    for (const frequency of ["weekly_on_daily", "monthly_on_daily"]) {
      const w = await evalRun(names, { ...ask, frequency }, settings);
      for (const t of three) {
        assert.deepEqual([w.row(t).bars, w.row(t).from, w.row(t).to], [n, dates[0], dates[n - 1]], "daily bars");
        holdRecord(w.row(t), recountRecord(priceOf(t), dates, fired(priceOf(t), frequency), w.c.side, w.c.targetPct, w.c.minHold), `combo ${frequency} ${what} ${t}`);
        counted += w.row(t).signals; seen[frequency] = (seen[frequency] ?? 0) + w.row(t).signals;
      }
      if (w.row("AAA").signals + daily.row("AAA").signals > 0) assert.notDeepEqual(w.row("AAA").record.map((x: any) => x.date), daily.row("AAA").record.map((x: any) => x.date), `combo ${frequency} ${what}: other bars than the daily readings'`);
    }
    // Pairs: the trigger on A's price over B's, inside the date range, and the ratio's own return.
    for (const period of ["10y", "5y"]) {
      const p = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), { ...ask, period }, settings);
      const start = period === "10y" ? 0 : dates.findIndex((d) => d >= (createDateRangeFromPreset(period).start as string));
      for (const label of ["AAA/BBB", "T1/SOLO"]) {
        const [a, b] = label.split("/"), x = ratioOf(a, b).slice(start), ds = dates.slice(start);
        assert.deepEqual([p.row(label).bars, p.row(label).from], [x.length, ds[0]], `${label} ${period}: the range's bars`);
        const cache = computeIndicators(x), t = T.find((y) => y.label === settings.trigger)!;
        const hits = detectTriggerSignals(t, x, cache).filter((i) => (settings.filters ?? []).every((f: string) => evalFilterCondition(F.find((y) => y.label === f)!, i, x, cache) === true));
        holdRecord(p.row(label), recountRecord(x, ds, hits, p.c.side, p.c.targetPct, p.c.minHold), `combo on a pair ${period} ${what} ${label}`);
        counted += p.row(label).signals; seen.pairs = (seen.pairs ?? 0) + p.row(label).signals;
      }
      assert.equal(p.row("AAA/NEW").none, true, "a leg with too few days");
    }
    // The names as one basket: the trigger on their index, on daily bars and on projected ones.
    for (const frequency of ["daily", "weekly_on_daily"]) {
      const b = await evalRun(basketOf(...BASKET), { ...ask, frequency }, settings), x = indexOf(BASKET);
      assert.deepEqual([b.rows.map((r) => r.ticker), b.row(basketRow).bars, b.row(basketRow).from], [[basketRow], n, dates[0]]);
      holdRecord(b.row(basketRow), recountRecord(x, dates, fired(x, frequency), b.c.side, b.c.targetPct, b.c.minHold), `combo on a basket ${frequency} ${what}`);
      counted += b.row(basketRow).signals; seen.basket = (seen.basket ?? 0) + b.row(basketRow).signals;
    }
    // Neither is a member's record.
    const pair = await evalRun(pairsOf("AAA/BBB"), ask, settings), bk = await evalRun(basketOf(...BASKET), ask, settings);
    if (daily.row("AAA").signals > 3) for (const other of [pair.row("AAA/BBB"), bk.row(basketRow)]) assert.notDeepEqual(other.record.map((x: any) => x.date), daily.row("AAA").record.map((x: any) => x.date), what);
  }
  assert.ok(counted >= 400 && seen.weekly_on_daily >= 40 && seen.monthly_on_daily >= 8 && seen.pairs >= 100 && seen.basket >= 40, `${counted} signals counted again: ${JSON.stringify(seen)}`);

  // ── Screen on projected bars: a name fires when the configuration last fired within the window.
  const five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  let screened = 0;
  for (const [frequency, settings, within] of [["weekly_on_daily", { trigger: "Px↑MA20" }, 30], ["weekly_on_daily", { trigger: "Px↓MA20" }, 250], ["weekly_on_daily", { trigger: "ROC(20)↓0" }, 120], ["monthly_on_daily", { trigger: "Px↓MA20" }, 60], ["monthly_on_daily", { trigger: "Px↑MA20" }, 500],
    ["weekly_on_daily", { trigger: "ROC(20)↑0", filters: ["Px>MA50"] }, 500], ["weekly_on_daily", { trigger: "RSI(14)↓70", filters: ["Px>MA50"] }, 400]] as [string, Record<string, any>, number][]) {
    const { hits, spec } = await screenHits("combo", { frequency, period: "10y", firingBars: within }, settings, five);
    const want = five.map((x) => ({ t: x.ticker, last: firedOf(priceOf(x.ticker), frequency, settings.trigger, settings.filters ?? []).at(-1) })).filter((x) => x.last != null && n - 1 - x.last <= within);
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`).sort(), want.map((x) => `${x.t}|${dates[x.last!]}`).sort(), `combo screen ${frequency} ${JSON.stringify(settings)}`);
    assert.equal(spec.settings.frequency, frequency);
    screened += hits.length;
    if (process.env.TALLY) console.log("TALLY screen", frequency, JSON.stringify(settings), within, hits.length);
  }
  assert.ok(screened >= 6, `${screened} names firing on projected bars`);

  // ── Optimize: each combination kept, its signals with an outcome at the horizon counted again on that series.
  const op = OPT.find((x) => x.key === "combo")!, days = FORWARD_HORIZONS.find((h) => h.label === CD.horizon)!.days;
  const optRun = async (subject: Subject, frequency: string, list?: { ticker: string; name: string }[], over: Record<string, unknown> = {}) => {
    const s = op.settings.parse({ min_signals: 3, min_lift_pct: -100, ...over }) as Record<string, any>;
    Object.assign(s, SETTLED(op.subjects, subject, s));
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, s as never, subject)));
    return { spec, rows: (await (RESEARCH[op.kind] as (x: any) => Promise<any>)({ ...spec, list: subjectMetas(subject) ?? list, datePreset: "10y", top: 30 })).rows as any[] };
  };
  const key = (c: any) => `${c.trigger} | ${c.filters.join(" & ")}`;
  let combos = 0;
  const holdCombos = (row: any, x: number[], frequency: string, what: string) => {
    assert.ok(!row.none && row.combos.length >= 10, `${what}: ${row.combos?.length} combinations`);
    assert.deepEqual([row.bars, row.from, row.to], [n, dates[0], dates[n - 1]], `${what}: the bars`);
    const all = (trigger: string, filters: string[]) => firedOf(x, frequency, trigger, filters);
    assert.equal(row.triggerSignals, T.reduce((sum, t) => sum + all(t.label, []).length, 0), `${what}: every trigger's events`);
    for (const c of row.combos) {
      assert.equal(c.signals, all(c.trigger, c.filters).filter((i) => i + days < n).length, `${what}: ${key(c)}`);
      assert.equal(c.baselineSignals, all(c.trigger, []).filter((i) => i + days < n).length, `${what}: ${key(c)}, its trigger alone`);
      combos++;
    }
  };
  const single = (ticker: string) => [{ ticker, name: ticker }];
  const dailyA = (await optRun(names, "daily", single("AAA"))).rows[0];
  for (const frequency of ["weekly_on_daily", "monthly_on_daily"]) for (const t of ["AAA", "T1"]) {
    const r = await optRun(names, frequency, single(t));
    assert.deepEqual([r.spec.settings.frequency, r.spec.settings.resampleMode, r.spec.settings.runMode, "combinedBasket" in r.spec], [frequency, "daily", "basket", false]);
    holdCombos(r.rows[0], priceOf(t), frequency, `combo sweep ${frequency} ${t}`);
    if (t === "AAA") assert.notEqual(r.rows[0].triggerSignals, dailyA.triggerSignals, `${frequency}: other events than the daily readings'`);
  }
  const op2 = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), "daily");
  assert.deepEqual([op2.spec.settings.runMode, op2.rows.map((r) => [r.ticker, !!r.none])], ["pairCombo", [["AAA/BBB", false], ["T1/SOLO", false], ["AAA/NEW", true]]]);
  holdCombos(op2.rows[0], ratioOf("AAA", "BBB"), "daily", "combo sweep on a pair AAA/BBB");
  holdCombos(op2.rows[1], ratioOf("T1", "SOLO"), "daily", "combo sweep on a pair T1/SOLO");
  for (const frequency of ["daily", "weekly_on_daily"]) {
    const ob = await optRun(basketOf(...BASKET), frequency);
    assert.deepEqual([ob.spec.combinedBasket, ob.spec.settings.runMode, ob.rows.map((r) => r.ticker)], [{ name: "AAA+BBB+T1", tickers: BASKET }, "basket", [basketRow]]);
    holdCombos(ob.rows[0], indexOf(BASKET), frequency, `combo sweep on a basket ${frequency}`);
    assert.notEqual(ob.rows[0].triggerSignals, (await optRun(names, frequency, single("AAA"))).rows[0].triggerSignals, "the index, not a member");
  }
  assert.ok(combos >= 120, `${combos} combinations counted again`);
  if (process.env.TALLY) console.log("TALLY", JSON.stringify({ counted, seen, screened, combos, dailyA: dailyA.triggerSignals }));

  // A collapse on the newest bar: its week is in no projected reading while it is forming (the price itself is the day's).
  series.CFORM = series.AAA.map((v, i) => (i === series.AAA.length - 1 ? v * 0.5 : v));
  try {
    for (const trigger of ["ROC(20)↓-5%", "Death 10/50", "RSI(14)↓70"]) {
      const s = sc.settings.parse({ trigger }) as Record<string, any>, c = { frequency: "weekly_on_daily", period: "10y", side: "short" as const, targetPct: 5, minHold: 0 };
      const row = ((await RESEARCH[e.kind]({ list: single("CFORM"), datePreset: "10y", settings: e.settings(c as never, s) })) as { rows: any[] }).rows[0];
      holdRecord(row, recountRecord(priceOf("CFORM"), dates, firedOf(priceOf("CFORM"), "weekly_on_daily", trigger, []), "short", 5, 0), `combo W/D ${trigger}, a collapse on the newest bar`);
    }
    const f = await optRun(names, "weekly_on_daily", single("CFORM"));
    holdCombos(f.rows[0], priceOf("CFORM"), "weekly_on_daily", "combo sweep W/D, a collapse on the newest bar");
  } finally { delete series.CFORM; }

  // The registries: projected bars on the three runs, pairs and a basket on Optimize and Evaluate, the Screen names alone.
  assert.deepEqual([op.frequencies, sc.frequencies, Object.keys(op.subjects ?? {}), sc.subjects, Object.keys(e.subjects ?? {})],
    [["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"], ["pairs", "basket"], undefined, ["pairs", "basket"]]);
  assert.match(op.subjects!.pairs!.refuse({ frequency: "weekly" } as never, {}) ?? "", /pairs run on daily bars/);
  assert.equal(op.subjects!.basket!.refuse({ frequency: "monthly_on_daily" } as never, {}), undefined, "a basket on any of the page's bars");
  // The page: pairs on daily bars alone, and a Screen that needs single names.
  const page = fs.readFileSync("client/src/pages/ComboOptimizer.tsx", "utf8");
  assert.ok(page.includes('runMode === "pair" || runMode === "pairCombo" ? ["daily"] : undefined);') && page.includes("Screen needs a single-ticker scope"));
});

// ── TVA on a pair: the first leg's volume from the price store where the workbook has none (2026-12-28: the page read
// the workbook alone for a pair, so nearly every pair was skipped, while a name fell back to the store) ──
test("TVA on a pair: the first leg's volume is the price store's where the workbook has none, as a name's is", async () => {
  const from10 = axis.findIndex((d) => d >= (createDateRangeFromPreset("10y").start as string));
  const from3 = axis.findIndex((d) => d >= (createDateRangeFromPreset("3y").start as string)), to3 = axis.length - 300;
  const ranges: [string, unknown, number, number][] = [["ten years", createDateRangeFromPreset("10y"), from10, axis.length], ["a range that ends early", { start: axis[from3], end: axis[to3 - 1] }, from3, to3]];
  const volA = series.AAA.map((v, k) => Math.round(1e6 * (1 + 0.6 * Math.sin(k / 9) + 0.3 * Math.sin(v))));
  // TSV: no workbook volume, the store has one a day. AAA: the store has another volume than the workbook's.
  series.TSV = series.SOLO.map((v, k) => v * (1 + 0.1 * Math.sin(k / 40)));
  storeVolumes.TSV = axis.map((_, k) => Math.round(2e6 + 1e6 * Math.sin(k / 11)));
  noWorkbookVolume.add("TSV").add("TSG");
  storeVolumes.AAA = axis.map(() => 7e6);
  // TSG: the store's volume starts late (no bar before), so the earlier days have none.
  series.TSG = series.T1.map((v, k) => v * (1 + 0.1 * Math.cos(k / 33)));
  const gapFrom = axis.length - 900;
  storeVolumes.TSG = axis.map((_, k) => (k < gapFrom ? 0 : Math.round(3e6 + 1e6 * Math.sin(k / 7))));
  const st = (runMode: string, dateRange: unknown, over: Record<string, unknown> = {}) => ({ runMode, resampleMode: "daily", frequency: "daily", dateRange, pairTickerA: "", pairTickerB: "", variant: null, ...over }) as any;
  const row = (label: string) => ({ ticker: label, name: label, pairA: label.split("/")[0], pairB: label.split("/")[1] });
  const load = (label: string, dateRange: unknown) => TVA_WORK(row(label), st("pairCombo", dateRange), { globalDates: axis.slice(), combinedBasketDef: null }) as Promise<any>;
  try {
    const ratio = series.TSV.map((v, i) => v / series.BBB[i]);
    // ── The Optimize load (the Screen's and the nightly screen's too).
    for (const [what, dateRange, lo, hi] of ranges) {
      const w = await load("TSV/BBB", dateRange);
      assert.ok(!("skip" in w), `${what}: ${w.skip}`);
      assert.deepEqual([w.workDates[0], w.workDates.at(-1), w.workPrices, w.workVolumes], [axis[lo], axis[hi - 1], ratio.slice(lo, hi), storeVolumes.TSV.slice(lo, hi)], `tva ${what}: the store's volume on the ratio's days`);
      const paged = await TVA_WORK({ ticker: "TSV/BBB", name: "TSV/BBB" }, st("pair", dateRange, { pairTickerA: "TSV", pairTickerB: "BBB" }), { globalDates: axis.slice(), combinedBasketDef: null }) as any;
      assert.deepEqual(paged.workVolumes, storeVolumes.TSV.slice(lo, hi), `tva ${what}, the page's Pair mode`);
      // The store's volume by its day: a day it lacks has none, and the others keep theirs.
      const g = await load("TSG/BBB", dateRange);
      assert.deepEqual(g.workVolumes, storeVolumes.TSG.slice(lo, hi), `tva ${what}: a store volume that starts late`);
    }
    // A first leg whose workbook has a volume keeps the workbook's, whatever the store says.
    const own = await load("AAA/BBB", ranges[0][1]);
    assert.deepEqual(own.workVolumes, volA.slice(from10), "the workbook's volume comes first");
    // Neither source: skipped with the page's reason. The second leg's volume is never read.
    assert.deepEqual([await load("NOVOL/BBB", ranges[0][1]), "skip" in (await load("AAA/NOVOL", ranges[0][1]))], [{ skip: "no leg A volume (NOVOL)" }, false]);
    // A name as before: its own fallback, and its own reason.
    const name = await TVA_WORK({ ticker: "TSV", name: "TSV" }, st("basket", ranges[1][1]), { globalDates: [], combinedBasketDef: null }) as any;
    assert.deepEqual([name.workVolumes, await TVA_WORK({ ticker: "NOVOL", name: "NOVOL" }, st("basket", ranges[1][1]), { globalDates: [], combinedBasketDef: null })], [storeVolumes.TSV.slice(from3, to3), { skip: "no volume (workbook or alert price store)" }]);

    // ── Evaluate, the page's Pair mode: the oscillator on the ratio and the store's volume, its crossings counted here.
    const tEval = (a: string, b: string, dateRange: unknown, evalSide = "long") => TVA_EVALUATE({ runMode: "pair", pairTickerA: a, pairTickerB: b, selectedTicker: "", filteredAllTickers: [], basketTickers: [], basketMode: "separate", baskets: [],
      inputSelection: defaultInputSelection, dateRange, resampleMode: "daily", length: 15, smo: 3, mult: 5, threshold: 0, signalType: "regime", evalSide, targetReturn: 0.05, minHold: 0 } as any);
    let signals = 0;
    for (const [what, dateRange, lo, hi] of ranges) for (const side of ["long", "short"]) {
      const out = (await tEval("TSV", "BBB", dateRange, side)) as any, c = ratio.slice(lo, hi), v = storeVolumes.TSV.slice(lo, hi), ds = axis.slice(lo, hi);
      assert.ok(out && !("note" in out), `tva evaluate ${what}: ${out?.note}`);
      assert.deepEqual([out.priceContext.prices, out.priceContext.volumes], [c, v], `tva evaluate ${what}: the ratio and the store's volume`);
      const os = doorTva(c, v, 15, 3, 5).os as number[], want: number[] = [];
      for (let x = 16; x < os.length; x++) {
        if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
        if (side === "long" ? os[x - 1] <= 0 && os[x] > 0 : !(os[x - 1] <= 0 && os[x] > 0) && os[x - 1] >= 0 && os[x] < 0) want.push(x);
      }
      assert.deepEqual(out.result.signals.map((x: any) => x.date), want.map((i) => ds[i]), `tva evaluate ${what} ${side}: each signal's bar`);
      signals += want.length;
    }
    assert.ok(signals >= 40, `${signals} signals counted again`);
    // Neither source: the page says so, as it does for a name, in place of a record with no signal in it.
    assert.deepEqual(await tEval("NOVOL", "BBB", ranges[0][1]), { note: "No daily volume for NOVOL — TVA needs the first leg's volume (neither the workbook nor the alert price store has any)." });
    assert.ok(!("note" in ((await tEval("AAA", "NOVOL", ranges[0][1])) as any)), "the second leg's volume is never read");

    // ── Through the connector's runs: a pair that was skipped runs, and one with no volume anywhere says why.
    const list = ["TSV/BBB", "NOVOL/BBB"].map(row);
    const opt = await (RESEARCH["research-tva"] as (x: any) => Promise<any>)({ list, datePreset: "10y", top: 2, settings: { runMode: "pairCombo", resampleMode: "daily", frequency: "daily", pairTickerA: "", pairTickerB: "" }, enabledSignalTypes: ["regime"], targetReturn: 0.05 });
    assert.deepEqual(opt.rows.map((r: any) => [r.ticker, r.why ?? null, r.bars ?? null]), [["TSV/BBB", null, axis.length - from10], ["NOVOL/BBB", "no leg A volume (NOVOL)", null]]);
    const ev = await RESEARCH["research-tva-evaluate"]({ list, datePreset: "10y", settings: { resampleMode: "daily", signalType: "regime", length: 15, smo: 3, mult: 5, threshold: 0, evalSide: "long", targetReturn: 0.05, minHold: 0 } }) as { rows: any[] };
    assert.ok(ev.rows[0].signals > 10 && !ev.rows[0].none, `${ev.rows[0].signals} signals on the store's volume`);
    assert.deepEqual([ev.rows[1].none, ev.rows[1].why], [true, "No daily volume for NOVOL — TVA needs the first leg's volume (neither the workbook nor the alert price store has any)."]);
  } finally { delete series.TSV; delete series.TSG; delete storeVolumes.TSV; delete storeVolumes.TSG; delete storeVolumes.AAA; noWorkbookVolume.clear(); }

  // One loader for both: the pair's fallback is the name's.
  for (const file of ["client/src/lib/tvaEngine.ts", "client/src/lib/tvaEvaluate.ts"]) assert.equal(fs.readFileSync(file, "utf8").split("await fetchYahooVolumesByDate(").length - 1, 2, `${file}: the name's fallback and the pair's`);
});

// ── TVA on pairs and on the names as one basket ──
test("TVA on pairs and on the names as one basket: the oscillator on that series and its volume, each signal counted again", async () => {
  const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from), n = dates.length;
  const priceOf = (t: string) => series[t].slice(from), ratioOf = (a: string, b: string) => priceOf(a).map((v, i) => v / priceOf(b)[i]), indexOf = (tickers: string[]) => basketIndex(tickers).slice(from);
  // A name's volume as the site answers it (the fixture's formula), and a basket's (the site's index carries one a bar).
  const volOf = (t: string) => series[t].map((v, k) => Math.round(1e6 * (1 + 0.6 * Math.sin(k / 9) + 0.3 * Math.sin(v)))).slice(from), basketVol = () => dates.map(() => 1e6);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1";
  // The oscillator's crossings of 0, counted here from the engine's line: up is the long side.
  const flips = (c: number[], v: number[], length: number, smo: number, mult: number) => {
    const os = doorTva(c, v, length, smo, mult).os as number[], long: number[] = [], short: number[] = [];
    for (let x = Math.max(length, smo) + 1; x < os.length; x++) {
      if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
      if (os[x - 1] <= 0 && os[x] > 0) long.push(x); else if (os[x - 1] >= 0 && os[x] < 0) short.push(x);
    }
    return { os, long, short };
  };
  // Finished weeks (Monday to Sunday): each one's last bar, its close and its summed volume.
  const weekOf = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7);
  const ends: number[] = [];
  for (let i = 0; i < n; i++) if (i === n - 1 || weekOf(dates[i + 1]) !== weekOf(dates[i])) ends.push(i);
  if (weekOf(new Date().toISOString().slice(0, 10)) === weekOf(dates[n - 1]) && new Date(`${dates[n - 1]}T00:00:00Z`).getUTCDay() !== 5) ends.pop();
  const weekly = (c: number[], v: number[]) => ({ closes: ends.map((i) => c[i]), volumes: ends.map((i, k) => v.slice(k ? ends[k - 1] + 1 : 0, i + 1).reduce((p, q) => p + q, 0)) });

  // ── Evaluate.
  const e = EVALUATE.find((x) => x.key === "tva")!, sc = SCREENS.find((x) => x.key === "tva")!;
  const evalRun = async (subject: Subject, ask: Record<string, any>, settings: Record<string, any>) => {
    const s = sc.settings.parse(settings) as Record<string, any>;
    const c = { frequency: e.defaults.frequency, period: "10y", side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
    const data = await RESEARCH[e.kind]({ list: subjectMetas(subject)!, datePreset: c.period, settings: e.settings(c as never, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    return { c, s, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  let counted = 0;
  const seen: Record<string, number> = {};
  for (const [ask, settings] of [[{}, {}], [{ side: "short", targetPct: 3 }, { length: 10, smoothing: 3, multiplier: 7 }], [{ minHold: 10 }, { length: 30 }]] as [Record<string, any>, Record<string, any>][]) {
    const what = JSON.stringify([ask, settings]);
    // Pairs: the ratio with the first leg's volume, inside the date range, and the ratio's own return.
    for (const period of ["10y", "5y"]) {
      const p = await evalRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW", "NOVOL/BBB"), { ...ask, period }, settings);
      const start = period === "10y" ? 0 : dates.findIndex((d) => d >= (createDateRangeFromPreset(period).start as string));
      for (const label of ["AAA/BBB", "T1/SOLO"]) {
        const [a, b] = label.split("/"), x = ratioOf(a, b).slice(start), ds = dates.slice(start), f = flips(x, volOf(a).slice(start), p.s.length, p.s.smoothing, p.s.multiplier);
        assert.deepEqual([p.row(label).bars, p.row(label).from, p.row(label).to], [x.length, ds[0], ds.at(-1)], `${label} ${period}: the range's bars`);
        holdRecord(p.row(label), recountRecord(x, ds, p.c.side === "long" ? f.long : f.short, p.c.side, p.c.targetPct, p.c.minHold), `tva on a pair ${period} ${what} ${label}`);
        counted += p.row(label).signals; seen.pairs = (seen.pairs ?? 0) + p.row(label).signals;
      }
      assert.deepEqual([p.row("AAA/NEW").none, p.row("NOVOL/BBB").none], [true, true], "a leg with too few days has no record; nor has a first leg without volume");
      assert.match(p.row("NOVOL/BBB").why, /^No daily volume for NOVOL — TVA needs the first leg's volume \(neither the workbook nor the alert price store has any\)\.$/);
    }
    // The names as one basket: the index and its volume, on daily bars and on weekly ones scored on the daily closes.
    const x = indexOf(BASKET), v = basketVol();
    const b = await evalRun(basketOf(...BASKET), ask, settings), f = flips(x, v, b.s.length, b.s.smoothing, b.s.multiplier);
    assert.deepEqual([b.rows.map((r) => r.ticker), b.row(basketRow).bars, b.row(basketRow).from], [[basketRow], n, dates[0]]);
    holdRecord(b.row(basketRow), recountRecord(x, dates, b.c.side === "long" ? f.long : f.short, b.c.side, b.c.targetPct, b.c.minHold), `tva on a basket ${what}`);
    const bw = await evalRun(basketOf(...BASKET), { ...ask, frequency: "weekly" }, settings), w = weekly(x, v), fw = flips(w.closes, w.volumes, bw.s.length, bw.s.smoothing, bw.s.multiplier);
    assert.equal(bw.row(basketRow).bars, n, "weekly signals, the daily bars");
    holdRecord(bw.row(basketRow), recountRecord(x, dates, (bw.c.side === "long" ? fw.long : fw.short).map((k) => ends[k]), bw.c.side, bw.c.targetPct, bw.c.minHold), `tva on a basket, weekly ${what}`);
    counted += b.row(basketRow).signals + bw.row(basketRow).signals; seen.basket = (seen.basket ?? 0) + b.row(basketRow).signals; seen.weekly = (seen.weekly ?? 0) + bw.row(basketRow).signals;
  }
  assert.ok(counted >= 300 && seen.pairs >= 200 && seen.basket >= 30 && seen.weekly >= 6, `${counted} signals counted again: ${JSON.stringify(seen)}`);

  // ── Screen: a pair or the basket fires when the configuration last flipped within the window.
  const screen = async (subject: Subject, ask: Partial<ScreenAsk>, settings: Record<string, any>) => {
    const c: ScreenAsk = { frequency: sc.defaults.frequency, period: "10y", firingFilter: "recent", firingBars: sc.defaults.firingBars, ...ask };
    const spec = JSON.parse(JSON.stringify(sc.spec(c, sc.settings.parse(settings) as never, subjectMetas(subject)!, subject)));
    return { spec, hits: await ADAPTERS[sc.kind](spec) };
  };
  const lastOf = (f: ReturnType<typeof flips>) => { const at = Math.max(f.long.at(-1) ?? -1, f.short.at(-1) ?? -1); return at < 0 ? null : { at, dir: f.long.at(-1) === at ? 1 : -1 }; };
  let screened = 0;
  for (const [settings, within, cfg] of [[{}, 60, [20, 5, 5]], [{ length: 10, smoothing: 3, multiplier: 7 }, 25, [10, 3, 7]]] as [Record<string, any>, number, [number, number, number]][]) {
    const labels = ["AAA/BBB", "T1/SOLO", "BBB/T1", "SOLO/AAA", "AAA/NEW"];
    const ps = await screen(pairsOf(...labels), { firingBars: within }, settings);
    const want = labels.slice(0, 4).map((label) => { const [a, b] = label.split("/"); return { label, last: lastOf(flips(ratioOf(a, b), volOf(a), cfg[0], cfg[1], cfg[2])) }; }).filter((w) => w.last && n - 1 - w.last.at <= within);
    assert.deepEqual(ps.hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.map((w) => `${w.label}|${dates[w.last!.at]}|${w.last!.dir}`).sort(), `tva screen on pairs ${JSON.stringify(settings)}`);
    assert.deepEqual([ps.spec.settings.runMode, ps.spec.tickerEntries[0], ps.spec.combinedBasketDef], ["pairCombo", { ticker: "AAA/BBB", name: "AAA/BBB", pairA: "AAA", pairB: "BBB" }, null]);
    screened += ps.hits.length;
    for (const frequency of ["daily", "weekly"]) {
      const bs = await screen(basketOf(...BASKET), { frequency, firingBars: frequency === "weekly" ? 12 : within }, settings), x = indexOf(BASKET), v = basketVol();
      const src = frequency === "weekly" ? weekly(x, v) : { closes: x, volumes: v }, last = lastOf(flips(src.closes, src.volumes, cfg[0], cfg[1], cfg[2]));
      const fires = last && src.closes.length - 1 - last.at <= (frequency === "weekly" ? 12 : within);
      assert.deepEqual(bs.hits.map((h) => `${h.subject}|${h.date}|${h.direction}`), fires ? [`${basketRow}|${frequency === "weekly" ? dates[ends[last!.at]] : dates[last!.at]}|${last!.dir}`] : [], `tva screen on a basket ${frequency} ${JSON.stringify(settings)}`);
      assert.deepEqual([bs.spec.settings.runMode, bs.spec.tickerEntries, bs.spec.combinedBasketDef], ["basket", [{ ticker: basketRow, name: basketRow }], { name: "AAA+BBB+T1", tickers: BASKET }]);
      screened += bs.hits.length;
    }
  }
  assert.ok(screened >= 4, `${screened} pairs and baskets firing`);

  // ── Optimize: the bars read, the reading now, and each kept regime configuration's signals on each side.
  const op = OPT.find((x) => x.key === "tva")!;
  const optRun = async (subject: Subject, frequency = "daily") => {
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency, period: "10y", target_return_pct: 5 }, op.settings.parse({ threshold_cross: false }) as never, subject)));
    return { spec, rows: (await (RESEARCH[op.kind] as (x: any) => Promise<any>)({ ...spec, list: subjectMetas(subject), datePreset: "10y", top: 6 })).rows as any[] };
  };
  let configs = 0;
  const holdSweep = (row: any, c: number[], v: number[], bars: [number, string, string], what: string) => {
    assert.ok(!row.none && row.configs.length >= 3, `${what}: ${row.why ?? row.configs?.length}`);
    assert.deepEqual([row.bars, row.from, row.to], bars, `${what}: the bars`);
    for (const cfg of row.configs) {
      const f = flips(c, v, cfg.config.length, cfg.config.smo, cfg.config.mult);
      assert.equal(cfg.config.signalType, "regime");
      for (const side of cfg.sides) assert.equal(side.signals, (side.side === "long" ? f.long : f.short).length, `${what}: ${cfg.label} ${side.side}`);
      if (cfg.label === row.now.config) near(row.now.os, +f.os.at(-1)!.toPrecision(6), `${what}: the oscillator now`);
      configs++;
    }
  };
  const po = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW", "NOVOL/BBB"));
  assert.deepEqual([po.spec.settings.runMode, "combinedBasket" in po.spec, po.rows.map((r) => [r.ticker, r.why ?? null])], ["pairCombo", false, [["AAA/BBB", null], ["T1/SOLO", null], ["AAA/NEW", "insufficient pair history"], ["NOVOL/BBB", "no leg A volume (NOVOL)"]]]);
  holdSweep(po.rows[0], ratioOf("AAA", "BBB"), volOf("AAA"), [n, dates[0], dates[n - 1]], "tva sweep on a pair AAA/BBB");
  holdSweep(po.rows[1], ratioOf("T1", "SOLO"), volOf("T1"), [n, dates[0], dates[n - 1]], "tva sweep on a pair T1/SOLO");
  const bo = await optRun(basketOf(...BASKET));
  assert.deepEqual([bo.spec.settings.runMode, bo.spec.combinedBasket, bo.rows.map((r) => r.ticker)], ["basket", { name: "AAA+BBB+T1", tickers: BASKET }, [basketRow]]);
  holdSweep(bo.rows[0], indexOf(BASKET), basketVol(), [n, dates[0], dates[n - 1]], "tva sweep on a basket");
  const bwo = await optRun(basketOf(...BASKET), "weekly"), wk = weekly(indexOf(BASKET), basketVol());
  holdSweep(bwo.rows[0], wk.closes, wk.volumes, [ends.length, dates[ends[0]], dates[ends.at(-1)!]], "tva sweep on a basket, weekly");
  assert.ok(configs >= 12, `${configs} configurations counted again`);
  if (process.env.TALLY) console.log("TALLY", JSON.stringify({ counted, seen, screened, configs }));

  // The registries: pairs and a basket on the three runs; pairs daily, a basket on any of the page's bars.
  for (const entry of [op, sc, e]) {
    assert.deepEqual(Object.keys(entry.subjects ?? {}), ["pairs", "basket"]);
    assert.match(entry.subjects!.pairs!.refuse({ frequency: "weekly" } as never, {}) ?? "", /pairs run on daily bars/);
    assert.equal(entry.subjects!.basket!.refuse({ frequency: "monthly" } as never, {}), undefined);
  }
  // The page: a pair's load is daily whatever the picker says.
  assert.ok(fs.readFileSync("client/src/lib/tvaEngine.ts", "utf8").includes('const freq = (runMode === "pair" || runMode === "pairCombo") ? "daily" : resampleMode;'));
});

// ── Dual MA on a metric, on pairs and on the names as one basket ──
test("Dual MA on a metric, on pairs and on the names as one basket: the backtest on that series, trade by trade", async () => {
  const n = axis.length;
  // The page has no date range: every bar the site holds. A metric as the site answers it (the fixture's formula).
  const yieldOf = (t: string) => series[t].map((v, k) => 0.04 + Math.sin(k / 70) * 0.012 + (v % 5) / 900);
  const ratioOf = (a: string, b: string) => series[a].map((v, i) => v / series[b][i]), indexOf = (tickers: string[]) => basketIndex(tickers);
  const pairsOf = (...labels: string[]): Subject => ({ kind: "pairs", pairs: labels.map((label) => ({ a: label.split("/")[0], b: label.split("/")[1], label })) });
  const basketOf = (...tickers: string[]): Subject => ({ kind: "basket", def: { name: tickers.join("+"), tickers } });
  const BASKET = ["AAA", "BBB", "T1"], basketRow = "BASKET:AAA+BBB+T1", names: Subject = { kind: "names" };
  // Finished weeks (Monday to Sunday) and months: each one's last bar.
  const endsOf = (periodOf: (d: string) => string) => {
    const ends: number[] = [];
    for (let i = 0; i < n; i++) if (i === n - 1 || periodOf(axis[i + 1]) !== periodOf(axis[i])) ends.push(i);
    for (let t = Date.parse(`${axis[n - 1]}T00:00:00Z`) + 864e5; periodOf(new Date(t).toISOString().slice(0, 10)) === periodOf(axis[n - 1]); t += 864e5) {
      const dow = new Date(t).getUTCDay();
      if (dow !== 0 && dow !== 6) { ends.pop(); break; }
    }
    return ends;
  };
  const ENDS: Record<string, number[]> = { daily: axis.map((_, i) => i), weekly: endsOf((d) => String(Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7))), monthly: endsOf((d) => d.slice(0, 7)) };
  const onBars = (x: number[], frequency: string) => ENDS[frequency].map((i) => x[i]), datesOf = (frequency: string) => ENDS[frequency].map((i) => axis[i]);
  const six = (v: number) => +v.toPrecision(6);
  const statsOf = (r: ReturnType<typeof runBacktest>) => Object.fromEntries(Object.entries(r.stats).map(([k, v]) => [k, v === Infinity ? "inf" : Number.isFinite(v) ? six(v as number) : null]));

  // ── Optimize: each kept configuration's statistics are the backtest's on that series, and the best one's position now.
  const op = OPT.find((x) => x.key === "dualma")!;
  const optRun = async (subject: Subject, frequency: string, settings: Record<string, unknown> = {}, list?: { ticker: string; name: string }[]) => {
    const spec = JSON.parse(JSON.stringify(op.spec({ frequency }, op.settings.parse(settings) as never, subject)));
    return { spec, rows: (await (RESEARCH[op.kind] as (x: any) => Promise<any>)({ ...spec, list: subjectMetas(subject) ?? list, top: 3 })).rows as any[] };
  };
  let configs = 0;
  const holdRow = (row: any, signal: number[], dates: string[], frequency: string, trade: number[] | null, what: string) => {
    assert.ok(!row.none && row.configs.length === 3, `${what}: ${row.configs?.length} configurations`);
    assert.deepEqual([row.bars, row.from, row.to], [signal.length, dates[0], dates.at(-1)], `${what}: the bars`);
    const bpy = barsPerYearFor(frequency as never);
    for (const c of row.configs) { assert.deepEqual(c.stats, statsOf(runBacktest(signal, c.config, bpy, trade)), `${what}: ${c.label}`); configs++; }
    for (let k = 1; k < row.configs.length; k++) assert.ok(row.configs[k - 1].stats.sharpe >= row.configs[k].stats.sharpe, `${what}: best Sharpe first`);
    const best = runBacktest(signal, row.configs[0].config, bpy, trade), pos = best.position[signal.length - 1], last = best.trades.at(-1);
    assert.deepEqual(row.now, { config: row.configs[0].label, position: pos === 1 ? "long" : pos === -1 ? "short" : null, lastEntry: last ? { side: last.side, date: dates[last.entryIdx], barsAgo: signal.length - 1 - last.entryIdx } : null }, `${what}: where it stands now`);
    if (process.env.TALLY) console.log("TALLY row", what, row.configs.map((c: any) => c.stats.nTrades).join(","));
  };
  const two = ["AAA", "BBB"].map((ticker) => ({ ticker, name: ticker }));
  for (const frequency of ["daily", "weekly"]) {
    const m = await optRun(names, frequency, { metric: "Dividend Yield" }, two);
    assert.deepEqual([m.spec.metric, m.spec.settings.mode, "combinedBasket" in m.spec], ["Dividend Yield", "basket", false]);
    for (const [k, t] of ["AAA", "BBB"].entries()) holdRow(m.rows[k], onBars(yieldOf(t), frequency), datesOf(frequency), frequency, onBars(series[t], frequency), `dual ma on a metric ${frequency} ${t}`);
    const plain = await optRun(names, frequency, {}, two);
    assert.notDeepEqual(m.rows[0].configs[0].stats, plain.rows[0].configs[0].stats, "the averages read the metric, not the price");
  }
  const po = await optRun(pairsOf("AAA/BBB", "T1/SOLO", "AAA/GONE"), "daily");
  assert.deepEqual([po.spec.settings.mode, "combinedBasket" in po.spec, "metric" in po.spec, po.rows.map((r) => [r.ticker, !!r.none])], ["pairCombo", false, false, [["AAA/BBB", false], ["T1/SOLO", false], ["AAA/GONE", true]]]);
  holdRow(po.rows[0], ratioOf("AAA", "BBB"), axis, "daily", null, "dual ma on a pair AAA/BBB");
  holdRow(po.rows[1], ratioOf("T1", "SOLO"), axis, "daily", null, "dual ma on a pair T1/SOLO");
  for (const frequency of ["daily", "weekly", "monthly"]) {
    const bo = await optRun(basketOf(...BASKET), frequency);
    assert.deepEqual([bo.spec.combinedBasket, bo.spec.settings.mode, bo.rows.map((r) => r.ticker)], [{ name: "AAA+BBB+T1", tickers: BASKET }, "basket", [basketRow]]);
    holdRow(bo.rows[0], onBars(indexOf(BASKET), frequency), datesOf(frequency), frequency, null, `dual ma on a basket ${frequency}`);
  }
  assert.ok(configs >= 27, `${configs} configurations held to the backtest`);

  // ── Evaluate: one configuration's trades on a metric (names) and on the basket.
  const e = EVALUATE.find((x) => x.key === "dualma")!, sc = SCREENS.find((x) => x.key === "dualma")!;
  const evalRun = async (subject: Subject, frequency: string, settings: Record<string, any>, list?: { ticker: string; name: string }[]) => {
    const s = sc.settings.parse(settings) as Record<string, any>;
    const data = await RESEARCH[e.kind]({ list: subjectMetas(subject) ?? list, datePreset: "", settings: e.settings({ frequency } as never, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }) as { rows: any[] };
    const params = { biasMAType: s.bias_type, biasLen: s.bias_length, triggerMAType: s.trigger_type, triggerLen: s.trigger_length, slopeMethod: s.slope, slopeLookback: s.slope_lookback, slopeMinPct: s.slope_min_pct / 100, allowShort: s.allow_short };
    return { params, rows: data.rows, row: (t: string) => data.rows.find((r) => r.ticker === t) };
  };
  let trades = 0;
  const holdTrades = (row: any, signal: number[], dates: string[], frequency: string, trade: number[] | null, params: any, what: string) => {
    const want = runBacktest(signal, params, barsPerYearFor(frequency as never), trade), px = trade ?? signal;
    assert.ok(row && !row.none, what);
    assert.deepEqual([row.bars, row.from, row.to, row.trades.length], [signal.length, dates[0], dates.at(-1), want.trades.length], `${what}: the bars and the trades`);
    for (const k of ["nTrades", "hitRate", "meanRet", "totalReturn", "sharpe", "maxDD", "timeInMarket", "buyHoldReturn"] as const) near(row.stats[k], Number.isFinite(want.stats[k]) ? want.stats[k] : null, `${what}: ${k}`);
    for (const [k, x] of row.trades.entries()) {
      const w = want.trades[k];
      assert.deepEqual([x.side, x.entry, x.exit, x.bars], [w.side, dates[w.entryIdx], dates[w.exitIdx], w.exitIdx - w.entryIdx], `${what}: trade ${x.n} on its bars`);
      near(x.entryPrice, px[w.entryIdx], `${what}: trade ${x.n} enters at the traded price`); near(x.exitPrice, px[w.exitIdx], `${what}: trade ${x.n} exits at the traded price`);
      near(x.ret, x.side === "long" ? px[w.exitIdx] / px[w.entryIdx] - 1 : 1 - px[w.exitIdx] / px[w.entryIdx], `${what}: trade ${x.n} return`);
    }
    trades += row.trades.length;
  };
  for (const [frequency, settings] of [["daily", {}], ["daily", { bias_type: "SMA", bias_length: 100, trigger_type: "EMA", trigger_length: 10, allow_short: false }], ["weekly", { bias_length: 30, trigger_length: 10 }], ["monthly", { bias_length: 12, trigger_length: 4 }]] as [string, Record<string, any>][]) {
    const what = JSON.stringify([frequency, settings]);
    const m = await evalRun(names, frequency, { ...settings, metric: "Dividend Yield" }, two);
    for (const t of ["AAA", "BBB"]) holdTrades(m.row(t), onBars(yieldOf(t), frequency), datesOf(frequency), frequency, onBars(series[t], frequency), m.params, `dual ma evaluate on a metric ${what} ${t}`);
    const b = await evalRun(basketOf(...BASKET), frequency, settings);
    assert.deepEqual(b.rows.map((r) => r.ticker), [basketRow]);
    holdTrades(b.row(basketRow), onBars(indexOf(BASKET), frequency), datesOf(frequency), frequency, null, b.params, `dual ma evaluate on a basket ${what}`);
    // Neither is the name's own record on its price.
    const own = (await evalRun(names, frequency, settings, two)).row("AAA");
    if (own.trades.length > 3) for (const other of [m.row("AAA"), b.row(basketRow)]) assert.notDeepEqual(other.trades.map((x: any) => x.entry), own.trades.map((x: any) => x.entry), what);
  }
  assert.ok(trades >= 150, `${trades} trades held to their bars`);

  // ── Screen on a metric: a name fires when the configuration last entered within the window.
  const five = ["AAA", "BBB", "T1", "SOLO", "NOVOL"].map((ticker) => ({ ticker, name: ticker }));
  let fired = 0;
  for (const [ask, settings] of [[{ firingBars: 60 }, {}], [{ frequency: "weekly", firingBars: 30 }, { bias_length: 20, trigger_length: 5 }], [{ firingBars: 120 }, { allow_short: false, bias_type: "SMA", bias_length: 100, trigger_length: 10 }]] as [Partial<ScreenAsk>, Record<string, any>][]) {
    const { hits, spec } = await screenHits("dualma", ask, { ...settings, metric: "Dividend Yield" }, five), frequency = ask.frequency ?? "daily";
    const want: string[] = [];
    for (const m of five) {
      const signal = onBars(yieldOf(m.ticker), frequency), last = runBacktest(signal, spec.params, barsPerYearFor(frequency as never), onBars(series[m.ticker], frequency)).trades.at(-1);
      if (last && signal.length - 1 - last.entryIdx <= spec.firingBars) want.push(`${m.ticker}|${datesOf(frequency)[last.entryIdx]}|${last.side === "short" ? -1 : 1}`);
    }
    assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`).sort(), want.sort(), `dual ma screen on a metric ${JSON.stringify([ask, settings])}`);
    assert.deepEqual([spec.metric, spec.settings.inputSelection, spec.settings.frequency], ["Dividend Yield", { kind: "workbook", metric: "Dividend Yield" }, frequency]);
    fired += hits.length;
  }
  assert.ok(fired >= 4, `${fired} names firing on the metric`);

  // The registries: a metric on the three runs; pairs and a basket on Optimize, a basket alone on Evaluate, names alone on the Screen.
  assert.deepEqual([Object.keys(op.subjects ?? {}), sc.subjects, Object.keys(e.subjects ?? {})], [["pairs", "basket"], undefined, ["basket"]]);
  assert.match(op.subjects!.pairs!.refuse({ frequency: "weekly" } as never, {}) ?? "", /pairs run on daily bars/);
  assert.match(op.subjects!.basket!.refuse({ frequency: "daily" } as never, { metric: "Dividend Yield" }) ?? "", /a basket runs on the price: no metric with it/);
  // The page: a pair and the combined basket come before the metric in its run, its Evaluate has no pair, and its Screen needs single names.
  const engine = fs.readFileSync("client/src/lib/dualMaEngine.ts", "utf8"), evaluate = fs.readFileSync("client/src/lib/dualMaEvaluate.ts", "utf8"), page = fs.readFileSync("client/src/pages/DualMAOptimizer.tsx", "utf8");
  assert.ok(engine.indexOf("if (isPair) {") < engine.indexOf("} else if (basketObj && mode === \"basket\") {") && engine.indexOf("} else if (basketObj && mode === \"basket\") {") < engine.indexOf("} else if (isMetricInput(inputSelection)) {", engine.indexOf("if (isPair) {")));
  assert.ok(!evaluate.includes("getYahooPairsRatio") && evaluate.includes('if (basketMode === "combined") {') && page.includes("pair and combined-basket runs have no per-ticker series"));
});

// ── Combo and Momentum on a metric (B5): the page's Input Series on a workbook metric, the outcome on the price ──
import { comboEvaluateRun as COMBO_EVALUATE } from "@/lib/comboEvaluate";

test("Combo and Momentum on a metric: the worker's Optimize and Evaluate hand the page's own code the metric as its Input Series", async () => {
  const yieldIn = { kind: "workbook", metric: "Dividend Yield" };
  const two = [{ ticker: "AAA", name: "AAA" }, { ticker: "BBB", name: "BBB" }];
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  const ask = { frequency: "daily", target_return_pct: 5 } as never;
  const T = buildTriggers(), F = buildFilters();
  const key = (c: any) => `${c.trigger ?? c.triggerLabel} | ${(c.filters ?? c.filterLabels).join(" & ")}`;

  // ── Combo's Optimize: the tool's spec, the worker's run, and the page's run asked directly on the metric.
  const co = OPT.find((x) => x.key === "combo")!;
  const cSpec = (settings: Record<string, unknown>) => plain(co.spec(ask, co.settings.parse(settings) as never, { kind: "names" }));
  const onYield = cSpec({ metric: "Dividend Yield" }), onPrice = cSpec({});
  assert.deepEqual([onYield.metric, "metric" in onPrice, "inputSelection" in onYield.settings], ["Dividend Yield", false, false]);
  const cRun = async (spec: any) => (await (RESEARCH["research-combo"] as (x: any) => Promise<any>)({ ...spec, list: two, datePreset: "10y", top: 3 })).rows as any[];
  const [cy, cp] = [await cRun(onYield), await cRun(onPrice)];
  for (const [k, t] of ["AAA", "BBB"].entries()) {
    const page = (await runComboItem({ ticker: t }, {
      ...onYield.settings, dateRange: createDateRangeFromPreset("10y"), inputSelection: yieldIn, allTriggers: T, allFilters: F, scoreWeights: comboScoreWeights(onYield.rankBy),
    } as any, { globalDates: axis, combinedBasket: null, sweep: async (p) => runComboSweep(p) }))!;
    const row = cy[k];
    assert.ok(!row.none && row.combos.length > 0, `combo on a metric ${t}: ${JSON.stringify(row).slice(0, 200)}`);
    assert.deepEqual([row.combos.map(key), row.triggerSignals, row.bars], [page.topCombos.slice(0, 3).map(key), page.triggerCount, page.priceContext.prices.length], `combo on a metric ${t}: the page's own run`);
    assert.notDeepEqual([row.combos.map(key), row.triggerSignals], [cp[k].combos.map(key), cp[k].triggerSignals], `combo on a metric ${t}: the legs read the metric, not the price`);
  }

  // ── Combo's Evaluate: one trigger's record on the metric, as the page's handler reads it.
  const ce = EVALUATE.find((x) => x.key === "combo")!, csc = SCREENS.find((x) => x.key === "combo")!;
  const trigger = T.find((t) => t.direction === "buy")!.label;
  const evalSettings = (settings: Record<string, unknown>) => plain(ce.settings({ frequency: "daily", side: "long", targetPct: 5, minHold: 1 } as never, csc.settings.parse({ trigger, ...settings }) as never));
  const eSet = evalSettings({ metric: "Dividend Yield" });
  assert.deepEqual([eSet.inputMetric, evalSettings({}).inputMetric], ["Dividend Yield", null]);
  const eRun = async (settings: any) => (await (RESEARCH["research-combo-evaluate"] as (x: any) => Promise<any>)({ list: [{ ticker: "AAA", name: "AAA" }], datePreset: "10y", settings })).rows[0];
  const [ey, ep] = [await eRun(eSet), await eRun(evalSettings({}))];
  const direct = (await COMBO_EVALUATE({
    allTriggers: T, allFilters: F, evalTriggerKey: trigger, evalFilterKeys: [], evalDirection: "long", runMode: "single", pairTickerA: "", pairTickerB: "", selectedTicker: "AAA", basketTickers: [], basketMode: "separate",
    filteredAllTickers: [], baskets: [], inputSelection: yieldIn, dateRange: createDateRangeFromPreset("10y"), frequency: "daily", targetReturn: 0.05, minHold: 1, horizon: CD.horizon,
  } as any)) as any;
  assert.ok(ey.signals > 0, `combo evaluate on a metric: ${ey.signals} signals`);
  assert.deepEqual([ey.signals, ey.first, ey.last, ey.bars], [direct.result.signalCount, direct.result.firstSignalDate, direct.result.lastSignalDate, direct.priceContext.dates.length], "combo evaluate: the page's handler on the metric");
  assert.notDeepEqual([ey.signals, ey.first, ey.last], [ep.signals, ep.first, ep.last], "combo evaluate: the trigger reads the metric");

  // ── Momentum's Optimize: the tool puts the metric in the run's Input Series; the page's run asked directly.
  const mo = OPT.find((x) => x.key === "momentum")!;
  const mSpec = (settings: Record<string, unknown>) => plain(mo.spec(ask, mo.settings.parse(settings) as never, { kind: "names" }));
  const myS = mSpec({ metric: "Dividend Yield" }), mpS = mSpec({});
  assert.deepEqual([myS.settings.inputSelection, mpS.settings.inputSelection], [yieldIn, MD.inputSelection]);
  const mRun = async (spec: any) => (await (RESEARCH["research-momentum"] as (x: any) => Promise<any>)({ ...spec, list: two, datePreset: "10y", top: 3 })).rows as any[];
  const [my, mp] = [await mRun(myS), await mRun(mpS)];
  for (const [k, t] of ["AAA", "BBB"].entries()) {
    const page = (await MOM_ITEM({ ticker: t }, { ...myS.settings, dateRange: createDateRangeFromPreset("10y") } as any, { globalDates: axis, combinedBasket: null, sweep: async (p) => MOM_SWEEP(p) }))!;
    const row = my[k];
    assert.ok(!row.none, `momentum on a metric ${t}`);
    assert.deepEqual([row.bestScore, row.bestCategory, row.now.signal, row.bars], [page.bestScore, page.bestCategory, page.currentSignal, page.priceContext.prices.length], `momentum on a metric ${t}: the page's own run`);
    assert.notDeepEqual([row.bestScore, row.configs.map((c: any) => c.score)], [mp[k].bestScore, mp[k].configs.map((c: any) => c.score)], `momentum on a metric ${t}: the momentum reads the metric`);
  }

  // ── Momentum's Evaluate: the reading crossing its level on the metric, as the page's handler reads it.
  const me = EVALUATE.find((x) => x.key === "momentum")!, msc = SCREENS.find((x) => x.key === "momentum")!;
  const mEval = (settings: Record<string, unknown>) => plain(me.settings({ frequency: "daily", side: "long", targetPct: 5, minHold: 0 } as never, msc.settings.parse({ threshold_pct: 0, ...settings }) as never));
  const meS = mEval({ metric: "Dividend Yield" });
  assert.equal(meS.inputMetric, "Dividend Yield");
  const meRun = async (settings: any) => (await (RESEARCH["research-momentum-evaluate"] as (x: any) => Promise<any>)({ list: [{ ticker: "AAA", name: "AAA" }], datePreset: "10y", settings })).rows[0];
  const [mey, mep] = [await meRun(meS), await meRun(mEval({}))];
  const mdirect = (await MOM_EVALUATE({
    runMode: "single", pairTickerA: "", pairTickerB: "", selectedTicker: "AAA", basketTickers: [], basketMode: "separate", filteredByUniverse: [], baskets: [],
    inputSelection: yieldIn, dateRange: createDateRangeFromPreset("10y"), frequency: "daily", freqKey: meS.freqKey, rollAdj: meS.rollAdj, signalMode: meS.signalMode, momentumLookback: meS.momentumLookback,
    evalThreshold: meS.evalThreshold, evalRevLookback: meS.evalRevLookback, evalRevMetric: meS.evalRevMetric, evalSide: "long", targetReturn: 0.05, minHold: 0,
  } as any)) as any;
  assert.ok(mey.signals > 0, `momentum evaluate on a metric: ${mey.signals} signals`);
  assert.deepEqual([mey.signals, mey.first, mey.last, mey.bars], [mdirect.result.signalCount, mdirect.result.firstSignalDate, mdirect.result.lastSignalDate, mdirect.priceContext.dates.length], "momentum evaluate: the page's handler on the metric");
  assert.notDeepEqual([mey.signals, mey.first, mey.last], [mep.signals, mep.first, mep.last], "momentum evaluate: the reading is the metric's");
});

// ── Hourly bars (B5): Oscillators, ROC, Slow Stochastic and HARSI on the store's 60-minute bars ──
import { HOURLY_BARS_PER_DAY, hourlyLabelOf } from "@/lib/hourlyBars";
import { oscFetchTickerData as OSC_PAGE_FETCH } from "@/lib/oscillatorsEvaluate";
import { runStochSweep as OSC_STOCH_SWEEP } from "@/lib/oscillatorsRun";
import { runRocItem as ROC_PAGE_ITEM } from "@/lib/rocEngine";
import { runRocSweep as ROC_PAGE_SWEEP } from "@/lib/rocSweep";
import { loadSlowStochSeries as SS_PAGE_LOAD } from "@/lib/slowStochEngine";
import { runStochOptimizer as SS_PAGE_SWEEP } from "@/lib/slowStochSweep";
import { loadHarsiItemData as HARSI_PAGE_LOAD } from "@/lib/harsiEngine";
import { runHarsiSweep as HARSI_PAGE_SWEEP } from "@/lib/harsiSweep";
import { defaultInputSelection as PRICE_INPUT } from "@/lib/optimizerInputDefaults";
import { priceVariantOf as PRICE_VARIANT } from "@/lib/priceVariant";

test("hourly bars on Oscillators, ROC, Slow Stochastic and HARSI: the worker's Optimize and Evaluate read the page's own hourly load and count a horizon at 7 bars a session", async () => {
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  const c = { frequency: "hourly", period: "10y", target_return_pct: 5 } as never, dateRange = createDateRangeFromPreset("10y");
  const list = [{ ticker: "AAA", name: "AAA" }, { ticker: "NEW", name: "NEW" }, { ticker: "GONE", name: "GONE" }];
  const h = intraday.AAA, first = hourlyLabelOf(h.timestamps[0]), last = hourlyLabelOf(h.timestamps.at(-1)!);
  assert.deepEqual([h.closes.length, first.length, last.slice(0, 10)], [2100, 16, axis.at(-1)], "the fake site's hourly bars: 300 sessions of 7, labelled by New York time");
  const specOf = (key: string, settings: Record<string, unknown> = {}) => { const o = OPT.find((x) => x.key === key)!; return plain(o.spec(c, o.settings.parse(settings) as never, { kind: "names" })); };
  const optimize = async (kind: string, spec: any) => (await (RESEARCH[kind] as (x: any) => Promise<any>)({ ...spec, list, datePreset: "10y", top: 50 })).rows as any[];
  const topScores = (xs: number[]) => xs.filter((v) => Number.isFinite(v)).sort((a, b) => b - a).slice(0, 10).map((v) => +v.toFixed(9));
  const hourlyRow = (rows: any[], what: string) => {
    assert.deepEqual(rows.map((r) => [r.ticker, !!r.none]), [["AAA", false], ["NEW", true], ["GONE", true]], `${what}: under 700 hourly bars, or none, is skipped`);
    assert.deepEqual([rows[0].bars, rows[0].from, rows[0].to], [2100, first, last], `${what}: every hourly bar in the range, by its New York label`);
    return rows[0];
  };

  // ── Oscillators, the Stochastic: the page's fetchTickerData on hourlyRun, and its sweep with `hourly` on.
  const oSpec = specOf("oscillators");
  assert.equal(oSpec.settings.hourly, true, "the page's hourlyRun");
  const oRow = hourlyRow(await optimize("research-oscillators", oSpec), "oscillators");
  const oData = (await OSC_PAGE_FETCH("AAA", axis, { hourlyRun: true, pairTickerA: "", pairTickerB: "", dateRange, runMetric: null }))!;
  const oPage = OSC_STOCH_SWEEP(oData, oSpec.settings, STOCH_GRID)!, oDaily = OSC_STOCH_SWEEP(oData, { ...oSpec.settings, hourly: false }, STOCH_GRID)!;
  assert.deepEqual([oRow.now.config, oRow.now.signal, topScores(oRow.configs.map((x: any) => x.score))], [oPage.bestCfg.configLabel, oPage.currentSignal, topScores(oPage.configs.map((x: any) => x.bestScore))], "oscillators: the page's own sweep");
  assert.notDeepEqual(topScores(oPage.configs.map((x: any) => x.bestScore)), topScores(oDaily.configs.map((x: any) => x.bestScore)), "oscillators: the horizons are counted in hours");

  // ── ROC: the page's runRocItem on hourlyRun (its own load, and the sweep's bars a session).
  const rSpec = specOf("roc");
  assert.deepEqual([rSpec.settings.hourlyRun, rSpec.settings.timeframeMode], [true, "daily"]);
  const rRow = hourlyRow(await optimize("research-roc", rSpec), "roc");
  const rPage = (await ROC_PAGE_ITEM({ ticker: "AAA", name: "AAA" }, { ...rSpec.settings, dateRange, inputSelection: PRICE_INPUT } as any, { dates: axis, combinedBasket: null, sweep: async (p) => ROC_PAGE_SWEEP(p) }))!;
  assert.deepEqual([rRow.bestScore, rRow.bestCategory, rRow.now.signal, topScores(rRow.configs.map((x: any) => x.score))], [rPage.bestScore, rPage.bestCategory, rPage.currentSignal, topScores(rPage.configs.map((x: any) => x.bestScore))], "roc: the page's own run");

  // ── Slow Stochastic: the page's load on the hourly frequency, and its options' bars a session.
  const sSpec = specOf("slowstoch", { grid: "quick" });
  const sRow = hourlyRow(await optimize("research-slow-stoch", sSpec), "slowstoch");
  const sSeries = (await SS_PAGE_LOAD({ ticker: "AAA", name: "AAA" }, { ...sSpec.settings, dateRange, variant: PRICE_VARIANT(PRICE_INPUT) }, { globalDates: axis, basketObj: null }))!;
  const sOpts = { ...sSpec.opts, grid: SLOW_GRIDS.quick };
  const [sPage, sDaily] = [await SS_PAGE_SWEEP("AAA", "AAA", sSeries.closes, sSeries.highs, sSeries.lows, { ...sOpts, barsPerDay: HOURLY_BARS_PER_DAY }), await SS_PAGE_SWEEP("AAA", "AAA", sSeries.closes, sSeries.highs, sSeries.lows, sOpts)];
  assert.deepEqual([sRow.bestScore, sRow.now.config, topScores(sRow.configs.map((x: any) => x.score))], [sPage!.bestScore, sPage!.bestConfigLabel, topScores(sPage!.configs.map((x: any) => x.bestScore))], "slowstoch: the page's own sweep, 7 bars a session");
  assert.notDeepEqual(topScores(sPage!.configs.map((x: any) => x.bestScore)), topScores(sDaily!.configs.map((x: any) => x.bestScore)), "slowstoch: the horizons are counted in hours");

  // ── HARSI: the page's load on the hourly frequency, and its optimizerParams' bars a session.
  const hSpec = specOf("harsi", { grid: "quick" });
  const hRow = hourlyRow(await optimize("research-harsi", hSpec), "harsi");
  const hData = (await HARSI_PAGE_LOAD({ ticker: "AAA" }, { ...hSpec.settings, dateRange, variant: PRICE_VARIANT(PRICE_INPUT) }, { dates: axis, combinedBasket: null }))!;
  const hRun = (params: any) => HARSI_PAGE_SWEEP({ type: "run", ticker: "AAA", name: "AAA", closes: hData.closes, highs: hData.highs, lows: hData.lows, params, frequency: "hourly", timeframe: hSpec.settings.resampleMode } as any)!;
  const [hPage, hDaily] = [hRun({ ...hSpec.params, grid: HARSI_GRIDS.quick, barsPerDay: HOURLY_BARS_PER_DAY }), hRun({ ...hSpec.params, grid: HARSI_GRIDS.quick })];
  assert.deepEqual([hRow.now.signal, topScores(hRow.configs.map((x: any) => x.score))], [hPage.currentSignal, topScores(hPage.configs.map((x: any) => x.bestScore))], "harsi: the page's own sweep, 7 bars a session");
  assert.notDeepEqual(topScores(hPage.configs.map((x: any) => x.bestScore)), topScores(hDaily.configs.map((x: any) => x.bestScore)), "harsi: the horizons are counted in hours");

  // ── Evaluate: each page's handler on hourlyRun reads the same bars, one configuration's record.
  for (const key of ["slowstoch", "oscillators", "roc", "harsi"]) {
    const e = EVALUATE.find((x) => x.key === key)!, sc = SCREENS.find((x) => x.key === key)!;
    const settings = plain(e.settings({ frequency: "hourly", period: "10y", side: "long", targetPct: 5, minHold: e.defaults.minHold } as never, sc.settings.parse({}) as never));
    assert.equal(settings.hourlyRun, true, `${key} evaluate: the page's hourlyRun`);
    const rows = (await (RESEARCH[e.kind] as (x: any) => Promise<any>)({ list: list.slice(0, 2), datePreset: "10y", settings })).rows as any[];
    assert.deepEqual(rows.map((r) => [r.ticker, !!r.none]), [["AAA", false], ["NEW", true]], `${key} evaluate: under 700 hourly bars is skipped`);
    assert.deepEqual([rows[0].bars, rows[0].from, rows[0].to], [2100, first, last], `${key} evaluate: the hourly bars`);
    const daily = (await (RESEARCH[e.kind] as (x: any) => Promise<any>)({ list: list.slice(0, 1), datePreset: "10y", settings: { ...settings, hourlyRun: false } })).rows[0];
    assert.ok(daily.bars > 2500 && /^\d{4}-\d{2}-\d{2}$/.test(daily.from), `${key} evaluate: without it, the daily bars (${daily.bars})`);
  }
});

import { runRsiRegimeItem as RSI_PAGE_ITEM } from "@/lib/rsiRegimeEngine";
import { runRsiRegimeSweep as RSI_PAGE_SWEEP } from "@/lib/rsiRegimeSweep";
import { loadHourlyAdjusted as RSI_HOURLY_LOAD } from "@/lib/hourlyRsiData";

test("hourly bars on RSI Regime, H and D/H: the worker's Optimize runs the page's own item on every hourly bar the store holds, each labelled by its session day", async () => {
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  const o = OPT.find((x) => x.key === "rsi")!;
  const list = [{ ticker: "AAA", name: "AAA" }, { ticker: "NEW", name: "NEW" }, { ticker: "GONE", name: "GONE" }];
  const days = intraday.AAA.days;
  const topScores = (xs: number[]) => xs.filter((v) => Number.isFinite(v)).sort((a, b) => b - a).slice(0, 10).map((v) => +v.toFixed(9));
  const run = async (frequency: string, datePreset: string) => {
    const spec = plain(o.spec({ frequency, period: datePreset, target_return_pct: 5 } as never, o.settings.parse({}) as never, { kind: "names" }));
    assert.deepEqual([spec.settings.frequency, spec.settings.resampleMode], [frequency, "daily"], `${frequency}: the page's frequency, its resample daily as the page's`);
    const rows = (await (RESEARCH["research-rsi-regime"] as (x: any) => Promise<any>)({ ...spec, list, datePreset, top: 50 })).rows as any[];
    assert.deepEqual(rows.map((r) => [r.ticker, !!r.none]), [["AAA", false], ["NEW", true], ["GONE", true]], `${frequency}: under 700 hourly bars, or none, is skipped`);
    return { spec, row: rows[0] };
  };
  for (const frequency of ["hourly", "daily_on_hourly"]) {
    const { spec, row } = await run(frequency, "10y");
    // Every hourly bar, labelled by its session day (a day's 7 bars share it).
    assert.deepEqual([row.bars, row.from, row.to], [2100, days[0], days.at(-1)], `${frequency}: the hourly bars by their session days`);
    const page = (await RSI_PAGE_ITEM({ ticker: "AAA", name: "AAA" }, { ...spec.settings, dateRange: createDateRangeFromPreset("10y"), inputSelection: PRICE_INPUT } as any, null, { dates: axis, combinedBasket: null, sweep: async (p) => RSI_PAGE_SWEEP(p) }))!.slot;
    assert.deepEqual([row.bestScore, row.bestCategory, row.now.signal, topScores(row.configs.map((x: any) => x.score))],
      [page.bestScore, page.bestCategory, page.currentSignal, topScores(page.configs.map((x: any) => x.bestScore))], `${frequency}: the page's own item`);
    // The page's hourly run applies no date range: a year asks for the same bars and gives the same row.
    const { row: year } = await run(frequency, "1y");
    assert.deepEqual([year.bars, year.from, year.bestScore, year.now], [row.bars, row.from, row.bestScore, row.now], `${frequency}: the period isn't applied`);
  }
  const [{ spec: hSpec, row: h }, dh] = [await run("hourly", "10y"), (await run("daily_on_hourly", "10y")).row];
  assert.notDeepEqual(topScores(h.configs.map((x: any) => x.score)), topScores(dh.configs.map((x: any) => x.score)), "D/H reads the daily RSI, H the hourly one");
  // The page's sweep counts a horizon at 7 bars a session on hourly bars.
  const a = (await RSI_HOURLY_LOAD("AAA"))!;
  const { returnMode, bandMin, bandMax, targetReturn, runSignalMode } = hSpec.settings;
  const payload = { prices: a.closes, computePrices: a.closes, weeklyExpanded: null, weekly: null, freqForCalc: "hourly", freqForResample: "daily", signalMode: runSignalMode, returnMode, bandMin, bandMax, targetReturn } as any;
  const [inHours, inDays] = [(await RSI_PAGE_SWEEP({ ...payload, barsPerDay: HOURLY_BARS_PER_DAY }))!, (await RSI_PAGE_SWEEP(payload))!];
  assert.deepEqual(topScores(inHours.configs.map((x: any) => x.bestScore)), topScores(h.configs.map((x: any) => x.score)), "the worker's H is the page's sweep at 7 bars a session");
  assert.notDeepEqual(topScores(inHours.configs.map((x: any) => x.bestScore)), topScores(inDays.configs.map((x: any) => x.bestScore)), "the horizons are counted in hours");
});

import { loadSlopeSeriesFor as SLOPE_PAGE_LOAD } from "@/lib/maSlopeData";
import { runDeepDiveSweep as SLOPE_PAGE_SWEEP, deepDiveGrid as SLOPE_PAGE_GRID } from "@/lib/maSlopeSweep";

test("hourly bars on MA Slope: the worker's deep dive and Evaluate read the page's own hourly loader, the horizon in its hours", async () => {
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  const o = OPT.find((x) => x.key === "maslope")!;
  // MA Slope needs 250 hourly bars: NEW's 560 are enough here, unlike on the pages that need 700.
  const list = [{ ticker: "AAA", name: "AAA" }, { ticker: "NEW", name: "NEW" }, { ticker: "GONE", name: "GONE" }];
  const settings = o.settings.parse({ ma_types: "EMA,SMA", periods: "10,20,50" }) as never;
  const spec = plain(o.spec({ frequency: "hourly" } as never, settings, { kind: "names" }));
  assert.deepEqual([spec.freq, spec.primaryH], ["hourly", 130], "1M on hourly bars is 130 of them, the page's own count");
  const rows = (await (RESEARCH["research-ma-slope"] as (x: any) => Promise<any>)({ ...spec, list, top: 50 })).rows as any[];
  assert.deepEqual(rows.map((r) => [r.ticker, !!r.none]), [["AAA", false], ["NEW", false], ["GONE", true]], "under 250 hourly bars, or none, is skipped");
  assert.equal(rows[2].why, "no usable hourly data (need 250+ bars)", "the page's own reason");
  const got = await SLOPE_PAGE_LOAD("AAA", "hourly", undefined, "close");
  assert.ok(got.ok);
  const data = got.data;
  assert.deepEqual([rows[0].bars, rows[0].from, rows[0].to, rows[0].horizon], [2100, intraday.AAA.days[0], intraday.AAA.days.at(-1), "1M"], "every hourly bar, dated by its session day");
  assert.deepEqual(data.closes, intraday.AAA.closes, "the closes as they come");
  const page = await SLOPE_PAGE_SWEEP({ data, ...SLOPE_PAGE_GRID(spec.settings, spec.primaryH) });
  // The worker rounds to six figures (research.ts six), the same rule applied to the page's numbers here.
  const p6 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);
  const cut = (xs: any[]) => xs.map((e) => [e.maType, e.period, e.side, p6(e.score), p6(e.edge), e.nUp, e.nDown]);
  assert.ok(page.length >= 6, `the grid: ${page.length}`);
  assert.deepEqual(cut(rows[0].configs), cut(page.slice(0, 50)), "the page's own deep dive on its hourly bars");
  const daily = (await (RESEARCH["research-ma-slope"] as (x: any) => Promise<any>)({ ...plain(o.spec({ frequency: "daily" } as never, settings, { kind: "names" })), list: list.slice(0, 1), top: 50 })).rows[0];
  assert.ok(daily.bars > 2500 && daily.horizon === "1M" && /^\d{4}-\d{2}-\d{2}$/.test(daily.from), `daily bars otherwise (${daily.bars})`);
  // ── Evaluate: the Deep Dive's panel for one configuration, on the same hourly bars.
  const e = EVALUATE.find((x) => x.key === "maslope")!, sc = SCREENS.find((x) => x.key === "maslope")!;
  const eSpec = plain(e.settings({ frequency: "hourly" } as never, sc.settings.parse({ ma_type: "EMA", length: 20 }) as never));
  assert.deepEqual([eSpec.freq, eSpec.primaryH], ["hourly", 130]);
  const ev = (await (RESEARCH[e.kind] as (x: any) => Promise<any>)({ ...eSpec, list: list.slice(0, 1) })).rows[0];
  const pageEval = (await SLOPE_PAGE_SWEEP({ data, ...SLOPE_PAGE_GRID(eSpec.settings, eSpec.primaryH) }))[0];
  assert.deepEqual([ev.bars, ev.from, ev.to], [2100, intraday.AAA.days[0], intraday.AAA.days.at(-1)], "evaluate: the hourly bars");
  assert.deepEqual([ev.horizon, ev.maType, ev.period, ev.side, ev.nUp, ev.nDown, ev.score, ev.last?.date ?? null], [
    "1M", pageEval.maType, pageEval.period, pageEval.side, pageEval.nUp, pageEval.nDown, p6(pageEval.score), pageEval.lastEvent?.dailyDate ?? null], "evaluate: the page's own configuration on them");
});

import { loadRocWork as ROC_GRID_LOAD } from "@/lib/rocEngine";
import { runRocGridSweep as ROC_GRID_SWEEP } from "@/lib/rocSweep";
import { ROC_GRID_SIZES, ROC_SIGNAL_TYPES as ROC_TYPES, rocGridConfigs } from "@/lib/rocDefaults";

test("ROC's Grid Search: the worker runs the page's own per-name run and grid sweep, every signal type over the size's configurations", async () => {
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  const p6 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);
  const o = OPT.find((x) => x.key === "roc")!;
  assert.deepEqual(ROC_GRID_SIZES.map((g) => rocGridConfigs(g).length), [16, 150, 374, 2881], "the page's Grid size menu: ~16, ~150, ~370, ~2k+");
  assert.deepEqual([...new Set(rocGridConfigs("standard").map((c) => c.signalType))].sort(), [...ROC_TYPES].sort(), "every signal type at once");
  // The page calls the modules: its own copies are gone.
  const page = fs.readFileSync("client/src/pages/ROCOptimizer.tsx", "utf8");
  assert.ok(!page.includes("function buildConfigsForGridSize") && (page.match(/rocGridConfigs\(/g) ?? []).length === 3 && page.includes("const got = await runRocGridItem(ticker, {") && !page.includes("const w = await loadRocWork("), "the page's Grid Search reads lib/rocEngine and lib/rocDefaults");
  const ds = await import("@/lib/dataService");
  const dates = await ds.getDates();
  const run = RESEARCH["research-roc-grid"] as (x: any) => Promise<any>;
  // The page's block as it stood: the name's working series, then the grid sweep on the page's payload.
  const pageGrid = async (m: any, spec: any) => {
    const s = { ...spec.settings, dateRange: createDateRangeFromPreset("10y"), inputSelection: spec.metric ? { kind: "workbook", metric: spec.metric } : PRICE_INPUT };
    const w = await ROC_GRID_LOAD(m, s, { dates, combinedBasket: spec.combinedBasket ?? null });
    if (!w) return null;
    return ROC_GRID_SWEEP({
      workingCloses: w.workingCloses, workingDates: w.workingDates, rawCloses: w.rawCloses, downsampled: w.downsampled, weeklyData: w.weeklyData,
      benchmarkSeries: w.benchmarkSeries, benchmarkBase: w.benchmarkBase, effectiveFreq: w.effectiveFreq, frequency: s.frequency, gridConfigs: rocGridConfigs(spec.gridSize),
      returnMode: s.returnMode, bandMin: s.bandMin, bandMax: s.bandMax, targetReturn: s.targetReturn, minHold: s.minHold,
      ...(w.priceCloses ? { priceCloses: w.priceCloses } : {}), ...(s.hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
    });
  };
  const cut = (c: any) => [c.configLabel, c.bestSide === "bull" ? "long" : "short", p6(c.bestScore)];
  const names = (...ts: string[]) => ts.map((ticker) => ({ ticker, name: ticker }));
  const daily = { frequency: "daily", period: "10y", target_return_pct: 5 };
  const cases: [string, Record<string, unknown>, Record<string, unknown>, Subject, any[]][] = [
    ["daily, standard", daily, { signal: "grid" }, { kind: "names" }, names("AAA")],
    ["daily, quick, relative", daily, { signal: "grid", grid_size: "quick", basis: "relative" }, { kind: "names" }, names("AAA", "BBB", "GONE")],
    ["weekly", { ...daily, frequency: "weekly" }, { signal: "grid", grid_size: "quick" }, { kind: "names" }, names("AAA")],
    ["projected weeks", { ...daily, frequency: "weekly_on_daily" }, { signal: "grid", grid_size: "quick" }, { kind: "names" }, names("AAA")],
    ["hourly", { ...daily, frequency: "hourly" }, { signal: "grid", grid_size: "quick" }, { kind: "names" }, names("AAA", "NEW")],
    ["a metric", daily, { signal: "grid", grid_size: "quick", metric: "P/FFO LTM" }, { kind: "names" }, names("AAA")],
    ["a pair", daily, { signal: "grid", grid_size: "quick" }, { kind: "pairs", pairs: [{ a: "AAA", b: "BBB", label: "AAA/BBB" }] }, []],
    ["a basket", daily, { signal: "grid", grid_size: "quick" }, { kind: "basket", def: { name: "AAA+BBB", tickers: ["AAA", "BBB"] } }, []],
  ];
  for (const [what, c, ask, subject, given] of cases) {
    const settings = o.settings.parse(ask) as never;
    assert.equal(o.kindOf!(settings), "research-roc-grid", what);
    const spec = plain(o.spec(c as never, settings, subject));
    const list = subjectMetas(subject) ?? given;
    const out = await run({ ...spec, list, datePreset: "10y", top: 50 });
    assert.equal(out.configs, rocGridConfigs(spec.gridSize).length, what);
    let ran = 0;
    for (const [k, m] of list.entries()) {
      const want = await pageGrid(m, spec), row = out.rows[k];
      if (!want) { assert.equal(row.none, true, `${what} ${m.ticker}: skipped as the page skips it`); continue; }
      ran++;
      assert.deepEqual([row.ticker, row.grid, row.kept], [m.ticker, true, want.length], `${what} ${m.ticker}`);
      assert.deepEqual(row.combos.map((x: any) => [x.label, x.best, x.score]), want.slice(0, 50).map(cut), `${what} ${m.ticker}: the page's own grid`);
      for (const [x, cmb] of row.combos.map((x: any, i: number) => [x, want[i]] as const)) {
        const sideWant = (sideName: string, sum: any, score: number, n: number, when: { date: string }[]) => ({
          side: sideName, signals: n, score: p6(score),
          ...(n ? { hit: { "1M": p6(sum.hitRate["1M"]), "3M": p6(sum.hitRate["3M"]), "6M": p6(sum.hitRate["6M"]) }, avg3M: p6(sum.avgReturn["3M"]), pf3M: p6(sum.profitFactor["3M"]), last: when.map((d) => d.date).sort().at(-1) } : {}),
        });
        assert.deepEqual(plain(x.sides), plain([sideWant("long", cmb.bullSummary, cmb.bullScore, cmb.bullSignals, cmb.bullDates ?? []), sideWant("short", cmb.bearSummary, cmb.bearScore, cmb.bearSignals, cmb.bearDates ?? [])]), `${what} ${m.ticker} ${x.label}: its grid table's sides`);
      }
    }
    assert.ok(ran >= 1, `${what}: a name ran`);
    if (what === "hourly") assert.deepEqual([out.rows[0].bars, out.rows[1].none], [2100, true], "hourly: every hourly bar; under 700 skipped");
    if (what === "daily, standard") assert.ok(new Set(out.rows[0].combos.map((x: any) => x.config.signalType)).size >= 3, "a standard grid ranks several signal types together");
  }
  // One signal type runs Optimize as before; grid_size alone is refused there.
  assert.equal(o.kindOf!(o.settings.parse({}) as never), undefined);
  assert.equal(o.refuse!(o.settings.parse({ grid_size: "deep" }) as never), "grid_size is read by the Grid Search alone (signal: grid)");
  assert.equal(o.refuse!(o.settings.parse({ signal: "grid", grid_size: "deep" }) as never), undefined);
});

// ── TVA and Dual MA on another price series (B5): the page's Input Series on HL/2, OHLC/4, Heikin-Ashi or the log ──
import { PRICE_SERIES, priceSeriesInput } from "@/lib/optimizerInputDefaults";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { priceVariantOf } from "@/lib/priceVariant";

test("TVA and Dual MA on another price series: the oscillator, the averages and the trades on that series, each counted again", async () => {
  // SKEW: AAA's closes with highs that aren't a fixed share above the close, so every series differs from the close.
  const close = series.AAA.slice(), high = close.map((v, k) => v * (1.01 + 0.03 * Math.abs(Math.sin(k / 7)))), low = close.map((v) => v * 0.99);
  offList.SKEW = { close, high };
  try {
    // Each series as the page's picker means it (lib/priceVariant), from the bars the site answers.
    const SERIES: Record<string, number[]> = {
      close, hl2: close.map((_, k) => (high[k] + low[k]) / 2), ohlc4: close.map((c, k) => (c + high[k] + low[k] + c) / 4), log: close.map((c) => Math.log(c)),
    };
    SERIES.heikin = SERIES.ohlc4;
    const vol = close.map((v, k) => Math.round(1e6 * (1 + 0.6 * Math.sin(k / 9) + 0.3 * Math.sin(v))));
    const tenY = createDateRangeFromPreset("10y").start as string, from = axis.findIndex((d) => d >= tenY), dates = axis.slice(from);
    const skew = [{ ticker: "SKEW", name: "SKEW" }], names: Subject = { kind: "names" };
    const flips = (c: number[], v: number[], length: number, smo: number, mult: number) => {
      const os = doorTva(c, v, length, smo, mult).os as number[], long: number[] = [], short: number[] = [];
      for (let x = Math.max(length, smo) + 1; x < os.length; x++) {
        if (!Number.isFinite(os[x - 1]) || !Number.isFinite(os[x])) continue;
        if (os[x - 1] <= 0 && os[x] > 0) long.push(x); else if (os[x - 1] >= 0 && os[x] < 0) short.push(x);
      }
      return { os, long, short };
    };
    const kinds = ["hl2", "ohlc4", "heikin", "log"] as const;

    // ── TVA's Optimize: each kept regime configuration's signals on each side, and the oscillator now.
    const op = OPT.find((x) => x.key === "tva")!;
    const tvaOpt = async (price_series: string) => {
      const spec = JSON.parse(JSON.stringify(op.spec({ frequency: "daily", period: "10y", target_return_pct: 5 }, op.settings.parse({ threshold_cross: false, price_series }) as never, names)));
      return { spec, row: (await (RESEARCH[op.kind] as (x: any) => Promise<any>)({ ...spec, list: skew, datePreset: "10y", top: 6 })).rows[0] as any };
    };
    let configs = 0;
    const optRows: Record<string, any> = {};
    for (const ps of ["close", ...kinds]) {
      const { spec, row } = await tvaOpt(ps), x = SERIES[ps].slice(from), v = vol.slice(from);
      assert.equal(spec.priceSeries, ps === "close" ? undefined : ps, `tva ${ps}: the spec`);
      assert.ok(!row.none && row.configs.length >= 3, `tva ${ps}: ${row.why ?? row.configs?.length}`);
      assert.deepEqual([row.bars, row.from, row.to], [x.length, dates[0], dates.at(-1)], `tva ${ps}: the bars`);
      for (const cfg of row.configs) {
        const f = flips(x, v, cfg.config.length, cfg.config.smo, cfg.config.mult);
        for (const side of cfg.sides) assert.equal(side.signals, (side.side === "long" ? f.long : f.short).length, `tva ${ps}: ${cfg.label} ${side.side}`);
        if (cfg.label === row.now.config) assert.ok(Math.abs(row.now.os - +f.os.at(-1)!.toPrecision(6)) <= 1e-6 * Math.max(1, Math.abs(row.now.os)), `tva ${ps}: the oscillator now`);
        configs++;
      }
      optRows[ps] = row;
    }
    assert.notDeepEqual(optRows.hl2.configs.map((c: any) => c.sides.map((s: any) => s.signals)), optRows.close.configs.map((c: any) => c.sides.map((s: any) => s.signals)), "hl2 is not the close");
    assert.notDeepEqual(optRows.log.configs.map((c: any) => c.sides.map((s: any) => s.signals)), optRows.close.configs.map((c: any) => c.sides.map((s: any) => s.signals)), "log is not the close");
    assert.deepEqual(optRows.heikin.configs, optRows.ohlc4.configs, "Heikin-Ashi's close is OHLC/4");

    // ── TVA's Evaluate: one configuration's record, what followed read on the series too.
    const e = EVALUATE.find((x) => x.key === "tva")!, sc = SCREENS.find((x) => x.key === "tva")!;
    let counted = 0;
    for (const ps of ["hl2", "log"]) for (const [ask, settings] of [[{}, {}], [{ side: "short", targetPct: 3 }, { length: 10, smoothing: 3, multiplier: 7 }]] as [Record<string, any>, Record<string, any>][]) {
      const s = sc.settings.parse({ ...settings, price_series: ps }) as Record<string, any>;
      const c = { frequency: e.defaults.frequency, period: "10y", side: e.defaults.side, targetPct: e.defaults.targetPct, minHold: e.defaults.minHold, ...ask };
      const data = await RESEARCH[e.kind]({ list: skew, datePreset: c.period, settings: e.settings(c as never, s) }) as { rows: any[] };
      const x = SERIES[ps].slice(from), f = flips(x, vol.slice(from), s.length, s.smoothing, s.multiplier);
      holdRecord(data.rows[0], recountRecord(x, dates, c.side === "long" ? f.long : f.short, c.side, c.targetPct, c.minHold), `tva evaluate ${ps} ${JSON.stringify([ask, settings])}`);
      counted += data.rows[0].signals;
    }
    assert.ok(counted >= 20, `${counted} signals counted again`);

    // ── TVA's Screen: the spec is the page's own (its variant), and SKEW fires when the configuration last flipped within the window.
    for (const ps of kinds) {
      const { spec, hits } = await screenHits("tva", { period: "10y", firingBars: 80 }, { price_series: ps }, skew);
      assert.equal(spec.settings.variant, ps, `tva screen ${ps}: the page's variant`);
      const f = flips(SERIES[ps].slice(from), vol.slice(from), 20, 5, 5), at = Math.max(f.long.at(-1) ?? -1, f.short.at(-1) ?? -1);
      const fires = at >= 0 && dates.length - 1 - at <= 80;
      assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}|${h.direction}`), fires ? [`SKEW|${dates[at]}|${f.long.at(-1) === at ? 1 : -1}`] : [], `tva screen ${ps}`);
    }
    assert.equal((await screenHits("tva", {}, {}, skew)).spec.settings.variant, null, "the close: no variant, as before");

    // ── Dual MA's Optimize and Evaluate: the averages and the trades on the series (the page has no date range).
    const dop = OPT.find((x) => x.key === "dualma")!, de = EVALUATE.find((x) => x.key === "dualma")!, dsc = SCREENS.find((x) => x.key === "dualma")!;
    const bpy = barsPerYearFor("daily" as never), six = (v: number) => +v.toPrecision(6);
    const statsOf = (r: ReturnType<typeof runBacktest>) => Object.fromEntries(Object.entries(r.stats).map(([k, v]) => [k, v === Infinity ? "inf" : Number.isFinite(v) ? six(v as number) : null]));
    const dualBest: Record<string, unknown> = {};
    for (const ps of ["close", ...kinds]) {
      const spec = JSON.parse(JSON.stringify(dop.spec({ frequency: "daily" }, dop.settings.parse({ price_series: ps }) as never, names)));
      const row = (await (RESEARCH[dop.kind] as (x: any) => Promise<any>)({ ...spec, list: skew, top: 3 })).rows[0] as any, x = SERIES[ps];
      assert.ok(!row.none && row.configs.length === 3, `dual ma ${ps}: ${row.configs?.length}`);
      assert.deepEqual([row.bars, row.from, row.to], [x.length, axis[0], axis.at(-1)], `dual ma ${ps}: the bars`);
      for (const c of row.configs) { assert.deepEqual(c.stats, statsOf(runBacktest(x, c.config, bpy, null)), `dual ma ${ps}: ${c.label}`); configs++; }
      const best = runBacktest(x, row.configs[0].config, bpy, null), pos = best.position[x.length - 1], last = best.trades.at(-1);
      assert.deepEqual(row.now, { config: row.configs[0].label, position: pos === 1 ? "long" : pos === -1 ? "short" : null, lastEntry: last ? { side: last.side, date: axis[last.entryIdx], barsAgo: x.length - 1 - last.entryIdx } : null }, `dual ma ${ps}: now`);
      dualBest[ps] = row.configs.map((c: any) => c.stats);
    }
    assert.notDeepEqual(dualBest.hl2, dualBest.close, "dual ma: hl2 is not the close");
    assert.notDeepEqual(dualBest.log, dualBest.close, "dual ma: log is not the close");
    let trades = 0;
    for (const ps of ["ohlc4", "log"]) for (const settings of [{}, { bias_type: "SMA", bias_length: 100, trigger_type: "EMA", trigger_length: 10, allow_short: false }]) {
      const s = dsc.settings.parse({ ...settings, price_series: ps }) as Record<string, any>, x = SERIES[ps];
      const row = ((await RESEARCH[de.kind]({ list: skew, datePreset: "", settings: de.settings({ frequency: "daily" } as never, s) })) as { rows: any[] }).rows[0];
      const params = { biasMAType: s.bias_type, biasLen: s.bias_length, triggerMAType: s.trigger_type, triggerLen: s.trigger_length, slopeMethod: s.slope, slopeLookback: s.slope_lookback, slopeMinPct: s.slope_min_pct / 100, allowShort: s.allow_short };
      const want = runBacktest(x, params, bpy, null), what = `dual ma evaluate ${ps} ${JSON.stringify(settings)}`;
      assert.deepEqual([row.bars, row.trades.length], [x.length, want.trades.length], `${what}: the bars and the trades`);
      for (const [k, t] of row.trades.entries()) {
        const w = want.trades[k];
        assert.deepEqual([t.side, t.entry, t.exit], [w.side, axis[w.entryIdx], axis[w.exitIdx]], `${what}: trade ${t.n}`);
        near(t.entryPrice, x[w.entryIdx], `${what}: trade ${t.n} enters on the series`); near(t.exitPrice, x[w.exitIdx], `${what}: trade ${t.n} exits on the series`);
      }
      trades += row.trades.length;
    }
    assert.ok(configs >= 30 && trades >= 20, `${configs} configurations and ${trades} trades held to the series`);

    // ── Dual MA's Screen: the page's own Input Series state, and SKEW fires on its last entry on the series.
    for (const ps of kinds) {
      const { spec, hits } = await screenHits("dualma", { firingBars: 200 }, { price_series: ps }, skew);
      assert.deepEqual(spec.settings.inputSelection, { kind: "ohlcv", series: ps }, `dual ma screen ${ps}: the page's Input Series`);
      const last = runBacktest(SERIES[ps], spec.params, bpy, null).trades.at(-1);
      const fires = last && SERIES[ps].length - 1 - last.entryIdx <= 200;
      assert.deepEqual(hits.map((h) => `${h.subject}|${h.date}`), fires ? [`SKEW|${axis[last!.entryIdx]}`] : [], `dual ma screen ${ps}`);
    }
  } finally {
    delete offList.SKEW;
  }

  // The list is the picker's price choices, each its own variant, in the shape the picker hands the page (its option's
  // value) and the page restores.
  const picker = fs.readFileSync("client/src/lib/inputSeriesSelector.tsx", "utf8");
  assert.ok(picker.includes(`const OHLCV_SERIES = [${PRICE_SERIES.map((x) => `"${x}"`).join(", ")}] as const;`) && picker.includes("onChange(JSON.parse(e.target.value));"));
  for (const ps of PRICE_SERIES) {
    if (ps !== "close") assert.ok(picker.includes(`value: { kind: "ohlcv", series: "${ps}" }`), `${ps}: the picker's option`);
    assert.equal(priceVariantOf(priceSeriesInput(ps)), ps === "close" ? null : ps);
    assert.deepEqual(parseInputSelection(priceSeriesInput(ps)), priceSeriesInput(ps), `${ps}: restored as saved`);
  }
});

// ── MA Slope's Shootout (B5): the deep dive once for each of the page's seven ways of measuring a slope ──
import { SHOOTOUT_COMBOS, runMethodologyShootout } from "@/lib/maSlopeSweep";

test("research-ma-slope-shootout: the page's Shootout for each name on the deep dive's own grid, each way's summary and best configurations", async () => {
  const page = fs.readFileSync("client/src/pages/MaSlope.tsx", "utf8");
  assert.match(page, /const results = await runMethodologyShootout\(\{\s+data,\s+\.\.\.deepDiveGrid\(settings, primaryH\),\s+onProgress:/, "the page's Shootout asks the deep dive's grid rule");
  const shoot = page.slice(page.indexOf("const runShootout = async"), page.indexOf("const openShootoutCombo ="));
  for (const gone of ["settings.ddTypes.length ?", "holdoutFrac:", "baseParams:"]) assert.ok(!shoot.includes(gone), gone);
  const runSh = RESEARCH["research-ma-slope-shootout"] as (spec: any) => Promise<any>, runS = RESEARCH["research-ma-slope"] as (spec: any) => Promise<any>;
  const list = [{ ticker: "AAA", name: "Alpha" }, { ticker: "GONE", name: "No prices" }];
  const grid = { ddTypes: ["EMA", "SMA", "HMA"], ddPeriods: [10, 20, 50, 100] };
  const spec = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({ list, freq: "daily", metric: "close", settings: slopeSettings({ ...grid, ...settings }), primaryH: 21, top: 3, ...over });
  const sx = (v: number) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
  const out = await runSh(spec());
  assert.deepEqual([out.asked, out.rows.map((r: any) => [r.ticker, !!r.none, r.why ?? null])], [2, [["AAA", false, null], ["GONE", true, "no price data"]]]);
  const a = out.rows[0];
  assert.deepEqual([a.shootout, a.ways.map((w: any) => w.key), a.ways.map((w: any) => w.overrides), a.horizon, a.bars, a.to], [true, SHOOTOUT_COMBOS.map((c) => c.key), SHOOTOUT_COMBOS.map((c) => c.overrides), "1M", axis.length, axis.at(-1)]);
  assert.equal(a.swept, 7 * 12, "every type and length, once for each way");

  // The page's own Shootout, asked directly on the page's loader: each way's summary and its best, number for number.
  const got = await loadSlopeSeriesFor("AAA", "daily", undefined, "close");
  assert.ok(got.ok);
  const direct = await runMethodologyShootout({ data: (got as any).data, ...deepDiveGrid(slopeSettings(grid) as any, 21) });
  let ranked = 0, called = 0;
  for (const [k, w] of a.ways.entries()) {
    const d = direct[k], what = `shootout ${w.key}`;
    assert.deepEqual([w.ranked, w.oosConfirmed, w.oosRejected, w.oosUncalled, w.medianHoEdge], [d.summary.ranked, d.summary.oosConfirmed, d.summary.oosRejected, d.summary.oosUncalled, sx(d.summary.medianHoEdge)], what);
    assert.deepEqual(w.configs.map((c: any) => [c.label, c.side, c.rankN, c.score, c.edge]), d.results.slice(0, 3).map((e) => [slopeLabel(e.params), e.side, e.rankN, sx(e.score), sx(e.edge)]), `${what}: its best`);
    // The summary by hand from the way's own configurations: ranked = enough turns, the holdout's verdicts, their median edge.
    const r = d.results.filter((e) => !e.insufficient), edges = r.map((e) => e.holdout?.hoEdge).filter((v): v is number => Number.isFinite(v)).sort((x, y) => x - y);
    const median = edges.length ? (edges.length % 2 ? edges[edges.length >> 1] : (edges[edges.length / 2 - 1] + edges[edges.length / 2]) / 2) : NaN;
    assert.deepEqual([w.ranked, w.oosConfirmed, w.oosRejected, w.oosUncalled, w.medianHoEdge], [r.length, r.filter((e) => e.holdout?.confirmed === true).length, r.filter((e) => e.holdout?.confirmed === false).length, r.filter((e) => e.holdout?.confirmed == null).length, sx(median)], `${what}: by hand`);
    ranked += w.ranked; called += w.oosConfirmed + w.oosRejected;
  }
  assert.ok(ranked > 20 && called > 10, `${ranked} ranked, ${called} called by the holdout`);
  // Each way is the deep dive with its measure, normalization and threshold mode: the worker's own deep dive, row for row.
  for (const k of [0, 2, 5, 6]) {
    const dd = (await runS({ ...spec({}, { det: { ...SDET, ...SHOOTOUT_COMBOS[k].overrides } }), list: list.slice(0, 1) })).rows[0];
    assert.deepEqual(a.ways[k].configs, dd.configs, `${SHOOTOUT_COMBOS[k].key}: the deep dive's own rows`);
    assert.equal(a.ways[k].ranked, dd.ranked);
  }
  assert.notDeepEqual(a.ways[0].configs.map((c: any) => [c.label, c.edge]), a.ways[6].configs.map((c: any) => [c.label, c.edge]), "the ways read different turns");

  // What was asked changes it: the deep dive's own settings (the holdout, a metric, weekly bars) go to every way.
  const whole = (await runSh({ ...spec({}, { holdoutPct: 0 }), list: list.slice(0, 1) })).rows[0];
  assert.ok(whole.ways.every((w: any) => w.oosConfirmed === 0 && w.oosRejected === 0 && w.oosUncalled === w.ranked && w.medianHoEdge === null && w.configs.every((c: any) => c.holdout === null)), "no holdout: nothing called");
  const onMetric = (await runSh({ ...spec({ metric: "P/FFO LTM" }), list: list.slice(0, 1) })).rows[0];
  assert.ok(onMetric.metric === "P/FFO LTM" && JSON.stringify(onMetric.ways) !== JSON.stringify(a.ways));
  const wk = (await runSh({ ...spec({ freq: "weekly", primaryH: 4 }), list: list.slice(0, 1) })).rows[0];
  assert.ok(wk.bars > 660 && wk.bars < 690 && wk.horizon === "1M" && wk.ways.length === 7);

  // The tool: `shootout` sends the same spec to this run, and the ways set what the deep dive's three settings would.
  const o = OPT.find((x) => x.key === "maslope")!;
  assert.equal(o.kindOf!(o.settings.parse({ shootout: true }) as never), "research-ma-slope-shootout");
  assert.equal(o.kindOf!(o.settings.parse({}) as never), undefined);
  const names1 = { kind: "names" } as never;
  assert.deepEqual(o.spec({ frequency: "daily" } as never, o.settings.parse({ shootout: true }) as never, names1), o.spec({ frequency: "daily" } as never, o.settings.parse({}) as never, names1));
  const asked = o.asked(o.settings.parse({ shootout: true, measure: "kalman" }) as never);
  assert.deepEqual(["measure" in asked, "normalization" in asked, "threshold_mode" in asked, asked.shootout, asked.threshold_k, asked.t_crit], [false, false, false, true, SDET.thresholdK, SDET.tCrit]);
  const kinds = new Set(SHOOTOUT_COMBOS.flatMap((c) => [c.overrides.measure, c.overrides.normalization, c.overrides.thresholdMode]));
  assert.ok(["diff", "regress", "kalman", "ma", "atr", "mad", "tstat"].every((x) => kinds.has(x as never)), "the ways cover the three settings' choices");
});

// ── Range's other modes (B5): the page's Pair, Pair Combo, Pool and Basket runs, moved into lib/rangeEngine ──
import * as RANGE_MODES from "@/lib/rangeEngine";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { getDates as rangeDates } from "@/lib/dataService";

test("the Range page's Pair, Pair Combo, Pool and Basket runs are the module's, held to the page's blocks as they stood", async () => {
  const page = fs.readFileSync("client/src/pages/RangeOptimizer.tsx", "utf8");
  const runs = page.slice(page.indexOf("const runPair = async"), page.indexOf("const handleRun = async"));
  for (const gone of ["getYahooPairsRatio(", "getBasketOhlc(", "computeIndicatorSeries(", "flattenFeatureMatrix(", "makeCache(", "minLift:", "CONCURRENCY", "rangePoolItem("]) assert.ok(!runs.includes(gone), gone);
  for (const call of ["await rangePairRun(pairTickerA, pairTickerB, searchSettings(), dates, {", "await rangePairComboItems(pairCombo.pairs, activeIndicators, dates, {", "rangePoolPayload(poolItems, searchSettings(), 252)",
    "await rangePoolItems(tickersToRun.map((t: any) => t.ticker), { inputSelection, freqMode, activeIndicators }, {", "await rangeBasketRun(buildBasketOhlc(basketTickers, baskets), searchSettings(), {",
    "await rangePoolItems([...basketTickers], { inputSelection, freqMode, activeIndicators }, {", "rangePoolPayload(poolItems, searchSettings(), rangeWarmup(freqMode))"]) assert.ok(runs.includes(call), call);
  assert.ok(page.includes("const searchSettings = (): RangeSearchSettings => ({ activeIndicators, horizonDays, bins, comboSize, minHits, minLiftPct, walkForwardEnabled, trainPct });"));
  // The restore reads another price series back.
  assert.ok(page.includes(`} else if (sel.kind === "ohlcv" && typeof sel.series === "string") {`) && page.includes(`setInputSelection({ kind: "ohlcv", series: sel.series });`));

  // The page's blocks as they stood (pages/RangeOptimizer.tsx before B5), their exits as the module's.
  const activeIndicators = defaultIndicators();
  const st = (over: Record<string, unknown> = {}) => ({ activeIndicators, horizonDays: 21, bins: 5, comboSize: 2, minHits: 30, minLiftPct: 1.5, walkForwardEnabled: false, trainPct: 70, ...over });
  const dates = await rangeDates();
  const oldPair = async (pairTickerA: string, pairTickerB: string, s: any) => {
    const ratio = await (getYahooPairsRatio as any)(pairTickerA, pairTickerB, dates);
    if (!ratio || ratio.indices.length < 252) throw new Error(`Insufficient pair-ratio history for ${pairTickerA}/${pairTickerB} (need ≥252 daily bars).`);
    const prices = ratio.prices.slice(), highs = prices.slice(), lows = prices.slice();
    const ratDates = ratio.indices.map((i: number) => dates[i] || "");
    const cache = RANGE_MODES.makeCache();
    const seriesList = s.activeIndicators.map((ind: any) => RANGE_MODES.computeIndicatorSeries(ind, prices, highs, lows, cache, ratDates));
    const flat = RANGE_MODES.flattenFeatureMatrix(seriesList, prices.length);
    return { mode: "single", features: s.activeIndicators, horizonDays: s.horizonDays, bins: s.bins, comboSize: s.comboSize, minHits: s.minHits, minLift: s.minLiftPct / 100, warmupBars: 252,
      walkForward: s.walkForwardEnabled ? { enabled: true, trainPct: s.trainPct / 100 } : undefined, single: { closes: prices, dates: ratDates, featureSeriesFlat: flat, featureSeriesLen: prices.length } };
  };
  const oldPairCombo = async (pairs: { a: string; b: string; label: string }[], s: any) => {
    const CONCURRENCY = 5, poolItems: any[] = [], WARMUP = 252;
    const processPair = async (pair: any) => {
      try {
        const ratio = await (getYahooPairsRatio as any)(pair.a, pair.b, dates);
        if (!ratio || ratio.indices.length < WARMUP) return;
        const prices = ratio.prices.slice(), highs = prices.slice(), lows = prices.slice();
        const ratDates = ratio.indices.map((i: number) => dates[i] || "");
        const cache = RANGE_MODES.makeCache();
        const seriesList = s.activeIndicators.map((ind: any) => RANGE_MODES.computeIndicatorSeries(ind, prices, highs, lows, cache, ratDates));
        const flat = RANGE_MODES.flattenFeatureMatrix(seriesList, prices.length);
        poolItems.push({ ticker: pair.label, closes: prices, dates: ratDates, featureSeriesFlat: flat, featureSeriesLen: prices.length });
      } catch { /* skip */ }
    };
    const queue = [...pairs];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (queue.length > 0) { const pair = queue.shift(); if (!pair) break; await processPair(pair); } }));
    return { mode: "pool", features: s.activeIndicators, horizonDays: s.horizonDays, bins: s.bins, comboSize: s.comboSize, minHits: s.minHits, minLift: s.minLiftPct / 100, warmupBars: WARMUP, pool: poolItems };
  };
  const oldPool = async (tickers: string[], inputSelection: any, freqMode: string, s: any) => {
    const CONCURRENCY = 5, WARMUP = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252, poolItems: any[] = [];
    const processTicker = async (ticker: string) => {
      try { const item = await RANGE_MODES.rangePoolItem(ticker, { inputSelection, freqMode, activeIndicators: s.activeIndicators }); if (item) poolItems.push(item); } catch { /* skip */ }
    };
    const tickerQueue = [...tickers];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (tickerQueue.length > 0) { const ticker = tickerQueue.shift(); if (!ticker) break; await processTicker(ticker); } }));
    return { mode: "pool", features: s.activeIndicators, horizonDays: s.horizonDays, bins: s.bins, comboSize: s.comboSize, minHits: s.minHits, minLift: s.minLiftPct / 100, warmupBars: WARMUP, pool: poolItems };
  };
  const oldBasket = async (combined: any, s: any) => {
    if (!combined || combined.closes.length < 252) throw new Error("Insufficient history for basket combined series (need ≥252 bars).");
    const cache = RANGE_MODES.makeCache();
    const seriesList = s.activeIndicators.map((ind: any) => RANGE_MODES.computeIndicatorSeries(ind, combined.closes, combined.highs, combined.lows, cache, combined.dates));
    const flat = RANGE_MODES.flattenFeatureMatrix(seriesList, combined.closes.length);
    return { mode: "single", features: s.activeIndicators, horizonDays: s.horizonDays, bins: s.bins, comboSize: s.comboSize, minHits: s.minHits, minLift: s.minLiftPct / 100, warmupBars: 252,
      walkForward: s.walkForwardEnabled ? { enabled: true, trainPct: s.trainPct / 100 } : undefined, single: { closes: combined.closes, dates: combined.priceDates, featureSeriesFlat: flat, featureSeriesLen: combined.closes.length } };
  };
  const err = async (f: () => Promise<unknown>) => { try { await f(); return null; } catch (e: any) { return String(e?.message ?? e); } };
  const byTicker = (p: any) => ({ ...p, pool: [...p.pool].sort((x: any, y: any) => (x.ticker < y.ticker ? -1 : 1)) });
  let compared = 0;
  for (const s of [st(), st({ walkForwardEnabled: true, trainPct: 60 }), st({ comboSize: 3, bins: 3, horizonDays: 63, minHits: 100, minLiftPct: 0.5 })]) {
    // Pair: the same payload, and the same message for a pair without a year of days.
    for (const [a, b] of [["AAA", "BBB"], ["T1", "SOLO"], ["BBB", "AAA"], ["AAA", "NEW"], ["AAA", "GONE"]]) {
      const was = await err(() => oldPair(a, b, s)), now = await err(() => RANGE_MODES.rangePairRun(a, b, s, dates));
      assert.equal(now, was, `${a}/${b}`);
      if (!was) { assert.deepEqual((await RANGE_MODES.rangePairRun(a, b, s, dates)).payload, await oldPair(a, b, s), `${a}/${b}`); compared++; }
    }
    // Pair Combo: the same datasets (the page's arrived in any order; the module's keep the order asked).
    const pairs = [["AAA", "BBB"], ["T1", "SOLO"], ["AAA", "NEW"], ["SOLO", "BBB"]].map(([a, b]) => ({ a, b, label: `${a}/${b}` }));
    const items = await RANGE_MODES.rangePairComboItems(pairs, activeIndicators, dates);
    assert.deepEqual(items.map((x) => x.ticker), ["AAA/BBB", "T1/SOLO", "SOLO/BBB"], "a pair under 252 days left out, the rest in the order asked");
    assert.deepEqual(byTicker(RANGE_MODES.rangePoolPayload(items, s, 252)), byTicker(await oldPairCombo(pairs, s)));
    // Pool (and Basket stock by stock): each bar size, the close and a metric.
    for (const [freqMode, input] of [["daily", DEFAULT_INPUT_SELECTION], ["weekly", DEFAULT_INPUT_SELECTION], ["monthly", { kind: "ohlcv", series: "hl2" }], ["daily", { kind: "workbook", metric: "P/FFO LTM" }]] as [string, any][]) {
      const names = ["AAA", "BBB", "NEW", "GONE", "T1", "SOLO"];
      const got = await RANGE_MODES.rangePoolItems(names, { inputSelection: input, freqMode, activeIndicators });
      assert.deepEqual(byTicker(RANGE_MODES.rangePoolPayload(got, s, rangeWarmup(freqMode))), byTicker(await oldPool(names, input, freqMode, s)), `${freqMode} ${JSON.stringify(input)}`);
      assert.deepEqual(got.map((x) => x.ticker), names.filter((t) => got.some((x) => x.ticker === t)), "the order asked");
      compared++;
    }
    // Basket combined: the page handed getBasketOhlc the ticker list, which the site reads as no names.
    const members = ["AAA", "BBB", "T1"], basket = buildBasketOhlc(members, [{ name: "a list", tickers: ["X"] }]);
    assert.equal(await err(async () => oldBasket(await (getBasketOhlc as any)(members, [{ name: "a list" }]), s)), "Insufficient history for basket combined series (need ≥252 bars).", "the page's combined basket had no bars");
    assert.deepEqual(basket, { name: "AAA+BBB+T1", tickers: members }, "a list of baskets gives no weighting");
    assert.deepEqual((await RANGE_MODES.rangeBasketRun(basket, s)).payload, await oldBasket(await getBasketOhlc(basket), s), "the block itself, on the basket built");
    assert.equal(await err(() => RANGE_MODES.rangeBasketRun({ name: "none", tickers: [] }, s)), "Insufficient history for basket combined series (need ≥252 bars).");
    compared += 2;
  }
  assert.ok(compared >= 24, `${compared} compared`);
});

test("research-range's other modes: pools, pairs, the basket, and a metric or another price series, each the page's run", async () => {
  const runR = RESEARCH["research-range"] as (spec: any) => Promise<any>;
  const activeIndicators = defaultIndicators();
  const names = (...ts: string[]) => ts.map((ticker) => ({ ticker, name: ticker }));
  const pairsOf = (...ps: string[]) => ps.map((p) => ({ ticker: p, name: p, pairA: p.split("/")[0], pairB: p.split("/")[1] }));
  const key = (b: any) => (b.parts as any[]).map((x) => x.display ?? x).join(" + ");
  const six6 = (v: number) => +v.toPrecision(6);
  const same = (row: any, r: any, what: string) => {
    assert.deepEqual([row.swept, row.baselineN, row.baselineMean, row.longsFound, row.shortsFound], [r.totalBuckets, r.baselineN, six6(r.baselineMean), r.longs.length, r.shorts.length], what);
    assert.deepEqual(row.longs.map((b: any) => [key(b), b.hits, b.lift]), r.longs.slice(0, row.longs.length).map((b: any) => [key(b), b.hits, six6(b.lift)]), `${what}: longs`);
    assert.deepEqual(row.shorts.map((b: any) => [key(b), b.hits, b.lift]), r.shorts.slice(0, row.shorts.length).map((b: any) => [key(b), b.hits, six6(b.lift)]), `${what}: shorts`);
  };
  const dates = await rangeDates();

  // A pool of names: one row, the names in it, each range with who sits in it now (the most a run answers, 50 a side:
  // few ranges have a name in them on the newest bar).
  const pool = await runR({ list: names("AAA", "BBB", "NEW", "T1", "SOLO"), settings: rangeSettings({ minHits: 100 }), pool: true, top: 50 });
  assert.deepEqual(pool.rows.map((r: any) => [r.ticker, !!r.none]), [["POOL", false], ["NEW", true]], "a name with too little history is left out, and listed");
  const p0 = pool.rows[0];
  const items = await RANGE_MODES.rangePoolItems(["AAA", "BBB", "NEW", "T1", "SOLO"], { inputSelection: DEFAULT_INPUT_SELECTION, freqMode: "daily", activeIndicators });
  const pr = runRangeSearch(RANGE_MODES.rangePoolPayload(items, rangeSettings({ minHits: 100, activeIndicators }) as any, 252));
  same(p0, pr, "pool");
  assert.deepEqual([p0.pool, p0.bars, p0.walkForward], [["AAA", "BBB", "T1", "SOLO"], items.reduce((n, x) => n + x.closes.length, 0), false]);
  const nowL = new Map(pr.longsByTicker), nowS = new Map(pr.shortsByTicker);
  assert.deepEqual([p0.longs.map((b: any) => b.namesNow), p0.shorts.map((b: any) => b.namesNow)], [p0.longs.map((_: any, i: number) => nowL.get(i) ?? []), p0.shorts.map((_: any, i: number) => nowS.get(i) ?? [])]);
  // The prices end today, so whether a narrow range has a name in it now changes with the date. Halves of one indicator
  // always have one: every name with a reading is above or below its own middle.
  const wideSet = { minHits: 1, bins: 2, comboSize: 1, minLiftPct: 0 };
  const wide = (await runR({ list: names("AAA", "BBB", "T1", "SOLO"), settings: rangeSettings(wideSet), pool: true, top: 50 })).rows[0];
  const wr = runRangeSearch(RANGE_MODES.rangePoolPayload(items, rangeSettings({ ...wideSet, activeIndicators }) as any, 252));
  assert.deepEqual([wide.longs.map((b: any) => b.namesNow), wide.shorts.map((b: any) => b.namesNow)],
    [wide.longs.map((_: any, i: number) => new Map(wr.longsByTicker).get(i) ?? []), wide.shorts.map((_: any, i: number) => new Map(wr.shortsByTicker).get(i) ?? [])]);
  assert.ok([...wide.longs, ...wide.shorts].some((b: any) => b.namesNow.length), "some range has a name in it now");
  assert.ok([...p0.longs, ...p0.shorts, ...wide.longs, ...wide.shorts].every((b: any) => b.namesNow.every((t: string) => p0.pool.includes(t)) && b.currentlyIn === b.namesNow.length > 0));
  assert.ok(p0.longs[0].parts[0].endsWith("(per-ticker)"), "a pool's buckets are each name's own");
  // Every eligible bar of every name, counted again: the returns 21 bars on, from the warm-up.
  let n = 0;
  for (const x of items) for (let t = 252; t + 21 < x.closes.length; t++) if (x.closes[t] > 0 && x.closes[t + 21] > 0) n++;
  assert.ok(Math.abs(p0.baselineN - n) <= items.length, `${p0.baselineN} against ${n}`);
  // The pool is what the nightly screen searches: the same bands, the same names in them now.
  const nightly = runRangeSearch({ mode: "pool", ...RANGE_PURE.rangeScreenSpec({ tickers: ["AAA", "BBB", "NEW", "T1", "SOLO"], inputSelection: DEFAULT_INPUT_SELECTION, freqMode: "daily", activeIndicators, metric: null, horizonDays: 21, bins: 5, comboSize: 2, minHits: 100, minLiftPct: 1.5 }).payload, warmupBars: 252, pool: items });
  assert.deepEqual(nightly.longsByTicker, pr.longsByTicker);

  // Pairs each, on their ratio: the page's Pair, walk-forward and all.
  const pairs = await runR({ list: pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), settings: rangeSettings({ walkForwardEnabled: true, trainPct: 60 }), top: 4 });
  assert.deepEqual(pairs.rows.map((r: any) => [r.ticker, !!r.none, r.why ?? null]), [["AAA/BBB", false, null], ["T1/SOLO", false, null], ["AAA/NEW", true, "Insufficient pair-ratio history for AAA/NEW (need ≥252 daily bars)."]]);
  for (const [k, [a, b]] of [["AAA", "BBB"], ["T1", "SOLO"]].entries()) {
    const run = await RANGE_MODES.rangePairRun(a, b, rangeSettings({ walkForwardEnabled: true, trainPct: 60, activeIndicators }) as any, dates);
    same(pairs.rows[k], runRangeSearch(run.payload), `${a}/${b}`);
    assert.ok(pairs.rows[k].walkForward && pairs.rows[k].oosBaselineN > 0 && pairs.rows[k].bars === run.dates.length);
    // The ratio itself: A's price over B's on each day both have.
    const ratio = await getYahooPairsRatio(a, b, dates);
    assert.deepEqual(run.payload.single.closes, ratio!.prices);
  }
  // Pairs pooled: the page's Pair Combo.
  const combo = await runR({ list: pairsOf("AAA/BBB", "T1/SOLO", "AAA/NEW"), settings: rangeSettings({ minHits: 100 }), pool: true, top: 4 });
  assert.deepEqual(combo.rows.map((r: any) => [r.ticker, !!r.none]), [["POOL", false], ["AAA/NEW", true]]);
  const comboItems = await RANGE_MODES.rangePairComboItems([{ a: "AAA", b: "BBB", label: "AAA/BBB" }, { a: "T1", b: "SOLO", label: "T1/SOLO" }, { a: "AAA", b: "NEW", label: "AAA/NEW" }], activeIndicators, dates);
  same(combo.rows[0], runRangeSearch(RANGE_MODES.rangePoolPayload(comboItems, rangeSettings({ minHits: 100, activeIndicators }) as any, 252)), "pair combo");
  assert.deepEqual(combo.rows[0].pool, ["AAA/BBB", "T1/SOLO"]);

  // The names as one basket: the page's Basket combined, on the site's equal-weighted index.
  const basket = { name: "AAA+BBB+T1", tickers: ["AAA", "BBB", "T1"] };
  const bk = await runR({ list: [{ ticker: "BASKET:AAA+BBB+T1", name: "BASKET:AAA+BBB+T1" }], settings: rangeSettings(), combinedBasket: basket, top: 4 });
  const bkRun = await RANGE_MODES.rangeBasketRun(basket, rangeSettings({ activeIndicators }) as any);
  same(bk.rows[0], runRangeSearch(bkRun.payload), "basket");
  assert.deepEqual(bkRun.payload.single.closes, basketIndex(basket.tickers), "the site's index of the three");

  // A metric or another price series, on a name and on a pool.
  for (const input of [{ kind: "workbook", metric: "P/FFO LTM" }, { kind: "ohlcv", series: "hl2" }, { kind: "ohlcv", series: "log" }]) {
    const one = (await runR({ list: names("AAA"), settings: rangeSettings(), inputSelection: input, top: 4 })).rows[0];
    const direct = await rangeSingleRun("AAA", { ...rangeSettings(), inputSelection: input, activeIndicators } as any);
    same(one, runRangeSearch(direct.payload), JSON.stringify(input));
    const onPool = (await runR({ list: names("AAA", "BBB"), settings: rangeSettings({ minHits: 100 }), inputSelection: input, pool: true, top: 4 })).rows[0];
    const pi = await RANGE_MODES.rangePoolItems(["AAA", "BBB"], { inputSelection: input, freqMode: "daily", activeIndicators });
    same(onPool, runRangeSearch(RANGE_MODES.rangePoolPayload(pi, rangeSettings({ minHits: 100, activeIndicators }) as any, 252)), `pool ${JSON.stringify(input)}`);
  }
  const close = (await runR({ list: names("AAA"), settings: rangeSettings(), top: 4 })).rows[0];
  // The site's highs and lows sit 1% either side of the close, so its HL2 is the close: the log series isn't.
  const logged = (await runR({ list: names("AAA"), settings: rangeSettings(), inputSelection: { kind: "ohlcv", series: "log" }, top: 4 })).rows[0];
  assert.notDeepEqual(logged.longs.map(key), close.longs.map(key), "the log series reads other readings");
});

// ── Range on other indicators (B5): the page's own Indicator objects, from its Add menu and editor ──
import { INDICATOR_KINDS as RANGE_KINDS_PURE, RANGE_INDICATOR_FIELDS, RANGE_INDICATOR_LIMITS, RANGE_MA_TYPES, rangeIndicatorsOf } from "@/lib/rangeDefaults";
import { INDICATOR_KINDS as RANGE_KINDS_ENGINE } from "@/lib/rangeEngine";

test("the Range page's Add menu and indicator editor are what the connector's `indicators` offers", () => {
  const page = fs.readFileSync("client/src/pages/RangeOptimizer.tsx", "utf8");
  assert.equal(RANGE_KINDS_ENGINE, RANGE_KINDS_PURE, "one list of kinds");
  assert.deepEqual(RANGE_KINDS_PURE.map((k) => k.kind), ["rsi", "roc", "stoch_k", "stoch_d", "stoch_kd", "ma_slope", "price_vs_ma", "ma_spread", "harsi_rsi", "harsi_ha_close", "harsi_stoch_k", "harsi_stoch_d", "harsi_stoch_kd"]);
  assert.deepEqual(Object.keys(RANGE_INDICATOR_FIELDS).sort(), RANGE_KINDS_PURE.map((k) => k.kind).sort());
  assert.deepEqual([...RANGE_MA_TYPES], [...ENGINE_MA_TYPES], "the averages the editor's MA Family menus offer");
  // The Add menu makes an indicator with createIndicator; the editor's Save labels it.
  for (const line of ["const ind = createIndicator(kind);", "label: getIndicatorLabel(updated),", "fmt: updated.fmt ?? getFmtType(updated.kind),", "for (const item of INDICATOR_KINDS) {",
    'const isSingleMa = kind === "ma_slope" || kind === "price_vs_ma";', 'const isSpread = kind === "ma_spread";', 'const isStoch = kind === "stoch_k" || kind === "stoch_d" || kind === "stoch_kd";',
    '{(kind === "rsi" || kind === "roc") && (', '{kind === "ma_slope" && (', 'onChange={(v) => setField("timeframe", v === "weekly" || v === "monthly" ? v : undefined)}']) assert.ok(page.includes(line), line);
  // Each number the editor takes, with its limits, as the page sets them.
  const FIELD: Record<string, string> = {
    "Period": "period", "K Period (length)": "period", "D Smoothing": "d_period", "MA Period": "period", "Slope Lookback (bars)": "slope_lookback", "Fast Period": "fast_period", "Slow Period": "slow_period",
    "Candle Length": "candle_length", "Open Smoothing": "candle_smoothing", "RSI Length": "rsi_length", "Stoch Length": "stoch_length", "Smoothing K": "smooth_k", "Smoothing D": "smooth_d", "Stoch Scaling %": "stoch_fit",
  };
  const seen = new Map<string, [number, number]>();
  for (const m of page.matchAll(/label="([^"]+)"\s+value=\{[^}]+\}\s+min=\{(\d+)\}\s+max=\{(\d+)\}/g)) if (FIELD[m[1]]) seen.set(FIELD[m[1]], [Number(m[2]), Number(m[3])]);
  assert.deepEqual(Object.fromEntries(seen), Object.fromEntries(Object.entries(RANGE_INDICATOR_LIMITS).map(([k, v]) => [k, [...v]])));
});

test("research-range on other indicators: the page's run on the indicators asked, each reading counted again", async () => {
  const runR = (await import("../server/alerts/research")).RESEARCH["research-range"] as (spec: any) => Promise<any>;
  const built = rangeIndicatorsOf([
    { kind: "roc", period: 7 }, { kind: "price_vs_ma", ma_type: "SMA", period: 30 }, { kind: "harsi_rsi", rsi_length: 10 }, { kind: "stoch_kd", period: 21, d_period: 5, timeframe: "weekly" },
  ] as never);
  assert.deepEqual(built.map((i) => i.label), ["ROC(7)", "Px vs SMA(30)", "HARSI rsi (rsi 10, stoch 14)", "Stoch %K−%D(21,5) [W]"]);
  const list = [{ ticker: "AAA", name: "AAA" }];
  const key = (b: any) => (b.parts as any[]).map((x) => x.display ?? x).join(" + ");
  const row = (await runR({ list, settings: rangeSettings(), activeIndicators: built, top: 50 })).rows[0];
  const plain = (await runR({ list, settings: rangeSettings(), top: 50 })).rows[0];
  // The page's own run on the same indicators, asked directly: the same ranges in the same order, number for number.
  const run = await rangeSingleRun("AAA", { ...rangeSettings(), inputSelection: DEFAULT_INPUT_SELECTION, activeIndicators: built } as any);
  const page = runRangeSearch(run.payload);
  assert.deepEqual([row.features, row.swept, row.longsFound, row.shortsFound, row.baselineN], [built.map((i) => i.label), page.totalBuckets, page.longs.length, page.shorts.length, page.baselineN]);
  assert.deepEqual([row.longs.map(key), row.shorts.map(key)], [page.longs.slice(0, 50).map(key), page.shorts.slice(0, 50).map(key)]);
  assert.deepEqual(row.longs.slice(0, 5).map((b: any) => [b.hits, b.lift]), page.longs.slice(0, 5).map((b) => [b.hits, +b.lift.toPrecision(6)]));
  assert.ok(row.longs.length > 5 && row.longs.every((b: any) => b.parts.every((p: string) => built.some((i) => p.startsWith(i.label)))), "every range is made of the indicators asked");
  assert.notDeepEqual(row.longs.map(key), plain.longs.map(key));
  assert.deepEqual(plain.features, ["RSI(14)", "ROC(20)", "Stoch %K(14,3)", "EMA(50) slope(5)", "Px vs SMA(200)", "SMA(50) / SMA(200) spread"], "the six it opens with when none are asked");

  // Each reading, counted again from the name's closes and dates.
  const { closes, dates, featureSeriesFlat: flat, featureSeriesLen: len } = run.payload.single as { closes: number[]; dates: string[]; featureSeriesFlat: Float64Array; featureSeriesLen: number };
  let roc = 0, pvm = 0;
  for (let t = 30; t < len; t++) {
    const want = closes[t] / closes[t - 7] - 1;
    assert.ok(Math.abs(flat[t] - want) < 1e-12, `ROC(7) at ${t}`); roc++;
    let s = 0; for (let k = t - 29; k <= t; k++) s += closes[k];
    assert.ok(Math.abs(flat[len + t] - (closes[t] / (s / 30) - 1)) < 1e-9, `Px vs SMA(30) at ${t}`); pvm++;
  }
  assert.ok(roc > 3000 && pvm > 3000);
  // HARSI's RSI line on its own settings: readings, and others on another RSI length.
  const harsi = Array.from(flat.subarray(2 * len, 3 * len)).filter(Number.isFinite);
  const harsi14 = await rangeSingleRun("AAA", { ...rangeSettings(), inputSelection: DEFAULT_INPUT_SELECTION, activeIndicators: rangeIndicatorsOf([{ kind: "roc" }, { kind: "harsi_rsi", rsi_length: 14 }] as never) } as any);
  const other = Array.from((harsi14.payload.single.featureSeriesFlat as Float64Array).subarray(len, 2 * len)).filter(Number.isFinite);
  assert.ok(harsi.length > len - 100 && other.length > len - 100 && harsi.at(-1) !== other.at(-1), "HARSI's RSI line reads its RSI length");
  // The weekly one: every bar of a week holds one reading (the last finished week's), and it moves week to week.
  const weekOf = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return Math.floor((t / 86_400_000 + 3) / 7); }; // Monday-start weeks
  const byWeek = new Map<number, Set<string>>();
  for (let t = 0; t < len; t++) {
    const v = flat[3 * len + t];
    if (!byWeek.has(weekOf(dates[t]))) byWeek.set(weekOf(dates[t]), new Set());
    byWeek.get(weekOf(dates[t]))!.add(Number.isFinite(v) ? v.toPrecision(12) : "none");
  }
  assert.ok([...byWeek.values()].every((s) => s.size === 1), "one reading a week");
  const weekly = [...byWeek.values()].map((s) => [...s][0]).filter((v) => v !== "none");
  assert.ok(weekly.length > 600 && new Set(weekly).size > 500, `${weekly.length} weeks with a reading`);

  // A pool reads them too.
  const pool = (await runR({ list: [{ ticker: "AAA", name: "AAA" }, { ticker: "BBB", name: "BBB" }], settings: rangeSettings(), pool: true, activeIndicators: built, top: 5 })).rows[0];
  assert.deepEqual([pool.ticker, pool.features], ["POOL", built.map((i) => i.label)]);
});
