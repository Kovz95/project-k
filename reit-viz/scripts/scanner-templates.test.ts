// Ready-made Scanner templates (client/src/stock-alerts/viz/scanner-templates.ts):
// what each sends to the alert engine, and that loading one never shares state
// with the template itself. Also: pair counts never print "-0".
//   npx tsx --test scripts/scanner-templates.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { BUILT_IN_PREFIX, BUILT_IN_SCANNER_TEMPLATES, freshGroups, templateAlertHref } from "../client/src/stock-alerts/viz/scanner-templates";
import { conditionEntryToExpression } from "../client/src/stock-alerts/app/alerts/add/_components/types";
import { SCANNER_TEMPLATE_PREFIX } from "../client/src/stock-alerts/lib/scanner-template-types";

const ROOT = path.resolve(import.meta.dirname, "..");
const byId = (id: string) => BUILT_IN_SCANNER_TEMPLATES.find((t) => t.id === id)!;
const expressions = (id: string) =>
  byId(id).timeframeGroups.map((g) => [g.timeframe, g.combinationLogic, g.conditions.map(conditionEntryToExpression)]);

test("pairs daily-below / weekly-above: the exact conditions the engine gets", () => {
  const t = byId("pairs-daily-below-50-weekly-above-50");
  assert.ok(t, "template exists");
  assert.equal(t.name, "Pairs: daily below 50, weekly above 50 (HARSI + RSI)");
  assert.match(t.description, /^Daily HARSI line and RSI\(14\) both below 50, while the weekly ones are both above 50\./);
  assert.equal(t.scanMode, "pairs");
  assert.equal(t.enableMixedTimeframe, true);
  assert.equal(t.interGroupLogic, "AND");
  assert.equal(t.timeframe, "1d", "the scan runs on daily bars");
  assert.equal(t.lookbackDays, 0, "latest bar only");
  assert.deepEqual(t.conditions, []);
  // The HARSI line is centred on zero (stockalert/indicator/harsi_charts.go): its "50" is 0.
  assert.deepEqual(expressions(t.id), [
    ["1d", "AND", ["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < 0", "rsi(14)[-1] < 50"]],
    ["1wk", "AND", ["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] > 0", "rsi(14)[-1] > 50"]],
  ]);
});

test("pairs daily-above / weekly-below: the opposite setup", () => {
  const t = byId("pairs-daily-above-50-weekly-below-50");
  assert.ok(t, "template exists");
  assert.equal(t.name, "Pairs: daily above 50, weekly below 50 (HARSI + RSI)");
  assert.match(t.description, /^Daily HARSI line and RSI\(14\) both above 50, while the weekly ones are both below 50\./);
  assert.equal(t.scanMode, "pairs");
  assert.equal(t.enableMixedTimeframe, true);
  assert.equal(t.interGroupLogic, "AND");
  assert.equal(t.timeframe, "1d");
  assert.equal(t.lookbackDays, 0);
  assert.deepEqual(expressions(t.id), [
    ["1d", "AND", ["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] > 0", "rsi(14)[-1] > 50"]],
    ["1wk", "AND", ["harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < 0", "rsi(14)[-1] < 50"]],
  ]);
});

test("every ready-made template is complete and named once", () => {
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const t of BUILT_IN_SCANNER_TEMPLATES) {
    assert.equal(t.kind, "template");
    assert.ok(!ids.has(t.id) && !names.has(t.name), `${t.id} is unique`);
    ids.add(t.id);
    names.add(t.name);
    assert.ok(t.description.length > 20, `${t.id} explains itself`);
    assert.ok(!t.name.startsWith(BUILT_IN_PREFIX) && !t.name.startsWith(SCANNER_TEMPLATE_PREFIX));
    for (const g of t.timeframeGroups) {
      assert.ok(["1h", "1d", "1wk", "1mo"].includes(g.timeframe), `${t.id} group timeframe ${g.timeframe}`);
      for (const c of g.conditions) assert.notEqual(conditionEntryToExpression(c), "", `${t.id}: ${c.id} serializes`);
    }
  }
});

test("loading gives fresh ids and copies, so editing never changes the template", () => {
  const t = byId("pairs-daily-below-50-weekly-above-50");
  const before = JSON.stringify(t.timeframeGroups);
  let n = 0;
  const loaded = freshGroups(t.timeframeGroups, () => `new-${++n}`);
  assert.equal(n, 6, "two groups and four conditions get new ids");
  assert.deepEqual(loaded.map((g) => g.conditions.map(conditionEntryToExpression)), t.timeframeGroups.map((g) => g.conditions.map(conditionEntryToExpression)));
  loaded[0].conditions[0].params.harsiChartsLevel = 25;
  loaded[1].conditions.pop();
  assert.equal(JSON.stringify(t.timeframeGroups), before);
});

