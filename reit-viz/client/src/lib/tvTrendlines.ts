/**
 * Charts' Trendlines v2 (TradingView "Trend Lines v2", LonesomeTheBlue, Pine v4, MPL-2.0; docs/tv-trendlines-plan.md):
 * its settings and the shapes it draws. Since one-indicator-library step 8 part 2 the engine computes it
 * (stockalert/indicator/trendlines_v2.go, the record function trendlines_v2_lines, the walk the alerts'
 * trendlines_v2_* read), and the door gives it: computeTvTrendlines in lib/engine/charts.ts.
 *
 * The indicator, per bar:
 *  1. pivothigh(prd, prd) / pivotlow(prd, prd): a bar is a pivot when its high (low) is the extreme of the `prd` bars
 *     on each side; it is CONFIRMED `prd` bars after it prints.
 *  2. Keep only the last `pivotCount` pivot highs and pivot lows.
 *  3. For each newer anchor (newest first) and each older anchor (oldest first): a SUPPORT line needs
 *     low[newer] > low[older] (it rises), a RESISTANCE line needs high[newer] < high[older] (it falls); the line is
 *     valid only if NO close has crossed it since the older pivot (between the anchors too). The first valid older
 *     anchor wins (longest span), at most `maxLines` per side.
 *  4. Lines are recomputed every bar, so a line vanishes on the bar a close crosses it. The break event is "a line
 *     drawn on bar t−1 was crossed by close[t]". Only pivots confirmed by each bar count, so there is no lookahead.
 */

export interface TvTrendlineConfig {
  /** Pine `prd` (default 20, 10–50). */
  pivotPeriod: number;
  /** Pine `PPnum` — pivots to check per side (default 3, 2–6). */
  pivotCount: number;
  /** Pine `maxline` — lines per side (3). */
  maxLines: number;
  /** 0 = the script (any crossing close invalidates / breaks). >0 = a close must
   *  be this fraction beyond the line; validity and the break use the same band. */
  tolPct: number;
}

export const TV_TRENDLINE_DEFAULTS: TvTrendlineConfig = {
  pivotPeriod: 20,
  pivotCount: 3,
  maxLines: 3,
  tolPct: 0,
};

export interface TvLine {
  kind: "support" | "resistance";
  /** Older pivot bar. */
  i1: number;
  /** Newer pivot bar. */
  i2: number;
  price1: number;
  price2: number;
  /** Price units per bar. */
  slope: number;
  /** First bar the indicator drew this line (the newer pivot's confirmation bar or later). */
  drawnAt: number;
  /** Bar of the first crossing close, when the line broke. */
  brokenAt: number | null;
  /** Support breaks "down", resistance breaks "up". */
  breakDir: "up" | "down" | null;
}

export interface TvBreak {
  idx: number;
  direction: "up" | "down";
  line: TvLine;
}

export interface TvTrendlines {
  /** Lines the indicator draws on the last bar. */
  lines: TvLine[];
  /** Every break, oldest first. */
  breaks: TvBreak[];
  /** Every confirmed pivot (bar index), oldest first. */
  pivotHighs: number[];
  pivotLows: number[];
  config: TvTrendlineConfig;
}

export interface TvBars {
  closes: number[];
  highs?: number[];
  lows?: number[];
}

export function tvLineValueAt(l: Pick<TvLine, "i1" | "price1" | "slope">, idx: number): number {
  return l.price1 + l.slope * (idx - l.i1);
}

export function normalizeTvConfig(cfg?: Partial<TvTrendlineConfig> | null): TvTrendlineConfig {
  const c = { ...TV_TRENDLINE_DEFAULTS, ...(cfg ?? {}) };
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    pivotPeriod: Math.max(1, Math.round(num(c.pivotPeriod, 20))),
    pivotCount: Math.max(2, Math.min(6, Math.round(num(c.pivotCount, 3)))),
    maxLines: Math.max(1, Math.round(num(c.maxLines, 3))),
    tolPct: Math.max(0, num(c.tolPct, 0)),
  };
}
