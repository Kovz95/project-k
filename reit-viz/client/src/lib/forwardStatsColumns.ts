// Forward-stats column catalog (docs/plain-english-headers-plan.md P1.6).
// ONE set of headers + hover definitions for every "what happened next" table:
//   • Event Study › Forward return statistics   (pages/eventlab/StudyFamily.tsx)
//   • Earnings › Playbook stats                 (pages/eventlab/EarningsFamily.tsx)
//   • Sigma › Past-moves panel stats            (components/eventlab/SigmaAnalogPanel.tsx)
//   • Ratings / Short-interest verdict backtests (components/RatingsBacktestModal.tsx,
//     components/SIBacktestModal.tsx)
// Keys are display ids only (these tables persist nothing). CSV headers are NOT
// driven from here (CSV policy §1.5: exports keep their machine headers).
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, helpOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";

export type BarFreq = "daily" | "weekly" | "monthly";

/** Horizon label with the right unit for the bar frequency: 21 → "21d" / "21wk" / "21mo". */
export function barHorizon(n: number, freq: BarFreq = "daily"): string {
  return `${n}${freq === "monthly" ? "mo" : freq === "weekly" ? "wk" : "d"}`;
}
/** Long form for prose: "21 days" / "1 week" / "3 months". */
export function barSpan(n: number, freq: BarFreq = "daily"): string {
  const w = freq === "monthly" ? "month" : freq === "weekly" ? "week" : "day";
  return `${n} ${w}${n === 1 ? "" : "s"}`;
}

export interface FsCtx {
  /** Horizon label ("21d", "3mo"). Omit when each table row is one horizon. */
  h?: string;
  /** What the sample counts, plural ("events", "prints", "dates in this state"). */
  counted?: string;
  /** What the returns are measured from ("the event bar", "the reaction close"). */
  from?: string;
}

const hz = (c: FsCtx) => (c.h ? ` ${c.h}` : "");
const fromTxt = (c: FsCtx) => c.from ?? "the event bar";

const DEFS: ColumnDef<FsCtx>[] = [
  { key: "horizon", header: "Horizon", help: (c) => ({ does: `How far ahead the return is measured from ${fromTxt(c)}.` }) },
  // Sample size: named by what is counted (glossary).
  { key: "events", header: "Events", help: (c) => ({ ...GH.sampleSize(c.counted ?? "events with a full forward window at this horizon") }) },
  { key: "prints", header: "Prints", help: () => ({ ...GH.sampleSize("matched prints with this horizon available") }) },
  { key: "datesInState", header: "Dates in state",
    help: () => ({ does: "Sample dates that were in this state (stepped through history).", read: "Adjacent dates' forward windows overlap, so the effective sample is smaller than this count." }) },
  { key: "mean", unit: "%", header: (c) => `Avg return${hz(c)} %`,
    help: (c) => ({ does: `Average close-to-close forward return from ${fromTxt(c)}.` }) },
  { key: "median", unit: "%", header: (c) => `Median return${hz(c)} %`,
    help: (c) => ({ does: `Median close-to-close forward return from ${fromTxt(c)}.`, read: "Less swayed by one huge outcome than the average." }) },
  { key: "std", unit: "%", header: "Std dev %", help: { does: "Standard deviation of the forward returns: the typical spread of outcomes." } },
  { key: "pUp", unit: "%", header: (c) => G.pctUp(c.h), help: (c) => GH.pctUp(c.h) },
  { key: "winLoss", unit: "x", header: "Avg win ÷ avg loss",
    help: { does: "|average of the up outcomes| ÷ |average of the down outcomes|.", read: "Above 1 = the wins were bigger than the losses." } },
  { key: "p25p75", unit: "%", header: "25th / 75th pct %", help: { does: "25th and 75th percentile of the forward returns: the middle half of outcomes." } },
  { key: "minMax", unit: "%", header: "Min / max %", help: { does: "Worst and best forward return in the sample." } },
  // Baselines: always say which baseline.
  { key: "anyDayMean", unit: "%", header: "Any-day avg %",
    help: { does: "Average forward return over the same horizon starting from EVERY bar, event or not (the unconditional baseline)." } },
  { key: "anyDayPUp", unit: "%", header: "Any-day % up",
    help: { does: "Share of ALL bars (event or not) followed by a positive return over the same horizon.", read: "Compare with % up: the gap is what the event adds." } },
  { key: "anyDayMedian", unit: "%", header: "Any-day median %",
    help: { does: "Median forward return over the same horizon starting from every trading day of the name." } },
  { key: "allPrintsMedian", unit: "%", header: "All-prints median %",
    help: { does: "Median forward return over the same horizon after EVERY print of the name (not just the matched ones); (n) = prints." } },
  { key: "vsAnyDay", unit: "pp", header: (c) => `${G.vsBaseline("any day", c.h)} (pp)`,
    help: (c) => ({ ...GH.vsNormal("all bars (average)", c.h), does: `Event average − any-day average${c.h ? ` (${c.h})` : ""}, in percentage points.` }) },
  { key: "vsAllPrints", unit: "pp", header: (c) => `${G.vsBaseline("all prints", c.h)} (pp)`,
    help: (c) => ({ does: `Matched-prints median − all-prints median${c.h ? ` (${c.h})` : ""}, in percentage points.`, read: "Positive = prints like this one did better than a typical print." }) },
  { key: "median_vsAll", unit: "%", header: (c) => `Median${hz(c)} % (vs all)`,
    help: (c) => ({ does: `Median forward log-% return over ${c.h ?? "the horizon"} from dates in this state.`,
      read: "In brackets: the same median minus the median over ALL sample dates (the unconditional baseline), in pp." }) },
  { key: "tStat", header: (c) => `${G.tStat}${hz(c)}`,
    help: (c) => ({ ...GH.tStat(), does: `t‑statistic of the mean forward return${c.h ? ` over ${c.h}` : ""}.`,
      read: "|t| ≥ 2 is the usual bar for 'probably not luck'. Overlapping forward windows make it optimistic here." }) },
  // Sigma past-moves panel.
  { key: "keptGoing", unit: "%", header: (c) => G.pctKeptGoing(c.h), help: (c) => ({ ...GH.pctKeptGoing(c.h), note: "/n = past moves with this horizon available." }) },
  { key: "anyDaySameWay", unit: "%", header: "Any-day % same way",
    help: { does: "Share of ALL days in the same history that moved, over this horizon, in today's direction (the unconditional baseline for % kept going)." } },
];

export const FS = catalogIndex(DEFS);
export type FsKey = keyof typeof FS & string;

/** Header text + hover hint for one forward-stats column. */
export function fsHead(key: string, ctx: FsCtx = {}): { label: string; hint: Hint; col: string } {
  const def = FS[key];
  if (!def) throw new Error(`forwardStatsColumns: unknown key ${key}`);
  return { label: headerOf(def, ctx), hint: helpOf(def, ctx), col: `fs-${key}` };
}
