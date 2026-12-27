// The connector's tools for the pages outside Research that compute in the browser (docs/mcp-full-app-plan.md B6),
// one set for every page, as research_pages and research_optimize are for the Research hub (B2):
//
//   page_runs  the runs, the page each comes from, and a run's settings with the page's defaults
//   run_page   one run, by the page's own code, with its settings held to the page's
//
// A run joins by one entry in PAGE_TOOLS below: its settings (a strict object; a default the page's) and how it asks
// its run in the screens' worker (server/alerts/pageRuns.ts PAGE_RUNS) and shapes the answer. The run itself is
// never written here: it is the page's code, run in the worker through a try, one at a time, nothing stored.
import { z } from "zod";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import { CORR_MODES, CORR_SAMPLES, DISLOC_DEFAULTS, DISLOC_MODES, MATRIX_DEFAULTS, PAIRWISE_DEFAULTS } from "@/lib/correlationRuns";
import { SIMILAR_SETUPS_CHOICES as SS_CHOICES, SIMILAR_SETUPS_DEFAULTS as SS } from "@/lib/similarSetupsDefaults";
import { SETUPS_SCREEN_CHOICES as ST_CHOICES, SETUPS_SCREEN_DEFAULTS as ST } from "@/lib/setupsScreenDefaults";
import { algoKeys, defaultFeatures as SS_FEATURES, featureKeys, featurePresets, timeFeatureMeta } from "@/lib/similarSetupsAlgorithms";
import * as SG from "@/lib/sigmaDefaults";
import { FUND_CONDITION_KINDS, METRIC_COND_OPS, STUDY_CONDITION_TYPES } from "@/lib/studyConditions";
import { RM_COLUMNS } from "@/lib/rankMatrix";
import { PM_COLUMNS } from "@/lib/pairMatrix";
import { DEFAULT_VAL_CFG, VAL_EVERY, VAL_LIMITS } from "@/lib/rankingValidateDefaults";
import { VRR_DEFAULTS as VRR, VRR_BASES, VRR_IND_BASES, VRR_LEVEL_MODES, VRR_PAIR_BASES, VRR_RET_BARS, HORIZONS as VRR_HORIZONS, LOOKBACKS as VRR_LOOKBACKS } from "@/lib/vrrDefaults";
import { MA_TYPES } from "@/lib/maEngine";
import { PD_DEFAULTS as PD, PD_BANDS, PD_COMPARE_MODES, PD_LEVELS, PD_AGGREGATIONS, UNIVERSE_VAL_METRIC, UNIVERSE_GROWTH_METRIC } from "@/lib/pdDefaults";
import { ATTR_DEFAULTS as ATTR, ATTR_FREQS, ATTR_SORT_KEYS, BASIS_FAMILIES, BASIS_PERIODS, WINDOW_OPTIONS as ATTR_WINDOWS } from "@/lib/attributionDefaults";
import { BANDS as BB_BANDS, BB_PEER_LEVELS, BB_PERIODS, BEAR_WIDENS, DEFAULT_UI as BB, HORIZONS as BB_HORIZONS, LOOKBACKS as BB_LOOKBACKS, SHOCKS } from "@/lib/bullBearDefaults";
import { DRIVER_DEFAULTS, DRIVER_MIN_OBS_FLOOR, DRIVER_TARGET_MODES } from "@/lib/driverScanDefaults";
import { PAIRS_DEFAULTS, PAIRS_WINDOW_MIN, PAIRS_Z_MAX, RETURN_DIST_BINS, RETURN_DIST_DEFAULTS, RETURN_DIST_WINDOWS } from "@/lib/pairsDefaults";
import { BOOK_FREQS, BOOK_WINDOWS, MATRIX_CORR_DEFAULTS, MATRIX_ORDERS, MATRIX_SHAPES, MATRIX_WEIGHTINGS } from "@/lib/bookDefaults";
import { BASKET_PERF_DEFAULTS, BASKET_PERF_PRESETS, DEFAULT_SETS, SET_SHORT } from "@/lib/basketPerfDefaults";
import { PERIODS as BASKET_PERIODS } from "@/lib/basketPerf";
import { SCORE_FREQ_DEFAULT, SCORE_FREQS } from "@/lib/ratesForwardDefaults";
import { MACRO_REGIME_DEFAULTS } from "@/lib/macroRegimeDefaults";
import { SR_DEFAULTS, SR_RANK_BY } from "@/lib/signalRank";
import { LOOKBACK_OPTIONS as RATIO_LOOKBACKS, PAIR_RATIOS_DEFAULTS as PRD, RATIO_SORTS, Z_THRESHOLDS as RATIO_ZS } from "@/lib/pairRatiosDefaults";
import { SR_HORIZONS, SR_LIMITS as SRL, SR_PANEL_DEFAULTS as SRP } from "@/lib/signalRankDefaults";
import { FAMILIES as GUIDANCE_FAMILIES } from "@/lib/guidanceDefaults";
import { BENCHMARKS as DRIVER_BENCHMARKS, DEFAULT_DRIVER_CFG, DRIVER_HORIZONS, DRIVER_MEASURES } from "@/lib/driverChoices";
import { PATTERN_BOUNDS, PATTERN_LIST, TIMEFRAMES as PATTERN_TIMEFRAMES, defaultPatternSettings } from "@/lib/patternChoices";
import { CHART_SIMILAR_DEFAULTS, SIGNAL_KEYS as SIMILAR_SIGNAL_KEYS, SIMILAR_EXCLUDE, SIMILAR_TOP_NS } from "@/lib/chartSimilarDefaults";
// Its columns only: lib/driversRun takes the kernel's types, not the kernel.
import { DRIVER_COLUMNS } from "@/lib/driversRun";
import { DEFAULT_RATINGS_BT as RATINGS_DAILY, MONTHLY_RATINGS_BT as RATINGS_MONTHLY } from "@/lib/ratingsBacktest";
import { DEFAULT_REGRESSION as REG, REG_LAGS, REG_SIDES, REG_TRIMS, REG_WINDOWS, REG_YEARS } from "@/lib/regressionDefaults";
import { SPREADS, SPREAD_MAS, SPREAD_TA_DEFAULTS } from "@/lib/spreadTaChoices";
import { DEFAULT_SI_BT as SI_DAILY } from "@/lib/siBacktest";
import { MONTHLY_SI_BT as SI_MONTHLY } from "@/lib/siVerdict";
import { SI_SOURCES } from "@shared/shortInterestSources";
import { GLOBAL_DEFAULTS, REPORTED_WITHIN_DAYS } from "@/lib/globalUniverseChoices";
import { GLOBAL_COLS } from "@/lib/universeColumns";
import { ALL_CLASS_KEYS } from "@/lib/classTaxonomy";
import { pairComposite, tryKit, type Kit } from "./siteTools";
import type { Ctx } from "./tools";

/** The Patterns panel's settings as it opens (lib/patternChoices). */
const PATTERN_DEFAULTS = defaultPatternSettings();

type Row = Record<string, any>;
type TryRun = ReturnType<typeof tryKit>["tryRun"];
/** What a run is handed: the kit, the try, the call's context, and whether to run again rather than read a recent run. */
interface Go { k: Kit; tryRun: TryRun; ctx: Ctx; fresh: boolean }

/** One page's run through the connector. */
export interface PageTool {
  /** run_page's `run`. */
  run: string;
  /** The page, as the site's menu names it, and its address. */
  page: string;
  at: string;
  /** What it answers, in a sentence (page_runs and run_page list it). */
  does: string;
  /** How to read it and its settings (page_runs with the run). */
  about: string;
  settings: z.ZodObject<z.ZodRawShape>;
  go(a: Row, x: Go): Promise<Row>;
}
/** An entry, its handler typed by its own settings. */
function page<S extends z.ZodRawShape>(t: Omit<PageTool, "settings" | "go"> & { settings: S; go(a: z.infer<z.ZodObject<S>>, x: Go): Promise<Row> }): PageTool {
  return { ...t, settings: z.object(t.settings).strict(), go: t.go as PageTool["go"] };
}

