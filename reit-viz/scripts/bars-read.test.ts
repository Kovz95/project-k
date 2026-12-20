// Reading viz's copy of the alert price store by viz ticker (server/bars/read.ts, docs/one-price-source-plan.md
// step 5): the dividend adjustment (shared/adjustedCloses.ts), the store's bars in the daily readers' shape, and the
// hub answering from the store once the copy has synced (server/bars/hub.ts; part 2; the only source since step 8
// part 3b), and the workbook switch's data stamp (switch.ts).
// npx tsx --tsconfig tsconfig.json --test scripts/bars-read.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adjustedCloses, dividendFactors } from "../shared/adjustedCloses";
import { dayOf, seriesOf } from "../server/bars/format";
import { BarStore } from "../server/bars/store";
import { storePrices, storePricesOfSymbol, storeSymbolOf } from "../server/bars/read";
import { isReferenceSeries, resolveHeld, seriesSpellings, storeAnswer, sourceStats, yahooSpelling } from "../server/bars/hub";
import { searchStore, seriesHits } from "../server/bars/search";
import { hourlyFromResponse } from "../server/bars/hourly";
import { FMP_QUOTE_BATCH, fmpQuotes, marketStateOf } from "../server/bars/quotes";
import { currencyUnit } from "../server/adv";
import { resetSourceSwitchForTests, setWorkbookSwitch, sourceStamp, sourceSwitch } from "../server/bars/switch";
import { exchangeOf } from "../server/bars/periodsCheck";
import { BAR_FIELDS, barsRow, closesTail } from "../server/bars/bulkRows";
import { yahooMemberSeries, yahooOwnCloses } from "../server/basketYahoo";
import { fetchWholeHistory, fetchYahooPrices, fetchYahooPricesPaced, readCachedPrices, setStorePriceSource, type YahooPriceData } from "../server/yahooPrices";

const close = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test("a dividend scales every close before its ex-date by 1 − dividend ÷ the close before it", () => {
  const days = [1, 2, 3, 4, 5], closes = [10, 10, 10, 9.5, 9.5];
  assert.deepEqual([...adjustedCloses(days, closes, [4], [0.5])], [9.5, 9.5, 9.5, 9.5, 9.5]);
  // Two dividends multiply; the older one is scaled by its own close.
  const two = adjustedCloses([1, 2, 3, 4], [20, 19, 18, 18], [2, 4], [1, 0.9]);
  assert.ok(close(two[3], 18) && close(two[2], 18 * 0.95) && close(two[1], 19 * 0.95) && close(two[0], 20 * 0.95 * (1 - 1 / 20)));
  // An ex-date between two bars (a holiday) uses the close before it.
  assert.ok(close(adjustedCloses([1, 3], [10, 9], [2], [1])[0], 9));
  // Two dividends on one ex-date both apply.
  assert.ok(close(adjustedCloses([1, 2], [10, 9], [2, 2], [0.5, 0.5])[0], 10 * 0.95 * 0.95));
});

test("a dividend that can't be applied changes nothing", () => {
  const days = [10, 11, 12], closes = [5, 5, 5];
  // Before the first bar, after the last (not ex yet), at or above the price, zero, negative, not a number.
  for (const [ex, amt] of [[9, 1], [13, 1], [12, 5], [12, 6], [12, 0], [12, -1], [12, NaN]] as const) {
    assert.deepEqual([...adjustedCloses(days, closes, [ex], [amt])], closes, `ex ${ex}, ${amt}`);
    assert.deepEqual([...dividendFactors(days, closes, [ex], [amt])], [1]);
  }
  // A close that isn't a number stays one, and doesn't spoil the others.
  const a = adjustedCloses([1, 2, 3], [NaN, 10, 9], [3], [1]);
  assert.ok(Number.isNaN(a[0]) && close(a[1], 9) && a[2] === 9);
  // On the ex-date and after: the close itself.
  assert.deepEqual([...adjustedCloses([1, 2], [10, 9], [2], [1])].slice(1), [9]);
});

