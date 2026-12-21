// TradingView "Trend Lines v2" port — engine checks (docs/tv-trendlines-plan.md P0).
// Pure-TS, no browser: run from reit-viz/ with
//   npx tsx --tsconfig tsconfig.json verify-tv-trendlines.mts
// 1. A NAIVE per-bar translation of the Pine script (recompute everything every
//    bar, full validity walks) must draw exactly the same lines as the incremental
//    engine on every bar of a random walk, and the engine's breaks must equal
//    "a line drawn on t−1 crossed by close[t]".
// 2. Synthetic cases: rising-support break down, falling-resistance break up,
//    between-anchor violation rejected, pivot confirmation lag, PPnum aging
//    without a break, tolerance band, adapter + keyTechnicals wiring.

import { tvLineValueAt, type TvTrendlineConfig } from "@/lib/tvTrendlines";
import { computeTvTrendlines } from "@/lib/engine/charts";
import { engineOnNode } from "./server/engine";

// Charts' Trendlines v2 is the engine's (one-indicator-library step 8 part 2 batch C).
if (!(await engineOnNode())) throw new Error("the engine didn't start");
import { detectTrendlines, TrendlinesPanel } from "@/lib/trendlines";
import { computeKeyTechnicals, walkForwardBreaks, selectKeyDiagonals, lineBreak } from "@/lib/keyTechnicals";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
};

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function dates(n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(2020, 0, 1));
  while (out.length < n) { const dow = d.getUTCDay(); if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
function randomWalk(n: number, seed: number) {
  const rng = mulberry32(seed);
  const closes: number[] = [], highs: number[] = [], lows: number[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    p *= 1 + (rng() - 0.5) * 0.04;
    const h = p * (1 + rng() * 0.01), l = p * (1 - rng() * 0.01);
    closes.push(p); highs.push(h); lows.push(l);
  }
  return { closes, highs, lows };
}

// ── naive Pine translation ─────────────────────────────────────────────────
type NLine = { kind: "support" | "resistance"; i1: number; i2: number };
function naiveDrawn(bars: { closes: number[]; highs: number[]; lows: number[] }, t: number, cfg: TvTrendlineConfig): NLine[] {
  const { closes, highs, lows } = bars;
  const { pivotPeriod: prd, pivotCount: PP, maxLines, tolPct: tol } = cfg;
  const isPH = (c: number) => { for (let j = c - prd; j <= c + prd; j++) if (j !== c && !(highs[j] < highs[c])) return false; return true; };
  const isPL = (c: number) => { for (let j = c - prd; j <= c + prd; j++) if (j !== c && !(lows[j] > lows[c])) return false; return true; };
  // pivots confirmed by bar t: pivot bar c with c + prd <= t, c - prd >= 0; arrays newest first, last PP.
  const tpos: number[] = [], bpos: number[] = [];
  for (let c = prd; c + prd <= t; c++) { if (isPH(c)) tpos.unshift(c); if (isPL(c)) bpos.unshift(c); }
  const tv = tpos.slice(0, PP), bv = bpos.slice(0, PP);
  const out: NLine[] = [];
  // support (bval/bpos)
  let countlo = 0, counthi = 0;
  for (let p1 = 0; p1 <= PP - 2; p1++) {
    if (countlo <= maxLines) {
      let found: NLine | null = null;
      for (let p2 = PP - 1; p2 >= p1 + 1; p2--) {
        if (p1 >= bv.length || p2 >= bv.length) continue;
        const pos1 = bv[p1], pos2 = bv[p2], val1 = lows[pos1], val2 = lows[pos2];
        if (val1 > val2) {
          const diff = (val1 - val2) / (pos1 - pos2);
          let hline = val2 + diff, valid = true;
          for (let x = pos2 + 1; x <= t; x++) { if (closes[x] < hline - Math.abs(hline) * tol) { valid = false; break; } hline += diff; }
          if (valid) { found = { kind: "support", i1: pos2, i2: pos1 }; break; }
        }
      }
      if (found && countlo < maxLines) { countlo++; out.push(found); }
    }
    if (counthi <= maxLines) {
      let found: NLine | null = null;
      for (let p2 = PP - 1; p2 >= p1 + 1; p2--) {
        if (p1 >= tv.length || p2 >= tv.length) continue;
        const pos1 = tv[p1], pos2 = tv[p2], val1 = highs[pos1], val2 = highs[pos2];
        if (val1 < val2) {
          const diff = (val2 - val1) / (pos1 - pos2);
          let hline = val2 - diff, valid = true;
          for (let x = pos2 + 1; x <= t; x++) { if (closes[x] > hline + Math.abs(hline) * tol) { valid = false; break; } hline -= diff; }
          if (valid) { found = { kind: "resistance", i1: pos2, i2: pos1 }; break; }
        }
      }
      if (found && counthi < maxLines) { counthi++; out.push(found); }
    }
  }
  return out;
}
const keyOf = (l: NLine) => `${l.kind}:${l.i1}:${l.i2}`;

// ── 1. parity on random walks ─────────────────────────────────────────────
for (const [seed, cfg] of [[1, { pivotPeriod: 10, pivotCount: 3, maxLines: 3, tolPct: 0 }], [2, { pivotPeriod: 5, pivotCount: 4, maxLines: 3, tolPct: 0 }], [3, { pivotPeriod: 8, pivotCount: 6, maxLines: 3, tolPct: 0.005 }]] as [number, TvTrendlineConfig][]) {
  const n = 500;
  const bars = randomWalk(n, seed);
  let mismatches = 0, drawnBars = 0, breakMismatch = 0, expectedBreaks = 0;
  const full = computeTvTrendlines(bars, cfg);
  const engineBreaks = new Set(full.breaks.map((b) => `${b.idx}|${b.line.kind}:${b.line.i1}:${b.line.i2}`));
  let prevNaive: NLine[] = [];
  for (let t = 0; t < n; t++) {
    const prefix = { closes: bars.closes.slice(0, t + 1), highs: bars.highs.slice(0, t + 1), lows: bars.lows.slice(0, t + 1) };
    const eng = computeTvTrendlines(prefix, cfg).lines.map((l) => keyOf({ kind: l.kind, i1: l.i1, i2: l.i2 })).sort();
    const nv = naiveDrawn(bars, t, cfg);
    const nvKeys = nv.map(keyOf).sort();
    if (eng.join(",") !== nvKeys.join(",")) { mismatches++; if (mismatches <= 3) console.log(`   t=${t} engine=[${eng}] naive=[${nvKeys}]`); }
    if (nvKeys.length) drawnBars++;
    // naive breaks: line drawn at t-1, crossed by close[t]
    for (const l of prevNaive) {
      const p1 = l.kind === "support" ? bars.lows[l.i1] : bars.highs[l.i1];
      const p2 = l.kind === "support" ? bars.lows[l.i2] : bars.highs[l.i2];
      const v = p1 + ((p2 - p1) / (l.i2 - l.i1)) * (t - l.i1);
      const band = Math.abs(v) * cfg.tolPct;
      const crossed = l.kind === "support" ? bars.closes[t] < v - band : bars.closes[t] > v + band;
      if (crossed) { expectedBreaks++; if (!engineBreaks.has(`${t}|${keyOf(l)}`)) breakMismatch++; }
    }
    prevNaive = nv;
  }
  check(mismatches === 0, `parity seed ${seed} prd ${cfg.pivotPeriod} PP ${cfg.pivotCount} tol ${cfg.tolPct}: drawn set identical on all ${n} bars`, `${mismatches} mismatching bars; ${drawnBars} bars with lines`);
  check(breakMismatch === 0 && full.breaks.length === expectedBreaks, `parity seed ${seed}: break stream == naive`, `engine ${full.breaks.length} vs naive ${expectedBreaks}, missing ${breakMismatch}`);
}

// ── 2. synthetic cases ────────────────────────────────────────────────────
const prd = 5;
function synth(lowsAt: Record<number, number>, base: (i: number) => number, n: number, closeOverride: Record<number, number> = {}) {
  // closes follow base(i); highs = close + 1; lows = close - 1, except designated pivot lows (deeper) / highs.
  const closes: number[] = [], highs: number[] = [], lows: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = closeOverride[i] ?? base(i);
    closes.push(c); highs.push(c + 1); lows.push(lowsAt[i] != null ? lowsAt[i] : c - 1);
  }
  return { closes, highs, lows };
}
{
  // Rising support: pivot lows at 20 (90) and 40 (95) → line rises 0.25/bar; closes ~ 100 + 0.25 i stay above. Break at 70 (close 95 < line 102.5).
  const n = 90;
  const bars = synth({ 20: 90, 40: 95 }, (i) => 100 + 0.25 * i, n, { 70: 95 });
  const r = computeTvTrendlines(bars, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0 });
  const line = r.breaks.find((b) => b.line.kind === "support" && b.line.i1 === 20 && b.line.i2 === 40);
  check(!!line && line.idx === 70 && line.direction === "down", "rising support line 20→40 breaks DOWN at bar 70", JSON.stringify(r.breaks.map((b) => [b.idx, b.direction, b.line.i1, b.line.i2])));
  check(!!line && line.line.drawnAt === 40 + prd, "line first drawn on the newer pivot's confirmation bar (i2 + prd)", `drawnAt ${line?.line.drawnAt}`);
  check(r.lines.every((l) => !(l.i1 === 20 && l.i2 === 40)), "broken line is no longer drawn on the last bar");
  check(r.pivotLows.includes(20) && r.pivotLows.includes(40), "pivot lows confirmed at 20 and 40", r.pivotLows.join(","));
  // between-anchor violation: a close at bar 30 below the line (line(30) = 92.5) → the 20→40 pair is never valid.
  const bad = synth({ 20: 90, 40: 95 }, (i) => 100 + 0.25 * i, n, { 30: 91 });
  const rb = computeTvTrendlines(bad, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0 });
  const everDrawn = rb.lines.some((l) => l.i1 === 20 && l.i2 === 40) || rb.breaks.some((b) => b.line.i1 === 20 && b.line.i2 === 40);
  check(!everDrawn, "a close under the line BETWEEN the anchors rejects the pair (Pine walks from the older pivot)");
  // tolerance: a 0.2 % poke under the line does not break with tol 0.5 %, does with tol 0.
  const line70 = 90 + ((95 - 90) / 20) * (70 - 20); // 102.5
  const poke = synth({ 20: 90, 40: 95 }, (i) => 100 + 0.25 * i, n, { 70: line70 * 0.998 });
  const r0 = computeTvTrendlines(poke, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0 });
  const r5 = computeTvTrendlines(poke, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0.005 });
  check(r0.breaks.some((b) => b.idx === 70) && !r5.breaks.some((b) => b.idx === 70), "tolerance band: 0.2 % poke breaks at tol 0, not at tol 0.5 %");
}
{
  // Falling resistance: pivot highs at 20 (120) and 40 (115); closes ~ 100 − 0.25 i; break UP at 70.
  const n = 90;
  const closes: number[] = [], highs: number[] = [], lows: number[] = [];
  for (let i = 0; i < n; i++) { const c = i === 70 ? 125 : 100 - 0.25 * i; closes.push(c); lows.push(c - 1); highs.push(i === 20 ? 120 : i === 40 ? 115 : c + 1); }
  const r = computeTvTrendlines({ closes, highs, lows }, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0 });
  const b = r.breaks.find((x) => x.line.kind === "resistance" && x.line.i1 === 20 && x.line.i2 === 40);
  check(!!b && b.idx === 70 && b.direction === "up", "falling resistance line 20→40 breaks UP at bar 70", JSON.stringify(r.breaks.map((x) => [x.idx, x.direction, x.line.i1, x.line.i2])));
  // slope rule: with rising highs (20: 110, 40: 115) no resistance line may exist.
  const h2 = highs.slice(); h2[20] = 110; h2[40] = 115;
  const r2 = computeTvTrendlines({ closes, highs: h2, lows }, { pivotPeriod: prd, pivotCount: 3, maxLines: 3, tolPct: 0 });
  check(!r2.lines.some((l) => l.kind === "resistance") && !r2.breaks.some((x) => x.line.kind === "resistance"), "resistance lines only FALL (rising pivot highs draw nothing)");
}
{
  // PPnum aging: pivotCount 2 — pivot lows at 20, 40, 60. After 60 confirms, the 20→40 line is gone WITHOUT a break.
  const n = 100;
  const bars = synth({ 20: 90, 40: 92, 60: 94 }, (i) => 100 + 0.1 * i, n);
  const r = computeTvTrendlines(bars, { pivotPeriod: prd, pivotCount: 2, maxLines: 3, tolPct: 0 });
  const before = computeTvTrendlines({ closes: bars.closes.slice(0, 64), highs: bars.highs.slice(0, 64), lows: bars.lows.slice(0, 64) }, { pivotPeriod: prd, pivotCount: 2, maxLines: 3, tolPct: 0 });
  check(before.lines.some((l) => l.i1 === 20 && l.i2 === 40), "PP=2: line 20→40 drawn before pivot 60 confirms");
  check(!r.lines.some((l) => l.i1 === 20 && l.i2 === 40) && r.lines.some((l) => l.i1 === 40 && l.i2 === 60) && r.breaks.length === 0, "PP=2: after pivot 60 confirms, 20→40 aged out (no break), 40→60 drawn", JSON.stringify(r.lines.map((l) => [l.i1, l.i2])));
}

