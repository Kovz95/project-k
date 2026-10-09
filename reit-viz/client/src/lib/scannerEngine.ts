// Scanner — signal maths (rolling z / 200d distance / RSI / percentile
// buckets) and per-ticker analysis, moved verbatim out of pages/Scanner.tsx so
// the page and its nightly alert (server/alerts/adapters.ts) run the same code.
import { getClassTaxonomy, taxonomyLabelMap } from "@/lib/classTaxonomy";
import { fetchWorkbookTickers } from "@/lib/queryClient";
import { fetchOhlcSeries } from "@/lib/queryClient";
import { navigateToTicker, navigateToPairs } from "@/lib/navigateToPairs";
import {
  signalLabel as pairSignalLabel,
  signalValueFormat as pairSignalValueFormat,
  analyzePairSignals,
} from "@/lib/pairSignalAnalyzer";

// ── Types ─────────────────────────────────────────────────────────────────────

export type UniverseMode = "workbook" | "basket" | "classification";
export type ScanMode = "singles" | "pairs";

export interface SingleResult {
  ticker: string;
  classification: string;
  currentPrice: number;
  bestSignal: string | null;
  bestSignalValue: number | null;
  bestBucketLabel: string;
  direction: "long" | "short" | "neutral" | null;
  quality: number;
  expectedMove20dPct: number | null;
  expectedPrice20d: number | null;
  hit20d: number | null;
  n: number;
  halfLifeDays: number | null;
}

export interface PairResult {
  tickerA: string;
  tickerB: string;
  classA: string;
  classB: string;
  ratio: number;
  bestSignal: string | null;
  bestSignalValue: number | null;
  bestBucketLabel: string;
  direction: string | null;
  quality: number;
  expectedMove20dPct: number | null;
  expectedRatio20d: number | null;
  expectedAIfBFlat: number | null;
  expectedBIfAFlat: number | null;
  hit20d: number | null;
  n: number;
}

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

export function rollingMean(values: number[], window: number): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

export function computeRSI(values: number[], period = 14): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null);
  if (values.length < period + 1) return out;
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) avgGain += d; else avgLoss -= d;
  }
  avgGain /= period; avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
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
}

export function computeBuckets(signal: SignalType, signalValues: (number | null)[], closePrices: number[], bins: [number, number, string][]): BucketRow[] {
  const n = closePrices.length;
  const rows: BucketRow[] = [];
  for (const [low, high, label] of bins) {
    const idxs: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = signalValues[i];
      if (v != null && v >= low && v < high) idxs.push(i);
    }
    const midVal = low === -Infinity ? high - 5 : high === Infinity ? low + 5 : (low + high) / 2;
    const isLong: boolean = signal === "rsi14" || signal === "pct" ? midVal > 50 : midVal > 0;
    const row: BucketRow = { signal, label, low, high, n: idxs.length, avg_5d: null, hit_5d: null, avg_10d: null, hit_10d: null, avg_20d: null, hit_20d: null, avg_60d: null, hit_60d: null, quality: 0, priceLevelLow: null, priceLevelHigh: null };
    for (const days of HORIZON_DAYS) {
      const rets: number[] = [];
      for (const idx of idxs) {
        if (idx + days >= n || closePrices[idx] <= 0) continue;
        rets.push((closePrices[idx + days] - closePrices[idx]) / closePrices[idx] * 100);
      }
      if (!rets.length) continue;
      const avg = rets.reduce((s, v) => s + v, 0) / rets.length;
      const hitRate = rets.filter(v => (v < 0) === isLong).length / rets.length * 100;
      (row as any)[`avg_${days}d`] = avg;
      (row as any)[`hit_${days}d`] = hitRate;
    }
    if (row.avg_20d != null && row.hit_20d != null && row.n >= 20) {
      row.quality = Math.abs(row.avg_20d) * (row.hit_20d - 50) * Math.log10(row.n + 1) / 100;
    }
    rows.push(row);
  }
  return rows;
}

export function analyzeTicker(prices: Array<{ time: string; value: number }>, ticker: string): SingleSignalResult | null {
  const clean = prices.filter(p => p && p.value > 0 && isFinite(p.value));
  if (clean.length < 250) return null;
  const vals = clean.map(p => p.value);
  const logVals = vals.map(v => Math.log(v));
  const dates = clean.map(p => p.time);
  const n = vals.length;
  const lastIdx = n - 1;
  const zScores = rollingZScore(logVals, Z_WINDOW);
  const ma200 = rollingMean(vals, 200);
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
    const logSlice = logVals.slice(lastIdx - Z_WINDOW + 1, lastIdx + 1);
    const mu = logSlice.reduce((s, v) => s + v, 0) / Z_WINDOW;
    const sigma = Math.sqrt(logSlice.reduce((s, v) => s + (v - mu) ** 2, 0) / Z_WINDOW);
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
      const hr = b.hit_20d ?? 50;
      const edgeLabel = hr >= 55 ? "actionable edge" : hr >= 50 ? "marginal edge" : "NO edge (coin-flip or worse — do not trade)";
      bestNow = {
        signal: sig.signal, bucket: b, currentSignalValue: sig.value,
        direction: dir,
        expectedMove20dPct: expectedMove,
        expectedPrice20d: expectedPrice,
        rationale: `${signalLabel(sig.signal)} = ${signalValueFormat(sig.signal, sig.value)} sits in the "${b.label}" bucket. Historically, ${ticker} moved ${expectedMove >= 0 ? "+" : ""}${expectedMove.toFixed(2)}% on average over the next 20 trading days (n=${b.n}, hit ${hr.toFixed(0)}% reverting${reversionDir(sig.signal)}). ${edgeLabel}.`,
      };
    }
  }

  return {
    ticker, firstDate: dates[0], lastDate: dates[lastIdx], n, currentPrice: vals[lastIdx],
    currentSignals, buckets, bestNow, halfLifeDays: computeHalfLife(zScores),
    series: {
      price_z: { values: zScores },
      dist_200ma: { values: dist200 },
      rsi14: { values: rsi },
      pct: { values: pct },
    },
  };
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

