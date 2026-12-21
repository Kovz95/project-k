// R2 of docs/metric-expansion-partial-plan.md: P4 Oscillators (EWO on a metric + close-only
// stochastic), P5 Slow Stoch Optimizer, P6 HARSI Optimizer + MTF Deciles.
//   • a planted EWO cross on a metric gives its P&L from a SEPARATE price series (exact profiles;
//     the metric traded as price would have missed the target)
//   • the close-only stochastic equals the classic one where H = L = C (daily, W-on-D, both
//     kernels); it differs from the classic one when H / L carry a range
//   • Slow Stoch on a metric: signals from the metric, every forward profile from price
//   • HARSI optimizer on a metric (exact profiles on price) and MTF Deciles on a metric: a planted
//     decile structure is recovered and forward returns come from price (deterministic price ⇒
//     baseline = its known return); the density gate refuses quarterly / monthly series
//   • no lookahead: the metric is carried as of its own date; truncating the future never changes
//     a past signal / decile
//   • THE ×100 GOTCHA: a yield as 0.045 or 4.5 gives the same EWO / stochastic / HARSI signals
//   • price runs bit-identical to VERBATIM copies of the pre-R2 modules (git HEAD before R2, kept
//     in scripts/fixtures/metric-r2-old/): EWO daily + coarse kernels, oscScreenFiring /
//     ewoFiringOn, runStochOptimizer, slowStochFiring, the HARSI worker kernel, runHarsiDeciles
//   • hidden path: a metric is never traded as price — same metric + two different prices ⇒ same
//     signals, different outcomes; metric passed as its own price ⇒ the old kernel exactly
// Run: npx tsx scripts/test-metric-r2.ts
import * as NEW_WP from "../client/src/lib/workerPool";
import * as OLD_WP from "./fixtures/metric-r2-old/workerPool";
import * as NEW_SS from "../client/src/lib/slowStochSweep";
import * as OLD_SS from "./fixtures/metric-r2-old/slowStochSweep";
import * as NEW_HD from "../client/src/lib/harsiDeciles";
import * as OLD_HD from "./fixtures/metric-r2-old/harsiDeciles";
import * as NEW_OE from "../client/src/lib/oscillatorsEngine";
import * as OLD_OE from "./fixtures/metric-r2-old/oscillatorsEngine";
import * as NEW_SE from "../client/src/lib/slowStochEngine";
import * as OLD_SE from "./fixtures/metric-r2-old/slowStochEngine";
import { closeOnlyBars, splitOntoPrice } from "../client/src/lib/signalSeries";
import { stochOscillator, detectSignals, computeForwardProfileOsc } from "../client/src/lib/oscillatorMath";
import { computeForwardProfile } from "../client/src/lib/forwardReturns";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { harsiCompute } from "../client/src/lib/engine/charts";
import { detectRsiThresholdSignals } from "../client/src/lib/harsiSignals";
import { densityGate } from "../shared/metricDensity";
import { normalizeHarsiDecilesAlert, harsiDecilesAlertLabel, buildHarsiDecilesAlertSpec } from "../client/src/lib/harsiDecilesAlert";
import { normalizeDecilesCfg } from "../client/src/lib/harsiDecilesCfg";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
function gbm(n: number, seed: number, start = 50, vol = 0.015, drift = 0): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < n; i++) { p *= Math.exp(drift + gauss(r) * vol); out.push(p); }
  return out;
}
function ohlc(closes: number[], seed: number) {
  const r = rng(seed);
  return { highs: closes.map((c) => c * (1 + 0.012 * r())), lows: closes.map((c) => c * (1 - 0.012 * r())) };
}
/** A metric-like series: a slow random walk with cycles (multiples / yields move like this). */
function metricWalk(n: number, seed: number, level = 15, vol = 0.01): number[] {
  const r = rng(seed); const out: number[] = []; let m = level;
  for (let i = 0; i < n; i++) { m *= Math.exp(0.004 * Math.sin(i / 23) + gauss(r) * vol); out.push(m); }
  return out;
}

const N = 900;
const dates = weekdays("2019-01-07", N);
const price = gbm(N, 11, 60);
const { highs, lows } = ohlc(price, 12);
const metric = metricWalk(N, 21);
const price2 = gbm(N, 31, 40, 0.02);

const ewo = stochOscillator as any;
const detect = detectSignals as any;
const Kt = computeForwardProfileOsc as any;
const EWO_PARAMS = { ewoFast: [4, 6], ewoSlow: [20, 34], ewoThresholdPct: [0, 1], targetReturn: 0.05, returnMode: "threshold", bandMin: 0.03, bandMax: 0.07, minHold: 0 };