function storeWith(entries: Record<string, { days: string[]; closes: number[]; divs?: [string, number][] }>): BarStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bars-read-"));
  const s = new BarStore(dir);
  for (const [t, e] of Object.entries(entries)) {
    const days = e.days.map(dayOf), c = e.closes;
    const daily = seriesOf("daily", days, [c.map((x) => x * 0.99), c.map((x) => x * 1.01), c.map((x) => x * 0.98), c, c.map(() => 1000)]);
    const divs = e.divs ?? [];
    const dividends = seriesOf("dividends", divs.map(([d]) => dayOf(d)), [divs.map(([, a]) => a), divs.map(([, a]) => a)]);
    s.put(t, 1, { daily, ...(divs.length ? { dividends } : {}) }, true);
  }
  s.saveManifest();
  return s;
}

test("a store symbol's bars read as the daily readers take them, adjusted by its dividends", () => {
  const s = storeWith({ "VOD.L": { days: ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"], closes: [70, 72, 0, 68], divs: [["2024-01-05", 3.6], ["2023-06-01", 2], ["2024-02-01", 4]] } });
  const p = storePricesOfSymbol(s, "VOD.L")!;
  assert.equal(p.source, "store");
  assert.equal(p.symbol, "VOD.L");
  // The bar with no close is left out.
  assert.deepEqual(p.dates, ["2024-01-02", "2024-01-03", "2024-01-05"]);
  assert.deepEqual(p.closes, [70, 72, 68]);
  assert.equal(p.highs.length, 3);
  assert.equal(p.finalThrough, "2024-01-05");
  // Only the dividend inside the bars' span counts: 1 − 3.6 ÷ 72 = 0.95.
  assert.deepEqual(p.dividends, { count: 1, applied: 1 });
  assert.ok(close(p.adjCloses[0], 70 * 0.95) && close(p.adjCloses[1], 72 * 0.95) && p.adjCloses[2] === 68);
  assert.equal(storePricesOfSymbol(s, "NOPE.L"), null);
});

test("a viz ticker finds its store symbol: the ticker, or the alert app's spelling of it", () => {
  const s = storeWith({
    AAPL: { days: ["2024-01-02"], closes: [190] },
    "BRK-B": { days: ["2024-01-02"], closes: [360] },
  });
  assert.equal(storeSymbolOf(s, "aapl"), "AAPL");
  // Yahoo and FMP write a share class with a dash.
  assert.equal(storeSymbolOf(s, "BRK.B"), "BRK-B");
  assert.equal(storeSymbolOf(s, "MSFT"), null);
  assert.equal(storePrices(s, "MSFT"), null);
  assert.equal(storePrices(s, "brk.b")?.ticker, "BRK.B");
});

test("the periods check counts by a store symbol's exchange suffix", () => {
  assert.equal(exchangeOf("BBOX.L"), "L");
  assert.equal(exchangeOf("BRK-B"), "US");
});

test("the hub answers a name the copy holds from it, from 2010, once the copy has synced; the stamp is the workbook switch's", () => {
  const s = storeWith({
    "VOD.L": { days: ["2009-12-30", "2009-12-31", "2010-01-04", "2010-01-05"], closes: [100, 100, 98, 97], divs: [["2010-01-04", 2]] },
    "OLD.L": { days: ["2008-01-02", "2009-06-01"], closes: [5, 6] },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bars-switch-"));
  // The switch file: the workbook switch only (an old file's store, hourly and Yahoo fields are ignored).
  fs.writeFileSync(path.join(dir, "source.json"), JSON.stringify({ store: true, at: "x", hourly: true, yahooOff: true }));
  resetSourceSwitchForTests();
  assert.deepEqual(sourceSwitch(dir), { workbook: false, workbookAt: null });
  assert.equal(sourceStamp(), "");
  const on = setWorkbookSwitch(true, dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "source.json"), "utf8")), on);
  assert.equal(sourceStamp(), `workbook:${on.workbookAt}`);
  setWorkbookSwitch(false, dir);
  assert.equal(sourceStamp(), "");
  resetSourceSwitchForTests();
  s.read().cursor = "2026-12-19T00:00:00Z";
  const before = sourceStats();
  const a = storeAnswer(s, "vod.l", "VOD.L")!;
  assert.equal(a.source, "store");
  assert.equal(a.ticker, "VOD.L");
  // From 2010 (HISTORY_START); adjusted over the whole history first (1 − 2 ÷ 100 before 2010-01-04).
  assert.deepEqual(a.dates, ["2010-01-04", "2010-01-05"]);
  assert.deepEqual(a.closes, [98, 97]);
  assert.deepEqual(a.adjCloses, [98, 97]);
  assert.equal(a.finalThrough, "2010-01-05");
  assert.ok(!("symbol" in a) && !("dividends" in a), "the hub's shape only");
  // A name the copy doesn't hold, or holds only before 2010: no answer (the hub asks the store to keep it).
  assert.equal(storeAnswer(s, "MSFT", "MSFT"), null);
  assert.equal(storeAnswer(s, "OLD.L", "OLD.L"), null);
  // Looked up by the resolved symbol when the ticker as asked isn't held (a Global Universe id → its listing).
  assert.equal(storeAnswer(s, "054052", "VOD.L")?.ticker, "VOD.L");
  const after = sourceStats();
  assert.deepEqual([after.answered - before.answered, after.notHeld - before.notHeld], [2, 2]);
  // A copy that hasn't finished its first sync answers nothing.
  s.read().cursor = null;
  assert.equal(storeAnswer(s, "VOD.L", "VOD.L"), null);
});

test("Charts' answer is a name's whole history, from its first stored bar, adjusted as the hub's (step 8 part 4)", () => {
  const s = storeWith({
    "VOD.L": { days: ["2009-12-30", "2009-12-31", "2010-01-04", "2010-01-05"], closes: [100, 100, 98, 97], divs: [["2010-01-04", 2]] },
    "OLD.L": { days: ["2008-01-02", "2009-06-01"], closes: [5, 6] },
  });
  s.read().cursor = "2026-12-19T00:00:00Z";
  const whole = storeAnswer(s, "VOD.L", "VOD.L", undefined, "")!;
  assert.deepEqual(whole.dates, ["2009-12-30", "2009-12-31", "2010-01-04", "2010-01-05"]);
  assert.deepEqual(whole.closes, [100, 100, 98, 97]);
  // The same adjustment as the hub's 2010 answer: the days they share agree.
  assert.deepEqual(whole.adjCloses.slice(2), storeAnswer(s, "VOD.L", "VOD.L")!.adjCloses);
  assert.ok(close(whole.adjCloses[0], 98));
  // A name held only before 2010 has its bars for Charts, none for the 2010 readers.
  assert.deepEqual(storeAnswer(s, "OLD.L", "OLD.L", undefined, "")?.closes, [5, 6]);
  assert.equal(storeAnswer(s, "OLD.L", "OLD.L"), null);
});

test("part 3: FX rates, crypto and indices are found under FMP's spellings, a rate either way round; a listing carries its currency", () => {
  const first = (y: string) => seriesSpellings(y).map((x) => `${x.symbol}${x.invert ? "⁻¹" : ""} ${x.currency}`).join(", ");
  assert.equal(first("GBPUSD=X"), "GBPUSD USD, USDGBP⁻¹ USD");
  assert.equal(first("jpyusd=x"), "JPYUSD USD, USDJPY⁻¹ USD");
  assert.equal(first("JPY=X"), "USDJPY JPY, JPYUSD⁻¹ JPY");
  assert.equal(first("BTC-USD"), "BTCUSD USD");
  assert.equal(first("^VIX"), "^VIX USD");
  assert.equal(first("VXX"), "VXX USD");
  assert.deepEqual(["SPY", "7203.T", "BRK-B"].map(first), ["", "", ""]);
  assert.deepEqual(["USDJPY", "GBPUSD", "BTCUSD", "^TNX"].map(yahooSpelling), ["JPY=X", "GBPUSD=X", "BTC-USD", "^TNX"]);
  assert.deepEqual(["USDJPY", "GBPUSD", "BTCUSD", "^TNX", "VXX", "SPY", "7203.T"].map(isReferenceSeries), [true, true, true, true, true, false, false]);
  const days = ["2026-12-17", "2026-12-18"];
  const s = storeWith({
    GBPUSD: { days, closes: [1.278, 1.277] }, USDJPY: { days, closes: [156.25, 160] }, BTCUSD: { days, closes: [44784, 45724] },
    "^VIX": { days, closes: [20.38, 17.39] }, SPY: { days, closes: [719, 727] }, "VOD.L": { days, closes: [70, 72] }, "NEW.L": { days, closes: [5, 6] },
  });
  s.read().cursor = "2026-12-19T00:00:00Z";
  const currencyOf = (sym: string) => ({ SPY: "USD", "VOD.L": "GBp" } as Record<string, string>)[sym];
  {
    const fx = storeAnswer(s, "GBPUSD=X", "GBPUSD=X", currencyOf)!;
    assert.deepEqual([fx.ticker, fx.closes, fx.currency, fx.source], ["GBPUSD=X", [1.278, 1.277], "USD", "store"]);
    assert.deepEqual(storeAnswer(s, "BTC-USD", "BTC-USD", currencyOf)?.closes, [44784, 45724]);
    // A rate held the other way round is inverted: each price its reciprocal, the high the low's.
    const jpy = storeAnswer(s, "JPYUSD=X", "JPYUSD=X", currencyOf)!;
    assert.deepEqual([jpy.ticker, jpy.closes, jpy.adjCloses, jpy.currency], ["JPYUSD=X", [0.0064, 0.00625], [0.0064, 0.00625], "USD"]);
    assert.equal(jpy.highs[0], 1 / (156.25 * 0.98));
    assert.equal(jpy.lows[0], 1 / (156.25 * 1.01));
    // Charts' (Yahoo's old) spelling of the held quote, in yen.
    const usdjpy = storeAnswer(s, "JPY=X", "JPY=X", currencyOf)!;
    assert.deepEqual([usdjpy.closes, usdjpy.currency], [[156.25, 160], "JPY"]);
    assert.equal(storeAnswer(s, "^VIX", "^VIX", currencyOf)?.currency, "USD");
    assert.equal(storeAnswer(s, "SPY", "SPY", currencyOf)?.currency, "USD");
    assert.equal(storeAnswer(s, "VOD.L", "VOD.L", currencyOf)?.currency, "GBp");
    // A listing whose currency the alert database hasn't read: none (ADV then leaves $ ADV blank).
    const fresh = storeAnswer(s, "NEW.L", "NEW.L", currencyOf)!;
    assert.ok(fresh && !("currency" in fresh));
    // A rate the store doesn't keep: no answer.
    assert.equal(storeAnswer(s, "EURUSD=X", "EURUSD=X", currencyOf), null);
  }
});

test("part 4: search finds held listings by symbol, ISIN and name, spelled for Charts, and the series both ways", () => {
  const listings = [
    { symbol: "AAPL", name: "Apple Inc.", exchange: "NASDAQ", isin: "US0378331005", marketValue: 4e12 },
    { symbol: "APLE", name: "Apple Hospitality REIT", exchange: "NYSE", marketValue: 3e9 },
    { symbol: "BT-A.L", name: "BT Group plc", exchange: "LONDON", marketValue: 2e10 },
    { symbol: "MARELLI.BU", name: "Bucharest name", exchange: "BUCHAREST", marketValue: 1e8 },
    { symbol: "SQM.B.SN", name: "Sociedad Quimica y Minera", exchange: "SANTIAGO", marketValue: 1e10 },
    { symbol: "GONE", name: "Apple Not Held", exchange: "NYSE", marketValue: 9e12 },
  ];
  const held = new Set(["AAPL", "APLE", "BT-A.L", "MARELLI.BU", "SQM.B.SN"]);
  const series = seriesHits(["USDJPY", "GBPUSD", "BTCUSD", "^VIX", "VXX"]);
  assert.deepEqual(series.map((h) => h.symbol), ["JPY=X", "JPYUSD=X", "GBPUSD=X", "BTC-USD", "^VIX", "VXX"]);
  const find = (q: string) => searchStore(q, listings, (s) => held.has(s), series).map((h) => h.symbol);
  // A name word: the bigger company first; a name the store doesn't hold is left out.
  assert.deepEqual(find("apple"), ["AAPL", "APLE"]);
  assert.deepEqual(find("AAPL"), ["AAPL"]);
  assert.deepEqual(find("US0378331005"), ["AAPL"]);
  // Charts' spelling of an alert symbol (Santiago's class, Bucharest's suffix).
  assert.deepEqual(find("SQM"), ["SQM-B.SN"]);
  assert.deepEqual(find("MARELLI"), ["MARELLI.RO"]);
  // BT Group's base symbol is exactly "BT": it ranks above Bitcoin's prefix.
  assert.deepEqual(find("BT"), ["BT-A.L", "BTC-USD"]);
  // The series: an index without its caret, a currency either way round, a crypto by name.
  assert.equal(find("VIX")[0], "^VIX");
  assert.deepEqual(find("JPY").slice(0, 2), ["JPY=X", "JPYUSD=X"]);
  assert.equal(find("bitcoin")[0], "BTC-USD");
  assert.ok(searchStore("apple", listings, (s) => held.has(s), series).every((h) => h.source === "store"));
  assert.deepEqual(find("  "), []);
});

test("part 4: live quotes from FMP for held names, a rate inverted, market state from viz's session table", async () => {
  const days = ["2026-12-17", "2026-12-18"];
  const s = storeWith({ AAPL: { days, closes: [330, 338] }, USDJPY: { days, closes: [161, 162] }, "^VIX": { days, closes: [20, 17] } });
  const asked = ["AAPL", "JPYUSD=X", "^VIX", "NOPE"];
  const held = asked.map((t) => resolveHeld(s, t, t));
  assert.deepEqual(held.map((h) => h && `${h.symbol}${h.invert ? "⁻¹" : ""}`), ["AAPL", "USDJPY⁻¹", "^VIX", null]);
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    const rows = [
      { symbol: "AAPL", price: 337.76, previousClose: 328.73, timestamp: 1797627600, exchange: "NASDAQ" },
      { symbol: "USDJPY", price: 160, previousClose: 162.5, timestamp: 1797631185, exchange: "FOREX" },
      { symbol: "^VIX", price: 17.39, previousClose: 20.38, timestamp: 1797628486, exchange: "INDEX" },
    ];
    return { ok: true, json: async () => rows } as Response;
  }) as typeof fetch;
  // Thursday 2026-12-17 15:00 New York: the US session and FX open.
  const now = Date.parse("2026-12-17T20:00:00Z");
  const q = await fmpQuotes(asked, held, (h) => h.currency ?? (h.symbol === "AAPL" ? "USD" : null), "k", { fetchFn, nowUtc: now });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/api\/v3\/quote\/AAPL,USDJPY,%5EVIX\?apikey=k$/);
  assert.deepEqual([...q.keys()], [0, 1, 2], "a name the store doesn't hold gets no quote here (the route says why)");
  // The session's day comes from the last trade's time in New York; this row has no open, high, low or volume.
  assert.deepEqual(q.get(0), { symbol: "AAPL", last: 337.76, previousClose: 328.73, regularMarketTime: 1797627600, currency: "USD", marketState: "REGULAR", source: "fmp", day: "2026-12-18", open: null, high: null, low: null, volume: null });
  assert.deepEqual([q.get(1)!.symbol, q.get(1)!.last, q.get(1)!.previousClose, q.get(1)!.currency], ["JPYUSD=X", 1 / 160, 1 / 162.5, "USD"]);
  assert.equal(q.get(2)!.marketState, "REGULAR");
  // A refusal (an object, not a list) leaves every name without a quote.
  const refused = (async () => ({ ok: true, json: async () => ({ "Error Message": "Limit Reach" }) }) as Response) as typeof fetch;
  assert.equal((await fmpQuotes(asked, held, () => null, "k", { fetchFn: refused, nowUtc: now })).size, 0);
  // Batches of FMP_QUOTE_BATCH.
  const many = Array.from({ length: FMP_QUOTE_BATCH + 1 }, (_, i) => ({ symbol: `T${i}`, invert: false }));
  urls.length = 0;
  await fmpQuotes(many.map((h) => h.symbol), many, () => null, "k", { fetchFn, nowUtc: now });
  assert.equal(urls.length, 2);
});

