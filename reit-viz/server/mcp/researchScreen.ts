// A Research page's Screen through the connector (docs/mcp-full-app-plan.md, step B4): which names fire one
// configuration now.
//
//   research_screen   a page, the names, and one configuration of that page: the names firing it
//
// A scanner page (Gap Fill, Fibonacci, MA Slope's Scan) has no "fired within N bars": its configuration is the
// scan's settings and the answer is what its nightly screen would report now (`noFired`). Its saved screen reopens
// the page on a group scope of typed names (`config`), under the page's own preset key (`presetKey`).
//
// On the page this is "Screen this config": a run on one configuration that keeps the names whose signal fired on
// the latest bar or within a few bars. The nightly screens already run every page's screen (server/alerts/adapters.ts),
// from the spec the page's "Alert me" saves. So a page joins by one entry in SCREENS below: its nightly kind, the
// configuration's settings (a strict object whose defaults are the page's own), and the spec, built by the page's
// own spec builder (a pure module the page's "Alert me" calls too) from the page's defaults and what was asked.
// The run is a try (server/alerts/tryRun.ts): nothing is saved, recorded or posted.
import { z } from "zod";
import { MA_CROSS_DEFAULTS, MA_CROSS_PRESETS, MA_CROSS_SCREEN_DEFAULTS, maCrossScreenName, maCrossScreenSpec, maCrossTimeframe } from "@/lib/maCrossDefaults";
import { MA_CONFIG_DOC, MA_CONFIG_READ_BY, MA_CONFIG_SHAPE, MA_FREQUENCIES, MA_SUBJECTS, maModeOf, maConfigAsked, maConfigLabel, maConfigScope, maHasFresh, maInputOf, maMetricOf, maLegsRefuse, maParamsAsked, maSharedState, maStray } from "./maCrossSettings";
import { SCAN_DATE_PRESETS, typedNamesScope } from "@/lib/scanScopeDefaults";
import { GAP_FILL_DEFAULTS, gapFillScreenLabel, gapFillScreenSpec } from "@/lib/gapFillDefaults";
import { SCANNER_DEFAULTS, SCANNER_PAIR_ALERT, scannerScreenLabel, scannerScreenSpec } from "@/lib/scannerDefaults";
import {
  PATTERN_CHANNEL_TYPES, PATTERN_DEFS, PATTERN_DIRECTIONS, PATTERN_DISPLAY_MODES, PATTERN_SCREEN_CONFIG, PATTERN_SCREEN_DEFAULTS, patternNameItem, patternScreenLabel, patternScreenSpec,
} from "@/lib/patternScreenDefaults";
import { ATL_CROSS_KINDS, ATL_DEFAULTS, ATL_FREQS, ATL_HORIZONS, ATL_N_MAX, ATL_N_MIN, ATL_SCREEN_DEFAULTS, atlScreenLabel, atlScreenSpec, parseNList } from "@/lib/autoTrendlineDefaults";
import { FIB_DEFAULTS, FIB_FREQS, FIB_LEVEL_KINDS, fibNameTarget, fibScreenLabel, fibScreenSpec } from "@/lib/fibDefaults";
import {
  MA_SLOPE_DEFAULTS, MA_SLOPE_DET_DEFAULTS, MA_SLOPE_HOLDOUT_PCTS, MA_SLOPE_MEASURES, MA_SLOPE_NORMALIZATIONS, MA_SLOPE_SCAN_DEFAULTS, MA_SLOPE_THRESHOLD_MODES,
  MA_SLOPE_TREND_FILTERS, SLOPE_HORIZONS, maSlopeScreenLabel, maSlopeScreenSpec,
} from "@/lib/maSlopeDefaults";
import { createDateRangeFromPreset } from "@/lib/forwardReturns";
import { defaultInputSelection } from "@/lib/optimizerInputDefaults";
import { RSI_CATEGORIES, RSI_REGIME_DEFAULTS, RSI_SCREEN_DEFAULTS, rsiRegimeResample, rsiScreenOf, rsiScreenSpec } from "@/lib/rsiRegimeDefaults";
import { OSCILLATORS_DEFAULTS, OSC_FAMILIES, OSC_SCREEN_DEFAULTS, STOCH_SIGNAL_MODES, ewoCfgLabel, oscScreenSpec, stochCfgLabel, type OscScreen } from "@/lib/oscillatorsDefaults";
import { SLOW_STOCH_DEFAULTS, SLOW_STOCH_KIND_LABELS, SLOW_STOCH_SCREEN_DEFAULTS, SLOW_STOCH_SIGNAL_KINDS, slowStochFreqKey, slowStochScreenOf, slowStochScreenSpec } from "@/lib/slowStochDefaults";
import { ROC_DEFAULTS, ROC_SCREEN_DEFAULTS, ROC_SIGNAL_TYPES, rocConfigOf, rocScreenOf, rocScreenSpec, rocTimeframe } from "@/lib/rocDefaults";
import { TVA_DEFAULTS, TVA_FREQS, TVA_SCREEN_DEFAULTS, TVA_SIGNAL_KEYS, TVA_SIGNAL_TYPES, tvaParamsOf, tvaResample, tvaScreenOf, tvaScreenSpec } from "@/lib/tvaDefaults";
import { GRID_PRESETS as HARSI_GRIDS, HARSI_DEFAULTS, HARSI_SCREEN_DEFAULTS, SIGNAL_KINDS as HARSI_SIGNAL_KINDS, harsiCfgName, harsiResample, harsiScreenSpec, parseHarsiConfig } from "@/lib/harsiDefaults";
import { MOMENTUM_DEFAULTS, MOM_SCREEN_DEFAULTS, momEvalCfg, momFreqKey, momScreenLabel } from "@/lib/momentumDefaults";
import { ZSCORE_DEFAULTS, Z_SCREEN_DEFAULTS, Z_SIGNAL_TYPES, Z_TRANSFORMS, zEvalCfg, zFreqKey, zScreenLabel } from "@/lib/zscoreDefaults";
import { COMBO_DEFAULTS, COMBO_SCREEN_DEFAULTS, buildFilters, buildTriggers, comboEvalCfg, comboScreenLabel } from "@/lib/comboDefaults";
import { DUAL_MA_DEFAULT_CFG, DUAL_MA_FREQS, DUAL_MA_FREQUENCY, DUAL_MA_SCREEN_DEFAULTS, SLOPE_METHODS, dualMaParamsOf, dualMaScreenSpec, paramsLabel } from "@/lib/dualMaDefaults";
import { MA_TYPES } from "@/lib/maCrossDefaults";
import { evalScreenSpec } from "@/lib/screenAlertDefaults";
import {
  RANGE_BINS, RANGE_COMBO_SIZES, RANGE_DEFAULTS, RANGE_HORIZONS, RANGE_INPUT_SELECTION, RANGE_SCREEN_TOP_BANDS, rangeFreqMode, rangeOpeningIndicators, rangeScreenLabel, rangeScreenSpec,
} from "@/lib/rangeDefaults";
import {
  LOOKBACKS as MACRO_LOOKBACKS, MACRO_SENS_DEFAULTS, MACRO_SENS_FREQS, MACRO_SENS_HI_PCTILE, MACRO_SENS_LO_PCTILE, macroSensEffective, macroSensScreenLabel, macroSensScreenSpec,
} from "@/lib/macroSensDefaults";
import {
  LEVELS_DEFAULTS, LEVELS_DONCHIAN_NS, LEVELS_MA_PERIODS, levelsDetectors, levelsMacdSrConfig, levelsScreenName, levelsScreenSpec, levelsSrConfig, levelsTrendlineConfig, levelsUniverseLabel,
} from "@/lib/levelsDefaults";
import {
  BAR_MODE_DEFAULTS, DEFAULT_SWEEP_SETTINGS, UNIVERSAL_HORIZONS, UNIVERSAL_MAX_SETUPS, UNIVERSAL_SINGLE_FAMILIES, UNIVERSAL_SUB_MONTH_HORIZONS, universalScreenLabel, universalScreenSpec, universalSweepSettings,
} from "@/lib/universalSweepDefaults";
import {
  CONDITION_FREQS, LOOKBACK_OPTIONS, LOOKBACK_PRESETS, OPERATORS, SCREENER_TEMPLATES, STOCK_SCREEN_INDICATORS, STOCK_SCREEN_RV_BANDS, STOCK_SCREEN_RV_DEFAULTS, STOCK_SCREEN_RV_FILTERS, conditionNeedsWorkbook,
  isPriceField, stockScreenCondition, stockScreenIndicator, stockScreenLabel, stockScreenNames, stockScreenSpec, stockScreenTemplateConditions, type ScreenerCondition,
} from "@/lib/stockScreenerDefaults";
import { PD_LEVELS, PD_SCREEN_DEFAULTS, PD_SCREEN_MIN_BAND, PD_SCREEN_VERDICTS, UNIVERSE_GROWTH_METRIC, UNIVERSE_VAL_METRIC, pdScreenLabel, pdScreenSpec } from "@/lib/pdDefaults";
import { BASIS_FAMILIES, BASIS_PERIODS } from "@/lib/attributionDefaults";
import {
  ATTR_MEASURES, ATTR_PRESETS, ATTR_SCREEN_DEFAULTS, ATTR_SCREEN_ENTER_DAYS, ATTR_SCREEN_HORIZONS, ATTR_SCREEN_LOOKBACKS, ATTR_SCREEN_WINDOWS, ATTR_STATE_LABELS, attrScreenLabel, attrScreenSpec,
} from "@/lib/attributionScreenDefaults";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";
import { HOURLY, HOURLY_NOTE, MA_SLOPE_HOURLY_NOTE, METRIC_DOC, METRIC_SHAPE, PRICE_SERIES_DOC, PRICE_SERIES_SHAPE, RANGE_INDICATORS_DOC, RANGE_INDICATORS_SHAPE, WITH_PROJECTED, inputOf, metricAsked, metricOf, modeOf, optimizerSubjects, priceSeriesAsked, priceSeriesNote, priceSeriesOf, priceSeriesRefusal, rangeIndicatorsAsked, rangeIndicatorsAskedOut, rangeIndicatorsRefusal } from "./researchInput";
import { SUBJECT_IN, readSubject, subjectAsked, subjectCount, subjectMetas, subjectNote, subjectPeriod, subjectPeriodRefusal, subjectRefusal, subjectSettled, subjectTakers, type Subject, type SubjectArgs, type SubjectsTaken } from "./researchSubject";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;

const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
/** The bars a call can ask for: the optimizers' three, and the quarters one page reads (a page says which it offers). */
const PROJECTED = ["weekly_on_daily", "monthly_on_daily"] as const;
// Hourly bars only where the page's Alert me takes them (MA Slope): readAsk refuses them elsewhere.
export const ASK_FREQUENCIES = [...FREQUENCIES, "quarterly", ...PROJECTED, HOURLY] as const;
/** The date ranges a screen can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
const PERIODS = MA_CROSS_PRESETS;

/** What every screen is asked beside the configuration: the bars, the range the indicator is read over, and how
 *  recent a signal has to be. `today` is the page's "Firing today" (the latest bar), `recent` its "Fired recently". */
export interface ScreenAsk { frequency: string; period: string; firingFilter: "today" | "recent"; firingBars: number }

