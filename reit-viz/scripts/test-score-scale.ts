// #19 of docs/plain-english-headers-plan.md §4b: the optimizers' blended row Score sits on the
// composite's 0–100 scale (0.6 × composite + 0.4 × 100 × mean hit rate), colours read 0–100,
// and rankings that only compare hit rates (Combo) keep their order.
// Run: npx tsx scripts/test-score-scale.ts
import { pickBestByRankMode, meanHitRate, scoreBackgroundColor, scoreTextColor } from "../client/src/lib/forwardReturns";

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

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
