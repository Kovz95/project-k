// M5 of docs/metric-expansion-plan.md (§1.7 / §3.10): Dual MA + Momentum optimizers with the
// signal on a metric and every outcome on PRICE.
//   • Dual MA: a signal planted on a synthetic metric with a separate synthetic price gives
//     trades whose entry / exit prices, returns, hit rate and buy-and-hold come from PRICE,
//     while the entries themselves are the metric's (same indices as a metric-only run);
//     daily and weekly / monthly / weekly-on-daily (signal + price resampled on one index map)
//   • Momentum: the sweep's forward profiles read PRICE (flat price → every return 0; a
//     constant-growth price → every return = growth^h − 1), signal counts are the metric's
//     (daily, weekly, weekly-on-daily); signalOntoAxis maps the split onto the global axis
//   • the hidden-path bug: the old workbook path traded the metric's own values; the new
//     path trades price (numbers differ, new == price-based)
//   • price-only runs bit-identical to VERBATIM copies of the pre-M5 kernels (namespaces
//     OLD_DMA / OLD_MOM below are the HEAD files, unchanged)
// Run: npx tsx scripts/test-metric-m5a-dualma-momentum.ts
import { computeMA } from "../client/src/lib/movingAverages";
import type { MAType } from "../client/src/lib/movingAverages";
import { yieldMain } from "../client/src/lib/yieldMain";
import { computeForwardProfile, summarizeSignals, computeCompositeScore } from "../client/src/lib/forwardReturns";
import type { ForwardReturnProfile, SignalSummary, CompositeScore } from "../client/src/lib/forwardReturns";
import { expandWeeklyToDaily, weeklyDownsample, weeklyDownsamplePrices } from "../client/src/lib/weeklyDownsample";
import { getDailyIndexFromWeekly } from "../client/src/lib/getDailyIndexFromWeekly";
import { runBacktest, runDualMaSweep, runGridSearch, GRID_CONFIGS, type DualMAParams } from "../client/src/lib/dualMaSweep";
import { resampleDualMaSeries, dualMaScreenRow } from "../client/src/lib/dualMaEngine";
import { runMomentumSweep, type MomentumSweepPayload } from "../client/src/lib/momentumSweep";
import { signalOntoAxis } from "../client/src/lib/momentumEngine";
import { splitOntoPrice } from "../client/src/lib/signalSeries";

// ── Verbatim pre-M5 kernels (HEAD lib/dualMaSweep.ts from line 13 on) ──
// eslint-disable-next-line @typescript-eslint/no-namespace
namespace OLD_DMA {
  export const SLOPE_METHODS: Record<string, string> = {
    diff: "Lookback Diff",
    ols: "OLS Slope",
    diff_pct: "Diff + Magnitude",
  };

  // ── Types ──

  export interface DualMAParams {
    biasMAType: string;
    biasLen: number;
    triggerMAType: string;
    triggerLen: number;
    slopeMethod: string;
    slopeLookback: number;
    slopeMinPct: number;
    allowShort: boolean;
    maOpts?: any;
  }

  export interface TradeRecord {
    side: "long" | "short";
    entryIdx: number;
    exitIdx: number;
    entryPrice: number;
    exitPrice: number;
    bars: number;
    ret: number;
  }

  export interface BacktestStats {
    nTrades: number;
    nWins: number;
    hitRate: number;
    meanRet: number;
    medianRet: number;
    winRet: number;
    lossRet: number;
    profitFactor: number;
    totalReturn: number;
    annualReturn: number;
    annualVol: number;
    sharpe: number;
    maxDD: number;
    timeInMarket: number;
    buyHoldReturn: number;
  }

  export interface BacktestResult {
    params: DualMAParams;
    trades: TradeRecord[];
    equity: number[];
    bias: Int8Array;
    position: Int8Array;
    stats: BacktestStats;
  }

  export interface ParamResult {
    params: DualMAParams;
    stats: BacktestStats;
  }

  export interface TickerResult {
    ticker: string;
    name: string;
    topK: ParamResult[];
  }

  export interface GridConfig {
    biasMATypes: string[];
    biasLens: number[];
    triggerMATypes: string[];
    triggerLens: number[];
    slopeMethods: string[];
    slopeLookbacks: number[];
    slopeMinPcts: number[];
    allowShortOptions: boolean[];
    maOpts?: any;
  }

  // ── Grid configs ──

  export const GRID_CONFIGS: Record<string, GridConfig> = {
    quick: {
      biasMATypes: ["EMA"],
      biasLens: [20, 50, 100, 200],
      triggerMATypes: ["WMA"],
      triggerLens: [10, 20, 50],
      slopeMethods: ["diff"],
      slopeLookbacks: [5, 10],
      slopeMinPcts: [0],
      allowShortOptions: [true],
    },
    standard: {
      biasMATypes: ["EMA", "SMA", "HMA"],
      biasLens: [20, 34, 50, 89, 100, 150, 200],
      triggerMATypes: ["WMA", "EMA", "HMA"],
      triggerLens: [8, 13, 20, 34, 50],
      slopeMethods: ["diff", "ols"],
      slopeLookbacks: [3, 5, 10, 20],
      slopeMinPcts: [0],
      allowShortOptions: [true],
    },
    deep: {
      biasMATypes: ["EMA", "SMA", "HMA", "WMA", "KAMA", "T3", "ALMA"],
      biasLens: [10, 20, 34, 50, 89, 100, 150, 200, 250],
      triggerMATypes: ["WMA", "EMA", "HMA", "SMA", "ALMA"],
      triggerLens: [5, 8, 13, 20, 34, 50, 100],
      slopeMethods: ["diff", "ols", "diff_pct"],
      slopeLookbacks: [3, 5, 10, 20, 40],
      slopeMinPcts: [0, 5e-4, 0.001, 0.002],
      allowShortOptions: [true],
    },
  };