export interface ScreenPage {
  /** The page's key in the Research hub, which shared/mcpCoverage.json lists it under. */
  key: string;
  /** A tab of a hub page that has more than one screen: the hub page's key (the Valuation Screener's Attribution
   *  tab is `valattr` under `valscreen`). research_pages shows it with its page. */
  hub?: string;
  /** Where a saved screen can't reopen its page on exactly the names: what it reopens with, said with the save. */
  reopenNote?: string;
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
  /** What hourly bars are on this page, where it takes them (`frequencies`). */
  hourlyNote?: string;
  /** The configuration: a strict object, each default the page's. */
  settings: z.ZodObject<z.ZodRawShape>;
  /** A line for every setting. */
  doc: Record<string, string>;
  /** The run list carries each name's classification (the page's run reads it). */
  classified: boolean;
  /** The settings that have to make sense together: a reason, or nothing. */
  refuse?(s: Row): string | undefined;
  /** What the settings need of the bars and the names asked for (how many names): a reason, or nothing. */
  refuseAsk?(s: Row, c: ScreenAsk, names: number): string | undefined;
  /** The configuration's name, as the page names it (Z-Score's carries the bars it is read on, the Reversion
   *  Scanner's how many names). */
  label(s: Row, c: ScreenAsk, names: number): string;
  /** The page has no date range: why. A `period` is refused for it. */
  noPeriod?: string;
  /** The date presets the page's menu offers, where they aren't the optimizers'. */
  periods?: readonly string[];
  /** The page has no "fired within N bars": what it reads in its place. `fired` and `within_bars` are refused for it. */
  noFired?: string;
  /** The page's window is a whole number of bars from 1: why `fired: latest_bar` isn't offered. */
  noLatestBar?: string;
  /** Each row says what was found (the nightly hit's own line), where the configuration's name doesn't say it. */
  says?: true;
  /** The whole key the page's presets are kept under, where it isn't an optimizer's (`optimizer:<preset>`). Null:
   *  the page's "Alert me" passes no key and no state, so a saved screen has none either. */
  presetKey?: string | null;
  /** A page whose screen reads a library built first (Universal Hit-Rate: the sweep's qualified setups): the
   *  research run that builds it (server/alerts/research.ts), and what of its answer joins the settings before the
   *  spec is built. `join` throws where the library can't be screened. */
  library?: { kind: string; spec(c: ScreenAsk, s: Row, tickers: Meta[]): Row; join(data: Row): Row };
  /** The configuration's name is the saved screen's whole name: the page puts no title before it. */
  ownName?: true;
  /** The page's state a saved screen reopens with, where the names aren't an optimizer's picked list (scopePreset):
   *  the keys the page's own restore reads. */
  config?(names: string[], c: ScreenAsk, s: Row): Row;
  /** What the configuration needs of the site before its spec can be built (a catalog's entry), read once a call
   *  and joined to the settings: a refusal where the site doesn't have it. */
  prepare?(s: Row, k: Kit): Promise<Row>;
  /** Pairs, or the names as one basket, where the page's screen takes them (./researchSubject): each with what it
   *  doesn't go with. */
  subjects?: SubjectsTaken<ScreenAsk>;
  /** What the page's "Alert me" saves for this screen: the nightly kind's spec. `tickers` is the page's run list:
   *  for pairs each pair's row, for a basket its one row. */
  spec(c: ScreenAsk, s: Row, tickers: Meta[], subject?: Subject): Row;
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

/** The Evaluate inputs of the Momentum page as the configuration its Screen runs. */
const momCfgOf = (s: Row) => momEvalCfg({ signalMode: s.mode, lookback: s.lookback_days, threshold: s.threshold_pct / 100, side: s.signal_side, revMetric: s.rev_metric, revLookback: s.rev_lookback_days }, MOMENTUM_DEFAULTS.rollAdjust);

/** The Z-Score page's. */
const zCfgOf = (s: Row) => zEvalCfg({ window: s.window, threshold: s.level, signalType: s.signal, side: s.signal_side, transform: s.transform, fracDiffD: s.frac_diff_d });

/** The Combo page's triggers and filters, by the names the page shows. */
const COMBO_TRIGGERS = buildTriggers(), COMBO_FILTERS = buildFilters().map((f) => f.label);
const COMBO_TRIGGER_NAMES = COMBO_TRIGGERS.map((t) => t.label) as [string, ...string[]];
/** The Combo page's configuration: the side is the trigger's own (a buy is long), as a row's Screen sets it, unless given. */
const comboCfgOf = (s: Row) => comboEvalCfg(s.trigger, [...(s.filters as string[])], s.signal_side ?? (COMBO_TRIGGERS.find((t) => t.label === s.trigger)!.direction === "buy" ? "long" : "short"));

/** The Dual MA page's. The floor on the slope is given in percent. */
const dualMaCfgOf = (s: Row) => dualMaParamsOf({
  biasMAType: s.bias_type, biasLen: s.bias_length, triggerMAType: s.trigger_type, triggerLen: s.trigger_length,
  slopeMethod: s.slope, slopeLookback: s.slope_lookback, slopeMinPct: s.slope_min_pct / 100, allowShort: s.allow_short,
});

/** The pages a tool runs Screen on. Exported for the tests and for research_pages. */
/** MA Cross: the configuration's name as the sweep names it, and the sweep's scope that holds it (one type, or
 *  every type against every other when the two averages differ). */
/** MA Cross's screen settings as they stand when nothing is asked. */
const maScreenDefaults = (): Row => SCREENS.find((p) => p.key === "macross")!.settings.parse({}) as Row;

/** MA Slope: the Scan's settings as the page holds them, on one fixed configuration, and a horizon's bars. */
export const slopeScanSettings = (s: Row) => ({
  scanKind: "fixed" as const, fixedType: s.ma_type as string, fixedPeriod: s.length as number,
  autoTypes: [...MA_SLOPE_SCAN_DEFAULTS.autoTypes], autoPeriods: [...MA_SLOPE_SCAN_DEFAULTS.autoPeriods],
  det: {
    slopeLookback: s.slope_lookback, measure: s.measure, normalization: s.normalization, thresholdMode: s.threshold_mode, thresholdK: s.threshold_k,
    tCrit: s.t_crit, confirmBars: s.confirm_bars, minBarsBetween: s.min_bars_between, detectCurvature: s.curvature, trendFilter: s.trend_filter,
  },
  freshBars: s.fresh_bars as number, minEvents: s.min_events as number, holdoutPct: s.holdout_pct as number,
});
export const slopeHorizonBars = (frequency: string, horizon: string): number => {
  const hs = SLOPE_HORIZONS[frequency as "daily" | "weekly" | "monthly" | "hourly"];
  const at = hs.find((h) => h.label === String(horizon).toUpperCase());
  if (!at) throw new Error(`maslope's settings: horizon: no "${horizon}" on ${frequency} bars (${hs.map((h) => h.label).join(", ")})`);
  return at.bars;
};

/** Fractal Trendline: the four kinds of cross by the names the tools give them, and the ones switched on. */
export const ATL_KIND_SETTING = { cross_above_upper: "breakout", cross_above_lower: "bounce", cross_below_upper: "rejection", cross_below_lower: "breakdown" } as const;
const atlKindsOf = (s: Row) => ATL_CROSS_KINDS.filter((k) => s[ATL_KIND_SETTING[k]]);
const atlLengthsOf = (s: Row): number[] => (s.sweep ? parseNList(String(s.lengths)) : [s.length]);

/** The Reversion Scanner: its pair alert rule from the settings. */
const scannerPairRule = (s: Row) => ({ minN: s.pair_min_samples as number, minTradeHit: s.pair_min_worked_pct as number, minMovePct: s.pair_min_move_pct as number, top: s.pair_top as number });
/** Pairs grow with the square of the names: what one call takes. */
const SCANNER_PAIR_NAMES = 80;

/** Macro Sensitivity: the page's menus from the settings (a market control the menu doesn't name is its "custom"),
 *  and what a run reads once they are resolved. `factor_meta` is the catalog's entry, joined by `prepare`. */
const macroMenus = (s: Row, frequency: string) => {
  const control = String(s.market_control).trim().toUpperCase();
  const marketCtrl: "none" | "SPY" | "VNQ" | "custom" = control === "NONE" ? "none" : control === "SPY" || control === "VNQ" ? control : "custom";
  const factorSource = s.factor_ticker ? "ticker" as const : "macro" as const;
  const menus = {
    factorSource, macroId: s.factor as string, factorTicker: s.factor_ticker ? String(s.factor_ticker).trim().toUpperCase() : MACRO_SENS_DEFAULTS.factorTicker,
    freq: frequency as "weekly", marketCtrl, customMarket: marketCtrl === "custom" ? control : MACRO_SENS_DEFAULTS.customMarket,
    lag: s.lag as number, rollWindow: (s.roll_window ?? null) as number | null, regimeWindow: (s.regime_window ?? null) as number | null,
  };
  return { menus, factorMeta: (s.factor_meta ?? null) as never, ...macroSensEffective({ ...menus, factorMeta: s.factor_meta ?? null }) };
};

/** Levels & Trendlines: the page's state from the settings (its own keys), and what a run derives from it. A list
 *  of whole numbers is given as text. */
const levelsNumbers = (raw: unknown): number[] => [...new Set(String(raw).split(/[,\s]+/).filter(Boolean).map(Number))].sort((a, b) => a - b);
const levelsState = (s: Row) => {
  const st = {
    scanHorizontal: s.horizontal as boolean, scanMA: s.ma_levels as boolean, scanFib: s.fib_levels as boolean, scanTrendlines: s.trendlines as boolean, scanDonchian: s.donchian as boolean,
    donchianNs: levelsNumbers(s.donchian_lengths), scanSqueeze: s.squeeze as boolean, squeezePctile: s.squeeze_pctile as number, scanPatterns: s.patterns as boolean, patternSens: s.pattern_sensitivity as number,
    scanMacdSr: s.macd_levels as boolean, macdSrFast: s.macd_fast as number, macdSrSlow: s.macd_slow as number, macdSrSignal: s.macd_signal as number, macdSrOscMa: s.macd_osc_ma as "EMA", macdSrSigMa: s.macd_signal_ma as "EMA",
    macdSrBreakRule: s.macd_break as "wick", breakPctUi: s.break_pct as number, minScore: s.min_score as number, topN: s.top_lines as number,
    srTolerancePct: s.sr_tolerance_pct as number, srBounceThresholdPct: s.sr_bounce_pct as number, srBounceLookahead: s.sr_bounce_lookahead as number, srHoldBars: s.sr_hold_bars as number, srMinTouches: s.sr_min_touches as number,
    srPivotLeft: s.sr_pivot_left as number, srPivotRight: s.sr_pivot_right as number, maTypesList: [...(s.ma_types as string[])], maPeriodsList: levelsNumbers(s.ma_periods),
    tlTvPeriod: s.line_pivot_period as number, tlTvCount: s.line_pivot_count as number, tlTvTolPct: s.line_tolerance_pct as number, tlFilterBroken: s.hide_broken_lines as boolean,
  };
  return { st, ...levelsDetectors(st) };
};
/** The window a break counts in: the page's Lookback, where 1 is the newest bar alone. */
const levelsLookback = (c: ScreenAsk) => (c.firingFilter === "today" ? 1 : c.firingBars);

/** The Valuation Screener's Attribution tab: the preset asked for (its condition and name, as picking it on the tab sets them). */
const attrPresetOf = (s: Row) => ATTR_PRESETS.find((p) => p.key === s.preset)!;
/** A metric a workbook name carries, or a refusal that says where the names are listed. */

/** The Oscillators page's Pair Combo rows (pages/Oscillators.tsx buildRunList): a pair's ticker in the page's own
 *  spelling, which its fetch and its nightly screen read, under the pair's label. */
export const oscPairRows = (pairs: readonly { a: string; b: string; label: string }[]) => pairs.map((p) => ({ ticker: `__PAIR__:${p.a}:${p.b}`, name: p.label, pairA: p.a, pairB: p.b }));

const workbookMetric = async (k: Kit, page: string, setting: string, metric: string): Promise<void> => {
  const names = await k.workbook(k.api);
  if (!names.some((n) => (n.metrics ?? []).includes(metric))) throw new Error(`${page}'s settings: ${setting}: no workbook name carries "${metric}" (list_metrics gives the exact names)`);
};

/** The Stock Screener: a condition as the tool takes it, each field one of the editor row's own. */
export const STOCK_FREQS = CONDITION_FREQS.map((f) => f.value) as [string, ...string[]];
const oneOf = (xs: number[], what: string) => z.number().refine((v) => xs.includes(v), { message: `one of ${xs.join(", ")}${what}` });
export const STOCK_CONDITION = z.object({
  metric: z.string().min(1).max(80),
  indicator: z.enum(STOCK_SCREEN_INDICATORS as [string, ...string[]]).optional(), indicator_period: z.number().int().min(1).max(2000).optional(),
  is: z.enum(OPERATORS),
  value: z.number().optional(),
  versus_metric: z.string().min(1).max(80).optional(),
  versus_indicator: z.enum(STOCK_SCREEN_INDICATORS as [string, ...string[]]).optional(), versus_indicator_period: z.number().int().min(1).max(2000).optional(),
  percentile: z.number().int().min(1).max(99).optional(), percentile_days: oneOf(LOOKBACK_OPTIONS.map((o) => o.value), "").optional(),
  any_within_days: oneOf(LOOKBACK_PRESETS.map((o) => o.days), " (99999 is the whole history)").optional(),
  bars: z.enum(STOCK_FREQS).optional(),
}).strict();
export type StockCond = z.infer<typeof STOCK_CONDITION>;
/** Why a condition can't be read as the row would hold it, or nothing. */
export const stockCondProblem = (x: StockCond, i: number): string | undefined => {
  const at = `conditions[${i}]`, rights = [x.value != null, x.versus_metric != null, x.percentile != null].filter(Boolean).length;
  if (rights !== 1) return `${at}: give one right side: value, versus_metric or percentile`;
  if (x.indicator_period != null && !x.indicator) return `${at}: indicator_period goes with indicator`;
  if ((x.versus_indicator || x.versus_indicator_period != null) && x.versus_metric == null) return `${at}: versus_indicator goes with versus_metric`;
  if (x.versus_indicator_period != null && !x.versus_indicator) return `${at}: versus_indicator_period goes with versus_indicator`;
  if (x.percentile_days != null && x.percentile == null) return `${at}: percentile_days goes with percentile`;
  return undefined;
};
/** The screen's conditions: the template's as the page loads it, or each one as the editor row builds it; on the
 *  call's bars unless a condition names its own. Ids are c1, c2, …, so the same ask gives the same spec. */
export const stockConditions = (s: Row, frequency: string): ScreenerCondition[] => {
  const onBars = (c: ScreenerCondition): ScreenerCondition => (frequency === "daily" || c.freq ? c : { ...c, freq: frequency as "weekly" });
  if (s.template) return stockScreenTemplateConditions(SCREENER_TEMPLATES.find((t) => t.name === s.template)!, (i) => `c${i + 1}`).map(onBars);
  return (s.conditions as StockCond[]).map((x, i) => stockScreenCondition(`c${i + 1}`, {
    metric: x.metric, operator: x.is, value: x.value, versusMetric: x.versus_metric, percentile: x.percentile, percentileDays: x.percentile_days, anyWithinDays: x.any_within_days,
    indicator: x.indicator ? stockScreenIndicator(x.indicator as never, x.indicator_period) : undefined,
    versusIndicator: x.versus_indicator ? stockScreenIndicator(x.versus_indicator as never, x.versus_indicator_period) : undefined,
    freq: (x.bars ?? frequency) as "daily",
  }));
};

/** The Pattern Screener: the detectors' settings as the page holds them (lib/patternScreenDefaults), with what was
 *  asked, and a comma list of whole numbers. */
const PC = PATTERN_SCREEN_CONFIG;
const numbersOf = (raw: unknown): number[] => String(raw).split(/[,\s]+/).filter(Boolean).map(Number);
const patternConfigOf = (s: Row, frequency: string) => ({
  timeframe: frequency, patternsEnabled: s.patterns, patternPivotLookback: s.pivot_lookback, patternMinR2: s.pattern_min_r2, patternSensitivity: s.sensitivity,
  patternMinTouches: s.pattern_min_touches, patternMinBars: s.pattern_min_bars, patternMaxBars: s.pattern_max_bars, patternLookbackBars: s.pattern_lookback_bars,
  patternEnabled: Object.fromEntries(PATTERN_DEFS.map((p) => [p.id, !s.pattern_types || (s.pattern_types as string[]).includes(p.id)])),
  channelsEnabled: s.channels, channelMinR2: s.channel_min_r2, channelMinContainment: s.channel_min_containment, channelMinTouches: s.channel_min_touches,
  channelStdevMult: s.channel_stdev, channelMaxChannels: s.channel_max, channelLookbacks: numbersOf(s.channel_lookbacks),
  channelTypes: Object.fromEntries(PATTERN_CHANNEL_TYPES.map((t) => [t.id, s.channel_types ? (s.channel_types as string[]).includes(t.id) : PC.channelTypes[t.id]])),
  minConfidence: s.min_confidence_pct / 100, maxAgeBars: s.max_age_bars, directionFilter: s.direction,
});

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
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
      rsi_period: "the RSI's period in bars (the page's sweep reads 7, 14 and 21)",
      oversold: "the oversold level (the sweep reads 20 to 35)",
      overbought: "the overbought level (the sweep reads 65 to 80)",
      signal: `which signal of the configuration: ${Object.entries(RSI_CATEGORIES).map(([k, v]) => `${k} (${v.direction})`).join(", ")}`,
    },
    classified: true,
    // The page's Frequency buttons for a list of names: its three, and the RSI on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    subjects: optimizerSubjects(),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "rsi", "metric", metricOf(s)!); return {}; },
    // pages/RSIRegimeOptimizer.tsx: its restore reads the Input Series back.
    reopen: (s) => (metricOf(s) ? { inputSelection: inputOf(s) } : {}),
    label: (s) => rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal).label,
    // pages/RSIRegimeOptimizer.tsx "Alert me" getSpec (lib/rsiRegimeDefaults rsiScreenSpec): the page's state, here
    // its defaults with what was asked. The names run one by one, as a list picked on the page does; pairs are its
    // Pair Combo rows, and a basket its Basket on "combined".
    spec: (c, s, tickers, subject = { kind: "names" }) => {
      const D = RSI_REGIME_DEFAULTS;
      return rsiScreenSpec({
        tickers, combinedBasket: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          runMode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: inputOf(s),
          frequency: c.frequency, resampleMode: rsiRegimeResample(c.frequency), returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn,
        },
        screen: rsiScreenOf(s.rsi_period, s.oversold, s.overbought, s.signal), firingFilter: c.firingFilter, firingBars: c.firingBars, metric: metricOf(s),
      });
    },
    asked: (s) => ({ rsi_period: s.rsi_period, oversold: s.oversold, overbought: s.overbought, signal: s.signal, ...metricAsked(s) }),
    notOffered: "hourly bars, H and D/H (no nightly screen runs them, so the page's Alert me refuses them: research_optimize takes them), a weighted or rebalanced basket, weekly or monthly bars on pairs and another price series (the open, a high) as the input: the page itself runs those",
  },
  {
    key: "oscillators", kind: "oscillators-signal",
    route: "/oscillators", title: "Oscillators", preset: "osc",
    scope: { basketModeKey: "basketRunMode", input: false },
    // pages/Oscillators.tsx applyInputs: its restore reads the family, the Stochastic's signal and the Input Series
    // back (absent = the price).
    reopen: (s) => ({ subMode: s.family, ...(s.family === "stoch" ? { stochSignalMode: s.stoch_signals, ...(s.close_only ? { stochCloseOnly: true } : {}) } : {}), ...(metricOf(s) ? { inputSelection: inputOf(s) } : {}) }),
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
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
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
    // The page's Frequency buttons for a list of names: its three, and the oscillator on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    subjects: optimizerSubjects(),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "oscillators", "metric", metricOf(s)!); return {}; },
    refuse: (s) => (s.family === "ewo" && s.ewo_fast >= s.ewo_slow ? "ewo_fast has to be under ewo_slow" : undefined),
    label: (s) => oscScreenOfSettings(s).label,
    // pages/Oscillators.tsx "Alert me" getSpec (lib/oscillatorsDefaults oscScreenSpec): the page's state, here its
    // defaults with what was asked. The names run one by one, as a list picked on the page does; pairs are its Pair
    // Combo rows in the page's own spelling (`oscPairRows`), a basket its "combined".
    spec: (c, s, tickers, subject = { kind: "names" }) => oscScreenSpec({
      tickerList: subject.kind === "pairs" ? oscPairRows(subject.pairs) : tickers, combinedBasket: subject.kind === "basket" ? subject.def : null,
      range: { datePreset: c.period, rollingEnd: false }, dateRange: createDateRangeFromPreset(c.period),
      pairTickerA: "", pairTickerB: "", frequency: c.frequency, stochSignalMode: s.stoch_signals, screen: oscScreenOfSettings(s),
      firingFilter: c.firingFilter, firingBars: c.firingBars, closeOnly: s.family === "stoch" && s.close_only, metric: metricOf(s),
    }),
    asked: (s) => (s.family === "ewo"
      ? { family: "ewo", ewo_fast: s.ewo_fast, ewo_slow: s.ewo_slow, ewo_threshold_pct: s.ewo_threshold_pct, ...metricAsked(s) }
      : { family: "stoch", k_period: s.k_period, smooth_k: s.smooth_k, smooth_d: s.smooth_d, oversold: s.oversold, overbought: s.overbought, stoch_signals: s.stoch_signals, ...(s.close_only ? { close_only: true } : {}), ...metricAsked(s) }),
    notOffered: "hourly bars (no nightly screen runs them, so the page's Alert me refuses them: research_optimize and research_evaluate take them), a weighted or rebalanced basket, weekly or monthly bars on pairs and another price series (the open, a high) as the input: the page itself runs those",
  },
  {
    key: "slowstoch", kind: "slow-stoch-signal",
    route: "/slow-stoch-optimizer", title: "Slow Stoch", preset: "slowstoch",
    // pages/SlowStochOptimizer.tsx: its restore reads the Input Series back.
    reopen: (s) => ({ signalKind: s.signal, minHold: s.min_hold_bars, ...(s.close_only ? { stochCloseOnly: true } : {}), ...(metricOf(s) ? { inputSelection: inputOf(s) } : {}) }),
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
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
      signal: "kd_cross (%K crossing %D), k_threshold (%K crossing the overbought or oversold level) or kd_cross_in_zone (%K crossing %D inside a zone)",
      k_length: "the %K length in bars",
      smooth_k: "the %K smoothing",
      smooth_d: "the %D smoothing (a K threshold cross reads none)",
      overbought: "the overbought level (a K-D cross reads none)",
      oversold: "the oversold level (a K-D cross reads none)",
      close_only: "read the Stochastic on closes alone; a metric is read that way whatever this says",
      min_hold_bars: "bars a signal must stand before the opposite one counts",
    },
    classified: false,
    // The page offers pairs and its combined basket daily bars alone.
    subjects: optimizerSubjects({ basketDaily: true }),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "slowstoch", "metric", metricOf(s)!); return {}; },
    label: (s) => slowStochScreenOfSettings(s).label,
    // pages/SlowStochOptimizer.tsx "Alert me" getSpec (lib/slowStochDefaults slowStochScreenSpec): the page's state,
    // here its defaults with what was asked. The input is the price itself (no variant), or a workbook metric;
    // pairs are its Pair Combo rows, and a basket its Basket on "combined".
    spec: (c, s, tickers, subject = { kind: "names" }) => {
      const D = SLOW_STOCH_DEFAULTS;
      return slowStochScreenSpec({
        tickerList: tickers, basketObj: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
        state: { mode: modeOf(subject.kind), frequency: c.frequency, freqKey: slowStochFreqKey(c.frequency), dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
        variant: null, closeOnly: s.close_only, screen: slowStochScreenOfSettings(s),
        sweep: { targetReturn: D.targetReturn, returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, minHold: s.min_hold_bars },
        firingFilter: c.firingFilter, firingBars: c.firingBars, metric: metricOf(s),
      });
    },
    asked: (s) => ({ signal: s.signal, k_length: s.k_length, smooth_k: s.smooth_k, smooth_d: s.smooth_d, overbought: s.overbought, oversold: s.oversold, ...(s.close_only ? { close_only: true } : {}), min_hold_bars: s.min_hold_bars, ...metricAsked(s) }),
    notOffered: "hourly bars (no nightly screen runs them, so the page's Alert me refuses them: research_optimize and research_evaluate take them), a weighted or rebalanced basket and another price series (the open, a high) as the input: the page itself runs those",
  },
  {
    key: "roc", kind: "roc-signal",
    route: "/roc-optimizer", title: "ROC", preset: "roc",
    // pages/ROCOptimizer.tsx applyInputs: its restore reads the signal type, the wait and the Input Series back.
    reopen: (s) => ({ signalType: s.signal, minHold: s.min_hold_bars, ...(metricOf(s) ? { inputSelection: inputOf(s) } : {}) }),
    what: "One rate-of-change configuration: a `signal` type and what it reads. zero_cross: the ROC over `roc_period` bars crossing 0 (up is the long side). threshold_cross: crossing up through +`threshold_pct` (long) or down through −`threshold_pct` (short). threshold_reversion: coming back inside a level it was beyond (up from under −`threshold_pct` is the long side, down from over +`threshold_pct` the short). fast_slow_cross: the ROC over `roc_period` crossing the ROC over `slow_period`. slope_curvature: the ROC's change over `slope_lookback` bars, or the change of that, turning up or down. A name fires when the configuration's last signal, either side, is recent enough; `side` keeps one.",
    defaults: { frequency: ROC_DEFAULTS.frequency, datePreset: ROC_DEFAULTS.datePreset, firingBars: ROC_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      signal: z.enum(ROC_SIGNAL_TYPES).default(ROC_DEFAULTS.signalType as "zero_cross"),
      roc_period: z.number().int().min(1).max(400).default(ROC_DEFAULTS.period),
      slow_period: z.number().int().min(2).max(400).default(ROC_DEFAULTS.slowPeriod),
      threshold_pct: z.number().min(0.1).max(100).default(ROC_DEFAULTS.threshold * 100),
      slope_lookback: z.number().int().min(1).max(60).default(ROC_DEFAULTS.slopeLookback),
      min_hold_bars: z.number().int().min(0).max(250).default(ROC_DEFAULTS.minHold),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
      signal: `one of ${ROC_SIGNAL_TYPES.join(", ")}`,
      roc_period: "the ROC's period in bars (the sweep reads 5 to 200); the fast one of a fast_slow_cross",
      slow_period: "the slow ROC's period, over `roc_period`; fast_slow_cross only",
      threshold_pct: "the level in percent (the sweep reads 2, 5 and 10); threshold_cross and threshold_reversion only",
      slope_lookback: "bars the slope is read over (the sweep reads 3, 5 and 10); slope_curvature only",
      min_hold_bars: "bars after a signal in which the next one on its side isn't counted",
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, and the ROC on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    subjects: optimizerSubjects(),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "roc", "metric", metricOf(s)!); return {}; },
    refuse: (s) => (s.signal === "fast_slow_cross" && s.roc_period >= s.slow_period ? "roc_period has to be under slow_period" : undefined),
    label: (s) => rocScreenOfSettings(s).label,
    // pages/ROCOptimizer.tsx "Alert me" getSpec (lib/rocDefaults rocScreenSpec): the page's state, here its
    // defaults with what was asked. The basis stays absolute: it changes returns, never which names fire. The names
    // run one by one, as a list picked on the page does; pairs are its Pair Combo rows, a basket its "combined".
    spec: (c, s, tickers, subject = { kind: "names" }) => {
      const D = ROC_DEFAULTS;
      return rocScreenSpec({
        tickersToRun: tickers, combinedBasket: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          mode: modeOf(subject.kind), pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: inputOf(s),
          timeframeMode: rocTimeframe(c.frequency), frequency: c.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel,
        },
        screen: rocScreenOfSettings(s), sweep: { returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: s.min_hold_bars },
        firingFilter: c.firingFilter, firingBars: c.firingBars, metric: metricOf(s),
      });
    },
    asked: (s) => ({
      signal: s.signal, roc_period: s.roc_period, ...(s.signal === "fast_slow_cross" ? { slow_period: s.slow_period } : {}),
      ...(s.signal === "threshold_cross" || s.signal === "threshold_reversion" ? { threshold_pct: s.threshold_pct } : {}),
      ...(s.signal === "slope_curvature" ? { slope_lookback: s.slope_lookback } : {}), min_hold_bars: s.min_hold_bars, ...metricAsked(s),
    }),
    notOffered: "hourly bars (no nightly screen runs them, so the page's Alert me refuses them: research_optimize and research_evaluate take them), a weighted or rebalanced basket, weekly or monthly bars on pairs and another price series (the open, a high) as the input: the page itself runs those",
  },
  {
    key: "tva", kind: "tva-signal",
    route: "/tva-optimizer", title: "TVA", preset: "tva",
    what: `One Trend / Volume / Amplitude configuration (a length, a smoothing, a multiplier) and one \`signal\`: ${TVA_SIGNAL_TYPES.map((t) => `${t.key} (${t.label})`).join(", ")}. regime: the oscillator crossing 0, up is the long side. threshold_cross: bull pressure crossing up through \`threshold\` × the envelope is long, bear pressure doing so is short. A name fires when the configuration's last signal, either side, is recent enough; \`side\` keeps one. The page keeps only names its sweep of that signal type gives a result for, so a name with too little history or too few signals isn't listed.`,
    defaults: { frequency: TVA_DEFAULTS.frequency, datePreset: TVA_DEFAULTS.datePreset, firingBars: TVA_SCREEN_DEFAULTS.firingBars },
    frequencies: TVA_FREQS,
    settings: z.object({
      signal: z.enum(TVA_SIGNAL_KEYS).default(TVA_SCREEN_DEFAULTS.signalType as "regime"),
      length: z.number().int().min(2).max(250).default(TVA_SCREEN_DEFAULTS.length),
      smoothing: z.number().int().min(1).max(100).default(TVA_SCREEN_DEFAULTS.smo),
      multiplier: z.number().min(0.5).max(50).default(TVA_SCREEN_DEFAULTS.mult),
      threshold: z.number().min(0.05).max(3).default(TVA_SCREEN_DEFAULTS.threshold),
      ...PRICE_SERIES_SHAPE,
    }).strict(),
    doc: {
      signal: "regime or threshold_cross",
      length: "the oscillator's length in bars (the sweep reads 10 to 50)",
      smoothing: "the smoothing (the sweep reads 3, 5 and 10)",
      multiplier: "the envelope's multiplier (the sweep reads 3 to 10)",
      threshold: "the share of the envelope a pressure has to cross (the sweep reads 0.3 to 0.9); threshold_cross only",
      ...PRICE_SERIES_DOC,
    },
    classified: false,
    // Pairs on daily bars (the page's load reads them so), the combined basket on any of the page's three.
    subjects: optimizerSubjects(),
    label: (s) => tvaScreenOfSettings(s).label,
    // pages/TVAOptimizer.tsx "Alert me" getSpec (lib/tvaDefaults tvaScreenSpec): the page's state, here its
    // defaults with what was asked. The input is the price, or another price series (`variant`, read on a single
    // name); pairs are its Pair Combo rows (the ratio, with the first leg's volume), and a basket its Basket on
    // "combined". The page reopens on the price series (its Input Series).
    spec: (c, s, tickers, subject = { kind: "names" }) => tvaScreenSpec({
      tickerEntries: tickers, combinedBasketDef: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
      state: { runMode: modeOf(subject.kind), resampleMode: tvaResample(c.frequency), frequency: c.frequency, dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
      variant: priceSeriesOf(s), screen: tvaScreenOfSettings(s), targetReturn: TVA_DEFAULTS.targetReturn, firingFilter: c.firingFilter, firingBars: c.firingBars,
    }),
    reopen: (s) => (priceSeriesOf(s) ? { inputSelection: inputOf(s) } : {}),
    asked: (s) => ({ signal: s.signal, length: s.length, smoothing: s.smoothing, multiplier: s.multiplier, ...(s.signal === "threshold_cross" ? { threshold: s.threshold } : {}), ...priceSeriesAsked(s) }),
    notOffered: "a custom date range: the page itself has that",
  },
  {
    key: "harsi", kind: "harsi-signal",
    route: "/harsi-optimizer", title: "HARSI", preset: "harsi",
    // pages/HarsiOptimizer.tsx: its restore reads the Input Series back.
    reopen: (s) => ({ signalKind: s.signal, ...(metricOf(s) ? { inputSelection: inputOf(s) } : {}) }),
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
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      ...METRIC_DOC,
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
    // The page offers pairs and its combined basket daily bars alone.
    subjects: optimizerSubjects({ basketDaily: true }),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "harsi", "metric", metricOf(s)!); return {}; },
    label: (s) => harsiScreenOfSettings(s).label,
    // pages/HarsiOptimizer.tsx "Alert me" getSpec (lib/harsiDefaults harsiScreenSpec): the page's state, here its
    // defaults with what was asked. The candle smoothing is the page's own setting, which a screened flip sets too.
    // The input is the price itself (no variant), or a workbook metric; pairs are its Pair Combo rows, and a basket
    // its Basket on "combined".
    spec: (c, s, tickers, subject = { kind: "names" }) => {
      const D = HARSI_DEFAULTS;
      return harsiScreenSpec({
        tickerList: tickers, combinedBasket: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
        state: { runMode: modeOf(subject.kind), frequency: c.frequency, resampleMode: harsiResample(c.frequency), dateRange: createDateRangeFromPreset(c.period), pairTickerA: "", pairTickerB: "" },
        variant: null, screen: harsiScreenOfSettings(s), firing: { candleSmoothing: s.candle_smoothing, rsiSmoothed: D.rsiSmoothed, stochFit: D.stochFit },
        firingFilter: c.firingFilter, firingBars: c.firingBars, metric: metricOf(s),
      });
    },
    asked: (s) => ({ signal: s.signal, ...Object.fromEntries(HARSI_READS[s.signal].map((key) => [key, s[key]])), ...metricAsked(s) }),
    notOffered: "hourly bars (no nightly screen runs them, so the page's Alert me refuses them: research_optimize and research_evaluate take them), a weighted or rebalanced basket, another price series (the open, a high) as the input, and the page's unsmoothed RSI and Stochastic fit: the page itself runs those",
  },
  {
    key: "momentum", kind: "momentum-signal",
    route: "/momentum", title: "Momentum", preset: "momentum",
    scope: { input: false },
    what: "One reading of the Momentum page's Evaluate tab crossing a level. `mode: momentum`: the return over `lookback_days` crossing `threshold_pct`. `mode: revision`: the change in an estimate (`rev_metric`) over `rev_lookback_days` crossing `threshold_pct`; a name without that estimate isn't listed. `mode: percentile`: the return's place in its own last year crossing the `threshold_pct`-th percentile. `signal_side: long` reads the crossing up, `short` the crossing down. On weekly and monthly bars the look-backs are turned into bars. A name fires when the last crossing is recent enough.",
    defaults: { frequency: MOMENTUM_DEFAULTS.frequency, datePreset: MOMENTUM_DEFAULTS.datePreset, firingBars: MOM_SCREEN_DEFAULTS.firingN },
    settings: z.object({
      mode: z.enum(["momentum", "revision", "percentile"]).default(MOM_SCREEN_DEFAULTS.signalMode),
      lookback_days: z.number().int().min(1).max(756).default(MOM_SCREEN_DEFAULTS.lookback),
      threshold_pct: z.number().min(-100).max(100).default(MOM_SCREEN_DEFAULTS.threshold * 100),
      signal_side: z.enum(["long", "short"]).default(MOM_SCREEN_DEFAULTS.side),
      rev_metric: z.string().min(1).max(80).default(MOM_SCREEN_DEFAULTS.revMetric),
      rev_lookback_days: z.number().int().min(1).max(756).default(MOM_SCREEN_DEFAULTS.revLookback),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      mode: "momentum (the return itself), revision (an estimate's change) or percentile (the return's place in its own last year)",
      lookback_days: "trading days the return is read over (the page offers 21, 63, 126 and 252); momentum and percentile",
      threshold_pct: "the level crossed, in percent (a percentile in percentile mode)",
      signal_side: "long (the crossing up) or short (the crossing down)",
      rev_metric: "the estimate whose change is read (list_metrics has the names); revision only",
      rev_lookback_days: "trading days the estimate's change is read over; revision only",
      ...METRIC_DOC,
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, and the reading on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    // A metric has to be one the workbook carries; a saved screen reopens the page on it (its restore reads a
    // workbook selection, and leaves the price alone otherwise).
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "momentum", "metric", metricOf(s)!); return {}; },
    reopen: (s) => (metricOf(s) ? { inputSelection: inputOf(s) } : {}),
    label: (s) => momScreenLabel(momCfgOf(s)),
    // pages/MomentumOptimizer.tsx "Alert me" getSpec (lib/screenAlertDefaults evalScreenSpec) with the page's
    // momScreenSettings: here the page's defaults with what was asked, and the metric of its Input Series beside them,
    // as the page passes it (`metric: inputMetricOf(inputSelection)`).
    spec: (c, s, tickers) => evalScreenSpec({
      tickers: tickers.map((t) => t.ticker), cfg: momCfgOf(s), label: momScreenLabel(momCfgOf(s)), range: { datePreset: c.period, rollingEnd: false },
      settings: { dateRange: createDateRangeFromPreset(c.period), inputSelection: metricOf(s) ? inputOf(s) : MOMENTUM_DEFAULTS.inputSelection, frequency: c.frequency, freqKey: momFreqKey(c.frequency) },
      metric: metricOf(s), firingMode: c.firingFilter, firingN: c.firingBars,
    }),
    asked: (s) => ({
      mode: s.mode, ...(s.mode === "revision" ? { rev_metric: s.rev_metric, rev_lookback_days: s.rev_lookback_days } : { lookback_days: s.lookback_days }),
      threshold_pct: s.threshold_pct, signal_side: s.signal_side, ...metricAsked(s),
    }),
    notOffered: "a percentile crossing read against its side (a row's Screen on the page): the page itself runs those. Its Screen takes names alone (no pair, no combined basket), as the page's does",
  },
  {
    key: "z", kind: "zscore-signal",
    route: "/z-optimizer", title: "Z-Score", preset: "zscore",
    scope: { input: false },
    reopen: (s) => ({ selectedMetric: s.metric }),
    what: "One z-score reading of a metric crossing a level: the `metric` (a valuation multiple, a yield, an estimate, or the close), standardized by `transform` over `window` bars, against ±`level`. `signal: breakout` reads the z-score going beyond the level, `reversion` coming back inside it, `both` either; `signal_side` is the side read (long or short). A name fires when the last such crossing is recent enough; a name without the metric isn't listed.",
    defaults: { frequency: ZSCORE_DEFAULTS.frequency, datePreset: ZSCORE_DEFAULTS.datePreset, firingBars: Z_SCREEN_DEFAULTS.firingN },
    settings: z.object({
      metric: z.string().min(1).max(80).default(ZSCORE_DEFAULTS.selectedMetric),
      transform: z.enum(Z_TRANSFORMS).default(ZSCORE_DEFAULTS.transform as "none"),
      window: z.number().int().min(5).max(2520).default(Z_SCREEN_DEFAULTS.window),
      level: z.number().min(0.1).max(10).default(Z_SCREEN_DEFAULTS.threshold),
      signal: z.enum(Z_SIGNAL_TYPES).default(Z_SCREEN_DEFAULTS.signalType),
      signal_side: z.enum(["long", "short"]).default(Z_SCREEN_DEFAULTS.side),
      frac_diff_d: z.number().min(0.05).max(1).default(Z_SCREEN_DEFAULTS.fracDiffD),
    }).strict(),
    doc: {
      metric: "the series the z-score is read on (list_metrics has the names; close is the price)",
      transform: "how the metric is standardized: none is the plain z-score",
      window: "bars the z-score looks back over (the page sweeps 21 to 1,260)",
      level: "the level in standard deviations, read on both sides",
      signal: "breakout (going beyond the level), reversion (coming back inside it) or both",
      signal_side: "long or short: the side whose crossings are read",
      frac_diff_d: "the fractional-difference order; transform fracdiff only",
    },
    classified: false,
    // The page's Frequency buttons for a list of names: its three, and the z-score on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    label: (s, c) => zScreenLabel({ transform: s.transform, frequency: c.frequency, metric: s.metric }, s.window, s.transform === "fracdiff" ? s.frac_diff_d : undefined, s.level, s.signal, s.signal_side),
    // pages/ZScoreOptimizer.tsx "Alert me" getSpec (evalScreenSpec) with the page's zScreenSettings.
    spec: (c, s, tickers) => evalScreenSpec({
      tickers: tickers.map((t) => t.ticker), cfg: zCfgOf(s),
      label: zScreenLabel({ transform: s.transform, frequency: c.frequency, metric: s.metric }, s.window, s.transform === "fracdiff" ? s.frac_diff_d : undefined, s.level, s.signal, s.signal_side),
      range: { datePreset: c.period, rollingEnd: false },
      settings: { selectedMetric: s.metric, dateRange: createDateRangeFromPreset(c.period), freqKey: zFreqKey(c.frequency), frequency: c.frequency },
      firingMode: c.firingFilter, firingN: c.firingBars,
    }),
    asked: (s) => ({ metric: s.metric, transform: s.transform, window: s.window, level: s.level, signal: s.signal, signal_side: s.signal_side, ...(s.transform === "fracdiff" ? { frac_diff_d: s.frac_diff_d } : {}) }),
    notOffered: "Its Screen takes names alone (no pair, no combined basket), as the page's does",
  },
  {
    key: "combo", kind: "combo-signal",
    route: "/combo-optimizer", title: "Combo", preset: "combo",
    what: `One trigger with up to a few filters, as the Combo page's Evaluate tab reads it: the trigger is an event (${COMBO_TRIGGER_NAMES.join(", ")}), and it counts only on bars where every filter holds (${COMBO_FILTERS.join(", ")}). A name fires when the trigger last fired, with its filters, recently enough. \`signal_side\` is the side the signal is read as: the trigger's own unless given.`,
    defaults: { frequency: COMBO_DEFAULTS.frequency, datePreset: COMBO_DEFAULTS.datePreset, firingBars: COMBO_SCREEN_DEFAULTS.firingN },
    settings: z.object({
      trigger: z.enum(COMBO_TRIGGER_NAMES),
      filters: z.array(z.string()).max(4).default([]),
      signal_side: z.enum(["long", "short"]).optional(),
      ...METRIC_SHAPE,
    }).strict(),
    doc: {
      trigger: "the event, by the page's own name for it (no default: the page opens with none picked)",
      filters: `the conditions that have to hold on the trigger's bar, by the page's names: ${COMBO_FILTERS.join(", ")}`,
      signal_side: "long or short; left out, a buy trigger is long and a sell trigger short",
      ...METRIC_DOC,
    },
    classified: false,
    refuse: (s) => {
      const unknown = (s.filters as string[]).filter((f) => !COMBO_FILTERS.includes(f));
      return unknown.length ? `no filter ${unknown.map((f) => `"${f}"`).join(", ")}: the filters are ${COMBO_FILTERS.join(", ")}` : undefined;
    },
    // The page's Frequency buttons for a list of names: its three, and the indicators on weeks or months carried onto the days.
    frequencies: WITH_PROJECTED,
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "combo", "metric", metricOf(s)!); return {}; },
    reopen: (s) => (metricOf(s) ? { inputSelection: inputOf(s) } : {}),
    label: (s) => comboScreenLabel(comboCfgOf(s)),
    // pages/ComboOptimizer.tsx "Alert me" getSpec (evalScreenSpec) with the page's comboScreenSettings, whose Input
    // Series holds the metric (the page passes no `metric` beside it).
    spec: (c, s, tickers) => evalScreenSpec({
      tickers: tickers.map((t) => t.ticker), cfg: comboCfgOf(s), label: comboScreenLabel(comboCfgOf(s)), range: { datePreset: c.period, rollingEnd: false },
      settings: { inputSelection: inputOf(s), dateRange: createDateRangeFromPreset(c.period), frequency: c.frequency },
      firingMode: c.firingFilter, firingN: c.firingBars,
    }),
    asked: (s) => ({ trigger: s.trigger, filters: s.filters, signal_side: comboCfgOf(s).direction, ...metricAsked(s) }),
    notOffered: "another price series as the input (HL2, OHLC4, Heikin-Ashi, log): the page itself runs that. Its Screen takes names alone (no pair, no combined basket), as the page's does",
  },
  {
    key: "dualma", kind: "dual-ma-signal",
    route: "/dual-ma-optimizer", title: "Dual MA", preset: "dualma",
    noPeriod: "the page has no date range: it reads every bar since 2000",
    frequencies: DUAL_MA_FREQS,
    what: "One Dual MA configuration: a bias average and a shorter trigger average. The bias is up when the price is above the bias average and that average slopes up (read by `slope` over `slope_lookback` bars), down the other way; a long is entered when the bias is up and the price crosses above the trigger average, a short the other way when `allow_short` is on. A name fires when its last entry is recent enough; the detail says whether it is still in the position.",
    defaults: { frequency: DUAL_MA_FREQUENCY, datePreset: "", firingBars: DUAL_MA_SCREEN_DEFAULTS.firingBars },
    settings: z.object({
      bias_type: z.enum(MA_TYPES).default(DUAL_MA_DEFAULT_CFG.biasMAType as "EMA"),
      bias_length: z.number().int().min(2).max(500).default(DUAL_MA_DEFAULT_CFG.biasLen),
      trigger_type: z.enum(MA_TYPES).default(DUAL_MA_DEFAULT_CFG.triggerMAType as "WMA"),
      trigger_length: z.number().int().min(1).max(400).default(DUAL_MA_DEFAULT_CFG.triggerLen),
      slope: z.enum(Object.keys(SLOPE_METHODS) as [string, ...string[]]).default(DUAL_MA_DEFAULT_CFG.slopeMethod),
      slope_lookback: z.number().int().min(1).max(120).default(DUAL_MA_DEFAULT_CFG.slopeLookback),
      slope_min_pct: z.number().min(0).max(20).default(DUAL_MA_DEFAULT_CFG.slopeMinPct * 100),
      allow_short: z.boolean().default(DUAL_MA_DEFAULT_CFG.allowShort),
      ...METRIC_SHAPE,
      ...PRICE_SERIES_SHAPE,
    }).strict(),
    doc: {
      bias_type: "the bias average's type",
      bias_length: "the bias average's length in bars",
      trigger_type: "the trigger average's type",
      trigger_length: "the trigger average's length, under the bias length",
      slope: `how the bias average's slope is read: ${Object.entries(SLOPE_METHODS).map(([key, name]) => `${key} (${name})`).join(", ")}`,
      slope_lookback: "bars the slope is read over",
      slope_min_pct: "the least slope that counts, in percent; diff_pct only",
      allow_short: "also enter shorts",
      ...METRIC_DOC,
      ...PRICE_SERIES_DOC,
    },
    classified: false,
    // lib/dualMaSweep: a configuration whose trigger isn't shorter than its bias isn't traded.
    refuse: (s) => (s.trigger_length >= s.bias_length ? "trigger_length has to be under bias_length" : priceSeriesRefusal(s)),
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (metricOf(s)) await workbookMetric(k, "dualma", "metric", metricOf(s)!); return {}; },
    reopen: (s) => (metricOf(s) || priceSeriesOf(s) ? { inputSelection: inputOf(s) } : {}),
    label: (s) => paramsLabel(dualMaCfgOf(s)),
    // pages/DualMAOptimizer.tsx "Alert me" getSpec (lib/dualMaDefaults dualMaScreenSpec): the page's state, here
    // its defaults with what was asked. The page's "within" is the tool's "recent". On a metric the averages read
    // the metric and the trades the price (the page's Input Series).
    spec: (c, s, tickers) => dualMaScreenSpec({
      list: tickers.map((t) => ({ ticker: t.ticker, name: t.name })), params: dualMaCfgOf(s), label: paramsLabel(dualMaCfgOf(s)),
      inputSelection: inputOf(s), frequency: c.frequency, metric: metricOf(s), firingFilter: c.firingFilter === "today" ? "today" : "within", firingBars: c.firingBars,
    }),
    asked: (s) => ({
      bias_type: s.bias_type, bias_length: s.bias_length, trigger_type: s.trigger_type, trigger_length: s.trigger_length, slope: s.slope, slope_lookback: s.slope_lookback,
      ...(s.slope === "diff_pct" ? { slope_min_pct: s.slope_min_pct } : {}), allow_short: s.allow_short, ...metricAsked(s), ...priceSeriesAsked(s),
    }),
    notOffered: "Its Screen takes names alone (no pair, no combined basket), as the page's does",
  },
  {
    key: "range", kind: "range-bands",
    route: "/range-optimizer", title: "Range", preset: "range",
    noPeriod: "the page has no date range: it reads every bar each name has",
    frequencies: ["daily", "weekly", "monthly"],
    what: `The Range search on the names given as one pool: the indicators (\`indicators\`, by default the six the page opens with: RSI 14, 20-bar rate of change, Stochastic %K, the 50-bar EMA's slope, price against its 200-bar SMA, the 50/200 SMA spread) are each cut into \`bins\` buckets, and every combination of \`combo_size\` of them is read for the return \`horizon_bars\` bars later, over every name's bars together. A name is listed when its newest bar sits in one of the ${RANGE_SCREEN_TOP_BANDS} strongest long bands (the long side) or the ${RANGE_SCREEN_TOP_BANDS} strongest short bands (the short side), once for each band it sits in, with the band and what followed it.`,
    defaults: { frequency: RANGE_DEFAULTS.frequency, datePreset: "", firingBars: 0 },
    settings: z.object({
      combo_size: z.number().int().refine((v) => (RANGE_COMBO_SIZES as readonly number[]).includes(v), { message: `one of ${RANGE_COMBO_SIZES.join(", ")}` }).default(RANGE_DEFAULTS.comboSize),
      bins: z.number().int().refine((v) => (RANGE_BINS as readonly number[]).includes(v), { message: `one of ${RANGE_BINS.join(", ")}` }).default(RANGE_DEFAULTS.bins),
      horizon_bars: z.number().int().refine((v) => RANGE_HORIZONS.some((h) => h.days === v), { message: `one of ${RANGE_HORIZONS.map((h) => h.days).join(", ")}` }).default(RANGE_DEFAULTS.horizonDays),
      min_hits: z.number().int().min(5).max(5000).default(RANGE_DEFAULTS.minHits),
      min_lift_pct: z.number().min(0).max(100).default(RANGE_DEFAULTS.minLiftPct),
      ...RANGE_INDICATORS_SHAPE, ...METRIC_SHAPE, ...PRICE_SERIES_SHAPE,
    }).strict(),
    doc: {
      ...RANGE_INDICATORS_DOC, ...METRIC_DOC,
      price_series: "the price series the search reads, the page's Input Series: close, hl2 ((high + low) / 2), ohlc4 (the average of the open, high, low and close), heikin (Heikin-Ashi's close, the same number as ohlc4) or log (the log of the close)",
      combo_size: "indicators in one band: 2 or 3",
      bins: "buckets each indicator's readings are cut into: 3, 4, 5 or 10",
      horizon_bars: `bars ahead a band's return is read: ${RANGE_HORIZONS.map((h) => `${h.days} (${h.label})`).join(", ")} on daily bars; on weekly or monthly bars it is that many of those bars`,
      min_hits: "the fewest bars a band needs inside it, over the whole pool, to be kept",
      min_lift_pct: "percentage points a band's mean return has to differ from every bar's mean",
    },
    classified: false,
    label: (s) => rangeScreenLabel(rangeIndicatorsAsked(s) ?? rangeOpeningIndicators(), s.horizon_bars),
    noFired: `it lists the names whose newest bar sits in one of the top ${RANGE_SCREEN_TOP_BANDS} long or short bands`,
    says: true,
    // The keys pages/RangeOptimizer.tsx applyInputs reads: the indicators (the six it opens with, or those asked), all
    // selected, and the search's settings.
    reopen: (s) => {
      const indicators = rangeIndicatorsAsked(s) ?? rangeOpeningIndicators();
      return {
        indicators, selectedIds: indicators.map((i) => i.id), comboSize: s.combo_size, bins: s.bins, horizonDays: s.horizon_bars, minHits: s.min_hits, minLiftPct: s.min_lift_pct, maxPoolTickers: null,
        // The page's Input Series, which its restore reads (a metric, or another price series).
        ...(metricOf(s) || priceSeriesOf(s) ? { inputSelection: inputOf(s) } : {}),
      };
    },
    refuse: (s) => rangeIndicatorsRefusal(s) ?? priceSeriesRefusal(s),
    // pages/RangeOptimizer.tsx "Alert me" getSpec (lib/rangeDefaults rangeScreenSpec): the page's state, here its
    // opening indicators (or those asked) and input with what was asked.
    spec: (c, s, tickers) => rangeScreenSpec({
      tickers: tickers.map((t) => t.ticker), inputSelection: metricOf(s) || priceSeriesOf(s) ? inputOf(s) : RANGE_INPUT_SELECTION, freqMode: rangeFreqMode(c.frequency), activeIndicators: rangeIndicatorsAsked(s) ?? rangeOpeningIndicators(), metric: metricOf(s),
      horizonDays: s.horizon_bars, bins: s.bins, comboSize: s.combo_size, minHits: s.min_hits, minLiftPct: s.min_lift_pct,
    }),
    asked: (s) => ({ ...rangeIndicatorsAskedOut(s), ...metricAsked(s), ...priceSeriesAsked(s), combo_size: s.combo_size, bins: s.bins, horizon_bars: s.horizon_bars, min_hits: s.min_hits, min_lift_pct: s.min_lift_pct }),
    notOffered: "an average's own options (T3's factor and source, ALMA's offset and sigma, FRAMA's FC and SC, LSMA's offset), which stay at the page's defaults: the page itself sets those. Its Alert me is its Pool's and its Basket stock by stock's, so there is no walk-forward split, no pair and no combined basket",
    caution: () => "the bands are the strongest of many found on these names' own past, after the fact, and nothing here was tested on bars the search didn't see; a band's bars are often consecutive days whose returns overlap, so its t overstates. A different set of names is a different pool, and so different bands",
  },
  {
    key: "macrosens", kind: "macro-sensitivity",
    route: "/macro-sensitivity", title: "Macro Sens", preset: "", presetKey: "reit-viz:macro-sens:presets",
    // The page's template apply is its own restore (hydrateState): the factor, the bars and the windows by their
    // keys, and the names as the template's exact saved list (lib/universePin), which the page runs as its targets.
    config: (names, c, s) => {
      const { menus } = macroMenus(s, c.frequency);
      return { search: "", manualTickers: [], extraSymbols: "", ...menus, lookback: c.period, universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" } };
    },
    what: `The Macro Sensitivity regression: each name's return on the change in one factor (a series of the macro catalog, \`factor\`, or another symbol's price, \`factor_ticker\`), with a market control beside it, over the period, and that β again on a rolling window. A name is listed when its newest rolling β stands at or above the ${MACRO_SENS_HI_PCTILE}th percentile of its own rolling history (the long side: more sensitive than it usually is) or at or under the ${MACRO_SENS_LO_PCTILE}th (the short side). A side is a place in the β's own history, not a view on the price.`,
    defaults: { frequency: MACRO_SENS_DEFAULTS.freq, datePreset: MACRO_SENS_DEFAULTS.lookback, firingBars: 0 },
    frequencies: MACRO_SENS_FREQS, periods: MACRO_LOOKBACKS.map((l) => l.key),
    settings: z.object({
      factor: z.string().min(1).max(40).default(MACRO_SENS_DEFAULTS.macroId),
      factor_ticker: z.string().min(1).max(20).optional(),
      market_control: z.string().min(1).max(20).default(MACRO_SENS_DEFAULTS.marketCtrl),
      lag: z.number().int().min(0).max(24).default(MACRO_SENS_DEFAULTS.lag),
      roll_window: z.number().int().min(10).max(2520).optional(),
      regime_window: z.number().int().min(1).max(1260).optional(),
    }).strict(),
    doc: {
      factor: "the macro catalog's id of the factor (macro_series lists them): a rate is read as its change in basis points, any other series as its percent change",
      factor_ticker: "a symbol whose price is the factor, in place of a catalog series",
      market_control: "the symbol regressed beside the factor, so the β is what the factor adds: SPY, VNQ, any other symbol, or none",
      lag: "bars the factor leads the return by: 0 is the same bar",
      roll_window: "the rolling β's window in bars; left out, the page's own for the bars (252 daily, 52 weekly, 36 monthly, 12 quarterly)",
      regime_window: "bars the factor's rising or falling is read over; left out, the page's own (126, 26, 6, 2)",
    },
    classified: false,
    refuse: (s) => (s.factor_ticker && String(s.factor_ticker).trim().toUpperCase() === String(s.market_control).trim().toUpperCase() ? "the factor is also the market control, so the controlled β is undefined: another market_control, or none" : undefined),
    // The catalog's entry of the factor, which the page holds beside its id: the bars it prints on and its unit.
    prepare: async (s, k) => {
      if (s.factor_ticker) return {};
      const all = k.need(await k.api.get("/api/macro/catalog"), "the macro catalog") as { id: string }[];
      const meta = all.find((x) => x.id === s.factor) ?? all.find((x) => x.id.toUpperCase() === String(s.factor).trim().toUpperCase());
      if (!meta) throw new Error(`macrosens's settings: factor: no series "${s.factor}" in the macro catalog (macro_series lists them)`);
      return { factor: meta.id, factor_meta: meta };
    },
    label: (s, c) => { const m = macroMenus(s, c.frequency); return macroSensScreenLabel(m.menus.factorSource, m.menus.macroId, m.menus.factorTicker, m.effFreq); },
    noFired: `it lists the names whose rolling β stands in the top or bottom tenth of its own history now`,
    says: true,
    // pages/MacroSensitivity.tsx "Alert me" getSpec (lib/macroSensDefaults macroSensScreenSpec): the page's state,
    // here its defaults with what was asked, resolved by the page's own rule.
    spec: (c, s, tickers) => {
      const m = macroMenus(s, c.frequency);
      return macroSensScreenSpec({
        targets: tickers.map((t) => t.ticker), factorSource: m.menus.factorSource, macroId: m.menus.macroId, factorTicker: m.menus.factorTicker, factorMeta: m.factorMeta,
        effFreq: m.effFreq, marketSym: m.marketSym, lag: m.menus.lag, lookback: c.period, effRoll: m.effRoll, effRegime: m.effRegime, ySettings: {},
      });
    },
    asked: (s) => ({
      ...(s.factor_ticker ? { factor_ticker: String(s.factor_ticker).trim().toUpperCase() } : { factor: s.factor }), market_control: String(s.market_control).trim().toUpperCase() === "NONE" ? "none" : String(s.market_control).trim().toUpperCase(),
      lag: s.lag, ...(s.roll_window != null ? { roll_window: s.roll_window } : {}), ...(s.regime_window != null ? { regime_window: s.regime_window } : {}),
    }),
    notOffered: "a metric in place of the price as the series regressed, the workbook's class filters as the scope, and the β table itself (every name's β, t and R², by regime): the page itself shows those",
    caution: (s) => (s.factor_meta && s.factor_meta.freq && s.factor_meta.freq !== "D" ? `${s.factor} prints ${({ W: "weekly", M: "monthly", Q: "quarterly" } as Record<string, string>)[s.factor_meta.freq] ?? s.factor_meta.freq}: bars shorter than that are read on its own, as the page does (the configuration's name says which)` : undefined),
  },
  {
    key: "levels", kind: "levels-breakouts",
    route: "/levels", title: "Levels", preset: "", presetKey: "reit-viz:levels:presets", ownName: true,
    // The page's template apply is its own restore: the Universe scope on the names as a group of typed names, the
    // bars, the date preset (its range is measured when the page reopens), the window and every detector's knobs
    // by the page's own keys.
    config: (names, c, s) => ({
      source: LEVELS_DEFAULTS.source, groupScope: typedNamesScope(names), universePin: null, datePreset: c.period, asOfDate: "", timeframe: c.frequency, ...levelsState(s).st, lookback: levelsLookback(c),
    }),
    what: "The Levels & Trendlines screen: each name's support and resistance (horizontal levels, moving averages, Fibonacci levels), its Trendlines v2 lines, N-bar highs and lows, volatility squeezes, chart patterns and, when switched on, MACD-cross levels, over the period, and which of them broke. A name is listed once for each break (or failed pattern) within the window: up through resistance is the long side, down through support the short. Levels still intact and patterns still forming are never listed.",
    defaults: { frequency: LEVELS_DEFAULTS.timeframe, datePreset: LEVELS_DEFAULTS.datePreset, firingBars: LEVELS_DEFAULTS.lookback },
    frequencies: ["daily", "weekly", "monthly"], periods: SCAN_DATE_PRESETS,
    settings: z.object({
      horizontal: z.boolean().default(LEVELS_DEFAULTS.scanHorizontal),
      ma_levels: z.boolean().default(LEVELS_DEFAULTS.scanMA),
      fib_levels: z.boolean().default(LEVELS_DEFAULTS.scanFib),
      trendlines: z.boolean().default(LEVELS_DEFAULTS.scanTrendlines),
      donchian: z.boolean().default(LEVELS_DEFAULTS.scanDonchian),
      donchian_lengths: z.string().max(40).default(LEVELS_DEFAULTS.donchianNs.join(",")),
      squeeze: z.boolean().default(LEVELS_DEFAULTS.scanSqueeze),
      squeeze_pctile: z.number().int().min(1).max(50).default(LEVELS_DEFAULTS.squeezePctile),
      patterns: z.boolean().default(LEVELS_DEFAULTS.scanPatterns),
      pattern_sensitivity: z.number().int().min(0).max(100).default(LEVELS_DEFAULTS.patternSens),
      macd_levels: z.boolean().default(LEVELS_DEFAULTS.scanMacdSr),
      macd_fast: z.number().int().min(1).max(200).default(LEVELS_DEFAULTS.macdSrFast),
      macd_slow: z.number().int().min(1).max(400).default(LEVELS_DEFAULTS.macdSrSlow),
      macd_signal: z.number().int().min(1).max(100).default(LEVELS_DEFAULTS.macdSrSignal),
      macd_osc_ma: z.enum(["EMA", "SMA"]).default(LEVELS_DEFAULTS.macdSrOscMa),
      macd_signal_ma: z.enum(["EMA", "SMA"]).default(LEVELS_DEFAULTS.macdSrSigMa),
      macd_break: z.enum(["wick", "close"]).default(LEVELS_DEFAULTS.macdSrBreakRule),
      break_pct: z.number().min(0).max(10).default(LEVELS_DEFAULTS.breakPctUi),
      min_score: z.number().min(0).max(1).default(LEVELS_DEFAULTS.minScore),
      top_lines: z.number().int().min(1).max(20).default(LEVELS_DEFAULTS.topN),
      sr_tolerance_pct: z.number().min(0.1).max(5).default(LEVELS_DEFAULTS.srTolerancePct),
      sr_bounce_pct: z.number().min(0.5).max(10).default(LEVELS_DEFAULTS.srBounceThresholdPct),
      sr_bounce_lookahead: z.number().int().min(1).max(20).default(LEVELS_DEFAULTS.srBounceLookahead),
      sr_hold_bars: z.number().int().min(1).max(20).default(LEVELS_DEFAULTS.srHoldBars),
      sr_min_touches: z.number().int().min(1).max(10).default(LEVELS_DEFAULTS.srMinTouches),
      sr_pivot_left: z.number().int().min(1).max(50).default(LEVELS_DEFAULTS.srPivotLeft),
      sr_pivot_right: z.number().int().min(1).max(50).default(LEVELS_DEFAULTS.srPivotRight),
      ma_types: z.array(z.enum(MA_TYPES)).min(1).max(MA_TYPES.length).default([...LEVELS_DEFAULTS.maTypesList] as (typeof MA_TYPES)[number][]),
      ma_periods: z.string().max(60).default(LEVELS_DEFAULTS.maPeriodsList.join(",")),
      line_pivot_period: z.number().int().min(2).max(100).default(LEVELS_DEFAULTS.tlTvPeriod),
      line_pivot_count: z.number().int().min(2).max(6).default(LEVELS_DEFAULTS.tlTvCount),
      line_tolerance_pct: z.number().min(0).max(5).default(LEVELS_DEFAULTS.tlTvTolPct),
      hide_broken_lines: z.boolean().default(LEVELS_DEFAULTS.tlFilterBroken),
    }).strict(),
    doc: {
      horizontal: "horizontal support and resistance levels",
      ma_levels: "moving averages as levels (`ma_types`, `ma_periods`)",
      fib_levels: "Fibonacci levels of the last year's swing",
      trendlines: "Trendlines v2 lines (support lines broken down, resistance lines broken up)",
      donchian: "N-bar high and low breakouts (`donchian_lengths`)",
      donchian_lengths: `the N-bar lengths, as text: any of ${LEVELS_DONCHIAN_NS.join(", ")}`,
      squeeze: "breakouts out of a volatility squeeze",
      squeeze_pctile: "a squeeze is a Bollinger width at or under this percentile of its own history",
      patterns: "chart-pattern breakouts and failures",
      pattern_sensitivity: "0 to 100, as Charts' Pattern panel",
      macd_levels: "MACD-cross anchored levels and their breaks (off on the page until switched on)",
      macd_fast: "MACD levels: the fast length", macd_slow: "the slow length", macd_signal: "the signal length",
      macd_osc_ma: "the MACD line's averages: EMA or SMA", macd_signal_ma: "the signal line's average",
      macd_break: "a MACD level breaks on a wick through it, or only on a close",
      break_pct: "a break needs a close at least this percent beyond the line",
      min_score: "the least strength, 0 to 1, a level or line needs",
      top_lines: "trendlines kept a side",
      sr_tolerance_pct: "how near a bar counts as touching a level, in percent",
      sr_bounce_pct: "the move off a level that counts as a bounce, in percent",
      sr_bounce_lookahead: "bars a bounce may take", sr_hold_bars: "bars a level has to hold",
      sr_min_touches: "the fewest touches a horizontal level needs",
      sr_pivot_left: "bars to the left a pivot has to top or bottom", sr_pivot_right: "bars to the right",
      ma_types: "the averages read as levels",
      ma_periods: `their lengths, as text: any of ${LEVELS_MA_PERIODS.join(", ")}`,
      line_pivot_period: "Trendlines v2: a pivot is the extreme of this many bars on each side",
      line_pivot_count: "lines run between the last so many pivots a side",
      line_tolerance_pct: "how far past a line a close may go before the line counts as broken, in percent",
      hide_broken_lines: "leave lines already broken out of the detector's list",
    },
    classified: false,
    refuse: (s) => {
      const d = levelsState(s);
      if (!d.anyDetector) return "no detector is switched on";
      const lens = levelsNumbers(s.donchian_lengths), periods = levelsNumbers(s.ma_periods);
      if (lens.some((n) => !(LEVELS_DONCHIAN_NS as readonly number[]).includes(n))) return `donchian_lengths: any of ${LEVELS_DONCHIAN_NS.join(", ")}, as text ("20,55")`;
      if (!periods.length || periods.some((n) => !LEVELS_MA_PERIODS.includes(n))) return `ma_periods: any of ${LEVELS_MA_PERIODS.join(", ")}, as text ("50,200")`;
      return s.macd_fast >= s.macd_slow ? "macd_fast has to be under macd_slow" : undefined;
    },
    // The page's Lookback counts from 1 (the newest bar alone), which is `fired: latest_bar`.
    refuseAsk: (_s, c) => (c.firingFilter === "recent" && c.firingBars < 1 ? "within_bars counts from 1 here (the newest bar alone, which is fired: latest_bar)" : undefined),
    // The alert's own name on the page: what breaks it reports, then the Universe scope and how many names.
    label: (s, _c, names) => levelsScreenName(levelsState(s), levelsUniverseLabel([], names)),
    says: true,
    // pages/LevelsAndTrendlines.tsx "Alert me" getSpec (lib/levelsDefaults levelsScreenSpec): the page's state,
    // here its defaults with what was asked, on the Universe scope as a frozen list of the names.
    spec: (c, s, tickers) => {
      const d = levelsState(s);
      return levelsScreenSpec({
        items: tickers.map((t) => ({ ticker: t.ticker, name: t.name })), universe: { kind: "list" }, datePreset: c.period, dateRange: null,
        anyLevelScan: d.anyLevelScan, scanTrendlines: d.st.scanTrendlines, scanDonchian: d.st.scanDonchian, donchianNs: d.st.donchianNs, scanSqueeze: d.st.scanSqueeze, squeezePctile: d.st.squeezePctile,
        scanPatterns: d.st.scanPatterns, patternSens: d.st.patternSens, breakPctUi: d.st.breakPctUi, scanHorizontal: d.st.scanHorizontal, scanMacdSr: d.st.scanMacdSr, macdSrConfig: levelsMacdSrConfig(d.st),
        lookback: levelsLookback(c), timeframe: c.frequency, srConfig: levelsSrConfig(d.st), trendlineConfig: levelsTrendlineConfig(d.st), topN: d.st.topN, minScore: d.st.minScore, source: LEVELS_DEFAULTS.source, metric: null,
      });
    },
    asked: (s) => {
      const on = ["horizontal", "ma_levels", "fib_levels", "trendlines", "donchian", "squeeze", "patterns", "macd_levels"].filter((key) => s[key]);
      return {
        detectors: on, break_pct: s.break_pct, min_score: s.min_score,
        ...(s.donchian ? { donchian_lengths: levelsNumbers(s.donchian_lengths) } : {}), ...(s.squeeze ? { squeeze_pctile: s.squeeze_pctile } : {}), ...(s.patterns ? { pattern_sensitivity: s.pattern_sensitivity } : {}),
        ...(s.ma_levels ? { ma_types: s.ma_types, ma_periods: levelsNumbers(s.ma_periods) } : {}), ...(s.trendlines ? { top_lines: s.top_lines } : {}),
        ...(s.macd_levels ? { macd: `${s.macd_fast}/${s.macd_slow}/${s.macd_signal}, ${s.macd_break}` } : {}),
      };
    },
    notOffered: "the detector's tables (every level and line with its strength, intact or broken), Level Proximity Rank, pairs and pair combos, a basket or a class as a scope that follows its members, a custom date range, an as-of date and a metric in place of the price: the page itself shows those",
  },
  {
    key: "valscreen", kind: "pd-screener",
    route: "/pd-screener", title: "P/D", preset: "", presetKey: "reit-viz:pd-screener:presets",
    // The tab's template apply reads the verdict's settings by these keys. Its scope is the Valuation Screener's
    // shared class filter, which can't hold a list of names: a reopen leaves the scope as it stands.
    config: (_names, _c, s) => ({ peerDimension: s.peers_by, valuationMetricSel: s.valuation_metric, growthMetricSel: s.growth_metric, sigmaFactor: s.band, verdictFilter: s.verdict }),
    reopenNote: "with the metrics, the peer group, the band and the verdict filter; its scope stays as the page has it (the Valuation Screener's scope is a class filter, which can't hold a list of names)",
    what: "The Valuation Screener's Premium ÷ Discount tab, on workbook names: each name's premium to its peers on a valuation metric, against its growth gap to them, read against the name's own history of the two. Attractive is a premium low for its growth gap (the long side), Expensive the reverse (the short side), Neutral neither. A name is listed when its verdict now is one asked for: Attractive or Expensive unless `verdict` names one. A name outside the workbook, or with no peer class, has no verdict.",
    defaults: { frequency: "daily", datePreset: "", firingBars: 0 },
    frequencies: ["daily"],
    noPeriod: "the tab has no date range: a verdict reads the name's whole history against its peers",
    settings: z.object({
      valuation_metric: z.string().min(1).max(80).default(UNIVERSE_VAL_METRIC),
      growth_metric: z.string().min(1).max(80).default(UNIVERSE_GROWTH_METRIC),
      peers_by: z.enum(PD_LEVELS).default(PD_SCREEN_DEFAULTS.peerDimension as "subindustry"),
      band: z.number().min(PD_SCREEN_MIN_BAND).max(3).default(PD_SCREEN_DEFAULTS.sigmaFactor),
      verdict: z.enum(PD_SCREEN_VERDICTS).default(PD_SCREEN_DEFAULTS.verdictFilter as "all"),
    }).strict(),
    doc: {
      valuation_metric: "the valuation metric the premium is read on (list_metrics gives the exact names)",
      growth_metric: "the growth metric the growth gap is read on: a growth rate, not an estimate's level",
      peers_by: "the classification level a name's peers share",
      band: "how near a past day's growth gap must be to today's to count as comparable, in σ",
      verdict: "all (Attractive and Expensive), or one verdict alone",
    },
    classified: true,
    prepare: async (s, k) => { await workbookMetric(k, "valscreen", "valuation_metric", s.valuation_metric); await workbookMetric(k, "valscreen", "growth_metric", s.growth_metric); return {}; },
    label: (s) => pdScreenLabel(s.valuation_metric, s.growth_metric, s.verdict),
    noFired: "it lists the names whose verdict now is one asked for",
    says: true,
    // components/valuation/PremiumDiscountScreenerTab.tsx "Alert me" getSpec (lib/pdDefaults pdScreenSpec): each
    // name with its peer class off its workbook row, the tab's settings, and no column filters.
    spec: (_c, s, tickers) => {
      const rows = new Map(tickers.map((t) => [t.ticker, t]));
      return pdScreenSpec({ tickers: tickers.map((t) => t.ticker), rowOf: (t) => rows.get(t), peerDimension: s.peers_by, valuationMetricSel: s.valuation_metric, growthMetricSel: s.growth_metric, sigmaFactor: s.band, verdictFilter: s.verdict, colFilters: {} });
    },
    asked: (s) => ({ valuation_metric: s.valuation_metric, growth_metric: s.growth_metric, peers_by: s.peers_by, band: s.band, verdict: s.verdict }),
    notOffered: "the table's column filters, the growth slot's default pseudo-metrics, a basket or a class as a scope that follows its members, and the whole table (every name's premium, growth gap and score): the page itself shows those; relative_value and rv_track_record read one name's verdict in depth",
  },
  {
    key: "valattr", hub: "valscreen", kind: "attribution-screener",
    route: "/attribution-screener", title: "Attribution", preset: "", presetKey: "reit-viz:attr-screener:presets",
    // The tab's template apply reads these keys; the condition and its name are what picking the preset sets.
    config: (_names, c, s) => ({
      basisMode: s.basis, basisPeriod: s.basis_period, windowDays: s.window_days, threshold: s.threshold, horizon: s.horizon_days, measure: s.measure, lookback: c.period, groupField: s.group_by,
      tab: "screen", cond: attrPresetOf(s).cond, condLabel: attrPresetOf(s).label,
    }),
    reopenNote: "with the basis, the window, the measure, the lookback and the condition; its scope stays as the page has it (the Valuation Screener's scope is a class filter, which can't hold a list of names)",
    what: `The Valuation Screener's Attribution tab, on workbook names: each name's price move over a window split into the change in its multiple (re-rating) and the change in its estimate (revisions), and the state that split puts it in (${Object.values(ATTR_STATE_LABELS).map((x) => x.label).join(", ")}). A name is listed when it entered a state within ${ATTR_SCREEN_ENTER_DAYS} bars and meets the preset's condition. A row has no side: the state is named, with the re-rating and the revision behind it.`,
    defaults: { frequency: "daily", datePreset: ATTR_SCREEN_DEFAULTS.lookback, firingBars: 0 },
    frequencies: ["daily"], periods: ATTR_SCREEN_LOOKBACKS.map((l) => l.key),
    settings: z.object({
      preset: z.enum(ATTR_PRESETS.map((p) => p.key) as [string, ...string[]]).default(ATTR_PRESETS[0].key),
      basis: z.enum(["auto", ...BASIS_FAMILIES] as [string, ...string[]]).default(ATTR_SCREEN_DEFAULTS.basisMode),
      basis_period: z.enum(BASIS_PERIODS as [string, ...string[]]).default(ATTR_SCREEN_DEFAULTS.basisPeriod),
      window_days: z.number().int().refine((v) => ATTR_SCREEN_WINDOWS.some((w) => w.days === v), { message: `one of ${ATTR_SCREEN_WINDOWS.map((w) => w.days).join(", ")}` }).default(ATTR_SCREEN_DEFAULTS.windowDays),
      threshold: z.number().min(0.5).max(0.99).default(ATTR_SCREEN_DEFAULTS.threshold),
      horizon_days: z.number().int().refine((v) => ATTR_SCREEN_HORIZONS.some((w) => w.days === v), { message: `one of ${ATTR_SCREEN_HORIZONS.map((w) => w.days).join(", ")}` }).default(ATTR_SCREEN_DEFAULTS.horizon),
      measure: z.enum(ATTR_MEASURES.map((m) => m.key) as [string, ...string[]]).default(ATTR_SCREEN_DEFAULTS.measure),
      group_by: z.enum(PD_LEVELS).default(ATTR_SCREEN_DEFAULTS.groupField as "subindustry"),
    }).strict(),
    doc: {
      preset: `the condition: ${ATTR_PRESETS.map((p) => `${p.key} (${p.label}: ${p.blurb})`).join("; ")}`,
      basis: "which estimate the multiple is built on: auto is FFO, then EPRA, then EPS, per name",
      basis_period: "the estimate's period: FY0, FY1, FY2, LTM, or ACT (the reported trailing twelve months)",
      window_days: `trading days the move is split over: ${ATTR_SCREEN_WINDOWS.map((w) => `${w.days} (${w.label})`).join(", ")}`,
      threshold: "the share of a move one driver needs to dominate it, 0.5 to under 1",
      horizon_days: `trading days ahead a state's record is read: ${ATTR_SCREEN_HORIZONS.map((w) => `${w.days} (${w.label})`).join(", ")}`,
      measure: `what a forward return is read against: ${ATTR_MEASURES.map((m) => `${m.key} (${m.label})`).join(", ")}`,
      group_by: "the classification level that makes a name's peers",
    },
    classified: false,
    label: (s) => attrScreenLabel(attrPresetOf(s).label),
    noFired: `it lists the names that entered a state within ${ATTR_SCREEN_ENTER_DAYS} bars`,
    says: true,
    // components/valuation/AttributionScreenerTab.tsx "Alert me" getSpec (lib/attributionScreenDefaults
    // attrScreenSpec): the tab's state, here its defaults with what was asked, on a frozen list of the names.
    spec: (c, s, tickers) => attrScreenSpec({
      targets: tickers.map((t) => t.ticker), universe: { kind: "list" }, groupField: s.group_by, basisMode: s.basis, basisPeriod: s.basis_period, windowDays: s.window_days, threshold: s.threshold,
      horizon: s.horizon_days, measure: s.measure, lookback: c.period, cond: attrPresetOf(s).cond,
    }),
    asked: (s) => ({ preset: s.preset, basis: s.basis, basis_period: s.basis_period, window_days: s.window_days, threshold: s.threshold, horizon_days: s.horizon_days, measure: s.measure, group_by: s.group_by }),
    notOffered: "a condition built clause by clause on the Screen tab, the table's column filters and a basket as a scope that follows its members: the page itself shows those. The Study tab (every past day a condition was met, and what followed) is research_evaluate's (page valattr); run_page's attribution reads one name's split in depth",
  },
  {
    key: "stock", kind: "stock-screener",
    route: "/screener", title: "Screener", preset: "", presetKey: "reit-viz:screener:presets",
    // The page's restore reads these keys: the conditions, the names as a group of typed names, single-name mode,
    // no column filter, no as-of day and no pinned list.
    config: (names, c, s) => ({ conditions: stockConditions(s, c.frequency), groupScope: typedNamesScope(names), screenMode: "single", colFilters: {}, asOf: "", universePin: null }),
    reopenNote: "on these names with the conditions; the page's saved state doesn't keep its relative-value filter, so a screen saved with one reopens without it",
    what: "The Stock Screener's single-name mode: the names that pass every condition (AND). A condition is a metric, or an indicator of one, against a value, another metric, or a percentile of its own history, on the latest bar or on any bar of a recent stretch. A workbook metric leaves names off the workbook out; price fields (close, volume) read any name. A relative-value filter can then keep one verdict.",
    defaults: { frequency: "daily", datePreset: "", firingBars: 0 },
    noPeriod: "a condition reads the latest bar, or any bar within its own any_within_days",
    settings: z.object({
      template: z.enum(SCREENER_TEMPLATES.map((t) => t.name) as [string, ...string[]]).optional(),
      conditions: z.array(STOCK_CONDITION).min(1).max(8).optional(),
      rv_filter: z.enum(STOCK_SCREEN_RV_FILTERS).default(STOCK_SCREEN_RV_DEFAULTS.filter),
      rv_peers_by: z.enum(PD_LEVELS).default(STOCK_SCREEN_RV_DEFAULTS.dimension as "subindustry"),
      rv_valuation_metric: z.string().min(1).max(80).default(STOCK_SCREEN_RV_DEFAULTS.valMetric),
      rv_growth_metric: z.string().min(1).max(80).default(STOCK_SCREEN_RV_DEFAULTS.growthMetric),
      rv_band: oneOf(STOCK_SCREEN_RV_BANDS, "").default(STOCK_SCREEN_RV_DEFAULTS.band),
    }).strict(),
    doc: {
      template: `one of the page's ready-made screens, in place of conditions: ${SCREENER_TEMPLATES.map((t) => `${t.name} (${t.description})`).join("; ")}`,
      conditions: `up to 8, all of which a name must pass. Each: metric (a workbook metric by its exact name from list_metrics, or close, open, high, low, volume); indicator and indicator_period to read it through one (${STOCK_SCREEN_INDICATORS.join(", ")}; the period opens on the indicator's own); is (${OPERATORS.join(", ")}); then one right side: value (yields and growth rates in percent), versus_metric (with versus_indicator and versus_indicator_period), or percentile 1 to 99 of the left side's own last percentile_days bars (${LOOKBACK_OPTIONS.map((o) => o.value).join(", ")}; 252 unless given); any_within_days to pass on any bar of that stretch (${LOOKBACK_PRESETS.map((o) => o.days).join(", ")}; the latest bar unless given); bars (${STOCK_FREQS.join(", ")}) where one condition reads other bars than the call's frequency`,
      rv_filter: "all (no filter), or keep only names whose relative-value verdict against their peers is attractive, expensive or neutral; names off the workbook pass unjudged",
      rv_peers_by: "the classification level a name's peers share, for the verdict",
      rv_valuation_metric: "the valuation metric the verdict's premium is read on",
      rv_growth_metric: "the growth metric the verdict's growth gap is read on",
      rv_band: `how near a past day's growth gap must be to today's to count as comparable, in σ: ${STOCK_SCREEN_RV_BANDS.join(", ")}`,
    },
    classified: true,
    refuse: (s) => {
      if (!!s.template === !!s.conditions) return "give conditions, or a template, one of the two";
      return ((s.conditions ?? []) as StockCond[]).map(stockCondProblem).find(Boolean);
    },
    // Each metric a condition or the verdict reads is a price field or one the workbook carries; and which of the
    // names are workbook names (the page marks the others price-only).
    prepare: async (s, k) => {
      const book = await k.workbook(k.api), carried = new Set(book.flatMap((n) => n.metrics ?? []));
      const check = (metric: string | undefined, where: string) => {
        if (metric != null && !isPriceField(metric) && !carried.has(metric)) throw new Error(`stock's settings: ${where}: no workbook name carries "${metric}" (list_metrics gives the exact names; price fields are close, open, high, low, volume)`);
      };
      ((s.conditions ?? []) as StockCond[]).forEach((x, i) => { check(x.metric, `conditions[${i}].metric`); check(x.versus_metric, `conditions[${i}].versus_metric`); });
      if (s.rv_filter !== "all") { check(s.rv_valuation_metric, "rv_valuation_metric"); check(s.rv_growth_metric, "rv_growth_metric"); }
      return { workbook_names: book.map((n) => k.upper(n.ticker)) };
    },
    label: (s, c) => stockScreenLabel(stockConditions(s, c.frequency)),
    noFired: "each condition says which bars it reads: the latest, or any within its own any_within_days",
    says: true,
    // pages/Screener.tsx "Alert me" getSpec (lib/stockScreenerDefaults stockScreenSpec): the names the run takes
    // (a workbook-only condition leaves price-only names out), each with its peer class on the verdict's level.
    spec: (c, s, tickers) => {
      const conditions = stockConditions(s, c.frequency), inBook = new Set(s.workbook_names as string[]);
      const scoped: (Meta & { priceOnly?: boolean })[] = tickers.map((t) => (inBook.has(t.ticker) ? t : { ...t, priceOnly: true }));
      return stockScreenSpec({ names: stockScreenNames(conditions, scoped), conditions, rvFilter: s.rv_filter, rvDimension: s.rv_peers_by, rvValMetric: s.rv_valuation_metric, rvGrowthMetric: s.rv_growth_metric, rvBand: s.rv_band });
    },
    asked: (s) => ({
      ...(s.template ? { template: s.template } : { conditions: s.conditions }), rv_filter: s.rv_filter,
      ...(s.rv_filter === "all" ? {} : { rv_peers_by: s.rv_peers_by, rv_valuation_metric: s.rv_valuation_metric, rv_growth_metric: s.rv_growth_metric, rv_band: s.rv_band }),
    }),
    caution: (s) => {
      const built = stockConditions(s, "daily");
      return [
        built.some(conditionNeedsWorkbook) ? "a condition here reads a workbook metric, so names off the workbook were left out before the screen ran, as the page leaves them out" : "",
        // The page's "any in" a stretch reads a series' own last bars, with no freshness rule (its latest-bar test has one).
        built.some((x) => (x.lookbackMode ?? "now") !== "now") ? "any_within_days reads a series' own last bars: a name whose series stopped is still read on them, so check a row's date" : "",
      ].filter(Boolean).join("; ") || undefined;
    },
    notOffered: "a correlation or a derived pair series as a condition's left side, an alert-engine condition (screen asks the alert engine one), a custom date range to pass within, an as-of day, the table's column filters, and the pairs and cointegration modes (pairs_screen ranks pairs): the page itself has those",
  },
  {
    key: "universal", kind: "universal-screener",
    // The page's "Alert me" passes no preset key and no state: a card opens the page as it stands.
    route: "/universal-screener", title: "Universal", preset: "", presetKey: null,
    what: "The Universal Hit-Rate screener on single names: every enabled signal, at each of its settings and each side, is backtested over each name's own history, and a setup (a name, a signal, a setting, a side) qualifies when its hit rate at the horizon is over the threshold with enough signals and enough a year. The screen lists the qualified setups firing now, each with its record. The sweep runs first and can take minutes on many names; the best of many setups is picked after the fact, so a high hit rate is no forecast.",
    defaults: { frequency: "daily", datePreset: "", firingBars: 0 },
    noPeriod: "a setup's record is read over each name's whole history",
    settings: z.object({
      horizon: z.enum(UNIVERSAL_HORIZONS).default(DEFAULT_SWEEP_SETTINGS.horizon as "3M"),
      hit_rate_pct: z.number().min(0).max(100).default(DEFAULT_SWEEP_SETTINGS.hitRateThreshold * 100),
      target_pct: z.number().min(0).max(100).default(DEFAULT_SWEEP_SETTINGS.targetPct),
      min_occurrences: z.number().int().min(1).max(1000).optional(),
      min_per_year: z.number().min(0).max(100).optional(),
      firing_within_bars: z.number().int().min(1).max(252).optional(),
      families: z.array(z.string()).min(1).max(4).optional(),
      signals: z.array(z.string()).min(1).max(24).optional(),
    }).strict(),
    doc: {
      horizon: "the horizon a setup's hit rate is read at; monthly bars have no 1W or 2W",
      hit_rate_pct: "a setup qualifies with a hit rate over this, in percent",
      target_pct: "a hit is a favourable move of at least this many percent within the horizon",
      min_occurrences: `the fewest past signals a setup needs (the bars' own unless given: ${Object.entries(BAR_MODE_DEFAULTS).map(([m, v]) => `${m} ${v.minOccurrences}`).join(", ")})`,
      min_per_year: `the fewest signals a year a setup needs (the bars' own unless given: ${Object.entries(BAR_MODE_DEFAULTS).map(([m, v]) => `${m} ${v.freqFloorPerYear}`).join(", ")}; valuation signals have a lower floor of their own)`,
      firing_within_bars: `firing now is a signal within this many bars of the newest (the bars' own unless given: ${Object.entries(BAR_MODE_DEFAULTS).map(([m, v]) => `${m} ${v.firingLookbackBars}`).join(", ")})`,
      families: `the signal families read, all unless given: ${UNIVERSAL_SINGLE_FAMILIES.join(", ")}`,
      signals: "signal ids to read in place of the screener's default ones (an unknown id is refused with the list of them)",
    },
    classified: false,
    refuse: (s) => {
      const bad = ((s.families ?? []) as string[]).filter((f) => !(UNIVERSAL_SINGLE_FAMILIES as readonly string[]).includes(f));
      return bad.length ? `families: one or more of ${UNIVERSAL_SINGLE_FAMILIES.join(", ")}` : undefined;
    },
    refuseAsk: (s, c) => (c.frequency === "monthly" && UNIVERSAL_SUB_MONTH_HORIZONS.includes(s.horizon) ? `monthly bars have no ${s.horizon} horizon: 1M or longer` : undefined),
    // Which of the names are workbook names: the page reads no valuation series for the others.
    prepare: async (_s, k) => ({ workbook_names: (await k.workbook(k.api)).map((n) => k.upper(n.ticker)) }),
    // The page's Run first: its library of qualified setups, on the page's settings with what was asked.
    library: {
      kind: "research-universal-sweep",
      spec: (c, s, tickers) => {
        const inBook = new Set(s.workbook_names as string[]);
        return {
          tickers: tickers.map((t) => t.ticker), priceOnly: tickers.map((t) => t.ticker).filter((t) => !inBook.has(t)),
          settings: universalSweepSettings({ barMode: c.frequency as "daily", horizon: s.horizon, hitRatePct: s.hit_rate_pct, targetPct: s.target_pct, minOccurrences: s.min_occurrences, minPerYear: s.min_per_year,
            firingBars: s.firing_within_bars, families: s.families, signals: s.signals }),
        };
      },
      join: (data) => {
        const rows = (data?.rows ?? []) as Row[];
        if (!rows.length) throw new Error("no setup qualified on these names: lower hit_rate_pct, min_occurrences or min_per_year, or read more signals");
        if (rows.length > UNIVERSAL_MAX_SETUPS) throw new Error(`${rows.length} setups qualified, over the ${UNIVERSAL_MAX_SETUPS} a screen re-detects: raise hit_rate_pct or read fewer names or signals`);
        return { library_rows: rows, library_settings: data.settings };
      },
    },
    label: (s) => (s.library_rows ? universalScreenLabel((s.library_rows as Row[]).length, false) : "its library is still being built"),
    noFired: "firing_within_bars says how recent a signal counts as firing now",
    says: true,
    // pages/UniversalScreener.tsx "Alert me" getSpec (lib/universalSweepDefaults universalScreenSpec): the library's
    // slim rows and the settings they were built with.
    spec: (_c, s) => universalScreenSpec(s.library_rows as Row[], s.library_settings),
    asked: (s) => ({
      horizon: s.horizon, hit_rate_pct: s.hit_rate_pct, target_pct: s.target_pct, ...(s.min_occurrences != null ? { min_occurrences: s.min_occurrences } : {}), ...(s.min_per_year != null ? { min_per_year: s.min_per_year } : {}),
      ...(s.firing_within_bars != null ? { firing_within_bars: s.firing_within_bars } : {}), ...(s.families ? { families: s.families } : {}), ...(s.signals ? { signals: s.signals } : {}),
      ...(s.library_rows ? { qualified_setups: (s.library_rows as Row[]).length, names_with_one: new Set((s.library_rows as Row[]).map((r) => r.subject)).size } : {}),
    }),
    notOffered: "pairs and the cointegration pair list, a metric as the technical signals' source, another metric for the valuation z-score, an as-of day and the table's column filters: the page itself has those; research_evaluate answers the library's whole table (every qualified setup, firing or not), and run_page's signal_rank ranks names by their live signals' past picks",
  },
  {
    key: "macross", kind: "ma-cross-signal",
    route: "/ma-crossover", title: "MA Cross", preset: "ma",
    // pages/MACrossoverOptimizer.tsx: the keys its restore reads back (the signal, what it reads, the sweep's types).
    reopen: (s) => ({ signalType: s.signal, minHold: s.min_hold_bars, optimizerMaScope: maConfigScope(s), ...maSharedState(s), ...(maMetricOf(s) ? { inputSelection: maInputOf(s) } : {}) }),
    frequencies: MA_FREQUENCIES,
    // A metric has to be one the workbook carries.
    prepare: async (s, k) => { if (maMetricOf(s)) await workbookMetric(k, "macross", "metric", maMetricOf(s)!); return {}; },
    what: "One MA Cross configuration out of the optimizer's sweep, and each name's current signal on it, on any of the page's seven signals. crossover: a fast average (`fast`: 10, 20 or 50 bars, of `ma_type`) against a slow one (`slow`: 50, 100 or 200, of `slow_type`); above is the long side (Golden), below the short (Death). price_cross: the price against one average (`length`, of `ma_type`). triple_price: the price above all three averages of `lengths` (long) or below all three (short). ma_stack: the three lined up, shortest on top (long) or on the bottom (short), with the price beyond them too where `with_price` is on. combo: `leg_a` and `leg_b` both true (long), or not (short). slope_curvature: one average's own reading by `family`: the price over it, its slope up, or its curvature up (long), and the reverse (short). indicator_cross: the same three readings of an indicator (`indicator`, `indicator_period`) against its own average. A name is listed when its signal is on `signal_side`: with `cross: fresh` only where it got there lately (within 63 bars for an average cross, three averages and a combo, 21 for a price cross: the engine's own windows), with `cross: standing` wherever it stands on that side. A slope or an indicator has no fresh cross: it is listed wherever it stands.",
    defaults: { frequency: MA_CROSS_DEFAULTS.frequency, datePreset: MA_CROSS_DEFAULTS.datePreset, firingBars: 0 },
    settings: z.object({
      ...MA_CONFIG_SHAPE,
      signal_side: z.enum(["long", "short"]).default(MA_CROSS_SCREEN_DEFAULTS.side),
      cross: z.enum(["fresh", "standing"]).default("fresh"),
      min_hold_bars: z.number().int().min(0).max(250).default(MA_CROSS_DEFAULTS.minHold),
    }).strict(),
    doc: {
      ...MA_CONFIG_DOC,
      family: "slope_curvature and indicator_cross: which reading: price_cross (the price, or the indicator, against the average), slope (the average's slope) or curvature (its curvature); all reads whichever of the three scored best on each name's own past",
      signal_side: "long (above, lined up, both legs true, slope or curvature up) or short (the reverse)",
      cross: `fresh (the page's "firing now": got there within the engine's window) or standing (on that side now, however long); slope_curvature and indicator_cross have no fresh cross and are read as standing`,
      min_hold_bars: "bars a signal must stand before the opposite one counts, in the run's backtest",
    },
    classified: true,
    refuse: (s) => maStray(s, maScreenDefaults(), MA_CONFIG_READ_BY) ?? (s.signal === "crossover" && s.fast >= s.slow ? "fast has to be under slow" : undefined) ?? maLegsRefuse(s),
    label: (s) => maCrossScreenName({ label: maConfigLabel(s), side: s.signal_side }),
    noFired: "it reads each name's current signal, fresh or standing: settings.cross",
    says: true,
    // pages/MACrossoverOptimizer.tsx "Alert me" getSpec (lib/maCrossDefaults maCrossScreenSpec): the optimizer's run
    // as the page holds it, here its defaults with what was asked, and the configuration to read out of it. The
    // nightly kind runs the sweep again for each name and looks the configuration up by its name.
    subjects: MA_SUBJECTS,
    spec: (c, s, tickers, subject = { kind: "names" }) => {
      const D = MA_CROSS_DEFAULTS;
      return maCrossScreenSpec({
        list: tickers, combinedBasket: subject.kind === "basket" ? subject.def : null, range: { datePreset: c.period, rollingEnd: false },
        state: {
          mode: maModeOf(subject.kind), pairTickerA: "", pairTickerB: "", dateRange: createDateRangeFromPreset(c.period), inputSelection: maInputOf(s),
          timeframeMode: maCrossTimeframe(c.frequency), frequency: c.frequency, returnBasis: D.returnBasis, peerLevel: D.peerLevel,
          signalType: s.signal, ...maSharedState(s), maType: D.maType,
          returnMode: D.returnMode, bandMin: D.bandMin, bandMax: D.bandMax, targetReturn: D.targetReturn, minHold: s.min_hold_bars,
        },
        maScope: maConfigScope(s), screen: { label: maConfigLabel(s), side: s.signal_side, signalType: s.signal },
        firingFilter: s.cross === "standing" ? "state" : "fresh", metric: maMetricOf(s),
      });
    },
    asked: (s) => {
      const D = maScreenDefaults();
      return { ...maConfigAsked(s, D), signal_side: s.signal_side, cross: maHasFresh(s.signal) ? s.cross : "standing", min_hold_bars: s.min_hold_bars, ...maParamsAsked(s, D) };
    },
    // The sweep reads a slope's or an indicator's current line off whichever of the family's sides scored best.
    caution: (s) => [
      // Only a slope or an indicator reads `family`: on any other signal it can't be moved off the page's.
      s.family === "all"
        ? "family all: each name's line is one of three readings (the price against the average, its slope, its curvature), whichever scored best on that name's own past, so two names' lines can be different readings; name one family to read the same thing on every name"
        : null,
      // lib/maCrossDefaults maSignalDetailText words every signal's figures as prices, as the page's table does.
      s.signal === "indicator_cross" && s.indicator !== "price" ? "a row's detail gives the indicator and its average with a $, as the page's table writes them: they are the indicator's values, not prices" : null,
    ].filter(Boolean).join("; ") || undefined,
    notOffered: "a weighted or rebalanced basket, weekly or monthly bars on pairs and another price series (the open, a high) as the input: the page itself runs those",
  },
  {
    key: "gapfill", kind: "gap-fill",
    route: "/gap-fill", title: "Gap Fill", preset: "", presetKey: "reit-viz:gap-fill:presets",
    config: (names, c, s) => ({ groupScope: typedNamesScope(names), search: "", universePin: null, datePreset: c.period, asOf: "", minGapPct: s.min_gap_pct, dirFilter: s.direction, includeFilled: false, bars: c.frequency }),
    what: "The Gap Fill scan: every price gap of at least `min_gap_pct` percent within the period that is still open (not yet traded back through), on daily bars or completed weeks. A name is listed once for each open gap; a gap up is the short side (its fill is a fall), a gap down the long side.",
    defaults: { frequency: GAP_FILL_DEFAULTS.bars, datePreset: GAP_FILL_DEFAULTS.datePreset, firingBars: 0 },
    frequencies: ["daily", "weekly"], periods: SCAN_DATE_PRESETS,
    settings: z.object({
      min_gap_pct: z.number().min(0).max(50).default(GAP_FILL_DEFAULTS.minGapPct),
      direction: z.enum(["both", "up", "down"]).default(GAP_FILL_DEFAULTS.dirFilter),
    }).strict(),
    doc: {
      min_gap_pct: "the smallest gap, in percent of the price before it",
      direction: "both, or only gaps up or only gaps down",
    },
    classified: false,
    label: (s, c) => gapFillScreenLabel({ bars: c.frequency as "daily", dirFilter: s.direction, minGapPct: s.min_gap_pct }),
    noFired: "it lists the gaps still open in the period, each with its date",
    says: true,
    // pages/GapFillScreener.tsx "Alert me" getSpec (lib/gapFillDefaults gapFillScreenSpec).
    spec: (c, s, tickers) => gapFillScreenSpec(tickers, { datePreset: c.period, minGapPct: s.min_gap_pct, dirFilter: s.direction, bars: c.frequency as "daily" }),
    asked: (s) => ({ min_gap_pct: s.min_gap_pct, direction: s.direction }),
    notOffered: "gaps already filled, the as-of replay and the fill odds table: the page itself shows those",
  },
  {
    key: "fib", kind: "fib-levels",
    route: "/fib-analysis", title: "Fib", preset: "", presetKey: "reit-viz:fib:presets",
    config: (names, c, s) => ({
      groupScope: typedNamesScope(names), search: "", universePin: null, mode: "tickers", freq: c.frequency, datePreset: c.period, asOf: "",
      lookbackBars: s.lookback_bars, tolPct: s.tolerance_pct, bounceThreshPct: s.bounce_pct, bounceLookahead: s.bounce_lookahead, holdBars: s.hold_bars, recentBounceBars: s.recent_bounce_bars,
      maxAbsDistPct: s.within_pct, minTouchesFilter: s.min_touches, onlyRecentBounces: s.only_recent_bounces, levelKind: s.levels,
    }),
    what: "The Fibonacci screener: each name's swing (its high and low over `lookback_bars`) and the Fibonacci levels of it, and the level nearest the price. A name is listed when that level is within `within_pct` percent of the price (and has the touches and the recent bounce asked for); above the level is the long side, below it the short.",
    defaults: { frequency: FIB_DEFAULTS.freq, datePreset: FIB_DEFAULTS.datePreset, firingBars: 0 },
    frequencies: FIB_FREQS, periods: SCAN_DATE_PRESETS,
    settings: z.object({
      within_pct: z.number().min(0.1).max(50).default(FIB_DEFAULTS.maxAbsDistPct),
      levels: z.enum(FIB_LEVEL_KINDS).default(FIB_DEFAULTS.levelKind),
      min_touches: z.number().int().min(0).max(50).default(FIB_DEFAULTS.minTouchesFilter),
      only_recent_bounces: z.boolean().default(FIB_DEFAULTS.onlyRecentBounces),
      lookback_bars: z.number().int().min(10).max(2520).default(FIB_DEFAULTS.lookbackBars),
      tolerance_pct: z.number().min(0.05).max(10).default(FIB_DEFAULTS.tolPct),
      bounce_pct: z.number().min(0.1).max(30).default(FIB_DEFAULTS.bounceThreshPct),
      bounce_lookahead: z.number().int().min(1).max(60).default(FIB_DEFAULTS.bounceLookahead),
      hold_bars: z.number().int().min(1).max(60).default(FIB_DEFAULTS.holdBars),
      recent_bounce_bars: z.number().int().min(1).max(120).default(FIB_DEFAULTS.recentBounceBars),
    }).strict(),
    doc: {
      within_pct: "how near the nearest level has to be, in percent of the price",
      levels: "which levels count: all, retracement (inside the swing) or extension (beyond it)",
      min_touches: "the fewest times the price has touched the level",
      only_recent_bounces: "only a level the price bounced off within recent_bounce_bars",
      lookback_bars: "bars the swing's high and low are found in",
      tolerance_pct: "how near a bar has to come to a level to count as a touch, in percent",
      bounce_pct: "the move away from a level that makes a touch a bounce, in percent",
      bounce_lookahead: "bars after a touch in which that move has to come",
      hold_bars: "bars a level has to hold after a touch",
      recent_bounce_bars: "how many bars back a bounce is still recent",
    },
    classified: false,
    label: (s, c) => fibScreenLabel({ mode: "tickers", freq: c.frequency, maxAbsDistPct: s.within_pct }),
    noFired: "it lists the names whose nearest level is within reach now",
    says: true,
    // pages/FibScreener.tsx "Alert me" getSpec (lib/fibDefaults fibScreenSpec), names mode on the price.
    spec: (c, s, tickers) => fibScreenSpec(tickers.map(fibNameTarget), {
      mode: "tickers", freq: c.frequency, datePreset: c.period, metric: null,
      lookbackBars: s.lookback_bars, tolPct: s.tolerance_pct, bounceThreshPct: s.bounce_pct, bounceLookahead: s.bounce_lookahead, holdBars: s.hold_bars, recentBounceBars: s.recent_bounce_bars,
      levelKind: s.levels, maxAbsDistPct: s.within_pct, minTouchesFilter: s.min_touches, onlyRecentBounces: s.only_recent_bounces,
    }),
    asked: (s) => ({
      within_pct: s.within_pct, levels: s.levels, min_touches: s.min_touches, only_recent_bounces: s.only_recent_bounces, lookback_bars: s.lookback_bars,
      tolerance_pct: s.tolerance_pct, bounce_pct: s.bounce_pct, bounce_lookahead: s.bounce_lookahead, hold_bars: s.hold_bars, recent_bounce_bars: s.recent_bounce_bars,
    }),
    notOffered: "pairs (the ratio's levels), a metric in place of the price and the as-of replay: the page itself runs those",
  },
  {
    key: "maslope", kind: "ma-slope",
    route: "/ma-slope", title: "MA Slope", preset: "", presetKey: "reit-viz:ma-slope:presets",
    config: (names, c, s) => ({
      settings: { ...slopeScanSettings(s), freq: c.frequency, asOf: "", scanScope: "list", listText: names.join(", ") },
      primaryH: slopeHorizonBars(c.frequency, s.horizon), tab: "scan",
    }),
    what: "MA Slope's Scan on one configuration: a turn in the slope of one moving average (`ma_type`, `length`), read as the page's detection settings read it. A name is listed when its newest turn came within `fresh_bars` bars: a turn up is the long side, a turn down the short. Each row carries what followed that kind of turn on the name's own past (the edge at `horizon`).",
    defaults: { frequency: MA_SLOPE_DEFAULTS.freq, datePreset: "", firingBars: 0 },
    // The page's Frequency buttons: hourly bars too, which its Alert me saves and its nightly screen runs.
    frequencies: ["daily", "weekly", "monthly", HOURLY],
    hourlyNote: MA_SLOPE_HOURLY_NOTE,
    noPeriod: "the page has no date range: it reads every bar the name has",
    settings: z.object({
      ma_type: z.enum(MA_TYPES).default(MA_SLOPE_SCAN_DEFAULTS.fixedType as "EMA"),
      length: z.number().int().min(2).max(400).default(MA_SLOPE_SCAN_DEFAULTS.fixedPeriod),
      fresh_bars: z.number().int().min(1).max(60).default(MA_SLOPE_SCAN_DEFAULTS.freshBars),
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
    }).strict(),
    doc: {
      ma_type: `the average's type (${MA_TYPES.join(", ")})`,
      length: "the average's length in bars",
      fresh_bars: "a turn within this many bars is fresh",
      horizon: "the horizon the turn's past outcomes are read at: 1W, 2W, 1M, 2M, 3M or 6M on daily and weekly bars; 1M, 2M, 3M, 6M or 1Y on monthly; 1D, 2D, 1W, 2W or 1M on hourly",
      min_events: "the fewest past turns with an outcome the configuration needs on a side for its edge to be given",
      holdout_pct: "the share of the bars, from the end, kept out of the edge to check it on: 0 (off), 20, 30 or 40",
      slope_lookback: "bars the slope is measured over",
      measure: "how the slope is measured: diff (the average's change), regress (a fitted line through it) or kalman (a filtered trend)",
      normalization: "what the slope is divided by: ma (the average's level) or atr (the bars' own range)",
      threshold_mode: "what counts as a turn: mad (the slope leaving a dead zone threshold_k wide) or tstat (the fitted slope's t-statistic leaving ±t_crit)",
      threshold_k: "the dead zone's half-width under mad; 0 is a bare change of sign",
      t_crit: "the t-statistic a turn has to clear under tstat",
      confirm_bars: "bars the slope has to stay beyond the dead zone before a turn counts",
      min_bars_between: "bars in which a second turn the same way isn't counted",
      curvature: "also detect turns in the slope's own slope",
      trend_filter: "off, counter (only up-turns while the long average falls and down-turns while it rises) or with (the opposite)",
    },
    classified: false,
    refuse: (s) => (SLOPE_HORIZONS.daily.concat(SLOPE_HORIZONS.monthly, SLOPE_HORIZONS.hourly).some((h) => h.label === String(s.horizon).toUpperCase()) ? undefined : `horizon: no "${s.horizon}" (1W, 2W, 1M, 2M, 3M, 6M; 1Y on monthly bars; 1D or 2D on hourly)`),
    label: (s, c) => maSlopeScreenLabel(slopeScanSettings(s), c.frequency),
    noFired: "its window is the scan's own: settings.fresh_bars",
    says: true,
    // pages/MaSlope.tsx buildAlertSpec (lib/maSlopeDefaults maSlopeScreenSpec): the Scan on one fixed configuration,
    // the names as a list (never a basket followed live), on the price.
    spec: (c, s, tickers) => maSlopeScreenSpec({
      targets: tickers.map((t) => t.ticker), liveBasketId: null, freq: c.frequency, settings: slopeScanSettings(s),
      primaryHorizonBars: slopeHorizonBars(c.frequency, s.horizon), metric: null,
    }),
    asked: (s) => ({
      ma_type: s.ma_type, length: s.length, fresh_bars: s.fresh_bars, horizon: String(s.horizon).toUpperCase(), min_events: s.min_events, holdout_pct: s.holdout_pct,
      slope_lookback: s.slope_lookback, measure: s.measure, normalization: s.normalization, threshold_mode: s.threshold_mode,
      ...(s.threshold_mode === "tstat" ? { t_crit: s.t_crit } : { threshold_k: s.threshold_k }),
      confirm_bars: s.confirm_bars, min_bars_between: s.min_bars_between, curvature: s.curvature, trend_filter: s.trend_filter,
    }),
    notOffered: "each name's best of a grid (the Scan's Auto), a basket followed live, pairs, a metric in place of the price and the as-of replay: the page itself runs those",
  },
  {
    key: "scanner", kind: "signal-scanner",
    route: "/scanner", title: "Reversion Scanner", preset: "", presetKey: "reit-viz:scanner:presets",
    // What the page's template apply reads: the scope, the mode, the bars (written only when weekly, as the page
    // saves them), the sample floor and the pair rule.
    config: (names, c, s) => ({
      universeMode: "classification", groupScope: typedNamesScope(names), scanMode: s.mode, ...(c.frequency === "weekly" ? { scanBars: "weekly" } : {}), minN: s.min_n,
      pairRule: scannerPairRule(s), asOf: "",
    }),
    what: "The Reversion Scanner: for each name (`mode: singles`) or each pair of the names (`pairs`, A over B), which of four readings (the price's z-score, its distance from the 200-day average, RSI 14, its percentile) sits in a bucket of its own history that was followed by a move one way over 20 days. A name is listed when its best bucket has a direction and at least `min_n` past cases; a pair also has to clear the pair rule, and only the strongest `pair_top` are kept. Long is the bucket that was followed by a rise (for a pair: long A, short B).",
    defaults: { frequency: SCANNER_DEFAULTS.scanBars, datePreset: "", firingBars: 0 },
    frequencies: ["daily", "weekly"],
    noPeriod: "the page has no date range: it reads every bar a name has",
    settings: z.object({
      mode: z.enum(["singles", "pairs"]).default(SCANNER_DEFAULTS.scanMode),
      min_n: z.number().int().min(1).max(2000).default(SCANNER_DEFAULTS.minN),
      pair_min_samples: z.number().int().min(1).max(5000).default(SCANNER_PAIR_ALERT.minN),
      pair_min_worked_pct: z.number().min(0).max(100).default(SCANNER_PAIR_ALERT.minTradeHit),
      pair_min_move_pct: z.number().min(0).max(100).default(SCANNER_PAIR_ALERT.minMovePct),
      pair_top: z.number().int().min(1).max(500).default(SCANNER_PAIR_ALERT.top),
    }).strict(),
    doc: {
      mode: "singles (each name) or pairs (every pair of the names, on daily bars)",
      min_n: "the fewest past cases the best bucket needs",
      pair_min_samples: "pairs only: the fewest past cases a pair's bucket needs (20-day windows overlap, so this overstates the evidence)",
      pair_min_worked_pct: "pairs only: the least share of past 20-day moves that went the trade's way",
      pair_min_move_pct: "pairs only: the least expected 20-day move, in percent",
      pair_top: "pairs only: how many pairs are kept, the strongest first",
    },
    classified: false,
    refuseAsk: (s, c, names) => (s.mode !== "pairs" ? undefined
      : c.frequency === "weekly" ? "pairs are scanned on daily bars: weekly is singles'"
      : names < 2 ? "pairs need at least two names"
      : names > SCANNER_PAIR_NAMES ? `pairs grow with the square of the names: at most ${SCANNER_PAIR_NAMES} names (${(SCANNER_PAIR_NAMES * (SCANNER_PAIR_NAMES - 1)) / 2} pairs) a call; the page itself runs more` : undefined),
    label: (s, _c, names) => scannerScreenLabel(s.mode, names),
    noFired: "it lists the names whose best bucket has a direction now",
    says: true,
    // pages/Scanner.tsx "Alert me" getSpec (lib/scannerDefaults scannerScreenSpec): the names as a fixed list, the
    // signals on the price.
    spec: (c, s, tickers) => scannerScreenSpec({
      tickers: tickers.map((t) => t.ticker), mode: s.mode, minN: s.min_n, pairRule: scannerPairRule(s), universe: { kind: "list" }, metric: null, bars: c.frequency as "daily",
    }),
    asked: (s) => ({
      mode: s.mode, min_n: s.min_n,
      ...(s.mode === "pairs" ? { pair_min_samples: s.pair_min_samples, pair_min_worked_pct: s.pair_min_worked_pct, pair_min_move_pct: s.pair_min_move_pct, pair_top: s.pair_top } : {}),
    }),
    notOffered: "a Global group followed live, a metric in place of the price and the as-of replay: the page itself runs those; research_evaluate answers the drill-down into a name's buckets",
    caution: () => "the page's own note: history only; replayed from 2013 on today's names, these rankings and labels showed no edge over the next 20 days",
  },
  {
    key: "autotl", kind: "auto-trendline",
    route: "/auto-trendline-backtest", title: "Fractal TL", preset: "", presetKey: "page:auto-trendline",
    config: (names, c, s) => ({
      n: s.length, sweepMode: s.sweep, nList: String(s.lengths), scopeMode: "basket", basketTickers: names, timeframe: c.frequency, minSignals: s.min_crosses, minBars: s.min_bars,
      enabledKinds: atlKindsOf(s), primaryHorizon: s.horizon, liveOnly: true, liveMaxBars: c.firingBars, inputSelection: defaultInputSelection, universePin: null,
    }),
    what: "The Fractal Trendlines scan: trendlines drawn from a name's swing highs and lows (`length` bars each side of a swing), and the close crossing them: up through the upper line (`breakout`) or the lower (`bounce`), read as longs; down through the upper (`rejection`) or the lower (`breakdown`), read as shorts. A row is one kind of cross on one length; it is listed when its newest cross came within `within_bars` bars, with what followed that kind of cross on the name's own past.",
    defaults: { frequency: ATL_DEFAULTS.timeframe, datePreset: "", firingBars: ATL_SCREEN_DEFAULTS.liveMaxBars },
    frequencies: ATL_FREQS,
    noPeriod: "the page has no date range: it reads every bar a name has",
    noLatestBar: "the page's window starts at one bar: within_bars: 1",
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
      horizon: "the horizon each row's past outcome is given at",
      breakout: "read closes crossing up through the upper line (a long)",
      bounce: "read closes crossing up through the lower line (a long)",
      rejection: "read closes crossing down through the upper line (a short)",
      breakdown: "read closes crossing down through the lower line (a short)",
    },
    classified: true,
    refuse: (s) => (s.breakout || s.bounce || s.rejection || s.breakdown ? undefined : "no kind of cross is switched on: one of breakout, bounce, rejection, breakdown has to be true"),
    label: (s, c) => atlScreenLabel({ sweepMode: s.sweep, nValues: atlLengthsOf(s), n: s.length, timeframe: c.frequency }),
    says: true,
    // pages/AutoTrendlineBacktest.tsx "Alert me" getSpec (lib/autoTrendlineDefaults atlScreenSpec): the names as the
    // page's list scope runs them, on the price, with no column filters.
    spec: (c, s, tickers) => atlScreenSpec({
      tickers, baskets: [], settings: { minBars: s.min_bars, nValues: atlLengthsOf(s), minSignals: s.min_crosses, enabledKinds: atlKindsOf(s), timeframe: c.frequency, scopeMode: "basket", inputSelection: defaultInputSelection },
      colFilters: null, primaryHorizon: s.horizon, firingBars: c.firingBars, metric: null,
    }),
    asked: (s) => ({
      ...(s.sweep ? { lengths: atlLengthsOf(s) } : { length: s.length }), crosses: atlKindsOf(s).map((k) => ATL_KIND_SETTING[k]), min_crosses: s.min_crosses, min_bars: s.min_bars, horizon: s.horizon,
    }),
    notOffered: "a pair, a set of pairs or a saved list as one series, a metric in place of the price, and the table's own column filters: the page itself runs those",
  },
  {
    key: "pattern", kind: "pattern-screener",
    route: "/pattern-screener", title: "Patterns", preset: "", presetKey: "reit-viz:pattern-screener:presets",
    // The page's template apply takes the detectors' settings flat and the universe as `scopeDef`: here the
    // Universe scope pinned to exactly these names (lib/universePin), as a template's saved list is.
    config: (names, c, s) => ({ ...patternConfigOf(s, c.frequency), scopeDef: { scope: "universe", universePin: { name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" } } }),
    what: "The Pattern Screener: chart patterns (triangles, wedges, rectangles, head and shoulders, double and triple tops and bottoms, cups, flags, pennants) and price channels on each name's recent bars. A name is listed for its best hit (`display: latest`) or for every hit (`all`) that ended within `max_age_bars` bars with at least `min_confidence_pct` confidence; a pattern that leans up is the long side, one that leans down the short.",
    defaults: { frequency: PC.timeframe, datePreset: "", firingBars: 0 },
    noPeriod: "the page has no date range: the detectors read each name's last pattern_lookback_bars bars",
    settings: z.object({
      display: z.enum(PATTERN_DISPLAY_MODES).default(PATTERN_SCREEN_DEFAULTS.displayMode as "latest"),
      min_confidence_pct: z.number().min(0).max(100).default(PC.minConfidence * 100),
      max_age_bars: z.number().int().min(1).max(500).default(PC.maxAgeBars),
      direction: z.enum(PATTERN_DIRECTIONS).default(PC.directionFilter as "any"),
      patterns: z.boolean().default(PC.patternsEnabled),
      channels: z.boolean().default(PC.channelsEnabled),
      pattern_types: z.array(z.string()).min(1).max(24).optional(),
      channel_types: z.array(z.string()).min(1).max(3).optional(),
      sensitivity: z.number().min(0).max(100).default(PC.patternSensitivity),
      pivot_lookback: z.number().int().min(2).max(30).default(PC.patternPivotLookback),
      pattern_min_r2: z.number().min(0).max(1).default(PC.patternMinR2),
      pattern_min_touches: z.number().int().min(2).max(20).default(PC.patternMinTouches),
      pattern_min_bars: z.number().int().min(5).max(500).default(PC.patternMinBars),
      pattern_max_bars: z.number().int().min(10).max(1000).default(PC.patternMaxBars),
      pattern_lookback_bars: z.number().int().min(50).max(5000).default(PC.patternLookbackBars),
      channel_min_r2: z.number().min(0).max(1).default(PC.channelMinR2),
      channel_min_containment: z.number().min(0).max(1).default(PC.channelMinContainment),
      channel_min_touches: z.number().int().min(2).max(20).default(PC.channelMinTouches),
      channel_stdev: z.number().min(0.5).max(5).default(PC.channelStdevMult),
      channel_max: z.number().int().min(1).max(20).default(PC.channelMaxChannels),
      channel_lookbacks: z.string().min(1).max(80).default(PC.channelLookbacks.join(",")),
    }).strict(),
    doc: {
      display: "latest (each name's best hit) or all (every hit)",
      min_confidence_pct: "the least confidence a hit needs, in percent",
      max_age_bars: "a hit that ended longer ago than this many bars isn't listed",
      direction: "any, or only hits that lean up (bull), down (bear) or neither (neutral)",
      patterns: "detect chart patterns",
      channels: "detect price channels",
      pattern_types: `the patterns to detect, by id; every one unless given: ${PATTERN_DEFS.map((p) => p.id).join(", ")}`,
      channel_types: `the channels to detect, by id (${PATTERN_CHANNEL_TYPES.map((t) => t.id).join(", ")}); regression and parallel unless given`,
      sensitivity: "0 to 100: how readily a pattern is called (Charts' pattern panel's scale)",
      pivot_lookback: "bars each side of a swing point a pattern is built from",
      pattern_min_r2: "how well a pattern's lines have to fit its swing points",
      pattern_min_touches: "the fewest touches of a pattern's lines",
      pattern_min_bars: "the shortest pattern, in bars",
      pattern_max_bars: "the longest pattern, in bars",
      pattern_lookback_bars: "how many of a name's last bars the pattern detector reads",
      channel_min_r2: "how well a channel's centre line has to fit",
      channel_min_containment: "the share of bars a channel has to hold inside it",
      channel_min_touches: "the fewest touches of a channel's edges",
      channel_stdev: "a regression channel's half-width, in standard deviations",
      channel_max: "the most channels kept for a name",
      channel_lookbacks: "the windows channels are fitted on, in bars, as a comma list",
    },
    classified: false,
    refuse: (s) => {
      const badP = (s.pattern_types as string[] | undefined)?.find((x) => !PATTERN_DEFS.some((p) => p.id === x));
      if (badP) return `pattern_types: no pattern "${badP}" (${PATTERN_DEFS.map((p) => p.id).join(", ")})`;
      const badC = (s.channel_types as string[] | undefined)?.find((x) => !PATTERN_CHANNEL_TYPES.some((t) => t.id === x));
      if (badC) return `channel_types: no channel "${badC}" (${PATTERN_CHANNEL_TYPES.map((t) => t.id).join(", ")})`;
      const lb = numbersOf(s.channel_lookbacks);
      if (!lb.length || lb.some((n) => !Number.isInteger(n) || n < 20 || n > 5000)) return "channel_lookbacks: whole numbers of bars from 20 to 5000, as a comma list";
      if (s.pattern_min_bars >= s.pattern_max_bars) return "pattern_min_bars has to be under pattern_max_bars";
      return s.patterns || s.channels ? undefined : "neither detector is on: one of patterns, channels has to be true";
    },
    label: (_s, _c, names) => patternScreenLabel("universe", Array.from({ length: names }, () => ({ label: "" }))),
    noFired: "its window is the scan's own: settings.max_age_bars",
    says: true,
    // pages/PatternScreener.tsx "Alert me" getSpec (lib/patternScreenDefaults patternScreenSpec): the names as the
    // page's Universe scope lists them, the detectors' settings and the table's mode.
    spec: (c, s, tickers) => patternScreenSpec(tickers.map((t) => patternNameItem(t.ticker, t.ticker)), patternConfigOf(s, c.frequency), s.display),
    asked: (s) => ({
      display: s.display, min_confidence_pct: s.min_confidence_pct, max_age_bars: s.max_age_bars, direction: s.direction, patterns: s.patterns, channels: s.channels,
      ...(s.pattern_types ? { pattern_types: s.pattern_types } : {}), ...(s.channel_types ? { channel_types: s.channel_types } : {}), sensitivity: s.sensitivity,
    }),
    notOffered: "one name, a pair, a set of pairs or a saved list as one series (the page's other scopes), the as-of replay and the table's column filters: the page itself runs those. A saved screen's page reopens with these settings on these names, in its \"latest per ticker\" view",
  },
];

export const SCREEN_KEYS = SCREENS.map((p) => p.key) as [string, ...string[]];

/** What a page's entry says of itself, for research_pages. */
export const screenEveryRun = (p: ScreenPage) => ({
  frequency: p.defaults.frequency, ...(p.noPeriod ? { period: `none: ${p.noPeriod}` } : { period: p.defaults.datePreset, periods: p.periods ?? PERIODS }),
  ...(p.noFired ? { fired: `none: ${p.noFired}` } : { fired: "recent", within_bars: p.defaults.firingBars }),
  frequencies: p.frequencies ?? FREQUENCIES, ...(p.noFired ? {} : { fired_choices: p.noLatestBar ? ["recent"] : ["recent", "latest_bar"] }),
});

/** What research_screen and save_research_screen both take. */
/** A page's settings as a call gives them: a word, a number, a switch, a list of words, or (the Stock Screener's
 *  conditions) a list of small objects. Each page's own schema then reads them strictly. */
const SETTING_OBJECT = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
export const SETTINGS_IN = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(24), z.array(SETTING_OBJECT).max(12)])).optional();
export interface ScreenArgs extends SubjectArgs {
  page: string; frequency?: string; period?: string; settings?: Record<string, string | number | boolean | string[] | Record<string, string | number | boolean>[]>;
  fired?: "recent" | "latest_bar"; within_bars?: number;
}

