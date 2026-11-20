// One resolved view of "which metric, how its change is measured, how to say and colour
// it" for an analysis run on any metric (docs/metric-expansion-plan.md §1.2 / §1.3 / M1).
// Price is the default and resolves to exactly the old behaviour: % change, "%" units,
// Bullish / Bearish, green = up.
import { isPriceMetric, type ChangeMode, type ChangeSpec, type ChangeUnitLabel } from "@shared/metricChange";
import type { BarMode } from "@shared/barMode";
import { clientSeriesChangeSpec, clientDefaultChangeMode } from "@/lib/metricChangeClient";
import { directionWords, type DirectionWords } from "@/lib/metricDirection";

export interface MetricView {
  /** "close" = price. */
  metric: string;
  isPrice: boolean;
  mode: ChangeMode;
  /** For CLIENT-loaded series (scale in getMetricSeries units: a decimal-percent metric's bp scale is 100). */
  spec: ChangeSpec;
  unit: ChangeUnitLabel;
  words: DirectionWords;
  /** A RISE in the metric is the favourable (green) side: price up, a yield up (cheapening);
   *  false for multiples (a rise is richening). Rising / Falling metrics keep green = up. */
  upGreen: boolean;
  /** Title fragment: "price" or "P/FFO FY2 (% change)" / "Dividend Yield (level change, bp)". */
  label: string;
  /** Server params: {} for price, else { metric, change } (absent = price on every route);
   *  plus `bar` when the view runs on weekly / monthly bars. */
  params: Record<string, string>;
  /** Bars the view runs on (shared/barMode); absent = daily. Set by withBar. */
  bar?: BarMode;
}

/** The view on weekly / monthly bars: adds `bar` to the server params (daily = unchanged). */
export function withBar(mv: MetricView, bar: BarMode): MetricView {
  return bar === "daily" ? mv : { ...mv, bar, params: { ...mv.params, bar } };
}
/** True when the view runs on weekly / monthly bars. */
export const isCoarse = (mv: { bar?: BarMode } | null | undefined): boolean => !!mv?.bar && mv.bar !== "daily";

export function metricView(metric: string | null | undefined, changeMode?: ChangeMode): MetricView {
  const isPrice = isPriceMetric(metric);
  const m = isPrice ? "close" : String(metric);
  const mode: ChangeMode = isPrice ? "pct" : changeMode ?? clientDefaultChangeMode(m);
  // Client-loaded units (decimal-percent metrics arrive ×100): every client computation that
  // reads `spec.scale` prices getMetricSeries values. The server applies its own spec.
  const spec = clientSeriesChangeSpec(m, mode);
  const words = directionWords(m);
  const label = isPrice ? "price" : `${m} (${mode === "pct" ? "% change" : `level change${spec.unit ? `, ${spec.unit}` : ""}`})`;
  return {
    metric: m, isPrice, mode, spec, unit: spec.unit, words, upGreen: words.upGood !== false, label,
    params: isPrice ? {} : { metric: m, change: mode },
  };
}

export const PRICE_VIEW: MetricView = metricView("close");

/** "+1.23%" / "+12.3bp" / "+0.12pp" / "+0.12" — a change in the view's unit. */
export function fmtChange(v: number | null | undefined, unit: ChangeUnitLabel = "%", d = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  if (unit === "bp") return `${sign}${v.toFixed(Math.max(0, d - 1))}bp`;
  return `${sign}${v.toFixed(d)}${unit}`;
}

/** Magnitude that saturates a heat cell: 5% / 50bp / 0.5pp / 5 own units. */
export function heatSpan(unit: ChangeUnitLabel = "%"): number {
  return unit === "bp" ? 50 : unit === "pp" ? 0.5 : 5;
}

/** Tailwind text class for a signed change: green on the favourable side of the view. */
export function changeTone(v: number | null | undefined, upGreen = true, pos = "text-emerald-400", neg = "text-red-400", zero = "text-foreground"): string {
  if (v == null || !Number.isFinite(v) || v === 0) return zero;
  return (v > 0) === upGreen ? pos : neg;
}

/** Group-call wording (PerfGroupCalls / SeasonalGroupCalls): price = outperform / underperform;
 *  a metric = "<up> vs rest" / "<down> vs rest" (P/FFO: "richening vs rest" in red). */
export function groupWords(v: MetricView): { out: string; under: string; outGreen: boolean } {
  return v.isPrice
    ? { out: "outperform", under: "underperform", outGreen: true }
    : { out: `${v.words.up.toLowerCase()} vs rest`, under: `${v.words.down.toLowerCase()} vs rest`, outGreen: v.upGreen };
}

/** Past tense of a rise in the view's metric, for "% rose" style headers (Event Study, M4):
 *  Rising → "rose", Richening → "richened", Cheapening → "cheapened"; price → "rose". */
export function upVerb(v: MetricView): string {
  const w = v.words.up.toLowerCase();
  return w === "richening" ? "richened" : w === "cheapening" ? "cheapened" : "rose";
}

/** SwCtx fields (lib/seasonalWindowColumns) for a view: nothing on price, so price headers are unchanged. */
export function swCtxOf(v: MetricView): { unit?: ChangeUnitLabel; metric?: string; words?: { up: string; down: string } } {
  return v.isPrice ? {} : { unit: v.unit, metric: v.metric, words: { up: v.words.up, down: v.words.down } };
}

/** Monthly › Hit on each bar size. The peak is read on the bars the view runs on, so on monthly bars
 *  there is no intra-month path: "Hit" is then "closed at or above" and says so. Daily months run from
 *  the month's first close (the Avg / Win columns use the same base); weekly / monthly from the prior
 *  month-end close. */
export function monthlyHitWording(mv: { bar?: string; isPrice?: boolean; metric?: string }, unitText: string): { word: string; title: string; inputTitle: string } {
  const what = mv.isPrice ? "the month" : `${mv.metric}`;
  const thr = mv.isPrice ? "the threshold" : `the threshold (in ${unitText})`;
  if (mv.bar === "monthly") return {
    word: "Closed",
    title: `Monthly bars have no intra-month path: share of years ${what} CLOSED the month at or above ${thr} vs the prior month-end. Switch Bars to Daily for an intra-month touch. Set the threshold in the box.`,
    inputTitle: mv.isPrice ? "Month-end close threshold (%)" : `Month-end change threshold, in ${mv.metric} (${unitText})`,
  };
  if (mv.bar === "weekly") return {
    word: "Hit",
    title: `Share of years ${what} reached ${thr} on ANY weekly close during the month (vs the prior month-end) — a mid-week spike that faded by the week's close doesn't count. Set the threshold in the box.`,
    inputTitle: mv.isPrice ? "Touch threshold on weekly closes (%)" : `Touch threshold on weekly closes, as a change in ${mv.metric} (${unitText})`,
  };
  return {
    word: "Hit",
    title: `Share of years ${what} reached ${thr} on ANY daily close during the month (measured from the month's first close) — not just where the month ended. Set the threshold in the box.`,
    inputTitle: mv.isPrice ? "Intra-month touch threshold on daily closes (%)" : `Intra-month touch threshold on daily closes, as a change in ${mv.metric} (${unitText})`,
  };
}
