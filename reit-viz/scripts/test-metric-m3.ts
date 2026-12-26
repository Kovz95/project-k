import { sigmaMinChanges, densityGate } from "../shared/metricDensity";
// M3 of docs/metric-expansion-plan.md: Event Lab › Sigma (§3.6), Macro › Sensitivity (§3.7)
// and Macro › Regime quadrants (§3.8) on any metric.
//   • THE ×100 GOTCHA: getMetricSeries hands a decimal-percent yield over ×100 (4.5, not 0.045),
//     so a yield going 4.00 → 4.40 must read +40bp on every surface (client spec scale 100)
//   • Sigma: a planted ≥3σ level move on a synthetic yield is flagged (bp σ, annualised bp vol);
//     a quarterly series and a series with < 60 non-zero changes are refused by the gate;
//     past-move analogs in level mode measure forward changes in bp
//   • Macro Sensitivity: Y = 2 × factor + noise recovers β ≈ 2 "bp per bp"; Y = the factor
//     itself gives β = 1; the sampling gate refuses sparse series at fine frequencies
//   • Macro Regime quadrants: level-mode stats on a synthetic yield (avg monthly bp, % up,
//     no Sharpe); % mode on a multiple
//   • price output bit-identical to verbatim copies of the old code (σ math, Period rows,
//     σ-move detector, event study, regression kernel, regime stats) + price headers unchanged
// Run: npx tsx scripts/test-metric-m3.ts
import { changeSpec, changeBy } from "../shared/metricChange";
import {
  sigmaStep, logReturns, computeVolAndDistribution, empiricalPercentile, periodMoveFields, sigmaGateFor, gateTag,
} from "../client/src/lib/sigmaMetric";
import { detectSigmaMoves, dailyReturns } from "../client/src/lib/sigmaDetect";
import { runEventStudy } from "../client/src/lib/eventStudy";
import { runSigmaAnalogs, analogQueryKey, DEFAULT_ANALOG_QUERY } from "../client/src/lib/sigmaAnalogs";
import { SIGMA_LIVE_COLUMNS, SIGMA_PERIOD_COLUMNS, SIGMA_EARNINGS_COLUMNS, SIGMA_EARNINGS_INDEX_COLUMNS, SIGMA_ANALOG_COLUMNS, type SigmaColCtx } from "../client/src/lib/sigmaColumns";
import { headerOf } from "../client/src/lib/columns/types";
import { computeMacroSensitivity, type PeriodSeries, type SensConfig } from "../client/src/lib/macroSensitivity";
import { betaUnitLabel, sensDensityReason } from "../client/src/lib/macroSensEngine";
import { computeTickerRegimeStats, type CoarseRegime } from "../client/src/lib/macroRegimeStats";
import { metricView } from "../client/src/lib/metricView";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, to: string): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
function gbm(n: number, seed: number, start = 50, vol = 0.015): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < n; i++) { p *= Math.exp(gauss(r) * vol); out.push(p); }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// Verbatim copies of the pre-M3 code (git HEAD 50fa01b) for the price-identical checks.
// ════════════════════════════════════════════════════════════════════════════
const OLD_SIGMA = (() => {
const EWMA_LAMBDA = 0.94;
function sampleStd(arr: number[]): number | null {
  if (arr.length < 2) return null;
  const mean = arr.reduce((acc, v) => acc + v, 0) / arr.length;
  const sumSq = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0);
  return Math.sqrt(sumSq / (arr.length - 1));
}

function logReturns(closes: number[]): number[] {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev != null && curr != null && Number.isFinite(prev) && Number.isFinite(curr) && prev > 0 && curr > 0) {
      rets.push(Math.log(curr / prev));
    }
  }
  return rets;
}

function rollingSum(arr: number[], windowSize: number): number[] {
  if (windowSize <= 1) return arr.slice();
  if (arr.length < windowSize) return [];
  const result = new Array(arr.length - windowSize + 1);
  let sum = 0;
  for (let i = 0; i < windowSize; i++) sum += arr[i];
  result[0] = sum;
  for (let i = windowSize; i < arr.length; i++) {
    sum += arr[i] - arr[i - windowSize];
    result[i - windowSize + 1] = sum;
  }
  return result;
}

function ewmaVol(returns: number[], lambda: number = EWMA_LAMBDA): number | null {
  if (returns.length < 5) return null;
  const warmupLen = Math.max(5, Math.min(20, Math.floor(returns.length / 4)));
  const warmup = returns.slice(0, warmupLen);
  const warmupMean = warmup.reduce((acc, v) => acc + v, 0) / warmupLen;
  let variance = warmup.reduce((acc, v) => acc + (v - warmupMean) * (v - warmupMean), 0) / warmupLen;
  for (let i = warmupLen; i < returns.length; i++) {
    const r = returns[i - 1];
    variance = lambda * variance + (1 - lambda) * r * r;
  }
  return !Number.isFinite(variance) || variance <= 0 ? null : Math.sqrt(variance);
}

function empiricalPercentile(distribution: number[], value: number): number | null {
  if (!Number.isFinite(value) || distribution.length === 0) return null;
  let below = 0;
  let equal = 0;
  for (const v of distribution) {
    if (Number.isFinite(v)) {
      if (v < value) below++;
      else if (v === value) equal++;
    }
  }
  return (below + 0.5 * equal) / distribution.length * 100;
}

interface VolAndDistribution {
  sigmaDaily: number | null;
  sigmaEwmaDaily: number | null;
  hvWindow: number;
  nDayReturnDistribution: number[];
}

function computeVolAndDistribution(
  closes: number[],
  endIdx: number,
  lookbackDays: number,
  horizonN: number,
): VolAndDistribution {
  if (endIdx < 1) {
    return { sigmaDaily: null, sigmaEwmaDaily: null, hvWindow: 0, nDayReturnDistribution: [] };
  }
  const startIdx = Math.max(1, endIdx - lookbackDays + 1);
  const window = closes.slice(Math.max(0, startIdx - 1), endIdx + 1);
  const rets = logReturns(window);
  if (rets.length < 5) {
    return { sigmaDaily: null, sigmaEwmaDaily: null, hvWindow: rets.length, nDayReturnDistribution: [] };
  }
  const sigmaDaily = sampleStd(rets);
  const sigmaEwmaDaily = ewmaVol(rets);
  const nDayDist = rollingSum(rets, Math.max(1, horizonN));
  return {
    sigmaDaily,
    sigmaEwmaDaily,
    hvWindow: rets.length,
    nDayReturnDistribution: nDayDist,
  };
}


interface OldRow { closes: number[]; sigmaDaily: number | null; sigmaEwmaDaily: number | null }
function periodRow(row: OldRow, w: number, lookbackDays: number) {
  const sqrtW = Math.sqrt(w);
      const closes = row.closes;
      const nlen = closes.length;
      if (nlen <= w) {
        return { ...row, last: null, previousClose: null, dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0 };
      }
      const lastClose = closes[nlen - 1];
      const prevClose = closes[nlen - 1 - w];
      let logRet: number | null = null;
      let sigmaMove: number | null = null;
      let sigmaMoveEwma: number | null = null;
      let pctChangeN: number | null = null;
      let percentile: number | null = null;
      let percentileN = 0;
      if (Number.isFinite(lastClose) && Number.isFinite(prevClose) && lastClose > 0 && prevClose > 0) {
        logRet = Math.log(lastClose / prevClose);
        pctChangeN = Math.exp(logRet) - 1;
        if (row.sigmaDaily != null && row.sigmaDaily > 0) sigmaMove = logRet / (row.sigmaDaily * sqrtW);
        if (row.sigmaEwmaDaily != null && row.sigmaEwmaDaily > 0) sigmaMoveEwma = logRet / (row.sigmaEwmaDaily * sqrtW);
        const dist = computeVolAndDistribution(closes, nlen - 1, lookbackDays, w).nDayReturnDistribution;
        if (dist.length > 0) {
          percentile = empiricalPercentile(dist, logRet);
          percentileN = dist.length;
        }
      }
      const dollarChange = Number.isFinite(lastClose) && Number.isFinite(prevClose) ? lastClose - prevClose : null;
      return { ...row, last: lastClose, previousClose: prevClose, dollarChange, pctChange: pctChangeN, logReturnToday: null, logReturnN: logRet, pctChangeN, sigmaMove, sigmaMoveEwma, percentile, percentileN };
}
return { logReturns, computeVolAndDistribution, empiricalPercentile, periodRow };
})();

