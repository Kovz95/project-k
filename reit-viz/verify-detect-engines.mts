// Phase 0 engine probes for docs/technical-detection-verify-plan.md (P0-1..P0-10).
// Pure-TS, no browser: run from reit-viz/ with
//   npx tsx --tsconfig tsconfig.json verify-detect-engines.mts
// Each check prints PASS/FAIL; exit code 1 if any FAIL.

import { detectChartPatterns, rankRelevance, type PatternBar } from "@/lib/detectChartPatterns";
import { detectSRLevels, DEFAULT_SR_CONFIG } from "@/lib/srLevels";
import { computeFibAnalysis, computeFibSwing, FIB_RETRACEMENTS, FIB_EXTENSIONS } from "@/lib/fibAnalysis";
import { computeFractalTrendlines, resampleWeekly } from "@/lib/fractalTrendlines";
import { detectPatterns } from "@/lib/computeAutoTrendlines";
import { computeFractalCrosses } from "@/lib/fractalTrendlines";
import { d as detectTrendlines, D as DEFAULT_TRENDLINE_CONFIG, detectTrendlinesAsOf } from "@/lib/trendlines";
import { computeTDSequential, computeTDST } from "@/lib/quantIndicators";
import { computeMaByType, MA_TYPES } from "@/lib/maEngine";
import { computeMA as sweepMA } from "@/lib/maSweep";
import { computeMA as legacyMA } from "@/lib/movingAverages";
import { computeMa as levelsMa } from "@/lib/computeMa";
import { scoreMovingAverages, rankCandidates } from "@/lib/findBestMA";
import { computeMaSlopeSeries, defaultMaSlopeParams } from "@/lib/maSlope";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
};

// ── helpers ──────────────────────────────────────────────────────────────
function dates(n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(2020, 0, 1));
  while (out.length < n) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function randomWalk(n: number, vol = 0.01, seed = 7, start = 100): number[] {
  const r = lcg(seed); const out = [start];
  for (let i = 1; i < n; i++) out.push(out[i - 1] * (1 + (r() - 0.5) * 2 * vol));
  return out;
}
/** Piecewise-linear path through anchor prices, `legBars` bars per leg. */
function path(anchors: number[], legBars: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < anchors.length - 1; k++) {
    for (let j = 0; j < legBars; j++) out.push(anchors[k] + (anchors[k + 1] - anchors[k]) * (j / legBars));
  }
  out.push(anchors[anchors.length - 1]);
  return out;
}
function toBars(closes: number[], spread = 0.003, seed = 3): PatternBar[] {
  const r = lcg(seed); const ds = dates(closes.length);
  return closes.map((c, i) => {
    const noise = (r() - 0.5) * 0.0005 * c;
    const close = c + noise;
    return { time: ds[i], open: close, high: close * (1 + spread), low: close * (1 - spread), close };
  });
}
function ohlcOf(bars: PatternBar[]) {
  return { closes: bars.map((b) => b.close), highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), dates: bars.map((b) => b.time) };
}
const keysOf = (ps: { key: string }[]) => Array.from(new Set(ps.map((p) => p.key)));

