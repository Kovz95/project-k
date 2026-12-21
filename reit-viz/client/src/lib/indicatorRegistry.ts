// ─────────────────────────────────────────────────────────────────────────
// Indicator registry
//
// A single descriptor table for chart indicators. Each entry declares an
// indicator's identity, its adjustable params (which drive the auto-generated
// panel controls), its render target (its own sub-pane, or an overlay on the
// price chart), and a render function that draws it with lightweight-charts.
//
// Adding a new indicator = one entry here + its compute fn in indicators.ts +
// its color keys in chartColors.ts. No edits to ChartPane's render switch, the
// sub-chart list, the ActiveIndicators interface, or the panel — those all
// iterate this table. Per-indicator UI state lives generically under
// `ActiveIndicators.registry[id]`, so there is no typed field to add either.
//
// NOTE: the pre-existing indicators (SMA/EMA/RSI/MACD/Bollinger/…) intentionally
// keep their own bespoke controls and typed ActiveIndicators fields — they
// predate this registry and have richer UX. New indicators go here.
// ─────────────────────────────────────────────────────────────────────────

import { LineSeries, LineStyle, LineType, HistogramSeries, CandlestickSeries, createSeriesMarkers, type IChartApi, type ISeriesApi, type Time, type SeriesMarker } from "lightweight-charts";
import { computeHmmRegimes } from "./adaptiveModels";
import type { OhlcBar } from "./indicators";
import { periodCandles } from "./periodCandles";
import { keepRatioTag, resampleRatio } from "./ratioCandles";
import { finishRuleForDates, splitForming, type FinishRule } from "@shared/formingPeriod";
import { alertSeriesFor } from "@/stock-alerts/viz/alert-series/alert-series";
import { ENGINE_INDICATORS, engineLinesOf } from "./engineIndicators";
import { MA_TYPES } from "./maEngine";
import { frameOfDates, TREND_FRAMES, type TrendFrame } from "./trendTemplate";
import { harsiCellSeries } from "./harsiDeciles";
import { HARSI_ALERT_MA_TYPES } from "./harsiAlert";
import { IchimokuCloudPrimitive, type CloudPoint } from "./ichimokuCloudPrimitive";
import { MAJOR_DEFAULTS, majorWhy } from "./majorLevels";
import { majorLevelsAt, majorSeries } from "./engine/charts";
import { BaseBoxPrimitive, type BaseBox } from "./baseBoxPrimitive";
import { BASE_DEFAULTS, LONG_BASE_BARS, computeBasesMtf, mergeSameBase, type BaseTf } from "./bases";
import { RESPONSE_SOURCES, responseSourceLabel } from "./responseAnalog";
// The indicators are the alert engine's (./engine/charts, one-indicator-library-plan.md step 3): plain lines, then
// SuperTrend and SAR with their sides, Aroon's two lines, Ichimoku, TTM Squeeze and the percentile bands (part 2,
// batch A), TD Sequential's and Combo's marks, MACD S/R's levels and oscillator, and MA Slope (batch B), both HARSIs,
// Indicator Response and the Trend Template (batch C). HARSI MTF's deciles stay research code (lib/harsiDeciles).
import {
  computeADX,
  computeCCI,
  computeWilliamsR,
  computeKeltner,
  computeDonchian,
  computeSlowStochastic,
  computeMADistance,
  computeRollingAutocorr,
  computeRollingZScore,
  computeRollingPercentile,
  computeChoppiness,
  computeVHF,
  computeVortex,
  computeRealizedVol,
  computeRollingDrawdown,
  computeBollingerPctB,
  computeBollingerBandwidth,
  computeHalfLife,
  computeHurst,
  computeEfficiencyRatio,
  computeRegSlope,
  computeRobustZScore,
  computeMinMaxNorm,
  computeRegResidual,
  computeFracDiff,
  computeRollingSkew,
  computeRollingKurtosis,
  computeRollingEntropy,
  computeWinsorizedZScore,
  computeIqrPosition,
  computePersistence,
  computeRankRoc,
  computePctileDispersion,
  computeTDST,
  computeDeMarker,
  computeTDREI,
  computeAroon,
  computeSupertrend,
  computePSAR,
  computeIchimoku,
  computePercentRankBands,
  computeTTMSqueeze,
  computeTDSequential,
  computeMacdSr,
  computeMacdSrMtf,
  macdCrosses,
  computeMaSlope,
  harsiCompute,
  harsiAlert,
  responseAnalogLine,
  responseAnalogDetailOnBars,
  trendTemplateHistory,
  computeKalmanTrend,
  computeCusumChangePoints,
  type ResponseLine,
} from "./engine/charts";
import {
  type AutocorrSource,
} from "./indicators";
import {
  type SmoothType,
} from "./quantIndicators";
import {
  macdSrLevelsAt,
  inferBarFrequency,
  barDate,
  MACD_SR_TF_LABEL,
  type MacdSrConfig,
  type MacdSrLevel,
  type MacdSrOut,
  type MacdSrTf,
} from "./macdSrLevels";

export type IndicatorParam = {
  key: string;
  label: string;
  default: number;
  /** Per-frequency default overrides (keys: "hourly" | "daily" | "weekly" |
   *  "monthly"); falls back to `default`. Explicit user-set params always win. */
  defaultByFrequency?: Record<string, number>;
  min: number;
  max: number;
  /** Input step; use a fraction for decimal params (e.g. PSAR 0.02). Default 1. */
  step?: number;
  /** When set, the panel renders a dropdown of these choices instead of a
   *  number input. Values are still numbers (stored in params like any other). */
  options?: { value: number; label: string }[];
};

export type RenderTarget = "pane" | "overlay";

/** Generic per-indicator UI state, stored under ActiveIndicators.registry[id]. */
export type RegistryIndicatorState = {
  enabled?: boolean;
  /** A param flagged as `multiInstanceParam` on the def may hold a LIST —
   *  the indicator renders once per value (e.g. autocorr lag 1+6+21). */
  params?: Record<string, number | number[]>;
  /** Text settings (IndicatorDef.textParams): the Alert indicator's expression. */
  text?: Record<string, string>;
  /** Compute frequency: bars are resampled to weekly/monthly before the
   *  indicator runs (results plot on period-end dates of the chart axis).
   *  Default "chart" = the pane's own bar frequency. */
  freq?: "chart" | "weekly" | "monthly";
  /** Component keys hidden by the user (see IndicatorDef.components) — e.g. the
   *  individual Ichimoku lines / cloud. Absent = all components visible. */
  hiddenParts?: string[];
};

/** Resample bars to weekly/monthly periods by the one period rule (lib/periodCandles: the alert database's). Each
 *  output bar carries the period's LAST trading date as its time (so points land on existing chart dates, using
 *  only data available by that date — no lookahead). A pair's candles are each leg's own periods, divided, as the
 *  engine's (lib/ratioCandles).
 *  Finished periods only (F1, shared/formingPeriod.ts): an indicator never reads the week or month still forming, as
 *  an alert never does. `finish` says when a period is finished (default: today, no holidays known, every day a session
 *  when the bars hold weekend days: finishRuleForDates); null keeps the forming one, for a reading that asks for it
 *  by name. */
export function resampleIndicatorBars(
  bars: OhlcBar[],
  freq: "weekly" | "monthly",
  finish?: FinishRule | null,
): OhlcBar[] {
  const out = resampleRatio(bars, freq, resampleBarsPlain) ?? resampleBarsPlain(bars, freq);
  if (finish === null || out === bars) return out;
  const { final } = splitForming(out, freq, finish ?? finishRuleForDates(bars.slice(-60).map((b) => String(b.time))));
  return final === out ? out : keepRatioTag(out, final);
}

function resampleBarsPlain(bars: OhlcBar[], freq: "weekly" | "monthly"): OhlcBar[] {
  // Only date-string axes ("YYYY-MM-DD") can be bucketed into weeks/months.
  // Hourly charts carry epoch-second times — return them untouched rather
  // than collapsing every bar into one "Invalid Date" bucket.
  if (!bars.length || typeof bars[0].time !== "string" || !/^\d{4}-\d{2}/.test(bars[0].time)) return bars;
  return periodCandles(bars, freq);
}

type Colors = Record<string, string>;

/** Context handed to a sub-pane indicator's render fn. */
export type PaneRenderCtx = {
  chart: IChartApi;
  colors: Colors;
  baseLabel: string;
  /** Track a drawn series for crosshair readout + value sync (first = anchor).
   *  `lineKey` names the output line so overlays can target it (see
   *  IndicatorDef.outputs / lib/indicatorLines). */
  register: (s: ISeriesApi<any>, lineKey?: string) => void;
  /** Draw a flat dotted reference line (e.g. overbought/oversold levels). */
  refLine: (level: number, color: string, first: string, last: string) => void;
  /** Component keys the user has hidden (see IndicatorDef.components). */
  hiddenParts?: Set<string>;
  /** The instance's text settings (IndicatorDef.textParams). */
  text?: Record<string, string>;
  /** For an `ownCandles` def: whether the bars are the stock's own candles, and whether they carry volume. */
  source?: { candles: boolean; volume: boolean };
};

/** Context handed to a price-chart overlay indicator's render fn. */
export type OverlayRenderCtx = {
  chart: IChartApi;
  colors: Colors;
  baseLabel: string;
  /** `lineKey` pins the line's key where a line may be missing (TDST's resistance before any buy setup), so the next
   *  line doesn't take its place (lib/indicatorCompute's capture reads it; ChartPane's overlays draw either way). */
  register: (s: ISeriesApi<any>, lineKey?: string) => void;
  /** Component keys the user has hidden (see IndicatorDef.components). A
   *  multi-part overlay (e.g. Ichimoku) checks this to skip drawing individual
   *  lines / fills. Absent/empty = draw everything. */
  hiddenParts?: Set<string>;
  /** The instance's text settings (IndicatorDef.textParams). */
  text?: Record<string, string>;
  /** For an `ownCandles` def: whether the bars are the stock's own candles, and whether they carry volume. */
  source?: { candles: boolean; volume: boolean };
};

export type IndicatorDef = {
  id: string;
  label: string;
  category: string;
  renderTarget: RenderTarget;
  /** True when the compute only reads closes — lets panes without real OHLC
   *  (ratio/derived series) feed synthesized o=h=l=c bars instead of skipping. */
  worksOnCloseOnly?: boolean;
  params: IndicatorParam[];
  /** Settings that are text, not numbers (the Alert indicator's expression), kept per instance in its `text`. */
  textParams?: { key: string; label: string; default: string; placeholder?: string }[];
  /** Computes on the stock's own candles (and volume) where the pane has them, resampled with an instance's W/M, else
   *  on the line's closes standing in, and is told which in ctx.source (ChartPane), instead of the pane's generic
   *  bars. */
  ownCandles?: boolean;
  /** Named output lines of a MULTI-line pane indicator (ADX: +DI, −DI, ADX),
   *  in draw order. Keys match the `lineKey` passed to ctx.register. Lets an
   *  indicator overlay pick which line it computes on. */
  outputs?: { key: string; label: string }[];
  /** The output a new overlay uses by default (absent = first output). */
  primaryOutput?: string;
  /** Color keys this indicator reads from chartColors — for docs/discoverability. */
  colorKeys: string[];
  renderPane?: (ctx: PaneRenderCtx, bars: OhlcBar[], p: Record<string, number>) => void;
  renderOverlay?: (ctx: OverlayRenderCtx, bars: OhlcBar[], p: Record<string, number>) => void;
  /** Param key that may hold multiple values (stored as an array in state):
   *  the sub-chart renders the indicator once per value, extra instances in
   *  shaded colors. Only meaningful for renderTarget "pane". */
  multiInstanceParam?: string;
  /** Individually show/hide-able sub-parts of a multi-line indicator (e.g. the
   *  five Ichimoku lines + the cloud). When set, the panel renders a toggle chip
   *  per component; hidden keys land in RegistryIndicatorState.hiddenParts and
   *  are passed to renderOverlay/renderPane via ctx.hiddenParts. `colorKey` (if
   *  given) tints the chip so it reads like the line it controls. */
  components?: { key: string; label: string; colorKey?: string }[];
  /** The data window(s), in this indicator's OWN bars, that one value is
   *  computed over — drives the hover lookback-window lines on every chart
   *  surface (see ChartPane buildLookbackEntries). Return a bar count, a list
   *  (one line each, optionally labelled: Ichimoku conv/base/spanB), or null
   *  for no window. When absent, a `period` or `window` param is used. */
  lookback?: (p: Record<string, number>) => LookbackSpec | LookbackSpec[] | null;
};

/** One declared lookback window: bars, or bars + a label suffix ("sig"). */
export type LookbackSpec = number | { bars: number; label?: string };

/** Resolve effective params for an indicator: state overrides, else the
 *  frequency-specific default (when the pane's bar frequency is known), else
 *  the base default. */
export function resolveParams(
  def: IndicatorDef,
  st?: RegistryIndicatorState,
  frequency?: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pr of def.params) {
    const raw = st?.params?.[pr.key];
    // Multi-instance params store arrays — collapse to the first value here so
    // every single-instance consumer (overlays, Pairs/Macro, lookback) still
    // sees a plain number; resolveParamList exposes the full list.
    const v = Array.isArray(raw) ? raw[0] : raw;
    const fallback = (frequency ? pr.defaultByFrequency?.[frequency] : undefined) ?? pr.default;
    out[pr.key] = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  }
  return out;
}

/** Full value list for a (potentially multi-instance) param: the stored array
 *  when present, else the single resolved value. */
