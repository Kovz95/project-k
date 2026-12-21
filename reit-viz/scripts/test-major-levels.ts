// Major levels (client/src/lib/majorLevels.ts). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/test-major-levels.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { majorLevelsAt, majorSeries, majorWhy, type MajorBars } from "@/lib/majorLevels";
import { computeBasesMtf, baseTimeline, openBasesAt, mergeSameBase } from "@/lib/bases";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (lib/engine/charts, one-indicator-library step 8): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const days = (n: number) => { const o: string[] = []; for (let t = Date.parse("2015-01-01T00:00:00Z"); o.length < n; t += 864e5) if (new Date(t).getUTCDay() % 6) o.push(new Date(t).toISOString().slice(0, 10)); return o; };
/** Straight legs between prices, each day's bar 1 wide around its close. */
function path(points: number[], step = 1): MajorBars {
  const closes = [points[0]];
  for (const p of points.slice(1)) while (Math.abs(p - closes.at(-1)!) > 1e-9) { const c = closes.at(-1)!; closes.push(Math.abs(p - c) <= step ? p : c + Math.sign(p - c) * step); }
  return { times: days(closes.length), highs: closes.map((c) => c + 0.5), lows: closes.map((c) => c - 0.5), closes };
}
function walk(seed: number, n: number): MajorBars {
  const r = rng(seed), closes = [50], highs = [50.5], lows = [49.5];
  while (closes.length < n) { const o = closes.at(-1)!, c = o * Math.exp(0.018 * (r() + r() + r() - 1.5) * 1.6); closes.push(c); highs.push(Math.max(o, c) * (1 + 0.006 * r())); lows.push(Math.min(o, c) * (1 - 0.006 * r())); }
  return { times: days(n), highs, lows, closes };
}

test("two tops at one price and two bottoms at another are the levels either side", () => {
  // Tops at 120 twice, bottoms at 90 twice, after starting lower and before that higher.
  const b = path([160, 60, 120, 90, 120, 90, 105]);
  const q = majorLevelsAt(majorSeries(b))!;
  assert.ok(Math.abs(q.resistance!.price - 120.5) < 0.01, `resistance ${q.resistance!.price}`);
  assert.ok(Math.abs(q.support!.price - 89.5) < 0.01, `support ${q.support!.price}`);
  assert.equal(q.resistance!.turns.length, 2);
  assert.equal(q.support!.turns.length, 2);
  assert.ok(Math.abs(q.resistance!.distPct - (15.5 / 105) * 100) < 0.01);
  assert.ok(Math.abs(q.upDown! - 1) < 0.01, "15.5 up, 15.5 down");
  assert.match(majorWhy(q.resistance!), /^2 turns/);
});

test("one turn isn't a level unless it is the 1-year or record high or low", () => {
  const b = path([100, 200, 80, 140, 100, 160, 120], 2); // lone turns at 140, 100, 160; the 1-year high is 200
  const s = majorSeries(b), q = majorLevelsAt(s)!;
  assert.ok(q.levels.every((l) => l.turns.length >= 2 || l.sources.some((x) => x !== "turns")));
  assert.ok(Math.abs(q.resistance!.price - 200.5) < 0.01 && q.resistance!.sources.includes("recordHigh"), `goes past 160 to the record high: ${q.resistance!.price}`);
  const one = majorLevelsAt(majorSeries(b, { minTurns: 1 }))!;
  assert.ok(Math.abs(one.resistance!.price - 140.5) < 0.01, "asked for 1 turn, 140 counts");
});

test("at a new high there is nothing above; after a pullback the high is the level", () => {
  assert.equal(majorLevelsAt(majorSeries(path([100, 140, 120, 180])))!.resistance, null);
  const back = majorLevelsAt(majorSeries(path([100, 140, 120, 180, 174])))!;
  assert.ok(Math.abs(back.resistance!.price - 180.5) < 0.01);
  assert.match(majorWhy(back.resistance!, "2015"), /highest since 2015/);
  assert.equal(back.upDown! > 0, true);
});

test("turns older than the window drop out", () => {
  const b = path([160, 60, 120, 90, 120, 90, 105, ...Array.from({ length: 40 }, (_, i) => (i % 2 ? 106 : 104))]);
  assert.ok(majorLevelsAt(majorSeries(b))!.levels.some((l) => Math.abs(l.price - 120.5) < 0.01));
  assert.ok(!majorLevelsAt(majorSeries(b, { years: 0.1 }))!.levels.some((l) => l.sources.includes("turns")), "the 1-year high stays, as that");
});

test("nothing uses later bars: a past reading equals the reading on cut-off history", () => {
  const full = walk(5, 1600), s = majorSeries(full);
  let seen = 0;
  for (let m = 320; m < 1600; m += 37) {
    const cut = { times: full.times.slice(0, m + 1), highs: full.highs.slice(0, m + 1), lows: full.lows.slice(0, m + 1), closes: full.closes.slice(0, m + 1) };
    assert.deepEqual(majorLevelsAt(s, m), majorLevelsAt(majorSeries(cut)), `bar ${m}`);
    seen++;
  }
  assert.ok(seen > 30);
});

