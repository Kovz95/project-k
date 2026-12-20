// Correlation page column catalogs (docs/plain-english-headers-plan.md §G1–G5).
// One source per table for the header text, the column-filter label and the
// hover definition. lib/hints/correlation.ts derives its `*-col-*` entries from
// these, and pages/Correlation.tsx renders headers from them with the live
// window filled in. Keys are the persisted sort / filter keys — never change them.
// CSV exports (lib/driverScan.ts, lib/correlationDislocationScan.ts, HRP) keep
// their machine headers (CSV policy §1.5).
//
// Relative imports only: the hint modules that import this file are loaded by
// scripts/test-hints.ts under plain Node.
import { catalogIndex, type ColumnDef } from "./columns/types";

/** Live context: the scan / pane rolling window in bars. */
export interface CorrColCtx {
  window: number;
  /** Base timeframe of the Disloc scan the rows came from (absent = daily). */
  baseTf?: "daily" | "weekly";
  /** Bars of the matrix the HRP panel clusters (absent = daily): its vols use the same bars. */
  hrpBar?: "daily" | "weekly" | "monthly";
}
const wkBase = (c: CorrColCtx) => c.baseTf === "weekly";
export const DEFAULT_CORR_COL_CTX: CorrColCtx = { window: 60 };

// ── G1. Driver scan ─────────────────────────────────────────────────────────
export const DRIVER_COLUMNS: ColumnDef[] = [
  { key: "label", header: "Factor", help: { does: "The macro series or basket tested, with its spec underneath." } },
  { key: "category", header: "Category", help: { does: "Macro category (or Basket) of the factor." } },
  {
    key: "bestAbsCorr", header: "Peak corr (|r|)",
    help: {
      does: "Largest absolute Pearson correlation found across 6 windows × 11 lags; the signed value is in brackets.",
      read: "It is the best of 66 tries, so it flatters the relationship: check Spearman corr and Holds across windows before trusting it.",
    },
  },
  {
    key: "spearman", header: "Spearman corr",
    help: {
      does: "Spearman rank correlation at the same window and lag as the peak.",
      read: "Close to Peak corr = the figure is not driven by a few outliers.",
    },
  },
  {
    key: "bestWindow", header: "Best window (days)",
    help: { does: "Lookback in trading days (30 to 756) at which the correlation peaked." },
  },
  {
    key: "bestLag", header: "Lead / lag (days)",
    help: {
      does: "Offset in trading days at which the correlation peaked.",
      read: "+ = the factor leads the stock, − = the stock leads the factor, 0 = same day.",
    },
  },
  {
    key: "stability", header: "Holds across windows (|r|)",
    help: {
      does: "Average of the best |correlation| found at each of the 6 windows (30 to 756 days), counting only windows where one was found.",
      read: "Near Peak corr = the relationship holds at every horizon; far below = it only shows at one window.",
    },
  },
  {
    key: "pVal", header: "p-value (optimistic)",
    help: {
      does: "Two-sided t-test p-value of the peak correlation at its sample size; green below 0.05.",
      note: "Picking the best of 66 window × lag combinations and overlapping return windows both make this look more significant than it is.",
    },
  },
];
export const DRIVER_COL = catalogIndex(DRIVER_COLUMNS);

