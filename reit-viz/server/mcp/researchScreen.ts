// A Research page's Screen through the connector (docs/mcp-full-app-plan.md, step B4): which names fire one
// configuration now.
//
//   research_screen   a page, the names, and one configuration of that page: the names firing it
//
// On the page this is "Screen this config": a run on one configuration that keeps the names whose signal fired on
// the latest bar or within a few bars. The nightly screens already run every page's screen (server/alerts/adapters.ts),
// from the spec the page's "Alert me" saves. So a page joins by one entry in SCREENS below: its nightly kind, the
// configuration's settings (a strict object whose defaults are the page's own), and the spec, built by the page's
// own spec builder (a pure module the page's "Alert me" calls too) from the page's defaults and what was asked.
// The run is a try (server/alerts/tryRun.ts): nothing is saved, recorded or posted.
import { z } from "zod";
import { MA_CROSS_PRESETS } from "@/lib/maCrossDefaults";
import { createDateRangeFromPreset } from "@/lib/forwardReturns";
import { defaultInputSelection } from "@/lib/optimizerInputDefaults";
import { RSI_CATEGORIES, RSI_REGIME_DEFAULTS, RSI_SCREEN_DEFAULTS, rsiRegimeResample, rsiScreenOf, rsiScreenSpec } from "@/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS, OSC_FAMILIES, OSC_SCREEN_DEFAULTS, STOCH_SIGNAL_MODES, ewoCfgLabel, oscScreenSpec, stochCfgLabel, type OscScreen } from "@/lib/oscillatorsDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_KIND_LABELS, SLOW_STOCH_SCREEN_DEFAULTS, SLOW_STOCH_SIGNAL_KINDS, slowStochFreqKey, slowStochScreenOf, slowStochScreenSpec } from "@/lib/slowStochDefaults";
import { ROC_DEFAULTS, ROC_SCREEN_DEFAULTS, ROC_SIGNAL_TYPES, rocConfigOf, rocScreenOf, rocScreenSpec, rocTimeframe } from "@/lib/rocDefaults";
import { TVA_DEFAULTS, TVA_FREQS, TVA_SCREEN_DEFAULTS, TVA_SIGNAL_KEYS, TVA_SIGNAL_TYPES, tvaParamsOf, tvaResample, tvaScreenOf, tvaScreenSpec } from "@/lib/tvaDefaults";
import { GRID_PRESETS as HARSI_GRIDS, HARSI_DEFAULTS, HARSI_SCREEN_DEFAULTS, SIGNAL_KINDS as HARSI_SIGNAL_KINDS, harsiCfgName, harsiResample, harsiScreenSpec, parseHarsiConfig } from "@/lib/harsiDefaults";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;

const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
/** The date ranges a screen can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
const PERIODS = MA_CROSS_PRESETS;

/** What every screen is asked beside the configuration: the bars, the range the indicator is read over, and how
 *  recent a signal has to be. `today` is the page's "Firing today" (the latest bar), `recent` its "Fired recently". */
export interface ScreenAsk { frequency: string; period: string; firingFilter: "today" | "recent"; firingBars: number }

export interface ScreenPage {
  /** The page's key in the Research hub, which shared/mcpCoverage.json lists it under. */
  key: string;
  /** The nightly screen that runs it (server/alerts/adapters.ts ADAPTERS). */
  kind: string;
  /** The page's address, its name on a saved screen ("<title> · <configuration>"), and the kind of its presets
   *  (lib/alerts alertPresetKey): what the page's "Alert me" saves a screen with. */
  route: string; title: string; preset: string;
  /** The page's own state a saved screen reopens with, beside the names and the bars (scopePreset): the keys the
   *  page's restore reads. */
  reopen?(s: Row): Row;
  /** Where the page's restore differs on the names and the bars: its own key for "the names one by one", and
   *  whether it keeps the price input in its state (Oscillators keeps an input only when it is a metric). */
  scope?: { basketModeKey?: string; input?: false };
  /** What one configuration is and when a name counts as firing it. */
  what: string;
  /** The page's own defaults for what every screen is asked. */
  defaults: { frequency: string; datePreset: string; firingBars: number };
  frequencies?: readonly string[];
  /** The configuration: a strict object, each default the page's. */
  settings: z.ZodObject<z.ZodRawShape>;
  /** A line for every setting. */
  doc: Record<string, string>;
  /** The run list carries each name's classification (the page's run reads it). */
  classified: boolean;
  /** The settings that have to make sense together: a reason, or nothing. */
  refuse?(s: Row): string | undefined;
  /** The configuration's name, as the page names it. */
  label(s: Row): string;
  /** What the page's "Alert me" saves for this screen: the nightly kind's spec. */
  spec(c: ScreenAsk, s: Row, tickers: Meta[]): Row;
  /** The configuration as the answer repeats it. */
  asked(s: Row): Row;
  /** What the page does that a screen here doesn't. */
  notOffered: string;
  /** What to know before reading this configuration's answer: said with it, or nothing. */
  caution?(s: Row): string | undefined;
}

