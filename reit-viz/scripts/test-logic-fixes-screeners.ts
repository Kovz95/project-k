// Regression checks for the screener calculation fixes (plain-English headers
// plan §4b #21, #22, #26):
//   21. Fib Analysis: a run of consecutive near-level bars is ONE touch; Avg
//       bounce includes negative (broke-through) moves; recency from As of.
//       Shared srLevels.evaluateTouches keeps its old numbers by default.
//   22. Pattern Screener: pattern rows have no R² (null, not the confidence);
//       channel rows carry detectChannels' touch count.
//   26. Find Best MA mode labels match the panel's column headers.
// Run: npx tsx scripts/test-logic-fixes-screeners.ts
import { evaluateTouches, detectSRLevels, DEFAULT_SR_CONFIG } from "../client/src/lib/srLevels";
import { computeFibAnalysis } from "../client/src/lib/fibAnalysis";
import { detectPatterns, detectChannels } from "../client/src/lib/computeAutoTrendlines";
import { MODE_LABELS } from "../client/src/lib/findBestMA";
import { engineOnNode } from "../server/engine";

// Fibonacci's swing and levels are the engine's (one-indicator-library step 8 part 2).
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

const d0 = Date.UTC(2024, 0, 1);
const day = (i: number) => new Date(d0 + i * 86400000).toISOString().slice(0, 10);
const mkOhlc = (closes: number[]) => ({ closes, highs: closes.slice(), lows: closes.slice(), dates: closes.map((_, i) => day(i)) });

// ── 21a/b. Touch runs and negative bounces (level = 100, tol 0.5%) ──
{
  // Touch 1: three consecutive bars at the level, then a bounce to 106.
  // Touch 2: one bar at the level, then a break down to 95 (negative move).
  const closes = [110, 108, 105, 100, 100.2, 99.9, 103, 106, 106, 106, 106, 106, 103, 100, 98, 96, 95, 95, 95, 95, 95];
  const ohlc = mkOhlc(closes);
  const base = { ...DEFAULT_SR_CONFIG, tolerancePct: 0.005, bounceLookahead: 5, bounceThresholdPct: 0.015, holdBars: 5 };
  const legacy = evaluateTouches(100, ohlc, base);
  const fixed = evaluateTouches(100, ohlc, { ...base, mergeTouchRuns: true, includeNegativeBounces: true });
  check("legacy default still counts every bar (4)", legacy.touchCount === 4, String(legacy.touchCount));
  check("merged: a run of 3 bars + 1 bar = 2 touches", fixed.touchCount === 2, String(fixed.touchCount));
  check("merged touch anchored on the run's first bar", fixed.touches[0]?.index === 3 && fixed.touches[1]?.index === 13,
    fixed.touches.map((t) => t.index).join(","));
  check("merged lastTouchDate = last bar of the latest run", fixed.lastTouchDate === day(13), String(fixed.lastTouchDate));
  check("legacy lastTouchDate unchanged", legacy.lastTouchDate === day(13), String(legacy.lastTouchDate));
  // Touch 1 (support, bar 3): best close in next 5 bars = 106 → +6%.
  // Touch 2 (bar 13, close 100 ≥ level → support): best close in next 5 = 98 → −2%.
  const t1 = fixed.touches[0].bounceMagnitudePct!, t2 = fixed.touches[1].bounceMagnitudePct!;
  check("touch magnitudes +6% / −2%", close(t1, 6, 1e-6) && close(t2, -2, 1e-6), `${t1}, ${t2}`);
  check("avg bounce includes the negative move (+2%)", close(fixed.avgBounceMagnitudePct, 2, 1e-6), String(fixed.avgBounceMagnitudePct));
  const legacyNoNeg = legacy.touches.filter((t) => t.bounceMagnitudePct != null && t.bounceMagnitudePct >= 0);
  const legacyAvg = legacyNoNeg.reduce((s, t) => s + t.bounceMagnitudePct!, 0) / legacyNoNeg.length;
  check("legacy avg bounce still drops negative moves", close(legacy.avgBounceMagnitudePct, legacyAvg, 1e-9), `${legacy.avgBounceMagnitudePct} vs ${legacyAvg}`);
  check("merged bounce rate = 1 of 2", close(fixed.bounceReverseRate, 0.5), String(fixed.bounceReverseRate));

  // ── 21c. Recency from As of ──
  const asOf = day(13 + 30); // 30 days after the last touch
  const withAsOf = evaluateTouches(100, ohlc, { ...base, mergeTouchRuns: true, includeNegativeBounces: true, asOfDate: asOf });
  check("daysSinceLastTouch measured from As of (30)", withAsOf.daysSinceLastTouch === 30, String(withAsOf.daysSinceLastTouch));
  const expected = 0.3 * Math.min(2 / 10, 1) + 0.3 * withAsOf.bounceReverseRate + 0.2 * withAsOf.holdRate + 0.2 * (1 - 30 / 365);
  check("strength score uses As-of recency", close(withAsOf.compositeScore, expected, 1e-12), `${withAsOf.compositeScore} vs ${expected}`);
  check("no As of → measured from today (≫ 30 days for a 2024 series)", (fixed.daysSinceLastTouch ?? 0) > 300, String(fixed.daysSinceLastTouch));
}

