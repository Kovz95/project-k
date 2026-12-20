// Hourly bars from the alert store (docs/one-price-source-plan.md step 7 part 3b): the session day every
// /api/intraday answer carries, the store's answer in /api/intraday's shape, the hook that answers 60m from the store
// while the hourly switch is on, and every hourly reader joining bars to days by that session day, never by a UTC or
// New York date (an ASX bar opening 10:00 Sydney is 23:00 UTC the day before).
// npx tsx --tsconfig tsconfig.json --test scripts/hourly-store.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { dayIn, fetchYahooIntraday, retireOldHourlyStore, setStoreHourlySource, storeHourlyStats, withDays, type IntradayPriceData } from "../server/intradayPrices";
import os from "node:os";
import { intradayFromHourly, type HourlyStoreAnswer } from "../server/bars/hourly";
import { barDay, datesToAxisTimestamps, fillDailyOntoHourlyAxis } from "../client/src/lib/chartFrequency";
import { adjustHourly } from "../client/src/lib/hourlyRsiData";
import { adjustHourlyOhlc, hourlyLabelOf } from "../client/src/lib/hourlyBars";
import { hourlyFromBars } from "../client/src/lib/gapBars";
import { finishedHourly, healSplits } from "../client/src/lib/directionLoad";
import type { IntradayBar } from "../client/src/lib/fetchIntradayBars";

// BHP's first two candles on Thursday 2026-12-17, Sydney (UTC+11): 10:00 and 11:00 local = 23:00 and 00:00 UTC.
const T1 = Date.UTC(2026, 11, 16, 23, 0) / 1000, T2 = Date.UTC(2026, 11, 17, 0, 0) / 1000;
const asx = (t: number, c: number, day?: string): IntradayBar => ({ time: t, open: c, high: c, low: c, close: c, volume: 1, ...(day ? { day } : {}) });

test("Yahoo's bars are dated in the exchange's zone (New York's for a file kept before its zone was)", () => {
  assert.equal(dayIn(T1, "Australia/Sydney"), "2026-12-17");
  assert.equal(dayIn(T1), "2026-12-16"); // New York
  assert.equal(dayIn(T1, "Not/AZone"), "2026-12-16");
  const base = { ticker: "X", interval: "60m", timestamps: [T1], opens: [1], highs: [1], lows: [1], closes: [1], volumes: [0], fetchedAt: "" };
  const yahoo = withDays({ ...base, provider: "yahoo", tz: "Australia/Sydney", backfilled: false } as IntradayPriceData);
  assert.deepEqual([yahoo.days, yahoo.source], [["2026-12-17"], "yahoo"]);
  for (const k of ["provider", "tz", "backfilled"]) assert.equal((yahoo as any)[k], undefined, k);
  const old = withDays({ ...base, provider: "yahoo" } as IntradayPriceData);
  assert.deepEqual([old.days, old.source], [["2026-12-16"], "yahoo"]);
});

