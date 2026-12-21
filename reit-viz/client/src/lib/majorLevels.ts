/**
 * Major levels — prices where a stock has made a BIG turn more than once
 * (docs/level-distance-plan.md). They say where price turned before, and so how far
 * it is to the next such place above and below. They do not predict a turn: in
 * scripts/level-hold-study.ts none of them held better than a random line.
 *
 *   turn   = a swing high or low followed by a move of at least `swingAtr` ATRs the
 *            other way (5 on daily bars, 3 weekly, 2 monthly). Two turns at one price are two separate visits by construction.
 *   level  = at least `minTurns` turns inside a band one typical ATR wide (the past year's), over the last
 *            `years`; its price is the middle turn. Densest band first, no chaining.
 *   always = the 1-year high and low and the highest and lowest on record, once price
 *            has come away from them, and the edges of an open base (lib/bases).
 *
 * The alert engine computes them (major_levels, stockalert/indicator/major_levels.go, through
 * lib/engine/charts.majorSeries / majorLevelsAt: one-indicator-library step 8 part 2), which the engine's major_*
 * read too. Everything at bar m uses bars ≤ m only. Hourly bars are read as daily ones (an hourly chart only holds
 * about 2 years, so it can miss levels a daily chart shows). This module keeps the settings, the types and the labels.
 */
export interface MajorBars { times: (string | number)[]; highs: number[]; lows: number[]; closes: number[] }

export interface MajorCfg {
  /** Turns a band needs to count as a level. */
  minTurns: number;
  /** Move away (in ATRs) that makes a swing a turn. 0 = the usual for the bar size: 5 on daily bars, 3 weekly, 2
   *  monthly (a weekly or monthly ATR is a bigger move than a daily one, so fewer of them make a turn). */
  swingAtr: number;
  /** Years of turns that count. */
  years: number;
}
export const MAJOR_DEFAULTS: MajorCfg = { minTurns: 2, swingAtr: 0, years: 5 };

export type MajorSource = "turns" | "yearHigh" | "yearLow" | "recordHigh" | "recordLow" | "baseTop" | "baseBottom";

export interface MajorLevel {
  price: number;
  /** Turns in the band, oldest first (bar indices). Can be 0 for a base edge. */
  turns: number[];
  sources: MajorSource[];
}

export interface MajorSide extends MajorLevel {
  /** Distance from the close, in % of the close and in ATRs (both ≥ 0). */
  distPct: number;
  distAtr: number;
}

export interface MajorRead {
  /** Bar the reading is for. */
  idx: number;
  close: number;
  atr: number;
  levels: MajorLevel[];
  /** Nearest level at or below / above the close; null = nothing there: price is at its lowest / highest on record. */
  support: MajorSide | null;
  resistance: MajorSide | null;
  /** % up to resistance ÷ % down to support. */
  upDown: number | null;
}

/** "3 turns · 1-yr high" — why a price is a major level. `since` = first year of the history. */
export function majorWhy(l: Pick<MajorLevel, "turns" | "sources">, since?: string): string {
  const name: Record<MajorSource, string> = {
    turns: "", yearHigh: "1-yr high", yearLow: "1-yr low", baseTop: "base top", baseBottom: "base bottom",
    recordHigh: since ? `highest since ${since}` : "record high", recordLow: since ? `lowest since ${since}` : "record low",
  };
  const n = l.turns.length;
  return [n > 1 ? `${n} turns` : n === 1 && !l.sources.some((x) => x !== "turns") ? "1 turn" : "", ...l.sources.map((x) => name[x])].filter(Boolean).join(" · ");
}
