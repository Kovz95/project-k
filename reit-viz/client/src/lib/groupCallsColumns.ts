// Group-calls column catalog (docs/plain-english-headers-plan.md P1.4, §D4). ONE source
// for the header text and hover definition of the "Every group at …" table and the
// walk-forward Validate table, shared by:
//   • components/perf/PerfGroupCalls.tsx      (ctx.kind "perf": 5 mounts — Performance
//     Periods / Quarterly / Monthly / Events and Regimes)
//   • components/seasonal/SeasonalGroupCalls.tsx (ctx.kind "seasonal": Seasonal Patterns)
// Nothing here is persisted; CSV exports keep their own headers (CSV policy §1.5).
import type { ColumnDef } from "@/lib/columns/types";
import { headerOf, helpOf } from "@/lib/columns/types";
import type { Hint } from "@/lib/hints/types";

export interface GcCtx {
  kind: "perf" | "seasonal";
  /** Metric runs (docs/metric-expansion-plan.md M1): the "up" word ("Richening", "Rising"…)
   *  and the outcome unit ("bp", "pp", "" = own units). Absent on price, so price headers are unchanged. */
  up?: string;
  unit?: string;
}

export type GcKey =
  | "group" | "stream" | "direction" | "status"
  | "favour" | "poolShare" | "mean" | "poolMean"
  | "names" | "onSide" | "counter" | "period" | "range" | "p" | "q" | "note"
  // Validate table
  | "vRow" | "vReal" | "vPlacebo";

export const GROUP_CALLS_CATALOG: ColumnDef<GcCtx>[] = [
  { key: "group", header: "Group", help: { does: "Classification group at the level picked above (FactSet or BICS)." } },
  { key: "stream", header: "Window type", help: {
    does: "What kind of seasonal window voted: vs rest of scope (a name ÷ the equal-weight rest), pair windows (A ÷ B) or plain price windows.",
    read: "Price windows often just echo the market's own seasonality; vs rest of scope is the cleanest outperform evidence.",
  } },
  { key: "direction", header: "Direction", help: (c) => ({
    does: c.kind === "seasonal"
      ? "Outperform = the group's votes are more bullish than the pool's; underperform = more bearish."
      : "Outperform = the group's average score is above the pool's; underperform = below.",
  }) },
  { key: "status", header: "Call / lean", help: (c) => ({
    does: "Call = q ≤ 0.10 after the permutation test and the Benjamini–Hochberg correction, and the breadth rules pass. Lean = p ≤ 0.10 only (could be chance). thin / none = no call.",
    read: c.kind === "seasonal"
      ? "Breadth: 3+ voting names and 40%+ of the group; relative calls must not rest on one other group."
      : "Breadth: 3+ scored names, 60%+ on the call's side; must survive dropping its most extreme name.",
  }) },
  { key: "favour", header: (c) => `${c.up ?? "Bullish"} vote share %`, unit: "%", help: {
    does: "Weighted share of the group's window votes that are bullish (weight = |t| capped at 4).",
    read: "Compare with the scope's share: a call needs the group clearly away from it.",
  } },
  { key: "poolShare", header: (c) => `Scope ${(c.up ?? "Bullish").toLowerCase()} share %`, unit: "%", help: {
    does: "The same weighted bullish share for every name in scope, in the same period.",
    read: "The baseline: if everything is bullish (market seasonality), no group stands out.",
  } },
  { key: "mean", header: "Group avg score", help: {
    does: "Mean of the group members' scores for this view. Scores are always relative to the scope and winsorised at its 5th / 95th percentile.",
  } },
  { key: "poolMean", header: "Scope avg score", help: { does: "Mean score of every scored name in scope (same winsorising): the baseline the group is compared with." } },
  { key: "names", header: (c) => (c.kind === "seasonal" ? "Voting / members" : "Scored / members"), help: (c) => ({
    does: c.kind === "seasonal"
      ? "Names in the group with at least one vote ÷ the group's names in scope."
      : "Names in the group with a score ÷ the group's names in scope.",
    read: "A call needs 3+.",
  }) },
  { key: "onSide", header: "% on call's side", unit: "%", help: { does: "Share of the group's scored names on the call's side of the pool average.", read: "A call needs 60%+." } },
  { key: "counter", header: "Counter-groups", help: {
    does: "Pair windows only: how many different names this group's pairs were measured against.",
    read: "A relative call must not rest on one other group.",
  } },
  { key: "period", header: "Voting period (dates)", help: {
    does: "When the voting windows run, start → end date (now = already live), and how many of the windows overlap.",
  } },
  { key: "range", header: (c) => `Past range ${c.unit === undefined || c.unit === "%" ? "%" : c.unit ? `(${c.unit})` : "(units)"} (20th · median · 80th)`, unit: "%", help: (c) => ({
    does: c.kind === "seasonal"
      ? "The group's equal-weight excess return vs the rest of scope over this period in past years: 20th percentile · median · 80th percentile, plus the years used."
      : "The group's own past outcomes over this view's horizon: 20th percentile · median · 80th percentile, plus the count used.",
    read: "The ends are widened per the Widen bear / bull settings (raw value in brackets when changed). Validate checks how often outcomes landed inside.",
  }) },
  { key: "p", header: "p (chance)", help: {
    does: "Two-sided permutation p-value: how often a random group of the same size (names reshuffled across groups) is at least this one-sided.",
    read: "Lean = p ≤ 0.10. Before any multiple-testing correction.",
  } },
  { key: "q", header: "q (after correction)", help: {
    does: "Benjamini–Hochberg-adjusted p across every test run on the panel.",
    read: "Call = q ≤ 0.10.",
  } },
  { key: "note", header: "Why not a call", help: { does: "Which rule a thin row failed (too few names, rests on one name or one other group, …). Blank when every rule passed." } },
  { key: "vRow", header: "Status", help: { does: "Past calls, or past leans, made at each walk-forward check date." } },
  { key: "vReal", header: "Past calls: count · % right · avg", help: {
    does: "Walk-forward: each check sees only earlier data. Count of calls made, the share that came true (outcome on the call's side) and the mean outcome signed by the call's direction (t-stat over check dates in brackets).",
    read: "Compare with the placebo columns: a real edge beats both.",
  } },
  { key: "vPlacebo", header: "Placebo", help: { does: "The same statistics for a placebo version of the call (shown in the header): what chance or a stale call looks like." } },
];

const IDX: Record<string, ColumnDef<GcCtx>> = Object.fromEntries(GROUP_CALLS_CATALOG.map((d) => [d.key, d]));

export const gcHeader = (k: GcKey, ctx: GcCtx): string => headerOf(IDX[k], ctx);
export const gcHint = (k: GcKey, ctx: GcCtx): Hint => helpOf(IDX[k], ctx);
