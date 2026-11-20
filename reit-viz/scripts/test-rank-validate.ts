// Golden-vector tests for the Ranking › Validate kernel. Run: npx tsx scripts/test-rank-validate.ts
import {
  buildRankPanel, forwardFill, tsZRow, xsZ, memberScoresAt, compositeOf, rebalanceIndices, assignBuckets, runRankValidate,
  DEFAULT_RV_CFG, type RankPanel, type RankValidateCfg,
} from "../client/src/lib/rankValidate";
import { crossSectionalZ, compositeZAt } from "../client/src/lib/rankingEngine";

let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log("  ok   " + msg);
  else { failures++; console.log("  FAIL " + msg); }
}
const num = (v: number | null | undefined, d = 3) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));

// Deterministic PRNG (mulberry32)
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r: () => number) { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

/** Business-day axis from 2019-01-01 (weekends skipped). */
function axis(T: number): string[] {
  const out: string[] = []; const d = new Date(Date.UTC(2019, 0, 1));
  while (out.length < T) { const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

interface Synth { panel: RankPanel; n: number; T: number }
/**
 * Synthetic panel: n random-walk closes; metric 0 = (next 21-day log return) + noise (a
 * look-ahead signal, on purpose), metric 1 = pure noise, metric 2 = −metric 0 (inverted twin).
 * `groupDrift` adds a per-group drift so the universe IC can be driven by group membership.
 */
function synth(seed: number, n = 60, T = 1300, noise = 1.5, groupDrift = 0): Synth {
  const r = rng(seed);
  const dates = axis(T);
  const tickers = Array.from({ length: n }, (_, i) => `T${String(i).padStart(2, "0")}`);
  const closes = tickers.map((_, i) => {
    const row = new Float64Array(T); let x = 0;
    const drift = groupDrift * (i % 2 === 0 ? 1 : -1);
    for (let d = 0; d < T; d++) { row[d] = Math.exp(x); x += drift + 0.012 * gauss(r); }
    return row;
  });
  const sig = tickers.map((_, i) => { const row = new Float64Array(T).fill(NaN); for (let d = 0; d + 21 < T; d++) row[d] = Math.log(closes[i][d + 21] / closes[i][d]) / 0.012 / Math.sqrt(21) + noise * gauss(r); return row; });
  const nz = tickers.map(() => { const row = new Float64Array(T); for (let d = 0; d < T; d++) row[d] = gauss(r); return row; });
  const inv = sig.map((row) => row.map((v) => -v));
  return { panel: { tickers, dates, closes, metrics: ["Signal", "Noise", "Twin"], values: [sig, nz, inv] }, n, T };
}
const baseCfg = (over: Partial<RankValidateCfg> = {}): RankValidateCfg => ({ ...DEFAULT_RV_CFG, weights: [1, 1, 1], dirs: [1, 1, 1], years: 4, ...over });

console.log("1. forwardFill caps the carry");
{
  const row = new Float64Array([1, NaN, NaN, NaN, 2, NaN]);
  forwardFill(row, 2);
  check(row[1] === 1 && row[2] === 1 && Number.isNaN(row[3]) && row[4] === 2 && row[5] === 2, `[1,1,1,NaN,2,2] ← ${Array.from(row).map((v) => (Number.isNaN(v) ? "NaN" : v)).join(",")}`);
}

console.log("2. tsZRow matches a brute-force rolling z (previous values only)");
{
  const r = rng(7); const row = new Float64Array(300); for (let d = 0; d < 300; d++) row[d] = d % 17 === 0 ? NaN : 10 + gauss(r);
  const z = tsZRow(row, 50, 20);
  let worst = 0, checked = 0;
  for (let d = 0; d < 300; d++) {
    if (!Number.isFinite(row[d])) { if (!Number.isNaN(z[d])) worst = 9; continue; }
    const prev: number[] = []; for (let j = d - 1; j >= 0 && prev.length < 50; j--) if (Number.isFinite(row[j])) prev.unshift(row[j]);
    if (prev.length < 20) { if (!Number.isNaN(z[d])) worst = 9; continue; }
    const mu = prev.reduce((s, v) => s + v, 0) / prev.length; const sd = Math.sqrt(prev.reduce((s, v) => s + (v - mu) ** 2, 0) / (prev.length - 1));
    worst = Math.max(worst, Math.abs(z[d] - (row[d] - mu) / sd)); checked++;
  }
  check(worst < 1e-9 && checked > 200, `max |Δz| ${worst.toExponential(1)} over ${checked} bars`);
  const ze = tsZRow(row, 0, 20);
  const prevAll = Array.from(row.slice(0, 299)).filter(Number.isFinite);
  const mu = prevAll.reduce((s, v) => s + v, 0) / prevAll.length; const sd = Math.sqrt(prevAll.reduce((s, v) => s + (v - mu) ** 2, 0) / (prevAll.length - 1));
  check(Math.abs(ze[299] - (row[299] - mu) / sd) < 1e-9, "expanding window (window 0) uses every previous value");
}

console.log("3. xsZ within groups");
{
  const v = [1, 2, 3, 10, 20, 30, NaN, 5];
  const g = [0, 0, 0, 1, 1, 1, 0, 2];
  const z = xsZ(v, g);
  check(Math.abs(z[0] + 1) < 1e-12 && Math.abs(z[2] - 1) < 1e-12 && Math.abs(z[3] + 1) < 1e-12, "z within each group of three = [−1, 0, 1]");
  check(Number.isNaN(z[6]) && Number.isNaN(z[7]), "missing value and a singleton group stay NaN");
}

console.log("4. buildRankPanel: off-axis stamps land on the NEXT axis date; past-axis dropped");
{
  const closes = { A: [{ time: "2024-01-02", value: 10 }, { time: "2024-01-03", value: 11 }, { time: "2024-01-05", value: 12 }] };
  const vals = { A: { M: [{ time: "2024-01-01", value: 1 }, { time: "2024-01-04", value: 2 }, { time: "2024-02-01", value: 3 }] } };
  const p = buildRankPanel(["A"], ["M"], closes, vals, [1]);
  check(p.dates.join(",") === "2024-01-02,2024-01-03,2024-01-05", `axis = ${p.dates.join(",")}`);
  check(p.values[0][0][0] === 1 && p.values[0][0][1] === 1 && p.values[0][0][2] === 2, `values = ${Array.from(p.values[0][0]).join(",")} (1 carried one bar; 01-04 → 01-05; 02-01 dropped)`);
}

console.log("5. rebalanceIndices: latest usable month-end included, every-3 steps back from it");
{
  const dates = axis(600);
  const all = rebalanceIndices(dates, 1, 20, 0, 21);
  const ends = all.map((i) => dates[i].slice(0, 7));
  const lastUsable = Math.max(...Array.from({ length: 600 }, (_, i) => i).filter((i) => i + 21 < 600 && (i === 599 || dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7))));
  check(new Set(ends).size === ends.length && all[all.length - 1] === lastUsable, `monthly: ${all.length} rebalances, last ${dates[all[all.length - 1]]} (= last month-end with a 1M forward window)`);
  const q = rebalanceIndices(dates, 3, 20, 0, 21);
  check(q[q.length - 1] === all[all.length - 1] && q[q.length - 2] === all[all.length - 4], "quarterly keeps the latest month-end and steps 3 back");
  check(rebalanceIndices(dates, 1, 1, 0, 21).length === 12, "years=1 → 12 monthly rebalances");
}

console.log("6. Table parity: α = 1, universe scope ⇒ kernel composite = rankingEngine.compositeZAt");
{
  const { panel } = synth(11, 40, 400);
  const cfg = baseCfg({ weights: [1, 0.5, 2], dirs: [1, -1, 1] });
  const d = 250;
  const members = memberScoresAt(panel, cfg, null, d);
  const comp = compositeOf(members, cfg.weights);
  const rows = panel.tickers.map((t, i) => ({ ticker: t, values: Object.fromEntries(panel.metrics.map((m, k) => [m, Number.isFinite(panel.values[k][i][d]) ? panel.values[k][i][d] : null])) }));
  const z = crossSectionalZ(rows, panel.metrics);
  let worst = 0;
  rows.forEach((_, i) => { const ref = compositeZAt(z, i, panel.metrics, { Signal: 1, Noise: 0.5, Twin: 2 }, { Noise: -1 }); worst = Math.max(worst, Math.abs((ref ?? NaN) - comp[i])); });
  check(worst < 1e-9, `max |Δ composite| ${worst.toExponential(1)} over ${rows.length} names`);
}

console.log("7. walk-forward on a planted signal: member separation, fit, OOS");
let baseRes: ReturnType<typeof runRankValidate>;
{
  const { panel } = synth(21);
  const cfg = baseCfg();
  const t0 = Date.now();
  baseRes = runRankValidate(panel, cfg);
  const ms = Date.now() - t0;
  const s1 = baseRes.summaries[0];
  const [sig, nz, twin] = baseRes.byMember.map((m) => m.summaries[0].icMean ?? NaN);
  console.log(`     ${baseRes.rows.length} rebalances in ${ms} ms · composite 1M IC ${num(s1.icMean)} (t ${num(s1.icT, 1)}) · members ${num(sig)} / ${num(nz)} / ${num(twin)}`);
  check(baseRes.rows.length >= 40, `${baseRes.rows.length} monthly rebalances (≥ 40)`);
  check(sig > 0.3 && Math.abs(nz) < 0.1 && twin < -0.3, "by member: signal > 0.3, noise ≈ 0, twin < −0.3");
  check(Math.abs(s1.icMean ?? 1) < 0.1, "signal + twin cancel in the equal-weight composite (IC ≈ 0) — the point of the fit");
  const f = baseRes.fit!;
  check(!!f && f.weights[0] > 0.8 && f.weights[1] < 0.2 && f.weights[2] > 0.8, `fit weights ${f?.weights.map((w) => num(w, 2)).join(" / ")}: signal ≈ 1, noise ≈ 0, twin ≈ 1`);
  check(f.signs[0] === 1 && f.signs[2] === -1, `fit signs ${f.signs.join(" / ")}: twin proposed flipped`);
  check((f.oosT ?? 0) > 3 && (f.oosIc ?? 0) > 0.3, `fit OOS IC ${num(f.oosIc)} (t ${num(f.oosT, 1)}, ${f.oosPeriods} periods) is significant`);
  check(baseRes.buckets.length === 4 * 5 && baseRes.equity.length >= 30, `${baseRes.buckets.length} bucket stats, ${baseRes.equity.length} equity points`);
  // Apply the proposal → the composite now carries the signal.
  const applied = runRankValidate(panel, baseCfg({ weights: f.weights, dirs: f.signs.map((s, k) => (s * cfg.dirs[k]) as 1 | -1) }));
  const a1 = applied.summaries[0];
  check((a1.icMean ?? 0) > 0.3 && (a1.icT ?? 0) > 5 && (a1.lsMean ?? 0) > 0, `applied: 1M IC ${num(a1.icMean)} (t ${num(a1.icT, 1)}), Q1−Q5 ${num(a1.lsMean, 4)}`);
  const b1 = applied.buckets.filter((b) => b.h === 21);
  check(b1[0].mean > b1[4].mean, `applied: bucket 1 mean ${num(b1[0].mean, 4)} > bucket 5 mean ${num(b1[4].mean, 4)}`);
  check(applied.equity[applied.equity.length - 1].ls > 1, `applied: L−S equity ends at ${num(applied.equity[applied.equity.length - 1].ls, 2)}×`);
  check(!!applied.latest && applied.latest.scores.length === 60, "latest cross-section scored for every name");
}

console.log("8. invariants: sign flip negates every IC and swaps Q1 ↔ Q5; weight scaling is a no-op");
{
  const { panel } = synth(21);
  const cfg = baseCfg({ weights: [1, 0.5, 0.25] });
  const a = runRankValidate(panel, cfg);
  const b = runRankValidate(panel, { ...cfg, dirs: [-1, -1, -1] });
  const c = runRankValidate(panel, { ...cfg, weights: [3, 1.5, 0.75] });
  let worstIc = 0, worstLs = 0, worstScale = 0;
  a.rows.forEach((r, k) => r.ic.forEach((v, h) => {
    const bv = b.rows[k].ic[h], cv = c.rows[k].ic[h];
    if (v != null && bv != null) worstIc = Math.max(worstIc, Math.abs(v + bv));
    if (v != null && cv != null) worstScale = Math.max(worstScale, Math.abs(v - cv));
    const l = r.ls[h], bl = b.rows[k].ls[h]; if (l != null && bl != null) worstLs = Math.max(worstLs, Math.abs(l + bl));
  }));
  check(worstIc < 1e-12, `sign flip: max |IC + IC'| ${worstIc.toExponential(1)}`);
  check(worstLs < 1e-12, `sign flip: max |LS + LS'| ${worstLs.toExponential(1)}`);
  check(worstScale < 1e-12, `weights ×3: max |ΔIC| ${worstScale.toExponential(1)}`);
}

console.log("9. within-group scope removes a group drift that drives the universe IC");
{
  const { panel } = synth(31, 60, 1300, 1.5, 0.0025);
  // Metric = group indicator + a little noise (nothing else) — pure drift exposure.
  const r = rng(5);
  const ind = panel.tickers.map((_, i) => { const row = new Float64Array(panel.dates.length); for (let d = 0; d < row.length; d++) row[d] = (i % 2 === 0 ? 1 : -1) + 0.3 * gauss(r); return row; });
  const p2: RankPanel = { ...panel, metrics: ["Group"], values: [ind] };
  const uni = runRankValidate(p2, baseCfg({ weights: [1], dirs: [1] }));
  const groups = panel.tickers.map((_, i) => i % 2);
  const within = runRankValidate(p2, baseCfg({ weights: [1], dirs: [1], groups }));
  const u = uni.summaries[1], w = within.summaries[1];
  console.log(`     universe 3M IC ${num(u.icMean)} (t ${num(u.icT, 1)}) · within 3M IC ${num(w.icMean)} (t ${num(w.icT, 1)})`);
  check((u.icMean ?? 0) > 0.3, "universe IC is driven by the drift");
  check(Math.abs(w.icMean ?? 1) < 0.1, "within-group IC ≈ 0 (returns demeaned by group, z within group)");
  check(within.cfg.groups === 2, "result reports the group count");
}

console.log("10. quadrant with two predictive members: 'both good' beats the rest");
{
  const { panel } = synth(41);
  const p2: RankPanel = { ...panel, metrics: ["Signal", "Twin"], values: [panel.values[0], panel.values[2]] };
  const res = runRankValidate(p2, baseCfg({ weights: [1, 1], dirs: [1, -1] }));
  const br = res.quadrant!.brMinusRest[0];
  const both = res.quadrant!.cells.find((c) => c.key === "both" && c.h === 21)!, neither = res.quadrant!.cells.find((c) => c.key === "neither" && c.h === 21)!;
  check(!!res.quadrant && (br.mean ?? 0) > 0 && (br.t ?? 0) > 3, `both-good − rest ${num(br.mean, 4)} (t ${num(br.t, 1)}, ${br.n} dates)`);
  check(both.mean > neither.mean, `cell means: both ${num(both.mean, 4)} > neither ${num(neither.mean, 4)}`);
  check(runRankValidate(panel, baseCfg()).quadrant === null, "no quadrant with three members");
}

console.log("11. time-series blend (α < 1) runs and warms up; pure noise is flagged");
{
  const { panel } = synth(51, 40, 900);
  const res = runRankValidate(panel, baseCfg({ alpha: 0.5, tsWindow: 252, tsMinBars: 60, years: 2 }));
  check(res.rows.length >= 12 && res.rows.every((r) => r.idx >= 60), `${res.rows.length} rebalances, all after the TS warm-up`);
  const noiseOnly: RankPanel = { ...panel, metrics: ["Noise", "Noise2"], values: [panel.values[1], panel.values[1].map((row) => row.map((v) => -v * 0.5 + 1))] };
  const nr = runRankValidate(noiseOnly, baseCfg({ weights: [1, 1], dirs: [1, 1], years: 3 }));
  check(Math.abs(nr.summaries[0].icT ?? 0) < 2.5 && Math.abs(nr.fit?.oosT ?? 0) < 2.5, `noise: composite t ${num(nr.summaries[0].icT, 1)}, fit OOS t ${num(nr.fit?.oosT, 1)} — nothing significant`);
}

console.log("12. assignBuckets: descending, balanced, unscored = −1");
{
  const b = assignBuckets([5, NaN, 1, 4, 2, 3], 5);
  check(b.join(",") === "0,-1,4,1,3,2", `buckets ${b.join(",")}`);
}

console.log("weekly rebalance (frequency plan F3 low)");
{
  const { panel } = synth(21);
  const wk = rebalanceIndices(panel.dates, 1, 2, 0, 5, "weekly");
  const isWeekEnd = (i: number) => i === panel.dates.length - 1 || new Date(panel.dates[i + 1] + "T00:00:00Z").getUTCDay() < new Date(panel.dates[i] + "T00:00:00Z").getUTCDay() || (Date.parse(panel.dates[i + 1]) - Date.parse(panel.dates[i])) / 864e5 > 3;
  check(wk.length === 104 && wk.every(isWeekEnd), `weekly: ${wk.length} week-end rebalances over 2 years, each a week's last trading day`);
  const r = runRankValidate(panel, baseCfg({ cadence: "weekly", years: 2 }));
  check(r.labels.join(",") === "1W,2W,1M,3M" && r.rows.length >= 100, `weekly cadence: horizons ${r.labels.join(" / ")}, ${r.rows.length} rebalances`);
  const m = runRankValidate(panel, baseCfg({ years: 2 }));
  check(m.labels.join(",") === "1M,3M,6M,12M" && m.rows.length <= 26, "monthly default unchanged");
  // The composite cancels by design (signal + twin); the planted member must show at 1M on both cadences.
  const sigW = r.byMember[0].summaries[2].icMean ?? NaN, sigM = m.byMember[0].summaries[0].icMean ?? NaN;
  check(sigW > 0.3 && sigM > 0.3, `planted signal member: weekly-rebalance 1M IC ${sigW.toFixed(3)}, monthly ${sigM.toFixed(3)}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall rank-validate golden tests passed");
process.exit(failures ? 1 : 0);