test("3d: 60m only, and the retirement deletes the FMP half and keeps Yahoo's files", async () => {
  await assert.rejects(fetchYahooIntraday("ZZ", "30m"), /unsupported interval "30m" \(use 60m\)/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hourly-retire-"));
  const dir = path.join(root, "intraday-store"), legacy = path.join(root, "yahoo-intraday-cache");
  fs.mkdirSync(dir); fs.mkdirSync(legacy);
  const put = (f: string, body: string) => fs.writeFileSync(path.join(dir, f), body);
  put("AAA-60m.json", JSON.stringify({ provider: "fmp", timestamps: [1] }));
  put("BBB-60m.json", JSON.stringify({ provider: "fmp", timestamps: [1, 2] }));
  put("CCC-60m.json", JSON.stringify({ provider: "yahoo", timestamps: [1] }));
  put("CCC-30m.json", JSON.stringify({ provider: "yahoo", timestamps: [1] }));
  put("DDD-60m.json", "{not json");
  put("notes.txt", "kept");
  fs.writeFileSync(path.join(legacy, "EEE-60m.json"), "{}");
  try {
    const r = await retireOldHourlyStore(dir, legacy);
    assert.deepEqual([r.fmpDeleted, r.otherDeleted, r.yahooKept, r.legacyDeleted, r.errors], [2, 2, 1, 1, 0]);
    assert.ok(r.bytesFreed > 0);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["CCC-60m.json", "notes.txt"]);
    assert.equal(fs.existsSync(legacy), false);
    const again = await retireOldHourlyStore(dir, legacy);
    assert.deepEqual([again.fmpDeleted, again.otherDeleted, again.yahooKept, again.legacyDeleted], [0, 0, 1, 0]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("source: viz makes no FMP hourly call of its own (part 3d)", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "server", "intradayPrices.ts"), "utf8");
  assert.doesNotMatch(src, /financialmodelingprep|historical-chart|FMP_API_KEY/);
});

test("the store's answer becomes /api/intraday's shape; no candle is no answer (Yahoo asks)", () => {
  const a: HourlyStoreAnswer = {
    ticker: "BHP-AU", symbol: "BHP.AX", inverted: false, exchange: "ASX", noHistory: false, fetchError: "",
    bars: [{ t: T1 * 1000, o: 1, h: 2, l: 0.5, c: 1.5, v: null, day: "2026-12-17" }],
    forming: { t: T2 * 1000, o: 1.5, h: 1.6, l: 1.4, c: 1.55, v: 10, day: "2026-12-17" }, fetchedAt: "2026-12-17T00:30:00.000Z",
  };
  const r = intradayFromHourly(a)!;
  assert.deepEqual([r.timestamps, r.closes, r.volumes, r.days, r.source, r.exchange], [[T1], [1.5], [0], ["2026-12-17"], "store", "ASX"]);
  assert.equal(r.forming?.t, T2 * 1000);
  assert.equal(intradayFromHourly({ ...a, bars: [] }), null);
  assert.equal(intradayFromHourly({ ...a, noHistory: true }), null);
});

test("with the hook answering, /api/intraday's 60m bars are the store's, cut to the days asked for", async () => {
  const now = Math.floor(Date.now() / 1000);
  const data: IntradayPriceData = {
    ticker: "ZZHOURLY", interval: "60m", timestamps: [now - 10 * 86400, now - 3600], opens: [1, 2], highs: [1, 2], lows: [1, 2],
    closes: [1, 2], volumes: [0, 0], fetchedAt: new Date().toISOString(), days: ["d1", "d2"], source: "store",
  };
  let asked = "";
  setStoreHourlySource(async (t, fresh) => { asked = `${t}|${fresh}`; return data; });
  try {
    const before = storeHourlyStats().store;
    const r = await fetchYahooIntraday("zzhourly", "60m", 5, 123);
    assert.equal(asked, "ZZHOURLY|123");
    assert.deepEqual([r.closes, r.days, r.source], [[2], ["d2"], "store"]);
    assert.equal(storeHourlyStats().store, before + 1);
  } finally {
    setStoreHourlySource(null);
  }
});

test("every reader joins an hourly bar to its session day", () => {
  const bars = [asx(T1, 10, "2026-12-17"), asx(T2, 11, "2026-12-17")];
  assert.equal(barDay(bars[0]), "2026-12-17");
  assert.equal(barDay({ time: T1 }), "2026-12-16"); // no day from the server: its UTC date
  // Research: the daily adjustment factor and the day → hourly map are the 17th's.
  const daily = { dates: ["2026-12-16", "2026-12-17"], closes: [10, 10], adjCloses: [5, 9] };
  const h = adjustHourly(bars, daily)!;
  assert.deepEqual(h.dates, ["2026-12-17", "2026-12-17"]);
  assert.deepEqual(h.closes, [9, 9.9]);
  const o = adjustHourlyOhlc(bars, daily)!;
  assert.deepEqual(o.sessionDates, ["2026-12-17", "2026-12-17"]);
  // The label stays the bar's New York moment (shown converted by <BarTime>): 18:00 on the 16th.
  assert.equal(o.labels[0], "2026-12-16 18:00");
  assert.equal(hourlyLabelOf(T1), "2026-12-16 18:00");
  // Gaps: the day is the session's, the key the New York moment.
  const g = hourlyFromBars(bars, true);
  assert.deepEqual([g.dates[0], g.keys[0]], ["2026-12-17", "2026-12-16 18:00"]);
  // Charts: a daily value fills the hourly bars of its own session, and an earnings mark goes on the session's first.
  assert.deepEqual(fillDailyOntoHourlyAxis([{ time: "2026-12-16", value: 1 }, { time: "2026-12-17", value: 2 }] as any, bars).map((p: any) => p.value), [2, 2]);
  assert.deepEqual(datesToAxisTimestamps(["2026-12-17"], bars), [T1]);
  // Direction Ranks: a split is healed per session day; the store's candles are all finished.
  const raw = { timestamps: [T1, T2], closes: [100, 101], days: ["2026-12-17", "2026-12-17"], fetchedAt: new Date(T2 * 1000 + 60_000).toISOString(), source: "store" };
  const fh = finishedHourly(raw, false, T2 * 1000 + 120_000);
  assert.deepEqual([fh.closes, fh.days], [[100, 101], ["2026-12-17", "2026-12-17"]]);
  healSplits(fh, ["2026-12-17"], [50.5]);
  assert.deepEqual(fh.closes, [50, 50.5]);
});

test("source: no hourly reader dates a bar by its UTC or New York time itself", () => {
  const root = path.join(process.cwd(), "client", "src");
  const readers = ["lib/hourlyRsiData.ts", "lib/hourlyBars.ts", "lib/gapBars.ts", "lib/directionLoad.ts", "lib/mtfData.ts",
    "lib/maSlopeData.ts", "lib/correlationEngine.ts", "lib/chartFrequency.ts", "lib/correlationDislocationScan.ts", "lib/pairRankSeries.ts"];
  // Where a bar's own time is still read on purpose, and why.
  const allowed: Record<string, RegExp[]> = {
    // The fallback where the server sent no day, and the label: the bar's New York moment.
    "lib/hourlyRsiData.ts": [/b\.day \?\? sessionDateOf\(b\.time\)/],
    "lib/hourlyBars.ts": [/hourlyLabelOf = \(epochSec: number\): string => `\$\{sessionDateOf\(epochSec\)\}/],
    // barDay's own fallback, and the helper it falls back on.
    "lib/chartFrequency.ts": [/return b\.day \?\? dateOfTimestamp\(b\.time\);/, /export function dateOfTimestamp\(ts: number\): string \{\s*return new Date\(ts \* 1000\)\.toISOString\(\)\.slice\(0, 10\);/],
    // The fallback where the server sent no day, and the helper it falls back on.
    "lib/mtfData.ts": [/\(b\.day \?\? dayOf\(\(b as any\)\.time\)\)/, /Number\.isFinite\(num\) \? new Date\(num \* 1000\)\.toISOString\(\)\.slice\(0, 10\)/],
    "lib/directionLoad.ts": [/h\.days\?\.\[k\] \?\? new Date\(h\.times\[k\] \* 1000\)/],
    // A look-back window's start cut on the keys, not a join: a day early at most for an Asia-Pacific open.
    "lib/correlationEngine.ts": [/const barDate = \(t: string\) => \(\/\^\\d\{9,\}\$\/\.test\(t\) \? dateOfTimestamp\(Number\(t\)\)/],
  };
  const bad: string[] = [];
  for (const f of readers) {
    let src = fs.readFileSync(path.join(root, f), "utf8");
    for (const re of allowed[f] ?? []) src = src.replace(re, "");
    // A bar's time turned into a date: by dateOfTimestamp, sessionDateOf, or toISOString on an epoch-second time.
    for (const m of src.matchAll(/dateOfTimestamp\((?:b|bar|t|ts)\b[^)]*\)|sessionDateOf\((?:b|bar)\.time\)|new Date\(\w+(?:\.time|\.times\[\w+\])? \* 1000\)\.toISOString\(\)\.slice\(0, 10\)/g)) {
      bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("3c: the store's forming hour reaches Charts apart from the closed candles, labelled, and goes with the data", async () => {
  const { fetchIntradayBars, intradayForming } = await import("../client/src/lib/fetchIntradayBars");
  // dataService's clearAllCaches runs these (it needs a browser to import).
  const { clearRegisteredCaches } = await import("../client/src/lib/dataCaches");
  const { formingTitle } = await import("../client/src/lib/chartFrequency");
  const answer = {
    ticker: "ZZFORM", interval: "60m", timestamps: [T1], opens: [1], highs: [2], lows: [0.5], closes: [1.5], volumes: [0],
    days: ["2026-12-17"], source: "store", fetchedAt: "2026-12-17T00:30:00.000Z",
    forming: { t: T2 * 1000, o: 1.5, h: 1.6, l: 1.4, c: 1.55, v: 10, day: "2026-12-17" },
  };
  const realFetch = globalThis.fetch;
  let asks = 0;
  globalThis.fetch = (async () => { asks++; return new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    const bars = await fetchIntradayBars("zzform");
    assert.deepEqual(bars.map((b) => [b.time, b.close, b.day]), [[T1, 1.5, "2026-12-17"]]); // the forming hour isn't a bar
    assert.deepEqual(intradayForming("ZZFORM"), { time: T2, open: 1.5, high: 1.6, low: 1.4, close: 1.55, volume: 10, day: "2026-12-17" });
    assert.equal(formingTitle("hourly"), "Hour forming");
    await fetchIntradayBars("ZZFORM");
    assert.equal(asks, 1); // cached
    clearRegisteredCaches(); // a data refresh (the hourly switch moving) drops them
    assert.equal(intradayForming("ZZFORM"), null);
    await fetchIntradayBars("ZZFORM");
    assert.equal(asks, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("3c source: Charts draws the forming hour apart, with epoch-second times, and refetches on new data", () => {
  const read = (f: string) => fs.readFileSync(path.join(process.cwd(), "client", "src", f), "utf8");
  const area = read("components/ChartArea.tsx"), pane = read("components/ChartPane.tsx");
  assert.match(area, /setFormingHours\(\(prev\) => \(\{ \.\.\.prev, \[t\]: intradayForming\(t\) \}\)\)/);
  assert.match(area, /formingHour=\{freqView/);
  assert.match(area, /dataRevSeen\.current = dataRev;\s*setIntradayCache\(\{\}\);/);
  assert.match(pane, /period: "hourly" as const/);
  assert.match(pane, /time: \(intraday \? Number\(b\.time\) : b\.time\) as Time/);
  assert.match(pane, /time: \(intraday \? Number\(fp\.time\) : fp\.time\) as Time/);
});
