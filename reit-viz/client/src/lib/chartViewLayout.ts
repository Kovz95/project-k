// How Charts lays out a view: one pane a metric, the price first, with these labels and series ids. The page's own
// view loader (pages/Dashboard.tsx loadViewForTicker) and a chart saved for the connector (lib/savedChart.ts) both
// read them here, so a saved chart is laid out as the page would lay it out. No React.
import type { ChartConfig, PaneInfo, PlottedSeries } from "@/pages/Dashboard";
import { getSeriesColor } from "@/lib/chartColors";

/** The chart settings a fresh Charts page starts with. */
export const CHART_CONFIG_DEFAULTS: ChartConfig = { chartType: "candlestick", showVolume: false, gridProminence: "normal" };
/** The grid a fresh Charts page starts with: one chart. */
export const LAYOUT_DEFAULT = "1x1" as const;
/** The series a price pane plots. */
export const PRICE_METRIC = "close";

/** A pane's title: "SLG — Price", "SLG — P/FFO FY2". */
export const viewPaneLabel = (name: string, metric: string) => `${name} \u2014 ${metric === PRICE_METRIC ? "Price" : metric}`;
/** A series' legend label. */
export const viewSeriesLabel = (name: string, metric: string) => `${name} - ${metric}`;
/** A series' id; `seq` keeps two of the same series apart. */
export const viewSeriesId = (ticker: string, metric: string, seq: number) => `${ticker}:${metric}:${seq}`;

/** A view's panes and series for one name, as a preset pick builds them from scratch: pane ids 1…N in the metrics'
 *  order, each with one series in the palette's colour for its place, and no data (Charts fetches it on load). */
export function viewLayout(ticker: string, name: string, metrics: readonly string[]): { panes: PaneInfo[]; series: PlottedSeries[] } {
  const panes: PaneInfo[] = [];
  const series: PlottedSeries[] = [];
  metrics.forEach((metric, idx) => {
    const paneId = idx + 1;
    panes.push({ id: paneId, label: viewPaneLabel(name, metric), ticker });
    series.push({
      id: viewSeriesId(ticker, metric, idx + 1), ticker, metric, color: getSeriesColor(idx),
      paneIndex: paneId, data: [], visible: true, label: viewSeriesLabel(name, metric),
    });
  });
  return { panes, series };
}
