// Sigma analogs kernel tests (docs/sigma-analogs-plan.md §4). Run: npx tsx scripts/test-sigma-analogs.ts
import { detectSigmaMoves, datesToBarIndices } from "../client/src/lib/sigmaDetect";
import { runSigmaAnalogs, analogBand, analogQueryKey, DEFAULT_ANALOG_QUERY, ANALOG_HORIZONS, type SigmaAnalogQuery } from "../client/src/lib/sigmaAnalogs";
import { weeklyDownsamplePrices } from "../client/src/lib/weeklyDownsample";
import { SIGMA_ANALOG_COLUMNS } from "../client/src/lib/sigmaColumns";
import { headerOf } from "../client/src/lib/columns/types";
import { computeStudyMask, newStudyCondition, studyConditionLabel } from "../client/src/lib/eventSources";

let failures = 0;
const check = (c: boolean, msg: string) => { if (c) console.log("  ok   " + msg); else { failures++; console.log("  FAIL " + msg); } };
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── Planted series: 400 bars of ±0.5% noise (deterministic LCG), with big days ─
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 2 ** 32; }; }
const rnd = lcg(7);
const N = 400;
const rets: number[] = new Array(N).fill(0).map(() => (rnd() - 0.5) * 1.0); // % returns, σ ≈ 0.29 %
// Planted events (index: % return). σ_rolling(60) ≈ 0.29 %, so 1 % ≈ 3.4σ, 0.75 % ≈ 2.6σ, 2 % ≈ 6.9σ.
const PLANT: Record<number, number> = { 100: -1.0, 101: -0.9, 160: -0.75, 220: 1.0, 280: -1.0, 340: -2.0, 390: -1.0 };
for (const [i, r] of Object.entries(PLANT)) rets[+i] = r;
const closes: number[] = [100];
for (let i = 1; i < N; i++) closes.push(closes[i - 1] * (1 + rets[i] / 100));
const dates = closes.map((_, i) => { const d = new Date(Date.UTC(2024, 0, 1 + i)); return d.toISOString().slice(0, 10); });
const bundle = { dates, closes };

console.log("\n§1 detector ≡ eventSources sigma branch (floor and band)");
{
  const cond = { ...newStudyCondition("sigma"), sigma: 2.5, sigmaWindow: 60, sigmaDirection: "down" as const, sigmaBasis: "rolling" as const };
  const a = computeStudyMask(cond, bundle);
  const b = detectSigmaMoves(closes, { sigma: 2.5, sigmaWindow: 60, sigmaDirection: "down", sigmaBasis: "rolling" });
  check(a.mask.every((m, i) => m === b.mask[i]) && a.value.every((v, i) => v === b.value[i]), "floor: masks + values identical");
  const condB = { ...cond, sigmaMax: 4 };
  const c = computeStudyMask(condB, bundle);
  const d = detectSigmaMoves(closes, { sigma: 2.5, sigmaMax: 4, sigmaWindow: 60, sigmaDirection: "down", sigmaBasis: "rolling" });
  check(c.mask.every((m, i) => m === d.mask[i]), "band: masks identical");
  const floorFires = a.mask.filter(Boolean).length, bandFires = c.mask.filter(Boolean).length;
  check(floorFires > bandFires && bandFires > 0, `band drops the 6.9σ day (floor ${floorFires}, band ${bandFires})`);
  check(!c.mask[340] && a.mask[340], "the −2 % day is in the floor set and out of the 2.5–4σ band");
  check(studyConditionLabel(condB) === "−2.5–4σ 1d (60d)", `label: ${studyConditionLabel(condB)}`);
  check(studyConditionLabel(cond) === "−2.5σ 1d (60d)", `floor label unchanged: ${studyConditionLabel(cond)}`);
  check(b.z[100] != null && b.z[100]! < -3 && b.z[99] != null && Math.abs(b.z[99]!) < 2, "z-scores exposed per bar");
  // No look-ahead: changing the tail never changes earlier masks.
  const closes2 = closes.slice(); for (let i = 395; i < N; i++) closes2[i] *= 1.5;
  const e = detectSigmaMoves(closes2, { sigma: 2.5, sigmaWindow: 60, sigmaDirection: "down", sigmaBasis: "rolling" });
  check(e.mask.slice(0, 395).every((m, i) => m === b.mask[i]), "no look-ahead on the rolling basis");
}

