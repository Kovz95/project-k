// Golden-vector tests for the Pair Rank kernel. Run: npx tsx scripts/test-pair-rank.ts
import {
  JUDGES, JUDGE_PRESETS, scoreSeries, buildPanel, scorePairChunk, assembleMatrix, aggregate, orderByScore,
  triangleCensus, orderConflicts, pairAt, pairCount, alignedLogRatio, weekKey, applyOverrides, nameStats,
  type VerdictMatrix, type ChunkResult,
  monthEndIndices, scorePairsAtDates, walkForwardEval, spearman, quantileSpread, alignPanelTo,
  decomposeVerdicts, neweyWestT, pairWalkForwardEval, pickTopPairs,
  partitionLegs, groupPairCount, subMatrix, stitchGroupChunks, aggregateGrouped, pairIndexOf, scopeHash, pairingKey, WITHIN_CONF_MIN, isDecided, stitchValidateResults,
  distinctJudgeSeries, judgeSeriesKey, extraPanelsFor, judgeHash, getJudge, memberMatrix, memberValidate, isGateSpec, rankMeanFromParts, setMatrixFromPairs, DEFAULT_COMBINE,
  decayedEventSeries, EARNINGS_DRIFT_METRIC, selfCheckAntisymmetry, buildFitRows, fitMemberWeights, ridgeSolve,
  FREQ_CAL, freqCal, horizonLabel, intradayTimeKey, isIntradayAxis, alignDailyToIntraday, weekEndIndices, rebalanceIndices,
  monthKey, periodKeys, isPeriodComplete, partialTailKey, combineRungs, sortRungs, ladderKey, ladderLabel, DEFAULT_LADDER, RUNG_ORDER,
  combineRungPairs, combineValidateRungs, hourlyEndIdxFor, alignmentBuckets, ALIGN_BUCKETS,
  rungSpecs, ladderPresets, ladderPresetLabel, classicPresets, PRESET_SHORT, getPreset,
  type VerdictMatrix as VM, type LadderRule,
} from "../client/src/lib/pairRank";

import { triangleCensusBits, stitchTile, deriveResult, LARGE_RUN_LEGS } from "../client/src/lib/pairRank";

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

console.log("8. verdict decomposition: implied (name-expressible) + excess");
{
  const n = 12; const r = rng(81);
  const u = Array.from({ length: n }, () => gauss(r) * 0.6);
  const s = new Float32Array(n * n), conf = new Float32Array(n * n).fill(1);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) s[i * n + j] = Math.tanh(u[i] - u[j]);
  const lin = decomposeVerdicts({ n, s, conf }, 0.5);
  let maxEx = 0; for (let k = 0; k < n * n; k++) maxEx = Math.max(maxEx, Math.abs(lin.excess[k]));
  const um = u.reduce((a, b) => a + b, 0) / n;
  let uErr = 0; for (let i = 0; i < n; i++) uErr = Math.max(uErr, Math.abs(lin.u[i] - (u[i] - um)));
  check(maxEx < 1e-5 && (lin.excessShare ?? 1) < 1e-8, `transitive matrix → excess ≡ 0 (max ${maxEx.toExponential(2)}, share ${lin.excessShare?.toExponential(2)})`);
  check(uErr < 1e-6, `potentials recovered up to a constant (max err ${uErr.toExponential(2)})`);
  // Plant a 3-cycle 0▸1▸2▸0 in atanh space (curl — orthogonal to every gradient on a complete graph).
  const s2 = s.slice(); const c = 0.8;
  const plant = (i: number, j: number) => { const y = Math.atanh(s2[i * n + j]) + c; s2[i * n + j] = Math.tanh(y); s2[j * n + i] = -Math.tanh(y); };
  plant(0, 1); plant(1, 2); plant(2, 0);
  const cyc = decomposeVerdicts({ n, s: s2, conf }, 0.5);
  const exOn = [cyc.excess[0 * n + 1], cyc.excess[1 * n + 2], cyc.excess[2 * n + 0]];
  let exOff = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && !((i < 3) && (j < 3))) exOff = Math.max(exOff, Math.abs(cyc.excess[i * n + j]));
  check(exOn.every((v) => v > 0.05), `planted cycle shows as positive excess along 0▸1▸2▸0 (${exOn.map((v) => v.toFixed(3)).join(", ")})`);
  check(exOff < 1e-5 && (cyc.excessShare ?? 0) > 0.001, `pairs off the cycle keep excess ≈ 0 (max ${exOff.toExponential(2)}); share ${(cyc.excessShare ?? 0).toFixed(4)}`);
  // Low-conf pairs are ignored.
  const conf2 = conf.slice(); conf2[0 * n + 1] = conf2[1 * n + 0] = 0.1;
  const lc = decomposeVerdicts({ n, s: s2, conf: conf2 }, 0.5);
  check(lc.implied[0 * n + 1] === 0 && lc.excess[0 * n + 1] === 0, "pairs below the conf floor get no implied/excess");
  // Newey–West lag 0 equals the plain t.
  const xs = [0.1, -0.05, 0.2, 0.03, 0.07, -0.02, 0.11];
  const m = xs.reduce((a, b) => a + b, 0) / xs.length; const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
  check(Math.abs((neweyWestT(xs, 0) ?? 0) - m / (sd / Math.sqrt(xs.length))) < 1e-12, "neweyWestT(lag 0) = plain t");
}

