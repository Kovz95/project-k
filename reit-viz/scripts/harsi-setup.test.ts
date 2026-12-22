// Your HARSI pullback (docs/long-short-candidates-plan.md §14.2): the candles are your TradingView script's, the weeks
// are finished ones, each part flips at its edge on both sides, nothing reads a later bar, the server's ten-year trim
// reads what the whole history reads, and the judge's tiles line up with the Book's pairs. Also F4's value for growth,
// Daily Ranks' ninth way of judging (F4b): its reading on any day is the Book's judge asked about that day, and the
// column beside the Rank Matrix's rankings and Vs models' models (F4c), shown and never counted.
// npx tsx --tsconfig tsconfig.json --test scripts/harsi-setup.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { engineReadyNode } from "../server/engine";
import * as C from "@/lib/engine/charts";
import type { OhlcBar } from "@/lib/indicators";
import { periodCandles } from "@/lib/periodCandles";
import { weekNumber } from "@shared/periodBars";
import {
  HARSI_SETUP, PART_KEYS, lastIndexOn, pairInput, readingAt, setupScore, setupSeries, setupWords, singleInput, type SetupSeries,
} from "@/lib/harsiSetup";
import { gridCharts, harsiTile, type HarsiAnswer } from "@/lib/harsiSetupClient";
import { wholeCharts } from "@/lib/bookRatiosRun";
import { HARSI_JUDGE, RATIO_JUDGES, callOf, judgeTf, ratioJudge } from "@/lib/bookRatios";
import { pairIndexOf } from "@/lib/pairRank";
import { HARSI_KEEP_BARS, barsFromColumns, harsiReadings, workbookBars } from "../server/harsiSetup";
import { VFG_THIRD, pctRanks, valueForGrowth, vfgPasses } from "@/lib/valueForGrowth";
import { HARSI_MAX_NAMES, HARSI_METHOD_ID, harsiOwnScores, harsiPairScores, scoresOn } from "@/lib/dailyHarsi";
import { DAILY_METHODS, MAX_NAMES, judgingOf, maxNamesOf, normalizeSetupSpec, setupHash, type DailySetupSpec } from "@/lib/dailyRank";
import { NOT_COUNTED, RM_COLUMNS, buildMatrix, type RMColKey, type RMColumn } from "@/lib/rankMatrix";
import { CONSENSUS, buildRun, consensusCols, pctOf, ranksByModel } from "@/lib/vsModels";
import { HARSI_HIST_YEARS, harsiCellText, harsiCells, histHarsi } from "@/lib/harsiColumn";
import type { RMOhlc } from "@/lib/rankMatrixRun";

before(async () => {
  await engineReadyNode();
  C.chartsEngine(true);
});

/** Weekday bars from 2010, a walk with trending and reverting spells so HARSI swings both ways. */
function walk(n: number, seed0: number, start = Date.UTC(2010, 0, 4)): OhlcBar[] {
  let seed = seed0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out: OhlcBar[] = [];
  let close = 50, day = start, drift = 0;
  while (out.length < n) {
    const wd = new Date(day).getUTCDay();
    if (wd !== 0 && wd !== 6) {
      if (out.length % 120 === 0) drift = (rnd() - 0.45) * 0.004;
      const open = close * (1 + (rnd() - 0.5) * 0.01);
      close = Math.max(1, open * (1 + drift + (rnd() - 0.5) * 0.03));
      const high = Math.max(open, close) * (1 + rnd() * 0.012);
      const low = Math.min(open, close) * (1 - rnd() * 0.012);
      out.push({ time: new Date(day).toISOString().slice(0, 10), open, high, low, close });
    }
    day += 86400000;
  }
  return out;
}

/** The script's calc_harsi, line for line (Pine: ta.rsi is Wilder's RMA seeded with the first `len` changes' mean;
 *  na before it). */
