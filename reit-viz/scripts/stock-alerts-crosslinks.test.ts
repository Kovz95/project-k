// Cross-links between viz and the Stock Alerts pages (merge plan P7): the
// symbol rules, alert conditions → Charts indicators, and Universal Screener
// signals → Add Alert conditions (checked through the alert app's own
// serializer, so the strings are what Add Alert would save).
// Run: npx tsx --test scripts/stock-alerts-crosslinks.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { toChartSymbol, toAlertTicker } from "@/stock-alerts/viz/symbols";
import { conditionCalls, conditionIndicators, valuationKeysIn } from "@/stock-alerts/viz/condition-indicators";
import { universalSetupCondition, universalSetupPrefill } from "@/stock-alerts/viz/universal-prefill";
import { addAlertHref } from "@/stock-alerts/viz/create-alert";
import { conditionEntryToExpression } from "@/stock-alerts/app/alerts/add/_components/types";
import type { HandoffIndicator } from "@/lib/chartIndicatorHandoff";

/** The Alert indicator the hand-off opens for an engine expression: on the candles when it is in price units. */
const alertLine = (expr: string, onPrice = false): HandoffIndicator =>
  ({ kind: "registry", id: onPrice ? "alertexprprice" : "alertexpr", params: {}, text: { expr } });

test("alert-app symbols → Charts (Yahoo) symbols", () => {
  const sym = (s: string, ex = "", isin = "") => toChartSymbol(s, ex, isin);
  assert.deepEqual(sym("AAPL", "NASDAQ"), { kind: "symbol", symbol: "AAPL" });
  assert.deepEqual(sym("gold.ax", "ASX"), { kind: "symbol", symbol: "GOLD.AX" });
  assert.deepEqual(sym("MOL.BD", "BUDAPEST"), { kind: "symbol", symbol: "MOL.BD" });
  assert.deepEqual(sym("SNN.BU", "BUCHAREST SPOT"), { kind: "symbol", symbol: "SNN.RO" });
  assert.deepEqual(sym("FESTI.IS", "OMX NORDIC ICELAND"), { kind: "symbol", symbol: "FESTI.IC" });
  assert.deepEqual(sym("A1CAP.IS", "ISTANBUL"), { kind: "symbol", symbol: "A1CAP.IS" });
  assert.deepEqual(sym("AD-UT.TO", "TORONTO"), { kind: "symbol", symbol: "AD-UN.TO" });
  assert.deepEqual(sym("AGUAS.A.SN", "SANTIAGO"), { kind: "symbol", symbol: "AGUAS-A.SN" });
  assert.deepEqual(sym("500002.NS", "BSE INDIA", "INE117A01022"), { kind: "isin", isin: "INE117A01022" });
  assert.equal(sym("500002.NS", "BSE INDIA").kind, "none");
  assert.deepEqual(sym("BSE.NS", "NSE INDIA"), { kind: "symbol", symbol: "BSE.NS" });
  assert.equal(sym("KOEI.HR", "ZAGREB").kind, "none");
});

test("Charts symbols → alert-app symbols: the listing migration 021 gave each name", () => {
  // Since migration 021 the alert database spells these as FMP and Yahoo do, so a
  // listing goes to Charts and comes back as itself.
  for (const [fmp, ex] of [["FESTI.IC", "OMX NORDIC ICELAND"], ["AD-UN.TO", "TORONTO"], ["AGUAS-A.SN", "SANTIAGO"], ["RELIANCE.BO", "BSE INDIA"], ["BT-A.L", "LONDON"], ["AAPL", "NASDAQ"], ["0700.HK", "HONG KONG"]]) {
    const cs = toChartSymbol(fmp, ex);
    assert.deepEqual(cs, { kind: "symbol", symbol: fmp });
    assert.equal(toAlertTicker(fmp), fmp);
  }
  // The old spellings (an alert link from before the migration) still reach the new listing.
  for (const [yahoo, listing] of [["FESTI.IS", "FESTI.IC"], ["AD-UT.TO", "AD-UN.TO"], ["AGUAS.A.SN", "AGUAS-A.SN"], ["BT.A.L", "BT-A.L"], ["500325.BO", "RELIANCE.BO"], ["500325.NS", "RELIANCE.BO"]]) {
    assert.equal(toAlertTicker(yahoo), listing, yahoo);
  }
  // Bucharest isn't on FMP; a Yahoo .RO symbol still turns into the alert app's old spelling.
  assert.equal(toAlertTicker("SNN.RO"), "SNN.BU");
  assert.equal(toAlertTicker("o"), "O");
});

