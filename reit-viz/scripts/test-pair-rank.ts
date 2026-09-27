// Golden-vector tests for the Pair Rank kernel. Run: npx tsx scripts/test-pair-rank.ts
import {
  JUDGES, JUDGE_PRESETS, scoreSeries, buildPanel, scorePairChunk, assembleMatrix, aggregate, orderByScore,
  triangleCensus, orderConflicts, pairAt, pairCount, alignedLogRatio, weekKey, applyOverrides, nameStats,
  type VerdictMatrix, type ChunkResult,
  monthEndIndices, scorePairsAtDates, walkForwardEval, spearman, quantileSpread, alignPanelTo,
} from "../client/src/lib/pairRank";

let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log("  ok   " + msg);
  else { failures++; console.log("  FAIL " + msg); }
}

// Deterministic PRNG (mulberry32)
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r: () => number) { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function randomWalk(n: number, seed: number, drift = 0, vol = 0.01, meanRev = 0): Float64Array {
  const r = rng(seed); const x = new Float64Array(n); x[0] = 0;
  for (let i = 1; i < n; i++) x[i] = x[i - 1] * (1 - meanRev) + drift + vol * gauss(r);
  return x;
}

console.log("1. judge antisymmetry: score(-x) = -score(x)");
for (const j of JUDGES) {
  let worst = 0; let confMismatch = 0;
  for (let t = 0; t < 40; t++) {
    const x = randomWalk(700, 1000 + t, (t % 3 - 1) * 0.001, 0.01, t % 4 === 0 ? 0.02 : 0);
    const neg = x.map((v) => -v);
    const a = j.score(x, j.defaults), b = j.score(neg, j.defaults);
    worst = Math.max(worst, Math.abs(a.s + b.s));
    confMismatch = Math.max(confMismatch, Math.abs(a.conf - b.conf));
  }
  check(worst < 1e-9 && confMismatch < 1e-9, `${j.id}: max |s(x)+s(-x)| = ${worst.toExponential(2)}, conf Δ = ${confMismatch.toExponential(2)}`);
}
// Composite with flipped signs too.
{
  const specs = JUDGE_PRESETS.flatMap((p) => p.specs);
  let worst = 0;
  for (let t = 0; t < 20; t++) {
    const x = randomWalk(700, 5000 + t, 0.0005, 0.012);
    const a = scoreSeries(x, specs), b = scoreSeries(x.map((v) => -v), specs);
    worst = Math.max(worst, Math.abs(a.s + b.s), ...a.parts.map((p, i) => Math.abs(p + b.parts[i])));
  }
  check(worst < 1e-9, `composite of all preset judges antisymmetric (max ${worst.toExponential(2)})`);
}

console.log("2. pairAt / assembleMatrix round-trip");
{
  const n = 9; const P = pairCount(n);
  check(P === 36, `pairCount(9) = ${P}`);
  let p = 0; let ok = true;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const [a, b] = pairAt(n, p++); if (a !== i || b !== j) ok = false; }
  check(ok, "pairAt enumerates i<j in canonical order");
  // Fake chunk results where s(p) = p+1, chunked unevenly.
  const chunks: ChunkResult[] = [];
  const bounds = [0, 7, 8, 20, 36];
  for (let c = 0; c < bounds.length - 1; c++) {
    const start = bounds[c], end = bounds[c + 1];
    const s = new Float32Array(end - start), conf = new Float32Array(end - start).fill(1);
    for (let q = 0; q < end - start; q++) s[q] = (start + q + 1) / 100;
    chunks.push({ start, s, conf, parts: new Float32Array(0), whys: [], bars: new Int32Array(end - start) });
  }
  const m = assembleMatrix(n, chunks);
  let anti = true; let filled = true; p = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    p++;
    if (Math.abs(m.s[i * n + j] - p / 100) > 1e-6) filled = false;
    if (m.s[i * n + j] !== -m.s[j * n + i]) anti = false;
  }
  check(filled && anti, "matrix assembled from uneven chunks is complete and antisymmetric");
}

