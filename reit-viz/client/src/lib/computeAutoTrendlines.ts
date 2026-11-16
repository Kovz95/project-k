// Auto pattern / channel detection used by PatternScreener.
//
// Patterns delegate to lib/detectChartPatterns (the full geometric detector);
// channels fit regression bands over rolling lookbacks. (The walk-forward
// trendline-cross detector that used to live here was replaced 2026-10-27 by
// lib/fractalTrendlines computeFractalCrosses — the Fractal Trendlines engine.)

import { detectChartPatterns, type DetectedPattern } from "@/lib/detectChartPatterns";

export interface TrendlineBar {
  time: string;
  value: number;
  high?: number;
  low?: number;
  close?: number;
}

export interface PatternResult {
  kind: string;
  startIdx: number;
  endIdx: number;
  points: { idx: number; value: number }[];
  r2?: number;
  touches?: number;
  [key: string]: any;
}

export interface ChannelResult {
  type: string;
  startIdx: number;
  endIdx: number;
  upper: number[];
  lower: number[];
  mid?: number[];
  r2?: number;
  containment?: number;
  [key: string]: any;
}

export interface PatternOptions {
  pivotLookback?: number;
  minR2?: number;
  /** Detector sensitivity 0–100 (same scale as Charts' Pattern panel; 60 = Charts default). Wins over minR2. */
  sensitivity?: number;
  minTouches?: number;
  minBars?: number;
  maxBars?: number;
  lookbackBars?: number;
  maxPatterns?: number;
  enabled?: Record<string, boolean>;
  [key: string]: any;
}

export interface ChannelOptions {
  types?: string[];
  stdevMult?: number;
  minR2?: number;
  minContainment?: number;
  minTouches?: number;
  maxChannels?: number;
  lookbackBars?: number | number[];
  minBars?: number;
  [key: string]: any;
}

export function getDefaultPatternOptions(): PatternOptions {
  return {
    pivotLookback: 5,
    minR2: 0.85,
    minTouches: 3,
    minBars: 20,
    maxBars: 500,
    lookbackBars: 200,
    maxPatterns: 12,
    enabled: {
      "ascending-triangle": true,
      "descending-triangle": true,
      "symmetric-triangle": true,
      "head-and-shoulders": true,
      "inverse-head-and-shoulders": true,
      "double-top": true,
      "double-bottom": true,
      "rising-wedge": true,
      "falling-wedge": true,
      "rectangle": true,
      "cup-and-handle": true,
      "inverse-cup-and-handle": true,
      "bull-flag": true,
      "bear-flag": true,
      "bull-pennant": true,
      "bear-pennant": true,
    },
  };
}

export function getDefaultChannelOptions(): ChannelOptions {
  return {
    types: ["regression"],
    stdevMult: 2,
    minR2: 0.8,
    minContainment: 0.75,
    minTouches: 3,
    maxChannels: 6,
    lookbackBars: [50, 100, 200],
  };
}

// Option keys use dash names; detectChartPatterns keys use underscores.
const PATTERN_KEY_MAP: Record<string, string> = {
  "ascending-triangle": "asc_triangle",
  "descending-triangle": "desc_triangle",
  "symmetric-triangle": "sym_triangle",
  "head-and-shoulders": "head_shoulders",
  "inverse-head-and-shoulders": "inv_head_shoulders",
  "double-top": "double_top",
  "double-bottom": "double_bottom",
  "rising-wedge": "rising_wedge",
  "falling-wedge": "falling_wedge",
  "rectangle": "rectangle",
  "cup-and-handle": "cup_handle",
  "inverse-cup-and-handle": "inv_cup_handle",
  "bull-flag": "bull_flag",
  "bear-flag": "bear_flag",
  "bull-pennant": "bull_pennant",
  "bear-pennant": "bear_pennant",
};

/**
 * Detects chart patterns in a bar series. Delegates to detectChartPatterns
 * and adapts the result to the screener row shape (type/label/direction/
 * confidence/startTime/endTime/endIndex/touches).
 */
