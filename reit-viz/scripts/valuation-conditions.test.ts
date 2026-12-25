// Add Alert's and the Scanner's Valuation category (docs/valuation-alerts-and-lists-plan.md, V3): which series a symbol
// offers (the server action's pure part: alert symbol → workbook ticker → keys), and the expression each form writes.
// V4: a ratio's offer (the series both legs hold), and what Open in Charts says of a ratio's valuation.
// The engine runs every form on bars with valuation inputs in stockalert/expr/ui_conditions_test.go.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/valuation-conditions.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  answerFor,
  buildValuationIndex,
  holdsValue,
  keysOfSeries,
  notWorkbookReason,
  unionKeys,
} from "../server/stockAlerts/vizActions/valuation-keys";
import { VIZ_ACTION_MODULES } from "../server/stockAlerts/vizActions";
import { conditionEntryToExpression, conditionEntryLabel, generateAlertNameFromConditions, type ConditionEntry, type ConditionParams } from "@/stock-alerts/app/alerts/add/_components/types";
import { resolveParamsForAdd } from "@/stock-alerts/app/alerts/add/_components/addDefaults";
import { ALL_CONDITIONS } from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";
import {
  DEFAULT_VALUATION_KEY,
  VALUATION_HOURLY,
  VALUATION_NOWHERE,
  VALUATION_RATIO,
  offerOnTimeframe,
  pairValuationOffer,
  pickValuationKey,
  ratioValuationNotDrawn,
  valuationAddParams,
  valuationLookback,
  type ValuationOffer,
} from "@/stock-alerts/viz/valuation/valuation-forms";

const ROOT = path.resolve(import.meta.dirname, "..");

// ── which series a symbol offers ──

test("a stored series is offered when an alert can read it and it holds a value; one key per series, named as viz names it", () => {
  assert.equal(holdsValue(["~10", 14.2, null]), true);
  assert.equal(holdsValue(["~250"]), false);
  assert.equal(holdsValue([null, Number.NaN]), false);
  assert.equal(holdsValue("14"), false);
  const keys = keysOfSeries({
    "P/FFO (FY1)": ["~3", 15.1],
    "P/FFO FY1": [16], // the other mode's spelling: the same key, and the first (sorted) names it
    "Dividend Yield (FY1)": [5.2],
    "P/FFO (FY2)": ["~400"], // no value: not offered
    "EV/EBITDA (FY1)": [12], // EV: never sent (no share count)
    Price: [100],
  });
  assert.deepEqual(keys, [
    { key: "dividend_yield_fy1", label: "Dividend Yield (FY1)", kind: "over_close" },
    { key: "p_ffo_fy1", label: "P/FFO (FY1)", kind: "per_close" },
  ]);
});

test("alert symbol → workbook ticker → keys: the copy of the store's symbol, the first ticker (sorted) of a shared listing", () => {
  const files = [
    { ticker: "O", series: { "P/FFO (FY1)": [15], "Dividend Yield (FY1)": [5.5] } },
    { ticker: "BBOX-GB", series: { "P/NAV": [0.9] } },
    { ticker: "BBOX", series: { "P/FFO (FY1)": [20] } }, // the same listing: sorted first, so it is the one answered for
    { ticker: "NOSTORE", series: { "P/FFO (FY1)": [10] } }, // the copy doesn't hold it
    { ticker: "EMPTY", series: { "EV/EBITDA (FY1)": [9] } }, // nothing an alert reads
  ];
  const symbols: Record<string, string | null> = { O: "O", "BBOX-GB": "BBOX.L", BBOX: "BBOX.L", NOSTORE: null, EMPTY: "EMPTY" };
  const index = buildValuationIndex(files, (t) => symbols[t] ?? null);
  assert.equal(index.names, 4, "names with a series an alert reads, held or not");
  assert.deepEqual([...index.bySymbol.keys()].sort(), ["BBOX.L", "O"]);
  const o = answerFor(index, " o ", () => true);
  assert.deepEqual(o, { symbol: "O", ticker: "O", keys: [{ key: "dividend_yield_fy1", label: "Dividend Yield (FY1)", kind: "over_close" }, { key: "p_ffo_fy1", label: "P/FFO (FY1)", kind: "per_close" }] });
  assert.equal(answerFor(index, "bbox.l").ticker, "BBOX");
  const none = answerFor(index, "AAPL");
  assert.deepEqual(none, { symbol: "AAPL", ticker: null, keys: [], reason: notWorkbookReason(4) });
  assert.equal(none.reason, "valuations are the workbook's 4 names");
  // Not sent yet: the keys are offered, and the note says an alert reads no data until they arrive.
  const unsent = answerFor(index, "O", () => false);
  assert.equal(unsent.keys.length, 2);
  assert.match(unsent.reason ?? "", /reads no data/);
  // The Scanner's list: every key, with how many names hold it.
  assert.deepEqual(unionKeys(index).map((k) => [k.key, k.names]), [["p_ffo_fy1", 2], ["dividend_yield_fy1", 1]]);
});