function pineHarsi(bars: readonly OhlcBar[], len = 14, smoothing = 1) {
  const n = bars.length;
  const zrsi = (src: number[]) => {
    const out = new Array<number>(n).fill(NaN);
    let up = 0, dn = 0;
    for (let i = 1; i < n; i++) {
      const d = src[i] - src[i - 1];
      const u = Math.max(d, 0), v = Math.max(-d, 0);
      if (i <= len) {
        up += u; dn += v;
        if (i === len) { up /= len; dn /= len; }
        else continue;
      } else {
        up = (up * (len - 1) + u) / len;
        dn = (dn * (len - 1) + v) / len;
      }
      out[i] = (dn === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / dn)) - 50;
    }
    return out;
  };
  const cR = zrsi(bars.map((b) => b.close)), hR = zrsi(bars.map((b) => b.high)), lR = zrsi(bars.map((b) => b.low));
  const open = new Array<number>(n).fill(NaN), close = new Array<number>(n).fill(NaN);
  const high = new Array<number>(n).fill(NaN), low = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const c = cR[i];
    const o = i > 0 && !Number.isNaN(cR[i - 1]) ? cR[i - 1] : c; // nz(cRSI[1], cRSI)
    const h = Math.max(hR[i], lR[i]), l = Math.min(hR[i], lR[i]);
    close[i] = (o + h + l + c) / 4;
    const prev = i >= smoothing ? open[i - smoothing] : NaN;
    open[i] = Number.isNaN(prev) ? (o + c) / 2 : (open[i - 1] * smoothing + close[i - 1]) / (smoothing + 1);
    high[i] = Math.max(h, Math.max(open[i], close[i]));
    low[i] = Math.min(l, Math.min(open[i], close[i]));
  }
  return { open, close, high, low };
}

test("the HARSI is your script's: the engine's alert-version candles equal calc_harsi once the start has worn off", () => {
  for (const [seed, bars] of [[1, walk(900, 7)], [2, periodCandles(walk(2600, 9), "weekly")]] as const) {
    const pine = pineHarsi(bars);
    const eng = C.harsiAlert(bars, { period: 14, smoothing: 1, maPeriod: 9, maType: "EMA" });
    let checked = 0;
    for (let i = 14 + 60; i < bars.length; i++) {
      for (const k of ["open", "close", "high", "low"] as const) {
        const e = eng[k][i];
        assert.ok(e !== null, `series ${seed} ${k} ${i}: no engine value`);
        assert.ok(Math.abs(e - pine[k][i]) < 1e-9, `series ${seed} ${k} at ${i}: engine ${e}, script ${pine[k][i]}`);
      }
      checked++;
    }
    assert.ok(checked > 300);
  }
});

test("the setup's numbers are the engine's HARSI candles and EMAs, weekly from the one period rule", () => {
  const bars = walk(1500, 21);
  const s = setupSeries(singleInput(bars));
  const weekly = periodCandles(bars, "weekly");
  assert.deepEqual(s.weeks, weekly.map((b) => String(b.time)));
  const d = C.harsiAlert(bars, { period: 14, smoothing: 1, maPeriod: 9, maType: "EMA" });
  const w = C.harsiAlert(weekly, { period: 14, smoothing: 1, maPeriod: 9, maType: "EMA" });
  for (let i = 100; i < bars.length; i += 37) assert.equal(s.dClose[i], d.close[i]);
  for (let k = 30; k < weekly.length; k += 11) {
    assert.equal(s.wClose[k], w.close[k]);
    assert.equal(s.wOpen[k], w.open[k]);
    assert.equal(s.wPrice[k], weekly[k].close);
  }
  const ema = C.emaSeries(weekly.map((b) => b.close), 20);
  assert.equal(s.wEmaSlow[100], ema[100]);
  // Each day's week.
  for (let i = 0; i < bars.length; i += 13) assert.equal(weekNumber(s.weeks[s.weekOf[i]]), weekNumber(s.days[i]));
});

test("only finished weeks count: mid-week reads last week, a week's last day reads that week, the last bar asks", () => {
  const bars = walk(1200, 5);
  const s = setupSeries(singleInput(bars));
  let mid = -1, end = -1;
  for (let i = 400; i < bars.length - 1 && (mid < 0 || end < 0); i++) {
    const same = weekNumber(s.days[i + 1]) === weekNumber(s.days[i]);
    if (same && mid < 0) mid = i;
    if (!same && end < 0) end = i;
  }
  assert.equal(readingAt(s, mid, true)!.week, s.weeks[s.weekOf[mid] - 1]);
  assert.equal(readingAt(s, end, false)!.week, s.weeks[s.weekOf[end]]);
  const last = bars.length - 1;
  assert.equal(readingAt(s, last, true)!.week, s.weeks[s.weekOf[last]]);
  assert.equal(readingAt(s, last, false)!.week, s.weeks[s.weekOf[last] - 1]);
});

/** A hand-made series: `weeks` weekly candles (close, green) and price/EMAs, one daily bar on the last week's Friday. */
function handSeries(wk: { c: number; green: boolean }[], o: { price: number; fast: number[]; slow: number[]; daily: number }): SetupSeries {
  const n = wk.length;
  const weeks = Array.from({ length: n }, (_, k) => new Date(Date.UTC(2020, 0, 3) + k * 7 * 86400000).toISOString().slice(0, 10));
  return {
    days: [weeks[n - 1]],
    dClose: Float64Array.of(o.daily),
    weeks,
    wOpen: Float64Array.from(wk, (x) => (x.green ? x.c - 1 : x.c + 1)),
    wClose: Float64Array.from(wk, (x) => x.c),
    wPrice: Float64Array.from(wk, () => o.price),
    wEmaFast: Float64Array.from(o.fast),
    wEmaSlow: Float64Array.from(o.slow),
    weekOf: Int32Array.of(n - 1),
  };
}

