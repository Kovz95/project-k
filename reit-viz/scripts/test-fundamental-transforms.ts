// Golden tests for the fundamentals transform grammar's SECOND-ORDER token
// (docs/fundamental-drivers-plan.md Phase 0): "… YoY % ΔQoQ" = the YoY growth
// rate's change vs the prior quarter, in points. Pure shared-module tests —
// the same code the server (routes.ts encodedMetric) and the client
// (dataService lazyRaw) run through shared/derivedMetrics.derivedPairs.
// Run: npx tsx scripts/test-fundamental-transforms.ts
import {
  parseTransformName, transformName, secondOrderName, transformVariants, computeTransform, computeTTM, computeSecondOrder,
  SECOND_ORDER_OF, SECOND_ORDER_MONTHS, companionSeriesName,
} from "../shared/fundamentalTransforms";
import { derivedPairs, isPrintSeriesMetric, maxStaleLag } from "../shared/derivedMetrics";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const near = (a: number | undefined, b: number, tol = 1e-9) => a !== undefined && Math.abs(a - b) <= tol;

console.log("1. grammar");
{
  const t = parseTransformName("Revenue (Q) YoY % ΔQoQ");
  check(!!t && t.base === "Revenue (Q)" && t.cadence === "Q" && t.comparator === "YoY" && t.output === "%" && t.second === "ΔQoQ" && !t.ttm, "quarterly YoY % ΔQoQ parses", t);
  const tt = parseTransformName("FFO per share (Q) TTM YoY % ΔQoQ");
  check(!!tt && tt.ttm && tt.comparator === "YoY" && tt.second === "ΔQoQ", "TTM YoY % ΔQoQ parses (acceleration of the trailing-twelve-month growth)", tt);
  const fy = parseTransformName("FFO per share (FY) YoY Δpts ΔYoY");
  check(!!fy && fy.cadence === "FY" && fy.second === "ΔYoY" && fy.output === "Δpts", "annual YoY Δpts ΔYoY parses", fy);
  check(parseTransformName("Revenue (Q) YoY % ΔYoY") === null, "ΔYoY is rejected on a quarterly series (the step is the cadence's own)");
  check(parseTransformName("Revenue (FY) YoY % ΔQoQ") === null, "ΔQoQ is rejected on an annual series");
  check(parseTransformName("Revenue (Q) TTM ΔQoQ") === null, "the plain TTM sum takes no acceleration (no growth rate to accelerate)");
  check(parseTransformName("Revenue (Q) ΔQoQ") === null, "a bare base takes no acceleration");
  check(parseTransformName("Revenue (Q) YoY %")?.second === null, "first-order names carry second = null");
  check(transformName("Revenue (Q)", "YoY", "%", false, "ΔQoQ") === "Revenue (Q) YoY % ΔQoQ" && transformName("Revenue (Q)", "YoY", "%") === "Revenue (Q) YoY %", "transformName round-trips with and without the token");
  check(secondOrderName("Occupancy (Q) YoY Δpts") === "Occupancy (Q) YoY Δpts ΔQoQ" && secondOrderName("X (FY) YoY %") === "X (FY) YoY % ΔYoY", "secondOrderName picks the cadence's token");
  check(secondOrderName("Revenue (Q) YoY % ΔQoQ") === null && secondOrderName("Revenue (Q) TTM") === null && secondOrderName("Revenue (Q)") === null, "…and refuses second-order, plain-TTM and base names");
  const v = transformVariants("Revenue (Q)");
  const second = v.filter((n) => parseTransformName(n)?.second);
  check(v.length === 11 + 7 && second.length === 7, "quarterly variants: 9 first-order + 2 TTM + 7 accelerations (QoQ ×3, YoY ×3, TTM YoY)", v);
  check(!second.some((n) => /2Y/.test(n)), "…no acceleration of the 2-year cumulative");
  check(second.every((n) => parseTransformName(n) !== null), "…every variant parses");
  const fyv = transformVariants("Revenue (FY)");
  check(fyv.length === 6 + 3 && fyv.filter((n) => /ΔYoY$/.test(n)).length === 3, "annual variants: 6 first-order + 3 ΔYoY accelerations", fyv);
  check(eq(SECOND_ORDER_OF, { Q: "ΔQoQ", FY: "ΔYoY" }) && eq(SECOND_ORDER_MONTHS, { "ΔQoQ": 3, "ΔYoY": 12 }), "token ↔ months tables");
}

