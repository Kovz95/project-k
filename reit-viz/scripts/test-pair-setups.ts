// Golden tests for lib/pairSetups (docs/pair-setups-plan.md P0).
//   npx tsx scripts/test-pair-setups.ts <prices.json> <market.json> <ws-D.json> <combo-D.json>
// prices.json / market.json: /api/yahoo-prices payloads (see scripts/study-ma-pairs.ts);
// ws-D.json: DUMP_WSTATE output of study-ma-pairs.ts (D mode) — the study's own pair states;
// combo-D.json: the study's D-mode results (rev. 8), whose R1 SMA 50 combo cell we reproduce.
import fs from "fs";
import {
  buildWeekAxis, prepareLeg, pairState, pairFeatures, marketHarsiQuintile, ridge, fitModel, predict, monthEnds,
  SETUPS_DEFAULTS, K, FEATURES, type LegBars, type LegPrep, type PairState, type SetupsCfg, type DateStats,
} from "../client/src/lib/pairSetups";

const [, , PRICES, MARKET, WS, COMBO] = process.argv;
// Needs the study data files (not in the repo): skip cleanly so a full test run stays readable.
if (!([PRICES, MARKET, WS, COMBO]).every((f) => f && fs.existsSync(f))) { console.log("SKIP: needs the study data files — npx tsx scripts/test-pair-setups.ts <prices.json> <market.json> <ws-D.json> <combo-D.json>"); process.exit(0); }
let fails = 0;
const check = (name: string, okk: boolean, extra = "") => { console.log(`${okk ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!okk) fails++; };

// ── data (same adjustment as the study scripts) ──
const raw: Record<string, any> = JSON.parse(fs.readFileSync(PRICES, "utf8"));
const axis = [...new Set(Object.values(raw).flatMap((t: any) => t.dates as string[]))].sort();
const N = axis.length, idxOf = new Map(axis.map((d, i) => [d, i]));
const toLeg = (t: any): LegBars => {
  const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN);
  for (let k = 0; k < t.dates.length; k++) {
    const cc = t.c[k], a = t.a[k];
    if (!(cc > 0) || !(a > 0)) continue;
    const f = a / cc, i = idxOf.get(t.dates[k]);
    if (i == null) continue;
    c[i] = a; h[i] = t.h[k] > 0 ? t.h[k] * f : a; l[i] = t.l[k] > 0 ? t.l[k] * f : a; o[i] = t.o?.[k] > 0 ? t.o[k] * f : a;
  }
  return { o, h, l, c };
};
const tickers = Object.keys(raw);
const legs = tickers.map((t) => toLeg(raw[t]));
const T = legs.length;
const weeks = buildWeekAxis(axis);
const pairIdx = (a: number, b: number) => (a < b ? a * T - (a * (a + 1)) / 2 + (b - a - 1) : pairIdx(b, a));

// ── 1. pair states vs the study's own (first 50 pairs, daily + weekly) ──
{
  const ws = JSON.parse(fs.readFileSync(WS, "utf8"));
  const cfg: SetupsCfg = { ...SETUPS_DEFAULTS };
  const prep = new Map<number, LegPrep>();
  const P = (k: number) => { if (!prep.has(k)) prep.set(k, prepareLeg(axis, legs[k], weeks, cfg)); return prep.get(k)!; };
  let dBoth = 0, dSame = 0, wBoth = 0, wSame = 0;
  const wkKeyIdx = new Map<string, number>(ws.keys.map((k: string, i: number) => [k, i]));
  const dateIdx = new Map<string, number>(ws.dates.map((d: string, i: number) => [d, i]));
  for (let p = 0, a = 0; a < T && p < 50; a++) for (let b = a + 1; b < T && p < 50; b++, p++) {
    const st = pairState(axis, legs[a], legs[b], P(a), P(b), weeks, cfg);
    for (let i = 0; i < N; i++) {
      const j = dateIdx.get(axis[i]);
      if (j == null) continue;
      for (const [mine, theirs] of [[st.dAB[i], ws.dab[p][j]], [st.dBA[i], ws.dba[p][j]]] as [number, number][]) { if (mine || theirs) { dBoth++; if (mine === theirs) dSame++; } }
      // weekly: day i shows the week BEFORE its own; the dump is keyed by week
      const w = weeks.wkIdx[i] - 1;
      if (w < 0) continue;
      const wj = wkKeyIdx.get(weeks.keys[w]);
      if (wj == null) continue;
      for (const [mine, theirs] of [[st.wAB[i], ws.ab[p][wj]], [st.wBA[i], ws.ba[p][wj]]] as [number, number][]) { if (mine || theirs) { wBoth++; if (mine === theirs) wSame++; } }
    }
  }
  check("daily pair states = study script (50 pairs, both orientations)", dSame === dBoth && dBoth > 0, `${dSame}/${dBoth}`);
  check("weekly pair states = study script (50 pairs, both orientations, per day)", wSame === wBoth && wBoth > 0, `${wSame}/${wBoth}`);
}

// ── 2. reproduce the study's R1 SMA 50 "weekly with + daily pullback" cell at 21 d ──
{
  const combo = JSON.parse(fs.readFileSync(COMBO, "utf8"));
  const target = combo.results.find((x: any) => x.rule === "R1_bothAbove_longMoreExtended" && x.type === "SMA" && x.len === 50 && x.h === 21).combo2x2[1];
  const cfg: SetupsCfg = { ...SETUPS_DEFAULTS, maDaily: { type: "SMA", len: 50 } };
  const prep = legs.map((L) => prepareLeg(axis, L, weeks, cfg));
  const states: PairState[] = new Array((T * (T - 1)) / 2);
  for (let a = 0; a < T; a++) for (let b = a + 1; b < T; b++) states[pairIdx(a, b)] = pairState(axis, legs[a], legs[b], prep[a], prep[b], weeks, cfg);
  const H = 21, HMAX = 63, EL = 1;
  const fwd = legs.map((L) => { const r = new Float64Array(N).fill(NaN); for (let i = 0; i + EL + H < N; i++) { const x = L.c[i + EL], y = L.c[i + EL + H]; if (x > 0 && y > 0) r[i] = y / x - 1; } return r; });
  const START = axis.findIndex((d) => d >= "2011-01-01");
  const ser: number[] = [];
  let pairsTot = 0;
  for (let t = START; t + EL + HMAX < N; t++) {
    const live: number[] = [];
    for (let k = 0; k < T; k++) if (Number.isFinite(prep[k].distD[t]) && Number.isFinite(fwd[k][t])) live.push(k);
    if (live.length < 15) continue;
    let s = 0, n = 0;
    for (let x = 0; x < live.length; x++) for (let y = x + 1; y < live.length; y++) {
      const a = live[x], b = live[y], da = prep[a].distD[t], db = prep[b].distD[t];
      if (da === db || !(da > 0 && db > 0)) continue;
      const [L, S] = da > db ? [a, b] : [b, a];
      const st = states[pairIdx(L, S)], lower = L < S;
      const ds = lower ? st.dAB[t] : st.dBA[t], wsv = lower ? st.wAB[t] : st.wBA[t];
      if (!ds || !wsv) continue;
      const wUp = wsv === 1 || wsv === 3, dUp = ds === 1 || ds === 3;
      if (wUp && !dUp) { s += fwd[L][t] - fwd[S][t]; n++; }
    }
    if (n) { ser.push(s / n); pairsTot += n; }
  }
  const m = ser.reduce((a, b) => a + b, 0) / ser.length;
  const d = ser.map((v) => v - m), g = (k: number) => { let q = 0; for (let i = k; i < d.length; i++) q += d[i] * d[i - k]; return q / d.length; };
  let v = g(0); for (let k = 1; k <= H; k++) v += 2 * (1 - k / (H + 1)) * g(k);
  const bp = Math.round(m * 1e5) / 10, tt = Math.round((m / Math.sqrt(v / d.length)) * 100) / 100;
  check("R1 SMA 50 combo cell (21 d) = study rev. 8", bp === target.spreadBp && tt === target.t && ser.length === target.bars,
    `engine ${bp} bp t ${tt} on ${ser.length} days · study ${target.spreadBp} bp t ${target.t} on ${target.bars} days`);
}

// ── 3. features: exact antisymmetry on real data (default cfg, market HARSI on) ──
{
  const cfg = SETUPS_DEFAULTS;
  const mkt = JSON.parse(fs.readFileSync(MARKET, "utf8")).VNQ;
  const mktQ = marketHarsiQuintile(toLeg(mkt), cfg);
  const pick = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55].filter((k) => k < T);
  const prep = new Map<number, LegPrep>(pick.map((k) => [k, prepareLeg(axis, legs[k], weeks, cfg)]));
  const fAB = new Float64Array(K), fBA = new Float64Array(K);
  let checked = 0, bad = 0, nonzero = 0;
  const used = new Int32Array(K);
  for (let x = 0; x < pick.length; x++) for (let y = x + 1; y < pick.length; y++) {
    const a = pick[x], b = pick[y];
    const st = pairState(axis, legs[a], legs[b], prep.get(a)!, prep.get(b)!, weeks, cfg);
    for (let t = 300; t < N; t += 7) {
      pairFeatures(prep.get(a)!, prep.get(b)!, st, true, t, mktQ, cfg, fAB);
      pairFeatures(prep.get(b)!, prep.get(a)!, st, false, t, mktQ, cfg, fBA);
      checked++;
      for (let k = 0; k < K; k++) { if (Math.abs(fAB[k] + fBA[k]) > 1e-12) bad++; if (fAB[k] !== 0) { nonzero++; used[k]++; } }
    }
  }
  check("features are exactly antisymmetric (f(B,A) = −f(A,B))", bad === 0 && checked > 1000, `${checked} pair-days, ${bad} mismatches`);
  const dead = FEATURES.filter((_, k) => used[k] === 0).map((f) => f.id);
  check("every feature fires somewhere", dead.length === 0, dead.length ? `never: ${dead.join(", ")}` : `${nonzero} non-zero values`);
}

// ── 4. model: ridge solver and walk-forward fit recover known weights ──
{
  // ridge with λ = 0 on an identity-like system
  const xtx = new Float64Array(K * K), xty = new Float64Array(K);
  for (let i = 0; i < K; i++) { xtx[i * K + i] = 2; xty[i] = 2 * (i + 1); }
  const b = ridge(xtx, xty, 0);
  check("ridge solves a diagonal system", b.every((v, i) => Math.abs(v - (i + 1)) < 1e-9));
  // synthetic: y = 0.01·f0 − 0.005·f5 + noise; other features noise
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const dates: DateStats[] = [];
  const f = new Float64Array(K);
  for (let d = 0; d < 120; d++) {
    const ds: DateStats = { t: d * 21, n: 0, xtx: new Float64Array(K * K), xty: new Float64Array(K) };
    for (let p = 0; p < 300; p++) {
      for (let k = 0; k < K; k++) f[k] = rnd() < 0.5 ? (rnd() < 0.5 ? 1 : -1) : 0;
      const y = 0.01 * f[0] - 0.005 * f[5] + (rnd() - 0.5) * 0.08;
      for (let i = 0; i < K; i++) { ds.xty[i] += f[i] * y; for (let j = 0; j < K; j++) ds.xtx[i * K + j] += f[i] * f[j]; }
      ds.n++;
    }
    dates.push(ds);
  }
  const mdl = fitModel(dates, 21, 21);
  const others = Array.from(mdl.t).filter((_, k) => k !== 0 && k !== 5).map(Math.abs);
  check("fit recovers the planted weights", Math.abs(mdl.mean[0] - 0.01) < 0.002 && Math.abs(mdl.mean[5] + 0.005) < 0.002 && mdl.t[0] > 5 && mdl.t[5] < -3,
    `w0 ${mdl.mean[0].toFixed(4)} (t ${mdl.t[0].toFixed(1)}), w5 ${mdl.mean[5].toFixed(4)} (t ${mdl.t[5].toFixed(1)}), max |t| elsewhere ${Math.max(...others).toFixed(1)}`);
  f.fill(0); f[0] = 1;
  check("predict = w · f", Math.abs(predict(mdl, f) - mdl.w[0]) < 1e-15);
  check("month-ends", monthEnds(["2026-01-30", "2026-02-02", "2026-02-27", "2026-03-02"]).join(",") === "0,2,3");
}

// ── 5. full run + 6. look-ahead: asOf on full data = a run on data cut at that date ──
{
  const { runPairSetups } = await import("../client/src/lib/pairSetupsRun");
  const mkt = JSON.parse(fs.readFileSync(MARKET, "utf8")).VNQ;
  const asRow = (t: any) => ({ dates: t.dates, opens: t.o, highs: t.h, lows: t.l, closes: t.c, adjCloses: t.a });
  const allBars: Record<string, any> = Object.fromEntries(tickers.map((t) => [t, asRow(raw[t])]));
  const t1 = Date.now();
  const full = runPairSetups({ legs: tickers, bars: allBars, market: asRow(mkt) });
  const h1 = full.horizons[0];
  check("full run: every pair scored today, ranking covers every leg", h1.calls.length === (full.legs.length * (full.legs.length - 1)) / 2 && h1.order.length === full.legs.length,
    `${full.legs.length} legs, ${h1.calls.length} calls, dropped ${full.dropped.join(",") || "none"}, ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  check("full run: walk-forward validation has > 100 month-ends per horizon", full.horizons.every((x) => x.validation.topMinusBottom.dates > 100),
    full.horizons.map((x) => `${x.h}d: ${x.validation.topMinusBottom.dates} dates ${x.validation.firstDate}→${x.validation.lastDate}`).join(" · "));
  for (const x of full.horizons) {
    const v = x.validation;
    console.log(`     ${x.h}d  top−bottom ${v.topMinusBottom.mean?.toFixed(1)} bp (t ${v.topMinusBottom.t?.toFixed(2)}) · rank IC ${v.rankIC.mean?.toFixed(3)} (t ${v.rankIC.t?.toFixed(2)}) · pair IC ${v.pairIC.mean?.toFixed(3)} (t ${v.pairIC.t?.toFixed(2)}) · calls ${v.callSpread.mean?.toFixed(1)} bp hit +${v.callHit.mean?.toFixed(1)}pp vs 50% (t ${v.callHit.t?.toFixed(2)}) (${v.callsPerDate}/date) · t−b before 2021 ${v.early.topMinusBottom.mean?.toFixed(0)} bp (t ${v.early.topMinusBottom.t?.toFixed(2)}) / 2021 on ${v.late.topMinusBottom.mean?.toFixed(0)} bp (t ${v.late.topMinusBottom.t?.toFixed(2)})`);
  }
  // Parity with scripts/exp-pair-setups.ts E0 (docs/pair-setups-v2-results.md): development
  // window (before 2021) and holdout (2021 on), computed there by an independent loop.
  const EXP: Record<number, [number, number]> = { 21: [53, -0], 42: [101, 42], 63: [158, -65] };
  check("before/after-2021 split = experiment script E0 (dev / holdout, ±1 bp)", full.horizons.every((x) => {
    const [e, l] = EXP[x.h]; return Math.abs((x.validation.early.topMinusBottom.mean ?? NaN) - e) < 1 && Math.abs((x.validation.late.topMinusBottom.mean ?? NaN) - l) < 1;
  }), full.horizons.map((x) => `${x.h}d ${x.validation.early.topMinusBottom.mean?.toFixed(1)} / ${x.validation.late.topMinusBottom.mean?.toFixed(1)}`).join(" · "));
  const m1 = h1.model!;
  check("per-criterion before/after weights cover the model's dates", m1.pre.nDates + m1.post.nDates === m1.nDates && m1.pre.mean.length === m1.mean.length,
    `${m1.pre.nDates} + ${m1.post.nDates} = ${m1.nDates} month-ends`);
  // Pair-calls Side column: each leg's distance + percentile at asOf = lib/pairMaState (the legs-vs-MA strip)
  {
    const { pairMaState } = await import("../client/src/lib/pairMaState");
    let worst = 0, nn = 0, atAsOf = 0;
    full.legs.forEach((t, k) => {
      const r = raw[t]; if (r.dates[r.dates.length - 1] < full.asOf || !r.dates.includes(full.asOf)) return; atAsOf++;
      const ser = r.dates.map((d: string, i: number) => ({ time: d, value: r.a[i], raw: r.c[i] })).filter((p: any) => p.time <= full.asOf && p.value > 0 && p.raw > 0);
      const st = pairMaState(ser, ser);
      if (!st.a || !Number.isFinite(full.legDist[k])) return;
      worst = Math.max(worst, Math.abs(st.a.dist - full.legDist[k]), Number.isFinite(st.a.pct) || Number.isFinite(full.legPct[k]) ? Math.abs(st.a.pct - full.legPct[k]) : 0);
      nn++;
    });
    check("Side column inputs (leg distance + percentile at asOf) = lib/pairMaState, every leg with a bar that day", nn === atAsOf && nn > 50 && worst < 1e-9, `${nn}/${atAsOf} legs, worst |Δ| ${worst.toExponential(1)}`);
  }

  const D = "2022-06-30";
  const enough = tickers.filter((t) => raw[t].dates.filter((d: string) => d <= D).length > SETUPS_DEFAULTS.pctBurnIn + 60);
  const cutRow = (t: any) => { const k = t.dates.findIndex((d: string) => d > D); const e = k < 0 ? t.dates.length : k; return { dates: t.dates.slice(0, e), opens: t.o.slice(0, e), highs: t.h.slice(0, e), lows: t.l.slice(0, e), closes: t.c.slice(0, e), adjCloses: t.a.slice(0, e) }; };
  const A = runPairSetups({ legs: enough, bars: Object.fromEntries(enough.map((t) => [t, asRow(raw[t])])), market: asRow(mkt), asOf: D });
  const B = runPairSetups({ legs: enough, bars: Object.fromEntries(enough.map((t) => [t, cutRow(raw[t])])), market: cutRow(mkt) });
  let same = 0, diff = 0, firstDiff = "";
  for (let hi = 0; hi < A.horizons.length; hi++) {
    const a = A.horizons[hi].calls, b = B.horizons[hi].calls;
    const kb = new Map(b.map((c) => [`${c.i},${c.j}`, c]));
    for (const c of a) {
      const o = kb.get(`${c.i},${c.j}`);
      if (o && o.edgeBp === c.edgeBp && o.z === c.z) same++;
      else { diff++; if (!firstDiff) firstDiff = `${A.legs[c.i]}/${A.legs[c.j]} h${A.horizons[hi].h}: ${c.edgeBp}/${c.z} vs ${o?.edgeBp}/${o?.z}`; }
    }
  }
  check(`no look-ahead: asOf ${D} on full data = data cut at ${D} (all horizons)`, diff === 0 && same > 1000 && A.asOf === B.asOf,
    `${same} identical calls, ${diff} different${firstDiff ? ` (first ${firstDiff})` : ""}; asOf ${A.asOf}/${B.asOf}`);
  const sameSide = A.legDist.every((v, k) => (Number.isNaN(v) && Number.isNaN(B.legDist[k])) || v === B.legDist[k]) && A.legPct.every((v, k) => (Number.isNaN(v) && Number.isNaN(B.legPct[k])) || v === B.legPct[k]);
  check(`no look-ahead in the Side column: leg distances / percentiles at asOf ${D} = data cut there`, sameSide && A.legs.join() === B.legs.join(), `${A.legs.length} legs`);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL OK");
process.exit(fails ? 1 : 0);