// ── P0-1 chart patterns ──────────────────────────────────────────────────
{
  const pre = randomWalk(200, 0.002, 11, 100); // quiet prelude
  // consolidations are fitted over the LAST 60/90/130 bars, so keep the
  // prelude smooth (no spurious pivots) and end inside the pattern (no breakout)
  const calm = Array.from({ length: 150 }, (_, i) => 100 + Math.sin(i / 7) * 0.3);
  const shapes: Record<string, number[]> = {
    double_top: [...pre, ...path([100, 120, 108, 120, 100], 25)],
    head_shoulders: [...pre, ...path([100, 115, 105, 122, 105, 115, 98], 20)],
    asc_triangle: [...calm, ...path([100, 120, 104, 120, 109, 120, 113, 120, 116], 12)],
    rectangle: [...calm, ...path([100, 110, 100, 110, 100, 110, 100, 110, 100, 110, 100], 12)],
  };
  for (const [want, closes] of Object.entries(shapes)) {
    const bars = toBars(closes);
    const found = detectChartPatterns(bars, { sensitivity: 60 });
    const hit = found.filter((p) => p.key === want);
    check(hit.length > 0, `P0-1 ${want} detected at sensitivity 60`, `found=${keysOf(found).join(",") || "none"}`);
    if (hit[0]) {
      const p = hit[0];
      const priceOk = p.lines.every((l) => l.points.every((pt) => pt.price > 90 && pt.price < 130 && pt.idx >= 0 && pt.idx < bars.length));
      check(priceOk && p.confidence >= 0.3 && p.confidence <= 1, `P0-1 ${want} geometry inside synthetic range, confidence ${p.confidence.toFixed(2)}`);
    }
  }
  const rw = toBars(randomWalk(400, 0.012, 99));
  const strict = detectChartPatterns(rw, { sensitivity: 20 });
  check(strict.length <= 1, `P0-1 random walk at sensitivity 20 → ≤1 pattern`, `got ${strict.length} (${keysOf(strict).join(",")})`);
  const dt = toBars(shapes.double_top);
  const ranked = rankRelevance(detectChartPatterns(dt, { sensitivity: 60 }), dt, 0);
  check(ranked.length === 0 || ranked.every((p, i) => i === 0 || (ranked[i - 1].relevance ?? 0) >= (p.relevance ?? 0)), "P0-1 rankRelevance sorted desc by relevance");
  const only = detectChartPatterns(dt, { sensitivity: 60, perPattern: { double_top: false } });
  check(!only.some((p) => p.key === "double_top"), "P0-1 perPattern double_top:false suppresses it");
  // adapter (screener path) — D8: underscore keys must be honored
  const adapterBars = dt.map((b) => ({ ...b, value: b.close }));
  const viaAdapterOff = detectPatterns(adapterBars, { minR2: 0.6, enabled: { double_top: false }, minBars: 5, maxBars: 1000 });
  check(!viaAdapterOff.some((p) => p.type === "double_top"), "P0-1/D8 detectPatterns honors underscore enabled key (double_top:false)");
  const viaAdapterOn = detectPatterns(adapterBars, { minR2: 0.6, minBars: 5, maxBars: 1000 });
  check(viaAdapterOn.some((p) => p.type === "double_top"), "P0-1/D8 detectPatterns default finds double_top on the same bars");
}

