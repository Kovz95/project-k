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
  /** Metric outcome (docs/metric-expansion-plan.md M4, Event Study): the metric whose
   *  forward CHANGE the table measures. Absent on price, so price headers are unchanged. */
  metric?: string;
  /** Change unit of a metric outcome: "%" (% change) or "bp" / "pp" / "" (level change). */
  unit?: "%" | "bp" | "pp" | "";
  /** Past-tense word for a rise in the metric ("rose", "richened", "cheapened"). */
  upVerb?: string;
}

const hz = (c: FsCtx) => (c.h ? ` ${c.h}` : "");
const fromTxt = (c: FsCtx) => c.from ?? "the event bar";
/** Metric outcome? */
const isM = (c: FsCtx) => c.metric != null;
/** Unit tag of a metric outcome: "%" or "(bp)" / "(pp)" / "(units)". */
const mu = (c: FsCtx) => (c.unit == null || c.unit === "%" ? "%" : `(${c.unit === "" ? "units" : c.unit})`);
/** Unit of a difference of two averages: pp on % outcomes, the level unit otherwise. */
const du = (c: FsCtx) => (isM(c) && c.unit != null && c.unit !== "%" ? c.unit || "units" : "pp");
const upV = (c: FsCtx) => c.upVerb ?? "rose";
const chgOf = (c: FsCtx) => `forward change in ${c.metric}${c.unit != null && c.unit !== "%" ? ` (level change, ${c.unit || "own units"})` : " (% change)"}`;