export function detectPatterns(
  bars: TrendlineBar[],
  opts?: PatternOptions
): PatternResult[] {
  if (!Array.isArray(bars) || bars.length < 40) return [];
  const o = { ...getDefaultPatternOptions(), ...(opts ?? {}) };

  const patternBars = bars.map((b) => {
    const close = Number.isFinite(b.close) ? (b.close as number) : b.value;
    return { time: b.time, open: close, close, high: b.high ?? close, low: b.low ?? close };
  });

  // Accept both key spellings: the option defaults use dash names
  // ("ascending-triangle"); PatternScreener's checkboxes use the engine's
  // underscore ids ("asc_triangle"). Looking up only the dash key made every
  // underscore-keyed map read as "enabled" (checkboxes were inert).
  const perPattern: Record<string, boolean> = {};
  if (o.enabled) {
    for (const [dashKey, key] of Object.entries(PATTERN_KEY_MAP)) {
      const v = o.enabled[dashKey] ?? o.enabled[key];
      perPattern[key] = v !== false;
    }
    // Triple top/bottom have no dash alias; honor their underscore keys too.
    for (const key of ["triple_top", "triple_bottom"]) {
      if (key in o.enabled) perPattern[key] = o.enabled[key] !== false;
    }
  }
  // Explicit sensitivity (Charts' scale) wins; legacy minR2 callers map stricter → lower.
  const sensitivity =
    o.sensitivity != null && Number.isFinite(o.sensitivity)
      ? Math.round(Math.min(100, Math.max(0, o.sensitivity)))
      : o.minR2 != null ? Math.round(Math.min(100, Math.max(0, (1 - o.minR2) * 333))) : 60;

  const detected: DetectedPattern[] = detectChartPatterns(patternBars, {
    sensitivity,
    lookbackBars: o.lookbackBars ?? 0,
    maxPatterns: o.maxPatterns ?? 0,
    perPattern,
  });

  return detected
    .filter((p) => {
      const span = p.endIdx - p.startIdx;
      if (o.minBars && span < o.minBars) return false;
      if (o.maxBars && span > o.maxBars) return false;
      return true;
    })
    .map((p) => ({
      kind: p.key,
      type: p.key,
      label: p.label,
      direction: p.direction,
      confidence: p.confidence,
      // detectChartPatterns reports only a blended confidence, not a fit R²,
      // so leave r2 unset (the screener shows "—") rather than echo confidence.
      r2: undefined,
      touches: p.markers?.length ?? p.lines.length,
      startIdx: p.startIdx,
      endIdx: p.endIdx,
      endIndex: p.endIdx,
      startTime: bars[p.startIdx]?.time ?? "",
      endTime: bars[p.endIdx]?.time ?? "",
      points: (p.markers ?? []).map((m) => ({ idx: m.idx, value: m.price })),
      neckline: p.neckline,
      target: p.target,
      lines: p.lines,
    }));
}

/**
 * Detects regression price channels over each configured lookback window
 * (anchored at the last bar): OLS fit ± stdevMult·σ of residuals, kept when
 * fit quality and band containment clear the thresholds.
 */
export function detectChannels(
  bars: TrendlineBar[],
  opts?: ChannelOptions
): ChannelResult[] {
  if (!Array.isArray(bars) || bars.length < 20) return [];
  const o = { ...getDefaultChannelOptions(), ...(opts ?? {}) };
  const closes = bars.map((b) =>
    Number.isFinite(b.close) ? (b.close as number) : b.value
  );
  const n = closes.length;
  const lookbacks = (Array.isArray(o.lookbackBars) ? o.lookbackBars : [o.lookbackBars ?? 100])
    .filter((lb): lb is number => Number.isFinite(lb) && (lb as number) >= (o.minBars ?? 20));

  const out: ChannelResult[] = [];
  for (const lb of lookbacks) {
    if (lb > n) continue;
    const startIdx = n - lb;
    const endIdx = n - 1;
    const ys = closes.slice(startIdx);
    const m = ys.length;

    // OLS y = a + b·x
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let x = 0; x < m; x++) { sx += x; sy += ys[x]; sxy += x * ys[x]; sxx += x * x; }
    const denom = m * sxx - sx * sx;
    if (denom === 0) continue;
    const b = (m * sxy - sx * sy) / denom;
    const a = (sy - b * sx) / m;

    let ssRes = 0, ssTot = 0;
    const meanY = sy / m;
    const fit: number[] = new Array(m);
    for (let x = 0; x < m; x++) {
      fit[x] = a + b * x;
      ssRes += (ys[x] - fit[x]) ** 2;
      ssTot += (ys[x] - meanY) ** 2;
    }
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    const sd = Math.sqrt(ssRes / Math.max(1, m - 2));
    const mult = o.stdevMult ?? 2;

    const upper: number[] = new Array(m);
    const lower: number[] = new Array(m);
    let inside = 0;
    let touches = 0;
    for (let x = 0; x < m; x++) {
      upper[x] = fit[x] + mult * sd;
      lower[x] = fit[x] - mult * sd;
      const hi = bars[startIdx + x]?.high ?? ys[x];
      const lo = bars[startIdx + x]?.low ?? ys[x];
      if (ys[x] <= upper[x] && ys[x] >= lower[x]) inside++;
      // touch = high/low within 25% of a band's width from the band
      const touchBand = 0.25 * mult * sd;
      if (Math.abs(hi - upper[x]) <= touchBand || Math.abs(lo - lower[x]) <= touchBand) touches++;
    }
    const containment = m > 0 ? inside / m : 0;

    if (r2 < (o.minR2 ?? 0)) continue;
    if (containment < (o.minContainment ?? 0)) continue;
    if (touches < (o.minTouches ?? 0)) continue;

    out.push({
      type: "regression",
      label: `Regression channel (${lb}b)`,
      startIdx,
      endIdx,
      upper,
      lower,
      mid: fit,
      r2,
      containment,
      touches,
      slope: b,
      score: r2 * containment,
      stdev: sd,
    });
  }

  out.sort((x, y) => (y.score ?? 0) - (x.score ?? 0));
  return out.slice(0, o.maxChannels ?? out.length);
}
