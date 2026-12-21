// Since one-indicator-library step 8 (2026-12-21) this module keeps Similar Setups' feature list, labels and the
// matching algorithms; the indicator itself is the alert engine's, through lib/engine/charts (computeFeatures).
//
// Faithful reconstruction of similarSetupsAlgorithms-CYRAhj-A.js (production chunk).
//
// Ground truth: recovered-bundle-min/similarSetupsAlgorithms-CYRAhj-A.js plus its
// dependencies (index-CsG73Aq_.js math helpers, oscillatorMath-DdsdJyTp.js,
// harsi-NMVnsDcX.js, tva-DaeKqI67.js). All indicator math below is transcribed
// verbatim from those minified sources, with the original local names noted.
//
// Export map (from the import aliases in SimilarSetups-B0jnj8dI.js):
//   D = defaultFeatures   (xt)
//   F = featurePresets     (zt)
//   A = algoMeta           (Ut)
//   a = algoKeys           (jt)
//   b = featureKeys        (qt = Object.keys(featureMeta))
//   T = TIME feature meta  (Yt)            → exported here as timeFeatureMeta
//   c = featureMeta        (Rt, technical) → exported here as featureMeta
//   d = computeFeatures    (Wt)
//   e = computeTimeDim     (Ht)
//   r = dispatchAlgo       ($t)

// ── Public types ──────────────────────────────────────────────────────────────

export interface FeatureDef {
  id: string;
  label: string;
  description?: string;
  category?: string;
  requiresVolume?: boolean;
  requiresBench?: boolean;
  [key: string]: any;
}

export interface AlgoDef {
  id: string;
  label: string;
  description?: string;
  tooltip?: string;
  [key: string]: any;
}

export interface FeatureComputeInput {
  closes: number[];
  highs?: number[];
  lows?: number[];
  volumes?: number[];
  opens?: number[];
  dates?: string[];
  benchCloses?: number[];
  fundamentals?: Record<string, (number | null)[]>;
  [key: string]: any;
}

export interface FeatureVector {
  date: string;
  features: Record<string, number | null>;
}

// ── Moving averages (index-CsG73Aq_.js) ──────────────────────────────────────

// ── ROC / RSI / MACD / ATR / OBV / Bollinger ({time,value} series) ────────────

// ── oscillatorMath-DdsdJyTp.js ────────────────────────────────────────────────

// ── harsi-NMVnsDcX.js ─────────────────────────────────────────────────────────

// ── tva-DaeKqI67.js (Trading Volume Activity) ─────────────────────────────────

