// Research runs (server/alerts/research.ts): a Research page's own engine run in the screens' worker, answering the
// page's rows. Here the run itself, on the real engine and the page's own code, against a small fake site.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/research-run.test.ts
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
const SUBSECTOR: Record<string, string> = { AAA: "Office", BBB: "Office", T1: "Twins", T2: "Twins", SOLO: "Alone", NEW: "New" };
const asked: string[] = [];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
g.fetch = async (u: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push(p);
  if (p === "/api/classification-overrides") return json({ overrides: {} });
  if (p === "/api/dates") return json(axis);
  if (p === "/api/data/status") return json({ lastDate: axis.at(-1) });
  if (p === "/api/tickers") return json(Object.keys(series).map((ticker) => ({ ticker, name: ticker, subsector: SUBSECTOR[ticker] })));
  const t = /^\/api\/ticker\/([A-Z0-9]+)$/.exec(p)?.[1];
  if (t && series[t]) {
    const c = series[t];
    return json({ dates: axis.slice(-c.length), metrics: { close: c, Close: c, Open: c, High: c.map((v) => v * 1.01), Low: c.map((v) => v * 0.99), Volume: c.map(() => 1e6) } });
  }
  return json({ error: "not stubbed" }, 404);
};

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