test("part 4: market state: the US session, FX's Sunday-to-Friday week, crypto always, an unknown exchange none", () => {
  const at = (iso: string) => Date.parse(iso);
  assert.equal(marketStateOf("NYSE", at("2026-12-17T15:00:00Z")), "REGULAR"); // 10:00 New York
  assert.equal(marketStateOf("NASDAQ", at("2026-12-17T13:00:00Z")), "PRE"); // 08:00
  assert.equal(marketStateOf("NASDAQ", at("2026-12-17T22:00:00Z")), "POST"); // 17:00
  assert.equal(marketStateOf("NYSE", at("2026-12-19T15:00:00Z")), "CLOSED"); // Saturday
  assert.equal(marketStateOf("FOREX", at("2026-12-19T15:00:00Z")), "CLOSED"); // Saturday
  assert.equal(marketStateOf("FOREX", at("2026-12-20T21:00:00Z")), "CLOSED"); // Sunday 16:00 New York, before the open
  assert.equal(marketStateOf("FOREX", at("2026-12-20T23:00:00Z")), "REGULAR"); // Sunday 18:00
  assert.equal(marketStateOf("FOREX", at("2026-12-18T23:00:00Z")), "CLOSED"); // Friday 18:00
  assert.equal(marketStateOf("CRYPTO", at("2026-12-19T15:00:00Z")), "REGULAR");
  assert.equal(marketStateOf("LSE", at("2026-12-17T11:00:00Z")), "REGULAR");
  assert.equal(marketStateOf("MOON", at("2026-12-17T11:00:00Z")), null);
});