// ════════════════════════════════════════════════════════════════════════════
// 1. P4 EWO: a planted cross on a metric, P&L from a separate price series
// ════════════════════════════════════════════════════════════════════════════
{
  // Metric drifts down, then turns up at bar 500 → EWO(5,35) crosses zero up a few bars later.
  const m = Array.from({ length: N }, (_, i) => (i < 500 ? 50 - 0.01 * i : 45.01 + 0.05 * (i - 499)));
  const e = ewo(m, m, 5, 35) as (number | null)[];
  const sigs = detect(e, 0, Math.max(35, 21) + 126) as { index: number; direction: string }[];
  const buy = sigs.filter((s) => s.direction === "buy");
  check("planted metric turn gives exactly one EWO buy cross (after bar 500)", buy.length === 1 && buy[0].index > 500 && sigs.length === 1, JSON.stringify(sigs));
  const c = buy[0]?.index ?? 0;
  // Price: flat, then +10% the bar after the signal; the metric itself moves < 1% in a week.
  const px = Array.from({ length: N }, (_, i) => (i <= c ? 100 : 110));
  const params = { ...EWO_PARAMS, ewoFast: [5], ewoSlow: [35], ewoThresholdPct: [0] };
  const res = await NEW_WP.runEwoDailyScan({ type: "run", ticker: "T", closes: m, highs: m, lows: m, priceCloses: px, params } as any, () => false) as any;
  const cat = res.configs[0].categories.find((k: any) => k.category === "buy");
  const expected = computeForwardProfile(px, c, 0.05, "buy", null, 0);
  check("EWO metric run: the buy profile is computeForwardProfile(PRICE, signal bar)", same(cat.profiles, [expected]));
  check("EWO metric run: 1W hit rate 100% from the price jump", near(cat.summary.hitRate["1W"], 1) && near(cat.profiles[0].returns["1W"], 0.1));
  const bug = await OLD_WP.runEwoDailyScan({ type: "run", ticker: "T", closes: m, highs: m, lows: m, params } as any, () => false) as any;
  const bugCat = bug.configs[0].categories.find((k: any) => k.category === "buy");
  check("hidden path: trading the metric itself would have missed the 5% target (old kernel)", near(bugCat.summary.hitRate["1W"], 0) && !same(bugCat.profiles, cat.profiles));
  check("EWO metric run: the same signal count either way (signal comes from the metric)", bugCat.summary.count === cat.summary.count);

  // Every EWO kernel (daily, W/D·M/D, W·M) on a real-looking metric: same metric + two prices ⇒
  // same signals, different outcomes; the daily and W/D kernels with the metric as its own
  // price reproduce the old kernel exactly.
  const mm = metric;
  const counts = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.count));
  const outs = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.avgReturn));
  const kernels: [string, (px: number[] | null) => Promise<any>, (() => Promise<any>) | null][] = [
    ["daily", (px) => NEW_WP.runEwoDailyScan({ type: "run", ticker: "T", closes: mm, highs: mm, lows: mm, ...(px ? { priceCloses: px } : {}), params: EWO_PARAMS } as any, () => false),
      () => OLD_WP.runEwoDailyScan({ type: "run", ticker: "T", closes: mm, highs: mm, lows: mm, params: EWO_PARAMS } as any, () => false)],
    ...(["weekly", "monthly"] as const).flatMap((mode) => ([
      [`wod ${mode}`, (px: number[] | null) => NEW_WP.runEwoCoarseScan({ type: "coarse", ticker: "T", variant: "wod", mode, closes: mm, highs: mm, lows: mm, dates, ...(px ? { priceCloses: px } : {}), params: EWO_PARAMS } as any, () => false),
        () => OLD_WP.runEwoCoarseScan({ type: "coarse", ticker: "T", variant: "wod", mode, closes: mm, highs: mm, lows: mm, dates, params: EWO_PARAMS } as any, () => false)],
      [`period ${mode}`, (px: number[] | null) => NEW_WP.runEwoCoarseScan({ type: "coarse", ticker: "T", variant: "period", mode, closes: mm, highs: mm, lows: mm, dates, ...(px ? { priceCloses: px } : {}),
        // ~43 monthly bars: short lengths so the warm-up (slow + 26 bars) leaves room for signals.
        params: mode === "monthly" ? { ...EWO_PARAMS, ewoFast: [2, 3], ewoSlow: [5, 6] } : EWO_PARAMS } as any, () => false), null],
    ] as [string, (px: number[] | null) => Promise<any>, (() => Promise<any>) | null][])),
  ];
  for (const [label, run, old] of kernels) {
    const A = await run(price), B = await run(price2);
    check(`EWO ${label} on a metric: same metric, two prices ⇒ identical signals, different outcomes`, same(counts(A), counts(B)) && counts(A).flat().some((x: number) => x > 0) && !same(outs(A), outs(B)));
    if (old) check(`EWO ${label}: metric passed as its own price ⇒ old kernel exactly`, same(await run(mm), await old()));
  }
  // W·M: the EWO runs on the metric's own coarse closes and the bars carry the traded price.
  const per = await NEW_WP.runEwoCoarseScan({ type: "coarse", ticker: "T", variant: "period", mode: "weekly", closes: mm, highs: mm, lows: mm, dates, priceCloses: price, params: EWO_PARAMS } as any, () => false) as any;
  const wkM = weeklyDownsample({ dates, closes: mm, adjCloses: mm, highs: mm, lows: mm }, "weekly") as any;
  const wkP = weeklyDownsample({ dates, closes: price, adjCloses: price, highs: price, lows: price }, "weekly") as any;
  check("EWO W·M on a metric: weekly H = L = C of the metric, weekly.priceCloses = weekly price", same(per.weekly.highs, wkM.closes) && same(per.weekly.lows, wkM.closes) && same(per.weekly.priceCloses, wkP.closes));
}

