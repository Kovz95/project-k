// The Book's long ÷ short charts (lib/bookRatios, docs/long-short-candidates-plan.md §3.1). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/book-ratios.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PASS, LEG_BARS, RATIO_MIN_BARS, SPARK_BARS, bothCall, callOf, cellsOf, legPanel, outOfLine, passes, ratioJudge, ratioPanel, scoreTile, shapeReads, sparkOf,
  tallies, tilePayload, wholeCells, wholePayload, wholeRank, wholeSizes, type RatioCell, type RatioLegInput, type WholeMember, type WholeRank,
  cellsUpFirst, findPayload, findRatio, findRows, rankFind, type FindRow,
} from "../client/src/lib/bookRatios";
import { findSparks, runFind, runLegRatio, runRatioGrid, runWholeBook } from "../client/src/lib/bookRatiosRun";
import { computeBasketIndex, type MemberSeries, type SeriesLike } from "../server/basketIndex";
import { BOOK_BASKET_DEFAULTS, bookLegSpec } from "../shared/bookBaskets";
import { candidateLegRho, computeBookCorr, focusPairRho, vsOtherLegSince } from "../client/src/lib/bookCorr";
import { engineOnNode } from "../server/engine";

// The judges' moving averages are the engine's (one indicator library): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

const DAY = 86_400_000;
const isoToDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
/** n business days from a Monday. */
function businessDays(n: number, from = "2023-01-02"): number[] {
  const out: number[] = [];
  for (let d = isoToDay(from); out.length < n; d++) {
    const dow = (((d + 4) % 7) + 7) % 7;
    if (dow !== 0 && dow !== 6) out.push(d);
  }
  return out;
}
/** Seeded noise, so a failure repeats. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function prices(n: number, drift: number, seed: number, vol = 0.008, start = 50): number[] {
  const r = rng(seed);
  const out: number[] = [];
  let x = Math.log(start);
  for (let i = 0; i < n; i++) { out.push(Math.exp(x)); x += drift + vol * (r() + r() + r() + r() - 2) * 1.2; }
  return out;
}
const N = 700;
const DAYS = businessDays(N);
const leg = (label: string, drift: number, seed: number): RatioLegInput => ({ label, days: DAYS, closes: prices(N, drift, seed) });
const TODAY = "2026-12-21";

test("the panel is the union of the names' days, in log closes, cut at the as-of day", () => {
  const a: RatioLegInput = { label: "A", days: [10, 11, 12, 14], closes: [1, 2, NaN, 4] };
  const b: RatioLegInput = { label: "B", days: [11, 13, 14], closes: [5, 0, 7] };
  const dup: RatioLegInput = { label: "A", days: [99], closes: [9] };
  const p = ratioPanel([a, b, dup]);
  assert.deepEqual(p.labels, ["A", "B"]);
  assert.equal(p.dates.length, 3, "day 12 (NaN) and day 13 (0) are no bars; day 99 came from a duplicate label");
  assert.ok(Math.abs(p.series[0][1] - Math.log(2)) < 1e-12);
  assert.ok(Number.isNaN(p.series[1][0]));
  const cut = ratioPanel([a, b], 11);
  assert.equal(cut.dates.length, 2);
});

test("a call is Pair Rank's decided: the neutral band and the confidence floor", () => {
  assert.equal(callOf(0.3, 0.9, 0.1, 0.5), "up");
  assert.equal(callOf(-0.3, 0.9, 0.1, 0.5), "down");
  assert.equal(callOf(0.05, 0.9, 0.1, 0.5), "unclear");
  assert.equal(callOf(0.9, 0.4, 0.1, 0.5), "unclear");
  assert.equal(callOf(NaN, NaN, 0.1, 0.5), "unclear");
  assert.equal(bothCall("up", "up"), "up");
  assert.equal(bothCall("up", "down"), "unclear");
  assert.equal(bothCall("down", "down"), "down");
});

test("a long beating a short is up, the mirror is down, and the scores are opposite", () => {
  const judge = ratioJudge("trend");
  const panel = ratioPanel([leg("WIN", 0.0015, 1), leg("FLAT", 0, 2)]);
  const up = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "daily", TODAY)!);
  const down = scoreTile(tilePayload(panel, ["FLAT"], ["WIN"], judge, "daily", TODAY)!);
  const [cu] = cellsOf(["WIN"], ["FLAT"], judge, "daily", up, null);
  const [cd] = cellsOf(["FLAT"], ["WIN"], judge, "daily", down, null);
  assert.equal(cu.call, "up", `s ${cu.s} conf ${cu.conf}`);
  assert.equal(cd.call, "down");
  assert.ok(Math.abs(cu.s + cd.s) < 1e-6, `${cu.s} vs ${cd.s}`);
  assert.ok(cu.why.length > 0, "the judge says why");
});

test("pair p of the tile is long ⌊p ÷ S⌋ over short p mod S", () => {
  const judge = ratioJudge("trend");
  // Longs: one rising, one falling. Shorts: flat, flat, rising faster than the first long.
  const legs = [leg("L1", 0.0015, 11), leg("L2", -0.0015, 12), leg("S1", 0, 13), leg("S2", 0, 14), leg("S3", 0.003, 15)];
  const panel = ratioPanel(legs);
  const L = ["L1", "L2"], S = ["S1", "S2", "S3"];
  const cells = cellsOf(L, S, judge, "daily", scoreTile(tilePayload(panel, L, S, judge, "daily", TODAY)!), null);
  const at = (l: string, s: string) => cells.find((c) => c.long === l && c.short === s)!;
  assert.deepEqual(cells.map((c) => `${c.long}/${c.short}`), ["L1/S1", "L1/S2", "L1/S3", "L2/S1", "L2/S2", "L2/S3"]);
  assert.equal(at("L1", "S1").call, "up");
  assert.equal(at("L1", "S2").call, "up");
  assert.equal(at("L1", "S3").call, "down");
  assert.equal(at("L2", "S1").call, "down");
  assert.equal(at("L2", "S3").call, "down");
  const t = tallies(cells, L, S);
  assert.deepEqual(t.rows.map((r) => r.up), [2, 0]);
  assert.deepEqual(t.cols.map((c) => c.up), [1, 1, 0]);
  assert.equal(t.all.n, 6);
});

test("too little shared history is unclear, however it moves", () => {
  const judge = ratioJudge("trend");
  const short = RATIO_MIN_BARS - 20;
  const late: RatioLegInput = { label: "NEW", days: DAYS.slice(N - short), closes: prices(short, 0.01, 3) };
  const panel = ratioPanel([late, leg("FLAT", 0, 4)]);
  const [c] = cellsOf(["NEW"], ["FLAT"], judge, "daily", scoreTile(tilePayload(panel, ["NEW"], ["FLAT"], judge, "daily", TODAY)!), null);
  assert.equal(c.call, "unclear");
  assert.equal(c.thin, true);
});

test("the pass share: 8 of 10 passes at 80%, 7 doesn't; 9 of 11 passes, 8 doesn't; unclear counts against", () => {
  const cells = (up: number, unclear: number, down: number): RatioCell[] =>
    [...Array(up).fill("up"), ...Array(unclear).fill("unclear"), ...Array(down).fill("down")].map((call, j) => ({ long: "A", short: `S${j}`, call, s: 0, conf: 0, why: "", bars: 0, thin: false }));
  const row = (c: RatioCell[]) => tallies(c, ["A"], c.map((x) => x.short)).rows[0];
  assert.equal(passes(row(cells(8, 1, 1)), DEFAULT_PASS), true);
  assert.equal(passes(row(cells(7, 3, 0)), DEFAULT_PASS), false);
  assert.equal(passes(row(cells(9, 2, 0)), DEFAULT_PASS), true);
  assert.equal(passes(row(cells(8, 3, 0)), DEFAULT_PASS), false);
  assert.equal(passes(row(cells(10, 0, 0)), 1), true);
  assert.equal(passes({ up: 0, down: 0, n: 0 }, DEFAULT_PASS), false, "nothing judged never passes");
});

test("daily and weekly: up only when both are up", () => {
  const judge = ratioJudge("trend");
  const panel = ratioPanel([leg("WIN", 0.0015, 5), leg("FLAT", 0, 6)]);
  const d = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "daily", TODAY)!);
  const w = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "weekly", TODAY)!);
  const [both] = cellsOf(["WIN"], ["FLAT"], judge, "both", d, w);
  assert.equal(both.daily, "up");
  assert.equal(both.weekly, "up");
  assert.equal(both.call, "up");
  const flipped = { ...w, s: w.s.map((x) => -x) as Float32Array };
  const [mixed] = cellsOf(["WIN"], ["FLAT"], judge, "both", d, flipped);
  assert.equal(mixed.weekly, "down");
  assert.equal(mixed.call, "unclear");
});

// ── The long leg ÷ the short leg: the Book's two baskets (docs/book-baskets-plan.md B2) ──

class Series implements SeriesLike {
  constructor(private m: Map<number, number>) {}
  get(i: number) { return this.m.get(i); }
  has(i: number) { return this.m.has(i); }
  get size() { return this.m.size; }
  keys() { return this.m.keys(); }
}
/** A member on the workbook's axis (DAYS), without a bar on the days in `shut` (its market's holidays). */
const memberOf = (ticker: string, closes: number[], shut: Set<number> = new Set()): MemberSeries =>
  ({ ticker, close: new Series(new Map(closes.map((c, i) => [i, c] as [number, number]).filter(([i]) => !shut.has(i)))) });
