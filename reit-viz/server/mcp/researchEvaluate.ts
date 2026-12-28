// B3: a Research page's Evaluate through the connector. One configuration's record on each name given, signal by
// signal: the page's own Evaluate handler, moved out of its component into a module the page calls too, run in the
// screens' worker (server/alerts/research.ts, kinds `research-…-evaluate`) through a try, so nothing is saved.
//
// One tool for every page: a page joins with one entry in EVALUATE. Its configuration is the one its Screen takes
// (server/mcp/researchScreen.ts SCREENS: the same settings, the same name), so "screen this", "evaluate this" and
// "save this" speak of one thing. What an Evaluate adds is how each signal is traded: the side, the target and the
// wait after a signal, each the page's own unless given.
import { z } from "zod";
import { MA_CROSS_DEFAULTS, MA_CROSS_EVAL_DEFAULTS, MA_CROSS_PRESETS } from "@/lib/maCrossDefaults";
import { MA_SUBJECTS, maConfigEval, maMetricOf, maSharedState } from "./maCrossSettings";
import { DUAL_MA_FREQUENCY } from "@/lib/dualMaDefaults";
import { MA_SLOPE_DEFAULTS } from "@/lib/maSlopeDefaults";
import { BAR_UNIT, GAP_DEFAULT_SETTINGS, GAP_DEFAULT_VIEW, GAP_HORIZONS, GAP_RANGE_KEYS, parseGapEdges } from "@/lib/gapAnalysisDefaults";
import { RSI_EVAL_DEFAULTS, RSI_REGIME_DEFAULTS } from "@/lib/rsiRegimeDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_EVAL_DEFAULTS, slowStochFreqKey } from "@/lib/slowStochDefaults";
import { TVA_DEFAULTS, TVA_EVAL_DEFAULTS, tvaResample } from "@/lib/tvaDefaults";
import { OSCILLATORS_DEFAULTS, OSC_EVAL_DEFAULTS, oscFreqKey } from "@/lib/oscillatorsDefaults";
import { ROC_DEFAULTS, ROC_EVAL_DEFAULTS, rocTimeframe } from "@/lib/rocDefaults";
import { HARSI_DEFAULTS, HARSI_EVAL_DEFAULTS, harsiResample } from "@/lib/harsiDefaults";
import { ZSCORE_DEFAULTS, Z_EVAL_DEFAULTS, Z_SCREEN_DEFAULTS, zFreqKey } from "@/lib/zscoreDefaults";
import { MOMENTUM_DEFAULTS, MOM_SCREEN_DEFAULTS, momFreqKey } from "@/lib/momentumDefaults";
import { COMBO_DEFAULTS, COMBO_SCREEN_DEFAULTS } from "@/lib/comboDefaults";
import { ATTR_FIELDS, ATTR_PRESETS, ATTR_SCREEN_DEFAULTS, ATTR_STATES, ATTR_STATE_LABELS, ATTR_STUDY_DEFAULTS, type AttrClause, type AttrCondition } from "@/lib/attributionScreenDefaults";
import { tryKit, type Kit } from "./siteTools";
import { DAILY_ON_HOURLY, HOURLY, HOURLY_NOTE, MA_SLOPE_HOURLY_NOTE, hourlyCapRefusal, hourlyRefusal, isHourlyAsk, metricOf, optimizerSubjects, priceSeriesNote, priceSeriesSpec } from "./researchInput";
import { SUBJECT_IN, readSubject, subjectAsked, subjectCount, subjectMetas, subjectNote, subjectPeriod, subjectPeriodRefusal, subjectRefusal, subjectSettled, subjectTakers, type SubjectArgs, type SubjectsTaken } from "./researchSubject";
import { SCREENS, slopeHorizonBars, slopeScanSettings, type ScreenAsk, type ScreenPage } from "./researchScreen";

type Row = Record<string, any>;
type Ctx = NonNullable<Parameters<Kit["tickersOf"]>[2]>;
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
/** The bars a call can ask for: the three every page reads, and the two projected ones a page's Screen entry lists when its runs take them. */
const PROJECTED = ["weekly_on_daily", "monthly_on_daily"] as const;
const ASK_FREQUENCIES = [...FREQUENCIES, ...PROJECTED, HOURLY, DAILY_ON_HOURLY] as const;
const PERIODS = MA_CROSS_PRESETS;
/** Every date range a page offers: the optimizers' own, and the scanner pages' (a page's Screen entry says which). */
const ALL_PERIODS = [...new Set<string>([...PERIODS, ...SCREENS.flatMap((x) => [...(x.periods ?? [])])])] as [string, ...string[]];
const SIDES = ["long", "short"] as const;

/** What every Evaluate is asked beside its configuration. */
export interface EvaluateAsk { frequency: string; period: string; side: "long" | "short"; targetPct: number; minHold: number }

export interface EvaluatePage {
  /** The page's key in the Research hub (lib/researchRegistry). */
  key: string;
  /** The research run in the screens' worker. */
  kind: string;
  what: string;
  /** What the page's Evaluate tab opens on: the bars, the date range, the side, the target (percent) and the wait. */
  defaults: { frequency: string; datePreset: string; side: "long" | "short"; targetPct: number; minHold: number };
  /** The page's own state for the run, from what was asked. */
  settings(c: EvaluateAsk, s: Row): Row;
  /** The page's Evaluate runs hourly bars (./researchInput HOURLY), which its Screen doesn't: single names, on the price. */
  hourly?: true;
  /** Why the page's Evaluate takes no hourly bars, where its Optimize does. */
  noHourly?: string;
  /** The page's hourly run takes any number of names (else HOURLY_MAX_NAMES, the optimizer pages' cap). */
  hourlyAnyNames?: true;
  /** What hourly bars are on this page, where it isn't HOURLY_NOTE. */
  hourlyNote?: string;
  /** Pairs, or the names as one basket, where the page's Evaluate takes them (./researchSubject): each with what it
   *  doesn't go with. The run gets a pair as its row (pairA, pairB) and a basket as `combinedBasket`. */
  subjects?: SubjectsTaken<EvaluateAsk>;
  /** Settings of the page's Screen its Evaluate doesn't read, each with why: refused when given, and not listed. */
  screenOnly?: Record<string, string>;
  /** The page's Evaluate is a backtest, trade by trade: it has no side, target or wait of its own, and the answer is
   *  its statistics and its trades. Why, for the refusal. */
  trades?: string;
  /** The page's Evaluate is an event study: what followed each of the configuration's events against what followed
   *  every bar, at each horizon and on each side at once. No side, target, wait or date range; the answer is the
   *  study. Why, for the refusal. Its `settings` answer the run's whole spec but the names. */
  study?: string;
  /** The page's Evaluate is its Run's own table: every setup that qualified on each name, each with its record. The
   *  run is the one its Screen builds its library with (the Screen entry's `library`), asked for whole. No side,
   *  target, wait or date range. Why, for the refusal. */
  table?: string;
  /** The page's Evaluate is a view of its own on one name (a table the page opens for a name), not a record of
   *  signals: no side, target or wait. `why` for the refusal, `spec` the run's whole spec, `row` a name's answer
   *  from the run's row, `caution` what to know of it. */
  detail?: {
    why: string;
    spec(x: { c: EvaluateAsk; s: Row; metas: { ticker: string; name: string }[]; screenAsk: ScreenAsk; sc: ScreenPage }): Row;
    row(r: Row, a: { signals: number }): Row;
    /** What the run says of the names as a whole (a pooled study), beside its rows. */
    summary?(data: Row, a: { signals: number }): Row;
    caution: string;
  };
  /** The page's Evaluate has settings of its own, not its Screen's (Gap Analysis is a page of its own beside the
   *  Open gaps screen): read in place of the Screen entry's. */
  own?: Pick<ScreenPage, "settings" | "doc" | "asked"> & Partial<Pick<ScreenPage, "refuse" | "refuseAsk" | "prepare" | "frequencies" | "periods" | "noPeriod">>;
  notOffered: string;
}

/** The configuration a page's Evaluate reads is its Screen's: one entry there, read here. */
const screenOf = (key: string): ScreenPage => {
  const p = SCREENS.find((x) => x.key === key);
  if (!p) throw new Error(`no Screen entry for ${key}`);
  return p;
};

const NOT_OFFERED = "pairs, a combined basket, a metric as the input series, the projected frequencies (W/D, M/D) and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those";

/** The Attribution tab's Screen entry: its study reads the same settings, and some of its own. */
const VALATTR = SCREENS.find((x) => x.key === "valattr")!;
/** A study's clause as the tool takes it: a field, >= or <=, and a number. */
export function attrClauseOf(text: string): AttrClause | null {
  const m = /^\s*([A-Za-z]+)\s*(>=|<=)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  const field = m && ATTR_FIELDS.find((f) => f.key === m[1])?.key;
  return m && field ? { field, op: m[2] === ">=" ? "gte" : "lte", value: Number(m[3]) } : null;
}
/** A condition built by hand (states, clauses or both) is the study's, in place of the preset's. */
const attrCustom = (s: Row): boolean => (s.states as string[]).length > 0 || (s.clauses as string[]).length > 0;
const attrCondOf = (s: Row): AttrCondition => (attrCustom(s)
  ? { states: s.states, clauses: (s.clauses as string[]).map((x) => attrClauseOf(x)!) }
  : ATTR_PRESETS.find((p) => p.key === s.preset)!.cond);
