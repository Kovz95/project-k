// The valuations viz sends the alert engine (docs/valuation-alerts-and-lists-plan.md, V2): one key per series an
// alert can read, k from the store's own closes so the engine's reading is viz's number, and only what changed sent.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/valuation-inputs.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fixture from "./fixtures/valuation-metric-names.json";
import { VALUATION_KEY_RE, valuationKey, valuationKind } from "../shared/valuationKeys";
import { GROWTH_ADJ_NAMES } from "../shared/growthAdjusted";
import { classifyPriceSeries } from "../shared/valuationRules";
import { batches, epochDay, inputsForName, isoOfDay, kOf, toSend, valueOf, type ValuationNameOut } from "../server/valuationInputs";

const NAMES = Object.keys((fixture as { kinds: Record<string, string> }).kinds);

test("every series that moves with the close has one key of its own; EV, growth-adjusted and carried ones have none", () => {
  const byKey = new Map<string, string>();
  let sent = 0;
  for (const name of NAMES) {
    const kind = classifyPriceSeries(name);
    const key = valuationKey(name);
    const moves = (kind === "price-earnings" || kind === "price-other" || kind === "yield") && !GROWTH_ADJ_NAMES.includes(name);
    if (!moves) { assert.equal(key, null, `${name} (${kind}) must not be sent`); continue; }
    assert.ok(key, `${name} has no key`);
    assert.match(key, VALUATION_KEY_RE);
    assert.ok(!byKey.has(key), `${name} and ${byKey.get(key)} share the key ${key}`);
    byKey.set(key, name);
    assert.equal(valuationKind(name), kind === "yield" ? "over_close" : "per_close", name);
    sent++;
  }
  assert.equal(sent, 52, "the 52 series of the plan (C1)");
  // Both modes' spellings of one series are one key.
  assert.equal(valuationKey("P/FFO (FY1)"), valuationKey("P/FFO FY1"));
  assert.equal(valuationKey("P/FFO FY2"), "p_ffo_fy2");
  assert.equal(valuationKey("EV/EBITDA FY2"), null);
  assert.equal(valuationKey("FFO FY1"), null);
});

test("the engine's value from k is viz's number, for multiples and yields, losses and non-payers", () => {
  const closes = [0.0731, 1, 12.34, 98.765, 4321.5];
  const values = [-37.2, -0.8, 0.0042, 0.051, 3.7, 14.25, 1234.5];
  for (const c of closes) for (const v of values) {
    for (const kind of ["per_close", "over_close"] as const) {
      const back = valueOf(kind, kOf(kind, v, c), c);
      assert.ok(Math.abs(back - v) <= 1e-12 * Math.abs(v), `${kind} ${v} at ${c} came back ${back}`);
    }
  }
  // A yield of 0 is a reading; a multiple of 0 isn't; no close, no reading.
  assert.equal(valueOf("over_close", kOf("over_close", 0, 25), 25), 0);
  assert.ok(Number.isNaN(kOf("per_close", 0, 25)));
  assert.ok(Number.isNaN(kOf("per_close", 12, null)));
  assert.ok(Number.isNaN(kOf("per_close", 12, 0)));
  assert.ok(Number.isNaN(kOf("over_close", null, 25)));
  // After viz's last day the engine holds k: a multiple moves with the close, as viz's price update moves it.
  const k = kOf("per_close", 15, 30);
  assert.ok(Math.abs(valueOf("per_close", k, 33) - 15 * 33 / 30) < 1e-12);
  const ky = kOf("over_close", 0.05, 30);
  assert.ok(Math.abs(valueOf("over_close", ky, 33) - 0.05 * 30 / 33) < 1e-15);
});

