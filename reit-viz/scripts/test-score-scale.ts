// #19 of docs/plain-english-headers-plan.md §4b: the optimizers' blended row Score sits on the
// composite's 0–100 scale (0.6 × composite + 0.4 × 100 × mean hit rate), colours read 0–100,
// and rankings that only compare hit rates (Combo) keep their order.
// Run: npx tsx scripts/test-score-scale.ts
import { pickBestByRankMode, meanHitRate, scoreBackgroundColor, scoreTextColor, rankValueByMode, getScoreWeights } from "../client/src/lib/forwardReturns";
import { compareSummaries } from "../client/src/lib/comboSweep";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const sum = (hits: number[]) => ({ hitRate: Object.fromEntries(["1W", "2W", "1M", "2M", "3M", "6M"].map((h, i) => [h, hits[i]])) });

const s60 = sum([0.6, 0.6, 0.6, 0.6, 0.6, 0.6]);
check("mean hit rate is the plain average", Math.abs(meanHitRate(sum([0.5, 0.7, 0.6, 0.6, 0.4, 0.8]))! - 0.6) < 1e-12);
check("70 composite + 60% hit = 66", Math.abs(pickBestByRankMode(s60, 70) - 66) < 1e-9, String(pickBestByRankMode(s60, 70)));
check("bounds: 0/0% = 0 and 100/100% = 100", pickBestByRankMode(sum([0, 0, 0, 0, 0, 0]), 0) === 0 && Math.abs(pickBestByRankMode(sum([1, 1, 1, 1, 1, 1]), 100) - 100) < 1e-9);
check("no hit rates → the composite itself", pickBestByRankMode({}, 55) === 55 && pickBestByRankMode(null, 55) === 55);
// Hit rate now matters: same composite, higher hit rate wins by a visible margin.
const lo = pickBestByRankMode(sum([0.4, 0.4, 0.4, 0.4, 0.4, 0.4]), 60), hi = pickBestByRankMode(sum([0.8, 0.8, 0.8, 0.8, 0.8, 0.8]), 60);
check("40 points of hit rate move the score 16 points", Math.abs(hi - lo - 16) < 1e-9, `${lo} → ${hi}`);
// A better hit rate can outrank a slightly higher composite (it couldn't before: ≤ 0.4 points).
check("62 composite / 80% hit beats 66 composite / 40% hit", pickBestByRankMode(sum([0.8, 0.8, 0.8, 0.8, 0.8, 0.8]), 62) > pickBestByRankMode(sum([0.4, 0.4, 0.4, 0.4, 0.4, 0.4]), 66));
// Combo ranks with composite 0: ordering by mean hit rate is unchanged.
const a = sum([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]), b = sum([0.7, 0.7, 0.7, 0.7, 0.7, 0.7]);
check("composite-0 ranking (Combo) still orders by hit rate", pickBestByRankMode(b, 0) > pickBestByRankMode(a, 0));
// Colours read 0–100: background and text agree on a 66 / 45 / 20 score.
check("background colours read 0–100", scoreBackgroundColor(66) === "rgba(234,179,8,0.15)" && scoreBackgroundColor(75) === "rgba(34,197,94,0.15)" && scoreBackgroundColor(30) === "rgba(239,68,68,0.15)");
check("text colours already read 0–100", scoreTextColor(75) === "#7ddf7d" && scoreTextColor(20) === "#ff8a8a");

// ── Rank by (rankValueByMode / getScoreWeights) actually changes the pick ──
const H = ["1W", "2W", "1M", "2M", "3M", "6M"];
const rec = (v: number[]) => Object.fromEntries(H.map((h, i) => [h, v[i]]));
// A: strong composite, modest hit rate, small returns, low PF. B: weaker composite, high hit rate, bigger returns, high PF.
const A = { hitRate: rec([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]), avgReturn: rec([0.005, 0.005, 0.01, 0.01, 0.01, 0.01]), profitFactor: rec([1.1, 1.1, 1.2, 1.2, 1.2, 1.2]) };
const B = { hitRate: rec([0.7, 0.7, 0.7, 0.7, 0.7, 0.7]), avgReturn: rec([0.01, 0.02, 0.03, 0.04, 0.05, 0.06]), profitFactor: rec([2, 2, 2, Infinity, 3, 3]) };
const pick = (mode: string, dir: "buy" | "sell" = "buy") => {
  const w = getScoreWeights(mode);
  return rankValueByMode(A, 90, dir, w) > rankValueByMode(B, 40, dir, w) ? "A" : "B";
};
check("getScoreWeights keeps the choice", getScoreWeights("hitRate").rankBy === "hitRate" && getScoreWeights("bogus").rankBy === "composite" && getScoreWeights().rankBy === "composite");
check("Composite picks the higher blended Score (A: 74 vs B: 52)", pick("composite") === "A");
check("Hit Rate picks the higher mean hit rate (B)", pick("hitRate") === "B");
check("Avg Return picks the bigger mean return (B)", pick("avgReturn") === "B");
check("Profit Factor picks the higher mean PF, ∞ capped at 10 (B)", pick("profitFactor") === "B");
check("Avg Return is direction-adjusted: on a short, the smaller rise wins (A)", pick("avgReturn", "sell") === "A");
check("Composite rank equals the shown Score", rankValueByMode(A, 90, "buy", getScoreWeights("composite")) === pickBestByRankMode(A, 90, "buy", getScoreWeights("composite")));
check("the shown Score ignores Rank by", pickBestByRankMode(A, 90, "buy", getScoreWeights("profitFactor")) === pickBestByRankMode(A, 90, "buy", getScoreWeights("composite")));
check("a missing metric ranks last", rankValueByMode({ hitRate: rec([0.9, 0.9, 0.9, 0.9, 0.9, 0.9]) }, 99, "buy", getScoreWeights("profitFactor")) < rankValueByMode(A, 0, "buy", getScoreWeights("profitFactor")));
// Combo ranks through compareSummaries with composite 0.
const sorted = [A, B].sort((x, y) => compareSummaries(x, 0, y, 0, "buy", getScoreWeights("avgReturn")));
check("Combo's comparator honours Rank by", sorted[0] === B);

// ── Minimum signals: under Hit Rate / Avg Return / Profit Factor, < 10 signals ranks below ≥ 10 ──
const thinA = { ...B, count: 3 }, fullA = { ...A, count: 12 };
check("min signals is 10 by default", getScoreWeights("hitRate").minSignals === 10);
for (const m of ["hitRate", "avgReturn", "profitFactor"]) {
  const w = getScoreWeights(m);
  check(`${m}: 12-signal config beats a better 3-signal one`, rankValueByMode(fullA, 90, "buy", w) > rankValueByMode(thinA, 40, "buy", w));
}
check("thin configs still order among themselves", rankValueByMode({ ...B, count: 4 }, 40, "buy", getScoreWeights("hitRate")) > rankValueByMode({ ...A, count: 4 }, 90, "buy", getScoreWeights("hitRate")));
check("Composite ignores the sample rule", rankValueByMode(thinA, 40, "buy", getScoreWeights("composite")) === pickBestByRankMode(thinA, 40, "buy"));
check("minSignals 0 (Combo) switches the rule off", rankValueByMode(thinA, 40, "buy", { ...getScoreWeights("hitRate"), minSignals: 0 }) > rankValueByMode(fullA, 90, "buy", { ...getScoreWeights("hitRate"), minSignals: 0 }));

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
