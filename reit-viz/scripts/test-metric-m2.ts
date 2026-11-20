// M2 of docs/metric-expansion-plan.md: Periods / Quarterly / Monthly / Event Returns + path
// sparklines (§3.2) and Regimes, outcome side (§3.4) on any metric.
//   • level-mode periods / quarterly / monthly / events stats on a synthetic yield (bp)
//   • Monthly "touched +X" threshold in bp (stats + header text)
//   • paths engine in level mode (single names + composites; calendar sparklines add up)
//   • basket / pair handling: basket rows price their metric bars with the same rules (level
//     composites, regime worker rows); the client spec prices client-loaded units (×100 decimals)
//   • group-call kernels (monthly / momentum / events / regimes) in level mode
//   • Regimes level mode: an outcome that rises only in regime A → positive gap in bp; luck odds,
//     after-start stats, course, sensitivity grid and Validate all run in level mode
//   • price output bit-identical to verbatim copies of the old code (paths, regimes, group
//     kernels, event stats) + price headers unchanged
// Run: npx tsx scripts/test-metric-m2.ts
import { changeSpec } from "../shared/metricChange";
import { perfFillMonthlyRow, perfFillPeriodRow, perfMonthStats, perfPeriodContext, PERF_MONTHS } from "../server/perfCore";
import {
  perfReturnIdx, cumPath, eventDetail, periodsSpark, periodDetail, monthSpark, quarterSpark, monthDetail, quarterDetail,
  periodsSparkComposite, periodDetailComposite, monthSparkComposite, calendarDetailComposite, compositeSeasonalPricing, seasonalSparkLive, serverSeasonalPricing,
  resample, meanPath,
} from "../shared/perfPaths";
import {
  dailyReturns, regimeStats, statesForReturns, labelDates, regimeTimeline, afterStats, flattenStats, flattenAfter, regimeCourseAll,
  validateRegimeRank, sensitivityGrid, rankToday, peerExcess, episodePaths, normalizeSpec, stateStarts, AFTER_H,
  type KnownPoint, type RegimeStats, type StateStats,
} from "../shared/macroRegimes";
import { fillEventStats } from "../client/src/lib/eventWindowStats";
import { computeRegimeRows } from "../client/src/lib/macroRegimesClient";
import { monthlyScores, momentumScores, eventScores, regimeScores, eventReaction, monthlyGroupRange, momentumGroupRange, regimeGroupRange } from "../client/src/lib/perfGroupScores";
import { periodCol, quarterCol, monthCol, eventCol, touchLabel, lastCloseCol, yearsCol, LAST_CLOSE_COL, YEARS_COL } from "../client/src/lib/perfGridColumns";
import { regimeStatHeader, gapHeader, rankAvgCol, RANK_AVG } from "../client/src/lib/regimeColumns";
import { metricView, swCtxOf } from "../client/src/lib/metricView";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, to: string): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
const DATES = weekdays("2010-01-01", "2025-12-31");
const N = DATES.length;

// ── A synthetic Dividend Yield (stored as a decimal): flat 4%, +30bp spread over each March,
// given back over April. Level mode → bp (scale 10000).
const marchDays = new Map<number, number[]>(), aprilDays = new Map<number, number[]>();
DATES.forEach((d, i) => { const y = +d.slice(0, 4); if (d.slice(5, 7) === "03") (marchDays.get(y) ?? marchDays.set(y, []).get(y)!).push(i); if (d.slice(5, 7) === "04") (aprilDays.get(y) ?? aprilDays.set(y, []).get(y)!).push(i); });
const yieldV = new Float64Array(N);
{
  let lvl = 0.04;
  for (let i = 0; i < N; i++) {
    const d = DATES[i], y = +d.slice(0, 4);
    if (d.slice(5, 7) === "03") lvl += 0.003 / marchDays.get(y)!.length;
    if (d.slice(5, 7) === "04") lvl -= 0.003 / aprilDays.get(y)!.length;
    yieldV[i] = lvl;
  }
}
const yMap = new Map<number, number>(); yieldV.forEach((v, i) => yMap.set(i, v));
const DY = changeSpec("Dividend Yield", "level");

console.log("\n── §3.2 Monthly / Quarterly / Periods on a yield, level mode (bp) ──");
{
  check("Dividend Yield level spec = bp × 10000", DY.mode === "level" && DY.unit === "bp" && DY.scale === 10000);
  const rec = perfMonthStats(yMap, DATES, DY);
  const row: any = { ticker: "SYN" };
  perfFillMonthlyRow(row, rec, undefined, 25);
  // March: Feb-end → Mar-end = +30bp (the first March trading day's step is inside March).
  check("Mar avg ≈ +30bp", near(row.Mar, 30, 1e-6), `${row.Mar}`);
  check("Apr avg ≈ −30bp", near(row.Apr, -30, 1e-6), `${row.Apr}`);
  check("Jun avg ≈ 0bp", near(row.Jun, 0, 1e-6), `${row.Jun}`);
  check("Mar % yrs up = 100", row.MarWin === 100 && row.AprWin === 0);
  check("touched +25bp in March: 100% of years", row.MarHit === 100, `${row.MarHit}`);
  const row35: any = { ticker: "SYN" };
  perfFillMonthlyRow(row35, rec, undefined, 35);
  check("touched +35bp in March: 0% of years (the peak is +30bp)", row35.MarHit === 0, `${row35.MarHit}`);
  // The same numbers in % mode are % changes of the yield (+7.5% for 4.0 → 4.3), never bp.
  const pctRow: any = { ticker: "SYN" };
  perfFillMonthlyRow(pctRow, perfMonthStats(yMap, DATES, changeSpec("Dividend Yield", "pct")), undefined, 3);
  check("% mode on the same yield: Mar ≈ +7.5%", near(pctRow.Mar, 7.5, 1e-6), `${pctRow.Mar}`);

  const ctx = perfPeriodContext(DATES);
  const prow: any = {};
  const yq = perfFillPeriodRow(prow, yMap, DATES, ctx, DY);
  // Quarters run from the prior quarter-end close (shared/periodStart quarterBounds), so Q2 carries all of April.
  check("Q1 avg = +30bp, Q2 avg = −30bp", near(prow.Q1, 30, 1e-6) && near(prow.Q2, -30, 1e-6), `${prow.Q1} / ${prow.Q2}`);
  check("Q3 / Q4 ≈ 0bp", near(prow.Q3, 0, 1e-6) && near(prow.Q4, 0, 1e-6));
  check("quarter map keyed YYYY-Qn in bp", near(yq.get("2015-Q1"), 30, 1e-6));
  check("12M change over a full year ≈ 0bp (round trip)", near(prow["12M"], 0, 1e-6), `${prow["12M"]}`);
  check("12M high ≥ +29bp (the March peak), low ≈ 0", prow["12MMax"] > 29 && prow["12MMax"] <= 30 + 1e-9 && near(prow["12MMin"], 0, 1e-6), `${prow["12MMax"]} / ${prow["12MMin"]}`);
  check("last value = the yield itself", near(prow.lastClose, yieldV[N - 1]));
}

