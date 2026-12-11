// The Stock Screener's alert conditions (docs/alerts-research-setups-overlap-plan.md,
// step 4): a name passes only when the alert engine said so. A name it couldn't
// check is left out and listed, and an engine that's down lists nobody.
//   npx tsx --tsconfig tsconfig.json --test scripts/screener-alert-conditions.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readScan } from "../server/stockAlerts/vizActions/alert-scan";
import { alertScanNote, screenAlertConditions, splitConditions } from "../client/src/lib/screenerAlertScan";
import { ALERT_TIMEFRAME_LABELS, conditionLabel, conditionNeedsWorkbook, conditionsProblem, newCondition, screenerChartConfig, type AlertTests, type ScreenerCondition } from "../client/src/lib/stockScreenerEngine";
import { screenerAlertPrefill } from "../client/src/stock-alerts/viz/screener-prefill";

const RSI = { expression: "rsi(14)[-1] < 30", label: "RSI(14) below 30" };
const MA = { expression: "Close[-1] > sma(50)[-1]", label: "Price above SMA(50)" };
const alertCond = (id: string, p: Partial<AlertTests> = {}): ScreenerCondition => ({ ...newCondition(), id, sourceType: "alert", alert: { timeframe: "1d", logic: "AND", lookbackBars: 0, tests: [RSI], ...p } });
const NOW = new Date("2026-12-11T22:00:00Z");
const match = (ticker: string, matchDate: string, lastBar = "2026-12-10") => ({ ticker, matchDate, lastBar, conditionValues: `RSI(14)=${ticker.length}` }) as any;

test("every name asked about comes back matched, checked or not checked", () => {
  const asked = [{ ticker: "O", symbol: "O" }, { ticker: "VMRK", symbol: "EQR" }, { ticker: "EQR", symbol: "EQR" }, { ticker: "NNN", symbol: "NNN" }, { ticker: "OLD", symbol: "OLD" }, { ticker: "NEW", symbol: "NEW" }];
  const r = readScan(asked, [{ ticker: "ZZZ", tried: "ZZZ" }], {
    matches: [match("EQR", "2026-12-08"), match("EQR", "2026-12-10"), match("OLD", "2026-06-01", "2026-06-01")],
    checked: 4,
    unchecked: [{ ticker: "NEW", reason: "only 12 bars" }],
    latestBar: "2026-12-10",
  }, "1d", NOW);
  // Two viz tickers for one listing both get its newest match.
  assert.deepEqual(r.matches.map((m) => [m.ticker, m.date]), [["VMRK", "2026-12-10"], ["EQR", "2026-12-10"]]);
  // A name whose last price is months old isn't a match today.
  assert.deepEqual(r.unchecked.map((u) => u.ticker).sort(), ["NEW", "OLD", "ZZZ"]);
  assert.match(r.unchecked.find((u) => u.ticker === "OLD")!.reason, /2026-06-01/);
  assert.equal(r.checked, 4);
  assert.equal(r.unreadable, 1);
});

test("an engine that doesn't account for every name is an error, not an answer", () => {
  // What a price service from before this change would send back.
  assert.throws(() => readScan([{ ticker: "O", symbol: "O" }], [], { matches: [], checked: 0, unchecked: [], latestBar: "" }, "1d", NOW), /answered for 0 of the 1/);
});

const answer = (p: object) => async () => ({ matches: [], checked: 0, unchecked: [], unreadable: 0, latestBar: "2026-12-10", ...p }) as any;

test("a name must pass every alert condition, and each asks only about the ones left", async () => {
  const seen: string[][] = [];
  const ask = async (req: any) => {
    seen.push(req.tickers);
    const pass = req.timeframe === "1d" ? ["O", "NNN"] : ["NNN", "ADC"];
    // The bridge answers in capitals, whatever it was sent.
    const matches = req.tickers.map((t: string) => t.toUpperCase()).filter((t: string) => pass.includes(t)).map((ticker: string) => ({ ticker, date: req.timeframe === "1d" ? "2026-12-10" : "2026-12-04", values: req.timeframe }));
    return { matches, checked: req.tickers.length, unchecked: [], unreadable: 0, latestBar: req.timeframe === "1d" ? "2026-12-10" : "2026-12-04" };
  };
  const { passed, report } = await screenAlertConditions(["O", "nnn", "ADC"], [alertCond("a"), alertCond("b", { timeframe: "1wk", tests: [MA] })], { ask });
  assert.deepEqual(seen, [["O", "nnn", "ADC"], ["O", "nnn"]]);
  assert.deepEqual([...passed], [["nnn", { dates: { a: "2026-12-10", b: "2026-12-04" }, values: { a: "1d", b: "1wk" } }]]);
  assert.deepEqual(report.bars, [{ timeframe: "1d", latest: "2026-12-10" }, { timeframe: "1wk", latest: "2026-12-04" }]);
});

