// Scanner → Charts (reit-viz/docs/scan-to-charts-plan.md; phase 2: scan-view-full-charts-plan.md). The scan view on
// the Charts tab: one of Charts' own charts (ChartPane) per timeframe the scan read, on the alert engine's bars, every
// bar the alert database holds. Its indicators are Charts' own where Charts gives the engine's numbers
// (scan-presets.ts), the engine's line where it doesn't. The numbers the conditions compare with are levels on their
// panes; shading marks where that timeframe's conditions held, a line the bar the scan read. The strip on top gives
// each condition's reading there: the engine's, from the scan's own window, with Charts' beside it if it differs.
//
// It sits over Charts, which stays loaded and keeps saving the user's own layout underneath. Nothing here goes into
// that layout: the charts have pane ids of their own (9000x), drawing events of their own (eventScope
// "scan-view:<tf>"), and only the indicator setup per timeframe is remembered (D2, server pref `scan-view:v1`).
// Close shows the layout again; Back returns to the Scanner with its results.

import * as React from "react";
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import { ArrowLeft, Check, Layers, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ChartPane, { withSubTransform, type ActiveIndicators, type DrawnLine } from "@/components/ChartPane";
import IndicatorsPanel, { type PanelPane } from "@/components/IndicatorsPanel";
import { DrawToolControls, RangeButtons } from "@/components/DrawToolbar";
import { deleteIndicatorBadge, paneGroups } from "@/lib/indicatorInstances";
import { PANE_INDICATORS } from "@/lib/indicatorRegistry";
import type { RegimeBand } from "@/lib/regimeShading";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import type { ChartConfig, PlottedSeries } from "@/pages/Dashboard";
import { getIndicatorSeries } from "@/stock-alerts/actions/scanner-actions";
import { useTimeView } from "@/lib/timeZone";
import { formatBarDay, formatHourlyBar, type TimeView } from "@/lib/timeFormat";
import type { Timeframe } from "../../../../../server/stockAlerts/gen/price/v1/price";
import {
  SCAN_CHART_MAX_BARS,
  SCAN_CHART_TF_ENUM,
  SCAN_CHART_TF_NAME,
  formatReading,
  paneConditions,
  paneHeld,
  readIndex,
  readingsAt,
  scanVerdict,
  shortCondition,
  type ScanChartData,
  type ScanChartPane,
  type ScanChartSpec,
  type ScanChartTf,
} from "../scan-charts";
import {
  ENGINE_LINE_COLORS,
  chartsValueAt,
  linePoints,
  readbackFor,
  scanPresets,
  stripPresets,
  type ScanPresets,
} from "../scan-presets";
import { linkedCrosshairTime } from "./linked-crosshair";

const HELD = "rgba(16, 185, 129, 0.13)";
const PANE_ID: Record<ScanChartTf, number> = { "1h": 90001, "1d": 90002, "1wk": 90003, "1mo": 90004 };
const FREQ: Record<ScanChartTf, NonNullable<ChartConfig["frequency"]>> = { "1h": "hourly", "1d": "daily", "1wk": "weekly", "1mo": "monthly" };
const DEFAULT_RANGE: Record<ScanChartTf, string> = { "1h": "3M", "1d": "1Y", "1wk": "5Y", "1mo": "Max" };
/** The indicator setup remembered per timeframe (choice D2). */
export const SCAN_VIEW_PREF = "scan-view:v1";
type SavedSetups = { v: 1; byTf: Partial<Record<ScanChartTf, ActiveIndicators>> };
/** Charts' built-in indicators drawn in panes of their own. */
const BUILTIN_PANE_KEYS = ["rsi", "macd", "atr", "roc", "stochastic", "obv"];

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: ScanChartData[]; saved: SavedSetups };

const chartTime = (iso: string, intraday: boolean): string | number => (intraday ? Math.floor(Date.parse(iso) / 1000) : iso.slice(0, 10));

/** Everything one timeframe's chart is drawn from, fixed while the view is open (the indicators apart). */
interface Prepared {
  pane: ScanChartPane;
  data: ScanChartData;
  paneId: number;
  /** A name of its own, so the chart's seeds (trendlines, levels) never mix with the real ticker's on Charts. */
  ticker: string;
  intraday: boolean;
  times: (string | number | null)[];
  ohlc: { time: string | number; open: number; high: number; low: number; close: number }[];
  /** The chart's time axis: the engine's own bars, never viz's daily date list (whose days, weeks and hours aren't
   *  the scan's). ChartPane's shading, drawings and measure tool all read it. */
  axis: (string | number)[];
  series: PlottedSeries[];
  presets: ScanPresets;
  chartConfig: ChartConfig;
  bands: RegimeBand[];
  readIdx: number;
  readTime: string | number | null;
  readLine: { time: string; color: string; label?: string }[];
}