test("ADV's currency units: pence, Johannesburg's cents and Tel Aviv's agorot are hundredths", () => {
  assert.deepEqual(["GBp", "GBX", "ZAc", "ILA", "USD", undefined, "", "JPY", "usd"].map((c) => currencyUnit(c)), [
    { major: "GBP", per: 100 }, { major: "GBP", per: 100 }, { major: "ZAR", per: 100 }, { major: "ILS", per: 100 },
    { major: "USD", per: 1 }, { major: "USD", per: 1 }, { major: "USD", per: 1 }, { major: "JPY", per: 1 }, { major: "USD", per: 1 },
  ]);
});

test("the bulk routes send a store FX series to its last bar: its zero volumes trim nothing", () => {
  const dates = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
  const c = dates.map((_, i) => 1.25 + i / 1000);
  const fx: YahooPriceData = { ticker: "GBPUSD=X", dates, opens: c, highs: c, lows: c, closes: c, adjCloses: c, volumes: dates.map(() => 0), fetchedAt: "", source: "store" };
  const r = barsRow(fx, dates[10], BAR_FIELDS)!;
  assert.equal(r.last, dates[39]);
  assert.deepEqual([(r.row.dates as string[]).length, (r.row.dates as string[]).at(-1), (r.row.closes as number[]).at(-1), (r.row.volumes as number[]).at(-1)], [30, dates[39], c[39], 0]);
  assert.deepEqual(Object.keys(barsRow(fx, "", ["closes"])!.row), ["dates", "closes"]);
  const t = closesTail(fx, 20)!;
  assert.deepEqual([t.dates.length, t.dates.at(-1), t.closes.at(-1)], [20, dates[39], c[39]]);
  // Adjusted closes fall back to the closes when they don't line up; no bar, no row.
  assert.deepEqual((barsRow({ ...fx, adjCloses: [] }, "", ["adjCloses"])!.row.adjCloses as number[]).at(-1), c[39]);
  assert.equal(barsRow({ ...fx, dates: [] }, "", BAR_FIELDS), null);
  assert.equal(closesTail({ ...fx, dates: [] }, 5), null);
  // routes.ts trims no zero-volume tail any more.
  const src = fs.readFileSync(path.resolve("server/routes.ts"), "utf8");
  assert.doesNotMatch(src, /volumes\[end - 1\] > 0/);
});

