// The Book finder's test (scripts/bookFinderStudy.ts, docs/long-short-candidates-plan.md §4): its calls are the Find
// tab's, it reads no later bar, and its counts are a hand count. Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/book-finder-study.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import {
  RATIO_MIN_BARS, cellsOf, ratioJudge, ratioPanel, scoreTile, tilePayload, type RatioLegInput, type RatioPanel,
} from "../client/src/lib/bookRatios";
import { neweyWestT } from "../client/src/lib/pairRankStats";
import { RULE, callGrid, closeAt, forwardReturn, monthEnds, randomSets, runStudy, setDate, studyEnds, summarize, verdictOf } from "./bookFinderStudy";
import { engineOnNode } from "../server/engine";

before(async () => {
  await engineOnNode();
});

const DAY = 86_400_000;
const isoToDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
function businessDays(n: number, from = "2021-01-04"): number[] {
  const out: number[] = [];
  for (let d = isoToDay(from); out.length < n; d++) { const dow = (((d + 4) % 7) + 7) % 7; if (dow !== 0 && dow !== 6) out.push(d); }
  return out;
}
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** Names with drifts that turn every few months, so every judge sees ups, downs and unclear. */
function makeLegs(n: number, len: number, seed: number): RatioLegInput[] {
  const days = businessDays(len);
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    let x = Math.log(20 + i), drift = (r() - 0.5) * 0.004;
    const start = i === n - 1 ? len - 200 : 0; // a late listing: thin at first
    const d: number[] = [], c: number[] = [];
    for (let t = 0; t < len; t++) {
      if (t % 90 === 0) drift = (r() - 0.5) * 0.004;
      x += drift + 0.012 * (r() + r() + r() - 1.5);
      if (t >= start && !(i === 2 && t % 37 === 0)) { d.push(days[t]); c.push(+Math.exp(x).toFixed(4)); }
    }
    return { label: `N${i}`, days: d, closes: c };
  });
}
const LEGS = makeLegs(12, 1300, 5);
const PANEL = ratioPanel(LEGS);

test("month-ends are each month's last session, never the axis's last day", () => {
  const dates = ["2026-01-29", "2026-01-30", "2026-02-02", "2026-02-27", "2026-03-02", "2026-03-03"];
  assert.deepEqual(monthEnds(dates), [1, 3]);
  const ends = studyEnds(PANEL);
  assert.ok(ends.length > 20);
  assert.ok(ends.every((e) => PANEL.dates[e].slice(0, 7) !== PANEL.dates[e + 1].slice(0, 7)));
});

// The Book loads a workbook name's whole close history (lib/bookCorrLoad, since ""), so on the page two workbook names
// are judged on every bar up to the day: the as-of view's cut. (Names outside the workbook load RATIO_HISTORY_DAYS,
// and there Fade the extreme can differ: its reading reaches further back. The study's universe is the workbook.)
test("every call is the Find tab's own: the page's tile on each name's whole history up to the month-end", () => {
  const ends = studyEnds(PANEL);
  const pick = [ends[3], ends[Math.floor(ends.length / 2)], ends[ends.length - 1]];
  const n = PANEL.labels.length;
  for (const id of RULE.judges) {
    const judge = ratioJudge(id);
    const grid = callGrid(PANEL, judge, pick);
    let compared = 0, ups = 0, downs = 0, unclear = 0;
    pick.forEach((e, k) => {
      // The page: every name's closes up to the day (the Book's as-of cut).
      const page = ratioPanel(LEGS, isoToDay(PANEL.dates[e]));
      const names = page.labels;
      const cells = cellsOf(names, names, judge, "daily", scoreTile(tilePayload(page, names, names, judge, "daily", PANEL.dates[e])!), null);
      for (const c of cells) {
        if (c.long === c.short) continue;
        const i = PANEL.labels.indexOf(c.long), j = PANEL.labels.indexOf(c.short);
        const mine = grid[k][i * n + j];
        assert.equal(mine, c.call === "up" ? 1 : c.call === "down" ? -1 : 0, `${judge.label} ${PANEL.dates[e]} ${c.long} ÷ ${c.short}: page ${c.call} (s ${c.s}, conf ${c.conf}, bars ${c.bars})`);
        compared++;
        if (mine === 1) ups++; else if (mine === -1) downs++; else unclear++;
      }
    });
    assert.equal(compared, pick.length * n * (n - 1));
    assert.ok(ups > 0 && downs > 0 && unclear > 0, `${judge.label}: ${ups} up, ${downs} down, ${unclear} unclear`);
  }
});

