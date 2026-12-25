// The RSI Regime optimizer's settings as the page opens with them (pages/RSIRegimeOptimizer.tsx).
//
// One list, read by the page's own state and by anything that runs the page's Optimize for it (the connector's
// rsi_regime, through server/alerts/research.ts), so a run asked for elsewhere is the page's run with the same
// settings. No imports that load an engine: the server reads this file too.
import type { Frequency } from "@/lib/useFrequency";

export const RSI_REGIME_DEFAULTS = {
  returnMode: "threshold", targetReturn: 0.05, bandMin: 0.05, bandMax: 0.1,
  /** "zone": a signal is the RSI entering one of five zones; "transition": its crossing of the oversold or
   *  overbought level, into it or out. */
  signalMode: "zone",
  datePreset: "10y", frequency: "daily" as Frequency,
};

/** The two signal modes the page offers. */
export const RSI_SIGNAL_MODES = ["zone", "transition"] as const;

/** The bars a frequency resamples to (the page's `resampleMode`): weekly and monthly as themselves, the rest daily. */
export const rsiRegimeResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
