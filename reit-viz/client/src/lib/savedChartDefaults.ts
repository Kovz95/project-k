// What a saved chart is asked for, and what it is when only a name and a ticker are given (lib/savedChart.ts builds
// it). Plain data: the connector's save_chart reads these on the server's own thread, where the builder's modules
// (the indicator registry) aren't loaded.
import type { ChartConfig } from "@/pages/Dashboard";
import { CHART_CONFIG_DEFAULTS, PRICE_METRIC } from "@/lib/chartViewLayout";

export const SAVED_CHART_FREQUENCIES = ["hourly", "daily", "weekly", "monthly"] as const;
export type SavedChartFrequency = (typeof SAVED_CHART_FREQUENCIES)[number];
/** Charts' chart types (ChartConfig.chartType). */
export const SAVED_CHART_TYPES = ["candlestick", "line", "line-scatter"] as const satisfies readonly ChartConfig["chartType"][];
/** Heikin-Ashi's smoothing averages (lib/chartIndicatorHandoff HA_SMOOTH_TYPES without "none"; a test holds the two together). */
export const SAVED_CHART_HA_SMOOTH = ["SMA", "EMA", "WMA"] as const;

export interface SavedChartSpec {
  ticker: string;
  /** The panes, top first: the price (PRICE_METRIC), then any stored series of the name ("P/FFO FY2"). */
  metrics: string[];
  frequency: SavedChartFrequency;
  chartType: ChartConfig["chartType"];
  showVolume: boolean;
  /** The price pane on a log scale. */
  log: boolean;
  /** Alert-engine expressions drawn on the price pane ("sma(200)", "rsi(14)", "sma(40)_weekly"). */
  expressions: string[];
  /** Charts' switches for the price pane. `heikinAshi`: true, or smoothed by an average over a period. */
  switches: { heikinAshi?: true | { smooth: (typeof SAVED_CHART_HA_SMOOTH)[number]; period: number }; vwap?: true; fibLevels?: true; autoTrendlines?: true };
  /** Other names, added after the rest as Charts' "+ Add stock" adds them (lib/comparedLayout): `below` in a price
   *  pane of their own (with the price pane's indicators when `copyIndicators`), or `overlay` on the price pane, which
   *  then reads as Compare %. `label` is the page's label for the name ("AAA · Its name"). None by default. */
  compared?: { ticker: string; mode: "below" | "overlay"; copyIndicators: boolean; label: string }[];
  /** Alert-engine expressions drawn on a metric's pane (one of `metrics` after the price), as Charts' hand-off puts a
   *  research run's indicators on the metric it ran on (components/ChartArea → lib/handoffApply). None by default. */
  paneIndicators?: { metric: string; expressions: string[] }[];
}

/** A fresh Charts page's own settings, the price alone. */
export const SAVED_CHART_DEFAULTS: Omit<SavedChartSpec, "ticker"> = {
  metrics: [PRICE_METRIC],
  frequency: "daily",
  chartType: CHART_CONFIG_DEFAULTS.chartType,
  showVolume: CHART_CONFIG_DEFAULTS.showVolume,
  log: false,
  expressions: [],
  switches: {},
};