/** A breakdown row's figures at the horizon and measure asked for. */
const attrLite = (x: Row | null | undefined): Row => (x ? { with_a_return: x.n, avg_pct: sig(x.mean, 3), median_pct: sig(x.median, 3), positive_pct: sig(x.hit, 3) } : { with_a_return: 0 });

export const EVALUATE: EvaluatePage[] = [
  {
    key: "rsi", kind: "research-rsi-evaluate",
    what: "RSI Regime's Evaluate: every time one signal of one RSI configuration fired on a name, and what the price did after each.",
    defaults: { frequency: RSI_REGIME_DEFAULTS.frequency, datePreset: RSI_REGIME_DEFAULTS.datePreset, side: RSI_EVAL_DEFAULTS.side, targetPct: RSI_REGIME_DEFAULTS.targetReturn * 100, minHold: RSI_EVAL_DEFAULTS.minHold },
    // pages/RSIRegimeOptimizer.tsx handleEvaluate (lib/rsiRegimeEvaluate rsiEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, evalSignalMode: s.signal, evalRsiPeriod: s.rsi_period, evalOsLevel: s.oversold, evalObLevel: s.overbought, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold,
      inputMetric: metricOf(s) }),
    subjects: optimizerSubjects(),
    notOffered: "hourly bars, H and D/H (on them the page's Evaluate reads the daily RSI on daily bars: research_optimize takes them), a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
    // lib/rsiRegimeEvaluate rsiEvaluateRun has no hourly run: on H or D/H it reads the daily RSI on daily bars.
    noHourly: "on its hourly frequencies the page's Evaluate reads the daily RSI on daily bars (it has no hourly run): research_optimize runs H and D/H",
  },
  {
    key: "slowstoch", kind: "research-slow-stoch-evaluate",
    what: "Slow Stochastic's Evaluate: every time one signal of one configuration fired on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: SLOW_STOCH_DEFAULTS.frequency, datePreset: SLOW_STOCH_DEFAULTS.datePreset, side: SLOW_STOCH_EVAL_DEFAULTS.side, targetPct: SLOW_STOCH_DEFAULTS.targetReturn * 100, minHold: SLOW_STOCH_DEFAULTS.minHold },
    // pages/SlowStochOptimizer.tsx handleEvaluate (lib/slowStochEvaluate slowStochEvaluateRun): the Evaluate tab's state.
    hourly: true,
    settings: (c, s) => ({ freqKey: slowStochFreqKey(c.frequency), hourlyRun: c.frequency === HOURLY, stochCloseOnly: s.close_only, evalSignalKind: s.signal, evalKLength: s.k_length, evalSmoothK: s.smooth_k, evalSmoothD: s.smooth_d,
      evalOBThr: s.overbought, evalOSThr: s.oversold, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, inputMetric: metricOf(s) }),
    subjects: optimizerSubjects({ basketDaily: true }),
    notOffered: "a weighted or rebalanced basket, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "tva", kind: "research-tva-evaluate",
    what: "TVA's Evaluate: every time one signal of one Trend / Volume / Amplitude configuration fired on a name on the side asked for, and what the price did after each. Weekly and monthly signals are scored on the name's daily closes, as the page scores them.",
    defaults: { frequency: TVA_DEFAULTS.frequency, datePreset: TVA_DEFAULTS.datePreset, side: TVA_EVAL_DEFAULTS.side, targetPct: TVA_DEFAULTS.targetReturn * 100, minHold: TVA_EVAL_DEFAULTS.minHold },
    // pages/TVAOptimizer.tsx handleEvaluate (lib/tvaEvaluate tvaEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ resampleMode: tvaResample(c.frequency), signalType: s.signal, length: s.length, smo: s.smoothing, mult: s.multiplier, threshold: s.threshold, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, ...priceSeriesSpec(s) }),
    subjects: optimizerSubjects(),
    notOffered: "the Hit Conditions panel (which readings told the hits from the misses): the page itself has that",
  },
  {
    key: "oscillators", kind: "research-oscillators-evaluate",
    what: "Oscillators' Evaluate: every time one Stochastic or EWO configuration signalled on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: OSCILLATORS_DEFAULTS.frequency, datePreset: OSCILLATORS_DEFAULTS.datePreset, side: OSC_EVAL_DEFAULTS.side, targetPct: OSCILLATORS_DEFAULTS.targetReturn * 100, minHold: OSCILLATORS_DEFAULTS.minHold },
    // pages/Oscillators.tsx runEvaluate (lib/oscillatorsEvaluate oscEvaluateRun): the Evaluate tab's state.
    // On a metric the oscillator is read on closes alone, as the page reads it (`closeOnlyRun`). A pair is the
    // page's Pair mode; its Evaluate has no combined basket.
    hourly: true,
    settings: (c, s) => ({ frequency: c.frequency, ht: oscFreqKey(c.frequency), hourlyRun: c.frequency === HOURLY, closeOnlyRun: s.close_only || !!metricOf(s), runMetric: metricOf(s), subMode: s.family, stochSignalMode: s.stoch_signals, stochK: s.k_period, stochSmoothK: s.smooth_k, stochSmoothD: s.smooth_d,
      stochOS: s.oversold, stochOB: s.overbought, ewoFast: s.ewo_fast, ewoSlow: s.ewo_slow, ewoThreshPct: s.ewo_threshold_pct, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    subjects: { pairs: optimizerSubjects().pairs },
    notOffered: "a combined basket (the page's Evaluate has none), weekly or monthly bars on pairs, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "roc", kind: "research-roc-evaluate",
    what: "ROC's Evaluate: every time one rate-of-change configuration signalled on a name on the side asked for (its bullish signals for long, its bearish ones for short), and what the price did after each.",
    defaults: { frequency: ROC_DEFAULTS.frequency, datePreset: ROC_DEFAULTS.datePreset, side: ROC_EVAL_DEFAULTS.side, targetPct: ROC_DEFAULTS.targetReturn * 100, minHold: ROC_DEFAULTS.minHold },
    // pages/ROCOptimizer.tsx runEvaluate (lib/rocEvaluate rocEvaluateRun): the Evaluate tab's state.
    hourly: true,
    settings: (c, s) => ({ frequency: c.frequency, timeframeMode: rocTimeframe(c.frequency), hourlyRun: c.frequency === HOURLY, signalType: s.signal, period: s.roc_period, slowPeriod: s.slow_period, threshold: s.threshold_pct / 100, slopeLookback: s.slope_lookback,
      evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, inputMetric: metricOf(s) }),
    subjects: optimizerSubjects(),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "harsi", kind: "research-harsi-evaluate",
    what: "HARSI's Evaluate: every time one signal of one Heikin-Ashi RSI configuration fired on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: HARSI_DEFAULTS.frequency, datePreset: HARSI_DEFAULTS.datePreset, side: HARSI_EVAL_DEFAULTS.side, targetPct: HARSI_DEFAULTS.targetReturn * 100, minHold: HARSI_DEFAULTS.minHold },
    // pages/HarsiOptimizer.tsx handleEvaluate (lib/harsiEvaluate harsiEvaluateRun): the Evaluate tab's state. The
    // unsmoothed RSI and the Stochastic fit are the page's own switches, at what the page opens on.
    hourly: true,
    settings: (c, s) => ({ resampleMode: harsiResample(c.frequency), hourlyRun: c.frequency === HOURLY, candleSmoothing: s.candle_smoothing, rsiSmoothed: HARSI_DEFAULTS.rsiSmoothed, stochFit: HARSI_DEFAULTS.stochFit,
      evalSignalKind: s.signal, evalCandleLen: s.candle_length, evalRsiLen: s.rsi_length, evalStochLen: s.stoch_length, evalSmoothK: s.smooth_k, evalSmoothD: s.smooth_d,
      evalObThreshold: s.overbought, evalOsThreshold: s.oversold, evalConfirmation: s.confirmation, evalCompositeLookback: s.lookback, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, inputMetric: metricOf(s) }),
    subjects: optimizerSubjects({ basketDaily: true }),
    notOffered: "the page's unsmoothed RSI and Stochastic fit, a weighted or rebalanced basket, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "z", kind: "research-zscore-evaluate",
    what: "Z-Score's Evaluate: every time a metric's z-score crossed its level on a name, on the side the configuration reads (`signal_side`, or `side`: the same thing), and what the price did after each. The signal is read on the metric, the returns on the price.",
    defaults: { frequency: ZSCORE_DEFAULTS.frequency, datePreset: ZSCORE_DEFAULTS.datePreset, side: Z_SCREEN_DEFAULTS.side, targetPct: ZSCORE_DEFAULTS.targetReturn * 100, minHold: Z_EVAL_DEFAULTS.minHold },
    // pages/ZScoreOptimizer.tsx handleEvaluate (lib/zscoreEvaluate zEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ selectedMetric: s.metric, frequency: c.frequency, freqKey: zFreqKey(c.frequency), transform: s.transform, evalFracDiffD: s.frac_diff_d, evalSignalType: s.signal, evalWindow: s.window,
      evalThreshold: s.level, evalSide: c.side, targetReturn: c.targetPct / 100, evalHold: c.minHold }),
    // A pair and a combined basket are z-scored on their own ratio or index, whatever metric the page holds.
    subjects: optimizerSubjects({ ownSeries: true }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "momentum", kind: "research-momentum-evaluate",
    what: "Momentum's Evaluate: every time one reading (the return, an estimate's revision, or the return's percentile) crossed its level on a name, up for long and down for short (`signal_side`, or `side`: the same thing), and what the price did after each.",
    defaults: { frequency: MOMENTUM_DEFAULTS.frequency, datePreset: MOMENTUM_DEFAULTS.datePreset, side: MOM_SCREEN_DEFAULTS.side, targetPct: MOMENTUM_DEFAULTS.targetReturn * 100, minHold: MOMENTUM_DEFAULTS.minHold },
    // pages/MomentumOptimizer.tsx runEvaluate (lib/momentumEvaluate momEvaluateRun): the Evaluate tab's state. Roll
    // adjust is the app's own switch, at what the page's Screen reads it as.
    settings: (c, s) => ({ frequency: c.frequency, freqKey: momFreqKey(c.frequency), rollAdj: MOMENTUM_DEFAULTS.rollAdjust, signalMode: s.mode, momentumLookback: s.lookback_days, evalThreshold: s.threshold_pct / 100,
      evalRevLookback: s.rev_lookback_days, evalRevMetric: s.rev_metric, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, inputMetric: metricOf(s) }),
    // A pair and a combined basket have no estimate, so no revision to read.
    subjects: optimizerSubjects({ also: (kind, s) => (s.mode === "revision" ? `${kind === "pairs" ? "a pair has" : "a basket has"} no estimate: mode revision reads one (momentum and percentile read the ${kind === "pairs" ? "ratio" : "index"})` : undefined) }),
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "combo", kind: "research-combo-evaluate",
    what: "Combo's Evaluate: every time one trigger fired with its filters holding on a name, traded on the configuration's side (`signal_side`, or `side`: the same thing; left out, a buy trigger is long and a sell trigger short), and what the price did after each.",
    defaults: { frequency: COMBO_DEFAULTS.frequency, datePreset: COMBO_DEFAULTS.datePreset, side: COMBO_SCREEN_DEFAULTS.direction, targetPct: COMBO_DEFAULTS.targetReturn * 100, minHold: COMBO_DEFAULTS.minHold },
    // pages/ComboOptimizer.tsx handleEvaluate (lib/comboEvaluate comboEvaluateRun): the Evaluate tab's state. The
    // running total is read at the page's own Horizon, 3M as the page opens.
    settings: (c, s) => ({ evalTriggerKey: s.trigger, evalFilterKeys: s.filters, evalDirection: c.side, frequency: c.frequency, targetReturn: c.targetPct / 100, minHold: c.minHold, horizon: COMBO_DEFAULTS.horizon, inputMetric: metricOf(s) }),
    subjects: optimizerSubjects(),
    notOffered: "another price series as the input (HL2, OHLC4, Heikin-Ashi, log) and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "macross", kind: "research-ma-cross-evaluate",
    what: "MA Cross's Evaluate, on any of the page's seven signals: every time the configuration turned to `signal_side` (or `side`: the same thing) on a name, and what the price did after each. A fast average crossing a slow one, the price crossing an average, the price moving beyond three averages or the three lining up, a combo's two legs becoming both true (long) or no longer both (short), and the turns of an average's or an indicator's `family` (with all, the three readings' turns together).",
    defaults: { frequency: MA_CROSS_DEFAULTS.frequency, datePreset: MA_CROSS_DEFAULTS.datePreset, side: MA_CROSS_EVAL_DEFAULTS.side, targetPct: MA_CROSS_DEFAULTS.targetReturn * 100, minHold: MA_CROSS_DEFAULTS.minHold },
    // pages/MACrossoverOptimizer.tsx runEvaluate (lib/maCrossEvaluate maCrossEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => {
      const D = MA_CROSS_DEFAULTS;
      return {
        frequency: c.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel, signalType: s.signal, ...maConfigEval(s), ...maSharedState(s),
        evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold, inputMetric: maMetricOf(s),
      };
    },
    subjects: MA_SUBJECTS,
    screenOnly: { cross: "an Evaluate reads every crossing; fresh or standing is the Screen's question" },
    notOffered: "returns relative to peers, a weighted or rebalanced basket, weekly or monthly bars on pairs, another price series (the open, a high) as the input and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those",
  },
  {
    key: "dualma", kind: "research-dual-ma-evaluate",
    what: "Dual MA's Evaluate: one configuration's backtest on a name, trade by trade: its statistics (trades, win rate, average trade, profit factor, total and annual return, volatility, Sharpe, the deepest drawdown, time in the market, and buy and hold beside them) and each trade's side, entry, exit, bars and return.",
    defaults: { frequency: DUAL_MA_FREQUENCY, datePreset: "", side: "long", targetPct: 0, minHold: 0 },
    // pages/DualMAOptimizer.tsx handleEvaluate (lib/dualMaEvaluate dualMaEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, biasMAType: s.bias_type, biasLen: s.bias_length, triggerMAType: s.trigger_type, triggerLen: s.trigger_length, slopeMethod: s.slope, slopeLookback: s.slope_lookback,
      slopeMinPct: s.slope_min_pct / 100, allowShort: s.allow_short, inputMetric: metricOf(s), ...priceSeriesSpec(s) }),
    // The page's Evaluate has a combined basket and no pair.
    subjects: { basket: optimizerSubjects().basket },
    trades: "Dual MA's Evaluate is a backtest of the configuration's own entries and exits: longs, and shorts where allow_short is on",
    notOffered: "pairs (the page's Evaluate has none) and the equity curve: the page itself has those",
  },
  {
    key: "maslope", kind: "research-ma-slope-evaluate",
    what: "MA Slope's Evaluate, the Deep Dive's panel for one configuration (one average type and length, with the page's detection settings): the turns in the average's slope on each name. First the configuration as the deep dive ranks it: the side its edge is on, the edge at `horizon` (the mean return after its turns against the mean over every bar), its t, and the holdout's verdict when one is kept. Then each side (turns up, turns down, and the curvature's when `curvature` is on) with its table at every horizon and its turns, newest first, each with the slope at the turn and the return to each horizon. Then the conditioners: what else was true at a turn (the trend, RSI, volatility, how stretched the price was), and whether the turns with it did better.",
    defaults: { frequency: MA_SLOPE_DEFAULTS.freq, datePreset: "", side: "long", targetPct: 0, minHold: 0 },
    // pages/MaSlope.tsx runDeepDive on a grid of the one configuration (lib/maSlopeSweep deepDiveGrid), then the
    // panel's own pieces (lib/maSlopeEvaluate). On the price, as the Screen's configuration is.
    settings: (c, s) => {
      const scan = slopeScanSettings(s);
      return {
        freq: c.frequency, metric: "close", primaryH: slopeHorizonBars(c.frequency, s.horizon),
        settings: { ddTypes: [scan.fixedType.toUpperCase()], ddPeriods: [scan.fixedPeriod], det: scan.det, minEvents: scan.minEvents, holdoutPct: scan.holdoutPct },
      };
    },
    screenOnly: { fresh_bars: "an Evaluate reads every turn; how recent the newest one is, is the Screen's question" },
    study: "MA Slope's Evaluate is an event study: what followed each turn against what followed every bar, at every horizon and on both sides at once",
    // The Deep Dive on hourly bars, which the page's loader reads (lib/maSlopeData).
    hourly: true,
    hourlyNote: MA_SLOPE_HOURLY_NOTE,
    hourlyAnyNames: true,
    notOffered: "pairs, a metric in place of the price, the average-path and distribution charts and the as-of replay: the page itself has those",
  },
  {
    // The run is the Screen entry's `library` (research-universal-sweep), asked for whole.
    key: "universal", kind: "research-universal-sweep",
    what: "The Universal Hit-Rate screener's own table on single names: every enabled signal, at each of its settings and on each side, backtested over each name's own history, and the setups that qualified (a hit rate at `horizon` over `hit_rate_pct`, with enough signals and enough a year). For each name: its qualified setups in the page's opening order (hit rate, highest first), each with its signals, how many a year, the hit and win rates, average and median return and t at the horizon, the first and last signal, whether it is firing now, every other horizon, and the latest signals its record counts (one inside another's cooldown isn't counted, so the last signal can be newer). `signals` is the most setups shown a name. The sweep can take minutes.",
    defaults: { frequency: "daily", datePreset: "", side: "long", targetPct: 0, minHold: 0 },
    settings: () => ({}),
    table: "Universal Hit-Rate's Evaluate is its Run's table: every signal at each of its settings and on both sides, at the page's own target (settings.target_pct) and horizon, over each name's whole history",
    notOffered: "pairs and the cointegration pair list, a metric as the technical signals' source, another metric for the valuation z-score, an as-of day and the table's column filters: the page itself has those",
  },
  {
    key: "scanner", kind: "research-scanner-evaluate",
    what: "The Reversion Scanner's Signal Analyzer for a name (the page's drill-down): its four readings (the price's z-score, its distance from the 200-day average, RSI 14, its percentile; on weekly bars the 12-week z-score and the 40-week average), each with every bucket of its own history: the days in it, the average return after it and the share of those days that moved back toward the middle, at each horizon (5, 10, 20 and 60 days; 1, 2, 4 and 12 weeks), the prices the bucket maps to today, and a quality score. `bucket_now` is the bucket today's reading is in; `best_now` is the reading whose bucket has the strongest record, with the move it was followed by. `signals: 0` keeps each reading's bucket now alone.",
    defaults: { frequency: screenOf("scanner").defaults.frequency, datePreset: "", side: "long", targetPct: 0, minHold: 0 },
    settings: () => ({}),
    screenOnly: {
      mode: "the analyzer here is a single name's; a pair's is the page's own", min_n: "every bucket is listed with its days; the fewest a bucket needs is the Screen's rule",
      pair_min_samples: "the pair rule is the Screen's", pair_min_worked_pct: "the pair rule is the Screen's", pair_min_move_pct: "the pair rule is the Screen's", pair_top: "the pair rule is the Screen's",
    },
    detail: {
      why: "the Signal Analyzer reads each bucket of a name's own history, both ways and at fixed horizons",
      // pages/Scanner.tsx SingleSignalAnalyzer: the scan's own prices and lib/scannerEngine analyzeTicker on the bars asked for.
      spec: ({ c, metas }) => ({ list: metas, bars: c.frequency }),
      row: (r, a) => ({
        bars: r.n, from: r.from, to: r.to, price: sig(r.price, 6), half_life_days: sig(r.halfLife, 3),
        best_now: r.best ? {
          reading: r.best.label, value: r.best.shown, bucket: r.best.bucket, side: r.best.direction, days_in_bucket: r.best.n, quality: sig(r.best.quality, 3),
          expected_move_pct: sig(r.best.expectedMove, 3), over: r.over, expected_price: sig(r.best.expectedPrice, 5), why: r.best.rationale,
        } : null,
        readings: (r.signals as Row[]).map((x) => ({
          reading: x.label, now: x.shown, bucket_now: x.active >= 0 ? x.buckets[x.active].label : null,
          // `signals: 0`: the bucket today's reading is in, alone.
          buckets: (x.buckets as Row[]).map((b, i) => ({ b, i })).filter(({ i }) => a.signals > 0 || i === x.active).map(({ b, i }) => ({
            bucket: b.label, days: b.n, ...(i === x.active ? { now: true } : {}),
            after: Object.fromEntries((b.fwd as Row[]).map((f) => [f.h, { avg_pct: sig(f.avg, 3), reverted_pct: sig(f.hit, 3) }])),
            ...(b.priceLow != null && b.priceHigh != null ? { price_range: [sig(b.priceLow, 5), sig(b.priceHigh, 5)] } : {}), quality: sig(b.quality, 3),
          })),
        })),
      }),
      caution: "History only, on each name's own past: buckets with few days prove little (the page greys those under 20), nearby days share most of their forward window, and the best of four readings is picked after the fact. The page's own note: replayed from 2013 on today's names, these rankings and labels showed no edge over the next 20 days.",
    },
    notOffered: "a pair's analyzer, a metric in place of the price and the as-of replay: the page itself has those",
  },
  {
    key: "fib", kind: "research-fib-evaluate",
    what: "The Fibonacci page's ladder for a name (its expanded row): the swing (its high and low over `lookback_bars`, and which came last) and every Fibonacci level of it, the highest price first: the level's price, how far the price is from it (above is positive), how often the price touched it, the share of touches that bounced, the average bounce, the share that held, the last touch, and its score. `nearest` marks the level nearest the price among the kind asked for (`levels`). `signals: 0` keeps the nearest level alone.",
    defaults: { frequency: screenOf("fib").defaults.frequency, datePreset: screenOf("fib").defaults.datePreset, side: "long", targetPct: 0, minHold: 0 },
    settings: () => ({}),
    screenOnly: {
      within_pct: "the ladder lists every level, however far; how near the nearest has to be is the Screen's question", min_touches: "the ladder lists every level; a floor on touches is the Screen's question",
      only_recent_bounces: "the ladder lists every level; keeping only recent bounces is the Screen's question",
    },
    detail: {
      why: "the ladder is each level's own record of touches, bounces and holds",
      // The spec the page's "Alert me" saves (the Screen entry's own builder): the names, the bars, the range and the swing's settings.
      spec: ({ s, metas, screenAsk, sc }) => sc.spec(screenAsk, s, metas),
      row: (r, a) => ({
        price: sig(r.price, 6),
        swing: { direction: r.swingDirection, high: sig(r.swingHigh, 6), high_on: r.swingHighDate, low: sig(r.swingLow, 6), low_on: r.swingLowDate },
        // `signals: 0`: the nearest level, alone.
        levels: (r.levels as Row[]).filter((l) => a.signals > 0 || l.nearest).map((l) => ({
          level: `${sig(l.ratio * 100, 4)}% ${l.kind}`, price: sig(l.price, 6), price_vs_level_pct: sig(l.distancePct, 3), ...(l.nearest ? { nearest: true } : {}), touches: l.touchCount,
          bounced_pct: sig(l.bounceReverseRate == null ? null : l.bounceReverseRate * 100, 3), avg_bounce_pct: sig(l.avgBounceMagnitudePct, 3), held_pct: sig(l.holdRate == null ? null : l.holdRate * 100, 3),
          last_touch: l.lastTouchDate, ...(l.recentBounce ? { bounced_on: l.recentBounceDate } : {}), score: sig(l.compositeScore, 3),
        })),
      }),
      caution: "A level's record is a handful of touches on one swing: with few touches a share is an anecdote, and the swing itself moves when the window does.",
    },
    notOffered: "pairs (the ratio's levels), a metric in place of the price and the as-of replay: the page itself has those",
  },
  {
    // Gap Analysis is a page of its own beside the Open gaps screen (the hub's Screen): its settings are its own.
    key: "gapfill", kind: "research-gap-evaluate",
    what: "Gap Analysis on the names given, pooled and name by name: every price gap in the period (an `open` gap is an open beyond the prior close; a `full` gap a bar wholly beyond the prior bar) and whether and how fast the price came back to fill it. Pooled: how many gaps, the share ever filled, filled on the gap bar, and filled within each horizon (of the gaps old enough to say), the median bars to a fill and the gaps still open, for all gaps and for gaps up and down; the same by year, by gap size, and by what was true before the gap (the conditions, each bucket's fill rate at `horizon` against the baseline). Each name: its own counts and rates, its open gaps and the nearest one, and its gaps newest first (`signals` the most shown).",
    defaults: { frequency: GAP_DEFAULT_SETTINGS.freq, datePreset: GAP_DEFAULT_SETTINGS.datePreset, side: "long", targetPct: 0, minHold: 0 },
    settings: () => ({}),
    own: {
      frequencies: ["daily", "weekly", "monthly"], periods: GAP_RANGE_KEYS,
      settings: z.object({
        gap: z.enum(["open", "full"]).default(GAP_DEFAULT_SETTINGS.type),
        min_gap_pct: z.number().min(0).max(50).default(GAP_DEFAULT_SETTINGS.minPct),
        min_gap_atr: z.number().min(0).max(20).default(GAP_DEFAULT_SETTINGS.minAtr),
        benchmark: z.string().max(12).default(GAP_DEFAULT_SETTINGS.bench),
        direction: z.enum(["both", "up", "down"]).default(GAP_DEFAULT_VIEW.dir),
        earnings: z.enum(["all", "only", "exclude"]).default(GAP_DEFAULT_VIEW.earnings),
        size_unit: z.enum(["pct", "atr"]).default(GAP_DEFAULT_VIEW.unit),
        size_edges: z.string().min(1).max(80).default("default"),
        horizon: z.number().int().min(1).max(4).default(GAP_DEFAULT_VIEW.hIdx + 1),
        split_by_direction: z.boolean().default(GAP_DEFAULT_VIEW.splitDir),
      }).strict(),
      doc: {
        gap: "open (the open against the prior close; the gap bar itself can fill it) or full (the whole bar beyond the prior bar; only a later bar can fill it)",
        min_gap_pct: "the smallest gap counted, in percent (0 = any)",
        min_gap_atr: "the smallest gap counted, in ATR(14) units (0 = off)",
        benchmark: "the symbol whose own gap that bar the 'benchmark gapped' condition reads; empty for none",
        direction: "the gaps the tables read: both, up or down",
        earnings: "all gaps, only gaps on an earnings date, or all but those",
        size_unit: "what the size buckets are in: pct or atr",
        size_edges: `the size buckets' edges as text ("0.5, 1, 2"); default = ${GAP_DEFAULT_VIEW.pctEdges} percent, or ${GAP_DEFAULT_VIEW.atrEdges} ATR`,
        horizon: `which of the bars' four horizons the timeline and the conditions read, 1 to 4 (${Object.entries(GAP_HORIZONS).filter(([f]) => f !== "hourly").map(([f, hs]) => `${f} ${hs.map((h) => `${h}${BAR_UNIT[f as "daily"]}`).join(", ")}`).join("; ")})`,
        split_by_direction: "size buckets for gaps up and gaps down apart, or together",
      },
      refuse: (s) => (s.size_edges !== "default" && !parseGapEdges(String(s.size_edges)).length ? 'size_edges: positive numbers as text ("0.5, 1, 2"), or default' : undefined),
      asked: (s) => ({
        gap: s.gap, min_gap_pct: s.min_gap_pct, ...(s.min_gap_atr ? { min_gap_atr: s.min_gap_atr } : {}), benchmark: s.benchmark || null, direction: s.direction, earnings: s.earnings, size_unit: s.size_unit,
        size_edges: s.size_edges === "default" ? parseGapEdges(s.size_unit === "pct" ? GAP_DEFAULT_VIEW.pctEdges : GAP_DEFAULT_VIEW.atrEdges) : parseGapEdges(String(s.size_edges)), horizon: s.horizon, split_by_direction: s.split_by_direction,
      }),
    },
    detail: {
      why: "Gap Analysis counts fills of every gap, both ways and at the bars' fixed horizons",
      // pages/GapAnalysis.tsx: the run's settings and the tabs' view settings, what isn't asked being the page's default.
      spec: ({ c, s, metas }) => ({
        list: metas,
        settings: { freq: c.frequency, type: s.gap, minPct: s.min_gap_pct, minAtr: s.min_gap_atr, datePreset: c.period, bench: s.benchmark },
        view: { dir: s.direction, earnings: s.earnings, unit: s.size_unit, ...(s.size_edges === "default" ? {} : { [s.size_unit === "pct" ? "pctEdges" : "atrEdges"]: String(s.size_edges) }), hIdx: s.horizon - 1, splitDir: s.split_by_direction },
      }),
      summary: (data) => {
        const within = (rs: Row[]) => Object.fromEntries((rs ?? []).map((r) => [r.h, { pct: sig(r.rate, 3), of: r.n }]));
        return {
          gaps: data.gaps, ...(data.truncated ? { stopped_early: "the run stopped collecting at its cap of gaps: raise min_gap_pct or ask for fewer names" } : {}),
          horizon: data.horizon, horizons: data.horizons,
          // The Summary tab: all gaps, gaps up, gaps down.
          summary: Object.fromEntries(((data.summary as Row[]) ?? []).map((g) => [g.key, {
            gaps: g.n, filled_ever_pct: sig(g.everRate, 3), filled_on_gap_bar_pct: sig(g.sameBarRate, 3), filled_within: within(g.rates), median_bars_to_fill: sig(g.medianBars, 3), still_open: g.open, avg_size_pct: sig(g.avgSize, 3),
          }])),
          by_period: ((data.timeline as Row[]) ?? []).map((r) => ({ period: r.period, gaps: r.n, up: r.up, down: r.down, filled_within_horizon_pct: sig(r.rate, 3), of: r.eligible })),
          by_size: ((data.bySize as Row[]) ?? []).map((b) => ({
            size: b.label, ...(b.dir === "all" ? {} : { direction: b.dir }), gaps: b.n, filled_ever_pct: sig(b.everRate, 3), filled_within: within(b.rates), median_bars_to_fill: sig(b.medianBars, 3),
            avg_deepest_fill_pct: sig(b.avgMaxFill, 3), avg_worst_move_away_pct: sig(b.avgMae, 3),
            // Signed with the gap: positive is the gap's own direction carrying on.
            avg_return_with_gap_pct: Object.fromEntries(Object.entries((b.avgFwd as Row) ?? {}).map(([h, x]) => [h, sig(x, 3)])),
            ...(b.ladder ? { reached_pct_of_gap: { "25": sig(b.ladder[0], 3), "50": sig(b.ladder[1], 3), "75": sig(b.ladder[2], 3), "100": sig(b.ladder[3], 3) } } : {}),
          })),
          conditions: {
            baseline_filled_within_horizon_pct: sig(data.conditions?.baseline, 3), of: data.conditions?.baseN ?? 0,
            by: ((data.conditions?.results as Row[]) ?? []).map((cd) => ({
              condition: cd.label, ...(cd.gapBar ? { read_on: "the gap bar itself" } : {}),
              buckets: (cd.rows as Row[]).map((r) => ({ bucket: r.bucket, gaps: r.total, filled_within_horizon_pct: sig(r.rate, 3), of: r.n, against_baseline_points: sig(r.lift, 3), median_bars_to_fill: sig(r.medianBars, 3) })),
            })),
          },
        };
      },
      row: (r, a) => ({
        bars: r.bars, from: r.from, to: r.to, gaps: r.n, up: r.up, down: r.down, filled_ever_pct: sig(r.everRate, 3),
        filled_within: Object.fromEntries(((r.rates as Row[]) ?? []).map((x) => [x.h, { pct: sig(x.rate, 3), of: x.n }])), median_bars_to_fill: sig(r.medianBars, 3),
        still_open: r.openNow, ...(r.nearestPct != null ? { nearest_open_fill_vs_price_pct: sig(r.nearestPct, 3) } : {}), avg_size_pct: sig(r.avgSize, 3),
        ...(a.signals > 0 ? {
          record: ((r.log as Row[]) ?? []).slice(0, a.signals).map((e) => ({
            date: e.date, direction: e.dir, size_pct: sig(e.sizePct, 3), ...(e.sizeAtr != null ? { size_atr: sig(e.sizeAtr, 3) } : {}), fill_level: sig(e.fillLevel, 6),
            ...(e.filled ? { filled_on: e.fillKey, bars_to_fill: e.barsToFill } : { still_open: true }), deepest_fill_pct: sig(e.maxFillPct, 3), worst_move_away_pct: sig(e.maePct, 3),
            return_with_gap_pct: Object.fromEntries(Object.entries((e.fwd as Row) ?? {}).map(([h, x]) => [h, sig(x, 3)])), ...(e.earnings ? { earnings: true } : {}),
          })),
          ...(((r.log as Row[]) ?? []).length > a.signals ? { record_shown: a.signals } : {}),
        } : {}),
      }),
      caution: "A fill rate within a horizon is over the gaps old enough to say, so recent gaps are missing from it. Gaps that come close together aren't independent, a condition's bucket is a slice of the same few gaps, and many conditions are read at once: one that stands out may be chance.",
    },
    notOffered: "hourly bars, pairs and pair combos, the as-of replay, the threshold and time-to-fill curves, and the tabs narrowed to one name or one condition's bucket: the page itself has those. The gaps still open now, with their fill odds, are research_screen's (page gapfill)",
  },
  {
    // "Study this setup" is the Attribution tab's (a tab of the Valuation Screener, `valattr` as research_screen
    // names it): the Screen's settings, with the condition built by hand and the study's own two.
    key: "valattr", kind: "research-valattr-evaluate",
    what: `The Valuation Screener's Attribution tab, "Study this setup", on workbook names: every past day a condition was met on any of the names (a preset's, or states and clauses of your own), and what the price did after. A name's price move over the window is split into the change in its multiple (re-rating) and in its estimate (revisions), which puts it in a state (${Object.values(ATTR_STATE_LABELS).map((x) => x.label).join(", ")}). Pooled: the events, each measure's forward return at each horizon (1M, 3M, 6M and the horizon asked for) beside the same measure on all days, the edge and its t by calendar month, the page's verdict at the horizon and measure asked for, the breakdowns by group and by year, and who meets the condition now. Each name: its events and what followed them. Moves and returns are log percent.`,
    defaults: { frequency: "daily", datePreset: ATTR_SCREEN_DEFAULTS.lookback, side: "long", targetPct: 0, minHold: 0 },
    settings: () => ({}),
    own: {
      frequencies: VALATTR.frequencies, periods: VALATTR.periods,
      settings: (VALATTR.settings as z.ZodObject<z.ZodRawShape>).extend({
        states: z.array(z.enum(ATTR_STATES as [string, ...string[]])).max(ATTR_STATES.length).default([]),
        clauses: z.array(z.string().min(3).max(40)).max(8).default([]),
        cooldown_bars: z.number().int().min(1).max(504).default(ATTR_STUDY_DEFAULTS.cooldown),
        first_day_only: z.boolean().default(ATTR_STUDY_DEFAULTS.edgeOnly),
      }).strict(),
      doc: {
        ...VALATTR.doc,
        preset: `${VALATTR.doc.preset}. Left out of the study when states or clauses are given`,
        states: `the condition's states, any of which counts: ${ATTR_STATES.join(", ")}. With clauses, both must hold`,
        clauses: `the condition's clauses as text, all of which must hold: a field, >= or <=, and a number ("est >= 1", "multShare >= 80"). Fields: ${ATTR_FIELDS.map((f) => `${f.key} (${f.header})`).join(", ")}`,
        cooldown_bars: "trading days after an event before the same name can make another",
        first_day_only: "an event only on the day the condition turns true (true), or on any day it holds once the cooldown is over (false)",
      },
      refuse: (s) => {
        const bad = (s.clauses as string[]).filter((x) => !attrClauseOf(x));
        return bad.length ? `clauses: ${bad.map((x) => `"${x}"`).join(", ")} isn't a field, >= or <=, and a number. Fields: ${ATTR_FIELDS.map((f) => f.key).join(", ")}` : undefined;
      },
      asked: (s) => {
        const { preset, ...rest } = VALATTR.asked(s);
        return { ...(attrCustom(s) ? { condition: "custom", states: s.states, clauses: s.clauses } : { preset }), ...rest, cooldown_bars: s.cooldown_bars, first_day_only: s.first_day_only };
      },
    },
    detail: {
      why: "a study pools every event of the condition and reads each measure at fixed horizons",
      // components/valuation/AttributionScreenerTab.tsx runStudy: the tab's state, what isn't asked being its default.
      spec: ({ c, s, metas }) => ({
        list: metas, groupField: s.group_by, basisMode: s.basis, basisPeriod: s.basis_period, windowDays: s.window_days, threshold: s.threshold, horizon: s.horizon_days, measure: s.measure,
        lookback: c.period, cond: attrCondOf(s), cooldown: s.cooldown_bars, edgeOnly: s.first_day_only,
      }),
      summary: (data) => {
        const hs = (data.horizons as number[]) ?? [], at = hs.indexOf(data.horizon);
        const now = data.stats?.[data.measure]?.[at];
        return {
          names_read: data.loaded, events: data.events, names_with_events: data.names, ...(data.events ? { first_event: data.firstDate, last_event: data.lastDate } : {}),
          horizon_days: data.horizon, measure: data.measure,
          ...(data.verdict ? { verdict: data.verdict.label, verdict_rule: data.verdict.help } : {}),
          ...(data.events && !now ? { no_reading: `no event has a ${data.measure} return at ${data.horizon} days: peers needs two other names given in the name's group, scope two other names given, and every measure that many days after the event` } : {}),
          // The Stats-by-horizon table, for each measure: the events' forward return beside every tenth day's.
          ...(data.events ? {
            after_events: Object.fromEntries(Object.entries((data.stats as Record<string, (Row | null)[]>) ?? {}).map(([m, rows]) => [m, Object.fromEntries(hs.map((h, k) => {
              const e = rows[k], b = data.baseline?.[m]?.[k] as Row | null;
              return [h, e ? {
                events: e.n, avg_pct: sig(e.mean, 3), median_pct: sig(e.median, 3), middle_half_pct: [sig(e.p25, 3), sig(e.p75, 3)], positive_pct: sig(e.hit, 3),
                all_days_avg_pct: sig(b?.mean, 3), all_days_positive_pct: sig(b?.hit, 3), edge_pct: b ? sig(e.mean - b.mean, 3) : null, t_by_month: sig(e.tClust, 3),
              } : null];
            }))])),
            // The breakdown tables, at the horizon and measure asked for.
            by_group: ((data.byGroup as Row[]) ?? []).map((r) => ({ group: r.key, events: r.n, last_event: r.lastDate, ...attrLite(r.stat) })),
            by_year: ((data.byYear as Row[]) ?? []).map((r) => ({ year: r.key, events: r.n, ...attrLite(r.stat) })),
          } : {}),
          meets_it_now: ((data.firingNow as Row[]) ?? []).map((f) => ({ ticker: f.ticker, days: f.days, ...(f.stale ? { stale: true } : {}), price_move_pct: sig(f.tot, 3), rerating_pct: sig(f.mult, 3), revisions_pct: sig(f.est, 3) })),
        };
      },
      row: (r, a) => ({
        group: r.group, basis: r.basis, bars: r.bars, from: r.from, to: r.to, events: r.n, ...(r.n ? { last_event: r.lastDate, ...attrLite(r.stat) } : {}),
        ...(r.firing ? { meets_it_now: { days: r.firing.days, ...(r.firing.stale ? { stale: true } : {}) } } : {}),
        ...(a.signals > 0 && r.n ? {
          // Newest first; `after_pct` is the measure asked for, by the study's horizons in days.
          record: ((r.log as Row[]) ?? []).slice(0, a.signals).map((e) => ({ date: e.date, state: e.state, price_move_pct: sig(e.tot, 3), rerating_pct: sig(e.mult, 3), revisions_pct: sig(e.est, 3), after_pct: Object.fromEntries(Object.entries((e.fwd as Row) ?? {}).map(([h, x]) => [h, sig(x, 3)])) })),
          ...(r.n > Math.min(a.signals, ((r.log as Row[]) ?? []).length) ? { record_shown: Math.min(a.signals, ((r.log as Row[]) ?? []).length) } : {}),
        } : {}),
      }),
      caution: "Events close together and in the same months aren't independent: read the t by month, and one condition among many tried may stand out by chance. A forward return against peers or the scope is against the other names given (peers: the others in the name's group), so a short list has few readings or none on those two, where the page reads its whole scope; abs and drift need no other name.",
    },
    notOffered: "the day-by-day path after an event with its band, the histogram, the By name table's sort and the triggers drawn on Charts: the page itself has those. The names that entered a state in the last five bars are research_screen's (page valattr)",
  },
];
export const EVALUATE_KEYS = EVALUATE.map((p) => p.key) as [string, ...string[]];

