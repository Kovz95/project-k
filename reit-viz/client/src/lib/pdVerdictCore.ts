// The Premium / Discount lens's relative-value verdict and its walk-forward track record
// (components/valuation/PremiumDiscountLens.tsx). The verdict: today's premium judged against the premiums history
// paid for a growth gap like today's, and today's growth gap against the gaps history had at a premium like today's;
// the track record: that verdict recomputed every 5 trading days from the data before each day only, against the
// subject's 252-day return less the comparison's after it. Moved out of the lens's memos as they stood, so the
// connector's run (server/alerts/pageRuns.ts) reads the lens's own numbers.
import { valuationHighIsCheap, premiumScore, growthScore, pdVerdict } from "@/lib/rvVerdict";
import { PD_ALL_REITS_KEY } from "@/lib/pdDefaults";

/** The two series' last values, which the verdict judges (the lens's summary stats). */
export function pdLastValues(premiumSeries: any[], growthSeries: any[]): { lastP: number; lastG: number } {
  const lastP = premiumSeries.length ? premiumSeries[premiumSeries.length - 1].value : NaN;
  const lastG = growthSeries.length ? growthSeries[growthSeries.length - 1].value : NaN;
  return { lastP, lastG };
}

/** A group side's name: a basket's, the All REITs option's, or the classification value. */
export function pdGroupLabel(kind: "classification" | "basket", basket: { name: string } | null | undefined, value: string): string {
  return kind === "basket" ? (basket ? basket.name : "—") : (value === PD_ALL_REITS_KEY ? "All REITs" : value || "—");
}

/** What the subject is compared with, as the lens and the Workbench's backtest modal name it. */
export function pdComparisonLabel(compareMode: string, peerLabel: string, peerTicker: string, basketLabel: string, groupALabel: string, groupBLabel: string): string {
  return compareMode === "peer" ? `peer median · ${peerLabel || "—"}` : compareMode === "ticker" ? `vs ${peerTicker || "—"}` : compareMode === "basket" ? `basket ${basketLabel}` : `${groupALabel} vs ${groupBLabel}`;
}

/** Today's verdict from the premium and growth-gap series (`summaryStats`: their last values, as the lens reads them). */
export function pdVerdictAnalysis(premiumSeries: any[], growthSeries: any[], summaryStats: { lastP: number; lastG: number }, rvBand: number, valMetric: string) {
  const empty = {
    premGivenGrowth: null, growthGivenPrem: null, impliedPrem: NaN, premGap: NaN,
    impliedGrowth: NaN, growthGap: NaN, label: "—", score: 0, rationale: "insufficient history",
  };
  if (premiumSeries.length < 60 || growthSeries.length < 60) return empty;
  const { lastP, lastG } = summaryStats;
  if (!Number.isFinite(lastP) || !Number.isFinite(lastG)) return empty;
  const gMap = new Map<string, number>();
  for (const pt of growthSeries) gMap.set(pt.time, pt.value);
  const pairs: Array<{ p: number; g: number }> = [];
  for (const pt of premiumSeries) {
    const gv = gMap.get(pt.time);
    if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) pairs.push({ p: pt.value, g: gv });
  }
  if (pairs.length < 60) return empty;
  const meanP = pairs.reduce((s, v) => s + v.p, 0) / pairs.length;
  const meanG = pairs.reduce((s, v) => s + v.g, 0) / pairs.length;
  const stdP = Math.sqrt(pairs.reduce((s, v) => s + (v.p - meanP) ** 2, 0) / pairs.length);
  const stdG = Math.sqrt(pairs.reduce((s, v) => s + (v.g - meanG) ** 2, 0) / pairs.length);
  if (stdP === 0 || stdG === 0) return empty;

  function conditionalSample(
    axis: "p" | "g", condValue: number, condStd: number, bandMult: number, minN: number, targetVal: number
  ) {
    const lo = condValue - bandMult * condStd;
    const hi = condValue + bandMult * condStd;
    const sample: number[] = [];
    for (const pair of pairs) {
      const cv = axis === "p" ? pair.g : pair.p;
      if (cv >= lo && cv <= hi) sample.push(axis === "p" ? pair.p : pair.g);
    }
    if (sample.length < minN) return null;
    sample.sort((a, b) => a - b);
    const pct = (f: number) => {
      const i = Math.min(sample.length - 1, Math.max(0, Math.floor(f * (sample.length - 1))));
      return sample[i];
    };
    let below = 0;
    for (const v of sample) { if (v < targetVal) below++; else break; }
    const todayPctile = sample.length > 1 ? (below / (sample.length - 1)) * 100 : 50;
    return { n: sample.length, median: pct(0.5), p25: pct(0.25), p75: pct(0.75), bandLo: lo, bandHi: hi, todayPctile };
  }

  const pGivenG = conditionalSample("p", lastG, stdG, rvBand, 20, lastP);
  const gGivenP = conditionalSample("g", lastP, stdP, rvBand, 20, lastG);
  const impliedPrem = pGivenG ? pGivenG.median : NaN;
  const premGap = Number.isFinite(impliedPrem) ? lastP - impliedPrem : NaN;
  const impliedGrowth = gGivenP ? gGivenP.median : NaN;
  const growthGap = Number.isFinite(impliedGrowth) ? lastG - impliedGrowth : NaN;

  const hic = valuationHighIsCheap(valMetric);
  const scoreP = pGivenG ? premiumScore(pGivenG.todayPctile, hic) : 0;
  const scoreG = gGivenP ? growthScore(gGivenP.todayPctile) : 0;
  const score = scoreP + scoreG;
  const { label, rationale } = pdVerdict(scoreP, scoreG, hic);
  return { premGivenGrowth: pGivenG, growthGivenPrem: gGivenP, impliedPrem, premGap, impliedGrowth, growthGap, label, score, rationale };
}