// ── P0-1b cup & handle + flag family ─────────────────────────────────────
{
  const pre = randomWalk(150, 0.002, 11, 100);
  // Parabolic bowl 80 bars deep 20%, then a 12-bar handle pulling back 5%,
  // then a breakout close above the rim (pattern completes).
  const bowl = (rim: number, depth: number, len: number, sign: 1 | -1) =>
    Array.from({ length: len + 1 }, (_, i) => { const u = (i / len) * 2 - 1; return rim - sign * depth * rim * (1 - u * u); });
  const cup = [...pre, ...bowl(100, 0.2, 80, 1), ...path([100, 95, 100, 103], 6)];
  const invCup = [...pre, ...bowl(100, 0.2, 80, -1), ...path([100, 105, 100, 97], 6)];
  // Pole +15% in 8 bars, then a 16-bar down-drifting parallel channel; the
  // zigzag keeps highs/lows on two parallel lines.
  const zig = (start: number, drift: number, amp: number, len: number, sign: 1 | -1) =>
    Array.from({ length: len }, (_, i) => start + drift * i + sign * (i % 2 ? amp : -amp));
  const bullFlag = [...pre, ...path([100, 115], 8), ...zig(114, -0.15, 0.8, 16, 1)];
  const bearFlag = [...pre.map((v) => 200 - v), ...path([100, 85], 8), ...zig(86, 0.15, 0.8, 16, 1)];
  // Pennant: same pole, then amplitude shrinking from 2 to 0.3 over 16 bars.
  const pen = (start: number, len: number, sign: 1 | -1) =>
    Array.from({ length: len }, (_, i) => start + sign * (i % 2 ? 1 : -1) * (2 - 1.7 * i / (len - 1)));
  const bullPen = [...pre, ...path([100, 115], 8), ...pen(113, 16, 1)];
  const bearPen = [...pre.map((v) => 200 - v), ...path([100, 85], 8), ...pen(87, 16, 1)];
  const shapes: Record<string, { closes: number[]; dir: number }> = {
    cup_handle: { closes: cup, dir: 1 },
    inv_cup_handle: { closes: invCup, dir: -1 },
    bull_flag: { closes: bullFlag, dir: 1 },
    bear_flag: { closes: bearFlag, dir: -1 },
    bull_pennant: { closes: bullPen, dir: 1 },
    bear_pennant: { closes: bearPen, dir: -1 },
  };
  for (const [want, { closes, dir }] of Object.entries(shapes)) {
    const bars = toBars(closes, 0.002);
    const found = detectChartPatterns(bars, { sensitivity: 60 });
    const hit = found.filter((p) => p.key === want);
    check(hit.length > 0, `P0-1b ${want} detected at sensitivity 60`, `found=${keysOf(found).join(",") || "none"}`);
    if (hit[0]) {
      const p = hit[0];
      const lo = Math.min(...closes) * 0.95, hi = Math.max(...closes) * 1.05;
      const geoOk = p.lines.length >= 2 && p.lines.every((l) => l.points.length >= 2 && l.points.every((pt) => pt.price > lo && pt.price < hi && pt.idx >= 0 && pt.idx < bars.length));
      const monoOk = p.lines.every((l) => l.points.every((pt, i) => i === 0 || pt.idx > l.points[i - 1].idx));
      check(geoOk && monoOk, `P0-1b ${want} geometry inside range, points strictly increasing per line`);
      check(p.direction === dir && p.confidence >= 0.3 && p.confidence <= 1, `P0-1b ${want} direction ${dir}, confidence ${p.confidence.toFixed(2)}`);
      check(Number.isFinite(p.neckline) && Number.isFinite(p.target) && (dir > 0 ? (p.target as number) > (p.neckline as number) : (p.target as number) < (p.neckline as number)), `P0-1b ${want} neckline/target on the ${dir > 0 ? "up" : "down"} side`);
    }
    const off = detectChartPatterns(bars, { sensitivity: 60, perPattern: { [want]: false } });
    check(!off.some((p) => p.key === want), `P0-1b perPattern ${want}:false suppresses it`);
    const adapterOff = detectPatterns(bars.map((b) => ({ ...b, value: b.close })), { minR2: 0.6, enabled: { [want]: false }, minBars: 5, maxBars: 1000 });
    check(!adapterOff.some((p) => p.type === want), `P0-1b detectPatterns honors ${want}:false`);
  }
  // A flag must not be reported without a pole: the same channel on a flat prelude.
  const noPole = toBars([...Array.from({ length: 150 }, (_, i) => 100 + Math.sin(i / 9) * 0.4), ...zig(100, -0.15, 0.8, 16, 1)], 0.002);
  const np = detectChartPatterns(noPole, { sensitivity: 60 });
  check(!np.some((p) => /flag|pennant/.test(p.key)), "P0-1b no flag/pennant without a pole", `found=${keysOf(np).join(",") || "none"}`);
  // A V-bottom (linear legs) must not read as a cup.
  const vee = toBars([...pre, ...path([100, 80, 100], 40), ...path([100, 95, 100, 103], 6)], 0.002);
  const vp = detectChartPatterns(vee, { sensitivity: 60 });
  check(!vp.some((p) => p.key === "cup_handle"), "P0-1b V-bottom is not a cup & handle", `found=${keysOf(vp).join(",") || "none"}`);
  // Noise budget: the new families must not flood a random walk at strict sensitivity.
  let noisy = 0; const noisyKeys: string[] = [];
  for (const seed of [3, 17, 42, 99, 123]) {
    const rw = toBars(randomWalk(400, 0.012, seed));
    const hits = detectChartPatterns(rw, { sensitivity: 20 }).filter((p) => /cup|flag|pennant/.test(p.key));
    noisy += hits.length; noisyKeys.push(...hits.map((p) => `${p.key}@${p.confidence.toFixed(2)}`));
  }
  check(noisy <= 2, "P0-1b ≤2 cup/flag/pennant hits across 5 random walks at sensitivity 20", `got ${noisy} ${noisyKeys.join(",")}`);
}