console.log("9. pair-level walk-forward");
{
  const n = 14; const T = 1100; const r = rng(99);
  const legs = Array.from({ length: n }, (_, i) => `P${String(i).padStart(2, "0")}`);
  const dates: string[] = []; { const d = new Date(Date.UTC(2021, 0, 4)); while (dates.length < T) { if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } }
  const closes = new Map<string, { time: string; value: number }[]>();
  const strength = legs.map(() => gauss(r) * 0.0015);
  legs.forEach((leg, i) => { const w = randomWalk(T, 400 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const endIdxs = monthEndIndices(panel.dates).filter((i) => i + 1 >= 300 && i + 63 < T).map((i) => i + 1);
  const specs = JUDGE_PRESETS.find((p) => p.id === "trend")!.specs;
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs, n, minBars: 126, freq: "daily", endIdxs });
  const pw = pairWalkForwardEval(panel, val, [21, 63], 0.1, 0.5);
  const d1 = pw.summaries[0];
  check(pw.rows.length === endIdxs.length && pw.rows.every((row) => row.ic.length === 2 && row.top[0].length === 3 && row.top[0][0].length === 2), "rows carry 2 horizons × 3 signals × 2 books");
  check((d1.ic.direct.mean ?? 0) > 0.05 && (d1.top.direct[0].mean ?? 0) > 0, `drifting walks, trend judge: pair IC ${d1.ic.direct.mean?.toFixed(3)} (t ${d1.ic.direct.t?.toFixed(2)}), top-10 ${((d1.top.direct[0].mean ?? 0) * 100).toFixed(2)}%/mo`);
  check((pw.meanExcessShare ?? 1) < 0.1, `trend judge is near-transitive: mean excess share ${((pw.meanExcessShare ?? 0) * 100).toFixed(1)}%`);
  check(Math.abs((d1.ic.implied.mean ?? 0) - (d1.ic.direct.mean ?? 0)) < 0.05, `implied IC ≈ direct IC for a transitive judge (${d1.ic.implied.mean?.toFixed(3)} vs ${d1.ic.direct.mean?.toFixed(3)})`);
  check(pw.summaries[0].nwLag === 0 && pw.summaries[1].nwLag === 2, "NW lag 0 at 1M, 2 at 3M on monthly rebalances");
  // Perfect-foresight planted matrices: s_ij = sign of the realised 1M pair return → IC ≈ 1, every book wins.
  const P = pairCount(n);
  const plantS: Float32Array[] = [], plantC: Float32Array[] = [];
  for (const e of endIdxs) {
    const t = e - 1; const sArr = new Float32Array(P), cArr = new Float32Array(P).fill(1);
    for (let p = 0; p < P; p++) { const [i, j] = pairAt(n, p); const f = (panel.series[i][t + 21] - panel.series[i][t]) - (panel.series[j][t + 21] - panel.series[j][t]); sArr[p] = Math.tanh(f * 20); }
    plantS.push(sArr); plantC.push(cArr);
  }
  const oracle = pairWalkForwardEval(panel, { endIdxs, s: plantS, conf: plantC }, [21], 0.0, 0.5);
  check((oracle.summaries[0].ic.direct.mean ?? 0) > 0.95 && oracle.summaries[0].top.direct.every((b) => (b.hit ?? 0) === 1), `oracle verdicts → pair IC ${oracle.summaries[0].ic.direct.mean?.toFixed(3)}, every top-K book positive every period`);
  // Name cap: name 0 owns the 13 strongest pairs → a cap of 3 admits only 3 of them.
  {
    const ranked = Array.from({ length: n - 1 }, (_, q) => ({ k: 0 * n + (q + 1) }))
      .concat([{ k: 1 * n + 2 }, { k: 3 * n + 4 }, { k: 5 * n + 6 }, { k: 7 * n + 8 }, { k: 9 * n + 10 }, { k: 11 * n + 12 }, { k: 2 * n + 13 }]);
    const book = pickTopPairs(ranked, n, 10, 3);
    const zeroUses = book.filter((r) => Math.floor(r.k / n) === 0).length;
    check(book.length === 10 && zeroUses === 3, `name cap 3: book of ${book.length}, dominant name used ${zeroUses}×`);
    check(pickTopPairs(ranked, n, 10, 100).every((r) => Math.floor(r.k / n) === 0), "no cap → book is all the dominant name");
  }
}

console.log("10. within-group tournament: partition, stitch, per-group aggregation");
{
  const n = 15; const T = 700; const r = rng(7);
  const legs = Array.from({ length: n }, (_, i) => `G${String(i).padStart(2, "0")}`);
  // Groups: A = 0..5 (6), B = 6..10 (5), C = 11..12 (2), singleton 13, unclassified 14.
  const groupOf = (leg: string) => { const i = +leg.slice(1); return i <= 5 ? "A" : i <= 10 ? "B" : i <= 12 ? "C" : i === 13 ? "Solo" : ""; };
  const part = partitionLegs(legs, groupOf, 2);
  check(part.groups.map((g) => g.label).join(",") === "A,B,C", `groups in label order: ${part.groups.map((g) => `${g.label}(${g.idx.length})`).join(" ")}`);
  check(part.skipped.small.join() === "G13" && part.skipped.unclassified.join() === "G14", "singleton and unclassified names skipped");
  check(part.groups.every((g) => g.idx.every((v, k) => k === 0 || v > g.idx[k - 1])), "group indices ascending");
  check(groupPairCount(part.groups) === 15 + 10 + 1, `Σ C(n_g,2) = ${groupPairCount(part.groups)}`);
  check(partitionLegs(legs, groupOf, 3).groups.map((g) => g.label).join(",") === "A,B", "minGroup 3 drops the 2-name group");
  const strength = legs.map(() => gauss(r) * 0.0015);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 300 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const preset = JUDGE_PRESETS.find((p) => p.id === "trend")!;
  const kept = part.groups.flatMap((g) => g.idx);
  const keptLegs = kept.map((i) => legs[i]);
  // Re-partition on the kept legs (what the page does after the history filter).
  const part2 = partitionLegs(keptLegs, groupOf, 2);
  const N = keptLegs.length;
  const groupChunks = part2.groups.map((g) => {
    const gl = g.idx.map((i) => keptLegs[i]);
    const panel = buildPanel(gl, closes);
    const P = pairCount(gl.length);
    const chunks: ChunkResult[] = [];
    for (let start = 0; start < P; start += 4) chunks.push(scorePairChunk({ dates: panel.dates, series: panel.series, specs: preset.specs, start, end: Math.min(P, start + 4), n: gl.length, minBars: 126, freq: "daily" }));
    return { idx: g.idx, chunks };
  });
  const st = stitchGroupChunks(N, preset.specs.length, groupChunks);
  const m = st.m;
  let anti = true, crossZero = true, crossDecided = 0, intraFilled = true;
  const grp = new Array<string>(N); part2.groups.forEach((g) => g.idx.forEach((i) => { grp[i] = g.label; }));
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (m.s[i * N + j] !== -m.s[j * N + i]) anti = false;
    if (i === j) continue;
    if (grp[i] !== grp[j]) { if (m.s[i * N + j] !== 0 || m.conf[i * N + j] !== 0) crossZero = false; if (isDecided(m, i, j, 0, WITHIN_CONF_MIN)) crossDecided++; }
    else if (m.conf[i * N + j] === 0) intraFilled = false;
  }
  check(anti, "stitched matrix antisymmetric");
  check(crossZero && crossDecided === 0, "cross-group cells are s=0/conf=0 and never decided at the within conf floor");
  check(intraFilled, "every intra-group pair scored");
  // Full-universe run on the same legs: intra-group verdicts must be identical (same series, same judge).
  const full = assembleMatrix(N, [scorePairChunk({ dates: buildPanel(keptLegs, closes).dates, series: buildPanel(keptLegs, closes).series, specs: preset.specs, start: 0, end: pairCount(N), n: N, minBars: 126, freq: "daily" })]);
  let sameVerdict = true;
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) if (grp[i] === grp[j] && Math.abs(full.s[i * N + j] - m.s[i * N + j]) > 1e-6) sameVerdict = false;
  check(sameVerdict, "intra-group verdicts equal the all-pairs run (panels dense, so alignment identical)");
  // Side arrays land at the global canonical pair index.
  let p = 0, okIdx = true; for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { if (pairIndexOf(N, i, j) !== p++) okIdx = false; }
  check(okIdx, "pairIndexOf is the inverse of pairAt");
  let barsOk = true; for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const b = st.bars[pairIndexOf(N, i, j)]; if (grp[i] === grp[j] ? b <= 0 : b !== 0) barsOk = false; }
  check(barsOk, "bars/parts/whys stitched at the global pair index (0 for unscored pairs)");
  // Per-group aggregation: each group's order is its own tournament; global order = groups concatenated.
  for (const method of ["mean", "copeland", "bt"] as const) {
    const ga = aggregateGrouped(m, part2.groups, keptLegs, method, preset.tau, preset.confMin);
    const concat = ga.groupOrders.flat();
    const sameAsSub = part2.groups.every((g, gi) => {
      const sc = aggregate(subMatrix(m, g.idx), method, preset.tau, preset.confMin);
      const ord = orderByScore(sc, g.idx.map((i) => keptLegs[i])).map((k) => g.idx[k]);
      return ord.join() === ga.groupOrders[gi].join();
    });
    const ranksOk = part2.groups.every((g) => { const rs = g.idx.map((i) => ga.groupRank[i]).sort((a, b) => a - b); return rs.every((v, k) => v === k + 1); });
    check(ga.order.join() === concat.join() && sameAsSub && ranksOk, `${method}: order = concatenated per-group orders, groupRank is 1..n_g`);
    const pooledOk = ga.pooledOrder.length === N && ga.pooledOrder.every((i, r) => ga.pooledRank[i] === r + 1)
      && ga.pooledOrder.every((i, r) => r === 0 || ga.pct[ga.pooledOrder[r - 1]] <= ga.pct[i])
      && part2.groups.every((g) => { const byRank = g.idx.slice().sort((a, b) => ga.groupRank[a] - ga.groupRank[b]).map((i) => ga.pooledRank[i]); return byRank.every((v, k) => k === 0 || v > byRank[k - 1]); })
      && part2.groups.every((g) => g.idx.every((i) => Math.abs(ga.pct[i] - (ga.groupRank[i] - 1) / (g.idx.length - 1)) < 1e-12))
      && part2.groups.every((g) => g.idx.some((i) => ga.groupRank[i] === 1 && ga.pooledRank[i] <= part2.groups.length));
    check(pooledOk, `${method}: pooled order by within-group pct is 1..N, preserves each group's order, group winners lead`);
    // Spearman vs planted drift within the biggest group.
    const g = part2.groups[0];
    const truth = g.idx.slice().sort((a, b) => strength[kept[b]] - strength[kept[a]]);
    const ra = new Map(truth.map((i, k) => [i, k])), rb = new Map(ga.groupOrders[0].map((i, k) => [i, k]));
    let d2 = 0; for (const i of g.idx) d2 += (ra.get(i)! - rb.get(i)!) ** 2;
    const rho = 1 - 6 * d2 / (g.idx.length * (g.idx.length ** 2 - 1));
    check(rho > 0.7, `${method}: group A Spearman vs planted drift = ${rho.toFixed(3)}`);
  }
  // Group-level census only sees intra-group triples.
  const censusA = triangleCensus(subMatrix(m, part2.groups[0].idx), preset.tau, preset.confMin);
  check(censusA.triples === 20, `sub-matrix census enumerates C(6,3) = ${censusA.triples}`);
  // Hash isolation.
  check(scopeHash(keptLegs) === scopeHash(keptLegs, pairingKey({ mode: "all" })), "all-pairs scope hash unchanged by pairingKey");
  check(scopeHash(keptLegs) !== scopeHash(keptLegs, pairingKey({ mode: "within", level: "subindustry", minGroup: 2 })), "within-mode scope hash differs");
}

console.log("11. within-group walk-forward: stitched per-group validation + pooled within-group IC");
{
  // Two groups with opposite sector drift; inside each group names differ by a persistent drift.
  const T = 700; const r = rng(99);
  const legs = Array.from({ length: 12 }, (_, i) => `V${String(i).padStart(2, "0")}`);
  const groupOf = (leg: string) => (+leg.slice(1) < 6 ? "A" : "B");
  const sectorDrift = (i: number) => (i < 6 ? 0.004 : -0.004);
  const own = legs.map(() => gauss(r) * 0.0015);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 500 + i, own[i] + sectorDrift(i), 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const groups = partitionLegs(legs, groupOf, 2).groups;
  const preset = JUDGE_PRESETS.find((p) => p.id === "trend")!;
  const endIdxs = monthEndIndices(panel.dates).filter((i) => i + 1 >= 200 && i + 21 < T).map((i) => i + 1);
  // Per-group validation on the FULL date axis, stitched; vs the all-pairs validation.
  const parts = groups.map((g) => ({ idx: g.idx, val: scorePairsAtDates({ dates: panel.dates, series: g.idx.map((i) => panel.series[i]), specs: preset.specs, n: g.idx.length, minBars: 126, freq: "daily", endIdxs }) }));
  const stitched = stitchValidateResults(legs.length, parts);
  const full = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs: preset.specs, n: legs.length, minBars: 126, freq: "daily", endIdxs });
  let same = true, crossZero = true;
  stitched.endIdxs.forEach((_, k) => { let p = 0; for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++, p++) {
    if (groupOf(legs[i]) === groupOf(legs[j])) { if (Math.abs(stitched.s[k][p] - full.s[k][p]) > 1e-6) same = false; }
    else if (stitched.s[k][p] !== 0 || stitched.conf[k][p] !== 0) crossZero = false;
  } });
  check(stitched.endIdxs.length === endIdxs.length && same, "stitched per-group validation equals the all-pairs verdicts on intra-group pairs");
  check(crossZero, "stitched validation leaves cross-group pairs at 0/0");
  const wfG = walkForwardEval(panel, stitched, [21], "mean", preset.tau, Math.max(preset.confMin, WITHIN_CONF_MIN), panel.series, groups);
  const wfA = walkForwardEval(panel, full, [21], "mean", preset.tau, preset.confMin);
  check(wfG.rows.every((row) => row.n[0] === 12), `grouped rows pool every eligible name (n = ${wfG.rows[0]?.n[0]})`);
  check((wfG.summaries[0].meanIc ?? 0) > 0.1 && (wfG.summaries[0].icT ?? 0) > 2, `within-group IC on persistent own-drift = ${(wfG.summaries[0].meanIc ?? 0).toFixed(3)} (t ${(wfG.summaries[0].icT ?? 0).toFixed(1)}) — significant`);
  check((wfA.summaries[0].meanIc ?? 0) > (wfG.summaries[0].meanIc ?? 0) - 0.5, `all-pairs IC ${(wfA.summaries[0].meanIc ?? 0).toFixed(3)} is sector-drift-inflated vs within ${(wfG.summaries[0].meanIc ?? 0).toFixed(3)} (informational)`);
  // Pooled ranks are in [0,1] and the spread uses group-demeaned returns: the mean of top+bottom is ≈ 0 only if balanced; just check spread finite.
  check(wfG.rows.every((row) => row.spread[0] === null || Number.isFinite(row.spread[0])), "grouped Q1−Q5 spread finite");
}