console.log("2. compute");
{
  // quarterly prints, one per bar index 0..8, period ends 2023-03 … 2025-03; growth ramps 5 → 6 → 8 → 7 → 7 %
  const ends = [20230331, 20230630, 20230930, 20231231, 20240331, 20240630, 20240930, 20241231, 20250331];
  const period: [number, number][] = ends.map((e, i) => [i, e]);
  const base: [number, number][] = [100, 100, 100, 100, 105, 106, 108, 107, 107 * 1.07 / 1.05 * 1.05 / 1.07].map((v, i) => [i, v]);
  // make the YoY series explicit: 105/100, 106/100, 108/100, 107/100 → 5, 6, 8, 7; the 9th base makes YoY(8) = 107*…/105
  base[8] = [8, 105 * 1.07];
  const yoy = computeTransform(base, period, "YoY", "%", false);
  check(eq(yoy.map(([i]) => i), [4, 5, 6, 7, 8]) && near(yoy[0][1], 5) && near(yoy[1][1], 6) && near(yoy[2][1], 8) && near(yoy[3][1], 7) && near(yoy[4][1], 7), "first-order YoY % = 5, 6, 8, 7, 7", yoy);
  const acc = computeSecondOrder(yoy, period, 3);
  check(eq(acc.map(([i]) => i), [5, 6, 7, 8]) && near(acc[0][1], 1) && near(acc[1][1], 2) && near(acc[2][1], -1) && near(acc[3][1], 0), "ΔQoQ = +1, +2, −1, 0 pts (the first YoY print has no prior rate)", acc);
  // a missing quarter: drop the 2024-06 print → the 2024-09 acceleration has no prior and is skipped, 2024-12 too (its prior is 2024-09 which exists) — only the gap itself
  const gapBase = base.filter(([i]) => i !== 5), gapPeriod = period.filter(([i]) => i !== 5);
  const gapYoy = computeTransform(gapBase, gapPeriod, "YoY", "%", false);
  const gapAcc = computeSecondOrder(gapYoy, gapPeriod, 3);
  check(eq(gapAcc.map(([i]) => i), [7, 8]), "a missing quarter yields no acceleration at the next print (never faked across a gap)", gapAcc);
  // percent-unit base (fractions): YoY Δpts then ΔQoQ in pts
  const occ: [number, number][] = [0.90, 0.90, 0.90, 0.90, 0.91, 0.93, 0.92, 0.92, 0.915].map((v, i) => [i, v]);
  const dpts = computeTransform(occ, period, "YoY", "Δpts", true);
  const dacc = computeSecondOrder(dpts, period, 3);
  check(near(dpts[0][1], 1) && near(dpts[1][1], 3) && near(dacc[0][1], 2) && near(dacc[1][1], -1) && near(dacc[2][1], 0), "percent-unit base: YoY Δpts 1, 3, 2, 2 → ΔQoQ +2, −1, 0 pts", { dpts, dacc });
  // TTM YoY ΔQoQ through derivedPairs (the production path), with bps output scaling preserved
  const get = (name: string) => (name === "Revenue (Q)" ? base : name === companionSeriesName("Q") ? period : undefined);
  const viaDerived = derivedPairs("Revenue (Q) YoY % ΔQoQ", get, { isPercentUnit: () => false });
  check(!!viaDerived && eq(viaDerived, acc), "derivedPairs resolves the second-order name to the same values", viaDerived);
  const ttmAcc = derivedPairs("Revenue (Q) TTM YoY % ΔQoQ", get, { isPercentUnit: () => false });
  const ttm = computeTTM(base, period);
  const ttmYoy = computeTransform(ttm, period, "YoY", "%", false);
  check(!!ttmAcc && eq(ttmAcc, computeSecondOrder(ttmYoy, period, 3)) && ttmAcc.length === ttmYoy.length - 1, "TTM YoY % ΔQoQ = the acceleration of the TTM growth rate", ttmAcc);
  const bps = derivedPairs("Occupancy (Q) YoY Δbps ΔQoQ", (n) => (n === "Occupancy (Q)" ? occ : n === companionSeriesName("Q") ? period : undefined), { isPercentUnit: () => true });
  check(!!bps && near(bps[0][1], 200, 1e-6) && near(bps[1][1], -100, 1e-6), "Δbps acceleration is in bps (+200, −100)", bps);
  check(derivedPairs("Revenue (Q) YoY % ΔQoQ", () => undefined, { isPercentUnit: () => false }) === undefined, "no base / companion → undefined (unmapped concepts stay unmapped)");
  // annual
  const fyEnds = [20211231, 20221231, 20231231, 20241231];
  const fyPeriod: [number, number][] = fyEnds.map((e, i) => [i, e]);
  const fyBase: [number, number][] = [100, 110, 115.5, 127.05].map((v, i) => [i, v]); // 10 %, 5 %, 10 %
  const fyAcc = derivedPairs("FFO per share (FY) YoY % ΔYoY", (n) => (n === "FFO per share (FY)" ? fyBase : n === companionSeriesName("FY") ? fyPeriod : undefined), { isPercentUnit: () => false });
  check(!!fyAcc && eq(fyAcc.map(([i]) => i), [2, 3]) && near(fyAcc[0][1], -5, 1e-9) && near(fyAcc[1][1], 5, 1e-9), "annual ΔYoY: 10 → 5 → 10 % gives −5, +5 pts", fyAcc);
}

console.log("3. freshness");
{
  check(isPrintSeriesMetric("Reported · FFO per share (Q) TTM YoY % ΔQoQ") && maxStaleLag("DLR · Core FFO per share (Q) YoY % ΔQoQ") === 378, "second-order names are print series (carried forward over the 378-bar window like every transform)");
}

console.log(failures ? `${failures} FAILURE(S)` : "all fundamental-transform tests passed");
process.exit(failures ? 1 : 0);
