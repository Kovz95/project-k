// Golden tests for the guidance walk (shared/guidanceWalk) and its derived
// series (shared/derivedMetrics REPORTED_GUIDANCE). Run: npx tsx scripts/test-guidance-walk.ts
import { fiscalYearEndFor, targetFiscalYearEnd, midpointOf, buildGuidanceWalk, midVsInitialPairs, actualVsInitialPairs, raisesYtdPairs, guidancePrintsFrom } from "../shared/guidanceWalk";
import { derivedPairs, derivedSeriesSources, isDerivedSeriesMetric, reportedDerivedMapped, REPORTED_GUIDANCE_NAMES, REPORTED_GUIDANCE_PCT_NAMES, parseScopedReportedName, maxStaleLag } from "../shared/derivedMetrics";
import { companionSeriesName } from "../shared/fundamentalTransforms";
import { guessConcept, resolveConceptMap } from "../shared/fundamentalConcepts";
import { fundSignalMetrics } from "../client/src/lib/fundamentalSignals";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Math.abs(a - b) <= eps;

console.log("1. fiscal-year mapping");
check(fiscalYearEndFor(20240331, 12) === 20241231 && fiscalYearEndFor(20241231, 12) === 20241231, "December FYE: any 2024 month → 2024-12-31");
check(fiscalYearEndFor(20240930, 6) === 20250630 && fiscalYearEndFor(20240630, 6) === 20240630, "June FYE: Sep 2024 → FY ending 2025-06-30; Jun 2024 → 2024-06-30");
check(targetFiscalYearEnd(20241231, 12) === 20251231, "the Q4 print (period end = FY end) guides NEXT year");
check(targetFiscalYearEnd(20240930, 12) === 20241231 && targetFiscalYearEnd(20240331, 12) === 20241231, "Q1–Q3 prints guide the current year");
check(targetFiscalYearEnd(20240630, 6) === 20250630 && targetFiscalYearEnd(20240331, 6) === 20240630, "June FYE: the Jun-quarter print guides next year, the Mar quarter the current one");
check(midpointOf(6.3, 6.5) === 6.4 && midpointOf(6.3, null) === 6.3 && midpointOf(null, null) === null, "midpoint of a range / a single bound / nothing");

