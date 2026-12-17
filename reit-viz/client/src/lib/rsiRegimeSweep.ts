// RSI Regime optimizer kernel — extracted from RSIRegimeOptimizer.tsx so the
// period × OS/OB sweep can run in a Web Worker
// (workers/rsiRegimeSweep.worker.ts) with the same function doubling as the
// main-thread fallback. Pure compute: no React, no DOM, no fetching.
import {
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
} from "@/lib/forwardReturns";
import type { ForwardReturnProfile, SignalSummary, CompositeScore } from "@/lib/forwardReturns";
import { getDailyIndexFromWeekly as getDailyIndexFromWeeklyFn } from "@/lib/getDailyIndexFromWeekly";
import { expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { yieldMain } from "@/lib/yieldMain";
import { wilderRSI } from "@/lib/rsi";

const getDailyIndexFromWeekly = getDailyIndexFromWeeklyFn as any;

// ── RSI Categories ──

export const RSI_CATEGORIES = {
  oversold: {
    label: "Oversold Zone",
    description: "RSI in oversold territory — historically cheap momentum, potential bounce",
    direction: "buy",
  },
  neutral_low: {
    label: "Neutral Low",
    description: "RSI between oversold and midpoint — recovering from weakness",
    direction: "buy",
  },
  neutral: {
    label: "Neutral",
    description: "RSI in the middle zone — no strong directional signal",
    direction: "buy",
  },
  neutral_high: {
    label: "Neutral High",
    description: "RSI between midpoint and overbought — strong but not extreme",
    direction: "buy",
  },
  overbought: {
    label: "Overbought Zone",
    description: "RSI in overbought territory — potentially overextended, risk of pullback",
    direction: "sell",
  },
  enter_oversold: {
    label: "Enter Oversold",
    description: "RSI crosses below oversold threshold — transition into weakness",
    direction: "buy",
  },
  exit_oversold: {
    label: "Exit Oversold",
    description: "RSI crosses above oversold threshold — recovery signal",
    direction: "buy",
  },
  enter_overbought: {
    label: "Enter Overbought",
    description: "RSI crosses above overbought threshold — momentum peak",
    direction: "sell",
  },
  exit_overbought: {
    label: "Exit Overbought",
    description: "RSI crosses below overbought threshold — momentum fading",
    direction: "sell",
  },
} as const;

export const RSI_PERIODS = [7, 14, 21];

/** First bar a config may signal on: the RSI period plus a half-year (126 trading days)
 *  settle, counted in the bars the signals run on — weekly / monthly bars on W and M
 *  (126 used to be applied as 126 weeks / months, discarding ~10 years on monthly), daily
 *  bars on W/D + M/D (coarse RSI expanded onto daily). */
/** RSI computed on a coarser series and projected onto finer bars (W/D, M/D, D/H). */
export const isProjectedFreq = (f: string): boolean => f.endsWith("_on_daily") || f === "daily_on_hourly";
/** Hourly bars per US session (6.5 h → 7 bars, the last one a half bar). */
export const HOURLY_BARS_PER_DAY = 7;

export function rsiWarmup(period: number, freqForCalc: string, freqForResample: string): number {
  if (freqForCalc === "daily_on_hourly") return period * HOURLY_BARS_PER_DAY + 126;
  if (freqForCalc.endsWith("_on_daily")) return period * (freqForCalc === "monthly_on_daily" ? 21 : 5) + 126;
  if (freqForResample === "monthly") return period + Math.ceil(126 / 21);
  if (freqForResample === "weekly") return period + Math.ceil(126 / 5);
  return period + 126;
}
export const OS_LEVELS = [20, 25, 30, 35];
export const OB_LEVELS = [65, 70, 75, 80];

// ── RSI Math ──

/** Wilder RSI (lib/rsi — same values as the chart's RSI pane). */
let rsiImpl: (prices: number[], period: number) => (number | null)[] = wilderRSI;
/** The one-library trial (docs/one-indicator-library-plan.md step 1): run the sweep on another RSI. */
export function setRsiForTrial(fn: ((prices: number[], period: number) => (number | null)[]) | null): void {
  rsiImpl = fn ?? wilderRSI;
}

export function computeRSI(prices: number[], period: number): (number | null)[] {
  return rsiImpl(prices, period);
}

export function classifyRSIZone(rsi: number, osLevel: number, obLevel: number): string {
  const mid = (osLevel + obLevel) / 2;
  if (rsi <= osLevel) return "oversold";
  if (rsi >= obLevel) return "overbought";
  if (rsi < mid - 5) return "neutral_low";
  if (rsi > mid + 5) return "neutral_high";
  return "neutral";
}

// ── Types ──

export interface RsiCategoryResult {
  category: string;
  label: string;
  description: string;
  summary: SignalSummary;
  composite: CompositeScore;
  profiles?: ForwardReturnProfile[];
}

export interface RsiConfig {
  config: { rsiPeriod: number; oversoldLevel: number; overboughtLevel: number };
  configLabel: string;
  categories: RsiCategoryResult[];
  bestCategory: string;
  bestScore: number;
  /** Rank-by value the page recomputes (rankValueByMode); absent on raw sweep output. */
  bestRank?: number;
}

// ── Per-ticker sweep ──

export interface RsiSweepPayload {
  /** Raw (daily) prices — forward profiles are computed on these. */
  prices: number[];
  computePrices: number[];
  /** weeklyDownsamplePrices result ({ prices, weekIndex }) for *_on_daily modes, else null. */
  weeklyExpanded: any | null;
  /** resampleWeekly result (needs dates/weekIndex fields for getDailyIndexFromWeekly). */
  weekly: any;
  freqForCalc: string;
  freqForResample: string;
  signalMode: string;
  returnMode: string;
  bandMin: number;
  bandMax: number;
  targetReturn: number;
  /** Metric runs (docs/metric-expansion-plan.md M5): the traded PRICE, aligned to `prices`
   *  (which then hold the metric the RSI is computed on). Forward profiles read this when
   *  present; absent = price run, profiles on `prices` exactly as before. */
  priceCloses?: number[] | null;
  /** Bars per trading day of `prices` (hourly runs: 7) — forward horizons count these. */
  barsPerDay?: number;
}

export interface RsiSweepResult {
  configs: RsiConfig[];
  bestConfig: RsiConfig;
  currentSignal: string;
  currentRSI: number | null;
}

export async function runRsiRegimeSweep(p: RsiSweepPayload): Promise<RsiSweepResult | null> {
  const { prices, computePrices, weeklyExpanded, weekly, freqForCalc, freqForResample,
    signalMode, returnMode, bandMin, bandMax, targetReturn } = p;
  const rawPrices = p.priceCloses ?? prices;
  const bpd = p.barsPerDay ?? 1;
  const configs: RsiConfig[] = [];

  for (const period of RSI_PERIODS) {
    await yieldMain(); // main-thread fallback stays responsive; no-op cost in a worker
    let rsiValues: (number | null)[];
    if (isProjectedFreq(freqForCalc) && weeklyExpanded) {
      const wRsi = computeRSI((weeklyExpanded as any).prices as number[], period);
      rsiValues = expandWeeklyToDaily(
        wRsi.map((v: number | null) => (v === null ? NaN : v)),
        (weeklyExpanded as any).weekIndex,
        prices.length
      ).map((v: number) => (Number.isNaN(v) ? null : v));
    } else {
      rsiValues = computeRSI(computePrices, period);
    }

    const isWeeklyOnDaily = isProjectedFreq(freqForCalc);
    const workLen = isWeeklyOnDaily ? prices.length : computePrices.length;

    if (signalMode === "zone") {
      for (const osLevel of OS_LEVELS) {
        for (const obLevel of OB_LEVELS) {
          if (osLevel >= obLevel) continue;
          const zoneBuckets: Record<string, ForwardReturnProfile[]> = {
            oversold: [],
            neutral_low: [],
            neutral: [],
            neutral_high: [],
            overbought: [],
          };
          let prevZone: string | null = null;
          const startIdx = rsiWarmup(period, freqForCalc, freqForResample as string);
          for (let n = startIdx; n < workLen; n++) {
            if (rsiValues[n] === null) continue;
            const zone = classifyRSIZone(rsiValues[n]!, osLevel, obLevel);
            if (prevZone === null) {
              prevZone = zone;
              continue;
            }
            if (zone !== prevZone) {
              const dir = RSI_CATEGORIES[zone as keyof typeof RSI_CATEGORIES].direction;
              const band =
                returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null;
              const dailyIdx =
                (freqForResample === "weekly" || freqForResample === "monthly") && !isWeeklyOnDaily
                  ? getDailyIndexFromWeekly(n, weekly)
                  : n;
              if (dailyIdx < 0) {
                prevZone = zone;
                continue;
              }
              const profile = (computeForwardProfile as any)(
                rawPrices,
                dailyIdx,
                targetReturn,
                dir,
                band,
                null,
                null,
                bpd
              );
              zoneBuckets[zone].push(profile);
            }
            prevZone = zone;
          }

          const categoryResults: RsiCategoryResult[] = [];
          for (const [catKey, profiles] of Object.entries(zoneBuckets)) {
            const catDef =
              RSI_CATEGORIES[catKey as keyof typeof RSI_CATEGORIES];
            const dir = catDef.direction;
            const useBand = returnMode === "band";
            const summary = summarizeSignals(profiles, dir);
            const composite = computeCompositeScore(summary, dir, useBand);
            categoryResults.push({
              category: catKey,
              label: catDef.label,
              description: catDef.description,
              summary,
              composite,
              profiles,
            });
          }
          const bestCat = categoryResults.reduce(
            (a, b) => (a.composite.score > b.composite.score ? a : b),
            categoryResults[0]
          );
          configs.push({
            config: { rsiPeriod: period, oversoldLevel: osLevel, overboughtLevel: obLevel },
            configLabel: `RSI(${period}) ${osLevel}/${obLevel}`,
            categories: categoryResults,
            bestCategory: bestCat.category,
            bestScore: bestCat.composite.score,
          });
        }
      }
    } else {
      // transition mode
      for (const osLevel of OS_LEVELS) {
        for (const obLevel of OB_LEVELS) {
          if (osLevel >= obLevel) continue;
          const transitionBuckets: Record<string, ForwardReturnProfile[]> = {
            enter_oversold: [],
            exit_oversold: [],
            enter_overbought: [],
            exit_overbought: [],
          };
          const startIdx = rsiWarmup(period, freqForCalc, freqForResample as string);
          for (let n = startIdx + 1; n < workLen; n++) {
            if (rsiValues[n] === null || rsiValues[n - 1] === null) continue;
            const cur = rsiValues[n]!;
            const prev = rsiValues[n - 1]!;
            const fired: string[] = [];
            if (cur <= osLevel && prev > osLevel) fired.push("enter_oversold");
            if (cur > osLevel && prev <= osLevel) fired.push("exit_oversold");
            if (cur >= obLevel && prev < obLevel) fired.push("enter_overbought");
            if (cur < obLevel && prev >= obLevel) fired.push("exit_overbought");
            const band =
              returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null;
            for (const key of fired) {
              const dir =
                RSI_CATEGORIES[key as keyof typeof RSI_CATEGORIES].direction;
              const dailyIdx =
                (freqForResample === "weekly" || freqForResample === "monthly") && !isWeeklyOnDaily
                  ? getDailyIndexFromWeekly(n, weekly)
                  : n;
              if (dailyIdx < 0) continue;
              transitionBuckets[key].push(
                (computeForwardProfile as any)(rawPrices, dailyIdx, targetReturn, dir, band, null, null, bpd)
              );
            }
          }

          const categoryResults: RsiCategoryResult[] = [];
          for (const [catKey, profiles] of Object.entries(transitionBuckets)) {
            const catDef =
              RSI_CATEGORIES[catKey as keyof typeof RSI_CATEGORIES];
            const dir = catDef.direction;
            const useBand = returnMode === "band";
            const summary = summarizeSignals(profiles, dir);
            const composite = computeCompositeScore(summary, dir, useBand);
            categoryResults.push({
              category: catKey,
              label: catDef.label,
              description: catDef.description,
              summary,
              composite,
              profiles,
            });
          }
          const bestCat = categoryResults.reduce(
            (a, b) => (a.composite.score > b.composite.score ? a : b),
            categoryResults[0]
          );
          configs.push({
            config: { rsiPeriod: period, oversoldLevel: osLevel, overboughtLevel: obLevel },
            configLabel: `RSI(${period}) ${osLevel}/${obLevel}`,
            categories: categoryResults,
            bestCategory: bestCat.category,
            bestScore: bestCat.composite.score,
          });
        }
      }
    }
  }

  if (configs.length === 0) return null;

  const bestConfig = configs.reduce((a, b) => (a.bestScore > b.bestScore ? a : b));
  const currentRsiArr =
    isProjectedFreq(freqForCalc) && weeklyExpanded
      ? (() => {
          // The coarse prices (was the { prices, weekIndex } object itself → a NaN current RSI on W/D, M/D).
          const wRsi = computeRSI((weeklyExpanded as any).prices as number[], bestConfig.config.rsiPeriod);
          return expandWeeklyToDaily(
            wRsi.map((v: number | null) => (v === null ? NaN : v)),
            (weeklyExpanded as any).weekIndex,
            prices.length
          ).map((v: number) => (Number.isNaN(v) ? null : v));
        })()
      : computeRSI(computePrices, bestConfig.config.rsiPeriod);

  const lastRsi = currentRsiArr[currentRsiArr.length - 1];
  let currentSignal = "None";
  if (lastRsi !== null) {
    const zone = classifyRSIZone(
      lastRsi,
      bestConfig.config.oversoldLevel,
      bestConfig.config.overboughtLevel
    );
    currentSignal = RSI_CATEGORIES[zone as keyof typeof RSI_CATEGORIES].label;
    const prevRsi = currentRsiArr[currentRsiArr.length - 2];
    if (prevRsi !== null) {
      const os = bestConfig.config.oversoldLevel;
      const ob = bestConfig.config.overboughtLevel;
      if (lastRsi <= os && prevRsi > os) currentSignal = "→ Oversold";
      else if (lastRsi > os && prevRsi <= os) currentSignal = "← Oversold";
      else if (lastRsi >= ob && prevRsi < ob) currentSignal = "→ Overbought";
      else if (lastRsi < ob && prevRsi >= ob) currentSignal = "← Overbought";
    }
  }

  // Keep profiles only for top 6 configs
  const TOP_CONFIGS = 6;
  const topSet = new Set(
    [...configs].sort((a, b) => b.bestScore - a.bestScore).slice(0, TOP_CONFIGS)
  );
  for (const cfg of configs) {
    if (!topSet.has(cfg)) {
      for (const cat of cfg.categories) cat.profiles = undefined;
    }
  }

  return {
    configs,
    bestConfig,
    currentSignal,
    currentRSI: lastRsi !== null ? Math.round(lastRsi * 10) / 10 : null,
  };
}