test("the action module is listed for the bridge, its helpers aren't, and the checker may call it", () => {
  const mod = (VIZ_ACTION_MODULES as Record<string, Record<string, unknown>>)["valuation-actions"];
  assert.ok(mod, "valuation-actions is listed in vizActions/index.ts");
  assert.deepEqual(Object.keys(mod).filter((k) => typeof mod[k] === "function").sort(), ["getValuationKeys", "getWorkbookValuations"]);
  assert.ok(!Object.keys(VIZ_ACTION_MODULES).includes("valuation-keys"));
  const checker = fs.readFileSync(path.join(ROOT, "scripts/verify-stock-alerts.mjs"), "utf8");
  for (const fn of ["getValuationKeys", "getWorkbookValuations"]) assert.ok(checker.includes(`"valuation-actions.${fn}"`), `the checker reads ${fn}`);
});

// ── the expression each form writes ──

const V = "valuation(key='p_ffo_fy1')";
const write = (type: string, params: ConditionParams = {}): string =>
  conditionEntryToExpression({ id: "t", category: "valuation", type, params: resolveParamsForAdd("valuation", type, params) } as ConditionEntry);

test("each form is a comparison, as Add Alert saves it at the builder's defaults", () => {
  assert.equal(write("val_above", { valValue: 15 }), `${V}[-1] > 15`);
  assert.equal(write("val_below", { valValue: 12.5 }), `${V}[-1] < 12.5`);
  assert.equal(write("val_cross_above", { valValue: 15 }), `(${V}[-1] > 15) and (${V}[-2] <= 15)`);
  assert.equal(write("val_cross_below", { valValue: 15 }), `(${V}[-1] < 15) and (${V}[-2] >= 15)`);
  assert.equal(write("val_above_avg"), `${V}[-1] > sma(period=200, input=${V})[-1]`);
  assert.equal(write("val_below_avg", { valAvgBars: 50 }), `${V}[-1] < sma(period=50, input=${V})[-1]`);
  assert.equal(write("val_z_above"), `zscore(input=${V}, lookback=756)[-1] > 2`);
  assert.equal(write("val_z_below"), `zscore(input=${V}, lookback=756)[-1] < -2`);
  assert.equal(write("val_pctile_above"), `percent_rank(input=${V}, timeperiod=756)[-1] > 80`);
  assert.equal(write("val_pctile_below", { valYears: 5 }), `percent_rank(input=${V}, timeperiod=1260)[-1] < 20`);
  assert.equal(write("val_change_above"), `roc(input=${V}, timeperiod=20)[-1] > 10`);
  assert.equal(write("val_change_below", { valKey: "dividend_yield_fy1", valChangeBars: 60, valChangePct: -15 }), `roc(input=valuation(key='dividend_yield_fy1'), timeperiod=60)[-1] < -15`);
  // Every form the builder offers writes something, and never a bare value.
  const types = ALL_CONDITIONS.filter((c) => c.category === "valuation").map((c) => c.type);
  assert.equal(types.length, 12);
  for (const t of types) {
    const e = write(t, { valValue: 15 });
    assert.match(e, /\]\s(<|>|<=|>=)\s(-?\d|sma\()/, `${t}: ${e}`);
  }
  // No value typed, or a key the engine can't spell: nothing.
  assert.equal(write("val_above"), "");
  assert.equal(write("val_above", { valValue: 15, valKey: "p/ffo" }), "");
});

test("the row and the alert's name say what it reads", () => {
  const entry = { id: "t", category: "valuation", type: "val_z_below", params: resolveParamsForAdd("valuation", "val_z_below", { valLabel: "P/FFO (FY1)" }) } as ConditionEntry;
  assert.equal(conditionEntryLabel(entry), `zscore(input=${V}, lookback=756)[-1] < -2`);
  assert.equal(generateAlertNameFromConditions([entry], "AND"), "P/FFO (FY1)");
});

// ── what the builder saves ──

const offer = (keys: string[], timeframe = "1d", note?: string): ValuationOffer => ({ keys: keys.map((k) => ({ key: k, label: k.toUpperCase(), kind: "per_close" })), timeframe, ...(note ? { note } : {}) });

test("the builder saves the key it shows, its name, and the own history in the timeframe's bars", () => {
  assert.equal(pickValuationKey(offer(["p_nav", DEFAULT_VALUATION_KEY]).keys, undefined)?.key, DEFAULT_VALUATION_KEY);
  assert.equal(pickValuationKey(offer(["p_nav", "p_affo_fy1"]).keys, undefined)?.key, "p_nav");
  assert.equal(pickValuationKey(offer(["p_nav", "p_affo_fy1"]).keys, "p_affo_fy1")?.key, "p_affo_fy1");
  assert.equal(pickValuationKey(offer(["p_nav"]).keys, "p_ffo_fy1")?.key, "p_nav", "a key the name doesn't have isn't kept");
  assert.deepEqual([1, 3, 5].map((y) => valuationLookback(y, "1d")), [252, 756, 1260]);
  assert.deepEqual([1, 3, 5].map((y) => valuationLookback(y, "1wk")), [52, 156, 260]);
  assert.deepEqual([1, 3, 5].map((y) => valuationLookback(y, "1mo")), [12, 36, 60]);
  const weekly = valuationAddParams("val_z_above", { valYears: 3 }, offer(["p_nav"], "1wk"));
  assert.ok("params" in weekly);
  assert.equal(conditionEntryToExpression({ id: "t", category: "valuation", type: "val_z_above", params: resolveParamsForAdd("valuation", "val_z_above", weekly.params) } as ConditionEntry), "zscore(input=valuation(key='p_nav'), lookback=156)[-1] > 2");
  assert.equal(weekly.params.valLabel, "P_NAV");
});

