// Seasonal-window column catalog (docs/plain-english-headers-plan.md P1.3, §D2/D3/D6).
// ONE source for the header text, hover definition and column-filter label of the
// window stats shared by:
//   • Performance › Upcoming Windows      (pages/eventlab/PerfFamily.tsx)
//   • Seasonal Patterns › Top Bullish/Bearish (pages/eventlab/SeasonalSections.tsx,
//     filter set SEASONAL_WINDOW_COLUMNS in lib/seasonalWindows.ts)
//   • Seasonal Rank › Windows and Forecast (pages/eventlab/SeasonalRankSection.tsx)
// Entries are keyed by CONCEPT. Each surface keeps its own persisted sort/filter key
// (e.g. "median" vs "med", "starts" vs "when") and looks the concept up here.
// Pure .ts (no React): lib/seasonalWindows.ts imports it and also runs on the server.
// CSV headers are NOT driven from here (CSV policy §1.5: exports keep their headers).
import type { ColumnDef, ColHelp } from "@/lib/columns/types";
import { headerOf, filterLabelOf, helpOf } from "@/lib/columns/types";
import { G } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { COURSE_HEADER, COURSE_FILTER_LABEL, REST_HEADER, REST_FILTER_LABEL, courseHint, restHint } from "@/lib/courseColumns";

export interface SwCtx {
  /** Table side; omit for mixed tables (Upcoming Windows, Forecast). */
  side?: "bull" | "bear";
  /** Seasonal Rank's "within N days" setting (cfg.soonDays); drives the "next" column. Default 14. */
  soonDays?: number;
  /** Metric runs (docs/metric-expansion-plan.md §3.1): the change unit — "%" (price and %
   *  change, the default), "bp" / "pp" (level change of a percent metric) or "" (level change
   *  in the metric's own units). Headers carry it: "Avg window %" → "Avg window (bp)". */
  unit?: "%" | "bp" | "pp" | "";
  /** Metric runs: the metric's name and its direction words (lib/metricDirection) —
   *  e.g. P/FFO: up "Richening", down "Cheapening". Omitted = price (Bullish / Bearish). */
  metric?: string;
  words?: { up: string; down: string };
}

/** "Avg window" + the unit: "%" → "Avg window %", "bp" → "Avg window (bp)", "" → "Avg window (chg)". */
export function swUnitHeader(base: string, ctx: SwCtx = {}): string {
  const u = ctx.unit ?? "%";
  return u === "%" ? `${base} %` : `${base} (${u || "chg"})`;
}
const isMetricCtx = (ctx: SwCtx) => !!ctx.metric;
/** "return" on price, "change in <metric>" on a metric. */
const chgNoun = (ctx: SwCtx) => (isMetricCtx(ctx) ? `change in ${ctx.metric}${ctx.unit === "%" ? " (%)" : ctx.unit ? ` (${ctx.unit})` : ""}` : "return");
const upWord = (ctx: SwCtx) => (ctx.words?.up ?? "Bullish").toLowerCase();
const downWord = (ctx: SwCtx) => (ctx.words?.down ?? "Bearish").toLowerCase();

const winHelp = (ctx: SwCtx): ColHelp => isMetricCtx(ctx) ? ({
  does: ctx.side === "bull" ? `Share of the years tested in which ${ctx.metric} ROSE over the window.`
    : ctx.side === "bear" ? `Share of the years tested in which ${ctx.metric} FELL over the window.`
      : `${upWord(ctx)} windows (${ctx.metric} rises on average): share of years it rose. ${downWord(ctx)} windows: share of years it fell.`,
  read: "Side-aware, so higher is better on both sides. 50% = coin flip.",
}) : ({
  does: ctx.side === "bull" ? "Share of the years tested in which the window closed UP."
    : ctx.side === "bear" ? "Share of the years tested in which the window closed DOWN (the short's hit rate)."
      : "Bullish windows: share of years the window closed up. Bearish windows: share of years it closed down.",
  read: "Side-aware, so higher is better on both sides. 50% = coin flip.",
});

const tHelp = (ctx: SwCtx): ColHelp => ({
  does: `Average window ${chgNoun(ctx)} ÷ its standard error across the years tested.`,
  read: "|t| ≥ 2 is the usual bar; aim higher when many windows were tested (some clear 2 by chance).",
});

export type SwConcept =
  | "rank" | "yrs" | "window" | "days" | "dir" | "starts" | "now"
  | "avg" | "med" | "win" | "n" | "t" | "course" | "rest" | "count"
  // Seasonal Rank › Forecast (span stats)
  | "score" | "exp" | "raw" | "spanMed" | "spanWin" | "spanT" | "spanN" | "live" | "next";

