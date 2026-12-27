// MA Cross's configuration in the connector's words (the plan's B5): the settings the page's seven signals read,
// shared by research_optimize (a sweep of configurations) and by research_screen, save_research_screen and
// research_evaluate (one configuration, named as the sweep names it). Each default and limit is the page's own
// (client/src/lib/maCrossDefaults.ts, which the page's state and buttons read).
import { z } from "zod";
import {
  FAST_PERIODS, MA_CROSS_DEFAULTS as D, MA_CROSS_EVAL_DEFAULTS as E, MA_CROSS_LIMITS as L, MA_FRESH_SIGNAL_TYPES, MA_INDICATOR_SOURCES, MA_SIGNAL_FAMILIES, MA_SIGNAL_TYPES, MA_TRIPLE_PERIODS, MA_TYPES,
  PRICE_CROSS_PERIODS, SLOW_PERIODS, maComboLabel, maCrossLabel, maIndicatorCrossLabel, maIndicatorName, maLegLabel, maPriceCrossLabel, maSlopeLabel, maTripleLabel,
} from "@/lib/maCrossDefaults";
import { defaultInputSelection } from "@/lib/optimizerInputDefaults";
import { isPriceMetric } from "@shared/metricChange";

type Row = Record<string, any>;
/** A combo leg as the page holds one (lib/maSweep ComboLeg). */
export type MaLeg = { kind: "price_cross" | "ma_cross"; maType: string; slowMaType?: string; fastPeriod: number; slowPeriod: number; polarity: "above" | "below" };

/** An average written as the page writes it, type then length ("SMA50", "T350"): its type and length. */
function maOf(text: string): { type: string; period: number } | null {
  // No type's name starts another's, so the first that fits is the one.
  const type = MA_TYPES.find((t) => text.startsWith(t) && /^\d+$/.test(text.slice(t.length)));
  const period = type ? Number(text.slice(type.length)) : NaN;
  return type && period >= L.legPeriod[0] && period <= L.legPeriod[1] ? { type, period } : null;
}
/** A combo leg from the page's own words for one (lib/maCrossDefaults maLegLabel): "Px > SMA50", "SMA50 > SMA200". */
export function maLegOf(text: string): MaLeg | null {
  const m = /^\s*(\S+)\s*([<>])\s*(\S+)\s*$/.exec(text);
  if (!m) return null;
  const polarity = m[2] === ">" ? "above" : "below", right = maOf(m[3]);
  if (!right) return null;
  // The price against one average: the leg's slow length isn't read, and stays the page's.
  if (/^px$/i.test(m[1])) return { kind: "price_cross", maType: right.type, fastPeriod: right.period, slowPeriod: D.legA.slowPeriod, polarity };
  const left = maOf(m[1]);
  return left ? { kind: "ma_cross", maType: left.type, ...(right.type !== left.type ? { slowMaType: right.type } : {}), fastPeriod: left.period, slowPeriod: right.period, polarity } : null;
}
/** A leg in the page's words. */
export const maLegText = (leg: MaLeg): string => maLegLabel(leg);

/** The three lengths of a three-average signal, as text: "50/100/200". */
export const MA_TRIPLE_SETS = MA_TRIPLE_PERIODS.map((p) => p.join("/")) as [string, ...string[]];
const tripleOf = (text: unknown): [number, number, number] => String(text).split("/").map(Number) as [number, number, number];

/** The bars the page offers: its three, and the two it projects (the averages on weekly or monthly bars, carried
 *  onto the daily bars, where the signals are read). The page's Frequency buttons. */
export const MA_FREQUENCIES = ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily"] as const;

/** The series the signals are read on, as the page's Input Series holds it: the price, or a workbook metric
 *  (lib/signalSeries inputMetricOf: a price's name is no metric). What followed is read on the price either way. */
export const maMetricOf = (s: Row): string | null => (isPriceMetric(s.metric) ? null : String(s.metric).trim());
/** MA Cross on pairs, and on the names as one basket (pages/MACrossoverOptimizer.tsx buildRunList: its Pair Combo
 *  mode, and its Basket mode on "combined"): what each doesn't go with. A pair runs on daily bars alone (the page
 *  offers no other frequency in its pair modes), both run on the price (the page's runOnPriceMode: a metric is
 *  ignored there, so here it is refused), and neither has a peer group (the relative basis reads a name's class). */