test("alert conditions → Charts indicators (what prod's alerts use, and the shorthand forms)", () => {
  assert.deepEqual(conditionIndicators(["rsi(14)[-1] < 30"]), { indicators: [{ kind: "builtin", key: "rsi", params: { period: 14 } }], omitted: [], engine: [] });
  // Both RSI conditions of an alert draw one pane.
  assert.equal(conditionIndicators(["rsi(14)[-1] < 30", "rsi(14)[-1] > 70"]).indicators.length, 1);
  // The engine's own HARSI: Charts' copy of it, "HARSI (alert version)".
  assert.deepEqual(conditionIndicators(["harsi_flip(period=14, smoothing=1)[-1] > 0"]), {
    indicators: [{ kind: "registry", id: "harsialert", params: { rsiLength: 14, smoothing: 1, maType: 1, maPeriod: 9 } }], omitted: [], engine: [],
  });
  assert.deepEqual(conditionIndicators(["rsi(14)[-1] < 30"], "1wk").indicators, [{ kind: "builtin", key: "rsi", params: { period: 14 }, freq: "weekly" }]);
  assert.deepEqual(conditionIndicators(["macd_bullish_crossover"]).indicators, [{ kind: "builtin", key: "macd", params: { fast: 12, slow: 26, signal: 9 } }]);
  assert.deepEqual(conditionIndicators(["macd(8, 21, 5, type=line)[-1] > macd(8, 21, 5, type=signal)[-1]"]).indicators, [{ kind: "builtin", key: "macd", params: { fast: 8, slow: 21, signal: 5 } }]);
  assert.deepEqual(conditionIndicators(["close[-1] < bbands(20, 2.5, type='lower')[-1]"]).indicators, [{ kind: "builtin", key: "bollinger", params: { period: 20, mult: 2.5 } }]);
  assert.deepEqual(conditionIndicators(["price_above_upper_band"]).indicators, [{ kind: "builtin", key: "bollinger", params: { period: 20, mult: 2 } }]);
  assert.deepEqual(conditionIndicators(["price_cross_above_ma: 50 (EMA)"]).indicators, [{ kind: "ma", maType: "ema", period: 50 }]);
  assert.deepEqual(conditionIndicators(["ma_crossover: 50 > 200"]).indicators, [{ kind: "ma", maType: "sma", period: 50 }, { kind: "ma", maType: "sma", period: 200 }]);
  assert.deepEqual(conditionIndicators(["close[-1] > sma(200)[-1]"]).indicators, [{ kind: "ma", maType: "sma", period: 200 }]);
  // What Charts has no indicator of its own for: the engine's own line, the Alert indicator (step 6, part 2).
  assert.deepEqual(conditionIndicators(["rsi(14, input=obv())[-1] < 30"]), {
    indicators: [alertLine("rsi(14, input=obv())"), { kind: "builtin", key: "obv", params: {} }], omitted: [], engine: ["rsi(14, input=obv())"],
  });
  // An event: the trendlines it reads, as Charts' own indicator (the engine's, step 3 part 3b), and the event itself.
  assert.deepEqual(conditionIndicators(["auto_trendline_cross_any(length=10)[-1] == 1"]).indicators, [
    { kind: "registry", id: "auto_trendlines", params: { length: 10 } }, alertLine("auto_trendline_cross_any(length=10)"),
  ]);
  // Charts' own HARSI, which the "HARSI (Charts version)" conditions read.
  assert.deepEqual(conditionIndicators(["harsi_charts_flip(period=14, candle_smoothing=1)[-1] == 2"]), {
    indicators: [{ kind: "registry", id: "harsi", params: { rsiLength: 14, candleSmoothing: 1, stochFit: 80, rsiSmoothed: 1 } }], omitted: [], engine: [],
  });
  // The other indicators both apps define alike.
  const reg = (c: string) => conditionIndicators([c]).indicators.map((i) => (i.kind === "registry" ? [i.id, ...Object.values(i.params)] : i));
  assert.deepEqual(reg("plus_di(14)[-1] > minus_di(14)[-1]"), [["adx", 14]]);
  assert.deepEqual(reg("stoch_k(21, 5, 4)[-1] < 20"), [["slowstoch", 21, 5, 4]]);
  // Its %K smoothing is always 3 (the list's `fixed`, after the settings it reads).
  assert.deepEqual(reg("slow_stoch_k(smooth_k=10, smooth_d=5)[-1] < 20"), [["slowstoch", 10, 5, 3]]);
  assert.deepEqual(reg("Close[-1] > keltner_upper(20, 1.5, 10)[-1]"), [["keltner", 20, 1.5, 10]]);
  assert.deepEqual(reg("supertrend(14, multiplier=2.0)[-1] > 0"), [["supertrend", 14, 2]]);
  // Unshifted (no visual=True): the engine reads the cloud on the bar it is worked out for, so Charts draws it there.
  assert.deepEqual(reg("Close[-1] > ichimoku_cloud_top()[-27]"), [["ichimoku", 9, 26, 52, 0]]);
  assert.deepEqual(reg("macd_sr_break_up(12, 26, 9, 6)[-1] == 1"), [["macdsr", 12, 26, 9, 20, 0]]);
  assert.deepEqual(reg("macd_sr_support(fast=8, slow=21, signal=5, lookback=6, max_levels=10)[-1] > 0"), [["macdsr", 8, 21, 5, 10, 0]]);
  // Removed by a close through the level: Charts' "Removed by" setting.
  assert.deepEqual(reg("macd_sr_support(12, 26, 9, 6, break_rule='close')[-1] > 0"), [["macdsr", 12, 26, 9, 20, 1]]);
  // MACD's settings by either name (Add Alert's MA-input picker writes fast=).
  assert.deepEqual(conditionIndicators(["macd_line(fast=8, slow=21, signal=5)[-1] > 0"]).indicators, [{ kind: "builtin", key: "macd", params: { fast: 8, slow: 21, signal: 5 } }]);
  assert.deepEqual(conditionIndicators(["macd_signal(8, 21, 5)[-1] > 0"]).indicators, [{ kind: "builtin", key: "macd", params: { fast: 8, slow: 21, signal: 5 } }]);
  // Inside a crossing, and each on its own timeframe.
  assert.deepEqual(conditionIndicators(["crossover(ema(10), ema(50))[-1] == 1"]).indicators, [{ kind: "ma", maType: "ema", period: 10 }, { kind: "ma", maType: "ema", period: 50 }]);
  assert.deepEqual(conditionIndicators(["(Close[-1] > ema(20)_weekly[-1]) and (rsi(14)[-1] < 40)"], "1d").indicators, [
    { kind: "ma", maType: "ema", period: 20, freq: "weekly" }, { kind: "builtin", key: "rsi", params: { period: 14 } },
  ]);
  assert.deepEqual(conditionIndicators(["Close[-1] > kama(length=50)[-1]"]).indicators, [{ kind: "ma", maType: "kama", period: 50 }]);
  // Settings Charts' version doesn't have: not drawn wrong, but as the engine's own line, on the candles.
  assert.deepEqual(conditionIndicators(["Close[-1] > alma(20, 0.5, 6)[-1]"]), { indicators: [alertLine("alma(20, 0.5, 6)", true)], omitted: [], engine: ["alma(20, 0.5, 6)"] });
  // Add Alert's FRAMA at its default FC and SC is Charts' FRAMA (the same numbers since 2026-12-15); other FC/SC aren't.
  assert.deepEqual(conditionIndicators(["FRAMA(df, length=50, FC=1, SC=198)[-1] < Close[-1]"]).indicators, [{ kind: "ma", maType: "frama", period: 50 }]);
  assert.deepEqual(conditionIndicators(["FRAMA(df, length=50, FC=4, SC=300)[-1] < Close[-1]"]).indicators, [alertLine("FRAMA(df, length=50, FC=4, SC=300)", true)]);
  // A price level has no line at all: named.
  assert.deepEqual(conditionIndicators(["volume_ratio(20)[-1] > 1.5", "price_above: 150"]), {
    indicators: [{ kind: "registry", id: "volume_ratio", params: { period: 20 } }], omitted: ["PRICE_ABOVE"], engine: [],
  });
});

