// Pair Setups v2 — pre-registered model experiments (docs/pair-setups-v2-plan.md, Part A).
//   npx tsx scripts/exp-pair-setups.ts <prices.json> <market.json> [--holdout E0,E1]
// Builds the month-end feature panel once with lib/pairSetups (the app's engine), then fits
// every variant with v1's purged walk-forward. Development = OOS month-ends before 2021;
// the holdout (2021 →) is printed ONLY for the variants named with --holdout.
import fs from "fs";
import {
  buildWeekAxis, prepareLeg, pairState, pairFeatures, marketHarsiQuintile, ridge, monthEnds,
  K, SETUPS_DEFAULTS, FEATURES, type LegBars, type PairState,
} from "../client/src/lib/pairSetups";

const args = process.argv.slice(2);
const [PRICES, MARKET] = args;
const hIdx = args.indexOf("--holdout");
const HOLDOUT = hIdx >= 0 ? (args[hIdx + 1] ?? "").split(",").filter(Boolean) : [];
const HOLDOUT_START = "2021-01-01";
const HS = [21, 42, 63];
const MIN_TRAIN = 24;
const cfg = SETUPS_DEFAULTS;

// ── data (same adjustment as the app) ──
const raw: Record<string, any> = JSON.parse(fs.readFileSync(PRICES, "utf8"));
const mktRaw = JSON.parse(fs.readFileSync(MARKET, "utf8")).VNQ;
const tickersAll = Object.keys(raw).filter((t) => raw[t].dates.length > cfg.pctBurnIn + 60);
const axis = [...new Set(tickersAll.flatMap((t) => raw[t].dates as string[]))].sort();
const N = axis.length, idxOf = new Map(axis.map((d, i) => [d, i]));
const toLeg = (t: any): LegBars => {
  const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN);
  for (let k = 0; k < t.dates.length; k++) {
    const cc = t.c[k], a = t.a[k], i = idxOf.get(t.dates[k]);
    if (i == null || !(cc > 0) || !(a > 0)) continue;
    const f = a / cc;
    c[i] = a; h[i] = t.h[k] > 0 ? t.h[k] * f : a; l[i] = t.l[k] > 0 ? t.l[k] * f : a; o[i] = t.o?.[k] > 0 ? t.o[k] * f : a;
  }
  return { o, h, l, c };
};
const legs = tickersAll, n = legs.length;
const bars = legs.map((t) => toLeg(raw[t]));
const group = legs.map((t) => raw[t].meta?.subindustry ?? "?");
const weeks = buildWeekAxis(axis);
const t0 = Date.now();
const prep = bars.map((b) => prepareLeg(axis, b, weeks, cfg));
const mktQ = marketHarsiQuintile(toLeg(mktRaw), cfg);
const me = monthEnds(axis), M = me.length, T = N - 1;
const P = (n * (n - 1)) / 2;
const pairIdx = (a: number, b: number) => a * n - (a * (a + 1)) / 2 + (b - a - 1);
const pa = new Int32Array(P), pb = new Int32Array(P);
for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const p = pairIdx(a, b); pa[p] = a; pb[p] = b; }

