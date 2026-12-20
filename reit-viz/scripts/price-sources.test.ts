// The Price sources report's comparison (server/priceCompare, docs/indicator-gaps-plan.md step 2).
// npx tsx --tsconfig tsconfig.json --test scripts/price-sources.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareBars, findStep, hasIssue, severity, splitName, type DailyBars } from "../server/priceCompare/compare";
import { workbookBars } from "../server/priceCompare/index";

/** n weekdays from 2024-01-01. */
function weekdays(n: number, start = "2024-01-01"): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); out.length < n; t += 86_400_000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
/** A gentle walk: 100, 100.5, 99.8, … (deterministic). */
const walk = (n: number) => Array.from({ length: n }, (_, i) => 100 + 5 * Math.sin(i / 7) + i * 0.05);
const bars = (dates: string[], closes: number[], hl = false): DailyBars =>
  hl ? { dates, closes, highs: closes.map((c) => c * 1.01), lows: closes.map((c) => c * 0.99) } : { dates, closes };
const ids = { ticker: "TEST", symbol: "TEST", charts: "store" as const };

test("the same bars agree: every day shared, none over 0.1%, no flag", () => {
  const d = weekdays(300), c = walk(300);
  const r = compareBars(ids, bars(d, c, true), bars(d, c, true), new Set(d));
  assert.equal(r.shared, 300);
  assert.equal(r.over01, 0);
  assert.equal(r.over1, 0);
  assert.equal(r.ratio, 1);
  assert.deepEqual(r.flags, []);
  assert.equal(r.hl.checked, 300);
  assert.equal(r.hl.over1, 0);
  assert.equal(hasIssue(r), false);
  assert.equal(r.from, d[0]);
  assert.equal(r.to, d[299]);
});

test("pence against pounds is flagged as units, not a step", () => {
  const d = weekdays(200), c = walk(200);
  const r = compareBars(ids, bars(d, c.map((x) => x * 100)), bars(d, c), new Set(d));
  assert.equal(r.over1, 200);
  assert.deepEqual(r.flags.map((f) => f.kind), ["units"]);
  assert.ok(Math.abs(r.ratio - 100) < 1e-9);
  const back = compareBars(ids, bars(d, c), bars(d, c.map((x) => x * 100)), new Set(d));
  assert.deepEqual(back.flags.map((f) => f.kind), ["units"]);
});

test("a steady ratio far from 1 is a scale flag", () => {
  const d = weekdays(200), c = walk(200);
  const r = compareBars(ids, bars(d, c.map((x) => x * 1.5)), bars(d, c), new Set(d));
  assert.deepEqual(r.flags.map((f) => f.kind), ["scale"]);
});

test("a split one side never adjusted is a step on its day, named", () => {
  const d = weekdays(300), c = walk(300);
  // Charts is split-adjusted; the database kept the old prices, twice as high, before day 150.
  const alert = c.map((x, i) => (i < 150 ? x * 2 : x));
  const r = compareBars(ids, bars(d, c), bars(d, alert), new Set(d));
  const step = r.flags.find((f) => f.kind === "step");
  assert.ok(step && step.kind === "step", JSON.stringify(r.flags));
  assert.equal(step.date, d[150]);
  assert.ok(Math.abs(step.before - 0.5) < 1e-9 && Math.abs(step.after - 1) < 1e-9);
  assert.equal(step.split, "2:1");
  assert.equal(r.over1, 150);
  assert.equal(r.worst?.date !== undefined, true);
});

test("one bad print is a day over 1%, never a step", () => {
  const d = weekdays(200), c = walk(200);
  const alert = c.map((x, i) => (i === 100 ? x * 1.4 : x));
  const r = compareBars(ids, bars(d, c), bars(d, alert), new Set(d));
  assert.equal(r.over1, 1);
  assert.deepEqual(r.flags, []);
  assert.equal(r.worst?.date, d[100]);
  assert.ok(Math.abs(r.worst!.pct - (1 / 1.4 - 1) * 100) < 1e-9);
});

