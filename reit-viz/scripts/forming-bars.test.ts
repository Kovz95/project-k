// The bar still forming (docs/one-price-source-plan.md step 7 part 2, F1): indicators read finished weeks and months
// only, as alerts do, and Charts draws the one still forming apart. shared/formingPeriod.ts says when a period is
// finished; lib/indicatorRegistry resampleIndicatorBars (every Charts indicator with a bar size of its own) leaves the
// forming one out; ChartPane and MiniChart split it off their weekly and monthly bars and draw it apart, labelled.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/forming-bars.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { finishRuleFor, periodFinished, splitForming, utcToday } from "../shared/formingPeriod";
import { downsampleOhlc, downsampleSeries, isPriceLine, splitPaneForming } from "@/lib/chartFrequency";
import { resampleIndicatorBars } from "@/lib/indicatorRegistry";
import { makeFreqSourceCache } from "@/lib/indicatorInstances";
import { isRatioCandles, pairDisplayCandles } from "@/lib/ratioCandles";
import type { OhlcBar } from "@/lib/indicators";

const ROOT = path.resolve(import.meta.dirname, "..");
const src = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");

const bar = (time: string, close: number): OhlcBar => ({ time, open: close - 0.5, high: close + 1, low: close - 1, close });
/** Weekday bars from `from` to `to` (inclusive), closes counting up from 100. */
function weekdays(from: string, to: string): OhlcBar[] {
  const out: OhlcBar[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push(bar(d.toISOString().slice(0, 10), 100 + out.length));
  }
  return out;
}

test("a week is finished once no session is left in it, or once it has passed", () => {
  const plain = (today: string) => ({ today });
  // Wednesday's bar on Thursday: Thursday and Friday are still to come.
  assert.equal(periodFinished("2026-12-16", "weekly", plain("2026-12-17")), false);
  // Friday's bar: nothing left, the same day.
  assert.equal(periodFinished("2026-12-18", "weekly", plain("2026-12-18")), true);
  // Thursday's bar at the weekend: Friday may have been a session (a holiday not known): forming until Monday.
  assert.equal(periodFinished("2026-12-17", "weekly", plain("2026-12-19")), false);
  assert.equal(periodFinished("2026-12-17", "weekly", plain("2026-12-21")), true);
  // A day that isn't a date is a period of its own.
  assert.equal(periodFinished("nope", "weekly", plain("2026-12-17")), true);
});

test("a US listing's holidays finish a week early, never a foreign one's", () => {
  // Christmas 2026 is a Friday: a US name's week ends on Thursday 24th; London's may still trade (unknown here).
  assert.equal(periodFinished("2026-12-24", "weekly", finishRuleFor("AAPL", "2026-12-25")), true);
  assert.equal(periodFinished("2026-12-24", "weekly", finishRuleFor("BP.L", "2026-12-25")), false);
  // Good Friday 2026 (3 April).
  assert.equal(periodFinished("2026-04-02", "weekly", finishRuleFor("O", "2026-04-03")), true);
  // A pair is US only when both legs are.
  assert.equal(periodFinished("2026-12-24", "weekly", finishRuleFor("O/NNN", "2026-12-25")), true);
  assert.equal(periodFinished("2026-12-24", "weekly", finishRuleFor("O/BLND.L", "2026-12-25")), false);
});

test("crypto's week ends on Sunday", () => {
  const rule = finishRuleFor("BTC-USD", "2026-12-19");
  assert.equal(rule.weekends, true);
  assert.equal(periodFinished("2026-12-18", "weekly", rule), false);
  assert.equal(periodFinished("2026-12-20", "weekly", finishRuleFor("BTC-USD", "2026-12-20")), true);
  assert.equal(finishRuleFor("BTC-USD/AAPL").weekends, undefined);
});

test("a month is finished after its last session", () => {
  assert.equal(periodFinished("2026-12-18", "monthly", { today: "2026-12-19" }), false);
  // October 2026 ends on a Saturday: Friday 30th is its last session.
  assert.equal(periodFinished("2026-10-30", "monthly", { today: "2026-10-31" }), true);
  // Thanksgiving week: Friday 27 November is a (short) session.
  assert.equal(periodFinished("2026-11-25", "monthly", finishRuleFor("AAPL", "2026-11-26")), false);
  assert.equal(periodFinished("2026-11-25", "monthly", finishRuleFor("AAPL", "2026-12-01")), true);
});

test("splitForming keeps finished bars whole and takes off the one forming", () => {
  const weeks = downsampleOhlc(weekdays("2026-11-30", "2026-12-16"), "weekly");
  assert.deepEqual(weeks.map((b) => b.time), ["2026-12-04", "2026-12-11", "2026-12-16"]);
  const mid = splitForming(weeks, "weekly", { today: "2026-12-17" });
  assert.deepEqual(mid.final.map((b) => b.time), ["2026-12-04", "2026-12-11"]);
  assert.equal(mid.forming?.time, "2026-12-16");
  const after = splitForming(weeks, "weekly", { today: "2026-12-21" });
  assert.equal(after.final, weeks);
  assert.equal(after.forming, null);
});