const AXIS = DAYS.map((d) => new Date(d * DAY).toISOString().slice(0, 10));
/** A leg's index as lib/bookLegs fetchLegIndex hands it on: the route's bars (POST /api/basket/ohlc), by day. */
function legIndexOf(positions: { t: string; w: number | null }[], members: MemberSeries[], weighting: "sizes" | "equal" = "sizes") {
  const spec = bookLegSpec(positions, { ...BOOK_BASKET_DEFAULTS, weighting });
  const { bars } = computeBasketIndex(spec, members, AXIS);
  return { days: bars.map((b) => DAYS[b.i]), closes: bars.map((b) => b.close) };
}
const PL1 = prices(N, 0.0015, 61), PL2 = prices(N, 0.001, 62), PS1 = prices(N, -0.0002, 63);
const SHUT = new Set([300, 301, 450]);
const longMembers = [memberOf("L1", PL1), memberOf("L2", PL2, SHUT)];
const shortMembers = [memberOf("S1", PS1)];

test("the leg chart is the long basket's index ÷ the short basket's, judged as Pair Rank judges that one pair", async () => {
  const L = legIndexOf([{ t: "L1", w: 3 }, { t: "L2", w: 1 }], longMembers);
  const S = legIndexOf([{ t: "S1", w: null }], shortMembers);
  assert.equal(L.days.length, N, "the index has a close on every day of the axis");
  const leg = (await runLegRatio({ long: L, short: S, judgeId: "trend", tf: "daily", today: TODAY }))!;
  assert.equal(leg.values.length, LEG_BARS);
  const t0 = N - LEG_BARS;
  leg.values.forEach((v, k) => {
    const want = (L.closes[t0 + k] / S.closes[t0 + k]) / (L.closes[t0] / S.closes[t0]);
    assert.ok(Math.abs(v - want) < 1e-9, `bar ${k}: ${v} vs ${want}`);
  });
  assert.equal(leg.dates[0], AXIS[t0]);
  // Its call is the cell call of "Book: longs ÷ Book: shorts" as one pair of the grid.
  const panel = ratioPanel([{ label: "BL", ...L }, { label: "BS", ...S }]);
  const judge = ratioJudge("trend");
  const tile = scoreTile(tilePayload(panel, ["BL"], ["BS"], judge, "daily", TODAY)!);
  const [cell] = cellsOf(["BL"], ["BS"], judge, "daily", tile, null);
  assert.deepEqual([leg.call, leg.s, leg.conf], [cell.call, cell.s, cell.conf]);
  assert.equal(leg.call, "up", "longs drifting up against a flat short");
  // Daily and weekly: up only when both are.
  const both = (await runLegRatio({ long: L, short: S, judgeId: "trend", tf: "both", today: TODAY }))!;
  assert.equal(both.call, bothCall(both.daily!, both.weekly!));
});

