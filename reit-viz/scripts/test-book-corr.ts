// Golden vectors for the Long/Short Book correlation kernel (lib/bookCorr.ts).
// Run: npx tsx scripts/test-book-corr.ts
import {
  computeBookCorr, focusPairRho, positionReturn, isoToDay, dayToIso, weekEndingDay, toWeeklySeries,
  legReturns, legStats,
  type BookSeries,
} from "../client/src/lib/bookCorr";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number, b: number, eps = 1e-9) => Number.isFinite(a) && Math.abs(a - b) < eps;

// Deterministic noise (LCG → roughly N(0,1) by summing uniforms).
function rng(seed: number) {
  let s = seed >>> 0;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  return () => (u() + u() + u() + u() + u() + u() - 3) / Math.sqrt(0.5);
}

// Reference Pearson on plain arrays.
function pearson(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
}

// Business days from 2025-01-06 (a Monday).
const start = isoToDay("2025-01-06");
const bdays: number[] = [];
for (let d = start; bdays.length < 300; d++) { const dow = (((d + 4) % 7) + 7) % 7; if (dow !== 0 && dow !== 6) bdays.push(d); }

// ── date helpers ──
check("isoToDay/dayToIso round trip", dayToIso(isoToDay("2026-07-24")) === "2026-07-24");
check("1970-01-01 is day 0", isoToDay("1970-01-01") === 0);
check("weekEnding Wed → Fri", dayToIso(weekEndingDay(isoToDay("2026-07-22"))) === "2026-07-24");
check("weekEnding Sat → Fri before", dayToIso(weekEndingDay(isoToDay("2026-07-25"))) === "2026-07-24");
check("weekEnding Sun → Fri before", dayToIso(weekEndingDay(isoToDay("2026-07-26"))) === "2026-07-24");
check("weekEnding Fri → itself", dayToIso(weekEndingDay(isoToDay("2026-07-24"))) === "2026-07-24");

// ── Synthetic book: a market factor plus idiosyncratic noise ──
// A: market; B = market + small noise (very high ρ with A); C = market + big noise;
// D = −market (negative); E = pure noise; S = short candidate = B-like.
const g = rng(42);
const m: number[] = [], eB: number[] = [], eC: number[] = [], eE: number[] = [], eS: number[] = [];
for (let i = 0; i < 300; i++) { m.push(0.01 * g()); eB.push(0.002 * g()); eC.push(0.012 * g()); eE.push(0.01 * g()); eS.push(0.003 * g()); }
const fromReturns = (label: string, r: number[]): BookSeries => {
  const values: number[] = [100];
  for (let i = 1; i < r.length; i++) values.push(values[i - 1] * Math.exp(r[i]));
  return { label, days: bdays.slice(0, r.length), values };
};
const rA = m, rB = m.map((v, i) => v + eB[i]), rC = m.map((v, i) => v + eC[i]), rD = m.map((v) => -v), rE = eE, rS = m.map((v, i) => v + eS[i]);
const series = [fromReturns("A", rA), fromReturns("B", rB), fromReturns("C", rC), fromReturns("D", rD), fromReturns("E", rE), fromReturns("S", rS)];

{
  const r = computeBookCorr({ series, focus: ["A", "S"], window: 252, freq: "daily", topK: 3, pairsMaxNames: 100, pairsTop: 5 });
  check("observations = window − 1", r.observations === 251, String(r.observations));
  check("minOverlap = half the obs", r.minOverlap === 125, String(r.minOverlap));
  check("candidateCount = 6", r.candidateCount === 6);
  check("no tooShort", r.tooShort.length === 0, r.tooShort.join(","));
  // Reference ρ(A,B) on the last 251 returns.
  const ref = pearson(rA.slice(-251), rB.slice(-251));
  const nA = r.neighbors["A"];
  check("A's top neighbour is B", nA[0]?.label === "B", nA.map((x) => x.label).join(","));
  check("ρ(A,B) matches reference Pearson", near(nA[0].rho, ref, 1e-9), `${nA[0].rho} vs ${ref}`);
  check("A's neighbours exclude itself", !nA.some((x) => x.label === "A"));
  check("A's neighbours sorted desc", nA.every((x, i) => i === 0 || nA[i - 1].rho >= x.rho));
  check("topK honoured", nA.length === 3);
  check("negative D never in A's top 3", !nA.some((x) => x.label === "D"));
  check("n = 251 overlapping returns", nA[0].n === 251);
  const ad = focusPairRho(r, "A", "S");
  check("focus pair A×S high", ad.rho > 0.9, String(ad.rho));
  check("focus diagonal = 1", r.focusRho[0] === 1 && r.focusRho[3] === 1);
  check("focus matrix symmetric", r.focusRho[1] === r.focusRho[2]);
  check("top pairs list present", Array.isArray(r.topPairs) && r.topPairs.length === 5);
  check("top pair is A×B", r.topPairs![0].a === "A" && r.topPairs![0].b === "B", JSON.stringify(r.topPairs![0]));
  check("top pairs sorted desc", r.topPairs!.every((p, i) => i === 0 || r.topPairs![i - 1].rho >= p.rho));
  check("dateRange ends on the last bar", r.dateRange.to === dayToIso(bdays[299]));
}

