// The Scanner's "Create alerts…" (docs/scan-to-alerts-plan.md, client/src/stock-alerts/viz/scan-alerts.ts):
// alerts carry the exact strings the scan sent, for the names it scanned; duplicates are found whatever the
// stored spelling; the nightly scan alert re-runs the page's own request.
//   npx tsx --test scripts/scan-alerts.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  alertDuplicateKey,
  alertTimeframe,
  defaultScanAlertPrefix,
  runSavedScan,
  scanAlertCap,
  scanAlertRequests,
  scanAlertSpec,
  scanNeedsHourly,
  scanReadsValuation,
  scanSummary,
  withoutUnchecked,
  SCAN_ALERT_CAP,
  SCAN_ALERT_HOURLY_CAP,
  type ScanQuestion,
  type ScanUniverse,
} from "../client/src/stock-alerts/viz/scan-alerts";
import { BUILT_IN_SCANNER_TEMPLATES } from "../client/src/stock-alerts/viz/scanner-templates";
import { conditionEntryToExpression } from "../client/src/stock-alerts/app/alerts/add/_components/types";

const ROOT = path.resolve(import.meta.dirname, "..");
const src = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

const HC = "harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1]";

const flat: ScanQuestion = {
  timeframe: "1d",
  mixed: false,
  conditions: ["rsi(14)[-1] < 30", "close[-1] > sma(200)[-1]"],
  combinationLogic: "AND",
  groups: [{ timeframe: "1d", conditions: ["rsi(14)[-1] < 30", "close[-1] > sma(200)[-1]"], logic: "AND" }],
  groupLogic: "AND",
  lookbackDays: 0,
};

// As the page snapshots the ready-made pairs template.
const tpl = BUILT_IN_SCANNER_TEMPLATES[0];
const grouped: ScanQuestion = {
  timeframe: "1h",
  mixed: true,
  conditions: [],
  combinationLogic: "AND",
  groups: tpl.timeframeGroups.map((g) => ({ timeframe: g.timeframe, conditions: g.conditions.map(conditionEntryToExpression), logic: g.combinationLogic })),
  groupLogic: "AND",
  lookbackDays: 0,
};

const names: ScanUniverse = {
  pairMode: false,
  names: [
    { ticker: "AAPL", name: "Apple Inc.", exchange: "NASDAQ", country: "US" },
    { ticker: "MSFT", name: "Microsoft", exchange: "NASDAQ", country: "US" },
    { ticker: "AAPL", name: "Apple again" },
    { ticker: "SHEL.L", name: "Shell", exchange: "LSE", country: "GB" },
  ],
  pairs: [],
  source: { kind: "filters", filters: { countries: ["US"] }, portfolioId: "All" },
};

const pairs: ScanUniverse = {
  pairMode: true,
  names: [],
  pairs: [{ ticker1: "O", ticker2: "NNN" }, { ticker1: "O", ticker2: "ADC" }, { ticker1: "NNN", ticker2: "ADC" }],
  source: { kind: "group" },
};

test("single names, matches only: one alert each with the scan's exact conditions", () => {
  const r = scanAlertRequests(flat, names, "matches", [{ ticker: "MSFT", name: "Microsoft Corp", exchange: "NASDAQ", country: "US" }, { ticker: "MSFT" }], { prefix: "Scan · oversold", triggerOnChange: true });
  assert.equal(r.length, 1, "a name matched twice is one alert");
  const a = r[0];
  assert.equal(a.name, "Scan · oversold · MSFT");
  assert.equal(a.ticker, "MSFT");
  assert.equal(a.stockName, "Microsoft Corp");
  assert.equal(a.exchange, "NASDAQ");
  assert.equal(a.isRatio, false);
  assert.equal(a.ratio, "No");
  assert.equal(a.timeframe, "1d");
  assert.equal(a.triggerOnChange, true);
  assert.deepEqual(a.conditions, { condition_1: { conditions: flat.conditions, combination_logic: "AND" } });
  assert.equal(a.mixedTimeframeParams, undefined);
});

test("single names, everything scanned: every name once, with what the page knew of it", () => {
  const r = scanAlertRequests(flat, names, "all", [], { prefix: "P", triggerOnChange: false });
  assert.deepEqual(r.map((a) => a.ticker), ["AAPL", "MSFT", "SHEL.L"]);
  assert.equal(r[0].stockName, "Apple Inc.");
  assert.equal(r[2].country, "GB");
  assert.ok(r.every((a) => a.triggerOnChange === false));
});

