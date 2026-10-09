// MA Slope Deep Dive <-> MA Cross Evaluate (docs/screeners-optimizers-merge-plan.md,
// Phase 2 "send config" glue). Both pages read the same MA types (lib/maEngine);
// the link carries ticker, MA type/period, slope lookback, side and frequency —
// NOT MA Slope's hysteresis gate (MA Cross scores a plain slope-sign flip).
// Transport = the one-shot page-apply slot in lib/alerts (sessionStorage).
import type { MaType } from "@/lib/maEngine";
import type { SlopeFreq } from "@/lib/maSlope";

export const MACROSS_EVAL_HANDOFF = "handoff:macross-eval";
export const MASLOPE_DEEP_HANDOFF = "handoff:maslope-deep";

export interface MaCrossEvalHandoff {
  ticker: string;            // "PLD" or a pair "A/B"
  maType: MaType;
  period: number;
  slopeLookback: number;
  family: "slope" | "curvature";
  side: "long" | "short";
  freq: "daily" | "weekly" | "monthly";
}

export interface MaSlopeDeepHandoff {
  ticker: string;
  maType: MaType;
  period: number;
  freq: SlopeFreq;
}

/** MA Slope frequencies MA Cross can evaluate on (MA Cross has no hourly). */
export const crossFreqOf = (f: SlopeFreq): MaCrossEvalHandoff["freq"] | null =>
  f === "daily" || f === "weekly" || f === "monthly" ? f : null;

/** MA Cross frequencies MA Slope can deep-dive on (no *_on_daily there). */
export const slopeFreqOf = (f: string): SlopeFreq | null =>
  f === "daily" || f === "weekly" || f === "monthly" ? f : null;