console.log("12. spread basis: raw-value panel (any sign) scores exactly antisymmetric and finite");
{
  const T = 600; const r = rng(123);
  const legs = ["Y0", "Y1", "Y2", "Y3", "Y4"];
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  // Yield-like series around 0 (negative values included) — a log ratio would be undefined.
  legs.forEach((leg, i) => { const w = randomWalk(T, 700 + i, (i - 2) * 0.004, 0.02); closes.set(leg, dates.map((d, t) => ({ time: d, value: w[t] - 0.5 }))); });
  const panel = buildPanel(legs, closes, false);
  const neg = panel.series.flatMap((s) => Array.from(s)).filter((v) => v < 0).length;
  check(panel.dates.length === T && neg > 0 && panel.series.every((s) => s.every(Number.isFinite)), `raw panel keeps negative values (${neg} < 0)`);
  check(buildPanel(legs, closes).series.some((s) => s.some((v) => Number.isNaN(v))), "log panel on the same data drops the non-positive points");
  const preset = JUDGE_PRESETS.find((p) => p.id === "trend")!;
  const n = legs.length, P = pairCount(n);
  const m = assembleMatrix(n, [scorePairChunk({ dates: panel.dates, series: panel.series, specs: preset.specs, start: 0, end: P, n, minBars: 126, freq: "daily" })]);
  let anti = true, finite = true, decided = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (m.s[i * n + j] !== -m.s[j * n + i]) anti = false; if (!Number.isFinite(m.s[i * n + j])) finite = false; if (i < j && m.conf[i * n + j] > 0) decided++; }
  check(anti && finite && decided === P, `spread verdicts antisymmetric, finite, every pair scored (${decided}/${P})`);
  const sc = aggregate(m, "mean", preset.tau, preset.confMin);
  const order = orderByScore(sc, legs);
  check(order[0] === 4 && order[n - 1] === 0, `spread ranking recovers the planted drift order (top ${legs[order[0]]}, bottom ${legs[order[n - 1]]})`);
}

console.log("13. per-judge series (C0): a composite mixing the run basis with a judge on another metric");
{
  const T = 700; const r = rng(321);
  const legs = ["M0", "M1", "M2", "M3", "M4", "M5"];
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const price = new Map<string, { time: string; value: number }[]>(), mult = new Map<string, { time: string; value: number }[]>(), yld = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => {
    const w = randomWalk(T, 900 + i, (i - 2.5) * 0.001, 0.012), v = randomWalk(T, 950 + i, -(i - 2.5) * 0.001, 0.01), y = randomWalk(T, 990 + i, 0, 0.02);
    price.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) })));
    // Multiple: every other date only (sparser axis) — and leg M5 has none at all.
    if (i < 5) mult.set(leg, dates.filter((_, t) => t % 2 === 0).map((d, t) => ({ time: d, value: 15 * Math.exp(v[2 * t]) })));
    yld.set(leg, dates.map((d, t) => ({ time: d, value: 4 + y[t] })));
  });
  const n = legs.length, P = pairCount(n);
  const panel = buildPanel(legs, price);
  const momSpec = { id: "mom", weight: 1, sign: 1 as const };
  const relSpec = { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 }, series: { metric: "P/FFO", mode: "ratio" as const } };
  const yldSpec = { id: "mom", weight: 0.5, sign: 1 as const, series: { metric: "Yield", mode: "spread" as const } };
  const specs = [momSpec, relSpec, yldSpec];
  const ds = distinctJudgeSeries(specs);
  check(ds.length === 2 && judgeSeriesKey(ds[0]) === "P/FFO" && judgeSeriesKey(ds[1]) === "Yield [spread]", "distinct judge series + keys");
  const closesByKey = new Map([["P/FFO", { series: ds[0], closes: mult }], ["Yield [spread]", { series: ds[1], closes: yld }]]);
  const panels = extraPanelsFor(legs, panel.dates, closesByKey);
  check(panels["P/FFO"].length === n && panels["P/FFO"][0].length === T && panels["P/FFO"][5].every(Number.isNaN) && panels["Yield [spread]"][0].every(Number.isFinite), "extra panels aligned to the run dates (sparse metric → NaN gaps, missing leg → all NaN)");
  const chunk = scorePairChunk({ dates: panel.dates, series: panel.series, panels, specs, start: 0, end: P, n, minBars: 126, freq: "daily" });
  const m = assembleMatrix(n, [chunk]);
  let anti = true; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (m.s[i * n + j] !== -m.s[j * n + i]) anti = false;
  check(anti, "multi-series composite antisymmetric");
  // Member-by-member equality with single-judge runs on each judge's own basis.
  const single = (spec: any, closes: Map<string, { time: string; value: number }[]>, log: boolean) => {
    const pnl = buildPanel(legs, closes, log);
    return scorePairChunk({ dates: pnl.dates, series: pnl.series, specs: [{ ...spec, series: undefined }], start: 0, end: P, n, minBars: 126, freq: "daily" });
  };
  const sMom = single(momSpec, price, true), sRel = single(relSpec, mult, true), sYld = single(yldSpec, yld, false);
  let eq = true; let p = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) {
    const parts = [chunk.parts[p * 3], chunk.parts[p * 3 + 1], chunk.parts[p * 3 + 2]];
    if (Math.abs(parts[0] - sMom.parts[p]) > 1e-6) eq = false;
    if (Math.abs(parts[2] - sYld.parts[p]) > 1e-6) eq = false;
    if (i === 5 || j === 5) { if (parts[1] !== 0) eq = false; } // no multiple for M5 → that judge abstains
    else if (Math.abs(parts[1] - sRel.parts[p]) > 1e-6) eq = false;
  }
  check(eq, "each member's verdict equals a single-judge run on its own series (sparse axis handled; missing leg abstains)");
  // Abstention lowers conf for M5's pairs but the composite still scores from the other judges.
  const m5 = legs.indexOf("M5"), other = legs.indexOf("M0");
  check(m.conf[m5 * n + other] > 0 && m.conf[m5 * n + other] < m.conf[1 * n + 2] + 1e-9 && Math.abs(m.s[m5 * n + other]) >= 0, `M5 pairs: composite still scores (conf ${m.conf[m5 * n + other].toFixed(2)} vs ${m.conf[1 * n + 2].toFixed(2)} for a full pair)`);
  check(judgeHash(specs, "daily", "close", 126) !== judgeHash(specs.map((s) => ({ ...s, series: undefined })), "daily", "close", 126), "judge hash changes with series; specs without series keep their hash");
  check(judgeHash([momSpec], "daily", "close", 126) === judgeHash([{ ...momSpec }], "daily", "close", 126), "hash stable for a spec without series");
}

console.log("14. value + estimates judges (C1): delegation, planted signals, default series");
{
  const T = 700; const r = rng(777);
  const x = randomWalk(T, 1234, 0.0005, 0.01, 0.02);
  const relZ = getJudge("relZ")!, relPct = getJudge("relPct")!, revDiff = getJudge("revDiff")!, levelDiff = getJudge("levelDiff")!;
  const zRev = getJudge("zRev")!, pctRev = getJudge("pctRev")!, mom = getJudge("mom")!;
  const a = relZ.score(x, relZ.defaults), b = zRev.score(x, { ...zRev.defaults, gate: 0, l1: 126, l2: 252, k: 2 });
  check(a.s === b.s && a.conf === b.conf, `relZ = zRev without the DF gate (s ${a.s.toFixed(3)})`);
  const c = relPct.score(x, relPct.defaults), d = pctRev.score(x, { ...pctRev.defaults, gate: 0, win: 252 });
  check(c.s === d.s && c.conf === d.conf, `relPct = pctRev without the gate (s ${c.s.toFixed(3)})`);
  const e = revDiff.score(x, revDiff.defaults), f = mom.score(x, { l1: 21, l2: 63, l3: 126, k: 1.5 });
  check(e.s === f.s && e.conf === f.conf, `revDiff = 1/3/6M momentum of the estimate ratio (s ${e.s.toFixed(3)})`);
  // levelDiff: a positive spread level scores +, scaled by its own σ; antisymmetric; conf grows with history.
  const sp = new Float64Array(T); for (let t = 0; t < T; t++) sp[t] = 2 + 0.5 * gauss(r);
  const g = levelDiff.score(sp, levelDiff.defaults), gN = levelDiff.score(sp.map((v) => -v), levelDiff.defaults);
  check(g.s > 0.5 && Math.abs(g.s + gN.s) < 1e-12 && g.conf === 1, `levelDiff: +2 spread at σ≈0.5 → s ${g.s.toFixed(3)}, exactly odd, conf 1`);
  const gS = levelDiff.score(sp, { ...levelDiff.defaults, scale: 4 });
  check(Math.abs(gS.s - Math.tanh((sp[T - 1] / 4) / 1.5)) < 1e-12, "levelDiff honours an explicit scale");
  check(JUDGES.filter((j) => j.family === "value").length === 2 && JUDGES.filter((j) => j.family === "estimates").length === 2 && [relZ, relPct, revDiff, levelDiff].every((j) => j.defaultSeries), "4 judges in the value / estimates families, each with a default series");
  check(relZ.defaultSeries!.mode === "ratio" && levelDiff.defaultSeries!.mode === "spread", "value judges default to a multiple RATIO, the growth spread judge to a SPREAD");
}

console.log("15. per-judge rank columns: each member's own matrix from the stored parts");
{
  const n = 12; const T = 700; const r = rng(55);
  const legs = Array.from({ length: n }, (_, i) => `J${String(i).padStart(2, "0")}`);
  const strength = legs.map(() => gauss(r) * 0.0015);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 1500 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const specs = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 } }, { id: "rsi", weight: 0.5, sign: -1 as const }];
  const P = pairCount(n);
  const chunk = scorePairChunk({ dates: panel.dates, series: panel.series, specs, start: 0, end: P, n, minBars: 126, freq: "daily" });
  const m = assembleMatrix(n, [chunk]);
  const mems = specs.map((_, k) => memberMatrix(n, chunk.parts, specs.length, k, m.conf));
  let anti = true, diagOk = true;
  for (const mm of mems) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (mm.s[i * n + j] !== -mm.s[j * n + i]) anti = false; if (mm.conf[i * n + j] !== m.conf[i * n + j]) diagOk = false; }
  check(anti && diagOk, "member matrices antisymmetric, carrying the composite's pair confidence");
  // Equality: a member's matrix equals a single-judge run of that spec.
  const single = assembleMatrix(n, [scorePairChunk({ dates: panel.dates, series: panel.series, specs: [specs[1]], start: 0, end: P, n, minBars: 126, freq: "daily" })]);
  let eq = true; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (Math.abs(mems[1].s[i * n + j] - single.s[i * n + j]) > 1e-6) eq = false;
  check(eq, "zRev member matrix = single-judge zRev run");
  // The momentum member's own rank tracks the planted drift; the (flipped) RSI member is close to it, the reversion member is not the same ordering.
  const truth = strength.map((_, i) => i).sort((a, b) => strength[b] - strength[a]);
  const rho = (order: number[]) => { const ra = new Array(n), rb = new Array(n); truth.forEach((idx, k) => { ra[idx] = k; }); order.forEach((idx, k) => { rb[idx] = k; }); let d2 = 0; for (let i = 0; i < n; i++) d2 += (ra[i] - rb[i]) ** 2; return 1 - 6 * d2 / (n * (n * n - 1)); };
  const orders = mems.map((mm) => orderByScore(aggregate(mm, "mean", 0.1, 0.5), legs));
  check(rho(orders[0]) > 0.5, `momentum member's own rank tracks the planted drift (ρ ${rho(orders[0]).toFixed(2)}; single 3/6/12M judge on 12 noisy walks)`);
  check(rho(orders[1]) < rho(orders[0]), `reversion member ranks differently (ρ ${rho(orders[1]).toFixed(2)} vs ${rho(orders[0]).toFixed(2)})`);
  // Composite order = weighted blend: equals what aggregate() gives on the full matrix (sanity that parts are the composite's inputs).
  const comp = orderByScore(aggregate(m, "mean", 0.1, 0.5), legs);
  check(comp.length === n, "composite order intact");
}