/** The Oscillators page's screen of what was asked, named as its sweep names the configuration. */
const oscScreenOfSettings = (s: Row): OscScreen => (s.family === "ewo"
  ? { family: "ewo", fast: s.ewo_fast, slow: s.ewo_slow, thr: s.ewo_threshold_pct, label: ewoCfgLabel(s.ewo_fast, s.ewo_slow, s.ewo_threshold_pct) }
  : { family: "stoch", kLen: s.k_period, sk: s.smooth_k, sd: s.smooth_d, os: s.oversold, ob: s.overbought, label: stochCfgLabel(s.close_only, s.k_period, s.smooth_k, s.smooth_d, s.oversold, s.overbought) });

/** The Slow Stochastic page's screen of what was asked. */
const slowStochScreenOfSettings = (s: Row) => slowStochScreenOf(s.signal, { kLength: s.k_length, smoothK: s.smooth_k, smoothD: s.smooth_d, obThreshold: s.overbought, osThreshold: s.oversold });

/** The ROC page's screen of what was asked: the signal type's configuration as the sweep makes it. */
const rocScreenOfSettings = (s: Row) => rocScreenOf(rocConfigOf(s.signal, { period: s.roc_period, slowPeriod: s.slow_period, threshold: s.threshold_pct / 100, slopeLookback: s.slope_lookback }));

/** The TVA page's screen of what was asked. */
const tvaScreenOfSettings = (s: Row) => tvaScreenOf(tvaParamsOf(s.signal, { length: s.length, smo: s.smoothing, mult: s.multiplier, threshold: s.threshold }));

/** The HARSI page's screen of what was asked: the configuration's key and name as the sweep writes them, read by
 *  the page's own parser on the grid the page opens with (which fills what the signal doesn't read). */
const harsiScreenOfSettings = (s: Row) => {
  const name = harsiCfgName(s.signal, { cl: s.candle_length, rl: s.rsi_length, sl: s.stoch_length, sk: s.smooth_k, sd: s.smooth_d, ob: s.overbought, os: s.oversold, cs: s.candle_smoothing, conf: s.confirmation, lb: s.lookback });
  return parseHarsiConfig({ kind: s.signal, configKey: name.key, configLabel: name.label }, HARSI_GRIDS[HARSI_DEFAULTS.gridSize])!;
};
/** The settings each HARSI signal reads, in the answer's order. */
const HARSI_READS: Record<string, string[]> = {
  rsi_threshold: ["candle_length", "rsi_length", "overbought", "oversold", "candle_smoothing"],
  stoch_kd_cross: ["candle_length", "rsi_length", "stoch_length", "smooth_k", "smooth_d", "overbought", "oversold", "candle_smoothing"],
  ha_flip: ["candle_length", "candle_smoothing", "confirmation"],
  composite: ["candle_length", "rsi_length", "stoch_length", "smooth_k", "smooth_d", "overbought", "oversold", "lookback", "candle_smoothing"],
};