const maSubjectRefuse = (kind: "pairs" | "basket") => (c: { frequency: string }, s: Row): string | undefined => {
  const what = kind === "pairs" ? "pairs run" : "a basket runs";
  if (kind === "pairs" && c.frequency !== "daily") return `pairs run on daily bars: the page offers no other frequency for them (asked for ${c.frequency})`;
  if (maMetricOf(s)) return `${what} on the price: no metric with ${kind === "pairs" ? "them" : "it"} (the page ignores one there)`;
  if (s.basis === "relative") return `${what} on its own returns: basis relative reads a name's workbook peers, and ${kind === "pairs" ? "a pair" : "a basket"} has none`;
  return undefined;
};
export const MA_SUBJECTS = {
  pairs: { limits: "daily bars only, on the price (no metric) and its own returns (no relative basis)", refuse: maSubjectRefuse("pairs") },
  basket: { limits: "any of the page's bars, on the price (no metric) and its own returns (no relative basis)", refuse: maSubjectRefuse("basket") },
};
/** The page's mode for what a run is asked about: its Pair Combo list, or its Basket (each name, or combined). */
export const maModeOf = (kind: "names" | "pairs" | "basket"): string => (kind === "pairs" ? "pairCombo" : "basket");

export const maInputOf = (s: Row) => { const metric = maMetricOf(s); return metric ? { kind: "workbook", metric } : defaultInputSelection; };

/** The settings every MA Cross tool takes beside its own: the input series, what the slope and indicator signals
 *  read, a combo's two legs, and each average's own parameters. */
export const MA_SHARED_SHAPE = {
  metric: z.string().min(1).max(80).default(defaultInputSelection.series as string),
  family: z.enum(MA_SIGNAL_FAMILIES).default(D.signalFamily as "slope"),
  slope_lookback: z.number().int().min(L.slopeLookback[0]).max(L.slopeLookback[1]).default(D.slopeLookback),
  indicator: z.enum(MA_INDICATOR_SOURCES).default(D.indicatorSource as "roc"),
  indicator_period: z.number().int().min(L.indicatorPeriod[0]).max(L.indicatorPeriod[1]).default(D.indicatorSourcePeriod),
  leg_a: z.string().min(5).max(40).default(maLegLabel(D.legA)),
  leg_b: z.string().min(5).max(40).default(maLegLabel(D.legB)),
  frama_fc: z.number().int().min(L.framaFC[0]).max(L.framaFC[1]).default(D.framaFC),
  frama_sc: z.number().int().min(L.framaSC[0]).max(L.framaSC[1]).default(D.framaSC),
  t3_vf: z.number().min(L.t3Vf[0]).max(L.t3Vf[1]).default(D.t3Vf),
  alma_offset: z.number().min(L.almaOffset[0]).max(L.almaOffset[1]).default(D.almaOffset),
  alma_sigma: z.number().min(L.almaSigma[0]).max(L.almaSigma[1]).default(D.almaSigma),
};
export const MA_SHARED_DOC = {
  metric: "the series the signals are read on: close (the price), or a workbook metric by its exact name from list_metrics (a multiple, a yield, an estimate), the page's Input Series; what followed a signal is read on the price either way",
  family: "slope_curvature and indicator_cross: price_cross (the price, or the indicator, crossing the average), slope (the average's slope turning), curvature (its curvature turning) or all (the three, six sides: on a sweep of every type about eight seconds a name, so name one type or few names)",
  slope_lookback: "slope_curvature and indicator_cross: the bars a slope is measured over",
  indicator: "indicator_cross: what the average runs on: roc, rsi, momentum, or price",
  indicator_period: "indicator_cross: the indicator's own period (not read for price)",
  leg_a: `combo: the first condition, as the page writes it: the price against an average ("Px > SMA50", "Px < EMA20") or a fast average against a slow one ("SMA50 > SMA200", "EMA20 < SMA100"); lengths ${L.legPeriod[0]} to ${L.legPeriod[1]}`,
  leg_b: "combo: the second condition, written the same way",
  frama_fc: "FRAMA's fast constant", frama_sc: "FRAMA's slow constant", t3_vf: "T3's volume factor", alma_offset: "ALMA's offset", alma_sigma: "ALMA's sigma",
};
const PARAMS = ["frama_fc", "frama_sc", "t3_vf", "alma_offset", "alma_sigma"] as const;

