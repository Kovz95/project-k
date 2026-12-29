// What the optimizer pages' runs share beside their own settings (the plan's B5): a workbook metric as the input
// series (the pages' Input Series picker), and the bars projected onto daily ones (W/D, M/D). One definition for
// every page whose entries take them.
import { z } from "zod";
import { PRICE_SERIES, defaultInputSelection, priceSeriesInput, type PriceSeries } from "@/lib/optimizerInputDefaults";
import { isPriceMetric } from "@shared/metricChange";
import {
  INDICATOR_KINDS, RANGE_INDICATOR_LIMITS as L, RANGE_MA_TYPES, RANGE_OPENING_TOOL_INDICATORS, rangeIndicatorRefusal, rangeIndicatorsOf, rangeOpeningIndicators,
  type RangeToolIndicator,
} from "@/lib/rangeDefaults";

type Row = Record<string, any>;

/** The `metric` setting: the page's Input Series, the price unless a workbook metric is named. */
export const METRIC_SHAPE = { metric: z.string().min(1).max(80).default(defaultInputSelection.series as string) };
export const METRIC_DOC = {
  metric: "the series the signals are read on: close (the price), or a workbook metric by its exact name from list_metrics (a multiple, a yield, an estimate), the page's Input Series; what followed a signal is read on the price either way",
};
/** The series the signals are read on, as the page's Input Series holds it: the price, or a workbook metric
 *  (lib/signalSeries inputMetricOf: a price's name is no metric). What followed is read on the price either way. */
export const metricOf = (s: Row): string | null => (isPriceMetric(s.metric) ? null : String(s.metric).trim());
/** The page's Input Series state for it: a metric, a price series (where the page's settings take one), or the close. */
export const inputOf = (s: Row) => {
  const metric = metricOf(s), series = priceSeriesOf(s);
  return metric ? { kind: "workbook", metric } : series ? priceSeriesInput(series) : defaultInputSelection;
};
/** The metric as the answer says it back: only when one was asked for. */
export const metricAsked = (s: Row): Row => (metricOf(s) ? { metric: metricOf(s) } : {});

/** The page's Input Series on another price series (lib/priceVariant): read on a single name's own bars. A pair's
 *  ratio and a basket's index are read on the closes whatever the picker says, so neither takes one here. */
export const PRICE_SERIES_SHAPE = { price_series: z.enum(PRICE_SERIES).default(defaultInputSelection.series as "close") };
export const PRICE_SERIES_DOC = {
  price_series: "the price series the run reads, the page's Input Series: close, hl2 ((high + low) / 2), ohlc4 (the average of the open, high, low and close), heikin (Heikin-Ashi's close, the same number as ohlc4) or log (the log of the close); a single name's alone",
};
/** The price series asked for, where it isn't the close. */
export const priceSeriesOf = (s: Row): PriceSeries | null => (s.price_series && s.price_series !== "close" ? (s.price_series as PriceSeries) : null);
/** The price series as the answer says it back, and as the worker's spec carries it: only when one was asked for. */
export const priceSeriesAsked = (s: Row): Row => (priceSeriesOf(s) ? { price_series: priceSeriesOf(s) } : {});
export const priceSeriesSpec = (s: Row): Row => (priceSeriesOf(s) ? { priceSeries: priceSeriesOf(s) } : {});
/** What each page that takes a price series reads on it: each reads what followed on it too, as the pages do. */
export const PRICE_SERIES_READS: Record<string, string> = {
  tva: "the oscillator and what followed it (the target and the returns)",
  dualma: "the averages and the trades",
  range: "the indicators and what followed (a range's return)",
};
const PRICE_SERIES_WHAT: Record<PriceSeries, string> = {
  close: "the close", hl2: "(high + low) / 2", ohlc4: "the average of the open, high, low and close", heikin: "Heikin-Ashi's close, the average of the open, high, low and close", log: "the log of the close",
};
/** The answer's word on a price series, where one was asked for. */
export const priceSeriesNote = (page: string, s: Row): Row => {
  const ps = priceSeriesOf(s);
  if (!ps) return {};
  return { price_series_note: `${ps} is ${PRICE_SERIES_WHAT[ps]} of each bar, adjusted for dividends, read in place of the close: the page reads ${PRICE_SERIES_READS[page] ?? "its signals"} on it${ps === "log" ? ", so a return is the log's change, not the price's" : ""}` };
};
/** A metric and a price series at once: the page's Input Series is one choice. */
export const priceSeriesRefusal = (s: Row): string | undefined =>
  (priceSeriesOf(s) && metricOf(s) ? `a metric or a price series, not both: the page's Input Series is one choice (asked for "${metricOf(s)}" and ${priceSeriesOf(s)})` : undefined);