/** Technical feature metadata (Rt in source). */
export const featureMeta: Record<string, FeatureDef> = {
  smaDist20: { id: "smaDist20", label: "Δ vs SMA20", category: "MA Distance" },
  smaDist50: { id: "smaDist50", label: "Δ vs SMA50", category: "MA Distance" },
  smaDist100: { id: "smaDist100", label: "Δ vs SMA100", category: "MA Distance" },
  smaDist200: { id: "smaDist200", label: "Δ vs SMA200", category: "MA Distance" },
  emaDist20: { id: "emaDist20", label: "Δ vs EMA20", category: "MA Distance" },
  emaDist50: { id: "emaDist50", label: "Δ vs EMA50", category: "MA Distance" },
  emaDist100: { id: "emaDist100", label: "Δ vs EMA100", category: "MA Distance" },
  emaDist200: { id: "emaDist200", label: "Δ vs EMA200", category: "MA Distance" },
  wmaDist50: { id: "wmaDist50", label: "Δ vs WMA50", category: "MA Distance" },
  hmaDist50: { id: "hmaDist50", label: "Δ vs HMA50", category: "MA Distance" },
  hmaDist200: { id: "hmaDist200", label: "Δ vs HMA200", category: "MA Distance" },
  kamaDist50: { id: "kamaDist50", label: "Δ vs KAMA50", category: "MA Distance" },
  t3Dist50: { id: "t3Dist50", label: "Δ vs T3(50)", category: "MA Distance" },
  almaDist50: { id: "almaDist50", label: "Δ vs ALMA50", category: "MA Distance" },
  framaDist50: { id: "framaDist50", label: "Δ vs FRAMA50", category: "MA Distance" },
  linregDist50: { id: "linregDist50", label: "Δ vs LinReg50", category: "MA Distance" },
  spread_sma20_50: { id: "spread_sma20_50", label: "SMA20/50 spread", category: "MA Spread" },
  spread_sma50_200: { id: "spread_sma50_200", label: "SMA50/200 spread", category: "MA Spread" },
  spread_ema12_26: { id: "spread_ema12_26", label: "EMA12/26 spread", category: "MA Spread" },
  dist52wHigh: { id: "dist52wHigh", label: "Δ to 52w high", category: "Trend" },
  dist52wLow: { id: "dist52wLow", label: "Δ to 52w low", category: "Trend" },
  drawdown: { id: "drawdown", label: "Drawdown (ATH)", category: "Trend" },
  daysSince52wHigh: { id: "daysSince52wHigh", label: "Days since 52w hi", category: "Trend" },
  daysSince52wLow: { id: "daysSince52wLow", label: "Days since 52w lo", category: "Trend" },
  daysSinceAth: { id: "daysSinceAth", label: "Days since ATH", category: "Trend" },
  ret5: { id: "ret5", label: "1W return", category: "Momentum" },
  ret10: { id: "ret10", label: "2W return", category: "Momentum" },
  ret20: { id: "ret20", label: "1M return", category: "Momentum" },
  ret63: { id: "ret63", label: "3M return", category: "Momentum" },
  ret126: { id: "ret126", label: "6M return", category: "Momentum" },
  ret252: { id: "ret252", label: "1Y return", category: "Momentum" },
  momAccel: { id: "momAccel", label: "Mom accel", category: "Momentum" },
  roc5: { id: "roc5", label: "ROC(5)", category: "Momentum" },
  roc10: { id: "roc10", label: "ROC(10)", category: "Momentum" },
  roc20: { id: "roc20", label: "ROC(20)", category: "Momentum" },
  roc60: { id: "roc60", label: "ROC(60)", category: "Momentum" },
  roc120: { id: "roc120", label: "ROC(120)", category: "Momentum" },
  rsi7: { id: "rsi7", label: "RSI-7", category: "Oscillator" },
  rsi14: { id: "rsi14", label: "RSI-14", category: "Oscillator" },
  rsi21: { id: "rsi21", label: "RSI-21", category: "Oscillator" },
  rsiSpread_14_50: { id: "rsiSpread_14_50", label: "RSI14 − RSI50", category: "Oscillator" },
  stoch_k14: { id: "stoch_k14", label: "Stoch %K(14,3)", category: "Oscillator" },
  stoch_d14: { id: "stoch_d14", label: "Stoch %D(14,3)", category: "Oscillator" },
  stochRsi14: { id: "stochRsi14", label: "Stoch RSI(14)", category: "Oscillator" },
  williamsR14: { id: "williamsR14", label: "Williams %R(14)", category: "Oscillator" },
  cci20: { id: "cci20", label: "CCI(20)", category: "Oscillator" },
  mfi14: { id: "mfi14", label: "MFI(14)", category: "Oscillator", requiresVolume: true },
  tsi: { id: "tsi", label: "TSI(25,13)", category: "Oscillator" },
  ultOsc: { id: "ultOsc", label: "Ultimate Osc", category: "Oscillator" },
  ewo_5_35: { id: "ewo_5_35", label: "EWO(5,35)", category: "Oscillator" },
  macd_line: { id: "macd_line", label: "MACD line", category: "Oscillator" },
  macd_signal: { id: "macd_signal", label: "MACD signal", category: "Oscillator" },
  macd_hist: { id: "macd_hist", label: "MACD hist", category: "Oscillator" },
  adx14: { id: "adx14", label: "ADX(14)", category: "Trend" },
  plusDI14: { id: "plusDI14", label: "+DI(14)", category: "Trend" },
  minusDI14: { id: "minusDI14", label: "−DI(14)", category: "Trend" },
  aroonUp25: { id: "aroonUp25", label: "Aroon up(25)", category: "Trend" },
  aroonDown25: { id: "aroonDown25", label: "Aroon dn(25)", category: "Trend" },
  aroonOsc25: { id: "aroonOsc25", label: "Aroon osc", category: "Trend" },
  linreg_slope60: { id: "linreg_slope60", label: "LinReg slope(60)", category: "Trend" },
  linreg_r2_60: { id: "linreg_r2_60", label: "LinReg R²(60)", category: "Trend" },
  hurst100: { id: "hurst100", label: "Hurst(100)", category: "Trend" },
  vol30: { id: "vol30", label: "30d real vol", category: "Volatility" },
  vol90: { id: "vol90", label: "90d real vol", category: "Volatility" },
  volOfVol60: { id: "volOfVol60", label: "Vol-of-vol(60)", category: "Volatility" },
  atrPct14: { id: "atrPct14", label: "ATR%/close(14)", category: "Volatility" },
  atrPctClose14: { id: "atrPctClose14", label: "ATR%/close (C-only)", category: "Volatility" },
  bbWidth20: { id: "bbWidth20", label: "BB width(20)", category: "Volatility" },
  bbPctB20: { id: "bbPctB20", label: "BB %B(20)", category: "Range / Channel" },
  keltnerPct: { id: "keltnerPct", label: "Keltner %(20,14)", category: "Range / Channel" },
  donchianPct20: { id: "donchianPct20", label: "Donchian %(20)", category: "Range / Channel" },
  skew60: { id: "skew60", label: "Skew(60)", category: "Distribution" },
  kurt60: { id: "kurt60", label: "Kurt(60)", category: "Distribution" },
  upDayRatio60: { id: "upDayRatio60", label: "Up-day % (60)", category: "Distribution" },
  upStreak: { id: "upStreak", label: "Up streak", category: "Distribution" },
  downStreak: { id: "downStreak", label: "Down streak", category: "Distribution" },
  avgGap20: { id: "avgGap20", label: "Avg gap(20)", category: "Distribution" },
  closeLocValue20: { id: "closeLocValue20", label: "CLV(20)", category: "Distribution" },
  volumeZ20: { id: "volumeZ20", label: "Volume z(20)", category: "Volume", requiresVolume: true },
  obvSlope60: { id: "obvSlope60", label: "OBV slope(60)", category: "Volume", requiresVolume: true },
  cmf20: { id: "cmf20", label: "CMF(20)", category: "Volume", requiresVolume: true },
  advRatio_20_60: { id: "advRatio_20_60", label: "ADV 20/60", category: "Volume", requiresVolume: true },
  vwapDist20: { id: "vwapDist20", label: "VWAP dist(20)", category: "Volume", requiresVolume: true },
  relStr20: { id: "relStr20", label: "Rel str vs SPY (20)", category: "Cross-Sectional", requiresBench: true },
  relStr63: { id: "relStr63", label: "Rel str vs SPY (63)", category: "Cross-Sectional", requiresBench: true },
  ratioVsBench: { id: "ratioVsBench", label: "Close / SPY ratio", category: "Cross-Sectional", requiresBench: true },
  rollCorr60Bench: { id: "rollCorr60Bench", label: "Corr to SPY (60)", category: "Cross-Sectional", requiresBench: true },
  rollBeta60Bench: { id: "rollBeta60Bench", label: "Beta to SPY (60)", category: "Cross-Sectional", requiresBench: true },
  harsi_rsi: { id: "harsi_rsi", label: "HARSI RSI", category: "App-Specific" },
  harsi_haClose: { id: "harsi_haClose", label: "HARSI candle", category: "App-Specific" },
  harsi_stochK: { id: "harsi_stochK", label: "HARSI %K", category: "App-Specific" },
  harsi_stochKD: { id: "harsi_stochKD", label: "HARSI %K−%D", category: "App-Specific" },
  tva_os: { id: "tva_os", label: "TVA osc", category: "App-Specific", requiresVolume: true },
  tva_bullPressure: { id: "tva_bullPressure", label: "TVA bull press", category: "App-Specific", requiresVolume: true },
  tva_bearPressure: { id: "tva_bearPressure", label: "TVA bear press", category: "App-Specific", requiresVolume: true },
};