test("the Scanner lists them above the saved templates and switches to pairs on load", () => {
  const src = fs.readFileSync(path.join(ROOT, "client/src/stock-alerts/app/scanner/page.tsx"), "utf8");
  assert.ok(src.indexOf("BUILT_IN_SCANNER_TEMPLATES.map") < src.indexOf("templates.map((t) => (\n                      <SelectItem key={t.name}"), "ready-made first");
  assert.match(src, /builtIn\?\.scanMode === "pairs"\) setPairMode\(true\)/);
  assert.match(src, /disabled=\{!selectedTemplate \|\| !!builtIn\}/, "no delete for a ready-made one");
});

test("Create alert: Add Alert gets each template's groups as a ratio alert, pair left to pick", () => {
  for (const t of BUILT_IN_SCANNER_TEMPLATES) {
    const href = templateAlertHref(t);
    assert.ok(href.startsWith("/alerts/add?"), href);
    const q = new URLSearchParams(href.slice(href.indexOf("?") + 1));
    assert.equal(q.get("ratio"), "1");
    assert.equal(q.get("ticker"), null, "no pair: picked on Add Alert");
    assert.equal(q.get("ticker2"), null);
    assert.equal(q.get("timeframe"), "1d");
    assert.equal(q.get("once"), "1", "alert once per setup");
    assert.equal(q.get("from"), `Scanner template: ${t.name}`);
    assert.equal(q.get("conditions"), null, "groups only");
    const groups = JSON.parse(q.get("groups")!);
    assert.deepEqual(
      groups.map((g: { timeframe: string; conditions: object[] }) => [g.timeframe, g.conditions.map((c) => conditionEntryToExpression({ id: "x", ...c } as never))]),
      expressions(t.id).map(([tf, , exprs]) => [tf, exprs]),
      `${t.id}: the same conditions as the scan`,
    );
    assert.ok(groups.every((g: { conditions: object[] }) => g.conditions.every((c) => !("id" in c))), "ids dropped");
  }
  const prefill = fs.readFileSync(path.join(ROOT, "client/src/stock-alerts/app/alerts/add/_components/AddAlertPrefill.tsx"), "utf8");
  assert.match(prefill, /const ratioOnly = !ticker && params\.get\("ratio"\) === "1";/);
  assert.match(prefill, /if \(ratioOnly\) \{\s*store\.set\(addAlertIsRatioAtom, true\);/);
  const page = fs.readFileSync(path.join(ROOT, "client/src/stock-alerts/app/scanner/page.tsx"), "utf8");
  assert.match(page, /builtIn\?\.scanMode === "pairs" && \([\s\S]{0,200}navigateToSection\(templateAlertHref\(builtIn\)\)/);
});

// n × (n − 1) / 2 is −0 for no names, and (−0).toLocaleString() prints "-0" ("0 tickers → -0 ratio pairs").
const RAW_PAIR_COUNT = /\(\s*(\w+(?:\.length)?)\s*\*\s*\(\s*\1\s*-\s*1\s*\)\s*\)\s*\/\s*2|(\w+)\s*\*\s*\(\s*\2\s*-\s*1\s*\)\s*\/\s*2/;
test("pair counts never show -0", async () => {
  const { pairCountOf } = await import("../client/src/lib/boundedRun");
  assert.ok(Object.is(pairCountOf(0), 0) && Object.is(pairCountOf(1), 0));
  assert.equal(pairCountOf(0).toLocaleString(), "0");
  assert.equal(pairCountOf(5), 10);
  for (const f of [
    "client/src/stock-alerts/app/scanner/page.tsx",
    "client/src/components/screener/PairsCointegrationScreener.tsx",
    "client/src/components/DislocRankPanel.tsx",
    "client/src/components/pairRank/PairRatiosTab.tsx",
    // Daily Ranks' editor (components/dailyRanks/SetupEditor.tsx) reads its counts from here, where they moved as they stood.
    "client/src/lib/dailySetupChecks.ts",
  ]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.match(src, /pairCountOf\(/, `${f} counts pairs with pairCountOf`);
    assert.doesNotMatch(src, RAW_PAIR_COUNT, `${f} has no raw n × (n − 1) / 2`);
  }
  const editor = fs.readFileSync(path.join(ROOT, "client/src/components/dailyRanks/SetupEditor.tsx"), "utf8");
  assert.match(editor, /dailyGroupFit\(/, "the editor's counts are dailySetupChecks'");
  assert.doesNotMatch(editor, RAW_PAIR_COUNT, "the editor has no raw n × (n − 1) / 2");
});
