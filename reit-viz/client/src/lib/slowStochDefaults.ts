// The Slow Stochastic optimizer's settings as the page shows them (pages/SlowStochOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";
import type { GridSize, ReturnMode, SignalKind, StochParams } from "@/lib/slowStochSweep";
import { savedFiringFilter, type ScreenFiringFilter } from "@/lib/screenAlertDefaults";

/** The signals Optimize sweeps, one a run (the page's Signal menu; lib/slowStochSweep reads the same words). */
export const SLOW_STOCH_SIGNAL_KINDS = ["kd_cross", "k_threshold", "kd_cross_in_zone"] as const satisfies readonly SignalKind[];

/** The grids a run can sweep (lib/slowStochSweep STOCH_GRIDS has one for each). */
export const SLOW_STOCH_GRID_SIZES = ["quick", "standard", "deep"] as const satisfies readonly GridSize[];

export const SLOW_STOCH_DEFAULTS = {
  signalKind: "kd_cross_in_zone" as SignalKind,
  gridSize: "deep" as GridSize,
  datePreset: "10y",
  returnMode: "threshold" as ReturnMode,
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  closeOnly: false,
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `freqKey`). */
export const slowStochFreqKey = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Screen: which names fire one configuration now ──

/** The page's name for each signal. */
export const SLOW_STOCH_KIND_LABELS: Record<SignalKind, string> = {
  kd_cross: "K-D Cross",
  k_threshold: "K OB/OS Cross",
  kd_cross_in_zone: "K-D Cross in Zone",
};

/** A configuration's name, as the sweep writes it: a K-D cross has no levels, a K threshold cross no %D smoothing. */
export const slowStochCfgLabel = (kind: SignalKind, p: StochParams): string =>
  kind === "kd_cross" ? `K-D Cross(${p.kLength},${p.smoothK},${p.smoothD})`
    : kind === "k_threshold" ? `K Thr(${p.kLength},${p.smoothK}) OB${p.obThreshold}/OS${p.osThreshold}`
    : `KD Zone(${p.kLength},${p.smoothK},${p.smoothD}) OB${p.obThreshold}/OS${p.osThreshold}`;

/** One configuration, as "Screen this config" hands it to a run and "Alert me" saves it. */
export interface SlowStochScreen { kind: SignalKind; params: StochParams; label: string }

/** The screen of one configuration, named as the page names it. */
export const slowStochScreenOf = (kind: SignalKind, params: StochParams): SlowStochScreen =>
  ({ kind, params: { ...params }, label: `${slowStochCfgLabel(kind, params)} · ${SLOW_STOCH_KIND_LABELS[kind]}` });

/** The configuration the page's Evaluate opens on, and the bars "fired recently" opens with. */
export const SLOW_STOCH_SCREEN_DEFAULTS = {
  signalKind: "kd_cross_in_zone" as SignalKind,
  kLength: 14, smoothK: 3, smoothD: 3, obThreshold: 80, osThreshold: 20,
  firingBars: 5,
};

/** What "Alert me" saves for a screened configuration: the nightly screen `slow-stoch-signal` reads it
 *  (server/alerts/adapters.ts). `range` is lib/alerts alertRange's answer, `variant` lib/priceVariant's of the input. */
export function slowStochScreenSpec(a: {
  tickerList: unknown[]; basketObj: unknown; range: { datePreset: string; rollingEnd: boolean };
  state: { mode: string; frequency: unknown; freqKey: string; dateRange: unknown; pairTickerA: string; pairTickerB: string };
  variant: unknown; closeOnly: boolean; screen: SlowStochScreen;
  sweep: { targetReturn: number; returnMode: unknown; bandMin: number; bandMax: number; minHold: number };
  firingFilter: ScreenFiringFilter; firingBars: number; metric?: unknown;
}) {
  const { mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB } = a.state;
  const { targetReturn, returnMode, bandMin, bandMax, minHold } = a.sweep;
  const p = a.screen.params;
  return {
    tickerList: a.tickerList, basketObj: a.basketObj, ...a.range,
    settings: { mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB, variant: a.variant, ...(a.closeOnly ? { closeOnly: true } : {}) },
    screen: a.screen,
    // The page records firing only for names the grid-of-one sweep returns a row for.
    opts: { kind: a.screen.kind, grid: { kLength: [p.kLength], smoothK: [p.smoothK], smoothD: [p.smoothD], obThresholds: [p.obThreshold], osThresholds: [p.osThreshold] }, targetReturn, returnMode, bandMin, bandMax, minHold },
    firingFilter: savedFiringFilter(a.firingFilter), firingBars: a.firingBars,
    // Optional signal metric (absent = price): the close-only stochastic on the metric.
    ...(a.metric ? { metric: a.metric } : {}),
  };
}

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on beside the configuration (the wait is the page's one Min Hold, SLOW_STOCH_DEFAULTS.minHold). */
export const SLOW_STOCH_EVAL_DEFAULTS = { side: "long" as "long" | "short" };
