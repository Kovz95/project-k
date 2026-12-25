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

// Thirteen years of weekdays up to today. The page's "10y" is 2,520 days back on the calendar (its presets count
// trading days and step calendar days), so it reads about 1,800 bars: the run reads what the page reads.
const axis: string[] = [];
for (const d = new Date(Date.now() - 13 * 365.25 * 86_400_000); d.getTime() <= Date.now(); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) axis.push(d.toISOString().slice(0, 10));
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
/** A walk with long swings, so averages cross both ways many times. */
const walk = (n = axis.length) => { let p = 100; return Array.from({ length: n }, (_, i) => (p *= 1 + Math.sin(i / 90) * 0.004 + (rnd() - 0.5) * 0.03)); };
const series: Record<string, number[]> = { AAA: walk(), BBB: walk(), NEW: walk(120) };
const asked: string[] = [];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
g.fetch = async (u: any) => {
  const url = new URL(String(u), `${BASE}/`);
  const p = url.pathname;
  asked.push(p);
  if (p === "/api/classification-overrides") return json({ overrides: {} });
  if (p === "/api/dates") return json(axis);
  if (p === "/api/data/status") return json({ lastDate: axis.at(-1) });
  if (p === "/api/tickers") return json(Object.keys(series).map((ticker) => ({ ticker, name: ticker, subsector: "Office" })));
  const t = /^\/api\/ticker\/([A-Z]+)$/.exec(p)?.[1];
  if (t && series[t]) {
    const c = series[t];
    return json({ dates: axis.slice(-c.length), metrics: { Close: c, Open: c, High: c.map((v) => v * 1.01), Low: c.map((v) => v * 0.99), Volume: c.map(() => 1e6) } });
  }
  return json({ error: "not stubbed" }, 404);
};

/** The settings the connector's ma_cross sends (server/mcp/siteTools.ts): the page's defaults with what was asked. */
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
  assert.ok(a.bars > 1750 && a.bars < 1850, `the page's "10y" (${a.bars} bars)`);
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
  assert.ok(wk.bars > 330 && wk.bars < 400, `weekly bars (${wk.bars})`);
  const hard = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor({ targetReturn: 0.5 }), datePreset: "10y", top: 9 })).rows[0];
  const easy = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor(), datePreset: "10y", top: 9 })).rows[0];
  const reached = (r: any) => r.configs.reduce((n: number, c: any) => n + c.sides.reduce((m: number, s: any) => m + (s.summary.hitRate["6M"] ?? 0), 0), 0);
  assert.ok(reached(hard) < reached(easy), "fewer signals reach 50% than 5%");
  const all = (await run({ list: [{ ticker: "AAA", name: "Alpha" }], settings: settingsFor(), datePreset: "all", top: 1 })).rows[0];
  assert.ok(all.bars > base.bars, "all = the whole history");
});
