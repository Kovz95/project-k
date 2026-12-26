// The Combo optimizer's settings as the page opens with them (pages/ComboOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";
import type { FilterDef, TriggerDef } from "@/lib/comboSweep";
import type { ScreenCfg as ComboScreenCfg } from "@/lib/comboEngine";

/** Which triggers are swept: every one, or only the buys or the sells (the page's Direction buttons). */
export const COMBO_DIRECTIONS = ["both", "buy", "sell"] as const;
/** The horizon a combination is judged at (the page's Horizon buttons). */
export const COMBO_HORIZONS = ["1M", "2M", "3M", "6M"] as const;
/** How many filters may stand beside a trigger (the page's Max Filters buttons). */
export const COMBO_MAX_FILTERS = [0, 1, 2] as const;
/** What the combinations are ordered by (the page's Rank by menu; lib/forwardReturns RANK_BY_OPTIONS has the same). */
export const COMBO_RANK_BY = ["composite", "hitRate", "avgReturn", "profitFactor"] as const;

export const COMBO_DEFAULTS = {
  horizon: "3M" as (typeof COMBO_HORIZONS)[number],
  rankBy: "composite",
  direction: "both" as (typeof COMBO_DIRECTIONS)[number],
  maxFilters: 2,
  targetReturn: 0.05,
  /** A combination with fewer signals than this isn't kept. */
  minSignals: 15,
  /** Percentage points a filtered combination's hit rate has to add to its trigger's alone. */
  minLift: 0,
  minHold: 1,
  /** How many combinations a name keeps, best first. */
  topN: 10,
  /** The preset the page opens on: its button is lit, and the range read is that preset's. */
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The bars the triggers are read on (it was the page's own line): W/D and M/D read daily bars. */
export const comboResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ── The triggers and the filters (moved from lib/comboSweep as they stood, which re-exports them) ──

/** Build all trigger definitions */
export function buildTriggers(): TriggerDef[] {
  const triggers: TriggerDef[] = [];
  for (const [fast, slow] of [[10, 50], [20, 50], [50, 200]] as [number, number][]) {
    triggers.push({ kind: "golden_cross", label: `Golden ${fast}/${slow}`, direction: "buy", fastPeriod: fast, slowPeriod: slow });
    triggers.push({ kind: "death_cross",  label: `Death ${fast}/${slow}`,  direction: "sell", fastPeriod: fast, slowPeriod: slow });
  }
  for (const period of [20, 50, 200]) {
    triggers.push({ kind: "price_above", label: `Px↑MA${period}`, direction: "buy",  maPeriod: period });
    triggers.push({ kind: "price_below", label: `Px↓MA${period}`, direction: "sell", maPeriod: period });
  }
  for (const period of [20, 50, 200]) {
    triggers.push({ kind: "roc_above_thresh", label: `ROC(${period})↑+5%`, direction: "buy",  rocPeriod: period, threshold: 0.05 });
    triggers.push({ kind: "roc_below_thresh", label: `ROC(${period})↓-5%`, direction: "sell", rocPeriod: period, threshold: 0.05 });
    triggers.push({ kind: "roc_zero_up",      label: `ROC(${period})↑0`,   direction: "buy",  rocPeriod: period });
    triggers.push({ kind: "roc_zero_down",    label: `ROC(${period})↓0`,   direction: "sell", rocPeriod: period });
  }
  triggers.push({ kind: "rsi_cross_up_lo",   label: "RSI(14)↑30", direction: "buy" });
  triggers.push({ kind: "rsi_cross_down_hi", label: "RSI(14)↓70", direction: "sell" });
  return triggers;
}

/** Build all filter definitions */
export function buildFilters(): FilterDef[] {
  const filters: FilterDef[] = [];
  for (const period of [20, 50]) {
    filters.push({ kind: "roc_above", label: `ROC(${period})>+5%`,  period, threshold: 0.05 });
    filters.push({ kind: "roc_above", label: `ROC(${period})>+10%`, period, threshold: 0.10 });
    filters.push({ kind: "roc_below", label: `ROC(${period})<-5%`,  period, threshold: 0.05 });
    filters.push({ kind: "roc_below", label: `ROC(${period})<-10%`, period, threshold: 0.10 });
  }
  filters.push({ kind: "rsi_below", label: "RSI<30", threshold: 30 });
  filters.push({ kind: "rsi_below", label: "RSI<40", threshold: 40 });
  filters.push({ kind: "rsi_above", label: "RSI>60", threshold: 60 });
  filters.push({ kind: "rsi_above", label: "RSI>70", threshold: 70 });
  filters.push({ kind: "rsi_band",  label: "RSI∈[40,60]", bandLow: 40, bandHigh: 60 });
  for (const period of [50, 200]) {
    filters.push({ kind: "price_above_ma", label: `Px>MA${period}`, period });
    filters.push({ kind: "price_below_ma", label: `Px<MA${period}`, period });
  }
  for (const period of [50, 200]) {
    filters.push({ kind: "ma_slope_up",   label: `MA${period}↗`, period, slopeLookback: 5 });
    filters.push({ kind: "ma_slope_down", label: `MA${period}↘`, period, slopeLookback: 5 });
  }
  return filters;
}

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** A screened configuration's name (it was the page's comboConfigLabel, moved as it stood). */
export const comboScreenLabel = (cfg: ComboScreenCfg) => `${cfg.triggerKey}${cfg.filterKeys.length ? " ∧ " + cfg.filterKeys.join(" ∧ ") : ""} [${cfg.direction}]`;

/** The Evaluate inputs as the configuration its Screen runs (it was the page's currentEvalCfg). */
export const comboEvalCfg = (triggerKey: string, filterKeys: string[], direction: "long" | "short"): ComboScreenCfg => ({ triggerKey, filterKeys, direction });

/** The side and the firing window the page opens on (no trigger is picked when it opens). */
export const COMBO_SCREEN_DEFAULTS = { direction: "long" as "long" | "short", firingN: 5 };
