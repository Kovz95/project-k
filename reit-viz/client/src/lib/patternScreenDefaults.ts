// The Pattern Screener's settings as the page opens with them (pages/PatternScreener.tsx), and what its "Alert me"
// saves, in one place: the page's state starts here, and a screen made off the page (the connector's
// research_screen) builds the same spec. Pure.

/** A chart pattern the screener detects, and the way it leans (1 up, -1 down, 0 neither). */
export interface PatternDef { id: string; label: string; dir: 1 | -1 | 0 }

export const PATTERN_DEFS: PatternDef[] = [
  { id: "asc_triangle", label: "Asc Triangle", dir: 1 },
  { id: "desc_triangle", label: "Desc Triangle", dir: -1 },
  { id: "sym_triangle", label: "Sym Triangle", dir: 0 },
  { id: "rising_wedge", label: "Rising Wedge", dir: -1 },
  { id: "falling_wedge", label: "Falling Wedge", dir: 1 },
  { id: "rectangle", label: "Rectangle", dir: 0 },
  { id: "head_shoulders", label: "H&S", dir: -1 },
  { id: "inv_head_shoulders", label: "Inverse H&S", dir: 1 },
  { id: "double_top", label: "Double Top", dir: -1 },
  { id: "double_bottom", label: "Double Bottom", dir: 1 },
  { id: "triple_top", label: "Triple Top", dir: -1 },
  { id: "triple_bottom", label: "Triple Bottom", dir: 1 },
  { id: "cup_handle", label: "Cup & Handle", dir: 1 },
  { id: "inv_cup_handle", label: "Inv Cup & Handle", dir: -1 },
  { id: "bull_flag", label: "Bull Flag", dir: 1 },
  { id: "bear_flag", label: "Bear Flag", dir: -1 },
  { id: "bull_pennant", label: "Bull Pennant", dir: 1 },
  { id: "bear_pennant", label: "Bear Pennant", dir: -1 },
  // Only keys emitted by lib/detectChartPatterns (via detectPatterns) belong
  // here; rounding tops/bottoms are not implemented.
];

export const PATTERN_CHANNEL_TYPES = [
  { id: "regression", label: "Regression" },
  { id: "parallel", label: "Parallel" },
  { id: "log-regression", label: "Log Regression" },
];

/** The direction filter's choices (lib/patternScreenEngine matchesDirectionFilter reads them). */
export const PATTERN_DIRECTIONS = ["any", "bull", "bear", "neutral"] as const;
/** "Latest per ticker" (a name's best hit) or every hit. */
export const PATTERN_DISPLAY_MODES = ["latest", "all"] as const;

/** The detectors' settings as the page opens (its "Reset" too). */
export const PATTERN_SCREEN_CONFIG = {
  timeframe: "daily" as "daily" | "weekly" | "monthly",
  patternsEnabled: true,
  patternPivotLookback: 5,
  patternMinR2: 0.6,
  patternSensitivity: 60,
  patternMinTouches: 4,
  patternMinBars: 15,
  patternMaxBars: 120,
  patternLookbackBars: 500,
  patternEnabled: Object.fromEntries(PATTERN_DEFS.map((p) => [p.id, true])) as Record<string, boolean>,
  channelsEnabled: true,
  channelMinR2: 0.4,
  channelMinContainment: 0.9,
  channelMinTouches: 4,
  channelStdevMult: 2,
  channelMaxChannels: 4,
  channelLookbacks: [60, 120, 250, 500],
  channelTypes: { regression: true, parallel: true, "log-regression": false } as Record<string, boolean>,
  minConfidence: 0.5,
  maxAgeBars: 20,
  directionFilter: "any" as string,
};
export const PATTERN_SCREEN_DEFAULTS = { scope: "universe", displayMode: "latest" };

/** A name as a scan item (the page's Universe scope). */
export const patternNameItem = (ticker: string, label: string) => ({ key: ticker, label, source: { kind: "ticker" as const, ticker } });

/** The screen's name on a saved alert, after "Patterns · ". */
export const patternScreenLabel = (scope: string, items: Array<{ label: string }>) =>
  (scope === "basket" ? "basket" : scope === "universe" ? `${items.length} names` : items[0]?.label ?? scope);

/** What the page's "Alert me" saves (server/alerts/adapters.ts patternScreener reads it). */
export function patternScreenSpec(items: Array<{ key: string; label: string; source: unknown }>, config: unknown, displayMode: string) {
  return { items: items.map((w) => ({ key: w.key, label: w.label, source: w.source })), config, displayMode };
}
/** The line under "Alert me". */
export const patternScreenSummary = (items: number, config: { minConfidence: number; directionFilter: string }) =>
  `Every night: run the pattern + channel detectors on these ${items} item${items === 1 ? "" : "s"} and report new hits (confidence ≥ ${Math.round(config.minConfidence * 100)}%, ${config.directionFilter === "any" ? "any direction" : config.directionFilter}).`;