/** The configuration a page's Evaluate reads: its Screen's, or its own where the entry gives one. */
const configOf = (p: EvaluatePage): ScreenPage => {
  const sc = screenOf(p.key);
  return p.own ? { ...sc, ...p.own, refuse: p.own.refuse, refuseAsk: p.own.refuseAsk, prepare: p.own.prepare, frequencies: p.own.frequencies, periods: p.own.periods, noPeriod: p.own.noPeriod } as ScreenPage : sc;
};

/** The bars a page's Evaluate can be asked for: the page's own, of the three this tool reads. */
const offeredOf = (p: EvaluatePage): readonly string[] => {
  const own: readonly string[] | undefined = configOf(p).frequencies, base: readonly string[] = own ? ASK_FREQUENCIES.filter((f) => own.includes(f)) : FREQUENCIES;
  return p.hourly && !base.includes(HOURLY) ? [...base, HOURLY] : base;
};
/** A page whose Screen already takes `min_hold_bars` has one wait for both (the page's one Min Hold). */
const ownHold = (p: EvaluatePage): boolean => "min_hold_bars" in (configOf(p).settings as z.ZodObject<z.ZodRawShape>).shape;

/** A page whose Screen already takes `signal_side` reads one side for both (the Evaluate tab's Side). */
const ownSide = (p: EvaluatePage): boolean => "signal_side" in (configOf(p).settings as z.ZodObject<z.ZodRawShape>).shape;

