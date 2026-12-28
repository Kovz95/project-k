// A chart saved for the connector (lib/savedChart.ts, docs/mcp-full-app-plan.md A1) is one of Charts' own saved charts,
// built by Charts' own code. This holds that:
//   - its fields are the ones Charts saves for a chart, and the ones Charts reads when it opens one;
//   - its panes and series are a view's, by the rules the page's own loader uses (lib/chartViewLayout);
//   - its indicators go on by the hand-off's apply (lib/handoffApply), which is the loop Charts runs, and come back
//     through the functions Charts' indicator panel reads them with;
//   - the worker's run answers the builder's own answer.
// npx tsx --tsconfig tsconfig.json --test scripts/saved-chart.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSavedChart, SAVED_CHART_DEFAULTS, SAVED_CHART_HA_SMOOTH, SAVED_CHART_TYPES, type SavedChartSpec } from "../client/src/lib/savedChart";
import { CHART_CONFIG_DEFAULTS, LAYOUT_DEFAULT, PRICE_METRIC, viewLayout } from "../client/src/lib/chartViewLayout";
import { applyHandoffIndicators, handoffTargetPane, seriesByPaneOf } from "../client/src/lib/handoffApply";
import { conditionIndicators } from "../client/src/stock-alerts/viz/condition-indicators";
import { HA_SMOOTH_TYPES, type HandoffIndicator } from "../client/src/lib/chartIndicatorHandoff";
import { getInstances } from "../client/src/lib/indicatorInstances";
import { getMaLines, MA_KEYS } from "../client/src/lib/maLines";
import { getSeriesColor } from "../client/src/lib/chartColors";
import { RESEARCH } from "../server/alerts/research";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const spec = (over: Partial<SavedChartSpec> = {}): SavedChartSpec => ({ ...SAVED_CHART_DEFAULTS, ticker: "AAA", ...over });

