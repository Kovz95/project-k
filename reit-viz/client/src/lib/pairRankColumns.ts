// Pair Rank column catalog (docs/plain-english-headers-plan.md §B1, §B2). ONE source
// for the header text, column-filter label and hover definition of:
//   • the Rank tab table          (PRK_RANK_CATALOG + prkRungCol / prkJudgeCol)
//   • the Calls tab compare table (PRK_CALLS_CATALOG)
//   • the Validate tab's 4 tables (PRK_VAL_CATALOG, ctx = horizon / book size)
//   • components/pairRank/PairLevelValidation.tsx (same PRK_VAL_CATALOG)
// Keys are the persisted sort / filter keys and never change; only display text lives
// here. ⚠ Rung and judge columns sort on positional keys (`rung${k}` / `j${k}`): a saved
// sort follows the slot, not the judge. CSV exports keep their own snake_case headers.
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, filterLabelOf, helpOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import { DIRECTION_HEADER, DIRECTION_FILTER_LABEL, directionHint } from "@/lib/directionColumns";
import type { Hint } from "@/lib/hints/types";

// ─── Rank tab ────────────────────────────────────────────────────────────────

export interface PrkRankCtx {
  /** cfg.aggregation: "mean" | "copeland" | Bradley–Terry otherwise. */
  aggregation: string;
  /** Within-group run (result.groups). */
  grouped: boolean;
  /** Within-group run shown pooled (one list by within-group percentile). */
  pooledView: boolean;
  /** Classification level label of the groups ("Subindustry"), "" if none. */
  level: string;
}

export const PRK_RANK_SECTIONS = {
  name: "",
  group: "Group",
  tournament: "Tournament",
  seasonal: "Seasonal window",
  ownChart: "Own chart",
  rungs: "Ladder rungs",
  judges: "Judges",
  pairs: "Pairs",
} as const;

const AGG_LABEL = (a: string) => (a === "mean" ? "mean margin" : a === "copeland" ? "Copeland" : "Bradley–Terry");