test("a name the engine couldn't check is listed as such and never passes", async () => {
  const { passed, report } = await screenAlertConditions(["O", "NNN"], [alertCond("a")], {
    ask: answer({ matches: [{ ticker: "O", date: "2026-12-10", values: "RSI(14)=28" }], checked: 1, unchecked: [{ ticker: "NNN", reason: "only 12 bars" }], unreadable: 1 }),
  });
  assert.deepEqual([...passed.keys()], ["O"]);
  assert.deepEqual(passed.get("O"), { dates: { a: "2026-12-10" }, values: { a: "RSI(14)=28" } });
  assert.deepEqual(report.unchecked, [{ ticker: "NNN", reason: "only 12 bars" }]);
  assert.match(alertScanNote(report, ALERT_TIMEFRAME_LABELS)!, /alert prices to 2026-12-10 \(daily\) · 1 not checked by the alert engine \(NNN: only 12 bars\)/);
});

test("an engine that can't be reached, or can't read the condition, lists nobody", async () => {
  await assert.rejects(screenAlertConditions(["O"], [alertCond("a")], { ask: async () => { throw new Error("UNAVAILABLE"); } }), /didn't answer, so nobody is listed: UNAVAILABLE/);
  const broken = [{ ticker: "O", reason: "unknown indicator" }, { ticker: "NNN", reason: "unknown indicator" }];
  await assert.rejects(screenAlertConditions(["O", "NNN"], [alertCond("a")], { ask: answer({ unchecked: broken, unreadable: 2 }) }), /couldn't check any of the 2 names.*unknown indicator/);
  // Two names that simply aren't in its database aren't a fault.
  const { passed, report } = await screenAlertConditions(["X", "Y"], [alertCond("a")], { ask: answer({ unchecked: [{ ticker: "X", reason: "not in" }, { ticker: "Y", reason: "not in" }] }) });
  assert.equal(passed.size, 0);
  assert.equal(report.unchecked.length, 2);
});

test("a screen stopped halfway says how many it never asked about", async () => {
  const many = Array.from({ length: 700 }, (_, i) => `T${i}`);
  let calls = 0;
  const { passed, report } = await screenAlertConditions(many, [alertCond("a")], {
    isCancelled: () => calls >= 1,
    ask: async (req) => { calls++; return { matches: req.tickers.map((ticker) => ({ ticker, date: "2026-12-10", values: "" })), checked: req.tickers.length, unchecked: [], unreadable: 0, latestBar: "2026-12-10" }; },
  });
  assert.equal(passed.size, 300);
  assert.equal(report.notAsked, 400);
});

test("what the page refuses to run", () => {
  const own = { ...newCondition(), leftMetric: "close" };
  assert.equal(conditionsProblem([own], "2025-01-02"), null);
  assert.equal(conditionsProblem([own, alertCond("a")]), null);
  assert.match(conditionsProblem([alertCond("a", { tests: [] })])!, /no test in it/);
  assert.match(conditionsProblem([alertCond("a")], "2025-01-02")!, /latest bars/);
  assert.deepEqual(splitConditions([own, alertCond("a")]).alert.map((c) => c.id), ["a"]);
  // It reads prices only, so price-only names stay in the screen.
  assert.equal(conditionNeedsWorkbook(alertCond("a")), false);
  assert.equal(screenerChartConfig([alertCond("a"), { ...own, id: "x" }]).series?.kind, "price");
});

test("labels and the Add Alert hand-off", () => {
  assert.equal(conditionLabel(alertCond("a", { tests: [RSI, MA], logic: "OR", lookbackBars: 5 })), "Alert, daily: RSI(14) below 30 or Price above SMA(50) (in its last 5 bars)");
  const p = screenerAlertPrefill("O", [alertCond("a", { timeframe: "1h" }), alertCond("b", { timeframe: "1wk", tests: [RSI, MA] }), alertCond("c", { lookbackBars: 3 })]);
  assert.deepEqual(p.groups?.map((g) => [g.timeframe, g.conditions.length]), [["1h", 1], ["1wk", 2]]);
  assert.match(p.note!, /in its last 3 bars.*any of several bars/);
  const any = screenerAlertPrefill("O", [alertCond("a", { tests: [RSI, MA], logic: "OR" })]);
  assert.equal((any.conditions![0].params as any).expression, "(rsi(14)[-1] < 30) or (Close[-1] > sma(50)[-1])");
});