/** The names and the bars a saved screen reopens its page on, in the keys the page's restore reads: a list picked
 *  on the page, run name by name, on the price itself. On the names as one basket, the same list on the page's
 *  "combined"; on pairs, the page's Pair Combo mode with the pairs as its picker's own (lib/usePairComboPicker
 *  hydrate: explicit pairs stand before the legs' combinations, and the legs kept in the browser are left alone). */
export const scopePreset = (p: ScreenPage, names: string[], frequency: string, subject: Subject = { kind: "names" }): Row => ({
  ...(subject.kind === "pairs" ? { mode: "pairCombo", pairCombo: { pairs: subject.pairs.map((x) => ({ a: x.a, b: x.b })) } }
    : { mode: "basket", basketTickers: names, [p.scope?.basketModeKey ?? "basketMode"]: subject.kind === "basket" ? "combined" : "stocks" }),
  frequency,
  ...(p.scope?.input === false ? {} : { inputSelection: defaultInputSelection }),
});

/** The state a saved screen reopens its page with (what its "Alert me" posts as `config`), which the page's
 *  Templates bar applies too: null where the page's saved screens carry none. */
export const reopenConfig = (p: ScreenPage, names: string[], c: ScreenAsk, s: Row, subject: Subject = { kind: "names" }): Row | null =>
  p.presetKey === null ? null : p.config ? p.config(names, c, s) : { ...scopePreset(p, names, c.frequency, subject), ...p.reopen?.(s) };

