// The Scatter page's "Plane Backtest": names sorted into quintiles on a signal at each rebalance date, held to the
// next, with the quintiles' compounded equal-weight returns, the top-minus-bottom spread and the Spearman IC. Moved
// here from pages/Scatter.tsx on 2026-12-25, unchanged, so the MCP connector's quintile_backtest computes the page's
// own numbers from the same samples (GET /api/scatter-backtest). Pure: no imports.

export interface RegressionResult {
  slope: number;
  intercept: number;
  rSquared: number;
}

export function computeRegression(points: { x: number; y: number }[]): RegressionResult {
  const n = points.length;
  if (n < 2) return { slope: 0, intercept: 0, rSquared: 0 };
  let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
  for (const p of points) { sx += p.x; sy += p.y; sxy += p.x * p.y; sxx += p.x * p.x; syy += p.y * p.y; }
  const mx = sx / n;
  const my = sy / n;
  const ssxx = sxx - n * mx * mx;
  const ssxy = sxy - n * mx * my;
  const ssyy = syy - n * my * my;
  const slope = ssxx === 0 ? 0 : ssxy / ssxx;
  const intercept = my - slope * mx;
  const rSquared = ssxx === 0 || ssyy === 0 ? 0 : (ssxy * ssxy) / (ssxx * ssyy);
  return { slope, intercept, rSquared };
}

export function pearsonCorr(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  const denom = Math.sqrt(saa * sbb);
  return denom < 1e-12 ? 0 : sab / denom;
}

// Average-tie ranks for Spearman correlation.
export function rankArray(vals: number[]): number[] {
  const order = vals.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const ranks = new Array(vals.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2;
    for (let k = i; k <= j; k++) ranks[order[k][1]] = avg;
    i = j + 1;
  }
  return ranks;
}

export function spearmanCorr(a: number[], b: number[]): number {
  return pearsonCorr(rankArray(a), rankArray(b));
}

export function sampleStdArr(vals: number[]): number {
  const n = vals.length;
  if (n < 2) return 0;
  const m = vals.reduce((s, v) => s + v, 0) / n;
  const v = vals.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1);
  return Math.sqrt(v);
}

/** Quintiles. */
export const PLANE_BT_Q = 5;

/** What GET /api/scatter-backtest answers: X, Y and the close of every name at each rebalance date. */
export interface PlaneBacktestData {
  dates: string[];
  step: number;
  tickers: { ticker: string; x: (number | null)[] | null; y: (number | null)[] | null; close: (number | null)[] | null }[];
}

/** The signal names are sorted on: X, Y, or how far Y sits from the line fitted through that date's names. */
export type PlaneSignal = "x" | "y" | "residual";

export interface PlaneBacktestResult {
  usedDates: string[];
  /** Growth of 1 per quintile, lowest signal first. */
  curves: number[][];
  spreadCurve: number[];
  annQ: number[];
  annSpread: number;
  spreadHit: number;
  icMean: number;
  icT: number;
  nPeriods: number;
  avgNames: number;
}

/** Rebalance each sampled date: rank by signal into quintiles, hold to the next sample, compound equal-weight
 *  quintile returns + Q5−Q1 spread + Spearman IC. `eligible` limits the names (null = all). null = under 3 periods. */
export function planeBacktest(btData: PlaneBacktestData, signal: PlaneSignal | string, eligible: ((ticker: string) => boolean) | null): PlaneBacktestResult | null {
  const rows = eligible ? btData.tickers.filter((t) => eligible(t.ticker)) : btData.tickers;
  const nD = btData.dates.length;
  const quintRets: number[][] = [];
  const ics: number[] = [];
  const usedDates: string[] = [];
  let namesSum = 0;
  for (let t = 0; t + 1 < nD; t++) {
    const entries: { x: number; y: number; ret: number }[] = [];
    for (const r of rows) {
      const x = r.x?.[t], y = r.y?.[t], c0 = r.close?.[t], c1 = r.close?.[t + 1];
      if (x == null || y == null || c0 == null || c1 == null || c0 <= 0) continue;
      entries.push({ x, y, ret: c1 / c0 - 1 });
    }
    if (entries.length < 2 * PLANE_BT_Q) continue;
    // Skip dead periods (stale/ffilled closes at the data edge → all-zero returns).
    if (entries.filter((e) => e.ret !== 0).length < entries.length * 0.2) continue;
    let sigs: number[];
    if (signal === "x") sigs = entries.map((e) => e.x);
    else if (signal === "y") sigs = entries.map((e) => e.y);
    else {
      const reg = computeRegression(entries);
      sigs = entries.map((e) => e.y - (reg.slope * e.x + reg.intercept));
    }
    const order = sigs.map((s, i) => [s, i] as [number, number]).sort((a, b) => a[0] - b[0]);
    const qSum = new Array(PLANE_BT_Q).fill(0);
    const qN = new Array(PLANE_BT_Q).fill(0);
    order.forEach(([, i], pos) => {
      const q = Math.min(PLANE_BT_Q - 1, Math.floor((pos * PLANE_BT_Q) / order.length));
      qSum[q] += entries[i].ret;
      qN[q]++;
    });
    quintRets.push(qSum.map((s, q) => (qN[q] ? s / qN[q] : 0)));
    ics.push(spearmanCorr(sigs, entries.map((e) => e.ret)));
    usedDates.push(btData.dates[t + 1]);
    namesSum += entries.length;
  }
  if (quintRets.length < 3) return null;
  const curves: number[][] = Array.from({ length: PLANE_BT_Q }, () => [1]);
  const spreadCurve: number[] = [1];
  for (let t = 0; t < quintRets.length; t++) {
    for (let q = 0; q < PLANE_BT_Q; q++) curves[q].push(curves[q][t] * (1 + quintRets[t][q]));
    spreadCurve.push(spreadCurve[t] * (1 + quintRets[t][PLANE_BT_Q - 1] - quintRets[t][0]));
  }
  const perYear = 252 / btData.step;
  const ann = (curve: number[]) =>
    (Math.pow(curve[curve.length - 1], perYear / (curve.length - 1)) - 1) * 100;
  const icMean = ics.reduce((s, v) => s + v, 0) / ics.length;
  const icStd = sampleStdArr(ics);
  return {
    usedDates,
    curves,
    spreadCurve,
    annQ: curves.map(ann),
    annSpread: ann(spreadCurve),
    spreadHit: (quintRets.filter((r) => r[PLANE_BT_Q - 1] - r[0] > 0).length / quintRets.length) * 100,
    icMean,
    icT: icStd > 0 ? icMean / (icStd / Math.sqrt(ics.length)) : 0,
    nPeriods: quintRets.length,
    avgNames: namesSum / quintRets.length,
  };
}
