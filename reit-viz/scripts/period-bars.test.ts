// The one period rule (docs/one-price-source-plan.md step 7): viz's weekly and monthly bars are the alert database's.
// shared/periodBars.ts is a copy of stockalert/calendar/period_bars.go, held to the bars Go wrote into
// stockalert/calendar/testdata/period_bars.json (the three Go writers are held to the same file), and every viz
// resampler groups and aggregates through it.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/period-bars.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  dayNumber, fridayOfDay, monthNumber, monthOfDay, periodBars, periodRanges, periodRangesOfDays, storePeriodBars,
  weekEndingFriday, weekNumber, weekOfDay, type PeriodFreq,
} from "../shared/periodBars";
import { downsampleOhlc, periodKey } from "@/lib/chartFrequency";
import { resampleIndicatorBars } from "@/lib/indicatorRegistry";
import { weeklyDownsample, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { monthlyBarsFromDaily, weeklyBarsFromDaily } from "@/lib/completedWeeks";
import { monthKey, weekKey } from "@/lib/pairRank";
import { weeklyCloses } from "@/lib/directionRank";
import { periodCandles } from "@/lib/periodCandles";
import { ratioCandles, ratioCandlesAt } from "@/lib/ratioCandles";
import type { OhlcBar } from "@/lib/indicators";
import { comparePeriods } from "../server/bars/periodsCheck";
import { dayOf, seriesOf } from "../server/bars/format";

const ROOT = path.resolve(import.meta.dirname, "..");
const src = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");

type FixtureBar = { date: string; open: number; high: number; low: number; close: number; volume: number };
const fixture: { cases: { name: string; days: FixtureBar[]; weekly: FixtureBar[]; monthly: FixtureBar[] }[] } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "..", "stockalert", "calendar", "testdata", "period_bars.json"), "utf8"),
);

test("the rule is Go's: every case of the fixture, weekly and monthly", () => {
  assert.ok(fixture.cases.length >= 8);
  for (const c of fixture.cases) {
    for (const freq of ["weekly", "monthly"] as const) {
      const got = storePeriodBars(c.days, freq).map((p) => ({ date: p.end, open: p.open, high: p.high, low: p.low, close: p.close, volume: p.volume }));
      assert.deepEqual(got, c[freq], `${c.name} (${freq})`);
    }
  }
});

test("dates: weeks run Monday to Sunday and are stamped Friday; a day that doesn't exist is no date", () => {
  assert.equal(weekEndingFriday("2026-11-08"), "2026-11-06"); // Muhurat Sunday joins the week it ends
  assert.equal(weekEndingFriday("2026-11-09"), "2026-11-13");
  assert.equal(weekEndingFriday("2026-04-02"), "2026-04-03"); // Good Friday's week
  assert.equal(weekNumber("2026-11-02"), weekNumber("2026-11-08"));
  assert.notEqual(weekNumber("2026-11-08"), weekNumber("2026-11-09"));
  assert.equal(monthNumber("2026-12-19"), 2026 * 12 + 11);
  for (const bad of ["2026-02-30", "2026-13-01", "2026-06-3x", "", "20261219"]) assert.ok(Number.isNaN(dayNumber(bad)), bad);
  assert.equal(dayNumber("2024-02-29"), Date.UTC(2024, 1, 29) / 86_400_000);
  assert.equal(dayNumber("2026-12-19T14:00:00Z"), dayNumber("2026-12-19"));
  // The day-number path (the store's copy holds days) gives the same numbers, 1960 to 2060.
  const all: string[] = [];
  for (let d = Date.UTC(1960, 0, 1); d < Date.UTC(2060, 0, 1); d += 86_400_000) {
    const iso = new Date(d).toISOString().slice(0, 10), day = d / 86_400_000;
    all.push(iso);
    assert.equal(dayNumber(iso), day);
    if (weekOfDay(day) !== weekNumber(iso) || monthOfDay(day) !== monthNumber(iso) || new Date(fridayOfDay(day) * 86_400_000).toISOString().slice(0, 10) !== weekEndingFriday(iso)) {
      assert.fail(`day path differs on ${iso}`);
    }
  }
  for (const freq of ["weekly", "monthly"] as const) {
    assert.deepEqual(periodRangesOfDays(all.map(dayNumber), freq), periodRanges(all, freq));
  }
});