test("the leg's index holds a name's last close over its market's holiday (0% for it), at its size", () => {
  const L = legIndexOf([{ t: "L1", w: 3 }, { t: "L2", w: 1 }], longMembers);
  // Day 300: L2's market is shut, so it counts 0% at its quarter; L1 moves at three quarters.
  const r = L.closes[300] / L.closes[299] - 1;
  assert.ok(Math.abs(r - 0.75 * (PL1[300] / PL1[299] - 1)) < 1e-12, String(r));
  // Day 302: L2 is back, from its last close (day 299).
  const r2 = L.closes[302] / L.closes[301] - 1;
  assert.ok(Math.abs(r2 - (0.75 * (PL1[302] / PL1[301] - 1) + 0.25 * (PL2[302] / PL2[299] - 1))) < 1e-12, String(r2));
  // A blank size takes the side's average; equal ignores the sizes.
  const half = legIndexOf([{ t: "L1", w: 4 }, { t: "L2", w: null }], longMembers);
  const eq = legIndexOf([{ t: "L1", w: 3 }, { t: "L2", w: 1 }], longMembers, "equal");
  assert.deepEqual(half.closes, eq.closes);
});

test("the leg chart as of a past day is the legs cut there", async () => {
  const L = legIndexOf([{ t: "L1", w: 3 }, { t: "L2", w: 1 }], longMembers);
  const S = legIndexOf([{ t: "S1", w: null }], shortMembers);
  const endDay = DAYS[500];
  const asOf = (await runLegRatio({ long: L, short: S, endDay, judgeId: "trend", tf: "daily", today: "2024-12-01" }))!;
  const cut = (x: typeof L) => ({ days: x.days.slice(0, 501), closes: x.closes.slice(0, 501) });
  const direct = (await runLegRatio({ long: cut(L), short: cut(S), judgeId: "trend", tf: "daily", today: "2024-12-01" }))!;
  assert.equal(asOf.dates.at(-1), AXIS[500]);
  assert.deepEqual([asOf.call, asOf.s, [...asOf.values]], [direct.call, direct.s, [...direct.values]]);
  assert.equal(legPanel(L, S, endDay).dates.length, 501);
  // Your HARSI pullback reads candles: the legs are closes, so the chart is drawn but not judged.
  const harsi = (await runLegRatio({ long: L, short: S, judgeId: "harsi", tf: "daily", today: TODAY }))!;
  assert.equal(harsi.call, "unclear");
  assert.equal(harsi.values.length, LEG_BARS);
});

