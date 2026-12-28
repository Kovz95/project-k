// Scanner → Charts (docs/scan-to-charts-plan.md, client/src/stock-alerts/viz/scan-charts.ts): any scan opens as one
// chart per timeframe it read, with the conditions it judged on each; the strip reads the engine's own answers on
// the bar the scan read; the hand-off survives StrictMode and goes stale.
//   npx tsx --test scripts/scan-charts.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  conditionLevels,
  formatReading,
  paneConditions,
  paneHeld,
  peekScanChart,
  readIndex,
  readingsAt,
  scanChartSpec,
  scanVerdict,
  shortCondition,
  stashScanChart,
  clearScanChart,
  type ScanChartData,
} from "../client/src/stock-alerts/viz/scan-charts";

const HC = "harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1]";
// The ready-made template "Pairs: daily below 50, weekly above 50 (HARSI + RSI)", as the Scanner keeps it.
const TEMPLATE = {
  timeframe: "1d" as const,
  mixed: true,
  conditions: [],
  combinationLogic: "AND",
  groups: [
    { timeframe: "1d", conditions: [`${HC} < 0`, "rsi(14)[-1] < 50"], logic: "AND" },
    { timeframe: "1wk", conditions: [`${HC} > 0`, "rsi(14)[-1] > 50"], logic: "AND" },
  ],
  groupLogic: "AND",
  lookbackDays: 1,
};
const flat = (timeframe: "1h" | "1d" | "1wk" | "1mo", conditions: string[], logic = "AND") => ({
  timeframe, mixed: false, conditions, combinationLogic: logic,
  groups: [{ timeframe, conditions, logic }], groupLogic: "AND", lookbackDays: 1,
});

test("the pairs template opens as a daily and a weekly chart of the ratio, each with its own conditions", () => {
  const s = scanChartSpec(TEMPLATE, { ticker: "o", ticker2: "nnn", isRatio: true, matchDate: "2026-12-14" }, { label: "Pairs: daily below 50, weekly above 50 (HARSI + RSI)", now: 1 });
  assert.equal(s.name, "O/NNN");
  assert.equal(s.ticker, "O");
  assert.equal(s.ticker2, "NNN");
  assert.deepEqual(s.panes.map((p) => p.tf), ["1d", "1wk"]);
  assert.deepEqual(paneConditions(s.panes[0]), [`${HC} < 0`, "rsi(14)[-1] < 50"]);
  assert.deepEqual(paneConditions(s.panes[1]), [`${HC} > 0`, "rsi(14)[-1] > 50"]);
  assert.equal(s.groupLogic, "AND");
  assert.equal(s.from, "#/stock-alerts/scanner");
});

test("a one-timeframe scan opens one chart; a single name has no second ticker", () => {
  const s = scanChartSpec(flat("1h", ["rsi(14)[-1] < 30", " "], "OR"), { ticker: "AAPL", ticker2: "MSFT", isRatio: false });
  assert.deepEqual(s.panes, [{ tf: "1h", groups: [{ conditions: ["rsi(14)[-1] < 30"], logic: "OR" }] }]);
  assert.equal(s.ticker2, undefined);
  assert.equal(s.name, "AAPL");
});

test("every timeframe gets its chart, finest first; groups on one timeframe share it", () => {
  const s = scanChartSpec({
    ...TEMPLATE,
    groups: [
      { timeframe: "monthly", conditions: ["Close[-1] > sma(12)[-1]"], logic: "AND" },
      { timeframe: "1wk", conditions: ["rsi(14)[-1] > 50"], logic: "AND" },
      { timeframe: "1h", conditions: ["rsi(14)[-1] < 30"], logic: "AND" },
      { timeframe: "1wk", conditions: ["Close[-1] > ema(20)[-1]", "rsi(14)[-1] > 50"], logic: "OR" },
    ],
    groupLogic: "or",
  }, { ticker: "X" });
  assert.deepEqual(s.panes.map((p) => p.tf), ["1h", "1wk", "1mo"]);
  assert.equal(s.panes[1].groups.length, 2);
  assert.deepEqual(paneConditions(s.panes[1]), ["rsi(14)[-1] > 50", "Close[-1] > ema(20)[-1]"]);
  assert.equal(s.groupLogic, "OR");
});

