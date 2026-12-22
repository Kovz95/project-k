// Daily Ranks, the pure parts (docs/daily-ranks-plan.md). Hermetic: made-up prices, no network.
//   npx tsx --tsconfig tsconfig.json --test scripts/daily-ranks.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { aggregate, assembleMatrix, buildPanel, extraPanelsFor, judgeSeriesKey, orderByScore, pairCount, scorePairChunk, scorePairsAtDates, type JudgeSeries } from "../client/src/lib/pairRank";
import { DAILY_METHODS, aloneRanks, averageDays, cashReading, cashSpecs, judgingOf, normalizeSetupSpec, poolGroups, rankGroup, readingOf, setupHash, type DailyMethod, type DailySetupSpec } from "../client/src/lib/dailyRank";
import { nearest } from "../client/src/lib/dailyRankRun";
import { DEFAULT_SIZES, movesTogether, planSizes, suggestSizes, type SizeName } from "../client/src/lib/dailySizing";
import { nextEveningRun } from "../server/dailyRanks/schedule";
import { groupKey, listsFor, sidesWith, type PlaceList } from "../client/src/lib/dailyPlaces";
import { CONSENSUS, DAILY, agreementOverTime, agreementWith, buildRun, headToHead, pctOf, ranksByModel, runHas, withDaily, type DailyDay } from "../client/src/lib/vsModels";
import { aloneRecord, expectedModel, expectedMove, nextReturn, pairRecord, type ScoredDay } from "../client/src/lib/dailyRankRecord";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (lib/engine/charts, one-indicator-library step 8): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

let seed = 9;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const N = 14, T = 900;
const dates = Array.from({ length: T }, (_, i) => new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10));
const names = Array.from({ length: N }, (_, i) => `N${String(i).padStart(2, "0")}`);
const prices = new Map(names.map((t, k) => { let p = Math.log(40 + k); return [t, dates.map((time) => ({ time, value: Math.exp((p += 0.0004 * (k - N / 2) / N + 0.012 * gauss())) }))] as const; }));
const FFO: JudgeSeries = { metric: "FFO FY1 (roll-adjusted)", mode: "ratio" }, PFFO: JudgeSeries = { metric: "P/FFO (FY1)", mode: "ratio" };
const est = new Map(names.map((t) => { let e = Math.log(3); return [t, dates.map((time) => ({ time, value: Math.exp((e += 0.002 * gauss())) }))] as const; }));
const mult = new Map(names.map((t) => [t, prices.get(t)!.map((p, i) => ({ time: p.time, value: p.value / est.get(t)![i].value }))] as const));

function panelsFor(list: string[]) {
  const panel = buildPanel(list, prices as any, true);
  const extra = extraPanelsFor(list, panel.dates, new Map([[judgeSeriesKey(FFO), { series: FFO, closes: est as any }], [judgeSeriesKey(PFFO), { series: PFFO, closes: mult as any }]]));
  return { panel, extra };
}
function listOn(m: DailyMethod, list: string[], end: number, smooth: number, upto = T) {
  const { panel, extra } = panelsFor(list);
  const cut = (xs: Float64Array[]) => xs.map((x) => x.map((v, i) => (i < upto ? v : NaN)));
  const series = cut(panel.series), panels = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, cut(v)]));
  const ends = Array.from({ length: smooth }, (_, i) => end - smooth + 1 + i);
  const val = scorePairsAtDates({ dates: panel.dates, series, panels, specs: m.specs, n: list.length, minBars: 252, freq: "daily", endIdxs: ends, keepParts: true });
  const alone = list.map((_, i) => cashReading(series[i], m.specs, end, 252, m.confMin, Object.fromEntries(Object.entries(panels).map(([k, v]) => [k, v[i]])))?.score ?? null);
  return rankGroup({ names: list, days: ends.map((_, k) => ({ s: val.s[k], conf: val.conf[k], parts: val.parts![k] })), specs: m.specs, confMin: m.confMin, tau: 0.1, alone, cashLine: true, vol: list.map(() => 0.2) });
}