const OLD_MS = (() => {
// Macro Sensitivity kernel — how much a stock's return moves per unit move in a
// macro factor (10Y yield, 2s10s, oil, CPI, another ticker…), optionally
// controlling for the market. Pure: imported by workers/macroSensitivity.worker.ts
// and by the page's inline fallback.
//
// Model (per ticker, per period at the chosen frequency):
//   raw:        r_t = a + β·Δx_{t-lag}                    + e
//   controlled: r_t = a + β·Δx_{t-lag} + β_m·r_mkt,t      + e
// r = stock log return (%), r_mkt = market log return (%), Δx = factor change in
// bp for rate-type factors ("diff") or log change in % for level-type factors
// ("pct"). Reported β is scaled to "% return per +100bp" (diff) or "% return
// per +1% factor move" (pct, i.e. an elasticity). t-stats are plain OLS.

type SensFreq = "daily" | "weekly" | "monthly" | "quarterly";
type FactorKind = "diff" | "pct";

const FREQ_ORDER: SensFreq[] = ["daily", "weekly", "monthly", "quarterly"];

/** A series sampled to one value per period (last observation in the period). */
interface PeriodSeries {
  keys: string[];
  /** Last actual observation date inside each period (YYYY-MM-DD). */
  dates: string[];
  values: number[];
}

interface SensConfig {
  factorKind: FactorKind;
  /** "%"-unit rate series: Δ ×100 → bp. "bps" series: already bp. */
  factorToBp: number;
  /** Factor change leads the stock return by this many periods. */
  lag: number;
  /** Full-sample stats use periods whose date ≥ this (YYYY-MM-DD; "" = all). */
  startDate: string;
  rollWindow: number;
  /** Trailing periods used to classify the factor as rising / falling. */
  regimeWindow: number;
  minObs: number;
  /** Rolling-beta sparkline points. */
  sparkPoints: number;
}

interface SensPayload {
  ticker: string;
  stock: PeriodSeries;
  factor: PeriodSeries;
  market: PeriodSeries | null;
  cfg: SensConfig;
}

interface SensRow {
  ticker: string;
  n: number;
  start: string;
  end: string;
  /** Raw (factor-only) regression. */
  beta: number;
  t: number;
  r2: number;
  corr: number;
  /** Market-controlled regression (null when no market control). */
  betaCtrl: number | null;
  tCtrl: number | null;
  betaMkt: number | null;
  r2Ctrl: number | null;
  /** Headline model = controlled when available, else raw. */
  rollNow: number | null;
  rollPctile: number | null;
  rollMin: number | null;
  rollMed: number | null;
  rollMax: number | null;
  betaRising: number | null;
  nRising: number;
  betaFalling: number | null;
  nFalling: number;
  spark: number[];
  sparkStart: string;
  sparkEnd: string;
}

// ─── Period keys ─────────────────────────────────────────────────────────────

/** Period key for a YYYY-MM-DD date. Weekly keys are the week's Friday
 *  (Sat/Sun observations — e.g. weekly claims — fold into the week just ended). */
function periodKey(date: string, freq: SensFreq): string {
  if (freq === "daily") return date;
  if (freq === "monthly") return date.slice(0, 7);
  if (freq === "quarterly") {
    const m = parseInt(date.slice(5, 7), 10);
    return `${date.slice(0, 4)}-Q${Math.floor((m - 1) / 3) + 1}`;
  }
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay();
  const offset = dow === 6 ? -1 : dow === 0 ? -2 : 5 - dow;
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** Sample ascending (date, value) observations to the last value per period. */
function samplePeriods(dates: string[], values: number[], freq: SensFreq): PeriodSeries {
  const out: PeriodSeries = { keys: [], dates: [], values: [] };
  for (let i = 0; i < dates.length; i++) {
    const v = values[i];
    const d = dates[i];
    if (!d || v == null || !Number.isFinite(v)) continue;
    const k = periodKey(d, freq);
    const last = out.keys.length - 1;
    if (last >= 0 && out.keys[last] === k) {
      out.dates[last] = d;
      out.values[last] = v;
    } else if (last < 0 || k > out.keys[last]) {
      out.keys.push(k);
      out.dates.push(d);
      out.values.push(v);
    }
  }
  return out;
}

// ─── OLS helpers ─────────────────────────────────────────────────────────────

interface Sums { n: number; x: number; y: number; m: number; xx: number; xy: number; mm: number; xm: number; my: number; yy: number }
const zeroSums = (): Sums => ({ n: 0, x: 0, y: 0, m: 0, xx: 0, xy: 0, mm: 0, xm: 0, my: 0, yy: 0 });

function addObs(s: Sums, x: number, y: number, m: number, sign: 1 | -1) {
  s.n += sign; s.x += sign * x; s.y += sign * y; s.m += sign * m;
  s.xx += sign * x * x; s.xy += sign * x * y; s.mm += sign * m * m;
  s.xm += sign * x * m; s.my += sign * m * y; s.yy += sign * y * y;
}

interface Fit { beta: number; t: number; r2: number; corr: number; betaMkt: number | null }

function fit(s: Sums, withMkt: boolean): Fit | null {
  const n = s.n;
  if (n < 5) return null;
  const Sxx = s.xx - (s.x * s.x) / n;
  const Syy = s.yy - (s.y * s.y) / n;
  const Sxy = s.xy - (s.x * s.y) / n;
  if (!(Sxx > 1e-12) || !(Syy > 1e-12)) return null;
  const corr = Sxy / Math.sqrt(Sxx * Syy);
  if (!withMkt) {
    const beta = Sxy / Sxx;
    const ssr = Math.max(0, Syy - beta * Sxy);
    const se = Math.sqrt(ssr / (n - 2) / Sxx);
    return { beta, t: se > 0 ? beta / se : 0, r2: 1 - ssr / Syy, corr, betaMkt: null };
  }
  const Smm = s.mm - (s.m * s.m) / n;
  const Sxm = s.xm - (s.x * s.m) / n;
  const Smy = s.my - (s.m * s.y) / n;
  const det = Sxx * Smm - Sxm * Sxm;
  if (!(Smm > 1e-12) || !(det > 1e-12 * Sxx * Smm)) return null;
  const beta = (Smm * Sxy - Sxm * Smy) / det;
  const betaMkt = (Sxx * Smy - Sxm * Sxy) / det;
  const ssr = Math.max(0, Syy - beta * Sxy - betaMkt * Smy);
  const se = Math.sqrt((ssr / (n - 3)) * (Smm / det));
  return { beta, t: se > 0 ? beta / se : 0, r2: 1 - ssr / Syy, corr, betaMkt };
}

// ─── Kernel ──────────────────────────────────────────────────────────────────

function computeMacroSensitivity(p: SensPayload): SensRow | { ticker: string; skip: string } {
  const { stock, factor, market, cfg } = p;
  const fMap = new Map<string, number>();
  for (let i = 0; i < factor.keys.length; i++) fMap.set(factor.keys[i], factor.values[i]);
  const mMap = market ? new Map<string, number>() : null;
  if (market && mMap) for (let i = 0; i < market.keys.length; i++) mMap.set(market.keys[i], market.values[i]);

  // Common periods (stock ∩ factor ∩ market). A missing period simply makes
  // the next change span the gap — for every leg alike.
  const dates: string[] = [];
  const sv: number[] = [];
  const fv: number[] = [];
  const mv: number[] = [];
  for (let i = 0; i < stock.keys.length; i++) {
    const k = stock.keys[i];
    const f = fMap.get(k);
    if (f == null || !Number.isFinite(f)) continue;
    let m = 0;
    if (mMap) {
      const mm = mMap.get(k);
      if (mm == null || !(mm > 0)) continue;
      m = mm;
    }
    const s = stock.values[i];
    if (!(s > 0)) continue;
    if (cfg.factorKind === "pct" && !(f > 0)) continue;
    dates.push(stock.dates[i]); sv.push(s); fv.push(f); mv.push(m);
  }

  const withMkt = !!market;
  const lag = Math.max(0, Math.floor(cfg.lag));
  // Change series aligned on index i (return from i-1 → i).
  const N = dates.length;
  const dx: number[] = new Array(N).fill(NaN);
  const ry: number[] = new Array(N).fill(NaN);
  const rm: number[] = new Array(N).fill(NaN);
  for (let i = 1; i < N; i++) {
    ry[i] = Math.log(sv[i] / sv[i - 1]) * 100;
    rm[i] = withMkt ? Math.log(mv[i] / mv[i - 1]) * 100 : 0;
    dx[i] = cfg.factorKind === "diff" ? (fv[i] - fv[i - 1]) * cfg.factorToBp : Math.log(fv[i] / fv[i - 1]) * 100;
  }
  // Observation list: (y_i, x_{i-lag}, m_i) with i-lag ≥ 1.
  const obsIdx: number[] = [];
  for (let i = 1 + lag; i < N; i++) {
    if (Number.isFinite(ry[i]) && Number.isFinite(dx[i - lag]) && Number.isFinite(rm[i])) obsIdx.push(i);
  }
  const scale = cfg.factorKind === "diff" ? 100 : 1; // β per +100bp, or per +1%

  // Full-sample (lookback) fits
  const inWin = obsIdx.filter((i) => !cfg.startDate || dates[i] >= cfg.startDate);
  if (inWin.length < cfg.minObs) {
    return { ticker: p.ticker, skip: `only ${inWin.length} overlapping periods in range (need ${cfg.minObs})` };
  }
  const sAll = zeroSums();
  for (const i of inWin) addObs(sAll, dx[i - lag], ry[i], rm[i], 1);
  const raw = fit(sAll, false);
  if (!raw) return { ticker: p.ticker, skip: "flat factor or price series in range" };
  const ctrl = withMkt ? fit(sAll, true) : null;

  // Regimes: factor's trailing change over regimeWindow periods (on the common grid).
  const sRise = zeroSums();
  const sFall = zeroSums();
  const R = Math.max(1, Math.floor(cfg.regimeWindow));
  for (const i of inWin) {
    const j = i - lag; // regime of the factor move being priced
    if (j - R < 0) continue;
    const ch = fv[j] - fv[j - R];
    if (ch > 0) addObs(sRise, dx[j], ry[i], rm[i], 1);
    else if (ch < 0) addObs(sFall, dx[j], ry[i], rm[i], 1);
  }
  const minRegime = Math.max(10, Math.floor(cfg.minObs / 3));
  const fRise = sRise.n >= minRegime ? fit(sRise, withMkt) : null;
  const fFall = sFall.n >= minRegime ? fit(sFall, withMkt) : null;

  // Rolling β over the FULL available history (context for "now").
  const W = Math.max(10, Math.floor(cfg.rollWindow));
  const roll: number[] = [];
  const rollDates: string[] = [];
  if (obsIdx.length >= W) {
    const s = zeroSums();
    for (let q = 0; q < obsIdx.length; q++) {
      const i = obsIdx[q];
      addObs(s, dx[i - lag], ry[i], rm[i], 1);
      if (q >= W) {
        const o = obsIdx[q - W];
        addObs(s, dx[o - lag], ry[o], rm[o], -1);
      }
      if (q >= W - 1) {
        const f = fit(s, withMkt);
        if (f) { roll.push(f.beta * scale); rollDates.push(dates[i]); }
      }
    }
  }
  let rollNow: number | null = null, rollPctile: number | null = null;
  let rollMin: number | null = null, rollMed: number | null = null, rollMax: number | null = null;
  let spark: number[] = [];
  if (roll.length > 0) {
    rollNow = roll[roll.length - 1];
    const sorted = [...roll].sort((a, b) => a - b);
    rollMin = sorted[0];
    rollMax = sorted[sorted.length - 1];
    rollMed = sorted[Math.floor(sorted.length / 2)];
    let below = 0;
    for (const v of roll) if (v <= rollNow) below++;
    rollPctile = (below / roll.length) * 100;
    const P = Math.max(2, cfg.sparkPoints);
    if (roll.length <= P) spark = roll.map((v) => +v.toFixed(4));
    else for (let k = 0; k < P; k++) spark.push(+roll[Math.round((k * (roll.length - 1)) / (P - 1))].toFixed(4));
  }

  return {
    ticker: p.ticker,
    n: inWin.length,
    start: dates[inWin[0]],
    end: dates[inWin[inWin.length - 1]],
    beta: raw.beta * scale,
    t: raw.t,
    r2: raw.r2,
    corr: raw.corr,
    betaCtrl: ctrl ? ctrl.beta * scale : null,
    tCtrl: ctrl ? ctrl.t : null,
    betaMkt: ctrl ? ctrl.betaMkt : null,
    r2Ctrl: ctrl ? ctrl.r2 : null,
    rollNow, rollPctile, rollMin, rollMed, rollMax,
    betaRising: fRise ? fRise.beta * scale : null,
    nRising: sRise.n,
    betaFalling: fFall ? fFall.beta * scale : null,
    nFalling: sFall.n,
    spark,
    sparkStart: rollDates[0] ?? "",
    sparkEnd: rollDates[rollDates.length - 1] ?? "",
  };
}

async function runMacroSensitivity(p: SensPayload) {
  return computeMacroSensitivity(p);
}

return { computeMacroSensitivity };
})();

const OLD_REGIME = (() => {
type CoarseRegime = "GOLDILOCKS" | "REFLATION" | "STAGFLATION" | "DEFLATION";
interface TickerRegimeStat { ticker: string; regime: CoarseRegime; monthsObserved: number; annualizedReturn: number; hitRate: number; sharpe: number; totalReturn: number }
type RegimeClassification = { month: string; smoothedRegime: CoarseRegime };
function computeTickerRegimeStats(
  ticker: string,
  closeSeries: Array<{ time: string; value: number }>,
  classifications: RegimeClassification[],
  minObs = 6
): TickerRegimeStat[] {
  const monthToClose = new Map<string, number>();
  for (const pt of closeSeries) {
    if (Number.isFinite(pt.value) && pt.value > 0) monthToClose.set(pt.time.slice(0, 7), pt.value);
  }
  const prev = (m: Map<string, number>, k: string) => {
    const arr = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const idx = arr.findIndex(([key]) => key === k);
    return idx > 0 ? arr[idx - 1][1] : undefined;
  };
  const byRegime: Record<CoarseRegime, number[]> = { GOLDILOCKS: [], REFLATION: [], STAGFLATION: [], DEFLATION: [] };
  for (const cls of classifications) {
    const mo = cls.month.slice(0, 7);
    const cur = monthToClose.get(mo);
    if (cur !== undefined && Number.isFinite(cur)) {
      const pv = prev(monthToClose, mo);
      if (pv && pv > 0) byRegime[cls.smoothedRegime].push((cur / pv - 1) * 100);
    }
  }
  const stats: TickerRegimeStat[] = [];
  for (const [regime, returns] of Object.entries(byRegime) as [CoarseRegime, number[]][]) {
    if (returns.length < minObs) continue;
    const avg = returns.reduce((s, v) => s + v, 0) / returns.length;
    const variance = returns.reduce((s, v) => s + (v - avg) ** 2, 0) / returns.length;
    const stdDev = Math.sqrt(variance);
    const totalReturn = (returns.reduce((s, v) => s * (1 + v / 100), 1) - 1) * 100;
    const geoMonthly = Math.pow(1 + totalReturn / 100, 1 / returns.length) - 1;
    const annualizedReturn = (Math.pow(1 + geoMonthly, 12) - 1) * 100;
    const annVol = stdDev * Math.sqrt(12);
    const sharpe = annVol > 0 ? (annualizedReturn - 2) / annVol : 0;
    const hitRate = returns.filter(v => v >= 0).length / returns.length * 100;
    stats.push({ ticker, regime, monthsObserved: returns.length, annualizedReturn, hitRate, sharpe, totalReturn });
  }
  return stats;
}


return { computeTickerRegimeStats };
})();

const OLD_SD = (() => {
// Sigma-move detector — THE single definition of "a ±kσ day" (docs/sigma-analogs-plan.md).
//
// Pure (no fetch, no window) so it runs in Web Workers. eventSources' sigma
// branch calls this verbatim; lib/sigmaAnalogs.ts reuses it for the Sigma tab's
// "past moves". Math is the PriceAction port unchanged: daily % returns, z =
// (r − μ) / σ with μ/σ from the TRAILING window [i−w, i) (rolling) or the full
// history (full); strictly no look-ahead on the rolling basis.
//
// `sigmaMax` (optional) turns the floor into a band: fires when
// sigma ≤ |z| < sigmaMax (direction-aware). Undefined keeps floor semantics, so
// every existing study and saved condition is unchanged.

type SigmaDirection = "either" | "up" | "down";
type SigmaBasis = "rolling" | "full";

interface SigmaDetectParams {
  sigma: number;
  sigmaMax?: number;
  sigmaWindow: number;
  sigmaDirection: SigmaDirection;
  sigmaBasis: SigmaBasis;
}

interface SigmaDetectResult {
  mask: boolean[];
  /** The day's % return where the mask fires (the study's trigger value). */
  value: (number | null)[];
  /** z-score of every bar that had a defined μ/σ (null before warm-up). */
  z: (number | null)[];
}

function mean(arr: number[]): number {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}
function stdDev(arr: number[], mu?: number): number {
  if (arr.length < 2) return 0;
  const m = mu ?? mean(arr);
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / (arr.length - 1));
}

/** Trailing daily % returns aligned to the closes (index 0 = null). */
function dailyReturns(closes: (number | null)[]): (number | null)[] {
  const n = closes.length;
  const rets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p = closes[i - 1], c = closes[i];
    if (p != null && c != null && Number.isFinite(p) && Number.isFinite(c) && p > 0) rets[i] = (c / p - 1) * 100;
  }
  return rets;
}

function fires(z: number, p: SigmaDetectParams): boolean {
  const absZ = Math.abs(z);
  const inBand = (a: number) => a >= p.sigma && (p.sigmaMax == null || a < p.sigmaMax);
  if (p.sigmaDirection === "either") return inBand(absZ);
  if (p.sigmaDirection === "up") return z > 0 && inBand(z);
  return z < 0 && inBand(-z);
}

function detectSigmaMoves(closes: (number | null)[], p: SigmaDetectParams): SigmaDetectResult {
  const n = closes.length;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);
  const z = new Array<number | null>(n).fill(null);
  const dailyRets = dailyReturns(closes);
  if (p.sigmaBasis === "full") {
    const finite = dailyRets.filter((v): v is number => v != null && Number.isFinite(v));
    if (finite.length < 30) return { mask, value, z };
    const mu = mean(finite), sigma = stdDev(finite, mu);
    if (!Number.isFinite(sigma) || sigma <= 0) return { mask, value, z };
    for (let i = 1; i < n; i++) {
      const v = dailyRets[i];
      if (v == null) continue;
      const zi = (v - mu) / sigma;
      z[i] = zi;
      if (fires(zi, p)) { mask[i] = true; value[i] = v; }
    }
  } else {
    const w = Math.max(10, Math.floor(p.sigmaWindow));
    for (let i = w + 1; i < n; i++) {
      const slice: number[] = [];
      for (let j = i - w; j < i; j++) {
        const v = dailyRets[j];
        if (v != null && Number.isFinite(v)) slice.push(v);
      }
      if (slice.length < Math.floor(w * 0.6)) continue;
      const mu = mean(slice), sigma = stdDev(slice, mu);
      if (!Number.isFinite(sigma) || sigma <= 0) continue;
      const v = dailyRets[i];
      if (v == null) continue;
      const zi = (v - mu) / sigma;
      z[i] = zi;
      if (fires(zi, p)) { mask[i] = true; value[i] = v; }
    }
  }
  return { mask, value, z };
}

