// Direction Ranks (docs/signal-performance-and-direction-ranks-plan.md §6): scoring, places, pairs,
// finished bars, the schedule, the record. Run:
//   npx tsx --tsconfig tsconfig.json --test scripts/direction-ranks.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import {
  DIR_WINDOW, agreeOf, averageOf, buildDirPanel, capPerStock, dayKey, directionOf, groupBar, isDirectionGroupKey, pairRows, pairScoresAt, placesOf, ratioTo, scoresAt, seriesTo,
  stockRows, weekDone, weeklyCloses, winShare, type Closes, type DirectionLists, type Score,
} from "../client/src/lib/directionRank";
import { finishedHourly, healSplits, hourlyEnd } from "../client/src/lib/directionLoad";
import { directionStats, weeksApart, type PastList } from "../client/src/lib/directionRecord";
import { dueSlot, minutesToNext, settledDay } from "../server/directionRanks/schedule";
import { pairAt, weekKey } from "../client/src/lib/pairRank";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (lib/engine/charts, one-indicator-library step 8): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

/** Seeded noise, so a failure repeats. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const walk = (n: number, drift: number, seed: number, vol = 0.01): Float64Array => { const r = rng(seed), x = new Float64Array(n); for (let i = 1; i < n; i++) x[i] = x[i - 1] + drift + vol * (r() + r() + r() - 1.5) * 2; return x; };
const closesOf = (x: Float64Array, from = 0): Closes => ({ keys: [...x].map((_, i) => from + i), closes: [...x].map(Math.exp) });

test("a steady rise scores up, a steady fall down, and turning a series over flips the sign only", () => {
  const up = directionOf(walk(300, 0.006, 1))!, down = directionOf(walk(300, -0.006, 1))!;
  assert.ok(up.score >= 50, String(up.score));
  assert.ok(down.score <= -50, String(down.score));
  assert.equal(up.parts.length, 4);
  for (let seed = 1; seed < 40; seed++) {
    const x = walk(260, 0, seed), a = directionOf(x)!, b = directionOf(x.map((v) => -v))!;
    assert.ok(Math.abs(a.score + b.score) < 1e-9, `seed ${seed}`);
  }
  assert.equal(directionOf(walk(79, 0.01, 3)), null, "too little history");
});

test("only the last 400 bars are read", () => {
  const x = walk(1500, 0.0005, 9), y = x.slice();
  for (let i = 0; i < x.length - DIR_WINDOW; i++) y[i] = Math.sin(i);
  assert.deepEqual(directionOf(x), directionOf(y));
});

test("a later bar never reaches an earlier score", () => {
  const names = ["A", "B", "C"], full = new Map(names.map((t, k) => [t, closesOf(walk(500, 0.001 * (k - 1), k + 5))]));
  const cut = new Map([...full].map(([t, c]) => [t, { keys: c.keys.slice(0, 400), closes: c.closes.slice(0, 400) }]));
  const a = buildDirPanel("daily", names, full), b = buildDirPanel("daily", names, cut);
  assert.deepEqual(scoresAt(a, 399), scoresAt(b, 399));
  assert.deepEqual(pairScoresAt(a, 399), pairScoresAt(b, 399));
});

test("a stock whose prices stopped isn't read; one a bar behind is", () => {
  const x = walk(300, 0.001, 2);
  const c = (n: number) => { const k = closesOf(x); return { keys: k.keys.slice(0, n), closes: k.closes.slice(0, n) }; };
  const p = buildDirPanel("daily", ["A", "B", "OLD", "LATE"], new Map([["A", c(300)], ["B", c(300)], ["OLD", c(290)], ["LATE", c(299)]]));
  assert.equal(groupBar(p), 299);
  assert.equal(seriesTo(p, 2, 299), null);
  assert.ok(seriesTo(p, 3, 299));
  assert.equal(ratioTo(p, 0, 2, 299), null);
  // One early name doesn't move the group's bar on.
  const q = buildDirPanel("daily", ["A", "B", "EARLY"], new Map([["A", c(299)], ["B", c(299)], ["EARLY", c(300)]]));
  assert.equal(groupBar(q), 298);
});

test("a pair uses only the bars both have", () => {
  const a = closesOf(walk(300, 0, 4)), b = closesOf(walk(300, 0, 5));
  const drop = new Set([120, 121, 250]);
  const holes: Closes = { keys: b.keys.filter((k) => !drop.has(k)), closes: b.closes.filter((_, i) => !drop.has(i)) };
  const p = buildDirPanel("hourly", ["A", "B"], new Map([["A", a], ["B", holes]]));
  const x = ratioTo(p, 0, 1, 299)!;
  assert.equal(x.length, 297);
  assert.ok(Math.abs(x[296] - (Math.log(a.closes[299]) - Math.log(b.closes[299]))) < 1e-12);
});

test("places, averages and agreement", () => {
  assert.deepEqual(placesOf([10, null, 30, 10, -5]), [2, null, 1, 2, 4]);
  assert.equal(averageOf([30, 0, -60]), -10);
  assert.equal(averageOf([30, null, 1]), null);
  assert.equal(agreeOf([20, 35, 90]), "up");
  assert.equal(agreeOf([-20, -35, -90]), "down");
  assert.equal(agreeOf([-20, 35, 90]), "mixed");
  assert.equal(agreeOf([null, 35, 90]), null);
  // A beats B, ties C; B beats C.
  assert.deepEqual(winShare(3, [50, 5, 40]), [75, 50, 25]);
  assert.deepEqual(winShare(2, [null]), [null, null]);
});

function lists(): DirectionLists {
  const names = ["A", "B", "C", "D"], n = 6;
  const p = [[60, 30, -40, 20, -50, -60], [60, -30, -40, 20, -50, -60], [60, 30, -40, 20, -50, -60]].map((x) => x.slice(0, n)) as Score[][];
  const prevP = [[60, 30, 40, 20, -50, -60], [60, -30, 40, 20, -50, -60], [60, 30, 40, 20, -50, -60]] as Score[][];
  const s = [[50, 10, -20, 80], [40, 10, -30, 80], [30, 10, -40, 80]] as Score[][], prev = [[50, 60, -20, 80], [40, 60, -30, 80], [30, 60, -40, 80]] as Score[][];
  return { names, s, w: p.map((x) => winShare(4, x)), p, prev: { s: prev, w: prevP.map((x) => winShare(4, x)), p: prevP }, prevDay: "2026-12-10", bars: { hourly: null, daily: null, weekly: null } };
}

test("the stocks table: places per chart, the order of the three together, and the change since the last close", () => {
  const rows = stockRows(lists(), false), by = new Map(rows.map((r) => [r.t, r]));
  assert.deepEqual(rows.map((r) => r.order), [2, 3, 4, 1]);
  assert.equal(by.get("A")!.change, 1, "third to second");
  assert.equal(by.get("B")!.change, -1);
  assert.equal(by.get("D")!.agree, "up");
  assert.equal(by.get("C")!.agree, "down");
  assert.deepEqual(by.get("D")!.r, [1, 1, 1]);
  const versus = stockRows(lists(), true);
  assert.deepEqual(versus.map((r) => r.agree), rows.map((r) => r.agree), "which way a stock points doesn't depend on the switch");
});

test("pairs: each once, the winning side first, the same score with the sign turned", () => {
  const l = lists(), rows = pairRows(l);
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.avg! >= 0));
  const ad = rows.find((r) => r.t === "D/A")!;
  assert.deepEqual(ad.s, [40, 40, 40]);
  assert.equal(ad.turned, true, "A was ahead of D at the last close");
  assert.equal(ad.change, null);
  const ac = rows.find((r) => r.t === "A/C")!;
  assert.deepEqual(ac.s, [30, -30, 30]);
  assert.equal(ac.agree, "mixed");
  assert.equal(pairAt(4, 2)[1], 3, "the pair order is Pair Rank's");
});

test("at most so many pairs a stock, strongest first", () => {
  const rows = ["A/B", "A/C", "A/D", "B/C", "D/C"].map((t) => ({ a: t[0], b: t[2], t }));
  assert.deepEqual(capPerStock(rows, 2).map((r) => r.t), ["A/B", "A/C", "B/C"]);
  assert.deepEqual(capPerStock(rows, 1).map((r) => r.t), ["A/B", "D/C"]);
  assert.equal(capPerStock(rows, null).length, 5);
});

test("weeks: the one in progress is left out, and a finished one is kept", () => {
  const dates = ["2026-11-30", "2026-12-04", "2026-12-07", "2026-12-10"], closes = [1, 2, 3, 4];
  assert.deepEqual(weeklyCloses(dates, closes, "2026-12-10").closes.closes, [2]);
  assert.deepEqual(weeklyCloses([...dates, "2026-12-11"], [...closes, 5], "2026-12-11").closes.closes, [2, 5]);
  assert.equal(weekDone(weekKey("2026-04-02"), "2026-04-02"), false, "a Good Friday week waits: late, never early");
  assert.equal(weekDone(weekKey("2026-04-02"), "2026-04-06"), true);
});

const sec = (iso: string) => Date.parse(iso) / 1000;
test("hourly candles: the last US one is half an hour, and one still forming when fetched is left out", () => {
  assert.equal(new Date(hourlyEnd(sec("2026-12-11T15:30:00Z"), true)).toISOString(), "2026-12-11T16:30:00.000Z");
  assert.equal(new Date(hourlyEnd(sec("2026-12-11T20:30:00Z"), true)).toISOString(), "2026-12-11T21:00:00.000Z", "3:30 PM New York closes at 4");
  assert.equal(new Date(hourlyEnd(sec("2026-07-10T19:30:00Z"), true)).toISOString(), "2026-07-10T20:00:00.000Z", "in summer too");
  const timestamps = [sec("2026-12-11T14:30:00Z"), sec("2026-12-11T15:30:00Z")], closes = [10, 11], now = Date.parse("2026-12-11T17:00:00Z");
  assert.deepEqual(finishedHourly({ timestamps, closes, fetchedAt: "2026-12-11T16:40:00Z" }, true, now).closes, [10, 11]);
  // The 10:30 candle was fetched at 11:25, so its close is 11:25's, though it has finished since.
  assert.deepEqual(finishedHourly({ timestamps, closes, fetchedAt: "2026-12-11T16:25:00Z" }, true, now).closes, [10]);
});

test("a split leaves no jump in the hourly prices", () => {
  const times = [sec("2026-12-08T15:30:00Z"), sec("2026-12-08T16:30:00Z"), sec("2026-12-09T15:30:00Z")];
  const h = { keys: [1, 2, 3], closes: [200, 202, 51], times };
  healSplits(h, ["2026-12-08", "2026-12-09"], [50.5, 51]);
  assert.deepEqual(h.closes, [50, 50.5, 51]);
});

test("the schedule: after each candle, in the evening, and the last evening on a day off", () => {
  const at = (date: string, hhmm: string) => ({ date, mins: +hhmm.slice(0, 2) * 60 + +hhmm.slice(3) });
  assert.equal(dueSlot(at("2026-12-11", "10:39")).id, "2026-12-10 evening");
  assert.equal(dueSlot(at("2026-12-11", "10:40")).id, "2026-12-11 10:30");
  assert.equal(dueSlot(at("2026-12-11", "16:09")).id, "2026-12-11 15:30");
  assert.equal(dueSlot(at("2026-12-11", "16:10")).id, "2026-12-11 16:00");
  assert.equal(dueSlot(at("2026-12-11", "19:20")).id, "2026-12-11 evening");
  assert.equal(dueSlot(at("2026-12-13", "12:00")).id, "2026-12-11 evening");
  assert.equal(dueSlot(at("2026-12-25", "12:00")).id, "2026-12-24 evening", "Christmas");
  // The day's own close isn't used until the evening.
  assert.equal(settledDay(at("2026-12-11", "16:30")), "2026-12-10");
  assert.equal(settledDay(at("2026-12-11", "20:00")), "2026-12-11");
  assert.equal(settledDay(at("2026-12-14", "09:00")), "2026-12-11");
  assert.equal(minutesToNext(at("2026-12-11", "10:40")), 60);
  assert.equal(minutesToNext(at("2026-12-11", "20:00")), 3 * 1440 - 1200 + 640);
});

test("group keys", () => {
  for (const k of ["alerts", "workbook", "book:long", "basket:abc", "portfolio:1", "daily:3"]) assert.ok(isDirectionGroupKey(k), k);
  for (const k of ["", "book:x", "daily:x", "nope", 3, null]) assert.ok(!isDirectionGroupKey(k), String(k));
});

/** Past lists over made-up returns: `edge` is what a point of score is worth over the next weeks. */
function planted(edge: number, weeks = 160, n = 30) {
  const r = rng(77), T = weeks * 5 + 60, ret = Array.from({ length: n }, () => new Float64Array(T));
  const score = Array.from({ length: weeks }, () => Array.from({ length: n }, () => Math.round(200 * r() - 100)));
  for (let i = 0; i < n; i++) for (let t = 1; t < T; t++) { const w = Math.min(weeks - 1, Math.floor((t - 2) / 5)); ret[i][t] = ret[i][t - 1] + (w >= 0 ? (edge * score[w][i]) / 100 / 5 : 0) + 0.01 * (r() + r() - 1); }
  const list: PastList[] = score.map((s, w) => {
    const p: Score[] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) p.push((s[i] - s[j]) / 2);
    return { date: String(w), at: w * 5, s: [s, s, s], p: [p, p, p] };
  });
  return { list, ret };
}