// ── 3. adapter + keyTechnicals wiring ─────────────────────────────────────
{
  const n = 90;
  const bars = synth({ 20: 90, 40: 95 }, (i) => 100 + 0.25 * i, n, { 70: 95 });
  const ds = dates(n);
  check(!("method" in TrendlinesPanel) && TrendlinesPanel.tvPivotPeriod === 20, "TradingView is the only trendline engine (no method switch; pivot period 20)");
  const all = detectTrendlines({ dates: ds, ...bars }, { ...TrendlinesPanel, tvPivotPeriod: prd });
  const tl = all.find((l) => l.i1 === 20 && l.i2 === 40);
  check(!!tl && tl.broken && tl.brokenAtIndex === 70 && tl.breakDir === "down" && tl.engine === "tv-pivots", "detectTrendlines(tv-pivots) returns the broken line with breakDir/brokenAtIndex", JSON.stringify(all.map((l) => [l.kind, l.i1, l.i2, l.broken, l.brokenAtIndex])));
  check(!!tl && lineBreak(tl, bars.closes, 20)?.idx === 70 && lineBreak(tl, bars.closes, 19) === null, "lineBreak honours the engine break and the lookback window (break 19 bars ago: in 20, out of 19)");
  const kt = computeKeyTechnicals({ dates: ds, ...bars }, { kinds: ["trendline"], lookbackBars: 20, trendlineConfig: { tvPivotPeriod: prd } });
  check(kt.events.some((e) => e.kind === "trendline" && e.direction === "down" && e.idx === 70), "computeKeyTechnicals emits the trendline break event", JSON.stringify(kt.events.map((e) => [e.kind, e.direction, e.idx])));
  const wf = walkForwardBreaks({ dates: ds, ...bars }, "trendline", { trendlineConfig: { tvPivotPeriod: prd } });
  check(wf.length === 1 && wf[0].idx === 70 && wf[0].direction === "down", "walkForwardBreaks(trendline) == the engine's break stream", JSON.stringify(wf));
  // per-side budget
  const fake = (kind: "support" | "resistance", score: number) => ({ kind, broken: false, brokenAtIndex: null, compositeScore: score } as any);
  const sel = selectKeyDiagonals([fake("support", 0.9), fake("support", 0.8), fake("support", 0.7), fake("support", 0.6), fake("resistance", 0.5)], 100, { max: 3 });
  check(sel.filter((l) => l.kind === "support").length === 3 && sel.filter((l) => l.kind === "resistance").length === 1, "selectKeyDiagonals caps PER SIDE (3 S + 1 R from 4 S + 1 R)");
  const v = tvLineValueAt({ i1: 20, price1: 90, slope: 0.25 }, 40);
  check(Math.abs(v - 95) < 1e-9, "tvLineValueAt");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