export const SIGNAL_TYPES_LIST = ["price_z", "dist_200ma", "rsi14", "pct"] as const;
export const HORIZON_LABELS = [{ key: "5d", label: "5d" }, { key: "10d", label: "10d" }, { key: "20d", label: "20d" }, { key: "60d", label: "60d" }];

// ── Format helpers ────────────────────────────────────────────────────────────

export const fmtAvg = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
export const fmtHit = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `${v.toFixed(0)}%`;
export const fmtPrice = (v: number | null | undefined) => v == null || !isFinite(v) ? "—" : `$${v.toFixed(2)}`;
export const colorAvg = (v: number | null | undefined) => v == null ? "text-muted-foreground" : v > 0.5 ? "text-emerald-400" : v < -0.5 ? "text-rose-400" : "text-muted-foreground";
export const colorHit = (v: number | null | undefined) => v == null ? "text-muted-foreground" : v >= 65 ? "text-emerald-400 font-semibold" : v >= 55 ? "text-emerald-400/70" : v <= 35 ? "text-rose-400 font-semibold" : v <= 45 ? "text-rose-400/70" : "text-muted-foreground";

/** Close series as runScan loads it (≥250 positive bars, else null). */
export async function loadScannerPrices(ticker: string): Promise<Array<{ time: string; value: number }> | null> {
  const data = await fetchOhlcSeries(ticker);
  const pts = data.dates.map((d: string, j: number) => ({ time: d, value: data.closes[j] })).filter((p: any) => p.value > 0 && isFinite(p.value));
  return pts.length >= 250 ? pts : null;
}

/** One Singles row, exactly as runScan builds it. */
export function scannerSingleRow(ticker: string, classification: string, prices: Array<{ time: string; value: number }>): SingleResult {
  const analysis = analyzeTicker(prices, ticker);
  let row: SingleResult;
  if (analysis) {
    const best = analysis.bestNow;
    row = { ticker, classification, currentPrice: analysis.currentPrice, bestSignal: best?.signal ?? null, bestSignalValue: best?.currentSignalValue ?? null, bestBucketLabel: best?.bucket.label ?? "—", direction: best?.direction ?? null, quality: best?.bucket.quality ?? 0, expectedMove20dPct: best?.expectedMove20dPct ?? null, expectedPrice20d: best?.expectedPrice20d ?? null, hit20d: best?.bucket.hit_20d ?? null, n: best?.bucket.n ?? 0, halfLifeDays: analysis.halfLifeDays };
  } else {
    row = { ticker, classification, currentPrice: prices[prices.length - 1].value, bestSignal: null, bestSignalValue: null, bestBucketLabel: "insufficient history (<250 bars)", direction: null, quality: 0, expectedMove20dPct: null, expectedPrice20d: null, hit20d: null, n: 0, halfLifeDays: null };
  }
  if (analysis && !analysis.bestNow) row.bestBucketLabel = "current buckets too small (n<20)";
  return row;
}

/** One Pairs row, exactly as runScan builds it. */
export function scannerPairRow(tA: string, tB: string, classA: string, classB: string, pA: Array<{ time: string; value: number }>, pB: Array<{ time: string; value: number }>): PairResult {
  const pairAnalysis = analyzePairSignals(pA, pB, tA, tB);
  if (pairAnalysis) {
    const best = pairAnalysis.bestNow;
    return { tickerA: tA, tickerB: tB, classA, classB, ratio: pairAnalysis.currentRatio, bestSignal: best?.signal ?? null, bestSignalValue: best?.currentSignalValue ?? null, bestBucketLabel: best?.bucket.label ?? "current buckets too small (n<20)", direction: best?.direction ?? null, quality: best?.bucket.quality ?? 0, expectedMove20dPct: best?.expectedMove20dPct ?? null, expectedRatio20d: best?.expectedRatio20d ?? null, expectedAIfBFlat: best?.expectedAPrice20dIfBHolds ?? null, expectedBIfAFlat: best?.expectedBPrice20dIfAHolds ?? null, hit20d: best?.bucket.hit_20d ?? null, n: best?.bucket.n ?? 0 };
  }
  return { tickerA: tA, tickerB: tB, classA, classB, ratio: NaN, bestSignal: null, bestSignalValue: null, bestBucketLabel: "insufficient overlap (<250 bars)", direction: null, quality: 0, expectedMove20dPct: null, expectedRatio20d: null, expectedAIfBFlat: null, expectedBIfAFlat: null, hit20d: null, n: 0 };
}

/** The tables' base filter (before the text filter and column filters). */
export function scannerRowShown(r: { bestSignal: string | null; n: number }, hideSmall: boolean, minN: number): boolean {
  return hideSmall ? r.bestSignal != null && r.n >= minN : (r.bestSignal == null || r.n >= minN);
}
