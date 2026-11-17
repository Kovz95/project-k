// Event Study column catalog (docs/plain-english-headers-plan.md §D8, P3).
// Headers + hover definitions for every Event Study table EXCEPT the forward-stats
// table (that one uses lib/forwardStatsColumns.ts):
//   • Event log (single / pairs) and the nested per-ticker event log
//   • Cross-sectional aggregate
//   • Per-ticker (per-pair) ranked results
//   • Move Inspector › std dev → % move table
//   • Biggest moves today
// `key` = the persisted sort / column-filter key (study-events, study-pairs-events,
// study-cross-events, study-cross, study-moves, studyfamily-moves): never change it.
// Horizons count BARS of the run's frequency, so labels use the bar unit
// ("21d" / "4w" / "3mo"). CSV headers are not driven from here (CSV policy §1.5).
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, headerOf, helpOf, filterLabelOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";

export interface StudyColCtx {
  /** Bar unit of the run ("d" / "w" / "mo"). */
  unit?: string;
  /** Horizon in bars (event-log forward column, per-ticker rank horizon). */
  h?: number;
  /** What one cross row is: "ticker" or "pair". */
  crossUnit?: "ticker" | "pair";
  /** σ basis text for the Move Inspector / Biggest moves ("rolling 60d", "full history"). */
  basis?: string;
  /** Std-dev multiple for the Move Inspector threshold columns. */
  k?: number;
  /** Metric outcome (docs/metric-expansion-plan.md M4): the metric whose forward CHANGE the
   *  forward columns show. Absent on price, so every price header is unchanged. */
  metric?: string;
  /** Change unit of the metric outcome: "%" or "bp" / "pp" / "" (level change). */
  mUnit?: "%" | "bp" | "pp" | "";
  /** Past-tense word for a rise in the metric ("rose", "richened", "cheapened"). */
  upVerb?: string;
}

const hz = (c: StudyColCtx) => (c.h != null ? `${c.h}${c.unit ?? "d"}` : "");
const noun = (c: StudyColCtx) => (c.crossUnit === "pair" ? "pair" : "name");
const Noun = (c: StudyColCtx) => (c.crossUnit === "pair" ? "Pairs" : "Names");
const basis = (c: StudyColCtx) => c.basis ?? "the chosen σ basis";
const isM = (c: StudyColCtx) => c.metric != null;
/** Value unit tag: "%" on price / % outcomes, "(bp)" / "(pp)" / "(units)" in level mode. */
const mu = (c: StudyColCtx) => (!isM(c) || c.mUnit == null || c.mUnit === "%" ? "%" : `(${c.mUnit || "units"})`);
/** Unit of a difference of averages: pp, or the level unit. */
const du = (c: StudyColCtx) => (isM(c) && c.mUnit != null && c.mUnit !== "%" ? c.mUnit || "units" : "pp");
const duWords = (c: StudyColCtx) => (du(c) === "pp" ? "percentage points" : du(c) === "bp" ? "basis points" : du(c));
const upV = (c: StudyColCtx) => c.upVerb ?? "rose";
const what = (c: StudyColCtx) => (isM(c) ? `change in ${c.metric}` : "return");