test("the small chart is the ratio rebased to 1 over the bars both legs have", () => {
  const a = Float64Array.from([0, 0.1, NaN, 0.3, 0.4].map((x) => x + 1));
  const b = Float64Array.from([1, 1, 1, NaN, 1.2]);
  const dates = ["d0", "d1", "d2", "d3", "d4"];
  const s = sparkOf(a, b, dates, 3);
  assert.deepEqual(s.dates, ["d0", "d1", "d4"]);
  assert.equal(s.values[0], 1);
  assert.ok(Math.abs(s.values[2] - Math.exp(1.4 - 1.2 - (1 - 1))) < 1e-12);
});

test("shape readings come from the engine: a straight rise has R² 1 and sits at its high", () => {
  const straight = Float64Array.from({ length: SPARK_BARS }, (_, k) => Math.exp(0.002 * k));
  const dipped = Float64Array.from({ length: SPARK_BARS }, (_, k) => (k < SPARK_BARS - 10 ? Math.exp(0.002 * k) : Math.exp(0.002 * (SPARK_BARS - 10)) * 0.95));
  const short = Float64Array.from([1, 1.1]);
  const [s, d, x] = shapeReads([straight, dipped, short], SPARK_BARS);
  assert.ok(Math.abs(s.r2 - 1) < 1e-6, String(s.r2));
  assert.ok(Math.abs(s.offHigh) < 1e-9, String(s.offHigh));
  assert.ok(Math.abs(s.chg - (Math.exp(0.002 * (SPARK_BARS - 1)) - 1)) < 1e-12);
  // The dip is 5% off a level one step above the last high: (e^0.002 × 0.95 − 1) × 100.
  assert.ok(Math.abs(d.offHigh - (Math.exp(0.002) * 0.95 - 1) * 100) < 1e-6, String(d.offHigh));
  assert.ok(Math.abs(x.chg - 0.1) < 1e-12);
  assert.ok(Number.isNaN(x.r2), "a short chart has no R²");
});

test("the whole grid: rows, columns, missing names and the as-of cut", async () => {
  const legs = [leg("L1", 0.0015, 21), leg("L2", 0.0012, 22), leg("S1", 0, 23), leg("S2", -0.0005, 24)];
  const r = await runRatioGrid({
    legs,
    longs: ["L1", "L2", "GONE"],
    shorts: ["S1", "S2"],
    judgeId: "trend", tf: "daily", today: TODAY,
  });
  assert.deepEqual(r.longs, ["L1", "L2"]);
  assert.deepEqual(r.missing, ["GONE"]);
  assert.equal(r.cells.length, 4);
  assert.ok(r.cells.every((c) => c.call === "up"), r.cells.map((c) => `${c.long}/${c.short} ${c.call} ${c.s.toFixed(2)}`).join(", "));
  assert.equal(r.sparks[0].length, SPARK_BARS);
  assert.equal(r.lastDate, new Date(DAYS[N - 1] * DAY).toISOString().slice(0, 10));

  // As of a past day: every series cut there, the same as scoring the cut prices.
  const endDay = DAYS[500];
  const asOf = await runRatioGrid({ legs, longs: ["L1"], shorts: ["S1"], endDay, judgeId: "trend", tf: "daily", today: "2024-12-01" });
  const cutLegs = legs.map((l) => ({ label: l.label, days: DAYS.slice(0, 501), closes: (l.closes as number[]).slice(0, 501) }));
  const cut = await runRatioGrid({ legs: cutLegs, longs: ["L1"], shorts: ["S1"], judgeId: "trend", tf: "daily", today: "2024-12-01" });
  assert.equal(asOf.lastDate, new Date(endDay * DAY).toISOString().slice(0, 10));
  assert.equal(asOf.cells[0].s, cut.cells[0].s);
  assert.deepEqual([...asOf.sparks[0]], [...cut.sparks[0]]);
});

// ── The whole book against itself (plan §12) ──

const DRIFTS: Array<[string, "long" | "short", number]> = [["L1", "long", 0.002], ["L2", "long", -0.002], ["S1", "short", 0.0005], ["S2", "short", -0.001]];
const wholeLegs = () => DRIFTS.map(([t, , d], k) => leg(t, d, 40 + k));
const wholeMembers = (sizes: Array<number | null> = [null, null, null, null]): WholeMember[] => DRIFTS.map(([t, side], k) => ({ label: t, side, size: sizes[k] }));

