// Ready-made Scanner templates (client/src/stock-alerts/viz/scanner-templates.ts):
// what each sends to the alert engine, and that loading one never shares state
// with the template itself.
//   npx tsx --test scripts/scanner-templates.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { BUILT_IN_PREFIX, BUILT_IN_SCANNER_TEMPLATES, freshGroups } from "../client/src/stock-alerts/viz/scanner-templates";
import { conditionEntryToExpression } from "../client/src/stock-alerts/app/alerts/add/_components/types";
import { SCANNER_TEMPLATE_PREFIX } from "../client/src/stock-alerts/lib/scanner-template-types";

const ROOT = path.resolve(import.meta.dirname, "..");
const byId = (id: string) => BUILT_IN_SCANNER_TEMPLATES.find((t) => t.id === id)!;
const expressions = (id: string) =>
  byId(id).timeframeGroups.map((g) => [g.timeframe, g.combinationLogic, g.conditions.map(conditionEntryToExpression)]);

test("pairs daily-below / weekly-above: the exact conditions the engine gets", () => {
  const t = byId("pairs-daily-below-50-weekly-above-50");
  assert.ok(t, "template exists");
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
