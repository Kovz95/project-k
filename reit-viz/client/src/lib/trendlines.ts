// Diagonal-trendline DETECTION — TradingView "Trend Lines v2" (lib/tvTrendlines.ts,
// docs/tv-trendlines-plan.md) in the app's TrendlineResult shape.
//
// 2026-10-27: this is the ONLY diagonal engine for screens, alerts, walls and
// the Charts "Trendlines v2" overlay. The reconstructed pivot-pairs / fractals
// / RANSAC methods were removed; the other kept engine is the Charts "Fractal
// Trendlines" indicator (lib/fractalTrendlines.ts — the two most recent fractal
// pivots per side), which also feeds the Auto-Trendline backtest and seeds.
//
// Consumers: LevelsAndTrendlines (`d as detectTrendlines`, `D as TrendlinesPanel`),
// ChartPane, Pairs, bandIndicators, keyTechnicals, levelsScreenEngine, wallScan.
// Pure code (no React) so the sweep workers can load it.

import { tvLineValueAt, type TvLine, type TvTrendlineConfig } from "@/lib/tvTrendlines";
import { computeTvTrendlines } from "@/lib/engine/charts";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Touch {
  date: string;
  index: number;
  priceAtTouch: number;
  projectedValue: number;
  deviationPct: number;
}

export interface TrendlineResult {
  kind: "resistance" | "support";
  i1: number;
  i2: number;
  date1: string;
  date2: string;
  price1: number;
  price2: number;
  slope: number;
  slopePctPerYear: number;
  touches: Touch[];
  touchCount: number;
  firstTouchIndex: number;
  lastTouchIndex: number;
  spanBars: number;
  broken: boolean;
  brokenAtIndex: number | null;
  brokenAtDate: string | null;
  rSquared: number;
  daysSinceLastTouch: number | null;
  currentProjection: number;
  compositeScore: number;
  /** The engine's own break event (the bar a close crossed the drawn line):
   *  support breaks "down", resistance breaks "up". Consumers use
   *  keyTechnicals.lineBreak() rather than re-deriving a cross. */
  breakDir: "up" | "down" | null;
  engine: "tv-pivots";
}

export interface TrendlineConfig {
  /** Pine `prd` (20): a pivot is the extreme of this many bars on each side, confirmed that many bars later. */
  tvPivotPeriod: number;
  /** Pine `PPnum` (3): lines run between the last N pivots per side. */
  tvPivotCount: number;
  /** Pine `maxline` (3): max lines per side. */
  tvMaxLines: number;
  /** Tolerance as a fraction (0 = faithful: any close across the line breaks it). */
  tvTolPct: number;
  /** Lines broken within this many bars of the last bar are still returned
   *  (as `broken`, for break markers / screens); older breaks are dropped. */
  tvKeepBrokenBars: number;
  topN: number;
  filterBrokenLines: boolean;
}

interface OhlcData {
  dates: string[];
  closes: number[];
  highs: number[];
  lows: number[];
}

// ── Default trendline detection config ──────────────────────────────────────────

export const TrendlinesPanel: TrendlineConfig = {
  tvPivotPeriod: 20,
  tvPivotCount: 3,
  tvMaxLines: 3,
  tvTolPct: 0,
  tvKeepBrokenBars: 250,
  topN: 10,
  filterBrokenLines: false,
};

const DEFAULT_CONFIG = TrendlinesPanel;

// Alias: LevelsAndTrendlines imports `D as TrendlinesPanel`
export { TrendlinesPanel as D };

// ── helpers ──────────────────────────────────────────────────────────────────────

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA + "T00:00:00Z").getTime();
  const b = new Date(dateB + "T00:00:00Z").getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The TradingView config carried by a TrendlineConfig (defaults when absent). */
export function tvConfigOf(cfg: Partial<TrendlineConfig> | undefined | null): Partial<TvTrendlineConfig> {
  return {
    pivotPeriod: cfg?.tvPivotPeriod ?? TrendlinesPanel.tvPivotPeriod,
    pivotCount: cfg?.tvPivotCount ?? TrendlinesPanel.tvPivotCount,
    maxLines: cfg?.tvMaxLines ?? TrendlinesPanel.tvMaxLines,
    tolPct: cfg?.tvTolPct ?? TrendlinesPanel.tvTolPct,
  };
}

// ── detectTrendlines ─────────────────────────────────────────────────────────────

/**
 * TradingView lines in the app's TrendlineResult shape: the lines drawn on the
 * last bar (unbroken) plus lines broken within `tvKeepBrokenBars` (unless
 * `filterBrokenLines`). Score = span (longer = stronger), ×0.7 and decaying
 * with age once broken, so "top by score" consumers keep working; touches =
 * the two anchors. Sorted by score, best first.
 */