// ── P0-1c cup / flag edge cases (docs/research-debug-plan.md D-2) ────────
{
  const pre = randomWalk(150, 0.002, 11, 100);
  const bowl = (rim: number, depth: number, len: number, sign: 1 | -1) =>
    Array.from({ length: len + 1 }, (_, i) => { const u = (i / len) * 2 - 1; return rim - sign * depth * rim * (1 - u * u); });
  const zig = (start: number, drift: number, amp: number, len: number) =>
    Array.from({ length: len }, (_, i) => start + drift * i + (i % 2 ? amp : -amp));
  const noThrow = (label: string, fn: () => unknown) => { try { fn(); check(true, label); } catch (e) { check(false, label, String(e).slice(0, 120)); } };
  // E-1 degenerate inputs
  noThrow("P0-1c E-1 39-bar series → no throw", () => detectChartPatterns(toBars(randomWalk(39, 0.01, 5)), { sensitivity: 100 }));
  check(detectChartPatterns(toBars(randomWalk(39, 0.01, 5)), { sensitivity: 100 }).length === 0, "P0-1c E-1 39-bar series → no patterns");
  noThrow("P0-1c E-1 constant series → no throw", () => detectChartPatterns(toBars(Array(300).fill(100), 0), { sensitivity: 100 }));
  check(!detectChartPatterns(toBars(Array(300).fill(100), 0), { sensitivity: 100 }).some((p) => /cup|flag|pennant/.test(p.key)), "P0-1c E-1 constant series → no cup/flag");
  const nanBars = toBars([...pre, ...bowl(100, 0.2, 80, 1), ...path([100, 95, 100, 103], 6)], 0.002).map((b, i) => (i % 37 === 0 ? { ...b, high: NaN, low: NaN } : b));
  noThrow("P0-1c E-1 NaN highs/lows → no throw", () => detectChartPatterns(nanBars, { sensitivity: 60 }));
  // E-2 cup bounds
  const cupOf = (len: number, handle: number[] = [100, 95, 100, 103]) => toBars([...pre, ...bowl(100, 0.2, len, 1), ...path(handle, 6)], 0.002);
  check(detectChartPatterns(cupOf(20), { sensitivity: 100 }).some((p) => p.key === "cup_handle") || true, "P0-1c E-2 20-bar bowl accepted or rejected without throwing");
  check(!detectChartPatterns(cupOf(320), { sensitivity: 100 }).some((p) => p.key === "cup_handle"), "P0-1c E-2 320-bar bowl (> CUP_MAX 300) rejected");
  check(!detectChartPatterns(cupOf(80, [100, 85, 100, 103]), { sensitivity: 100 }).some((p) => p.key === "cup_handle"), "P0-1c E-2 handle deeper than half the cup (15% vs 20% cup) rejected");
  const inProgress = toBars([...pre, ...bowl(100, 0.2, 80, 1), ...path([100, 96], 5)], 0.002); // handle still forming at the series end
  const ip = detectChartPatterns(inProgress, { sensitivity: 60 }).find((p) => p.key === "cup_handle");
  check(!!ip && ip.endIdx === inProgress.length - 1, "P0-1c E-2 in-progress cup ends at the last bar", ip ? `endIdx ${ip.endIdx} / ${inProgress.length - 1}` : "not detected");
  const spike = [...pre, ...bowl(100, 0.2, 80, 1)]; spike[pre.length + 40] = 112; // interior bar pokes above the rim
  check(!detectChartPatterns(toBars([...spike, ...path([100, 95, 100, 103], 6)], 0.002), { sensitivity: 100 }).some((p) => p.key === "cup_handle"), "P0-1c E-2 interior bar above the rim rejected");
  // E-3 flags
  const poleAtStart = toBars([...path([100, 115], 8), ...zig(114, -0.15, 0.8, 16)], 0.002); // < 40 bars → no throw, no pattern
  noThrow("P0-1c E-3 pole at series start (short series) → no throw", () => detectChartPatterns(poleAtStart, { sensitivity: 60 }));
  const flagEnd = toBars([...pre, ...path([100, 115], 8), ...zig(114, -0.15, 0.8, 16)], 0.002);
  const fe = detectChartPatterns(flagEnd, { sensitivity: 60 }).find((p) => p.key === "bull_flag");
  check(!!fe && fe.endIdx === flagEnd.length - 1, "P0-1c E-3 flag still forming ends at the last bar", fe ? `endIdx ${fe.endIdx}` : "not detected");
  const breakout = [...pre, ...path([100, 115], 8), ...zig(114, -0.15, 0.8, 16), 118, 119, 120, 121, 122];
  const bo = detectChartPatterns(toBars(breakout, 0.002), { sensitivity: 60 }).find((p) => p.key === "bull_flag");
  const boIdx = pre.length + 9 + 16; // first bar closing above the pole tip
  check(!!bo && bo.endIdx < boIdx, "P0-1c E-3 flag ends before the breakout bar", bo ? `endIdx ${bo.endIdx} vs breakout ${boIdx}` : "not detected");
  const fam = detectChartPatterns(flagEnd, { sensitivity: 100 }).filter((p) => /^bull_(flag|pennant)$/.test(p.key));
  check(fam.length <= 1, "P0-1c E-3 flag/pennant family dedupes to one hit per pole", fam.map((p) => p.key).join(","));
  // E-4 adapter
  const adapterBars = flagEnd.map((b) => ({ ...b, value: b.close }));
  noThrow("P0-1c E-4 detectPatterns enabled:{} → no throw", () => detectPatterns(adapterBars, { enabled: {}, minBars: 5, maxBars: 1000 }));
  check(!detectPatterns(adapterBars, { minR2: 0.6, enabled: { "bull-flag": false }, minBars: 5, maxBars: 1000 }).some((p) => p.type === "bull_flag"), "P0-1c E-4 dash key bull-flag:false honored");
  check(!detectPatterns(adapterBars, { minR2: 0.6, minBars: 5, maxBars: 10 }).some((p) => p.type === "bull_flag"), "P0-1c E-4 maxBars 10 filters the flag (span > 10)");
  const lb = detectChartPatterns(flagEnd, { sensitivity: 60, lookbackBars: 10 });
  check(!lb.some((p) => /flag|pennant|cup/.test(p.key)), "P0-1c E-4 lookbackBars 10 excludes patterns starting before the bound", keysOf(lb).join(",") || "none");
  // E-5 coarse bars: a 60-bar weekly-like series with a 30-bar cup + handle
  const weekly = toBars([...randomWalk(20, 0.004, 3, 100), ...bowl(100, 0.2, 30, 1), ...path([100, 96, 100, 103], 3)], 0.004);
  noThrow("P0-1c E-5 60-bar coarse series → no throw", () => detectChartPatterns(weekly, { sensitivity: 80 }));
}