test("findStep and splitName on their own", () => {
  const d = weekdays(40);
  assert.equal(findStep(d, d.map(() => 0)), null);
  const s = findStep(d, d.map((_, i) => (i < 25 ? 0 : Math.log(3))));
  assert.equal(s?.date, d[25]);
  assert.equal(splitName(3), "3:1");
  assert.equal(splitName(1 / 10), "10:1");
  assert.equal(splitName(1.3), undefined);
  // Noise of ±20% a day whose level moves by 20%: the sources simply disagree, it isn't a new level.
  const noisy = d.map((_, i) => 0.2 * Math.sin(i * 12.9898) + (i < 20 ? -0.1 : 0.1));
  assert.equal(findStep(d, noisy), null);
});

test("days one side lacks: on Charts' axis, off it, and Charts' carried-forward closes", () => {
  const d = weekdays(30), c = walk(30);
  const axis = new Set(d.filter((_, i) => i !== 12)); // day 12 isn't on Charts' axis (a local holiday there)
  // The database has every day; Charts lacks 5 (on its axis) and 12 (off its axis).
  const chartsDates = d.filter((_, i) => i !== 5 && i !== 12);
  const chartsCloses = c.filter((_, i) => i !== 5 && i !== 12);
  // Charts also has a day the database lacks (day 20), repeating its previous close.
  const alertDates = d.filter((_, i) => i !== 20), alertCloses = c.filter((_, i) => i !== 20);
  chartsCloses[chartsDates.indexOf(d[20])] = chartsCloses[chartsDates.indexOf(d[19])];
  const r = compareBars(ids, bars(chartsDates, chartsCloses), bars(alertDates, alertCloses), axis, { detail: true });
  assert.equal(r.alertOnly, 1);
  assert.equal(r.offAxis, 1);
  assert.equal(r.chartsOnly, 1);
  assert.equal(r.chartsOnlyRepeat, 1);
  assert.deepEqual(r.detail?.alertOnly, [d[5]]);
  assert.deepEqual(r.detail?.offAxis, [d[12]]);
  assert.deepEqual(r.detail?.chartsOnly, [d[20]]);
  assert.equal(hasIssue(r), true);
});

test("only the days both could have count: before the later start and after the earlier end are out", () => {
  const d = weekdays(100), c = walk(100);
  const r = compareBars(ids, bars(d.slice(10), c.slice(10)), bars(d.slice(0, 95), c.slice(0, 95)), new Set(d));
  assert.equal(r.from, d[10]);
  assert.equal(r.to, d[94]);
  assert.equal(r.shared, 85);
  assert.equal(r.alertOnly, 0);
  assert.equal(r.chartsOnly, 0);
  assert.deepEqual(r.flags, []); // 5 weekdays apart at the end is not "stops"
});

test("one side stopping well before the other is flagged", () => {
  const d = weekdays(100), c = walk(100);
  const r = compareBars(ids, bars(d.slice(0, 80), c.slice(0, 80)), bars(d, c), new Set(d));
  assert.deepEqual(r.flags, [{ kind: "stops", side: "charts", last: d[79] }]);
  const s = compareBars(ids, bars(d, c), bars(d.slice(0, 80), c.slice(0, 80)), new Set(d));
  assert.deepEqual(s.flags, [{ kind: "stops", side: "alert", last: d[79] }]);
  assert.ok(severity(r) > severity(compareBars(ids, bars(d, c), bars(d, c.map((x, i) => (i === 3 ? x * 2 : x))), new Set(d))));
});

test("a workbook name's days after the workbook are counted again as the extension's", () => {
  const d = weekdays(100), c = walk(100);
  const charts = c.map((x, i) => (i >= 90 ? x * 1.02 : x)); // the extension's 10 days are 2% off
  const r = compareBars({ ...ids, charts: "workbook" }, bars(d, charts), bars(d, c), new Set(d), { workbookLast: d[89] });
  assert.deepEqual(r.tail, { after: d[89], shared: 10, over1: 10 });
  assert.equal(r.over1, 10);
  const y = compareBars(ids, bars(d, charts), bars(d, c), new Set(d), { workbookLast: d[89] });
  assert.equal(y.tail, undefined); // a name off the workbook has no workbook part
});