test("open bases read from one pass match a fresh run on cut-off history", () => {
  const b = walk(11, 1800), tfs = ["daily", "weekly", "monthly"] as const, line = baseTimeline(b.times, b.closes, [...tfs]);
  let open = 0;
  for (let m = 300; m < 1800; m += 11) {
    const a = openBasesAt(line, m).map((x) => [x.tf, x.startIdx, x.top, x.bottom]);
    const f = mergeSameBase(computeBasesMtf(b.times.slice(0, m + 1), b.closes.slice(0, m + 1), [...tfs], {}, "daily").filter((x) => x.status === "open")).map((x) => [x.tf, x.startIdx, x.top, x.bottom]);
    assert.deepEqual(a, f, `bar ${m}`);
    open += a.length;
  }
  assert.ok(open > 5, `${open} open-base readings compared`);
});

test("open bases read as of each bar through a run of bad closes: the rule for a series around zero is the bars up to it's", () => {
  // 30 zeros at bars 900–929: over 2% of the bars up to 1499, under 2% of all 1800. The rule read the whole series
  // until 2026-12-20, so those bars kept their bases although a run on the bars up to them had none.
  const b = walk(11, 1800), tfs = ["daily", "weekly", "monthly"] as const;
  for (let i = 900; i < 930; i++) b.closes[i] = 0;
  const line = baseTimeline(b.times, b.closes, [...tfs]);
  let open = 0, gated = 0;
  for (let m = 300; m < 1800; m += 7) {
    const a = openBasesAt(line, m).map((x) => [x.tf, x.startIdx, x.top, x.bottom]);
    const f = mergeSameBase(computeBasesMtf(b.times.slice(0, m + 1), b.closes.slice(0, m + 1), [...tfs], {}, "daily").filter((x) => x.status === "open")).map((x) => [x.tf, x.startIdx, x.top, x.bottom]);
    assert.deepEqual(a, f, `bar ${m}`);
    open += a.length;
    if (m >= 930 && m < 1499 && !a.some((x) => x[0] === "daily")) gated++;
  }
  assert.ok(open > 5 && gated > 50, `${open} open-base readings, ${gated} bars without a daily base`);
});

test("bars that are closes alone so far read a close-only series' ATR, until the first full candle", () => {
  // The first 500 bars are closes alone. The rule read the whole series until 2026-12-20, so those bars read the
  // candles' narrower ATR, which the bars up to them didn't have.
  const full = walk(5, 1200);
  for (let i = 0; i < 500; i++) { full.highs[i] = full.closes[i]; full.lows[i] = full.closes[i]; }
  const s = majorSeries(full);
  let differ = 0;
  for (const m of [120, 250, 380, 470, 499, 500, 501, 640, 900, 1199]) {
    const cut = { times: full.times.slice(0, m + 1), highs: full.highs.slice(0, m + 1), lows: full.lows.slice(0, m + 1), closes: full.closes.slice(0, m + 1) };
    const q = majorLevelsAt(s, m);
    assert.deepEqual(q, majorLevelsAt(majorSeries(cut)), `bar ${m}`);
    if (m < 500 && q && q.atr !== majorLevelsAt({ ...s, early: undefined }, m)?.atr) differ++;
  }
  assert.ok(differ >= 4, `${differ} early bars read the wider ATR`);
});

test("the edges of an open base count", () => {
  const r = rng(2), closes = Array.from({ length: 120 }, (_, i) => 60 + i * 0.35);
  for (let i = 0; i < 260; i++) closes.push(106 + 4 * Math.sin(i / 6) + (r() - 0.5));
  closes.push(106);
  const q = majorLevelsAt(majorSeries({ times: days(closes.length), highs: closes.map((c) => c + 0.6), lows: closes.map((c) => c - 0.6), closes }))!;
  assert.ok(q.levels.some((l) => l.sources.includes("baseTop") && Math.abs(l.price - 110) < 1.5));
  assert.ok(q.levels.some((l) => l.sources.includes("baseBottom") && l.price < 103 && l.price > 94));
});

test("hourly bars give the daily reading, and price scale doesn't matter", () => {
  const d = walk(8, 420), times: number[] = [], highs: number[] = [], lows: number[] = [], closes: number[] = [];
  d.times.forEach((t, i) => { for (let h = 0; h < 7; h++) { times.push(Date.parse(`${t}T14:30:00Z`) / 1000 + h * 3600); closes.push(d.closes[i]); highs.push(h === 3 ? d.highs[i] : d.closes[i]); lows.push(h === 4 ? d.lows[i] : d.closes[i]); } });
  const a = majorLevelsAt(majorSeries(d))!, b = majorLevelsAt(majorSeries({ times, highs, lows, closes }))!;
  assert.deepEqual(b.levels, a.levels);
  const big = majorLevelsAt(majorSeries({ times: d.times, highs: d.highs.map((x) => x * 37), lows: d.lows.map((x) => x * 37), closes: d.closes.map((x) => x * 37) }))!;
  assert.ok(Math.abs((big.resistance?.distPct ?? 0) - (a.resistance?.distPct ?? 0)) < 1e-6 && Math.abs((big.support?.distPct ?? 0) - (a.support?.distPct ?? 0)) < 1e-6);
});

test("too little history or a series around zero gives no reading", () => {
  assert.equal(majorLevelsAt(majorSeries({ times: days(5), highs: [1, 1, 1, 1, 1], lows: [1, 1, 1, 1, 1], closes: [1, 1, 1, 1, 1] })), null);
  const z = Array.from({ length: 300 }, (_, i) => Math.sin(i / 9));
  const q = majorLevelsAt(majorSeries({ times: days(300), highs: z, lows: z, closes: z }));
  assert.ok(q === null || q.levels.every((l) => l.price > 0));
});