console.log("2. DLR-like walk (verified against the sheet's own 'vs initial guidance' row)");
{
  // Core FFO/share guidance midpoints by print (period end of the quarter reported with), FY actuals ex promote
  const prints = [
    { idx: 10, periodEnd: 20221231, low: null, high: null, mid: 6.70 },   // 4Q22 print → FY23 initial
    { idx: 20, periodEnd: 20230331, low: null, high: null, mid: 6.70 },
    { idx: 30, periodEnd: 20230630, low: null, high: null, mid: 6.60 },   // cut
    { idx: 40, periodEnd: 20230930, low: null, high: null, mid: 6.60 },
    { idx: 50, periodEnd: 20231231, low: null, high: null, mid: 6.675 },  // 4Q23 → FY24 initial
    { idx: 60, periodEnd: 20240331, low: null, high: null, mid: 6.675 },
    { idx: 70, periodEnd: 20240630, low: null, high: null, mid: 6.675 },
    { idx: 80, periodEnd: 20240930, low: null, high: null, mid: 6.70 },   // raise
    { idx: 90, periodEnd: 20241231, low: null, high: null, mid: 7.05 },   // 4Q24 → FY25 initial
    { idx: 100, periodEnd: 20250331, low: null, high: null, mid: 7.10 },
    { idx: 110, periodEnd: 20250630, low: null, high: null, mid: 7.15 },
    { idx: 120, periodEnd: 20250930, low: null, high: null, mid: 7.275 },
    { idx: 130, periodEnd: 20251231, low: null, high: null, mid: 7.95 },  // 4Q25 → FY26 initial
  ];
  const actuals = [{ idx: 50, periodEnd: 20231231, value: 6.5866 }, { idx: 90, periodEnd: 20241231, value: 6.7148 }, { idx: 130, periodEnd: 20251231, value: 7.3908 }];
  const walk = buildGuidanceWalk(prints, actuals, 12);
  check(eq(walk.map((w) => w.fyEnd), [20231231, 20241231, 20251231, 20261231]), "four fiscal years (FY26 has only its initial)", walk.map((w) => w.fyEnd));
  const fy = (end: number) => walk.find((w) => w.fyEnd === end)!;
  check(fy(20231231).initial.idx === 10 && fy(20231231).initialIsTrue && fy(20231231).prints.length === 4 && fy(20231231).cuts === 1 && fy(20231231).raises === 0, "FY23: initial = the 4Q22 print (a true initial), 4 prints, one cut");
  check(near(fy(20231231).actualVsInitial, 6.5866 / 6.70 - 1) && Math.round(fy(20231231).actualVsInitial! * 1e4) / 1e4 === -0.0169, "FY23 actual vs initial −1.69% (sheet row: −0.0169)");
  check(Math.round(fy(20241231).actualVsInitial! * 1e4) / 1e4 === 0.006 && fy(20241231).raises === 1, "FY24 actual vs initial +0.60% (sheet row: 0.006), one raise");
  check(Math.round(fy(20251231).actualVsInitial! * 1e4) / 1e4 === 0.0483 && fy(20251231).raises === 3 && near(fy(20251231).midVsInitial, 7.275 / 7.05 - 1), "FY25 actual vs initial +4.83% (sheet row: 0.0483), three raises, latest mid +3.2% vs initial");
  check(fy(20261231).actual === null && fy(20261231).actualVsInitial === null && fy(20261231).prints.length === 1, "FY26: no actual yet");
  check(eq(actualVsInitialPairs(prints, actuals, 12), [[50, fy(20231231).actualVsInitial], [90, fy(20241231).actualVsInitial], [130, fy(20251231).actualVsInitial]]), "actual-vs-initial series sits on the FY print bars");
  const mvi = midVsInitialPairs(prints, 12);
  check(mvi.length === prints.length && mvi[0][1] === 0 && near(mvi.find(([i]) => i === 30)![1], 6.6 / 6.7 - 1) && near(mvi.find(([i]) => i === 120)![1], 7.275 / 7.05 - 1) && mvi.find(([i]) => i === 130)![1] === 0, "mid-vs-initial: 0 at each initial, −1.5% after the FY23 cut, +3.2% at 3Q25");
  check(eq(raisesYtdPairs(prints, 12).filter(([i]) => i >= 90 && i <= 130).map(([, n]) => n), [0, 1, 2, 3, 0]), "raises YTD through FY25: 0,1,2,3 then 0 at the FY26 initial");
}

console.log("3. prints from sparse series");
{
  const endAt = new Map<number, number>([[1, 20240331], [2, 20240630], [3, 20240930]]);
  const p = guidancePrintsFrom((i) => endAt.get(i), null, [[1, 6.3], [2, 6.35], [3, 6.4]], [[1, 6.5], [2, 6.55], [3, 6.6]]);
  const r4 = (v: number | null) => (v == null ? null : Math.round(v * 1e4) / 1e4);
  check(eq(p.map((x) => [x.idx, r4(x.mid), x.low, x.high]), [[1, 6.4, 6.3, 6.5], [2, 6.45, 6.35, 6.55], [3, 6.5, 6.4, 6.6]]), "no midpoint row → average of low and high, bounds kept");
  const p2 = guidancePrintsFrom((i) => endAt.get(i), [[1, 6.41], [2, 6.46]], [[1, 6.3]], [[1, 6.5], [2, 6.55], [9, 7]]);
  check(eq(p2.map((x) => [x.idx, x.mid]), [[1, 6.41], [2, 6.46]]) && p2[1].low === null, "a midpoint row wins over the bounds; a print with no period end (idx 9) is dropped");
}