/** Map sorted event dates onto bar indices: each date fires on the first bar
 *  at-or-after it (skipped entirely if beyond the last bar or before the
 *  first). Dedupes bars when several dates land on the same one. */
function datesToBarIndices(eventDates: string[], barDates: string[]): number[] {
  const out: number[] = [];
  let j = 0;
  let last = -1;
  const sorted = [...eventDates].sort();
  const first = barDates[0];
  for (const d of sorted) {
    // Dates before the series start are dropped, not collapsed onto bar 0 —
    // otherwise a smeared condition manufactures phantom events at the start
    // of a short-history ticker.
    if (first !== undefined && d < first) continue;
    while (j < barDates.length && barDates[j] < d) j++;
    if (j >= barDates.length) break;
    if (j !== last) { out.push(j); last = j; }
  }
  return out;
}

return { detectSigmaMoves, dailyReturns };
})();

const OLD_ES = (() => {
// Event-study kernel — THE shared "what happens after X?" engine.
//
// Ported verbatim from pages/PriceAction.tsx's inline math (computeEventStudy /
// computeHorizonStats / buildHistogram / computeSigmaInspect and helpers) so
// the Event Lab reproduces its numbers exactly, then generalized in two ways:
//  - triggers come in as pre-computed {idx, value} hits (any source — technical
//    masks, calendar dates, signal-catalog detections), and
//  - horizons are caller-suppliable (default [1, 5, 20, 60] bars).
//
// Conventions: returns are simple % (×100), forward windows are close-to-close
// in BARS of the supplied series, and the unconditional baseline samples every
// bar the same way the study samples its events.

const DEFAULT_HORIZONS = [1, 5, 20, 60];

// Bar-frequency dimension for studies: horizons stay bar-denominated, so each
// mode carries its own natural horizon set + label unit + "52-week" window.
type StudyBarMode = "daily" | "weekly" | "monthly";
const HORIZONS_BY_BAR_MODE: Record<StudyBarMode, number[]> = {
  daily: DEFAULT_HORIZONS,
  weekly: [1, 4, 13, 26],
  monthly: [1, 3, 6, 12],
};
const BAR_UNIT: Record<StudyBarMode, string> = { daily: "d", weekly: "w", monthly: "mo" };
/** Bars in the "52-week extreme" lookback per mode (high52/low52 conditions). */
const EXTREME_WINDOW_BY_BAR_MODE: Record<StudyBarMode, number> = { daily: 252, weekly: 52, monthly: 12 };

interface EventBundle {
  dates: string[];
  closes: (number | null)[];
  opens?: (number | null)[];
}

/**
 * Downsample an event bundle to period-end weekly/monthly bars, null-safe:
 * a bar's close is the LAST non-null close in the bucket, its open the FIRST
 * non-null open, its date the bucket's last trading date. Weekly buckets
 * roll when the weekday decreases (same convention as lib/weeklyDownsample);
 * monthly buckets are calendar months.
 */
function resampleEventBundle(b: EventBundle, mode: StudyBarMode): EventBundle {
  if (mode === "daily") return b;
  const n = b.dates.length;
  const dates: string[] = [];
  const closes: (number | null)[] = [];
  const opens: (number | null)[] = [];
  let bClose: number | null = null;
  let bOpen: number | null = null;
  let bDate: string | null = null;
  let prevKey: string | number | null = null;
  const flush = () => {
    if (bDate == null) return;
    dates.push(bDate);
    closes.push(bClose);
    opens.push(bOpen);
    bClose = null; bOpen = null; bDate = null;
  };
  for (let i = 0; i < n; i++) {
    const d = b.dates[i];
    if (!d) continue;
    const key = mode === "monthly" ? d.slice(0, 7) : undefined;
    if (mode === "monthly") {
      if (key !== prevKey) { flush(); prevKey = key!; }
    } else {
      const dow = new Date(d + "T00:00:00Z").getUTCDay();
      if (prevKey != null && dow <= (prevKey as number)) flush();
      prevKey = dow;
    }
    bDate = d;
    const c = b.closes[i];
    if (c != null && Number.isFinite(c)) bClose = c;
    const o = b.opens?.[i];
    if (bOpen == null && o != null && Number.isFinite(o)) bOpen = o;
  }
  flush();
  return { dates, closes, opens };
}

interface HorizonStats {
  horizon: number;
  count: number;
  mean: number;
  median: number;
  std: number;
  pUp: number;
  winLoss: number;
  min: number;
  max: number;
  p25: number;
  p75: number;
}

interface EventEntry {
  dateIdx: number;
  date: string;
  triggerValue: number;
  fwd: Record<number, number | null>;
}

interface StudyResult {
  events: EventEntry[];
  stats: HorizonStats[];
  distribution: Record<number, number[]>;
  avgPath: Array<{ day: number; cumret: number; n: number }>;
  baseline: HorizonStats[];
}

// ── Math helpers ─────────────────────────────────────────────────────────────

function mean(arr: number[]): number {
  if (!arr.length) return NaN;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

function stdDev(arr: number[], mu?: number): number {
  if (arr.length < 2) return NaN;
  const m = mu ?? mean(arr);
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / (arr.length - 1));
}

/** Linear-interpolated percentile of an ASCENDING-sorted array, p in [0,1]. */
function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const c = (sorted.length - 1) * p;
  const lo = Math.floor(c), hi = Math.ceil(c);
  return lo === hi ? sorted[lo] : sorted[lo] + (c - lo) * (sorted[hi] - sorted[lo]);
}

function computeHorizonStats(arr: number[], horizon: number): HorizonStats {
  if (!arr.length) return { horizon, count: 0, mean: NaN, median: NaN, std: NaN, pUp: NaN, winLoss: NaN, min: NaN, max: NaN, p25: NaN, p75: NaN };
  const sorted = arr.slice().sort((a, b) => a - b);
  const wins = arr.filter(v => v > 0), losses = arr.filter(v => v < 0);
  const avgWin = wins.length ? mean(wins) : 0;
  const avgLoss = losses.length ? mean(losses) : 0;
  return {
    horizon, count: arr.length, mean: mean(arr), median: percentile(sorted, 0.5),
    std: stdDev(arr), pUp: wins.length / arr.length,
    winLoss: avgLoss !== 0 ? Math.abs(avgWin / avgLoss) : NaN,
    min: sorted[0], max: sorted[sorted.length - 1],
    p25: percentile(sorted, 0.25), p75: percentile(sorted, 0.75),
  };
}

function emptyStudyResult(horizons: number[] = DEFAULT_HORIZONS): StudyResult {
  const empty: HorizonStats = { horizon: 1, count: 0, mean: NaN, median: NaN, std: NaN, pUp: NaN, winLoss: NaN, min: NaN, max: NaN, p25: NaN, p75: NaN };
  const dist: Record<number, number[]> = {};
  for (const h of horizons) dist[h] = [];
  return {
    events: [], stats: horizons.map(h => ({ ...empty, horizon: h })),
    distribution: dist, avgPath: [], baseline: horizons.map(h => ({ ...empty, horizon: h })),
  };
}

// ── The study kernel ─────────────────────────────────────────────────────────

/** Forward-return study over pre-computed trigger hits. Exact port of the
 *  events/stats/baseline/avgPath section of PriceAction's computeEventStudy. */
function runEventStudy(
  bundle: EventBundle,
  hits: Array<{ idx: number; val: number }>,
  opts?: { horizons?: number[] },
): StudyResult {
  const horizons = opts?.horizons ?? DEFAULT_HORIZONS;
  const close = bundle.closes;
  const dates = bundle.dates;
  const n = close.length;

  const events: EventEntry[] = [];
  const dist: Record<number, number[]> = {};
  for (const h of horizons) dist[h] = [];
  for (const { idx, val } of hits) {
    const price = close[idx];
    if (price == null || price <= 0) continue;
    const fwd: Record<number, number | null> = {};
    for (const h of horizons) {
      const fi = idx + h;
      if (fi < n) {
        const fv = close[fi];
        if (fv != null) { const r = (fv / price - 1) * 100; fwd[h] = r; dist[h].push(r); continue; }
      }
      fwd[h] = null;
    }
    events.push({ dateIdx: idx, date: dates[idx] ?? "", triggerValue: val, fwd });
  }

  const stats = horizons.map(h => computeHorizonStats(dist[h], h));

  const maxH = Math.max(...horizons);
  const baselineDist: Record<number, number[]> = {};
  for (const h of horizons) baselineDist[h] = [];
  for (let i = 0; i + maxH < n; i++) {
    const p = close[i]; if (!p || p <= 0) continue;
    for (const h of horizons) {
      const fi = i + h;
      if (fi < n) { const fv = close[fi]; if (fv != null) baselineDist[h].push((fv / p - 1) * 100); }
    }
  }
  const baseline = horizons.map(h => computeHorizonStats(baselineDist[h], h));

  const avgPath: Array<{ day: number; cumret: number; n: number }> = [];
  for (let d = 0; d <= maxH; d++) {
    let sum = 0, cnt = 0;
    for (const ev of events) {
      const p = close[ev.dateIdx]; if (!p || p <= 0) continue;
      const fi = ev.dateIdx + d; if (fi >= n) continue;
      const fv = close[fi]; if (fv != null) { sum += (fv / p - 1) * 100; cnt++; }
    }
    avgPath.push({ day: d, cumret: cnt > 0 ? sum / cnt : 0, n: cnt });
  }

  return { events, stats, distribution: dist, avgPath, baseline };
}

// ── Histograms ───────────────────────────────────────────────────────────────

function buildHistogram(arr: number[], nbins = 24): Array<{ bucket: string; lo: number; hi: number; count: number }> {
  if (!arr.length) return [];
  const sorted = arr.slice().sort((a, b) => a - b);
  const lo = percentile(sorted, 0.01), hi = percentile(sorted, 0.99);
  const range = hi - lo;
  if (range <= 0) return [];
  const w = range / nbins;
  const bins = [];
  for (let i = 0; i < nbins; i++) {
    const binLo = lo + i * w;
    bins.push({ bucket: binLo.toFixed(1), lo: binLo, hi: binLo + w, count: 0 });
  }
  for (const v of arr) {
    if (v < lo || v > hi) continue;
    let idx = Math.floor((v - lo) / w);
    if (idx >= nbins) idx = nbins - 1;
    if (idx < 0) idx = 0;
    bins[idx].count++;
  }
  return bins;
}

// ── Sigma inspection ("what sigma is this move?") ────────────────────────────

type SigmaBasis = "rolling" | "full";

interface SigmaInspect {
  pct: number;
  window: number;
  mu: number;
  sigma: number;
  z: number;
  absZ: number;
  percentileAbs: number;
  percentileSigned: number;
  countAtLeastAbs: number;
  totalDays: number;
  oneInNDays: number;
}

function windowStats(rets: (number | null)[], n: number, window: number): { mu: number; sigma: number; n: number } {
  const arr: number[] = [];
  for (let i = n - window; i < n; i++) {
    if (i < 0) continue;
    const v = rets[i];
    if (v != null && Number.isFinite(v)) arr.push(v);
  }
  if (arr.length < Math.max(10, Math.floor(window * 0.6))) return { mu: NaN, sigma: NaN, n: arr.length };
  const mu = mean(arr), sigma = stdDev(arr, mu);
  return { mu, sigma, n: arr.length };
}

function computeSigmaInspect(
  closes: (number | null)[],
  idx: number,
  pct: number,
  window: number,
  basis: SigmaBasis = "rolling",
): SigmaInspect | null {
  const n = closes.length;
  if (idx < 1 || idx >= n) return null;
  const dailyRets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p = closes[i - 1], c = closes[i];
    if (p != null && c != null && p > 0) dailyRets[i] = (c / p - 1) * 100;
  }
  let mu: number, sigma: number;
  if (basis === "full") {
    const finiteAll = dailyRets.filter((v): v is number => v != null && Number.isFinite(v));
    if (finiteAll.length < 30) return null;
    mu = mean(finiteAll); sigma = stdDev(finiteAll, mu);
  } else {
    const ws = windowStats(dailyRets, idx, window);
    mu = ws.mu; sigma = ws.sigma;
  }
  if (!Number.isFinite(sigma) || sigma <= 0) return null;
  const z = (pct - mu) / sigma;
  const absPct = Math.abs(pct);
  const finite = dailyRets.filter((v): v is number => v != null && Number.isFinite(v));
  if (finite.length < 30) return null;
  const total = finite.length;
  let atLeast = 0, atMost = 0;
  for (const v of finite) {
    if (Math.abs(v) >= absPct) atLeast++;
    if (v <= pct) atMost++;
  }
  return {
    pct, window, mu, sigma, z, absZ: Math.abs(z),
    percentileAbs: 1 - atLeast / total,
    percentileSigned: atMost / total,
    countAtLeastAbs: atLeast,
    totalDays: total,
    oneInNDays: atLeast > 0 ? total / atLeast : total,
  };
}