  export function countGridCombos(cfg: GridConfig): number {
    let n = 0;
    for (const slopeMethod of cfg.slopeMethods) {
      const minPcts = slopeMethod === "diff_pct" ? cfg.slopeMinPcts : [0];
      n +=
        cfg.biasMATypes.length *
        cfg.biasLens.length *
        cfg.triggerMATypes.length *
        cfg.triggerLens.length *
        cfg.slopeLookbacks.length *
        minPcts.length *
        cfg.allowShortOptions.length;
    }
    return n;
  }

  // ── Slope helper ──

  export function computeSlopeSignal(
    prices: (number | null)[],
    idx: number,
    lookback: number,
    method: string,
    rawPrices: number[],
    minPct: number
  ): number {
    const cur = prices[idx];
    if (cur == null) return 0;
    if (method === "ols") {
      if (idx - lookback < 0) return 0;
      let sx = 0, sy = 0, sxy = 0, sxx = 0, n = 0;
      for (let i = 0; i <= lookback; i++) {
        const p = prices[idx - lookback + i];
        if (p == null) return 0;
        sx += i; sy += p; sxy += i * p; sxx += i * i; n++;
      }
      const denom = n * sxx - sx * sx;
      if (denom === 0) return 0;
      const slope = (n * sxy - sx * sy) / denom;
      return slope > 0 ? 1 : slope < 0 ? -1 : 0;
    }
    if (idx - lookback < 0) return 0;
    const prev = prices[idx - lookback];
    if (prev == null) return 0;
    const diff = (cur - prev) / lookback;
    if (method === "diff_pct") {
      const raw = rawPrices[idx];
      if (!Number.isFinite(raw) || raw <= 0 || Math.abs(diff) / raw < minPct) return 0;
    }
    return diff > 0 ? 1 : diff < 0 ? -1 : 0;
  }

  // ── Buy & hold ──

  export function buyHoldReturn(prices: number[]): number {
    let first = -1, last = -1;
    for (let i = 0; i < prices.length; i++) {
      if (Number.isFinite(prices[i]) && prices[i] > 0) {
        if (first < 0) first = i;
        last = i;
      }
    }
    return first < 0 || last <= first ? 0 : prices[last] / prices[first] - 1;
  }

  export function calcStats(
    trades: TradeRecord[],
    equity: Float64Array,
    position: Int8Array,
    prices: number[],
    barsPerYear = 252
  ): BacktestStats {
    const n = trades.length;
    if (n === 0) {
      return {
        nTrades: 0, nWins: 0, hitRate: NaN, meanRet: NaN, medianRet: NaN,
        winRet: NaN, lossRet: NaN, profitFactor: NaN, totalReturn: 0,
        annualReturn: 0, annualVol: NaN, sharpe: NaN, maxDD: 0,
        timeInMarket: 0, buyHoldReturn: buyHoldReturn(prices),
      };
    }
    const rets = trades.map(t => t.ret);
    const wins = rets.filter(r => r > 0);
    const losses = rets.filter(r => r <= 0);
    const winSum = wins.reduce((a, b) => a + b, 0);
    const lossSum = losses.reduce((a, b) => a + b, 0);
    const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sorted = [...rets].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const medianRet = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const totalReturn = equity[equity.length - 1] - 1;
    const years = Math.max(0.001, prices.length / barsPerYear);
    const annualReturn = (1 + totalReturn) ** (1 / years) - 1;
    let variance = 0;
    for (const r of rets) variance += (r - meanRet) ** 2;
    const tradeStd = rets.length > 1 ? Math.sqrt(variance / (rets.length - 1)) : NaN;
    const tradesPerYear = rets.length / years;
    const annualVol = Number.isFinite(tradeStd) ? tradeStd * Math.sqrt(tradesPerYear) : NaN;
    const sharpe = Number.isFinite(annualVol) && annualVol > 0 ? annualReturn / annualVol : NaN;
    let peak = equity[0], maxDD = 0;
    for (let i = 0; i < equity.length; i++) {
      if (equity[i] > peak) peak = equity[i];
      const dd = (equity[i] - peak) / peak;
      if (dd < maxDD) maxDD = dd;
    }
    let inMarket = 0;
    for (let i = 0; i < position.length; i++) if (position[i] !== 0) inMarket++;
    return {
      nTrades: n, nWins: wins.length,
      hitRate: wins.length / n,
      meanRet, medianRet,
      winRet: wins.length ? winSum / wins.length : NaN,
      lossRet: losses.length ? lossSum / losses.length : NaN,
      profitFactor: losses.length > 0 && lossSum < 0 ? winSum / Math.abs(lossSum) : winSum > 0 ? Infinity : NaN,
      totalReturn, annualReturn, annualVol, sharpe, maxDD,
      timeInMarket: inMarket / position.length,
      buyHoldReturn: buyHoldReturn(prices),
    };
  }

