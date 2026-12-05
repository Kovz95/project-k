// Charts › Macro Overlay helpers (docs/macro-overlay-check-plan.md S3–S5):
// snapping FRED readings onto the daily trading-day axis, the publishing
// frequency read from a series' dates, and the period labels in the hover
// readout and the overlay list.
// Run: npx tsx --test scripts/macro-overlay.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { snapMacroOntoAxis, inferMacroFreq, macroPeriodLabel, macroListDate, isMacroSeries } from "@/lib/macroOverlay";

// Trading days around two monthly readings that fall on a weekend
// (2026-08-01 Sat, 2026-11-01 Sun) and one on a weekday (2026-10-01 Thu).
const AXIS = ["2026-07-30", "2026-07-31", "2026-08-03", "2026-08-04", "2026-09-30", "2026-10-01", "2026-10-30", "2026-11-02", "2026-11-03"];

test("snap: weekend readings move to the next trading day and keep their own date", () => {
  const out = snapMacroOntoAxis([
    { time: "2026-08-01", value: 4.2 },
    { time: "2026-10-01", value: 4.1 },
    { time: "2026-11-01", value: 4.0 },
  ], AXIS);
  assert.deepEqual(out, [
    { time: "2026-08-03", value: 4.2, customValues: { obs: "2026-08-01" } },
    { time: "2026-10-01", value: 4.1, customValues: { obs: "2026-10-01" } },
    { time: "2026-11-02", value: 4.0, customValues: { obs: "2026-11-01" } },
  ]);
  for (const p of out) assert.ok(AXIS.includes(p.time), `${p.time} is on the axis`);
});

test("snap: history before the axis lands on the first bar, the latest reading winning", () => {
  const out = snapMacroOntoAxis([
    { time: "2010-01-01", value: 9.8 },
    { time: "2026-06-01", value: 4.3 },
    { time: "2026-07-01", value: 4.25 },
    { time: "2026-08-01", value: 4.2 },
  ], AXIS);
  assert.deepEqual(out[0], { time: "2026-07-30", value: 4.25, customValues: { obs: "2026-07-01" } });
  assert.equal(out.length, 2);
});

test("snap: readings past the axis end land on the last bar, keeping the latest", () => {
  const out = snapMacroOntoAxis([
    { time: "2026-11-02", value: 1 },
    { time: "2026-12-01", value: 2 },
    { time: "2027-01-01", value: 3 },
  ], AXIS);
  assert.deepEqual(out, [
    { time: "2026-11-02", value: 1, customValues: { obs: "2026-11-02" } },
    { time: "2026-11-03", value: 3, customValues: { obs: "2027-01-01" } },
  ]);
});

test("snap: re-snapping keeps the original observation date; empty inputs pass through", () => {
  const once = snapMacroOntoAxis([{ time: "2026-11-01", value: 4 }], AXIS);
  assert.deepEqual(snapMacroOntoAxis(once, AXIS), once);
  assert.deepEqual(snapMacroOntoAxis([], AXIS), []);
  const data = [{ time: "2026-11-01", value: 4 }];
  assert.equal(snapMacroOntoAxis(data, []), data);
  assert.deepEqual(snapMacroOntoAxis([{ time: "2026-10-01", value: NaN }], AXIS), []);
});

test("inferMacroFreq reads the median gap between readings", () => {
  const series = (start: string, stepDays: number, n: number) => {
    const t0 = Date.parse(start + "T00:00:00Z");
    return Array.from({ length: n }, (_, i) => ({ time: new Date(t0 + i * stepDays * 864e5).toISOString().slice(0, 10) }));
  };
  assert.equal(inferMacroFreq(series("2024-01-01", 1, 30)), "D");
  assert.equal(inferMacroFreq(series("2024-01-01", 7, 30)), "W");
  assert.equal(inferMacroFreq(series("2024-01-01", 30, 30)), "M");
  assert.equal(inferMacroFreq(series("2020-01-01", 91, 12)), "Q");
  // Daily FRED rates skip weekends: still daily.
  assert.equal(inferMacroFreq(AXIS.map((time) => ({ time }))), "D");
  // Snapped monthly readings sit on trading days a month apart: still monthly.
  assert.equal(inferMacroFreq([{ time: "2026-08-03" }, { time: "2026-09-01" }, { time: "2026-10-01" }, { time: "2026-11-02" }]), "M");
  // Hourly epoch seconds and short series read as daily.
  assert.equal(inferMacroFreq([{ time: 1764000000 }, { time: 1764003600 }, { time: 1764007200 }]), "D");
  assert.equal(inferMacroFreq([{ time: "2026-01-01" }]), "D");
  assert.equal(inferMacroFreq(undefined), "D");
});

test("period labels: readout and overlay list", () => {
  assert.equal(macroPeriodLabel("2026-11-01", "M"), "Nov 2026");
  assert.equal(macroPeriodLabel("2026-11-02", "M"), "Nov 2026");
  assert.equal(macroPeriodLabel("2026-07-01", "Q"), "Q3 2026");
  assert.equal(macroPeriodLabel("2026-12-31", "Q"), "Q4 2026");
  assert.equal(macroPeriodLabel("2026-12-03", "D"), "2026-12-03");
  assert.equal(macroPeriodLabel("2026-11-28", "W"), "2026-11-28");

  const today = new Date("2026-12-05T12:00:00Z");
  assert.equal(macroListDate("2026-11-01", "M", today), "Nov '26");
  assert.equal(macroListDate("2026-07-01", "Q", today), "Q3 '26");
  assert.equal(macroListDate("2026-12-03", "D", today), "Dec 3");
  assert.equal(macroListDate("2025-12-26", "W", today), "Dec 26 '25");
  assert.equal(macroListDate(null, "M", today), "");
  assert.equal(macroListDate("bad", "M", today), "");
});

test("isMacroSeries: Macro Overlay series only", () => {
  assert.equal(isMacroSeries({ id: "macro:UNRATE", ticker: "MACRO" }), true);
  assert.equal(isMacroSeries({ id: "macro:DGS10", ticker: "X" }), true);
  assert.equal(isMacroSeries({ id: "AVB-close", ticker: "AVB" }), false);
});
