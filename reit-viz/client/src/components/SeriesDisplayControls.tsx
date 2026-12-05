// Current Layout, under each series: its own chart type (Candle / Line / L+Dot)
// and display frequency (D / W / M). Writes PlottedSeries.chartStyle / .freq,
// which ChartPane reads per series; an absent value follows the chart (the
// Chart Type section) and the pane's C/W/M chip. A choice equal to what the
// series would get anyway is stored as "follow" (undefined), so a later change
// to the chart default still reaches it.
import type { ChartConfig, PaneInfo, PlottedSeries } from "@/pages/Dashboard";

type ChartStyle = ChartConfig["chartType"];
type Freq = "daily" | "weekly" | "monthly";

const STYLES: { value: ChartStyle; label: string; title: string }[] = [
  { value: "candlestick", label: "Candle", title: "Candles (open, high, low, close)" },
  { value: "line", label: "Line", title: "Line" },
  { value: "line-scatter", label: "L+Dot", title: "Line with a dot on every point" },
];
const FREQS: { value: Freq; label: string; word: string }[] = [
  { value: "daily", label: "D", word: "Daily" },
  { value: "weekly", label: "W", word: "Weekly" },
  { value: "monthly", label: "M", word: "Monthly" },
];
const RANK: Record<Freq, number> = { daily: 0, weekly: 1, monthly: 2 };

/** What the series draws as now (a series asked for candles that can't have
 *  them draws as a line). */
export function effectiveChartStyle(s: Pick<PlottedSeries, "chartStyle" | "metric" | "ticker">, chartType: ChartStyle, activeTicker: string | null): ChartStyle {
  const want = s.chartStyle ?? chartType;
  return want === "candlestick" && !canCandle(s, activeTicker) ? "line" : want;
}

/** Candles need OHLC, which the chart loads for its main ticker's price only. */
export function canCandle(s: Pick<PlottedSeries, "metric" | "ticker">, activeTicker: string | null): boolean {
  return s.metric === "close" && !!activeTicker && s.ticker === activeTicker;
}

/** The frequency the series is drawn at: its own, else the pane chip, never
 *  finer than the chart's bars. null on an hourly chart (per-series frequency
 *  needs daily or weekly bars). */
export function effectiveSeriesFreq(s: Pick<PlottedSeries, "freq">, paneFreq: PaneInfo["freq"], chartFreq: string | undefined): Freq | null {
  const cf = (chartFreq ?? "daily") as string;
  if (cf !== "daily" && cf !== "weekly" && cf !== "monthly") return null;
  const chart = cf as Freq;
  const pane: Freq | undefined = paneFreq === "weekly" || paneFreq === "monthly" ? paneFreq : undefined;
  const own: Freq | undefined = s.freq ?? pane;
  return own && RANK[own] > RANK[chart] ? own : chart;
}

export function SeriesDisplayControls({
  series: s,
  chartConfig,
  activeTicker,
  paneFreq,
  onUpdate,
}: {
  series: PlottedSeries;
  chartConfig: ChartConfig;
  activeTicker: string | null;
  paneFreq: PaneInfo["freq"];
  onUpdate: (patch: Partial<Pick<PlottedSeries, "chartStyle" | "freq">>) => void;
}) {
  const style = effectiveChartStyle(s, chartConfig.chartType, activeTicker);
  const candleOk = canCandle(s, activeTicker);
  const chartFreq = (chartConfig.frequency ?? "daily") as string;
  const freq = effectiveSeriesFreq(s, paneFreq, chartFreq);
  const chart = freq ? ((chartFreq as Freq) ?? "daily") : null;
  const pane: Freq | undefined = paneFreq === "weekly" || paneFreq === "monthly" ? paneFreq : undefined;

  const pickStyle = (v: ChartStyle) => onUpdate({ chartStyle: v === chartConfig.chartType ? undefined : v });
  // Without its own choice the series follows the pane chip (else the chart):
  // store a choice only when it differs from that.
  const pickFreq = (v: Freq) => onUpdate({ freq: v === (pane ?? chart) ? undefined : v });

  const btn = (on: boolean, disabled: boolean) =>
    `h-5 px-1.5 rounded text-[10px] leading-none transition-colors ${
      on
        ? "bg-primary text-primary-foreground"
        : disabled
          ? "bg-accent/40 text-muted-foreground/40 cursor-not-allowed"
          : "bg-accent text-muted-foreground hover:bg-accent/70 hover:text-foreground"
    }`;

  return (
    <div className="flex items-center gap-2 pl-[18px] pr-1 pb-1 pt-0.5" data-testid={`series-display-${s.id}`}>
      <div className="flex items-center gap-0.5" role="radiogroup" aria-label={`${s.label} chart type`}>
        {STYLES.map((o) => {
          const disabled = o.value === "candlestick" && !candleOk;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={style === o.value}
              disabled={disabled}
              className={btn(style === o.value, disabled)}
              onClick={() => pickStyle(o.value)}
              title={disabled ? `Candles are drawn for the main ticker's price only${activeTicker ? ` (${activeTicker})` : ""}` : `${o.title} for this series`}
              data-testid={`series-chartstyle-${o.value}-${s.id}`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-0.5" role="radiogroup" aria-label={`${s.label} frequency`}>
        {FREQS.map((o) => {
          const disabled = !freq || !chart || RANK[o.value] < RANK[chart];
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={freq === o.value}
              disabled={disabled}
              className={btn(freq === o.value, disabled)}
              onClick={() => pickFreq(o.value)}
              title={
                !freq
                  ? "Per-series frequency needs a daily or weekly chart (Chart Type › Frequency)"
                  : disabled
                    ? `The chart is ${chart}: set Chart Type › Frequency to ${o.word} to show a series this often`
                    : `${o.word} points for this series`
              }
              data-testid={`series-freq-${o.value}-${s.id}`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
