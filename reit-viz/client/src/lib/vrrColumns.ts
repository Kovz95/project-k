// Re-rate + Residence column catalog (docs/vrr-column-names-plan.md).
// ONE source for every per-metric column: the table header, its hover text,
// the column-filter popover / CSV label and the section glossary. The cell
// renderer in pages/ValuationRerateResidence.tsx must emit cells in the same
// order as vrrColumns() returns them.

export type VrrSection = "snapshot" | "level" | "tails" | "scenario" | "rerate" | "time";
export type VrrAnchorMode = "pct" | "levels" | "indicator";

export type VrrSortCol =
  | "m0" | "rich" | "z" | "proForma" | "pfRich" | "seen"
  | "mean" | "std" | "pctile" | "prem"
  | "annVol" | "skew" | "exKurt" | "var5" | "cvar5"
  | "toMedian" | "toRich" | "toCheap" | "rr"
  | "richPctTime" | "cheapPctTime" | "richCount" | "cheapCount" | "fwdRich" | "fwdCheap" | "edge" | "cheapEdge";

export interface VrrColCtx {
  /** Forward-return horizon label, e.g. "3M". */
  horizon: string;
  /** Fixed scenario move, formatted, e.g. "+10%". */
  move: string;
  /** Indicator anchor label, e.g. "MA50". */
  ind: string;
  indBasis: "price" | "metric";
  anchor: VrrAnchorMode;
  /** Lookback description, e.g. "trailing 5Y" / "expanding history". */
  lookback: string;
  minTailN: number;
}

export interface VrrColDef {
  /** Sort / filter key; null = display-only column (sparkline, bar). */
  col: VrrSortCol | null;
  /** Stable id for display-only columns and test ids. */
  id: string;
  section: VrrSection;
  header: string;
  does: string;
  read?: string;
  align?: "right" | "left" | "center";
}

export interface VrrSectionsShown { level: boolean; tails: boolean; rerate: boolean; time: boolean }

export const VRR_SECTION_TITLES: Record<VrrSection, string> = {
  snapshot: "Snapshot",
  level: "Level vs history",
  tails: "Daily-move tails",
  scenario: "Scenario",
  rerate: "Re-rate room",
  time: "Time in tails",
};

const MOVE_NOTE = "For valuation multiples this is a PRICE move (the multiple re-rates with price); for other metrics it is a move in the metric itself.";

export function vrrScenarioTitle(ctx: VrrColCtx): string {
  return ctx.anchor === "indicator" ? `Scenario · price to ${ctx.ind}`
    : ctx.anchor === "levels" ? "Scenario · nearest levels"
      : `Scenario · ${ctx.move} move`;
}