/** The bars where the conditions held, as Charts' shading bands (hourly ones keyed by the hour). */
function heldBands(held: boolean[], data: ScanChartData, times: (string | number | null)[], intraday: boolean): RegimeBand[] {
  const out: RegimeBand[] = [];
  const day = (k: number) => (data.bars[k].time ?? "").slice(0, 10);
  for (let i = 0; i < held.length; ) {
    if (!held[i] || times[i] === null) { i++; continue; }
    let j = i;
    while (j + 1 < held.length && held[j + 1] && times[j + 1] !== null) j++;
    out.push({
      from: day(i), to: day(j), state: 0, label: "",
      fill: HELD, edge: "rgba(16, 185, 129, 0)", text: "rgba(0, 0, 0, 0)",
      ...(intraday ? { fromSec: times[i] as number, toSec: times[j] as number } : {}),
    });
    i = j + 1;
  }
  return out;
}

function prepare(spec: ScanChartSpec, pane: ScanChartPane, data: ScanChartData, saved: ActiveIndicators | undefined): Prepared {
  const intraday = pane.tf === "1h";
  const times = data.bars.map((b) => (b.time ? chartTime(b.time, intraday) : null));
  const ticker = `scan:${spec.name}:${pane.tf}`;
  const presets = scanPresets(data, pane.tf, times, saved ?? {});
  const ohlc = data.bars.flatMap((b, i) => (times[i] === null ? [] : [{ time: times[i]!, open: b.open, high: b.high, low: b.low, close: b.close }]));
  const close: PlottedSeries = {
    id: `scan-close-${pane.tf}`, ticker, metric: "close", color: "#64748b", paneIndex: 0, visible: true,
    label: spec.name, data: ohlc.map((b) => ({ time: b.time as string, value: b.close })),
  };
  // The engine's own lines on the candles: on the candles' scale, named as the engine names them.
  const overlays: PlottedSeries[] = presets.engineLines
    .filter((l) => l.line.pane === "price")
    .map((l, i) => ({
      id: `scan-engine-${pane.tf}-${i}`, ticker, metric: l.line.label, color: ENGINE_LINE_COLORS[i % ENGINE_LINE_COLORS.length],
      paneIndex: 0, visible: true, sharedScale: true, label: `${l.line.label} (engine)`,
      data: linePoints(l.line.values, times) as { time: string; value: number }[],
    }));
  const held = paneHeld(pane, data, spec.groupLogic);
  const readIdx = readIndex(data.bars, pane.tf, spec);
  const readTime = readIdx >= 0 ? times[readIdx] : null;
  return {
    pane, data, paneId: PANE_ID[pane.tf], ticker, intraday, times, ohlc, axis: ohlc.map((b) => b.time), series: [close, ...overlays], presets,
    chartConfig: { chartType: "candlestick", showVolume: false, frequency: FREQ[pane.tf] },
    bands: heldBands(held, data, times, intraday),
    readIdx, readTime,
    // The read bar's line; an hourly axis takes the bar's epoch seconds.
    readLine: readTime === null ? [] : [{ time: readTime as string, color: "#2962FF", label: "read" }],
  };
}

/** How many indicator panes a setup draws under the candles, for the chart's height. */
function subPaneCount(ind: ActiveIndicators, supplied: number): number {
  let n = supplied;
  for (const k of BUILTIN_PANE_KEYS) n += paneGroups(ind, k).length;
  for (const def of PANE_INDICATORS) n += paneGroups(ind, def.id).length;
  return n - (ind.hiddenSubCharts?.length ?? 0);
}