test("each part of the long setup at its edge, and the short as its mirror", () => {
  const H = HARSI_SETUP;
  const flat = (v: number, n: number) => new Array<number>(n).fill(v);
  // 20 weeks: a peak of +peak 5 weeks before, red the week before, green now at +zero.
  const base = (now: number, peak: number, prevGreen: boolean, nowGreen: boolean) => {
    const w = Array.from({ length: 20 }, () => ({ c: 5, green: true }));
    w[14] = { c: peak, green: true };
    w[18] = { c: 3, green: prevGreen };
    w[19] = { c: now, green: nowGreen };
    return w;
  };
  const up = { price: 105, fast: flat(100, 20), slow: flat(100, 20), daily: 0 };
  const r = readingAt(handSeries(base(H.zero, H.peak, false, true), up), 0, true)!;
  assert.deepEqual(r.long.parts, { pulled: true, turning: true, trend: true, daily: true });
  assert.equal(r.long.setup, true);
  assert.equal(setupScore(r), 1);
  assert.equal(callOf(setupScore(r), 1, HARSI_JUDGE.tau, HARSI_JUDGE.confMin), "up");
  // Each edge, one at a time.
  assert.equal(readingAt(handSeries(base(H.zero + 0.01, H.peak, false, true), up), 0, true)!.long.parts.pulled, false);
  assert.equal(readingAt(handSeries(base(-H.zero, H.peak, false, true), up), 0, true)!.long.parts.pulled, true);
  assert.equal(readingAt(handSeries(base(H.zero, H.peak - 0.01, false, true), up), 0, true)!.long.parts.pulled, false);
  assert.equal(readingAt(handSeries(base(H.zero, H.peak, true, true), up), 0, true)!.long.parts.turning, false, "no red in the 2 weeks before");
  assert.equal(readingAt(handSeries(base(H.zero, H.peak, false, false), up), 0, true)!.long.parts.turning, false, "red now");
  const w2 = base(H.zero, H.peak, true, true); w2[17] = { c: 2, green: false };
  assert.equal(readingAt(handSeries(w2, up), 0, true)!.long.otherAgo, 2);
  const w3 = base(H.zero, H.peak, true, true); w3[16] = { c: 2, green: false };
  assert.equal(readingAt(handSeries(w3, up), 0, true)!.long.parts.turning, false, "red 3 weeks before is too long ago");
  // The peak must be within the 13 weeks before.
  const w4 = base(H.zero, 5, false, true); w4[19 - H.peakWeeks] = { c: 30, green: true };
  assert.equal(readingAt(handSeries(w4, up), 0, true)!.long.parts.pulled, true);
  const w5 = base(H.zero, 5, false, true); w5[19 - H.peakWeeks - 1] = { c: 30, green: true };
  assert.equal(readingAt(handSeries(w5, up), 0, true)!.long.parts.pulled, false);
  // Trend: under the 20-week EMA but both EMAs up on 4 weeks before is still a trend; flat and under is not.
  const below = { ...up, price: 95 };
  assert.equal(readingAt(handSeries(base(0, 25, false, true), below), 0, true)!.long.parts.trend, false);
  const rising = { ...below, fast: Array.from({ length: 20 }, (_, k) => 90 + k), slow: Array.from({ length: 20 }, (_, k) => 90 + k * 0.5) };
  assert.equal(readingAt(handSeries(base(0, 25, false, true), rising), 0, true)!.long.parts.trend, true);
  // Daily: at or below 0.
  assert.equal(readingAt(handSeries(base(0, 25, false, true), { ...up, daily: 0.01 }), 0, true)!.long.parts.daily, false);

  // The mirror: a short setup is the long one upside down, and scores −1.
  // −zero now and red, −peak 5 weeks before, green the week before, under a flat 20-week EMA.
  const mirror = base(-H.zero, -H.peak, true, false);
  const down = { price: 95, fast: flat(100, 20), slow: flat(100, 20), daily: 0 };
  const m = readingAt(handSeries(mirror, down), 0, true)!;
  assert.deepEqual(m.short.parts, { pulled: true, turning: true, trend: true, daily: true });
  assert.deepEqual(m.long.parts, { pulled: false, turning: false, trend: false, daily: true }, "a daily at 0 is both sides' edge");
  assert.equal(setupScore(m), -1);
  assert.equal(callOf(setupScore(m), 1, HARSI_JUDGE.tau, HARSI_JUDGE.confMin), "down");
  // Three parts of four is unclear.
  const three = readingAt(handSeries(base(H.zero, H.peak, false, true), { ...up, daily: 5 }), 0, true)!;
  assert.equal(setupScore(three), 0.75);
  assert.equal(callOf(setupScore(three), 1, HARSI_JUDGE.tau, HARSI_JUDGE.confMin), "unclear");
  // The words mark each part.
  const words = setupWords(three, "long");
  assert.equal(words.length, PART_KEYS.length);
  assert.deepEqual(words.map((x) => x[0]), ["✓", "✓", "✓", "✗"]);
});

