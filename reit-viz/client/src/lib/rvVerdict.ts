// Relative-value ("premium vs growth") verdict math, shared by the P/D
// Screener (hub section) and the Stock Screener RV filter. The peer-relative
// premium series (fraction of the peer median) is paired with the peer-relative
// growth gap (pp) and each side is judged against the conditional band of the
// other: "premium below what history pays for this growth" etc.
//
// Extracted verbatim from PremiumDiscountScreener.tsx on 2026-09-28 so the Stock
// Screener can compute the same verdicts client-side (`/api/rv-verdict-batch`
// is a server stub that returns []).
import { fetchPeerRelative } from "@/lib/fetchPeerRelative";
import { fetchGlobalDatesList } from "@/lib/fetchGlobalDatesList";
import { computePeerDelta } from "@/lib/computePeerDelta";
import { metricMultiplier } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";

export interface RvBandResult {
  n: number;
  median: number;
  p25: number;
  p75: number;
  bandLo: number;
  bandHi: number;
  todayPctile: number;
}

export interface RvPairDeltaResult {
  premGivenGrowth: RvBandResult | null;
  growthGivenPrem: RvBandResult | null;
  impliedPrem: number;
  premGap: number;
  impliedGrowth: number;
  growthGap: number;
  label: string;
  score: number;
  rationale: string;
  lastP: number;
  lastG: number;
}

export const NULL_RESULT: RvPairDeltaResult = {
  premGivenGrowth: null,
  growthGivenPrem: null,
  impliedPrem: NaN,
  premGap: NaN,
  impliedGrowth: NaN,
  growthGap: NaN,
  label: "—",
  score: 0,
  rationale: "insufficient history",
  lastP: NaN,
  lastG: NaN,
};

export interface PairPoint { p: number; g: number; }

type BandResult = RvBandResult;

