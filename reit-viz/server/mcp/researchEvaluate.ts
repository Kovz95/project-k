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
import { DUAL_MA_FREQUENCY } from "@/lib/dualMaDefaults";
import { RSI_EVAL_DEFAULTS, RSI_REGIME_DEFAULTS } from "@/lib/rsiRegimeDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_EVAL_DEFAULTS, slowStochFreqKey } from "@/lib/slowStochDefaults";
import { TVA_DEFAULTS, TVA_EVAL_DEFAULTS, tvaResample } from "@/lib/tvaDefaults";
import { OSCILLATORS_DEFAULTS, OSC_EVAL_DEFAULTS, oscFreqKey } from "@/lib/oscillatorsDefaults";
import { ROC_DEFAULTS, ROC_EVAL_DEFAULTS, rocTimeframe } from "@/lib/rocDefaults";
import { HARSI_DEFAULTS, HARSI_EVAL_DEFAULTS, harsiResample } from "@/lib/harsiDefaults";
import { ZSCORE_DEFAULTS, Z_EVAL_DEFAULTS, Z_SCREEN_DEFAULTS, zFreqKey } from "@/lib/zscoreDefaults";
import { MOMENTUM_DEFAULTS, MOM_SCREEN_DEFAULTS, momFreqKey } from "@/lib/momentumDefaults";
import { COMBO_DEFAULTS, COMBO_SCREEN_DEFAULTS } from "@/lib/comboDefaults";
import { tryKit, type Kit } from "./siteTools";
import { SCREENS, type ScreenPage } from "./researchScreen";

type Row = Record<string, any>;
type Ctx = NonNullable<Parameters<Kit["tickersOf"]>[2]>;
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
const PERIODS = MA_CROSS_PRESETS;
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
  /** Settings of the page's Screen its Evaluate doesn't read, each with why: refused when given, and not listed. */
  screenOnly?: Record<string, string>;
  /** The page's Evaluate is a backtest, trade by trade: it has no side, target or wait of its own, and the answer is
   *  its statistics and its trades. Why, for the refusal. */
  trades?: string;
  notOffered: string;
}

/** The configuration a page's Evaluate reads is its Screen's: one entry there, read here. */
const screenOf = (key: string): ScreenPage => {
  const p = SCREENS.find((x) => x.key === key);
  if (!p) throw new Error(`no Screen entry for ${key}`);
  return p;
};

const NOT_OFFERED = "pairs, a combined basket, a metric as the input series, the projected frequencies (W/D, M/D) and the Hit Conditions panel (which readings told the hits from the misses): the page itself has those";