/** A page's five Frequency buttons where it offers the projected bars: the averages (or the indicator) on finished
 *  weeks or months, carried onto the days. A page's entry lists them once its runs take them. */
export const WITH_PROJECTED = ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"] as const;

/** Hourly bars, the pages' Frequency value "hourly" (lib/hourlyBars isHourlyFrequency). RSI Regime, Oscillators,
 *  ROC, Slow Stochastic and HARSI offer them for single names on the price, 60 at most, and never as a nightly screen
 *  (each page's Alert me refuses an hourly run). The page loads a name's 60-minute bars from the price store,
 *  adjusted by each session's dividend factor, skips a name with under 700 of them, and counts a horizon at 7 bars a
 *  session (HOURLY_BARS_PER_DAY). Four label a bar by its New York time (lib/hourlyBars); RSI Regime by its session
 *  day (lib/hourlyRsiData), and reads every hourly bar the store holds, whatever the date range says. MA Slope
 *  reads them its own way (MA_SLOPE_HOURLY_NOTE), on its Screen too: its Alert me takes them. */
export const HOURLY = "hourly";
/** RSI Regime's D/H: the daily RSI carried onto hourly bars (lib/rsiRegimeEngine). */
export const DAILY_ON_HOURLY = "daily_on_hourly";
export const HOURLY_FREQUENCIES = [HOURLY, DAILY_ON_HOURLY] as const;
/** Hourly bars asked for, plain or D/H. */
export const isHourlyAsk = (frequency: string | null | undefined): boolean => frequency === HOURLY || frequency === DAILY_ON_HOURLY;
/** The optimizer pages' cap on an hourly run, which each page's run checks before it loads a bar
 *  (lib/hourlyRsiData HOURLY_MAX_NAMES; research-run holds the two together). MA Slope's runs have none. */
export const HOURLY_MAX_NAMES = 60;
/** More names than an hourly run takes on a page that caps it (start_job takes more than a call does). */
export const hourlyCapRefusal = (frequency: string, names: number, capped: boolean): string | undefined =>
  capped && isHourlyAsk(frequency) && names > HOURLY_MAX_NAMES
    ? `hourly runs take at most ${HOURLY_MAX_NAMES} names, as the page's do (asked for ${names}): fewer names, or daily or weekly bars`
    : undefined;
export const HOURLY_NOTE = "60-minute bars from the price store, adjusted by each session's dividend factor and labelled YYYY-MM-DD HH:MM in New York time; a horizon counts 7 bars a session (1W is 35 bars), and a name with under 700 bars is skipped";
export const HOURLY_SKIPPED = "no name asked for has 700 hourly bars (about 100 sessions) in the period";
/** The same where the page reads every hourly bar the store holds. */
export const HOURLY_SKIPPED_ALL = "no name asked for has 700 hourly bars (about 100 sessions)";
/** MA Slope's hourly bars (lib/maSlopeData loadSlopeSeries, which its Scan, Deep Dive and nightly screen all read):
 *  the store's closes as they come, each dated by its session day, and horizons of 6.5 bars a session
 *  (lib/maSlopeDefaults SLOPE_HORIZONS.hourly); a name needs 250 of them. */
