// MA Crossover optimizer kernel — extracted from MACrossoverOptimizer.tsx so
// the MA-combo sweep can run in a Web Worker (workers/maSweep.worker.ts) with
// the same function doubling as the main-thread fallback. Pure compute.
import { computeForwardProfile, summarizeSignals, computeCompositeScore } from "@/lib/forwardReturns";
import type { ForwardReturnProfile, ReturnBand } from "@/lib/forwardReturns";
import { mapWeeklyIndexToDaily } from "@/lib/weeklyDownsample";
import { yieldMain } from "@/lib/yieldMain";
import {
  smaSeries, emaSeries, hmaSeries, wmaSeries, kamaSeries, framaSeries, t3Series, almaSeries, lsmaSeries, slsmaSeries,
  computeMaByType, type MaType, type MaOptions,
} from "@/lib/maEngine";

// ── Slope/Curvature signal families ──

export const FAMILY_SIGNALS: Record<string, string[]> = {
  price_cross: ["price_above", "price_below"],
  slope: ["slope_up", "slope_down"],
  curvature: ["accel_up", "accel_down"],
  all: ["price_above", "price_below", "slope_up", "slope_down", "accel_up", "accel_down"],
};

export const SLOPE_SIGNAL_META: Record<
  string,
  { label: string; shortLabel: string; description: string; direction: "buy" | "sell"; family: string }
> = {
  price_above: {
    label: "Price Cross Above",
    shortLabel: "Px↑MA",
    description: "Price crosses above MA from below — bullish breakout",
    direction: "buy",
    family: "price_cross",
  },
  price_below: {
    label: "Price Cross Below",
    shortLabel: "Px↓MA",
    description: "Price crosses below MA from above — bearish breakdown",
    direction: "sell",
    family: "price_cross",
  },
  slope_up: {
    label: "MA Slope Turn Up",
    shortLabel: "Slp↑",
    description: "MA slope turns positive — trend re-acceleration",
    direction: "buy",
    family: "slope",
  },
  slope_down: {
    label: "MA Slope Turn Down",
    shortLabel: "Slp↓",
    description: "MA slope turns negative — trend rollover",
    direction: "sell",
    family: "slope",
  },
  accel_up: {
    label: "MA Curvature Turn Up",
    shortLabel: "Crv↑",
    description: "MA curvature crosses above 0 — slope accelerating up",
    direction: "buy",
    family: "curvature",
  },
  accel_down: {
    label: "MA Curvature Turn Down",
    shortLabel: "Crv↓",
    description: "MA curvature crosses below 0 — slope decelerating",
    direction: "sell",
    family: "curvature",
  },
};

// ── Slope/curvature math helpers ──

export function rocSeries(arr: (number | null)[], lookback: number): number[] {
  const n = arr.length;
  const out = new Array(n).fill(NaN);
  if (lookback < 1) return out;
  for (let i = lookback; i < n; i++) {
    const x = arr[i];
    const y = arr[i - lookback];
    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) || y === 0) continue;
    out[i] = (x as number) / (y as number) - 1;
  }
  return out;
}

export function diffSeries(arr: number[]): number[] {
  const n = arr.length;
  const out = new Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const x = arr[i];
    const y = arr[i - 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[i] = x - y;
  }
  return out;
}

export function findZeroCrossings(arr: number[], dir: "up" | "down"): number[] {
  const out: number[] = [];
  let prev = NaN;
  let gap = 0;
  const maxGap = 5;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) {
      gap += 1;
      if (gap > maxGap) prev = NaN;
      continue;
    }
    gap = 0;
    if (
      Number.isFinite(prev) &&
      ((dir === "up" && prev <= 0 && v > 0) || (dir === "down" && prev >= 0 && v < 0))
    )
      out.push(i);
    prev = v;
  }
  return out;
}

export function detectSlopeCurvatureSignals(
  prices: number[],
  ma: (number | null)[],
  slopeLookback: number,
  signals: string[],
  startIdx: number
): Record<string, number[]> {
  const out: Record<string, number[]> = {
    price_above: [],
    price_below: [],
    slope_up: [],
    slope_down: [],
    accel_up: [],
    accel_down: [],
  };
  const wantAbove = signals.includes("price_above");
  const wantBelow = signals.includes("price_below");
  if (wantAbove || wantBelow) {
    let prevAbove: boolean | null = null;
    for (let i = startIdx; i < prices.length; i++) {
      if (ma[i] === null) continue;
      const m = ma[i] as number;
      const above: boolean = prices[i] > m ? true : prices[i] < m ? false : prevAbove ?? true;
      if (prevAbove !== null && above !== prevAbove) {
        if (above && wantAbove) out.price_above.push(i);
        else if (!above && wantBelow) out.price_below.push(i);
      }
      prevAbove = above;
    }
  }
  const wantSlope = signals.includes("slope_up") || signals.includes("slope_down");
  const wantCurv = signals.includes("accel_up") || signals.includes("accel_down");
  if (wantSlope || wantCurv) {
    const slope = rocSeries(ma, slopeLookback);
    if (wantSlope) {
      const ups = findZeroCrossings(slope, "up");
      const downs = findZeroCrossings(slope, "down");
      for (const i of ups) if (i >= startIdx && signals.includes("slope_up")) out.slope_up.push(i);
      for (const i of downs) if (i >= startIdx && signals.includes("slope_down")) out.slope_down.push(i);
    }
    if (wantCurv) {
      const curv = diffSeries(slope);
      const ups = findZeroCrossings(curv, "up");
      const downs = findZeroCrossings(curv, "down");
      for (const i of ups) if (i >= startIdx && signals.includes("accel_up")) out.accel_up.push(i);
      for (const i of downs) if (i >= startIdx && signals.includes("accel_down")) out.accel_down.push(i);
    }
  }
  return out;
}

// ── Indicator source transforms ──

export function rocTransform(arr: number[], lookback: number): number[] {
  const n = arr.length;
  const out = new Array(n).fill(NaN);
  if (lookback < 1) return out;
  for (let i = lookback; i < n; i++) {
    const x = arr[i];
    const y = arr[i - lookback];
    if (!Number.isFinite(x) || !Number.isFinite(y) || y === 0) continue;
    out[i] = x / y - 1;
  }
  return out;
}