// ── Candidates restrict the neighbour pool; pairs skipped past pairsMaxNames ──
{
  const r = computeBookCorr({ series, focus: ["A"], candidates: ["C", "E"], window: 252, freq: "daily", topK: 5, pairsMaxNames: 1 });
  check("neighbours only from candidates", r.neighbors["A"].every((x) => x.label === "C" || x.label === "E"));
  check("C ranks above E", r.neighbors["A"][0].label === "C");
  check("pairs skipped past pairsMaxNames", r.topPairs === null);
}

// ── A short-history name is too short; a thin overlap never becomes a neighbour ──
{
  const thin: BookSeries = { label: "NEW", days: bdays.slice(280), values: series[1].values.slice(280) as number[] };
  const r = computeBookCorr({ series: [...series, thin], focus: ["A", "NEW", "GHOST"], window: 252, freq: "daily", topK: 10 });
  check("NEW (20 bars) is tooShort", r.tooShort.includes("NEW"));
  check("missing focus GHOST reported", r.tooShort.includes("GHOST"));
  check("NEW not a neighbour", !r.neighbors["A"].some((x) => x.label === "NEW"));
  check("focusLabels skip NEW/GHOST", r.focusLabels.join(",") === "A");
}

// ── Holiday on one name: its next return runs from its own previous bar ──
{
  const days = bdays.slice(0, 60);
  const base = fromReturns("X", m.slice(0, 60));
  const hol: BookSeries = { label: "Y", days: days.filter((_, i) => i !== 30), values: (base.values as number[]).filter((_, i) => i !== 30) };
  const r = computeBookCorr({ series: [base, hol], focus: ["X"], window: 60, freq: "daily", topK: 1 });
  const nb = r.neighbors["X"][0];
  check("holiday name still correlates ~1", nb && nb.rho > 0.97, String(nb?.rho));
  check("holiday name: 58 overlapping returns (X has 59, Y skips one)", nb && nb.n === 58, String(nb?.n));
}

// ── Weekly resample ──
{
  const w = toWeeklySeries(series[0]);
  check("weekly bars land on Fridays", Array.from(w.days).every((d) => (((d + 4) % 7) + 7) % 7 === 5));
  check("weekly keeps the week's last close", w.values[0] === series[0].values[4]);
  const r = computeBookCorr({ series, focus: ["A"], window: 50, freq: "weekly", topK: 2 });
  check("weekly: A's top neighbour is B", r.neighbors["A"][0]?.label === "B");
  check("weekly: obs = 49", r.observations === 49, String(r.observations));
  check("weekly: full final week ends on its Friday", r.dateRange.to === dayToIso(bdays[299]), r.dateRange.to);
}