console.log("\n── §3.2 Event Returns on a yield (client kernel, level) ──");
{
  // Events on the first March trading day each year: +21 bars ≈ the March rise so far.
  const dateToIdx = new Map(DATES.map((d, i) => [d, i] as [string, number]));
  const ev = [...marchDays.values()].map((ix) => DATES[ix[0]]);
  const row: any = { eventCount: 0, avg: {}, winRate: {}, median: {} };
  // Client units: the yield ×100 (getMetricSeries multiplies decimal-percent metrics) → scale 100.
  const mv = metricView("Dividend Yield");
  check("metricView(Dividend Yield).spec.scale = 100 (client-loaded ×100 units)", mv.spec.scale === 100 && mv.unit === "bp");
  const clientMap = new Map<number, number>(); yieldV.forEach((v, i) => clientMap.set(i, v * 100));
  fillEventStats(row, clientMap, ev, DATES, dateToIdx, [-5, 1, 5, 21], { mode: "level", scale: mv.spec.scale });
  check("event count = years", row.eventCount === marchDays.size);
  check("+1D ≈ one March step (≈ 1.4bp)", row.avg[1] > 1.2 && row.avg[1] < 1.7, `${row.avg[1]}`);
  check("+21D ≈ 21 steps (≈ +30bp)", row.avg[21] > 25 && row.avg[21] <= 30 + 1e-9, `${row.avg[21]}`);
  check("−5D = past → event: only the event day's own March step (≈ 1.4bp)", row.avg[-5] > 1.2 && row.avg[-5] < 1.7, `${row.avg[-5]}`);
  check("win rate +21D = 100%", row.winRate[21] === 100);
  // Same events in % mode stay % changes.
  const rp: any = { eventCount: 0, avg: {}, winRate: {}, median: {} };
  fillEventStats(rp, clientMap, ev, DATES, dateToIdx, [21]);
  check("price/% kernel unchanged shape: +21D ≈ +7% on a 4% yield", rp.avg[21] > 6 && rp.avg[21] < 7.6, `${rp.avg[21]}`);
}

console.log("\n── Paths engine in level mode ──");
{
  const c = Float64Array.from(yieldV, (v) => v * 100); // client units (points)
  const ch = { mode: "level" as const, scale: 100 };
  const md = monthDetail(DATES, c, 3, 22, ch)!;
  check("March path ends ≈ +30bp (mean)", near(md.mean[md.mean.length - 1], 30, 1e-6), `${md.mean[md.mean.length - 1]}`);
  const ms = monthSpark(DATES, c, ch);
  const marSeg = ms.segments.find((s) => s.key === "Mar")!, aprSeg = ms.segments.find((s) => s.key === "Apr")!;
  check("monthly sparkline adds segments: Mar final +30, Apr −30, year path back to ≈ 0", near(marSeg.final, 30, 1e-6) && near(aprSeg.final, -30, 1e-6) && near(ms.path[ms.path.length - 1], 0, 1e-6), `${ms.path[ms.path.length - 1]}`);
  const qs = quarterSpark(DATES, c, ch);
  // The mean includes this year's open quarter too (as the table): Q2/Q3/Q4 2025 are complete, Q4 open.
  check("quarterly sparkline = the table's Q1 / Q2 (bp)", near(qs.segments[0].final, 30, 1e-6) && qs.segments[1].final! < -27 && qs.segments[1].final! >= -30 - 1e-9, `${qs.segments[0].final} / ${qs.segments[1].final}`);
  const ps = periodsSpark(DATES, c, 64, undefined, ch)!;
  check("periods sparkline 12M final ≈ 0bp", near(ps.finals["12M"], 0, 1e-6));
  // A spread that goes negative: level paths keep values ≤ 0 (price would drop them).
  const neg = Float64Array.from(DATES, (_d, i) => -1 + i * 0.001);
  check("level path on a ≤ 0 series", near(perfReturnIdx(neg, 0, 100, { mode: "level", scale: 100 }), 10, 1e-9));
  const ev = eventDetail(DATES, c, [...marchDays.values()].map((ix) => DATES[ix[0]]), 21, 63, ch)!;
  check("event path day 0 = 0, +21 ≈ +30bp", ev.mean[21] === 0 && ev.mean[42] > 25 && ev.mean[42] <= 30 + 1e-9, `${ev.mean[42]}`);
  // Composites (basket metric bars): dense bars, level.
  const bars = DATES.map((d, i) => ({ date: d, close: c[i] }));
  const cc = Float64Array.from(bars, (b) => b.close);
  const cm = calendarDetailComposite(DATES, cc, "month", 3, 22, ch)!;
  // Composites price like the per-ticker rows (2026-11-20): Feb-end close → March end = the full +30bp.
  check("composite March path (prior month-end → March end) = +30bp", near(cm.mean[cm.mean.length - 1], 30, 1e-6), `${cm.mean[cm.mean.length - 1]}`);
  const sp = compositeSeasonalPricing(DATES, cc, ch);
  check("composite seasonal pricing in bp", near(sp.returnFor("2015-02-27", "2015-03-31"), 30, 1e-6), `${sp.returnFor("2015-02-27", "2015-03-31")}`);
  const live = seasonalSparkLive(DATES, c, "03-01", 31, 40, ch);
  // Mar 1 → Apr 1: a weekend Mar 1 starts on Feb's last bar, a weekday Apr 1 carries April's first step.
  check("seasonal sparkline (level) ends ≈ +28bp (March rise less part of an April step)", !!live && live.mean[live.mean.length - 1] > 26 && live.mean[live.mean.length - 1] <= 30 + 1e-9, `${live?.mean[live.mean.length - 1]}`);
  const ms2 = monthSparkComposite(DATES, cc, ch);
  check("composite monthly sparkline adds segments", near(ms2.path[0], 0) && ms2.segments.length === 12);
}

