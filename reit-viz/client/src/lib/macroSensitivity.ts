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
//
// Y on a metric (docs/metric-expansion-plan.md §3.7): cfg.yKind "level" makes r the level
// change of the metric × cfg.yScale (bp for a yield, client units) and β "bp of Y per bp of
// the factor" (diff) or "bp of Y per +1% factor move" (pct); a Y with no bp unit (yPer100) is
// "units of Y per +100bp" on a rate factor. yKind absent / "log" = the log
// change in %, exactly the price model (a multiple in % mode is priced like a stock).

export type SensFreq = "daily" | "weekly" | "monthly" | "quarterly";
export type FactorKind = "diff" | "pct";

export const FREQ_ORDER: SensFreq[] = ["daily", "weekly", "monthly", "quarterly"];

/** A series sampled to one value per period (last observation in the period). */
export interface PeriodSeries {
  keys: string[];
  /** Last actual observation date inside each period (YYYY-MM-DD). */
  dates: string[];
  values: number[];
}

export interface SensConfig {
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
  /** Y change rule: "log" (default: log change in %, price) or "level" (Δ × yScale). */
  yKind?: "log" | "level";
  /** Level-change scale for Y in level mode (bp of a points series = 100). */
  yScale?: number;
  /** A level Y in its own units (a multiple's turns): β on a rate factor is per +100bp, since per
   *  single bp it rounds to 0.00. */
  yPer100?: boolean;
}

/** β multiplier: per +100bp for a rate factor on a log Y (the price convention) or on a Y in its own
 *  units, per bp for a Y in bp ("bp per bp"), per +1% for a level-type factor. */
export function betaScaleOf(cfg: Pick<SensConfig, "factorKind" | "yKind" | "yPer100">): number {
  if (cfg.yKind === "level" && !cfg.yPer100) return 1;
  return cfg.factorKind === "diff" ? 100 : 1;
}

export interface SensPayload {
  ticker: string;
  stock: PeriodSeries;
  factor: PeriodSeries;
  market: PeriodSeries | null;
  cfg: SensConfig;
}

export interface SensRow {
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
export function periodKey(date: string, freq: SensFreq): string {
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
export function samplePeriods(dates: string[], values: number[], freq: SensFreq): PeriodSeries {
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

export function computeMacroSensitivity(p: SensPayload): SensRow | { ticker: string; skip: string } {
  const { stock, factor, market, cfg } = p;
  const yLevel = cfg.yKind === "level";
  const yScale = cfg.yScale ?? 1;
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
    if (yLevel ? !Number.isFinite(s) : !(s > 0)) continue;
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
    ry[i] = yLevel ? (sv[i] - sv[i - 1]) * yScale : Math.log(sv[i] / sv[i - 1]) * 100;
    rm[i] = withMkt ? Math.log(mv[i] / mv[i - 1]) * 100 : 0;
    dx[i] = cfg.factorKind === "diff" ? (fv[i] - fv[i - 1]) * cfg.factorToBp : Math.log(fv[i] / fv[i - 1]) * 100;
  }
  // Observation list: (y_i, x_{i-lag}, m_i) with i-lag ≥ 1.
  const obsIdx: number[] = [];
  for (let i = 1 + lag; i < N; i++) {
    if (Number.isFinite(ry[i]) && Number.isFinite(dx[i - lag]) && Number.isFinite(rm[i])) obsIdx.push(i);
  }
  const scale = betaScaleOf(cfg); // β per +100bp, or per +1% (per bp for a level Y on a rate factor)

  // Full-sample (lookback) fits
  const inWin = obsIdx.filter((i) => !cfg.startDate || dates[i] >= cfg.startDate);
  if (inWin.length < cfg.minObs) {
    return { ticker: p.ticker, skip: `only ${inWin.length} overlapping periods in range (need ${cfg.minObs})` };
  }
  const sAll = zeroSums();
  for (const i of inWin) addObs(sAll, dx[i - lag], ry[i], rm[i], 1);
  const raw = fit(sAll, false);
  if (!raw) return { ticker: p.ticker, skip: yLevel || cfg.yKind === "log" ? "flat factor or metric series in range" : "flat factor or price series in range" };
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

export async function runMacroSensitivity(p: SensPayload) {
  return computeMacroSensitivity(p);
}
