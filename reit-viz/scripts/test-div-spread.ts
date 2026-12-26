// Golden tests for the dividend-spread math. Run: npx tsx scripts/test-div-spread.ts
import { spreadSeries } from "../client/src/lib/divSpreadMath";
let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const dy = [{ time: "2024-01-02", value: 5.0 }, { time: "2024-01-03", value: 5.1 }, { time: "2024-01-04", value: NaN }, { time: "2024-01-05", value: 5.3 }, { time: "2024-01-08", value: 5.4 }];
const rate = [{ time: "2024-01-05", value: 4.0 }, { time: "2024-01-03", value: 3.9 }, { time: "2023-12-29", value: 3.8 }, { time: "2024-01-09", value: 4.2 }];
const s = spreadSeries(dy, rate);
check(s.map((p) => p.time).join(",") === "2024-01-02,2024-01-03,2024-01-05,2024-01-08", "every finite yield date kept, NaN dropped: " + s.map((p) => p.time).join(","));
check(Math.abs(s[0].value - 1.2) < 1e-12, "01-02 uses the 12-29 rate (forward-filled, unsorted input): " + s[0].value.toFixed(2));
check(Math.abs(s[1].value - 1.2) < 1e-12, "01-03 uses the same-day rate 3.9: " + s[1].value.toFixed(2));
check(Math.abs(s[2].value - 1.3) < 1e-12, "01-05 uses the same-day rate 4.0: " + s[2].value.toFixed(2));
check(Math.abs(s[3].value - 1.4) < 1e-12, "01-08 carries 4.0 — the 01-09 rate is never looked ahead: " + s[3].value.toFixed(2));
check(spreadSeries([{ time: "2023-12-01", value: 5 }], rate).length === 0, "a yield before the first rate has no spread");
check(spreadSeries(dy, []).length === 0 && spreadSeries([], rate).length === 0, "empty inputs → empty");
console.log(failures ? `${failures} FAILURE(S)` : "all div-spread tests passed");
process.exit(failures ? 1 : 0);
