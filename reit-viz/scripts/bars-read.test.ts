// Reading viz's copy of the alert price store by viz ticker (server/bars/read.ts, docs/one-price-source-plan.md
// step 5): the dividend adjustment (shared/adjustedCloses.ts), the store's bars in the Yahoo readers' shape, the
// comparison the prod check counts (server/bars/compareRead.ts), and the Yahoo hub answering from the store behind
// its switch (server/bars/hub.ts, switch.ts; part 2).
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
import { compareRead, dividendDiff, seriesAgreement, totalsOf } from "../server/bars/compareRead";
import { centShare, exchangeOf, fmpFactor, opinionOf, sampleSpread } from "../server/bars/thirdOpinion";
import { isReferenceSeries, resolveHeld, seriesSpellings, storeAnswer, sourceStats, yahooSpelling } from "../server/bars/hub";
import { searchStore, seriesHits } from "../server/bars/search";
import { hourlyFromResponse } from "../server/bars/hourly";
import { FMP_QUOTE_BATCH, fmpQuotes, marketStateOf } from "../server/bars/quotes";
import { currencyUnit } from "../server/adv";
import { setSourceSwitch, sourceStamp, sourceSwitch } from "../server/bars/switch";
import { PHANTOM_TAIL_MAX, phantomTailEnd } from "../server/phantomTail";
import { yahooOwnCloses } from "../server/basketYahoo";
import { asksStore, fetchYahooPrices, fetchYahooPricesPaced, readCachedPrices, setStorePriceSource, type YahooPriceData } from "../server/yahooPrices";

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

