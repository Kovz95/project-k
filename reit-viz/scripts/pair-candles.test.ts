// A pair's candles on Charts (docs/indicator-set-parity-plan.md step 7, choice D1): its indicators read the alert
// engine's ratio candles (high ÷ high, low ÷ low, volume 0; stockalert/indicator/ratio.go RatioOHLCV), weekly and
// monthly from each leg's own periods, while the candles drawn stay the envelope of the four divided fields. That the
// rule is the engine's, bar for bar, is stockalert/expr's TestIndicatorParityRatioIsRatioOHLCV.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/pair-candles.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import {
  closeRatioPair,
  indicatorCandles,
  isRatioCandles,
  pairDisplayCandles,
  ratioCandles,
  ratioCandlesAt,
  ratioTagOf,
} from "@/lib/ratioCandles";
import { candlesUnder, hasVolume } from "@/lib/candleIndicators";
import { atrLine, obvLine, stochLines, vwapLine } from "@/lib/engine/charts";
import { engineOnNode } from "../server/engine";

// Charts' indicators are the alert engine's (lib/engine/charts): they compute only where it is on.
before(async () => {
  await engineOnNode();
});
import { downsampleOhlc } from "@/lib/chartFrequency";
import { resampleIndicatorBars } from "@/lib/indicatorRegistry";
import { makeFreqSourceCache } from "@/lib/indicatorInstances";
import type { OhlcBar } from "@/lib/indicators";

const bar = (time: string, o: number, h: number, l: number, c: number, volume?: number): OhlcBar => ({
  time,
  open: o,
  high: h,
  low: l,
  close: c,
  ...(volume === undefined ? {} : { volume }),
});

/** n weekdays from Mon 2024-01-01: leg A swings, leg B drifts, each with its own highs and lows. */
function legs(n = 60): { a: OhlcBar[]; b: OhlcBar[] } {
  const a: OhlcBar[] = [];
  const b: OhlcBar[] = [];
  const d = new Date(Date.UTC(2024, 0, 1));
  for (let i = 0; a.length < n; i++, d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const t = d.toISOString().slice(0, 10);
    const ca = 50 + 8 * Math.sin(i / 4) + i * 0.1;
    const cb = 20 + 2 * Math.cos(i / 7) + i * 0.02;
    a.push(bar(t, ca - 0.4, ca + 1.1 + (i % 3) * 0.3, ca - 1.3, ca, 1e6 + i));
    b.push(bar(t, cb + 0.2, cb + 0.5, cb - 0.6 - (i % 4) * 0.1, cb, 2e6 + i));
  }
  return { a, b };
}

test("the engine's rule (RatioOHLCV's three cases)", () => {
  // Aligns by date and divides: only the days both have, in the first leg's order.
  const num = [bar("2024-01-01", 10, 11, 9, 10), bar("2024-01-02", 20, 21, 19, 20), bar("2024-01-03", 30, 31, 29, 30)];
  const den = [bar("2024-01-02", 2, 2, 2, 2), bar("2024-01-03", 4, 4, 4, 4), bar("2024-01-04", 5, 5, 5, 5)];
  const r = ratioCandles(num, den);
  assert.deepEqual(r.map((x) => x.time), ["2024-01-02", "2024-01-03"]);
  assert.deepEqual(r.map((x) => x.close), [10, 7.5]);
  assert.deepEqual(r[0], { time: "2024-01-02", open: 10, high: 10.5, low: 9.5, close: 10, volume: 0 });
  // Drops a day whose second leg has any field not above zero.
  const r2 = ratioCandles(
    [bar("2024-01-01", 10, 10, 10, 10), bar("2024-01-02", 20, 20, 20, 20), bar("2024-01-03", 20, 20, 20, 20)],
    [bar("2024-01-01", 0, 0, 0, 0), bar("2024-01-02", 5, 5, 5, 5), bar("2024-01-03", 5, 5, -1, 5)],
  );
  assert.deepEqual(r2.map((x) => x.time), ["2024-01-02"]);
  // No common dates: nothing.
  assert.equal(ratioCandles([bar("2024-01-01", 1, 1, 1, 1)], [bar("2024-02-01", 1, 1, 1, 1)]).length, 0);
});

