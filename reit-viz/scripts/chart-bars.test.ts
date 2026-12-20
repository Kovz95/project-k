// Charts' daily bars from the name's own history (docs/one-price-source-plan.md step 8 part 4): the server's rule
// (server/bars/chartBars.ts), the client's reader and axis (client/src/lib/chartBars.ts), and who reads them.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/chart-bars.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { atWorkbookScale, chartBarsFor } from "../server/bars/chartBars";
import { chartBarsOf, ownDailyAxis } from "../client/src/lib/chartBars";
import { buildDailyView, newDailyViewMemo } from "../client/src/lib/dailyView";
import type { PlottedSeries } from "../client/src/pages/Dashboard";
import type { YahooPriceData } from "../server/yahooPrices";

const bars = (ticker: string): YahooPriceData => ({
  ticker, dates: ["2003-01-02", "2003-01-03"], opens: [1.5, 1.6], highs: [1.7, 1.8], lows: [1.4, 1.5], closes: [1.55, 1.65],
  adjCloses: [1.5, 1.6], volumes: [100, 200], fetchedAt: "", source: "store",
});
const read = (f: string) => fs.readFileSync(path.resolve(f), "utf8");

test("a name off the workbook is the store's whole history; a rebuilt workbook name the store's at its scale; a held one none", async () => {
  const asked: string[] = [];
  const whole = async (s: string) => { asked.push(s); return bars(s); };
  const off = await chartBarsFor("VOD.L", false, undefined, whole);
  assert.ok("data" in off && off.data.dates[0] === "2003-01-02");
  const rebuilt = await chartBarsFor("WBOK", true, { rebuilt: true, symbol: "WBOK.L", factor: 100 }, whole);
  assert.ok("data" in rebuilt);
  if ("data" in rebuilt) {
    assert.equal(rebuilt.data.ticker, "WBOK");
    assert.deepEqual(rebuilt.data.closes, [155, 165]);
    assert.deepEqual(rebuilt.data.opens, [150, 160]);
    // Volume is a count: never scaled.
    assert.deepEqual(rebuilt.data.volumes, [100, 200]);
  }
  for (const state of [undefined, { rebuilt: false, symbol: "X" }, { rebuilt: true, symbol: null }]) {
    assert.ok("held" in (await chartBarsFor("WBHELD", true, state, whole)));
  }
  assert.deepEqual(asked, ["VOD.L", "WBOK.L"]);
  // Rounded as the rebuild rounds (server/workbookPrices.ts round6), so a workbook day reads the ticker file's value.
  assert.equal(atWorkbookScale({ ...bars("A"), closes: [0.1234567891, 1] }, "A", 3).closes[0], 0.37037);
  // Factor 1 (most names) leaves the store's arrays as they are.
  const b = bars("A");
  assert.equal(atWorkbookScale(b, "A", 1).closes, b.closes);
});

test("the client reads the hub's columns as candles: a bar without a close is left out, a missing side is the close", () => {
  const out = chartBarsOf({
    dates: ["2003-01-02", "2003-01-03", "2003-01-06"], opens: [1, NaN, 3], highs: [2, 2, 4], lows: [0.5, 1, 2], closes: [1.5, NaN, 3.5], volumes: [10, 20, NaN],
  });
  assert.deepEqual(out, [
    { time: "2003-01-02", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { time: "2003-01-06", open: 3, high: 4, low: 2, close: 3.5 },
  ]);
  assert.deepEqual(chartBarsOf({ dates: ["2003-01-02"], closes: [1] }), [{ time: "2003-01-02", open: 1, high: 1, low: 1, close: 1 }]);
  assert.deepEqual(chartBarsOf({}), []);
});

test("the daily axis adds the name's own days the date axis lacks; a name that adds none keeps the plain axis", () => {
  const axis = ["2010-01-04", "2010-01-05", "2010-01-06"];
  assert.equal(ownDailyAxis(axis, [{ time: "2010-01-04" }, { time: "2010-01-06" }]), null);
  assert.equal(ownDailyAxis(axis, undefined), null);
  assert.equal(ownDailyAxis([], [{ time: "2010-01-04" }]), null);
  // Years before the axis and a foreign session on a day the axis skips (a US holiday).
  assert.deepEqual(
    ownDailyAxis(axis, [{ time: "2003-01-02" }, { time: "2010-01-04" }, { time: "2010-01-05" }, { time: "2010-01-07" }]),
    ["2003-01-02", "2010-01-04", "2010-01-05", "2010-01-06", "2010-01-07"],
  );
});

test("Charts loads its candles through the name's own bars; research keeps the date axis (A1)", () => {
  const dash = read("client/src/pages/Dashboard.tsx");
  assert.match(dash, /fetchChartBars\(tk\)\) \?\? getOhlcData\(tk/);
  // Every candle load on the page goes through chartOhlc (baskets and pairs are built from their legs).
  assert.doesNotMatch(dash.replace(/const chartOhlc = [^\n]+/, ""), /\bgetOhlcData\(/);
  const area = read("client/src/components/ChartArea.tsx");
  assert.match(area, /if \(frequency === "daily"\) return buildDailyView\(dailyAxis, activeTicker, ohlcCache, seriesByPane, dailyViewMemo\.current\)/);
  // Research reads getOhlcData's axis-mapped bars from 2009-12-31: none of it reads Charts' loader.
  const lib = path.resolve("client/src");
  const users: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && /from "@\/lib\/chartBars"/.test(fs.readFileSync(p, "utf8"))) users.push(path.relative(lib, p).replace(/\\/g, "/"));
    }
  };
  walk(lib);
  assert.deepEqual(users.sort(), ["lib/dailyView.ts", "pages/Dashboard.tsx"]);
  // The hub's other readers keep research's span; only Charts' route reads the whole history.
  const routes = read("server/routes.ts");
  assert.equal((routes.match(/fetchWholeHistory/g) ?? []).length, 2, "imported once, used once: /api/chart-bars");
});

