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
  start?: string;
  startOf?: Record<string, string>;
  looksAhead?: string;
  instead?: string[];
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
    if (e.status === "differs" || e.status === "never" || e.status === "bridge" || e.status === "data") assert.ok(e.note, `${e.id} is ${e.status}: say how or why in its note`);
    if (e.status === "bridge") assert.ok(!e.engine?.length && e.charts?.length, `${e.id} is a bridge: Charts keys only (it draws any engine expression)`);
    // A workbook series viz sends the alert database (valuation, valuation-alerts-and-lists-plan.md step V1): the
    // engine computes it on its own bars, and Charts draws the metric itself, so it has no Charts key.
    if (e.status === "data") assert.ok(e.engine?.length && !e.charts?.length, `${e.id} is data: engine names only (Charts draws the metric itself)`);
    assert.ok(["same", "differs", "unchecked", "engine-only", "charts-only", "never", "building-block", "bridge", "data"].includes(e.status), `${e.id}: unknown status ${e.status}`);
  }
});

// A tool that stays `never` because it reads later bars says what reads them, and names the honest readings to use
// instead: `same` entries, which an alert reads as Charts draws them (indicator-gaps-plan.md step 7).
test("every `never` entry names what in it looks ahead and the honest readings to use instead", () => {
  const byId = new Map(catalog.entries.map((e) => [e.id, e]));
  const never = catalog.entries.filter((e) => e.status === "never");
  assert.ok(never.length > 0);
  for (const e of never) {
    assert.ok((e.looksAhead ?? "").trim().length >= 40, `${e.id} is never: say what in it reads later bars (looksAhead)`);
    assert.ok(e.instead?.length, `${e.id} is never: name the honest readings to use instead (instead: entry ids)`);
    for (const id of e.instead!) {
      const x = byId.get(id);
      assert.ok(x, `${e.id}: instead names ${id}, which isn't in the list`);
      assert.equal(x!.status, "same", `${e.id}: instead names ${id}, which is ${x!.status}: name an entry alerts read as Charts draws it`);
      assert.ok(x!.engine?.length, `${e.id}: instead names ${id}, which has no engine functions`);
    }
  }
  for (const e of catalog.entries.filter((x) => x.status !== "never")) {
    assert.ok(e.looksAhead === undefined && e.instead === undefined, `${e.id} is ${e.status}: only a never entry says what looks ahead`);
  }
});

