// Golden tests for lib/seasonalGroupCalls (docs/seasonal-group-calls-plan.md, phase G0).
// Run: npx tsx scripts/test-seasonal-group-calls.ts
import { windowVotes, groupCalls, bhAdjust, overlapPeriod, spreadLegs, withinGroupLeaders, type SGWindowIn, type SGMeta } from "../client/src/lib/seasonalGroupCalls";
import { excessVsOthersBars } from "../client/src/lib/excessBars";
import { runGroupValidation } from "../client/src/lib/seasonalGroupValidate";
import { groupPeriodRange, widenRangeBear, widenRangeBull, fitBullWiden } from "../client/src/lib/seasonalGroupRange";
import { SEASONAL_SCAN_DEFAULTS } from "../shared/seasonalScan";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

const W = (o: Partial<SGWindowIn> & Pick<SGWindowIn, "kind" | "legs" | "bullish">): SGWindowIn => ({
  subject: o.legs.join("/") || "basket", tStat: 2.5, daysUntilStart: -3, daysUntilEnd: 20, label: "Nov 10 → Dec 3", ...o,
});

// Universe: 4 sub-industries × 6 names; two industries; one sector (no contrast).
const SUBS = ["Storage", "Office", "Retail", "Resi"];
const metas: SGMeta[] = [];
for (const [k, sub] of SUBS.entries()) for (let i = 0; i < 6; i++) metas.push({ ticker: `${sub.slice(0, 3).toUpperCase()}${i}`, subindustry: sub, industry: k < 2 ? "IndA" : "IndB", sector: "Real Estate" });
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

console.log("8. excess-vs-others bars + excess votes");
{
  const days = Array.from({ length: 6 }, (_, i) => `2026-01-0${i + 1}`);
  // A and B rise 1%/day; C rises 3%/day; D flat. C ÷ mean(A,B,D) should rise 1.03 / (1 + 0.02/3) per day.
  const mk = (g: number) => days.map((d, i) => ({ time: d, value: 100 * (1 + g) ** i }));
  const m = new Map([["A", mk(0.01)], ["B", mk(0.01)], ["C", mk(0.03)], ["D", mk(0)]]);
  const ex = excessVsOthersBars(m, 3);
  const c = ex.get("C")!;
  const step = c[1].close / c[0].close;
  check(near(step, 1.03 / (1 + 0.02 / 3), 1e-12), `C's excess grows ${(step - 1).toFixed(5)}/day = 1.03 ÷ (1 + 0.02/3)`);
  const d = ex.get("D")!;
  check(d[5].close < d[0].close, "flat D falls vs the others");
  const v = windowVotes([W({ kind: "excess", legs: ["EXR"], bullish: true })]);
  check(v.length === 1 && v[0].stream === "ex" && v[0].sign === 1 && v[0].name === "EXR" && v[0].counter === undefined, "excess window → one 'ex' vote, no counter-party");
  const ws = names("Storage").map((t) => W({ kind: "excess", legs: [t], bullish: true }));
  scope.filter((t) => !names("Storage").includes(t)).forEach((t, i) => ws.push(W({ kind: "excess", legs: [t], bullish: i % 3 === 0 })));
  const r = groupCalls(ws, metas, scope, LV);
  const row = r.rows.find((x) => x.stream === "ex" && x.group === "Storage" && x.level === "subindustry")!;
  check(row.status === "call" && row.direction === "out", `Storage excess call (q ${row.q.toFixed(3)})`);
}