export function resolveParamList(
  def: IndicatorDef,
  st: RegistryIndicatorState | undefined,
  frequency: string | undefined,
  key: string,
): number[] {
  const raw = st?.params?.[key];
  if (Array.isArray(raw)) {
    const list = [...new Set(raw.filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
    if (list.length) return list;
  }
  return [resolveParams(def, st, frequency)[key]];
}

// ── Small helpers shared by the render fns ──
type LinePoint = { time: Time; value?: number };
const asLine = (data: { time: string; value: number }[]): LinePoint[] =>
  data.map((d) => ({ time: d.time as unknown as Time, value: d.value }));

// ─────────────────────────────────────────────────────────────────────────
// Sub-pane indicators
// ─────────────────────────────────────────────────────────────────────────

const ADX: IndicatorDef = {
  id: "adx",
  label: "ADX / DMI",
  category: "Trend",
  renderTarget: "pane",
  params: [{ key: "period", label: "Period", default: 14, min: 2, max: 100 }],
  colorKeys: ["adx_adx", "adx_plus", "adx_minus", "adx_ref"],
  outputs: [{ key: "plus", label: "+DI" }, { key: "minus", label: "−DI" }, { key: "adx", label: "ADX" }],
  primaryOutput: "adx",
  renderPane: (ctx, bars, p) => {
    const { adx, plusDI, minusDI } = computeADX(bars, p.period);
    if (plusDI.length === 0 && adx.length === 0) return;
    const add = (data: { time: string; value: number }[], color: string, title: string, key: string, width = 1) => {
      if (data.length === 0) return;
      const s = ctx.chart.addSeries(LineSeries, { color, lineWidth: width as any, title });
      s.setData(asLine(data));
      ctx.register(s, key);
    };
    add(plusDI, ctx.colors.adx_plus, "+DI", "plus");
    add(minusDI, ctx.colors.adx_minus, "-DI", "minus");
    add(adx, ctx.colors.adx_adx, `ADX ${p.period}${ctx.baseLabel}`, "adx", 2);
    const ref = adx.length ? adx : plusDI;
    if (ref.length >= 2) ctx.refLine(25, ctx.colors.adx_ref, ref[0].time, ref[ref.length - 1].time);
  },
};

const CCI: IndicatorDef = {
  id: "cci",
  label: "CCI",
  category: "Oscillators",
  renderTarget: "pane",
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 20, min: 2, max: 200 }],
  colorKeys: ["cci_line", "cci_ref"],
  renderPane: (ctx, bars, p) => {
    const data = computeCCI(bars, p.period);
    if (!data.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.cci_line,
      lineWidth: 1,
      title: `CCI ${p.period}${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    const f = data[0].time;
    const l = data[data.length - 1].time;
    ctx.refLine(100, ctx.colors.cci_ref, f, l);
    ctx.refLine(-100, ctx.colors.cci_ref, f, l);
    ctx.refLine(0, "rgba(255,255,255,0.15)", f, l);
  },
};

const WILLIAMS_R: IndicatorDef = {
  id: "williamsr",
  label: "Williams %R",
  category: "Oscillators",
  renderTarget: "pane",
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 14, min: 2, max: 100 }],
  colorKeys: ["williamsr_line", "williamsr_ref"],
  renderPane: (ctx, bars, p) => {
    const data = computeWilliamsR(bars, p.period);
    if (!data.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.williamsr_line,
      lineWidth: 1,
      title: `%R ${p.period}${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    const f = data[0].time;
    const l = data[data.length - 1].time;
    ctx.refLine(-20, ctx.colors.williamsr_ref, f, l);
    ctx.refLine(-80, ctx.colors.williamsr_ref, f, l);
  },
};

const SLOW_STOCH: IndicatorDef = {
  id: "slowstoch",
  label: "Slow Stochastic",
  // %K spans kPeriod bars then `slowing` more to smooth; %D adds dPeriod − 1.
  lookback: (p) => [
    { bars: p.kPeriod + Math.max(0, (p.slowing ?? 1) - 1), label: "%K" },
    { bars: p.kPeriod + Math.max(0, (p.slowing ?? 1) - 1) + Math.max(0, (p.dPeriod ?? 1) - 1), label: "%D" },
  ],
  category: "Oscillators",
  renderTarget: "pane",
  params: [
    { key: "kPeriod", label: "%K", default: 14, min: 1, max: 100 },
    { key: "dPeriod", label: "%D", default: 3, min: 1, max: 50 },
    // %K smoothing (the optimizers' smoothK) — research hand-offs carry it.
    { key: "slowing", label: "Slow", default: 3, min: 1, max: 20 },
  ],
  colorKeys: ["slowstoch_k", "slowstoch_d", "slowstoch_ref"],
  outputs: [{ key: "k", label: "Slow %K" }, { key: "d", label: "%D" }],
  renderPane: (ctx, bars, p) => {
    const { k, d } = computeSlowStochastic(bars, p.kPeriod, p.dPeriod, p.slowing ?? 3);
    if (!k.length) return;
    const kS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.slowstoch_k,
      lineWidth: 1,
      title: `Slow %K ${p.kPeriod}${ctx.baseLabel}`,
    });
    kS.setData(asLine(k));
    ctx.register(kS, "k");
    const dS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.slowstoch_d,
      lineWidth: 1,
      title: `%D ${p.dPeriod}`,
      crosshairMarkerVisible: false,
    });
    dS.setData(asLine(d));
    ctx.register(dS, "d");
    ctx.refLine(80, ctx.colors.slowstoch_ref, k[0].time, k[k.length - 1].time);
    ctx.refLine(20, ctx.colors.slowstoch_ref, k[0].time, k[k.length - 1].time);
  },
};

const MA_DIST: IndicatorDef = {
  id: "madist",
  label: "% from MA",
  category: "Oscillators",
  renderTarget: "pane",
  params: [
    { key: "period", label: "MA Period", default: 200, min: 2, max: 400 },
    {
      key: "maType",
      label: "Type",
      default: 0,
      min: 0,
      max: MA_TYPES.length - 1,
      options: MA_TYPES.map((t, i) => ({ value: i, label: t })),
    },
    { key: "band", label: "Band %ile", default: 90, min: 51, max: 99 },
    // The alert engine's ma_distance_pct is unsigned unless sign='signed' (docs/indicator-gaps-plan.md §3.1).
    { key: "absolute", label: "Distance", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Signed (below is negative)" }, { value: 1, label: "Absolute (as alerts)" }] },
  ],
  colorKeys: ["madist_line", "madist_band", "madist_zero"],
  renderPane: (ctx, bars, p) => {
    const maType = MA_TYPES[p.maType] ?? "SMA";
    const data = computeMADistance(bars, p.period, maType, p.absolute);
    if (!data.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.madist_line,
      lineWidth: 1,
      title: `% from ${maType} ${p.period}${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    const f = data[0].time;
    const l = data[data.length - 1].time;
    // Band lines sit at the series' own historical percentiles (band-th and
    // its mirror), so "stretched" is calibrated per ticker rather than fixed.
    const sorted = data.map((d) => d.value).sort((a, b) => a - b);
    const q = (frac: number) =>
      sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(frac * (sorted.length - 1))))];
    ctx.refLine(q(p.band / 100), ctx.colors.madist_band, f, l);
    ctx.refLine(q(1 - p.band / 100), ctx.colors.madist_band, f, l);
    ctx.refLine(0, ctx.colors.madist_zero, f, l);
  },
};

const AROON: IndicatorDef = {
  id: "aroon",
  label: "Aroon",
  category: "Trend",
  renderTarget: "pane",
  params: [{ key: "period", label: "Period", default: 14, min: 2, max: 200 }],
  colorKeys: ["aroon_up", "aroon_down", "aroon_ref"],
  outputs: [{ key: "up", label: "Aroon Up" }, { key: "down", label: "Aroon Down" }],
  renderPane: (ctx, bars, p) => {
    const { up, down } = computeAroon(bars, p.period);
    if (!up.length) return;
    const upS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.aroon_up,
      lineWidth: 1,
      title: `Aroon Up ${p.period}${ctx.baseLabel}`,
    });
    upS.setData(asLine(up));
    ctx.register(upS, "up");
    const dnS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.aroon_down,
      lineWidth: 1,
      title: "Aroon Down",
      crosshairMarkerVisible: false,
    });
    dnS.setData(asLine(down));
    ctx.register(dnS, "down");
    ctx.refLine(70, ctx.colors.aroon_ref, up[0].time, up[up.length - 1].time);
    ctx.refLine(30, ctx.colors.aroon_ref, up[0].time, up[up.length - 1].time);
  },
};

const AUTOCORR_SOURCES: { value: number; label: string; src: AutocorrSource }[] = [
  { value: 0, label: "Returns", src: "returns" },
  { value: 1, label: "RSI level", src: "rsi" },
  { value: 2, label: "RSI change", src: "rsiChange" },
];

/** Map the autocorr "source" param value (a <select> index) to its engine source. */
export function autocorrSourceFromParam(v: number | undefined): AutocorrSource {
  return AUTOCORR_SOURCES[v ?? 0]?.src ?? "returns";
}

const AUTOCORR: IndicatorDef = {
  id: "autocorr",
  label: "Autocorrelation",
  category: "Statistics",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  // Lag accepts a list — one AC line per lag in the same sub-pane.
  multiInstanceParam: "lag",
  params: [
    {
      key: "source",
      label: "Source",
      default: 0,
      min: 0,
      max: AUTOCORR_SOURCES.length - 1,
      options: AUTOCORR_SOURCES.map(({ value, label }) => ({ value, label })),
    },
    // Universe-wide PACF analysis (2026-07-24): the ~1-week reversal at lag 6
    // is the strongest daily-return signal; on weekly/monthly bars the lag-1
    // reversal (weekly mean AC −0.11) dominates; on hourly bars lag 7 (one
    // trading day of 60m bars, +0.02 momentum echo) is the strongest.
    { key: "lag", label: "Lag (bars)", default: 6, defaultByFrequency: { hourly: 7, weekly: 1, monthly: 1 }, min: 1, max: 60 },
    { key: "window", label: "Window", default: 63, min: 20, max: 500 },
    { key: "rsiPeriod", label: "RSI Period", default: 14, min: 2, max: 100 },
  ],
  colorKeys: ["autocorr_line", "autocorr_band", "autocorr_zero"],
  renderPane: (ctx, bars, p) => {
    const src = AUTOCORR_SOURCES[p.source]?.src ?? "returns";
    const data = computeRollingAutocorr(bars, src, p.lag, p.window, p.rsiPeriod);
    if (!data.length) return;
    const srcLabel = src === "returns" ? "ret" : src === "rsi" ? `RSI${p.rsiPeriod}` : `ΔRSI${p.rsiPeriod}`;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.autocorr_line,
      lineWidth: 1,
      title: `AC ${srcLabel} k=${p.lag} w=${p.window}${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    const f = data[0].time;
    const l = data[data.length - 1].time;
    // ±1.96/√pairs: white-noise 95% significance band for the window size.
    const sig = 1.96 / Math.sqrt(Math.max(1, p.window - p.lag));
    ctx.refLine(sig, ctx.colors.autocorr_band, f, l);
    ctx.refLine(-sig, ctx.colors.autocorr_band, f, l);
    ctx.refLine(0, ctx.colors.autocorr_zero, f, l);
  },
};

// ─────────────────────────────────────────────────────────────────────────
// Overlay indicators (drawn on the price chart)
// ─────────────────────────────────────────────────────────────────────────

/** Split a trend-tagged series into up/down line data with whitespace gaps so
 *  a single logical line renders in two colors (one series per trend side). */
function splitByTrend(pts: { time: string; value: number; trend: 1 | -1 }[]): {
  up: LinePoint[];
  down: LinePoint[];
} {
  const up: LinePoint[] = [];
  const down: LinePoint[] = [];
  for (const pt of pts) {
    const t = pt.time as unknown as Time;
    up.push(pt.trend === 1 ? { time: t, value: pt.value } : { time: t });
    down.push(pt.trend === -1 ? { time: t, value: pt.value } : { time: t });
  }
  return { up, down };
}

const SUPERTREND: IndicatorDef = {
  id: "supertrend",
  label: "Supertrend",
  category: "Trend",
  renderTarget: "overlay",
  params: [
    { key: "period", label: "ATR Period", default: 10, min: 1, max: 100 },
    { key: "mult", label: "Multiplier", default: 3, min: 0.5, max: 20, step: 0.5 },
  ],
  colorKeys: ["supertrend_up", "supertrend_down"],
  renderOverlay: (ctx, bars, p) => {
    const st = computeSupertrend(bars, p.period, p.mult);
    if (!st.length) return;
    const { up, down } = splitByTrend(st);
    const upS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.supertrend_up,
      lineWidth: 2,
      title: `Supertrend ${p.period},${p.mult}`,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    upS.setData(up);
    ctx.register(upS);
    const dnS = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.supertrend_down,
      lineWidth: 2,
      title: "",
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    dnS.setData(down);
    ctx.register(dnS);
  },
};

const PSAR: IndicatorDef = {
  id: "psar",
  label: "Parabolic SAR",
  category: "Trend",
  renderTarget: "overlay",
  params: [
    { key: "step", label: "Step", default: 0.02, min: 0.001, max: 0.2, step: 0.001 },
    { key: "max", label: "Max Step", default: 0.2, min: 0.05, max: 1, step: 0.05 },
  ],
  colorKeys: ["psar_up", "psar_down"],
  renderOverlay: (ctx, bars, p) => {
    const psar = computePSAR(bars, p.step, p.max);
    if (!psar.length) return;
    // Dot markers only (no connecting line) — up dots below price, down above.
    const mk = (trend: 1 | -1, color: string, title: string) => {
      const data: LinePoint[] = psar.map((pt) =>
        pt.trend === trend
          ? { time: pt.time as unknown as Time, value: pt.value }
          : { time: pt.time as unknown as Time },
      );
      const s = ctx.chart.addSeries(LineSeries, {
        color,
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 1.5,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false,
        title,
      });
      s.setData(data);
      ctx.register(s);
    };
    mk(1, ctx.colors.psar_up, `PSAR`);
    mk(-1, ctx.colors.psar_down, "");
  },
};

const KELTNER: IndicatorDef = {
  id: "keltner",
  label: "Keltner Channels",
  lookback: (p) => (p.atrPeriod && p.atrPeriod !== p.period ? [p.period, { bars: p.atrPeriod, label: "ATR" }] : p.period),
  category: "Volatility",
  renderTarget: "overlay",
  params: [
    { key: "period", label: "EMA Period", default: 20, min: 2, max: 200 },
    { key: "mult", label: "ATR Mult", default: 2, min: 0.5, max: 10, step: 0.5 },
    { key: "atrPeriod", label: "ATR Period", default: 10, min: 1, max: 100 },
  ],
  colorKeys: ["keltner_basis", "keltner_band"],
  renderOverlay: (ctx, bars, p) => {
    const { basis, upper, lower } = computeKeltner(bars, p.period, p.mult, p.atrPeriod);
    if (!basis.length) return;
    const b = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.keltner_basis,
      lineWidth: 1,
      title: `KC ${p.period},${p.mult}${ctx.baseLabel}`,
      lineStyle: LineStyle.LargeDashed,
    });
    b.setData(asLine(basis));
    ctx.register(b);
    for (const [data, title] of [
      [upper, "KC Upper"],
      [lower, "KC Lower"],
    ] as [{ time: string; value: number }[], string][]) {
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors.keltner_band,
        lineWidth: 1,
        title,
        lineStyle: LineStyle.Dotted,
      });
      s.setData(asLine(data));
      ctx.register(s);
    }
  },
};

// Numeric-option → SmoothType maps (matching the Pine ma() options) + shared
// smoothing params, used by both the percent-rank sub-pane and this overlay.
const SRC_SMOOTH: SmoothType[] = ["None", "SMA", "EMA", "RMA", "WMA", "HMA"];
const OUT_SMOOTH: SmoothType[] = ["None", "SMA", "EMA", "WMA"];
const smoothOf = (p: Record<string, number>) => ({
  srcType: SRC_SMOOTH[Math.round(p.srcSmooth)] ?? "None",
  srcLen: p.srcSmoothLen,
  outType: OUT_SMOOTH[Math.round(p.outSmooth)] ?? "None",
  outLen: p.outSmoothLen,
});
const SMOOTH_PARAMS: IndicatorParam[] = [
  { key: "srcSmooth", label: "Src smooth", default: 0, min: 0, max: 5, options: SRC_SMOOTH.map((s, i) => ({ value: i, label: s })) },
  { key: "srcSmoothLen", label: "Src len", default: 5, min: 2, max: 200 },
  { key: "outSmooth", label: "Out smooth", default: 0, min: 0, max: 3, options: OUT_SMOOTH.map((s, i) => ({ value: i, label: s })) },
  { key: "outSmoothLen", label: "Out len", default: 3, min: 2, max: 100 },
];

const PCTLBANDS: IndicatorDef = {
  id: "pctlbands",
  label: "Percentile Bands",
  category: "Quant",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    { key: "window", label: "Lookback", default: 252, min: 20, max: 2520, defaultByFrequency: { weekly: 52, monthly: 36 } },
    { key: "upperPct", label: "Upper %ile", default: 80, min: 50, max: 100 },
    { key: "midPct", label: "Mid %ile", default: 50, min: 0, max: 100 },
    { key: "lowerPct", label: "Lower %ile", default: 20, min: 0, max: 50 },
    { key: "method", label: "Method", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Linear interp" }, { value: 1, label: "Nearest rank" }] },
    ...SMOOTH_PARAMS,
  ],
  colorKeys: ["pctlbands_upper", "pctlbands_mid", "pctlbands_lower"],
  renderOverlay: (ctx, bars, p) => {
    // Raw percentile VALUES in the source's own units — drawn on the price pane.
    const r = computePercentRankBands(bars, p.window, p.upperPct, p.midPct, p.lowerPct, p.method >= 1 ? "nearest" : "linear", smoothOf(p));
    if (!r.hiRaw.length) return;
    const line = (data: { time: string; value: number }[], colorKey: string, title: string, dashed = false) => {
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors[colorKey], lineWidth: 1, title,
        ...(dashed ? { lineStyle: LineStyle.LargeDashed, crosshairMarkerVisible: false } : {}),
      });
      s.setData(asLine(data));
      ctx.register(s);
    };
    line(r.hiRaw, "pctlbands_upper", `P${p.upperPct} ${p.window}${ctx.baseLabel}`);
    line(r.midRaw, "pctlbands_mid", `P${p.midPct}`, true);
    line(r.loRaw, "pctlbands_lower", `P${p.lowerPct}`);
  },
};

