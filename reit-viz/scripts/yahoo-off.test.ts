// Step 8 part 3 (docs/one-price-source-plan.md): with Yahoo off, nothing asks Yahoo. The daily hub, /api/intraday and
// search answer from the store (or FMP's search) or say "no prices: FMP has none"; the universe's lists leave out the
// names without prices, kept for lookups.
// npx tsx --tsconfig tsconfig.json --test scripts/yahoo-off.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dayOf, seriesOf } from "../server/bars/format";
import { BarStore } from "../server/bars/store";
import { setSourceSwitch } from "../server/bars/switch";
import { storeAnswer } from "../server/bars/hub";
import { fmpSearch } from "../server/bars/search";
import { noPricesWhy } from "../server/bars/index";
import { NO_PRICES, YAHOO_OFF, setYahooOffRule, yahooIsOff } from "../server/yahooGate";
import { fetchYahooPrices, fetchYahooPricesPaced, readCachedPrices, setStoreKeeper, setStorePriceSource } from "../server/yahooPrices";
import { fetchYahooIntraday, setStoreHourlySource } from "../server/intradayPrices";
import { joinUniverse, type AlertListing, type UniverseRow } from "../server/universeSync";

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

/** Any fetch while a test runs is a failure: nothing may reach Yahoo (or anything else) unasked. */
function noFetch(): { calls: string[]; restore: () => void } {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (u: any) => { calls.push(String(u)); throw new Error("no network in this test"); }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("the gate: Yahoo may be asked until the rule says it is off", () => {
  setYahooOffRule(null);
  assert.equal(yahooIsOff(), false);
  setYahooOffRule(() => true);
  assert.equal(yahooIsOff(), true);
  setYahooOffRule(null);
});

test("the daily hub: the store answers, a name it can't keep has no prices, and Yahoo is never asked", async () => {
  const s = new BarStore(tmp("off-store-"));
  const c = [10, 11];
  s.put("VOD.L", 1, { daily: seriesOf("daily", ["2024-01-02", "2024-01-03"].map(dayOf), [c, c, c, c, [5, 5]]) }, true);
  s.saveManifest();
  s.read().cursor = "2026-12-20T00:00:00Z";
  const switchDir = tmp("off-switch-");
  setSourceSwitch(true, switchDir);
  setStorePriceSource((ticker, sym) => storeAnswer(s, ticker, sym));
  const asked: Array<[string, boolean]> = [];
  let status: "none" | "pending" = "none";
  setStoreKeeper(async (ticker, sym, wait) => { asked.push([sym || ticker, wait]); return false; }, () => noPricesWhy({ status }));
  setYahooOffRule(() => true);
  const net = noFetch();
  try {
    assert.equal((await fetchYahooPrices("VOD.L")).source, "store");
    await assert.rejects(fetchYahooPrices("ZZQXNOSUCHNAME"), (e: Error) => e.message === NO_PRICES);
    await assert.rejects(fetchYahooPricesPaced("ZZQXNOSUCHNAME"), (e: Error) => e.message === NO_PRICES);
    // Not yet: the store is still filling it.
    status = "pending";
    await assert.rejects(fetchYahooPrices("SPYG"), (e: Error) => /^no prices yet/.test(e.message));
    // The cached reader starts the keep and answers nothing (no Yahoo cache file is read).
    assert.equal(readCachedPrices("SPYG"), null);
    assert.deepEqual(asked.map(([, w]) => w), [true, true, true, false]);
    // A caller that asks Yahoo itself is refused.
    await assert.rejects(fetchYahooPrices("VOD.L", true, { yahoo: true, why: "extension" }), (e: Error) => e.message === YAHOO_OFF);
    await assert.rejects(fetchYahooPrices("VOD.L", true, { full: true, why: "repair" }), (e: Error) => e.message === YAHOO_OFF);
    assert.equal(readCachedPrices("VOD.L", undefined, { yahoo: true, why: "compare" }), null);
    assert.deepEqual(net.calls, [], "nothing was fetched");
  } finally {
    net.restore();
    setYahooOffRule(null);
    setStoreKeeper(null);
    setStorePriceSource(null);
    setSourceSwitch(false, switchDir);
  }
});

test("hourly: the store's answer is the only one", async () => {
  setYahooOffRule(() => true);
  const net = noFetch();
  try {
    setStoreHourlySource(async () => "not-kept");
    await assert.rejects(fetchYahooIntraday("ZZQXNOSUCHNAME", "60m"), (e: Error) => e.message === "no hourly prices: FMP has none");
    setStoreHourlySource(async () => { throw new Error("the alert stack didn't answer"); });
    await assert.rejects(fetchYahooIntraday("ZZQXNOSUCHNAME", "60m"), (e: Error) => /^no hourly prices yet/.test(e.message));
    assert.deepEqual(net.calls, [], "nothing was fetched");
  } finally {
    net.restore();
    setStoreHourlySource(null);
    setYahooOffRule(null);
  }
});

test("why a name has no prices: FMP has none, or not yet", () => {
  assert.equal(noPricesWhy(null), NO_PRICES);
  assert.equal(noPricesWhy({ status: "none" }), NO_PRICES);
  assert.match(noPricesWhy({ status: "pending" }), /^no prices yet: the store is fetching/);
  assert.match(noPricesWhy({ status: "unasked" }), /^no prices yet: the store couldn't ask FMP/);
  assert.match(noPricesWhy({ status: "kept" }), /^no prices yet: the copy of the store hasn't synced/);
});

test("search: FMP's symbol hits, then its name hits, without what the store holds; a refusal adds nothing", async () => {
  const urls: string[] = [];
  const fetchFn = (async (u: any) => {
    const url = String(u);
    urls.push(url);
    const body = url.includes("search-symbol")
      ? [{ symbol: "^FTSE", name: "FTSE 100", exchange: "INDEX" }, { symbol: "VOD.L", name: "Vodafone", exchange: "LSE" }]
      : [{ symbol: "^ftse", name: "FTSE 100", exchange: "INDEX" }, { symbol: "GCUSD", name: "Gold Futures", exchange: "COMMODITY" }];
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const hits = await fmpSearch("ftse", "KEY", (s) => s === "VOD.L", { fetchFn });
  assert.deepEqual(hits, [
    { symbol: "^FTSE", name: "FTSE 100", exchange: "INDEX", source: "fmp" },
    { symbol: "GCUSD", name: "Gold Futures", exchange: "COMMODITY", source: "fmp" },
  ]);
  assert.equal(urls.length, 2);
  assert.ok(urls.every((u) => u.startsWith("https://financialmodelingprep.com/stable/search-")));
  const refused = (async () => new Response(JSON.stringify({ "Error Message": "Limit Reach" }), { status: 200 })) as typeof fetch;
  assert.deepEqual(await fmpSearch("ftse", "KEY", () => false, { fetchFn: refused }), []);
  assert.deepEqual(await fmpSearch("ftse", "", () => false, { fetchFn }), [], "no key, no search");
});

test("the universe: with Yahoo off, rows and listings without prices leave the lists, kept for lookups", () => {
  const listing = (symbol: string, country = "United Kingdom"): AlertListing => ({
    symbol, name: symbol, exchange: "LSE", country, isin: "", assetType: "Stock", rbicsEconomy: "", rbicsSector: "",
    rbicsSubsector: "", rbicsIndustryGroup: "", rbicsIndustry: "", rbicsSubindustry: "",
  });
  const rows: UniverseRow[] = [
    { ticker: "VOD-GB", fdsTicker: "VOD-GB", name: "Vodafone" },
    { ticker: "HEDEF-TR", fdsTicker: "HEDEF-TR", name: "Hedef" },
    { ticker: "TLV-RO", fdsTicker: "TLV-RO", name: "Banca Transilvania" },
  ];
  const listings = [listing("VOD.L"), listing("HEDEF.IS", "Turkey"), listing("005930.KS", "South Korea"), listing("000660.KS", "South Korea")];
  const priced = (s: string) => s === "VOD.L" || s === "005930.KS";
  const on = joinUniverse(rows, listings, "bloomberg", priced);
  const by = new Map(on.records.map((r) => [r.ticker, r]));
  assert.equal(by.get("VOD-GB")!.listed, undefined);
  assert.deepEqual([by.get("HEDEF-TR")!.listed, by.get("HEDEF-TR")!.prices], [false, false], "a listing FMP has no bars for");
  assert.deepEqual([by.get("TLV-RO")!.listed, by.get("TLV-RO")!.prices, by.get("TLV-RO")!.fmp], [false, false, false], "a row FMP can't price");
  assert.equal(by.get("005930.KS")!.listed, undefined);
  assert.deepEqual([by.get("000660.KS")!.listed, by.get("000660.KS")!.prices], [false, false], "an added listing without bars");
  assert.equal(on.stats.noPrices, 3);
  // Yahoo on: as before.
  const off = joinUniverse(rows, listings, "bloomberg");
  assert.ok(off.records.every((r) => r.prices === undefined));
  assert.equal(off.stats.noPrices, undefined);
  assert.equal(off.records.find((r) => r.ticker === "TLV-RO")!.listed, undefined);
});