test("levels: the number a condition compares one line with, never a comparison of two lines", () => {
  assert.deepEqual(conditionLevels(`${HC} < 0`, ["harsi_charts_rsi(14, 1)"]), [{ operand: "harsi_charts_rsi(14, 1)", level: 0 }]);
  assert.deepEqual(conditionLevels("rsi(14)[-1] >= 50.5", ["rsi(14)"]), [{ operand: "rsi(14)", level: 50.5 }]);
  assert.deepEqual(conditionLevels("-20 > rsi(14)[-1]", ["rsi(14)"]), [{ operand: "rsi(14)", level: -20 }]);
  assert.deepEqual(conditionLevels("rsi(14)[-1] > 30 and rsi(14)[-1] < 70", ["rsi(14)"]).map((x) => x.level), [30, 70]);
  assert.deepEqual(conditionLevels("Close[-1] > sma(20)[-1]", ["sma(20)"]), []);
  assert.deepEqual(conditionLevels("rsi(14)[-1] > rsi(7)[-1]", ["rsi(14)", "rsi(7)"]), []);
});

const bars = (times: string[]) => times.map((time) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString());

test("the read bar: the last bar for a normal scan; a look-back match's own bar, or the last one finished by then", () => {
  const daily = bars(days("2026-12-01", 14));
  const weekly = bars(["2026-11-20T00:00:00.000Z", "2026-11-27T00:00:00.000Z", "2026-12-04T00:00:00.000Z", "2026-12-11T00:00:00.000Z"]);
  const s = scanChartSpec(TEMPLATE, { ticker: "O", ticker2: "NNN", isRatio: true, matchDate: "2026-12-08" });
  assert.equal(readIndex(daily, "1d", s), 13, "lookback 1: the scan read [-1]");
  const back = { ...s, lookbackDays: 10 };
  assert.equal(readIndex(daily, "1d", back), 7, "the match's own day");
  assert.equal(readIndex(weekly, "1wk", back), 2, "the week finished by then");
  assert.equal(readIndex(weekly, "1wk", { ...back, matchDate: "2026-11-01" }), -1, "older than every bar");
  const hourly = bars(["2026-12-08T14:30:00.000Z", "2026-12-08T20:30:00.000Z", "2026-12-09T14:30:00.000Z"]);
  const h = { ...back, panes: [{ tf: "1h" as const, groups: [] }, { tf: "1d" as const, groups: [] }], matchDate: "2026-12-08T20:30:00Z" };
  assert.equal(readIndex(hourly, "1h", h), 1);
  assert.equal(readIndex(daily, "1d", h), 6, "an hourly match reads the day before: a day's bar isn't final during it");
  assert.equal(readIndex(hourly, "1h", { ...back, matchDate: "2026-12-08" }), 1, "a daily match: every hour of that day");
});

const DATA: ScanChartData = {
  bars: bars(days("2026-12-10", 3)),
  series: [
    { label: "harsi_charts_rsi(14, 1)", pane: "harsi", values: [5, -2, -12.44] },
    { label: "rsi(14)", pane: "rsi", values: [55, 48, null] },
  ],
  conditions: [
    { condition: `${HC} < 0`, operands: ["harsi_charts_rsi(14, 1)"], passes: [false, true, true] },
    { condition: "rsi(14)[-1] < 50", operands: ["rsi(14)"], passes: [false, true, false] },
  ],
};

test("the strip: each condition's engine answer and readings on the read bar", () => {
  const r = readingsAt(DATA, 1);
  assert.deepEqual(r.map((x) => x.passed), [true, true]);
  assert.deepEqual(r[0].values, [{ label: "harsi_charts_rsi(14, 1)", value: -2 }]);
  const last = readingsAt(DATA, 2);
  assert.deepEqual(last[1].values, [{ label: "rsi(14)", value: null }], "no reading is shown as none, not 0");
  assert.equal(readingsAt(DATA, -1)[0].passed, null, "no read bar, no answer");
});