// ── month-end panel: features, targets, leg returns, pair vol, regime ──
const F = new Float32Array(M * P * K);
const valid = new Uint8Array(M * P);
const lc = bars.map((b) => Float64Array.from(b.c, (v) => (v > 0 ? Math.log(v) : NaN)));
const fwdLeg = (k: number, t: number, h: number) => (t + 1 + h <= T ? lc[k][t + 1 + h] - lc[k][t + 1] : NaN);
const Y = HS.map(() => new Float32Array(M * P).fill(NaN));
const R = HS.map(() => new Float32Array(M * n).fill(NaN));
const VOL = new Float32Array(M * P).fill(NaN);
const f = new Float64Array(K);
for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
  const st0 = pairState(axis, bars[a], bars[b], prep[a], prep[b], weeks, cfg);
  const st: PairState = { dAB: st0.dAB, dBA: st0.dBA, wAB: st0.wAB, wBA: st0.wBA };
  const p = pairIdx(a, b);
  for (let mi = 0; mi < M; mi++) {
    const t = me[mi];
    if (!(bars[a].c[t] > 0) || !(bars[b].c[t] > 0)) continue;
    const nz = pairFeatures(prep[a], prep[b], st, true, t, mktQ, cfg, f);
    if (!nz) continue;
    valid[mi * P + p] = 1;
    for (let k = 0; k < K; k++) F[(mi * P + p) * K + k] = f[k];
    HS.forEach((h, hi) => { Y[hi][mi * P + p] = fwdLeg(a, t, h) - fwdLeg(b, t, h); });
    // trailing 63-day volatility of the pair's daily log ratio
    let s = 0, s2 = 0, cnt = 0;
    for (let i = Math.max(1, t - 62); i <= t; i++) {
      const r = (lc[a][i] - lc[b][i]) - (lc[a][i - 1] - lc[b][i - 1]);
      if (Number.isFinite(r)) { s += r; s2 += r * r; cnt++; }
    }
    if (cnt > 30) VOL[mi * P + p] = Math.sqrt(Math.max(0, s2 / cnt - (s / cnt) ** 2));
  }
}
for (let mi = 0; mi < M; mi++) for (let k = 0; k < n; k++) HS.forEach((h, hi) => { R[hi][mi * n + k] = fwdLeg(k, me[mi], h); });
const regimeOf = (mi: number) => { const q = mktQ[me[mi]]; return q < 0 ? -1 : q >= 3 ? 2 : q === 0 ? 0 : 1; };
console.log(`panel: ${n} names, ${P} pairs, ${M} month-ends (${axis[me[0]]} → ${axis[me[M - 1]]}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ── variants ──
type Transform = (fb: Float32Array, off: number, out: number[]) => void;
interface Variant { name: string; desc: string; kv: number; transform: Transform; pairOK?: (a: number, b: number) => boolean; regime?: boolean; window?: number; shrink: (t: number) => number; volScale?: boolean; score: "tanh" | "edge" }
const base: Transform = (fb, o, out) => { for (let k = 0; k < K; k++) out[k] = fb[o + k]; };
const SPARSE = [0, 4, 5, 6, 8, 9, 10, 11, 14, 15];
const sparse: Transform = (fb, o, out) => { SPARSE.forEach((k, i) => { out[i] = fb[o + k]; }); };
const cells: Transform = (fb, o, out) => {
  base(fb, o, out);
  const ext = fb[o + 0], combo = fb[o + 6], sim = fb[o + 11], q1 = fb[o + 8], dm = fb[o + 5];
  out[K] = ext !== 0 && combo !== 0 && ext * combo > 0 ? combo : 0;      // extension × combo
  out[K + 1] = ext !== 0 && combo !== 0 && ext * combo < 0 ? combo : 0;  // extension × fade
  out[K + 2] = sim !== 0 ? combo : 0;                                     // similar momentum × combo
  out[K + 3] = q1 !== 0 ? dm : 0;                                         // both-Q1 × daily move
};
const t2 = (t: number) => (t * t) / (t * t + 1);
const VARIANTS: Variant[] = [
  { name: "E0", desc: "baseline v1", kv: K, transform: base, shrink: t2, score: "tanh" },
  { name: "E1", desc: "sparse 10 criteria", kv: SPARSE.length, transform: sparse, shrink: t2, score: "tanh" },
  { name: "E2", desc: "study cells (+4 interactions)", kv: K + 4, transform: cells, shrink: t2, score: "tanh" },
  { name: "E3", desc: "same sub-industry pairs only", kv: K, transform: base, pairOK: (a, b) => group[a] === group[b], shrink: t2, score: "tanh" },
  { name: "E4", desc: "regime-switched weights (market HARSI)", kv: K, transform: base, regime: true, shrink: t2, score: "tanh" },
  { name: "E5", desc: "rolling 60-month window", kv: K, transform: base, window: 60, shrink: t2, score: "tanh" },
  { name: "E6a", desc: "no shrinkage", kv: K, transform: base, shrink: () => 1, score: "tanh" },
  { name: "E6b", desc: "stronger shrinkage t²/(t²+4)", kv: K, transform: base, shrink: (t) => (t * t) / (t * t + 4), score: "tanh" },
  { name: "E7", desc: "vol-scaled target", kv: K, transform: base, volScale: true, shrink: t2, score: "tanh" },
  { name: "E8", desc: "ranking score = mean edge", kv: K, transform: base, shrink: t2, score: "edge" },
];

// ── stats ──
function nwT(x: number[], lag: number): number | null {
  const m0 = x.length;
  if (m0 < 6) return null;
  const m = x.reduce((a, b) => a + b, 0) / m0, d = x.map((v) => v - m);
  const g = (k: number) => { let s = 0; for (let i = k; i < m0; i++) s += d[i] * d[i - k]; return s / m0; };
  let v = g(0); for (let k = 1; k <= lag; k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  return v > 0 ? m / Math.sqrt(v / m0) : null;
}
const meanOf = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
function ranks(x: number[]): number[] { const o = x.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]); const r = new Array(x.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; }
function corr(a: number[], b: number[]): number | null { const m = a.length; if (m < 5) return null; const ma = meanOf(a), mb = meanOf(b); let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < m; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; } return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null; }

interface Series { tmb: number[]; ric: number[]; cs: number[]; hit: number[] }
const newSeries = (): Series => ({ tmb: [], ric: [], cs: [], hit: [] });

function runVariant(v: Variant) {
  const out = HS.map(() => ({ dev: newSeries(), hold: newSeries() }));
  const g: number[] = new Array(v.kv).fill(0);
  HS.forEach((h, hi) => {
    // per-date coefficients
    const coef: Array<{ mi: number; b: Float64Array; reg: number } | null> = new Array(M).fill(null);
    for (let mi = 0; mi < M; mi++) {
      const xtx = new Float64Array(v.kv * v.kv), xty = new Float64Array(v.kv);
      let cnt = 0;
      for (let p = 0; p < P; p++) {
        const id = mi * P + p;
        if (!valid[id]) continue;
        if (v.pairOK && !v.pairOK(pa[p], pb[p])) continue;
        let y = Y[hi][id];
        if (!Number.isFinite(y)) continue;
        if (v.volScale) { const vol = VOL[id]; if (!(vol > 0)) continue; y /= vol * Math.sqrt(h); }
        v.transform(F, id * K, g);
        for (let i = 0; i < v.kv; i++) { if (g[i] === 0) continue; xty[i] += g[i] * y; for (let j = 0; j < v.kv; j++) xtx[i * v.kv + j] += g[i] * g[j]; }
        cnt++;
      }
      if (cnt < 30) continue;
      for (let i = 0; i < xtx.length; i++) xtx[i] /= cnt;
      for (let i = 0; i < v.kv; i++) xty[i] /= cnt;
      coef[mi] = { mi, b: ridgeN(xtx, xty, v.kv, 0.05), reg: regimeOf(mi) };
    }
    if (process.env.DUMP_COEF && v.name === "E0") COEFS.push({ h, coef: coef.map((c) => (c ? { d: axis[me[c.mi]], b: Array.from(c.b) } : null)) });
    const lag = Math.max(1, Math.ceil(h / 21));
    for (let ti = 0; ti < M; ti++) {
      const t = me[ti];
      if (t + 1 + h > T) break;
      let use = coef.filter((c): c is NonNullable<typeof c> => !!c && me[c.mi] + 1 + h <= t && (!v.window || c.mi > ti - v.window));
      if (v.regime) { const r = regimeOf(ti); const same = use.filter((c) => c.reg === r); if (same.length >= 12) use = same; }
      if (use.length < MIN_TRAIN) continue;
      const w = new Float64Array(v.kv), se = new Float64Array(v.kv);
      for (let k = 0; k < v.kv; k++) {
        const xs = use.map((c) => c.b[k]), m = meanOf(xs), tt = nwT(xs, lag) ?? 0;
        se[k] = tt !== 0 ? Math.abs(m / tt) : Math.abs(m) + 1e-6;
        w[k] = m * v.shrink(tt);
      }
      // predict every pair at t
      const score = new Float64Array(n), cntN = new Int32Array(n);
      let sC = 0, hC = 0, nC = 0;
      for (let p = 0; p < P; p++) {
        const id = ti * P + p;
        if (!valid[id]) continue;
        if (v.pairOK && !v.pairOK(pa[p], pb[p])) continue;
        v.transform(F, id * K, g);
        let e = 0, var2 = 0;
        for (let k = 0; k < v.kv; k++) { e += w[k] * g[k]; var2 += (g[k] * se[k]) ** 2; }
        const z = var2 > 0 ? e / Math.sqrt(var2) : 0;
        const s = v.score === "edge" ? e : Math.tanh(z / 2);
        score[pa[p]] += s; score[pb[p]] -= s; cntN[pa[p]]++; cntN[pb[p]]++;
        const y = Y[hi][id];
        if (Number.isFinite(y) && Math.abs(z) >= 1) { const sy = z > 0 ? y : -y; sC += sy; nC++; if (sy > 0) hC++; }
      }
      const live: number[] = [], sc: number[] = [], rr: number[] = [];
      for (let k = 0; k < n; k++) { const r = R[hi][ti * n + k]; if (cntN[k] > 0 && Number.isFinite(r)) { live.push(k); sc.push(score[k] / cntN[k]); rr.push(r); } }
      if (live.length < 10) continue;
      const mr = meanOf(rr), ord = live.map((_, i) => i).sort((x, y) => sc[y] - sc[x]), q = Math.max(1, Math.floor(live.length / 5));
      const tmb = ord.slice(0, q).reduce((s, i) => s + rr[i] - mr, 0) / q - ord.slice(-q).reduce((s, i) => s + rr[i] - mr, 0) / q;
      const S = axis[t] < HOLDOUT_START ? out[hi].dev : out[hi].hold;
      S.tmb.push(tmb);
      const ic = corr(ranks(sc), ranks(rr)); if (ic != null) S.ric.push(ic);
      if (nC) { S.cs.push(sC / nC); S.hit.push(hC / nC - 0.5); }
    }
  });
  const summ = (s: Series, h: number) => { const lag = Math.max(1, Math.ceil(h / 21)); return { tmb: meanOf(s.tmb) * 1e4, tmbT: nwT(s.tmb, lag), ric: meanOf(s.ric), csT: nwT(s.cs, lag), cs: meanOf(s.cs) * 1e4, hit: meanOf(s.hit) * 100, dates: s.tmb.length }; };
  return HS.map((h, hi) => ({ h, dev: summ(out[hi].dev, h), hold: summ(out[hi].hold, h) }));
}

/** Ridge of arbitrary size (ridge() in lib/pairSetups is fixed to K). */
function ridgeN(xtx: Float64Array, xty: Float64Array, k: number, lambda: number): Float64Array {
  if (k === K) return ridge(xtx, xty, lambda);
  const A = new Float64Array(k * (k + 1));
  for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) A[i * (k + 1) + j] = xtx[i * k + j] + (i === j ? lambda : 0); A[i * (k + 1) + k] = xty[i]; }
  for (let col = 0; col < k; col++) {
    let piv = col; for (let r = col + 1; r < k; r++) if (Math.abs(A[r * (k + 1) + col]) > Math.abs(A[piv * (k + 1) + col])) piv = r;
    if (piv !== col) for (let j = 0; j <= k; j++) { const tmp = A[col * (k + 1) + j]; A[col * (k + 1) + j] = A[piv * (k + 1) + j]; A[piv * (k + 1) + j] = tmp; }
    const d = A[col * (k + 1) + col]; if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < k; r++) { if (r === col) continue; const fct = A[r * (k + 1) + col] / d; if (fct === 0) continue; for (let j = col; j <= k; j++) A[r * (k + 1) + j] -= fct * A[col * (k + 1) + j]; }
  }
  const b = new Float64Array(k); for (let i = 0; i < k; i++) { const d = A[i * (k + 1) + i]; b[i] = Math.abs(d) < 1e-12 ? 0 : A[i * (k + 1) + k] / d; }
  return b;
}

// ── run ──
const COEFS: Array<{ h: number; coef: Array<{ d: string; b: number[] } | null> }> = [];
const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "  —  " : (v >= 0 ? "+" : "") + v.toFixed(d));
const results: Record<string, ReturnType<typeof runVariant>> = {};
console.log("\nDEVELOPMENT (OOS month-ends before 2021) — ranking top−bottom fifth bp (t) · avg t · calls bp (t) · hit pp vs 50%");
for (const v of VARIANTS) {
  const r = runVariant(v);
  results[v.name] = r;
  const avgT = meanOf(r.map((x) => x.dev.tmbT ?? 0));
  console.log(`${v.name.padEnd(4)} ${v.desc.padEnd(40)} ` + r.map((x) => `${x.h}d ${fmt(x.dev.tmb, 0)} (t ${fmt(x.dev.tmbT, 2)})`).join("  ") + `  | avg t ${fmt(avgT, 2)} | calls ` + r.map((x) => `${fmt(x.dev.cs, 0)} (t ${fmt(x.dev.csT, 1)})`).join(" ") + ` | hit ` + r.map((x) => fmt(x.dev.hit, 1)).join(" ") + ` | ${r[0].dev.dates} dates`);
}
if (HOLDOUT.length) {
  console.log(`\nHOLDOUT (OOS month-ends ${HOLDOUT_START} →) — only for: ${HOLDOUT.join(", ")}`);
  for (const name of HOLDOUT) {
    const r = results[name];
    if (!r) { console.log(`${name}: unknown`); continue; }
    const avgT = meanOf(r.map((x) => x.hold.tmbT ?? 0));
    console.log(`${name.padEnd(4)} ` + r.map((x) => `${x.h}d ${fmt(x.hold.tmb, 0)} (t ${fmt(x.hold.tmbT, 2)}) IC ${fmt(x.hold.ric, 3)}`).join("  ") + `  | avg t ${fmt(avgT, 2)} | calls ` + r.map((x) => `${fmt(x.hold.cs, 0)} (t ${fmt(x.hold.csT, 1)})`).join(" ") + ` | hit ` + r.map((x) => fmt(x.hold.hit, 1)).join(" ") + ` | ${r[0].hold.dates} dates`);
  }
}
if (process.env.DUMP_COEF) {
  // per-criterion monthly coefficient before vs from 2021 (E0); bp per unit, NW t
  console.log("\nE0 per-criterion coefficient (bp per unit): before 2021 (t) → 2021 on (t)");
  for (let k = 0; k < K; k++) {
    const cells = COEFS.map(({ h, coef }) => {
      const pre = coef.filter((c) => c && c.d < HOLDOUT_START).map((c) => c!.b[k]), post = coef.filter((c) => c && c.d >= HOLDOUT_START).map((c) => c!.b[k]);
      const lag = Math.max(1, Math.ceil(h / 21));
      return `${h}d ${fmt(meanOf(pre) * 1e4, 1)} (${fmt(nwT(pre, lag), 1)}) → ${fmt(meanOf(post) * 1e4, 1)} (${fmt(nwT(post, lag), 1)})`;
    });
    console.log(`${FEATURES[k].label.slice(0, 58).padEnd(58)} ${cells.join("  ")}`);
  }
}
fs.writeFileSync(process.env.EXP_OUT ?? "exp-pair-setups.json", JSON.stringify({ variants: VARIANTS.map((v) => ({ name: v.name, desc: v.desc })), dev: Object.fromEntries(Object.entries(results).map(([k, r]) => [k, r.map((x) => ({ h: x.h, ...x.dev }))])), holdout: Object.fromEntries(HOLDOUT.map((k) => [k, results[k]?.map((x) => ({ h: x.h, ...x.hold }))])) }));