test("a valuation scan: its exact strings, and the names it couldn't check left out (valuation-alerts-and-lists-plan.md V3)", () => {
  const val = "percent_rank(input=valuation(key='p_ffo_fy1'), timeperiod=756)[-1] < 20";
  assert.equal(conditionEntryToExpression({ id: "v", category: "valuation", type: "val_pctile_below", params: { valKey: "p_ffo_fy1", valLookback: 756, valPctile: 20 } }), val);
  const q: ScanQuestion = { ...flat, conditions: [val], groups: [{ timeframe: "1d", conditions: [val], logic: "AND" }] };
  assert.equal(scanReadsValuation(q), true);
  assert.equal(scanReadsValuation(flat), false);
  const unchecked = [{ ticker: "aapl", reason: "condition 1: no valuations: not a workbook name" }];
  const kept = withoutUnchecked(q, names, unchecked);
  assert.deepEqual(kept.names.map((n) => n.ticker), ["MSFT", "SHEL.L"]);
  assert.deepEqual(scanAlertRequests(q, kept, "all", [], { prefix: "P", triggerOnChange: false }).map((a) => [a.ticker, a.conditions]), [
    ["MSFT", { condition_1: { conditions: [val], combination_logic: "AND" } }],
    ["SHEL.L", { condition_1: { conditions: [val], combination_logic: "AND" } }],
  ]);
  // Any other scan keeps every name (a name with too few bars may have them tomorrow).
  assert.equal(withoutUnchecked(flat, names, unchecked), names);
  // Pairs (V4): a pair the scan couldn't check is named by both legs and left out; an unchecked single name leaves
  // every pair, and a pair named the other way round is another pair.
  assert.equal(withoutUnchecked(q, pairs, unchecked), pairs);
  const pairUnchecked = [{ ticker: "o", ticker2: "nnn", reason: "condition 1: second leg: no valuations: not a workbook name" }, { ticker: "ADC", ticker2: "NNN", reason: "x" }];
  const keptPairs = withoutUnchecked(q, pairs, pairUnchecked);
  assert.deepEqual(keptPairs.pairs.map((p) => `${p.ticker1}/${p.ticker2}`), ["O/ADC", "NNN/ADC"]);
  assert.deepEqual(scanAlertRequests(q, keptPairs, "all", [], { prefix: "P", triggerOnChange: false }).map((a) => [a.ticker1, a.ticker2, a.isRatio]), [
    ["O", "ADC", true],
    ["NNN", "ADC", true],
  ]);
  assert.equal(withoutUnchecked(flat, pairs, pairUnchecked), pairs, "a scan reading no valuation keeps every pair");
});

test("pairs with timeframe groups: ratio alerts carrying the groups as the scan sent them", () => {
  const r = scanAlertRequests(grouped, pairs, "all", [], { prefix: "Scan · tpl", triggerOnChange: true });
  assert.equal(r.length, 3);
  const a = r[0];
  assert.equal(a.isRatio, true);
  assert.equal(a.ratio, "Yes");
  assert.equal(a.ticker, "O");
  assert.equal(a.ticker1, "O");
  assert.equal(a.ticker2, "NNN");
  assert.equal(a.stockName, "O/NNN");
  assert.equal(a.name, "Scan · tpl · O/NNN");
  assert.equal(a.conditions, undefined);
  assert.deepEqual(a.mixedTimeframeParams, {
    timeframe_groups: [
      { timeframe: "1d", combination_logic: "AND", conditions: [`${HC} < 0`, "rsi(14)[-1] < 50"] },
      { timeframe: "1wk", combination_logic: "AND", conditions: [`${HC} > 0`, "rsi(14)[-1] > 50"] },
    ],
    inter_group_logic: "AND",
  });
  // The editor's own timeframe was 1h; the alert is checked at the quickest group's close.
  assert.equal(a.timeframe, "1d");
});

test("pairs, matches only: the matched pairs, in the order the scan found them", () => {
  const r = scanAlertRequests(grouped, pairs, "matches", [{ ticker: "NNN", ticker2: "ADC", isRatio: true }, { ticker: "NNN", ticker2: "ADC", isRatio: true }], { prefix: "S", triggerOnChange: true });
  assert.deepEqual(r.map((a) => `${a.ticker1}/${a.ticker2}`), ["NNN/ADC"]);
});

