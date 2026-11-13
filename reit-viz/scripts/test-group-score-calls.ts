// Golden tests for lib/groupScoreCalls (docs/perf-group-calls-plan.md, phase P0).
// Run: npx tsx scripts/test-group-score-calls.ts
import { groupScoreCalls, type GSMeta } from "../client/src/lib/groupScoreCalls";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };

const SUBS = ["Storage", "Office", "Retail", "Resi", "Hotel"];
const metas: GSMeta[] = [];
for (const [k, sub] of SUBS.entries()) for (let i = 0; i < 6; i++) metas.push({ ticker: `${sub.slice(0, 3).toUpperCase()}${i}`, subindustry: sub, industry: k < 2 ? "A" : "B", sector: "RE" });
const scope = metas.map((m) => m.ticker);
const names = (g: string) => metas.filter((m) => m.subindustry === g).map((m) => m.ticker);
let a = 5; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
const LV = { levels: ["sector", "industry", "subindustry"] };

console.log("1. planted outperformer");
{
  // Every other group centred at exactly 0 (same symmetric pattern); Storage well above.
  const pattern = [-1, -0.5, 0, 0, 0.5, 1];
  const sc = new Map<string, number>();
  for (const g of SUBS) names(g).forEach((t, i) => sc.set(t, pattern[i]));
  for (const t of names("Storage")) sc.set(t, 2 + 0.3 * nrm());
  const r = groupScoreCalls(sc, metas, scope, LV);
  const st = r.rows.find((x) => x.level === "subindustry" && x.group === "Storage")!;
  check(st.status === "call" && st.direction === "out", `Storage call (p ${st.p.toFixed(4)}, q ${st.q.toFixed(3)}, ${Math.round(st.onSide * 100)}% on side)`);
  check(!r.levels.find((l) => l.level === "sector")!.contrast, "single-group level → no contrast");
  const others = r.rows.filter((x) => x.level === "subindustry" && x.group !== "Storage" && x.status === "call");
  check(others.length === 0, `no mirror calls on the zero-centred groups (${others.map((x) => x.group).join(", ")})`);
  const of = r.rows.find((x) => x.level === "subindustry" && x.group === "Office")!;
  check(of.status === "thin" && /rests on Storage/.test(of.thinWhy ?? ""), `Office's 'underperformance' rests on Storage → thin (${of.thinWhy})`);
}

console.log("2. pure noise → no calls; constant pool → no calls");
{
  let calls = 0;
  for (let rep = 0; rep < 20; rep++) {
    const sc = new Map(scope.map((t) => [t, nrm()]));
    calls += groupScoreCalls(sc, metas, scope, { ...LV, permutations: 500, seed: rep + 1 }).rows.filter((x) => x.status === "call").length;
  }
  check(calls <= 2, `20 noise draws → ${calls} calls (≈ 0 expected at q ≤ 0.10)`);
  const flat = groupScoreCalls(new Map(scope.map((t) => [t, 1])), metas, scope, LV);
  check(flat.rows.every((x) => x.status !== "call" && x.status !== "lean"), "every name equal → nothing stands out");
}

console.log("3. one extreme name can't carry a group");
{
  const sc = new Map(scope.map((t) => [t, 0.2 * nrm()]));
  sc.set(names("Office")[0], 50); // huge outlier
  for (const t of names("Office").slice(1)) sc.set(t, -0.05);
  const r = groupScoreCalls(sc, metas, scope, LV);
  const of = r.rows.find((x) => x.level === "subindustry" && x.group === "Office")!;
  check(of.status === "thin" || of.direction !== "out", `Office is not an outperform call off one name (${of.status} ${of.direction}${of.thinWhy ? " — " + of.thinWhy : ""})`);
}

console.log("4. breadth gate");
{
  const sc = new Map<string, number>();
  for (const t of scope) sc.set(t, 0.1 * nrm());
  const two = names("Hotel").slice(0, 2);
  for (const t of two) sc.set(t, 3);
  for (const t of names("Hotel").slice(2)) sc.delete(t); // only 2 Hotel names scored
  const r = groupScoreCalls(sc, metas, scope, LV);
  const h = r.rows.find((x) => x.level === "subindustry" && x.group === "Hotel")!;
  check(h.status === "thin" && /2 scored names/.test(h.thinWhy ?? ""), `2 scored names → thin (${h.thinWhy})`);
  check(h.members === 6 && h.n === 2, "members vs scored counted separately");
}

console.log("5. deterministic");
{
  const sc = new Map(scope.map((t, i) => [t, Math.sin(i)]));
  const x = groupScoreCalls(sc, metas, scope, LV), y = groupScoreCalls(sc, metas, scope, LV);
  check(JSON.stringify(x.rows.map((r) => r.p)) === JSON.stringify(y.rows.map((r) => r.p)), "same seed → same p");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
