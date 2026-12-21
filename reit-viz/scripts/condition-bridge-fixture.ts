// The numbers both engines must agree on before a condition is carried between
// viz and the alert app (client/src/stock-alerts/viz/condition-bridge.ts).
// Writes stockalert/expr/testdata/viz_parity.json: price bars, viz's answer for
// every carried condition on the last STATE_BARS of them, and viz's HARSI.
//   npx tsx scripts/condition-bridge-fixture.ts --write     rewrite it from its own bars
// Read by scripts/condition-bridge.test.ts (is it still what viz computes?) and
// stockalert/expr/viz_parity_test.go (does the alert engine agree?).
import fs from "node:fs";
import path from "node:path";
import { MTF_CONDITIONS } from "@/lib/mtfConditions";
import type { TfSeries } from "@/lib/mtfData";
import { ALERT_BARS, bridgeEntry } from "@/stock-alerts/viz/condition-bridge";
import { harsiCandleColors, harsiCompute, trendTemplateHistory } from "@/lib/engine/charts";
import { engineOnNode } from "../server/engine";
import { applyIndicator, compareOp, type IndicatorConfig, type IndicatorType, type Operator, type ScreenerCondition } from "@/lib/stockScreenerEngine";
import { screenerConditionToAlert } from "@/stock-alerts/viz/screener-prefill";
import { universalSignalExpression } from "@/stock-alerts/viz/universal-prefill";
import { UNIVERSAL_SIGNAL_CATALOG, type SeriesBundle } from "@/lib/universalSignalCatalog";
import { trendCriteriaExpressions } from "@/stock-alerts/viz/trend-prefill";
import { TREND_TEMPLATE_DEFAULTS } from "@/lib/trendTemplate";

export const FIXTURE = path.resolve(import.meta.dirname, "../../stockalert/expr/testdata/viz_parity.json");
export const STATE_BARS = 400;

export interface FixtureSeries {
  name: string;
  dates: string[];
  /** [open, high, low, close, volume] */
  bars: number[][];
}
export interface FixtureCondition {
  id: string;
  expression: string;
  /** Bars it needs (condition-bridge.ts). */
  bars: number;
  states: string[];
  /** states marks the bars a signal fires on: where the expression turns true. */
  fires?: true;
}
export interface Fixture {
  note: string;
  alertBars: Record<string, number>;
  series: FixtureSeries[];
  /** Per series, the last STATE_BARS bars: 1 true, 0 false, - not yet known. */
  conditions: FixtureCondition[];
  /** Per series, the last STATE_BARS bars of Charts' HARSI. */
  harsi: { params: { rsiLength: number; candleSmoothing: number }; rsi: (number | null)[][]; green: string[] }[];
}

export function seriesOf(s: FixtureSeries): TfSeries {
  return {
    tf: "D",
    keys: s.dates,
    points: s.dates.map((time, i) => ({ time, value: s.bars[i][3] })),
    bars: s.dates.map((time, i) => ({ time, open: s.bars[i][0], high: s.bars[i][1], low: s.bars[i][2], close: s.bars[i][3] })),
    closes: s.bars.map((b) => b[3]),
  } as TfSeries;
}

/** Screener conditions to compare: one of each indicator the screener-prefill carries, with odd periods. */
const value = (type: IndicatorType, period: number, operator: Operator, rightValue: number) =>
  ({ id: "x", leftMetric: "close", leftIndicator: { type, period }, operator, rightType: "value", rightValue }) as ScreenerCondition;
const versus = (type: IndicatorType, period: number, operator: Operator, left?: IndicatorConfig) =>
  ({ id: "x", leftMetric: "close", leftIndicator: left, operator, rightType: "metric", rightMetric: "close", rightIndicator: { type, period } }) as ScreenerCondition;
export const SCREENER_SAMPLES: ScreenerCondition[] = [
  value("RSI", 14, "<", 35), value("RSI", 7, "crosses_above", 30), value("RSI", 21, ">=", 55), value("ROC", 12, ">", 2.5), value("ROC", 63, "<=", 0),
  value("MACD Hist", 26, "crosses_below", 0), value("MACD Line", 26, ">", 0),
  versus("MACD Signal", 26, "crosses_above", { type: "MACD Line", period: 26 }),
  versus("SMA", 37, "crosses_above"), versus("EMA", 30, ">"), versus("WMA", 25, "<"), versus("HMA", 38, "crosses_below"), versus("HMA", 20, ">"), versus("HMA", 33, "<"), versus("DEMA", 24, ">"), versus("TEMA", 18, ">"),
  versus("KAMA", 20, "<"), versus("ALMA", 20, ">"), versus("LSMA", 25, "crosses_above"), versus("SLSMA", 25, ">"),
  versus("BB Upper", 20, ">"), versus("BB Basis", 20, "<="), versus("BB Lower", 15, "<"), versus("SMA", 50, ">", { type: "SMA", period: 10 }),
];
function screenerStates(c: ScreenerCondition, t: TfSeries): (boolean | null)[] {
  const line = (ind?: IndicatorConfig) => {
    const by = new Map(applyIndicator(t.points, ind).map((p) => [p.time, p.value]));
    return t.keys.map((k) => by.get(k) ?? null);
  };
  const left = line(c.leftIndicator);
  const right = c.rightType === "value" ? t.keys.map(() => c.rightValue!) : line(c.rightIndicator);
  return t.keys.map((_, i) => (left[i] == null || right[i] == null ? null : compareOp(left[i]!, c.operator, right[i]!, left[i - 1], right[i - 1])));
}

