// A setting as page_runs shows it (a page's run, ./pageTools.ts, or a page's nightly screen, ./pageScreens.ts), read
// off its schema: never a second copy of a default or a choice. Also the settings both modules take.
import { z } from "zod";
import { DISLOC_MODES } from "@/lib/correlationRuns";
import { DRIVERS, REGIME_PRESETS, normalizeSpec as normalizeRegimeSpec, type DriverId, type RegimeSpec } from "@shared/macroRegimes";
import { SEASONAL_GRIDS, SEASONAL_LIMITS as SL, type SeasonalGrid } from "@shared/seasonalScan";
import { WALL_SCAN_BOUNDS as WSB, WALL_SCAN_HISTORY, WALL_SCAN_KIND_LABEL, type WallScanDir, type WallScanSeriesMode } from "@/lib/wallScanChoices";
import type { WallScanKind, WallScanOptions } from "@/lib/wallScan";
import { DEFAULT_MTF_SETTINGS as MTF, PAIR_DEFAULT_TARGET, defaultsForBase, horizonsForBase, targetOnScope, type MtfBase, type MtfSettings } from "@/lib/mtfDefaults";
import { isPriceMetric } from "@shared/metricChange";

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

/** MTF Setups' settings (lib/mtfDefaults), as its nightly screen and run_page's mtf_setups take them: the base's word,
 *  each field optional where the base or the scope sets it. */
export const MTF_BASE_WORD: Record<MtfBase, "hourly" | "daily" | "weekly" | "monthly"> = { H: "hourly", D: "daily", W: "weekly", M: "monthly" };
export const MTF_FIELDS = {
  pairs: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).min(1).max(200).optional().describe("\"A/B\": pairs' ratios, in place of names"),
  base: z.enum(["hourly", "daily", "weekly", "monthly"]).default(MTF_BASE_WORD[MTF.baseTf]).describe("the bars the scan steps on"),
  target_pct: z.number().min(0).max(100).optional().describe(`the move a setup must reach, % (${MTF.targetPct}, or ${PAIR_DEFAULT_TARGET} on pairs)`),
  min_occurrences: z.number().int().min(1).max(1000).optional().describe("Min N: the fewest turns a setup qualifies on (by base)"),
  hit_rate_pct: z.number().min(0).max(100).default(MTF.hitRateThreshold * 100).describe("Hit% >: the share of turns reaching the target within the horizon"),
  horizon: z.string().optional().describe(`the horizon the hit rate is read at, one of the base's: ${(["H", "D", "W", "M"] as const).map((b) => `${MTF_BASE_WORD[b]} ${horizonsForBase(b).map((h) => h.label).join("/")}`).join("; ")}`),
  cooldown_bars: z.number().int().min(0).max(1000).optional().describe("base bars skipped after a turn (by base)"),
  freq_floor: z.number().min(0).max(52).optional().describe("the fewest turns a year a setup must average (by base)"),
  deep_scan: z.boolean().default(MTF.deepScan).describe("triples, seeded from the qualified pairs"),
  metric: z.string().min(1).max(80).optional().describe("conditions on this workbook metric instead of price"),
};
type MtfAsk = { pairs?: string[]; base: "hourly" | "daily" | "weekly" | "monthly"; target_pct?: number; min_occurrences?: number; hit_rate_pct: number; horizon?: string; cooldown_bars?: number; freq_floor?: number; deep_scan: boolean; metric?: string };
/** The page's settings as its switches set them, in their order: the scope (pairs swap the default target), the base
 *  (its density defaults), then each field given; and the pairs as legs. `names`: how many names were given beside. */
