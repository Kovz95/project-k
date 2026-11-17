// Event Lab › Drivers column catalog (docs/plain-english-headers-plan.md §D11).
// ONE set of headers, filter labels and hover definitions for the main KPI table
// and the per-print observations table in pages/eventlab/DriversFamily.tsx.
// Keys are the persisted sort / filter keys of `drivers-rows` and never change.
// ⚠ The t-stat column SORTS on `abst` (|t|) but FILTERS on the signed `t`
// (plan §4 item 6): both keys stay exactly as they are.
// CSV policy (§1.5): this table has no CSV.
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, filterLabelOf, helpOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";

export interface DriversColCtx {
  /** What the reaction (y) is, e.g. "Reaction day", "+20d excess vs SPY". */
  y: string;
  /** Group view: the names are pooled after a within-name z of each KPI. */
  pooled: boolean;
  /** Y measured on a metric (docs/metric-expansion-partial-plan.md P2): the metric whose change
   *  across the print is y. Absent on price, so price headers are unchanged. */
  metric?: string;
  /** Change unit of y on a metric: "%" or "bp" / "pp" / "" (level change). */
  unit?: "%" | "bp" | "pp" | "";
}

/** Y on a metric? */
const isM = (c: Pick<DriversColCtx, "metric">) => c.metric != null;
/** Unit tag of y on a metric: "(%)" / "(bp)" / "(pp)" / "(units)". */
const mu = (c: Pick<DriversColCtx, "unit">) => `(${c.unit == null || c.unit === "%" ? "%" : c.unit === "" ? "units" : c.unit})`;
const unitWord = (c: Pick<DriversColCtx, "unit">) => (c.unit == null || c.unit === "%" ? "% change" : c.unit === "bp" ? "basis points" : c.unit === "pp" ? "percentage points" : "the metric's own units");
const yTxt = (c: DriversColCtx) => (isM(c) ? `the ${c.y} (${unitWord(c)})` : `the ${c.y} return`);

const DEFS: ColumnDef<DriversColCtx>[] = [
  { key: "label", header: "KPI", help: { does: "The reported KPI (from the uploaded fundamentals, through the concept map)." } },
  { key: "group", header: "Group", help: { does: "The KPI's category in the concept map (e.g. operations, balance sheet, per-share)." } },
  { key: "measure", header: "Measure",
    help: { does: "How the KPI's reading at each print is taken: the level, the QoQ change, the YoY change, the YoY acceleration (change in the YoY change) or vs the Street." } },
  { key: "names", header: "Names pooled", help: { does: "Companies whose prints are pooled into this row (each KPI z-scored within its own company first). Expand the row for each name's own fit." } },
  { key: "n", header: "Prints",
    help: (c) => ({ ...GH.sampleSize(`prints in the fit (each with a KPI reading and ${yTxt(c)})`), note: "\"thin\" = fewer prints than the reliability floor." }) },
  { key: "sign", header: "Direction",
    help: { does: "▲ = a higher reading went with a higher reaction; ▼ = a higher reading went with a lower reaction (the sign of the slope)." } },
  { key: "slope", unit: "%", header: (c) => (isM(c) ? `Re-rate per +1σ ${mu(c)}` : "Reaction per +1σ %"),
    help: (c) => ({ does: `Change in ${yTxt(c)}, in ${isM(c) ? unitWord(c) : "%"}, for a reading one standard deviation higher (the regression slope scaled to 1σ of the KPI${c.pooled ? "; pooled rows use the within-name z, so 1σ is each name's own" : ""}).` }) },
  { key: "r", header: "Correlation", help: (c) => ({ does: `Pearson correlation between the KPI reading and ${yTxt(c)} across the prints.`, read: "−1 to +1; 0 = no straight-line relation." }) },
  { key: "r2", header: "R²", help: { does: "Share of the variation in the reaction that the KPI reading explains in a straight-line fit (0–1).", read: "Square of the correlation." } },
  { key: "t", header: `${G.tStat} (by |t|)`, filterLabel: `${G.tStat} (signed)`,
    help: { does: "Regression t-statistic of the slope (signed with the direction). The column sorts by |t|; the filter works on the signed value.",
      read: "|t| ≥ 2 is the usual bar, but with many rows about 5% reach |t| ≥ 2 by chance (the note above the table counts how many to expect)." } },
  { key: "abst", header: `${G.tStat} (absolute)`, help: { does: "|t| of the slope: the strength of the fit regardless of direction. The t-stat column sorts by this." } },
  { key: "rho", header: "Rank correlation",
    help: (c) => ({ does: `Spearman rank correlation between the KPI reading and ${yTxt(c)}.`, read: "Like Correlation but on ranks, so one extreme print can't dominate it." }) },
  { key: "hit", unit: "%", header: "% same direction",
    help: (c) => ({ does: isM(c)
        ? `Share of prints where an above-median reading went with a rise in ${c.metric} (${c.y}) and a below-median reading with a fall (ties skipped).`
        : `Share of prints where an above-median reading went with a positive ${c.y} return and a below-median reading with a negative one (ties skipped).`,
      read: "50% = coin flip. It assumes higher reading = better, so for a ▼ driver a LOW value is the consistent one." }) },
  { key: "partialR", header: "Corr ex-headline surprise",
    help: { does: "Correlation of the KPI with the reaction after the headline surprise (FFO/share vs Street, else EPS) is regressed out of both.",
      read: "Answers: does this KPI move the stock beyond the headline beat or miss? Needs ≥ 8 prints with a surprise." } },
  { key: "latestX", header: "Latest reading",
    help: (c) => (c.pooled
      ? { does: "The most recent print across the pooled names: its raw KPI reading in the measure's units, and its fiscal period (hover the cell for the ticker).", read: "The pooled fit itself uses the within-name z (next column), not this raw value." }
      : { does: "The latest print's KPI reading in the measure's units, and its fiscal period." }) },
  { key: "latestZ", header: "Latest vs history (z)",
    help: (c) => (c.pooled
      ? { does: "How unusual the latest reading is for its own company: standard deviations from that company's mean reading (the within-name z the pooled fit uses).", read: "|z| ≥ 2 = an unusually high or low reading." }
      : { does: "How unusual the latest reading is: standard deviations from the mean of the readings in the fit.", read: "|z| ≥ 2 = an unusually high or low reading." }) },
  { key: "implied", unit: "%", header: (c) => (isM(c) ? `Implied re-rate ${mu(c)}` : "Implied reaction %"),
    help: (c) => (isM(c)
      ? { does: `The fitted ${c.y}, in ${unitWord(c)}, for the latest print's reading alone (a + b·reading from the regression).`, read: `What this KPI by itself said ${c.metric} should have done across the print.` }
      : { does: `The fitted ${c.y} return for the latest print's reading alone (a + b·reading from the regression).`, read: "What this KPI by itself said the stock should have done." }) },
];