test("whole book: each cell is the pair scored alone, and below the diagonal it is turned round", () => {
  const judge = ratioJudge("trend");
  const members = wholeMembers();
  const names = members.map((m) => m.label);
  const panel = ratioPanel(wholeLegs());
  const r = scoreTile(wholePayload(panel, names, judge, "daily", TODAY)!);
  const cells = wholeCells(members, judge, "daily", r, null);
  const n = names.length;
  for (let i = 0; i < n; i++) assert.equal(cells[i * n + i], null, "nothing on the diagonal");
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const alone = scoreTile(tilePayload(panel, [names[i]], [names[j]], judge, "daily", TODAY)!);
    const c = cells[i * n + j]!, m = cells[j * n + i]!;
    assert.ok(Math.abs(c.s - alone.s[0]) < 1e-6, `${names[i]}/${names[j]}: ${c.s} vs ${alone.s[0]}`);
    assert.equal(c.call, callOf(alone.s[0], alone.conf[0], judge.tau, judge.confMin));
    assert.equal(m.s, -c.s);
    assert.equal(m.call, c.call === "up" ? "down" : c.call === "down" ? "up" : "unclear");
    assert.equal(m.read, names[i], "the mirror says which way the judge read it");
  }
  assert.equal(cells[0 * n + 2]!.kind, "ls");
  assert.equal(cells[2 * n + 0]!.kind, "sl");
  assert.equal(cells[0 * n + 1]!.kind, "ll");
  assert.equal(cells[2 * n + 3]!.kind, "ss");
});

test("whole book: Daily Ranks' order, its margins, and against you", () => {
  const judge = ratioJudge("trend");
  const members = wholeMembers();
  const names = members.map((m) => m.label);
  const r = scoreTile(wholePayload(ratioPanel(wholeLegs()), names, judge, "daily", TODAY)!);
  const { rows, unranked } = wholeRank(members, r, judge, "daily");
  assert.deepEqual(unranked, []);
  assert.deepEqual(rows.map((x) => x.t), ["L1", "S1", "S2", "L2"], "strongest drift first");
  assert.deepEqual(rows.map((x) => x.place), [1, 2, 3, 4]);
  // The margin is each name's confidence-weighted mean score over its decided pairs, × 100 (worked out here).
  const n = names.length;
  const sAt = (i: number, j: number) => { const p = i < j ? i * n - (i * (i + 1)) / 2 + (j - i - 1) : j * n - (j * (j + 1)) / 2 + (i - j - 1); return { s: i < j ? r.s[p] : -r.s[p], c: r.conf[p] }; };
  for (const row of rows) {
    const i = names.indexOf(row.t);
    let num = 0, den = 0;
    for (let j = 0; j < n; j++) { if (j === i) continue; const { s: v, c } = sAt(i, j); if (c >= judge.confMin) { num += c * v; den += c; } }
    assert.ok(Math.abs(row.margin - Math.round(1000 * (num / den)) / 10) < 1e-9, `${row.t}: ${row.margin} vs ${num / den}`);
  }
  const by = new Map(rows.map((x) => [x.t, x] as const));
  assert.equal(by.get("L1")!.call, "with", "a long that beats the book");
  assert.equal(by.get("L2")!.call, "against", "a long that loses to the book");
  assert.equal(by.get("S1")!.call, "against", "a short that beats the book on balance");
  assert.equal(by.get("S2")!.call, "with", "a short the book beats");
});

test("whole book: a name with too little history is left unranked", () => {
  const judge = ratioJudge("trend");
  const short = RATIO_MIN_BARS - 30;
  const legs = [...wholeLegs(), { label: "NEW", days: DAYS.slice(N - short), closes: prices(short, 0.01, 9) }];
  const members: WholeMember[] = [...wholeMembers(), { label: "NEW", side: "long", size: null }];
  const r = scoreTile(wholePayload(ratioPanel(legs), members.map((m) => m.label), judge, "daily", TODAY)!);
  const { rows, unranked } = wholeRank(members, r, judge, "daily");
  assert.deepEqual(unranked, ["NEW"]);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((x) => x.of === 4));
  assert.ok(wholeCells(members, judge, "daily", r, null).every((c) => !c || (c.a !== "NEW" && c.b !== "NEW") || (c.call === "unclear" && c.thin)));
});