// Your HARSI pullback has no Pair Rank judges (specs []): it reads each pair's own candles (lib/dailyHarsi.ts), and its
// tests are in scripts/harsi-setup.test.ts.
for (const m of DAILY_METHODS.filter((x) => x.specs.length)) {
  test(`${m.id}: one session's list is Pair Rank's own`, () => {
    const { panel, extra } = panelsFor(names);
    const r = scorePairChunk({ dates: panel.dates, series: panel.series, panels: extra, specs: m.specs, start: 0, end: pairCount(N), n: N, minBars: 252, freq: "daily", endIdx: T });
    const want = orderByScore(aggregate(assembleMatrix(N, [r]), "mean", 0.1, m.confMin), names).map((i) => names[i]);
    assert.deepEqual(listOn(m, names, T, 1).rows.map((x) => x.t), want);
  });
  test(`${m.id}: the order names are given in changes nothing`, () => {
    const a = listOn(m, names, T, 5), b = listOn(m, [...names].reverse(), T, 5);
    assert.deepEqual(b.rows.map((x) => [x.t, x.r, x.w, x.l, x.lo, x.hi, x.a]), a.rows.map((x) => [x.t, x.r, x.w, x.l, x.lo, x.hi, x.a]));
    assert.equal(b.cash, a.cash);
  });
  test(`${m.id}: a past day reads no later data`, () => {
    assert.deepEqual(listOn(m, names, 700, 5, 700), listOn(m, names, 700, 5));
  });
}

test("places run 1..N, pairs add up, and the judges' range holds the place", () => {
  const { rows, detail } = listOn(DAILY_METHODS[0], names, T, 5);
  assert.deepEqual(rows.map((r) => r.r), names.map((_, i) => i + 1));
  for (const r of rows) {
    assert.equal(r.w + r.l + r.c, N - 1);
    assert.ok(r.lo <= r.r && r.r <= r.hi);
    assert.equal(detail.names[r.t].by.length, detail.judges.length);
    assert.ok(detail.names[r.t].win.every(([, v]) => v > 0) && detail.names[r.t].lose.every(([, v]) => v < 0));
  }
  assert.equal(rows.reduce((a, r) => a + r.w - r.l, 0), 0);
});

test("with one judge, that judge's own place is the place", () => {
  for (const id of ["cheap", "revisions"]) for (const r of listOn(DAILY_METHODS.find((m) => m.id === id)!, names, T, 5).rows) assert.deepEqual([r.lo, r.hi], [r.r, r.r]);
});

test("averaging sessions: the middle of the days, and one day unchanged", () => {
  const d = (s: number[], conf: number[]) => ({ s, conf, parts: s });
  assert.deepEqual([...averageDays([d([0.5, -0.5], [1, 1])], 1).s], [0.5, -0.5]);
  const a = averageDays([d([0.4, 0.2], [1, 0]), d([0.2, 0.6], [1, 1])], 1);
  assert.ok(Math.abs(a.s[0] - 0.3) < 1e-6 && Math.abs(a.s[1] - 0.6) < 1e-6 && a.conf[1] === 0.5);
});

test("cash: rising names are read up, falling ones down, and cash sits between them", () => {
  const list = ["UP1", "UP2", "UP3", "DN1", "DN2"];
  const slope: Record<string, number> = { UP1: 0.002, UP2: 0.0015, UP3: 0.001, DN1: -0.001, DN2: -0.002 };
  const px = new Map(list.map((t) => [t, dates.map((time, i) => ({ time, value: 50 * Math.exp(slope[t] * i) }))]));
  const panel = buildPanel(list, px, true), m = DAILY_METHODS[0];
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs: m.specs, n: 5, minBars: 252, freq: "daily", endIdxs: [T], keepParts: true });
  const alone = list.map((_, i) => cashReading(panel.series[i], m.specs, T, 252, 0.5)!.score);
  assert.ok(alone.slice(0, 3).every((x) => x >= 50) && alone.slice(3).every((x) => x <= -50), String(alone));
  const r = rankGroup({ names: list, days: [{ s: val.s[0], conf: val.conf[0], parts: val.parts![0] }], specs: m.specs, confMin: 0.5, tau: 0.1, alone, cashLine: true, vol: list.map(() => null) });
  assert.deepEqual(r.rows.map((x) => x.t), list);
  assert.equal(r.cash, 4);
});