export const MA_SLOPE_HOURLY_NOTE = "60-minute bars from the price store as the page reads them: the closes as they come (not adjusted for dividends), each dated by its session day; a horizon counts 6.5 bars a session (1D is 7 bars, 1W 33, 1M 130), and a name with under 250 bars is skipped";
export const MA_SLOPE_HOURLY_SKIPPED = "no name asked for has 250 hourly bars (about 40 sessions)";
/** What hourly bars don't go with, by the pages' rule: a pair, the names as one basket, a metric. */
export const hourlyRefusal = (frequency: string, kind: "names" | "pairs" | "basket", s: Row): string | undefined => {
  if (!isHourlyAsk(frequency)) return undefined;
  if (kind !== "names") return `hourly bars are a single name's: the page offers them for names alone (asked for ${kind === "pairs" ? "pairs" : "the names as one basket"}, which run on daily bars)`;
  if (metricOf(s)) return `hourly bars are the price's: a metric has no hourly series, and the page offers hourly bars on the price alone (asked for "${metricOf(s)}")`;
  return undefined;
};

/** Pairs and the names as one basket on an optimizer page (its Pair Combo mode, and its Basket on "combined"): what
 *  each doesn't go with, by the pages' own rule. A pair runs on daily bars alone (the pages offer no other
 *  frequency in their pair modes), both run on the price (a metric is ignored there, so here it is refused), and
 *  neither has a peer group (a relative basis reads a name's class). `relative`: whether the settings ask for one.
 *  `pairsAllDays`: the page reads a pair on every day both legs have, whatever its date range says (ROC did until
 *  its page was changed, 2026-12-28; no entry asks for it now, and a page found doing the same can).
 *  `basketDaily`: the page offers its combined basket daily bars alone, as it does a pair (Slow Stochastic and
 *  HARSI: they load the basket's daily bars and resample nothing).
 *  `ownSeries`: the page reads a pair's ratio or a basket's index itself, whatever its own `metric` setting holds
 *  (Z-Score, whose metric opens on a multiple): a metric named with them is refused, and the settings are settled
 *  on the price, so the answer and the configuration's name say what was read.
 *  `also`: a page's own further refusal (Momentum: an estimate's revisions, which a pair and a basket have none of). */
export const PAIRS_ALL_DAYS = "the page reads a pair on every day both legs have: its date range isn't applied to pairs";
export const optimizerSubjects = (o: { relative?: (s: Row) => boolean; basketDaily?: boolean; pairsAllDays?: boolean; ownSeries?: boolean; also?: (kind: "pairs" | "basket", s: Row) => string | undefined } = {}) => {
  const refuse = (kind: "pairs" | "basket") => (c: { frequency: string }, s: Row, raw?: Row): string | undefined => {
    const what = kind === "pairs" ? "pairs run" : "a basket runs";
    if (kind === "pairs" && c.frequency !== "daily") return `pairs run on daily bars: the page offers no other frequency for them (asked for ${c.frequency})`;
    if (kind === "basket" && o.basketDaily && c.frequency !== "daily") return `a basket runs on daily bars here: the page offers no other frequency for it (asked for ${c.frequency})`;
    if (o.ownSeries ? raw?.metric != null && !isPriceMetric(raw.metric) : metricOf(s)) return `${what} on the price: no metric with ${kind === "pairs" ? "them" : "it"} (the page ignores one there)`;
    if (priceSeriesOf(s)) return `${what} on the closes: no price series with ${kind === "pairs" ? "them" : "it"} (the page reads ${priceSeriesOf(s)} on a single name's bars alone)`;
    const more = o.also?.(kind, s);
    if (more) return more;
    if (o.relative?.(s)) return `${what} on its own returns: basis relative reads a name's workbook peers, and ${kind === "pairs" ? "a pair" : "a basket"} has none`;
    return undefined;
  };
  const tail = o.relative ? "on the price (no metric) and its own returns (no relative basis)" : "on the price (no metric)";
  // The page reads the ratio or the index itself: the settings say so.
  const settle = o.ownSeries ? { settle: (): Row => ({ metric: defaultInputSelection.series as string }) } : {};
  return {
    pairs: { limits: `daily bars only, ${tail}${o.pairsAllDays ? ", every day both legs have (no period)" : ""}`, refuse: refuse("pairs"), ...(o.pairsAllDays ? { noPeriod: PAIRS_ALL_DAYS } : {}), ...settle },
    basket: { limits: `${o.basketDaily ? "daily bars only" : "any of the page's bars"}, ${tail}`, refuse: refuse("basket"), ...settle },
  };
};
/** The page's mode for what a run is asked about: its Pair Combo list, or its Basket (each name, or combined). */
export const modeOf = (kind: "names" | "pairs" | "basket"): string => (kind === "pairs" ? "pairCombo" : "basket");

