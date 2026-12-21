// M5 (part b) of docs/metric-expansion-plan.md: Scanner (§3.11) and MA Slope (§3.12) on any metric.
//   • carry-forward onto price dates with no lookahead (lib/metricOnPrice): a print is first usable
//     on the first price date ≥ its own date; truncating the future never changes a past value; a
//     stopped metric is refused; the density gate blocks a quarterly series
//   • Scanner: a planted metric z extreme lands in "z ≤ −2.5" while every forward stat of that bucket
//     comes from a SEPARATE price series; on a yield (high = cheap) "% reverted" counts price rises
//     from high buckets; % from 200d is off for a metric that goes ≤ 0; the replay reads the metric
//   • MA Slope: planted slope turns on a metric are detected near the planted peaks / troughs and the
//     edge, t and per-event forward returns are measured on price
//   • price runs bit-identical to verbatim copies of the pre-M5 code (computeBuckets, analyzeTicker,
//     replayDate, evalConfig); headers / hovers unchanged on price
// Run: npx tsx scripts/test-metric-m5b.ts
import {
  analyzeTicker, computeBuckets, rollingZScore, rollingMean, computeRSI, computePercentile, computeHalfLife,
  signalLabel, signalLabelOn, signalValueFormat, ZSCORE_BINS, DIST200_BINS, RSI_BINS, PCT_BINS, HORIZON_DAYS, Z_WINDOW,
  type SignalType, type BucketRow, type SingleSignalResult,
} from "../client/src/lib/scannerSingle";
import { tradeEdge, edgeEvidence, upShare } from "../client/src/lib/tradeEdge";
import { replayDate, REPLAY_HORIZON, type ReplayDay, type ReplayMode } from "../client/src/lib/scannerReplay";
import { analyzePairSignals } from "../client/src/lib/pairSignalAnalyzer";
import { tradeHitOf, type ScannerPoint } from "../client/src/lib/scannerPairRow";
import { evalConfig, edgeTStat, statsAt, baselineAt, type ConfigEval } from "../client/src/lib/maSlopeSweep";
import { configKey, defaultMaSlopeParams, type MaSlopeParams, type InflectionEvent } from "../client/src/lib/maSlope";
import { computeMaSlopeSeries } from "../client/src/lib/engine/charts";
import { SLOPE_HORIZONS, BARS_PER_YEAR, slopeMetricRefusal, type SlopeSeriesData } from "../client/src/lib/maSlopeData";
import { runEventStudy, type StudyResult, type HorizonStats } from "../client/src/lib/eventStudy";
import { analyzeConditioners } from "../client/src/lib/maSlopeConditioners";
import { msHelp, msHeader, slopeOnText } from "../client/src/lib/maSlopeColumns";
import { alignMetricOnPrice, metricWindowGate, METRIC_MAX_STALE_DAYS } from "../client/src/lib/metricOnPrice";
import { carryForwardOntoDates } from "../shared/metricChange";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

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
const pts = (dates: string[], vals: number[]) => dates.map((time, i) => ({ time, value: vals[i] }));

