// One name's Scanner signals and buckets, moved verbatim out of scannerEngine so
// the replay worker can load them without that file's app imports.
import { smaSeries, wilderRSI } from "@/lib/engine/charts";
import { barKey, isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";
import { tradeEdge, edgeEvidence, upShare } from "@/lib/tradeEdge";

// ── Rolling Z-score (60-bar) ──────────────────────────────────────────────────
export const Z_WINDOW = 60;

export function rollingZScore(values: number[], window: number): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null);
  for (let i = window - 1; i < values.length; i++) {
    let sum = 0, sum2 = 0, cnt = 0;
    for (let j = i - window + 1; j <= i; j++) {
      const v = values[j];
      if (v == null || !isFinite(v)) { cnt = 0; break; }
      sum += v; sum2 += v * v; cnt++;
    }
    if (cnt !== window) continue;
    const mean = sum / window;
    const variance = Math.max(0, sum2 / window - mean * mean);
    const std = Math.sqrt(variance);
    const cur = values[i];
    out[i] = std === 0 ? 0 : (cur - mean) / std;
  }
  return out;
}

/** Rolling simple mean: Charts' SMA (the engine's, lib/engine/charts). */
export function rollingMean(values: number[], window: number): (number | null)[] {
  return smaSeries(values, window);
}

/** Wilder RSI (lib/rsi — same values as the chart's RSI pane). */
export function computeRSI(values: number[], period = 14): (number | null)[] {
  return wilderRSI(values, period);
}

export function computePercentile(values: number[]): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null);
  const sorted: number[] = [];
  for (let i = 0; i < values.length; i++) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; sorted[mid] <= values[i] ? lo = mid + 1 : hi = mid; }
    sorted.splice(lo, 0, values[i]);
    out[i] = (lo + 1) / sorted.length * 100;
  }
  return out;
}

export function computeHalfLife(values: (number | null)[]): number | null {
  const finite = values.filter((v): v is number => v != null && isFinite(v));
  if (finite.length < 60) return null;
  const x = finite.slice(0, -1), y = finite.slice(1);
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (x[i] - mx) * (y[i] - my); den += (x[i] - mx) ** 2; }
  const beta = den === 0 ? 0 : num / den;
  if (beta <= 0 || beta >= 1) return null;
  return -Math.log(2) / Math.log(beta);
}

// ── Signal bucket bins ────────────────────────────────────────────────────────

export const ZSCORE_BINS: [number, number, string][] = [
  [-Infinity, -2.5, "z ≤ −2.5"],
  [-2.5, -2, "−2.5 < z ≤ −2.0"],
  [-2, -1.5, "−2.0 < z ≤ −1.5"],
  [-1.5, -1, "−1.5 < z ≤ −1.0"],
  [-1, -0.5, "−1.0 < z ≤ −0.5"],
  [-0.5, 0.5, "−0.5 < z ≤ +0.5"],
  [0.5, 1, "+0.5 < z ≤ +1.0"],
  [1, 1.5, "+1.0 < z ≤ +1.5"],
  [1.5, 2, "+1.5 < z ≤ +2.0"],
  [2, 2.5, "+2.0 < z ≤ +2.5"],
  [2.5, Infinity, "z > +2.5"],
];
export const DIST200_BINS: [number, number, string][] = [
  [-Infinity, -30, "≤ −30%"],[-30,-20,"−30% to −20%"],[-20,-10,"−20% to −10%"],[-10,-5,"−10% to −5%"],
  [-5,0,"−5% to 0%"],[0,5,"0% to +5%"],[5,10,"+5% to +10%"],[10,20,"+10% to +20%"],[20,30,"+20% to +30%"],[30,Infinity,"≥ +30%"],
];
export const RSI_BINS: [number, number, string][] = [
  [0,20,"0–20 (extreme oversold)"],[20,30,"20–30 (oversold)"],[30,40,"30–40 (weak)"],[40,50,"40–50 (mild weak)"],
  [50,60,"50–60 (mild strong)"],[60,70,"60–70 (strong)"],[70,80,"70–80 (overbought)"],[80,100.0001,"80–100 (extreme overbought)"],
];
export const PCT_BINS: [number, number, string][] = [
  [0,5,"0–5 pct"],[5,10,"5–10 pct"],[10,25,"10–25 pct"],[25,40,"25–40 pct"],[40,60,"40–60 pct"],
  [60,75,"60–75 pct"],[75,90,"75–90 pct"],[90,95,"90–95 pct"],[95,100.0001,"95–100 pct"],
];
export const HORIZON_DAYS = [5, 10, 20, 60];

