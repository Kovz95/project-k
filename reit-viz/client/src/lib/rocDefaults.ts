// The ROC optimizer's settings as the page opens with them (pages/ROCOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";
import type { RocConfig } from "@/lib/rocSweep";
import { pctSigned } from "@/lib/forwardReturns";
import { savedFiringFilter, type ScreenFiringFilter } from "@/lib/screenAlertDefaults";

/** The signal types Optimize sweeps, one a run (the page's Signal type menu; lib/rocSweep reads the same words). */
export const ROC_SIGNAL_TYPES = ["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"] as const;

/** The date presets a run can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
export const ROC_PRESETS = ["1y", "3y", "5y", "10y", "20y", "all"] as const;

export const ROC_DEFAULTS = {
  returnMode: "threshold" as "threshold" | "band",
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  returnBasis: "absolute" as "absolute" | "relative",
  peerLevel: "subsector",
  signalType: "zero_cross",
  period: 14,
  slowPeriod: 50,
  threshold: 0.05,
  slopeLookback: 5,
  datePreset: "10y",
  frequency: "daily" as Frequency,
  /** The Grid Search's size (the page's Grid size menu). */
  gridSize: "standard" as RocGridSize,
};

/** The Grid Search's sizes, the page's Grid size menu: Quick (~16 configurations), Standard (~150), Deep (~370),
 *  Exhaustive (~2k+). */
export const ROC_GRID_SIZES = ["quick", "standard", "deep", "exhaustive"] as const;
export type RocGridSize = (typeof ROC_GRID_SIZES)[number];

/** The configurations a Grid Search of that size runs, every signal type at once (moved from
 *  pages/ROCOptimizer.tsx buildConfigsForGridSize as it stood). */
export function rocGridConfigs(gridSize: string): RocConfig[] {
  const configs: RocConfig[] = [];
  if (gridSize === "quick") {
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      configs.push({ signalType: "zero_cross", period: p });
    for (const [f, s] of [
      [5, 20],
      [10, 30],
      [10, 50],
      [14, 50],
      [20, 50],
      [20, 100],
      [50, 100],
      [50, 200],
    ] as [number, number][])
      configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    return configs;
  }
  if (gridSize === "standard") {
    for (let p = 5; p <= 200; p += 5) configs.push({ signalType: "zero_cross", period: p });
    const fastPeriods = [5, 10, 14, 20, 30, 50];
    const slowPeriods = [20, 30, 50, 100, 150, 200];
    for (const f of fastPeriods)
      for (const s of slowPeriods)
        if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      for (const t of [0.02, 0.05, 0.1, 0.15]) {
        configs.push({ signalType: "threshold_cross", period: p, threshold: t });
        configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
      }
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      for (const slb of [5, 10])
        configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
    return configs;
  }
  if (gridSize === "deep") {
    for (let p = 5; p <= 200; p += 2) configs.push({ signalType: "zero_cross", period: p });
    const fastP = [5, 10, 14, 20, 30, 50];
    const slowP = [20, 30, 50, 75, 100, 150, 200];
    for (const f of fastP)
      for (const s of slowP)
        if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    const periods2 = [5, 10, 14, 20, 30, 50, 75, 100, 125, 150, 175, 200];
    const thresholds2 = [0.01, 0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2];
    for (const p of periods2)
      for (const t of thresholds2) {
        configs.push({ signalType: "threshold_cross", period: p, threshold: t });
        configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
      }
    for (const p of periods2)
      for (const slb of [3, 5, 10, 20])
        configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
    return configs;
  }
  // exhaustive
  for (let p = 2; p <= 200; p++) configs.push({ signalType: "zero_cross", period: p });
  for (let f = 5; f <= 50; f++)
    for (let s = 20; s <= 200; s += 5)
      if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
  const ePeriods = [5, 10, 14, 20, 30, 40, 50, 75, 100, 125, 150, 175, 200];
  const eThresholds: number[] = [];
  for (let v = 1; v <= 20; v += 0.5) eThresholds.push(v / 100);
  for (const p of ePeriods)
    for (const t of eThresholds) {
      configs.push({ signalType: "threshold_cross", period: p, threshold: t });
      configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
    }
  for (const p of ePeriods)
    for (const slb of [3, 5, 8, 10, 15, 20])
      configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
  return configs;
}