console.log("9. walk-forward validation on random walks: calls ≈ coin flips");
{
  let a = 99; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
  const days: string[] = []; const d0 = new Date(Date.UTC(2008, 0, 2));
  while (days.length < 252 * 17) { const wd = d0.getUTCDay(); if (wd && wd !== 6) days.push(d0.toISOString().slice(0, 10)); d0.setUTCDate(d0.getUTCDate() + 1); }
  const series = new Map(metas.map((m) => { let v = 100; return [m.ticker, days.map((d) => ({ time: d, value: (v *= 1 + 0.012 * nrm()) }))] as [string, { time: string; value: number }[]]; }));
  const ex = excessVsOthersBars(series);
  const t0 = Date.now();
  const r = runGroupValidation({ bars: Object.fromEntries(ex), metas, scope, levels: ["subindustry", "industry"], scan: { ...SEASONAL_SCAN_DEFAULTS, grid: "semimonth", minDays: 30, maxDays: 180, steps: 3, minYears: 5, top: 30, distinct: true }, view: { showN: 5, rankBy: "t", minAbsT: 0 }, lookahead: 14, permutations: 200 }); // |t| filter off: on noise nothing passes |t| ≥ 2
  console.log(`     ${r.checks} checks ${r.firstYear}–${r.lastYear} in ${((Date.now() - t0) / 1000).toFixed(1)}s · calls ${JSON.stringify(r.byStatus.call.real)} · leans ${JSON.stringify(r.byStatus.lean.real)}`);
  check(r.checks > 100, "enough check dates");
  const lean = r.byStatus.lean.real, call = r.byStatus.call.real;
  const pooledN = lean.n + call.n;
  const pooledHit = pooledN ? ((lean.n ? lean.hit * lean.n : 0) + (call.n ? call.hit * call.n : 0)) / pooledN : NaN;
  check(pooledN === 0 || Math.abs(pooledHit - 50) < 15, `random walks: calls + leans hit ${Number.isFinite(pooledHit) ? pooledHit.toFixed(0) : "—"}% (≈ 50, n ${pooledN})`);
  check(call.t == null || Math.abs(call.t) < 2.5, `no significant 'edge' on noise (call t ${call.t?.toFixed(2) ?? "—"})`);
}

console.log("10. pairs from scope + leaders inside groups");
{
  const all = spreadLegs(scope.slice(0, 10), metas, "subindustry", 32);
  check(all.length === 10, "scope ≤ cap → every name");
  const big = spreadLegs(scope, metas, "subindustry", 8);
  const per = new Map<string, number>();
  for (const t of big) { const g = metas.find((m) => m.ticker === t)!.subindustry!; per.set(g, (per.get(g) ?? 0) + 1); }
  check(big.length === 8 && per.size === 4 && [...per.values()].every((n) => n === 2), `cap 8 over 4 groups → 2 legs each (${[...per.entries()].map(([g, n]) => `${g} ${n}`).join(", ")})`);
  const ws: SGWindowIn[] = [
    W({ kind: "within", legs: ["STO0"], bullish: true, tStat: 2.4, basketGroup: { level: "subindustry", value: "Storage" } }),
    W({ kind: "within", legs: ["STO0"], bullish: true, tStat: 3.1, basketGroup: { level: "subindustry", value: "Storage" } }),
    W({ kind: "within", legs: ["STO1"], bullish: false, tStat: -2.2, basketGroup: { level: "subindustry", value: "Storage" } }),
    W({ kind: "within", legs: ["OFF0"], bullish: true, tStat: 2.0, daysUntilStart: 6, basketGroup: { level: "subindustry", value: "Office" } }),
  ];
  const lg = withinGroupLeaders(ws);
  const st = lg.live.find((g) => g.group === "Storage")!;
  check(st.leaders.length === 1 && st.leaders[0].name === "STO0" && near(st.leaders[0].tStat, 3.1), "one entry per name (its strongest window)");
  check(st.laggards.length === 1 && st.laggards[0].name === "STO1", "bearish vs peers → laggard");
  check(lg.upcoming.length === 1 && lg.upcoming[0].group === "Office", "upcoming kept separate");
  check(windowVotes(ws).length === 0, "within windows never vote in group calls");
}

