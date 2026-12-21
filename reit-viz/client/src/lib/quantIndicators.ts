// ─────────────────────────────────────────────────────────────────────────
// The quant pane indicators' types (percent-rank bands, TTM Squeeze, TD Sequential's marks, the smoothing choices).
// Since one-indicator-library step 8 (2026-12-21) the indicators are the alert engine's, through lib/engine/charts.
// ─────────────────────────────────────────────────────────────────────────

import type { DataPoint } from "./indicators";

// ── Smoothing (matches the Pine ma() helper) ──
export type SmoothType = "None" | "SMA" | "EMA" | "RMA" | "WMA" | "HMA";

export interface PercentRankBands {
  pr: DataPoint[];    // percent rank of the current close, 0-100
  srcN: DataPoint[];  // source min-max normalized to 0-100 over the window
  hiN: DataPoint[];   // upper percentile band, normalized 0-100
  midN: DataPoint[];  // middle percentile band, normalized 0-100
  loN: DataPoint[];   // lower percentile band, normalized 0-100
  hiRaw: DataPoint[]; // upper percentile band, SOURCE units (for a price overlay)
  midRaw: DataPoint[];
  loRaw: DataPoint[];
}

export interface TtmSqueeze {
  mom: DataPoint[];    // TTM momentum (linreg histogram value)
  sqzOn: boolean[];    // squeeze state per mom point (BB inside Keltner)
}

// ─────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────

export interface TDMarker {
  time: string | number;
  phase: "setup" | "countdown";
  side: "buy" | "sell";
  count: number;        // 1..9 (setup) or 1..13 (countdown)
  perfected?: boolean;  // set on a perfected setup 9
}
