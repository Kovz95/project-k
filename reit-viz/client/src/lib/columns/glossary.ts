// Shared glossary: one word, one meaning (docs/plain-english-headers-plan.md §1.1).
// Catalogs build headers and hover text from these so "Hit", "Win", "% up" etc.
// mean the same thing on every page.
import type { ColHelp } from "./types";

/** Header builders. `h` = horizon label ("3M", "20d"); omit when the section row names it. */
export const G = {
  hitTarget: (h?: string) => `Hit target${h ? ` ${h}` : ""} %`,
  inBand: (h?: string) => `In band${h ? ` ${h}` : ""} %`,
  rightSign: (h?: string) => `Right sign${h ? ` ${h}` : ""} %`,
  pctUp: (h?: string) => `% up${h ? ` ${h}` : ""}`,
  winRate: "Win rate",
  pctYrsRight: "% yrs right way",
  rankCorr: (h?: string) => `Rank corr.${h ? ` ${h}` : ""}`,
  pctPeriodsIcPos: "% periods rank corr. > 0",
  tStat: "t-stat",
  vsNormal: (h?: string) => `vs normal${h ? ` ${h}` : ""}`,
  topMinusBottom: (h?: string) => `Top − bottom fifth${h ? ` ${h}` : ""}`,
  richness: "Richness (0–⁠100)",
  halfLifeDays: "Half-life (days)",
  halfLifeBars: "Half-life (bars)",
  upOverDown: "Up ÷ down",
  luckOdds: "Luck odds",
  liveNow: "Live now",
  restOfWindow: "Rest of window",
  seasonalOnTrack: "Seasonal: on track?",
} as const;

/** Hover-text building blocks. */
export const GH = {
  hitTarget: (h?: string): ColHelp => ({
    does: `Share of signals whose price path reached the target at any point${h ? ` within ${h}` : " within the horizon"}.`,
    read: "Path-based: touching the target counts even if price later fell back.",
  }),
  inBand: (h?: string): ColHelp => ({
    does: `Share of signals that ended${h ? ` ${h} later` : " the horizon"} inside the target band.`,
  }),
  rightSign: (h?: string): ColHelp => ({
    does: `Share of signals whose return at the end of${h ? ` ${h}` : " the horizon"} had the sign the signal called (up for longs, down for shorts).`,
  }),
  pctUp: (h?: string): ColHelp => ({
    does: `Share of events followed by a positive return${h ? ` over ${h}` : ""}.`,
    read: "This is % UP regardless of the signal's direction — for short/bearish rows a high value is bad.",
  }),
  winRate: (): ColHelp => ({ does: "Share of closed trades that made money." }),
  pctYrsRight: (): ColHelp => ({ does: "Share of past years in which this window moved the way the pattern says." }),
  rankCorr: (h?: string): ColHelp => ({
    does: `Rank correlation (Spearman IC) between the score and the${h ? ` ${h}` : ""} forward return, averaged across dates.`,
    read: "0 = no relation; +0.05 is meaningful for a cross-sectional signal; negative = the score points the wrong way.",
  }),
  pctPeriodsIcPos: (): ColHelp => ({ does: "Share of test periods in which the rank correlation was above zero.", read: "Consistency: 50% = coin flip." }),
  tStat: (qual?: string): ColHelp => ({
    does: `t-statistic of the mean${qual ? ` (${qual})` : ""}.`,
    read: "|t| ≥ 2 is the usual bar for 'probably not luck'; overlapping windows inflate it.",
  }),
  vsNormal: (baseline = "all days", h?: string): ColHelp => ({
    does: `Result after the event minus the same measure over ${baseline}${h ? ` (${h})` : ""}.`,
    read: "Positive = better than normal.",
  }),
  topMinusBottom: (h?: string): ColHelp => ({
    does: `Average forward return${h ? ` (${h})` : ""} of the top-scored fifth minus the bottom-scored fifth.`,
    read: "Positive = high scores beat low scores.",
  }),
  richness: (lookback = "own history"): ColHelp => ({
    does: `Where today's value sits in its ${lookback}: 100 = the most expensive it has been, 0 = the cheapest.`,
    read: "Direction-aware: for yields the scale is flipped so 100 always means rich.",
  }),
  halfLife: (unit: "days" | "bars" = "days"): ColHelp => ({
    does: `Estimated time for half of a gap from the mean to close, in ${unit} (from an AR(1) fit).`,
    read: "Shorter = faster mean reversion. Blank when the series is not mean-reverting.",
  }),
  upOverDown: (): ColHelp => ({ does: "Upside room ÷ downside room.", read: "Above 1 = more room up than down." }),
  luckOdds: (): ColHelp => ({
    does: "How often a random or shifted version of the test did at least this well.",
    read: "Low (< 5%) = unlikely to be luck.",
  }),
  sampleSize: (thing: string): ColHelp => ({ does: `Number of ${thing} behind the statistic.`, read: "Small samples are noisy." }),
} as const;