// ── Raw-data plumbing ────────────────────────────────────────────────────────

/** Pull a dense (number|null)[] column out of a getTickerRaw payload —
 *  handles both plain arrays and sparse [[idx, val], …] pair encoding. */
function extractColumn(raw: any, col: string, n: number): (number | null)[] {
  const colData = raw?.[col];
  if (!colData) return [];
  if (Array.isArray(colData) && colData.length && Array.isArray(colData[0])) {
    const result: (number | null)[] = new Array(n).fill(null);
    for (const [idx, val] of colData) {
      if (typeof idx === "number" && idx >= 0 && idx < n)
        result[idx] = typeof val === "number" ? val : null;
    }
    return result;
  }
  return Array.isArray(colData) ? colData.slice(0, n) : [];
}

function pctFmt(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

return { runEventStudy };
})();

// ── The ×100 gotcha: one yield move, every surface ─────────────────────────────
console.log("\n── ×100 gotcha: a yield going 4.00 → 4.40 in getMetricSeries units reads +40bp ──");
const DY = metricView("Dividend Yield");
{
  check("Dividend Yield defaults to level mode in bp", DY.mode === "level" && DY.unit === "bp");
  check("client spec scale = 100 (getMetricSeries units), server spec = 10000 (stored decimals)", DY.spec.scale === 100 && changeSpec("Dividend Yield", "level").scale === 10000);
  check("changeBy(4.00, 4.40, client spec) = +40bp", near(changeBy(4.0, 4.4, DY.spec), 40, 1e-9), `${changeBy(4.0, 4.4, DY.spec)}`);
  check("Sigma step (lvl = client scale) 4.00 → 4.40 = +40bp", near(sigmaStep(4.0, 4.4, DY.spec.scale), 40, 1e-9), `${sigmaStep(4.0, 4.4, DY.spec.scale)}`);
  const row = periodMoveFields({ closes: [4.0, 4.4], sigmaDaily: null, sigmaEwmaDaily: null }, 1, 90, DY.spec.scale);
  check("Sigma row Change column 4.00 → 4.40 = +40 (bp), raw change 0.40", near(row.pctChange, 40, 1e-9) && near(row.dollarChange, 0.4, 1e-12), `${row.pctChange} / ${row.dollarChange}`);
  // Regime quadrants: 4.00 → 4.40 every month in one regime → avg monthly change +40bp.
  const cls = Array.from({ length: 12 }, (_, i) => ({ month: `2020-${String(i + 1).padStart(2, "0")}-01`, smoothedRegime: "GOLDILOCKS" as CoarseRegime }));
  const ser = cls.map((c, i) => ({ time: `${c.month.slice(0, 7)}-28`, value: 4 + 0.4 * i }));
  const st = computeTickerRegimeStats("Y", ser, cls, 6, { mode: "level", scale: DY.spec.scale });
  check("Regime quadrants: +0.40 a month = avg monthly change +40bp", near(st[0]?.annualizedReturn, 40, 1e-9), `${st[0]?.annualizedReturn}`);
  // Macro Sensitivity: Y = the 10Y itself (both in points) → β = 1 bp per bp (10000 would read 100).
  const r = rng(11); const keys: string[] = []; const f: number[] = []; let x = 4;
  for (let i = 0; i < 300; i++) { keys.push(`k${String(i).padStart(4, "0")}`); x += gauss(r) * 0.1; f.push(x); }
  const fac: PeriodSeries = { keys, dates: keys.map((_, i) => weekdays("2015-01-01", "2030-01-01")[i * 5]), values: f };
  const cfg: SensConfig = { factorKind: "diff", factorToBp: 100, lag: 0, startDate: "", rollWindow: 52, regimeWindow: 26, minObs: 52, sparkPoints: 60, yKind: "level", yScale: DY.spec.scale };
  const res = computeMacroSensitivity({ ticker: "Y", stock: { ...fac, values: f.slice() }, factor: fac, market: null, cfg }) as any;
  check("Macro Sensitivity: Y = the factor → β = 1.00 bp per bp", near(res.beta, 1, 1e-9), `${res.beta}`);
}