test("whole book: Daily Ranks' sizes on the Book's own totals", () => {
  const rows: WholeRank[] = [
    { t: "L1", side: "long", place: 1, of: 4, margin: 30, w: 3, l: 0, c: 0, call: "with" },
    { t: "S1", side: "short", place: 2, of: 4, margin: 5, w: 1, l: 1, c: 1, call: "close" },
    { t: "S2", side: "short", place: 3, of: 4, margin: -10, w: 1, l: 2, c: 0, call: "with" },
    { t: "L2", side: "long", place: 4, of: 4, margin: -30, w: 0, l: 3, c: 0, call: "against" },
  ];
  const members = wholeMembers([10, 10, 6, 4]);
  const z = wholeSizes(rows, members, 0.1)!;
  assert.equal(z.longPct, 20);
  assert.equal(z.shortPct, 10);
  // Conviction: a long's percentile in the list, a short's 100 minus it (place 1 of 4 = 100, 2 = 66.7, 3 = 33.3, 4 = 0).
  const pct = (place: number) => 100 * (1 - (place - 1) / 3);
  const conv = { L1: pct(1) / 100, L2: pct(4) / 100, S1: 1 - pct(2) / 100, S2: 1 - pct(3) / 100 };
  const want = { L1: (20 * conv.L1) / (conv.L1 + conv.L2), L2: (20 * conv.L2) / (conv.L1 + conv.L2), S1: (10 * conv.S1) / (conv.S1 + conv.S2), S2: (10 * conv.S2) / (conv.S1 + conv.S2) };
  for (const [t, v] of Object.entries(want)) assert.ok(Math.abs(z.lines.get(t)!.size - v) < 1e-9, `${t}: ${z.lines.get(t)!.size} vs ${v}`);
  assert.equal(z.lines.get("L2")!.act, "close", "the long ranked last gets nothing");
  assert.equal(z.lines.get("L1")!.act, "add");
  assert.ok(Math.abs(z.lines.get("S2")!.change! - (want.S2 - 4)) < 1e-9);
  assert.equal(wholeSizes(rows, wholeMembers([10, null, 6, 4]), 0.1), null, "no comparison while a name has no size");
  // What the grid highlights.
  assert.equal(outOfLine(rows[3], null, z.lines.get("L2")), true);
  assert.equal(outOfLine(rows[0], null, undefined), false);
  assert.equal(outOfLine(rows[0], "against", undefined), true, "the nightly list against the side");
  assert.equal(outOfLine(rows[0], null, { ...z.lines.get("L1")!, act: "hold" }), false);
});

test("whole book: the run", async () => {
  const members = wholeMembers([8, 6, 5, 5]);
  const r = await runWholeBook({ legs: wholeLegs(), members: [...members, { label: "GONE", side: "short", size: 1 }], judgeId: "trend", tf: "daily", today: TODAY });
  const n = 4;
  assert.deepEqual(r.missing, ["GONE"]);
  assert.equal(r.cells.length, n * n);
  assert.equal(r.rank.length, 4);
  assert.equal(r.rankTf, "daily");
  assert.ok(r.sizes, "every name has a size");
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) { assert.equal(r.sparks[i * n + j], null); continue; }
    const a = r.sparks[i * n + j]!, b = r.sparks[j * n + i]!;
    assert.equal(a.length, SPARK_BARS);
    assert.ok(Math.abs(a[a.length - 1] * b[b.length - 1] - 1) < 1e-9, "a cell's chart is its mirror's upside down");
  }
  const weekly = await runWholeBook({ legs: wholeLegs(), members, judgeId: "trend", tf: "weekly", today: TODAY });
  assert.equal(weekly.rankTf, "weekly");
  const both = await runWholeBook({ legs: wholeLegs(), members, judgeId: "trend", tf: "both", today: TODAY });
  assert.equal(both.rankTf, "daily", "daily + weekly is ordered on the daily charts");
  assert.deepEqual(both.rank.map((x) => x.t), r.rank.map((x) => x.t));
});

// ── The finder (plan §3.2, F2) ──────────────────────────────────────────────────────────────────────────────────

const LONGS3 = [leg("L1", 0.0012, 31), leg("L2", 0.0008, 32), leg("L3", 0.001, 33)];
const SHORTS2 = [leg("S1", -0.0008, 41), leg("S2", -0.0004, 42)];
const CANDS = [leg("C_UP", 0.0025, 51), leg("C_FLAT", 0, 52), leg("C_DOWN", -0.002, 53), leg("C_MID", 0.0009, 54), leg("C_NEW", 0.002, 55)];
CANDS[4] = { label: "C_NEW", days: DAYS.slice(-60), closes: prices(60, 0.002, 55) };