console.log("\n§2 analog band");
{
  check(JSON.stringify(analogBand(-3.1, { match: "band", bandWidth: 0.5 })) === JSON.stringify({ lo: 2.6, hi: 3.6 }), "−3.1σ → 2.6–3.6σ");
  check(JSON.stringify(analogBand(1.2, { match: "band", bandWidth: 0.5 })) === JSON.stringify({ lo: 1, hi: 2 }), "1.2σ → clamped to 1–2σ");
  check(JSON.stringify(analogBand(-3.17, { match: "atLeast", bandWidth: 0.5 })) === JSON.stringify({ lo: 3.1, hi: null }), "atLeast floors to 0.1σ");
}

console.log("\n§3 runSigmaAnalogs on the planted series");
{
  const q: SigmaAnalogQuery = { ...DEFAULT_ANALOG_QUERY, z: -3.3, window: 60, excludeEarnings: "none" };
  const r = runSigmaAnalogs(bundle, q);
  // Band 2.8–3.8σ, down: candidates 100 (−1 %), 101 (−0.9 %, clustered → dropped), 280 (−1 %), 390 (−1 %, but σ just
  // after the −2 % day at 340 is inflated → may fall under the band). 160 (−0.75 % ≈ 2.6σ) is below the band; 340 above.
  const idxs = r.events.map((e) => e.dateIdx);
  check(idxs.includes(100) && !idxs.includes(101), `cluster collapsed to its first day (${idxs.join(",")})`);
  check(!idxs.includes(160) && !idxs.includes(340) && !idxs.includes(220), "below-band, above-band and up days excluded");
  check(r.direction === "down" && r.lo === 2.8 && r.hi === 3.8, `band resolved ${r.lo}–${r.hi} ${r.direction}`);
  check(r.stats.length === 3 && r.continuation.length === 3 && r.baseline.length === 3, "three horizons of stats / continuation / baseline");
  check(r.thin === (r.n < 8), "thin flag follows n < 8");
  check(r.lastEvent === dates[idxs[idxs.length - 1]], "lastEvent = latest analog date");
  // Continuation arithmetic: recompute by hand for h = 1.
  const ev1 = r.events.filter((e) => e.fwd[1] != null);
  const same = ev1.filter((e) => Math.sign(e.fwd[1]!) === -1).length;
  check(close(r.continuation[0].pSameSign ?? -1, same / ev1.length) && r.continuation[0].n === ev1.length, "continuation % by hand");
  // atLeast includes the −2 % day.
  const r2 = runSigmaAnalogs(bundle, { ...q, match: "atLeast" });
  check(r2.events.some((e) => e.dateIdx === 340) && r2.n >= r.n, "atLeast widens the set and includes the 6.9σ day");
  // Either direction includes the +1 % day.
  const r3 = runSigmaAnalogs(bundle, { ...q, direction: "either" });
  check(r3.events.some((e) => e.dateIdx === 220) && r3.direction === "either", "either direction includes the up day");
  // Earnings exclusion: plant an earnings date on bar 280 → dropped with pm1d, flagged without.
  const earn = [dates[280]];
  const r4 = runSigmaAnalogs(bundle, { ...q, excludeEarnings: "pm1d" }, earn);
  check(!r4.events.some((e) => e.dateIdx === 280) && r4.nAll === r.n && r4.n === r.n - 1, `earnings day dropped (n ${r4.n} of ${r4.nAll})`);
  const r5 = runSigmaAnalogs(bundle, { ...q, excludeEarnings: "none" }, earn);
  check(r5.events.find((e) => e.dateIdx === 280)?.earnings === true && r5.n === r.n, "earnings day kept but flagged when exclusion is off");
  // An earnings date the day AFTER the move also strikes it (±1 bar).
  const r6 = runSigmaAnalogs(bundle, { ...q, excludeEarnings: "pm1d" }, [dates[281]]);
  check(!r6.events.some((e) => e.dateIdx === 280), "±1 bar earnings window");
  // Baseline spans the same series.
  check(r.baseline[0].count > 300, "baseline samples the whole series");
}

