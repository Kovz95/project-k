// The HARSI optimizer's settings, grids and configuration count as the page has them (pages/HarsiOptimizer.tsx), in
// one place: the page's state starts here, and a run made off the page (the connector's `research_optimize`,
// through server/alerts/research.ts) starts from the same values. The grids and the count were the page's own and
// moved here as they stood (2026-12-25).
import type { Frequency } from "@/lib/useFrequency";
import type { HarsiScreenSpec } from "@/lib/harsiEngine";
import { savedFiringFilter, type ScreenFiringFilter } from "@/lib/screenAlertDefaults";

export const GRID_PRESETS: Record<string, any> = {
  quick: {
    candleLength: [14],
    candleSmoothing: [1, 2, 3, 4, 5],
    rsiLength: [7, 14],
    stochLength: [14],
    smoothK: [3],
    smoothD: [3],
    obThresholds: [20, 25],
    osThresholds: [-20, -25],
    confirmation: [0, 1],
    compositeLookback: [3, 5],
  },
  standard: {
    candleLength: [10, 14, 21],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8],
    rsiLength: [7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [3, 5],
    smoothD: [3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
  deep: {
    candleLength: [8, 10, 12, 14, 18, 21, 28],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    rsiLength: [5, 7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [2, 3, 5],
    smoothD: [2, 3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
};

export const SIGNAL_KINDS = ["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"];
export const GRID_SIZES = ["quick", "standard", "deep"];
// ── Helper: count combos ───────────────────────────────────────────────────────

export function countCombos(grid: any, kind: string): number {
  const a = grid.candleLength.length;
  const S = grid.candleSmoothing.length;
  const y = grid.rsiLength.length;
  const c = grid.stochLength.length;
  const x = grid.smoothK.length;
  const l = grid.smoothD.length;
  const s = grid.obThresholds.length;
  const i = grid.osThresholds.length;
  const o = grid.confirmation.length;
  const j = grid.compositeLookback.length;
  switch (kind) {
    case "rsi_threshold":
      return a * y * s * i;
    case "stoch_kd_cross":
      return a * y * c * x * l * s * i;
    case "ha_flip":
      return a * S * o;
    case "composite":
      return a * y * c * x * l * s * i * j;
    default:
      return 0;
  }
}

export const HARSI_DEFAULTS = {
  signalKind: "rsi_threshold",
  gridSize: "deep",
  datePreset: "10y",
  rsiSmoothed: true,
  candleSmoothing: 1,
  stochFit: 80,
  returnMode: "threshold",
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `resampleMode`). */
export const harsiResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── Screen this config (the Optimize table's Screen, and what "Alert me" saves) ──

/** A configuration's name and key by signal kind, as the sweep writes them (lib/harsiSweep calls this): the key is
 *  the kind's own values in the order parseHarsiConfig below reads them. */
export function harsiCfgName(kind: string, v: { cl?: number; rl?: number; sl?: number; sk?: number; sd?: number; ob?: number; os?: number; cs?: number; conf?: number; lb?: number }): { label: string; key: string } {
  const { cl, rl, sl, sk, sd, ob, os, cs, conf, lb } = v;
  if (kind === "rsi_threshold") return {
    label: `CL${cl} RSI${rl} OB${ob}/OS${os}`,
    key: `${cl}_${rl}_${ob}_${os}`,
  };
  if (kind === "stoch_kd_cross") return {
    label: `CL${cl} RSI${rl} Stoch${sl} K${sk}/D${sd} OB${ob}/OS${os}`,
    key: `${cl}_${rl}_${sl}_${sk}_${sd}_${ob}_${os}`,
  };
  if (kind === "ha_flip") return {
    label: `CL${cl} Smooth${cs} Confirm${conf}`,
    key: `${cl}_${cs}_${conf}`,
  };
  if (kind === "composite") return {
    label: `CL${cl} RSI${rl} Stoch${sl} K${sk}/D${sd} OB${ob}/OS${os} L${lb}`,
    key: `${cl}_${rl}_${sl}_${sk}_${sd}_${ob}_${os}_${lb}`,
  };
  throw new Error(`Unknown signal kind: ${kind}`);
}

/** Parse a HARSI config's configKey (per-kind axis order from the worker) into a grid-of-one spec. */
export function parseHarsiConfig(cfg: { kind: string; configKey: string; configLabel: string } | null | undefined, preset: any): HarsiScreenSpec | null {
  if (!cfg) return null;
  const p = String(cfg.configKey ?? "").split("_").map(Number);
  if (p.length === 0 || p.some((n) => !Number.isFinite(n))) return null;
  const first = (arr: any, fallback: number) => (Array.isArray(arr) && arr.length ? arr[0] : fallback);
  const base = {
    kind: cfg.kind, label: `${cfg.configLabel} · ${cfg.kind}`,
    candleLength: 14, candleSmoothing: null as number | null, rsiLength: first(preset?.rsiLength, 14), stochLength: first(preset?.stochLength, 14),
    smoothK: first(preset?.smoothK, 3), smoothD: first(preset?.smoothD, 3), ob: first(preset?.obThresholds, 20), os: first(preset?.osThresholds, -20),
    confirmation: first(preset?.confirmation, 0), lookback: first(preset?.compositeLookback, 5),
  };
  let spec: HarsiScreenSpec;
  if (cfg.kind === "rsi_threshold" && p.length === 4) spec = { ...base, candleLength: p[0], rsiLength: p[1], ob: p[2], os: p[3] };
  else if (cfg.kind === "stoch_kd_cross" && p.length === 7) spec = { ...base, candleLength: p[0], rsiLength: p[1], stochLength: p[2], smoothK: p[3], smoothD: p[4], ob: p[5], os: p[6] };
  else if (cfg.kind === "ha_flip" && p.length === 3) spec = { ...base, candleLength: p[0], candleSmoothing: p[1], confirmation: p[2] };
  else if (cfg.kind === "composite" && p.length === 8) spec = { ...base, candleLength: p[0], rsiLength: p[1], stochLength: p[2], smoothK: p[3], smoothD: p[4], ob: p[5], os: p[6], lookback: p[7] };
  else return null;
  spec.grid = {
    candleLength: [spec.candleLength], candleSmoothing: [spec.candleSmoothing ?? first(preset?.candleSmoothing, 1)],
    rsiLength: [spec.rsiLength], stochLength: [spec.stochLength], smoothK: [spec.smoothK], smoothD: [spec.smoothD],
    obThresholds: [spec.ob], osThresholds: [spec.os], confirmation: [spec.confirmation], compositeLookback: [spec.lookback],
  };
  return spec;
}

/** The Evaluate inputs and the firing window the page opens on. Levels are on the RSI centred on 0. */
export const HARSI_SCREEN_DEFAULTS = {
  signalKind: "rsi_threshold", candleLength: 14, rsiLength: 14, stochLength: 14, smoothK: 3, smoothD: 3, ob: 20, os: -20, confirmation: 0, lookback: 5,
  firingBars: 5,
};

/** What "Alert me" saves for a screened configuration: the nightly screen `harsi-signal` reads it
 *  (server/alerts/adapters.ts). `range` is lib/alerts alertRange's answer, `variant` lib/priceVariant's of the input. */
export function harsiScreenSpec(a: {
  tickerList: unknown[]; combinedBasket: unknown; range: { datePreset: string; rollingEnd: boolean };
  state: { runMode: string; frequency: string; resampleMode: unknown; dateRange: unknown; pairTickerA: string; pairTickerB: string };
  variant: unknown; screen: HarsiScreenSpec; firing: { candleSmoothing: number | null; rsiSmoothed: unknown; stochFit: unknown };
  firingFilter: ScreenFiringFilter; firingBars: number; metric?: unknown;
}) {
  const { runMode, frequency, resampleMode, dateRange, pairTickerA, pairTickerB } = a.state;
  const { candleSmoothing, rsiSmoothed, stochFit } = a.firing;
  return {
    tickerList: a.tickerList, combinedBasket: a.combinedBasket, ...a.range,
    settings: { runMode, frequency, resampleMode, dateRange, pairTickerA, pairTickerB, variant: a.variant },
    screen: a.screen, firing: { candleSmoothing, rsiSmoothed, stochFit },
    firingFilter: savedFiringFilter(a.firingFilter), firingBars: a.firingBars,
    // Optional signal metric (absent = price): HA-RSI on the metric.
    ...(a.metric ? { metric: a.metric } : {}),
  };
}

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on beside the configuration (the wait is the page's one Min Hold, HARSI_DEFAULTS.minHold). */
export const HARSI_EVAL_DEFAULTS = { side: "long" as "long" | "short" };