test("highs and lows are compared where both sides have them", () => {
  const d = weekdays(20), c = walk(20);
  const charts = bars(d, c, true), alert = bars(d, c, true);
  charts.highs![4] = c[4] * 1.05;
  charts.highs![7] = null;
  const r = compareBars(ids, charts, alert, new Set(d));
  assert.equal(r.hl.checked, 19);
  assert.equal(r.hl.over1, 1);
  assert.equal(r.over1, 0);
});

test("no shared range: the row says so and stops", () => {
  const d = weekdays(50), c = walk(50);
  const r = compareBars(ids, bars(d.slice(0, 20), c.slice(0, 20)), bars(d.slice(30), c.slice(30)), new Set(d));
  assert.equal(r.shared, 0);
  assert.equal(r.from, "");
  assert.deepEqual(r.flags.map((f) => f.kind), ["stops"]);
});

test("a workbook ticker file is read on its axis, run-length nulls expanded, empty days left out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "price-compare-"));
  try {
    fs.mkdirSync(path.join(dir, "tickers"));
    fs.writeFileSync(path.join(dir, "tickers", "ABC.json"), JSON.stringify({ close: ["~2", 10, null, 11, 12], high: ["~2", 10.5, null, "~1", 12.5], Low: [1, 2, 9.5, 3, 10.5, 11.5] }));
    const axis = weekdays(6);
    const b = workbookBars(dir, "abc", axis)!;
    assert.deepEqual(b.dates, [axis[2], axis[4], axis[5]]);
    assert.deepEqual(b.closes, [10, 11, 12]);
    assert.deepEqual(b.highs, [10.5, null, 12.5]);
    assert.deepEqual(b.lows, [9.5, 10.5, 11.5]); // either spelling, as Charts reads them
    assert.equal(workbookBars(dir, "NOPE", axis), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the job compares in batches that fit one read, each name on its first spelling the database has", async () => {
  const { compareAll } = await import("../server/priceCompare/index");
  const d = weekdays(40), c = walk(40);
  const held = new Map<string, DailyBars>([["AAA.L", bars(d, c)], ["BBB", bars(d, c)], ["DDD", bars(d, c)]]);
  const reads: string[][] = [];
  const list = [
    { ticker: "AAA", charts: "workbook" as const, symbols: ["AAA-GB", "AAA.L"] }, // the second spelling has bars
    { ticker: "BBB", charts: "store" as const, symbols: ["BBB"] },
    { ticker: "CCC", charts: "store" as const, symbols: ["CCC"] }, // no bars in the database
    { ticker: "DDD", charts: "store" as const, symbols: ["DDD"] }, // no bars on Charts
  ];
  let seen = 0;
  const out = await compareAll(list, {
    alertBars: async (symbols) => { reads.push(symbols); return new Map(symbols.filter((s) => held.has(s)).map((s) => [s, held.get(s)!])); },
    chartsBars: (t) => (t.ticker === "DDD" ? null : bars(d, c)),
    axis: new Set(d),
    perRead: 3,
    onName: () => { seen++; },
  });
  assert.deepEqual(reads, [["AAA-GB", "AAA.L", "BBB"], ["CCC", "DDD"]]);
  assert.equal(out.reads, 2);
  assert.deepEqual(out.rows.map((r) => [r.ticker, r.symbol, r.charts, r.shared]), [["AAA", "AAA.L", "workbook", 40], ["BBB", "BBB", "store", 40]]);
  assert.deepEqual(out.noAlert, [{ ticker: "CCC", symbol: "CCC" }]);
  assert.deepEqual(out.noCharts, ["DDD"]);
  assert.equal(seen, 4);
});
