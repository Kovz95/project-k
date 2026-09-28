// Phase 0 engine probes for docs/oscillators-pairs-verify-plan.md (E-1..E-10).
//   npx tsx --tsconfig tsconfig.json verify-op-engines.mts
import { computeRSI, computeROC, computeMACD, computeStochastic } from "@/lib/indicators";
import { computeRSI as rsiRegime } from "@/lib/rsiRegimeSweep";
import { computeRSI14 as rsiCombo } from "@/lib/comboSweep";
import { summarizeSignalsOsc, computeForwardProfileOsc } from "@/lib/oscillatorMath";
import { harsiCompute } from "@/lib/harsi";
import { computeROC as rocDetect } from "@/lib/rocSignalDetect";
import { alignSeries, computeRatio, computeSpread } from "@/lib/pairMath";
import { ratioSeries } from "@/lib/pairValuation";
import { computeDeMarker, computeTDREI } from "@/lib/quantIndicators";
import { engleGranger } from "./server/cointegration";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`); };
function dates(n: number): string[] { const out: string[] = []; const d = new Date(Date.UTC(2020, 0, 1)); while (out.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; }
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function walk(n: number, vol = 0.01, seed = 7, start = 100): number[] { const r = lcg(seed); const o = [start]; for (let i = 1; i < n; i++) o.push(o[i - 1] * (1 + (r() - 0.5) * 2 * vol)); return o; }
const pts = (v: number[]) => { const ds = dates(v.length); return v.map((x, i) => ({ time: ds[i], value: x })); };
const bars = (v: number[], spread = 0.004) => { const ds = dates(v.length); return v.map((c, i) => ({ time: ds[i], open: c, high: c * (1 + spread), low: c * (1 - spread), close: c })); };
const maxAbs = (a: (number | null | undefined)[], b: (number | null | undefined)[], from: number) => { let m = 0; for (let i = from; i < Math.min(a.length, b.length); i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; m = Math.max(m, Math.abs(x - y)); } return m; };

// E-1 RSI seed on a lossless warm-up
{
  const up = Array.from({ length: 40 }, (_, i) => 100 + i); // monotone up: no losses
  const r = computeRSI(pts(up), 14);
  check(r.length > 0 && r[0].value === 100 && r[1].value === 100, "E-1 RSI = 100 exactly through a lossless warm-up", `first=${r[0]?.value}`);
}
// E-2 RSI parity across implementations
{
  const v = walk(500, 0.012, 11);
  const canon = computeRSI(pts(v), 14).map((d) => d.value);
  const canonAligned: (number | null)[] = new Array(14).fill(null).concat(canon); // indicators.ts starts at index `period`
  const regime = rsiRegime(v, 14);
  const combo = rsiCombo(v);
  const d1 = maxAbs(canonAligned, regime, 60), d2 = maxAbs(canonAligned, combo, 60);
  console.log(`E-2 RSI parity (max |Δ| after bar 60): rsiRegimeSweep=${d1.toExponential(2)} comboSweep=${d2.toExponential(2)}`);
  check(d1 < 1e-9 && d2 < 1e-9, "E-2 RSI(14) identical across indicators.ts / rsiRegimeSweep / comboSweep after warm-up");
}
// E-3 stoch zone mode alias
{
  const v = walk(400, 0.02, 5);
  const b = bars(v);
  const { k, d } = computeForwardProfileOsc(b.map((x) => x.high) as any, b.map((x) => x.low) as any, b.map((x) => x.close) as any, 14, 3, 3) as any; // stoch overload
  const plain = summarizeSignalsOsc(k, d, 20, 80, "something_else", 20) as any[];
  const zoneA = summarizeSignalsOsc(k, d, 20, 80, "kd_cross_in_zone", 20) as any[];
  const zoneB = summarizeSignalsOsc(k, d, 20, 80, "k_crosses_d_in_zone", 20) as any[];
  check(JSON.stringify(zoneA) === JSON.stringify(zoneB), "E-3 k_crosses_d_in_zone ≡ kd_cross_in_zone", `${zoneA.length} vs ${zoneB.length}`);
  check(zoneA.length < plain.length, "E-3 zone-gated mode yields fewer signals than the plain K/D cross", `${zoneA.length} < ${plain.length}`);
}
// E-4 summarize carries the full horizon profile
{
  const sigs = [{ type: "a", index: 10 }, { type: "a", index: 20 }, { type: "b", index: 30 }] as any;
  const prof = [{ horizon: "5d", mean: 1, median: 1, n: 3, hitRate: 1 }, { horizon: "10d", mean: 2, median: 2, n: 3, hitRate: 1 }, { horizon: "20d", mean: 3, median: 3, n: 3, hitRate: 1 }] as any;
  const s = summarizeSignalsOsc(sigs, prof) as any[];
  check(s.length === 2 && s.every((x) => x.profile.length === 3), "E-4 each signal type carries all horizons (not sliced by count)", s.map((x) => `${x.signalType}:${x.profile.length}`).join(","));
}
// E-5 HARSI direct call
{
  const v = walk(300, 0.015, 3); const b = bars(v);
  const h = harsiCompute(b.map((x) => x.close), b.map((x) => x.high), b.map((x) => x.low), { rsiLength: 7, stochLength: 14 });
  const ok = (a: any) => Array.isArray(a) && a.length === v.length && a.filter((x: any) => typeof x === "number" && Number.isFinite(x)).length > 100;
  check(ok(h.rsi) && ok(h.stochK) && ok(h.stochD) && ok(h.haClose), "E-5 harsiCompute(closes, highs, lows, opts) returns rsi/stochK/stochD/haClose of input length", `rsi=${h.rsi?.length}`);
}
// E-6 ROC units
{
  const v = Array.from({ length: 30 }, (_, i) => 100 * Math.pow(1.01, i));
  const a = computeROC(pts(v), 12); const lastA = a[a.length - 1]?.value;
  const r = rocDetect(v, 12); const lastR = r[r.length - 1];
  const expectPct = (Math.pow(1.01, 12) - 1) * 100;
  console.log(`E-6 ROC units: indicators.computeROC=${lastA?.toFixed(4)} rocSignalDetect.computeROC=${(lastR as number)?.toFixed(4)} (true move ${expectPct.toFixed(4)}% / ${(expectPct / 100).toFixed(6)} frac)`);
  check(Math.abs((lastA ?? 0) - expectPct) < 1e-6 || Math.abs((lastA ?? 0) - expectPct / 100) < 1e-9, "E-6 indicators.computeROC is either percent or fraction of the true move");
  check(Math.abs(((lastR as number) ?? 0) - expectPct) < 1e-6 || Math.abs(((lastR as number) ?? 0) - expectPct / 100) < 1e-9, "E-6 rocSignalDetect.computeROC is either percent or fraction of the true move");
}
// E-7 ratio engines on a synthetic pair with a negative stretch
{
  const ds = dates(60);
  const a = ds.map((t, i) => ({ time: t, value: i < 30 ? 10 + i : -5 + i }));
  const b = ds.map((t) => ({ time: t, value: 2 }));
  const alDefault = alignSeries(a, b);
  const alKeep = alignSeries(a, b, { keepNonPositive: true });
  const e = ratioSeries(a as any, b as any);
  check(alDefault.length === a.filter((p) => p.value > 0).length, "E-7 pairMath.alignSeries drops non-positive legs by default", `${alDefault.length}/${a.length}`);
  check(alKeep.length === a.length && computeSpread(alKeep).length === a.length, "E-7 alignSeries({keepNonPositive}) keeps every point for spread output");
  check(e.length === a.length && Math.abs(e[59].value - (54 / 2)) < 1e-9, "E-7 pairValuation.ratioSeries keeps negatives and divides exactly", `${e.length} pts, last ${e[59]?.value}`);
  const rA = computeRatio(alDefault);
  check(rA.every((p) => Number.isFinite(p.value) && p.value > 0), "E-7 pairMath ratio finite/positive on the default alignment");
}
// E-8 half-life formulas on an AR(1) residual with known phi
{
  const phi = 0.9, n = 800, r = lcg(21); const e: number[] = [0];
  for (let i = 1; i < n; i++) e.push(phi * e[i - 1] + (r() - 0.5) * 0.2);
  // legs: logB random walk, logA = logB + e  → EG residual ≈ e
  const logB = walk(n, 0.01, 8).map(Math.log); const logA = logB.map((x, i) => x + e[i]);
  const eg = engleGranger(logA, logB) as any;
  const hlTrue = -Math.log(2) / Math.log(phi);
  const hlOU = eg.ouHalfLife;
  console.log(`E-8 EG: pValue=${eg.adfPValue?.toFixed?.(3)} adfStat=${eg.adfStat?.toFixed?.(2)} halfLife=${hlOU} (true ${hlTrue.toFixed(2)}) hurst=${eg.hurstH?.toFixed?.(2)}`);
  check(typeof hlOU === "number" && Math.abs(hlOU - hlTrue) / hlTrue < 0.35, "E-8 server OU half-life within 35% of the true AR(1) half-life", `${hlOU} vs ${hlTrue.toFixed(2)}`);
  check(typeof eg.adfPValue === "number" && eg.adfPValue < 0.05, "E-8 cointegrated synthetic pair rejected at 5%", `p=${eg.adfPValue}`);
  const hlAlt = -Math.log(2) / Math.log(1 + (phi - 1)); // PairsScreener/Heatmap formula with beta = phi−1
  check(Math.abs(hlAlt - hlTrue) < 1e-9, "E-8 −ln2/ln(1+β) with β=φ−1 equals −ln2/ln(φ) (the two page formulas agree when β is the AR(1) slope on levels)");
}
// E-9 Pair Rank golden tests run separately (scripts/test-pair-rank.ts) — recorded in the plan.
// E-10 DeMarker / TD REI bounds
{
  const v = walk(400, 0.02, 9); const b = bars(v);
  const dm = computeDeMarker(b, 13).map((d) => d.value).filter((x) => Number.isFinite(x));
  const rei = computeTDREI(b, 5).map((d) => d.value).filter((x) => Number.isFinite(x));
  check(dm.length > 300 && dm.every((x) => x >= 0 && x <= 1), "E-10 DeMarker ∈ [0,1]", `${Math.min(...dm).toFixed(3)}..${Math.max(...dm).toFixed(3)}`);
  check(rei.length > 300 && rei.every((x) => x >= -100 && x <= 100), "E-10 TD REI ∈ [−100,100]", `${Math.min(...rei).toFixed(1)}..${Math.max(...rei).toFixed(1)}`);
  const m = computeMACD(pts(v), 12, 26, 9); const st = computeStochastic(pts(v), 14, 3) as any;
  check(m.macdLine.length > 300 && m.histogram.length > 300, "E-10 MACD produces line + histogram");
  check(Array.isArray(st?.k ?? st) , "E-10 computeStochastic returns k/d");
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
