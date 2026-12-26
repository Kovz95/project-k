// Pairs › Compare's readings, moved as they stood from pages/Pairs (and components/pairs/PairReturnDist), which call
// them, so the connector's runs (server/alerts/pageRuns.ts, research-pair-detail and research-pair-signals) read a
// pair by the page's own code: the legs (a leg off the workbook compares close; a list's leg is its series for that
// leg's metric), the stats strip, the rolling-β spread, the % Residence panel, the OLS fit of the legs' returns,
// the Return Distribution tile, the Signal Analyzer, and the valuation lenses' Ratio Attribution and Premium vs Growth.
import { getPairsData, getMetricSeries, type PairsData } from "@/lib/dataService";
import { getBasketMetricSeries } from "@/lib/basketMetricSeries";
import { isBasketTicker, extractBasketId } from "@/lib/basketUtils";
import type { Basket } from "@/lib/useBaskets";
import { alignSeries, computeRollingBetaAdjSpread } from "@/lib/pairMath";
import { analyzePairSignals } from "@/lib/pairSignalAnalyzer";
import { loadBasisAlignedAny, buildRollingPath } from "@/lib/attribution";
import { computePremiumDiff } from "@/lib/premiumDiscount";
import { computeReturnDist } from "@/lib/distStats";
import { staleSince } from "@/lib/freshness";
import { maxStaleLag } from "@shared/derivedMetrics";
import { BARS_PER_YEAR, resampleSeries, type BarMode } from "@shared/barMode";
import { RETURN_DIST_WINDOWS as WINDOWS, type ResidenceBasis } from "@/lib/pairsDefaults";

export interface DataPoint { time: string; value: number }

/** A leg the workbook doesn't hold has price and volume only, so the pair compares close, and the valuation panels
 *  have nothing to read. */
export function isPriceOnlyLeg(tickers: { ticker: string }[] | undefined, t: string): boolean {
  return !!tickers && !!t && !isBasketTicker(t) && !tickers.some((m) => m.ticker === t.toUpperCase());
}

export interface PairsFetch {
  baskets: Basket[];
  tickerA: string; tickerB: string;
  /** The metrics after the price-only rule (close when a leg is off the workbook). */
  effMetricA: string; effMetricB: string;
  zWindow: number; betaLookback: number; spreadZWindow: number; olsResidWindow: number;
}

/** The pair's series on `mode` bars. A list's leg ("BASKET:<id>") resolves to the list's series for THAT leg's
 *  metric (lib/basketMetricSeries). */
export async function fetchPairsFor({ baskets, tickerA, tickerB, effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow }: PairsFetch, mode: BarMode): Promise<PairsData> {
  const resolveLeg = async (tk: string, metric: string) => {
    if (!isBasketTicker(tk)) return null;
    const id = extractBasketId(tk);
    const b = baskets.find((x) => x.id === id);
    if (!b) throw new Error(`Basket not found for ${tk} — it may have been deleted.`);
    if (b.tickers.length === 0) throw new Error(`Basket "${b.name}" is empty.`);
    const series = await getBasketMetricSeries(b, metric);
    if (series.length === 0) throw new Error(`No ${metric} data for basket "${b.name}".`);
    return { dates: series.map((p) => p.time), values: series.map((p) => p.value) };
  };
  const [ovA, ovB] = await Promise.all([resolveLeg(tickerA, effMetricA), resolveLeg(tickerB, effMetricB)]);
  return getPairsData(tickerA, tickerB, effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, { a: ovA, b: ovB }, null, mode);
}

/** When the pair's last joint print is stale (the stricter of the two legs' windows), its date; else null. */
export function pairDataEndsOf(pairsData: PairsData | undefined, metricA: string, metricB: string, freshAxis: string[]): string | null {
  const m = maxStaleLag(metricA) <= maxStaleLag(metricB) ? metricA : metricB;
  return staleSince(pairsData?.ratio, m, freshAxis);
}