/** Bar size of a Scanner run (frequency plan F3 low). Weekly: completed weeks only; z over 12
 *  weeks, the classic 40-week average, RSI(14) of weekly bars, forward 1 / 2 / 4 / 12 weeks in the
 *  5d / 10d / 20d / 60d slots, half-lives back in trading days. */
export type ScannerBars = "daily" | "weekly";
interface ScanParams { zWin: number; maWin: number; horizons: number[]; minBars: number; barDays: number; horizonWord: string }
const SCAN_PARAMS: Record<ScannerBars, ScanParams> = {
  daily: { zWin: Z_WINDOW, maWin: 200, horizons: HORIZON_DAYS, minBars: 250, barDays: 1, horizonWord: "20 trading days" },
  weekly: { zWin: 12, maWin: 40, horizons: [1, 2, 4, 12], minBars: 120, barDays: 5, horizonWord: "4 weeks" },
};
/** The parameters of the analysis in progress (analyzeTicker is synchronous). */
let P: ScanParams = SCAN_PARAMS.daily;
const halfLifeInDays = (hl: number | null) => (hl == null || P.barDays === 1 ? hl : Math.round(hl * P.barDays * 10) / 10);
/** Display label of a horizon slot (5 / 10 / 20 / 60) on a bar size. */
export const scannerHorizonLabel = (slot: number, bars: ScannerBars = "daily"): string =>
  bars === "weekly" ? `${SCAN_PARAMS.weekly.horizons[HORIZON_DAYS.indexOf(slot)]}w` : `${slot}d`;

/** Daily points (and a metric carried on them) → each COMPLETED week's last point. */
export function weeklyScannerInput(prices: Array<{ time: string; value: number }>, sig?: ScannerSignalInput, cal?: HolidayFn): { prices: Array<{ time: string; value: number }>; sig?: ScannerSignalInput } {
  const keepIdx: number[] = [];
  let key = Number.NaN;
  for (let i = 0; i < prices.length; i++) {
    const p = prices[i];
    if (!p) continue;
    const k = barKey(String(p.time).slice(0, 10), "weekly");
    if (keepIdx.length && k === key) keepIdx[keepIdx.length - 1] = i;
    else { keepIdx.push(i); key = k; }
  }
  if (keepIdx.length && !isPeriodComplete(String(prices[keepIdx[keepIdx.length - 1]].time).slice(0, 10), "weekly", cal)) keepIdx.pop();
  return {
    prices: keepIdx.map((i) => prices[i]),
    ...(sig ? { sig: { ...sig, signal: keepIdx.map((i) => sig.signal[i] ?? null) } } : {}),
  };
}
export const SIGNAL_TYPES = ["price_z", "dist_200ma", "rsi14", "pct"] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];

export interface BucketRow {
  signal: SignalType; label: string; low: number; high: number; n: number;
  avg_5d: number | null; hit_5d: number | null;
  avg_10d: number | null; hit_10d: number | null;
  avg_20d: number | null; hit_20d: number | null;
  avg_60d: number | null; hit_60d: number | null;
  quality: number;
  priceLevelLow: number | null; priceLevelHigh: number | null;
}

export interface SingleSignalResult {
  ticker: string;
  firstDate: string; lastDate: string; n: number;
  currentPrice: number;
  currentSignals: Array<{ signal: SignalType; value: number | null }>;
  buckets: Record<SignalType, BucketRow[]>;
  bestNow: {
    signal: SignalType; bucket: BucketRow; currentSignalValue: number;
    direction: "long" | "short" | "neutral";
    expectedMove20dPct: number; expectedPrice20d: number;
    rationale: string;
  } | null;
  halfLifeDays: number | null;
  series: Record<SignalType, { values: (number | null)[] }>;
  /** Metric runs only: the metric the signals read (absent = price). */
  signalOn?: string;
  /** Metric runs only: the metric's latest value. */
  currentSignalLevel?: number;
}

/** `highMeansCheap` (metric signals only): the signal's high side is the CHEAP side — a yield or
 *  cap rate — so price is expected to RISE from a high bucket and "% reverted" counts rises there.
 *  Omitted (price, multiples, other metrics): a high bucket expects a price fall, as before. */
