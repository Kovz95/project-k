// The RSI Regime optimizer's settings as the page opens with them (pages/RSIRegimeOptimizer.tsx).
//
// One list, read by the page's own state and by anything that runs the page's Optimize for it (the connector's
// rsi_regime, through server/alerts/research.ts), so a run asked for elsewhere is the page's run with the same
// settings. No imports that load an engine: the server reads this file too.
import type { Frequency } from "@/lib/useFrequency";
import { firingScreenSummary } from "@/lib/screenAlertDefaults";

export const RSI_REGIME_DEFAULTS = {
  returnMode: "threshold", targetReturn: 0.05, bandMin: 0.05, bandMax: 0.1,
  /** "zone": a signal is the RSI entering one of five zones; "transition": its crossing of the oversold or
   *  overbought level, into it or out. */
  signalMode: "zone",
  datePreset: "10y", frequency: "daily" as Frequency,
};

/** What the Evaluate tab opens on beside the configuration (RSI_SCREEN_DEFAULTS): the side each signal is traded,
 *  and the bars a new signal waits after the last (the page's "Min hold"). */
export const RSI_EVAL_DEFAULTS = { side: "long" as "long" | "short", minHold: 0 };

/** The two signal modes the page offers. */
export const RSI_SIGNAL_MODES = ["zone", "transition"] as const;

/** The bars a frequency resamples to (the page's `resampleMode`): weekly and monthly as themselves, the rest daily. */
export const rsiRegimeResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Categories ──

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

/** The four categories that are crossings of a level (the rest are zones). */
export const RSI_TRANSITIONS = ["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"];

// ── Screen: which names fire one configuration now ──

/** One configuration and one category, as "Screen this config" hands it to a run and "Alert me" saves it. */
export interface RsiScreen { period: number; os: number; ob: number; category: string; label: string }
export type RsiFiringFilter = "all" | "today" | "recent";

/** A configuration's name, as the sweep writes it. */
export const rsiConfigLabel = (period: number, os: number, ob: number): string => `RSI(${period}) ${os}/${ob}`;

/** The screen of one configuration's category, named as the page names it. */
export const rsiScreenOf = (period: number, os: number, ob: number, category: string): RsiScreen => ({
  period, os, ob, category,
  label: `${rsiConfigLabel(period, os, ob)} · ${RSI_CATEGORIES[category as keyof typeof RSI_CATEGORIES]?.label ?? category}`,
});

/** The configuration the page's Evaluate opens on, and the bars "fired recently" opens with. */
export const RSI_SCREEN_DEFAULTS = { period: 14, os: 30, ob: 70, category: "exit_oversold", firingBars: 5 };

/** What the page's run reads of its state, less the signal mode (a screen sets it from its category). */
export interface RsiScreenState {
  runMode: string; pairTickerA: string; pairTickerB: string; dateRange: unknown; inputSelection: unknown; frequency: unknown;
  resampleMode: string; returnMode: unknown; bandMin: number; bandMax: number; targetReturn: number;
}

/** What "Alert me" saves for a screened configuration: the nightly screen `rsi-regime-signal` reads it
 *  (server/alerts/adapters.ts). `range` is lib/alerts alertRange's answer. */
export function rsiScreenSpec(a: {
  tickers: unknown[]; combinedBasket: unknown; range: { datePreset: string; rollingEnd: boolean }; state: RsiScreenState;
  screen: RsiScreen; firingFilter: RsiFiringFilter; firingBars: number; metric?: unknown;
}) {
  const { runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, returnMode, bandMin, bandMax, targetReturn } = a.state;
  return {
    tickers: a.tickers, combinedBasket: a.combinedBasket, ...a.range,
    settings: {
      runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, returnMode, bandMin, bandMax, targetReturn,
      runSignalMode: RSI_TRANSITIONS.includes(a.screen.category) ? "transition" : "zone",
    },
    screen: a.screen,
    firingFilter: a.firingFilter === "all" ? "recent" : a.firingFilter, firingBars: a.firingBars,
    ...(a.metric ? { metric: a.metric } : {}),
  };
}

/** The line the save dialog shows (lib/screenAlertDefaults: the optimizer pages share it). */
export const rsiScreenSummary = firingScreenSummary;
