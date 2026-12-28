// What the optimizer pages' runs share beside their own settings (the plan's B5): a workbook metric as the input
// series (the pages' Input Series picker), and the bars projected onto daily ones (W/D, M/D). One definition for
// every page whose entries take them.
import { z } from "zod";
import { PRICE_SERIES, defaultInputSelection, priceSeriesInput, type PriceSeries } from "@/lib/optimizerInputDefaults";
import { isPriceMetric } from "@shared/metricChange";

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
  range: "the six indicators and what followed (a range's return)",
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