/** What a page's entry says of itself, for research_pages. */
export const evaluateEveryRun = (p: EvaluatePage) => (p.detail ? {
  frequency: p.defaults.frequency, frequencies: offeredOf(p),
  ...(configOf(p).noPeriod ? { period: null, period_note: configOf(p).noPeriod } : { period: p.defaults.datePreset, periods: configOf(p).periods ?? PERIODS }),
  no_side_target_or_wait: p.detail.why,
} : p.trades ?? p.study ?? p.table ? {
  frequency: p.defaults.frequency, frequencies: offeredOf(p), period: null, period_note: configOf(p).noPeriod ?? null, no_side_target_or_wait: p.trades ?? p.study ?? p.table,
} : {
  frequency: p.defaults.frequency, frequencies: offeredOf(p), period: p.defaults.datePreset, periods: PERIODS,
  side: p.defaults.side, ...(ownSide(p) ? { side_is: "the configuration's signal_side: either word sets it" } : {}), target_return_pct: p.defaults.targetPct, min_hold_bars: p.defaults.minHold,
});
/** The settings an Evaluate reads: its Screen's, less the ones that are the Screen's alone. */
export const evaluateSettings = (p: EvaluatePage) => {
  const sc = configOf(p), drop = Object.keys(p.screenOnly ?? {});
  return drop.length ? { ...sc, settings: (sc.settings as z.ZodObject<z.ZodRawShape>).omit(Object.fromEntries(drop.map((k) => [k, true])) as { [k: string]: true }), doc: Object.fromEntries(Object.entries(sc.doc).filter(([k]) => !drop.includes(k))) } : sc;
};