console.log("4. derived metrics through derivedPairs");
{
  const T = "AAA";
  const rows: Record<string, string> = { guidance_ffo_ps_low: "Core FFO per share guidance, low", guidance_ffo_ps_high: "Core FFO per share guidance, high", ffo_ps: "Core FFO per share" };
  const conceptRow = (t: string, id: string) => (t === T ? rows[id] : undefined);
  const store: Record<string, [number, number][]> = {
    [companionSeriesName("Q")]: [[10, 20230331], [20, 20230630], [30, 20230930], [40, 20231231], [50, 20240331], [60, 20240630], [70, 20240930], [80, 20241231]],
    [companionSeriesName("FY")]: [[42, 20231231], [82, 20241231]],
    "AAA · Core FFO per share guidance, low (Q)": [[10, 6.0], [20, 6.05], [30, 6.05], [40, 6.3], [50, 6.35], [60, 6.35], [70, 6.4], [80, 6.7]],
    "AAA · Core FFO per share guidance, high (Q)": [[10, 6.2], [20, 6.25], [30, 6.25], [40, 6.5], [50, 6.55], [60, 6.55], [70, 6.6], [80, 6.9]],
    "AAA · Core FFO per share (FY)": [[42, 6.12], [82, 6.44]],
  };
  const get = (s: string) => store[s];
  const opts = { conceptRow };
  check(REPORTED_GUIDANCE_NAMES.length === 13 && REPORTED_GUIDANCE_PCT_NAMES.length === 10, "13 guidance-walk names (5 families × vs-initial + actual-vs-initial, 3 × raises); 10 are percents", [REPORTED_GUIDANCE_NAMES.length, REPORTED_GUIDANCE_PCT_NAMES.length]);
  check(reportedDerivedMapped("Reported FFO/share actual vs initial guidance %", (id) => id in rows) && !reportedDerivedMapped("Reported EPS actual vs initial guidance %", (id) => id in rows) && reportedDerivedMapped("Reported FFO/share guidance raises YTD", (id) => id in rows), "mapped when the bounds (or midpoint) + the FY actual's concept exist");
  check(!reportedDerivedMapped("Reported FFO/share actual vs initial guidance %", (id) => id in rows && id !== "ffo_ps"), "…not without the actual's concept");
  const scopedA = `Reported FFO/share actual vs initial guidance % @ ${T}`;
  check(isDerivedSeriesMetric(scopedA) && !!parseScopedReportedName(scopedA)?.guidance && maxStaleLag(scopedA) === 378, "the scoped name is derived, parses as a guidance name, 378-bar stale window");
  const avi = derivedPairs(scopedA, get, opts)!;
  check(avi.length === 1 && avi[0][0] === 82 && near(avi[0][1], 6.44 / 6.4 - 1), "actual vs initial: FY24 only (vs the 4Q23 print 6.40) — FY23 has no 4Q22 print on file, so its 'initial' is not a true issuance and the series skips it, like a sheet's own row", avi);
  const walkD = buildGuidanceWalk(guidancePrintsFrom((i) => new Map(store[companionSeriesName("Q")]).get(i), null, store["AAA · Core FFO per share guidance, low (Q)"], store["AAA · Core FFO per share guidance, high (Q)"]), [{ idx: 42, periodEnd: 20231231, value: 6.12 }, { idx: 82, periodEnd: 20241231, value: 6.44 }], 12);
  check(walkD.find((w) => w.fyEnd === 20231231)?.initialIsTrue === false && near(walkD.find((w) => w.fyEnd === 20231231)?.actualVsInitial, 6.12 / 6.1 - 1) && walkD.find((w) => w.fyEnd === 20241231)?.initialIsTrue === true, "…the walk itself still carries FY23 (flagged initialIsTrue = false, +0.33% vs the first print) for the table");
  const mvi = derivedPairs(`Reported FFO/share guidance vs initial % @ ${T}`, get, opts)!;
  const want = [[10, 0], [20, 6.15 / 6.1 - 1], [30, 6.15 / 6.1 - 1], [40, 0], [50, 6.45 / 6.4 - 1], [60, 6.45 / 6.4 - 1], [70, 6.5 / 6.4 - 1], [80, 0]];
  check(mvi.length === want.length && mvi.every(([i, v], k) => i === want[k][0] && near(v, want[k][1], 1e-9)), "guidance vs initial walks within each fiscal year and resets at the Q4 print", mvi);
  check(eq(derivedPairs(`Reported FFO/share guidance raises YTD @ ${T}`, get, opts), [[10, 0], [20, 1], [30, 1], [40, 0], [50, 1], [60, 1], [70, 2], [80, 0]]), "raises YTD");
  check(derivedPairs(`Reported EPS actual vs initial guidance % @ ${T}`, get, opts) === undefined, "an unmapped family yields nothing");
  const src = derivedSeriesSources(scopedA, conceptRow)!;
  check(src.includes("AAA · Core FFO per share guidance, low (Q)") && src.includes("AAA · Core FFO per share (FY)") && src.includes(companionSeriesName("Q")) && src.includes(companionSeriesName("FY")) && !src.some((s) => /midpoint/.test(s)), "sources: the mapped bounds, the FY actual and both companions", src);
  // June fiscal year from the FY companion
  const storeJ = { ...store, [companionSeriesName("FY")]: [[42, 20230630], [82, 20240630]] as [number, number][], "AAA · Core FFO per share (FY)": [[42, 6.12], [82, 6.44]] as [number, number][] };
  const aviJ = derivedPairs(scopedA, (s) => storeJ[s], opts)!;
  // June FYE: Q ends Mar-23 (→FY23 Jun-23), Jun-23 (→FY24), Sep-23/Dec-23/Mar-24 (FY24), Jun-24 (→FY25) …
  check(eq(aviJ.map(([i]) => i), [82]) && near(aviJ[0][1], 6.44 / 6.15 - 1), "June FYE read from the FY companion: FY24 initial = the Jun-23 print (mid 6.15, a true initial); FY23's Mar-23 print is not an issuance → skipped", aviJ);
}