export function computeBuckets(signal: SignalType, signalValues: (number | null)[], closePrices: number[], bins: [number, number, string][], highMeansCheap = false): BucketRow[] {
  const n = closePrices.length;
  const rows: BucketRow[] = [];
  for (const [low, high, label] of bins) {
    const idxs: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = signalValues[i];
      if (v != null && v >= low && v < high) idxs.push(i);
    }
    const midVal = low === -Infinity ? high - 5 : high === Infinity ? low + 5 : (low + high) / 2;
    // Bucket sits above the signal's centre, so reverting means a FALL (below the
    // centre: a rise). Was misnamed `isLong`.
    const aboveCentre: boolean = signal === "rsi14" || signal === "pct" ? midVal > 50 : midVal > 0;
    const aboveCentreExpectFall: boolean = highMeansCheap ? !aboveCentre : aboveCentre;
    const row: BucketRow = { signal, label, low, high, n: idxs.length, avg_5d: null, hit_5d: null, avg_10d: null, hit_10d: null, avg_20d: null, hit_20d: null, avg_60d: null, hit_60d: null, quality: 0, priceLevelLow: null, priceLevelHigh: null };
    // Slots keyed 5d / 10d / 20d / 60d; the run's horizons (weekly: 1 / 2 / 4 / 12 bars) fill them.
    for (let hk = 0; hk < HORIZON_DAYS.length; hk++) {
      const days = HORIZON_DAYS[hk], h = P.horizons[hk];
      const rets: number[] = [];
      for (const idx of idxs) {
        if (idx + h >= n || closePrices[idx] <= 0) continue;
        rets.push((closePrices[idx + h] - closePrices[idx]) / closePrices[idx] * 100);
      }
      if (!rets.length) continue;
      const avg = rets.reduce((s, v) => s + v, 0) / rets.length;
      // % reverted: a zero return is neutral on both sides (neither reverted nor
      // kept going), so it leaves the denominator. It used to count as reverted
      // for low buckets only. null when every return is zero.
      const moved = rets.filter((v) => v !== 0);
      const reverted = moved.filter((v) => (aboveCentreExpectFall ? v < 0 : v > 0)).length;
      const hitRate = moved.length ? reverted / moved.length * 100 : null;
      (row as any)[`avg_${days}d`] = avg;
      (row as any)[`hit_${days}d`] = hitRate;
      if (days === 20) (row as any).up_20d = rets.filter((v) => v > 0).length / rets.length * 100;
    }
    if (row.avg_20d != null && row.hit_20d != null && row.n >= 20) {
      row.quality = Math.abs(row.avg_20d) * (row.hit_20d - 50) * Math.log10(row.n + 1) / 100;
    }
    rows.push(row);
  }
  return rows;
}

/** Signal on a metric (docs/metric-expansion-plan.md §3.11): `signal[i]` is the metric carried onto
 *  `prices[i]`'s date (lib/metricOnPrice, no lookahead). The four signals and their buckets read the
 *  metric; every forward return, % reverted, quality, expected move and target stay on price. */
export interface ScannerSignalInput {
  signal: ReadonlyArray<number | null>;
  /** Display name of the metric ("P/FFO FY2"), for the rationale and labels. */
  metric: string;
  /** The metric's high side is the cheap side (yields, cap rates); see computeBuckets. */
  highMeansCheap?: boolean;
}

/** The bucket today's reading of a signal is in (the Signal Analyzer's ▶ row): the first whose range holds it,
 *  -1 when there is no reading or none holds it. Moved out of pages/Scanner.tsx SignalAnalysisPanel as it stood. */
export function scannerActiveBucket(buckets: BucketRow[], curVal: number | null | undefined): number {
  return buckets.findIndex(b => curVal != null && curVal >= b.low && curVal < b.high);
}

export function analyzeTicker(prices: Array<{ time: string; value: number }>, ticker: string, sig?: ScannerSignalInput, bars: ScannerBars = "daily"): SingleSignalResult | null {
  if (bars === "weekly") {
    const w = weeklyScannerInput(prices, sig, holidayCalendarFor(ticker));
    const prev = P;
    P = SCAN_PARAMS.weekly;
    try { return analyzeTickerOn(w.prices, ticker, w.sig); } finally { P = prev; }
  }
  return analyzeTickerOn(prices, ticker, sig);
}