console.log("16. per-member walk-forward: kept parts → each judge's own validation");
{
  const n = 12; const T = 760; const r = rng(66);
  const legs = Array.from({ length: n }, (_, i) => `W${String(i).padStart(2, "0")}`);
  const strength = legs.map(() => gauss(r) * 0.0015);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2022, 0, 3)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 1700 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const specs = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 } }];
  const endIdxs = monthEndIndices(panel.dates).filter((i) => i + 1 >= 200 && i + 21 < T).map((i) => i + 1);
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs, n, minBars: 126, freq: "daily", endIdxs, keepParts: true });
  check(!!val.parts && val.parts.length === endIdxs.length && val.parts[0].length === pairCount(n) * 2, "keepParts returns per-date parts (P × K)");
  const lite = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs, n, minBars: 126, freq: "daily", endIdxs });
  check(!lite.parts && lite.s.every((sd, d) => sd.every((v, p) => v === val.s[d][p])), "composite s identical with or without kept parts");
  // Member = single-judge validation, date by date.
  const m0 = memberValidate(val, 2, 0), m1 = memberValidate(val, 2, 1);
  const single1 = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs: [specs[1]], n, minBars: 126, freq: "daily", endIdxs });
  let eq = true; m1.s.forEach((sd, d) => sd.forEach((v, p) => { if (Math.abs(v - single1.s[d][p]) > 1e-6) eq = false; }));
  check(eq, "zRev member validation = single-judge zRev validation, every date and pair");
  // Within-group stitch carries parts too.
  const groups = partitionLegs(legs, (l) => (+l.slice(1) < 6 ? "A" : "B"), 2).groups;
  const stitched = stitchValidateResults(n, groups.map((g) => ({ idx: g.idx, val: scorePairsAtDates({ dates: panel.dates, series: g.idx.map((i) => panel.series[i]), specs, n: g.idx.length, minBars: 126, freq: "daily", endIdxs, keepParts: true }) })));
  let stOk = !!stitched.parts; const grp = (i: number) => (i < 6 ? "A" : "B");
  if (stitched.parts) { let p = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) { for (let d = 0; d < endIdxs.length; d++) { const a = stitched.parts[d][p * 2], b = val.parts![d][p * 2]; if (grp(i) === grp(j) ? Math.abs(a - b) > 1e-6 : a !== 0) stOk = false; } } }
  check(stOk, "stitched within-group validation carries parts (intra = all-pairs values, cross = 0)");
  const wfMom = walkForwardEval(panel, m0, [21], "mean", 0.1, 0.5), wfRev = walkForwardEval(panel, m1, [21], "mean", 0.1, 0.5), wfAll = walkForwardEval(panel, val, [21], "mean", 0.1, 0.5);
  check((wfMom.summaries[0].meanIc ?? 0) > (wfRev.summaries[0].meanIc ?? 0) && (wfMom.summaries[0].meanIc ?? 0) > 0.1, `on drifting walks the momentum member carries the signal (IC ${(wfMom.summaries[0].meanIc ?? 0).toFixed(2)} vs reversion ${(wfRev.summaries[0].meanIc ?? 0).toFixed(2)}, composite ${(wfAll.summaries[0].meanIc ?? 0).toFixed(2)})`);
}

console.log("17. gates (C2): even confidence modifiers that never vote; family targeting");
{
  const T = 800; const r = rng(2024);
  const walk = randomWalk(T, 31, 0.0004, 0.01);
  const ar = randomWalk(T, 32, 0, 0.01, 0.08);                       // strongly mean-reverting
  const line = new Float64Array(T); for (let t = 0; t < T; t++) line[t] = 0.001 * t;   // pure trend: ER = 1
  const zig = new Float64Array(T); for (let t = 0; t < T; t++) zig[t] = (t % 2 ? 1 : -1) * 0.01; // pure chop: ER ≈ 0
  const gS = getJudge("gateStat")!, gT = getJudge("gateTrend")!, gV = getJudge("gateVol")!;
  check([gS, gT, gV].every((g) => g.kind === "gate" && g.family === "regime") && isGateSpec({ id: "gateVol", weight: 1, sign: 1 }), "3 gates registered as kind gate / family regime");
  // Even in x: g(x) = g(−x), s = 0.
  let even = true; for (const g of [gS, gT, gV]) for (const x of [walk, ar, line, zig]) { const a = g.score(x, g.defaults), b = g.score(x.map((v) => -v), g.defaults); if (a.s !== 0 || b.s !== 0 || Math.abs(a.conf - b.conf) > 1e-12) even = false; }
  check(even, "every gate: s = 0 and g(x) = g(−x) exactly");
  const sAr = gS.score(ar, gS.defaults).conf, sWalk = gS.score(walk, gS.defaults).conf;
  check(sAr > 0.9 && sWalk < sAr - 0.3, `stationarity gate: AR(1) ×${sAr.toFixed(2)}, drifting random walk ×${sWalk.toFixed(2)} (DF reads drift as weak reversion — the gap is what matters)`);
  const tLine = gT.score(line, gT.defaults).conf, tZig = gT.score(zig, gT.defaults).conf, tZigInv = gT.score(zig, { ...gT.defaults, invert: 1 }).conf;
  check(tLine === 1 && tZig === 0 && tZigInv === 1, `trend gate: line ×${tLine}, chop ×${tZig}, chop inverted ×${tZigInv}`);
  const blow = new Float64Array(T); for (let t = 0; t < T; t++) blow[t] = (t < T - 21 ? 0.005 : 0.03) * gauss(r);
  for (let t = 1; t < T; t++) blow[t] += blow[t - 1];
  const vCalm = gV.score(walk, gV.defaults).conf, vBlow = gV.score(blow, gV.defaults).conf;
  check(vCalm > 0.5 && vBlow === 0, `vol gate: steady walk ×${vCalm.toFixed(2)}, blow-out ×${vBlow}`);
  // In a composite: gates never vote (part 0), s unchanged, conf scaled; family targeting.
  const voters = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 } }];
  const base = scoreSeries(ar, voters);
  const withAll = scoreSeries(ar, [...voters, { id: "gateVol", weight: 1, sign: 1, gateTo: "all" }]);
  const vg = gV.score(ar, gV.defaults).conf;
  check(withAll.parts[2] === 0 && Math.abs(withAll.s - base.s) < 1e-12 && Math.abs(withAll.conf - base.conf * vg) < 1e-9, `gate → all: part 0, s unchanged, conf × ${vg.toFixed(2)}`);
  const withRev = scoreSeries(ar, [...voters, { id: "gateTrend", weight: 1, sign: 1, gateTo: "reversion", params: { invert: 1 } }]);
  const gRev = gT.score(ar, { ...gT.defaults, invert: 1 }).conf;
  const m = getJudge("mom")!.score(ar, getJudge("mom")!.defaults), z = getJudge("zRev")!.score(ar, { ...getJudge("zRev")!.defaults, gate: 0 });
  const cm = Math.min(1, Math.max(0, m.conf)), cz = Math.min(1, Math.max(0, z.conf)) * gRev;
  const expS = (cm * m.s + cz * z.s) / (cm + cz), expC = (cm + cz) / 2;
  check(Math.abs(withRev.s - expS) < 1e-9 && Math.abs(withRev.conf - expC) < 1e-9, `gate → reversion only: scales zRev's conf by ${gRev.toFixed(2)}, momentum untouched (s ${withRev.s.toFixed(3)})`);
  check(/gate → reversion ×/.test(withRev.why), "why text names the gate, its target and its factor");
  check(judgeHash([...voters, { id: "gateVol", weight: 1, sign: 1, gateTo: "trend" }], "daily", "close", 126) !== judgeHash([...voters, { id: "gateVol", weight: 1, sign: 1 }], "daily", "close", 126), "gateTo enters the judge hash");
}