test("the record finds a planted edge, and finds nothing in noise", () => {
  const yes = planted(0.02), good = directionStats(yes.list, yes.ret, 5, 5);
  assert.ok(good.order[3].v! > 0.3 && good.order[3].t! > 8, JSON.stringify(good.order[3]));
  assert.ok(good.up.v! > 0 && good.down.v! < 0);
  assert.ok(good.pairs[3].v! > 0 && good.pairsAgree.t! > 5);
  const no = planted(0), none = directionStats(no.list, no.ret, 5, 5);
  for (const s of [...none.order, none.up, none.down, ...none.pairs, none.pairsAgree]) assert.ok(Math.abs(s.t!) < 2.6, JSON.stringify(s));
  // Pairs are read from the rising side: turning every one over changes nothing.
  const turned = directionStats(yes.list.map((l) => ({ ...l, p: null })), yes.ret, 5, 5);
  assert.equal(turned.pairs[0].v, null, "no pairs kept, no pair record");
  assert.equal(weeksApart(260, 69, 600_000), 4);
  assert.equal(weeksApart(50, 20, 600_000), 1);
});

test("dayKey round-trips weekends and leap days", () => {
  assert.equal(dayKey("2026-12-14") - dayKey("2026-12-11"), 3);
  assert.equal(dayKey("2024-03-01") - dayKey("2024-02-28"), 2);
});