/** The shared settings only some signals read, and which. */
export const MA_SHARED_READ_BY: Record<string, string[]> = {
  family: ["slope_curvature", "indicator_cross"], slope_lookback: ["slope_curvature", "indicator_cross"],
  indicator: ["indicator_cross"], indicator_period: ["indicator_cross"], leg_a: ["combo"], leg_b: ["combo"],
};
/** One configuration's own settings (Screen, Evaluate, a saved screen), and which signals read each. */
export const MA_CONFIG_READ_BY: Record<string, string[]> = {
  ...MA_SHARED_READ_BY,
  ma_type: MA_SIGNAL_TYPES.filter((x) => x !== "combo"), slow_type: ["crossover"], fast: ["crossover"], slow: ["crossover"],
  length: ["price_cross", "slope_curvature", "indicator_cross"], lengths: ["triple_price", "ma_stack"], with_price: ["ma_stack"],
};

/** What a signal doesn't read isn't taken and quietly dropped: a setting moved off the page's default has to be one
 *  the signal reads. A reason, or nothing. `defaults` are the settings as they stand when nothing is asked. */
export function maStray(s: Row, defaults: Row, readBy: Record<string, string[]>): string | undefined {
  const stray = Object.keys(readBy).filter((key) => s[key] !== defaults[key] && !readBy[key].includes(s.signal));
  return stray.length ? `${stray.join(", ")}: not read by ${s.signal} (${stray.map((key) => `${key} is ${readBy[key].join(" and ")}'s`).join("; ")})` : undefined;
}
/** A combo's legs have to be legs the page could write. */
export function maLegsRefuse(s: Row): string | undefined {
  if (s.signal !== "combo") return undefined;
  const bad = ["leg_a", "leg_b"].filter((key) => !maLegOf(String(s[key])));
  return bad.length ? `${bad.join(", ")}: write a leg as the page does, "Px > SMA50" or "SMA50 > SMA200" (a type of ${MA_TYPES.join(", ")}; lengths ${L.legPeriod[0]} to ${L.legPeriod[1]})` : undefined;
}

/** The shared settings as the page's state holds them (pages/MACrossoverOptimizer.tsx). */
export const maSharedState = (s: Row) => ({
  signalFamily: s.family, slopeLookback: s.slope_lookback, indicatorSource: s.indicator, indicatorSourcePeriod: s.indicator_period,
  legA: maLegOf(String(s.leg_a)) ?? D.legA, legB: maLegOf(String(s.leg_b)) ?? D.legB,
  framaFC: s.frama_fc, framaSC: s.frama_sc, t3Vf: s.t3_vf, almaOffset: s.alma_offset, almaSigma: s.alma_sigma,
});
/** What was asked of the shared settings, said back: what the signal reads, and an average's own parameter only
 *  where it was moved. */
export const maSharedAsked = (s: Row, defaults: Row) => ({
  ...(s.signal === "combo" ? { leg_a: maLegText(maLegOf(String(s.leg_a))!), leg_b: maLegText(maLegOf(String(s.leg_b))!) } : {}),
  ...Object.fromEntries(["family", "slope_lookback", "indicator", "indicator_period"].filter((key) => MA_SHARED_READ_BY[key].includes(s.signal) && !(key === "indicator_period" && s.indicator === "price")).map((key) => [key, s[key]])),
});
export const maParamsAsked = (s: Row, defaults: Row) => ({ ...(maMetricOf(s) ? { metric: maMetricOf(s) } : {}), ...Object.fromEntries(PARAMS.filter((key) => s[key] !== defaults[key]).map((key) => [key, s[key]])) });