// ── 21. computeFibAnalysis uses the fixed counting + forwards asOfDate ──
{
  // Up-swing 100 → 200 then a pull-back that sits on the 50% level (150) for 4 bars.
  const closes: number[] = [];
  for (let i = 0; i <= 50; i++) closes.push(100 + 2 * i);          // 100..200
  for (let i = 1; i <= 10; i++) closes.push(200 - 5 * i);          // 195..150
  closes.push(150, 150.3, 149.8);                                   // run continues (4 bars at 150 incl. the 150 above)
  for (let i = 1; i <= 8; i++) closes.push(150 + 2 * i);           // bounce to 166
  const ohlc = mkOhlc(closes);
  const lastDate = ohlc.dates[ohlc.dates.length - 1];
  const fa = computeFibAnalysis(ohlc, { lookbackBars: 252, asOfDate: lastDate });
  const half = fa?.levels.find((l) => l.kind === "retracement" && l.ratio === 0.5);
  // Bars near 150 (±0.5%): the up-leg's 150 and 151 (i=25,26 → 150,152? 152 is 1.3% off) and the 4-bar pull-back run.
  const legacyHalf = half ? evaluateTouches(half.price, ohlc, { ...DEFAULT_SR_CONFIG, tolerancePct: 0.005 }) : null;
  check("fib 50% level found at 150", !!half && close(half.price, 150, 1e-9), String(half?.price));
  check("fib touches merged (fewer than per-bar count)", !!half && !!legacyHalf && half.touchCount < legacyHalf.touchCount,
    `${half?.touchCount} vs legacy ${legacyHalf?.touchCount}`);
  check("fib touches = 2 visits (up-leg pass + pull-back run)", half?.touchCount === 2, String(half?.touchCount));
  check("fib recency anchored on asOfDate", half?.daysSinceLastTouch === 8, String(half?.daysSinceLastTouch));
}

// ── 21. Shared detectSRLevels (Levels & Trendlines, Charts S/R, Level Proximity…) unchanged by default ──
{
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const closes: number[] = []; let p = 100;
  for (let i = 0; i < 400; i++) { p = Math.max(80, Math.min(120, p + rnd() * 3)); closes.push(p); }
  const ohlc = { closes, highs: closes.map((c) => c * 1.004), lows: closes.map((c) => c * 0.996), dates: closes.map((_, i) => day(i)) };
  const lv = detectSRLevels(ohlc, { enableMA: false, enableFib: true });
  let same = lv.length > 0;
  for (const l of lv) {
    // Re-derive with the explicit legacy flags; must match exactly.
    const r = evaluateTouches(l.price, ohlc, { ...DEFAULT_SR_CONFIG, mergeTouchRuns: false, includeNegativeBounces: false, asOfDate: "" });
    if (r.touchCount !== l.touchCount || r.avgBounceMagnitudePct !== l.avgBounceMagnitudePct) same = false;
    // Legacy per-bar count: every bar within tolerance.
    const perBar = closes.filter((c, i) => Math.abs(c - l.price) / c <= 0.005 || Math.abs(ohlc.highs[i] - l.price) / l.price <= 0.005 || Math.abs(ohlc.lows[i] - l.price) / l.price <= 0.005).length;
    if (perBar !== l.touchCount) same = false;
  }
  check("detectSRLevels default = legacy per-bar counting", same, `${lv.length} levels`);
}