  export function runBacktest(prices: number[], params: DualMAParams, barsPerYear = 252): BacktestResult {
    const n = prices.length;
    const biasMa = computeMA(prices, params.biasLen, params.biasMAType as MAType, params.maOpts);
    const trigMa = computeMA(prices, params.triggerLen, params.triggerMAType as MAType, params.maOpts);
    const bias = new Int8Array(n);
    const position = new Int8Array(n);
    const trades: TradeRecord[] = [];
    const equity = new Float64Array(n);
    let curEquity = 1;
    let activePos: "long" | "short" | null = null;
    let entryIdx = -1;
    let entryPrice = NaN;

    for (let i = 0; i < n; i++) {
      equity[i] = curEquity;
      const price = prices[i];
      const prevPrice = i > 0 ? prices[i - 1] : NaN;
      const trig = trigMa[i];
      const prevTrig = i > 0 ? trigMa[i - 1] : null;
      const biasVal = biasMa[i];

      let biasSignal = 0;
      if (Number.isFinite(price) && biasVal != null) {
        const slope = computeSlopeSignal(biasMa, i, params.slopeLookback, params.slopeMethod, prices, params.slopeMinPct);
        if (price > biasVal && slope === 1) biasSignal = 1;
        else if (price < biasVal && slope === -1 && params.allowShort) biasSignal = -1;
      }
      bias[i] = biasSignal;

      const hasData = i > 0 && Number.isFinite(price) && Number.isFinite(prevPrice) && trig != null && prevTrig != null;
      const crossUp = hasData && prevPrice <= (prevTrig as number) && price > (trig as number);
      const crossDown = hasData && prevPrice >= (prevTrig as number) && price < (trig as number);

      if (activePos === "long") {
        if (crossDown || biasSignal !== 1) {
          const ret = (price - entryPrice) / entryPrice;
          trades.push({ side: "long", entryIdx, exitIdx: i, entryPrice, exitPrice: price, bars: i - entryIdx, ret });
          curEquity *= 1 + ret;
          activePos = null; entryIdx = -1; entryPrice = NaN;
        }
      } else if (activePos === "short" && (crossUp || biasSignal !== -1)) {
        const ret = (entryPrice - price) / entryPrice;
        trades.push({ side: "short", entryIdx, exitIdx: i, entryPrice, exitPrice: price, bars: i - entryIdx, ret });
        curEquity *= 1 + ret;
        activePos = null; entryIdx = -1; entryPrice = NaN;
      }

      if (activePos === null) {
        if (biasSignal === 1 && crossUp) { activePos = "long"; entryIdx = i; entryPrice = price; }
        else if (biasSignal === -1 && crossDown && params.allowShort) { activePos = "short"; entryIdx = i; entryPrice = price; }
      }

      position[i] = activePos === "long" ? 1 : activePos === "short" ? -1 : 0;
      equity[i] = curEquity;
    }

    if (activePos !== null) {
      const i = n - 1;
      const price = prices[i];
      const ret = activePos === "long" ? (price - entryPrice) / entryPrice : (entryPrice - price) / entryPrice;
      trades.push({ side: activePos, entryIdx, exitIdx: i, entryPrice, exitPrice: price, bars: i - entryIdx, ret });
      curEquity *= 1 + ret;
      equity[i] = curEquity;
    }

    const stats = calcStats(trades, equity, position, prices, barsPerYear);
    return { params, trades, equity: Array.from(equity), bias, position, stats };
  }

  /** Bars/year for annualization at the page's resampled frequency
   *  (weekly_on_daily produces weekly bars). */
  export function barsPerYearFor(frequency: string): number {
    return frequency.startsWith("monthly") ? 12 : frequency === "weekly" || frequency === "weekly_on_daily" ? 52 : 252;
  }

  // ── Grid search ──

  export function runGridSearch(prices: number[], cfg: GridConfig, topK = 50, barsPerYear = 252): ParamResult[] {
    const results: ParamResult[] = [];
    for (const biasMAType of cfg.biasMATypes)
      for (const biasLen of cfg.biasLens)
        for (const triggerMAType of cfg.triggerMATypes)
          for (const triggerLen of cfg.triggerLens) {
            if (triggerLen >= biasLen) continue;
            for (const slopeMethod of cfg.slopeMethods) {
              const minPcts = slopeMethod === "diff_pct" ? cfg.slopeMinPcts : [0];
              for (const slopeLookback of cfg.slopeLookbacks)
                for (const slopeMinPct of minPcts)
                  for (const allowShort of cfg.allowShortOptions) {
                    const params: DualMAParams = {
                      biasMAType, biasLen, triggerMAType, triggerLen,
                      slopeMethod, slopeLookback, slopeMinPct, allowShort,
                      maOpts: cfg.maOpts,
                    };
                    const result = runBacktest(prices, params, barsPerYear);
                    results.push({ params, stats: result.stats });
                  }
            }
          }
    results.sort((a, b) => {
      const sa = Number.isFinite(a.stats.sharpe) ? a.stats.sharpe : -Infinity;
      const sb = Number.isFinite(b.stats.sharpe) ? b.stats.sharpe : -Infinity;
      return sb - sa;
    });
    return results.slice(0, topK);
  }

  export function paramsLabel(p: DualMAParams): string {
    const slopeStr =
      p.slopeMethod === "diff_pct"
        ? `${SLOPE_METHODS[p.slopeMethod]}(${p.slopeLookback}, ${(p.slopeMinPct * 100).toFixed(2)}%)`
        : `${SLOPE_METHODS[p.slopeMethod]}(${p.slopeLookback})`;
    return `${p.biasMAType}${p.biasLen}/${p.triggerMAType}${p.triggerLen} · ${slopeStr}${p.allowShort ? "" : " · long-only"}`;
  }

  // ── Async sweep wrapper (worker entry + page fallback) ──