// ── §3.6 Sigma ─────────────────────────────────────────────────────────────────
console.log("\n── §3.6 Sigma on a synthetic yield (level mode, bp) ──");
{
  const dates = weekdays("2024-01-01", "2025-06-30");
  const N = dates.length;
  const r = rng(3);
  const vals: number[] = []; let y = 4.0;
  for (let i = 0; i < N - 1; i++) { y += gauss(r) * 0.02; vals.push(y); } // σ ≈ 2bp a day (points)
  vals.push(y + 0.08); // planted +8bp on the last day (≈ 4σ)
  const lvl = DY.spec.scale;
  const gate = sigmaGateFor(dates, vals, 90);
  check("a daily yield passes the σ gate", gate.verdict !== "block", `${gate.verdict} ${gate.reason}`);
  const vd = computeVolAndDistribution(vals, N - 1, 90, 1, lvl);
  check("σ per day in bp ≈ 2", vd.sigmaDaily != null && vd.sigmaDaily > 1.5 && vd.sigmaDaily < 2.8, `${vd.sigmaDaily}`);
  const ann = (vd.sigmaDaily ?? 0) * Math.sqrt(252);
  check("annualised bp vol ≈ 2 × √252 ≈ 32bp", ann > 24 && ann < 44, `${ann}`);
  const row = periodMoveFields({ closes: vals, sigmaDaily: vd.sigmaDaily, sigmaEwmaDaily: vd.sigmaEwmaDaily }, 1, 90, lvl);
  check("latest move reads +8bp", near(row.pctChange, 8, 1e-6), `${row.pctChange}`);
  check("planted move is flagged ≥ 3σ (3σ+ bucket)", row.sigmaMove != null && row.sigmaMove >= 3, `${row.sigmaMove}`);
  check("size rank near the top", row.percentile != null && row.percentile > 98, `${row.percentile}`);
  // The same series in % mode is a log change of the yield — not bp-sized.
  const vdLog = computeVolAndDistribution(vals, N - 1, 90, 1);
  check("% mode σ is a log-change σ (≈ 0.005), not bp", vdLog.sigmaDaily != null && vdLog.sigmaDaily < 0.02, `${vdLog.sigmaDaily}`);

  // Quarterly series: refused.
  const q: number[] = []; let lv = 4.0;
  for (let i = 0; i < N; i++) { if (i % 63 === 0) lv += 0.1; q.push(lv); }
  const gq = sigmaGateFor(dates, q, 252);
  check("quarterly series refused (freq = quarterly)", gq.verdict === "block" && gq.info.freq === "quarterly", `${gq.verdict} ${gq.info.freq}`);
  check("quarterly series refused at a 90-bar lookback too", sigmaGateFor(dates, q, 90).verdict === "block");
  check("quarterly cell tag", gateTag(gq) === "quarterly", gateTag(gq));

  // < 60 non-zero changes in the lookback: changes every other weekday (daily-ish, ~45 in 90).
  const sp: number[] = []; let sv = 4.0;
  for (let i = 0; i < N; i++) { if (i % 2 === 0) sv += gauss(r) * 0.02; sp.push(sv); }
  const gs = sigmaGateFor(dates, sp, 90);
  const needGs = sigmaMinChanges(gs.info.points - 1);
  check("too few non-zero changes refused (window-relative floor)", gs.verdict === "block" && gs.info.nonZeroChanges < needGs && new RegExp(`need ${needGs}`).test(gs.reason), `${gs.verdict} ${gs.info.nonZeroChanges} ${gs.reason}`);
  check("floor scales with the window: 60% of bars, 15–60", sigmaMinChanges(20) === 15 && sigmaMinChanges(42) === 25 && sigmaMinChanges(89) === 53 && sigmaMinChanges(400) === 60, [20, 42, 89, 400].map(sigmaMinChanges).join(","));
  {
    // A daily multiple on a 30-day lookback (~21 bars, all changing) must pass — the fixed 60 refused it.
    const pts = Array.from({ length: 22 }, (_, i) => ({ time: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), value: 15 + Math.sin(i) * 0.3 }));
    const g30 = densityGate("sigma", pts, { minNonZero: sigmaMinChanges(pts.length - 1) });
    check("daily metric passes on a 30-day lookback", g30.verdict !== "block", `${g30.verdict} ${g30.reason}`);
  }
  check("… but a 1Y lookback holds ≥ 60 changes and passes", sigmaGateFor(dates, sp, 252).verdict !== "block");
  check("sparse cell tag names the count", new RegExp(`/${needGs} changes$`).test(gateTag(gs)), gateTag(gs));

  // Past-move analogs in level mode: forward changes in bp.
  const av: number[] = []; let a = 4.0; const r2 = rng(5);
  const planted = new Set<number>();
  for (let i = 0; i < N; i++) {
    if (i >= 100 && i % 40 === 0) { a += 0.08; planted.add(i); } // +8bp jump …
    else if (planted.has(i - 1)) a += 0.05;                           // … then +5bp the next day
    else a += gauss(r2) * 0.02;
    av.push(a);
  }
  const res = runSigmaAnalogs({ dates, closes: av }, { ...DEFAULT_ANALOG_QUERY, z: 3, window: 60, match: "atLeast", excludeEarnings: "none", level: lvl });
  const h1 = res.stats.find((s) => s.horizon === 1);
  check("level analogs find the planted jumps", res.n >= planted.size - 2, `${res.n} vs ${planted.size}`);
  check("level analogs: next-day median ≈ +5bp (bp, not %)", !!h1 && h1.median > 3 && h1.median < 7, `${h1?.median}`);
  check("analog cache key carries the level scale; price key unchanged",
    analogQueryKey("X", { ...DEFAULT_ANALOG_QUERY, z: 3, window: 90, level: 100 }).endsWith("|L100")
    && analogQueryKey("X", { ...DEFAULT_ANALOG_QUERY, z: 3, window: 90 }) === `X|90|band|0.5|u|pm1d|3|30|1,5,20`);
}

