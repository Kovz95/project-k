// The scan view on Charts' own charts (docs/scan-view-full-charts-plan.md): the indicators a scan's conditions carry
// (client/src/stock-alerts/viz/scan-presets.ts), the setup remembered per timeframe without them, Charts' value at
// the read bar for the strip, and the crosshair linked across timeframes (scan-chart/linked-crosshair.ts).
//   npx tsx --test scripts/scan-presets.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { getMaLines } from "@/components/ChartPane";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import { conditionCalls } from "@/stock-alerts/viz/condition-indicators";
import {
  chartsKeyOf,
  chartsValueAt,
  parseEngineLabel,
  readbackFor,
  sameInCharts,
  scanPresets,
  stripPresets,
} from "@/stock-alerts/viz/scan-presets";
import { linkedCrosshairTime, periodKey } from "@/stock-alerts/viz/scan-chart/linked-crosshair";
import type { ScanChartData } from "@/stock-alerts/viz/scan-charts";
import { uiConditions } from "./ui-conditions-fixture";

const HC = "harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1]";
const line = (label: string, pane: string) => ({ label, pane, values: [1, 2, 3] });
const trace = (condition: string, operands: string[]) => ({ condition, operands, passes: [false, true, true] });

// One daily pane: what the engine would send (its labels, expr.OperandLabel) for a mix of conditions.
const DATA: Pick<ScanChartData, "series" | "conditions"> = {
  series: [
    line("rsi(14)", "rsi"),
    line("sma(50)", "price"),
    line("harsi_charts_rsi(14)", "harsi"),
    line("hma(20)", "price"),
    line("ema(20)_weekly", "price"),
    line("macd_line(12,26,9)", "macd"),
    line("macd_signal(12,26,9)", "macd"),
    line("volume_ratio(20)", "volume_ratio"),
    line("obv", "obv"),
    line("trend_magic_signal", "trend_magic_signal"),
  ],
  conditions: [
    trace("rsi(14)[-1] < 30", ["rsi(14)"]),
    trace("Close[-1] > sma(50)[-1]", ["sma(50)"]),
    trace(`${HC} > 0`, ["harsi_charts_rsi(14)"]),
    trace("hma(20)[-1] > Close[-1]", ["hma(20)"]),
    trace("ema(20)_weekly[-1] < Close[-1]", ["ema(20)_weekly"]),
    trace("macd_line(12, 26, 9)[-1] > macd_signal(12, 26, 9)[-1]", ["macd_line(12,26,9)", "macd_signal(12,26,9)"]),
    trace("volume_ratio(20)[-1] > 1.5", ["volume_ratio(20)"]),
    trace("obv()[-1] > 0", ["obv"]),
    trace("trend_magic_signal()[-1] > 0", ["trend_magic_signal"]),
  ],
};

test("engine line names: function, numbers, timeframe", () => {
  assert.deepEqual(parseEngineLabel("rsi(14)"), { name: "rsi", nums: [14] });
  assert.deepEqual(parseEngineLabel("ema(20)_weekly"), { name: "ema", nums: [20], timeframe: "weekly" });
  assert.deepEqual(parseEngineLabel("ichimoku_conversion"), { name: "ichimoku_conversion", nums: [] });
  assert.deepEqual(parseEngineLabel("stoch_k(fast_k_period=5, slow_d_period=3, slow_k_period=3)").nums, [5, 3, 3]);
});