  export async function runDualMaSweep(prices: number[], cfg: GridConfig, topK = 50, barsPerYear = 252): Promise<ParamResult[]> {
    const results: ParamResult[] = [];
    for (const biasMAType of cfg.biasMATypes) {
      for (const biasLen of cfg.biasLens) {
        await yieldMain();
        for (const triggerMAType of cfg.triggerMATypes)
          for (const triggerLen of cfg.triggerLens) {
            if (triggerLen >= biasLen) continue;
            for (const slopeMethod of cfg.slopeMethods) {
              const minPcts = slopeMethod === "diff_pct" ? cfg.slopeMinPcts : [0];
              for (const slopeLookback of cfg.slopeLookbacks)
                for (const slopeMinPct of minPcts)
                  for (const allowShort of cfg.allowShortOptions) {
                    const params: DualMAParams = {
                      biasMAType, biasLen, triggerMAType, triggerLen,
                      slopeMethod, slopeLookback, slopeMinPct, allowShort,
                      maOpts: cfg.maOpts,
                    };
                    const result = runBacktest(prices, params, barsPerYear);
                    results.push({ params, stats: result.stats });
                  }
            }
          }
      }
    }
    results.sort((a, b) => {
      const sa = Number.isFinite(a.stats.sharpe) ? a.stats.sharpe : -Infinity;
      const sb = Number.isFinite(b.stats.sharpe) ? b.stats.sharpe : -Infinity;
      return sb - sa;
    });
    return results.slice(0, topK);
  }

}

// ── Verbatim pre-M5 kernel (HEAD lib/momentumSweep.ts from line 15 on) ──
// eslint-disable-next-line @typescript-eslint/no-namespace
namespace OLD_MOM {
  export const MOMENTUM_HORIZONS = [
    { days: 21,  label: "1M" },
    { days: 63,  label: "3M" },
    { days: 126, label: "6M" },
    { days: 252, label: "1Y" },
  ];

  export const REVISION_HORIZONS = [
    { days: 21,  label: "1M" },
    { days: 42,  label: "2M" },
    { days: 63,  label: "3M" },
  ];

  export const SIGNAL_CATEGORY_META: Record<string, { label: string; description: string }> = {
    momentum_buy: {
      label: "Momentum Long",
      description: "Strong price momentum + positive estimate revisions → ride the trend",
    },
    momentum_sell: {
      label: "Momentum Short",
      description: "Weak price momentum + negative estimate revisions → short the weakness",
    },
    reversal_buy: {
      label: "Oversold Quality",
      description: "Negative price momentum BUT positive/stable revisions → oversold, fundamentals intact",
    },
    reversal_sell: {
      label: "Overbought Fade",
      description: "Positive price momentum BUT negative revisions → overbought, fundamentals deteriorating",
    },
    oversold_quality: {
      label: "Deep Value",
      description: "Extreme negative momentum + strongly positive revisions → biggest reversal opportunity",
    },
    value_trap: {
      label: "Value Trap",
      description: "Extreme negative momentum + negative revisions → falling knife, avoid",
    },
  };

  export const MIN_MAGNITUDE = 0.1;
  export const MAX_EXPAND = 6;

  // ── Helper functions ──

  export function computeMomentumReturn(prices: number[], lookback: number): (number | null)[] {
    const out = new Array(prices.length).fill(null);
    for (let i = lookback; i < prices.length; i++) {
      if (prices[i - lookback] > 0) {
        out[i] = (prices[i] - prices[i - lookback]) / prices[i - lookback];
      }
    }
    return out;
  }

  export function computeRevisionMomentum(revValues: number[], lookback: number): (number | null)[] {
    const out = new Array(revValues.length).fill(null);
    for (let i = lookback; i < revValues.length; i++) {
      const prev = revValues[i - lookback];
      if (Number.isFinite(prev) && Math.abs(prev) >= MIN_MAGNITUDE) {
        out[i] = (revValues[i] - prev) / Math.abs(prev);
      }
    }
    return out;
  }

  export function computePercentileRank(
    series: (number | null)[],
    atIdx: number,
    window: number
  ): number | null {
    const start = Math.max(0, atIdx - window + 1);
    const values: number[] = [];
    for (let i = start; i <= atIdx; i++) {
      if (series[i] !== null) values.push(series[i]!);
    }
    if (values.length < 10) return null;
    const cur = series[atIdx];
    if (cur === null) return null;
    return values.filter(v => v < cur).length / values.length;
  }

  // ── Types ──

  export interface MomentumCategoryResult {
    category: string;
    label: string;
    description: string;
    summary: SignalSummary;
    composite: CompositeScore;
    profiles?: ForwardReturnProfile[];
  }

  export interface MomentumConfig {
    lookback: number;
    lookbackLabel: string;
    revisionMetric: string;
    revisionLookback: number;
  }

  export interface MomentumConfigResult {
    config: MomentumConfig;
    categories: MomentumCategoryResult[];
    bestCategory: string;
    bestScore: number;
  }

  // ── Per-ticker sweep (the loop the page used to run inline) ──

  export interface MomentumSweepPayload {
    closes: number[];
    effectivePrices: number[];
    weeklyAgg: any | null;
    resampledData: any;
    actualFreq: string;
    fKey: string;
    hasRevisions: boolean;
    revValues: number[];
    selectedRevMetric: string;
    momThreshold: number;
    revThreshold: number;
    returnMode: string;
    bandMin: number;
    bandMax: number;
    targetReturn: number;
    minHold: number;
  }

  export interface MomentumSweepResult {
    configs: MomentumConfigResult[];
    bestConfig: MomentumConfigResult;
    currentSignal: string;
  }

