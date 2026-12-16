// A Yahoo daily bar is dated on the exchange's own day (server/yahooPrices.ts exchangeDay). Until 2026-12-16 the
// store read each bar's open in UTC: Sydney's 10:00 open is 23:00 UTC the day before from October to April, and
// Auckland's is always the day before, so those bars sat a day early and Mondays fell off Charts' date axis. The
// Price sources report found it (docs/indicator-gaps-plan.md step 2). A file written the old way, on an exchange
// where the two differ, is downloaded again whole; any other file only takes the mark.
// Run: npx tsx --test scripts/yahoo-exchange-days.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

// The store lives under the working folder: give it a scratch one before the module reads it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yahoo-days-"));
process.chdir(tmp);
const Y = await import("../server/yahooPrices");
const CACHE = path.join(tmp, "data", "yahoo-cache");

const at = (iso: string) => Date.parse(iso) / 1000;
type Bar = { t: number; c: number | null };
function chartJson(zone: string | undefined, gmtoffset: number | undefined, bars: Bar[]) {
  const c = bars.map((b) => b.c);
  return {
    chart: {
      error: null,
      result: [{
        meta: { currency: "AUD", ...(zone ? { exchangeTimezoneName: zone } : {}), ...(gmtoffset != null ? { gmtoffset } : {}) },
        timestamp: bars.map((b) => b.t),
        indicators: { quote: [{ open: c, high: c, low: c, close: c, volume: bars.map(() => 1000) }], adjclose: [{ adjclose: c }] },
      }],
    },
  };
}

test("each bar is dated on the exchange's own day", () => {
  // Yahoo's own stamps for BHP.AX and FPH.NZ around the 2025 changes (checked 2026-12-16).
  const syd = Y.chartBarsOf(chartJson("Australia/Sydney", 39600, [
    { t: at("2025-03-26T23:00Z"), c: 1 }, { t: at("2025-03-27T23:00Z"), c: 2 }, { t: at("2025-03-30T23:00Z"), c: 3 },
    { t: at("2025-10-01T00:00Z"), c: 4 }, { t: at("2025-10-05T23:00Z"), c: 5 },
  ]).chart.result[0]);
  assert.deepEqual(syd.dates, ["2025-03-27", "2025-03-28", "2025-03-31", "2025-10-01", "2025-10-06"], "Thu, Fri, Mon, winter Wed, Mon");
  assert.equal(syd.zone, "Australia/Sydney");
  assert.equal(syd.utcDaysDiffer, true);
  const akl = Y.chartBarsOf(chartJson("Pacific/Auckland", 46800, [{ t: at("2025-03-26T21:00Z"), c: 1 }, { t: at("2025-09-30T21:00Z"), c: 2 }]).chart.result[0]);
  assert.deepEqual(akl.dates, ["2025-03-27", "2025-10-01"]);
  assert.equal(akl.utcDaysDiffer, true);
  for (const [zone, iso, day] of [
    ["America/New_York", "2026-12-14T14:30Z", "2026-12-14"],
    ["America/New_York", "2026-07-14T13:30Z", "2026-07-14"],
    ["Asia/Tokyo", "2026-12-14T00:00Z", "2026-12-14"],
    ["Asia/Seoul", "2026-12-14T00:00Z", "2026-12-14"],
    ["Europe/London", "2026-12-14T08:00Z", "2026-12-14"],
    ["America/Sao_Paulo", "2026-12-14T13:00Z", "2026-12-14"],
  ] as const) {
    const b = Y.chartBarsOf(chartJson(zone, undefined, [{ t: at(iso), c: 1 }]).chart.result[0]);
    assert.deepEqual(b.dates, [day], zone);
    assert.equal(b.utcDaysDiffer, false, `${zone}: its UTC days are its own`);
  }
});

test("Sydney's winter bars still say its UTC days can differ", () => {
  // 10:00 AEST is 00:00 UTC, the same day; in January 10:00 AEDT is 23:00 UTC the day before.
  const winter = Y.chartBarsOf(chartJson("Australia/Sydney", 36000, [{ t: at("2025-07-01T00:00Z"), c: 1 }, { t: at("2025-07-02T00:00Z"), c: 2 }]).chart.result[0]);
  assert.deepEqual(winter.dates, ["2025-07-01", "2025-07-02"]);
  assert.equal(winter.utcDaysDiffer, true);
  assert.equal(Y.utcDaysCouldDiffer([]), false, "nothing to judge");
});