test("what Charts draws the same is carried as its own indicator; the rest stay the engine's, with why", () => {
  const p = scanPresets(DATA, "1d", ["2026-12-10", "2026-12-11", "2026-12-14"]);
  // RSI 14 and HARSI 14/1 as Charts instances of their own, MACD once for its two lines, SMA 50 and HMA 20 on the
  // candles (HMA has rounded down on both sides since 2026-12-15).
  assert.deepEqual(getInstances(p.indicators, "rsi").map((i) => [i.iid, i.params]), [["s1", { period: 14 }]]);
  assert.deepEqual(getInstances(p.indicators, "harsi").map((i) => [i.iid, i.params]), [["s2", { rsiLength: 14, candleSmoothing: 1, stochFit: 80, rsiSmoothed: 1 }]]);
  assert.deepEqual(getInstances(p.indicators, "macd").map((i) => i.params), [{ fast: 12, slow: 26, signal: 9 }]);
  assert.deepEqual(getMaLines(p.indicators, "sma").map((l) => l.p), [50]);
  assert.deepEqual(getMaLines(p.indicators, "hma").map((l) => l.p), [20]);
  assert.deepEqual(Object.keys(p.linked).sort(), ["harsi_charts_rsi(14)", "hma(20)", "macd_line(12,26,9)", "macd_signal(12,26,9)", "rsi(14)", "sma(50)", "volume_ratio(20)"]);
  // Volume Ratio is Charts' own since one-indicator-library step 3 part 3b (the engine draws it there).
  assert.deepEqual(getInstances(p.indicators, "volume_ratio").map((i) => i.params), [{ period: 20 }]);
  // The numbers the conditions compare with, on the carried indicators' own panes.
  assert.deepEqual(p.indicators.subLevels, { "rsi#s1": [30], "harsi#s2": [0], "volume_ratio#s4": [1.5] });
  // OBV is a running total, so Charts' level isn't the scan's; the weekly EMA is read from weekly bars; Trend Magic's
  // side has no line on Charts (its indicator draws the line it reads).
  const why = Object.fromEntries(p.engineLines.map((l) => [l.line.label, l.why]));
  assert.deepEqual(Object.keys(why).sort(), ["ema(20)_weekly", "obv", "trend_magic_signal"]);
  assert.match(why["obv"], /running total/);
  assert.match(why["ema(20)_weekly"], /weekly bars/);
  assert.match(why["trend_magic_signal"], /its side/);
  assert.ok(!p.presets.some((x) => x.name === "obv"), "a line whose numbers aren't the scan's is never added");
  // The engine's own lines off the candles go in panes of their own, with their levels.
  assert.deepEqual(p.supplied.map((s) => [s.key, s.lines.map((l) => l.label), s.levels]), [["obv", ["obv"], [0]], ["trend_magic_signal", ["trend_magic_signal"], [0]]]);
  assert.deepEqual(p.supplied[1].lines[0].data, [
    { time: "2026-12-10", value: 1 },
    { time: "2026-12-11", value: 2 },
    { time: "2026-12-14", value: 3 },
  ]);
});

test("the statistics: Charts' own on the close, linked to the engine's line by window; another series stays the engine's", () => {
  // The engine's labels (expr.OperandLabel): only the window when there is a timeperiod, else every setting, sorted.
  const data: Pick<ScanChartData, "series" | "conditions"> = {
    series: [
      line("winsor_zscore(input=Close, limit=0.05, lookback=20)", "winsor_zscore"),
      line("zscore(input=Close, lookback=14)", "zscore"),
      line("zscore(input=rsi(14), lookback=20)", "zscore"),
      line("entropy(20)", "entropy"),
      line("percent_rank(252)", "percent_rank"),
    ],
    conditions: [
      trace("winsor_zscore(Close, lookback=20, limit=0.05)[-1] > 2", ["winsor_zscore(input=Close, limit=0.05, lookback=20)"]),
      trace("zscore(Close, lookback=14)[-1] > 2", ["zscore(input=Close, lookback=14)"]),
      trace("zscore(rsi(14), lookback=20)[-1] > 2", ["zscore(input=rsi(14), lookback=20)"]),
      trace("entropy(timeperiod=20, bins=8)[-1] > 0.8", ["entropy(20)"]),
      trace("percent_rank(timeperiod=252)[-1] > 80", ["percent_rank(252)"]),
    ],
  };
  const p = scanPresets(data, "1d");
  const linkedTo = Object.fromEntries(Object.entries(p.linked).map(([k, v]) => [k, v.drawn.kind === "registry" ? [v.drawn.id, v.drawn.params] : null]));
  assert.deepEqual(linkedTo, {
    // The winsorized z-score's first number is its limit, 0.05: matched by its window, 20.
    "winsor_zscore(input=Close, limit=0.05, lookback=20)": ["winsorz", { window: 20, clipPct: 5 }],
    // Not the z-score of RSI, though its first number, 14, is this one's window.
    "zscore(input=Close, lookback=14)": ["zscore", { window: 14 }],
    "entropy(20)": ["entropy", { window: 20, bins: 8 }],
    "percent_rank(252)": ["pctrank", { window: 252 }],
  });
  assert.deepEqual(p.engineLines.map((l) => [l.line.label, l.why]), [["zscore(input=rsi(14), lookback=20)", "Charts doesn't draw Z-Score of another series"]]);
});

