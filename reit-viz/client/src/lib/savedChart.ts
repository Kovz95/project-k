// A chart built to be saved and opened later: the state of one of Charts' saved charts ("My Charts", the server's
// custom_charts), for a name, a bar size, panes and indicators given in words. The connector's save_chart builds it
// (docs/mcp-full-app-plan.md A1), in the Nightly Screens' worker (server/alerts/research.ts), so every part is the
// page's own code:
//   - the layout is a view's (lib/chartViewLayout: one pane a metric, the price first);
//   - an indicator is an alert-engine expression, turned into Charts' indicator by the rule Open in Charts uses
//     (stock-alerts/viz/condition-indicators: Charts' own where the indicator list says the two give the same
//     numbers, else the Alert indicator, the engine's line on the chart's bars);
//   - they are put on the price pane by the hand-off's apply (lib/handoffApply), as if added by hand.
// The fields are the ones Charts itself saves for a chart (pages/Dashboard.tsx buildCustomChartSnapshot), which
// scripts/saved-chart.test.ts holds this to.
import type { ChartConfig, PaneInfo, PlottedSeries } from "@/pages/Dashboard";
import type { ActiveIndicators } from "@/components/ChartPane";
import { HA_SMOOTH_TYPES, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { CHART_CONFIG_DEFAULTS, LAYOUT_DEFAULT, PRICE_METRIC, viewLayout } from "@/lib/chartViewLayout";
import type { SavedChartSpec } from "@/lib/savedChartDefaults";
import { applyHandoffIndicators, handoffTargetPane, seriesByPaneOf } from "@/lib/handoffApply";
import { getIndicatorDef } from "@/lib/indicatorRegistry";
import { withComparedStock, type ComparedLayout } from "@/lib/comparedLayout";
import { conditionIndicators } from "@/stock-alerts/viz/condition-indicators";

export { SAVED_CHART_DEFAULTS, SAVED_CHART_FREQUENCIES, SAVED_CHART_HA_SMOOTH, SAVED_CHART_TYPES, type SavedChartSpec } from "@/lib/savedChartDefaults";

/** One of Charts' saved charts, as Charts writes it. */
export interface SavedChartState {
  plottedSeries: PlottedSeries[];
  panes: PaneInfo[];
  activeTicker: string;
  chartConfig: ChartConfig;
  layoutMode: string;
  indicatorsMap: Record<number, ActiveIndicators>;
}

export interface BuiltSavedChart {
  state: SavedChartState;
  /** What is on the price pane, in order: "Heikin-Ashi", "SMA 200", "rsi 14". */
  drawn: string[];
  /** The expressions drawn as the engine's own line (the Alert indicator), not as one of Charts' indicators. */
  engine: string[];
  /** What Charts can't draw at all. */
  omitted: string[];
  /** Valuation keys the expressions read: a valuation is a pane (a metric), never a line on the price. */
  valuations: string[];
  /** The indicators on each metric pane asked for, as `drawn` / `engine` / `omitted` / `valuations` are the price's.
   *  `onCandlesOnly`: the expressions Charts would draw as one of its indicators that it draws on candles alone, so
   *  on a metric's line (closes only) not at all (ChartPane: a registry indicator on a pane without candles draws
   *  only when it `worksOnCloseOnly`, or reads the bars it is given, `ownCandles`). */
  panes: { metric: string; drawn: string[]; engine: string[]; omitted: string[]; valuations: string[]; onCandlesOnly: string[] }[];
}

function switchIndicators(sw: SavedChartSpec["switches"]): HandoffIndicator[] {
  const out: HandoffIndicator[] = [];
  if (sw.heikinAshi) {
    const smooth = sw.heikinAshi === true ? 0 : Math.max(0, (HA_SMOOTH_TYPES as readonly string[]).indexOf(sw.heikinAshi.smooth));
    out.push({ kind: "flag", field: "heikinAshi", ...(smooth > 0 && sw.heikinAshi !== true ? { params: { smooth, period: sw.heikinAshi.period } } : {}) });
  }
  if (sw.vwap) out.push({ kind: "flag", field: "vwap" });
  if (sw.fibLevels) out.push({ kind: "flag", field: "fibLevels" });
  if (sw.autoTrendlines) out.push({ kind: "flag", field: "autoTrendlines" });
  return out;
}

/** The expressions Charts would draw as one of its indicators that it draws on candles alone, so on a line (a metric's
 *  pane, a wall's tile: closes only) not at all. ChartPane draws a registry indicator on a pane without candles only
 *  when it `worksOnCloseOnly`, or reads the bars it is given (`ownCandles`: the Alert indicator). */
export function onCandlesOnlyOf(expressions: readonly string[]): string[] {
  return expressions.filter((e) => conditionIndicators([e]).indicators.some((d) => {
    if (d.kind !== "registry") return false;
    const def = getIndicatorDef(d.id);
    return !(def?.worksOnCloseOnly || def?.ownCandles);
  }));
}

export function buildSavedChart(spec: SavedChartSpec): BuiltSavedChart {
  const ticker = spec.ticker.trim();
  if (!ticker) throw new Error("a chart needs a ticker");
  const metrics = [...new Set(spec.metrics.map((m) => m.trim()).filter(Boolean))];
  if (metrics[0] !== PRICE_METRIC) throw new Error(`a chart's first pane is the price ("${PRICE_METRIC}"): the indicators are drawn on it`);
  // A plain name, or a pair of two ("A/B", Charts' pair target), is its own display name (Dashboard's
  // tickerDisplayName: only a basket, or a pair with a basket leg, has another).
  const { panes, series } = viewLayout(ticker, ticker, metrics);
  const pricePane = panes[0];
  if (spec.log) pricePane.log = true;

  const read = conditionIndicators(spec.expressions);
  const applied = applyHandoffIndicators({}, [...switchIndicators(spec.switches), ...read.indicators]);
  const indicatorsMap: Record<number, ActiveIndicators> = applied.applied ? { [pricePane.id]: applied.ind } : {};
  // A metric pane's indicators go where Charts' hand-off puts a research run's on the metric it ran on: that metric's
  // pane of this name (lib/handoffApply handoffTargetPane), added as the hand-off adds them.
  const onPanes: BuiltSavedChart["panes"] = [];
  for (const pi of spec.paneIndicators ?? []) {
    const target = handoffTargetPane(panes, seriesByPaneOf(panes, series), ticker, { kind: "metric", metric: pi.metric });
    if (!target || target.id === pricePane.id) throw new Error(`no pane of the chart plots ${pi.metric}: name it in its metrics`);
    const r = conditionIndicators(pi.expressions);
    const a = applyHandoffIndicators(indicatorsMap[target.id] ?? {}, r.indicators);
    if (a.applied) indicatorsMap[target.id] = a.ind;
    onPanes.push({ metric: pi.metric, drawn: a.labels, engine: r.engine, omitted: r.omitted, valuations: r.valuations ?? [], onCandlesOnly: onCandlesOnlyOf(pi.expressions) });
  }
  // Names compared, each as "+ Add stock" adds it to the chart as it stands, with the ids the page would hand out: the
  // next pane id, and a series id no other series has (Dashboard uniqueSeriesId). The data is Charts' to fetch.
  let layout: ComparedLayout = { panes, series, indicatorsMap };
  for (const c of spec.compared ?? []) {
    const sym = c.ticker.trim().toUpperCase();
    const ids = new Set(layout.series.map((s) => s.id));
    let seq = layout.series.length + 1;
    while (ids.has(`${sym}:close:${seq}`)) seq++;
    layout = withComparedStock(layout, {
      sym, data: [], mode: c.mode, copyIndicators: c.copyIndicators, srcPaneId: pricePane.id,
      paneId: Math.max(...layout.panes.map((p) => p.id)) + 1, seriesId: `${sym}:close:${seq}`, displayName: sym, stockLabel: c.label,
    });
  }
  return {
    state: {
      plottedSeries: layout.series,
      panes: layout.panes,
      activeTicker: ticker,
      chartConfig: {
        ...CHART_CONFIG_DEFAULTS,
        chartType: spec.chartType,
        showVolume: spec.showVolume,
        // No frequency is daily bars, as a fresh Charts page has it.
        ...(spec.frequency !== "daily" ? { frequency: spec.frequency } : {}),
      },
      layoutMode: LAYOUT_DEFAULT,
      indicatorsMap: layout.indicatorsMap,
    },
    drawn: applied.labels,
    engine: read.engine,
    omitted: read.omitted,
    valuations: read.valuations ?? [],
    panes: onPanes,
  };
}
