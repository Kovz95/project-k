// Ratings / Short-interest verdict backtests: t-stats adjusted for overlapping
// forward windows (Newey–West, lag = the overlap) — docs/plain-english-headers-plan.md §4b #20.
//   1. Synthetic AR(1) daily returns, overlapping h-day forward windows sampled
//      every bar: the NW t is materially smaller than the naive t and close to
//      the t from non-overlapping sampling (Bartlett weights at lag = overlap
//      leave it ~20% above the non-overlapping t — a known kernel property).
//   2. iid data, h = 1 (no overlap): NW t ≈ plain t.
//   3. runSIVerdictBacktest state + baseline t = nwOverlapT(values, overlapLag(h, step))
//      (neweyWestT, null below 5 non-overlapping windows).
//   4. The Attribution backtest output is bit-identical to the pre-change code
//      (frozen SHA-256 of its JSON; month-clustered t untouched).
// Run: npx tsx scripts/test-backtest-nw-t.ts
import { createHash } from "node:crypto";
import { neweyWestT } from "../client/src/lib/pairRank";
import { summarizeForwardStats, monthClusteredT, nwOverlapT, runAttributionVerdictBacktest } from "../client/src/lib/attributionBacktest";
import { runSIVerdictBacktest, overlapLag, SI_STATES, DEFAULT_SI_BT } from "../client/src/lib/siBacktest";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };

// Deterministic PRNG + standard normals.
function rng(seed: number) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
}
const plainT = (v: number[]) => {
  const n = v.length, m = v.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return m / (sd / Math.sqrt(n));
};

// ── 1. AR(1) returns, overlapping h-day windows ──
{
  const h = 21, N = 30000, phi = 0.2, drift = 0.02;
  const naive: number[] = [], nw: number[] = [], nonOv: number[] = [];
  for (let seed = 1; seed <= 8; seed++) {
    const z = rng(seed);
    const r: number[] = []; let e = 0;
    for (let i = 0; i < N; i++) { e = phi * e + z(); r.push(drift + e); }
    const cum = [0]; for (const x of r) cum.push(cum[cum.length - 1] + x);
    const fwd: number[] = []; for (let i = 0; i + h <= N; i++) fwd.push(cum[i + h] - cum[i]);
    naive.push(plainT(fwd));
    nw.push(summarizeForwardStats(fwd, 8, undefined, 0, overlapLag(h, 1))!.tStat!);
    nonOv.push(plainT(fwd.filter((_, i) => i % h === 0)));
  }
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const aN = avg(naive), aW = avg(nw), aO = avg(nonOv);
  console.log(`     avg t over 8 seeds: naive ${aN.toFixed(2)} · NW ${aW.toFixed(2)} · non-overlapping ${aO.toFixed(2)}`);
  check("NW t materially smaller than naive t (≤ 1/2.5)", aW < aN / 2.5, `${aW.toFixed(2)} vs ${aN.toFixed(2)}`);
  check("NW t close to non-overlapping t (within 30%)", Math.abs(aW / aO - 1) < 0.3, `${aW.toFixed(2)} vs ${aO.toFixed(2)}`);
  check("every seed: NW < naive", nw.every((t, i) => t < naive[i]));
}

// ── 2. iid, h = 1 ──
{
  const z = rng(42);
  const x: number[] = []; for (let i = 0; i < 5000; i++) x.push(0.03 + z());
  check("overlapLag(1, 1) = 0", overlapLag(1, 1) === 0);
  const tNW = summarizeForwardStats(x, 8, undefined, 0, overlapLag(1, 1))!.tStat!;
  check("iid h=1: NW t ≈ plain t", Math.abs(tNW - plainT(x)) < 1e-9, `${tNW} vs ${plainT(x)}`);
  // Small lag on iid data barely moves it either.
  const t5 = summarizeForwardStats(x, 8, undefined, 0, 5)!.tStat!;
  check("iid, lag 5: NW t within 15% of plain t", Math.abs(t5 / plainT(x) - 1) < 0.15, `${t5.toFixed(3)} vs ${plainT(x).toFixed(3)}`);
}

