// Optional per-pair extras for POST /api/pairs-screen:
//
//  • Relative multiple z — the log of metric(A)/metric(B) (e.g. P/FFO FY2),
//    z-scored against its own trailing window (population σ). Log ratio so the
//    two orientations are exact mirrors: z(B/A) = −z(A/B).
//  • MA slope state — the /ma-slope inflection engine (computeMaSlopeSeries,
//    default detection params) run on a pair ratio series, reduced to the
//    current slope/curvature and the last slope / curvature inflection.
//
// Pure: callers hand in aligned date-index → value maps.

import { defaultMaSlopeParams } from "@/lib/maSlope";
import { computeMaSlopeSeries } from "@/lib/engine/charts";
import { MA_TYPES, type MaType } from "@/lib/maEngine";

export interface RelMultOpts {
  metric: string;
  /** Trailing window in aligned observations; 0 = full history. */
  lookback: number;
  /** "cheapFirst" orients each pair so A is the relatively cheap leg (z ≤ 0). */
  orient: "asis" | "cheapFirst";
}

export interface MaStateOpts {
  /** "screen" = the screen's metric A ÷ metric B series; "rel" = the relative multiple ratio. */
  source: "screen" | "rel";
  maType: MaType;
  period: number;
  slopeLookback: number;
}

export interface RelMultResult {
  z: number;
  ratio: number;
  pctile: number;
  n: number;
  /** Aligned ratio series (A/B), oldest → newest — for the MA "rel" source. */
  series: number[];
}

export interface MaStateResult {
  maSlope: number | null;
  maCurv: number | null;
  maSlopeDir: "up" | "down" | null;
  maSlopeBarsAgo: number | null;
  maCurvDir: "up" | "down" | null;
  maCurvBarsAgo: number | null;
}

const MIN_REL_OBS = 30;

export function parseRelMultOpts(raw: any): RelMultOpts | null {
  if (!raw || typeof raw.metric !== "string" || !raw.metric) return null;
  const lb = Number(raw.lookback);
  return {
    metric: raw.metric,
    lookback: Number.isFinite(lb) && lb > 0 ? Math.round(lb) : 0,
    orient: raw.orient === "asis" ? "asis" : "cheapFirst",
  };
}

export function parseMaStateOpts(raw: any): MaStateOpts | null {
  if (!raw) return null;
  const maType = MA_TYPES.includes(raw.maType) ? (raw.maType as MaType) : "DEMA";
  const period = Math.max(2, Math.min(500, Math.round(Number(raw.period) || 20)));
  const slopeLookback = Math.max(1, Math.min(50, Math.round(Number(raw.slopeLookback) || 3)));
  return { source: raw.source === "rel" ? "rel" : "screen", maType, period, slopeLookback };
}

/** z of the latest log(A/B) vs the trailing window; null when < 30 aligned obs. */
export function relMultipleZ(
  mapA: Map<number, number>,
  mapB: Map<number, number>,
  nDates: number,
  lookback: number,
): RelMultResult | null {
  const series: number[] = [];
  for (let k = 0; k < nDates; k++) {
    const a = mapA.get(k);
    const b = mapB.get(k);
    // Multiples go negative / blank when earnings do — no meaningful ratio there.
    if (a !== undefined && b !== undefined && a > 0 && b > 0) series.push(a / b);
  }
  const n = series.length;
  if (n < MIN_REL_OBS) return null;
  const start = lookback > 0 ? Math.max(0, n - lookback) : 0;
  const w = n - start;
  if (w < MIN_REL_OBS) return null;
  let sum = 0, sumSq = 0;
  for (let k = start; k < n; k++) {
    const v = Math.log(series[k]);
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / w;
  const std = Math.sqrt(Math.max(0, sumSq / w - mean * mean));
  const last = Math.log(series[n - 1]);
  const z = std === 0 ? 0 : (last - mean) / std;
  let below = 0;
  for (let k = start; k < n - 1; k++) if (series[k] < series[n - 1]) below++;
  const pctile = w > 1 ? (below / (w - 1)) * 100 : 50;
  return { z, ratio: series[n - 1], pctile, n: w, series };
}

/** Current MA slope state of a ratio series via the /ma-slope engine. */
export function maSlopeState(fullRatio: number[], opts: MaStateOpts): MaStateResult | null {
  if (fullRatio.length < opts.period * 3 + 20) return null;
  // Only the current state is needed, so run the engine on a recent tail:
  // MA warmup + the 250-bar MAD window + slack. Full history costs ~20 ms per
  // pair (thousands of pairs per screen); a 750-bar tail ~2.5 ms, with the
  // same latest inflections on real pairs.
  const tail = Math.max(750, opts.period * 4 + 500);
  const ratio = fullRatio.length > tail ? fullRatio.slice(-tail) : fullRatio;
  const n = ratio.length;
  const params = { ...defaultMaSlopeParams(opts.maType, opts.period), slopeLookback: opts.slopeLookback };
  const s = computeMaSlopeSeries(ratio, params);
  const lastSlope = s.slope[n - 1];
  const lastCurv = s.curvature[n - 1];
  let slopeEv: { idx: number; direction: "up" | "down" } | null = null;
  let curvEv: { idx: number; direction: "up" | "down" } | null = null;
  for (let i = s.events.length - 1; i >= 0 && (!slopeEv || !curvEv); i--) {
    const e = s.events[i];
    if (e.kind === "slope" && !slopeEv) slopeEv = e;
    else if (e.kind === "curvature" && !curvEv) curvEv = e;
  }
  const sign = (v: number | null): "up" | "down" | null => (v == null || v === 0 ? null : v > 0 ? "up" : "down");
  const r2 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  return {
    maSlope: r2(lastSlope),
    maCurv: r2(lastCurv),
    // Regime = the Schmitt-trigger state (last inflection); before the first
    // inflection fall back to the raw sign.
    maSlopeDir: slopeEv ? slopeEv.direction : sign(lastSlope),
    maSlopeBarsAgo: slopeEv ? n - 1 - slopeEv.idx : null,
    maCurvDir: curvEv ? curvEv.direction : sign(lastCurv),
    maCurvBarsAgo: curvEv ? n - 1 - curvEv.idx : null,
  };
}