test("alert conditions → Charts indicators: the statistics, on the close, at settings Charts' panel takes", () => {
  const reg = (c: string) => conditionIndicators([c]).indicators.map((i) => (i.kind === "registry" ? [i.id, i.params] : i));
  const engine = (c: string) => conditionIndicators([c]).engine;
  // What Add Alert writes for each, and the forms the parser reads (z-scores: input then lookback; the rest: the window).
  assert.deepEqual(reg("zscore(Close, lookback=63)[-1] > 2"), [["zscore", { window: 63 }]]);
  assert.deepEqual(reg("zscore(close, 30)[-1] > 2"), [["zscore", { window: 30 }]]);
  assert.deepEqual(reg("zscore(lookback=40)[-1] > 2"), [["zscore", { window: 40 }]]);
  assert.deepEqual(reg("robust_zscore(Close, lookback=20)[-1] > 2"), [["robustz", { window: 20 }]]);
  assert.deepEqual(reg("winsor_zscore(Close, lookback=20, limit=0.05)[-1] > 2"), [["winsorz", { window: 20, clipPct: 5 }]]);
  assert.deepEqual(reg("winsor_zscore(Close, lookback=20, limit=0.025)[-1] > 2"), [["winsorz", { window: 20, clipPct: 2.5 }]]);
  assert.deepEqual(reg("percent_rank(timeperiod=252)[-1] > 80"), [["pctrank", { window: 252 }]]);
  assert.deepEqual(reg("percent_rank(126)[-1] < 20"), [["pctrank", { window: 126 }]]);
  assert.deepEqual(reg("skew(timeperiod=20)[-1] > 0"), [["skew", { window: 20 }]]);
  assert.deepEqual(reg("kurtosis(30)[-1] > 1"), [["kurtosis", { window: 30 }]]);
  assert.deepEqual(reg("entropy(timeperiod=20, bins=8)[-1] > 0.8"), [["entropy", { window: 20, bins: 8 }]]);
  assert.deepEqual(reg("entropy(timeperiod=63)[-1] > 0.8"), [["entropy", { window: 63, bins: 8 }]]);
  // Charts' reads the chart's close: a statistic of another series is the engine's own line.
  assert.deepEqual(engine("zscore(rsi(14), lookback=20)[-1] > 2"), ["zscore(rsi(14), lookback=20)"]);
  assert.deepEqual(engine("skew(timeperiod=20, input=rsi(14))[-1] > 0"), ["skew(timeperiod=20, input=rsi(14))"]);
  // Settings Charts' panel doesn't take (skew needs 10 bars, Clip % runs 1 to 25) or a smoothed rank: not drawn wrong,
  // the engine's own line.
  assert.deepEqual(engine("skew(timeperiod=5)[-1] > 0"), ["skew(timeperiod=5)"]);
  assert.deepEqual(engine("winsor_zscore(Close, lookback=20, limit=0)[-1] > 2"), ["winsor_zscore(Close, lookback=20, limit=0)"]);
  assert.deepEqual(engine("zscore(Close, lookback=20.5)[-1] > 2"), ["zscore(Close, lookback=20.5)"]);
  assert.deepEqual(engine("percent_rank(timeperiod=252, output_smooth='sma', output_smooth_len=5)[-1] > 80"), ["percent_rank(timeperiod=252, output_smooth='sma', output_smooth_len=5)"]);
  assert.deepEqual(engine("zscore(Close, lookback=63)[-1] > 2"), []);
  assert.deepEqual(reg("percent_rank(timeperiod=252, output_smooth='none')[-1] > 80"), [["pctrank", { window: 252 }]]);
  // A percentile is one of Charts' Percentile Bands: its middle line, at the percentile (step 8, batch 4). Smoothed, or
  // of another series, it is the engine's own line.
  assert.deepEqual(reg("Close[-1] > percentile(timeperiod=252, percentile=80)[-1]"), [["pctlbands", { window: 252, midPct: 80, method: 0 }]]);
  assert.deepEqual(reg("percentile(63, 20, method='nearest')[-1] < Close[-1]"), [["pctlbands", { window: 63, midPct: 20, method: 1 }]]);
  assert.deepEqual(engine("percentile(timeperiod=252, percentile=80, smooth=5, smooth_type='ema')[-1] > 0"), ["percentile(timeperiod=252, percentile=80, smooth=5, smooth_type='ema')"]);
  assert.deepEqual(engine("percentile(timeperiod=252, percentile=80, input=rsi(14))[-1] > 0"), ["percentile(timeperiod=252, percentile=80, input=rsi(14))"]);
  // Charts' Trend Template, told its frame, and its Fractional Difference (batch 5). Of another series, the engine's own.
  assert.deepEqual(reg("trend_template(frame='weekly')[-1] >= 7"), [["trendtpl", { aboveLow: 30, withinHigh: 25, slopeMonths: 1, frame: 2 }]]);
  assert.deepEqual(reg("trend_template('daily', above_low=25, slope_months=2)[-1] >= 6"), [["trendtpl", { aboveLow: 25, withinHigh: 25, slopeMonths: 2, frame: 1 }]]);
  assert.deepEqual(reg("frac_diff(0.4)[-1] > frac_diff(0.4)[-6]"), [["fracdiff", { d: 0.4 }]]);
  assert.deepEqual(engine("frac_diff(0.4, input=rsi(14))[-1] > 0"), ["frac_diff(0.4, input=rsi(14))"]);
});