// ════════════════════════════════════════════════════════════════════════════
// 2. Close-only stochastic = classic stochastic when H = L = C
// ════════════════════════════════════════════════════════════════════════════
{
  const s = { closes: price, highs, lows, volumes: [], priceDates: dates, globalIndices: dates.map((_, i) => i) };
  const co = closeOnlyBars(s);
  check("closeOnlyBars replaces highs / lows by the closes (closes untouched)", co.highs === price && co.lows === price && co.closes === price && s.highs === highs);
  for (const [k, sk, sd] of [[14, 3, 3], [5, 1, 3], [21, 5, 5]]) {
    const classicHLC = NEW_SS.computeSlowStoch(price, price, price, k, sk, sd);
    const closeOnly = NEW_SS.computeSlowStoch(co.closes, co.highs, co.lows, k, sk, sd);
    const classicRange = NEW_SS.computeSlowStoch(price, highs, lows, k, sk, sd);
    check(`slowStochSweep (${k},${sk},${sd}): close-only = classic on H = L = C`, same(closeOnly, classicHLC));
    check(`slowStochSweep (${k},${sk},${sd}): close-only ≠ classic when H / L carry a range`, !same(closeOnly, classicRange));
    check(`oscillatorMath Kt (${k},${sk},${sd}): close-only = classic on H = L = C`, same(Kt(price, price, price, k, sk, sd), Kt(co.highs, co.lows, co.closes, k, sk, sd)));
  }
  const screen = { family: "stoch" as const, kLen: 14, sk: 3, sd: 3, os: 20, ob: 80, label: "x" };
  const hlc = { closes: price, highs: price, lows: price, volumes: [], priceDates: dates, globalIndices: dates.map((_, i) => i) };
  const ranged = { ...hlc, highs, lows };
  for (const frequency of ["daily", "weekly_on_daily", "monthly_on_daily"]) for (const mode of ["cross_out_of_band", "k_crosses_d_in_zone"]) {
    const a = NEW_OE.oscScreenFiring(screen, hlc, { frequency, stochSignalMode: mode });
    const b = NEW_OE.oscScreenFiring(screen, ranged, { frequency, stochSignalMode: mode, closeOnly: true });
    check(`oscScreenFiring ${frequency} ${mode}: close-only on H/L data = classic on H = L = C`, same(a, b) && (a?.signals.length ?? 0) > 0);
  }
  // On weekly bars close-only reads the WEEKLY closes (not the week's high / low of the daily closes).
  const wk = weeklyDownsample({ dates, closes: price, adjCloses: price, highs, lows }, "weekly") as any;
  const want = NEW_SE.slowStochFiring({ closes: wk.closes, highs: wk.closes, lows: wk.closes, volumes: [], priceDates: wk.dates, globalIndices: [] }, { kind: "kd_cross", params: { kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20 } });
  const got = NEW_OE.oscScreenFiring({ ...screen }, ranged, { frequency: "weekly", stochSignalMode: "kd_cross", closeOnly: true });
  check("oscScreenFiring weekly close-only: %K on the weekly closes' own range", same(want.signals, got?.signals));
}