test("a name's figures: store-close days only, from its first figure to its last, empty series left out", () => {
  const axis = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"];
  const n = inputsForName({
    symbol: "ABC",
    axis,
    series: {
      "P/FFO (FY1)": [null, 14, 15, 16, 17, null],
      "Dividend Yield": [null, 0.05, null, 0.04, 0.045, null],
      "EV/EBITDA FY2": [9, 9, 9, 9, 9, 9],
      "P/B (FY1)": [null, null, null, null, null, null],
      close: [10, 11, 12, 13, 14, 15],
    },
    // The store lacks the 17th (a holiday there) and has a day the axis lacks.
    storeDates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-18", "2026-12-19", "2026-12-21"],
    storeCloses: [20, 21, 22, 24, 25, 26],
    estimatesAsOf: "2026-12-11",
  });
  assert.ok(n);
  assert.equal(n.ticker, "ABC");
  assert.deepEqual(n.days.map(isoOfDay), ["2026-12-15", "2026-12-16", "2026-12-18"]);
  assert.equal(n.sentThrough, "2026-12-18");
  assert.equal(n.estimatesAsOf, "2026-12-11");
  assert.deepEqual(n.series.map((s) => s.key).sort(), ["dividend_yield", "p_ffo_fy1"]);
  const pffo = n.series.find((s) => s.key === "p_ffo_fy1")!;
  assert.equal(pffo.kind, "per_close");
  // k from the STORE's close: the engine's close ÷ k is viz's 14, 15, 17.
  pffo.k.forEach((k, i) => assert.ok(Math.abs(valueOf("per_close", k, [21, 22, 24][i]) - [14, 15, 17][i]) < 1e-12, `day ${i}`));
  const dy = n.series.find((s) => s.key === "dividend_yield")!;
  assert.ok(Number.isNaN(dy.k[1]), "a hole stays a hole");
  assert.ok(Math.abs(valueOf("over_close", dy.k[0], 21) - 0.05) < 1e-15);
  // The digest follows the figures.
  const again = inputsForName({ symbol: "ABC", axis, series: { "P/FFO (FY1)": [null, 14, 15, 16, 17, null] }, storeDates: ["2026-12-15"], storeCloses: [21], estimatesAsOf: "2026-12-11" });
  const moved = inputsForName({ symbol: "ABC", axis, series: { "P/FFO (FY1)": [null, 14.5, 15, 16, 17, null] }, storeDates: ["2026-12-15"], storeCloses: [21], estimatesAsOf: "2026-12-11" });
  assert.notEqual(again!.digest, moved!.digest);
  assert.equal(again!.digest, inputsForName({ symbol: "ABC", axis, series: { "P/FFO (FY1)": [null, 14, 15, 16, 17, null] }, storeDates: ["2026-12-15"], storeCloses: [21], estimatesAsOf: "2026-12-11" })!.digest);
  // Nothing an alert can read: no name.
  assert.equal(inputsForName({ symbol: "X", axis, series: { "EV/EBITDA FY2": [1, 1, 1, 1, 1, 1] }, storeDates: axis, storeCloses: [1, 1, 1, 1, 1, 1], estimatesAsOf: "" }), null);
});

test("only what changed is sent, and names viz no longer has are removed", () => {
  const n = (t: string, d: string) => ({ ticker: t, digest: d, days: [1], series: [], estimatesAsOf: "", sentThrough: "" }) as ValuationNameOut;
  const { send, remove } = toSend({ A: "1", B: "2", GONE: "9" }, [n("A", "1"), n("B", "3"), n("C", "4")]);
  assert.deepEqual(send.map((x) => x.ticker), ["B", "C"]);
  assert.deepEqual(remove, ["GONE"]);
});

test("calls stay under the size, one name a call at least", () => {
  const big = (t: string) => ({ ticker: t, digest: "", days: new Array(5000).fill(0), series: new Array(40).fill(0).map((_, i) => ({ key: `k${i}`, kind: "per_close" as const, k: new Array(5000).fill(1) })), estimatesAsOf: "", sentThrough: "" });
  const parts = batches([big("A"), big("B"), big("C")], 3 * 1024 * 1024);
  assert.deepEqual(parts.map((p) => p.map((x) => x.ticker)), [["A"], ["B"], ["C"]]);
  assert.equal(batches([big("A"), big("B")], 64 * 1024 * 1024).length, 1);
});

test("days since 1970", () => {
  assert.equal(epochDay("1970-01-02"), 1);
  assert.equal(isoOfDay(epochDay("2026-12-24")), "2026-12-24");
});