/** Every Universal Screener setup that goes over as an expression, both directions. */
function signalConditions(series: FixtureSeries[]): FixtureCondition[] {
  const bundles = series.map((s): SeriesBundle => ({
    subject: s.name, dates: s.dates, opens: s.bars.map((b) => b[0]), highs: s.bars.map((b) => b[1]), lows: s.bars.map((b) => b[2]), closes: s.bars.map((b) => b[3]), volumes: s.bars.map((b) => b[4]),
  }));
  return UNIVERSAL_SIGNAL_CATALOG.flatMap((sig) =>
    sig.paramPresets.flatMap((preset) =>
      sig.directions.flatMap((dir) => {
        const e = universalSignalExpression(sig.id, preset.params, dir);
        if (!e) return [];
        const states = bundles.map((b) => {
          const on = new Set(sig.detect(b, preset.params, dir));
          return b.dates.map((_, i) => (on.has(i) ? "1" : "0")).slice(-STATE_BARS).join("");
        });
        return [{ id: `${sig.id}/${preset.id}/${dir}`, ...e, states, fires: true as const }];
      }),
    ),
  );
}

/** The whole Trend Template (its seven price criteria together), daily and weekly forms, on these
 *  bars; looser than the book's 30% / 25% so the test stocks pass it some of the time. */
const TREND_PARAMS = { ...TREND_TEMPLATE_DEFAULTS, aboveLowPct: 8, withinHighPct: 12 };
function trendConditions(series: FixtureSeries[]): FixtureCondition[] {
  return (["daily", "weekly"] as const).map((frame) => {
    const list = trendCriteriaExpressions(frame, TREND_PARAMS);
    return {
      id: `trend/${frame}`,
      expression: list.map((c) => `(${c.expression})`).join(" and "),
      bars: Math.max(...list.map((c) => c.bars)),
      states: series.map((s) => {
        const bars = s.dates.map((time, i) => ({ time, close: s.bars[i][3], high: s.bars[i][1], low: s.bars[i][2] }));
        return trendTemplateHistory(bars, frame, TREND_PARAMS).slice(-STATE_BARS).map((n) => mark(n == null ? null : n === 7)).join("");
      }),
    };
  });
}

const mark = (v: boolean | null) => (v === null ? "-" : v ? "1" : "0");

/** What viz computes today for the fixture's bars. */
export function buildFixture(series: FixtureSeries[]): Fixture {
  const tfs = series.map(seriesOf);
  return {
    note: "Written by reit-viz/scripts/condition-bridge-fixture.ts. Don't edit by hand.",
    alertBars: ALERT_BARS,
    series,
    conditions: [
      ...MTF_CONDITIONS.flatMap((d) => {
        const e = bridgeEntry(d.id);
        return e ? [{ id: d.id, expression: e.expression, bars: e.bars, states: tfs.map((t) => d.compute(t).slice(-STATE_BARS).map(mark).join("")) }] : [];
      }),
      ...SCREENER_SAMPLES.map((c) => {
        const r = screenerConditionToAlert(c);
        if (!r.ok) throw new Error(`${r.label}: ${r.reason}`);
        return { id: `screener/${r.label}`, expression: r.expression, bars: r.bars, states: tfs.map((t) => screenerStates(c, t).slice(-STATE_BARS).map(mark).join("")) };
      }),
      ...signalConditions(series),
      ...trendConditions(series),
    ],
    harsi: [{ rsiLength: 14, candleSmoothing: 1 }, { rsiLength: 7, candleSmoothing: 3 }].map((params) => {
      const lines = series.map((s) => harsiCompute(s.bars.map((b) => b[3]), s.bars.map((b) => b[1]), s.bars.map((b) => b[2]), { ...params, candleLength: params.rsiLength }).rsi as (number | null)[]);
      return {
        params,
        rsi: lines.map((l) => l.slice(-STATE_BARS).map((v) => (v === null || !Number.isFinite(v) ? null : Number(v.toFixed(8))))),
        green: lines.map((l) => harsiCandleColors(l).slice(-STATE_BARS).map((c) => mark(c === null ? null : c === 1)).join("")),
      };
    }),
  };
}
export const serialise = (f: Fixture): string =>
  `{\n"note": ${JSON.stringify(f.note)},\n"alertBars": ${JSON.stringify(f.alertBars)},\n"series": [\n${f.series.map((s) => JSON.stringify(s)).join(",\n")}\n],\n"conditions": [\n${f.conditions.map((c) => JSON.stringify(c)).join(",\n")}\n],\n"harsi": [\n${f.harsi.map((h) => JSON.stringify(h)).join(",\n")}\n]\n}\n`;

export const readFixture = (): Fixture => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));

if (process.argv.includes("--write")) {
  // viz's indicators are the alert engine's (lib/engine/charts, one-indicator-library step 8): on only where it started.
  await engineOnNode();
  const at = process.argv.indexOf("--bars"); // a JSON file of FixtureSeries[], to change the bars themselves
  const series: FixtureSeries[] = at > 0 ? JSON.parse(fs.readFileSync(process.argv[at + 1], "utf8")) : readFixture().series;
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  fs.writeFileSync(FIXTURE, serialise(buildFixture(series)));
  console.log(`wrote ${FIXTURE}`);
}