const DEFS: ColumnDef<StudyColCtx>[] = [
  // ── Event logs ────────────────────────────────────────────────────────────
  { key: "date", header: "Date", help: { does: "Date of the event bar (the bar the trigger fired on)." } },
  { key: "trigger", header: "Trigger reading",
    help: { does: "The first condition's value on the event bar.", read: "σ-move, gap and calendar triggers show that bar's % move; other triggers show the indicator or level reading." } },
  { key: "fwd", unit: "%", header: (c) => `Fwd ${hz(c)} ${mu(c)}`,
    help: (c) => ({ does: isM(c)
      ? `Change in ${c.metric} from the event bar to ${c.h ?? "N"} bar${c.h === 1 ? "" : "s"} later (${c.unit === "mo" ? "monthly" : c.unit === "w" ? "weekly" : "daily"} bars), ${mu(c) === "%" ? "in %" : `as a level change in ${c.mUnit || "the metric's own units"}`}.`
      : `Close-to-close return from the event bar to ${c.h ?? "N"} bar${c.h === 1 ? "" : "s"} later (${c.unit === "mo" ? "monthly" : c.unit === "w" ? "weekly" : "daily"} bars).`, read: "Blank when the forward window runs past the last bar." }) },

  // ── Cross-sectional aggregate (rows = horizons) ───────────────────────────
  { key: "agg-horizon", header: "Horizon", help: { does: "How far ahead the forward return is measured from the event bar, in bars of the run's frequency." } },
  { key: "agg-names", header: (c) => `${Noun(c)} with events`,
    help: (c) => ({ does: `${Noun(c)} in the run with at least one event. Every column to the right averages over these ${noun(c)}s.` }) },
  { key: "agg-avgMean", unit: "%", header: (c) => `Avg of ${noun(c)} means ${mu(c)}`,
    help: (c) => ({ does: `Each ${noun(c)}'s average forward ${what(c)} after its events, then averaged across ${noun(c)}s (each ${noun(c)} weighs the same, however many events it had).` }) },
  { key: "agg-medMean", unit: "%", header: (c) => `Median ${noun(c)} mean ${mu(c)}`,
    help: (c) => ({ does: isM(c) ? `Median of the ${noun(c)}s' average forward changes in ${c.metric}.` : `Median of the ${noun(c)}s' average forward returns.`, read: `Less swayed by one ${noun(c)} with a huge result than the average.` }) },
  { key: "agg-avgPUp", unit: "%", header: (c) => (isM(c) ? `Avg % ${upV(c)}` : `Avg ${G.pctUp()}`),
    help: (c) => (isM(c)
      ? { does: `Each ${noun(c)}'s share of events after which ${c.metric} ${upV(c)}, averaged across ${noun(c)}s.` }
      : { ...GH.pctUp(), does: `Each ${noun(c)}'s share of events followed by a positive return, averaged across ${noun(c)}s.` }) },
  { key: "agg-avgVsAnyDay", unit: "pp", header: (c) => `Avg ${G.vsBaseline("any day")} (${du(c)})`,
    help: (c) => ({ does: `Per ${noun(c)}: event average − any-day average (every bar, event or not); then averaged across ${noun(c)}s. In ${duWords(c)}.`, read: "Positive = events beat a random day on average." }) },
  { key: "agg-pctBeating", unit: "%", header: (c) => `% ${noun(c)}s beating any day`,
    help: (c) => ({ does: `Share of ${noun(c)}s whose event average beat their own any-day average at this horizon.`, read: "Breadth: 50% = coin flip across the universe." }) },

  // ── Per-ticker ranked results (all at the rank horizon) ───────────────────
  { key: "ticker", header: "Ticker", help: (c) => ({ does: c.crossUnit === "pair" ? "The pair (A/B ratio). Click a row's arrow to see its events." : "Ticker. Click a row's arrow to see its events." }) },
  { key: "name", header: "Name", help: { does: "Company name." } },
  { key: "events", header: "Events", help: (c) => GH.sampleSize(`events for this ${noun(c)} in the run (all horizons)`) },
  { key: "mean", unit: "%", header: (c) => `Avg fwd ${hz(c)} ${mu(c)}`,
    help: (c) => ({ does: isM(c) ? `Average change in ${c.metric} over ${hz(c) || "the rank horizon"} after this ${noun(c)}'s events.` : `Average close-to-close return over ${hz(c) || "the rank horizon"} after this ${noun(c)}'s events.`, note: "Change the horizon with Rank horizon above the table." }) },
  { key: "median", unit: "%", header: (c) => `Median fwd ${hz(c)} ${mu(c)}`,
    help: (c) => ({ does: isM(c) ? `Median change in ${c.metric} over ${hz(c) || "the rank horizon"} after this ${noun(c)}'s events.` : `Median close-to-close return over ${hz(c) || "the rank horizon"} after this ${noun(c)}'s events.` }) },
  { key: "pUp", unit: "%", header: (c) => (isM(c) ? `% ${upV(c)}${hz(c) ? ` ${hz(c)}` : ""}` : G.pctUp(hz(c) || undefined)),
    help: (c) => (isM(c) ? { does: `Share of this ${noun(c)}'s events after which ${c.metric} ${upV(c)} over ${hz(c) || "the rank horizon"}.` } : GH.pctUp(hz(c) || undefined)) },
  { key: "baseMean", unit: "%", header: (c) => `Any-day avg ${hz(c)} ${mu(c)}`,
    help: (c) => ({ does: `Average ${hz(c) || "rank-horizon"} forward ${what(c)} starting from EVERY bar of this ${noun(c)}, event or not (the unconditional baseline).` }) },
  { key: "edge", unit: "pp", header: (c) => `${G.vsBaseline("any day", hz(c) || undefined)} (${du(c)})`,
    help: (c) => ({ ...GH.vsNormal("all bars (average)", hz(c) || undefined), does: `Avg fwd ${hz(c)} − any-day avg ${hz(c)}, in ${duWords(c)}.` }) },

  // ── Move Inspector › std dev → % move ────────────────────────────────────
  { key: "sig-dir", header: "Move size",
    help: (c) => ({ does: `Daily % moves that equal the name's average daily move ± k × its std dev of daily moves (${basis(c)}).`, read: "Up row = avg + k std dev; Down row = avg − k std dev." }) },
  { key: "sig-k", unit: "%", header: (c) => `Moves ≥ ${c.k ?? "k"} std dev`,
    help: (c) => ({ does: `The daily % move at which a move counts as ${c.k ?? "k"} std dev for this name: avg daily move ± ${c.k ?? "k"} × std dev (${basis(c)}).`, read: "A close beyond this % (up or down) is at least that big a move." }) },

  // ── Biggest moves today ───────────────────────────────────────────────────
  { key: "mv-ticker", header: "Ticker", help: { does: "Ticker. Click a row to open it." } },
  { key: "mv-name", header: "Name", help: { does: "Company name." } },
  { key: "mv-date", header: "Date", help: { does: "Date of the name's latest close." } },
  { key: "pct", unit: "%", header: "Move %", help: { does: "Latest close vs the previous close, in %." } },
  { key: "sigma", unit: "σ", header: "Move in σ",
    help: (c) => ({ does: `(Today's % move − the name's average daily move) ÷ its std dev of daily moves (${basis(c)}). Signed.`, read: "Below 1 normal, 2+ big, 3+ extreme." }) },
  { key: "pctile", unit: "%", header: "Size rank %",
    help: { does: "Share of the name's daily moves (whole history) that were smaller than today's, by absolute size.", read: "99% = only 1% of days moved more." } },
  { key: "freq", header: "How often (1 in…)", filterLabel: "How often (1 in N days)",
    help: { does: "How often a daily move at least this big (either direction) has happened in the name's history: 1 in N days, months (21 trading days) or years (252)." } },
  { key: "gap", unit: "%", header: "Open gap %", help: { does: "Latest open vs the previous close, in %." } },
  { key: "gapSigma", unit: "σ", header: "Open gap in σ",
    help: (c) => ({ does: `(Gap % − average daily move) ÷ std dev of daily close-to-close moves (${basis(c)}). Signed.`, note: "Scaled by close-to-close vol, not by the name's typical gap." }) },
];

export const STUDY_COLS = catalogIndex(DEFS);

/** Header text, hover hint and data-col key for one Event Study column. */
export function studyHead(key: string, ctx: StudyColCtx = {}): { label: string; hint: Hint; col: string } {
  const def = STUDY_COLS[key];
  if (!def) throw new Error(`studyColumns: unknown key ${key}`);
  return { label: headerOf(def, ctx), hint: helpOf(def, ctx), col: key };
}

/** Column-filter label for one Event Study column. */
export function studyFilterLabel(key: string, ctx: StudyColCtx = {}): string {
  const def = STUDY_COLS[key];
  return def ? filterLabelOf(def, ctx) : key;
}