test("the check counts the engine's reading against viz's on every day, holes and held bars", async () => {
  const { compareSeries, newCounts } = await import("../server/valuationInputs");
  const axis = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
  const n = inputsForName({
    symbol: "ABC", axis, series: { "P/FFO (FY1)": [14, null, 16, 17] },
    storeDates: axis, storeCloses: [21, 22, 23, 24], estimatesAsOf: "2026-12-11",
  })!;
  const viz = [14, NaN, 16, 17];
  const k = n.series[0].k;
  // The engine as it should be: viz's numbers, a hole kept, then the 21st held on its own close.
  const good = { dates: [...axis, "2026-12-21"], values: [21 / k[0], NaN, 23 / k[2], 24 / k[3], 25 / k[3]] };
  const closeOn = (d: string) => ({ "2026-12-21": 25 } as Record<string, number>)[d];
  const c = newCounts();
  compareSeries(c, n, "p_ffo_fy1", viz, good, closeOn);
  assert.deepEqual([c.days, c.equal, c.differ, c.engineMissing, c.engineFilled, c.heldBars, c.heldEqual], [3, 3, 0, 0, 0, 1, 1]);
  // One that fills the hole, misses a day and is off on another.
  const bad = { dates: axis, values: [21 / k[0], 15, NaN, 24 / k[3] * 1.001] };
  const d = newCounts();
  compareSeries(d, n, "p_ffo_fy1", viz, bad, closeOn);
  assert.deepEqual([d.equal, d.differ, d.engineMissing, d.engineFilled], [1, 1, 1, 1]);
  // A refusal is counted by its reason, its date masked.
  const e = newCounts();
  compareSeries(e, n, "p_ffo_fy1", viz, { dates: [], values: [], error: "valuations not sent since 2026-12-01" }, closeOn);
  compareSeries(e, n, "p_ffo_fy1", viz, { dates: [], values: [], error: "no daily price data for ABC" }, closeOn);
  assert.deepEqual(e.errors, { "valuations not sent since D": 1, "no daily price data for …": 1 });
});

test("the pairs check (V4): a fixed spread sample, the keys both legs send, and the engine's ratio against viz's pair ratio", async () => {
  const { comparePairSeries, newPairCounts, pairSample, sharedKeys } = await import("../server/valuationInputs");
  // 72 names: 10 spread through the list, each against each, the first 40 pairs; never a name with itself.
  const names = Array.from({ length: 72 }, (_, i) => `N${String(i).padStart(2, "0")}`);
  const s = pairSample(names);
  assert.equal(s.length, 40);
  assert.equal(new Set(s.flat()).size, 10);
  assert.ok(s.every(([a, b]) => a !== b));
  assert.deepEqual(s[0], ["N00", "N07"]);
  assert.deepEqual(pairSample(names), s, "the same every run");
  assert.deepEqual(pairSample(["A", "B"]), [["A", "B"]]);
  assert.deepEqual(pairSample(["A"]), []);

  const axis = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
  // A lacks the 15th in the store; B's P/FFO is 0 on the 16th (no reading), A's negative on the 17th (a reading).
  const a = inputsForName({
    symbol: "AAA", axis, series: { "P/FFO (FY1)": [10, 11, 12, -4, 13], "P/NAV": [1, 1, 1, 1, 1] },
    storeDates: ["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18"], storeCloses: [20, 22, 24, 26], estimatesAsOf: "2026-12-11",
  })!;
  const b = inputsForName({
    symbol: "BBB", axis: axis.slice(0, 4), series: { "P/FFO (FY1)": [5, 5, 0, 2] },
    storeDates: axis.slice(0, 4), storeCloses: [30, 30, 30, 30], estimatesAsOf: "2026-12-11",
  })!;
  assert.deepEqual(sharedKeys(a, b), ["p_ffo_fy1"]);
  const legOf = (n: typeof a, vals: Record<string, number>) => ({ name: n, viz: n.days.map((d) => vals[isoOfDay(d)] ?? NaN) });
  const A = legOf(a, { "2026-12-14": 10, "2026-12-16": 12, "2026-12-17": -4, "2026-12-18": 13 });
  const B = legOf(b, { "2026-12-14": 5, "2026-12-15": 5, "2026-12-16": 0, "2026-12-17": 2 });
  // viz's ratio: 2 on the 14th, none on the 16th (B 0), -2 on the 17th. The 18th is after B's last day: A's own 13 ÷
  // B's value from its last k (30 ÷ 2, the 17th's) on B's own close that day.
  const bK = b.series[0].k[b.series[0].k.length - 1];
  assert.equal(bK, 15);
  const closes: Record<string, Record<string, number>> = { BBB: { "2026-12-18": 33 } };
  const closeOn = (t: string, d: string) => closes[t]?.[d];
  const held = 13 / (33 / bK);
  const good = { dates: ["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18"], values: [2, NaN, -2, held] };
  const c = newPairCounts();
  comparePairSeries(c, A, B, "p_ffo_fy1", good, closeOn);
  assert.deepEqual([c.series, c.days, c.equal, c.differ, c.engineMissing, c.engineFilled, c.noBar, c.heldBars, c.heldEqual], [1, 2, 2, 0, 0, 0, 0, 1, 1]);
  // One that is off on a day, reads where B is 0, and has no bar on a day both legs have.
  const bad = { dates: ["2026-12-14", "2026-12-16"], values: [2.1, 5] };
  const d = newPairCounts();
  comparePairSeries(d, A, B, "p_ffo_fy1", bad, closeOn);
  assert.deepEqual([d.days, d.equal, d.differ, d.noBar, d.engineFilled], [2, 0, 1, 1, 1]);
  // A refusal by its reason, neither leg named, the date masked.
  const e = newPairCounts();
  comparePairSeries(e, A, B, "p_ffo_fy1", { dates: [], values: [], error: "no daily price data for AAA/BBB" }, closeOn);
  comparePairSeries(e, A, B, "p_ffo_fy1", { dates: [], values: [], error: "second leg: valuations not sent since 2026-12-01" }, closeOn);
  assert.deepEqual(e.errors, { "no daily price data for …/…": 1, "second leg: valuations not sent since D": 1 });
});