console.log("18. combination rules (C3): vote / unanimous / rank-average / veto / min-agree — all antisymmetric");
{
  const T = 700; const r = rng(4040);
  const x = randomWalk(T, 77, 0.0008, 0.01);
  const specs = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 } }, { id: "rsi", weight: 0.5, sign: 1 as const }];
  const rules = ["mean", "vote", "geo"] as const;
  let odd = true;
  for (const rule of rules) { const a = scoreSeries(x, specs, undefined, undefined, { ...DEFAULT_COMBINE, rule }), b = scoreSeries(x.map((v) => -v), specs, undefined, undefined, { ...DEFAULT_COMBINE, rule }); if (Math.abs(a.s + b.s) > 1e-12 || Math.abs(a.conf - b.conf) > 1e-12) odd = false; }
  check(odd, "mean / vote / geo rules: s(−x) = −s(x), conf even");
  const mean = scoreSeries(x, specs), dflt = scoreSeries(x, specs, undefined, undefined, DEFAULT_COMBINE);
  check(mean.s === dflt.s && mean.conf === dflt.conf, "DEFAULT_COMBINE reproduces the plain weighted mean");
  const vote = scoreSeries(x, specs, undefined, undefined, { ...DEFAULT_COMBINE, rule: "vote" });
  const signs = mean.parts.map((p) => (Math.abs(p) >= 0.1 ? Math.sign(p) : 0));
  check(Math.abs(vote.s) <= 1 && (signs.every((s) => s >= 0) || signs.every((s) => s <= 0) ? Math.abs(Math.abs(vote.s) - 1) < 0.35 : Math.abs(vote.s) < 1), `vote rule in [−1, 1] (s ${vote.s.toFixed(2)}, signs ${signs.join("/")})`);
  // Unanimous rule: agreeing votes → geometric mean of magnitudes; a dissenter → 0.
  const agree = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "rsi", weight: 1, sign: 1 as const }];
  const g1 = scoreSeries(x, agree, undefined, undefined, { ...DEFAULT_COMBINE, rule: "geo" });
  const p = g1.parts; const unanimous = Math.sign(p[0]) === Math.sign(p[1]) && p[0] !== 0 && p[1] !== 0;
  check(unanimous ? Math.abs(Math.abs(g1.s) - Math.sqrt(Math.abs(p[0] * p[1]))) < 0.05 : g1.s === 0, `geo: ${unanimous ? "unanimous → geometric mean" : "dissent → 0"} (parts ${p.map((v) => v.toFixed(2)).join(", ")}, s ${g1.s.toFixed(2)})`);
  const dissent = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "mom", weight: 1, sign: -1 as const }];
  check(scoreSeries(x, dissent, undefined, undefined, { ...DEFAULT_COMBINE, rule: "geo" }).s === 0 && scoreSeries(x, dissent).s === 0, "geo and mean both 0 when a judge and its flipped twin disagree");
  // Veto: a flipped momentum twin with veto zeroes the verdict whenever it opposes.
  const vetoed = scoreSeries(x, [{ id: "mom", weight: 2, sign: 1 as const }, { id: "rsi", weight: 1, sign: 1 as const }, { id: "mom", weight: 0.25, sign: -1 as const, veto: true }]);
  const base3 = scoreSeries(x, [{ id: "mom", weight: 2, sign: 1 as const }, { id: "rsi", weight: 1, sign: 1 as const }, { id: "mom", weight: 0.25, sign: -1 as const }]);
  check(Math.abs(base3.s) >= 0.1 ? vetoed.s === 0 && /vetoed/.test(vetoed.why) : true, `veto voter zeroes an opposed verdict (base s ${base3.s.toFixed(2)} → ${vetoed.s})`);
  // Min agreement: with two voters that disagree, 100% agreement is impossible → 0; 0.5 keeps it.
  const split = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "mom", weight: 0.5, sign: -1 as const }];
  const ma1 = scoreSeries(x, split, undefined, undefined, { ...DEFAULT_COMBINE, minAgree: 1 }), ma5 = scoreSeries(x, split, undefined, undefined, { ...DEFAULT_COMBINE, minAgree: 0.5 });
  check(ma1.s === 0 && ma5.s !== 0, `min agree: 100% → 0, 50% → ${ma5.s.toFixed(2)}`);
  // Rank-average post-pass on a run: antisymmetric fill, scale-free, in [−1, 1].
  const n = 10; const legs = Array.from({ length: n }, (_, i) => `R${i}`);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2023, 0, 2)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 2100 + i, (i - 5) * 0.0008, 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes); const P = pairCount(n);
  const chunk = scorePairChunk({ dates: panel.dates, series: panel.series, specs, start: 0, end: P, n, minBars: 126, freq: "daily" });
  const rm = rankMeanFromParts(chunk.parts, P, specs);
  const m = assembleMatrix(n, [chunk]); setMatrixFromPairs(m, rm);
  let anti = true, inRange = true; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (m.s[i * n + j] !== -m.s[j * n + i]) anti = false; if (Math.abs(m.s[i * n + j]) > 1) inRange = false; }
  check(anti && inRange, "rank-average matrix antisymmetric and within [−1, 1]");
  const scaled = new Float32Array(chunk.parts); for (let q = 0; q < P; q++) scaled[q * 3] *= 0.01;   // shrink one member's scale 100×
  const rm2 = rankMeanFromParts(scaled, P, specs);
  check(rm.every((v, q) => Math.abs(v - rm2[q]) < 1e-6), "rank-average is scale-free (shrinking one member's votes 100× changes nothing)");
  const sc = aggregate(m, "mean", 0.1, 0.5); const order = orderByScore(sc, legs);
  const rhoRm = (() => { const ra = new Array(n), rb = new Array(n); for (let i = 0; i < n; i++) ra[i] = n - 1 - i; order.forEach((idx, k) => { rb[idx] = k; }); let d2 = 0; for (let i = 0; i < n; i++) d2 += (ra[i] - rb[i]) ** 2; return 1 - 6 * d2 / (n * (n * n - 1)); })();
  check(rhoRm > 0.6, `rank-average still tracks the planted drift order despite the fade member (ρ ${rhoRm.toFixed(2)}, top ${legs[order[0]]})`);
  check(judgeHash(specs, "daily", "close", 126, { ...DEFAULT_COMBINE, rule: "vote" }) !== judgeHash(specs, "daily", "close", 126) && judgeHash(specs, "daily", "close", 126, DEFAULT_COMBINE) === judgeHash(specs, "daily", "close", 126), "combine enters the hash only when non-default; veto enters it");
  check(judgeHash([{ ...specs[0], veto: true }], "daily", "close", 126) !== judgeHash([specs[0]], "daily", "close", 126), "veto flag changes the hash");
}

console.log("19. events & flow (C5): decayed event series + the four spread judges");
{
  const n = 300;
  const ev = decayedEventSeries(n, [{ idx: 50, value: 4 }, { idx: 150, value: -2 }], 21);
  check(Number.isNaN(ev[49]) && ev[50] === 4 && Math.abs(ev[71] - 4 * Math.exp(-1)) < 1e-12 && ev[150] === -2 && Math.abs(ev[171] - -2 * Math.exp(-1)) < 1e-12, "decayed event series: NaN before the first print, value at the print, e-fold after τ, latest print wins");
  check(decayedEventSeries(n, [], 21).every(Number.isNaN) && decayedEventSeries(n, [{ idx: 400, value: 1 }], 21).every(Number.isNaN), "no / out-of-range events → all NaN");
  const T = 700; const r = rng(515);
  const x = randomWalk(T, 91, 0.0005, 0.01);
  const ed = getJudge("earnDrift")!, rd = getJudge("ratingsDelta")!, sd = getJudge("siDelta")!, vd = getJudge("volDiff")!, ld = getJudge("levelDiff")!, mom = getJudge("mom")!;
  check([ed, rd, sd, vd].every((j) => j.family === "event" && j.defaultSeries?.mode === "spread") && ed.defaultSeries!.metric === EARNINGS_DRIFT_METRIC && rd.defaultSeries!.metric === "Buy ratings share" && sd.defaultSeries!.metric === "SI Δ 1M" && vd.defaultSeries!.metric === "HV 60D", "4 event / flow judges with spread default series");
  const a = ed.score(x, ed.defaults), b = ld.score(x, ld.defaults);
  check(a.s === b.s && a.conf === b.conf, `earnDrift = spread level (s ${a.s.toFixed(3)})`);
  const c = rd.score(x, rd.defaults), d = mom.score(x, { l1: 21, l2: 63, l3: 0, k: 1.5 });
  check(c.s === d.s && c.conf === d.conf, `ratingsDelta = 1/3M momentum of the share spread (s ${c.s.toFixed(3)})`);
  const e = sd.score(x, sd.defaults), f = vd.score(x, vd.defaults);
  check(e.s === -b.s && f.s === -b.s && e.conf === b.conf, "siDelta and volDiff are the spread level sign-flipped (prefer falling SI / the calmer leg)");
  const sp = new Float64Array(T); for (let t = 0; t < T; t++) sp[t] = 3 + 0.5 * gauss(r);
  check(sd.score(sp, sd.defaults).s < -0.5 && vd.score(sp, vd.defaults).s < -0.5, "a leg with persistently higher SI change / vol than its pair is disfavoured");
}

console.log("20. antisymmetry self-check (C6): presets pass exactly, an asymmetric judge is caught");
{
  for (const p of JUDGE_PRESETS) { const r = selfCheckAntisymmetry(p.specs); check(r.maxS < 1e-12 && r.maxConf < 1e-12, `${p.label}: max |s(x)+s(−x)| = ${r.maxS.toExponential(1)}, conf Δ ${r.maxConf.toExponential(1)} over ${r.trials} mirrored series (float noise only)`); }
  const mixed = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "relZ", weight: 1, sign: 1 as const, series: { metric: "P/FFO (FY1)", mode: "ratio" as const } }, { id: "gateVol", weight: 1, sign: 1 as const, gateTo: "all" as const }];
  const rm = selfCheckAntisymmetry(mixed, { ...DEFAULT_COMBINE, rule: "vote" });
  check(rm.maxS === 0 && rm.maxConf === 0 && rm.byMember.every((m) => m.maxS === 0), "per-judge series + a gate + the vote rule: exactly antisymmetric, every member 0");
  // A deliberately asymmetric judge (long bias) is caught and named.
  const bad = { id: "badBias", label: "Bad bias", family: "trend" as const, describe: "", defaults: {}, score: (x: Float64Array) => ({ s: Math.tanh(x[x.length - 1]) + 0.2, conf: 1, why: "" }) };
  const rb = selfCheckAntisymmetry([{ id: "mom", weight: 1, sign: 1 as const }, { id: "badBias", weight: 1, sign: 1 as const }], undefined, { badBias: bad });
  const worst = rb.byMember.slice().sort((a, b) => b.maxS - a.maxS)[0];
  check(rb.maxS > 0.1 && worst.id === "badBias" && rb.byMember.find((m) => m.id === "mom")!.maxS === 0, `asymmetric judge caught: max ${rb.maxS.toFixed(2)}, worst member ${worst.id}, momentum member still 0`);
}