test("the engine's own HARSI: Charts' copy, linked by the setting the line names; a flip's code is no level", () => {
  // The engine's labels (expr.OperandLabel): harsi_close/_flip/_rsi name the RSI's length, harsi_ma its MA's.
  const H = "harsi_close(period=14, smoothing=1)";
  const data: Pick<ScanChartData, "series" | "conditions"> = {
    series: [line("harsi_flip(14)", "harsi_flip"), line("harsi_close(9)", "harsi_close"), line("harsi_close(14)", "harsi_close"), line("harsi_ma(9)", "harsi_ma")],
    conditions: [
      trace("harsi_flip(period=14, smoothing=1)[-1] == 2", ["harsi_flip(14)"]),
      // Listed first, so a link by the first number would take harsi_close(9) to this one (its MA is 9 long).
      trace(`${H}[-1] > harsi_ma(period=9, ma_type='EMA', harsi_period=14, smoothing=1)[-1]`, ["harsi_close(14)", "harsi_ma(9)"]),
      trace("harsi_close(period=9, smoothing=1)[-1] > 5", ["harsi_close(9)"]),
    ],
  };
  const p = scanPresets(data, "1d");
  assert.deepEqual(getInstances(p.indicators, "harsialert").map((i) => [i.iid, i.params]), [
    ["s1", { rsiLength: 14, smoothing: 1, maType: 1, maPeriod: 9 }],
    ["s2", { rsiLength: 9, smoothing: 1, maType: 1, maPeriod: 9 }],
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(p.linked).map(([k, v]) => [k, v.iid])), {
    "harsi_flip(14)": "s1", "harsi_close(9)": "s2", "harsi_close(14)": "s1", "harsi_ma(9)": "s1",
  });
  assert.deepEqual(p.engineLines, []);
  // Readbacks: the candles' close, the MA line; a flip has none (it is a code, not a line).
  const rb = (label: string) => readbackFor(p.linked[label], p.indicators)?.key ?? null;
  assert.deepEqual([rb("harsi_close(14)"), rb("harsi_ma(9)"), rb("harsi_flip(14)")], ["close", "ma", null]);
  // "== 2" picks a flip: not a level of HARSI. "> 5" on harsi_close(9) is.
  const levels = Object.values(p.indicators.subLevels ?? {}).flat();
  assert.ok(levels.includes(5) && !levels.includes(2), JSON.stringify(p.indicators.subLevels));
});

test("Ichimoku: an unshifted span and Add Alert's visual cloud are two drawings, each linked to its own line", () => {
  // The engine's labels (expr.OperandLabel): every keyword, sorted.
  const V = "ichimoku_cloud_top(base_periods=26, conversion_periods=9, displacement=26, span_b_periods=52, visual=true)";
  const U = "ichimoku_cloud_top(base_periods=26, conversion_periods=9, displacement=26, span_b_periods=52)";
  const data: Pick<ScanChartData, "series" | "conditions"> = {
    series: [line(U, "price"), line(V, "price"), line("ichimoku_conversion(periods=9)", "price")],
    conditions: [
      // Listed first, so a link by the first number would take the visual line to the unshifted drawing.
      trace("Close[-1] > ichimoku_cloud_top(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26)[-1]", [U]),
      trace("Close[-1] > ichimoku_cloud_top(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26, visual=True)[-1]", [V]),
      trace("Close[-1] > ichimoku_conversion(periods=9)[-1]", ["ichimoku_conversion(periods=9)"]),
    ],
  };
  const p = scanPresets(data, "1d");
  assert.deepEqual(getInstances(p.indicators, "ichimoku").map((i) => [i.iid, i.params]), [
    ["s1", { conv: 9, base: 26, spanB: 52, displacement: 0 }],
    ["s2", { conv: 9, base: 26, spanB: 52, displacement: 26 }],
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(p.linked).map(([k, v]) => [k, v.iid])), {
    [U]: "s1", [V]: "s2", "ichimoku_conversion(periods=9)": "s2",
  });
  assert.deepEqual(p.engineLines, []);
});