test("nothing reads a later bar: a reading on the whole series equals the one on the bars up to it", () => {
  const bars = walk(1400, 33);
  for (const [name, input, cut] of [
    ["name", singleInput(bars), (i: number) => singleInput(bars.slice(0, i + 1))],
    ["pair", pairInput(bars, walk(1400, 34)), (i: number) => pairInput(bars.slice(0, i + 1), walk(1400, 34).slice(0, i + 1))],
  ] as const) {
    const s = setupSeries(input);
    let compared = 0;
    for (let i = 500; i < s.days.length - 1; i += 29) {
      const done = weekNumber(s.days[i + 1]) !== weekNumber(s.days[i]);
      const full = readingAt(s, i, true);
      const c = setupSeries(cut(i));
      const part = readingAt(c, c.days.length - 1, done);
      assert.deepEqual(part, full, `${name} at ${s.days[i]}`);
      compared++;
    }
    assert.ok(compared > 20);
  }
});

test("the server's ten-year trim reads what the whole history reads", () => {
  const bars = walk(HARSI_KEEP_BARS + 1600, 41);
  const whole = setupSeries(singleInput(bars));
  const trimmed = setupSeries(singleInput(bars.slice(-HARSI_KEEP_BARS)));
  const a = readingAt(whole, whole.days.length - 1, true)!, b = readingAt(trimmed, trimmed.days.length - 1, true)!;
  for (const k of ["wHarsi", "dHarsi", "emaFast", "emaSlow", "emaFastBefore", "emaSlowBefore"] as const) {
    assert.ok(Math.abs(a[k] - b[k]) <= 1e-9 * Math.max(1, Math.abs(a[k])), `${k}: ${a[k]} vs ${b[k]}`);
  }
  assert.deepEqual([a.long.parts, a.short.parts], [b.long.parts, b.short.parts]);
});

test("the server reads each chart once a name, cuts at the day, and says what it couldn't read", async () => {
  const A = walk(1300, 51), B = walk(1300, 52);
  const asked: string[] = [];
  const barsOf = async (t: string) => {
    asked.push(t);
    if (t === "A") return A;
    if (t === "B") return B;
    throw new Error(`no prices for ${t}`);
  };
  const asOf = A[1000].time as string;
  const out = await harsiReadings([["A"], ["A", "B"], ["B", "A"], ["A", "X"]], asOf, barsOf, "2026-12-22");
  assert.deepEqual(asked.sort(), ["A", "B", "X"]);
  assert.equal(out[0].bars, 1001);
  assert.equal(out[0].reading!.day, asOf);
  const ab = setupSeries(pairInput(A.slice(0, 1001), B.slice(0, 1001)));
  const done = weekNumber(A[1001].time as string) !== weekNumber(asOf);
  assert.deepEqual(out[1].reading, readingAt(ab, ab.days.length - 1, done));
  // B ÷ A is its own chart (the reciprocal candles), read on the same days.
  const ba = setupSeries(pairInput(B.slice(0, 1001), A.slice(0, 1001)));
  assert.deepEqual(out[2].reading, readingAt(ba, ba.days.length - 1, done));
  assert.equal(out[2].bars, out[1].bars);
  assert.equal(out[3].reading, null);
  assert.match(out[3].error ?? "", /no prices for X/);
});