console.log("3. weekly alignment");
{
  const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-09", "2026-01-12", "2026-01-13", "2026-01-20"];
  const a = Float64Array.from([1, 2, 3, 4, 5, 6, 7]), b = Float64Array.from([0, 0, NaN, 0, 0, 0, 0]);
  const daily = alignedLogRatio(a, b, null);
  const weekly = alignedLogRatio(a, b, Int32Array.from(dates, weekKey));
  check(daily.length === 6, `daily drops the NaN bar (${daily.length} bars)`);
  check(weekly.length === 3 && weekly[0] === 4 && weekly[1] === 6 && weekly[2] === 7, `weekly keeps last obs per week: [${Array.from(weekly)}]`);
  check(weekKey("2026-01-05") === weekKey("2026-01-09") && weekKey("2026-01-09") !== weekKey("2026-01-12"), "weekKey Monday-start weeks");
}

console.log("4. planted order recovered by every aggregation (trend preset)");
{
  const n = 14; const T = 800; const r = rng(42);
  const legs = Array.from({ length: n }, (_, i) => `T${String(i).padStart(2, "0")}`);
  const strength = legs.map(() => gauss(r) * 0.0012); // latent daily drift
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => {
    const w = randomWalk(T, 100 + i, strength[i], 0.012);
    closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) })));
  });
  const panel = buildPanel(legs, closes);
  check(panel.dates.length === T && panel.series.every((s) => s.every(Number.isFinite)), "panel built dense");
  const preset = JUDGE_PRESETS.find((p) => p.id === "trend")!;
  const P = pairCount(n);
  const chunks: ChunkResult[] = [];
  for (let start = 0; start < P; start += 17) chunks.push(scorePairChunk({ dates: panel.dates, series: panel.series, specs: preset.specs, start, end: Math.min(P, start + 17), n, minBars: 126, freq: "daily" }));
  const m = assembleMatrix(n, chunks);
  const truth = strength.map((_, i) => i).sort((a, b) => strength[b] - strength[a]);
  const spearman = (order: number[]) => {
    const ra = new Array(n), rb = new Array(n);
    truth.forEach((idx, k) => { ra[idx] = k; }); order.forEach((idx, k) => { rb[idx] = k; });
    let d2 = 0; for (let i = 0; i < n; i++) d2 += (ra[i] - rb[i]) ** 2;
    return 1 - 6 * d2 / (n * (n * n - 1));
  };
  for (const method of ["mean", "copeland", "bt"] as const) {
    const sc = aggregate(m, method, preset.tau, preset.confMin);
    const order = orderByScore(sc, legs);
    const rho = spearman(order);
    check(rho > 0.8, `${method}: Spearman vs planted drift = ${rho.toFixed(3)}`);
  }
  const sc = aggregate(m, "mean", preset.tau, preset.confMin);
  const order = orderByScore(sc, legs);
  const census = triangleCensus(m, preset.tau, preset.confMin);
  check(census.triples === (n * (n - 1) * (n - 2)) / 6, `census enumerates C(n,3) = ${census.triples} triples`);
  check(census.consistency > 0.85, `trend judge on drifting walks is mostly transitive (consistency ${(census.consistency * 100).toFixed(1)}%)`);
  const conflicts = orderConflicts(m, order, preset.tau, preset.confMin);
  check(conflicts.every((c) => c.s > 0), `conflicts oriented chart-winner-first (${conflicts.length} overruled pairs)`);
  const stats = nameStats(m, order, preset.tau, preset.confMin, sc);
  check(stats.every((st) => st.wins + st.losses + st.neutral === n - 1), "per-name W/L/N sums to n−1");
  check(stats[order[0]].wins >= stats[order[n - 1]].wins, "top-ranked name has ≥ wins than bottom-ranked");
  // Weekly run also works and is antisymmetric.
  const wk = assembleMatrix(n, [scorePairChunk({ dates: panel.dates, series: panel.series, specs: preset.specs, start: 0, end: P, n, minBars: 60, freq: "weekly" })]);
  let anti = true; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (wk.s[i * n + j] !== -wk.s[j * n + i]) anti = false;
  check(anti, "weekly-frequency matrix antisymmetric");
}