test("an entry the list calls the same is Charts' own indicator; one it doesn't is the engine's line, with why", () => {
  // Historical Volatility was the differs example until 2026-12-16, when each side took the other's form
  // (docs/indicator-gaps-plan.md §3.1): the list holds no differs entry now.
  assert.deepEqual(sameInCharts("hist_vol", { kind: "registry", id: "realizedvol", params: { window: 21, ppy: 252 } }), { same: true });
  const v = sameInCharts("mfi", { kind: "registry", id: "realizedvol", params: { window: 21 } });
  assert.equal(v.same, false);
  assert.match((v as { why: string }).why, /^Charts has no indicator that gives the same numbers/);
  // Z-score was the example until 2026-12-15, when the engine took Charts' statistics (plan §5 step 4).
  assert.deepEqual(sameInCharts("zscore", { kind: "registry", id: "zscore", params: { window: 63 } }), { same: true });
});

test("a valuation stays the engine's line on the scan's bars, and says Charts draws it as the metric (valuation-alerts-and-lists-plan.md V3)", () => {
  const v = "valuation(key=p_ffo_fy1)";
  const p = scanPresets({ series: [line(v, "valuation")], conditions: [trace("valuation(key='p_ffo_fy1')[-1] > 15", [v])] }, "1d", ["2026-12-10", "2026-12-11", "2026-12-14"]);
  assert.deepEqual(p.presets, []);
  assert.deepEqual(p.engineLines.map((l) => l.line.label), [v]);
  assert.match(p.engineLines[0].why, /^drawn as the metric on Charts/);
});