/** All technical feature key strings (qt = Object.keys(Rt)). */
export const featureKeys: string[] = Object.keys(featureMeta);

/** Default feature set (xt). */
export const defaultFeatures: string[] = ["smaDist50", "smaDist200", "ret20", "ret63", "vol30", "rsi14"];

/** Named feature presets (zt). */
export const featurePresets: Record<string, string[]> = {
  "Classic (6)": [...defaultFeatures],
  Trend: ["smaDist50", "smaDist200", "emaDist50", "spread_sma50_200", "dist52wHigh", "dist52wLow", "drawdown", "adx14", "linreg_slope60", "linreg_r2_60"],
  Momentum: ["ret5", "ret20", "ret63", "ret252", "roc10", "roc60", "rsi14", "macd_hist", "momAccel"],
  Oscillators: ["rsi14", "stoch_k14", "stochRsi14", "williamsR14", "cci20", "mfi14", "tsi", "ultOsc", "ewo_5_35"],
  "Volatility / Range": ["vol30", "vol90", "atrPct14", "bbWidth20", "bbPctB20", "keltnerPct", "donchianPct20", "drawdown"],
  Volume: ["volumeZ20", "obvSlope60", "cmf20", "advRatio_20_60", "vwapDist20", "mfi14"],
  "Cross-Sectional (SPY)": ["relStr20", "relStr63", "rollCorr60Bench", "rollBeta60Bench", "ret63", "vol30"],
  Distribution: ["skew60", "kurt60", "upDayRatio60", "vol30", "drawdown"],
  "App-Specific": ["harsi_rsi", "harsi_stochK", "tva_os", "tva_bullPressure", "tva_bearPressure", "ewo_5_35"],
  "Kitchen Sink (recommended)": ["smaDist50", "smaDist200", "ret20", "ret63", "ret252", "rsi14", "macd_hist", "stochRsi14", "vol30", "bbPctB20", "drawdown", "relStr63", "rollCorr60Bench", "skew60", "adx14", "linreg_slope60", "volumeZ20", "cmf20"],
};

