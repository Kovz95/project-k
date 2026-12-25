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

// ── A fiscal-year roll due on the next session is sent ahead (plan §6, "a roll or upload day") ──────────────────
// A name with four years of history, rolling each February (as scripts/test-fy-roll.ts), its workbook ending
// 2027-01-29, and the price update's own new days (server/priceTail.ts tailAcrossRoll) through a given day.
const rollFixture = () => {
  const D: string[] = [];
  for (let d = new Date("2023-01-02T00:00:00Z"); d <= new Date("2027-03-12T00:00:00Z"); d = new Date(d.getTime() + 864e5)) if (d.getUTCDay() % 6) D.push(d.toISOString().slice(0, 10));
  const ROLLS = ["2023-02-10", "2024-02-09", "2025-02-13", "2026-02-12"], WB = "2027-01-29";
  const n = D.indexOf(WB) + 1, yearOf = (d: string) => ROLLS.filter((r) => r <= d).length;
  const G = 1.05, fy1 = D.slice(0, n).map((d) => 4 * G ** yearOf(d)), fy2 = D.slice(0, n).map((d) => 4 * G ** (yearOf(d) + 1));
  const close = D.map((_, i) => 80 + 6 * Math.sin(i / 17));
  const S: Record<string, (number | null)[]> = {
    close: close.slice(0, n), "FFO FY1": fy1, "FFO FY2": fy2, "Sales FY1": fy1.map((v) => v * 100), "Sales FY2": fy2.map((v) => v * 100),
    "P/FFO (FY1)": fy1.map((v, i) => close[i] / v), "P/FFO FY2": fy2.map((v, i) => close[i] / v),
    "Dividend Yield (FY1)": fy1.map((_, i) => 3 / close[i]), // a row the vendor doesn't roll at the report
  };
  return { D, n, close, S };
};