const sig = (v: unknown, n: number) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(n) : null);
const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, 4) : null);

/** MA Slope's sides by the names the answer gives them. */
const STUDY_SIDES = { up: "up", down: "down", curvUp: "curvature_up", curvDown: "curvature_down" } as const;

/** One MA Slope configuration as the deep dive ranks it (research_optimize's rows and research_evaluate's summary
 *  are this, so the two speak of a configuration in the same words). `c` is the research run's row for it. */
export function slopeConfigRow(c: Row, horizons: boolean): Row {
  const three = (v: unknown) => sig(v, 3), pct3 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, 3) : null);
  return {
    configuration: c.label,
    // The side the edge is on: after an up-turn the name beat its usual bar (a buy), after a down-turn it lagged it (a sell).
    turn: c.side, reads: c.side === "up" ? "buy" : "sell",
    ...(c.insufficient ? { too_few_turns: true } : { score: three(c.score) }),
    turns: c.rankN, edge_points: three(c.edge), t: three(c.tStat),
    mean_return_pct: three(c.rankMean), went_up_pct: pct3(c.rankPUp),
    // Which bars those numbers are from: the earlier part when a holdout is kept, else every bar.
    read_on: c.rankWindow === "train" ? "the bars before the holdout" : "every bar",
    ...(c.holdout ? { holdout: { from: c.holdout.splitDate, turns: c.holdout.hoN, edge_points: three(c.holdout.hoEdge), t: three(c.holdout.hoT), held: c.holdout.confirmed ?? "too few turns to say" } } : {}),
    up_turns: c.nUp, down_turns: c.nDown, turns_a_year: three(c.eventsPerYear),
    ...(c.last ? { last_turn: { direction: c.last.direction, date: c.last.date, bars_ago: c.last.barsSince } } : {}),
    // Every horizon, over the whole history, for the side read.
    ...(horizons ? { horizons: Object.fromEntries((c.horizons as Row[]).map((h) => [h.horizon, { turns: h.count, mean_return_pct: three(h.mean), median_return_pct: three(h.median), went_up_pct: pct3(h.pUp), every_bar_mean_pct: three(h.base) }])) } : {}),
  };
}