// ── overlapLag in sample units ──
check("overlapLag(63, 5) = 12", overlapLag(63, 5) === 12);
check("overlapLag(21, 1) = 20", overlapLag(21, 1) === 20);
check("overlapLag(3, 5) = 0 (step ≥ h: no overlap)", overlapLag(3, 5) === 0);
check("months path ignores nwLag (Attribution keeps clustered t)", (() => {
  const v = [1, -2, 3, 0.5, 2, -1, 4, 1, 0, 2, 3, -0.5];
  const m = v.map((_, i) => `2021-${String(1 + (i >> 1)).padStart(2, "0")}`);
  return summarizeForwardStats(v, 8, m, 0.3, 7)!.tStat === monthClusteredT(v, m, 0.3);
})());
{
  const v = Array.from({ length: 64 }, (_, i) => Math.sin(i) + 0.2);
  check("NW t null below 5 non-overlapping windows (n=64, lag 12 → needs 65)", nwOverlapT(v, 12) === null);
  check("NW t present at exactly 5 windows (n=65, lag 12)", nwOverlapT([...v, 0.1], 12) === neweyWestT([...v, 0.1], 12));
  check("summarizeForwardStats nwLag path uses nwOverlapT", summarizeForwardStats(v, 8, undefined, 0, 12)!.tStat === null
    && summarizeForwardStats(v, 8, undefined, 0, 3)!.tStat === neweyWestT(v, 3));
}

// ── 3. SI backtest wiring ──
{
  const z = rng(7);
  const si: { time: string; value: number }[] = [], close: { time: string; value: number }[] = [];
  const d0 = Date.UTC(2010, 0, 4);
  let s = 5, lp = Math.log(50), e = 0;
  for (let i = 0; i < 2500; i++) {
    const t = new Date(d0 + i * 86400000).toISOString().slice(0, 10);
    if (i % 10 === 0) s = Math.max(0.5, s + 0.4 * z());
    e = 0.1 * e + z(); lp += 0.0003 + 0.015 * e;
    si.push({ time: t, value: s }); close.push({ time: t, value: Math.exp(lp) });
  }
  const p = { ...DEFAULT_SI_BT, pctileWindow: 252 };
  const res = runSIVerdictBacktest(si, close, p);
  check("SI backtest ran", !!res);
  if (res) {
    let ok = true, cells = 0;
    for (const h of p.horizons) {
      const lag = overlapLag(h, p.stepDays);
      const all = res.samples.filter((x) => x.fwd[h] != null).map((x) => x.fwd[h] as number);
      if (res.baseline[h] && res.baseline[h]!.tStat !== nwOverlapT(all, lag)) ok = false;
      for (const st of SI_STATES) {
        const c = res.states[st][h]; if (!c) continue; cells++;
        const v = res.samples.filter((x) => x.state === st && x.fwd[h] != null).map((x) => x.fwd[h] as number);
        if (c.tStat !== nwOverlapT(v, lag)) ok = false;
      }
    }
    check(`SI state + baseline t = nwOverlapT(lag = overlapLag(h, step)) (${cells} state cells)`, ok && cells > 0);
    const b63 = res.baseline[63]!;
    const v63 = res.samples.filter((x) => x.fwd[63] != null).map((x) => x.fwd[63] as number);
    console.log(`     SI baseline 63d: NW t ${b63.tStat?.toFixed(2)} vs plain t ${plainT(v63).toFixed(2)}`);
    check("SI baseline 63d |NW t| < |plain t|", Math.abs(b63.tStat ?? 0) < Math.abs(plainT(v63)));
  }
}

// ── 4. Attribution backtest bit-identical ──
function attrFixture() {
  const out: string[] = [];
  for (const [seed, step, horizons] of [[11, 5, [21, 63, 126]], [12, 1, [21]], [13, 10, [5, 63]]] as const) {
    const z = rng(seed);
    const n = 1400;
    const dates: string[] = [], close: number[] = [], multiple: number[] = [], estimate: number[] = [];
    const d0 = Date.UTC(2015, 0, 1);
    let le = Math.log(10), lm = Math.log(15);
    for (let i = 0; i < n; i++) {
      dates.push(new Date(d0 + i * 86400000 * 1.4).toISOString().slice(0, 10));
      le += 0.0003 + 0.006 * z(); lm += 0.012 * z() - 0.002 * (lm - Math.log(15));
      estimate.push(Math.exp(le)); multiple.push(Math.exp(lm)); close.push(Math.exp(le + lm));
    }
    const res = runAttributionVerdictBacktest({ dates, close, multiple, estimate } as any,
      { rollingDays: 63, horizons: [...horizons], shareThreshold: 0.6, stepDays: step, minN: 8, primaryHorizon: horizons[0] });
    out.push(JSON.stringify(res));
  }
  return createHash("sha256").update(out.join("\n")).digest("hex");
}
// Frozen from the pre-change code (git HEAD 5ae23b44 attributionBacktest.ts).
const ATTR_SHA = "ee35e087d06e13fd4be1ee941569883d90683e61c7d9405b6a9fa1bb6b28599b";
const got = attrFixture();
check("Attribution backtest output bit-identical to the pre-change code", got === ATTR_SHA, got);

console.log(fails ? `\n${fails} failure(s)` : "\nall backtest NW-t checks passed");
if (fails) process.exit(1);