// ── Time-dimension features (Ht / Yt) ─────────────────────────────────────────

/** Time-dimension feature metadata (Yt). */
export const timeFeatureMeta: Record<string, FeatureDef> = {
  dowSin: { id: "dowSin", label: "Day-of-week sin", category: "Time" },
  dowCos: { id: "dowCos", label: "Day-of-week cos", category: "Time" },
  moySin: { id: "moySin", label: "Month-of-year sin", category: "Time" },
  moyCos: { id: "moyCos", label: "Month-of-year cos", category: "Time" },
};

// ════════════════════════════════════════════════════════════════════════════
//  computeFeatures (Wt) + computeTimeDim (Ht)
// ════════════════════════════════════════════════════════════════════════════

/**
 * Compute time-dimension features from a date array (Ht).
 * Bundle form: computeTimeDim(times: string[]) → {dowSin, dowCos, moySin, moyCos}.
 */
export function computeTimeDim(
  _times: string[] | FeatureVector[],
  _options?: Record<string, any>
): Record<string, number[]> {
  if (!Array.isArray(_times) || _times.length === 0) return {};
  // FeatureVector[] path is not used by production; only the string[] form is.
  if (typeof _times[0] !== "string") return {};
  const times = _times as string[];
  const e = times.length;
  const dowSin = new Array(e).fill(NaN);
  const dowCos = new Array(e).fill(NaN);
  const moySin = new Array(e).fill(NaN);
  const moyCos = new Array(e).fill(NaN);
  for (let a = 0; a < e; a++) {
    const l = times[a];
    if (!l) continue;
    const s = new Date(l + "T00:00:00Z");
    if (Number.isNaN(s.getTime())) continue;
    const dow = s.getUTCDay();
    const moy = s.getUTCMonth();
    dowSin[a] = Math.sin((2 * Math.PI * dow) / 7);
    dowCos[a] = Math.cos((2 * Math.PI * dow) / 7);
    moySin[a] = Math.sin((2 * Math.PI * moy) / 12);
    moyCos[a] = Math.cos((2 * Math.PI * moy) / 12);
  }
  return { dowSin, dowCos, moySin, moyCos };
}

// ════════════════════════════════════════════════════════════════════════════
//  Algorithm metadata (Ut) + dispatch ($t)
// ════════════════════════════════════════════════════════════════════════════

/** Algorithm metadata (Ut). */
export const algoMeta: Record<string, AlgoDef> = {
  knn: { id: "knn", label: "KNN", tooltip: "Euclidean nearest neighbors in z-space (top N, equal weight)" },
  kernel: { id: "kernel", label: "Kernel KNN", tooltip: "Gaussian-weighted neighbors. Close matches count more, far matches fade smoothly." },
  dtw: { id: "dtw", label: "DTW path", tooltip: "Match the recent price trajectory (log-return shape) against every window in history" },
  regime: { id: "regime", label: "Regime", tooltip: "K-Means cluster all bars; summarize forwards of bars in today's regime" },
};

