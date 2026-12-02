// Ranking › Table and Cohort Backtest column catalogs
// (docs/plain-english-headers-plan.md §A1, §A1b). One source for the header
// text, the column-filter label and the hover definition. lib/hints/ranking.ts
// derives its header entries (`rank-sort-*`, `rank-col-*`) from these. Sort /
// filter / colVis keys are unchanged (`sub:val::${m}`, `rev30d`, `attrTotal`, …);
// the CSV export keeps its machine headers (CSV policy §1.5).
//
// Relative imports only: lib/hints/ranking.ts imports this file and is loaded by
// scripts/test-hints.ts under plain Node.
import { catalogIndex, type ColumnDef } from "./columns/types";
import { G, GH } from "./columns/glossary";

export interface RankColCtx {
  /** Metric name for per-metric columns (filter labels prefix it). */
  metric: string;
  /** Classification level label for the group columns ("Subindustry"). */
  level: string;
  /** Metric Avg setting in days (0 = latest value). */
  avgDays: number;
  /** Estimate metric the revision columns track. */
  revMetric: string;
  /** Attribution window label ("1Y", "YTD", "90d"). */
  attrWindow: string;
}

export const DEFAULT_RANK_COL_CTX: RankColCtx = {
  metric: "the metric", level: "the level", avgDays: 0, revMetric: "the chosen estimate", attrWindow: "the window",
};

/** Section header row titles. */
export const RANK_SECTIONS = { metric: "Metric", revisions: "Est. revisions", split: "Return split" } as const;

export const COMPOSITE_HELP =
  "Composite z = Σ(sign × weight × z) ÷ Σ weight over the metrics that have a z, where z is each metric's cross-sectional z-score across every name in the loaded data. Higher = better by convention, so lower-is-better metrics (multiples) need the − sign.";

const perMetric = (suffix: string) => (c: RankColCtx) => `${c.metric} ${suffix}`;

export const RANK_TABLE_COLUMNS: ColumnDef<RankColCtx>[] = [
  { key: "rank", header: "Rank", help: { does: "Position in the current sort order (1 = top). Re-sorting any column renumbers it." } },
  // ── Metric section (one block per metric) ──
  {
    key: "val", section: "metric",
    header: (c) => (c.avgDays > 0 ? `${c.avgDays}d avg` : "Now"),
    filterLabel: (c) => `${c.metric} ${c.avgDays > 0 ? `${c.avgDays}d avg` : "now"}`,
    help: (c) => ({
      does: c.avgDays > 0
        ? `The metric in its display units, averaged over the ${c.avgDays} trading days up to the ranking date (Metric Avg setting).`
        : "The metric in its display units as of the ranking date (latest value when no date is set).",
      read: "The only per-metric column in units; the z and %ile columns are unitless. Column filters read it in display units.",
    }),
  },
  {
    key: "z", section: "metric", header: "Z vs all names", filterLabel: perMetric("Z vs all names"),
    help: { does: "The metric's z-score across every loaded name: (value − mean) ÷ sample std dev.", read: "Green ≤ −0.5 reads cheap / low, red ≥ +0.5 rich / high (by value, not by sign)." },
  },
  {
    key: "gp", section: "metric", header: (c) => `%ile in ${c.level}`, filterLabel: (c) => `${c.metric} %ile in ${c.level}`,
    help: { does: "The metric's percentile (0–100) within the name's own group at this classification level: 0 = lowest in group, 100 = highest.", read: "Needs at least two names in the group." },
  },
  {
    key: "gz", section: "metric", header: (c) => `Z in ${c.level}`, filterLabel: (c) => `${c.metric} Z in ${c.level}`,
    help: { does: "The metric's z-score within the name's group at this classification level." },
  },
  {
    key: "hp", section: "metric", header: "%ile vs own history", filterLabel: perMetric("%ile vs own history"),
    help: { does: "Where today's value sits in the name's own history over the History window: share of past values strictly below it (0–100).", read: "Low = cheap / low versus its own past." },
  },
  {
    key: "hz", section: "metric", header: "Z vs own history", filterLabel: perMetric("Z vs own history"),
    help: { does: "(Today − own history mean) ÷ own history std dev, over the History window." },
  },
  {
    key: "trail", section: "metric", header: "History",
    help: { does: "Sparkline of the metric over the History window with today marked, so the current value can be read against its own recent path." },
  },
  { key: "compositeZ", header: "Composite z", help: { does: COMPOSITE_HELP } },
  // Absolute own-chart up/down (lib/directionColumns, docs/absolute-direction-plan.md):
  // default-visible, toggled from the Columns menu (colVis.chartSays). Sort/filter key "chartSays".
  { key: "chartSays", header: G.chartSays, help: () => GH.chartSays() },
  // ── Est. revisions section ──
  ...([30, 60, 90] as const).map((d): ColumnDef<RankColCtx> => ({
    key: `rev${d}d`, section: "revisions", header: `Est. chg ${d}d %`,
    help: (c) => ({
      does: `% change in the consensus ${c.revMetric} over the last ${d} calendar days, ending on the ranking date (latest data when none is set).`,
      read: "Above 0 = upward revisions.",
      note: `The estimate is step-held: its value ${d} days ago is the last print on or before that date. Blank when the history doesn't reach back that far. For the FY1 / FY2 estimates (FFO, AFFO, EPS, Sales, EBITDA), the step to the next fiscal year at the Q4 report is removed (Roll adjust, on by default), so only genuine revisions count. The "(consensus FYn)" lines are left raw.`,
    }),
  })),
  {
    key: "revEst", section: "revisions", header: "Est. now", filterLabel: "Est. now (metric units)",
    help: (c) => ({ does: `Consensus ${c.revMetric} on the ranking date (latest value when none is set), in the metric's units.` }),
  },
  {
    key: "revTrail", section: "revisions", header: "Est. history",
    help: (c) => ({ does: `Sparkline of the consensus ${c.revMetric} over its last 120 data points, on the same basis as the change columns (fiscal-year step removed for FY1 / FY2), ending at today's estimate.` }),
  },
  // ── Return split section ──
  {
    key: "attrTotal", section: "split", header: (c) => `Price chg ${c.attrWindow} %`,
    help: (c) => ({
      does: `Simple % change of the close over the attribution window (${c.attrWindow}).`,
      note: "A simple % change, while From re-rating and From estimates are log %, so the three do not add up exactly.",
    }),
  },
  {
    key: "attrMult", section: "split", header: "From re-rating (log %)",
    help: { does: "Change in ln(multiple) × 100 over the window: the part of the move from the valuation multiple changing." },
  },
  {
    key: "attrEst", section: "split", header: "From estimates (log %)",
    help: { does: "Change in ln(estimate) × 100 over the window: the part of the move from earnings revisions." },
  },
  {
    key: "attrShare", section: "split", header: "% from re-rating",
    help: { does: "|re-rating| ÷ (|re-rating| + |estimate change|), as 0–100.", read: "100 = all re-rating, 0 = all estimates." },
  },
  {
    key: "attrSplit", section: "split", header: "Re-rating vs estimates",
    help: { does: "Bar of the two contributions (re-rating vs estimate change) to the move over the window." },
  },
];
export const RANK_COL = catalogIndex(RANK_TABLE_COLUMNS);