console.log("\n── Basket / pair handling ──");
{
  // Basket rows on a metric = the basket's weighted-average metric bars priced with the same rules
  // (composite paths above; regime worker rows here). Pairs stay price only (excluded on a metric run).
  const tlKnown: KnownPoint[] = [];
  for (let i = 0; i < N; i++) tlKnown.push({ at: DATES[i], time: DATES[i], value: Math.floor(i / 130) % 2 === 0 ? 4 : 2 });
  const spec = normalizeSpec({ driver: "DGS10", mode: "level", hi: 3, lo: 3, confirmDays: 0 });
  const c = new Array<number>(N).fill(0);
  // Outcome (points): rises 1bp a day only while the 10Y reads ≥ 3.
  let lvl = 4;
  const lab0 = labelDates(DATES, regimeTimeline(tlKnown, spec, DATES[N - 1]));
  for (let i = 0; i < N; i++) { if (i > 0 && lab0[i - 1] === 0) lvl += 0.01; c[i] = lvl; }
  const out = computeRegimeRows({ known: tlKnown, spec, end: DATES[N - 1], items: [{ key: "BASKET", dates: DATES, closes: c }], change: { mode: "level", scale: 100 } });
  const r = out.BASKET;
  check("basket regime row (worker, level): state-0 per year ≈ +252bp", near(r.s0Ann, 252, 1e-6), `${r.s0Ann}`);
  check("basket regime row: state-1 ≈ 0bp, gap ≈ +252bp", near(r.s1Ann, 0, 1e-6) && near(r.spread, 252, 1e-6), `${r.s1Ann} / ${r.spread}`);
  const rp = computeRegimeRows({ known: tlKnown, spec, end: DATES[N - 1], items: [{ key: "BASKET", dates: DATES, closes: c }] });
  check("same bars on price rules compound % (not bp)", rp.BASKET.s0Ann! > 5 && rp.BASKET.s0Ann! < 70 && !near(rp.BASKET.s0Ann, 252, 1), `${rp.BASKET.s0Ann}`);
  // Pair rows: price only for now — PerfFamily / Regimes leave them out of a metric run (UI note).
  // The worker rule is the same for any composite: no `change` = the old % arithmetic.
  check("composite rows without a change rule keep price rules", same(rp, computeRegimeRows({ known: tlKnown, spec, end: DATES[N - 1], items: [{ key: "BASKET", dates: DATES, closes: c }], change: null })));
}

console.log("\n── Group-call kernels in level mode ──");
{
  // 8 names: names 0–3 rise +20bp more than the rest every March (level excess bars).
  const barsBy: Record<string, { date: string; close: number }[]> = {};
  const r = rng(7);
  for (let k = 0; k < 8; k++) {
    let v = 1;
    barsBy[`N${k}`] = DATES.map((d, i) => { if (i > 0) v += (d.slice(5, 7) === "03" && k < 4 ? 0.2 / 21.5 : 0) + 0.002 * gauss(r); return { date: d, close: v }; });
  }
  const lv = { mode: "level" as const, scale: 100 };
  const sc = monthlyScores(barsBy, 3, 5, 2026, lv);
  check("monthly scores (level): March leaders ≈ +20bp, laggards ≈ 0", (sc.get("N0") ?? 0) > 15 && Math.abs(sc.get("N7") ?? 9) < 5, `${sc.get("N0")} / ${sc.get("N7")}`);
  const rg = monthlyGroupRange(barsBy, ["N0", "N1", "N2", "N3"], 3, lv);
  check("monthly group range (level) centred ≈ +20bp", !!rg && rg.mid > 15 && rg.mid < 25, `${rg?.mid}`);
  const mo = momentumScores(barsBy, 63, "2025-04-01", lv);
  check("momentum scores (level) in bp", Number.isFinite(mo.get("N0")!) && (mo.get("N0")! - mo.get("N7")!) > 10, `${mo.get("N0")} vs ${mo.get("N7")}`);
  check("momentum group range (level) runs", !!momentumGroupRange(barsBy, ["N0", "N1", "N2"], 63, lv));
  const evBy: Record<string, string[]> = {}; for (const t of Object.keys(barsBy)) evBy[t] = [...marchDays.values()].map((ix) => DATES[ix[0]]);
  const es = eventScores(barsBy, evBy, 21, 4, undefined, lv);
  check("event scores (level): +21D after March 1st ≈ +19bp on leaders", (es.get("N0") ?? 0) > 14, `${es.get("N0")}`);
  check("event reaction (level) = (b − a) × scale", near(eventReaction(barsBy.N0, DATES[100], 5, lv), (barsBy.N0[105].close - barsBy.N0[100].close) * 100, 1e-9));
  const tl = { start: DATES[0], state: Int8Array.from({ length: Date.parse(DATES[N - 1]) / 864e5 - Date.parse(DATES[0]) / 864e5 + 1 }, (_v, i) => (Math.floor(i / 180) % 2)), names: ["A", "B"], valid: [0, 1] };
  const rs = regimeScores(barsBy, tl, 0, undefined, 126, lv);
  check("regime scores (level) are per-year bp", rs.size === 8 && [...rs.values()].every(Number.isFinite));
  check("regime group range (level) runs", !!regimeGroupRange(barsBy, tl, ["N0", "N1", "N2"], 0, 21, lv));
}

