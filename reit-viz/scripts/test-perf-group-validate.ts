// Golden tests for lib/perfGroupScores (docs/perf-group-calls-plan.md P1+).
// Run: npx tsx scripts/test-perf-group-validate.ts
import { validateMonthly, monthlyScores, monthTable, monthScore, seasonalRankScores, validateSeasonalRank, momentumScores, validateMomentum, eventScores, validateEvents, regimeScores, validateRegimes } from "../client/src/lib/perfGroupScores";
import { excessVsOthersBars } from "../client/src/lib/excessBars";
import type { GSMeta } from "../client/src/lib/groupScoreCalls";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const SUBS = ["Storage", "Office", "Retail", "Resi", "Hotel"];
const metas: GSMeta[] = [];
for (const sub of SUBS) for (let i = 0; i < 6; i++) metas.push({ ticker: `${sub.slice(0, 3).toUpperCase()}${i}`, subindustry: sub });
const scope = metas.map((m) => m.ticker);
const days: string[] = []; const d0 = new Date(Date.UTC(2008, 0, 2));
while (days.length < 252 * 17) { const wd = d0.getUTCDay(); if (wd && wd !== 6) days.push(d0.toISOString().slice(0, 10)); d0.setUTCDate(d0.getUTCDate() + 1); }
const world = (seed: number, plant: boolean) => {
  let a = seed; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
  return new Map(metas.map((m) => {
    let v = 100;
    const storage = plant && m.subindustry === "Storage";
    return [m.ticker, days.map((d) => ({ time: d, value: (v *= 1 + 0.008 * nrm() + (storage && d.slice(5, 7) === "12" ? 0.006 : 0)) }))] as [string, { time: string; value: number }[]];
  }));
};

console.log("1. month table + score");
{
  const bars = Object.fromEntries(excessVsOthersBars(world(1, true)));
  const t = monthTable(bars["STO0"]);
  const dec = monthScore(t, 12, t.years.filter((y) => y < 2024), 5), jun = monthScore(t, 6, t.years.filter((y) => y < 2024), 5);
  check(dec > 5 && Math.abs(jun) < 3, `planted Storage December excess ${dec.toFixed(2)}% vs June ${jun.toFixed(2)}%`);
  const sc = monthlyScores(bars, 12, 5, 2024);
  check(sc.size === 30 && sc.get("STO1")! > sc.get("OFF1")!, "panel scores for every name; Storage above Office in December");
}

console.log("2. walk-forward: planted December effect validates, wrong-month placebo doesn't");
{
  const r = validateMonthly({ bars: Object.fromEntries(excessVsOthersBars(world(2, true))), metas, scope, levels: ["subindustry"], permutations: 200 });
  const c = r.byStatus.call, l = r.byStatus.lean;
  console.log(`     ${r.checks} checks ${r.first}→${r.last}; calls real ${JSON.stringify(c.real)} · wrong-month ${JSON.stringify(c.p1)} · random ${JSON.stringify(c.p2)}`);
  check(c.real.n > 0 && (c.real.t ?? 0) > 2, `real calls significant (hit ${c.real.hit?.toFixed(0)}%, mean +${c.real.mean?.toFixed(2)}%, t ${c.real.t?.toFixed(2)})`);
  check(c.real.mean > (c.p1.mean || 0) && c.real.mean > (c.p2.mean || 0), `beats both placebos (wrong month ${c.p1.mean?.toFixed(2)}%, random group ${c.p2.mean?.toFixed(2)}%)`);
}

console.log("3. walk-forward on random walks ≈ coin flips");
{
  const r = validateMonthly({ bars: Object.fromEntries(excessVsOthersBars(world(3, false))), metas, scope, levels: ["subindustry"], permutations: 200 });
  const all = [r.byStatus.call.real, r.byStatus.lean.real];
  const n = all.reduce((a, s) => a + s.n, 0), hit = n ? all.reduce((a, s) => a + (s.n ? s.hit * s.n : 0), 0) / n : NaN;
  console.log(`     calls ${JSON.stringify(r.byStatus.call.real)} · leans ${JSON.stringify(r.byStatus.lean.real)}`);
  check(n === 0 || Math.abs(hit - 50) < 15, `noise: calls + leans hit ${Number.isFinite(hit) ? hit.toFixed(0) : "—"}% (n ${n})`);
  check(r.byStatus.call.real.n <= Math.ceil(0.1 * r.checks), `false calls within the 10% FDR budget (${r.byStatus.call.real.n} in ${r.checks} checks)`);
  check(r.byStatus.call.real.t == null || Math.abs(r.byStatus.call.real.t) < 2, "no significant 'edge' on noise");
}