  export async function runMomentumSweep(p: MomentumSweepPayload): Promise<MomentumSweepResult | null> {
    const { closes, effectivePrices, weeklyAgg, resampledData, actualFreq, fKey, hasRevisions, revValues,
      selectedRevMetric, momThreshold, revThreshold, returnMode, bandMin, bandMax, targetReturn, minHold } = p;
    const rawPrices = closes;
    const configResults: MomentumConfigResult[] = [];

    for (const horizonCfg of MOMENTUM_HORIZONS) {
      await yieldMain(); // keep the tab responsive between horizon sweeps
      const horizonDays = fKey === "weekly"
        ? Math.max(1, Math.round(horizonCfg.days / 5))
        : fKey === "monthly"
        ? Math.max(1, Math.round(horizonCfg.days / 21))
        : horizonCfg.days;

      let momSeries: (number | null)[];
      if (actualFreq.endsWith("_on_daily") && weeklyAgg) {
        const weeklyHorizon = Math.max(1, Math.round(horizonCfg.days / (actualFreq === "monthly_on_daily" ? 21 : 5)));
        const weeklyMom = computeMomentumReturn(weeklyAgg.prices, weeklyHorizon);
        // Expand back to daily using weekIndex
        momSeries = (expandWeeklyToDaily as any)(
          weeklyMom.map(v => v === null ? NaN : v),
          weeklyAgg.weekIndex,
          closes.length
        ).map((v: number) => Number.isNaN(v) ? null : v);
      } else {
        momSeries = computeMomentumReturn(effectivePrices, horizonDays);
      }

      const revHorizons = hasRevisions ? REVISION_HORIZONS : [{ days: 63, label: "3M" }];

      for (const revHorizon of revHorizons) {
        const revMom: (number | null)[] | null = hasRevisions
          ? computeRevisionMomentum(revValues, revHorizon.days)
          : null;

        const catAccumulator: Record<string, ForwardReturnProfile[]> = {
          momentum_buy: [], momentum_sell: [], reversal_buy: [],
          reversal_sell: [], oversold_quality: [], value_trap: [],
        };

        let prevCategory: string | null = null;
        const isWeeklyOnDaily = actualFreq.endsWith("_on_daily");
        // 2026-11-20 (docs/frequency-coverage-plan.md B3): the W/D + M/D percentile window is a
        // year of DAILY bars (the coarse momentum is expanded onto daily). Applied to this copy so
        // the comparison still pins everything else.
        const onDailyBars = 252;
        const pctileWindow = fKey === "monthly" ? 12 : isWeeklyOnDaily ? onDailyBars : fKey === "weekly" ? 52 : 252;
        const warmup = Math.max(
          horizonDays + (fKey === "monthly" ? 12 : isWeeklyOnDaily ? onDailyBars : fKey === "weekly" ? 52 : 252),
          fKey === "weekly" ? Math.round(revHorizon.days / 5) : fKey === "monthly" ? Math.max(1, Math.round(revHorizon.days / 21)) : revHorizon.days
        );
        const effectiveLen = isWeeklyOnDaily ? closes.length : effectivePrices.length;

        for (let i = warmup; i < effectiveLen; i++) {
          const momVal = momSeries[i];
          if (momVal === null) continue;
          const pctile = computePercentileRank(momSeries, i, pctileWindow);
          if (pctile === null) continue;

          const dailyIdx = isWeeklyOnDaily ? i : resampledData.dailyIndexMap?.[i];
          let revTrend: "positive" | "negative" | "neutral" = "neutral";
          if (revMom && dailyIdx !== undefined && revMom[dailyIdx] !== null) {
            if (revMom[dailyIdx]! > revThreshold) revTrend = "positive";
            else if (revMom[dailyIdx]! < -revThreshold) revTrend = "negative";
          }

          const isTopQ = pctile >= 1 - momThreshold;
          const isBottomQ = pctile <= momThreshold;
          const isDeepBottom = pctile <= momThreshold / 2;

          let category: string | null = null;
          if (isDeepBottom && revTrend === "positive") category = "oversold_quality";
          else if (isDeepBottom && revTrend === "negative") category = "value_trap";
          else if (isBottomQ && revTrend !== "negative") category = "reversal_buy";
          else if (isTopQ && revTrend === "negative") category = "reversal_sell";
          else if (isTopQ && revTrend !== "negative") category = "momentum_buy";
          else if (isBottomQ && revTrend === "negative") category = "momentum_sell";

          if (category !== null) {
            if (category !== prevCategory) {
              const isBuy = ["momentum_buy", "reversal_buy", "oversold_quality"].includes(category);
              const dir = isBuy ? "buy" : "sell";
              const bandOpts = returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null;
              const entryIdx = fKey === "weekly" && !isWeeklyOnDaily
                ? (getDailyIndexFromWeekly as any)(i, resampledData)
                : i;
              if (entryIdx < 0) { prevCategory = category; continue; }
              catAccumulator[category].push(
                (computeForwardProfile as any)(rawPrices, entryIdx, targetReturn, dir, bandOpts, minHold)
              );
            }
            prevCategory = category;
          }
        }

        const categoryResults: MomentumCategoryResult[] = [];
        for (const [cat, profiles] of Object.entries(catAccumulator)) {
          const isBuy = ["momentum_buy", "reversal_buy", "oversold_quality"].includes(cat);
          const dir = isBuy ? "buy" : "sell";
          const isBand = returnMode === "band";
          const summary = summarizeSignals(profiles, dir);
          const composite = computeCompositeScore(summary, dir, isBand);
          categoryResults.push({
            category: cat,
            label: SIGNAL_CATEGORY_META[cat].label,
            description: SIGNAL_CATEGORY_META[cat].description,
            summary,
            composite,
            profiles,
          });
        }

        const bestCat = categoryResults.reduce(
          (a, b) => a.composite.score > b.composite.score ? a : b,
          categoryResults[0]
        );

        configResults.push({
          config: {
            lookback: horizonCfg.days,
            lookbackLabel: horizonCfg.label,
            revisionMetric: selectedRevMetric,
            revisionLookback: revHorizon.days,
          },
          categories: categoryResults,
          bestCategory: bestCat.category,
          bestScore: bestCat.composite.score,
        });
      }
    }

    if (configResults.length === 0) return null;
    const bestConfig = configResults.reduce((a, b) => a.bestScore > b.bestScore ? a : b);

    // Determine current signal
    let currentSignal = "None";
    {
      const hDays = bestConfig.config.lookback;
      const hDaysEff = fKey === "weekly" ? Math.max(1, Math.round(hDays / 5)) : fKey === "monthly" ? Math.max(1, Math.round(hDays / 21)) : hDays;
      const isWeeklyOnDailyNow = actualFreq.endsWith("_on_daily");
      let momNow: (number | null)[];
      if (isWeeklyOnDailyNow && weeklyAgg) {
        const weeklyHorizonNow = Math.max(1, Math.round(hDays / (actualFreq === "monthly_on_daily" ? 21 : 5)));
        const weeklyMomNow = computeMomentumReturn(weeklyAgg.prices, weeklyHorizonNow);
        momNow = (expandWeeklyToDaily as any)(
          weeklyMomNow.map(v => v === null ? NaN : v),
          weeklyAgg.weekIndex,
          closes.length
        ).map((v: number) => Number.isNaN(v) ? null : v);
      } else {
        momNow = computeMomentumReturn(effectivePrices, hDaysEff);
      }
      const pctileWindow2 = fKey === "monthly" && !isWeeklyOnDailyNow ? 12 : fKey === "weekly" && !isWeeklyOnDailyNow ? 52 : 252; // B3, as above
      const lastPctile = computePercentileRank(momNow, momNow.length - 1, pctileWindow2);
      const revNow = hasRevisions ? computeRevisionMomentum(revValues, bestConfig.config.revisionLookback) : null;
      const revIdx = isWeeklyOnDailyNow
        ? closes.length - 1
        : (resampledData.dailyIndexMap?.[resampledData.dailyIndexMap.length - 1]);
      const lastRevVal = revNow && revIdx !== undefined ? revNow[revIdx] : null;

      if (lastPctile !== null) {
        const isTopQ = lastPctile >= 1 - momThreshold;
        const isBottomQ = lastPctile <= momThreshold;
        const isDeepBottom = lastPctile <= momThreshold / 2;
        const revTrend = lastRevVal !== null
          ? (lastRevVal > revThreshold ? "positive" : lastRevVal < -revThreshold ? "negative" : "neutral")
          : "neutral";

        if (isDeepBottom && revTrend === "positive") currentSignal = "Deep Value";
        else if (isDeepBottom && revTrend === "negative") currentSignal = "Value Trap";
        else if (isBottomQ && revTrend !== "negative") currentSignal = "Oversold Quality";
        else if (isTopQ && revTrend === "negative") currentSignal = "Overbought Fade";
        else if (isTopQ && revTrend !== "negative") currentSignal = "Momentum Long";
        else if (isBottomQ && revTrend === "negative") currentSignal = "Momentum Short";
      }
    }

    // Trim profile arrays for non-top configs
    const sortedConfigs = [...configResults].sort((a, b) => b.bestScore - a.bestScore);
    const topSet = new Set(sortedConfigs.slice(0, MAX_EXPAND));
    for (const cfg of configResults) {
      if (!topSet.has(cfg)) {
        for (const cat of cfg.categories) cat.profiles = undefined;
      }
    }
    return { configs: configResults, bestConfig, currentSignal };
  }

}

