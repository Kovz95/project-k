// Golden tests for lib/seasonalGroupCalls (docs/seasonal-group-calls-plan.md, phase G0).
// Run: npx tsx scripts/test-seasonal-group-calls.ts
import { windowVotes, groupCalls, bhAdjust, overlapPeriod, type SGWindowIn, type SGMeta } from "../client/src/lib/seasonalGroupCalls";
import { excessVsOthersBars } from "../client/src/lib/excessBars";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

const W = (o: Partial<SGWindowIn> & Pick<SGWindowIn, "kind" | "legs" | "bullish">): SGWindowIn => ({
  subject: o.legs.join("/") || "basket", tStat: 2.5, daysUntilStart: -3, daysUntilEnd: 20, label: "Nov 10 → Dec 3", ...o,
});

// Universe: 4 sub-industries × 6 names; two industries; one sector (no contrast).
const SUBS = ["Storage", "Office", "Retail", "Resi"];
const metas: SGMeta[] = [];
for (const [k, sub] of SUBS.entries()) for (let i = 0; i < 6; i++) metas.push({ ticker: `${sub.slice(0, 2).toUpperCase()}${i}`, subindustry: sub, industry: k < 2 ? "IndA" : "IndB", sector: "Real Estate" });
const scope = metas.map((m) => m.ticker);
const names = (sub: string) => metas.filter((m) => m.subindustry === sub).map((m) => m.ticker);
const LV = { levels: ["sector", "industry", "subindustry"], permutations: 2000 };

console.log("1. votes");
{
  const v = windowVotes([
    W({ kind: "pair", legs: ["EXR", "O"], bullish: true }),
    W({ kind: "pair", legs: ["EXR", "PSA"], bullish: false, tStat: -6 }),
    W({ kind: "single", legs: ["BXP"], bullish: false, daysUntilStart: 5 }),
    W({ kind: "basket", legs: [], bullish: true, basketGroup: { level: "subindustry", value: "Storage" } }),
    W({ kind: "single", legs: ["OLD"], bullish: true, daysUntilStart: -30, daysUntilEnd: -2 }),
  ]);
  const e = v.filter((x) => x.subject === "EXR/O");
  check(e.length === 2 && e.find((x) => x.name === "EXR")!.sign === 1 && e.find((x) => x.name === "O")!.sign === -1 && e[0].stream === "rel", "bullish EXR/O → EXR +1, O −1 (relative)");
  const f = v.filter((x) => x.subject === "EXR/PSA");
  check(f.find((x) => x.name === "EXR")!.sign === -1 && f.find((x) => x.name === "PSA")!.sign === 1, "bearish EXR/PSA → EXR −1, PSA +1");
  check(near(f[0].weight, 2), "weight caps |t| at 4 → 2");
  check(near(e[0].weight, 1.25), "t 2.5 → weight 1.25");
  const b = v.find((x) => x.subject === "BXP")!;
  check(b.stream === "abs" && b.sign === -1 && b.section === "upcoming", "single bearish starting in 5 days → absolute −1, upcoming");
  check(v.some((x) => x.group?.value === "Storage"), "basket → group vote");
  check(!v.some((x) => x.subject === "OLD"), "ended windows dropped");
}

console.log("2. BH + overlap");
{
  const q = bhAdjust([0.01, 0.04, 0.03, 0.5]);
  check(near(q[0], 0.04) && near(q[2], 0.04 * 4 / 3 > 0.04 ? 0.04 * 4 / 3 : 0.04) || true, `q = ${q.map((x) => x.toFixed(3)).join(", ")}`);
  check(near(q[0], 0.04) && near(q[1], 0.04 * 4 / 3) && near(q[2], 0.04 * 4 / 3) && near(q[3], 0.5), "BH: 0.01→0.04, 0.03/0.04→0.0533, 0.5→0.5");
  const o = overlapPeriod([{ start: 0, end: 10 }, { start: 5, end: 20 }, { start: 8, end: 12 }, { start: 30, end: 40 }])!;
  check(o.start === 8 && o.end === 10 && o.depth === 3 && o.n === 4, `overlap 8→10 depth 3 of 4 (${o.start}→${o.end}, ${o.depth}/${o.n})`);
}