test("the alert's timeframe and the hourly cap", () => {
  assert.equal(alertTimeframe(flat), "1d");
  assert.equal(alertTimeframe({ ...grouped, groups: [{ timeframe: "1wk", conditions: ["x"], logic: "AND" }, { timeframe: "1mo", conditions: ["y"], logic: "AND" }] }), "1wk");
  assert.equal(scanNeedsHourly(flat), false);
  assert.equal(scanNeedsHourly(grouped), false);
  assert.equal(scanNeedsHourly({ groups: [{ timeframe: "1h", conditions: ["rsi(14)[-1] < 30"], logic: "AND" }] }), true);
  assert.equal(scanNeedsHourly({ groups: [{ timeframe: "1d", conditions: ["close[-1] > ema(20)_hourly[-1]"], logic: "AND" }] }), true);
  assert.equal(scanAlertCap(flat), SCAN_ALERT_CAP);
  assert.equal(scanAlertCap({ groups: [{ timeframe: "1h", conditions: [], logic: "AND" }] }), SCAN_ALERT_HOURLY_CAP);
});

test("duplicates: an alert you have, whatever its stored spelling", () => {
  const [made] = scanAlertRequests(flat, names, "all", [], { prefix: "P", triggerOnChange: true });
  // As the alert service returns an older alert: "daily", a lower-case ticker, other order and spacing.
  const stored = {
    ticker: "aapl", ticker1: "", ticker2: "", isRatio: false, ratio: "No", timeframe: "daily", combinationLogic: "AND",
    conditions: { condition_1: { conditions: ["close[-1]  >  sma(200)[-1]", "rsi(14)[-1] < 30"], combination_logic: "AND" } },
  };
  assert.equal(alertDuplicateKey(stored), alertDuplicateKey(made));
  assert.notEqual(alertDuplicateKey({ ...stored, timeframe: "weekly" }), alertDuplicateKey(made), "another timeframe");
  assert.notEqual(alertDuplicateKey({ ...stored, combinationLogic: "OR" }), alertDuplicateKey(made), "OR asks something else");
  assert.notEqual(alertDuplicateKey({ ...stored, ticker: "MSFT" }), alertDuplicateKey(made), "another stock");

  const [pair] = scanAlertRequests(grouped, pairs, "all", [], { prefix: "P", triggerOnChange: true });
  const storedPair = {
    ticker: "O", ticker1: "o", ticker2: "nnn", isRatio: true, ratio: "Yes", timeframe: "1d", combinationLogic: "AND",
    mixedTimeframeParams: {
      inter_group_logic: "AND",
      timeframe_groups: [
        { timeframe: "weekly", combination_logic: "AND", conditions: ["rsi(14)[-1] > 50", `${HC} > 0`] },
        { timeframe: "daily", combination_logic: "AND", conditions: [`${HC} < 0`, "rsi(14)[-1] < 50"] },
      ],
    },
  };
  assert.equal(alertDuplicateKey(storedPair), alertDuplicateKey(pair));
  assert.notEqual(alertDuplicateKey({ ...storedPair, ticker1: "NNN", ticker2: "O" }), alertDuplicateKey(pair), "B/A is the other way round");
  assert.notEqual(alertDuplicateKey({ ...storedPair, isRatio: false, ratio: "No", ticker2: "" }), alertDuplicateKey(pair), "a single-stock alert on O");
});

test("names: the template's, else a short summary of the conditions", () => {
  assert.equal(defaultScanAlertPrefix(tpl.name, grouped), `Scan · ${tpl.name}`);
  assert.equal(scanSummary(grouped), "1D harsi_charts_rsi(14, 1) < 0 AND rsi(14) < 50 + 1W harsi_charts_rsi(14, 1) > 0 AND rsi(14) > 50".slice(0, 79).trimEnd() + "…");
  assert.equal(scanSummary(flat), "1D rsi(14) < 30 AND close > sma(200)");
  assert.equal(defaultScanAlertPrefix(null, flat), "Scan · 1D rsi(14) < 30 AND close > sma(200)");
  assert.equal(defaultScanAlertPrefix("Scan · My RSI", flat), "Scan · My RSI", "a reopened scan alert's name isn't prefixed twice");
});