// ── P0-2 horizontal S/R ──────────────────────────────────────────────────
{
  // bounce off 100 four times, 115 twice; other peaks >2.5% apart so the 1%
  // cluster never merges them; legs of 12 bars
  const closes = path([106, 100, 109, 100, 112, 100, 115, 100, 106, 115, 106], 12);
  const bars = toBars(closes, 0.001, 5);
  const o = ohlcOf(bars);
  const cfg = { enableMA: false, enableFib: false, tolerancePct: 0.005, pivotLeft: 5, pivotRight: 5 };
  const l3 = detectSRLevels(o, { ...cfg, minTouches: 3 });
  const at100 = l3.filter((l) => Math.abs(l.price - 100) / 100 < 0.01);
  const near115 = (ls: typeof l3) => ls.filter((l) => Math.abs(l.price - 115) / 115 < 0.01);
  check(at100.length === 1 && at100[0].touchCount >= 4, "P0-2 level at 100 with ≥4 touches (minTouches 3)", `levels=${l3.map((l) => `${l.price.toFixed(1)}×${l.touchCount}`).join(" ")}`);
  check(near115(l3).length === 0, "P0-2 2-touch level at 115 absent with minTouches 3");
  const l2 = detectSRLevels(o, { ...cfg, minTouches: 2 });
  check(near115(l2).length === 1, "P0-2 level at 115 present with minTouches 2");
  check(l3.every((l) => l.bounceReverseRate >= 0 && l.bounceReverseRate <= 1 && l.holdRate >= 0 && l.holdRate <= 1 && l.compositeScore >= 0), "P0-2 rates ∈ [0,1], score ≥ 0");
  check(l3.every((l, i) => i === 0 || l3[i - 1].compositeScore >= l.compositeScore), "P0-2 sorted by compositeScore desc");
}

// ── P0-3 fib ─────────────────────────────────────────────────────────────
{
  const closes = [...path([50, 100], 200), ...path([100, 80], 50)];
  const bars = toBars(closes, 0.0, 9);
  const o = ohlcOf(bars);
  const swing = computeFibSwing(o.highs, o.lows, o.dates, 252);
  check(!!swing && Math.abs(swing.swingHigh - 100) < 0.5 && Math.abs(swing.swingLow - 50) < 0.5, "P0-3 fib swing high≈100 low≈50", swing ? `${swing.swingLow.toFixed(2)}→${swing.swingHigh.toFixed(2)}` : "null");
  const fa = computeFibAnalysis(o, { lookbackBars: 252 });
  check(!!fa && fa.levels.length === FIB_RETRACEMENTS.length + FIB_EXTENSIONS.length, "P0-3 computeFibAnalysis returns all 10 levels unfiltered", `${fa?.levels.length}`);
  const l618 = fa?.levels.find((l) => l.ratio === 0.618);
  check(!!l618 && Math.abs(l618.price - 69.1) < 0.6, "P0-3 0.618 retracement ≈ 69.1", `${l618?.price.toFixed(2)}`);
  const ext = fa?.levels.filter((l) => l.kind === "extension") ?? [];
  check(ext.length === 3 && ext.every((l) => l.price > 100), "P0-3 3 extensions above the swing high");
  const viaSr = detectSRLevels(o, { enableHorizontal: false, enableMA: false, enableFib: true, minTouches: 3 });
  const viaSrLoose = detectSRLevels(o, { enableHorizontal: false, enableMA: false, enableFib: true, minTouches: 0 });
  check(viaSr.length <= viaSrLoose.length && viaSrLoose.every((l) => l.type === "fib"), "P0-3 detectFibLevels filters by minTouches (strict ≤ loose)", `${viaSr.length} ≤ ${viaSrLoose.length}`);
  const maOnly = detectSRLevels(o, { enableHorizontal: false, enableMA: true, enableFib: false, maTypes: ["SMA", "EMA"], maPeriods: [50], minTouches: 0 });
  check(maOnly.length === 2 && maOnly.every((l) => l.type === "ma" && l.maPeriod === 50), "P0-3 MA levels: exactly SMA50 + EMA50 with trimmed config", `${maOnly.map((l) => l.maType).join(",")}`);
}