/** The stats strip: the newest readings (none when the data has ended), the ratio's mean, σ, low and high, and the
 *  cointegration test. */
export function pairStatsOf(pairsData: PairsData | undefined, pairDataEnds: string | null) {
  if (!pairsData) return null;
  const { ratio, logRatio, zScore, spreadZ, olsResidZ, correlation, percentileRank } = pairsData;
  if (ratio.length === 0) return null;

  const lastRatio = ratio[ratio.length - 1]?.value;
  const lastLogRatio = logRatio[logRatio.length - 1]?.value;
  const lastZScore = zScore[zScore.length - 1]?.value;
  const lastSpreadZ = spreadZ.length > 0 ? spreadZ[spreadZ.length - 1]?.value : undefined;
  const lastOlsResidZ = olsResidZ.length > 0 ? olsResidZ[olsResidZ.length - 1]?.value : undefined;
  const lastCorr = correlation[correlation.length - 1]?.value;
  const lastPctRank = percentileRank.length > 0 ? percentileRank[percentileRank.length - 1]?.value : undefined;

  const ratioVals = ratio.map((d) => d.value);
  const ratioMean = ratioVals.reduce((s, v) => s + v, 0) / ratioVals.length;
  const ratioStd = Math.sqrt(
    ratioVals.reduce((s, v) => s + (v - ratioMean) ** 2, 0) / ratioVals.length
  );
  const ratioMin = Math.min(...ratioVals);
  const ratioMax = Math.max(...ratioVals);

  const lastBeta = pairsData.rollingBeta.length > 0 ? pairsData.rollingBeta[pairsData.rollingBeta.length - 1]?.value : undefined;
  const lastR2 = pairsData.rollingR2.length > 0 ? pairsData.rollingR2[pairsData.rollingR2.length - 1]?.value : undefined;

  if (pairDataEnds) {
    return {
      lastRatio: undefined, lastLogRatio: undefined, lastZScore: undefined, lastSpreadZ: undefined,
      lastOlsResidZ: undefined, lastCorr: undefined, lastBeta: undefined, lastR2: undefined, lastPctRank: undefined,
      ratioMean, ratioStd, ratioMin, ratioMax,
      dataPoints: ratio.length,
      cointStats: pairsData.cointStats,
    };
  }
  return {
    lastRatio, lastLogRatio, lastZScore, lastSpreadZ, lastOlsResidZ, lastCorr,
    lastBeta, lastR2, lastPctRank,
    ratioMean, ratioStd, ratioMin, ratioMax,
    dataPoints: ratio.length,
    cointStats: pairsData.cointStats,
  };
}

/** The Beta-Adjusted Spread on a rolling β (out of sample) over `betaLookback` bars. */
export function rollingBetaAdjSpreadOf(pairsData: PairsData | undefined, betaLookback: number): DataPoint[] {
  if (!pairsData?.priceA?.length || !pairsData?.priceB?.length) return [] as DataPoint[];
  try { return computeRollingBetaAdjSpread(alignSeries(pairsData.priceA as any, pairsData.priceB as any), betaLookback) as DataPoint[]; } catch { return [] as DataPoint[]; }
}

// ── % Residence ──
export interface ResBand {
  label: string;
  lo: number; // inclusive
  hi: number; // exclusive (use Infinity for the top band)
  color: string;
}

// Z-score bands: both tails are "stretched" (reversion setups); centre is calm.
export const Z_RES_BANDS: ResBand[] = [
  { label: "≤ −2σ", lo: -Infinity, hi: -2, color: "#0ea5e9" },
  { label: "−2 to −1σ", lo: -2, hi: -1, color: "#38bdf8" },
  { label: "−1 to 0σ", lo: -1, hi: 0, color: "#475569" },
  { label: "0 to +1σ", lo: 0, hi: 1, color: "#475569" },
  { label: "+1 to +2σ", lo: 1, hi: 2, color: "#fb7185" },
  { label: "≥ +2σ", lo: 2, hi: Infinity, color: "#f43f5e" },
];