test("drawn candles stay the envelope; indicators read the engine's", () => {
  const { a, b } = legs();
  const drawn = pairDisplayCandles(a, b);
  const engine = ratioCandles(a, b);
  assert.equal(drawn.length, engine.length);
  for (let i = 0; i < drawn.length; i++) {
    const e = engine[i];
    // As Dashboard drew them before: open and close divided, high/low the extremes of the four.
    assert.equal(drawn[i].open, e.open);
    assert.equal(drawn[i].close, e.close);
    assert.equal(drawn[i].high, Math.max(e.open, e.high, e.low, e.close));
    assert.equal(drawn[i].low, Math.min(e.open, e.high, e.low, e.close));
    assert.equal(drawn[i].volume, undefined);
  }
  // The legs' own highs and lows cross over (high ÷ high below close ÷ close somewhere), so the two differ.
  assert.ok(engine.some((e, i) => e.high !== drawn[i].high));
  assert.equal(ratioTagOf(drawn)?.kind, "display");
  const read = indicatorCandles(drawn);
  assert.deepEqual(read, engine);
  assert.equal(indicatorCandles(drawn), read, "built once per drawn array");
  assert.equal(ratioTagOf(read)?.kind, "engine");
  // Anything else is read as it is.
  assert.equal(indicatorCandles(a), a);
  assert.equal(isRatioCandles(a), false);
  assert.equal(indicatorCandles(null), null);
});