console.log("\n── §3.6 Sigma headers ──");
{
  const price: SigmaColCtx = { lookback: 90, freq: "daily", window: 5 };
  const lvlCtx: SigmaColCtx = { ...price, metric: "Dividend Yield", unit: "bp" };
  const pctCtx: SigmaColCtx = { ...price, metric: "P/FFO FY2", unit: "%" };
  const h = (defs: typeof SIGMA_LIVE_COLUMNS, key: string, c: SigmaColCtx) => headerOf(defs.find((d) => d.key === key)!, c);
  check("price headers unchanged (live)", h(SIGMA_LIVE_COLUMNS, "pctChange", price) === "Change %" && h(SIGMA_LIVE_COLUMNS, "sigmaAnnualized", price) === "Realised vol 90d (ann. %)"
    && h(SIGMA_LIVE_COLUMNS, "sigmaEwmaAnnualized", price) === "Recent-weighted vol (ann. %)" && h(SIGMA_LIVE_COLUMNS, "last", price) === "Last"
    && h(SIGMA_LIVE_COLUMNS, "previousClose", price) === "Prev close" && h(SIGMA_LIVE_COLUMNS, "dollarChange", price) === "Change $");
  check("price headers unchanged (period / earnings / analogs / benchmarks)", h(SIGMA_PERIOD_COLUMNS, "previousClose", price) === "Close 5 days ago" && h(SIGMA_PERIOD_COLUMNS, "pctChange", price) === "5d change %"
    && h(SIGMA_PERIOD_COLUMNS, "dollarChange", price) === "5d change $" && h(SIGMA_EARNINGS_COLUMNS, "pctChange", price) === "Reaction %"
    && h(SIGMA_EARNINGS_COLUMNS, "sigmaAnnualized", price) === "Pre-print vol 90d (ann. %)" && h(SIGMA_ANALOG_COLUMNS, "analog1", price) === "Next day median %"
    && h(SIGMA_EARNINGS_INDEX_COLUMNS, "spySigma", price) === "SPY move in σ");
  check("level mode: Change (bp), annualised bp vol", h(SIGMA_LIVE_COLUMNS, "pctChange", lvlCtx) === "Change (bp)" && h(SIGMA_LIVE_COLUMNS, "sigmaAnnualized", lvlCtx) === "Realised vol 90d (ann. bp)"
    && h(SIGMA_EARNINGS_COLUMNS, "pctChange", lvlCtx) === "Reaction (bp)" && h(SIGMA_ANALOG_COLUMNS, "analog5", lvlCtx) === "Fwd 5d median (bp)", h(SIGMA_LIVE_COLUMNS, "sigmaAnnualized", lvlCtx));
  check("metric runs say value, not close; benchmarks say price", h(SIGMA_LIVE_COLUMNS, "last", pctCtx) === "Latest value" && h(SIGMA_PERIOD_COLUMNS, "previousClose", pctCtx) === "Value 5 days ago"
    && h(SIGMA_EARNINGS_INDEX_COLUMNS, "spySigma", pctCtx) === "SPY move in σ (price)" && h(SIGMA_LIVE_COLUMNS, "pctChange", pctCtx) === "Change %");
}