console.log("\n── §3.4 Regimes, outcome in level mode ──");
{
  // Driver: a synthetic 10Y alternating ≥ 3% / < 3% every ~130 trading days (two states).
  const known: KnownPoint[] = DATES.map((d, i) => ({ at: d, time: d, value: Math.floor(i / 130) % 2 === 0 ? 4 : 2 }));
  const spec = normalizeSpec({ driver: "DGS10", mode: "level", hi: 3, lo: 3, confirmDays: 0 });
  const tl = regimeTimeline(known, spec, DATES[N - 1]);
  const lab = labelDates(DATES, tl);
  const st = statesForReturns(lab);
  check("two-state regime timeline", tl.valid.length === 2 && lab.some((s) => s === 0) && lab.some((s) => s === 1));
  // Outcome: a yield in points (Short Interest%-style) rising 1bp a day ONLY in regime A, plus noise.
  const r = rng(11);
  const closes = new Float64Array(N);
  let v = 3;
  for (let i = 0; i < N; i++) { if (i > 0) v += (lab[i - 1] === 0 ? 0.01 : 0) + 0.004 * gauss(r); closes[i] = v; }
  const oc = { mode: "level" as const, scale: 100 };
  const ret = dailyReturns(closes, oc);
  check("level daily returns = Δ × scale / 100", near(ret[5], ((closes[5] - closes[4]) * 100) / 100, 1e-12));
  const rsL = regimeStats(ret, st, null, { nStates: tl.nStates, change: oc });
  check("regime A per-year ≈ +252bp", rsL.abs[0].ann! > 200 && rsL.abs[0].ann! < 300, `${rsL.abs[0].ann}`);
  check("regime B per-year ≈ 0bp", Math.abs(rsL.abs[1].ann!) < 50, `${rsL.abs[1].ann}`);
  check("gap > 0 in bp (≈ +252)", rsL.spread! > 200 && rsL.spread! < 300, `${rsL.spread}`);
  check("avg month in A ≈ +21bp (sum of 21 daily changes)", rsL.abs[0].avgBlock! > 15 && rsL.abs[0].avgBlock! < 27, `${rsL.abs[0].avgBlock}`);
  check("% months up in A ≈ 100", rsL.abs[0].winBlock! > 90);
  check("luck odds run in level mode and are small", rsL.luck !== null && rsL.luck < 0.1, `${rsL.luck}`);
  // Values ≤ 0 are kept in level mode (a spread through zero).
  const shifted = Float64Array.from(closes, (x) => x - 4);
  const rsS = regimeStats(dailyReturns(shifted, oc), st, null, { nStates: tl.nStates, change: oc });
  check("a series crossing zero gives the same level stats", near(rsS.spread, rsL.spread!, 1e-6));
  const af = afterStats(closes, lab, null, tl.nStates, oc);
  check("after-start +1M in A ≈ +21bp", af.abs[0][1].avg! > 14 && af.abs[0][1].avg! < 28, `${af.abs[0][1].avg}`);
  check("after-start gap +1M > 0", (flattenAfter(af).asp21 ?? 0) > 10);
  const course = regimeCourseAll(closes, null, lab, lab[N - 1], oc);
  check("course of today's spell runs in level mode", Object.keys(course).length === AFTER_H.length);
  const rk = rankToday(ret, lab, 0, tl.nStates);
  check("rank avg in A ≈ +21bp", rk.avg! > 15 && rk.avg! < 27, `${rk.avg}`);
  const ep = episodePaths(DATES, Array.from(closes), lab, 0, "A", 21, 126, oc);
  check("episode paths (level) rebased at 0 and rising", ep.mean[21] === 0 && ep.mean[21 + 63] > 40, `${ep.mean[21 + 63]}`);
  // Sensitivity grid on the level outcome.
  const sg = sensitivityGrid(known, spec, DATES[N - 1], [{ dates: DATES, ret, excess: null }], 0, oc);
  const curCell = sg.cells.find((c) => c.current);
  check("sensitivity grid (level): current cell gap ≈ +252bp", !!curCell && curCell.medSpread! > 200 && curCell.medSpread! < 300, `${curCell?.medSpread}`);
  // Validate: 12 names whose regime-A drift differs and persists → the rank works in level mode.
  const series: Float64Array[] = [];
  for (let k = 0; k < 12; k++) {
    const rr = rng(100 + k);
    const cc = new Float64Array(N); let x = 2;
    for (let i = 0; i < N; i++) { if (i > 0) x += (lab[i - 1] === 0 ? 0.002 * k : -0.002 * k) + 0.004 * gauss(rr); cc[i] = x; }
    series.push(dailyReturns(cc, oc));
  }
  const vr = validateRegimeRank(DATES, series, series, lab, tl.nStates, { horizons: [21], shifts: 3 });
  check("Validate runs in level mode with a positive rank corr.", vr.real[0].icMean !== null && vr.real[0].icMean > 0.3, `IC ${vr.real[0].icMean?.toFixed(2)} t ${vr.real[0].icT?.toFixed(1)}`);
  check("Validate top − bottom spread in bp (finite, positive)", vr.real[0].lsMean !== null && vr.real[0].lsMean > 0, `${vr.real[0].lsMean}`);
  const ex = peerExcess(series, series.map(() => "G"));
  check("vs-subind excess on level changes", ex[0] !== null && Number.isFinite(ex[0]![500]));
}

console.log("\n── Headers follow the unit; price headers unchanged ──");
{
  const dyCtx = swCtxOf(metricView("Dividend Yield"));
  check("price: '1M %', '1M high %'", periodCol("1M", "end").header === "1M %" && periodCol("1M", "max").header === "1M high %");
  check("yield: '1M (bp)', '1M high (bp)'", periodCol("1M", "end", dyCtx).header === "1M (bp)" && periodCol("1M", "max", dyCtx).header === "1M high (bp)");
  check("price quarter headers", quarterCol("Q1", "avg").header === "Q1 avg %" && quarterCol("Q1", "rel").header === "Q1 vs subind (pp)" && quarterCol("Q1", "relMed").header === "Q1 median yr vs subind (pp)");
  check("yield quarter headers", quarterCol("Q1", "avg", dyCtx).header === "Q1 avg (bp)" && quarterCol("Q1", "rel", dyCtx).header === "Q1 vs subind (bp)");
  check("price monthly hit header '+3%'", monthCol("Jan", "hit", 3).header === "Jan % yrs touched +3%" && monthCol("Jan", "avg", 3).header === "Jan avg %");
  check("yield monthly hit header '+25bp'", monthCol("Mar", "hit", 25, dyCtx).header === "Mar % yrs touched +25bp" && touchLabel(25, dyCtx) === "+25bp");
  check("P/FFO (% change) keeps '%'", periodCol("3M", "end", swCtxOf(metricView("P/FFO FY2"))).header === "3M %");
  check("price event headers", eventCol("+1W", 5, "avg").header === "Avg 1W after %" && eventCol("-1M", -21, "median").header === "Median 1M before %");
  check("yield event header", eventCol("+1W", 5, "avg", dyCtx).header === "Avg 1W after (bp)");
  check("price static columns unchanged", lastCloseCol() === LAST_CLOSE_COL && yearsCol() === YEARS_COL && lastCloseCol(dyCtx).header === "Last value");
  const base = { after: false, h: "1M", rel: false };
  check("price regime headers", regimeStatHeader("Ann", base) === "Annualised %" && regimeStatHeader("Avg", base) === "Avg month in state %" && gapHeader(base) === "Gap (pp/yr)"
    && regimeStatHeader("Avg", { ...base, after: true }) === "Avg 1M after start %" && gapHeader({ ...base, after: true }) === "Gap after 1M (pp)" && regimeStatHeader("Edge", { ...base, after: true }).endsWith("(pp)"));
  const lvlCtx = { ...base, metric: "Dividend Yield", unit: "bp" as const };
  check("level regime headers", regimeStatHeader("Ann", lvlCtx) === "Per year (bp)" && regimeStatHeader("Avg", lvlCtx) === "Avg month in state (bp)" && gapHeader(lvlCtx) === "Gap (bp/yr)" && gapHeader({ ...lvlCtx, after: true }) === "Gap after 1M (bp)");
  check("rank avg header: price unchanged, metric in bp", rankAvgCol() === RANK_AVG && rankAvgCol({ metric: "Dividend Yield", unit: "bp" }).header === "Avg month in today's state (bp)");
}