test("a session with no close yet is listed on its own day; without a zone, Yahoo's offset dates it", () => {
  const b = Y.chartBarsOf(chartJson("Australia/Sydney", 39600, [{ t: at("2026-12-13T23:00Z"), c: 1 }, { t: at("2026-12-14T23:00Z"), c: null }]).chart.result[0]);
  assert.deepEqual(b.dates, ["2026-12-14"]);
  assert.deepEqual(b.gaps, ["2026-12-15"]);
  assert.equal(Y.exchangeDay(at("2026-12-13T23:00Z"), undefined, 39600), "2026-12-14", "offset only");
  assert.equal(Y.exchangeDay(at("2026-12-13T23:00Z"), "Mars/Olympus_Mons", 39600), "2026-12-14", "a zone this runtime doesn't know");
  assert.equal(Y.exchangeDay(at("2026-12-13T23:00Z")), "2026-12-13", "nothing known: UTC");
  assert.equal(Y.exchangeDay(at("2026-12-14T23:00Z"), "Australia/Sydney"), "2026-12-15");
});

// ── The store, end to end against a stubbed Yahoo ─────────────────────────
/** Weekdays from `from` to `to`, as yyyy-mm-dd. */
function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
// Sydney in summer (AEDT, +11; 2026 runs to 5 April and from 4 October, else AEST, +10) and New York in winter
// (EST, −5), each session at its open.
const SYD_DAYS = weekdays("2026-11-02", "2026-12-15");
const NY_DAYS = weekdays("2026-11-09", "2026-12-15");
const sydOpen = (d: string) => at(`${d}T10:00:00${d < "2026-04-05" || d >= "2026-10-04" ? "+11:00" : "+10:00"}`);
let sydDays: readonly string[] = SYD_DAYS;
const nyOpen = (d: string) => at(`${d}T09:30:00-05:00`);
const px = (i: number) => Math.round((50 + i * 0.37) * 100) / 100;

let calls: string[] = [];
let blankSyd: string | null = null; // a Sydney session Yahoo lists with no close
function stubYahoo(): void {
  globalThis.fetch = (async (input: any) => {
    const url = new URL(String(input));
    const sym = decodeURIComponent(url.pathname.split("/").pop()!);
    const from = Number(url.searchParams.get("period1"));
    calls.push(sym);
    const [zone, off, days, open] = sym === "BHP.AX" ? ["Australia/Sydney", 39600, sydDays, sydOpen] as const : ["America/New_York", -18000, NY_DAYS, nyOpen] as const;
    const bars = days.map((d, i) => ({ t: open(d), c: d === blankSyd && sym === "BHP.AX" ? null : px(i) })).filter((b) => b.t >= from);
    return new Response(JSON.stringify(chartJson(zone, off, bars)), { status: 200 });
  }) as typeof fetch;
}
/** A store file as it was written before 2026-12-16: each bar's day read in UTC, no mark. */
function oldFile(ticker: string, days: readonly string[], open: (d: string) => number, extra: Record<string, unknown> = {}): void {
  const dates = days.map((d) => new Date(open(d) * 1000).toISOString().slice(0, 10));
  const c = days.map((_, i) => px(i));
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(path.join(CACHE, `${ticker}.json`), JSON.stringify({
    ticker, dates, opens: c, highs: c, lows: c, closes: c, adjCloses: c, volumes: days.map(() => 1000), fetchedAt: "2026-12-15T07:20:00.000Z", currency: "AUD", ...extra,
  }));
}
const stored = (ticker: string) => JSON.parse(fs.readFileSync(path.join(CACHE, `${ticker}.json`), "utf8"));

