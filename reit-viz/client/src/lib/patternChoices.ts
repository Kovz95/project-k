// Charts' Patterns panel (components/PatternsPanel.tsx): its patterns, timeframes and slider bounds, and the settings'
// shape and defaults (lib/patternSettings.ts, which re-exports them), moved as they stood, so the connector's tool
// (server/mcp/pageTools.ts, `chart_patterns`) reads them without the panel or the settings store. Pure.

export interface PatternSettings {
  enabled: boolean;
  sensitivity: number;
  autoRescan: boolean;
  maxPatterns: number;
  lookbackBars: number;
  timeframe: "daily" | "weekly" | "monthly" | "both";
  showMostRelevant: boolean;
  perPattern?: Record<string, boolean>;
}

export function defaultPatternSettings(): PatternSettings {
  return {
    enabled: false,
    sensitivity: 60,
    autoRescan: true,
    maxPatterns: 12,
    lookbackBars: 0,
    timeframe: "daily",
    showMostRelevant: true,
  };
}

export const PATTERN_LIST: { key: string; label: string }[] = [
  { key: "asc_triangle", label: "Ascending Triangle" },
  { key: "desc_triangle", label: "Descending Triangle" },
  { key: "sym_triangle", label: "Symmetrical Triangle" },
  { key: "rising_wedge", label: "Rising Wedge" },
  { key: "falling_wedge", label: "Falling Wedge" },
  { key: "rectangle", label: "Rectangle / Channel" },
  { key: "head_shoulders", label: "Head & Shoulders" },
  { key: "inv_head_shoulders", label: "Inverse Head & Shoulders" },
  { key: "double_top", label: "Double Top" },
  { key: "double_bottom", label: "Double Bottom" },
  { key: "triple_top", label: "Triple Top" },
  { key: "triple_bottom", label: "Triple Bottom" },
  { key: "cup_handle", label: "Cup & Handle" },
  { key: "inv_cup_handle", label: "Inverse Cup & Handle" },
  { key: "bull_flag", label: "Bull Flag" },
  { key: "bear_flag", label: "Bear Flag" },
  { key: "bull_pennant", label: "Bull Pennant" },
  { key: "bear_pennant", label: "Bear Pennant" },
  // Only keys emitted by lib/detectChartPatterns belong here; rounding
  // tops/bottoms are not implemented by the engine.
];

export const TIMEFRAMES: {
  key: "daily" | "weekly" | "monthly" | "both";
  label: string;
  desc: string;
}[] = [
  { key: "daily", label: "Daily", desc: "Detect on daily bars" },
  { key: "weekly", label: "Weekly", desc: "Detect on weekly bars (overlaid on chart)" },
  { key: "monthly", label: "Monthly", desc: "Detect on monthly bars (overlaid on chart)" },
  { key: "both", label: "Both", desc: "Daily (solid) + Weekly (dashed, thicker)" },
];

/** The panel's sliders: Sensitivity, Max patterns (0 = unlimited), Lookback bars (0 = all history). */
export const PATTERN_BOUNDS = {
  sensitivity: { min: 0, max: 100, step: 1 },
  maxPatterns: { min: 0, max: 50, step: 1 },
  lookbackBars: { min: 0, max: 1000, step: 10 },
};