// ════ Price bit-identical vs verbatim copies of the old code ════
console.log("\n── Price unchanged (verbatim old code) ──");

// shared/perfPaths (before M2)
const OLD = (() => {
  const fwd = (c: Float64Array, i: number, n = 20) => { for (let k = Math.max(0, i); k <= Math.min(c.length - 1, i + n); k++) if (Number.isFinite(c[k])) return k; return -1; };
  const back = (c: Float64Array, i: number, n = 20) => { for (let k = Math.min(c.length - 1, i); k >= Math.max(0, i - n); k--) if (Number.isFinite(c[k])) return k; return -1; };
  function perfReturnIdx(c: Float64Array, fromIdx: number, toIdx: number): number | null {
    const s = fwd(c, fromIdx), e = back(c, toIdx);
    if (s < 0 || e < 0 || c[s] === 0) return null;
    return ((c[e] - c[s]) / c[s]) * 100;
  }
  function cumPath(c: Float64Array, fromIdx: number, toIdx: number): number[] | null {
    const s = fwd(c, fromIdx), fin = perfReturnIdx(c, fromIdx, toIdx);
    if (s < 0 || fin === null || toIdx < s) return null;
    const out: number[] = []; let last = c[s];
    for (let i = s; i <= toIdx; i++) { if (Number.isFinite(c[i])) last = c[i]; out.push(((last - c[s]) / c[s]) * 100); }
    out[out.length - 1] = fin;
    return out;
  }
  function findIdx(dates: readonly string[], target: string): number {
    let lo = 0, hi = dates.length - 1, best = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= target) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    return best;
  }
  function eventIndex(dates: readonly string[], dateToIdx: Map<string, number>, c: Float64Array, ed: string): number {
    let ei = dateToIdx.get(ed);
    if (ei === undefined) {
      const f = findIdx(dates, ed); if (f < 0) return -1;
      ei = f; if (dates[f] < ed && f + 1 < dates.length) ei = f + 1;
    }
    for (let i = ei; i <= Math.min(ei + 3, dates.length - 1); i++) if (Number.isFinite(c[i])) return i;
    return -1;
  }
  function eventDetail(dates: readonly string[], c: Float64Array, eventDates: readonly string[], pre = 21, post = 63) {
    const dateToIdx = new Map(dates.map((d, i) => [d, i] as [string, number]));
    const inst: any[] = [];
    for (const ed of eventDates) {
      const ei = eventIndex(dates, dateToIdx, c, ed); if (ei < 0) continue;
      const base = c[ei]; if (!base) continue;
      const pts: number[] = [];
      for (let k = -pre; k <= post; k++) {
        if (k === 0) { pts.push(0); continue; }
        let v = NaN;
        if (k > 0) {
          const fi = ei + k;
          if (fi < dates.length) for (let i = fi; i >= Math.max(fi - 3, ei + 1); i--) if (Number.isFinite(c[i])) { v = (c[i] / base - 1) * 100; break; }
        } else {
          const pi = ei + k;
          if (pi >= 0) for (let i = pi; i <= Math.min(pi + 3, ei - 1); i++) if (Number.isFinite(c[i])) { v = (c[i] / base - 1) * 100; break; }
        }
        pts.push(v);
      }
      const lastFinite = [...pts].reverse().find((v) => Number.isFinite(v)) ?? 0;
      inst.push({ label: dates[ei], points: pts, final: lastFinite, live: !Number.isFinite(pts[pts.length - 1]) });
    }
    if (!inst.length) return null;
    return { title: "Around the event", xLabels: Array.from({ length: pre + post + 1 }, (_, i) => `${i - pre >= 0 ? "+" : ""}${i - pre}d`), zeroIndex: pre, instances: inst, mean: meanPath(inst.map((i) => i.points)) };
  }
  function denseCum(c: Float64Array, from: number, to: number): number[] | null {
    if (from < 0 || to <= from || to >= c.length || !(c[from] > 0) || !(c[to] > 0)) return null;
    const out: number[] = []; let last = c[from];
    for (let i = from; i <= to; i++) { if (Number.isFinite(c[i]) && c[i] > 0) last = c[i]; out.push((last / c[from] - 1) * 100); }
    out[out.length - 1] = (c[to] / c[from] - 1) * 100;
    return out;
  }
  function chain(segs: Array<{ key: string; mean: number[] | null }>, n: number) {
    const path: number[] = [0]; const raw: Array<{ key: string; final: number | null; from: number; to: number }> = [];
    let level = 1;
    for (const s of segs) {
      const from = path.length - 1;
      if (s.mean) {
        for (let k = 1; k < s.mean.length; k++) path.push((level * (1 + s.mean[k] / 100) - 1) * 100);
        level *= 1 + s.mean[s.mean.length - 1] / 100;
      } else {
        for (let k = 1; k < n; k++) path.push((level - 1) * 100);
      }
      raw.push({ key: s.key, final: s.mean ? s.mean[s.mean.length - 1] : null, from, to: path.length - 1 });
    }
    const L = Math.max(1, path.length - 1);
    return { path, segments: raw.map((g) => ({ ...g, from: g.from / L, to: g.to / L })) };
  }
  return { perfReturnIdx, cumPath, eventDetail, denseCum, chain };
})();
{
  const r = rng(3);
  let p = 50;
  const c = Float64Array.from(DATES, (_d, i) => { p *= 1 + 0.012 * gauss(r); return i % 37 === 5 ? NaN : p; });
  let ok = true;
  for (let k = 0; k < 400; k++) {
    const a = Math.floor(r() * (N - 300)), b = a + 1 + Math.floor(r() * 250);
    if (!same(perfReturnIdx(c, a, b), OLD.perfReturnIdx(c, a, b)) || !same(cumPath(c, a, b), OLD.cumPath(c, a, b))) { ok = false; break; }
  }
  check("perfReturnIdx / cumPath (price) = old", ok);
  const evs = DATES.filter((_d, i) => i % 61 === 3);
  check("eventDetail (price) = old", same(eventDetail(DATES, c, evs), OLD.eventDetail(DATES, c, evs)));
  check("monthSpark (price) = old chain", same(monthSpark(DATES, c), OLD.chain(PERF_MONTHS.map((k, i) => ({ key: k, mean: monthDetail(DATES, c, i + 1, 6)?.mean ?? null })), 6)));
  check("quarterSpark (price) = old chain", same(quarterSpark(DATES, c), OLD.chain([1, 2, 3, 4].map((q) => ({ key: `Q${q}`, mean: quarterDetail(DATES, c, q, 12)?.mean ?? null })), 12)));
  const dense = Float64Array.from(DATES, (_d, i) => 100 + Math.sin(i / 30) * 10 + i * 0.01);
  const cm = calendarDetailComposite(DATES, dense, "month", 5, 22)!;
  // Rebuild via the old denseCum on the same runs.
  const runs: { i: number; j: number; key: string }[] = [];
  for (let i = 0; i < DATES.length;) { const k = DATES[i].slice(0, 7); let j = i; while (j + 1 < DATES.length && DATES[j + 1].slice(0, 7) === k) j++; runs.push({ key: k, i, j }); i = j + 1; }
  // Same denseCum; each month now starts at the PREVIOUS month's last bar (deliberate, 2026-11-20).
  const oldMay = runs.filter((x) => +x.key.slice(5, 7) === 5 && x.i >= 1).map((x) => OLD.denseCum(dense, x.i - 1, x.j)).filter(Boolean).map((p) => resample(p!, 22));
  check("composite month detail (price) = old denseCum from the prior month-end", same(cm.mean, meanPath(oldMay)));
  const pc = periodDetailComposite(DATES, dense, "3M")!;
  check("composite period detail (price) ends on the old denseCum final", near(pc.mean[pc.mean.length - 1], OLD.denseCum(dense, DATES.length - 1 - pc.mean.length + 1, DATES.length - 1)!.slice(-1)[0], 1e-12));
  check("serverSeasonalPricing (price) = perfReturnIdx", same(serverSeasonalPricing(DATES, c).returnFor("2015-03-02", "2015-04-01"), (() => { const si = DATES.findIndex((d) => d > "2015-03-02") - 1, ei = DATES.findIndex((d) => d > "2015-04-01") - 1; return OLD.perfReturnIdx(c, si, ei); })()));
  check("periodsSpark / periodsSparkComposite (price) unchanged by an explicit pct rule", same(periodsSpark(DATES, c), periodsSpark(DATES, c, 64, undefined, { mode: "pct", scale: 1 })) && same(periodsSparkComposite(DATES, dense), periodsSparkComposite(DATES, dense, 64, undefined, { mode: "pct", scale: 1 })));
  check("periodDetail (price) unchanged by an explicit pct rule", same(periodDetail(DATES, c, "6M"), periodDetail(DATES, c, "6M", undefined, { mode: "pct", scale: 1 })));
}