test("a saved chart has the fields Charts saves for one, and Charts reads no other", () => {
  const dash = read("client/src/pages/Dashboard.tsx");
  const snapshot = /const buildCustomChartSnapshot = useCallback\(\(\) => \(\{([\s\S]*?)\}\), \[\]\);/.exec(dash)?.[1] ?? "";
  const saved = [...snapshot.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]).sort();
  assert.deepEqual(saved, ["activeTicker", "chartConfig", "indicatorsMap", "layoutMode", "panes", "plottedSeries"], "what Charts writes");
  assert.deepEqual(Object.keys(buildSavedChart(spec()).state).sort(), saved);
  const load = dash.slice(dash.indexOf("const handleLoadCustomChart = useCallback"), dash.indexOf("// Exit custom-chart mode"));
  const readBack = [...new Set([...load.matchAll(/\bstate\.(\w+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(readBack, saved, "what Charts reads when it opens a saved chart");
});

test("the panes and series are a view's: the page's loader and the builder read one set of rules", () => {
  const dash = read("client/src/pages/Dashboard.tsx");
  const loader = dash.slice(dash.indexOf("const loadViewForTicker = useCallback("), dash.indexOf("// Compared stocks go below the preset's panes."));
  for (const rule of ["viewPaneLabel(tName, r.metric)", "viewSeriesId(ticker, r.metric, nextSeriesSeq++)", "viewSeriesLabel(tName, r.metric)", "getSeriesColor(r.idx)"]) assert.ok(loader.includes(rule), `loadViewForTicker uses ${rule}`);
  assert.match(dash, /useState<ChartConfig>\(\{ \.\.\.CHART_CONFIG_DEFAULTS \}\)/);
  assert.match(dash, /useState<GridLayout>\(LAYOUT_DEFAULT\)/);

  const { state } = buildSavedChart(spec({ metrics: [PRICE_METRIC, "P/FFO FY2"] }));
  assert.deepEqual(state.panes, [{ id: 1, label: "AAA \u2014 Price", ticker: "AAA" }, { id: 2, label: "AAA \u2014 P/FFO FY2", ticker: "AAA" }]);
  assert.deepEqual(state.plottedSeries, [
    { id: "AAA:close:1", ticker: "AAA", metric: "close", color: getSeriesColor(0), paneIndex: 1, data: [], visible: true, label: "AAA - close" },
    { id: "AAA:P/FFO FY2:2", ticker: "AAA", metric: "P/FFO FY2", color: getSeriesColor(1), paneIndex: 2, data: [], visible: true, label: "AAA - P/FFO FY2" },
  ], "no data: Charts fetches it on load, as for a chart it saved itself (stripRefetchableData)");
  assert.deepEqual(viewLayout("AAA", "AAA", [PRICE_METRIC, "P/FFO FY2"]), { panes: state.panes, series: state.plottedSeries });
  assert.deepEqual([state.activeTicker, state.layoutMode, state.chartConfig, state.indicatorsMap], ["AAA", LAYOUT_DEFAULT, CHART_CONFIG_DEFAULTS, {}], "asked for nothing more: a fresh Charts page's own settings");
});

test("the chart asked for in the plan: Heikin-Ashi with the 200- and 50-day averages", () => {
  const built = buildSavedChart(spec({ expressions: ["sma(200)", "sma(50)"], switches: { heikinAshi: true } }));
  const ind = built.state.indicatorsMap[1];
  assert.deepEqual(ind, { heikinAshi: true, sma: [200, 50], maLines: { sma: [{ p: 200 }, { p: 50 }] } });
  assert.deepEqual([built.drawn, built.engine, built.omitted, built.valuations], [["Heikin-Ashi", "SMA 200", "SMA 50"], [], [], []]);
  // As Charts' indicator panel reads them back.
  assert.deepEqual(getMaLines(ind, "sma"), [{ p: 200, f: "chart" }, { p: 50, f: "chart" }]);
  assert.deepEqual(MA_KEYS.filter((k) => getMaLines(ind, k).length), ["sma"]);
});

test("each kind of indicator is kept as Charts keeps one added by hand", () => {
  const built = buildSavedChart(spec({
    frequency: "weekly", chartType: "line", showVolume: true, log: true,
    expressions: ["ema(21)", "rsi(14)", "macd(12, 26, 9)", "bbands(20, 2)", "sma(10)_monthly", "mfi(14)", "stoch(14, 3)"],
    switches: { heikinAshi: { smooth: "EMA", period: 5 }, vwap: true, fibLevels: true, autoTrendlines: true },
  }));
  const ind = built.state.indicatorsMap[1];
  assert.deepEqual(built.state.chartConfig, { ...CHART_CONFIG_DEFAULTS, chartType: "line", showVolume: true, frequency: "weekly" });
  assert.equal(built.state.panes[0].log, true);
  assert.deepEqual([ind.heikinAshi, ind.vwap, ind.fibLevels, ind.autoTrendlines], [{ type: "EMA", period: 5 }, true, true, true]);
  assert.deepEqual([getMaLines(ind, "ema"), getMaLines(ind, "sma")], [[{ p: 21, f: "chart" }], [{ p: 10, f: "monthly" }]], "an average on coarser bars than the chart's");
  assert.deepEqual(getInstances(ind, "rsi"), [{ iid: "i1", params: { period: 14 } }]);
  assert.deepEqual(getInstances(ind, "macd"), [{ iid: "i1", params: { fast: 12, slow: 26, signal: 9 } }]);
  assert.deepEqual(getInstances(ind, "bollinger"), [{ iid: "i1", params: { period: 20, mult: 2 } }]);
  assert.deepEqual(getInstances(ind, "mfi"), [{ iid: "i1", params: { period: 14 } }], "one of the engine's own indicators, Charts' since the one indicator library");
  // What Charts has no indicator of its own for is the engine's line: the Alert indicator, the call as written.
  assert.deepEqual(getInstances(ind, "alertexpr"), [{ iid: "i1", params: {}, text: { expr: "stoch(14, 3)" } }]);
  assert.deepEqual(built.engine, ["stoch(14, 3)"]);
  assert.deepEqual(built.drawn, ["Heikin-Ashi EMA 5", "VWAP", "Fibonacci", "Trendlines v2", "EMA 21", "rsi 14", "macd 12/26/9", "bollinger 20/2", "SMA 10M", "mfi 14", "Alert stoch(14, 3)"]);
  // The same thing asked twice is there once.
  assert.deepEqual(buildSavedChart(spec({ expressions: ["sma(50)", "sma(50)", "rsi(14)", "rsi(14)"] })).drawn, ["SMA 50", "rsi 14"]);
});

test("what a chart can't be: no price pane, and a valuation as a line", () => {
  assert.throws(() => buildSavedChart(spec({ metrics: ["P/FFO FY2"] })), /first pane is the price/);
  assert.throws(() => buildSavedChart(spec({ ticker: " " })), /needs a ticker/);
  const v = buildSavedChart(spec({ expressions: ["valuation(key='p_ffo_fy1')"] }));
  assert.deepEqual([v.valuations, v.drawn, v.state.indicatorsMap], [["p_ffo_fy1"], [], {}], "named, and not drawn: save_chart refuses it and asks for a pane");
});

test("the apply is the loop Charts runs for a hand-off, and Charts runs it from there", () => {
  const area = read("client/src/components/ChartArea.tsx");
  const effect = area.slice(area.indexOf("// ── Research → Charts indicator hand-off"), area.indexOf("// Per-frequency view of series/OHLC/vertical-line props."));
  assert.match(effect, /applyHandoffIndicators\(indicatorsMapRef\.current\[target\.id\] \?\? \{\}, handoff\.indicators,/);
  assert.ok(!/setMaLines\(|setInstances\(|flagSetting\(/.test(effect), "no second copy of the loop in the page");
  const pane = read("client/src/components/ChartPane.tsx");
  assert.match(pane, /export \{ indicatorPeriods, getMaLines, setMaLines, MA_KEYS, type MaFreqOpt, type MaLine, type MaKey \} from "@\/lib\/maLines";/);
  assert.ok(!/^export function (getMaLines|setMaLines|indicatorPeriods)\b/m.test(pane), "ChartPane has no copy of the moving-average helpers");

  // Onto a pane that already has indicators: added beside them, and one already there isn't added twice.
  const start = applyHandoffIndicators({}, [{ kind: "ma", maType: "sma", period: 50 }, { kind: "builtin", key: "rsi", params: { period: 14 } }]).ind;
  const more: HandoffIndicator[] = [
    { kind: "ma", maType: "sma", period: 50 }, { kind: "ma", maType: "sma", period: 50, freq: "weekly" }, { kind: "ma", maType: "nope", period: 5 }, { kind: "ma", maType: "ema", period: 0 },
    { kind: "builtin", key: "rsi", params: { period: 14 } }, { kind: "builtin", key: "rsi", params: { period: 21 } },
    { kind: "registry", id: "alertexpr", params: {}, text: { expr: "zscore(rsi(14), lookback=20)" } },
    { kind: "flag", field: "vwap", freq: "weekly" }, { kind: "fractalLines", n: 12, timeframe: "weekly" }, { kind: "autoTrendlines", pivotPeriod: 10 },
  ];
  const { ind, applied, labels } = applyHandoffIndicators(start, more);
  assert.deepEqual(labels, ["SMA 50", "SMA 50W", "rsi 14", "rsi 21", "Alert zscore(rsi(14), lookback=20)", "Fractal TL n12 W", "Trendlines v2"], "an unknown average, a zero period and a switch on weekly bars are left out");
  assert.equal(applied, labels.length);
  assert.deepEqual(getMaLines(ind, "sma"), [{ p: 50, f: "chart" }, { p: 50, f: "weekly" }]);
  assert.deepEqual(getInstances(ind, "rsi").map((i) => i.params.period), [14, 21]);
  assert.deepEqual([ind.fractalLines, ind.autoTrendlines, ind.autoTrendlineCfg, ind.vwap], [{ n: 12, timeframe: "weekly" }, true, { pivotPeriod: 10 }, undefined]);
  assert.deepEqual(start, applyHandoffIndicators({}, [{ kind: "ma", maType: "sma", period: 50 }, { kind: "builtin", key: "rsi", params: { period: 14 } }]).ind, "the pane handed in isn't changed");
});

test("the choices offered are Charts' own, and the worker's run is the builder", async () => {
  assert.deepEqual([...SAVED_CHART_HA_SMOOTH], HA_SMOOTH_TYPES.filter((t) => t !== "none"));
  assert.ok((SAVED_CHART_TYPES as readonly string[]).includes(CHART_CONFIG_DEFAULTS.chartType));
  assert.deepEqual(SAVED_CHART_DEFAULTS, { metrics: [PRICE_METRIC], frequency: "daily", chartType: CHART_CONFIG_DEFAULTS.chartType, showVolume: CHART_CONFIG_DEFAULTS.showVolume, log: false, expressions: [], switches: {} });
  const s = spec({ expressions: ["sma(200)", "rsi(14)"], switches: { heikinAshi: true } });
  assert.deepEqual(await RESEARCH["research-chart-state"](s), buildSavedChart(s));
  // The connector reads the defaults on the server's own thread: that module brings none of the builder's with it.
  const defaults = read("client/src/lib/savedChartDefaults.ts");
  assert.deepEqual([...defaults.matchAll(/^import (type )?.* from "([^"]+)";$/gm)].filter((m) => !m[1]).map((m) => m[2]), ["@/lib/chartViewLayout"]);
});

test("names compared are added after the rest, as the page's + Add stock adds them (lib/comparedLayout)", () => {
  const compared: NonNullable<SavedChartSpec["compared"]> = [
    { ticker: " eee ", mode: "below", copyIndicators: true, label: "EEE · Echo" },
    { ticker: "FFF", mode: "overlay", copyIndicators: false, label: "FFF" },
    { ticker: "GGG", mode: "below", copyIndicators: false, label: "GGG" },
  ];
  const ask = { metrics: [PRICE_METRIC, "P/FFO FY2"], expressions: ["sma(200)"], log: true };
  const base = buildSavedChart(spec(ask)).state, built = buildSavedChart(spec({ ...ask, compared })).state;
  // What a chart's save carries is JSON: a pane's unset frequency is left out.
  const json = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  assert.deepEqual(json(built.panes), [
    { ...base.panes[0], compare: true }, base.panes[1],
    { id: 3, label: "EEE · Echo \u2014 Price", ticker: "EEE", log: true }, { id: 4, label: "GGG \u2014 Price", ticker: "GGG", log: true },
  ], "the overlay turns the price pane to Compare %; each name below gets the next pane, at the price pane's scale");
  assert.deepEqual(built.plottedSeries.slice(0, 2), base.plottedSeries);
  assert.deepEqual(built.plottedSeries.slice(2).map((x) => [x.id, x.ticker, x.metric, x.paneIndex, x.color, x.label, x.data, x.visible]), [
    ["EEE:close:3", "EEE", "close", 3, getSeriesColor(2), "EEE - close", [], true],
    ["FFF:close:4", "FFF", "close", 1, getSeriesColor(3), "FFF - close", [], true],
    ["GGG:close:5", "GGG", "close", 4, getSeriesColor(4), "GGG - close", [], true],
  ], "the next colour each, no data: Charts fetches it");
  assert.deepEqual(Object.keys(built.indicatorsMap), ["1", "3"]);
  assert.deepEqual([built.indicatorsMap[3], built.indicatorsMap[1]], [base.indicatorsMap[1], base.indicatorsMap[1]], "copied onto the first, whose pane copies them");
  assert.notEqual(built.indicatorsMap[3], built.indicatorsMap[1], "a copy, not the same object");
  // The page's own handler calls the same pieces.
  const dash = read("client/src/pages/Dashboard.tsx");
  for (const line of ["if (comparedOverlays(opts?.mode, srcPaneId)) {", "setPanes((prev) => panesWithCompare(prev, srcPaneId));",
    "setPanes((prev) => [...prev, comparedPane(paneId, sym, stockLabel(sym), srcPane)]);", "setIndicatorsMap((prev) => indicatorsCopied(prev, srcPaneId, paneId));"]) assert.ok(dash.includes(line), line);
});

test("a metric pane's indicators go where Charts' hand-off puts a run's on that metric, added as it adds them", () => {
  const ask = { metrics: [PRICE_METRIC, "P/FFO FY2", "Dividend Yield"], expressions: ["rsi(14)"] };
  const base = buildSavedChart(spec(ask));
  assert.deepEqual(base.panes, [], "none asked, none built");
  const built = buildSavedChart(spec({ ...ask, paneIndicators: [{ metric: "Dividend Yield", expressions: ["sma(20)", "bbands(20, 2)", "zscore(20)"] }] }));
  const { panes, series } = viewLayout("AAA", "AAA", ask.metrics);
  const target = handoffTargetPane(panes, seriesByPaneOf(panes, series), "AAA", { kind: "metric", metric: "Dividend Yield" })!;
  assert.equal(target.id, 3, "the yield's own pane");
  const want = applyHandoffIndicators({}, conditionIndicators(["sma(20)", "bbands(20, 2)", "zscore(20)"]).indicators);
  assert.deepEqual(built.state.indicatorsMap, { ...base.state.indicatorsMap, 3: want.ind }, "the price's unchanged, the yield's added");
  assert.deepEqual(built.state.panes, base.state.panes, "no pane added or moved");
  assert.deepEqual(built.panes, [{ metric: "Dividend Yield", drawn: want.labels, engine: [], omitted: [], valuations: [], onCandlesOnly: [] }]);
  // Charts draws a registry indicator on a line only when it reads closes alone (ChartPane: worksOnCloseOnly) or the bars
  // handed to it (ownCandles: the Alert indicator, which the engine refuses when they lack what it reads).
  const line = buildSavedChart(spec({ ...ask, paneIndicators: [{ metric: "P/FFO FY2", expressions: ["cci(20)", "zscore(20)", "tsi(25, 13)", "valuation(key='p_ffo_fy1')"] }] })).panes[0];
  assert.deepEqual([line.onCandlesOnly, line.engine, line.valuations], [["cci(20)"], ["tsi(25, 13)"], ["p_ffo_fy1"]]);
  assert.throws(() => buildSavedChart(spec({ ...ask, paneIndicators: [{ metric: "EV/EBITDA FY2", expressions: ["sma(5)"] }] })), /no pane of the chart plots EV\/EBITDA FY2/);
  assert.throws(() => buildSavedChart(spec({ ...ask, paneIndicators: [{ metric: PRICE_METRIC, expressions: ["sma(5)"] }] })), /no pane of the chart plots close/, "the price pane's are `expressions`");
  // ChartArea finds the pane by the same two functions.
  const area = read("client/src/components/ChartArea.tsx");
  assert.ok(area.includes("const seriesByPane = useMemo(() => seriesByPaneOf(panes, plottedSeries), [plottedSeries, panes]);"));
  assert.ok(area.includes("const target = handoffTargetPane(panes, seriesByPane, activeTicker, handoff.series);"));
  assert.ok(!/const closeTicker = |hasClose\(p\)/.test(area), "no second copy of the rule in the page");
});

// The links that open Charts on something kept (lib/chartLinks): a saved chart by id, and a scan's view carried whole.
test("a link opens a saved chart, or a scan's view, and leaves the address once read", async () => {
  const { chartLink, chartLinkId, encodeScanView, scanViewFromSearch, scanViewLink, withoutChartLinks, SCAN_VIEW_MAX_CHARS } = await import("../client/src/lib/chartLinks");
  const { scanChartSpec } = await import("../client/src/stock-alerts/viz/scan-charts");
  assert.equal(chartLink("https://site.example", 12), "https://site.example/?chart=12#/");
  assert.deepEqual(["?chart=12", "?chart= 12 ", "?x=1&chart=7", "?chart=0", "?chart=-3", "?chart=1.5", "?chart=abc", "?chart=", "", "?chart=1234567890123"].map(chartLinkId),
    [12, 12, 7, null, null, null, null, null, null, null]);
  // A scan's view, flat and grouped, a pair's included, comes back as the page built it.
  const flat = scanChartSpec({ timeframe: "1wk", mixed: false, conditions: ["rsi(14) < 30"], combinationLogic: "AND", groups: [], groupLogic: "AND", lookbackDays: 0 } as never,
    { ticker: "AAPL", matchDate: null }, { label: "Dips — £ ÷ €", now: 5 });
  const grouped = scanChartSpec({ timeframe: "1d", mixed: true, conditions: [], combinationLogic: "AND", groups: [{ timeframe: "1d", conditions: ["close > sma(50)"], logic: "AND" }, { timeframe: "1h", conditions: ["rsi(14) < 30"], logic: "OR" }], groupLogic: "OR", lookbackDays: 3 } as never,
    { ticker: "AAA", ticker2: "BBB", isRatio: true, matchDate: "2025-06-02" }, { now: 5 });
  for (const spec of [flat, grouped]) {
    const link = scanViewLink("https://site.example", spec);
    assert.match(link, /^https:\/\/site\.example\/\?scanview=[A-Za-z0-9_-]+#\/$/, "base64url: nothing in it needs escaping");
    assert.deepEqual(scanViewFromSearch(new URL(link).search), spec);
  }
  assert.deepEqual(grouped.panes.map((p) => p.tf), ["1h", "1d"]);
  // A link is typed: what isn't a view Charts can open is no view.
  const enc = (o: unknown) => `?scanview=${encodeScanView(o as never)}`;
  for (const bad of [
    "?scanview=", "?scanview=%%%", "?scanview=bm90IGpzb24", enc({ ...flat, v: 2 }), enc({ ...flat, panes: [] }), enc({ ...flat, ticker: "" }),
    enc({ ...flat, panes: [{ tf: "5m", groups: flat.panes[0].groups }] }), enc({ ...flat, panes: [{ tf: "1d", groups: [{ conditions: [1], logic: "AND" }] }] }),
    enc({ ...flat, panes: [{ tf: "1d", groups: [{ conditions: ["x > 1"], logic: "XOR" }] }] }), enc({ ...flat, groupLogic: "NOR" }), enc({ ...flat, from: 3 }),
    `?scanview=${"A".repeat(SCAN_VIEW_MAX_CHARS + 1)}`,
  ]) assert.equal(scanViewFromSearch(bad), null, bad.slice(0, 40));
  // Read once: both leave the address, the rest of it kept.
  assert.equal(withoutChartLinks("https://site.example/?chart=3&tz=Europe%2FLondon#/charts"), "https://site.example/?tz=Europe%2FLondon#/charts");
  assert.equal(withoutChartLinks("https://site.example/?scanview=abc#/"), "https://site.example/#/");
  assert.equal(withoutChartLinks("https://site.example/?ticker=AAA#/"), "https://site.example/?ticker=AAA#/");
  // Charts reads both when it mounts: the linked chart through the My Charts menu's own loader, which the auto-load waits for.
  const dash = read("client/src/pages/Dashboard.tsx");
  assert.ok(dash.includes("const [linkChartPending, setLinkChartPending] = useState(() => chartLinkId(window.location.search) != null);"));
  assert.ok(dash.includes("void handleLoadCustomChart(link.id).then((opened) => {"));
  assert.ok(dash.includes("!isLoadingView && !linkChartPending && "), "the first name's auto-load waits for the linked chart");
  assert.ok(dash.includes("if (link && Date.now() < link.until) setTimeout(() => { void loadCustomChartRef.current?.(link.id); }, 0);"), "a workspace restore just after it doesn't put it away");
  assert.ok(dash.includes("useState<ScanChartSpec | null>(() => scanViewFromSearch(window.location.search) ?? peekScanChart());"));
  assert.ok(dash.includes("const next = withoutChartLinks(window.location.href);"));
});