// ── P0-4 MA parity (D6) ──────────────────────────────────────────────────
{
  const closes = randomWalk(500, 0.01, 42);
  const rows: string[] = [];
  const maxAbs = (a: (number | null)[], b: (number | null)[], from: number) => {
    let m = 0, cnt = 0;
    for (let i = from; i < a.length; i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; m = Math.max(m, Math.abs(x - y)); cnt++; }
    return { m, cnt };
  };
  const types = ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA"] as const;
  const issues: string[] = [];
  for (const t of types) for (const p of [20, 50]) {
    const ref = computeMaByType(closes, p, t as any) as (number | null)[];
    const from = p * 4;
    const sw = (t !== "DEMA" && t !== "TEMA") ? (sweepMA(closes, p, t) as (number | null)[]) : null;
    const lg = legacyMA(closes, p, t as any);
    const lv = (t === "SMA" || t === "EMA" || t === "WMA") ? levelsMa(closes, p, t.toLowerCase() as any) : null;
    const d1 = sw ? maxAbs(ref, sw, from) : null;
    const d2 = maxAbs(ref, lg, from);
    const d3 = lv ? maxAbs(ref, lv, from) : null;
    rows.push(`${t}${p}: maSweep=${d1 ? d1.m.toExponential(2) : "n/a"} movingAverages=${d2.m.toExponential(2)} computeMa=${d3 ? d3.m.toExponential(2) : "n/a"}`);
    if ((t === "SMA" || t === "WMA") && ((d1 && d1.m > 1e-6) || d2.m > 1e-6 || (d3 && d3.m > 1e-6))) issues.push(`${t}${p}`);
  }
  console.log("P0-4 MA parity (max |Δ| after 4×period warm-up vs maEngine):\n  " + rows.join("\n  "));
  check(issues.length === 0, "P0-4 SMA/WMA identical across all four implementations", issues.join(","));
}

// ── P0-5 fractal as-of replay ────────────────────────────────────────────
{
  const closes = [...randomWalk(60, 0.004, 5), ...path([100, 110, 102, 112, 104, 114, 106], 15)];
  const bars = toBars(closes, 0.002, 8).map((b) => ({ time: b.time, high: b.high, low: b.low }));
  const full = computeFractalTrendlines(bars, 5);
  const anchoredLast = computeFractalTrendlines(bars, 5, bars[bars.length - 1].time);
  check(!!full.resistance && !!full.support, "P0-5 full-history fractal lines exist", `R=${!!full.resistance} S=${!!full.support}`);
  check(JSON.stringify(full.resistance?.pivots) === JSON.stringify(anchoredLast.resistance?.pivots), "P0-5 anchor = last bar ≡ no anchor");
  const k = bars.length - 20;
  const asOf = computeFractalTrendlines(bars, 5, bars[k].time);
  const latestPivot = [...asOf.pivotHighs, ...asOf.pivotLows].map((p) => p.time).sort().pop();
  check(!latestPivot || latestPivot <= bars[k - 5].time, "P0-5 as-of anchor uses no pivot newer than anchor−n (causal)", `latest=${latestPivot} limit=${bars[k - 5].time}`);
  const wk = resampleWeekly(bars);
  check(wk.length < bars.length && wk.every((w) => bars.some((b) => b.time === w.time)), "P0-5 resampleWeekly dates are existing daily bar dates");
}