/** What the screen and the save share: one reading of what was asked, and the try. */
export function screenKit(k: Kit) {
  const { upper, workbook } = k;
  const { tryRun } = tryKit(k);
  const byKey = new Map(SCREENS.map((p) => [p.key, p]));
  const TAKERS = subjectTakers(SCREENS);

  /** What a call asks for, read once for the screen and for the save: the page, its settings, the bars and the
   *  window, and the names as the page's run list. */
  const readAsk = async (a: ScreenArgs, ctx: Ctx) => {
    const p = byKey.get(a.page);
    if (!p) throw new Error(`no Screen run for "${a.page}": one of ${SCREEN_KEYS.join(", ")}`);
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `${i.path.length ? `${i.path.join(".")}: no field` : "no setting"} ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${a.page}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ")} (research_pages page: "${a.page}")`);
    }
    const s = parsed.data as Row;
    const no = p.refuse?.(s);
    if (no) throw new Error(`${a.page}'s settings: ${no}`);
    const offered: readonly string[] = p.frequencies ?? FREQUENCIES;
    // Hourly bars are a screen only where the page's Alert me saves them.
    if (a.frequency === HOURLY && !offered.includes(HOURLY)) throw new Error(`${a.page}'s Screen takes no hourly bars: hourly screens run on ${SCREENS.filter((x) => x.frequencies?.includes(HOURLY)).map((x) => x.key).join(", ")}, whose Alert me takes them`);
    // The projected bars are a page's own run: taken where its entry lists them.
    if (a.frequency && !offered.includes(a.frequency) && (PROJECTED as readonly string[]).includes(a.frequency)) throw new Error(`${a.page} doesn't take ${a.frequency} here: ${offered.join(", ")} (the projected bars run on ${SCREENS.filter((x) => x.frequencies?.includes(a.frequency!)).map((x) => x.key).join(", ")})`);
    if (a.frequency && !offered.includes(a.frequency)) throw new Error(`${a.page} has no ${a.frequency} frequency: the page offers ${offered.join(" and ")}`);
    // What the configuration needs of the site before its spec can be built.
    if (p.prepare) Object.assign(s, await p.prepare(s, k));
    // "Within N bars" belongs to `recent`: with latest_bar it would be taken and quietly dropped.
    if (a.fired === "latest_bar" && a.within_bars != null) throw new Error("within_bars goes with fired: recent; latest_bar is the newest bar alone");
    if (a.period && p.noPeriod) throw new Error(`${a.page} takes no period: ${p.noPeriod}`);
    const periods: readonly string[] = p.periods ?? PERIODS;
    if (a.period && !periods.includes(a.period)) throw new Error(`${a.page} has no "${a.period}" period: one of ${periods.join(", ")}`);
    if (p.noFired && (a.fired != null || a.within_bars != null)) throw new Error(`${a.page} takes no fired or within_bars: ${p.noFired}`);
    if (p.noLatestBar && (a.fired === "latest_bar" || a.within_bars === 0)) throw new Error(`${a.page} has no latest_bar: ${p.noLatestBar}`);
    const c: ScreenAsk = {
      frequency: a.frequency ?? p.defaults.frequency, period: a.period ?? p.defaults.datePreset,
      firingFilter: a.fired === "latest_bar" ? "today" : "recent", firingBars: a.within_bars ?? p.defaults.firingBars,
    };
    // Names each on their own, pairs, or the names as one basket (./researchSubject).
    const { subject, names } = await readSubject(k, a, a.page, p.subjects, TAKERS, 300, ctx);
    const noSubject = subjectRefusal(p.subjects, subject, c, s, a.settings) ?? subjectPeriodRefusal(p.subjects, subject, a.period);
    if (noSubject) throw new Error(`${a.page}: ${noSubject}`);
    Object.assign(s, subjectSettled(p.subjects, subject, s));
    const noAsk = p.refuseAsk?.(s, c, subjectCount(subject, names));
    if (noAsk) throw new Error(`${a.page}: ${noAsk}`);
    const book = subject.kind === "names" ? new Map((await workbook(k.api)).map((n) => [upper(n.ticker), n])) : new Map<string, { ticker: string; name?: string }>();
    // The page's run list: a workbook name with its classification where the run reads it, any other by its symbol;
    // a pair by its label with its legs, a basket as one row.
    const metas: Meta[] = subjectMetas(subject) ?? names.map((t) => (p.classified ? (book.get(t) as Meta | undefined) ?? { ticker: t, name: t } : { ticker: t, name: book.get(t)?.name ?? t }));
    return { p, s, c, names, metas, subject, fired: a.fired ?? "recent" };
  };
  /** The answer's `asked`, its configuration and what to know of it. */
  const headOf = (p: ScreenPage, s: Row, c: ScreenAsk, names: string[], fired: "recent" | "latest_bar", subject: Subject = { kind: "names" }) => {
    const asked = {
      page: p.key, ...subjectAsked(subject, names), frequency: c.frequency, ...(p.noPeriod ? {} : { period: c.period }), ...subjectPeriod(p.subjects, subject), ...p.asked(s),
      ...(p.noFired ? {} : { fired, ...(fired === "recent" ? { within_bars: c.firingBars } : {}) }),
    };
    const caution = p.caution?.(s);
    return { asked, configuration: p.label(s, c, subjectCount(subject, names)), ...subjectNote(subject), ...(c.frequency === HOURLY ? { hourly: p.hourlyNote ?? HOURLY_NOTE } : {}), ...priceSeriesNote(p.key, s), ...(caution ? { caution } : {}) };
  };

  /** A page that reads a library: the run that builds it first, joined to the settings. Answers the run while it is
   *  still going, nothing once the library is in. */
  const library = async (p: ScreenPage, c: ScreenAsk, s: Row, metas: Meta[], fresh: boolean, ctx: Ctx): Promise<Row | null> => {
    if (!p.library) return null;
    const t = await tryRun(p.library.kind, p.library.spec(c, s, metas), fresh, ctx);
    if (t.status === "running") return t;
    Object.assign(s, p.library.join(t.data as Row));
    return null;
  };

  return { readAsk, headOf, tryRun, library };
}

