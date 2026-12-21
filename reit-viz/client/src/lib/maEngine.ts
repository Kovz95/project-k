// Since one-indicator-library step 8 (2026-12-21) this module keeps the moving averages' names and settings; the
// indicator itself is the alert engine's, through lib/engine/charts (computeMaByType and the *Series functions).
//
// Reconstructed from the production index chunk (functions U8e/V8e/W8e/q8e/H8e/
// Y8e/XU/G8e/GP/jF) on 2026-06-17. The full 10-type moving-average engine used by
// the "Find Best MA" optimizer and chart MA overlays. Source's movingAverages.ts
// stub only covered 6 types; this is the faithful superset.

export type MaType =
  | "SMA" | "EMA" | "WMA" | "HMA" | "DEMA" | "TEMA" | "KAMA"
  | "FRAMA" | "T3" | "ALMA" | "LSMA" | "SLSMA";

export const MA_TYPES: MaType[] =
  ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"];

export interface MaOptions {
  highs?: number[];
  lows?: number[];
  t3VolumeFactor?: number;
  t3Source?: string;
  almaOffset?: number;
  almaSigma?: number;
  lsmaOffset?: number;
  framaFC?: number;
  framaSC?: number;
}

// jF — dispatcher: (values, period, type, opts) → MA series
/** What FRAMA and T3 read from candles, as the alert engine does: FRAMA's dimension and price from the highs and
 *  lows, T3 on (H+L+2C)/4. Pass it wherever an MA is drawn on a stock's own bars; other types ignore it. */
export function candleMaOptions(highs: number[], lows: number[]): MaOptions {
  return { highs, lows, t3Source: "hlc2_close" };
}