test("every condition Add Alert offers: an indicator is carried exactly when the list says Charts draws it the same", () => {
  const carried = new Set<string>();
  for (const c of uiConditions()) {
    const calls = conditionCalls(c.expression);
    const p = scanPresets({ series: [], conditions: [trace(c.expression, [])] }, "1d");
    for (const call of calls) {
      if (typeof call.drawn === "string" || call.timeframe) continue;
      const same = sameInCharts(call.name, call.drawn).same;
      const has = p.presets.some((x) => x.name === call.name && JSON.stringify(x.drawn) === JSON.stringify(call.drawn));
      assert.equal(has, same, `${c.id}: ${call.name} → ${chartsKeyOf(call.drawn)}`);
      if (same) carried.add(chartsKeyOf(call.drawn)!);
    }
    for (const x of p.presets) {
      if (x.drawn.kind === "builtin" || x.drawn.kind === "registry") {
        assert.ok(Object.values(x.drawn.params).every(Number.isFinite), `${c.id}: settings`);
      }
    }
  }
  // What Add Alert's conditions bring onto the scan view as Charts' own indicators (ATR, Choppiness, MA Slope, TD Combo,
  // TTM Squeeze and Vortex since step 5, when the hand-off began to read the list and bare names; Indicator Response
  // and the VWAP switch since its second part; Bollinger %B and bandwidth, Drawdown, Efficiency Ratio and VHF since
  // step 8's first batch ported them to the engine; Min-Max, IQR Position, Rank ROC, Percentile Dispersion and Band
  // Persistence since its second; Regression Slope and Residual, Hurst, Half-Life and Autocorrelation since its third; Percentile Bands, the
  // engine's percentile, since its fourth; Trend Template and Fractional Difference since its fifth; Historical
  // Volatility, TD REI, TD Sequential, TDST and % from MA since the indicator-gaps plan's step 1 gave each side the
  // other's form; since one-indicator-library step 3 part 3b, every indicator only the engine had, drawn by it; and HARSI MTF
  // Deciles since the gaps plan's step 5 part 3 put its own-history deciles in the engine; Kalman Trend since its step 6
  // gave Charts' filter a noise estimate known at each bar and ported it).
  assert.deepEqual([...carried].sort(), [
    "builtin:atr", "builtin:bollinger", "builtin:macd", "builtin:roc", "builtin:rsi", "builtin:vwap", "ma:alma",
    "ma:dema", "ma:ema", "ma:frama", "ma:hma", "ma:kama", "ma:lsma", "ma:sma", "ma:t3", "ma:tema", "ma:wma",
    "registry:adx", "registry:aroon", "registry:auto_trendlines", "registry:autocorr", "registry:bbpctb",
    "registry:bbwidth", "registry:cci", "registry:chaikin_osc", "registry:choppiness", "registry:cmf", "registry:cmo",
    "registry:connors_rsi", "registry:coppock", "registry:demarker", "registry:donchian", "registry:drawdown",
    "registry:effratio", "registry:elder_ray", "registry:entropy", "registry:ewo", "registry:fisher",
    "registry:fracdiff", "registry:halflife", "registry:harsi", "registry:harsialert", "registry:harsimtf", "registry:hurst",
    "registry:ichimoku", "registry:indresp", "registry:iqrpos", "registry:kalman", "registry:kalman_ma", "registry:kalman_roc_stoch",
    "registry:keltner", "registry:klinger", "registry:kurtosis", "registry:ma_spread_zscore", "registry:macdsr",
    "registry:mad", "registry:madist", "registry:maslope", "registry:mcginley", "registry:mfi", "registry:minmax",
    "registry:mom", "registry:obv_macd", "registry:pctlbands", "registry:pctldisp", "registry:pctrank",
    "registry:persistence", "registry:pivot_sr", "registry:ppo", "registry:psar", "registry:rankroc",
    "registry:realizedvol", "registry:regresid", "registry:regslope", "registry:rma", "registry:robustz",
    "registry:rolling_median", "registry:skew", "registry:slowstoch", "registry:supertrend", "registry:tdcombo",
    "registry:tdrei", "registry:tdseq", "registry:tdst", "registry:trend_magic", "registry:trendtpl",
    "registry:trima", "registry:trix", "registry:ttmsqueeze", "registry:ult_osc", "registry:vhf", "registry:vidya",
    "registry:vortex", "registry:vwma", "registry:williamsr", "registry:winsorz", "registry:zlema",
  ]);
});

test("the remembered setup (D2): the presets join it and come off again; the user's own stays", () => {
  // Saved for daily: RSI 21 and RSI 14 of the user's own.
  let saved = setInstances({}, "rsi", [{ iid: "i1", params: { period: 21 } }, { iid: "i2", params: { period: 14 } }]);
  saved = { ...saved, subLevels: { stale: [1] } };
  const p = scanPresets(DATA, "1d", [], saved);
  // The user's RSI 14 stands for the scan's: no second one.
  assert.deepEqual(getInstances(p.indicators, "rsi").map((i) => i.iid), ["i1", "i2"]);
  assert.equal(p.presets.find((x) => x.name === "rsi")?.iid, "i2");
  assert.deepEqual(p.indicators.subLevels?.["rsi#i2"], [30]);
  assert.equal(p.indicators.subLevels?.stale, undefined);
  // The user adds ROC 10; saving keeps theirs and drops what the scan added.
  const changed = setInstances(p.indicators, "roc", [{ iid: "i3", params: { period: 10 } }]);
  const kept = stripPresets(changed, p);
  assert.deepEqual(getInstances(kept, "rsi").map((i) => i.iid), ["i1", "i2"]);
  assert.deepEqual(getInstances(kept, "roc").map((i) => i.iid), ["i3"]);
  assert.deepEqual(getInstances(kept, "harsi"), []);
  assert.deepEqual(getInstances(kept, "macd"), []);
  assert.deepEqual(getMaLines(kept, "sma"), []);
  assert.equal(kept.subLevels, undefined);
  // An SMA 50 the user had already is theirs: the scan's SMA 50 doesn't take it away.
  const withSma = scanPresets(DATA, "1d", [], { maLines: { sma: [{ p: 50 }] } } as never);
  assert.deepEqual(withSma.addedMa, [{ key: "hma", p: 20 }]);
  assert.deepEqual(getMaLines(stripPresets(withSma.indicators, withSma), "sma").map((l) => l.p), [50]);
  assert.deepEqual(getMaLines(stripPresets(withSma.indicators, withSma), "hma"), []);
});

