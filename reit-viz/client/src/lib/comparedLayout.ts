// What Charts' "+ Add stock" does to the chart's layout (docs/charts-compare-stocks-plan.md): the pieces of
// pages/Dashboard addComparedStock, moved out of the page as they stood, so that the connector's save_chart builds a
// chart of two names compared as the page builds one (docs/mcp-full-app-plan.md A1). The page still fetches the
// stock's prices, says when it has none, keeps the undo history and hands out the ids; these only lay it out.
import type { ActiveIndicators } from "@/components/ChartPane";
import type { PaneInfo, PlottedSeries } from "@/pages/Dashboard";
import { getSeriesColor } from "@/lib/chartColors";

export type ComparedMode = "below" | "overlay";

/** Whether the stock goes onto the main price chart: overlay asked for, and there is a main price chart (else it goes
 *  below instead). */
export function comparedOverlays(mode: ComparedMode | undefined, srcPaneId: number | undefined): srcPaneId is number {
  return mode === "overlay" && srcPaneId !== undefined;
}

/** The stock's price, on the main price chart (overlay) or on its own pane below. `seriesCount`: how many series the
 *  chart had, which picks its colour. */
export function comparedSeries(
  sym: string, data: { time: string; value: number }[], paneIndex: number, id: string, seriesCount: number, displayName: string,
): PlottedSeries {
  return {
    id,
    ticker: sym,
    metric: "close",
    color: getSeriesColor(seriesCount),
    paneIndex,
    data,
    visible: true,
    label: `${displayName} - close`,
  };
}

/** Overlay: the main price chart switches to Compare % (every line from 0% at the left edge of the view, one axis). */
export function panesWithCompare(panes: PaneInfo[], paneId: number): PaneInfo[] {
  return panes.map((p) => (p.id === paneId ? { ...p, compare: true } : p));
}

/** Below: the stock's own price pane, at the main price pane's frequency and scale. `stockLabel` is the page's label
 *  for the stock (Dashboard stockLabel: "AAA · Its name", or the ticker). */
export function comparedPane(paneId: number, sym: string, stockLabel: string, srcPane: PaneInfo | undefined): PaneInfo {
  return { id: paneId, label: `${stockLabel} — Price`, ticker: sym, freq: srcPane?.freq, log: srcPane?.log };
}

/** "Copy indicators": the main price pane's indicators, copied onto the stock's pane (unchanged when it has none). */
export function indicatorsCopied(
  prev: Record<number, ActiveIndicators>, srcPaneId: number, paneId: number,
): Record<number, ActiveIndicators> {
  const ind = prev[srcPaneId];
  if (!ind) return prev;
  try { return { ...prev, [paneId]: JSON.parse(JSON.stringify(ind)) }; } catch { return prev; }
}

export interface ComparedLayout {
  panes: PaneInfo[];
  series: PlottedSeries[];
  indicatorsMap: Record<number, ActiveIndicators>;
}

/** The whole of one "+ Add stock" on a layout, in the page's order: what a saved chart of names compared holds.
 *  `srcPaneId` is the main chart's price pane; `paneId` the id a pane below gets (unused on an overlay). */
export function withComparedStock(st: ComparedLayout, add: {
  sym: string; data: { time: string; value: number }[]; mode?: ComparedMode; copyIndicators?: boolean;
  srcPaneId: number | undefined; paneId: number; seriesId: string; displayName: string; stockLabel: string;
}): ComparedLayout {
  const srcPane = add.srcPaneId !== undefined ? st.panes.find((p) => p.id === add.srcPaneId) : undefined;
  if (comparedOverlays(add.mode, add.srcPaneId)) {
    return {
      panes: panesWithCompare(st.panes, add.srcPaneId),
      series: [...st.series, comparedSeries(add.sym, add.data, add.srcPaneId, add.seriesId, st.series.length, add.displayName)],
      indicatorsMap: st.indicatorsMap,
    };
  }
  return {
    panes: [...st.panes, comparedPane(add.paneId, add.sym, add.stockLabel, srcPane)],
    series: [...st.series, comparedSeries(add.sym, add.data, add.paneId, add.seriesId, st.series.length, add.displayName)],
    indicatorsMap: add.copyIndicators && add.srcPaneId !== undefined ? indicatorsCopied(st.indicatorsMap, add.srcPaneId, add.paneId) : st.indicatorsMap,
  };
}