// ── One configuration (Screen, Evaluate, a saved screen) ──
/** One configuration's own settings: which average or averages, by the lengths the sweep reads. */
export const MA_CONFIG_SHAPE = {
  signal: z.enum(MA_SIGNAL_TYPES).default(D.signalType as "crossover"),
  ma_type: z.enum(MA_TYPES).default(D.maType as "SMA"),
  slow_type: z.enum(MA_TYPES).optional(),
  fast: z.number().int().refine((v) => FAST_PERIODS.includes(v), { message: `one of ${FAST_PERIODS.join(", ")}` }).default(D.legB.fastPeriod),
  slow: z.number().int().refine((v) => SLOW_PERIODS.includes(v), { message: `one of ${SLOW_PERIODS.join(", ")}` }).default(D.legB.slowPeriod),
  length: z.number().int().refine((v) => PRICE_CROSS_PERIODS.includes(v), { message: "an even length from 2 to 200" }).default(D.legA.fastPeriod),
  lengths: z.enum(MA_TRIPLE_SETS).default(`${E.fastPeriod}/${E.midPeriod}/${E.slowPeriod}`),
  with_price: z.boolean().default(E.withPrice),
  ...MA_SHARED_SHAPE,
};
export const MA_CONFIG_DOC = {
  signal: "crossover (a fast average against a slow one), price_cross (the price against one average), triple_price (the price against three averages), ma_stack (three averages lined up), combo (two conditions together), slope_curvature (one average's own turns) or indicator_cross (an indicator against its average)",
  ma_type: `the average's type: the fast one's in a crossover, all three's in triple_price and ma_stack (${MA_TYPES.join(", ")}); not read by combo, whose legs name their own`,
  slow_type: "the slow average's type in a crossover; the fast one's unless given (two types make the nightly run sweep every type against every other, about 1,300 configurations a name)",
  fast: `the fast average's length, one the sweep reads: ${FAST_PERIODS.join(", ")}; crossover only`,
  slow: `the slow average's length: ${SLOW_PERIODS.join(", ")}, over fast; crossover only`,
  length: "the average's length, an even number from 2 to 200; price_cross, slope_curvature and indicator_cross",
  lengths: `triple_price and ma_stack: the three averages' lengths, one of the sets the sweep reads: ${MA_TRIPLE_SETS.join(", ")}`,
  with_price: "ma_stack: the price has to be beyond all three averages too",
  ...MA_SHARED_DOC,
};
/** One configuration's name, as the sweep names it (lib/maSweep) and a screen looks it up. */
export function maConfigLabel(s: Row): string {
  switch (s.signal) {
    case "price_cross": return maPriceCrossLabel(s.ma_type, s.length);
    case "triple_price": case "ma_stack": return maTripleLabel(s.signal, s.ma_type, tripleOf(s.lengths), s.with_price);
    case "combo": return maComboLabel(maLegOf(String(s.leg_a)) ?? D.legA, maLegOf(String(s.leg_b)) ?? D.legB);
    case "slope_curvature": return maSlopeLabel(s.ma_type, s.length, s.family);
    case "indicator_cross": return maIndicatorCrossLabel(maIndicatorName({ kind: s.indicator, period: s.indicator_period }), s.ma_type, s.length, s.family);
    default: return maCrossLabel(s.ma_type, s.slow_type ?? s.ma_type, s.fast, s.slow);
  }
}
/** The types the nightly sweep has to read to find the configuration: one, or every one for a crossover of two. */
export const maConfigScope = (s: Row): string => (s.signal === "combo" ? D.maScope : s.signal === "crossover" && (s.slow_type ?? s.ma_type) !== s.ma_type ? "all" : s.ma_type);
/** The Evaluate tab's own inputs for the configuration (the page's evalFastPeriod and its neighbours). */
export function maConfigEval(s: Row) {
  const three = s.signal === "triple_price" || s.signal === "ma_stack" ? tripleOf(s.lengths) : null;
  return {
    maType: s.ma_type, evalSlowMaType: s.slow_type ?? s.ma_type,
    evalFastPeriod: three ? three[0] : s.signal === "crossover" ? s.fast : s.length,
    evalMidPeriod: three ? three[1] : E.midPeriod, evalSlowPeriod: three ? three[2] : s.slow,
    evalWithPrice: s.signal === "ma_stack" ? s.with_price : E.withPrice,
  };
}
/** What was asked of the configuration's own settings, said back: what the signal reads. */
export const maConfigAsked = (s: Row, defaults: Row) => ({
  signal: s.signal, ...(s.signal === "combo" ? {} : { ma_type: s.ma_type }),
  ...(s.signal === "crossover" ? { slow_type: s.slow_type ?? s.ma_type, fast: s.fast, slow: s.slow } : {}),
  ...(MA_CONFIG_READ_BY.length.includes(s.signal) ? { length: s.length } : {}),
  ...(MA_CONFIG_READ_BY.lengths.includes(s.signal) ? { lengths: s.lengths } : {}),
  ...(s.signal === "ma_stack" ? { with_price: s.with_price } : {}),
  ...maSharedAsked(s, defaults),
});
/** Whether a signal's current line says a fresh cross from a standing one (the engine's own list): an average's slope
 *  and an indicator against its average don't. */
export const maHasFresh = (signal: string): boolean => MA_FRESH_SIGNAL_TYPES.includes(signal);