// ── 22. Pattern Screener R² / channel touches ──
{
  // Rising regression channel with oscillation → detectChannels finds it and counts band touches.
  const bars = Array.from({ length: 160 }, (_, i) => {
    const c = 100 + 0.3 * i + 3 * Math.sin(i * 0.45);
    return { time: day(i), value: c, close: c, high: c + 0.4, low: c - 0.4, open: c };
  });
  const ch = detectChannels(bars as any, { lookbackBars: [100], minR2: 0, minContainment: 0, minTouches: 0 } as any);
  check("detectChannels returns a channel with touches > 0", ch.length > 0 && (ch[0].touches ?? 0) > 0, String(ch[0]?.touches));
  check("channel R² is a real 0–1 fit", ch.length > 0 && typeof ch[0].r2 === "number" && ch[0].r2! > 0 && ch[0].r2! <= 1, String(ch[0]?.r2));
  // Converging oscillation → a symmetric triangle (+ double tops/bottoms).
  const tri = Array.from({ length: 200 }, (_, i) => {
    const c = 100 + 10 * (1 - i / 200) * Math.sin(i * 0.25);
    return { time: day(i), value: c, close: c, high: c + 0.3, low: c - 0.3, open: c };
  });
  const pats = detectPatterns(tri as any, { sensitivity: 100 } as any);
  check("pattern rows carry no R² (undefined, not the confidence)", pats.length > 0 && pats.every((p: any) => p.r2 === undefined), `${pats.length} patterns`);
}
{
  // Screener mapping (lib/patternScreenEngine.scanPatternItem): pattern r2 → null, channel touches passed through.
  try {
    const eng = await import("../client/src/lib/patternScreenEngine");
    // First half: triangle (patterns); whole series ends in a rising oscillating channel.
    const bars = Array.from({ length: 300 }, (_, i) => {
      const c = i < 200 ? 100 + 10 * (1 - i / 200) * Math.sin(i * 0.25) : 100 + 0.3 * (i - 200) + 3 * Math.sin(i * 0.45);
      return { time: day(i), value: c, high: c + 0.4, low: c - 0.4 };
    });
    const series = bars.map((b) => ({ time: b.time, value: b.value }));
    const cfg: any = { timeframe: "daily", patternsEnabled: true, channelsEnabled: true, minConfidence: 0, maxAgeBars: 0, directionFilter: "all" };
    const res: any = (eng as any).scanPatternItem("TEST", "TEST", { ohlcLike: null, series, bars } as any, cfg,
      { sensitivity: 100 }, { lookbackBars: [100], minR2: 0, minContainment: 0, minTouches: 0 });
    const hits: any[] = res?.hits ?? [];
    const chHits = hits.filter((h) => h.kind === "channel"), pHits = hits.filter((h) => h.kind === "pattern");
    if (res?.status !== "ok") check("scanPatternItem ran", false, JSON.stringify(res).slice(0, 200));
    else {
      check("screener channel hit has touches > 0", chHits.length > 0 && chHits.every((h) => h.touches > 0), chHits.map((h) => h.touches).join(","));
      check("screener channel hit R² is numeric", chHits.every((h) => typeof h.r2 === "number"));
      check("screener pattern hits have R² null", pHits.every((h) => h.r2 === null), `${pHits.length} pattern hits`);
    }
  } catch (e: any) {
    check("screener mapping ran", false, String(e?.message ?? e));
  }
}

// ── 26. Find Best MA labels ──
check("MODE_LABELS match panel headers",
  MODE_LABELS.hug === "Tracks price" && MODE_LABELS.sr === "Bounce rate" && MODE_LABELS.trend === "Regime split" && MODE_LABELS.composite === "Overall",
  JSON.stringify(MODE_LABELS));

console.log(fails ? `\n${fails} FAILED` : "\nall ok");
process.exit(fails ? 1 : 0);
