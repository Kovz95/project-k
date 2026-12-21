// Charts' price and line types, and what Charts computes besides indicators: whole-series statistics (mean and σ,
// correlation, the autocorrelation sweep) and Heikin-Ashi's flips, read off the engine's candles. Every indicator is the
// alert engine's, through lib/engine/charts (docs/one-indicator-library-plan.md step 8; Heikin-Ashi's candles since
// part 2).

import { computeHeikinAshi, computeRSI } from "./engine/charts";

export interface DataPoint {
  time: string;
  value: number;
}

/** Static (full-series) mean + std bands */
export function computeMeanAndStdBands(data: DataPoint[], _lookback?: number) {
  const subset = _lookback ? data.slice(-_lookback) : data;
  if (subset.length === 0) return { mean: 0, std: 0 };
  
  const mean = subset.reduce((s, d) => s + d.value, 0) / subset.length;
  const variance = subset.reduce((s, d) => s + (d.value - mean) ** 2, 0) / subset.length;
  const std = Math.sqrt(variance);
  
  return { mean, std };
}

/**
 * Compute Heikin-Ashi candles from a single-value time series.
 *
 * Since we only have {time, value} (i.e. a "close" per date), we synthesize
 * OHLC by treating consecutive values as open → close, then apply the
 * standard Heikin-Ashi formula:
 *
 *   HA_Close = (synOpen + synHigh + synLow + synClose) / 4
 *   HA_Open  = (prev_HA_Open + prev_HA_Close) / 2
 *   HA_High  = max(synHigh, HA_Open, HA_Close)
 *   HA_Low   = min(synLow,  HA_Open, HA_Close)
 *
 * For the first candle:
 *   HA_Open  = (synOpen + synClose) / 2
 *   HA_Close = (synOpen + synHigh + synLow + synClose) / 4
 *
 * The color flips (green → red or red → green) signal trend changes.
 */
export interface HeikinAshiCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type HASmoothType = "none" | "SMA" | "EMA" | "WMA";

export interface HASmoothConfig {
  type: HASmoothType;
  period: number;
}

/**
 * Detect Heikin-Ashi color-change signals.
 * Returns an array of signal points where the HA candles flip color:
 *   - "bullish" = red → green (HA close > HA open after a red candle)
 *   - "bearish" = green → red (HA close < HA open after a green candle)
 *
 * Each signal includes the time and value from the original series so
 * markers can be placed directly on the primary line chart.
 */
export interface HASignal {
  time: string;
  value: number;           // original series value at this point
  direction: "bullish" | "bearish";
}

export function computeHASignals(data: DataPoint[], smoothing?: HASmoothConfig): HASignal[] {
  const haCandles = computeHeikinAshi(data, smoothing);
  if (haCandles.length < 2) return [];

  const signals: HASignal[] = [];
  // Build a quick lookup from time → original value
  const valueMap = new Map(data.map(d => [d.time, d.value]));

  for (let i = 1; i < haCandles.length; i++) {
    const prev = haCandles[i - 1];
    const curr = haCandles[i];
    const prevGreen = prev.close >= prev.open;
    const currGreen = curr.close >= curr.open;

    if (prevGreen !== currGreen) {
      const origValue = valueMap.get(curr.time);
      if (origValue !== undefined) {
        signals.push({
          time: curr.time,
          value: origValue,
          direction: currGreen ? "bullish" : "bearish",
        });
      }
    }
  }

  return signals;
}

// ─────────────────────────────────────────────────────────────────────────

export interface OhlcBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Shares traded, where the source has them (lib/candleIndicators: OBV and VWAP read it). */
  volume?: number;
}

/** Supertrend. Trend-following overlay line that flips side when price closes
 *  through it. `trend` is +1 (bullish, line below price) or -1 (bearish). */
export interface SupertrendPoint {
  time: string;
  value: number;
  trend: 1 | -1;
}

/** Parabolic SAR (Wilder). Dots below price in an uptrend, above in a
 *  downtrend; `trend` is +1 / -1.
 *  TA-Lib's SAR, as the alert engine computes it (stockalert/indicator/sar.go, go-talib's Sar), step for step:
 *  - the first trend is down when the second bar's low fell further than its high rose, else up;
 *  - a low that touches the SAR reverses an uptrend (a high that touches it, a downtrend), not only one through it;
 *  - on a reversal the new SAR is the old trend's extreme, moved outside this bar's and the bar before's range
 *    (a bar that made a new extreme before turning: TradingView does the same).
 *  Until 2026-12-17 Charts reversed only through the SAR and didn't move it outside the reversal bar, so its dots
 *  differed from the alerts' on those bars (one-indicator-library-plan.md §2.6). */