const DONCHIAN: IndicatorDef = {
  id: "donchian",
  label: "Donchian Channels",
  category: "Volatility",
  renderTarget: "overlay",
  params: [{ key: "period", label: "Period", default: 20, min: 2, max: 300 }],
  colorKeys: ["donchian_upper", "donchian_lower", "donchian_mid"],
  renderOverlay: (ctx, bars, p) => {
    const { upper, lower, mid } = computeDonchian(bars, p.period);
    if (!upper.length) return;
    const u = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.donchian_upper,
      lineWidth: 1,
      title: `Donchian ${p.period} Up${ctx.baseLabel}`,
    });
    u.setData(asLine(upper));
    ctx.register(u);
    const lw = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.donchian_lower,
      lineWidth: 1,
      title: "Donchian Low",
    });
    lw.setData(asLine(lower));
    ctx.register(lw);
    const m = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.donchian_mid,
      lineWidth: 1,
      title: "Donchian Mid",
      lineStyle: LineStyle.LargeDashed,
      crosshairMarkerVisible: false,
    });
    m.setData(asLine(mid));
    ctx.register(m);
  },
};

/** Generate the next `count` weekday date strings (YYYY-MM-DD) after `last`.
 *  Used to project Ichimoku's leading spans forward past the last bar. */
function futureWeekdays(last: string, count: number): string[] {
  const out: string[] = [];
  const d = new Date(last + "T00:00:00Z");
  while (out.length < count) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day === 0 || day === 6) continue;
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const ICHIMOKU: IndicatorDef = {
  id: "ichimoku",
  label: "Ichimoku Cloud",
  // Displacement shifts forward — not a lookback.
  lookback: (p) => [
    { bars: p.conv, label: "conv" },
    { bars: p.base, label: "base" },
    { bars: p.spanB, label: "spanB" },
  ],
  category: "Trend",
  renderTarget: "overlay",
  params: [
    { key: "conv", label: "Conversion", default: 9, min: 1, max: 100 },
    { key: "base", label: "Base", default: 26, min: 1, max: 200 },
    { key: "spanB", label: "Lead Span B", default: 52, min: 1, max: 300 },
    { key: "displacement", label: "Displacement", default: 26, min: 0, max: 100 },
  ],
  colorKeys: [
    "ichimoku_conversion",
    "ichimoku_base",
    "ichimoku_lead_a",
    "ichimoku_lead_b",
    "ichimoku_lagging",
  ],
  // Each Ichimoku line and the cloud can be shown/hidden independently.
  components: [
    { key: "tenkan", label: "Tenkan", colorKey: "ichimoku_conversion" },
    { key: "kijun", label: "Kijun", colorKey: "ichimoku_base" },
    { key: "senkouA", label: "Senkou A", colorKey: "ichimoku_lead_a" },
    { key: "senkouB", label: "Senkou B", colorKey: "ichimoku_lead_b" },
    { key: "chikou", label: "Chikou", colorKey: "ichimoku_lagging" },
    { key: "cloud", label: "Cloud", colorKey: "ichimoku_lead_a" },
  ],
  renderOverlay: (ctx, bars, p) => {
    const ich = computeIchimoku(bars, p.conv, p.base, p.spanB, p.displacement);
    if (!ich.conversion.length) return;
    const disp = p.displacement;
    const hidden = ctx.hiddenParts ?? new Set<string>();

    const dates = bars.map((b) => b.time);
    const dateIndex = new Map(dates.map((t, i) => [t, i]));
    const allDates = disp > 0 ? [...dates, ...futureWeekdays(dates[dates.length - 1], disp)] : dates;

    // Shift a series forward (leads) or backward (lagging) along the date axis.
    const shift = (arr: { time: string; value: number }[], by: number): LinePoint[] => {
      const out: LinePoint[] = [];
      for (const pt of arr) {
        const idx = dateIndex.get(pt.time);
        if (idx === undefined) continue;
        const ni = idx + by;
        const t = ni >= 0 && ni < allDates.length ? allDates[ni] : undefined;
        if (t) out.push({ time: t as unknown as Time, value: pt.value });
      }
      return out;
    };

    // `visible=false` keeps the series (so the cloud primitive still has a
    // carrier + price scale) but hides its line — used when the cloud is shown
    // while its Senkou A line is toggled off.
    const draw = (data: LinePoint[], color: string, title: string, style?: LineStyle, visible = true) => {
      if (!data.length) return undefined;
      const s = ctx.chart.addSeries(LineSeries, {
        color,
        lineWidth: 1,
        title,
        lastValueVisible: false,
        priceLineVisible: false,
        lineVisible: visible,
        ...(style !== undefined ? { lineStyle: style } : {}),
      });
      s.setData(data);
      ctx.register(s);
      return s;
    };

    const leadAData = shift(ich.leadA, disp);
    const leadBData = shift(ich.leadB, disp);

    if (!hidden.has("tenkan")) draw(asLine(ich.conversion), ctx.colors.ichimoku_conversion, `Tenkan ${p.conv}${ctx.baseLabel}`);
    if (!hidden.has("kijun")) draw(asLine(ich.base), ctx.colors.ichimoku_base, `Kijun ${p.base}`);
    if (!hidden.has("chikou")) draw(shift(ich.lagging, -disp), ctx.colors.ichimoku_lagging, "Chikou", LineStyle.Dotted);
    if (!hidden.has("senkouB")) draw(leadBData, ctx.colors.ichimoku_lead_b, "Senkou B", LineStyle.Solid);

    // Senkou A doubles as the cloud primitive's carrier — draw it (possibly
    // line-hidden) whenever either it or the cloud is visible.
    const wantSenkouA = !hidden.has("senkouA");
    const wantCloud = !hidden.has("cloud");
    const leadASeries = (wantSenkouA || wantCloud)
      ? draw(leadAData, ctx.colors.ichimoku_lead_a, "Senkou A", LineStyle.Solid, wantSenkouA)
      : undefined;

    // Fill the kumo cloud between the two leading spans (behind the lines).
    if (wantCloud && leadASeries && leadAData.length > 1 && leadBData.length > 1) {
      const cloud = new IchimokuCloudPrimitive(
        leadAData as unknown as CloudPoint[],
        leadBData as unknown as CloudPoint[],
      );
      (leadASeries as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(cloud);
    }
  },
};

// ─────────────────────────────────────────────────────────────────────────
// Adaptive / regime overlays (close-only — work on ratio panes too)
// ─────────────────────────────────────────────────────────────────────────

const barsToCloses = (bars: OhlcBar[]) => bars.map((b) => ({ time: b.time, value: b.close }));

/** Hex "#rrggbb" → rgba() at the given opacity. */
function hexA(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const v = parseInt(m[1], 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
}

const KALMAN: IndicatorDef = {
  id: "kalman",
  label: "Kalman Trend",
  category: "Adaptive / Regime",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    // W acts like an adaptive MA length: q_level = R/W², q_slope = R/W⁴.
    { key: "window", label: "Window (bars)", default: 60, min: 5, max: 500 },
    { key: "bandMult", label: "Band σ", default: 2, min: 0.5, max: 4, step: 0.5 },
  ],
  colorKeys: ["kalman_line", "kalman_band"],
  renderOverlay: (ctx, bars, p) => {
    const res = computeKalmanTrend(barsToCloses(bars), p.window, p.bandMult);
    if (!res.trend.length) return;
    const t = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.kalman_line,
      lineWidth: 2,
      title: `Kalman ${p.window}${ctx.baseLabel}`,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    t.setData(asLine(res.trend));
    ctx.register(t);
    for (const [data, title] of [[res.upper, "Kalman Up"], [res.lower, "Kalman Low"]] as const) {
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors.kalman_band,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        title,
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
      });
      s.setData(asLine(data));
      ctx.register(s);
    }
  },
};

const CUSUM_CP: IndicatorDef = {
  id: "cusumcp",
  label: "Change Points (CUSUM)",
  category: "Adaptive / Regime",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    { key: "k", label: "Drift k", default: 0.5, min: 0.1, max: 2, step: 0.1 },
    { key: "h", label: "Threshold h", default: 5, min: 1, max: 20, step: 0.5 },
    { key: "baseWin", label: "Baseline HL", default: 100, min: 20, max: 500 },
  ],
  colorKeys: ["cusum_mean_up", "cusum_mean_down", "cusum_vol_up", "cusum_vol_down"],
  renderOverlay: (ctx, bars, p) => {
    const cps = computeCusumChangePoints(barsToCloses(bars), p.k, p.h, p.baseWin);
    if (!cps.length) return;
    // Invisible carrier at the closes so markers pin to price bars.
    const carrier = ctx.chart.addSeries(LineSeries, {
      color: "rgba(0,0,0,0)",
      lineVisible: false,
      title: "",
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    carrier.setData(asLine(barsToCloses(bars)));
    ctx.register(carrier);
    const style: Record<string, { color: string; shape: "arrowUp" | "arrowDown" | "circle"; position: "aboveBar" | "belowBar"; text: string }> = {
      meanUp: { color: ctx.colors.cusum_mean_up, shape: "arrowUp", position: "belowBar", text: "μ+" },
      meanDown: { color: ctx.colors.cusum_mean_down, shape: "arrowDown", position: "aboveBar", text: "μ−" },
      volUp: { color: ctx.colors.cusum_vol_up, shape: "circle", position: "aboveBar", text: "σ+" },
      volDown: { color: ctx.colors.cusum_vol_down, shape: "circle", position: "belowBar", text: "σ−" },
    };
    const markers: SeriesMarker<Time>[] = cps.map((cp) => ({
      time: cp.time as unknown as Time,
      position: style[cp.kind].position,
      color: style[cp.kind].color,
      shape: style[cp.kind].shape,
      text: style[cp.kind].text,
      size: 1,
    }));
    createSeriesMarkers(carrier, markers);
  },
};

const HMM_REGIME: IndicatorDef = {
  id: "hmmregime",
  label: "HMM Regimes",
  category: "Adaptive / Regime",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    {
      key: "states",
      label: "States",
      default: 3,
      min: 2,
      max: 3,
      options: [
        { value: 2, label: "2 (bear/bull)" },
        { value: 3, label: "3 (bear/chop/bull)" },
      ],
    },
    { key: "alpha", label: "Shade %", default: 12, min: 3, max: 40 },
    // Anti-flicker: regime runs shorter than this many bars are absorbed into
    // their neighbor, so one-day blips don't repaint the background.
    { key: "minRun", label: "Min run (bars)", default: 5, min: 1, max: 60 },
  ],
  colorKeys: ["hmm_bear", "hmm_chop", "hmm_bull"],
  renderOverlay: (ctx, bars, p) => {
    const res = computeHmmRegimes(barsToCloses(bars), p.states);
    if (!res || !res.points.length) return;
    // Min-run smoothing: absorb short runs into the PRECEDING regime (repeat
    // until stable — merges can create new short runs). Reassigned bars keep
    // an honest confidence via the full posterior (probs[newState]).
    const minRun = Math.max(1, Math.round(p.minRun ?? 1));
    if (minRun > 1) {
      const st = res.points.map((pt) => pt.state);
      for (let pass = 0, changed = true; changed && pass < 20; pass++) {
        changed = false;
        for (let i = 0; i < st.length; ) {
          let j = i + 1; // ≥1 step even for a NaN state
          while (j < st.length && st[j] === st[i]) j++;
          const fill = i > 0 ? st[i - 1] : j < st.length ? st[j] : null;
          if (j - i < minRun && fill !== null && fill !== st[i]) {
            for (let k = i; k < j; k++) st[k] = fill;
            changed = true;
          }
          i = j;
        }
      }
      res.points = res.points.map((pt, i) =>
        st[i] === pt.state ? pt : { ...pt, state: st[i], prob: pt.probs[st[i]] ?? pt.prob },
      );
    }
    const a = Math.max(0.03, Math.min(0.4, p.alpha / 100));
    const stateColor = (s: number): string => {
      if (p.states === 2) return s === 0 ? ctx.colors.hmm_bear : ctx.colors.hmm_bull;
      return s === 0 ? ctx.colors.hmm_bear : s === 1 ? ctx.colors.hmm_chop : ctx.colors.hmm_bull;
    };
    const last = res.points[res.points.length - 1];
    // Full-height translucent columns on a dedicated 0–1 scale: bar height =
    // posterior probability of the assigned state (uncertainty reads as
    // shorter bars), color = regime.
    const shade = ctx.chart.addSeries(HistogramSeries, {
      priceScaleId: "hmm-shade",
      base: 0,
      title: `HMM ${res.labels[last.state]}`,
      lastValueVisible: false,
      priceLineVisible: false,
      color: hexA(stateColor(last.state), a),
      priceFormat: { type: "custom", formatter: (v: number) => `${Math.round(v * 100)}%` },
    });
    shade.setData(res.points.map((pt) => ({
      time: pt.time as unknown as Time,
      value: pt.prob,
      color: hexA(stateColor(pt.state), a),
    })));
    try { shade.priceScale().applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false }); } catch {}
    ctx.register(shade);
  },
};

// ── The registry ──
// ── Quant / mean-reversion panes (close-only, see quantIndicators.ts) ──

const simpleLinePane = (
  compute: (bars: OhlcBar[], p: Record<string, number>) => { time: string | number; value: number }[],
  colorKey: string,
  title: (p: Record<string, number>) => string,
  refs?: (p: Record<string, number>) => { level: number; colorKey?: string }[],
) => (ctx: PaneRenderCtx, bars: OhlcBar[], p: Record<string, number>): void => {
  const data = compute(bars, p);
  if (!data.length) return;
  const s = ctx.chart.addSeries(LineSeries, {
    color: ctx.colors[colorKey],
    lineWidth: 1,
    title: `${title(p)}${ctx.baseLabel}`,
  });
  s.setData(asLine(data as { time: string; value: number }[]));
  ctx.register(s);
  if (data.length >= 2 && refs) {
    const f = String(data[0].time), l = String(data[data.length - 1].time);
    for (const r of refs(p)) {
      ctx.refLine(r.level, r.colorKey ? ctx.colors[r.colorKey] : "rgba(255,255,255,0.15)", f, l);
    }
  }
};

const ZSCORE: IndicatorDef = {
  id: "zscore",
  label: "Rolling Z-Score",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["zscore_line", "zscore_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingZScore(bars, p.window),
    "zscore_line",
    (p) => `Z ${p.window}`,
    () => [{ level: 0 }, { level: 2, colorKey: "zscore_ref" }, { level: -2, colorKey: "zscore_ref" }],
  ),
};

const PCTRANK: IndicatorDef = {
  id: "pctrank",
  label: "Percentile Rank",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 252, min: 20, max: 2520, defaultByFrequency: { weekly: 52, monthly: 36 } }],
  colorKeys: ["pctrank_line", "pctrank_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingPercentile(bars, p.window),
    "pctrank_line",
    (p) => `PctRank ${p.window}`,
    () => [{ level: 50 }, { level: 90, colorKey: "pctrank_ref" }, { level: 10, colorKey: "pctrank_ref" }],
  ),
};

const ROBUST_Z: IndicatorDef = {
  id: "robustz",
  label: "Robust Z-Score (MAD)",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["robustz_line", "robustz_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeRobustZScore(bars, p.window),
    "robustz_line",
    (p) => `RobustZ ${p.window}`,
    () => [{ level: 0 }, { level: 3.5, colorKey: "robustz_ref" }, { level: -3.5, colorKey: "robustz_ref" }],
  ),
};

const MINMAX: IndicatorDef = {
  id: "minmax",
  label: "Min-Max Normalize",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 5, max: 2520, defaultByFrequency: { weekly: 52, monthly: 24 } }],
  colorKeys: ["minmax_line", "minmax_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeMinMaxNorm(bars, p.window),
    "minmax_line",
    (p) => `MinMax ${p.window}`,
    () => [{ level: 50 }, { level: 80, colorKey: "minmax_ref" }, { level: 20, colorKey: "minmax_ref" }],
  ),
};

const REG_RESID: IndicatorDef = {
  id: "regresid",
  label: "Regression Residual",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 10, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["regresid_line", "regresid_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeRegResidual(bars, p.window),
    "regresid_line",
    (p) => `Resid ${p.window}`,
    () => [{ level: 0, colorKey: "regresid_zero" }],
  ),
};