test("alert conditions → Charts indicators: the engine's own HARSI, read as the parser reads it", () => {
  const harsi = (c: string) => conditionCalls(c).map((x) => (typeof x.drawn === "string" ? x.drawn : x.drawn.kind === "registry" ? [x.drawn.id, x.drawn.params] : x.drawn));
  const at = (rsiLength: number, smoothing: number, maType = 1, maPeriod = 9) => ["harsialert", { rsiLength, smoothing, maType, maPeriod }];
  // Add Alert's forms. The close and its MA at the same lengths are one pane.
  assert.deepEqual(harsi("harsi_close(period=14, smoothing=1)[-1] > 0"), [at(14, 1)]);
  assert.deepEqual(harsi("(harsi_rsi(period=7, smoothing=3)[-1] >= -20) and (harsi_rsi(period=7, smoothing=3)[-1] <= 20)"), [at(7, 3), at(7, 3)]);
  assert.deepEqual(harsi("harsi_close(period=14, smoothing=1)[-1] > harsi_ma(period=9, ma_type='EMA', harsi_period=14, smoothing=1)[-1]"), [at(14, 1), at(14, 1)]);
  assert.equal(conditionIndicators(["harsi_close(period=14, smoothing=1)[-1] > harsi_ma(period=9, ma_type='EMA', harsi_period=14, smoothing=1)[-1]"]).indicators.length, 1);
  assert.deepEqual(harsi("harsi_ma(period=20, ma_type='RMA', harsi_period=21, smoothing=2)[-1] > 0"), [at(21, 2, 4, 20)]);
  // Positional: harsi_flip (and its alias) take the smoothing second; harsi_close drops a second number, as the engine does.
  assert.deepEqual(harsi("harsi_flip(7, 3)[-1] == 2"), [at(7, 3)]);
  assert.deepEqual(harsi("harsi(21, 2)[-1] == 1"), [at(21, 2)]);
  assert.deepEqual(harsi("harsi_close(10, 4)[-1] > 0"), [at(10, 1)]);
  assert.deepEqual(harsi("harsi_flip(timeperiod=9)[-1] > 0"), [at(9, 1)]);
  // Settings the panel doesn't take, and an average it doesn't draw, are named.
  assert.deepEqual(harsi("harsi_flip(period=1, smoothing=1)[-1] > 0"), ["HARSI (alert version) at settings Charts' panel doesn't take"]);
  assert.deepEqual(harsi("harsi_close(period=14.5, smoothing=1)[-1] > 0"), ["HARSI (alert version) at settings Charts' panel doesn't take"]);
  assert.deepEqual(harsi("harsi_ma(period=9, ma_type='DEMA', harsi_period=14, smoothing=1)[-1] > 0"), ["HARSI (alert version) with a DEMA average"]);
  // Charts' own HARSI is still what harsi_charts_* reads: its RSI type, Wilder's unless the call says 'simple', and its
  // %K and %D (which don't read the RSI, so they leave its type alone).
  assert.deepEqual(harsi("harsi_charts_flip(timeperiod=14, candle_smoothing=1)[-1] == 2"), [["harsi", { rsiLength: 14, candleSmoothing: 1, stochFit: 80, rsiSmoothed: 1 }]]);
  assert.deepEqual(harsi("harsi_charts_rsi(10, 2, rsi_type='simple')[-1] > 0"), [["harsi", { rsiLength: 10, candleSmoothing: 2, stochFit: 80, rsiSmoothed: 0 }]]);
  assert.deepEqual(harsi("harsi_charts_k(9, 2, 3)[-1] > harsi_charts_d(9, 2, 3, 4)[-1]"), [
    ["harsi", { stochLength: 9, smoothK: 2, candleSmoothing: 3 }],
    ["harsi", { stochLength: 9, smoothK: 2, candleSmoothing: 3, smoothD: 4 }],
  ]);
});