let fails = 0;
let passes = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { passes++; return; }
  fails++;
  console.log(`  FAIL ${name}${detail !== undefined ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}` : ""}`);
}
const close = (a: number, b: number, eps = 1e-12) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (v instanceof Int8Array || v instanceof Float64Array ? Array.from(v) : typeof v === "number" && !Number.isFinite(v) ? String(v) : v)) ===
  JSON.stringify(b, (_k, v) => (v instanceof Int8Array || v instanceof Float64Array ? Array.from(v) : typeof v === "number" && !Number.isFinite(v) ? String(v) : v));

// ── Synthetic data ──
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function bizDates(n: number, start = "2012-01-02"): string[] {
  const out: string[] = [];
  const d = new Date(start + "T00:00:00Z");
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const N = 1600;
const dates = bizDates(N);
function randomWalk(seed: number, start = 50, vol = 0.015, drift = 0.0002): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < N; i++) { p *= 1 + drift + vol * (r() - 0.5) * 2; out.push(p); }
  return out;
}
// The "metric": a P/FFO-like multiple cycling 12×–18× (planted crosses), no relation to price.
const metric = Array.from({ length: N }, (_, i) => 15 + 3 * Math.sin(i / 37) + 0.6 * Math.sin(i / 7.3));
const price = randomWalk(7, 40, 0.012, 0.0003);
const price2 = randomWalk(11, 80, 0.02, -0.0001);

// ════════════════ Dual MA ════════════════
const P0: DualMAParams = { biasMAType: "EMA", biasLen: 50, triggerMAType: "WMA", triggerLen: 10, slopeMethod: "diff", slopeLookback: 5, slopeMinPct: 0, allowShort: true };
const PARAMS: DualMAParams[] = [
  P0,
  { ...P0, biasMAType: "SMA", biasLen: 100, triggerMAType: "EMA", triggerLen: 20, slopeMethod: "ols", slopeLookback: 10 },
  { ...P0, biasMAType: "EMA", biasLen: 34, triggerMAType: "WMA", triggerLen: 8, slopeMethod: "diff_pct", slopeMinPct: 0.0002, allowShort: true },
  { ...P0, biasLen: 20, triggerLen: 5, allowShort: false },
];

// (a) signal on the metric, P&L on price
for (const p of PARAMS) {
  const sigOnly = runBacktest(metric, p, 252);           // the metric trading itself (old workbook path)
  const split = runBacktest(metric, p, 252, price);      // M5: signal on metric, trades on price
  check(`dualma split: entries are the metric's (${p.biasMAType}${p.biasLen})`, same(sigOnly.trades.map((t) => [t.side, t.entryIdx, t.exitIdx]), split.trades.map((t) => [t.side, t.entryIdx, t.exitIdx])));
  check(`dualma split: some trades (${p.biasMAType}${p.biasLen})`, split.trades.length >= 3, split.trades.length);
  let eq = 1, wins = 0, priceOk = true;
  for (const t of split.trades) {
    const ret = t.side === "long" ? (price[t.exitIdx] - price[t.entryIdx]) / price[t.entryIdx] : (price[t.entryIdx] - price[t.exitIdx]) / price[t.entryIdx];
    if (t.entryPrice !== price[t.entryIdx] || t.exitPrice !== price[t.exitIdx] || !close(t.ret, ret)) priceOk = false;
    eq *= 1 + ret; if (ret > 0) wins++;
  }
  check(`dualma split: trade prices + returns from PRICE (${p.biasMAType}${p.biasLen})`, priceOk);
  check(`dualma split: total return from price`, close(split.stats.totalReturn, eq - 1, 1e-9), [split.stats.totalReturn, eq - 1]);
  check(`dualma split: hit rate from price`, split.trades.length === 0 || close(split.stats.hitRate, wins / split.trades.length));
  check(`dualma split: buy & hold is the PRICE's`, close(split.stats.buyHoldReturn, price[N - 1] / price[0] - 1));
  check(`dualma split: position path = metric-only path`, same(Array.from(split.position), Array.from(sigOnly.position)));
  // (b) hidden-path bug: old (metric traded) ≠ new (price traded)
  check(`dualma bug: old workbook path traded the METRIC`, sigOnly.trades.every((t) => t.entryPrice === metric[t.entryIdx]));
  check(`dualma bug: new total return differs from the metric-traded one`, !close(sigOnly.stats.totalReturn, split.stats.totalReturn, 1e-6), [sigOnly.stats.totalReturn, split.stats.totalReturn]);
  const oldWb = OLD_DMA.runBacktest(metric, p, 252);
  check(`dualma bug: pre-M5 kernel on the metric == metric-traded result`, same(oldWb, sigOnly));
}

