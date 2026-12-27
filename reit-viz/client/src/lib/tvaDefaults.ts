// The TVA optimizer's settings as the page shows them (pages/TVAOptimizer.tsx), in one place: the page's state
// starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";
import type { TvaParams } from "@/lib/tvaSweep";
import { savedFiringFilter, type ScreenFiringFilter } from "@/lib/screenAlertDefaults";

/** The frequencies the page offers (its frequency picker's list). */
export const TVA_FREQS: Frequency[] = ["daily", "weekly", "monthly"];

/** The signal types a run can include, in the sweep's order (lib/tvaSweep SIGNAL_TYPES has one entry for each). */
// "Bull / Bear Divergence" (bull pressure crossing bear pressure) was a third type until 2026-12-26. It could not
// fire: bull pressure is the smoothed oscillator plus the multiplier × its deviation and bear pressure the same
// minus it, so bull − bear is never under 0 and the two don't cross. A saved run or screen that names it finds no
// signals, as it always did.
export const TVA_SIGNAL_KEYS = ["regime", "threshold_cross"] as const;

export const TVA_DEFAULTS = {
  includeRegime: true,
  includeThreshold: true,
  targetReturn: 0.05,
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The signal types a run sweeps, from the page's two switches (the page's `enabledSignalTypes`). */
export function tvaEnabledSignalTypes(on: { includeRegime: boolean; includeThreshold: boolean }): string[] {
  const types: string[] = [];
  if (on.includeRegime) types.push("regime");
  if (on.includeThreshold) types.push("threshold_cross");
  return types;
}

/** The bars a frequency reads its prices on (the page's `resampleMode`). */
export const tvaResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** The signal types with the names the page and the sweep show (moved from lib/tvaSweep as it stood, which
 *  re-exports it as SIGNAL_TYPES). */
export const TVA_SIGNAL_TYPES = [
  {
    key: "regime",
    label: "Regime Flip",
    description: "os crosses 0 (WMA-SMA trend oscillator)",
  },
  {
    key: "threshold_cross",
    label: "Threshold Cross",
    description: "bull/bear pressure crosses k × |envelope|",
  },
];

/** A configuration's name, as the sweep names its rows (lib/tvaSweep calls this). */
export const tvaCfgLabel = (p: TvaParams): string => (p.signalType === "threshold_cross"
  ? `${TVA_SIGNAL_TYPES.find(s => s.key === p.signalType)!.label} · L=${p.length} smo=${p.smo} m=${p.mult} k=${p.threshold}`
  // A type no longer offered (a saved divergence configuration) is named by its key.
  : `${TVA_SIGNAL_TYPES.find(s => s.key === p.signalType)?.label ?? p.signalType} · L=${p.length} smo=${p.smo} m=${p.mult}`);

/** The configuration of one signal type as the sweep makes it: only a threshold cross reads the threshold. */
export const tvaParamsOf = (signalType: string, v: { length: number; smo: number; mult: number; threshold: number }): TvaParams =>
  ({ length: v.length, smo: v.smo, mult: v.mult, threshold: signalType === "threshold_cross" ? v.threshold : 0, signalType });

/** The configuration a screen runs on: the page's `screenRef` of a row's configuration. */
export type TvaScreen = { params: TvaParams; label: string };
export const tvaScreenOf = (params: TvaParams): TvaScreen => ({ params, label: tvaCfgLabel(params) });

/** The Evaluate inputs and the firing window the page opens on. */
export const TVA_SCREEN_DEFAULTS = { signalType: "regime", length: 20, smo: 5, mult: 5, threshold: 0.5, firingBars: 5 };

/** What "Alert me" saves for a screened configuration: the nightly screen `tva-signal` reads it
 *  (server/alerts/adapters.ts). `range` is lib/alerts alertRange's answer, `variant` lib/priceVariant's of the input. */
export function tvaScreenSpec(a: {
  tickerEntries: unknown[]; combinedBasketDef: unknown; range: { datePreset: string; rollingEnd: boolean };
  state: { runMode: string; resampleMode: unknown; frequency: string; dateRange: unknown; pairTickerA: string; pairTickerB: string };
  variant: unknown; screen: TvaScreen; targetReturn: number; firingFilter: ScreenFiringFilter; firingBars: number;
}) {
  const { runMode, resampleMode, frequency, dateRange, pairTickerA, pairTickerB } = a.state;
  return {
    tickerEntries: a.tickerEntries, combinedBasketDef: a.combinedBasketDef, ...a.range,
    settings: { runMode, resampleMode, frequency, dateRange, pairTickerA, pairTickerB, variant: a.variant },
    screen: a.screen, targetReturn: a.targetReturn,
    firingFilter: savedFiringFilter(a.firingFilter), firingBars: a.firingBars,
  };
}

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on beside the configuration. */
export const TVA_EVAL_DEFAULTS = { side: "long" as "long" | "short", minHold: 0 };