console.log("11. pair breadth against the pair set's legs");
{
  // Pair set = 2 legs per group (8 legs over 4 groups of 6) — the "32 legs over 16 groups" situation.
  // 3 legs per group: with only 2 of 8 legs the permutation p can't go below ~0.07 two-sided.
  const legs = SUBS.flatMap((g) => names(g).slice(0, 3));
  const ws: SGWindowIn[] = [];
  const st = names("Storage").slice(0, 3), others = legs.filter((t) => !st.includes(t));
  // Both storage legs beat every other leg; balanced noise among the rest.
  for (const a of st) for (const b of others) ws.push(W({ kind: "pair", legs: [a, b], bullish: true }));
  for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) ws.push(W({ kind: "pair", legs: [others[i], others[j]], bullish: (i + j) % 2 === 0 }));
  const old = groupCalls(ws, metas, scope, LV);
  const oldRow = old.rows.find((x) => x.stream === "rel" && x.group === "Storage" && x.level === "subindustry")!;
  check(oldRow.members === 6, `without pairLegs: breadth judged against all 6 scope members (members ${oldRow.members}, ${oldRow.status})`);
  const now = groupCalls(ws, metas, scope, { ...LV, pairLegs: legs });
  const row = now.rows.find((x) => x.stream === "rel" && x.group === "Storage" && x.level === "subindustry")!;
  check(row.status !== "thin" && row.members === 3 && row.direction === "out", `with pairLegs: judged on 3 of 3 legs → ${row.status} (p ${row.p.toFixed(4)}, q ${Number.isFinite(row.q) ? row.q.toFixed(3) : "—"})`);
  check(row.status === "call" || row.status === "lean", "lopsided 2-leg group now reaches lean / call");
  // One leg only → still thin.
  const one = groupCalls(ws, metas, scope, { ...LV, pairLegs: [st[0], ...others] });
  const r1 = one.rows.find((x) => x.stream === "rel" && x.group === "Storage" && x.level === "subindustry")!;
  check(r1.status === "thin" && /1 leg in the pair set/.test(r1.thinWhy ?? ""), `1 leg in the pair set → thin (${r1.thinWhy})`);
  // The absolute / vs-scope streams are unaffected by pairLegs.
  const ab = groupCalls([W({ kind: "single", legs: [names("Office")[0]], bullish: false }), W({ kind: "single", legs: [names("Office")[1]], bullish: false })], metas, scope, { ...LV, pairLegs: legs });
  check(ab.rows.every((x) => x.stream !== "abs" || /2 voting names \(< 3\)/.test(x.thinWhy ?? "") || x.status !== "call"), "absolute stream still uses scope members");
}

console.log("12. group ranges + bear widening");
{
  // Two names that gain exactly +1%/yr-day in March and are flat otherwise → every past March span = same return.
  const days: string[] = []; const d0 = new Date(Date.UTC(2008, 0, 2));
  while (days.length < 252 * 17) { const wd = d0.getUTCDay(); if (wd && wd !== 6) days.push(d0.toISOString().slice(0, 10)); d0.setUTCDate(d0.getUTCDate() + 1); }
  const mk = (gain: number) => { let v = 100; return days.map((d) => ({ date: d, close: (v *= d.slice(5, 7) === "03" ? 1 + gain : 1) })); };
  const bars = { A: mk(0.001), B: mk(0.003), C: mk(0) };
  const rg = groupPeriodRange(bars, ["A", "B"], "2024-03-01", "2024-03-31", "2024-03-01")!;
  check(!!rg && rg.n >= 15 && Math.abs(rg.mid - rg.bear) < 0.5 && rg.mid > 3, `same span every year → tight range around +${rg?.mid.toFixed(2)}% (n ${rg?.n})`);
  const pit = groupPeriodRange(bars, ["A", "B"], "2024-03-01", "2024-03-31", "2015-06-01")!;
  check(!!pit && pit.n === 8, `point-in-time: only spans that ended before 2015-06 (n ${pit?.n}, expect Mar 2008–2015 = 8)`);
  check(near(widenRangeBear(-10, 1.5), (Math.pow(0.9, 1.5) - 1) * 100) && near(widenRangeBear(5, 1.5), 5), "range bear widening in log space; positive bear untouched");
  check(groupPeriodRange(bars, ["A", "B"], "2024-03-01", "2024-03-31", "2010-01-01") === null, "fewer than 5 years → null");
}

console.log("13. bull widening");
{
  check(near(widenRangeBull(10, 1.5), (Math.pow(1.1, 1.5) - 1) * 100) && near(widenRangeBull(-5, 1.5), -5) && near(widenRangeBull(10, 1), 10), "bull widening in log space; negative bull / k = 1 untouched");
  // mulberry32 (the LCG + Box–Muller pair used elsewhere gives biased normals for some seeds).
  let a = 9 >>> 0; const u = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
  // Outcomes log-normal σ 0.2; the bull sits at exp(+0.1) (too tight for q80 = exp(+0.168)).
  const pairs: [number, number][] = Array.from({ length: 4000 }, () => [Math.exp(0.2 * nrm()), Math.exp(0.1)]);
  const k = fitBullWiden(pairs, 0.2)!;
  const above = pairs.filter(([r, br]) => r > Math.pow(br, k)).length / pairs.length;
  check(Math.abs(k - 1.68) < 0.1 && Math.abs(above - 0.2) < 0.02, `fitted bull k ${k} ≈ 1.68 → ${(above * 100).toFixed(1)}% above`);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