// ════════════════════════════════════════════════════════════════════════════
// 3. P5 Slow Stoch on a metric: signals from the metric, outcomes on price
// ════════════════════════════════════════════════════════════════════════════
{
  const m = metric;
  for (const kind of ["kd_cross", "k_threshold", "kd_cross_in_zone"] as const) {
    const base = { kind, grid: NEW_SS.STOCH_GRIDS.standard, targetReturn: 0.05, returnMode: "threshold" as const, bandMin: 0.03, bandMax: 0.07, minHold: 0 };
    const A = await NEW_SS.runStochOptimizer("T", "T", m, m, m, { ...base, priceCloses: price });
    const B = await NEW_SS.runStochOptimizer("T", "T", m, m, m, { ...base, priceCloses: price2 });
    const C = await NEW_SS.runStochOptimizer("T", "T", m, m, m, { ...base, priceCloses: m });
    const OLDm = await OLD_SS.runStochOptimizer("T", "T", m, m, m, base as any);
    const counts = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.count));
    check(`slow stoch ${kind}: same metric, two prices ⇒ identical signals`, same(counts(A), counts(B)) && counts(A).flat().some((x: number) => x > 0));
    check(`slow stoch ${kind}: two prices ⇒ different outcomes`, !same(A!.configs.map((c) => c.categories[0].summary), B!.configs.map((c) => c.categories[0].summary)));
    check(`slow stoch ${kind}: metric passed as its own price ⇒ old kernel exactly`, same(C, OLDm));
  }
  // Exact profiles for a one-config K-D Cross run.
  const opts = { kind: "kd_cross" as const, grid: NEW_SS.STOCH_GRIDS.quick, targetReturn: 0.05, returnMode: "threshold" as const, bandMin: 0.03, bandMax: 0.07, minHold: 0, priceCloses: price };
  const r = await NEW_SS.runStochOptimizer("T", "T", m, m, m, opts);
  const { slowK, slowD } = NEW_SS.computeSlowStoch(m, m, m, 14, 3, 3);
  const sigs = NEW_SS.kdCrossSignals(slowK, slowD, 14 + 3 + 3 + 20);
  const wantBuy = sigs.filter((s) => s.direction === "buy").map((s) => computeForwardProfile(price, s.index, 0.05, "buy", null, 0));
  check("slow stoch metric run: every buy profile = computeForwardProfile(PRICE, metric signal bar)", same(r!.configs[0].categories[0].profiles, wantBuy) && wantBuy.length > 3);
}

// ════════════════════════════════════════════════════════════════════════════
// 4. P6 HARSI optimizer on a metric (worker kernel, driven through a stub `self`)
// ════════════════════════════════════════════════════════════════════════════
const g: any = globalThis;
g.self = { postMessage: () => {} };
await import("./fixtures/metric-r2-old/harsiOptimizer.worker");
const oldHarsi = g.self.onmessage;
await import("../client/src/workers/harsiOptimizer.worker");
const newHarsi = g.self.onmessage;
function runHarsi(h: any, msg: any): any {
  let res: any;
  g.self.postMessage = (m: any) => { if (m.type === "result") res = m.result; if (m.type === "error") throw new Error(m.error); };
  h({ data: { type: "run", id: 1, ticker: "T", name: "T", ...msg } });
  return res;
}
const HGRID = { candleLength: [14], candleSmoothing: [1, 2], rsiLength: [7, 14], stochLength: [14], smoothK: [3], smoothD: [3], obThresholds: [20], osThresholds: [-20], confirmation: [1, 2], compositeLookback: [5] };
const hParams = (kind: string) => ({ kind, grid: HGRID, rsiSmoothed: true, candleSmoothing: 1, stochFit: 80, targetReturn: 0.05, returnMode: "threshold", bandMin: 0.03, bandMax: 0.07, minHold: 0 });
{
  const m = metric;
  for (const kind of ["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"]) {
    const A = runHarsi(newHarsi, { closes: m, highs: m, lows: m, priceCloses: price, params: hParams(kind) });
    const B = runHarsi(newHarsi, { closes: m, highs: m, lows: m, priceCloses: price2, params: hParams(kind) });
    const C = runHarsi(newHarsi, { closes: m, highs: m, lows: m, priceCloses: m, params: hParams(kind) });
    const O = runHarsi(oldHarsi, { closes: m, highs: m, lows: m, params: hParams(kind) });
    const counts = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.count));
    check(`HARSI ${kind}: same metric, two prices ⇒ identical signals`, same(counts(A), counts(B)) && counts(A).flat().some((x: number) => x > 0));
    check(`HARSI ${kind}: two prices ⇒ different outcomes`, !same(A.configs.map((c: any) => c.categories[0].summary), B.configs.map((c: any) => c.categories[0].summary)));
    check(`HARSI ${kind}: metric passed as its own price ⇒ old kernel exactly`, same(C, O));
  }
  // Exact profiles: one RSI-threshold config.
  const one = { ...HGRID, candleSmoothing: [1], rsiLength: [7] };
  const r = runHarsi(newHarsi, { closes: m, highs: m, lows: m, priceCloses: price, params: { ...hParams("rsi_threshold"), grid: one } });
  const h = harsiCompute(m, m, m, { rsiSmoothed: true, stochFit: 80, candleLength: 14, candleSmoothing: 1, rsiLength: 7 });
  const sigs = detectRsiThresholdSignals(h.rsi, 20, -20, Math.max(60, 14 * 3));
  const wantBuy = sigs.filter((s) => s.direction === "buy").map((s) => computeForwardProfile(price, s.index, 0.05, "buy", null, 0));
  check("HARSI metric run: every buy profile = computeForwardProfile(PRICE, HA-RSI-on-metric signal bar)", same(r.configs[0].categories[0].profiles, wantBuy) && wantBuy.length > 3);
}

