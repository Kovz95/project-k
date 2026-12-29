// Futures (docs/futures-plan.md): viz's copy of the contract table, session and estimated rolls is the alert database's,
// and nothing in viz reads a future as an exchange rate, a company or a dollar volume.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/futures.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FUTURES, futureOf, futuresOpen, futuresRollDays, futuresSessionDay, isFuture, recentRoll, rollMarks, searchFutures } from "../shared/futures";
import { isReferenceSeries } from "../server/bars/hub";
import { searchStore, seriesHits } from "../server/bars/search";
import { marketStateOf, quoteDayOf } from "../server/bars/quotes";
import { currencyUnit } from "../server/adv";
import { joinUniverse, type AlertListing } from "../server/universeSync";
import { buildAutoBasketDefs } from "../client/src/lib/autoBasketsCore";
import { applyStockDatabaseFilters, defaultStockDatabaseFilters } from "../client/src/stock-alerts/app/database/stock/_components/types";
import { auditSkipReason } from "../shared/auditSkip";
import { finishRuleFor, periodFinished } from "../shared/formingPeriod";

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "stockalert", "calendar", "testdata", "futures.json"), "utf8")) as
  { symbol: string; name: string; sector: string; currency: string; months: string; roll: Record<string, unknown>; rolls: string[] }[];

/** A New York wall-clock time in UTC milliseconds. */
const ny = (s: string, dst = false) => Date.parse(`${s.replace(" ", "T")}:00${dst ? "-04:00" : "-05:00"}`);

test("the table and eight years of roll days are Go's", () => {
  assert.equal(fixture.length, 40);
  assert.deepEqual(FUTURES.map((f) => ({ ...f, rolls: futuresRollDays(f.symbol, "2020-01-01", "2027-12-31") })), fixture);
});

test("the session: 18:00 New York to 17:00, Sunday evening is Monday's, a holiday's morning the next session's", () => {
  for (const [at, dst, open, day] of [
    ["2026-12-20 17:59", false, false, "2026-12-21"],
    ["2026-12-20 18:00", false, true, "2026-12-21"],
    ["2026-12-21 16:59", false, true, "2026-12-21"],
    ["2026-12-21 17:30", false, false, "2026-12-21"],
    ["2026-07-01 18:30", true, true, "2026-07-02"],
    ["2026-12-24 19:00", false, false, "2026-12-28"],
    ["2026-11-26 10:00", false, false, "2026-11-27"],
  ] as const) {
    assert.equal(futuresOpen(ny(at, dst)), open, `${at} open`);
    assert.equal(futuresSessionDay(ny(at, dst)), day, `${at} day`);
  }
});

test("a roll is recent for three sessions", () => {
  assert.equal(recentRoll("NGUSD", ny("2026-10-27 12:00", true)), null);
  assert.equal(recentRoll("NGUSD", ny("2026-10-27 19:00", true)), "2026-10-28");
  assert.equal(recentRoll("ngusd", ny("2026-10-30 16:00", true)), "2026-10-28");
  assert.equal(recentRoll("NGUSD", ny("2026-11-02 12:00")), null);
  assert.equal(recentRoll("AAPL", ny("2026-10-28 18:30", true)), null);
});

test("chart marks: the first drawn bar of the roll's session, on daily, weekly and hourly bars, and either leg of a pair", () => {
  const daily = ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30"];
  assert.deepEqual(rollMarks("NGUSD", daily), [{ time: "2026-10-28", index: 2, day: "2026-10-28" }]);
  assert.deepEqual(rollMarks("NGUSD", ["2026-10-23", "2026-10-30", "2026-11-06"]).map((m) => m.time), ["2026-10-30"]);
  // Hourly bars carry seconds: the roll's session opens the evening before.
  const h = (s: string) => ny(s, true) / 1000;
  const hours = ["2026-10-27 15:00", "2026-10-27 16:00", "2026-10-27 18:00", "2026-10-27 19:00", "2026-10-28 09:00"].map(h);
  assert.deepEqual(rollMarks("NGUSD", hours), [{ time: hours[2], index: 2, day: "2026-10-28" }]);
  assert.deepEqual(rollMarks("AAPL/NGUSD", daily).map((m) => m.day), ["2026-10-28"]);
  assert.deepEqual(rollMarks("AAPL", daily), []);
  // No roll day shows in FMP's bars for coffee, and before 2023 FMP rolled on other days: no mark rather than a wrong one.
  assert.deepEqual(rollMarks("KCUSX", ["2026-01-05", "2026-06-30", "2026-12-24"]), []);
  assert.deepEqual(rollMarks("ESUSD", ["2021-03-15", "2021-06-15", "2022-12-13"]), []);
  assert.deepEqual(rollMarks("NGUSD", []), []);
  assert.deepEqual(rollMarks("NGUSD", ["2026-01-05", "2026-10-28", "2026-12-28"]).map((m) => m.day), ["2026-10-28"], "a roll with no bar near it is left out, and December's is the 29th");
});

test("a future is never read as an exchange rate", () => {
  for (const f of FUTURES) assert.equal(isReferenceSeries(f.symbol), false, f.symbol);
  for (const s of ["GBPUSD", "USDJPY", "BTCUSD", "^VIX"]) assert.equal(isReferenceSeries(s), true, s);
  const listings = FUTURES.map((f) => ({ symbol: f.symbol, name: f.name, exchange: "FUTURES" }));
  const hits = searchStore("silver", listings, () => true, seriesHits(["GBPUSD"]));
  assert.deepEqual(hits.map((x) => x.symbol).sort(), ["SILUSD", "SIUSD"]);
  assert.equal(searchStore("RTYUSD", listings, () => true, [])[0].name, "E-Mini Russell 2000");
});