test("a roll due on the next session is sent ahead, on the figure viz sends once that day's close is in", async () => {
  const { tailAcrossRoll } = await import("../server/priceTail");
  const { nextSession, nextYearKeys, rollAheadDay, withRollAhead, valueOf } = await import("../server/valuationInputs");
  const { D, n, close, S } = rollFixture();
  const get = (m: string) => S[m];
  /** The name as the price update leaves it with its new days through `last`, rolled from `roll`. */
  const extended = (last: string, roll: string | null) => {
    const axis = D.slice(0, D.indexOf(last) + 1), ext = axis.slice(n);
    const t = { n, ext: ext.length, closeWb: S.close, closeExt: ext.map((d) => close[D.indexOf(d)]), bars: { open: [], high: [], low: [] }, lastIdx: n - 1, priceStat: () => null };
    const from = roll ? ext.indexOf(roll) : -1;
    const series = Object.fromEntries(Object.keys(S).map((m) => [m, [...S[m], ...tailAcrossRoll(m, get, t, from)]]));
    return { axis, series, get: (m: string) => series[m] };
  };
  const sent = (x: ReturnType<typeof extended>) => inputsForName({
    symbol: "ABC.X", axis: x.axis, series: Object.fromEntries(Object.entries(x.series).filter(([m]) => valuationKey(m))),
    storeDates: D, storeCloses: close, estimatesAsOf: "2027-01-29",
  })!;
  const P = (date: string, time: "bmo" | "amc" | "", eps: number | null = 1) => ({ date, time, epsActual: eps, revenueActual: null });
  const inputs = (prints: ReturnType<typeof P>[], today: string, rolled: Record<string, string> = {}) =>
    ({ workbookLen: n, rolled, reports: new Map([["ABC", prints]]), today });
  const k = (name: ValuationNameOut, key: string) => name.series.find((s) => s.key === key)!.k.at(-1)!;

  assert.equal(nextSession("2027-02-10", "2027-02-10"), "2027-02-11");
  assert.equal(nextSession("2027-02-12", "2027-02-12"), "2027-02-15", "Friday's next is Monday");
  assert.equal(nextSession("2027-02-12", "2027-02-13"), "2027-02-15");
  assert.equal(nextSession("2026-12-24", "2026-12-28"), "2026-12-28", "after a holiday, today");

  // After the close on the 10th: its close is in (22:15 UTC), the roll is the 11th, so the 11th is sent ahead.
  const day10 = extended("2027-02-10", null);
  const amc = [P("2027-02-10", "amc")];
  assert.equal(rollAheadDay("ABC", day10.axis, day10.get, inputs(amc, "2027-02-10")), "2027-02-11");
  // Seen before the 10th's close is in (the update hasn't run): the 10th is still the old year, nothing ahead.
  const day9 = extended("2027-02-09", null);
  assert.equal(rollAheadDay("ABC", day9.axis, day9.get, inputs(amc, "2027-02-10")), null);
  // Before the open on the 10th, seen that morning: the 10th itself.
  assert.equal(rollAheadDay("ABC", day9.axis, day9.get, inputs([P("2027-02-10", "bmo")], "2027-02-10")), "2027-02-10");
  // A Friday after the close: Monday.
  const day12 = extended("2027-02-12", null);
  assert.equal(rollAheadDay("ABC", day12.axis, day12.get, inputs([P("2027-02-12", "amc")], "2027-02-12")), "2027-02-15");
  // Results that came after the update ran: the roll fell on a day viz has, not applied yet, so the next session.
  const day11 = extended("2027-02-11", null);
  assert.equal(rollAheadDay("ABC", day11.axis, day11.get, inputs([P("2027-02-10", "bmo")], "2027-02-11")), "2027-02-12");
  // Applied by the update: nothing ahead. No results, another quarter, no reports: nothing.
  const rolled11 = extended("2027-02-11", "2027-02-11");
  assert.equal(rollAheadDay("ABC", rolled11.axis, rolled11.get, inputs(amc, "2027-02-11", { ABC: "2027-02-11" })), null);
  assert.equal(rollAheadDay("ABC", day10.axis, day10.get, inputs([P("2027-02-10", "amc", null)], "2027-02-10")), null);
  assert.equal(rollAheadDay("ABC", day10.axis, day10.get, inputs([P("2026-10-28", "amc")], "2027-02-10")), null);
  assert.equal(rollAheadDay("ABC", day10.axis, day10.get, { ...inputs(amc, "2027-02-10"), reports: new Map() }), null);

  // The day sent ahead: FY1 on FY2's figure, the rest on their own (the hold's).
  const before = sent(day10);
  const next = nextYearKeys(Object.keys(day10.series), (m) => m in day10.series);
  assert.deepEqual([...next], [["p_ffo_fy1", "p_ffo_fy2"]]);
  const ahead = withRollAhead(before, "2027-02-11", next);
  assert.equal(ahead.sentThrough, "2027-02-11");
  assert.deepEqual(ahead.ahead, { day: "2027-02-11", through: "2027-02-10" });
  assert.equal(isoOfDay(ahead.days.at(-1)!), "2027-02-11");
  assert.notEqual(ahead.digest, before.digest);
  assert.equal(k(ahead, "p_ffo_fy1"), k(before, "p_ffo_fy2"));
  assert.ok(Math.abs(k(ahead, "p_ffo_fy1") / k(before, "p_ffo_fy1") - 1.05) < 1e-6, "next year's estimate");
  for (const key of ["p_ffo_fy2", valuationKey("Dividend Yield (FY1)")!]) assert.equal(k(ahead, key), k(before, key), key);
  assert.equal(withRollAhead(before, "2027-02-10", next), before, "never a day viz has");

  // The next evening the update has rolled: the alert's reading from the day sent ahead is viz's number on the 11th.
  const after = sent(rolled11);
  const close11 = close[D.indexOf("2027-02-11")];
  for (const key of ["p_ffo_fy1", "p_ffo_fy2", valuationKey("Dividend Yield (FY1)")!]) {
    const kind = after.series.find((s) => s.key === key)!.kind;
    const wanted = valueOf(kind, k(after, key), close11), read = valueOf(kind, k(ahead, key), close11);
    assert.ok(Math.abs(read / wanted - 1) < 1e-9, `${key}: ${read} vs ${wanted}`);
  }
  const vizFy1 = rolled11.series["P/FFO (FY1)"].at(-1)!;
  assert.ok(Math.abs(valueOf("per_close", k(ahead, "p_ffo_fy1"), close11) / vizFy1 - 1) < 1e-9, "viz's P/FFO (FY1) on the roll day");
  // Without it the alert would have read the old year's: 5 % off.
  assert.ok(Math.abs(valueOf("per_close", k(before, "p_ffo_fy1"), close11) / vizFy1 - 1) > 0.04);

  // An FY1 key whose FY2 key isn't sent keeps its own.
  const noFy2 = { ...before, series: before.series.filter((s) => s.key !== "p_ffo_fy2") };
  assert.equal(k(withRollAhead(noFy2, "2027-02-11", next), "p_ffo_fy1"), k(before, "p_ffo_fy1"));
});

