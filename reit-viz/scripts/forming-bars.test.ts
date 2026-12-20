// The bar still forming (docs/one-price-source-plan.md step 7 part 2, F1): indicators read finished weeks and months
// only, as alerts do, and Charts draws the one still forming apart. shared/formingPeriod.ts says when a period is
// finished; lib/indicatorRegistry resampleIndicatorBars (every Charts indicator with a bar size of its own) leaves the
// forming one out; ChartPane and MiniChart split it off their weekly and monthly bars and draw it apart, labelled.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/forming-bars.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { finishRuleFor, finishRuleForDates, periodFinished, splitForming, utcToday } from "../shared/formingPeriod";
import { downsampleOhlc, downsampleSeries, finishedPeriods, formingTitle, isPriceLine, splitPaneForming, withLiveBar } from "@/lib/chartFrequency";
import { weeklyDownsample, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { toFrameBars } from "@/lib/trendTemplate";
import { weeklyClose, weeklyHighLow } from "@/lib/maCrossEngine";
import { liveBarFrom } from "@/lib/liveBar";
import { quoteDayOf, quoteFromFmp } from "../server/bars/quotes";
import { quoteFromBlock } from "../server/liveQuotes";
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
  assert.match(src("client/src/lib/indicatorRegistry.ts"), /if \(finish === null \|\| out === bars\) return out;/);
});

// ── Today's session so far (the live quote) ──────────────────────────────────

test("a quote carries its session's day and bar so far", () => {
  // FMP: the day is the last trade's in the exchange's zone. 21:00 UTC is 16:00 New York; 03:00 UTC is still the 18th there.
  assert.equal(quoteDayOf("NYSE", Date.parse("2026-12-18T21:00:00Z") / 1000), "2026-12-18");
  assert.equal(quoteDayOf("NASDAQ", Date.parse("2026-12-19T03:00:00Z") / 1000), "2026-12-18");
  assert.equal(quoteDayOf("CRYPTO", Date.parse("2026-12-19T03:00:00Z") / 1000), "2026-12-19");
  assert.equal(quoteDayOf("FOREX", Date.parse("2026-12-18T21:00:00Z") / 1000), null);
  assert.equal(quoteDayOf("NYSE", null), null);
  const row = { symbol: "AAPL", price: 101, previousClose: 99, open: 100, dayHigh: 102, dayLow: 98, volume: 12345, exchange: "NASDAQ", timestamp: Date.parse("2026-12-17T18:00:00Z") / 1000 };
  const now = Date.parse("2026-12-17T18:00:00Z");
  const q = quoteFromFmp("AAPL", row, { symbol: "AAPL", invert: false }, "USD", now);
  assert.deepEqual([q.day, q.open, q.high, q.low, q.volume, q.marketState], ["2026-12-17", 100, 102, 98, 12345, "REGULAR"]);
  // A rate held the other way round: its high is the held quote's low over one.
  const fx = quoteFromFmp("JPYUSD=X", { ...row, price: 150, open: 151, dayHigh: 152, dayLow: 148, exchange: "FOREX" }, { symbol: "USDJPY", invert: true }, null, now);
  assert.equal(fx.high, 1 / 148);
  assert.equal(fx.low, 1 / 152);
  // Yahoo: the block's bar on the quote's own day.
  const at = (d: string) => Date.parse(`${d}T14:30:00Z`) / 1000;
  const yq = quoteFromBlock("X", {
    meta: { regularMarketPrice: 11, regularMarketTime: at("2026-12-17") + 3600, gmtoffset: -18000, marketState: "REGULAR" },
    timestamp: ["2026-12-15", "2026-12-16", "2026-12-17"].map(at),
    indicators: { quote: [{ open: [9, 10, 10.5], high: [9.5, 10.6, 11.2], low: [8.8, 9.9, 10.4], close: [9.2, 10.4, 11], volume: [5, 6, 7] }] },
  });
  assert.deepEqual([yq.day, yq.open, yq.high, yq.low, yq.volume], ["2026-12-17", 10.5, 11.2, 10.4, 7]);
});