export function researchEvaluateTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(EVALUATE.map((p) => [p.key, p]));
  const TAKERS = subjectTakers(EVALUATE);

  /** A page whose Evaluate is its Run's table: the run its Screen builds its library with, asked for whole, and each
   *  name's setups in the page's opening order (the hit rate at the horizon, highest first). */
  const tableOf = async (p: EvaluatePage, sc: ScreenPage, a: { fresh: boolean; signals: number }, c: EvaluateAsk, s: Row, names: string[], metas: { ticker: string; name: string }[], screenAsk: ScreenAsk, ctx: Ctx) => {
    if (!sc.library) throw new Error(`no library run for ${p.key}`);
    const config = Object.fromEntries(Object.entries(sc.asked(s)).filter(([key]) => !(key in (p.screenOnly ?? {}))));
    const asked = { page: p.key, names: names.length, frequency: c.frequency, ...config };
    const t = await tryRun(sc.library.kind, { ...sc.library.spec(screenAsk, s, metas), full: true }, a.fresh, ctx);
    if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_evaluate again with the same arguments to read it (or start_job, which waits)" };
    const lib = ((t.data as { rows?: Row[] })?.rows ?? []);
    const bySubject = new Map<string, Row[]>();
    for (const r of lib) bySubject.set(k.upper(String(r.subject)), [...(bySubject.get(k.upper(String(r.subject))) ?? []), r]);
    const setup = (r: Row) => ({
      signal: r.signalLabel, id: r.signalId, family: r.family, setting: r.paramsLabel, side: r.direction, ...(r.source ? { read_on: r.source } : {}),
      horizon: r.horizon, signals: r.occurrences, a_year: sig(r.freqPerYear, 3), hit_rate_pct: pct(r.hitRate), win_rate_pct: pct(r.winRate), avg_return_pct: sig(r.avgReturn, 4), median_return_pct: sig(r.medianReturn, 4), t_stat: sig(r.tStat, 3),
      first_signal: r.firstSignalDate, last_signal: r.lastSignalDate, bars_since_last: r.lastSignalBarsAgo, firing_now: !!r.firingNow,
      // Every horizon, as the page's expanded row has it.
      horizons: Object.fromEntries(((r.allHorizons as Row[]) ?? []).map((h) => [h.horizon, { signals: h.count, hit_rate_pct: pct(h.hitRate), avg_return_pct: sig(h.avgReturn, 4), t_stat: sig(h.tStat, 3) }])),
      // The signals the record counts, newest first: one inside another's cooldown isn't counted, so the last signal
      // above can be newer than the newest of these.
      ...(((r.recentSignalDates as string[]) ?? []).length ? { latest_counted: [...(r.recentSignalDates as string[])].reverse().slice(0, 5) } : {}),
    });
    const have = names.filter((n) => bySubject.has(n));
    return {
      asked, configuration: sc.label({ ...s, library_rows: lib }, screenAsk, names.length), data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
      qualified_setups: lib.length, names_with_one: have.length,
      rows: have.map((n) => {
        // The page's table as it opens: the hit rate at the horizon, highest first (a stable sort, as the page's).
        const mine = bySubject.get(n)!.map((r, i) => ({ r, i })).sort((x, y) => (y.r.hitRate - x.r.hitRate) || x.i - y.i).map((x) => x.r);
        return {
          ticker: n, setups: mine.length, firing_now: mine.filter((r) => r.firingNow).length,
          ...(a.signals > 0 ? { best: mine.slice(0, a.signals).map(setup), ...(mine.length > a.signals ? { best_shown: a.signals } : {}) } : {}),
        };
      }),
      ...(have.length < names.length ? { no_setup_qualified: names.filter((n) => !bySubject.has(n)) } : {}),
      caution: "Every signal, setting and side tried on each name's own past, and the ones that cleared the bar kept: the best of many is picked after the fact, so a high hit rate is no forecast, least of all on few signals. A name with no setup either cleared none or has no prices.",
    };
  };

  tool("research_evaluate", {
    title: "Research: evaluate",
    description: [
      "One configuration of a Research page on the names given, signal by signal: the page's own Evaluate. For each name: how often the signal fired; at each horizon (1W to 1Y) the share that reached the target, the share that ended the right way, the average and median return, its t and the average worst move against; then the signals, newest first, with their returns. Some pages answer their own view (no side, target or wait): dualma a backtest, maslope an event study, universal its setups, scanner a name's buckets, fib its ladder, gapfill its gaps, valattr a condition's study.",
      "`page` and `settings` name the configuration, the same one research_screen takes (research_pages lists them; defaults are the page's). `side` is the way each signal is traded (the page's own unless given; `signal_side` is the same thing), `target_return_pct` the move that counts as a hit, `min_hold_bars` the bars a new signal waits after the last.",
      "Returns are the price's own move in percent, so a short wins on a negative one. research_optimize finds the best configuration; this is one's whole record.",
      "Up to 20 names a call (`tickers` or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(EVALUATE_KEYS), tickers: z.array(z.string()).max(300).optional(), list: z.string().max(120).optional(), ...SUBJECT_IN,
      frequency: z.enum(ASK_FREQUENCIES).optional(), period: z.enum(ALL_PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(24)])).optional(),
      side: z.enum(SIDES).optional(), target_return_pct: z.number().min(0.1).max(200).optional(), min_hold_bars: z.number().int().min(0).max(252).optional(),
      signals: z.number().int().min(0).max(500).default(20), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Research: evaluate" },
  }, (async (a: SubjectArgs & {
    page: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean | string[]>;
    side?: "long" | "short"; target_return_pct?: number; min_hold_bars?: number; signals: number; fresh: boolean;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Evaluate run for "${a.page}": one of ${EVALUATE_KEYS.join(", ")}`);
    // The configuration is the page's Screen's: its settings, its refusals, its name.
    const sc = configOf(p);
    // A setting that is the Screen's alone, and what a backtest has none of: said before anything runs.
    for (const [key, why] of Object.entries(p.screenOnly ?? {})) if (a.settings?.[key] != null) throw new Error(`${a.page}'s Evaluate doesn't read ${key}: ${why}`);
    const own = p.trades ?? p.study ?? p.table ?? p.detail?.why;
    if (own) {
      const given = [["side", a.side], ["target_return_pct", a.target_return_pct], ["min_hold_bars", a.min_hold_bars]].filter(([, v]) => v != null).map(([k]) => k);
      if (given.length) throw new Error(`${a.page} has no ${given.join(", ")}: ${own}`);
      if (a.period && sc.noPeriod) throw new Error(`${a.page} has no period: ${sc.noPeriod}`);
    }
    // The date ranges are the page's own.
    const periods: readonly string[] = sc.periods ?? PERIODS;
    if (a.period && !sc.noPeriod && !periods.includes(a.period)) throw new Error(`${a.page} has no "${a.period}" period: one of ${periods.join(", ")}`);
    // The page's one Min Hold: where its Screen takes it as a setting, either word sets it.
    const hold = ownHold(p);
    if (hold && a.min_hold_bars != null && a.settings?.min_hold_bars != null && a.settings.min_hold_bars !== a.min_hold_bars) throw new Error(`${a.page} has one wait, and min_hold_bars was given twice with two values: give it once`);
    // The same for the side, where the page's Screen takes signal_side.
    const sided = ownSide(p);
    if (sided && a.side != null && a.settings?.signal_side != null && a.settings.signal_side !== a.side) throw new Error(`${a.page} reads one side, and side and signal_side were given with two values: give it once`);
    const parsed = sc.settings.safeParse({ ...(a.settings ?? {}), ...(hold && a.min_hold_bars != null ? { min_hold_bars: a.min_hold_bars } : {}), ...(sided && a.side != null ? { signal_side: a.side } : {}) });
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(sc.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = sc.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    const offered = offeredOf(p);
    if (isHourlyAsk(a.frequency) && !offered.includes(a.frequency!)) {
      throw new Error(p.noHourly ? `${a.page}'s Evaluate takes no ${a.frequency === HOURLY ? "hourly bars" : "daily_on_hourly"}: ${p.noHourly}`
        : a.frequency === HOURLY ? `${a.page} takes no hourly bars here: hourly bars run on ${EVALUATE.filter((x) => x.hourly).map((x) => x.key).join(", ")}`
        : `${a.page} has no daily_on_hourly frequency: the daily RSI carried onto hourly bars is RSI Regime's, on research_optimize`);
    }
    if (a.frequency && !offered.includes(a.frequency) && (PROJECTED as readonly string[]).includes(a.frequency)) throw new Error(`${a.page} doesn't take ${a.frequency} here: ${offered.join(", ")} (the projected bars run on ${EVALUATE.filter((x) => offeredOf(x).includes(a.frequency!)).map((x) => x.key).join(", ")})`);
    if (a.frequency && !offered.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${offered.join(" and ")}`);
    const D = p.defaults;
    const c: EvaluateAsk = { frequency: a.frequency ?? D.frequency, period: a.period ?? D.datePreset, side: sided ? sc.asked(s).signal_side : a.side ?? D.side, targetPct: a.target_return_pct ?? D.targetPct, minHold: hold ? s.min_hold_bars : a.min_hold_bars ?? D.minHold };
    // Names each on their own, pairs, or the names as one basket (./researchSubject).
    const { subject, names } = await readSubject(k, a, a.page, p.subjects, TAKERS, 20, ctx);
    const noHourly = hourlyRefusal(c.frequency, subject.kind, s) ?? hourlyCapRefusal(c.frequency, names.length, !p.hourlyAnyNames);
    if (noHourly) throw new Error(`${a.page}: ${noHourly}`);
    const noSubject = subjectRefusal(p.subjects, subject, c, s, a.settings) ?? subjectPeriodRefusal(p.subjects, subject, a.period);
    if (noSubject) throw new Error(`${a.page}: ${noSubject}`);
    Object.assign(s, subjectSettled(p.subjects, subject, s));
    // What the configuration needs of the site, and what the bars asked for rule out: the Screen's own.
    const screenAsk = { frequency: c.frequency, period: c.period, firingFilter: "recent" as const, firingBars: 0 };
    if (sc.prepare) Object.assign(s, await sc.prepare(s, k));
    const noAsk = sc.refuseAsk?.(s, screenAsk, subjectCount(subject, names));
    if (noAsk) throw new Error(`${a.page}: ${noAsk}`);
    const book = subject.kind === "names" ? new Map((await k.workbook(k.api)).map((n) => [k.upper(n.ticker), n])) : new Map<string, { ticker: string; name?: string }>();
    // A pair by its label with its legs, a basket as one row: the page's own run list for them.
    const metas = subjectMetas(subject) ?? names.map((t) => ({ ticker: t, name: book.get(t)?.name ?? t }));
    if (p.table) return tableOf(p, sc, a, c, s, names, metas, screenAsk, ctx);
    if (p.detail) {
      // A view of the page's own on each name: the run's rows, each shaped by the page's entry.
      const d = p.detail, config = Object.fromEntries(Object.entries(sc.asked(s)).filter(([key]) => !(key in (p.screenOnly ?? {}))));
      const asked = { page: p.key, names: names.length, frequency: c.frequency, ...(sc.noPeriod ? {} : { period: c.period }), ...config };
      const t = await tryRun(p.kind, d.spec({ c, s, metas, screenAsk, sc }), a.fresh, ctx);
      if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_evaluate again with the same arguments to read it (or start_job, which waits)" };
      const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
      return {
        asked, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
        ...(d.summary ? d.summary(t.data as Row, a) : {}),
        rows: rows.filter((r) => !r.none).map((r) => ({ ticker: r.ticker, ...d.row(r, a) })),
        ...(rows.some((r) => r.none && !r.why) ? { too_little_history: rows.filter((r) => r.none && !r.why).map((r) => r.ticker) } : {}),
        ...(rows.some((r) => r.why) ? { not_evaluated: rows.filter((r) => r.why).map((r) => ({ ticker: r.ticker, why: r.why })) } : {}),
        caution: d.caution,
      };
    }
    const t = await tryRun(p.kind, p.study ? { list: metas, ...p.settings(c, s) } : p.trades ? { list: metas, settings: p.settings(c, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }
      : { list: metas, datePreset: c.period, settings: p.settings(c, s), ...(subject.kind === "basket" ? { combinedBasket: subject.def } : {}) }, a.fresh, ctx);
    const config = Object.fromEntries(Object.entries(sc.asked(s)).filter(([key]) => !(key in (p.screenOnly ?? {}))));
    const asked = own ? { page: p.key, ...subjectAsked(subject, names), frequency: c.frequency, ...config }
      : { page: p.key, ...subjectAsked(subject, names), frequency: c.frequency, period: c.period, ...subjectPeriod(p.subjects, subject), side: c.side, target_return_pct: c.targetPct, min_hold_bars: c.minHold, ...config };
    const configuration = sc.label(s, screenAsk, subjectCount(subject, names));
    if (t.status === "running") return { asked, configuration, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_evaluate again with the same arguments to read it (or start_job, which waits)" };
    const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
    const done = rows.filter((r) => !r.none);
    // An event study: the configuration's summary as the deep dive ranks it, then each side's horizon table and its
    // events newest first, and what else was true when a turn worked.
    if (p.study) return {
      asked, configuration, ...(c.frequency === HOURLY ? { hourly: p.hourlyNote ?? HOURLY_NOTE } : {}), data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => {
        const { configuration: _label, ...summary } = slopeConfigRow(r, false);
        const split = (x: Row) => ({ turns: x.n, right_pct: sig(x.hit == null ? null : x.hit * 100, 3), avg_pct: sig(x.mean, 3) });
        return {
          ticker: r.ticker, bars: r.bars, from: r.from, to: r.to, ...(r.metric ? { turns_read_on: r.metric } : {}), horizon: r.horizon, ...summary,
          sides: Object.fromEntries((r.studies as Row[]).map((st) => [STUDY_SIDES[st.side as keyof typeof STUDY_SIDES], {
            turns: st.events,
            // A horizon over the turns old enough to have reached it, against every bar's return over the same horizon.
            // The page's table gives the t of the turns' mean return against nought, not of the edge: named for what it is.
            horizons: (st.horizons as Row[]).map((h) => ({ horizon: h.horizon, turns: h.count, mean_return_pct: sig(h.mean, 3), median_return_pct: sig(h.median, 3), went_up_pct: sig(h.pUp == null ? null : h.pUp * 100, 3),
              p25_pct: sig(h.p25, 3), p75_pct: sig(h.p75, 3), every_bar_mean_pct: sig(h.base, 3), edge_points: sig(h.edge, 3), mean_t: sig(h.t, 3) })),
            ...(a.signals > 0 ? {
              record: (st.log as Row[]).slice(0, a.signals).map((x) => ({ date: x.date, slope_bps_per_bar: sig(x.slope, 3), return_pct: Object.fromEntries(Object.entries(x.fwd as Row).map(([h, v]) => [h, sig(v, 4)])) })),
              ...((st.log as Row[]).length > a.signals ? { record_shown: a.signals } : {}),
            } : {}),
          }])),
          conditioners: Object.fromEntries((r.conditioners as Row[]).map((cd) => [cd.side, {
            turns_before_holdout: cd.nTrain, holdout_turns: cd.nHoldout,
            rows: (cd.rows as Row[]).map((x) => ({ condition: x.label, with: split(x.on), without: split(x.off), uplift_avg_points: sig(x.upliftMean, 3), uplift_right_points: sig(x.upliftHit, 3),
              holdout_uplift_points: sig(x.oosUplift, 3), held: x.confirmed ?? "too thin to say" })),
          }])),
        };
      }),
      ...(rows.some((r) => r.none && !r.why) ? { too_little_history: rows.filter((r) => r.none && !r.why).map((r) => r.ticker) } : {}),
      ...(rows.some((r) => r.why) ? { not_evaluated: rows.filter((r) => r.why).map((r) => ({ ticker: r.ticker, why: r.why })) } : {}),
      caution: "One configuration's past on each name: a handful of turns proves little, and a configuration picked for its record flatters itself. A side's table is over every bar, and its mean_t is the t of the turns' mean return against nought, not of the edge; the summary's edge and t are on the bars before the holdout when one is kept. A conditioner is a split of few turns into fewer: trust one the holdout kept over one it didn't.",
    };
    // A backtest: its statistics in percent, and its trades newest first.
    if (p.trades) return {
      asked, configuration, ...subjectNote(subject), ...priceSeriesNote(p.key, s), data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => {
        const st = r.stats as Row, trades = (r.trades as Row[]) ?? [];
        return {
          ticker: r.ticker, bars: r.bars, from: r.from, to: r.to,
          trades: st.nTrades, wins: st.nWins, win_rate_pct: pct(st.hitRate), avg_trade_pct: pct(st.meanRet), median_trade_pct: pct(st.medianRet), avg_win_pct: pct(st.winRet), avg_loss_pct: pct(st.lossRet),
          profit_factor: sig(st.profitFactor, 4), total_return_pct: pct(st.totalReturn), buy_hold_return_pct: pct(st.buyHoldReturn), annual_return_pct: pct(st.annualReturn), annual_vol_pct: pct(st.annualVol),
          sharpe: sig(st.sharpe, 3), max_drawdown_pct: pct(st.maxDD), time_in_market_pct: pct(st.timeInMarket),
          ...(a.signals > 0 ? {
            record: trades.slice(-a.signals).reverse().map((x) => ({ n: x.n, side: x.side, entry: x.entry, exit: x.exit, bars: x.bars, entry_price: x.entryPrice, exit_price: x.exitPrice, return_pct: pct(x.ret) })),
            ...(trades.length > a.signals ? { record_shown: a.signals } : {}),
          } : {}),
        };
      }),
      ...(rows.some((r) => r.none) ? { too_little_history: rows.filter((r) => r.none).map((r) => r.ticker) } : {}),
      caution: "One configuration's past on each name: a handful of trades proves little, and a configuration picked for its record flatters itself. The last trade may still be open: it is closed at the newest bar.",
    };
    return {
      asked, configuration, ...subjectNote(subject), ...(c.frequency === HOURLY ? { hourly: p.hourlyNote ?? HOURLY_NOTE } : {}), ...priceSeriesNote(p.key, s), data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
      rows: done.map((r) => {
        const record = (r.record as Row[]) ?? [];
        return {
          ticker: r.ticker, bars: r.bars, from: r.from, to: r.to, signals: r.signals, first_signal: r.first, last_signal: r.last,
          // Each horizon over the signals old enough to have reached it.
          horizons: (r.horizons as Row[]).map((h) => ({ horizon: h.horizon, signals: h.count, hit_rate_pct: pct(h.hitRate), win_rate_pct: pct(h.winRate), avg_return_pct: sig(h.avgReturn, 4), median_return_pct: sig(h.medianReturn, 4),
            std_pct: sig(h.stdReturn, 4), t_stat: sig(h.tStat, 3), avg_worst_against_pct: sig(h.avgTrough, 4) })),
          // The page's running total: each signal's 3M return, signed by the side, added up.
          total_3m_pct: sig(r.total, 4), total_over_signals: r.totalOver,
          ...(a.signals > 0 ? {
            record: record.slice(-a.signals).reverse().map((x) => ({ n: x.n, date: x.date, entry: x.entry, return_pct: Object.fromEntries(Object.entries(x.returns as Row).map(([h, v]) => [h, sig(v, 4)])),
              hit: Object.entries(x.hit as Row).filter(([, v]) => v).map(([h]) => h) })),
            ...(record.length > a.signals ? { record_shown: a.signals } : {}),
          } : {}),
        };
      }),
      ...(rows.some((r) => r.none && !r.why) ? { too_little_history: rows.filter((r) => r.none && !r.why).map((r) => r.ticker) } : {}),
      // The page's own note where it wrote one in place of a record.
      ...(rows.some((r) => r.why) ? { not_evaluated: rows.filter((r) => r.why).map((r) => ({ ticker: r.ticker, why: r.why })) } : {}),
      caution: "One configuration's past on each name: a handful of signals proves little, and a configuration picked for its record flatters itself.",
    };
  }));
}