// shared/macroRegimes (before M2): dailyReturns, statsFor/regimeStats (compound), afterStats, regimeCourseAll
const OLDR = (() => {
  const BLOCK = 21, MIN_DAYS = 126;
  function median(a: number[]): number | null { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function statsFor(ret: Float64Array, st: Int8Array, compound: boolean, nStates: number): StateStats[] {
    const n = ret.length;
    const out: StateStats[] = [];
    for (let s = 0; s < nStates; s++) {
      let days = 0, sumLog = 0, sum = 0, episodes = 0;
      const blocks: number[] = [];
      let blkAcc = compound ? 1 : 0, blkN = 0, prev = -2;
      for (let i = 0; i < n; i++) {
        const r = ret[i];
        if (!Number.isFinite(r)) continue;
        const cur = st[i];
        if (cur !== s) { if (prev === s) { blkAcc = compound ? 1 : 0; blkN = 0; } prev = cur; continue; }
        if (prev !== s) episodes++;
        prev = cur;
        days++;
        if (compound) { sumLog += Math.log1p(r); blkAcc *= 1 + r; } else { sum += r; blkAcc += r; }
        blkN++;
        if (blkN === BLOCK) { blocks.push(compound ? (blkAcc - 1) * 100 : blkAcc * 100); blkAcc = compound ? 1 : 0; blkN = 0; }
      }
      const ann = days >= MIN_DAYS ? (compound ? (Math.exp((sumLog * 252) / days) - 1) * 100 : (sum / days) * 252 * 100) : null;
      out.push({ days, episodes, ann, avgBlock: blocks.length ? blocks.reduce((a, b) => a + b, 0) / blocks.length : null, medBlock: median(blocks), winBlock: blocks.length ? (blocks.filter((b) => b > 0).length / blocks.length) * 100 : null, blocks: blocks.length });
    }
    return out;
  }
  function dailyReturns(closes: ArrayLike<number>): Float64Array {
    const out = new Float64Array(closes.length).fill(NaN);
    for (let i = 1; i < closes.length; i++) { const a = closes[i - 1], b = closes[i]; if (a > 0 && b > 0) out[i] = b / a - 1; }
    return out;
  }
  const fwdAbs = (c: ArrayLike<number>, i: number, h: number) => (i + h < c.length && c[i] > 0 && c[i + h] > 0 ? (c[i + h] / c[i] - 1) * 100 : NaN);
  function fwdRel(ex: Float64Array, i: number, h: number): number { if (i + h >= ex.length) return NaN; let s = 0, k = 0; for (let j = i + 1; j <= i + h; j++) if (Number.isFinite(ex[j])) { s += ex[j]; k++; } return k >= 0.8 * h ? s * 100 : NaN; }
  function afterCells(fwd: (i: number, h: number) => number, n: number, starts: number[][]) {
    const baseAvg = AFTER_H.map((h) => { let s = 0, k = 0; for (let i = 0; i < n; i++) { const v = fwd(i, h); if (Number.isFinite(v)) { s += v; k++; } } return k ? s / k : null; });
    return starts.map((idx) => AFTER_H.map((h, hi) => {
      const v = idx.map((i) => fwd(i, h)).filter(Number.isFinite);
      const avg = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
      return { n: v.length, avg, med: median(v), win: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null, edge: avg !== null && baseAvg[hi] !== null ? avg - baseAvg[hi]! : null };
    }));
  }
  function afterStats(closes: ArrayLike<number>, lab: Int8Array, excess: Float64Array | null, nStates: number) {
    const starts = Array.from({ length: nStates }, (_, s) => stateStarts(lab, s));
    return { starts: starts.map((x) => x.length), abs: afterCells((i, h) => fwdAbs(closes, i, h), closes.length, starts), rel: excess ? afterCells((i, h) => fwdRel(excess, i, h), excess.length, starts) : null };
  }
  function regimeCourseAll(closes: ArrayLike<number>, excess: Float64Array | null, lab: Int8Array, state: number) {
    const out: Record<number, any> = {};
    const last = lab.length - 1;
    if (state < 0 || last < 1 || lab[last] !== state) return out;
    let i0 = last;
    while (i0 > 0 && lab[i0 - 1] === state) i0--;
    if (i0 === 0 || lab[i0 - 1] < 0) return out;
    const d = last - i0;
    const starts = stateStarts(lab, state).filter((j) => j !== i0);
    const fAbs = (j: number, k: number) => (j + k <= last && closes[j] > 0 && closes[j + k] > 0 ? (closes[j + k] / closes[j] - 1) * 100 : NaN);
    const fRel = (j: number, k: number) => { if (!excess || j + k > last) return NaN; let s = 0, c = 0; for (let q = j + 1; q <= j + k; q++) if (Number.isFinite(excess[q])) { s += excess[q]; c++; } return c >= 0.8 * k ? s * 100 : NaN; };
    const build = (f: (j: number, k: number) => number, H: number, compound: boolean) => {
      if (d < 1 || d >= H) return null;
      const vals = starts.filter((j) => j + H <= last).map((j) => ({ so: f(j, d), fin: f(j, H) })).filter((v) => Number.isFinite(v.so) && Number.isFinite(v.fin));
      const soFar = f(i0, d);
      if (!vals.length || !Number.isFinite(soFar)) return null;
      const meanFin = vals.reduce((a, v) => a + v.fin, 0) / vals.length;
      const dir: 1 | -1 = meanFin < 0 ? -1 : 1;
      const against = dir * soFar < 0;
      const restOf = (v: { so: number; fin: number }) => (compound ? ((1 + v.fin / 100) / (1 + v.so / 100) - 1) * 100 : v.fin - v.so);
      const ag = vals.filter((v) => dir * v.so < 0), on = vals.filter((v) => dir * v.so >= 0);
      const comp = against ? ag : on;
      const deep = vals.filter((v) => (against ? dir * v.so <= dir * soFar : dir * v.so >= dir * soFar));
      const fin = (v: { fin: number }) => dir * v.fin > 0;
      const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
      const rest = comp.map(restOf);
      return { day: d, days: H, soFar, against, n: vals.length, dir, nAgainst: ag.length, recovered: ag.filter(fin).length, nOnTrack: on.length, held: on.filter(fin).length, restMean: mean(rest), restMedian: median(rest), nDeep: deep.length, deepFinished: deep.filter(fin).length, deepRestMean: mean(deep.map(restOf)) };
    };
    for (const H of AFTER_H) out[H] = { abs: build(fAbs, H, true), rel: excess ? build(fRel, H, false) : null };
    return out;
  }
  return { statsFor, dailyReturns, afterStats, regimeCourseAll };
})();
{
  const known: KnownPoint[] = DATES.map((d, i) => ({ at: d, time: d, value: 3 + Math.sin(i / 90) }));
  const spec = normalizeSpec({ driver: "DGS10", mode: "direction", lookbackDays: 91, band: 25 });
  const tl = regimeTimeline(known, spec, DATES[N - 1]);
  const lab = labelDates(DATES, tl);
  const st = statesForReturns(lab);
  const r = rng(5);
  let p = 40;
  const closes = Float64Array.from(DATES, (_d, i) => { p *= 1 + 0.011 * gauss(r); return i % 53 === 7 ? NaN : p; });
  const ret = dailyReturns(closes);
  check("dailyReturns (price) = old", same(Array.from(ret), Array.from(OLDR.dailyReturns(closes))));
  const rsNew: RegimeStats = regimeStats(ret, st, null, { nStates: tl.nStates, luck: true });
  check("regimeStats abs (price, compound) = old statsFor", same(rsNew.abs, OLDR.statsFor(ret, st, true, tl.nStates)));
  const others = Array.from({ length: 6 }, (_v, k) => { const rr = rng(50 + k); let q = 30; return dailyReturns(Float64Array.from(DATES, () => { q *= 1 + 0.01 * gauss(rr); return q; })); });
  const ex = peerExcess([ret, ...others], Array(7).fill("G"))[0]!;
  const rsEx = regimeStats(ret, st, ex, { nStates: tl.nStates });
  check("regimeStats rel (price) = old statsFor (sum)", same(rsEx.rel, OLDR.statsFor(ex, st, false, tl.nStates)));
  check("regimeStats explicit pct rule = default", same(flattenStats(regimeStats(ret, st, ex, { nStates: tl.nStates, change: { mode: "pct", scale: 1 } })), flattenStats(rsEx)));
  check("afterStats (price) = old", same(afterStats(closes, lab, ex, tl.nStates), OLDR.afterStats(closes, lab, ex, tl.nStates)));
  check("regimeCourseAll (price) = old", same(regimeCourseAll(closes, ex, lab, lab[N - 1]), OLDR.regimeCourseAll(closes, ex, lab, lab[N - 1])));
  const rows = computeRegimeRows({ known, spec, end: DATES[N - 1], items: [{ key: "X", dates: DATES, closes: Array.from(closes) }] });
  const rowsPct = computeRegimeRows({ known, spec, end: DATES[N - 1], items: [{ key: "X", dates: DATES, closes: Array.from(closes) }], change: { mode: "pct", scale: 1 } });
  check("computeRegimeRows (price) unchanged by a pct rule", same(rows, rowsPct));
  const sg0 = sensitivityGrid(known, spec, DATES[N - 1], [{ dates: DATES, ret, excess: null }], 0);
  const sg1 = sensitivityGrid(known, spec, DATES[N - 1], [{ dates: DATES, ret, excess: null }], 0, undefined);
  check("sensitivityGrid (price) unchanged", same(sg0, sg1));
}

// client/src/lib/perfGroupScores (before M2): chg / momentum / stateMean
{
  const oldChg = (b: { close: number }[], i0: number, i1: number) => { if (i0 < 0 || i1 >= b.length || i1 <= i0) return null; const a = b[i0].close, c = b[i1].close; return a > 0 && c > 0 ? (c / a - 1) * 100 : null; };
  const barsBy: Record<string, { date: string; close: number }[]> = {};
  for (let k = 0; k < 7; k++) { const r = rng(900 + k); let v = 1; barsBy[`P${k}`] = DATES.map((d) => { v *= 1 + 0.01 * gauss(r); return { date: d, close: v }; }); }
  const mo = momentumScores(barsBy, 63);
  check("momentumScores (price) = old chg", Object.entries(barsBy).every(([t, b]) => same(mo.get(t), oldChg(b, b.length - 1 - 63, b.length - 1) ?? undefined)));
  const tl = { start: DATES[0], state: Int8Array.from({ length: 6000 }, (_v, i) => (Math.floor(i / 200) % 2)), names: ["A", "B"], valid: [0, 1] };
  const dayMs = (iso: string) => Date.parse(iso + "T00:00:00Z");
  const stAt = (iso: string) => { const i = Math.round((dayMs(iso) - dayMs(tl.start)) / 86400000); return i >= 0 && i < tl.state.length ? tl.state[i] : -1; };
  const oldStateMean = (b: { date: string; close: number }[], state: number) => { let s = 0, n = 0; for (let i = 1; i < b.length; i++) { if (stAt(b[i - 1].date) !== state) continue; const a = b[i - 1].close, c = b[i].close; if (a > 0 && c > 0) { s += c / a - 1; n++; } } return n >= 126 ? (s / n) * 252 * 100 : null; };
  const rs = regimeScores(barsBy, tl, 0);
  check("regimeScores (price) = old stateMean", Object.entries(barsBy).every(([t, b]) => same(rs.get(t), oldStateMean(b, 0) ?? undefined)));
  check("eventReaction (price) = old chg", same(eventReaction(barsBy.P0, DATES[500], 21), oldChg(barsBy.P0, 500, 521)));
  check("monthlyScores (price) unchanged by an explicit pct rule", same([...monthlyScores(barsBy, 4)], [...monthlyScores(barsBy, 4, 5, new Date().getFullYear(), { mode: "pct", scale: 1 })]));
  const evBy: Record<string, string[]> = {}; for (const t of Object.keys(barsBy)) evBy[t] = DATES.filter((_d, i) => i % 63 === 10);
  check("eventScores (price) unchanged by an explicit pct rule", same([...eventScores(barsBy, evBy, 5)], [...eventScores(barsBy, evBy, 5, 4, undefined, { mode: "pct", scale: 1 })]));
}

// client event stats (moved from dataService fillEventStats, before M2)
{
  function oldFillEventStats(row: any, closeMap: Map<number, number>, eventDates: string[], dates: string[], dateToIdx: Map<string, number>, windowsToUse: readonly number[]): void {
    const findDateIdx = (ds: string[], target: string) => { let lo = 0, hi = ds.length - 1; let best = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ds[mid] <= target) { best = mid; lo = mid + 1; } else hi = mid - 1; } return best; };
    const windowReturns: Record<number, number[]> = {};
    for (const w of windowsToUse) windowReturns[w] = [];
    let counted = 0;
    for (const ed of eventDates) {
      let eventIdx = dateToIdx.get(ed);
      if (eventIdx === undefined) { const found = findDateIdx(dates, ed); if (found < 0) continue; eventIdx = found; if (dates[found] < ed && found + 1 < dates.length) eventIdx = found + 1; }
      let eventClose: number | undefined;
      for (let i = eventIdx; i <= Math.min(eventIdx + 3, dates.length - 1); i++) { if (closeMap.has(i)) { eventClose = closeMap.get(i)!; eventIdx = i; break; } }
      if (eventClose === undefined) continue;
      counted++;
      for (const w of windowsToUse) {
        if (w > 0) {
          const futureIdx = eventIdx + w;
          if (futureIdx >= dates.length) continue;
          let futureClose: number | undefined;
          for (let i = futureIdx; i >= Math.max(futureIdx - 3, eventIdx + 1); i--) { if (closeMap.has(i)) { futureClose = closeMap.get(i)!; break; } }
          if (futureClose !== undefined && eventClose !== 0) windowReturns[w].push(((futureClose - eventClose) / eventClose) * 100);
        } else {
          const pastIdx = eventIdx + w;
          if (pastIdx < 0) continue;
          let pastClose: number | undefined;
          for (let i = pastIdx; i <= Math.min(pastIdx + 3, eventIdx - 1); i++) { if (closeMap.has(i)) { pastClose = closeMap.get(i)!; break; } }
          if (pastClose !== undefined && pastClose !== 0) windowReturns[w].push(((eventClose - pastClose) / pastClose) * 100);
        }
      }
    }
    row.eventCount = counted;
    for (const w of windowsToUse) {
      const arr = windowReturns[w];
      if (arr.length === 0) continue;
      row.avg[w] = arr.reduce((s, v) => s + v, 0) / arr.length;
      row.winRate[w] = (arr.filter((v) => v > 0).length / arr.length) * 100;
      const sorted = [...arr].sort((a, b) => a - b);
      row.median[w] = sorted.length % 2 === 0 ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2 : sorted[Math.floor(sorted.length / 2)];
    }
  }
  const r = rng(77);
  let p = 20;
  const m = new Map<number, number>(); DATES.forEach((_d, i) => { p *= 1 + 0.01 * gauss(r); if (i % 29 !== 4) m.set(i, p); });
  const dIdx = new Map(DATES.map((d, i) => [d, i] as [string, number]));
  const evs = [...DATES.filter((_d, i) => i % 71 === 9), "2013-07-06", "2019-12-25"];
  const W = [-21, -10, -5, -1, 1, 5, 10, 21, 63];
  const a: any = { eventCount: 0, avg: {}, winRate: {}, median: {} }, b: any = { eventCount: 0, avg: {}, winRate: {}, median: {} };
  fillEventStats(a, m, evs, DATES, dIdx, W);
  oldFillEventStats(b, m, evs, DATES, dIdx, W);
  check("event window stats (price) = old dataService fillEventStats", same(a, b));
}

console.log(fails ? `\n${fails} FAILED` : "\nall M2 checks passed");
process.exit(fails ? 1 : 0);