console.log("4. Seasonal Rank: planted March effect validates; noise doesn't");
{
  const marchWorld = (seed: number, plant: boolean) => {
    let a = seed; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
    return new Map(metas.map((m) => {
      let v = 100;
      const st = plant && m.subindustry === "Storage";
      return [m.ticker, days.map((d) => ({ time: d, value: (v *= 1 + 0.008 * nrm() + (st && d.slice(5, 7) === "03" ? 0.006 : 0)) }))] as [string, { time: string; value: number }[]];
    }));
  };
  const opts = { horizonDays: 30, minYears: 5, lookback: 0, shrinkK: 5 };
  const bars = Object.fromEntries(excessVsOthersBars(marchWorld(4, true)));
  const sc = seasonalRankScores(bars, "2024-03-01", opts);
  check(sc.get("STO2")! > 2 && sc.get("STO2")! > sc.get("OFF2")! + 5, `Mar 1 scores: Storage ${sc.get("STO2")!.toFixed(2)} vs Office ${sc.get("OFF2")!.toFixed(2)}`);
  const r = validateSeasonalRank({ bars, metas, scope, levels: ["subindustry"], ...opts, permutations: 150 });
  const c = r.byStatus.call;
  console.log(`     ${r.checks} checks; calls real ${JSON.stringify(c.real)} · rotated ${JSON.stringify(c.p1)} · random ${JSON.stringify(c.p2)}`);
  check((c.real.t ?? 0) > 2 && c.real.mean > (c.p1.mean || 0) && c.real.mean > (c.p2.mean || 0), "planted effect: real calls significant and beat both placebos");
  const noise = validateSeasonalRank({ bars: Object.fromEntries(excessVsOthersBars(marchWorld(5, false))), metas, scope, levels: ["subindustry"], ...opts, permutations: 150 });
  console.log(`     noise calls ${JSON.stringify(noise.byStatus.call.real)}`);
  check(noise.byStatus.call.real.t == null || Math.abs(noise.byStatus.call.real.t) < 2, "noise: no significant edge");
}

console.log("5. Momentum: persistent drift validates (and the +6M placebo too — 'always ahead'); noise doesn't");
{
  const driftWorld = (seed: number, plant: boolean) => {
    let a = seed; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
    return new Map(metas.map((m) => {
      let v = 100;
      const st = plant && m.subindustry === "Storage";
      return [m.ticker, days.map((d) => ({ time: d, value: (v *= 1 + 0.008 * nrm() + (st ? 0.0015 : 0)) }))] as [string, { time: string; value: number }[]];
    }));
  };
  const bars = Object.fromEntries(excessVsOthersBars(driftWorld(6, true)));
  const sc = momentumScores(bars, 63);
  check(sc.size === 30 && sc.get("STO0")! > sc.get("OFF0")!, "trailing 3M scores for every name; drifting Storage ahead");
  const r = validateMomentum({ bars, metas, scope, levels: ["subindustry"], lookbackBars: 63, permutations: 150 });
  const c = r.byStatus.call;
  console.log(`     ${r.checks} checks; calls real ${JSON.stringify(c.real)} · +6M ${JSON.stringify(c.p1)} · random ${JSON.stringify(c.p2)}`);
  check((c.real.t ?? 0) > 2 && c.real.mean > (c.p2.mean || 0), "drift: real calls significant and beat the random group");
  const noise = validateMomentum({ bars: Object.fromEntries(excessVsOthersBars(driftWorld(7, false))), metas, scope, levels: ["subindustry"], lookbackBars: 63, permutations: 150 });
  console.log(`     noise calls ${JSON.stringify(noise.byStatus.call.real)}`);
  check(noise.byStatus.call.real.t == null || Math.abs(noise.byStatus.call.real.t) < 2, "noise: no significant edge");
}

