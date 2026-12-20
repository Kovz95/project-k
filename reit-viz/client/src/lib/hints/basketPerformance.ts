// Basket Performance control hints (docs/control-hints-plan.md). Keyed by data-testid;
// per-row testids (`bp-row-<id>`, `bp-set-Auto-Sub`) are keyed by their base.
// Method: lib/basketPerf.ts; page: pages/BasketPerformance.tsx.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["basket-performance"],
  name: "Basket Performance", prefix: "bp",
  files: ["client/src/pages/BasketPerformance.tsx"],
};

export const BASKET_PERF_HINTS: HintCatalog = {
  // ── Controls ──────────────────────────────────────────────────────────────
  "bp-set": {
    does: "Show or hide a set of baskets: the auto baskets of a classification level (Sector, Subindustry…), Country, Exchange, your tag columns, or your saved baskets.",
    note: "Auto baskets rebuild from the workbook, so they always match the current classifications.",
  },
  "bp-splits": { does: "Also list each subindustry's country / exchange splits (e.g. Office (UNITED KINGDOM))." },
  "bp-sort-period": { does: "The period the table ranks by. It also picks the period for vs bench, Up %, Spread, Move z and the Top / Worst 5." },
  "bp-weighting": {
    does: "How a basket's return is built.",
    read: "Basket weights = the basket's own index (auto baskets: market cap, rebalanced monthly; saved baskets: their scheme), the same line as its BASKET: series on Charts. Equal = the plain average of the members' returns.",
  },
  "bp-weighting-basket": { does: "Basket returns from each basket's own weighted index." },
  "bp-weighting-equal": { does: "Basket returns as the plain average of the members' returns (every name counts the same)." },
  "bp-bench": { does: "What the vs bench column compares each basket with: the whole REIT workbook (cap-weighted or equal), VNQ, SPY, or any basket." },
  "bp-custom-start": { does: "Add a Custom column: returns from this date's close to the latest close. Clear it to remove the column." },
  "bp-search": { does: "Show only baskets whose name contains this text, or that hold this exact ticker." },
  "bp-group-by": {
    does: "Groups the members of the basket you open by a classification level. With Nested on, it groups by every level from the top down to the one picked. With Nested off, it groups by that level only. One setting for every basket.",
    read: "Each header shows how many members it holds and their average return per period (every member counts the same, members with no price left out), and that average minus the basket's own return. Click a header to fold it, in that basket only.",
    note: "Sorting by a period or vs basket also orders the groups by their average. A member found in neither universe goes under —.",
  },
  "bp-grouprow": { does: "A classification group inside this basket: its members' average return per period. Click to fold or open it." },

  // ── Columns ───────────────────────────────────────────────────────────────
  "bp-col-basket": { does: "The basket. Click it (or the arrow) to list every member." },
  "bp-col-names": { does: "Members in the basket. Hover for how many have prices for the ranking period." },
  "bp-col-period": {
    does: "The basket's price return over the period, ending on the latest close. Click to rank by it.",
    read: "1W = 7 calendar days back, 1M / 3M / 6M / 12M = calendar months back, YTD = from the last close of last year. Dividends excluded.",
  },
  "bp-col-vs": { does: "The basket's return minus the benchmark's over the ranking period.", read: "Positive = outperforming the benchmark." },
  "bp-col-breadth": { does: "Share of the basket's members that are up over the ranking period.", read: "A basket up on 2 names of 10 is a narrow move; up on 9 of 10 is broad." },
  "bp-col-spread": { does: "Best member minus worst member over the ranking period, in percentage points.", read: "Wide = picking the right names inside this basket mattered a lot." },
  "bp-col-movez": {
    does: "How unusual the basket's ranking-period move is for it: the latest return against every same-length return over its last 5 years.",
    read: "+2 or more = an unusually strong run for this basket; −2 or less = unusually weak. Uses the basket's own index.",
  },
  "bp-col-top": { does: "The basket's best members over the ranking period (5, or half the basket when it's small). Click one for its return vs the basket and a chart." },
  "bp-col-worst": { does: "The basket's worst members over the ranking period, worst first." },
  "bp-sort": { does: "Rank the table by this column; click again to flip the order." },
  "bp-expand": { does: "List every member of the basket with all periods, its return vs the basket, its z inside the basket, and its valuation vs peers." },
  "bp-chart": { does: "Open the basket's index on Charts." },

  // ── Members ───────────────────────────────────────────────────────────────
  "bp-metric": { does: "The valuation metric for the member table (default P/FFO FY2)." },
  "bp-open-ranking": { does: "Open Ranking with this basket as its scope." },
  "bp-msort": { does: "Sort the members by this column." },
  "bp-mcol-ticker": { does: "The member. The chart icon opens it on Charts." },
  "bp-mcol-period": { does: "The member's price return over the period (dividends excluded)." },
  "bp-mcol-excess": { does: "The member's return minus the basket's over the ranking period.", read: "Positive = beating its own basket." },
  "bp-mcol-z": {
    does: "How far the member's ranking-period return sits from the basket's average, in standard deviations of the members' returns.",
    read: "+2 = a clear leader inside the basket; −2 = a clear laggard. Needs at least 3 priced members.",
  },
  "bp-mcol-val": { does: "The member's latest value of the chosen metric (workbook names only)." },
  "bp-mcol-valz": {
    does: "The metric's z against the basket's other members.",
    read: "For a multiple, negative = cheaper than its peers (green), positive = richer (red).",
  },
  "bp-mcol-pct": { does: "Where today's value sits in the member's own last 5 years (0% = the lowest it's been, 100% = the highest)." },
  "bp-mcol-spark": { does: "The member's closes over the last 3 months (green = up over the window, red = down)." },
};

export const BASKET_PERF_EXPLAINERS: ExplainerCatalog = {
  "bp-view": {
    title: "Basket Performance",
    intro: "Every auto basket (sector, subindustry, your tags…) and every saved basket side by side: how each has done over several periods, and which members are leading and lagging inside it.",
    rows: [
      { label: "Period columns", does: "The basket's return over 1D … 12M (and a custom start).", reads: "Shaded green / red by size within each column." },
      { label: "vs bench / Up % / Spread", does: "Return vs the benchmark, share of members up, best minus worst.", reads: "Broad + outperforming = a real sector move; narrow = a few names carrying it." },
      { label: "Move z", does: "The move against the basket's own 5-year history.", reads: "±2 = unusual for this basket." },
      { label: "Top / Worst 5", does: "Who's leading and lagging inside the basket.", reads: "Click a basket for every member, its z inside the basket, and its valuation vs peers." },
      { label: "Presets", does: "Save the current view (basket sets, ranking period, weighting, benchmark, custom start, metric, sort) under a name, or start from a ready-made one.", reads: "Saved presets follow you to any computer." },
    ],
    more: "Basket returns use each basket's own index (/api/basket/ohlc) or, with Equal, the average of member returns. Member prices: workbook closes, else the alert price store's. lib/basketPerf.ts",
  },
};

registerHints(BASKET_PERF_HINTS, BASKET_PERF_EXPLAINERS, HINT_PAGE);
