// Charts' Similar Setups panel's matching (components/ChartsSimilarSetupsPanel.tsx), moved from the panel as it stood,
// so the panel and the connector's run (server/alerts/pageRuns.ts, `chart_similar_setups`) read one code: today's
// z-scored features against every past bar of the name, the nearest N, and their forward 1M / 3M / 6M / 1Y. Its signals
// and choices are the pure lib/chartSimilarDefaults.
import { computeRealizedVol, onSeries, smaSeries, wilderRSI } from "@/lib/engine/charts";
import { barKey, isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";
import { SIGNAL_KEYS, type SignalKey, type SimBars } from "@/lib/chartSimilarDefaults";

export const SIM_PARAMS: Record<SimBars, { sma50: number; sma200: number; ret20: number; ret63: number; vol30: number; perYear: number; fwd: [number, number, number, number]; min: number; perDay: number; unit: string }> = {
  daily: { sma50: 50, sma200: 200, ret20: 20, ret63: 63, vol30: 30, perYear: 252, fwd: [21, 63, 126, 252], min: 252, perDay: 1, unit: "days" },
  weekly: { sma50: 10, sma200: 40, ret20: 4, ret63: 13, vol30: 6, perYear: 52, fwd: [4, 13, 26, 52], min: 104, perDay: 1 / 5, unit: "weeks" },
  monthly: { sma50: 3, sma200: 10, ret20: 1, ret63: 3, vol30: 3, perYear: 12, fwd: [1, 3, 6, 12], min: 48, perDay: 1 / 21, unit: "months" },
};

/** Each COMPLETED week's / month's last bar. */
export function periodBars<T extends { time: string }>(bars: T[], mode: "weekly" | "monthly", cal?: HolidayFn): T[] {
  const out: T[] = [];
  let key = Number.NaN;
  for (const b of bars) {
    const k = barKey(String(b.time).slice(0, 10), mode);
    if (out.length && k === key) out[out.length - 1] = b;
    else { out.push(b); key = k; }
  }
  if (out.length && !isPeriodComplete(String(out[out.length - 1].time).slice(0, 10), mode, cal)) out.pop();
  return out;
}

// ── Indicator math helpers (bundle rq / nq / wqe / Sqe / kqe / O2) ───────────

/** Simple moving average over window `period` (bundle rq): the engine's, NaN where it has none. */
function simpleMovingAverage(values: number[], period: number): number[] {
  return smaSeries(values, period).map((v) => v ?? NaN);
}

/** Trailing `period`-bar percentage return (bundle nq). */
function trailingReturn(values: number[], period: number): number[] {
  const out = new Array(values.length).fill(NaN);
  for (let i = period; i < values.length; i++) {
    const prev = values[i - period];
    if (prev > 0 && values[i] > 0) out[i] = values[i] / prev - 1;
  }
  return out;
}

/** Annualized realized volatility from log returns over `window` (bundle wqe). */
/** Annualized σ of the log returns (population): Charts' Realized Vol (the engine's hist_vol, sample σ in percent)
 *  rescaled by √((n−1)/n) ÷ 100, which is this panel's number exactly; NaN where there is none. */
function realizedVolatility(values: number[], window: number, perYear = 252): number[] {
  const k = Math.sqrt((window - 1) / window) / 100;
  return onSeries(values, (bars) => computeRealizedVol(bars, window, perYear)).map((v) => (v == null ? NaN : v * k));
}

/** Wilder RSI over `period` (bundle Sqe). */
/** Wilder RSI (lib/rsi), NaN where undefined (this panel's convention). */
function computeRsi(values: number[], period = 14): number[] {
  return wilderRSI(values, period).map((v) => (v == null ? NaN : v));
}

interface ZResult {
  z: number[];
  mean: number;
  sd: number;
}

/** Z-score a series against its own finite mean/sd (bundle kqe). */
function zScore(values: number[]): ZResult {
  const finite = values.filter(Number.isFinite);
  if (finite.length < 30) {
    return { z: values.map(() => NaN), mean: NaN, sd: NaN };
  }
  const mean = finite.reduce((acc, v) => acc + v, 0) / finite.length;
  const sd = Math.sqrt(
    finite.reduce((acc, v) => acc + (v - mean) ** 2, 0) / finite.length
  );
  if (sd > 0) {
    return {
      z: values.map((v) => (Number.isFinite(v) ? (v - mean) / sd : NaN)),
      mean,
      sd,
    };
  }
  return { z: values.map(() => NaN), mean, sd };
}

export interface ForwardStats {
  median: number;
  mean: number;
  p25: number;
  p75: number;
  hitRateLong: number;
  hitRateShort: number;
  baseLong: number;
  baseShort: number;
  n: number;
  baseN: number;
}

/**
 * Forward-return distribution stats over the matched set, with base rates
 * computed over the full candidate set (bundle O2). `matched` = forward returns
 * of the top-N nearest setups; `universe` = forward returns of all candidates.
 */
function forwardStats(matched: number[], universe: number[]): ForwardStats | null {
  const finite = matched.filter(Number.isFinite);
  if (finite.length === 0) return null;
  const sorted = [...finite].sort((a, b) => a - b);
  const percentile = (q: number) => {
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.floor(q * (sorted.length - 1)))
    );
    return sorted[idx];
  };
  const mean = finite.reduce((acc, v) => acc + v, 0) / finite.length;
  const longCount = finite.filter((v) => v > 0).length;
  const shortCount = finite.filter((v) => v < 0).length;
  const universeFinite = universe.filter(Number.isFinite);
  const baseLong =
    universeFinite.length > 0
      ? (universeFinite.filter((v) => v > 0).length / universeFinite.length) * 100
      : NaN;
  const baseShort =
    universeFinite.length > 0
      ? (universeFinite.filter((v) => v < 0).length / universeFinite.length) * 100
      : NaN;
  return {
    median: percentile(0.5),
    mean,
    p25: percentile(0.25),
    p75: percentile(0.75),
    hitRateLong: (longCount / finite.length) * 100,
    hitRateShort: (shortCount / finite.length) * 100,
    baseLong,
    baseShort,
    n: finite.length,
    baseN: universeFinite.length,
  };
}

