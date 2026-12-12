// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerResultChart.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  createSeriesMarkers,
  type Time,
  type IChartApi,
} from "lightweight-charts";
import type { ChartBar, ChartSeries } from "@/stock-alerts/actions/scanner-actions";
import { Timeframe } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import { applyHourlyTimeLabels } from "@/lib/chartTimeAxis";
import { useTimeView } from "@/lib/timeZone";
import { useIndicatorSeries } from "@/stock-alerts/lib/hooks/useIndicatorSeries";
import { Button } from "@/stock-alerts/components/ui/button";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";

// Vivid colors that read on both light and dark backgrounds.
const PALETTE = [
  "#2962FF", "#FF6D00", "#00C853", "#AA00FF",
  "#00B8D4", "#D500F9", "#FFD600", "#6D4C41",
];

const RANGES: { label: string; months: number | null }[] = [
  { label: "1M", months: 1 },
  { label: "3M", months: 3 },
  { label: "6M", months: 6 },
  { label: "1Y", months: 12 },
  { label: "All", months: null },
];

function toChartTime(iso: string): string {
  const d = new Date(iso);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toChartTimeUTC(iso: string): number {
  return Math.floor(new Date(iso).getTime() / 1000);
}

/** Resolve a CSS color (e.g. hsl(var(--foreground))) to rgb(r,g,b) for the chart. */
function resolveCssColor(cssColor: string): string {
  if (typeof document === "undefined") return "rgb(113, 113, 122)";
  const div = document.createElement("div");
  div.style.cssText = `color: ${cssColor}; position: absolute; visibility: hidden;`;
  document.body.appendChild(div);
  const computed = getComputedStyle(div).color;
  document.body.removeChild(div);
  return computed && /^rgb/.test(computed) ? computed : "rgb(113, 113, 122)";
}

/** An extra marker to draw on the candles at a given bar (ISO time). */
export type ChartMarker = {
  time: string;
  text: string;
  color: string;
  position: "aboveBar" | "belowBar";
  shape: "circle" | "square" | "arrowUp" | "arrowDown";
};

type Props = {
  ticker: string;
  timeframe: Timeframe;
  conditions: string[];
  matchDate: string | null;
  enabled: boolean;
  /** Trailing bars to fetch; omit for the server default (~3 years daily). */
  maxBars?: number;
  /** Additional markers (e.g. analog legs) drawn on the price candles. */
  markers?: ChartMarker[];
};

export function ScannerResultChart({ ticker, timeframe, conditions, matchDate, enabled, maxBars, markers }: Props) {
  const { data, isPending, error } = useIndicatorSeries({ ticker, timeframe, conditions, enabled, maxBars });

  const chartRef = React.useRef<HTMLDivElement>(null);
  const chartInstance = React.useRef<IChartApi | null>(null);
  const timesRef = React.useRef<Time[]>([]);
  const barsRef = React.useRef<ChartBar[]>([]);
  const markersApiRef = React.useRef<ReturnType<typeof createSeriesMarkers<Time>> | null>(null);
  const isIntraday = timeframe === Timeframe.TIMEFRAME_HOURLY;
  const tv = useTimeView();

  const defaultRange = isIntraday ? 3 : timeframe === Timeframe.TIMEFRAME_WEEKLY ? null : 12;
  const [range, setRange] = React.useState<number | null>(defaultRange);

  const result = data && !("error" in data) ? data : null;
  const fetchError = data && "error" in data ? data.error : error ? String(error) : null;

  // Colored legend metadata (index-aligned to the fetched series).
  const legend = React.useMemo(() => {
    if (!result) return [] as { label: string; color: string }[];
    return result.series.map((s, i) => ({ label: s.label, color: PALETTE[i % PALETTE.length] }));
  }, [result]);

  const applyRange = React.useCallback((months: number | null) => {
    const chart = chartInstance.current;
    const times = timesRef.current;
    const bars = barsRef.current;
    if (!chart || times.length === 0) return;
    if (months == null) {
      chart.timeScale().fitContent();
      return;
    }
    const lastISO = bars[bars.length - 1]?.time;
    if (!lastISO) {
      chart.timeScale().fitContent();
      return;
    }
    const cutoff = new Date(lastISO);
    cutoff.setMonth(cutoff.getMonth() - months);
    const cutoffMs = cutoff.getTime();
    let idx = bars.findIndex((b) => b.time && new Date(b.time).getTime() >= cutoffMs);
    if (idx < 0) idx = 0;
    chart.timeScale().setVisibleRange({ from: times[idx], to: times[times.length - 1] });
  }, []);

  React.useEffect(() => {
    if (!chartRef.current || !result || result.bars.length === 0) return;

    const bars = result.bars;
    const times: Time[] = bars.map((b) =>
      (isIntraday ? toChartTimeUTC(b.time!) : toChartTime(b.time!)) as Time
    );
    timesRef.current = times;
    barsRef.current = bars;

    const textColor = resolveCssColor("hsl(var(--foreground))");
    const borderColor = resolveCssColor("hsl(var(--border))");

    const chart = createChart(chartRef.current, {
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor },
      grid: { vertLines: { color: borderColor }, horzLines: { color: borderColor } },
      width: chartRef.current.clientWidth,
      height: 460,
      timeScale: { timeVisible: isIntraday, secondsVisible: false, borderColor },
      rightPriceScale: { borderColor },
    });
    chartInstance.current = chart;

    // Price candles (pane 0)
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "rgba(34, 171, 148, 1)",
      downColor: "rgba(255, 82, 82, 1)",
      borderDownColor: "rgba(255, 82, 82, 1)",
      borderUpColor: "rgba(34, 171, 148, 1)",
      wickUpColor: "rgba(34, 171, 148, 1)",
      wickDownColor: "rgba(255, 82, 82, 1)",
    });
    candleSeries.setData(
      bars.map((b, i) => ({ time: times[i], open: b.open, high: b.high, low: b.low, close: b.close }))
    );

    // Volume (overlay on pane 0)
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
    });
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
    volSeries.setData(
      bars.map((b, i) => ({
        time: times[i],
        value: b.volume,
        color: b.close >= b.open ? "rgba(34, 171, 148, 0.4)" : "rgba(255, 82, 82, 0.4)",
      }))
    );

    // Indicator lines: overlays on pane 0, oscillators in their own panes.
    const paneIndexByName = new Map<string, number>();
    let nextPane = 1;
    result.series.forEach((s: ChartSeries, i: number) => {
      const color = PALETTE[i % PALETTE.length];
      let paneIndex = 0;
      if (s.pane !== "price") {
        if (!paneIndexByName.has(s.pane)) paneIndexByName.set(s.pane, nextPane++);
        paneIndex = paneIndexByName.get(s.pane)!;
      }
      const line = chart.addSeries(
        LineSeries,
        { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: s.label },
        paneIndex
      );
      const points = s.values
        .map((v, idx) => (v == null ? null : { time: times[idx], value: v }))
        .filter((p): p is { time: Time; value: number } => p !== null);
      line.setData(points);
    });

    // Give the price pane more height than the oscillator panes.
    try {
      const panes = chart.panes();
      panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1));
    } catch { /* older API: ignore */ }

    // Markers plugin (scan-match arrow + any extra markers); populated by the
    // effect below so markers that arrive after the chart is built still show.
    try {
      markersApiRef.current = createSeriesMarkers(candleSeries, []);
    } catch { /* markers API differs: skip */ }

    applyRange(range);

    const handleResize = () => {
      if (chartRef.current && chartInstance.current) {
        chartInstance.current.applyOptions({ width: chartRef.current.clientWidth });
      }
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(chartRef.current);

    return () => {
      ro.disconnect();
      markersApiRef.current = null;
      chart.remove();
      chartInstance.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, isIntraday]);

  // Hourly bars in the chosen zone; daily and weekly ones are dates.
  React.useEffect(() => {
    if (chartInstance.current && isIntraday) applyHourlyTimeLabels(chartInstance.current, tv);
  }, [result, isIntraday, tv]);

  // Markers: the scan-match arrow plus any caller-supplied markers, each
  // snapped to the bar whose date matches (markers on unknown bars are skipped).
  React.useEffect(() => {
    const api = markersApiRef.current;
    const bars = barsRef.current;
    const times = timesRef.current;
    if (!api || bars.length === 0) return;
    const indexOfDate = (iso: string) => {
      if (isIntraday) {
        // matchDate is RFC3339 without millis, bar times are toISOString():
        // compare instants, not strings.
        const ms = Date.parse(iso);
        return Number.isNaN(ms) ? -1 : bars.findIndex((b) => b.time && Date.parse(b.time) === ms);
      }
      const target = iso.slice(0, 10);
      return bars.findIndex((b) => b.time && b.time.slice(0, 10) === target);
    };
    const out: {
      time: Time;
      position: "aboveBar" | "belowBar";
      color: string;
      shape: "circle" | "square" | "arrowUp" | "arrowDown";
      text: string;
    }[] = [];
    if (matchDate) {
      const idx = indexOfDate(matchDate);
      if (idx >= 0) {
        out.push({ time: times[idx], position: "aboveBar", color: "#2962FF", shape: "arrowDown", text: "scan match" });
      }
    }
    for (const m of markers ?? []) {
      const idx = indexOfDate(m.time);
      if (idx >= 0) out.push({ time: times[idx], position: m.position, color: m.color, shape: m.shape, text: m.text });
    }
    // lightweight-charts requires markers in ascending time order.
    out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    try {
      api.setMarkers(out);
    } catch { /* ignore */ }
  }, [result, matchDate, markers, isIntraday]);

  // Re-apply the visible range when the user changes it (without rebuilding).
  React.useEffect(() => {
    applyRange(range);
  }, [range, applyRange]);

  if (fetchError) {
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
        Could not load chart: {fetchError}
      </div>
    );
  }
  if (isPending || !result) {
    return <Skeleton className="h-[460px] w-full" />;
  }
  if (result.bars.length === 0) {
    return (
      <div className="rounded-lg border bg-muted/20 py-12 text-center text-muted-foreground">
        No price history for {ticker}.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {legend.length === 0 ? (
            <span className="text-muted-foreground">Price only — no indicator conditions to plot.</span>
          ) : (
            legend.map((l) => (
              <span key={l.label} className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm" style={{ backgroundColor: l.color }} />
                {l.label}
              </span>
            ))
          )}
        </div>
        <div className="flex items-center gap-1">
          {RANGES.map((r) => (
            <Button
              key={r.label}
              size="sm"
              variant={range === r.months ? "default" : "outline"}
              className="h-7 px-2 text-xs"
              onClick={() => setRange(r.months)}
            >
              {r.label}
            </Button>
          ))}
        </div>
      </div>
      <div ref={chartRef} className="rounded-lg border bg-card" />
    </div>
  );
}