export const EVALUATE: EvaluatePage[] = [
  {
    key: "rsi", kind: "research-rsi-evaluate",
    what: "RSI Regime's Evaluate: every time one signal of one RSI configuration fired on a name, and what the price did after each.",
    defaults: { frequency: RSI_REGIME_DEFAULTS.frequency, datePreset: RSI_REGIME_DEFAULTS.datePreset, side: RSI_EVAL_DEFAULTS.side, targetPct: RSI_REGIME_DEFAULTS.targetReturn * 100, minHold: RSI_EVAL_DEFAULTS.minHold },
    // pages/RSIRegimeOptimizer.tsx handleEvaluate (lib/rsiRegimeEvaluate rsiEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, evalSignalMode: s.signal, evalRsiPeriod: s.rsi_period, evalOsLevel: s.oversold, evalObLevel: s.overbought, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: NOT_OFFERED,
  },
  {
    key: "slowstoch", kind: "research-slow-stoch-evaluate",
    what: "Slow Stochastic's Evaluate: every time one signal of one configuration fired on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: SLOW_STOCH_DEFAULTS.frequency, datePreset: SLOW_STOCH_DEFAULTS.datePreset, side: SLOW_STOCH_EVAL_DEFAULTS.side, targetPct: SLOW_STOCH_DEFAULTS.targetReturn * 100, minHold: SLOW_STOCH_DEFAULTS.minHold },
    // pages/SlowStochOptimizer.tsx handleEvaluate (lib/slowStochEvaluate slowStochEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ freqKey: slowStochFreqKey(c.frequency), stochCloseOnly: s.close_only, evalSignalKind: s.signal, evalKLength: s.k_length, evalSmoothK: s.smooth_k, evalSmoothD: s.smooth_d,
      evalOBThr: s.overbought, evalOSThr: s.oversold, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: `hourly bars, ${NOT_OFFERED}`,
  },
  {
    key: "tva", kind: "research-tva-evaluate",
    what: "TVA's Evaluate: every time one signal of one Trend / Volume / Amplitude configuration fired on a name on the side asked for, and what the price did after each. Weekly and monthly signals are scored on the name's daily closes, as the page scores them.",
    defaults: { frequency: TVA_DEFAULTS.frequency, datePreset: TVA_DEFAULTS.datePreset, side: TVA_EVAL_DEFAULTS.side, targetPct: TVA_DEFAULTS.targetReturn * 100, minHold: TVA_EVAL_DEFAULTS.minHold },
    // pages/TVAOptimizer.tsx handleEvaluate (lib/tvaEvaluate tvaEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ resampleMode: tvaResample(c.frequency), signalType: s.signal, length: s.length, smo: s.smoothing, mult: s.multiplier, threshold: s.threshold, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: NOT_OFFERED,
  },
  {
    key: "oscillators", kind: "research-oscillators-evaluate",
    what: "Oscillators' Evaluate: every time one Stochastic or EWO configuration signalled on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: OSCILLATORS_DEFAULTS.frequency, datePreset: OSCILLATORS_DEFAULTS.datePreset, side: OSC_EVAL_DEFAULTS.side, targetPct: OSCILLATORS_DEFAULTS.targetReturn * 100, minHold: OSCILLATORS_DEFAULTS.minHold },
    // pages/Oscillators.tsx runEvaluate (lib/oscillatorsEvaluate oscEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, ht: oscFreqKey(c.frequency), closeOnlyRun: s.close_only, subMode: s.family, stochSignalMode: s.stoch_signals, stochK: s.k_period, stochSmoothK: s.smooth_k, stochSmoothD: s.smooth_d,
      stochOS: s.oversold, stochOB: s.overbought, ewoFast: s.ewo_fast, ewoSlow: s.ewo_slow, ewoThreshPct: s.ewo_threshold_pct, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: `hourly bars, ${NOT_OFFERED}`,
  },
  {
    key: "roc", kind: "research-roc-evaluate",
    what: "ROC's Evaluate: every time one rate-of-change configuration signalled on a name on the side asked for (its bullish signals for long, its bearish ones for short), and what the price did after each.",
    defaults: { frequency: ROC_DEFAULTS.frequency, datePreset: ROC_DEFAULTS.datePreset, side: ROC_EVAL_DEFAULTS.side, targetPct: ROC_DEFAULTS.targetReturn * 100, minHold: ROC_DEFAULTS.minHold },
    // pages/ROCOptimizer.tsx runEvaluate (lib/rocEvaluate rocEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, timeframeMode: rocTimeframe(c.frequency), signalType: s.signal, period: s.roc_period, slowPeriod: s.slow_period, threshold: s.threshold_pct / 100, slopeLookback: s.slope_lookback,
      evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: `hourly bars, ${NOT_OFFERED}`,
  },
  {
    key: "harsi", kind: "research-harsi-evaluate",
    what: "HARSI's Evaluate: every time one signal of one Heikin-Ashi RSI configuration fired on a name on the side asked for (a buy for long, a sell for short), and what the price did after each.",
    defaults: { frequency: HARSI_DEFAULTS.frequency, datePreset: HARSI_DEFAULTS.datePreset, side: HARSI_EVAL_DEFAULTS.side, targetPct: HARSI_DEFAULTS.targetReturn * 100, minHold: HARSI_DEFAULTS.minHold },
    // pages/HarsiOptimizer.tsx handleEvaluate (lib/harsiEvaluate harsiEvaluateRun): the Evaluate tab's state. The
    // unsmoothed RSI and the Stochastic fit are the page's own switches, at what the page opens on.
    settings: (c, s) => ({ resampleMode: harsiResample(c.frequency), candleSmoothing: s.candle_smoothing, rsiSmoothed: HARSI_DEFAULTS.rsiSmoothed, stochFit: HARSI_DEFAULTS.stochFit,
      evalSignalKind: s.signal, evalCandleLen: s.candle_length, evalRsiLen: s.rsi_length, evalStochLen: s.stoch_length, evalSmoothK: s.smooth_k, evalSmoothD: s.smooth_d,
      evalObThreshold: s.overbought, evalOsThreshold: s.oversold, evalConfirmation: s.confirmation, evalCompositeLookback: s.lookback, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: `hourly bars, the page's unsmoothed RSI and Stochastic fit, ${NOT_OFFERED}`,
  },
  {
    key: "z", kind: "research-zscore-evaluate",
    what: "Z-Score's Evaluate: every time a metric's z-score crossed its level on a name, on the side the configuration reads (`signal_side`, or `side`: the same thing), and what the price did after each. The signal is read on the metric, the returns on the price.",
    defaults: { frequency: ZSCORE_DEFAULTS.frequency, datePreset: ZSCORE_DEFAULTS.datePreset, side: Z_SCREEN_DEFAULTS.side, targetPct: ZSCORE_DEFAULTS.targetReturn * 100, minHold: Z_EVAL_DEFAULTS.minHold },
    // pages/ZScoreOptimizer.tsx handleEvaluate (lib/zscoreEvaluate zEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ selectedMetric: s.metric, frequency: c.frequency, freqKey: zFreqKey(c.frequency), transform: s.transform, evalFracDiffD: s.frac_diff_d, evalSignalType: s.signal, evalWindow: s.window,
      evalThreshold: s.level, evalSide: c.side, targetReturn: c.targetPct / 100, evalHold: c.minHold }),
    notOffered: "pairs, a combined basket, the projected frequencies (W/D, M/D) and the Hit Conditions panel: the page itself has those",
  },
  {
    key: "momentum", kind: "research-momentum-evaluate",
    what: "Momentum's Evaluate: every time one reading (the return, an estimate's revision, or the return's percentile) crossed its level on a name, up for long and down for short (`signal_side`, or `side`: the same thing), and what the price did after each.",
    defaults: { frequency: MOMENTUM_DEFAULTS.frequency, datePreset: MOMENTUM_DEFAULTS.datePreset, side: MOM_SCREEN_DEFAULTS.side, targetPct: MOMENTUM_DEFAULTS.targetReturn * 100, minHold: MOMENTUM_DEFAULTS.minHold },
    // pages/MomentumOptimizer.tsx runEvaluate (lib/momentumEvaluate momEvaluateRun): the Evaluate tab's state. Roll
    // adjust is the app's own switch, at what the page's Screen reads it as.
    settings: (c, s) => ({ frequency: c.frequency, freqKey: momFreqKey(c.frequency), rollAdj: MOMENTUM_DEFAULTS.rollAdjust, signalMode: s.mode, momentumLookback: s.lookback_days, evalThreshold: s.threshold_pct / 100,
      evalRevLookback: s.rev_lookback_days, evalRevMetric: s.rev_metric, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold }),
    notOffered: NOT_OFFERED,
  },
  {
    key: "combo", kind: "research-combo-evaluate",
    what: "Combo's Evaluate: every time one trigger fired with its filters holding on a name, traded on the configuration's side (`signal_side`, or `side`: the same thing; left out, a buy trigger is long and a sell trigger short), and what the price did after each.",
    defaults: { frequency: COMBO_DEFAULTS.frequency, datePreset: COMBO_DEFAULTS.datePreset, side: COMBO_SCREEN_DEFAULTS.direction, targetPct: COMBO_DEFAULTS.targetReturn * 100, minHold: COMBO_DEFAULTS.minHold },
    // pages/ComboOptimizer.tsx handleEvaluate (lib/comboEvaluate comboEvaluateRun): the Evaluate tab's state. The
    // running total is read at the page's own Horizon, 3M as the page opens.
    settings: (c, s) => ({ evalTriggerKey: s.trigger, evalFilterKeys: s.filters, evalDirection: c.side, frequency: c.frequency, targetReturn: c.targetPct / 100, minHold: c.minHold, horizon: COMBO_DEFAULTS.horizon }),
    notOffered: NOT_OFFERED,
  },
  {
    key: "macross", kind: "research-ma-cross-evaluate",
    what: "MA Cross's Evaluate: every time a fast average crossed a slow one (or the price crossed an average) on a name, up for long and down for short (`signal_side`, or `side`: the same thing), and what the price did after each.",
    defaults: { frequency: MA_CROSS_DEFAULTS.frequency, datePreset: MA_CROSS_DEFAULTS.datePreset, side: MA_CROSS_EVAL_DEFAULTS.side, targetPct: MA_CROSS_DEFAULTS.targetReturn * 100, minHold: MA_CROSS_DEFAULTS.minHold },
    // pages/MACrossoverOptimizer.tsx runEvaluate (lib/maCrossEvaluate maCrossEvaluateRun): the Evaluate tab's state.
    // The inputs its other signal types read (three averages, a slope, an indicator, two legs) are the page's own.
    settings: (c, s) => {
      const D = MA_CROSS_DEFAULTS, E = MA_CROSS_EVAL_DEFAULTS;
      return {
        frequency: c.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel, signalType: s.signal, maType: s.ma_type, evalSlowMaType: s.slow_type ?? s.ma_type,
        evalFastPeriod: s.signal === "crossover" ? s.fast : s.length, evalSlowPeriod: s.slow, evalMidPeriod: E.midPeriod, evalWithPrice: E.withPrice, legA: D.legA, legB: D.legB,
        signalFamily: D.signalFamily, slopeLookback: D.slopeLookback, indicatorSource: D.indicatorSource, indicatorSourcePeriod: D.indicatorSourcePeriod,
        framaFC: D.framaFC, framaSC: D.framaSC, t3Vf: D.t3Vf, almaOffset: D.almaOffset, almaSigma: D.almaSigma, evalSide: c.side, targetReturn: c.targetPct / 100, minHold: c.minHold,
      };
    },
    screenOnly: { cross: "an Evaluate reads every crossing; fresh or standing is the Screen's question" },
    notOffered: `the page's other signal types (three averages, an average's slope, an indicator against its average, two-leg combos), returns relative to peers, hourly bars, ${NOT_OFFERED}`,
  },
  {
    key: "dualma", kind: "research-dual-ma-evaluate",
    what: "Dual MA's Evaluate: one configuration's backtest on a name, trade by trade: its statistics (trades, win rate, average trade, profit factor, total and annual return, volatility, Sharpe, the deepest drawdown, time in the market, and buy and hold beside them) and each trade's side, entry, exit, bars and return.",
    defaults: { frequency: DUAL_MA_FREQUENCY, datePreset: "", side: "long", targetPct: 0, minHold: 0 },
    // pages/DualMAOptimizer.tsx handleEvaluate (lib/dualMaEvaluate dualMaEvaluateRun): the Evaluate tab's state.
    settings: (c, s) => ({ frequency: c.frequency, biasMAType: s.bias_type, biasLen: s.bias_length, triggerMAType: s.trigger_type, triggerLen: s.trigger_length, slopeMethod: s.slope, slopeLookback: s.slope_lookback,
      slopeMinPct: s.slope_min_pct / 100, allowShort: s.allow_short }),
    trades: "Dual MA's Evaluate is a backtest of the configuration's own entries and exits: longs, and shorts where allow_short is on",
    notOffered: "pairs, a combined basket, a metric as the input series, the projected frequencies (W/D, M/D) and the equity curve: the page itself has those",
  },
];
export const EVALUATE_KEYS = EVALUATE.map((p) => p.key) as [string, ...string[]];