test("an indicator's own weekly or monthly bars are finished ones (resampleIndicatorBars)", () => {
  const days = weekdays("2026-11-02", "2026-12-16");
  const today = { today: "2026-12-17" };
  const kept = resampleIndicatorBars(days, "weekly", null);
  const final = resampleIndicatorBars(days, "weekly", today);
  assert.equal(final.length, kept.length - 1);
  assert.equal(kept[kept.length - 1].time, "2026-12-16");
  assert.equal(final[final.length - 1].time, "2026-12-11");
  assert.equal(resampleIndicatorBars(days, "monthly", today).at(-1)?.time, "2026-11-30");
  // A history whose newest period is long over is untouched by the default rule (today, no holidays).
  const old = weekdays("2025-01-06", "2025-03-07");
  assert.deepEqual(resampleIndicatorBars(old, "weekly"), resampleIndicatorBars(old, "weekly", null));
  assert.equal(utcToday(Date.parse("2026-12-17T23:59:00Z")), "2026-12-17");
  // Every indicator with a bar size of its own goes through it (lib/indicatorInstances makeFreqSourceCache).
  const now = utcToday();
  const live = weekdays(new Date(Date.parse(`${now}T00:00:00Z`) - 70 * 86_400_000).toISOString().slice(0, 10), now);
  if (live.length && !periodFinished(live[live.length - 1].time as string, "weekly", { today: now })) {
    const cache = makeFreqSourceCache(live.map((b) => ({ time: b.time as string, value: b.close })), live);
    assert.equal(cache.ohlc("weekly").length, resampleIndicatorBars(live, "weekly", null).length - 1);
    assert.equal(cache.close("weekly").length, cache.ohlc("weekly").length);
  }
});

test("a pair's candles stay a pair's when the forming period is taken off", () => {
  const a = weekdays("2026-11-02", "2026-12-16");
  const b = a.map((x) => ({ ...x, open: x.open / 2, high: x.high / 2, low: x.low / 2, close: x.close / 2 }));
  const drawn = pairDisplayCandles(a, b);
  assert.ok(isRatioCandles(drawn));
  const final = resampleIndicatorBars(drawn, "weekly", { today: "2026-12-17" });
  assert.ok(isRatioCandles(final));
  assert.equal(final.at(-1)?.time, "2026-12-11");
});

test("a Charts pane on a weekly bar size: price lines and candles end at the last finished week", () => {
  const days = weekdays("2026-11-02", "2026-12-16");
  const weeks = downsampleOhlc(days, "weekly");
  const close = downsampleSeries(days.map((d) => ({ time: d.time as string, value: d.close })), "weekly");
  const pe = close.map((p) => ({ ...p, value: p.value / 10 }));
  const series = [
    { id: "AAPL:close", ticker: "AAPL", metric: "close", data: close },
    { id: "AAPL:pe", ticker: "AAPL", metric: "P/E", data: pe },
  ];
  const out = splitPaneForming(series, weeks, "weekly", "AAPL", "2026-12-17");
  assert.equal(out.series[0].data.length, close.length - 1);
  assert.deepEqual((out.series[0] as { forming?: unknown }).forming, { time: "2026-12-16", value: close.at(-1)!.value, period: "weekly" });
  // Not a price line: its newest value stays.
  assert.equal(out.series[1], series[1]);
  assert.equal(out.ohlc?.length, weeks.length - 1);
  assert.equal(out.forming?.bar.time, "2026-12-16");
  assert.equal(out.forming?.period, "weekly");
  // Once the week is over nothing is split, and nothing is copied.
  const later = splitPaneForming(series, weeks, "weekly", "AAPL", "2026-12-21");
  assert.equal(later.series, series);
  assert.equal(later.ohlc, weeks);
  assert.equal(later.forming, null);
  // A daily pane splits nothing.
  assert.equal(splitPaneForming(series, weeks, null, "AAPL").series, series);
  assert.ok(isPriceLine({ metric: "close" }));
  assert.ok(isPriceLine({ ticker: "RELVAL", pair: "O/NNN", metric: "close" }));
  assert.ok(!isPriceLine({ metric: "P/E" }));
});

test("Charts and MiniChart split it off and draw it apart, labelled", () => {
  const pane = src("client/src/components/ChartPane.tsx");
  // The host's bars are split before anything reads them: the props are renamed, the split ones take their names.
  assert.match(pane, /series: paneSeriesIn,\n\s+ohlcData: ohlcDataIn,/);
  assert.match(pane, /splitPaneForming\(paneSeriesIn, ohlcDataIn, hostPeriod, activeTicker\)/);
  assert.match(pane, /const paneSeries = hostSplit\.series;\n\s+const ohlcData = hostSplit\.ohlc;/);
  // The pane's own bar size splits too, and the forming bar is drawn apart: a hollow candle, a dot on a line.
  assert.match(pane, /splitFormingOhlc\(downsampleOhlc\(ohlcDataIn/);
  assert.match(pane, /splitFormingSeries\(data, f,/);
  assert.match(pane, /upColor: "rgba\(0,0,0,0\)"[\s\S]{0,400}title: formingTitle\(formingCandle\.period\)/);
  assert.match(pane, /formingSeriesRef\.current\.push\(dot\)/);
  // ...and never offered as an indicator's line.
  assert.doesNotMatch(pane, /indicatorSeriesRef\.current\.push\((fc|dot)\)/);
  // The pane's label row names it.
  assert.match(pane, /data-testid=\{`pane-forming-\$\{paneId\}`\}/);
  const mini = src("client/src/components/pairs/MiniChart.tsx");
  assert.match(mini, /splitFormingSeries\(downsampleSeries\(dataProp/);
  assert.match(mini, /formingDot\(formingPoint, color, title\)/);
  // The resampler every Charts indicator with its own bar size reads.
  assert.match(src("client/src/lib/indicatorRegistry.ts"), /finish: FinishRule \| null = finishRuleFor\(null\)/);
});