test("search: a future is found by symbol, root, name, sector and \"futures\"", () => {
  const f = (q: string) => searchFutures(q).map((h) => h.future.symbol);
  for (const q of ["CL", "clusd", "/CL", "CL=F", " cl "]) assert.equal(f(q)[0], "CLUSD", q);
  assert.deepEqual(f("gold"), ["GCUSD", "MGCUSD"], "the name itself before a name with it");
  assert.deepEqual(f("gold futures"), f("gold"));
  assert.deepEqual(f("oil").slice(0, 2), ["CLUSD", "BZUSD"]);
  assert.deepEqual(f("10-year"), ["ZNUSD"]);
  assert.deepEqual(f("s&p"), ["ESUSD"]);
  assert.deepEqual(f("cattle"), ["LEUSX", "GFUSX"]);
  assert.equal(f("energy").length, 5);
  for (const q of ["futures", "fut", "Futures "]) assert.equal(f(q).length, 40, q);
  for (const q of ["", "  ", "g", "go", "fu", "AAPL", "microsoft"]) assert.deepEqual(f(q), [], q);
  for (const x of FUTURES) assert.equal(f(x.name)[0], x.symbol, x.name);
});

test("the store's search: a future isn't hidden by companies named alike, and doesn't take their place", () => {
  const co = (symbol: string, name: string, marketValue: number) => ({ symbol, name, exchange: "NYSE", marketValue });
  const listings = [
    ...FUTURES.map((x) => ({ symbol: x.symbol, name: x.name, exchange: "FUTURES" })),
    co("GOLD", "Gold.com, Inc.", 1), ...Array.from({ length: 15 }, (_, i) => co(`G${i}Q`, `Gold Miner ${i}`, i)),
    co("CL", "Colgate-Palmolive", 9), co("MSFT", "Microsoft", 99), co("NF", "Nanhua Futures", 5),
  ];
  const find = (q: string) => searchStore(q, listings, () => true, []).map((h) => h.symbol);
  assert.deepEqual(find("gold").slice(0, 2), ["GOLD", "GCUSD"]);
  assert.equal(find("gold").at(-1), "MGCUSD", "found past the ten");
  assert.deepEqual(find("CL").slice(0, 2), ["CL", "CLUSD"], "a listing's own symbol first");
  assert.equal(find("micro")[0], "MSFT");
  assert.ok(find("micro").includes("MGCUSD"));
  assert.equal(find("futures").slice(0, 40).length, 40);
  assert.deepEqual([find("futures")[0], find("futures")[40]], ["ESUSD", "NF"]);
  const none = searchStore("gold", listings, (s) => !s.endsWith("USD"), []).map((h) => h.symbol);
  assert.ok(!none.includes("GCUSD") && !none.includes("MGCUSD"), "only futures the store holds");
});

test("quotes: the session's state and day; cents are a hundredth of a dollar", () => {
  assert.equal(marketStateOf("COMMODITY", ny("2026-12-20 19:00")), "REGULAR");
  assert.equal(marketStateOf("COMMODITY", ny("2026-12-19 12:00")), "CLOSED");
  assert.equal(quoteDayOf("COMMODITY", ny("2026-12-20 19:00") / 1000), "2026-12-21");
  assert.deepEqual(currencyUnit(futureOf("ZCUSX")!.currency), { major: "USD", per: 100 });
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "server", "adv.ts"), "utf8"), /isFuture\(/);
});

test("the Global Universe holds companies: a future adds no row", () => {
  const l = (symbol: string, assetType: string): AlertListing => ({ symbol, name: symbol, exchange: "X", country: "UNITED STATES", isin: "", assetType,
    rbicsEconomy: "", rbicsSector: "", rbicsSubsector: "", rbicsIndustryGroup: "", rbicsIndustry: "", rbicsSubindustry: "" });
  const { records, stats } = joinUniverse([], [l("AAPL", "Stock"), l("ESUSD", "Future"), l("SPY", "ETF")], "factset");
  assert.deepEqual(records.map((r) => r.ticker), ["AAPL"]);
  assert.equal(stats.added, 1);
});

test("the pickers' groups and the asset type filter", () => {
  const defs = buildAutoBasketDefs({ workbook: [], globalRecords: [], tags: { columns: [], values: {} } as any, tagKeys: () => [] });
  const by = new Map(defs.map((d) => [d.id, d]));
  assert.equal(by.get("auto:futures:All futures")!.tickers.length, 40);
  assert.deepEqual(by.get("auto:futures:Energy")!.tickers, ["CLUSD", "BZUSD", "NGUSD", "RBUSD", "HOUSD"]);
  assert.equal(defs.reduce((n, d) => n + d.tickers.length, 0), 80, "each future is in one sector");
  const row = (symbol: string, assetType: string) => ({ symbol, assetType, etfIssuer: "", rbicsEconomy: "" }) as any;
  const rows = [row("AAPL", "Stock"), row("SPY", "ETF"), row("ESUSD", "Future")];
  const pick = (assetType: "All" | "Stocks" | "ETFs" | "Futures") => applyStockDatabaseFilters(rows, { ...defaultStockDatabaseFilters, assetType }).map((r) => r.symbol);
  assert.deepEqual([pick("Stocks"), pick("ETFs"), pick("Futures"), pick("All").length], [["AAPL"], ["SPY"], ["ESUSD"], 3]);
});

test("a skipped futures check says why, and a holiday week is finished on its last session", () => {
  assert.match(auditSkipReason({ triggerReason: "no_new_bar" })!, /didn't trade/);
  assert.equal(isFuture("ESUSD"), true);
  assert.equal(periodFinished("2026-12-24", "weekly", finishRuleFor("ESUSD", "2026-12-24")), true);
});