export function rsiTransform(arr: number[], period: number): number[] {
  const n = arr.length;
  const out = new Array(n).fill(NaN);
  if (period < 1 || n < period + 1) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = arr[i] - arr[i - 1];
    if (Number.isFinite(d)) {
      if (d > 0) gain += d;
      else loss += -d;
    }
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < n; i++) {
    const d = arr[i] - arr[i - 1];
    if (!Number.isFinite(d)) {
      out[i] = out[i - 1];
      continue;
    }
    const up = d > 0 ? d : 0;
    const dn = d < 0 ? -d : 0;
    gain = (gain * (period - 1) + up) / period;
    loss = (loss * (period - 1) + dn) / period;
    out[i] = loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function momentumTransform(arr: number[], period: number): number[] {
  const n = arr.length;
  const out = new Array(n).fill(NaN);
  if (period < 1) return out;
  for (let i = period; i < n; i++) {
    const x = arr[i];
    const y = arr[i - period];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[i] = x - y;
  }
  return out;
}

export interface IndicatorSpec {
  kind: string;
  period?: number;
}

export function applyIndicator(arr: number[], spec: IndicatorSpec): number[] {
  if (spec.kind === "price") return arr.slice();
  const p = spec.period ?? 14;
  return spec.kind === "roc"
    ? rocTransform(arr, p)
    : spec.kind === "rsi"
    ? rsiTransform(arr, p)
    : spec.kind === "momentum"
    ? momentumTransform(arr, p)
    : arr.slice();
}

export function indicatorLabel(spec: IndicatorSpec): string {
  if (spec.kind === "price") return "Price";
  const p = spec.period ?? 14;
  return spec.kind === "roc"
    ? `ROC(${p})`
    : spec.kind === "rsi"
    ? `RSI(${p})`
    : spec.kind === "momentum"
    ? `Momentum(${p})`
    : "Price";
}

export function indicatorShortLabel(spec: IndicatorSpec): string {
  if (spec.kind === "price") return "Px";
  const p = spec.period ?? 14;
  return spec.kind === "roc"
    ? `ROC${p}`
    : spec.kind === "rsi"
    ? `RSI${p}`
    : spec.kind === "momentum"
    ? `MOM${p}`
    : "Px";
}

export function indicatorBurn(spec: IndicatorSpec): number {
  return spec.kind === "price" ? 0 : spec.period ?? 14;
}

// ── MA types & metadata ──

export const MA_TYPES = ["SMA", "EMA", "HMA", "WMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"] as const;

export const FAMILY_LABELS: Record<string, string> = {
  price_cross: "Price Cross",
  slope: "Slope",
  curvature: "Curvature",
  all: "All",
};

export const FAMILY_DESCRIPTIONS: Record<string, string> = {
  price_cross: "Price crosses above/below the MA",
  slope: "MA slope flips sign — trend turns up or down",
  curvature: "MA curvature flips sign — slope accelerates / decelerates",
  all: "All six signals: price-cross + slope + curvature",
};

export interface ComboLeg {
  kind: "price_cross" | "ma_cross";
  maType: string;
  slowMaType?: string;
  fastPeriod: number;
  slowPeriod: number;
  polarity: "above" | "below";
}

export function legSlowMaType(leg: ComboLeg): string {
  return leg.slowMaType ?? leg.maType;
}

export const CROSSOVER_DEFS: Record<string, { label: string; description: string }> = {
  golden_cross: {
    label: "Golden Cross",
    description: "Fast MA crosses above slow MA — bullish trend change",
  },
  death_cross: {
    label: "Death Cross",
    description: "Fast MA crosses below slow MA — bearish trend change",
  },
};

export const PRICE_CROSS_DEFS: Record<string, { label: string; description: string }> = {
  price_above: {
    label: "Price Cross Above",
    description: "Price crosses above MA from below — bullish breakout",
  },
  price_below: {
    label: "Price Cross Below",
    description: "Price crosses below MA from above — bearish breakdown",
  },
};

export const COMBO_DEFS: Record<string, { label: string; description: string }> = {
  combo_bull: {
    label: "Combo Bull",
    description: "Both legs flipped to true together — confluence entry",
  },
  combo_bear: {
    label: "Combo Bear",
    description: "At least one leg dropped — confluence broken",
  },
};

// ── Three-MA signal types ("Px > 3 MAs" and "MA Stack") ──
// One MA type per config (all three lines share it): mixing types across three
// lines would be 12³ type combos per period triple, too heavy to sweep per name.
export const TRIPLE_PERIODS: [number, number, number][] = [
  [5, 20, 50], [10, 20, 50], [10, 50, 100], [10, 50, 200],
  [20, 50, 100], [20, 50, 200], [20, 100, 200], [50, 100, 200],
];

export const TRIPLE_DEFS: Record<string, { label: string; description: string }> = {
  px3_bull: { label: "Price > 3 MAs", description: "Price closes above all three MAs (it wasn't above all three the bar before)" },
  px3_bear: { label: "Price < 3 MAs", description: "Price closes below all three MAs (it wasn't below all three the bar before)" },
  stack_bull: { label: "Bullish MA Stack", description: "Fast > mid > slow MA lines up (the +Px variant also needs price above all three)" },
  stack_bear: { label: "Bearish MA Stack", description: "Fast < mid < slow MA lines up (the +Px variant also needs price below all three)" },
};

/** Three-MA state on one bar: 1 = bullish, -1 = bearish, 0 = neither, null =
 *  an MA isn't ready. "triple_price": price vs all three MAs. "ma_stack": the
 *  order fast > mid > slow (or the reverse), optionally with price beyond all three. */
export function tripleStateAt(
  signalType: string, withPrice: boolean, px: number,
  a: number | null, b: number | null, c: number | null,
): 1 | -1 | 0 | null {
  if (a === null || b === null || c === null || !Number.isFinite(px)) return null;
  const hi = Math.max(a, b, c), lo = Math.min(a, b, c);
  if (signalType === "triple_price") return px > hi ? 1 : px < lo ? -1 : 0;
  if (a > b && b > c) return !withPrice || px > hi ? 1 : 0;
  if (a < b && b < c) return !withPrice || px < lo ? -1 : 0;
  return 0;
}

export function tripleConfigLabel(signalType: string, maType: string, p: [number, number, number], withPrice: boolean): string {
  // Side-neutral: each config is scored for BOTH long and short.
  return signalType === "triple_price"
    ? `Px vs ${maType} ${p[0]}/${p[1]}/${p[2]}`
    : `${maType} ${p[0]}/${p[1]}/${p[2]} stack${withPrice ? " +Px" : ""}`;
}

export const FAST_PERIODS = [10, 20, 50];
export const SLOW_PERIODS = [50, 100, 200];
export const PRICE_CROSS_PERIODS = Array.from({ length: 100 }, (_, i) => (i + 1) * 2);

// ── MA computation ──
// ONE engine: every moving average the sweep uses is lib/maEngine's (the chart /
// indicator engine). The two implementations were proven bit-identical for all
// 12 types × periods × option sets before the merge (scripts/test-ma-engines.ts,
// 2026-10-30); the names below are kept for the sweep's callers.

export const computeSMA = smaSeries;
export const computeEMA = emaSeries;
export const computeHMA = hmaSeries;
export const computeWMA = wmaSeries;
export const computeKAMA = kamaSeries;
export const computeFRAMA = framaSeries;
export const computeT3 = t3Series;
export const computeALMA = almaSeries;
export const linregMA = lsmaSeries;
export const computeLSMA = lsmaSeries;
export const computeSLSMA = slsmaSeries;

export type MaOpts = MaOptions;

/** (prices, period, type, opts) → MA series; an unknown type falls through to FRAMA, as before. */
export function computeMA(prices: number[], period: number, type: string, opts?: MaOpts): (number | null)[] {
  return computeMaByType(prices, period, ((MA_TYPES as readonly string[]).includes(type) ? type : "FRAMA") as MaType, opts);
}

export function legLabel(leg: ComboLeg): string {
  const op = leg.polarity === "above" ? ">" : "<";
  return leg.kind === "price_cross"
    ? `Px ${op} ${leg.maType}${leg.fastPeriod}`
    : `${leg.maType}${leg.fastPeriod} ${op} ${legSlowMaType(leg)}${leg.slowPeriod}`;
}

export function maBurnFactor(type: string): number {
  return type === "SLSMA" ? 2 : 1.25;
}

export function legBurnIn(leg: ComboLeg): number {
  const fast = leg.fastPeriod;
  const slow = leg.kind === "price_cross" ? 0 : leg.slowPeriod;
  const maxP = Math.max(fast, slow);
  const factor = Math.max(maBurnFactor(leg.maType), maBurnFactor(legSlowMaType(leg)));
  return Math.ceil(maxP * factor) + Math.ceil(Math.sqrt(maxP));
}

// ── Per-ticker sweep (the block the page used to run inline) ──

export interface MaSweepPayload {
  scopeTypes: string[];
  signalType: string;
  signalFamily: string;
  frequency: string;
  weekly: any;
  baseSeries: number[];
  sigPrices: number[];
  workClose: number[];
  workHigh: number[];
  workLow: number[];
  wodWeekly: any;
  wodHighLow: any;
  framaFC: number;
  framaSC: number;
  t3Vf: number;
  almaOffset: number;
  almaSigma: number;
  slopeLookback: number;
  indicatorSource: string;
  indicatorSourcePeriod: number;
  maType: string;
  legA: ComboLeg;
  legB: ComboLeg;
  returnMode: string;
  bandMin: number;
  bandMax: number;
  targetReturn: number;
  minHold: number;
  benchmark: number[] | null;
  barMultiplier: number;
  /** Metric runs (docs/metric-expansion-plan.md M5): the traded PRICE on baseSeries' daily
   *  axis. Forward returns / hit rates read it; absent = baseSeries (price runs unchanged). */
  priceCloses?: number[] | null;
}

export interface MaSweepResult {
  configs: any[];
  bestCategoryKey: string;
  bestScore: number;
  currentSignal: string;
  currentSignalByConfig: Record<string, string>;
  currentValueByConfig: Record<string, number>;
  currentDetailByConfig: Record<string, any>;
}

export async function runMaSweep(pl: MaSweepPayload): Promise<MaSweepResult | null> {
  const { scopeTypes, signalType, signalFamily, frequency, weekly, baseSeries: signalBase, sigPrices,
    workClose, workHigh, workLow, wodWeekly, wodHighLow, framaFC, framaSC, t3Vf,
    almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
    maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold,
    benchmark, barMultiplier } = pl;
  // Outcome base: price (metric runs) or the old baseSeries — only computeForwardProfile reads it.
  const baseSeries = pl.priceCloses ?? signalBase;
  const mapHit = (i: number) => (weekly ? mapWeeklyIndexToDaily(weekly, i) : i);
    const configs: any[] = [];
    const maForWork = (type: string, period: number): (number | null)[] => {
      if (frequency.endsWith("_on_daily") && wodWeekly) {
        const weeklyMa = computeMA(wodWeekly.prices, period, type, {
          highs: wodHighLow?.highs,
          lows: wodHighLow?.lows,
          framaFC,
          framaSC,
          t3VolumeFactor: t3Vf,
          almaOffset,
          almaSigma,
        });
        const projected: (number | null)[] = new Array(workClose.length).fill(null);
        const wi = wodWeekly.weekIndex;
        let k = -1;
        for (let a = 0; a < workClose.length; a++) {
          while (k + 1 < wi.length && wi[k + 1] <= a) k++;
          if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
        }
        return projected;
      }
      return computeMA(workClose, period, type, {
        highs: workHigh,
        lows: workLow,
        framaFC,
        framaSC,
        t3VolumeFactor: t3Vf,
        almaOffset,
        almaSigma,
      });
    };
    const burnIn = (p: number) =>
      frequency.endsWith("_on_daily")
        ? Math.max(p * (frequency === "monthly_on_daily" ? 21 : 5), 21) + 126
        : frequency === "weekly" || frequency === "monthly"
        ? p + Math.ceil(126 / barMultiplier)
        : p + 126;
    const activeBand: ReturnBand | null = returnMode === "band" ? { minReturn: bandMin, maxReturn: bandMax } : null;

    if (signalType === "crossover") {
      const cache = new Map<string, (number | null)[]>();
      const ma = (type: string, period: number) => {
        const key = `${type}-${period}`;
        let v = cache.get(key);
        if (!v) {
          v = maForWork(type, period);
          cache.set(key, v);
        }
        return v;
      };
      for (const fastType of scopeTypes) {
        await yieldMain(); // fallback responsiveness; cheap in a worker
        for (const slowType of scopeTypes)
          for (const fast of FAST_PERIODS)
            for (const slow of SLOW_PERIODS) {
              if (fast >= slow) continue;
              const fastMA = ma(fastType, fast);
              const slowMA = ma(slowType, slow);
              const profiles: Record<string, ForwardReturnProfile[]> = { golden_cross: [], death_cross: [] };
              let prevAbove: boolean | null = null;
              let holdUntil = -1;
              const start = burnIn(slow);
              for (let i = start; i < sigPrices.length; i++) {
                if (fastMA[i] === null || slowMA[i] === null) continue;
                const above = (fastMA[i] as number) > (slowMA[i] as number);
                if (prevAbove !== null && above !== prevAbove && i >= holdUntil) {
                  const cat = above ? "golden_cross" : "death_cross";
                  const dir = above ? "buy" : "sell";
                  const hi = mapHit(i);
                  if (hi >= 0)
                    profiles[cat].push(
                      computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark)
                    );
                  if (minHold > 0) holdUntil = i + minHold;
                }
                prevAbove = above;
              }
              const cats: any[] = [];
              for (const [cat, profs] of Object.entries(profiles)) {
                const dir: "buy" | "sell" = cat === "golden_cross" ? "buy" : "sell";
                const useBand = returnMode === "band";
                const summary = summarizeSignals(profs, dir);
                const composite = computeCompositeScore(summary, dir, useBand);
                cats.push({
                  category: cat,
                  label: CROSSOVER_DEFS[cat].label,
                  description: CROSSOVER_DEFS[cat].description,
                  summary,
                  composite,
                  profiles: profs,
                });
              }
              const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
              const same = fastType === slowType;
              configs.push({
                config: { signalType: "crossover", maType: fastType, slowMaType: slowType, fastPeriod: fast, slowPeriod: slow },
                configLabel: same ? `${fastType} ${fast}/${slow}` : `${fastType}${fast}/${slowType}${slow}`,
                categories: cats,
                bestCategory: best.category,
                bestScore: best.composite.score,
              });
            }
      }
    } else if (signalType === "price_cross") {
      const cache = new Map<string, (number | null)[]>();
      const ma = (type: string, period: number) => {
        const key = `${type}-${period}`;
        let v = cache.get(key);
        if (!v) {
          v = maForWork(type, period);
          cache.set(key, v);
        }
        return v;
      };
      for (const type of scopeTypes) {
        await yieldMain(); // fallback responsiveness; cheap in a worker
        for (const period of PRICE_CROSS_PERIODS) {
          const maArr = ma(type, period);
          const profiles: Record<string, ForwardReturnProfile[]> = { price_above: [], price_below: [] };
          let prevAbove: boolean | null = null;
          let holdUntil = -1;
          const start = burnIn(period);
          for (let i = start; i < sigPrices.length; i++) {
            if (maArr[i] === null) continue;
            const above = sigPrices[i] > (maArr[i] as number);
            if (prevAbove !== null && above !== prevAbove && i >= holdUntil) {
              const cat = above ? "price_above" : "price_below";
              const dir = above ? "buy" : "sell";
              const hi = mapHit(i);
              if (hi >= 0)
                profiles[cat].push(
                  computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark)
                );
              if (minHold > 0) holdUntil = i + minHold;
            }
            prevAbove = above;
          }
          const cats: any[] = [];
          for (const [cat, profs] of Object.entries(profiles)) {
            const dir: "buy" | "sell" = cat === "price_above" ? "buy" : "sell";
            const useBand = returnMode === "band";
            const summary = summarizeSignals(profs, dir);
            const composite = computeCompositeScore(summary, dir, useBand);
            cats.push({
              category: cat,
              label: PRICE_CROSS_DEFS[cat].label,
              description: PRICE_CROSS_DEFS[cat].description,
              summary,
              composite,
              profiles: profs,
            });
          }
          const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
          configs.push({
            config: { signalType: "price_cross", maType: type, fastPeriod: period, slowPeriod: 0 },
            configLabel: `Price × ${type} ${period}`,
            categories: cats,
            bestCategory: best.category,
            bestScore: best.composite.score,
          });
        }
      }
    } else if (signalType === "combo") {
      const legState = (leg: ComboLeg): (boolean | null)[] => {
        const out: (boolean | null)[] = new Array(sigPrices.length).fill(null);
        const fastMA = maForWork(leg.maType, leg.fastPeriod);
        if (leg.kind === "price_cross")
          for (let i = 0; i < sigPrices.length; i++) {
            if (fastMA[i] === null) continue;
            const above = sigPrices[i] > (fastMA[i] as number);
            out[i] = leg.polarity === "above" ? above : !above;
          }
        else {
          const slowMA = maForWork(legSlowMaType(leg), leg.slowPeriod);
          for (let i = 0; i < sigPrices.length; i++) {
            if (fastMA[i] === null || slowMA[i] === null) continue;
            const above = (fastMA[i] as number) > (slowMA[i] as number);
            out[i] = leg.polarity === "above" ? above : !above;
          }
        }
        return out;
      };
      const aState = legState(legA);
      const bState = legState(legB);
      const profiles: Record<string, ForwardReturnProfile[]> = { combo_bull: [], combo_bear: [] };
      let prevOn: boolean | null = null;
      let holdUntil = -1;
      const start = Math.max(burnIn(legBurnIn(legA)), burnIn(legBurnIn(legB)));
      for (let i = start; i < sigPrices.length; i++) {
        const a = aState[i];
        const b = bState[i];
        if (a === null || b === null) continue;
        const on = a && b;
        if (prevOn !== null && on !== prevOn && i >= holdUntil) {
          const cat = on ? "combo_bull" : "combo_bear";
          const dir = on ? "buy" : "sell";
          const hi = mapHit(i);
          if (hi >= 0)
            profiles[cat].push(
              computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark)
            );
          if (minHold > 0) holdUntil = i + minHold;
        }
        prevOn = on;
      }
      const cats: any[] = [];
      for (const [cat, profs] of Object.entries(profiles)) {
        const dir: "buy" | "sell" = cat === "combo_bull" ? "buy" : "sell";
        const useBand = returnMode === "band";
        const summary = summarizeSignals(profs, dir);
        const composite = computeCompositeScore(summary, dir, useBand);
        cats.push({
          category: cat,
          label: COMBO_DEFS[cat].label,
          description: COMBO_DEFS[cat].description,
          summary,
          composite,
          profiles: profs,
        });
      }
      const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
      configs.push({
        config: { signalType: "combo", maType, fastPeriod: 0, slowPeriod: 0, legA, legB },
        configLabel: `${legLabel(legA)} ∧ ${legLabel(legB)}`,
        categories: cats,
        bestCategory: best.category,
        bestScore: best.composite.score,
      });
    } else if (signalType === "triple_price" || signalType === "ma_stack") {
      const cache = new Map<string, (number | null)[]>();
      const ma = (type: string, period: number) => {
        const key = `${type}-${period}`;
        let v = cache.get(key);
        if (!v) { v = maForWork(type, period); cache.set(key, v); }
        return v;
      };
      const isStack = signalType === "ma_stack";
      const bullCat = isStack ? "stack_bull" : "px3_bull";
      const bearCat = isStack ? "stack_bear" : "px3_bear";
      const variants = isStack ? [false, true] : [false];
      for (const t of scopeTypes) {
        await yieldMain();
        for (const trip of TRIPLE_PERIODS)
          for (const withPrice of variants) {
            const A = ma(t, trip[0]), B = ma(t, trip[1]), C = ma(t, trip[2]);
            const profiles: Record<string, ForwardReturnProfile[]> = { [bullCat]: [], [bearCat]: [] };
            let prev: number | null = null;
            let holdUntil = -1;
            for (let i = burnIn(trip[2]); i < sigPrices.length; i++) {
              const st = tripleStateAt(signalType, withPrice, sigPrices[i], A[i], B[i], C[i]);
              if (st === null) continue;
              // An entry = the state turning bullish / bearish (not merely leaving it).
              if (prev !== null && st !== prev && st !== 0 && i >= holdUntil) {
                const cat = st === 1 ? bullCat : bearCat;
                const dir = st === 1 ? "buy" : "sell";
                const hi = mapHit(i);
                if (hi >= 0) profiles[cat].push(computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark));
                if (minHold > 0) holdUntil = i + minHold;
              }
              prev = st;
            }
            const cats: any[] = [];
            for (const [cat, profs] of Object.entries(profiles)) {
              const dir: "buy" | "sell" = cat === bullCat ? "buy" : "sell";
              const summary = summarizeSignals(profs, dir);
              const composite = computeCompositeScore(summary, dir, returnMode === "band");
              cats.push({ category: cat, label: TRIPLE_DEFS[cat].label, description: TRIPLE_DEFS[cat].description, summary, composite, profiles: profs });
            }
            const best = cats.reduce((x, y) => (x.composite.score > y.composite.score ? x : y), cats[0]);
            configs.push({
              config: { signalType, maType: t, slowMaType: t, fastPeriod: trip[0], midPeriod: trip[1], slowPeriod: trip[2], withPrice },
              configLabel: tripleConfigLabel(signalType, t, trip, withPrice),
              categories: cats,
              bestCategory: best.category,
              bestScore: best.composite.score,
            });
          }
      }
    } else if (signalType === "slope_curvature") {
      const cache = new Map<string, (number | null)[]>();
      const ma = (type: string, period: number) => {
        const key = `${type}-${period}`;
        let v = cache.get(key);
        if (!v) {
          v = maForWork(type, period);
          cache.set(key, v);
        }
        return v;
      };
      const famSignals = FAMILY_SIGNALS[signalFamily];
      for (const type of scopeTypes) {
        await yieldMain(); // fallback responsiveness; cheap in a worker
        for (const period of PRICE_CROSS_PERIODS) {
          const maArr = ma(type, period);
          const start = burnIn(period);
          if (sigPrices.length <= start + 5) continue;
          const detected = detectSlopeCurvatureSignals(sigPrices, maArr, slopeLookback, famSignals, start);
          const cats: any[] = [];
          let total = 0;
          for (const sig of famSignals) {
            const dir = SLOPE_SIGNAL_META[sig].direction;
            const profs: ForwardReturnProfile[] = [];
            let lastIdx = -1;
            for (const idx of detected[sig]) {
              if (minHold > 0 && lastIdx >= 0 && idx < lastIdx + minHold) continue;
              const hi = mapHit(idx);
              if (hi >= 0)
                profs.push(computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark));
              lastIdx = idx;
            }
            const useBand = returnMode === "band";
            const summary = summarizeSignals(profs, dir);
            const composite = computeCompositeScore(summary, dir, useBand);
            total += summary.count;
            cats.push({
              category: sig,
              label: SLOPE_SIGNAL_META[sig].label,
              description: SLOPE_SIGNAL_META[sig].description,
              summary,
              composite,
              profiles: profs,
            });
          }
          if (total < 3) continue;
          const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
          configs.push({
            config: { signalType: "slope_curvature", maType: type, fastPeriod: period, slowPeriod: 0 },
            configLabel: `${type}(${period}) ${FAMILY_LABELS[signalFamily]}`,
            categories: cats,
            bestCategory: best.category,
            bestScore: best.composite.score,
          });
        }
      }
    } else {
      const spec: IndicatorSpec = { kind: indicatorSource, period: indicatorSourcePeriod };
      const indSeries = applyIndicator(workClose, spec);
      const wodInd = frequency.endsWith("_on_daily") && wodWeekly ? applyIndicator(wodWeekly.prices, spec) : null;
      const indMA = (type: string, period: number): (number | null)[] => {
        if (frequency.endsWith("_on_daily") && wodWeekly && wodInd) {
          const weeklyMa = computeMA(wodInd, period, type, {
            framaFC,
            framaSC,
            t3VolumeFactor: t3Vf,
            almaOffset,
            almaSigma,
          });
          const projected: (number | null)[] = new Array(workClose.length).fill(null);
          const wi = wodWeekly.weekIndex;
          let k = -1;
          for (let a = 0; a < workClose.length; a++) {
            while (k + 1 < wi.length && wi[k + 1] <= a) k++;
            if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
          }
          return projected;
        }
        return computeMA(indSeries, period, type, {
          framaFC,
          framaSC,
          t3VolumeFactor: t3Vf,
          almaOffset,
          almaSigma,
        });
      };
      const burn = indicatorBurn(spec);
      const cache = new Map<string, (number | null)[]>();
      const ma = (type: string, period: number) => {
        const key = `${type}-${period}`;
        let v = cache.get(key);
        if (!v) {
          v = indMA(type, period);
          cache.set(key, v);
        }
        return v;
      };
      const famSignals = FAMILY_SIGNALS[signalFamily];
      const indLabel = indicatorLabel(spec);
      for (const type of scopeTypes) {
        await yieldMain(); // fallback responsiveness; cheap in a worker
        for (const period of PRICE_CROSS_PERIODS) {
          const maArr = ma(type, period);
          const start = burnIn(period) + burn;
          if (workClose.length <= start + 5) continue;
          const detected = detectSlopeCurvatureSignals(indSeries, maArr, slopeLookback, famSignals, start);
          const cats: any[] = [];
          let total = 0;
          for (const sig of famSignals) {
            const dir = SLOPE_SIGNAL_META[sig].direction;
            const profs: ForwardReturnProfile[] = [];
            let lastIdx = -1;
            for (const idx of detected[sig]) {
              if (minHold > 0 && lastIdx >= 0 && idx < lastIdx + minHold) continue;
              const hi = mapHit(idx);
              if (hi >= 0)
                profs.push(computeForwardProfile(baseSeries, hi, targetReturn, dir, activeBand, minHold, benchmark));
              lastIdx = idx;
            }
            const useBand = returnMode === "band";
            const summary = summarizeSignals(profs, dir);
            const composite = computeCompositeScore(summary, dir, useBand);
            total += summary.count;
            cats.push({
              category: sig,
              label: SLOPE_SIGNAL_META[sig].label,
              description: SLOPE_SIGNAL_META[sig].description,
              summary,
              composite,
              profiles: profs,
            });
          }
          if (total < 3) continue;
          const best = cats.reduce((a, b) => (a.composite.score > b.composite.score ? a : b), cats[0]);
          configs.push({
            config: { signalType: "indicator_cross", maType: type, fastPeriod: period, slowPeriod: 0 },
            configLabel: `${indLabel} × ${type}${period} ${FAMILY_LABELS[signalFamily]}`,
            categories: cats,
            bestCategory: best.category,
            bestScore: best.composite.score,
          });
        }
      }
    }

    if (configs.length === 0) return null;
    const bestConfig = configs.reduce((a, b) => (a.bestScore > b.bestScore ? a : b));
    const currentSignalByConfig: Record<string, string> = {};
    const currentValueByConfig: Record<string, number> = {};
    const currentDetailByConfig: Record<string, any> = {};
    const last = sigPrices.length - 1;

    for (const cfg of configs) {
      let sig = "None";
      let value: number | null = null;
      if (signalType === "crossover") {
        const fastType = cfg.config.maType;
        const slowType = cfg.config.slowMaType ?? cfg.config.maType;
        const fastMA = maForWork(fastType, cfg.config.fastPeriod);
        const slowMA = maForWork(slowType, cfg.config.slowPeriod);
        if (fastMA[last] !== null && slowMA[last] !== null) {
          for (let i = last; i > Math.max(0, last - 63); i--) {
            if (fastMA[i] === null || slowMA[i] === null || fastMA[i - 1] === null || slowMA[i - 1] === null) continue;
            const nowAbove = (fastMA[i] as number) > (slowMA[i] as number);
            const prevAbove = (fastMA[i - 1] as number) > (slowMA[i - 1] as number);
            if (nowAbove !== prevAbove) {
              sig = nowAbove ? "Golden Cross" : "Death Cross";
              break;
            }
          }
          if (sig === "None") sig = (fastMA[last] as number) > (slowMA[last] as number) ? "Above (Bullish)" : "Below (Bearish)";
          if ((slowMA[last] as number) !== 0) value = (fastMA[last] as number) / (slowMA[last] as number) - 1;
          currentDetailByConfig[cfg.configLabel] = {
            price: sigPrices[last],
            fastMA: fastMA[last],
            slowMA: slowMA[last],
            fastType,
            slowType,
            fastPeriod: cfg.config.fastPeriod,
            slowPeriod: cfg.config.slowPeriod,
            freq: frequency,
          };
        }
      } else if (signalType === "price_cross") {
        const maArr = maForWork(cfg.config.maType, cfg.config.fastPeriod);
        if (maArr[last] !== null) {
          for (let i = last; i > Math.max(0, last - 21); i--) {
            if (maArr[i] === null || maArr[i - 1] === null) continue;
            const nowAbove = sigPrices[i] > (maArr[i] as number);
            const prevAbove = sigPrices[i - 1] > (maArr[i - 1] as number);
            if (nowAbove !== prevAbove) {
              sig = nowAbove ? "Price Cross Above" : "Price Cross Below";
              break;
            }
          }
          if (sig === "None") sig = sigPrices[last] > (maArr[last] as number) ? "Above MA" : "Below MA";
          if ((maArr[last] as number) !== 0) value = sigPrices[last] / (maArr[last] as number) - 1;
          currentDetailByConfig[cfg.configLabel] = {
            price: sigPrices[last],
            ma: maArr[last],
            maType: cfg.config.maType,
            fastPeriod: cfg.config.fastPeriod,
            freq: frequency,
          };
        }
      } else if (signalType === "combo") {
        const legState = (leg: ComboLeg): (boolean | null)[] => {
          const out: (boolean | null)[] = new Array(sigPrices.length).fill(null);
          const fastMA = maForWork(leg.maType, leg.fastPeriod);
          if (leg.kind === "price_cross")
            for (let i = 0; i < sigPrices.length; i++) {
              if (fastMA[i] === null) continue;
              const above = sigPrices[i] > (fastMA[i] as number);
              out[i] = leg.polarity === "above" ? above : !above;
            }
          else {
            const slowMA = maForWork(legSlowMaType(leg), leg.slowPeriod);
            for (let i = 0; i < sigPrices.length; i++) {
              if (fastMA[i] === null || slowMA[i] === null) continue;
              const above = (fastMA[i] as number) > (slowMA[i] as number);
              out[i] = leg.polarity === "above" ? above : !above;
            }
          }
          return out;
        };
        const aState = legState(legA);
        const bState = legState(legB);
        if (aState[last] !== null && bState[last] !== null) {
          const on = aState[last] && bState[last];
          for (let i = last; i > Math.max(0, last - 63); i--) {
            const a = aState[i];
            const b = bState[i];
            const pa = aState[i - 1];
            const pb = bState[i - 1];
            if (a === null || b === null || pa === null || pb === null) continue;
            const cur = a && b;
            if (cur !== (pa && pb)) {
              sig = cur ? "Combo Bull" : "Combo Bear";
              break;
            }
          }
          if (sig === "None") sig = on ? "Combo On" : "Combo Off";
        }
      } else if (signalType === "triple_price" || signalType === "ma_stack") {
        const t = cfg.config.maType;
        const A = maForWork(t, cfg.config.fastPeriod), B = maForWork(t, cfg.config.midPeriod), C = maForWork(t, cfg.config.slowPeriod);
        const stAt = (i: number) => tripleStateAt(signalType, !!cfg.config.withPrice, sigPrices[i], A[i], B[i], C[i]);
        const cur = stAt(last);
        const isStack = signalType === "ma_stack";
        if (cur !== null) {
          // "Fresh" = the CURRENT state was entered within the 63-bar window.
          if (cur !== 0)
            for (let i = last; i > Math.max(0, last - 63); i--) {
              const s = stAt(i), ps = stAt(i - 1);
              if (s === null || ps === null) continue;
              if (s !== cur) break;
              if (ps !== cur) {
                sig = isStack ? (cur === 1 ? "Bullish Stack Formed" : "Bearish Stack Formed") : (cur === 1 ? "Turned Above 3 MAs" : "Turned Below 3 MAs");
                break;
              }
            }
          if (sig === "None")
            sig = isStack ? (cur === 1 ? "Bullish Stack" : cur === -1 ? "Bearish Stack" : "No Stack")
              : (cur === 1 ? "Above All 3 MAs" : cur === -1 ? "Below All 3 MAs" : "Mixed (3 MAs)");
          const slowV = C[last] as number;
          if (slowV) value = isStack ? (A[last] as number) / slowV - 1 : sigPrices[last] / slowV - 1;
          currentDetailByConfig[cfg.configLabel] = {
            price: sigPrices[last], maType: t, fastMA: A[last], midMA: B[last], slowMA: C[last],
            fastPeriod: cfg.config.fastPeriod, midPeriod: cfg.config.midPeriod, slowPeriod: cfg.config.slowPeriod, freq: frequency,
          };
        }
      } else if (signalType === "slope_curvature") {
        const maArr = maForWork(cfg.config.maType, cfg.config.fastPeriod);
        if (maArr[last] !== null) {
          const fam = SLOPE_SIGNAL_META[cfg.bestCategory]?.family;
          currentDetailByConfig[cfg.configLabel] = {
            price: sigPrices[last],
            ma: maArr[last],
            maType: cfg.config.maType,
            fastPeriod: cfg.config.fastPeriod,
            freq: frequency,
          };
          if (fam === "price_cross") {
            sig = sigPrices[last] > (maArr[last] as number) ? "Above MA" : "Below MA";
            if ((maArr[last] as number) !== 0) value = sigPrices[last] / (maArr[last] as number) - 1;
          } else if (fam === "slope" && last > slopeLookback) {
            const s =
              maArr[last] !== null && maArr[last - slopeLookback] !== null && (maArr[last - slopeLookback] as number) !== 0
                ? (maArr[last] as number) / (maArr[last - slopeLookback] as number) - 1
                : NaN;
            sig = Number.isFinite(s) ? (s > 0 ? "Slope Up" : "Slope Down") : "None";
            if (Number.isFinite(s)) value = s;
          } else if (fam === "curvature" && last > slopeLookback + 1) {
            const s1 =
              maArr[last] !== null && maArr[last - slopeLookback] !== null && (maArr[last - slopeLookback] as number) !== 0
                ? (maArr[last] as number) / (maArr[last - slopeLookback] as number) - 1
                : NaN;
            const s2 =
              maArr[last - 1] !== null && maArr[last - 1 - slopeLookback] !== null && (maArr[last - 1 - slopeLookback] as number) !== 0
                ? (maArr[last - 1] as number) / (maArr[last - 1 - slopeLookback] as number) - 1
                : NaN;
            const c = Number.isFinite(s1) && Number.isFinite(s2) ? s1 - s2 : NaN;
            sig = Number.isFinite(c) ? (c > 0 ? "Curvature Up" : "Curvature Down") : "None";
            if (Number.isFinite(c)) value = c;
          }
        }
      } else {
        const spec: IndicatorSpec = { kind: indicatorSource, period: indicatorSourcePeriod };
        const indSeries = applyIndicator(sigPrices, spec);
        const wodInd = frequency.endsWith("_on_daily") && wodWeekly ? applyIndicator(wodWeekly.prices, spec) : null;
        const indMA = ((type: string, period: number): (number | null)[] => {
          if (frequency.endsWith("_on_daily") && wodWeekly && wodInd) {
            const weeklyMa = computeMA(wodInd, period, type, {
              framaFC,
              framaSC,
              t3VolumeFactor: t3Vf,
              almaOffset,
              almaSigma,
            });
            const projected: (number | null)[] = new Array(sigPrices.length).fill(null);
            const wi = wodWeekly.weekIndex;
            let k = -1;
            for (let a = 0; a < sigPrices.length; a++) {
              while (k + 1 < wi.length && wi[k + 1] <= a) k++;
              if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
            }
            return projected;
          }
          return computeMA(indSeries, period, type, {
            framaFC,
            framaSC,
            t3VolumeFactor: t3Vf,
            almaOffset,
            almaSigma,
          });
        })(cfg.config.maType, cfg.config.fastPeriod);
        const indVal = indSeries[last];
        if (Number.isFinite(indVal) && indMA[last] !== null) {
          const fam = SLOPE_SIGNAL_META[cfg.bestCategory]?.family;
          const sl = indicatorShortLabel(spec);
          currentDetailByConfig[cfg.configLabel] = {
            price: indVal,
            ma: indMA[last],
            maType: cfg.config.maType,
            fastPeriod: cfg.config.fastPeriod,
            freq: frequency,
          };
          if (fam === "price_cross") {
            sig = indVal > (indMA[last] as number) ? `${sl} Above MA` : `${sl} Below MA`;
            value = indVal - (indMA[last] as number);
          } else if (fam === "slope" && last > slopeLookback) {
            const d = indMA[last] !== null && indMA[last - slopeLookback] !== null ? (indMA[last] as number) - (indMA[last - slopeLookback] as number) : NaN;
            sig = Number.isFinite(d) ? (d > 0 ? "Slope Up" : "Slope Down") : "None";
            if (Number.isFinite(d)) value = d;
          } else if (fam === "curvature" && last > slopeLookback + 1) {
            const d1 = indMA[last] !== null && indMA[last - slopeLookback] !== null ? (indMA[last] as number) - (indMA[last - slopeLookback] as number) : NaN;
            const d2 = indMA[last - 1] !== null && indMA[last - 1 - slopeLookback] !== null ? (indMA[last - 1] as number) - (indMA[last - 1 - slopeLookback] as number) : NaN;
            const c = Number.isFinite(d1) && Number.isFinite(d2) ? d1 - d2 : NaN;
            sig = Number.isFinite(c) ? (c > 0 ? "Curvature Up" : "Curvature Down") : "None";
            if (Number.isFinite(c)) value = c;
          }
        }
      }
      currentSignalByConfig[cfg.configLabel] = sig;
      if (value !== null && Number.isFinite(value)) currentValueByConfig[cfg.configLabel] = value;
    }

    if (signalType === "combo")
      for (const cfg of configs)
        if (!currentDetailByConfig[cfg.configLabel])
          currentDetailByConfig[cfg.configLabel] = { price: sigPrices[last], freq: frequency };

    const currentSignal = currentSignalByConfig[bestConfig.configLabel] ?? "None";
    const allDefs: Record<string, { label: string; description: string }> = {
      ...CROSSOVER_DEFS,
      ...PRICE_CROSS_DEFS,
      ...COMBO_DEFS,
      ...TRIPLE_DEFS,
      ...Object.fromEntries(
        Object.entries(SLOPE_SIGNAL_META).map(([k, v]) => [k, { label: v.label, description: v.description }])
      ),
    };
    const keepCount = 6;
    const sortedByScore = [...configs].sort((a, b) => b.bestScore - a.bestScore);
    const keepSet = new Set(sortedByScore.slice(0, keepCount).map((c) => c.configLabel));
    for (const cfg of configs)
      if (!keepSet.has(cfg.configLabel))
        for (const cat of cfg.categories) cat.profiles = undefined;
  return {
    configs,
    bestCategoryKey: bestConfig.bestCategory,
    bestScore: bestConfig.bestScore,
    currentSignal,
    currentSignalByConfig,
    currentValueByConfig,
    currentDetailByConfig,
  };
}

