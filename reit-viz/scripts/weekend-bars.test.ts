// Only trading days' prices (shared/weekendBars.ts, server/weekendGuard.ts): weekend bars that can't be sessions are
// left out where daily bars come into viz, and the real ones (crypto, India, a market that trades at weekends) stay.
// Run: npx tsx --tsconfig tsconfig.json --test scripts/weekend-bars.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isWeekendDay, weekendBarsToDrop, weekendRule, withoutIndexes } from "../shared/weekendBars";
import { weekendDrops, weekendGuardStats } from "../server/weekendGuard";
import { dayOf, seriesOf } from "../server/bars/format";
import { BarStore } from "../server/bars/store";
import { storePricesOfSymbol } from "../server/bars/daily";
import { pickBars } from "../server/priceSources";

/** Weekdays from `from` (inclusive), `n` of them. */
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86_400_000) {
    const iso = new Date(t).toISOString().slice(0, 10);
    if (!isWeekendDay(iso)) out.push(iso);
  }
  return out;
}

test("which series have weekend sessions: crypto every day, India's special sessions, the rest none", () => {
  for (const s of ["BTCUSD", "ETHUSD", "BTC-USD", "eth-usd"]) assert.equal(weekendRule(s), "every-day", s);
  for (const s of ["RELIANCE.NS", "500325.BO", "INFY-IN"]) assert.equal(weekendRule(s), "india", s);
  for (const s of ["BHP.AX", "0005.HK", "EURUSD", "USDJPY", "GBPUSD=X", "JPY=X", "^GSPC", "AAPL", "VOD-GB", "BHP-AU", "", "INDIGO"]) {
    assert.equal(weekendRule(s), "weekdays", s);
  }
  assert.deepEqual(["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2024-02-29", "2024-03-02"].map(isWeekendDay), [false, true, true, false, false, true]);
});

test("a Monday-to-Friday series loses its weekend bars; a market that trades at weekends keeps them", () => {
  // FMP's ASX history: Sunday 2025-10-05 copies Monday 2025-10-06 (daylight saving began in Sydney).
  const dates = [...weekdays("2025-09-01", 25), "2025-10-05"].sort();
  const sunday = dates.indexOf("2025-10-05");
  assert.deepEqual(weekendBarsToDrop("BHP.AX", dates), { drop: [sunday], weekendMarket: false });
  assert.deepEqual(weekendBarsToDrop("RELIANCE.NS", dates), { drop: [], weekendMarket: false });
  assert.deepEqual(weekendBarsToDrop("BTCUSD", dates), { drop: [], weekendMarket: false });
  // A Sunday-to-Thursday market (Riyadh): a Sunday every week is a session.
  const riyadh: string[] = [];
  for (let t = Date.parse("2025-09-07T00:00:00Z"); riyadh.length < 50; t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() <= 4) riyadh.push(d.toISOString().slice(0, 10));
  }
  assert.deepEqual(weekendBarsToDrop("2222.SR", riyadh), { drop: [], weekendMarket: true });
  // Its first weeks aren't enough to tell: under 8 weekend bars are dropped.
  assert.equal(weekendBarsToDrop("2222.SR", riyadh.slice(0, 30)).drop.length, 6);
  // withoutIndexes drops the same bar from every array named, and leaves the rest of the object as it is.
  const out = withoutIndexes({ dates: ["a", "b", "c"], closes: [1, 2, 3], other: [9] }, [1], ["dates", "closes"]);
  assert.deepEqual(out, { dates: ["a", "c"], closes: [1, 3], other: [9] });
});

test("the guard counts what it leaves out: a weekend copy goes, crypto's weekend stays", () => {
  const before = weekendGuardStats();
  const dates = ["2026-12-17", "2026-12-18", "2026-12-19"]; // an FX Saturday snapshot of Friday
  assert.deepEqual(weekendDrops("EURUSD", dates), [2]);
  const after = weekendGuardStats();
  assert.equal(after.dropped - before.dropped, 1);
  assert.equal(after.newest >= "2026-12-19", true);
  assert.deepEqual(weekendDrops("EURUSD", ["2026-12-16", "2026-12-17", "2026-12-18"]), []);
  assert.deepEqual(weekendDrops("BTCUSD", dates), []);
});

