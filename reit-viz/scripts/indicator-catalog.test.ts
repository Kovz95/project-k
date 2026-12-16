// The shared indicator list (shared/indicatorCatalog.json) and the conditions
// Add Alert writes (reit-viz/docs/indicator-set-parity-plan.md §3.1, §3.3):
// - every indicator Charts can draw is listed, once;
// - every function Add Alert and the Scanner write is a listed engine function;
// - stockalert/expr/testdata/ui_conditions.json is what the builder writes today
//   (the engine's ui_conditions_test.go runs each condition).
// - the alert → Charts hand-off draws exactly the `same` entries, as their first Charts indicator (step 5).
// The engine side of the list is checked by stockalert/expr/indicator_catalog_test.go, and its `draw` (how each
// setting is read) by stockalert/expr/catalog_draw_test.go.
//   npx tsx --tsconfig tsconfig.json --test scripts/indicator-catalog.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MA_KEYS } from "@/components/ChartPane";
import { BUILTIN_INSTANCE_DEFS } from "@/lib/indicatorInstances";
import { ALL_REGISTRY_INDICATORS, getIndicatorDef } from "@/lib/indicatorRegistry";
import { MA_TYPES } from "@/lib/maEngine";
import { CATALOG, conditionCalls, lineOf, operandDrawing } from "@/stock-alerts/viz/condition-indicators";
import { chartsKeyOf } from "@/stock-alerts/viz/scan-presets";
import { UI_FIXTURE, fixtureText, uiConditions } from "./ui-conditions-fixture";

interface CatalogEntry {
  id: string;
  label: string;
  group: string;
  engine?: string[];
  charts?: string[];
  status: string;
  note?: string;
}
const catalog: { entries: CatalogEntry[] } = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8"),
);

/**
 * Charts' toggles in ActiveIndicators that draw an indicator but aren't a period
 * instance (BUILTIN_INSTANCE_DEFS), plus the Patterns panel. A new toggle goes here
 * and in the list. (`ad` and `cmf` are declared in ActiveIndicators but nothing
 * draws them.)
 */
const OTHER_BUILTINS = ["vwap", "mean", "heikinAshi", "fractalLines", "autoTrendlines", "srLevels", "fibLevels", "patterns"];

/** The engine's aliases (stockalert/expr/evaluator.go indicatorAliases). */
const ENGINE_ALIASES = new Set(["bb", "psar", "harsi", "median"]);

function chartsKeys(): string[] {
  return [
    ...MA_KEYS.map((k) => `ma:${k}`),
    ...Object.keys(BUILTIN_INSTANCE_DEFS).map((k) => `builtin:${k}`),
    ...OTHER_BUILTINS.map((k) => `builtin:${k}`),
    ...ALL_REGISTRY_INDICATORS.map((d) => `registry:${d.id}`),
  ];
}

test("every indicator Charts draws is in the list, once, and every listed key exists", () => {
  const listed = new Map<string, string>();
  for (const e of catalog.entries) {
    for (const k of e.charts ?? []) {
      assert.ok(!listed.has(k), `${k} is listed under both ${listed.get(k)} and ${e.id}`);
      listed.set(k, e.id);
    }
  }
  const keys = chartsKeys();
  const missing = keys.filter((k) => !listed.has(k));
  assert.deepEqual(missing, [], `Charts draws these, but shared/indicatorCatalog.json doesn't list them: add each with the engine's counterpart or why there is none`);
  const known = new Set(keys);
  const stale = [...listed.keys()].filter((k) => !known.has(k));
  assert.deepEqual(stale, [], "listed, but Charts has no such key");
});

test("entries have unique ids and the fields their status needs", () => {
  const ids = new Set<string>();
  for (const e of catalog.entries) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
    assert.ok(e.label && e.group, `${e.id} needs a label and a group`);
    if (e.status === "differs" || e.status === "never" || e.status === "bridge") assert.ok(e.note, `${e.id} is ${e.status}: say how or why in its note`);
    if (e.status === "bridge") assert.ok(!e.engine?.length && e.charts?.length, `${e.id} is a bridge: Charts keys only (it draws any engine expression)`);
  }
});

test("Charts' MA types are each an MA entry", () => {
  // maEngine's types feed the registry indicators' MA settings; each should have an
  // engine counterpart or be named in the list.
  const engineNames = new Set(catalog.entries.flatMap((e) => e.engine ?? []));
  const unknown = MA_TYPES.map((t) => t.toLowerCase()).filter((t) => !engineNames.has(t) && !MA_KEYS.includes(t as never));
  assert.deepEqual(unknown, []);
});