/** The verdict's walk-forward track record, or null without the history for one. */
export function pdTrackRecord(premiumSeries: any[], growthSeries: any[], closesA: any[], closesB: any[], deferredRvBand: number, valMetric: string) {
  const hicBt = valuationHighIsCheap(valMetric);
  if (premiumSeries.length < 120 || growthSeries.length < 120) return null;
  if (closesA.length < 60 || closesB.length < 60) return null;
  const gMap = new Map<string, number>();
  for (const pt of growthSeries) if (Number.isFinite(pt.value)) gMap.set(pt.time, pt.value);
  const times: string[] = [];
  const premArr: number[] = [];
  const growthArr: number[] = [];
  for (const pt of premiumSeries) {
    const gv = gMap.get(pt.time);
    if (gv !== undefined && Number.isFinite(pt.value) && Number.isFinite(gv)) {
      times.push(pt.time); premArr.push(pt.value); growthArr.push(gv);
    }
  }
  const count = times.length;
  if (count < 120) return null;

  // aligned closes for forward returns
  const bMap = new Map<string, number>();
  for (const pt of closesB) if (Number.isFinite(pt.value) && pt.value > 0) bMap.set(pt.time, pt.value);
  const cTimes: string[] = []; const cA: number[] = []; const cB: number[] = [];
  const cIdxByTime = new Map<string, number>();
  for (const pt of closesA) {
    if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
    const bv = bMap.get(pt.time);
    if (bv == null) continue;
    cIdxByTime.set(pt.time, cTimes.length);
    cTimes.push(pt.time); cA.push(pt.value); cB.push(bv);
  }
  if (cTimes.length < 300) return null;

  const HORIZON = 252;
  const STEP = 5;
  const verdictAt = (i: number, sumP: number, sumG: number, sumP2: number, sumG2: number): string | null => {
    const meanP = sumP / i, meanG = sumG / i;
    const stdP = Math.sqrt(Math.max(0, sumP2 / i - meanP * meanP));
    const stdG = Math.sqrt(Math.max(0, sumG2 / i - meanG * meanG));
    if (stdP <= 0 || stdG <= 0) return null;
    const pctile = (condOnGrowth: boolean, condValue: number, condStd: number, targetValue: number): number | null => {
      let mult = deferredRvBand;
      for (let iter = 0; iter < 5; iter++) {
        const lo = condValue - mult * condStd, hi = condValue + mult * condStd;
        let found = 0, below = 0;
        for (let k = 0; k < i; k++) {
          const cv = condOnGrowth ? growthArr[k] : premArr[k];
          if (cv >= lo && cv <= hi) {
            found++;
            const tv = condOnGrowth ? premArr[k] : growthArr[k];
            if (tv < targetValue) below++;
          }
        }
        if (found >= 20) return found > 1 ? (below / (found - 1)) * 100 : 50;
        mult *= 1.4;
      }
      return null;
    };
    const pGivenG = pctile(true, growthArr[i], stdG, premArr[i]);
    const gGivenP = pctile(false, premArr[i], stdP, growthArr[i]);
    const scoreP = pGivenG != null ? premiumScore(pGivenG, hicBt) : 0;
    const scoreG = gGivenP != null ? growthScore(gGivenP) : 0;
    if ((scoreP === 1 && scoreG >= 0) || (scoreG === 1 && scoreP >= 0)) return "Attractive";
    if ((scoreP === -1 && scoreG <= 0) || (scoreG === -1 && scoreP <= 0)) return "Expensive";
    return "Neutral";
  };

  const samples: Record<string, number[]> = { Attractive: [], Neutral: [], Expensive: [] };
  let sumP = 0, sumG = 0, sumP2 = 0, sumG2 = 0;
  for (let i = 0; i < count; i++) {
    if (i >= 60 && i % STEP === 0) {
      const ci = cIdxByTime.get(times[i]);
      if (ci != null && ci + HORIZON < cTimes.length) {
        const label = verdictAt(i, sumP, sumG, sumP2, sumG2);
        if (label) {
          const fwd = (cA[ci + HORIZON] / cA[ci] - cB[ci + HORIZON] / cB[ci]) * 100;
          if (Number.isFinite(fwd)) samples[label].push(fwd);
        }
      }
    }
    sumP += premArr[i]; sumG += growthArr[i];
    sumP2 += premArr[i] * premArr[i]; sumG2 += growthArr[i] * growthArr[i];
  }

  const summarize = (vals: number[], wantPositive: boolean) => {
    if (vals.length < 8) return null;
    const sorted = [...vals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const hits = vals.filter((v) => (wantPositive ? v > 0 : v < 0)).length;
    return { n: vals.length, median, hitRate: (hits / vals.length) * 100 };
  };
  const attractive = summarize(samples.Attractive, true);
  const neutral = summarize(samples.Neutral, true);
  const expensive = summarize(samples.Expensive, false);
  if (!attractive && !neutral && !expensive) return null;
  return { attractive, neutral, expensive, horizonDays: HORIZON, stepDays: STEP };
}