// One set of numbers (docs/one-price-source-plan.md §3.3): every engine function says how its start counts, so the
// engine loads enough bars to give the number Charts draws from the first bar. The classes are the engine's rules
// (stockalert/indicator/start.go), held to the list and to Charts' numbers by stockalert/expr/start_test.go.
test("every entry with engine functions says how their start counts, and only those", () => {
  const classes = new Set(["window", "converge", "whole"]);
  for (const e of catalog.entries) {
    if (!e.engine?.length) {
      assert.ok(e.start === undefined && e.startOf === undefined, `${e.id} has no engine function, so no start`);
      continue;
    }
    assert.ok(classes.has(e.start ?? ""), `${e.id}: start must be window, converge or whole, not ${e.start}`);
    for (const [fn, c] of Object.entries(e.startOf ?? {})) {
      assert.ok(e.engine.includes(fn), `${e.id}: startOf names ${fn}, not one of its engine functions`);
      assert.ok(classes.has(c) && c !== e.start, `${e.id}: startOf ${fn} must be another class than the entry's`);
    }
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
  // operandDrawing draws an entry whatever its status, for the fixture that shows where a `differs` one differs. None is
  // left since the indicator-gaps plan's step 1 (2026-12-16); Historical Volatility, the last example, draws as `same`.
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

test("a Charts indicator listed beside another draws that entry's numbers (step 8, batch 4)", async () => {
  // Charts' indicators are the engine's (lib/engine/charts): it starts first, as in every thread that draws them.
  await (await import("../server/engine")).engineOnNode();
  const { computeLines } = await import("@/lib/indicatorCompute");
  const { MACD_SR_DEFAULTS } = await import("@/lib/macdSrLevels");
  const { macdCrosses, computeMacdSr, computeRollingMeanBands, computeBollingerBands } = await import("@/lib/engine/charts");
  let px = 100;
  const bars = Array.from({ length: 500 }, (_, i) => {
    const o = px;
    px *= 1 + Math.sin(i * 0.37) * 0.02 + Math.cos(i * 0.11) * 0.01;
    const time = new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10);
    return { time, open: o, high: Math.max(o, px) * 1.01, low: Math.min(o, px) * 0.99, close: px };
  });
  const closes = bars.map((b) => b.close);
  const byTime = (pts: { time: unknown; value: number }[]) => new Map(pts.map((p) => [String(p.time), p.value]));
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

  // Percent Rank + Percentiles' rank line is Percent Rank's (percent_rank's, proven by its parity cases).
  for (const window of [63, 252]) {
    const rank = computeLines("prpctl", bars, { window }).rank, own = computeLines("pctrank", bars, { window }).l0;
    assert.ok(rank.length > 100);
    assert.deepEqual(rank.map((p) => [p.time, p.value]), own.map((p) => [p.time, p.value]), `prpctl ${window}`);
  }

  // The MACD S/R oscillator's MACD and signal are MACD S/R's (macd_sr_line and macd_sr_signal, proven by theirs), and its
  // drawn signal is that signal.
  for (const cfg of [{ fast: 12, slow: 26, signal: 9 }, { fast: 8, slow: 21, signal: 5 }]) {
    const osc = macdCrosses(closes, { ...MACD_SR_DEFAULTS, ...cfg });
    const sr = computeMacdSr({ highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes }, cfg);
    assert.deepEqual(osc.macd, sr.macd, `macd ${JSON.stringify(cfg)}`);
    assert.deepEqual(osc.signal, sr.signal, `signal ${JSON.stringify(cfg)}`);
  }
  const drawn = computeLines("macdsrosc", bars).l0;
  const sr = computeMacdSr({ highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes }, { fast: 12, slow: 26, signal: 9 });
  assert.ok(drawn.length > 400);
  for (const p of drawn) assert.ok(close(p.value, sr.signal[bars.findIndex((b) => b.time === p.time)]), `macdsrosc ${p.time}`);

  // The rolling Mean ± Std Bands are Charts' Bollinger (bbands', proven by its parity cases) at 1σ and 2σ.
  const pts = bars.map((b) => ({ time: b.time, value: b.close }));
  for (const period of [20, 50]) {
    const mean = computeRollingMeanBands(pts, period);
    for (const mult of [1, 2]) {
      const bb = computeBollingerBands(pts, period, mult);
      for (const [side, band] of [["upper", mult], ["lower", -mult]] as const) {
        const want = byTime(bb[side]);
        const got = mean.bands.find((b) => b.mult === band)!.data;
        assert.ok(got.length > 400);
        for (const p of got) assert.ok(close(p.value, want.get(String(p.time))!), `mean ${period} ${band}σ ${p.time}: ${p.value} vs ${want.get(String(p.time))}`);
      }
    }
    const basis = byTime(computeBollingerBands(pts, period, 2).basis);
    for (const p of mean.mean) assert.ok(close(p.value, basis.get(String(p.time))!), `mean ${period} ${p.time}`);
  }
});

// Charts' Fractal Trendlines is auto_trendline_* (indicator-gaps-plan.md step 4; its lines and crosses by its own parity
// cases). Its weekly and monthly pivots are read on the one period rule's bars, the store's weeks and months (highest
// high, lowest low above 0), each dated to its last daily bar.
test("Fractal Trendlines' weeks and months are the one period rule's (gaps plan step 4)", async () => {
  const { resampleWeekly, resampleMonthly } = await import("@/lib/fractalTrendlines");
  const { periodBars } = await import("@shared/periodBars");
  const days: { time: string; high: number; low: number }[] = [];
  for (let d = Date.UTC(2024, 0, 1), i = 0; days.length < 400; d += 864e5, i++) {
    const wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const mid = 50 + 10 * Math.sin(i * 0.21);
    days.push({ time: new Date(d).toISOString().slice(0, 10), high: mid + 1 + (i % 3), low: mid - 1 - (i % 5) });
  }
  days[37].low = 0; // FMP's 0 for a value it lacks: the period rule's low is the lowest above 0
  for (const [freq, own] of [["weekly", resampleWeekly], ["monthly", resampleMonthly]] as const) {
    const rule = periodBars({ dates: days.map((b) => b.time), highs: days.map((b) => b.high), lows: days.map((b) => b.low), closes: days.map((b) => b.high) }, freq)
      .map((p) => ({ time: p.last, high: p.high, low: p.low }));
    const got = own(days);
    assert.ok(got.length >= rule.length - 1 && got.length > 10, freq);
    assert.deepEqual(got, rule.slice(0, got.length), `${freq}: the period rule's bars`);
    assert.ok(got.every((b) => b.low > 0), `${freq}: a 0 low is no low`);
  }
  // (The forming period is left out by splitForming, which forming-bars holds this file to.)
});

test("Fractal Trendlines' line on each bar is the one it draws on a chart ending there (gaps plan step 4)", async () => {
  // Charts' Fractal Trendlines is the engine's walk (lib/engine/charts, one-indicator-library step 8 part 2 batch C).
  await (await import("../server/engine")).engineOnNode();
  const { computeFractalTrendlines, fractalLineSeries } = await import("@/lib/engine/charts");
  let px = 40;
  // Whole cents, so highs and lows can still tie now and then.
  const cents = (x: number) => Math.round(x * 100) / 100;
  const bars = Array.from({ length: 400 }, (_, i) => {
    const o = px;
    px = cents(px * (1 + Math.sin(i * 0.37) * 0.03 + Math.cos(i * 1.7) * 0.02));
    const time = new Date(Date.UTC(2021, 0, 4) + i * 864e5).toISOString().slice(0, 10);
    return { time, high: cents(Math.max(o, px) * (1.002 + 0.004 * Math.abs(Math.sin(i * 2.3)))), low: cents(Math.min(o, px) * (0.998 - 0.004 * Math.abs(Math.cos(i * 1.9)))) };
  });
  for (const n of [3, 10]) {
    for (const side of ["resistance", "support"] as const) {
      const fast = fractalLineSeries(bars, n, side);
      let drawn = 0;
      for (let t = 0; t < bars.length; t++) {
        const l = computeFractalTrendlines(bars.slice(0, t + 1), n)[side];
        assert.equal(fast[t], l ? l.points[l.points.length - 1].value : null, `n ${n} ${side} bar ${t}`);
        if (l) drawn++;
      }
      assert.ok(drawn > 300, `n ${n} ${side}: drawn on ${drawn} bars`);
    }
  }
});

// Step 9 (F1): Charts' indicator panel and Add Alert's "Indicator type" (shared by the Scanner and the Indicator
// Library) take each indicator's name and group from the list (lib/indicatorNames.ts); their layouts stay.
const pickerList = catalog as unknown as {
  groups: string[];
  conditionsOnly: Record<string, { label: string; group: string }>;
  entries: (CatalogEntry & { conditions?: string[]; names?: Record<string, string> })[];
};

test("Fibonacci's swing skips a missing high or low wherever it sits in the window, as the engine's fib_* do (gaps plan step 4)", async () => {
  // Charts' Fibonacci Levels are the engine's fib_levels (lib/engine/charts, one-indicator-library step 8 part 2).
  await (await import("../server/engine")).engineOnNode();
  const { chartsEngine, computeFibSwing, fibLevels } = await import("@/lib/engine/charts");
  chartsEngine(true);
  try {
    const highs = [10, 14, 12, 11, 13], lows = [9, 8, 10, 9.5, 12], dates = highs.map((_, i) => `2026-01-0${i + 1}`);
    const whole = computeFibSwing(highs, lows, dates, 5)!;
    assert.deepEqual([whole.swingHigh, whole.swingLow, whole.direction, whole.highDate], [14, 8, "up", "2026-01-02"]);
    // A missing value first in the window once blanked the swing; inside it, it was always skipped.
    const first = computeFibSwing([NaN, ...highs.slice(1)], [NaN, ...lows.slice(1)], dates, 5);
    assert.deepEqual(first && [first.swingHigh, first.swingLow, first.direction], [14, 8, "up"]);
    const inside = computeFibSwing([10, NaN, 12, 11, 13], [9, NaN, 10, 9.5, 12], dates, 5);
    assert.deepEqual(inside && [inside.swingHigh, inside.swingLow, inside.highIdx, inside.lowIdx], [13, 9, 4, 0]);
    assert.equal(computeFibSwing([NaN, NaN], [NaN, NaN], dates.slice(0, 2), 5), null);
    // The levels Charts draws and the nearest one (the engine's fib_nearest): an up swing's 61.8% retracement is
    // 14 - 6 × 0.618; a close of 10.3 sits nearest it.
    const read = fibLevels({ highs, lows, closes: [10, 12, 11, 10.5, 10.3], dates }, 5)!;
    assert.deepEqual(read.levels.map((l) => l.ratio), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618]);
    assert.equal(read.levels[4].price, 14 - 6 * 0.618);
    assert.equal(read.levels[read.nearest].ratio, 0.618);
  } finally {
    chartsEngine(false);
  }
});

test("Bases' reading on each bar is what Charts' walk on the bars up to it knows, as the engine's base_* read it (gaps plan step 5)", async () => {
  // Charts' Bases are the engine's bases (lib/engine/charts, one-indicator-library step 8 part 2); the alerts' base_*
  // read the same walk bar by bar.
  await (await import("../server/engine")).engineOnNode();
  const { chartsEngine, computeBases } = await import("@/lib/engine/charts");
  const { engineSeries } = await import("@/lib/engine/index");
  chartsEngine(true);
  // Legs and sideways boxes, now and then a bar poking out of a box and back: bases form, break both ways and fail.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0), (seed >>> 8) / (1 << 24));
  const closes: number[] = [];
  let px = 50;
  while (closes.length < 900) {
    const drift = rnd() < 0.5 ? -0.006 : 0.006;
    for (let j = 0, leg = 30 + Math.floor(rnd() * 50); j < leg; j++) closes.push(Math.round((px *= 1 + drift + (rnd() - 0.5) * 0.02) * 100) / 100);
    const lvl = px;
    for (let j = 0, box = 60 + Math.floor(rnd() * 140); j < box; j++) {
      px = lvl * (1 + (rnd() < 0.02 ? Math.sign(rnd() - 0.5) * 0.09 : (rnd() - 0.5) * 0.08));
      closes.push(Math.round(px * 100) / 100);
    }
  }
  // Late zeros: past 2% of the closes so far, a series around zero has no bases.
  for (let i = 700; i < 730; i++) closes[i] = 0;
  const cfg = { minBars: 40 };
  try {
    const line = (fn: string) => engineSeries(`${fn}(min_bars=40)`, closes);
    const [isOpen, bars, topPct, bottomPct, brk] = ["base_open", "base_bars", "base_top_pct", "base_bottom_pct", "base_break"].map(line);
    const kinds = new Set(computeBases(closes.slice(0, 700), cfg).events.map((e) => e.kind));
    assert.deepEqual([...kinds].sort(), ["confirmed", "down", "failed", "up"], "the series shows every kind of event");
    let open = 0, none = 0;
    for (let t = 39; t < closes.length; t += 3) {
      const { bases, events } = computeBases(closes.slice(0, t + 1), cfg);
      if (Number.isNaN(isOpen[t])) {
        assert.equal(bases.length + events.length, 0, `bar ${t}: no reading, and Charts draws nothing on the bars up to it`);
        none++;
        continue;
      }
      const last = bases.at(-1);
      const ev = events.at(-1);
      assert.equal(brk[t], ev?.idx === t && ev.kind === "up" ? 1 : ev?.idx === t && ev.kind === "down" ? -1 : 0, `bar ${t}: break`);
      if (last?.status !== "open") { assert.equal(isOpen[t], 0, `bar ${t}: no base open`); continue; }
      open++;
      const c = closes[t], pct = (x: number) => (c > 0 ? (x / c) * 100 : NaN); // a bar without a close has no distance
      assert.deepStrictEqual([isOpen[t], bars[t], topPct[t], bottomPct[t]],
        [1, t - last.startIdx + 1, pct(last.top - c), pct(c - last.bottom)], `bar ${t}: the open base`);
    }
    assert.ok(open > 30 && none > 30, `${open} bars in a base, ${none} without a reading`);
  } finally {
    chartsEngine(false);
  }
});

test("every group is one of the list's, and every picker item takes its name and group from the list (step 9)", async () => {
  const { ALL_CONDITIONS, CATEGORY_OPTIONS, GROUPED_CATEGORY_OPTIONS } = await import("@/stock-alerts/app/alerts/add/_components/conditionCatalog");
  const { INDICATOR_LIBRARY } = await import("@/stock-alerts/lib/indicator-library");
  const { chartsPickerName, conditionPickerName } = await import("@/lib/indicatorNames");
  const groups = pickerList.groups;
  assert.equal(new Set(groups).size, groups.length, "a group is listed twice");
  for (const e of pickerList.entries) assert.ok(groups.includes(e.group), `${e.id}: group "${e.group}" isn't in groups`);
  for (const [c, v] of Object.entries(pickerList.conditionsOnly)) assert.ok(groups.includes(v.group), `${c}: group "${v.group}" isn't in groups`);

  // Each Add Alert category is placed once: beside its indicator, or in conditionsOnly.
  const categories = new Set(ALL_CONDITIONS.map((c) => c.category as string));
  const placed = new Map<string, string>();
  const place = (c: string, where: string) => {
    assert.ok(!placed.has(c), `${c} is placed under both ${placed.get(c)} and ${where}`);
    placed.set(c, where);
  };
  for (const e of pickerList.entries) for (const c of e.conditions ?? []) place(c, e.id);
  for (const c of Object.keys(pickerList.conditionsOnly)) place(c, "conditionsOnly");
  assert.deepEqual([...categories].filter((c) => !placed.has(c)), [], "Add Alert offers these, but the list doesn't place them");
  assert.deepEqual([...placed.keys()].filter((c) => !categories.has(c)), [], "placed, but Add Alert has no such category");

  // A `names` key is one of the entry's own picker items.
  for (const e of pickerList.entries) {
    for (const k of Object.keys(e.names ?? {})) {
      assert.ok((e.charts ?? []).includes(k) || (e.conditions ?? []).includes(k), `${e.id}: names.${k} is neither its Charts key nor its category`);
    }
  }

  // Add Alert: the list's name and group, none twice, nothing left in "Other".
  for (const o of CATEGORY_OPTIONS) {
    const want = conditionPickerName(o.value)!;
    assert.deepEqual({ name: o.label, group: o.group }, want, o.value);
  }
  const addNames = CATEGORY_OPTIONS.map((o) => o.label);
  assert.deepEqual(addNames.filter((n, i) => addNames.indexOf(n) !== i), [], "two Add Alert categories share a name");
  assert.deepEqual(GROUPED_CATEGORY_OPTIONS.map((g) => g.group), groups.filter((g) => CATEGORY_OPTIONS.some((o) => o.group === g)));
  // The Indicator Library shows the same names under the same groups.
  for (const g of INDICATOR_LIBRARY) {
    for (const i of g.indicators) assert.deepEqual({ name: i.name, group: g.group }, conditionPickerName(i.key), `library ${i.key}`);
  }

  // Charts: every key named, none twice; an MA row shows its key in capitals.
  const chartsNames = new Map<string, string>();
  for (const k of chartsKeys()) {
    const p = chartsPickerName(k);
    assert.ok(p, `${k} has no picker name`);
    assert.ok(!chartsNames.has(p!.name), `${k} and ${chartsNames.get(p!.name)} are both "${p!.name}"`);
    chartsNames.set(p!.name, k);
    if (k.startsWith("ma:")) assert.equal(p!.name, k.slice(3).toUpperCase(), `${k}: the panel's MA row reads ${k.slice(3).toUpperCase()}`);
  }
  // The panel's own headings read the list (chartsName(key, fallback)); a fallback is the list's name, never another.
  const panel = fs.readFileSync(path.resolve(import.meta.dirname, "../client/src/components/IndicatorsPanel.tsx"), "utf8");
  const calls = [...panel.matchAll(/chartsName\("([^"]+)", "([^"]+)"\)/g)];
  assert.ok(calls.length >= 14, `IndicatorsPanel names ${calls.length} built-ins from the list`);
  for (const [, key, fallback] of calls) assert.equal(fallback, chartsPickerName(key)?.name, `${key}'s heading`);
  // Same name, other maths: a `differs` entry's Charts item says so (its row shows "differs from alerts").
  for (const e of pickerList.entries) {
    for (const k of e.charts ?? []) assert.equal(chartsPickerName(k)?.differs !== undefined, e.status === "differs", `${k}: differs tag`);
  }
  assert.ok(panel.includes("data-testid={`differs-${def.id}`}"), "the panel's registry row shows a differs tag");
  for (const t of ["RSI", "MACD", "Stochastic", "Bollinger Bands", "ATR", "OBV", "VWAP"]) {
    assert.ok(!panel.includes(`title="${t}"`) && !panel.includes(`<Label className="text-xs font-medium">${t}</Label>`), `the panel writes "${t}" itself: read it from the list`);
  }
});

test("each Add Alert category sits beside the indicator its conditions compute (step 9)", () => {
  // The engine's aliases, and the catalog shortcuts it expands ("macd_bullish_crossover").
  const aliases: Record<string, string> = {
    harsi: "harsi_flip", psar: "sar", bb: "bbands", median: "rolling_median",
    macd_bullish_crossover: "macd", macd_bearish_crossover: "macd", macd_histogram_positive: "macd",
  };
  const entryOf = new Map<string, (typeof pickerList.entries)[number]>();
  for (const e of pickerList.entries) for (const c of e.conditions ?? []) entryOf.set(c, e);
  const wrong: string[] = [];
  for (const c of uiConditions()) {
    const cat = c.id.split("/")[0];
    const e = entryOf.get(cat);
    if (!e) continue;
    const words = new Set([...c.expression.toLowerCase().matchAll(/[a-z_][a-z0-9_]*/g)].map((m) => aliases[m[0]] ?? m[0]));
    if (!(e.engine ?? []).some((f) => words.has(f))) wrong.push(`${c.id} (${e.id}): ${c.expression}`);
  }
  assert.deepEqual(wrong, [], "these conditions don't compute the indicator their category is listed beside");
});