const DEFS: ColumnDef<FsCtx>[] = [
  { key: "horizon", header: "Horizon", help: (c) => ({ does: `How far ahead the return is measured from ${fromTxt(c)}.` }) },
  // Sample size: named by what is counted (glossary).
  { key: "events", header: "Events", help: (c) => ({ ...GH.sampleSize(c.counted ?? "events with a full forward window at this horizon") }) },
  { key: "prints", header: "Prints", help: () => ({ ...GH.sampleSize("matched prints with this horizon available") }) },
  { key: "datesInState", header: "Dates in state",
    help: () => ({ does: "Sample dates that were in this state (stepped through history).", read: "Adjacent dates' forward windows overlap, so the effective sample is smaller than this count." }) },
  { key: "mean", unit: "%", header: (c) => (isM(c) ? `Avg change${hz(c)} ${mu(c)}` : `Avg return${hz(c)} %`),
    help: (c) => ({ does: isM(c) ? `Average ${chgOf(c)} from ${fromTxt(c)}.` : `Average close-to-close forward return from ${fromTxt(c)}.` }) },
  { key: "median", unit: "%", header: (c) => (isM(c) ? `Median change${hz(c)} ${mu(c)}` : `Median return${hz(c)} %`),
    help: (c) => ({ does: isM(c) ? `Median ${chgOf(c)} from ${fromTxt(c)}.` : `Median close-to-close forward return from ${fromTxt(c)}.`, read: "Less swayed by one huge outcome than the average." }) },
  { key: "std", unit: "%", header: (c) => (isM(c) ? `Std dev ${mu(c)}` : "Std dev %"),
    help: (c) => ({ does: isM(c) ? `Standard deviation of the ${chgOf(c)}: the typical spread of outcomes.` : "Standard deviation of the forward returns: the typical spread of outcomes." }) },
  { key: "pUp", unit: "%", header: (c) => (isM(c) ? `% ${upV(c)}${hz(c)}` : G.pctUp(c.h)),
    help: (c) => (isM(c)
      ? { does: `Share of events after which ${c.metric} ${upV(c)} (its change was above zero)${c.h ? ` over ${c.h}` : ""}.`, read: "Counts rises in the metric whatever the trigger's direction." }
      : GH.pctUp(c.h)) },
  { key: "winLoss", unit: "x", header: "Avg win ÷ avg loss",
    help: { does: "|average of the up outcomes| ÷ |average of the down outcomes|.", read: "Above 1 = the wins were bigger than the losses." } },
  { key: "p25p75", unit: "%", header: (c) => `25th / 75th pct ${isM(c) ? mu(c) : "%"}`,
    help: (c) => ({ does: `25th and 75th percentile of the ${isM(c) ? chgOf(c) : "forward returns"}: the middle half of outcomes.` }) },
  { key: "minMax", unit: "%", header: (c) => `Min / max ${isM(c) ? mu(c) : "%"}`,
    help: (c) => ({ does: isM(c) ? `Smallest and largest ${chgOf(c)} in the sample.` : "Worst and best forward return in the sample." }) },
  // Baselines: always say which baseline.
  { key: "anyDayMean", unit: "%", header: (c) => `Any-day avg ${isM(c) ? mu(c) : "%"}`,
    help: (c) => ({ does: isM(c)
      ? `Average ${chgOf(c)} over the same horizon starting from EVERY bar, event or not (the unconditional baseline).`
      : "Average forward return over the same horizon starting from EVERY bar, event or not (the unconditional baseline)." }) },
  { key: "anyDayPUp", unit: "%", header: (c) => (isM(c) ? `Any-day % ${upV(c)}` : "Any-day % up"),
    help: (c) => (isM(c)
      ? { does: `Share of ALL bars (event or not) after which ${c.metric} ${upV(c)} over the same horizon.`, read: `Compare with % ${upV(c)}: the gap is what the event adds.` }
      : { does: "Share of ALL bars (event or not) followed by a positive return over the same horizon.", read: "Compare with % up: the gap is what the event adds." }) },
  { key: "anyDayMedian", unit: "%", header: (c) => (isM(c) ? `Any-day median ${mu(c)}` : "Any-day median %"),
    help: (c) => (isM(c)
      ? { does: `Median ${chgOf(c)} over the same span starting from every trading day of the name (the unconditional baseline).` }
      : { does: "Median forward return over the same horizon starting from every trading day of the name." }) },
  { key: "allPrintsMedian", unit: "%", header: (c) => (isM(c) ? `All-prints median ${mu(c)}` : "All-prints median %"),
    help: (c) => (isM(c)
      ? { does: `Median ${chgOf(c)} over the same horizon after EVERY print of the name (not just the matched ones); (n) = prints.` }
      : { does: "Median forward return over the same horizon after EVERY print of the name (not just the matched ones); (n) = prints." }) },
  { key: "vsAnyDay", unit: "pp", header: (c) => `${G.vsBaseline("any day", c.h)} (${du(c)})`,
    help: (c) => ({ ...GH.vsNormal("all bars (average)", c.h), does: `Event average − any-day average${c.h ? ` (${c.h})` : ""}, in ${du(c) === "pp" ? "percentage points" : du(c) === "bp" ? "basis points" : du(c)}.` }) },
  { key: "vsAllPrints", unit: "pp", header: (c) => `${G.vsBaseline("all prints", c.h)} (${du(c)})`,
    help: (c) => ({ does: `Matched-prints median − all-prints median${c.h ? ` (${c.h})` : ""}, in ${du(c) === "pp" ? "percentage points" : du(c) === "bp" ? "basis points" : du(c)}.`, read: "Positive = prints like this one did better than a typical print." }) },
  { key: "median_vsAll", unit: "%", header: (c) => `Median${hz(c)} % (vs all)`,
    help: (c) => ({ does: `Median forward log-% return over ${c.h ?? "the horizon"} from dates in this state.`,
      read: "In brackets: the same median minus the median over ALL sample dates (the unconditional baseline), in pp." }) },
  // Ratings / SI verdict backtests: Newey–West t (lib/siBacktest overlapLag).
  { key: "tStat", header: (c) => `${G.tStat}${hz(c)} (adj. for overlap)`,
    help: (c) => ({ ...GH.tStat(), does: `t‑statistic of the mean forward return${c.h ? ` over ${c.h}` : ""} (is the average really different from zero?), adjusted for overlap.`,
      read: "|t| ≥ 2 is the usual bar for 'probably not luck'.",
      note: "Dates a few bars apart share most of the same forward window, so they are not independent observations. A plain t would count them as if they were and look far more significant than it should. This t (Newey–West) widens the error band for that sharing, roughly as if only non-overlapping windows were counted. It can still run a little high, so treat values just over 2 with caution. — = fewer than 5 non-overlapping windows' worth of dates: too few to judge." }) },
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