/** The bars a page's Evaluate can be asked for: the page's own, of the three this tool reads. */
const offeredOf = (p: EvaluatePage): readonly string[] => { const own: readonly string[] | undefined = screenOf(p.key).frequencies; return own ? FREQUENCIES.filter((f) => own.includes(f)) : FREQUENCIES; };
/** A page whose Screen already takes `min_hold_bars` has one wait for both (the page's one Min Hold). */
const ownHold = (p: EvaluatePage): boolean => "min_hold_bars" in (screenOf(p.key).settings as z.ZodObject<z.ZodRawShape>).shape;

/** A page whose Screen already takes `signal_side` reads one side for both (the Evaluate tab's Side). */
const ownSide = (p: EvaluatePage): boolean => "signal_side" in (screenOf(p.key).settings as z.ZodObject<z.ZodRawShape>).shape;

/** What a page's entry says of itself, for research_pages. */
export const evaluateEveryRun = (p: EvaluatePage) => (p.trades ? {
  frequency: p.defaults.frequency, frequencies: offeredOf(p), period: null, period_note: screenOf(p.key).noPeriod ?? null, no_side_target_or_wait: p.trades,
} : {
  frequency: p.defaults.frequency, frequencies: offeredOf(p), period: p.defaults.datePreset, periods: PERIODS,
  side: p.defaults.side, ...(ownSide(p) ? { side_is: "the configuration's signal_side: either word sets it" } : {}), target_return_pct: p.defaults.targetPct, min_hold_bars: p.defaults.minHold,
});
/** The settings an Evaluate reads: its Screen's, less the ones that are the Screen's alone. */
export const evaluateSettings = (p: EvaluatePage) => {
  const sc = screenOf(p.key), drop = Object.keys(p.screenOnly ?? {});
  return drop.length ? { ...sc, settings: (sc.settings as z.ZodObject<z.ZodRawShape>).omit(Object.fromEntries(drop.map((k) => [k, true])) as { [k: string]: true }), doc: Object.fromEntries(Object.entries(sc.doc).filter(([k]) => !drop.includes(k))) } : sc;
};

