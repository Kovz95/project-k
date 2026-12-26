// The Momentum optimizer's settings as the page opens with them (pages/MomentumOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";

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