console.log("6. Event Returns: planted post-event reaction validates (macro + company paths); noise doesn't");
{
  // Macro: the 10th of every month. Company: each name reports ~Feb/May/Aug/Nov (staggered).
  const macroDates: string[] = [];
  for (let y = 2008; y <= 2024; y++) for (let m = 1; m <= 12; m++) macroDates.push(`${y}-${String(m).padStart(2, "0")}-10`);
  const coDates = (k: number) => { const out: string[] = []; for (let y = 2008; y <= 2024; y++) for (const m of [2, 5, 8, 11]) out.push(`${y}-${String(m).padStart(2, "0")}-${String(3 + (k % 20)).padStart(2, "0")}`); return out; };
  const evWorld = (seed: number, plant: boolean, evOf: (t: string, k: number) => string[]) => {
    let a = seed; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
    return new Map(metas.map((m, k) => {
      const ev = new Set(evOf(m.ticker, k));
      const bumpDays = new Set<string>();
      // the bar AFTER the event day (the view measures from the event-day close)
      for (let i = 0; i + 1 < days.length; i++) { const d = days[i]; const prev = days[i - 1]; for (const e of ev) if (d >= e && (!prev || prev < e)) bumpDays.add(days[i + 1]); }
      let v = 100;
      const st = plant && m.subindustry === "Storage";
      return [m.ticker, days.map((d) => ({ time: d, value: (v *= 1 + 0.008 * nrm() + (st && bumpDays.has(d) ? 0.02 : 0)) }))] as [string, { time: string; value: number }[]];
    }));
  };
  const macroEv = Object.fromEntries(metas.map((m) => [m.ticker, macroDates]));
  const mb = Object.fromEntries(excessVsOthersBars(evWorld(8, true, () => macroDates)));
  const sc = eventScores(mb, macroEv, 1);
  check(sc.get("STO0")! > 1 && sc.get("STO0")! > sc.get("OFF0")!, `+1D macro reaction: Storage ${sc.get("STO0")!.toFixed(2)}% vs Office ${sc.get("OFF0")!.toFixed(2)}%`);
  const r = validateEvents({ bars: mb, eventsBy: macroEv, macro: true, windowBars: 1, metas, scope, levels: ["subindustry"], permutations: 150 });
  console.log(`     macro: ${r.checks} checks; calls real ${JSON.stringify(r.byStatus.call.real)} · non-event ${JSON.stringify(r.byStatus.call.p1)}`);
  check((r.byStatus.call.real.t ?? 0) > 2 && r.byStatus.call.real.mean > (r.byStatus.call.p1.mean || 0), "macro: real calls significant and beat the non-event placebo");
  const coEv = Object.fromEntries(metas.map((m, k) => [m.ticker, coDates(k)]));
  const cb = Object.fromEntries(excessVsOthersBars(evWorld(9, true, (t, k) => coDates(k))));
  const rc = validateEvents({ bars: cb, eventsBy: coEv, macro: false, windowBars: 1, metas, scope, levels: ["subindustry"], permutations: 150 });
  console.log(`     company: ${rc.checks} checks; calls real ${JSON.stringify(rc.byStatus.call.real)} · non-event ${JSON.stringify(rc.byStatus.call.p1)}`);
  check((rc.byStatus.call.real.t ?? 0) > 2, "company: real calls significant");
  const nz = validateEvents({ bars: Object.fromEntries(excessVsOthersBars(evWorld(10, false, () => macroDates))), eventsBy: macroEv, macro: true, windowBars: 1, metas, scope, levels: ["subindustry"], permutations: 150 });
  console.log(`     noise calls ${JSON.stringify(nz.byStatus.call.real)}`);
  check(nz.byStatus.call.real.t == null || Math.abs(nz.byStatus.call.real.t) < 2, "noise: no significant edge");
}