const sig = (v: unknown, n: number) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(n) : null);
const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? sig(v * 100, 4) : null);

export function researchEvaluateTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(EVALUATE.map((p) => [p.key, p]));

  tool("research_evaluate", {
    title: "Research: evaluate",
    description: [
      "One configuration of a Research page on the names given, signal by signal: the page's own Evaluate. For each name: how many times the signal fired, and at each horizon (1W to 1Y) the share that reached the target, the share that ended the right way, the average and median return, its t-statistic and the average worst move against; then the signals, newest first, with date, entry and each horizon's return. dualma is a backtest: its statistics and trades, with no side, target or wait.",
      "`page` and `settings` name the configuration, the same one research_screen takes (research_pages lists them; anything left out is the page's default). `side` is the way each signal is traded (the page's own unless given; the same thing as a configuration's `signal_side`), `target_return_pct` the move that counts as a hit, `min_hold_bars` the bars a new signal waits after the last.",
      "Returns are the price's own move in percent, so a short wins on a negative one. research_optimize says which configuration was best; this is one's whole record, and one picked for its record flatters itself.",
      "Up to 20 names a call (`tickers`, or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(EVALUATE_KEYS), tickers: z.array(z.string()).max(200).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(24)])).optional(),
      side: z.enum(SIDES).optional(), target_return_pct: z.number().min(0.1).max(200).optional(), min_hold_bars: z.number().int().min(0).max(252).optional(),
      signals: z.number().int().min(0).max(500).default(20), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Research: evaluate" },
  }, (async (a: {
    page: string; tickers?: string[]; list?: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean | string[]>;
    side?: "long" | "short"; target_return_pct?: number; min_hold_bars?: number; signals: number; fresh: boolean;
  }, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Evaluate run for "${a.page}": one of ${EVALUATE_KEYS.join(", ")}`);
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    // The configuration is the page's Screen's: its settings, its refusals, its name.
    const sc = screenOf(p.key);
    // A setting that is the Screen's alone, and what a backtest has none of: said before anything runs.
    for (const [key, why] of Object.entries(p.screenOnly ?? {})) if (a.settings?.[key] != null) throw new Error(`${a.page}'s Evaluate doesn't read ${key}: ${why}`);
    if (p.trades) {
      const given = [["side", a.side], ["target_return_pct", a.target_return_pct], ["min_hold_bars", a.min_hold_bars]].filter(([, v]) => v != null).map(([k]) => k);
      if (given.length) throw new Error(`${a.page} has no ${given.join(", ")}: ${p.trades}`);
      if (a.period && sc.noPeriod) throw new Error(`${a.page} has no period: ${sc.noPeriod}`);
    }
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
    if (a.frequency && !offered.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${offered.join(" and ")}`);
    const D = p.defaults;
    const c: EvaluateAsk = { frequency: a.frequency ?? D.frequency, period: a.period ?? D.datePreset, side: sided ? sc.asked(s).signal_side : a.side ?? D.side, targetPct: a.target_return_pct ?? D.targetPct, minHold: hold ? s.min_hold_bars : a.min_hold_bars ?? D.minHold };
    const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 20, ctx);
    const book = new Map((await k.workbook(k.api)).map((n) => [k.upper(n.ticker), n]));
    const metas = names.map((t) => ({ ticker: t, name: book.get(t)?.name ?? t }));
    const t = await tryRun(p.kind, p.trades ? { list: metas, settings: p.settings(c, s) } : { list: metas, datePreset: c.period, settings: p.settings(c, s) }, a.fresh, ctx);
    const asked = p.trades ? { page: p.key, names: names.length, frequency: c.frequency, ...sc.asked(s) }
      : { page: p.key, names: names.length, frequency: c.frequency, period: c.period, side: c.side, target_return_pct: c.targetPct, min_hold_bars: c.minHold, ...Object.fromEntries(Object.entries(sc.asked(s)).filter(([key]) => !(key in (p.screenOnly ?? {})))) };
    const configuration = sc.label(s, { frequency: c.frequency, period: c.period, firingFilter: "recent", firingBars: 0 }, names.length);
    if (t.status === "running") return { asked, configuration, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_evaluate again with the same arguments to read it (or start_job, which waits)" };
    const rows = ((t.data as { rows?: Row[] })?.rows ?? []);
    const done = rows.filter((r) => !r.none);
    // A backtest: its statistics in percent, and its trades newest first.
    if (p.trades) return {
      asked, configuration, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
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
      asked, configuration, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.note ? { note: t.note } : {}),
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
