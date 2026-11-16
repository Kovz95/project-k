// Performance main-grid column catalog (docs/plain-english-headers-plan.md §D1).
// ONE source for the header text, hover definition and column-filter label of the
// Periods / Quarterly / Monthly / Event Returns grid in pages/eventlab/PerfFamily.tsx.
// The header names the statistic picked in the view's toggle (high / low, avg /
// median / % yrs up / vs subind …), so the table reads on its own.
//
// SAFETY (§4 item 2): in PerfFamily the column KEY and the period label are the same
// string ("1W", "Jan", "Q1"). Only the display text comes from here; keys, sort and
// filter persistence and CSV headers (CSV policy §1.5) are unchanged.
//
// Metric runs (docs/metric-expansion-plan.md M2): every builder takes an optional
// PerfColCtx. Absent (price) = the exact old text. On a metric the unit follows the
// change rule ("1M %" → "1M (bp)" for a yield in level mode) and the hovers say
// "change in <metric>" instead of "return".
import type { Hint } from "@/lib/hints/types";
import { G } from "@/lib/columns/glossary";

export type PeriodStat = "end" | "max" | "min";
export type QuarterStat = "avg" | "med" | "rel" | "relMed";
export type MonthlyStat = "avg" | "med" | "win" | "rel" | "relMed" | "hit";
export type EventStat = "avg" | "median" | "winRate";

export interface PerfCol { header: string; hint: Hint }

/** Metric context (lib/metricView swCtxOf): omitted on price. */
export interface PerfColCtx {
  /** "%" (price / % change), "bp" / "pp" (level change of a percent metric), "" (own units). */
  unit?: "%" | "bp" | "pp" | "";
  metric?: string;
  /** Direction words (Rising / Falling, Cheapening / Richening). */
  words?: { up: string; down: string };
}

const isM = (c?: PerfColCtx): c is PerfColCtx & { metric: string } => !!c?.metric;
/** "1M %" on price; "1M (bp)" / "1M %" / "1M (chg)" on a metric. */
const withUnit = (base: string, c?: PerfColCtx) => {
  const u = isM(c) ? c.unit ?? "%" : "%";
  return u === "%" ? `${base} %` : `${base} (${u || "chg"})`;
};
/** Peer-relative unit: pp on price / % change, else the level unit. */
const relUnit = (c?: PerfColCtx) => {
  const u = isM(c) ? c.unit ?? "%" : "%";
  return u === "%" ? "pp" : u || "chg";
};
/** "return" on price; "change in P/FFO FY2" on a metric. */
const noun = (c?: PerfColCtx) => (isM(c) ? `change in ${c.metric}` : "return");
const closeWord = (c?: PerfColCtx) => (isM(c) ? "value" : "close");
const upWord = (c?: PerfColCtx) => (isM(c) ? "rose" : "closed positive");

const relNote = (c?: PerfColCtx) => isM(c)
  ? `Peer mean = the same period's average change in ${c.metric} across the name's subindustry peers (the name itself excluded; needs 2+ peers). In ${relUnit(c) === "pp" ? "percentage points" : relUnit(c)}.`
  : "Peer mean = the same period's average across the name's subindustry peers (the name itself excluded; needs 2+ peers). In percentage points.";