const FRACDIFF: IndicatorDef = {
  id: "fracdiff",
  label: "Fractional Difference",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "d", label: "Order d", default: 0.4, min: 0.05, max: 1, step: 0.05 }],
  colorKeys: ["fracdiff_line", "fracdiff_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeFracDiff(bars, p.d),
    "fracdiff_line",
    (p) => `FracDiff d=${p.d}`,
    () => [{ level: 0, colorKey: "fracdiff_zero" }],
  ),
};

// ── Distribution-shape diagnostics (Statistics) + robust position/dynamics (Quant) ──

const SKEW: IndicatorDef = {
  id: "skew",
  label: "Rolling Skewness",
  category: "Statistics",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 10, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["skew_line", "skew_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingSkew(bars, p.window),
    "skew_line",
    (p) => `Skew ${p.window}`,
    () => [{ level: 0, colorKey: "skew_zero" }],
  ),
};

const KURTOSIS: IndicatorDef = {
  id: "kurtosis",
  label: "Rolling Kurtosis",
  category: "Statistics",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 10, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["kurt_line", "kurt_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingKurtosis(bars, p.window),
    "kurt_line",
    (p) => `Kurt ${p.window}`,
    // Excess kurtosis: 0 = normal tails, >0 = fatter (σ-bands understate extremes).
    () => [{ level: 0, colorKey: "kurt_zero" }],
  ),
};

const ENTROPY: IndicatorDef = {
  id: "entropy",
  label: "Rolling Entropy",
  category: "Statistics",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "window", label: "Window", default: 63, min: 16, max: 1000, defaultByFrequency: { weekly: 26, monthly: 16 } },
    { key: "bins", label: "Bins", default: 8, min: 3, max: 32 },
  ],
  colorKeys: ["entropy_line", "entropy_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingEntropy(bars, p.window, p.bins),
    "entropy_line",
    (p) => `Entropy ${p.window}`,
    // Normalized 0–1; 0.5 divides "ordered/trending" from "disordered/choppy".
    () => [{ level: 0.5, colorKey: "entropy_ref" }],
  ),
};

const WINSOR_Z: IndicatorDef = {
  id: "winsorz",
  label: "Winsorized Z-Score",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [
    { key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } },
    { key: "clipPct", label: "Clip %", default: 5, min: 1, max: 25 },
  ],
  colorKeys: ["winsorz_line", "winsorz_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeWinsorizedZScore(bars, p.window, p.clipPct),
    "winsorz_line",
    (p) => `WinsZ ${p.window}`,
    () => [{ level: 0 }, { level: 2, colorKey: "winsorz_ref" }, { level: -2, colorKey: "winsorz_ref" }],
  ),
};

const IQR_POS: IndicatorDef = {
  id: "iqrpos",
  label: "IQR Position",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [{ key: "window", label: "Window", default: 63, min: 5, max: 2520, defaultByFrequency: { weekly: 52, monthly: 24 } }],
  colorKeys: ["iqrpos_line", "iqrpos_band", "iqrpos_fence"],
  renderPane: simpleLinePane(
    (bars, p) => computeIqrPosition(bars, p.window),
    "iqrpos_line",
    (p) => `IQRpos ${p.window}`,
    // Q1/Q3 at 0/100; Tukey fences (Q±1.5·IQR) at 250 / −150.
    () => [{ level: 0, colorKey: "iqrpos_band" }, { level: 100, colorKey: "iqrpos_band" }, { level: 250, colorKey: "iqrpos_fence" }, { level: -150, colorKey: "iqrpos_fence" }],
  ),
};

const PERSISTENCE: IndicatorDef = {
  id: "persistence",
  label: "Band Persistence",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } },
    { key: "pct", label: "Band %", default: 20, min: 5, max: 45 },
  ],
  colorKeys: ["persistence_pos", "persistence_neg", "persistence_zero"],
  renderPane: (ctx, bars, p) => {
    const data = computePersistence(bars, p.window, p.pct);
    if (!data.length) return;
    // Signed run-length histogram: +N bars stuck in the high band, −N in the low.
    const hist = ctx.chart.addSeries(HistogramSeries, { title: `Persistence ${p.window}${ctx.baseLabel}`, priceLineVisible: false });
    hist.setData(data.map((d) => ({
      time: d.time as unknown as Time,
      value: d.value,
      color: d.value >= 0 ? ctx.colors.persistence_pos : ctx.colors.persistence_neg,
    })));
    ctx.register(hist);
    ctx.refLine(0, ctx.colors.persistence_zero, String(data[0].time), String(data[data.length - 1].time));
  },
};

const PCTL_DISP: IndicatorDef = {
  id: "pctldisp",
  label: "Percentile Dispersion",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [
    { key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } },
    { key: "hiPct", label: "Upper %", default: 90, min: 55, max: 99 },
    { key: "loPct", label: "Lower %", default: 10, min: 1, max: 45 },
  ],
  colorKeys: ["pctldisp_line", "pctldisp_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computePctileDispersion(bars, p.window, p.hiPct, p.loPct),
    "pctldisp_line",
    (p) => `Disp ${p.hiPct}-${p.loPct} ${p.window}`,
    // Robust % volatility — no natural fixed threshold; zero baseline only.
    () => [{ level: 0, colorKey: "pctldisp_ref" }],
  ),
};

const RANK_ROC: IndicatorDef = {
  id: "rankroc",
  label: "Rank Rate-of-Change",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "window", label: "Window", default: 63, min: 5, max: 1000, defaultByFrequency: { weekly: 26, monthly: 12 } },
    { key: "lookback", label: "Lookback", default: 10, min: 1, max: 200, defaultByFrequency: { weekly: 4, monthly: 3 } },
  ],
  colorKeys: ["rankroc_line", "rankroc_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeRankRoc(bars, p.window, p.lookback),
    "rankroc_line",
    (p) => `RankROC ${p.window}/${p.lookback}`,
    () => [{ level: 0, colorKey: "rankroc_zero" }],
  ),
};

const PRPCTL: IndicatorDef = {
  id: "prpctl",
  label: "Percent Rank + Percentiles",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "window", label: "Lookback", default: 252, min: 20, max: 2520, defaultByFrequency: { weekly: 52, monthly: 36 } },
    { key: "upperPct", label: "Upper %ile", default: 80, min: 50, max: 100 },
    { key: "midPct", label: "Mid %ile", default: 50, min: 0, max: 100 },
    { key: "lowerPct", label: "Lower %ile", default: 20, min: 0, max: 50 },
    { key: "method", label: "Method", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Linear interp" }, { value: 1, label: "Nearest rank" }] },
    ...SMOOTH_PARAMS,
  ],
  colorKeys: ["prpctl_rank", "prpctl_src", "prpctl_upper", "prpctl_mid", "prpctl_lower", "prpctl_ref"],
  outputs: [
    { key: "rank", label: "PctRank" }, { key: "upper", label: "Upper %ile" }, { key: "mid", label: "Mid %ile" },
    { key: "lower", label: "Lower %ile" }, { key: "src", label: "Source (norm)" },
  ],
  renderPane: (ctx, bars, p) => {
    const r = computePercentRankBands(bars, p.window, p.upperPct, p.midPct, p.lowerPct, p.method >= 1 ? "nearest" : "linear", smoothOf(p));
    if (!r.pr.length) return;
    const add = (data: { time: string; value: number }[], colorKey: string, title: string, key: string, width = 1) => {
      if (!data.length) return;
      const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors[colorKey], lineWidth: width as any, title });
      s.setData(asLine(data));
      ctx.register(s, key);
    };
    // Percent rank first = crosshair/value-sync anchor; bands + source share the axis (normalized 0-100).
    add(r.pr, "prpctl_rank", `PctRank ${p.window}${ctx.baseLabel}`, "rank", 2);
    add(r.hiN, "prpctl_upper", `P${p.upperPct}`, "upper");
    add(r.midN, "prpctl_mid", `P${p.midPct}`, "mid");
    add(r.loN, "prpctl_lower", `P${p.lowerPct}`, "lower");
    add(r.srcN, "prpctl_src", "Source (norm)", "src");
    const f = String(r.pr[0].time), l = String(r.pr[r.pr.length - 1].time);
    ctx.refLine(p.upperPct, ctx.colors.prpctl_ref, f, l);
    ctx.refLine(p.midPct, "rgba(255,255,255,0.15)", f, l);
    ctx.refLine(p.lowerPct, ctx.colors.prpctl_ref, f, l);
  },
};

const REALIZED_VOL: IndicatorDef = {
  id: "realizedvol",
  label: "Realized Vol (ann. %)",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "window",
  params: [
    { key: "window", label: "Window", default: 21, min: 5, max: 504, defaultByFrequency: { weekly: 13, monthly: 12 } },
    // The alert engine's hist_vol annualizes by `annual` (252 unless given) on any bars (docs/indicator-gaps-plan.md §3.1).
    { key: "ppy", label: "Bars per year (0 = by spacing)", default: 0, min: 0, max: 20000 },
  ],
  colorKeys: ["realizedvol_line"],
  renderPane: (ctx, bars, p) => {
    // Annualization follows the COMPUTE frequency (weekly bars → √52), unless a number is given.
    const ppy = p.ppy > 0 ? p.ppy : bars.length >= 2 && typeof bars[0].time === "string" && typeof bars[1].time === "string"
      ? (() => {
          const gap = (new Date(bars[bars.length - 1].time as string).getTime() - new Date(bars[0].time as string).getTime()) / 86400000 / Math.max(1, bars.length - 1);
          return gap > 20 ? 12 : gap > 4 ? 52 : 252;
        })()
      : 252;
    simpleLinePane(
      (b, pp) => computeRealizedVol(b, pp.window, ppy),
      "realizedvol_line",
      (pp) => `RVol ${pp.window}`,
    )(ctx, bars, p);
  },
};

const DRAWDOWN: IndicatorDef = {
  id: "drawdown",
  label: "Rolling Drawdown %",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "window", label: "Window", default: 252, min: 10, max: 2520, defaultByFrequency: { weekly: 52, monthly: 36 } }],
  colorKeys: ["drawdown_line"],
  renderPane: simpleLinePane(
    (bars, p) => computeRollingDrawdown(bars, p.window),
    "drawdown_line",
    (p) => `DD ${p.window}`,
    () => [{ level: 0 }],
  ),
};

const BB_PCTB: IndicatorDef = {
  id: "bbpctb",
  label: "Bollinger %B",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "period", label: "Period", default: 20, min: 3, max: 200 },
    { key: "mult", label: "σ", default: 2, min: 0.5, max: 4, step: 0.5 },
  ],
  colorKeys: ["bbpctb_line", "bbpctb_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeBollingerPctB(bars, p.period, p.mult),
    "bbpctb_line",
    (p) => `%B ${p.period}`,
    () => [{ level: 1, colorKey: "bbpctb_ref" }, { level: 0.5 }, { level: 0, colorKey: "bbpctb_ref" }],
  ),
};

const BB_WIDTH: IndicatorDef = {
  id: "bbwidth",
  label: "BB Bandwidth %",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "period", label: "Period", default: 20, min: 3, max: 200 },
    { key: "mult", label: "σ", default: 2, min: 0.5, max: 4, step: 0.5 },
  ],
  colorKeys: ["bbwidth_line"],
  renderPane: simpleLinePane(
    (bars, p) => computeBollingerBandwidth(bars, p.period, p.mult),
    "bbwidth_line",
    (p) => `BBW ${p.period}`,
  ),
};

const HALF_LIFE: IndicatorDef = {
  id: "halflife",
  label: "AR(1) Half-Life",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "window", label: "Window", default: 126, min: 20, max: 1008, defaultByFrequency: { weekly: 52, monthly: 24 } }],
  colorKeys: ["halflife_line"],
  renderPane: simpleLinePane(
    (bars, p) => computeHalfLife(bars, p.window),
    "halflife_line",
    (p) => `HL ${p.window}`,
  ),
};

const HURST: IndicatorDef = {
  id: "hurst",
  label: "Hurst Exponent",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "window", label: "Window", default: 252, min: 48, max: 1008, defaultByFrequency: { weekly: 104, monthly: 60 } }],
  colorKeys: ["hurst_line", "hurst_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeHurst(bars, p.window),
    "hurst_line",
    (p) => `Hurst ${p.window}`,
    () => [{ level: 0.5, colorKey: "hurst_ref" }],
  ),
};

const EFF_RATIO: IndicatorDef = {
  id: "effratio",
  label: "Efficiency Ratio",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 20, min: 2, max: 200 }],
  colorKeys: ["effratio_line", "effratio_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeEfficiencyRatio(bars, p.period),
    "effratio_line",
    (p) => `ER ${p.period}`,
    () => [{ level: 0.3, colorKey: "effratio_ref" }],
  ),
};

const REG_SLOPE: IndicatorDef = {
  id: "regslope",
  label: "Regression Slope + R²",
  category: "Quant",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "window", label: "Window", default: 63, min: 10, max: 1008, defaultByFrequency: { weekly: 26, monthly: 12 } }],
  colorKeys: ["regslope_line", "regslope_r2"],
  outputs: [{ key: "slope", label: "Slope" }, { key: "r2", label: "R²" }],
  renderPane: (ctx, bars, p) => {
    const { slope, r2 } = computeRegSlope(bars, p.window);
    if (!slope.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.regslope_line,
      lineWidth: 1,
      title: `Slope ${p.window} (ann.%)${ctx.baseLabel}`,
    });
    s.setData(asLine(slope as { time: string; value: number }[]));
    ctx.register(s, "slope");
    ctx.refLine(0, "rgba(255,255,255,0.15)", String(slope[0].time), String(slope[slope.length - 1].time));
    // R² rides its own hidden bottom band (0–1 vs slope's % scale).
    const rs = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.regslope_r2,
      lineWidth: 1,
      title: "R²",
      priceScaleId: "regslope-r2",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    rs.setData(asLine(r2 as { time: string; value: number }[]));
    ctx.register(rs, "r2");
    try {
      rs.priceScale().applyOptions({ scaleMargins: { top: 0.72, bottom: 0.02 }, visible: false });
    } catch { /* scale may not exist yet */ }
  },
};

// ── Trend-vs-range regime detectors ──
const CHOPPINESS: IndicatorDef = {
  id: "choppiness",
  label: "Choppiness Index",
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 14, min: 2, max: 250, defaultByFrequency: { weekly: 10, monthly: 8 } }],
  colorKeys: ["chop_line", "chop_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeChoppiness(bars, p.period),
    "chop_line",
    (p) => `Chop ${p.period}`,
    // >61.8 choppy/ranging, <38.2 trending (Fibonacci guides).
    () => [{ level: 61.8, colorKey: "chop_ref" }, { level: 38.2, colorKey: "chop_ref" }],
  ),
};

const VHF: IndicatorDef = {
  id: "vhf",
  label: "Vertical Horizontal Filter",
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 28, min: 2, max: 250, defaultByFrequency: { weekly: 12, monthly: 8 } }],
  colorKeys: ["vhf_line", "vhf_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeVHF(bars, p.period),
    "vhf_line",
    (p) => `VHF ${p.period}`,
    // Higher = trending; ~0.35 is a common trend/range divider.
    () => [{ level: 0.35, colorKey: "vhf_ref" }],
  ),
};

const VORTEX: IndicatorDef = {
  id: "vortex",
  label: "Vortex Indicator",
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [{ key: "period", label: "Period", default: 14, min: 2, max: 200, defaultByFrequency: { weekly: 10, monthly: 8 } }],
  colorKeys: ["vortex_plus", "vortex_minus", "vortex_ref"],
  outputs: [{ key: "plus", label: "VI+" }, { key: "minus", label: "VI−" }],
  renderPane: (ctx, bars, p) => {
    const { plus, minus } = computeVortex(bars, p.period);
    if (!plus.length) return;
    const add = (data: { time: string; value: number }[], colorKey: string, title: string, key: string) => {
      const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors[colorKey], lineWidth: 1, title });
      s.setData(asLine(data));
      ctx.register(s, key);
    };
    add(plus, "vortex_plus", `VI+ ${p.period}${ctx.baseLabel}`, "plus");
    add(minus, "vortex_minus", "VI−", "minus");
    ctx.refLine(1, ctx.colors.vortex_ref, String(plus[0].time), String(plus[plus.length - 1].time));
  },
};

