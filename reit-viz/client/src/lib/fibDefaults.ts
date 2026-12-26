// The Fibonacci screener's settings as the page opens with them (pages/FibScreener.tsx), and what its "Alert me"
// saves, in one place: the page's state starts here, and a screen made off the page (the connector's
// research_screen) builds the same spec. Pure.

export type FibScanMode = "tickers" | "pairs";
export type FibLevelKind = "all" | "retracement" | "extension";
export const FIB_LEVEL_KINDS = ["all", "retracement", "extension"] as const;
export const FIB_FREQS = ["daily", "weekly", "monthly"] as const;

export const FIB_DEFAULTS = {
  mode: "tickers" as FibScanMode,
  freq: "daily" as (typeof FIB_FREQS)[number],
  datePreset: "5y",
  /** The swing's window in bars. */
  lookbackBars: 252,
  /** On-page percents: the engine reads them ÷ 100. */
  tolPct: 0.5,
  bounceThreshPct: 1.5,
  bounceLookahead: 5,
  holdBars: 5,
  recentBounceBars: 10,
  /** The table's own filter, which the nightly screen applies too. */
  maxAbsDistPct: 3,
  minTouchesFilter: 0,
  onlyRecentBounces: false,
  levelKind: "all" as FibLevelKind,
};

/** The scan's settings as the page holds them (percents as shown). */
export interface FibScreen {
  mode: FibScanMode; freq: string; datePreset: string; metric?: string | null;
  lookbackBars: number; tolPct: number; bounceThreshPct: number; bounceLookahead: number; holdBars: number; recentBounceBars: number;
  levelKind: FibLevelKind; maxAbsDistPct: number; minTouchesFilter: number; onlyRecentBounces: boolean;
}

/** A name as a scan target (the page's iterTargets, names mode). */
export const fibNameTarget = (t: { ticker: string; name?: string }) => ({ key: t.ticker, ticker: t.ticker, name: t.name || t.ticker });

/** The screen's name on a saved alert, after "Fib · ". */
export const fibScreenLabel = (c: Pick<FibScreen, "mode" | "freq" | "maxAbsDistPct">) =>
  `${c.mode === "pairs" ? "pairs" : "names"} · ${c.freq} · within ${c.maxAbsDistPct}%`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts fibLevels reads it). */
export function fibScreenSpec(targets: unknown[], c: FibScreen) {
  return {
    targets, datePreset: c.datePreset, freq: c.freq, ...(c.metric ? { metric: c.metric } : {}),
    fibCfg: { lookbackBars: c.lookbackBars, tolerancePct: c.tolPct / 100, bounceThresholdPct: c.bounceThreshPct / 100, bounceLookahead: c.bounceLookahead, holdBars: c.holdBars, recentBounceBars: c.recentBounceBars },
    filters: { levelKind: c.levelKind, maxAbsDistPct: c.maxAbsDistPct, minTouchesFilter: c.minTouchesFilter, onlyRecentBounces: c.onlyRecentBounces },
  };
}
/** The line under "Alert me". */
export const fibScreenSummary = (targets: number, c: Pick<FibScreen, "mode" | "metric" | "levelKind" | "maxAbsDistPct" | "minTouchesFilter" | "onlyRecentBounces">) =>
  `Every night: scan ${targets} ${c.mode === "pairs" ? "pairs" : "names"}${c.metric ? ` on ${c.metric}` : ""} and report each one that newly comes within ${c.maxAbsDistPct}% of a ${c.levelKind === "all" ? "fib" : c.levelKind} level${c.minTouchesFilter > 0 ? ` with ≥${c.minTouchesFilter} touches` : ""}${c.onlyRecentBounces ? " that just bounced" : ""}.`;