console.log("7. Regimes: a state-dependent group validates and beats the 'other state' placebo; noise doesn't");
{
  // Two states alternating every ~120 calendar days from 2008-01-01.
  const start = "2008-01-01";
  const nDays = Math.round((Date.parse("2025-12-31") - Date.parse(start)) / 86400000) + 1;
  const state = new Int8Array(nDays);
  for (let i = 0; i < nDays; i++) state[i] = Math.floor(i / 120) % 2;
  const tl = { start, state, names: ["Falling", "Rising", ""], valid: [0, 1] };
  const stOf = (d: string) => state[Math.round((Date.parse(d) - Date.parse(start)) / 86400000)];
  const regWorld = (seed: number, plant: boolean) => {
    let a = seed; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
    return new Map(metas.map((m) => {
      let v = 100;
      const st = plant && m.subindustry === "Storage";
      // State known at the PRIOR close drives the day's return.
      return [m.ticker, days.map((d, i) => ({ time: d, value: (v *= 1 + 0.008 * nrm() + (st && i > 0 && stOf(days[i - 1]) === 1 ? 0.002 : st && i > 0 ? -0.002 : 0)) }))] as [string, { time: string; value: number }[]];
    }));
  };
  const bars = Object.fromEntries(excessVsOthersBars(regWorld(11, true)));
  const s1 = regimeScores(bars, tl, 1), s0 = regimeScores(bars, tl, 0);
  check(s1.get("STO0")! > 20 && s0.get("STO0")! < -20, `Storage annualised excess: Rising ${s1.get("STO0")!.toFixed(0)}% / Falling ${s0.get("STO0")!.toFixed(0)}%`);
  const r = validateRegimes({ bars, tl, metas, scope, levels: ["subindustry"], permutations: 150 });
  const c = r.byStatus.call;
  console.log(`     ${r.checks} checks; calls real ${JSON.stringify(c.real)} · other state ${JSON.stringify(c.p1)} · random ${JSON.stringify(c.p2)}`);
  check((c.real.t ?? 0) > 2 && c.real.mean > (c.p1.mean || 0) && c.real.mean > (c.p2.mean || 0), "regime-dependent group: real calls significant and beat both placebos");
  const nz = validateRegimes({ bars: Object.fromEntries(excessVsOthersBars(regWorld(12, false))), tl, metas, scope, levels: ["subindustry"], permutations: 150 });
  console.log(`     noise calls ${JSON.stringify(nz.byStatus.call.real)}`);
  check(nz.byStatus.call.real.t == null || Math.abs(nz.byStatus.call.real.t) < 2, "noise: no significant edge");
}

console.log("8. range calibration on random walks (history ranges ≈ calibrated on noise)");
{
  const bars = Object.fromEntries(excessVsOthersBars(world(21, false)));
  const pc = (st: { n: number; below: number; inside: number; above: number }) => `${st.n}: ${(st.below / st.n * 100).toFixed(1)} / ${(st.inside / st.n * 100).toFixed(1)} / ${(st.above / st.n * 100).toFixed(1)}`;
  const m = validateMonthly({ bars, metas, scope, levels: ["subindustry"], permutations: 100 });
  const mo = validateMomentum({ bars, metas, scope, levels: ["subindustry"], lookbackBars: 63, permutations: 100 });
  console.log(`     monthly ${pc(m.range!.raw)} fitted ${m.range!.fittedBear}/${m.range!.fittedBull} · momentum ${pc(mo.range!.raw)} fitted ${mo.range!.fittedBear}/${mo.range!.fittedBull}`);
  for (const [name, r] of [["monthly", m], ["momentum", mo]] as const) {
    const st = r.range!.raw;
    check(st.n > 100 && Math.abs(st.below / st.n - 0.2) < 0.1 && Math.abs(st.above / st.n - 0.2) < 0.1, `${name}: history ranges roughly calibrated on noise`);
  }
  const w = validateMonthly({ bars, metas, scope, levels: ["subindustry"], permutations: 100, kBear: 1.5, kBull: 1.5 });
  check(w.range!.widened.inside > w.range!.raw.inside, "widening both ends raises the inside share");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