const TTM_SQUEEZE: IndicatorDef = {
  id: "ttmsqueeze",
  label: "TTM Squeeze",
  lookback: (p) => p.length,
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "length", label: "Length", default: 20, min: 5, max: 200, defaultByFrequency: { weekly: 20, monthly: 12 } },
    { key: "bbMult", label: "BB σ", default: 2, min: 1, max: 4, step: 0.5 },
    { key: "kcMult", label: "KC ATR", default: 1.5, min: 0.5, max: 4, step: 0.5 },
  ],
  colorKeys: ["ttm_up_strong", "ttm_up_weak", "ttm_dn_weak", "ttm_dn_strong", "ttm_sqz_on", "ttm_sqz_off", "ttm_zero"],
  renderPane: (ctx, bars, p) => {
    const { mom, sqzOn } = computeTTMSqueeze(bars, p.length, p.bbMult, p.kcMult);
    if (!mom.length) return;
    // Momentum histogram, 4-color: up rising / up falling / down falling / down rising.
    const hist = ctx.chart.addSeries(HistogramSeries, { title: `TTM Squeeze ${p.length}${ctx.baseLabel}`, priceLineVisible: false });
    hist.setData(mom.map((d, i) => {
      const prev = i > 0 ? mom[i - 1].value : d.value;
      const rising = d.value >= prev;
      const color = d.value >= 0
        ? (rising ? ctx.colors.ttm_up_strong : ctx.colors.ttm_up_weak)
        : (rising ? ctx.colors.ttm_dn_weak : ctx.colors.ttm_dn_strong);
      return { time: d.time as unknown as Time, value: d.value, color };
    }));
    ctx.register(hist);
    // Squeeze dots on the zero line — two invisible-line series give 2-color
    // per-bar point markers (amber = squeeze ON, gray = OFF).
    const dots = (on: boolean, colorKey: string) => {
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors[colorKey], lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      } as any);
      s.setData(mom.map((d, i) => (sqzOn[i] === on ? { time: d.time as unknown as Time, value: 0 } : { time: d.time as unknown as Time })));
      ctx.register(s);
    };
    dots(true, "ttm_sqz_on");
    dots(false, "ttm_sqz_off");
    ctx.refLine(0, ctx.colors.ttm_zero, String(mom[0].time), String(mom[mom.length - 1].time));
  },
};

