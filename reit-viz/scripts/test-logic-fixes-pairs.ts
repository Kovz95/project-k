// Regression checks for the pairs calculation fixes of 2026-11-16
// (docs/plain-english-headers-plan.md §4b #7, #10, #13, #3 Scanner half):
//   1. Pair Optimizer half-life colour tiers scale with the run's bar unit.
//   2. Pair Optimizer "on daily" modes fit half-life / Hurst / ADF on the native
//      weekly / monthly bars (not the forward-filled daily copy) and report days.
//   3. Pair Ratios 30/90-bar changes are blank (NaN) without enough history and
//      no longer depend on the z lookback.
//   4. Scanner single "% reverted": a zero return is neutral on both sides.
// (Pair Optimizer detail-table sell colours and Pair Rank Agree% "—" are JSX-only.)
// Run: npx tsx scripts/test-logic-fixes-pairs.ts
import { halfLifeTier, halfLifeDaysPerBar, runPairSweep, computeHalfLife } from "../client/src/lib/pairSweep";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { screenRatios, legToDense, RATIO_FIELDS } from "../client/src/lib/pairRatios";
import { computeBuckets } from "../client/src/lib/scannerSingle";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };

// ── 1. Half-life colour tiers ──
check("daily 20d → fastest tier", halfLifeTier(20, "daily") === 0);
check("daily 50d → tier 1", halfLifeTier(50, "daily") === 1);
check("weekly 5 bars (25d) → fastest tier", halfLifeTier(5, "weekly") === 0);
check("weekly 10 bars (50d) → tier 1 (was fastest)", halfLifeTier(10, "weekly") === 1);
check("weekly 20 bars (100d) → tier 2 (was fastest)", halfLifeTier(20, "weekly") === 2);
check("weekly 30 bars (150d) → slow (was tier 1)", halfLifeTier(30, "weekly") === 3);
check("monthly 2 bars (42d) → tier 1", halfLifeTier(2, "monthly") === 1);
check("monthly 7 bars (147d) → slow (was fastest)", halfLifeTier(7, "monthly") === 3);
check("on-daily half-life is already in days", halfLifeDaysPerBar("weekly_on_daily") === 1 && halfLifeTier(50, "weekly_on_daily") === 1);
check("∞ → slow", halfLifeTier(Infinity, "weekly") === 3);

// ── 2. "on daily" half-life on native bars ──
{
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  // Weekly-updated metric: an AR(1) with φ = 0.5 per week (true half-life 1 week ≈ 5
  // trading days), held flat Mon–Fri like a weekly print on a daily axis.
  const dates: string[] = [];
  const d = new Date("2010-01-04T00:00:00Z"); // a Monday
  while (dates.length < 5 * 600) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const mapA = new Map<number, number>(), mapB = new Map<number, number>(), mapCA = new Map<number, number>(), mapCB = new Map<number, number>();
  let x = 0;
  for (let i = 0; i < dates.length; i++) {
    if (i % 5 === 0) x = 0.5 * x + gauss();
    mapA.set(i, 100 + x); mapB.set(i, 1);
    mapCA.set(i, 50 + 0.01 * i + gauss() * 0.1); mapCB.set(i, 40 + gauss() * 0.1);
  }
  const base = { tA: "A", tB: "B", metric: "m", dates, inverse: 1, mapA, mapB, mapCA, mapCB, tgtReturn: 0.01, buyZ: -2, sellZ: 2, bandParam: null, spread: "ratio", sig: "breakout" };
  const onDaily = runPairSweep({ ...base, freq: "weekly_on_daily" });
  const weekly = runPairSweep({ ...base, freq: "weekly" });
  const spread = dates.map((_, i) => mapA.get(i)! / mapB.get(i)!);
  const wk = weeklyDownsample({ dates, closes: spread, adjCloses: spread }, "weekly");
  const expected = Math.round(computeHalfLife(wk.closes) * (spread.length / wk.closes.length) * 10) / 10;
  // The old fit: on the daily copy forward-filled from the weekly closes.
  const stepped = new Array<number>(spread.length);
  for (let di = 0, wi = 0; di < spread.length; di++) {
    while (wi + 1 < wk.dailyIndexMap.length && wk.dailyIndexMap[wi + 1] <= di) wi++;
    stepped[di] = wk.closes[wi];
  }
  const oldHl = computeHalfLife(stepped);
  check("on-daily half-life = native weekly fit × days per week", onDaily != null && onDaily.halfLife === expected, `${onDaily?.halfLife} vs ${expected}`);
  check("on-daily half-life = weekly-mode half-life in days", onDaily != null && weekly != null && Math.abs(onDaily.halfLife - weekly.halfLife * 5) < 0.6, `${onDaily?.halfLife} vs ${weekly?.halfLife} wk`);
  check("on-daily half-life near the true ~5 trading days", onDaily != null && onDaily.halfLife > 3.5 && onDaily.halfLife < 6.5, String(onDaily?.halfLife));
  check("old stepped-daily fit was biased long", oldHl > (onDaily?.halfLife ?? Infinity) * 1.2, `old ${oldHl.toFixed(1)}d`);
  check("on-daily Hurst / ADF match weekly mode", onDaily != null && weekly != null && onDaily.hurstExponent === weekly.hurstExponent && onDaily.adfPValue === weekly.adfPValue);
  const daily = runPairSweep({ ...base, freq: "daily" });
  check("daily mode unchanged (fit on the daily series)", daily != null && daily.halfLife === Math.round(computeHalfLife(spread) * 10) / 10);
}