// Weekly / monthly / weekly-on-daily resampling keeps signal and price on one index map
for (const freq of ["weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "daily"]) {
  const r = resampleDualMaSeries(metric, dates, freq, price);
  const tp = r.tradePrices!;
  check(`dualma resample ${freq}: aligned lengths`, !!tp && tp.length === r.prices.length && r.dates.length === r.prices.length, [tp?.length, r.prices.length, r.dates.length]);
  const idx = new Map(dates.map((d, i) => [d, i] as const));
  check(`dualma resample ${freq}: bar k = same date on both`, r.dates.every((d, k) => tp[k] === price[idx.get(d)!] && r.prices[k] === metric[idx.get(d)!]));
  const sigOnlyR = resampleDualMaSeries(metric, dates, freq);
  check(`dualma resample ${freq}: signal series unchanged by the price`, same(sigOnlyR.prices, r.prices) && sigOnlyR.tradePrices === undefined);
  const bt = runBacktest(r.prices, P0, 52, tp);
  check(`dualma resample ${freq}: trades on resampled price`, bt.trades.every((t) => t.entryPrice === tp[t.entryIdx] && t.exitPrice === tp[t.exitIdx]));
}
// The screen row (page + alert) passes tradePrices through
{
  const r = resampleDualMaSeries(metric, dates, "weekly", price);
  const row = dualMaScreenRow(r, P0, 52);
  const ref = runBacktest(r.prices, P0, 52, r.tradePrices);
  check("dualma screen row: stats from the split backtest", same(row.stats, ref.stats));
  const rowPrice = dualMaScreenRow({ prices: price, dates }, P0, 252);
  check("dualma screen row: price-only row unchanged", same(rowPrice.stats, OLD_DMA.runBacktest(price, P0, 252).stats));
}

// (c) price-only bit-identical to the pre-M5 kernel
for (const series of [price, price2, metric]) {
  for (const p of PARAMS) for (const bpy of [252, 52, 12]) {
    check(`dualma price-only bit-identical (${p.biasMAType}${p.biasLen}, ${bpy})`, same(runBacktest(series, p, bpy), OLD_DMA.runBacktest(series, p, bpy)));
  }
  check("dualma grid search bit-identical", same(runGridSearch(series, GRID_CONFIGS.quick, 10, 252), OLD_DMA.runGridSearch(series, GRID_CONFIGS.quick as any, 10, 252)));
}
{
  const a = await runDualMaSweep(price2, GRID_CONFIGS.standard, 25, 252);
  const b = await OLD_DMA.runDualMaSweep(price2, GRID_CONFIGS.standard as any, 25, 252);
  check("dualma sweep (worker kernel) bit-identical, standard grid", same(a, b));
  const c = await runDualMaSweep(price2, GRID_CONFIGS.quick, 25, 252, null);
  check("dualma sweep with tradePrices = null == price run", same(c, await OLD_DMA.runDualMaSweep(price2, GRID_CONFIGS.quick as any, 25, 252)));
  const s1 = await runDualMaSweep(metric, GRID_CONFIGS.quick, 5, 252, price);
  const s0 = await runDualMaSweep(metric, GRID_CONFIGS.quick, 5, 252);
  check("dualma sweep split: buy & hold from price", s1.every((r) => close(r.stats.buyHoldReturn, price[N - 1] / price[0] - 1)));
  check("dualma sweep split differs from the metric-traded sweep", !same(s1, s0));
}

// ════════════════ Momentum ════════════════
const flat = new Array(N).fill(100);
const g = 1.001;
const growth = Array.from({ length: N }, (_, i) => 50 * g ** i);
function momPayload(closes: number[], fKey: string, actualFreq: string, priceCloses?: number[]): MomentumSweepPayload {
  const resampledData = (weeklyDownsample as any)({ dates, closes, adjCloses: closes }, fKey);
  let weeklyAgg: any = null;
  let effectivePrices: number[];
  if (actualFreq.endsWith("_on_daily")) {
    weeklyAgg = weeklyDownsamplePrices(closes, dates, actualFreq === "monthly_on_daily" ? "monthly" : undefined);
    effectivePrices = closes;
  } else effectivePrices = resampledData.closes;
  return {
    closes, effectivePrices, weeklyAgg, resampledData, actualFreq, fKey,
    hasRevisions: false, revValues: new Array(N).fill(NaN), selectedRevMetric: "FFO FY2",
    momThreshold: 0.2, revThreshold: 0.02, returnMode: "target", bandMin: 0.05, bandMax: 0.15, targetReturn: 0.1, minHold: 0,
    ...(priceCloses ? { priceCloses } : {}),
  };
}
const allProfiles = (r: any): ForwardReturnProfile[] => r.configs.flatMap((c: any) => c.categories.flatMap((k: any) => k.profiles ?? []));
const counts = (r: any) => r.configs.map((c: any) => c.categories.map((k: any) => k.summary.count));
for (const [fKey, actualFreq] of [["daily", "daily"], ["weekly", "weekly"], ["daily", "weekly_on_daily"]] as const) {
  const sig = await runMomentumSweep(momPayload(metric, fKey, actualFreq));
  const onFlat = await runMomentumSweep(momPayload(metric, fKey, actualFreq, flat));
  const onGrowth = await runMomentumSweep(momPayload(metric, fKey, actualFreq, growth));
  check(`momentum ${actualFreq}: signal counts are the metric's`, !!sig && same(counts(sig), counts(onFlat)) && same(counts(sig), counts(onGrowth)));
  const nSig = (counts(sig) as number[][]).flat().reduce((a, b) => a + b, 0);
  check(`momentum ${actualFreq}: the metric fires`, nSig > 0, nSig);
  const pf = allProfiles(onFlat);
  check(`momentum ${actualFreq}: flat price → every forward return 0`, pf.length > 0 && pf.every((p) => Object.values(p.returns).every((v) => v === null || v === 0)), pf.length);
  const pg = allProfiles(onGrowth);
  const H: Record<string, number> = {};
  for (const p of pg) for (const k of Object.keys(p.returns)) H[k] = 0;
  // horizons in bars on the daily price: growth^days − 1 regardless of the entry bar
  const ok = pg.every((p) => Object.entries(p.returns).every(([lab, v]) => {
    if (v === null) return true;
    const days = Math.round(Math.log(1 + v) / Math.log(g));
    return days > 0 && close(v, g ** days - 1, 1e-9);
  }));
  check(`momentum ${actualFreq}: constant-growth price → returns = growth^h − 1 (outcome on price)`, pg.length > 0 && ok);
  const pm = allProfiles(sig);
  check(`momentum ${actualFreq}: hidden bug — the old path's returns came from the metric (nonzero)`, pm.some((p) => Object.values(p.returns).some((v) => v !== null && v !== 0)));
  // (c) price-only bit-identical
  for (const series of [price, price2]) {
    const a = await runMomentumSweep(momPayload(series, fKey, actualFreq));
    const b = await OLD_MOM.runMomentumSweep(momPayload(series, fKey, actualFreq) as any);
    check(`momentum ${actualFreq}: price-only bit-identical to the pre-M5 kernel`, same(a, b));
  }
  const oldOnMetric = await OLD_MOM.runMomentumSweep(momPayload(metric, fKey, actualFreq) as any);
  check(`momentum ${actualFreq}: old workbook path == sweep on the metric alone`, same(oldOnMetric, sig));
  check(`momentum ${actualFreq}: split result differs from the metric-traded one`, !same(oldOnMetric, onGrowth));
}

// signalOntoAxis + splitOntoPrice: sparse metric carried forward (no lookahead) onto the axis
{
  const pts = [{ time: dates[100], value: 10 }, { time: dates[300], value: 12 }, { time: dates[301] + "T00:00:00Z", value: 13 }];
  const ss = splitOntoPrice(pts, dates, price, { metric: "P/FFO FY2", maxLag: Infinity }); // a 200-bar hole: the freshness cut is tested in test-valuation-pages.ts
  check("split: starts at the first print", ss.dates[0] === dates[100] && ss.dates.length === N - 100);
  check("split: value only from its own date (no lookahead)", ss.signal[199] === 10 && ss.signal[200] === 12 && ss.signal[201] === 13);
  check("split: price aligned", ss.price.every((p, k) => p === price[k + 100]));
  const globalDates = dates.filter((_, i) => i % 2 === 0); // a coarser global axis
  const ax = signalOntoAxis(ss, globalDates, false);
  check("signalOntoAxis: only dates on the axis, signal + price kept together", ax.globalIndices.every((gi, k) => globalDates[gi] === dates[dates.indexOf(globalDates[gi])] && ax.priceCloses[k] === price[dates.indexOf(globalDates[gi])] && ax.closes[k] === ss.signal[ss.dates.indexOf(globalDates[gi])]));
  check("signalOntoAxis: no own dates for a workbook name", ax.ownDates === null);
  const own = signalOntoAxis(ss, globalDates, true);
  check("signalOntoAxis: price-only name keeps every bar on its own dates", own.closes.length === ss.dates.length && same(own.ownDates, ss.dates) && own.globalIndices[5] === 5);
}

console.log(`${fails === 0 ? "ok" : "FAILED"}  ${passes} passed, ${fails} failed`);
if (fails) process.exitCode = 1;