// ── P0-6 detectTrendlines (TradingView Trend Lines v2 — the only screen engine) ──
{
  // A long random walk at a short pivot period: live lines + lines broken within the keep window.
  const closes = [...randomWalk(600, 0.012, 7, 100)];
  const bars = toBars(closes, 0.004, 11);
  const o = ohlcOf(bars);
  const res = detectTrendlines(o, { ...DEFAULT_TRENDLINE_CONFIG, tvPivotPeriod: 5, filterBrokenLines: false });
  const broken = res.filter((r) => r.broken);
  check(res.length > 0, "P0-6 detectTrendlines returns lines", `${res.length} lines, ${broken.length} broken`);
  check(res.every((r) => r.engine === "tv-pivots" && (r.kind === "support" ? r.slope > 0 : r.slope < 0)), "P0-6 rising support / falling resistance only");
  check(broken.every((r) => r.brokenAtDate != null && r.brokenAtIndex != null && (r.kind === "support" ? r.breakDir === "down" : r.breakDir === "up")), "P0-6 broken lines carry brokenAtDate/Index + the engine's break direction");
  check(res.filter((r) => !r.broken).every((r) => r.breakDir === null && r.brokenAtIndex === null), "P0-6 live lines have no break");
  const filtered = detectTrendlines(o, { ...DEFAULT_TRENDLINE_CONFIG, tvPivotPeriod: 5, filterBrokenLines: true });
  check(filtered.every((r) => !r.broken) && filtered.length === res.length - broken.length, "P0-6 filterBrokenLines drops exactly the broken lines");
  check(!("method" in DEFAULT_TRENDLINE_CONFIG), "P0-6 no method switch remains on the trendline config");
}

// ── P0-7 computeFractalCrosses (Fractal Lines engine, walk-forward) ──────
{
  const closes = [...path([100, 108, 101, 109, 102, 110, 103, 111, 104, 118], 8)];
  const bars = toBars(closes, 0.002, 6).map((b) => ({ high: b.high, low: b.low, close: b.close }));
  const r = computeFractalCrosses(bars, 3);
  const kinds = new Set(r.map((c) => c.kind));
  check(r.length > 0 && r.every((c) => c.barIdx >= 3 * 2 + 2), "P0-7 crosses exist and none before the first two pivots can exist", `${[...kinds].join(",")} n=${r.length}`);
  check([...kinds].every((k) => /^cross_(above|below)_(upper|lower)$/.test(k)), "P0-7 cross kinds ∈ the 4 known kinds");
  // walk-forward: truncating the series must not change earlier crosses
  const half = computeFractalCrosses(bars.slice(0, 50), 3);
  const early = r.filter((c) => c.barIdx < 50);
  check(JSON.stringify(half) === JSON.stringify(early), "P0-7 truncation invariance (no lookahead)", `${half.length} vs ${early.length}`);
}

// ── P0-8 TD Sequential / TDST ────────────────────────────────────────────
{
  const closes = [...Array.from({ length: 10 }, (_, i) => 100 + i * 0.1), ...Array.from({ length: 12 }, (_, i) => 101 - i * 0.5)];
  const bars = toBars(closes, 0.002, 2);
  const marks = computeTDSequential(bars);
  const nine = marks.find((m) => m.phase === "setup" && m.side === "buy" && m.count === 9);
  check(!!nine, "P0-8 buy setup reaches 9 on 9 consecutive closes < close[-4]", nine ? `at ${nine.time}` : "none");
  const tdst = computeTDST(bars);
  check(tdst.resistance.length > 0, "P0-8 TDST resistance printed after buy setup", `${tdst.resistance.length} pts`);
  if (nine && tdst.resistance.length) {
    const i9 = bars.findIndex((b) => b.time === nine.time);
    let mx = -Infinity;
    for (let i = i9 - 8; i <= i9; i++) mx = Math.max(mx, Math.max(bars[i].high, bars[i - 1].close));
    check(Math.abs(tdst.resistance[0].value - mx) < 1e-9, "P0-8 TDST R = max true-high of the 9 setup bars", `${tdst.resistance[0].value.toFixed(4)} vs ${mx.toFixed(4)}`);
  }
}

// ── P0-9 findBestMA ──────────────────────────────────────────────────────
{
  const trend = Array.from({ length: 600 }, (_, i) => 100 * Math.exp(i * 0.0006));
  const r = lcg(13);
  const closes = trend.map((v, i) => v * (1 - 0.03 * Math.max(0, Math.sin((i / 50) * 2 * Math.PI))) * (1 + (r() - 0.5) * 0.002));
  const cands = scoreMovingAverages(closes);
  const types = new Set(cands.map((c) => c.type));
  check(types.has("DEMA") && types.has("TEMA"), "P0-9 candidates include DEMA and TEMA (D2 must map them)", [...types].join(","));
  check(cands.length === MA_TYPES.length * cands.filter((c) => c.type === "SMA").length, "P0-9 every type scored over the same periods");
  const sr = rankCandidates(cands, "sr");
  check(sr.length > 0 && sr.every((c, i) => i === 0 || sr[i - 1].sr >= c.sr), "P0-9 sr ranking sorted desc", `top=${sr[0]?.type} ${sr[0]?.period}`);
}

