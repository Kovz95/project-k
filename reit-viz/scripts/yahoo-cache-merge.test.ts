// The Yahoo price store never goes back a day (server/yahooPrices.ts mergeTail, fullFromBars).
// Some hours after the US close Yahoo lists the day's bar with no close; a refresh then used to
// delete the bar the store already had, so a list made at 7:20 PM New York (Direction Ranks'
// evening run) and the page opened at 9 PM read different days (prod, 2026-12-15).
// Run: npx tsx --test scripts/yahoo-cache-merge.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { finalThroughOf, fullFromBars, mergeTail, type ChartBars, type YahooPriceData } from "../server/yahooPrices";

const DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"];
const close = (d: string) => 70 + DAYS.indexOf(d) / 10;
/** A US session's open (9:30 New York, 14:30 UTC in December), epoch s. */
const openOf = (d: string) => Date.parse(`${d}T14:30:00Z`) / 1000;

function file(dates: string[], extra: Partial<YahooPriceData> = {}): YahooPriceData {
  return {
    ticker: "ADC", dates, opens: dates.map(close), highs: dates.map(close), lows: dates.map(close),
    closes: dates.map(close), adjCloses: dates.map(close), volumes: dates.map(() => 1e6),
    fetchedAt: "2026-12-15T00:20:00.000Z", ...extra,
  };
}
function chart(dates: string[], gaps: string[] = [], px: (d: string) => number = close): ChartBars {
  return {
    dates, opens: dates.map(px), highs: dates.map(px), lows: dates.map(px), closes: dates.map(px),
    adjCloses: dates.map(px), volumes: dates.map(() => 2e6), bytes: 0, gaps, lastOpen: dates.length ? openOf(dates[dates.length - 1]) : undefined,
  };
}
const at = (iso: string) => Date.parse(iso);

test("a bar's close is final once its session has ended and settled, or once a later session exists", () => {
  const b = chart(DAYS);
  assert.equal(finalThroughOf(b, at("2026-12-14T20:00:00Z")), "2026-12-11", "mid-session: Monday isn't final");
  assert.equal(finalThroughOf(b, at("2026-12-14T23:29:00Z")), "2026-12-11");
  assert.equal(finalThroughOf(b, at("2026-12-14T23:31:00Z")), "2026-12-14", "6:31 PM New York");
  // When Yahoo says the session ends at 21:00 UTC, it's final from 21:30 (the 5:15 PM price update).
  const told = { ...b, lastEnd: Date.parse("2026-12-14T21:00:00Z") / 1000 };
  assert.equal(finalThroughOf(told, at("2026-12-14T21:29:00Z")), "2026-12-11");
  assert.equal(finalThroughOf(told, at("2026-12-14T22:15:00Z")), "2026-12-14");
  const blanked = chart(DAYS.slice(0, -1), ["2026-12-14"]);
  assert.equal(finalThroughOf(blanked, at("2026-12-15T02:00:00Z")), "2026-12-11");
  assert.equal(finalThroughOf({ dates: [] }, Date.now()), undefined);
});

test("a finished bar Yahoo now lists with no close stays in the store", () => {
  // The evening run's refresh (00:20 UTC) stored Monday's close; at 02:00 UTC Yahoo blanks it.
  const prev = file(DAYS, { finalThrough: "2026-12-14" });
  const tail = chart(DAYS.slice(1, -1), ["2026-12-14"]);
  const m = mergeTail("ADC", prev, tail, at("2026-12-15T02:00:00Z"))!;
  assert.ok(m, "the overlap agrees, so the tail merges");
  assert.deepEqual(m.dates, DAYS);
  assert.equal(m.closes.at(-1), close("2026-12-14"));
  assert.equal(m.finalThrough, "2026-12-14");
  assert.equal(m.volumes.at(-2), 2e6, "the bars Yahoo did send are the tail's");
});

test("a bar stored mid-session is not held: it waits for Yahoo's close", () => {
  const prev = file(DAYS, { finalThrough: "2026-12-11", fetchedAt: "2026-12-14T19:00:00.000Z" });
  const m = mergeTail("ADC", prev, chart(DAYS.slice(1, -1), ["2026-12-14"]), at("2026-12-15T02:00:00Z"))!;
  assert.deepEqual(m.dates, DAYS.slice(0, -1));
  assert.equal(m.finalThrough, "2026-12-11");
});

test("a file written before finalThrough existed keeps the old behaviour", () => {
  const m = mergeTail("ADC", file(DAYS), chart(DAYS.slice(1, -1), ["2026-12-14"]), at("2026-12-15T02:00:00Z"))!;
  assert.deepEqual(m.dates, DAYS.slice(0, -1));
});

test("a bar Yahoo no longer lists at all is dropped, and a filled-in bar replaces the stored one", () => {
  // A stored bar on a day Yahoo doesn't list (no gap) goes, as before.
  const odd = mergeTail("ADC", file(DAYS, { finalThrough: "2026-12-14" }), chart(DAYS.slice(1, -1)), at("2026-12-15T02:00:00Z"))!;
  assert.deepEqual(odd.dates, DAYS.slice(0, -1));
  // Once Yahoo has the close again, its bar wins (a revised close heals).
  const revised = chart(DAYS.slice(1), [], (d) => (d === "2026-12-14" ? 71.23 : close(d)));
  const m = mergeTail("ADC", file(DAYS, { finalThrough: "2026-12-14" }), revised, at("2026-12-15T13:00:00Z"))!;
  assert.deepEqual(m.dates, DAYS);
  assert.equal(m.closes.at(-1), 71.23);
  assert.equal(m.finalThrough, "2026-12-14");
});

test("a moved history still goes full, and the full download holds the blanked bar too", () => {
  const prev = file(DAYS, { finalThrough: "2026-12-14" });
  // A dividend re-adjusted every earlier adjusted close: the overlap check sends it to a full download.
  const adjusted = chart(DAYS.slice(0, -1), ["2026-12-14"]);
  adjusted.adjCloses = adjusted.closes.map((c) => c * 0.99);
  assert.equal(mergeTail("ADC", prev, adjusted, at("2026-12-15T02:00:00Z")), null);
  const full = fullFromBars("ADC", prev, adjusted, at("2026-12-15T02:00:00Z"));
  assert.deepEqual(full.dates, DAYS);
  assert.equal(full.closes.at(-1), close("2026-12-14"));
  assert.ok(Math.abs(full.adjCloses.at(-1)! - close("2026-12-14") * 0.99) < 1e-9, "the held bar takes the newest adjustment");
  assert.equal(full.ticker, "ADC");
  assert.equal(full.finalThrough, "2026-12-14");
  assert.ok(!("gaps" in full) && !("bytes" in full) && !("lastOpen" in full), "only the file's own fields are stored");
  // With nothing stored, a full download is what Yahoo sent.
  assert.deepEqual(fullFromBars("ADC", null, adjusted, at("2026-12-15T02:00:00Z")).dates, DAYS.slice(0, -1));
});