// ════════════════════════════════════════════════════════════════════════════
// 5. P6 MTF Deciles on a metric: planted structure, returns on price, density gate
// ════════════════════════════════════════════════════════════════════════════
{
  const NN = 760, K = 14;
  const dd = weekdays("2020-01-06", NN);
  const hi1W = NEW_HD.DECILE_HORIZONS.findIndex((h) => h.label === "1W");
  const hi1M = NEW_HD.DECILE_HORIZONS.findIndex((h) => h.label === "1M");
  // (a) Deterministic price ⇒ every 1M forward return is the same known number; the RSIs run
  //     on a noisy metric. The baseline equals that number only if returns are read from price.
  const growth = 1.0005;
  const det = Array.from({ length: NN }, (_, i) => 100 * growth ** i);
  const inputs = Array.from({ length: K }, (_, k) => { const mm = metricWalk(NN, 100 + k, 10 + k); return { ticker: `M${k}`, dates: dd, closes: mm, highs: mm, lows: mm, priceCloses: det }; });
  const res = NEW_HD.runHarsiDeciles(inputs, {});
  const want1M = growth ** 21 - 1;
  check("deciles metric run: 1M baseline = the price's own return (returns read from price)", near(res.grids.own.all.baseline[hi1M].mean, want1M, 1e-12) && res.nObs > 1000, `${res.grids.own.all.baseline[hi1M].mean} vs ${want1M}`);
  const asPrice = NEW_HD.runHarsiDeciles(inputs.map(({ priceCloses: _p, ...x }) => x), {});
  check("deciles: the metric traded as price would give a different baseline (hidden path)", !near(asPrice.grids.own.all.baseline[hi1M].mean, want1M, 1e-6));
  check("deciles metric run: the cells come from the metric (same deciles / obs as the metric-as-price run)", same(res.obs, asPrice.obs) && same(res.current, asPrice.current));
  // (b) Planted structure: next-day price return follows the metric's 5-day trend, so a high
  //     daily HARSI RSI on the metric is followed by price gains, a low one by losses.
  const planted = Array.from({ length: K }, (_, k) => {
    const mm = metricWalk(NN, 300 + k, 12, 0.012);
    const r = rng(900 + k); const px: number[] = []; let p = 50;
    for (let i = 0; i < NN; i++) { const tr = i >= 6 ? Math.sign(mm[i - 1] - mm[i - 6]) : 0; p *= Math.exp(0.004 * tr + 0.004 * gauss(r)); px.push(p); }
    return { ticker: `P${k}`, dates: dd, closes: mm, highs: mm, lows: mm, priceCloses: px };
  });
  const pr = NEW_HD.runHarsiDeciles(planted, {});
  const cols = pr.grids.own.all.cols[hi1W];
  const top = cols[9].mean, bot = cols[0].mean, base = pr.grids.own.all.baseline[hi1W].mean;
  check("deciles planted: daily D10 (metric rising) beats normal, D1 lags it, on PRICE returns", top > base && bot < base && top - bot > 0.005, `D10 ${top.toFixed(4)} · base ${base.toFixed(4)} · D1 ${bot.toFixed(4)}`);
  // (c) Density gate: the daily grid refuses quarterly / monthly series.
  const q = dd.filter((_, i) => i % 63 === 0).map((time, i) => ({ time, value: 2 + 0.1 * i }));
  const mo = dd.filter((_, i) => i % 21 === 0).map((time, i) => ({ time, value: 2 + 0.03 * Math.sin(i) + 0.01 * i }));
  const dly = dd.map((time, i) => ({ time, value: inputs[0].closes[i] }));
  check("density gate blocks a quarterly series for the decile grid", densityGate("seasonal", q).verdict === "block");
  check("density gate blocks a monthly series for the decile grid", densityGate("seasonal", mo).verdict === "block");
  check("density gate allows a daily metric", densityGate("seasonal", dly).verdict !== "block");
  // Config + alert: the metric is stored only when it isn't price.
  check("deciles cfg: price never stored as a signal metric", !("signalMetric" in normalizeDecilesCfg({ signalMetric: "close" })) && !("signalMetric" in normalizeDecilesCfg({})));
  check("deciles cfg: a metric round-trips (statistic `metric` untouched)", normalizeDecilesCfg({ signalMetric: "P/FFO FY2", metric: "hit" }).signalMetric === "P/FFO FY2" && normalizeDecilesCfg({ metric: "hit" }).metric === "hit");
  const baseAlert = { tickers: ["O", "VICI"], mode: "own" as const, cells: [{ w: 9, d: 0 }], fireOn: "entered" as const };
  const pa = normalizeHarsiDecilesAlert(baseAlert) as any, pc = normalizeHarsiDecilesAlert({ ...baseAlert, metric: "close" }) as any, pm = normalizeHarsiDecilesAlert({ ...baseAlert, metric: "P/FFO FY2" }) as any;
  check("deciles alert: price / 'close' stores no metric; a metric is kept", !("metric" in pa) && !("metric" in pc) && pm.metric === "P/FFO FY2");
  check("deciles alert: price label / summary unchanged, metric label says so", harsiDecilesAlertLabel(pa) === "HARSI deciles · own history · W×D D10 × D1 · entered" && harsiDecilesAlertLabel(pm).endsWith(" · on P/FFO FY2")
    && (buildHarsiDecilesAlertSpec(baseAlert) as any).summary.includes("daily RSI own-history"));
}