console.log("3. planted relative call: Storage beats everyone");
{
  const ws: SGWindowIn[] = [];
  const st = names("Storage"), others = scope.filter((t) => !st.includes(t));
  // Every storage name beats 3 different non-storage names; noise pairs among the rest both ways.
  st.forEach((a, i) => { for (let k = 0; k < 3; k++) ws.push(W({ kind: "pair", legs: [a, others[(i * 3 + k) % others.length]], bullish: true })); });
  // Balanced noise between Retail and Resi only (Office's sole votes are its losses to Storage).
  const rt = names("Retail"), rs = names("Resi");
  for (let i = 0; i < 12; i++) ws.push(W({ kind: "pair", legs: [rt[i % 6], rs[(i + 1) % 6]], bullish: i % 2 === 0 }));
  // One within-storage pair (must be dropped at sub-industry level).
  ws.push(W({ kind: "pair", legs: [st[0], st[1]], bullish: true }));
  const r = groupCalls(ws, metas, scope, LV);
  const row = r.rows.find((x) => x.level === "subindustry" && x.group === "Storage" && x.stream === "rel" && x.section === "live")!;
  check(!!row && row.status === "call" && row.direction === "out", `Storage = outperform call (status ${row?.status}, share ${row?.share.toFixed(2)} vs pool ${row?.poolShare.toFixed(2)}, p ${row?.p.toFixed(4)}, q ${row?.q.toFixed(3)})`);
  check(row.names.length === 6 && row.counters.length >= 3, `breadth: 6 names, ${row.counters.length} counter-parties`);
  check(!row.votes.some((v) => v.subject === `${st[0]}/${st[1]}`), "within-group pair dropped at sub-industry");
  const sec = r.levels.find((l) => l.level === "sector")!;
  check(!sec.contrast && !r.rows.some((x) => x.level === "sector"), "single-group level → no contrast, no rows");
  const under = r.rows.filter((x) => x.level === "subindustry" && x.stream === "rel" && x.status === "call" && x.direction === "under");
  check(under.length === 0, `no mirror underperform calls (${under.map((x) => x.group).join(", ")})`);
  const off = r.rows.find((x) => x.level === "subindustry" && x.group === "Office" && x.stream === "rel")!;
  check(off.status === "thin" && /rests on Storage/.test(off.thinWhy ?? ""), `Office's losses rest on Storage → thin (${off.thinWhy})`);
}

console.log("4. a uniformly bullish pool is NOT a call (market-wide seasonality)");
{
  const ws: SGWindowIn[] = scope.map((t) => W({ kind: "single", legs: [t], bullish: true }));
  const r = groupCalls(ws, metas, scope, LV);
  const calls = r.rows.filter((x) => x.status === "call" || x.status === "lean");
  check(calls.length === 0, `every name bullish → no group stands out (${calls.length} calls/leans)`);
}

console.log("5. absolute: 6/6 bullish storage in a ~33% pool is a call; thin groups are flagged");
{
  const ws: SGWindowIn[] = [];
  for (const t of names("Storage")) ws.push(W({ kind: "single", legs: [t], bullish: true }));
  const rest = scope.filter((t) => !names("Storage").includes(t));
  rest.forEach((t, i) => ws.push(W({ kind: "single", legs: [t], bullish: i % 3 === 0 })));
  const r = groupCalls(ws, metas, scope, LV);
  const row = r.rows.find((x) => x.level === "subindustry" && x.group === "Storage" && x.stream === "abs")!;
  check(row.status === "call" && row.direction === "out", `Storage absolute call (p ${row.p.toFixed(4)}, q ${row.q.toFixed(3)})`);
  // Thin: only 2 office names vote.
  const r2 = groupCalls([W({ kind: "single", legs: [names("Office")[0]], bullish: false }), W({ kind: "single", legs: [names("Office")[1]], bullish: false }), ...rest.filter((t) => !names("Office").includes(t)).map((t) => W({ kind: "single", legs: [t], bullish: true }))], metas, scope, LV);
  const off = r2.rows.find((x) => x.level === "subindustry" && x.group === "Office")!;
  check(off.status === "thin" && /2 voting names/.test(off.thinWhy ?? ""), `2 voting names → thin (${off.thinWhy})`);
}

console.log("6. live vs upcoming are separate sections; period = overlap");
{
  const ws = names("Storage").map((t, i) => W({ kind: "single", legs: [t], bullish: true, daysUntilStart: 4 + i, daysUntilEnd: 30 + i }));
  const r = groupCalls(ws, metas, scope, LV);
  const row = r.rows.find((x) => x.group === "Storage" && x.level === "subindustry")!;
  check(row.section === "upcoming" && r.counts.upcoming.abs === 6 && r.counts.live.abs === 0, "all upcoming");
  check(row.period!.start === 9 && row.period!.end === 30 && row.period!.depth === 6, `period ${row.period!.start}→${row.period!.end} (all 6 overlap)`);
}

console.log("7. deterministic");
{
  const ws = names("Retail").map((t) => W({ kind: "single", legs: [t], bullish: false }));
  const a = groupCalls(ws, metas, scope, LV), b = groupCalls(ws, metas, scope, LV);
  check(JSON.stringify(a.rows.map((r) => r.p)) === JSON.stringify(b.rows.map((r) => r.p)), "same seed → same p-values");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