test("the server's bars: a price answer's columns, and a workbook record's run-length series", () => {
  const b = barsFromColumns({ dates: ["2026-01-02", "2026-01-05", "2026-01-06"], opens: [1, NaN, 3], highs: [2, 2, 4], lows: [0.5, 1, 2], closes: [1.5, NaN, 3.5] });
  assert.deepEqual(b, [
    { time: "2026-01-02", open: 1, high: 2, low: 0.5, close: 1.5 },
    { time: "2026-01-06", open: 3, high: 4, low: 2, close: 3.5 },
  ]);
  const dates = ["d0", "d1", "d2", "d3", "d4"];
  const w = workbookBars({ close: ["~2", 10, 11, null], open: ["~2", 9.5], high: ["~3", 12], low: [] }, dates);
  assert.deepEqual(w, [
    { time: "d2", open: 9.5, high: 10, low: 10, close: 10 },
    { time: "d3", open: 11, high: 12, low: 11, close: 11 },
  ]);
});

test("the judge: listed for the Book, no timeframe, and its tiles in the Book's pair order", () => {
  assert.ok(RATIO_JUDGES.some((j) => j.id === "harsi"));
  assert.equal(ratioJudge("harsi").kind, "harsi");
  assert.equal(judgeTf(HARSI_JUDGE, "weekly"), "daily");
  assert.equal(judgeTf(ratioJudge("trend"), "weekly"), "weekly");
  // Grid order: long i × S + short j (tilePayload).
  const g = gridCharts(["L1", "L2"], ["S1", "S2", "S3"]);
  assert.deepEqual(g[1 * 3 + 2], ["L2", "S3"]);
  // Whole-book order: pairIndexOf(n, i, j), lower over higher.
  const names = ["a", "b", "c", "d"];
  const w = wholeCharts(names);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.deepEqual(w[pairIndexOf(4, i, j)], [names[i], names[j]]);
  // The tile: score in quarters, no confidence without a reading.
  const reading = readingAt(handSeries(Array.from({ length: 20 }, (_, k) => ({ c: k === 14 ? 25 : k === 18 ? 3 : 0, green: k !== 18 })), { price: 105, fast: new Array(20).fill(100), slow: new Array(20).fill(100), daily: -5 }), 0, true);
  const answers: HarsiAnswer[] = [{ reading, bars: 900 }, { reading: null, bars: 0, error: "no prices" }];
  const t = harsiTile([["A", "B"], ["A", "C"]], answers);
  assert.equal(t.s[0], 1);
  assert.equal(t.conf[0], 1);
  assert.equal(t.conf[1], 0);
  assert.equal(t.bars[0], 900);
  assert.match(t.whys[0], /In your HARSI pullback setup for A ÷ B going up/);
  assert.match(t.whys[1], /no HARSI reading \(no prices\)/);
});

test("value for growth: both readings ranked the cheap way, averaged, ranked again; thirds for the filter", () => {
  const r = pctRanks([["a", 1], ["b", 2], ["c", 2], ["d", 4]]);
  assert.deepEqual([r.get("a"), r.get("b"), r.get("c"), r.get("d")], [0, 50, 50, 100]);
  assert.equal(pctRanks([["x", 3]]).get("x"), 50);
  // a: high yield + growth and low PEG = cheapest; d: the reverse.
  const v = valueForGrowth(["a", "b", "c", "d", "e"], { a: 12, b: 9, c: 8, d: 5 }, { a: 0.8, b: 1.2, c: 1.1, d: 3, e: 2 });
  assert.equal(v.get("a")!.pct, 100);
  assert.equal(v.get("d")!.pct, 0);
  assert.equal(v.get("e")!.yieldGrowth, undefined, "e has a PEG only");
  assert.ok(v.has("e"));
  assert.equal(vfgPasses(v.get("a"), "long"), true);
  assert.equal(vfgPasses(v.get("a"), "short"), false);
  assert.equal(vfgPasses(v.get("d"), "short"), true);
  assert.equal(vfgPasses(undefined, "long"), false);
  assert.equal(vfgPasses({ pct: 100 - VFG_THIRD }, "long"), true);
  assert.equal(vfgPasses({ pct: 100 - VFG_THIRD - 0.1 }, "long"), false);
  assert.equal(lastIndexOn(["2026-01-02", "2026-01-05"], "2026-01-04"), 0);
  assert.equal(lastIndexOn(["2026-01-02"], "2026-01-01"), -1);
});

