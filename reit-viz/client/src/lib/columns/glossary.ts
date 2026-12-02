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
  tStat: "t‑stat",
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
  // Absolute up/down from the name's own chart (lib/directionColumns, docs/absolute-direction-plan.md).
  chartSays: "Chart says",
  // Forward-stats tables (lib/forwardStatsColumns.ts): name the baseline, e.g. "vs any day", "vs all prints".
  vsBaseline: (baseline: string, h?: string) => `vs ${baseline}${h ? ` ${h}` : ""}`,
  pctKeptGoing: (h?: string) => `% kept going${h ? ` ${h}` : ""}`,
  // Course / Rest of a regime spell (components/CourseBadge.tsx, ctx "regime").
  regimeOnTrack: "Regime: on track?",
  restOfHorizon: "Rest of horizon",
  // Validate tables (components/ValidateTable.tsx).
  rankCorrT: (h?: string) => `Rank corr. t${h ? ` ${h}` : ""}`,
  pctNounIcPos: (noun: string, h?: string) => `% ${noun} rank corr. > 0${h ? ` ${h}` : ""}`,
  topMinusBottomOf: (bucket: "half" | "third" | "fifth", h?: string) => `Top − bottom ${bucket}${h ? ` ${h}` : ""}`,
  spreadT: (h?: string) => `Top − bottom t${h ? ` ${h}` : ""}`,
  chanceAbsT: "Chance |t|",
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
    does: `t‑statistic of the mean${qual ? ` (${qual})` : ""}.`,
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
  // Forward-stats tables (lib/forwardStatsColumns.ts).
  pctKeptGoing: (h?: string): ColHelp => ({
    does: `Share of past moves whose forward return${h ? ` over ${h}` : ""} had the same sign as today's move.`,
    read: "Above 50% = such moves tended to continue; below = they tended to snap back. Compare with the any-day share.",
  }),
  // Course / Rest (components/CourseBadge.tsx). `which` names the window, e.g.
  // "The name's strongest live Seasonal Patterns window on the side the matrix favours (…)".
  chartSays: (): ColHelp => ({
    does: "Whether this stock's OWN chart is pointing up or down — absolute, not relative to the other names in the table. Five checks each vote up, down or neither: price vs a rising/falling 200-day average, the 50-day average's slope, the weekly trend (30-week average), the 12-month move excluding the last month, and any breakout or breakdown in the last 20 days.",
    read: "▲▲ Up = 3+ checks up more than down · ▲ Lean up · – Flat · ▼ Lean down · ▼▼ Down; the number = days it has read that way. Sorts by the score (−5 to +5). Hover a cell for the five checks and the record. Updated every night after the close.",
    note: "A description of the trend, not a forecast. Tested 2026-12-02 over 10 years of month-ends: for workbook REITs there was no meaningful difference between names reading Up and names reading Down the next month; across ~8,700 global names Up beat Down by about 0.5% a month (2% over 3 months) — real but small. Each hover shows the live record. Use it to see when your ranking fights the chart, not as a call.",
  }),
  seasonalOnTrack: (which?: string): ColHelp => ({
    does: `${which ? `${which}: of` : "Live windows: of"} the past years that stood on the same side as this year by the same day, the share that finished the pattern's way.`,
    read: "↺ k/n = this year is AGAINST the pattern and k of n such years still recovered; ✓ k/n = on track and k of n held. Green ≥ 60%, amber 40–60%, red below 40%; grey when fewer than 3 years. Hover a cell for the detail.",
    note: "The window was picked because it worked in most years, so these counts flatter it. Seasonal Rank › Windows › \"Does it stay the course?\" tests this out of sample.",
  }),
  restOfWindow: (): ColHelp => ({
    does: "Average return over the rest of the window in those same past years (the ones that stood where this year stands today).",
    read: "Green = the rest of the window went the pattern's way on average.",
  }),
  regimeOnTrack: (h?: string): ColHelp => ({
    does: `Today's spell of the state: is this name going its usual way for this state (✓) or against it (↺)? Of the past spells of the same state that stood on the same side by the same day, the share that finished the${h ? ` +${h}` : ""} horizon the usual way.`,
    read: "↺ k/n = against, k of n such spells still recovered; ✓ k/n = on track, k of n held. Hover a cell for the detail.",
    note: "The usual direction comes from these same spells, so the counts flatter it.",
  }),
  restOfHorizon: (h?: string): ColHelp => ({
    does: `Average return over the rest of the${h ? ` +${h}` : ""} horizon in those same past spells.`,
    read: "Green = the rest of the horizon went this name's usual way on average.",
  }),
  // Validate tables (components/ValidateTable.tsx).
  rankCorrT: (h?: string): ColHelp => ({
    does: `t‑statistic of the rank correlation${h ? ` at ${h}` : ""} across test dates (Newey–West where windows overlap).`,
    read: "|t| ≥ 2 ≈ probably not luck. Bold when |t| ≥ 2.",
  }),
  pctNounIcPos: (noun: string): ColHelp => ({
    does: `Share of ${noun} in which the rank correlation was above zero.`,
    read: "Consistency: 50% = coin flip.",
  }),
  topMinusBottomOf: (bucket: "half" | "third" | "fifth", h?: string): ColHelp => ({
    does: `Average forward return${h ? ` (${h})` : ""} of the top-scored ${bucket} minus the bottom-scored ${bucket}, per test date.`,
    read: "Positive = high scores beat low scores.",
  }),
  spreadT: (): ColHelp => ({
    does: "t‑statistic of the top-minus-bottom return series across test dates.",
    read: "|t| ≥ 2 ≈ probably not luck.",
  }),
  chanceAbsT: (): ColHelp => ({
    does: "Median |rank corr. t| when the same test is run on time-shifted (placebo) versions of the input: what chance looks like here.",
    read: "A real t should clear this comfortably, not just clear 2.",
  }),
} as const;