// ── Periods ──────────────────────────────────────────────────────────────────
/** `label` = "1W" … "12M", or null for the custom range. */
export function periodCol(label: string | null, stat: PeriodStat, c?: PerfColCtx): PerfCol {
  const name = label ?? "Custom range";
  const span = label ? `the trailing ${label}` : "the custom range (start date → end date)";
  if (stat === "max") return {
    header: withUnit(`${name} high`, c),
    hint: isM(c)
      ? { does: `Highest ${c.metric} reached during ${span}, as a change from its value at the start.`, read: "Did it touch +X at some point, even if it came back? Always ≥ the period's end change." }
      : { does: `Highest close reached during ${span}, vs the close at its start.`, read: "Did it touch +X% at some point, even if it faded later? Always ≥ the period's end return." },
  };
  if (stat === "min") return {
    header: withUnit(`${name} low`, c),
    hint: isM(c)
      ? { does: `Lowest ${c.metric} reached during ${span}, as a change from its value at the start.`, read: "The deepest fall from the start of the period. Always ≤ the period's end change." }
      : { does: `Lowest close reached during ${span}, vs the close at its start.`, read: "The worst drawdown from the start of the period. Always ≤ the period's end return." },
  };
  return {
    header: withUnit(name, c),
    hint: { does: label ? `${isM(c) ? `Change in ${c.metric}` : "Return"} over the trailing ${label}, to the last ${closeWord(c)}.` : `${isM(c) ? `Change in ${c.metric}` : "Return"} from the custom start date to the custom end date.` },
  };
}

// ── Quarterly ────────────────────────────────────────────────────────────────
export function quarterCol(q: string, stat: QuarterStat, c?: PerfColCtx): PerfCol {
  switch (stat) {
    case "med": return { header: withUnit(`${q} median`, c), hint: { does: `Median year's ${noun(c)} in calendar ${q}.`, read: "The typical year, not dragged around by one huge quarter." } };
    case "rel": return { header: `${q} vs subind (${relUnit(c)})`, hint: { does: `Average ${q} ${noun(c)} minus the same quarter's subindustry peer mean, across years.`, read: isM(c) ? `Above 0 = ${c.metric} tends to rise more than its peers' in this quarter.` : "Above 0 = the name tends to beat its peers in this quarter (the seasonal alpha a long/short captures).", note: relNote(c) } };
    case "relMed": return { header: `${q} median yr vs subind (${relUnit(c)})`, hint: { does: `Median year of (${q} ${noun(c)} minus that quarter's subindustry peer mean).`, read: "The typical year's seasonal alpha, not swayed by one outlier year.", note: relNote(c) } };
    default: return { header: withUnit(`${q} avg`, c), hint: { does: `Average ${noun(c)} in calendar ${q} across the years of data.` } };
  }
}

// ── Monthly ──────────────────────────────────────────────────────────────────
/** "+3%" on price / % change; "+25bp" / "+0.5pp" / "+2" on a level metric. */
export function touchLabel(touch: string | number, c?: PerfColCtx): string {
  const u = isM(c) ? c.unit ?? "%" : "%";
  return u === "%" ? `+${touch}%` : u === "bp" ? `+${touch}bp` : u === "pp" ? `+${touch}pp` : `+${touch}`;
}
/** `touchPct` = the "% yrs touched +X" threshold (Hit stat), in the view's unit. */
export function monthCol(m: string, stat: MonthlyStat, touchPct: string | number, c?: PerfColCtx): PerfCol {
  switch (stat) {
    case "med": return { header: withUnit(`${m} median`, c), hint: { does: `Median year's ${noun(c)} in ${m}.`, read: "The typical year, not dragged around by one huge month." } };
    case "win": return { header: `${m} % yrs up`, hint: { does: isM(c) ? `Share of years in which ${c.metric} rose over ${m}.` : `Share of years in which ${m} ${upWord(c)}.`, read: "Consistency check on the average. 50% = coin flip." } };
    case "rel": return { header: `${m} vs subind (${relUnit(c)})`, hint: { does: `Average ${m} ${noun(c)} minus the same month's subindustry peer mean, across years.`, read: isM(c) ? `Above 0 = ${c.metric} tends to rise more than its peers' in this month.` : "Above 0 = the name tends to beat its peers in this month.", note: relNote(c) } };
    case "relMed": return { header: `${m} median yr vs subind (${relUnit(c)})`, hint: { does: `Median year of (${m} ${noun(c)} minus that month's subindustry peer mean).`, read: "The typical year's seasonal alpha, not swayed by one outlier year.", note: relNote(c) } };
    case "hit": return {
      header: `${m} % yrs touched ${touchLabel(touchPct, c)}`,
      hint: isM(c)
        ? { does: `Share of years in which ${c.metric} touched ${touchLabel(touchPct, c)} above its prior month-end value at ANY point during ${m}.`, read: "Path-based: touching the threshold counts even if the month ended lower. Set the threshold in the box next to the toggle (in the view's unit)." }
        : { does: `Share of years in which ${m} touched +${touchPct}% at ANY point during the month, vs the prior month-end close.`, read: "Path-based: touching the threshold counts even if the month ended lower. Set the threshold in the box next to the toggle." },
    };
    default: return { header: withUnit(`${m} avg`, c), hint: { does: `Average ${noun(c)} in ${m} across the years of data.` } };
  }
}