const MA_SLOPE: IndicatorDef = {
  id: "maslope",
  label: "MA Slope",
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    { key: "period", label: "MA Period", default: 50, min: 2, max: 400 },
    {
      key: "maType",
      label: "Type",
      default: 1, // EMA
      min: 0,
      max: MA_TYPES.length - 1,
      options: MA_TYPES.map((t, i) => ({ value: i, label: t })),
    },
    { key: "lookback", label: "Slope Lookback", default: 3, min: 1, max: 30 },
  ],
  colorKeys: ["maslope_line", "maslope_zero"],
  renderPane: (ctx, bars, p) => {
    const maType = MA_TYPES[p.maType] ?? "EMA";
    const data = computeMaSlope(bars, maType, p.period, p.lookback).map((d) => ({ time: String(d.time), value: d.value }));
    if (!data.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.maslope_line,
      lineWidth: 1,
      title: `${maType} ${p.period} slope (bps/bar)${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    ctx.refLine(0, ctx.colors.maslope_zero, data[0].time, data[data.length - 1].time);
  },
};

// Shared TD Sequential / TD Combo marker renderer — count numbers pinned to
// price bars via an invisible close-carrier + createSeriesMarkers.
const renderTDMarkers = (ctx: OverlayRenderCtx, bars: OhlcBar[], seq: ReturnType<typeof computeTDSequential>) => {
  if (!seq.length) return;
  const carrier = ctx.chart.addSeries(LineSeries, {
    color: "rgba(0,0,0,0)", lineVisible: false, title: "",
    lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
  });
  carrier.setData(asLine(barsToCloses(bars)));
  ctx.register(carrier);
  const markers: SeriesMarker<Time>[] = seq.map((m) => {
    const buy = m.side === "buy";
    const done = (m.phase === "setup" && m.count === 9) || (m.phase === "countdown" && m.count === 13);
    const color = m.phase === "countdown"
      ? (buy ? ctx.colors.td_buy_cd : ctx.colors.td_sell_cd)
      : (m.perfected ? (buy ? ctx.colors.td_buy_perfect : ctx.colors.td_sell_perfect) : (buy ? ctx.colors.td_buy : ctx.colors.td_sell));
    return {
      time: m.time as unknown as Time,
      position: buy ? "belowBar" : "aboveBar",
      color,
      shape: done ? (buy ? "arrowUp" : "arrowDown") : "circle",
      text: String(m.count),
      size: done ? 2 : 0,
    } as SeriesMarker<Time>;
  });
  createSeriesMarkers(carrier, markers);
};

const TD_SEQ_PARAMS: IndicatorParam[] = [
  { key: "signalsOnly", label: "Show", default: 0, min: 0, max: 1, options: [{ value: 0, label: "All counts" }, { value: 1, label: "Signals only (9/13)" }] },
  { key: "aggressive", label: "Countdown", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Standard" }, { value: 1, label: "Aggressive (low/high)" }] },
];
const TD_COLOR_KEYS = ["td_buy", "td_buy_perfect", "td_buy_cd", "td_sell", "td_sell_perfect", "td_sell_cd"];

const TD_SEQUENTIAL: IndicatorDef = {
  id: "tdseq",
  label: "TD Sequential (DeMark)",
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    ...TD_SEQ_PARAMS,
    // DeMark's bar-8 rule, the alert engine's td_countdown default (docs/indicator-gaps-plan.md §3.1).
    { key: "deferral", label: "13th bar", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Next qualifying bar" }, { value: 1, label: "Needs bar 8 (DeMark, as alerts)" }] },
  ],
  colorKeys: TD_COLOR_KEYS,
  renderOverlay: (ctx, bars, p) => renderTDMarkers(ctx, bars, computeTDSequential(bars, p.signalsOnly, p.aggressive, 0, p.deferral)),
};

const TD_COMBO: IndicatorDef = {
  id: "tdcombo",
  label: "TD Combo (DeMark)",
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: TD_SEQ_PARAMS,
  colorKeys: TD_COLOR_KEYS,
  // Same Setup; STRICTER countdown (close≤low[-2] AND lower low AND lower close).
  renderOverlay: (ctx, bars, p) => renderTDMarkers(ctx, bars, computeTDSequential(bars, p.signalsOnly, p.aggressive, 1)),
};

const TDST: IndicatorDef = {
  id: "tdst",
  label: "TD Setup Trend (TDST)",
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  // The alert engine's tdst_* take the bars' own high and low unless hl='true_range' (docs/indicator-gaps-plan.md §3.1).
  params: [{ key: "trueHL", label: "Setup bars'", default: 1, min: 0, max: 1, options: [{ value: 1, label: "True high / low" }, { value: 0, label: "Own high / low (as alerts)" }] }],
  colorKeys: ["tdst_resistance", "tdst_support"],
  renderOverlay: (ctx, bars, p) => {
    const { resistance, support } = computeTDST(bars, p.trueHL);
    // Keyed, so support stays l1 when no buy setup has completed and there is no resistance line (it was read as l0).
    const stepped = (data: { time: string | number; value: number }[], colorKey: string, title: string, lineKey: string) => {
      if (!data.length) return;
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors[colorKey], lineWidth: 1, lineStyle: LineStyle.Dashed,
        lineType: 1 /* WithSteps */, title: `${title}${ctx.baseLabel}`,
        lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      });
      s.setData(asLine(data as { time: string; value: number }[]));
      ctx.register(s, lineKey);
    };
    stepped(resistance, "tdst_resistance", "TDST R", "l0");
    stepped(support, "tdst_support", "TDST S", "l1");
  },
};

const DEMARKER: IndicatorDef = {
  id: "demarker",
  label: "TD DeMarker (DeM)",
  category: "Oscillators",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "period",
  params: [{ key: "period", label: "Period", default: 13, min: 3, max: 100, defaultByFrequency: { weekly: 10, monthly: 8 } }],
  colorKeys: ["demarker_line", "demarker_ref"],
  renderPane: simpleLinePane(
    (bars, p) => computeDeMarker(bars, p.period),
    "demarker_line",
    (p) => `DeM ${p.period}`,
    () => [{ level: 0.7, colorKey: "demarker_ref" }, { level: 0.3, colorKey: "demarker_ref" }, { level: 0.5 }],
  ),
};

const TD_REI: IndicatorDef = {
  id: "tdrei",
  label: "TD REI (Range Expansion)",
  category: "Oscillators",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "period",
  params: [
    { key: "period", label: "Period", default: 5, min: 2, max: 100, defaultByFrequency: { weekly: 5, monthly: 4 } },
    // DeMark's range-expansion filter, the alert engine's td_rei default (docs/indicator-gaps-plan.md §3.1).
    { key: "filter", label: "Range filter", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Off (every bar counts)" }, { value: 1, label: "DeMark's (as alerts)" }] },
  ],
  colorKeys: ["tdrei_line", "tdrei_ref", "tdrei_zero"],
  renderPane: simpleLinePane(
    (bars, p) => computeTDREI(bars, p.period, p.filter),
    "tdrei_line",
    (p) => `REI ${p.period}`,
    () => [{ level: 0, colorKey: "tdrei_zero" }, { level: 40, colorKey: "tdrei_ref" }, { level: -40, colorKey: "tdrei_ref" }],
  ),
};

// ─────────────────────────────────────────────────────────────────────────
// Indicator Response — price response vs this stock's own comparable legs
// (the engine's ind_response_* and ind_response_legs through ./engine/charts;
// lib/responseAnalog.ts is the research pages' copy; docs/indicator-response-plan.md)
// ─────────────────────────────────────────────────────────────────────────

const INDRESP_SOURCE_PARAM: IndicatorParam = {
  key: "source", label: "Input", default: 0, min: 0, max: 6,
  options: RESPONSE_SOURCES.map((s) => ({ value: s.value, label: s.label })),
};
const INDRESP_SHARED_PARAMS: IndicatorParam[] = [
  INDRESP_SOURCE_PARAM,
  { key: "period", label: "Period", default: 14, min: 2, max: 200 },
  { key: "history", label: "History (bars)", default: 500, min: 50, max: 5000, defaultByFrequency: { weekly: 250, monthly: 60 } },
  { key: "reversal", label: "Reversal (0=auto)", default: 0, min: 0, max: 1000, step: 0.5 },
  { key: "tol", label: "Size tol", default: 0.2, min: 0, max: 0.9, step: 0.05 },
  { key: "minAnalogs", label: "Min analogs", default: 3, min: 1, max: 50 },
];
const indrespParams = (p: Record<string, number>) => ({
  history: p.history, reversal: p.reversal, tol: p.tol, minAnalogs: p.minAnalogs,
});

const INDRESP_SHOW: { value: number; label: string; key: ResponseLine; refs: { level: number; colorKey?: string }[] }[] = [
  { value: 0, label: "Response percentile (0–100)", key: "pctile", refs: [{ level: 20, colorKey: "indresp_ref" }, { level: 50 }, { level: 80, colorKey: "indresp_ref" }] },
  { value: 1, label: "Response ratio (cur ÷ median)", key: "ratio", refs: [{ level: 1 }, { level: 0.5, colorKey: "indresp_ref" }, { level: 1.5, colorKey: "indresp_ref" }] },
  { value: 2, label: "Price move this leg (%)", key: "pricePct", refs: [{ level: 0 }] },
  { value: 3, label: "Indicator move this leg", key: "legMove", refs: [] },
  { value: 4, label: "Analog legs found", key: "analogs", refs: [{ level: 3, colorKey: "indresp_ref" }] },
];

const IND_RESPONSE: IndicatorDef = {
  id: "indresp",
  label: "Indicator Response",
  category: "Transforms",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  multiInstanceParam: "history",
  params: [
    ...INDRESP_SHARED_PARAMS,
    { key: "show", label: "Plot", default: 0, min: 0, max: 4, options: INDRESP_SHOW.map((s) => ({ value: s.value, label: s.label })) },
  ],
  colorKeys: ["indresp_line", "indresp_ref"],
  renderPane: (ctx, bars, p) => {
    const show = INDRESP_SHOW.find((s) => s.value === p.show) ?? INDRESP_SHOW[0];
    const series = responseAnalogLine(bars, p.source, p.period, indrespParams(p), show.key);
    const data: { time: string; value: number }[] = [];
    bars.forEach((b, i) => { const v = series[i]; if (v != null && Number.isFinite(v)) data.push({ time: b.time, value: v }); });
    if (!data.length) return;
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.indresp_line,
      lineWidth: 1,
      title: `Resp ${show.key} ${responseSourceLabel(p.source, p.period)} h${p.history}${ctx.baseLabel}`,
    });
    s.setData(asLine(data));
    ctx.register(s);
    if (data.length >= 2) {
      const f = data[0].time, l = data[data.length - 1].time;
      for (const r of show.refs) ctx.refLine(r.level, r.colorKey ? ctx.colors[r.colorKey] : "rgba(255,255,255,0.15)", f, l);
    }
  },
};

const IND_RESPONSE_LEGS: IndicatorDef = {
  id: "indresplegs",
  label: "Indicator Response — past legs",
  category: "Transforms",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    ...INDRESP_SHARED_PARAMS,
    // Evaluate the comparison as of N bars ago ("what were the analogs then?").
    // The Response Legs panel's "Show on chart" button writes this.
    { key: "barsAgo", label: "As of (bars ago)", default: 0, min: 0, max: 5000 },
  ],
  colorKeys: ["indresp_analog", "indresp_sample", "indresp_current"],
  components: [
    { key: "starts", label: "Leg starts", colorKey: "indresp_analog" },
    { key: "samples", label: "Match points", colorKey: "indresp_sample" },
    { key: "paths", label: "Price paths", colorKey: "indresp_analog" },
  ],
  renderOverlay: (ctx, bars, p) => {
    const closes = bars.map((b) => b.close);
    const at = Math.max(0, bars.length - 1 - Math.max(0, Math.floor(p.barsAgo || 0)));
    const d = responseAnalogDetailOnBars(bars, p.source, p.period, indrespParams(p), at);
    if (!d || d.dir === 0 || d.legStart < 0) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const up = d.dir > 0;
    // Invisible carrier at the closes so markers pin to price bars.
    const carrier = ctx.chart.addSeries(LineSeries, {
      color: "rgba(0,0,0,0)", lineVisible: false, title: "",
      lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
    });
    carrier.setData(asLine(barsToCloses(bars)));
    ctx.register(carrier);
    const markers: SeriesMarker<Time>[] = [];
    d.analogs.forEach((a, i) => {
      if (!hidden.has("starts")) {
        markers.push({
          time: bars[a.start].time as unknown as Time,
          position: up ? "belowBar" : "aboveBar", shape: up ? "arrowUp" : "arrowDown",
          color: ctx.colors.indresp_analog, text: `A${i + 1}`, size: 1,
        });
      }
      if (!hidden.has("samples")) {
        markers.push({
          time: bars[a.sample].time as unknown as Time,
          position: up ? "aboveBar" : "belowBar", shape: "circle",
          color: ctx.colors.indresp_sample, text: `${a.respPct >= 0 ? "+" : ""}${a.respPct.toFixed(1)}%`, size: 0,
        });
      }
      if (!hidden.has("paths")) {
        const path = ctx.chart.addSeries(LineSeries, {
          color: hexA(ctx.colors.indresp_analog, 0.6), lineWidth: 2, lineStyle: LineStyle.Dashed,
          title: "", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
        });
        path.setData([
          { time: bars[a.start].time as unknown as Time, value: closes[a.start] },
          { time: bars[a.sample].time as unknown as Time, value: closes[a.sample] },
        ]);
        ctx.register(path);
      }
    });
    markers.push({
      time: bars[d.legStart].time as unknown as Time,
      position: up ? "belowBar" : "aboveBar", shape: up ? "arrowUp" : "arrowDown",
      color: ctx.colors.indresp_current, text: "leg", size: 1,
    });
    if (at < bars.length - 1) {
      // Evaluated as of a past bar: mark it so the reader knows where "now" is.
      markers.push({
        time: bars[at].time as unknown as Time,
        position: up ? "aboveBar" : "belowBar", shape: "square",
        color: ctx.colors.indresp_current, text: `as of ${d.pctile != null ? `p${d.pctile.toFixed(0)}` : "—"}`, size: 1,
      });
    }
    const cur = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors.indresp_current, lineWidth: 2, lineStyle: LineStyle.Dashed,
      title: "", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
    });
    cur.setData([
      { time: bars[d.legStart].time as unknown as Time, value: closes[d.legStart] },
      { time: bars[d.bar].time as unknown as Time, value: closes[d.bar] },
    ]);
    ctx.register(cur);
    markers.sort((a, b) => (String(a.time) < String(b.time) ? -1 : String(a.time) > String(b.time) ? 1 : 0));
    createSeriesMarkers(carrier, markers);
  },
};

// ─────────────────────────────────────────────────────────────────────────
// MACD Support & Resistance (ChartPrime "MACD Support and Resistance MTF" port —
// lib/macdSrLevels, docs/macd-sr-mtf-plan.md). Two defs share the MACD params:
// `macdsr` draws the cross-anchored levels on price (with optional higher-
// timeframe sets), `macdsrosc` is the script's MACD pane.
// ─────────────────────────────────────────────────────────────────────────

const MACDSR_MA_OPTIONS = [{ value: 0, label: "EMA" }, { value: 1, label: "SMA" }];
const MACDSR_PARAMS: IndicatorParam[] = [
  { key: "fast", label: "Fast", default: 12, min: 1, max: 200 },
  { key: "slow", label: "Slow", default: 26, min: 1, max: 400 },
  { key: "signal", label: "Signal", default: 9, min: 1, max: 100 },
  { key: "oscMa", label: "Osc MA", default: 0, min: 0, max: 1, options: MACDSR_MA_OPTIONS },
  { key: "sigMa", label: "Signal MA", default: 0, min: 0, max: 1, options: MACDSR_MA_OPTIONS },
];
const MACDSR_TF_OPTIONS = [
  { value: 0, label: "Off" },
  { value: 1, label: "Daily" },
  { value: 2, label: "Weekly" },
  { value: 3, label: "Monthly" },
];
export const MACDSR_TF_OF: Record<number, Exclude<MacdSrTf, "chart"> | null> = { 0: null, 1: "daily", 2: "weekly", 3: "monthly" };

/** Registry params → engine config (shared by the overlay, the pane and the
 *  research hand-off so one param vocabulary exists). */
export function macdSrConfigFromParams(p: Record<string, number>): Partial<MacdSrConfig> {
  return {
    fast: p.fast, slow: p.slow, signal: p.signal,
    oscMa: p.oscMa === 1 ? "SMA" : "EMA",
    sigMa: p.sigMa === 1 ? "SMA" : "EMA",
    maxLevels: p.maxLevels,
    breakRule: p.breakRule === 1 ? "close" : "wick",
  };
}

const MACD_SR: IndicatorDef = {
  id: "macdsr",
  label: "MACD S/R levels",
  // MACD = MA(slow) span; the signal line smooths `signal` more MACD values.
  lookback: (p) => [p.slow, { bars: p.slow + p.signal, label: "sig" }],
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  params: [
    ...MACDSR_PARAMS,
    { key: "maxLevels", label: "Max levels / TF", default: 20, min: 1, max: 50 },
    { key: "breakRule", label: "Removed by", default: 0, min: 0, max: 1, options: [{ value: 0, label: "Wick through" }, { value: 1, label: "Close through" }] },
    { key: "tf2", label: "Timeframe 2", default: 0, min: 0, max: 3, options: MACDSR_TF_OPTIONS },
    { key: "tf3", label: "Timeframe 3", default: 0, min: 0, max: 3, options: MACDSR_TF_OPTIONS },
    { key: "ghostBars", label: "Show broken for (bars)", default: 20, min: 0, max: 500 },
    { key: "asOfBarsAgo", label: "As of (bars ago)", default: 0, min: 0, max: 5000 },
  ],
  colorKeys: ["macdsr_support", "macdsr_resistance", "macdsr_ghost"],
  components: [
    { key: "levels", label: "Levels", colorKey: "macdsr_support" },
    { key: "anchors", label: "Anchors", colorKey: "macdsr_resistance" },
    { key: "labels", label: "Price labels" },
    { key: "ghosts", label: "Broken (recent)", colorKey: "macdsr_ghost" },
    { key: "tf2", label: "TF 2 set" },
    { key: "tf3", label: "TF 3 set" },
  ],
  renderOverlay: (ctx, bars, p) => {
    const n = bars.length;
    if (n < 8) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const cfg = macdSrConfigFromParams(p);
    const times = bars.map((b) => b.time);
    const sr = { highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close) };
    const last = n - 1;
    const at = Math.max(0, last - Math.max(0, Math.floor(p.asOfBarsAgo || 0)));
    const chartFreq = inferBarFrequency(times);
    const tf2 = MACDSR_TF_OF[p.tf2] ?? null;
    const tf3 = MACDSR_TF_OF[p.tf3] ?? null;
    const sets: MacdSrOut[] = [computeMacdSr(sr, cfg, "chart")];
    const wanted: Exclude<MacdSrTf, "chart">[] = [];
    if (tf2 && !hidden.has("tf2")) wanted.push(tf2);
    if (tf3 && !hidden.has("tf3") && tf3 !== tf2) wanted.push(tf3);
    if (wanted.length) sets.push(...computeMacdSrMtf(times, sr, cfg, wanted, chartFreq));
    const styleOf = (tf: MacdSrTf): { style: LineStyle; width: 1 | 2 } =>
      tf === "chart" ? { style: LineStyle.Solid, width: 1 } : tf === tf2 ? { style: LineStyle.Dashed, width: 2 } : { style: LineStyle.Dotted, width: 2 };
    const t = (i: number) => bars[Math.min(last, Math.max(0, i))].time as unknown as Time;
    const colorOf = (l: MacdSrLevel) => (l.side === "support" ? ctx.colors.macdsr_support : ctx.colors.macdsr_resistance);
    const markers: SeriesMarker<Time>[] = [];
    const seg = (from: number, to: number, price: number, color: string, style: LineStyle, width: 1 | 2, title: string, label: boolean) => {
      const s = ctx.chart.addSeries(LineSeries, {
        color, lineWidth: width, lineStyle: style, title: label ? title : "",
        lastValueVisible: label, priceLineVisible: false, crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      });
      s.setData(from < to ? [{ time: t(from), value: price }, { time: t(to), value: price }] : [{ time: t(to), value: price }]);
      ctx.register(s);
    };
    const showLevels = !hidden.has("levels");
    const showLabels = !hidden.has("labels");
    const ghostBars = Math.max(0, Math.floor(p.ghostBars || 0));
    for (const set of sets) {
      const { style, width } = styleOf(set.tf);
      const tfTxt = MACD_SR_TF_LABEL[set.tf];
      const live = at === last ? set.live : macdSrLevelsAt(set, at);
      for (const l of live) {
        const color = colorOf(l);
        const title = `MACD ${l.side === "support" ? "S" : "R"}${tfTxt ? ` ${tfTxt}` : ""}${at < last ? ` @${bars[at].time}` : ""}${ctx.baseLabel}`;
        if (showLevels) {
          const postBreak = at < last && l.endIdx != null && l.endReason === "break" ? l.endIdx : null;
          if (postBreak != null) {
            // As-of replay: solid while the level held after the anchor date, dashed once it broke.
            seg(l.anchorIdx, postBreak, l.price, color, style, width, title, false);
            seg(postBreak, last, l.price, hexA(color, 0.6), LineStyle.Dashed, 1, title, showLabels);
            markers.push({ time: t(postBreak), position: l.side === "support" ? "belowBar" : "aboveBar", shape: l.side === "support" ? "arrowDown" : "arrowUp", color, size: 1, text: `${l.side === "support" ? "S" : "R"} broke` });
          } else {
            seg(l.anchorIdx, last, l.price, color, style, width, title, showLabels);
          }
        }
        if (!hidden.has("anchors")) markers.push({ time: t(l.anchorIdx), position: "inBar", shape: "square", color, size: 0 });
      }
      // Recently broken levels (the Pine deletes them; a short ghost keeps the break readable).
      if (at === last && ghostBars > 0 && !hidden.has("ghosts")) {
        for (const l of set.history) {
          if (l.endReason !== "break" || l.endIdx == null || l.endIdx <= last - ghostBars) continue;
          seg(l.anchorIdx, l.endIdx, l.price, ctx.colors.macdsr_ghost, LineStyle.Dashed, 1, "", false);
          markers.push({ time: t(l.endIdx), position: l.side === "support" ? "belowBar" : "aboveBar", shape: l.side === "support" ? "arrowDown" : "arrowUp", color: colorOf(l), size: 1, text: `MACD ${l.side === "support" ? "S" : "R"}${tfTxt ? ` ${tfTxt}` : ""} ↯` });
        }
      }
    }
    if (markers.length) {
      const carrier = ctx.chart.addSeries(LineSeries, {
        color: "rgba(0,0,0,0)", lineVisible: false, title: "",
        lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      });
      carrier.setData(asLine(barsToCloses(bars)));
      ctx.register(carrier);
      markers.sort((a, b) => (String(a.time) < String(b.time) ? -1 : String(a.time) > String(b.time) ? 1 : 0));
      createSeriesMarkers(carrier, markers);
    }
  },
};

const MACD_SR_OSC: IndicatorDef = {
  id: "macdsrosc",
  label: "MACD S/R oscillator",
  lookback: (p) => [p.slow, { bars: p.slow + p.signal, label: "sig" }],
  category: "Trend",
  renderTarget: "pane",
  worksOnCloseOnly: true,
  params: [
    ...MACDSR_PARAMS,
    { key: "envelope", label: "Envelope (bars)", default: 100, min: 2, max: 500 },
  ],
  colorKeys: ["macdsrosc_up", "macdsrosc_dn", "macdsrosc_env", "macdsrosc_zero"],
  components: [
    { key: "signal", label: "Signal", colorKey: "macdsrosc_up" },
    { key: "macd", label: "MACD line", colorKey: "macdsrosc_dn" },
    { key: "fill", label: "Fill" },
    { key: "crosses", label: "Cross marks" },
    { key: "envelope", label: "100-bar envelope", colorKey: "macdsrosc_env" },
  ],
  renderPane: (ctx, bars, p) => {
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const closes = bars.map((b) => b.close);
    const { macd, signal, crosses } = macdCrosses(closes, { ...macdSrConfigFromParams(p), swing: 6, maxLevels: 20, breakRule: "wick" } as MacdSrConfig);
    const up = ctx.colors.macdsrosc_up, dn = ctx.colors.macdsrosc_dn;
    const stateColor = (i: number) => (macd[i] > signal[i] ? up : dn);
    const sigPts: { time: Time; value: number; color: string }[] = [];
    const macdPts: { time: Time; value: number; color: string }[] = [];
    for (let i = 0; i < bars.length; i++) {
      if (!Number.isFinite(signal[i]) || !Number.isFinite(macd[i])) continue;
      const c = stateColor(i);
      sigPts.push({ time: bars[i].time as unknown as Time, value: signal[i], color: c });
      macdPts.push({ time: bars[i].time as unknown as Time, value: macd[i], color: hexA(c, 0.45) });
    }
    if (sigPts.length < 2) return;
    const sig = ctx.chart.addSeries(LineSeries, {
      color: up, lineWidth: 2, title: `MACD S/R ${p.fast}/${p.slow}/${p.signal}${ctx.baseLabel}`,
      priceLineVisible: false, lastValueVisible: !hidden.has("signal"), lineVisible: !hidden.has("signal"),
    } as any);
    sig.setData(sigPts);
    ctx.register(sig);
    if (!hidden.has("macd")) {
      const m = ctx.chart.addSeries(LineSeries, { color: hexA(dn, 0.45), lineWidth: 1, title: "", priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      m.setData(macdPts);
      ctx.register(m);
    }
    if (!hidden.has("fill")) {
      // Pine fill(pm, ps, macd_col @ 70% transparency): tinted where MACD ≥ signal (up) / below (down).
      const cloud = new IchimokuCloudPrimitive(macdPts as unknown as CloudPoint[], sigPts as unknown as CloudPoint[], { up: hexA(up, 0.3), down: hexA(dn, 0.3) });
      (sig as unknown as { attachPrimitive: (x: unknown) => void }).attachPrimitive(cloud);
    }
    if (!hidden.has("crosses") && crosses.length) {
      const markers: SeriesMarker<Time>[] = crosses.map((x) => ({
        time: bars[x.idx].time as unknown as Time, position: "inBar", shape: "square", size: 0,
        color: x.dir === "up" ? up : dn,
      }));
      createSeriesMarkers(sig, markers);
    }
    const first = sigPts[0].time as unknown as string, lastT = sigPts[sigPts.length - 1].time as unknown as string;
    ctx.refLine(0, ctx.colors.macdsrosc_zero, first, lastT);
    if (!hidden.has("envelope")) {
      const w = Math.max(2, Math.floor(p.envelope || 100));
      const hi: LinePoint[] = [], lo: LinePoint[] = [];
      for (let i = 0; i < bars.length; i++) {
        if (!Number.isFinite(macd[i])) continue;
        let h = -Infinity, l = Infinity;
        for (let k = i; k > i - w && k >= 0; k--) { const v = macd[k]; if (!Number.isFinite(v)) continue; if (v > h) h = v; if (v < l) l = v; }
        hi.push({ time: bars[i].time as unknown as Time, value: h });
        lo.push({ time: bars[i].time as unknown as Time, value: l });
      }
      for (const [data, title] of [[hi, "Local high"], [lo, "Local low"]] as const) {
        const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors.macdsrosc_env, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        s.setData(data);
        ctx.register(s);
        void title;
      }
    }
  },
};

// Minervini Trend Template (docs/minervini-trend-template-plan.md P3): per bar,
// how many of the 7 PRICE criteria (C1–C7) pass, 0–7. C8 (RS) is a ranking across
// other names, known only as of today, so it isn't drawn per bar — the
// /trend-template page shows it. Frame: auto from bar spacing (daily / weekly /
// monthly MAs 50-150-200 / 10-30-40 / 3-7-10); hourly bars draw nothing.
function trendFrameOf(bars: OhlcBar[], choice: number): TrendFrame | null {
  if (choice === 1) return "daily";
  if (choice === 2) return "weekly";
  if (choice === 3) return "monthly";
  return frameOfDates(bars.map((b) => String(b.time)));
}

const TREND_TEMPLATE: IndicatorDef = {
  id: "trendtpl",
  label: "Trend Template (Minervini)",
  category: "Trend",
  renderTarget: "pane",
  params: [
    { key: "frame", label: "Frame", default: 0, min: 0, max: 3, options: [
      { value: 0, label: "Auto (bar spacing)" }, { value: 1, label: "Daily 50/150/200" },
      { value: 2, label: "Weekly 10/30/40" }, { value: 3, label: "Monthly 3/7/10" },
    ] },
    { key: "aboveLow", label: "≥ % above 52w low", default: 30, min: 0, max: 300 },
    { key: "withinHigh", label: "within % of 52w high", default: 25, min: 1, max: 90 },
    { key: "slopeMonths", label: "slow MA up (months)", default: 1, min: 1, max: 12 },
  ],
  colorKeys: ["tt_pass", "tt_near", "tt_other"],
  lookback: (p) => {
    const f = TREND_FRAMES[p.frame === 2 ? "weekly" : p.frame === 3 ? "monthly" : "daily"];
    return [{ bars: f.slow, label: "slow MA" }, { bars: f.year, label: "52w" }];
  },
  renderPane: (ctx, bars, p) => {
    const frame = trendFrameOf(bars, p.frame);
    if (!frame) return;
    const hist = trendTemplateHistory(
      bars.map((b) => ({ time: String(b.time), close: b.close, high: b.high, low: b.low })),
      frame,
      { aboveLowPct: p.aboveLow, withinHighPct: p.withinHigh, rsMin: 70, slopeMonths: p.slopeMonths },
    );
    const pass = ctx.colors.tt_pass ?? "#10b981", near = ctx.colors.tt_near ?? "#f59e0b", other = ctx.colors.tt_other ?? "#52525b";
    const s = ctx.chart.addSeries(HistogramSeries, { title: `Trend Template C1–C7 (${frame})${ctx.baseLabel}`, priceLineVisible: false });
    const data = bars.map((b, i) => {
      const v = hist[i];
      return v == null ? { time: b.time as unknown as Time } : { time: b.time as unknown as Time, value: v, color: v === 7 ? pass : v === 6 ? near : other };
    });
    s.setData(data as any);
    ctx.register(s);
    const first = bars.find((_, i) => hist[i] != null);
    if (first) ctx.refLine(7, pass, String(first.time), String(bars[bars.length - 1].time));
  },
};

// HARSI weekly × daily decile study (lib/harsiDeciles, /harsi-deciles page):
// per day, which decile the WEEKLY HARSI RSI (last completed week, or the live
// in-progress week) and the DAILY HARSI RSI sit in — 1–10, step lines.
// `own` = decile of the value within the name's own history up to that day
// (expanding window, minHistory bars of burn-in); `fixed` = the RSI level band
// (0–10 → 1, …, 90–100 → 10). Needs DAILY bars (weekly bars are built from
// them); on weekly/monthly bars it draws nothing — the weekly-from-daily split
// is the whole point.
// ─────────────────────────────────────────────────────────────────────────
// HARSI — Heikin-Ashi RSI (the engine's harsi_charts_rsi, _k and _d through
// ./engine/charts harsiCompute; lib/harsi is the research pages' copy). Lines:
// HARSI RSI (centred ±stochFit), %K, %D; candles = Heikin-Ashi candles of the
// HARSI RSI line (TradingView HARSI look: open = prior RSI, close = RSI, HA-smoothed).
// ─────────────────────────────────────────────────────────────────────────

/** Heikin-Ashi candles of a single line (o = prev value, c = value). */
export function haCandlesOfLine(pts: { time: string; value: number }[]): { time: string; open: number; high: number; low: number; close: number }[] {
  const out: { time: string; open: number; high: number; low: number; close: number }[] = [];
  let pO = NaN, pC = NaN;
  for (let i = 1; i < pts.length; i++) {
    const o = pts[i - 1].value, c = pts[i].value;
    const h = Math.max(o, c), l = Math.min(o, c);
    const haC = (o + h + l + c) / 4;
    const haO = Number.isFinite(pO) ? (pO + pC) / 2 : (o + c) / 2;
    out.push({ time: pts[i].time, open: haO, high: Math.max(h, haO, haC), low: Math.min(l, haO, haC), close: haC });
    pO = haO; pC = haC;
  }
  return out;
}

/** HARSI params → harsiCompute options (shared with the parity probe). */
export function harsiOptsFromParams(p: Record<string, number>): Record<string, number | boolean> {
  return {
    candleLength: p.rsiLength, candleSmoothing: p.candleSmoothing, rsiLength: p.rsiLength,
    rsiSmoothed: p.rsiSmoothed >= 1, stochLength: p.stochLength, smoothK: p.smoothK, smoothD: p.smoothD, stochFit: p.stochFit,
  };
}

const HARSI: IndicatorDef = {
  id: "harsi",
  label: "HARSI (Heikin-Ashi RSI)",
  category: "Oscillators",
  renderTarget: "pane",
  params: [
    { key: "rsiLength", label: "RSI length", default: 14, min: 2, max: 100 },
    { key: "candleSmoothing", label: "Candle smoothing", default: 1, min: 1, max: 50 },
    { key: "rsiSmoothed", label: "RSI", default: 1, min: 0, max: 1, options: [{ value: 1, label: "Wilder (smoothed)" }, { value: 0, label: "Simple" }] },
    { key: "stochLength", label: "Stoch length", default: 14, min: 2, max: 100 },
    { key: "smoothK", label: "%K smooth", default: 3, min: 1, max: 20 },
    { key: "smoothD", label: "%D smooth", default: 3, min: 1, max: 20 },
    { key: "stochFit", label: "Scale (±)", default: 80, min: 10, max: 100 },
    { key: "ob", label: "OB/OS level (±)", default: 20, min: 0, max: 100 },
  ],
  colorKeys: ["harsi_up", "harsi_dn", "harsi_rsi", "harsi_k", "harsi_d", "harsi_ref"],
  outputs: [
    { key: "rsi", label: "HARSI RSI" }, { key: "k", label: "%K" }, { key: "d", label: "%D" }, { key: "ha", label: "HA close" },
  ],
  primaryOutput: "rsi",
  components: [
    { key: "candles", label: "Candles", colorKey: "harsi_up" },
    { key: "rsi", label: "RSI line", colorKey: "harsi_rsi" },
    { key: "k", label: "%K", colorKey: "harsi_k" },
    { key: "d", label: "%D", colorKey: "harsi_d" },
  ],
  lookback: (p) => p.rsiLength,
  renderPane: (ctx, bars, p) => {
    const out = harsiCompute(bars.map((b) => b.close), bars.map((b) => b.high), bars.map((b) => b.low), harsiOptsFromParams(p));
    const pick = (arr: (number | null)[] | undefined) => {
      const pts: { time: string; value: number }[] = [];
      (arr ?? []).forEach((v, i) => { if (v !== null && Number.isFinite(v)) pts.push({ time: bars[i].time, value: v }); });
      return pts;
    };
    const rsi = pick(out.rsi), k = pick(out.stochK), d = pick(out.stochD);
    if (!rsi.length) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    if (!hidden.has("candles")) {
      const ha = haCandlesOfLine(rsi);
      const cs = ctx.chart.addSeries(CandlestickSeries, {
        upColor: ctx.colors.harsi_up, downColor: ctx.colors.harsi_dn, borderVisible: false,
        wickUpColor: ctx.colors.harsi_up, wickDownColor: ctx.colors.harsi_dn,
        title: "", priceLineVisible: false, lastValueVisible: false,
      });
      cs.setData(ha as any);
      ctx.register(cs, "ha");
    }
    const add = (pts: { time: string; value: number }[], colorKey: string, title: string, key: string, width = 1) => {
      if (!pts.length || hidden.has(key)) return;
      const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors[colorKey], lineWidth: width as any, title });
      s.setData(asLine(pts));
      ctx.register(s, key);
    };
    add(rsi, "harsi_rsi", `HARSI ${p.rsiLength}${ctx.baseLabel}`, "rsi", 2);
    add(k, "harsi_k", "%K", "k");
    add(d, "harsi_d", "%D", "d");
    const f = rsi[0].time, l = rsi[rsi.length - 1].time;
    ctx.refLine(0, "rgba(255,255,255,0.15)", f, l);
    if (p.ob > 0) { ctx.refLine(p.ob, ctx.colors.harsi_ref, f, l); ctx.refLine(-p.ob, ctx.colors.harsi_ref, f, l); }
  },
};

// ─────────────────────────────────────────────────────────────────────────
// HARSI (alert version): the alert engine's own HARSI (harsi_open, _high, _low and _close, harsi_rsi, harsi_ma and
// harsi_flip through ./engine/charts harsiAlert; lib/harsiAlert is its TypeScript copy). Heikin-Ashi candles from the RSIs of the close, high and low, centred on 0 (about ±50),
// coloured as the engine reads them (green when the close is above the open); the arrows are the bars harsi_flip
// reads 2 (red to green) and 1 (green to red). Charts' HARSI above takes the RSI of the Heikin-Ashi close instead.
// ─────────────────────────────────────────────────────────────────────────
const HARSI_ALERT: IndicatorDef = {
  id: "harsialert",
  label: "HARSI (alert version)",
  category: "Oscillators",
  renderTarget: "pane",
  params: [
    { key: "rsiLength", label: "RSI length", default: 14, min: 2, max: 100 },
    { key: "smoothing", label: "Smoothing", default: 1, min: 0, max: 50 },
    { key: "maType", label: "MA type", default: 1, min: 0, max: HARSI_ALERT_MA_TYPES.length - 1, options: HARSI_ALERT_MA_TYPES.map((t, i) => ({ value: i, label: t })) },
    { key: "maPeriod", label: "MA length", default: 9, min: 2, max: 200 },
    { key: "ob", label: "Guide level (±)", default: 20, min: 0, max: 50 },
  ],
  colorKeys: ["harsi_up", "harsi_dn", "harsi_rsi", "harsia_ma", "harsi_ref"],
  outputs: [{ key: "close", label: "HARSI (candle close)" }, { key: "rsi", label: "RSI line" }, { key: "ma", label: "MA of HARSI" }],
  primaryOutput: "close",
  components: [
    { key: "candles", label: "Candles", colorKey: "harsi_up" },
    { key: "flips", label: "Flips", colorKey: "harsi_up" },
    { key: "rsi", label: "RSI line", colorKey: "harsi_rsi" },
    { key: "ma", label: "MA", colorKey: "harsia_ma" },
  ],
  lookback: (p) => p.rsiLength,
  renderPane: (ctx, bars, p) => {
    const maType = HARSI_ALERT_MA_TYPES[p.maType] ?? "EMA";
    const h = harsiAlert(bars, { period: p.rsiLength, smoothing: p.smoothing, maPeriod: p.maPeriod, maType });
    if (h.start >= bars.length) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const pts = (arr: (number | null)[]) => {
      const out: { time: string; value: number }[] = [];
      arr.forEach((v, i) => { if (v !== null && Number.isFinite(v)) out.push({ time: bars[i].time, value: v }); });
      return out;
    };
    const title = `HARSI (alert) ${p.rsiLength}${ctx.baseLabel}`;
    let carrier: ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;
    if (!hidden.has("candles")) {
      const candles: { time: string; open: number; high: number; low: number; close: number; color: string; wickColor: string; borderColor: string }[] = [];
      for (let i = h.start; i < bars.length; i++) {
        const [o, hi, lo, c] = [h.open[i], h.high[i], h.low[i], h.close[i]];
        // A bar the engine has no reading for (a price that hasn't moved, E1) has no candle.
        if (o == null || hi == null || lo == null || c == null) continue;
        const color = c > o ? ctx.colors.harsi_up : ctx.colors.harsi_dn;
        candles.push({ time: bars[i].time, open: o, high: hi, low: lo, close: c, color, wickColor: color, borderColor: color });
      }
      const cs = ctx.chart.addSeries(CandlestickSeries, {
        upColor: ctx.colors.harsi_up, downColor: ctx.colors.harsi_dn, borderVisible: false,
        wickUpColor: ctx.colors.harsi_up, wickDownColor: ctx.colors.harsi_dn,
        title, priceLineVisible: false, lastValueVisible: true,
      });
      cs.setData(candles as any);
      ctx.register(cs, "close");
      carrier = cs;
    } else {
      // Without the candles their close is a line, so the indicator's value is still there to read.
      const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors.harsi_up, lineWidth: 2, title });
      s.setData(asLine(pts(h.close)));
      ctx.register(s, "close");
      carrier = s;
    }
    const add = (line: { time: string; value: number }[], colorKey: string, lineTitle: string, key: string) => {
      if (!line.length || hidden.has(key)) return;
      const s = ctx.chart.addSeries(LineSeries, { color: ctx.colors[colorKey], lineWidth: 1, title: lineTitle });
      s.setData(asLine(line));
      ctx.register(s, key);
    };
    add(pts(h.rsi), "harsi_rsi", `RSI ${p.rsiLength}`, "rsi");
    add(pts(h.ma), "harsia_ma", `${maType} ${p.maPeriod}`, "ma");
    const f = bars[h.start].time, l = bars[bars.length - 1].time;
    ctx.refLine(0, "rgba(255,255,255,0.15)", f, l);
    if (p.ob > 0) { ctx.refLine(p.ob, ctx.colors.harsi_ref, f, l); ctx.refLine(-p.ob, ctx.colors.harsi_ref, f, l); }
    if (!hidden.has("flips")) {
      const markers: SeriesMarker<Time>[] = [];
      h.flip.forEach((v, i) => {
        if (v === 2) markers.push({ time: bars[i].time as unknown as Time, position: "belowBar", shape: "arrowUp", color: ctx.colors.harsi_up, size: 0.6 });
        else if (v === 1) markers.push({ time: bars[i].time as unknown as Time, position: "aboveBar", shape: "arrowDown", color: ctx.colors.harsi_dn, size: 0.6 });
      });
      if (markers.length) createSeriesMarkers(carrier, markers);
    }
  },
};

const HARSI_MTF: IndicatorDef = {
  id: "harsimtf",
  label: "HARSI MTF deciles",
  category: "Oscillators",
  renderTarget: "pane",
  params: [
    { key: "mode", label: "Deciles", default: 0, min: 0, max: 1, options: [
      { value: 0, label: "Own history" }, { value: 1, label: "Fixed RSI bands" },
    ] },
    { key: "weeklyMode", label: "Weekly", default: 0, min: 0, max: 1, options: [
      { value: 0, label: "Completed week" }, { value: 1, label: "Live week" },
    ] },
    { key: "minHistory", label: "Min history (bars)", default: 252, min: 20, max: 2520 },
    // 7 = the MTF Deciles study default; 14 = the Charts HARSI candles' default.
    { key: "rsiLength", label: "HARSI RSI length", default: 7, min: 2, max: 100 },
    { key: "rsiLines", label: "Raw RSI lines", default: 0, min: 0, max: 1, options: [
      { value: 0, label: "Off" }, { value: 1, label: "On" },
    ] },
  ],
  colorKeys: ["harsimtf_weekly", "harsimtf_daily", "harsimtf_wrsi", "harsimtf_drsi", "harsimtf_guide"],
  components: [
    { key: "weekly", label: "Weekly decile", colorKey: "harsimtf_weekly" },
    { key: "daily", label: "Daily decile", colorKey: "harsimtf_daily" },
  ],
  lookback: () => null,
  renderPane: (ctx, bars, p) => {
    if (bars.length < 30 || inferBarFrequency(bars.map((b) => b.time)) !== "daily") return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const ser = harsiCellSeries(
      {
        ticker: "",
        dates: bars.map((b) => String(b.time)),
        closes: bars.map((b) => b.close),
        highs: bars.map((b) => b.high),
        lows: bars.map((b) => b.low),
      },
      {
        minHistory: Math.max(1, Math.round(p.minHistory || 252)), weeklyMode: p.weeklyMode === 1 ? "live" : "completed",
        // RSI length only: the candle length is a no-op without candle smoothing,
        // so the default 7 reproduces the pre-param output exactly.
        harsi: { rsiLength: Math.max(2, Math.round(p.rsiLength || 7)) },
      },
    );
    const dec = p.mode === 1 ? ser.fixed : ser.own;
    const modeTag = p.mode === 1 ? "fixed" : "own";
    const wkTag = p.weeklyMode === 1 ? "live" : "completed";
    const toPts = (v: (number | null)[], plus1: boolean): LinePoint[] => {
      const out: LinePoint[] = [];
      for (let i = 0; i < bars.length; i++) {
        const x = v[i];
        if (x != null && Number.isFinite(x)) out.push({ time: bars[i].time as unknown as Time, value: plus1 ? x + 1 : x });
      }
      return out;
    };
    const decRange = () => ({ priceRange: { minValue: 0.5, maxValue: 10.5 } });
    const wPts = toPts(dec.w, true), dPts = toPts(dec.d, true);
    let first: string | null = null, last: string | null = null;
    const span = (pts: LinePoint[]) => {
      if (!pts.length) return;
      const a = pts[0].time as unknown as string, b = pts[pts.length - 1].time as unknown as string;
      if (first == null || a < first) first = a;
      if (last == null || b > last) last = b;
    };
    const lines: [LinePoint[], string, string, number][] = [
      [wPts, "weekly", `HARSI W decile (${modeTag}, ${wkTag})${ctx.baseLabel}`, 2],
      [dPts, "daily", "D decile", 1],
    ];
    for (const [pts, key, title, width] of lines) {
      if (!pts.length || hidden.has(key)) continue;
      const s = ctx.chart.addSeries(LineSeries, {
        color: ctx.colors[`harsimtf_${key}`], lineWidth: width as 1 | 2, lineType: LineType.WithSteps, title,
        priceLineVisible: false, autoscaleInfoProvider: decRange,
      });
      s.setData(pts);
      ctx.register(s);
      span(pts);
    }
    if (p.rsiLines === 1) {
      const rsiRange = () => ({ priceRange: { minValue: 0, maxValue: 100 } });
      for (const [v, key, title] of [[ser.wRsi, "wrsi", "W RSI"], [ser.dRsi, "drsi", "D RSI"]] as const) {
        const pts = toPts(v, false);
        if (!pts.length) continue;
        const s = ctx.chart.addSeries(LineSeries, {
          color: ctx.colors[`harsimtf_${key}`], lineWidth: 1, lineStyle: LineStyle.Dotted, title,
          priceScaleId: "harsimtf-rsi", priceLineVisible: false, lastValueVisible: false, autoscaleInfoProvider: rsiRange,
        });
        s.setData(pts);
        ctx.register(s);
      }
    }
    // D1 / D10 guides at 1.5 and 9.5 — drawn here (not ctx.refLine) so they
    // carry no axis label that would hide the deciles' own last-value labels.
    if (first != null && last != null) {
      for (const lv of [1.5, 9.5]) {
        const g = ctx.chart.addSeries(LineSeries, {
          color: ctx.colors.harsimtf_guide, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "",
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: decRange,
        });
        g.setData([{ time: first as unknown as Time, value: lv }, { time: last as unknown as Time, value: lv }]);
      }
    }
  },
};

// ─────────────────────────────────────────────────────────────────────────
// Bases — long sideways stretches on the chart's bars and every coarser time
// frame (lib/bases, docs/bases-indicator.md). Amber box = price is still inside,
// green / red = it left through the top / bottom.
// ─────────────────────────────────────────────────────────────────────────

const BASE_TFS: { tf: BaseTf; label: string; param: string }[] = [
  { tf: "hourly", label: "Hourly", param: "minHourly" },
  { tf: "daily", label: "Daily", param: "minDaily" },
  { tf: "weekly", label: "Weekly", param: "minWeekly" },
  { tf: "monthly", label: "Monthly", param: "minMonthly" },
];
const BASE_TF_LABEL = Object.fromEntries(BASE_TFS.map((x) => [x.tf, x.label])) as Record<BaseTf, string>;

/** "7 wk" / "14 mo" / "3.2 yr" between two bar times. */
export function baseDuration(from: string | number, to: string | number): string {
  const days = (Date.parse(barDate(to) + "T00:00:00Z") - Date.parse(barDate(from) + "T00:00:00Z")) / 86400000;
  if (days < 90) return `${Math.max(1, Math.round(days / 7))} wk`;
  return days < 730 ? `${Math.round(days / 30.44)} mo` : `${(days / 365.25).toFixed(1)} yr`;
}

const BASES: IndicatorDef = {
  id: "bases",
  label: "Bases (long sideways stretches)",
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  lookback: () => null, // each base has its own length
  params: [
    ...BASE_TFS.map(({ tf, label, param }) => ({ key: param, label: `Shortest ${label.toLowerCase()} base (bars)`, default: LONG_BASE_BARS[tf], min: 10, max: 1000 })),
    { key: "tightness", label: "Max height (% of normal range)", default: BASE_DEFAULTS.maxTightness * 100, min: 10, max: 100 },
    { key: "maxHeight", label: "Max height (% of price)", default: BASE_DEFAULTS.maxHeightPct, min: 2, max: 200 },
    { key: "keep", label: "Latest per time frame", default: 2, min: 1, max: 50 },
  ],
  colorKeys: ["base_open", "base_up", "base_down"],
  components: [
    ...BASE_TFS.map(({ tf, label }) => ({ key: tf, label })),
    { key: "breaks", label: "Breakouts", colorKey: "base_up" },
    { key: "labels", label: "Box labels" },
    { key: "edges", label: "Edge prices", colorKey: "base_open" },
  ],
  renderOverlay: (ctx, bars, p) => {
    const n = bars.length;
    if (n < 10) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const times = bars.map((b) => b.time);
    const shown = BASE_TFS.filter((x) => !hidden.has(x.tf));
    const found = computeBasesMtf(times, bars.map((b) => b.close), shown.map((x) => x.tf), {
      minBars: Object.fromEntries(BASE_TFS.map((x) => [x.tf, p[x.param]])),
      maxTightness: p.tightness / 100,
      maxHeightPct: p.maxHeight,
    });
    const bases = mergeSameBase(shown.flatMap(({ tf }) => found.filter((b) => b.tf === tf).slice(-Math.max(1, Math.floor(p.keep)))));
    if (!bases.length) return;
    const t = (i: number) => bars[i].time as unknown as Time;
    const colorOf = (b: { status: string }) => ctx.colors[b.status === "open" ? "base_open" : b.status === "up" ? "base_up" : "base_down"];
    const tfText = (b: (typeof bases)[number]) => [b.tf, ...(b.also ?? [])].map((tf) => BASE_TF_LABEL[tf]).join(" + ");

    // Boxes hang off an invisible close line so they share the price scale.
    const carrier = ctx.chart.addSeries(LineSeries, {
      color: "rgba(0,0,0,0)", lineVisible: false, title: "",
      lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null,
    });
    carrier.setData(asLine(barsToCloses(bars)));
    ctx.register(carrier);
    const boxes: BaseBox[] = bases.map((b) => ({
      from: t(b.startIdx), to: t(b.endIdx), top: b.top, bottom: b.bottom, color: colorOf(b),
      label: hidden.has("labels") ? "" : `${tfText(b)} base · ${baseDuration(bars[b.startIdx].time, bars[b.endIdx].time)} · ${b.heightPct.toFixed(0)}% tall`,
    }));
    (carrier as unknown as { attachPrimitive: (x: unknown) => void }).attachPrimitive(new BaseBoxPrimitive(boxes));

    if (!hidden.has("breaks")) {
      const markers: SeriesMarker<Time>[] = bases.filter((b) => b.breakIdx != null).map((b) => ({
        time: t(b.breakIdx!), position: b.status === "up" ? "belowBar" : "aboveBar", shape: b.status === "up" ? "arrowUp" : "arrowDown",
        color: colorOf(b), size: 1, text: [b.tf, ...(b.also ?? [])].map((tf) => tf[0].toUpperCase()).join("+"),
      }));
      markers.sort((a, b) => (String(a.time) < String(b.time) ? -1 : String(a.time) > String(b.time) ? 1 : 0));
      if (markers.length) createSeriesMarkers(carrier, markers);
    }
    if (!hidden.has("edges")) {
      for (const b of bases) {
        if (b.status !== "open") continue;
        for (const [value, side] of [[b.top, "top"], [b.bottom, "bottom"]] as const) {
          const s = ctx.chart.addSeries(LineSeries, {
            color: colorOf(b), lineWidth: 1, title: `${BASE_TF_LABEL[b.tf]} base ${side}${ctx.baseLabel}`,
            priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null,
          });
          s.setData([{ time: t(b.startIdx), value }, { time: t(n - 1), value }]);
          ctx.register(s);
        }
      }
    }
  },
};

// ─────────────────────────────────────────────────────────────────────────
// Major levels — the nearest prices either side that the stock made a big turn at more
// than once, with how far away they are (lib/majorLevels, docs/level-distance-plan.md).
// Same levels as Levels & Trendlines › Level Proximity Rank. Read at the last bar.
// ─────────────────────────────────────────────────────────────────────────

const MAJOR_LEVELS: IndicatorDef = {
  id: "majorlvls",
  label: "Major levels (% to support / resistance)",
  category: "Trend",
  renderTarget: "overlay",
  worksOnCloseOnly: true,
  lookback: () => null, // a level starts at its first turn
  params: [
    { key: "minTurns", label: "Turned price at least (times)", default: MAJOR_DEFAULTS.minTurns, min: 1, max: 10 },
    { key: "years", label: "Years of turns", default: MAJOR_DEFAULTS.years, min: 1, max: 30 },
    { key: "swingAtr", label: "Size of a turn (ATRs, 0 = usual)", default: 0, min: 0, max: 30, step: 0.5 },
    { key: "each", label: "Levels each side", default: 1, min: 1, max: 10 },
  ],
  colorKeys: ["major_support", "major_resistance"],
  components: [
    { key: "support", label: "Support", colorKey: "major_support" },
    { key: "resistance", label: "Resistance", colorKey: "major_resistance" },
    { key: "turns", label: "Turn dots" },
    { key: "labels", label: "Labels" },
  ],
  renderOverlay: (ctx, bars, p) => {
    const n = bars.length;
    if (n < 20) return;
    const hidden = ctx.hiddenParts ?? new Set<string>();
    const s = majorSeries(
      { times: bars.map((b) => b.time), highs: bars.map((b) => b.high), lows: bars.map((b) => b.low), closes: bars.map((b) => b.close) },
      { minTurns: Math.max(1, Math.round(p.minTurns)), years: p.years, swingAtr: p.swingAtr },
    );
    const q = majorLevelsAt(s);
    if (!q) return;
    const since = barDate(bars[0].time).slice(0, 4), each = Math.max(1, Math.round(p.each));
    const below = q.levels.filter((l) => l.price <= q.close).slice(-each), above = q.levels.filter((l) => l.price > q.close).slice(0, each);
    for (const [side, list] of [["support", below], ["resistance", above]] as const) {
      if (hidden.has(side)) continue;
      const color = ctx.colors[side === "support" ? "major_support" : "major_resistance"];
      for (const l of list) {
        const move = (l.price / q.close - 1) * 100;
        const title = `${side === "support" ? "Support" : "Resistance"} ${move >= 0 ? "+" : "−"}${Math.abs(move).toFixed(1)}% · ${majorWhy(l, since)}${ctx.baseLabel}`;
        const line = ctx.chart.addSeries(LineSeries, {
          color, lineWidth: 2, title: hidden.has("labels") ? "" : title, lastValueVisible: !hidden.has("labels"),
          priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null,
        });
        // From the first turn (or, for a level with none, the past year) to the last bar, with a point at each turn.
        const turns = l.turns.map((i) => s.last[i]);
        const from = turns.length ? turns[0] : Math.max(0, s.last[Math.max(0, s.last.length - 1 - (s.freq === "monthly" ? 12 : s.freq === "weekly" ? 52 : 252))]);
        line.setData([...new Set([from, ...turns, n - 1])].map((i) => ({ time: bars[i].time as unknown as Time, value: l.price })));
        ctx.register(line);
        if (!hidden.has("turns") && turns.length) {
          createSeriesMarkers(line, turns.map((i) => ({ time: bars[i].time as unknown as Time, position: "inBar" as const, shape: "circle" as const, color, size: 0.7 })));
        }
      }
    }
  },
};

// ── The alert engine's own numbers (docs/indicator-set-parity-plan.md §5 step 6) ──
// Any alert-engine expression (mfi(14), vidya(), zscore(rsi(14), lookback=20)), computed by the engine itself on this
// pane's bars (Go's expr.ComputeLine): what Charts has no indicator of its own for, drawn with the numbers a scan or an
// alert would get on the same bars. The engine in the browser computes it as the pane draws; without it (not loaded),
// PriceService.ComputeSeries does, and until its answer comes nothing is drawn and the pane draws again when it does
// (useAlertSeriesRev). The Indicators panel shows the engine's answer or its reason under the expression.
export const ALERT_EXPR_ID = "alertexpr";
export const ALERT_EXPR_PRICE_ID = "alertexprprice";

/** Whether an indicator draws through the Alert indicator's store (stock-alerts/viz/alert-series): the Alert indicator
 *  and the engine's own (lib/engineIndicators). Where the engine isn't on in the thread they wait for the server, so a
 *  chart host that draws one must draw again when its answer comes (`useAlertSeriesRev(drawsFromAlertStore(id))`). */
export function drawsFromAlertStore(id: string): boolean {
  return id === ALERT_EXPR_ID || id === ALERT_EXPR_PRICE_ID || engineLinesOf(id) !== undefined;
}
const ALERT_EXPR_TEXT: IndicatorDef["textParams"] = [
  { key: "expr", label: "Expression", default: "mfi(14)", placeholder: "an alert-engine expression, e.g. mfi(14)" },
];

/** Draws the engine's series for the instance's expression, once it has come. On the candles only a series in price
 *  units: the panel says why another isn't drawn there. */
function drawAlertSeries(
  ctx: PaneRenderCtx | OverlayRenderCtx,
  bars: OhlcBar[],
  where: "pane" | "price",
  register: (s: ISeriesApi<"Line">) => void,
): void {
  const expr = ctx.text?.expr?.trim();
  if (!expr || !bars.length) return;
  const r = alertSeriesFor(bars, expr, ctx.source ?? { candles: false, volume: false });
  if (r.state !== "ok" || !r.data.length) return;
  if (where === "price" && r.pane !== "price") return;
  const s = ctx.chart.addSeries(LineSeries, {
    color: ctx.colors[where === "price" ? "alertexpr_price" : "alertexpr_line"],
    lineWidth: 1,
    title: `Alert ${r.label}${ctx.baseLabel}`,
  });
  s.setData(asLine(r.data));
  register(s);
}

const ALERT_EXPR: IndicatorDef = {
  id: ALERT_EXPR_ID,
  label: "Alert indicator",
  category: "Alert engine",
  renderTarget: "pane",
  ownCandles: true,
  params: [],
  textParams: ALERT_EXPR_TEXT,
  colorKeys: ["alertexpr_line"],
  renderPane: (ctx, bars) => drawAlertSeries(ctx, bars, "pane", (s) => ctx.register(s)),
};

const ALERT_EXPR_PRICE: IndicatorDef = {
  id: ALERT_EXPR_PRICE_ID,
  label: "Alert indicator (on price)",
  category: "Alert engine",
  renderTarget: "overlay",
  ownCandles: true,
  params: [],
  textParams: [{ ...ALERT_EXPR_TEXT[0], default: "vidya()", placeholder: "an alert-engine expression in price units, e.g. vidya()" }],
  colorKeys: ["alertexpr_price"],
  renderOverlay: (ctx, bars) => drawAlertSeries(ctx, bars, "price", (s) => ctx.register(s)),
};

export const PANE_INDICATORS: IndicatorDef[] = [
  ADX, CCI, WILLIAMS_R, SLOW_STOCH, AROON, MA_DIST, MA_SLOPE, CHOPPINESS, VHF, VORTEX, TTM_SQUEEZE, AUTOCORR,
  ZSCORE, PCTRANK, ROBUST_Z, MINMAX, REG_RESID, FRACDIFF, WINSOR_Z, IQR_POS, PERSISTENCE, RANK_ROC, PCTL_DISP, PRPCTL, REALIZED_VOL, DRAWDOWN, BB_PCTB, BB_WIDTH, HALF_LIFE, HURST, EFF_RATIO, REG_SLOPE,
  SKEW, KURTOSIS, ENTROPY, DEMARKER, TD_REI, IND_RESPONSE, MACD_SR_OSC, TREND_TEMPLATE, HARSI, HARSI_ALERT, HARSI_MTF,
  // The engine's own indicators, drawn by the engine (lib/engineIndicators, from the list).
  ...ENGINE_INDICATORS.filter((d) => d.renderTarget === "pane"),
  ALERT_EXPR,
];
export const OVERLAY_INDICATORS: IndicatorDef[] = [
  SUPERTREND, PSAR, KELTNER, DONCHIAN, PCTLBANDS, ICHIMOKU, KALMAN, CUSUM_CP, HMM_REGIME, TD_SEQUENTIAL, TD_COMBO, TDST, MACD_SR, MAJOR_LEVELS, BASES, IND_RESPONSE_LEGS,
  ...ENGINE_INDICATORS.filter((d) => d.renderTarget === "overlay"),
  ALERT_EXPR_PRICE,
];
export const ALL_REGISTRY_INDICATORS: IndicatorDef[] = [...PANE_INDICATORS, ...OVERLAY_INDICATORS];

const BY_ID = new Map(ALL_REGISTRY_INDICATORS.map((d) => [d.id, d]));
export function getIndicatorDef(id: string): IndicatorDef | undefined {
  return BY_ID.get(id);
}