export function detectTrendlines(ohlc: OhlcData, cfg: Partial<TrendlineConfig> = DEFAULT_CONFIG): TrendlineResult[] {
  const { dates, closes, highs, lows } = ohlc;
  const n = closes.length;
  if (n < 40) return [];
  const last = n - 1;
  const res = computeTvTrendlines({ closes, highs, lows }, tvConfigOf(cfg));
  const keep = Math.max(0, Math.floor(cfg.tvKeepBrokenBars ?? TrendlinesPanel.tvKeepBrokenBars));
  const today = todayStr();
  const toResult = (l: TvLine): TrendlineResult => {
    const spanBars = l.i2 - l.i1;
    const broken = l.brokenAt != null;
    const age = broken ? last - (l.brokenAt as number) : 0;
    const base = Math.min(1, spanBars / 252);
    const score = broken ? base * 0.7 * Math.max(0.1, 1 - age / Math.max(1, keep)) : base;
    const touches: Touch[] = [
      { date: dates[l.i1], index: l.i1, priceAtTouch: l.price1, projectedValue: l.price1, deviationPct: 0 },
      { date: dates[l.i2], index: l.i2, priceAtTouch: l.price2, projectedValue: l.price2, deviationPct: 0 },
    ];
    return {
      kind: l.kind,
      i1: l.i1, i2: l.i2,
      date1: dates[l.i1], date2: dates[l.i2],
      price1: l.price1, price2: l.price2,
      slope: l.slope,
      slopePctPerYear: l.price1 > 0 ? (l.slope * 252) / l.price1 : 0,
      touches, touchCount: 2,
      firstTouchIndex: l.i1, lastTouchIndex: l.i2,
      spanBars,
      broken, brokenAtIndex: l.brokenAt, brokenAtDate: l.brokenAt != null ? dates[l.brokenAt] : null,
      rSquared: 1,
      daysSinceLastTouch: daysBetween(dates[l.i2], today),
      currentProjection: tvLineValueAt(l, last),
      compositeScore: Math.max(0, Math.min(1, score)),
      breakDir: l.breakDir ?? null,
      engine: "tv-pivots",
    };
  };
  const out = res.lines.map(toResult);
  if (!cfg.filterBrokenLines) for (const b of res.breaks) if (b.idx >= last - keep + 1) out.push(toResult(b.line));
  out.sort((a, b) => b.compositeScore - a.compositeScore);
  return out;
}

// Alias: LevelsAndTrendlines imports `d as detectTrendlines`
export { detectTrendlines as d };

// ── As-of replay ─────────────────────────────────────────────────────────────────

export interface TrendlineAsOfResult extends TrendlineResult {
  /** For a line that was live on the anchor day: the first LATER bar whose close
   *  crossed the projected line (support below, resistance above; `tvTolPct`
   *  applied), or null while it has held. Null for lines already broken by then. */
  postBreakIdx: number | null;
}

/**
 * The lines as the indicator drew them on `anchorDate` (the last bar on or
 * before it), then walked forward over the bars after it. Everything is in
 * FULL-series indices; `broken` / `brokenAtIndex` are the anchor-day state and
 * `currentProjection` is the line's value on the chart's last bar, so a
 * consumer draws `date1 → last bar` and reads `postBreakIdx` for what happened
 * after the as-of date. Null when the date is before the first 40 bars.
 */
export function detectTrendlinesAsOf(
  ohlc: OhlcData,
  cfg: Partial<TrendlineConfig> = DEFAULT_CONFIG,
  anchorDate: string,
): { anchorIdx: number; lines: TrendlineAsOfResult[] } | null {
  const { dates, closes, highs, lows } = ohlc;
  let anchorIdx = -1;
  for (let i = dates.length - 1; i >= 0; i--) if (dates[i] <= anchorDate) { anchorIdx = i; break; }
  if (anchorIdx < 39) return null;
  const end = anchorIdx + 1;
  const asOf = detectTrendlines({ dates: dates.slice(0, end), closes: closes.slice(0, end), highs: highs.slice(0, end), lows: lows.slice(0, end) }, cfg);
  const last = closes.length - 1;
  const tol = cfg.tvTolPct ?? TrendlinesPanel.tvTolPct;
  const lines = asOf.map((tl): TrendlineAsOfResult => {
    let postBreakIdx: number | null = null;
    if (!tl.broken) {
      for (let i = anchorIdx + 1; i <= last; i++) {
        const v = tl.price1 + tl.slope * (i - tl.i1);
        const c = closes[i];
        if (!Number.isFinite(c)) continue;
        if (tl.kind === "support" ? c < v * (1 - tol) : c > v * (1 + tol)) { postBreakIdx = i; break; }
      }
    }
    return { ...tl, currentProjection: tl.price1 + tl.slope * (last - tl.i1), postBreakIdx };
  });
  return { anchorIdx, lines };
}