// ════════════════════════════════════════════════════════════════════════════
// 6. No lookahead
// ════════════════════════════════════════════════════════════════════════════
{
  // Quarterly prints on calendar dates (some on weekends) carried onto trading days.
  const prints = [{ time: "2019-03-30", value: 1 }, { time: "2019-06-28", value: 2 }, { time: "2019-09-29", value: 3 }, { time: "2019-12-31", value: 4 }];
  const ss = splitOntoPrice(prints, dates, price);
  let okAsOf = ss.dates.length > 0;
  for (let i = 0; i < ss.dates.length; i++) {
    const d = ss.dates[i];
    const want = [...prints].filter((p) => p.time <= d).pop()!.value;
    if (ss.signal[i] !== want) okAsOf = false;
  }
  check("splitOntoPrice: each day carries the latest print dated ON OR BEFORE it", okAsOf && ss.dates[0] === "2019-04-01");
  const cut = splitOntoPrice(prints.slice(0, 2), dates, price);
  check("splitOntoPrice: dropping future prints never changes a past value", ss.signal.slice(0, 40).every((v, i) => cut.dates[i] === ss.dates[i] && (ss.dates[i] >= "2019-09-29" || cut.signal[i] === v)));
  check("splitOntoPrice: the traded price is the price on the same date", ss.price.every((p, i) => p === price[dates.indexOf(ss.dates[i])]));

  const T = 600;
  const m = metric, mT = metric.slice(0, T);
  const pastSig = (sigs: { date: string; direction: string }[]) => sigs.filter((s) => s.date < dates[T - 1]);
  const stScreen = { kind: "kd_cross_in_zone" as const, params: { kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20 } };
  const full = NEW_SE.slowStochFiring({ closes: m, highs: m, lows: m, volumes: [], priceDates: dates, globalIndices: [] }, stScreen);
  const trunc = NEW_SE.slowStochFiring({ closes: mT, highs: mT, lows: mT, volumes: [], priceDates: dates.slice(0, T), globalIndices: [] }, stScreen);
  check("slow stoch on a metric: truncating the future never changes a past signal", same(pastSig(full.signals), pastSig(trunc.signals)) && pastSig(full.signals).length > 2);
  const ewS = { family: "ewo" as const, fast: 5, slow: 35, thr: 0, label: "e" };
  const eF = NEW_OE.ewoFiringOn(ewS, m, m, m, dates), eT = NEW_OE.ewoFiringOn(ewS, mT, mT, mT, dates.slice(0, T));
  check("EWO on a metric (zero line): truncating the future never changes a past signal", same(pastSig(eF.signals), pastSig(eT.signals)) && pastSig(eF.signals).length > 2);
  const cF = NEW_HD.harsiCellSeries({ ticker: "M", dates, closes: m, highs: m, lows: m }), cT = NEW_HD.harsiCellSeries({ ticker: "M", dates: dates.slice(0, T), closes: mT, highs: mT, lows: mT });
  const pre = (a: (number | null)[]) => a.slice(0, T - 1);
  check("HARSI deciles on a metric: truncating the future never changes a past cell (completed weeks)", same(pre(cF.own.w), pre(cT.own.w)) && same(pre(cF.own.d), pre(cT.own.d)) && same(pre(cF.fixed.w), pre(cT.fixed.w)) && cF.own.w.some((x) => x != null));
}

