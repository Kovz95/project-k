import { useRef, useEffect, useState, useCallback, useMemo, useImperativeHandle, forwardRef, type ReactNode } from "react";
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  LineSeries,
  BaselineSeries,
  CandlestickSeries,
  HistogramSeries,
  createSeriesMarkers,
  PriceScaleMode,
  MismatchDirection,
} from "lightweight-charts";
import type { IChartApi, ISeriesApi, Time, SeriesMarker } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import { applyHourlyTimeLabels, barTimeText } from "@/lib/chartTimeAxis";
import { useTimeView } from "@/lib/timeZone";
import type { PlottedSeries, ChartConfig } from "@/pages/Dashboard";
import { getDates, canonicalMetric, formatMetricDisplay, metricDecimals } from "@/lib/dataService";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { labelsOnFor, type LabelsMode, resolveGridLines, minorGridColorFor } from "@/lib/gridPref";
import { MinorGridPrimitive } from "@/lib/minorGridPrimitive";
import TransformPicker from "@/components/TransformPicker";
import { seriesUnitMetric, formatSeriesValue } from "@/components/DataTable";
import { candleMaOptions, type MaOptions, type MaType } from "@/lib/maEngine";
// Charts' indicators are the alert engine's (lib/engine/charts, one-indicator-library-plan.md step 3).
import {
  computeMaByType,
  computeSMA,
  computeEMA,
  computeHMA,
  computeRSI,
  computeMACD,
  computeRollingMeanBands,
  computeBollingerBands,
  computeROC,
  computeStochastic,
  atrLine,
  obvLine,
  stochLines,
  vwapLine,
  rollingZScoreOfSeries,
  rollingPercentileOfSeries,
  rollingAutocorrOfSeries,
} from "@/lib/engine/charts";
import { useChartsEngineRev } from "@/lib/engine/chartsRev";
import {
  computeMeanAndStdBands,
  computeHeikinAshi,
  computeHASignals,
} from "@/lib/indicators";
import { candlesUnder, hasVolume, indicatorBars, sourceNote, VWAP_PERIOD } from "@/lib/candleIndicators";
import { closeRatioPair, indicatorCandles, isRatioCandles, keepRatioTag } from "@/lib/ratioCandles";
import { useAlertStoreRev } from "@/lib/indicatorInstances";
import type { HASmoothConfig, OhlcBar } from "@/lib/indicators";
import {
  PANE_INDICATORS,
  OVERLAY_INDICATORS,
  ALL_REGISTRY_INDICATORS,
  getIndicatorDef,
  resolveParams,
  resolveParamList,
  resampleIndicatorBars,
  type RegistryIndicatorState,
} from "@/lib/indicatorRegistry";
import { INDICATOR_COLORS } from "@/lib/chartColors";
import {
  type IndicatorInstance,
  getInstances,
  setInstances,
  paneGroups,
  subChartKeyFor,
  parseSubChartKey,
  instanceLabel,
  effectiveFreq,
  freqSuffix,
  makeFreqSourceCache,
  type FreqSourceCache,
  tagSeries,
  chromeOverrides,
  seriesChromeOverride,
} from "@/lib/indicatorInstances";
import { computeFractalTrendlines, resampleWeekly, resampleMonthly } from "@/lib/fractalTrendlines";
import {
  tagLine, instLinePrefix, collectLines, seriesPoints, pickSourceLine, publishedSig, lineLabel, legacyLineMismatch,
  isRegOverlayType, regOverlayDef, regOverlayTag, regOverlayParams, lineBars,
  isOverlaySource, sourceBaseId, overlayDepth, MAX_OVERLAY_DEPTH,
  type PublishedSource,
} from "@/lib/indicatorLines";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { downsampleSeries, downsampleOhlc, isPriceLine, splitFormingOhlc, splitFormingSeries, splitPaneForming, formingTitle, withLiveBar, type FormingPoint } from "@/lib/chartFrequency";
import { finishRuleFor } from "@shared/formingPeriod";
import { useLiveBar } from "@/lib/liveBar";
import { inferMacroFreq, isMacroSeries, macroPeriodLabel, type MacroFreq } from "@/lib/macroOverlay";
import { useIndicatorColors } from "@/lib/indicatorColorsContext";
import { GradientLinePrimitive } from "@/lib/gradientLinePrimitive";
import { attachQuarterShading } from "@/lib/quarterShading";
import { attachRegimeShading, type RegimeBand } from "@/lib/regimeShading";
import { applyTransform, windowInBars } from "@/lib/transforms";
import type { DataTransform } from "@/lib/transforms";
import { Info, Maximize2, Minimize2, Trash2, Rows3, X, EyeOff, Copy, ArrowUp, ArrowDown, LayoutGrid, Layers } from "lucide-react";
import { VerticalLinePrimitive } from "@/lib/verticalLinePrimitive";
import { MeasurePrimitive } from "@/lib/measurePrimitive";
import { chartTheme, guardText, themed } from "@/lib/chartTheme";
import { useResolvedTheme } from "@/lib/theme";
import { annualizedPct, inferAxisCadence, isDateKey, makeFutureCalendar } from "@/lib/futureBars";
import { IchimokuCloudPrimitive, type CloudPoint } from "@/lib/ichimokuCloudPrimitive";
import { LookbackWindowPrimitive, type LookbackEntry } from "@/lib/lookbackWindowPrimitive";
import { detectTrendlines, detectTrendlinesAsOf, TrendlinesPanel as TRENDLINE_CFG, type TrendlineResult } from "@/lib/trendlines";
import { d as detectSRLevels, D as DEFAULT_SR_CFG } from "@/components/SupportResistance";
import { FIB_RETRACEMENTS, FIB_EXTENSIONS, computeFibSwing } from "@/lib/fibAnalysis";
import { detectChartPatterns, rankRelevance } from "@/lib/detectChartPatterns";
import { KEY_DEFAULTS, selectKeyDiagonals, selectKeyLevels, selectKeyPatterns, lastCross, lineBreak, trendlineValueAt } from "@/lib/keyTechnicals";
import { getPatternSettings } from "@/lib/patternSettings";
import ExportMenu from "@/components/ExportMenu";
import { panePairOf, seedFitsPane } from "@/lib/seedPane";
import { heldFromTime, useValuationAsOf } from "@/lib/valuationAsOf";
import { DailyValuationMark } from "@/components/ValuationAsOf";
import { priceFailureOf } from "@/lib/yahooFallback";

// ── Gradient color helper for color-by-variable ──
// Maps normalised [0,1] → red→yellow→green hex
function gradientColorHex(t: number): string {
  const v = Math.max(0, Math.min(1, t));
  const hue = v * 120; // 0=red, 60=yellow, 120=green
  const s = 0.90, l = 0.55;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hue < 60) { r = c; g = x; b = 0; }
  else if (hue < 120) { r = x; g = c; b = 0; }
  else { r = 0; g = c; b = x; }
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}
function gradientColorHsl(t: number): string {
  const v = Math.max(0, Math.min(1, t));
  return `hsl(${v * 120}, 90%, 55%)`;
}

// ── Future trading-day generator (skips weekends) for projecting seed lines ──
function generateFutureBars(lastDate: string, count: number): string[] {
  const out: string[] = [];
  const [y, m, d] = lastDate.split("-").map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  while (out.length < count) {
    cur.setUTCDate(cur.getUTCDate() + 1);
    const dow = cur.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const yy = cur.getUTCFullYear();
    const mm = String(cur.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(cur.getUTCDate()).padStart(2, "0");
    out.push(`${yy}-${mm}-${dd}`);
  }
  return out;
}

/** Chart bars spanned by ONE bar of an indicator computed on weekly/monthly
 *  resampled data — scales lookback-window hover lines so "RSI 14 weekly" on a
 *  daily chart marks ~70 daily bars, not 14. Resampling no-ops when the chart
 *  is already at (or coarser than) the indicator frequency, and on hourly
 *  epoch axes (see resampleIndicatorBars), so those return 1. */
export function chartBarsPerIndicatorBar(chartFreq: string | undefined, indFreq: string | undefined): number {
  if (indFreq !== "weekly" && indFreq !== "monthly") return 1;
  const cf = chartFreq ?? "daily";
  if (cf === "daily") return indFreq === "weekly" ? 5 : 21;
  if (cf === "weekly") return indFreq === "monthly" ? 4 : 1;
  return 1;
}

/** Period-style indicator fields accept one period OR a list — multiple
 *  instances of the same indicator (SMA 50 + SMA 200, RSI 14 + RSI 21) render
 *  as one line per period. This normalizes either shape to a clean list. */
export function indicatorPeriods(v: number | number[] | undefined): number[] {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return [v];
  if (Array.isArray(v)) return v.filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
  return [];
}

/** Distinct-but-related color for the idx-th instance of one indicator:
 *  base color first, then alternating lighter/darker shades. */
function shadeHex(color: string, idx: number): string {
  if (idx === 0 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const v = parseInt(color.slice(1), 16);
  let r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  const step = Math.ceil(idx / 2);
  const a = Math.min(0.55, 0.3 * step);
  const t = idx % 2 === 1 ? 255 : 0; // odd instances lighter, even darker
  r = Math.round(r + (t - r) * a);
  g = Math.round(g + (t - g) * a);
  b = Math.round(b + (t - b) * a);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

// ── Axis-label hiding (toolbar "Labels" toggle) ──
// LWC renders the series TITLE chip on the price axis regardless of
// lastValueVisible, so hiding labels must also blank the title. The original
// is stashed on the series object; every readout builder goes through
// readSeriesTitle so hover values keep their names while labels are hidden.
/** labelsOn: true/false shows/hides the axis badge + title chip; undefined
 *  leaves labels untouched (price-line-only passes).
 *  priceLinesOn: true/false forces the dashed current-value line on/off;
 *  undefined leaves the series' own setting untouched (sub-charts use that so
 *  re-showing never forces lines onto series designed without one);
 *  "restore" puts back whatever the series had before an earlier `false`
 *  (stashed on the series object) — the "hover" price-lines mode uses it so
 *  reference lines designed without a price line never gain one. */
export function setSeriesAxisLabels(s: any, labelsOn: boolean | undefined, priceLinesOn?: boolean | "restore"): void {
  try {
    const o = s.options();
    if (labelsOn === false) {
      if (o.title) s.__labelsOffTitle = o.title;
      s.applyOptions({ title: "", lastValueVisible: false });
    } else if (labelsOn === true) {
      const saved = s.__labelsOffTitle;
      s.applyOptions({ lastValueVisible: true, ...(saved ? { title: saved } : {}) });
      delete s.__labelsOffTitle;
    }
    if (priceLinesOn === false) {
      if (s.__pxLineOrig === undefined) s.__pxLineOrig = o.priceLineVisible !== false;
      s.applyOptions({ priceLineVisible: false });
    } else if (priceLinesOn === true) {
      delete s.__pxLineOrig;
      s.applyOptions({ priceLineVisible: true });
    } else if (priceLinesOn === "restore") {
      if (s.__pxLineOrig !== undefined) {
        s.applyOptions({ priceLineVisible: s.__pxLineOrig });
        delete s.__pxLineOrig;
      }
    }
  } catch {}
}
export function readSeriesTitle(s: any): string {
  try {
    return s.options().title || s.__labelsOffTitle || "";
  } catch {
    return s?.__labelsOffTitle || "";
  }
}

/** Chrome mode "hover" for charts built outside ChartPane (Pairs, Attribution):
 *  the right-axis labels (`labels`) and/or dashed current-value lines
 *  (`priceLines`) of `series()` come on while the pointer is over `el` and go
 *  off when it leaves. `skipLabels` keeps per-instance "labels off" series
 *  hidden (per-instance price-line offs are set straight on the series at
 *  creation, so the "restore" pass puts them back to off by itself). Returns
 *  the detach function (call it in the effect cleanup). */
export function attachHoverChrome(
  el: HTMLElement | null,
  series: () => Iterable<any>,
  opts: { labels: boolean; priceLines: boolean; skipLabels?: (s: any) => boolean },
): () => void {
  if (!el || (!opts.labels && !opts.priceLines)) return () => {};
  const apply = (on: boolean) => {
    for (const s of series()) {
      const labels = opts.labels && !opts.skipLabels?.(s) ? on : undefined;
      const px = opts.priceLines ? (on ? "restore" : false) : undefined;
      setSeriesAxisLabels(s, labels, px);
    }
  };
  const enter = () => apply(true);
  const leave = () => apply(false);
  el.addEventListener("pointerenter", enter);
  el.addEventListener("pointerleave", leave);
  return () => { el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerleave", leave); };
}
/** Labels-only form of attachHoverChrome (Attribution has no price lines). */
export function attachHoverAxisLabels(el: HTMLElement | null, series: () => Iterable<any>, skip?: (s: any) => boolean): () => void {
  return attachHoverChrome(el, series, { labels: true, priceLines: false, skipLabels: skip });
}

// ── Step-series hover carry-forward ──
// Print-stamped series (parsed fundamentals, guidance @Issue, explicit "step")
// only hold a point on each report date, so a crosshair between two prints
// finds no datum and the readout would drop the series. The staircase on
// screen says the last print still applies, and the readout agrees: series
// flagged here fall back to the nearest print on the LEFT of the hovered bar
// (LWC MismatchDirection.NearestLeft = -1). The datum's own time rides along
// so the period label ("2Q26 · ends … · reported …") stays on the print the
// value came from rather than the hovered date.
const NEAREST_LEFT = -1;
export function markStepSeries(s: any, isStep: boolean): void {
  try { if (isStep) s.__stepFill = true; else delete s.__stepFill; } catch {}
}
export function stepCarryDatum(s: any, idx: number): { value: number; time: string } | null {
  if (!s?.__stepFill) return null;
  try {
    const d = s.dataByIndex(idx, NEAREST_LEFT);
    if (d && "value" in d && typeof d.value === "number" && Number.isFinite(d.value)) {
      return { value: d.value, time: String(d.time) };
    }
  } catch {}
  return null;
}

// ── Macro overlays in the hover readout (docs/macro-overlay-check-plan.md S4) ──
// Macro series carry their last reading forward like step series (the line
// still draws as a line), and the readout names the reading's period: monthly
// "Nov 2026", quarterly "Q3 2026", or "as of <date>" for a daily / weekly
// value from an earlier day. The reading's own date is `customValues.obs`
// (lib/macroOverlay snapMacroOntoAxis), else the bar it sits on.
export function markMacroSeries(s: any, data: { time: unknown }[] | null | undefined, isMacro: boolean): void {
  try { if (isMacro) s.__macroFreq = inferMacroFreq(data); else delete s.__macroFreq; } catch {}
}
export function macroReadoutNote(s: any, idx: number, hoveredTime: string): string | null {
  const freq: MacroFreq | undefined = s?.__macroFreq;
  if (!freq) return null;
  try {
    const d = s.dataByIndex(idx, NEAREST_LEFT);
    if (!d || typeof d.value !== "number" || !Number.isFinite(d.value)) return null;
    const obs = typeof d.customValues?.obs === "string" ? d.customValues.obs : typeof d.time === "string" ? d.time : null;
    if (!obs) return null;
    if (freq === "M" || freq === "Q") return macroPeriodLabel(obs, freq);
    return obs !== hoveredTime ? `as of ${macroPeriodLabel(obs, freq)}` : null;
  } catch {}
  return null;
}

// ── Price-axis formatting in a metric's own units ──
// Series still in a workbook metric's display units (raw transform, see
// seriesUnitMetric) format the price axis, last-value tag and price lines
// with the Data tab's formatter ("4.50%", 0-dp volume…). Cached per metric so
// every re-sync hands LWC the same object; everything else gets LWC's default.
const DEFAULT_PRICE_FORMAT = { type: "price", precision: 2, minMove: 0.01 } as const;
const metricPriceFormatCache = new Map<string, object>();
function metricPriceFormat(metric: string): object {
  let f = metricPriceFormatCache.get(metric);
  if (!f) {
    f = {
      type: "custom",
      formatter: (p: number) => formatMetricDisplay(p, metric),
      minMove: 10 ** -metricDecimals(metric),
    };
    metricPriceFormatCache.set(metric, f);
  }
  return f;
}
/** priceFormat for a pane series: metric units only when the series is in
 *  them (unitMetric non-null, raw transform) and the scale isn't in LWC's own
 *  Percentage / IndexedTo100 mode, which print their own units. */
function seriesPriceFormat(unitMetric: string | null, scaleRelative: boolean): any {
  return unitMetric && !scaleRelative ? metricPriceFormat(unitMetric) : DEFAULT_PRICE_FORMAT;
}

/** An indicator computed ON another indicator, drawn on top of that
 *  indicator's sub-chart (e.g. EMA of RSI, Bollinger on RSI, StochRSI,
 *  MACD of RSI). `source` is the sub-chart type id (built-in or registry);
 *  `type` is one of the 12 maEngine MA types (lowercase), "bollinger",
 *  "meanband", "stochastic", or "macd". */
export interface IndicatorOverlay {
  id: string;
  source: string;
  /** Which output line of the source pane to compute on ("adx", "plus",
   *  "signal", …; lib/indicatorLines). ABSENT = the source's first plotted
   *  series — legacy behaviour, kept so saved overlays render unchanged.
   *  New overlays always store the source's primary line. */
  sourceLine?: string;
  type: string;
  /** MA/Bollinger/mean period; Stoch %K period; MACD fast period. */
  period: number;
  /** Bollinger / mean-band σ multiplier. */
  mult?: number;
  /** Stochastic %D smoothing. */
  d?: number;
  /** MACD slow period. */
  slow?: number;
  /** MACD signal period. */
  signal?: number;
  /** Autocorrelation lag (period = trailing window). */
  lag?: number;
  /** Hide this overlay's hover lookback-window line on its source sub-chart. */
  lookbackOff?: boolean;
  /** Params of a registry-target overlay (type "reg:<defId>"); absent keys
   *  fall back to the def's defaults. */
  params?: Record<string, number>;
}

/** Overlay types that render as their OWN sub-chart pane (indicator-on-
 *  indicator whose value domain differs from the source — MACD/RSI/ROC/
 *  Autocorr of RSI etc.) instead of a squeezed bottom band on the source
 *  pane. Their sub-chart type id is "ovl:<overlay id>". */
const PANE_OVERLAY_BASE = new Set(["rsi", "roc", "macd", "autocorr", "zscore", "pctrank"]);
/** `.has(type)` — the hand-coded own-pane types plus every registry target
 *  ("reg:<defId>", lib/indicatorLines). Not iterable: test with .has only. */
export const PANE_OVERLAY_TYPES = {
  has: (type: string): boolean => PANE_OVERLAY_BASE.has(type) || isRegOverlayType(type),
};

/** Lookback window (source bars) of a registry-target overlay: the def's own
 *  lookback, else its period/window param. 0 = none. */
export function regOverlayLookbackBars(o: IndicatorOverlay): number {
  const def = regOverlayDef(o.type);
  if (!def) return 0;
  const p = regOverlayParams(def, o.params);
  const lb = def.lookback ? def.lookback(p) : (p.period ?? p.window ?? null);
  const list = (Array.isArray(lb) ? lb : [lb]).map((x) => (typeof x === "number" ? x : x?.bars ?? 0));
  return Math.max(0, ...list.filter((n) => Number.isFinite(n)));
}

/** Short display label for a sub-chart type (built-in or registry id).
 *  Instance-group keys ("rsi#i2") label by their base indicator. */
export function subChartSourceLabel(type: string): string {
  const base = parseSubChartKey(type).baseId;
  return base === "rsi" ? "RSI" : base === "roc" ? "ROC" : base === "atr" ? "ATR"
    : base === "stochastic" ? "Stoch" : base === "obv" ? "OBV" : base === "macd" ? "MACD"
    : base === "ha" ? "HA" : (getIndicatorDef(base)?.label ?? base);
}

/** Label of an overlay SOURCE key: a sub-pane ("ADX / DMI") or, when chained,
 *  the source overlay's own label ("Z 63 on ADX / DMI · ADX"). */
export function sourceLabelOf(source: string, overlays?: readonly IndicatorOverlay[], depth = 0): string {
  if (isOverlaySource(source)) {
    const src = overlays?.find((x) => `ovl:${x.id}` === source);
    return src && depth < MAX_OVERLAY_DEPTH ? overlayPaneLabel(src, overlays, depth + 1) : "overlay";
  }
  return subChartSourceLabel(source);
}

/** Header/badge label for a pane-overlay ("MACD(12,26,9) on RSI"). Pass the
 *  pane's overlay list so chained sources label as their chain. */
export function overlayPaneLabel(o: IndicatorOverlay, overlays?: readonly IndicatorOverlay[], depth = 0): string {
  const base = sourceBaseId(o.source, overlays ?? []);
  // Name the line on multi-line sources. A legacy overlay (no sourceLine)
  // computes on the FIRST line — say so ("on ADX / DMI · +DI").
  const line = lineLabel(base, o.sourceLine) ?? (o.sourceLine ? undefined : legacyLineMismatch(base)?.legacy.label);
  const srcName = sourceLabelOf(o.source, overlays, depth);
  const src = line ? `${srcName} · ${line}` : srcName;
  const reg = regOverlayDef(o.type);
  if (reg) return `${reg.label} on ${src}${regOverlayTag(reg)}`;
  if (o.type === "macd") return `MACD(${o.period},${o.slow ?? 26},${o.signal ?? 9}) on ${src}`;
  if (o.type === "autocorr") return `AC(lag ${Math.max(1, o.lag ?? 1)}, w${o.period}) on ${src}`;
  if (o.type === "zscore") return `Z ${o.period} on ${src}`;
  if (o.type === "pctrank") return `PctRank ${o.period} on ${src}`;
  return `${o.type.toUpperCase()}${o.period} on ${src}`;
}

/** Per-MA compute frequency. Absent/"chart" = the pane's own bars. */
export type MaFreqOpt = "chart" | "weekly" | "monthly";
/** One moving-average line instance: a period at a compute frequency. Storing a
 *  LIST of these per MA type is what lets the SAME period exist at more than one
 *  frequency at once (e.g. SMA 200 daily AND SMA 200 weekly on one chart).
 *  labelsOff/priceLineOff hide just this line's axis badge / current-value
 *  line (override-off vs the toolbar toggles — see chromeOverrides);
 *  lookbackOff hides its hover lookback-window line (see buildLookbackEntries). */
export type MaLine = { p: number; f?: MaFreqOpt; labelsOff?: boolean; priceLineOff?: boolean; lookbackOff?: boolean };
/** The 12 moving-average overlay types (keys into ActiveIndicators). */
export const MA_KEYS = ["sma", "ema", "hma", "wma", "dema", "tema", "kama", "frama", "t3", "alma", "lsma", "slsma"] as const;
export type MaKey = typeof MA_KEYS[number];

export interface ActiveIndicators {
  /** Hover lookback-window lines (dashed vline N bars behind the crosshair
   *  per period indicator). Default ON; set false to hide. Per-indicator
   *  override-off flags: MaLine/IndicatorInstance/IndicatorOverlay.lookbackOff
   *  and meanLookbackOff (see buildLookbackEntries). */
  showLookbackWindow?: boolean;
  /** Hide the rolling Mean band's hover lookback-window line. */
  meanLookbackOff?: boolean;
  /** Also draw each sub-pane indicator's hover lookback line on ITS OWN
   *  sub-chart (RSI's 14-bar window on the RSI pane), not just the price
   *  pane. Default ON (absent = on); set false to turn off — same convention
   *  as showLookbackWindow. */
  lookbackMirror?: boolean;
  /** RSI compute frequency — weekly/monthly resample the closes first
   *  (weekly RSI on a daily chart). Default the chart's own bars. */
  rsiFreq?: "chart" | "weekly" | "monthly";
  /** Per-MA-type compute frequency — weekly/monthly resample the closes first
   *  (e.g. monthly SMA overlaid on a daily chart; points land on period-end
   *  dates of the chart axis). Absent/"chart" = the pane's own bars. */
  maFreq?: Partial<Record<"sma" | "ema" | "hma" | "wma" | "dema" | "tema" | "kama" | "frama" | "t3" | "alma" | "lsma" | "slsma", "chart" | "weekly" | "monthly">>;
  /** Per-instance MA lines (period + own compute frequency). When present for a
   *  type, this is the source of truth for its lines and supports the SAME period
   *  at multiple frequencies. When absent, lines are derived from the legacy
   *  period list (`sma`/`ema`/…) + single `maFreq[type]` — see getMaLines. The
   *  legacy period field is kept in sync (periods only) so the on/off switch and
   *  any legacy readers keep working. */
  maLines?: Partial<Record<"sma" | "ema" | "hma" | "wma" | "dema" | "tema" | "kama" | "frama" | "t3" | "alma" | "lsma" | "slsma", MaLine[]>>;
  // MA overlays: one period or a list (one line per period — see indicatorPeriods).
  sma?: number | number[];
  ema?: number | number[];
  hma?: number | number[];
  // Extended moving-average overlays (periods); toggleable from the Moving
  // Averages section and also driven by the Find Best MA panel.
  wma?: number | number[];
  dema?: number | number[];
  tema?: number | number[];
  kama?: number | number[];
  frama?: number | number[];
  t3?: number | number[];
  alma?: number | number[];
  lsma?: number | number[];
  slsma?: number | number[];
  rsi?: number | number[];       // period(s)
  macd?: boolean;
  /** Mean ± σ bands. bandOpacity drives band-line alpha (default 0.8);
   *  shade (rolling only, default on) fills the ±1σ/±2σ areas. */
  mean?: { rolling: boolean; period: number; bandOpacity?: number; shade?: boolean };
  heikinAshi?: boolean | HASmoothConfig; // true = no smoothing, object = smoothing config
  haSignals?: boolean;
  bollinger?: { period: number; mult: number };
  atr?: number | number[];       // period(s)
  vwap?: boolean;
  roc?: number | number[];       // period(s)
  stochastic?: { kPeriod: number; dPeriod: number };
  obv?: boolean;
  ad?: boolean;
  cmf?: number;       // period
  /** DojiEmoji fractal trendlines. n = fractal period; anchorDate = "as-of" replay date (undefined = latest bar);
   *  timeframe = bar granularity pivots are detected on ("weekly"/"monthly" resample daily bars first; default "daily"). */
  fractalLines?: { n: number; anchorDate?: string; timeframe?: "daily" | "weekly" | "monthly" };
  /** Auto-detected diagonal support/resistance trendlines — TradingView "Trend
   *  Lines v2" (lib/tvTrendlines): rising support / falling resistance through the
   *  last few pivots, valid only while no close has crossed them. */
  autoTrendlines?: boolean;
  /** Its knobs: Pine `prd` pivot period (default 20) and `PPnum` pivots to check (3). */
  /** Trendlines v2 knobs; `anchorDate` = as-of replay date (the lines drawn that day, projected forward). */
  autoTrendlineCfg?: { pivotPeriod?: number; pivotCount?: number; anchorDate?: string };
  /** Auto-detected horizontal support/resistance levels. */
  srLevels?: boolean;
  /** Main lines only (default ON): 3 diagonals, 2 support + 2 resistance near price,
   *  2 patterns, with ▲/▼ markers where price broke them recently. false = show all. */
  keyLinesOnly?: boolean;
  /** Main-lines mode: "recent" window in bars for break markers and for keeping
   *  recently broken lines/patterns on the chart (default 20; 1 = last candle). */
  keyLookbackBars?: number;
  /** Fibonacci retracement levels from the recent swing. */
  fibLevels?: boolean;
  indicatorOverlays?: IndicatorOverlay[];
  /** Sub-chart types (rsi, roc, registry ids, …) temporarily HIDDEN: the
   *  subplot unmounts (its vertical space is reclaimed) but the indicator's
   *  state stays enabled, so toggling visibility loses nothing. */
  hiddenSubCharts?: string[];
  /** Per-sub-chart Raw / Z / % / SymLog header toggle, keyed by sub-chart key
   *  ("rsi", "macd#i2", "ovl:<id>"). Absent key = raw. */
  subTransforms?: Record<string, SubTransformSetting>;
  /** Generic state for registry-driven indicators (see indicatorRegistry.ts),
   *  keyed by indicator id. Each new indicator is one entry here at runtime —
   *  no typed field per indicator. */
  registry?: Record<string, RegistryIndicatorState>;
  /** Per-instance indicator state (period/params + own compute frequency +
   *  pane group), keyed by indicator id ("rsi", "macd", registry ids…). When
   *  present for a key this is the source of truth — the legacy single-slot
   *  fields above are kept in sync (see lib/indicatorInstances.ts
   *  getInstances/setInstances, the generalization of getMaLines/setMaLines).
   *  This is what lets RSI 14 daily and RSI 14 weekly exist at once. */
  instances?: Record<string, IndicatorInstance[]>;
  /** User-chosen vertical order of the sub-panes (sub-chart keys, top first).
   *  Keys not listed keep their natural order after the listed ones; "ovl:"
   *  panes always follow their source pane and are never listed here. */
  subPaneOrder?: string[];
  /** Extra dashed levels per sub-pane (subKey → values), beside the pane's own (RSI 70/30): the
   *  numbers a scan's conditions compare with, drawn by the scan view. */
  subLevels?: Record<string, number[]>;
}

/** Resolve the MA line instances (period + frequency) for one MA type.
 *  Prefers the per-instance `maLines`; otherwise derives them from the legacy
 *  period list + single `maFreq[type]` so saved workspaces render unchanged.
 *  Chart-frequency is normalized to `f: "chart"`. */
export function getMaLines(ind: ActiveIndicators, key: MaKey): MaLine[] {
  const explicit = ind.maLines?.[key];
  if (explicit && explicit.length) {
    return explicit
      .filter((l) => l && typeof l.p === "number" && Number.isFinite(l.p) && l.p > 0)
      .map((l) => ({
        p: l.p,
        f: l.f === "weekly" || l.f === "monthly" ? l.f : "chart",
        ...(l.labelsOff ? { labelsOff: true } : {}),
        ...(l.priceLineOff ? { priceLineOff: true } : {}),
        ...(l.lookbackOff ? { lookbackOff: true } : {}),
      }));
  }
  const f: MaFreqOpt = ind.maFreq?.[key] ?? "chart";
  return indicatorPeriods(ind[key] as number | number[] | undefined).map((p) => ({ p, f }));
}

/** Write the MA line instances for one type. Stores them in `maLines` (the
 *  per-instance source of truth), keeps the legacy period field (`sma`/…) in
 *  sync with the periods for the on/off switch + legacy readers, and drops the
 *  now-superseded single `maFreq[key]`. Returns a new ActiveIndicators. */
export function setMaLines(ind: ActiveIndicators, key: MaKey, lines: MaLine[]): ActiveIndicators {
  const clean = lines
    .filter((l) => l && typeof l.p === "number" && Number.isFinite(l.p) && l.p > 0)
    .map((l) => ({
      p: l.p,
      ...(l.f && l.f !== "chart" ? { f: l.f } : {}),
      ...(l.labelsOff ? { labelsOff: true } : {}),
      ...(l.priceLineOff ? { priceLineOff: true } : {}),
      ...(l.lookbackOff ? { lookbackOff: true } : {}),
    }));
  const next: ActiveIndicators = { ...ind };
  const periods = clean.map((l) => l.p);
  (next as Record<string, unknown>)[key] = periods.length ? (periods.length === 1 ? periods[0] : periods) : undefined;
  const ml = { ...(ind.maLines ?? {}) };
  if (clean.length) ml[key] = clean; else delete ml[key];
  next.maLines = Object.keys(ml).length ? ml : undefined;
  if (ind.maFreq?.[key]) {
    const mf = { ...ind.maFreq };
    delete mf[key];
    next.maFreq = Object.keys(mf).length ? mf : undefined;
  }
  return next;
}

// ── Hover lookback-window entries ────────────────────────────────────────────
// Shared by ChartPane, Pairs and the IndicatorsPanel ("N of M" count + all/none)
// so every surface agrees on WHICH indicators draw a window line and how long.

/** Label + colour for the built-in instance indicators that have a window. */
const BUILTIN_LOOKBACK: Record<string, { label: string; colorKey: string; fallback: string }> = {
  rsi: { label: "RSI", colorKey: "rsi", fallback: "#a855f7" },
  bollinger: { label: "BB", colorKey: "bollinger_basis", fallback: "#f59e0b" },
  atr: { label: "ATR", colorKey: "atr", fallback: "#f59e0b" },
  roc: { label: "ROC", colorKey: "roc", fallback: "#38bdf8" },
  stochastic: { label: "Stoch", colorKey: "stoch_k", fallback: "#22c55e" },
  macd: { label: "MACD", colorKey: "macd_line", fallback: "#3b82f6" },
};

/** One window an indicator instance computes over, in its OWN bars. */
export interface LookbackWindow { bars: number; label: string }

/** Every instance indicator key that can carry a lookback window. */
function lookbackInstanceKeys(): string[] {
  return [...Object.keys(BUILTIN_LOOKBACK), ...ALL_REGISTRY_INDICATORS.map((d) => d.id)];
}

/** The window(s) one instance of `indKey` computes over — [] when it has none
 *  (OBV, PSAR, TD …). Built-ins: RSI/BB/ATR/ROC period, Stoch %K, MACD slow +
 *  slow+signal. Registry defs declare theirs (IndicatorDef.lookback), else a
 *  `period`/`window` param (every value of a multi-instance param). */
export function lookbackWindowsForInstance(indKey: string, inst: IndicatorInstance, chartFreq: string | undefined): LookbackWindow[] {
  const out: LookbackWindow[] = [];
  const push = (bars: unknown, label: string) => {
    if (typeof bars === "number" && Number.isFinite(bars) && bars > 1) out.push({ bars, label });
  };
  const bi = BUILTIN_LOOKBACK[indKey];
  if (bi) {
    if (indKey === "macd") {
      const num = (v: number | number[] | undefined, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
      const slow = num(inst.params.slow, 26);
      push(slow, bi.label);
      push(slow + num(inst.params.signal, 9), `${bi.label} sig`);
    } else {
      const key = indKey === "stochastic" ? "kPeriod" : "period";
      for (const p of indicatorPeriods(inst.params[key] as number | number[] | undefined)) push(p, bi.label);
    }
    return out;
  }
  const def = getIndicatorDef(indKey);
  if (!def) return out;
  const st: RegistryIndicatorState = { enabled: true, params: inst.params };
  const freq = chartFreq ?? "daily";
  const p = resolveParams(def, st, freq);
  const base = def.label.split(" ")[0];
  if (def.lookback) {
    const spec = def.lookback(p);
    for (const s of spec === null ? [] : Array.isArray(spec) ? spec : [spec]) {
      if (typeof s === "number") push(s, base);
      else push(s.bars, s.label ? `${base} ${s.label}` : base);
    }
    return out;
  }
  const k = ["period", "window"].find((k2) => typeof p[k2] === "number" && p[k2] > 1);
  if (!k) return out;
  const values = def.multiInstanceParam === k ? resolveParamList(def, st, freq, k) : [p[k]];
  for (const v of values) push(v, base);
  return out;
}

export interface LookbackBuildOpts {
  /** Chart axis frequency (resolves registry frequency defaults). */
  chartFreq: string | undefined;
  /** Frequency the indicator periods count bars at — ChartPane passes the
   *  primary series' display frequency; defaults to chartFreq. */
  baseFreq?: string;
  /** Chart-axis bars per primary-series bar (per-series display freq); default 1. */
  paneBarMult?: number;
  /** Indicator colours (IC); a bare {} is fine for counting only. */
  colors: Record<string, string>;
}
export interface LookbackBuild {
  /** Entries to draw (flagged-off ones excluded). */
  entries: LookbackEntry[];
  /** Window lines the active indicators could draw. */
  total: number;
  /** …of which the user turned off (lookbackOff flags). */
  off: number;
}

/** Line colour for one instance indicator's lookback entries. */
function lookbackColorFor(key: string, colors: Record<string, string>): string {
  const bi = BUILTIN_LOOKBACK[key];
  if (bi) return colors[bi.colorKey] ?? bi.fallback;
  return colors[getIndicatorDef(key)?.colorKeys[0] ?? ""] ?? "#94a3b8";
}
// Weekly/monthly compute-freq instances count RESAMPLED bars — the suffix
// keeps "RSI W −70" readable next to "RSI −14".
const lookbackSuffix = (f: string | undefined, mult: number) => (mult > 1 ? (f === "weekly" ? " W" : f === "monthly" ? " M" : "") : "");

/** Scaled, labelled, coloured entries for ONE instance — [] when the user
 *  flagged it off or it has no window. Used by buildLookbackEntries and by the
 *  sub-chart mirror (ActiveIndicators.lookbackMirror). */
export function lookbackEntriesForInstance(key: string, inst: IndicatorInstance, opts: LookbackBuildOpts): LookbackEntry[] {
  if (inst.lookbackOff) return [];
  const mult = chartBarsPerIndicatorBar(opts.baseFreq ?? opts.chartFreq, inst.freq);
  const paneBarMult = opts.paneBarMult ?? 1;
  const color = lookbackColorFor(key, opts.colors);
  return lookbackWindowsForInstance(key, inst, opts.chartFreq).map((w) => ({
    bars: Math.round(w.bars * mult * paneBarMult),
    color,
    label: w.label + lookbackSuffix(inst.freq, mult),
  }));
}

/** Build the hover lookback-window entries for one pane's indicators. Ignores
 *  the pane-wide master switch (callers gate on showLookbackWindow) so the
 *  panel can still show the count while the master is off. Autocorr on an RSI
 *  source is skipped here — it windows over RSI values and draws on the RSI
 *  sub-chart instead (ChartPane subLookback). */
export function buildLookbackEntries(ind: ActiveIndicators, opts: LookbackBuildOpts): LookbackBuild {
  const entries: LookbackEntry[] = [];
  let total = 0;
  let off = 0;
  const colors = opts.colors;
  const baseFreq = opts.baseFreq ?? opts.chartFreq;
  const paneBarMult = opts.paneBarMult ?? 1;
  const add = (bars: number, mult: number, color: string, label: string, isOff: boolean | undefined) => {
    if (!(Number.isFinite(bars) && bars > 1)) return;
    total++;
    if (isOff) { off++; return; }
    entries.push({ bars: Math.round(bars * mult * paneBarMult), color, label });
  };
  for (const k of MA_KEYS) {
    for (const l of getMaLines(ind, k)) {
      const f = l.f === "chart" ? undefined : l.f;
      const mult = chartBarsPerIndicatorBar(baseFreq, f);
      add(l.p, mult, colors[k] ?? "#94a3b8", k.toUpperCase() + lookbackSuffix(f, mult), l.lookbackOff);
    }
  }
  for (const key of lookbackInstanceKeys()) {
    const def = BUILTIN_LOOKBACK[key] ? undefined : getIndicatorDef(key);
    for (const inst of getInstances(ind, key)) {
      if (key === "autocorr" && def) {
        const p = resolveParams(def, { enabled: true, params: inst.params }, opts.chartFreq ?? "daily");
        if ((p.source ?? 0) !== 0) continue;
      }
      const mult = chartBarsPerIndicatorBar(baseFreq, inst.freq);
      const color = lookbackColorFor(key, colors);
      for (const w of lookbackWindowsForInstance(key, inst, opts.chartFreq)) {
        add(w.bars, mult, color, w.label + lookbackSuffix(inst.freq, mult), inst.lookbackOff);
      }
    }
  }
  if (ind.mean?.rolling) add(ind.mean.period, 1, colors.mean ?? "#94a3b8", "Mean", ind.meanLookbackOff);
  return { entries, total, off };
}

/** Set (off=true) or clear (off=false) the lookbackOff flag on every current
 *  MA line, indicator instance, rolling Mean and pane overlay — the panel's
 *  "all" / "none" links. Returns a new ActiveIndicators. */
export function setAllLookbackOff(ind: ActiveIndicators, off: boolean): ActiveIndicators {
  let next = ind;
  const flag = off ? { lookbackOff: true as const } : {};
  const strip = <T extends { lookbackOff?: boolean }>(o: T): T => {
    const { lookbackOff: _drop, ...rest } = o;
    return { ...(rest as T), ...flag };
  };
  for (const k of MA_KEYS) {
    const lines = getMaLines(next, k);
    if (lines.length) next = setMaLines(next, k, lines.map(strip));
  }
  for (const key of lookbackInstanceKeys()) {
    const list = getInstances(next, key);
    if (list.length) next = setInstances(next, key, list.map(strip));
  }
  if (next.mean?.rolling) {
    next = { ...next };
    if (off) next.meanLookbackOff = true; else delete next.meanLookbackOff;
  }
  if (next.indicatorOverlays?.some((o) => PANE_OVERLAY_TYPES.has(o.type))) {
    next = { ...next, indicatorOverlays: next.indicatorOverlays!.map((o) => (PANE_OVERLAY_TYPES.has(o.type) ? strip(o) : o)) };
  }
  return next;
}

interface Drawing {
  id: string;
  type: "hline" | "trendline" | "freehand";
  color: string;
  // For hline: price level
  price?: number;
  // For trendline / freehand: points
  points?: { time: string; price: number }[];
  seriesRef?: ISeriesApi<any>;
  // Set when drawn in "all panes" mode: the same groupId is shared by the mirror
  // copies on every other pane, so deleting one deletes them all.
  groupId?: string;
}

// A location-only spec for an "all panes" drawing (no chart/series binding).
type DrawSpec = {
  groupId: string;
  type: Drawing["type"];
  color: string;
  price?: number;
  points?: { time: string; price: number }[];
};

// Registry of the "all panes" drawings that currently exist, keyed by groupId and
// shared across every ChartPane (same module). A pane that mounts *after* a drawing
// was made reads this to catch up, so newly-added panes get the drawings too.
// Kept in sync at the create / delete / clear-all choke points below.
// The "all panes" drawing registry, one per host scope (Charts: ""). A host
// that lays its own panes over Charts (the Scanner's scan view) passes an
// eventScope, so neither picks up the other's drawings.
const drawingRegistries = new Map<string, Map<string, DrawSpec>>();
function drawingRegistry(scope: string): Map<string, DrawSpec> {
  let r = drawingRegistries.get(scope);
  if (!r) {
    r = new Map();
    drawingRegistries.set(scope, r);
  }
  return r;
}

// A right-click "delete on all panes" target: identify the same drawing on every
// pane by its shared group id, or (for lines drawn independently per pane) by its
// geometry — same type at the same price / points, within a small tolerance.
type DeleteSpec = { groupId?: string; type: Drawing["type"]; price?: number; points?: { time: string; price: number }[] };
const priceTol = (p: number) => Math.max(1e-6, Math.abs(p) * 0.005); // ~0.5%
function drawingMatchesSpec(d: Drawing, spec: DeleteSpec): boolean {
  if (spec.groupId && d.groupId === spec.groupId) return true;
  if (d.type !== spec.type) return false;
  if (spec.type === "hline") {
    if (d.price == null || spec.price == null) return false;
    return Math.abs(d.price - spec.price) <= priceTol(spec.price);
  }
  const a = d.points, b = spec.points;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].time !== b[i].time || Math.abs(a[i].price - b[i].price) > priceTol(b[i].price)) return false;
  }
  return true;
}

/** A drawing as plain data (no chart/series binding) — what workspaces save. */
export type DrawingSpec = {
  id: string;
  groupId?: string;
  type: "hline" | "trendline" | "freehand";
  color: string;
  price?: number;
  points?: { time: string; price: number }[];
};

export interface ChartPaneHandle {
  getChart: () => IChartApi | null;
  fitContent: () => void;
  clearDrawings: () => void;
  /** This pane's drawings as plain specs (workspace save). */
  exportDrawings: () => DrawingSpec[];
}

interface ChartPaneProps {
  paneId: number;
  paneLabel: string;
  /** Shown before the label — the compared-stock chip (docs/charts-compare-stocks-plan.md C3). */
  paneBadge?: ReactNode;
  /** Namespace for pattern-recognition settings. The settings store is global
   *  and keyed by paneId, so hosts whose pane ids overlap the Charts tab's
   *  (e.g. Correlation's 1/2/3) must scope their keys ("corr" → "corr:1") or
   *  they clobber the Charts panes' saved pattern settings. Charts passes
   *  nothing (bare keys preserved). Must match the IndicatorsPanel's
   *  patternsScope so the panel edits the same key this pane reads. */
  patternsScope?: string;
  /** The panes this one talks to: drawing, measuring and crosshair-leave
   *  broadcasts carry it, and a pane only hears its own scope's. Charts passes
   *  nothing (""). The Scanner's scan view, laid over Charts, passes "scan", so
   *  "all panes" drawings, Clear and measurements stay on its own charts. */
  eventScope?: string;
  /** No "estimates held from here" line (wall tiles: too small, the wall's header has the dates). */
  hideValuationAsOf?: boolean;
  /** Daily-axis floor on px per bar (default 1). Small hosts (wall tiles)
   *  lower it so a narrow pane can still show years of daily bars. */
  minBarSpacing?: number;
  /** Persisted per-pane display frequency (from PaneInfo.freq); when provided
   *  with onPaneFreqChange the C/W/M chip is controlled and survives reloads.
   *  Absent (e.g. Correlation's reuse) -> local uncontrolled state. */
  paneFreqProp?: "chart" | "weekly" | "monthly";
  onPaneFreqChange?: (f: "chart" | "weekly" | "monthly") => void;
  /** Persisted Raw / Z / % / SymLog header toggle (PaneInfo.transform); with
   *  onPaneTransformChange it is controlled and survives reloads. Absent ->
   *  local uncontrolled state (Correlation, walls). */
  paneTransformProp?: SubTransformSetting;
  onPaneTransformChange?: (s: SubTransformSetting) => void;
  /** Compare mode (docs/charts-compare-stocks-plan.md §7): the price scale shows % change and every
   *  series in the pane is rebased to 0% at the left edge of the visible range (LWC Percentage mode,
   *  each series against its own first visible bar), all on the right axis. Controlled. */
  compareProp?: boolean;
  onCompareChange?: (on: boolean) => void;
  /** Controlled LOG price scale (with onLogScaleChange). Absent -> local state. */
  logScaleProp?: boolean;
  onLogScaleChange?: (on: boolean) => void;
  series: PlottedSeries[];
  ohlcData: any;
  activeTicker: string | null;
  chartConfig: ChartConfig;
  activeIndicators: ActiveIndicators;
  timeRange: string;
  activeTool: string;
  /** Hourly-frequency mode: series use epoch-second times; date-keyed extras
   *  (seeds, annotations, quarter shading) are skipped. */
  intraday?: boolean;
  /** Draw today's session so far (the live quote, lib/liveBar.ts) apart after the finished bars, and fold it into
   *  the week or month still forming. Never read by an indicator. Charts' own panes only. */
  liveDay?: boolean;
  /** On a 1H chart, the candle still forming (the alert store answers it apart from the closed ones,
   *  docs/one-price-source-plan.md step 7 part 3c): drawn apart, "Hour forming", never read by an indicator. */
  formingHour?: { time: number; open: number; high: number; low: number; close: number; volume?: number } | null;
  /** Override for the invisible spacer axis (non-daily frequencies). When set,
   *  the pane's shared time axis uses these times instead of the global daily
   *  date list, keeping logical-range sync aligned across panes. */
  spacerTimes?: (string | number)[] | null;
  /** The spacer is Charts' daily view (lib/dailyView.ts), whose axis changes with the name: keep the view's zoom and
   *  right edge when it changes, as on the date axis. Any other spacer refits the chart when it changes. */
  keepViewOnAxisChange?: boolean;
  drawColor: string;
  /** Measure tool: fill the shaded rectangle (vs. line + box only). */
  measureShade?: boolean;
  /** Measure tool: snap endpoints to the nearest data point (magnet mode). */
  measureMagnet?: boolean;
  /** Measure tool: mirror the measurement across all panes over the same time span. */
  measureAll?: boolean;
  /** "All panes" mode: mirror drawings (hline/trendline/freehand) and fractal
   *  anchoring onto every pane at the same time/price spot. */
  drawAll?: boolean;
  onCrosshairMove?: (data: { time: string; values: Record<string, number> } | null) => void;
  /** Host cascade for a sub-chart hover mirrored onto this pane's main chart
   *  (programmatic setCrosshairPosition never fires crosshairMove in LWC 5.1). */
  onSubCrosshairSync?: (paneId: number, time: unknown) => void;
  onDrawingAdded?: () => void;
  onDrawingDeleted?: () => void;
  /** Drawings to re-create on this pane (workspace restore), applied when
   *  `drawingsNonce` changes; retried until the pane's axis is ready. */
  drawingsSnapshot?: DrawingSpec[];
  drawingsNonce?: number;
  /** Called when the user clicks a candle while the "fractal-anchor" tool is active. */
  onFractalAnchorPick?: (date: string) => void;
  /** Called when the user right-click-deletes a fractal line — turns the indicator off. */
  onDeleteFractal?: () => void;
  /** Right-click "delete on all panes" for fractal lines — turns them off everywhere. */
  onDeleteFractalAll?: () => void;
  /** ✕ on a sub-indicator chart (RSI, ROC, registry, …) — turns that indicator
   *  off for this pane. Omitting it hides the close buttons. */
  onCloseSubIndicator?: (type: string) => void;
  /** Eye on a sub-indicator chart — toggles it into hiddenSubCharts (subplot
   *  unmounts, indicator state preserved). */
  onToggleHideSubIndicator?: (type: string) => void;
  /** Sub-chart header Raw / Z / % / SymLog change — persist it into
   *  ActiveIndicators.subTransforms (see withSubTransform). Omitted = the
   *  toggle still works but isn't saved. */
  onSubTransformChange?: (type: string, s: SubTransformSetting) => void;
  /** Sub-pane header "Apply indicator to this…": the host opens the
   *  Indicators panel's overlay form with this sub-pane as the source.
   *  Omitted = no button. */
  onRequestOverlay?: (source: string) => void;
  /** Header up/down arrows on a sub-pane: persist the pane's new sub-pane
   *  order (complete base-key list, top first → ActiveIndicators.subPaneOrder). */
  onReorderSubChart?: (order: string[]) => void;
  isActive?: boolean;
  onChartReady?: (paneId: number, chart: IChartApi) => void;
  onChartDestroyed?: (paneId: number) => void;
  onSeriesMapUpdate?: (paneId: number, seriesMap: Map<string, ISeriesApi<any>>) => void;
  showQuarterShading?: boolean;
  /** Macro regime bands (Charts toolbar › Regime shading; lib/regimeShading). */
  regimeBands?: RegimeBand[] | null;
  /** Sub-panes of lines the host computed (the scan view's engine lines). */
  suppliedPanes?: SuppliedPane[];
  /** Every indicator line this pane drew, as drawn: "price" (the lines on the candles, keyed by their instance tag,
   *  "sma#0" / "psar#i2") or a sub-pane's key ("rsi#s1", its lines keyed as for indicator-on-indicator, plus "first").
   *  The scan view reads Charts' value at the bar the scan read from these. */
  onDrawnLines?: (where: string, lines: DrawnLine[]) => void;
  /** Hide the header's C/W/M chip: a host whose every pane already is its own timeframe (the scan view). */
  hideFreqChip?: boolean;
  /** Earnings dates as YYYY-MM-DD strings to mark on charts */
  earningsDates?: string[];
  /** Ex-dividend dates as YYYY-MM-DD strings */
  exDivDates?: string[];
  /** Macro event vertical lines (CPI, NFP, FOMC, GDP) */
  macroEventLines?: { time: string; color: string; label?: string }[];
  /** Fiscal-year boundary lines (first earnings of each year), labeled FY{year} */
  fyBoundaryLines?: { time: string; color: string; label?: string }[];
  /** Color-by-variable: map of time → normalised [0,1] value for gradient coloring */
  colorByData?: Map<string, number> | null;
  /** Name of the color-by metric (for legend display) */
  colorByMetric?: string;
  /** Min/max range of the color-by variable (for legend display) */
  colorByRange?: { min: number; max: number } | null;
  /** Callback to clear color-by for this pane */
  onClearColorBy?: () => void;
  /** Right-click pane menu (Charts): duplicate a series into a new pane. */
  onDuplicateSeries?: (seriesId: string) => void;
  /** Right-click pane menu: swap a series' metric in place (fundamental transforms). */
  onChangeSeriesMetric?: (seriesId: string, newMetric: string) => void;
  /** Right-click pane menu: remove this whole pane. */
  onRemovePane?: (paneId: number) => void;
  /** Right-click pane menu: reorder this pane up/down (undefined at the ends). */
  onMovePaneUp?: () => void;
  onMovePaneDown?: () => void;
}

// Background grid line color by the user's prominence setting. "normal" is a
// touch brighter than the old hardcoded value; "bold" is clearly visible.
// Themed (docs/light-mode-plan.md): white ink on dark, dark ink on light.
export function gridColorFor(prominence?: "off" | "normal" | "bold"): string {
  const ink = chartTheme().ink;
  if (prominence === "off") return ink(0);
  if (prominence === "bold") return ink(0.14);
  return ink(0.06);
}

/** Map a moving-average line-style token to lightweight-charts' LineStyle enum. */
function maLineStyle(token?: string): LineStyle {
  switch (token) {
    case "dashed": return LineStyle.Dashed;
    case "dotted": return LineStyle.Dotted;
    case "largeDashed": return LineStyle.LargeDashed;
    case "sparseDotted": return LineStyle.SparseDotted;
    default: return LineStyle.Solid;
  }
}

/** Canvas dash pattern (px) for an MA line-style token, scaled by width — used by
 *  the gradient primitive so a gradient line keeps its chosen dash pattern. */
function maDashArray(token: string | undefined, w: number): number[] {
  switch (token) {
    case "dashed": return [w * 4, w * 3];
    case "dotted": return [w, w * 2];
    case "largeDashed": return [w * 8, w * 4];
    case "sparseDotted": return [w, w * 5];
    default: return [];
  }
}

/** Apply an alpha (0–1) to a hex or rgb(a) colour, returning an rgba() string.
 *  Undefined/≥1 opacity returns the colour unchanged. */
function withOpacity(color: string, opacity?: number): string {
  if (opacity === undefined || opacity >= 1) return color;
  const a = Math.max(0, opacity);
  if (color.startsWith("#")) {
    let hex = color.slice(1);
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(",").map((s) => s.trim());
    const a0 = p[3] !== undefined ? parseFloat(p[3]) : 1;
    return `rgba(${p[0]}, ${p[1]}, ${p[2]}, ${a0 * a})`;
  }
  return color;
}

// ── Sub-chart for oscillators/indicators (RSI, MACD, HA) rendered below the main chart ──
// Built-in ids plus any registry pane-indicator id (see indicatorRegistry.ts),
// so the union is widened to string.
type SubChartType = "rsi" | "macd" | "ha" | "atr" | "roc" | "stochastic" | "obv" | string;

/**
 * A sub-pane of lines the host supplies, computed elsewhere: the scan view's lines from the alert
 * engine that no Charts indicator gives the same way (shared/indicatorCatalog.json). Drawn under
 * the price pane after Charts' own sub-panes, as `ext:<key>`.
 */
/** One line a pane drew (ChartPane's onDrawnLines). */
export interface DrawnLine { key: string; label: string; data: { time: unknown; value: number }[] }

export interface SuppliedPane {
  key: string;
  title: string;
  lines: { label: string; color: string; data: { time: string | number; value: number }[] }[];
  /** Dashed lines at these values (the numbers the conditions compare with). */
  levels?: number[];
}

// Stable empty fallbacks — fresh literals per render would defeat the
// SubIndicatorChart effect's dependency check and recreate charts constantly.
const EMPTY_INSTANCES: IndicatorInstance[] = [];
const EMPTY_OHLC: OhlcBar[] = [];

/** Built-in sub-pane indicator ids (compute inlined in SubIndicatorChart, not
 *  registry-driven). "ha" stays a singleton — no instance support. */
const BUILTIN_SUB_KEYS = new Set(["rsi", "macd", "ha", "atr", "roc", "stochastic", "obv"]);
/** One sub-chart's saved transform: kind + lookback window (0 = expanding). */
export type SubTransformSetting = { t: DataTransform; w: number };

/** ActiveIndicators with one sub-chart's transform set (raw/All drops the key). */
export function withSubTransform<T extends { subTransforms?: Record<string, SubTransformSetting> }>(
  ind: T,
  key: string,
  s: SubTransformSetting,
): T {
  const next = { ...(ind.subTransforms ?? {}) };
  if (s.t === "raw" && !s.w) delete next[key];
  else next[key] = s;
  return { ...ind, subTransforms: Object.keys(next).length ? next : undefined };
}

/** Re-express every plotted series of a finished sub-chart through the pane's
 *  Raw / Z / % / SymLog transform (same math as the main panes' toggle). The
 *  indicator's own reference lines (2-point, untitled — RSI 30/70, zero line)
 *  mean nothing in transformed units, so they're hidden and replaced by the
 *  transform's own refs. Per-point fields (histogram colors) are kept.
 *  Candlestick series (Heikin-Ashi) are left untouched. */
export function applySubChartTransform(
  chart: IChartApi,
  transform: DataTransform,
  window: number,
  refColor = themed("rgba(255,255,255,0.15)"),
): void {
  if (transform === "raw") return;
  const key = (t: unknown) => (typeof t === "object" ? JSON.stringify(t) : String(t));
  let span: { first: unknown; last: unknown } | null = null;
  for (const pane of chart.panes()) {
    for (const s of pane.getSeries()) {
      if (s.seriesType() === "Candlestick" || s.seriesType() === "Bar") continue;
      const data = s.data() as any[];
      const pts = data.filter((p) => typeof p.value === "number" && Number.isFinite(p.value));
      if (pts.length === 0) continue; // spacer (whitespace-only)
      if (pts.length <= 2 && !(s.options() as any).title) {
        s.applyOptions({ visible: false });
        continue;
      }
      const tr = applyTransform(pts.map((p) => ({ time: p.time, value: p.value })), transform, window || undefined);
      const byTime = new Map(tr.map((p) => [key(p.time), p.value]));
      const next = pts
        .filter((p) => byTime.has(key(p.time)))
        .map((p) => ({ ...p, value: byTime.get(key(p.time))! }));
      s.setData(next as any);
      if (!span && next.length >= 2) span = { first: next[0].time, last: next[next.length - 1].time };
    }
  }
  if (!span) return;
  const levels = transform === "zscore" ? [0, 2, -2] : transform === "percentile" ? [50, 90, 10] : [0];
  for (const lvl of levels) {
    const ref = chart.addSeries(LineSeries, {
      color: refColor, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "",
      priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    });
    ref.setData([{ time: span.first as Time, value: lvl }, { time: span.last as Time, value: lvl }]);
  }
}

/** Raw / Z / % / SymLog + window toggle for a sub-chart header — the same
 *  control the main panes carry in their corner. */
export function SubTransformToggle({
  idPrefix,
  transform,
  onTransform,
  window,
  onWindow,
}: {
  idPrefix: string;
  transform: DataTransform;
  onTransform: (t: DataTransform) => void;
  window: number;
  onWindow: (w: number) => void;
}) {
  return (
    <div className="flex items-center gap-px" onDoubleClick={(e) => e.stopPropagation()}>
      {(["raw", "zscore", "percentile", "symlog"] as DataTransform[]).map((t) => (
        <button
          key={t}
          className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded transition-colors ${
            transform === t
              ? "bg-primary text-primary-foreground"
              : "bg-background/80 text-muted-foreground dark:text-muted-foreground/80 hover:text-muted-foreground"
          }`}
          onClick={(e) => { e.stopPropagation(); onTransform(t); }}
          title={t === "raw" ? "Raw indicator values"
            : t === "zscore" ? "Z-Score of this indicator vs its window"
            : t === "percentile" ? "Percentile rank (0–100) of this indicator vs its window"
            : "Sign-preserving log — compresses spikes, works with negatives"}
          data-testid={`${idPrefix}-transform-${t}`}
        >
          {t === "raw" ? "Raw" : t === "zscore" ? "Z" : t === "percentile" ? "%" : "SymLog"}
        </button>
      ))}
      {(transform === "zscore" || transform === "percentile") && (
        <select
          className="ml-0.5 text-[9px] font-mono bg-background/80 text-muted-foreground border border-border/50 rounded px-0.5 py-0.5 h-[18px] focus:outline-none focus:ring-1 focus:ring-primary"
          value={window}
          onChange={(e) => onWindow(Number(e.target.value))}
          onClick={(e) => e.stopPropagation()}
          title="Lookback window (All = expanding / all history)"
          data-testid={`${idPrefix}-transform-window`}
        >
          <option value={0}>All</option>
          <option value={63}>63d</option>
          <option value={126}>126d</option>
          <option value={252}>1Y</option>
          <option value={504}>2Y</option>
          <option value={756}>3Y</option>
          <option value={1260}>5Y</option>
        </select>
      )}
    </div>
  );
}

/** Built-in sub-pane ids that support multi-instance (see indicatorInstances). */
const BUILTIN_INSTANCE_SUB_IDS = ["rsi", "macd", "atr", "roc", "stochastic", "obv"] as const;

function SubIndicatorChart({
  type,
  indKey = "",
  instances = EMPTY_INSTANCES,
  freqSources,
  closeData,
  ohlcBars,
  ownCandles = null,
  fullDates,
  spacerTimes,
  activeIndicators,
  parentChart,
  baseLabel,
  lookbackEntries,
  axisLabelsVisible = true,
  priceLinesVisible = true,
  isMaximized = false,
  onToggleMaximize,
  onApplyOverlay,
  onClose,
  onHide,
  onReorder,
  height,
  onResizeStart,
  gridColor,
  gridVertColor,
  gridMinorColor,
  frequency,
  overlayDef,
  sourceData,
  sourceLineLabel,
  onPrimaryData,
  transformSetting,
  onTransformSetting,
  supplied,
}: {
  type: SubChartType;
  /** For an `ext:` pane: the lines to draw. */
  supplied?: SuppliedPane;
  /** Base indicator id this pane renders ("rsi", "macd", registry id) — the
   *  pane's `type` is the sub-chart KEY (base id, or "base#group" for a
   *  non-legacy instance pane group). Empty for "ovl:" panes. */
  indKey?: string;
  /** The indicator instances rendered in THIS pane group (see
   *  lib/indicatorInstances.ts) — one line-set per instance. */
  instances?: IndicatorInstance[];
  /** Shared per-frequency resample cache (one weekly/monthly resample per
   *  pane, reused by every instance). */
  freqSources?: FreqSourceCache;
  closeData: { time: string; value: number }[];
  /** Raw price OHLC bars for the active ticker — used by registry pane
   *  indicators (ADX, CCI, …) that need real high/low, not close-only. */
  ohlcBars: OhlcBar[];
  /** The stock's own candles under `closeData`, one per point, when that line is its close (else null): ATR,
   *  Stochastic and OBV read them as the alert engine does (lib/candleIndicators). */
  ownCandles?: OhlcBar[] | null;
  /** Global trading-date axis — used for the invisible spacer so the sub-chart
   *  shares identical logical indices with the parent pane (see below). */
  fullDates: string[];
  /** Non-daily frequency axis (weekly/monthly period-end dates or hourly epoch
   *  seconds). When set, the spacer MUST use it instead of the daily fullDates —
   *  the parent pane's spacer does (see the spacerSeriesRef effect), and the
   *  logical-range sync copies raw indices, so a daily spacer here would map
   *  the parent's window onto a completely different date span. */
  spacerTimes?: (string | number)[] | null;
  activeIndicators: ActiveIndicators;
  parentChart: IChartApi | null;
  baseLabel: string;
  /** Hover lookback-window lines drawn on THIS sub-chart (e.g. autocorr's
   *  window over RSI values renders on the RSI sub-chart, not the price
   *  chart). Undefined = no lines here. */
  lookbackEntries?: LookbackEntry[];
  /** Toolbar "Labels" toggle — false hides the right-axis badges here too. */
  axisLabelsVisible?: boolean;
  /** Toolbar "Px line" toggle — false hides the current-value lines here too. */
  priceLinesVisible?: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  /** "Apply indicator to this…" header button (non-overlay panes only). */
  onApplyOverlay?: () => void;
  /** Remove this indicator from the pane (the ✕ button in the header). */
  onClose?: () => void;
  /** Temporarily hide this subplot (state kept — see hiddenSubCharts). */
  onHide?: () => void;
  /** Move this subplot up (-1) / down (+1) in the stack (header arrows). */
  onReorder?: (dir: -1 | 1) => void;
  height?: number;
  onResizeStart?: (defaultH: number, e: React.MouseEvent) => void;
  gridColor: string;
  /** Vertical grid colour when it differs from the horizontal one (W2). */
  gridVertColor?: string;
  /** Minor horizontal grid colour; null/undefined = no minor lines (W2). */
  gridMinorColor?: string | null;
  /** Pane bar frequency ("hourly"|"daily"|"weekly"|"monthly") — drives
   *  frequency-specific registry param defaults. */
  frequency?: string;
  /** Set when type = "ovl:<id>": this pane renders the overlay indicator
   *  (MACD/RSI/ROC/Autocorr) computed ON `sourceData`. */
  overlayDef?: IndicatorOverlay | null;
  /** The source sub-chart line this overlay computes on (resolved by the
   *  parent from what the source pane published — see pickSourceLine). */
  sourceData?: { time: Time; value: number }[];
  /** Label of that line when the source has several ("ADX", "+DI"). */
  sourceLineLabel?: string;
  /** Non-ovl panes publish their first plotted series AND every output line
   *  here so derived overlay panes compute from exactly what's displayed. */
  onPrimaryData?: (type: string, data: PublishedSource) => void;
  /** Saved header transform (ActiveIndicators.subTransforms[type]). */
  transformSetting?: SubTransformSetting;
  /** Persist a header transform change; omitted = local, unsaved state. */
  onTransformSetting?: (s: SubTransformSetting) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const syncingRef = useRef(false);
  const { colors: IC } = useIndicatorColors();
  // Toolbar Labels / Px-line state, read through refs by the creation effect
  // so flipping them (incl. every hover enter/leave in "hover" mode) applies
  // to the live series below instead of rebuilding the chart.
  const chromeFlagsRef = useRef({ labels: axisLabelsVisible, px: priceLinesVisible });
  chromeFlagsRef.current = { labels: axisLabelsVisible, px: priceLinesVisible };
  const subSeriesRef = useRef<any[]>([]);
  const subLabelsOffRef = useRef<Set<any>>(new Set());
  // Header Raw / Z / % / SymLog toggle (same control as the main panes).
  const [localTransform, setLocalTransform] = useState<SubTransformSetting>({ t: "raw", w: 0 });
  const txSetting = onTransformSetting ? (transformSetting ?? { t: "raw" as DataTransform, w: 0 }) : localTransform;
  const subTransform = txSetting.t;
  const subTransformWindow = txSetting.w;
  const setTx = (s: SubTransformSetting) => (onTransformSetting ? onTransformSetting(s) : setLocalTransform(s));
  // A pane the Alert indicator's store draws (the Alert indicator, the engine's own indicators) draws again when the
  // server's answer arrives (stock-alerts/viz/alert-series): how they draw where the engine isn't on.
  const alertRev = useAlertStoreRev(activeIndicators);
  const engineRev = useChartsEngineRev(); // draws again once the indicator engine is on

  // Create chart + populate data (recreated when deps change)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || closeData.length === 0) return;

    // Destroy old chart
    if (chartRef.current) {
      try { (window as any).__subCharts?.delete(chartRef.current); } catch {}
      try { chartRef.current.remove(); } catch {}
      chartRef.current = null;
    }

    const rect = el.getBoundingClientRect();
    const chart = createThemedChart(el, {
      width: rect.width || 300,
      height: rect.height || 80,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: chartTheme().text,
        fontSize: 10,
        fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
      },
      grid: {
        vertLines: { color: gridVertColor ?? gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: chartTheme().crosshair, width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: chartTheme().crosshairLabelBg },
        horzLine: { color: chartTheme().crosshair, width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: chartTheme().crosshairLabelBg },
      },
      rightPriceScale: { borderColor: chartTheme().border, minimumWidth: 70 },
      timeScale: {
        borderColor: chartTheme().border,
        visible: false,
        rightOffset: 5,
        barSpacing: 3,
        // Match the parent pane: hourly axes need sub-pixel bar spacing or the
        // logical-range sync clamps this sub-chart short of the parent's window.
        minBarSpacing: 0.05,
      },
      handleScroll: { mouseWheel: false, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true },
    });
    chartRef.current = chart;
    if (gridMinorColor) {
      try { chart.panes()[0]?.attachPrimitive(new MinorGridPrimitive(gridMinorColor) as never); } catch { /* ignore */ }
    }
    let firstSubSeries: any = null;
    // Tagged output series that aren't in subSeriesList (MACD histogram) but
    // can still be an overlay's source line (see lib/indicatorLines).
    const extraLineSeries: any[] = [];
    // Collect all named series in this sub-chart for value extraction
    const subSeriesList: any[] = [];
    subSeriesRef.current = subSeriesList;
    const { labels: axisLabelsVisible, px: priceLinesVisible } = chromeFlagsRef.current;
    // Per-instance labels/px-line overrides, applied AT CREATION: the global
    // pass at the end of this effect only ever turns chrome OFF, so a hidden
    // instance stays hidden while the rest of the pane keeps its labels. The
    // toggle effect below skips labels-off series; a px-line off is written
    // straight onto the series so the global "restore" lands back on off.
    const labelsOffSet = new Set<any>();
    subLabelsOffRef.current = labelsOffSet;
    const applyInstChrome = (s: any, inst: IndicatorInstance) => {
      if (inst.labelsOff) { labelsOffSet.add(s); setSeriesAxisLabels(s, false); }
      if (inst.priceLineOff) { try { s.applyOptions({ priceLineVisible: false }); } catch {} }
    };

    // Invisible spacer spanning the full global date axis — identical to the one
    // the main panes carry (see the `spacerSeriesRef` effect below). Without it,
    // this sub-chart's logical index 0 would be its first indicator bar (RSI is
    // trimmed by its warmup period, ~14 bars in), so the logical-range sync with
    // the parent (see "Sync time scale with parent" below) would slide the
    // oscillator horizontally off the price bars it is derived from. Giving the
    // sub-chart the same full-axis spacer makes logical index i map to the same
    // date here as in the parent, so RSI/MACD/etc. stay aligned by date.
    const axisTimes: (string | number)[] = spacerTimes?.length ? spacerTimes : fullDates;
    if (axisTimes.length > 0) {
      try {
        const spacer = chart.addSeries(LineSeries, {
          visible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          autoscaleInfoProvider: () => null,
        });
        spacer.setData(axisTimes.map((t) => ({ time: t as unknown as Time })));
      } catch {}
    }

    // ── Derived overlay pane: MACD/RSI/ROC/Autocorr computed ON another
    // indicator's displayed series (type = "ovl:<id>"). Renders exactly like
    // a built-in sub-chart — own axis, reference lines, readout titles.
    if (type.startsWith("ovl:") && overlayDef) {
      const o = overlayDef;
      const src = (sourceData ?? []).filter((d) => typeof d.value === "number" && Number.isFinite(d.value));
      if (src.length > 5) {
        const srcName = sourceLabelOf(o.source, activeIndicators.indicatorOverlays);
        const srcLabel = sourceLineLabel ? `${srcName} · ${sourceLineLabel}` : srcName;
        const addL = (
          data: { time: any; value: number }[],
          title: string,
          color: string,
          opts: Record<string, unknown> = {},
        ) => {
          if (!data?.length) return null;
          const s = chart.addSeries(LineSeries, {
            color, lineWidth: 1, title,
            priceLineVisible: false,
            ...opts,
          });
          s.setData(data);
          if (title) subSeriesList.push(s);
          if (!firstSubSeries && title) firstSubSeries = s;
          return s;
        };
        const dotted = (points: { time: any; value: number }[], color = themed("rgba(255,255,255,0.15)")) =>
          addL(points, "", color, { lineStyle: LineStyle.Dotted, crosshairMarkerVisible: false, lastValueVisible: false });
        const refSpan = (data: { time: any; value: number }[], lvl: number, color?: string) => {
          if (data.length >= 2) dotted([{ time: data[0].time, value: lvl }, { time: data[data.length - 1].time, value: lvl }], color);
        };
        try {
          if (o.type === "macd") {
            const mc = computeMACD(src as any, o.period, o.slow ?? 26, o.signal ?? 9);
            if (mc.histogram.length > 0) {
              const hist = chart.addSeries(HistogramSeries, {
                title: "", base: 0, lastValueVisible: false, priceLineVisible: false,
              });
              hist.setData(mc.histogram.map((d) => ({
                time: d.time as Time,
                value: d.value,
                color: d.value >= 0 ? (IC as any).macd_histogram_pos ?? "#22c55e" : (IC as any).macd_histogram_neg ?? "#ef4444",
              })));
              tagLine(hist, "hist", "Histogram");
              extraLineSeries.push(hist);
            }
            // Tagged so a chained overlay can pick MACD / Signal / Histogram.
            const mLine = addL(mc.macdLine, `MACD on ${srcLabel}`, IC.macd_line);
            if (mLine) tagLine(mLine, "macd", "MACD");
            const sLine = addL(mc.signalLine, `Signal`, IC.macd_signal, { crosshairMarkerVisible: false });
            if (sLine) tagLine(sLine, "signal", "Signal");
            refSpan(mc.macdLine, 0);
          } else if (o.type === "rsi") {
            const rs = computeRSI(src as any, o.period);
            addL(rs, `RSI${o.period} on ${srcLabel}`, IC.rsi_line);
            refSpan(rs, 70, IC.rsi_overbought);
            refSpan(rs, 30, IC.rsi_oversold);
          } else if (o.type === "roc") {
            const rc = computeROC(src as any, o.period);
            addL(rc, `ROC${o.period} on ${srcLabel}`, IC.roc);
            refSpan(rc, 0);
          } else if (o.type === "autocorr") {
            const lag = Math.max(1, o.lag ?? 1);
            const ac = rollingAutocorrOfSeries(src as any, lag, o.period);
            addL(ac, `AC(lag ${lag}, w${o.period}) on ${srcLabel}`, (IC as any).autocorr_line ?? "#e879f9");
            const th = 1.96 / Math.sqrt(Math.max(1, o.period - lag));
            refSpan(ac, 0);
            refSpan(ac, th);
            refSpan(ac, -th);
          } else if (o.type === "zscore") {
            const z = rollingZScoreOfSeries(src as any, o.period);
            addL(z, `Z ${o.period} on ${srcLabel}`, IC.zscore_line ?? "#38bdf8");
            refSpan(z, 0);
            refSpan(z, 2, IC.zscore_ref);
            refSpan(z, -2, IC.zscore_ref);
          } else if (o.type === "pctrank") {
            const pr = rollingPercentileOfSeries(src as any, o.period);
            addL(pr, `PctRank ${o.period} on ${srcLabel}`, IC.pctrank_line ?? "#fbbf24");
            refSpan(pr, 50);
            refSpan(pr, 90, IC.pctrank_ref);
            refSpan(pr, 10, IC.pctrank_ref);
          } else if (isRegOverlayType(o.type)) {
            // Any registry sub-pane indicator ON this line (bars o=h=l=c).
            const def = regOverlayDef(o.type);
            if (def?.renderPane) {
              def.renderPane(
                {
                  chart,
                  colors: IC as unknown as Record<string, string>,
                  baseLabel: ` on ${srcLabel}${regOverlayTag(def)}`,
                  register: (s, lineKey) => {
                    if (lineKey) tagLine(s, lineKey, def.outputs?.find((x) => x.key === lineKey)?.label);
                    subSeriesList.push(s);
                    if (!firstSubSeries) firstSubSeries = s;
                  },
                  refLine: (lvl, color, first, last) => { dotted([{ time: first, value: lvl }, { time: last, value: lvl }], color); },
                },
                lineBars(src) as OhlcBar[],
                regOverlayParams(def, o.params),
              );
            }
          }
          chart.timeScale().fitContent();
        } catch {}
      }
    }

    if (indKey === "rsi" && instances.length > 0) {
      // One RSI line per instance (period × own compute frequency — this is
      // what lets RSI 14 daily and RSI 14 weekly coexist). Weekly/monthly
      // instances compute on resampled closes (points on period-end dates); a
      // frequency at/below the chart's own is a no-op — treated as "chart" so
      // the title doesn't carry a misleading W/M suffix (see effectiveFreq).
      let rsiData: { time: Time; value: number }[] = [];
      let lineIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(frequency, inst);
        const rsiInput = eff && freqSources
          ? (freqSources.close(eff) as unknown as typeof closeData)
          : closeData;
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const data = computeRSI(rsiInput, p);
          if (!data.length) continue;
          const rsiLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.rsi_line, lineIdx),
            lineWidth: 1,
            title: `RSI ${p}${freqSuffix(eff)}${baseLabel}`,
          });
          rsiLine.setData(data);
          applyInstChrome(rsiLine, inst);
          subSeriesList.push(rsiLine);
          if (!firstSubSeries) firstSubSeries = rsiLine;
          if (!rsiData.length) rsiData = data as any;
          lineIdx++;
        }
      }
      if (rsiData.length > 0) {
        // Overbought/oversold reference lines
        const first = rsiData[0].time;
        const last = rsiData[rsiData.length - 1].time;
        for (const [level, color] of [
          [70, IC.rsi_overbought],
          [30, IC.rsi_oversold],
        ] as [number, string][]) {
          const ref = chart.addSeries(LineSeries, {
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            title: "",
            crosshairMarkerVisible: false,
          });
          ref.setData([{ time: first, value: level }, { time: last, value: level }]);
        }
        chart.timeScale().fitContent();
      }
    }

    if (indKey === "macd" && instances.length > 0) {
      // One MACD per instance (own fast/slow/signal + compute frequency). The
      // histogram draws only for the FIRST instance of a merged pane —
      // overlapped histograms are unreadable; extras get shaded line pairs.
      let zeroSpan: { time: Time; value: number }[] = [];
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(frequency, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as unknown as typeof closeData) : closeData;
        const fast = typeof inst.params.fast === "number" ? inst.params.fast : 12;
        const slow = typeof inst.params.slow === "number" ? inst.params.slow : 26;
        const signal = typeof inst.params.signal === "number" ? inst.params.signal : 9;
        const macd = computeMACD(input, fast, slow, signal);
        if (macd.macdLine.length === 0) return;
        // Histogram first so the MACD/signal lines draw on top of the bars.
        if (ii === 0 && macd.histogram.length > 0) {
          const hist = chart.addSeries(HistogramSeries, {
            title: "",
            base: 0,
            lastValueVisible: false,
            priceLineVisible: false,
          });
          hist.setData(macd.histogram.map((d) => ({
            time: d.time as Time,
            value: d.value,
            color: d.value >= 0 ? (IC as any).macd_histogram_pos ?? "#22c55e" : (IC as any).macd_histogram_neg ?? "#ef4444",
          })));
          tagLine(hist, "hist", "Histogram");
          extraLineSeries.push(hist);
        }
        const sfx = freqSuffix(eff);
        const ml = chart.addSeries(LineSeries, {
          color: shadeHex(IC.macd_line, ii),
          lineWidth: 1,
          title: `MACD${sfx ? ` ${sfx}` : ""}${baseLabel}`,
        });
        ml.setData(macd.macdLine);
        tagLine(ml, `${instLinePrefix(ii, inst.iid)}macd`, "MACD");
        applyInstChrome(ml, inst);
        subSeriesList.push(ml);
        if (!firstSubSeries) firstSubSeries = ml;

        const sl = chart.addSeries(LineSeries, {
          color: shadeHex(IC.macd_signal, ii),
          lineWidth: 1,
          title: sfx ? `Signal ${sfx}` : "Signal",
          crosshairMarkerVisible: false,
        });
        sl.setData(macd.signalLine);
        tagLine(sl, `${instLinePrefix(ii, inst.iid)}signal`, "Signal");
        applyInstChrome(sl, inst);
        subSeriesList.push(sl);
        if (!zeroSpan.length) zeroSpan = macd.macdLine as any;
      });
      if (zeroSpan.length >= 2) {
        const zl = chart.addSeries(LineSeries, {
          color: themed("rgba(255,255,255,0.15)"),
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          title: "",
          crosshairMarkerVisible: false,
        });
        zl.setData([
          { time: zeroSpan[0].time, value: 0 },
          { time: zeroSpan[zeroSpan.length - 1].time, value: 0 },
        ]);
      }
      if (zeroSpan.length > 0) chart.timeScale().fitContent();
    }

    if (type === "ha" && activeIndicators.heikinAshi) {
      const haSmoothing: HASmoothConfig | undefined =
        typeof activeIndicators.heikinAshi === "object" ? activeIndicators.heikinAshi : undefined;
      const haCandles = computeHeikinAshi(closeData, haSmoothing);
      if (haCandles.length > 0) {
        const haSeries = chart.addSeries(CandlestickSeries, {
          upColor: IC.ha_up,
          downColor: IC.ha_down,
          borderUpColor: IC.ha_up,
          borderDownColor: IC.ha_down,
          wickUpColor: IC.ha_up,
          wickDownColor: IC.ha_down,
          title: `HA${baseLabel}`,
        });
        haSeries.setData(
          haCandles.map(c => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close }))
        );
        subSeriesList.push(haSeries);
        if (!firstSubSeries) firstSubSeries = haSeries;
        chart.timeScale().fitContent();
      }
    }

    // ATR, Stochastic and OBV read the stock's own candles (resampled with the closes for a W/M instance), as the
    // alert engine does; any other line stands in as o=h=l=c bars, and says so (lib/candleIndicators).
    const candleBarsFor = (eff: ReturnType<typeof effectiveFreq>) => {
      const input = eff && freqSources ? (freqSources.close(eff) as unknown as typeof closeData) : closeData;
      const candles = ownCandles && eff ? resampleIndicatorBars(ownCandles, eff as "weekly" | "monthly") : ownCandles;
      return indicatorBars(input, candles);
    };

    // ── ATR (one line per instance: period × compute frequency) ──
    if (indKey === "atr" && instances.length > 0) {
      let atrIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(frequency, inst);
        const src = candleBarsFor(eff);
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const atrData = atrLine(src.bars, p);
          if (!atrData.length) continue;
          const atrSeries = chart.addSeries(LineSeries, {
            color: shadeHex(IC.atr, atrIdx),
            lineWidth: 1,
            title: `ATR ${p}${freqSuffix(eff)}${sourceNote(src.candles, false, false)}${baseLabel}`,
          });
          atrSeries.setData(atrData as { time: Time; value: number }[]);
          applyInstChrome(atrSeries, inst);
          subSeriesList.push(atrSeries);
          if (!firstSubSeries) firstSubSeries = atrSeries;
          chart.timeScale().fitContent();
          atrIdx++;
        }
      }
    }

    // ── ROC (one line per instance: period × compute frequency) ──
    if (indKey === "roc" && instances.length > 0) {
      let rocData: { time: Time; value: number }[] = [];
      let rocIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(frequency, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as unknown as typeof closeData) : closeData;
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const data = computeROC(input, p);
          if (!data.length) continue;
          const rocLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.roc, rocIdx),
            lineWidth: 1,
            title: `ROC ${p}${freqSuffix(eff)}${baseLabel}`,
          });
          rocLine.setData(data);
          applyInstChrome(rocLine, inst);
          subSeriesList.push(rocLine);
          if (!firstSubSeries) firstSubSeries = rocLine;
          if (!rocData.length) rocData = data as any;
          rocIdx++;
        }
      }
      if (rocData.length > 0) {
        // Zero line
        if (rocData.length >= 2) {
          const zl = chart.addSeries(LineSeries, {
            color: themed("rgba(255,255,255,0.15)"),
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            title: "",
            crosshairMarkerVisible: false,
          });
          zl.setData([
            { time: rocData[0].time, value: 0 },
            { time: rocData[rocData.length - 1].time, value: 0 },
          ]);
        }
        chart.timeScale().fitContent();
      }
    }

    // ── Stochastic (one %K/%D pair per instance) ──
    if (indKey === "stochastic" && instances.length > 0) {
      let refSpan: { time: Time; value: number }[] = [];
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(frequency, inst);
        const src = candleBarsFor(eff);
        const kPeriod = typeof inst.params.kPeriod === "number" ? inst.params.kPeriod : 14;
        const dPeriod = typeof inst.params.dPeriod === "number" ? inst.params.dPeriod : 3;
        const stoch = stochLines(src.bars, kPeriod, dPeriod);
        if (stoch.k.length === 0) return;
        const sfx = freqSuffix(eff);
        const kLine = chart.addSeries(LineSeries, {
          color: shadeHex(IC.stoch_k, ii),
          lineWidth: 1,
          title: `%K(${kPeriod})${sfx}${sourceNote(src.candles, false, false)}${baseLabel}`,
        });
        kLine.setData(stoch.k as { time: Time; value: number }[]);
        tagLine(kLine, `${instLinePrefix(ii, inst.iid)}k`, "%K");
        applyInstChrome(kLine, inst);
        subSeriesList.push(kLine);
        if (!firstSubSeries) firstSubSeries = kLine;

        if (stoch.d.length > 0) {
          const dLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.stoch_d, ii),
            lineWidth: 1,
            title: `%D(${dPeriod})${sfx}`,
            crosshairMarkerVisible: false,
          });
          dLine.setData(stoch.d as { time: Time; value: number }[]);
          tagLine(dLine, `${instLinePrefix(ii, inst.iid)}d`, "%D");
          applyInstChrome(dLine, inst);
          subSeriesList.push(dLine);
        }
        if (!refSpan.length) refSpan = stoch.k as any;
      });
      if (refSpan.length > 0) {
        // Overbought/Oversold reference lines (once per pane)
        const first = refSpan[0].time;
        const last = refSpan[refSpan.length - 1].time;
        for (const [level, color] of [
          [80, IC.stoch_overbought],
          [20, IC.stoch_oversold],
        ] as [number, string][]) {
          const ref = chart.addSeries(LineSeries, {
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            title: "",
            crosshairMarkerVisible: false,
          });
          ref.setData([{ time: first, value: level }, { time: last, value: level }]);
        }
        chart.timeScale().fitContent();
      }
    }

    // ── OBV (parameterless — instances differ only by compute frequency) ──
    if (indKey === "obv" && instances.length > 0) {
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(frequency, inst);
        const src = candleBarsFor(eff);
        const obv = obvLine(src.bars);
        if (src.bars.length < 2) return;
        const obvSeries = chart.addSeries(LineSeries, {
          color: shadeHex(IC.obv, ii),
          lineWidth: 1,
          title: `OBV${freqSuffix(eff) ? ` ${freqSuffix(eff)}` : ""}${sourceNote(src.candles, true, obv.volume)}${baseLabel}`,
        });
        obvSeries.setData(obv.line as { time: Time; value: number }[]);
        applyInstChrome(obvSeries, inst);
        subSeriesList.push(obvSeries);
        if (!firstSubSeries) firstSubSeries = obvSeries;
        chart.timeScale().fitContent();
      });
    }

    // ── Registry-driven pane indicators (ADX, CCI, Williams %R, Aroon, …) ──
    // Any sub-chart whose base id is a registry id renders here generically:
    // compute on real OHLC, draw its series, add reference lines. No per-
    // indicator branch — the descriptor's renderPane does the work. One
    // render per INSTANCE in this pane group (each with its own params +
    // compute frequency); extras get shaded colors and skip the ref lines.
    const regDef = indKey && !BUILTIN_SUB_KEYS.has(indKey) ? getIndicatorDef(indKey) : undefined;
    if (type.startsWith("ext:") && supplied) {
      for (const l of supplied.lines) {
        const data = l.data.filter((d) => Number.isFinite(d.value)) as { time: Time; value: number }[];
        if (!data.length) continue;
        const line = chart.addSeries(LineSeries, { color: l.color, lineWidth: 2, title: l.label, priceLineVisible: false });
        line.setData(data);
        subSeriesList.push(line);
        if (!firstSubSeries) {
          firstSubSeries = line;
          for (const level of supplied.levels ?? []) {
            line.createPriceLine({ price: level, color: l.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
          }
        }
      }
      chart.timeScale().fitContent();
    }

    if (regDef?.renderPane && instances.length > 0) {
      const drawRefLine = (level: number, color: string, first: unknown, last: unknown) => {
        const ref = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          title: "",
          crosshairMarkerVisible: false,
        });
        ref.setData([
          { time: first as Time, value: level },
          { time: last as Time, value: level },
        ]);
      };
      let drewAny = false;
      let lineIdx = 0; // shading index across instances AND multi-param values
      instances.forEach((inst, instIdx) => {
        const eff = effectiveFreq(frequency, inst);
        // Close-only indicators still work on panes without real OHLC (ratios,
        // derived series) via synthesized o=h=l=c bars from the primary series.
        // An ownCandles def (the Alert indicator) reads the stock's own candles and volume, as the alert engine does,
        // and is told when a line's closes stand in instead (ctx.source).
        const own = regDef.ownCandles ? candleBarsFor(eff) : null;
        const regBars: OhlcBar[] = own
          ? own.bars.filter((b) => Number.isFinite(b.close))
          : ohlcBars.length > 0
            ? (freqSources && eff ? freqSources.ohlc(eff) : ohlcBars)
            : regDef.worksOnCloseOnly
              ? ((freqSources && eff ? freqSources.close(eff) : closeData) as { time: string; value: number }[])
                  .map((d) => ({ time: d.time, open: d.value, high: d.value, low: d.value, close: d.value }))
              : [];
        if (!regBars.length) return;
        const regSt: RegistryIndicatorState = { enabled: true, params: inst.params };
        const params = resolveParams(regDef, regSt, frequency);
        // Multi-instance param (e.g. autocorr lag list) still renders once per
        // value WITHIN this instance.
        const instValues: (number | null)[] = regDef.multiInstanceParam
          ? resolveParamList(regDef, regSt, frequency, regDef.multiInstanceParam)
          : [null];
        // W/M suffix rides on baseLabel so every series title this instance
        // draws is distinguishable from its chart-frequency sibling.
        const instLabel = eff ? `${freqSuffix(eff)}${baseLabel}` : baseLabel;
        instValues.forEach((iv) => {
          const p2 = iv === null ? params : { ...params, [regDef.multiInstanceParam!]: iv };
          const lineKey = regDef.colorKeys[0];
          const colors =
            lineIdx === 0
              ? (IC as unknown as Record<string, string>)
              : { ...(IC as unknown as Record<string, string>), [lineKey]: shadeHex((IC as Record<string, string>)[lineKey], lineIdx) };
          regDef.renderPane!(
            {
              chart,
              colors,
              baseLabel: instLabel,
              register: (s, lineKey) => {
                if (lineKey) {
                  // Instance / multi-value prefixes keep keys unique in a merged pane.
                  const vpre = iv !== null && iv !== instValues[0] ? `${iv}:` : "";
                  tagLine(s, `${instLinePrefix(instIdx, inst.iid)}${vpre}${lineKey}`,
                    regDef.outputs?.find((o) => o.key === lineKey)?.label);
                }
                applyInstChrome(s, inst);
                subSeriesList.push(s);
                if (!firstSubSeries) firstSubSeries = s;
              },
              refLine: instIdx === 0 && iv === instValues[0] ? drawRefLine : () => {},
              ...(regDef.components?.length ? { hiddenParts: new Set(inst.hiddenParts ?? []) } : {}),
              ...(inst.text ? { text: inst.text } : {}),
              ...(own ? { source: { candles: own.candles, volume: own.candles && hasVolume(regBars) } } : {}),
            },
            regBars,
            p2,
          );
          drewAny = true;
          lineIdx++;
        });
      });
      if (drewAny) chart.timeScale().fitContent();
    }

    // ── Indicator-on-indicator overlays (EMA of RSI, Bollinger on RSI,
    // StochRSI, MACD of RSI, …). Source values come straight from the first
    // plotted series, so this works identically for built-in AND registry
    // sub-charts. MACD gets its own hidden bottom-band scale — its values
    // live near 0, not on the source's scale.
    // (MACD/RSI/ROC/Autocorr overlays render as their OWN panes — see the
    // "ovl:" branch above — so only same-domain overlays stay in-pane here.)
    const paneOverlays = (activeIndicators.indicatorOverlays ?? []).filter(
      (o) => o.source === type && !PANE_OVERLAY_TYPES.has(o.type),
    );
    // Every output line this pane drew, BEFORE in-pane overlays add theirs —
    // overlays here pick one via sourceLine, and the same set is published
    // to derived "ovl:" panes below.
    const ownLines: PublishedSource = {
      first: firstSubSeries ? seriesPoints(firstSubSeries) : [],
      // Overlay panes publish too — they can be a chained source (P4).
      lines: collectLines([...subSeriesList, ...extraLineSeries]),
    };
    const extraLevels = activeIndicators.subLevels?.[type];
    if (extraLevels?.length && firstSubSeries) {
      for (const level of extraLevels) {
        firstSubSeries.createPriceLine({ price: level, color: "rgba(148, 163, 184, 0.9)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      }
    }

    if (paneOverlays.length > 0 && firstSubSeries) {
      {
        const OVERLAY_PALETTE = ["#38bdf8", "#f472b6", "#facc15", "#4ade80", "#c084fc", "#fb923c"];
        // Pane keys can carry an instance group ("adx#i1") — label by base id.
        const baseSrcLabel = subChartSourceLabel(type);
        paneOverlays.forEach((o, oi) => {
          const pick = pickSourceLine(ownLines, o.sourceLine);
          const srcData = (pick?.data ?? []) as { time: Time; value: number }[];
          if (srcData.length <= 5) return;
          const srcLabel = ownLines.lines.length > 1 && pick?.label ? `${baseSrcLabel} · ${pick.label}` : baseSrcLabel;
          const color = OVERLAY_PALETTE[oi % OVERLAY_PALETTE.length];
          const addLine = (data: { time: any; value: number }[], title: string, opts: Record<string, unknown> = {}) => {
            if (!data?.length) return null;
            const s = chart.addSeries(LineSeries, {
              color, lineWidth: 1, title,
              priceLineVisible: false, lastValueVisible: false,
              ...opts,
            });
            s.setData(data);
            subSeriesList.push(s);
            return s;
          };
          try {
            if (o.type === "bollinger") {
              const bb = computeBollingerBands(srcData as any, o.period, o.mult ?? 2);
              addLine(bb.basis, `BB${o.period} on ${srcLabel}`);
              addLine(bb.upper, "", { lineStyle: LineStyle.Dotted });
              addLine(bb.lower, "", { lineStyle: LineStyle.Dotted });
            } else if (o.type === "meanband") {
              const rb = computeRollingMeanBands(srcData as any, o.period);
              addLine(rb.mean, `Mean${o.period} on ${srcLabel}`, { lineStyle: LineStyle.LargeDashed });
              const maxMult = o.mult ?? 2;
              for (const b of rb.bands) {
                if (Math.abs(b.mult) <= maxMult) addLine(b.data, "", { lineStyle: LineStyle.Dotted });
              }
            } else if (o.type === "stochastic") {
              const so = computeStochastic(srcData as any, o.period, o.d ?? 3);
              addLine(so.k, `Stoch${o.period} on ${srcLabel}`);
              addLine(so.d, "", { lineStyle: LineStyle.Dotted });
            } else if (o.type === "macd") {
              const mc = computeMACD(srcData as any, o.period, o.slow ?? 26, o.signal ?? 9);
              const scaleId = `ovl-macd-${o.id}`;
              if (mc.histogram.length > 0) {
                const hist = chart.addSeries(HistogramSeries, {
                  title: "", base: 0, lastValueVisible: false, priceLineVisible: false,
                  priceScaleId: scaleId,
                });
                hist.setData(mc.histogram.map((d) => ({
                  time: d.time as Time,
                  value: d.value,
                  color: d.value >= 0 ? (IC as any).macd_histogram_pos ?? "#22c55e" : (IC as any).macd_histogram_neg ?? "#ef4444",
                })));
              }
              const m1 = addLine(mc.macdLine, `MACD on ${srcLabel}`, { priceScaleId: scaleId });
              addLine(mc.signalLine, "", { priceScaleId: scaleId, lineStyle: LineStyle.Dotted });
              try {
                m1?.priceScale().applyOptions({ scaleMargins: { top: 0.7, bottom: 0.02 }, visible: false });
              } catch {}
            } else if (o.type === "roc") {
              // ROC of the indicator — percent around 0, own hidden bottom
              // band with a zero reference line.
              const rc = computeROC(srcData as any, o.period);
              const scaleId = `ovl-roc-${o.id}`;
              const line = addLine(rc, `ROC${o.period} on ${srcLabel}`, { priceScaleId: scaleId });
              if (rc.length >= 2) {
                addLine(
                  [{ time: rc[0].time, value: 0 }, { time: rc[rc.length - 1].time, value: 0 }],
                  "",
                  { priceScaleId: scaleId, lineStyle: LineStyle.Dotted },
                );
              }
              try {
                line?.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0.02 }, visible: false });
              } catch {}
            } else if (o.type === "autocorr") {
              // Rolling autocorrelation OF the indicator itself (e.g. AC of
              // RSI on the RSI pane). Own hidden bottom scale with a zero
              // line and the ±1.96/√(window−lag) white-noise band.
              const lag = Math.max(1, o.lag ?? 1);
              const ac = rollingAutocorrOfSeries(srcData as any, lag, o.period);
              const scaleId = `ovl-ac-${o.id}`;
              const line = addLine(ac, `AC(lag ${lag}, w${o.period}) on ${srcLabel}`, { priceScaleId: scaleId });
              if (ac.length >= 2) {
                const th = 1.96 / Math.sqrt(Math.max(1, o.period - lag));
                for (const lvl of [0, th, -th]) {
                  addLine(
                    [{ time: ac[0].time, value: lvl }, { time: ac[ac.length - 1].time, value: lvl }],
                    "",
                    { priceScaleId: scaleId, lineStyle: LineStyle.Dotted },
                  );
                }
              }
              try {
                line?.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0.02 }, visible: false });
              } catch {}
            } else if (o.type === "rsi") {
              // RSI of the indicator (e.g. RSI on % from MA). Own hidden
              // bottom-band scale — the source pane usually isn't 0–100 —
              // with 30/70 overbought/oversold reference lines.
              const rs = computeRSI(srcData as any, o.period);
              const scaleId = `ovl-rsi-${o.id}`;
              const line = addLine(rs, `RSI${o.period} on ${srcLabel}`, { priceScaleId: scaleId });
              if (rs.length >= 2) {
                for (const lvl of [70, 30]) {
                  addLine(
                    [{ time: rs[0].time, value: lvl }, { time: rs[rs.length - 1].time, value: lvl }],
                    "",
                    { priceScaleId: scaleId, lineStyle: LineStyle.Dotted },
                  );
                }
              }
              try {
                line?.priceScale().applyOptions({ scaleMargins: { top: 0.68, bottom: 0.02 }, visible: false });
              } catch {}
            } else {
              // One of the 12 maEngine moving averages (lowercase type id).
              const vals = srcData.map((d) => d.value);
              const ma = computeMaByType(vals, o.period, o.type.toUpperCase() as MaType);
              const data = srcData
                .map((d, i) => ({ time: d.time, value: ma[i] as number }))
                .filter((d) => typeof d.value === "number" && Number.isFinite(d.value));
              addLine(data, `${o.type.toUpperCase()}${o.period} on ${srcLabel}`);
            }
          } catch {}
        });
      }
    }

    // Toolbar "Labels"/"Px line" toggles — strip the axis badges/title chips
    // and current-value lines from every sub-chart series too. Only the OFF
    // state is applied here; toggling back on (or hovering in "hover" mode)
    // is the toggle effect below, which restores the original options.
    if (!axisLabelsVisible || !priceLinesVisible) {
      for (const s of subSeriesList) {
        setSeriesAxisLabels(s, axisLabelsVisible, priceLinesVisible ? undefined : false);
      }
    }

    // Hover lookback-window lines on this sub-chart (see lookbackEntries prop).
    let lbPrim: LookbackWindowPrimitive | null = null;
    if (lookbackEntries?.length && firstSubSeries) {
      try {
        lbPrim = new LookbackWindowPrimitive();
        (firstSubSeries as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(lbPrim);
        lbPrim.setEntries(lookbackEntries);
      } catch {}
    }
    // Hover from this sub-chart itself (fires for real pointer moves AND for
    // the parent-mirrored programmatic sets — both carry param.logical).
    if (lbPrim) {
      chart.subscribeCrosshairMove((param: any) => {
        lbPrim!.setHover(typeof param.logical === "number" ? param.logical : null);
      });
    }

    // Subscriptions on the PARENT chart outlive this sub-chart unless removed —
    // every re-run of this effect (frequency switch, data change) stacked
    // another set of handlers on the parent.
    const parentUnsubs: (() => void)[] = [];
    // Sync time scale with parent
    if (parentChart) {
      const syncToSub = (range: any) => {
        if (syncingRef.current) return;
        syncingRef.current = true;
        try { chart.timeScale().setVisibleLogicalRange(range); } catch {}
        syncingRef.current = false;
      };
      const syncToParent = (range: any) => {
        if (syncingRef.current) return;
        syncingRef.current = true;
        try { parentChart.timeScale().setVisibleLogicalRange(range); } catch {}
        syncingRef.current = false;
      };

      parentChart.timeScale().subscribeVisibleLogicalRangeChange(syncToSub);
      parentUnsubs.push(() => parentChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncToSub));
      chart.timeScale().subscribeVisibleLogicalRangeChange(syncToParent);

      // Sync price scale width so plot areas align vertically
      const syncPriceScaleWidth = () => {
        try {
          const parentWidth = parentChart.priceScale("right").width();
          if (parentWidth > 0) {
            chart.applyOptions({ rightPriceScale: { minimumWidth: parentWidth } });
          }
        } catch {}
      };
      syncPriceScaleWidth();
      // Re-sync whenever the parent chart resizes (which may change price scale width)
      const parentSizeHandler = () => { requestAnimationFrame(syncPriceScaleWidth); };
      (parentChart as any).subscribeSizeChange?.(parentSizeHandler);
      parentUnsubs.push(() => (parentChart as any).unsubscribeSizeChange?.(parentSizeHandler));

      // Initial sync
      try {
        const range = parentChart.timeScale().getVisibleLogicalRange();
        if (range) chart.timeScale().setVisibleLogicalRange(range);
      } catch {}

      // Crosshair sync: bidirectional between parent and sub-chart
      if (firstSubSeries) {
        // Helper: extract values from sub-chart series at a given time
        const extractSubValues = (time: any): Record<string, number> => {
          const values: Record<string, number> = {};
          const ts = chart.timeScale();
          try {
            const x = ts.timeToCoordinate(time);
            if (x == null) return values;
            const logical = ts.coordinateToLogical(x);
            if (logical == null) return values;
            const idx = Math.round(logical);
            for (const series of subSeriesList) {
              try {
                const d = (series as any).dataByIndex(idx);
                if (!d) continue;
                const title = readSeriesTitle(series);
                if (!title) continue;
                if ("value" in d && d.value != null) {
                  values[title] = d.value;
                } else if ("close" in d && d.close != null) {
                  values[title] = d.close;
                }
              } catch {}
            }
          } catch {}
          return values;
        };

        // LWC re-emits the parent's crosshairMove for an unchanged position many
        // times a second — mirror (and re-dispatch the readout) only on change.
        let lastMirroredTime: unknown = undefined;
        // Parent → sub: when the parent crosshair moves, mirror it on the sub-chart
        // and also dispatch sub-chart values upward for the crosshair readout
        const handleParentCrosshair = (param: any) => {
          // Parent and sub share one spacer axis, so the parent's logical index
          // is valid here directly — drive the lookback lines from it even when
          // the mirrored setCrosshairPosition below doesn't echo a logical.
          lbPrim?.setHover(typeof param.logical === "number" ? param.logical : null);
          if (syncingRef.current) return;
          const t = param.time ?? null;
          if (t === lastMirroredTime) return;
          lastMirroredTime = t;
          syncingRef.current = true;
          try {
            if (param.time && firstSubSeries) {
              chart.setCrosshairPosition(NaN, param.time, firstSubSeries);
              // Extract and dispatch sub-chart values to the parent
              const container = el.parentElement;
              if (container) {
                const values = extractSubValues(param.time);
                container.dispatchEvent(new CustomEvent("sub-crosshair-move", {
                  detail: { time: param.time, values, fromParent: true },
                  bubbles: true,
                }));
              }
            } else {
              chart.clearCrosshairPosition();
              const container = el.parentElement;
              if (container) {
                container.dispatchEvent(new CustomEvent("sub-crosshair-move", {
                  detail: { time: null, values: {}, fromParent: true },
                  bubbles: true,
                }));
              }
            }
          } catch {}
          syncingRef.current = false;
        };
        parentChart.subscribeCrosshairMove(handleParentCrosshair);
        parentUnsubs.push(() => parentChart.unsubscribeCrosshairMove(handleParentCrosshair));

        // Sub → parent: when the sub-chart crosshair moves, mirror it on the parent.
        // This lets hovering over the ROC/RSI/etc. sub-chart sync the main chart's
        // crosshair (and in turn cascade to all other panes via ChartArea sync).
        // We fire a custom event on the ChartPane wrapper which the parent listens for.
        // Include series values so the parent can show them in the crosshair readout.
        chart.subscribeCrosshairMove((param: any) => {
          if (syncingRef.current) return;
          // Only REAL pointer interaction on the sub-chart propagates upward.
          // Programmatic mirrors (parent → sub via setCrosshairPosition) fire
          // this callback asynchronously — after syncingRef is already false —
          // and would re-set the parent's crosshair at price NaN, wiping the
          // horizontal line under the user's cursor between mouse moves (the
          // "flickering horizontal crosshair" bug). sourceEvent is only present
          // for genuine mouse/touch moves.
          if (!param.sourceEvent) return;
          syncingRef.current = true;
          try {
            const container = el.parentElement; // the ChartPane wrapper
            if (param.time && param.seriesData) {
              // Extract values from all sub-chart series
              const values: Record<string, number> = {};
              param.seriesData.forEach((data: any, series: any) => {
                const title = readSeriesTitle(series);
                if (!title) return; // skip reference lines (empty title)
                if ("value" in data && data.value != null) {
                  values[title] = data.value;
                } else if ("close" in data && data.close != null) {
                  values[title] = data.close;
                }
              });
              if (container) {
                container.dispatchEvent(new CustomEvent("sub-crosshair-move", {
                  detail: { time: param.time, values },
                  bubbles: true,
                }));
              }
            } else {
              if (container) {
                container.dispatchEvent(new CustomEvent("sub-crosshair-move", {
                  detail: { time: null, values: {} },
                  bubbles: true,
                }));
              }
            }
          } catch {}
          syncingRef.current = false;
        });
      }
    }

    try { applySubChartTransform(chart, subTransform, subTransformWindow); } catch {}

    // Publish this pane's primary displayed series so derived overlay panes
    // (autocorr/MACD/... ON this indicator) compute from exactly what's shown.
    if (onPrimaryData) {
      try { onPrimaryData(type, ownLines); } catch {}
    }

    // Verification hook (mirrors Pairs' window.__pairsCharts): sub-charts
    // aren't in window.__chartsPanes, so headless probes read series state
    // (titles, label/px-line visibility) through this Set instead of pixels.
    try { ((window as any).__subCharts ??= new Set()).add(chart); } catch {}

    return () => {
      for (const u of parentUnsubs) { try { u(); } catch {} }
      try { (window as any).__subCharts?.delete(chart); } catch {}
      chartRef.current = null;
      try { chart.remove(); } catch {}
    };
  }, [closeData, ohlcBars, ownCandles, fullDates, spacerTimes, activeIndicators, type, indKey, instances, freqSources, baseLabel, lookbackEntries, parentChart, IC, gridColor, gridVertColor, gridMinorColor, frequency, overlayDef, sourceData, sourceLineLabel, onPrimaryData, subTransform, subTransformWindow, supplied, alertRev, engineRev]);

  // Toolbar "Labels"/"Px line" state applied to the LIVE series (no rebuild):
  // runs after the creation effect (definition order) so a fresh chart gets
  // it too. "restore" puts price lines back exactly as the series had them —
  // reference lines designed without one never gain one. Per-instance
  // labels-off series stay hidden.
  useEffect(() => {
    for (const s of subSeriesRef.current) {
      setSeriesAxisLabels(s, axisLabelsVisible && !subLabelsOffRef.current.has(s), priceLinesVisible ? "restore" : false);
    }
  }, [axisLabelsVisible, priceLinesVisible, closeData, activeIndicators, instances, overlayDef, sourceData, subTransform, subTransformWindow]);

  // Resize — mount-once; reads the live chart via ref so recreations are
  // covered without re-running (the creation effect sizes new charts itself).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) chart.applyOptions({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Header chip: instance panes label by their instance(s) ("RSI 14W") so two
  // panes of the same indicator read apart at a glance; multi-instance merged
  // panes fall back to the base name.
  const baseId = parseSubChartKey(type).baseId;
  const label = type.startsWith("ext:") && supplied ? supplied.title
    : type.startsWith("ovl:") && overlayDef ? overlayPaneLabel(overlayDef, activeIndicators.indicatorOverlays)
    : indKey && instances.length === 1 ? instanceLabel(indKey, instances[0])
    : baseId === "rsi" ? "RSI" : baseId === "macd" ? "MACD" : baseId === "ha" ? "Heikin-Ashi"
    : baseId === "atr" ? "ATR" : baseId === "roc" ? "ROC" : baseId === "stochastic" ? "Stochastic"
    : baseId === "obv" ? "OBV" : (getIndicatorDef(baseId)?.label ?? baseId);

  return (
    <div
      // Strong top rule + faint tint so each subplot's start/end reads at a
      // glance when several stack under the price chart.
      className={`relative w-full border-t-2 border-border/80 bg-ink/[0.015] ${isMaximized ? "flex-1 min-h-0" : "flex-shrink-0"}`}
      style={isMaximized ? undefined : { height: height ?? (type === "ha" ? 100 : 80) }}
      onDoubleClick={(e) => { e.stopPropagation(); onToggleMaximize?.(); }}
      data-testid={`sub-indicator-${type}`}
    >
      {/* Drag the top border to resize this subplot (hidden while expanded). */}
      {!isMaximized && onResizeStart && (
        <div
          className="absolute -top-1 left-0 right-0 h-2 z-20 group"
          style={{ cursor: "row-resize" }}
          onMouseDown={(e) => onResizeStart(type === "ha" ? 100 : 80, e)}
          data-testid={`sub-indicator-${type}-resize`}
        >
          <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[2px] bg-transparent group-hover:bg-primary/60 transition-colors" />
        </div>
      )}
      <div className="absolute left-2 z-10 mt-0.5 flex items-center gap-1">
        <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/80 bg-background/90 border border-border/50 px-1 py-0.5 rounded">
          {label}
        </span>
        {baseId !== "ha" && (
          <SubTransformToggle
            idPrefix={`sub-indicator-${type}`}
            transform={subTransform}
            onTransform={(t) => setTx({ t, w: subTransformWindow })}
            window={subTransformWindow}
            onWindow={(w) => setTx({ t: subTransform, w })}
          />
        )}
      </div>
      <div className="absolute right-1.5 top-0.5 z-10 flex items-center gap-0.5">
        {onReorder && !isMaximized && (
          <>
            <button
              className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
              onClick={(e) => { e.stopPropagation(); onReorder(-1); }}
              title={`Move ${label} up`}
              data-testid={`sub-indicator-${type}-up`}
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
              onClick={(e) => { e.stopPropagation(); onReorder(1); }}
              title={`Move ${label} down`}
              data-testid={`sub-indicator-${type}-down`}
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </>
        )}
        {onApplyOverlay && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onApplyOverlay(); }}
            title={`Apply an indicator to ${label} (RSI, Z-score, MA, … computed on this line)`}
            data-testid={`sub-indicator-${type}-apply`}
          >
            <Layers className="w-3 h-3" />
          </button>
        )}
        {onToggleMaximize && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onToggleMaximize(); }}
            title={isMaximized ? "Restore" : "Expand full pane"}
            data-testid={`sub-indicator-${type}-maximize`}
          >
            {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
        )}
        {onHide && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onHide(); }}
            title={`Hide ${label} (keeps its settings — bring it back from the sidebar's Current Layout)`}
            data-testid={`sub-indicator-${type}-hide`}
          >
            <EyeOff className="w-3 h-3" />
          </button>
        )}
        {onClose && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-destructive bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            title={`Remove ${label} from this pane`}
            data-testid={`sub-indicator-${type}-close`}
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}

// Stable empty default for the optional marker-line props: a fresh `[]` per
// render re-triggered the full indicator-rebuild effect on EVERY render — and
// the hover readout re-renders on every mouse move, so hosts that omit these
// props (Chart Wall tiles) tore down and re-attached every overlay per move
// (the lookback-window hover lines flickered).
const NO_LINES: readonly never[] = Object.freeze([]) as readonly never[];

const ChartPane = forwardRef<ChartPaneHandle, ChartPaneProps>(({
  paneId,
  paneLabel,
  paneBadge,
  patternsScope,
  eventScope = "",
  hideValuationAsOf = false,
  // 1 px/bar capped the visible window at ~chart-width bars (~5Y of daily
  // data), so 10Y / Max silently showed 5Y. Walls use the same 0.05.
  minBarSpacing: dailyMinBarSpacing = 0.05,
  paneFreqProp,
  onPaneFreqChange,
  paneTransformProp,
  onPaneTransformChange,
  logScaleProp,
  compareProp,
  onCompareChange,
  onLogScaleChange,
  series: paneSeriesIn,
  ohlcData: ohlcDataIn,
  liveDay = false,
  formingHour = null,
  activeTicker,
  chartConfig,
  activeIndicators,
  timeRange,
  activeTool,
  intraday = false,
  spacerTimes = null,
  keepViewOnAxisChange = false,
  drawColor,
  measureShade = true,
  measureMagnet = false,
  measureAll = false,
  drawAll = false,
  onCrosshairMove,
  onSubCrosshairSync,
  onDrawingAdded,
  onDrawingDeleted,
  drawingsSnapshot,
  drawingsNonce = 0,
  onFractalAnchorPick,
  onDeleteFractal,
  onDeleteFractalAll,
  onCloseSubIndicator,
  onToggleHideSubIndicator,
  onSubTransformChange,
  onRequestOverlay,
  onReorderSubChart,
  isActive,
  onChartReady,
  onChartDestroyed,
  onSeriesMapUpdate,
  showQuarterShading = false,
  regimeBands = null,
  suppliedPanes,
  onDrawnLines,
  hideFreqChip = false,
  earningsDates = NO_LINES as any,
  fyBoundaryLines = NO_LINES as any,
  exDivDates = NO_LINES as any,
  macroEventLines = NO_LINES as any,
  colorByData = null,
  colorByMetric,
  colorByRange = null,
  onClearColorBy,
  onDuplicateSeries,
  onChangeSeriesMetric,
  onRemovePane,
  onMovePaneUp,
  onMovePaneDown,
}, ref) => {
  const allPanesDrawings = drawingRegistry(eventScope);
  // The week or month still forming (F1, shared/formingPeriod.ts). On a weekly or monthly chart the host hands over
  // period bars whose last may still be forming: it is split off here, before anything reads the pane's bars, so the
  // candles, the price lines and every indicator hold finished periods only. The forming bar is drawn apart (below).
  const hostPeriod: "weekly" | "monthly" | null = !intraday
    && ((chartConfig as { frequency?: string }).frequency === "weekly" || (chartConfig as { frequency?: string }).frequency === "monthly")
    ? (chartConfig as { frequency?: string }).frequency as "weekly" | "monthly"
    : null;
  const hostSplit = useMemo(
    () => splitPaneForming(paneSeriesIn, ohlcDataIn, hostPeriod, activeTicker),
    [paneSeriesIn, ohlcDataIn, hostPeriod, activeTicker],
  );
  const paneSeries = hostSplit.series;
  const ohlcData = hostSplit.ohlc;
  // Today's session so far, for a stock's own candles (a pair's ratio has no one quote).
  const liveBar = useLiveBar(
    liveDay && !intraday && activeTicker && !paneSeriesIn.some((s: any) => closeRatioPair(s)) ? activeTicker : null,
  );
  // A broadcast from another host's panes (see eventScope) is not for this one.
  const inScope = (ev: Event) => (((ev as CustomEvent).detail?.scope as string | undefined) ?? "") === eventScope;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  // Grid lines per line kind (W2): chartConfig.gridLines, falling back to the single prominence.
  const gridLines = resolveGridLines(chartConfig.gridLines, chartConfig.gridProminence);
  const minorGridRef = useRef<{ chart: IChartApi; prim: MinorGridPrimitive } | null>(null);
  const seriesMapRef = useRef<Map<string, ISeriesApi<any>>>(new Map());
  const { colors: IC, widths: IC_W, styles: IC_S, opacities: IC_O, gradients: IC_G } = useIndicatorColors();
  const indicatorSeriesRef = useRef<ISeriesApi<any>[]>([]);
  // The bar still forming, drawn apart (F1): rebuilt with the indicators on every draw, read by the hover readout and
  // the Labels toggle, never offered as an indicator's line.
  const formingSeriesRef = useRef<ISeriesApi<any>[]>([]);
  // What the Alert indicator's store draws on the candles (the Alert indicator, the engine's own overlays) draws again
  // when the server's answer arrives (stock-alerts/viz/alert-series).
  const alertOverlayRev = useAlertStoreRev(activeIndicators);
  const engineRev = useChartsEngineRev(); // draws again once the indicator engine is on
  // Hover lookback-window primitive. The main series persists across
  // indicator re-renders, so the primitive must be explicitly detached from
  // its anchor before each re-render (unlike overlay-series primitives that
  // die with their series).
  const lookbackPrimRef = useRef<LookbackWindowPrimitive | null>(null);
  const lookbackAnchorRef = useRef<ISeriesApi<any> | null>(null);
  // Geometry of the fractal indicator lines (resistance/support), kept alongside
  // indicatorSeriesRef so right-click can hit-test them — they're indicator
  // overlays, not drawings, so pickDrawingAt/the eraser can't see them.
  const fractalLinesRef = useRef<{ points: { time: string; value: number }[] }[]>([]);
  // Invisible whitespace series spanning the full global date axis. It forces
  // every pane's time scale to be identical so that stacked panes (e.g. price
  // over premium-to-NTA) line up by date even when their real series cover
  // different/sparser date ranges. Without it, lightweight-charts assigns
  // per-chart logical indices and the logical-range sync misaligns the panes.
  const spacerSeriesRef = useRef<ISeriesApi<any> | null>(null);
  // The times the spacer was built from (series.data() drops its value-less points).
  const spacerAxisRef = useRef<(string | number)[]>([]);
  // priceFormat mirrored onto the spacer (the right scale's label formatter).
  const rightScaleFmtRef = useRef<any>(DEFAULT_PRICE_FORMAT);
  const [fullDates, setFullDates] = useState<string[]>([]);
  // Stores latest values from sub-indicator charts (RSI, MACD, etc.) for crosshair readout
  const subIndicatorValuesRef = useRef<Record<string, number>>({});
  const drawingsRef = useRef<Drawing[]>([]);
  // Tracks signatures of seeds already applied to this chart so we don't
  // re-draw the same support/resistance level or trendline twice.
  const appliedSeedsRef = useRef<Set<string>>(new Set());
  // Bump counter used to re-run seed-restore effects after a "seeds-restored" event.
  const [seedRestoreNonce, setSeedRestoreNonce] = useState(0);
  const quarterShadingCleanupRef = useRef<(() => void) | null>(null);
  const regimeShadingCleanupRef = useRef<(() => void) | null>(null);
  const markersPluginRef = useRef<any>(null);
  const haSignalsPluginRef = useRef<any>(null);
  const vertLinePrimitivesRef = useRef<VerticalLinePrimitive[]>([]);
  // Keep a stable ref to onCrosshairMove so the subscription closure never goes stale
  const onCrosshairMoveRef = useRef(onCrosshairMove);
  onCrosshairMoveRef.current = onCrosshairMove;
  const onSubCrosshairSyncRef = useRef(onSubCrosshairSync);
  onSubCrosshairSyncRef.current = onSubCrosshairSync;

  // Per-pane hover readout (TradingView-style): each pane shows its own series
  // names + values at the crosshair time, rendered in this pane's legend.
  // `asOf` is set when the value was carried forward from an earlier print
  // (step series between report dates) — the period label looks it up there.
  // `note` is a macro series' period ("Nov 2026", "as of 2026-12-03").
  const [hoverReadout, setHoverReadout] = useState<{
    time: string;
    items: { label: string; value: number; color: string; asOf?: string; note?: string }[];
  } | null>(null);

  // Pointer over this pane — drives the "hover" labels mode (ref for the
  // series-sync effect, state for the labels effect).
  const [paneHovered, setPaneHovered] = useState(false);
  const paneHoveredRef = useRef(false);
  const onPaneEnter = useCallback(() => { paneHoveredRef.current = true; setPaneHovered(true); }, []);
  const onPaneLeave = useCallback(() => { paneHoveredRef.current = false; setPaneHovered(false); }, []);

  // Clear this pane's readout when any pane broadcasts a pointer-leave.
  useEffect(() => {
    const clear = (ev: Event) => { if (inScope(ev)) setHoverReadout(null); };
    window.addEventListener("reit-viz-crosshair-leave", clear);
    return () => window.removeEventListener("reit-viz-crosshair-leave", clear);
  }, [eventScope]);

  // Map a pane's crosshair `values` (title → number) to labelled, colored items
  // by looking up each series' color from the pane's series map.
  // The setState is coalesced through requestAnimationFrame: LWC fires crosshair
  // updates synchronously during zoom/scale animations, and a direct setState in
  // that callback can chain into React's nested-update cap ("Maximum update
  // depth exceeded") — one readout update per frame is all the UI needs anyway.
  const readoutRafRef = useRef(0);
  const pendingReadoutRef = useRef<{ time: string; items: { label: string; value: number; color: string; asOf?: string; note?: string }[] } | null>(null);
  const scheduleReadout = useCallback((next: { time: string; items: { label: string; value: number; color: string; asOf?: string; note?: string }[] } | null) => {
    pendingReadoutRef.current = next;
    if (readoutRafRef.current) return;
    readoutRafRef.current = requestAnimationFrame(() => {
      readoutRafRef.current = 0;
      setHoverReadout(pendingReadoutRef.current);
    });
  }, []);
  const applyLocalReadout = useCallback((time: string | null, values: Record<string, number> | null, asOf?: Record<string, string>, notes?: Record<string, string>) => {
    if (!time || !values || Object.keys(values).length === 0) {
      scheduleReadout(null);
      return;
    }
    const colorByTitle: Record<string, string> = {};
    for (const s of seriesMapRef.current.values()) {
      try {
        const o: any = s.options();
        const t = readSeriesTitle(s);
        if (t) colorByTitle[t] = o.color || o.upColor || "#94a3b8";
        if (o.upColor) colorByTitle["Price"] = o.upColor; // candlestick main series
      } catch {}
    }
    // Indicator overlays (MAs, mean ± σ bands, Bollinger…) live in a separate
    // list — pick up their colors too so readout entries aren't all gray.
    for (const s of indicatorSeriesRef.current) {
      try {
        const o: any = s.options();
        const t = readSeriesTitle(s);
        if (t && !colorByTitle[t]) colorByTitle[t] = o.color || "#94a3b8";
      } catch {}
    }
    const items = Object.entries(values).map(([label, value]) => ({
      label,
      value,
      color: colorByTitle[label] || "#94a3b8",
      ...(asOf?.[label] ? { asOf: asOf[label] } : {}),
      ...(notes?.[label] ? { note: notes[label] } : {}),
    }));
    scheduleReadout({ time, items });
  }, [scheduleReadout]);
  const [chartReady, setChartReady] = useState(false);
  const [logScaleLocal, setLogScaleLocal] = useState(false);
  const logScale = onLogScaleChange ? !!logScaleProp : logScaleLocal;
  const compare = !!onCompareChange && !!compareProp;
  /** Compare %: each right-axis series' base = its first visible bar — the SAME rule LWC's
   *  Percentage mode uses (Series.firstBar: data search at floor(visible logical left), nearest
   *  right), so the hover readout's % equals the axis. Title → base close. */
  const compareBases = (): Map<string, number> | null => {
    if (!compare) return null;
    const chart = chartRef.current;
    if (!chart) return null;
    let from: number;
    try { const lr = chart.timeScale().getVisibleLogicalRange(); if (!lr) return null; from = Math.floor(lr.from); } catch { return null; }
    const out = new Map<string, number>();
    const visit = (sr: any) => {
      try {
        const o = sr.options();
        if (o.visible === false || (o.priceScaleId || "right") !== "right") return;
        const title = readSeriesTitle(sr) || (o.upColor ? "Price" : "");
        if (!title || out.has(title)) return;
        const d: any = sr.dataByIndex(from, MismatchDirection.NearestRight);
        const v = d ? (typeof d.close === "number" ? d.close : d.value) : undefined;
        if (typeof v === "number" && Number.isFinite(v) && v !== 0) out.set(title, v);
      } catch { /* series gone mid-render */ }
    };
    for (const sr of seriesMapRef.current.values()) visit(sr);
    for (const sr of indicatorSeriesRef.current) visit(sr);
    return out;
  };
  const setLogScale = (on: boolean) => {
    if (onLogScaleChange) onLogScaleChange(on);
    else setLogScaleLocal(on);
  };
  const [transformLocal, setTransformLocal] = useState<SubTransformSetting>({ t: "raw", w: 0 });
  const paneTransform = onPaneTransformChange ? (paneTransformProp ?? { t: "raw" as DataTransform, w: 0 }) : transformLocal;
  const dataTransform = paneTransform.t;
  const zScoreWindow = paneTransform.w; // 0 = expanding, >0 = rolling
  const setPaneTransform = (s: SubTransformSetting) => {
    if (onPaneTransformChange) onPaneTransformChange(s);
    else setTransformLocal(s);
  };
  const setDataTransform = (t: DataTransform) => setPaneTransform({ t, w: zScoreWindow });
  const setZScoreWindow = (w: number) => setPaneTransform({ t: dataTransform, w });
  // Readout title → metric for series still in that metric's units (raw pane
  // transform only), so hover values match the Data tab's decimals / "%".
  // Indicator titles and transformed/synthetic series stay plain 2-dp.
  const readoutMetricByTitle = useMemo(() => {
    const m = new Map<string, string>();
    if (dataTransform !== "raw") return m;
    for (const s of paneSeries) {
      const um = seriesUnitMetric(s);
      if (um) m.set(s.label, um);
      if (um === "close" && s.ticker === activeTicker) m.set("Price", um); // candlestick main series
    }
    return m;
  }, [paneSeries, dataTransform, activeTicker]);

  // Parsed fundamentals: readout title → (print date → "2Q25 · ends … · reported …")
  // from the ticker's period-end companion + period table (lib/fundamentalPeriods).
  const [periodTextByLabel, setPeriodTextByLabel] = useState<Map<string, Map<string, string>>>(() => new Map());
  const fundamentalSeriesKey = paneSeries
    .filter((s) => !!fundamentalInfo(s.metric) && !s.ticker.includes("/") && !s.ticker.includes("BASKET:"))
    .map((s) => `${s.label}|${s.ticker}|${s.metric}`).join("\n");
  useEffect(() => {
    if (!fundamentalSeriesKey) { setPeriodTextByLabel((m) => (m.size ? new Map() : m)); return; }
    let cancelled = false;
    (async () => {
      const { fundamentalPeriodTexts } = await import("@/lib/fundamentalPeriods");
      const next = new Map<string, Map<string, string>>();
      for (const row of fundamentalSeriesKey.split("\n")) {
        const [label, ticker, metric] = row.split("|");
        const info = fundamentalInfo(metric);
        if (!info) continue;
        try {
          const texts = await fundamentalPeriodTexts(ticker);
          next.set(label, texts[info.entry.cadence]);
        } catch { /* no table */ }
      }
      if (!cancelled) setPeriodTextByLabel(next);
    })();
    return () => { cancelled = true; };
  }, [fundamentalSeriesKey]);
  // Pane header chip per parsed fundamental: its latest print as "28.86% ·
  // 2Q26" (value only while the pane is in raw units; a transformed pane
  // names just the period), with the full "ends … · reported …" on hover.
  const fundamentalLatest = useMemo(() => {
    const out: { id: string; label: string; text: string; title: string }[] = [];
    for (const s of paneSeries) {
      if (!fundamentalInfo(s.metric)) continue;
      const data = (s.data ?? []) as { time: unknown; value?: number | null }[];
      let lastPt: { time: unknown; value?: number | null } | undefined;
      for (let i = data.length - 1; i >= 0; i--) {
        const v = data[i]?.value;
        if (v != null && Number.isFinite(v)) { lastPt = data[i]; break; }
      }
      if (!lastPt) continue;
      const full = periodTextByLabel.get(s.label)?.get(String(lastPt.time).slice(0, 10));
      const period = full?.split(" · ")[0];
      if (!period) continue;
      const valueText = dataTransform === "raw" ? formatSeriesValue(lastPt.value as number, seriesUnitMetric(s)) : null;
      out.push({ id: s.id, label: s.label, text: valueText ? `${valueText} · ${period}` : period, title: `Latest print — ${full}` });
    }
    return out;
  }, [paneSeries, periodTextByLabel, dataTransform]);
  // The day a price multiple's estimates are held from (live-valuation-plan.md §4.4).
  const valuationAsOf = useValuationAsOf();
  const heldFrom = useMemo(() => {
    if (hideValuationAsOf || intraday) return null;
    for (const s of paneSeries) {
      if (!s.visible) continue;
      const t = heldFromTime(valuationAsOf, s.ticker, s.metric, (s.data as { time: unknown }[]).map((d) => String(d.time)));
      if (t) return t;
    }
    return null;
  }, [valuationAsOf, paneSeries, hideValuationAsOf, intraday]);
  // Pane menu: which series' transform picker is open.
  const [transformMenuFor, setTransformMenuFor] = useState<string | null>(null);
  // Visible series with ZERO points (e.g. a saved layout's metric that isn't
  // in the loaded data). Loads/swaps blank data while fetching, so the pane
  // note only appears once a series has stayed empty for a grace period.
  // A close series drawn from candles counts as having data.
  const emptySeriesKey = useMemo(() => {
    const hasCandles = Array.isArray(ohlcData) && ohlcData.length > 0;
    return paneSeries
      .filter((s) => s.visible && s.data.length === 0 && !(hasCandles && s.metric === "close" && s.ticker === activeTicker))
      .map((s) => s.id)
      .join("\u0001");
  }, [paneSeries, ohlcData, activeTicker]);
  const [noDataIds, setNoDataIds] = useState<string>("");
  useEffect(() => {
    if (!emptySeriesKey) { setNoDataIds(""); return; }
    const t = setTimeout(() => setNoDataIds(emptySeriesKey), 4000);
    return () => clearTimeout(t);
  }, [emptySeriesKey]);
  const noDataSeries = useMemo(() => {
    if (!noDataIds) return [];
    const ids = new Set(noDataIds.split("\u0001"));
    return paneSeries.filter((s) => ids.has(s.id) && s.data.length === 0);
  }, [noDataIds, paneSeries]);
  // ── Per-pane display frequency ──────────────────────────────────────────────
  // Downsample THIS pane's series (and candles) to weekly/monthly period-end
  // points on the shared time axis — e.g. a monthly metric pane under a daily
  // price pane. Coarser-only: a target at/below the chart's own bar frequency
  // (or an hourly epoch axis) degrades to the chart's bars, mirroring maFreq.
  const [paneFreqLocal, setPaneFreqLocal] = useState<"chart" | "weekly" | "monthly">("chart");
  const paneFreq = onPaneFreqChange ? (paneFreqProp ?? "chart") : paneFreqLocal;
  const setPaneFreq = (f: "chart" | "weekly" | "monthly") => {
    if (onPaneFreqChange) onPaneFreqChange(f);
    else setPaneFreqLocal(f);
  };
  const paneFreqEff = useMemo(
    () =>
      paneFreq !== "chart" &&
      chartBarsPerIndicatorBar((chartConfig as { frequency?: string })?.frequency, paneFreq) > 1
        ? paneFreq
        : null,
    [paneFreq, chartConfig],
  );
  // Per-SERIES display frequency: a series' own `freq` (Sidebar Series Style
  // popover, persisted) overrides the pane chip; the pane chip is the default
  // for series without one. Both are coarser-than-chart only.
  const seriesFreqEff = useCallback(
    (s: any): "weekly" | "monthly" | null => {
      // "daily" = the chart's own bars even under a coarser pane chip.
      if (s?.freq === "daily") return null;
      const sf = s?.freq === "weekly" || s?.freq === "monthly" ? s.freq : null;
      const f = sf ?? paneFreqEff;
      return f && chartBarsPerIndicatorBar((chartConfig as { frequency?: string })?.frequency, f) > 1 ? f : null;
    },
    [paneFreqEff, chartConfig],
  );
  // A coarser bar size than the chart's is resampled here from the host's bars as handed over (the forming period
  // included, so a forming month holds the week still forming), then split at the period still forming (F1).
  const freqPaneSeries = useMemo(() => {
    let changed = false;
    const out = paneSeries.map((s: any, i: number) => {
      const f = seriesFreqEff(s);
      if (!f) return s;
      changed = true;
      const data = downsampleSeries(((paneSeriesIn[i] ?? s).data ?? []) as any, f);
      if (!isPriceLine(s)) return { ...s, data, forming: undefined };
      const { final, forming } = splitFormingSeries(data, f, finishRuleFor(closeRatioPair(s) ?? s.ticker));
      return { ...s, data: final, forming: forming ? ({ time: String(forming.time), value: forming.value, period: f } satisfies FormingPoint) : undefined };
    });
    return changed ? out : paneSeries;
  }, [paneSeries, paneSeriesIn, seriesFreqEff]);
  const freqOhlc = useMemo(() => {
    // Candles follow the close series' (or a pair's price ratio's) own frequency when set, else the pane chip.
    const closeS = paneSeries.find((s: any) => (s.metric === "close" && s.ticker === activeTicker) || closeRatioPair(s));
    const f = closeS ? seriesFreqEff(closeS) : paneFreqEff;
    if (!f || !Array.isArray(ohlcDataIn) || ohlcDataIn.length === 0) {
      if (intraday) {
        // The hour in progress, after the last closed candle (its time as a string, as a date's is; drawn as a number).
        const last = Array.isArray(ohlcData) && ohlcData.length ? Number(ohlcData[ohlcData.length - 1].time) : -Infinity;
        const h = formingHour && formingHour.time > last && formingHour.close > 0 ? formingHour : null;
        return {
          data: ohlcData,
          forming: h ? { bar: { time: String(h.time), open: h.open, high: h.high, low: h.low, close: h.close, ...(h.volume !== undefined ? { volume: h.volume } : {}) }, period: "hourly" as const } : null,
        };
      }
      return { data: ohlcData, forming: withLiveBar(ohlcData as any, hostSplit.forming, liveBar, hostPeriod ?? "daily") };
    }
    const { final, forming } = splitFormingOhlc(downsampleOhlc(ohlcDataIn as any, f), f, finishRuleFor((closeS && closeRatioPair(closeS)) || activeTicker));
    return { data: final, forming: withLiveBar(final, forming ? { bar: forming, period: f } : null, liveBar, f) };
  }, [ohlcData, ohlcDataIn, hostSplit, hostPeriod, paneSeries, activeTicker, seriesFreqEff, paneFreqEff, liveBar, intraday, formingHour]);
  const freqOhlcData = freqOhlc.data;
  const formingCandle = freqOhlc.forming;
  // The pane's label row names the period still forming, when there is one.
  const formingPeriod = formingCandle?.period
    ?? (freqPaneSeries as { visible?: boolean; forming?: FormingPoint }[]).find((s) => s.visible && s.forming)?.forming?.period
    ?? null;
  // Track data fingerprint so we only fitContent when actual series data changes,
  // not on indicator/marker/transform toggles that cause scroll bounce-back
  const prevDataFingerprintRef = useRef<string>("");
  // Re-render on a theme switch: grid colours handed to sub-charts are themed,
  // and the chrome effect below restyles the main chart in place.
  const theme = useResolvedTheme();
  const drawStateRef = useRef<{
    pending: boolean;
    startPoint?: { time: string; price: number };
  }>({ pending: false });
  // Measure tool (TradingView-style ruler): transient primitive overlay + info box.
  const measurePrimRef = useRef<{ prim: MeasurePrimitive; series: ISeriesApi<any> } | null>(null);
  // Detach the measure overlay from its series ahead of any chart teardown, so the
  // still-attached primitive isn't poked during disposal ("Object is disposed").
  // Measurements survive tool switches, not full chart rebuilds/unmounts — those
  // already clear every overlay.
  const detachMeasurePrim = () => {
    const ref = measurePrimRef.current;
    if (!ref) return;
    try { ref.series.detachPrimitive(ref.prim); } catch {}
    measurePrimRef.current = null;
  };
  // Latest shade-toggle value, read by the drag handler without re-running its effect.
  const measureShadeRef = useRef(measureShade);
  measureShadeRef.current = measureShade;
  // Latest magnet-toggle value, read by the drag handler.
  const measureMagnetRef = useRef(measureMagnet);
  measureMagnetRef.current = measureMagnet;
  // Latest all-panes-toggle value.
  const measureAllRef = useRef(measureAll);
  measureAllRef.current = measureAll;

  const drawAllRef = useRef(drawAll);
  drawAllRef.current = drawAll;
  const [measureBox, setMeasureBox] = useState<{
    clientX: number;
    clientY: number;
    bars: number;
    days: number;
    angle: number;
    absChange: number;
    pctChange: number;
    up: boolean;
    /** Bars past the last bar of the endpoint in the blank space (0 = both on data). */
    ahead?: number;
    /** That endpoint's projected date. */
    projDate?: string | null;
    /** End (cursor) price and start price, shown for projected measurements. */
    target?: number;
    from?: number;
    /** Compound annual rate of the move, for projected measurements. */
    perYr?: number | null;
    /** All-panes follower past its data: the change shown is start → this pane's last bar. */
    toLastBar?: boolean;
    /** All-panes follower whose whole span is projected: no price change to show. */
    noPrice?: boolean;
  } | null>(null);

  // Right-click "Delete" menu for removing a single drawing (line/trendline/freehand).
  const [drawingMenu, setDrawingMenu] = useState<{
    clientX: number;
    clientY: number;
    kind: "drawing" | "fractal" | "pane";
    id?: string;
    label: string;
  } | null>(null);

  // Which sub-indicator subplot (RSI/MACD/…) is expanded to fill the pane (null = none).
  const [maxSub, setMaxSub] = useState<SubChartType | null>(null);
  // Per-subplot custom heights (drag the top border to resize). Empty = defaults.
  const [subHeights, setSubHeights] = useState<Partial<Record<SubChartType, number>>>({});
  // Auto-size resets the expanded subplot and custom heights back to defaults.
  useEffect(() => {
    const reset = () => { setMaxSub(null); setSubHeights({}); };
    window.addEventListener("reit-viz-reset-subcharts", reset);
    return () => window.removeEventListener("reit-viz-reset-subcharts", reset);
  }, []);

  // Drag a subplot's top border to resize its height (main chart absorbs the delta).
  const startSubResize = useCallback((type: SubChartType, defaultH: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = subHeights[type] ?? defaultH;
    const onMove = (ev: MouseEvent) => {
      // Dragging up (smaller clientY) grows the subplot.
      const next = Math.max(48, Math.min(600, startH + (startY - ev.clientY)));
      setSubHeights((prev) => ({ ...prev, [type]: next }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [subHeights]);

  // Helper: find any usable series for coordinate conversion (not limited to :close/:ohlc)
  const getAnySeries = useCallback((): ISeriesApi<any> | null => {
    // Prefer :ohlc or :close, but fall back to any available series
    for (const [k, s] of seriesMapRef.current) {
      if (k.includes(":ohlc") || k.includes(":close")) return s;
    }
    // Fall back to the first series in the map
    const first = seriesMapRef.current.values().next();
    return first.done ? null : first.value;
  }, []);

  // ── Auto-detection overlays (trendlines / S-R / Fibonacci) ──
  // OHLC arrays for the detectors, rebuilt only when the pane's OHLC changes.
  const detectorOhlc = useMemo(() => {
    const bars = Array.isArray(ohlcData) ? (ohlcData as any[]).filter((b) => b && typeof b.time === "string") : [];
    if (bars.length > 0) {
      return {
        dates: bars.map((b) => b.time as string),
        closes: bars.map((b) => Number(b.close)),
        highs: bars.map((b) => Number(b.high)),
        lows: bars.map((b) => Number(b.low)),
      };
    }
    // Hosts without OHLC (Correlation grid, Wall tiles, value-metric panes)
    // pass ohlcData=null: detect on the pane's primary value series with
    // highs = lows = closes, like the Pairs MiniChart and the band renderer.
    const primary =
      paneSeries.find((s: any) => s?.metric === "close" || s?.metric === "ratio") ??
      paneSeries.find((s: any) => Array.isArray(s?.data) && s.data.length > 0);
    const pts: { time: string; value: number }[] = Array.isArray(primary?.data)
      ? (primary!.data as any[]).filter((d) => d && typeof d.time === "string" && typeof d.value === "number" && Number.isFinite(d.value))
      : [];
    if (pts.length === 0) return null;
    const closes = pts.map((d) => d.value);
    return { dates: pts.map((d) => d.time), closes, highs: closes, lows: closes };
  }, [ohlcData, paneSeries]);

  // Main-lines mode (default ON) — selection shared with the Breakouts screener (lib/keyTechnicals).
  const keyLinesOnly = activeIndicators.keyLinesOnly !== false;
  const keyLb = Math.max(1, Math.floor(activeIndicators.keyLookbackBars ?? KEY_DEFAULTS.lookbackBars));

  // Diagonal support/resistance trendlines (Trendlines v2). With an as-of
  // anchor date the lines are the ones drawn on that day, projected to the
  // chart's last bar, and `postBreakIdx` marks the first later close across them.
  const tvPivotPeriod = activeIndicators.autoTrendlineCfg?.pivotPeriod;
  const tvPivotCount = activeIndicators.autoTrendlineCfg?.pivotCount;
  const tvAnchorDate = activeIndicators.autoTrendlineCfg?.anchorDate || undefined;
  const autoTrendlineRun = useMemo((): { anchorIdx: number | null; lines: (TrendlineResult & { postBreakIdx?: number | null })[] } => {
    const none = { anchorIdx: null, lines: [] };
    if (!activeIndicators.autoTrendlines || !detectorOhlc || detectorOhlc.closes.length < 40) return none;
    try {
      const cfg = { ...TRENDLINE_CFG, ...(tvPivotPeriod ? { tvPivotPeriod } : {}), ...(tvPivotCount ? { tvPivotCount } : {}) };
      if (tvAnchorDate) {
        const r = detectTrendlinesAsOf(detectorOhlc, cfg, tvAnchorDate);
        if (!r) return none;
        return { anchorIdx: r.anchorIdx, lines: keyLinesOnly ? selectKeyDiagonals(r.lines, r.anchorIdx, { lookbackBars: keyLb }) : r.lines.slice(0, 6) };
      }
      const all = detectTrendlines(detectorOhlc, cfg);
      return { anchorIdx: null, lines: keyLinesOnly ? selectKeyDiagonals(all, detectorOhlc.closes.length - 1, { lookbackBars: keyLb }) : all.slice(0, 6) };
    } catch { return none; }
  }, [activeIndicators.autoTrendlines, tvPivotPeriod, tvPivotCount, tvAnchorDate, detectorOhlc, keyLinesOnly, keyLb]);
  const autoTrendlineResults = autoTrendlineRun.lines;
  const tvAnchorIdx = autoTrendlineRun.anchorIdx;

  // Horizontal support/resistance levels (side = relative to the last close).
  const srLevelResults = useMemo((): any[] => {
    if (!activeIndicators.srLevels || !detectorOhlc) return [];
    try {
      const all = detectSRLevels(detectorOhlc, { ...DEFAULT_SR_CFG, enableHorizontal: true, enableMA: false, enableFib: false });
      if (!keyLinesOnly) return all.slice(0, 6);
      const k = selectKeyLevels(all, detectorOhlc.closes[detectorOhlc.closes.length - 1]);
      return [...k.support.map((l) => ({ ...l, side: "support" })), ...k.resistance.map((l) => ({ ...l, side: "resistance" }))];
    } catch { return []; }
  }, [activeIndicators.srLevels, detectorOhlc, keyLinesOnly]);

  // Fibonacci levels of the most recent swing (same swing logic as the
  // standalone S/R tool, but showing every ratio rather than only touched
  // ones), plus 1.272/1.618/2.618 extensions projected in the trend direction.
  const fibLevelResults = useMemo(() => {
    if (!activeIndicators.fibLevels || !detectorOhlc) return [];
    const swing = computeFibSwing(detectorOhlc.highs, detectorOhlc.lows, detectorOhlc.dates, 252);
    if (!swing) return [];
    const range = swing.swingHigh - swing.swingLow;
    const up = swing.direction === "up";
    return [
      ...FIB_RETRACEMENTS.map((r) => ({
        ratio: r,
        kind: "retracement" as const,
        price: up ? swing.swingHigh - range * r : swing.swingLow + range * r,
      })),
      ...FIB_EXTENSIONS.map((r) => ({
        ratio: r,
        kind: "extension" as const,
        price: up ? swing.swingLow + range * r : swing.swingHigh - range * r,
      })),
    ].filter((l) => l.price > 0);
  }, [activeIndicators.fibLevels, detectorOhlc]);

  // ── Pattern Recognition ──
  // Settings live in localStorage (per pane) and change via window events, so a
  // nonce forces recomputation on settings-changed / rescan for this pane.
  const [patternNonce, setPatternNonce] = useState(0);
  // Settings-store key: scoped when the host namespaces (see patternsScope).
  const patternsKey = patternsScope ? `${patternsScope}:${paneId}` : paneId;
  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e as CustomEvent).detail?.paneId === patternsKey) setPatternNonce((x) => x + 1);
    };
    window.addEventListener("reit-viz:patterns-settings-changed", onChange);
    window.addEventListener("reit-viz:patterns-rescan", onChange);
    return () => {
      window.removeEventListener("reit-viz:patterns-settings-changed", onChange);
      window.removeEventListener("reit-viz:patterns-rescan", onChange);
    };
  }, [patternsKey]);

  const patternBars = useMemo(() => {
    if (!Array.isArray(ohlcData) || ohlcData.length === 0) {
      // Close-only fallback (Correlation / Wall / value-metric panes): the
      // geometric detector runs on closes with open = high = low = close.
      const primary =
        paneSeries.find((s: any) => s?.metric === "close" || s?.metric === "ratio") ??
        paneSeries.find((s: any) => Array.isArray(s?.data) && s.data.length > 0);
      return ((Array.isArray(primary?.data) ? primary!.data : []) as any[])
        .filter((d) => d && typeof d.time === "string" && typeof d.value === "number" && Number.isFinite(d.value))
        .map((d) => ({ time: d.time as string, open: d.value as number, high: d.value as number, low: d.value as number, close: d.value as number }));
    }
    return (ohlcData as any[])
      .filter((b) => b && typeof b.time === "string")
      .map((b) => ({ time: b.time as string, open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close) }));
  }, [ohlcData, paneSeries]);

  const patternResults = useMemo(() => {
    const s = getPatternSettings(patternsKey);
    const empty = { patterns: [] as ReturnType<typeof detectChartPatterns>, relevant: [] as any[], bars: patternBars, detected: 0 };
    if (!s.enabled) return empty;
    // Resample to the selected timeframe before detection. The downsampled bars
    // keep real daily dates (each bucket's last trading day), so pattern lines
    // drawn by time land correctly on the daily chart.
    let detectionBars = patternBars;
    const tf = s.timeframe;
    if ((tf === "weekly" || tf === "monthly") && patternBars.length > 0) {
      try {
        const ds = weeklyDownsample(
          {
            dates: patternBars.map((b) => b.time),
            closes: patternBars.map((b) => b.close),
            adjCloses: patternBars.map((b) => b.close),
            highs: patternBars.map((b) => b.high),
            lows: patternBars.map((b) => b.low),
            opens: patternBars.map((b) => b.open),
          },
          tf,
        );
        detectionBars = ds.dates.map((d: string, i: number) => ({
          time: d, open: ds.opens[i], high: ds.highs[i], low: ds.lows[i], close: ds.closes[i],
        }));
      } catch { detectionBars = patternBars; }
    }
    if (detectionBars.length < 40) return { ...empty, bars: detectionBars };
    let patterns: ReturnType<typeof detectChartPatterns> = [];
    try {
      patterns = detectChartPatterns(detectionBars, {
        sensitivity: s.sensitivity, lookbackBars: s.lookbackBars, maxPatterns: s.maxPatterns, perPattern: s.perPattern,
      });
    } catch { patterns = []; }
    const relevant = s.showMostRelevant
      ? rankRelevance(patterns, detectionBars, s.lookbackBars).slice(0, 5).map((p) => ({
          id: `${p.key}-${p.endIdx}`,
          label: p.label,
          direction: p.direction,
          relevance: p.relevance ?? 0,
          components: p.components ?? { confidence: 0, recency: 0, proximity: 0 },
        }))
      : [];
    // Main-lines mode: only the 2 key patterns (recent, best first) are drawn.
    // `detected` keeps the full count so the panel badge doesn't read
    // "0 detected" above a most-relevant list of patterns that were found.
    const detected = patterns.length;
    if (keyLinesOnly) {
      patterns = selectKeyPatterns(patterns, detectionBars.map((b) => b.close), { lookbackBars: keyLb }).map((x) => x.pattern);
    }
    return { patterns, relevant, bars: detectionBars, detected };
    // patternNonce forces re-read of localStorage settings.
  }, [patternBars, patternsKey, patternNonce, keyLinesOnly, keyLb]);

  // ▲/▼ markers where price closed through a drawn line / level / pattern trigger
  // within the recent window (main-lines mode only).
  const keyBreakMarkers = useMemo(() => {
    const out: { time: string; value: number; up: boolean; text: string }[] = [];
    if (!keyLinesOnly) return out;
    const lb = keyLb;
    if (detectorOhlc) {
      const { closes, dates } = detectorOhlc;
      for (const tl of autoTrendlineResults as any[]) {
        // As-of mode: the anchor-day break window is measured from the anchor
        // bar, and a line that was live then gets its marker where a later
        // close crossed the projection.
        const x = lineBreak(tl, tvAnchorIdx != null ? closes.slice(0, tvAnchorIdx + 1) : closes, lb);
        if (x) out.push({ time: dates[x.idx], value: closes[x.idx], up: x.direction === "up", text: `${tl.kind === "support" ? "S" : "R"} trendline break` });
        else if (tvAnchorIdx != null && tl.postBreakIdx != null) out.push({ time: dates[tl.postBreakIdx], value: closes[tl.postBreakIdx], up: tl.kind === "resistance", text: `${tl.kind === "support" ? "S" : "R"} trendline break (after as-of)` });
      }
      for (const lv of srLevelResults as any[]) {
        const x = lastCross(closes, () => lv.price, 0, lb);
        if (x) out.push({ time: dates[x.idx], value: closes[x.idx], up: x.direction === "up", text: `${x.direction === "up" ? "R" : "S"} ${lv.price.toFixed(2)} break` });
      }
    }
    const pb = patternResults.bars;
    if (pb.length) {
      const pc = pb.map((b) => b.close);
      for (const { pattern, trigger } of selectKeyPatterns(patternResults.patterns, pc, { max: 99, lookbackBars: lb })) {
        if (trigger.status === "forming" || trigger.idx == null || trigger.idx < pc.length - lb) continue;
        out.push({ time: pb[trigger.idx].time, value: pc[trigger.idx], up: trigger.direction === "up", text: `${pattern.label} ${trigger.status === "failed" ? "failed" : "breakout"}` });
      }
    }
    return out.sort((a, b) => a.time.localeCompare(b.time));
  }, [keyLinesOnly, keyLb, detectorOhlc, autoTrendlineResults, tvAnchorIdx, srLevelResults, patternResults]);

  // Publish results to the PatternsPanel (badge count + most-relevant list).
  // Keyed by the SCOPED key so the panel (which uses the same scope) matches.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("reit-viz:patterns-detected", { detail: { paneId: patternsKey, patterns: patternResults.patterns, detected: patternResults.detected } }));
    window.dispatchEvent(new CustomEvent("reit-viz:patterns-most-relevant", { detail: { paneId: patternsKey, relevant: patternResults.relevant } }));
  }, [patternResults, patternsKey]);

  // Remove all of this pane's measurements (keeps the primitive attached so new
  // measurements can be drawn again) and hide the floating readout box.
  const clearMeasureOverlay = useCallback(() => {
    try { measurePrimRef.current?.prim.clearAll(); } catch {}
    setMeasureBox(null);
  }, []);

  // Width of the left price scale (shown when a pane has a left-axis overlay).
  // LWC time coordinates start right of it, so DOM x must be shifted by it.
  const plotLeftOffset = useCallback((): number => {
    try { return chartRef.current?.priceScale("left").width() ?? 0; } catch { return 0; }
  }, []);

  // The blank space past the last bar (docs/measure-future-plan.md): the last
  // real bar's time + logical index, and a memoized projector giving the date
  // N bars past it on the axis's own cadence (NYSE calendar). The last bar is
  // the later of the spacer axis end and every series' last point (a series can
  // run past the global axis, e.g. Yahoo-extended prices). Null on non-date
  // (hourly) axes — the Measure tool is disabled there anyway.
  //
  // Two "last bars": the AXIS end (`lastIdx`, where the dateless blank space
  // begins) and this pane's last DATA point (`dataLastIdx`, the last close the
  // user sees). They differ when the shared global axis runs past this pane's
  // data (another ticker printed a later day). Projection counts from the axis
  // end; the snap target and the readout's "N bars past last bar" use the data.
  const measureFutureAxis = useCallback((): {
    lastIdx: number; lastTime: string; at: (ahead: number) => string; dataLastIdx: number; dataLastTime: string;
  } | null => {
    const chart = chartRef.current;
    if (!chart) return null;
    const ts = chart.timeScale();
    const axis = spacerAxisRef.current.length ? spacerAxisRef.current : fullDates;
    const tail = axis[axis.length - 1];
    let dataLast: string | null = null;
    for (const s of seriesMapRef.current.values()) {
      try {
        const d: any = (s as any).dataByIndex(Number.MAX_SAFE_INTEGER, NEAREST_LEFT);
        const t = d?.time;
        if (isDateKey(t) && (!dataLast || t > dataLast)) dataLast = t;
      } catch {}
    }
    const axisTail = isDateKey(tail) ? tail : null;
    const lastTime = axisTail && (!dataLast || axisTail > dataLast) ? axisTail : dataLast;
    if (!lastTime) return null;
    const indexOf = (t: string): number | null => {
      try { return ts.timeToIndex(t as Time, false) as unknown as number | null; } catch { return null; }
    };
    const idx = indexOf(lastTime);
    if (idx == null) return null;
    const dIdx = dataLast ? indexOf(dataLast) : null;
    return {
      lastIdx: idx,
      lastTime,
      at: makeFutureCalendar(lastTime, inferAxisCadence(axis) ?? "D"),
      dataLastIdx: dIdx ?? idx,
      dataLastTime: dIdx != null && dataLast ? dataLast : lastTime,
    };
  }, [fullDates]);

  // This pane's own series value at a given axis time (close for candles, value
  // for lines) — used by "all panes" mode to mirror a measurement onto series
  // that the cursor never touched.
  const valueAtTime = useCallback((time: string): { value: number; logical: number } | null => {
    const chart = chartRef.current;
    if (!chart) return null;
    const ts = chart.timeScale();
    const x = ts.timeToCoordinate(time as Time);
    if (x == null) return null;
    const logical = ts.coordinateToLogical(x);
    if (logical == null) return null;
    const idx = Math.round(logical as number);
    for (const s of seriesMapRef.current.values()) {
      try {
        const d: any = (s as any).dataByIndex(idx);
        if (!d) continue;
        if ("value" in d && d.value != null) return { value: d.value, logical: logical as number };
        if ("close" in d && d.close != null) return { value: d.close, logical: logical as number };
      } catch {}
    }
    return null;
  }, []);

  // This pane's last real value at or before a logical index (price series first).
  const lastValueAtOrBefore = useCallback((idx: number): { value: number; time: string } | null => {
    const first = getAnySeries();
    const list = first ? [first, ...seriesMapRef.current.values()] : [...seriesMapRef.current.values()];
    for (const s of list) {
      try {
        const d: any = (s as any).dataByIndex(idx, NEAREST_LEFT);
        if (!d) continue;
        const v = "close" in d ? d.close : d.value;
        if (typeof v === "number" && Number.isFinite(v)) return { value: v, time: String(d.time) };
      } catch {}
    }
    return null;
  }, [getAnySeries]);

  // "All panes" follower: draw this pane's measurement over [startTime, endTime]
  // using its OWN series values at those times (so magnet-like on every series),
  // with the info box anchored to this pane's end point. A span reaching past
  // the last bar can't have a price on this pane, so the follower draws its real
  // move up to its last bar plus a shaded time band over the projected bars.
  const drawSpanMeasure = useCallback((d: {
    startTime: string; endTime: string; startAhead?: number; endAhead?: number; anchorTime?: string;
  }) => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const series = getAnySeries();
    if (!series) return;
    const ts = chart.timeScale();
    const sA = d.startAhead ?? 0, eA = d.endAhead ?? 0;
    const ensurePrim = () => {
      if (!measurePrimRef.current) {
        const prim = new MeasurePrimitive();
        series.attachPrimitive(prim);
        measurePrimRef.current = { prim, series };
      }
      return measurePrimRef.current.prim;
    };
    const rect = container.getBoundingClientRect();
    const left = rect.left + plotLeftOffset();
    const ta = Date.parse(d.startTime), tb = Date.parse(d.endTime);
    const days = isFinite(ta) && isFinite(tb) ? Math.round(Math.abs(tb - ta) / 86400000) : NaN;

    if (sA <= 0 && eA <= 0) {
      const s = valueAtTime(d.startTime);
      const e = valueAtTime(d.endTime);
      if (!s || !e) return;
      const up = e.value >= s.value;
      try {
        ensurePrim().updateCurrent({
          startTime: d.startTime, startPrice: s.value, endTime: d.endTime, endPrice: e.value, up,
          showRect: measureShadeRef.current,
        });
      } catch { return; }
      const bars = Math.abs(Math.round(e.logical) - Math.round(s.logical));
      const x1 = ts.timeToCoordinate(d.startTime as Time) ?? 0;
      const x2 = ts.timeToCoordinate(d.endTime as Time) ?? 0;
      const y1 = series.priceToCoordinate(s.value as any) ?? 0;
      const y2 = series.priceToCoordinate(e.value as any) ?? 0;
      const angle = (Math.atan2(-(y2 - y1), x2 - x1) * 180) / Math.PI;
      const absChange = e.value - s.value;
      const pctChange = s.value !== 0 ? (absChange / s.value) * 100 : 0;
      setMeasureBox({
        clientX: left + x2 + 12,
        clientY: rect.top + y2 + 12,
        bars, days, angle, absChange, pctChange, up,
      });
      return;
    }

    // Projected span. The origin's anchor is its last real bar; the shared spacer
    // axis puts that time on this pane too.
    if (!d.anchorTime) return;
    let aIdx: number | null = null;
    try { aIdx = ts.timeToIndex(d.anchorTime as Time, false) as unknown as number | null; } catch {}
    if (aIdx == null) return;
    const bothAhead = sA > 0 && eA > 0;
    const realTime = sA > 0 ? d.endTime : d.startTime; // the endpoint on data (unused when both are ahead)
    const futureTime = eA >= sA ? d.endTime : d.startTime;
    const futureAhead = Math.max(sA, eA);
    const real = bothAhead ? null : valueAtTime(realTime);
    const last = bothAhead ? null : lastValueAtOrBefore(aIdx);
    const hasLine = !!(real && last);
    // Real part, ordered start → end: the real endpoint and this pane's last bar.
    const startVal = hasLine ? (sA > 0 ? last!.value : real!.value) : NaN;
    const endVal = hasLine ? (sA > 0 ? real!.value : last!.value) : NaN;
    const up = hasLine ? endVal >= startVal : true;
    const realLogical = real ? Math.round(real.logical) : aIdx;
    const sLogical = sA > 0 ? aIdx + sA : realLogical;
    const eLogical = eA > 0 ? aIdx + eA : realLogical;
    const bars = Math.abs(eLogical - sLogical);
    try {
      ensurePrim().updateCurrent({
        startTime: hasLine ? (sA > 0 ? last!.time : realTime) : futureTime,
        startPrice: hasLine ? startVal : 0,
        endTime: hasLine ? (sA > 0 ? realTime : last!.time) : futureTime,
        endPrice: hasLine ? endVal : 0,
        up,
        showRect: measureShadeRef.current,
        hideLine: !hasLine,
        anchorTime: d.anchorTime,
        band: {
          fromAhead: bothAhead ? Math.min(sA, eA) : 0,
          toAhead: futureAhead,
          toTime: futureTime,
          label: `${futureAhead} bar${futureAhead === 1 ? "" : "s"} → ${futureTime}`,
        },
      });
    } catch { return; }
    const xf = ts.logicalToCoordinate((aIdx + futureAhead) as any) ?? 0;
    const yl = hasLine ? (series.priceToCoordinate(last!.value as any) ?? 0) : 24;
    const absChange = hasLine ? endVal - startVal : 0;
    const pctChange = hasLine && startVal !== 0 ? (absChange / startVal) * 100 : 0;
    setMeasureBox({
      clientX: left + xf + 12,
      clientY: rect.top + yl + 12,
      bars, days, angle: 0, absChange, pctChange, up,
      ahead: futureAhead, projDate: futureTime, toLastBar: hasLine, noPrice: !hasLine,
    });
  }, [getAnySeries, valueAtTime, lastValueAtOrBefore, plotLeftOffset]);

  // Measure "Room ahead" chips: open blank space past the last bar so a
  // measurement can be dragged into it (drag-pan is off while a tool is armed).
  // Keeps the left edge (unless it is past the last bar) and zooms out to fit;
  // 0 restores the default 5-bar right offset. Every pane computes the same
  // range and the logical-range sync keeps them aligned.
  useEffect(() => {
    const onRoom = (ev: Event) => {
      if (!inScope(ev)) return;
      const chart = chartRef.current;
      if (!chart) return;
      const bars = Number((ev as CustomEvent).detail?.bars);
      if (!Number.isFinite(bars) || bars < 0) return;
      const fut = measureFutureAxis();
      if (!fut) return;
      const ts = chart.timeScale();
      const r = ts.getVisibleLogicalRange();
      if (!r) return;
      const to = fut.lastIdx + (bars > 0 ? bars : 5);
      const from = Math.min(r.from as number, fut.lastIdx - 20);
      try { ts.setVisibleLogicalRange({ from, to } as any); } catch {}
    };
    window.addEventListener("reit-viz-measure-room", onRoom);
    return () => window.removeEventListener("reit-viz-measure-room", onRoom);
  }, [measureFutureAxis, eventScope]);

  // "All panes" wiring: follower panes redraw on span broadcasts; every pane
  // clears on a clear broadcast.
  useEffect(() => {
    const onSpan = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!inScope(ev) || !measureAllRef.current || activeTool !== "measure") return;
      if (d.originPaneId === paneId) return; // origin draws itself
      drawSpanMeasure(d);
    };
    const onClear = (ev: Event) => { if (inScope(ev)) clearMeasureOverlay(); };
    // Origin finished its drag: followers commit their mirrored measure so it
    // persists alongside any earlier ones instead of being overwritten.
    const onCommit = (ev: Event) => { if (!inScope(ev)) return; try { measurePrimRef.current?.prim.commitCurrent(); } catch {} };
    window.addEventListener("reit-viz-measure-span", onSpan);
    window.addEventListener("reit-viz-measure-clear", onClear);
    window.addEventListener("reit-viz-measure-commit", onCommit);
    return () => {
      window.removeEventListener("reit-viz-measure-span", onSpan);
      window.removeEventListener("reit-viz-measure-clear", onClear);
      window.removeEventListener("reit-viz-measure-commit", onCommit);
    };
  }, [paneId, activeTool, drawSpanMeasure, clearMeasureOverlay, eventScope]);

  useImperativeHandle(ref, () => ({
    getChart: () => chartRef.current,
    fitContent: () => { try { chartRef.current?.timeScale().fitContent(); } catch {} },
    clearDrawings: () => {
      const chart = chartRef.current;
      if (!chart) return;
      for (const d of drawingsRef.current) {
        if (d.seriesRef) {
          try { chart.removeSeries(d.seriesRef); } catch {}
        }
      }
      drawingsRef.current = [];
      // Clear All wipes the shared registry too, so a later-added pane starts clean.
      allPanesDrawings.clear();
    },
    exportDrawings: () => drawingsRef.current.map((d) => ({
      id: d.id, type: d.type, color: d.color,
      ...(d.groupId ? { groupId: d.groupId } : {}),
      ...(d.price != null ? { price: d.price } : {}),
      ...(d.points ? { points: d.points.map((p) => ({ time: p.time, price: p.price })) } : {}),
    })),
  }));

  // Create chart
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Clean up previous
    if (chartRef.current) {
      detachMeasurePrim();
      chartRef.current.remove();
      chartRef.current = null;
      seriesMapRef.current.clear();
      indicatorSeriesRef.current = [];
      formingSeriesRef.current = [];
      fractalLinesRef.current = [];
      spacerSeriesRef.current = null;
      setChartReady(false);
    }

    // Owned by this effect so the cleanup can release them: the size observer
    // used to leak one per mount (never disconnected), and the zero-size rAF
    // retry loop could outlive an unmounted pane (chart walls mount/unmount
    // tiles by the dozen).
    let ro: ResizeObserver | null = null;
    let disposed = false;

    const tryInit = () => {
      if (disposed) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        requestAnimationFrame(tryInit);
        return;
      }

      const chart = createThemedChart(container, {
        width: rect.width,
        height: rect.height,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: chartTheme().text,
          fontSize: 11,
          fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
        },
        grid: {
          vertLines: { color: gridColorFor(gridLines.vert) },
          horzLines: { color: gridColorFor(gridLines.horz) },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: chartTheme().crosshair,
            width: 1,
            style: LineStyle.LargeDashed,
            labelBackgroundColor: chartTheme().crosshairLabelBg,
          },
          horzLine: {
            color: chartTheme().crosshair,
            width: 1,
            style: LineStyle.LargeDashed,
            labelBackgroundColor: chartTheme().crosshairLabelBg,
          },
        },
        rightPriceScale: {
          borderColor: chartTheme().border,
          scaleMargins: { top: 0.1, bottom: 0.1 },
          minimumWidth: 70,
        },
        timeScale: {
          borderColor: chartTheme().border,
          timeVisible: false,
          rightOffset: 5,
          barSpacing: 3,
          minBarSpacing: dailyMinBarSpacing,
        },
        // Wheel zooms (cursor-anchored) but does NOT scroll: pointing devices that
        // emit a horizontal delta (tilt wheels, trackpads) would otherwise pan the
        // chart sideways while zooming. Pan is still available via click-drag.
        handleScroll: { mouseWheel: false, pressedMouseMove: true },
        handleScale: { mouseWheel: true, pinch: true },
      });

      chartRef.current = chart;
      setChartReady(true);
      onChartReady?.(paneId, chart);

      chart.subscribeCrosshairMove((param: any) => {
        lookbackPrimRef.current?.setHover(
          param.time && param.logical != null ? Number(param.logical) : null,
        );
        if (!param.time || !param.seriesData) {
          onCrosshairMoveRef.current?.(null);
          applyLocalReadout(null, null);
          return;
        }
        const values: Record<string, number> = {};
        param.seriesData.forEach((data: any, series: any) => {
          if ("value" in data) {
            const title = readSeriesTitle(series);
            if (title) values[title] = data.value;
          } else if ("close" in data) {
            values["Price"] = data.close;
          }
        });
        // Step series with no print on this bar: carry the last print forward.
        const asOf: Record<string, string> = {};
        const notes: Record<string, string> = {};
        if (typeof param.logical === "number") {
          const idx = Math.round(param.logical);
          for (const s of seriesMapRef.current.values()) {
            const title = readSeriesTitle(s);
            if (!title) continue;
            if (values[title] == null) {
              const carried = stepCarryDatum(s, idx);
              if (carried) {
                values[title] = carried.value;
                if (carried.time !== String(param.time)) asOf[title] = carried.time;
              }
            }
            if (values[title] != null) {
              const note = macroReadoutNote(s, idx, String(param.time));
              if (note) notes[title] = note;
            }
          }
        }
        // Merge sub-chart indicator values (RSI, MACD, etc.)
        const subVals = subIndicatorValuesRef.current;
        for (const [k, v] of Object.entries(subVals)) {
          if (v != null) values[k] = v;
        }
        onCrosshairMoveRef.current?.({ time: String(param.time), values });
        applyLocalReadout(String(param.time), values, asOf, notes);
      });

      ro = new ResizeObserver((entries) => {
        if (!chartRef.current) return;
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) {
          chartRef.current.applyOptions({ width, height });
        }
      });
      ro.observe(container);
    };

    tryInit();

    return () => {
      disposed = true;
      ro?.disconnect();
      ro = null;
      if (chartRef.current) {
        onChartDestroyed?.(paneId);
        detachMeasurePrim();
        chartRef.current.remove();
        chartRef.current = null;
        setChartReady(false);
        seriesMapRef.current.clear();
        indicatorSeriesRef.current = [];
        formingSeriesRef.current = [];
        fractalLinesRef.current = [];
        spacerSeriesRef.current = null;
      }
    };
  }, []);

  // Load the global date axis once (cached in dataService) for the spacer series.
  useEffect(() => {
    let cancelled = false;
    getDates()
      .then((d) => { if (!cancelled) setFullDates(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Maintain the invisible spacer series so every pane shares one global time
  // axis. Whitespace points ({ time } with no value) extend the time scale
  // without drawing anything or affecting the price scale, giving all stacked
  // panes identical logical indexing — the precondition for the logical-range
  // sync in ChartArea to keep them aligned by date.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    // D12: drop any saved crosshair position before batch-updating series. LWC re-runs a
    // crosshair hit-test inside every setData; with a position saved that hit-test styles
    // sibling pane views whose rows were already re-indexed by the data layer but not yet
    // re-set, throwing "Value is null" and aborting the fan-out (every later draw throws).
    // No position → no hit-test; the next mouse move restores the crosshair.
    try { chart.clearCrosshairPosition(); } catch {}
    // Non-daily frequencies swap in their own axis (weekly/monthly period-end
    // dates or hourly epoch seconds) so logical indexes still match the data.
    const axisTimes: (string | number)[] = spacerTimes?.length ? spacerTimes : fullDates;
    if (axisTimes.length === 0) return;
    spacerAxisRef.current = axisTimes;
    if (!spacerSeriesRef.current) {
      try {
        spacerSeriesRef.current = chart.addSeries(LineSeries, {
          visible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          // Never let the spacer influence the visible price scale.
          autoscaleInfoProvider: () => null,
          // It IS the scale's label formatter, though (first series) — kept in
          // sync with the right-scale primary by the series-sync effect.
          priceFormat: rightScaleFmtRef.current,
        });
      } catch {}
    }
    if (spacerSeriesRef.current) {
      try {
        spacerSeriesRef.current.setData(
          axisTimes.map((t) => ({ time: t as unknown as Time }))
        );
        // On a custom axis (frequency switch), any previously-saved visible
        // range points at daily logical indexes — refit to the new axis.
        // A daily axis of the name's own (ChartArea, lib/dailyView.ts) changes with the name: the view keeps its zoom
        // and right edge, as on the date axis, and is fitted only when the frequency changes (ChartArea).
        if (spacerTimes?.length && !keepViewOnAxisChange) chart.timeScale().fitContent();
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartReady, fullDates, spacerTimes]);

  // Store last known pointer position so we can re-extract values after scroll/zoom
  const lastPointerXRef = useRef<number | null>(null);

  // Helper: extract crosshair data at a given x coordinate
  const extractCrosshairAt = useCallback((x: number) => {
    const ch = chartRef.current;
    if (!ch) return;
    const ts = ch.timeScale();
    const time = ts.coordinateToTime(x);
    if (time == null) return;
    const values: Record<string, number> = {};
    const logical = ts.coordinateToLogical(x);
    if (logical == null) return;
    const idx = Math.round(logical);
    // Iterate both main series and overlay indicator series
    const allSeries: Iterable<ISeriesApi<any>> = (function* () {
      for (const [, s] of seriesMapRef.current) yield s;
      for (const s of indicatorSeriesRef.current) yield s;
      for (const s of formingSeriesRef.current) yield s;
    })();
    const asOf: Record<string, string> = {};
    const notes: Record<string, string> = {};
    for (const series of allSeries) {
      try {
        const d = (series as any).dataByIndex(idx);
        const opts = series.options() as any;
        if (d && "value" in d && d.value != null) {
          const title = opts.title || "";
          if (title) values[title] = d.value;
        } else if (d && "close" in d && d.close != null) {
          values["Price"] = d.close;
        } else {
          // No print on this bar: step series carry the last print forward.
          const title = readSeriesTitle(series);
          const carried = title ? stepCarryDatum(series, idx) : null;
          if (carried) {
            values[title] = carried.value;
            if (carried.time !== String(time)) asOf[title] = carried.time;
          }
        }
        const title = readSeriesTitle(series);
        if (title && values[title] != null) {
          const note = macroReadoutNote(series, idx, String(time));
          if (note) notes[title] = note;
        }
      } catch {}
    }
    // Merge sub-chart indicator values stored via custom events
    const subVals = subIndicatorValuesRef.current;
    for (const [k, v] of Object.entries(subVals)) {
      if (v != null) values[k] = v;
    }
    if (Object.keys(values).length > 0) {
      onCrosshairMoveRef.current?.({ time: String(time), values });
      applyLocalReadout(String(time), values, asOf, notes);
    }
  }, [applyLocalReadout]);

  // Fallback: native pointermove handler extracts crosshair data when
  // LWC's subscribeCrosshairMove doesn't fire (e.g. during hover without click).
  // Also handles wheel/scroll events so values update when the chart pans under the cursor.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !chartRef.current || !chartReady) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      lastPointerXRef.current = x;
      extractCrosshairAt(x);
    };

    const handlePointerLeave = () => {
      lastPointerXRef.current = null;
      // Clear every pane's readout: synced panes get their crosshair set via
      // setCrosshairPosition (fires the move event) but cleared via
      // clearCrosshairPosition (does NOT), so they'd keep a stale value. A
      // window broadcast clears them all reliably.
      window.dispatchEvent(new CustomEvent("reit-viz-crosshair-leave", { detail: { scope: eventScope } }));
    };

    // When the user scrolls (wheel) the chart pans/zooms, so re-extract at the
    // last known pointer position after a short delay for the chart to settle.
    const handleWheel = () => {
      if (lastPointerXRef.current != null) {
        requestAnimationFrame(() => extractCrosshairAt(lastPointerXRef.current!));
      }
    };

    container.addEventListener("pointermove", handlePointerMove);
    container.addEventListener("pointerleave", handlePointerLeave);
    container.addEventListener("wheel", handleWheel, { passive: true });
    return () => {
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerleave", handlePointerLeave);
      container.removeEventListener("wheel", handleWheel);
    };
  }, [chartReady, extractCrosshairAt, applyLocalReadout]);

  // Listen for sub-chart crosshair events (sub → parent sync).
  // When the user hovers over a sub-indicator chart (ROC, RSI, etc.),
  // it dispatches a custom event with the time. We mirror that time
  // onto the parent chart's crosshair so ChartArea can cascade it.
  useEffect(() => {
    const wrapper = containerRef.current?.parentElement;
    if (!wrapper || !chartRef.current || !chartReady) return;

    const handleSubCrosshair = (e: Event) => {
      const chart = chartRef.current;
      if (!chart) return;
      const { time, values, fromParent } = (e as CustomEvent).detail;
      // Store sub-indicator values so they appear in crosshair readout
      if (values && typeof values === "object") {
        subIndicatorValuesRef.current = { ...subIndicatorValuesRef.current, ...values };
      }
      // If this event originated from the parent's crosshair move,
      // don't re-set the parent crosshair (would cause infinite loop).
      // Just store the values — the parent's crosshair is already positioned.
      if (fromParent) return;
      if (time) {
        // Need any series reference to set crosshair
        const firstSeries = seriesMapRef.current.values().next();
        if (!firstSeries.done && firstSeries.value) {
          try { chart.setCrosshairPosition(NaN, time, firstSeries.value); } catch {}
        }
        onSubCrosshairSyncRef.current?.(paneId, time);
      } else {
        // Clear sub-indicator values when crosshair leaves
        subIndicatorValuesRef.current = {};
        try { chart.clearCrosshairPosition(); } catch {}
        onSubCrosshairSyncRef.current?.(paneId, null);
      }
    };
    wrapper.addEventListener("sub-crosshair-move", handleSubCrosshair);
    return () => wrapper.removeEventListener("sub-crosshair-move", handleSubCrosshair);
  }, [chartReady]);

  // Log scale mode
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    try {
      chart.priceScale("right").applyOptions({
        // Compare (% from the left edge) wins over LOG: LWC scale modes are exclusive.
        mode: compare ? PriceScaleMode.Percentage : logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      });
    } catch {}
  }, [logScale, compare, chartReady]);

  // Background grid line prominence — applied live so the toggle updates the
  // main chart without recreating it (sub-charts pick it up via their gridColor prop).
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    try {
      chart.applyOptions({
        grid: { vertLines: { color: gridColorFor(gridLines.vert) }, horzLines: { color: gridColorFor(gridLines.horz) } },
      });
    } catch {}
    // Minor horizontal lines halfway between the price-scale lines (W2).
    const minor = minorGridColorFor(gridLines.horzMinor);
    if (minorGridRef.current?.chart !== chart) minorGridRef.current = null; // chart was recreated
    if (minor && !minorGridRef.current) {
      const prim = new MinorGridPrimitive(minor);
      try { chart.panes()[0]?.attachPrimitive(prim as never); minorGridRef.current = { chart, prim }; } catch {}
    } else {
      minorGridRef.current?.prim.setColor(minor);
    }
  }, [gridLines.horz, gridLines.vert, gridLines.horzMinor, chartReady, theme]);

  // Theme switch (docs/light-mode-plan.md): restyle the persistent main chart's
  // chrome in place — no rebuild, so pan/zoom, drawings and measurements stay.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    const t = chartTheme(theme);
    const cross = { color: t.crosshair, labelBackgroundColor: t.crosshairLabelBg };
    try {
      chart.applyOptions({
        layout: { textColor: t.text },
        crosshair: { vertLine: cross, horzLine: cross },
        rightPriceScale: { borderColor: t.border },
        leftPriceScale: { borderColor: t.border },
        timeScale: { borderColor: t.border },
      });
    } catch {}
  }, [theme, chartReady]);

  // Quarter shading — attach/detach inside the series rendering effect
  // (handled below in the main Sync series useEffect since it needs a series ref)

  // When a drawing tool is active, disable chart scroll-drag so clicks/drags are for drawing
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    if (activeTool !== "none") {
      chart.applyOptions({ handleScroll: { mouseWheel: false, pressedMouseMove: false } });
    } else {
      chart.applyOptions({ handleScroll: { mouseWheel: false, pressedMouseMove: true } });
    }
  }, [activeTool, chartReady]);

  // Handle drawing clicks via LWC subscribeClick (more reliable than raw DOM click)
  // Create a drawing series from a plain spec. Used both to render "all panes"
  // mirror copies broadcast from other panes and (indirectly) to keep a single
  // code path for the hline/trendline/freehand geometry.
  // Returns true only if a drawing was actually created — callers must gate their
  // onDrawingAdded() count bump on this, or an early-return (e.g. a pane still
  // loading its data) would inflate the count with no drawing to ever remove.
  const addDrawingFromSpec = useCallback((spec: {
    id: string;
    groupId?: string;
    type: Drawing["type"];
    color: string;
    price?: number;
    points?: { time: string; price: number }[];
  }): boolean => {
    const chart = chartRef.current;
    if (!chart) return false;
    let seriesRef: ISeriesApi<any> | undefined;
    if (spec.type === "hline" && spec.price != null) {
      // Span the shared global date axis so the line renders on every pane at the
      // same price — even panes whose own series is sparse (e.g. a P/FFO ratio
      // with few points). A pane with an axis of its own (spacerTimes: weekly,
      // monthly, hourly, the scan view's engine bars) spans that instead: the
      // daily list's days would be new slots on it. Fall back to this pane's own
      // dates only if no axis is loaded yet; bail (so the caller can retry) if
      // neither is ready.
      const sortedTimes: (string | number)[] = spacerTimes && spacerTimes.length >= 2
        ? spacerTimes
        : fullDates.length >= 2
        ? fullDates
        : [...new Set(paneSeries.flatMap((ps) => ps.data.map((d) => d.time)))].sort();
      if (sortedTimes.length < 2) return false;
      const s = chart.addSeries(LineSeries, {
        color: spec.color, lineWidth: 2, lineStyle: LineStyle.Dashed, title: "",
        crosshairMarkerVisible: false, lastValueVisible: false, priceLineVisible: false,
        autoscaleInfoProvider: () => null,
      });
      s.setData([
        { time: sortedTimes[0] as Time, value: spec.price },
        { time: sortedTimes[sortedTimes.length - 1] as Time, value: spec.price },
      ]);
      seriesRef = s;
    } else if ((spec.type === "trendline" || spec.type === "freehand") && spec.points && spec.points.length >= 2) {
      const s = chart.addSeries(LineSeries, {
        color: spec.color, lineWidth: 2, lineStyle: LineStyle.Solid, title: "",
        crosshairMarkerVisible: false, lastValueVisible: false, priceLineVisible: false,
        autoscaleInfoProvider: () => null,
      });
      s.setData(spec.points.map((p) => ({ time: p.time as Time, value: p.price })));
      seriesRef = s;
    }
    if (!seriesRef) return false;
    drawingsRef.current.push({
      id: spec.id, groupId: spec.groupId, type: spec.type, color: spec.color,
      price: spec.price, points: spec.points, seriesRef,
    });
    return true;
  }, [paneSeries, fullDates, spacerTimes]);

  // Workspace restore: re-create the saved drawings. Specs that can't be drawn
  // yet (chart/axis still loading) stay pending and are retried as data lands.
  const pendingDrawingsRef = useRef<DrawingSpec[] | null>(null);
  const appliedNonceRef = useRef(0);
  useEffect(() => {
    if (!drawingsNonce || drawingsNonce === appliedNonceRef.current) return;
    appliedNonceRef.current = drawingsNonce;
    pendingDrawingsRef.current = [...(drawingsSnapshot ?? [])];
  }, [drawingsNonce, drawingsSnapshot]);
  useEffect(() => {
    const pending = pendingDrawingsRef.current;
    if (!pending || !chartReady) return;
    const left: DrawingSpec[] = [];
    for (const spec of pending) {
      if (drawingsRef.current.some((d) => d.id === spec.id)) continue; // already drawn
      if (addDrawingFromSpec(spec)) {
        if (spec.groupId) allPanesDrawings.set(spec.groupId, { groupId: spec.groupId, type: spec.type, color: spec.color, price: spec.price, points: spec.points });
        onDrawingAdded?.();
      } else left.push(spec);
    }
    pendingDrawingsRef.current = left.length ? left : null;
  }, [chartReady, paneSeries, fullDates, drawingsNonce, addDrawingFromSpec, onDrawingAdded]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    if (activeTool === "none" || activeTool === "freehand" || activeTool === "eraser" || activeTool === "measure") {
      drawStateRef.current = { pending: false };
      return;
    }

    const handleClick = (param: any) => {
      if (!param.time) return;

      // Fractal anchor only needs the clicked bar's time (not a price coordinate).
      if (activeTool === "fractal-anchor") {
        onFractalAnchorPick?.(String(param.time));
        return;
      }

      if (!param.point) return;
      const anySeries = getAnySeries();
      if (!anySeries) return;

      const priceCoord = anySeries.coordinateToPrice(param.point.y);
      if (priceCoord === null || priceCoord === undefined) return;

      const timeStr = String(param.time);

      if (activeTool === "hline") {
        // Create horizontal line at click price
        const drawId = `draw-${Date.now()}`;
        const hSeries = chart.addSeries(LineSeries, {
          color: drawColor,
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          title: "",
          crosshairMarkerVisible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          autoscaleInfoProvider: () => null,
        });

        // Get the full time range of the chart data
        const allTimes = paneSeries.flatMap(s => s.data.map(d => d.time));
        const sortedTimes = [...new Set(allTimes)].sort();
        if (sortedTimes.length >= 2) {
          hSeries.setData([
            { time: sortedTimes[0] as Time, value: priceCoord },
            { time: sortedTimes[sortedTimes.length - 1] as Time, value: priceCoord },
          ]);
        }

        const groupId = drawAllRef.current ? `grp-${Date.now()}` : undefined;
        drawingsRef.current.push({
          id: drawId,
          groupId,
          type: "hline",
          color: drawColor,
          price: priceCoord,
          seriesRef: hSeries,
        });
        onDrawingAdded?.();
        if (groupId) {
          allPanesDrawings.set(groupId, { groupId, type: "hline", color: drawColor, price: priceCoord });
          window.dispatchEvent(new CustomEvent("reit-viz-draw-add", {
            detail: { scope: eventScope, originPaneId: paneId, groupId, type: "hline", color: drawColor, price: priceCoord },
          }));
        }
      } else if (activeTool === "trendline") {
        if (!drawStateRef.current.pending) {
          // First click — store start point
          drawStateRef.current = {
            pending: true,
            startPoint: { time: timeStr, price: priceCoord },
          };
        } else {
          // Second click — draw the line
          const start = drawStateRef.current.startPoint!;
          const drawId = `draw-${Date.now()}`;
          const tSeries = chart.addSeries(LineSeries, {
            color: drawColor,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            title: "",
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            autoscaleInfoProvider: () => null,
          });
          tSeries.setData([
            { time: start.time as Time, value: start.price },
            { time: timeStr as Time, value: priceCoord },
          ]);

          const groupId = drawAllRef.current ? `grp-${Date.now()}` : undefined;
          const points = [start, { time: timeStr, price: priceCoord }];
          drawingsRef.current.push({
            id: drawId,
            groupId,
            type: "trendline",
            color: drawColor,
            points,
            seriesRef: tSeries,
          });
          drawStateRef.current = { pending: false };
          onDrawingAdded?.();
          if (groupId) {
            allPanesDrawings.set(groupId, { groupId, type: "trendline", color: drawColor, points });
            window.dispatchEvent(new CustomEvent("reit-viz-draw-add", {
              detail: { scope: eventScope, originPaneId: paneId, groupId, type: "trendline", color: drawColor, points },
            }));
          }
        }
      }
    };

    chart.subscribeClick(handleClick);
    return () => chart.unsubscribeClick(handleClick);
  }, [activeTool, drawColor, chartReady, paneSeries, getAnySeries, onFractalAnchorPick]);

  // Freehand drawing: mousedown → mousemove → mouseup
  useEffect(() => {
    const container = containerRef.current;
    const chart = chartRef.current;
    if (!container || !chart || !chartReady) return;
    if (activeTool !== "freehand") return;

    let isDrawing = false;
    const freehandPoints: { time: string; price: number }[] = [];
    let liveSeries: ISeriesApi<any> | null = null;

    const coordToPoint = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const timeCoord = chart.timeScale().coordinateToTime(x);
      const anySeries = getAnySeries();
      if (!anySeries || timeCoord === null) return null;
      const priceCoord = anySeries.coordinateToPrice(y);
      if (priceCoord === null) return null;
      return { time: String(timeCoord), price: priceCoord };
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return; // left click only
      const pt = coordToPoint(e);
      if (!pt) return;
      isDrawing = true;
      freehandPoints.length = 0;
      freehandPoints.push(pt);

      // Create a live series to show drawing in progress
      liveSeries = chart.addSeries(LineSeries, {
        color: drawColor,
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        title: "",
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false,
        autoscaleInfoProvider: () => null,
      });
      liveSeries.setData([{ time: pt.time as Time, value: pt.price }]);

      // Disable ALL chart interaction while freehand drawing
      chart.applyOptions({ handleScroll: false, handleScale: false });
      e.preventDefault();
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDrawing || !liveSeries) return;
      const pt = coordToPoint(e);
      if (!pt) return;
      // Only add point if time differs from last (series requires ascending times)
      const lastPt = freehandPoints[freehandPoints.length - 1];
      if (pt.time > lastPt.time) {
        freehandPoints.push(pt);
        liveSeries.setData(
          freehandPoints.map(p => ({ time: p.time as Time, value: p.price }))
        );
      }
    };

    const handleMouseUp = () => {
      if (!isDrawing) return;
      isDrawing = false;
      // Re-enable chart interaction (keep pressedMouseMove off since freehand tool is active)
      chart.applyOptions({ handleScroll: { mouseWheel: false, pressedMouseMove: false }, handleScale: { mouseWheel: true, pinch: true } });

      if (freehandPoints.length >= 2 && liveSeries) {
        const drawId = `draw-${Date.now()}`;
        const groupId = drawAllRef.current ? `grp-${Date.now()}` : undefined;
        const points = [...freehandPoints];
        drawingsRef.current.push({
          id: drawId,
          groupId,
          type: "freehand",
          color: drawColor,
          points,
          seriesRef: liveSeries,
        });
        onDrawingAdded?.();
        if (groupId) {
          allPanesDrawings.set(groupId, { groupId, type: "freehand", color: drawColor, points });
          window.dispatchEvent(new CustomEvent("reit-viz-draw-add", {
            detail: { scope: eventScope, originPaneId: paneId, groupId, type: "freehand", color: drawColor, points },
          }));
        }
      } else if (liveSeries) {
        // Too few points — remove the series
        try { chart.removeSeries(liveSeries); } catch {}
      }
      liveSeries = null;
    };

    container.addEventListener("mousedown", handleMouseDown);
    container.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      container.removeEventListener("mousedown", handleMouseDown);
      container.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      // Ensure chart interaction is re-enabled on cleanup (the tool-level effect handles pressedMouseMove)
      try { chart.applyOptions({ handleScroll: { mouseWheel: false, pressedMouseMove: true }, handleScale: { mouseWheel: true, pinch: true } }); } catch {}
    };
  }, [activeTool, drawColor, chartReady, paneSeries, onDrawingAdded, getAnySeries]);

  // Measure tool (TradingView-style ruler): press → drag → release.
  // While dragging, draws a live line and a floating box with bars / days /
  // angle / absolute + % price change. Result stays until the next drag or
  // until the tool is switched off. Nothing is persisted to drawingsRef.
  //
  // Past the last bar (docs/measure-future-plan.md): a point in the blank space
  // right of the data resolves to "N bars ahead" with an NYSE-projected date
  // (bars snap to whole bars, so "300 bars" is exact; the price is wherever the
  // cursor is — magnet has nothing to snap to there). Holding the drag at the
  // right edge keeps opening more blank space (edge auto-extend).
  useEffect(() => {
    const container = containerRef.current;
    const chart = chartRef.current;
    if (!container || !chart || !chartReady) return;

    if (activeTool !== "measure") {
      // Keep any drawn measurements on screen after the tool is deselected;
      // only hide the cursor-following readout box.
      setMeasureBox(null);
      return;
    }

    const ts = chart.timeScale();
    // Axis used when the cursor is off the axis with no future context. It is
    // the SPACER's own axis — weekly/monthly on W/M — not the daily fullDates
    // (indexing fullDates with a weekly logical index landed on a date years back).
    const offAxisTime = (logical: number): string | null => {
      const axis = spacerAxisRef.current.length
        ? spacerAxisRef.current
        : fullDates.length
          ? fullDates
          : [...new Set(paneSeries.flatMap((s) => s.data.map((d) => d.time)))].sort();
      if (!axis.length) return null;
      return String(logical < 0 ? axis[0] : axis[axis.length - 1]);
    };
    const daysBetween = (a: string, b: string) => {
      const ta = Date.parse(a), tb = Date.parse(b);
      if (!isFinite(ta) || !isFinite(tb)) return NaN;
      return Math.round(Math.abs(tb - ta) / 86400000);
    };
    // Magnet: nearest actual data value (OHLC or line value) at a bar to the
    // cursor price, so the endpoint sticks to the data point.
    const snapPriceAt = (logical: number, cursorPrice: number): number | null => {
      const idx = Math.round(logical);
      let best: number | null = null, bestDist = Infinity;
      for (const s of seriesMapRef.current.values()) {
        try {
          const d: any = (s as any).dataByIndex(idx);
          if (!d) continue;
          const cands: number[] = [];
          if ("close" in d) cands.push(d.open, d.high, d.low, d.close);
          else if ("value" in d && d.value != null) cands.push(d.value);
          for (const c of cands) {
            if (c == null) continue;
            const dist = Math.abs(c - cursorPrice);
            if (dist < bestDist) { bestDist = dist; best = c; }
          }
        } catch {}
      }
      return best;
    };

    // Future context, resolved at drag start (last bar + date projector).
    let fut: ReturnType<typeof measureFutureAxis> = null;

    type MPoint = { x: number; y: number; logical: number; time: string; price: number; series: ISeriesApi<any>; ahead: number };
    const resolvePoint = (clientX: number, clientY: number): MPoint | null => {
      const rect = container.getBoundingClientRect();
      // Plot-area x: LWC time coordinates start right of the left price scale.
      const x = clientX - rect.left - plotLeftOffset();
      const y = clientY - rect.top;
      const lg = ts.coordinateToLogical(x);
      if (lg === null) return null;
      let logical = Math.round(lg as number);
      // Within 4 px of this pane's last data point → that bar. Zoomed out, bars
      // are sub-pixel wide, so a click "on the last close" would otherwise land
      // a bar or two off and "N bars past the last bar" would be off by as much.
      // (With wider bars the 4 px sit inside the bar itself, so nothing changes.)
      let onLastBar = false;
      if (fut && Math.abs(logical - fut.dataLastIdx) <= 50) {
        const xl = ts.logicalToCoordinate(fut.dataLastIdx as any);
        if (xl != null && Math.abs(x - xl) <= 4) { logical = fut.dataLastIdx; onLastBar = true; }
      }
      // Find a series whose price scale yields a valid price at y (getAnySeries
      // may return a close-line series that reports null — not the scale owner).
      let series = getAnySeries();
      let raw = series?.coordinateToPrice(y) ?? null;
      if (raw === null || raw === undefined) {
        for (const s of seriesMapRef.current.values()) {
          const pr = s.coordinateToPrice(y);
          if (pr !== null && pr !== undefined) { series = s; raw = pr; break; }
        }
      }
      if (raw === null || raw === undefined || !series) return null;
      // Blank space past the last bar: whole bars ahead + projected date.
      if (fut && logical > fut.lastIdx) {
        const ahead = logical - fut.lastIdx;
        return { x, y, logical, time: fut.at(ahead), price: raw, series, ahead };
      }
      // Snapped bar time under the cursor — use the chart's own axis mapping so
      // the drawn point lines up exactly with the cursor.
      const t = onLastBar ? null : ts.coordinateToTime(x);
      const time = onLastBar ? fut!.dataLastTime : t != null ? String(t) : offAxisTime(logical);
      if (time === null) return null;
      let price: number = raw;
      if (measureMagnetRef.current) {
        const snapped = snapPriceAt(logical, raw);
        if (snapped != null) price = snapped;
      }
      return { x, y, logical, time, price, series, ahead: 0 };
    };

    let isMeasuring = false;
    let start: MPoint | null = null;
    let lastClient: { x: number; y: number } | null = null;

    // Draw/broadcast the measurement from `start` to the point under (clientX, clientY).
    const updateTo = (clientX: number, clientY: number) => {
      if (!isMeasuring || !start) return;
      const end = resolvePoint(clientX, clientY);
      if (!end) return;

      const bars = Math.abs(end.logical - start.logical);
      const days = daysBetween(start.time, end.time);
      const absChange = end.price - start.price;
      const pctChange = start.price !== 0 ? (absChange / start.price) * 100 : 0;
      const up = absChange >= 0;
      // Angle from the actual drawn endpoints (matches the line, incl. magnet snap).
      const x1 = ts.logicalToCoordinate(start.logical as any) ?? start.x;
      const x2 = ts.logicalToCoordinate(end.logical as any) ?? end.x;
      const y1 = start.series.priceToCoordinate(start.price as any) ?? start.y;
      const y2 = end.series.priceToCoordinate(end.price as any) ?? end.y;
      const angle = (Math.atan2(-(y2 - y1), x2 - x1) * 180) / Math.PI;
      const futurePt = end.ahead > 0 ? end : start.ahead > 0 ? start : null;

      setMeasureBox({
        clientX,
        clientY,
        bars,
        days,
        angle,
        absChange,
        pctChange,
        up,
        // Shown as bars past THIS pane's last data point (= the axis end unless
        // the shared axis runs past this pane's data).
        ahead: futurePt && fut ? futurePt.logical - fut.dataLastIdx : 0,
        projDate: futurePt?.time ?? null,
        target: end.price,
        from: start.price,
        perYr: futurePt ? annualizedPct(pctChange, days) : null,
      });

      const startAhead = start.ahead > 0 ? start.ahead : undefined;
      const endAhead = end.ahead > 0 ? end.ahead : undefined;
      const anchorTime = futurePt && fut ? fut.lastTime : undefined;
      // Live overlay: shaded rectangle + diagonal line via the measure primitive.
      try {
        if (!measurePrimRef.current) {
          const series = getAnySeries();
          if (series) {
            const prim = new MeasurePrimitive();
            series.attachPrimitive(prim);
            measurePrimRef.current = { prim, series };
          }
        }
        measurePrimRef.current?.prim.updateCurrent({
          startTime: start.time,
          startPrice: start.price,
          endTime: end.time,
          endPrice: end.price,
          up,
          showRect: measureShadeRef.current,
          startAhead,
          endAhead,
          anchorTime,
        });
      } catch {}

      // "All panes" mode: mirror this time span onto every other pane.
      if (measureAllRef.current) {
        window.dispatchEvent(new CustomEvent("reit-viz-measure-span", {
          detail: { scope: eventScope, startTime: start.time, endTime: end.time, startAhead, endAhead, anchorTime, originPaneId: paneId },
        }));
      }
    };

    // Edge auto-extend: while the drag sits in the right edge zone, widen the
    // visible range past the last bar every frame (left edge fixed, so the start
    // point stays on screen) and re-resolve the end point under the still cursor.
    // Speed ramps linearly (1 → 8 bars per frame over ~2 s: ~150 bars in the
    // first second, ~540 by two) so a short hold adds a little room and a long
    // one a lot — growing by a % of the span compounded to the cap in ~1 s.
    const EDGE_PX = 28;
    const MAX_AHEAD = 2000;
    let edgeRaf = 0;
    let edgeFrames = 0;
    const inEdgeZone = () => {
      if (!lastClient) return false;
      const rect = container.getBoundingClientRect();
      return lastClient.x - rect.left - plotLeftOffset() >= ts.width() - EDGE_PX;
    };
    const edgeTick = () => {
      edgeRaf = 0;
      if (!isMeasuring || !fut || !lastClient || !inEdgeZone()) return;
      const r = ts.getVisibleLogicalRange();
      if (!r) return;
      const from = r.from as number, to = r.to as number;
      const cap = fut.lastIdx + MAX_AHEAD;
      if (to >= cap) return;
      const step = Math.min(8, 1 + Math.floor(edgeFrames / 15));
      edgeFrames++;
      try { ts.setVisibleLogicalRange({ from, to: Math.min(cap, to + step) } as any); } catch { return; }
      updateTo(lastClient.x, lastClient.y);
      edgeRaf = requestAnimationFrame(edgeTick);
    };
    const stopEdge = () => {
      if (edgeRaf) cancelAnimationFrame(edgeRaf);
      edgeRaf = 0;
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return; // left click only
      fut = measureFutureAxis();
      const pt = resolvePoint(e.clientX, e.clientY);
      if (!pt) return;
      // Don't clear prior measurements — each drag adds another persistent one.
      isMeasuring = true;
      start = pt;
      lastClient = { x: e.clientX, y: e.clientY };
      // Disable all chart interaction while measuring so the drag is ours.
      chart.applyOptions({ handleScroll: false, handleScale: false });
      e.preventDefault();
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isMeasuring || !start) return;
      lastClient = { x: e.clientX, y: e.clientY };
      updateTo(e.clientX, e.clientY);
      if (!edgeRaf && inEdgeZone()) { edgeFrames = 0; edgeRaf = requestAnimationFrame(edgeTick); }
    };

    const handleMouseUp = () => {
      if (!isMeasuring) return;
      isMeasuring = false;
      stopEdge();
      // Re-enable chart interaction (pressedMouseMove stays off — tool is still active).
      chart.applyOptions({
        handleScroll: { mouseWheel: false, pressedMouseMove: false },
        handleScale: { mouseWheel: true, pinch: true },
      });
      // Finalize this measurement so it persists; the next drag adds another.
      try { measurePrimRef.current?.prim.commitCurrent(); } catch {}
      // All-panes mode: tell follower panes to finalize their mirror too.
      if (measureAllRef.current) {
        window.dispatchEvent(new CustomEvent("reit-viz-measure-commit", { detail: { scope: eventScope } }));
      }
      // Leave the drawn line + box on screen; the readout clears on tool switch.
    };

    container.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      stopEdge();
      container.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      try {
        chart.applyOptions({
          handleScroll: { mouseWheel: false, pressedMouseMove: true },
          handleScale: { mouseWheel: true, pinch: true },
        });
      } catch {}
    };
  }, [activeTool, chartReady, paneSeries, getAnySeries, fullDates, clearMeasureOverlay, measureFutureAxis, plotLeftOffset]);

  // Live-update an already-drawn measurement when the shade toggle flips.
  useEffect(() => {
    measurePrimRef.current?.prim.setShowRect(measureShade);
  }, [measureShade]);

  // Hit-test the drawings at a pane-relative pixel point; returns the index of the
  // nearest drawing within tolerance, or -1. Shared by the eraser and right-click delete.
  const pickDrawingAt = useCallback((x: number, y: number): number => {
    const chart = chartRef.current;
    const anySeries = getAnySeries();
    if (!chart || !anySeries) return -1;

    const clickPrice = anySeries.coordinateToPrice(y);
    const clickTime = chart.timeScale().coordinateToTime(x);
    if (clickPrice === null || clickPrice === undefined) return -1;
    const clickTimeStr = clickTime ? String(clickTime) : null;

    let bestIdx = -1;
    let bestDist = Infinity;

    // Use chart height to compute a pixel-based tolerance
    const container = containerRef.current;
    const chartHeight = container?.clientHeight ?? 400;
    let priceRange = 1;
    try {
      const topPrice = anySeries.coordinateToPrice(0);
      const bottomPrice = anySeries.coordinateToPrice(chartHeight);
      if (topPrice !== null && bottomPrice !== null) {
        priceRange = Math.abs(topPrice - bottomPrice) || 1;
      }
    } catch {}
    const priceTol = priceRange * 0.03; // ~3% of visible price range (generous hit target)

    for (let i = 0; i < drawingsRef.current.length; i++) {
      const d = drawingsRef.current[i];
      if (d.type === "hline" && d.price !== undefined) {
        const dist = Math.abs(clickPrice - d.price);
        if (dist < priceTol && dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      } else if ((d.type === "trendline" || d.type === "freehand") && d.points && d.points.length >= 2) {
        // Check distance to each segment via linear interpolation in price at clickTime
        for (let j = 0; j < d.points.length - 1; j++) {
          const p1 = d.points[j];
          const p2 = d.points[j + 1];
          if (clickTimeStr && clickTimeStr >= p1.time && clickTimeStr <= p2.time) {
            const t1 = new Date(p1.time).getTime();
            const t2 = new Date(p2.time).getTime();
            const tc = new Date(clickTimeStr).getTime();
            const frac = t2 === t1 ? 0 : (tc - t1) / (t2 - t1);
            const interpPrice = p1.price + frac * (p2.price - p1.price);
            const dist = Math.abs(clickPrice - interpPrice);
            if (dist < priceTol && dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
            }
          }
        }
        // Also check proximity to any point directly (for freehand with sparse points)
        for (const pt of d.points) {
          const dist = Math.abs(clickPrice - pt.price);
          if (dist < priceTol && dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
      }
    }
    return bestIdx;
  }, [getAnySeries]);

  // Hit-test the fractal indicator lines at a pane-relative pixel point. Returns
  // true if near either the resistance or support line. Uses the same price-space
  // interpolation as pickDrawingAt, since fractal lines are stored as point pairs.
  const pickFractalAt = useCallback((x: number, y: number): boolean => {
    const chart = chartRef.current;
    const anySeries = getAnySeries();
    if (!chart || !anySeries || fractalLinesRef.current.length === 0) return false;

    const clickPrice = anySeries.coordinateToPrice(y);
    const clickTime = chart.timeScale().coordinateToTime(x);
    if (clickPrice === null || clickPrice === undefined || !clickTime) return false;
    const clickTimeStr = String(clickTime);

    const container = containerRef.current;
    const chartHeight = container?.clientHeight ?? 400;
    let priceRange = 1;
    try {
      const topPrice = anySeries.coordinateToPrice(0);
      const bottomPrice = anySeries.coordinateToPrice(chartHeight);
      if (topPrice !== null && bottomPrice !== null) {
        priceRange = Math.abs(topPrice - bottomPrice) || 1;
      }
    } catch {}
    const priceTol = priceRange * 0.03; // ~3% of visible price range (matches drawings)

    for (const line of fractalLinesRef.current) {
      const pts = line.points;
      for (let j = 0; j < pts.length - 1; j++) {
        const p1 = pts[j];
        const p2 = pts[j + 1];
        if (clickTimeStr >= p1.time && clickTimeStr <= p2.time) {
          const t1 = new Date(p1.time).getTime();
          const t2 = new Date(p2.time).getTime();
          const tc = new Date(clickTimeStr).getTime();
          const frac = t2 === t1 ? 0 : (tc - t1) / (t2 - t1);
          const interp = p1.value + frac * (p2.value - p1.value);
          if (Math.abs(clickPrice - interp) < priceTol) return true;
        }
      }
    }
    return false;
  }, [getAnySeries]);

  // Remove a single drawing (its series + record) from THIS pane only, and notify
  // the parent count. "Delete on all panes" is a separate, explicit action below.
  const deleteDrawingById = useCallback((id: string) => {
    const chart = chartRef.current;
    const idx = drawingsRef.current.findIndex((d) => d.id === id);
    if (idx < 0) return;
    const d = drawingsRef.current[idx];
    if (d.seriesRef && chart) { try { chart.removeSeries(d.seriesRef); } catch {} }
    drawingsRef.current.splice(idx, 1);
    onDrawingDeleted?.();
  }, [onDrawingDeleted]);

  // Remove every local drawing matching a delete-spec (shared group id, or same
  // geometry). Used both by the origin pane and — via broadcast — by the others.
  const deleteMatchingDrawings = useCallback((spec: DeleteSpec) => {
    const chart = chartRef.current;
    let removed = false;
    for (let i = drawingsRef.current.length - 1; i >= 0; i--) {
      const d = drawingsRef.current[i];
      if (drawingMatchesSpec(d, spec)) {
        if (d.seriesRef && chart) { try { chart.removeSeries(d.seriesRef); } catch {} }
        if (d.groupId) allPanesDrawings.delete(d.groupId);
        drawingsRef.current.splice(i, 1);
        removed = true;
      }
    }
    if (removed) onDrawingDeleted?.();
  }, [onDrawingDeleted]);

  // "Delete on all panes": drop this drawing here and tell every other pane to drop
  // the matching one (so a later-added pane won't resurrect it, clear the registry).
  const deleteDrawingEverywhere = useCallback((id: string) => {
    const d = drawingsRef.current.find((x) => x.id === id);
    if (!d) return;
    const spec: DeleteSpec = { groupId: d.groupId, type: d.type, price: d.price, points: d.points };
    if (spec.groupId) allPanesDrawings.delete(spec.groupId);
    deleteMatchingDrawings(spec);
    window.dispatchEvent(new CustomEvent("reit-viz-draw-delete-all", {
      detail: { ...spec, scope: eventScope, originPaneId: paneId },
    }));
  }, [deleteMatchingDrawings]);

  // "All panes" wiring: mirror drawing create/delete broadcasts from other panes so
  // the same line/trend/freehand appears — and disappears — on every pane at once.
  useEffect(() => {
    const onAdd = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!d || !inScope(ev) || d.originPaneId === paneId || !drawAllRef.current) return;
      const added = addDrawingFromSpec({
        id: `${d.groupId}-${paneId}`, groupId: d.groupId, type: d.type,
        color: d.color, price: d.price, points: d.points,
      });
      if (added) onDrawingAdded?.();
    };
    const onDeleteAll = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!d || !inScope(ev) || d.originPaneId === paneId) return;
      deleteMatchingDrawings(d);
    };
    window.addEventListener("reit-viz-draw-add", onAdd);
    window.addEventListener("reit-viz-draw-delete-all", onDeleteAll);
    return () => {
      window.removeEventListener("reit-viz-draw-add", onAdd);
      window.removeEventListener("reit-viz-draw-delete-all", onDeleteAll);
    };
  }, [paneId, addDrawingFromSpec, deleteMatchingDrawings, onDrawingAdded, eventScope]);

  // Catch-up for panes added *after* an "all panes" drawing was made: once this
  // pane's chart is ready (and its data has loaded, needed for hline ranges),
  // render any registry drawing it doesn't already have. Re-runs on paneSeries so
  // an hline that couldn't get a range on first pass renders when data arrives.
  useEffect(() => {
    if (!chartReady || allPanesDrawings.size === 0) return;
    for (const [groupId, spec] of allPanesDrawings) {
      if (drawingsRef.current.some((d) => d.groupId === groupId)) continue;
      const added = addDrawingFromSpec({
        id: `${groupId}-${paneId}`, groupId, type: spec.type,
        color: spec.color, price: spec.price, points: spec.points,
      });
      if (added) onDrawingAdded?.();
    }
  }, [chartReady, paneSeries, paneId, addDrawingFromSpec, onDrawingAdded]);

  // Eraser tool: click to delete nearest drawing
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    if (activeTool !== "eraser") return;

    const handleClick = (param: any) => {
      if (!param.point) return;
      const bestIdx = pickDrawingAt(param.point.x, param.point.y);
      if (bestIdx >= 0) deleteDrawingById(drawingsRef.current[bestIdx].id);
    };

    chart.subscribeClick(handleClick);
    return () => chart.unsubscribeClick(handleClick);
  }, [activeTool, chartReady, pickDrawingAt, deleteDrawingById]);

  // Right-click a drawing to delete just that one — works regardless of the active
  // tool, so you don't have to switch to the eraser first.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !chartReady) return;
    const onContextMenu = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const idx = pickDrawingAt(px, py);
      if (idx >= 0) {
        e.preventDefault(); // suppress the browser menu only when we hit a drawing
        const d = drawingsRef.current[idx];
        const label = d.type === "hline" ? "line" : d.type === "trendline" ? "trendline" : "drawing";
        setDrawingMenu({ clientX: e.clientX, clientY: e.clientY, kind: "drawing", id: d.id, label });
        return;
      }
      // No drawing hit — fall back to the fractal indicator lines.
      if (pickFractalAt(px, py)) {
        e.preventDefault();
        setDrawingMenu({ clientX: e.clientX, clientY: e.clientY, kind: "fractal", label: "fractal trendlines" });
        return;
      }
      // Empty pane area — open the pane-management menu (duplicate/remove/move).
      if (onDuplicateSeries || onRemovePane || onMovePaneUp || onMovePaneDown) {
        e.preventDefault();
        setDrawingMenu({ clientX: e.clientX, clientY: e.clientY, kind: "pane", label: "pane" });
        return;
      }
      setDrawingMenu(null);
    };
    container.addEventListener("contextmenu", onContextMenu);
    return () => container.removeEventListener("contextmenu", onContextMenu);
  }, [chartReady, pickDrawingAt, pickFractalAt, onDuplicateSeries, onRemovePane, onMovePaneUp, onMovePaneDown]);

  // Dismiss the drawing menu on any outside click, wheel scroll, or Escape.
  useEffect(() => {
    if (!drawingMenu) return;
    const close = () => setDrawingMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawingMenu(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("wheel", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [drawingMenu]);

  // Clear drawings function
  const clearDrawings = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const d of drawingsRef.current) {
      if (d.seriesRef) {
        try { chart.removeSeries(d.seriesRef); } catch {}
      }
    }
    drawingsRef.current = [];
  }, []);

  // Sync series to chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    // D12: drop any saved crosshair position before batch-updating series. LWC re-runs a
    // crosshair hit-test inside every setData; with a position saved that hit-test styles
    // sibling pane views whose rows were already re-indexed by the data layer but not yet
    // re-set, throwing "Value is null" and aborting the fan-out (every later draw throws).
    // No position → no hit-test; the next mouse move restores the crosshair.
    try { chart.clearCrosshairPosition(); } catch {}

    // Apply data transform to all series (freqPaneSeries = per-pane display
    // frequency already applied; identical to paneSeries when paneFreq="chart").
    const transformedPaneSeries = dataTransform === "raw"
      ? freqPaneSeries
      : freqPaneSeries.map(s => ({
          ...s,
          // The window is labelled in trading days (63d, 1Y = 252…): count it in THIS series'
          // bars, so "1Y" is a year on weekly / monthly / hourly panes too (it used to be
          // 252 bars = ~5 years weekly, ~36 sessions hourly).
          data: applyTransform(s.data, dataTransform, windowInBars(zScoreWindow, s.data) || undefined),
        }));
    const paneOhlcData = freqOhlcData;

    // Axis formatting in metric units (raw transform only; never under LWC's
    // relative Percentage / IndexedTo100 scale modes).
    let scaleRelative = false;
    try {
      const mode = chart.priceScale("right").options().mode;
      scaleRelative = mode === PriceScaleMode.Percentage || mode === PriceScaleMode.IndexedTo100;
    } catch {}
    const fmtFor = (s: { ticker: string; metric: string }) =>
      seriesPriceFormat(dataTransform === "raw" ? seriesUnitMetric(s) : null, scaleRelative);

    // Determine if this pane has the active ticker's close/ohlc
    const closePs = transformedPaneSeries.find(s => s.metric === "close" && s.ticker === activeTicker);
    const hasClose = !!closePs;
    // Chart type is per series (PlottedSeries.chartStyle, set in Current Layout),
    // else the chart's. Candles: the main ticker's price only (its OHLC), raw values.
    const styleOf = (ps: { chartStyle?: string }) => ps.chartStyle ?? chartConfig.chartType;
    const candleOn = !!(paneOhlcData && activeTicker && closePs && styleOf(closePs) === "candlestick" && dataTransform === "raw");
    const dotsOn = (ps: { chartStyle?: string }) => styleOf(ps) === "line-scatter";

    // When color-by is active it writes per-point colors into the line data,
    // which suppresses lightweight-charts' built-in point markers (verified in
    // isolation: a per-point-colored line never draws pointMarkers). For L+Dot
    // we then draw the dots via a separate marker-only overlay series keyed
    // `${id}:markers` (plain data, no per-point color, no line).
    const colorByOn = !!colorByData && colorByData.size > 0;
    const needMarkersFor = (ps: { chartStyle?: string }) => colorByOn && dotsOn(ps);

    // Remove stale series
    const currentIds = new Set(paneSeries.map((s) => s.id));
    for (const s of transformedPaneSeries) {
      if (needMarkersFor(s) && s.visible && s.data.length > 0) currentIds.add(`${s.id}:markers`);
    }
    // Only keep ohlc while the price draws as candles (raw values)
    if (candleOn) currentIds.add(`${activeTicker}:ohlc`);
    else currentIds.delete(`${activeTicker}:ohlc`);

    for (const [id, series] of seriesMapRef.current) {
      if (!currentIds.has(id)) {
        try { chart.removeSeries(series); } catch {}
        seriesMapRef.current.delete(id);
      }
    }

    // Remove old indicators
    for (const s of indicatorSeriesRef.current) {
      try { chart.removeSeries(s); } catch {}
    }
    indicatorSeriesRef.current = [];
    for (const s of formingSeriesRef.current) {
      try { chart.removeSeries(s); } catch {}
    }
    formingSeriesRef.current = [];
    fractalLinesRef.current = [];

    // Add OHLC candlestick if this pane has the close series AND chart type is candlestick
    // (only in raw mode — candlestick doesn't make sense for z-score/percentile)
    if (candleOn && paneOhlcData && activeTicker) {
      const key = `${activeTicker}:ohlc`;
      if (!seriesMapRef.current.has(key)) {
        const closeKey = `${activeTicker}:close`;
        if (seriesMapRef.current.has(closeKey)) {
          try { chart.removeSeries(seriesMapRef.current.get(closeKey)!); } catch {}
          seriesMapRef.current.delete(closeKey);
        }
        const cs = chart.addSeries(CandlestickSeries, {
          upColor: "#22c55e",
          downColor: "#ef4444",
          borderUpColor: "#22c55e",
          borderDownColor: "#ef4444",
          wickUpColor: "#22c55e",
          wickDownColor: "#ef4444",
          priceFormat: fmtFor({ ticker: activeTicker, metric: "close" }),
        });
        cs.setData(paneOhlcData);
        seriesMapRef.current.set(key, cs);
      } else {
        try {
          const cs = seriesMapRef.current.get(key)!;
          cs.applyOptions({ priceFormat: fmtFor({ ticker: activeTicker, metric: "close" }) });
          cs.setData(paneOhlcData);
        } catch {}
      }
    }

    // Determine if we have multiple series that need dual axis.
    // When 2+ visible series exist, put the 2nd+ on the left price scale
    // so they each get their own Y-axis and don't distort each other.
    const visibleSeries = transformedPaneSeries.filter(s => s.visible && s.data.length > 0);
    const firstSeriesId = visibleSeries[0]?.id;
    const useLeftScale = visibleSeries.length >= 2;


    // Helper: apply per-point gradient colors when colorByData is active
    const applyColorByToData = (data: { time: string; value: number }[]) => {
      if (!colorByData || colorByData.size === 0) return data;
      return data.map(d => {
        const norm = colorByData.get(d.time);
        if (norm !== undefined) {
          return { ...d, color: gradientColorHex(norm) };
        }
        return d;
      });
    };

    // Add/update line series (using transformed data)
    for (const ps of transformedPaneSeries) {
      if (!ps.visible) {
        if (seriesMapRef.current.has(ps.id)) {
          try { chart.removeSeries(seriesMapRef.current.get(ps.id)!); } catch {}
          seriesMapRef.current.delete(ps.id);
        }
        continue;
      }
      // This series' own chart type: L+Dot draws persistent point markers.
      const isLineScatter = dotsOn(ps);
      if (candleOn && ps === closePs) {
        // Rendered as candlestick instead — and remove any line series left
        // over from a previous non-candle render, or it lingers with stale
        // data (invisible under daily candles, visibly divergent in hourly).
        const leftover = seriesMapRef.current.get(ps.id);
        if (leftover) {
          try { chart.removeSeries(leftover); } catch {}
          seriesMapRef.current.delete(ps.id);
        }
        continue;
      }

      // Compare mode: every series on the right (% from its own first visible bar). Toggling
      // it moves series that already exist between the axes.
      const wantLeft = useLeftScale && ps.id !== firstSeriesId && !ps.sharedScale && !compare;
      {
        const existing = seriesMapRef.current.get(ps.id);
        if (existing) {
          try {
            const cur = existing.options().priceScaleId || "right";
            const want = wantLeft ? "left" : "right";
            if (cur !== want) {
              existing.applyOptions({ priceScaleId: want });
              // Moved onto the left axis (Compare % switched off): show that axis's labels.
              if (want === "left") chart.applyOptions({ leftPriceScale: { visible: true, borderColor: chartTheme().border, scaleMargins: { top: 0.1, bottom: 0.1 } } });
            }
          } catch {}
        }
      }
      if (!seriesMapRef.current.has(ps.id)) {
        const isOverlay = wantLeft;
        if (ps.seriesType === "area") {
          // Zero-anchored shaded area (baseline series): fill between the value
          // and zero on both sides, tinted from the series color. Used for
          // stacked attribution components, which must share one price scale.
          const fill = (alpha: number) => {
            const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(ps.color);
            if (!m) return ps.color;
            return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
          };
          const as = chart.addSeries(BaselineSeries, {
            baseValue: { type: "price", price: 0 },
            topLineColor: ps.color,
            bottomLineColor: ps.color,
            topFillColor1: fill(0.55),
            topFillColor2: fill(0.15),
            bottomFillColor1: fill(0.15),
            bottomFillColor2: fill(0.55),
            lineWidth: (ps.lineWidth ?? 1) as any,
            title: ps.label,
            crosshairMarkerVisible: true,
            crosshairMarkerRadius: 4,
            priceFormat: fmtFor(ps),
            ...(isOverlay ? { priceScaleId: "left" } : {}),
          });
          as.setData(ps.data);
          seriesMapRef.current.set(ps.id, as as any);
          continue;
        }
        // Sparse print-stamped series (guidance @Issue) render as a staircase
        // (lineType 1 = WithSteps) with persistent dots on the actual prints.
        // Print dots only when the series is actually sparse — the same metric
        // forward-filled onto the hourly axis becomes dense and would dot
        // every bar (150 ≈ 30+ years of quarterly prints).
        const isStep = ps.seriesType === "step" || ps.metric.includes("@Issue vs Cons%") || !!fundamentalInfo(ps.metric);
        const stepDots = isStep && (ps.data?.length ?? 0) <= 150;
        const ls = chart.addSeries(LineSeries, {
          color: ps.color,
          lineWidth: (ps.lineWidth ?? 2) as any,
          lineStyle: ps.lineStyle ?? 0,
          lineType: isStep ? 1 : 0,
          title: ps.label,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: isLineScatter ? 3.5 : 4,
          // For line+scatter (and sparse step prints), show persistent markers
          pointMarkersVisible: isLineScatter || stepDots,
          pointMarkersRadius: isLineScatter ? 2.5 : stepDots ? 3 : undefined,
          priceFormat: fmtFor(ps),
          ...(isOverlay ? { priceScaleId: "left" } : {}),
        });
        ls.setData(applyColorByToData(ps.data));
        // Macro overlays (monthly / quarterly readings) also carry their last
        // reading forward in the hover readout; they still draw as a line.
        markStepSeries(ls, isStep || isMacroSeries(ps));
        markMacroSeries(ls, ps.data, isMacroSeries(ps));
        seriesMapRef.current.set(ps.id, ls);

        if (isOverlay) {
          chart.applyOptions({
            leftPriceScale: {
              visible: true,
              borderColor: chartTheme().border,
              scaleMargins: { top: 0.1, bottom: 0.1 },
            },
          });
        }
      } else if (ps.seriesType === "area") {
        // Baseline-area series: only the data (and axis format, which follows
        // the transform) refreshes; line-style options don't apply to it.
        try {
          const as = seriesMapRef.current.get(ps.id)!;
          as.applyOptions({ priceFormat: fmtFor(ps) });
          as.setData(ps.data as any);
        } catch {}
        continue;
      } else {
        // Update existing series data and style. Include the point-marker opts
        // so switching Line <-> L+Dot on a series that persists across the
        // chart-type change actually toggles the dots (otherwise the markers
        // keep whatever state they had when the series was first created).
        const existing = seriesMapRef.current.get(ps.id)!;
        const isStepUpd = ps.seriesType === "step" || ps.metric.includes("@Issue vs Cons%") || !!fundamentalInfo(ps.metric);
        const stepDotsUpd = isStepUpd && (ps.data?.length ?? 0) <= 150;
        try {
          existing.applyOptions({
            color: ps.color,
            lineWidth: (ps.lineWidth ?? 2) as any,
            lineStyle: ps.lineStyle ?? 0,
            lineType: isStepUpd ? 1 : 0,
            crosshairMarkerRadius: isLineScatter ? 3.5 : 4,
            pointMarkersVisible: isLineScatter || stepDotsUpd,
            pointMarkersRadius: isLineScatter ? 2.5 : stepDotsUpd ? 3 : undefined,
            priceFormat: fmtFor(ps),
          });
          existing.setData(applyColorByToData(ps.data));
          markStepSeries(existing, isStepUpd || isMacroSeries(ps));
          markMacroSeries(existing, ps.data, isMacroSeries(ps));
          // A metric swap in place (pane menu Transform… / Change transform)
          // keeps the LWC series but renames it: follow the new label so the
          // price-axis tag and the hover readout stop naming the old metric.
          // While the Labels toggle is off the title lives in the stash.
          const ex: any = existing;
          if (ex.__labelsOffTitle) ex.__labelsOffTitle = ps.label;
          else if (readSeriesTitle(existing) !== ps.label) existing.applyOptions({ title: ps.label });
        } catch {}
      }

      // Draw L+Dot markers via a dedicated overlay when color-by is on (its
      // per-point colors otherwise hide the line's own point markers). The
      // overlay carries plain data (no per-point color) so its markers render,
      // and rides the same price scale so the dots sit exactly on the line.
      const markerKey = `${ps.id}:markers`;
      if (needMarkersFor(ps)) {
        const isOverlay = useLeftScale && ps.id !== firstSeriesId;
        if (!seriesMapRef.current.has(markerKey)) {
          const mk = chart.addSeries(LineSeries, {
            // No title: LWC would otherwise render a second price-axis tag for
            // it. Empty-title series are also skipped by every crosshair-readout
            // builder, so the overlay stays invisible everywhere but the dots.
            color: ps.color,
            lineVisible: false,
            pointMarkersVisible: true,
            pointMarkersRadius: 2.5,
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            ...(isOverlay ? { priceScaleId: "left" } : {}),
          });
          mk.setData(ps.data);
          seriesMapRef.current.set(markerKey, mk);
        } else {
          try {
            const mk = seriesMapRef.current.get(markerKey)!;
            mk.applyOptions({ color: ps.color });
            mk.setData(ps.data);
          } catch {}
        }
      }
    }

    // Hide left scale if no overlays (compare mode keeps everything on the right)
    if (!useLeftScale || compare) {
      chart.applyOptions({ leftPriceScale: { visible: false } });
    }

    // The bar still forming (F1): drawn apart from the finished bars and labelled, in no indicator's input. Candles
    // get a hollow candle after the last finished one, a price line a dot (its line ends at the last finished
    // period). Raw values only: a transform or Compare % reads finished bars alone.
    if (dataTransform === "raw" && !compare) {
      if (candleOn && formingCandle && activeTicker) {
        const b = formingCandle.bar;
        const fc = chart.addSeries(CandlestickSeries, {
          upColor: "rgba(0,0,0,0)",
          downColor: "rgba(0,0,0,0)",
          borderUpColor: "#22c55e",
          borderDownColor: "#ef4444",
          wickUpColor: "#22c55e",
          wickDownColor: "#ef4444",
          title: formingTitle(formingCandle.period),
          priceLineVisible: false,
          priceFormat: fmtFor({ ticker: activeTicker, metric: "close" }),
        });
        // A 1H chart's times are epoch seconds.
        fc.setData([{ time: (intraday ? Number(b.time) : b.time) as Time, open: b.open, high: b.high, low: b.low, close: b.close }]);
        formingSeriesRef.current.push(fc);
      }
      for (const ps of transformedPaneSeries) {
        // The pane's own close takes the forming candle's (today's session folded in) where there is one.
        const fp: FormingPoint | undefined = formingCandle && ps.metric === "close" && ps.ticker === activeTicker
          ? { time: String(formingCandle.bar.time), value: formingCandle.bar.close, period: formingCandle.period }
          : (ps as { forming?: FormingPoint }).forming;
        if (!fp || !ps.visible || (candleOn && ps === closePs) || !Number.isFinite(fp.value)) continue;
        let scale = "right";
        try { scale = seriesMapRef.current.get(ps.id)?.options().priceScaleId || "right"; } catch {}
        const dot = chart.addSeries(LineSeries, {
          color: ps.color,
          lineVisible: false,
          pointMarkersVisible: true,
          pointMarkersRadius: 3,
          crosshairMarkerVisible: true,
          title: `${ps.label} · ${formingTitle(fp.period)}`,
          priceLineVisible: false,
          priceFormat: fmtFor(ps),
          ...(scale === "left" ? { priceScaleId: "left" } : {}),
        });
        dot.setData([{ time: (intraday ? Number(fp.time) : fp.time) as Time, value: fp.value }]);
        formingSeriesRef.current.push(dot);
      }
    }

    // LWC labels a price scale with its FIRST series' formatter — on the
    // right scale that's the invisible spacer (created before any data), so
    // mirror the right-scale primary's format onto it (candles, else the
    // first visible non-left series).
    {
      let rightFmt: any = null;
      const candle = activeTicker ? seriesMapRef.current.get(`${activeTicker}:ohlc`) : undefined;
      if (candle) rightFmt = fmtFor({ ticker: activeTicker!, metric: "close" });
      else {
        for (const ps of transformedPaneSeries) {
          if (!ps.visible || ps.data.length === 0) continue;
          const s = seriesMapRef.current.get(ps.id);
          if (!s) continue;
          try { if (s.options().priceScaleId === "left") continue; } catch {}
          rightFmt = fmtFor(ps);
          break;
        }
      }
      rightFmt ??= DEFAULT_PRICE_FORMAT;
      if (rightScaleFmtRef.current !== rightFmt) {
        rightScaleFmtRef.current = rightFmt;
        try { spacerSeriesRef.current?.applyOptions({ priceFormat: rightFmt }); } catch {}
      }
    }

    // Indicators on every pane's primary visible series (not just the close pane)
    // For each pane: pick the first visible series as the base data for indicators
    // Use transformed data so indicators (SMA, RSI, MACD etc.) operate on the transformed values
    const primarySeries = transformedPaneSeries.find((s) => s.visible && s.data.length > 0);
    if (primarySeries && primarySeries.data.length > 0) {
      const closeData = primarySeries.data;
      // Effective display frequency of the series indicators compute on
      // (series-level freq wins over the pane chip; null = chart bars).
      const primaryFreqEff = seriesFreqEff(primarySeries);
      // Short label for indicator titles so you know what series the indicator is computed on
      const baseLabel = primarySeries.metric === "close" ? "" : ` (${primarySeries.metric})`;

      // When an MA has gradient mode on, its solid line is hidden (`lineVisible:
      // false`, so the crosshair marker / last-value tag / legend still work) and a
      // GradientLinePrimitive strokes it faint→full by value instead (low values
      // faint at the bottom of the pane, high values full at the top).
      const attachGradient = (
        s: ISeriesApi<any>,
        data: { time: any; value: number }[],
        key: string,
        colorHex: string,
      ) => {
        const w = IC_W[key] ?? 1;
        const op = IC_O[key] ?? 1;
        (s as any).attachPrimitive(
          new GradientLinePrimitive(data as any, {
            color: colorHex,
            width: w,
            dash: maDashArray(IC_S[key], w),
            startAlpha: op * 0.12,
            endAlpha: op,
          }),
        );
      };

      // ── SMA / EMA / HMA (one line per instance — see getMaLines) ──
      // Per-instance compute frequency: weekly/monthly resample the closes first
      // so a daily chart can carry a monthly SMA — same pattern as rsiFreq (points
      // on period-end dates of the chart axis). Each MA type can hold multiple
      // instances at DIFFERENT frequencies (e.g. SMA 200 daily AND 200 weekly),
      // so the source is resolved per instance from its own freq, not per type.
      const maFreqSrcCache: Partial<Record<"weekly" | "monthly", typeof closeData>> = {};
      const maSourceFor = (freq: MaFreqOpt): { src: typeof closeData; suffix: string } => {
        if (freq !== "weekly" && freq !== "monthly") return { src: closeData, suffix: "" };
        // A target at/below the primary series' effective bar frequency
        // (chart freq, or the per-series/pane display freq; hourly epoch axes
        // too) is a no-op — compute on the series' bars and drop the W/M
        // suffix so e.g. "weekly SMA" on a monthly series isn't mislabeled.
        if (chartBarsPerIndicatorBar(primaryFreqEff ?? (chartConfig as { frequency?: string }).frequency, freq) <= 1) {
          return { src: closeData, suffix: "" };
        }
        if (!maFreqSrcCache[freq]) {
          maFreqSrcCache[freq] = resampleIndicatorBars(
            closeData.map((d: any) => ({ time: String(d.time), open: d.value, high: d.value, low: d.value, close: d.value })),
            freq,
          ).map((b) => ({ time: b.time as unknown as Time, value: b.close })) as typeof closeData;
        }
        return { src: maFreqSrcCache[freq]!, suffix: freq === "weekly" ? "W" : "M" };
      };
      const CORE_MA: Array<["sma" | "ema" | "hma", string, (d: typeof closeData, p: number) => typeof closeData]> = [
        ["sma", "SMA", computeSMA],
        ["ema", "EMA", computeEMA],
        ["hma", "HMA", computeHMA],
      ];
      for (const [key, name, compute] of CORE_MA) {
        getMaLines(activeIndicators, key).forEach(({ p, f }, pi) => {
          const { src, suffix } = maSourceFor(f ?? "chart");
          const maData = compute(src, p);
          if (maData.length === 0) return;
          const grad = !!IC_G[key];
          const base = shadeHex(IC[key], pi);
          const s = chart.addSeries(LineSeries, {
            color: withOpacity(base, IC_O[key]),
            lineWidth: IC_W[key] as any,
            title: `${name} ${p}${suffix}${baseLabel}`,
            lineStyle: maLineStyle(IC_S[key]),
            lineVisible: !grad,
          });
          s.setData(maData);
          tagSeries(s, `${key}#${pi}`);
          indicatorSeriesRef.current.push(s);
          if (grad) attachGradient(s, maData, key, base);
        });
      }

      // ── Extended MAs (WMA/KAMA/FRAMA/T3/ALMA/LSMA/SLSMA), driven by Find Best MA ──
      const EXTRA_MA: Array<[keyof ActiveIndicators, MaType, number, string]> = [
        ["wma", "WMA", 1, IC.wma],
        ["dema", "DEMA", 2, IC.dema],
        ["tema", "TEMA", 2, IC.tema],
        ["kama", "KAMA", 2, IC.kama],
        ["frama", "FRAMA", 2, IC.frama],
        ["t3", "T3", 2, IC.t3],
        ["alma", "ALMA", 1, IC.alma],
        ["lsma", "LSMA", 1, IC.lsma],
        ["slsma", "SLSMA", 2, IC.slsma],
      ];
      // FRAMA and T3 read the bars as the alert engine does (FRAMA's dimension and price from the highs and lows, T3
      // on (H+L+2C)/4): on the stock's own candles (a pair's: the engine's ratio candles) they get them, resampled with
      // the closes for a W/M instance. On any other line (a metric, a transform) the closes stand in.
      const ownCandles: OhlcBar[] | null = (() => {
        const ps = primarySeries as { metric?: string; ticker?: string; pair?: string; id?: string };
        if (dataTransform !== "raw" || !((ps.metric === "close" && ps.ticker === activeTicker) || (closeRatioPair(ps) && isRatioCandles(paneOhlcData)))) return null;
        return candlesUnder(closeData, paneOhlcData);
      })();
      const candleOptsFor = (freq: MaFreqOpt, src: typeof closeData): MaOptions | undefined => {
        if (!ownCandles) return undefined;
        const bars = src === closeData ? ownCandles : resampleIndicatorBars(ownCandles, freq as "weekly" | "monthly");
        if (bars.length !== src.length || bars.some((b, i) => String(b.time) !== String(src[i].time))) return undefined;
        return candleMaOptions(bars.map((b) => b.high), bars.map((b) => b.low));
      };
      for (const [field, maType, width, color] of EXTRA_MA) {
        getMaLines(activeIndicators, field as MaKey).forEach(({ p: period, f }, pi) => {
          const { src, suffix } = maSourceFor(f ?? "chart");
          const srcVals = src.map((d: any) => d.value as number);
          const series = computeMaByType(srcVals, period, maType, maType === "FRAMA" || maType === "T3" ? candleOptsFor(f ?? "chart", src) : undefined);
          const maData: { time: Time; value: number }[] = [];
          for (let i = 0; i < src.length; i++) {
            const v = series[i];
            if (v != null && Number.isFinite(v)) maData.push({ time: src[i].time, value: v as number });
          }
          if (maData.length > 0) {
            const grad = !!IC_G[field];
            const base = shadeHex(color, pi);
            const s = chart.addSeries(LineSeries, {
              color: withOpacity(base, IC_O[field]),
              lineWidth: (IC_W[field] ?? width) as any,
              title: `${maType} ${period}${suffix}${baseLabel}`,
              lineStyle: maLineStyle(IC_S[field]),
              lineVisible: !grad,
            });
            s.setData(maData);
            tagSeries(s, `${field as string}#${pi}`);
            indicatorSeriesRef.current.push(s);
            if (grad) attachGradient(s, maData, field as string, base);
          }
        });
      }

      // ── Bollinger Bands ── (overlay on main chart; one band set per
      // instance — period/mult × own compute frequency, shaded per instance)
      getInstances(activeIndicators, "bollinger").forEach((inst, bi) => {
        const period = typeof inst.params.period === "number" ? inst.params.period : 20;
        const mult = typeof inst.params.mult === "number" ? inst.params.mult : 2;
        const { src, suffix } = maSourceFor(inst.freq ?? "chart");
        const bb = computeBollingerBands(src, period, mult);
        if (bb.basis.length > 0) {
          const basisLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.bollinger_basis, bi),
            lineWidth: 1,
            title: `BB ${period},${mult}${suffix}${baseLabel}`,
            lineStyle: LineStyle.LargeDashed,
          });
          basisLine.setData(bb.basis);
          tagSeries(basisLine, `bollinger#${inst.iid}`);
          indicatorSeriesRef.current.push(basisLine);

          const upperLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.bollinger_band, bi),
            lineWidth: 1,
            title: suffix ? `Upper ${suffix}` : `Upper`,
            lineStyle: LineStyle.Dotted,
          });
          upperLine.setData(bb.upper);
          tagSeries(upperLine, `bollinger#${inst.iid}`);
          indicatorSeriesRef.current.push(upperLine);

          const lowerLine = chart.addSeries(LineSeries, {
            color: shadeHex(IC.bollinger_band, bi),
            lineWidth: 1,
            title: suffix ? `Lower ${suffix}` : `Lower`,
            lineStyle: LineStyle.Dotted,
          });
          lowerLine.setData(bb.lower);
          tagSeries(lowerLine, `bollinger#${inst.iid}`);
          indicatorSeriesRef.current.push(lowerLine);
        }
      });

      // ── VWAP ── (overlay on main chart)
      // The alert engine's rolling VWAP on the stock's candles and volume (lib/candleIndicators); without them the line's
      // own values, equally weighted, stand in and say so.
      if (activeIndicators.vwap) {
        const src = indicatorBars(closeData, ownCandles);
        const vwap = vwapLine(src.bars, VWAP_PERIOD);
        if (vwap.line.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color: IC.vwap,
            lineWidth: 1,
            title: `VWAP ${VWAP_PERIOD}${sourceNote(src.candles, true, vwap.volume)}${baseLabel}`,
            lineStyle: LineStyle.LargeDashed,
          });
          s.setData(vwap.line as { time: Time; value: number }[]);
          // The scan view reads Charts' value back by this tag (scan-presets readbackFor).
          tagSeries(s, "vwap");
          indicatorSeriesRef.current.push(s);
        }
      }

      // ── Registry-driven overlays (Supertrend, PSAR, Keltner, Donchian, Ichimoku, Kalman, CUSUM, HMM) ──
      // OHLC-based overlays compute on the `paneOhlcData` prop (the candlestick
      // bars). Close-only overlays (worksOnCloseOnly) also run on ratio /
      // derived panes via synthesized o=h=l=c bars — same rule as the
      // sub-pane indicators.
      {
        // A pair's drawn candles are the envelope; its indicators read the engine's (lib/ratioCandles).
        const indOhlc = indicatorCandles(paneOhlcData);
        const realBars: OhlcBar[] = Array.isArray(indOhlc) && indOhlc.length > 0 ? (indOhlc as OhlcBar[]) : [];
        const closeBars: OhlcBar[] = realBars.length > 0
          ? realBars
          : closeData
              .filter((d: any) => Number.isFinite(d.value))
              .map((d: any) => ({ time: String(d.time), open: d.value, high: d.value, low: d.value, close: d.value }));
        const octx = {
          chart,
          colors: IC as unknown as Record<string, string>,
          baseLabel,
          register: (s: ISeriesApi<any>) => indicatorSeriesRef.current.push(s),
        };
        // One render per INSTANCE (own params + freq + hiddenParts); extra
        // instances get shaded line colors so BB-style doubles read apart.
        const ovlResampleCache: Partial<Record<"weekly" | "monthly", { real: OhlcBar[]; close: OhlcBar[] }>> = {};
        for (const def of OVERLAY_INDICATORS) {
          if (!def.renderOverlay) continue;
          const insts = getInstances(activeIndicators, def.id);
          insts.forEach((inst, ii) => {
            // An ownCandles def (the Alert indicator) reads the stock's own candles and volume, as the alert engine
            // does, and is told when the line's closes stand in instead (ctx.source).
            const own = def.ownCandles ? indicatorBars(closeData, ownCandles) : null;
            // keepRatioTag: a pair's candles stay a pair's, so a W/M instance reads each leg's own periods.
            let bars = own ? keepRatioTag(own.bars, own.bars.filter((b) => Number.isFinite(b.close))) : def.worksOnCloseOnly ? closeBars : realBars;
            if (!bars.length) return;
            // Per-instance compute frequency (weekly/monthly resample), one
            // resample per freq shared across overlay defs.
            const f = inst.freq === "weekly" || inst.freq === "monthly" ? inst.freq : undefined;
            if (f && own) {
              bars = resampleIndicatorBars(bars, f);
            } else if (f) {
              const cached = (ovlResampleCache[f] ??= {
                real: realBars.length ? resampleIndicatorBars(realBars, f) : [],
                close: closeBars.length ? resampleIndicatorBars(closeBars, f) : [],
              });
              bars = def.worksOnCloseOnly ? cached.close : cached.real;
              if (!bars.length) return;
            }
            try {
              const colors =
                ii === 0
                  ? octx.colors
                  : Object.fromEntries(
                      Object.entries(octx.colors).map(([k, v]) =>
                        def.colorKeys.includes(k) ? [k, shadeHex(v, ii)] : [k, v],
                      ),
                    );
              const instOctx = {
                ...octx,
                colors,
                baseLabel: f ? `${f === "weekly" ? "W" : "M"}${baseLabel}` : baseLabel,
                // Tag every series this instance draws so the label/px-line
                // apply loops can find its per-instance chrome override.
                register: (s: ISeriesApi<any>) => {
                  tagSeries(s, `${def.id}#${inst.iid}`);
                  indicatorSeriesRef.current.push(s);
                },
                ...(def.components?.length ? { hiddenParts: new Set(inst.hiddenParts ?? []) } : {}),
                ...(inst.text ? { text: inst.text } : {}),
                ...(own ? { source: { candles: own.candles, volume: own.candles && hasVolume(bars) } } : {}),
              };
              const regSt: RegistryIndicatorState = { enabled: true, params: inst.params };
              def.renderOverlay!(instOctx, bars, resolveParams(def, regSt, (chartConfig as { frequency?: string }).frequency ?? "daily"));
            } catch {
              // Never let one indicator's failure blank the whole chart.
            }
          });
        }
      }

      // ── Hover lookback-window lines (dashed vline N bars behind the
      // crosshair per period indicator, so the compute window is visible) ──
      if (lookbackPrimRef.current && lookbackAnchorRef.current) {
        try {
          (lookbackAnchorRef.current as unknown as { detachPrimitive: (p: unknown) => void }).detachPrimitive(lookbackPrimRef.current);
        } catch {}
      }
      lookbackPrimRef.current = null;
      lookbackAnchorRef.current = null;
      if (activeIndicators.showLookbackWindow !== false) {
        // Per-series/pane display frequency: indicator periods count the
        // primary series' bars, and one such bar spans paneBarMult chart-axis
        // bars — scale every span. Indicator compute-freq multipliers are
        // then relative to that bar frequency, not the chart's. Entries are
        // built by the shared buildLookbackEntries (MA lines, built-in +
        // registry instances, rolling Mean; per-indicator lookbackOff honoured).
        const paneBarMult = primaryFreqEff ? chartBarsPerIndicatorBar((chartConfig as { frequency?: string }).frequency, primaryFreqEff) : 1;
        const { entries: lbEntries } = buildLookbackEntries(activeIndicators, {
          chartFreq: (chartConfig as { frequency?: string }).frequency,
          baseFreq: primaryFreqEff ?? (chartConfig as { frequency?: string }).frequency,
          paneBarMult,
          colors: IC as unknown as Record<string, string>,
        });
        const lbAnchor = seriesMapRef.current.values().next().value;
        if (lbEntries.length > 0 && lbAnchor) {
          const prim = new LookbackWindowPrimitive();
          (lbAnchor as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(prim);
          prim.setEntries(lbEntries);
          lookbackPrimRef.current = prim;
          lookbackAnchorRef.current = lbAnchor;
        }
      }

      // ATR, ROC, Stochastic, OBV are rendered in separate sub-charts below (see SubIndicatorChart)
      // RSI, MACD, and Heikin-Ashi are rendered in separate sub-charts below (see SubIndicatorChart)

      // ── Mean ± Std Bands ──
      if (activeIndicators.mean) {
        const { rolling, period } = activeIndicators.mean;
        const bandOp = activeIndicators.mean.bandOpacity ?? 0.8;
        const shade = activeIndicators.mean.shade !== false;
        // Band-line colors derive from the mean's own color at the chosen
        // opacity (±2σ slightly fainter than ±1σ), replacing the old
        // hardcoded rgba(...,0.4)/(...,0.25) that was near-invisible.
        const meanRgb = (() => {
          const m = /^#([0-9a-f]{6})$/i.exec(IC.mean ?? "");
          if (!m) return "99, 102, 241";
          const v = parseInt(m[1], 16);
          return `${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}`;
        })();
        const bandColor = (mult: number) =>
          `rgba(${meanRgb}, ${(Math.abs(mult) === 1 ? bandOp : bandOp * 0.65).toFixed(2)})`;

        if (rolling) {
          // Rolling mean + rolling σ bands
          const rb = computeRollingMeanBands(closeData, period);
          if (rb.mean.length > 0) {
            const ml = chart.addSeries(LineSeries, {
              color: IC.mean,
              lineWidth: 1,
              title: `Rolling Mean ${period}`,
              lineStyle: LineStyle.LargeDashed,
            });
            ml.setData(rb.mean);
            indicatorSeriesRef.current.push(ml);

            for (const b of rb.bands) {
              const bs = chart.addSeries(LineSeries, {
                color: bandColor(b.mult),
                lineWidth: Math.abs(b.mult) === 1 ? 2 : 1,
                title: `${b.mult > 0 ? "+" : ""}${b.mult}σ`,
                lineStyle: LineStyle.Dotted,
              });
              bs.setData(b.data);
              indicatorSeriesRef.current.push(bs);
            }

            // Background shading between the bands so the envelope reads at a
            // glance: light fill across ±2σ, a second pass across ±1σ (the
            // overlap makes the inner band read stronger). Primitives attach
            // to the mean-line series, so they die with it on re-render.
            if (shade) {
              const band = (mult: number) => rb.bands.find((b) => b.mult === mult)?.data as unknown as CloudPoint[] | undefined;
              const fills = (alpha: number) => {
                const c = `rgba(${meanRgb}, ${alpha.toFixed(3)})`;
                return { up: c, down: c };
              };
              const outerA = band(2), outerB = band(-2), innerA = band(1), innerB = band(-1);
              try {
                if (outerA?.length && outerB?.length) {
                  (ml as unknown as { attachPrimitive: (p: unknown) => void })
                    .attachPrimitive(new IchimokuCloudPrimitive(outerA, outerB, fills(0.07 * bandOp)));
                }
                if (innerA?.length && innerB?.length) {
                  (ml as unknown as { attachPrimitive: (p: unknown) => void })
                    .attachPrimitive(new IchimokuCloudPrimitive(innerA, innerB, fills(0.1 * bandOp)));
                }
              } catch {}
            }
          }
        } else {
          // Static mean + σ bands over the lookback window
          const subset = period < closeData.length ? closeData.slice(-period) : closeData;
          const stats = computeMeanAndStdBands(subset);
          if (subset.length >= 2) {
            const first = subset[0].time;
            const last = subset[subset.length - 1].time;

            const meanLine = chart.addSeries(LineSeries, {
              color: IC.mean,
              lineWidth: 1,
              title: `Mean (${stats.mean.toFixed(2)}) [${period}d]`,
              lineStyle: LineStyle.LargeDashed,
            });
            meanLine.setData([
              { time: first, value: stats.mean },
              { time: last, value: stats.mean },
            ]);
            indicatorSeriesRef.current.push(meanLine);

            for (const mult of [1, -1, 2, -2]) {
              const band = chart.addSeries(LineSeries, {
                color: bandColor(mult),
                lineWidth: Math.abs(mult) === 1 ? 2 : 1,
                title: `${mult > 0 ? "+" : ""}${mult}σ`,
                lineStyle: LineStyle.Dotted,
              });
              band.setData([
                { time: first, value: stats.mean + mult * stats.std },
                { time: last, value: stats.mean + mult * stats.std },
              ]);
              indicatorSeriesRef.current.push(band);
            }
          }
        }
      }

      // HA candles are rendered in sub-chart below (see SubIndicatorChart)
    }

    // ── HA Color-Change Signal markers on the primary line series ──
    if (haSignalsPluginRef.current) {
      try { haSignalsPluginRef.current.detach(); } catch {}
      haSignalsPluginRef.current = null;
    }
    if (activeIndicators.haSignals && primarySeries && primarySeries.data.length > 0) {
      const haSmooth2: HASmoothConfig | undefined =
        typeof activeIndicators.heikinAshi === "object" ? activeIndicators.heikinAshi : undefined;
      const signals = computeHASignals(primarySeries.data, haSmooth2);
      // Prefer the line series for markers, but fall back to OHLC candlestick series
      // when in candlestick mode (the line series for "close" is removed)
      let signalTarget = seriesMapRef.current.get(primarySeries.id);
      if (!signalTarget && activeTicker) {
        signalTarget = seriesMapRef.current.get(`${activeTicker}:ohlc`);
      }
      if (!signalTarget) {
        // Last resort: pick the first available series
        signalTarget = seriesMapRef.current.values().next().value;
      }
      if (signalTarget && signals.length > 0) {
        const signalMarkers = signals.map(s => ({
          time: s.time,
          position: s.direction === "bullish" ? "belowBar" : "aboveBar",
          color: s.direction === "bullish" ? IC.ha_signal_bull : IC.ha_signal_bear,
          shape: s.direction === "bullish" ? "arrowUp" : "arrowDown",
          text: s.direction === "bullish" ? "▲" : "▼",
        }));
        signalMarkers.sort((a: any, b: any) => a.time.localeCompare(b.time));
        try {
          haSignalsPluginRef.current = createSeriesMarkers(signalTarget, signalMarkers as SeriesMarker<Time>[]);
        } catch (e) {
          console.warn("Failed to create HA signal markers:", e);
        }
      }
    }

    // ── Fractal trendlines (DojiEmoji auto-trendline) ──
    // Operates on raw OHLC highs/lows. Connects the last two confirmed fractal
    // pivots into resistance/support lines, projected forward to the as-of bar.
    // Close-only hosts (wall tiles, value-metric panes): pivots on the pane's
    // primary series with high = low = close, like the band renderer.
    if (
      activeIndicators.fractalLines &&
      ((Array.isArray(paneOhlcData) && paneOhlcData.length > 0) || (detectorOhlc != null && detectorOhlc.closes.length > 0))
    ) {
      const { n, anchorDate, timeframe } = activeIndicators.fractalLines;
      const daily = Array.isArray(paneOhlcData) && paneOhlcData.length > 0
        ? (paneOhlcData as any[])
            .filter((b) => b && typeof b.time === "string")
            .map((b) => ({ time: b.time as string, high: Number(b.high), low: Number(b.low) }))
        : detectorOhlc!.dates.map((d, i) => ({ time: d, high: detectorOhlc!.highs[i], low: detectorOhlc!.lows[i] }));
      // Weekly/Monthly: collapse each period's daily bars into one (high=max,
      // low=min), dated to the period's last bar (a real chart date) so pivots
      // detect weekly/monthly swings.
      const bars =
        timeframe === "weekly" ? resampleWeekly(daily)
        : timeframe === "monthly" ? resampleMonthly(daily)
        : daily;
      const fr = computeFractalTrendlines(bars, n, anchorDate);
      const tfLabel = timeframe === "weekly" ? ", W" : timeframe === "monthly" ? ", M" : "";
      const anchorLabel = anchorDate ? ` @ ${anchorDate}` : "";

      const drawLine = (line: typeof fr.resistance, color: string, label: string) => {
        if (!line || line.points.length < 2) return;
        const s = chart.addSeries(LineSeries, {
          color,
          lineWidth: 4,
          lineStyle: LineStyle.Solid,
          title: label,
          crosshairMarkerVisible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          pointMarkersVisible: true,
          pointMarkersRadius: 4,
          autoscaleInfoProvider: () => null,
        });
        s.setData(line.points.map((p) => ({ time: p.time as Time, value: p.value })));
        indicatorSeriesRef.current.push(s);
        fractalLinesRef.current.push({
          points: line.points.map((p) => ({ time: String(p.time), value: p.value })),
        });
      };

      drawLine(fr.resistance, IC.fractal_resistance, `Fractal R (n${fr.n}${tfLabel})${anchorLabel}`);
      drawLine(fr.support, IC.fractal_support, `Fractal S (n${fr.n}${tfLabel})${anchorLabel}`);
    }

    // ── Trendlines v2 (TradingView Trend Lines v2 port, lib/trendlines) ──
    if (activeIndicators.autoTrendlines && detectorOhlc && autoTrendlineResults.length) {
      const lastDate = detectorOhlc.dates[detectorOhlc.dates.length - 1];
      const lastI = detectorOhlc.dates.length - 1;
      // As-of mode: "today" for the broken-line stub is the anchor bar; a line
      // live on the anchor day is projected solid to the first later close that
      // crossed it, then dashed to the chart's end (so the break is visible).
      const refI = tvAnchorIdx ?? lastI;
      const anchorTitle = tvAnchorDate ? ` v2 @ ${tvAnchorDate}` : "";
      const addSeg = (color: string, dashed: boolean, title: string, d1: string, v1: number, d2: string, v2: number) => {
        if (!(d1 < d2)) return;
        const s = chart.addSeries(LineSeries, {
          color,
          lineWidth: 2,
          lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
          title,
          crosshairMarkerVisible: false,
          lastValueVisible: false,
          priceLineVisible: false,
          autoscaleInfoProvider: () => null,
        });
        s.setData([{ time: d1 as Time, value: v1 }, { time: d2 as Time, value: v2 }]);
        indicatorSeriesRef.current.push(s);
      };
      for (const tl of autoTrendlineResults) {
        if (!(tl.date1 <= lastDate)) continue;
        const color = tl.kind === "resistance" ? "#ef5350" : "#26a69a";
        const title = anchorTitle ? `${tl.kind === "support" ? "S" : "R"}${anchorTitle}` : "";
        if (tl.broken) {
          // Main-lines mode: a broken line stops ~5 bars after its break instead of
          // being projected to today (the anchor day in as-of mode).
          const endIdx = keyLinesOnly && tl.brokenAtIndex != null ? Math.min(refI, tl.brokenAtIndex + 5) : refI;
          addSeg(color, true, title, tl.date1, tl.price1, detectorOhlc.dates[endIdx], endIdx === lastI ? tl.currentProjection : trendlineValueAt(tl, endIdx));
          continue;
        }
        const pb = tvAnchorIdx != null ? tl.postBreakIdx ?? null : null;
        if (pb != null && pb < lastI) {
          const vb = trendlineValueAt(tl, pb);
          addSeg(color, false, title, tl.date1, tl.price1, detectorOhlc.dates[pb], vb);
          addSeg(color, true, "", detectorOhlc.dates[pb], vb, lastDate, tl.currentProjection);
        } else {
          addSeg(color, false, title, tl.date1, tl.price1, lastDate, tl.currentProjection);
        }
      }
    }

    // ── Horizontal support / resistance levels ──
    if (activeIndicators.srLevels && detectorOhlc && srLevelResults.length) {
      const firstDate = detectorOhlc.dates[0];
      const lastDate = detectorOhlc.dates[detectorOhlc.dates.length - 1];
      for (const lv of srLevelResults) {
        // Main-lines mode colours by side of the last close: support green, resistance red.
        const s = chart.addSeries(LineSeries, {
          color: lv.side === "support" ? "#26a69a" : lv.side === "resistance" ? "#ef5350" : "#60a5fa",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          title: "",
          crosshairMarkerVisible: false,
          lastValueVisible: true,
          priceLineVisible: false,
          autoscaleInfoProvider: () => null,
        });
        s.setData([
          { time: firstDate as Time, value: lv.price },
          { time: lastDate as Time, value: lv.price },
        ]);
        indicatorSeriesRef.current.push(s);
      }
    }

    // ── Fibonacci retracement levels ──
    if (activeIndicators.fibLevels && detectorOhlc && fibLevelResults.length) {
      const firstDate = detectorOhlc.dates[0];
      const lastDate = detectorOhlc.dates[detectorOhlc.dates.length - 1];
      const FIB_COLORS: Record<string, string> = {
        "0": "#94a3b8", "0.236": "#22c55e", "0.382": "#84cc16",
        "0.5": "#eab308", "0.618": "#f59e0b", "0.786": "#f97316", "1": "#94a3b8",
        "1.272": "#c084fc", "1.618": "#a855f7", "2.618": "#7c3aed",
      };
      for (const f of fibLevelResults) {
        const s = chart.addSeries(LineSeries, {
          color: FIB_COLORS[String(f.ratio)] || "#eab308",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          title: "",
          crosshairMarkerVisible: false,
          lastValueVisible: true,
          priceLineVisible: false,
          autoscaleInfoProvider: () => null,
        });
        s.setData([
          { time: firstDate as Time, value: f.price },
          { time: lastDate as Time, value: f.price },
        ]);
        indicatorSeriesRef.current.push(s);
      }
    }

    // ── Chart patterns (Pattern Recognition) ──
    // Index into the SAME (possibly weekly/monthly-resampled) bars detection ran
    // on — their dates are real trading days, so they plot on the daily chart.
    if (patternResults.patterns.length && patternResults.bars.length) {
      const timeAt = (idx: number) => patternResults.bars[idx]?.time;
      for (const pat of patternResults.patterns) {
        const color = pat.direction > 0 ? "#26a69a" : pat.direction < 0 ? "#ef5350" : "#3b82f6";
        let labelSeries: ISeriesApi<any> | null = null;
        for (const ln of pat.lines) {
          const data = ln.points
            .map((p) => ({ time: timeAt(p.idx) as Time, value: p.price }))
            .filter((d) => d.time != null)
            .sort((a, b) => String(a.time).localeCompare(String(b.time)));
          if (data.length < 2) continue;
          const s = chart.addSeries(LineSeries, {
            color,
            lineWidth: 2,
            lineStyle: ln.dashed ? LineStyle.Dashed : LineStyle.Solid,
            title: "",
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            pointMarkersVisible: true,
            pointMarkersRadius: 3,
            autoscaleInfoProvider: () => null,
          });
          s.setData(data);
          indicatorSeriesRef.current.push(s);
          if (!labelSeries) labelSeries = s;
        }
        if (labelSeries) {
          const endTime = timeAt(pat.endIdx);
          if (endTime) {
            try {
              createSeriesMarkers(labelSeries, [{
                time: endTime as Time,
                position: pat.direction < 0 ? "aboveBar" : "belowBar",
                color,
                shape: pat.direction > 0 ? "arrowUp" : pat.direction < 0 ? "arrowDown" : "circle",
                text: pat.label,
              }] as SeriesMarker<Time>[]);
            } catch {}
          }
        }
      }
    }

    // ── Recent break markers (main-lines mode) ──
    // One invisible carrier series holds every ▲/▼ marker at its break bar.
    if (keyBreakMarkers.length) {
      const firstByTime = new Map<string, number>();
      for (const m of keyBreakMarkers) if (!firstByTime.has(m.time)) firstByTime.set(m.time, m.value);
      const carrier = chart.addSeries(LineSeries, {
        lineVisible: false,
        title: "",
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false,
        autoscaleInfoProvider: () => null,
      } as any);
      carrier.setData([...firstByTime.entries()].map(([time, value]) => ({ time: time as Time, value })));
      indicatorSeriesRef.current.push(carrier);
      try {
        createSeriesMarkers(carrier, keyBreakMarkers.map((m) => ({
          time: m.time as Time,
          position: m.up ? "belowBar" : "aboveBar",
          color: m.up ? "#26a69a" : "#ef5350",
          shape: m.up ? "arrowUp" : "arrowDown",
          text: m.text,
        })) as SeriesMarker<Time>[]);
      } catch {}
    }

    // ── Clean up previous primitives (quarter shading + vertical lines) ──
    // Detach quarter shading primitive
    if (quarterShadingCleanupRef.current) {
      quarterShadingCleanupRef.current();
      quarterShadingCleanupRef.current = null;
    }
    if (regimeShadingCleanupRef.current) {
      regimeShadingCleanupRef.current();
      regimeShadingCleanupRef.current = null;
    }
    // Detach vertical line primitives
    for (const prim of vertLinePrimitivesRef.current) {
      try {
        for (const s of seriesMapRef.current.values()) {
          try { s.detachPrimitive(prim); } catch {}
        }
        for (const s of indicatorSeriesRef.current) {
          try { s.detachPrimitive(prim); } catch {}
        }
      } catch {}
    }
    vertLinePrimitivesRef.current = [];
    if (markersPluginRef.current) {
      try { markersPluginRef.current.detach(); } catch {}
      markersPluginRef.current = null;
    }

    // Get first series for attaching primitives
    const firstSeries = seriesMapRef.current.values().next().value;

    // ── Quarter shading via canvas primitive ──
    if (showQuarterShading && firstSeries && containerRef.current) {
      quarterShadingCleanupRef.current = attachQuarterShading(
        chart,
        containerRef.current,
        firstSeries,
        () => spacerAxisRef.current,
      );
    }

    // ── Macro regime bands (behind the series, like quarter shading) ──
    if (regimeBands?.length && firstSeries) {
      regimeShadingCleanupRef.current = attachRegimeShading(firstSeries, regimeBands, () => spacerAxisRef.current);
    }

    // ── Earnings & Ex-Div & Macro vertical lines ──
    {
      const lineEntries: { time: string; color: string; label?: string; note?: boolean }[] = [];
      for (const d of earningsDates) {
        lineEntries.push({ time: d, color: "#f59e0b", label: "E" });
      }
      for (const d of exDivDates) {
        lineEntries.push({ time: d, color: "#8b5cf6", label: "D" });
      }
      for (const e of macroEventLines) {
        lineEntries.push(e);
      }
      for (const e of fyBoundaryLines) {
        lineEntries.push(e);
      }
      if (heldFrom) lineEntries.push({ time: heldFrom, color: "#94a3b8", label: "estimates held from here", note: true });
      // Fractal "as-of" anchor marker — shows the point in time the lines are drawn at.
      if (activeIndicators.fractalLines?.anchorDate) {
        lineEntries.push({
          time: activeIndicators.fractalLines.anchorDate,
          color: "rgba(148, 163, 184, 0.7)",
          label: "⚓",
        });
      }

      if (lineEntries.length > 0 && firstSeries) {
        const primitive = new VerticalLinePrimitive(lineEntries);
        try {
          firstSeries.attachPrimitive(primitive);
          vertLinePrimitivesRef.current.push(primitive);
        } catch (e) {
          console.warn("Failed to attach vertical line primitive:", e);
        }
      }
    }

    // Only fitContent when underlying series data actually changes (new ticker,
    // new metric, data refresh), NOT when indicators/markers/transforms toggle.
    // This prevents the scroll "bounce-back" where the user pans the chart and
    // it snaps back to full range on the next render.
    const dataFingerprint = paneSeries.map(s => `${s.id}:${s.data.length}:${s.visible}:${(s as any).freq ?? ""}`).join("|") + `|ohlc:${paneOhlcData?.length ?? 0}|transform:${dataTransform}|win:${zScoreWindow}|pfreq:${paneFreq}`;
    if (dataFingerprint !== prevDataFingerprintRef.current) {
      prevDataFingerprintRef.current = dataFingerprint;
      // Fit to this pane's REAL data extent rather than chart.fitContent(), which
      // would zoom out to the full spacer axis. This keeps a single pane framed on
      // its own data; multi-pane alignment is handled by ChartArea's coordinated
      // sync, which copies the reference pane's range onto the shared time axis.
      try {
        const realTimes: string[] = [];
        for (const s of transformedPaneSeries) {
          if (s.visible && s.data.length) {
            realTimes.push(s.data[0].time, s.data[s.data.length - 1].time);
          }
        }
        if (paneOhlcData?.length) {
          realTimes.push(paneOhlcData[0].time, paneOhlcData[paneOhlcData.length - 1].time);
        }
        if (spacerSeriesRef.current && realTimes.length) {
          realTimes.sort();
          chart.timeScale().setVisibleRange({
            from: realTimes[0] as Time,
            to: realTimes[realTimes.length - 1] as Time,
          });
        } else {
          chart.timeScale().fitContent();
        }
      } catch {
        try { chart.timeScale().fitContent(); } catch {}
      }
    }

    // Re-apply the toolbar "Labels" / "Px line" toggle state to every series we
    // just (re)built. Indicator series are cleared and recreated on EVERY run of
    // this effect — including runs triggered by panning/crosshair moves (a
    // click-drag fires subscribeCrosshairMove, which re-renders ChartArea and
    // feeds fresh-reference props like srLevelResults/detectorOhlc back in here).
    // The dedicated toggle effect below only re-runs when the toggle itself
    // changes, so without re-applying here, freshly-recreated series would
    // resurrect hidden labels/price lines after a drag. Passing the price-line
    // flag as a real boolean forces it onto ALL lines (indicators included).
    {
      const labelsOn = labelsOnFor((chartConfig as { axisLabels?: LabelsMode }).axisLabels, paneHoveredRef.current);
      const pxLinesOn = labelsOnFor((chartConfig as { priceLines?: LabelsMode }).priceLines, paneHoveredRef.current);
      for (const [key, s] of seriesMapRef.current) {
        if (key.endsWith(":markers")) continue;
        setSeriesAxisLabels(s, labelsOn, pxLinesOn);
      }
      // Indicator series honor per-instance overrides (labels/px-line hidden
      // for ONE instance while the pane's toggles stay on — see chromeOverrides).
      const chrome = chromeOverrides(activeIndicators);
      for (const s of indicatorSeriesRef.current) {
        const o = seriesChromeOverride(s, chrome);
        setSeriesAxisLabels(s, labelsOn && !o?.labelsOff, pxLinesOn && !o?.priceLineOff);
      }
      for (const s of formingSeriesRef.current) setSeriesAxisLabels(s, labelsOn, false);
    }

    // Notify parent about current series map for crosshair sync
    onSeriesMapUpdate?.(paneId, seriesMapRef.current);
    if (onDrawnLines) {
      onDrawnLines("price", indicatorSeriesRef.current.map((s) => ({
        key: (s as { __indTag?: string }).__indTag ?? "",
        label: String((s.options() as { title?: string }).title ?? ""),
        data: seriesPoints(s),
      })));
    }
  }, [paneSeries, freqPaneSeries, ohlcData, freqOhlcData, formingCandle, paneFreq, seriesFreqEff, activeTicker, compare, chartConfig, activeIndicators, alertOverlayRev, engineRev, chartReady, earningsDates, exDivDates, macroEventLines, fyBoundaryLines, heldFrom, dataTransform, zScoreWindow, showQuarterShading, regimeBands, colorByData, IC, IC_W, IC_S, IC_O, IC_G, detectorOhlc, autoTrendlineResults, tvAnchorIdx, tvAnchorDate, srLevelResults, fibLevelResults, patternResults, patternBars, keyBreakMarkers, keyLinesOnly]);

  // Toolbar "Labels" toggle: hide/show the right-axis last-value badges +
  // price lines on every series in this pane. Runs AFTER the render effect
  // above (definition order) so freshly recreated series get the state too.
  // Marker-carrier series (":markers" keys) are permanently badge-less — skip
  // them so re-showing doesn't surface badges that never existed.
  // "hover" mode: labels / price lines only while the pointer is over THIS
  // pane (sub-charts sit inside the same root, so they follow).
  const axisLabelsOn = labelsOnFor((chartConfig as { axisLabels?: LabelsMode }).axisLabels, paneHovered);
  const priceLinesOn = labelsOnFor((chartConfig as { priceLines?: LabelsMode }).priceLines, paneHovered);
  useEffect(() => {
    if (!chartReady) return;
    for (const [key, s] of seriesMapRef.current) {
      if (key.endsWith(":markers")) continue;
      setSeriesAxisLabels(s, axisLabelsOn, priceLinesOn);
    }
    // Per-instance overrides survive the global toggle round-trip (see the
    // matching loop in the render effect above).
    const chrome = chromeOverrides(activeIndicators);
    for (const s of indicatorSeriesRef.current) {
      const o = seriesChromeOverride(s, chrome);
      setSeriesAxisLabels(s, axisLabelsOn && !o?.labelsOff, priceLinesOn && !o?.priceLineOff);
    }
    for (const s of formingSeriesRef.current) setSeriesAxisLabels(s, axisLabelsOn, false);
  }, [axisLabelsOn, priceLinesOn, chartReady, paneSeries, ohlcData, activeIndicators, chartConfig, dataTransform, IC, IC_W, IC_S, IC_O, IC_G, colorByData]);

  // ── Seed persistence: clear any previously-applied seed series when the ticker changes ──
  // Seed series are tagged with ids beginning "sr-seed-" / "tl-seed-"; everything else
  // (user-drawn lines) is preserved.
  useEffect(() => {
    const chart = chartRef.current;
    if (chart) {
      const kept: Drawing[] = [];
      for (const d of drawingsRef.current) {
        const id = d.id || "";
        if (id.startsWith("sr-seed-") || id.startsWith("tl-seed-")) {
          if (d.seriesRef) {
            try { chart.removeSeries(d.seriesRef); } catch {}
          }
        } else {
          kept.push(d);
        }
      }
      drawingsRef.current = kept;
    }
    appliedSeedsRef.current = new Set();
  }, [activeTicker]);

  // ── Seed persistence: when another tab/page writes seeds and dispatches
  // "reit-viz-seeds-restored", drop already-applied seed series and re-run the
  // restore effects (via the nonce) so the new seeds get drawn. ──
  useEffect(() => {
    const handleSeedsRestored = () => {
      const chart = chartRef.current;
      if (chart) {
        const kept: Drawing[] = [];
        for (const d of drawingsRef.current) {
          const id = d.id || "";
          if (id.startsWith("sr-seed-") || id.startsWith("tl-seed-")) {
            if (d.seriesRef) {
              try { chart.removeSeries(d.seriesRef); } catch {}
            }
          } else {
            kept.push(d);
          }
        }
        drawingsRef.current = kept;
      }
      appliedSeedsRef.current = new Set();
      setSeedRestoreNonce((n) => n + 1);
    };
    window.addEventListener("reit-viz-seeds-restored", handleSeedsRestored);
    return () => window.removeEventListener("reit-viz-seeds-restored", handleSeedsRestored);
  }, []);

  // Hour marks on the time axis in intraday mode. Hourly axes carry years of
  // bars (~7/day), far more than one bar per pixel — the default minBarSpacing
  // of 1 would cap the visible window at ~chart-width bars, silently clamping
  // 5Y/Max to the last few months.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    // D12: drop any saved crosshair position before batch-updating series. LWC re-runs a
    // crosshair hit-test inside every setData; with a position saved that hit-test styles
    // sibling pane views whose rows were already re-indexed by the data layer but not yet
    // re-set, throwing "Value is null" and aborting the fan-out (every later draw throws).
    // No position → no hit-test; the next mouse move restores the crosshair.
    try { chart.clearCrosshairPosition(); } catch {}
    try {
      chart.applyOptions({
        timeScale: { timeVisible: intraday, secondsVisible: false, minBarSpacing: intraday ? 0.05 : dailyMinBarSpacing },
      });
    } catch {}
  }, [intraday, chartReady]);

  // Hourly bars are moments: the axis and the crosshair show them in the chosen
  // time zone (docs/time-zone-plan.md). Any other bar is a date.
  const tv = useTimeView();
  useEffect(() => {
    const chart = chartRef.current;
    if (chart && chartReady && intraday) applyHourlyTimeLabels(chart, tv);
  }, [intraday, chartReady, tv]);

  // ── Restore persisted trendline seeds for the active ticker ──
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady || !activeTicker || intraday) return;
    // D12: drop any saved crosshair position before batch-updating series. LWC re-runs a
    // crosshair hit-test inside every setData; with a position saved that hit-test styles
    // sibling pane views whose rows were already re-indexed by the data layer but not yet
    // re-set, throwing "Value is null" and aborting the fan-out (every later draw throws).
    // No position → no hit-test; the next mouse move restores the crosshair.
    try { chart.clearCrosshairPosition(); } catch {}
    // Collect the metrics rendered in this pane so each seed lands on a matching pane.
    const paneMetrics = new Set<string>();
    for (const s of paneSeries) {
      if (s?.metric) paneMetrics.add(String(s.metric));
    }
    if (paneMetrics.size === 0) return;

    const SEEDS_KEY = "reit-viz-trendline-seeds-v1";
    const PERSIST_KEY = "reit-viz-trendline-persistent-v1";
    const MAX_AGE_MS = 1440 * 60 * 1000;
    const now = Date.now();
    const isFresh = (x: any) => !x || typeof x.createdAt !== "number" || now - x.createdAt <= MAX_AGE_MS;

    let seedsStore: Record<string, any[]> = {};
    let persistStore: Record<string, any[]> = {};
    try { seedsStore = JSON.parse(localStorage.getItem(SEEDS_KEY) || "{}"); } catch {}
    try { persistStore = JSON.parse(localStorage.getItem(PERSIST_KEY) || "{}"); } catch {}

    // Prune expired persistent entries.
    let pruned = false;
    for (const key of Object.keys(persistStore)) {
      const arr = Array.isArray(persistStore[key]) ? persistStore[key] : [];
      const fresh = arr.filter(isFresh);
      if (fresh.length !== arr.length) { persistStore[key] = fresh; pruned = true; }
      if (fresh.length === 0) delete persistStore[key];
    }
    if (pruned) { try { localStorage.setItem(PERSIST_KEY, JSON.stringify(persistStore)); } catch {} }

    const upper = activeTicker.toUpperCase();
    const seedList = Array.isArray(seedsStore[upper]) ? seedsStore[upper] : [];
    const persistList = Array.isArray(persistStore[upper]) ? persistStore[upper] : [];
    const visibleSeeds = seedList.filter((x: any) => !x?.hidden && isFresh(x));
    const visiblePersist = persistList.filter((x: any) => !x?.hidden && isFresh(x));
    const sig = (x: any) =>
      `tl|${x.kind}|${x.date1}|${x.price1}|${x.date2}|${x.price2}|${x.broken ? 1 : 0}|${x.futureBars}|${x.metric || "close"}`;
    const persistToApply = visiblePersist.filter((x: any) => !appliedSeedsRef.current.has(sig(x)));

    const seen = new Set<string>();
    const merged: any[] = [];
    for (const x of visibleSeeds) {
      const s = sig(x);
      if (!seen.has(s)) { seen.add(s); merged.push(x); }
    }
    for (const x of persistToApply) {
      const s = sig(x);
      if (!seen.has(s)) { seen.add(s); merged.push(x); }
    }
    if (merged.length === 0) return;

    // Only apply seeds whose metric matches a series shown in this pane.
    const matching: any[] = [];
    const waiting: any[] = [];
    const panePair = panePairOf(paneSeries);
    for (const x of merged) {
      if (seedFitsPane(x, paneMetrics, panePair)) matching.push(x); else waiting.push(x);
    }
    if (matching.length === 0) {
      if (waiting.length > 0) {
        console.log(
          `[ChartPane] ${waiting.length} trendline seed(s) waiting for a matching pane (metrics: ${[...new Set(waiting.map((x) => x?.metric || "close"))].join(", ")}).`
        );
      }
      return;
    }

    // Build the sorted set of available bar times across ohlc + line series.
    const times: string[] = [];
    if (ohlcData && Array.isArray(ohlcData)) {
      for (const bar of ohlcData) if (bar && typeof bar.time === "string") times.push(bar.time);
    }
    for (const s of paneSeries) {
      if (s?.data) for (const pt of s.data) if (typeof pt.time === "string") times.push(pt.time);
    }
    const allTimes = [...new Set(times)].sort();
    if (allTimes.length < 2) return;
    const lastTime = allTimes[allTimes.length - 1];

    let applied = 0;
    for (const seed of matching) {
      try {
        const fb = Math.max(0, Math.min(500, parseInt(seed.futureBars) || 60));
        const startDate = seed.date1;
        const startPrice = Number(seed.price1);
        if (!startDate || !Number.isFinite(startPrice)) continue;

        const idxOf = (date: string): number => {
          let idx = allTimes.indexOf(date);
          if (idx < 0) for (let i = 0; i < allTimes.length; i++) { if (allTimes[i] >= date) { idx = i; break; } }
          return idx;
        };
        let startIdx = idxOf(startDate);
        if (startIdx < 0) startIdx = 0;

        // Per-bar slope: /levels sends it; the in-Charts seeder (SeededOverlaysManager)
        // and the backtest hand-off only carry the two anchor points, so derive it.
        let slope = Number(seed.slope);
        if (!Number.isFinite(slope)) {
          const endPrice = Number(seed.price2);
          const endIdx = seed.date2 ? idxOf(String(seed.date2)) : -1;
          if (Number.isFinite(endPrice) && endIdx > startIdx) slope = (endPrice - startPrice) / (endIdx - startIdx);
        }
        if (!Number.isFinite(slope)) continue;

        const linePts: { time: string; value: number }[] = [];
        for (let i = startIdx; i < allTimes.length; i++) {
          const v = startPrice + slope * (i - startIdx);
          if (Number.isFinite(v) && v > 0) linePts.push({ time: allTimes[i], value: v });
        }

        const futureTimes = fb > 0 ? generateFutureBars(lastTime, fb) : [];
        const futurePts: { time: string; value: number }[] = [];
        for (let i = 0; i < futureTimes.length; i++) {
          const idxFromStart = allTimes.length - 1 + i + 1 - startIdx;
          const v = startPrice + slope * idxFromStart;
          if (Number.isFinite(v) && v > 0) futurePts.push({ time: futureTimes[i], value: v });
        }

        const isResistance = seed.kind === "resistance";
        const mainColor = isResistance ? "#ef4444" : "#22c55e";
        const futureColor = isResistance ? "#fca5a5" : "#86efac";
        const mainStyle = seed.broken ? LineStyle.Dashed : LineStyle.Solid;

        if (linePts.length >= 2) {
          const ls = chart.addSeries(LineSeries, {
            color: mainColor,
            lineWidth: 2,
            lineStyle: mainStyle,
            priceLineVisible: false,
            lastValueVisible: false,
            title: "",
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          ls.setData(linePts as any);
          drawingsRef.current.push({
            id: `tl-seed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: "trendline",
            color: mainColor,
            points: [
              { time: allTimes[startIdx], price: startPrice },
              { time: allTimes[allTimes.length - 1], price: startPrice + slope * (allTimes.length - 1 - startIdx) },
            ],
            seriesRef: ls,
          });
        }

        if (futurePts.length > 0) {
          const segPts: { time: string; value: number }[] = [];
          if (linePts.length > 0) segPts.push(linePts[linePts.length - 1]);
          segPts.push(...futurePts);
          const fs = chart.addSeries(LineSeries, {
            color: futureColor,
            lineWidth: 2,
            lineStyle: LineStyle.Dotted,
            priceLineVisible: false,
            lastValueVisible: false,
            title: "",
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          fs.setData(segPts as any);
          drawingsRef.current.push({
            id: `tl-seed-fut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: "trendline",
            color: futureColor,
            points: segPts.map((p) => ({ time: String(p.time), price: p.value })),
            seriesRef: fs,
          });
        }
        applied++;
      } catch (e) {
        console.warn("[ChartPane] failed to apply trendline seed", e);
      }
    }

    for (const seed of matching) appliedSeedsRef.current.add(sig(seed));

    if (applied > 0) {
      try {
        // Consume one-shot seeds (the persistent copy is retained).
        if (visibleSeeds.length > 0) {
          const appliedSigs = new Set(matching.map(sig));
          const remaining = seedList.filter((x: any) => !appliedSigs.has(sig(x)));
          if (remaining.length === 0) delete seedsStore[upper]; else seedsStore[upper] = remaining;
          localStorage.setItem(SEEDS_KEY, JSON.stringify(seedsStore));
        }
        console.log(`[ChartPane] Applied ${applied} trendline seed(s) for ${upper} (persistent retained).`);
        onDrawingAdded?.();
      } catch {}
    }
  }, [activeTicker, chartReady, ohlcData, paneSeries, seedRestoreNonce]);

  // ── Restore persisted support/resistance level seeds for the active ticker ──
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady || !activeTicker || intraday) return;
    // D12: drop any saved crosshair position before batch-updating series. LWC re-runs a
    // crosshair hit-test inside every setData; with a position saved that hit-test styles
    // sibling pane views whose rows were already re-indexed by the data layer but not yet
    // re-set, throwing "Value is null" and aborting the fan-out (every later draw throws).
    // No position → no hit-test; the next mouse move restores the crosshair.
    try { chart.clearCrosshairPosition(); } catch {}
    // S/R levels only apply to close/ratio panes.
    if (!paneSeries.some((s) => s?.metric === "close" || s?.metric === "ratio")) return;

    const SEEDS_KEY = "reit-viz-srlevel-seeds-v1";
    const PERSIST_KEY = "reit-viz-srlevel-persistent-v1";
    const MAX_AGE_MS = 1440 * 60 * 1000;
    const now = Date.now();
    const isFresh = (x: any) => !x || typeof x.createdAt !== "number" || now - x.createdAt <= MAX_AGE_MS;

    let seedsStore: Record<string, any[]> = {};
    let persistStore: Record<string, any[]> = {};
    try { seedsStore = JSON.parse(localStorage.getItem(SEEDS_KEY) || "{}"); } catch {}
    try { persistStore = JSON.parse(localStorage.getItem(PERSIST_KEY) || "{}"); } catch {}

    let pruned = false;
    for (const key of Object.keys(persistStore)) {
      const arr = Array.isArray(persistStore[key]) ? persistStore[key] : [];
      const fresh = arr.filter(isFresh);
      if (fresh.length !== arr.length) { persistStore[key] = fresh; pruned = true; }
      if (fresh.length === 0) delete persistStore[key];
    }
    if (pruned) { try { localStorage.setItem(PERSIST_KEY, JSON.stringify(persistStore)); } catch {} }

    const upper = activeTicker.toUpperCase();
    const seedList = Array.isArray(seedsStore[upper]) ? seedsStore[upper] : [];
    const persistList = Array.isArray(persistStore[upper]) ? persistStore[upper] : [];
    const visibleSeeds = seedList.filter((x: any) => !x?.hidden && isFresh(x));
    const visiblePersist = persistList.filter((x: any) => !x?.hidden && isFresh(x));
    const sig = (x: any) =>
      `sr|${x.type}|${x.price}|${x.price2 ?? ""}|${x.maType ?? ""}|${x.maPeriod ?? ""}|${x.fibLevel ?? ""}|${x.futureBars}`;
    const persistToApply = visiblePersist.filter((x: any) => !appliedSeedsRef.current.has(sig(x)));

    const seen = new Set<string>();
    const merged: any[] = [];
    for (const x of visibleSeeds) {
      const s = sig(x);
      if (!seen.has(s)) { seen.add(s); merged.push(x); }
    }
    for (const x of persistToApply) {
      const s = sig(x);
      if (!seen.has(s)) { seen.add(s); merged.push(x); }
    }
    if (merged.length === 0) return;
    // Only the seeds for what this pane shows (lib/seedPane): a pair's levels
    // are in ratio units and share the first leg's slot with that ticker's own
    // price levels — without this they landed on each other's charts.
    {
      const metrics = new Set(paneSeries.map((s) => String(s?.metric ?? "")).filter(Boolean));
      const panePair = panePairOf(paneSeries);
      const fit = merged.filter((x) => seedFitsPane(x, metrics, panePair));
      if (fit.length === 0) return;
      merged.length = 0;
      merged.push(...fit);
    }

    // Build aligned time/value arrays for the close (or ratio) series.
    const seriesTimes: string[] = [];
    const seriesValues: number[] = [];
    if (ohlcData && Array.isArray(ohlcData)) {
      for (const bar of ohlcData) {
        if (bar && typeof bar.time === "string" && Number.isFinite(bar.close)) {
          seriesTimes.push(bar.time); seriesValues.push(bar.close);
        }
      }
    }
    if (seriesTimes.length < 2) {
      for (const s of paneSeries) {
        if (s?.data) {
          for (const pt of s.data) {
            if (typeof pt.time === "string" && Number.isFinite(pt.value)) {
              seriesTimes.push(pt.time); seriesValues.push(pt.value);
            }
          }
          if (seriesTimes.length >= 2) break;
        }
      }
    }
    if (seriesTimes.length < 2) return;
    const lastTime = seriesTimes[seriesTimes.length - 1];
    const firstTime = seriesTimes[0];

    let applied = 0;
    for (const seed of merged) {
      try {
        const fb = Math.max(0, Math.min(500, parseInt(seed.futureBars) || 60));
        const price = Number(seed.price);
        if (!Number.isFinite(price)) continue;
        const isAbove = price > (seriesValues[seriesValues.length - 1] ?? price);
        const mainColor = isAbove ? "#ef4444" : "#22c55e";
        const futureColor = isAbove ? "#fca5a5" : "#86efac";

        if (seed.type === "horizontal" || seed.type === "fib") {
          const linePts = [
            { time: firstTime, value: price },
            { time: lastTime, value: price },
          ];
          const style = seed.type === "fib" ? LineStyle.Dashed : LineStyle.Solid;
          const ls = chart.addSeries(LineSeries, {
            color: mainColor,
            lineWidth: 2,
            lineStyle: style,
            priceLineVisible: false,
            lastValueVisible: false,
            title: "",
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          ls.setData(linePts as any);
          drawingsRef.current.push({
            id: `sr-seed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: "trendline",
            color: mainColor,
            points: [
              { time: firstTime, price },
              { time: lastTime, price },
            ],
            seriesRef: ls,
          });

          if (fb > 0) {
            const futureTimes = generateFutureBars(lastTime, fb);
            if (futureTimes.length > 0) {
              const segPts = [
                { time: lastTime, value: price },
                ...futureTimes.map((t) => ({ time: t, value: price })),
              ];
              const fs = chart.addSeries(LineSeries, {
                color: futureColor,
                lineWidth: 2,
                lineStyle: LineStyle.Dotted,
                priceLineVisible: false,
                lastValueVisible: false,
                title: "",
                crosshairMarkerVisible: false,
                autoscaleInfoProvider: () => null,
              });
              fs.setData(segPts as any);
              drawingsRef.current.push({
                id: `sr-seed-fut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                type: "trendline",
                color: futureColor,
                points: segPts.map((p) => ({ time: String(p.time), price: p.value })),
                seriesRef: fs,
              });
            }
          }
          applied++;
        } else if (seed.type === "gapzone" && Number.isFinite(Number(seed.price2))) {
          // Unfilled price gap: shaded band between the fill level (solid edge)
          // and the far edge of the gap (dashed), extended futureBars ahead.
          // Colored by gap direction: up-gaps green (support below), down-gaps red.
          const price2 = Number(seed.price2);
          const dirUp = seed.direction !== "down";
          const zoneColor = dirUp ? "#22c55e" : "#ef4444";
          const zoneFill = dirUp ? "rgba(34, 197, 94, 0.22)" : "rgba(239, 68, 68, 0.22)";
          // Start the band at the gap date when it's inside the series range.
          const startIdx = typeof seed.gapDate === "string" ? seriesTimes.indexOf(seed.gapDate) : -1;
          const bandTimes = seriesTimes.slice(Math.max(0, startIdx));
          const futureTimes = fb > 0 ? generateFutureBars(lastTime, fb) : [];
          const allTimes = [...bandTimes, ...futureTimes];
          if (allTimes.length >= 2) {
            const mkLine = (level: number, style: LineStyle) => {
              const s = chart.addSeries(LineSeries, {
                color: zoneColor,
                lineWidth: style === LineStyle.Solid ? 2 : 1,
                lineStyle: style,
                priceLineVisible: false,
                lastValueVisible: false,
                title: "",
                crosshairMarkerVisible: false,
                autoscaleInfoProvider: () => null,
              });
              s.setData(allTimes.map((t) => ({ time: t, value: level })) as any);
              drawingsRef.current.push({
                id: `sr-seed-gap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                type: "trendline",
                color: zoneColor,
                points: [
                  { time: allTimes[0], price: level },
                  { time: allTimes[allTimes.length - 1], price: level },
                ],
                seriesRef: s,
              });
              return s;
            };
            const fillLine = mkLine(price, LineStyle.Solid);
            mkLine(price2, LineStyle.Dashed);
            // Shade between the two edges (per-bar points so the fill survives
            // edges scrolling off-screen, same approach as the Ichimoku kumo).
            const top = Math.max(price, price2);
            const bottom = Math.min(price, price2);
            const topPts = allTimes.map((t) => ({ time: t, value: top })) as unknown as CloudPoint[];
            const botPts = allTimes.map((t) => ({ time: t, value: bottom })) as unknown as CloudPoint[];
            const band = new IchimokuCloudPrimitive(topPts, botPts, { up: zoneFill, down: zoneFill });
            (fillLine as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(band);
            applied++;
          }
        } else if (seed.type === "ma" && seed.maType && seed.maPeriod && seriesValues.length >= seed.maPeriod) {
          // Build time-keyed data points and run the matching MA from the indicators lib.
          const maInput: { time: string; value: number }[] = [];
          for (let i = 0; i < seriesTimes.length; i++) {
            maInput.push({ time: seriesTimes[i], value: seriesValues[i] });
          }
          const maType = String(seed.maType).toUpperCase();
          const maData =
            maType === "EMA" ? computeEMA(maInput, seed.maPeriod)
            : maType === "HMA" ? computeHMA(maInput, seed.maPeriod)
            : computeSMA(maInput, seed.maPeriod);
          const maPts = maData.filter((p) => Number.isFinite(p.value));
          if (maPts.length >= 2) {
            const ls = chart.addSeries(LineSeries, {
              color: mainColor,
              lineWidth: 2,
              priceLineVisible: false,
              lastValueVisible: false,
              title: "",
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            });
            ls.setData(maPts as any);
            drawingsRef.current.push({
              id: `sr-seed-ma-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: "trendline",
              color: mainColor,
              points: [
                { time: maPts[0].time, price: maPts[0].value },
                { time: maPts[maPts.length - 1].time, price: maPts[maPts.length - 1].value },
              ],
              seriesRef: ls,
            });
            applied++;
          }
        }
      } catch (e) {
        console.warn("[ChartPane] failed to apply S/R level seed", e);
      }
    }

    for (const seed of merged) appliedSeedsRef.current.add(sig(seed));

    if (applied > 0) {
      try {
        if (visibleSeeds.length > 0) {
          // Consume only what was applied; seeds for another pane stay queued.
          const appliedSigs = new Set(merged.map(sig));
          const remaining = seedList.filter((x: any) => !appliedSigs.has(sig(x)));
          if (remaining.length === 0) delete seedsStore[upper]; else seedsStore[upper] = remaining;
          localStorage.setItem(SEEDS_KEY, JSON.stringify(seedsStore));
        }
        console.log(`[ChartPane] Applied ${applied} S/R level seed(s) for ${upper} (persistent retained).`);
        onDrawingAdded?.();
      } catch {}
    }
  }, [activeTicker, chartReady, ohlcData, paneSeries, seedRestoreNonce]);

  // Time range — applied on button change AND re-applied when the pane's series
  // data arrives/changes (rangeDataKey). A pane restored before its series load
  // has an empty chart: setVisibleRange throws ("Value is null"), the fallback
  // is a no-op, and without the re-apply the pane stays stuck on a stale window
  // with the range buttons dead until something else reloads the series.
  // The spacer axis length is part of the key too: the global date axis loads
  // async, and when it lands the logical index space changes under the pane
  // (a weekly series' 864 own bars become positions on a ~4.8k-day axis). LWC
  // keeps the old logical window, which then sits past the data's end — the
  // pane shows a sliver or nothing until a range button is clicked.
  const rangeDataKey =
    paneSeries.map((s) => `${s.id}:${s.data.length}:${s.visible}`).join("|") +
    `|ohlc:${ohlcData?.length ?? 0}` +
    `|axis:${spacerTimes?.length ? spacerTimes.length : fullDates.length}`;
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    // "host": the host owns the visible range (Chart Wall applies one window
    // to every synced tile) — a per-pane fit here would flash between them.
    if (timeRange === "host") return;

    const now = new Date();
    let from: Date | null = null;
    switch (timeRange) {
      case "1M": from = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()); break;
      case "3M": from = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate()); break;
      case "6M": from = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate()); break;
      case "1Y": from = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()); break;
      case "2Y": from = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate()); break;
      case "3Y": from = new Date(now.getFullYear() - 3, now.getMonth(), now.getDate()); break;
      case "5Y": from = new Date(now.getFullYear() - 5, now.getMonth(), now.getDate()); break;
      case "10Y": from = new Date(now.getFullYear() - 10, now.getMonth(), now.getDate()); break;
      case "YTD": from = new Date(now.getFullYear(), 0, 1); break;
      default: from = null; // Max
    }

    if (intraday) {
      // Epoch-second axis in hourly mode
      try {
        if (from === null) {
          chart.timeScale().fitContent();
        } else {
          chart.timeScale().setVisibleRange({
            from: Math.floor(from.getTime() / 1000) as unknown as Time,
            to: Math.floor(now.getTime() / 1000) as unknown as Time,
          });
        }
      } catch {
        try { chart.timeScale().fitContent(); } catch {}
      }
      return;
    }

    // Daily axis: clamp the window to the pane's REAL data extent. The spacer
    // series spans the full global date axis, so Max via fitContent() would zoom
    // far past the pane's own data, and an unclamped window can sit entirely on
    // empty axis (blank pane).
    const realTimes: string[] = [];
    for (const s of paneSeries) {
      if (s.visible && s.data.length) {
        realTimes.push(String(s.data[0].time), String(s.data[s.data.length - 1].time));
      }
    }
    if (ohlcData?.length) {
      realTimes.push(String(ohlcData[0].time), String(ohlcData[ohlcData.length - 1].time));
    }
    // The bar still forming is drawn after the last finished one: keep it in the window.
    if (formingCandle) realTimes.push(String(formingCandle.bar.time));
    for (const s of freqPaneSeries) {
      const fp = (s as { forming?: FormingPoint }).forming;
      if (s.visible && fp) realTimes.push(fp.time);
    }
    if (!realTimes.length) {
      // Nothing loaded yet — rangeDataKey re-runs this effect once data lands.
      try { chart.timeScale().fitContent(); } catch {}
      return;
    }
    realTimes.sort();
    const first = realTimes[0];
    const last = realTimes[realTimes.length - 1];

    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    // Periods count back from the pane's LAST DATA DATE, not the wall clock:
    // a series that stopped updating a few weeks ago must still show a full
    // 3M/1Y of bars (from "today" 3M was just the last few weeks of data).
    if (from !== null && timeRange !== "YTD") {
      const lastD = new Date(`${last.slice(0, 10)}T00:00:00`);
      if (!Number.isNaN(lastD.getTime()) && lastD < now) from = new Date(from.getTime() - (now.getTime() - lastD.getTime()));
    }
    let fromStr = from === null ? first : fmt(from);
    let toStr = fmt(now);
    if (fromStr < first) fromStr = first;
    if (toStr > last) toStr = last;
    if (fromStr > toStr) fromStr = first;

    try {
      chart.timeScale().setVisibleRange({ from: fromStr as Time, to: toStr as Time });
    } catch {
      try { chart.timeScale().fitContent(); } catch {}
    }
  }, [timeRange, chartReady, intraday, rangeDataKey]);

  // Resize when container changes
  useEffect(() => {
    if (!chartRef.current || !containerRef.current) return;
    const resize = () => {
      // The deferred timeouts below can fire after unmount (fast page
      // navigation) — both refs may already be null.
      if (!containerRef.current || !chartRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        chartRef.current.applyOptions({ width, height });
      }
    };
    const t1 = setTimeout(resize, 0);
    const t2 = setTimeout(resize, 50);
    const t3 = setTimeout(resize, 200);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); };
  });

  // Determine which sub-indicator charts to show — one pane per instance
  // GROUP of each indicator (see lib/indicatorInstances.ts). Untouched legacy
  // state derives a single LEGACY_GROUP per indicator whose subKey is the bare
  // id ("rsi"), so saved heights/hidden/overlay-source keys keep matching.
  // Memoized: the instance arrays flow into SubIndicatorChart's effect deps —
  // fresh arrays every render would recreate every sub-chart.
  const subPaneDescs = useMemo(() => {
    type SubPaneDesc = { subKey: string; baseId: string; instances: IndicatorInstance[] };
    const descs: SubPaneDesc[] = [];
    const pushGroups = (baseId: string) => {
      for (const g of paneGroups(activeIndicators, baseId)) {
        descs.push({ subKey: subChartKeyFor(baseId, g.group), baseId, instances: g.instances });
      }
    };
    pushGroups("rsi");
    pushGroups("macd");
    if (activeIndicators.heikinAshi) descs.push({ subKey: "ha", baseId: "ha", instances: EMPTY_INSTANCES });
    pushGroups("atr");
    pushGroups("roc");
    pushGroups("stochastic");
    pushGroups("obv");
    // Registry-driven sub-pane indicators (see indicatorRegistry.ts).
    for (const def of PANE_INDICATORS) pushGroups(def.id);
    for (const sp of suppliedPanes ?? []) descs.push({ subKey: `ext:${sp.key}`, baseId: "", instances: EMPTY_INSTANCES });
    // User-chosen vertical order (header up/down arrows): listed keys first
    // in that order, unlisted keys keep their natural order after them. Base
    // panes only — ovl panes are interleaved AFTER sorting so they stay
    // glued to their source pane.
    const order = activeIndicators.subPaneOrder;
    if (order?.length) {
      const natural = descs.map((d) => d.subKey);
      descs.sort((a, b) => {
        const ia = order.indexOf(a.subKey);
        const ib = order.indexOf(b.subKey);
        const ra = ia < 0 ? order.length + natural.indexOf(a.subKey) : ia;
        const rb = ib < 0 ? order.length + natural.indexOf(b.subKey) : ib;
        return ra - rb;
      });
    }
    // Derived overlay panes (MACD/RSI/ROC/Autocorr ON another indicator) slot
    // in right after their source pane (source = the pane's subKey).
    const paneOverlayDefs = (activeIndicators.indicatorOverlays ?? []).filter((o) => PANE_OVERLAY_TYPES.has(o.type));
    if (paneOverlayDefs.length > 0) {
      const interleaved: SubPaneDesc[] = [];
      // Each overlay pane sits right under its source; chained overlays
      // (source "ovl:<id>") under THAT overlay pane, depth-capped.
      const pushOverlaysOf = (key: string, depth: number) => {
        if (depth > MAX_OVERLAY_DEPTH) return;
        for (const o of paneOverlayDefs) {
          if (o.source !== key) continue;
          interleaved.push({ subKey: `ovl:${o.id}`, baseId: "", instances: EMPTY_INSTANCES });
          pushOverlaysOf(`ovl:${o.id}`, depth + 1);
        }
      };
      for (const d of descs) {
        interleaved.push(d);
        pushOverlaysOf(d.subKey, 1);
      }
      return interleaved;
    }
    return descs;
  }, [activeIndicators, suppliedPanes]);
  // Temporarily hidden subplots unmount entirely (state stays enabled).
  const hiddenSet = new Set(activeIndicators.hiddenSubCharts ?? []);
  const visibleSubPanes = subPaneDescs.filter((d) => !hiddenSet.has(d.subKey));

  // Raw price OHLC bars for registry pane indicators (need real high/low); a pair's are the engine's ratio candles.
  const ohlcBars: OhlcBar[] = Array.isArray(ohlcData) ? indicatorCandles(ohlcData as OhlcBar[]) : EMPTY_OHLC;

  // Lookback-window hover entries routed to a SUB-chart instead of the main
  // price chart: autocorr on an RSI source windows over RSI values, so its
  // line belongs on the RSI sub-chart (falls back to autocorr's own sub-chart
  // when the RSI panel is off). Memoized — a fresh array every render would
  // recreate the sub-charts on every ChartPane render.
  const subLookback = useMemo(() => {
    const out: Record<string, LookbackEntry[]> = {};
    if (activeIndicators.showLookbackWindow === false) return out;
    const acDef = getIndicatorDef("autocorr");
    if (acDef) {
      // Per instance (RSI-sourced autocorr only); the W button's lookbackOff
      // hides just that instance's line.
      for (const inst of getInstances(activeIndicators, "autocorr")) {
        if (inst.lookbackOff) continue;
        const p = resolveParams(acDef, { enabled: true, params: inst.params }, (chartConfig as { frequency?: string }).frequency ?? "daily");
        if ((p.source ?? 0) === 0 || !(typeof p.window === "number" && p.window > 1)) continue;
        // Route to the first RSI pane (any group), else autocorr's own pane.
        const target =
          subPaneDescs.find((d) => d.baseId === "rsi")?.subKey ??
          subPaneDescs.find((d) => d.baseId === "autocorr")?.subKey ??
          "autocorr";
        const mult = chartBarsPerIndicatorBar((chartConfig as { frequency?: string }).frequency, inst.freq);
        (out[target] ??= []).push({
          bars: Math.round(p.window * mult),
          color: (IC as Record<string, string>).autocorr_line ?? "#e879f9",
          label: "AC",
        });
      }
    }
    // Mirror: every sub-pane indicator's window ALSO on its own sub-chart
    // (RSI 14 on the RSI pane). Same entries as the price pane — scaled by the
    // instance's compute frequency, per-instance W flags honoured.
    if (activeIndicators.lookbackMirror !== false) {
      const lbOpts: LookbackBuildOpts = {
        chartFreq: (chartConfig as { frequency?: string }).frequency,
        colors: IC as unknown as Record<string, string>,
      };
      for (const d of subPaneDescs) {
        if (d.subKey.startsWith("ovl:")) continue;
        for (const inst of d.instances) {
          const entries = lookbackEntriesForInstance(d.baseId, inst, lbOpts);
          if (entries.length) (out[d.subKey] ??= []).push(...entries);
        }
      }
    }
    // Derived overlay panes window over their SOURCE indicator's values, so
    // their lookback lines belong on the source sub-chart (e.g. autocorr-on-
    // RSI's trailing window renders on the RSI pane).
    for (const o of activeIndicators.indicatorOverlays ?? []) {
      if (!PANE_OVERLAY_TYPES.has(o.type) || o.lookbackOff) continue;
      const bars = isRegOverlayType(o.type) ? regOverlayLookbackBars(o) : o.type === "macd" ? (o.slow ?? 26) : o.period;
      if (!(bars > 1)) continue;
      // RSI sources may be resampled (weekly/monthly RSI on a daily chart) —
      // scale the window into chart bars like the registry autocorr does. The
      // source pane's frequency is its FIRST instance's (per-instance freq).
      const srcDesc = subPaneDescs.find((d) => d.subKey === o.source);
      const srcFreq = srcDesc?.baseId === "rsi" ? srcDesc.instances[0]?.freq : undefined;
      const mult = srcFreq === "weekly" || srcFreq === "monthly"
        ? chartBarsPerIndicatorBar((chartConfig as { frequency?: string }).frequency, srcFreq)
        : 1;
      const color = isRegOverlayType(o.type) ? ((IC as Record<string, string>)[regOverlayDef(o.type)?.colorKeys[0] ?? ""] ?? IC.roc)
        : o.type === "autocorr" ? ((IC as Record<string, string>).autocorr_line ?? "#e879f9")
        : o.type === "macd" ? IC.macd_line
        : o.type === "rsi" ? IC.rsi_line
        : o.type === "zscore" ? (IC.zscore_line ?? "#38bdf8")
        : o.type === "pctrank" ? (IC.pctrank_line ?? "#fbbf24")
        : IC.roc;
      (out[o.source] ??= []).push({
        bars: Math.round(bars * mult),
        color,
        label: o.type === "autocorr" ? "AC" : o.type === "zscore" ? "Z" : o.type === "pctrank" ? "PCTRANK" : o.type.toUpperCase(),
      });
    }
    return out;
  }, [activeIndicators, subPaneDescs, chartConfig, IC]);

  // Close data for sub-charts: use the first visible series data — from the
  // frequency view, so a weekly/monthly pane's RSI/MACD sub-charts compute on
  // the same bars the pane displays.
  const primaryForSub = freqPaneSeries.find((s: any) => s.visible && s.data.length > 0);
  const subCloseData = primaryForSub ? primaryForSub.data : [];
  // The stock's own candles under that line (the pane's, at the close series' frequency), when it is the stock's close
  // or a pair's price ratio (the engine's ratio candles).
  const subOwnCandles = useMemo(
    () => (primaryForSub && ((primaryForSub.metric === "close" && primaryForSub.ticker === activeTicker) || (closeRatioPair(primaryForSub) && isRatioCandles(freqOhlcData)))
      ? candlesUnder(subCloseData, freqOhlcData)
      : null),
    [primaryForSub, subCloseData, activeTicker, freqOhlcData],
  );
  const subBaseLabel = primaryForSub && primaryForSub.metric !== "close" ? ` (${primaryForSub.metric})` : "";

  // Shared per-frequency resample cache for every sub-pane instance: five
  // weekly indicators cost ONE weekly resample, computed lazily on first use.
  const freqSources = useMemo(
    () => makeFreqSourceCache(subCloseData as { time: string; value: number }[], ohlcBars),
    [subCloseData, ohlcBars],
  );

  // Source sub-charts publish their primary displayed series here; derived
  // overlay panes ("ovl:<id>") read it. The version bump re-renders so the
  // overlay pane picks up fresh data; the signature check stops ping-pong.
  const subPrimaryRef = useRef(new Map<string, PublishedSource>());
  const [, setSubPrimaryVer] = useState(0);
  const onDrawnLinesRef = useRef(onDrawnLines);
  onDrawnLinesRef.current = onDrawnLines;
  const handleSubPrimaryData = useCallback((t: string, data: PublishedSource) => {
    const prev = subPrimaryRef.current.get(t);
    if (prev && publishedSig(prev) === publishedSig(data)) return;
    subPrimaryRef.current.set(t, data);
    setSubPrimaryVer((v) => v + 1);
    onDrawnLinesRef.current?.(t, [{ key: "first", label: "", data: data.first }, ...data.lines]);
  }, []);

  return (
    <div
      className={`relative w-full h-full min-w-0 min-h-0 overflow-hidden border border-border/50 rounded flex flex-col ${
        isActive ? "ring-1 ring-primary/30" : ""
      }`}
      style={{ cursor: activeTool === "eraser" ? "pointer" : activeTool !== "none" ? "crosshair" : "default" }}
      onPointerEnter={onPaneEnter}
      onPointerLeave={onPaneLeave}
    >
      {/* Pane label */}
      {/* Bounded on the right (pane icons live there) so the row wraps in a narrow pane instead of running past its edge. */}
      <div className="absolute top-1 left-2 right-[4.5rem] z-10 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pointer-events-none [&>*]:pointer-events-auto">
        {paneBadge}
        <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/80 bg-background/80 px-1.5 py-0.5 rounded">
          {paneLabel}
        </span>
        {paneSeries.length > 0 && (
          <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">
            {paneSeries.length} series
          </span>
        )}
        {formingPeriod && (
          <span
            className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 border border-dashed border-border rounded px-1 py-0.5 whitespace-nowrap"
            title={formingPeriod === "hourly"
              ? "The hour in progress, as of when the chart's bars were fetched, is drawn apart from the closed candles (a hollow candle, or a dot after the price line). Indicators read closed hours only, as alerts do."
              : formingPeriod === "daily"
              ? "Today's session so far, from the live quote, is drawn apart from the finished days (a hollow candle, or a dot after the price line). Indicators read finished days only, as alerts do; the day joins them once it is final."
              : `The ${formingPeriod === "weekly" ? "week" : "month"} still forming is drawn apart from the finished bars (a hollow candle, or a dot after a price line)${liveBar ? ", today's session so far folded in" : ""}. Indicators read finished ${formingPeriod === "weekly" ? "weeks" : "months"} only, as alerts do.`}
            data-testid={`pane-forming-${paneId}`}
          >
            {formingTitle(formingPeriod)}
          </span>
        )}
        {intraday && !hideValuationAsOf && <DailyValuationMark series={paneSeries as any} />}
        {fundamentalLatest.map((f) => (
          <span
            key={f.id}
            className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/80 bg-background/80 px-1.5 py-0.5 rounded whitespace-nowrap max-w-[18rem] truncate"
            title={f.title}
            data-testid={`chart-pane-${paneId}-period`}
          >
            {fundamentalLatest.length > 1 ? `${f.label}: ` : ""}{f.text}
          </span>
        ))}
        {noDataSeries.map((s) => {
          // A name the store has no prices for says why (step 8 part 3: "no prices: FMP has none").
          const why = priceFailureOf(s.ticker);
          return (
            <span
              key={s.id}
              className="text-[10px] font-mono text-amber-700 dark:text-amber-500/80 bg-background/80 px-1.5 py-0.5 rounded max-w-[16rem] truncate"
              title={why ? `${s.ticker}: ${why}` : `No data for ${s.ticker} · ${s.metric} — this series isn't in the loaded data`}
              data-testid={`chart-pane-${paneId}-nodata`}
            >
              {why ? `${s.ticker}: ${why}` : `No data: ${s.metric}`}
            </span>
          );
        })}
        <button
          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded transition-colors ${
            logScale && !compare
              ? "bg-primary text-primary-foreground"
              : "bg-background/80 text-muted-foreground dark:text-muted-foreground/80 hover:text-muted-foreground"
          }`}
          onClick={() => { if (compare) { onCompareChange?.(false); setLogScale(true); } else setLogScale(!logScale); }}
          title={compare ? "Logarithmic scale (turns Compare % off)" : "Toggle logarithmic scale"}
          data-testid={`chart-pane-${paneId}-log`}
        >
          LOG
        </button>
        {onCompareChange && (compare || new Set(paneSeries.filter((s) => s.visible && s.data.length > 0).map((s) => s.ticker)).size > 1) && (
          <button
            className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded transition-colors ${
              compare
                ? "bg-primary text-primary-foreground"
                : "bg-background/80 text-muted-foreground dark:text-muted-foreground/80 hover:text-muted-foreground"
            }`}
            onClick={() => onCompareChange(!compare)}
            title={compare
              ? "Compare %: every line starts at 0% at the left edge of the view (pan / zoom to re-base). Click for prices on separate axes."
              : "Compare %: show every stock as % change from the left edge of the view, on one axis"}
            data-testid={`chart-pane-${paneId}-compare`}
          >
            CMP %
          </button>
        )}
        {/* Per-pane data transform toggle */}
        <div className="flex items-center gap-px ml-0.5">
          {(["raw", "zscore", "percentile", "symlog"] as DataTransform[]).map((t) => {
            const label = t === "raw" ? "Raw" : t === "zscore" ? "Z" : t === "percentile" ? "%" : "SymLog";
            const title = t === "raw" ? "Raw data"
              : t === "zscore" ? "Z-Score"
              : t === "percentile" ? "Percentile"
              : "Sign-preserving log — compresses spikes, works with negatives";
            return (
              <button
                key={t}
                className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded transition-colors ${
                  dataTransform === t
                    ? "bg-primary text-primary-foreground"
                    : "bg-background/80 text-muted-foreground dark:text-muted-foreground/80 hover:text-muted-foreground"
                }`}
                onClick={() => setDataTransform(t)}
                title={title}
                data-testid={`chart-pane-${paneId}-transform-${t}`}
              >
                {label}
              </button>
            );
          })}
          {/* Z-Score / Percentile window selector (symlog has no window) */}
          {(dataTransform === "zscore" || dataTransform === "percentile") && (
            <div className="flex items-center gap-0.5 ml-1">
              <select
                className="text-[9px] font-mono bg-background/80 text-muted-foreground border border-border/50 rounded px-0.5 py-0.5 h-[18px] focus:outline-none focus:ring-1 focus:ring-primary"
                value={zScoreWindow}
                onChange={(e) => setZScoreWindow(Number(e.target.value))}
                title="Lookback window (0 = expanding / all history)"
                data-testid={`chart-pane-${paneId}-zscore-window`}
              >
                <option value={0}>All</option>
                <option value={63}>63d</option>
                <option value={126}>126d</option>
                <option value={252}>1Y</option>
                <option value={504}>2Y</option>
                <option value={756}>3Y</option>
                <option value={1260}>5Y</option>
              </select>
            </div>
          )}
          {/* Info: explains the Log (symlog) transform */}
          <span
            className="ml-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-muted-foreground cursor-help"
            data-testid={`chart-pane-${paneId}-transform-info`}
            title={
              "Log — symmetric log scale: sign(v) · log10(1 + |v|).\n\n" +
              "Compresses large spikes while keeping the sign and the zero line, so " +
              "extreme reward:risk / z-score values stay readable without dropping the " +
              "negatives a plain log axis can't show (it can't plot values ≤ 0).\n\n" +
              "The axis is in log units; the crosshair data table still shows raw values.\n" +
              "Z = z-score vs window, % = percentile (0–100), Raw = unchanged."
            }
          >
            <Info className="w-3 h-3 inline" />
          </span>
        </div>
        {/* Per-pane display frequency: THIS pane's series at chart / weekly /
            monthly bars (period-end points on the shared axis). Only coarser
            than the chart's own frequency has an effect. */}
        {!hideFreqChip && <div className="flex items-center gap-px ml-0.5">
          {(["chart", "weekly", "monthly"] as const).map((f) => (
            <button
              key={f}
              className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded transition-colors ${
                paneFreq === f
                  ? "bg-primary text-primary-foreground"
                  : "bg-background/80 text-muted-foreground dark:text-muted-foreground/80 hover:text-muted-foreground"
              }`}
              onClick={() => setPaneFreq(f)}
              title={
                f === "chart"
                  ? "This pane at the chart's own bar frequency"
                  : `Downsample this pane to ${f === "weekly" ? "weekly" : "calendar-month"} period-end bars (no effect unless the chart frequency is finer)`
              }
              data-testid={`chart-pane-${paneId}-freq-${f}`}
            >
              {f === "chart" ? "C" : f === "weekly" ? "W" : "M"}
            </button>
          ))}
        </div>}
        <ExportMenu
          getChart={() => chartRef.current}
          label={`${paneLabel}_${paneSeries.map(s => s.label).join("_")}`}
          className="ml-0.5"
        />
      </div>
      {/* Per-pane crosshair readout — this pane's own series names + values at
          the hovered time (TradingView-style, in each plot instead of one shared
          readout in the top toolbar). */}
      {hoverReadout && hoverReadout.items.length > 0 && (
        <div
          // Sits BELOW the pane header row (label/LOG/transform buttons top-left,
          // export/expand top-right) so it never covers those controls, and
          // wraps onto extra lines instead of clipping — with mean ± σ bands or
          // several MAs/RSIs active, every value stays visible.
          className="absolute left-1/2 -translate-x-1/2 z-20 flex flex-wrap justify-center items-center gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums bg-background/85 px-1.5 py-0.5 rounded pointer-events-none max-w-[calc(100%-5rem)]"
          style={{ top: colorByMetric ? 44 : 26 }}
          data-testid={`chart-pane-${paneId}-readout`}
        >
          <span className="text-muted-foreground dark:text-muted-foreground/85">{barTimeText(hoverReadout.time, tv)}</span>
          {(() => { const bases = compareBases(); return hoverReadout.items.map((it, i) => {
            const period = periodTextByLabel.get(it.label)?.get(it.asOf ?? hoverReadout.time);
            // Compare %: the change since the left edge of the view (what the axis shows); the
            // price stays in the tooltip.
            const base = bases?.get(it.label);
            const pct = base !== undefined && Number.isFinite(it.value) ? (it.value / base - 1) * 100 : null;
            const raw = formatSeriesValue(it.value, readoutMetricByTitle.get(it.label) ?? null);
            return (
              <span key={i} className="whitespace-nowrap" title={pct !== null ? `${it.label} ${raw}` : undefined} data-readout-pct={pct !== null ? pct.toFixed(4) : undefined}>
                <span style={{ color: guardText(it.color) }}>{it.label}</span>{" "}
                <span className="text-foreground font-semibold">{pct !== null ? `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%` : raw}</span>
                {(period || it.note) && <span className="text-muted-foreground dark:text-muted-foreground/85" data-testid="readout-period"> · {period || it.note}</span>}
              </span>
            );
          }); })()}
        </div>
      )}
      {/* Color-by gradient legend — separate row to avoid overlapping right-side buttons */}
      {colorByMetric && colorByRange && (
        <div className="absolute top-6 left-2 z-10 flex items-center gap-1.5 bg-background/90 px-1.5 py-0.5 rounded">
          <span className="text-[10px] font-mono text-muted-foreground font-bold">
            {/* getMetricSeries values → already in display units */}
            {formatMetricDisplay(colorByRange.min, canonicalMetric(colorByMetric))}
          </span>
          <div
            className="h-4 rounded-sm flex-shrink-0 border border-ink/20"
            style={{
              width: 120,
              background: `linear-gradient(to right, ${gradientColorHsl(0)}, ${gradientColorHsl(0.25)}, ${gradientColorHsl(0.5)}, ${gradientColorHsl(0.75)}, ${gradientColorHsl(1)})`,
            }}
          />
          <span className="text-[10px] font-mono text-muted-foreground font-bold">
            {formatMetricDisplay(colorByRange.max, canonicalMetric(colorByMetric))}
          </span>
          <span className="text-[9px] font-mono text-muted-foreground ml-0.5">
            {colorByMetric}
          </span>
          {onClearColorBy && (
            <button
              onClick={onClearColorBy}
              className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground ml-0.5 font-bold"
              title="Clear color-by"
              data-testid={`chart-pane-${paneId}-clear-colorby`}
            >
              ×
            </button>
          )}
        </div>
      )}
      {/* Main chart area — flex-1 takes remaining space after sub-charts.
          Hidden while a sub-indicator subplot is expanded to fill the pane. */}
      <div ref={containerRef} className={maxSub ? "hidden" : "w-full flex-1 min-h-0"} data-testid={`chart-pane-${paneId}`} />
      {/* Measure tool readout (TradingView-style) — follows the cursor while dragging */}
      {measureBox && (() => {
        const ahead = measureBox.ahead ?? 0;
        // Flip to the cursor's left near the viewport's right edge — dragging into
        // the blank space past the last bar puts the cursor there.
        const flip = typeof window !== "undefined" && measureBox.clientX + 16 + 250 > window.innerWidth;
        const signed = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;
        return (
          <div
            className="rounded shadow-lg text-white text-[11px] leading-tight px-2 py-1.5 whitespace-nowrap"
            style={{
              position: "fixed",
              left: flip ? measureBox.clientX - 16 : measureBox.clientX + 16,
              top: measureBox.clientY + 16,
              transform: flip ? "translateX(-100%)" : undefined,
              zIndex: 60,
              pointerEvents: "none",
              background: measureBox.noPrice
                ? "rgba(14,116,144,0.92)"
                : measureBox.up ? "rgba(8,153,129,0.92)" : "rgba(242,54,69,0.92)",
            }}
            data-testid={`measure-box-${paneId}`}
            data-ahead={ahead}
            data-proj-date={measureBox.projDate ?? ""}
            data-bars={measureBox.bars}
            data-pct={measureBox.noPrice ? "" : measureBox.pctChange.toFixed(4)}
            data-target={measureBox.target != null ? String(measureBox.target) : ""}
          >
            {measureBox.noPrice ? (
              <div className="font-semibold text-[13px]">Projected span</div>
            ) : (
              <div className="font-semibold text-[13px]">
                {signed(measureBox.absChange)}{"  "}({signed(measureBox.pctChange)}%)
                {measureBox.toLastBar ? <span className="font-normal text-[11px] opacity-90"> to last bar</span> : null}
              </div>
            )}
            <div className="opacity-90">
              {measureBox.bars} bar{measureBox.bars === 1 ? "" : "s"}
              {Number.isFinite(measureBox.days) ? `, ${measureBox.days} day${measureBox.days === 1 ? "" : "s"}` : ""}
            </div>
            {ahead > 0 ? (
              <>
                <div className="opacity-90" data-testid={`measure-proj-${paneId}`}>
                  → {measureBox.projDate} (projected) · {ahead} bar{ahead === 1 ? "" : "s"} past last bar
                </div>
                {!measureBox.toLastBar && !measureBox.noPrice && measureBox.target != null && measureBox.from != null ? (
                  <div className="opacity-90">
                    Target {measureBox.target.toFixed(2)} · from {measureBox.from.toFixed(2)}
                  </div>
                ) : null}
                {measureBox.perYr != null && Number.isFinite(measureBox.days) && measureBox.days >= 30 ? (
                  <div className="opacity-90">≈ {signed(measureBox.perYr, 1)}%/yr</div>
                ) : null}
              </>
            ) : (
              <div className="opacity-90">Angle {measureBox.angle.toFixed(1)}°</div>
            )}
          </div>
        );
      })()}
      {/* Right-click "Delete" menu for a single drawing */}
      {drawingMenu && (
        <div
          className="rounded border border-border bg-popover shadow-lg text-xs overflow-hidden"
          style={{ position: "fixed", left: drawingMenu.clientX, top: drawingMenu.clientY, zIndex: 70 }}
          onMouseDown={(e) => e.stopPropagation()}
          data-testid={`drawing-menu-${paneId}`}
        >
          {drawingMenu.kind === "pane" ? (
            <>
              {paneSeries.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left whitespace-nowrap"
                  onClick={() => { onDuplicateSeries?.(s.id); setDrawingMenu(null); }}
                  data-testid={`pane-menu-duplicate-${paneId}-${s.id}`}
                >
                  <Copy className="w-3 h-3" />
                  Duplicate{paneSeries.length > 1 ? ` "${s.label}"` : ""} to new pane
                </button>
              ))}
              {/* Parsed fundamentals: derive / change / drop a QoQ-YoY-2Y transform in place */}
              {onChangeSeriesMetric && paneSeries.filter((s) => !!fundamentalInfo(s.metric)).map((s) => (
                <div key={`t-${s.id}`} className="border-t border-border/60">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left whitespace-nowrap"
                    onClick={() => setTransformMenuFor((cur) => (cur === s.id ? null : s.id))}
                    data-testid={`pane-menu-transform-${paneId}-${s.id}`}
                  >
                    <span className="w-3 text-center font-serif italic">ƒ</span>
                    {fundamentalInfo(s.metric)?.kind === "transform" ? "Change transform" : "Transform"}{paneSeries.length > 1 ? ` "${s.label}"` : ""}…
                  </button>
                  {transformMenuFor === s.id && (
                    <div className="border-t border-border/40 bg-popover" onClick={(e) => e.stopPropagation()}>
                      <TransformPicker
                        metric={s.metric}
                        applyLabel="Apply"
                        testPrefix={`pane-transform-${paneId}`}
                        onApply={(name) => { onChangeSeriesMetric(s.id, name); setTransformMenuFor(null); setDrawingMenu(null); }}
                        onRemove={(base) => { onChangeSeriesMetric(s.id, base); setTransformMenuFor(null); setDrawingMenu(null); }}
                      />
                    </div>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left disabled:opacity-30 border-t border-border/60"
                disabled={!(paneSeries[0]?.ticker || activeTicker)}
                onClick={() => {
                  // Decoupled hand-off: AddToWallDialog (mounted in App) listens.
                  const tk = paneSeries[0]?.ticker || activeTicker;
                  if (tk) window.dispatchEvent(new CustomEvent("reit-viz:add-to-wall", { detail: { ticker: tk } }));
                  setDrawingMenu(null);
                }}
                data-testid={`pane-menu-add-to-wall-${paneId}`}
              >
                <LayoutGrid className="w-3 h-3" /> Add to wall…
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left disabled:opacity-30 border-t border-border/60"
                disabled={!onMovePaneUp}
                onClick={() => { onMovePaneUp?.(); setDrawingMenu(null); }}
                data-testid={`pane-menu-up-${paneId}`}
              >
                <ArrowUp className="w-3 h-3" /> Move pane up
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 px-3 py-1.5 hover:bg-accent w-full text-left disabled:opacity-30"
                disabled={!onMovePaneDown}
                onClick={() => { onMovePaneDown?.(); setDrawingMenu(null); }}
                data-testid={`pane-menu-down-${paneId}`}
              >
                <ArrowDown className="w-3 h-3" /> Move pane down
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 px-3 py-1.5 text-destructive hover:bg-destructive/10 w-full text-left border-t border-border/60"
                onClick={() => { onRemovePane?.(paneId); setDrawingMenu(null); }}
                data-testid={`pane-menu-remove-${paneId}`}
              >
                <Trash2 className="w-3 h-3" /> Remove pane
              </button>
            </>
          ) : (
            <>
          <button
            type="button"
            className="flex items-center gap-1.5 px-3 py-1.5 text-destructive hover:bg-destructive/10 w-full text-left"
            onClick={() => {
              if (drawingMenu.kind === "fractal") onDeleteFractal?.();
              else if (drawingMenu.id) deleteDrawingById(drawingMenu.id);
              setDrawingMenu(null);
            }}
            data-testid={`drawing-delete-${paneId}`}
          >
            <Trash2 className="w-3 h-3" />
            Delete {drawingMenu.label}
          </button>
          <button
            type="button"
            className="flex items-center gap-1.5 px-3 py-1.5 text-destructive hover:bg-destructive/10 w-full text-left border-t border-border/60"
            onClick={() => {
              if (drawingMenu.kind === "fractal") (onDeleteFractalAll ?? onDeleteFractal)?.();
              else if (drawingMenu.id) deleteDrawingEverywhere(drawingMenu.id);
              setDrawingMenu(null);
            }}
            data-testid={`drawing-delete-all-${paneId}`}
          >
            <Rows3 className="w-3 h-3" />
            Delete on all panes
          </button>
            </>
          )}
        </div>
      )}
      {/* Sub-indicator charts (RSI, MACD, HA) stacked below. Double-click one
          (or its expand button) to fill the pane; others hide while expanded. */}
      {subCloseData.length > 0 && visibleSubPanes.map((desc) => {
        const st = desc.subKey;
        const isMax = maxSub === st;
        const hidden = maxSub !== null && !isMax;
        const ovlDef = st.startsWith("ovl:")
          ? (activeIndicators.indicatorOverlays ?? []).find((o) => `ovl:${o.id}` === st) ?? null
          : null;
        const ovlSrc = ovlDef ? subPrimaryRef.current.get(ovlDef.source) : undefined;
        const ovlPick = ovlDef ? pickSourceLine(ovlSrc, ovlDef.sourceLine) : undefined;
        return (
          <div key={st} className={hidden ? "hidden" : "contents"}>
            <SubIndicatorChart
              type={st}
              indKey={desc.baseId}
              instances={desc.instances}
              freqSources={freqSources}
              overlayDef={ovlDef}
              sourceData={ovlPick?.data as { time: Time; value: number }[] | undefined}
              sourceLineLabel={ovlSrc && ovlSrc.lines.length > 1 ? ovlPick?.label : undefined}
              onPrimaryData={handleSubPrimaryData}
              supplied={st.startsWith("ext:") ? suppliedPanes?.find((p) => `ext:${p.key}` === st) : undefined}
              transformSetting={activeIndicators.subTransforms?.[st]}
              onTransformSetting={onSubTransformChange ? (s) => onSubTransformChange(st, s) : undefined}
              closeData={subCloseData}
              ohlcBars={ohlcBars}
              ownCandles={subOwnCandles}
              fullDates={fullDates}
              spacerTimes={spacerTimes}
              activeIndicators={activeIndicators}
              parentChart={chartRef.current}
              baseLabel={subBaseLabel}
              lookbackEntries={subLookback[st]}
              axisLabelsVisible={axisLabelsOn}
              priceLinesVisible={priceLinesOn}
              isMaximized={isMax}
              onToggleMaximize={() => setMaxSub((cur) => (cur === st ? null : st))}
              onApplyOverlay={onRequestOverlay && (!ovlDef || overlayDepth(ovlDef, activeIndicators.indicatorOverlays ?? []) < MAX_OVERLAY_DEPTH)
                ? () => onRequestOverlay(st) : undefined}
              onClose={onCloseSubIndicator ? () => {
                setMaxSub((cur) => (cur === st ? null : cur));
                onCloseSubIndicator(st);
              } : undefined}
              onHide={onToggleHideSubIndicator ? () => {
                setMaxSub((cur) => (cur === st ? null : cur));
                onToggleHideSubIndicator(st);
              } : undefined}
              onReorder={onReorderSubChart && !st.startsWith("ovl:") ? (dir) => {
                // Swap with the adjacent BASE pane; ovl panes follow their
                // source automatically (interleaved after sorting).
                const baseKeys = subPaneDescs.filter((d) => !d.subKey.startsWith("ovl:")).map((d) => d.subKey);
                const idx = baseKeys.indexOf(st);
                const j = idx + dir;
                if (idx < 0 || j < 0 || j >= baseKeys.length) return;
                const next = [...baseKeys];
                [next[idx], next[j]] = [next[j], next[idx]];
                onReorderSubChart(next);
              } : undefined}
              height={subHeights[st]}
              onResizeStart={(defaultH, e) => startSubResize(st, defaultH, e)}
              gridColor={gridColorFor(gridLines.horz)}
              gridVertColor={gridColorFor(gridLines.vert)}
              gridMinorColor={minorGridColorFor(gridLines.horzMinor)}
              frequency={(chartConfig as { frequency?: string }).frequency ?? "daily"}
            />
          </div>
        );
      })}
      {paneSeries.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="text-xs text-muted-foreground dark:text-muted-foreground/85">Empty pane — add series</span>
        </div>
      )}
    </div>
  );
});

ChartPane.displayName = "ChartPane";
export default ChartPane;