export function computePairDelta(premiumSeries: any[], growthSeries: any[], sigmaFactor = 0.2): RvPairDeltaResult {
  if (premiumSeries.length < 60 || growthSeries.length < 60) return NULL_RESULT;
  const lastP = premiumSeries[premiumSeries.length - 1]?.value;
  const lastG = growthSeries[growthSeries.length - 1]?.value;
  if (!Number.isFinite(lastP) || !Number.isFinite(lastG)) return NULL_RESULT;
  const gMap = new Map<string, number>();
  for (const pt of growthSeries) gMap.set(pt.time, pt.value);
  const pairs: PairPoint[] = [];
  for (const pt of premiumSeries) {
    const g = gMap.get(pt.time);
    if (g !== undefined && Number.isFinite(pt.value) && Number.isFinite(g)) {
      pairs.push({ p: pt.value, g });
    }
  }
  if (pairs.length < 60) return NULL_RESULT;
  const meanP = pairs.reduce((s, pt) => s + pt.p, 0) / pairs.length;
  const meanG = pairs.reduce((s, pt) => s + pt.g, 0) / pairs.length;
  const stdP = Math.sqrt(pairs.reduce((s, pt) => s + (pt.p - meanP) ** 2, 0) / pairs.length);
  const stdG = Math.sqrt(pairs.reduce((s, pt) => s + (pt.g - meanG) ** 2, 0) / pairs.length);
  if (stdP === 0 || stdG === 0) return NULL_RESULT;

  function getBand(axis: "p" | "g", center: number, std: number, sigmaF: number, minPts: number, today: number): BandResult | null {
    let sigma = sigmaF;
    let pts: number[] = [];
    for (let iter = 0; iter < 5; iter++) {
      const bandwidth = sigma * std;
      const lo = center - bandwidth;
      const hi = center + bandwidth;
      pts = [];
      for (const pt of pairs) {
        const x = axis === "p" ? pt.g : pt.p;
        if (x >= lo && x <= hi) pts.push(axis === "p" ? pt.p : pt.g);
      }
      if (pts.length >= minPts) break;
      sigma *= 1.4;
    }
    if (pts.length < minPts) return null;
    pts.sort((a, b) => a - b);
    const quantile = (q: number) => {
      const idx = Math.min(pts.length - 1, Math.max(0, Math.floor(q * (pts.length - 1))));
      return pts[idx];
    };
    let countBelow = 0;
    for (const v of pts) { if (v < today) countBelow++; else break; }
    const todayPctile = pts.length > 1 ? (countBelow / (pts.length - 1)) * 100 : 50;
    const bandwidth = sigma * std;
    return {
      n: pts.length,
      median: quantile(0.5),
      p25: quantile(0.25),
      p75: quantile(0.75),
      bandLo: center - bandwidth,
      bandHi: center + bandwidth,
      todayPctile,
    };
  }

  const premGivenGrowth = getBand("p", lastG, stdG, sigmaFactor, 20, lastP);
  const growthGivenPrem = getBand("g", lastP, stdP, sigmaFactor, 20, lastG);
  const impliedPrem = premGivenGrowth ? premGivenGrowth.median : NaN;
  const premGap = Number.isFinite(impliedPrem) ? lastP - impliedPrem : NaN;
  const impliedGrowth = growthGivenPrem ? growthGivenPrem.median : NaN;
  const growthGap = Number.isFinite(impliedGrowth) ? lastG - impliedGrowth : NaN;

  let hP = 0, hG = 0;
  if (premGivenGrowth) { const r = premGivenGrowth.todayPctile; hP = r <= 25 ? 1 : r >= 75 ? -1 : 0; }
  if (growthGivenPrem) { const r = growthGivenPrem.todayPctile; hG = r >= 75 ? 1 : r <= 25 ? -1 : 0; }
  const score = hP + hG;
  let label = "Neutral", rationale = "";
  if (hP === 1 && hG === 1) { label = "Attractive"; rationale = "premium below fair-for-growth & growth above fair-for-premium"; }
  else if (hP === -1 && hG === -1) { label = "Expensive"; rationale = "premium above fair-for-growth & growth below fair-for-premium"; }
  else if (hP === 1 && hG >= 0) { label = "Attractive"; rationale = "premium below what history pays for this growth"; }
  else if (hP === -1 && hG <= 0) { label = "Expensive"; rationale = "premium above what history pays for this growth"; }
  else if (hG === 1 && hP >= 0) { label = "Attractive"; rationale = "growth above what history accompanies this premium"; }
  else if (hG === -1 && hP <= 0) { label = "Expensive"; rationale = "growth below what history accompanies this premium"; }
  else if (hP === 1 && hG === -1) { label = "Neutral"; rationale = "cheap-for-growth but growth lagging — mixed"; }
  else if (hP === -1 && hG === 1) { label = "Neutral"; rationale = "rich-for-growth but growth ripping — mixed"; }
  else { label = "Neutral"; rationale = "within historical range"; }

  return { premGivenGrowth, growthGivenPrem, impliedPrem, premGap, impliedGrowth, growthGap, label, score, rationale, lastP, lastG };
}


export interface RvVerdictRow {
  ticker: string;
  label: string;
  premPctile: number | null;
  growthPctile: number | null;
  premGap: number | null;
  impliedPrem: number | null;
  lastP: number | null;
  lastG: number | null;
  rationale: string;
  n: number;
}

/**
 * Compute the RV verdict for one ticker exactly the way the P/D Screener does:
 * two peer-relative fetches (valuation + growth), peer deltas, then the
 * conditional-band verdict. `peerClass` is the ticker's value on `dimension`.
 */