export const YEARS_COL: PerfCol = { header: "Years of data", hint: { does: "Years of price history behind the monthly stats.", read: "Small samples are noisy." } };
export const LAST_CLOSE_COL: PerfCol = { header: "Last close", hint: { does: "Latest closing price." } };
export const EVENTS_COL: PerfCol = { header: "Events", hint: { does: "Number of past events of the selected type behind the window stats.", read: "Small samples are noisy." } };
/** Metric-aware variants of the static columns (price = the constants above). */
export const yearsCol = (c?: PerfColCtx): PerfCol => (isM(c) ? { header: YEARS_COL.header, hint: { does: `Years of ${c.metric} history behind the monthly stats.`, read: "Small samples are noisy." } } : YEARS_COL);
export const lastCloseCol = (c?: PerfColCtx): PerfCol => (isM(c) ? { header: "Last value", hint: { does: `Latest value of ${c.metric}.` } } : LAST_CLOSE_COL);

// ── Event Returns ────────────────────────────────────────────────────────────
/** `w` = window in trading days: negative = before the event, positive = after.
 *  `wlabel` = EVENT_WINDOW_LABELS[w] ("-1M", "+1D"). */
export function eventCol(wlabel: string, w: number, stat: EventStat, c?: PerfColCtx): PerfCol {
  const span = wlabel.replace(/^[+-]/, "");
  const side = w < 0 ? "before" : "after";
  const range = w < 0 ? `from ${span} before the event to the event` : `from the event to ${span} after it`;
  if (stat === "winRate") return {
    header: `${G.pctUp(`${span} ${side}`)}`,
    hint: { does: isM(c) ? `Share of events in which ${c.metric} rose ${range}.` : `Share of events with a positive return ${range}.`, read: "50% = coin flip." },
  };
  const word = stat === "median" ? "Median" : "Avg";
  return {
    header: withUnit(`${word} ${span} ${side}`, c),
    hint: { does: `${stat === "median" ? "Median" : "Average"} ${noun(c)} ${range}, across events.`, read: w < 0 ? "The run-up into the event (past → event)." : "The reaction after the event." },
  };
}

export const PATH_COL_HEADER = "Path";
export function pathColHint(view: "periods" | "seasonality" | "monthly" | "events", c?: PerfColCtx): Hint {
  const what = isM(c) ? `${c.metric} path (as a change${c.unit && c.unit !== "%" ? ` in ${c.unit}` : c.unit === "" ? " in its own units" : " %"})` : "Price path";
  return {
    does: view === "periods" ? `${what} over the last 12 months (or the custom range); ticks mark where 1W / 1M / 3M / 6M start.`
      : view === "seasonality" ? `The average year, quarter by quarter (each quarter's average path, ${isM(c) && c.unit !== "%" ? "added up" : "chained"}).`
        : view === "monthly" ? `The average year, month by month (each month's average path, ${isM(c) && c.unit !== "%" ? "added up" : "chained"}).`
          : "Average path around the event (−1M … +3M, day 0 marked).",
    read: view === "periods" ? "Click for a period's path." : view === "events" ? "Click for every event's path." : `Click a ${view === "monthly" ? "month" : "quarter"} cell for every year's path.`,
  };
}