export function researchScreenTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { readAsk, headOf, tryRun, library } = screenKit(k);

  tool("research_screen", {
    title: "Research: screen",
    description: [
      "Which of the names given are firing one configuration of a Research page now: the page's own Screen (\"Screen this config\"), run by the page's code as its nightly screen runs it. Nothing is saved, recorded or posted.",
      "`page` and `settings` name the configuration; research_pages lists each page's settings, and anything left out is the page's own default. research_optimize says which configuration was best on a name's past; this says who is firing one today.",
      "`fired: recent` (the default) keeps the names whose signal fired within `within_bars` bars (the page's own count unless given); `latest_bar` only those firing on the newest bar. A scanner page (research_pages says which) takes neither: it answers what its scan finds now. The answer lists the names that fired, each with its side, the bar it fired on and how long ago; a name that isn't listed did not fire or has too little history.",
      "Up to 300 names a call (`tickers`, or a saved `list`). If it answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      page: z.enum(SCREEN_KEYS), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(), ...SUBJECT_IN,
      frequency: z.enum(ASK_FREQUENCIES).optional(), period: z.string().min(2).max(8).optional(),
      settings: SETTINGS_IN,
      fired: z.enum(["recent", "latest_bar"]).optional(), within_bars: z.number().int().min(0).max(252).optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "Research: screen" },
  }, (async (a: ScreenArgs & { fresh: boolean; side?: "long" | "short"; limit: number }, ctx: Ctx) => {
    const { p, s, c, names, metas, subject, fired } = await readAsk(a, ctx);
    const building = await library(p, c, s, metas, a.fresh, ctx);
    if (building) return { ...headOf(p, s, c, names, fired, subject), running: true, seconds_so_far: Math.round(building.ms / 1000), note: "the page's library is still being built, and it carries on: call research_screen again with the same arguments to read it (or start_job, which waits)" };
    const t = await tryRun(p.kind, p.spec(c, s, metas, subject), a.fresh, ctx);
    const head = headOf(p, s, c, names, fired, subject);
    if (t.status === "running") return { ...head, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call research_screen again with the same arguments to read it (or start_job, which waits)" };
    const all = (t.hits ?? []) as Row[];
    const kept = all.filter((h) => !a.side || h.direction === (a.side === "long" ? 1 : -1));
    return {
      ...head, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      firing: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ ticker: h.subject, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { [p.noFired ? "date" : "fired_on"]: h.date } : {}), ...(p.says && h.label ? { found: h.label } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: no nightly screen was made, and the Inbox is as it was",
    };
  }));

}