function analyzeTickerOn(prices: Array<{ time: string; value: number }>, ticker: string, sig?: ScannerSignalInput): SingleSignalResult | null {
  if (sig) return analyzeTickerOnMetric(prices, ticker, sig);
  const clean = prices.filter(p => p && p.value > 0 && isFinite(p.value));
  if (clean.length < P.minBars) return null;
  const vals = clean.map(p => p.value);
  const logVals = vals.map(v => Math.log(v));
  const dates = clean.map(p => p.time);
  const n = vals.length;
  const lastIdx = n - 1;
  const zScores = rollingZScore(logVals, P.zWin);
  const ma200 = rollingMean(vals, P.maWin);
  const dist200 = vals.map((v, i) => ma200[i] != null && ma200[i]! > 0 ? (v - ma200[i]!) / ma200[i]! * 100 : null);
  const rsi = computeRSI(vals, 14);
  const pct = computePercentile(vals);

  const priceZBuckets = computeBuckets("price_z", zScores, vals, ZSCORE_BINS);
  const dist200Buckets = computeBuckets("dist_200ma", dist200, vals, DIST200_BINS);
  const rsiBuckets = computeBuckets("rsi14", rsi, vals, RSI_BINS);
  const pctBuckets = computeBuckets("pct", pct, vals, PCT_BINS);

  // Compute price level ranges for z-score buckets
  const curZ = zScores[lastIdx];
  if (curZ != null) {
    const logSlice = logVals.slice(lastIdx - P.zWin + 1, lastIdx + 1);
    const mu = logSlice.reduce((s, v) => s + v, 0) / P.zWin;
    const sigma = Math.sqrt(logSlice.reduce((s, v) => s + (v - mu) ** 2, 0) / P.zWin);
    for (const b of priceZBuckets) {
      const lo = b.low === -Infinity ? -3.5 : b.low;
      const hi = b.high === Infinity ? 3.5 : b.high;
      b.priceLevelLow = Math.exp(mu + lo * sigma);
      b.priceLevelHigh = Math.exp(mu + hi * sigma);
    }
  }
  // Dist 200MA price levels
  const curDist = dist200[lastIdx], curMa200 = ma200[lastIdx];
  if (curDist != null && curMa200 != null) {
    for (const b of dist200Buckets) {
      const lo = b.low === -Infinity ? -50 : b.low;
      const hi = b.high === Infinity ? 60 : b.high;
      b.priceLevelLow = curMa200 * (1 + lo / 100);
      b.priceLevelHigh = curMa200 * (1 + hi / 100);
    }
  }
  // Percentile price levels
  const sortedVals = [...vals].sort((a, b) => a - b);
  const interpPct = (p: number) => {
    if (p <= 0) return sortedVals[0];
    if (p >= 100) return sortedVals[sortedVals.length - 1];
    const fi = p / 100 * (sortedVals.length - 1);
    const lo = Math.floor(fi), hi = Math.ceil(fi);
    if (lo === hi) return sortedVals[lo];
    return sortedVals[lo] * (1 - (fi - lo)) + sortedVals[hi] * (fi - lo);
  };
  for (const b of pctBuckets) { b.priceLevelLow = interpPct(b.low); b.priceLevelHigh = interpPct(Math.min(b.high, 100)); }

  const currentSignals: Array<{ signal: SignalType; value: number | null }> = [
    { signal: "price_z", value: zScores[lastIdx] },
    { signal: "dist_200ma", value: dist200[lastIdx] },
    { signal: "rsi14", value: rsi[lastIdx] },
    { signal: "pct", value: pct[lastIdx] },
  ];

  const buckets = { price_z: priceZBuckets, dist_200ma: dist200Buckets, rsi14: rsiBuckets, pct: pctBuckets };

  // Find best signal
  let bestNow: SingleSignalResult["bestNow"] = null;
  let bestQ = -Infinity;
  const normalUp = upShare(vals, P.horizons[2]);
  for (const sig of currentSignals) {
    if (sig.value == null) continue;
    const allBuckets = buckets[sig.signal];
    const b = allBuckets.find(r => sig.value! >= r.low && sig.value! < r.high);
    if (!b || b.n < 20 || b.avg_20d == null) continue;
    if (Math.abs(b.quality) > bestQ) {
      bestQ = Math.abs(b.quality);
      const expectedMove = b.avg_20d;
      const expectedPrice = vals[lastIdx] * (1 + expectedMove / 100);
      const dir: "long" | "short" | "neutral" = expectedMove > 0.3 ? "long" : expectedMove < -0.3 ? "short" : "neutral";
      const edge = tradeEdge(b, normalUp);
      bestNow = {
        signal: sig.signal, bucket: b, currentSignalValue: sig.value,
        direction: dir,
        expectedMove20dPct: expectedMove,
        expectedPrice20d: expectedPrice,
        rationale: `${signalLabel(sig.signal)} = ${signalValueFormat(sig.signal, sig.value)} sits in the "${b.label}" bucket. Historically, ${ticker} moved ${expectedMove >= 0 ? "+" : ""}${expectedMove.toFixed(2)}% on average over the next ${P.horizonWord} (n=${b.n}, ${edgeEvidence(edge)}). ${edge.label}.`,
      };
    }
  }

  return {
    ticker, firstDate: dates[0], lastDate: dates[lastIdx], n, currentPrice: vals[lastIdx],
    currentSignals, buckets, bestNow, halfLifeDays: halfLifeInDays(computeHalfLife(zScores)),
    series: {
      price_z: { values: zScores },
      dist_200ma: { values: dist200 },
      rsi14: { values: rsi },
      pct: { values: pct },
    },
  };
}

