// The MA Crossover optimizer's settings as the page opens with them (pages/MACrossoverOptimizer.tsx), in one
// place: the page's state starts here, and a run made off the page (the connector's `ma_cross`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { ComboLeg } from "@/lib/maSweep";
import type { Frequency } from "@/lib/useFrequency";

/** The moving-average types the optimizer sweeps (re-exported by lib/maSweep.ts, where the sweep reads them). */
export const MA_TYPES = ["SMA", "EMA", "HMA", "WMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"] as const;

/** The date presets a run can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
export const MA_CROSS_PRESETS = ["1y", "3y", "5y", "10y", "20y", "all"] as const;

export const MA_CROSS_DEFAULTS = {
  returnMode: "threshold" as "threshold" | "band",
  targetReturn: 0.05,
  bandMin: 0.05,
  bandMax: 0.1,
  minHold: 0,
  returnBasis: "absolute" as "absolute" | "relative",
  peerLevel: "subsector",
  signalType: "crossover",
  signalFamily: "slope",
  slopeLookback: 5,
  indicatorSource: "roc",
  indicatorSourcePeriod: 12,
  maType: "SMA",
  framaFC: 1,
  framaSC: 198,
  t3Vf: 0.7,
  almaOffset: 0.85,
  almaSigma: 6,
  /** "all" = every MA type against every other; else one type. */
  maScope: "all",
  legA: { kind: "price_cross", maType: "SMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" } as ComboLeg,
  legB: { kind: "ma_cross", maType: "SMA", fastPeriod: 50, slowPeriod: 200, polarity: "above" } as ComboLeg,
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `timeframeMode`). */
export const maCrossTimeframe = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