test("every reader asks the store: the cached reader, the async reader and the paced one", async () => {
  const stored: YahooPriceData = {
    ticker: "ZZSTORE", dates: ["2026-12-17", "2026-12-18"], opens: [1, 1], highs: [1, 1], lows: [1, 1], closes: [1, 2],
    adjCloses: [1, 2], volumes: [0, 0], fetchedAt: "", source: "store",
  };
  const asked: string[] = [];
  setStorePriceSource((ticker, sym) => { asked.push(`${ticker}>${sym}`); return ticker === "ZZSTORE" ? stored : null; });
  try {
    assert.equal(readCachedPrices("ZZSTORE"), stored);
    assert.equal(await fetchYahooPrices("ZZSTORE"), stored);
    assert.equal(await fetchYahooPrices("ZZSTORE", true), stored);
    assert.equal(await fetchYahooPricesPaced("ZZSTORE"), stored);
    assert.equal(asked.length, 4);
    // A name the store doesn't answer: nothing (no keeper here).
    assert.equal(readCachedPrices("ZZNOSTORE"), null);
  } finally {
    setStorePriceSource(null);
  }
});

test("Charts' reader asks the store for the whole history; the others for the hub's span", async () => {
  const stored: YahooPriceData = {
    ticker: "ZZSTORE", dates: ["2004-01-02"], opens: [1], highs: [1], lows: [1], closes: [1], adjCloses: [1], volumes: [0], fetchedAt: "", source: "store",
  };
  const since: Array<string | undefined> = [];
  setStorePriceSource((ticker, _sym, from) => { since.push(from); return ticker === "ZZSTORE" ? stored : null; });
  try {
    assert.equal(await fetchWholeHistory("ZZSTORE"), stored);
    assert.equal(await fetchYahooPrices("ZZSTORE"), stored);
    assert.deepEqual(since, ["", undefined]);
    await assert.rejects(fetchWholeHistory("ZZNOSTORE"), /no prices/);
  } finally {
    setStorePriceSource(null);
  }
});

