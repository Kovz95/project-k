// Scatter's fit (pages/Scatter.tsx): the points it fits, the line over all of them or one a group, each name's residual
// from it, the three furthest above and below, the band around it and the LOESS curve, with the page's labels. Moved
// here from the page on 2026-12-26 as it stood, so the MCP connector's metric_cross_section answers the page's own fit.
// Pure.
import { computeRegression, type RegressionResult } from "@/lib/planeBacktest";

export interface XY { x: number; y: number }

/** The page's "Regression" choices: one line over every name, or one a group at a classification level. */
export const REGRESSION_LEVEL_OPTIONS = [
  { key: "none", label: "All (universe)" },
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Industry Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
];

// LOESS (local linear, tricube weights) — returns a sorted smooth curve.
export function loessCurve(points: XY[], span: number, nOut = 64): XY[] {
  const n = points.length;
  if (n < 4) return [];
  const pts = points.slice().sort((a, b) => a.x - b.x);
  const xs = pts.map((p) => p.x);
  const xMin = xs[0], xMax = xs[n - 1];
  if (xMax - xMin < 1e-12) return [];
  const k = Math.max(2, Math.floor(Math.min(1, Math.max(0.1, span)) * n));
  const out: XY[] = [];
  for (let i = 0; i < nOut; i++) {
    const x0 = xMin + ((xMax - xMin) * i) / (nOut - 1);
    const sorted = xs.map((x) => Math.abs(x - x0)).sort((a, b) => a - b);
    const h = sorted[Math.min(k, n) - 1] || 1e-9;
    let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
    for (let j = 0; j < n; j++) {
      const d = Math.abs(pts[j].x - x0) / (h || 1e-9);
      if (d >= 1) continue;
      const w = (1 - d ** 3) ** 3;
      sw += w; swx += w * pts[j].x; swy += w * pts[j].y; swxx += w * pts[j].x * pts[j].x; swxy += w * pts[j].x * pts[j].y;
    }
    if (sw === 0) continue;
    const denom = sw * swxx - swx * swx;
    const yhat = Math.abs(denom) < 1e-12
      ? swy / sw
      : (() => { const b = (sw * swxy - swx * swy) / denom; const a = (swy - b * swx) / sw; return a + b * x0; })();
    out.push({ x: x0, y: yhat });
  }
  return out;
}

// Inverse normal CDF (Acklam) — for confidence-band z, then bumped to a t-quantile.
export function invNorm(p: number): number {
  if (p <= 0) return -6; if (p >= 1) return 6;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export function tCritical(conf: number, dof: number): number {
  const z = invNorm(1 - (1 - conf) / 2);
  if (dof >= 100) return z;
  // Cornish–Fisher bump from z to Student-t
  return z + (z ** 3 + z) / (4 * dof) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * dof * dof);
}

/** The points the page draws: on a log axis a value at or below 0 has no place, and the rest are read as log10. */
export function transformPoints<P extends XY>(points: P[], logX: boolean, logY: boolean): (P & { _rawX: number; _rawY: number })[] {
  return points
    .filter((p) => !(logX && p.x <= 0) && !(logY && p.y <= 0))
    .map((p) => ({
      ...p,
      x: logX ? Math.log10(p.x) : p.x,
      y: logY ? Math.log10(p.y) : p.y,
      _rawX: p.x,
      _rawY: p.y,
    }));
}

/** The line over every name, drawn when the Regression switch is on at "All (universe)" and 3 names or more are on. */
export function overallFitOf(points: XY[], showRegression: boolean, regressionLevel: string): RegressionResult | null {
  return !showRegression || regressionLevel !== "none" || points.length < 3
    ? null
    : computeRegression(points.map((p) => ({ x: p.x, y: p.y })));
}