console.log("5. vocabulary + Universal wiring");
check(guessConcept("AFFO per share guidance, low (current year)", "usd")?.id === "guidance_affo_ps_low" && guessConcept("AFFO per share guidance, high (current year)", "usd")?.id === "guidance_affo_ps_high", "ADC-style AFFO/share guidance rows map to the new concepts");
check(guessConcept("Revenue ex promote guidance, low", "usd_m")?.id === "guidance_revenue_low" && guessConcept("Adjusted EBITDA guidance, high", "usd_m")?.id === "guidance_ebitda_high" && guessConcept("Core FFO per share guidance, midpoint", "usd")?.id === "guidance_ffo_ps_mid", "revenue / EBITDA bounds and the FFO midpoint still map");
const cm = resolveConceptMap({ ADC: [{ row: "AFFO per share guidance, low (current year)", unit: "usd" }, { row: "AFFO per share guidance, high (current year)", unit: "usd" }, { row: "AFFO per share", unit: "usd" }] }, {}).ADC as any;
check(cm.guidance_affo_ps_low?.row === "AFFO per share guidance, low (current year)" && cm.affo_ps?.row === "AFFO per share", "resolveConceptMap: guidance rows do not steal the level concept", cm);
check(eq(fundSignalMetrics("fund.vs_guidance_mid", { family: "AFFO/share", k: 1 }), ["Reported AFFO/share actual vs initial guidance %"]), "Universal fund.vs_guidance_mid reads the shared actual-vs-initial series");

console.log(failures ? `${failures} FAILURE(S)` : "all guidance-walk tests passed");
process.exit(failures ? 1 : 0);
