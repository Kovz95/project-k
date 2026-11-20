// Growth-adjusted valuation metrics (docs/frequency-coverage-plan.md Part B V1).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-growth-adjusted.ts
import { GROWTH_ADJ_METRICS, growthAdjPairs, detectRollIndices, PEG_MIN_GROWTH } from "../shared/growthAdjusted";
import { derivedPairs, derivedSeriesSources, isDerivedSeriesMetric, DERIVED_SERIES_NAMES } from "../shared/derivedMetrics";
import { percentStorageByName } from "../shared/metricChange";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};
const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

// Synthetic name on 1,260 daily indices (5 years), fiscal-year roll every 252 indices at 40, 292,
// 544, 796, 1048. Each fiscal year's FFO grows 5%: FY1 = 4 × 1.05^y, FY2 = FY1 × 1.05 (so at the
// roll FY1 takes the old FY2 value exactly). FY0-based growth 5%. Price flat at 60.
const N = 1260, ROLLS = [40, 292, 544, 796, 1048];
const fyOf = (i: number) => ROLLS.filter((r) => r <= i).length; // fiscal years rolled so far
const fy1 = (i: number) => 4 * 1.05 ** fyOf(i), fy2 = (i: number) => fy1(i) * 1.05;
const series = (f: (i: number) => number): [number, number][] => Array.from({ length: N }, (_, i) => [i, f(i)]);
const store: Record<string, [number, number][]> = {
  close: series(() => 60), "FFO FY1": series(fy1), "FFO FY2": series(fy2), "FY1 FFO Growth": series(() => 0.05),
};
const get = (k: string) => store[k];

const fill = (k: string) => Float64Array.from(store[k].map(([, v]) => v));
check("rolls detected on the FY1 ← old FY2 days", JSON.stringify(detectRollIndices(fill("FFO FY1"), fill("FFO FY2"))) === JSON.stringify(ROLLS), detectRollIndices(fill("FFO FY1"), fill("FFO FY2")));

const peg = growthAdjPairs(GROWTH_ADJ_METRICS["PEG (P/FFO, NTM)"], get)!;
const yg = growthAdjPairs(GROWTH_ADJ_METRICS["FFO yield + growth (NTM)"], get)!;
// Halfway between rolls (index 418 = 292 + 126): NTM = ½·FY1 + ½·FY2, growth 5% throughout.
const at = (p: [number, number][], i: number) => p.find(([j]) => j === i)![1];
const mid = 418, est = 0.5 * fy1(mid) + 0.5 * fy2(mid);
check("PEG mid-year = (price ÷ NTM FFO) ÷ (growth × 100)", close(at(peg, mid), 60 / est / 5), { got: at(peg, mid), want: 60 / est / 5 });
check("yield + growth mid-year = NTM FFO ÷ price + growth", close(at(yg, mid), est / 60 + 0.05), { got: at(yg, mid), want: est / 60 + 0.05 });
// Constant maturity: NTM FFO grows smoothly through a roll (no step), unlike FY1.
const ntmAt = (i: number) => 60 / at(peg, i) / 5;
check("NTM estimate is continuous across a roll (FY1 steps 5%)", Math.abs(ntmAt(292) / ntmAt(291) - 1) < 0.001 && Math.abs(fy1(292) / fy1(291) - 1 - 0.05) < 1e-9, { step: ntmAt(292) / ntmAt(291) - 1 });

// Under 1% growth the PEG form has no reading; yield + growth still does (negative growth too).
const slow: Record<string, [number, number][]> = { ...store, "FFO FY2": series((i) => fy1(i) * 1.005), "FY1 FFO Growth": series(() => 0.005) };
const pegSlow = growthAdjPairs(GROWTH_ADJ_METRICS["PEG (P/FFO, NTM)"], (k) => slow[k]);
check(`PEG blank below ${PEG_MIN_GROWTH * 100}% growth`, pegSlow === undefined);
// A shrinking name: each fiscal year 10% lower (FY1 = old FY2 at every roll).
const fy1s = (i: number) => 4 * 0.9 ** fyOf(i);
const shrink: Record<string, [number, number][]> = { ...store, "FFO FY1": series(fy1s), "FFO FY2": series((i) => fy1s(i) * 0.9), "FY1 FFO Growth": series(() => -0.1) };
const ygShrink = growthAdjPairs(GROWTH_ADJ_METRICS["FFO yield + growth (NTM)"], (k) => shrink[k]);
check("yield + growth reads through negative growth", !!ygShrink && ygShrink.some(([, v]) => v < 0.05), ygShrink?.slice(-1));

// A stored FY0-based growth on another basis (EQIX-style 62%) is ignored for FY2/FY1 growth.
const bad: Record<string, [number, number][]> = { ...store, "FY1 FFO Growth": series(() => 0.62) };
const pegBad = growthAdjPairs(GROWTH_ADJ_METRICS["PEG (P/FFO, NTM)"], (k) => bad[k])!;
check("implausible FY0-based growth falls back to FY2/FY1 growth", close(at(pegBad, mid), at(peg, mid)), { got: at(pegBad, mid), want: at(peg, mid) });

// Wired into the derived-metric layer (server encodedMetric + client lazy getters use these).
check("derived layer: listed, sourced and computed", DERIVED_SERIES_NAMES.includes("PEG (P/FFO, NTM)") && isDerivedSeriesMetric("FFO yield + growth (NTM)")
  && JSON.stringify(derivedSeriesSources("PEG (P/AFFO, NTM)")) === JSON.stringify(["close", "AFFO FY1", "AFFO FY2", "FY1 AFFO Growth"])
  && close(derivedPairs("PEG (P/FFO, NTM)", get)!.find(([j]) => j === mid)![1], at(peg, mid)));
check("units: PEG is a plain ratio, yield + growth is a decimal percent",
  percentStorageByName("PEG (P/FFO, NTM)") === null && percentStorageByName("FFO yield + growth (NTM)") === "decimal",
  [percentStorageByName("PEG (P/FFO, NTM)"), percentStorageByName("FFO yield + growth (NTM)")]);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
