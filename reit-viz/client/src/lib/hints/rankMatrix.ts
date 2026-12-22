// Rank Matrix control hints (docs/rank-matrix-plan.md). Kernels lib/rankMatrix, lib/pairMatrix.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["rank-matrix"],
  name: "Rank Matrix", prefix: ["rmx", "rmxp"],
  files: ["client/src/pages/RankMatrix.tsx", "client/src/components/rankMatrix/PairMatrixTab.tsx"],
  // Per-row / per-cell / sort headers whose content says it all.
  exempt: ["rmx-col-show", "rmx-col-up", "rmx-col-down", "rmx-delta", "rmx-columns-popover", "rmx-row", "rmx-cell", "rmx-chart", "rmx-sort", "rmx-card", "rmx-status", "rmx-t", "rmxp-row", "rmxp-cell", "rmxp-chart", "rmxp-sort", "rmxp-status", "rmxp-t"],
};

export const RMX_HINTS: HintCatalog = {
  "rmx-tab-stocks": { does: "The single-stock rankings side by side: one row per name, one column per ranking. Your HARSI pullback is shown beside them, never counted in Agreement." },
  "rmx-tab-pairs": { does: "The four pair rankings side by side: one row per pair, each column's call on which leg to own." },
  "rmx-run": {
    does: "Loads each name's prices once, then runs every ranking shown at their defaults in parallel (each in its own worker). Columns fill in as they finish.",
    note: "Earnings momentum needs workbook prints, so names outside the workbook have no Earnings cell. Live signal is the slowest column. HARSI pullback reads each name's own candles on the server, as the Book's Find does.",
  },
  "rmx-cancel": { does: "Stops every ranking still running." },
  "rmx-min-have": { does: "How many rankings a name needs before it gets an Agreement score.", read: "Fewer = more names scored, but on thinner evidence." },
  "rmx-level-counts": {
    does: "Whether Level proximity (the Near support column) counts toward Agreement and Disagreement.",
    note: "Near support isn't a bullish or bearish call by itself (a bounce or a break), so you may want it for reference only.",
  },
  "rmx-only-splits": { does: "Only names in the top 20% on one ranking and the bottom 20% on another — where the rankings disagree most." },
  "rmx-corr-toggle": { does: "Shows how much each pair of rankings agrees today (Spearman ρ).", read: "Near 0 = independent views (worth combining); high = they say the same thing." },
  "rmx-val-run": {
    does: "Walk-forward test of Agreement and Split: every month-end over 5 years, the counted rankings rebuilt from data up to that date, scored against the next 21 days. Each ranking's own line includes HARSI pullback, which Agreement leaves out.",
    note: "Builds the Seasonal, Analogs and HARSI histories first (Analogs is the slow one: every name at every month-end). HARSI's month-ends read these research bars, its cells today the Book's. Results stay until you rank again.",
  },
  "rmx-settings-mode": {
    does: "Run each ranking with the settings its own page last used, or with every ranking's defaults.",
    note: "A page publishes its settings when you use it; a ranking whose page was never opened stays on defaults. Each ranking header's hover says which settings it ran with.",
  },
  "rmx-columns": { does: "Show, hide and reorder the ranking columns.", note: "Hidden rankings aren't run and don't count toward Agreement, Disagreement or Validate." },
  "rmx-vs": {
    does: "Compare with a saved run of this same scope: change in Agreement (the \"Agreement chg vs <date>\" column), ▲/▼ on cells whose percentile moved 15+ points, NEW for names that weren't there.",
    note: "Each finished run saves one snapshot per day per scope and settings mode (latest 30 kept).",
  },
  "rmx-csv": { does: "Downloads the matrix as shown: rank, percentile and reading per ranking." },
  "rmxp-peers": { does: "Which pairs of the scope's names to rank: same sub-industry (property type) or any two names.", note: "Pairs in your saved Pair Book are always included." },
  "rmxp-snap": { does: "Which saved Pair Book to read (each Pair Rank run saves its top 50 pairs). The Pair Book column isn't recomputed here." },
  "rmxp-run": { does: "Runs Dislocation fade, Seasonal pair and Relative earnings on every pair, and reads the Pair Book snapshot." },
  "rmxp-cancel": { does: "Stops every pair ranking still running." },
  "rmxp-min-have": { does: "Only pairs with at least this many rankings making a call." },
  "rmxp-only-conflict": { does: "Only pairs where at least one ranking favours each leg." },
  "rmxp-val-run": {
    does: "Walk-forward test of the pairs consensus: every month-end over 5 years, Dislocation fade, Seasonal pair and Relative earnings rebuilt from data up to that date; long the favoured leg for the next 21 days.",
    note: "The Pair Book has no history (only saved snapshots), so it is left out of the test.",
  },
  "rmxp-csv": { does: "Downloads the pair matrix as shown." },
  "rmxp-col-pair": { does: "The two legs (alphabetical). ⇄ = the rankings favour different legs (a conflict)." },
};

registerHints(RMX_HINTS, undefined, HINT_PAGE);