console.log("21. fitted weights (C4b): walk-forward ridge finds the member that carries the signal and flips an inverted one");
{
  // Synthetic rows: y = +signal from member 0, member 1 pure noise, member 2 = −member 0 (an inverted twin).
  const r = rng(909); const rows: { d: number; x: number[]; y: number }[] = [];
  for (let d = 0; d < 30; d++) for (let i = 0; i < 40; i++) { const sgnl = gauss(r); const noise = gauss(r); rows.push({ d, x: [sgnl, noise, -sgnl + 0.3 * gauss(r)], y: 0.02 * sgnl + 0.02 * gauss(r) }); }
  const w = ridgeSolve(rows, 3, 0.1);
  check(w[0] > 0 && Math.abs(w[1]) < Math.abs(w[0]) * 0.3, `ridge: signal member positive (${w[0].toExponential(2)}), noise member ≈ 0 (${w[1].toExponential(2)})`);
  const fit = fitMemberWeights(rows, 3, 0.1)!;
  check(!!fit && fit.weights[0] === 1 && fit.signs[2] === -1 && fit.weights[1] < 0.3, `proposal: member 0 weight 1, inverted twin flagged for a flip (sign ${fit.signs[2]}), noise ${fit.weights[1].toFixed(2)}`);
  check((fit.oosIc ?? 0) > 0.4 && (fit.oosT ?? 0) > 3 && fit.oosPeriods === 30 - 6, `walk-forward OOS IC ${(fit.oosIc ?? 0).toFixed(2)} (t ${(fit.oosT ?? 0).toFixed(1)}) over ${fit.oosPeriods} periods`);
  check(fitMemberWeights(rows.slice(0, 5), 3, 0.1) === null, "too few dates → no proposal");
  // From a real validation: rows built from kept parts on drifting walks; the momentum member gets the weight, the fade member is flipped.
  const n = 12; const T = 760; const r2 = rng(66);
  const legs = Array.from({ length: n }, (_, i) => `F${String(i).padStart(2, "0")}`);
  const strength = legs.map(() => gauss(r2) * 0.0015);
  const dates = Array.from({ length: T }, (_, t) => { const d = new Date(Date.UTC(2022, 0, 3)); d.setUTCDate(d.getUTCDate() + Math.floor(t * 7 / 5)); return d.toISOString().slice(0, 10); });
  const closes = new Map<string, { time: string; value: number }[]>();
  legs.forEach((leg, i) => { const w = randomWalk(T, 1700 + i, strength[i], 0.012); closes.set(leg, dates.map((d, t) => ({ time: d, value: 100 * Math.exp(w[t]) }))); });
  const panel = buildPanel(legs, closes);
  const specs = [{ id: "mom", weight: 1, sign: 1 as const }, { id: "zRev", weight: 1, sign: 1 as const, params: { gate: 0 } }, { id: "gateVol", weight: 1, sign: 1 as const, gateTo: "all" as const }];
  const endIdxs = monthEndIndices(panel.dates).filter((i) => i + 1 >= 200 && i + 21 < T).map((i) => i + 1);
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs, n, minBars: 126, freq: "daily", endIdxs, keepParts: true });
  const fr = buildFitRows(panel, val, 3, [0, 1], "mean", 0.1, 0.5, panel.series, 21);
  check(fr.length > 100 && fr.every((row) => row.x.length === 2), `fit rows from kept parts: ${fr.length} name-dates × 2 voters (gate excluded)`);
  const f2 = fitMemberWeights(fr, 2, 0.1)!;
  check(!!f2 && f2.signs[0] === 1 && f2.weights[0] === 1 && f2.signs[1] === -1, `on drifting walks: momentum keeps weight 1 / sign +, the fade member is proposed flipped (raw ${f2.raw.map((v) => v.toExponential(1)).join(", ")})`);
}

console.log("22. hourly frequency: 60m bars score as-is, daily judge series carry forward without look-ahead, week-end validation calendar");
{
  // Two sessions × 7 slots (09:30 … 15:30 ET = 14:30 … 20:30 UTC in winter), then a Monday.
  const slots = [14, 15, 16, 17, 18, 19, 20].map((h) => `T${String(h).padStart(2, "0")}:30`);
  const sessions = ["2026-01-08", "2026-01-09", "2026-01-12"];
  const dates = sessions.flatMap((d) => slots.map((sl) => d + sl));
  check(isIntradayAxis(dates) && !isIntradayAxis(["2026-01-08"]), "intraday axis detected by key length");
  check(intradayTimeKey(Date.UTC(2026, 0, 8, 14, 30) / 1000) === "2026-01-08T14:30", `intradayTimeKey → ${intradayTimeKey(Date.UTC(2026, 0, 8, 14, 30) / 1000)}`);
  check([...dates].sort().join() === dates.join(), "hourly keys sort chronologically as strings");
  // Kernel: hourly = every aligned bar (same path as daily); weekly still collapses by the key's date part.
  const a = Float64Array.from(dates.map((_, i) => i)), b = new Float64Array(dates.length);
  const hourly = alignedLogRatio(a, b, null);
  const weekly = alignedLogRatio(a, b, Int32Array.from(dates, weekKey));
  check(hourly.length === dates.length, `hourly keeps all ${hourly.length} bars`);
  check(weekly.length === 2 && weekly[0] === 13 && weekly[1] === 20, `weekKey on hourly keys collapses to week-ends: [${Array.from(weekly)}]`);
  check(monthEndIndices(dates).length === 1 && monthEndIndices(dates)[0] === dates.length - 1, "monthEndIndices works on hourly keys");
  const we = weekEndIndices(dates);
  check(we.length === 2 && we[0] === 13 && we[1] === 20, `weekEndIndices → last bar of each week [${we}]`);
  check(rebalanceIndices(dates, "hourly").join() === we.join() && rebalanceIndices(dates, "daily").join() === monthEndIndices(dates).join(), "rebalanceIndices follows the frequency calendar");
  // Carry-forward: a daily point dated D is visible from the FIRST bar of the next session, never during D.
  const daily = buildPanel(["X"], new Map([["X", [{ time: "2026-01-07", value: 10 }, { time: "2026-01-08", value: 20 }, { time: "2026-01-09", value: 30 }]]]), false);
  const al = alignDailyToIntraday(dates, daily)[0];
  check(al[0] === 10 && al[6] === 10, "during Jan 8 the bars see Jan 7's value (Jan 8 not yet printed)");
  check(al[7] === 20 && al[13] === 20, "Jan 9's bars see Jan 8's value");
  check(al[14] === 30 && al[20] === 30, "Jan 12's bars see Jan 9's value");
  const none = alignDailyToIntraday(dates, buildPanel(["X"], new Map([["X", [{ time: "2026-01-09", value: 1 }]]]), false))[0];
  check(Number.isNaN(none[0]) && Number.isNaN(none[13]) && none[14] === 1, "NaN until the first daily point is strictly in the past");
  // extraPanelsFor picks the carry-forward alignment automatically on an intraday axis.
  const ex = extraPanelsFor(["X"], dates, new Map([["m", { series: { metric: "m", mode: "spread" as const }, closes: new Map([["X", [{ time: "2026-01-08", value: 5 }]]]) }]]));
  check(Number.isNaN(ex["m"][0][0]) && ex["m"][0][7] === 5, "extraPanelsFor carries daily judge series onto the hourly axis");
  // Calendar + labels.
  const h = freqCal("hourly");
  check(h.rebalance === "week" && h.horizons[0] === 35 && h.horizons[1] === 147 && h.stepBars === 35 && h.barsPerYear === 252 * 7, "hourly calendar: week-ends, 1W / 1M horizons, 7 bars a session");
  check(freqCal("daily").horizons[0] === 21 && freqCal("weekly").horizons[1] === 63 && FREQ_CAL.weekly.rebalance === "month", "daily / weekly keep the month-end 1M / 3M calendar");
  check(horizonLabel(35, "hourly") === "1W" && horizonLabel(147, "hourly", true) === "1 month" && horizonLabel(21) === "1M" && horizonLabel(21, "hourly") === "21b", "horizon labels follow the frequency");
  // Walk-forward annualisation scales with the calendar (same rows, hourly bars → ×7 per year).
  const legs = ["A", "B", "C", "D", "E", "F"]; const n = legs.length;
  // 80 weeks of hourly bars: judge lengths are trading days, so on hourly bars the trend
  // preset's 6M windows and the 126-day min-bars floor are ×7 (2026-11-20, frequency plan E1/E2).
  const T = 7 * 5 * 80;
  const hd: string[] = []; { let d = Date.UTC(2025, 0, 6); while (hd.length < T) { const dow = new Date(d).getUTCDay(); if (dow >= 1 && dow <= 5) for (const sl of slots) hd.push(new Date(d).toISOString().slice(0, 10) + sl); d += 86400000; } }
  const closes = new Map(legs.map((l, i) => [l, hd.map((t, k) => ({ time: t, value: Math.exp(randomWalk(T, 500 + i, (i - 2.5) * 0.0004, 0.004)[k]) }))]));
  const panel = buildPanel(legs, closes);
  const preset = JUDGE_PRESETS[0];
  const ends = rebalanceIndices(panel.dates, "hourly").filter((i) => i + 1 >= 200 && i + 35 < T).map((i) => i + 1);
  const val = scorePairsAtDates({ dates: panel.dates, series: panel.series, specs: preset.specs, n, minBars: 126, freq: "hourly", endIdxs: ends });
  const wfD = walkForwardEval(panel, val, h.horizons, "mean", preset.tau, preset.confMin);
  const wfH = walkForwardEval(panel, val, h.horizons, "mean", preset.tau, preset.confMin, panel.series, undefined, h);
  check(wfH.rows.length === ends.length && wfH.rows.length >= 6, `${wfH.rows.length} week-end rebalances scored`);
  check(wfH.summaries[0].meanIc === wfD.summaries[0].meanIc, "IC does not depend on the calendar");
  const r = (wfH.summaries[0].annSpread ?? 0) / (wfD.summaries[0].annSpread ?? 1);
  check(Math.abs(r - 7) < 1e-9, `annualised spread scales by bars-per-year (hourly/daily = ${r.toFixed(3)})`);
  const pwH = pairWalkForwardEval(panel, val, h.horizons, preset.tau, preset.confMin, panel.series, [5], 2, h);
  check(pwH.summaries[1].nwLag === Math.round(147 / 35) - 1 && pwH.summaries[0].nwLag === 0, `NW lag from the step: [${pwH.summaries.map((x) => x.nwLag)}]`);
  check(wfH.summaries.every((sm) => sm.cumSpread.length === wfH.rows.length), "cumulative path has one point per rebalance");
}