// ════════════════════════════════════════════════════════════════════════════
// 7. THE ×100 GOTCHA: a yield stored as 0.045 or shown as 4.5 gives the same signals
// ════════════════════════════════════════════════════════════════════════════
{
  const yDec = metricWalk(N, 77, 0.045, 0.008), yPct = yDec.map((v) => v * 100);
  const sigDates = (x: any) => (x?.signals ?? []).map((s: any) => `${s.date}${s.direction}`).join(",");
  const ew = { family: "ewo" as const, fast: 5, slow: 35, thr: 1, label: "e" };
  check("×100: EWO thresholds are a % of the level ⇒ same signals for 0.045 and 4.5", sigDates(NEW_OE.ewoFiringOn(ew, yDec, yDec, yDec, dates)) === sigDates(NEW_OE.ewoFiringOn(ew, yPct, yPct, yPct, dates)) && sigDates(NEW_OE.ewoFiringOn(ew, yDec, yDec, yDec, dates)).length > 0);
  const st = { kind: "k_threshold" as const, params: { kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20 } };
  const sD = NEW_SE.slowStochFiring({ closes: yDec, highs: yDec, lows: yDec, volumes: [], priceDates: dates, globalIndices: [] }, st);
  const sP = NEW_SE.slowStochFiring({ closes: yPct, highs: yPct, lows: yPct, volumes: [], priceDates: dates, globalIndices: [] }, st);
  check("×100: close-only stochastic is scale-free ⇒ same signals", sigDates(sD) === sigDates(sP) && sD.signals.length > 0);
  const counts = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.count));
  const hD = runHarsi(newHarsi, { closes: yDec, highs: yDec, lows: yDec, priceCloses: price, params: hParams("rsi_threshold") });
  const hP = runHarsi(newHarsi, { closes: yPct, highs: yPct, lows: yPct, priceCloses: price, params: hParams("rsi_threshold") });
  check("×100: HARSI RSI is scale-free ⇒ same signals and outcomes", same(counts(hD), counts(hP)) && same(hD.configs.map((c: any) => c.categories[0].summary), hP.configs.map((c: any) => c.categories[0].summary)));
  const dD = NEW_HD.harsiCellSeries({ ticker: "Y", dates, closes: yDec, highs: yDec, lows: yDec }), dP = NEW_HD.harsiCellSeries({ ticker: "Y", dates, closes: yPct, highs: yPct, lows: yPct });
  check("×100: decile cells identical for 0.045 and 4.5", same(dD.own, dP.own) && same(dD.fixed, dP.fixed));
  // A metric at or below zero (a spread): |level| keeps the threshold line positive, so the
  // mirrored series gives mirrored signals (buys ↔ sells).
  const flip = (x: any) => (x.signals as any[]).map((s) => `${s.date}${s.direction === "up" ? "down" : "up"}`).join(",");
  const neg = yPct.map((v) => -v);
  check("negative-level metric: EWO ±threshold mirrors (|level| base)", flip(NEW_OE.ewoFiringOn(ew, neg, neg, neg, dates)) === sigDates(NEW_OE.ewoFiringOn(ew, yPct, yPct, yPct, dates)));
}