test("a judging that needs two stocks gives no absolute reading", () => {
  const cheap = DAILY_METHODS.find((m) => m.id === "cheap")!;
  assert.equal(cashSpecs(cheap.specs).length, 0);
  const r = listOn(cheap, names, T, 1);
  assert.equal(r.cash, null);
  assert.ok(r.rows.every((x) => x.a === null));
});

test("within groups: pooled by place in the group, then margin", () => {
  const row = (t: string, r: number, s: number) => ({ t, r, s, lo: r, hi: r, w: 0, l: 0, c: 0, a: null, v: null });
  const d = { judges: [], names: {} };
  const p = poolGroups([{ label: "A", rows: [row("a1", 1, 10), row("a2", 2, 0), row("a3", 3, -10)], detail: d }, { label: "B", rows: [row("b1", 1, 30), row("b2", 2, -30)], detail: d }]);
  assert.deepEqual(p.rows.map((x) => [x.t, x.r, x.gr, x.gn]), [["b1", 1, 1, 2], ["a1", 2, 1, 3], ["a2", 3, 2, 3], ["a3", 4, 3, 3], ["b2", 5, 2, 2]]);
});

test("readings and absolute places", () => {
  assert.deepEqual([50, 49, 20, 19, -19, -20, -49, -50].map(readingOf), ["up", "leanUp", "leanUp", "flat", "flat", "leanDown", "leanDown", "down"]);
  const row = (t: string, r: number, a: number | null) => ({ t, r, s: 0, lo: r, hi: r, w: 0, l: 0, c: 0, a, v: null });
  assert.deepEqual([...aloneRanks([row("x", 1, 10), row("y", 2, 40), row("z", 3, 40), row("q", 4, null), row("w", 5, -5)])], [["y", 1], ["z", 1], ["x", 3], ["w", 4]]);
});

test("setups: what starts a new stretch of history, and what doesn't", () => {
  const base: DailySetupSpec = { group: { kind: "filter", source: "workbook", filters: { subindustry: ["B", "A"], sector: ["X"] } }, groupLabel: "g", judging: judgingOf(DAILY_METHODS[0]), within: null, smooth: 5 };
  const h = setupHash(base);
  assert.equal(setupHash({ ...base, groupLabel: "renamed", group: { kind: "filter", source: "workbook", filters: { sector: ["X"], subindustry: ["A", "B"] } } }), h);
  for (const other of [{ ...base, smooth: 1 }, { ...base, within: "sector" as const }, { ...base, judging: judgingOf(DAILY_METHODS[1]) }, { ...base, group: { kind: "workbook" as const } }]) assert.notEqual(setupHash(other), h);
  // What the server stores and reads back keeps its hash.
  const back = normalizeSetupSpec(JSON.parse(JSON.stringify(base)));
  assert.ok("spec" in back && "spec" in normalizeSetupSpec(JSON.parse(JSON.stringify(back.spec))));
  const again = normalizeSetupSpec(JSON.parse(JSON.stringify((back as any).spec)));
  assert.equal(setupHash((again as any).spec), setupHash((back as any).spec));
  for (const bad of [null, {}, { group: { kind: "basket" }, judging: { id: "trend" } }, { group: { kind: "filter", filters: {} }, judging: { id: "trend" } }, { group: { kind: "workbook" }, judging: { id: "saved", specs: [] } }]) assert.ok("error" in normalizeSetupSpec(bad));
});

