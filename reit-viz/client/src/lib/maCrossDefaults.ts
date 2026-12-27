// The MA Crossover optimizer's settings as the page opens with them (pages/MACrossoverOptimizer.tsx), in one
// place: the page's state starts here, and a run made off the page (the connector's `ma_cross`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { ComboLeg, IndicatorSpec } from "@/lib/maSweep";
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

/** The optimizer's signals, in the order of the page's Signal buttons. */
export const MA_SIGNAL_TYPES = ["crossover", "price_cross", "triple_price", "ma_stack", "combo", "slope_curvature", "indicator_cross"] as const;
/** What a slope or an indicator signal reads of its average (the page's Family buttons). */
export const MA_SIGNAL_FAMILIES = ["price_cross", "slope", "curvature", "all"] as const;
/** What an indicator signal runs its average on (the page's Source menu). */
export const MA_INDICATOR_SOURCES = ["roc", "rsi", "momentum", "price"] as const;
/** A configuration's sides (lib/maSweep's categories): the long ones and the short ones. A short side's target is a fall. */
export const MA_BULL_CATEGORIES = ["golden_cross", "price_above", "combo_bull", "slope_up", "accel_up", "px3_bull", "stack_bull"];
export const MA_BEAR_CATEGORIES = ["death_cross", "price_below", "combo_bear", "slope_down", "accel_down", "px3_bear", "stack_bear"];
/** The limits of the page's inputs: a combo leg's lengths, the slope's look-back, an indicator's period, and each
 *  average's own parameters. */
export const MA_CROSS_LIMITS = {
  legPeriod: [2, 400], slopeLookback: [1, 100], indicatorPeriod: [1, 200],
  framaFC: [1, 200], framaSC: [2, 500], t3Vf: [0, 1], almaOffset: [0, 1], almaSigma: [0.5, 50],
} as const;

/** The bars a frequency reads its prices on (the page's `timeframeMode`). */
export const maCrossTimeframe = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

/** The lengths the crossover sweep reads (fast against slow) and the price-cross sweep's (lib/maSweep reads these). */
export const FAST_PERIODS = [10, 20, 50];
export const SLOW_PERIODS = [50, 100, 200];
export const PRICE_CROSS_PERIODS = new Array(100).fill(0).map((_, i) => (i + 1) * 2);

/** A crossover configuration's name, as the sweep names it and the screen looks it up. */
export const maCrossLabel = (fastType: string, slowType: string, fast: number, slow: number) =>
  (fastType === slowType ? `${fastType} ${fast}/${slow}` : `${fastType}${fast}/${slowType}${slow}`);
/** A price-cross configuration's name. */
export const maPriceCrossLabel = (type: string, period: number) => `Price × ${type} ${period}`;

// The other signals' names, moved from lib/maSweep as they stood (it re-exports them under its own names): the sweep
// names a configuration with them, and a screen made off the page looks it up by the same name.
/** The sets of three lengths the three-average signals sweep. One MA type per configuration (all three lines share
 *  it): mixing types across three lines would be 12³ type combos per period triple, too heavy to sweep per name. */
export const MA_TRIPLE_PERIODS: [number, number, number][] = [
  [5, 20, 50], [10, 20, 50], [10, 50, 100], [10, 50, 200],
  [20, 50, 100], [20, 50, 200], [20, 100, 200], [50, 100, 200],
];
/** A three-average configuration's name. Side-neutral: each config is scored for BOTH long and short. */
export function maTripleLabel(signalType: string, maType: string, p: [number, number, number], withPrice: boolean): string {
  return signalType === "triple_price"
    ? `Px vs ${maType} ${p[0]}/${p[1]}/${p[2]}`
    : `${maType} ${p[0]}/${p[1]}/${p[2]} stack${withPrice ? " +Px" : ""}`;
}
export const MA_FAMILY_LABELS: Record<string, string> = {
  price_cross: "Price Cross",
  slope: "Slope",
  curvature: "Curvature",
  all: "All",
};
/** The slow average's type of a combo leg: its own, or the fast one's. */
export function maLegSlowType(leg: ComboLeg): string {
  return leg.slowMaType ?? leg.maType;
}
/** A combo leg in the page's words. */
export function maLegLabel(leg: ComboLeg): string {
  const op = leg.polarity === "above" ? ">" : "<";
  return leg.kind === "price_cross"
    ? `Px ${op} ${leg.maType}${leg.fastPeriod}`
    : `${leg.maType}${leg.fastPeriod} ${op} ${maLegSlowType(leg)}${leg.slowPeriod}`;
}
/** An indicator's name. */
export function maIndicatorName(spec: IndicatorSpec): string {
  if (spec.kind === "price") return "Price";
  const p = spec.period ?? 14;
  return spec.kind === "roc"
    ? `ROC(${p})`
    : spec.kind === "rsi"
    ? `RSI(${p})`
    : spec.kind === "momentum"
    ? `Momentum(${p})`
    : "Price";
}
/** A combo's name, a slope configuration's and an indicator configuration's. */
export const maComboLabel = (legA: ComboLeg, legB: ComboLeg) => `${maLegLabel(legA)} ∧ ${maLegLabel(legB)}`;
export const maSlopeLabel = (type: string, period: number, family: string) => `${type}(${period}) ${MA_FAMILY_LABELS[family]}`;
export const maIndicatorCrossLabel = (indicatorName: string, type: string, period: number, family: string) => `${indicatorName} × ${type}${period} ${MA_FAMILY_LABELS[family]}`;

