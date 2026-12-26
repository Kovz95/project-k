// The Momentum optimizer's settings as the page opens with them (pages/MomentumOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";
import type { ScreenCfg } from "@/lib/momentumEngine";

export const MOMENTUM_DEFAULTS = {
  returnMode: "threshold" as "threshold" | "band",
  targetReturn: 0.05,
  bandMin: 0.05,
  bandMax: 0.1,
  /** The estimate whose revisions are read beside the price momentum. */
  selectedRevMetric: "FFO FY2",
  /** The share of a year's momentum readings that counts as the top or the bottom (0.2 = a fifth). */
  momThreshold: 0.2,
  /** How far an estimate has to move over the revision look-back to count as revised up or down. */
  revThreshold: 0.02,
  minHold: 0,
  /** The preset the page opens on: its button is lit, and the range read is that preset's. */
  datePreset: "10y",
  frequency: "daily" as Frequency,
  /** The page's input series when none is saved: the close. */
  inputSelection: { kind: "ohlcv", series: "close" },
  /** The app-wide fiscal-year roll switch's own default (lib/attribution getRollAdjust): on. */
  rollAdjust: true,
};

/** The classes read as buys; the other three are sells (it was the page's own list; lib/momentumSweep sorts the same way). */
export const MOM_BUY_CATEGORIES = ["momentum_buy", "reversal_buy", "oversold_quality"];

/** A configuration as the page names it (it was the page's momRankLabel). */
export const momConfigLabel = (c: { lookbackLabel: string; revisionLookback: number; revisionMetric: string }) =>
  `Mom ${c.lookbackLabel} × Rev ${c.revisionLookback}d (${c.revisionMetric})`;

/** The bars a frequency reads its prices on (the page's `freqKey`). */
export const momFreqKey = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** The look-backs the page offers, in trading days (moved from lib/momentumSweep as they stood, which re-exports them). */
export const MOMENTUM_HORIZONS = [
  { days: 21,  label: "1M" },
  { days: 63,  label: "3M" },
  { days: 126, label: "6M" },
  { days: 252, label: "1Y" },
];

/** A screened configuration's name (it was the page's momConfigLabel, moved as it stood). */
export function momScreenLabel(cfg: ScreenCfg): string {
    const hLabel = MOMENTUM_HORIZONS.find(h => h.days === cfg.lookback)?.label ?? `${cfg.lookback}d`;
    if (cfg.signalMode === "momentum") return `Mom ${hLabel} >${(cfg.threshold * 100).toFixed(0)}% cross [${cfg.side}]`;
    if (cfg.signalMode === "revision") return `Rev ${cfg.revLookback}d >${(cfg.threshold * 100).toFixed(0)}% cross (${cfg.revMetric}) [${cfg.side}]`;
    const up = (cfg.cross ?? (cfg.side === "long" ? "up" : "down")) === "up";
    return `Pctile ${hLabel} ${up ? "↑" : "↓"}${(cfg.threshold * 100).toFixed(0)}th cross [${cfg.side}]`;
}

/** The Evaluate inputs and the firing window the page opens on. */
export const MOM_SCREEN_DEFAULTS = {
  signalMode: "momentum" as "momentum" | "revision" | "percentile", lookback: MOMENTUM_HORIZONS[1].days, threshold: 0.05, side: "long" as "long" | "short",
  revMetric: "FFO FY2", revLookback: 63, firingN: 5,
};

/** The Evaluate inputs as the configuration its Screen runs (it was the page's currentEvalCfg). */
export const momEvalCfg = (v: { signalMode: ScreenCfg["signalMode"]; lookback: number; threshold: number; side: "long" | "short"; revMetric: string; revLookback: number }, rollAdjust: boolean): ScreenCfg =>
  ({ signalMode: v.signalMode, lookback: v.lookback, threshold: v.threshold, side: v.side, revMetric: v.revMetric, revLookback: v.revLookback, rollAdjust });