// ════════════════════════════════════════════════════════════════════════════
// 8. Price runs bit-identical to the verbatim pre-R2 modules
// ════════════════════════════════════════════════════════════════════════════
{
  for (const [seed, p] of [[1, price], [2, gbm(N, 55, 20, 0.025)]] as const) {
    const { highs: h, lows: l } = ohlc(p as number[], 99 + seed);
    const task = { type: "run", ticker: "T", name: "T", closes: p, highs: h, lows: l, params: EWO_PARAMS };
    check(`price bit-identical: runEwoDailyScan (#${seed})`, same(await NEW_WP.runEwoDailyScan(task as any, () => false), await OLD_WP.runEwoDailyScan(task as any, () => false)));
    for (const variant of ["wod", "period"] as const) for (const mode of ["weekly", "monthly"] as const) {
      const ct = { type: "coarse", ticker: "T", name: "T", variant, mode, closes: p, highs: h, lows: l, dates, params: { ...EWO_PARAMS, minHold: variant === "period" ? 2 : 0 } };
      check(`price bit-identical: runEwoCoarseScan ${variant} ${mode} (#${seed})`, same(await NEW_WP.runEwoCoarseScan(ct as any, () => false), await OLD_WP.runEwoCoarseScan(ct as any, () => false)));
    }
    const pd = { closes: p as number[], highs: h, lows: l, volumes: [], priceDates: dates, globalIndices: dates.map((_, i) => i) };
    const screens = [
      { family: "stoch" as const, kLen: 14, sk: 3, sd: 3, os: 20, ob: 80, label: "s" },
      { family: "ewo" as const, fast: 5, slow: 35, thr: 0, label: "e0" },
      { family: "ewo" as const, fast: 8, slow: 40, thr: 1, label: "e1" },
    ];
    let allSame = true, any = 0;
    for (const sc of screens) for (const frequency of ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"]) for (const mode of ["cross_out_of_band", "k_crosses_d_in_zone"]) {
      const a = NEW_OE.oscScreenFiring(sc, pd, { frequency, stochSignalMode: mode }), b = OLD_OE.oscScreenFiring(sc as any, pd, { frequency, stochSignalMode: mode });
      if (!same(a, b)) allSame = false;
      any += a?.signals.length ?? 0;
    }
    check(`price bit-identical: oscScreenFiring stoch + EWO × 5 frequencies (#${seed})`, allSame && any > 0);
    check(`price bit-identical: ewoFiringOn (#${seed})`, same(NEW_OE.ewoFiringOn(screens[2] as any, h, l, p as number[], dates), OLD_OE.ewoFiringOn(screens[2] as any, h, l, p as number[], dates)));
    for (const kind of ["kd_cross", "k_threshold", "kd_cross_in_zone"] as const) {
      const o = { kind, grid: NEW_SS.STOCH_GRIDS.deep, targetReturn: 0.05, returnMode: "band" as const, bandMin: 0.03, bandMax: 0.07, minHold: 3 };
      check(`price bit-identical: runStochOptimizer ${kind} (#${seed})`, same(await NEW_SS.runStochOptimizer("T", "T", p as number[], h, l, o), await OLD_SS.runStochOptimizer("T", "T", p as number[], h, l, o as any)));
      const sc = { kind, params: { kLength: 9, smoothK: 3, smoothD: 5, obThreshold: 75, osThreshold: 25 } };
      check(`price bit-identical: slowStochFiring ${kind} (#${seed})`, same(NEW_SE.slowStochFiring(pd, sc), OLD_SE.slowStochFiring(pd, sc as any)));
    }
    for (const kind of ["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"]) {
      const msg = { closes: p, highs: h, lows: l, params: { ...hParams(kind), returnMode: "band", minHold: 2 } };
      check(`price bit-identical: HARSI worker ${kind} (#${seed})`, same(runHarsi(newHarsi, msg), runHarsi(oldHarsi, msg)));
    }
  }
  const NN = 700, dd = weekdays("2020-01-06", NN);
  const names = Array.from({ length: 12 }, (_, k) => { const c = gbm(NN, 500 + k, 30 + k); const o = ohlc(c, 600 + k); return { ticker: `T${k}`, dates: dd, closes: c, highs: o.highs, lows: o.lows }; });
  for (const params of [{}, { weeklyMode: "live" as const, minHistory: 200 }, { startDate: "2020-06-01", testStart: "2021-06-01" }]) {
    // Fields added after the fixture was frozen: the result's axes (frequency plan F3 #9; the
    // default run must be W×D) and Today's candle colours + pullback setup (9286ac61, covered by
    // test-harsi-pullback). Everything else must match the old engine exactly.
    const { axes, ...cur } = NEW_HD.runHarsiDeciles(names, params);
    const today = cur.current.map(({ dCol: _d, wCol: _w, pullback: _p, ...c }) => c);
    check(`price bit-identical: runHarsiDeciles ${JSON.stringify(params)}`, axes === "wd" && same({ ...cur, current: today }, OLD_HD.runHarsiDeciles(names, params)));
  }
  check("price bit-identical: harsiCellSeries", same(NEW_HD.harsiCellSeries(names[0]), OLD_HD.harsiCellSeries(names[0])));
}

console.log(fails ? `\n${fails} failure(s)` : "\nall R2 checks passed");
process.exit(fails ? 1 : 0);