console.log("\n── §3.6 Sigma price output bit-identical to the old code ──");
{
  const series = [gbm(700, 21), gbm(700, 22, 20, 0.03)];
  const holes = gbm(400, 23); holes[50] = NaN; holes[120] = 0; holes[121] = -1; series.push(holes);
  let okVol = true, okRet = true, okPer = true;
  for (const s of series) {
    if (!same(OLD_SIGMA.logReturns(s), logReturns(s))) okRet = false;
    for (const end of [3, 10, 100, 250, s.length - 1]) for (const lb of [30, 90, 252, 504]) for (const hz of [1, 5, 21]) {
      if (!same(OLD_SIGMA.computeVolAndDistribution(s, end, lb, hz), computeVolAndDistribution(s, end, lb, hz))) okVol = false;
    }
    for (const lb of [30, 90, 252]) {
      const vd = computeVolAndDistribution(s, s.length - 1, lb, 1);
      const row = { closes: s, sigmaDaily: vd.sigmaDaily, sigmaEwmaDaily: vd.sigmaEwmaDaily };
      for (const w of [1, 5, 21, 63, 5000]) if (!same(OLD_SIGMA.periodRow({ ...row }, w, lb), periodMoveFields({ ...row }, w, lb))) okPer = false;
    }
  }
  check("log returns identical", okRet);
  check("σ / EWMA / distribution identical (endIdx × lookback × horizon)", okVol);
  check("Period rows identical (window 1 / 5 / 21 / 63 / longer than the series)", okPer);
  check("empiricalPercentile identical", same(OLD_SIGMA.empiricalPercentile([1, 2, 3, 3, 4], 3), empiricalPercentile([1, 2, 3, 3, 4], 3)));
  let okDet = true, okEs = true;
  for (const s of series) {
    for (const p of [
      { sigma: 2, sigmaWindow: 60, sigmaDirection: "either" as const, sigmaBasis: "rolling" as const },
      { sigma: 1.5, sigmaMax: 2.5, sigmaWindow: 20, sigmaDirection: "down" as const, sigmaBasis: "rolling" as const },
      { sigma: 2, sigmaWindow: 60, sigmaDirection: "up" as const, sigmaBasis: "full" as const },
    ]) {
      const a = OLD_SD.detectSigmaMoves(s, p), b = detectSigmaMoves(s, p);
      if (!same(a, b)) okDet = false;
      const hits = b.mask.map((m, i) => (m ? { idx: i, val: b.value[i] ?? 0 } : null)).filter((x): x is { idx: number; val: number } => !!x);
      const bundle = { dates: s.map((_, i) => `d${i}`), closes: s };
      if (!same(OLD_ES.runEventStudy(bundle, hits, { horizons: [1, 5, 20] }), runEventStudy(bundle, hits, { horizons: [1, 5, 20] }))) okEs = false;
    }
    if (!same(OLD_SD.dailyReturns(s), dailyReturns(s))) okDet = false;
  }
  check("σ-move detector identical (rolling / band / full)", okDet);
  check("event study (past-move stats) identical", okEs);
}

