// The Research pages through the connector (docs/mcp-full-app-plan.md, step B2): one set of tools for every page
// of the Research hub, not a tool a page.
//
//   research_pages     the hub's pages, the verbs each has, which of them a tool runs, and a page's settings
//   research_optimize  a page's Optimize run on names given, by the page's own code
//
// A page joins by one entry in OPTIMIZE below: the kind of its run in the screens' worker
// (server/alerts/research.ts), its settings (a strict object whose defaults are the page's own defaults module, the
// one the page's state reads), how they become the page's run settings, and how a row is answered. The run itself
// is never written here: it is the page's code, run in the worker through a try.
import { z } from "zod";
import coverage from "@shared/mcpCoverage.json";
import { PD_LEVELS } from "@/lib/pdDefaults";
import { MA_FREQUENCIES, MA_SUBJECTS, maModeOf, MA_SHARED_DOC, MA_SHARED_READ_BY, MA_SHARED_SHAPE, maLegOf, maMetricOf, maLegText, maLegsRefuse, maParamsAsked, maSharedAsked, maSharedState, maStray } from "./maCrossSettings";
import { MA_CROSS_DEFAULTS, MA_CROSS_PRESETS, MA_SIGNAL_TYPES, MA_TRIPLE_PERIODS, MA_TYPES, maCrossTimeframe } from "@/lib/maCrossDefaults";
import { RSI_REGIME_DEFAULTS, RSI_SIGNAL_MODES, rsiRegimeResample } from "@/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS, OSC_FAMILIES, STOCH_SIGNAL_MODES } from "@/lib/oscillatorsDefaults";
import { ROC_DEFAULTS, ROC_GRID_SIZES, ROC_SIGNAL_TYPES, rocTimeframe } from "@/lib/rocDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_GRID_SIZES, SLOW_STOCH_SIGNAL_KINDS, slowStochFreqKey } from "@/lib/slowStochDefaults";
import { TVA_DEFAULTS, tvaEnabledSignalTypes, tvaResample } from "@/lib/tvaDefaults";
import { DUAL_MA_DEFAULT_CFG, DUAL_MA_FREQUENCY, DUAL_MA_GRID_SIZES } from "@/lib/dualMaDefaults";
import { GRID_SIZES as HARSI_GRID_SIZES, HARSI_DEFAULTS, SIGNAL_KINDS as HARSI_SIGNAL_KINDS, harsiResample } from "@/lib/harsiDefaults";
import { ZSCORE_DEFAULTS, Z_SIGNAL_TYPES, Z_TRANSFORMS, zFreqKey } from "@/lib/zscoreDefaults";
import { MOMENTUM_DEFAULTS, momFreqKey } from "@/lib/momentumDefaults";
import { COMBO_DEFAULTS, COMBO_DIRECTIONS, COMBO_HORIZONS, COMBO_RANK_BY, comboResample } from "@/lib/comboDefaults";
import { RANGE_BINS, RANGE_COMBO_SIZES, RANGE_DEFAULTS, RANGE_HORIZONS, rangeFreqMode } from "@/lib/rangeDefaults";
import { GROUP_BY_OPTIONS, PAIR_OPT_DEFAULTS, PAIR_SIGNALS, PAIR_SPREADS } from "@/lib/pairOptDefaults";
import { ATL_CROSS_KINDS, ATL_DEFAULTS, ATL_HORIZONS, ATL_N_MAX, ATL_N_MIN, parseNList } from "@/lib/autoTrendlineDefaults";
import { PCA_CLUSTERS, PCA_COMPONENTS, PCA_DEFAULTS, PCA_GROUP_RUN_NAMES, PCA_MIN_OBS_FLOOR, PCA_MODE_VALUES, PCA_RET_FREQS, PCA_STANDARDIZE, pcaMinObsEff } from "@/lib/pcaDefaults";
import { MA_SLOPE_DEFAULTS, MA_SLOPE_DET_DEFAULTS, MA_SLOPE_HOLDOUT_PCTS, MA_SLOPE_MEASURES, MA_SLOPE_NORMALIZATIONS, MA_SLOPE_THRESHOLD_MODES, MA_SLOPE_TREND_FILTERS, SLOPE_HORIZONS } from "@/lib/maSlopeDefaults";
import { FORWARD_HORIZONS } from "@/lib/forwardReturns";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";
import { DAILY_ON_HOURLY, HOURLY, HOURLY_NOTE, HOURLY_SKIPPED, HOURLY_SKIPPED_ALL, MA_SLOPE_HOURLY_NOTE, MA_SLOPE_HOURLY_SKIPPED, METRIC_DOC, METRIC_SHAPE, PRICE_SERIES_DOC, PRICE_SERIES_SHAPE, RANGE_INDICATORS_DOC, RANGE_INDICATORS_SHAPE, WITH_PROJECTED, hourlyCapRefusal, hourlyRefusal, inputOf, isHourlyAsk, metricAsked, metricOf, priceSeriesAsked, priceSeriesNote, priceSeriesOf, priceSeriesRefusal, priceSeriesSpec, modeOf, optimizerSubjects, rangeIndicatorsAsked, rangeIndicatorsAskedOut, rangeIndicatorsRefusal } from "./researchInput";
import { SUBJECT_IN, readSubject, subjectAsked, subjectMetas, subjectNote, subjectPeriod, subjectPeriodRefusal, subjectRefusal, subjectSettled, subjectTakers, subjectsOffered, type Subject, type SubjectArgs, type SubjectsTaken } from "./researchSubject";
import { ATL_KIND_SETTING, SCREENS, researchScreenTool, screenEveryRun } from "./researchScreen";
import { EVALUATE, evaluateEveryRun, evaluateSettings, researchEvaluateTool, slopeConfigRow } from "./researchEvaluate";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;
/** What an Optimize run is asked beside the page's own settings: its defaults are the page's own. A page with no
 *  date range (it reads every bar) has no period, and one that isn't read against a target has no target. */
interface Common { frequency: string; period?: string; target_return_pct?: number }

/** The date ranges a run can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
export const RESEARCH_PERIODS = MA_CROSS_PRESETS;
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
/** The bars a call can ask for: the three every page reads, and the two projected ones and hourly bars, which a page
 *  lists when its run takes them. */
const PROJECTED = ["weekly_on_daily", "monthly_on_daily"] as const;
/** RSI Regime's hourly bars (lib/hourlyRsiData): labelled by their session day, not their hour. */
const RSI_HOURLY_BARS = "60-minute bars from the price store, adjusted by each session's dividend factor and labelled by their session day (a day's 7 bars share it); a horizon counts 7 bars a session (1W is 35 bars), and a name with under 700 bars is skipped";
const ASK_FREQUENCIES = [...FREQUENCIES, ...PROJECTED, HOURLY, DAILY_ON_HOURLY] as const;

const RESEARCH_CAUTION = "the best of many configurations on one name's own past: a score on few signals is an anecdote";

/** One Research page's Optimize run. */
interface OptimizePage {
  /** The page's key in the Research hub (lib/researchRegistry.ts), which shared/mcpCoverage.json lists it under. */
  key: string;
  /** The run in the screens' worker (server/alerts/research.ts RESEARCH). */
  kind: string;
  /** Another of the page's runs, where the settings ask for it (ROC's Grid Search): its worker kind. */
  kindOf?(s: Row): string | undefined;
  /** What Optimize sweeps and what its signals are, in a sentence or two. */
  sweeps: string;
  /** The page's own defaults for what every run is asked. No `datePreset`: the page has no date range, and `noPeriod`
   *  says what it reads. No `targetReturn`: its signals aren't read against a target, and `noTarget` says what is. */
  defaults: { frequency: string; datePreset?: string; targetReturn?: number };
  noPeriod?: string;
  noTarget?: string;
  /** The frequencies the page offers, where it isn't all three. */
  frequencies?: readonly string[];
  /** What to keep in mind reading the answer, where it isn't the usual. */
  caution?: string;
  /** The page's own settings: a strict object, each default the page's. */
  settings: z.ZodObject<z.ZodRawShape>;
  /** A line a setting, for research_pages. */
  doc: Record<string, string>;
  /** Whether the run reads a name's classification (the relative basis reads its peers). */
  classified: boolean;
  /** Pairs, or the names as one basket, where the page's run takes them (./researchSubject): each with what it
   *  doesn't go with. */
  subjects?: SubjectsTaken<Common>;
  /** The try's spec without its names: the page's run settings, from its defaults with what was asked. */
  spec(c: Common, s: Row, subject?: Subject): Row;
  /** What was asked of the page's own settings, as the answer repeats it. */
  asked(s: Row): Row;
  /** One name's row. */
  row(r: Row, side: (x: Row) => Row, o: { horizons: boolean }): Row;
  /** The settings that have to make sense together, beyond each one's own choices: a reason, or nothing. */
  /** A reason not to run: of the settings, and (called again with them) of the names asked for. */
  refuse?(s: Row, names?: string[]): string | undefined;
  /** What to say when the page skipped every name asked for, where the likely reason is a setting. */
  allSkipped?(s: Row): string | undefined;
  /** A setting the page offers on hourly bars but doesn't read there: a reason, or nothing. */
  refuseHourly?(s: Row): string | undefined;
  /** What hourly bars are on this page, by frequency, where it isn't HOURLY_NOTE. */
  hourlyNote?: Partial<Record<string, string>>;
  /** The page's hourly run applies no date range: why. A period is refused there, and the answer says none. */
  hourlyNoPeriod?: string;
  /** What to say when every name was skipped on hourly bars, where it isn't HOURLY_SKIPPED. */
  hourlySkipped?: string;
  /** The page's hourly run takes any number of names (else HOURLY_MAX_NAMES, the optimizer pages' cap). */
  hourlyAnyNames?: true;
  /** What the page does that a run here doesn't, where it isn't the usual list. */
  notOffered?: string;
  /** What a run says of itself as a whole (a scan's pairs), added beside the rows. */
  summary?(sum: Row, s: Row): Row;
}

/** A setting that is a word for "the page's own" or a comma-separated list: the list, or none for the word. */
const listOf = (v: unknown, own: string): string[] => (String(v).trim().toLowerCase() === own ? [] : String(v).split(",").map((x) => x.trim()).filter(Boolean));

const MIN_HOLD = (dflt: number) => z.number().int().min(0).max(250).default(dflt);

/** The Fractal Trendline backtest's cross kinds by the page's own word for each (lib/crossKindLabels). */

/** A name's first components, by their names: { PC1: …, PC2: … }. */
const byPc = (v: unknown) => Object.fromEntries(((v as unknown[]) ?? []).map((x, i) => [`PC${i + 1}`, four(x)]));

/** MA Cross's settings as they stand when nothing is asked. */
const maCrossAskDefaults = (): Row => OPTIMIZE[0].settings.parse({}) as Row;
export { maLegOf, maLegText };