test("an old Sydney file is downloaded again whole, onto Sydney's days", async () => {
  stubYahoo();
  oldFile("BHP-AU", SYD_DAYS, sydOpen);
  assert.ok(stored("BHP-AU").dates.includes("2026-12-13"), "the old file holds a Sunday (Monday the 14th, a day early)");
  calls = [];
  const before = Y.yahooFetchStats().redated;
  const data = await Y.fetchYahooPrices("BHP-AU", true);
  assert.deepEqual(calls, ["BHP.AX", "BHP.AX"], "the tail, then the whole history");
  assert.equal(Y.yahooFetchStats().redated, before + 1);
  assert.deepEqual(data.dates, SYD_DAYS);
  assert.deepEqual(data.closes, SYD_DAYS.map((_, i) => px(i)));
  assert.equal(data.exchangeDays, true);
  assert.deepEqual(stored("BHP-AU").dates, SYD_DAYS, "written to the store");
});

test("an old Sydney file refreshed in winter is downloaded again too", async () => {
  // Its newest weeks are winter bars, dated right, so the tail agrees with it; its March bars are still a day early.
  sydDays = weekdays("2026-03-02", "2026-05-29");
  try {
    stubYahoo();
    oldFile("BHP-AU", sydDays, sydOpen);
    assert.ok(stored("BHP-AU").dates.includes("2026-03-01"), "a March Monday, a day early");
    calls = [];
    const data = await Y.fetchYahooPrices("BHP-AU", true);
    assert.deepEqual(calls, ["BHP.AX", "BHP.AX"], "the tail, then the whole history");
    assert.deepEqual(data.dates, sydDays);
  } finally {
    sydDays = SYD_DAYS;
  }
});

test("nothing of an old Sydney file is kept, not even a bar Yahoo has blanked", async () => {
  stubYahoo();
  // The old file's "2026-12-14" is Tuesday the 15th's bar. Kept for a blank Monday, it would put Tuesday's close on Monday.
  oldFile("BHP-AU", SYD_DAYS, sydOpen, { finalThrough: "2026-12-14" });
  blankSyd = "2026-12-14";
  try {
    calls = [];
    const data = await Y.fetchYahooPrices("BHP-AU", true, { full: true });
    assert.deepEqual(calls, ["BHP.AX"]);
    assert.equal(data.dates.includes("2026-12-14"), false, "Monday stays out until Yahoo has its close");
    assert.deepEqual(data.dates, SYD_DAYS.filter((d) => d !== "2026-12-14"));
  } finally {
    blankSyd = null;
  }
});

test("a Sydney file written on its own days only takes the tail", async () => {
  stubYahoo();
  await Y.fetchYahooPrices("BHP-AU", true, { full: true });
  calls = [];
  const before = Y.yahooFetchStats().redated;
  const data = await Y.fetchYahooPrices("BHP-AU", true);
  assert.deepEqual(calls, ["BHP.AX"], "one tail request");
  assert.equal(Y.yahooFetchStats().redated, before);
  assert.deepEqual(data.dates, SYD_DAYS);
});

test("an old New York file was right all along: it takes the tail and the mark", async () => {
  stubYahoo();
  oldFile("ADC", NY_DAYS, nyOpen);
  calls = [];
  const before = Y.yahooFetchStats().redated;
  const data = await Y.fetchYahooPrices("ADC", true);
  assert.deepEqual(calls, ["ADC"], "one tail request");
  assert.equal(Y.yahooFetchStats().redated, before);
  assert.deepEqual(data.dates, NY_DAYS);
  assert.equal(stored("ADC").exchangeDays, true);
});

test("datedInUtc: only an unmarked file next to bars whose UTC days differ", () => {
  const file = { ticker: "X", dates: ["2026-12-14"], opens: [1], highs: [1], lows: [1], closes: [1], adjCloses: [1], volumes: [1], fetchedAt: "" };
  const bars = (utcDaysDiffer: boolean) => ({ dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [], bytes: 0, utcDaysDiffer });
  assert.equal(Y.datedInUtc(file, bars(true)), true);
  assert.equal(Y.datedInUtc({ ...file, exchangeDays: true }, bars(true)), false);
  assert.equal(Y.datedInUtc(file, bars(false)), false);
  assert.equal(Y.datedInUtc(null, bars(true)), false);
});

test.after(() => {
  process.chdir(os.tmpdir());
  fs.rmSync(tmp, { recursive: true, force: true });
});