/** analyzeTicker with the signal on a metric and the outcome on price. Same buckets, bins and
 *  best-signal rule; the differences are what the signals read:
 *   z           rolling 60-bar z of the metric LEVEL (price uses log price; a metric can be ≤ 0)
 *   % from 200d the metric's distance from its 200-bar average, only when the metric stays > 0
 *   RSI(14)     Wilder RSI of the metric
 *   percentile  expanding percentile of the metric
 *  and the bucket ranges are metric levels, not $ prices. */
function analyzeTickerOnMetric(prices: Array<{ time: string; value: number }>, ticker: string, sig: ScannerSignalInput): SingleSignalResult | null {
  const keep: number[] = [];
  for (let i = 0; i < prices.length; i++) {
    const p = prices[i], s = sig.signal[i];
    if (p && p.value > 0 && isFinite(p.value) && s != null && isFinite(s)) keep.push(i);
  }
  if (keep.length < P.minBars) return null;
  const vals = keep.map((i) => prices[i].value);
  const sv = keep.map((i) => sig.signal[i] as number);
  const dates = keep.map((i) => prices[i].time);
  const n = vals.length;
  const lastIdx = n - 1;
  const flip = !!sig.highMeansCheap;
  const positive = sv.every((v) => v > 0);
  const zScores = rollingZScore(sv, P.zWin);
  const ma200 = rollingMean(sv, P.maWin);
  const dist200 = sv.map((v, i) => positive && ma200[i] != null && ma200[i]! > 0 ? (v - ma200[i]!) / ma200[i]! * 100 : null);
  const rsi = computeRSI(sv, 14);
  const pct = computePercentile(sv);

  const zBuckets = computeBuckets("price_z", zScores, vals, ZSCORE_BINS, flip);
  const dist200Buckets = computeBuckets("dist_200ma", dist200, vals, DIST200_BINS, flip);
  const rsiBuckets = computeBuckets("rsi14", rsi, vals, RSI_BINS, flip);
  const pctBuckets = computeBuckets("pct", pct, vals, PCT_BINS, flip);

  // Metric levels each bucket maps to, from today's mean / spread / 200-bar average.
  if (zScores[lastIdx] != null) {
    const win = sv.slice(lastIdx - P.zWin + 1, lastIdx + 1);
    const mu = win.reduce((s, v) => s + v, 0) / P.zWin;
    const sigma = Math.sqrt(win.reduce((s, v) => s + (v - mu) ** 2, 0) / P.zWin);
    for (const b of zBuckets) {
      b.priceLevelLow = mu + (b.low === -Infinity ? -3.5 : b.low) * sigma;
      b.priceLevelHigh = mu + (b.high === Infinity ? 3.5 : b.high) * sigma;
    }
  }
  const curMa200 = ma200[lastIdx];
  if (dist200[lastIdx] != null && curMa200 != null) {
    for (const b of dist200Buckets) {
      b.priceLevelLow = curMa200 * (1 + (b.low === -Infinity ? -50 : b.low) / 100);
      b.priceLevelHigh = curMa200 * (1 + (b.high === Infinity ? 60 : b.high) / 100);
    }
  }
  const sorted = [...sv].sort((a, b) => a - b);
  const interpPct = (p: number) => {
    if (p <= 0) return sorted[0];
    if (p >= 100) return sorted[sorted.length - 1];
    const fi = p / 100 * (sorted.length - 1);
    const lo = Math.floor(fi), hi = Math.ceil(fi);
    return lo === hi ? sorted[lo] : sorted[lo] * (1 - (fi - lo)) + sorted[hi] * (fi - lo);
  };
  for (const b of pctBuckets) { b.priceLevelLow = interpPct(b.low); b.priceLevelHigh = interpPct(Math.min(b.high, 100)); }

  const currentSignals: Array<{ signal: SignalType; value: number | null }> = [
    { signal: "price_z", value: zScores[lastIdx] },
    { signal: "dist_200ma", value: dist200[lastIdx] },
    { signal: "rsi14", value: rsi[lastIdx] },
    { signal: "pct", value: pct[lastIdx] },
  ];
  const buckets = { price_z: zBuckets, dist_200ma: dist200Buckets, rsi14: rsiBuckets, pct: pctBuckets };

  let bestNow: SingleSignalResult["bestNow"] = null;
  let bestQ = -Infinity;
  const normalUp = upShare(vals, P.horizons[2]);
  for (const s of currentSignals) {
    if (s.value == null) continue;
    const b = buckets[s.signal].find((r) => s.value! >= r.low && s.value! < r.high);
    if (!b || b.n < 20 || b.avg_20d == null) continue;
    if (Math.abs(b.quality) > bestQ) {
      bestQ = Math.abs(b.quality);
      const expectedMove = b.avg_20d;
      const edge = tradeEdge(b, normalUp);
      bestNow = {
        signal: s.signal, bucket: b, currentSignalValue: s.value,
        direction: expectedMove > 0.3 ? "long" : expectedMove < -0.3 ? "short" : "neutral",
        expectedMove20dPct: expectedMove,
        expectedPrice20d: vals[lastIdx] * (1 + expectedMove / 100),
        rationale: `${signalLabelOn(s.signal, sig.metric)} = ${signalValueFormat(s.signal, s.value)} sits in the "${b.label}" bucket. Historically, ${ticker}'s price moved ${expectedMove >= 0 ? "+" : ""}${expectedMove.toFixed(2)}% on average over the next ${P.horizonWord} (n=${b.n}, ${edgeEvidence(edge)}). ${edge.label}.`,
      };
    }
  }

  return {
    ticker, firstDate: dates[0], lastDate: dates[lastIdx], n, currentPrice: vals[lastIdx],
    currentSignals, buckets, bestNow, halfLifeDays: halfLifeInDays(computeHalfLife(zScores)),
    series: { price_z: { values: zScores }, dist_200ma: { values: dist200 }, rsi14: { values: rsi }, pct: { values: pct } },
    signalOn: sig.metric,
    currentSignalLevel: sv[lastIdx],
  };
}