// ════════════════════════════════════════════════════════════════════════════
// Verbatim copies of the pre-M5 code (git HEAD bbc5bb9), for the price bit-identical checks.
// ════════════════════════════════════════════════════════════════════════════
const MAX_STALE_MS = 7 * 86400000;
type ScanPoint = ScannerPoint;
const OLD = (() => {
// ── verbatim: lib/scannerSingle.ts @ HEAD (computeBuckets, analyzeTicker) ──
function computeBuckets(signal: SignalType, signalValues: (number | null)[], closePrices: number[], bins: [number, number, string][]): BucketRow[] {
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
    const aboveCentreExpectFall: boolean = signal === "rsi14" || signal === "pct" ? midVal > 50 : midVal > 0;
    const row: BucketRow = { signal, label, low, high, n: idxs.length, avg_5d: null, hit_5d: null, avg_10d: null, hit_10d: null, avg_20d: null, hit_20d: null, avg_60d: null, hit_60d: null, quality: 0, priceLevelLow: null, priceLevelHigh: null };
    for (const days of HORIZON_DAYS) {
      const rets: number[] = [];
      for (const idx of idxs) {
        if (idx + days >= n || closePrices[idx] <= 0) continue;
        rets.push((closePrices[idx + days] - closePrices[idx]) / closePrices[idx] * 100);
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

function analyzeTicker(prices: Array<{ time: string; value: number }>, ticker: string): SingleSignalResult | null {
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
  const normalUp = upShare(vals);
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
        rationale: `${signalLabel(sig.signal)} = ${signalValueFormat(sig.signal, sig.value)} sits in the "${b.label}" bucket. Historically, ${ticker} moved ${expectedMove >= 0 ? "+" : ""}${expectedMove.toFixed(2)}% on average over the next 20 trading days (n=${b.n}, ${edgeEvidence(edge)}). ${edge.label}.`,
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

// ── verbatim: lib/scannerReplay.ts @ HEAD (barAt, moveFrom, replayDate) ──
/** Index of the name's last bar on or before `date`, or -1. */
function barAt(p: ScannerPoint[], date: string): number {
  let lo = 0, hi = p.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (p[mid].time <= date) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (at < 0 || Date.parse(date) - Date.parse(p[at].time) > MAX_STALE_MS) return -1;
  return at;
}

function moveFrom(p: ScannerPoint[], i: number): number | null {
  const j = i + REPLAY_HORIZON;
  return j < p.length ? (p[j].value / p[i].value - 1) * 100 : null;
}

/** Every row on one date. The analysis sees bars up to the date and no further. */
function replayDate(mode: ReplayMode, names: string[], series: ScannerPoint[][], date: string): ReplayDay {
  const rows: number[] = [];
  const at = series.map((p) => barAt(p, date));
  const push = (dir: number, f: number, b: any, move: number | null | undefined) =>
    rows.push(dir, f, tradeHitOf(b) ?? NaN, b?.n ?? 0, Math.abs(move ?? 0));
  if (mode === "singles") {
    series.forEach((p, k) => {
      if (at[k] < 0) return;
      const f = moveFrom(p, at[k]);
      if (f == null) return;
      const best = at[k] >= 249 ? analyzeTicker(p.slice(0, at[k] + 1), names[k])?.bestNow : null;
      const dir = best?.direction === "long" ? 1 : best?.direction === "short" ? -1 : 0;
      push(dir, f, best?.bucket, best?.expectedMove20dPct);
    });
  } else {
    for (let a = 0; a < series.length; a++) {
      if (at[a] < 0) continue;
      const fa = moveFrom(series[a], at[a]);
      if (fa == null) continue;
      const cutA = series[a].slice(0, at[a] + 1);
      for (let b = a + 1; b < series.length; b++) {
        if (at[b] < 0) continue;
        const fb = moveFrom(series[b], at[b]);
        if (fb == null) continue;
        const best = analyzePairSignals(cutA, series[b].slice(0, at[b] + 1), names[a], names[b])?.bestNow;
        const dir = best?.direction === "long_ratio" ? 1 : best?.direction === "short_ratio" ? -1 : 0;
        if (dir) push(dir, ((1 + fa / 100) / (1 + fb / 100) - 1) * 100, best!.bucket, best!.expectedMove20dPct);
      }
    }
  }
  return { date, rows: Float32Array.from(rows) };
}

// ── verbatim: lib/maSlopeSweep.ts @ HEAD (sideEdge, evalConfig) ──

const SHRINK_N = 40;
/** Below this many holdout events, "confirmed" is not worth calling. */
const MIN_HOLDOUT_N = 3;

/** Edge on a side at a horizon: event mean − baseline mean for up events,
 *  baseline − event for down (a good down signal predicts underperformance). */
function sideEdge(study: StudyResult, side: "up" | "down", horizonBars: number): { edge: number; stats: HorizonStats | undefined } {
  const stats = statsAt(study, horizonBars);
  const base = baselineAt(study, horizonBars);
  if (!stats || !base || stats.count === 0 || !Number.isFinite(base.mean)) return { edge: NaN, stats };
  return { edge: side === "up" ? stats.mean - base.mean : base.mean - stats.mean, stats };
}

function evalConfig(
  data: SlopeSeriesData,
  params: MaSlopeParams,
  primaryHorizonBars: number,
  minEvents = 10,
  holdoutFrac = 0,
): ConfigEval {
  const series = computeMaSlopeSeries(data.closes, params, { highs: data.highs, lows: data.lows });
  const horizons = SLOPE_HORIZONS[data.freq].map((h) => h.bars);
  const bundle = { dates: data.dailyDates, closes: data.closes as (number | null)[] };

  const hitsOf = (kind: "slope" | "curvature", direction: "up" | "down") =>
    series.events
      .filter((e) => e.kind === kind && e.direction === direction)
      .map((e) => ({ idx: e.idx, val: e.slope }));

  const upHits = hitsOf("slope", "up");
  const downHits = hitsOf("slope", "down");
  const upStudy = runEventStudy(bundle, upHits, { horizons });
  const downStudy = runEventStudy(bundle, downHits, { horizons });
  const curvUpStudy = params.detectCurvature ? runEventStudy(bundle, hitsOf("curvature", "up"), { horizons }) : null;
  const curvDownStudy = params.detectCurvature ? runEventStudy(bundle, hitsOf("curvature", "down"), { horizons }) : null;

  const nUp = upStudy.events.length;
  const nDown = downStudy.events.length;

  // ── Rank basis: full sample, or the train window when a split is on ──
  // Detection ran causally on the full series, so events are identical either
  // way; the split only partitions which events (and which baseline bars) the
  // ranking may see. Train forward windows are truncated at the split — an
  // event whose horizon crosses into the holdout is scored only on what the
  // train window contains, never on holdout bars.
  const n = data.closes.length;
  const splitIdx = holdoutFrac > 0 ? Math.floor(n * (1 - holdoutFrac)) : n;
  const maxH = Math.max(...horizons);
  const splitUsable = holdoutFrac > 0 && splitIdx > maxH * 2 && n - splitIdx > maxH;

  let rankUpStudy = upStudy;
  let rankDownStudy = downStudy;
  let holdout: ConfigEval["holdout"] = null;
  let hoUpStudy: StudyResult | null = null;
  let hoDownStudy: StudyResult | null = null;
  if (splitUsable) {
    const trainBundle = { dates: data.dailyDates.slice(0, splitIdx), closes: data.closes.slice(0, splitIdx) as (number | null)[] };
    const hoBundle = { dates: data.dailyDates.slice(splitIdx), closes: data.closes.slice(splitIdx) as (number | null)[] };
    const before = (hits: typeof upHits) => hits.filter((h) => h.idx < splitIdx);
    const after = (hits: typeof upHits) => hits.filter((h) => h.idx >= splitIdx).map((h) => ({ idx: h.idx - splitIdx, val: h.val }));
    rankUpStudy = runEventStudy(trainBundle, before(upHits), { horizons });
    rankDownStudy = runEventStudy(trainBundle, before(downHits), { horizons });
    hoUpStudy = runEventStudy(hoBundle, after(upHits), { horizons });
    hoDownStudy = runEventStudy(hoBundle, after(downHits), { horizons });
  }

  const up = sideEdge(rankUpStudy, "up", primaryHorizonBars);
  const down = sideEdge(rankDownStudy, "down", primaryHorizonBars);
  const side: "up" | "down" =
    Number.isFinite(up.edge) && (!Number.isFinite(down.edge) || up.edge >= down.edge) ? "up" : "down";
  const edge = side === "up" ? up.edge : down.edge;
  const sideStats = side === "up" ? up.stats : down.stats;
  const nRank = sideStats?.count ?? 0;
  const insufficient = nRank < minEvents;
  const score = !insufficient && Number.isFinite(edge) ? edge * Math.sqrt(Math.min(nRank, SHRINK_N) / SHRINK_N) : NaN;

  if (splitUsable && hoUpStudy && hoDownStudy) {
    const hoStudy = side === "up" ? hoUpStudy : hoDownStudy;
    const ho = sideEdge(hoStudy, side, primaryHorizonBars);
    const hoN = ho.stats?.count ?? 0;
    holdout = {
      splitDate: data.dailyDates[splitIdx] ?? "",
      trainN: nRank,
      hoN,
      hoEdge: ho.edge,
      hoT: edgeTStat(ho.stats, ho.edge),
      confirmed: hoN >= MIN_HOLDOUT_N && Number.isFinite(ho.edge) ? ho.edge > 0 : null,
    };
  }

  const slopeEvents = series.events.filter((e) => e.kind === "slope");
  const last = slopeEvents.length ? slopeEvents[slopeEvents.length - 1] : null;
  const validBars = data.closes.length - Math.max(0, series.warmupIdx);
  const eventsPerYear = validBars > 0 ? (slopeEvents.length / validBars) * BARS_PER_YEAR[data.freq] : 0;

  return {
    maType: params.maType,
    period: params.period,
    freq: data.freq,
    params,
    key: configKey(params, data.freq),
    events: series.events,
    eventDates: series.events.map((e) => data.dailyDates[e.idx] ?? ""),
    upStudy,
    downStudy,
    curvUpStudy,
    curvDownStudy,
    nUp,
    nDown,
    eventsPerYear,
    side,
    edge,
    tStat: edgeTStat(sideStats, edge),
    score,
    rankN: nRank,
    rankPUp: sideStats && sideStats.count > 0 ? sideStats.pUp : NaN,
    rankMean: sideStats && sideStats.count > 0 ? sideStats.mean : NaN,
    rankWindow: splitUsable ? "train" : "full",
    insufficient,
    holdout,
    lastEvent: last ? { ...last, dailyDate: data.dailyDates[last.idx] ?? "" } : null,
    barsSinceLast: last ? data.closes.length - 1 - last.idx : Infinity,
  };
}

return { computeBuckets, analyzeTicker, replayDate, evalConfig };
})();

// ════════════════════════════════════════════════════════════════════════════
// 1. Carry-forward onto price dates, no lookahead
// ════════════════════════════════════════════════════════════════════════════
{
  const dates = weekdays("2015-01-01", "2020-12-31");
  const px = pts(dates, gbm(dates.length, 11));
  // Quarterly prints, some on weekends, starting a year in.
  const prints = [
    { time: "2016-01-03", value: 10 }, { time: "2016-04-02", value: 11 }, { time: "2016-07-15", value: 12 },
    { time: "2016-10-15", value: 9 }, { time: "2017-01-14", value: 13 }, { time: "2018-06-30", value: 14 },
    { time: "2019-09-28", value: 15 }, { time: "2020-09-30", value: 16 },
  ];
  const a = alignMetricOnPrice(px, prints)!;
  check("aligned series starts on the first price date ≥ the first print (a Sunday print → Monday)", a.prices[0].time === "2016-01-04", a.prices[0].time);
  let leak = false;
  for (let i = 0; i < a.prices.length; i++) {
    const d = a.prices[i].time;
    const asOf = prints.filter((p) => p.time <= d).pop()!;
    if (a.signal[i] !== asOf.value) leak = true;
  }
  check("every bar carries the latest print on or before its own date", !leak);
  check("a Saturday print is first used on the Monday", a.signal[a.prices.findIndex((p) => p.time === "2016-04-04")] === 11 && a.signal[a.prices.findIndex((p) => p.time === "2016-04-01")] === 10);
  // Truncating the future never changes a past value.
  const cut = "2018-03-15";
  const aCut = alignMetricOnPrice(px.filter((p) => p.time <= cut), prints, 1000)!;
  const aFull = alignMetricOnPrice(px, prints, 1000)!;
  check("truncating the prices (as-of) leaves every earlier value unchanged", same(aCut.signal, aFull.signal.slice(0, aCut.signal.length)) && aCut.prices.length === aFull.prices.filter((p) => p.time <= cut).length);
  const aFuture = alignMetricOnPrice(px.filter((p) => p.time <= cut), prints.filter((p) => p.time <= cut), 1000)!;
  check("dropping prints after the cut changes nothing before it", same(aFuture.signal, aCut.signal));
  check("alignMetricOnPrice = shared carryForwardOntoDates (trimmed)", same(a.signal, carryForwardOntoDates(prints, dates).filter((v) => v != null)));
  // A metric that stopped long before the last price is refused.
  check("a stopped metric (last print > 200 days before the last price) is refused", alignMetricOnPrice(px, prints.slice(0, 6)) === null && METRIC_MAX_STALE_DAYS === 200);
  check("no overlap → null", alignMetricOnPrice(px, [{ time: "2030-01-01", value: 1 }]) === null && alignMetricOnPrice(px, []) === null);
  // Density gate over the aligned window.
  const g = metricWindowGate("seasonal", prints, a.prices);
  check("quarterly prints are blocked by the density gate", g?.verdict === "block", g?.reason);
  const daily = pts(dates, gbm(dates.length, 12, 15, 0.01));
  check("a daily metric passes the density gate", metricWindowGate("seasonal", daily, px)?.verdict === "allow");
  const monthly = dates.filter((_d, i) => i % 21 === 0).map((time, k) => ({ time, value: 3 + 0.1 * Math.sin(k) }));
  check("a monthly metric passes the monthly-bar gate but not the daily one",
    metricWindowGate("monthly-view", monthly, px)?.verdict === "allow" && metricWindowGate("seasonal", monthly, px)?.verdict === "block");
}

// ════════════════════════════════════════════════════════════════════════════
// 2. Scanner: signal on the metric, forward stats on price
// ════════════════════════════════════════════════════════════════════════════
const manualBucket = (signalVals: (number | null)[], price: number[], low: number, high: number, expectFallAbove: boolean) => {
  const idxs = signalVals.map((v, i) => (v != null && v >= low && v < high ? i : -1)).filter((i) => i >= 0);
  const r20 = idxs.filter((i) => i + 20 < price.length).map((i) => (price[i + 20] - price[i]) / price[i] * 100);
  const moved = r20.filter((v) => v !== 0);
  const hit = moved.length ? moved.filter((v) => (expectFallAbove ? v < 0 : v > 0)).length / moved.length * 100 : null;
  return { n: idxs.length, avg20: r20.reduce((s, v) => s + v, 0) / r20.length, hit };
};
{
  const dates = weekdays("2012-01-02", "2020-12-31");
  const n = dates.length;
  const price = gbm(n, 21, 40, 0.012);
  // P/FFO-like metric: AR(1) around 15 with a planted collapse over the last 5 bars (z ≪ −2.5).
  const r = rng(22); const metric: number[] = []; let m = 15;
  for (let i = 0; i < n; i++) { m = 15 + 0.97 * (m - 15) + gauss(r) * 0.15; metric.push(m); }
  for (let k = 5; k >= 1; k--) metric[n - k] = metric[n - 6] - 0.6 * (6 - k);
  const px = pts(dates, price);
  const res = analyzeTicker(px, "TEST", { signal: metric, metric: "P/FFO FY2" })!;
  const curZ = res.currentSignals.find((s) => s.signal === "price_z")!.value!;
  const zMetric = rollingZScore(metric, Z_WINDOW);
  check("planted metric collapse gives z ≤ −2.5 today", curZ <= -2.5 && near(curZ, zMetric[n - 1]!), curZ.toFixed(2));
  const zb = res.buckets.price_z.find((b) => curZ >= b.low && curZ < b.high)!;
  check("today's reading lands in the 'z ≤ −2.5' bucket", zb.label === "z ≤ −2.5", zb.label);
  check("the z is of the metric LEVEL, not of price", !near(curZ, rollingZScore(price.map(Math.log), Z_WINDOW)[n - 1]!, 1e-6));
  // Forward stats of every z bucket come from the PRICE series.
  let fwdOk = true;
  for (const b of res.buckets.price_z) {
    const mid = b.low === -Infinity ? b.high - 5 : b.high === Infinity ? b.low + 5 : (b.low + b.high) / 2;
    const e = manualBucket(zMetric, price, b.low, b.high, mid > 0);
    if (b.n !== e.n) fwdOk = false;
    if (b.avg_20d != null && !near(b.avg_20d, e.avg20, 1e-9)) fwdOk = false;
    if (b.hit_20d != null && e.hit != null && !near(b.hit_20d, e.hit, 1e-9)) fwdOk = false;
  }
  check("every z bucket's n / avg 20d / % reverted = manual counts on the metric z with PRICE returns", fwdOk);
  // A different price series with the same metric → same buckets (n), different returns.
  const price2 = gbm(n, 99, 40, 0.012);
  const res2 = analyzeTicker(pts(dates, price2), "TEST", { signal: metric, metric: "P/FFO FY2" })!;
  check("same metric, other price: same bucket counts, other forward returns",
    res2.buckets.price_z.every((b, i) => b.n === res.buckets.price_z[i].n) && res2.buckets.price_z.some((b, i) => b.avg_20d != null && b.avg_20d !== res.buckets.price_z[i].avg_20d));
  check("current price / targets are price", res.currentPrice === price[n - 1] && (!res.bestNow || near(res.bestNow.expectedPrice20d, price[n - 1] * (1 + res.bestNow.expectedMove20dPct / 100))));
  check("RSI / percentile read the metric", near(res.currentSignals.find((s) => s.signal === "rsi14")!.value!, computeRSI(metric, 14)[n - 1]!) && near(res.currentSignals.find((s) => s.signal === "pct")!.value!, computePercentile(metric)[n - 1]!));
  check("bucket ranges are metric levels (z ≤ −2.5 sits below today's mean − 2.5σ of the metric)", zb.priceLevelHigh != null && zb.priceLevelHigh < 15 && zb.priceLevelHigh > 5, String(zb.priceLevelHigh));
  check("result names the metric; rationale says the price moved", res.signalOn === "P/FFO FY2" && near(res.currentSignalLevel!, metric[n - 1]) && (!res.bestNow || /price moved/.test(res.bestNow.rationale)));
  check("labels: 'z of P/FFO FY2', '… % from 200d avg', 'RSI(14) of …', 'Percentile of …'",
    signalLabelOn("price_z", "P/FFO FY2") === "z of P/FFO FY2" && signalLabelOn("dist_200ma", "P/FFO FY2") === "P/FFO FY2 % from 200d avg" && signalLabelOn("rsi14", "X") === "RSI(14) of X" && signalLabelOn("pct", "X") === "Percentile of X");
  check("labels on price are unchanged", (["price_z", "dist_200ma", "rsi14", "pct"] as SignalType[]).every((s) => signalLabelOn(s) === signalLabel(s) && signalLabelOn(s, "close") === signalLabel(s)));

  // Yield (high = cheap): % reverted counts price RISES from high buckets.
  const yieldRes = analyzeTicker(px, "TEST", { signal: metric, metric: "Dividend Yield", highMeansCheap: true })!;
  const hiB = yieldRes.buckets.price_z.find((b) => b.label === "+1.0 < z ≤ +1.5")!;
  const eHi = manualBucket(zMetric, price, hiB.low, hiB.high, false);
  const loB = yieldRes.buckets.price_z.find((b) => b.label === "−1.5 < z ≤ −1.0")!;
  const eLo = manualBucket(zMetric, price, loB.low, loB.high, true);
  check("yield: a high bucket's % reverted = share of price RISES", hiB.hit_20d != null && near(hiB.hit_20d, eHi.hit!), `${hiB.hit_20d} vs ${eHi.hit}`);
  check("yield: a low bucket's % reverted = share of price FALLS", loB.hit_20d != null && near(loB.hit_20d, eLo.hit!));
  check("yield: avg 20d unchanged by the orientation (still price)", near(hiB.avg_20d!, res.buckets.price_z.find((b) => b.label === hiB.label)!.avg_20d!));
  check("computeBuckets default (no flag) = old orientation", same(computeBuckets("price_z", zMetric, price, ZSCORE_BINS), OLD.computeBuckets("price_z", zMetric, price, ZSCORE_BINS)));

  // A metric that goes ≤ 0 (a spread): % from 200d is off, the other signals still work.
  const spread = metric.map((v) => v - 15);
  const sres = analyzeTicker(px, "TEST", { signal: spread, metric: "2s10s" })!;
  check("a metric that goes ≤ 0 has no % from 200d, but z / RSI / percentile work",
    sres.currentSignals.find((s) => s.signal === "dist_200ma")!.value === null && sres.buckets.dist_200ma.every((b) => b.n === 0) && near(sres.currentSignals.find((s) => s.signal === "price_z")!.value!, curZ, 1e-9));
  // Missing metric values (before it starts) are left out, and < 250 usable bars → null.
  const sparse = metric.map((v, i) => (i < n - 240 ? null : v));
  check("under 250 bars with a metric value → null", analyzeTicker(px, "TEST", { signal: sparse, metric: "X" }) === null);

  // Replay: the analysis on a date reads the metric up to that date; the move is price.
  const series: ScannerPoint[][] = [px, pts(dates, price2)];
  const sigs = [metric, metric.map((v) => v * 1.1 + 0.5 * Math.sin(v))];
  const date = dates[1500];
  const day = replayDate("singles", ["A", "B"], series, date, { metric: "P/FFO FY2", highMeansCheap: false, signals: sigs });
  const best = analyzeTicker(px.slice(0, 1501), "A", { signal: metric.slice(0, 1501), metric: "P/FFO FY2" })?.bestNow;
  const dirA = best?.direction === "long" ? 1 : best?.direction === "short" ? -1 : 0;
  check("replay row = analyzeTicker on the metric cut at the date; move on price", day.rows[0] === dirA && near(day.rows[1], (price[1500 + REPLAY_HORIZON] / price[1500] - 1) * 100, 1e-3) && day.rows[3] === (best?.bucket.n ?? 0), `${day.rows[0]} ${dirA}`);
  const dayFuture = replayDate("singles", ["A", "B"], series, date, { metric: "P/FFO FY2", highMeansCheap: false, signals: sigs.map((s) => s.map((v, i) => (i > 1500 ? 999 : v))) });
  check("replay: metric values after the date never matter", same(Array.from(day.rows), Array.from(dayFuture.rows)));
  const dayPrice = replayDate("singles", ["A", "B"], series, date);
  check("replay: the metric run differs from the price run", !same(Array.from(day.rows), Array.from(dayPrice.rows)));
}

// ════════════════════════════════════════════════════════════════════════════
// 3. MA Slope: slope turns on the metric, edge on price
// ════════════════════════════════════════════════════════════════════════════
{
  const dates = weekdays("2010-01-04", "2020-12-31");
  const n = dates.length;
  const P = 250; // planted cycle: troughs at k·P, peaks at k·P + P/2
  const r = rng(31);
  const metric = dates.map((_d, i) => 15 + 3 * Math.sin(2 * Math.PI * (i - P / 4) / P) + gauss(r) * 0.02);
  // Price: noise, plus a +0.4%/day drift for 30 bars after each planted trough and −0.4%/day after each peak.
  const price: number[] = []; let p = 50;
  const r2 = rng(32);
  for (let i = 0; i < n; i++) {
    const ph = i % P;
    const drift = ph < 40 ? 0.004 : ph >= P / 2 && ph < P / 2 + 40 ? -0.004 : 0;
    p *= Math.exp(drift + gauss(r2) * 0.008); price.push(p);
  }
  const base: SlopeSeriesData = { freq: "daily", keys: dates, closes: price, highs: price, lows: price, dailyDates: dates };
  const withSig: SlopeSeriesData = { ...base, signal: metric, signalMetric: "P/FFO FY2" };
  const params: MaSlopeParams = { ...defaultMaSlopeParams("SMA", 10), minBarsBetween: 20 };
  const H = 21;
  const ev = evalConfig(withSig, params, H, 5, 0);
  const slopeEv = ev.events.filter((e) => e.kind === "slope");
  const ups = slopeEv.filter((e) => e.direction === "up"), downs = slopeEv.filter((e) => e.direction === "down");
  const cycles = Math.floor(n / P);
  // Each planted trough (i ≡ 0 mod P) should get an up flip shortly after it (MA lag + confirmation).
  const nearTrough = ups.filter((e) => e.idx % P <= 25).length;
  const nearPeak = downs.filter((e) => { const ph = e.idx % P; return ph >= P / 2 && ph <= P / 2 + 25; }).length;
  check("planted troughs → up slope flips right after them", nearTrough >= cycles - 1 && ups.length <= cycles + 2, `${nearTrough}/${ups.length} near troughs, ${cycles} cycles`);
  check("planted peaks → down slope flips right after them", nearPeak >= cycles - 1 && downs.length <= cycles + 2, `${nearPeak}/${downs.length} near peaks`);
  // Detection reads the metric: identical to computeMaSlopeSeries on the metric, not on price.
  const evM = computeMaSlopeSeries(metric, params, { highs: metric, lows: metric }).events;
  const evP = computeMaSlopeSeries(price, params, { highs: price, lows: price }).events;
  check("events = computeMaSlopeSeries on the metric (not price)", same(ev.events, evM) && !same(ev.events, evP));
  // Forward returns of every up event come from PRICE.
  let fwdOk = ev.upStudy.events.length === ups.length;
  for (const e of ev.upStudy.events) {
    const j = e.dateIdx + H;
    const want = j < n ? (price[j] / price[e.dateIdx] - 1) * 100 : null;
    if (want == null ? e.fwd[H] != null : !near(e.fwd[H] as number, want, 1e-9)) fwdOk = false;
  }
  check("every flip's forward return is the PRICE return", fwdOk);
  // Edge / t on price: planted drift after troughs → positive up edge; edge = event mean − baseline mean (price).
  const st = statsAt(ev.upStudy, H)!, bl = baselineAt(ev.upStudy, H)!;
  check("a positive edge from the planted price drift, = event mean − baseline mean on price", ev.edge > 1 && near(ev.edge, ev.side === "up" ? st.mean - bl.mean : bl.mean - statsAt(ev.downStudy, H)!.mean, 1e-9), `side ${ev.side} edge ${ev.edge.toFixed(2)}`);
  const sideSt = ev.side === "up" ? st : statsAt(ev.downStudy, H)!;
  check("t is the edge's t on price returns", near(ev.tStat, edgeTStat(sideSt, ev.edge), 1e-9) && ev.tStat > 2, ev.tStat.toFixed(2));
  const priceEval = evalConfig(base, params, H, 5, 0);
  check("config carries the metric; price configs don't", ev.metric === "P/FFO FY2" && !("metric" in priceEval));
  const evHo = evalConfig(withSig, params, H, 5, 0.3);
  check("holdout split on a metric run: train edge and holdout edge both on price", evHo.rankWindow === "train" && evHo.holdout != null && Number.isFinite(evHo.holdout.hoEdge) && evHo.holdout.hoEdge > 0, String(evHo.holdout?.hoEdge));
  // Conditioners read the metric's flips too.
  const cond = analyzeConditioners(withSig, params, "up", H, 0.3);
  const condP = analyzeConditioners(base, params, "up", H, 0.3);
  check("conditioner study runs on the metric's flips (differs from price)", cond.rows.length > 0 && !same(cond, condP));
  check("hourly and pairs are price only", slopeMetricRefusal("PLD", "hourly", "P/FFO FY2") != null && slopeMetricRefusal("PLD/O", "daily", "P/FFO FY2") != null && slopeMetricRefusal("PLD", "daily", "P/FFO FY2") == null && slopeMetricRefusal("PLD/O", "hourly", "close") == null);
  // Headers / hovers: price unchanged, metric adds "Slope turns on … · returns on price".
  const ctx = { h: "1M", holdout: true };
  check("hovers on price are unchanged; headers never change",
    same(msHelp("edge", ctx), msHelp("edge", { ...ctx, on: undefined })) && msHeader("edge", ctx) === msHeader("edge", { ...ctx, on: "P/FFO FY2" }) && msHelp("edge", ctx).note === undefined);
  check("hovers on a metric say 'Slope turns on {metric} · returns on price'", (msHelp("edge", { ...ctx, on: "P/FFO FY2" }).note ?? "").includes(slopeOnText("P/FFO FY2")) && slopeOnText("X") === "Slope turns on X · returns on price");
}

// ════════════════════════════════════════════════════════════════════════════
// 4. Price runs bit-identical to the pre-M5 code
// ════════════════════════════════════════════════════════════════════════════
{
  const dates = weekdays("2011-01-03", "2020-12-31");
  let okA = true, okB = true;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const px = pts(dates, gbm(dates.length, seed, 20 + seed * 7, 0.01 + seed * 0.002));
    if (!same(analyzeTicker(px, "T"), OLD.analyzeTicker(px, "T"))) okA = false;
    const vals = px.map((p) => p.value);
    for (const [sig, bins] of [["price_z", ZSCORE_BINS], ["dist_200ma", DIST200_BINS], ["rsi14", RSI_BINS], ["pct", PCT_BINS]] as const) {
      const ma = rollingMean(vals, 200);
      const s = sig === "rsi14" ? computeRSI(vals) : sig === "pct" ? computePercentile(vals) : sig === "dist_200ma" ? vals.map((v, i) => (ma[i] != null ? (v - ma[i]!) / ma[i]! * 100 : null)) : rollingZScore(vals.map(Math.log), Z_WINDOW);
      if (!same(computeBuckets(sig, s, vals, bins as [number, number, string][]), OLD.computeBuckets(sig, s, vals, bins as [number, number, string][]))) okB = false;
    }
  }
  check("Scanner analyzeTicker on price = pre-M5 (6 series)", okA);
  check("Scanner computeBuckets on price = pre-M5 (4 signals × 6 series)", okB);
  const dirty = pts(dates, gbm(dates.length, 8)); dirty[100].value = -1; dirty[200].value = NaN;
  check("short / dirty price input still matches",
    same(analyzeTicker(pts(dates.slice(0, 200), gbm(200, 7)), "T"), OLD.analyzeTicker(pts(dates.slice(0, 200), gbm(200, 7)), "T")) && same(analyzeTicker(dirty, "T"), OLD.analyzeTicker(dirty, "T")));

  const series: ScannerPoint[][] = [0, 1, 2, 3, 4, 5].map((k) => pts(dates.slice(k * 40), gbm(dates.length - k * 40, 40 + k)));
  const names = ["A", "B", "C", "D", "E", "F"];
  let okR = true;
  for (const mode of ["singles", "pairs"] as ReplayMode[]) {
    for (const d of [dates[900], dates[1500], dates[2400]]) {
      if (!same(Array.from(replayDate(mode, names, series, d).rows), Array.from(OLD.replayDate(mode, names, series, d).rows))) okR = false;
    }
  }
  check("Scanner replayDate on price = pre-M5 (singles + pairs, 3 dates)", okR);

  let okM = true, cnt = 0;
  for (const seed of [11, 12, 13]) {
    const c = gbm(dates.length, seed, 30, 0.012);
    const hi = c.map((v, i) => v * (1 + 0.004 * ((i * 7) % 5) / 5)), lo = c.map((v, i) => v * (1 - 0.004 * ((i * 3) % 5) / 5));
    const data: SlopeSeriesData = { freq: "daily", keys: dates, closes: c, highs: hi, lows: lo, dailyDates: dates };
    for (const p of [
      defaultMaSlopeParams("EMA", 50), defaultMaSlopeParams("SMA", 20), { ...defaultMaSlopeParams("HMA", 30), measure: "regress" as const },
      { ...defaultMaSlopeParams("KAMA", 40), measure: "kalman" as const, normalization: "atr" as const }, { ...defaultMaSlopeParams("EMA", 100), thresholdMode: "tstat" as const },
    ]) {
      for (const ho of [0, 0.3]) {
        cnt++;
        if (!same(evalConfig(data, p, 21, 10, ho), OLD.evalConfig(data, p, 21, 10, ho))) okM = false;
      }
    }
  }
  check(`MA Slope evalConfig on price = pre-M5 (${cnt} config × holdout runs)`, okM);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