test("Yahoo's adjusted closes come back from its closes and the dividends they imply", () => {
  // Each cached Yahoo history: a change in its adjusted ÷ raw ratio from one bar to the next is a dividend that went ex
  // on the second (Yahoo's own rule, read backwards). The rule, given those dividends, must give Yahoo's adjusted
  // closes back. It holds the direction (older closes scaled) and how factors compound; which close a dividend is
  // divided by is held by the prod check, against FMP's own dividends.
  // A ratio that steps UP going back is no dividend: the cache merged a newer download's tail onto bars adjusted
  // before a later dividend went ex (yahooPrices.ts mergeTail keeps the older bars' adjusted closes). Each history is
  // read from its last such step; the store adjusts on read, so it has none.
  const dir = path.resolve("data/yahoo-cache");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  let checked = 0, withDividends = 0, merged = 0, worst = 0;
  for (const f of files) {
    let y: any;
    try { y = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    const n = y?.dates?.length ?? 0;
    if (n < 50 || !Array.isArray(y.adjCloses) || y.adjCloses.length !== n) continue;
    const ok = Array.from({ length: n }, (_, i) => y.closes[i] > 0 && y.adjCloses[i] > 0);
    if (ok.some((x) => !x)) continue;
    const days = y.dates.map(dayOf), r = y.closes.map((c: number, i: number) => y.adjCloses[i] / c);
    let from = 0;
    for (let i = 0; i + 1 < n; i++) if (r[i] / r[i + 1] > 1 + 1e-5) from = i + 1;
    if (from) merged++;
    if (n - from < 50) continue;
    const exDays: number[] = [], amounts: number[] = [];
    for (let i = from; i + 1 < n; i++) {
      const fct = r[i] / r[i + 1];
      if (fct < 1 - 1e-5) { exDays.push(days[i + 1]); amounts.push((1 - fct) * y.closes[i]); }
    }
    const adj = adjustedCloses(days.slice(from), y.closes.slice(from), exDays, amounts);
    // Yahoo's adjusted closes are float32; read them relative to the newest, which both take as the close.
    const scale = y.adjCloses[n - 1] / adj[adj.length - 1];
    for (let i = from; i < n; i++) worst = Math.max(worst, Math.abs(adj[i - from] * scale / y.adjCloses[i] - 1));
    checked++;
    if (exDays.length) withDividends++;
  }
  if (!files.length) return; // CI has no Yahoo cache: the hand cases above hold the rule there.
  assert.ok(checked > 0, "no usable cached history");
  console.log(`  ${checked} cached Yahoo histories, ${withDividends} with dividends, ${merged} read from a merge's step; largest gap ${worst.toExponential(2)}`);
  // Yahoo's float32 ratios put about 1e-6 of noise in each factor read back; a wrong rule is off by the dividend yield.
  assert.ok(worst < 2e-4, `largest gap ${worst}`);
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

test("a store symbol's bars read as the Yahoo readers take them, adjusted by its dividends", () => {
  const s = storeWith({ "VOD.L": { days: ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"], closes: [70, 72, 0, 68], divs: [["2024-01-05", 3.6], ["2023-06-01", 2], ["2024-02-01", 4]] } });
  const p = storePricesOfSymbol(s, "VOD.L")!;
  assert.equal(p.source, "store");
  assert.equal(p.symbol, "VOD.L");
  // The bar with no close is left out, as the Yahoo reader leaves one out.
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

test("the comparison counts closes apart and the adjustment's agreement on the days both hold", () => {
  const dates = ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"];
  const yahoo = { dates, closes: [10, 10, 10, 9.5], adjCloses: [9.5, 9.5, 9.5, 9.5] };
  const same = compareRead(yahoo, { ...yahoo })!;
  assert.deepEqual([same.shared, same.over1, same.over01, same.onlyYahoo, same.onlyStore], [4, 0, 0, 0, 0]);
  assert.deepEqual([same.first, same.last], ["2024-01-02", "2024-01-05"]);
  assert.ok(close(same.adjGap, 0) && close(same.adjYahoo, 0.95));
  // The store missing a day, a close 2% off, and no dividend.
  const store = { dates: [dates[0], dates[1], dates[3]], closes: [10, 10.2, 9.5], adjCloses: [10, 10.2, 9.5] };
  const c = compareRead(yahoo, store)!;
  assert.deepEqual([c.shared, c.over1, c.over01, c.onlyYahoo, c.onlyStore], [3, 1, 1, 1, 0]);
  assert.ok(close(c.adjGap, 1 / 0.95 - 1));
  // From a later day, and with nothing shared.
  assert.equal(compareRead(yahoo, store, "2024-01-04")!.shared, 1);
  assert.equal(compareRead(yahoo, { dates: ["2023-01-02"], closes: [1], adjCloses: [1] }), null);
  const t = totalsOf([same, c]);
  assert.deepEqual([t.names, t.anyOver1, t.manyOver1, t.adjWithin05, t.adjWithin2, t.adjFurther], [2, 1, 1, 1, 0, 1]);
});

test("a third opinion: which side FMP's own adjustment takes, on a sample spread over the exchanges", () => {
  // FMP's factor over a span, from its adjusted closes and the store's raw ones.
  assert.ok(close(fmpFactor(9, 10, 20, 20)!, 0.9));
  assert.equal(fmpFactor(null, 10, 20, 20), null);
  assert.equal(fmpFactor(9, 10, 0, 20), null);
  // Within the tolerance of one side, the nearer; else neither; none without a factor.
  assert.equal(opinionOf(0.9, 0.9, 0.8), "store");
  assert.equal(opinionOf(0.8, 0.9, 0.8), "yahoo");
  assert.equal(opinionOf(0.85, 0.9, 0.8), "neither");
  assert.equal(opinionOf(0.901, 0.9, 0.9005), "yahoo");
  assert.equal(opinionOf(null, 0.9, 0.8), "none");
  assert.equal(opinionOf(NaN, 0.9, 0.8), "none");
  // A cent on a 1.50 close is 0.33%.
  assert.ok(close(centShare(1.5, 100), 0.005 / 1.5 + 0.00005));
  // The sample: the rows the test keeps, up to n a suffix, evenly through each in symbol order.
  const row = (symbol: string, adjGap: number) => ({ symbol, first: "2010-01-04", last: "2026-12-01", adjYahoo: 0.5, adjStore: 0.5 * (1 + adjGap), adjGap });
  const rows = [row("A", 0.05), row("B", 0.001), row("C", -0.03), row("D", 0.04), row("E", 0.1), row("X.L", 0.5), row("Y.L", 0.6), row("Z.T", 0.001)];
  const got = sampleSpread(rows, (r) => Math.abs(r.adjGap) > 0.02, 2).map((r) => r.symbol);
  assert.deepEqual(got, ["A", "D", "X.L", "Y.L"]);
  assert.deepEqual(sampleSpread(rows, (r) => Math.abs(r.adjGap) <= 0.005, 5).map((r) => r.symbol), ["B", "Z.T"]);
  assert.equal(exchangeOf("BBOX.L"), "L");
  assert.equal(exchangeOf("BRK-B"), "US");
});

test("why two adjustments part, dividend by dividend: the same, 100× apart, apart, or one side's alone", () => {
  // A ratio series from dividends: each { k, d } divides every ratio before shared day k by e^d (−ln of the factor).
  const ratios = (n: number, divs: Array<[number, number]>) => {
    const r = new Array(n).fill(1);
    for (const [k, d] of divs) for (let i = 0; i < k; i++) r[i] *= Math.exp(-d);
    return r;
  };
  const same = dividendDiff(ratios(40, [[5, 0.01], [15, 0.012]]), ratios(40, [[5, 0.0101], [16, 0.012]]));
  assert.deepEqual(same, { same: 2, units: 0, size: 0, onlyYahoo: 0, onlyStore: 0, yahooUp: 0, apartBy: [0, 0, 0, 0, 0, 0, 0, 0], splitLike: 0, cause: "none" });
  // Pence read as pounds: Yahoo's steps 100× too small.
  const units = dividendDiff(ratios(40, [[5, 0.0001], [15, 0.00012]]), ratios(40, [[5, 0.01], [15, 0.012]]));
  assert.deepEqual([units.units, units.cause], [2, "units"]);
  // The store lacks one of Yahoo's; Yahoo lacks one of the store's; a size apart.
  const lacks = dividendDiff(ratios(40, [[5, 0.01], [15, 0.02]]), ratios(40, [[5, 0.01]]));
  assert.deepEqual([lacks.same, lacks.onlyYahoo, lacks.cause], [1, 1, "onlyYahoo"]);
  const extra = dividendDiff(ratios(40, [[5, 0.01]]), ratios(40, [[5, 0.01], [30, 0.03]]));
  assert.deepEqual([extra.onlyStore, extra.cause], [1, "onlyStore"]);
  const size = dividendDiff(ratios(40, [[5, 0.01]]), ratios(40, [[5, 0.03]]));
  assert.deepEqual([size.size, size.cause], [1, "size"]);
  // Counted by store ÷ Yahoo: 3 is a split's ratio (2–5); 0.8 isn't (0.75–0.9); 1/10 is (under 0.2).
  assert.deepEqual([size.apartBy, size.splitLike], [[0, 0, 0, 0, 0, 0, 1, 0], 1]);
  const net = dividendDiff(ratios(40, [[5, 0.01], [15, 0.1]]), ratios(40, [[5, 0.008], [15, 0.01]]));
  assert.deepEqual([net.apartBy, net.splitLike], [[1, 0, 0, 1, 0, 0, 0, 0], 1]);
  // Steps three days apart are two dividends, one each side's alone.
  const apart = dividendDiff(ratios(40, [[5, 0.01]]), ratios(40, [[8, 0.01]]));
  assert.deepEqual([apart.onlyYahoo, apart.onlyStore], [1, 1]);
  // A step up in Yahoo's (its cache's merge), and float32 noise under 1e-5 that is no dividend.
  const up = ratios(40, [[5, 0.01]]);
  for (let i = 0; i < 20; i++) up[i] *= 1.01;
  up[30] *= 1 + 3e-6;
  const u = dividendDiff(up, ratios(40, [[5, 0.01]]));
  assert.deepEqual([u.same, u.yahooUp, u.onlyYahoo, u.onlyStore, u.cause], [1, 1, 0, 0, "yahooUp"]);
  // The totals add every name's dividends, and count the parted names by cause.
  const dates = ["2024-01-02", "2024-01-03", "2024-01-04"];
  const y = { dates, closes: [10, 10, 10], adjCloses: [9.999, 10, 10] };
  const st = { dates, closes: [10, 10, 10], adjCloses: [9.5, 10, 10] };
  const t = totalsOf([compareRead(y, st)!, compareRead(y, { ...y })!]);
  assert.deepEqual([t.dividends.units, t.dividends.same, t.partedBy.units, t.partedBy.none], [0, 1, 0, 0]);
  assert.equal(t.dividends.size, 1);
  assert.equal(t.partedBy.size, 1);
});

test("the switch: the hub answers a name the copy holds from it, from 2010, only while it is on", () => {
  const s = storeWith({
    "VOD.L": { days: ["2009-12-30", "2009-12-31", "2010-01-04", "2010-01-05"], closes: [100, 100, 98, 97], divs: [["2010-01-04", 2]] },
    "OLD.L": { days: ["2008-01-02", "2009-06-01"], closes: [5, 6] },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bars-switch-"));
  // Off: nothing is answered, and the data stamp is as before.
  setSourceSwitch(false, dir);
  s.read().cursor = "2026-12-19T00:00:00Z";
  assert.equal(storeAnswer(s, "VOD.L", "VOD.L"), null);
  assert.equal(sourceStamp(), "");
  // On, and kept in the copy's folder.
  const on = setSourceSwitch(true, dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "source.json"), "utf8")), on);
  assert.equal(sourceSwitch().store, true);
  assert.equal(sourceStamp(), `store:${on.at}`);
  const before = sourceStats();
  const a = storeAnswer(s, "vod.l", "VOD.L")!;
  assert.equal(a.source, "store");
  assert.equal(a.ticker, "VOD.L");
  // From 2010, as the Yahoo cache holds; adjusted over the whole history first (1 − 2 ÷ 100 before 2010-01-04).
  assert.deepEqual(a.dates, ["2010-01-04", "2010-01-05"]);
  assert.deepEqual(a.closes, [98, 97]);
  assert.deepEqual(a.adjCloses, [98, 97]);
  assert.equal(a.finalThrough, "2010-01-05");
  assert.ok(!("symbol" in a) && !("dividends" in a), "the hub's shape only");
  // A name the copy doesn't hold, or holds only before 2010: Yahoo answers.
  assert.equal(storeAnswer(s, "MSFT", "MSFT"), null);
  assert.equal(storeAnswer(s, "OLD.L", "OLD.L"), null);
  // Looked up by the resolved symbol when the ticker as asked isn't held (a Global Universe id → its listing).
  assert.equal(storeAnswer(s, "054052", "VOD.L")?.ticker, "VOD.L");
  const after = sourceStats();
  assert.deepEqual([after.answered - before.answered, after.notHeld - before.notHeld], [2, 2]);
  // A copy that hasn't finished its first sync answers nothing.
  s.read().cursor = null;
  assert.equal(storeAnswer(s, "VOD.L", "VOD.L"), null);
  setSourceSwitch(false, dir);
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bars-series-"));
  setSourceSwitch(true, dir);
  s.read().cursor = "2026-12-19T00:00:00Z";
  const currencyOf = (sym: string) => ({ SPY: "USD", "VOD.L": "GBp" } as Record<string, string>)[sym];
  try {
    const fx = storeAnswer(s, "GBPUSD=X", "GBPUSD=X", currencyOf)!;
    assert.deepEqual([fx.ticker, fx.closes, fx.currency, fx.source], ["GBPUSD=X", [1.278, 1.277], "USD", "store"]);
    assert.deepEqual(storeAnswer(s, "BTC-USD", "BTC-USD", currencyOf)?.closes, [44784, 45724]);
    // A rate held the other way round is inverted: each price its reciprocal, the high the low's.
    const jpy = storeAnswer(s, "JPYUSD=X", "JPYUSD=X", currencyOf)!;
    assert.deepEqual([jpy.ticker, jpy.closes, jpy.adjCloses, jpy.currency], ["JPYUSD=X", [0.0064, 0.00625], [0.0064, 0.00625], "USD"]);
    assert.equal(jpy.highs[0], 1 / (156.25 * 0.98));
    assert.equal(jpy.lows[0], 1 / (156.25 * 1.01));
    // Yahoo's own spelling of the held quote, in yen.
    const usdjpy = storeAnswer(s, "JPY=X", "JPY=X", currencyOf)!;
    assert.deepEqual([usdjpy.closes, usdjpy.currency], [[156.25, 160], "JPY"]);
    assert.equal(storeAnswer(s, "^VIX", "^VIX", currencyOf)?.currency, "USD");
    assert.equal(storeAnswer(s, "SPY", "SPY", currencyOf)?.currency, "USD");
    assert.equal(storeAnswer(s, "VOD.L", "VOD.L", currencyOf)?.currency, "GBp");
    // A listing whose currency the alert database hasn't read: none (ADV then asks Yahoo).
    const fresh = storeAnswer(s, "NEW.L", "NEW.L", currencyOf)!;
    assert.ok(fresh && !("currency" in fresh));
    // A rate the store doesn't keep: Yahoo answers.
    assert.equal(storeAnswer(s, "EURUSD=X", "EURUSD=X", currencyOf), null);
  } finally {
    setSourceSwitch(false, dir);
  }
});

test("a series' agreement with Yahoo: the median gap and days over 1%, on the same day or against the store's day before", () => {
  const p = (dates: string[], closes: number[]) => ({ dates, closes, adjCloses: closes });
  const y = p(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"], [100, 110, 120, 130]);
  // The store's bar dated D is Yahoo's D+1 (FX): far apart on the same day, equal a day apart.
  const st = p(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"], [110, 120, 130, 200]);
  const same = seriesAgreement(y, st, "2026-01-01", 0), before = seriesAgreement(y, st, "2026-01-01", 1);
  assert.deepEqual([same.days, same.over1], [4, 4]);
  assert.deepEqual([before.days, before.over1, before.medianPct], [3, 0, 0]);
  assert.equal(seriesAgreement(y, st, "2026-12-16", 1).days, 2);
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
  assert.deepEqual([...q.keys()], [0, 1, 2], "a name the store doesn't hold is left for Yahoo");
  // The session's day comes from the last trade's time in New York; this row has no open, high, low or volume.
  assert.deepEqual(q.get(0), { symbol: "AAPL", last: 337.76, previousClose: 328.73, regularMarketTime: 1797627600, currency: "USD", marketState: "REGULAR", source: "fmp", day: "2026-12-18", open: null, high: null, low: null, volume: null });
  assert.deepEqual([q.get(1)!.symbol, q.get(1)!.last, q.get(1)!.previousClose, q.get(1)!.currency], ["JPYUSD=X", 1 / 160, 1 / 162.5, "USD"]);
  assert.equal(q.get(2)!.marketState, "REGULAR");
  // A refusal (an object, not a list) leaves every name to Yahoo.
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

test("the hub asks the store first; the price extension, the comparison and a Yahoo repair ask Yahoo", async () => {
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
    // Yahoo itself: no cache file for it here, and the store isn't asked.
    const n = asked.length;
    assert.equal(readCachedPrices("ZZSTORE", 7 * 86400_000, { yahoo: true }), null);
    assert.equal(asked.length, n, "a Yahoo-only call asked the store");
    // fetchYahooPrices' rule (without going to Yahoo here): the extension passes yahoo, a repair full (ADV asks Yahoo
    // only for a store answer without a currency).
    assert.deepEqual([asksStore(), asksStore({ yahoo: true }), asksStore({ full: true }), asksStore({ full: false })], [true, false, false, true]);
    // A name the store doesn't answer reads Yahoo's cache (none here).
    assert.equal(readCachedPrices("ZZNOSTORE"), null);
  } finally {
    setStorePriceSource(null);
  }
});

test("the bulk routes and baskets never cut the store's last bars: an FX rate or an index has no volume", () => {
  const n = 40;
  const dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10));
  const closes = dates.map((_, i) => 1.25 + i / 1000);
  const fx = { ticker: "GBPUSD=X", dates, opens: closes, highs: closes, lows: closes, closes, adjCloses: closes, volumes: dates.map(() => 0), fetchedAt: "", source: "store" as const };
  assert.equal(phantomTailEnd(fx), n);
  assert.equal(yahooOwnCloses(fx)!.dates.length, n);
  // Yahoo's padding of a dead name: zero-volume repeats after real bars, at most PHANTOM_TAIL_MAX left off.
  const dead = { ...fx, source: undefined, volumes: dates.map((_, i) => (i < n - 5 ? 1000 : 0)) };
  assert.equal(phantomTailEnd(dead), n - 5);
  assert.equal(phantomTailEnd({ ...dead, volumes: dates.map(() => 0) }), n - PHANTOM_TAIL_MAX);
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