test("Charts' value at the read bar, from the line it drew", () => {
  const p = scanPresets(DATA, "1d");
  const drawn = new Map([
    ["price", [{ key: "sma#0", label: "SMA 50", data: [{ time: "2026-12-14", value: 101.5 }] }]],
    ["rsi#s1", [{ key: "first", label: "", data: [{ time: "2026-12-11", value: 40 }, { time: "2026-12-14", value: 41.234 }] }]],
    ["macd#s3", [
      { key: "first", label: "", data: [] },
      { key: "hist", label: "Histogram", data: [{ time: "2026-12-14", value: 0.1 }] },
      { key: "macd", label: "MACD", data: [{ time: "2026-12-14", value: 1.2 }] },
      { key: "signal", label: "Signal", data: [{ time: "2026-12-14", value: 1.1 }] },
    ]],
  ]);
  const at = (label: string) => {
    const rb = readbackFor(p.linked[label], p.indicators);
    return rb ? chartsValueAt(rb, drawn, "2026-12-14") : null;
  };
  assert.equal(at("rsi(14)"), 41.234);
  assert.equal(at("sma(50)"), 101.5);
  assert.equal(at("macd_line(12,26,9)"), 1.2);
  assert.equal(at("macd_signal(12,26,9)"), 1.1);
  // Settings changed on the chart (RSI 14 → 21): another line, nothing to compare.
  const rsi21 = setInstances(p.indicators, "rsi", [{ iid: "s1", params: { period: 21 } }]);
  assert.equal(readbackFor(p.linked["rsi(14)"], rsi21), null);
  // Aroon's oscillator is Charts' up − down.
  const aroon = scanPresets({ series: [line("aroon_osc(14)", "aroon_osc")], conditions: [trace("aroon_osc(14)[-1] > 50", ["aroon_osc(14)"])] }, "1d");
  const rb = readbackFor(aroon.linked["aroon_osc(14)"], aroon.indicators)!;
  assert.deepEqual(rb, { where: "aroon#s1", key: "up-down" });
  const lines = new Map([["aroon#s1", [
    { key: "up", label: "Aroon Up", data: [{ time: "2026-12-14", value: 85.7 }] },
    { key: "down", label: "Aroon Down", data: [{ time: "2026-12-14", value: 14.3 }] },
  ]]]);
  assert.ok(Math.abs(chartsValueAt(rb, lines, "2026-12-14")! - 71.4) < 1e-9);
});

test("the linked crosshair marks the bar covering the same time", () => {
  assert.equal(periodKey("2026-12-09", "1wk"), "2026-12-07");
  assert.equal(periodKey("2026-12-13", "1wk"), "2026-12-07");
  assert.equal(periodKey("2026-12-09", "1mo"), "2026-12");
  const weeks = ["2026-11-27", "2026-12-04", "2026-12-11"];
  const days = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"];
  // A Wednesday marks its week; a week marks its last day.
  assert.equal(linkedCrosshairTime("2026-12-09", "1d", "1wk", weeks), "2026-12-11");
  assert.equal(linkedCrosshairTime("2026-12-11", "1wk", "1d", days), "2026-12-11");
  assert.equal(linkedCrosshairTime("2026-12-04", "1wk", "1d", days), null);
  // An hourly bar belongs to its UTC day; a day marks its last hour.
  const h = (iso: string) => Date.parse(iso) / 1000;
  const hours = [h("2026-12-11T20:30:00Z"), h("2026-12-14T14:30:00Z"), h("2026-12-14T20:30:00Z")];
  assert.equal(linkedCrosshairTime(h("2026-12-14T15:30:00Z"), "1h", "1d", days), "2026-12-14");
  assert.equal(linkedCrosshairTime("2026-12-14", "1d", "1h", hours), h("2026-12-14T20:30:00Z"));
  assert.equal(linkedCrosshairTime("2026-12-11", "1wk", "1h", hours), h("2026-12-11T20:30:00Z"));
  // A month marks its month's bar.
  assert.equal(linkedCrosshairTime("2026-11-18", "1d", "1mo", ["2026-10-30", "2026-11-30", "2026-12-14"]), "2026-11-30");
});