// ── §3.7 Macro Sensitivity ─────────────────────────────────────────────────────
console.log("\n── §3.7 Macro Sensitivity: Y on a metric ──");
const mkSeries = (n: number, seed: number) => {
  const keys: string[] = [], dates: string[] = [];
  const all = weekdays("2012-01-02", "2030-12-31");
  for (let i = 0; i < n; i++) { keys.push(`w${String(i).padStart(4, "0")}`); dates.push(all[i * 5]); }
  return { keys, dates, r: rng(seed) };
};
{
  const { keys, dates, r } = mkSeries(400, 31);
  const f: number[] = [], y: number[] = []; let fx = 3.5, yy = 4.5;
  for (let i = 0; i < 400; i++) {
    const df = gauss(r) * 0.10;           // 10Y move, points (≈ 10bp)
    fx += df;
    yy += 2 * df + gauss(r) * 0.01;      // Y moves 2 × the factor, + 1bp noise (points)
    f.push(fx); y.push(yy);
  }
  const factor: PeriodSeries = { keys, dates, values: f };
  const stock: PeriodSeries = { keys, dates, values: y };
  const cfg: SensConfig = { factorKind: "diff", factorToBp: 100, lag: 0, startDate: "", rollWindow: 52, regimeWindow: 26, minObs: 52, sparkPoints: 60, yKind: "level", yScale: DY.spec.scale };
  const res = computeMacroSensitivity({ ticker: "DY", stock, factor, market: null, cfg }) as any;
  check("Y = 2 × factor + noise → β ≈ 2 bp per bp", near(res.beta, 2, 0.05), `${res.beta}`);
  check("t large, R² high", res.t > 30 && res.r2 > 0.9, `${res.t} / ${res.r2}`);
  check("rolling β now ≈ 2 too", near(res.rollNow, 2, 0.15), `${res.rollNow}`);
  check("rising / falling regime betas ≈ 2", near(res.betaRising, 2, 0.15) && near(res.betaFalling, 2, 0.15), `${res.betaRising} / ${res.betaFalling}`);
  // A level Y can cross zero (a spread): still regressed.
  const spread: PeriodSeries = { keys, dates, values: y.map((v) => v - 4.5) };
  const rs = computeMacroSensitivity({ ticker: "SPRD", stock: spread, factor, market: null, cfg }) as any;
  check("level Y through zero still regresses (no > 0 filter)", near(rs.beta, 2, 0.05) && rs.n === res.n, `${rs.beta} n=${rs.n}/${res.n}`);
  check("beta units: price", betaUnitLabel({ factorKind: "diff" }) === "% per +100bp" && betaUnitLabel({ factorKind: "pct" }) === "% per +1%");
  check("beta units: a yield in level mode names both units", betaUnitLabel({ factorKind: "diff", yMetric: "Dividend Yield", yMode: "level", yUnit: "bp" }) === "bp of Dividend Yield per bp");
  check("beta units: a multiple in % mode", betaUnitLabel({ factorKind: "diff", yMetric: "P/FFO FY2", yMode: "pct", yUnit: "%" }) === "% of P/FFO FY2 per +100bp");
  // Sampling gate.
  const dd = weekdays("2015-01-01", "2024-12-31");
  const qser = dd.map((t, i) => ({ time: t, value: 10 + Math.floor(i / 63) }));
  const mser = dd.map((t, i) => ({ time: t, value: 10 + Math.floor(i / 21) }));
  const dser = dd.map((t, i) => ({ time: t, value: 10 + Math.sin(i) }));
  check("quarterly series: refused at weekly / monthly, allowed at quarterly",
    !!sensDensityReason(qser, "weekly") && !!sensDensityReason(qser, "monthly") && sensDensityReason(qser, "quarterly") === null);
  check("monthly series: refused at daily / weekly, allowed at monthly / quarterly",
    !!sensDensityReason(mser, "daily") && !!sensDensityReason(mser, "weekly") && sensDensityReason(mser, "monthly") === null && sensDensityReason(mser, "quarterly") === null);
  check("daily series allowed at every sampling", ["daily", "weekly", "monthly", "quarterly"].every((fq) => sensDensityReason(dser, fq as any) === null));
}

console.log("\n── §3.7 Macro Sensitivity price output bit-identical ──");
{
  let ok = true;
  for (const seed of [41, 42, 43]) {
    const { keys, dates, r } = mkSeries(500, seed);
    const px = gbm(500, seed + 100), mk = gbm(500, seed + 200, 300, 0.01);
    const fr: number[] = []; let x = 3; for (let i = 0; i < 500; i++) { x += gauss(r) * 0.08; fr.push(x); }
    const fp = gbm(500, seed + 300, 80, 0.02);
    const stock: PeriodSeries = { keys, dates, values: px };
    for (const [factor, kind, toBp] of [[{ keys, dates, values: fr }, "diff", 100], [{ keys, dates, values: fp }, "pct", 1]] as const) {
      for (const market of [null, { keys, dates, values: mk }]) for (const lag of [0, 1]) for (const startDate of ["", dates[200]]) {
        const cfg = { factorKind: kind, factorToBp: toBp, lag, startDate, rollWindow: 52, regimeWindow: 26, minObs: 52, sparkPoints: 60 } as SensConfig;
        const a = OLD_MS.computeMacroSensitivity({ ticker: "T", stock, factor: factor as PeriodSeries, market, cfg: cfg as any });
        const b = computeMacroSensitivity({ ticker: "T", stock, factor: factor as PeriodSeries, market, cfg });
        if (!same(a, b)) ok = false;
      }
    }
  }
  check("regression kernel identical on price (rate / level factors, ± market, lag, lookback)", ok);
}

// ── §3.8 Macro Regime quadrants ────────────────────────────────────────────────
console.log("\n── §3.8 Regime quadrants on a synthetic yield (level mode) ──");
const REG: CoarseRegime[] = ["GOLDILOCKS", "REFLATION", "STAGFLATION", "DEFLATION"];
const months: string[] = [];
for (let y = 2010; y <= 2024; y++) for (let m = 1; m <= 12; m++) months.push(`${y}-${String(m).padStart(2, "0")}-01`);
const cls = months.map((m, i) => ({ month: m, smoothedRegime: REG[Math.floor(i / 3) % 4] }));
{
  // Daily yield (points): +10bp spread over each Goldilocks month, −5bp over each Deflation month.
  const days = weekdays("2009-12-01", "2024-12-31");
  const regOf = new Map(cls.map((c) => [c.month.slice(0, 7), c.smoothedRegime]));
  const perMonth = new Map<string, number>(); for (const d of days) perMonth.set(d.slice(0, 7), (perMonth.get(d.slice(0, 7)) ?? 0) + 1);
  const ser: Array<{ time: string; value: number }> = []; let v = 4.0;
  for (const d of days) {
    const g = regOf.get(d.slice(0, 7)); const n = perMonth.get(d.slice(0, 7))!;
    if (g === "GOLDILOCKS") v += 0.10 / n; else if (g === "DEFLATION") v -= 0.05 / n;
    ser.push({ time: d, value: v });
  }
  const st = computeTickerRegimeStats("DY", ser, cls, 6, { mode: "level", scale: DY.spec.scale });
  const by = new Map(st.map((s) => [s.regime, s]));
  const g = by.get("GOLDILOCKS"), d = by.get("DEFLATION"), rf = by.get("REFLATION");
  check("Goldilocks: avg monthly change ≈ +10bp, 100% up", near(g?.annualizedReturn, 10, 1e-6) && g?.hitRate === 100, `${g?.annualizedReturn} / ${g?.hitRate}`);
  check("Deflation: avg monthly change ≈ −5bp, 0% up", near(d?.annualizedReturn, -5, 1e-6) && d?.hitRate === 0, `${d?.annualizedReturn} / ${d?.hitRate}`);
  check("Reflation: flat ≈ 0bp, flat months are not 'up'", near(rf?.annualizedReturn, 0, 1e-6) && rf?.hitRate === 0, `${rf?.annualizedReturn} / ${rf?.hitRate}`);
  check("level mode: no Sharpe (NaN), total = summed change", !!g && Number.isNaN(g.sharpe) && near(g.totalReturn, 10 * g.monthsObserved, 1e-6));
  check("a yield through zero still counts in level mode", computeTickerRegimeStats("S", ser.map((p) => ({ ...p, value: p.value - 4.5 })), cls, 6, { mode: "level", scale: 100 }).length === st.length);
  // % mode on a multiple: +1% per Goldilocks month → annualised ≈ 12.68%.
  const pser: Array<{ time: string; value: number }> = []; let pf = 15;
  for (const d2 of days) { if (regOf.get(d2.slice(0, 7)) === "GOLDILOCKS") pf *= Math.pow(1.01, 1 / perMonth.get(d2.slice(0, 7))!); pser.push({ time: d2, value: pf }); }
  const ps = computeTickerRegimeStats("PF", pser, cls, 6, { mode: "pct", scale: 1 }).find((s) => s.regime === "GOLDILOCKS");
  check("% mode multiple: +1%/month → ann. change ≈ +12.68%", near(ps?.annualizedReturn, (Math.pow(1.01, 12) - 1) * 100, 1e-6), `${ps?.annualizedReturn}`);
}

console.log("\n── §3.8 Regime quadrants price output bit-identical ──");
{
  let ok = true;
  const days = weekdays("2009-06-01", "2024-12-31");
  for (const seed of [51, 52, 53]) {
    const px = gbm(days.length, seed, 40, 0.02);
    if (seed === 53) { px[300] = 0; px[301] = NaN; }
    const ser = days.map((t, i) => ({ time: t, value: px[i] }));
    for (const minObs of [6, 12]) if (!same(OLD_REGIME.computeTickerRegimeStats("T", ser, cls as any, minObs), computeTickerRegimeStats("T", ser, cls, minObs))) ok = false;
  }
  check("regime stats identical on price", ok);
}

console.log(fails ? `\n${fails} failure(s)` : "\nall M3 checks passed");
process.exit(fails ? 1 : 0);
