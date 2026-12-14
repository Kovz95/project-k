// Scanner → Charts (reit-viz/docs/scan-to-charts-plan.md): the scan view on the Charts tab. One chart per
// timeframe the scan read, on the alert engine's own bars, with the engine's own line for every indicator the
// conditions read, a dashed line at each number they compare with, shading where the timeframe's conditions held,
// and a mark on the bar the scan read. The strip on top gives each condition's reading and answer there.
//
// It sits over Charts, which stays loaded and keeps saving the user's own layout underneath: Close shows that
// again, and Back returns to the Scanner with its results.

import * as React from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  ColorType,
  createSeriesMarkers,
  type Time,
  type IChartApi,
} from "lightweight-charts";
import { ArrowLeft, Check, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getIndicatorSeries } from "@/stock-alerts/actions/scanner-actions";
import { applyHourlyTimeLabels } from "@/lib/chartTimeAxis";
import { useTimeView } from "@/lib/timeZone";
import { formatBarDay, formatHourlyBar, type TimeView } from "@/lib/timeFormat";
import type { Timeframe } from "../../../../../server/stockAlerts/gen/price/v1/price";
import {
  SCAN_CHART_MAX_BARS,
  SCAN_CHART_TF_ENUM,
  SCAN_CHART_TF_NAME,
  conditionLevels,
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
} from "../scan-charts";

// Vivid colours that read on both light and dark backgrounds (the Scanner's chart uses the same).
const PALETTE = ["#2962FF", "#FF6D00", "#00C853", "#AA00FF", "#00B8D4", "#D500F9", "#FFD600", "#6D4C41"];
const HELD = "rgba(16, 185, 129, 0.13)";

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: ScanChartData[] };

/** A CSS colour (hsl(var(--foreground))) as rgb() for the chart library. */
function cssColor(css: string): string {
  if (typeof document === "undefined") return "rgb(113, 113, 122)";
  const div = document.createElement("div");
  div.style.cssText = `color: ${css}; position: absolute; visibility: hidden;`;
  document.body.appendChild(div);
  const c = getComputedStyle(div).color;
  document.body.removeChild(div);
  return c && /^rgb/.test(c) ? c : "rgb(113, 113, 122)";
}

const chartTime = (iso: string, intraday: boolean): Time =>
  (intraday ? Math.floor(Date.parse(iso) / 1000) : iso.slice(0, 10)) as Time;

