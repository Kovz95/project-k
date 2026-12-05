// Short Interest's sources (docs/finra-si-check-plan.md): the one request that
// carries both sources' latest values, the scans the server keeps warm, and the
// page's FINRA coverage line.
// Run: npx tsx --test scripts/short-interest-sources.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { SI_SOURCES, SI_LATEST_METRICS, SI_PREWARM_SCANS } from "@shared/shortInterestSources";
import { siMetricsFor, finraCoverage, siLevelMetric } from "@/lib/shortInterestEngine";

test("one request carries every column of both sources, each once", () => {
  for (const src of Object.values(SI_SOURCES)) {
    for (const m of [src.level, src.d1W, src.d1M, src.d3M, src.d6M, src.dtc, src.shares].filter(Boolean) as string[]) {
      assert.ok(SI_LATEST_METRICS.includes(m), m);
    }
  }
  assert.equal(new Set(SI_LATEST_METRICS).size, SI_LATEST_METRICS.length);
  assert.equal(SI_LATEST_METRICS.length, 12);
});

test("the warmed scans are the page's own requests", () => {
  const bm = SI_PREWARM_SCANS.find((s) => s.path === "/api/batch-metrics")!;
  // getLatestMetricsForAllTickers sends { metrics, dateIdx, avgDays: 0 }, metrics in SI_LATEST_METRICS order:
  // the server caches by that exact body, so the order must match.
  assert.deepEqual(bm.body, { metrics: [...SI_LATEST_METRICS], dateIdx: -1, avgDays: 0 });
  const series = SI_PREWARM_SCANS.filter((s) => s.path === "/api/batch-series").map((s) => (s.body.metrics as string[]).join("|")).sort();
  assert.deepEqual(series, [siLevelMetric("finra"), siLevelMetric("workbook")].sort());
});

const latest = {
  "Short Interest%": { O: 3.1, SPG: 2.2 },
  "SI Δ Last Report": { O: 0.1 },
  "SI Δ 1M": {}, "SI Δ 3M": {}, "SI Δ 6M": {},
  "Short Interest% (FINRA)": { O: 4.8 },
  "SI Δ Last Report (FINRA)": { O: 0.4 },
  "SI Δ 1M (FINRA)": {}, "SI Δ 3M (FINRA)": {}, "SI Δ 6M (FINRA)": {},
  "Days to Cover (FINRA)": { O: 7.26, SPG: 6.37 },
  "Shares Short (FINRA)": { O: 45676484, SPG: 9857216 },
};

test("each source reads its own columns out of the one answer", () => {
  const wb = siMetricsFor(latest, "workbook");
  assert.deepEqual(wb.siPct, { O: 3.1, SPG: 2.2 });
  assert.equal(wb.dtc, undefined);
  assert.equal(wb.shares, undefined);
  const fi = siMetricsFor(latest, "finra");
  assert.deepEqual(fi.siPct, { O: 4.8 });
  assert.deepEqual(fi.d1W, { O: 0.4 });
  assert.equal(fi.dtc?.SPG, 6.37);
  // a metric the server left out reads as no values, not a crash
  assert.deepEqual(siMetricsFor({}, "finra").siPct, {});
});

test("the coverage line counts reported names and the ones missing a %", () => {
  const fi = siMetricsFor(latest, "finra");
  assert.deepEqual(finraCoverage(fi, ["O", "SPG", "PLD"]), { names: 3, withShares: 2, withPct: 1, noPct: ["SPG"] });
  // nothing reported: no coverage, so the page shows its empty note instead
  assert.equal(finraCoverage(siMetricsFor({}, "finra"), ["O"]).withShares, 0);
});
