// Event Lab › Earnings column catalog (docs/plain-english-headers-plan.md §D10).
// ONE set of headers + hover definitions for the Matched prints and Screen tables
// in pages/eventlab/EarningsFamily.tsx (the Playbook stats table uses
// lib/forwardStatsColumns). Keys are the persisted sort / filter keys of
// `earnings-matched` and `earnings-screen` and never change; only text does.
// CSV policy (§1.5): these tables have no CSV.
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, filterLabelOf, helpOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";

export interface EarnColCtx {
  /** Primary horizon in trading days (Screen table). */
  h: number;
  /** Surprise basis label, e.g. "Default FY1 revision +5d" (lib/earningsReaction surpriseLabel). */
  sLabel: string;
  /** Screen window = "Reports in the next N days". */
  upcoming: boolean;
  /** Metric measure (docs/metric-expansion-partial-plan.md P1): the metric whose change across the
   *  print the forward columns measure. Absent on price, so price headers are unchanged. */
  metric?: string;
  /** Change unit of the metric measure: "%" or "bp" / "pp" / "" (level change). */
  unit?: "%" | "bp" | "pp" | "";
  /** Past-tense word for a rise in the metric ("rose", "richened", "cheapened"). */
  upVerb?: string;
}

/** Metric measure? */
const isM = (c: Pick<EarnColCtx, "metric">) => c.metric != null;
/** Unit tag: "%" or "(bp)" / "(pp)" / "(units)". */
const mu = (c: Pick<EarnColCtx, "unit">) => (c.unit == null || c.unit === "%" ? "%" : `(${c.unit === "" ? "units" : c.unit})`);
/** Unit of a difference of two medians: pp on %, the level unit otherwise. */
const du = (c: Pick<EarnColCtx, "metric" | "unit">) => (isM(c) && c.unit != null && c.unit !== "%" ? c.unit || "units" : "pp");
const chgTxt = (c: Pick<EarnColCtx, "metric" | "unit">) => `change in ${c.metric}${c.unit != null && c.unit !== "%" ? ` (level change, ${c.unit || "own units"})` : " (% change)"}`;
/** Note on the columns that stay on price when the measure is a metric. */
export const PRICE_ONLY_NOTE = "Price only: the reaction day, the open gap and the BMO / AMC timing are read from price (they decide which bar is the reaction bar and which prints match), whatever the Measure.";
const priceOnly = (c: EarnColCtx, h: { does: string; read?: string; note?: string }) => (isM(c) ? { ...h, note: PRICE_ONLY_NOTE } : h);

const REACTION_BAR = "the reaction bar (BMO: the report day; AMC: the next trading day)";