/** Signal label for a run on `metric` ("close" / absent = price, the old labels):
 *  "z of P/FFO FY2", "P/FFO FY2 % from 200d avg", "RSI(14) of P/FFO FY2", "Percentile of P/FFO FY2". */
export function signalLabelOn(s: SignalType, metric?: string | null): string {
  const m = metric && !/^(close|price)$/i.test(metric.trim()) ? metric.trim() : "";
  if (!m) return signalLabel(s);
  switch (s) {
    case "price_z": return `z of ${m}`;
    case "dist_200ma": return `${m} % from 200d avg`;
    case "rsi14": return `RSI(14) of ${m}`;
    case "pct": return `Percentile of ${m}`;
  }
}

export function signalLabel(s: SignalType): string {
  switch (s) {
    case "price_z": return "Price z";
    case "dist_200ma": return "% from 200MA";
    case "rsi14": return "RSI(14)";
    case "pct": return "Percentile";
  }
}

export function reversionDir(s: SignalType): string {
  return s === "rsi14" ? " toward 50" : s === "pct" ? " toward median" : " toward zero";
}

export function signalValueFormat(s: SignalType, v: number): string {
  return s === "rsi14" ? v.toFixed(1) : s === "pct" ? v.toFixed(0) : s === "dist_200ma"
    ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
}
