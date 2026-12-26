// Golden tests for the Phase E cross-section plumbing (docs/fundamentals-
// integration-plan.md P7): the template metric lists spell valid virtual
// `Reported ·` / derived names, sparse print legs are carried forward before a
// basket average or a pair join, and the print-series predicate is the shared
// freshness rule.
// Run: npx tsx scripts/test-reported-templates.ts
import { REPORTED_KPI_COLUMNS, REPORTED_RANKING_TEMPLATE, REPORTED_ACCEL_RANKING_TEMPLATE, REPORTED_SCATTER_PRESETS, REPORTED_PAIR_TEMPLATES } from "../client/src/lib/reportedTemplates";
import { carryLegsForward, weightedMemberAverage, PRINT_CARRY_DAYS } from "../client/src/lib/basketMetricSeries";
import { isPrintSeriesMetric, isReportedDerivedName } from "../shared/derivedMetrics";
import { parseConceptMetric } from "../shared/fundamentalConcepts";
import { parseTransformName } from "../shared/fundamentalTransforms";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── template names ───────────────────────────────────────────────────────────
const isVirtual = (m: string) => (m.startsWith("Reported · ") && parseConceptMetric(m) !== null) || isReportedDerivedName(m);
const reportedIn = (ms: string[]) => ms.filter(isVirtual);
const kpi = REPORTED_KPI_COLUMNS.map((c) => c.metric);
check(kpi.length === 7 && reportedIn(kpi).length === 7, "Heatmap 'Reported KPIs': 7 columns, every one a cross-company reported name", kpi);
check(kpi.includes("Reported · FFO per share (Q) TTM YoY % ΔQoQ"), "…including the FFO/share TTM growth ACCELERATION column (Phase 0)", kpi);
check(kpi.includes("Reported · Same-store NOI growth (Q)") && kpi.includes("Reported · Occupancy (Q)") && kpi.includes("Reported · FFO per share (Q) YoY %") && kpi.includes("Reported · AFFO per share (Q) TTM YoY %") && kpi.includes("Reported · Net debt / EBITDA (Q)"), "…spelled exactly like the catalog's virtual names", kpi);
check(REPORTED_KPI_COLUMNS.find((c) => /Net debt/.test(c.metric))?.lowerIsGreen === true && REPORTED_KPI_COLUMNS.filter((c) => c.lowerIsGreen).length === 1, "…only leverage is lower-is-green");
const rk = REPORTED_RANKING_TEMPLATE;
check(rk.metrics.length === 7 && reportedIn(rk.metrics).length === 7, "Ranking 'Reported growth & quality': 7 reported metrics", rk.metrics);
check(eq(Object.keys(rk.metricDirections).sort(), ["Net debt / Reported EBITDA (annualised)", "Reported Payout (AFFO)"]) && Object.values(rk.metricDirections).every((d) => d === -1), "…leverage and payout rank lower-is-better", rk.metricDirections);
check(Object.keys(rk.metricWeights).length === 7 && rk.metrics.every((m) => rk.metricWeights[m] > 0) && rk.metricWeights["Reported · FFO per share (Q) TTM YoY %"] === 2, "…every metric weighted, growth heaviest", rk.metricWeights);
check(REPORTED_SCATTER_PRESETS.length === 6 && REPORTED_SCATTER_PRESETS.every((p) => isVirtual(p.x) || isVirtual(p.y)), "Scatter: 6 presets, each with a reported axis", REPORTED_SCATTER_PRESETS.map((p) => p.label));
const ak = REPORTED_ACCEL_RANKING_TEMPLATE;
check(ak.metrics.length === 6 && reportedIn(ak.metrics).length === 6 && ak.metrics.filter((m) => parseTransformName(m)?.second).length === 3, "Ranking 'Reported acceleration': 6 reported metrics, 3 of them second-order (ΔQoQ) transforms", ak.metrics);
check(ak.metrics.includes("Reported · Same-store NOI growth (Q) QoQ Δpts") && ak.metricWeights["Reported · FFO per share (Q) TTM YoY % ΔQoQ"] === 2 && Object.keys(ak.metricDirections).length === 0, "…SS NOI growth accelerates via QoQ Δpts (already a rate); FFO accel weighted heaviest; every metric higher-is-better", ak);
check(REPORTED_PAIR_TEMPLATES.length === 4 && REPORTED_PAIR_TEMPLATES.every((p) => isVirtual(p.metricA) && p.metricA === p.metricB), "Pairs: 4 same-concept A/B templates", REPORTED_PAIR_TEMPLATES.map((p) => p.label));
const ttm = parseTransformName("Reported · AFFO per share (Q) TTM YoY %");
check(!!ttm && ttm.ttm === true && ttm.comparator === "YoY", "the TTM YoY template name parses as a TTM transform", ttm);