// Percentile bands mirror the app-wide Residence tab (richness 0–100).
export const PCT_RES_BANDS: ResBand[] = [
  { label: "0–10", lo: -Infinity, hi: 10, color: "#0ea5e9" },
  { label: "10–25", lo: 10, hi: 25, color: "#38bdf8" },
  { label: "25–50", lo: 25, hi: 50, color: "#475569" },
  { label: "50–75", lo: 50, hi: 75, color: "#475569" },
  { label: "75–90", lo: 75, hi: 90, color: "#fb7185" },
  { label: "90–100", lo: 90, hi: Infinity, color: "#f43f5e" },
];

function resMedian(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Count + median duration (trading days) of consecutive runs where pred holds.
function resExcursions(values: number[], pred: (v: number) => boolean) {
  const durations: number[] = [];
  let run = 0;
  for (const v of values) {
    if (Number.isFinite(v) && pred(v)) run++;
    else if (run > 0) { durations.push(run); run = 0; }
  }
  if (run > 0) durations.push(run);
  return { count: durations.length, medDur: resMedian(durations) };
}

export function bandIndexOf(v: number, bands: ResBand[]): number {
  for (let i = 0; i < bands.length; i++) {
    if (v >= bands[i].lo && v < bands[i].hi) return i;
  }
  return -1;
}

/** How much of its history the pair's z (or percentile rank) spent in each band, its tails' runs and where it is now. */
export function pairResidence(basis: ResidenceBasis, zScore: DataPoint[], percentileRank: DataPoint[]) {
  const bands = basis === "zscore" ? Z_RES_BANDS : PCT_RES_BANDS;
  const src = basis === "zscore" ? zScore : percentileRank;
  const values = src.map((d) => d.value).filter((v) => Number.isFinite(v));
  const n = values.length;
  if (n === 0) return null;

  const counts = new Array(bands.length).fill(0);
  for (const v of values) {
    const bi = bandIndexOf(v, bands);
    if (bi >= 0) counts[bi]++;
  }
  const pct = counts.map((c) => (c / n) * 100);

  // Tail dwell: extreme low band (index 0) and extreme high band (last).
  const lowBand = bands[0];
  const highBand = bands[bands.length - 1];
  const lowEx = resExcursions(values, (v) => v >= lowBand.lo && v < lowBand.hi);
  const highEx = resExcursions(values, (v) => v >= highBand.lo && v < highBand.hi);

  const current = values[values.length - 1];
  const currentIdx = bandIndexOf(current, bands);

  return { bands, counts, pct, n, current, currentIdx, lowEx, highEx };
}

/** The OLS fit of A's log returns on B's (retA = alpha + beta × retB), over the bars both priced above 0. */
export function olsReturnFit(priceA: DataPoint[], priceB: DataPoint[]) {
  if (priceA.length < 3 || priceB.length < 3) return null;
  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < priceA.length; i++) {
    if (priceA[i].value > 0 && priceA[i - 1].value > 0 &&
        priceB[i].value > 0 && priceB[i - 1].value > 0) {
      retA.push(Math.log(priceA[i].value / priceA[i - 1].value));
      retB.push(Math.log(priceB[i].value / priceB[i - 1].value));
    }
  }
  if (retA.length < 10) return null;
  // OLS: retA = alpha + beta * retB
  const n = retA.length;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) {
    sx += retB[i]; sy += retA[i];
    sxy += retB[i] * retA[i]; sxx += retB[i] * retB[i];
  }
  const mx = sx / n;
  const my = sy / n;
  const ssxx = sxx - n * mx * mx;
  const ssxy = sxy - n * mx * my;
  const beta = ssxx === 0 ? 0 : ssxy / ssxx;
  const alpha = my - beta * mx;
  // R²
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = alpha + beta * retB[i];
    ssRes += (retA[i] - pred) ** 2;
    ssTot += (retA[i] - my) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  return { retA, retB, alpha, beta, r2, n };
}