test("today's bar is drawn while its market trades, never on a weekend day", () => {
  const q = { last: 101, marketState: "REGULAR", day: "2026-12-17", open: 100, high: 100.5, low: 99, volume: 10 };
  // The day's high lags the last price: the bar holds it.
  assert.deepEqual(liveBarFrom(q), { time: "2026-12-17", open: 100, high: 101, low: 99, close: 101, volume: 10, state: "REGULAR" });
  assert.equal(liveBarFrom({ ...q, marketState: "POST" })?.state, "POST");
  for (const bad of [{ marketState: "PRE" }, { marketState: "CLOSED" }, { open: null }, { day: null }, { day: "2026-12-19" }, { last: 0 }]) {
    assert.equal(liveBarFrom({ ...q, ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(liveBarFrom(null), null);
});

test("today's bar is apart on a daily chart and folded into the week or month forming", () => {
  const live = { time: "2026-12-17", open: 120, high: 125, low: 119, close: 124, volume: 3 };
  const days = weekdays("2026-11-30", "2026-12-16");
  // Daily: after the finished days; nothing once the axis holds the day.
  assert.deepEqual(withLiveBar(days, null, live, "daily"), { bar: { time: "2026-12-17", open: 120, high: 125, low: 119, close: 124, volume: 3 }, period: "daily" });
  assert.equal(withLiveBar(weekdays("2026-11-30", "2026-12-17"), null, live, "daily"), null);
  assert.equal(withLiveBar(days, null, null, "daily"), null);
  // Weekly: the week's finished days (Mon–Wed) with Thursday's session on top.
  const weeks = downsampleOhlc(days, "weekly");
  const { final, forming } = splitForming(weeks, "weekly", { today: "2026-12-17" });
  const merged = withLiveBar(final, { bar: forming!, period: "weekly" }, live, "weekly");
  assert.deepEqual(merged, { bar: { time: "2026-12-17", open: forming!.open, high: 125, low: Math.min(forming!.low, 119), close: 124 }, period: "weekly" });
  // Monday's session after a finished week opens a new one; a forming week from before it is left as it is.
  const monday = { ...live, time: "2026-12-21" };
  const lastWeek = downsampleOhlc(weekdays("2026-11-30", "2026-12-18"), "weekly");
  assert.deepEqual(withLiveBar(lastWeek, null, monday, "weekly")?.bar.time, "2026-12-21");
  assert.equal(withLiveBar(final, { bar: forming!, period: "weekly" }, monday, "weekly")?.bar, forming);
  assert.equal(formingTitle("daily"), "Day forming");
});

test("Charts draws today's bar apart and no indicator reads it", () => {
  const pane = src("client/src/components/ChartPane.tsx");
  // Only the forming candle (and so the close's dot and the label) and the tag's text read it.
  const uses = pane.split("\n").filter((l) => /(?<!\/)\bliveBar\b(?!\.ts)/.test(l) && !l.startsWith("import ")).map((l) => l.trim());
  assert.ok(uses.length > 0);
  for (const l of uses) {
    assert.match(l, /^(const liveBar = useLiveBar\(|return \{ data: ohlcData, forming: withLiveBar\(|return \{ data: final, forming: withLiveBar\(|\}, \[ohlcData, ohlcDataIn, hostSplit, hostPeriod, paneSeries, activeTicker, seriesFreqEff, paneFreqEff, liveBar, intraday, formingHour\]\);|: `The \$\{formingPeriod)/, l);
  }
  assert.match(src("client/src/pages/Dashboard.tsx"), /liveDay=\{!researchView\}/);
  assert.match(src("client/src/components/ChartArea.tsx"), /liveDay=\{liveDay\}/);
});

// ── Research pages (part 2c): their own weeks and months are finished ones too ──

test("research resamplers leave the period still forming out by default (null keeps it)", () => {
  const days = weekdays("2026-11-02", "2026-12-16");
  const dates = days.map((d) => d.time as string);
  const closes = days.map((d) => d.close);
  const mid = { today: "2026-12-17" };
  const all = weeklyDownsample({ dates, closes }, "weekly", null);
  const fin = weeklyDownsample({ dates, closes }, "weekly", mid);
  assert.equal(all.dates.at(-1), "2026-12-16");
  assert.equal(fin.dates.length, all.dates.length - 1);
  assert.equal(fin.dates.at(-1), "2026-12-11");
  for (const k of ["closes", "adjCloses", "highs", "lows", "opens", "volumes", "dailyIndexMap"] as const) assert.equal(fin[k].length, fin.dates.length, k);
  const p = weeklyDownsamplePrices(closes, dates, "weekly", mid);
  assert.deepEqual(p.weekIndex, fin.dailyIndexMap);
  assert.equal(weeklyDownsamplePrices(closes, dates, "monthly", mid).weekIndex.length, weeklyDownsamplePrices(closes, dates, "monthly", null).weekIndex.length - 1);
  // A history that ended long ago: nothing forming, the default changes nothing.
  const old = weekdays("2025-01-06", "2025-03-05");
  const od = old.map((d) => d.time as string), oc = old.map((d) => d.close);
  assert.deepEqual(weeklyDownsample({ dates: od, closes: oc }, "weekly").dates, weeklyDownsample({ dates: od, closes: oc }, "weekly", null).dates);
  // "daily" passes through.
  assert.equal(weeklyDownsample({ dates, closes }, "daily").dates.length, dates.length);
  // Trend Template's frames.
  const tb = days.map((d) => ({ time: d.time as string, close: d.close, high: d.high, low: d.low }));
  assert.equal(toFrameBars(tb, "weekly", mid).at(-1)?.time, "2026-12-11");
  assert.equal(toFrameBars(tb, "weekly", null).at(-1)?.time, "2026-12-16");
  assert.equal(toFrameBars(tb, "monthly", mid).at(-1)?.time, "2026-11-30");
});

test("a series with weekend days is read as trading every day (later, never earlier)", () => {
  assert.equal(finishRuleForDates(["2026-12-14", "2026-12-15"], "2026-12-16").weekends, undefined);
  const crypto = ["2026-12-12", "2026-12-13", "2026-12-14"];
  const rule = finishRuleForDates(crypto, "2026-12-19");
  assert.equal(rule.weekends, true);
  // Friday's bar on Saturday: Saturday and Sunday are still to come.
  assert.equal(periodFinished("2026-12-18", "weekly", rule), false);
});

test("MA Cross's week builders follow the one rule and drop the same week", () => {
  const days = weekdays("2026-11-02", "2026-12-16");
  const dates = days.map((d) => d.time as string);
  const wc = weeklyClose(days.map((d) => d.close), dates, "weekly");
  const hl = weeklyHighLow(days.map((d) => d.high), days.map((d) => d.low), dates, "weekly");
  assert.equal(hl.highs.length, wc.prices.length);
  assert.equal(hl.lows.length, wc.prices.length);
  if (!periodFinished("2026-12-16", "weekly", { today: utcToday() })) assert.equal(wc.prices.length, weeklyDownsamplePrices(days.map((d) => d.close), dates, "weekly", null).prices.length - 1);
});

test("a reading as of a past day leaves out that day's week (finishedPeriods)", () => {
  const days = weekdays("2025-03-03", "2025-03-19"); // through Wednesday 19 March 2025
  const dates = days.map((d) => d.time as string);
  const weeks = downsampleOhlc(days, "weekly");
  assert.equal(finishedPeriods(weeks, "weekly", dates, "2025-03-19").at(-1)?.time, "2025-03-14");
  assert.equal(finishedPeriods(weeks, "weekly", dates, "2025-03-21").at(-1)?.time, "2025-03-14"); // Thu/Fri unseen: still forming
  assert.equal(finishedPeriods(weeks, "weekly", dates).at(-1)?.time, "2025-03-19"); // as of today, long over
  assert.equal(finishedPeriods(downsampleSeries(days.map((d) => ({ time: d.time as string, value: d.close })), "weekly"), "weekly", dates, "2025-03-19").length, weeks.length - 1);
});

test("every research page reads finished periods; Sigma keeps its period so far by name", () => {
  const read = (f: string) => src(f);
  // Sigma's live move is the period so far (formingTail); its σ reads the closed periods.
  const sigma = read("client/src/pages/eventlab/SigmaFamily.tsx");
  const sigmaCalls = sigma.match(/weeklyDownsamplePrices\([^;]*?\)/g) ?? [];
  assert.ok(sigmaCalls.length >= 6);
  for (const c of sigmaCalls) assert.match(c, /, null\)/, c);
  assert.equal((sigma.match(/closes\.length - \(tail \? 2 : 1\)/g) ?? []).length, 4);
  assert.match(sigma, /closes, formingTail: tail,/);
  // Only Sigma and the universal screener (its own rule, with holidays) keep the forming period.
  const keepers = new Set(["client/src/pages/eventlab/SigmaFamily.tsx", "client/src/lib/universalSweep.ts"]);
  const files = fs.readdirSync(path.join(ROOT, "client/src"), { recursive: true }) as string[];
  for (const f of files.filter((x) => /\.(ts|tsx)$/.test(x)).map((x) => `client/src/${x.replace(/\\/g, "/")}`)) {
    const t = read(f);
    if (!/weeklyDownsample(Prices)?\(/.test(t) || keepers.has(f) || f.endsWith("lib/weeklyDownsample.ts")) continue;
    assert.doesNotMatch(t, /weeklyDownsample(Prices)?\([^;]*?,\s*null\s*\)/, `${f} keeps the forming period`);
  }
  // No "last bar is a Friday" rule left beside a resampler that already drops it.
  for (const f of ["client/src/lib/mtfData.ts", "client/src/lib/maSlopeData.ts"]) assert.doesNotMatch(read(f), /getUTCDay\(\) (===|!==) 5/, f);
  for (const f of ["client/src/lib/patternScreenEngine.ts", "client/src/lib/fractalTrendlines.ts"]) assert.match(read(f), /splitForming\(out, /, f);
  for (const f of ["client/src/lib/levelRankRun.ts", "client/src/lib/rocEngine.ts", "client/src/lib/maCrossEngine.ts"]) assert.match(read(f), /formingCount\(/, f);
  for (const f of ["client/src/workers/analogs.worker.ts", "client/src/lib/analogRankBuild.ts", "client/src/pages/Analogs.tsx", "client/src/lib/correlationDislocationScan.ts", "client/src/components/SIBacktestModal.tsx", "client/src/components/RatingsBacktestModal.tsx", "server/alerts/adapters.ts"]) {
    assert.match(read(f), /finishedPeriods\(/, f);
  }
});