/** Daily bars from a fixed seed: gaps, a weekend session now and then (India, crypto), the odd 0 low. */
function series(seed: number, n: number, from = "2023-01-02"): FixtureBar[] {
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 8) / (1 << 24);
  const out: FixtureBar[] = [];
  let price = 50;
  for (let i = 0; out.length < n; i++) {
    const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000);
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    if ((weekend && rnd() > 0.08) || (!weekend && rnd() < 0.05)) continue;
    price *= 1 + (rnd() - 0.5) * 0.05;
    const open = price * (1 + (rnd() - 0.5) * 0.01);
    out.push({
      date: d.toISOString().slice(0, 10),
      open,
      high: Math.max(open, price) * (1 + rnd() * 0.01),
      low: rnd() < 0.03 ? 0 : Math.min(open, price) * (1 - rnd() * 0.01),
      close: price,
      volume: Math.floor(rnd() * 1e6),
    });
  }
  return out;
}

const cols = (days: FixtureBar[]) => ({
  dates: days.map((d) => d.date), opens: days.map((d) => d.open), highs: days.map((d) => d.high),
  lows: days.map((d) => d.low), closes: days.map((d) => d.close), volumes: days.map((d) => d.volume),
});
const candles = (days: FixtureBar[]): OhlcBar[] => days.map((d) => ({ time: d.date, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume }));
const drawn = (days: FixtureBar[], freq: PeriodFreq) =>
  periodBars(cols(days), freq).map((p) => ({ time: p.last, open: p.open, high: p.high, low: p.low, close: p.close, volume: p.volume }));

test("Charts' frequency switch and the indicator registry's resampler are the rule", () => {
  for (const seed of [1, 2, 3]) {
    const days = series(seed, 700);
    for (const freq of ["weekly", "monthly"] as const) {
      assert.deepEqual(downsampleOhlc(candles(days), freq), drawn(days, freq), `downsampleOhlc ${freq} ${seed}`);
      assert.deepEqual(resampleIndicatorBars(candles(days), freq), drawn(days, freq), `resampleIndicatorBars ${freq} ${seed}`);
    }
    // periodKey groups as the rule does.
    for (let i = 1; i < days.length; i++) {
      const [a, b] = [days[i - 1].date, days[i].date];
      assert.equal(periodKey(a, "weekly") === periodKey(b, "weekly"), weekNumber(a) === weekNumber(b), `${a} ${b}`);
    }
  }
  // Bars without a volume stay without one; a period whose last day has none has none.
  const days = series(4, 60).map(({ volume: _v, ...d }) => d);
  const noVol = downsampleOhlc(days.map((d) => ({ time: d.date, open: d.open, high: d.high, low: d.low, close: d.close })), "weekly");
  assert.ok(noVol.every((b) => b.volume === undefined));
});

test("weeklyDownsample (both forms) and completedWeeks are the rule", () => {
  for (const seed of [5, 6]) {
    const days = series(seed, 600), c = cols(days);
    for (const freq of ["weekly", "monthly"] as const) {
      const rule = periodBars(c, freq);
      const w = weeklyDownsample({ ...c, adjCloses: c.closes.map((x) => x * 0.9) }, freq);
      assert.deepEqual(w.dates, rule.map((p) => p.last));
      assert.deepEqual(w.opens, rule.map((p) => p.open));
      assert.deepEqual(w.highs, rule.map((p) => p.high));
      assert.deepEqual(w.lows, rule.map((p) => p.low));
      assert.deepEqual(w.closes, rule.map((p) => p.close));
      assert.deepEqual(w.adjCloses, rule.map((p) => p.close * 0.9));
      assert.deepEqual(w.volumes, rule.map((p) => p.volume));
      assert.deepEqual(w.dailyIndexMap, rule.map((p) => p.lastIndex));
      const fromBars = weeklyDownsample(days.map((d) => ({ ...d })), freq);
      assert.deepEqual(fromBars.highs, w.highs);
      const prices = weeklyDownsamplePrices(c.closes, c.dates, freq);
      assert.deepEqual(prices.weekIndex, rule.map((p) => p.lastIndex));
      const cw = (freq === "weekly" ? weeklyBarsFromDaily : monthlyBarsFromDaily)(c.dates, c.closes, c.highs, c.lows);
      assert.deepEqual(cw.closes, rule.map((p) => p.close));
      assert.deepEqual(cw.highs, rule.map((p) => p.high));
      assert.deepEqual(cw.lows, rule.map((p) => p.low));
      assert.deepEqual(cw.weekOfBar, c.dates.map((_, i) => rule.findIndex((p) => p.first <= i && i <= p.lastIndex)));
    }
    // A weekend session is in the week it ends, never a week of its own (weeklyDownsample split it off at Friday).
    const sunday = days.findIndex((d) => new Date(`${d.date}T00:00:00Z`).getUTCDay() === 0);
    assert.ok(sunday > 0, "the series has a Sunday session");
    const w = weeklyDownsample(c, "weekly");
    const k = w.dailyIndexMap.indexOf(sunday);
    if (k >= 0 && sunday > 0 && weekNumber(days[sunday - 1].date) === weekNumber(days[sunday].date)) {
      assert.ok(k === 0 || w.dailyIndexMap[k - 1] < sunday - 1, "the Sunday shares its week with the days before it");
    }
  }
});