/** A3: the same screen, saved to run every night (the page's "Alert me"). It changes something, so it is
 *  registered only for a connection allowed to (tools.ts, with the other `writes` tools). */
export function researchScreenSaveTool(k: Kit): void {
  const { tool } = k;
  const { readAsk, headOf, tryRun, library } = screenKit(k);
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();

  tool("save_research_screen", {
    title: "Research: save a screen to run nightly",
    description: [
      "Save one configuration of a Research page as a nightly screen, as the page's own \"Alert me\" does after \"Screen this config\": the site then runs it every night after the close on the names given and posts the ones firing to the Inbox, never to Discord.",
      "It takes what research_screen takes (`page`, `settings`, `tickers` or a saved `list` as its names are today, `frequency`, `period`, `fired` and `within_bars`), and runs that screen once first: nothing is saved unless it runs. Read the screen with research_screen before saving it.",
      "By default it posts only names that newly fire (its first run only notes who fires already); `every_run` posts every firing name every night. `name` is the screen's name on Nightly Screens (the page's own, \"<page> · <configuration>\", unless given).",
      "It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted (delete_nightly_scan); its Inbox cards reopen the page on these names and bars (the answer says where a page can't). Up to 300 names.",
    ].join(" "),
    inputSchema: {
      page: z.enum(SCREEN_KEYS), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(), ...SUBJECT_IN,
      frequency: z.enum(ASK_FREQUENCIES).optional(), period: z.string().min(2).max(8).optional(),
      settings: SETTINGS_IN,
      fired: z.enum(["recent", "latest_bar"]).optional(), within_bars: z.number().int().min(0).max(252).optional(),
      name: z.string().min(1).max(120).optional(), every_run: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Research: save a screen to run nightly" },
  }, (async (a: ScreenArgs & { name?: string; every_run: boolean }, ctx: Ctx) => {
    const { p, s, c, names, metas, subject, fired } = await readAsk(a, ctx);
    const building = await library(p, c, s, metas, false, ctx);
    if (building) return { ...headOf(p, s, c, names, fired, subject), saved: false, running: true, seconds_so_far: Math.round(building.ms / 1000), note: "the page's library is still being built, and nothing is saved until the screen has run: call save_research_screen again with the same arguments" };
    const head = headOf(p, s, c, names, fired, subject);
    // The page's own name for it (its "Alert me" defaultName), unless one was given.
    const name = (a.name?.trim() || (p.ownName ? head.configuration : `${p.title} · ${head.configuration}`)).slice(0, 120);
    const existing: Row[] = k.need(await k.api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === p.kind && same(x.name, name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly screen of this page has this name: give another `name`, or delete that one first" };
    // The page offers "Alert me" only on a screen that has run: so here. A screen that can't run is never saved.
    const spec = p.spec(c, s, metas, subject);
    const t = await tryRun(p.kind, spec, false, ctx);
    if (t.status === "running") return { ...head, saved: false, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "the screen is still on its first run, and nothing is saved until it has run: call save_research_screen again with the same arguments" };
    const firing = ((t.hits ?? []) as Row[]).length;
    // What the page's "Alert me" posts (components/AlertMeButton): the nightly kind, the page to reopen, the spec
    // the nightly run repeats, and the page's state to reopen it with.
    const made = k.need(await k.api.post("/api/alerts", {
      name, screenId: p.kind, route: p.route, presetKey: p.presetKey === null ? null : p.presetKey ?? `optimizer:${p.preset}`,
      config: reopenConfig(p, names, c, s, subject), spec, mode: a.every_run ? "every" : "new",
    }), "saving the nightly screen")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved screen");
    return {
      saved: true, id: made.id, name: made.name, ...head, firing_now: firing,
      runs: a.every_run ? "every night after the close, posting every name that fires" : "every night after the close; the first run only notes who fires already, then it posts the names that newly fire",
      reopens: p.presetKey === null ? `its Inbox cards and its row on Nightly Screens open ${p.route} as the page stands: the page's own saved screens carry no state either`
        : p.reopenNote ? `its Inbox cards and its row on Nightly Screens open ${p.route} ${p.reopenNote}`
        : subject.kind === "pairs" ? `its Inbox cards and its row on Nightly Screens open ${p.route} in its Pair Combo mode on these ${subject.pairs.length} pairs and ${c.frequency} bars; the configuration is in its name`
        : subject.kind === "basket" ? `its Inbox cards and its row on Nightly Screens open ${p.route} on these ${names.length} names as one combined basket and ${c.frequency} bars; the configuration is in its name`
        : `its Inbox cards and its row on Nightly Screens open ${p.route} on these ${names.length} names and ${c.frequency} bars; the configuration is in its name`,
    };
  }), true);
}