test("returns start at the close after the list", () => {
  const ln = Float64Array.from([1, 2, 4, 8, 16, 32].map(Math.log));
  assert.ok(Math.abs(nextReturn(ln, 1, 2)! - 3) < 1e-9); // list on bar 1, bought at bar 2 (4), sold at bar 4 (16)
  assert.equal(nextReturn(ln, 3, 2), null);
});

test("the record finds a planted signal and nothing in noise; the expected move follows it", () => {
  const days = (edge: number): ScoredDay[] => Array.from({ length: 120 }, (_, d) => { const s = Array.from({ length: 40 }, () => 100 * (2 * rnd() - 1)); const m = 0.03 * gauss(); return { date: dates[d], s, a: s, r: s.map((x) => 0.01 + m + (edge * x) / 100 + 0.05 * gauss()) }; });
  const hit = days(0.02), miss = days(0);
  assert.ok(pairRecord(hit, 1).ic.t! > 5 && pairRecord(hit, 1).fifths.v! > 0.02);
  assert.ok(Math.abs(pairRecord(miss, 1).ic.t!) < 2.6);
  assert.ok(aloneRecord(hit, 1).diff.t! > 5);
  const m = expectedModel(hit)!;
  assert.ok(m.per100 > 0.01 && m.per100 < 0.03 && expectedMove(m, 80) > expectedMove(m, -80));
  // Backwards or absent evidence gives every name the group's average.
  const back = expectedModel(days(-0.02))!;
  assert.equal(back.per100, 0);
  assert.equal(expectedMove(back, 90), back.avg);
  assert.equal(expectedModel(hit.slice(0, 10)), null);
});

test("the test sentence never claims more than its t", async () => {
  const { testSentence } = await import("../client/src/lib/dailyRanksClient");
  const stat = (v: number | null, t: number | null, n: number) => ({ v, t, n });
  const of = (names: number, ic: ReturnType<typeof stat>, fifths: ReturnType<typeof stat>) => testSentence({ names, months: 119, from: "2016-12-30", to: "2026-11-30", at: "", hash: "", h21: { pair: { ic, fifths } }, h63: {} } as any);
  assert.match(of(80, stat(0.02, 0.9, 119), stat(0.0024, 0.4, 119)).text, /^Unproven: over 119 month-ends since Dec 2016, the top fifth beat the bottom fifth by 0\.24% a month, which could easily be luck \(t = 0\.4;/);
  assert.match(of(80, stat(-0.02, -2.5, 119), stat(-0.004, -2, 119)).text, /^Unproven: .* lagged /);
  assert.equal(of(80, stat(0.05, 2.4, 119), stat(0.01, 2.2, 119)).proof, "some");
  // The order held up but the top fifth lagged, and the other way round: neither is proof.
  assert.equal(of(80, stat(0.05, 2.4, 119), stat(-0.003, -0.6, 119)).proof, "none");
  assert.match(of(80, stat(0.01, 0.7, 119), stat(0.01, 2.2, 119)).text, /^Unproven: .*\(t = 2\.2\), but the order as a whole didn't hold up \(t = 0\.7/);
  assert.match(of(386, stat(null, null, 0), stat(null, null, 0)).text, /too many pairs/);
  assert.match(of(6, stat(null, null, 0), stat(null, null, 0)).text, /too small/);
  assert.match(testSentence(null).text, /Not tested/);
});

test("the next run skips weekends and holidays", () => {
  const at = (iso: string) => nextEveningRun(new Date(iso), "23:05");
  assert.equal(at("2026-12-09T20:00:00Z"), "2026-12-09T23:05:00.000Z");
  assert.equal(at("2026-12-11T23:06:00Z"), "2026-12-14T23:05:00.000Z"); // Friday night → Monday
  assert.equal(at("2026-12-24T23:30:00Z"), "2026-12-28T23:05:00.000Z"); // Christmas is a Friday
});

// ── Sizes ───────────────────────────────────────────────────────────────────

const book = (n: number, f: (i: number) => Partial<SizeName> = () => ({})): SizeName[] => Array.from({ length: n }, (_, i) => ({ t: `N${String(i).padStart(2, "0")}`, s: 90 - (180 * i) / (n - 1), place: i + 1, of: n, a: 90 - (180 * i) / (n - 1), v: 0.2, held: null, now: null, capPct: null, ...f(i) }));
const total = (p: ReturnType<typeof planSizes>, side: 1 | -1) => p.lines.filter((l) => l.side === side).reduce((a, l) => a + l.size, 0);

test("sizes fill each side to its target and break no limit", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    let x = seed * 7919; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const names = book(40, () => ({ v: 0.1 + 0.5 * rnd(), a: Math.round(200 * rnd() - 100), capPct: rnd() < 0.3 ? 1 + 3 * rnd() : 50 }));
    const p = planSizes(names, { ...DEFAULT_SIZES, longPct: 45, shortPct: 30 });
    assert.ok(Math.abs(total(p, 1) - 45) < 1e-6 && Math.abs(total(p, -1) - 30) < 1e-6);
    for (const l of p.lines) assert.ok(l.size <= Math.min(5, l.capPct!) + 1e-9);
  }
});

