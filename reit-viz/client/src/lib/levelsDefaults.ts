// The Levels & Trendlines page's settings as it opens with them (pages/LevelsAndTrendlines.tsx), the detectors'
// opening configs it builds on, and what its "Alert me" saves, in one place: the page's state starts here, and a
// screen made off the page (the connector's `research_screen`) builds the same spec. Types only are imported.
import type { AlertUniverse } from "@shared/alerts";
import type { TrendlineConfig } from "@/lib/trendlines";

// ─── The detectors' opening configs (moved from lib/keyTechnicals, lib/srLevels and lib/trendlines as they stood;
//     each re-exports its own) ────────────────────────────────────────────────────────────────────────────────────

export const KEY_DEFAULTS = {
  /** Charts budget: diagonals PER SIDE (the TradingView engine's `maxline`, so
   *  up to 3 support + 3 resistance), 2 support + 2 resistance levels, 2 patterns. */
  maxDiagonals: 3,
  levelsPerSide: 2,
  maxPatterns: 2,
  /** "Recent" window in bars (1 = last candle only). */
  lookbackBars: 20,
  /** Same scale/default as the Charts Pattern panel. */
  patternSensitivity: 60,
  /** Horizontal levels further than this from the last close are not "key". */
  maxLevelDistPct: 0.15,
  /** Patterns must have formed within this many bars to still count. */
  patternMaxAgeBars: 120,
  /** A break needs a close ≥ this fraction beyond the line; the side only flips
   *  back after an equally clear close the other way (hysteresis), so price
   *  wobbling around a line isn't a stream of "breaks". */
  breakPct: 0.005,
};

/** Support / resistance detection (lib/srLevels detectSRLevels). */
export const DEFAULT_SR_CONFIG = {
  tolerancePct: 0.005,
  bounceLookahead: 5,
  bounceThresholdPct: 0.015,
  holdBars: 5,
  pivotLeft: 5,
  pivotRight: 5,
  pivotClusterPct: 0.01,
  enableHorizontal: true,
  enableMA: true,
  enableFib: true,
  maTypes: ["SMA", "EMA", "WMA", "HMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"],
  maPeriods: [20, 50, 100, 200],
  fibLookbackBars: 252,
  minTouches: 3,
  // Opt-in touch-counting fixes used by evaluateTouches (horizontal + fib
  // levels, and Fib Analysis). Off by default so Levels & Trendlines, Charts
  // S/R, Level Proximity, walls, etc. keep their existing numbers.
  /** Count a run of consecutive near-level bars as ONE touch (the run's first bar). */
  mergeTouchRuns: false,
  /** Include touches whose best move went through the level (negative) in avgBounceMagnitudePct. */
  includeNegativeBounces: false,
  /** Date (YYYY-MM-DD) recency / daysSinceLastTouch are measured from; "" = today. */
  asOfDate: "" as string,
};

/** Trendlines v2 detection (lib/trendlines detectTrendlines). */
export const TrendlinesPanel: TrendlineConfig = {
  tvPivotPeriod: 20,
  tvPivotCount: 3,
  tvMaxLines: 3,
  tvTolPct: 0,
  tvKeepBrokenBars: 250,
  topN: 10,
  filterBrokenLines: false,
};

// ─── The page ─────────────────────────────────────────────────────────────────────────────────────────────────

export const LEVELS_DEFAULTS = {
  source: "universe",
  datePreset: "3y",
  timeframe: "daily",
  scanHorizontal: true, scanMA: true, scanFib: true, scanTrendlines: true,
  scanDonchian: true, donchianNs: [20, 55, 252], scanSqueeze: true, squeezePctile: 20,
  scanPatterns: true, patternSens: KEY_DEFAULTS.patternSensitivity,
  scanMacdSr: false, macdSrFast: 12, macdSrSlow: 26, macdSrSignal: 9, macdSrOscMa: "EMA" as "EMA" | "SMA", macdSrSigMa: "EMA" as "EMA" | "SMA", macdSrBreakRule: "wick" as "wick" | "close",
  /** The crossing screener's window in bars. */
  lookback: 20,
  /** A break needs a close at least this percent beyond the line. */
  breakPctUi: KEY_DEFAULTS.breakPct * 100,
  minScore: 0,
  /** Main lines only: the top few per kind. */
  topN: KEY_DEFAULTS.maxDiagonals,
  srTolerancePct: 0.5, srBounceThresholdPct: 1.5, srBounceLookahead: 5, srHoldBars: 5, srMinTouches: 3, srPivotLeft: 5, srPivotRight: 5,
  maTypesList: DEFAULT_SR_CONFIG.maTypes, maPeriodsList: DEFAULT_SR_CONFIG.maPeriods,
  tlTvPeriod: 20, tlTvCount: 3, tlTvTolPct: 0, tlFilterBroken: false,
};

