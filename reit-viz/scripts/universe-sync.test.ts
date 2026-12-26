// The Global Universe ↔ alert price database sync (docs/universe-sync-plan.md):
// the FactSet → FMP converter, the respelling list against migration 021, and the
// join viz serves at /api/global-universe/live.
//   npx tsx --test reit-viz/scripts/universe-sync.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fdsToAlertSymbols, fdsOnFmp, RESPELL, NOT_ON_FMP } from "@shared/alertSymbols";
import RESPELLINGS from "@shared/alertSymbolRespellings.json";
import { joinUniverse, type AlertListing, type UniverseRow } from "../server/universeSync";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.join(here, "..", "..", "stockalert", "database", "sql", "migrations", "021_respell_listings_fmp_quotes.sql");

test("fdsToAlertSymbols: a FactSet listing → the alert database's symbol(s), first choice first", () => {
  const cases: [string, string[]][] = [
    ["AAPL", ["AAPL"]],
    ["BRK.B-US", ["BRK-B"]],
    ["COMP.EQ-US", ["COMP"]],
    ["BT.A-GB", ["BT-A.L"]],
    ["500325-IN", ["RELIANCE.BO"]],
    ["CHP.UT-CA", ["CHP-UN.TO"]],
    ["ISB-IS", ["ISB.IC"]],
    ["AGUAS.A-CL", ["AGUAS-A.SN"]],
    // FMP's spelling, then the screen loader's (the listing as June's load wrote it).
    ["ANDINA.B-CL", ["ANDINA-B.SN", "ANDINA.B.SN"]],
    ["700-HK", ["0700.HK"]],
    ["ASELS.E-TR", ["ASELS.IS"]],
    ["VOLV.B-SE", ["VOLV-B.ST"]],
    ["NOVO.B-DK", ["NOVO-B.CO"]],
    // Two venues: the main board first.
    ["2330-TW", ["2330.TW", "2330.TWO"]],
    ["005930-KR", ["005930.KS", "005930.KQ"]],
    ["H2O-RO", ["H2O.BU"]],
  ];
  for (const [fds, want] of cases) assert.deepEqual(fdsToAlertSymbols(fds), want, fds);
  assert.deepEqual(fdsToAlertSymbols(""), []);
});

test("fdsOnFmp: the markets and names FMP has no prices for", () => {
  for (const fds of ["H2O-RO", "KOEI-HR", "GR6-BG", "NLBR-SI", "LIVEPOLC.1-MX", "ARION-IS"]) assert.equal(fdsOnFmp(fds), false, fds);
  for (const fds of ["AAPL", "ISB-IS", "500325-IN", "2330-TW", "SHEL-GB"]) assert.equal(fdsOnFmp(fds), true, fds);
});

test("the respelling list and migration 021 move the same listings", () => {
  const sql = fs.readFileSync(MIGRATION, "utf-8");
  const values = sql.slice(sql.indexOf("INSERT INTO listing_respell"), sql.indexOf(";", sql.indexOf("INSERT INTO listing_respell")));
  const rows = [...values.matchAll(/\('((?:[^']|'')+)', '((?:[^']|'')+)', (NULL|'[^']+')\)/g)].map((m) => {
    const ex = m[3] === "NULL" ? null : m[3].slice(1, -1);
    const un = (s: string) => s.replace(/''/g, "'");
    return ex ? [un(m[1]), un(m[2]), ex] : [un(m[1]), un(m[2])];
  });
  assert.deepEqual(rows, RESPELLINGS.respell);
  assert.equal(RESPELL.size, RESPELLINGS.respell.length);
  // No new spelling is itself respelled, and none goes to a name FMP can't price.
  for (const [, to] of RESPELLINGS.respell) {
    assert.ok(!RESPELL.has(to), to);
    assert.ok(!NOT_ON_FMP.has(to), to);
  }
  // Every retired listing is one the converter calls "not on FMP".
  const retired = /WHERE s\.symbol IN \(([^)]+)\)/.exec(sql)![1].match(/'[^']+'/g)!.map((s) => s.slice(1, -1));
  assert.equal(retired.length, 10);
  const fdsOf: Record<string, string> = { "ARION.IS": "ARION-IS", "LIVEPOLC.1.MX": "LIVEPOLC.1-MX", "KOEI.HR": "KOEI-HR", "GR6.BG": "GR6-BG", "NLBR.SI": "NLBR-SI" };
  for (const sym of retired) {
    const fds = fdsOf[sym] ?? sym.replace(/\.BU$/, "-RO");
    assert.equal(fdsOnFmp(fds), false, sym);
  }
});

const L = (symbol: string, over: Partial<AlertListing> = {}): AlertListing => ({
  symbol, name: symbol, exchange: "", country: "", isin: "", assetType: "Stock",
  rbicsEconomy: "Finance", rbicsSector: "Banking", rbicsSubsector: "Banking", rbicsIndustryGroup: "Banks",
  rbicsIndustry: "Banks", rbicsSubindustry: "Banks", ...over,
});