export interface PSARPoint {
  time: string;
  value: number;
  trend: 1 | -1;
}

export function computeCorrelation(seriesA: DataPoint[], seriesB: DataPoint[], window: number): DataPoint[] {
  // Align series by date
  const mapB = new Map(seriesB.map(d => [d.time, d.value]));
  const aligned: { time: string; a: number; b: number }[] = [];
  
  for (const d of seriesA) {
    const bVal = mapB.get(d.time);
    if (bVal !== undefined) {
      aligned.push({ time: d.time, a: d.value, b: bVal });
    }
  }
  
  const result: DataPoint[] = [];
  for (let i = window - 1; i < aligned.length; i++) {
    const slice = aligned.slice(i - window + 1, i + 1);
    const meanA = slice.reduce((s, d) => s + d.a, 0) / window;
    const meanB = slice.reduce((s, d) => s + d.b, 0) / window;
    
    let covAB = 0, varA = 0, varB = 0;
    for (const d of slice) {
      covAB += (d.a - meanA) * (d.b - meanB);
      varA += (d.a - meanA) ** 2;
      varB += (d.b - meanB) ** 2;
    }
    
    const denom = Math.sqrt(varA * varB);
    const corr = denom === 0 ? 0 : covAB / denom;
    result.push({ time: aligned[i].time, value: Math.round(corr * 10000) / 10000 });
  }

  return result;
}

export type AutocorrSource = "returns" | "rsi" | "rsiChange";

/** Rolling lag-k autocorrelation of a derived series, over a trailing window.
 *  Sources: log returns of close, RSI level, or 1-bar RSI change. Each output
 *  point is the Pearson correlation of (x[t], x[t-lag]) pairs within the
 *  trailing `window` values ending at that bar; range [-1, 1]. */
/** The derived series an autocorrelation source refers to: log returns of
 *  close, RSI level, or 1-bar RSI change. */
function autocorrSourceSeries(bars: OhlcBar[], source: AutocorrSource, rsiPeriod: number): DataPoint[] {
  if (source === "returns") {
    const out: DataPoint[] = [];
    for (let i = 1; i < bars.length; i++) {
      if (bars[i].close > 0 && bars[i - 1].close > 0) {
        out.push({ time: bars[i].time, value: Math.log(bars[i].close / bars[i - 1].close) });
      }
    }
    return out;
  }
  const rsi = computeRSI(bars.map((b) => ({ time: b.time, value: b.close })), rsiPeriod);
  return source === "rsi"
    ? rsi
    : rsi.slice(1).map((d, i) => ({ time: d.time, value: d.value - rsi[i].value }));
}

export interface AcfSweepEntry {
  lag: number;
  /** Full-sample lag-k Pearson autocorrelation of the source series. */
  value: number;
  pairs: number;
  /** White-noise 95% significance threshold 1.96/√pairs. */
  threshold: number;
  significant: boolean;
}

/** Full-sample ACF of an autocorrelation source at every lag 1..maxLag — the
 *  "which lag should the Autocorrelation indicator use" sweep. Unlike
 *  computeRollingAutocorr (one lag, trailing window per bar) this uses ALL
 *  history per lag, so it ranks lags by their overall strength. */
export function computeAcfSweep(
  bars: OhlcBar[],
  source: AutocorrSource = "returns",
  maxLag = 30,
  rsiPeriod = 14,
): AcfSweepEntry[] {
  const x = autocorrSourceSeries(bars, source, rsiPeriod).map((d) => d.value);
  const n = x.length;
  const out: AcfSweepEntry[] = [];
  if (n < 30) return out;
  for (let lag = 1; lag <= Math.min(maxLag, n - 10); lag++) {
    const pairs = n - lag;
    let sx = 0, sy = 0;
    for (let j = lag; j < n; j++) { sx += x[j - lag]; sy += x[j]; }
    const mx = sx / pairs, my = sy / pairs;
    let cov = 0, vx = 0, vy = 0;
    for (let j = lag; j < n; j++) {
      const dx = x[j - lag] - mx, dy = x[j] - my;
      cov += dx * dy; vx += dx * dx; vy += dy * dy;
    }
    const denom = Math.sqrt(vx * vy);
    const value = denom === 0 ? 0 : cov / denom;
    const threshold = 1.96 / Math.sqrt(pairs);
    out.push({ lag, value, pairs, threshold, significant: Math.abs(value) > threshold });
  }
  return out;
}
