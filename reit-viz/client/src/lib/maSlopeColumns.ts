// MA Slope Inflections column catalog (docs/plain-english-headers-plan.md §E2).
// ONE source for the headers, hover definitions and column-filter labels of the
// page's five tables: Universe Scan, Deep-dive configs, the per-side horizon
// table, the methodology shootout and the conditioners table (+ the event log).
// Keys are the persisted sort / filter keys (ma-slope-scan, ma-slope-configs,
// ma-slope-events) and never change; display-only tables use stable ids.
// CSV policy §1.5: exports are not driven from here.
import type { ColumnDef } from "@/lib/columns/types";
import { catalogIndex, filterLabelOf, headerOf, helpOf } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";

export interface MsCtx {
  /** Primary horizon label ("1M"), or the row horizon for the event-log columns. */
  h: string;
  /** Holdout split on (ranking stats then use the train window only). */
  holdout?: boolean;
  /** Metric runs (docs/metric-expansion-plan.md §3.12): the metric the slope turns read. Every
   *  hover then says the returns are still on price. Absent = price (text unchanged). */
  on?: string;
}

/** "Slope turns on P/FFO FY2 · returns on price" — the metric-run caption and hover note. */
export const slopeOnText = (metric: string) => `Slope turns on ${metric} · returns on price`;

const trainNote = (c: MsCtx) => (c.holdout ? " Uses the train window only (holdout is on)." : "");
/** Window every ranked-row stat (events, % up, avg, edge, t, score) shares. */
const windowNote = (c: MsCtx) => (c.holdout
  ? " Train window only (holdout is on), the same events as vs normal, t-stat and Edge × sample."
  : " Whole history, the same events as vs normal, t-stat and Edge × sample.");