/** The bars a frequency reads its prices on (the page's `timeframeMode`). */
export const rocTimeframe = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** A configuration's name, as the sweep names its rows (moved from lib/rocSweep as it stood, which re-exports it). */
export function buildConfigLabel(cfg: RocConfig): string {
  switch (cfg.signalType) {
    case "zero_cross":
      return `ROC(${cfg.period}) cross 0`;
    case "threshold_cross":
      return `ROC(${cfg.period}) cross ±${pctSigned(cfg.threshold ?? 0.05)}`;
    case "threshold_reversion":
      return `ROC(${cfg.period}) ±${pctSigned(cfg.threshold ?? 0.05)} reversion`;
    case "fast_slow_cross":
      return `ROC fast=${cfg.period} vs slow=${cfg.slowPeriod ?? 0}`;
    case "slope_curvature":
      return `ROC(${cfg.period}) slope/curv lkb=${cfg.slopeLookback ?? 5}`;
    default:
      return `ROC(${cfg.period})`;
  }
}

/** The configuration of one signal type, with the fields the sweep gives that type (lib/rocSweep runRocSweep). */
export function rocConfigOf(signalType: string, v: { period: number; slowPeriod: number; threshold: number; slopeLookback: number }): RocConfig {
  if (signalType === "threshold_cross" || signalType === "threshold_reversion") return { signalType, period: v.period, threshold: v.threshold };
  if (signalType === "fast_slow_cross") return { signalType, period: v.period, slowPeriod: v.slowPeriod };
  if (signalType === "slope_curvature") return { signalType, period: v.period, slopeLookback: v.slopeLookback };
  return { signalType, period: v.period };
}

/** The configuration a screen runs on: the page's `screenRef` of a row's configuration. */
export type RocScreen = { config: RocConfig; label: string };
export const rocScreenOf = (config: RocConfig): RocScreen => ({ config: { ...config }, label: buildConfigLabel(config) });

/** The firing window the page opens on (its "Fired recently" count of bars). */
export const ROC_SCREEN_DEFAULTS = { firingBars: 5 };

/** What "Alert me" saves for a screened configuration: the nightly screen `roc-signal` reads it
 *  (server/alerts/adapters.ts). `range` is lib/alerts alertRange's answer. */
export function rocScreenSpec(a: {
  tickersToRun: unknown[]; combinedBasket: unknown; range: { datePreset: string; rollingEnd: boolean };
  state: { mode: string; pairTickerA: string; pairTickerB: string; dateRange: unknown; inputSelection: unknown; timeframeMode: unknown; frequency: string; returnBasis: unknown; peerLevel: unknown };
  screen: RocScreen; sweep: { returnMode: unknown; bandMin: number; bandMax: number; targetReturn: number; minHold: number };
  firingFilter: ScreenFiringFilter; firingBars: number; metric?: unknown;
}) {
  const { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel } = a.state;
  const { returnMode, bandMin, bandMax, targetReturn, minHold } = a.sweep;
  return {
    tickersToRun: a.tickersToRun, combinedBasket: a.combinedBasket, ...a.range,
    settings: { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel },
    screen: a.screen, sweep: { returnMode, bandMin, bandMax, targetReturn, minHold },
    firingFilter: savedFiringFilter(a.firingFilter), firingBars: a.firingBars,
    ...(a.metric ? { metric: a.metric } : {}),
  };
}

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on beside the configuration (the wait is the page's one Min Hold, ROC_DEFAULTS.minHold). */
export const ROC_EVAL_DEFAULTS = { side: "long" as "long" | "short" };
