// Golden tests for the Phase F own-history print windows (plan P11) and the
// revision diff (plan P10).
// Run: npx tsx scripts/test-print-sample.ts
import { printSample, ownHistorySample, isPrintSeries, MIN_PRINTS, PRINT_WINDOWS, historyContext } from "../client/src/lib/valuationContext";
import { diffTables } from "../server/fundamentals/store";
import { companyHealth } from "../server/fundamentals/health";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── printSample ──────────────────────────────────────────────────────────────
check(eq(printSample([1, 1, 1, 2, 2, 3, 3, 3, 3]), [1, 2, 3]), "a forward-filled step collapses to its prints");
check(eq(printSample([1, 2, 3, 2, 1]), [1, 2, 3, 2, 1]), "a series with no repeats is unchanged (sparse print points)");
check(eq(printSample([1, 1, 2, 2, 1, 1]), [1, 2, 1]), "a value that returns later is a new print");
check(eq(printSample([NaN, 1, 1, NaN, 2]), [1, 2]), "non-finite values are skipped, not prints");
check(eq(printSample([1, 2, 3, 4, 5, 6], 4), [3, 4, 5, 6]), "nPrints keeps the LAST n prints");
check(eq(printSample([], 4), []), "empty in, empty out");

// ── predicate + sample ───────────────────────────────────────────────────────
check(isPrintSeries("DLR · Core FFO per share (Q)") && isPrintSeries("Reported · Occupancy (Q) YoY Δpts") && isPrintSeries("P / Reported FFO (TTM) @ DLR") && isPrintSeries("Reported FFO/share guidance vs initial %"), "print series: fundamentals, transforms, scoped reported ratios, guidance");
check(!isPrintSeries("P/FFO FY2") && !isPrintSeries("close") && !isPrintSeries(null) && !isPrintSeries(""), "daily metrics / empty names are not print series");
const step = [5, 5, 5, 5, 6, 6, 6, 7, 7, 7, 7, 8, 8];
const ownP = ownHistorySample("AAA · NOI margin (Q)", step, 6);
check(ownP.prints && eq(ownP.sample, [5, 6, 7, 8]) && ownP.enough, `a print series with ${MIN_PRINTS} prints is enough (13 bars → 4 prints)`, ownP);
const ownP3 = ownHistorySample("AAA · NOI margin (Q)", [5, 5, 6, 6, 7, 7, 7, 7, 7, 7], 6);
check(ownP3.prints && !ownP3.enough && ownP3.sample.length === 3, "…3 prints is not, however many bars they span", ownP3);
const ownD = ownHistorySample("P/FFO FY2", step, 6);
check(!ownD.prints && ownD.enough && ownD.sample.length === 13, "a daily metric keeps the caller's bar gate and every bar", ownD);
check(!ownHistorySample("P/FFO FY2", [1, 2, 3, 4, 5], 6).enough, "…5 bars under a 6-bar gate is not enough");
const h = historyContext(ownP.sample, 8);
check(!!h && h.pct === 100 && h.max === 8 && h.min === 5, "historyContext over the prints: the latest print is the 100th percentile of 4 prints", h);
check(PRINT_WINDOWS.short === 8 && PRINT_WINDOWS.mid === 12 && PRINT_WINDOWS.long === 20, "print windows 8 / 12 / 20");

// ── diffTables (revision history) ────────────────────────────────────────────
const periods = { Q: [{ label: "1Q24", fiscalYear: 2024, fiscalQuarter: 1, end: "2024-03-31", reported: "2024-05-01", stamp: "row" as const }, { label: "2Q24", fiscalYear: 2024, fiscalQuarter: 2, end: "2024-06-30", reported: "2024-08-01", stamp: "row" as const }], FY: [] };
const meta = { unit: "usd_m", unitLabel: "$m", source: "", category: "Income", subcategory: "" };
const existing = { ticker: "AAA", sheet: "AAA", fiscalYearEndMonth: 12, fyeSource: "cell", periods, values: { Rev: { Q: [100, 110], FY: [] }, NOI: { Q: [60, null], FY: [] } }, metricMeta: { Rev: meta, NOI: meta }, order: ["Rev", "NOI"] };
const merged = { ...existing, periods: { Q: [...periods.Q, { label: "3Q24", fiscalYear: 2024, fiscalQuarter: 3, end: "2024-09-30", reported: "2024-11-01", stamp: "row" as const }], FY: [] }, values: { Rev: { Q: [100, 999, 120], FY: [] }, NOI: { Q: [60, 70, 72], FY: [] } } };
const d = diffTables(existing as any, merged as any);
check(d.length === 1 && d[0].row === "Rev" && d[0].period === "2Q24" && d[0].old === 110 && d[0].new === 999 && d[0].cadence === "Q", "diff: only the overwritten cell (a filled-in blank and a new period are not revisions)", d);
check(diffTables(existing as any, existing as any).length === 0, "diff of a table with itself is empty");

// ── companyHealth ────────────────────────────────────────────────────────────
const today = "2024-12-01";
const hc = companyHealth(merged as any, ["2024-05-01", "2024-08-01", "2024-11-01", "2025-02-05"], today);
check(!hc.behind && !hc.stale && hc.lastPeriod === "3Q24" && hc.lastPrint === "2024-11-01" && hc.nextEarnings === "2025-02-05" && hc.lastEarnings === "2024-11-01", "current sheet: not behind, next print known", hc);
const hb = companyHealth(existing as any, ["2024-05-01", "2024-08-01", "2024-11-01", "2025-02-05"], today);
check(hb.behind && hb.lastPeriod === "2Q24" && hb.lastEarnings === "2024-11-01", "a quarter reported after the last print → behind", hb);
check(eq(hb.rowsMissingLatest, ["NOI"]), "NOI blank in the latest quarter after a value before → listed", hb.rowsMissingLatest);
const hs = companyHealth(existing as any, [], "2025-06-01");
check(hs.stale && !hs.behind && hs.nextEarnings === null, "no earnings dates: stale by age, never 'behind'", hs);

if (failures) { console.log(`\n${failures} print-sample test(s) FAILED`); process.exit(1); }
console.log("all print-sample tests passed");
