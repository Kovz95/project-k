// Pure indicator lines — every Charts indicator as numbers, without a chart.
// (docs/pair-rank-judge-builder-plan.md B0)
//
// Registry indicators (lib/indicatorRegistry) only DRAW: renderPane/renderOverlay
// add series to an IChartApi. Rather than re-implementing 56 indicators (and
// drifting from Charts), computeLines runs each def's own render fn against a
// recording fake chart and reads back the lines it registered — keyed exactly
// like Charts publishes them (lib/indicatorLines.collectLines: a tagged line
// keeps its key, an untagged titled one gets `l<n>`). So a chain designed on
// Charts ("RSI on ADX") maps 1:1 onto the same numbers here.
//
// The built-ins Charts computes outside the registry (RSI, MACD, Stochastic,
// ROC, ATR, Bollinger, the 12 moving averages) are wrapped directly, through the
// indicator library's door (lib/engine/charts): the engine's numbers in a thread
// where it is on, as Charts draws them.
//
// Worker-safe: lightweight-charts is only imported for its series-definition
// objects (no DOM at module scope); nothing here touches window/document.
import { ALL_REGISTRY_INDICATORS, getIndicatorDef, resolveParams, type IndicatorDef, type IndicatorParam } from "./indicatorRegistry";
import {
  computeRSI, computeMACD, computeStochastic, computeROC, computeATRFromOHLC, computeBollingerBands, computeMaByType,
  type DataPoint, type OhlcBar,
} from "./engine/charts";
import { MA_TYPES, type MaType } from "./maEngine";

export type { DataPoint, OhlcBar };
export type LineKeyed = Record<string, DataPoint[]>;
export interface LineSpec { key: string; label: string }

/** One indicator the builder can use. */
export interface ComputeIndicator {
  id: string;
  label: string;
  category: string;
  params: IndicatorParam[];
  /** Output lines (static where the def declares them, else probed once). */
  outputs: LineSpec[];
  primary: string;
  /** Reads closes only — exact on a single line (ratio, metric, upstream step). */
  closeOnly: boolean;
  /** Needs a real price series (dates / resampling / price-vs-MA logic): first step on a price source only. */
  priceOnly: boolean;
  /** Draws on the price chart (Supertrend, Keltner, …): its lines are price levels. */
  overlay: boolean;
  builtin: boolean;
}

// ── Built-ins ────────────────────────────────────────────────────────────────
const closesOf = (bars: OhlcBar[]): DataPoint[] => bars.map((b) => ({ time: b.time, value: b.close }));
const maOpts = MA_TYPES.map((t, i) => ({ value: i, label: t }));

interface Builtin {
  ind: Omit<ComputeIndicator, "builtin" | "overlay" | "priceOnly">;
  run: (bars: OhlcBar[], p: Record<string, number>) => LineKeyed;
}
const BUILTINS: Builtin[] = [
  {
    ind: { id: "rsi", label: "RSI", category: "Oscillators", closeOnly: true, primary: "rsi",
      params: [{ key: "period", label: "Period", default: 14, min: 2, max: 200 }], outputs: [{ key: "rsi", label: "RSI" }] },
    run: (bars, p) => ({ rsi: computeRSI(closesOf(bars), p.period) }),
  },
  {
    ind: { id: "macd", label: "MACD", category: "Oscillators", closeOnly: true, primary: "macd",
      params: [
        { key: "fast", label: "Fast", default: 12, min: 2, max: 200 },
        { key: "slow", label: "Slow", default: 26, min: 3, max: 400 },
        { key: "signal", label: "Signal", default: 9, min: 1, max: 100 },
      ],
      outputs: [{ key: "macd", label: "MACD" }, { key: "signal", label: "Signal" }, { key: "hist", label: "Histogram" }] },
    run: (bars, p) => {
      const m = computeMACD(closesOf(bars), p.fast, p.slow, p.signal);
      return { macd: m.macdLine, signal: m.signalLine, hist: m.histogram };
    },
  },
  {
    ind: { id: "stoch", label: "Stochastic (fast)", category: "Oscillators", closeOnly: true, primary: "k",
      params: [{ key: "kPeriod", label: "%K", default: 14, min: 2, max: 200 }, { key: "dPeriod", label: "%D", default: 3, min: 1, max: 50 }],
      outputs: [{ key: "k", label: "%K" }, { key: "d", label: "%D" }] },
    run: (bars, p) => { const s = computeStochastic(closesOf(bars), p.kPeriod, p.dPeriod); return { k: s.k, d: s.d }; },
  },
  {
    ind: { id: "roc", label: "Rate of change", category: "Oscillators", closeOnly: true, primary: "roc",
      params: [{ key: "period", label: "Period", default: 12, min: 1, max: 400 }], outputs: [{ key: "roc", label: "ROC %" }] },
    run: (bars, p) => ({ roc: computeROC(closesOf(bars), p.period) }),
  },
  {
    ind: { id: "ma", label: "Moving average", category: "Trend", closeOnly: true, primary: "ma",
      params: [{ key: "period", label: "Period", default: 50, min: 2, max: 400 }, { key: "maType", label: "Type", default: 0, min: 0, max: MA_TYPES.length - 1, options: maOpts }],
      outputs: [{ key: "ma", label: "MA" }] },
    run: (bars, p) => {
      const vals = bars.map((b) => b.close);
      const ma = computeMaByType(vals, p.period, (MA_TYPES[p.maType] ?? "SMA") as MaType);
      const out: DataPoint[] = [];
      for (let i = 0; i < bars.length; i++) { const v = ma[i]; if (typeof v === "number" && Number.isFinite(v)) out.push({ time: bars[i].time, value: v }); }
      return { ma: out };
    },
  },
  {
    ind: { id: "bb", label: "Bollinger Bands", category: "Volatility", closeOnly: true, primary: "basis",
      params: [{ key: "period", label: "Period", default: 20, min: 2, max: 400 }, { key: "mult", label: "σ mult", default: 2, min: 0.5, max: 5, step: 0.1 }],
      outputs: [{ key: "basis", label: "Basis" }, { key: "upper", label: "Upper" }, { key: "lower", label: "Lower" }] },
    run: (bars, p) => { const b = computeBollingerBands(closesOf(bars), p.period, p.mult); return { basis: b.basis, upper: b.upper, lower: b.lower }; },
  },
  {
    ind: { id: "atr", label: "ATR", category: "Volatility", closeOnly: false, primary: "atr",
      params: [{ key: "period", label: "Period", default: 14, min: 1, max: 200 }], outputs: [{ key: "atr", label: "ATR" }] },
    run: (bars, p) => ({ atr: computeATRFromOHLC(bars, p.period) }),
  },
];
const BUILTIN_BY_ID = new Map(BUILTINS.map((b) => [b.ind.id, b]));