test("joinUniverse: listed, hidden, not on FMP, and the alert listings no file row covers", () => {
  const file: UniverseRow[] = [
    { ticker: "AAPL", fdsTicker: "AAPL-US", name: "Apple Inc.", nation: "UNITED STATES" },
    { ticker: "BP6MXD", fdsTicker: "SHEL-GB", name: "Shell Plc", nation: "UNITED KINGDOM" },
    { ticker: "500325", fdsTicker: "500325-IN", name: "Reliance Industries Limited", nation: "INDIA" },
    // Delisted: the alert database dropped it.
    { ticker: "LABS", fdsTicker: "LABS-GB", name: "Labs Co", nation: "UNITED KINGDOM" },
    // FMP has no prices for Bucharest: kept, priced from Yahoo.
    { ticker: "H2O", fdsTicker: "H2O-RO", name: "Hidroelectrica", nation: "ROMANIA" },
    // Twin rows of one listing: the second finds no free listing.
    { ticker: "TWIN1", fdsTicker: "TWN-US", name: "Twin", nation: "UNITED STATES" },
    { ticker: "TWIN2", fdsTicker: "TWN-US", name: "Twin", nation: "UNITED STATES" },
  ];
  const listings = [
    L("AAPL", { name: "Apple Inc.", country: "UNITED STATES" }),
    L("SHEL.L", { name: "Shell plc", country: "UNITED KINGDOM" }),
    L("RELIANCE.BO", { name: "Reliance Industries Ltd", country: "INDIA" }),
    L("TWN", { name: "Twin" }),
    L("005930.KS", { name: "Samsung Electronics Co., Ltd.", country: "KOREA", exchange: "KOREA", closingPrice: 55000, avgDailyVolume: 0.5, marketValue: 250000 }),
    L("SPY", { assetType: "ETF" }),
  ];
  const { records, stats } = joinUniverse(file, listings, "factset");
  const by = new Map(records.map((r) => [r.ticker, r]));
  assert.equal(by.get("AAPL")!.alertSymbol, "AAPL");
  assert.equal(by.get("BP6MXD")!.alertSymbol, "SHEL.L");
  assert.equal(by.get("500325")!.alertSymbol, "RELIANCE.BO");
  assert.equal(by.get("LABS")!.listed, false);
  assert.equal(by.get("H2O")!.fmp, false);
  assert.notEqual(by.get("H2O")!.listed, false);
  assert.equal(by.get("TWIN1")!.alertSymbol, "TWN");
  assert.equal(by.get("TWIN2")!.listed, false);
  // Korea comes in from the alert database, RBICS and all; ETFs stay alert-only.
  const kr = by.get("005930.KS")!;
  assert.equal(kr.source, "alert");
  assert.equal(kr.sector, "Banking");
  assert.equal(kr.dollarVolMM, 27500);
  assert.ok(!by.has("SPY"));
  assert.equal(stats.fileRows, 7);
  assert.equal(stats.matched, 4);
  assert.deepEqual(stats.hidden.map((h) => h.ticker), ["LABS", "TWIN2"]);
  assert.deepEqual(stats.notOnFmp.map((h) => h.ticker), ["H2O"]);
  assert.equal(stats.added, 1);
  assert.deepEqual(stats.addedByCountry, { KOREA: 1 });
  assert.equal(stats.alertEtfs, 1);
  // Case, punctuation and Ltd/Limited aren't drift.
  assert.equal(stats.drift.name, 0);
  assert.equal(stats.drift.nation, 0);

  // Bloomberg mode classifies by BICS: an added name goes in unclassified.
  const bbg = joinUniverse(file, listings, "bloomberg").records.find((r) => r.ticker === "005930.KS")!;
  assert.equal(bbg.sector, "");
  assert.equal(bbg.economy, "");
});

test("joinUniverse on both real files: the same rows listed in either mode", () => {
  const read = (name: string) => {
    const raw = JSON.parse(fs.readFileSync(path.join(here, "..", "client", "public", "data", name), "utf-8"));
    return (Array.isArray(raw) ? raw : raw.records) as UniverseRow[];
  };
  const fact = read("global-universe.factset.json");
  const bbg = read("global-universe.json");
  // A listing for every file row's first choice but the ones FMP can't price (retired by 021).
  const codes = fact.map((r) => String(r.fdsTicker || r.ticker));
  const listings = [...new Set(codes.filter(fdsOnFmp).map((c) => fdsToAlertSymbols(c)[0]).filter(Boolean))].map((s) => L(s));
  const a = joinUniverse(fact, listings, "factset");
  const b = joinUniverse(bbg, listings, "bloomberg");
  const listed = (rs: UniverseRow[]) => rs.filter((r) => r.listed !== false).map((r) => r.ticker).sort();
  assert.deepEqual(listed(a.records), listed(b.records));
  assert.equal(a.stats.added, 0);
  assert.ok(a.stats.notOnFmp.length >= 8, `not on FMP: ${a.stats.notOnFmp.length}`);
});