function storeWith(entries: Record<string, string[]>): BarStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "weekend-bars-"));
  const s = new BarStore(dir);
  for (const [t, days] of Object.entries(entries)) {
    const c = days.map((_, i) => 10 + i);
    s.put(t, 1, { daily: seriesOf("daily", days.map(dayOf), [c, c, c, c, c.map(() => 100)]) }, true);
  }
  s.saveManifest();
  return s;
}

test("the copy of the store answers trading days only: a frozen ASX listing's Sunday goes, India's and crypto's stay", () => {
  // The suspended ASX listing of 2026-12-13: a Sunday copy of its frozen price, with no Monday beside it.
  const asx = [...weekdays("2026-11-16", 20), "2026-12-13"].sort();
  const india = [...weekdays("2026-10-12", 20), "2026-11-08"].sort(); // Muhurat, Sunday 2026-11-08
  const s = storeWith({ "ZZW.AX": asx, "ZZW.NS": india, BTCUSD: [...weekdays("2026-11-16", 20), "2026-12-13"].sort() });
  const a = storePricesOfSymbol(s, "ZZW.AX")!;
  assert.equal(a.dates.includes("2026-12-13"), false);
  assert.equal(a.dates.length, 20);
  assert.equal(a.finalThrough, a.dates[a.dates.length - 1]);
  for (const k of ["opens", "highs", "lows", "closes", "adjCloses", "volumes"] as const) assert.equal(a[k].length, 20, k);
  assert.equal(a.dates.every((d) => !isWeekendDay(d)), true);
  assert.equal(storePricesOfSymbol(s, "ZZW.NS")!.dates.includes("2026-11-08"), true);
  assert.equal(storePricesOfSymbol(s, "BTCUSD")!.dates.includes("2026-12-13"), true);
});

test("the price extension adds no weekend day to the workbook's axis", () => {
  const wbDates = weekdays("2026-11-02", 30);
  const close = wbDates.map((_, i) => 50 + i * 0.1);
  const lastIdx = wbDates.length - 3;
  // The source has the workbook's days, at half its scale, and a Saturday after the last workbook close.
  const src = { dates: [...wbDates, "2026-12-12"].sort(), closes: [] as number[], volumes: [] as number[] };
  for (const d of src.dates) { const i = wbDates.indexOf(d); src.closes.push(i >= 0 ? close[i] / 2 : close[lastIdx] / 2); src.volumes.push(1000); }
  const today = "2026-12-14";
  const pick = pickBars({ wbDates, close, lastIdx, ohl: [], store: src, today });
  assert.ok("bars" in pick, JSON.stringify(pick));
  const days = [...pick.bars.keys()];
  assert.deepEqual(days, wbDates.slice(lastIdx + 1).filter((d) => d <= today));
  assert.equal(days.some(isWeekendDay), false);
});

test("every daily reader goes through the guard: the copy's reader (the hub's, and Chart says' worker's) and the extension", () => {
  // LF whatever the checkout: a Windows checkout's CRLF hid a too-broad check from local runs that CI's LF caught.
  const src = (f: string) => fs.readFileSync(path.resolve(import.meta.dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
  // The hub reads nothing but the copy (step 8 part 3b): no file of its own, no fetch.
  assert.doesNotMatch(src("server/yahooPrices.ts"), /readFileSync|fetch\(/);
  assert.match(src("server/bars/daily.ts"), /weekendDrops\(symbol, dates\)/);
  assert.match(src("server/absDirection/worker.ts"), /storePricesOfSymbol\(/);
  assert.doesNotMatch(src("server/absDirection/worker.ts"), /readFileSync\(file/);
  assert.match(src("server/priceSources.ts"), /isWeekendDay\(d\)/);
  assert.match(src("server/alertPriceBars.ts"), /weekend\(/);
});