/** Registry defs that need the price series itself (dates, resampling, price vs
 *  its MAs) — same exclusions Charts applies to indicator-on-indicator. */
const PRICE_ONLY = new Set(["indresp", "indresplegs", "trendtpl", "harsimtf", "macdsr"]);
/** Registry defs that draw shapes (box edges, today's levels back through time): nothing to judge. */
const SHAPES_ONLY = new Set(["bases", "majorlvls"]);

// ── The recording fake chart ─────────────────────────────────────────────────
// Any method we don't model returns a no-op that itself returns a no-op proxy,
// so render fns that touch price scales, markers or primitives don't throw.
const noop: any = new Proxy(function () { /* noop */ }, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : noop),
  apply: () => noop,
});
interface RecSeries { data: () => any[]; options: () => any }
function fakeSeries(opts: any): RecSeries & Record<string, unknown> {
  let data: any[] = [];
  const s: any = {
    setData: (d: any[]) => { data = d ?? []; },
    update: (p: any) => { data = [...data, p]; },
    data: () => data,
    options: () => opts ?? {},
    applyOptions: (o: any) => { opts = { ...(opts ?? {}), ...(o ?? {}) }; },
  };
  return new Proxy(s, { get: (t, k) => (k in t ? t[k] : noop) });
}
function fakeChart(): { chart: any; all: RecSeries[] } {
  const all: RecSeries[] = [];
  const base: any = {
    addSeries: (_def: unknown, opts: any) => { const s = fakeSeries(opts); all.push(s); return s; },
    addLineSeries: (opts: any) => { const s = fakeSeries(opts); all.push(s); return s; },
    addHistogramSeries: (opts: any) => { const s = fakeSeries(opts); all.push(s); return s; },
    addCandlestickSeries: (opts: any) => { const s = fakeSeries(opts); all.push(s); return s; },
  };
  return { chart: new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) }), all };
}

const pointsOf = (s: RecSeries): DataPoint[] => {
  const out: DataPoint[] = [];
  for (const p of s.data()) {
    const v = typeof p?.value === "number" ? p.value : p?.close;
    if (typeof v === "number" && Number.isFinite(v)) out.push({ time: p.time, value: v });
  }
  return out;
};

/** What bars carry, for an ownCandles def (ChartPane tells it from the pane's source; here the bars say). */
export function barsCarry(bars: OhlcBar[]): { candles: boolean; volume: boolean } {
  return {
    candles: bars.some((b) => b.high !== b.low || b.open !== b.close),
    volume: bars.some((b) => typeof b.volume === "number" && b.volume > 0),
  };
}