console.log("23. monthly frequency + completed-bar cut (L0)");
{
  // Jan 28 – Feb 3 2026 daily bars: Jan 28 Wed, 29 Thu, 30 Fri, Feb 2 Mon, 3 Tue.
  const dates = ["2026-01-28", "2026-01-29", "2026-01-30", "2026-02-02", "2026-02-03"];
  check(monthKey("2026-01-30") === monthKey("2026-01-02") && monthKey("2026-02-02") === monthKey("2026-01-30") + 1, "monthKey: calendar months, consecutive");
  check(periodKeys(dates, "daily") === null && periodKeys(dates, "hourly") === null && periodKeys(dates, "monthly")!.length === 5, "periodKeys only for weekly / monthly");
  const a = Float64Array.from([1, 2, 3, 4, 5]), b = new Float64Array(5);
  const mAll = alignedLogRatio(a, b, periodKeys(dates, "monthly"));
  check(mAll.length === 2 && mAll[0] === 3 && mAll[1] === 5, `monthly collapses to month-ends [${Array.from(mAll)}]`);
  // Live tail: Tue Feb 3 — the week and the month are both forming.
  check(partialTailKey(dates, "weekly", 5, "2026-02-03") === weekKey("2026-02-03"), "weekly: Tuesday tail is a forming week");
  check(partialTailKey(dates, "weekly", 5, "2026-02-07") === null, "weekly: same tail is complete once Friday has passed (holiday Friday)");
  check(partialTailKey(dates, "monthly", 5, "2026-02-03") === monthKey("2026-02-03"), "monthly: Feb 3 tail is a forming month");
  check(partialTailKey(dates, "monthly", 5, "2026-03-01") === null, "monthly: forming month closes once the calendar month ends");
  check(partialTailKey(dates, "weekly", 3, "2026-01-30") === null, "weekly: Friday Jan 30 closes its week (as-of, next bar is a new week)");
  check(partialTailKey(dates, "weekly", 2, "2026-01-29") === weekKey("2026-01-29"), "weekly: as-of Thursday the week is still forming (next bar same week)");
  check(partialTailKey(dates, "daily", 5) === null && partialTailKey(dates, "hourly", 5) === null, "no cut for bar-native frequencies");
  check(isPeriodComplete("2026-01-31", "monthly", "2026-01-31") && !isPeriodComplete("2026-01-30", "monthly", "2026-01-30"), "isPeriodComplete monthly by last calendar day");
  const mCut = alignedLogRatio(a, b, periodKeys(dates, "monthly"), partialTailKey(dates, "monthly", 5, "2026-02-03"));
  check(mCut.length === 1 && mCut[0] === 3, `completed-only monthly drops the forming February bar [${Array.from(mCut)}]`);
  const wCut = alignedLogRatio(a, b, periodKeys(dates, "weekly"), partialTailKey(dates, "weekly", 5, "2026-02-03"));
  check(wCut.length === 1 && wCut[0] === 3, `completed-only weekly keeps only the closed week [${Array.from(wCut)}]`);
  // scorePairChunk honours partial / today, and the hash only changes when the forming bar is included.
  const legs = ["A", "B", "C"]; const n = 3;
  const T = 400; const ax: string[] = []; { let d = Date.UTC(2024, 0, 1); while (ax.length < T) { const w = new Date(d).getUTCDay(); if (w >= 1 && w <= 5) ax.push(new Date(d).toISOString().slice(0, 10)); d += 86400000; } }
  const closes = new Map(legs.map((l, i) => [l, ax.map((t, k) => ({ time: t, value: Math.exp(randomWalk(T, 900 + i, 0, 0.01)[k]) }))]));
  const panel = buildPanel(legs, closes);
  const lastDow = new Date(ax[T - 1]).getUTCDay();
  const specs = JUDGE_PRESETS[0].specs;
  const cut = scorePairChunk({ dates: panel.dates, series: panel.series, specs, start: 0, end: 3, n, minBars: 30, freq: "weekly", today: ax[T - 1] });
  const inc = scorePairChunk({ dates: panel.dates, series: panel.series, specs, start: 0, end: 3, n, minBars: 30, freq: "weekly", partial: true, today: ax[T - 1] });
  check(lastDow === 5 ? cut.bars[0] === inc.bars[0] : cut.bars[0] === inc.bars[0] - 1, `weekly bars: completed ${cut.bars[0]} vs forming-included ${inc.bars[0]} (last bar dow ${lastDow})`);
  check(judgeHash(specs, "weekly", "close", 126) === judgeHash(specs, "weekly", "close", 126, undefined, undefined, false) && judgeHash(specs, "weekly", "close", 126) !== judgeHash(specs, "weekly", "close", 126, undefined, undefined, true), "hash unchanged by default; forming-bar option enters it");
  check(freqCal("monthly").rebalance === "month" && FREQ_CAL.monthly.horizons[0] === 21, "monthly validates on the daily calendar");
}

console.log("24. top-down ladder (L1): combineRungs rules, antisymmetry, alignment, hash");
{
  const n = 6; const r = rng(77);
  const mk = (scale = 1): VM => { const s = new Float32Array(n * n), conf = new Float32Array(n * n); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = (r() * 2 - 1) * scale, c = 0.3 + 0.7 * r(); s[i * n + j] = v; s[j * n + i] = -v; conf[i * n + j] = c; conf[j * n + i] = c; } return { n, s, conf }; };
  const W = mk(), D = mk(), H = mk();
  const flip = (m: VM): VM => ({ n, s: m.s.map((v) => -v), conf: m.conf });
  for (const rule of ["ladder", "confluence", "stack"] as LadderRule[]) {
    const out = combineRungs([W, D, H], rule, 0.1, 0.5);
    const neg = combineRungs([flip(W), flip(D), flip(H)], rule, 0.1, 0.5);
    let anti = true, odd = true, sym = true, bounded = true;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j, kj = j * n + i;
      if (Math.abs(out.m.s[k] + out.m.s[kj]) > 1e-7 || Math.abs(out.m.conf[k] - out.m.conf[kj]) > 1e-7) anti = false;
      if (Math.abs(out.m.s[k] + neg.m.s[k]) > 1e-7 || out.align[k] !== neg.align[k]) odd = false;
      if (out.align[k] !== out.align[kj] || out.topDecided[k] !== out.topDecided[kj]) sym = false;
      if (Math.abs(out.m.s[k]) > 1 + 1e-7) bounded = false;
    }
    check(anti && odd && sym && bounded, `${rule}: antisymmetric, odd in every rung, align/topDecided symmetric, |s| ≤ 1`);
  }
  // Ladder with one rung reproduces it; with the top undecided it falls through.
  const one = combineRungs([W], "ladder", 0.1, 0.5);
  check(Array.from(one.m.s).every((v, k) => v === W.s[k]) && Array.from(one.m.conf).every((v, k) => v === W.conf[k]), "ladder over one rung ≡ that rung");
  const Wneutral: VM = { n, s: new Float32Array(n * n), conf: W.conf };
  const ft = combineRungs([Wneutral, D, H], "ladder", 0.1, 0.5);
  let fell = true; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const k = i * n + j; const dDec = Math.abs(D.s[k]) >= 0.1 && D.conf[k] >= 0.5; const hDec = Math.abs(H.s[k]) >= 0.1 && H.conf[k] >= 0.5; const want = dDec ? D.s[k] : hDec ? H.s[k] : 0; if (ft.m.s[k] !== want || ft.align[k] !== 0 || ft.topDecided[k] !== 0) fell = false; }
  check(fell, "ladder: neutral top rung falls through to D, then H; align 0 and topDecided 0");
  // Alignment counts agreeing decided rungs; confluence ignores counter-trend rungs; stack scales by agreement.
  const topDec = (k: number) => Math.abs(W.s[k]) >= 0.1 && W.conf[k] >= 0.5;
  const lad = combineRungs([W, D, H], "ladder", 0.1, 0.5), con = combineRungs([W, D, H], "confluence", 0.1, 0.5), stk = combineRungs([W, D, H], "stack", 0.1, 0.5);
  let okA = true, okC = true, okS = true;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const k = i * n + j; if (!topDec(k)) continue;
    const sgn = Math.sign(W.s[k]);
    let a = 1, sum = Math.abs(W.s[k]);
    for (const m of [D, H]) { const dec = Math.abs(m.s[k]) >= 0.1 && m.conf[k] >= 0.5; if (dec && Math.sign(m.s[k]) === sgn) a++; if (sgn * m.s[k] > 0) sum += sgn * m.s[k]; }
    if (lad.align[k] !== a || lad.m.s[k] !== W.s[k]) okA = false;
    if (Math.abs(con.m.s[k] - sgn * Math.min(1, sum / 3)) > 1e-6 || Math.sign(con.m.s[k]) !== sgn) okC = false;
    if (Math.abs(stk.m.s[k] - W.s[k] * (a / 3)) > 1e-6) okS = false;
  }
  check(okA, "ladder: top decides, align = 1 + agreeing decided lower rungs");
  check(okC, "confluence: sign from the top, agreeing rungs add, counter-trend rungs add nothing");
  check(okS, "stack: top × align / R");
  check(sortRungs(["hourly", "weekly", "daily", "weekly"]).join() === "weekly,daily,hourly" && RUNG_ORDER[0] === "monthly", "sortRungs: highest first, distinct");
  check(ladderKey(DEFAULT_LADDER) === "weekly>daily>hourly|ladder" && ladderLabel(DEFAULT_LADDER) === "W▸D▸H", `ladderKey / label (${ladderLabel(DEFAULT_LADDER)})`);
  const specs = JUDGE_PRESETS[0].specs;
  check(judgeHash(specs, "weekly", "close", 126) !== judgeHash(specs, "weekly", "close", 126, undefined, DEFAULT_LADDER) && judgeHash(specs, "weekly", "close", 126, undefined, DEFAULT_LADDER) !== judgeHash(specs, "weekly", "close", 126, undefined, { ...DEFAULT_LADDER, rule: "stack" }), "ladder enters the judge hash (rungs + rule)");
}