test("a side that can't be filled says by how much", () => {
  const p = planSizes(book(6), DEFAULT_SIZES); // two or three names a side, 5% each
  assert.ok(p.longPct <= 15 + 1e-9 && p.short.some((x) => x.side === 1 && Math.abs(x.by + p.longPct - 50) < 1e-9));
});

test("a side with every name at its limit is named, because the ranking then decides nothing", () => {
  assert.deepEqual(planSizes(book(20), DEFAULT_SIZES).full, [1, -1]); // ten a side × 5% = 50%: all equal
  assert.deepEqual(planSizes(book(60), DEFAULT_SIZES).full, []);
});

test("the plan's worked example comes out as written", () => {
  const r = suggestSizes([
    { t: "A", side: 1, pct: 95, abs: "agrees", vol: 0.2 }, { t: "B", side: 1, pct: 70, abs: "disagrees", vol: 0.2 }, { t: "C", side: 1, pct: 40, abs: "agrees", vol: 0.3 },
    // Four names that only set the group's middle volatility to 22%.
    { t: "x", side: -1, pct: 0, vol: 0.22 }, { t: "y", side: -1, pct: 0, vol: 0.22 }, { t: "z", side: -1, pct: 0, vol: 0.4 }, { t: "w", side: -1, pct: 0, vol: 0.22 },
  ], { longPct: 10, shortPct: 0, maxPct: 5 });
  assert.deepEqual(r.rows.slice(0, 3).map((x) => x.size.toFixed(2)), ["5.00", "2.84", "2.16"]);
});

test("your side stays yours, and a name ranked against you gets less", () => {
  const p = planSizes(book(20, (i) => (i === 18 ? { held: 1, now: 4 } : i === 2 ? { held: 1, now: 4 } : {})), { ...DEFAULT_SIZES, maxPct: 20 });
  const bad = p.lines.find((l) => l.t === "N18")!, good = p.lines.find((l) => l.t === "N02")!;
  assert.equal(bad.side, 1); assert.equal(bad.abs, "disagrees"); assert.ok(bad.size < good.size / 5); assert.equal(bad.act, "trim");
});

test("names too close to call get no size unless you hold them", () => {
  const p = planSizes(book(21, (i) => (i === 10 ? { s: 3 } : i === 9 ? { s: 4, held: -1, now: 1 } : {})), DEFAULT_SIZES);
  assert.deepEqual(p.skipped, ["N10", "N11"]); assert.equal(p.lines.find((l) => l.t === "N09")!.side, -1);
});