test("alert conditions → Charts indicators: Ichimoku, its spans drawn where the engine reads them", () => {
  const ich = (c: string) => {
    const r = conditionIndicators([c]);
    return r.indicators.map((i) => (i.kind === "registry" ? (i.text ? [i.id, i.text.expr] : [i.id, i.params]) : i));
  };
  const P = (conv: number, base: number, spanB: number, displacement: number) => [["ichimoku", { conv, base, spanB, displacement }]];
  // Add Alert's cloud conditions (visual=True): the engine reads the cloud `displacement` bars on, as Charts draws it.
  const CLOUD = "conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26, visual=True";
  assert.deepEqual(ich(`Close[-1] > ichimoku_cloud_top(${CLOUD})[-1]`), P(9, 26, 52, 26));
  assert.deepEqual(ich(`ichimoku_cloud_signal(${CLOUD})[-1] == 1`), P(9, 26, 52, 26));
  assert.deepEqual(ich("Close[-1] < ichimoku_cloud_bottom(conversion_periods=7, base_periods=22, span_b_periods=44, displacement=22, visual=True)[-1]"), P(7, 22, 44, 22));
  // Without visual the engine reads the spans unshifted: Charts draws them with a displacement of 0.
  assert.deepEqual(ich("Close[-1] > ichimoku_span_a(conversion_periods=9, base_periods=26, displacement=26)[-1]"), P(9, 26, 52, 0));
  assert.deepEqual(ich("Close[-1] > ichimoku_cloud_top(displacement=30, visual=False)[-1]"), P(9, 26, 52, 0));
  // Each function's own keywords, as the engine reads them: Span B takes `periods` (not span_b_periods), the Tenkan
  // `periods` (not conversion_periods, which it ignores).
  assert.deepEqual(ich("Close[-1] > ichimoku_span_b(periods=44, span_b_periods=60, displacement=22, visual=True)[-1]"), P(9, 26, 44, 22));
  assert.deepEqual(ich("ichimoku_conversion(periods=12)[-1] > ichimoku_base(periods=30)[-1]"), [...P(12, 26, 52, 26), ...P(9, 30, 52, 26)]);
  assert.deepEqual(ich("Close[-1] > ichimoku_conversion(conversion_periods=12)[-1]"), P(9, 26, 52, 26));
  // The lagging span (the close): Charts' Chikou, drawn `displacement` bars back beside the close it is compared with.
  assert.deepEqual(ich("ichimoku_lagging(displacement=26, visual=True)[-1] > Close[-27]"), P(9, 26, 52, 26));
  // Settings Charts' panel doesn't take, a number by position or a keyword the engine doesn't know: the engine's line,
  // on the candles.
  const own = (e: string) => [["alertexprprice", e]];
  assert.deepEqual(ich("Close[-1] > ichimoku_span_b(periods=400, visual=True)[-1]"), own("ichimoku_span_b(periods=400, visual=True)"));
  assert.deepEqual(ich("Close[-1] > ichimoku_cloud_top(displacement=26.5, visual=True)[-1]"), own("ichimoku_cloud_top(displacement=26.5, visual=True)"));
  assert.deepEqual(ich("Close[-1] > ichimoku_conversion(12)[-1]"), own("ichimoku_conversion(12)"));
  assert.deepEqual(ich("Close[-1] > ichimoku_base(periods=26, offset=2)[-1]"), own("ichimoku_base(periods=26, offset=2)"));
});

test("Universal Screener signals → the alert condition Add Alert would save", () => {
  const expr = (id: string, preset: string, dir: "long" | "short", bars?: "daily" | "weekly") => {
    const c = universalSetupCondition(id, preset, dir, bars);
    return c ? conditionEntryToExpression({ id: "x", ...c }) : null;
  };
  assert.equal(expr("tech.rsi_extreme", "r14_30", "long"), "rsi(14)[-1] < 30");
  assert.equal(expr("tech.rsi_extreme", "r14_30", "short"), "rsi(14)[-1] > 70");
  assert.equal(expr("tech.macd_cross", "m12_26_9", "long"), "macd_bullish_crossover");
  assert.equal(expr("tech.macd_cross", "m12_26_9", "short"), "macd_bearish_crossover");
  assert.equal(expr("tech.bollinger_touch", "b20_2", "long"), "close[-1] < bbands(20, 2, type='lower')[-1]");
  assert.equal(expr("tech.ma_cross", "s50_200", "long"), "ma_crossover: 50 > 200");
  // No entry of the form's own: carried as an expression (compared in condition-bridge.test.ts).
  assert.equal(expr("tech.ma_cross", "e10_30", "long"), "ema(10)[-1] > ema(30)[-1]");
  assert.equal(expr("tech.ma_cross", "s50_200", "short"), "sma(50)[-1] < sma(200)[-1]");
  assert.ok(expr("tech.williams_r", "wr14", "long")?.startsWith("willr(14)[-1]"));
  // No equivalent at all.
  assert.equal(expr("event.volume_spike", "", "long"), null);
});

test("a Universal Screener row's pre-fill and its Add Alert URL", () => {
  const row = { subject: "AAPL", signalId: "tech.rsi_extreme", presetId: "r14_30", direction: "long" as const, signalLabel: "RSI extreme", paramsLabel: "14 · 30/70" };
  const p = universalSetupPrefill(row, "weekly");
  assert.equal(p.timeframe, "1wk");
  assert.equal(p.once, true);
  const url = new URL(addAlertHref(p), "http://x");
  assert.equal(url.pathname, "/alerts/add");
  assert.equal(url.searchParams.get("ticker"), "AAPL");
  assert.equal(url.searchParams.get("once"), "1");
  assert.deepEqual(JSON.parse(url.searchParams.get("conditions")!), [{ category: "rsi", type: "rsi_oversold", params: { rsiPeriod: 14, oversoldLevel: 30 } }]);
  // A signal on a valuation metric: ticker only.
  const metric = universalSetupPrefill({ ...row, source: "pe" });
  assert.equal(metric.conditions, undefined);
  // A ratio, with the Yahoo spellings undone.
  const pair = new URL(addAlertHref({ symbol: "SNN.RO/TLV.RO", from: "Charts" }), "http://x");
  assert.equal(pair.searchParams.get("ticker"), "SNN.BU");
  assert.equal(pair.searchParams.get("ticker2"), "TLV.BU");
});