// ── Weekly date range shows real price dates, not Friday labels ──
{
  // Prices stop on a Tuesday (bar 296: week 59, Mon–Tue only). The week-59 bar is
  // labelled Friday bdays[299]; the range must end on the Tuesday. The first week
  // on the 50-week axis is week 10 (Friday = bar 54); drop that Friday (a holiday)
  // from every name and the range must start on the Thursday, bar 53.
  const holiday = bdays[54];
  const trim = (s: BookSeries): BookSeries => {
    const days: number[] = [], values: number[] = [];
    for (let i = 0; i < 297; i++) if (s.days[i] !== holiday) { days.push(s.days[i]); values.push(s.values[i]); }
    return { label: s.label, days, values };
  };
  const r = computeBookCorr({ series: series.map(trim), focus: ["A"], window: 50, freq: "weekly", topK: 2 });
  check("weekly: to = last price date (Tuesday), not the week's Friday", r.dateRange.to === dayToIso(bdays[296]), r.dateRange.to);
  check("weekly: from = last price in the first week (Thursday before a holiday Friday)", r.dateRange.from === dayToIso(bdays[53]), r.dateRange.from);
  const d = computeBookCorr({ series: series.map(trim), focus: ["A"], window: 250, freq: "daily", topK: 2 });
  check("daily: to = last price date", d.dateRange.to === dayToIso(bdays[296]), d.dateRange.to);
  // A fresher name's later price doesn't move `to` past the median name's.
  const fresh = fromReturns("FRESH", rB);
  const m2 = computeBookCorr({ series: [...series.map(trim), fresh], focus: ["A"], window: 50, freq: "weekly", topK: 2 });
  check("weekly: one fresher name doesn't move `to`", m2.dateRange.to === dayToIso(bdays[296]), m2.dateRange.to);
}

// ── Axis ends at the median name's last bar ──
{
  // Most names end at bar 249; one is priced 50 bars further (fresher feed), one stops at bar 120 (stale).
  const cut = (s: BookSeries, n: number, label = s.label): BookSeries => ({ label, days: Array.from(s.days).slice(0, n), values: Array.from(s.values).slice(0, n) });
  const ext = fromReturns("FRESH", rB);
  const base = series.map((s) => cut(s, 250));
  const r = computeBookCorr({ series: [...base, ext, cut(series[1], 121, "STALE")], focus: ["A", "FRESH"], window: 100, freq: "daily", topK: 10 });
  check("axis ends at the common last bar, not the fresh feed", r.dateRange.to === dayToIso(bdays[249]), r.dateRange.to);
  const fresh = r.neighbors["FRESH"]?.find((x) => x.label === "B");
  check("fresh name keeps its full overlap", fresh?.n === 99, String(fresh?.n));
  check("stale name is tooShort, not a neighbour", r.tooShort.includes("STALE") && !r.neighbors["A"].some((x) => x.label === "STALE"));
}

// ── Duplicate labels: first wins ──
{
  const dup = { ...series[4], label: "B" };
  const r = computeBookCorr({ series: [...series, dup], focus: ["A"], window: 252, freq: "daily", topK: 1 });
  check("duplicate label ignored (first B kept)", r.neighbors["A"][0].label === "B" && r.neighbors["A"][0].rho > 0.9);
}

// ── Position returns ──
{
  const s = { days: [10, 11, 12, 15, 16], values: [100, 102, NaN, 110, 99] };
  const p = positionReturn(s, 11)!;
  check("entry on the added day", p.entryDay === 11 && p.entry === 102);
  check("ret = last / entry − 1", near(p.ret, 99 / 102 - 1));
  check("ret1d = last / previous − 1", near(p.ret1d, 99 / 110 - 1));
  const w = positionReturn(s, 13)!;
  check("added on a gap day → last bar before", w.entryDay === 11);
  const early = positionReturn(s, 5)!;
  check("added before history → ret NaN", Number.isNaN(early.ret) && early.last === 99);
  const stale = positionReturn({ days: [10, 30], values: [100, 120] }, 25, 7)!;
  check("entry more than 7 days stale → ret NaN", Number.isNaN(stale.ret));
  check("empty series → null", positionReturn({ days: [], values: [] }, 10) === null);
}