/** A leg's weekly bars by hand: Monday-keyed weeks, first open, high, low, last close, dated the last day. */
function weekly(bars: OhlcBar[]): OhlcBar[] {
  const out: OhlcBar[] = [];
  let key = "";
  for (const x of bars) {
    const d = new Date(`${x.time}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const k = d.toISOString().slice(0, 10);
    const cur = out[out.length - 1];
    if (k !== key) {
      out.push({ ...x, volume: undefined });
      key = k;
    } else {
      cur.time = x.time;
      cur.high = Math.max(cur.high, x.high);
      cur.low = Math.min(cur.low, x.low);
      cur.close = x.close;
    }
  }
  return out.map(({ volume: _v, ...rest }) => rest);
}

test("weekly is each leg's weekly bars divided, as the engine's weekly pair", () => {
  const { a, b } = legs();
  const want = ratioCandles(weekly(a), weekly(b));
  const got = ratioCandlesAt({ a, b }, "weekly");
  assert.deepEqual(got, want);
  // Not the daily ratio resampled: a week's high ÷ high is not the highest daily high ÷ high.
  const resampledRatio = resampleIndicatorBars(ratioCandles(a, b).map((x) => ({ ...x })), "weekly");
  assert.deepEqual(resampledRatio.map((x) => x.time), want.map((x) => x.time));
  assert.ok(resampledRatio.some((x, i) => Math.abs(x.high - want[i].high) > 1e-12));
  // A day the ratio lacks (the second leg missing) is left out of both legs' weeks.
  const holey = { a, b: b.filter((_, i) => i !== 7) };
  const gotHoley = ratioCandlesAt(holey, "weekly");
  const keep = new Set(ratioCandles(holey.a, holey.b).map((x) => x.time));
  assert.deepEqual(gotHoley, ratioCandles(weekly(a.filter((x) => keep.has(x.time))), weekly(holey.b)));
});

test("the resamplers keep a pair a pair", () => {
  const { a, b } = legs();
  const drawn = pairDisplayCandles(a, b);
  // Charts' W view (chartFrequency.downsampleOhlc): the drawn candles resample as drawn, and the indicators read
  // each leg's own weeks, on the same bars.
  const drawnW = downsampleOhlc(drawn, "weekly");
  assert.deepEqual(ratioTagOf(drawnW), { ...ratioTagOf(drawn)!, freq: "weekly" });
  const readW = indicatorCandles(drawnW);
  assert.deepEqual(readW, ratioCandles(weekly(a), weekly(b)));
  assert.deepEqual(readW.map((x) => x.time), drawnW.map((x) => x.time));
  // A W instance on a daily pane (indicatorRegistry.resampleIndicatorBars on the engine's daily candles).
  const read = indicatorCandles(drawn);
  const instW = resampleIndicatorBars(read, "weekly");
  assert.deepEqual(instW, ratioCandles(weekly(a), weekly(b)));
  assert.equal(ratioTagOf(instW)?.freq, "weekly");
  // Monthly too.
  const instM = resampleIndicatorBars(read, "monthly");
  assert.equal(instM.length, 3);
  const month = (bars: OhlcBar[], m: string) => bars.filter((x) => x.time.startsWith(m));
  const feb = (bars: OhlcBar[]) => month(bars, "2024-02");
  assert.equal(instM[1].high, Math.max(...feb(a).map((x) => x.high)) / Math.max(...feb(b).map((x) => x.high)));
  assert.equal(instM[1].low, Math.min(...feb(a).map((x) => x.low)) / Math.min(...feb(b).map((x) => x.low)));
  // The sub-panes' per-frequency cache goes through the same resampler.
  const cache = makeFreqSourceCache(read.map((x) => ({ time: x.time, value: x.close })), read);
  assert.deepEqual(cache.ohlc("weekly"), instW);
  // Untagged bars resample as before.
  assert.equal(ratioTagOf(resampleIndicatorBars(a, "weekly")), undefined);
  assert.equal(ratioTagOf(downsampleOhlc(a, "weekly")), undefined);
});

test("candlesUnder gives a pair's line the engine's candles, only when the line is the pair's own closes", () => {
  const { a, b } = legs();
  const drawn = pairDisplayCandles(a, b);
  const line = drawn.map((x) => ({ time: x.time, value: a.find((y) => y.time === x.time)!.close / b.find((y) => y.time === x.time)!.close }));
  const under = candlesUnder(line, drawn);
  assert.ok(under);
  assert.deepEqual(under, ratioCandles(a, b));
  // Still a pair's, so a W instance reads each leg's weeks.
  assert.deepEqual(resampleIndicatorBars(under!, "weekly"), ratioCandles(weekly(a), weekly(b)));
  // A shorter line (a window) gets the candles under it, still the pair's.
  const tail = candlesUnder(line.slice(-20), drawn);
  assert.deepEqual(tail, ratioCandles(a, b).slice(-20));
  // A line from other prices (a leg's adjusted closes): its closes stand in, never mixed with the candles.
  assert.equal(candlesUnder(line.map((p) => ({ ...p, value: p.value * 1.01 })), drawn), null);
  // A stock's own candles: as before, no close check.
  assert.ok(candlesUnder(a.map((x) => ({ time: x.time, value: 0 })), a));
});

test("a pair trades nothing: OBV and VWAP say so, as the engine's", () => {
  const { a, b } = legs();
  const read = indicatorCandles(pairDisplayCandles(a, b));
  assert.equal(hasVolume(read), false);
  assert.equal(hasVolume(a), true);
  const obv = obvLine(read);
  assert.equal(obv.volume, false);
  assert.ok(obv.line.every((p) => p.value === 0));
  const vwap = vwapLine(read);
  assert.equal(vwap.volume, false);
  assert.equal(vwap.line.length, 0, "no reading, as the engine's vwap over ratio candles");
  // High/low indicators read the pair's own highs and lows.
  const atr = atrLine(read, 14);
  const atrCloses = atrLine(read.map((x) => ({ ...x, open: x.close, high: x.close, low: x.close })), 14);
  assert.ok(atr.length > 0 && atr.some((p, i) => Math.abs(p.value - atrCloses[i].value) > 1e-9));
  assert.ok(stochLines(read, 14, 3).k.length > 0);
});

test("which relative-value series is a pair's price", () => {
  assert.equal(closeRatioPair({ ticker: "RELVAL", pair: "AAA/BBB", metric: "close", id: "relval:close:AAA:BBB:3" }), "AAA/BBB");
  // Dashboard's loadPairRatio names the price ratio "ratio".
  assert.equal(closeRatioPair({ ticker: "RELVAL", pair: "AAA/BBB", metric: "ratio", id: "relval:close:AAA:BBB:1" }), "AAA/BBB");
  assert.equal(closeRatioPair({ ticker: "RELVAL", pair: "AAA/BBB", metric: "ratio", id: "relval:P/FFO FY2:AAA:BBB:1" }), null);
  assert.equal(closeRatioPair({ ticker: "RELVAL", pair: "AAA/BBB", metric: "P/FFO FY2", id: "relval:P/FFO FY2:AAA:BBB:2" }), null);
  assert.equal(closeRatioPair({ ticker: "AAA", metric: "close" }), null);
  assert.equal(closeRatioPair({ ticker: "RELVAL", metric: "close" }), null);
  assert.equal(closeRatioPair(null), null);
});