test("the checks read a day sent ahead with the held bars, never as a hole", async () => {
  const { compareSeries, comparePairSeries, newCounts, newPairCounts, withRollAhead } = await import("../server/valuationInputs");
  const axis = ["2026-12-15", "2026-12-16", "2026-12-17"];
  const n = inputsForName({
    symbol: "ABC", axis, series: { "P/FFO (FY1)": [14, 15, 16], "P/FFO FY2": [12, 13, 14] },
    storeDates: axis, storeCloses: [21, 22, 23], estimatesAsOf: "2026-12-11",
  })!;
  const ahead = withRollAhead(n, "2026-12-18", new Map([["p_ffo_fy1", "p_ffo_fy2"]]));
  const k1 = ahead.series.find((s) => s.key === "p_ffo_fy1")!.k;
  assert.equal(k1.at(-1), 23 / 14);
  const viz = [...[14, 15, 16], NaN];
  const closeOn = (d: string) => ({ "2026-12-18": 25, "2026-12-21": 26 } as Record<string, number>)[d];
  // The engine as it should be: viz's numbers, then the 18th and the 21st on the figure sent ahead.
  const good = { dates: [...axis, "2026-12-18", "2026-12-21"], values: [21 / k1[0], 22 / k1[1], 23 / k1[2], 25 / k1[3], 26 / k1[3]] };
  const c = newCounts();
  compareSeries(c, ahead, "p_ffo_fy1", viz, good, closeOn);
  assert.deepEqual([c.days, c.equal, c.engineFilled, c.heldBars, c.heldEqual], [3, 3, 0, 2, 2]);
  // One that read the 18th on the old year's figure.
  const old = { ...good, values: [...good.values.slice(0, 3), 25 / k1[2], 26 / k1[2]] };
  const d = newCounts();
  compareSeries(d, ahead, "p_ffo_fy1", viz, old, closeOn);
  assert.deepEqual([d.heldBars, d.heldEqual], [2, 0]);

  // A pair whose first leg is sent ahead: the 18th is A's figure sent ahead ÷ B's held one.
  const b = inputsForName({ symbol: "BBB", axis, series: { "P/FFO (FY1)": [5, 5, 5] }, storeDates: axis, storeCloses: [30, 30, 30], estimatesAsOf: "2026-12-11" })!;
  const A = { name: ahead, viz };
  const B = { name: b, viz: [5, 5, 5] };
  const pc = (t: string, dd: string) => ({ ABC: { "2026-12-18": 25 }, BBB: { "2026-12-18": 33 } } as Record<string, Record<string, number>>)[t]?.[dd];
  const want18 = (25 / k1[3]) / (33 / 6);
  const p = newPairCounts();
  comparePairSeries(p, A, B, "p_ffo_fy1", { dates: [...axis, "2026-12-18"], values: [14 / 5, 15 / 5, 16 / 5, want18] }, pc);
  assert.deepEqual([p.days, p.equal, p.engineFilled, p.heldBars, p.heldEqual], [3, 3, 0, 1, 1]);
});

test("the sender sends a roll's day ahead, without its marker, and the real day replaces it", async () => {
  const fs = await import("fs");
  const os = await import("os");
  const path = await import("path");
  const { createValuationSender, readValuationState } = await import("../server/valuationInputs");
  const { D, n, close, S } = rollFixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "valroll-"));
  const write = (last: string) => {
    const i = D.indexOf(last) + 1;
    fs.writeFileSync(path.join(dir, "dates.json"), JSON.stringify(D.slice(0, i)));
    // New days held as the price update holds them (the figures move with the close; no roll applied).
    const tail = (m: string) => D.slice(n, i).map((_, j) => (m === "close" ? close[n + j] : m.startsWith("P/") ? S[m][n - 1]! * close[n + j] / close[n - 1] : m.startsWith("Div") ? S[m][n - 1]! * close[n - 1] / close[n + j] : S[m][n - 1]));
    fs.writeFileSync(path.join(dir, "tickers", "ABC.json"), JSON.stringify(Object.fromEntries(Object.keys(S).map((m) => [m, [...S[m], ...tail(m)]]))));
  };
  fs.mkdirSync(path.join(dir, "tickers"));
  write("2027-02-10");
  const puts: { days: number; through: string; marked: boolean }[] = [];
  let today = "2027-02-10", prints = [{ date: "2027-02-10", time: "amc" as const, epsActual: 1, revenueActual: null }];
  const sender = createValuationSender({
    dataDir: () => dir,
    storeBars: (ts) => ({ synced: true, bars: new Map(ts.map((t) => [t, { symbol: `${t}.X`, dates: D, closes: close }])) }),
    workbookLastDate: () => "2027-01-29",
    rolls: () => ({ workbookLen: n, rolled: {}, reports: new Map([["ABC", prints]]), today }),
    settled: async () => undefined,
    put: async (names) => {
      for (const x of names) puts.push({ days: x.days.length, through: x.sentThrough, marked: "ahead" in x });
      return { names: names.length, removed: 0, refused: [] };
    },
    log: () => undefined,
  });
  await sender.run();
  assert.deepEqual(puts.at(-1), { days: D.indexOf("2027-02-10") + 2, through: "2027-02-11", marked: false });
  assert.equal(readValuationState(dir).lastRun!.ahead, 1);
  assert.match(readValuationState(dir).lastRun!.message, /1 name with a roll due sent a day ahead/);
  // Nothing changed: nothing sent. FMP drops the report: the day ahead goes again, without it.
  await sender.run();
  assert.equal(puts.length, 1);
  prints = [];
  await sender.run();
  assert.deepEqual(puts.at(-1), { days: D.indexOf("2027-02-10") + 1, through: "2027-02-10", marked: false });
  assert.equal(readValuationState(dir).lastRun!.ahead, 0);
  sender.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