export function mtfSettingsAsk(s: MtfAsk, names: number): { settings: MtfSettings; pairs?: string[][] } {
  if (s.pairs && names) throw new Error("give names or pairs, one of the two");
  const baseTf = (Object.keys(MTF_BASE_WORD) as MtfBase[]).find((b) => MTF_BASE_WORD[b] === s.base)!;
  if (s.metric && s.pairs) throw new Error("metric is for single names: the page reads a pair's ratio on price");
  if (s.metric && baseTf === "H") throw new Error("metric needs a daily base or longer: the page reads a metric on daily bars and up");
  // The page's switches in order: the scope (pairs swap the default target), the base (its density defaults), then each field.
  let st = targetOnScope({ ...MTF, ...defaultsForBase(baseTf), baseTf }, "single", s.pairs ? (s.pairs.length === 1 ? "pair" : "combos") : "single");
  const horizons = horizonsForBase(baseTf).map((h) => h.label);
  if (s.horizon != null && !horizons.includes(s.horizon)) throw new Error(`horizon on a ${s.base} base is one of ${horizons.join(", ")}`);
  st = {
    ...st, hitRateThreshold: s.hit_rate_pct / 100, deepScan: s.deep_scan,
    ...(s.target_pct != null ? { targetPct: s.target_pct } : {}), ...(s.min_occurrences != null ? { minOccurrences: s.min_occurrences } : {}),
    ...(s.horizon != null ? { horizonLabel: s.horizon } : {}), ...(s.cooldown_bars != null ? { cooldownBars: s.cooldown_bars } : {}),
    ...(s.freq_floor != null ? { freqFloorPerYear: s.freq_floor } : {}), ...(s.metric && !isPriceMetric(s.metric) ? { condMetric: s.metric } : {}),
  };
  const pairs = s.pairs?.map((p: string) => p.split("/").map((t) => t.trim().toUpperCase()));
  return { settings: st, ...(pairs ? { pairs } : {}) };
}

/** The Walls page's scan panel (lib/wallScanChoices), as run_page's wall_scan and the wall's nightly screen take it;
 *  a field left out is the panel's opening value (lib/wallScan DEFAULT_WALL_SCAN, read in the worker). */
const WALL_SCAN_KINDS = Object.keys(WALL_SCAN_KIND_LABEL) as [WallScanKind, ...WallScanKind[]];
export const WALL_SCAN_FIELDS = {
  patterns: z.boolean().optional().describe("chart patterns (Pattern Recognition)"), trendlines: z.boolean().optional().describe("trendlines (Trendlines v2)"),
  levels: z.boolean().optional().describe("horizontal S/R level breaks"), macd_sr: z.boolean().optional().describe("MACD S/R levels (off on the panel)"),
  intact: z.boolean().optional().describe("also list key lines and levels that haven't broken, with distance"),
  series: z.enum(["tile", "close"]).default("tile").describe("each tile's plotted metric, or the share price"),
  bars: z.enum(["daily", "weekly"]).optional().describe("daily, or each completed week's last value"),
  recent_bars: z.number().int().min(WSB.recentBars[0]).max(WSB.recentBars[1]).optional().describe("a pattern must complete, a line break, within this many trading days"),
  sensitivity: z.number().min(WSB.sensitivity[0]).max(WSB.sensitivity[1]).optional().describe("pattern sensitivity: 0 strict … 100 loose"),
  near_pct: z.number().min(WSB.nearPct[0]).max(WSB.nearPct[1]).optional().describe("\"at trendline\": the last value within this % of the line"),
  history: z.number().int().refine((d) => WALL_SCAN_HISTORY.some((h) => h.bars === d), `history is one of ${WALL_SCAN_HISTORY.map((h) => h.bars).join(", ")} trading days (0 = all)`).optional(),
  kinds: z.array(z.enum(WALL_SCAN_KINDS)).min(1).optional().describe(`the kinds listed (${WALL_SCAN_KINDS.map((k) => `${k}: ${WALL_SCAN_KIND_LABEL[k]}`).join(", ")}); left out, all`),
  direction: z.enum(["all", "bull", "bear"]).default("all"),
};
type WallScanAsk = { [K in keyof typeof WALL_SCAN_FIELDS]?: unknown } & { series: WallScanSeriesMode; direction: WallScanDir; kinds?: WallScanKind[] };
/** What was asked, as the panel holds it: the options changed (the rest the panel's), the series, the kinds ticked, the side. */
export function wallScanAsk(a: WallScanAsk): { opts: Partial<WallScanOptions>; seriesMode: WallScanSeriesMode; kinds: Record<WallScanKind, boolean> | null; dir: WallScanDir } {
  const opts: Partial<WallScanOptions> = Object.fromEntries(Object.entries({
    patterns: a.patterns, trendlines: a.trendlines, levels: a.levels, macdSr: a.macd_sr, intact: a.intact, bars: a.bars === "daily" ? undefined : a.bars,
    recentBars: a.recent_bars, sensitivity: a.sensitivity, nearPct: a.near_pct, historyBars: a.history,
  }).filter(([, v]) => v !== undefined));
  return { opts, seriesMode: a.series, kinds: a.kinds ? Object.fromEntries(WALL_SCAN_KINDS.map((k) => [k, a.kinds!.includes(k)])) as Record<WallScanKind, boolean> : null, dir: a.direction };
}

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