export function ScanChartView({ spec, onClose }: { spec: ScanChartSpec; onClose: () => void }) {
  const tv = useTimeView();
  const [load, setLoad] = React.useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    setLoad({ status: "loading" });
    Promise.all(
      spec.panes.map(async (p) => {
        const r = await getIndicatorSeries({
          ticker: spec.ticker,
          ticker2: spec.ticker2,
          timeframe: SCAN_CHART_TF_ENUM[p.tf] as Timeframe,
          conditions: paneConditions(p),
          maxBars: SCAN_CHART_MAX_BARS,
        });
        if ("error" in r) throw new Error(`${SCAN_CHART_TF_NAME[p.tf]}: ${r.error}`);
        if (!r.bars.length) throw new Error(`${SCAN_CHART_TF_NAME[p.tf]}: no price history for ${spec.name}`);
        return r as ScanChartData;
      }),
    ).then(
      (data) => alive && setLoad({ status: "ready", data }),
      (e) => alive && setLoad({ status: "error", message: e instanceof Error ? e.message : String(e) }),
    );
    return () => { alive = false; };
  }, [spec, attempt]);

  const back = () => {
    onClose();
    window.location.hash = spec.from;
  };

  // Memoised: the charts rebuild when these change.
  const { reads, held, verdict } = React.useMemo(() => {
    if (load.status !== "ready") return { reads: [] as number[], held: [] as boolean[][], verdict: null };
    const reads = spec.panes.map((p, i) => readIndex(load.data[i].bars, p.tf, spec));
    const held = spec.panes.map((p, i) => paneHeld(p, load.data[i], spec.groupLogic));
    // A timeframe with no conditions doesn't vote; one whose read bar is missing can't answer.
    const votes = spec.panes.flatMap((p, i) => (p.groups.length ? [reads[i] >= 0 ? held[i][reads[i]] : null] : []));
    return { reads, held, verdict: scanVerdict(votes, spec.groupLogic) };
  }, [load, spec]);
  const height = spec.panes.length === 1 ? 600 : spec.panes.length === 2 ? 470 : 400;

  return (
    <div className="h-full overflow-y-auto bg-background" data-testid="scan-chart-view">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b bg-background/95 px-4 py-2 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={back} data-testid="scan-chart-back">
          <ArrowLeft className="mr-1 h-4 w-4" /> Back to Scanner
        </Button>
        <div className="min-w-0">
          <div className="truncate font-semibold">
            {spec.name}
            <span className="font-normal text-muted-foreground"> · {spec.label ?? "Scanner result"}</span>
          </div>
          <div className="text-xs text-muted-foreground">
            The scan's own bars and readings, from the alert engine. Shaded: bars where that timeframe's conditions held.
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
            {spec.panes.map((p, i) => (
              <StripRow key={p.tf} pane={p} data={load.data[i]} idx={reads[i]} tv={tv} />
            ))}
          </div>
          <div className="space-y-4 p-4">
            {spec.panes.map((p, i) => (
              <TimeframeChart key={p.tf} name={spec.name} pane={p} data={load.data[i]} held={held[i]} idx={reads[i]} height={height} tv={tv} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function StripRow({ pane, data, idx, tv }: { pane: ScanChartPane; data: ScanChartData; idx: number; tv: TimeView }) {
  const intraday = pane.tf === "1h";
  const bar = idx >= 0 ? data.bars[idx] : null;
  const readings = readingsAt(data, idx);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={`scan-chart-strip-${pane.tf}`}>
      <span className="font-medium">{SCAN_CHART_TF_NAME[pane.tf]}</span>
      <span className="text-muted-foreground">
        {bar?.time
          ? `· read ${intraday ? formatHourlyBar(Date.parse(bar.time) / 1000, tv) : formatBarDay(bar.time)}`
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
              → {r.values.length === 1 ? formatReading(r.values[0].value) : r.values.map((v) => `${v.label} ${formatReading(v.value)}`).join(", ")}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

function TimeframeChart({ name, pane, data, held, idx, height, tv }: {
  name: string; pane: ScanChartPane; data: ScanChartData; held: boolean[]; idx: number; height: number; tv: TimeView;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const chartRef = React.useRef<IChartApi | null>(null);
  const intraday = pane.tf === "1h";

  // Each line's colour, and the numbers its conditions compare it with.
  const lines = React.useMemo(() => {
    const levels = new Map<string, number[]>();
    for (const t of data.conditions) {
      for (const { operand, level } of conditionLevels(t.condition, t.operands)) {
        const l = levels.get(operand) ?? [];
        if (!l.includes(level)) l.push(level);
        levels.set(operand, l);
      }
    }
    return data.series.map((s, i) => ({ ...s, color: PALETTE[i % PALETTE.length], levels: levels.get(s.label) ?? [] }));
  }, [data]);

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const bars = data.bars.filter((b) => b.time);
    const times = bars.map((b) => chartTime(b.time!, intraday));
    const text = cssColor("hsl(var(--foreground))");
    const border = cssColor("hsl(var(--border))");
    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: text },
      grid: { vertLines: { color: border }, horzLines: { color: border } },
      width: el.clientWidth,
      height,
      timeScale: { timeVisible: intraday, secondsVisible: false, borderColor: border, rightOffset: 6 },
      rightPriceScale: { borderColor: border },
    });
    chartRef.current = chart;
    if (intraday) applyHourlyTimeLabels(chart, tv);

    // Shading behind the candles: the bars where this timeframe's conditions all held.
    const shade = chart.addSeries(HistogramSeries, { priceScaleId: "held", lastValueVisible: false, priceLineVisible: false, base: 0 });
    shade.priceScale().applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    shade.setData(bars.map((_, i) => (held[i] ? { time: times[i], value: 1, color: HELD } : { time: times[i] })));

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: "rgba(34, 171, 148, 1)", downColor: "rgba(255, 82, 82, 1)",
      borderUpColor: "rgba(34, 171, 148, 1)", borderDownColor: "rgba(255, 82, 82, 1)",
      wickUpColor: "rgba(34, 171, 148, 1)", wickDownColor: "rgba(255, 82, 82, 1)",
    });
    candles.setData(bars.map((b, i) => ({ time: times[i], open: b.open, high: b.high, low: b.low, close: b.close })));

    // The engine's lines: on the candles, or in a pane of their own per kind (all the RSI-type lines together).
    const paneOf = new Map<string, number>();
    for (const l of lines) {
      let at = 0;
      if (l.pane !== "price") {
        if (!paneOf.has(l.pane)) paneOf.set(l.pane, paneOf.size + 1);
        at = paneOf.get(l.pane)!;
      }
      const s = chart.addSeries(LineSeries, { color: l.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: l.label }, at);
      s.setData(l.values.flatMap((v, i) => (v === null || i >= times.length ? [] : [{ time: times[i], value: v }])));
      for (const level of l.levels) {
        s.createPriceLine({ price: level, color: l.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      }
    }
    try {
      chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1.4));
    } catch { /* an older chart library has no panes API */ }

    if (idx >= 0 && idx < times.length) {
      try {
        createSeriesMarkers(candles, [{ time: times[idx], position: "aboveBar", color: "#2962FF", shape: "arrowDown", text: "read" }]);
      } catch { /* markers API differs: skip */ }
    }
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
    // tv: the hourly labels follow the effect below without rebuilding the chart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, lines, held, idx, height, intraday]);

  React.useEffect(() => {
    if (chartRef.current && intraday) applyHourlyTimeLabels(chartRef.current, tv);
  }, [tv, intraday]);

  const at = idx >= 0 ? idx : data.bars.length - 1;
  return (
    <section className="rounded-lg border" data-testid={`scan-chart-${pane.tf}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-xs">
        <span className="text-sm font-semibold">{SCAN_CHART_TF_NAME[pane.tf]}</span>
        <span className="text-muted-foreground">{name} · {data.bars.length} bars, the ones the scan loaded</span>
        {lines.map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded-sm" style={{ backgroundColor: l.color }} />
            <span className="font-mono">{l.label}</span>
            <span className="font-semibold">{formatReading(l.values[at] ?? null)}</span>
          </span>
        ))}
        {lines.length === 0 && <span className="text-muted-foreground">No indicator lines: the conditions read price only.</span>}
      </div>
      <div ref={box} className="w-full" style={{ height }} />
    </section>
  );
}