test("the test's rule: week-ends with room after, rank correlation with ties, the verdict's floor, a small run", async () => {
  const { HARSI_RULE, harsiVerdict, runHarsiStudy, spearman, summarizeSeries, weekEnds } = await import("./harsiSetupStudy");
  const days = walk(400, 3).map((b) => String(b.time));
  const ends = weekEnds(days, 63);
  assert.ok(ends.length > 50);
  for (const t of ends) {
    assert.notEqual(weekNumber(days[t + 1]), weekNumber(days[t]));
    assert.ok(t + 63 + 1 < days.length);
  }
  assert.equal(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]), 1);
  assert.equal(spearman([1, 1, 1, 1, 1], [1, 2, 3, 4, 5]), null);
  // Average ranks 0.5, 0.5, 2.5, 2.5, 4 against 4..0: −9 ÷ √90.
  assert.ok(Math.abs(spearman([1, 1, 2, 2, 3], [5, 4, 3, 2, 1])! + 9 / Math.sqrt(90)) < 1e-12);
  const few = summarizeSeries(["a", "b"], [0.1, 0.2], 4, 2, 2);
  assert.equal(harsiVerdict(few), "too rare to test");
  const many = Array.from({ length: HARSI_RULE.minDates }, (_, i) => 0.01 + (i % 3) * 0.001);
  assert.equal(harsiVerdict(summarizeSeries(many.map(String), many, 4)), "has worked");
  const names = Array.from({ length: 12 }, (_, i) => `N${i}`);
  const bars = names.map((_, i) => walk(1300, 100 + i));
  const res = runHarsiStudy({ dates: bars[0].map((b) => String(b.time)), names, bars, pairs: false });
  assert.equal(res.rows.length, 2 * 2 * 2);
  assert.ok(res.dates > 100);
  assert.equal(res.ic.length, 2);
  for (const r of res.rows) assert.equal(r.verdict !== null, r.which === "setup" && r.h === 63);
});

test("the page's record follows the rule from its own numbers (run 50942763529)", async () => {
  const { HARSI_RECORD } = await import("@/lib/harsiSetupRecord");
  const { harsiVerdict } = await import("./harsiSetupStudy");
  for (const k of ["pairsLong", "pairsShort", "namesLong", "namesShort"] as const) {
    const r = HARSI_RECORD[k];
    const v = harsiVerdict({ dates: r.dates, t1: r.t3a, t2: r.t3b } as Parameters<typeof harsiVerdict>[0]);
    assert.equal(v, r.verdict, k);
  }
});

// ── Daily Ranks (F4b, plan §14.4) ────────────────────────────────────────────────────────────────────────────────────

test("Daily Ranks reads each chart on each day as the Book's judge asked about that day reads it", async () => {
  // Three names, one stopping early (a stale name), read on mid-week days, week ends, and days after its last bar.
  const A = walk(900, 61), B = walk(900, 62), Cn = walk(760, 63);
  const bars: Record<string, OhlcBar[]> = { A, B, C: Cn };
  const barsOf = async (t: string) => bars[t];
  const days = [300, 301, 302, 303, 304, 520, 640, 757, 758, 759, 780, 820, 899].map((i) => A[i].time as string);
  const charts: string[][] = [["A"], ["B"], ["C"], ["A", "B"], ["A", "C"], ["B", "C"]];
  const series = charts.map((c) => setupSeries(c.length === 1 ? singleInput(bars[c[0]]) : pairInput(bars[c[0]], bars[c[1]])));
  let read = 0, setups = 0;
  for (let k = 0; k < days.length; k++) {
    const book = await harsiReadings(charts, days[k], barsOf, "2026-12-22");
    charts.forEach((c, q) => {
      const mine = scoresOn(series[q], days, c.join("/"))[k];
      const theirs = setupScore(book[q].reading);
      assert.ok(Object.is(mine, theirs) || mine === theirs, `${c.join("/")} on ${days[k]}: ${mine} vs ${theirs}`);
      if (mine === mine) { read++; if (Math.abs(mine) === 1) setups++; }
    });
  }
  assert.ok(read > 60, `read ${read}`);
  // A day before a chart has a week of HARSI has no reading.
  assert.ok(Number.isNaN(scoresOn(series[0], [A[20].time as string], "A")[0]));
  void setups;
});