test("the hand-off reads the indicator list (step 5): defaults, bare names, settings Charts can't take", () => {
  const ind = (c: string) => conditionIndicators([c]);
  // A bare call runs at the engine's defaults, which the hand-off now draws (it drew KAMA at 20, ROC at 12).
  assert.deepEqual(ind("Close[-1] > kama()[-1]").indicators, [{ kind: "ma", maType: "kama", period: 21 }]);
  assert.deepEqual(ind("roc()[-1] > 0").indicators, [{ kind: "builtin", key: "roc", params: { period: 10 } }]);
  // MACD's keywords, both spellings.
  assert.deepEqual(ind("macd(fast=8, slow=21, signal=5, type=signal)[-1] > 0").indicators, [{ kind: "builtin", key: "macd", params: { fast: 8, slow: 21, signal: 5 } }]);
  // A bare name the engine knows (Add Alert's TD Combo), not a keyword's value (type=line) or a string.
  assert.deepEqual(ind("(td_combo[-1] == 13) and (td_combo[-2] != 13)"), { indicators: [{ kind: "registry", id: "tdcombo", params: {} }], omitted: [], engine: [] });
  assert.deepEqual(conditionCalls("macd(12, 26, 9, type=line)[-1] > 0").map((c) => c.name), ["macd"]);
  assert.deepEqual(conditionCalls("ma_distance_pct(50, ma_type='sma')[-1] < 2").map((c) => c.name), ["ma_distance_pct"]);
  // TTM Squeeze has one length: the engine's Keltner length (20 when not given) must be its Bollinger length.
  assert.deepEqual(ind("squeeze_on(20)[-1] == 1").indicators, [{ kind: "registry", id: "ttmsqueeze", params: { length: 20, bbMult: 2, kcMult: 1.5 } }]);
  assert.deepEqual(ind("squeeze_on(14)[-1] == 1").engine, ["squeeze_on(14)"]);
  assert.deepEqual(ind("squeeze_on(14, 14)[-1] == 1").indicators, [{ kind: "registry", id: "ttmsqueeze", params: { length: 14, bbMult: 2, kcMult: 1.5 } }]);
  // MA Slope: its type is Charts' index; only the averages the fixtures prove.
  assert.deepEqual(ind("ma_slope_curve_slope(50, ma_type='SMA')[-1] > 0").indicators, [{ kind: "registry", id: "maslope", params: { period: 50, lookback: 3, maType: 0 } }]);
  assert.deepEqual(ind("ma_slope_curve_slope(50, ma_type='HMA')[-1] > 0").indicators, [{ kind: "registry", id: "maslope", params: { period: 50, lookback: 3, maType: 3 } }]);
  assert.deepEqual(ind("ma_slope_curve_slope(50, ma_type='DEMA')[-1] > 0").engine, ["ma_slope_curve_slope(50, ma_type='DEMA')"]);
  // The Slow Stochastic, as Charts' with %K smoothed by 3.
  assert.deepEqual(ind("slow_stoch_d(9, 5)[-1] < 20").indicators, [{ kind: "registry", id: "slowstoch", params: { kPeriod: 9, dPeriod: 5, slowing: 3 } }]);
  // Historical volatility: annualized by the alert's `annual` (252 unless given) on any bars, as Charts' Bars per year.
  assert.deepEqual(ind("hist_vol(21)[-1] > 0.3"), { indicators: [{ kind: "registry", id: "realizedvol", params: { window: 21, ppy: 252 } }], omitted: [], engine: [] });
});

test("both forms on both sides (indicator-gaps plan §3.1): each Add Alert form opens as the Charts setting that draws it", () => {
  const ind = (c: string) => conditionIndicators([c]).indicators;
  const reg = (id: string, params: Record<string, number>) => [{ kind: "registry", id, params }];
  // TD REI: DeMark's range filter is the engine's default, every bar counts with filter='off' (Charts' default).
  assert.deepEqual(ind("td_rei(5)[-1] > 40"), reg("tdrei", { period: 5, filter: 1 }));
  assert.deepEqual(ind("td_rei(8, filter='off')[-1] > 40"), reg("tdrei", { period: 8, filter: 0 }));
  // TD Sequential's countdown: the bar-8 rule unless deferral='off'; the aggressive countdown has none.
  assert.deepEqual(ind("(td_countdown(flavor='standard')[-1] == 13) and (td_countdown(flavor='standard')[-2] != 13)"), reg("tdseq", { aggressive: 0, deferral: 1, signalsOnly: 0 }));
  assert.deepEqual(ind("(td_countdown(flavor='standard', deferral='off')[-1] == 13) and (td_countdown(flavor='standard', deferral='off')[-2] != 13)"), reg("tdseq", { aggressive: 0, deferral: 0, signalsOnly: 0 }));
  assert.deepEqual(ind("(td_countdown(flavor='aggressive')[-1] == 13) and (td_countdown(flavor='aggressive')[-2] != 13)"), reg("tdseq", { aggressive: 1, deferral: 1, signalsOnly: 0 }));
  assert.deepEqual(ind("td_setup[-1] == 9"), reg("tdseq", { aggressive: 0, deferral: 1, signalsOnly: 0 }));
  // TDST: the setup bars' own high and low unless hl='true_range' (Charts' default).
  assert.deepEqual(ind("Close[-1] > tdst_resistance[-1]"), reg("tdst", { trueHL: 0 }));
  assert.deepEqual(ind("Close[-1] < tdst_support(hl='true_range')[-1]"), reg("tdst", { trueHL: 1 }));
  // % from MA: unsigned unless sign='signed' (Charts' default); an SMA only, as the list requires.
  assert.deepEqual(ind("ma_distance_pct(50, ma_type='SMA', sign='signed')[-1] > 5"), reg("madist", { period: 50, absolute: 0, maType: 0 }));
  assert.deepEqual(ind("ma_distance_pct(20, ma_type='SMA')[-1] < 2"), reg("madist", { period: 20, absolute: 1, maType: 0 }));
  assert.deepEqual(ind("ma_distance_pct(50, ma_type='T3', sign='signed')[-1] > 5"), [alertLine("ma_distance_pct(50, ma_type='T3', sign='signed')")]);
  // Historical volatility on weekly bars: the alert's annual, not Charts' spacing.
  assert.deepEqual(ind("hist_vol(20, 52)[-1] > 30"), reg("realizedvol", { window: 20, ppy: 52 }));
});