test("finder: a new short is each long ÷ the name, a new long the name ÷ each short, as F1 scores them", () => {
  const judge = ratioJudge("trend");
  const panel = ratioPanel([...LONGS3, ...SHORTS2, ...CANDS]);
  const L = LONGS3.map((x) => x.label), S = SHORTS2.map((x) => x.label), C = CANDS.map((x) => x.label);
  // New short: the tile is the book longs × the candidates; a candidate's cells are its column.
  const ts = scoreTile(findPayload(panel, "short", L, C, judge, "daily", TODAY)!);
  const shortRows = findRows("short", L, C, judge, "daily", ts, null, 0.8);
  const grid = cellsOf(L, C, judge, "daily", scoreTile(tilePayload(panel, L, C, judge, "daily", TODAY)!), null);
  shortRows.forEach((r, k) => r.cells.forEach((c, q) => {
    const g = grid[q * C.length + k];
    assert.equal(c.other, L[q]);
    assert.equal(c.call, g.call);
    assert.ok(Math.abs(c.s - g.s) < 1e-12);
  }));
  assert.deepEqual(findRatio("short", "C_UP", "L1"), ["L1", "C_UP"]);
  // New long: the candidates × the book shorts; a candidate's cells are its row.
  const tl = scoreTile(findPayload(panel, "long", S, C, judge, "daily", TODAY)!);
  const longRows = findRows("long", S, C, judge, "daily", tl, null, 0.8);
  const grid2 = cellsOf(C, S, judge, "daily", scoreTile(tilePayload(panel, C, S, judge, "daily", TODAY)!), null);
  longRows.forEach((r, k) => r.cells.forEach((c, q) => assert.equal(c.call, grid2[k * S.length + q].call)));
  assert.deepEqual(findRatio("long", "C_UP", "S1"), ["C_UP", "S1"]);
  // The strong name beats the shorts; the falling one is a short the longs beat.
  const byT = (rows: FindRow[], t: string) => rows.find((r) => r.t === t)!;
  assert.equal(byT(longRows, "C_UP").up, 2, "C_UP beats both shorts");
  assert.equal(byT(longRows, "C_UP").pass, true);
  assert.equal(byT(shortRows, "C_DOWN").up, 3, "every long beats C_DOWN");
  assert.equal(byT(shortRows, "C_DOWN").pass, true);
  assert.equal(byT(shortRows, "C_UP").pass, false, "the longs don't beat C_UP");
  // Too little history: every chart unclear, a fail, no strength.
  const fresh = byT(shortRows, "C_NEW");
  assert.ok(fresh.cells.every((c) => c.thin && c.call === "unclear"));
  assert.equal(fresh.pass, false);
  assert.ok(Number.isNaN(fresh.strength));
  // Strength: the average score over the judged charts.
  const up = byT(longRows, "C_UP");
  assert.ok(Math.abs(up.strength - (up.cells[0].s + up.cells[1].s) / 2) < 1e-12);
});

test("finder: the pass share at its edges, the ranking, and up first in the strip", () => {
  const cell = (call: "up" | "down" | "unclear", s = 0): FindRow["cells"][number] => ({ other: "X", call, s, conf: 1, why: "", bars: 500, thin: false });
  const row = (t: string, calls: ("up" | "down" | "unclear")[], strength: number): FindRow => {
    const up = calls.filter((c) => c === "up").length;
    return { t, cells: calls.map((c) => cell(c)), up, down: calls.filter((c) => c === "down").length, n: calls.length, pass: passes({ up, down: 0, n: calls.length }, 0.8), strength };
  };
  const ten = (u: number) => [...Array(u).fill("up"), ...Array(10 - u).fill("unclear")] as ("up" | "unclear")[];
  assert.equal(row("A", ten(8), 0).pass, true, "8 of 10 passes at 80%");
  assert.equal(row("B", ten(7), 0).pass, false, "7 of 10 doesn't");
  const ranked = rankFind([row("B", ten(7), 0.9), row("A", ten(8), 0.1), row("C", ten(9), 0.2), row("D", ten(8), 0.5), row("E", ten(8), NaN)]);
  assert.deepEqual(ranked.map((r) => r.t), ["C", "D", "A", "E", "B"], "passing first, most up, strongest, no strength last");
  const strip = cellsUpFirst([{ ...cell("down"), other: "a" }, { ...cell("up"), other: "b" }, { ...cell("unclear"), other: "c" }, { ...cell("up"), other: "d" }]);
  assert.deepEqual(strip.map((c) => c.other), ["b", "d", "c", "a"]);
});