console.log("5. rock–paper–scissors is detected as a cycle; overrides break it");
{
  const legs = ["A", "B", "C"]; const n = 3;
  const s = new Float32Array(9), conf = new Float32Array(9).fill(1);
  const set = (i: number, j: number, v: number) => { s[i * n + j] = v; s[j * n + i] = -v; };
  set(0, 1, 0.8); set(1, 2, 0.7); set(2, 0, 0.6); // A▸B, B▸C, C▸A
  const m: VerdictMatrix = { n, s, conf };
  const c = triangleCensus(m, 0.1, 0.5);
  check(c.cyclic === 1 && c.decided === 1 && c.consistency === 0, `RPS: cyclic=${c.cyclic}, consistency=${c.consistency}`);
  const t = c.top[0];
  check(legs[t.a] === "A" && legs[t.b] === "B" && legs[t.c] === "C" && t.sab > 0 && t.sbc > 0 && t.sca > 0, `oriented a▸b▸c▸a = ${legs[t.a]}▸${legs[t.b]}▸${legs[t.c]}▸${legs[t.a]}`);
  // Reverse orientation (A▸C, C▸B, B▸A) must also be oriented consistently.
  const s2 = new Float32Array(9); const m2: VerdictMatrix = { n, s: s2, conf };
  const set2 = (i: number, j: number, v: number) => { s2[i * n + j] = v; s2[j * n + i] = -v; };
  set2(0, 2, 0.5); set2(2, 1, 0.5); set2(1, 0, 0.5);
  const t2 = triangleCensus(m2, 0.1, 0.5).top[0];
  check(t2.sab > 0 && t2.sbc > 0 && t2.sca > 0 && m2.s[t2.a * n + t2.b] > 0 && m2.s[t2.b * n + t2.c] > 0 && m2.s[t2.c * n + t2.a] > 0, "reverse-oriented cycle reported as a▸b▸c▸a too");
  // Trust A▸C (override) → transitive A▸B▸C.
  const fixed = applyOverrides(m, legs, [{ a: "A", b: "C", dir: 1 }]);
  const c2 = triangleCensus(fixed, 0.1, 0.5);
  check(c2.cyclic === 0 && c2.consistency === 1, "override A▸C resolves the cycle");
  const order = orderByScore(aggregate(fixed, "mean", 0.1, 0.5), legs).map((i) => legs[i]);
  check(order.join("") === "ABC", `order after override = ${order.join("▸")}`);
  // Transitive matrix has no cycles.
  const s3 = new Float32Array(9); const m3: VerdictMatrix = { n, s: s3, conf };
  const set3 = (i: number, j: number, v: number) => { s3[i * n + j] = v; s3[j * n + i] = -v; };
  set3(0, 1, 0.5); set3(1, 2, 0.5); set3(0, 2, 0.5);
  check(triangleCensus(m3, 0.1, 0.5).cyclic === 0, "transitive triangle is not cyclic");
}

console.log("6. neutral band and confidence floor");
{
  const n = 3; const s = new Float32Array(9), conf = new Float32Array(9).fill(1);
  const set = (i: number, j: number, v: number) => { s[i * n + j] = v; s[j * n + i] = -v; };
  set(0, 1, 0.05); set(1, 2, 0.5); set(0, 2, 0.5);
  conf[1 * n + 2] = conf[2 * n + 1] = 0.1;
  const m: VerdictMatrix = { n, s, conf };
  const st = nameStats(m, [0, 1, 2], 0.1, 0.5, aggregate(m, "copeland", 0.1, 0.5));
  check(st[0].neutral === 1 && st[0].wins === 1, `|s|<tau is neutral (A: W${st[0].wins} L${st[0].losses} N${st[0].neutral})`);
  check(st[1].neutral === 2, `conf<confMin is neutral (B: N${st[1].neutral})`);
}