/** Algorithm key strings (jt). */
export const algoKeys: string[] = ["knn", "kernel", "dtw", "regime"];

export interface AlgoBar {
  date: string;
  closeIdx: number;
  zVec: number[];
  fwd1M: number;
  fwd3M: number;
  fwd6M: number;
  fwd1Y: number;
  [key: string]: any;
}

export interface AlgoInput {
  bars: AlgoBar[];
  todayZ: number[];
  n: number;
  closes?: number[];
  lastIdx?: number;
  dtwWindow?: number;
  kernelH?: number;
  regimeK?: number;
  [key: string]: any;
}

export interface AlgoMatch {
  i: number;
  date: string;
  distance: number;
  weight: number;
  zVec?: number[];
  fwd1M?: number;
  fwd3M?: number;
  fwd6M?: number;
  fwd1Y?: number;
  [key: string]: any;
}

export interface AlgoResult {
  matches: AlgoMatch[];
  info: string;
  [key: string]: any;
}

// Vt — KNN (Euclidean, equal weight)
function algoKnn(t: AlgoInput): AlgoResult {
  const { bars, todayZ, n } = t;
  const scored = bars.map((a) => {
    let l = 0;
    for (let s = 0; s < a.zVec.length; s++) { const c = a.zVec[s] - todayZ[s]; l += c * c; }
    return { ...a, distance: Math.sqrt(l) };
  });
  scored.sort((a, b) => a.distance - b.distance);
  const matches = scored
    .slice(0, n)
    .map((a) => ({ i: 0, date: a.date, distance: a.distance, weight: 1, zVec: a.zVec, fwd1M: a.fwd1M, fwd3M: a.fwd3M, fwd6M: a.fwd6M, fwd1Y: a.fwd1Y }))
    .map((a, l) => ({ ...a, i: l }));
  return { matches, info: `KNN · ${matches.length} neighbors · equal-weighted` };
}

// Tt — Kernel KNN (Gaussian weighting, auto bandwidth)
function algoKernel(t: AlgoInput): AlgoResult {
  const { bars, todayZ, n } = t;
  const scored = bars.map((c) => {
    let u = 0;
    for (let m = 0; m < c.zVec.length; m++) { const f = c.zVec[m] - todayZ[m]; u += f * f; }
    return { ...c, distance: Math.sqrt(u) };
  });
  scored.sort((c, u) => c.distance - u.distance);
  let h = t.kernelH ?? NaN;
  if (!Number.isFinite(h) || !(h > 0)) {
    const u = scored.slice(0, Math.min(scored.length, n * 3)).map((m) => m.distance).sort((m, f) => m - f);
    h = u.length ? u[Math.floor(u.length / 2)] : 1;
    if (!(h > 0)) h = 1;
  }
  const candidates = scored.slice(0, Math.min(scored.length, Math.max(n, n * 3))).map((c) => ({
    i: 0,
    date: c.date,
    distance: c.distance,
    weight: Math.exp(-(c.distance * c.distance) / (h * h)),
    zVec: c.zVec,
    fwd1M: c.fwd1M,
    fwd3M: c.fwd3M,
    fwd6M: c.fwd6M,
    fwd1Y: c.fwd1Y,
  }));
  const sum = candidates.reduce((c, u) => c + u.weight, 0) || 1;
  for (const c of candidates) c.weight /= sum;
  candidates.sort((c, u) => c.distance - u.distance);
  return { matches: candidates.map((c, u) => ({ ...c, i: u })), info: `Kernel KNN · ${candidates.length} weighted neighbors · h=${h.toFixed(2)}` };
}