// ── Grid-search tab kernel ("Find Best Combo", moved from the page) ──

export interface MaGridSweepPayload {
  closes: number[];
  highs: number[];
  lows: number[];
  baseSeries: number[];
  weekly: any;
  benchmark: number[] | null;
  comboDefs: { legA: ComboLeg; legB: ComboLeg }[];
  framaFC: number;
  framaSC: number;
  t3Vf: number;
  almaOffset: number;
  almaSigma: number;
  returnMode: string;
  bandMin: number;
  bandMax: number;
  targetReturn: number;
  minHold: number;
  /** Metric runs (M5): traded price on baseSeries' axis; absent = baseSeries. */
  priceCloses?: number[] | null;
}

export async function runMaGridSweep(
  pl: MaGridSweepPayload,
  onProgress?: (done: number, total: number) => void,
): Promise<any[]> {
  const { closes, highs, lows, baseSeries: signalBase, weekly, benchmark, comboDefs,
    framaFC, framaSC, t3Vf, almaOffset, almaSigma,
    returnMode, bandMin, bandMax, targetReturn, minHold } = pl;
  const baseSeries = pl.priceCloses ?? signalBase;
  const mapHit = (i: number) => (weekly ? mapWeeklyIndexToDaily(weekly, i) : i);

  const cache = new Map<string, (number | null)[]>();
  const ma = (type: string, period: number) => {
    const key = `${type}-${period}`;
    let v = cache.get(key);
    if (!v) {
      v = computeMA(closes, period, type, { highs, lows, framaFC, framaSC, t3VolumeFactor: t3Vf, almaOffset, almaSigma });
      cache.set(key, v);
    }
    return v;
  };
  const combos: any[] = [];
  const useBand = returnMode === "band";
  const activeBand: ReturnBand | null = useBand ? { minReturn: bandMin, maxReturn: bandMax } : null;
  for (let g = 0; g < comboDefs.length; g++) {
    const def = comboDefs[g];
    const aState = (() => {
      const fastMA = ma(def.legA.maType, def.legA.fastPeriod);
      const arr = new Array(closes.length).fill(null);
      for (let i = 0; i < closes.length; i++) if (fastMA[i] !== null) arr[i] = closes[i] > (fastMA[i] as number);
      return arr;
    })();
    const bState = (() => {
      const fastMA = ma(def.legB.maType, def.legB.fastPeriod);
      const slowMA = ma(legSlowMaType(def.legB), def.legB.slowPeriod);
      const arr = new Array(closes.length).fill(null);
      for (let i = 0; i < closes.length; i++)
        if (fastMA[i] !== null && slowMA[i] !== null) arr[i] = (fastMA[i] as number) > (slowMA[i] as number);
      return arr;
    })();
    const start = Math.max(legBurnIn(def.legA), legBurnIn(def.legB)) + 126;
    const bullProfiles: ForwardReturnProfile[] = [];
    const bearProfiles: ForwardReturnProfile[] = [];
    let prevOn: boolean | null = null;
    let holdUntil = -1;
    for (let i = start; i < closes.length; i++) {
      const a = aState[i];
      const b = bState[i];
      if (a === null || b === null) continue;
      const on = a && b;
      if (prevOn !== null && on !== prevOn && i >= holdUntil) {
        const hi = mapHit(i);
        if (hi >= 0)
          on
            ? bullProfiles.push(computeForwardProfile(baseSeries, hi, targetReturn, "buy", activeBand, minHold, benchmark))
            : bearProfiles.push(computeForwardProfile(baseSeries, hi, targetReturn, "sell", activeBand, minHold, benchmark));
        if (minHold > 0) holdUntil = i + minHold;
      }
      prevOn = on;
    }
    const bullSummary = bullProfiles.length > 0 ? summarizeSignals(bullProfiles, "buy") : null;
    const bearSummary = bearProfiles.length > 0 ? summarizeSignals(bearProfiles, "sell") : null;
    const bullScore = bullSummary ? computeCompositeScore(bullSummary, "buy", useBand).score : 0;
    const bearScore = bearSummary ? computeCompositeScore(bearSummary, "sell", useBand).score : 0;
    const bestSide = bullScore >= bearScore ? "bull" : "bear";
    const bestScore = Math.max(bullScore, bearScore);
    combos.push({
      legA: def.legA,
      legB: def.legB,
      legAlabel: legLabel(def.legA),
      legBlabel: legLabel(def.legB),
      bullSummary,
      bullScore,
      bullSignals: bullProfiles.length,
      bearSummary,
      bearScore,
      bearSignals: bearProfiles.length,
      bestSide,
      bestScore,
    });
    if ((g & 31) === 0) {
      onProgress?.(g + 1, comboDefs.length);
      await yieldMain(); // fallback responsiveness; cheap in a worker
    }
  }
  const filtered = combos.filter((c) => c.bullSignals + c.bearSignals > 0);
  filtered.sort((a, b) => b.bestScore - a.bestScore);
  return filtered.slice(0, 25);
}