test("a change inside the band is a hold", () => {
  const first = planSizes(book(30, () => ({ held: 1 })), DEFAULT_SIZES), size = new Map(first.lines.map((l) => [l.t, l.size]));
  const again = (off: number) => planSizes(book(30, (i) => ({ held: 1, now: size.get(`N${String(i).padStart(2, "0")}`)! + off })), DEFAULT_SIZES).lines;
  assert.ok(again(0.2).every((l) => l.act === "hold")); assert.ok(again(0.3).every((l) => l.act === "trim" || l.act === "close")); assert.ok(again(-0.3).every((l) => l.act === "add"));
});

test("sizing settings don't start a new history", () => {
  const a = normalizeSetupSpec({ group: { kind: "workbook" }, judging: { id: "trend" } }), b = normalizeSetupSpec({ group: { kind: "workbook" }, judging: { id: "trend" }, sizes: { longPct: 80, maxPct: 3, useVol: false, band: "x" } });
  assert.ok("spec" in a && "spec" in b && setupHash(a.spec) === setupHash(b.spec));
  assert.deepEqual((b as any).spec.sizes, { ...DEFAULT_SIZES, longPct: 80, maxPct: 3, useVol: false });
});

test("names that move together are grouped on their own side only", () => {
  const l = (t: string, side: 1 | -1, size = 2) => ({ t, side, size });
  const g = movesTogether([l("A", 1), l("B", 1, 3), l("C", 1), l("D", -1), l("E", 1, 0), l("F", -1)], { A: [["B", 0.9], ["D", 0.95], ["E", 0.9]], C: [["B", 0.82], ["A", 0.75]], D: [["F", 0.7]] });
  assert.deepEqual(g, [{ side: 1, names: ["B", "A", "C"], size: 7, lo: 0.82, hi: 0.9 }]);
});

test("closest companions are the correlations of daily moves", () => {
  let x = 5; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647 - 0.5;
  const T = 400, walk = (f: (k: number) => number) => { const o = new Float64Array(T); for (let k = 1; k < T; k++) o[k] = o[k - 1] + f(k); return o; };
  const m = Array.from({ length: T }, rnd), A = walk((k) => m[k]), B = walk((k) => m[k] + 0.2 * rnd()), C = walk(() => rnd());
  B[300] = NaN; // one missing close: its move arrives with the next one
  const r = nearest(["A", "B", "C"], { legs: ["A", "B", "C"], series: [A, B, C] }, Array.from({ length: T }, (_, i) => i));
  assert.equal(r.A.length, 1); assert.equal(r.A[0][0], "B"); assert.ok(r.A[0][1] > 0.95); assert.equal(r.C, undefined);
});

test("sizing only what you hold keeps each place from the whole list", () => {
  const names = book(40, (i) => (i % 4 === 0 ? { held: i < 20 ? 1 : -1, now: 2 } : {}));
  const all = planSizes(names, { ...DEFAULT_SIZES, maxPct: 30 }), mine = planSizes(names, { ...DEFAULT_SIZES, maxPct: 30, heldOnly: true });
  assert.equal(mine.lines.length, 10); assert.ok(Math.abs(total(mine, 1) - 50) < 1e-6 && Math.abs(total(mine, -1) - 50) < 1e-6);
  for (const l of mine.lines) assert.equal(l.conviction, all.lines.find((x) => x.t === l.t)!.conviction);
});

// ── On other pages: the Book's column and Weekly Ranks › Vs models ──────────

const placeList = (id: number, key: string, on: string[], more = 0): PlaceList => ({ id, name: `L${id}`, hash: "h", key, judging: "", tau: 0.1, date: "2026-12-09", lists: 1, n: on.length + more, names: Object.fromEntries([...on, ...Array.from({ length: more }, (_, i) => `X${i}`)].map((t, i) => [t, [i + 1, 0, null]])) });