test("the hand-off reads the indicator list (step 5, part 2): Indicator Response's input, VWAP's switch", () => {
  const ind = (c: string, tf?: string) => conditionIndicators([c], tf);
  const resp = (params: Record<string, number>) => ({ kind: "registry", id: "indresp", params: { reversal: 0, tol: 0.2, minAnalogs: 3, ...params } });
  const harsi14 = { kind: "registry", id: "harsialert", params: { rsiLength: 14, smoothing: 1, maType: 1, maPeriod: 9 } };
  // Add Alert's own: harsi_rsi(14) is RSI(14) − 50, Charts' RSI input (a leg doesn't move with the centre). The input is
  // drawn too, as itself.
  assert.deepEqual(ind("ind_response_pctile(harsi_rsi(14), 500)[-1] < 20"), {
    indicators: [resp({ source: 0, period: 14, history: 500, show: 0 }), harsi14],
    omitted: [],
    engine: [],
  });
  // Each function is one of Charts' Plot choices; the two it doesn't plot still open the indicator.
  for (const [fn, show] of [["ind_response_ratio", 1], ["ind_leg_price_pct", 2], ["ind_leg_move", 3], ["ind_leg_analogs", 4], ["ind_leg_bars", 0], ["ind_leg_dir", 0]] as const) {
    assert.deepEqual(ind(`${fn}(harsi_rsi(14), 500)[-1] > 0`).indicators[0], resp({ source: 0, period: 14, history: 500, show }), fn);
  }
  // The other inputs, by position or keyword, and the settings.
  assert.deepEqual(ind("ind_leg_move(willr(21), 300)[-1] > 10").indicators[0], resp({ source: 4, period: 21, history: 300, show: 3 }));
  assert.deepEqual(ind("ind_response_ratio(input=cci(20), history=1000, reversal=5, tol=0.3, min_analogs=4)[-1] < 0.5").indicators[0],
    { kind: "registry", id: "indresp", params: { source: 5, period: 20, history: 1000, reversal: 5, tol: 0.3, minAnalogs: 4, show: 1 } });
  assert.deepEqual(ind("ind_response_pctile(slow_stoch_k(14), 500)[-1] < 20").indicators[0], resp({ source: 3, period: 14, history: 500, show: 0 }));
  assert.deepEqual(ind("ind_response_pctile(harsi_charts_rsi(10), 500)[-1] < 20").indicators[0], resp({ source: 1, period: 10, history: 500, show: 0 }));
  assert.deepEqual(ind("ind_response_pctile(Close, 500)[-1] < 20").indicators, [resp({ source: 6, history: 500, show: 0 })]);
  assert.deepEqual(ind("ind_response_pctile()[-1] < 20").indicators, [resp({ source: 6, history: 500, show: 0 })]);
  // Not Charts' numbers: an input Charts' Input doesn't offer (a smoothed HARSI RSI, %D, an index of its own), a setting
  // it has no counterpart for, a history its panel doesn't take. The engine's own line.
  for (const e of ["ind_response_pctile(harsi_rsi(14, smoothing=3), 500)", "ind_response_pctile(stoch_d(14, 3, 3), 500)", "ind_response_pctile(rsi(14)[-2], 500)",
    "ind_response_pctile(zscore(rsi(14), lookback=20), 500)", "ind_response_pctile(rsi(14), 500, reversal_mult=2)", "ind_response_pctile(rsi(14), 30)"]) {
    const r = ind(`${e}[-1] < 20`);
    assert.ok(r.engine.includes(e) && r.indicators.some((i) => i.kind === "registry" && i.id === "alertexpr" && i.text?.expr === e), e);
    assert.ok(!r.omitted.some((o) => o.startsWith("Indicator Response")), e);
  }
  // The two numbers Charts' Indicator Response doesn't plot: its pane, and the engine's line.
  assert.deepEqual(ind("ind_leg_bars(harsi_rsi(14), 500)[-1] > 5").engine, ["ind_leg_bars(harsi_rsi(14), 500)"]);

  // VWAP: Charts' switch, at its 20 bars (every VWAP condition Add Alert writes).
  assert.deepEqual(ind("(Close[-1] > vwap(20)[-1]) and (Close[-2] <= vwap(20)[-2])"), { indicators: [{ kind: "flag", field: "vwap" }], omitted: [], engine: [] });
  assert.deepEqual(ind("Close[-1] > vwap()[-1]").indicators, [{ kind: "flag", field: "vwap" }]);
  assert.deepEqual(ind("Close[-1] > vwap(10)[-1]").indicators, [alertLine("vwap(10)", true)]);
  // The switch draws on the chart's own bars: a weekly alert's VWAP is the engine's, on weekly bars.
  assert.deepEqual(ind("Close[-1] > vwap(20)[-1]", "1wk"), { indicators: [{ ...alertLine("vwap(20)", true), freq: "weekly" }], omitted: [], engine: ["vwap(20)"] });
});