const DEFS: ColumnDef<MsCtx>[] = [
  // ── Universe Scan + Deep-dive configs ─────────────────────────────────────
  { key: "config", header: "Config", help: { does: "MA type, period and detection settings of the best-scoring config, with its trade side (LONG↑ / SHORT↓)." } },
  { key: "last", header: "Last flip", filterLabel: "Last flip",
    help: { does: "Date of the most recent slope flip (either direction) for this config." } },
  { key: "perYear", header: "Flips / yr",
    help: { does: "Slope-flip events per year (up and down flips together)." } },
  { key: "n", header: "Events (trade side)",
    help: (c) => ({ does: `Number of trade-side slope flips with a ${c.h} outcome: the sample behind % up, Avg return, vs normal, t-stat and Edge × sample.${windowNote(c)}`, read: "This is the n the Edge × sample shrink and the min-event bar use. Small samples are noisy; configs under the min-event bar are greyed out and not ranked." }) },
  { key: "nUp", header: "Up flips", help: { does: "Number of upward slope flips (slope turned from falling to rising)." } },
  { key: "nDown", header: "Down flips", help: { does: "Number of downward slope flips (slope turned from rising to falling)." } },
  { key: "side", header: "Trade side",
    help: { does: "Which flips the config trades: LONG↑ = buy upward flips, SHORT↓ = sell downward flips.", read: "Picked as the side with the larger edge vs normal at the primary horizon." } },
  { key: "hit", unit: "%", header: (c) => G.pctUp(c.h),
    help: (c) => ({
      does: `Share of trade-side flips followed by a positive ${c.h} return.${windowNote(c)}`,
      read: "This is % UP regardless of side: on SHORT↓ rows a high value is BAD (the stock kept rising after the down flip); low is good.",
    }) },
  { key: "mean", unit: "%", header: (c) => `Avg return ${c.h} %`,
    help: (c) => ({ does: `Average ${c.h} forward return after a trade-side flip.${windowNote(c)}`, read: "Raw return, not signed to the trade: on SHORT↓ rows negative is good." }) },
  { key: "edge", unit: "pp", header: (c) => `${G.vsNormal(c.h)} (pp)`,
    help: (c) => ({
      does: `Average ${c.h} return after the flip minus the average ${c.h} return over all bars, signed to the trade side.${trainNote(c)}`,
      read: "For SHORT↓ rows it is normal avg − event avg, so positive always means the flip beat normal in the trade's favour.",
    }) },
  { key: "t", header: G.tStat,
    help: (c) => ({
      does: `t‑statistic of the vs-normal ${c.h} edge: edge ÷ (spread of the flip returns ÷ √events), signed to the trade side like the edge.${trainNote(c)}`,
      read: "Positive = the flips beat normal in the trade's favour (a SHORT↓ whose flips were followed by below-normal returns is positive). t ≥ 2 ≈ probably not luck; overlapping windows inflate it.",
    }) },
  { key: "score", unit: "pp", header: "Edge × sample (pp)",
    help: (c) => ({ does: `The vs-normal edge shrunk for small samples: edge × √(min(events, 40) ÷ 40).${trainNote(c)}`, read: "Ranks the configs, so a 5-event fluke can't outrank a 40-event edge." }) },
  { key: "oos", unit: "pp", header: "Holdout edge (pp)",
    help: (c) => ({ does: `The same vs-normal ${c.h} edge measured on the unseen holdout events only.`, read: "✓ = the edge kept its sign (persisted), ✗ = it flipped. Hover a cell for the holdout event count and t (signed to the trade side, like the edge)." }) },

  // ── Per-side horizon table (display only) ─────────────────────────────────
  { key: "hz.horizon", header: "Horizon", help: { does: "Bars ahead the forward return is measured from the flip bar." } },
  { key: "hz.events", header: "Events", help: { ...GH.sampleSize("flips with this horizon available") } },
  { key: "hz.mean", unit: "%", header: "Avg return %", help: { does: "Average forward return after the flip." } },
  { key: "hz.median", unit: "%", header: "Median return %", help: { does: "Median forward return after the flip.", read: "Less swayed by one huge outcome than the average." } },
  { key: "hz.pUp", unit: "%", header: G.pctUp(), help: { ...GH.pctUp() } },
  { key: "hz.iqr", unit: "%", header: "Middle 50% range %", help: { does: "25th and 75th percentile of the forward returns: the middle half of outcomes." } },
  { key: "hz.base", unit: "%", header: "Normal avg %", help: { does: "Average forward return over all bars (any day), the baseline." } },
  { key: "hz.edge", unit: "pp", header: `${G.vsNormal()} (pp)`,
    help: { does: "Average return after the flip minus the normal average.", read: "Not signed to a trade: for down flips a NEGATIVE value is the bearish edge." } },
  { key: "hz.t", header: G.tStat, help: { does: "t‑statistic of the average return after the flip (tested against zero, not against normal).", read: "|t| ≥ 2 ≈ probably not luck; overlapping windows inflate it." } },

  // ── Methodology shootout (display only) ───────────────────────────────────
  { key: "so.ranked", header: "Configs ranked", help: { does: "Configs in this methodology's grid that met the min-event bar and were ranked." } },
  { key: "so.verdicts", header: "Held / flipped on holdout",
    help: { does: "Ranked configs whose train edge kept its sign on the holdout (held, green) vs flipped (red).", read: "(+n n/a) = holdout too thin to call. This is the robustness metric." } },
  { key: "so.rate", unit: "%", header: "% held on holdout",
    help: { does: "Held ÷ (held + flipped) across the ranked configs.", read: "Green ≥ 55%, red ≤ 45%. 50% is what luck alone gives." } },
  { key: "so.medEdge", unit: "pp", header: "Median holdout edge (pp)", help: { does: "Median vs-normal edge on holdout events across the ranked configs." } },
  { key: "so.best", header: "Best config (train)", help: { does: "The top-scoring config on the train window, its side and its train edge vs normal." } },
  { key: "so.bestOos", unit: "pp", header: "Best config's holdout edge (pp)", help: { does: "The best train config's edge on unseen holdout events.", read: "✓ = held, ✗ = flipped." } },

  // ── Conditioners (display only) ───────────────────────────────────────────
  { key: "cd.cond", header: "Condition", help: { does: "Extra condition at the flip bar used to split the events." } },
  { key: "cd.with", header: "When true (n · right sign · avg)",
    help: { does: "Train events where the condition held: count · right-sign % · average return, both signed to the side.", read: "Down flips count as right when the stock fell; the average is flipped so positive = good for the side." } },
  { key: "cd.without", header: "When false (n · right sign · avg)", help: { does: "Train events where the condition did not hold, same three numbers." } },
  { key: "cd.upliftMean", unit: "pp", header: "Avg uplift, train (pp)", help: { does: "Side-signed average return when true minus when false, on train events." } },
  { key: "cd.upliftHit", unit: "pp", header: "Right-sign uplift, train (pp)", help: { does: "Right-sign % when true minus when false, on train events." } },
  { key: "cd.oos", unit: "pp", header: "Avg uplift on holdout (pp)", help: { does: "The same true-minus-false average uplift on holdout events.", read: "Blank when either split is thinner than 3 holdout events." } },
  { key: "cd.holds", header: "Holds on holdout?", help: { does: "✓ = the train average uplift kept its sign on holdout events; ✗ = it flipped.", read: "Not called when splits are thinner than 5 train / 3 holdout events." } },

  // ── Event log ─────────────────────────────────────────────────────────────
  { key: "fwd", unit: "%", header: (c) => `Fwd ${c.h} %`, help: (c) => ({ does: `Forward return ${c.h} after the flip bar.` }) },
];

const IDX = catalogIndex(DEFS);

export function msHeader(key: string, ctx: MsCtx): string { return headerOf(IDX[key], ctx); }
export function msFilterLabel(key: string, ctx: MsCtx): string { return filterLabelOf(IDX[key], ctx); }
export function msHelp(key: string, ctx: MsCtx): Hint {
  const h = helpOf(IDX[key], ctx);
  if (!ctx.on) return h;
  const n = `${slopeOnText(ctx.on)}: the flips are found on the metric; every return, % up, edge, t and score is measured on the price.`;
  return { ...h, note: h.note ? `${h.note} ${n}` : n };
}
