// Ranking › Est. revisions: the fiscal-year roll isn't counted as a revision (shared/revisionMomentum.ts).
// Run from reit-viz/: npx tsx scripts/test-revision-roll.ts
import { computeRevisionMomentum, fyFamilyOf } from "../shared/revisionMomentum";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` ${JSON.stringify(detail)}`}`);
};
const near = (a: number | null, b: number, tol = 0.05) => a != null && Math.abs(a - b) <= tol;

// Business days 2024-01-02 .. 2025-06-30.
const dates: string[] = [];
for (let d = new Date("2024-01-02T00:00:00Z"); d <= new Date("2025-06-30T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
  if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
}
const at = (iso: string) => dates.findIndex((d) => d >= iso);
// FY1 2.00, revised +1% on 2025-01-15; FY2 2.20, revised +1% on 2025-03-10.
// Roll on 2025-02-20: FY1 takes the old FY2 year (2.20), FY2 the next (2.42).
const ROLL = "2025-02-20";
const fy1: [number, number][] = [], fy2: [number, number][] = [];
dates.forEach((d, i) => {
  fy1.push([i, d < "2025-01-15" ? 2.0 : d < ROLL ? 2.02 : 2.2]);
  fy2.push([i, d < ROLL ? 2.2 : d < "2025-03-10" ? 2.42 : 2.4442]);
});
const asOf = "2025-03-31";

const raw2 = computeRevisionMomentum(fy2, dates, asOf);
const adj2 = computeRevisionMomentum(fy2, dates, asOf, { period: "FY2", fy1, fy2 });
check("raw FY2 90d change counts the roll step (+11%)", near(raw2.rev90d, 11.1, 0.1), raw2.rev90d);
check("roll-adjusted FY2 90d change = the genuine +1% revision", near(adj2.rev90d, 1.0), adj2.rev90d);
check("…and the 30d change too (revision on 03-10 is inside 30d)", near(adj2.rev30d, 1.0), adj2.rev30d);
check("the current estimate is unchanged", adj2.currentEstimate === 2.4442 && adj2.currentEstimate === raw2.currentEstimate);
check("the removed roll is reported", JSON.stringify(adj2.rollsRemoved) === JSON.stringify([ROLL]), adj2.rollsRemoved);
const steps = adj2.trailValues.slice(1).map((v, i) => Math.abs(v / adj2.trailValues[i] - 1));
check("the sparkline has no roll step and ends at today's estimate", Math.max(...steps) < 0.011 && adj2.trailValues[adj2.trailValues.length - 1] === 2.4442, Math.max(...steps));

const raw1 = computeRevisionMomentum(fy1, dates, asOf);
const adj1 = computeRevisionMomentum(fy1, dates, asOf, { period: "FY1", fy1, fy2 });
check("raw FY1 90d change counts the roll step (+10%)", near(raw1.rev90d, 10.0, 0.1), raw1.rev90d);
check("roll-adjusted FY1 90d change = the genuine +1% revision", near(adj1.rev90d, 1.0), adj1.rev90d);

const known = computeRevisionMomentum(fy2, dates, asOf, { period: "FY2", fy1, fy2, knownRolls: [ROLL] });
check("recorded roll dates (Bloomberg fy_roll) give the same answer", near(known.rev90d, adj2.rev90d as number, 1e-9), known.rev90d);

const before = "2025-02-10";
const b0 = computeRevisionMomentum(fy2, dates, before), b1 = computeRevisionMomentum(fy2, dates, before, { period: "FY2", fy1, fy2 });
check("a ranking date before the roll is unchanged", b0.rev90d === b1.rev90d && b0.rev30d === b1.rev30d && (b1.rollsRemoved ?? []).length === 0, [b0.rev90d, b1.rev90d]);

const late = computeRevisionMomentum(fy2, dates, "2025-06-30", { period: "FY2", fy1, fy2 });
const lateRaw = computeRevisionMomentum(fy2, dates, "2025-06-30");
check("once the roll is older than 90 days nothing changes", late.rev90d === lateRaw.rev90d || near(late.rev90d, lateRaw.rev90d as number, 1e-9), [late.rev90d, lateRaw.rev90d]);

check("fyFamilyOf maps FY1/FY2 estimates and nothing else",
  JSON.stringify(fyFamilyOf("FFO FY2")) === JSON.stringify({ fy1: "FFO FY1", fy2: "FFO FY2", period: "FY2" })
  && fyFamilyOf("EPS FY1")?.period === "FY1" && fyFamilyOf("AFFO FY2")?.fy1 === "AFFO FY1"
  && fyFamilyOf("Dividend Yield") === null && fyFamilyOf("FFO LTM") === null && fyFamilyOf("P/FFO FY2") === null);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
