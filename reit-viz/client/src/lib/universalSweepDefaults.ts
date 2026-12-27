// The Universal Hit-Rate screener (pages/UniversalScreener.tsx): the sweep's settings, their per-bar defaults, the
// values the page opens on, the bar-mode switch, and what its "Alert me" saves. Pure (types only): the page, its
// engine (lib/universalSweep, which re-exports the settings) and the connector's research_screen read it. The
// settings, BAR_MODE_DEFAULTS and DEFAULT_SWEEP_SETTINGS moved here from lib/universalSweep as they stood, and the
// bar-mode switch from the page.
import type { PeerGroupKey } from "@/lib/classTaxonomy";
import type { SignalFamily } from "@/lib/universalSignalCatalog";

export interface SweepSettings {
  mode: "single" | "pair" | "both";
  /** Bar frequency the whole sweep runs on. Weekly/monthly resample every
   *  bundle (price + valuation series) to period-end bars before detection,
   *  and horizons are measured in bars of that frequency via the bar-agnostic
   *  MTF kernel (the shared daily kernel's horizons are hardwired). */
  barMode?: "daily" | "weekly" | "monthly";
  /** HORIZONS label the qualification reads (1W/2W/1M/3M/6M/1Y). */
  horizon: string;
  /** Strict > threshold on the horizon hit rate. */
  hitRateThreshold: number;
  minOccurrences: number;
  /** Signals must have fired at least this often per year of series span. */
  freqFloorPerYear: number;
  /**
   * Family override: valuation extremes (±1.5–2σ multiple z-scores) rarely
   * fire quarterly per ticker, so they get their own, lower floor.
   */
  valuationFreqFloorPerYear: number;
  /**
   * Target favorable excursion in PERCENT units for the UI (5 = +5%); the
   * sweep converts to the kernel's fraction convention (0.05) at the call.
   * A "hit" = the trade saw a ≥ targetPct% favorable move within the horizon.
   */
  targetPct: number;
  cooldown: number;
  /** "Firing now" = last signal within this many bars of the series end. */
  firingLookbackBars: number;
  /** As-of replay (YYYY-MM-DD): every subject's series is cut after this date
   *  before detection, so hit rates and "firing now" are what they were that day. */
  asOf?: string;
  families: SignalFamily[];
  enabledSignalIds: string[];
  /** The metric "Valuation z (any metric)" (val.any_z) runs on; absent = P/FFO FY2.
   *  Left unset at the default so existing scope hashes are unchanged. */
  valAnyMetric?: string;
  /** Technical signals on a METRIC (docs/metric-expansion-partial-plan.md P14): the close-only
   *  technical-family signals detect on this workbook metric instead of price; forward returns
   *  stay on price. Absent = price, so existing scope hashes are unchanged. */
  techSource?: string;
  /** "none" = every pair in the universe (capped), no shared-classification requirement. */
  pairCohortDim: PeerGroupKey | "none";
  /**
   * Where the pair list comes from: all within-cohort combinations, or the
   * cointegration screen's survivors (/api/pairs-screen, isCointegrated ===
   * true, ranked by ADF p-value; resolved at Run time).
   */
  pairSource: "cohort" | "cointegration";
  maxPairs: number;
  /** Global scope only. Null runs every pair, because pages never trim a group. */
  maxPairsGlobal?: number | null;
  minYearsData: number;
}

/**
 * Bar-denominated knobs per bar mode. The daily defaults are impossible on
 * coarser bars — a 10-bar cooldown is 10 MONTHS in monthly mode, capping
 * accepted signal frequency at ~1.2/yr, below the 4/yr floor, so a monthly
 * sweep could never qualify anything. The UI swaps these on bar-mode change
 * when the current values still sit at the old mode's defaults.
 */
export const BAR_MODE_DEFAULTS: Record<
  "daily" | "weekly" | "monthly",
  Pick<SweepSettings, "cooldown" | "firingLookbackBars" | "freqFloorPerYear" | "valuationFreqFloorPerYear" | "minOccurrences">
> = {
  daily: { cooldown: 10, firingLookbackBars: 5, freqFloorPerYear: 4, valuationFreqFloorPerYear: 2, minOccurrences: 8 },
  weekly: { cooldown: 2, firingLookbackBars: 2, freqFloorPerYear: 2, valuationFreqFloorPerYear: 1, minOccurrences: 8 },
  // Monthly floors are deliberately loose — even on 30-year tickers only a
  // couple dozen combos ever fire on monthly bars, at ~0.25-0.7/yr.
  monthly: { cooldown: 1, firingLookbackBars: 2, freqFloorPerYear: 0.25, valuationFreqFloorPerYear: 0.25, minOccurrences: 5 },
};

