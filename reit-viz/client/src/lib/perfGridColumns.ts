// Performance main-grid column catalog (docs/plain-english-headers-plan.md §D1).
// ONE source for the header text, hover definition and column-filter label of the
// Periods / Quarterly / Monthly / Event Returns grid in pages/eventlab/PerfFamily.tsx.
// The header names the statistic picked in the view's toggle (high / low, avg /
// median / % yrs up / vs subind …), so the table reads on its own.
//
// SAFETY (§4 item 2): in PerfFamily the column KEY and the period label are the same
// string ("1W", "Jan", "Q1"). Only the display text comes from here; keys, sort and
// filter persistence and CSV headers (CSV policy §1.5) are unchanged.
import type { Hint } from "@/lib/hints/types";
import { G } from "@/lib/columns/glossary";

export type PeriodStat = "end" | "max" | "min";
export type QuarterStat = "avg" | "med" | "rel" | "relMed";
export type MonthlyStat = "avg" | "med" | "win" | "rel" | "relMed" | "hit";
export type EventStat = "avg" | "median" | "winRate";

export interface PerfCol { header: string; hint: Hint }

const REL_NOTE = "Peer mean = the same period's average across the name's subindustry peers (the name itself excluded; needs 2+ peers). In percentage points.";

// ── Periods ──────────────────────────────────────────────────────────────────
/** `label` = "1W" … "12M", or null for the custom range. */
export function periodCol(label: string | null, stat: PeriodStat): PerfCol {
  const name = label ?? "Custom range";
  const span = label ? `the trailing ${label}` : "the custom range (start date → end date)";
  if (stat === "max") return {
    header: `${name} high %`,
    hint: { does: `Highest close reached during ${span}, vs the close at its start.`, read: "Did it touch +X% at some point, even if it faded later? Always ≥ the period's end return." },
  };
  if (stat === "min") return {
    header: `${name} low %`,
    hint: { does: `Lowest close reached during ${span}, vs the close at its start.`, read: "The worst drawdown from the start of the period. Always ≤ the period's end return." },
  };
  return {
    header: `${name} %`,
    hint: { does: label ? `Return over the trailing ${label}, to the last close.` : "Return from the custom start date to the custom end date." },
  };
}

// ── Quarterly ────────────────────────────────────────────────────────────────
export function quarterCol(q: string, stat: QuarterStat): PerfCol {
  switch (stat) {
    case "med": return { header: `${q} median %`, hint: { does: `Median year's return in calendar ${q}.`, read: "The typical year, not dragged around by one huge quarter." } };
    case "rel": return { header: `${q} vs subind (pp)`, hint: { does: `Average ${q} return minus the same quarter's subindustry peer mean, across years.`, read: "Above 0 = the name tends to beat its peers in this quarter (the seasonal alpha a long/short captures).", note: REL_NOTE } };
    case "relMed": return { header: `${q} median yr vs subind (pp)`, hint: { does: `Median year of (${q} return minus that quarter's subindustry peer mean).`, read: "The typical year's seasonal alpha, not swayed by one outlier year.", note: REL_NOTE } };
    default: return { header: `${q} avg %`, hint: { does: `Average return in calendar ${q} across the years of data.` } };
  }
}

// ── Monthly ──────────────────────────────────────────────────────────────────
/** `touchPct` = the "% yrs touched +X%" threshold (Hit stat). */
export function monthCol(m: string, stat: MonthlyStat, touchPct: string | number): PerfCol {
  switch (stat) {
    case "med": return { header: `${m} median %`, hint: { does: `Median year's return in ${m}.`, read: "The typical year, not dragged around by one huge month." } };
    case "win": return { header: `${m} % yrs up`, hint: { does: `Share of years in which ${m} closed positive.`, read: "Consistency check on the average. 50% = coin flip." } };
    case "rel": return { header: `${m} vs subind (pp)`, hint: { does: `Average ${m} return minus the same month's subindustry peer mean, across years.`, read: "Above 0 = the name tends to beat its peers in this month.", note: REL_NOTE } };
    case "relMed": return { header: `${m} median yr vs subind (pp)`, hint: { does: `Median year of (${m} return minus that month's subindustry peer mean).`, read: "The typical year's seasonal alpha, not swayed by one outlier year.", note: REL_NOTE } };
    case "hit": return { header: `${m} % yrs touched +${touchPct}%`, hint: { does: `Share of years in which ${m} touched +${touchPct}% at ANY point during the month, vs the prior month-end close.`, read: "Path-based: touching the threshold counts even if the month ended lower. Set the threshold in the box next to the toggle." } };
    default: return { header: `${m} avg %`, hint: { does: `Average return in ${m} across the years of data.` } };
  }
}

export const YEARS_COL: PerfCol = { header: "Years of data", hint: { does: "Years of price history behind the monthly stats.", read: "Small samples are noisy." } };
export const LAST_CLOSE_COL: PerfCol = { header: "Last close", hint: { does: "Latest closing price." } };
export const EVENTS_COL: PerfCol = { header: "Events", hint: { does: "Number of past events of the selected type behind the window stats.", read: "Small samples are noisy." } };

// ── Event Returns ────────────────────────────────────────────────────────────
/** `w` = window in trading days: negative = before the event, positive = after.
 *  `wlabel` = EVENT_WINDOW_LABELS[w] ("-1M", "+1D"). */
export function eventCol(wlabel: string, w: number, stat: EventStat): PerfCol {
  const span = wlabel.replace(/^[+-]/, "");
  const side = w < 0 ? "before" : "after";
  const range = w < 0 ? `from ${span} before the event to the event` : `from the event to ${span} after it`;
  if (stat === "winRate") return {
    header: `${G.pctUp(`${span} ${side}`)}`,
    hint: { does: `Share of events with a positive return ${range}.`, read: "50% = coin flip." },
  };
  const word = stat === "median" ? "Median" : "Avg";
  return {
    header: `${word} ${span} ${side} %`,
    hint: { does: `${stat === "median" ? "Median" : "Average"} return ${range}, across events.`, read: w < 0 ? "The run-up into the event (past → event)." : "The reaction after the event." },
  };
}

export const PATH_COL_HEADER = "Path";
export function pathColHint(view: "periods" | "seasonality" | "monthly" | "events"): Hint {
  return {
    does: view === "periods" ? "Price path over the last 12 months (or the custom range); ticks mark where 1W / 1M / 3M / 6M start."
      : view === "seasonality" ? "The average year, quarter by quarter (each quarter's average path, chained)."
        : view === "monthly" ? "The average year, month by month (each month's average path, chained)."
          : "Average path around the event (−1M … +3M, day 0 marked).",
    read: view === "periods" ? "Click for a period's path." : view === "events" ? "Click for every event's path." : `Click a ${view === "monthly" ? "month" : "quarter"} cell for every year's path.`,
  };
}
