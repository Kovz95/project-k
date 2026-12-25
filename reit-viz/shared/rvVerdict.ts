// Relative-value ("premium vs growth") verdict: the peer premium of a valuation metric paired with the peer gap of a
// growth metric, each judged against the band of the other ("premium below what history pays for this growth").
// One implementation for the pages (client/src/lib/rvVerdict.ts, which fetches the two peer-relative series and
// calls this) and the server (POST /api/rv-verdict-batch, which reads them itself). Moved here from the client on
// 2026-12-25, the maths unchanged.
import { isFreshAt } from "./derivedMetrics";

/** A name's series against its peers', day by day: "pct" = (value − peers) ÷ |peers|, "abs" = value − peers.
 *  0 where either side has no value (the callers keep only the days both have one). */
export function computePeerDelta(
  targetSeries: number[],
  groupSeries: number[],
  mode: "pct" | "abs" = "pct"
): number[] {
  if (!targetSeries || !groupSeries) return [];
  const len = Math.min(targetSeries.length, groupSeries.length);
  const result: number[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const t = targetSeries[i];
    const g = groupSeries[i];
    if (t == null || g == null || !Number.isFinite(t) || !Number.isFinite(g)) {
      result[i] = 0;
    } else if (mode === "pct") {
      result[i] = g !== 0 ? (t - g) / Math.abs(g) : 0;
    } else {
      result[i] = t - g;
    }
  }
  return result;
}