export function ScanChartView({ spec, onClose }: { spec: ScanChartSpec; onClose: () => void }) {
  const tv = useTimeView();
  const [load, setLoad] = React.useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    Promise.all([
      Promise.all(
        spec.panes.map(async (p) => {
          const r = await getIndicatorSeries({
            ticker: spec.ticker,
            ticker2: spec.ticker2,
            timeframe: SCAN_CHART_TF_ENUM[p.tf] as Timeframe,
            conditions: paneConditions(p),
            maxBars: SCAN_CHART_MAX_BARS,
            fullHistory: true,
          });
          if ("error" in r) throw new Error(`${SCAN_CHART_TF_NAME[p.tf]}: ${r.error}`);
          if (!r.bars.length) throw new Error(`${SCAN_CHART_TF_NAME[p.tf]}: no price history for ${spec.name}`);
          return r as ScanChartData;
        }),
      ),
      loadServerPref<SavedSetups>(SCAN_VIEW_PREF).catch(() => null),
    ]).then(
      ([data, saved]) => alive && setLoad({ status: "ready", data, saved: saved?.v === 1 && saved.byTf ? saved : { v: 1, byTf: {} } }),
      (e) => alive && setLoad({ status: "error", message: e instanceof Error ? e.message : String(e) }),
    );
    return () => { alive = false; };
  }, [spec, attempt]);

  const back = () => {
    onClose();
    window.location.hash = spec.from;
  };

  const prepared = React.useMemo(
    () => (load.status === "ready" ? spec.panes.map((p, i) => prepare(spec, p, load.data[i], load.saved.byTf[p.tf])) : []),
    [load, spec],
  );

  // The indicators on each chart: the presets joined to the remembered setup, then whatever the user does.
  const [inds, setInds] = React.useState<Record<number, ActiveIndicators>>({});
  React.useEffect(() => {
    setInds(Object.fromEntries(prepared.map((p) => [p.paneId, p.presets.indicators])));
  }, [prepared]);
  const savedRef = React.useRef<SavedSetups>({ v: 1, byTf: {} });
  React.useEffect(() => {
    if (load.status === "ready") savedRef.current = load.saved;
  }, [load]);
  /** A user's change: draw it, and remember the setup for this timeframe without the scan's presets (D2). */
  const changeIndicators = React.useCallback((paneId: number, ind: ActiveIndicators) => {
    setInds((m) => ({ ...m, [paneId]: ind }));
    const p = prepared.find((x) => x.paneId === paneId);
    if (!p) return;
    savedRef.current = { v: 1, byTf: { ...savedRef.current.byTf, [p.pane.tf]: stripPresets(ind, p.presets) } };
    saveServerPref(SCAN_VIEW_PREF, savedRef.current);
  }, [prepared]);

  // Charts' drawn lines per chart (ChartPane onDrawnLines), for the strip's comparison.
  const drawnRef = React.useRef(new Map<number, Map<string, DrawnLine[]>>());
  const sigRef = React.useRef(new Map<string, string>());
  const [drawnVer, setDrawnVer] = React.useState(0);
  const onDrawn = React.useCallback((paneId: number, where: string, lines: DrawnLine[]) => {
    const sig = lines.map((l) => `${l.key}:${l.data.length}:${l.data[l.data.length - 1]?.value ?? ""}`).join("|");
    const k = `${paneId}|${where}`;
    if (sigRef.current.get(k) === sig) return;
    sigRef.current.set(k, sig);
    let m = drawnRef.current.get(paneId);
    if (!m) drawnRef.current.set(paneId, (m = new Map()));
    m.set(where, lines);
    setDrawnVer((v) => v + 1);
  }, []);

  // E1: the crosshair linked by time across the charts (a day on the daily chart marks its week on the weekly one).
  const chartsRef = React.useRef(new Map<number, IChartApi>());
  // Debug hook, like Charts' window.__chartsPanes: checks read each chart's axis and crosshair from it.
  React.useEffect(() => {
    (window as any).__scanCharts = chartsRef.current;
    return () => { if ((window as any).__scanCharts === chartsRef.current) delete (window as any).__scanCharts; };
  }, []);
  const onChartReady = React.useCallback((paneId: number, chart: IChartApi) => {
    chartsRef.current.set(paneId, chart);
  }, []);
  const onChartDestroyed = React.useCallback((paneId: number) => {
    chartsRef.current.delete(paneId);
  }, []);
  // Only the chart under the pointer leads: a crosshair set on another chart never sets this one's back.
  const hoveredRef = React.useRef<number | null>(null);
  const clearOthers = React.useCallback((paneId: number | null) => {
    for (const [id, chart] of chartsRef.current) {
      if (id === paneId) continue;
      try { chart.clearCrosshairPosition(); } catch { /* removed */ }
    }
  }, []);
  // Mark the hovered chart's time on the others, at that bar's close: on these charts a crosshair set without a price
  // (NaN) draws nothing, and on the first series of a ChartPane (its empty spacer line) neither. A programmatic set
  // fires no crosshairMove (LWC 5.1), so nothing echoes back, and a hover on a sub-pane arrives through
  // onSubCrosshairSync instead.
  const linkFrom = React.useCallback((fromId: number, time: unknown) => {
    if (hoveredRef.current !== fromId) return;
    const from = prepared.find((p) => p.paneId === fromId);
    if (!from) return;
    try {
      for (const to of prepared) {
        if (to === from) continue;
        const other = chartsRef.current.get(to.paneId);
        const s = other?.panes()[0]?.getSeries().find((x) => x.seriesType() === "Candlestick" && x.data().length > 0);
        if (!other || !s) continue;
        const t = time === undefined || time === null ? null : linkedCrosshairTime(time as string | number, from.pane.tf, to.pane.tf, to.times);
        const close = t === null ? undefined : to.data.bars[to.times.lastIndexOf(t)]?.close;
        if (t === null || close === undefined || !Number.isFinite(close)) other.clearCrosshairPosition();
        else other.setCrosshairPosition(close, t as Time, s);
      }
    } catch { /* a chart torn down mid-move */ }
  }, [prepared]);
  React.useEffect(() => {
    if (prepared.length < 2) return;
    const subs: (() => void)[] = [];
    for (const from of prepared) {
      const chart = chartsRef.current.get(from.paneId);
      if (!chart) continue;
      const handler = (param: MouseEventParams<Time>) => linkFrom(from.paneId, param.time);
      chart.subscribeCrosshairMove(handler);
      subs.push(() => { try { chart.unsubscribeCrosshairMove(handler); } catch { /* removed */ } });
    }
    return () => subs.forEach((u) => u());
  }, [prepared, drawnVer, linkFrom]);

  // Tools: one colour and measure setting for the view, a tool and a range per chart.
  const [tools, setTools] = React.useState<Record<number, string>>({});
  const [ranges, setRanges] = React.useState<Record<number, string>>({});
  const [drawColor, setDrawColor] = React.useState("#f59e0b");
  const [measureShade, setMeasureShade] = React.useState(true);
  const [measureMagnet, setMeasureMagnet] = React.useState(false);
  const [panelPane, setPanelPane] = React.useState<number | null>(null);

  const { verdict } = React.useMemo(() => {
    if (!prepared.length) return { verdict: null };
    // A timeframe with no conditions doesn't vote; one whose read bar is missing can't answer.
    const votes = prepared.flatMap((p) => {
      if (!p.pane.groups.length) return [];
      const held = paneHeld(p.pane, p.data, spec.groupLogic);
      return [p.readIdx >= 0 ? held[p.readIdx] : null];
    });
    return { verdict: scanVerdict(votes, spec.groupLogic) };
  }, [prepared, spec]);

  const panelPanes: PanelPane<number>[] = prepared.map((p) => ({ id: p.paneId, label: SCAN_CHART_TF_NAME[p.pane.tf] }));

  return (
    <div className="flex h-full min-h-0 bg-background" data-testid="scan-chart-view">
      <div className="h-full min-w-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/95 px-4 py-2 backdrop-blur">
          <Button variant="ghost" size="sm" onClick={back} data-testid="scan-chart-back">
            <ArrowLeft className="mr-1 h-4 w-4" /> Back to Scanner
          </Button>
          <div className="min-w-0">
            <div className="truncate font-semibold">
              {spec.name}
              <span className="font-normal text-muted-foreground"> · {spec.label ?? "Scanner result"}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              The scan's own bars, every one the alert database holds. Shaded: bars where that timeframe's conditions held.
            </div>
          </div>
          <Button variant="outline" size="sm" className="ml-auto" onClick={onClose} data-testid="scan-chart-close" title="Show your own Charts layout again">
            <X className="mr-1 h-4 w-4" /> Close
          </Button>
        </div>

        {load.status === "loading" && (
          <div className="p-6 text-sm text-muted-foreground" data-testid="scan-chart-loading">
            Loading {spec.panes.map((p) => SCAN_CHART_TF_NAME[p.tf].toLowerCase()).join(" and ")} bars for {spec.name}…
          </div>
        )}
        {load.status === "error" && (
          <div className="m-4 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive" data-testid="scan-chart-error">
            <div>Couldn't load the scan's charts. {load.message}</div>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
              <RotateCw className="mr-1 h-4 w-4" /> Try again
            </Button>
          </div>
        )}
        {load.status === "ready" && (
          <>
            <div className="space-y-1.5 border-b px-4 py-3 text-xs" data-testid="scan-chart-strip">
              <div className="text-sm">
                {verdict === null ? (
                  <span className="text-muted-foreground">The engine didn't answer every condition on these bars.</span>
                ) : verdict ? (
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">Passes the scan on the bars marked below.</span>
                ) : (
                  <span className="font-medium text-rose-700 dark:text-rose-400">Doesn't pass the scan on the bars marked below.</span>
                )}
                {spec.panes.length > 1 && (
                  <span className="text-muted-foreground">{spec.groupLogic === "OR" ? " (any timeframe may pass)" : " (every timeframe must pass)"}</span>
                )}
              </div>
              {prepared.map((p) => (
                <StripRow key={p.pane.tf} p={p} ind={inds[p.paneId]} drawn={drawnRef.current.get(p.paneId)} drawnVer={drawnVer} tv={tv} />
              ))}
            </div>
            <div className="space-y-4 p-4">
              {prepared.map((p) => {
                const ind = inds[p.paneId] ?? p.presets.indicators;
                const subs = subPaneCount(ind, p.presets.supplied.length);
                const tool = p.intraday ? "none" : tools[p.paneId] ?? "none";
                return (
                  <section
                    key={p.pane.tf}
                    className="rounded-lg border"
                    data-testid={`scan-chart-${p.pane.tf}`}
                    onPointerEnter={() => { hoveredRef.current = p.paneId; }}
                    onPointerLeave={() => { hoveredRef.current = null; clearOthers(p.paneId); }}
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2 text-xs">
                      <span className="text-sm font-semibold">{SCAN_CHART_TF_NAME[p.pane.tf]}</span>
                      <span className="text-muted-foreground">{p.data.bars.length.toLocaleString()} bars</span>
                      <RangeButtons value={ranges[p.paneId] ?? DEFAULT_RANGE[p.pane.tf]} onChange={(r) => setRanges((m) => ({ ...m, [p.paneId]: r }))} testIdPrefix={`scan-${p.pane.tf}-`} />
                      <DrawToolControls
                        activeTool={tool}
                        onTool={(t) => setTools((m) => ({ ...m, [p.paneId]: t }))}
                        drawColor={drawColor}
                        onDrawColor={setDrawColor}
                        measureShade={measureShade}
                        onMeasureShade={setMeasureShade}
                        measureMagnet={measureMagnet}
                        onMeasureMagnet={setMeasureMagnet}
                        scope={`scan-view:${p.pane.tf}`}
                        testIdPrefix={`scan-${p.pane.tf}-`}
                        disabled={p.intraday}
                        disabledTitle="Drawing and measuring aren't available on hourly charts yet, as on Charts' 1H."
                      />
                      <Button
                        variant={panelPane === p.paneId ? "secondary" : "outline"}
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setPanelPane((cur) => (cur === p.paneId ? null : p.paneId))}
                        data-testid={`scan-chart-${p.pane.tf}-indicators`}
                      >
                        <Layers className="mr-1 h-3.5 w-3.5" /> Indicators
                      </Button>
                      {p.presets.engineLines.map((l) => (
                        <span key={l.line.label} className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground" title={`The engine's own line: ${l.why}`}>
                          {l.line.label} (engine)
                        </span>
                      ))}
                    </div>
                    <div style={{ height: 460 + 150 * Math.max(0, subs) }}>
                      <ChartPane
                        paneId={p.paneId}
                        paneLabel={`${spec.name} · ${SCAN_CHART_TF_NAME[p.pane.tf]}`}
                        patternsScope="scan-view"
                        eventScope={`scan-view:${p.pane.tf}`}
                        hideValuationAsOf
                        hideFreqChip
                        series={p.series}
                        ohlcData={p.ohlc}
                        activeTicker={p.ticker}
                        chartConfig={p.chartConfig}
                        intraday={p.intraday}
                        spacerTimes={p.axis}
                        activeIndicators={ind}
                        timeRange={ranges[p.paneId] ?? DEFAULT_RANGE[p.pane.tf]}
                        activeTool={tool}
                        drawColor={drawColor}
                        measureShade={measureShade}
                        measureMagnet={measureMagnet}
                        regimeBands={p.bands}
                        macroEventLines={p.readLine}
                        suppliedPanes={p.presets.supplied}
                        onDrawnLines={(where, lines) => onDrawn(p.paneId, where, lines)}
                        onCloseSubIndicator={(type) => changeIndicators(p.paneId, deleteIndicatorBadge(ind, { kind: "sub", key: type }))}
                        onToggleHideSubIndicator={(type) => {
                          const hidden = ind.hiddenSubCharts ?? [];
                          const next = hidden.includes(type) ? hidden.filter((t) => t !== type) : [...hidden, type];
                          changeIndicators(p.paneId, { ...ind, hiddenSubCharts: next.length ? next : undefined });
                        }}
                        onReorderSubChart={(order) => changeIndicators(p.paneId, { ...ind, subPaneOrder: order })}
                        onSubTransformChange={(type, s) => changeIndicators(p.paneId, withSubTransform(ind, type, s))}
                        onChartReady={onChartReady}
                        onChartDestroyed={onChartDestroyed}
                        onSubCrosshairSync={prepared.length > 1 ? linkFrom : undefined}
                      />
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
      {load.status === "ready" && panelPane !== null && inds[panelPane] && (
        <IndicatorsPanel<number>
          panes={panelPanes}
          indicatorsMap={inds}
          activePaneId={panelPane}
          onSelectPane={(id) => setPanelPane(id)}
          onChangeIndicators={changeIndicators}
          onApplyToAllPanes={(ind) => prepared.forEach((p) => changeIndicators(p.paneId, ind))}
          onClose={() => setPanelPane(null)}
          frequency={FREQ[prepared.find((p) => p.paneId === panelPane)?.pane.tf ?? "1d"]}
          patternsScope="scan-view"
        />
      )}
    </div>
  );
}

function StripRow({ p, ind, drawn, drawnVer, tv }: {
  p: Prepared; ind: ActiveIndicators | undefined; drawn: Map<string, DrawnLine[]> | undefined; drawnVer: number; tv: TimeView;
}) {
  const bar = p.readIdx >= 0 ? p.data.bars[p.readIdx] : null;
  const readings = React.useMemo(() => readingsAt(p.data, p.readIdx), [p]);
  // Charts' value of each carried operand at the read bar, from the line it drew.
  const charts = React.useMemo(() => {
    const out = new Map<string, number | null>();
    if (!ind || !drawn || p.readTime === null) return out;
    for (const [label, preset] of Object.entries(p.presets.linked)) {
      const rb = readbackFor(preset, ind);
      out.set(label, rb ? chartsValueAt(rb, drawn, p.readTime) : null);
    }
    return out;
    // drawnVer: the drawn lines arrive after the chart renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, ind, drawn, drawnVer]);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={`scan-chart-strip-${p.pane.tf}`}>
      <span className="font-medium">{SCAN_CHART_TF_NAME[p.pane.tf]}</span>
      <span className="text-muted-foreground">
        {bar?.time
          ? `· read ${p.intraday ? formatHourlyBar(Date.parse(bar.time) / 1000, tv) : formatBarDay(bar.time)}`
          : "· the match is older than these bars"}
      </span>
      {readings.length === 0 && <span className="text-muted-foreground">· no conditions on this timeframe</span>}
      {readings.map((r) => (
        <span
          key={r.condition}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
            r.passed === null ? "bg-muted text-muted-foreground" : r.passed ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-rose-500/15 text-rose-800 dark:text-rose-300"
          }`}
          title={r.condition}
        >
          {r.passed ? <Check className="h-3 w-3" /> : r.passed === false ? <X className="h-3 w-3" /> : null}
          <span className="font-mono">{shortCondition(r.condition)}</span>
          {r.values.length > 0 && (
            <span className="font-semibold">
              → {r.values.map((v, i) => {
                const c = charts.get(v.label);
                const differs = c !== undefined && c !== null && formatReading(c) !== formatReading(v.value);
                return (
                  <React.Fragment key={`${v.label}-${i}`}>
                    {i > 0 && ", "}
                    {r.values.length > 1 && `${v.label} `}
                    {formatReading(v.value)}
                    {differs && (
                      <span
                        className="ml-1 font-normal text-amber-700 dark:text-amber-300"
                        title="The scan read the first number, on its own window of bars. Charts' line, drawn over every bar, reads the second here."
                        data-testid="scan-chart-charts-differs"
                      >
                        (Charts {formatReading(c)})
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}