// ── 3. Pair Ratios 30/90-bar change ──
{
  const T = 300;
  const mk = (start: number, f: (t: number) => number) => {
    const pts: [number, number][] = [];
    for (let t = start; t < T; t++) pts.push([t, f(t)]);
    return pts;
  };
  const legs = ["LONG", "BASE", "MID", "SHORT"];
  const raw = {
    LONG: mk(0, (t) => 10 + t * 0.05),
    BASE: mk(0, () => 5),
    MID: mk(T - 60, (t) => 20 + t * 0.01),   // 60 joint prints
    SHORT: mk(T - 25, () => 3),              // 25: under the 30 a pair must share
  } as Record<string, [number, number][]>;
  const series = legs.map((l) => legToDense(raw[l], T));
  const run = (lookback: string) => {
    const c = screenRatios({ legs, series, datesLen: T, metric: "close", lookback });
    const out = new Map<string, number[]>();
    for (let k = 0; k < c.count; k++) out.set(`${legs[c.a[k]]}/${legs[c.b[k]]}`, Array.from(c.vals.subarray(k * RATIO_FIELDS, (k + 1) * RATIO_FIELDS)));
    return out;
  };
  const r60 = run("60"), r252 = run("252");
  const ratio = (t: number) => (10 + t * 0.05) / 5;
  const want90 = (ratio(T - 1) / ratio(T - 91) - 1) * 100;
  const want30 = (ratio(T - 1) / ratio(T - 31) - 1) * 100;
  const lb = r60.get("LONG/BASE")!;
  check("60d lookback: 90-bar change filled from the pair's history (was 0)", Math.abs(lb[5] - want90) < 1e-9, `${lb[5]} vs ${want90}`);
  check("60d lookback: 30-bar change", Math.abs(lb[4] - want30) < 1e-9);
  check("252d lookback gives the same changes", Math.abs(r252.get("LONG/BASE")![5] - want90) < 1e-9 && Math.abs(r252.get("LONG/BASE")![4] - want30) < 1e-9);
  const mid = r60.get("LONG/MID")!;
  check("60 joint prints: 90-bar change blank (NaN), not 0", Number.isNaN(mid[5]), String(mid[5]));
  check("60 joint prints: 30-bar change filled", Number.isFinite(mid[4]) && mid[4] !== 0);
  check("25 joint prints: pair not ranked", !r60.has("LONG/SHORT") && !r60.has("BASE/SHORT"));
  // A short window within a long history: 35 joint prints → 30d filled, 90d blank.
  const legs2 = ["P", "Q"];
  const s2 = [legToDense(mk(T - 35, (t) => 10 + t * 0.1), T), legToDense(mk(0, () => 2), T)];
  const c2 = screenRatios({ legs: legs2, series: s2, datesLen: T, metric: "close", lookback: "all" });
  check("35 joint prints: 30d filled, 90d blank", c2.count === 1 && Number.isFinite(c2.vals[4]) && Number.isNaN(c2.vals[5]));
}

// ── 4. Scanner "% reverted" with zero returns ──
{
  const bins: [number, number, string][] = [[-Infinity, 0, "low"], [0, Infinity, "high"]];
  // Price cycles flat / up / flat / down, so many 5-day returns are exactly 0.
  const cycle = [100, 100, 101, 101, 100, 100, 99, 99];
  const closes = Array.from({ length: 400 }, (_, i) => cycle[i % cycle.length]);
  const low = computeBuckets("price_z", closes.map(() => -2), closes, bins)[0];
  const high = computeBuckets("price_z", closes.map(() => 2), closes, bins)[1];
  // Brute force: 5-day returns that moved; reverted = up for low, down for high.
  const rets: number[] = [];
  for (let i = 0; i + 5 < closes.length; i++) rets.push(closes[i + 5] - closes[i]);
  const moved = rets.filter((v) => v !== 0);
  const ups = moved.filter((v) => v > 0).length;
  check("data has zero returns", moved.length < rets.length, `${rets.length - moved.length} zero of ${rets.length}`);
  check("low bucket: % reverted = rises ÷ days that moved", low.hit_5d != null && Math.abs(low.hit_5d - ups / moved.length * 100) < 1e-9, `${low.hit_5d}`);
  check("high bucket: % reverted = falls ÷ days that moved", high.hit_5d != null && Math.abs(high.hit_5d - (moved.length - ups) / moved.length * 100) < 1e-9, `${high.hit_5d}`);
  check("low + high = 100 (zeros neutral on both sides)", low.hit_5d != null && high.hit_5d != null && Math.abs(low.hit_5d + high.hit_5d - 100) < 1e-9);
  const flat = Array.from({ length: 100 }, () => 50);
  const fl = computeBuckets("price_z", flat.map(() => -2), flat, bins)[0];
  check("all-flat bucket: % reverted blank (was 100 for low buckets)", fl.hit_5d === null && fl.avg_5d === 0, String(fl.hit_5d));
  const fh = computeBuckets("rsi14", flat.map(() => 80), flat, [[70, 101, "ob"]])[0];
  check("all-flat high RSI bucket: blank too (was 0)", fh.hit_5d === null);
}

console.log(fails ? `\n${fails} failure(s)` : "\nall pairs logic-fix checks passed");
process.exit(fails ? 1 : 0);