// It — DTW distance (Sakoe-Chiba band)
function dtwDistance(a: number[], b: number[]): number {
  const n = a.length, r = b.length;
  if (n === 0 || r === 0) return Infinity;
  const band = Math.max(1, Math.floor(Math.max(n, r) / 4));
  const INF = Infinity;
  let prev = new Array(r + 1).fill(INF);
  let curr = new Array(r + 1).fill(INF);
  prev[0] = 0;
  for (let s = 1; s <= n; s++) {
    curr.fill(INF);
    const lo = Math.max(1, s - band);
    const hi = Math.min(r, s + band);
    for (let m = lo; m <= hi; m++) {
      const cost = Math.abs(a[s - 1] - b[m - 1]);
      const d = prev[m], h = curr[m - 1], y = prev[m - 1];
      let g = d < h ? d : h;
      if (y < g) g = y;
      curr[m] = cost + (g === INF ? 0 : g);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[r];
}

// W — z-normalise an array (ignoring non-finite for stats)
function zNormalise(arr: number[]): number[] {
  if (arr.length === 0) return arr;
  let s = 0, count = 0;
  for (const a of arr) if (Number.isFinite(a)) { s += a; count++; }
  if (count === 0) return arr.slice();
  const mean = s / count;
  let v = 0;
  for (const a of arr) if (Number.isFinite(a)) v += (a - mean) ** 2;
  const sd = Math.sqrt(v / count);
  return sd > 0 ? arr.map((a) => (Number.isFinite(a) ? (a - mean) / sd : 0)) : arr.map(() => 0);
}

// Ct — DTW path matching on recent log-return trajectory
function algoDtw(t: AlgoInput): AlgoResult {
  const { bars, closes, lastIdx, n } = t;
  const c = closes ?? [];
  const li = lastIdx ?? c.length - 1;
  const window = Math.max(10, Math.min(252, t.dtwWindow ?? 60));
  if (li < window) return { matches: [], info: `DTW · insufficient history (need ${window} bars)` };
  const logRet = new Array(c.length).fill(NaN);
  for (let u = 1; u < c.length; u++) if (c[u - 1] > 0 && c[u] > 0) logRet[u] = Math.log(c[u] / c[u - 1]);
  const query = zNormalise(logRet.slice(li - window + 1, li + 1));
  if (query.length < window) return { matches: [], info: "DTW · insufficient history" };
  const scored: Array<{ date: string; closeIdx: number; distance: number; zVec: number[]; fwd1M: number; fwd3M: number; fwd6M: number; fwd1Y: number }> = [];
  for (const bar of bars) {
    const m = bar.closeIdx;
    if (m < window) continue;
    const traj = zNormalise(logRet.slice(m - window + 1, m + 1));
    if (traj.length < window) continue;
    let bad = 0;
    for (let y = 0; y < traj.length; y++) if (!Number.isFinite(traj[y])) bad++;
    if (bad > Math.floor(window * 0.1)) continue;
    const d = dtwDistance(query, traj) / window;
    scored.push({ date: bar.date, closeIdx: bar.closeIdx, distance: d, zVec: bar.zVec, fwd1M: bar.fwd1M, fwd3M: bar.fwd3M, fwd6M: bar.fwd6M, fwd1Y: bar.fwd1Y });
  }
  if (scored.length === 0) return { matches: [], info: "DTW · no valid windows" };
  scored.sort((u, m) => u.distance - m.distance);
  const matches = scored.slice(0, n).map((u, m) => ({ i: m, date: u.date, distance: u.distance, weight: 1, zVec: u.zVec, fwd1M: u.fwd1M, fwd3M: u.fwd3M, fwd6M: u.fwd6M, fwd1Y: u.fwd1Y }));
  return { matches, info: `DTW · window=${window} bars · ${matches.length} closest trajectories` };
}

// Pt — k-means++ (returns assignments + centroids)
function kmeansPP(rows: number[][], k: number, maxIter = 50): { assignments: number[]; centroids: number[][] } {
  const r = rows.length;
  if (r === 0 || k <= 0) return { assignments: [], centroids: [] };
  const dim = rows[0].length;
  const centroids: number[][] = [];
  let seed = (r * 2654435761) >>> 0;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967295; };
  centroids.push(rows[Math.floor(rand() * r)].slice());
  for (let c = 1; c < k; c++) {
    const d2 = rows.map((h) => {
      let best = Infinity;
      for (const g of centroids) {
        let acc = 0;
        for (let N = 0; N < dim; N++) acc += (h[N] - g[N]) ** 2;
        if (acc < best) best = acc;
      }
      return best;
    });
    const total = d2.reduce((h, y) => h + y, 0);
    if (total <= 0) { centroids.push(rows[Math.floor(rand() * r)].slice()); continue; }
    let target = rand() * total, idx = 0;
    for (; idx < r - 1; idx++) { target -= d2[idx]; if (target <= 0) break; }
    centroids.push(rows[idx].slice());
  }
  const assignments = new Array(r).fill(0);
  for (let c = 0; c < maxIter; c++) {
    let changed = 0;
    for (let d = 0; d < r; d++) {
      let best = 0, bestDist = Infinity;
      for (let g = 0; g < k; g++) {
        let acc = 0;
        for (let N = 0; N < dim; N++) acc += (rows[d][N] - centroids[g][N]) ** 2;
        if (acc < bestDist) { bestDist = acc; best = g; }
      }
      if (assignments[d] !== best) { assignments[d] = best; changed++; }
    }
    const sums = Array.from({ length: k }, () => new Array(dim).fill(0));
    const counts = new Array(k).fill(0);
    for (let d = 0; d < r; d++) {
      const h = assignments[d];
      counts[h]++;
      for (let y = 0; y < dim; y++) sums[h][y] += rows[d][y];
    }
    for (let d = 0; d < k; d++) if (counts[d] > 0) for (let h = 0; h < dim; h++) centroids[d][h] = sums[d][h] / counts[d];
    if (changed === 0) break;
  }
  return { assignments, centroids };
}

// Bt — Regime (k-means cluster; today's cluster)
function algoRegime(t: AlgoInput): AlgoResult {
  const { bars, todayZ, n } = t;
  const k = Math.max(2, Math.min(12, t.regimeK ?? 5));
  if (bars.length < k * 5) return { matches: [], info: `Regime · need ≥${k * 5} bars` };
  const rows = bars.map((f) => f.zVec);
  const { assignments, centroids } = kmeansPP(rows, k);
  let cluster = 0, best = Infinity;
  for (let f = 0; f < centroids.length; f++) {
    let d = 0;
    for (let h = 0; h < todayZ.length; h++) d += (todayZ[h] - centroids[f][h]) ** 2;
    if (d < best) { best = d; cluster = f; }
  }
  const inCluster: Array<{ date: string; distance: number; zVec: number[]; fwd1M: number; fwd3M: number; fwd6M: number; fwd1Y: number }> = [];
  for (let f = 0; f < bars.length; f++) {
    if (assignments[f] !== cluster) continue;
    let d = 0;
    for (let h = 0; h < todayZ.length; h++) { const y = bars[f].zVec[h] - todayZ[h]; d += y * y; }
    inCluster.push({ date: bars[f].date, distance: Math.sqrt(d), zVec: bars[f].zVec, fwd1M: bars[f].fwd1M, fwd3M: bars[f].fwd3M, fwd6M: bars[f].fwd6M, fwd1Y: bars[f].fwd1Y });
  }
  inCluster.sort((f, d) => f.distance - d.distance);
  return {
    matches: inCluster.slice(0, n).map((f, d) => ({ i: d, date: f.date, distance: f.distance, weight: 1, zVec: f.zVec, fwd1M: f.fwd1M, fwd3M: f.fwd3M, fwd6M: f.fwd6M, fwd1Y: f.fwd1Y })),
    info: `Regime · k=${k} clusters · today∈C${cluster + 1} (${inCluster.length} bars)`,
    clusterId: cluster,
    clusterSize: inCluster.length,
  };
}

/**
 * Dispatch the selected similarity algorithm ($t).
 * Bundle form: dispatchAlgo(algoKey, input). Also accepts (input) with input.algoKey.
 */
export function dispatchAlgo(_keyOrInput: string | AlgoInput, _input?: AlgoInput): AlgoResult {
  let key: string;
  let input: AlgoInput;
  if (typeof _keyOrInput === "string") {
    key = _keyOrInput;
    input = _input as AlgoInput;
  } else {
    input = _keyOrInput as AlgoInput;
    key = (input as any).algoKey ?? "knn";
  }
  if (!input) return { matches: [], info: "no input" };
  switch (key) {
    case "knn": return algoKnn(input);
    case "kernel": return algoKernel(input);
    case "dtw": return algoDtw(input);
    case "regime": return algoRegime(input);
    default: return algoKnn(input);
  }
}