export const DEFAULT_SWEEP_SETTINGS: SweepSettings = {
  mode: "single",
  barMode: "daily",
  horizon: "3M",
  hitRateThreshold: 0.5,
  minOccurrences: 8,
  freqFloorPerYear: 4,
  valuationFreqFloorPerYear: 2,
  targetPct: 5,
  cooldown: 10,
  firingLookbackBars: 5,
  families: ["technical", "event", "valuation", "fundamental", "pair"],
  enabledSignalIds: [],
  pairCohortDim: "subindustry",
  pairSource: "cohort",
  maxPairs: 400,
  minYearsData: 2,
};

/** The horizons a setup can qualify on (lib/signalUtils HORIZONS' labels, held to them by a test); monthly bars
 *  have no sub-month ones. */
export const UNIVERSAL_HORIZONS = ["1W", "2W", "1M", "3M", "6M", "1Y"] as const;
export const UNIVERSAL_SUB_MONTH_HORIZONS = ["1W", "2W"];
export const UNIVERSAL_BAR_MODES = ["daily", "weekly", "monthly"] as const;

/** A bar-mode change swaps the bar-denominated knobs to the new mode's defaults, but only those still sitting at
 *  the OLD mode's defaults, so a customized value survives the switch. */
export function universalBarModeSettings(prev: SweepSettings, next: NonNullable<SweepSettings["barMode"]>): SweepSettings {
  const prevMode = prev.barMode ?? "daily";
  if (prevMode === next) return prev;
  const from = BAR_MODE_DEFAULTS[prevMode];
  const to = BAR_MODE_DEFAULTS[next];
  const out: SweepSettings = { ...prev, barMode: next };
  for (const k of Object.keys(from) as (keyof typeof from)[]) {
    if (prev[k] === from[k]) (out as any)[k] = to[k];
  }
  // Monthly mode has no sub-month horizons.
  if (next === "monthly" && ["1W", "2W"].includes(out.horizon)) out.horizon = "1M";
  return out;
}

/** The signal families a single-name sweep reads (the page's switches; "pair" reads pairs only). */
export const UNIVERSAL_SINGLE_FAMILIES = ["technical", "event", "valuation", "fundamental"] as const;

/** A sweep's settings built outside the page: the page's opening settings, switched to the bars asked for by the
 *  page's own switch (so the bar-denominated knobs are those bars' defaults), then each value given, as the page's
 *  inputs set them. An empty `signals` is the page's "none picked": the sweep then reads its default signals. */
export function universalSweepSettings(a: {
  barMode: NonNullable<SweepSettings["barMode"]>; horizon?: string; hitRatePct?: number; targetPct?: number; minOccurrences?: number; minPerYear?: number; firingBars?: number;
  families?: SignalFamily[]; signals?: string[];
}): SweepSettings {
  const out: SweepSettings = { ...universalBarModeSettings({ ...DEFAULT_SWEEP_SETTINGS }, a.barMode) };
  if (a.horizon != null) out.horizon = a.horizon;
  if (a.hitRatePct != null) out.hitRateThreshold = a.hitRatePct / 100;
  if (a.targetPct != null) out.targetPct = a.targetPct;
  if (a.minOccurrences != null) out.minOccurrences = Math.max(1, Math.round(a.minOccurrences));
  if (a.minPerYear != null) out.freqFloorPerYear = a.minPerYear;
  if (a.firingBars != null) out.firingLookbackBars = Math.max(1, Math.round(a.firingBars));
  if (a.families) out.families = [...a.families];
  if (a.signals) out.enabledSignalIds = [...a.signals];
  return out;
}

// ─── What the page's "Alert me" saves ─────────────────────────────────────────────────────────────────────────

/** The most setups a nightly screen re-detects. */
export const UNIVERSAL_MAX_SETUPS = 10000;

/** The screen's name on a saved alert, after "Universal · ". `filtered`: column filters are on. */
export const universalScreenLabel = (setups: number, filtered: boolean) => `${setups} setups${filtered ? " (filtered)" : ""}`;

/** What "Alert me" saves (server/alerts/adapters.ts universalScreener reads it): a slim copy of the library (the
 *  fields the nightly re-detection reads, and the labels) and the settings its rows were built with. */
export function universalScreenSpec<T extends object>(lib: T[], built: SweepSettings) {
  return {
    // Slim library: the fields refreshFiringStatus re-detects from + labels.
    rows: lib.map((r) => ({ ...r, allHorizons: [], recentSignalDates: [] })),
    settings: built,
  };
}
/** The line under "Alert me". */
export const universalScreenSummary = (lib: { subject: string }[], built: SweepSettings) =>
  `Every night: re-detect ${lib.length} qualified setup${lib.length === 1 ? "" : "s"} across ${new Set(lib.map((r) => r.subject)).size} subjects on ${built.barMode ?? "daily"} bars and report each new firing (within ${built.firingLookbackBars} bars).`;