test("every function Add Alert and the Scanner write is a listed engine function", () => {
  const engineNames = new Set(catalog.entries.flatMap((e) => e.engine ?? []));
  const used = new Map<string, string>();
  for (const c of uiConditions()) {
    for (const m of c.expression.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
      const name = m[1].toLowerCase();
      if (name === "and" || name === "or" || name === "not") continue;
      if (!used.has(name)) used.set(name, c.id);
    }
  }
  const unlisted = [...used].filter(([name]) => !engineNames.has(name) && !ENGINE_ALIASES.has(name)).map(([name, id]) => `${name} (${id})`);
  assert.deepEqual(unlisted, []);
});

test("every condition the builder offers writes a comparison", () => {
  // A bare value ("atr(14)[-1]") can't be evaluated; the Scanner shows each
  // indicator's value as a column anyway (expr.ExtractIndicatorOperands).
  // Catalog shortcuts ("price_above_ma: 20 (SMA)", "macd_bullish_crossover") are expanded by the engine.
  const shortcut = (e: string) => /^[a-z_]+(:|$)/.test(e.trim());
  const bare = uiConditions().filter((c) => !shortcut(c.expression) && !/[<>]=?|[=!]=/.test(c.expression)).map((c) => c.id);
  assert.deepEqual(bare, []);
});

test("ui_conditions.json is what the builder writes today", () => {
  const onDisk = fs.readFileSync(UI_FIXTURE, "utf8").replace(/\r\n/g, "\n");
  assert.ok(
    onDisk === fixtureText(),
    "stockalert/expr/testdata/ui_conditions.json is out of date: npx tsx --tsconfig tsconfig.json scripts/ui-conditions-fixture.ts --write, then run the engine's ui_conditions_test.go",
  );
});

test("the hand-off draws every function of a `same` entry as its first Charts indicator, and nothing else", () => {
  for (const e of catalog.entries) {
    for (const fn of e.engine ?? []) {
      // At the engine's defaults, as a condition reads it.
      const call = conditionCalls(`${fn}()[-1] > 0`).find((c) => c.name === fn);
      // Transforms (crossover, highest, …) aren't indicators: a condition lists what they read instead.
      if (!call) {
        assert.notEqual(e.status, "same", `${e.id}: ${fn} isn't read as a call`);
        continue;
      }
      const drawn = call.drawn;
      if (e.status !== "same") {
        assert.equal(typeof drawn, "string", `${e.id} (${e.status}): ${fn} is drawn, but the list doesn't call it the same`);
        continue;
      }
      assert.ok(typeof drawn !== "string", `${e.id}: ${fn} isn't drawn (${drawn}): give the list's entry a draw`);
      assert.equal(chartsKeyOf(drawn), e.charts?.[0], `${e.id}: ${fn} is drawn as ${chartsKeyOf(drawn)}, not the entry's first Charts key`);
      assert.ok(lineOf(fn) !== undefined || call.line !== undefined, `${e.id}: ${fn} names none of Charts' lines`);
    }
  }
  // A `differs` entry is drawn only for the fixture that shows where it differs.
  assert.ok(typeof operandDrawing("hist_vol(21)")?.drawn !== "string");
});

test("each input choice the list names is one Charts offers, drawn from a `same` entry's own indicator", () => {
  let choices = 0;
  for (const e of CATALOG) {
    const src = e.draw?.source;
    if (!src) continue;
    const [kind, id] = (e.charts?.[0] ?? "").split(":");
    assert.equal(kind, "registry", `${e.id}: an input choice needs a registry indicator`);
    const params = getIndicatorDef(id)?.params ?? [];
    const options = params.find((p) => p.key === src.param)?.options?.map((o) => o.value) ?? [];
    assert.ok(options.length, `${e.id}: Charts' ${id} has no ${src.param} choice`);
    assert.ok(params.some((p) => p.key === src.period), `${e.id}: Charts' ${id} has no ${src.period} setting`);
    for (const f of src.from) {
      choices++;
      assert.ok(options.includes(f.value), `${e.id}: ${f.value} isn't one of Charts' ${src.param} choices`);
      if (f.charts === "Close") continue;
      const from = CATALOG.find((x) => x.status === "same" && x.charts?.[0] === f.charts);
      assert.ok(from, `${e.id}: ${f.charts} isn't the first Charts indicator of a \`same\` entry`);
      if (f.line) assert.ok(Object.values(from!.draw?.lines ?? {}).includes(f.line), `${e.id}: ${f.charts} has no line ${f.line}`);
    }
  }
  assert.ok(choices >= 7, "Indicator Response's Input: the list names its choices");
});