export const PRK_RANK_CATALOG: ColumnDef<PrkRankCtx>[] = [
  { key: "rank", header: (c) => (c.pooledView ? "Pooled rank" : c.grouped ? "Rank in group" : "Rank"), help: (c) => ({
    does: c.pooledView
      ? "Position in the pooled list: every name ordered by its percentile inside its own group (ties by score)."
      : c.grouped ? "Rank inside the name's own group's tournament (its group-mates only)." : "Position in the final order of this run.",
  }) },
  { key: "delta", header: "Rank chg vs snapshot", help: {
    does: "Change in rank since the comparison snapshot picked above (previous day by default).",
    read: "▲ / + = moved up; ▼ = moved down; new = not in that snapshot.",
  } },
  { key: "ticker", header: "Ticker", help: { does: "The leg's ticker. ↗ opens it in Charts." } },
  { key: "name", header: "Name", help: { does: "Company name." } },
  { key: "group", header: (c) => (c.level ? `Group (${c.level})` : "Group"), section: "group", help: (c) => ({
    does: `The name's ${c.level || "classification"} group: the pairs it was scored against.`,
  }) },
  { key: "inGroup", header: "Rank in group", section: "group", help: {
    does: "Rank inside the name's own group (k / group size).",
  } },
  { key: "pct", header: "Group %ile (0 = top)", section: "group", help: {
    does: "Percentile inside the name's group: 0% = top of its group, 100% = bottom.",
    read: "This is what pools the groups: a group winner outranks a group loser whatever the groups' drift.",
  } },
  { key: "altGroup", header: (c) => `Group (${c.level})`, filterLabel: "Group (rank-by level)", section: "group", help: (c) => ({
    does: `The name's ${c.level} group, used for the extra rank columns. "—" = no group at this level (blank value or a group of one).`,
  }) },
  { key: "altInGroup", header: (c) => `Rank in ${c.level} group`, section: "group", help: {
    does: "Rank inside the name's group: that group's own tournament (its pairs only), taken from this same run.",
  } },
  { key: "pooled", header: "Pooled rank", section: "group", help: {
    does: "Every name ordered by its percentile inside its own group; ties broken by score.",
  } },
  { key: "score", header: (c) => `Score (${AGG_LABEL(c.aggregation)})`, section: "tournament", help: (c) => ({
    does: c.aggregation === "mean"
      ? "Confidence-weighted mean verdict margin over the name's decided pairs."
      : c.aggregation === "copeland" ? "Copeland score: (pairs won − pairs lost) ÷ (pairs − 1)." : "Bradley–Terry log-strength fitted to all the pair verdicts.",
    read: "Higher = stronger. Change the aggregation in the config to change the scale.",
  }) },
  { key: "wins", header: "Pairs won", section: "tournament", help: { does: "Decided pairs in which this name was the preferred leg." } },
  { key: "losses", header: "Pairs lost", section: "tournament", help: { does: "Decided pairs in which the other leg was preferred." } },
  { key: "neutral", header: "Pairs undecided", section: "tournament", help: {
    does: "Pairs with no decision: verdict strength |s| below τ, or confidence below the floor.",
  } },
  { key: "margin", header: "Avg verdict margin", section: "tournament", help: {
    does: "Mean signed verdict strength over this name's decided pairs (+ = it tends to win them).",
  } },
  { key: "agree", header: "% pairs agreeing w/ order", section: "tournament", help: {
    does: "Share of this name's decided pairs whose verdict agrees with the final order.",
    read: "Green ≥ 90%, amber ≥ 75%. Low = a contested rank: many of its own pairs say otherwise.",
    note: "— = the name has no decided pairs, so there is nothing to agree with.",
  } },
  // Chart says (docs/absolute-direction-plan.md §4): the name's own-chart up / down — absolute,
  // where every other column here is relative. Text from lib/directionColumns (glossary).
  { key: "chart", header: DIRECTION_HEADER, filterLabel: DIRECTION_FILTER_LABEL, section: "ownChart", help: directionHint },
  { key: "align", header: "Rungs agreeing", section: "rungs", help: {
    does: "Mean count of rungs (of R) that are decided and share the top rung's sign, over this name's top-decided pairs.",
    read: "Near R = every timeframe moving the trade's way; near R−1 = typically one dissenter (a pullback when it is the lowest rung); lower = counter-trend below the top rung.",
    note: "Describes state, not expected return. The ⓘ next to the header has the full breakdown.",
  } },
  { key: "best", header: "Strongest win", section: "pairs", help: { does: "The pair this name won most decisively, with its verdict strength. Click for the pair chart." } },
  { key: "worst", header: "Worst loss", section: "pairs", help: { does: "The pair this name lost most decisively, with its verdict strength. Click for the pair chart." } },
];
export const PRK_RANK = catalogIndex(PRK_RANK_CATALOG);

