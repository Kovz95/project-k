// Gap Fill's settings as the page opens with them (pages/GapFillScreener.tsx), and what its "Alert me" saves, in one
// place: the page's state starts here, and a screen made off the page (the connector's research_screen) builds the
// same spec. Pure.

export type GapDirFilter = "both" | "up" | "down";
export const GAP_FILL_DEFAULTS = {
  datePreset: "1y",
  minGapPct: 0.5,
  dirFilter: "both" as GapDirFilter,
  includeFilled: false,
  bars: "daily" as "daily" | "weekly",
};

export interface GapFillScreen { datePreset: string; minGapPct: number; dirFilter: GapDirFilter; bars: "daily" | "weekly" }

/** The screen's name on a saved alert, after "Gap Fill · ". */
export const gapFillScreenLabel = (c: Pick<GapFillScreen, "minGapPct" | "dirFilter" | "bars">) =>
  `${c.bars === "weekly" ? "weekly " : ""}${c.dirFilter === "both" ? "gaps" : `${c.dirFilter} gaps`} ≥ ${c.minGapPct}%`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts gapFill reads it): the names and the scan's settings. */
export function gapFillScreenSpec(pool: Array<{ ticker: string; name?: string }>, c: GapFillScreen) {
  return { items: pool.map((t) => ({ ticker: t.ticker, name: t.name })), datePreset: c.datePreset, minGapPct: c.minGapPct, dirFilter: c.dirFilter, ...(c.bars === "weekly" ? { bars: c.bars } : {}) };
}
/** The line under "Alert me". */
export const gapFillScreenSummary = (names: number, c: Pick<GapFillScreen, "minGapPct" | "dirFilter" | "bars">) =>
  `Every night: scan ${names} names and report each new open ${c.bars === "weekly" ? "weekly " : ""}${c.dirFilter === "both" ? "" : `${c.dirFilter} `}gap of ≥ ${c.minGapPct}%${c.bars === "weekly" ? " (completed weeks)" : ""}.`;