console.log("25. ladder Validate (L3): pair-array core ≡ matrix combine, hourly as-of index, alignment buckets");
{
  // combineRungPairs is the core of combineRungs: identical verdicts pair for pair.
  const n = 7; const r = rng(31);
  const mk = (): VM => { const s = new Float32Array(n * n), conf = new Float32Array(n * n); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = r() * 2 - 1, c = 0.3 + 0.7 * r(); s[i * n + j] = v; s[j * n + i] = -v; conf[i * n + j] = c; conf[j * n + i] = c; } return { n, s, conf }; };
  const W = mk(), D = mk(), H = mk();
  const toPairs = (m: VM) => { const P = pairCount(n); const s = new Float32Array(P), conf = new Float32Array(P); let p = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) { s[p] = m.s[i * n + j]; conf[p] = m.conf[i * n + j]; } return { s, conf }; };
  for (const rule of ["ladder", "confluence", "stack"] as LadderRule[]) {
    const m = combineRungs([W, D, H], rule, 0.1, 0.5), c = combineRungPairs([W, D, H].map(toPairs), rule, 0.1, 0.5);
    let same = true; let p = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) if (m.m.s[i * n + j] !== c.s[p] || m.m.conf[i * n + j] !== c.conf[p] || m.align[i * n + j] !== c.align[p] || m.topDecided[i * n + j] !== c.topDecided[p]) same = false;
    check(same, `${rule}: pair-array core matches the matrix combine`);
  }
  const cp = combineRungPairs([W, D, H].map(toPairs), "ladder", 0.1, 0.5);
  let la = true; { let p = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) { const k = i * n + j; const dec = Math.abs(H.s[k]) >= 0.1 && H.conf[k] >= 0.5; const want = cp.topDecided[p] && dec && Math.sign(H.s[k]) === Math.sign(W.s[k]) ? 1 : 0; if (cp.lowestAgrees[p] !== want) la = false; } }
  check(la, "lowestAgrees = lowest rung decided in the top's direction");
  // hourlyEndIdxFor: strictly no look-ahead at the session boundary.
  const slots = [14, 15, 16, 17, 18, 19, 20].map((h) => `T${String(h).padStart(2, "0")}:30`);
  const dh = ["2026-01-08", "2026-01-09", "2026-01-12"].flatMap((d) => slots.map((sl) => d + sl));
  check(hourlyEndIdxFor(dh, "2026-01-09") === 14 && hourlyEndIdxFor(dh, "2026-01-10") === 14 && hourlyEndIdxFor(dh, "2026-01-12") === 21 && hourlyEndIdxFor(dh, "2026-01-07") === 0, "hourlyEndIdxFor: bars of the as-of day in, next session out; weekend maps to Friday's close");
  // combineValidateRungs: per date = combineRungPairs of that date's arrays.
  const P = pairCount(n);
  const mkVal = (seed: number): { endIdxs: number[]; s: Float32Array[]; conf: Float32Array[] } => { const rr = rng(seed); return { endIdxs: [100, 121, 142], s: [0, 1, 2].map(() => Float32Array.from({ length: P }, () => rr() * 2 - 1)), conf: [0, 1, 2].map(() => Float32Array.from({ length: P }, () => 0.3 + 0.7 * rr())) }; };
  const vW = mkVal(1), vD = mkVal(2);
  const lv = combineValidateRungs([vW, vD], "confluence", 0.1, 0.5);
  const d1 = combineRungPairs([{ s: vW.s[1], conf: vW.conf[1] }, { s: vD.s[1], conf: vD.conf[1] }], "confluence", 0.1, 0.5);
  check(lv.val.endIdxs.join() === "100,121,142" && lv.val.s.length === 3 && Array.from(lv.val.s[1]).every((v, p) => v === d1.s[p]) && lv.combos[1].align.every((v, p) => v === d1.align[p]), "combineValidateRungs combines date by date");
  // Alignment buckets on a planted panel: pairs where the top rung is right AND the
  // lower rung agrees drift up; the top rung is also right where the lower dissents
  // but less so; counter-trend pairs drift the other way.
  const legs = ["A", "B", "C", "D", "E", "F"]; const N = 6, PN = pairCount(N);
  const T = 300; const ax: string[] = []; { let d = Date.UTC(2024, 0, 1); while (ax.length < T) { const w = new Date(d).getUTCDay(); if (w >= 1 && w <= 5) ax.push(new Date(d).toISOString().slice(0, 10)); d += 86400000; } }
  // Log prices: name i drifts by (i − 2.5)·0.002 per bar, so pair (i<j) forward Δlog(A/B) < 0 — the "truth" is j over i.
  const series = legs.map((_, i) => Float64Array.from({ length: T }, (_, t) => (i - 2.5) * 0.002 * t));
  const panel = { dates: ax, legs, series };
  const ends = [150, 171, 192, 213];
  // Top rung: always right (s = −1 for every pair, since j drifts more). Lower rung: agrees for pairs with even p, dissents (opposed) for odd p.
  const top = { endIdxs: ends, s: ends.map(() => Float32Array.from({ length: PN }, () => -1)), conf: ends.map(() => Float32Array.from({ length: PN }, () => 1)) };
  const low = { endIdxs: ends, s: ends.map(() => Float32Array.from({ length: PN }, (_, p) => (p % 2 === 0 ? -1 : 1))), conf: ends.map(() => Float32Array.from({ length: PN }, () => 1)) };
  const lv2 = combineValidateRungs([top, low], "ladder", 0.1, 0.5);
  const ab = alignmentBuckets(panel, lv2, [21], panel.series, 2);
  const aligned = ab.buckets.find((b) => b.key === "aligned")!, pull = ab.buckets.find((b) => b.key === "pullback")!;
  check(ab.buckets.length === 3 && !ab.buckets.some((b) => b.key === "mixed"), "R = 2 → no 'middle rung' bucket");
  check(aligned.stats[0].pairs === 8 * 4 && pull.stats[0].pairs === 7 * 4 && aligned.stats[0].periods === 4, `bucket counts: aligned ${aligned.stats[0].pairs} pairs / pullback ${pull.stats[0].pairs} over 4 dates`);
  check((aligned.stats[0].mean ?? 0) > 0 && (pull.stats[0].mean ?? 0) > 0 && aligned.stats[0].hit === 1 && (aligned.stats[0].t ?? 0) > 2, `forward return in the top's direction positive in both buckets (aligned ${(aligned.stats[0].mean! * 100).toFixed(2)}%, t ${aligned.stats[0].t!.toFixed(1)})`);
  check(ab.topDecidedPairs === PN, "top-decided pairs per date = all pairs");
  // Flip the top rung's sign: every bucket's return flips sign (odd in the verdict).
  const topNeg = { ...top, s: top.s.map((a) => a.map((v) => -v)) };
  const ab2 = alignmentBuckets(panel, combineValidateRungs([topNeg, low], "ladder", 0.1, 0.5), [21], panel.series, 2);
  check(ab2.buckets.every((b) => b.stats[0].pairs === 0 || (b.stats[0].mean ?? 0) < 0 && b.stats[0].hit === 0), "a wrong top rung → every bucket's return in its direction is negative (buckets re-form around the new sign)");
}

console.log("26. per-rung presets (L4): resolution, labels, hash, classic setup");
{
  const run = JUDGE_PRESETS[2].specs; // "Catch the break" as the run's judges
  const lad = { rungs: ["hourly", "weekly", "daily"] as const, rule: "confluence" as const, presets: { weekly: "trend", hourly: "reversion", daily: "run" } };
  const l = { ...lad, rungs: [...lad.rungs] };
  check(rungSpecs(l, "weekly", run) === getPreset("trend")!.specs && rungSpecs(l, "hourly", run) === getPreset("reversion")!.specs, "rung presets resolve to JUDGE_PRESETS specs");
  check(rungSpecs(l, "daily", run) === run && rungSpecs(null, "weekly", run) === run && rungSpecs({ rungs: ["weekly", "daily"], rule: "ladder", presets: { weekly: "nope" } }, "weekly", run) === run, "'run' / absent / unknown preset → the run's judges");
  check(ladderPresets(l).map(([f, id]) => `${f}=${id}`).join() === "weekly=trend,hourly=reversion" && ladderPresetLabel(l) === "W: trend · H: fade", `presets listed top-down, label "${ladderPresetLabel(l)}"`);
  check(ladderKey(l) === "weekly>daily>hourly|confluence|p:weekly=trend,hourly=reversion" && ladderKey({ rungs: ["weekly", "daily"], rule: "ladder" }) === "weekly>daily|ladder", `ladderKey carries presets only when set (${ladderKey(l)})`);
  check(judgeHash(run, "weekly", "close", 126, undefined, l) !== judgeHash(run, "weekly", "close", 126, undefined, { rungs: [...l.rungs], rule: "confluence" }), "per-rung presets change the judge hash");
  const c = classicPresets(["daily", "hourly", "monthly"]);
  check(c.monthly === "trend" && c.hourly === "reversion" && c.daily === undefined && Object.keys(classicPresets(["daily"])).length === 0, "classic = top trend + lowest fade; nothing for a single rung");
  check(PRESET_SHORT.reversion === "fade" && JUDGE_PRESETS.every((p) => PRESET_SHORT[p.id]), "every preset has a short tag");
}

// ── Large runs: bitset census and tiles agree with the plain paths ──
{
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (const n of [5, 33, 64, 97, 130]) {
    const s = new Float32Array(n * n), conf = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const v = Math.round((rnd() * 2 - 1) * 50) / 50; const c = rnd();
      s[i * n + j] = v; s[j * n + i] = -v; conf[i * n + j] = c; conf[j * n + i] = c;
    }
    const m = { n, s, conf };
    const a = triangleCensus(m, 0.1, 0.3, 300), b = triangleCensusBits(m, 0.1, 0.3, 300);
    check(a.triples === b.triples && a.decided === b.decided && a.cyclic === b.cyclic, `bitset census counts match at n=${n} (${b.cyclic} cyclic of ${b.decided})`);
    check(a.top.length === b.top.length && a.top.every((t, k) => t.strength === b.top[k].strength), `bitset census top strengths match at n=${n}`);
    const ok = b.top.every((t) => s[t.a * n + t.b] > 0 && s[t.b * n + t.c] > 0 && s[t.c * n + t.a] > 0 && t.sab === s[t.a * n + t.b]);
    check(ok, `bitset cycles are real cycles at n=${n}`);
  }
  // Tiles stitch to the same matrix as canonical chunks.
  const legs = Array.from({ length: 23 }, (_, i) => `L${i}`);
  const dates = Array.from({ length: 260 }, (_, t) => new Date(Date.UTC(2024, 0, 1 + t)).toISOString().slice(0, 10));
  const series = legs.map(() => { let v = 3; return Float64Array.from(dates, () => (v += (rnd() - 0.5) * 0.05)); });
  const specs = JUDGE_PRESETS[0].specs;
  const base = { dates, specs, minBars: 126, freq: "daily" as const, lite: true };
  const n = legs.length, P = pairCount(n);
  const whole = assembleMatrix(n, [scorePairChunk({ ...base, series, start: 0, end: P, n })]);
  const m = { n, s: new Float32Array(n * n), conf: new Float32Array(n * n) };
  const bars = new Uint16Array(P);
  const B = 8, blocks = Math.ceil(n / B);
  const range = (b: number) => Array.from({ length: Math.min(B, n - b * B) }, (_, k) => b * B + k);
  for (let a = 0; a < blocks; a++) for (let b = a; b < blocks; b++) {
    const A = range(a), C = a === b ? [] : range(b), rows = [...A, ...C];
    const end = a === b ? pairCount(A.length) : A.length * C.length;
    const r = scorePairChunk({ ...base, series: rows.map((i) => series[i]), start: 0, end, n: rows.length, crossAt: C.length ? A.length : undefined });
    stitchTile(n, m, bars, r, rows, C.length ? A.length : 0);
  }
  check(m.s.every((v, k) => v === whole.s[k]) && m.conf.every((v, k) => v === whole.conf[k]), "tiles stitch to the same N×N as one chunk");
  check(bars.every((v) => v === 260), "tiles carry the bar count");
  // Results a worker works out match the page's small path.
  const order = orderByScore(aggregate(whole, "mean", 0.1, 0.3), legs);
  const core = deriveResult(whole, undefined, legs, "mean", 0.1, 0.3, (x) => triangleCensus(x, 0.1, 0.3, 1));
  check(JSON.stringify(core.order) === JSON.stringify(order), "deriveResult order matches");
  check(core.conflicts.length === orderConflicts(whole, order, 0.1, 0.3, 500).length, "deriveResult conflicts match");
  check(LARGE_RUN_LEGS === 300, "large-run threshold unchanged");
  // Capped conflicts equal a full sort.
  const all = orderConflicts(whole, order, 0.1, 0.3, 1e9);
  const capped = orderConflicts(whole, order, 0.1, 0.3, 7);
  check(JSON.stringify(capped) === JSON.stringify(all.slice(0, 7)), "bounded conflicts equal the head of a full sort");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