const DEFS: ColumnDef<EarnColCtx>[] = [
  { key: "ticker", header: "Ticker", help: { does: "The name (or A/B pair) that reported. Click the ticker to open it in Charts." } },
  { key: "name", header: "Name", help: { does: "Company name." } },
  { key: "group", header: "Group", help: { does: "The name's subsector (sector when no subsector is set): the peer group used when pooling." } },
  { key: "reportDate", header: (c) => (c.upcoming ? "Next report" : "Last report"),
    help: (c) => (c.upcoming
      ? { does: "Date of the next scheduled earnings report (FMP calendar)." }
      : { does: "Date of the latest earnings report inside the window." }) },
  { key: "matchedReportDate", header: "Report date", help: { does: "Date of this past earnings report." } },
  { key: "timing", header: "BMO / AMC",
    help: (c) => priceOnly(c, { does: "When the report came out: BMO = before the market opened, AMC = after it closed.", read: "* = timing inferred from the price action, not from the calendar." }) },
  { key: "reactionRet", unit: "%", header: "Reaction day %",
    help: (c) => priceOnly(c, { does: `Return from the close before the report to the close of ${REACTION_BAR}.`, read: "The print's verdict from the market; matching uses this." }) },
  { key: "gapRet", unit: "%", header: "Open gap %",
    help: (c) => priceOnly(c, { does: "Gap from the prior close to the reaction bar's open." }) },
  { key: "runUp10", unit: "%", header: (c) => `${c.upcoming ? "Last 10d %" : "10d before %"}${isM(c) ? " (price)" : ""}`,
    help: (c) => (c.upcoming
      ? { does: "Return over the last 10 trading days, i.e. the run-up so far into the coming report.", read: "Upcoming rows match past prints by this run-up instead of a reaction.", ...(isM(c) ? { note: "Always the PRICE run-up, whatever the Measure." } : {}) }
      : { does: "Return over the 10 trading days into the print (to the close before the reaction bar).", ...(isM(c) ? { note: "Always the PRICE run-up, whatever the Measure." } : {}) }) },
  { key: "driftSoFar", unit: "%", header: (c) => (isM(c) ? `Since print ${mu(c)}` : "Since reaction %"),
    help: (c) => (isM(c)
      ? { does: `The ${chgTxt(c)} from the close before the reaction bar to the latest bar; (Nb) = trading bars since the reaction bar.`, read: "How much of the typical post-print move has already happened." }
      : { does: "Return from the reaction close to the latest close; (Nb) = trading bars since.", read: "How much of the expected follow-through or fade has already happened." }) },
  { key: "surprise", unit: "%", header: (c) => `${c.sLabel} %`,
    help: (c) => ({ does: `The print's surprise on the chosen basis: ${c.sLabel}.`, read: "Change the basis with the Surprise controls. Hover a cell for the before / after values." }) },
  { key: "n", header: "Similar prints",
    help: { ...GH.sampleSize("past prints matched to this one (same reaction band and filters) with the horizon available"), note: "\"pool\" = topped up with peers' prints because the name's own count was below the minimum." } },
  { key: "median", unit: "%", header: (c) => (isM(c) ? `Median fwd ${c.h}d ${mu(c)}` : `Median fwd ${c.h}d %`),
    help: (c) => (isM(c)
      ? { does: `Median ${chgTxt(c)} from the close before the reaction bar to ${c.h} trading days after the reaction bar, across the similar prints.` }
      : { does: `Median return over the ${c.h} trading days after the reaction close, across the similar prints.` }) },
  { key: "pUp", unit: "%", header: (c) => (isM(c) ? `% ${c.upVerb ?? "rose"} ${c.h}d` : G.pctUp(`${c.h}d`)),
    help: (c) => (isM(c)
      ? { does: `Share of the similar prints after which ${c.metric} ${c.upVerb ?? "rose"} (its change to ${c.h} trading days after the reaction bar was above zero).`, read: "Counts rises in the metric whatever the price reaction's direction." }
      : { ...GH.pctUp(`${c.h} trading days after the reaction close`), does: `Share of the similar prints whose return ${c.h} trading days after the reaction close was positive.` }) },
  { key: "edge", unit: "pp", header: (c) => `${G.vsBaseline("all prints", `${c.h}d`)} (${du(c)})`,
    help: (c) => ({ does: `Similar-prints median − the median after EVERY print, at ${c.h}d, in ${du(c) === "pp" ? "percentage points" : du(c) === "bp" ? "basis points" : du(c)}. The baseline uses the same sample as the similar prints: the name's own prints, plus the same peers' prints when the row is pooled.`, read: "Positive = prints like this one did better than a typical print." }) },
  { key: "verdict", header: "Follow / fade",
    help: (c) => ({ does: `Follow = the similar prints kept going the reaction's way at ${c.h}d (median ≥ 1% that way and ≥ 60% of them that way); Fade = they reversed by the same test; Noise = neither, or too few prints.`,
      read: c.upcoming ? "Upcoming rows read the direction from the run-up so far; with no run-up (too little price history) the row is Noise." : undefined }) },
];

/** Matched-prints forward column `f${h}` (a metric measure: its change across the print, in its unit). */
export function fwdHead(h: number, m?: Pick<EarnColCtx, "metric" | "unit"> | null): { label: string; hint: Hint; filterLabel: string } {
  if (m && isM(m)) {
    const label = `Fwd ${h}d ${mu(m)}`;
    return { label, filterLabel: label, hint: { does: `The ${chgTxt(m)} from the close before the reaction bar to ${h} trading days after the reaction bar.`, read: "Blank when the print is too recent or the metric has no value there." } };
  }
  const label = `Fwd ${h}d %`;
  return { label, filterLabel: label, hint: { does: `Return over the ${h} trading days after the reaction close.`, read: "Blank when the print is too recent." } };
}

export const EARN_COLS = catalogIndex(DEFS);

/** Header text, filter label and hover hint for one Earnings column. */
export function earnHead(key: string, ctx: EarnColCtx): { label: string; filterLabel: string; hint: Hint; hintId: string } {
  const def = EARN_COLS[key];
  if (!def) throw new Error(`earningsColumns: unknown key ${key}`);
  return { label: headerOf(def, ctx), filterLabel: filterLabelOf(def, ctx), hint: helpOf(def, ctx), hintId: `col-earn-${key}` };
}