test("nothing is added without a series, a value to compare with, or on hourly bars, and the builder says why", () => {
  assert.deepEqual(valuationAddParams("val_above", { valValue: 15 }, null), { why: VALUATION_NOWHERE });
  assert.deepEqual(valuationAddParams("val_above", { valValue: 15 }, offer([], "1d", "valuations are the workbook's 72 names")), { why: "valuations are the workbook's 72 names" });
  assert.deepEqual(valuationAddParams("val_above", {}, offer(["p_ffo_fy1"])), { why: "type the value to compare with" });
  assert.ok("params" in valuationAddParams("val_above", { valValue: 0 }, offer(["p_ffo_fy1"])), "0 is a value");
  const hourly = offerOnTimeframe(offer(["p_ffo_fy1"]), "1h");
  assert.deepEqual(hourly.keys, []);
  assert.deepEqual(valuationAddParams("val_above_avg", {}, hourly), { why: VALUATION_HOURLY });
  assert.equal(offerOnTimeframe(offer(["p_ffo_fy1"], "1h"), "1d").keys.length, 1, "a daily group of an hourly alert has them");
});

// ── V4: ratios ──────────────────────────────────────────────────────────────────────────────────────────────────
const legKeys = (ticker: string | null, keys: string[], reason?: string) => ({ ticker, keys: keys.map((k) => ({ key: k, label: k.toUpperCase(), kind: "per_close" })), ...(reason ? { reason } : {}) });

test("a ratio offers the series both legs' workbook names hold, in the first leg's order, and says what a ratio reads", () => {
  const o = pairValuationOffer(legKeys("O", ["p_ffo_fy1", "p_nav", "div_yield"]), legKeys("NNN", ["div_yield", "p_ffo_fy1"]), "1d");
  assert.deepEqual(o.keys.map((k) => k.key), ["p_ffo_fy1", "div_yield"]);
  assert.equal(o.note, VALUATION_RATIO);
  assert.match(VALUATION_RATIO, /first leg's ÷ the second's/);
  // A leg's own note (its figures not at the alert app yet) is passed on, naming the leg.
  const n = pairValuationOffer(legKeys("O", ["p_ffo_fy1"]), legKeys("NNN", ["p_ffo_fy1"], "not sent yet"), "1d");
  assert.equal(n.keys.length, 1);
  assert.equal(n.note, `${VALUATION_RATIO}; second leg: not sent yet`);
  // The builder saves from it as from a name's offer.
  assert.ok("params" in valuationAddParams("val_above", { valValue: 1.2 }, o));
});

test("a ratio whose leg isn't a workbook name, or whose legs share no series, offers none and says which leg", () => {
  const out = pairValuationOffer(legKeys("O", ["p_ffo_fy1"]), legKeys(null, [], "valuations are the workbook's 72 names"), "1d");
  assert.deepEqual(out.keys, []);
  assert.equal(out.note, `${VALUATION_RATIO}; the second leg isn't a workbook name (valuations are the workbook's 72 names)`);
  const both = pairValuationOffer(legKeys(null, []), legKeys(null, []), "1d");
  assert.match(both.note ?? "", /the first leg isn't a workbook name.*; the second leg isn't a workbook name/);
  const none = pairValuationOffer(legKeys("O", ["p_nav"]), legKeys("NNN", ["p_ffo_fy1"]), "1d");
  assert.deepEqual(none.keys, []);
  assert.match(none.note ?? "", /no series in common/);
  assert.deepEqual(valuationAddParams("val_above", { valValue: 1 }, none), { why: none.note });
  // Hourly stays refused on a ratio too.
  const hourly = pairValuationOffer(legKeys("O", ["p_ffo_fy1"]), legKeys("NNN", ["p_ffo_fy1"]), "1h");
  assert.deepEqual(hourly.keys, []);
  assert.deepEqual(valuationAddParams("val_above", { valValue: 1 }, hourly), { why: VALUATION_HOURLY });
});

test("Open in Charts names a ratio's valuation as not drawn (Charts' pair view draws the price ratio only)", () => {
  const s = ratioValuationNotDrawn(["p_ffo_fy1", "p_nav"]);
  assert.match(s, /p_ffo_fy1, p_nav/);
  assert.match(s, /first leg's ÷ the second's/);
  const src = fs.readFileSync(path.join(process.cwd(), "client/src/stock-alerts/viz/chart-link.tsx"), "utf8");
  assert.match(src, /if \(b && valuations\?\.length\) notDrawn\.push\(ratioValuationNotDrawn\(valuations\)\)/);
});