// ── G2. Dislocations › Idio (names vs peers) ───────────────────────────────
export const IDIO_COLUMNS: ColumnDef<CorrColCtx>[] = [
  { key: "ticker", header: "Ticker", help: { does: "The name that decoupled from its subindustry peers." } },
  { key: "group", header: "Subindustry", help: { does: "Subindustry the name is compared against." } },
  { key: "peers", header: "Peers used", help: { does: "Subindustry peers with enough history to compare (a group needs at least 4 names)." } },
  {
    key: "histAvgCorr", header: "Usual peer corr",
    help: { does: "The name's average rolling correlation to its peers, averaged over its whole history: the norm it broke from." },
  },
  {
    key: "curAvgCorr", header: (c) => `Peer corr now (${c.window}d)`,
    help: (c) => ({ does: `Today's average rolling correlation to peers over the scan window (${c.window} trading days).` }),
  },
  {
    key: "z", header: "Peer corr z",
    help: {
      does: "How unusual today's peer correlation is against its own history, in standard deviations.",
      read: "Negative = decoupling from the group. Red at |z| ≥ 2.",
    },
  },
  {
    key: "relRet", header: (c) => `Return vs peers (${c.window}d, log %)`,
    help: (c) => ({
      does: `The name's cumulative log return over the last ${c.window} trading days minus the subindustry average.`,
      read: "Negative with collapsed peer corr = SHORT candidate; positive = LONG candidate.",
    }),
  },
  { key: "side", header: "Long / short", help: { does: "Candidate side, from the sign of Return vs peers: positive = LONG, negative = SHORT." } },
];
export const IDIO_COL = catalogIndex(IDIO_COLUMNS);

// ── G3. Dislocations › Pairs ────────────────────────────────────────────────
const tfZ = (tf: string, bars: string): ColumnDef<CorrColCtx>["help"] => (c) => ({
  does: `Current rolling correlation on ${bars} bars (${c.window}-bar window), and its z against that rolling correlation's own ${tf} history.`,
  read: "Sorts and filters by the z. Negative z = less coupled than usual.",
});
export const DISLOC_PAIR_COLUMNS: ColumnDef<CorrColCtx>[] = [
  { key: "pair", header: "Pair", help: { does: "The pair A × B, with the broken timeframe vs the calm anchor timeframe beside it." } },
  {
    key: "histCorr", header: (c) => `Usual corr (${wkBase(c) ? "weekly" : "daily"})`,
    help: (c) => ({ does: wkBase(c) ? `Mean of the pair's weekly ${c.window}-week rolling correlation over its whole history: the norm it broke from.` : `Mean of the pair's daily ${c.window}-day rolling correlation over its whole history: the norm it broke from.` }),
  },
  { key: "hZ", header: "Hourly corr · z", filterLabel: "Hourly corr z", help: tfZ("hourly", "hourly") },
  { key: "dZ", header: "Daily corr · z", filterLabel: "Daily corr z", help: tfZ("daily", "daily") },
  { key: "wZ", header: "Weekly corr · z", filterLabel: "Weekly corr z", help: tfZ("weekly", "weekly") },
  {
    key: "zGap", header: "Timeframe z gap",
    help: { does: "|z of the broken timeframe − z of the calm anchor timeframe|: how stretched the dislocated timeframe is against the one still in line." },
  },
  {
    key: "corrDelta", header: (c) => `Corr change (${wkBase(c) ? "4 weeks" : "20 days"})`,
    help: (c) => ({ does: wkBase(c) ? "Change in the weekly rolling correlation over the last 4 weeks." : "Change in the daily rolling correlation over the last 20 bars.", read: "Red = falling by more than 0.05; green = rising (healing)." }),
  },
  {
    key: "spreadZ", header: "Price spread z",
    help: {
      does: "z of the log-price spread ln A − ln B against its own history in the run (signed): all of it for workbook names, the last 10 years for price-only names in a group run. Purple at |z| ≥ 2.",
      read: "Sorts by |z|; the filter reads the signed value.",
    },
  },
  {
    key: "mrHl", header: (c) => `Reverts? half-life (${wkBase(c) ? "weeks" : "days"})`,
    help: (c) => ({
      does: `Is the price spread mean-reverting (Dickey–Fuller t ≤ −2.86 and half-life under a year)? If yes, ✓ and its half-life in ${wkBase(c) ? "weeks" : "trading days"}; ✗ = no statistical basis to revert.`,
      read: "Sort puts reverting pairs first, shortest half-life first. The filter is blank for non-reverting pairs.",
    }),
  },
  {
    key: "legZ", header: "Who moved (z A · B)", filterLabel: "Who moved (larger |z|)",
    help: (c) => ({
      does: `Each leg's last-${c.window}-day return z-scored against its own history: which leg did the moving.`,
      read: "Sorts and filters by the larger |z| of the two.",
    }),
  },
  {
    key: "kind", header: "Signal type",
    help: { does: "DECOR = correlation collapsed, HYPER = unusually tight, STRETCH = spread extreme with correlation intact, RECOUPLE = correlation healing." },
  },
  {
    key: "spreadRet", header: (c) => `A − B return (${c.window} bars, log %)`,
    help: (c) => ({
      does: `Cumulative log return of A minus B over the last ${c.window} bars of the dislocated timeframe (signed).`,
      note: "Bars of the broken timeframe: hourly, daily or weekly depending on the row.",
    }),
  },
  {
    key: "suggestion", header: "Trade idea",
    help: { does: "Trade idea from the evidence: LONG laggard / SHORT leader only when the spread is mean-reverting, otherwise which leg moved abnormally." },
  },
];
export const DISLOC_PAIR_COL = catalogIndex(DISLOC_PAIR_COLUMNS);