test("the hand-off draws the rest as the Alert indicator (step 6, part 2)", () => {
  const ind = (c: string, tf?: string) => conditionIndicators([c], tf);
  // The engine's own indicators are Charts' since step 3 part 3b: MFI is an indicator like RSI.
  assert.deepEqual(ind("mfi(14)[-1] < 20"), { indicators: [{ kind: "registry", id: "mfi", params: { period: 14 } }], omitted: [], engine: [] });
  // What Charts has no line for, an event or a side, is the Alert indicator: the call as the alert wrote it (case and
  // all), beside the indicator it reads.
  assert.deepEqual(ind("TREND_MAGIC_SIGNAL(cci_period=30)[-1] == 1"), {
    indicators: [{ kind: "registry", id: "trend_magic", params: { cci: 30, mult: 1, atr: 5, price: 0 } }, alertLine("TREND_MAGIC_SIGNAL(cci_period=30)")],
    omitted: [], engine: ["TREND_MAGIC_SIGNAL(cci_period=30)"],
  });
  // Another series as input, which Charts' indicator doesn't take: the engine's line, in price units on the candles.
  assert.deepEqual(ind("vidya(20, input=High)[-1] > Close[-1]").indicators, [alertLine("vidya(20, input=High)", true)]);
  assert.deepEqual(ind("cmo(9, input=obv())[-1] > 0").indicators, [alertLine("cmo(9, input=obv())"), { kind: "builtin", key: "obv", params: {} }]);
  // An MA type Charts' MA list lacks, from the shorthand: the engine's average at that length, Charts' own indicator.
  assert.deepEqual(ind("price_above_ma: 200 (VWMA)").indicators, [{ kind: "registry", id: "vwma", params: { period: 200 } }]);
  assert.deepEqual(ind("price_near_ma: 20 within 2 (RMA)").indicators, [{ kind: "registry", id: "rma", params: { period: 20 } }]);
  // Its timeframe: the alert's, or the operand's own `_weekly`, which the expression leaves out (the chart sends the
  // weekly bars).
  assert.deepEqual(ind("trend_magic_signal()[-1] == 1", "1wk").indicators[1], { ...alertLine("trend_magic_signal()"), freq: "weekly" });
  assert.deepEqual(ind("(Close[-1] > sma(50)[-1]) and (trend_magic_signal()_weekly[-1] > 0)", "1d").indicators, [
    { kind: "ma", maType: "sma", period: 50 },
    { kind: "registry", id: "trend_magic", params: { cci: 20, mult: 1, atr: 5, price: 0 }, freq: "weekly" },
    { ...alertLine("trend_magic_signal()"), freq: "weekly" },
  ]);
  // A `_weekly` inside reads the price database's bars, which a chart doesn't send: named, not drawn.
  assert.deepEqual(ind("zscore(ema(20)_weekly, lookback=20)[-1] > 2"), {
    indicators: [{ kind: "ma", maType: "ema", period: 20, freq: "weekly" }], omitted: ["Z-Score of another series"], engine: [],
  });
  // Charts draws the indicator but not the number the condition reads: both, Charts' and the engine's.
  assert.deepEqual(ind("donchian_width(20)[-1] > 5").indicators, [{ kind: "registry", id: "donchian", params: { period: 20 } }, alertLine("donchian_width(20)")]);
  assert.deepEqual(ind("Close[-1] > supertrend_upper(10, 3)[-1]").indicators, [{ kind: "registry", id: "supertrend", params: { period: 10, mult: 3 } }, alertLine("supertrend_upper(10, 3)", true)]);
  // OBV's "!" is where the total starts, not a number Charts leaves out: on Charts' bars it is Charts' own line.
  assert.deepEqual(ind("obv()[-1] > 0"), { indicators: [{ kind: "builtin", key: "obv", params: {} }], omitted: [], engine: [] });
  // One line per expression, however many conditions read it; each its own.
  assert.deepEqual(ind("(pivot_sr_crossover()[-1] > 0) and (pivot_sr_crossover()[-2] <= 0) and (cmo(9, input=High)[-1] > 0)").engine, ["pivot_sr_crossover()", "cmo(9, input=High)"]);
  // What has no line (a price level) is still named.
  assert.deepEqual(ind("price_above: 150"), { indicators: [], omitted: ["PRICE_ABOVE"], engine: [] });
  // Longer than the engine computes: named.
  const long = `zscore(Close, lookback=${"1".padStart(400, "0")})`;
  assert.deepEqual(ind(`${long}[-1] > 2`).engine, []);
});

test("a valuation opens as the workbook's own metric, never as an engine line (valuation-alerts-and-lists-plan.md V3)", () => {
  const V = "valuation(key='p_ffo_fy1')";
  const conds = [`${V}[-1] > 15`, `zscore(input=${V}, lookback=756)[-1] > 2`, "rsi(14)[-1] < 30", `roc(input=valuation(key='dividend_yield_fy1'), timeperiod=20)[-1] > 10`];
  assert.deepEqual(valuationKeysIn(conds), ["dividend_yield_fy1", "p_ffo_fy1"]);
  const r = conditionIndicators(conds);
  assert.deepEqual(r.valuations, ["dividend_yield_fy1", "p_ffo_fy1"]);
  assert.deepEqual(r.indicators, [{ kind: "builtin", key: "rsi", params: { period: 14 } }]);
  assert.deepEqual(r.engine, [], "the Alert indicator would refuse it: a chart's bars carry no valuation inputs");
  assert.equal(r.omitted.length, 2, "the statistics over it are named as not drawn");
  assert.ok(r.omitted.every((o) => /of the valuation$/.test(o)), r.omitted.join(", "));
  assert.ok(conditionCalls(`${V}[-1] > 15`).every((c) => c.valuation && !c.engine));
  assert.equal(conditionIndicators(["rsi(14)[-1] < 30"]).valuations, undefined);
});