test("Daily Ranks' pair verdicts: Pair Rank's order, one chart a pair whatever the names' order, unread without candles", () => {
  const names = ["A", "B", "C", "D"];
  const bars = [walk(700, 71), walk(700, 72), null, walk(700, 74)];
  const days = [400, 500, 699].map((i) => bars[0]![i].time as string);
  const v = harsiPairScores(names, bars, days);
  assert.equal(v.s.length, 3);
  assert.equal(v.s[0].length, 6);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const p = pairIndexOf(4, i, j);
    if (!bars[i] || !bars[j]) { for (let k = 0; k < 3; k++) { assert.equal(v.conf[k][p], 0); assert.equal(v.s[k][p], 0); } continue; }
    const want = scoresOn(setupSeries(pairInput(bars[i]!, bars[j]!)), days, `${names[i]}/${names[j]}`);
    for (let k = 0; k < 3; k++) {
      assert.equal(v.conf[k][p], want[k] === want[k] ? 1 : 0);
      if (want[k] === want[k]) assert.equal(v.s[k][p], Math.fround(want[k]));
    }
  }
  // The names the other way round: each pair is read on the same chart (A ÷ B, not B ÷ A) and turned over.
  const back = harsiPairScores([...names].reverse(), [...bars].reverse(), days);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const p = pairIndexOf(4, i, j), q = pairIndexOf(4, 3 - j, 3 - i);
    for (let k = 0; k < 3; k++) {
      assert.equal(back.conf[k][q], v.conf[k][p]);
      if (v.conf[k][p]) assert.equal(back.s[k][q], -v.s[k][p]);
    }
  }
  const own = harsiOwnScores(names, bars, days);
  assert.equal(own.length, 3);
  for (let k = 0; k < 3; k++) {
    assert.equal(own[k][2], null);
    const want = scoresOn(setupSeries(singleInput(bars[0]!)), days, "A")[k];
    assert.equal(own[k][0], want === want ? 100 * want : null);
    for (const x of own[k]) if (x !== null) assert.ok([-100, -75, -50, -25, 0, 25, 50, 75, 100].includes(x));
  }
});

test("Daily Ranks lists your HARSI pullback as a ninth way: its own history, at most 200 names, its own test said", () => {
  const spec = (id: string): DailySetupSpec => ({ group: { kind: "workbook" }, groupLabel: "x", judging: judgingOf(DAILY_METHODS.find((m) => m.id === id)!), within: null, smooth: 5 });
  // The eight earlier ways keep their stretches of history: their hashes are as they were before the ninth.
  const before: Record<string, string> = {
    trend: "bec27a3e", breakout: "716832f9", reversion: "145dcc01", valhist: "7c53152c",
    cheap: "e029d0ce", revisions: "be38b536", strengthrev: "2e03e823", balanced: "606f95ed",
  };
  for (const [id, h] of Object.entries(before)) assert.equal(setupHash(spec(id)), h, id);
  const h = setupHash(spec(HARSI_METHOD_ID));
  assert.ok(!Object.values(before).includes(h));
  assert.equal(DAILY_METHODS.length, 9);
  const m = DAILY_METHODS.find((x) => x.id === HARSI_METHOD_ID)!;
  assert.equal(m.label, HARSI_JUDGE.label);
  assert.deepEqual(m.specs, []);
  // Daily Ranks' own test, as the eight took it (run 50948662403): under 2 both ways.
  assert.deepEqual(m.tested, { t21: 1.03, t63: 0.24, span: "Dec 2016 to Nov 2026" });
  assert.ok(DAILY_METHODS.every((x) => x.tested.t21 < 2 && x.tested.t63 < 2));
  assert.match(m.testedText ?? "", /no record either way/);
  assert.equal(maxNamesOf({ id: HARSI_METHOD_ID }), HARSI_MAX_NAMES);
  assert.equal(maxNamesOf({ id: "trend" }), MAX_NAMES);
  // Saved and read back, it is still the method (no judges of its own is not an error), and the same stretch.
  const back = normalizeSetupSpec(JSON.parse(JSON.stringify(spec(HARSI_METHOD_ID))));
  assert.ok("spec" in back);
  assert.equal(back.spec.judging.id, HARSI_METHOD_ID);
  assert.equal(setupHash(back.spec), h);
});

test("Weekly Ranks and the Rank Matrix show your HARSI pullback beside the models, and never count it", () => {
  const c = RM_COLUMNS.find((x) => x.k === "harsi")!;
  assert.ok(c && c.directional);
  assert.equal(c.label, HARSI_JUDGE.label);
  assert.deepEqual([...NOT_COUNTED], ["harsi"]);
  assert.deepEqual(consensusCols(RM_COLUMNS.map((x) => x.k)), RM_COLUMNS.map((x) => x.k).filter((k) => k !== "level" && k !== "harsi"));
  const col = (k: RMColKey, vals: Record<string, number>): RMColumn => ({ k, cells: new Map(Object.entries(vals).map(([t, v]) => [t, { v, text: "" }])), t: null, tNote: "", missing: 0 });
  const names = ["A", "B", "C", "D", "E", "F"];
  const models = [
    col("strength", { A: 6, B: 5, C: 4, D: 3, E: 2, F: 1 }),
    col("pca", { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 }),
    col("signal", { A: 6, B: 5, C: 4, D: 3, E: 2 }),
  ];
  // A HARSI column that reverses every model: were it counted, every consensus and Agreement would move.
  const harsi = col("harsi", { A: -1, B: -0.5, C: 0, D: 0.25, E: 0.5, F: 1 });
  const without = buildRun(names, models, "2026-12-21", "bloomberg", "live", "t");
  const withIt = buildRun(names, [...models, harsi], "2026-12-21", "bloomberg", "live", "t");
  assert.deepEqual(withIt.cols, ["strength", "pca", "signal", "harsi"]);
  for (const t of names) assert.equal(pctOf(withIt, t, CONSENSUS), pctOf(without, t, CONSENSUS), t);
  assert.equal(pctOf(withIt, "F", "harsi"), 100);
  assert.equal(ranksByModel(names, withIt).get("harsi")!.get("F"), 1);
  const m0 = buildMatrix(names, models), m1 = buildMatrix(names, [...models, harsi]);
  for (let i = 0; i < names.length; i++) {
    assert.equal(m1[i].agreement, m0[i].agreement);
    assert.deepEqual(m1[i].split, m0[i].split);
    assert.equal(m1[i].have, m0[i].have);
    assert.ok(m1[i].cells.harsi);
  }
});