/** Visible per-metric columns, in render order. */
export function vrrColumns(ctx: VrrColCtx, show: VrrSectionsShown): VrrColDef[] {
  const out: VrrColDef[] = [
    { col: "m0", id: "m0", section: "snapshot", header: "Now", does: "Latest value of the metric." },
    { col: "rich", id: "rich", section: "snapshot", header: "Richness (0–⁠100)",
      does: `Where today sits in its own ${ctx.lookback}: 100 = the most expensive it has been, 0 = the cheapest.`,
      read: "Direction-aware: for yields (where high = cheap) the scale is flipped, so 100 always means rich." },
    { col: "z", id: "z", section: "snapshot", header: "z-score",
      does: "How many standard deviations today is from the historical average.",
      read: "Below 0 = lower than usual (cheaper for multiples), above 0 = higher. Beyond ±2 is unusual." },
  ];
  if (show.level) out.push(
    { col: "mean", id: "mean", section: "level", header: "Hist. average", does: `Average value over the ${ctx.lookback}.` },
    { col: "std", id: "std", section: "level", header: "Hist. std dev", does: `Standard deviation of the value over the ${ctx.lookback} — the typical swing around the average.` },
    { col: "prem", id: "prem", section: "level", header: "vs average",
      does: "Today's % premium (+) or discount (−) to the historical average.",
      read: "Green = cheaper than average, red = richer (direction-aware)." },
    { col: null, id: "trail", section: "level", header: "History", align: "center",
      does: "Sparkline of the history with its average and ±1 std-dev band; the dot is today." },
  );
  if (show.tails) out.push(
    { col: "annVol", id: "annVol", section: "tails", header: "Annual volatility",
      does: "Annualised volatility of the series' daily % changes (daily std dev × √252)." },
    { col: "skew", id: "skew", section: "tails", header: "Skew",
      does: "Asymmetry of daily changes.", read: "Below 0 = big down days are more common than big up days; above 0 = the reverse." },
    { col: "exKurt", id: "exKurt", section: "tails", header: "Fat tails",
      does: "Excess kurtosis of daily changes.", read: "0 = like a normal distribution; higher = more extreme days than a normal curve predicts." },
    { col: "var5", id: "var5", section: "tails", header: "Bad day (1 in 20)",
      does: "5% Value-at-Risk: the daily change that is worse on only 5% of days." },
    { col: "cvar5", id: "cvar5", section: "tails", header: "Avg of worst 5%",
      does: "Expected shortfall: the average daily change on the worst 5% of days." },
  );
  if (ctx.anchor === "indicator") out.push(
    { col: "proForma", id: "proForma", section: "scenario", header: `Value @ ${ctx.ind}`,
      does: `The metric if ${ctx.indBasis === "price" ? "price" : "the multiple"} moved to its ${ctx.ind}.` },
    { col: "pfRich", id: "pfRich", section: "scenario", header: `Richness @ ${ctx.ind}`,
      does: `Richness (0–100) the metric would have at the ${ctx.ind} anchor.` },
    { col: "seen", id: "seen", section: "scenario", header: `Move to ${ctx.ind}`,
      does: `% ${ctx.indBasis === "price" ? "price " : ""}move needed to reach the ${ctx.ind}.`, read: "Negative = it sits below today." },
  );
  else if (ctx.anchor === "levels") out.push(
    { col: "proForma", id: "proForma", section: "scenario", header: "To support",
      does: "% move down to the nearest support level found on this metric's own history (downside room).", read: MOVE_NOTE },
    { col: "pfRich", id: "pfRich", section: "scenario", header: "To resistance",
      does: "% move up to the nearest resistance level found on this metric's own history (upside room).", read: MOVE_NOTE },
    { col: "seen", id: "seen", section: "scenario", header: "Up ÷ down (levels)",
      does: "Room to resistance ÷ room to support.", read: "Above 1 = more room up than down." },
  );
  else out.push(
    { col: "proForma", id: "proForma", section: "scenario", header: `Value @ ${ctx.move}`,
      does: `The metric after a ${ctx.move} move.`, read: MOVE_NOTE },
    { col: "pfRich", id: "pfRich", section: "scenario", header: `Richness @ ${ctx.move}`,
      does: `Richness (0–100) after a ${ctx.move} move.`, read: "ATH = it would be richer than it has ever been." },
    { col: "seen", id: "seen", section: "scenario", header: "% of history richer",
      does: `Share of history that was at least as rich as the level after a ${ctx.move} move.`, read: "Low = that level is rare." },
  );
  if (show.rerate) out.push(
    { col: "toMedian", id: "toMedian", section: "rerate", header: "To median",
      does: "% move for the metric to re-rate back to its historical median.", read: MOVE_NOTE },
    { col: "toRich", id: "toRich", section: "rerate", header: "Upside to rich (p90)",
      does: "% move to the rich end of history (90th richness percentile) — the upside room." },
    { col: "toCheap", id: "toCheap", section: "rerate", header: "Downside to cheap (p10)",
      does: "% move to the cheap end of history (10th richness percentile) — the downside risk.", read: "Usually negative." },
    { col: "rr", id: "rr", section: "rerate", header: "Up ÷ down",
      does: "Upside to p90 ÷ |downside to p10|.", read: "Above 1 = more room up than down." },
  );
  if (show.time) out.push(
    { col: "richPctTime", id: "richPctTime", section: "time", header: "% time rich",
      does: "Share of history spent in the rich tail (richness ≥ 90)." },
    { col: "cheapPctTime", id: "cheapPctTime", section: "time", header: "% time cheap",
      does: "Share of history spent in the cheap tail (richness ≤ 10)." },
    { col: "richCount", id: "richCount", section: "time", header: "Rich spells",
      does: "Number of separate visits to the rich tail; (Nd) = median length of a visit in days." },
    { col: "cheapCount", id: "cheapCount", section: "time", header: "Cheap spells",
      does: "Number of separate visits to the cheap tail; (Nd) = median length of a visit in days." },
    { col: "fwdRich", id: "fwdRich", section: "time", header: `Fwd ${ctx.horizon} when rich`,
      does: `Median ${ctx.horizon} forward price return from days in the rich tail.`,
      read: `Dimmed (*) = fewer than ${ctx.minTailN} tail days.` },
    { col: "fwdCheap", id: "fwdCheap", section: "time", header: `Fwd ${ctx.horizon} when cheap`,
      does: `Median ${ctx.horizon} forward price return from days in the cheap tail.`,
      read: `Dimmed (*) = fewer than ${ctx.minTailN} tail days.` },
    { col: "edge", id: "edge", section: "time", header: "Rich − baseline",
      does: `Fwd ${ctx.horizon} when rich minus the median ${ctx.horizon} return over all days.`,
      read: "Negative = being rich has historically led to below-normal returns." },
    { col: "cheapEdge", id: "cheapEdge", section: "time", header: "Cheap − baseline",
      does: `Fwd ${ctx.horizon} when cheap minus the median ${ctx.horizon} return over all days.`,
      read: "Positive = being cheap has historically led to above-normal returns." },
    { col: null, id: "occ", section: "time", header: "Time by band", align: "left",
      does: "Share of history spent in each richness band (green = cheap → red = rich)." },
  );
  return out;
}

/** Consecutive runs of one section → header-row spans. */
export function vrrSectionSpans(cols: VrrColDef[]): { section: VrrSection; span: number }[] {
  const out: { section: VrrSection; span: number }[] = [];
  for (const c of cols) {
    const last = out[out.length - 1];
    if (last && last.section === c.section) last.span++;
    else out.push({ section: c.section, span: 1 });
  }
  return out;
}