const FREQ_WORD: Record<string, string> = { hourly: "Hourly", daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

/** Ladder rung column (`rung${k}` sort key). */
export function prkRungCol(freq: string, top: boolean): { label: string; hint: Hint } {
  const w = FREQ_WORD[freq] ?? freq;
  return {
    label: `${w} rank`,
    hint: {
      does: `${top ? "Top rung" : "Rung"} ${w.toLowerCase()}: this timeframe's own rank from its verdicts alone (same aggregation).`,
      read: "Amber = far from the ladder rank.",
    },
  };
}

/** Per-judge rank column (`j${k}` sort key). Wraps instead of truncating. */
export function prkJudgeCol(j: { label: string; series: string | null; weight: number; sign: number }, scope: string): { label: string; hint: Hint } {
  return {
    label: `${j.label} rank`,
    hint: {
      does: `${j.label}${j.series ? ` on ${j.series}` : ""} · weight ${j.weight}${j.sign < 0 ? " · flipped" : ""}: this judge's own ${scope ? `${scope} ` : ""}rank from its votes alone.`,
      read: "Amber = far from the composite rank.",
    },
  };
}

// ─── Calls tab: compare with a Weekly Ranks list ─────────────────────────────

export const PRK_CALLS_CATALOG: ColumnDef<void>[] = [
  { key: "ticker", header: "Ticker", help: { does: "Names in both lists." } },
  { key: "to", header: "Pair Rank rank", help: { does: "The name's rank in this Pair Rank run." } },
  { key: "from", header: "Your rank", help: { does: "The name's rank in the Weekly Ranks list picked above." } },
  { key: "delta", header: "Places moved (yours → Pair Rank)", help: {
    does: "Your rank minus Pair Rank's rank.",
    read: "▲ = Pair Rank ranks it higher than you do; ▼ = lower.",
  } },
];
export const PRK_CALLS = catalogIndex(PRK_CALLS_CATALOG);

// ─── Validate tab (4 tables) + Pair level (PairLevelValidation) ──────────────

export interface PrkValCtx {
  /** Horizon label ("1M"); "" when the card title already names it. */
  h: string;
  /** Rebalance noun, plural ("month-ends"). */
  rebal?: string;
  /** Pair-book size (top-K). */
  k?: number;
}
const hs = (h: string) => (h ? ` ${h}` : "");
const fwd = (h: string) => (h ? ` fwd ${h}` : "");

export const PRK_VAL_CATALOG: ColumnDef<PrkValCtx>[] = [
  { key: "judge", header: "Judge", help: { does: "The judge (or preset composite) tested. Click a row for its detail below." } },
  { key: "periods", header: "Rebalances tested", help: (c) => ({ does: `Number of walk-forward rebalance dates${c.rebal ? ` (${c.rebal})` : ""} in the test.` }) },
  { key: "ic", header: (c) => G.rankCorr(fwd(c.h).trim()), help: (c) => ({
    does: `Rank correlation (Spearman IC) of the ranking with each name's forward${hs(c.h)} return, averaged across rebalances.`,
    read: "0 = no skill; +0.05 is meaningful; negative = the ranking pointed the wrong way.",
  }) },
  { key: "icT", header: (c) => G.rankCorrT(c.h), help: (c) => ({
    does: `Mean rank correlation${hs(c.h)} ÷ its standard error across rebalances.`,
    read: "|t| ≥ 2 = unlikely to be luck. Bold when |t| ≥ 2.",
  }) },
  { key: "icPos", header: (c) => G.pctNounIcPos("periods", c.h), help: GH.pctNounIcPos("rebalances") },
  { key: "spreadAnn", header: (c) => `${G.topMinusBottom(c.h)}, ann. %`, help: (c) => ({
    does: `Forward${hs(c.h)} log return of the top-ranked fifth minus the bottom fifth, averaged per rebalance and annualised.`,
    read: "Positive = high-ranked names beat low-ranked names.",
  }) },
  { key: "spreadPer", header: (c) => `${G.topMinusBottom(c.h)}, per period %`, help: (c) => ({
    does: `Forward${hs(c.h)} log return of the top-ranked fifth minus the bottom fifth: the mean per rebalance (not annualised).`,
  }) },
  { key: "spreadDate", header: (c) => `${G.topMinusBottom(c.h)} %`, help: (c) => ({
    does: `Forward${hs(c.h)} log return of the top fifth minus the bottom fifth on this rebalance date.`,
  }) },
  { key: "pairIc", header: (c) => `Pair-verdict rank corr.${fwd(c.h)}`, help: (c) => ({
    does: `Rank correlation of the pair verdicts with each ratio's forward${hs(c.h)} move (pair level, not name level).`,
  }) },
  { key: "excessIc", header: (c) => `Pair-only rank corr.${fwd(c.h)}`, help: (c) => ({
    does: `Rank correlation of the excess (pair-only) part of the verdict, the part no single name score can express, with the ratio's forward${hs(c.h)} move.`,
  }) },
  { key: "excessIcT", header: (c) => `Pair-only rank corr. t${hs(c.h)}`, help: (c) => ({
    does: `t-stat of the pair-only rank correlation across ${c.rebal ?? "rebalances"}.`,
    read: "|t| ≥ 2 = unlikely to be luck.",
  }) },
  { key: "topAnn", header: (c) => `Top-${c.k ?? 10} pair book${hs(c.h)}, ann. %`, help: (c) => ({
    does: `Mean forward${hs(c.h)} return of the top-${c.k ?? 10} pair book per rebalance, annualised. Each name is capped; the book is built from the direct verdict (Pair level table: from that row's verdict part).`,
  }) },
  { key: "topT", header: (c) => `Top-${c.k ?? 10} t (autocorr-adj.)`, help: (c) => ({
    does: `Newey–West t of the top-${c.k ?? 10} book's per-period return, corrected for overlapping forward windows.`,
    read: "|t| ≥ 2 = unlikely to be luck.",
  }) },
  { key: "excessShare", header: "% not explained by name rank", help: {
    does: "Share of the verdict variance (confidence-weighted) that one score per name cannot reproduce.",
    read: "≈ 0 = the pair list just restates the name ranking (best pair ≈ #1 vs #N).",
  } },
  // By alignment (ladder runs)
  { key: "bucket", header: "Rung alignment", help: { does: "How the lower rungs lined up with the top rung at the rebalance date. Hover a row for its definition." } },
  { key: "bucketMean", header: (c) => `Avg fwd${hs(c.h)} (top rung's way) %`, help: (c) => ({
    does: `Mean forward${hs(c.h)} return of the top-decided pairs in this bucket, taken in the top rung's direction. Pooled over pairs.`,
  }) },
  { key: "bucketHit", header: (c) => `% pairs right way${hs(c.h)}`, help: (c) => ({
    does: `Share of those pairs whose forward${hs(c.h)} return went the top rung's way.`,
    read: "Not the same as % periods rank corr. > 0 above.",
  }) },
  { key: "bucketT", header: (c) => `t-stat${hs(c.h)}`, help: (c) => ({
    does: `t-stat of the bucket's per-date mean return across ${c.rebal ?? "rebalances"}.`,
    read: "Bold when |t| ≥ 2.",
  }) },
  { key: "bucketPairs", header: (c) => `Pairs counted${hs(c.h)}`, help: GH.sampleSize("pair-dates pooled in the bucket") },
  // By member
  { key: "series", header: "Series", help: { does: "The pair series the judge scores: the run's basis, or its own metric (ratio A/B or spread A−B)." } },
  { key: "weight", header: "Weight", help: { does: "The judge's weight in the composite." } },
  // Per rebalance
  { key: "rebalance", header: "Rebalance date", help: { does: "The walk-forward rebalance date; only bars before it were used." } },
  { key: "nScored", header: "Names scored", help: { does: "Names with a score and a full forward window on that date." } },
  { key: "topFifth", header: (c) => `Top fifth fwd${hs(c.h)} %`, help: (c) => ({ does: `Mean forward${hs(c.h)} log return of the top-ranked fifth on that date.` }) },
  { key: "bottomFifth", header: (c) => `Bottom fifth fwd${hs(c.h)} %`, help: (c) => ({ does: `Mean forward${hs(c.h)} log return of the bottom-ranked fifth on that date.` }) },
  // Pair level
  { key: "signal", header: "Verdict part", help: {
    does: "Direct = the pair chart's own verdict; name-implied = what the name ranking alone predicts for the pair; excess = direct − implied.",
  } },
  { key: "icTNW", header: (c) => `Rank corr. t (autocorr-adj.)${hs(c.h)}`, help: {
    does: "Newey–West t of the rank correlation, corrected for overlapping forward windows.",
    read: "Trust this over the plain t when windows overlap.",
  } },
];
export const PRK_VAL = catalogIndex(PRK_VAL_CATALOG);

/** Header + hover for one catalog column. */
export function colOf<Ctx>(cat: Record<string, ColumnDef<Ctx>>, key: string, ctx: Ctx): { label: string; filterLabel: string; hint: Hint } {
  const d = cat[key];
  return { label: headerOf(d, ctx), filterLabel: filterLabelOf(d, ctx), hint: helpOf(d, ctx) };
}