test("no look-ahead: changing every bar after a month-end changes no call at it or before", () => {
  const ends = studyEnds(PANEL);
  const cutAt = ends[Math.floor(ends.length / 2)];
  const early = ends.filter((e) => e <= cutAt);
  const r = rng(99);
  const moved: RatioPanel = { dates: PANEL.dates, labels: PANEL.labels, series: PANEL.series.map((x) => Float64Array.from(x, (v, t) => (t > cutAt && Number.isFinite(v) ? v + (r() - 0.5) * 0.4 : v))) };
  for (const id of RULE.judges) {
    const a = callGrid(PANEL, ratioJudge(id), early), b = callGrid(moved, ratioJudge(id), early);
    a.forEach((g, k) => assert.deepEqual(Array.from(g), Array.from(b[k]), `${id} at ${PANEL.dates[early[k]]}`));
  }
});

test("a pair's mirror is the opposite call, and too few shared bars is unclear", () => {
  const ends = studyEnds(PANEL);
  const n = PANEL.labels.length;
  const grid = callGrid(PANEL, ratioJudge("trend"), ends);
  grid.forEach((g) => { for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) assert.equal(g[i * n + j], -g[j * n + i] || 0); });
  // The late listing (the last name) has under RATIO_MIN_BARS bars before its 126th session.
  const late = n - 1;
  const first = PANEL.series[late].findIndex((v) => Number.isFinite(v));
  ends.forEach((e, k) => { if (e - first + 1 < RATIO_MIN_BARS) for (let j = 0; j < late; j++) assert.equal(grid[k][late * n + j], 0); });
});

test("returns run from the session after the month-end, each close the last within 5 sessions", () => {
  const c = Float64Array.from([10, 11, NaN, NaN, 12, NaN, NaN, NaN, NaN, NaN, NaN, 15]);
  assert.equal(closeAt(c, 3), 11);
  assert.ok(Number.isNaN(closeAt(c, 10)), "6 sessions back is too stale");
  assert.equal(closeAt(c, 11), 15);
  assert.ok(Math.abs(forwardReturn(c, 0, 3) - (12 / 11 - 1)) < 1e-12, "entry: day 1's close; exit: day 4's");
  assert.ok(Number.isNaN(forwardReturn(c, 0, 20)), "past the axis");
});

test("one set at one date: the page's pass rule and each side's outcome, by hand", () => {
  // 5 names: 0, 1 the longs; 2 the short; 3, 4 candidates.
  const n = 5;
  const calls = new Int8Array(n * n);
  const put = (i: number, j: number, v: 1 | -1 | 0) => { calls[i * n + j] = v; calls[j * n + i] = -v as -1 | 0 | 1; };
  put(0, 3, 1); put(1, 3, 1);  // both longs beat 3
  put(0, 4, 1); put(1, 4, -1); // one long beats 4
  put(3, 2, 1);                // 3 beats the short
  put(4, 2, -1);               // the short beats 4
  const own = Array.from({ length: n }, () => Int32Array.from({ length: 10 }, () => 500));
  const ret = Float64Array.from([0.1, 0.05, -0.02, -0.04, 0.03]);
  const set = { longs: [0, 1], shorts: [2] };
  const s = setDate(calls, n, own, 5, ret, set, "short")!;
  // New short: 3 passes (2 of 2 ≥ ⌈1.6⌉), 4 fails (1 of 2). Outcome = the longs' 7.5% minus the name's.
  assert.deepEqual(s.pass.map((x) => +x.toFixed(6)), [0.115]);
  assert.deepEqual(s.fail.map((x) => +x.toFixed(6)), [0.045]);
  assert.ok(Math.abs(s.spread - 0.07) < 1e-12);
  const l = setDate(calls, n, own, 5, ret, set, "long")!;
  // New long: 3 beats the short (passes), 4 doesn't. Outcome = the name's minus the short's −2%.
  assert.deepEqual(l.pass.map((x) => +x.toFixed(6)), [-0.02]);
  assert.deepEqual(l.fail.map((x) => +x.toFixed(6)), [0.05]);
  // A leg name without enough bars leaves the leg; an empty leg skips the date.
  own[0] = Int32Array.from({ length: 10 }, () => 10);
  const s2 = setDate(calls, n, own, 5, ret, set, "short")!;
  assert.deepEqual(s2.pass.length + s2.fail.length, 2);
  assert.ok(Math.abs(s2.pass[0] - (0.05 + 0.04)) < 1e-12, "1 of 1 long beats 3; the leg is long 1 alone");
  own[1] = Int32Array.from({ length: 10 }, () => 10);
  assert.equal(setDate(calls, n, own, 5, ret, set, "short"), null);
});