/** The Return Distribution tile: the ratio's log returns on `bars` bars over a lookback (`win`, RETURN_DIST_WINDOWS),
 *  as a histogram of `bins` with its tail statistics. `ratio` is the DAILY joint rows. */
export function pairReturnDist(ratio: DataPoint[], win: string, bins: number, bars: BarMode, tickerA: string, tickerB: string) {
  const years = WINDOWS.find((w) => w.key === win)?.years ?? null;
  let pts = ratio.filter((p) => Number.isFinite(p.value));
  if (years && pts.length) {
    const last = new Date(`${pts[pts.length - 1].time.slice(0, 10)}T00:00:00Z`);
    last.setUTCFullYear(last.getUTCFullYear() - years);
    const cut = last.toISOString().slice(0, 10);
    // Keep the close at the cut too, so the first return spans it.
    const i0 = pts.findIndex((p) => p.time >= cut);
    pts = pts.slice(Math.max(0, i0 - 1));
  }
  const rs = resampleSeries(pts.map((p) => p.time), pts.map((p) => p.value), bars);
  const vals = rs.values.filter((v): v is number => v != null && Number.isFinite(v));
  return computeReturnDist(`${tickerA}/${tickerB}`, vals, bins, 1, BARS_PER_YEAR[bars]);
}

/** The Signal Analyzer: the pair's signals now, their buckets' forward returns and the best signal (200 joint days at
 *  least; null otherwise or when the analysis fails). */
export function pairSignalAnalysis(priceA: DataPoint[], priceB: DataPoint[], tickerA: string, tickerB: string) {
  if (!priceA || !priceB || priceA.length < 200 || priceB.length < 200) return null;
  try {
    return analyzePairSignals(priceA, priceB, tickerA, tickerB);
  } catch (err) {
    console.warn("[PairSignalAnalyzer]", err);
    return null;
  }
}

/** Ratio Attribution: the ratio's trailing-1Y Δln split into the multiple's and the estimates' (lib/attribution, the
 *  auto basis, FY2). */
export async function pairAttribution(tickerA: string, tickerB: string, baskets: Basket[]) {
  const res = await loadBasisAlignedAny(`${tickerA}/${tickerB}`, "auto", "FY2", undefined, (id) => baskets.find((b) => b.id === id) as any);
  if (!res) return null;
  const path = buildRollingPath(res.aligned, 0, 252);
  return {
    basis: res.basis,
    mult: path.map((p) => ({ time: p.date, value: p.mult })),
    est: path.map((p) => ({ time: p.date, value: p.est })),
  };
}

/** Premium vs Growth: A's premium to B on the valuation metric (%) and the growth differential (pp). */
export async function pairPremiumGrowth(tickerA: string, tickerB: string, baskets: Basket[], pgValMetric: string, pgGrowthMetric: string) {
  const leg = async (t: string, m: string): Promise<{ time: string; value: number }[]> => {
    if (isBasketTicker(t)) {
      const b = baskets.find((x) => x.id === extractBasketId(t));
      return b ? getBasketMetricSeries(b, m).catch(() => []) : [];
    }
    return getMetricSeries(t, m, { slim: true }).catch(() => []);
  };
  const [aVal, bVal, aG, bG] = await Promise.all([leg(tickerA, pgValMetric), leg(tickerB, pgValMetric), leg(tickerA, pgGrowthMetric), leg(tickerB, pgGrowthMetric)]);
  const finite = (xs: any[]) => (xs as { time: string; value: number }[]).filter((p) => p && Number.isFinite(p.value));
  return {
    premium: finite(computePremiumDiff(aVal, bVal, "pct") as any[]),
    growth: finite(computePremiumDiff(aG, bG, "abs") as any[]),
  };
}
