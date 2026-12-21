// Conditions carried between viz's Setups / Screeners and the alert app
// (client/src/stock-alerts/viz/condition-bridge.ts). This side checks that the
// fixture still holds what viz computes, and the hand-offs both ways; the alert
// engine's side is stockalert/expr/viz_parity_test.go, on the same fixture.
// Run: npx tsx --test scripts/condition-bridge.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MTF_CONDITIONS } from "@/lib/mtfConditions";
import {
  alertConditionToLegs, alertToSetup, legKey, parseLegKey, setupConditionToAlert, setupLegsToAlert, type SetupLeg,
} from "@/stock-alerts/viz/condition-bridge";
import { setupAlertPrefill } from "@/stock-alerts/viz/setup-prefill";
import { screenerAlertPrefill } from "@/stock-alerts/viz/screener-prefill";
import { trendAlertPrefill } from "@/stock-alerts/viz/trend-prefill";
import { addAlertHref, type AlertCondition } from "@/stock-alerts/viz/create-alert";
import { conditionEntryToExpression, generateAlertNameFromConditions, type ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";
import { TREND_TEMPLATE_DEFAULTS } from "@/lib/trendTemplate";
import type { ScreenerCondition } from "@/lib/stockScreenerEngine";
import { buildFixture, FIXTURE, readFixture, serialise } from "./condition-bridge-fixture";
import { engineOnNode } from "../server/engine";

// viz's indicators are the alert engine's (lib/engine/charts): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

const asSaved = (c: AlertCondition) => conditionEntryToExpression({ id: "x", ...c } as ConditionEntry);
const form = (category: string, type: string, params: object) => asSaved({ category, type, params } as AlertCondition);
const legs = (expression: string, tf = "1d") => alertConditionToLegs(expression, tf)?.map(legKey) ?? null;

test("the fixture holds what viz computes now", () => {
  const saved = fs.readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n");
  assert.ok(
    serialise(buildFixture(readFixture().series)) === saved,
    "viz's indicators or the translation table changed: run `npx tsx scripts/condition-bridge-fixture.ts --write`, then `go test ./...` in stockalert/expr",
  );
});

test("every Setups condition is carried, or says why not", () => {
  let carried = 0;
  for (const d of MTF_CONDITIONS) {
    for (const tf of d.tfs) {
      const r = setupConditionToAlert(d.id, tf);
      if (r.ok) carried++;
      else assert.ok(r.reason && !/isn't in the translation table/.test(r.reason), `${d.id}@${tf}: ${r.reason}`);
    }
  }
  assert.ok(carried > 350, `only ${carried} carried`);
});

test("there and back: a carried condition tests as the same Setups leg", () => {
  for (const d of MTF_CONDITIONS) {
    const r = setupConditionToAlert(d.id, "D");
    if (!r.ok) continue;
    assert.deepEqual(legs(r.expression), [`${d.id}@D`], r.expression);
    assert.deepEqual(legs(r.expression, "1wk"), [`${d.id}@W`]);
  }
});

test("what Add Alert's own form writes → Setups legs", () => {
  assert.deepEqual(legs(form("rsi", "rsi_oversold", { rsiPeriod: 14, oversoldLevel: 30 })), ["rsi_os@D"]);
  assert.deepEqual(legs(form("rsi", "rsi_level", { rsiPeriod: 14, rsiLevel: 70, rsiLevelOperator: ">=" })), ["rsi_ob@D"]);
  assert.deepEqual(legs(form("moving_average", "price_above_ma", { maPeriod: 200, maType: "SMA" })), ["px_gt_sma200@D"]);
  assert.deepEqual(legs(form("moving_average", "price_below_ma", { maPeriod: 21, maType: "EMA" })), ["px_lt_ema21@D"]);
  assert.deepEqual(legs(form("moving_average", "price_above_ma", { maPeriod: 50, maType: "KAMA" })), ["px_gt_kama50@D"]);
  assert.deepEqual(legs(form("moving_average", "price_cross_above_ma", { maPeriod: 50, maType: "HMA" })), ["px_gt_hma50@D"]);
  // FRAMA and T3 read highs and lows on both sides since 2026-12-15.
  assert.deepEqual(legs(form("moving_average", "price_above_ma", { maPeriod: 50, maType: "FRAMA" })), ["px_gt_frama50@D"]);
  assert.deepEqual(legs("Close[-1] > frama(length=50)[-1]"), ["px_gt_frama50@D"]);
  assert.deepEqual(legs("t3(21)_weekly[-1] < t3(50)_weekly[-1]", "1h"), ["cross_t3_bear@W"]);
  assert.deepEqual(legs(form("moving_average", "ma_crossover", { fastPeriod: 50, slowPeriod: 200 })), ["golden_sma@D"]);
  assert.deepEqual(legs(form("macd", "macd_bullish_crossover", {})), ["macd_bull@D"]);
  assert.deepEqual(legs(form("bollinger", "price_below_lower_band", { bbPeriod: 20, bbStd: 2 })), ["bb_below@D"]);
  assert.deepEqual(legs("rsi_oversold: 30"), ["rsi_os@D"]);
  // Written the other way round, on a higher timeframe, or as a cross.
  assert.deepEqual(legs("30 > rsi(14)[-1]"), ["rsi_os@D"]);
  assert.deepEqual(legs("rsi(14)_weekly[-1] < 30"), ["rsi_os@W"]);
  assert.deepEqual(legs("ema(21)_weekly[-1] > ema(50)_weekly[-1]", "1h"), ["cross_ema_bull@W"]);
  assert.deepEqual(legs("(Close[-1] > sma(50)[-1]) and (Close[-2] <= sma(50)[-2])"), ["px_gt_sma50@D"]);
  assert.deepEqual(legs("(rsi(14)[-1] < 30) and (Close[-1] > sma(200)[-1])"), ["rsi_os@D", "px_gt_sma200@D"]);
});

test("conditions Setups has no match for stay out, whole", () => {
  for (const x of [
    "rsi(14)[-1] < 25", // another level
    "rsi(7)[-1] < 30", // another period
    "Close[-1] > 150",
    "Close[-1] > sma(50)_weekly[-1]", // two timeframes in one comparison
    "(Close[-1] > sma(50)[-1]) and (Close[-2] <= sma(200)[-2])", // not a cross of one line
    "(rsi(14)[-1] < 30) and (volume_ratio(20)[-1] > 2)", // half of it isn't there
    "rsi(14)[-2] < 30",
    "harsi_rsi(14, 1)[-1] < -20",
  ]) assert.equal(legs(x), null, x);
  assert.equal(legs("Close[-1] >= 0.98 * highest(Close, 252)[-1]"), null);
});

test("an alert's groups → at most three legs, the rest named", () => {
  const got = alertToSetup([
    { timeframe: "1d", conditions: ["rsi(14)[-1] < 30", "Close[-1] > 150", "adx(14)[-1] > 25"] },
    { timeframe: "1wk", conditions: ["Close[-1] > sma(50)[-1]", "macd_bullish_crossover"] },
  ]);
  assert.deepEqual(got.legs.map(legKey), ["rsi_os@D", "adx_strong@D", "px_gt_sma50@W"]);
  assert.deepEqual(got.leftOut, ["Close[-1] > 150", "macd_bullish_crossover"]);
  // A ratio's highs and lows are built differently in the two apps.
  const pair = alertToSetup([{ timeframe: "1d", conditions: ["rsi(14)[-1] < 30", "adx(14)[-1] > 25"] }], { pair: true });
  assert.deepEqual(pair.legs.map(legKey), ["rsi_os@D"]);
  assert.deepEqual(pair.leftOut, ["adx(14)[-1] > 25"]);
});

test("a Setups row → Add Alert: one timeframe as conditions, several as groups", () => {
  const parse = (...keys: string[]): SetupLeg[] => keys.map((k) => parseLegKey(k)!);
  const one = setupAlertPrefill("AVB", parse("rsi_os@D", "px_gt_sma200@D"), "MTF Setups: x");
  assert.equal(one.timeframe, "1d");
  assert.equal(one.once, true);
  assert.deepEqual(one.conditions!.map(asSaved), ["rsi(14)[-1] < 30", "Close[-1] > sma(200)[-1]"]);
  assert.equal(one.note, undefined);
  assert.equal(generateAlertNameFromConditions(one.conditions as ConditionEntry[], "AND"), "RSI(14) < 30 + Close > SMA(200)");

  // FRAMA reads highs and lows on both sides since 2026-12-15, so its cross is carried; T3(50) needs 350 daily bars.
  const two = setupAlertPrefill("AVB", parse("dmi_bear@D", "ichi_tk_bull@W", "cross_frama_bear@D", "cross_t3_bull@D"), "MTF Setups: x");
  assert.equal(two.conditions, undefined);
  assert.equal(two.timeframe, "1d");
  assert.deepEqual(two.groups!.map((g) => [g.timeframe, g.conditions.map(asSaved)]), [
    ["1d", ["plus_di(14)[-1] < minus_di(14)[-1]", "frama(21)[-1] < frama(50)[-1]"]],
    ["1wk", ["ichimoku_conversion()[-1] > ichimoku_base()[-1]"]],
  ]);
  assert.match(two.note!, /^Not carried over: T3\(21\) > T3\(50\) \(daily\), because on daily bars it needs about 350, and alerts load 248\.$/);
  const q = new URLSearchParams(addAlertHref(two).split("?")[1]);
  assert.equal(JSON.parse(q.get("groups")!).length, 2);
  assert.equal(q.get("once"), "1");
  assert.equal(q.get("note"), two.note);

  // Nothing to carry: the ticker alone, with the reasons.
  const none = setupAlertPrefill("AVB", parse("stretch_hi_50@D"), "MTF Setups: x");
  assert.equal(none.conditions ?? none.groups, undefined);
  assert.equal(none.once, undefined);
  assert.match(none.note!, /no function for/);

  const pair = setupLegsToAlert(parse("rsi_os@D", "stoch_os@D"), { pair: true });
  assert.deepEqual(pair.groups[0].conditions.map((c) => c.expression), ["rsi(14)[-1] < 30"]);
  assert.match(pair.leftOut[0].reason, /for a ratio/);
});

test("a Stock Screener match → Add Alert: the price conditions, and why the others stay", () => {
  const c = (x: Partial<ScreenerCondition>): ScreenerCondition => ({ id: "x", leftMetric: "close", operator: "<", rightType: "value", rightValue: 30, ...x });
  const rsi = { type: "RSI", period: 14 } as const;
  const p = screenerAlertPrefill("AVB", [
    c({ leftIndicator: rsi }),
    c({ operator: "crosses_above", rightType: "metric", rightMetric: "close", rightIndicator: { type: "SMA", period: 40 }, freq: "weekly" }),
    c({ leftMetric: "P/FFO FY2", rightValue: 15 }),
    c({ leftIndicator: rsi, rightType: "percentile", rightPercentile: 10 }),
    c({ leftIndicator: rsi, lookbackMode: "preset", lookbackPresetDays: 21 }),
    c({ leftIndicator: { type: "ATR", period: 14 } }),
    c({ operator: ">", rightType: "metric", rightMetric: "close", rightIndicator: { type: "HMA", period: 33 } }),
    c({ operator: ">", rightType: "metric", rightMetric: "close", rightIndicator: { type: "FRAMA", period: 20 } }),
    c({ operator: ">", rightType: "metric", rightMetric: "close", rightIndicator: { type: "EMA", period: 200 } }),
  ]);
  // HMA rounds down on both sides since 2026-12-15, so an odd period is carried.
  assert.deepEqual(p.groups!.map((g) => [g.timeframe, g.conditions.map(asSaved)]), [
    ["1d", ["rsi(14)[-1] < 30", "Close[-1] > hma(33)[-1]"]],
    ["1wk", ["(Close[-1] > sma(40)[-1]) and (Close[-2] <= sma(40)[-2])"]],
  ]);
  for (const part of ["P/FFO FY2 < 15, because it reads P/FFO FY2", "10th percentile, because it ranks", "because it looks for any past day", "calculate ATR differently", "the Screener computes FRAMA from closes alone, and alerts from the highs and lows", "EMA(200), because on daily bars it needs about 640"])
    assert.ok(p.note!.includes(part), `${part}\n  in: ${p.note}`);
  assert.equal(p.once, true);
  // Nothing on price at all: the ticker, and the reason.
  const none = screenerAlertPrefill("AVB", [c({ leftMetric: "P/FFO FY2", rightValue: 15 })]);
  assert.equal(none.conditions ?? none.groups, undefined);
  assert.ok(none.note);
});

test("a Trend Template row → Add Alert", () => {
  const weekly = trendAlertPrefill("AVB", "weekly", TREND_TEMPLATE_DEFAULTS);
  assert.equal(weekly.timeframe, "1wk");
  assert.equal(weekly.conditions!.length, 7);
  assert.ok(weekly.conditions!.map(asSaved).includes("Close[-1] / lowest(Low, 52)[-1] >= 1.3"));
  assert.match(weekly.note!, /ranks the stock against others/);
  const daily = trendAlertPrefill("AVB", "daily", TREND_TEMPLATE_DEFAULTS);
  assert.equal(daily.conditions!.length, 5);
  assert.match(daily.note!, /At least 30% above the 52-week low, because on daily bars it needs about 252, and alerts load 248/);
  assert.equal(trendAlertPrefill("AVB", "daily", TREND_TEMPLATE_DEFAULTS, "P/FFO FY2").conditions, undefined);
});