test("random books: the book's sizes, distinct names, the same every run", () => {
  const a = randomSets(70, 3, 1, 200, RULE.seed), b = randomSets(70, 3, 1, 200, RULE.seed);
  assert.equal(a.length, 200);
  assert.deepEqual(a, b);
  assert.ok(a.every((s) => s.longs.length === 3 && s.shorts.length === 1 && new Set([...s.longs, ...s.shorts]).size === 4));
  assert.ok(new Set(a.map((s) => s.longs.join())).size > 190, "they differ");
});

test("the statistics: Newey-West t on all dates and each half, and the verdict's thresholds", () => {
  const dates = Array.from({ length: 10 }, (_, k) => `2020-${String(k + 1).padStart(2, "0")}-28`);
  const spreads = [0.01, NaN, 0.02, -0.01, 0.03, 0.02, 0.01, NaN, 0.04, 0.0];
  const s = summarize(dates, spreads, [0.1, -0.1, 0.2], [0.0, -0.2], 3, 6, 4);
  const xs = spreads.filter(Number.isFinite);
  assert.equal(s.dates, 8);
  assert.equal(s.t, neweyWestT(xs, 3));
  assert.equal(s.t1, neweyWestT(xs.slice(0, 4), 3));
  assert.equal(s.t2, neweyWestT(xs.slice(4), 3));
  assert.equal(s.first, "2020-01-28");
  assert.ok(Math.abs(s.passHit - 2 / 3) < 1e-12 && s.failHit === 0 && s.passPerDate === 1.5);
  assert.equal(verdictOf({ t1: 2, t2: 2.5 }), "has worked");
  assert.equal(verdictOf({ t1: 2.5, t2: 1.99 }), "no record either way");
  assert.equal(verdictOf({ t1: -2, t2: -3 }), "worked backwards");
  assert.equal(verdictOf({ t1: null, t2: 3 }), "no record either way");
});

test("the run: every judge, side, horizon and set, the verdict only on the random books at 3 months", () => {
  const closes = PANEL.labels.map((l) => {
    const leg = LEGS.find((x) => x.label === l)!;
    const at = new Map(Array.from(leg.days, (d, i) => [d, leg.closes[i]] as const));
    return Float64Array.from(PANEL.dates, (d) => at.get(isoToDay(d)) ?? NaN);
  });
  const rows = runStudy({ panel: PANEL, closes, book: { longs: [0, 1], shorts: [2] }, sets: randomSets(PANEL.labels.length, 2, 1, 10, 3) });
  assert.equal(rows.length, RULE.judges.length * 2 * 2 * 2);
  assert.ok(rows.every((r) => (r.verdict !== null) === (r.who === "random" && r.h === 63)));
  assert.ok(rows.every((r) => r.summary.nPass > 0 && r.summary.nFail > 0));
  assert.ok(rows.filter((r) => r.who === "random").every((r) => r.summary.dates > 30), "the random books give a spread most months");
});

test("the page's record: every judge and side, each verdict the rule's own on its halves", async () => {
  const { FINDER_RECORD, finderRecord } = await import("../client/src/lib/bookFinderRecord");
  for (const id of RULE.judges) for (const side of ["short", "long"] as const) {
    const r = finderRecord(id, side);
    assert.ok(r, `${id} ${side}`);
    assert.equal(r!.verdict, verdictOf({ t1: r!.t3a, t2: r!.t3b }), `${id} ${side}`);
    assert.ok(Math.abs(r!.gap3) < 0.5 && r!.passHit3 >= 0 && r!.passHit3 <= 1);
  }
  assert.equal(FINDER_RECORD.pass, RULE.pass);
  assert.equal(finderRecord("nope", "short"), null);
});