test("the column's cells are the Book's route's readings; its history is each finished month's last day, read as Daily Ranks reads it", async () => {
  const r = (long: number, short: number, ls = false, ss = false) => ({ long: { met: long, setup: ls }, short: { met: short, setup: ss } }) as any;
  assert.equal(harsiCellText(r(4, 0, true)), "your long setup");
  assert.equal(harsiCellText(r(0, 4, false, true)), "your short setup");
  assert.equal(harsiCellText(r(0, 0)), "no part of either side");
  assert.equal(harsiCellText(r(2, 1)), "2 of 4 long parts");
  assert.equal(harsiCellText(r(1, 3)), "3 of 4 short parts");
  const bars = walk(900, 81);
  const s = setupSeries(singleInput(bars));
  const days = bars.map((b) => b.time as string);
  const reading = readingAt(s, days.length - 1, true)!;
  const answers: HarsiAnswer[] = [{ reading, bars: 900 }, { reading: null, bars: 0, error: "no bars" }];
  const cells = harsiCells(["A", "B"], answers);
  assert.deepEqual([...cells.keys()], ["A"]);
  assert.equal(cells.get("A")!.v, setupScore(reading));
  assert.equal(cells.get("A")!.text, harsiCellText(reading));
  assert.equal(harsiCells(["A"], null).size, 0);
  // The history on research bars: one value per finished month, its last day's reading, the newest month left out.
  const ohlc = (b: OhlcBar[]): RMOhlc => ({ dates: b.map((x) => x.time as string), opens: b.map((x) => x.open), highs: b.map((x) => x.high), lows: b.map((x) => x.low), closes: b.map((x) => x.close), adj: b.map((x) => x.close) });
  const short = walk(120, 82);
  const px = new Map<string, RMOhlc>([["A", ohlc(bars)], ["S", ohlc(short)]]);
  const h = await histHarsi(px, HARSI_HIST_YEARS);
  const lastYm = days[days.length - 1].slice(0, 7);
  const ends = days.filter((d, i) => (i === days.length - 1 || days[i + 1].slice(0, 7) !== d.slice(0, 7)) && d.slice(0, 7) < lastYm);
  const want = scoresOn(s, ends, "A");
  let read = 0;
  ends.forEach((d, j) => {
    const v = h.get(d.slice(0, 7))?.get("A");
    if (want[j] === want[j]) { assert.equal(v, want[j], d); read++; } else assert.equal(v, undefined, d);
  });
  assert.ok(read > 20, `${read} month-ends read`);
  assert.ok(![...h.keys()].some((ym) => ym >= lastYm));
  // A short name is read wherever its own reading is (each name on its own month-ends).
  const sd = short.map((b) => b.time as string), sLast = sd[sd.length - 1].slice(0, 7);
  const sEnds = sd.filter((d, i) => (i === sd.length - 1 || sd[i + 1].slice(0, 7) !== d.slice(0, 7)) && d.slice(0, 7) < sLast);
  const sWant = scoresOn(setupSeries(singleInput(short)), sEnds, "S");
  sEnds.forEach((d, j) => assert.equal(h.get(d.slice(0, 7))?.get("S"), sWant[j] === sWant[j] ? sWant[j] : undefined, d));
  const two = await histHarsi(px, 2);
  // Two years: A's newest 24 finished months, the same values.
  const aTwo = [...two].filter(([, m]) => m.has("A")).map(([ym]) => ym).sort();
  assert.deepEqual(aTwo, [...h].filter(([, m]) => m.has("A")).map(([ym]) => ym).sort().slice(-24));
  assert.equal((await histHarsi(px, HARSI_HIST_YEARS, () => true)).size, 0);
});