test("Pair Rank's and Direction Ranks' keys are the rule's numbers", () => {
  for (const d of series(7, 900, "1999-12-27")) {
    assert.equal(weekKey(d.date), weekNumber(d.date));
    assert.equal(monthKey(d.date), monthNumber(d.date));
  }
  const days = series(8, 200), c = cols(days);
  const rule = periodRanges(c.dates, "weekly");
  const through = "2099-01-01"; // every week finished
  assert.deepEqual(weeklyCloses(c.dates, c.closes, through).dates, rule.end.map((e) => c.dates[e]));
});

test("a pair's legs are each the rule's periods, divided", () => {
  // No 0 lows here: a day the second leg can't divide by is left out of both legs (pair-candles tests that).
  const full = (days: FixtureBar[]) => candles(days.map((d) => ({ ...d, low: d.low || Math.min(d.open, d.close) })));
  const a = full(series(9, 300)), b = full(series(10, 300));
  const shared = new Set(b.map((x) => x.time));
  const aa = a.filter((x) => shared.has(String(x.time))), bb = b.filter((x) => aa.some((y) => y.time === x.time));
  for (const freq of ["weekly", "monthly"] as const) {
    const strip = (bars: OhlcBar[]) => bars.map(({ volume: _v, ...x }) => x);
    assert.deepEqual(ratioCandlesAt({ a: aa, b: bb }, freq), ratioCandles(strip(periodCandles(aa, freq)), strip(periodCandles(bb, freq))));
  }
});