/** Largest index i with dates[i] <= time (date part only), or -1. `dates` is the ascending global date axis. */
export function dateIndexAtOrBefore(dates: readonly string[], time: string): number {
  const t = time.slice(0, 10);
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** True when a value stamped `time` is still current at `asOf` (default: the last global date). Fails open when
 *  the axis is unavailable. */
export function isFreshTime(metric: string, time: string, dates: readonly string[], asOf?: string): boolean {
  if (!dates.length) return true;
  const target = asOf ? dateIndexAtOrBefore(dates, asOf) : dates.length - 1;
  const idx = dateIndexAtOrBefore(dates, time);
  if (target < 0 || idx < 0) return true;
  return isFreshAt(metric, idx, target);
}

/** A valuation metric where a HIGHER reading is cheaper, by its name: a yield, a cap rate, or a fundamental over
 *  price or EV (FCF/P, FCF/EV). Everything else is a multiple: lower is cheaper. (valuationRerate's inference; its
 *  curated list agrees with it.) */
export function isInverseValuation(key: string): boolean {
  const k = key.toLowerCase();
  return /yield/.test(k) || /cap\s*rate/.test(k) || /^\s*fcf\s*\//.test(k) || /\/\s*ev\b/.test(k);
}

/** Premium leg of the verdict: +1 cheap-for-growth, −1 rich-for-growth.
 *  The premium is today's peer premium vs the premiums history paid at this
 *  growth gap (percentile in that conditional sample). For a multiple a LOW
 *  premium is cheap; for a yield a HIGH premium (more yield than peers) is. */
export function premiumScore(pctile: number, highIsCheap = false): -1 | 0 | 1 {
  const lowCheap: -1 | 0 | 1 = pctile <= 25 ? 1 : pctile >= 75 ? -1 : 0;
  return highIsCheap ? ((-lowCheap) as -1 | 0 | 1) : lowCheap;
}

/** Growth leg: +1 growth above what history pairs with this premium. */
export function growthScore(pctile: number): -1 | 0 | 1 {
  return pctile >= 75 ? 1 : pctile <= 25 ? -1 : 0;
}

/** Label + plain-words rationale from the two legs. */
export function pdVerdict(hP: number, hG: number, highIsCheap = false): { label: string; rationale: string } {
  const prem = highIsCheap ? "yield premium" : "premium";
  const cheapSide = highIsCheap ? "above" : "below";
  const richSide = highIsCheap ? "below" : "above";
  if (hP === 1 && hG === 1) return { label: "Attractive", rationale: `${prem} ${cheapSide} fair-for-growth & growth above fair-for-premium` };
  if (hP === -1 && hG === -1) return { label: "Expensive", rationale: `${prem} ${richSide} fair-for-growth & growth below fair-for-premium` };
  if (hP === 1 && hG >= 0) return { label: "Attractive", rationale: `${prem} ${cheapSide} what history pays for this growth` };
  if (hP === -1 && hG <= 0) return { label: "Expensive", rationale: `${prem} ${richSide} what history pays for this growth` };
  if (hG === 1 && hP >= 0) return { label: "Attractive", rationale: "growth above what history accompanies this premium" };
  if (hG === -1 && hP <= 0) return { label: "Expensive", rationale: "growth below what history accompanies this premium" };
  if (hP === 1 && hG === -1) return { label: "Neutral", rationale: "cheap-for-growth but growth lagging — mixed" };
  if (hP === -1 && hG === 1) return { label: "Neutral", rationale: "rich-for-growth but growth ripping — mixed" };
  return { label: "Neutral", rationale: "within historical range" };
}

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

export function computePairDelta(premiumSeries: any[], growthSeries: any[], sigmaFactor = 0.2, opts: { highIsCheap?: boolean } = {}): RvPairDeltaResult {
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

  const hic = !!opts.highIsCheap;
  const hP = premGivenGrowth ? premiumScore(premGivenGrowth.todayPctile, hic) : 0;
  const hG = growthGivenPrem ? growthScore(growthGivenPrem.todayPctile) : 0;
  const score = hP + hG;
  const { label, rationale } = pdVerdict(hP, hG, hic);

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

export const nullRvRow = (ticker: string, rationale: string): RvVerdictRow => ({
  ticker, label: "—", premPctile: null, growthPctile: null, premGap: null, impliedPrem: null, lastP: null, lastG: null, rationale, n: 0,
});

/** What /api/peer-relative answers for one metric: the name's series, its peers' and the dates they are on. */
export interface PeerRelativeSeries { targetSeries: (number | null)[]; groupSeries: (number | null)[]; dates?: string[] }

/** The verdict for one name from its two peer-relative series (valuation, growth). `growthMult` puts the growth
 *  metric in percent (100 for one stored as a decimal); `highIsCheap` is the valuation metric's cheap side. */
export function rvVerdictRow(
  ticker: string,
  valData: PeerRelativeSeries,
  growthData: PeerRelativeSeries,
  o: { valuationMetric: string; growthMetric: string; sigmaFactor: number; growthMult: number; highIsCheap: boolean; asOf?: string },
): RvVerdictRow {
  const dates0: string[] = valData.dates ?? growthData.dates ?? [];
  // As-of replay: the verdict is judged on that day's last joint print.
  const dates = o.asOf ? dates0.filter((d) => d <= o.asOf!) : dates0;
  const gMult = o.growthMult;
  const valDeltaArr = computePeerDelta(valData.targetSeries as number[], valData.groupSeries as number[], "pct");
  const growthDeltaArr = computePeerDelta(
    growthData.targetSeries.map((v) => (v == null ? v : v * gMult)) as number[],
    growthData.groupSeries.map((v) => (v == null ? v : v * gMult)) as number[],
    "abs",
  );
  const toPoints = (arr: number[], scale: number, src: PeerRelativeSeries) =>
    arr
      .map((v, i) => ({ time: dates[i], value: v * scale, ok: src.targetSeries?.[i] != null && src.groupSeries?.[i] != null }))
      .filter((pt) => pt.ok && pt.time && Number.isFinite(pt.value) && (!o.asOf || pt.time <= o.asOf))
      .map(({ time, value }) => ({ time, value }));
  const premPts = toPoints(valDeltaArr, 100, valData);
  const growthPts = toPoints(growthDeltaArr, 1, growthData);
  // The verdict judges TODAY's premium/growth — a side whose last joint print
  // is stale (shared freshness rule) has no current reading.
  const stale = (pts: { time: string }[], m: string) => pts.length > 0 && !isFreshTime(m, pts[pts.length - 1].time, dates);
  if (stale(premPts, o.valuationMetric) || stale(growthPts, o.growthMetric)) return nullRvRow(ticker, "no current print (stale series)");
  const r = computePairDelta(premPts, growthPts, o.sigmaFactor, { highIsCheap: o.highIsCheap });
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