console.log("\n§4 query key buckets");
{
  const base: SigmaAnalogQuery = { ...DEFAULT_ANALOG_QUERY, z: -2.93, window: 60 };
  check(analogQueryKey("DLR", base) === analogQueryKey("DLR", { ...base, z: -2.94 }), "2.93 and 2.94 share a key");
  check(analogQueryKey("DLR", base) !== analogQueryKey("DLR", { ...base, z: -3.01 }), "2.93 and 3.01 differ");
  check(analogQueryKey("DLR", base) !== analogQueryKey("DLR", { ...base, z: 2.93 }), "sign matters when direction = same");
  check(analogQueryKey("DLR", { ...base, direction: "either" }) === analogQueryKey("DLR", { ...base, direction: "either", z: 2.93 }), "sign ignored when direction = either");
}

console.log("\n§5 datesToBarIndices");
{
  check(JSON.stringify(datesToBarIndices(["2024-01-05", "2023-12-01", "2024-01-05"], dates)) === JSON.stringify([4]), "dedupes, drops pre-series dates");
}

console.log("\n§6 weekly / monthly bars (frequency plan F3 #10)");
{
  check(JSON.stringify(ANALOG_HORIZONS) === JSON.stringify({ daily: [1, 5, 20], weekly: [1, 4, 13], monthly: [1, 3, 12] }), "horizons: next bar / 1M / 1Q (weekly), next / 1Q / 1Y (monthly)");
  // Weekly bars from ~12 years of daily closes (the page's helper), one planted 4σ down week.
  const dd: string[] = []; const cc: number[] = [];
  let p = 100, seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let d = new Date("2012-01-02T00:00:00Z"); dd.length < 3000; d = new Date(d.getTime() + 864e5)) {
    if (d.getUTCDay() % 6 === 0) continue;
    p *= Math.exp(0.012 * rnd());
    dd.push(d.toISOString().slice(0, 10)); cc.push(p);
  }
  const ws = weeklyDownsamplePrices(cc, dd, "weekly");
  const wk = { dates: ws.weekIndex.map((i) => dd[i]), closes: ws.prices.slice() };
  for (let k = 400; k < wk.closes.length; k++) wk.closes[k] *= 0.9; // a −10% week at bar 400
  const r = runSigmaAnalogs(wk, { ...DEFAULT_ANALOG_QUERY, z: -4, match: "atLeast", window: 52, horizons: ANALOG_HORIZONS.weekly, excludeEarnings: "none" });
  check(r.stats.map((s) => s.horizon).join(",") === "1,4,13", "weekly run reports 1 / 4 / 13-week horizons in slot order");
  check(r.events.some((e) => e.date === wk.dates[400]), `the planted down week is matched (${r.n} weeks in the band)`);
  const ctx = { lookback: 52, freq: "weekly" as const, window: 1 };
  const head = (k: string, c: typeof ctx | { lookback: number; freq: "monthly" | "daily"; window: number }) => headerOf(SIGMA_ANALOG_COLUMNS.find((d) => d.key === k)!, c);
  check(head("analog1", ctx) === "Next week median %" && head("analog5", ctx) === "Fwd 4wk median %" && head("analog20", ctx) === "Fwd 13wk median %" && head("analogN", ctx) === "Similar past weeks", `weekly headers: ${head("analog1", ctx)} · ${head("analog5", ctx)} · ${head("analog20", ctx)}`);
  const mctx = { lookback: 36, freq: "monthly" as const, window: 1 };
  check(head("analog5", mctx) === "Fwd 3mo median %" && head("analog20", mctx) === "Fwd 12mo median %", "monthly headers 3mo / 12mo");
  check(head("analog1", { lookback: 60, freq: "daily", window: 1 }) === "Next day median %" && head("analog20", { lookback: 60, freq: "daily", window: 1 }) === "Fwd 20d median %", "daily headers unchanged");
}

console.log(failures ? `\n${failures} failure(s)` : "\nall passed");
process.exit(failures ? 1 : 0);