/** The Screen's "Firing now" choices: every name with a signal, a fresh cross on the screen's side, or standing on it. */
export type MaFiringFilter = "all" | "fresh" | "state";
export const MA_CROSS_SCREEN_DEFAULTS = { firingFilter: "fresh" as MaFiringFilter, side: "long" as "long" | "short" };

/** The signal types whose current signal says whether it is a fresh cross (lib/maCrossEngine hasFreshInfo reads this). */
export const MA_FRESH_SIGNAL_TYPES = ["crossover", "price_cross", "combo", "triple_price", "ma_stack"];

export interface MaCrossScreen { label: string; side: "long" | "short"; signalType: string }
/** The screen's name on a saved alert and in the panel's heading. */
export const maCrossScreenName = (c: { label: string; side: string }) => `${c.label} [${c.side}]`;

/** What the page's "Alert me" saves for a screened configuration (server/alerts/adapters.ts maCrossSignal reads it):
 *  the optimizer's whole run as it stands, the configuration to read out of it, and the firing filter. */
export function maCrossScreenSpec(a: {
  list: unknown[]; combinedBasket: unknown; range: { datePreset: string; rollingEnd: boolean };
  state: {
    mode: string; pairTickerA: string; pairTickerB: string; dateRange: unknown; inputSelection: unknown; timeframeMode: unknown; frequency: string;
    returnBasis: unknown; peerLevel: unknown; signalType: string; signalFamily: unknown; framaFC: number; framaSC: number; t3Vf: number;
    almaOffset: number; almaSigma: number; slopeLookback: number; indicatorSource: unknown; indicatorSourcePeriod: number; maType: unknown;
    legA: unknown; legB: unknown; returnMode: unknown; bandMin: number; bandMax: number; targetReturn: number; minHold: number;
  };
  maScope: string; screen: MaCrossScreen; firingFilter: MaFiringFilter; metric?: unknown;
}) {
  const {
    mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel,
    signalType, signalFamily, framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
    maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold,
  } = a.state;
  return {
    list: a.list, combinedBasket: a.combinedBasket, ...a.range,
    settings: {
      mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel,
      scopeTypes: a.maScope === "all" ? [...MA_TYPES] : [a.maScope],
      signalType, signalFamily, framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
      maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold,
    },
    screen: { label: a.screen.label, side: a.screen.side, signalType: a.screen.signalType },
    firingFilter: a.firingFilter,
    ...(a.metric ? { metric: a.metric } : {}),
  };
}
/** The line under "Alert me". */
export const maCrossScreenSummary = (names: number, c: MaCrossScreen, firingFilter: MaFiringFilter) =>
  `Every night: re-run this optimizer on ${names} name${names === 1 ? "" : "s"} and report names where ${c.label} is ${firingFilter === "state" ? "in" : "firing"} ${c.side === "long" ? "long" : "short"}${firingFilter === "fresh" && MA_FRESH_SIGNAL_TYPES.includes(c.signalType) ? " (a fresh cross)" : ""}.`;

/** A current signal's own figures as one line: the price against its average, or the fast average against the slow
 *  one, and the bars they were read on. `d` is a sweep's `currentDetailByConfig` entry (lib/maSweep); `money` is
 *  off for a metric signal, which is not a price. The page's results table, its Screen and the nightly screen's
 *  Inbox card all word it here. */
export function maSignalDetailText(d: Record<string, any> | null | undefined, money = true): string | null {
  if (!d) return null;
  const cur = money ? "$" : ""; // a metric signal (M5) is not a price
  const fmt = (x: any) => (x === undefined || !Number.isFinite(x) ? "–" : x >= 1e3 ? `${cur}${x.toFixed(0)}` : x >= 10 ? `${cur}${x.toFixed(2)}` : `${cur}${x.toFixed(3)}`);
  const fq = d.freq === "weekly" ? "weekly" : d.freq === "monthly" ? "monthly" : d.freq === "weekly_on_daily" ? "weekly→daily" : d.freq === "monthly_on_daily" ? "monthly→daily" : "daily";
  return d.ma !== undefined && d.maType && d.fastPeriod !== undefined
    ? `${fmt(d.price)} vs ${d.maType}${d.fastPeriod} ${fmt(d.ma)} · ${fq}`
    : d.fastMA !== undefined && d.slowMA !== undefined && d.fastType && d.slowType
    ? `${d.fastType}${d.fastPeriod} ${fmt(d.fastMA)} vs ${d.slowType}${d.slowPeriod} ${fmt(d.slowMA)} · ${fq}`
    : d.price !== undefined
    ? `${fmt(d.price)} · ${fq}`
    : null;
}

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on: the side, and the configuration's own inputs (the three-average signals read `midPeriod` and `withPrice`). */
export const MA_CROSS_EVAL_DEFAULTS = { side: "long" as "long" | "short", fastPeriod: 50, slowPeriod: 200, midPeriod: 100, withPrice: false, slowMaType: "SMA" };