/** Run one registry def on bars and read back its registered lines (Charts' collectLines keys). */
function captureRegistry(def: IndicatorDef, bars: OhlcBar[], p: Record<string, number>): { lines: LineKeyed; order: LineSpec[] } {
  const { chart } = fakeChart();
  const registered: Array<{ s: RecSeries; key?: string }> = [];
  const register = (s: any, key?: string) => { registered.push({ s, key }); };
  const ctx: any = {
    chart, colors: new Proxy({}, { get: () => "#888888" }), baseLabel: "",
    register, refLine: () => { /* guides are not lines */ }, hiddenParts: new Set<string>(),
    // An ownCandles def (the engine's own) is told what these bars carry: candles where any bar has a range (a line's
    // closes standing in have none), and volume where any bar has some. The engine refuses what reads the rest.
    ...(def.ownCandles ? { source: barsCarry(bars) } : {}),
  };
  try {
    if (def.renderPane) def.renderPane(ctx, bars, p);
    else if (def.renderOverlay) def.renderOverlay(ctx, bars, p);
  } catch { /* an indicator that can't run on this input yields no lines */ }
  const lines: LineKeyed = {}; const order: LineSpec[] = [];
  let pos = 0;
  for (const { s, key } of registered) {
    let title = "";
    try { title = String(s.options()?.title ?? ""); } catch { /* untitled */ }
    if (!key && !title) continue;
    const k = key ?? `l${pos}`;
    pos++;
    if (k in lines) continue;
    lines[k] = pointsOf(s);
    order.push({ key: k, label: def.outputs?.find((o) => o.key === k)?.label || title || k });
  }
  return { lines, order };
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Effective params: given values over the indicator's defaults. */
export function indicatorParams(id: string, given?: Record<string, number>): Record<string, number> {
  const b = BUILTIN_BY_ID.get(id);
  if (b) { const out: Record<string, number> = {}; for (const pr of b.ind.params) { const v = given?.[pr.key]; out[pr.key] = typeof v === "number" && Number.isFinite(v) ? v : pr.default; } return out; }
  const def = getIndicatorDef(id);
  return def ? resolveParams(def, { enabled: true, params: given ?? {} }) : { ...(given ?? {}) };
}

/** Every line an indicator produces on `bars`, keyed like Charts publishes them. */
export function computeLines(id: string, bars: OhlcBar[], params?: Record<string, number>): LineKeyed {
  const p = indicatorParams(id, params);
  const b = BUILTIN_BY_ID.get(id);
  if (b) { try { return b.run(bars, p); } catch { return {}; } }
  const def = getIndicatorDef(id);
  return def ? captureRegistry(def, bars, p).lines : {};
}

/** A line as bars (open = high = low = close) — how an indicator runs on another indicator. */
export function lineToBars(line: DataPoint[]): OhlcBar[] {
  const out: OhlcBar[] = [];
  for (const d of line) if (typeof d.value === "number" && Number.isFinite(d.value)) out.push({ time: d.time, open: d.value, high: d.value, low: d.value, close: d.value });
  return out;
}

// Synthetic probe input for discovering output lines of defs that don't declare them.
function probeBars(): OhlcBar[] {
  let a = 12345 >>> 0; const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out: OhlcBar[] = []; let px = 100; const d0 = Date.UTC(2015, 0, 5);
  for (let i = 0, day = 0; i < 700; day++) {
    const dt = new Date(d0 + day * 86400000); const dow = dt.getUTCDay(); if (dow === 0 || dow === 6) continue;
    const o = px; px = Math.max(1, px * (1 + (r() - 0.5) * 0.03)); const hi = Math.max(o, px) * (1 + r() * 0.01), lo = Math.min(o, px) * (1 - r() * 0.01);
    out.push({ time: dt.toISOString().slice(0, 10), open: o, high: hi, low: lo, close: px }); i++;
  }
  return out;
}

let catalogMemo: ComputeIndicator[] | null = null;
/** Every indicator the builder offers, registry order then built-ins. */
export function computeCatalog(): ComputeIndicator[] {
  if (catalogMemo) return catalogMemo;
  const bars = probeBars();
  const out: ComputeIndicator[] = BUILTINS.map((b) => ({ ...b.ind, builtin: true, overlay: false, priceOnly: false }));
  for (const def of ALL_REGISTRY_INDICATORS) {
    if (SHAPES_ONLY.has(def.id)) continue;
    let outputs: LineSpec[] = def.outputs ? [...def.outputs] : [];
    if (!outputs.length) outputs = captureRegistry(def, bars, resolveParams(def, { enabled: true })).order;
    if (!outputs.length) continue; // draws markers only (TD setups) — nothing numeric to judge
    out.push({
      id: def.id, label: def.label, category: def.category, params: def.params, outputs,
      primary: def.primaryOutput ?? outputs[0].key, closeOnly: !!def.worksOnCloseOnly,
      priceOnly: PRICE_ONLY.has(def.id), overlay: def.renderTarget === "overlay", builtin: false,
    });
  }
  catalogMemo = out;
  return out;
}

export function computeIndicator(id: string): ComputeIndicator | undefined {
  return computeCatalog().find((c) => c.id === id);
}

/** Indicators whose value at t depends on bars after t (whole-sample fits) —
 *  found by scripts/test-indicator-compute.ts; the judge falls back to
 *  re-computing as of each validation date for these. */
export const NON_CAUSAL_INDICATORS = new Set<string>([
  "ichimoku",  // Chikou is plotted 26 bars back
  "kalman",    // smoother pass revises past values
  "hmmregime", // whole-sample HMM fit
  "macdsr",    // levels re-anchor as new swings print
]);