test("shading and the verdict follow each group's logic and the scan's", () => {
  const pane = { tf: "1d" as const, groups: [{ conditions: [`${HC} < 0`, "rsi(14)[-1] < 50"], logic: "AND" as const }] };
  assert.deepEqual(paneHeld(pane, DATA, "AND"), [false, true, false]);
  assert.deepEqual(paneHeld({ ...pane, groups: [{ ...pane.groups[0], logic: "OR" }] }, DATA, "AND"), [false, true, true]);
  assert.deepEqual(paneHeld({ tf: "1d", groups: [] }, DATA, "AND"), [false, false, false]);
  assert.equal(scanVerdict([true, true], "AND"), true);
  assert.equal(scanVerdict([true, false], "AND"), false);
  assert.equal(scanVerdict([true, false], "OR"), true);
  assert.equal(scanVerdict([true, null], "OR"), null, "a chart that can't answer leaves the verdict open");
});

test("readings and conditions as the strip writes them", () => {
  assert.equal(formatReading(-12.4449), "−12.44");
  assert.equal(formatReading(50), "50");
  assert.equal(formatReading(0.012345), "0.0123");
  assert.equal(formatReading(null), "—");
  assert.equal(shortCondition(`${HC} < 0`), "harsi_charts_rsi(timeperiod=14, candle_smoothing=1) < 0");
});

test("the hand-off: read without clearing, cleared once, stale after an hour", () => {
  const store = new Map<string, string>();
  (globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  const s = scanChartSpec(TEMPLATE, { ticker: "O", ticker2: "NNN", isRatio: true }, { now: 1_000 });
  stashScanChart(s);
  assert.deepEqual(peekScanChart(2_000), s);
  assert.deepEqual(peekScanChart(2_000), s, "a second read (StrictMode) still finds it");
  assert.equal(peekScanChart(1_000 + 61 * 60_000), null, "stale");
  clearScanChart();
  assert.equal(peekScanChart(2_000), null);
  store.set("reit-viz:scan-chart", "{not json");
  assert.equal(peekScanChart(), null);
});

test("wiring: the Scanner's chart icon opens the scan view, Charts mounts it over its own layout", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const cols = fs.readFileSync(path.join(root, "client/src/stock-alerts/app/scanner/_components/scannerResultsColumns.tsx"), "utf8");
  assert.match(cols, /<ScanChartLink row=\{row\.original\}/);
  const dash = fs.readFileSync(path.join(root, "client/src/pages/Dashboard.tsx"), "utf8");
  // A link's view (lib/chartLinks `?scanview=`) first, else the chart icon's hand-off.
  assert.match(dash, /useState<ScanChartSpec \| null>\(\(\) => scanViewFromSearch\(window\.location\.search\) \?\? peekScanChart\(\)\)/);
  assert.match(dash, /\{scanChart && \(\s*<div className="absolute inset-0 z-40 bg-background">\s*<ScanChartView/);
  // The view sits OVER ChartArea, which stays mounted: unmounting it would let autosave write an empty layout.
  assert.match(dash, /<\/div>\s*\)\}\s*<ChartArea/);
  // Charts' arrow keys and Ctrl+Z would step or undo the hidden layout under the view.
  assert.match(dash, /if \(scanChart\) return;[\s\S]{0,600}navigateTicker\("next"\)[\s\S]{0,300}\}, \[navigateTicker, undoLayout, scanChart\]\);/);
  const view = fs.readFileSync(path.join(root, "client/src/stock-alerts/viz/scan-chart/ScanChartView.tsx"), "utf8");
  assert.match(view, /getIndicatorSeries\(\{\s*ticker: spec\.ticker,\s*ticker2: spec\.ticker2,/);
  const action = fs.readFileSync(path.join(root, "server/stockAlerts/actions/scanner-actions.ts"), "utf8");
  assert.match(action, /ticker2: request\.ticker2 \?\? ""/);
});