// ─── The Range page's indicators (its Indicators panel: the Add menu's kinds and the editor's fields) ─────────────
const KINDS = INDICATOR_KINDS.map((k) => k.kind) as [string, ...string[]];
const int = (k: keyof typeof L) => z.number().int().min(L[k][0]).max(L[k][1]).optional();
const RANGE_INDICATOR = z.object({
  kind: z.enum(KINDS), timeframe: z.enum(["run", "weekly", "monthly"]).optional(),
  period: int("period"), d_period: int("d_period"), ma_type: z.enum(RANGE_MA_TYPES).optional(), slope_lookback: int("slope_lookback"),
  fast_ma_type: z.enum(RANGE_MA_TYPES).optional(), fast_period: int("fast_period"), slow_ma_type: z.enum(RANGE_MA_TYPES).optional(), slow_period: int("slow_period"),
  candle_length: int("candle_length"), candle_smoothing: int("candle_smoothing"), rsi_length: int("rsi_length"), rsi_smoothed: z.boolean().optional(),
  stoch_length: int("stoch_length"), smooth_k: int("smooth_k"), smooth_d: int("smooth_d"), stoch_fit: int("stoch_fit"),
}).strict();
export const RANGE_INDICATORS_SHAPE = { indicators: z.array(RANGE_INDICATOR).min(1).max(12).default(RANGE_OPENING_TOOL_INDICATORS as z.infer<typeof RANGE_INDICATOR>[]) };
export const RANGE_INDICATORS_DOC = {
  indicators: `the indicators the ranges are made of, the page's Indicators panel: a list of 1 to 12 objects, each a \`kind\` (${INDICATOR_KINDS.map((k) => k.kind).join(", ")}) with the editor's fields for it, a field left out at the page's default: period (rsi, roc, the stochastics, the MA kinds), d_period (the stochastics), ma_type and slope_lookback (ma_slope; price_vs_ma takes ma_type), fast_ma_type, fast_period, slow_ma_type and slow_period (ma_spread), the HARSI kinds' candle_length, candle_smoothing, rsi_length, rsi_smoothed, stoch_length, smooth_k, smooth_d and stoch_fit, and on any kind timeframe (run: the run's own bars; weekly or monthly: the last finished week's or month's reading on each bar). Averages: ${RANGE_MA_TYPES.join(", ")}. Default: the six the page opens with`,
};
// The six the page opens with, however they were written: the same indicators built.
const canon = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const OPENING = canon(rangeOpeningIndicators());
const isOpening = (list: RangeToolIndicator[]) => canon(rangeIndicatorsOf(list)) === OPENING;
/** The page's indicators for what was asked (lib/rangeDefaults rangeIndicatorsOf), null for the six it opens with. */
export const rangeIndicatorsAsked = (s: Row): ReturnType<typeof rangeIndicatorsOf> | null => (isOpening(s.indicators) ? null : rangeIndicatorsOf(s.indicators));
/** A field a kind doesn't read, or fewer indicators than a range is made of (the page's own words). */
export const rangeIndicatorsRefusal = (s: Row): string | undefined => rangeIndicatorRefusal(s.indicators)
  ?? (s.indicators.length < s.combo_size ? `Select at least ${s.combo_size} indicators. (combo_size ${s.combo_size} makes each range of that many)` : undefined);
/** What was asked, by the labels the page gives the indicators: only where they aren't the six it opens with. */
export const rangeIndicatorsAskedOut = (s: Row): Row => (isOpening(s.indicators) ? {} : { indicators: rangeIndicatorsOf(s.indicators).map((i) => i.label) });