test("the prod check (server/bars/periodsCheck.ts): the store's bars as Go writes them agree; old lows are named", () => {
  const asSeries = (kind: "daily" | "weekly" | "monthly", bars: FixtureBar[]) =>
    seriesOf(kind, bars.map((b) => dayOf(b.date)), [bars.map((b) => b.open), bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), bars.map((b) => b.volume)]);
  for (const c of fixture.cases) {
    const ok = c.days.filter((d) => Number.isFinite(dayNumber(d.date)) && d.date.length === 10).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const freq of ["weekly", "monthly"] as const) {
      const r = comparePeriods(asSeries("daily", ok), asSeries(freq, c[freq]), freq);
      assert.equal(r.compared, c[freq].length, `${c.name} ${freq}`);
      assert.equal(r.equal, r.compared, `${c.name} ${freq}: ${JSON.stringify(r)}`);
      assert.equal(r.stampDiffer + r.storeBefore + r.storeOnly + r.ruleOnlyInside + r.ruleOnlyAfter + r.forming, 0);
    }
  }
  // The 0-low case as the old rules wrote it: week 1 (lows 0, 9.5, 9.8) and week 3 (9.7, 9.4, 0) by the plain
  // minimum, 0; week 2 (9.6, 0, 9.9) by the worker's, whose 0 gave way to the next day's low, 9.9; the last week
  // left unwritten (the week in progress). The rule gives 9.5, 9.6 and 9.4.
  const zero = fixture.cases.find((c) => c.name.startsWith("a 0 low"))!;
  assert.deepEqual(zero.weekly.slice(0, 3).map((w) => w.low), [9.5, 9.6, 9.4]);
  const old = zero.weekly.map((w, i) => (i === 1 ? { ...w, low: 9.9 } : { ...w, low: 0 }));
  const r = comparePeriods(asSeries("daily", zero.days), asSeries("weekly", old.slice(0, 3)), "weekly");
  assert.deepEqual([r.compared, r.equal, r.differ, r.fields.low, r.fields.close], [3, 0, 3, 3, 0]);
  assert.deepEqual(r.lowOld, { plainMin: 2, workerRule: 1, neither: 0 });
  assert.deepEqual([r.ruleOnlyAfter, r.behind], [1, 0]);
  // On 2026-12-30 that week is the one forming: not after, not behind.
  const f = comparePeriods(asSeries("daily", zero.days), asSeries("weekly", old.slice(0, 3)), "weekly", dayOf("2026-12-30"));
  assert.deepEqual([f.ruleOnlyAfter, f.forming, f.behind], [0, 1, 0]);
  // Two finished weeks unwritten are behind.
  const b = comparePeriods(asSeries("daily", zero.days), asSeries("weekly", zero.weekly.slice(0, 2)), "weekly", dayOf("2027-01-04"));
  assert.deepEqual([b.ruleOnlyAfter, b.forming, b.behind], [2, 0, 1]);
  assert.deepEqual([r.fieldSets, r.byYear.differ], [{ low: 3 }, { "2026": 3 }]);
  // A close the dailies no longer give (FMP revised a day after the week was written), and a gap.
  const moved = zero.weekly.map((w, i) => (i === 1 ? { ...w, close: w.close + 1 } : w)).filter((_, i) => i !== 2);
  const m = comparePeriods(asSeries("daily", zero.days), asSeries("weekly", moved), "weekly");
  assert.deepEqual([m.differ, m.fields.close, m.ruleOnlyInside, m.ruleOnlyAfter], [1, 1, 1, 0]);
  assert.deepEqual([m.fieldSets, m.byYear.ruleOnlyInside, m.byYear.storeOnly], [{ close: 1 }, { "2026": 1 }, {}]);
  // A stored week before the first daily bar is apart; one inside whose days are gone is counted by its year.
  const extra = [{ date: "2019-06-07", open: 1, high: 1, low: 1, close: 1, volume: 1 }, ...zero.weekly];
  const x = comparePeriods(asSeries("daily", zero.days), asSeries("weekly", extra), "weekly");
  assert.deepEqual([x.storeBefore, x.storeOnly, x.equal], [1, 0, zero.weekly.length]);
  const gone = zero.days.filter((d) => d.date < "2026-12-14" || d.date > "2026-12-20");
  const y = comparePeriods(asSeries("daily", gone), asSeries("weekly", zero.weekly), "weekly");
  assert.deepEqual([y.storeBefore, y.storeOnly, y.byYear.storeOnly], [0, 1, { "2026": 1 }]);
  // A day without an open, high or low: the copy holds the store's NULL as NaN, which the check reads as 0, as the
  // store's writers do. A stored open that is its first day's missing one (the rule before 2026-12-19) is named.
  const missing = fixture.cases.find((c) => c.name.startsWith("a day without an open"))!;
  assert.deepEqual(missing.weekly.map((w) => w.open), [10.2, 10.7, 0]);
  const nulls = missing.days.map((d) => (d.open === 0 ? { ...d, open: NaN, high: NaN, low: NaN } : d));
  for (const freq of ["weekly", "monthly"] as const) {
    const n = comparePeriods(asSeries("daily", nulls), asSeries(freq, missing[freq]), freq);
    assert.deepEqual([n.compared, n.equal], [missing[freq].length, missing[freq].length], freq);
  }
  const oldOpen = missing.weekly.map((w, i) => (i === 0 ? { ...w, open: 0 } : w));
  const o = comparePeriods(asSeries("daily", nulls), asSeries("weekly", oldOpen), "weekly");
  assert.deepEqual([o.differ, o.fieldSets, o.openOld], [1, { open: 1 }, { firstDay: 1, neither: 0 }]);
});

test("every resampler reads the one rule, and their own groupings are gone", () => {
  const users: Record<string, RegExp> = {
    "client/src/lib/chartFrequency.ts": /from "@\/lib\/periodCandles"[\s\S]*from "@shared\/periodBars"/,
    "client/src/lib/indicatorRegistry.ts": /from "\.\/periodCandles"/,
    "client/src/lib/ratioCandles.ts": /from "\.\/periodCandles"/,
    "client/src/lib/weeklyDownsample.ts": /from "@shared\/periodBars"/,
    "client/src/lib/completedWeeks.ts": /from "@shared\/periodBars"/,
    "client/src/lib/pairRank.ts": /from "@shared\/periodBars"/,
    "client/src/lib/directionRank.ts": /weekKey/,
    "client/src/lib/periodCandles.ts": /from "@shared\/periodBars"/,
  };
  for (const [f, re] of Object.entries(users)) assert.match(src(f), re, f);
  // The old ones: a Monday key, a Friday flush, an ISO week grouping, the chained period volume.
  for (const f of Object.keys(users)) {
    const s = src(f);
    for (const old of ["getUTCDay() + 6) % 7", "isFriday", "downsampleOhlcPlain", "isoWeekKey", "periodVolume("]) {
      assert.equal(s.includes(old), false, `${f}: ${old}`);
    }
  }
});
