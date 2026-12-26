// syncChartsByTime's date mapping (lib/chartView mapLogical): a follower whose bars start later,
// end earlier, or skip dates lands on the same DATE window, bar-for-bar past its own data.
// Run: npx tsx scripts/test-chart-sync.ts
import { mapLogical, barTimesFromKeys } from "../client/src/lib/chartView";
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const days = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `2024-01-${String(from + i).padStart(2, "0")}`);
const src = barTimesFromKeys(days(30));            // Jan 1..30
const late = barTimesFromKeys(days(20, 11));       // Jan 11..30 (starts 10 bars later)
const early = barTimesFromKeys(days(20));          // Jan 1..20 (ends 10 bars earlier)
const gappy = barTimesFromKeys(days(30).filter((_, i) => i % 5 !== 2)); // drops Jan 3, 8, 13 …
check("same bars: identity", mapLogical(src, src, 12.4) === 12.4);
check("later start: Jan 15 → its bar 4", mapLogical(src, late, 14) === 4);
check("later start: before its data is blank space (negative)", mapLogical(src, late, 5) === -5 && mapLogical(src, late, -2.5) === -12.5);
check("earlier end: past its data extrapolates bar-for-bar", mapLogical(src, early, 25) === 25 && mapLogical(src, early, 29 + 3) === 32);
check("right blank space beyond the source's data", mapLogical(src, late, 29 + 5) === 19 + 5);
check("fractional edges keep their fraction", Math.abs(mapLogical(src, late, 14.75) - 4.75) < 1e-12);
const j10 = gappy.index.get("2024-01-10")!;
check("follower skipping dates: same date maps exactly", mapLogical(src, gappy, 9) === j10);
check("a date inside a gap of the follower lands between the bars either side", mapLogical(src, gappy, 2) === 1.5 && mapLogical(src, gappy, 7) === gappy.index.get("2024-01-07")! + 0.5);
check("round trip on shared dates", mapLogical(late, src, mapLogical(src, late, 20)) === 20);
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