test("finder: the run in blocks equals one block, daily + weekly, sparks the side's way up, and cancel", async () => {
  const legs = [...LONGS3, ...SHORTS2, ...CANDS];
  const base = { legs, side: "short" as const, others: ["L1", "L2", "L3", "GONE"], cands: [...CANDS.map((x) => x.label), "L2", "NOPRICE"], judgeId: "trend", tf: "daily" as const, pass: 0.8, today: TODAY };
  const one = (await runFind({ ...base, block: 100 }))!;
  const many = (await runFind({ ...base, block: 2 }))!;
  assert.deepEqual(one.others, ["L1", "L2", "L3"]);
  assert.deepEqual(one.othersMissing, ["GONE"]);
  assert.deepEqual(one.missing, ["NOPRICE"]);
  assert.ok(!one.rows.some((r) => r.t === "L2"), "a name on the other leg is never its own candidate");
  assert.equal(one.rows.length, 5);
  assert.deepEqual(many.rows.map((r) => [r.t, r.up, r.pass, r.strength]), one.rows.map((r) => [r.t, r.up, r.pass, r.strength]), "blocks change nothing");
  assert.equal(one.rows[0].pass, true);
  for (let k = 1; k < one.rows.length; k++) assert.ok(!(one.rows[k].pass && !one.rows[k - 1].pass), "passing names first");
  // Sparks: long ÷ candidate for a new short, so a passing name's charts mostly end above where they started.
  const top = one.rows[0];
  const sp = findSparks(one, top, true);
  assert.equal(sp.length, 3);
  assert.ok(sp.every((x) => x.spark.length === SPARK_BARS && Math.abs(x.spark[0] - 1) < 1e-12));
  const idx = (l: string) => one.panel.labels.indexOf(l);
  const direct = sparkOf(one.panel.series[idx("L1")], one.panel.series[idx(top.t)], one.panel.dates, SPARK_BARS).values;
  assert.ok(Math.abs(sp[0].spark[SPARK_BARS - 1] - direct[SPARK_BARS - 1]) < 1e-12);
  assert.ok(sp.every((x) => x.shape && Number.isFinite(x.shape.r2)), "the shape is read for the detail view");
  // Daily + weekly: up only where both are.
  const both = (await runFind({ ...base, tf: "both" }))!;
  for (const r of both.rows) for (const c of r.cells) {
    assert.ok(c.daily && c.weekly);
    assert.equal(c.call, c.daily === c.weekly ? c.daily : "unclear");
  }
  // A new long: the name ÷ each short.
  const lg = (await runFind({ ...base, side: "long", others: ["S1", "S2"], cands: CANDS.map((x) => x.label) }))!;
  assert.equal(lg.rows[0].t, "C_UP");
  assert.equal(lg.rows[0].pass, true);
  // Cancelled between blocks: no result.
  let calls = 0;
  assert.equal(await runFind({ ...base, block: 1, isCancelled: () => ++calls > 2 }), null);
  // No other leg: nothing to judge against.
  const none = (await runFind({ ...base, others: [] }))!;
  assert.equal(none.rows.length, 0);
});

test("finder: a candidate's ρ with the other leg is the Book's own, each name counted once", () => {
  const series = [...LONGS3, ...CANDS].map((x) => ({ label: x.label, days: Int32Array.from(x.days), values: Float64Array.from(x.closes) }));
  const r = computeBookCorr({ series, focus: ["L1", "L2", "L3"], window: 126, freq: "daily", topK: 3 });
  for (const f of ["L2", "L3"]) {
    const direct = focusPairRho(r, "L1", f).rho;
    assert.ok(Math.abs(r.candidateRho["L1"][r.focusLabels.indexOf(f)] - direct) < 1e-12, "a focus name's row agrees with the focus matrix");
  }
  const nb = r.neighbors["L1"][0];
  assert.ok(Math.abs(r.candidateRho[nb.label][r.focusLabels.indexOf("L1")] - nb.rho) < 1e-12, "and with the neighbour lists");
  const row = r.candidateRho["C_UP"];
  const want = (row[0] + row[1] + row[2]) / 3;
  const got = candidateLegRho(r, "C_UP", ["L1", "L2", "L3", "L1"]);
  assert.ok(Math.abs(got.rho - want) < 1e-12, "a name listed twice counts once");
  assert.equal(got.n, 3);
  assert.ok(Number.isNaN(r.candidateRho["L1"][r.focusLabels.indexOf("L1")]), "never itself");
  assert.ok(Number.isNaN(candidateLegRho(r, "NOPE", ["L1"]).rho));
});

test("a position against the other leg since added: its return minus the leg's equal-weight average", () => {
  const days = [100, 101, 102, 103, 104];
  const self = { days, values: [10, 10, 11, 12, 13] };
  const a = { days, values: [20, 20, 21, 22, 24] };
  const b = { days: [100, 101, 103, 105], values: [5, 5, 4, 6] };
  const v = vsOtherLegSince(self, [a, b], 101)!;
  assert.equal(v.entryDay, 101);
  assert.equal(v.lastDay, 104);
  assert.ok(Math.abs(v.ret - 0.3) < 1e-12);
  // a: 20 → 24 = +20%; b: its own close on 101 (5) to its last close by 104 (4, on 103) = −20%; day 105 is after.
  assert.ok(Math.abs(v.legRet - 0) < 1e-12, `${v.legRet}`);
  assert.equal(v.names, 2);
  assert.equal(vsOtherLegSince(self, [{ days: [103], values: [1] }], 101), null, "no other name priced at entry");
  assert.equal(vsOtherLegSince({ days: [200], values: [1] }, [a], 101), null, "no entry close for the position");
});