// ── Charts' daily view (client/src/lib/dailyView.ts) ──
const bar = (time: string, close: number) => ({ time, open: close, high: close, low: close, close });
const series = (id: string, ticker: string, metric: string, times: string[]): PlottedSeries =>
  ({ id, ticker, metric, color: "#fff", paneIndex: 0, visible: true, label: id, data: times.map((time, i) => ({ time, value: i + 1 })) }) as PlottedSeries;
const AXIS = ["2010-01-04", "2010-01-05", "2010-01-06"];

test("the daily view: the active name's own days join the axis, every pane shares it, another name keeps the days on it", () => {
  // AAA traded before the axis starts and on a day after it; BBB on a day the merged axis lacks.
  const aaa = ["2009-12-31", "2010-01-04", "2010-01-05", "2010-01-06", "2010-01-07"].map((t, i) => bar(t, 10 + i));
  const bbb = ["2009-12-31", "2010-01-04", "2010-01-06", "2010-01-08"].map((t, i) => bar(t, 20 + i));
  const panes: Record<number, PlottedSeries[]> = {
    0: [series("a", "AAA", "close", AXIS), series("b", "BBB", "close", AXIS), series("macro:dgs10", "MACRO", "DGS10", ["2010-01-02", "2010-01-05"])],
    1: [series("v", "AAA", "P/FFO", AXIS), series("k", "BASKET:x", "close", AXIS), series("p", "AAA/BBB", "close", AXIS)],
  };
  const memo = newDailyViewMemo();
  assert.equal(buildDailyView([], "AAA", { AAA: aaa }, panes, memo), null, "none before the date axis loads");
  const cache: Record<string, any[]> = { AAA: aaa, BBB: bbb, "BASKET:x": [bar("2010-01-04", 5)], "AAA/BBB": [bar("2010-01-04", 0.5)] };
  const v = buildDailyView(AXIS, "AAA", cache, panes, memo)!;
  assert.deepEqual(v.spacerTimes, ["2009-12-31", "2010-01-04", "2010-01-05", "2010-01-06", "2010-01-07"]);
  // The active name's candles as they are; another name's on the axis only.
  assert.equal(v.ohlcFor(aaa, "AAA"), aaa);
  assert.deepEqual(v.ohlcFor(bbb, "BBB").map((b) => b.time), ["2009-12-31", "2010-01-04", "2010-01-06"]);
  // A stock's close line is drawn from its bars; a basket's and a pair's keep their own series.
  const [a, b, m] = v.seriesByPane[0];
  assert.deepEqual(a.data.map((p) => p.value), [10, 11, 12, 13, 14]);
  assert.deepEqual(b.data.map((p) => p.time), ["2009-12-31", "2010-01-04", "2010-01-06"]);
  // A macro reading lands on the first bar on or after its date.
  assert.deepEqual(m.data.map((p) => p.time), ["2010-01-04", "2010-01-05"]);
  const [val, bk, pr] = v.seriesByPane[1];
  assert.equal(val, panes[1][0], "a series already on the axis is the same object");
  assert.equal(bk, panes[1][1]);
  assert.equal(pr, panes[1][2]);
});

test("the daily view gives a pane the same arrays when its inputs didn't change (no indicator re-runs)", () => {
  const aaa = ["2009-12-31", "2010-01-04", "2010-01-05", "2010-01-06"].map((t, i) => bar(t, 10 + i));
  const bbb = ["2010-01-04", "2010-01-05", "2010-01-07"].map((t, i) => bar(t, 20 + i));
  const panes: Record<number, PlottedSeries[]> = { 0: [series("a", "AAA", "close", AXIS), series("b", "BBB", "close", AXIS)] };
  const memo = newDailyViewMemo();
  const v1 = buildDailyView(AXIS, "AAA", { AAA: aaa, BBB: bbb }, panes, memo)!;
  // Another name's bars load: a new cache object, the same arrays for AAA and BBB.
  const v2 = buildDailyView(AXIS, "AAA", { AAA: aaa, BBB: bbb, CCC: [bar("2010-01-04", 1)] }, panes, memo)!;
  assert.equal(v2.spacerTimes, v1.spacerTimes);
  assert.equal(v2.ohlcFor(bbb, "BBB"), v1.ohlcFor(bbb, "BBB"));
  assert.equal(v2.seriesByPane[0][0], v1.seriesByPane[0][0]);
  assert.equal(v2.seriesByPane[0][1], v1.seriesByPane[0][1]);
  // The active name changes: BBB is drawn whole, AAA on BBB's axis.
  const v3 = buildDailyView(AXIS, "BBB", { AAA: aaa, BBB: bbb }, panes, memo)!;
  assert.deepEqual(v3.spacerTimes, ["2010-01-04", "2010-01-05", "2010-01-06", "2010-01-07"]);
  assert.deepEqual(v3.seriesByPane[0][1].data.map((p) => p.time), ["2010-01-04", "2010-01-05", "2010-01-07"]);
  assert.deepEqual(v3.ohlcFor(aaa, "AAA").map((b) => b.time), ["2010-01-04", "2010-01-05", "2010-01-06"]);
  // A name whose bars add no day keeps the date axis itself.
  const onAxis = AXIS.map((t, i) => bar(t, i + 1));
  assert.equal(buildDailyView(AXIS, "DDD", { DDD: onAxis }, panes, memo)!.spacerTimes, AXIS);
});
