// A setting as page_runs shows it (a page's run, ./pageTools.ts, or a page's nightly screen, ./pageScreens.ts), read
// off its schema: never a second copy of a default or a choice. Also the settings both modules take.
import { z } from "zod";
import { DISLOC_MODES } from "@/lib/correlationRuns";
import { DRIVERS, REGIME_PRESETS, normalizeSpec as normalizeRegimeSpec, type DriverId, type RegimeSpec } from "@shared/macroRegimes";
import { SEASONAL_GRIDS, SEASONAL_LIMITS as SL, type SeasonalGrid } from "@shared/seasonalScan";

type Row = Record<string, any>;

/** Correlation's Dislocations fields, as its run (dislocation_scan) and its nightly screen take them: within the tab's
 *  clamps (lib/correlationRuns dislocParams). */
export const DISLOC_SETTINGS = {
  mode: z.enum(DISLOC_MODES as [string, ...string[]]), window: z.number().int().min(20).max(500),
  z: z.number().min(0.5).max(10), anchor: z.number().min(0.1).max(10), min_baseline: z.number().min(0).max(0.9), base: z.enum(["daily", "weekly"]),
};

/** A macro regime as Performance › Regimes sets one, as its reading (macro_regimes) and its nightly screen take it: a
 *  preset, or a driver read one way, with any of the page's settings on top. */
export const REGIME_FIELDS = {
  preset: z.enum(REGIME_PRESETS.map((p) => p.key) as [string, ...string[]]).optional(), driver: z.enum(Object.keys(DRIVERS) as [string, ...string[]]).optional(), mode: z.enum(["direction", "level", "percentile"]).optional(),
  transform: z.enum(["yoy", "ann3m", "ann6m"]).optional(), lookback_days: z.number().int().min(5).max(730).optional(), band: z.number().min(0).optional(),
  hi: z.number().optional(), lo: z.number().optional(), pct_years: z.number().int().min(0).max(30).optional(), pct_hi: z.number().min(1).max(99).optional(), pct_lo: z.number().min(1).max(99).optional(),
  confirm_days: z.number().int().min(0).max(120).optional(),
};
export type RegimeAsk = {
  preset?: string; driver?: string; mode?: "direction" | "level" | "percentile"; transform?: "yoy" | "ann3m" | "ann6m"; lookback_days?: number; band?: number; hi?: number; lo?: number;
  pct_years?: number; pct_hi?: number; pct_lo?: number; confirm_days?: number;
};
/** The page's own spec: a preset's, or the driver's defaults (shared/macroRegimes normalizeSpec), with what was given on top. */
export function regimeSpecOf(a: RegimeAsk): RegimeSpec {
  const from = a.preset ? REGIME_PRESETS.find((p) => p.key === a.preset)!.spec : normalizeRegimeSpec({ driver: a.driver as DriverId, mode: a.mode });
  const given = Object.fromEntries(Object.entries({
    mode: a.mode, transform: a.transform, lookbackDays: a.lookback_days, band: a.band, hi: a.hi, lo: a.lo, pctYears: a.pct_years, pctHi: a.pct_hi, pctLo: a.pct_lo, confirmDays: a.confirm_days,
  }).filter(([, v]) => v !== undefined));
  return normalizeRegimeSpec({ ...from, ...given });
}

/** Seasonal Patterns' scan settings within the page's fields' limits (shared/seasonalScan SEASONAL_LIMITS), as the
 *  seasonality tool's course study and the Upcoming panel's nightly screen take them. */
export const SEASONAL_SCAN_FIELDS = {
  min_days: z.number().int().min(SL.minDays).max(SL.maxDays), max_days: z.number().int().min(SL.minDays).max(SL.maxDays),
  lengths: z.number().int().min(1).max(SL.maxSteps), starts: z.enum(SEASONAL_GRIDS.map((g) => g.key) as [SeasonalGrid, ...SeasonalGrid[]]),
  min_years: z.number().int().min(SL.minYears).max(SL.maxYears), distinct: z.boolean(),
};

/** The workbook's classification levels, as the pages' "within" and group settings take them. */
export const CLASS_LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;

/** One of the Analogs page's conditions, as its run (./pageTools.ts) and its nightly screen (./pageScreens.ts) take it. */
export const ANALOG_CONDITION = z.object({
  measure: z.string().min(1).max(40).describe("the page's measure id: rsi, madist, macro, metric…; an unknown one is refused with the list and each one's settings"),
  params: z.record(z.union([z.number(), z.string()])).optional().describe("its settings, e.g. { period: 14 }; tf 'W' or 'M' reads it on weekly or monthly bars"),
  mode: z.enum(["near", "nearPct", "percentile", "decile", "range", "exact", "state"]).optional().describe("how a past bar matches today's reading (default: the measure's)"),
  width: z.number().min(0).max(1000).optional().describe("± for near, ±% for nearPct, ± percentile points for percentile"),
  lo: z.number().optional(), hi: z.number().optional(), direction: z.enum(["any", "rising", "falling"]).optional(),
}).strict();

/** One of a page's numeric choices: the select's values, its default the page's. */
export const choiceOf = (vals: readonly (number | { value: number })[], dflt: number) => {
  const lits = vals.map((v) => z.literal(typeof v === "number" ? v : v.value));
  return z.union(lits as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(dflt);
};

export function settingOf(schema: z.ZodTypeAny): Row {
  let s = schema, dflt: unknown, optional = false;
  for (;;) {
    if (s instanceof z.ZodDefault) { dflt = s._def.defaultValue(); s = s._def.innerType; } else if (s instanceof z.ZodOptional) { optional = true; s = s.unwrap(); } else break;
  }
  const out: Row = s instanceof z.ZodEnum ? { type: "choice", choices: [...s.options] }
    : s instanceof z.ZodUnion && (s.options as z.ZodTypeAny[]).every((o) => o instanceof z.ZodLiteral) ? { type: "choice", choices: (s.options as z.ZodLiteral<unknown>[]).map((o) => o.value) }
    : s instanceof z.ZodNumber ? { type: s.isInt ? "whole number" : "number", ...(s.minValue !== null ? { min: s.minValue } : {}), ...(s.maxValue !== null ? { max: s.maxValue } : {}) }
    : s instanceof z.ZodBoolean ? { type: "true or false" }
    : s instanceof z.ZodString ? { type: "text" }
    : s instanceof z.ZodArray ? { type: "list", of: settingOf(s.element), ...(s._def.maxLength ? { at_most: s._def.maxLength.value } : {}) }
    : s instanceof z.ZodObject ? { type: "object", fields: Object.fromEntries(Object.entries(s.shape as z.ZodRawShape).map(([n, f]) => [n, settingOf(f as z.ZodTypeAny)])) }
    : s instanceof z.ZodUnion ? { type: "one of", options: (s.options as z.ZodTypeAny[]).map(settingOf) }
    : s instanceof z.ZodLiteral ? { type: "exactly", value: s.value }
    : s instanceof z.ZodRecord ? { type: "object of names to values" }
    : { type: "value" };
  return { ...out, ...(dflt !== undefined ? { default: dflt } : {}), ...(dflt === undefined && !optional ? { required: true } : {}), ...(schema.description || s.description ? { what: schema.description ?? s.description } : {}) };
}