// ── G4. Pair › TF divergence (not sortable) ────────────────────────────────
export const TFDIV_COLUMNS: ColumnDef<CorrColCtx>[] = [
  { key: "tf", header: "Bar size", help: { does: "Bar frequency the rolling correlation is recomputed on (1H / D / W / M)." } },
  {
    key: "current", header: (c) => `Corr now (${c.window} bars)`,
    help: (c) => ({ does: `Latest rolling correlation on this bar size over the pane's window (${c.window} bars of this frequency).` }),
  },
  {
    key: "hist", header: "Usual corr (avg ± std dev)",
    help: { does: "Mean and standard deviation of that rolling correlation over its own history on this bar size." },
  },
  {
    key: "z", header: "Corr z",
    help: {
      does: "(Corr now − usual average) ÷ std dev: how unusual today's correlation is for this bar size.",
      read: "|z| ≥ 2 is a dislocation; the sign says whether the pair is more (+) or less (−) coupled than usual.",
    },
  },
  {
    key: "pctile", header: "Corr %ile (0–100)",
    help: { does: "Share of this bar size's history with a rolling correlation at or below today's: 0 = most decoupled it has been, 100 = most coupled." },
  },
  {
    key: "status", header: "Status",
    help: { does: "Verbal reading of the z: IN LINE (|z| < 1), STRETCHED (1 ≤ |z| < 2) or EXTREME (|z| ≥ 2), so the bar sizes can be compared at a glance." },
  },
];
export const TFDIV_COL = catalogIndex(TFDIV_COLUMNS);

// ── G5. Clusters + HRP weights (not sortable) ──────────────────────────────
export const HRP_COLUMNS: ColumnDef<CorrColCtx>[] = [
  { key: "name", header: "Name", help: { does: "Series or ticker in the matrix, in cluster order." } },
  {
    key: "weight", header: "Risk-parity weight %",
    help: { does: "Hierarchical Risk Parity weight: capital split by recursive bisection over the correlation clusters, inverse to cluster risk. Sums to 100%." },
  },
  {
    key: "vol",
    header: (c) => c?.hrpBar === "weekly" ? "Weekly vol % (1Y)" : c?.hrpBar === "monthly" ? "Monthly vol % (3Y)" : "Daily vol % (1Y)",
    help: (c) => ({
      does: c?.hrpBar === "weekly"
        ? "Standard deviation of weekly log returns (completed weeks' last closes) over the last 52 weeks — the matrix's bars."
        : c?.hrpBar === "monthly"
        ? "Standard deviation of monthly log returns (completed months' last closes) over the last 36 months — the matrix's bars (12 would be too few)."
        : "Standard deviation of daily log returns over roughly the last year (253 trading days).",
      note: "Macro rows and names without price history get a default 2%.",
    }),
  },
];
export const HRP_COL = catalogIndex(HRP_COLUMNS);