test("the sender: only what changed, refused names sent again, a failed send tried again", async () => {
  const fs = await import("fs");
  const os = await import("os");
  const path = await import("path");
  const { createValuationSender, readValuationState } = await import("../server/valuationInputs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "valin-"));
  const axis = ["2026-12-15", "2026-12-16"];
  fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(axis));
  fs.mkdirSync(path.join(dir, "tickers"));
  const write = (t: string, v: number) => fs.writeFileSync(path.join(dir, "tickers", `${t}.json`), JSON.stringify({ close: [1, 1], "P/FFO (FY1)": [v, v] }));
  write("AAA", 10); write("BBB", 20); write("CCC", 30);
  const calls: { names: string[]; remove: string[] }[] = [];
  let fail = false, refuse = new Set<string>();
  const sender = createValuationSender({
    dataDir: () => dir,
    storeBars: (ts) => ({ synced: true, bars: new Map(ts.map((t) => [t, { symbol: `${t}.X`, dates: axis, closes: [5, 6] }])) }),
    workbookLastDate: () => "2026-12-12",
    settled: async () => undefined,
    put: async (names, remove) => {
      if (fail) throw new Error("unavailable");
      calls.push({ names: names.map((x) => x.ticker), remove });
      const refused = names.filter((x) => refuse.has(x.ticker)).map((x) => ({ ticker: x.ticker, reason: "bad key" }));
      return { names: names.length - refused.length, removed: remove.length, refused };
    },
    log: () => undefined,
  });
  refuse = new Set(["BBB.X"]);
  await sender.run();
  assert.deepEqual(calls.at(-1)!.names, ["AAA.X", "BBB.X", "CCC.X"]);
  assert.equal(readValuationState(dir).lastRun!.refused, 1);
  assert.deepEqual(Object.keys(readValuationState(dir).sent).sort(), ["AAA.X", "CCC.X"]);
  // Nothing changed but the refused one, which goes again.
  refuse = new Set();
  await sender.run();
  assert.deepEqual(calls.at(-1)!.names, ["BBB.X"]);
  // A changed name and a removed one; the send fails, and nothing is marked sent.
  write("AAA", 11); fs.unlinkSync(path.join(dir, "tickers", "CCC.json"));
  fail = true;
  await sender.run();
  assert.equal(readValuationState(dir).lastRun!.ok, false);
  assert.equal(calls.length, 2);
  fail = false;
  await sender.run();
  assert.deepEqual(calls.at(-1), { names: ["AAA.X"], remove: ["CCC.X"] });
  assert.deepEqual(Object.keys(readValuationState(dir).sent).sort(), ["AAA.X", "BBB.X"]);
  sender.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