/** One of a page's numeric choices: the select's values, its default the page's. */
const choiceOf = (vals: readonly (number | { value: number })[], dflt: number) => {
  const lits = vals.map((v) => z.literal(typeof v === "number" ? v : v.value));
  return z.union(lits as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(dflt);
};

const running = (t: Row) => ({ running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call run_page again with the same arguments to read it (or start_job, which waits)" });

// ── Pair Rank (/pair-rank) ──
const PRESET_IDS = JUDGE_PRESETS.map((p) => p.id) as [string, ...string[]];
const FREQS = ["hourly", "daily", "weekly", "monthly"] as const;
const LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
const PAIR_RANK_CAUTION = "A ranking of how each pair's chart stands, judged as asked: the site has not shown that any judge predicts returns.";

/** What Pair Rank's two runs take alike: the names, how pairs are judged, the bars and the scope. */
const PAIR_INPUTS = {
  tickers: z.array(z.string()).max(1000).optional(), list: z.string().max(120).optional(),
  preset: z.enum(PRESET_IDS).optional(),
  judges: z.array(z.object({
    id: z.string().min(1).max(40), weight: z.number().min(0).max(10).optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(),
    params: z.record(z.number()).optional(),
  }).strict()).min(1).max(12).optional(),
  composite: z.string().min(1).max(120).optional().describe("a composite saved on Pair Rank (save_pair_composite), by name or id: its judges and how they combine"),
  basis: z.string().min(1).max(60).optional(), frequency: z.enum(FREQS).optional(),
  within: z.enum(LEVELS).optional(), min_group: z.number().int().min(2).max(50).optional(),
  aggregation: z.enum(["mean", "copeland", "bt"]).optional(), min_bars: z.number().int().min(20).max(5000).optional(),
};
interface PairArgs {
  tickers?: string[]; list?: string; preset?: string; judges?: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>; composite?: string;
  basis?: string; frequency?: (typeof FREQS)[number]; within?: (typeof LEVELS)[number]; min_group?: number; aggregation?: "mean" | "copeland" | "bt"; min_bars?: number;
}
/** The names asked for, the settings in the page's own names (server/alerts/pageRuns.ts PairRankAsk), and what to echo. */
async function pairAsk(k: Kit, a: PairArgs, ctx: Ctx, least: number) {
  if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
  if ([a.preset, a.judges, a.composite].filter(Boolean).length > 1) throw new Error("give a preset, judges or a composite, one of them");
  if (a.min_group && !a.within) throw new Error("min_group goes with within");
  const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 100, ctx);
  if (names.length < least) throw new Error(least === 5 ? "Need at least 5 legs to validate." : "Pair Rank needs at least 3 names");
  // pages/PairRank.tsx: the page's settings (lib/pairRankSettings), its defaults where nothing was asked; a saved
  // composite as the page's Load sets it.
  const composite = a.composite ? await pairComposite(k, a.composite) : null;
  const cfg = {
    ...(a.preset ? { presetId: a.preset } : {}), ...(a.judges ? { judges: a.judges } : {}),
    ...(composite ? { composite: { specs: composite.specs, ...(composite.combine ? { combine: composite.combine } : {}) } } : {}),
    ...(a.basis ? { basis: a.basis } : {}), ...(a.frequency ? { freq: a.frequency } : {}), ...(a.aggregation ? { aggregation: a.aggregation } : {}),
    ...(a.min_bars ? { minBars: a.min_bars } : {}),
    ...(a.within ? { within: { level: a.within, minGroup: a.min_group ?? 2 } } : {}),
  };
  const asked = { names: names.length, ...(a.preset ? { preset: a.preset } : {}), ...(a.judges ? { judges: a.judges.length } : {}), ...(composite ? { composite: composite.name } : {}), ...(a.within ? { within: a.within } : {}) };
  return { names, cfg, asked };
}
const VALIDATE_CAUTION = "A walk-forward over past rebalance dates: each date's ranking from the bars up to it, held to the returns that followed. "
  + "The page lights |t| ≥ 2. Many judges and settings can be tried, so one that held before is one result among many: the site has not shown that any judge predicts returns.";

// ── Correlation (/correlation): its Pairwise, Matrix and Dislocations tabs ──
/** A Price Action condition, in the page's own field names (lib/studyConditions); left out = the page's new one's. */
const STUDY_CONDITION = z.object({
  type: z.enum(STUDY_CONDITION_TYPES as [string, ...string[]]).describe("sigma = an N-σ move; high52 / low52; gap; earnings, ex_dividend, CPI, NFP, FOMC, GDP; month; window; fundamental; metric"),
  sigma: z.number().optional(), sigmaMax: z.number().optional(), sigmaWindow: z.number().int().min(2).optional(),
  sigmaDirection: z.enum(["either", "up", "down"]).optional(), sigmaBasis: z.enum(["rolling", "full"]).optional(),
  gapPct: z.number().optional(), gapDirection: z.enum(["either", "up", "down"]).optional(),
  month: z.number().int().min(1).max(12).optional(), startMMDD: z.string().regex(/^\d{2}-\d{2}$/).optional(),
  fundKind: z.enum(FUND_CONDITION_KINDS as [string, ...string[]]).optional(), fundOp: z.enum(["gte", "lte", "any"]).optional(), fundThreshold: z.number().optional(),
  fundConcept: z.string().max(60).optional(), fundMeasure: z.string().max(20).optional(),
  mcMetric: z.string().max(80).optional(), mcOp: z.enum(METRIC_COND_OPS as [string, ...string[]]).optional(), mcThreshold: z.number().optional(), mcK: z.number().optional(),
  mcWindow: z.number().int().min(10).optional(), mcDirection: z.enum(["either", "up", "down"]).optional(), mcCooldown: z.number().int().min(0).optional(),
  withinBars: z.number().int().min(0).optional(),
}).strict();

const SPEC = z.string().min(1).max(120).describe("TICKER (its close), TICKER:metric, or MACRO:id");
function specsOf(k: Kit, xs: string[], max: number, ctx: Ctx) {
  const out = [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  const bad = out.filter((x) => !(/^MACRO:/i.test(x) || k.okTicker(x.split(":")[0])));
  if (bad.length) throw new Error(`not a series: ${bad.slice(0, 5).join(", ")}`);
  const cap = ctx?.big ? max * 10 : max;
  if (out.length > cap) throw new Error(ctx?.big ? `at most ${cap} series a job (got ${out.length})` : `at most ${max} series a call (got ${out.length}): use start_job for up to ${max * 10}`);
  return out;
}

// ── Analogs (/analogs): past stretches most like a name's now, and what followed ──
const CONDITION = z.object({
  measure: z.string().min(1).max(40).describe("the page's measure id: rsi, madist, macro, metric…; an unknown one is refused with the list and each one's settings"),
  params: z.record(z.union([z.number(), z.string()])).optional().describe("its settings, e.g. { period: 14 }; tf 'W' or 'M' reads it on weekly or monthly bars"),
  mode: z.enum(["near", "nearPct", "percentile", "decile", "range", "exact", "state"]).optional().describe("how a past bar matches today's reading (default: the measure's)"),
  width: z.number().min(0).max(1000).optional().describe("± for near, ±% for nearPct, ± percentile points for percentile"),
  lo: z.number().optional(), hi: z.number().optional(), direction: z.enum(["any", "rising", "falling"]).optional(),
}).strict();

/** Every run, in the order page_runs lists them. Exported for the tests. */
/** Pairs › Compare's legs: a ticker or a list on each side (a list's leg is its series for the leg's metric), and the
 *  metric each is read on (a leg off the workbook compares close). Both Pairs runs take them. */
const PAIR_LEGS = {
  a: z.string().min(1).max(40).optional().describe(`leg A's ticker (default ${PAIRS_DEFAULTS.tickerA})`),
  b: z.string().min(1).max(40).optional().describe(`leg B's ticker (default ${PAIRS_DEFAULTS.tickerB})`),
  list_a: z.string().min(1).max(120).optional().describe("leg A: a saved list or auto basket (name or id)"),
  list_b: z.string().min(1).max(120).optional().describe("leg B: a saved list or auto basket (name or id)"),
  metric: z.string().min(1).max(120).default(PAIRS_DEFAULTS.metricA).describe("close or a workbook metric"),
  metric_b: z.string().min(1).max(120).optional().describe("leg B on another series (default: metric)"),
  every: z.enum(["none", "week", "month"]).default("none").describe("adds the history, one value a period"),
  years: z.number().min(0.25).max(30).optional().describe("the history's span (default all)"),
};
const pairLegSpec = (a: { a?: string; b?: string; list_a?: string; list_b?: string; metric: string; metric_b?: string; every: string; years?: number }) => {
  if (a.a && a.list_a) throw new Error("leg A: a ticker or a list, one of the two");
  if (a.b && a.list_b) throw new Error("leg B: a ticker or a list, one of the two");
  return {
    ...(a.list_a ? { listA: a.list_a } : a.a ? { a: a.a } : {}), ...(a.list_b ? { listB: a.list_b } : a.b ? { b: a.b } : {}),
    metricA: a.metric, ...(a.metric_b ? { metricB: a.metric_b } : {}), every: a.every, ...(a.years != null ? { years: a.years } : {}),
  };
};

export const PAGE_TOOLS: PageTool[] = [
  page({
    run: "pair_rank", page: "Pair Rank", at: "/pair-rank",
    does: "names ranked 1…N by judging every pair's charts",
    about: [
      "Pair Rank run on names by the page's own code: every pair is judged on the chart of one against the other, and the verdicts add up to a ranking 1…N. Nothing is saved.",
      `Judged by a \`preset\` (${JUDGE_PRESETS.map((p) => `${p.id}: ${p.label.toLowerCase()}`).join("; ")}; default ${JUDGE_PRESETS[0].id}), or \`judges\`, the page's built-in judges by id with weight, sign and settings (a wrong one is answered with the list), or a saved \`composite\`.`,
      "relval reads P/FFO (FY1) unless `basis` names another multiple. `ladder` reads two or more bar sizes top-down; `within` ranks only pairs sharing a classification value, each group apart.",
      "Each row: place (in its group with `within`), score, pairs won, lost and too close, average margin, agreement with the order, best and worst pair. `calls`: the strongest decided pairs.",
      "`consistency`: 1 = no cycles (A over B over C over A). Names under `min_bars` bars are listed, not ranked; a name off the workbook has prices only and no group.",
    ].join(" "),
    settings: {
      ...PAIR_INPUTS,
      ladder: z.array(z.enum(FREQS)).min(2).max(4).optional(), ladder_rule: z.enum(["ladder", "confluence", "stack"]).optional(),
      include_forming: z.boolean().optional(), calls: z.number().int().min(0).max(50).default(10),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.ladder && a.frequency) throw new Error("a ladder reads its own bar sizes: give frequency or ladder, one of the two");
      if (a.ladder_rule && !a.ladder) throw new Error("ladder_rule goes with a ladder");
      // The page's own minimum: 3 names, or one group of 2 when within groups.
      const { names, cfg: base, asked } = await pairAsk(k, a, ctx, a.within ? 2 : 3);
      const cfg = { ...base, ...(a.include_forming ? { partial: true } : {}), ...(a.ladder ? { ladder: { rungs: a.ladder, rule: a.ladder_rule ?? "ladder" } } : {}) };
      const t = await tryRun("research-pair-rank", { legs: names, cfg, calls: a.calls }, fresh, ctx);
      if (t.status === "running") return { asked, ...running(t) };
      const r = t.data as Row;
      const within = !!r.settings?.within;
      const { round } = k;
      return {
        asked, judged_by: r.presetLabel,
        judges: r.judges, settings: r.settings, last_bar: r.lastDate || null, data_to: t.dataDate, seconds: Math.round(t.ms / 1000),
        ranked: r.ranked, ...(r.rungCount ? { bar_sizes: r.rungCount } : {}),
        rows: (r.rows as Row[]).map((x) => ({
          place: x.place, ticker: x.t, ...(within ? { group: x.group, group_size: x.groupSize, pooled_place: x.pooled } : {}),
          score: round(x.score, 4), won: x.wins, lost: x.losses, too_close: x.neutral, average_margin: round(x.margin, 4), agreement: round(x.agree, 3),
          best_pair: x.best, worst_pair: x.worst, ...(x.aligned !== undefined ? { bar_sizes_agreeing: round(x.aligned, 3) } : {}),
        })),
        ...(a.calls ? { strongest_calls: (r.calls as Row[]).map((c) => ({ over: c.a, under: c.b, margin: round(c.s, 4) })) } : {}),
        ...(r.groups ? { groups: (r.groups as Row[]).map((g) => ({ group: g.label, names: g.size, pairs: g.pairs, consistency: round(g.consistency, 3) })) } : { consistency: round(r.consistency, 3) }),
        decided_pairs: r.decidedPairs, too_close_pairs: r.neutralPairs,
        ...(r.dropped?.length ? { too_little_history: r.dropped } : {}),
        ...(r.leftOut && (r.leftOut.small.length || r.leftOut.unclassified.length) ? { left_out: { group_too_small: r.leftOut.small, no_group: r.leftOut.unclassified } } : {}),
        caution: PAIR_RANK_CAUTION,
      };
    },
  }),

  page({
    run: "pair_rank_validate", page: "Pair Rank › Validate", at: "/pair-rank",
    does: "Pair Rank's past rankings against the returns after",
    about: [
      "Pair Rank's Validate tab run on names by the page's own code: on each past rebalance date (month-ends; week-ends on hourly bars) the names are ranked from the bars up to that date,",
      "and the ranking is held to the returns that followed. Nothing is saved. Takes pair_rank's settings (one bar size: no ladder) and `years` of dates (the page's default 5);",
      "`all_presets` validates every preset of the basis side by side, as the page's \"compare all presets\" does.",
      "Each judge set: its ranking's rank correlation with forward returns (mean IC, its t, the share of dates it was positive) and the top-minus-bottom quintile spread (per period, annualised, hit rate) at two horizons;",
      "the pair book (each pair's verdict, the order's implied one and their difference, held to the pair's return; the top 10 and 25 pairs); each member judge alone; and the fitted weights the page proposes with their out-of-sample IC.",
      "Forward returns are price returns, on a multiple basis too.",
    ].join(" "),
    // `ladder` only to refuse it with the reason (strict settings would refuse it without one).
    settings: { ...PAIR_INPUTS, years: z.number().int().min(1).max(20).default(5), all_presets: z.boolean().default(false), ladder: z.array(z.enum(FREQS)).optional() },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.ladder) throw new Error("the ladder's validation isn't in the connector yet: validate one bar size (frequency)");
      if (a.all_presets && (a.preset || a.judges)) throw new Error("all_presets validates every preset of the basis: leave preset and judges out");
      const { names, cfg, asked } = await pairAsk(k, a, ctx, 5);
      const t = await tryRun("research-pair-rank-validate", { legs: names, cfg, years: a.years, allPresets: a.all_presets }, fresh, ctx);
      if (t.status === "running") return { asked, ...running(t) };
      const r = t.data as Row;
      const { round } = k;
      const ranking = (xs: Row[]) => xs.map((m) => ({
        horizon: m.horizon, dates: m.periods, mean_ic: round(m.meanIc, 3), ic_t: round(m.icT, 3), ic_positive: round(m.hitRate, 3),
        spread_per_period: round(m.meanSpread, 3), spread_annual: round(m.annSpread, 3), spread_positive: round(m.spreadHit, 3),
      }));
      const stat = (x: Row) => ({ mean: round(x.mean, 3), t: round(x.t, 3), t_nw: round(x.tNW, 3), positive: round(x.hit, 3), dates: x.periods });
      return {
        asked: { ...asked, years: r.years, ...(a.all_presets ? { all_presets: true } : {}) },
        judges: a.all_presets ? undefined : r.judges, settings: r.settings, data_to: t.dataDate, seconds: Math.round(t.ms / 1000),
        validated: r.validated, ...(r.dropped?.length ? { too_little_history: r.dropped } : {}),
        ...(r.groups ? { groups: r.groups.map((g: Row) => ({ group: g.label, names: g.size })) } : {}),
        ...(r.leftOut && (r.leftOut.small.length || r.leftOut.unclassified.length) ? { left_out: { group_too_small: r.leftOut.small, no_group: r.leftOut.unclassified } } : {}),
        dates: r.dates, horizons: r.horizons,
        sets: (r.entries as Row[]).map((e, i) => ({
          judged_by: e.label, preset: e.presetId, ...(i === r.best && r.entries.length > 1 ? { strongest: true } : {}), neutral_band: e.tau, confidence_floor: e.confMin, names: e.names,
          ranking: ranking(e.ranking),
          pair_book: {
            books: e.pairBook.topKs, most_pairs_a_name: e.pairBook.nameCap, decided_pairs_a_date: round(e.pairBook.meanDecided, 3), share_unexplained_by_order: round(e.pairBook.meanExcessShare, 3),
            horizons: (e.pairBook.horizons as Row[]).map((h) => ({
              horizon: h.horizon,
              ic: Object.fromEntries(Object.entries(h.ic as Row).map(([sig, x]) => [sig, stat(x)])),
              top: Object.fromEntries(Object.entries(h.top as Record<string, Row[]>).map(([sig, xs]) => [sig, xs.map((x) => ({ pairs: x.k, ...stat(x), annual: round(x.ann, 3) }))])),
            })),
          },
          ...(e.members ? { members: (e.members as Row[]).map((m) => ({ judge: m.label, ...(m.series ? { series: m.series } : {}), weight: m.weight, sign: m.sign, ranking: ranking(m.ranking) })) } : {}),
          ...(e.fit ? { fitted_weights: {
            proposal: (e.fit.members as string[]).map((id, j) => ({ judge: id, weight: round(e.fit.weights[j], 3), sign: e.fit.signs[j] })),
            out_of_sample_ic: round(e.fit.oosIc, 3), out_of_sample_t: round(e.fit.oosT, 3), out_of_sample_dates: e.fit.oosPeriods, in_sample_ic: round(e.fit.inIc, 3),
          } } : {}),
        })),
        caution: VALIDATE_CAUTION,
      };
    },
  }),

  page({
    run: "pair_correlation", page: "Correlation › Pairwise", at: "/correlation",
    does: "two series' correlation, beta, lead or lag, cointegration",
    about: [
      "Correlation's Pairwise tab on two series, by the page's own code: their correlation (Pearson and Spearman), R², beta and alpha, adjusted for autocorrelation (effective N, t, p),",
      "the rolling correlation over `window` bars (its last value, range, where the last sits in its own history, month-ends), the rolling beta, which lead or lag correlates most,",
      "each leg's autocorrelation, whether each is stationary and whether the pair is cointegrated. A leg (`a`, `b`) is TICKER (its close), TICKER:metric or MACRO:id.",
      `Modes: ${CORR_MODES.join(", ")} (default ${PAIRWISE_DEFAULTS.mode}). \`sample\` limits the statistics to the last years (rolling lines use all history).`,
      "`lag` correlates A now with B that many bars before. `timeframes` adds the page's TF Divergence: the same window on hourly, daily, weekly and monthly bars.",
    ].join(" "),
    settings: {
      a: SPEC, b: SPEC, mode: z.enum(CORR_MODES as [string, ...string[]]).optional(), window: z.number().int().min(5).max(2520).optional(),
      frequency: z.enum(["hourly", "daily", "weekly", "monthly", "quarterly"]).optional(), lag: z.number().int().min(-500).max(500).optional(),
      sample: z.enum(CORR_SAMPLES.map((x) => x.key) as [string, ...string[]]).optional(), extra_window: z.number().int().min(5).max(2520).optional(),
      timeframes: z.boolean().default(false),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      const [x, y] = specsOf(k, [a.a, a.b], 2, ctx);
      if (!y) throw new Error("give two different series");
      const t = await tryRun("research-correlation-pair", { a: x, b: y, mode: a.mode, window: a.window, freq: a.frequency, lag: a.lag, sample: a.sample, extraWindow: a.extra_window, timeframes: a.timeframes }, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "correlation_matrix", page: "Correlation › Matrix", at: "/correlation",
    does: "a group's correlations, clusters and HRP weights",
    about: [
      "Correlation's Matrix tab on a group, by the page's own code: every pair's correlation over the lookback, the most and least correlated pairs, each name's average correlation with the rest,",
      "and the page's hierarchical clusters with HRP weights (inverse-risk weights down the cluster tree, vols on the matrix's bars). Give `series` (TICKER, TICKER:metric, MACRO:id) or a saved `list` with a `metric`.",
      `\`window\` is in trading days (default ${MATRIX_DEFAULTS.window}); weekly and monthly bars count it in their own bars. Up to 40 names the whole matrix is in the answer.`,
      "A group over 80 names, weekly or monthly bars, or names off the workbook go the page's group-run way (its numbers say which: `path`).",
    ].join(" "),
    settings: {
      series: z.array(SPEC).max(3000).optional(), list: z.string().max(120).optional(), metric: z.string().min(1).max(60).optional(),
      mode: z.enum(CORR_MODES as [string, ...string[]]).optional(), window: z.number().int().min(20).max(5000).optional(),
      frequency: z.enum(["daily", "weekly", "monthly"]).optional(), lag: z.number().int().min(-250).max(250).optional(),
      clusters: z.number().int().min(2).max(20).optional(),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (!!a.list === !!a.series?.length) throw new Error("give series or a saved list, one of the two");
      if (a.metric && !a.list) throw new Error("metric goes with a list: write a series as TICKER:metric");
      const specs = specsOf(k, a.list ? (await k.basket(k.api, a.list)).tickers.map((x) => `${x}:${a.metric ?? MATRIX_DEFAULTS.metric}`) : a.series!, 300, ctx);
      if (specs.length < 2) throw new Error("a matrix needs two series or more");
      const t = await tryRun("research-correlation-matrix", { specs, mode: a.mode, window: a.window, freq: a.frequency, lag: a.lag, clusters: a.clusters }, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "dislocation_scan", page: "Correlation › Dislocations", at: "/correlation",
    does: "a group's pairs whose correlation broke from its normal",
    about: [
      "Correlation's Dislocations tab on a group, by the page's own code: pairs whose correlation has come apart from its own normal, ranked.",
      `Modes: crossTF (one timeframe out of line with the others), breakdown, spreadZ (the price spread stretched while correlation holds), recoupling, and idio (a name drifting from its subindustry peers). Default ${DISLOC_DEFAULTS.mode}.`,
      "Each pair: its kind, the worst and anchor timeframes and the z gap, each timeframe's correlation now against its mean (z, percentile), the spread's z and half-life, who moved, and the page's suggestion.",
      `\`window\` in bars (default ${DISLOC_DEFAULTS.window}), \`z\`, \`anchor\` and \`min_baseline\` as the tab's fields; \`base\` weekly for breakdown, spreadZ and recoupling.`,
      "Past 8,000 pairs or with names off the workbook it runs the page's group way. Names off the workbook carry no subindustry here, so idio leaves them out.",
    ].join(" "),
    settings: {
      tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      mode: z.enum(DISLOC_MODES as [string, ...string[]]).optional(), window: z.number().int().min(20).max(500).optional(),
      z: z.number().min(0.5).max(10).optional(), anchor: z.number().min(0.1).max(10).optional(), min_baseline: z.number().min(0).max(0.9).optional(),
      base: z.enum(["daily", "weekly"]).optional(), top: z.number().int().min(1).max(100).default(25),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
      const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 300, ctx);
      if (names.length < 2) throw new Error("Need at least 2 tickers in scope.");
      const book = new Map((await k.workbook(k.api)).map((m: Row) => [k.upper(m.ticker), m]));
      const spec = {
        names: names.map((x) => ({ ticker: x, inWorkbook: book.has(x), subindustry: book.get(x)?.subindustry })),
        mode: a.mode, window: a.window, zTh: a.z, anchorTh: a.anchor, minBase: a.min_baseline, base: a.base, top: a.top,
      };
      const t = await tryRun("research-correlation-dislocation", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "analogs", page: "Analogs", at: "/analogs",
    does: "past bars whose readings matched a name's now, and what followed",
    about: [
      "The Analogs page on a name (or a pair's ratio), by the page's own code: every past bar whose readings matched today's on each condition, grouped into episodes,",
      "and what followed at each horizon (median, mean, quartiles, share up, worst drop and best rise inside the window, against an ordinary day, t),",
      "with the page's luck test (random dates that did at least as well, then adjusted for everything tested) and its one-line reading.",
      "Default conditions: RSI(14) and the % distance from the 200-bar moving average, each near today's. Default split: the 10-year yield rising or falling over 3 months (regime: false turns it off).",
      "`as_of` pretends it is that day (nothing later is read). `outcome` measures what followed on a metric's change instead of price; `benchmark` makes returns relative.",
      "Fewer than 10 episodes is too few to lean on. Hourly isn't on the page.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40), pair_with: z.string().max(40).optional(), frequency: z.enum(["daily", "weekly", "monthly"]).default("daily"),
      as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), benchmark: z.string().max(40).optional(), conditions: z.array(CONDITION).min(1).max(8).optional(),
      regime: z.union([z.literal(false), z.object({ series: z.string().min(1).max(40), mode: z.enum(["direction", "history", "level"]).default("direction"), months: z.number().int().min(1).max(24).default(3), level: z.number().default(0) }).strict()]).optional(),
      outcome: z.string().max(80).optional(), outcome_change: z.enum(["pct", "level"]).optional(),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      for (const t of [a.ticker, a.pair_with, a.benchmark]) if (t && !k.okTicker(t)) throw new Error(`not a ticker: ${t}`);
      if (a.pair_with && (a.benchmark || a.outcome)) throw new Error("a pair is read on its own ratio: leave benchmark and outcome out");
      if (a.benchmark && a.outcome) throw new Error("benchmark is for price returns: leave it out with an outcome metric");
      const spec = {
        ticker: k.upper(a.ticker), pairB: a.pair_with ? k.upper(a.pair_with) : undefined, freq: a.frequency, asOf: a.as_of, bench: a.benchmark ? k.upper(a.benchmark) : undefined,
        conditions: a.conditions, regime: a.regime === false ? null : a.regime, outcome: a.outcome, outcomeChange: a.outcome_change,
      };
      const t = await tryRun("research-analogs", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "similar_setups", page: "Similar Setups", at: "/similar-setups",
    does: "past moments most like a name's chart now, and what followed",
    about: [
      "The Similar Setups page by its own code: today's reading on each feature (z-scored on the series' own history), the past bars nearest to it, and what followed",
      "1, 3, 6 and 12 months on (median, mean, quartiles, share up and down, against every bar's). The subject is a name, a pair's ratio (ticker A/B, or pair_with),",
      "a saved list's index (list) or a group's equal-weight index (tickers); per_name adds each member's own search. SPY is the benchmark the cross-sectional features read.",
      "Algorithms: knn (the n nearest), kernel (all bars weighted by nearness), dtw (the recent path's shape), regime (today's K-means cluster).",
      "consensus runs every feature preset and says how far they agree. Features are the page's keys; a workbook metric's as m:z252:<metric> or m:chg63:<metric>, for a single name.",
      "Nothing here has been shown to predict returns: read the up and down shares against every bar's.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).optional().describe("a name, or A/B for a pair's ratio"),
      pair_with: z.string().max(40).optional().describe("the page's Pair mode: ticker ÷ this"),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its own index"),
      tickers: z.array(z.string().min(1).max(40)).min(2).max(1000).optional().describe("a group: its equal-weight index"),
      per_name: z.boolean().default(false).describe("each member's own search too (a list or a group)"),
      features: z.array(z.string().min(1).max(80)).min(1).max(40).optional()
        .describe(`the page's feature keys (default ${SS_FEATURES.join(", ")}): ${[...featureKeys, ...Object.keys(timeFeatureMeta)].join(", ")}`),
      algorithm: z.enum(algoKeys as [string, ...string[]]).default(SS.algo),
      neighbors: choiceOf(SS_CHOICES.n, SS.n), exclude_last: choiceOf(SS_CHOICES.exclusion, SS.exclusion).describe("bars before today left out of the search"),
      lookback: choiceOf(SS_CHOICES.lookbackBars, SS.lookbackBars).describe("bars searched (0 = all)"), dtw_window: choiceOf(SS_CHOICES.dtwWindow, SS.dtwWindow),
      kernel_h: choiceOf(SS_CHOICES.kernelH, SS.kernelH).describe("0 = auto"), regime_k: choiceOf(SS_CHOICES.regimeK, SS.regimeK),
      consensus: z.boolean().default(false),
      presets: z.array(z.enum(Object.keys(featurePresets) as [string, ...string[]])).min(1).max(20).optional().describe("the consensus' presets (default all but Classic (6))"),
      matches: z.number().int().min(0).max(100).default(20).describe("matched dates listed, nearest first"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if ([a.ticker, a.list, a.tickers?.length].filter(Boolean).length !== 1) throw new Error("give one of: ticker (A/B for a pair's ratio), list, tickers");
      if (a.pair_with && !a.ticker) throw new Error("pair_with goes with ticker");
      if (a.pair_with && a.ticker?.includes("/")) throw new Error("a pair is A/B or a ticker with pair_with, one of the two");
      for (const t of [...(a.ticker ?? "").split("/"), a.pair_with]) if (t && !k.okTicker(t)) throw new Error(`not a ticker: ${t}`);
      if (a.per_name && !a.list && !a.tickers) throw new Error("per_name goes with a list or tickers");
      const known = new Set([...featureKeys, ...Object.keys(timeFeatureMeta)]);
      const unknown = (a.features ?? []).filter((f) => !known.has(f) && !/^m:(z252|chg63):./.test(f));
      if (unknown.length) throw new Error(`no feature ${unknown.slice(0, 5).map((f) => `"${f}"`).join(", ")}: page_runs { run: "similar_setups" } lists them`);
      const list = a.list ? await k.basket(k.api, a.list) : null;
      // The per-name run searches each member: held to a call's (or a job's) size.
      if (a.per_name && list) k.tickersOf(list.tickers, 100, ctx);
      const group = a.tickers ? k.tickersOf(a.tickers, 100, ctx) : undefined;
      const spec = {
        ticker: a.ticker ? k.upper(a.ticker) : undefined, pairB: a.pair_with ? k.upper(a.pair_with) : undefined, list: list?.name, group, perName: a.per_name,
        features: a.features, algo: a.algorithm, n: a.neighbors, exclusion: a.exclude_last, lookbackBars: a.lookback, dtwWindow: a.dtw_window, kernelH: a.kernel_h,
        regimeK: a.regime_k, consensus: a.consensus, presets: a.presets, matches: a.matches,
      };
      const t = await tryRun("research-similar-setups", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "setups_screen", page: "Setups Screener", at: "/setups-screener",
    does: "names ranked by what followed setups like each one's now",
    about: [
      "The Setups Screener by its own code: Similar Setups' search on each name (the page's features, algorithm and SPY benchmark), then the page's composite at a horizon:",
      "the median forward return × √matches × how far the share up (or down, on the median's side) beat every bar's; with the consensus, × the presets' agreement and signal to noise.",
      "rows are the page's table as it opens, highest composite first; top_long and top_short are its ten each way; not_searched says why a name wasn't (too few bars, no prices).",
      "Weekly bars read completed weeks (forward 1M / 3M / 6M / 1Y = 4 / 13 / 26 / 52 weeks). `as_of` pretends it is that day. Features are the page's keys; a workbook metric's as m:z252:<metric> or m:chg63:<metric>.",
      "No composite has been shown to predict returns.",
    ].join(" "),
    settings: {
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1000).optional(), list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      features: z.array(z.string().min(1).max(80)).min(1).max(40).optional().describe(`the page's feature keys (default ${SS_FEATURES.join(", ")}; the same keys as similar_setups)`),
      algorithm: z.enum(algoKeys as [string, ...string[]]).default(ST.algo),
      neighbors: choiceOf(ST_CHOICES.n, ST.n), exclude_last: choiceOf(ST_CHOICES.exclusion, ST.exclusion).describe("bars before today left out of the search"),
      dtw_window: choiceOf(ST_CHOICES.dtwWindow, ST.dtwWindow), kernel_h: choiceOf(ST_CHOICES.kernelH, ST.kernelH).describe("0 = auto"), regime_k: choiceOf(ST_CHOICES.regimeK, ST.regimeK),
      bars: z.enum(ST_CHOICES.bars).default(ST.bars), as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), horizon: z.enum(ST_CHOICES.horizon).default(ST.horizon),
      consensus: z.boolean().default(false),
      presets: z.array(z.enum(Object.keys(featurePresets) as [string, ...string[]])).min(1).max(20).optional().describe("the consensus' presets (default all but Classic (6))"),
      top: z.number().int().min(1).max(1000).default(50).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
      const known = new Set([...featureKeys, ...Object.keys(timeFeatureMeta)]);
      const unknown = (a.features ?? []).filter((f) => !known.has(f) && !/^m:(z252|chg63):./.test(f));
      if (unknown.length) throw new Error(`no feature ${unknown.slice(0, 5).map((f) => `"${f}"`).join(", ")}: page_runs { run: "similar_setups" } lists them`);
      const tickers = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 100, ctx);
      const spec = {
        tickers, features: a.features, algo: a.algorithm, n: a.neighbors, exclusion: a.exclude_last, dtwWindow: a.dtw_window, kernelH: a.kernel_h, regimeK: a.regime_k,
        bars: a.bars, asOf: a.as_of, horizon: a.horizon, consensus: a.consensus, presets: a.presets, top: a.top,
      };
      const t = await tryRun("research-setups-screen", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),

  page({
    run: "sigma_snapshot", page: "Sigma Snapshot", at: "/sigma-move",
    does: "each name's move now in sigmas of its own volatility",
    about: [
      "Sigma Snapshot (Event Lab) by its own code. σ is the name's own volatility over `lookback` bars, and an EWMA one; the move is in those σ (× √bars for a longer move);",
      "percentile is where it falls among the name's own moves of that length over the lookback. Live: the live quote against the close `horizon` bars back",
      "(weekly or monthly bars: the week or month so far, period_forming); a pair is its legs' ratio. Period: the latest `period`-bar move from closes, no quotes.",
      "On a workbook metric (`change` pct or level) there are no quotes, and a series too sparse or stopped says why in note.",
      "Names: tickers (the workbook's or any held name, price only), pairs \"A/B\", a saved list; none = the whole workbook. rows are the page's table, biggest |σ| first; counts its strip.",
    ].join(" "),
    settings: {
      mode: z.enum(["live", "period"]).default("live"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(500).optional(),
      pairs: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).min(1).max(100).optional().describe("\"A/B\": the ratio of the legs' closes"),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      bars: z.enum(SG.SIGMA_FREQS).default("daily"),
      lookback: choiceOf(SG.LOOKBACK_OPTIONS.map((o) => o.days), SG.DEFAULT_LOOKBACK_DAYS).describe("bars σ is measured over"),
      horizon: choiceOf(SG.HORIZON_OPTIONS.map((o) => o.n), SG.DEFAULT_HORIZON_N).describe("Live: bars the move spans"),
      period: choiceOf(SG.PERIOD_WINDOW_OPTIONS.map((o) => o.days), SG.DEFAULT_PERIOD_WINDOW).describe("Period: bars the move spans"),
      metric: z.string().min(1).max(80).optional().describe("a workbook metric instead of price"),
      change: z.enum(["pct", "level"]).optional().describe("a metric's change: % or in its unit (default: the metric's own)"),
      sort: z.enum(SG.SIGMA_SORT_KEYS).default(SG.SIGMA_LIVE_SORT.key), dir: z.enum(["asc", "desc"]).default(SG.SIGMA_LIVE_SORT.dir),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.change && !a.metric) throw new Error("change is for a metric: price moves are % changes");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 500, ctx) : undefined;
      const pairs = a.pairs?.map((p) => k.upper(p));
      const badLeg = (pairs ?? []).flatMap((p) => p.split("/")).filter((l) => !k.okTicker(l));
      if (badLeg.length) throw new Error(`not a ticker: ${badLeg.slice(0, 5).join(", ")}`);
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        mode: a.mode, tickers, pairs, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 500, ctx) } : undefined,
        freq: a.bars, lookback: a.lookback, horizon: a.horizon, period: a.period, metric: a.metric, change: a.change, sort: a.sort, dir: a.dir, top: a.top,
      };
      const t = await tryRun("research-sigma-snapshot", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),

  page({
    run: "price_action", page: "Price action", at: "/price-action",
    does: "what followed each time conditions fired",
    about: [
      "Event Lab's Price action by its own code: every bar where the conditions fired (all of them, or any with combine OR), what followed at each horizon",
      "(mean, median, share up, quartiles, worst, best) and an ordinary bar's (baseline; edge = mean less the baseline's). Conditions are the page's, in its own field",
      "names; what is left out is the page's new condition's (sigma: 2σ either way on a 60-bar window). The subject is a ticker, a pair (pair_with: its ratio), pairs",
      "\"A/B\", tickers or a saved list (each name's own study, the page's table by edge at its 20-bar horizon, pooled over the names); none = the whole workbook.",
      "outcome measures a workbook metric's change instead of price. Nothing here says a pattern will repeat: read the edge against how many events there were.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).optional(), pair_with: z.string().min(1).max(40).optional().describe("the page's Pairs mode: ticker ÷ this"),
      pairs: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).min(1).max(200).optional().describe("\"A/B\": each pair's ratio, the page's pair set"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1000).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      conditions: z.array(STUDY_CONDITION).min(1).max(8).optional(),
      combine: z.enum(["AND", "OR"]).default("AND"), bars: z.enum(["daily", "weekly", "monthly"]).default("daily"),
      outcome: z.string().min(1).max(80).optional().describe("a workbook metric instead of price"),
      change: z.enum(["pct", "level"]).optional().describe("the outcome's change: % or in its unit"),
      horizon: z.number().int().min(1).optional().describe("the group table's horizon (20; weekly and monthly: their third)"),
      sort: z.enum(["edge", "mean", "median", "pUp", "baseMean", "events", "ticker", "name"]).default("edge"), dir: z.enum(["asc", "desc"]).default("desc"),
      events: z.number().int().min(0).max(2000).default(50).describe("one subject's newest events listed"),
      top: z.number().int().min(1).max(2000).default(100).describe("group rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      const subjects = [a.ticker, a.pairs, a.tickers, a.list].filter((x) => x !== undefined).length;
      if (subjects > 1) throw new Error("one subject: ticker (with pair_with for a pair), pairs, tickers or list");
      if (a.pair_with && !a.ticker) throw new Error("pair_with goes with ticker");
      if (a.change && !a.outcome) throw new Error("change is for an outcome metric: price moves are % changes");
      if (a.outcome && (a.pair_with || a.pairs)) throw new Error("a pair stays on its ratio's price (the page's rule): leave outcome out");
      for (const t of [a.ticker, a.pair_with]) if (t && !k.okTicker(t)) throw new Error(`not a ticker: ${t}`);
      const pairs = a.pairs?.map((p) => k.upper(p));
      const badLeg = (pairs ?? []).flatMap((p) => p.split("/")).filter((l) => !k.okTicker(l));
      if (badLeg.length) throw new Error(`not a ticker: ${badLeg.slice(0, 5).join(", ")}`);
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1000, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        ticker: a.ticker ? k.upper(a.ticker) : undefined, pairB: a.pair_with ? k.upper(a.pair_with) : undefined, pairs, tickers,
        list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1000, ctx) } : undefined,
        conditions: a.conditions, combine: a.combine, bars: a.bars, outcome: a.outcome, change: a.change,
        horizon: a.horizon, sort: a.sort, dir: a.dir, events: a.events, top: a.top,
      };
      const t = await tryRun("research-price-action", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),

  page({
    run: "rank_matrix", page: "Rank Matrix", at: "/rank-matrix",
    does: "every ranking of a group side by side, where they split",
    about: [
      "Rank Matrix's Stocks tab by its own code: each ranking (the models Weekly Ranks compares with) as a column of oriented percentiles (100 = ranks best),",
      "Agreement (their mean, over at least min_have counted columns) and Split (best less worst), on each ranking's defaults. Columns: " + RM_COLUMNS.map((c) => c.k).join(", ") + ";",
      "level is near support, not a call; harsi is shown, never counted. The group is tickers or a saved list (8 names or more); none = the whole workbook.",
      "validate adds the page's test: Agreement and each column against the next 21 bars, month-end by month-end over five years (slow).",
      "No ranking here is shown to predict returns: read validate's t-stats, many tests at once.",
    ].join(" "),
    settings: {
      tickers: z.array(z.string().min(1).max(40)).min(8).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      columns: z.array(z.enum(RM_COLUMNS.map((c) => c.k) as [string, ...string[]])).min(1).optional().describe("the columns shown (default: all)"),
      level_counts: z.boolean().default(true).describe("Level counts toward Agreement"),
      min_have: z.number().int().min(1).max(RM_COLUMNS.length).default(3).describe("counted columns a name needs for Agreement"),
      only_splits: z.boolean().default(false).describe("only names top fifth on one column and bottom fifth on another"),
      sort: z.enum(["agreement", "split", "name", ...RM_COLUMNS.map((c) => c.k)] as [string, ...string[]]).default("agreement"), dir: z.enum(["asc", "desc"]).default("desc"),
      validate: z.boolean().default(false),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.tickers && a.list) throw new Error("one group: tickers or list");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined, columns: a.columns,
        levelCounts: a.level_counts, minHave: a.min_have, onlySplits: a.only_splits, sort: a.sort, dir: a.dir, validate: a.validate, top: a.top,
      };
      const t = await tryRun("research-rank-matrix", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),

  page({
    run: "rank_matrix_pairs", page: "Rank Matrix (Pairs tab)", at: "/rank-matrix",
    does: "the pair rankings of a group side by side",
    about: [
      "Rank Matrix's Pairs tab by its own code: every pair of the group (two of one sub-industry, or any two) and the newest saved Pair Book's pairs in it,",
      "each ranking's call (" + PM_COLUMNS.map((c) => c.k).join(", ") + ": the leg it favours and how strongly), the consensus leg, Split and Conflict, on each ranking's defaults.",
      "The group is tickers or a saved list; none = the whole workbook. At most 20,000 pairs.",
      "validate adds the tab's test: the consensus and each ranking (not the Pair Book) against the favoured leg less the other over the next 21 bars, month-end by month-end over five years (slow).",
      "No ranking here is shown to predict returns: read validate's t-stats, many tests at once.",
    ].join(" "),
    settings: {
      tickers: z.array(z.string().min(1).max(40)).min(2).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      peers: z.enum(["subindustry", "any"]).default("subindustry").describe("pairs of one sub-industry, or any two names"),
      book: z.string().regex(/^(newest|none|\d{4}-\d{2}-\d{2})$/).default("newest").describe("the saved Pair Book: newest, none, or its date"),
      min_have: z.number().int().min(1).max(4).default(2).describe("rankings with a call a pair needs to be listed"),
      only_conflicts: z.boolean().default(false).describe("only pairs where rankings favour different legs"),
      sort: z.enum(["consensus", "split", "pair", ...PM_COLUMNS.map((c) => c.k)] as [string, ...string[]]).default("consensus"), dir: z.enum(["asc", "desc"]).default("desc"),
      validate: z.boolean().default(false),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.tickers && a.list) throw new Error("one group: tickers or list");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined, peers: a.peers, book: a.book,
        minHave: a.min_have, onlyConflict: a.only_conflicts, sort: a.sort, dir: a.dir, validate: a.validate, top: a.top,
      };
      const t = await tryRun("research-rank-matrix-pairs", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),

  page({
    run: "ranking", page: "Ranking", at: "/ranking",
    does: "a weighted composite of metrics, and its test",
    about: [
      "Ranking's Table by its own code: each name's cross-sectional z of every metric (over the whole workbook, as on the page), the composite",
      "(the signed, weighted mean of the z's), and each metric's value (the page's units) and its percentile and z in its own history and in its group (level).",
      "Rank by a template from the page's menu (Relative Strength, Ridge Ranker, Dividend Spread, …) or one saved on it, or by metrics; metrics, weights and signs given replace the template's.",
      "The order is the template's, unless sort names a metric and reading. The names are tickers or a saved list; none = the whole workbook.",
      "The page's revision, attribution and Chart says columns are not here.",
      "validate adds the Validate tab on those names: the composite at each rebalance against the returns after (rank correlation, best less worst bucket, by horizon), each metric alone,",
      "and with two metrics or more the ridge fit's proposed weights (the Ridge Ranker), which fit noise unless beats_noise. Slow.",
      "No composite is shown to predict returns until its validate says so, and many tests at once can pass by luck.",
    ].join(" "),
    settings: {
      template: z.string().min(1).max(120).optional().describe("a template's name: one of the page's or a saved one"),
      metrics: z.array(z.string().min(1).max(120)).min(1).max(40).optional().describe("the metrics ranked, by the page's names"),
      weights: z.record(z.number().min(0)).optional().describe("a metric's weight (1 when not given)"),
      lower_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose lower values rank better"),
      higher_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose higher values rank better (the default)"),
      as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("a past day's ranking (default: the latest)"),
      avg_days: z.number().int().min(0).optional().describe("average each value over this many days (default 0: the day's own)"),
      history: z.number().int().min(2).optional().describe("days of own history the own readings read (default 250, or the template's)"),
      level: z.enum(LEVELS).default("subindustry").describe("the group readings' level"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      sort: z.string().min(1).max(120).optional().describe("composite, or a ranked metric (default: the template's order)"),
      reading: z.enum(["value", "z", "own_percentile", "own_z", "group_percentile", "group_z"]).default("value").describe("which of the metric's readings sort reads"),
      dir: z.enum(["asc", "desc"]).optional().describe("default: the template's (a template that signs its metrics ranks the highest composite first, else the lowest)"),
      validate: z.union([z.boolean(), z.object({
        years: z.number().int().min(VAL_LIMITS.years[0]).max(VAL_LIMITS.years[1]).default(DEFAULT_VAL_CFG.years),
        every: z.enum(VAL_EVERY.map((e) => e.key) as [string, ...string[]]).default(VAL_EVERY.find((e) => !("cadence" in e) && e.every === DEFAULT_VAL_CFG.every)!.key).describe("how often it rebalances"),
        within: z.enum(LEVELS).optional().describe("rank within each group of this level (default: across all the names)"),
        alpha: z.number().min(VAL_LIMITS.alpha[0]).max(VAL_LIMITS.alpha[1]).default(DEFAULT_VAL_CFG.alpha).describe("the cross-section's share: below 1 blends in each name against its own history"),
        ts_window: z.number().int().min(VAL_LIMITS.tsWindow[0]).max(VAL_LIMITS.tsWindow[1]).default(DEFAULT_VAL_CFG.tsWindow).describe("bars of own history, when alpha is below 1"),
        buckets: z.number().int().min(VAL_LIMITS.nBuckets[0]).max(VAL_LIMITS.nBuckets[1]).default(DEFAULT_VAL_CFG.nBuckets),
      }).strict()]).default(false).describe("true, or the tab's settings"),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.tickers && a.list) throw new Error("one group: tickers or list");
      if (!a.template && !a.metrics?.length) throw new Error("give a template or metrics");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const v = a.validate;
      const spec = {
        template: a.template, metrics: a.metrics, weights: a.weights, lowerIsBetter: a.lower_is_better, higherIsBetter: a.higher_is_better,
        asOf: a.as_of, avgDays: a.avg_days, history: a.history, level: a.level,
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined,
        sort: a.sort, reading: a.reading, dir: a.dir, top: a.top,
        validate: v === false ? false : v === true ? true : { years: v.years, every: v.every, within: v.within, alpha: v.alpha, tsWindow: v.ts_window, buckets: v.buckets },
      };
      const t = await tryRun("research-ranking", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),
  page({
    run: "val_rerate", page: "Re-rate and Residence", at: "/valuation",
    does: "metrics against their own history",
    about: [
      "Re-rate and Residence's table by its own code: for each name and metric (the page's units), where it sits in its own history now (richness 0-100,",
      "100 = the richest it has been, by the metric's orientation; z), a scenario (a % move, the nearest support and resistance on its own history, or a moving",
      "average of the price or the metric), the moves to its median and its ends (rerate), the time spent in each richness band, its tail spells and the median",
      "return over the horizon after days in a tail (time), its average and premium (level) and the shape of its daily changes (tails). columns says what each is.",
      "pairs: every pair of the names as a ratio (price, or the first metric), up to the page's 4,005; pinned adds chosen pairs to the names table.",
      "The names are tickers, a saved list or a group; none = the whole workbook. A tail return with few days is luck as often as not; none of this is shown to predict.",
    ].join(" "),
    settings: {
      metrics: z.array(z.string().min(1).max(120)).min(1).max(12).default(VRR.metricKeys).describe("metrics by the page's names (any the workbook holds)"),
      anchor: z.enum(VRR_LEVEL_MODES).default(VRR.levelMode).describe("the scenario: a fixed % move, the nearest critical levels, or a moving average"),
      move: z.number().gt(-100).default(VRR.pctMove).describe("the % move, for anchor percent (a price move for a valuation multiple)"),
      ma_type: z.enum(MA_TYPES as [string, ...string[]]).default(VRR.indMaType).describe("for anchor indicator"),
      ma_period: z.number().int().min(2).default(VRR.indMaPeriod).describe("bars, for anchor indicator"),
      ma_on: z.enum(VRR_IND_BASES).default(VRR.indBasis).describe("the average of the price or of the metric itself"),
      lookback: z.union([z.enum(VRR_LOOKBACKS.map((l) => l.label) as [string, ...string[]]), z.number().int().min(20)])
        .default(VRR_LOOKBACKS.find((l) => l.days === VRR.lookbackDays)!.label).describe("the history judged against: a preset or days"),
      basis: z.enum(VRR_BASES).default(VRR.basis).describe("each day against the lookback before it, or against all history before it"),
      horizon: z.enum(VRR_HORIZONS.map((h) => h.label) as [string, ...string[]]).default(VRR_HORIZONS.find((h) => h.days === VRR.horizon)!.label).describe("the forward return after a tail"),
      families: z.array(z.enum(["level", "tails", "rerate", "time"])).default(["rerate", "time"]).describe("the page's column groups shown (now, richness, z and the scenario always)"),
      tail_bars: z.enum(VRR_RET_BARS).default(VRR.retBars).describe("for tails: daily changes, or every 5th or 21st bar's"),
      pairs: z.boolean().default(false).describe("every pair of the names as a ratio, in place of the names"),
      pair_basis: z.enum(VRR_PAIR_BASES).default(VRR.pairBasis).describe("for pairs: the price ratio, or the first metric's"),
      pinned: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).max(50).optional().describe("pairs added to the names table, A/B"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      group: z.object({ level: z.enum(LEVELS), name: z.string().min(1).max(120) }).strict().optional().describe("only the workbook names of one group"),
      sort: z.string().min(1).max(40).default(VRR.sortCol).describe("ticker, or a column shown (the answer's columns)"),
      sort_metric: z.string().min(1).max(120).optional().describe("the metric sort reads (default the first)"),
      dir: z.enum(["asc", "desc"]).default(VRR.sortDir),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if (a.tickers && a.list) throw new Error("one group: tickers or list");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        metrics: a.metrics, anchor: a.anchor, move: a.move, maType: a.ma_type, maPeriod: a.ma_period, maOn: a.ma_on,
        lookback: a.lookback, basis: a.basis, horizon: a.horizon, families: a.families, tailBars: a.tail_bars,
        pairs: a.pairs, pairBasis: a.pair_basis, pinned: a.pinned,
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined, group: a.group,
        sort: a.sort, sortMetric: a.sort_metric, dir: a.dir, top: a.top,
      };
      const t = await tryRun("research-val-rerate", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),
  page({
    run: "bull_bear", page: "Valuation Workbench › Bull / Bear", at: "/valuation-workbench",
    does: "bear and bull multiples and prices",
    about: [
      "The Workbench's Bull / Bear lens by its own code: for each name, a bear, mid and bull P/FFO from four anchors (its own history, its peers, the",
      "growth its peers are paid for, the 10-year rate), the blend of the ones that hold, the price each gives (the estimate held flat), the moves to them",
      "and R/R (up ÷ down; the page: it did not predict 12-month returns). Your own multiple for a name (saved on the page) is shown with its price.",
      "ticker = the One name view, with its four anchors; else the All names table: tickers, a saved list or a group, none = the whole workbook.",
      "Names without a positive P/FFO history are left out.",
    ].join(" "),
    settings: {
      period: z.enum(BB_PERIODS.map((p) => p.key) as [string, ...string[]]).default(BB.period).describe("the P/FFO: this year's estimate, next year's, or the last twelve months"),
      band: z.enum(BB_BANDS.map((b) => b.label) as [string, ...string[]]).default(BB_BANDS.find((b) => b.k === BB.band)!.label).describe("each anchor's bear and bull percentiles"),
      horizon: z.enum(BB_HORIZONS.map((h) => h.label) as [string, ...string[]]).default(BB_HORIZONS.find((h) => h.k === BB.horizon)!.label).describe("how far ahead"),
      lookback: z.enum(BB_LOOKBACKS.map((l) => l.label) as [string, ...string[]]).default(BB_LOOKBACKS.find((l) => l.k === BB.lookback)!.label).describe("the history each anchor reads"),
      peers: z.enum(BB_PEER_LEVELS).default(BB.peerLevel).describe("the peer level to start from (it steps up until there are 5)"),
      rate_move: z.union(SHOCKS.map((x) => z.literal(x.k)) as unknown as [z.ZodLiteral<"hist">, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(BB.shock)
        .describe("the rates anchor's 10-year move: hist = its usual move over the horizon, or ± basis points"),
      widen_bear: z.union(BEAR_WIDENS.map((x) => z.literal(x.k)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(BB.bearWiden)
        .describe("the blend's bear case widened (1 = off)"),
      ticker: z.string().min(1).max(40).optional().describe("one name: the One name view"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      group: z.object({ level: z.enum(LEVELS), name: z.string().min(1).max(120) }).strict().optional().describe("only the workbook names of one group"),
      anchors: z.boolean().default(false).describe("each row's four anchors (always with ticker)"),
      sort: z.string().min(1).max(40).default("rr").describe("a column (the answer's columns)"),
      dir: z.enum(["asc", "desc"]).optional().describe("default: desc, asc for a text column"),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if ([a.ticker, a.tickers, a.list].filter(Boolean).length > 1) throw new Error("one group: ticker, tickers or list");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        period: a.period, band: a.band, horizon: a.horizon, lookback: a.lookback, peers: a.peers, rateMove: a.rate_move, widenBear: a.widen_bear,
        ticker: a.ticker, // the run checks it against the workbook, and refuses a pair or a basket in the page's words
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined, group: a.group,
        anchors: a.anchors, sort: a.sort, dir: a.dir, top: a.top,
      };
      const t = await tryRun("research-bull-bear", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),
  page({
    run: "attribution", page: "Valuation Workbench › Attribution", at: "/valuation-workbench",
    does: "a price move split into its multiple and its estimate",
    about: [
      "The Workbench's Attribution lens by its own code: over a window, the price move (simple %) and its log split, Δln(P) = Δln(M) + Δln(E), into",
      "re-rating (the multiple) and revisions (the estimate), each one's share and whether they agree. `symbol` (a ticker or a pair A/B) is the Single view:",
      "the split, the page's one-line takeaway, where the multiple sits against its own last 5 years, and the cumulative and rolling paths at month ends.",
      "Else the Table: each name's split (tickers, a saved list or a group; none = the whole workbook) and their equal-weight average. basis auto = FFO,",
      "then EPRA, then EPS. roll_adjust books a fiscal-year roll's step to the multiple, not to revisions (the page's switch).",
    ].join(" "),
    settings: {
      symbol: z.string().min(1).max(80).optional().describe("a ticker or a pair A/B: the Single view"),
      basis: z.enum(["auto", ...BASIS_FAMILIES] as [string, ...string[]]).default(ATTR.basisMode).describe("the estimate's family"),
      period: z.enum(BASIS_PERIODS as [string, ...string[]]).default(ATTR.basisPeriod).describe("the estimate's year, the last twelve months, or ACT (the reported TTM)"),
      window: z.union([z.enum(ATTR_WINDOWS.map((o) => o.label) as [string, ...string[]]), z.number().int().min(2)])
        .default(ATTR_WINDOWS.find((o) => o.days === ATTR.windowDays)!.label).describe("a preset or trading days"),
      frequency: z.enum(ATTR_FREQS as [string, ...string[]]).optional().describe(`the Single view's bars (default ${ATTR.attrFreq})`),
      rolling: z.number().int().min(2).max(1000).optional().describe(`the Single view's rolling window in bars (default ${ATTR.rollingDays})`),
      roll_adjust: z.boolean().default(true).describe("the page's FY roll switch"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1500).optional(),
      list: z.string().min(1).max(120).optional().describe("a saved list's name: its names"),
      group: z.object({ level: z.enum(LEVELS), name: z.string().min(1).max(120) }).strict().optional().describe("only the workbook names of one group"),
      sort: z.enum(ATTR_SORT_KEYS).default(ATTR.sortKey as (typeof ATTR_SORT_KEYS)[number]).describe("the Table's order"),
      dir: z.enum(["asc", "desc"]).default(ATTR.sortDir),
      top: z.number().int().min(1).max(2000).default(100).describe("rows listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if ([a.symbol, a.tickers, a.list].filter(Boolean).length > 1) throw new Error("one group: symbol, tickers or list");
      const tickers = a.tickers?.length ? k.tickersOf(a.tickers, 1500, ctx) : undefined;
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const spec = {
        symbol: a.symbol, basis: a.basis, period: a.period, window: a.window, frequency: a.frequency, rolling: a.rolling, rollAdjust: a.roll_adjust,
        tickers, list: list ? { name: list.name, tickers: k.tickersOf(list.tickers, 1500, ctx) } : undefined, group: a.group,
        sort: a.sort, dir: a.dir, top: a.top,
      };
      const t = await tryRun("research-attribution", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),
  page({
    run: "rv_track_record", page: "Valuation Workbench › Premium / Discount", at: "/premium-discount",
    does: "the lens's verdict on a name against what it is compared with, and the verdict's track record",
    about: [
      "The Premium / Discount lens's relative-value verdict by its own code: today's premium on the valuation metric against the",
      "premiums history paid at a growth gap like today's, and the growth gap against the gaps at a premium like today's:",
      "Attractive, Neutral or Expensive, with both samples. Then its track record: the verdict recomputed every 5 trading days",
      "from earlier data only, against the subject's 1-year return less the comparison's after each day, per verdict.",
      "compare: peer (the ticker's group at a level, its median), ticker (vs another name), basket (vs a saved list,",
      "cap-weighted or median) or group (group_a vs group_b: each a level and name, or a list; All REITs by name). The",
      "lens's own verdict, not relative_value's (the screeners').",
    ].join(" "),
    settings: {
      compare: z.enum(PD_COMPARE_MODES).default(PD.compareMode),
      ticker: z.string().min(1).max(40).optional().describe("the subject (all but compare: group)"),
      level: z.enum(PD_LEVELS).default(PD.dimension as (typeof PD_LEVELS)[number]).describe("the peer group's level (compare: peer)"),
      peer_value: z.string().min(1).max(120).optional().describe("another group at that level than the ticker's own (compare: peer)"),
      vs: z.string().min(1).max(40).optional().describe("the other name (compare: ticker)"),
      list: z.string().min(1).max(120).optional().describe("a saved list's name (compare: basket)"),
      weighting: z.enum(PD_AGGREGATIONS).default(PD.basketAggregation).describe("a list's series (compare: basket, or a group side that is a list)"),
      group_a: z.object({ level: z.enum(PD_LEVELS).optional(), name: z.string().min(1).max(120).optional(), list: z.string().min(1).max(120).optional() }).strict().optional()
        .describe(`compare: group's first side (default: the ticker's own ${PD.groupADim})`),
      group_b: z.object({ level: z.enum(PD_LEVELS).optional(), name: z.string().min(1).max(120).optional(), list: z.string().min(1).max(120).optional() }).strict().optional()
        .describe("compare: group's second side (default: All REITs)"),
      val_metric: z.string().min(1).max(80).default(UNIVERSE_VAL_METRIC),
      growth_metric: z.string().min(1).max(80).default(UNIVERSE_GROWTH_METRIC).describe("a growth series"),
      band: z.union(PD_BANDS.map((b) => z.literal(b.value)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]])
        .default(PD.rvBand).describe("how near a past day must be, in σ"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      const one = (t: string | undefined) => (t ? k.tickersOf([t], 1, ctx)[0] : undefined);
      const listOf = async (name: string) => { const l = await k.basket(k.api, name); return { name: l.name, tickers: k.tickersOf(l.tickers, 1500, ctx) }; };
      const sideOf = async (g?: { level?: string; name?: string; list?: string }) => {
        if (!g) return undefined;
        if (g.list && (g.level || g.name)) throw new Error("a group side is a level and name, or a list: not both");
        return g.list ? { list: await listOf(g.list) } : { level: g.level, name: g.name };
      };
      const spec = {
        compare: a.compare, ticker: one(a.ticker), level: a.level, peerValue: a.peer_value, vs: one(a.vs),
        list: a.list ? await listOf(a.list) : undefined, weighting: a.weighting,
        groupA: await sideOf(a.group_a), groupB: await sideOf(a.group_b), valMetric: a.val_metric, growthMetric: a.growth_metric, band: a.band,
      };
      const t = await tryRun("research-pd-verdict", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "metric_regression", page: "Correlation › Regression", at: "/correlation",
    does: "if one metric moves this much, how much another moves, on a name or pooled over a group",
    about: [
      "Correlation's Regression tab by its own code: Y's move for a typed move in X, fitted over non-overlapping windows (1, 3, 6 or 12 months)",
      "with errors clustered by window and by name, on one name or pooled over a group (each against the group that window when vs_peers).",
      "X is each name's own metric, a macro series (x_macro, a MACRO id) or one ticker's metric. The answer with its likely range; where Y is",
      "built from X (a multiple from its estimate) the arithmetic part and the rest; the page's verdict; past moves of about this size; the cuts",
      "(rises, falls, earlier and later halves), outliers counted less, a placebo and dates slid out of line; slopes by timing and by move size;",
      "each name's own and pulled slope. Slopes are per the page's step of X (+1%, +100bp, +1pp or +1 unit). How two moved together, not cause.",
    ].join(" "),
    settings: {
      x_kind: z.enum(["metric", "macro", "ticker"]).default(REG.xKind),
      x_metric: z.string().min(1).max(120).default(REG.xMetric).describe("x_kind metric: each name's own"),
      x_change: z.enum(["pct", "level"]).optional().describe("% change or level change (default: the metric's own)"),
      x_macro: z.string().min(1).max(80).default(REG.xMacro).describe("x_kind macro: a macro series id"),
      x_ticker: z.string().min(1).max(40).default(REG.xTicker).describe("x_kind ticker"),
      x_ticker_metric: z.string().min(1).max(120).default(REG.xTickerMetric),
      x_ticker_change: z.enum(["pct", "level"]).optional(),
      y_metric: z.string().min(1).max(120).default(REG.yMetric),
      y_change: z.enum(["pct", "level"]).optional(),
      move: z.number().finite().default(REG.move).describe("the move in X, in X's units"),
      names: z.enum(["group", "one"]).default(REG.names).describe("pool a group, or one name only (focus)"),
      focus: z.string().min(1).max(40).optional().describe("the name (names: one), or one to read out of the group"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(3000).optional().describe("the group: these names"),
      list: z.string().min(1).max(120).optional().describe("the group: a saved list's names"),
      group: z.object({ level: z.enum(LEVELS), name: z.string().min(1).max(120) }).strict().optional().describe("the group: one classification group (none: every workbook name)"),
      window: z.union(REG_WINDOWS.map((w) => z.literal(w.v)) as unknown as [z.ZodLiteral<1>, z.ZodLiteral<3>, z.ZodLiteral<6>, z.ZodLiteral<12>]).default(REG.window).describe("months"),
      lag: z.number().int().min(REG_LAGS[0]).max(REG_LAGS[REG_LAGS.length - 1]).default(REG.lag).describe("windows X leads Y by"),
      vs_peers: z.boolean().default(REG.peers).describe("each name against the group that window (a group, X its own metric)"),
      outliers: z.union(REG_TRIMS.map((t) => z.literal(t.v)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(REG.trim).describe("share of the biggest X moves dropped"),
      side: z.enum(REG_SIDES.map((x) => x.v) as [string, ...string[]]).default(REG.side),
      history: z.union([z.literal("all"), ...REG_YEARS.filter((y) => y.v != null).map((y) => z.literal(y.v as number))] as unknown as [z.ZodLiteral<"all">, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default("all").describe("all years, or the last N"),
      roll: z.boolean().default(REG.roll).describe("remove a fiscal-year roll's step"),
      top: z.number().int().min(1).max(500).default(50).describe("names listed"),
    },
    async go(a, { k, tryRun, ctx, fresh }) {
      if ([a.tickers, a.list, a.group].filter(Boolean).length > 1) throw new Error("one group: tickers, list or group");
      if (a.names === "one" && (a.tickers || a.list || a.group)) throw new Error("names: one reads focus alone");
      const list = a.list ? await k.basket(k.api, a.list) : undefined;
      const typed = a.tickers?.length ? k.tickersOf(a.tickers, 3000, ctx) : list ? k.tickersOf(list.tickers, 3000, ctx) : undefined;
      const spec = {
        xKind: a.x_kind, xMetric: a.x_metric, xChange: a.x_change, xMacro: a.x_macro, xTicker: a.x_ticker, xTickerMetric: a.x_ticker_metric,
        xTickerChange: a.x_ticker_change, yMetric: a.y_metric, yChange: a.y_change, move: a.move, names: a.names, focus: a.focus,
        group: a.names === "one" ? undefined : typed ? { tickers: typed } : a.group ? { level: a.group.level, value: a.group.name } : undefined,
        window: a.window, lag: a.lag, peers: a.vs_peers, trim: a.outliers, side: a.side, fromYear: a.history === "all" ? null : a.history, roll: a.roll, top: a.top,
      };
      const t = await tryRun("research-regression", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), ...(list ? { list: list.name } : {}), data_to: t.dataDate };
    },
  }),
  page({
    run: "driver_scan", page: "Correlation › Drivers", at: "/correlation",
    does: "which macro series, or which lists, move with a name or a list's close",
    about: [
      "Correlation's Drivers tab by its own code: every cached macro series (and, with include_lists, every saved list and auto basket's",
      "aggregate close) correlated with a name's or a list's price or its 1, 5, 21 or 63-day returns, over windows of 30 to 756 bars and",
      "leads / lags of -60 to +60 bars (+ = the factor leads). Each factor's best |correlation|, its sign, rank correlation, window, lag,",
      "how steady it is across windows, observations and p-value, strongest first. Each row is its best of every window and lag tried.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).optional().describe(`the target name (default ${DRIVER_DEFAULTS.ticker} when no list)`),
      list: z.string().min(1).max(120).optional().describe("the target: a saved list's or auto basket's aggregate close (its name or id)"),
      target: z.enum(DRIVER_TARGET_MODES.map((m) => m.value) as [string, ...string[]]).default(DRIVER_DEFAULTS.targetMode).describe("the price, or its returns over 1, 5, 21 or 63 days"),
      include_macro: z.boolean().default(DRIVER_DEFAULTS.includeMacro),
      include_lists: z.boolean().default(DRIVER_DEFAULTS.includeBaskets).describe("every saved list and auto basket as a factor"),
      min_obs: z.number().int().min(DRIVER_MIN_OBS_FLOOR).max(5000).default(DRIVER_DEFAULTS.minObs),
      top: z.number().int().min(1).max(500).default(30).describe("rows listed (the page shows 30)"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      if (a.ticker && a.list) throw new Error("the target is a ticker or a list, one of the two");
      const spec = {
        ...(a.list ? { basket: a.list } : { ticker: a.ticker ?? DRIVER_DEFAULTS.ticker }),
        targetMode: a.target, includeMacro: a.include_macro, includeBaskets: a.include_lists, minObs: a.min_obs, top: a.top,
      };
      const t = await tryRun("research-driver-scan", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "pair_detail", page: "Pairs", at: "/pairs",
    does: "one pair's stats strip, rolling beta and R², OLS residual, % residence and return distribution",
    about: [
      "Pairs › Compare by its own code on one pair (two tickers, a ticker and a list, or one name on two series): the stats strip now (ratio,",
      "log ratio, its z over z_window bars, the spread z on a beta_lookback-bar beta, the OLS residual z over ols_resid_window bars, correlation,",
      "rolling beta and R², percentile rank, the beta-adjusted spread rolling and in sample), the ratio's mean, σ, low and high, the",
      "cointegration test, % Residence (the share of its history in each z and percentile band, its tails' runs), the OLS fit of A's returns on",
      "B's, and the Return Distribution tile (the ratio's log returns over a lookback: histogram and tail statistics). stats_on recomputes it on",
      "weekly or monthly bars, every window counting those bars. A stale pair has no readings now (data_ends).",
    ].join(" "),
    settings: {
      ...PAIR_LEGS,
      z_window: z.number().int().min(PAIRS_WINDOW_MIN.zWindow).max(PAIRS_Z_MAX).default(PAIRS_DEFAULTS.zWindow),
      beta_lookback: z.number().int().min(PAIRS_WINDOW_MIN.betaLookback).max(5000).default(PAIRS_DEFAULTS.betaLookback),
      spread_z_window: z.number().int().min(PAIRS_WINDOW_MIN.spreadZWindow).max(5000).default(PAIRS_DEFAULTS.spreadZWindow),
      ols_resid_window: z.number().int().min(PAIRS_WINDOW_MIN.olsResidWindow).max(5000).default(PAIRS_DEFAULTS.olsResidWindow),
      stats_on: z.enum(["daily", "weekly", "monthly"]).default(PAIRS_DEFAULTS.statsFreq).describe("the bars the statistics run on"),
      dist_window: z.enum(RETURN_DIST_WINDOWS.map((w) => w.key) as [string, ...string[]]).default(RETURN_DIST_DEFAULTS.win).describe("the Return Distribution's lookback"),
      dist_bins: z.number().int().min(RETURN_DIST_BINS.min).max(RETURN_DIST_BINS.max).default(RETURN_DIST_DEFAULTS.bins),
      dist_bars: z.enum(["daily", "weekly", "monthly"]).optional().describe("the Return Distribution's bars (default stats_on)"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const spec = {
        ...pairLegSpec(a), zWindow: a.z_window, betaLookback: a.beta_lookback, spreadZWindow: a.spread_z_window, olsResidWindow: a.ols_resid_window,
        statsFreq: a.stats_on, distWindow: a.dist_window, distBins: a.dist_bins, ...(a.dist_bars ? { distBars: a.dist_bars } : {}),
      };
      const t = await tryRun("research-pair-detail", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "pair_signals", page: "Pairs", at: "/pairs",
    does: "one pair's signals now, what followed each bucket of them, and its ratio attribution",
    about: [
      "Pairs › Compare's Signal Analyzer and valuation lenses by their own code on one pair's daily rows: each signal now (ratio z, OLS residual z,",
      "spread z, percentile), the best one now with its direction and expected 20-day move, one signal's buckets (`signal`) with the ratio's",
      "average move and hit rate 5, 10, 20 and 60 days after, and its closest past analogs (daily, or month-end with 1, 3, 6-month horizons).",
      "Then Ratio Attribution (the ratio's trailing 1-year move, the multiple's part and the estimates') and Premium vs Growth (A's premium to B",
      "on the universe's valuation metric and the growth gap). What followed in the pair's own past, not a forecast.",
    ].join(" "),
    settings: {
      ...PAIR_LEGS,
      signal: z.enum(["raw_z", "ols_z", "spread_z", "pct"]).default("raw_z").describe("whose buckets and analogs to list"),
      analog_bars: z.enum(["daily", "monthly"]).default("daily"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-pair-signals", { ...pairLegSpec(a), signal: a.signal, analogBars: a.analog_bars }, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "book_matrix", page: "Long/Short Book › Matrix", at: "/book",
    does: "the Book's longs × shorts correlation, each name's average to the other side, most hedged first",
    about: [
      "The Long/Short Book's Matrix (Correlation view) by its own code on the person's saved Book: its names correlated over the Book's",
      "window and bars, against its saved scope as the pool, as the page runs them. Each long against each short (or the whole book, `shape`",
      "all: every name against every other, with its average to the other side and to its own), each row's and column's average, weighted by",
      "size where every position has one (`weighting`), in book order or most hedged first (`order`), the overall long-vs-short ρ and the",
      "Hedged tile, and the long leg against the short leg: ρ, beta of the longs on the shorts and the rolling ρ (`every` adds its line). A",
      "long and a short that move together hedge each other; how they moved, not what comes next. The live Book only, not a snapshot.",
    ].join(" "),
    settings: {
      window: z.union(BOOK_WINDOWS.map((w) => z.literal(w)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).optional().describe(`trading days (${BOOK_WINDOWS.join(", ")}; default the Book's own)`),
      freq: z.enum(BOOK_FREQS).optional().describe("the bars (default the Book's own)"),
      shape: z.enum(MATRIX_SHAPES).default(MATRIX_CORR_DEFAULTS.shape).describe("ls = longs × shorts, all = the whole book"),
      order: z.enum(MATRIX_ORDERS).default(MATRIX_CORR_DEFAULTS.order).describe("book order, or most hedged first"),
      weighting: z.enum(MATRIX_WEIGHTINGS).default(MATRIX_CORR_DEFAULTS.weighting).describe("averages by size (every position needs one) or equal"),
      every: z.enum(["none", "week", "month"]).default("none").describe("adds the rolling ρ's line, one value a period"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const spec = { ...(a.window != null ? { window: a.window } : {}), ...(a.freq ? { freq: a.freq } : {}), shape: a.shape, order: a.order, weighting: a.weighting, every: a.every };
      const t = await tryRun("research-book-matrix", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "basket_performance", page: "Basket Performance", at: "/basket-performance",
    does: "every auto basket and saved list side by side: returns by period, breadth, spread, Move z, a basket's members",
    about: [
      "Basket Performance by its own code: each basket of the sets switched on (sectors, subindustries, tags, your lists…) with its",
      "returns over 1D to 12M, YTD and an optional custom start (its own index, or its members' plain average with `weighting` equal),",
      "against the benchmark, its members' breadth, spread, best and worst five on the sort `period`, and its Move z (how unusual the",
      "move is for that basket), in the page's sort, under each set (`limit` rows a set). `basket` opens one basket's member table:",
      "each member's returns, z in the basket, vs the basket, and its valuation on `metric` against the basket's peers and its own",
      "5 years. `preset` applies one of the page's presets (ready-made, or saved on the page) first; the settings given go on top.",
    ].join(" "),
    settings: {
      preset: z.string().optional().describe(`a preset by name: ${BASKET_PERF_PRESETS.map((p) => p.name).join("; ")}; or one saved on the page`),
      sets: z.array(z.string()).optional().describe(`basket sets: ${Object.values(SET_SHORT).join(", ")} (default ${DEFAULT_SETS.map((k) => SET_SHORT[k]).join(", ")})`),
      splits: z.boolean().optional().describe("subindustries split by country and exchange too"),
      period: z.enum(["custom", ...BASKET_PERIODS] as [string, ...string[]]).optional().describe(`the sort period (default ${BASKET_PERF_DEFAULTS.sortPeriod})`),
      custom_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("adds a Since column from this date (YYYY-MM-DD)"),
      weighting: z.enum(["basket", "equal"]).optional().describe("each basket's own index, or its members' plain average"),
      bench: z.string().optional().describe("universe (cap-weighted), universe-eq, VNQ, SPY, or a list's name or id (default universe)"),
      search: z.string().optional().describe("baskets whose name holds this, or that hold this ticker"),
      sort_by: z.enum(["return", "vs_bench", "breadth", "spread", "move_z", "name", "members"]).optional().describe("default return on the period"),
      dir: z.enum(["asc", "desc"]).optional(),
      basket: z.string().optional().describe("a basket shown, by name or id: its member table"),
      metric: z.string().optional().describe(`the member table's valuation metric (default ${BASKET_PERF_DEFAULTS.metric})`),
      limit: z.number().int().min(1).max(500).optional().describe("rows a set, and members (default 25)"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      // Only what was given: a preset sets what it sets, and the settings given go on top (the run fills the rest).
      const spec = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      const t = await tryRun("research-basket-performance", spec, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "rates_forward", page: "Rates Forward", at: "/rates-forward",
    does: "the Treasury curve's forward path, the cuts it prices, the term premium, and the convexity score",
    about: [
      "Rates Forward by its own code on FRED's Treasury yields: the spot curve, the forward curve bootstrapped from it today, 30 and",
      "90 days back, the cuts it prices by 12 and 24 months from the 3-month bill, the 2-year and the 2s10s with their changes, the",
      "10-year split into expectations and term premium, and the convexity score (forward path, 2-year direction, term premium, 2s10s)",
      "with where it stands in its last 10 years on `score_freq` points; `history` adds the score's line. What is priced now, not a forecast.",
    ].join(" "),
    settings: {
      score_freq: z.enum(SCORE_FREQS).default(SCORE_FREQ_DEFAULT).describe("the score history's points: daily, the last day of each week or month"),
      history: z.boolean().default(false).describe("adds the score's line over the 10 years"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-rates-forward", { score_freq: a.score_freq, history: a.history }, fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "macro_regime", page: "Macro Regime", at: "/regime",
    does: "each month's growth × inflation regime, what would change it, and how names did in each",
    about: [
      "Macro Regime by its own code on FRED's GDP (GDPNow after the last print) and CPI: the regime now and its Mild / Strong tier, since",
      "when, the 6-month moves in growth and inflation behind it, the moves that would change it, the market's latest readings, each",
      "regime's share of history and recent episodes, and each name's return in each regime (or a workbook metric's change), with the",
      "regime averages. Names: a saved list or auto basket, `tickers`, or every workbook name. What happened, not a forecast.",
    ].join(" "),
    settings: {
      confirm_months: z.union([z.literal(1), z.literal(3), z.literal(6)]).default(MACRO_REGIME_DEFAULTS.confirmMonths as 3).describe("months in a row before a new regime counts (the page's 1, 3 or 6)"),
      list: z.string().min(1).max(200).optional().describe("a saved list or auto basket, by id or name"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1000).optional(),
      metric: z.string().min(1).max(80).optional().describe("a workbook metric's change instead of price"),
      change: z.enum(["pct", "level"]).optional().describe("a metric's change: % or in its unit (default: the metric's own)"),
      sort_by: z.enum(["goldilocks", "reflation", "stagflation", "deflation", "name"]).optional().describe("the names' order: a regime's stat, or name (default: Goldilocks)"),
      stat: z.enum(["return", "up_months", "sharpe"]).optional().describe("which stat of that regime (default: return)"),
      dir: z.enum(["asc", "desc"]).optional().describe("default: desc, a name asc"),
      limit: z.number().int().min(1).max(500).default(25),
      episodes: z.number().int().min(0).max(200).default(12).describe("how many of the latest episodes to list"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      if (a.list && a.tickers?.length) throw new Error("names: a list or tickers, one of the two");
      if (a.change && !a.metric) throw new Error("change is for a metric: price moves are % changes");
      const t = await tryRun("research-macro-regime", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "signal_rank", page: "Universal Hit-Rate › Live Signal Rank", at: "/universal-screener",
    does: "stocks with a live signal today, ranked by how that stock's past picks did",
    about: [
      "Live Signal Rank by its own code: at every month-end each stock's live signals (fired within `live_bars` trading days)",
      "are scored on the trades finished by then, and the best is that month's pick. Today's stocks with a live pick, ranked by",
      "their past picks' record (`rank_by`), and Validate's test of that record across the stocks, with its verdict. Signals: the",
      "screener's enabled price/volume ones (its defaults unless `signals`). Names: a saved list or auto basket, `tickers`, or",
      "every workbook name. A long run: start it as a job.",
    ].join(" "),
    settings: {
      list: z.string().min(1).max(200).optional().describe("a saved list or auto basket, by id or name"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1000).optional(),
      signals: z.array(z.string().min(1).max(80)).min(1).max(200).optional().describe("signal ids (default: the screener's enabled ones)"),
      bars: z.enum(["daily", "weekly"]).default(SR_DEFAULTS.bars ?? "daily").describe("weekly: completed weeks, the day settings in weeks"),
      horizon: z.union(SR_HORIZONS.map((h) => z.literal(h)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]])
        .default(SR_DEFAULTS.h).describe("trading days a pick is held"),
      live_bars: z.number().int().min(SRL.liveBars[0]).max(SRL.liveBars[1]).default(SR_DEFAULTS.liveBars).describe("live: fired within this many trading days"),
      min_trades: z.number().int().min(SRL.minOcc[0]).max(SRL.minOcc[1]).default(SR_DEFAULTS.minOcc).describe("fewest finished training trades"),
      max_per_year: z.number().int().min(SRL.maxPerYear[0]).max(SRL.maxPerYear[1]).default(SR_DEFAULTS.maxPerYear).describe("a setting firing more often is dropped"),
      min_t: z.number().min(SRL.minT[0]).max(SRL.minT[1]).default(SR_DEFAULTS.minT).describe("least training t to be picked"),
      rank_by: z.enum(SR_RANK_BY.map((b) => b.v) as [string, ...string[]]).default(SRP.by),
      min_picks: z.number().int().min(SRL.minRec[0]).max(SRL.minRec[1]).default(SRP.minRec).describe("fewest past picks to be scored"),
      years: z.number().int().min(SRL.years[0]).max(SRL.years[1]).default(SRP.years).describe("Validate's years"),
      limit: z.number().int().min(1).max(500).default(25),
      picks: z.boolean().default(false).describe("each row's recent month-end picks and what followed"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      if (a.list && a.tickers?.length) throw new Error("names: a list or tickers, one of the two");
      const t = await tryRun("research-signal-rank", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "pair_ratios", page: "Pair Rank › Ratios", at: "/pair-rank",
    does: "every pair of a group on one metric: where each ratio stands against its own past",
    about: [
      "Pair Rank's Ratios tab by its own code: every pair of the legs on one `metric` (price as the tab opens, or a workbook",
      "metric), the ratio now, its z against its own `lookback`, its mean and spread, and its 30- and 90-day changes, in the",
      "tab's sort, with its filters (`extreme_only` beyond `z`, value ranges) and search. Legs: a saved list or auto basket,",
      "`tickers`, or every workbook name, and `basket_legs` (lists as legs of their own; `basket_pairs_only` keeps the pairs",
      "with one). A leg off the workbook is its price in its own currency.",
    ].join(" "),
    settings: {
      list: z.string().min(1).max(200).optional().describe("a saved list or auto basket, by id or name"),
      tickers: z.array(z.string().min(1).max(40)).min(2).max(1000).optional(),
      basket_legs: z.array(z.string().min(1).max(200)).min(1).max(20).optional().describe("lists as legs of their own (their series)"),
      basket_pairs_only: z.boolean().optional().describe("only pairs with a basket leg"),
      metric: z.string().min(1).max(80).default(PRD.metric),
      lookback: z.enum(RATIO_LOOKBACKS.map((o) => o.value) as [string, ...string[]]).default(PRD.lookback).describe("trading days of the ratio's past, or all"),
      z: z.union(RATIO_ZS.map((v) => z.literal(v)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(PRD.zThreshold).describe("the extreme threshold, σ"),
      extreme_only: z.boolean().default((PRD.filterMode as string) === "extreme").describe("only pairs beyond ±z (the tab opens on all)"),
      sort_by: z.enum(RATIO_SORTS.map((o) => o.value) as [string, ...string[]]).default(PRD.sortBy),
      search: z.string().min(1).max(200).optional().describe("one leg, or A/B"),
      filters: z.object(Object.fromEntries(["z", "ratio", "change_30d", "change_90d", "mean", "std"].map((k) => [k, z.object({ min: z.number().optional(), max: z.number().optional() }).optional()]))).optional()
        .describe("value ranges a column (change in %)"),
      limit: z.number().int().min(1).max(500).default(25),
    },
    async go(a, { tryRun, ctx, fresh }) {
      if (a.list && a.tickers?.length) throw new Error("names: a list or tickers, one of the two");
      if (a.basket_pairs_only && !a.basket_legs?.length) throw new Error("basket_pairs_only is for basket legs");
      const t = await tryRun("research-pair-ratios", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "guidance_walk", page: "Event Lab › Guidance walk", at: "/guidance-walk",
    does: "one company's guidance print by print, and where each fiscal year landed",
    about: [
      "Event Lab's Guidance walk by its own code, from the uploaded fundamentals: one company's guidance for one metric",
      "`family` print by print (the low–high band and midpoint), the Street's FY1 at those prints and the fiscal-year",
      "actual, and the per-year table (initial guide → latest, raises and cuts, actual vs initial, latest and the Street",
      "at issuance). With no `ticker` it opens as the page does, on the first company, and lists every company covered.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).optional().describe("the company; left out, the first covered A→Z, with the list"),
      family: z.enum(GUIDANCE_FAMILIES.map((f) => f.key) as [string, ...string[]]).optional().describe("the guided metric; left out, the company's first"),
      prints: z.boolean().default(true).describe("every print as the chart draws it, besides the per-year table"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-guidance-walk", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "fundamental_drivers", page: "Event Lab › Fundamental drivers", at: "/fundamental-drivers",
    does: "which reported KPIs moved the stock at its prints, and which way",
    about: [
      "Event Lab's Fundamental drivers by its own code, from the uploaded fundamentals: the print-day reaction (or a",
      "`metric`'s change across the print) regressed on each KPI's reading at every print, a row per KPI × `measure`, in",
      "the table's order (|t| unless `sort_by`), with the slope per 1σ, r, R², ρ, the hit rate, the partial r beyond the",
      "headline surprise and what the latest print implied. One `ticker` (the first covered as the page opens), or",
      "`view: group` pooled over a list, tickers or every covered name. A regression on past prints, not a forecast.",
    ].join(" "),
    settings: {
      view: z.enum(["ticker", "group"]).default("ticker"),
      ticker: z.string().min(1).max(40).optional().describe("one company; left out, the first with uploaded fundamentals"),
      list: z.string().min(1).max(200).optional().describe("the group view: a saved list or auto basket"),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(1000).optional().describe("the group view: the names"),
      measure: z.enum(["best", ...DRIVER_MEASURES] as [string, ...string[]]).default(DEFAULT_DRIVER_CFG.measure).describe("how a KPI is read: its level, QoQ, YoY, YoY acceleration, vs Street, or the best of each"),
      horizon: z.enum(DRIVER_HORIZONS as [string, ...string[]]).default(DEFAULT_DRIVER_CFG.horizon).describe("the reaction day, the open gap, or +5/+20/+60 days"),
      excess: z.boolean().default(DEFAULT_DRIVER_CFG.excess).describe("the reaction net of the benchmark (price only)"),
      benchmark: z.enum(DRIVER_BENCHMARKS as [string, ...string[]]).default("SPY"),
      control: z.boolean().default(DEFAULT_DRIVER_CFG.control).describe("the partial r beyond the headline surprise"),
      min_n: z.number().int().min(3).max(40).default(DEFAULT_DRIVER_CFG.minN).describe("rows need this many prints"),
      metric: z.string().min(1).max(120).optional().describe("the reaction measured on a metric's change across the print, not the price"),
      change: z.enum(["pct", "level"]).optional().describe("the metric's change as % or as a level"),
      sort_by: z.enum(DRIVER_COLUMNS.map((c) => c.key) as [string, ...string[]]).default("abst").describe("a column of the table; abst = |t|"),
      sort_dir: z.enum(["desc", "asc"]).default("desc"),
      limit: z.number().int().min(1).max(500).default(25),
    },
    async go(a, { tryRun, ctx, fresh }) {
      if (a.view === "ticker" && (a.list || a.tickers?.length)) throw new Error("one company: ticker (a list or tickers is for view: group)");
      if (a.view === "group" && a.ticker) throw new Error("the group view takes a list or tickers, not ticker");
      if (a.list && a.tickers?.length) throw new Error("names: a list or tickers, one of the two");
      const t = await tryRun("research-fundamental-drivers", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "chart_similar_setups", page: "Charts › Similar Setups panel", at: "/",
    does: "a name's past bars most like today on six signals, and what followed",
    about: [
      "Charts' Similar Setups panel by its own code: today's six signals on `ticker` (distance from its 50- and 200-bar",
      "averages, 1M and 3M return, 30-day volatility, RSI-14), each z-scored against the name's own history; the `top_n`",
      "past bars nearest them (none from the last `exclude_last`), and their forward 1M / 3M / 6M / 1Y against every",
      "candidate's. On the chart's `bars`: weekly and monthly match on completed periods. What followed, not a forecast.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).describe("the name on the chart"),
      bars: z.enum(["daily", "weekly", "monthly"]).default("daily").describe("the chart's bar size; an hourly chart matches on days"),
      top_n: choiceOf(SIMILAR_TOP_NS, CHART_SIMILAR_DEFAULTS.topN).describe(`matches listed: ${SIMILAR_TOP_NS.join(", ")}`),
      exclude_last: z.enum(SIMILAR_EXCLUDE.map((x) => x.label) as [string, ...string[]]).default(SIMILAR_EXCLUDE.find((x) => x.days === CHART_SIMILAR_DEFAULTS.excludeLast)!.label).describe("no match from this close to today"),
      signals: z.array(z.enum(SIMILAR_SIGNAL_KEYS as [string, ...string[]])).min(1).max(6).optional().describe("the signals matched on; left out, all six"),
      sort_by: z.enum(["date", "distance", "fwd1M", "fwd3M", "fwd6M", "fwd1Y", ...SIMILAR_SIGNAL_KEYS.map((k) => `z:${k}`)] as [string, ...string[]]).optional().describe("a column of the matches; left out, nearest first"),
      sort_dir: z.enum(["desc", "asc"]).default("desc"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-chart-similar-setups", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "chart_patterns", page: "Charts › Patterns panel", at: "/",
    does: "the chart patterns a daily chart of a name finds, and the most relevant",
    about: [
      "Charts' Patterns panel by its own code, on the name's daily candles: the triangles, wedges, rectangles, head and",
      "shoulders, double and triple tops and bottoms, cups and flags the detector finds with the panel's `sensitivity`,",
      "`max_patterns`, `lookback_bars` and `timeframe`, what the chart draws (Main lines only: the two key ones), their",
      "trigger and target, and the panel's most relevant five. Read with hindsight (the detector reads later bars): what",
      "the chart shows now, not a signal.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).describe("the name on the chart"),
      timeframe: z.enum(PATTERN_TIMEFRAMES.map((t) => t.key) as [string, ...string[]]).default(PATTERN_DEFAULTS.timeframe).describe("the bars the detector reads: daily, or the daily bars made weekly or monthly; both reads daily, as Charts does"),
      sensitivity: z.number().int().min(PATTERN_BOUNDS.sensitivity.min).max(PATTERN_BOUNDS.sensitivity.max).default(PATTERN_DEFAULTS.sensitivity).describe("0 strict … 100 loose"),
      max_patterns: z.number().int().min(PATTERN_BOUNDS.maxPatterns.min).max(PATTERN_BOUNDS.maxPatterns.max).default(PATTERN_DEFAULTS.maxPatterns).describe("0 = no limit"),
      lookback_bars: z.number().int().min(PATTERN_BOUNDS.lookbackBars.min).max(PATTERN_BOUNDS.lookbackBars.max).multipleOf(PATTERN_BOUNDS.lookbackBars.step).default(PATTERN_DEFAULTS.lookbackBars).describe("0 = all history"),
      patterns: z.array(z.enum(PATTERN_LIST.map((p) => p.key) as [string, ...string[]])).min(1).max(PATTERN_LIST.length).optional().describe("the patterns looked for; left out, all"),
      most_relevant: z.boolean().default(PATTERN_DEFAULTS.showMostRelevant),
      main_lines_only: z.boolean().default(true).describe("Charts' Main lines only (on by default): only the two key patterns drawn"),
      key_lookback: z.number().int().min(1).max(500).optional().describe("Main lines only's \"Breaks in last\" bars; left out, Charts' default"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-chart-patterns", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "ratings_verdict", page: "Ratings › Backtest", at: "/ratings",
    does: "one name's Buy% read as loved or unloved, rising or falling, and what the price did after each",
    about: [
      "The Ratings page's verdict backtest (a name's Backtest button) by its own code: Buy% (the share of Buy in the",
      "Buy / Hold / Sell analyst counts) on each sampled date sorted into loved / unloved × rising / falling (and mid)",
      "against its own history, the forward returns after each state against all dates, the verdict at `horizon`,",
      "today's state, and how the Buy% change has lined up with the return after it. Daily or monthly `bars`, each with",
      "the modal's preset; the boxes it lets you change can be set. A record on past dates, not a forecast.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).describe("the workbook name"),
      bars: z.enum(["daily", "monthly"]).default("daily").describe("daily bars, or calendar months (finished ones): the bar counts below count months then"),
      hi_pctile: z.number().min(50).max(100).optional().describe("Buy%'s own-history percentile at or above which it is loved; left out, the bars' preset's"),
      lo_pctile: z.number().min(1).max(100).optional().describe("the percentile at or below which it is unloved; left out, the preset's"),
      trend: z.number().int().min(1).max(2000).optional().describe("bars over which Buy%'s change is its trend; left out, the preset's"),
      deadband: z.number().min(0).max(100).optional().describe("a change within this many points is flat; left out, the preset's"),
      step: z.number().int().min(1).max(2000).optional().describe("sample every this many bars; left out, the preset's"),
      horizon: z.number().int().min(1).optional().describe(`the verdict's horizon in bars, one of the bars' preset's (daily ${RATINGS_DAILY.horizons.join(", ")}; monthly ${RATINGS_MONTHLY.horizons.join(", ")}); left out, the preset's`),
      samples: z.number().int().min(0).max(5000).default(0).describe("the last this many sampled dates with their state and forward returns, as the modal's CSV"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-ratings-verdict", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "si_verdict", page: "Short Interest › Backtest", at: "/short-interest",
    does: "one name's short interest read as high or low, rising or falling, and what the price did after each",
    about: [
      "The Short Interest page's verdict backtest (a name's Backtest button) by its own code: short interest (the",
      "workbook's, or FINRA's with `source`) on each sampled date sorted into high / low × rising / falling (and mid)",
      "against its own history, the forward returns after each state against all dates, the verdict at `horizon`, today's",
      "state, and how the change in short interest has lined up with the return after it. Daily or monthly `bars`, each",
      "with the modal's preset; the boxes it lets you change can be set. A record on past dates, not a forecast.",
    ].join(" "),
    settings: {
      ticker: z.string().min(1).max(40).describe("the workbook name"),
      source: z.enum(Object.keys(SI_SOURCES) as [string, ...string[]]).default("workbook")
        .describe(`whose short interest: ${Object.entries(SI_SOURCES).map(([k, v]) => `${k} ("${v.level}")`).join(", ")}, as the page's source switch`),
      bars: z.enum(["daily", "monthly"]).default("daily").describe("daily bars, or calendar months (finished ones): the bar counts below count months then"),
      hi_pctile: z.number().min(50).max(100).optional().describe("short interest's own-history percentile at or above which it is high; left out, the bars' preset's"),
      lo_pctile: z.number().min(1).max(100).optional().describe("the percentile at or below which it is low; left out, the preset's"),
      trend: z.number().int().min(1).max(2000).optional().describe("bars over which its change is its trend; left out, the preset's"),
      deadband: z.number().min(0).max(100).optional().describe("a change within this many points is flat; left out, the preset's"),
      step: z.number().int().min(1).max(2000).optional().describe("sample every this many bars; left out, the preset's"),
      horizon: z.number().int().min(1).optional().describe(`the verdict's horizon in bars, one of the bars' preset's (daily ${SI_DAILY.horizons.join(", ")}; monthly ${SI_MONTHLY.horizons.join(", ")}); left out, the preset's (${SI_DAILY.primaryHorizon} or ${SI_MONTHLY.primaryHorizon})`),
      samples: z.number().int().min(0).max(5000).default(0).describe("the last this many sampled dates with their state and forward returns, as the modal's CSV"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-si-verdict", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return { ...(t.data as Row), data_to: t.dataDate };
    },
  }),
  page({
    run: "spread_technicals", page: "Yield Correlation › Spread TA", at: "/yield-correlation",
    does: "the Treasury curve spread's moving averages, Bollinger Bands, MACD and RSI",
    about: [
      "The Yield Correlation page's Spread TA tab by its own code: the 10y-2y (or 5y-2y, 10y-5y) spread on each day both",
      "yields have, with the tab's indicators on it (RSI(14), MACD(12, 26, 9), Bollinger(20, 2) and every moving average it",
      "offers), each computed by the alert engine as the tab draws it. The newest reading of each, and with `bars` the last",
      "points with the lines, in basis points as the tab shows them.",
    ].join(" "),
    settings: {
      spread: z.enum(SPREADS.map((x) => x.value) as [string, ...string[]]).default(SPREAD_TA_DEFAULTS.spread).describe(`the spread: ${SPREADS.map((x) => `${x.value} (${x.label})`).join(", ")}`),
      mas: z.array(z.enum(SPREAD_MAS.map((d) => d.key) as [string, ...string[]])).max(SPREAD_MAS.length).optional()
        .describe(`the averages \`bars\`' rows carry; left out, the tab's (${SPREAD_TA_DEFAULTS.mas.join(", ")}). The newest reading has every one`),
      bars: z.number().int().min(0).max(5000).default(0).describe("the newest this many daily points, each with the spread, RSI, MACD, Bollinger and the `mas`"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const t = await tryRun("research-spread-technicals", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return t.data as Row;
    },
  }),
  page({
    run: "global_universe", page: "Universe › Global", at: "/global-universe",
    does: "the Global Universe's table: every listing with its classification, size, next earnings and last report",
    about: [
      "Universe › Global by its own code: the listings the alert database keeps (less the names hidden on the page), with",
      "the reclassifications, each with its levels, price, market cap, sales, volume, P/E, next earnings and last report;",
      "the page's level filters, search, pasted tickers, \"Reported in the last\" filter and sort, and with `group_by` its",
      "group headers (count, and total market cap, sales and $ ADV). The column funnels and tag columns stay the page's.",
    ].join(" "),
    settings: {
      filters: z.object(Object.fromEntries(ALL_CLASS_KEYS.map((k) => [k, z.array(z.string().min(1).max(200)).max(500).optional()]))).strict().optional()
        .describe("the level filters: a level's list keeps a row with any of its values (as written in the table), and every level given must match"),
      search: z.string().max(200).optional().describe("the page's search: a ticker, name or tag value containing this text"),
      tickers: z.array(z.string().min(1).max(40)).max(2000).optional().describe("the pasted tickers, added back to the rows whatever the filters"),
      reported_within_days: z.union(REPORTED_WITHIN_DAYS.map((d) => z.literal(d)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).optional()
        .describe("\"Reported only\": names whose last report is within this many days (0 = any report on record); left out, off"),
      sort: z.enum([...ALL_CLASS_KEYS, ...Object.keys(GLOBAL_COLS)] as [string, ...string[]]).default(GLOBAL_DEFAULTS.sort.key)
        .describe("the column sorted on, blanks last either way; reported sorts by the print's day"),
      dir: z.enum(["asc", "desc"]).optional().describe(`left out, ${GLOBAL_DEFAULTS.sort.dir} for the page's own sort (${GLOBAL_DEFAULTS.sort.key}), else asc as a header's first click`),
      group_by: z.enum(["none", ...ALL_CLASS_KEYS] as [string, ...string[]]).default("none").describe("Group by: the group headers at this level, in the table's sort"),
      nested: z.boolean().default(true).describe("Nested: every level from the top down to group_by's; false, that level only"),
      limit: z.number().int().min(0).max(5000).default(50).describe("the first this many rows in the table's order"),
    },
    async go(a, { tryRun, ctx, fresh }) {
      const { reported_within_days, group_by, ...rest } = a as Row;
      const spec = { ...rest, reportedWithinDays: reported_within_days, groupBy: group_by };
      const t = await tryRun("research-global-universe", Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined)), fresh, ctx);
      if (t.status === "running") return running(t);
      return t.data as Row;
    },
  }),
];

/** run_page's list of runs: each page as the site's menu names it (its tab left off), with its runs. */
export function runsByPage(): string {
  const by = new Map<string, string[]>();
  for (const t of PAGE_TOOLS) { const pg = t.page.split(/ › | \(/)[0]; by.set(pg, [...(by.get(pg) ?? []), t.run]); }
  return [...by].map(([pg, runs]) => `${pg} (${runs.join(", ")})`).join("; ");
}

/** A setting as page_runs shows it, read off its schema (never a second copy of a default or a choice). */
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

/** A zod refusal of a run's settings, in the words research_optimize uses. */
function settingsRefusal(run: string, t: PageTool, e: z.ZodError): Error {
  const why = e.issues.map((i) => {
    const at = i.path.join(".");
    return i.code === "unrecognized_keys" ? `${at ? `${at}: ` : ""}no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${at || "settings"}: ${i.message}`;
  }).join("; ");
  return new Error(`${run}'s settings: ${why}. Its settings are ${Object.keys(t.settings.shape).join(", ")} (page_runs run: "${run}")`);
}

export function pageTools(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byRun = new Map(PAGE_TOOLS.map((t) => [t.run, t]));
  const RUNS = PAGE_TOOLS.map((t) => t.run) as [string, ...string[]];

  tool("page_runs", {
    title: "Page runs",
    description: [
      "The pages outside Research whose computation runs on demand through run_page (Pair Rank and its validation, Correlation's tabs, Analogs), each by the page's own code.",
      "Without `run`: every run with its page, its address and what it answers. With `run`: how to read it, and its settings, each with its type, its choices or limits and the page's default.",
      "Read a run here before giving it settings.",
    ].join(" "),
    inputSchema: { run: z.string().max(40).optional() },
    annotations: { ...READ_ONLY, title: "Page runs" },
  }, (async (a: { run?: string }) => {
    const want = a.run?.trim().toLowerCase();
    if (!want) return { runs: PAGE_TOOLS.map((t) => ({ run: t.run, page: t.page, at: t.at, does: t.does })), note: "page_runs with `run` lists its settings; run_page runs it" };
    const t = byRun.get(want);
    if (!t) throw new Error(`no run "${a.run}": one of ${RUNS.join(", ")}`);
    return {
      run: t.run, page: t.page, at: t.at, does: t.does, about: t.about, run_with: "run_page",
      settings: Object.fromEntries(Object.entries(t.settings.shape).map(([n, s]) => [n, settingOf(s as z.ZodTypeAny)])),
      every_run: { fresh: "true runs it again; otherwise the same run finished in the last 15 minutes on the same data day is answered" },
    };
  }));

  tool("run_page", {
    title: "Run a page",
    description: [
      "Runs a page outside Research on its own code with its own `settings`; page_runs says what each run answers and lists its settings.",
      `Nothing is saved. The runs, by page: ${runsByPage()}.`,
      "An unknown setting is refused. `running`: call again with the same arguments (or start_job).",
    ].join(" "),
    inputSchema: {
      run: z.enum(RUNS), settings: z.record(z.string(), z.unknown()).optional(), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Run a page" },
  }, (async (a: { run: string; settings?: Record<string, unknown>; fresh: boolean }, ctx: Ctx) => {
    const t = byRun.get(a.run);
    if (!t) throw new Error(`no run "${a.run}": one of ${RUNS.join(", ")}`);
    const parsed = t.settings.safeParse(a.settings ?? {});
    if (!parsed.success) throw settingsRefusal(a.run, t, parsed.error);
    return t.go(parsed.data as Row, { k, tryRun, ctx, fresh: a.fresh });
  }));
}
