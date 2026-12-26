// The Fundamental Drivers page's choices (/fundamental-drivers): the kernel's measures, horizons and settings, moved
// from lib/fundamentalDrivers.ts (which re-exports them), and the page's benchmarks, moved from
// pages/eventlab/DriversFamily.tsx, as they stood, so the connector's tool (server/mcp/pageTools.ts,
// `fundamental_drivers`) reads them without the kernel. Pure.

export type DriverMeasure = "level" | "qoq" | "yoy" | "accel" | "street";
export const DRIVER_MEASURES: DriverMeasure[] = ["yoy", "level", "qoq", "accel", "street"];
export const DRIVER_MEASURE_LABELS: Record<DriverMeasure, string> = {
  level: "Level", qoq: "QoQ change", yoy: "YoY change", accel: "YoY acceleration", street: "vs Street",
};

export type DriverHorizon = "react" | "gap" | "d5" | "d20" | "d60";
export const DRIVER_HORIZONS: DriverHorizon[] = ["react", "gap", "d5", "d20", "d60"];
export const DRIVER_HORIZON_LABELS: Record<DriverHorizon, string> = {
  react: "Reaction day", gap: "Open gap", d5: "+5d", d20: "+20d", d60: "+60d",
};

export interface DriverCfg {
  measure: DriverMeasure | "best";
  horizon: DriverHorizon;
  /** reaction net of the benchmark (needs inputs.benchmark) */
  excess: boolean;
  /** partial r beyond the headline surprise */
  control: boolean;
  /** rows need at least this many observations (default 6) */
  minN: number;
  /** pool the tickers (within-ticker z of x) instead of one row set per ticker */
  pooled: boolean;
}
export const DEFAULT_DRIVER_CFG: DriverCfg = { measure: "yoy", horizon: "react", excess: false, control: true, minN: 6, pooled: false };
/** Rows with fewer observations than this are tagged `thin`. */
export const THIN_N = 10;

/** The page's benchmarks for the excess reaction. */
export const BENCHMARKS = ["SPY", "XLRE", "RSP", "IWM"];