/** One line a group at the level chosen (a name without one is "Other"), for each group of 3 names or more. */
export function groupFitsOf(points: XY[], showRegression: boolean, regressionLevel: string): { group: string; reg: RegressionResult; points: XY[] }[] {
  if (!showRegression || regressionLevel === "none") return [];
  const groups: Record<string, { x: number; y: number }[]> = {};
  for (const p of points) {
    const key = (p as any)[regressionLevel] || "Other";
    if (!groups[key]) groups[key] = [];
    groups[key].push({ x: p.x, y: p.y });
  }
  return Object.entries(groups)
    .filter(([, pts]) => pts.length >= 3)
    .map(([group, pts]) => ({ group, reg: computeRegression(pts), points: pts }))
    .sort((a, b) => a.group.localeCompare(b.group));
}

/** Each name's distance from the line, in the plot's units (log10 on a log axis): above it is positive. */
export function residualsOf(points: (XY & { ticker: string })[], reg: RegressionResult): { ticker: string; residual: number }[] {
  const { slope, intercept } = reg;
  return points.map((p) => ({
    ticker: p.ticker,
    residual: p.y - (slope * p.x + intercept),
  }));
}

/** The Outliers switch: the three names furthest above the line over every name and the three furthest below, from 5
 *  names on (the line is fitted for them when the page draws group lines instead). */
export function outliersOf(points: (XY & { ticker: string })[], overallRegression: RegressionResult | null, showOutliers: boolean): { above: string[]; below: string[] } {
  if (!showOutliers || points.length < 5) return { above: [], below: [] };
  const reg =
    overallRegression ??
    (points.length >= 3
      ? computeRegression(points.map((p) => ({ x: p.x, y: p.y })))
      : null);
  if (!reg) return { above: [], below: [] };
  const residuals = residualsOf(points, reg);
  residuals.sort((a, b) => b.residual - a.residual);
  return {
    above: residuals.slice(0, 3).map((r) => r.ticker),
    below: residuals.slice(-3).map((r) => r.ticker),
  };
}

export interface ConfBand { slope: number; intercept: number; se: number; t: number; mx: number; ssxx: number; n: number }

/** The confidence band around the line over every name (the mean response's, at the level chosen), from 4 names on. */
export function confBandOf(points: XY[], overallRegression: RegressionResult | null, showConfBand: boolean, confLevel: number): ConfBand | null {
  if (!showConfBand || !overallRegression || points.length < 4) return null;
  const { slope, intercept } = overallRegression;
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const ssxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  let sse = 0;
  for (const p of points) { const r = p.y - (slope * p.x + intercept); sse += r * r; }
  const dof = n - 2;
  if (dof < 1 || ssxx <= 0) return null;
  const se = Math.sqrt(sse / dof);
  return { slope, intercept, se, t: tCritical(confLevel / 100, dof), mx, ssxx, n };
}

/** The band's half-width at x. */
export function bandHalfWidth(band: ConfBand, xv: number): number {
  const { se, t, mx, ssxx, n: nB } = band;
  return t * se * Math.sqrt(1 / nB + ((xv - mx) ** 2) / ssxx);
}

/** The LOESS curve, from 6 names on. */
export function loessOf(points: XY[], showLoess: boolean, loessSpan: number): XY[] | null {
  return !showLoess || points.length < 6 ? null : loessCurve(points.map((p) => ({ x: p.x, y: p.y })), loessSpan);
}

/** The words the page writes on the plot beside the line over every name, and beside each group's. */
export const fitLabel = (reg: RegressionResult): string => `R²=${reg.rSquared.toFixed(3)}  β=${reg.slope.toFixed(3)}  α=${reg.intercept.toFixed(2)}`;
export const groupFitLabel = (group: string, reg: RegressionResult, n: number): string => `${group.replace(" Equity REITs", "").slice(0, 20)} R²=${reg.rSquared.toFixed(2)} n=${n}`;
export const ABOVE_LINE = "Above = expensive";
export const BELOW_LINE = "Below = cheap";
