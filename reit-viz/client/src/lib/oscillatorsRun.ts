// The Oscillators optimizer's Optimize run (pages/Oscillators.tsx), as modules the page calls.
//
// The Stochastic sweep was written inside the page's component (the EWO sweep's kernels were already in
// lib/workerPool), so nothing but the page could run it. It is moved here as it stood, for the page and for a run
// asked for elsewhere (the connector's `oscillators`, through server/alerts/research.ts): runStochSweep's body is
// the page's block line for line, with two changes — a name the page skipped (`continue`) is a null here, and the
// "Screen this config" firing info is returned, not written into the page's map. lib/oscillatorsEngine's
// oscScreenFiring is the same pass for one configuration (moved out of the page the same way, earlier);
// scripts/research-run.test.ts holds the two together.
//
// The bundle's names for the maths are kept, as lib/oscillatorsEngine keeps them: Kt = computeForwardProfileOsc
// (the Stochastic's %K and %D), wo = summarizeSignalsOsc (its signals).
import { computeForwardProfileOsc, summarizeSignalsOsc } from "@/lib/oscillatorMath";
import { computeForwardProfile, summarizeSignals, computeCompositeScore } from "@/lib/forwardReturns";
import { weeklyDownsample, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { getDailyIndexFromWeekly } from "@/lib/getDailyIndexFromWeekly";
import { HOURLY_BARS_PER_DAY } from "@/lib/hourlyBars";
import { buildFiringInfo, tradePricesOf, type FiringInfo, type OscPriceData } from "@/lib/oscillatorsEngine";
import type { EwoTask, EwoCoarseTask } from "@/lib/workerPool";
import { STOCH_GRID, EWO_GRID, type StochGrid, type EwoGrid } from "@/lib/oscillatorsDefaults";

const Kt = computeForwardProfileOsc as any;
const wo = summarizeSignalsOsc as any;
const mo = weeklyDownsample as any;
const fo = getDailyIndexFromWeekly as any;
const Lt = computeForwardProfile as any;
const Ve = summarizeSignals as any;
const He = computeCompositeScore as any;
const qe = (closes: number[], dates: string[], mode?: string) => (weeklyDownsamplePrices as any)(closes, dates, mode);
const Vt = (arr: any[], weekIndex: number[], n: number) => (expandWeeklyToDaily as any)(arr, weekIndex, n);

export { STOCH_GRID, EWO_GRID };

export const SIGNAL_LABELS = {
  buy: {
    label: "Buy Signal",
    description: "Long-side signal — entry into long position",
  },
  sell: {
    label: "Sell Signal",
    description: "Short-side signal — entry into short position",
  },
};

/** Config label for a stochastic run: close-only gets its own name so it's never read as the classic H/L one. */
export const stochCfgLabel = (closeOnly: boolean, kLen: number, sk: number, sd: number, os: number, ob: number) =>
  `${closeOnly ? "Stoch close-only" : "Stoch"}(${kLen},${sk},${sd}) ${os}/${ob}`;

/** What a run reads of the page's settings. */
export interface OscRunSettings {
  frequency: string; stochSignalMode: string;
  /** Stochastic (close-only), or a metric run (close-only by construction): the page's `closeOnlyRun`. */
  closeOnly: boolean;
  returnMode: string; bandMin: number; bandMax: number; targetReturn: number; minHold: number;
  /** An hourly frequency: forward horizons count 7 bars a day. */
  hourly: boolean;
}

export interface StochSweepResult {
  configs: any[]; bestCfg: any; currentSignal: string; currentValue: number | null;
  /** The weekly or monthly bars the run was computed on (null on daily and W/D, M/D). */
  weeklyObj: any | null;
  /** The traded price on the daily bars: forward profiles are read on it. */
  dailyCloses: number[];
  /** With `wantFiring` (a grid of one configuration): when that configuration fired. */
  firing: FiringInfo | null;
}

/** One name's Stochastic sweep: every period, smoothing and oversold / overbought pair of `grid`, each with its buy
 *  and sell sides. Null = the page skips the name (too little history). */
export function runStochSweep(priceData: OscPriceData, s: OscRunSettings, grid: StochGrid, wantFiring = false): StochSweepResult | null {
  const { frequency, stochSignalMode, returnMode, bandMin, bandMax, targetReturn, minHold } = s;
  // The page's own names for these, so the body below is the page's.
  const closeOnlyRun = s.closeOnly, hourlyRun = s.hourly, stochGrid = grid;
  const ht = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
  let firing: FiringInfo | null = null;
  // Forward profiles on the traded PRICE (a metric run's `closes` are the metric).
  const dailyCloses = tradePricesOf(priceData);
  const dailyLen = priceData.closes.length;

  let wkHighs: number[], wkLows: number[], wkCloses_: number[], weeklyObj: any | null = null;
  let wkData_daily: any | null = null, wkData_wod: any | null = null;

  if (frequency.endsWith("_on_daily")) {
    if (dailyLen < 252) return null;
    const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
    const wkC = qe(priceData.closes, priceData.priceDates, wodMode);
    const wkH = qe(priceData.highs, priceData.priceDates, wodMode);
    const wkL = qe(priceData.lows, priceData.priceDates, wodMode);
    if (wkC.prices.length < (wodMode ? 24 : 52)) return null;
    wkCloses_ = wkC.prices; wkHighs = wkH.prices; wkLows = wkL.prices;
    wkData_wod = wkC;
  } else {
    weeklyObj = mo({ dates: priceData.priceDates, closes: priceData.closes, adjCloses: priceData.closes, highs: priceData.highs, lows: priceData.lows }, ht);
    const minLen = ht === "weekly" ? 52 : ht === "monthly" ? 24 : 252;
    if (weeklyObj.closes.length < minLen) return null;
    wkCloses_ = weeklyObj.closes; wkHighs = weeklyObj.highs; wkLows = weeklyObj.lows;
  }
  // Stochastic (close-only): %K = the close's position in its own N-bar CLOSE range.
  if (closeOnlyRun) { wkHighs = wkCloses_; wkLows = wkCloses_; }

  const configs: any[] = [];
  const isBand = returnMode === "band";
  const bandObj = isBand ? { minReturn: bandMin, maxReturn: bandMax } : null;

  for (const kLen of stochGrid.periods) {
    for (const sk of stochGrid.smoothK) {
      for (const sd of stochGrid.smoothD) {
        // The lines depend on the period and smoothings only: once for every OS/OB pair.
        const { k: kLine, d: dLine } = Kt(wkHighs, wkLows, wkCloses_, kLen, sk, sd);
        let kDaily: any[], dDaily: any[];

        if (frequency.endsWith("_on_daily") && wkData_wod) {
          const mapToDaily = (arr: any[]) => {
            const mapped = arr.map((v: number | null) => (v === null ? NaN : v));
            return Vt(mapped, wkData_wod.weekIndex, dailyLen).map((v: number) =>
              Number.isFinite(v) ? v : null
            );
          };
          kDaily = mapToDaily(kLine);
          dDaily = mapToDaily(dLine);
        } else {
          kDaily = kLine;
          dDaily = dLine;
        }

        const warmup =
          frequency.endsWith("_on_daily")
            ? Math.max((kLen + sk + sd) * (frequency === "monthly_on_daily" ? 21 : 5), 21) + 126
            : ht === "weekly"
            ? kLen + sk + sd + 26
            : ht === "monthly"
            ? kLen + sk + sd + 12
            : kLen + sk + sd + 126;

        for (const os of stochGrid.os) {
          for (const ob of stochGrid.ob) {
            if (os >= ob) continue;
            const signals = wo(kDaily, dDaily, os, ob, stochSignalMode, warmup);
            if (wantFiring) {
              // Grid-of-one: this iteration IS the screened config — record its firing info.
              const barDates: string[] = (ht === "weekly" || ht === "monthly") && weeklyObj ? weeklyObj.dates : priceData.priceDates;
              firing = buildFiringInfo(signals, barDates);
            }
            const buyProfiles: any[] = [];
            const sellProfiles: any[] = [];
            let lastIdx = -1;

            for (const sig of signals) {
              if (minHold > 0 && sig.index < lastIdx) continue;
              const dailyIdx =
                (ht === "weekly" || ht === "monthly") && weeklyObj ? fo(sig.index, weeklyObj) : sig.index;
              if (dailyIdx < 0) continue;
              const profile = Lt(dailyCloses, dailyIdx, targetReturn, sig.direction, bandObj, minHold, null, hourlyRun ? HOURLY_BARS_PER_DAY : 1);
              sig.direction === "buy" ? buyProfiles.push(profile) : sellProfiles.push(profile);
              if (minHold > 0) lastIdx = sig.index + minHold;
            }

            const buySummary = Ve(buyProfiles, "buy");
            const sellSummary = Ve(sellProfiles, "sell");
            const buyComposite = He(buySummary, "buy", isBand);
            const sellComposite = He(sellSummary, "sell", isBand);
            const cats = [
              { category: "buy", label: SIGNAL_LABELS.buy.label, description: SIGNAL_LABELS.buy.description, summary: buySummary, composite: buyComposite, profiles: buyProfiles },
              { category: "sell", label: SIGNAL_LABELS.sell.label, description: SIGNAL_LABELS.sell.description, summary: sellSummary, composite: sellComposite, profiles: sellProfiles },
            ];
            const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
            configs.push({
              configLabel: stochCfgLabel(closeOnlyRun, kLen, sk, sd, os, ob),
              configKey: `${kLen}_${sk}_${sd}_${os}_${ob}`,
              categories: cats,
              bestCategory: best.category,
              bestScore: best.composite.score,
            });
          }
        }
      }
    }
  }

  if (configs.length === 0) return null;
  const TOP_N = 6;
  const sortedC = [...configs].sort((a, b) => (b.bestRank ?? b.bestScore) - (a.bestRank ?? a.bestScore));
  const topKeys = new Set(sortedC.slice(0, TOP_N).map((c) => c.configKey));
  for (const c of configs) {
    if (!topKeys.has(c.configKey)) {
      for (const cat of c.categories) cat.profiles = undefined;
    }
  }
  const bestCfg = configs.reduce((a, b) => ((a.bestRank ?? a.bestScore) > (b.bestRank ?? b.bestScore) ? a : b));
  const partsK = bestCfg.configKey.split("_").map(Number);
  const [bKLen, bSK, bSD, bOS, bOB] = partsK;
  const { k: bestK, d: bestD } = Kt(wkHighs!, wkLows!, wkCloses_!, bKLen, bSK, bSD);
  const lastK = bestK[bestK.length - 1];
  const prevK = bestK[bestK.length - 2] ?? null;
  const currentValue = lastK !== null ? Math.round(lastK * 10) / 10 : null;

  let currentSignal = "None";
  if (lastK !== null) {
    if (lastK <= bOS) currentSignal = "Oversold";
    else if (lastK >= bOB) currentSignal = "Overbought";
    else currentSignal = "Neutral";
    if (prevK !== null) {
      if (stochSignalMode === "cross_out_of_band") {
        if (prevK <= bOS && lastK > bOS) currentSignal = "→ Exit OS";
        else if (prevK >= bOB && lastK < bOB) currentSignal = "→ Exit OB";
      } else {
        const lastD = bestD[bestD.length - 1];
        const prevD = bestD[bestD.length - 2] ?? null;
        if (lastD !== null && prevD !== null) {
          if (prevK <= prevD && lastK > lastD && lastK <= bOS && lastD <= bOS) currentSignal = "→ K×D Buy";
          else if (prevK >= prevD && lastK < lastD && lastK >= bOB && lastD >= bOB) currentSignal = "→ K×D Sell";
        }
      }
    }
  }

  return { configs, bestCfg, currentSignal, currentValue, weeklyObj, dailyCloses, firing };
}

// ── EWO: the kernels are lib/workerPool's (runEwoDailyScan, runEwoCoarseScan); these build what the page sends them ──

/** The sweep's settings as the kernels take them. `barsPerDay` only on the daily kernel's hourly runs. */
export function ewoParamsOf(s: OscRunSettings, grid: EwoGrid, daily: boolean) {
  return {
    ...(daily && s.hourly ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
    ewoFast: grid.fast,
    ewoSlow: grid.slow,
    ewoThresholdPct: grid.thr,
    targetReturn: s.targetReturn,
    returnMode: s.returnMode,
    bandMin: s.bandMin,
    bandMax: s.bandMax,
    minHold: s.minHold,
  };
}

/** Which kernel a frequency runs on: the daily one (daily and hourly bars), else the coarse one. */
export const ewoIsDaily = (s: OscRunSettings): boolean => s.frequency === "daily" || s.hourly;

/** One name's EWO task, as the page hands it to its worker: the daily kernel's ("run") or the coarse one's
 *  ("coarse": weekly or monthly bars, or those projected onto daily). */
export function ewoTaskOf(label: string, name: string, priceData: OscPriceData, s: OscRunSettings, grid: EwoGrid): (EwoTask | EwoCoarseTask) & { type: "run" | "coarse" } {
  const px = priceData.priceCloses ? { priceCloses: priceData.priceCloses } : {};
  if (ewoIsDaily(s)) {
    return { type: "run", ticker: label, name, closes: priceData.closes, highs: priceData.highs, lows: priceData.lows, ...px, params: ewoParamsOf(s, grid, true) } as any;
  }
  const variant = s.frequency.endsWith("_on_daily") ? "wod" : "period";
  const mode = s.frequency.startsWith("monthly") ? "monthly" : "weekly";
  return { type: "coarse", variant, mode, ticker: label, name, closes: priceData.closes, highs: priceData.highs, lows: priceData.lows, dates: priceData.priceDates, ...px, params: ewoParamsOf(s, grid, false) } as any;
}