test("a page reads its own group's list first, then the fullest, then the smallest", () => {
  const mine = ["A", "B", "C", "D"];
  const all = placeList(1, "workbook", mine, 90), book3 = placeList(2, "book:all", ["A", "B", "C"]), small = placeList(3, "basket:x", mine, 5), other = placeList(4, "", ["Z"]);
  const order = (want = 0, key = "book:all", min = 1) => listsFor([all, book3, small, other], mine, key, want, min).map((l) => l.id);
  assert.deepEqual(order(), [2, 3, 1]); // the Book's own list, though a name added today isn't on it yet
  assert.deepEqual(order(0, ""), [3, 1, 2]);
  assert.deepEqual(order(1), [1, 2, 3]); // the one you picked
  assert.deepEqual(order(4), [2, 3, 1]); // picked, but it holds none of these names
  assert.deepEqual(order(0, "book:all", 4), [3, 1]);
  assert.deepEqual(listsFor([all, placeList(5, "book:all", ["A"])], mine, "book:all").map((l) => l.id), [1, 5]); // a stale list of the same group doesn't win
  assert.deepEqual([groupKey({ kind: "workbook" }), groupKey({ kind: "book", side: "long" }), groupKey({ kind: "basket", id: "b" }), groupKey({ kind: "filter", source: "global", filters: {} })], ["workbook", "book:long", "basket:b", ""]);
});

test("the list sides with a position only past too close to call", () => {
  assert.deepEqual([[40, 1], [-40, 1], [40, -1], [-40, -1], [9, 1], [-9, 1]].map(([m, s]) => sidesWith(m, s as 1 | -1, 0.1)), ["with", "against", "against", "with", "close", "close"]);
});

test("a reading gets the newest list on or before its date, never a later one", () => {
  const order = ["A", "B", "C", "D", "E", "F"], places = (o: string[]) => Object.fromEntries(o.map((t, i) => [t, i + 1]));
  const day = (date: string, o: string[], kind: DailyDay["kind"] = "live"): DailyDay => ({ date, kind, n: o.length, places: places(o) });
  const cell = (v: number) => ({ v, text: "" });
  const models = ["strength", "pca", "signal"].map((k) => ({ k, cells: new Map(order.map((t, i) => [t, cell(6 - i)])), t: null, tNote: "", missing: 0 })) as any;
  const run = (date: string) => buildRun(order, models, date, "factset", "live", "t");
  const up = day("2026-12-04", order), down = day("2026-12-08", [...order].reverse(), "rebuilt");
  const runs = withDaily(["2026-11-30", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-16"].map(run), [down, up]);
  assert.deepEqual(runs.map((r) => r.daily?.date ?? null), [null, "2026-12-04", "2026-12-04", "2026-12-08", null]); // the last is eight days on: too old
  assert.equal(agreementWith(order, runs[1], DAILY).rho, 1); assert.equal(agreementWith(order, runs[3], DAILY).rho, -1);
  assert.equal(runHas(runs[0], DAILY), false); assert.equal(pctOf(runs[0], "A", DAILY), null);
  assert.equal(pctOf(runs[3], "A", CONSENSUS), pctOf(run("2026-12-08"), "A", CONSENSUS)); // the consensus doesn't move
  assert.equal(ranksByModel(order, runs[3]).get(DAILY)!.get("F"), 1); assert.equal(ranksByModel(order, runs[0]).has(DAILY), false);
  const ot = agreementOverTime([{ date: "2026-11-01", order }], runs, [CONSENSUS, DAILY]);
  assert.deepEqual(ot.series.get(DAILY), [null, 1, 1, -1, null]); assert.deepEqual(ot.series.get(CONSENSUS), [1, 1, 1, 1, 1]);
  const closes = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 11, 8 + i)).toISOString().slice(0, 10));
  const pb = { dates: closes, closes: new Map(order.map((t, k) => [t, new Map(closes.map((_, i) => [i, 100 * (1 + 0.002 * (k - 2.5)) ** i]))])) };
  const hh = headToHead([{ date: "2026-11-01", order }], runs[3], DAILY, 5, pb, { kind: "n", n: 2 })!;
  assert.ok(hh.model.spread! > 0 && hh.you.spread! < 0); assert.equal(hh.kind, "rebuilt"); // the list's own standing, not the run's
});