/** Group header cells (row 2) of the two optional sections. */
export const RANK_GROUP_HELP = {
  revisions: (c: RankColCtx) => ({ does: `Changes in the consensus estimate of ${c.revMetric}, the metric picked in the Revisions control.` }),
  split: (c: RankColCtx) => ({
    does: `How the price move over ${c.attrWindow} splits into re-rating (the multiple changing) vs estimate change, on the chosen basis and period.`,
  }),
};

// ── A1b. Cohort Backtest dialog ─────────────────────────────────────────────
export interface CohortColCtx { topN: number }

export const COHORT_COLUMNS: ColumnDef<CohortColCtx>[] = [
  { key: "horizon", header: "Horizon", help: { does: "Forward horizon the returns are measured over, from the anchor date (3M = 63, 6M = 126, 12M = 252 trading days)." } },
  { key: "n", header: (c) => `Top ${c.topN}: names`, help: GH.sampleSize("names in today's top-N that have forward data at this horizon") },
  { key: "mean", header: (c) => `Top ${c.topN} avg (log %)`, help: { does: "Mean forward log return of the cohort at this horizon." } },
  { key: "median", header: (c) => `Top ${c.topN} median (log %)`, help: { does: "Median forward log return of the cohort at this horizon." } },
  { key: "win", header: (c) => `Top ${c.topN} ${G.pctUp()}`, help: { does: "Share of cohort names with a positive forward log return at this horizon." } },
  { key: "uMean", header: "All names avg (log %)", help: { does: "Mean forward log return of the whole universe at this horizon." } },
  { key: "uWin", header: `All names ${G.pctUp()}`, help: { does: "Share of the universe with a positive forward log return at this horizon." } },
  {
    key: "meanEdge", header: (c) => `Top ${c.topN} − all, avg (log %)`,
    help: { does: "Cohort mean minus universe mean.", read: "Above 0 = the screen beat the universe at this horizon." },
  },
  {
    key: "winEdge", header: (c) => `Top ${c.topN} − all, % up (pp)`,
    help: { does: "Cohort % up minus universe % up, in percentage points.", read: "Above 0 = more of the cohort rose than of the universe." },
  },
];