export async function computeRvVerdict(
  ticker: string,
  dimension: string,
  peerClass: string,
  valuationMetric: string,
  growthMetric: string,
  sigmaFactor: number,
  asOf?: string,
): Promise<RvVerdictRow> {
  const nullRow = (rationale: string): RvVerdictRow => ({
    ticker, label: "—", premPctile: null, growthPctile: null, premGap: null, impliedPrem: null, lastP: null, lastG: null, rationale, n: 0,
  });
  if (!peerClass) return nullRow(`no ${dimension} classification`);
  const [valData, growthData] = await Promise.all([
    fetchPeerRelative(ticker, dimension, peerClass, valuationMetric, "median", undefined, fetchGlobalDatesList),
    fetchPeerRelative(ticker, dimension, peerClass, growthMetric, "median", undefined, fetchGlobalDatesList),
  ]);
  const dates0: string[] = (valData as any).dates ?? (growthData as any).dates ?? [];
  // As-of replay: the verdict is judged on that day's last joint print.
  const dates = asOf ? dates0.filter((d) => d <= asOf) : dates0;
  const gMult = metricMultiplier(growthMetric);
  const valDeltaArr = computePeerDelta(valData.targetSeries, valData.groupSeries, "pct");
  const growthDeltaArr = computePeerDelta(
    growthData.targetSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
    growthData.groupSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
    "abs",
  );
  const toPoints = (arr: number[], scale: number, src: { targetSeries: any[]; groupSeries: any[] }) =>
    arr
      .map((v, i) => ({ time: dates[i], value: v * scale, ok: src.targetSeries?.[i] != null && src.groupSeries?.[i] != null }))
      .filter((pt) => pt.ok && pt.time && Number.isFinite(pt.value) && (!asOf || pt.time <= asOf))
      .map(({ time, value }) => ({ time, value }));
  const premPts = toPoints(valDeltaArr, 100, valData);
  const growthPts = toPoints(growthDeltaArr, 1, growthData);
  // The verdict judges TODAY's premium/growth — a side whose last joint print
  // is stale (shared freshness rule) has no current reading.
  const stale = (pts: { time: string }[], m: string) => pts.length > 0 && !isFreshTime(m, pts[pts.length - 1].time, dates);
  if (stale(premPts, valuationMetric) || stale(growthPts, growthMetric)) return nullRow("no current print (stale series)");
  const r = computePairDelta(premPts, growthPts, sigmaFactor);
  const fin = (v: number) => (Number.isFinite(v) ? v : null);
  return {
    ticker,
    label: r.label,
    premPctile: r.premGivenGrowth?.todayPctile ?? null,
    growthPctile: r.growthGivenPrem?.todayPctile ?? null,
    premGap: fin(r.premGap),
    impliedPrem: fin(r.impliedPrem),
    lastP: fin(r.lastP),
    lastG: fin(r.lastG),
    rationale: r.rationale,
    n: Math.min(r.premGivenGrowth?.n ?? 0, r.growthGivenPrem?.n ?? 0),
  };
}

/** Batch helper with bounded concurrency; failures become "—" rows. */
export async function computeRvVerdictBatch(
  rows: Array<{ ticker: string; peerClass: string }>,
  dimension: string,
  valuationMetric: string,
  growthMetric: string,
  sigmaFactor: number,
  opts: { concurrency?: number; onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean; asOf?: string } = {},
): Promise<RvVerdictRow[]> {
  const out: RvVerdictRow[] = new Array(rows.length);
  const conc = Math.max(1, opts.concurrency ?? 4);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < rows.length) {
      if (opts.isCancelled?.()) return;
      const i = next++;
      const { ticker, peerClass } = rows[i];
      try {
        out[i] = await computeRvVerdict(ticker, dimension, peerClass, valuationMetric, growthMetric, sigmaFactor, opts.asOf);
      } catch (err: any) {
        out[i] = { ticker, label: "—", premPctile: null, growthPctile: null, premGap: null, impliedPrem: null, lastP: null, lastG: null, rationale: err?.message ? `error: ${err.message}` : "computation failed", n: 0 };
      }
      done++; opts.onProgress?.(done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(conc, rows.length) }, worker));
  return out.filter(Boolean);
}