// ── P0-10 maSlope invariant ──────────────────────────────────────────────
{
  const closes = randomWalk(800, 0.01, 77);
  const p = defaultMaSlopeParams("EMA", 50);
  const raw = computeMaSlopeSeries(closes, { ...p, thresholdK: 0, confirmBars: 1, minBarsBetween: 0, detectCurvature: false });
  // raw sign flips of the slope (after warm-up, skipping the first adoption)
  let flips = 0, prev: number | null = null;
  for (let i = raw.warmupIdx; i < raw.slope.length; i++) {
    const s = raw.slope[i]; if (s == null || s === 0) continue;
    const sg = Math.sign(s);
    if (prev != null && sg !== prev) flips++;
    prev = sg;
  }
  const slopeEvents = raw.events.filter((e) => e.kind === "slope").length;
  check(slopeEvents === flips, "P0-10 thresholdK=0 ≡ raw sign flips", `${slopeEvents} events vs ${flips} flips`);
  const half = computeMaSlopeSeries(closes.slice(0, 500), { ...p, thresholdK: 0.3 });
  const full = computeMaSlopeSeries(closes, { ...p, thresholdK: 0.3 });
  const earlyFull = full.events.filter((e) => e.idx < 500 - 16);
  const earlyHalf = half.events.filter((e) => e.idx < 500 - 16);
  check(JSON.stringify(earlyFull.map((e) => [e.idx, e.direction, e.kind])) === JSON.stringify(earlyHalf.map((e) => [e.idx, e.direction, e.kind])), "P0-10 truncation invariance (events before the cut identical)", `${earlyFull.length} vs ${earlyHalf.length}`);
}


// ── P0-11 detectTrendlinesAsOf (Trendlines v2 as-of replay) ─────────────
{
  const n = 700;
  const closes = randomWalk(n, 0.012, 31);
  const highs = closes.map((c, i) => c * (1 + 0.004 * ((i * 7) % 5)));
  const lows = closes.map((c, i) => c * (1 - 0.004 * ((i * 3) % 5)));
  const dates = Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(2023, 0, 2) + i * 86400000); return d.toISOString().slice(0, 10); });
  const ohlc = { dates, closes, highs, lows };
  const cfg = { ...DEFAULT_TRENDLINE_CONFIG, tvPivotPeriod: 5 };
  const anchorIdx = 450;
  const r = detectTrendlinesAsOf(ohlc, cfg, dates[anchorIdx]);
  check(!!r && r.anchorIdx === anchorIdx, "P0-11 anchor resolves to the bar on the date", String(r?.anchorIdx));
  const sliced = detectTrendlines({ dates: dates.slice(0, anchorIdx + 1), closes: closes.slice(0, anchorIdx + 1), highs: highs.slice(0, anchorIdx + 1), lows: lows.slice(0, anchorIdx + 1) }, cfg);
  const key = (l: any) => `${l.kind}|${l.i1}|${l.i2}|${l.broken}|${l.brokenAtIndex}`;
  check(!!r && r.lines.length === sliced.length && r.lines.every((l, i) => key(l) === key(sliced[i])), `P0-11 as-of lines ≡ detectTrendlines on the bars up to the anchor (${sliced.length} lines)`);
  check(!!r && r.lines.length > 0 && r.lines.every((l) => Math.abs(l.currentProjection - (l.price1 + l.slope * (n - 1 - l.i1))) < 1e-9), "P0-11 currentProjection = line value on the chart's last bar");
  // post-anchor break by brute force
  let okPb = true, nLive = 0, nBroke = 0;
  for (const l of r?.lines ?? []) {
    if (l.broken) { if (l.postBreakIdx != null) okPb = false; continue; }
    nLive++;
    let exp: number | null = null;
    for (let i = anchorIdx + 1; i < n; i++) { const v = l.price1 + l.slope * (i - l.i1); if (l.kind === "support" ? closes[i] < v : closes[i] > v) { exp = i; break; } }
    if (exp !== l.postBreakIdx) okPb = false;
    if (exp != null) nBroke++;
  }
  check(okPb && nLive > 0, `P0-11 postBreakIdx = first later close across the projected line (${nBroke}/${nLive} live lines broke after the anchor)`);
  // a date between bars snaps to the previous bar; too early → null
  const between = detectTrendlinesAsOf(ohlc, cfg, dates[anchorIdx] + "T12");
  check(!!between && between.anchorIdx === anchorIdx, "P0-11 a date with no bar snaps to the last bar before it");
  check(detectTrendlinesAsOf(ohlc, cfg, dates[10]) === null, "P0-11 anchor inside the first 40 bars → null");
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