test("the newly drawn indicators (step 5): which of Charts' lines the strip reads, from the list", () => {
  // Labels as the engine writes them (expr.OperandLabel: the window alone, else every keyword sorted).
  const pairs: [string, string, string][] = [
    ["atr(14)[-1] > 0", "atr(14)", "atr"],
    ["choppiness(14)[-1] < 38.2", "choppiness(14)", "choppiness"],
    ["vortex_plus(14)[-1] > vortex_minus(14)[-1]", "vortex_plus(14)", "vortex"],
    ["vortex_minus(14)[-1] < 1", "vortex_minus(14)", "vortex"],
    ["squeeze_momentum(20)[-1] > 0", "squeeze_momentum(kc_length=20)", "ttmsqueeze"],
    ["ma_slope_curve_slope(50, ma_type='EMA')[-1] > 0", "ma_slope_curve_slope(50)", "maslope"],
    ["slow_stoch_k(14, 3)[-1] < 20", "slow_stoch_k(smooth_d=3, smooth_k=14)", "slowstoch"],
    ["zscore(Close, lookback=20)[-1] > 2", "zscore(lookback=20)", "zscore"],
    ["(td_combo[-1] == 13) and (td_combo[-2] != 13)", "td_combo", "price"],
    ["ma_slope_curve_turn_up(50, ma_type='EMA')[-1] == 1", "ma_slope_curve_turn_up(50)", "maslope"],
  ];
  const p = scanPresets({ series: pairs.map(([, l, pane]) => line(l, pane)), conditions: pairs.map(([c, l]) => trace(c, [l])) }, "1d");
  const rb = (label: string) => (p.linked[label] ? readbackFor(p.linked[label], p.indicators) : undefined);
  const where = (label: string, base: string) => assert.match(rb(label)?.where ?? "", new RegExp(`^${base}#`), label);
  // One line drawn without a key: the pane's first.
  for (const [label, base] of [["atr(14)", "atr"], ["choppiness(14)", "choppiness"], ["squeeze_momentum(kc_length=20)", "ttmsqueeze"],
    ["ma_slope_curve_slope(50)", "maslope"], ["zscore(lookback=20)", "zscore"]]) {
    assert.equal(rb(label)?.key, "first", label);
    where(label, base);
  }
  // Keyed lines.
  assert.equal(rb("vortex_plus(14)")?.key, "plus");
  assert.equal(rb("vortex_minus(14)")?.key, "minus");
  assert.equal(rb("vortex_plus(14)")?.where, rb("vortex_minus(14)")?.where, "one Vortex for both");
  assert.equal(rb("slow_stoch_k(smooth_d=3, smooth_k=14)")?.key, "k");
  // TD Combo is drawn as marks: carried, nothing to read back.
  assert.ok(p.linked.td_combo, "TD Combo is Charts' own");
  assert.equal(rb("td_combo"), null);
  // MA Slope's turns aren't a line Charts draws: the engine's, with why.
  assert.equal(p.linked["ma_slope_curve_turn_up(50)"], undefined);
  assert.match(p.engineLines.find((l) => l.line.label === "ma_slope_curve_turn_up(50)")?.why ?? "", /draws the slope, without its turns/);
  // The value the strip shows beside the scan's, from the line Charts drew.
  const v = rb("vortex_minus(14)")!;
  const drawn = new Map([[v.where, [
    { key: "first", label: "", data: [{ time: "2026-12-14", value: 1.1 }] },
    { key: "plus", label: "VI+", data: [{ time: "2026-12-14", value: 1.1 }] },
    { key: "minus", label: "VI−", data: [{ time: "2026-12-14", value: 0.9 }] },
  ]]]);
  assert.equal(chartsValueAt(v, drawn, "2026-12-14"), 0.9);
});