// ── Long leg vs short leg (docs/book-corr-matrix-plan.md §4) ──
{
  const N = 160;
  const mk = (label: string, beta: number, seed: number, gapAt: number[] = []): BookSeries => {
    const own = rng(seed);
    const values: number[] = [];
    let px = 100;
    const m = rng(7); // common factor, the same draw for every name
    for (let i = 0; i < N; i++) { px *= Math.exp(0.01 * (beta * m() + own())); values.push(px); }
    return { label, days: bdays.slice(0, N), values: values.map((v, i) => (gapAt.includes(i) ? NaN : v)) };
  };
  const A = mk("A", 1.0, 11, [50]), B = mk("B", 0.8, 12), C = mk("C", 0.9, 13), D = mk("D", 0.2, 14);
  const r = computeBookCorr({ series: [A, B, C, D], focus: ["A", "B", "C", "D"], window: 120, freq: "daily", topK: 3 });
  const T = r.axisDays.length;
  check("axisDays = the window", T === 120 && r.axisDays[T - 1] === bdays[N - 1]);
  check("focusReturns: one row per focus name, axis-long", r.focusReturns.length === 4 && r.focusReturns.every((x) => x.length === T));
  const iB = r.focusLabels.indexOf("B");
  const off = N - T; // axis index t = series index t + off
  check("focusReturns are log returns of closes", near(r.focusReturns[iB][T - 1], Math.log((B.values[N - 1] as number) / (B.values[N - 2] as number))));
  check("first bar has no return", Number.isNaN(r.focusReturns[iB][0]));

  const sr = (lab: string, t: number) => Math.expm1(r.focusReturns[r.focusLabels.indexOf(lab)][t]);
  const eq = legReturns(r, [{ label: "A", weight: 1 }, { label: "B", weight: 1 }]);
  const t0 = 80;
  check("equal-weight leg = mean of simple returns", near(eq[t0], (sr("A", t0) + sr("B", t0)) / 2));
  const wt = legReturns(r, [{ label: "A", weight: 3 }, { label: "B", weight: 1 }]);
  check("size-weighted leg = 3:1 average", near(wt[t0], (3 * sr("A", t0) + sr("B", t0)) / 4));
  // A has no bar at series index 50: its return at the next bar spans the gap, so the bar
  // at 50 itself is missing for A.
  const gapT = 50 - off;
  check("gap bar: A has no return there", Number.isNaN(r.focusReturns[r.focusLabels.indexOf("A")][gapT]));
  check("gap, equal weights: B alone covers half → B's return", near(eq[gapT], sr("B", gapT)));
  check("gap, 3:1 weights: B covers a quarter → NaN", Number.isNaN(wt[gapT]));
  const skip = legReturns(r, [{ label: "A", weight: 1 }, { label: "B", weight: 1 }, { label: "ZZZ", weight: 5 }, { label: "C", weight: 0 }]);
  check("names without data and zero weights are left out", near(skip[t0], eq[t0]));
  check("an empty side is all NaN", legReturns(r, []).every((x) => Number.isNaN(x)));

  const sh = legReturns(r, [{ label: "C", weight: 1 }, { label: "D", weight: 1 }]);
  const st = legStats(r.axisDays, eq, sh, 40);
  const xs: number[] = [], ys: number[] = [];
  for (let t = 0; t < T; t++) if (Number.isFinite(eq[t]) && Number.isFinite(sh[t])) { xs.push(eq[t]); ys.push(sh[t]); }
  check("leg ρ = Pearson of the two legs", near(st.rho, pearson(xs, ys), 1e-12), st.rho.toFixed(4));
  check("leg n = bars both legs have", st.n === xs.length);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, vy = 0;
  for (let i = 0; i < xs.length; i++) { cov += (xs[i] - mx) * (ys[i] - my); vy += (ys[i] - my) ** 2; }
  check("β = cov(L, S) ÷ var(S)", near(st.beta, cov / vy, 1e-12), st.beta.toFixed(4));
  check("rolling: one point per bar after the first window", st.rolling.length === T - 40 && st.rolling[st.rolling.length - 1].day === r.axisDays[T - 1]);
  const lx: number[] = [], ly: number[] = [];
  for (let t = T - 40; t < T; t++) if (Number.isFinite(eq[t]) && Number.isFinite(sh[t])) { lx.push(eq[t]); ly.push(sh[t]); }
  check("rolling: last point = Pearson of the last 40 bars", near(st.rolling[st.rolling.length - 1].rho, pearson(lx, ly), 1e-12));
  check("a common factor shows: legs positively correlated", st.rho > 0.3, st.rho.toFixed(3));
  const thin = legStats([0, 1, 2], new Float64Array([NaN, 0.01, NaN]), new Float64Array([NaN, 0.02, 0.01]), 2);
  check("too few shared bars → ρ and β NaN", Number.isNaN(thin.rho) && Number.isNaN(thin.beta));
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
