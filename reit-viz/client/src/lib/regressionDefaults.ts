// Correlation › Regression's settings, their defaults and choices: moved as they stood from
// components/RegressionPanel (which re-exports them) into a module that imports nothing at run time, so the
// connector's page list (server/mcp/pageTools.ts) can read them without reaching the engine door.
import type { ChangeMode } from "@shared/metricChange";
import type { RegCfg, RegWindow } from "@/lib/metricRegression";

export interface RegressionCfg {
  xKind: "metric" | "macro" | "ticker";
  xMetric: string;
  xChange?: ChangeMode;
  xMacro: string;
  xTicker: string;
  xTickerMetric: string;
  xTickerChange?: ChangeMode;
  yMetric: string;
  yChange?: ChangeMode;
  /** The typed move in X. */
  move: number;
  names: "group" | "one";
  focus: string;
  window: RegWindow;
  lag: number;
  peers: boolean;
  trim: number;
  side: RegCfg["side"];
  fromYear: number | null;
  roll: boolean;
  scope?: any;
}
export const DEFAULT_REGRESSION: RegressionCfg = {
  xKind: "metric", xMetric: "FFO FY2", xMacro: "DGS10", xTicker: "SPY", xTickerMetric: "close", yMetric: "P/FFO FY2", move: 1,
  names: "group", focus: "", window: 1, lag: 0, peers: true, trim: 0.02, side: "all", fromYear: null, roll: true,
};
/** A stored config over the defaults, junk dropped. */
export function normalizeRegression(v: any): RegressionCfg {
  const o = v && typeof v === "object" ? v : {}, d = DEFAULT_REGRESSION;
  const str = (x: any, f: string) => (typeof x === "string" && x.trim() ? x : f);
  const ch = (x: any): ChangeMode | undefined => (x === "pct" || x === "level" ? x : undefined);
  return {
    xKind: ["metric", "macro", "ticker"].includes(o.xKind) ? o.xKind : d.xKind,
    xMetric: str(o.xMetric, d.xMetric), xChange: ch(o.xChange), xMacro: str(o.xMacro, d.xMacro), xTicker: str(o.xTicker, d.xTicker),
    xTickerMetric: str(o.xTickerMetric, d.xTickerMetric), xTickerChange: ch(o.xTickerChange), yMetric: str(o.yMetric, d.yMetric), yChange: ch(o.yChange),
    move: Number.isFinite(o.move) ? o.move : d.move, names: o.names === "one" ? "one" : "group", focus: typeof o.focus === "string" ? o.focus : "",
    window: REG_WINDOWS.some((w) => w.v === o.window) ? o.window : d.window, lag: Number.isInteger(o.lag) && Math.abs(o.lag) <= 6 ? o.lag : 0,
    peers: typeof o.peers === "boolean" ? o.peers : d.peers, trim: REG_TRIMS.some((t) => t.v === o.trim) ? o.trim : d.trim,
    side: REG_SIDES.some((x) => x.v === o.side) ? o.side : "all", fromYear: Number.isInteger(o.fromYear) ? o.fromYear : null,
    roll: typeof o.roll === "boolean" ? o.roll : d.roll, scope: o.scope,
  };
}

export const REG_WINDOWS: { v: RegWindow; label: string }[] = [{ v: 1, label: "1M" }, { v: 3, label: "3M" }, { v: 6, label: "6M" }, { v: 12, label: "12M" }];
export const REG_YEARS: { v: number | null; label: string }[] = [{ v: null, label: "All years" }, { v: 15, label: "Last 15y" }, { v: 10, label: "Last 10y" }, { v: 5, label: "Last 5y" }];
/** The lead / lag the page's select offers, in windows (a stored one keeps up to ±6). */
export const REG_LAGS = [-3, -2, -1, 0, 1, 2, 3] as const;
/** Outliers: the share of the biggest X moves dropped. */
export const REG_TRIMS: { v: number; label: string }[] = [
  { v: 0, label: "keep all" }, { v: 0.01, label: "drop biggest 1% of X moves" }, { v: 0.02, label: "drop biggest 2%" },
  { v: 0.05, label: "drop biggest 5%" }, { v: 0.1, label: "drop biggest 10%" },
];
export const REG_SIDES: { v: RegCfg["side"]; label: string }[] = [{ v: "all", label: "rises and falls" }, { v: "up", label: "X rises only" }, { v: "down", label: "X falls only" }];