console.log("7. walk-forward: momentum judge has positive IC on persistently drifting walks");
{
  const n = 16; const T = 1300; const r = rng(7);
  const legs = Array.from({ length: n }, (_, i) => `W${String(i).padStart(2, "0")}`);
  const strength = legs.map(() => gauss(r) * 0.0015);
  const dates: string[] = []; { const d = new Date(Date.UTC(2021, 0, 4)); while (dates.length < T) { if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } }
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 900 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const me = monthEndIndices(panel.dates);
  check(me.length >= 60 && me.every((i, k) => k === 0 || panel.dates[i].slice(0, 7) !== panel.dates[me[k - 1]].slice(0, 7)), `month-ends found: ${me.length}`);
  const endIdxs = me.filter((i) => i + 1 >= 300 && i + 63 < T).map((i) => i + 1);
  const specs = JUDGE_PRESETS.find((p) => p.id === "trend")!.specs;
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs, n, minBars: 126, freq: "daily", endIdxs });
  check(val.s.length === endIdxs.length, `as-of matrices computed for ${val.s.length} dates`);
  // As-of scoring must not peek: scoring at endIdx equals scoring the truncated panel directly.
  const k = Math.floor(endIdxs.length / 2);
  const trunc = scorePairChunk({ dates: panel.dates.slice(0, endIdxs[k]), series: panel.series.map((a) => a.slice(0, endIdxs[k])), specs, start: 0, end: pairCount(n), n, minBars: 126, freq: "daily" });
  let same = true; for (let q = 0; q < trunc.s.length; q++) if (Math.abs(trunc.s[q] - val.s[k][q]) > 1e-6) same = false;
  check(same, "as-of verdicts equal verdicts on the physically truncated panel (no look-ahead)");
  const wf = walkForwardEval(panel, val, [21, 63], "mean", 0.1, 0.5);
  const s1 = wf.summaries[0], s3 = wf.summaries[1];
  check(s1.periods >= 30 && s1.meanIc !== null && s1.meanIc > 0.1 && (s1.hitRate ?? 0) > 0.6, `1M: mean IC ${s1.meanIc?.toFixed(3)} · t ${s1.icT?.toFixed(2)} · hit ${((s1.hitRate ?? 0) * 100).toFixed(0)}% over ${s1.periods} periods`);
  check(s3.meanIc !== null && s3.meanIc > 0.1 && (s3.annSpread ?? 0) > 0, `3M: mean IC ${s3.meanIc?.toFixed(3)} · ann. Q1−Q5 spread ${((s3.annSpread ?? 0) * 100).toFixed(1)}%`);
  check(s1.cumSpread.length === wf.rows.length && wf.rows.every((row) => row.ic.length === 2), "rows carry both horizons and the cumulative path");
  // Return series override: evaluating against NEGATED prices flips every IC sign.
  const neg = walkForwardEval(panel, val, [21], "mean", 0.1, 0.5, panel.series.map((a) => a.map((v) => -v)));
  check(neg.summaries[0].meanIc !== null && Math.abs(neg.summaries[0].meanIc + (s1.meanIc ?? 0)) < 1e-9, "returnSeries override drives the forward returns");
  const re = alignPanelTo(panel.dates.slice(5, 50), panel);
  check(re[0].length === 45 && re[0][0] === panel.series[0][5], "alignPanelTo re-indexes onto another date axis");
  // Sanity of the stats helpers.
  check(Math.abs((spearman([1, 2, 3, 4], [10, 20, 30, 40]) ?? 0) - 1) < 1e-12 && Math.abs((spearman([1, 2, 3, 4], [4, 3, 2, 1]) ?? 0) + 1) < 1e-12, "spearman ±1 on monotone inputs");
  const qs = quantileSpread([5, 4, 3, 2, 1, 0, -1, -2, -3, -4], [5, 4, 3, 2, 1, 0, -1, -2, -3, -4]);
  check(qs !== null && qs.top === 4.5 && qs.bottom === -3.5 && qs.spread === 8, "quantile spread = top-20% mean − bottom-20% mean");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