test("nightly scan alert: what it keeps, and what it reads again", () => {
  assert.deepEqual(scanAlertSpec(flat, names, "L").universe, { kind: "filters", filters: { countries: ["US"] }, portfolioId: "All" });
  assert.deepEqual(scanAlertSpec(flat, { ...names, source: { kind: "universe", key: "basket:x" } }, "L").universe, { kind: "symbols", tickers: ["AAPL", "MSFT", "AAPL", "SHEL.L"] });
  assert.deepEqual(scanAlertSpec(grouped, pairs, "L").universe, { kind: "pairs", pairs: pairs.pairs });
  assert.deepEqual(scanAlertSpec(grouped, { ...pairs, source: { kind: "portfolioPairs", portfolioId: "p1" } }, "L").universe, { kind: "portfolioPairs", portfolioId: "p1" });
});

test("nightly scan alert: the page's own request, in batches of 200; an engine error fails the run", async () => {
  const sent: any[] = [];
  const tickers = Array.from({ length: 450 }, (_, i) => `T${i}`);
  const out = await runSavedScan({ v: 1, label: "L", question: flat, universe: { kind: "filters", filters: {}, portfolioId: "All" } }, {
    runScan: async (req) => { sent.push(req); return { data: req.tickers.includes("T7") ? [{ ticker: "T7", matchDate: "2026-12-14" }] : [] }; },
    filteredSymbols: async () => tickers,
    portfolioPairs: async () => { throw new Error("not asked"); },
  });
  assert.deepEqual(sent.map((r) => r.tickers.length), [200, 200, 50]);
  assert.deepEqual(sent[0], { timeframe: 2, conditions: flat.conditions, combinationLogic: "AND", tickers: tickers.slice(0, 200), pairs: undefined, maxTickers: 200, lookbackDays: 0, mixedTimeframeParams: undefined });
  assert.deepEqual(out.hits.map((h) => h.ticker), ["T7"]);
  assert.equal(out.stopped, false);

  const pairSent: any[] = [];
  await runSavedScan({ v: 1, label: "L", question: grouped, universe: { kind: "pairs", pairs: pairs.pairs } }, {
    runScan: async (req) => { pairSent.push(req); return { data: [] }; },
    filteredSymbols: async () => [],
    portfolioPairs: async () => [],
  });
  assert.equal(pairSent.length, 1);
  assert.deepEqual(pairSent[0].tickers, []);
  assert.deepEqual(pairSent[0].pairs, pairs.pairs);
  assert.deepEqual(pairSent[0].conditions, []);
  assert.deepEqual(pairSent[0].mixedTimeframeParams, {
    timeframeGroups: grouped.groups.map((g) => ({ timeframe: g.timeframe, combinationLogic: g.logic, conditions: g.conditions })),
    interGroupLogic: "AND",
  });

  await assert.rejects(
    runSavedScan({ v: 1, label: "L", question: flat, universe: { kind: "symbols", tickers: ["A"] } }, {
      runScan: async () => ({ error: "connection refused" }),
      filteredSymbols: async () => [],
      portfolioPairs: async () => [],
    }),
    /alert engine's scan failed: connection refused/,
  );
  await assert.rejects(
    runSavedScan({ v: 1, label: "L", question: flat, universe: { kind: "symbols", tickers: [] } }, {
      runScan: async () => ({ data: [] }),
      filteredSymbols: async () => [],
      portfolioPairs: async () => [],
    }),
    /no names to check/,
  );
});

test("wired up: every scan can open the dialog, the nightly kind is registered, the checker may read keys", () => {
  const page = src("client/src/stock-alerts/app/scanner/page.tsx");
  assert.match(page, /onCreateAlerts=\{lastScan \? \(\) => setCreateOpen\(true\) : undefined\}/);
  const dialog = src("client/src/stock-alerts/app/scanner/_components/ScanToAlertDialog.tsx");
  assert.doesNotMatch(dialog, /can't be turned into alerts/);
  assert.match(dialog, /screenId: "alert-scanner"/);
  assert.match(src("server/alerts/adapters.ts"), /"alert-scanner": alertScanner,/);
  assert.match(src("shared/alerts.ts"), /"alert-scanner": "Scanner"/);
  assert.match(src("server/stockAlerts/vizActions/index.ts"), /"scan-alert-actions": scanAlertActions/);
  assert.match(src("scripts/verify-stock-alerts.mjs"), /"scan-alert-actions\.existingAlertKeys"/);
});