/** The N-bar high / low lengths the page's checkboxes offer, and the MA periods of its MA-level buttons. */
export const LEVELS_DONCHIAN_NS = [20, 55, 252] as const;
export const LEVELS_MA_PERIODS = [10, 20, 50, 100, 150, 200];

/** The MACD-cross levels' settings as the scan reads them (lib/macdSrLevels MacdSrConfig). */
export const levelsMacdSrConfig = (a: { macdSrFast: number; macdSrSlow: number; macdSrSignal: number; macdSrOscMa: "EMA" | "SMA"; macdSrSigMa: "EMA" | "SMA"; macdSrBreakRule: "wick" | "close" }) =>
  ({ fast: a.macdSrFast, slow: a.macdSrSlow, signal: a.macdSrSignal, oscMa: a.macdSrOscMa, sigMa: a.macdSrSigMa, breakRule: a.macdSrBreakRule });

/** The page's S/R knobs (percents as typed) as the detector's config. */
export function levelsSrConfig(a: {
  srTolerancePct: number; srBounceThresholdPct: number; srBounceLookahead: number; srHoldBars: number; srMinTouches: number; srPivotLeft: number; srPivotRight: number;
  scanHorizontal: boolean; scanMA: boolean; scanFib: boolean; maTypesList: string[]; maPeriodsList: number[];
}) {
  return {
    ...(DEFAULT_SR_CONFIG as any),
    tolerancePct: a.srTolerancePct / 100,
    bounceThresholdPct: a.srBounceThresholdPct / 100,
    bounceLookahead: a.srBounceLookahead,
    holdBars: a.srHoldBars,
    minTouches: a.srMinTouches,
    pivotLeft: a.srPivotLeft,
    pivotRight: a.srPivotRight,
    enableHorizontal: a.scanHorizontal,
    enableMA: a.scanMA,
    enableFib: a.scanFib,
    maTypes: a.maTypesList,
    maPeriods: a.maPeriodsList,
  };
}

/** The page's trendline knobs as the detector's config. */
export function levelsTrendlineConfig(a: { tlTvPeriod: number; tlTvCount: number; tlTvTolPct: number; topN: number; tlFilterBroken: boolean }) {
  return {
    ...(TrendlinesPanel as any),
    tvPivotPeriod: a.tlTvPeriod,
    tvPivotCount: a.tlTvCount,
    tvTolPct: a.tlTvTolPct / 100,
    topN: a.topN,
    filterBrokenLines: a.tlFilterBroken,
  };
}

/** Which detectors are on, and whether a run is one kind alone (which names the alert). */
export function levelsDetectors(a: {
  scanHorizontal: boolean; scanMA: boolean; scanFib: boolean; scanTrendlines: boolean; scanDonchian: boolean; donchianNs: number[]; scanSqueeze: boolean; scanPatterns: boolean; scanMacdSr: boolean;
}) {
  const anyLevelScan = a.scanHorizontal || a.scanMA || a.scanFib;
  const anyBreakoutScan = (a.scanDonchian && a.donchianNs.length > 0) || a.scanSqueeze || a.scanPatterns;
  const anyDetector = anyLevelScan || a.scanTrendlines || anyBreakoutScan || a.scanMacdSr;
  const trendlinesOnly = a.scanTrendlines && !anyLevelScan && !a.scanDonchian && !a.scanSqueeze && !a.scanPatterns && !a.scanMacdSr;
  const levelsOnly = a.scanHorizontal && !a.scanMA && !a.scanFib && !a.scanTrendlines && !a.scanDonchian && !a.scanSqueeze && !a.scanPatterns && !a.scanMacdSr;
  const macdSrOnly = a.scanMacdSr && !anyLevelScan && !a.scanTrendlines && !a.scanDonchian && !a.scanSqueeze && !a.scanPatterns;
  return { anyLevelScan, anyBreakoutScan, anyDetector, trendlinesOnly, levelsOnly, macdSrOnly };
}