test("Indicator Response and VWAP (step 5, part 2): carried from the list, linked by every setting, read back", () => {
  // The engine's labels (expr.OperandLabel): Indicator Response names every setting and its input, sorted.
  const H = "ind_response_pctile(history=500, input=harsi_rsi(14))";
  const W = "ind_response_pctile(history=500, input=willr(14))";
  const D = "ind_leg_dir(history=500, input=harsi_rsi(14))";
  const data: Pick<ScanChartData, "series" | "conditions"> = {
    series: [line(H, "ind_response_pctile"), line(W, "ind_response_pctile"), line(D, "ind_leg_dir"), line("vwap(20)", "price"), line("vwap(10)", "price")],
    conditions: [
      trace("ind_response_pctile(harsi_rsi(14), 500)[-1] < 20", [H]),
      trace("ind_response_pctile(willr(14), 500)[-1] > 80", [W]),
      trace("ind_leg_dir(harsi_rsi(14), 500)[-1] == 1", [D]),
      trace("Close[-1] > vwap(20)[-1]", ["vwap(20)"]),
      trace("Close[-1] > vwap(10)[-1]", ["vwap(10)"]),
    ],
  };
  const p = scanPresets(data, "1d");
  // Two Indicator Responses, on Charts' RSI and %R inputs; each engine line linked to its own, not the first with a 500.
  const resp = getInstances(p.indicators, "indresp");
  assert.deepEqual(resp.map((i) => [i.params.source, i.params.period, i.params.show]), [[0, 14, 0], [4, 14, 0]]);
  const sourceOf = (label: string) => { const d = p.linked[label]?.drawn; return d?.kind === "registry" ? d.params.source : undefined; };
  assert.equal(sourceOf(H), 0);
  assert.equal(sourceOf(W), 4);
  // The leg's direction isn't one of Charts' Plot choices: the engine's line, saying so.
  assert.match(p.engineLines.find((l) => l.line.label === D)?.why ?? "", /doesn't plot the leg's direction/);
  // Each condition's number is a level on its own pane.
  const levels = Object.entries(p.indicators.subLevels ?? {}).filter(([k]) => k.startsWith("indresp")).map(([, v]) => v).flat().sort((a, b) => a - b);
  assert.deepEqual(levels, [20, 80]);
  const rb = readbackFor(p.linked[H], p.indicators);
  assert.equal(rb?.key, "first");
  assert.match(rb?.where ?? "", /^indresp#/);

  // VWAP 20: Charts' switch, on the candles, read back by its tag; VWAP 10 stays the engine's line, saying why.
  assert.equal(p.indicators.vwap, true);
  assert.deepEqual(p.addedFlags, ["vwap"]);
  const v = readbackFor(p.linked["vwap(20)"], p.indicators);
  assert.deepEqual(v, { where: "price", key: "vwap" });
  assert.equal(chartsValueAt(v!, new Map([["price", [{ key: "vwap", label: "VWAP 20", data: [{ time: "2026-12-14", value: 58.2 }] }]]]), "2026-12-14"), 58.2);
  assert.match(p.engineLines.find((l) => l.line.label === "vwap(10)")?.why ?? "", /switch at fixed ones/);
  // The switch the presets turned on isn't remembered with the setup; one the user had on stays.
  assert.equal(stripPresets(p.indicators, p).vwap, undefined);
  const own = scanPresets(data, "1d", [], { vwap: true });
  assert.deepEqual(own.addedFlags, []);
  assert.equal(stripPresets(own.indicators, own).vwap, true);
});