/** The pages a tool runs Optimize on. Exported for the tests, which hold it to the coverage list. */
export const OPTIMIZE: OptimizePage[] = [
  {
    key: "macross", kind: "research-ma-cross",
    sweeps: [
      "`signal` is one of the page's seven. crossover: a fast average (10, 20, 50) crossing a slow one (50, 100, 200). price_cross: the price crossing one average (2 to 200 bars).",
      `triple_price: the price moving above or below three averages at once (${MA_TRIPLE_PERIODS.length} sets of lengths, 5/20/50 to 50/100/200). ma_stack: the three lining up fast over mid over slow or the reverse, with and without the price beyond them.`,
      "slope_curvature: one average (2 to 200 bars) and what `family` reads of it: the price crossing it, its slope turning (over `slope_lookback` bars), its curvature turning, or all three. indicator_cross: the same, on an indicator (`indicator`: ROC, RSI or momentum of `indicator_period` bars, or the price) against its own average.",
      "combo: no sweep, one configuration of two conditions (`leg_a` and `leg_b`), on when both hold: its bull side is the bar both turn true, its bear side the bar one drops.",
      "`ma_types` is the page's `all` (every type: about a thousand configurations a name on a crossover) or one type, e.g. EMA. A side that `reads: sell` has a fall as its target. `now` is each configuration's signal today.",
    ].join(" "),
    defaults: MA_CROSS_DEFAULTS,
    settings: z.object({
      signal: z.enum(MA_SIGNAL_TYPES).default(MA_CROSS_DEFAULTS.signalType as "crossover"),
      ma_types: z.enum(["all", ...MA_TYPES]).default(MA_CROSS_DEFAULTS.maScope as "all"),
      min_hold_bars: MIN_HOLD(MA_CROSS_DEFAULTS.minHold),
      basis: z.enum(["absolute", "relative"]).default(MA_CROSS_DEFAULTS.returnBasis),
      peers_by: z.enum(PD_LEVELS).default(MA_CROSS_DEFAULTS.peerLevel as "subsector"),
      ...MA_SHARED_SHAPE,
    }).strict(),
    doc: {
      signal: "crossover (a fast average crossing a slow one), price_cross (the price crossing one average), triple_price (the price against three averages), ma_stack (three averages lined up), combo (two conditions together), slope_curvature (one average's own turns) or indicator_cross (an indicator against its average)",
      ma_types: `all, or one of ${MA_TYPES.join(", ")}; not read by combo, whose legs name their own`,
      min_hold_bars: "bars a signal must stand before the opposite one counts",
      basis: "absolute, or relative: the median of the name's workbook peers (`peers_by`) taken off each return to a horizon's end; the target and the path stay the name's own",
      peers_by: "the classification level that makes a name's peers on the relative basis",
      ...MA_SHARED_DOC,
    },
    classified: true,
    // What a signal doesn't read isn't taken and quietly dropped: a setting moved off the page's default has to be one the signal reads.
    refuse: (s) => {
      const D = maCrossAskDefaults();
      const stray = maStray(s, D, MA_SHARED_READ_BY);
      if (stray) return stray;
      if (s.peers_by !== D.peers_by && s.basis !== "relative") return "peers_by is read on the relative basis: give basis relative with it";
      if (s.signal === "combo" && s.ma_types !== D.ma_types) return "ma_types isn't read by combo: each leg names its own average";
      return maLegsRefuse(s);
    },
    frequencies: MA_FREQUENCIES,
    allSkipped: (s) => (maMetricOf(s) ? `no name asked for could be read on "${maMetricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/MACrossoverOptimizer.tsx runOptimizer: the page's state, here its defaults (lib/maCrossDefaults) with what was asked.
    subjects: MA_SUBJECTS,
    spec: (c, s, subject = { kind: "names" }) => {
      const D = MA_CROSS_DEFAULTS;
      return { settings: {
        mode: maModeOf(subject.kind), pairTickerA: "", pairTickerB: "", timeframeMode: maCrossTimeframe(c.frequency), frequency: c.frequency,
        returnBasis: s.basis, peerLevel: s.peers_by, scopeTypes: s.ma_types === "all" ? [...MA_TYPES] : [s.ma_types],
        signalType: s.signal, ...maSharedState(s), maType: D.maType,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct! / 100, minHold: s.min_hold_bars,
      }, ...(maMetricOf(s) ? { metric: maMetricOf(s) } : {}), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) };
    },
    // What the signal asked for reads, and an average's own parameter only where it was moved.
    asked: (s) => {
      const D = maCrossAskDefaults();
      return {
        signal: s.signal, ...(s.signal === "combo" ? {} : { ma_types: s.ma_types }), ...maSharedAsked(s, D),
        min_hold_bars: s.min_hold_bars, basis: s.basis, ...(s.basis === "relative" ? { peers_by: s.peers_by } : {}), ...maParamsAsked(s, D),
      };
    },
    row: (r, side) => ({
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), now: c.now ?? null, sides: (c.sides as Row[]).map(side) })),
    }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input, a return band in place of a target, a custom date range, the Hit Conditions and the ranking across names: the page itself has those",
  },
  {
    key: "rsi", kind: "research-rsi-regime",
    sweeps: "RSI periods 7, 14 and 21 against oversold levels 20 to 35 and overbought levels 65 to 80, 48 configurations. `signals: zone` reads the RSI entering each of five zones (oversold, neutral low, neutral, neutral high, overbought); `transition` reads it crossing the oversold or overbought level, into it and out of it. `now` is the RSI and where it stands today, on the name's best configuration. Returns are the price's own.",
    defaults: RSI_REGIME_DEFAULTS,
    settings: z.object({ signals: z.enum(RSI_SIGNAL_MODES).default(RSI_REGIME_DEFAULTS.signalMode as "zone"), ...METRIC_SHAPE }).strict(),
    doc: { signals: "zone (the RSI entering each of five zones) or transition (crossing the oversold or overbought level, in and out)", ...METRIC_DOC },
    classified: true,
    // The page's Frequency buttons for a list of names: its three, the RSI on weeks or months carried onto the days,
    // and its hourly pilot: H (the RSI on hourly bars) and D/H (the daily RSI carried onto them).
    frequencies: [...WITH_PROJECTED, HOURLY, DAILY_ON_HOURLY],
    // lib/rsiRegimeEngine runRsiRegimeItem: its hourly run loads lib/hourlyRsiData loadHourlyAdjusted, which labels a
    // bar by its session day and takes no date range.
    hourlyNote: {
      [HOURLY]: RSI_HOURLY_BARS,
      [DAILY_ON_HOURLY]: `the daily RSI, on the name's whole daily history, read on each hourly bar from the session's last bar on (a day's earlier bars carry the day before's); ${RSI_HOURLY_BARS}`,
    },
    hourlyNoPeriod: "the page's hourly run reads every hourly bar the store holds (up to five years), whatever its date range says",
    subjects: optimizerSubjects(),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/RSIRegimeOptimizer.tsx handleRunOptimizer: the page's state, here its defaults (lib/rsiRegimeDefaults) with what was asked.
    spec: (c, s, subject = { kind: "names" }) => {
      const D = RSI_REGIME_DEFAULTS;
      return { settings: {
        runMode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", frequency: c.frequency, resampleMode: rsiRegimeResample(c.frequency),
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct! / 100, runSignalMode: s.signals,
      }, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) };
    },
    asked: (s) => ({ signals: s.signals, ...metricAsked(s) }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => ({
      now: { configuration: r.now?.config ?? null, rsi: four(r.now?.rsi), reading: r.now?.signal ?? null },
      // A side with no signal in the window says nothing: left out, the rest in the page's order.
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
  {
    key: "oscillators", kind: "research-oscillators",
    sweeps: "`family: stoch` is the slow Stochastic: periods 5, 14, 21, %K smoothing 1, 3, 5, %D smoothing 3, 5, oversold 15 to 25, overbought 75 to 85, 162 configurations. `family: ewo` is the Elliott Wave Oscillator: fast 2 to 100 against slow 4 to 200 with six thresholds, about 22,000 a name (four seconds each). `now` is the oscillator today on the name's best configuration.",
    defaults: OSCILLATORS_DEFAULTS,
    settings: z.object({
      family: z.enum(OSC_FAMILIES).default(OSCILLATORS_DEFAULTS.subMode as "stoch"),
      stoch_signals: z.enum(STOCH_SIGNAL_MODES).default(OSCILLATORS_DEFAULTS.stochSignalMode as "cross_out_of_band"),
      close_only: z.boolean().default(false),
      min_hold_bars: MIN_HOLD(OSCILLATORS_DEFAULTS.minHold),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
      family: "stoch (the slow Stochastic) or ewo (the Elliott Wave Oscillator)",
      stoch_signals: "cross_out_of_band (%K crossing up through oversold is a buy, down through overbought a sell) or k_crosses_d_in_zone (%K crossing %D while both sit in the zone); the Stochastic only",
      close_only: "read the Stochastic on closes alone",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, the oscillator on weeks or months carried onto the
    // days, and hourly bars.
    frequencies: [...WITH_PROJECTED, HOURLY],
    // Its Pair Combo rows and its Basket on "combined".
    subjects: optimizerSubjects(),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/Oscillators.tsx runOptimizer's `runSettings` (lib/oscillatorsRun OscRunSettings): the page's state, here
    // its defaults (lib/oscillatorsDefaults) with what was asked; `hourly` is the page's `hourlyRun`. On a metric the
    // Stochastic is read on closes alone, as the page reads it (`closeOnlyRun`: the metric is its own high and low).
    spec: (c, s, subject = { kind: "names" }) => {
      const D = OSCILLATORS_DEFAULTS;
      return { family: s.family, settings: {
        frequency: c.frequency, stochSignalMode: s.stoch_signals, closeOnly: s.close_only || !!metricOf(s),
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct! / 100, minHold: s.min_hold_bars, hourly: c.frequency === HOURLY,
      }, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) };
    },
    asked: (s) => ({ family: s.family, ...(s.family === "stoch" ? { stoch_signals: s.stoch_signals, close_only: s.close_only } : {}), min_hold_bars: s.min_hold_bars, ...metricAsked(s) }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => ({
      // The Stochastic's %K (0 to 100), or the EWO with its size against the name's average price.
      now: { configuration: r.now?.config ?? null, value: four(r.now?.value), ...(r.now?.valuePct != null ? { value_pct_of_price: three(r.now.valuePct) } : {}), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "roc", kind: "research-roc",
    sweeps: "The rate of change over 5 to 200 bars, one signal type a run: `zero_cross` (the ROC crossing 0, 8 configurations), `threshold_cross` (crossing a level of ±2%, ±5% or ±10%: a breakout) and `threshold_reversion` (coming back inside it: a fade), 24 each, `fast_slow_cross` (a fast ROC crossing a slow one) and `slope_curvature` (the ROC's slope and curvature turning, over 3, 5 or 10 bars). A configuration with under three signals in the window is left out. `now` is the rate of change today over the best configuration's period, and its reading. `signal: grid` is the page's Grid Search: every signal type at once over `grid_size`'s configurations, the 50 best with a signal kept, each with the Long and Short side its grid table shows (signals, score, reached the target at 1M, 3M and 6M, the 3M average return and profit factor) and the date of each side's last signal; no `now`.",
    defaults: ROC_DEFAULTS,
    settings: z.object({
      signal: z.enum([...ROC_SIGNAL_TYPES, "grid"]).default(ROC_DEFAULTS.signalType as "zero_cross"),
      grid_size: z.enum(ROC_GRID_SIZES).default(ROC_DEFAULTS.gridSize),
      min_hold_bars: MIN_HOLD(ROC_DEFAULTS.minHold),
      basis: z.enum(["absolute", "relative"]).default(ROC_DEFAULTS.returnBasis),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
      signal: `one of ${ROC_SIGNAL_TYPES.join(", ")}, or grid: the page's Grid Search, every signal type at once`,
      grid_size: "the Grid Search's size, the page's Grid size menu: quick (16 configurations), standard (150), deep (374) or exhaustive (2,881); read by signal: grid alone",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
      basis: "absolute, or relative: the median of the name's workbook peers (its sub-sector) taken off each return to a horizon's end; the target and the path stay the name's own",
    },
    classified: true,
    // The page's Frequency buttons for a list of names: its three, the ROC on weeks or months carried onto the days,
    // and hourly bars.
    frequencies: [...WITH_PROJECTED, HOURLY],
    // The page offers the relative basis on hourly bars but runs them absolute (lib/rocEngine runRocItem: the peers'
    // median is daily), so it isn't taken.
    refuseHourly: (s) => (s.basis === "relative" ? "hourly runs read each name's own returns: the peers' median is daily, and the page runs hourly bars absolute whatever its basis says" : undefined),
    // Its Pair Combo rows and its Basket on "combined": neither has a peer group, so neither takes the relative basis.
    subjects: optimizerSubjects({ relative: (s) => s.basis === "relative" }),
    // The Grid Search button: its own run (lib/rocEngine runRocGridItem), on the same names, pairs, basket and bars.
    kindOf: (s) => (s.signal === "grid" ? "research-roc-grid" : undefined),
    // What only the Grid Search reads isn't taken and quietly dropped on one signal type.
    refuse: (s) => (s.signal !== "grid" && s.grid_size !== ROC_DEFAULTS.gridSize ? "grid_size is read by the Grid Search alone (signal: grid)" : undefined),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/ROCOptimizer.tsx runOptimize's `runSettings` (lib/rocEngine RocOptimizeSettings): the page's state, here
    // its defaults (lib/rocDefaults) with what was asked; `hourlyRun` is the page's.
    spec: (c, s, subject = { kind: "names" }) => {
      const D = ROC_DEFAULTS;
      return { settings: {
        mode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", hourlyRun: c.frequency === HOURLY, timeframeMode: rocTimeframe(c.frequency), frequency: c.frequency,
        returnBasis: s.basis, peerLevel: D.peerLevel, signalType: s.signal,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct! / 100, minHold: s.min_hold_bars,
      }, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}), ...(s.signal === "grid" ? { gridSize: s.grid_size } : {}) };
    },
    asked: (s) => ({ signal: s.signal, ...(s.signal === "grid" ? { grid_size: s.grid_size } : {}), min_hold_bars: s.min_hold_bars, basis: s.basis, ...metricAsked(s) }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => r.grid ? {
      // The Grid Search: the configurations the page keeps (the 50 best with a signal), each with its grid table's
      // Long and Short sides.
      configurations_kept: r.kept,
      best: (r.combos as Row[]).map((c) => ({
        configuration: c.label, best_side: c.best, score: three(c.score),
        sides: (c.sides as Row[]).filter((x) => x.signals > 0).map((x) => ({
          side: x.side, signals: x.signals, score: three(x.score),
          reached_target_pct: Object.fromEntries(Object.entries(x.hit as Row).map(([h, v]) => [h, pct(v, 3)])),
          // lib/forwardReturns writes 99 where no signal lost.
          average_return_3m_pct: pct(x.avg3M), profit_factor_3m: typeof x.pf3M === "number" && x.pf3M >= 99 ? "no losing signal" : three(x.pf3M), last_signal: x.last,
        })),
      })),
    } : ({
      // The best configuration's reading, and the rate of change over its period (and its slow period), in percent.
      now: { configuration: r.now?.config ?? null, roc_pct: pct(r.now?.roc), ...(r.now?.slowRoc != null ? { slow_roc_pct: pct(r.now.slowRoc) } : {}), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
  {
    key: "slowstoch", kind: "research-slow-stoch",
    sweeps: "The slow Stochastic, one signal a run: `kd_cross` (%K crossing %D), `k_threshold` (%K coming up out of oversold is a buy, down out of overbought a sell) or `kd_cross_in_zone` (%K crossing %D while both sit in the zone). `grid`: quick is one configuration (14, 3, 3, 80/20); standard is %K lengths 9 to 21 with levels 75 to 85 and 15 to 25; deep is %K lengths 5 to 28, three smoothings each of %K and %D, levels 70 to 85 and 15 to 30 (720 configurations in the zone, about a second a name). `now` is %K, %D and the reading today on the name's best configuration.",
    defaults: SLOW_STOCH_DEFAULTS,
    settings: z.object({
      signal: z.enum(SLOW_STOCH_SIGNAL_KINDS).default(SLOW_STOCH_DEFAULTS.signalKind),
      grid: z.enum(SLOW_STOCH_GRID_SIZES).default(SLOW_STOCH_DEFAULTS.gridSize),
      close_only: z.boolean().default(SLOW_STOCH_DEFAULTS.closeOnly),
      min_hold_bars: MIN_HOLD(SLOW_STOCH_DEFAULTS.minHold),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      signal: "kd_cross (%K crossing %D), k_threshold (%K leaving the oversold or overbought zone) or kd_cross_in_zone (%K crossing %D inside the zone)",
      grid: "quick (one configuration), standard or deep: how many %K lengths, smoothings and levels are swept",
      close_only: "read the Stochastic on closes alone (highs and lows replaced by the close); a metric is read that way whatever this says",
      min_hold_bars: "bars after a signal in which the next one isn't counted",
      ...METRIC_DOC,
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, and hourly bars.
    frequencies: ["daily", "weekly", "monthly", HOURLY],
    // The page offers pairs and its combined basket daily bars alone.
    subjects: optimizerSubjects({ basketDaily: true }),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/SlowStochOptimizer.tsx handleRun: the series settings (lib/slowStochEngine SlowStochRunSettings) and the
    // sweep's options (lib/slowStochSweep OptimizerOptions), here the page's defaults (lib/slowStochDefaults) with
    // what was asked. The page sends `closeOnly` only when it is on. Pairs are its Pair Combo rows, a basket its
    // Basket on "combined", a metric its Input Series.
    spec: (c, s, subject = { kind: "names" }) => {
      const D = SLOW_STOCH_DEFAULTS;
      return {
        settings: { mode: modeOf(subject.kind), frequency: c.frequency, freqKey: slowStochFreqKey(c.frequency), pairTickerA: "", pairTickerB: "", ...(s.close_only ? { closeOnly: true } : {}) },
        opts: { kind: s.signal, targetReturn: c.target_return_pct! / 100, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: s.min_hold_bars },
        gridSize: s.grid, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}),
      };
    },
    asked: (s) => ({ signal: s.signal, grid: s.grid, close_only: s.close_only, min_hold_bars: s.min_hold_bars, ...metricAsked(s) }),
    notOffered: "a weighted or rebalanced basket, another price series (the open, a high) as the input, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => ({
      now: { configuration: r.now?.config ?? null, k: four(r.now?.k), d: four(r.now?.d), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), signals: c.signals, sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "tva", kind: "research-tva",
    sweeps: "The Trend / Volume / Amplitude oscillator, over lengths 10 to 50, smoothings 3 to 10 and multipliers 3 to 10, for each signal type switched on: `regime` (the oscillator crossing 0) and `threshold_cross` (bull or bear pressure crossing a share of the envelope, 0.3 to 0.9). It reads volume, so a name without daily volume is skipped, and a side needs five signals. The sweep keeps a name's six best configurations: `top` is at most six. `now` is the oscillator and its bull and bear pressure today on the best configuration.",
    defaults: TVA_DEFAULTS,
    settings: z.object({
      regime: z.boolean().default(TVA_DEFAULTS.includeRegime),
      threshold_cross: z.boolean().default(TVA_DEFAULTS.includeThreshold),
      ...PRICE_SERIES_SHAPE,
    }).strict(),
    doc: {
      regime: "sweep the regime flips (the oscillator crossing 0)",
      threshold_cross: "sweep the threshold crosses (bull or bear pressure crossing a share of the envelope)",
      ...PRICE_SERIES_DOC,
    },
    classified: false,
    refuse: (s) => (s.regime || s.threshold_cross ? undefined : "no signal type is switched on: one of regime, threshold_cross has to be true"),
    // Pairs on daily bars (the page's load reads them so), the combined basket on any of the page's three.
    subjects: optimizerSubjects(),
    notOffered: "a custom date range: the page itself has that",
    // pages/TVAOptimizer.tsx handleRun: the load's settings (lib/tvaEngine TvaRunSettings) and the sweep's payload,
    // here the page's defaults (lib/tvaDefaults) with what was asked. Pairs are its Pair Combo rows (the ratio,
    // with the first leg's volume), a basket its Basket on "combined".
    spec: (c, s, subject = { kind: "names" }) => ({
      settings: { runMode: modeOf(subject.kind), resampleMode: tvaResample(c.frequency), frequency: c.frequency, pairTickerA: "", pairTickerB: "" },
      enabledSignalTypes: tvaEnabledSignalTypes({ includeRegime: s.regime, includeThreshold: s.threshold_cross }),
      targetReturn: c.target_return_pct! / 100, ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}), ...priceSeriesSpec(s),
    }),
    asked: (s) => ({ regime: s.regime, threshold_cross: s.threshold_cross, ...priceSeriesAsked(s) }),
    row: (r, side) => ({
      now: { configuration: r.now?.config ?? null, oscillator: four(r.now?.os), bull_pressure: four(r.now?.bull), bear_pressure: four(r.now?.bear), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "dualma", kind: "research-dual-ma",
    sweeps: "A trade-level backtest, not signals against a target. The bias is up when the price is above the bias average and that average slopes up, down the other way. A long is entered when the bias is up and the price crosses above the trigger average, and closed when it crosses back below or the bias is no longer up; shorts mirror it. Each configuration (bias and trigger average types and lengths, how the slope is read and over how many bars) is traded over the name's whole history and the best are kept by Sharpe, up to ten. Its volatility is the spread of trade returns scaled to a year. `grid`: quick is EMA bias 20 to 200 with WMA trigger 10 to 50; standard adds SMA and HMA and more lengths (about a second a name); deep searches some 66,000 (about half a minute a name). `now` is the best configuration's open position and last entry.",
    defaults: { frequency: DUAL_MA_FREQUENCY },
    noPeriod: "the page has no date range: it reads every bar since 2000",
    noTarget: "it is a trade backtest: nothing is read against a target return",
    caution: "the best of a grid on one name's own past, picked after the fact: its Sharpe is the search's best, not what to expect, and it counts no costs",
    settings: z.object({ grid: z.enum(DUAL_MA_GRID_SIZES).default(DUAL_MA_DEFAULT_CFG.gridSize as "quick"), ...METRIC_SHAPE, ...PRICE_SERIES_SHAPE }).strict(),
    doc: { grid: "quick, standard or deep: how many average types, lengths and slope readings are searched", ...METRIC_DOC, ...PRICE_SERIES_DOC },
    refuse: (s) => priceSeriesRefusal(s),
    notOffered: "nothing of the page's run: its table, its CSV and its charts are the page's",
    classified: false,
    // Pairs on daily bars (the page offers them no other), the combined basket on any of the page's three.
    subjects: optimizerSubjects(),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and fifty bars of it (list_metrics has the names)` : "no name asked for has fifty bars of prices, or none of its configurations traded"),
    // pages/DualMAOptimizer.tsx handleRun's `runSettings` (lib/dualMaEngine DualMaOptimizeSettings), here the page's
    // defaults (lib/dualMaDefaults) with what was asked. Pairs are its Pair Combo rows, a basket its Basket on
    // "combined", a metric its Input Series (the averages on the metric, the trades on the price).
    spec: (c, s, subject = { kind: "names" }) => ({
      settings: { mode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", frequency: c.frequency, topK: DUAL_MA_DEFAULT_CFG.topK }, gridSize: s.grid,
      ...metricAsked(s), ...priceSeriesSpec(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}),
    }),
    asked: (s) => ({ grid: s.grid, ...metricAsked(s), ...priceSeriesAsked(s) }),
    row: (r) => ({
      // The page's own count of its grid; a configuration whose trigger isn't shorter than its bias isn't traded.
      grid_size: r.grid,
      now: r.now ? { configuration: r.now.config, position: r.now.position ?? "flat", last_entry: r.now.lastEntry ? { side: r.now.lastEntry.side, date: r.now.lastEntry.date, bars_ago: r.now.lastEntry.barsAgo } : null } : null,
      best: (r.configs as Row[]).map((c) => {
        const t = c.stats as Row;
        return {
          configuration: c.label, sharpe: three(t.sharpe), trades: t.nTrades, win_rate_pct: pct(t.hitRate, 3), average_trade_pct: pct(t.meanRet), median_trade_pct: pct(t.medianRet),
          average_win_pct: pct(t.winRet), average_loss_pct: pct(t.lossRet), ...(t.profitFactor === "inf" ? { profit_factor: null, no_losing_trade: true } : { profit_factor: three(t.profitFactor) }),
          total_return_pct: pct(t.totalReturn), annual_return_pct: pct(t.annualReturn), annual_vol_pct: pct(t.annualVol), max_drawdown_pct: pct(t.maxDD), time_in_market_pct: pct(t.timeInMarket, 3), buy_and_hold_pct: pct(t.buyHoldReturn),
        };
      }),
    }),
  },
  {
    key: "harsi", kind: "research-harsi",
    sweeps: "The Heikin-Ashi RSI (an RSI centred on 0, drawn as Heikin-Ashi candles, with a Stochastic of it), one signal a run: `rsi_threshold` (the RSI coming back up through the oversold level is a buy, down through the overbought level a sell), `stoch_kd_cross` (%K crossing %D beyond those levels), `ha_flip` (the candle changing colour, with bars of confirmation) or `composite` (the RSI and the Stochastic agreeing within a few bars). `grid`: quick, standard or deep. Deep is 448 configurations on rsi_threshold and 210 on ha_flip (under a second a name), 12,096 on stoch_kd_cross (about 20 seconds a name) and 36,288 on composite (about a minute a name): take standard for those two unless asked. Levels are on the centred RSI: 20 is the usual 70. `now` is the RSI, %K, %D and the reading today on the name's best configuration.",
    defaults: HARSI_DEFAULTS,
    settings: z.object({
      signal: z.enum(HARSI_SIGNAL_KINDS as [string, ...string[]]).default(HARSI_DEFAULTS.signalKind),
      grid: z.enum(HARSI_GRID_SIZES as [string, ...string[]]).default(HARSI_DEFAULTS.gridSize),
      min_hold_bars: MIN_HOLD(HARSI_DEFAULTS.minHold),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      signal: "rsi_threshold, stoch_kd_cross, ha_flip or composite",
      grid: "quick, standard or deep: how many candle, RSI and Stochastic lengths, smoothings and levels are swept",
      min_hold_bars: "bars after a signal in which the next one isn't counted",
      ...METRIC_DOC,
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, and hourly bars.
    frequencies: ["daily", "weekly", "monthly", HOURLY],
    // The page offers pairs and its combined basket daily bars alone.
    subjects: optimizerSubjects({ basketDaily: true }),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it (list_metrics has the names)` : "no name asked for has a year of prices"),
    // pages/HarsiOptimizer.tsx handleRunOptimizer: the load's settings (lib/harsiEngine HarsiRunSettings) and the
    // page's optimizerParams (lib/harsiSweep HarsiSweepParams), here the page's defaults (lib/harsiDefaults) with
    // what was asked. The RSI's smoothing, the candle smoothing and the Stochastic's fit stay the page's own. Pairs
    // are its Pair Combo rows, a basket its Basket on "combined", a metric its Input Series.
    spec: (c, s, subject = { kind: "names" }) => {
      const D = HARSI_DEFAULTS;
      return {
        settings: { runMode: modeOf(subject.kind), frequency: c.frequency, resampleMode: harsiResample(c.frequency), pairTickerA: "", pairTickerB: "" },
        params: { kind: s.signal, rsiSmoothed: D.rsiSmoothed, candleSmoothing: D.candleSmoothing, stochFit: D.stochFit, targetReturn: c.target_return_pct! / 100, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: s.min_hold_bars },
        gridSize: s.grid, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}),
      };
    },
    asked: (s) => ({ signal: s.signal, grid: s.grid, min_hold_bars: s.min_hold_bars, ...metricAsked(s) }),
    notOffered: "a weighted or rebalanced basket, another price series (the open, a high) as the input, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => ({
      // The RSI is centred on 0 (−50 to 50); %K and %D are the Stochastic of it.
      now: { configuration: r.now?.config ?? null, rsi: four(r.now?.rsi), k: four(r.now?.k), d: four(r.now?.d), reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).map(side) })),
    }),
  },
  {
    key: "z", kind: "research-zscore",
    sweeps: "A rolling z-score of one metric (a valuation multiple, a yield, an estimate, or the close) over windows of 21 to 1,260 bars, and what followed its crossings of the buy and sell levels: which window read the metric best on each name. `signal: breakout` (the page's word) reads the z-score going through a level outward: falling under the buy level (the metric getting cheap) is a buy, rising over the sell level a sell. `reversion` reads it coming back: up through the buy level is a buy, down through the sell level a sell. `both` reads all four. A yield is turned over, so a low z-score always means cheap. `transform` standardizes the metric another way before the levels are read (robust z, percentile, fractional differencing and so on); none is the plain z-score. A window longer than four fifths of the name's history is left out. Take `metric` from list_metrics; a name outside the workbook has only close, open, high, low and volume.",
    defaults: ZSCORE_DEFAULTS,
    settings: z.object({
      metric: z.string().min(1).max(80).default(ZSCORE_DEFAULTS.selectedMetric),
      signal: z.enum(Z_SIGNAL_TYPES).default(ZSCORE_DEFAULTS.signalType),
      buy_level: z.number().min(-10).max(10).default(ZSCORE_DEFAULTS.buyThreshold),
      sell_level: z.number().min(-10).max(10).default(ZSCORE_DEFAULTS.sellThreshold),
      transform: z.enum(Z_TRANSFORMS).default(ZSCORE_DEFAULTS.transform),
    }).strict(),
    doc: {
      metric: "the metric standardized, by its name in list_metrics (or close)",
      signal: "breakout (the z-score going out through a level), reversion (coming back through it) or both",
      buy_level: "the z-score under which the metric counts as cheap",
      sell_level: "the z-score over which the metric counts as dear",
      transform: `how the metric is standardized: ${Z_TRANSFORMS.join(", ")}`,
    },
    classified: false,
    refuse: (s) => (s.buy_level < s.sell_level ? undefined : "buy_level has to be under sell_level"),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, a return band in place of a target and a custom date range: the page itself has those",
    allSkipped: (s) => `no name asked for could be read on "${s.metric}": a name needs a year of daily prices and the metric (list_metrics has the names; a name outside the workbook has only close, open, high, low, volume)`,
    // pages/ZScoreOptimizer.tsx runOptimizer's `runSettings` (lib/zscoreEngine ZOptimizeSettings), here the page's
    // defaults (lib/zscoreDefaults) with what was asked. Returns against a target, not a band; no pair here.
    // The page's Frequency buttons for a list of names: its three, and the z-score on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    // A pair and a combined basket are z-scored on their own ratio or index, whatever metric the page holds.
    subjects: optimizerSubjects({ ownSeries: true }),
    spec: (c, s, subject = { kind: "names" }) => ({ settings: {
      mode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", selectedMetric: s.metric, freqKey: zFreqKey(c.frequency), frequency: c.frequency,
      buyThreshold: s.buy_level, sellThreshold: s.sell_level, targetReturn: c.target_return_pct! / 100, band: null, signalType: s.signal, transform: s.transform,
    }, ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }),
    asked: (s) => ({ metric: s.metric, signal: s.signal, buy_level: s.buy_level, sell_level: s.sell_level, transform: s.transform }),
    row: (r, side) => ({
      best_window_bars: r.bestWindow,
      // A window's score is the mean of its sides that signalled; a side with no signal in the window is left out.
      best: (r.configs as Row[]).map((w) => ({ window_bars: w.window, ...(w.d != null ? { frac_diff_d: w.d } : {}), score: three(w.score), sides: (w.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
  {
    key: "momentum", kind: "research-momentum",
    sweeps: "Price momentum beside estimate revisions. Each bar is sorted by where the name's own return over a look-back (1, 3, 6 or 12 months) stands among a year of its readings, top or bottom share, and by whether the estimate (`revision_metric`) was revised up, down or neither over 1, 2 or 3 months: six classes (Momentum Long, Momentum Short, Oversold Quality, Overbought Fade, Deep Value, Value Trap). A signal is the name entering a class, and the sweep says which look-backs made the classes that worked: 12 configurations, or 4 on a name without the estimate, where every revision reads neutral (`estimate_read: false`). With `roll_adjust` the yearly step to the next fiscal year's estimate is taken out, so it isn't read as a revision. `now` is the class the name is in today on its best configuration.",
    defaults: MOMENTUM_DEFAULTS,
    settings: z.object({
      revision_metric: z.string().min(1).max(80).default(MOMENTUM_DEFAULTS.selectedRevMetric),
      momentum_share: z.number().min(0.01).max(0.5).default(MOMENTUM_DEFAULTS.momThreshold),
      revision_threshold_pct: z.number().min(0).max(100).default(+(MOMENTUM_DEFAULTS.revThreshold * 100).toPrecision(6)),
      min_hold_bars: MIN_HOLD(MOMENTUM_DEFAULTS.minHold),
      roll_adjust: z.boolean().default(MOMENTUM_DEFAULTS.rollAdjust),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      revision_metric: "the estimate whose revisions are read, by its name in list_metrics",
      momentum_share: "the share of a year's momentum readings that counts as the top or the bottom (0.2 = a fifth); half of it is the deep bottom",
      revision_threshold_pct: "how far, in percent, the estimate has to move over the revision look-back to count as revised",
      min_hold_bars: "bars a signal is held when its outcome is read",
      roll_adjust: "take the fiscal-year roll out of the estimate (the app-wide switch; on unless turned off)",
      ...METRIC_DOC,
    },
    classified: false,
    // pages/MomentumOptimizer.tsx runOptimizer's `runSettings` (lib/momentumEngine MomOptimizeSettings), here the
    // page's defaults (lib/momentumDefaults) with what was asked. Momentum on the close, or on a workbook metric (the
    // page's Input Series: the momentum and its classes read the metric, what followed the price).
    // The page's Frequency buttons for a list of names: its three, and the momentum of weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    // A pair and a combined basket have no estimate: their classes are the momentum's alone, and the row says so.
    subjects: optimizerSubjects(),
    spec: (c, s, subject = { kind: "names" }) => {
      const D = MOMENTUM_DEFAULTS;
      return { settings: {
        runMode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", inputSelection: metricOf(s) ? inputOf(s) : D.inputSelection, frequency: c.frequency, freqKey: momFreqKey(c.frequency),
        selectedRevMetric: s.revision_metric, rollAdj: s.roll_adjust, momThreshold: s.momentum_share, revThreshold: s.revision_threshold_pct / 100,
        returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: c.target_return_pct! / 100, minHold: s.min_hold_bars,
      }, ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) };
    },
    asked: (s) => ({ revision_metric: s.revision_metric, momentum_share: s.momentum_share, revision_threshold_pct: s.revision_threshold_pct, min_hold_bars: s.min_hold_bars, roll_adjust: s.roll_adjust, ...metricAsked(s) }),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}": a name needs the metric and a year of it before the period (list_metrics has the names)` : undefined),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, a return band in place of a target and a custom date range: the page itself has those",
    row: (r, side) => ({
      estimate_read: r.revisions,
      now: { configuration: r.now?.config ?? null, reading: r.now?.signal ?? null },
      best: (r.configs as Row[]).map((c) => ({ configuration: c.label, score: three(c.score), sides: (c.sides as Row[]).filter((x) => x.signals > 0).map(side) })),
    }),
  },
  {
    key: "combo", kind: "research-combo",
    sweeps: "Triggers with filters. A trigger is an event: a fast average crossing a slow one (10/50, 20/50, 50/200), the price crossing its 20, 50 or 200-bar average, the rate of change over 20, 50 or 200 bars crossing 0 or ±5%, or the RSI(14) coming up through 30 or down through 70: 26 of them, 13 read as buys and 13 as sells. A filter is a state on the trigger's bar: the 20 or 50-bar rate of change beyond ±5% or ±10%, the RSI under 30 or 40, over 60 or 70 or between 40 and 60, the price above or below its 50 or 200-bar average, that average rising or falling: 21 of them. Every trigger is read alone and with one or two filters (up to 6,032 combinations a name), each at one `horizon`: the share of its signals that reached the target, against the same trigger alone (`lift_points`). A combination with fewer than `min_signals` signals isn't kept, nor a filtered one whose lift is under `min_lift_pct`. The answer is each name's best combinations in the page's order (`rank_by`); it has no 0–100 score and no reading for today.",
    defaults: COMBO_DEFAULTS,
    settings: z.object({
      direction: z.enum(COMBO_DIRECTIONS).default(COMBO_DEFAULTS.direction),
      max_filters: z.number().int().min(0).max(2).default(COMBO_DEFAULTS.maxFilters),
      horizon: z.enum(COMBO_HORIZONS).default(COMBO_DEFAULTS.horizon),
      min_signals: z.number().int().min(1).max(500).default(COMBO_DEFAULTS.minSignals),
      min_lift_pct: z.number().min(-100).max(100).default(COMBO_DEFAULTS.minLift),
      min_hold_bars: z.number().int().min(0).max(60).default(COMBO_DEFAULTS.minHold),
      rank_by: z.enum(COMBO_RANK_BY).default(COMBO_DEFAULTS.rankBy as (typeof COMBO_RANK_BY)[number]),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      direction: "both, or only the triggers read as buys or as sells",
      max_filters: "0 (triggers alone), 1 or 2 filters beside a trigger",
      horizon: "the horizon every combination is judged at: 1M, 2M, 3M or 6M",
      min_signals: "the fewest signals a combination needs to be kept",
      min_lift_pct: "percentage points a filtered combination has to add to its trigger's own share that reached the target (0 keeps any that isn't worse)",
      min_hold_bars: "bars a signal is held when its outcome is read",
      rank_by: "what orders the combinations, each averaged over the six horizons: hitRate (the share that reached the target), avgReturn or profitFactor; composite is the page's default and, a combination having no blended score, orders as hitRate does",
      ...METRIC_DOC,
    },
    classified: false,
    notOffered: "another price series as the input (HL2, OHLC4, Heikin-Ashi, log) and a custom date range: the page itself has those",
    // The page's Frequency buttons for a list of names: its three, and the indicators on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    subjects: optimizerSubjects(),
    allSkipped: (s) => (metricOf(s) ? `no name asked for could be read on "${metricOf(s)}" with ${s.min_signals} signals in a combination: a name needs the metric and a year of it (list_metrics has the names), and a lower min_signals or fewer filters keeps more`
      : `no combination on any name asked for had ${s.min_signals} signals: a lower min_signals, a longer period or fewer filters keeps more`),
    // pages/ComboOptimizer.tsx handleRun's `runSettings` (lib/comboEngine ComboOptimizeSettings), here the page's
    // defaults (lib/comboDefaults) with what was asked. The worker adds what needs its thread: the date range, the
    // triggers, the filters and the weights of `rankBy`. `metric`: the page's Input Series on a workbook metric (every
    // leg reads it, what followed reads the price).
    spec: (c, s, subject = { kind: "names" }) => ({
      settings: {
        runMode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", frequency: c.frequency, resampleMode: comboResample(c.frequency),
        direction: s.direction, minSignals: s.min_signals, maxFilters: s.max_filters, minLift: s.min_lift_pct, topN: COMBO_DEFAULTS.topN,
        horizon: s.horizon, targetReturn: c.target_return_pct! / 100, minHold: s.min_hold_bars,
      },
      rankBy: s.rank_by, ...metricAsked(s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}),
    }),
    asked: (s) => ({ direction: s.direction, max_filters: s.max_filters, horizon: s.horizon, min_signals: s.min_signals, min_lift_pct: s.min_lift_pct, min_hold_bars: s.min_hold_bars, rank_by: s.rank_by, ...metricAsked(s) }),
    row: (r, side) => ({
      horizon: r.horizon, trigger_signals: r.triggerSignals, combinations_kept: r.kept,
      best: (r.combos as Row[]).map((c) => {
        // The statistics a side has, at the page's one horizon; a combination has no score of its own.
        const { side: _label, score: _score, best_horizon: _at, ...stats } = side({ label: c.trigger, direction: c.direction, signals: c.signals, score: null, bestHorizon: r.horizon, summary: c.summary });
        const hit = c.summary?.hitRate?.[r.horizon];
        return {
          trigger: c.trigger, filters: c.filters, ...stats,
          // Against the same trigger with no filter (itself, for a trigger alone).
          trigger_alone_reached_target_pct: pct(c.baselineHitRate, 3), trigger_alone_signals: c.baselineSignals,
          lift_points: typeof hit === "number" && typeof c.baselineHitRate === "number" ? sig((hit - c.baselineHitRate) * 100, 3) : null,
          // The page writes 99 where no signal lost, and shows it as ∞.
          profit_factor: typeof c.profitFactor === "number" && c.profitFactor >= 99 ? "no losing signal" : three(c.profitFactor),
        };
      }),
    }),
  },
  {
    key: "maslope", kind: "research-ma-slope",
    sweeps: "The page's deep dive: turns in the slope of a moving average, for every average type and length in the grid (12 types × 18 lengths = 216 configurations a name by default). A turn is the slope changing sign, with a dead zone so that a twitch isn't one. It is an event study, not a read against a target: at one `horizon`, the mean return after a configuration's up-turns against the mean over every bar (after its down-turns, the other way round). That difference is the `edge_points`; the stronger side is the one read. Configurations are ordered by the edge shrunk for few turns; one with fewer than `min_events` turns on its side is listed after the rest as `too_few_turns`. With a holdout (the last 30% of the bars by default) the ranking sees only the earlier part, and `holdout` says whether the edge was still there in the part it never saw. `metric` reads the turns on a valuation series while returns stay on price. The full grid takes up to a minute a name: name fewer `ma_types` or `periods` for many names. `shootout: true` runs the page's Shootout instead: the same deep dive once for each of its seven ways of measuring a slope (diff, regress or kalman, divided by the average's level or by the ATR, each with the mad dead zone; and the t-statistic gate), each way with how many configurations it ranked, how many of their edges the holdout confirmed, rejected or didn't call (none kept, or too few turns in it), the median holdout edge, and its best configurations. It takes seven times as long.",
    defaults: { frequency: MA_SLOPE_DEFAULTS.freq },
    // The page's Frequency buttons: its three, and hourly bars, which its own loader reads (lib/maSlopeData).
    frequencies: ["daily", "weekly", "monthly", HOURLY],
    hourlyNote: { [HOURLY]: MA_SLOPE_HOURLY_NOTE },
    hourlySkipped: MA_SLOPE_HOURLY_SKIPPED,
    // Its Scan and Deep Dive read hourly bars for any number of names (no cap on the page).
    hourlyAnyNames: true,
    noPeriod: "the page has no date range: it reads every bar the name has",
    noTarget: "it is an event study: what followed a turn is read against every bar's return, not against a target",
    caution: "the best of many configurations on one name's own past: trust an edge the holdout confirmed over one it didn't, and neither on a handful of turns",
    settings: z.object({
      metric: z.string().min(1).max(80).default("close"),
      ma_types: z.string().min(1).max(120).default("all"),
      periods: z.string().min(1).max(160).default("default"),
      horizon: z.string().min(2).max(3).default(MA_SLOPE_DEFAULTS.primaryHorizon),
      min_events: z.number().int().min(3).max(100).default(MA_SLOPE_DEFAULTS.minEvents),
      holdout_pct: z.number().refine((v) => (MA_SLOPE_HOLDOUT_PCTS as readonly number[]).includes(v), { message: `one of ${MA_SLOPE_HOLDOUT_PCTS.join(", ")}` }).default(MA_SLOPE_DEFAULTS.holdoutPct),
      slope_lookback: z.number().int().min(1).max(30).default(MA_SLOPE_DET_DEFAULTS.slopeLookback),
      measure: z.enum(MA_SLOPE_MEASURES).default(MA_SLOPE_DET_DEFAULTS.measure),
      normalization: z.enum(MA_SLOPE_NORMALIZATIONS).default(MA_SLOPE_DET_DEFAULTS.normalization),
      threshold_mode: z.enum(MA_SLOPE_THRESHOLD_MODES).default(MA_SLOPE_DET_DEFAULTS.thresholdMode),
      threshold_k: z.number().min(0).max(3).default(MA_SLOPE_DET_DEFAULTS.thresholdK),
      t_crit: z.number().min(0.5).max(6).default(MA_SLOPE_DET_DEFAULTS.tCrit),
      confirm_bars: z.number().int().min(1).max(10).default(MA_SLOPE_DET_DEFAULTS.confirmBars),
      min_bars_between: z.number().int().min(0).max(60).default(MA_SLOPE_DET_DEFAULTS.minBarsBetween),
      curvature: z.boolean().default(MA_SLOPE_DET_DEFAULTS.detectCurvature),
      trend_filter: z.enum(MA_SLOPE_TREND_FILTERS).default(MA_SLOPE_DET_DEFAULTS.trendFilter),
      shootout: z.boolean().default(false),
    }).strict(),
    doc: {
      metric: "the series the turns are read on: close (price), or a metric by its name in list_metrics; returns are always on price",
      ma_types: `all, or the types to sweep, comma-separated (${MA_TYPES.join(", ")})`,
      periods: `default (${MA_SLOPE_DEFAULTS.ddPeriods.join(", ")}), or the average lengths to sweep, comma-separated`,
      horizon: "the horizon configurations are ranked at: 1W, 2W, 1M, 2M, 3M or 6M on daily and weekly bars; 1M, 2M, 3M, 6M or 1Y on monthly; 1D, 2D, 1W, 2W or 1M on hourly",
      min_events: "the fewest turns with an outcome a configuration needs on its side to be ranked",
      holdout_pct: "the share of the bars, from the end, kept out of the ranking to check it on: 0 (off), 20, 30 or 40",
      slope_lookback: "bars the slope is measured over",
      measure: "how the slope is measured: diff (the average's change), regress (a fitted line through it) or kalman (a filtered trend)",
      normalization: "what the slope is divided by: ma (the average's level) or atr (the bars' own range)",
      threshold_mode: "what counts as a turn: mad (the slope leaving a dead zone threshold_k wide, in units of its own usual size) or tstat (the fitted slope's t-statistic leaving ±t_crit)",
      threshold_k: "the dead zone's half-width under mad; 0 is a bare change of sign",
      t_crit: "the t-statistic a turn has to clear under tstat",
      confirm_bars: "bars the slope has to stay beyond the dead zone before a turn counts",
      min_bars_between: "bars in which a second turn the same way isn't counted",
      curvature: "also detect turns in the slope's own slope (they are counted, never ranked)",
      trend_filter: "off, counter (only up-turns while the long average falls and down-turns while it rises) or with (the opposite)",
      shootout: "run the page's Shootout: the deep dive once for each of its seven ways of measuring a slope, whose own measure, normalization and threshold_mode take the place of those three settings (threshold_k and t_crit are read by the ways that use them)",
    },
    classified: false,
    notOffered: "pairs, a list scanned on one configuration (the page's Scan) and the as-of replay: the page itself runs those",
    // The Shootout is the page's own button beside the deep dive's, on the same settings (lib/maSlopeSweep
    // runMethodologyShootout on deepDiveGrid): its own run in the worker.
    kindOf: (s) => (s.shootout ? "research-ma-slope-shootout" : undefined),
    // The page's `settings` as runDeepDive hands them to lib/maSlopeSweep deepDiveGrid, here the page's defaults
    // (lib/maSlopeDefaults) with what was asked. An empty list is the page's own "every type" / "default lengths".
    refuse: (s) => {
      const types = listOf(s.ma_types, "all"), periods = listOf(s.periods, "default");
      const badType = types.find((t) => !(MA_TYPES as readonly string[]).includes(t.toUpperCase()));
      if (badType) return `ma_types: no average type "${badType}" (${MA_TYPES.join(", ")})`;
      const badPeriod = periods.find((x) => !/^\d+$/.test(x) || +x < 2 || +x > 400);
      if (badPeriod) return `periods: "${badPeriod}" is not a length from 2 to 400 bars`;
      return undefined;
    },
    spec: (c, s) => {
      const at = SLOPE_HORIZONS[c.frequency as "daily" | "weekly" | "monthly" | "hourly"].find((h) => h.label === String(s.horizon).toUpperCase());
      if (!at) throw new Error(`maslope's settings: horizon: no "${s.horizon}" on ${c.frequency} bars (${SLOPE_HORIZONS[c.frequency as "daily"].map((h) => h.label).join(", ")})`);
      return {
        freq: c.frequency, metric: s.metric, primaryH: at.bars,
        settings: {
          ddTypes: listOf(s.ma_types, "all").map((t) => t.toUpperCase()), ddPeriods: listOf(s.periods, "default").map(Number),
          det: {
            slopeLookback: s.slope_lookback, measure: s.measure, normalization: s.normalization, thresholdMode: s.threshold_mode, thresholdK: s.threshold_k,
            tCrit: s.t_crit, confirmBars: s.confirm_bars, minBarsBetween: s.min_bars_between, detectCurvature: s.curvature, trendFilter: s.trend_filter,
          },
          minEvents: s.min_events, holdoutPct: s.holdout_pct,
        },
      };
    },
    asked: (s) => ({
      metric: s.metric, ma_types: s.ma_types, periods: s.periods, horizon: String(s.horizon).toUpperCase(), min_events: s.min_events, holdout_pct: s.holdout_pct,
      slope_lookback: s.slope_lookback,
      // The Shootout's ways set the measure, the normalization and the threshold mode themselves.
      ...(s.shootout ? { shootout: true, threshold_k: s.threshold_k, t_crit: s.t_crit } : {
        measure: s.measure, normalization: s.normalization, threshold_mode: s.threshold_mode,
        ...(s.threshold_mode === "tstat" ? { t_crit: s.t_crit } : { threshold_k: s.threshold_k }),
      }),
      confirm_bars: s.confirm_bars, min_bars_between: s.min_bars_between, curvature: s.curvature, trend_filter: s.trend_filter,
    }),
    row: (r, _side, o) => (r.shootout ? {
      horizon: r.horizon, ...(r.metric ? { turns_read_on: r.metric } : {}),
      // Each way of measuring, in the page's order: what it ranked, what its holdout said, and its best configurations.
      ways: (r.ways as Row[]).map((w) => ({
        way: w.label, measure: w.overrides.measure, normalization: w.overrides.normalization, threshold_mode: w.overrides.thresholdMode,
        configurations_ranked: w.ranked,
        holdout: { confirmed: w.oosConfirmed, rejected: w.oosRejected, not_called: w.oosUncalled, median_edge_points: three(w.medianHoEdge) },
        best: (w.configs as Row[]).map((c) => slopeConfigRow(c, o.horizons)),
      })),
    } : {
      horizon: r.horizon, configurations_ranked: r.ranked, ...(r.metric ? { turns_read_on: r.metric } : {}),
      best: (r.configs as Row[]).map((c) => slopeConfigRow(c, o.horizons)),
    }),
  },
  {
    key: "range", kind: "research-range",
    sweeps: "Which ranges of indicator readings were followed by unusual returns on a name's own history. The indicators (`indicators`, by default the six the page opens with: RSI 14, 20-bar rate of change, Stochastic %K, the 50-bar EMA's slope, price against its 200-bar SMA, the 50/200 SMA spread) are each cut into `bins` buckets of equal size, and every pair (or triple) of indicators' buckets is a range. A range is kept when at least `min_hits` bars fell in it and the mean return `horizon_bars` later differs from every bar's mean by `min_lift_pct` points: above is a long range, below a short one, strongest first. `in_it_now` says the name's newest bar is inside the range; `last_in_it` is the last bar in it that already has an outcome, so it can be older. With `walk_forward` the ranges are found on the first `train_pct` of the bars and each is read again on the rest (`unseen`). Names are each searched on their own (the page's Single), or with `pool: true` as one pool (its Pool, and its Basket stock by stock): each name's readings cut into buckets of its own, every name's bars in one search, and each range with the names in it now (`names_in_it_now`). Pairs are each searched on the ratio of their legs' prices (its Pair), or pooled (its Pair Combo); `as_basket` searches the names' equal-weighted index (its Basket combined). A pool has no walk-forward split, as on the page.",
    defaults: { frequency: RANGE_DEFAULTS.frequency },
    noPeriod: "the page has no date range: it reads every bar the name has",
    noTarget: "a range's return at the horizon is read against every bar's, not against a target",
    caution: "the strongest of many ranges on one name's own past, found after the fact: without walk_forward nothing here was tested on bars it didn't see, and a range's bars are often consecutive days whose returns overlap, so its t overstates",
    settings: z.object({
      combo_size: z.number().int().refine((v) => (RANGE_COMBO_SIZES as readonly number[]).includes(v), { message: `one of ${RANGE_COMBO_SIZES.join(", ")}` }).default(RANGE_DEFAULTS.comboSize),
      bins: z.number().int().refine((v) => (RANGE_BINS as readonly number[]).includes(v), { message: `one of ${RANGE_BINS.join(", ")}` }).default(RANGE_DEFAULTS.bins),
      horizon_bars: z.number().int().refine((v) => RANGE_HORIZONS.some((h) => h.days === v), { message: `one of ${RANGE_HORIZONS.map((h) => h.days).join(", ")}` }).default(RANGE_DEFAULTS.horizonDays),
      min_hits: z.number().int().min(5).max(5000).default(RANGE_DEFAULTS.minHits),
      min_lift_pct: z.number().min(0).max(100).default(RANGE_DEFAULTS.minLiftPct),
      walk_forward: z.boolean().default(RANGE_DEFAULTS.walkForwardEnabled),
      train_pct: z.number().int().min(30).max(95).default(RANGE_DEFAULTS.trainPct),
      pool: z.boolean().default(false),
      ...RANGE_INDICATORS_SHAPE, ...METRIC_SHAPE, ...PRICE_SERIES_SHAPE,
    }).strict(),
    doc: {
      ...RANGE_INDICATORS_DOC, ...METRIC_DOC,
      price_series: "the price series the run reads, the page's Input Series: close, hl2 ((high + low) / 2), ohlc4 (the average of the open, high, low and close), heikin (Heikin-Ashi's close, the same number as ohlc4) or log (the log of the close); a name's, or a pool of names'",
      pool: "search the names (or the pairs) as one pool, the page's Pool (its Basket stock by stock is the same run) and Pair Combo, in place of each on its own",
      combo_size: "indicators in one range: 2 or 3",
      bins: "buckets each indicator's readings are cut into: 3, 4, 5 or 10",
      horizon_bars: `bars ahead a range's return is read: ${RANGE_HORIZONS.map((h) => `${h.days} (${h.label})`).join(", ")} on daily bars; on weekly or monthly bars it is that many of those bars, so 21 is 21 weeks`,
      min_hits: "the fewest bars a range needs inside it to be kept",
      min_lift_pct: "percentage points a range's mean return has to differ from every bar's mean",
      walk_forward: "find the ranges on the first part of the bars and read each again on the rest",
      train_pct: "with walk_forward: the share of the bars, from the start, the ranges are found on",
    },
    classified: false,
    notOffered: "an average's own options (T3's factor and source, ALMA's offset and sigma, FRAMA's FC and SC, LSMA's offset), which stay at the page's defaults: the page itself sets those",
    subjects: optimizerSubjects({
      basketDaily: true,
      // The page's Basket is one index (combined) or its names each (stock by stock, which is the pool): one or the other.
      also: (kind, s) => (kind === "basket" && s.pool ? "a basket is one series: the names as one basket, or the names pooled (pool: true without as_basket), not both" : undefined),
    }),
    refuse: (s) => rangeIndicatorsRefusal(s) ?? priceSeriesRefusal(s)
      ?? (s.pool && s.walk_forward ? "a pool has no walk-forward split: the page's Pool and Pair Combo search every bar (walk_forward goes with a name, a pair or a basket searched on its own)" : undefined),
    // pages/RangeOptimizer.tsx runSingle's settings (lib/rangeEngine RangeSingleSettings), here the page's defaults
    // (lib/rangeDefaults) with what was asked. The worker adds the page's opening indicators and its input series, unless
    // others are asked (`activeIndicators`, lib/rangeDefaults rangeIndicatorsOf: the page's Add menu and editor).
    // The worker reads the page's run for what was asked: a name, a pair or the basket each (Single, Pair, Basket
    // combined), or a pool (Pool and Basket stock by stock, Pair Combo); the page's Input Series where it isn't the close.
    spec: (c, s, subject = { kind: "names" }) => ({ settings: {
      freqMode: rangeFreqMode(c.frequency), horizonDays: s.horizon_bars, bins: s.bins, comboSize: s.combo_size, minHits: s.min_hits,
      minLiftPct: s.min_lift_pct, walkForwardEnabled: s.walk_forward, trainPct: s.train_pct,
    }, ...(s.pool ? { pool: true } : {}), ...(metricOf(s) || priceSeriesOf(s) ? { inputSelection: inputOf(s) } : {}),
      ...(rangeIndicatorsAsked(s) ? { activeIndicators: rangeIndicatorsAsked(s) } : {}),
      ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }),
    asked: (s) => ({
      ...rangeIndicatorsAskedOut(s), ...metricAsked(s), ...priceSeriesAsked(s), ...(s.pool ? { pool: true } : {}),
      combo_size: s.combo_size, bins: s.bins, horizon_bars: s.horizon_bars, min_hits: s.min_hits, min_lift_pct: s.min_lift_pct, walk_forward: s.walk_forward, ...(s.walk_forward ? { train_pct: s.train_pct } : {}),
    }),
    row: (r) => {
      const band = (b: Row) => ({
        range: b.parts, bars_in_it: b.hits, mean_return_pct: pct(b.meanReturn, 3), median_return_pct: pct(b.medianReturn, 3), went_up_pct: pct(b.winRate, 3),
        // `last_in_it` is the last bar in the range that already has an outcome: it can be months old while `in_it_now` is true.
        lift_points: pct(b.lift, 3), t: three(b.tStat), last_in_it: b.lastDate, in_it_now: b.currentlyIn,
        // A pool's range: which names (pairs) sit in it now, each read on its own buckets.
        ...(b.namesNow ? { names_in_it_now: b.namesNow } : {}),
        // The same range on the bars it wasn't found on.
        ...(b.oosHits != null ? { unseen: { bars_in_it: b.oosHits, mean_return_pct: pct(b.oosMean, 3), lift_points: pct(b.oosLift, 3), went_up_pct: pct(b.oosWinRate, 3) } } : {}),
      });
      return {
        ...(r.pool ? { pooled: r.pool } : {}),
        indicators: r.features, every_bar: { bars: r.baselineN, mean_return_pct: pct(r.baselineMean, 3), ...(r.walkForward ? { unseen_bars: r.oosBaselineN, unseen_mean_return_pct: pct(r.oosBaselineMean, 3) } : {}) },
        long_ranges_found: r.longsFound, short_ranges_found: r.shortsFound,
        long: (r.longs as Row[]).map(band), short: (r.shorts as Row[]).map(band),
      };
    },
  },
  {
    key: "pairopt", kind: "research-pair-opt",
    sweeps: "Pairs, not single names. For a pair A/B the two names' `metric` becomes one series (A's over B's, or A's less B's), its rolling z-score is read over windows of 21 to 504 bars, and its crossings of the buy and sell levels are the signals: the best window by the page's score, with the pair's half-life, ADF p-value and Hurst exponent (a mean-reverting pair scores a little higher). A buy is long A and short B, a sell the other way, and what followed is read on the page's hedged price: A's price less B's, each set to 1 on the first day both have, plus 1. A horizon that runs past the newest bar is read to the newest bar. `pairs: groups` is the page's scan: every two of the names given that share a `group_by` value, the pairs that scored listed best first. `pairs: pair` is its manual mode: exactly two names, A then B. `signal` is the page's word: `breakout` is the z-score going out through a level, `reversion` coming back, `both` reads all four.",
    defaults: { frequency: PAIR_OPT_DEFAULTS.frequency, targetReturn: PAIR_OPT_DEFAULTS.targetReturn },
    noPeriod: "the page has no date range: it reads every day both legs have",
    caution: "the best window of several on one pair's own past, and in a scan the best pairs of many: a score on a few signals is an anecdote. Over a long history the hedged price nears zero where the second leg has far outrun the first, and a mean return on it is then huge: read median_return_pct and went_its_way_pct first",
    settings: z.object({
      metric: z.string().min(1).max(80).default(PAIR_OPT_DEFAULTS.selectedMetric),
      pairs: z.enum(["groups", "pair"]).default(PAIR_OPT_DEFAULTS.mode === "scan" ? "groups" : "pair"),
      group_by: z.enum(GROUP_BY_OPTIONS.map((o) => o.key) as [string, ...string[]]).default(PAIR_OPT_DEFAULTS.groupBy),
      spread: z.enum(PAIR_SPREADS).default(PAIR_OPT_DEFAULTS.spreadMethod),
      signal: z.enum(PAIR_SIGNALS).default(PAIR_OPT_DEFAULTS.signalType),
      buy_level: z.number().min(-10).max(10).default(PAIR_OPT_DEFAULTS.buyThreshold),
      sell_level: z.number().min(-10).max(10).default(PAIR_OPT_DEFAULTS.sellThreshold),
      max_pairs: z.number().int().min(1).max(100).default(20),
    }).strict(),
    doc: {
      metric: "the valuation series both legs are read on, by its name in list_metrics",
      pairs: "groups (every two names that share a group_by value) or pair (exactly two names, read as A/B in the order given)",
      group_by: `with pairs: groups, the classification level names are paired inside: ${GROUP_BY_OPTIONS.map((o) => o.key).join(", ")}`,
      spread: "ratio (A's metric over B's) or difference (A's less B's)",
      signal: "breakout (the z-score going out through a level), reversion (coming back through it) or both",
      buy_level: "the z-score under which A counts as cheap against B",
      sell_level: "the z-score over which A counts as dear against B",
      max_pairs: "how many pairs a scan lists, best first (the tool's own: the page lists them all)",
    },
    classified: true,
    notOffered: "a saved list as one leg, the band return measure and the W/D and M/D frequencies: the page itself runs those",
    refuse: (s, names) => (names
      ? (s.pairs === "pair" && names.length !== 2 ? `one pair is two names, A then B, and ${names.length} ${names.length === 1 ? "was" : "were"} given (pairs: groups reads every two that share a group)` : undefined)
      : s.buy_level < s.sell_level ? undefined : "buy_level has to be under sell_level"),
    // The state pages/PairOptimizer.tsx handleRun hands its runAnalysis, here the page's defaults
    // (lib/pairOptDefaults) with what was asked. Returns against a target, not a band.
    spec: (c, s) => ({
      settings: {
        mode: s.pairs === "pair" ? "manual" : "scan", groupBy: s.group_by, selectedMetric: s.metric, targetReturn: c.target_return_pct! / 100,
        buyThreshold: s.buy_level, sellThreshold: s.sell_level, returnMode: PAIR_OPT_DEFAULTS.returnMode, bandMin: PAIR_OPT_DEFAULTS.bandMin, bandMax: PAIR_OPT_DEFAULTS.bandMax,
        spreadMethod: s.spread, signalType: s.signal, frequency: c.frequency,
      },
      maxPairs: s.max_pairs,
    }),
    asked: (s) => ({ metric: s.metric, pairs: s.pairs, ...(s.pairs === "groups" ? { group_by: s.group_by, max_pairs: s.max_pairs } : {}), spread: s.spread, signal: s.signal, buy_level: s.buy_level, sell_level: s.sell_level }),
    summary: (sum, s) => ({
      pairs_read: sum.read, pairs_with_a_score: sum.scored,
      // Names in different groups make no pair in a scan.
      ...(s.pairs === "groups" && !sum.pairs ? { note_on_names: `no two names asked for share a ${s.group_by}: \`pairs: pair\` reads two names as one pair, and another group_by pairs more widely` } : {}),
    }),
    row: (r, side) => ({
      long_leg_on_a_buy: r.legA, short_leg_on_a_buy: r.legB, score: three(r.score), best_window_bars: r.bestWindow, best_horizon: r.bestHorizon,
      // In bars of the run's frequency; none where the spread doesn't revert.
      half_life_bars: r.halfLife ?? "none", adf_p: three(r.adfPValue), hurst: three(r.hurst),
      sides: (r.sides as Row[]).filter((x) => x.signals > 0).map(side),
    }),
  },
  {
    key: "autotl", kind: "research-auto-trendline",
    sweeps: "Fractal trendlines drawn from a name's swing highs and lows (`length` bars each side of a swing), and the four ways the close crosses them: up through the upper line (`breakout`), up through the lower (`bounce`), down through the upper (`rejection`), down through the lower (`breakdown`). The first two are read as longs, the other two as shorts. Each row is one length and one kind: how many crosses there were, and at each horizon the share after which the price was the trade's side of its entry, with the average and median return signed to the trade. With `sweep` off (as it opens) it is the page's backtest of the one `length`, which is its Evaluate; `sweep: true` reads each of `lengths` in place of it. Horizons are daily trading days after the cross bar's close on every frequency. A name's rows come in the page's opening order: the share that went the trade's way at `horizon`, highest first.",
    defaults: { frequency: ATL_DEFAULTS.timeframe },
    noPeriod: "the page has no date range: it reads every bar a name has",
    noTarget: "a cross is judged by whether the price then went the trade's way, not against a target return",
    caution: "one length and one kind of cross on a name's own past, the best listed first, picked after the fact: with few crosses a share is an anecdote, and crosses close together share most of their forward window, so they aren't independent",
    settings: z.object({
      length: z.number().int().min(ATL_N_MIN).max(ATL_N_MAX).default(ATL_DEFAULTS.n),
      sweep: z.boolean().default(ATL_DEFAULTS.sweepMode),
      lengths: z.string().min(1).max(80).default(ATL_DEFAULTS.nList),
      min_crosses: z.number().int().min(1).max(500).default(ATL_DEFAULTS.minSignals),
      min_bars: z.number().int().min(50).max(5000).default(ATL_DEFAULTS.minBars),
      horizon: z.enum(ATL_HORIZONS.map((h) => h.label) as [string, ...string[]]).default(ATL_DEFAULTS.primaryHorizon),
      breakout: z.boolean().default(true),
      bounce: z.boolean().default(true),
      rejection: z.boolean().default(true),
      breakdown: z.boolean().default(true),
    }).strict(),
    doc: {
      length: `bars each side of a swing high or low (${ATL_N_MIN} to ${ATL_N_MAX}); read when sweep is off`,
      sweep: "read each of `lengths` in place of the one `length`",
      lengths: `the lengths a sweep reads, as a comma list (each ${ATL_N_MIN} to ${ATL_N_MAX})`,
      min_crosses: "a kind of cross with fewer crosses than this on a name isn't listed",
      min_bars: "daily bars a name needs (a fifth of it in weekly bars, a twenty-first in monthly, with floors of 30 and 24)",
      horizon: "the horizon a name's rows are ordered and summarised at",
      breakout: "read closes crossing up through the upper line (a long)",
      bounce: "read closes crossing up through the lower line (a long)",
      rejection: "read closes crossing down through the upper line (a short)",
      breakdown: "read closes crossing down through the lower line (a short)",
    },
    classified: false,
    notOffered: "a pair, a set of pairs or a saved list as one series, a metric in place of the price, and the table's own filters: the page itself runs those",
    refuse: (s) => (s.breakout || s.bounce || s.rejection || s.breakdown ? undefined : "no kind of cross is switched on: one of breakout, bounce, rejection, breakdown has to be true"),
    // What pages/AutoTrendlineBacktest.tsx handleRunScan hands atlScanItem, here the page's defaults
    // (lib/autoTrendlineDefaults) with what was asked; the worker adds the input series the page opens on.
    spec: (c, s) => ({
      settings: {
        minBars: s.min_bars, nValues: s.sweep ? parseNList(String(s.lengths)) : [s.length], minSignals: s.min_crosses,
        enabledKinds: ATL_CROSS_KINDS.filter((k) => s[ATL_KIND_SETTING[k]]), timeframe: c.frequency, scopeMode: ATL_DEFAULTS.scopeMode,
      },
      primaryHorizon: s.horizon,
    }),
    asked: (s) => ({
      ...(s.sweep ? { lengths: parseNList(String(s.lengths)) } : { length: s.length }), min_crosses: s.min_crosses, min_bars: s.min_bars, horizon: s.horizon,
      crosses: ATL_CROSS_KINDS.filter((k) => s[ATL_KIND_SETTING[k]]).map((k) => ATL_KIND_SETTING[k]),
    }),
    allSkipped: () => "nothing to list for any name asked for: `skipped` says why for each",
    row: (r, _side, o) => ({
      rows_found: r.found,
      best: (r.lines as Row[]).map((x) => {
        const h = String(r.horizon ?? "");
        const at = (label: string) => ({ crosses_with_an_outcome: x.nUsed?.[label] ?? 0, went_its_way_pct: pct(x.hitRate?.[label], 3), average_return_pct: pct(x.avgReturn?.[label]), median_return_pct: pct(x.medReturn?.[label]) });
        return {
          length: x.n, cross: ATL_KIND_SETTING[x.kind as keyof typeof ATL_KIND_SETTING] ?? x.kind, reads: x.direction, crosses: x.count,
          ...(h ? { horizon: h, ...at(h) } : {}),
          last_cross: x.lastSignalDate, bars_since: x.barsSinceLast,
          ...(o.horizons ? { horizons: Object.fromEntries(ATL_HORIZONS.map((z) => [z.label, at(z.label)])) } : {}),
        };
      }),
    }),
  },
  {
    key: "pca", kind: "research-pca",
    sweeps: "Not a sweep: one principal-component analysis of the whole group given, by the page's own runs. Workbook names, " + PCA_GROUP_RUN_NAMES + " at most, run on the page itself; a name outside the workbook, or more names, go to its group run (the store's closes over its last three years; a name too short to cover the group's usual history is left out and named, so it doesn't shorten everyone's window). `metric` decomposes a workbook metric's daily changes in place of price returns, on workbook names only, as the page does. `factors` finds the common factors in the names' returns (PC1 is usually the market) and answers each name's loading on the first `components`. `clustering` groups the names by those loadings into `clusters` groups. `residual` regresses each name on the first `components` factors and answers the s-score of its cumulative residual (plus: it has run ahead of its factors) with its half-life, largest s-score first. `fundamentals` is a PCA of a snapshot of `metrics` across the names: each name's score on each component, and each metric's loading. The answer says how much of the variance each component explains. `frequency` is the returns' (weekly lines up names on different calendars); fundamentals reads no returns. The window is the one every name kept shares (the answer gives its dates), so one short history shortens it for all: a higher `min_obs` drops such a name.",
    defaults: { frequency: PCA_DEFAULTS.retFreq },
    frequencies: PCA_RET_FREQS,
    noPeriod: "the page has no date range: it reads the window every name kept has prices for",
    noTarget: "nothing is read against a target return: it is a decomposition of the group, not a signal",
    caution: "a description of one window of the past, not a forecast: components, clusters and loadings move when the window or the names change, and a component's sign is arbitrary. An s-score assumes the cumulative residual keeps reverting as it did in the window",
    settings: z.object({
      mode: z.enum(PCA_MODE_VALUES).default(PCA_DEFAULTS.mode),
      components: z.number().int().min(PCA_COMPONENTS.min).max(PCA_COMPONENTS.max).default(PCA_DEFAULTS.numComponents),
      min_obs: z.number().int().min(PCA_MIN_OBS_FLOOR).max(5000).default(PCA_DEFAULTS.minObs),
      standardize: z.enum(PCA_STANDARDIZE).default(PCA_DEFAULTS.standardizeMode),
      clusters: z.number().int().min(PCA_CLUSTERS.min).max(PCA_CLUSTERS.max).default(PCA_DEFAULTS.kClusters),
      metrics: z.string().min(1).max(600).default("page"),
      metric: z.string().min(1).max(80).default("close"),
      change: z.enum(["own", "pct", "level"]).default("own"),
    }).strict(),
    doc: {
      mode: "factors (each name's loadings), clustering (names grouped by loadings), residual (each name's s-score against its factors) or fundamentals (a snapshot of metrics)",
      components: "how many components are answered for each name, and how many factors residual regresses on",
      min_obs: "trading days of price history a name needs to stay in (weekly: a fifth of it in weeks, at least 26)",
      standardize: "correlation (each name's returns scaled to one volatility) or covariance (volatile names weigh more); fundamentals is always correlation",
      clusters: "with mode: clustering, how many groups",
      metrics: "with mode: fundamentals, the metrics as a comma list of names from list_metrics, or `page` for the six the page opens with",
      metric: "the page's Series: close (price returns), or a workbook metric by its exact name from list_metrics, whose daily changes are decomposed in place of returns (workbook names only; a metric that updates quarterly or barely moves is refused, as on the page). Not with fundamentals",
      change: "with a metric: own (the metric's own change, as the page opens on it), pct (a % change) or level (in its unit)",
    },
    classified: false,
    notOffered: "the charts (scree, scatter, factor series): the page itself draws those",
    refuse: (s, names) => (names
      ? (names.length < 3 ? `it needs at least 3 names, and ${names.length} ${names.length === 1 ? "was" : "were"} given` : undefined)
      : s.mode === "fundamentals" && metricOf(s) ? "fundamentals reads a snapshot of metrics (`metrics`), not a series' changes: no `metric` with it"
      : s.change !== "own" && !metricOf(s) ? "`change` is a metric's: the price's returns are always a % change"
      : s.mode === "fundamentals" && listOf(s.metrics, "page").length === 1 ? "fundamentals needs at least 2 metrics" : undefined),
    // What pages/PCA.tsx run hands its runs, here the page's defaults (lib/pcaDefaults) with what was asked; the worker
    // picks the run as the page does. No metrics named: the worker reads the ones the page opens with from the
    // workbook. A metric is the page's Series (metricView of the metric and its change).
    spec: (c, s) => ({
      settings: {
        mode: s.mode, selectedMetrics: listOf(s.metrics, "page"), weeklyRet: c.frequency === "weekly", minObsEff: pcaMinObsEff(s.min_obs, c.frequency === "weekly"),
        numComponents: s.components, standardizeMode: s.standardize, kClusters: s.clusters,
      },
      ...(metricOf(s) ? { metric: metricOf(s), ...(s.change !== "own" ? { change: s.change } : {}) } : {}),
    }),
    asked: (s) => ({
      mode: s.mode, components: s.components,
      ...(s.mode === "fundamentals" ? { metrics: listOf(s.metrics, "page").length ? listOf(s.metrics, "page") : "the page's own" } : { min_obs: s.min_obs, standardize: s.standardize }),
      ...(metricOf(s) ? { metric: metricOf(s), change: s.change === "own" ? "the metric's own" : s.change } : {}),
      ...(s.mode === "clustering" ? { clusters: s.clusters } : {}),
    }),
    summary: (sum) => ({
      group: {
        // Which of the page's runs ran: its own (workbook), its group run, or a metric's changes.
        run: sum.run === "group" ? "the page's group run" : sum.run === "metric" ? `the changes of ${sum.metric}` : "the page's own (workbook names)",
        names_in: sum.names, observations: sum.observations, ...(sum.from ? { from: sum.from, to: sum.to } : {}),
        variance_explained_pct: (sum.variance as unknown[]).map((v) => pct(v, 3)), cumulative_pct: (sum.cumulative as unknown[]).map((v) => pct(v, 3)),
        ...(sum.clusterSizes ? { names_in_each_cluster: sum.clusterSizes } : {}),
        ...(sum.metrics ? { metric_loadings: Object.fromEntries((sum.metrics as string[]).map((m, i) => [m, byPc((sum.metricLoadings as unknown[][])[i])])) } : {}),
      },
    }),
    row: (r) => ({
      ...(r.loadings ? { loadings: byPc(r.loadings) } : {}), ...(r.scores ? { scores: byPc(r.scores) } : {}),
      ...(r.cluster != null ? { cluster: r.cluster } : {}),
      // In observations of the run's frequency; none where the cumulative residual doesn't revert.
      ...("sScore" in r ? { s_score: r.sScore != null ? three(r.sScore) : "none", half_life_obs: r.halfLife != null ? three(r.halfLife) : "none", factor_betas: byPc(r.betas) } : {}),
    }),
  },
];

const sig = (v: unknown, n: number) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(n) : null);
const three = (v: unknown) => sig(v, 3), four = (v: unknown) => sig(v, 4);
const pct = (v: unknown, n = 4) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, n) : null);

/** One side of a configuration as a research run answers it (server/alerts/research.ts sideOf: fractions, one a
 *  horizon), in percent: the statistics at the score's best horizon, and with `horizons` all six. A side that says
 *  which way it reads (`direction`) carries it as `reads`. */
const sideOut = (s: Row, horizons: boolean) => {
  const sum = s.summary ?? {}, h = s.bestHorizon as string | null;
  const at = (label: string) => ({ reached_target_pct: pct(sum.hitRate?.[label], 3), average_return_pct: pct(sum.avgReturn?.[label]), median_return_pct: pct(sum.medianReturn?.[label]), went_its_way_pct: pct(sum.winRate?.[label], 3) });
  return {
    side: s.label, ...(s.direction ? { reads: s.direction } : {}), signals: s.signals, score: three(s.score),
    ...(s.signals && h ? { best_horizon: h, ...at(h) } : {}),
    ...(horizons && s.signals ? { horizons: Object.fromEntries(FORWARD_HORIZONS.map(({ label }) => [label, { ...at(label), average_high_pct: pct(sum.avgPeak?.[label]), average_low_pct: pct(sum.avgTrough?.[label]) }])) } : {}),
  };
};

/** A setting's default and choices, read off its schema (research_pages shows them: never a second copy). */
function settingOf(schema: z.ZodTypeAny): { default: unknown; choices?: string[]; type: string; each?: Record<string, unknown> } {
  const dflt = schema instanceof z.ZodDefault ? schema._def.defaultValue() : undefined;
  const bare = schema instanceof z.ZodDefault ? schema._def.innerType : schema;
  // A setting that may be left out (Combo's side) is listed by what it takes.
  const plain = bare instanceof z.ZodOptional ? bare.unwrap() : bare;
  // A number held to a few values (a refine) is still a number.
  const inner = plain instanceof z.ZodEffects ? plain.innerType() : plain;
  // A list of small objects (the Stock Screener's conditions): each field by what it takes.
  if (inner instanceof z.ZodArray && inner.element instanceof z.ZodObject) {
    return { default: dflt, type: "a list of objects", each: Object.fromEntries(Object.entries((inner.element as z.ZodObject<z.ZodRawShape>).shape).map(([name, f]) => { const { default: _d, ...rest } = settingOf(f as z.ZodTypeAny); return [name, rest]; })) };
  }
  return inner instanceof z.ZodEnum ? { default: dflt, choices: [...inner.options], type: "choice" }
    : { default: dflt, type: inner instanceof z.ZodBoolean ? "true or false" : inner instanceof z.ZodNumber ? "number" : inner instanceof z.ZodArray ? "a list of text" : "text" };
}

type Verb = "optimize" | "evaluate" | "screen";
const VERBS: Verb[] = ["screen", "optimize", "evaluate"];
type Covered = { is: string; tools?: string[]; step?: string };
type HubPage = { label: string } & Partial<Record<Verb, Covered>>;
const HUB = (coverage as unknown as { research: Record<string, HubPage> }).research;
/** A hub page's address: the coverage list's page that names it. */
const HUB_AT = new Map<string, string>();
for (const p of (coverage as unknown as { pages: { at: string[]; does: { research?: string }[] }[] }).pages) for (const d of p.does) if (d.research && !HUB_AT.has(d.research)) HUB_AT.set(d.research, p.at[0]);

/** What a hub page's verb is through the connector, in a word a reader can act on. */
const verbOut = (c: Covered) => (c.is === "tool" ? { run_with: c.tools } : c.is === "part" ? { partly: c.tools, rest: "not built yet" } : { run_with: null, note: "not built yet: the page itself runs it" });

export function researchTools(k: Kit): void {
  const { tool, api, upper, workbook, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const screenByKey = new Map(SCREENS.map((x) => [x.key, x]));
  const byKey = new Map(OPTIMIZE.map((p) => [p.key, p]));
  const KEYS = OPTIMIZE.map((p) => p.key) as [string, ...string[]];
  const TAKERS = subjectTakers(OPTIMIZE);
  const commonOf = (p: OptimizePage): Common => ({
    frequency: p.defaults.frequency,
    ...(p.defaults.datePreset ? { period: p.defaults.datePreset } : {}),
    ...(p.defaults.targetReturn != null ? { target_return_pct: +(p.defaults.targetReturn * 100).toPrecision(6) } : {}),
  });

  tool("research_pages", {
    title: "Research pages",
    description: [
      "The Research hub's pages (the optimizers, screeners and evaluators), and what each does through this connector. Without `page`: every page with its address and its verbs (screen = which names meet a condition now, optimize = which configuration was best on a name's own past, evaluate = how one configuration did), each verb with the tool that runs it or a note that it isn't built yet.",
      "With `page`: what that page's Optimize sweeps and its own settings for research_optimize, what one configuration of its Screen is with its settings for research_screen, and its Evaluate (the same configuration's record) for research_evaluate, each with its default (the page's own) and its choices. Read a page here before running it with settings other than its defaults.",
      "A run reads names each on their own; where a page also takes `pairs` (each a price ratio, A/B) or the names as one basket (`as_basket`), its `also_takes` says what each runs on, and the list names those pages.",
    ].join(" "),
    inputSchema: { page: z.string().max(40).optional() },
    annotations: { ...READ_ONLY, title: "Research pages" },
  }, (async (a: { page?: string }) => {
    const want = a.page?.trim().toLowerCase();
    if (!want) {
      return {
        pages: Object.entries(HUB).map(([key, p]) => ({
          page: key, name: p.label, at: HUB_AT.get(key) ?? null,
          ...Object.fromEntries(VERBS.filter((v) => p[v]).map((v) => [v, verbOut(p[v]!)])),
        })),
        optimize_runs_on: KEYS, screen_runs_on: SCREENS.map((x) => x.key),
        // Beside names each on their own: the pages whose runs take `pairs`, or the names as one basket (`as_basket`).
        pairs_run_on: [...new Set([TAKERS, subjectTakers(SCREENS), subjectTakers(EVALUATE)].flatMap((t) => t.pairs))], baskets_run_on: [...new Set([TAKERS, subjectTakers(SCREENS), subjectTakers(EVALUATE)].flatMap((t) => t.basket))],
        note: "research_pages with `page` lists a page's settings",
      };
    }
    // By its key, by a tab's key (a hub page with more than one screen), or by its name as the hub shows it.
    const key = HUB[want] ? want : screenByKey.get(want)?.hub ?? Object.entries(HUB).find(([, p]) => p.label.toLowerCase() === want)?.[0];
    if (!key) throw new Error(`no Research page "${a.page}": research_pages without a page lists them`);
    const hub = HUB[key], p = byKey.get(key), sc = screenByKey.get(key), tabs = SCREENS.filter((x) => x.hub === key);
    // The page's Evaluate, or a tab's (the Valuation Screener's is its Attribution tab's study): named by its own `page`.
    const ev = EVALUATE.find((x) => x.key === key) ?? EVALUATE.find((x) => tabs.some((t) => t.key === x.key));
    const settingsOf = (x: { settings: z.ZodObject<z.ZodRawShape>; doc: Record<string, string> }) =>
      Object.fromEntries(Object.entries(x.settings.shape).map(([name, schema]) => [name, { ...settingOf(schema as z.ZodTypeAny), what: x.doc[name] }]));
    const head = {
      page: key, name: hub.label, at: HUB_AT.get(key) ?? null, ...Object.fromEntries(VERBS.filter((v) => hub[v]).map((v) => [v, verbOut(hub[v]!)])),
      // Screen: one configuration, and the names firing it now.
      ...(sc ? { screen: { run_with: "research_screen", save_nightly_with: "save_research_screen", ...(tabs.length ? { page: sc.key } : {}), what: sc.what, every_run: screenEveryRun(sc), ...subjectsOffered(sc.subjects), settings: settingsOf(sc), not_offered: sc.notOffered } } : {}),
      // Evaluate: the same configuration's record, signal by signal.
      ...(ev ? { evaluate: { run_with: "research_evaluate", ...(ev.key !== key ? { page: ev.key } : {}), what: ev.what, every_run: evaluateEveryRun(ev), ...subjectsOffered(ev.subjects), settings: settingsOf(evaluateSettings(ev)), not_offered: ev.notOffered } } : {}),
      // The page's other tabs that screen: each is its own `page` for research_screen.
      ...(tabs.length ? { screen_tabs: tabs.map((t) => ({ page: t.key, name: t.title, run_with: "research_screen", save_nightly_with: "save_research_screen", what: t.what, every_run: screenEveryRun(t), settings: settingsOf(t), not_offered: t.notOffered })) } : {}),
    };
    if (!p) return { ...head, note: hub.optimize ? "no tool runs this page's Optimize yet" : "this page has no Optimize: what it has is listed above" };
    return {
      ...head, optimize: {
        run_with: "research_optimize", sweeps: p.sweeps,
        every_run: {
          ...commonOf(p), frequencies: p.frequencies ?? FREQUENCIES,
          ...(p.defaults.datePreset ? { periods: RESEARCH_PERIODS } : { period: `none: ${p.noPeriod}` }),
          ...(p.hourlyNoPeriod ? { period_on_hourly_bars: `none: ${p.hourlyNoPeriod}` } : {}),
          ...(p.defaults.targetReturn != null ? {} : { target_return_pct: `none: ${p.noTarget}` }),
        },
        ...subjectsOffered(p.subjects),
        settings: settingsOf(p),
        not_offered: p.notOffered ?? "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
      },
    };
  }));

  tool("research_optimize", {
    title: "Research: optimize",
    description: [
      "A Research page's Optimize run on names given, by the page's own code: every configuration the page sweeps over each name's own history, and what followed. research_pages says what each `page` sweeps and lists its `settings`; anything left out is the page's own default.",
      "Most pages read signals against a target: each name's best configurations by the page's 0–100 score, each with its sides (a cross up and down, a buy and a sell): signals, and at the score's best horizon the share that reached the target at any point, the average and median return to its end and the share that went the side's way (`horizons: true`: every horizon). Returns are in percent. `reads` is the way a side is read: `sell` means its target is a fall. Some answer differently: dualma is a trade backtest, combo reads a trigger with and without filters, maslope is an event study, range lists indicator ranges, pairopt reads pairs, autotl trendline crosses, pca the whole group. `now` is where the name stands today.",
      "Up to 40 names a call (`tickers`, or a saved `list`); more go through start_job. The best of many configurations is picked after the fact. If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(KEYS), tickers: z.array(z.string()).max(400).optional(), list: z.string().max(120).optional(), ...SUBJECT_IN,
      frequency: z.enum(ASK_FREQUENCIES).optional(), period: z.enum(RESEARCH_PERIODS).optional(), target_return_pct: z.number().min(0.1).max(200).optional(),
      // A list of small objects is Range's `indicators`.
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))).max(12)])).optional(),
      top: z.number().int().min(1).max(20).default(3), horizons: z.boolean().default(false), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Research: optimize" },
  }, (async (a: SubjectArgs & {
    page: string; frequency?: string; period?: string; target_return_pct?: number;
    settings?: Record<string, string | number | boolean | Record<string, string | number | boolean>[]>; top: number; horizons: boolean; fresh: boolean;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Optimize run for "${a.page}": one of ${KEYS.join(", ")}`);
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `${i.path.length ? `${i.path.join(".")}: no field` : "no setting"} ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = p.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    // What the page doesn't have isn't taken and quietly dropped. Hourly bars are a page's own run: taken where its
    // entry lists them.
    if (a.frequency === HOURLY && !p.frequencies?.includes(HOURLY)) throw new Error(`${a.page} takes no hourly bars here: hourly bars run on ${OPTIMIZE.filter((x) => x.frequencies?.includes(HOURLY)).map((x) => x.key).join(", ")}`);
    if (a.frequency === DAILY_ON_HOURLY && !p.frequencies?.includes(DAILY_ON_HOURLY)) throw new Error(`${a.page} has no daily_on_hourly frequency: the daily RSI carried onto hourly bars is ${OPTIMIZE.filter((x) => x.frequencies?.includes(DAILY_ON_HOURLY)).map((x) => x.key).join(", ")}'s`);
    // The projected bars are a page's own run: taken where its entry lists them.
    if (a.frequency && !(p.frequencies ?? FREQUENCIES).includes(a.frequency) && (PROJECTED as readonly string[]).includes(a.frequency)) throw new Error(`${a.page} doesn't take ${a.frequency} here: ${(p.frequencies ?? FREQUENCIES).join(", ")} (the projected bars run on ${OPTIMIZE.filter((x) => x.frequencies?.includes(a.frequency!)).map((x) => x.key).join(", ")})`);
    if (a.frequency && p.frequencies && !p.frequencies.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${p.frequencies.join(" and ")}`);
    if (a.period && !p.defaults.datePreset) throw new Error(`${a.page} takes no period: ${p.noPeriod}`);
    if (a.period && isHourlyAsk(a.frequency) && p.hourlyNoPeriod) throw new Error(`${a.page} takes no period on hourly bars: ${p.hourlyNoPeriod}`);
    if (a.target_return_pct != null && p.defaults.targetReturn == null) throw new Error(`${a.page} takes no target return: ${p.noTarget}`);
    const D = commonOf(p);
    const c: Common = { frequency: a.frequency ?? D.frequency, ...(D.period ? { period: a.period ?? D.period } : {}), ...(D.target_return_pct != null ? { target_return_pct: a.target_return_pct ?? D.target_return_pct } : {}) };
    // Names each on their own, pairs, or the names as one basket (./researchSubject).
    const { subject, names } = await readSubject(k, a, a.page, p.subjects, TAKERS, 40, ctx);
    // Hourly bars: single names on the price (./researchInput), and what the page offers there but doesn't read.
    const noHourly = hourlyRefusal(c.frequency, subject.kind, s) ?? (isHourlyAsk(c.frequency) ? p.refuseHourly?.(s) : undefined)
      ?? hourlyCapRefusal(c.frequency, names.length, !p.hourlyAnyNames);
    if (noHourly) throw new Error(`${a.page}: ${noHourly}`);
    const noSubject = subjectRefusal(p.subjects, subject, c, s, a.settings) ?? subjectPeriodRefusal(p.subjects, subject, a.period);
    if (noSubject) throw new Error(`${a.page}: ${noSubject}`);
    Object.assign(s, subjectSettled(p.subjects, subject, s));
    const noNames = p.refuse?.(s, names);
    if (noNames) throw new Error(`${a.page}: ${noNames}`);
    const book = subject.kind === "names" ? new Map((await workbook(api)).map((n) => [upper(n.ticker), n])) : new Map<string, { ticker: string; name?: string }>();
    // The page's run list: a workbook name with its classification where the run reads it, any other by its symbol;
    // a pair by its label with its legs, a basket as one row.
    const metas: Meta[] = subjectMetas(subject) ?? names.map((t) => (p.classified ? (book.get(t) as Meta | undefined) ?? { ticker: t, name: t } : { ticker: t, name: book.get(t)?.name ?? t }));
    const t = await tryRun(p.kindOf?.(s) ?? p.kind, { ...p.spec(c, s, subject), list: metas, ...(c.period ? { datePreset: c.period } : {}), top: a.top }, a.fresh, ctx);
    // A page whose hourly run applies no date range reads none there, whatever the spec carries.
    const hourlyAll = isHourlyAsk(c.frequency) && !!p.hourlyNoPeriod;
    const asked = { page: p.key, ...subjectAsked(subject, names), ...c, ...subjectPeriod(p.subjects, subject), ...(hourlyAll ? { period: `none: ${p.hourlyNoPeriod}` } : {}), ...p.asked(s) };
    if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_optimize again with the same arguments to read it (or start_job, which waits)" };
    const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
    const done = rows.filter((r) => !r.none);
    const side = (x: Row) => sideOut(x, a.horizons);
    return {
      asked, ...subjectNote(subject), ...(isHourlyAsk(c.frequency) ? { hourly: p.hourlyNote?.[c.frequency] ?? HOURLY_NOTE } : {}), ...priceSeriesNote(p.key, s), data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => ({ ticker: r.ticker, bars: r.bars, from: r.from, to: r.to, ...(r.swept != null ? { configurations_swept: r.swept } : {}), ...p.row(r, side, { horizons: a.horizons }) })),
      // A name the page skips: with the page's reason where it gives one, else too little history or no prices.
      ...(rows.some((r) => r.none && !r.why) ? { too_little_history: rows.filter((r) => r.none && !r.why).map((r) => r.ticker) } : {}),
      ...(rows.some((r) => r.none && r.why) ? { skipped: rows.filter((r) => r.none && r.why).map((r) => ({ ticker: r.ticker, why: r.why })) } : {}),
      // Asked for the relative basis, but the name has no peer group in the workbook: its returns are its own.
      ...(done.some((r) => r.peers === false) ? { no_peer_group: done.filter((r) => r.peers === false).map((r) => r.ticker) } : {}),
      ...(p.summary && (t.data as { summary?: Row })?.summary ? p.summary((t.data as { summary: Row }).summary, s) : {}),
      ...(rows.length && !done.length && subject.kind === "pairs" ? { note_on_names: "no pair asked for has a year of days on which both legs have a price" }
        : rows.length && !done.length && subject.kind === "basket" ? { note_on_names: "the basket has under a year of bars" }
        : rows.length && !done.length && isHourlyAsk(c.frequency) ? { note_on_names: p.hourlySkipped ?? (hourlyAll ? HOURLY_SKIPPED_ALL : HOURLY_SKIPPED) }
        : rows.length && !done.length && p.allSkipped?.(s) ? { note_on_names: p.allSkipped(s) } : {}),
      caution: p.caution ?? RESEARCH_CAUTION,
    };
  }));

  // Screen: which names fire one configuration now (./researchScreen.ts).
  researchScreenTool(k);
  researchEvaluateTool(k);
}