/** The Universe scope's name on an alert: the first class chips, or "universe", and how many names. */
export function levelsUniverseLabel(chips: string[], queuedCount: number): string {
  const base = chips.length ? chips.slice(0, 2).join(", ") + (chips.length > 2 ? ` +${chips.length - 2}` : "") : "universe";
  return `${base} (${queuedCount})`;
}

/** The alert's name: what breaks it reports, then the scope. */
export const levelsScreenName = (only: { trendlinesOnly: boolean; levelsOnly: boolean; macdSrOnly: boolean }, scopeLabel: string) =>
  (only.trendlinesOnly ? `Trendline breaks · ${scopeLabel}` : only.levelsOnly ? `Level breaks · ${scopeLabel}` : only.macdSrOnly ? `MACD S/R breaks · ${scopeLabel}` : `Levels breakouts · ${scopeLabel}`);

/** What the page's "Alert me" saves (server/alerts/adapters.ts levelsBreakouts reads it). `items`: the names of a
 *  frozen list (nothing for a pair combo, which is resolved again each night); `dateRange`: a custom range, else
 *  null (a preset is measured again from each night's date); `metric`: the series read where it isn't the price. */
export function levelsScreenSpec(a: {
  items: unknown[]; universe: AlertUniverse; datePreset: string; dateRange: unknown;
  anyLevelScan: boolean; scanTrendlines: boolean; scanDonchian: boolean; donchianNs: number[]; scanSqueeze: boolean; squeezePctile: number; scanPatterns: boolean; patternSens: number; breakPctUi: number;
  scanHorizontal: boolean; scanMacdSr: boolean; macdSrConfig: unknown; lookback: number; timeframe: string; srConfig: unknown; trendlineConfig: unknown; topN: number; minScore: number; source: string;
  metric: string | null;
}) {
  return {
    items: a.items,
    universe: a.universe,
    datePreset: a.datePreset, dateRange: a.datePreset === "custom" ? a.dateRange : null,
    params: {
      anyLevelScan: a.anyLevelScan, scanTrendlines: a.scanTrendlines, scanDonchian: a.scanDonchian, donchianNs: a.donchianNs, scanSqueeze: a.scanSqueeze, squeezePctile: a.squeezePctile,
      scanPatterns: a.scanPatterns, patternSens: a.patternSens, breakPctUi: a.breakPctUi,
      includeCurrent: false, scanHorizontal: a.scanHorizontal, scanMacdSr: a.scanMacdSr, macdSrConfig: a.macdSrConfig, lookback: a.lookback, timeframe: a.timeframe, srConfig: a.srConfig,
      trendlineConfig: a.trendlineConfig, topN: a.topN, minScore: a.minScore, source: a.source,
      ...(a.metric ? { metric: a.metric } : {}),
    },
  };
}

/** The state a nightly screen reopens the page with: the page's saved settings without the date range's two days.
 *  A preset's range is measured again on the day the screen is reopened, as the nightly run measures it; kept, it
 *  would end on the day the screen was saved. */
export function levelsAlertConfig<T extends { dateRange?: unknown }>(state: T): Omit<T, "dateRange"> {
  const { dateRange: _range, ...rest } = state;
  return rest;
}

/** The line under "Alert me". */
export function levelsScreenSummary(a: { trendlinesOnly: boolean; levelsOnly: boolean; universeKind: AlertUniverse["kind"]; queuedCount: number; scopeLabel: string; lookback: number }): string {
  const { queuedCount, scopeLabel, lookback } = a;
  const on = a.universeKind === "list" ? `${queuedCount} name${queuedCount === 1 ? "" : "s"}` : `${scopeLabel} (${a.universeKind === "pairCombo" ? "legs re-filtered nightly" : "live membership"}, ${queuedCount} today)`;
  return a.trendlinesOnly
    ? `Every night: re-draw the Trendlines v2 lines on ${on} and report NEW breaks — support lines broken down, resistance lines broken up — within ${lookback} bar${lookback === 1 ? "" : "s"}.`
    : a.levelsOnly
    ? `Every night: re-detect the horizontal support / resistance levels on ${on} and report NEW breaks — support broken down, resistance broken up — within ${lookback} bar${lookback === 1 ? "" : "s"}.`
    : `Every night: run these detectors on ${on} and report NEW breaks (levels, trendlines, Donchian / squeeze breakouts, pattern breakouts) within ${lookback} bars.`;
}