test("baskets read a store series to its last bar: an FX rate or an index has no volume", () => {
  const n = 40;
  const dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10));
  const closes = dates.map((_, i) => 1.25 + i / 1000);
  const fx = { ticker: "GBPUSD=X", dates, opens: closes, highs: closes, lows: closes, closes, adjCloses: closes, volumes: dates.map(() => 0), fetchedAt: "", source: "store" as const };
  assert.equal(yahooOwnCloses(fx)!.dates.length, n);
  const member = yahooMemberSeries("GBPUSD=X", fx, new Map(dates.map((d, i) => [d, i])), n)!;
  assert.equal(member.close.get(n - 1), closes[n - 1]);
});

test("step 7 part 3: the store's hourly columns become bars, ms times, a NaN volume null, an inverted rate's high its low", () => {
  const r = {
    ticker: "USDJPY", held: true, exchange: "FX", noHistory: false,
    times: [1765980000, 1765983600], open: [150, 151], high: [152, 153], low: [149, 150], close: [151, 152],
    volume: [NaN, 10], days: ["2025-12-17", "2025-12-17"],
    forming: { time: 1765987200, open: 152, high: 160, low: 125, close: 155, volume: 0, day: "2025-12-17" },
    fetchedAt: new Date("2025-12-17T16:05:00Z"), fetchError: "",
  };
  const plain = hourlyFromResponse(r, "USDJPY", "USDJPY", false);
  assert.deepEqual(plain.bars[0], { t: 1765980000000, o: 150, h: 152, l: 149, c: 151, v: null, day: "2025-12-17" });
  assert.equal(plain.bars[1].v, 10);
  assert.equal(plain.fetchedAt, "2025-12-17T16:05:00.000Z");
  assert.equal(plain.forming?.t, 1765987200000);
  const inv = hourlyFromResponse(r, "JPYUSD=X", "USDJPY", true);
  assert.ok(inv.inverted);
  assert.ok(close(inv.bars[0].h, 1 / 149) && close(inv.bars[0].l, 1 / 152) && close(inv.bars[0].c, 1 / 151));
  assert.ok(close(inv.forming!.h, 1 / 125) && close(inv.forming!.l, 1 / 160));
  const none = hourlyFromResponse({ ...r, times: [], open: [], high: [], low: [], close: [], volume: [], days: [], forming: undefined, fetchedAt: undefined }, "X", "X", false);
  assert.deepEqual([none.bars.length, none.forming, none.fetchedAt], [0, null, null]);
});