export const SEASONAL_WINDOW_CATALOG: ColumnDef<SwCtx>[] = [
  { key: "rank", header: "Rank", help: { does: "Position by the rank-by stat (t-stat, Avg, Median or % yrs right way).", read: "Click to reverse." } },
  { key: "yrs", header: "Years of data", help: (ctx) => ({ does: isMetricCtx(ctx) ? `Years of ${ctx.metric} history for the name.` : "Years of price history for the name." }) },
  { key: "window", header: "Window", help: { does: "Calendar window, start → end (length in days).", read: "Sorts by calendar start date; the filter matches the label text." } },
  { key: "days", header: "Length (days)", unit: "days", help: { does: "Window length in calendar days." } },
  { key: "dir", header: "Direction", help: (ctx) => ({ does: isMetricCtx(ctx) ? `${ctx.words?.up ?? "Rising"} window (${ctx.metric} rises on average) or ${downWord(ctx)} (falls on average).` : "Bullish window (average return > 0) or bearish (average < 0)." }) },
  { key: "starts", header: "Starts in (days)", unit: "days", help: { does: "Calendar days until the window opens.", read: "0 or below = already started (live); ended windows stay listed for a week." } },
  { key: "now", header: (ctx) => (isMetricCtx(ctx) ? swUnitHeader("Change so far", ctx) : "Return so far %"), unit: "%", help: (ctx) => ({ does: `Live windows only: ${chgNoun(ctx)} from the window's start to the last value.`, read: "The badge says whether that is with the pattern (✓) or against it." }) },
  { key: "avg", header: (ctx) => swUnitHeader("Avg window", ctx), unit: "%", help: (ctx) => ({ does: `Average ${chgNoun(ctx)} over the window across the years tested.`, read: isMetricCtx(ctx) ? `Negative on ${downWord(ctx)} windows (the metric falls).` : "Negative on bearish windows." }) },
  { key: "med", header: (ctx) => swUnitHeader("Median window", ctx), unit: "%", help: (ctx) => ({ does: `Median year's ${chgNoun(ctx)} over the window.`, read: "Less swayed by one big year than the average." }) },
  { key: "win", header: G.pctYrsRight, filterLabel: `${G.pctYrsRight} %`, unit: "%", help: winHelp },
  { key: "n", header: "Years tested", help: { does: "Number of past years the window was measured in.", read: "Small samples are noisy." } },
  { key: "t", header: G.tStat, help: tHelp },
  { key: "course", header: COURSE_HEADER, filterLabel: COURSE_FILTER_LABEL, help: courseHint() },
  { key: "rest", header: (ctx) => (isMetricCtx(ctx) ? swUnitHeader(`${G.restOfWindow} avg`, ctx) : REST_HEADER), filterLabel: (ctx) => (isMetricCtx(ctx) ? swUnitHeader(`${G.restOfWindow} avg`, ctx) : REST_FILTER_LABEL), unit: "%", help: (ctx) => (isMetricCtx(ctx) ? { ...restHint(), note: `On ${ctx.metric}: the average ${chgNoun(ctx)} over the rest of the window.` } : restHint()) },
  { key: "count", header: "Qualifying windows", help: { does: "How many windows this name has on this side that pass the timing filter.", read: "The row shows the strongest one." } },
  // ── Forecast (next span from the as-of date) ──
  { key: "score", header: "Seasonal score", help: { does: "Shrunk t-stat of the next span's return in prior years (excess vs peers / calendar when those are on): t × √(n / (n + k)).", read: "Higher = stronger seasonal tailwind for the next span. |score| ≥ 2 is roughly the bar for one name; with many names a few clear it by chance." } },
  { key: "exp", header: (ctx) => swUnitHeader("Expected (span)", ctx), unit: "%", help: (ctx) => ({ does: `Average prior-years value of the score basis over the next span: the span's ${chgNoun(ctx)}, minus the peer mean ('vs peers') and minus that year's average span ('calendar only') when those are on.` }) },
  { key: "raw", header: (ctx) => swUnitHeader("Own avg (span)", ctx), unit: "%", help: (ctx) => ({ does: `The name's own average ${chgNoun(ctx)} over the span in prior years, before any peer or calendar adjustment.` }) },
  { key: "spanMed", header: (ctx) => swUnitHeader("Median (span)", ctx), unit: "%", help: { does: "Median prior year of the score basis over the span (excess when vs peers / calendar is on)." } },
  { key: "spanWin", header: G.pctYrsRight, filterLabel: `${G.pctYrsRight} %`, unit: "%", help: { does: "Share of prior years on the average's side (up when the average is positive, down when negative).", read: "Same side-aware rule as Seasonal Patterns." } },
  { key: "spanT", header: "t‑stat (unshrunk)", help: { does: "t‑statistic of the score basis across prior years, before shrinkage (the score is this × √(n / (n + k))).", read: "|t| ≥ 2 is the usual bar." } },
  { key: "spanN", header: "Years tested", help: { does: "Prior years with a full span behind the score.", read: "Below the min-years setting there is no score." } },
  { key: "live", header: "Live windows (net)", help: { does: "Seasonal Patterns windows open on the as-of date: +1 per bullish, −1 per bearish, netted.", read: "Hover a cell for the strongest live window." } },
  { key: "next", header: (ctx) => `Starting ≤${ctx.soonDays ?? 14}d (net)`, help: (ctx) => ({ does: `Seasonal Patterns windows that start within the next ${ctx.soonDays ?? 14} days: +1 per bullish, −1 per bearish, netted.`, note: "N is the Windows tab's 'within N days' setting (default 14)." }) },
];

const IDX: Record<string, ColumnDef<SwCtx>> = Object.fromEntries(SEASONAL_WINDOW_CATALOG.map((d) => [d.key, d]));

export const swHeader = (c: SwConcept, ctx: SwCtx = {}): string => headerOf(IDX[c], ctx);
export const swFilterLabel = (c: SwConcept, ctx: SwCtx = {}): string => filterLabelOf(IDX[c], ctx);
export const swHint = (c: SwConcept, ctx: SwCtx = {}): Hint => helpOf(IDX[c], ctx);