// ── print-series predicate ───────────────────────────────────────────────────
check(isPrintSeriesMetric("DLR · Core FFO per share (Q)") && isPrintSeriesMetric("Reported · Occupancy (Q)") && isPrintSeriesMetric("Reported · FFO per share (Q) TTM YoY %") && isPrintSeriesMetric("P / Reported FFO (TTM) @ DLR") && isPrintSeriesMetric("Net debt / Reported EBITDA (annualised)"), "print-series predicate: fundamentals, transforms, scoped and unscoped reported ratios");
check(!isPrintSeriesMetric("close") && !isPrintSeriesMetric("P/FFO FY2") && !isPrintSeriesMetric("1M Price Chg%"), "…daily series are not print series");

// ── carry-forward of sparse legs ─────────────────────────────────────────────
const A = [{ time: "2024-02-15", value: 1 }, { time: "2024-05-01", value: 2 }];
const B = [{ time: "2024-02-20", value: 10 }, { time: "2024-08-01", value: 20 }];
const [cA, cB] = carryLegsForward([A, B]);
check(eq(cA.map((p) => p.time), ["2024-02-15", "2024-02-20", "2024-05-01", "2024-08-01"]) && eq(cA.map((p) => p.value), [1, 1, 2, 2]), "leg A carried onto the union grid", cA);
check(eq(cB.map((p) => p.time), ["2024-02-20", "2024-05-01", "2024-08-01"]) && eq(cB.map((p) => p.value), [10, 10, 20]), "leg B starts at its first print (no back-fill)", cB);
const avg = weightedMemberAverage(["A", "B"], [cA, cB], () => 0.5);
check(eq(avg.map((p) => [p.time, p.value]), [["2024-02-15", 1], ["2024-02-20", 5.5], ["2024-05-01", 6], ["2024-08-01", 11]]), "weighted average over the carried legs (A alone before B's first print — the ≥ half-the-members rule; both after)", avg);
const stale = carryLegsForward([[{ time: "2020-01-01", value: 1 }], [{ time: "2024-01-01", value: 2 }]]);
check(eq(stale[0].map((p) => p.time), ["2020-01-01"]) && stale[1].length === 1, `a print is not carried past ${PRINT_CARRY_DAYS} days`, stale);
const edge = carryLegsForward([[{ time: "2024-01-01", value: 1 }], [{ time: "2025-07-02", value: 2 }]]);
check(edge[0].length === 2, "…but exactly 548 days still carries (18-month freshness window)", edge[0]);
check(eq(carryLegsForward([[], A])[0], []), "an empty leg stays empty (member without the row drops out)");
const withNaN = carryLegsForward([[{ time: "2024-01-01", value: NaN }, { time: "2024-03-01", value: 3 }], [{ time: "2024-02-01", value: 1 }]]);
check(eq(withNaN[0].map((p) => [p.time, p.value]), [["2024-03-01", 3]]), "non-finite prints are skipped, not carried", withNaN[0]);

if (failures) { console.log(`\n${failures} reported-template test(s) FAILED`); process.exit(1); }
console.log("all reported-template tests passed");