export interface MatchedSetup {
  date: string;
  distance: number;
  zVec: number[];
  fwd1M: number;
  fwd3M: number;
  fwd6M: number;
  fwd1Y: number;
}

export interface SimilarSetupsResult {
  enabledList: SignalKey[];
  todayZ: number[];
  matches: MatchedSetup[];
  total: number;
  h1M: ForwardStats | null;
  h3M: ForwardStats | null;
  h6M: ForwardStats | null;
  h1Y: ForwardStats | null;
}

/** The panel's matching (pure): today's z-scored features vs every past bar, nearest `topN`, and
 *  their forward 1M / 3M / 6M / 1Y on the chosen bar size. */
export function computeSimilarSetups(o: { ticker: string; ohlc: Array<{ time: string; close: number }>; topN: number; excludeLast: number; enabledSignals: Set<SignalKey>; simBars: SimBars }): SimilarSetupsResult | null {
  const { ticker, ohlc, topN, excludeLast, enabledSignals, simBars } = o;
    const SP = SIM_PARAMS[simBars];
    const series = simBars === "daily" ? ohlc : periodBars(ohlc, simBars, holidayCalendarFor(o.ticker));
    if (!ticker || series.length < SP.min) return null;
    const closes = series.map((bar) => bar.close);
    const sma50 = simpleMovingAverage(closes, SP.sma50);
    const sma200 = simpleMovingAverage(closes, SP.sma200);
    const smaDist50 = closes.map((c, i) =>
      Number.isFinite(sma50[i]) && sma50[i] > 0 ? c / sma50[i] - 1 : NaN
    );
    const smaDist200 = closes.map((c, i) =>
      Number.isFinite(sma200[i]) && sma200[i] > 0 ? c / sma200[i] - 1 : NaN
    );
    const ret20 = trailingReturn(closes, SP.ret20);
    const ret63 = trailingReturn(closes, SP.ret63);
    const vol30 = realizedVolatility(closes, SP.vol30, SP.perYear);
    const rsi14 = computeRsi(closes, 14);

    const rawFeatures: Record<SignalKey, number[]> = {
      smaDist50,
      smaDist200,
      ret20,
      ret63,
      vol30,
      rsi14,
    };

    const zFeatures: Record<string, number[]> = {};
    for (const key of SIGNAL_KEYS) {
      const { z } = zScore(rawFeatures[key]);
      zFeatures[key] = z;
    }

    const lastIdx = closes.length - 1;
    const enabledList = SIGNAL_KEYS.filter((key) => enabledSignals.has(key));
    if (enabledList.length === 0) return null;

    const todayZ = enabledList.map((key) => zFeatures[key][lastIdx]);
    if (todayZ.some((v) => !Number.isFinite(v))) return null;

    const lastCandidate = Math.max(0, lastIdx - Math.round(excludeLast * SP.perDay));
    const candidates: MatchedSetup[] = [];
    for (let i = 0; i <= lastCandidate; i++) {
      const vec = enabledList.map((key) => zFeatures[key][i]);
      if (vec.some((v) => !Number.isFinite(v))) continue;
      let sumSq = 0;
      for (let k = 0; k < vec.length; k++) {
        const diff = vec[k] - todayZ[k];
        sumSq += diff * diff;
      }
      const distance = Math.sqrt(sumSq);
      const base = closes[i];
      if (!(base > 0)) continue;
      const forwardReturn = (offset: number) => {
        const idx = i + offset;
        return idx >= closes.length || !(closes[idx] > 0)
          ? NaN
          : (closes[idx] / base - 1) * 100;
      };
      candidates.push({
        date: series[i].time,
        distance,
        zVec: vec,
        fwd1M: forwardReturn(SP.fwd[0]),
        fwd3M: forwardReturn(SP.fwd[1]),
        fwd6M: forwardReturn(SP.fwd[2]),
        fwd1Y: forwardReturn(SP.fwd[3]),
      });
    }
    if (candidates.length === 0) return null;

    candidates.sort((a, b) => a.distance - b.distance);
    const matches = candidates.slice(0, topN);
    const universe1M = candidates.map((c) => c.fwd1M);
    const universe3M = candidates.map((c) => c.fwd3M);
    const universe6M = candidates.map((c) => c.fwd6M);
    const universe1Y = candidates.map((c) => c.fwd1Y);

    return {
      enabledList,
      todayZ,
      matches,
      total: candidates.length,
      h1M: forwardStats(matches.map((c) => c.fwd1M), universe1M),
      h3M: forwardStats(matches.map((c) => c.fwd3M), universe3M),
      h6M: forwardStats(matches.map((c) => c.fwd6M), universe6M),
      h1Y: forwardStats(matches.map((c) => c.fwd1Y), universe1Y),
    };
}

/** A matched date's value in a column of the panel's table ("" keeps the nearest first). */
export function similarMatchValue(result: SimilarSetupsResult | null, match: MatchedSetup, key: string) {
    switch (key) {
      case "date": return match.date;
      case "distance": return match.distance;
      case "fwd1M": return match.fwd1M;
      case "fwd3M": return match.fwd3M;
      case "fwd6M": return match.fwd6M;
      case "fwd1Y": return match.fwd1Y;
      default:
        if (key.startsWith("z:") && result) {
          const idx = result.enabledList.indexOf(key.slice(2) as SignalKey);
          return idx >= 0 ? match.zVec[idx] : null;
        }
        return null;
    }
}