/** The pages a tool runs Screen on. Exported for the tests and for research_pages. */
export const SCREENS: ScreenPage[] = [
  {
    key: "rsi", kind: "rsi-regime-signal",
    route: "/rsi-regime", title: "RSI Regime", preset: "rsi-regime",
    what: "One RSI configuration (a period, an oversold and an overbought level) and one `signal`: a zone the RSI enters (oversold, neutral_low, neutral, neutral_high, overbought: neutral is within five points of the two levels' midpoint) or a crossing of a level (enter_oversold, exit_oversold, enter_overbought, exit_overbought). A name fires when that signal's last occurrence is recent enough. The overbought zone and both overbought crossings are read as sells, the rest as buys.",
    defaults: { frequency: RSI_REGIME_DEFAULTS.frequency, datePreset: RSI_REGIME_DEFAULTS.datePreset, firingBars: RSI_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      rsi_period: z.number().int().min(2).max(100).default(RSI_SCREEN_DEFAULTS.period),
      oversold: z.number().int().min(1).max(49).default(RSI_SCREEN_DEFAULTS.os),
      overbought: z.number().int().min(51).max(99).default(RSI_SCREEN_DEFAULTS.ob),
      signal: z.enum(Object.keys(RSI_CATEGORIES) as [string, ...string[]]).default(RSI_SCREEN_DEFAULTS.category),
    }).strict(),
    doc: {
      rsi_period: "the RSI's period in bars (the page's sweep reads 7, 14 and 21)",
      oversold: "the oversold level (the sweep reads 20 to 35)",
      overbought: "the overbought level (the sweep reads 65 to 80)",
      signal: `which signal of the configuration: ${Object.entries(RSI_CATEGORIES).map(([k, v]) => `${k} (${v.direction})`).join(", ")}`,
    },
    classified: true,
    label: (s) => rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal).label,
    // pages/RSIRegimeOptimizer.tsx "Alert me" getSpec (lib/rsiRegimeDefaults rsiScreenSpec): the page's state, here
    // its defaults with what was asked. The names run one by one, as a list picked on the page does.
    spec: (c, s, tickers) => {
      const D = RSI_REGIME_DEFAULTS;
      return rsiScreenSpec({
        tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          runMode: "basket", pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: defaultInputSelection,
          frequency: c.frequency, resampleMode: rsiRegimeResample(c.frequency), returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn,
        },
        screen: rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal), firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({ rsi_period: s.rsi_period, oversold: s.oversold, overbought: s.overbought, signal: s.signal }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
  {
    key: "oscillators", kind: "oscillators-signal",
    route: "/oscillators", title: "Oscillators", preset: "osc",
    scope: { basketModeKey: "basketRunMode", input: false },
    reopen: (s) => ({ subMode: s.family, ...(s.family === "stoch" ? { stochSignalMode: s.stoch_signals, ...(s.close_only ? { stochCloseOnly: true } : {}) } : {}) }),
    what: "One configuration of the slow Stochastic (`family: stoch`: a period, the %K and %D smoothings, an oversold and an overbought level) or of the Elliott Wave Oscillator (`family: ewo`: a fast and a slow length and a threshold in percent). The Stochastic's signal is `stoch_signals`: %K crossing up out of oversold (a buy) or down out of overbought (a sell), or %K crossing %D while both sit in the zone. A name fires when the configuration's last signal, either side, is recent enough; `side` keeps one.",
    defaults: { frequency: OSCILLATORS_DEFAULTS.frequency, datePreset: OSCILLATORS_DEFAULTS.datePreset, firingBars: OSC_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      family: z.enum(OSC_FAMILIES).default(OSCILLATORS_DEFAULTS.subMode as "stoch"),
      k_period: z.number().int().min(2).max(200).default(OSC_SCREEN_DEFAULTS.stochK),
      smooth_k: z.number().int().min(1).max(50).default(OSC_SCREEN_DEFAULTS.stochSmoothK),
      smooth_d: z.number().int().min(1).max(50).default(OSC_SCREEN_DEFAULTS.stochSmoothD),
      oversold: z.number().min(1).max(49).default(OSC_SCREEN_DEFAULTS.stochOS),
      overbought: z.number().min(51).max(99).default(OSC_SCREEN_DEFAULTS.stochOB),
      stoch_signals: z.enum(STOCH_SIGNAL_MODES).default(OSCILLATORS_DEFAULTS.stochSignalMode as "cross_out_of_band"),
      close_only: z.boolean().default(false),
      ewo_fast: z.number().int().min(1).max(200).default(OSC_SCREEN_DEFAULTS.ewoFast),
      ewo_slow: z.number().int().min(2).max(400).default(OSC_SCREEN_DEFAULTS.ewoSlow),
      ewo_threshold_pct: z.number().min(0).max(20).default(OSC_SCREEN_DEFAULTS.ewoThreshPct),
    }).strict(),
    doc: {
      family: "stoch (the slow Stochastic) or ewo (the Elliott Wave Oscillator)",
      k_period: "the Stochastic's period in bars (the sweep reads 5, 14 and 21)",
      smooth_k: "the %K smoothing (the sweep reads 1, 3 and 5)",
      smooth_d: "the %D smoothing (the sweep reads 3 and 5)",
      oversold: "the Stochastic's oversold level (the sweep reads 15 to 25)",
      overbought: "the Stochastic's overbought level (the sweep reads 75 to 85)",
      stoch_signals: "cross_out_of_band (%K crossing up through oversold is a buy, down through overbought a sell) or k_crosses_d_in_zone (%K crossing %D while both sit in the zone); the Stochastic only",
      close_only: "read the Stochastic on closes alone",
      ewo_fast: "the EWO's fast length (the sweep reads 2 to 100)",
      ewo_slow: "the EWO's slow length, over the fast one (the sweep reads 4 to 200)",
      ewo_threshold_pct: "the EWO's threshold, in percent of price (the sweep reads 0 to 2)",
    },
    classified: false,
    refuse: (s) => (s.family === "ewo" && s.ewo_fast >= s.ewo_slow ? "ewo_fast has to be under ewo_slow" : undefined),
    label: (s) => oscScreenOfSettings(s).label,
    // pages/Oscillators.tsx "Alert me" getSpec (lib/oscillatorsDefaults oscScreenSpec): the page's state, here its
    // defaults with what was asked.
    spec: (c, s, tickers) => oscScreenSpec({
      tickerList: tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false }, dateRange: createDateRangeFromPreset(c.period),
      pairTickerA: "", pairTickerB: "", frequency: c.frequency, stochSignalMode: s.stoch_signals, screen: oscScreenOfSettings(s),
      firingFilter: c.firingFilter, firingBars: c.firingBars, closeOnly: s.family === "stoch" && s.close_only,
    }),
    asked: (s) => (s.family === "ewo"
      ? { family: "ewo", ewo_fast: s.ewo_fast, ewo_slow: s.ewo_slow, ewo_threshold_pct: s.ewo_threshold_pct }
      : { family: "stoch", k_period: s.k_period, smooth_k: s.smooth_k, smooth_d: s.smooth_d, oversold: s.oversold, overbought: s.overbought, stoch_signals: s.stoch_signals, ...(s.close_only ? { close_only: true } : {}) }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
  {
    key: "slowstoch", kind: "slow-stoch-signal",
    route: "/slow-stoch-optimizer", title: "Slow Stoch", preset: "slowstoch",
    reopen: (s) => ({ signalKind: s.signal, minHold: s.min_hold_bars, ...(s.close_only ? { stochCloseOnly: true } : {}) }),
    what: `One Slow Stochastic configuration (a %K length, the %K and %D smoothings, an overbought and an oversold level) and one \`signal\`: ${SLOW_STOCH_SIGNAL_KINDS.map((k) => `${k} (${SLOW_STOCH_KIND_LABELS[k]})`).join(", ")}. A K-D cross reads no levels, and a K threshold cross no %D smoothing. A name fires when the configuration's last signal, either side, is recent enough; \`side\` keeps one.`,
    defaults: { frequency: SLOW_STOCH_DEFAULTS.frequency, datePreset: SLOW_STOCH_DEFAULTS.datePreset, firingBars: SLOW_STOCH_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      signal: z.enum(SLOW_STOCH_SIGNAL_KINDS).default(SLOW_STOCH_SCREEN_DEFAULTS.signalKind as "kd_cross_in_zone"),
      k_length: z.number().int().min(2).max(200).default(SLOW_STOCH_SCREEN_DEFAULTS.kLength),
      smooth_k: z.number().int().min(1).max(50).default(SLOW_STOCH_SCREEN_DEFAULTS.smoothK),
      smooth_d: z.number().int().min(1).max(50).default(SLOW_STOCH_SCREEN_DEFAULTS.smoothD),
      overbought: z.number().min(51).max(99).default(SLOW_STOCH_SCREEN_DEFAULTS.obThreshold),
      oversold: z.number().min(1).max(49).default(SLOW_STOCH_SCREEN_DEFAULTS.osThreshold),
      close_only: z.boolean().default(SLOW_STOCH_DEFAULTS.closeOnly),
      min_hold_bars: z.number().int().min(0).max(250).default(SLOW_STOCH_DEFAULTS.minHold),
    }).strict(),
    doc: {
      signal: "kd_cross (%K crossing %D), k_threshold (%K crossing the overbought or oversold level) or kd_cross_in_zone (%K crossing %D inside a zone)",
      k_length: "the %K length in bars",
      smooth_k: "the %K smoothing",
      smooth_d: "the %D smoothing (a K threshold cross reads none)",
      overbought: "the overbought level (a K-D cross reads none)",
      oversold: "the oversold level (a K-D cross reads none)",
      close_only: "read the Stochastic on closes alone",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
    },
    classified: false,
    label: (s) => slowStochScreenOfSettings(s).label,
    // pages/SlowStochOptimizer.tsx "Alert me" getSpec (lib/slowStochDefaults slowStochScreenSpec): the page's state,
    // here its defaults with what was asked. The input is the price itself (no variant).
    spec: (c, s, tickers) => {
      const D = SLOW_STOCH_DEFAULTS;
      return slowStochScreenSpec({
        tickerList: tickers, basketObj: null, range: { datePreset: c.period, rollingEnd: false },
        state: { mode: "basket", frequency: c.frequency, freqKey: slowStochFreqKey(c.frequency), dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
        variant: null, closeOnly: s.close_only, screen: slowStochScreenOfSettings(s),
        sweep: { targetReturn: D.targetReturn, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: s.min_hold_bars },
        firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({ signal: s.signal, k_length: s.k_length, smooth_k: s.smooth_k, smooth_d: s.smooth_d, overbought: s.overbought, oversold: s.oversold, ...(s.close_only ? { close_only: true } : {}), min_hold_bars: s.min_hold_bars }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
  },
  {
    key: "roc", kind: "roc-signal",
    route: "/roc-optimizer", title: "ROC", preset: "roc",
    reopen: (s) => ({ signalType: s.signal, minHold: s.min_hold_bars }),
    what: "One rate-of-change configuration: a `signal` type and what it reads. zero_cross: the ROC over `roc_period` bars crossing 0 (up is the long side). threshold_cross: crossing up through +`threshold_pct` (long) or down through −`threshold_pct` (short). threshold_reversion: coming back inside a level it was beyond. fast_slow_cross: the ROC over `roc_period` crossing the ROC over `slow_period`. slope_curvature: the ROC's change over `slope_lookback` bars, or the change of that, turning up or down. A name fires when the configuration's last signal, either side, is recent enough; `side` keeps one.",
    defaults: { frequency: ROC_DEFAULTS.frequency, datePreset: ROC_DEFAULTS.datePreset, firingBars: ROC_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      signal: z.enum(ROC_SIGNAL_TYPES).default(ROC_DEFAULTS.signalType as "zero_cross"),
      roc_period: z.number().int().min(1).max(400).default(ROC_DEFAULTS.period),
      slow_period: z.number().int().min(2).max(400).default(ROC_DEFAULTS.slowPeriod),
      threshold_pct: z.number().min(0.1).max(100).default(ROC_DEFAULTS.threshold * 100),
      slope_lookback: z.number().int().min(1).max(60).default(ROC_DEFAULTS.slopeLookback),
      min_hold_bars: z.number().int().min(0).max(250).default(ROC_DEFAULTS.minHold),
    }).strict(),
    doc: {
      signal: `one of ${ROC_SIGNAL_TYPES.join(", ")}`,
      roc_period: "the ROC's period in bars (the sweep reads 5 to 200); the fast one of a fast_slow_cross",
      slow_period: "the slow ROC's period, over `roc_period`; fast_slow_cross only",
      threshold_pct: "the level in percent (the sweep reads 2, 5 and 10); threshold_cross and threshold_reversion only",
      slope_lookback: "bars the slope is read over (the sweep reads 3, 5 and 10); slope_curvature only",
      min_hold_bars: "bars after a signal in which the next one on its side isn't counted",
    },
    classified: false,
    refuse: (s) => (s.signal === "fast_slow_cross" && s.roc_period >= s.slow_period ? "roc_period has to be under slow_period" : undefined),
    label: (s) => rocScreenOfSettings(s).label,
    // pages/ROCOptimizer.tsx "Alert me" getSpec (lib/rocDefaults rocScreenSpec): the page's state, here its
    // defaults with what was asked. The basis stays absolute: it changes returns, never which names fire.
    spec: (c, s, tickers) => {
      const D = ROC_DEFAULTS;
      return rocScreenSpec({
        tickersToRun: tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          mode: "basket", pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: defaultInputSelection,
          timeframeMode: rocTimeframe(c.frequency), frequency: c.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel,
        },
        screen: rocScreenOfSettings(s), sweep: { returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: s.min_hold_bars },
        firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({
      signal: s.signal, roc_period: s.roc_period, ...(s.signal === "fast_slow_cross" ? { slow_period: s.slow_period } : {}),
      ...(s.signal === "threshold_cross" || s.signal === "threshold_reversion" ? { threshold_pct: s.threshold_pct } : {}),
      ...(s.signal === "slope_curvature" ? { slope_lookback: s.slope_lookback } : {}), min_hold_bars: s.min_hold_bars,
    }),
    notOffered: "hourly bars, pairs, a combined basket and a metric as the input series: the page itself runs those",
    // lib/rocSweep's grid lists (BULL_CATEGORIES, BEAR_CATEGORIES), which the Screen and its nightly alert read, put
    // the two reversion signals on the other side from the detectors' own words (lib/rocSignalDetect SIGNAL_META),
    // which the Optimize table shows. The page's, said here and not changed.
    caution: (s) => (s.signal === "threshold_reversion"
      ? "on this page's Screen a reversion's sides are the reverse of its Optimize table's: `long` here is the ROC falling back inside +threshold (Optimize calls that a sell), `short` the ROC coming back up inside −threshold (Optimize: a buy). Which names fire is the same either way"
      : undefined),
  },
  {
    key: "tva", kind: "tva-signal",
    route: "/tva-optimizer", title: "TVA", preset: "tva",
    what: `One Trend / Volume / Amplitude configuration (a length, a smoothing, a multiplier) and one \`signal\`: ${TVA_SIGNAL_TYPES.map((t) => `${t.key} (${t.label})`).join(", ")}. regime: the oscillator crossing 0, up is the long side. threshold_cross: bull pressure crossing up through \`threshold\` × the envelope is long, bear pressure doing so is short. divergence: bull pressure crossing bear pressure. A name fires when the configuration's last signal, either side, is recent enough; \`side\` keeps one. The page keeps only names its sweep of that signal type gives a result for, so a name with too little history or too few signals isn't listed.`,
    defaults: { frequency: TVA_DEFAULTS.frequency, datePreset: TVA_DEFAULTS.datePreset, firingBars: TVA_SCREEN_DEFAULTS.firingBars },
    frequencies: TVA_FREQS,
    settings: z.object({
      signal: z.enum(TVA_SIGNAL_KEYS).default(TVA_SCREEN_DEFAULTS.signalType as "regime"),
      length: z.number().int().min(2).max(250).default(TVA_SCREEN_DEFAULTS.length),
      smoothing: z.number().int().min(1).max(100).default(TVA_SCREEN_DEFAULTS.smo),
      multiplier: z.number().min(0.5).max(50).default(TVA_SCREEN_DEFAULTS.mult),
      threshold: z.number().min(0.05).max(3).default(TVA_SCREEN_DEFAULTS.threshold),
    }).strict(),
    doc: {
      signal: "regime, threshold_cross or divergence",
      length: "the oscillator's length in bars (the sweep reads 10 to 50)",
      smoothing: "the smoothing (the sweep reads 3, 5 and 10)",
      multiplier: "the envelope's multiplier (the sweep reads 3 to 10)",
      threshold: "the share of the envelope a pressure has to cross (the sweep reads 0.3 to 0.9); threshold_cross only",
    },
    classified: false,
    label: (s) => tvaScreenOfSettings(s).label,
    // pages/TVAOptimizer.tsx "Alert me" getSpec (lib/tvaDefaults tvaScreenSpec): the page's state, here its
    // defaults with what was asked. The input is the price itself (no variant).
    spec: (c, s, tickers) => tvaScreenSpec({
      tickerEntries: tickers, combinedBasketDef: null, range: { datePreset: c.period, rollingEnd: false },
      state: { runMode: "basket", resampleMode: tvaResample(c.frequency), frequency: c.frequency, dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
      variant: null, screen: tvaScreenOfSettings(s), targetReturn: TVA_DEFAULTS.targetReturn, firingFilter: c.firingFilter, firingBars: c.firingBars,
    }),
    asked: (s) => ({ signal: s.signal, length: s.length, smoothing: s.smoothing, multiplier: s.multiplier, ...(s.signal === "threshold_cross" ? { threshold: s.threshold } : {}) }),
    notOffered: "pairs, a combined basket and another input series: the page itself runs those",
    // lib/tva: bull pressure is the smoothed oscillator plus the multiplier × its deviation, bear pressure the same
    // minus it, so bull − bear is never under 0 and the two don't cross. The page's, said here and not changed.
    caution: (s) => (s.signal === "divergence"
      ? "as the page defines it this signal doesn't fire: bull pressure is the oscillator plus the multiplier × its deviation and bear pressure the oscillator minus it, so the two don't cross. Its sweep finds no signals, so no name is listed"
      : undefined),
  },
  {
    key: "harsi", kind: "harsi-signal",
    route: "/harsi-optimizer", title: "HARSI", preset: "harsi",
    reopen: (s) => ({ signalKind: s.signal }),
    what: "One Heikin-Ashi RSI configuration and one `signal`. The RSI is centred on 0 (−50 to 50), so the levels are around ±20. rsi_threshold: the RSI coming back up through `oversold` is the long side, back down through `overbought` the short side. stoch_kd_cross: the Stochastic of it, %K crossing up through %D with both under `oversold` (long), or down with both over `overbought` (short). ha_flip: the Heikin-Ashi candle changing colour and holding it for `confirmation` bars. composite: the RSI at or under `oversold` while %K was under %D within `lookback` bars is long, at or over `overbought` while %K was over %D is short, once a change of state. A name fires when the configuration's last signal, either side, is recent enough; `side` keeps one.",
    defaults: { frequency: HARSI_DEFAULTS.frequency, datePreset: HARSI_DEFAULTS.datePreset, firingBars: HARSI_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      signal: z.enum(HARSI_SIGNAL_KINDS as [string, ...string[]]).default(HARSI_SCREEN_DEFAULTS.signalKind),
      candle_length: z.number().int().min(2).max(200).default(HARSI_SCREEN_DEFAULTS.candleLength),
      rsi_length: z.number().int().min(2).max(200).default(HARSI_SCREEN_DEFAULTS.rsiLength),
      stoch_length: z.number().int().min(2).max(200).default(HARSI_SCREEN_DEFAULTS.stochLength),
      smooth_k: z.number().int().min(1).max(50).default(HARSI_SCREEN_DEFAULTS.smoothK),
      smooth_d: z.number().int().min(1).max(50).default(HARSI_SCREEN_DEFAULTS.smoothD),
      overbought: z.number().int().min(1).max(49).default(HARSI_SCREEN_DEFAULTS.ob),
      oversold: z.number().int().min(-49).max(-1).default(HARSI_SCREEN_DEFAULTS.os),
      candle_smoothing: z.number().int().min(1).max(50).default(HARSI_DEFAULTS.candleSmoothing),
      confirmation: z.number().int().min(0).max(20).default(HARSI_SCREEN_DEFAULTS.confirmation),
      lookback: z.number().int().min(1).max(60).default(HARSI_SCREEN_DEFAULTS.lookback),
    }).strict(),
    doc: {
      signal: "rsi_threshold, stoch_kd_cross, ha_flip or composite",
      candle_length: "the Heikin-Ashi candles' RSI length in bars (the sweep reads 8 to 28)",
      rsi_length: "the RSI line's length (the sweep reads 5 to 14); not read by ha_flip",
      stoch_length: "the Stochastic's length (the sweep reads 10 to 21); stoch_kd_cross and composite",
      smooth_k: "the %K smoothing; stoch_kd_cross and composite",
      smooth_d: "the %D smoothing; stoch_kd_cross and composite",
      overbought: "the overbought level on the centred RSI, above 0 (the sweep reads 15 to 30); not read by ha_flip",
      oversold: "the oversold level on the centred RSI, below 0 (the sweep reads −15 to −30); not read by ha_flip",
      candle_smoothing: "the candles' open smoothing (the sweep reads 1 to 10)",
      confirmation: "bars the new colour has to hold; ha_flip only",
      lookback: "bars back in which %K has to have been on that side of %D; composite only",
    },
    classified: false,
    label: (s) => harsiScreenOfSettings(s).label,
    // pages/HarsiOptimizer.tsx "Alert me" getSpec (lib/harsiDefaults harsiScreenSpec): the page's state, here its
    // defaults with what was asked. The candle smoothing is the page's own setting, which a screened flip sets too.
    spec: (c, s, tickers) => {
      const D = HARSI_DEFAULTS;
      return harsiScreenSpec({
        tickerList: tickers, combinedBasket: null, range: { datePreset: c.period, rollingEnd: false },
        state: { runMode: "basket", frequency: c.frequency, resampleMode: harsiResample(c.frequency), dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
        variant: null, screen: harsiScreenOfSettings(s), firing: { candleSmoothing: s.candle_smoothing, rsiSmoothed: D.rsiSmoothed, stochFit: D.stochFit },
        firingFilter: c.firingFilter, firingBars: c.firingBars,
      });
    },
    asked: (s) => ({ signal: s.signal, ...Object.fromEntries(HARSI_READS[s.signal].map((key) => [key, s[key]])) }),
    notOffered: "hourly bars, pairs, a combined basket, a metric as the input series, and the page's unsmoothed RSI and Stochastic fit: the page itself runs those",
  },
];

export const SCREEN_KEYS = SCREENS.map((p) => p.key) as [string, ...string[]];

/** What a page's entry says of itself, for research_pages. */
export const screenEveryRun = (p: ScreenPage) => ({
  frequency: p.defaults.frequency, period: p.defaults.datePreset, fired: "recent", within_bars: p.defaults.firingBars,
  frequencies: p.frequencies ?? FREQUENCIES, periods: PERIODS, fired_choices: ["recent", "latest_bar"],
});

/** What research_screen and save_research_screen both take. */
interface ScreenArgs {
  page: string; tickers?: string[]; list?: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean>;
  fired: "recent" | "latest_bar"; within_bars?: number;
}

/** The names and the bars a saved screen reopens its page on, in the keys the page's restore reads: a list picked
 *  on the page, run name by name, on the price itself. */
export const scopePreset = (p: ScreenPage, names: string[], frequency: string): Row => ({
  mode: "basket", basketTickers: names, [p.scope?.basketModeKey ?? "basketMode"]: "stocks", frequency,
  ...(p.scope?.input === false ? {} : { inputSelection: defaultInputSelection }),
});

/** What the screen and the save share: one reading of what was asked, and the try. */
function screenKit(k: Kit) {
  const { upper, workbook } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(SCREENS.map((p) => [p.key, p]));

  /** What a call asks for, read once for the screen and for the save: the page, its settings, the bars and the
   *  window, and the names as the page's run list. */
  const readAsk = async (a: ScreenArgs, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Screen run for "${a.page}": one of ${SCREEN_KEYS.join(", ")}`);
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = p.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    if (a.frequency && p.frequencies && !p.frequencies.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${p.frequencies.join(" and ")}`);
    // "Within N bars" belongs to `recent`: with latest_bar it would be taken and quietly dropped.
    if (a.fired === "latest_bar" && a.within_bars != null) throw new Error("within_bars goes with fired: recent; latest_bar is the newest bar alone");
    const c: ScreenAsk = {
      frequency: a.frequency ?? p.defaults.frequency, period: a.period ?? p.defaults.datePreset,
      firingFilter: a.fired === "latest_bar" ? "today" : "recent", firingBars: a.within_bars ?? p.defaults.firingBars,
    };
    const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 300, ctx);
    const book = new Map((await workbook(k.api)).map((n) => [upper(n.ticker), n]));
    // The page's run list: a workbook name with its classification where the run reads it, any other by its symbol.
    const metas: Meta[] = names.map((t) => (p.classified ? (book.get(t) as Meta | undefined) ?? { ticker: t, name: t } : { ticker: t, name: book.get(t)?.name ?? t }));
    return { p, s, c, names, metas };
  };
  /** The answer's `asked`, its configuration and what to know of it. */
  const headOf = (p: ScreenPage, s: Row, c: ScreenAsk, names: string[], fired: "recent" | "latest_bar") => {
    const asked = {
      page: p.key, names: names.length, frequency: c.frequency, period: c.period, ...p.asked(s),
      fired, ...(fired === "recent" ? { within_bars: c.firingBars } : {}),
    };
    const caution = p.caution?.(s);
    return { asked, configuration: p.label(s), ...(caution ? { caution } : {}) };
  };

  return { readAsk, headOf, tryRun };
}

export function researchScreenTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { readAsk, headOf, tryRun } = screenKit(k);

  tool("research_screen", {
    title: "Research: screen",
    description: [
      "Which of the names given are firing one configuration of a Research page now: the page's own Screen (\"Screen this config\"), run by the page's code as its nightly screen runs it. Nothing is saved, recorded or posted.",
      "`page` and `settings` name the configuration; research_pages lists each page's settings, and anything left out is the page's own default. research_optimize says which configuration was best on a name's past; this says who is firing one today.",
      "`fired: recent` (the default) keeps the names whose signal fired within `within_bars` bars (the page's own count unless given); `latest_bar` only those firing on the newest bar. The answer lists the names that fired, each with its side, the bar it fired on and how long ago; a name that isn't listed did not fire or has too little history.",
      "Up to 300 names a call (`tickers`, or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(SCREEN_KEYS), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      fired: z.enum(["recent", "latest_bar"]).default("recent"), within_bars: z.number().int().min(0).max(252).optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "Research: screen" },
  }, (async (a: ScreenArgs & { fresh: boolean; side?: "long" | "short"; limit: number }, ctx: Ctx) => {
    const { p, s, c, names, metas } = await readAsk(a, ctx);
    const t = await tryRun(p.kind, p.spec(c, s, metas), a.fresh, ctx);
    const head = headOf(p, s, c, names, a.fired);
    if (t.status === "running") return { ...head, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_screen again with the same arguments to read it (or start_job, which waits)" };
    const all = (t.hits ?? []) as Row[];
    const kept = all.filter((h) => !a.side || h.direction === (a.side === "long" ? 1 : -1));
    return {
      ...head, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      firing: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ ticker: h.subject, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { fired_on: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: no nightly screen was made, and the Inbox is as it was",
    };
  }));

}

/** A3: the same screen, saved to run every night (the page's "Alert me"). It changes something, so it is
 *  registered only for a connection allowed to (tools.ts, with the other `writes` tools). */
export function researchScreenSaveTool(k: Kit): void {
  const { tool } = k;
  const { readAsk, headOf, tryRun } = screenKit(k);
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();

  tool("save_research_screen", {
    title: "Research: save a screen to run nightly",
    description: [
      "Save one configuration of a Research page as a nightly screen, as the page's own \"Alert me\" does after \"Screen this config\": the site then runs it every night after the close on the names given and posts the ones firing to the Inbox, never to Discord.",
      "It takes what research_screen takes (`page`, `settings`, `tickers` or a saved `list` as its names are today, `frequency`, `period`, `fired` and `within_bars`), and runs that screen once first: nothing is saved unless it runs. Read the screen with research_screen before saving it.",
      "By default it posts only names that newly fire (its first run only notes who fires already); `every_run` posts every firing name every night. `name` is the screen's name on Nightly Screens (the page's own, \"<page> · <configuration>\", unless given).",
      "It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted (delete_nightly_scan); its Inbox cards reopen the page on these names and bars. Up to 300 names.",
    ].join(" "),
    inputSchema: {
      page: z.enum(SCREEN_KEYS), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frequency: z.enum(FREQUENCIES).optional(), period: z.enum(PERIODS).optional(),
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      fired: z.enum(["recent", "latest_bar"]).default("recent"), within_bars: z.number().int().min(0).max(252).optional(),
      name: z.string().min(1).max(120).optional(), every_run: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Research: save a screen to run nightly" },
  }, (async (a: ScreenArgs & { name?: string; every_run: boolean }, ctx: Ctx) => {
    const { p, s, c, names, metas } = await readAsk(a, ctx);
    const head = headOf(p, s, c, names, a.fired);
    // The page's own name for it (its "Alert me" defaultName), unless one was given.
    const name = (a.name?.trim() || `${p.title} · ${head.configuration}`).slice(0, 120);
    const existing: Row[] = k.need(await k.api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === p.kind && same(x.name, name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly screen of this page has this name: give another `name`, or delete that one first" };
    // The page offers "Alert me" only on a screen that has run: so here. A screen that can't run is never saved.
    const spec = p.spec(c, s, metas);
    const t = await tryRun(p.kind, spec, false, ctx);
    if (t.status === "running") return { ...head, saved: false, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "the screen is still on its first run, and nothing is saved until it has run: call save_research_screen again with the same arguments" };
    const firing = ((t.hits ?? []) as Row[]).length;
    // What the page's "Alert me" posts (components/AlertMeButton): the nightly kind, the page to reopen, the spec
    // the nightly run repeats, and the page's state to reopen it with.
    const made = k.need(await k.api.post("/api/alerts", {
      name, screenId: p.kind, route: p.route, presetKey: `optimizer:${p.preset}`,
      config: { ...scopePreset(p, names, c.frequency), ...p.reopen?.(s) }, spec, mode: a.every_run ? "every" : "new",
    }), "saving the nightly screen")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved screen");
    return {
      saved: true, id: made.id, name: made.name, ...head, firing_now: firing,
      runs: a.every_run ? "every night after the close, posting every name that fires" : "every night after the close; the first run only notes who fires already, then it posts the names that newly fire",
      reopens: `its Inbox cards and its row on Nightly Screens open ${p.route} on these ${names.length} names and ${c.frequency} bars; the configuration is in its name`,
    };
  }), true);
}