export const DRIVERS_COLS = catalogIndex(DEFS);

/** Header text, filter label and hover hint for one Drivers main-table column. */
export function driversHead(key: string, ctx: DriversColCtx): { label: string; filterLabel: string; hint: Hint; hintId: string } {
  const def = DRIVERS_COLS[key];
  if (!def) throw new Error(`driversColumns: unknown key ${key}`);
  return { label: headerOf(def, ctx), filterLabel: filterLabelOf(def, ctx), hint: helpOf(def, ctx), hintId: `col-drivers-${key}` };
}

/** Observations (per-print) table headers in the detail panel. */
export function driversObsHeads(unit: string, y: string, pooled: boolean, m?: Pick<DriversColCtx, "metric" | "unit"> | null): Record<"ticker" | "print" | "x" | "z" | "y" | "resid", { label: string; hint: Hint }> {
  const base = driversObsHeadsPrice(unit, y, pooled);
  if (!m || !isM(m)) return base;
  return {
    ...base,
    y: { label: `Re-rate ${mu(m)}`, hint: { does: `The ${y} of this print, in ${unitWord(m)}.` } },
    resid: { label: `Unexplained ${mu(m)}`, hint: { does: `The ${m.metric} change minus what the fitted line implied for this reading (the residual), in ${unitWord(m)}.`, read: "Large = the metric moved for reasons other than this KPI." } },
  };
}

function driversObsHeadsPrice(unit: string, y: string, pooled: boolean): Record<"ticker" | "print" | "x" | "z" | "y" | "resid", { label: string; hint: Hint }> {
  return {
    ticker: { label: "Ticker", hint: { does: "The company of this print (pooled rows)." } },
    print: { label: "Print", hint: { does: "Fiscal period of the print and its report date." } },
    x: { label: `KPI reading (${unit})`, hint: { does: `The raw KPI reading at this print, in ${unit}.`, ...(pooled ? { read: "The pooled fit uses the within-name z in the next column, not this raw value." } : {}) } },
    z: { label: "Reading z", hint: { does: "The reading in standard deviations from its company's own mean (within-name z). The pooled regression uses this value." } },
    y: { label: "Reaction %", hint: { does: `The ${y} return of this print, in %.` } },
    resid: { label: "Unexplained %", hint: { does: "Reaction minus what the fitted line implied for this reading (the residual), in %.", read: "Large = the print moved for reasons other than this KPI." } },
  };
}
