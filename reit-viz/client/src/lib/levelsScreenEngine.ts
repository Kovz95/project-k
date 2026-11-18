// Levels & Trendlines breakouts screener engine — moved out of
// pages/LevelsAndTrendlines.tsx (handleRun's per-ticker body, verbatim) so
// the page and its nightly alert (server/alerts/adapters.ts) run the same
// code. One item in → its crossing / breakout / pattern rows, the detector
// result, or the reason it was skipped.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/sliceDateRange";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { isBasketTicker, extractBasketId } from "@/lib/basketUtils";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { computeMa } from "@/lib/computeMa";
import { d as detectSRLevels } from "@/components/SupportResistance";
import { d as detectTrendlines } from "@/lib/trendlines";
import { g as getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { detectChartPatterns } from "@/lib/detectChartPatterns";
import { patternBreakouts, lastCross, lineBreak, selectKeyLevels, selectKeyPatterns, patternBounds, patternTrigger } from "@/lib/keyTechnicals";
import { computeMacdSr, macdSrLevelStrength, type MacdSrConfig, type MacdSrLevel } from "@/lib/macdSrLevels";
import { loadSignalSeries } from "@/lib/signalSeries";
import { densityGate } from "@shared/metricDensity";

export const MIN_BARS = 100;

export interface TickerMeta {
  ticker: string;
  name?: string;
  pairA?: string;
  pairB?: string;
}

export interface CrossResult {
  ticker: string;
  name: string;
  currentPrice: number;
  kind: "level" | "trendline" | "breakout" | "pattern";
  subtype: string;
  /** broke = price closed through it within the lookback; intact = key level/line
   *  still holding; forming = key pattern not yet broken; failed = pattern broke
   *  the wrong way. */
  status: "broke" | "intact" | "forming" | "failed";
  /** Break direction; for forming patterns the EXPECTED direction; "none" = n/a. */
  direction: "up" | "down" | "none";
  /** null for intact / forming rows (no break yet). */
  candlesAgo: number | null;
  crossDate: string;
  closeAtCross: number;
  levelValueAtCross: number;
  distancePct: number;
  score: number;
  /** Cross-bar volume ÷ its trailing 20-bar average (null when no volume data, e.g. pair ratios). */
  volRatio?: number | null;
  /** How the score was computed (title tooltip on the Score cell). */
  scoreNote?: string;
  /** Measured-move target (pattern rows). */
  target?: number | null;
  level?: any;
  trendline?: any;
  /** Detected chart pattern (pattern rows) — its boundary lines go to Charts. */
  pattern?: any;
  pairA?: string;
  pairB?: string;
}

export interface DetectorBars {
  dates: string[];
  closes: number[];
  highs: number[];
  lows: number[];
  rawCloses?: number[];
}

export interface DetectorResult {
  ticker: string;
  name: string;
  currentPrice: number;
  bars: DetectorBars;
  srLevels: any[];
  topLevels: any[];
  totalLevels: number;
  trendlines: any[];
  topLines: any[];
  totalLines: number;
  pairA?: string;
  pairB?: string;
  metric: string;
}

export interface SkippedEntry {
  ticker: string;
  reason: string;
}

export function getLevelSeries(
  level: any,
  data: { closes: number[]; highs: number[]; lows: number[] }
): (number | null)[] {
  const len = data.closes.length;
  if (level.type === "horizontal" || level.type === "fib") {
    return new Array(len).fill(level.price);
  }
  if (level.type === "ma" && level.maType && level.maPeriod) {
    return computeMa(data.closes, level.maPeriod, level.maType);
  }
  return new Array(len).fill(null);
}

export function getTrendlineValue(trendline: any, barIdx: number): number {
  return trendline.slope * (barIdx - trendline.i1) + trendline.price1;
}

export function getLevelLabel(level: any): string {
  if (level.type === "ma") return `MA: ${level.maType ?? "MA"}(${level.maPeriod ?? "?"})`;
  if (level.type === "fib") return `Fib ${((level.fibLevel ?? 0) * 100).toFixed(1)}%`;
  return "Horizontal";
}

// ─── Helpers (breakout detection — Donchian / squeeze / volume surge) ─────────

/**
 * For each index t, the max (isMax) or min of arr[t-N .. t-1] (the PRIOR N bars,
 * excluding t itself). NaN while the window isn't full (t < N). Monotonic deque,
 * O(n).
 */
export function rollingExtremePrior(arr: number[], N: number, isMax: boolean): number[] {
  const n = arr.length;
  const out = new Array<number>(n).fill(NaN);
  const deque: number[] = []; // indices with monotonically decreasing (max) / increasing (min) values
  for (let i = 0; i < n; i++) {
    const j = i - 1;
    if (j >= 0 && Number.isFinite(arr[j])) {
      while (deque.length && (isMax ? arr[deque[deque.length - 1]] <= arr[j] : arr[deque[deque.length - 1]] >= arr[j])) deque.pop();
      deque.push(j);
    }
    while (deque.length && deque[0] < i - N) deque.shift();
    if (i >= N && deque.length) out[i] = arr[deque[0]];
  }
  return out;
}

/** Rolling mean + population std of the trailing `w` bars (inclusive of t). NaN while t < w-1. */
export function rollingMeanStd(values: number[], w: number): { mean: number[]; sd: number[] } {
  const n = values.length;
  const mean = new Array<number>(n).fill(NaN);
  const sd = new Array<number>(n).fill(NaN);
  let sum = 0, sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v; sumSq += v * v;
    if (i >= w) { const o = values[i - w]; sum -= o; sumSq -= o * o; }
    if (i >= w - 1 && Number.isFinite(sum)) {
      const m = sum / w;
      mean[i] = m;
      sd[i] = Math.sqrt(Math.max(0, sumSq / w - m * m));
    }
  }
  return { mean, sd };
}

/** Volume at idx ÷ average of the prior ≤20 bars' volumes. Null when volume data is missing/zero. */
export function volumeRatioAt(volumes: number[] | undefined, idx: number): number | null {
  if (!volumes || idx < 1) return null;
  const start = Math.max(0, idx - 20);
  let sum = 0, cnt = 0;
  for (let i = start; i < idx; i++) {
    const v = volumes[i];
    if (Number.isFinite(v) && v > 0) { sum += v; cnt++; }
  }
  if (cnt < 5) return null;
  const avg = sum / cnt;
  const v = volumes[idx];
  if (!Number.isFinite(v) || v <= 0 || avg <= 0) return null;
  return v / avg;
}


export interface LevelsScanParams {
  anyLevelScan: boolean;
  scanTrendlines: boolean;
  scanDonchian: boolean;
  donchianNs: number[];
  scanSqueeze: boolean;
  squeezePctile: number;
  scanPatterns: boolean;
  patternSens: number;
  breakPctUi: number;
  includeCurrent: boolean;
  scanHorizontal: boolean;
  /** MACD-cross S/R levels (lib/macdSrLevels): "broke" rows on removal within the
   *  lookback, "intact" rows for live levels when includeCurrent. Default off. */
  scanMacdSr?: boolean;
  macdSrConfig?: Partial<MacdSrConfig>;
  lookback: number;
  dateRange: any;
  timeframe: string;
  srConfig: any;
  trendlineConfig: any;
  topN: number;
  minScore: number;
  source: string;
  /** Levels on a METRIC (docs/metric-expansion-partial-plan.md P8): single tickers read the metric
   *  carried onto price dates, close-only (the detectSRLevels close-only feed). Horizontal S/R,
   *  MA and Fib levels, MACD-cross levels, Donchian and squeeze breakouts run on it; diagonal
   *  trendlines and chart patterns are off. Pairs and baskets stay on their own series. */
  metric?: string | null;
}

export interface LevelsItemResult { crossRows: CrossResult[]; det?: DetectorResult; skipped?: SkippedEntry }

/** Scan one item (ticker, BASKET:<id>, or a pair via pairA/pairB). */
export async function scanLevelsItem(
  item: TickerMeta,
  params: LevelsScanParams,
  ctx: { globalDates: string[]; baskets: any[] },
): Promise<LevelsItemResult> {
  const { anyLevelScan, scanTrendlines: scanTrendlinesIn, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns: scanPatternsIn, patternSens, breakPctUi,
    includeCurrent, scanHorizontal, scanMacdSr, macdSrConfig, lookback, dateRange, timeframe, srConfig, trendlineConfig, topN, minScore, source } = params;
  const { globalDates, baskets } = ctx;
  const crossRows: CrossResult[] = [];
  const metricRun = !!params.metric && source !== "pair" && source !== "pairCombo" && !isBasketTicker(item.ticker);
  // A metric has no intrabar high / low or candles: diagonal trendlines and chart patterns are off.
  const scanTrendlines = scanTrendlinesIn && !metricRun;
  const scanPatterns = scanPatternsIn && !metricRun;
  try {
    let dates: string[];
    let closes: number[];
    let highs: number[];
    let lows: number[];
    let volumes: number[] | undefined;
    let rawCloses: number[] | undefined;
    let barCount: number;
    let metric = "close";
    const isPair = source === "pair" || source === "pairCombo";

    if (isPair) {
      const pA = (item.pairA || "").toUpperCase().trim();
      const pB = (item.pairB || "").toUpperCase().trim();
      if (!pA || !pB) { return { crossRows, skipped: { ticker: item.ticker, reason: "missing pair legs" } }; }
      const pairData = await getYahooPairsRatio(pA, pB, globalDates);
      if (!pairData || pairData.prices.length < MIN_BARS) {
        return { crossRows, skipped: { ticker: item.ticker, reason: pairData ? `only ${pairData.prices.length} bars (need ${MIN_BARS})` : "no pair data" } };
      }
      const pairDates = pairData.indices.map((idx: number) => globalDates[idx] || "");
      const pairPrices = pairData.prices;
      const { start: rangeStart, end: rangeEnd } = dateRange;
      const rangeStartStr = rangeStart instanceof Date ? rangeStart.toISOString().slice(0, 10) : rangeStart;
      const rangeEndStr = rangeEnd instanceof Date ? rangeEnd.toISOString().slice(0, 10) : rangeEnd;
      const rangeIndices: number[] = [];
      for (let v = 0; v < pairDates.length; v++) {
        const d = pairDates[v];
        if (d && !(rangeStartStr && d < rangeStartStr) && !(rangeEndStr && d > rangeEndStr)) rangeIndices.push(v);
      }
      if (rangeIndices.length < MIN_BARS) { return { crossRows, skipped: { ticker: item.ticker, reason: `only ${rangeIndices.length} bars in range (need ${MIN_BARS})` } }; }
      dates = rangeIndices.map((v) => pairDates[v]);
      closes = rangeIndices.map((v) => pairPrices[v]);
      highs = closes.slice();
      lows = closes.slice();
      volumes = undefined; // ratio series has no volume
      rawCloses = closes.slice();
      barCount = closes.length;
      metric = "ratio";
    } else {
      let ohlcv: any;
      if (isBasketTicker(item.ticker)) {
        // Basket composite leg: weighted aggregate series shaped like an
        // OHLCV result so the existing slice/adjust path applies. Falls
        // back to close-only when the endpoint has no aggregate highs/lows.
        const id = extractBasketId(item.ticker) ?? "";
        const b = (baskets as any[]).find((x) => x.id === id) ?? (baskets as any[]).find((x) => x.name === id);
        const agg = b && b.tickers?.length
          ? await getBasketOhlc(buildBasketOhlc(b.tickers, b, { weighting: b.weighting, rebalance: b.rebalance })).catch(() => null)
          : null;
        if (!agg || !agg.dates?.length) { return { crossRows, skipped: { ticker: item.ticker, reason: b ? "no basket data" : "basket not found" } }; }
        const n = agg.closes.length;
        ohlcv = {
          dates: agg.dates,
          closes: agg.closes,
          adjCloses: agg.closes,
          highs: Array.isArray(agg.highs) && agg.highs.length === n ? agg.highs : agg.closes,
          lows: Array.isArray(agg.lows) && agg.lows.length === n ? agg.lows : agg.closes,
          volumes: undefined,
        };
      } else if (metricRun) {
        const m = params.metric as string;
        const ss = await loadSignalSeries(item.ticker, { kind: "workbook", metric: m }, { minBars: 1 });
        if (!ss) { return { crossRows, skipped: { ticker: item.ticker, reason: `no ${m} for this name` } }; }
        const g = densityGate("seasonal", ss.dates.map((time, i) => ({ time, value: ss.signal[i] })));
        if (g.verdict === "block") { return { crossRows, skipped: { ticker: item.ticker, reason: `${m}: ${g.reason}` } }; }
        if (ss.signal.some((v) => !(v > 0))) { return { crossRows, skipped: { ticker: item.ticker, reason: `${m} reaches zero or below, so % distances to a level don't apply` } }; }
        // Close-only bars: high = low = close = the metric (as of its own date).
        ohlcv = { dates: ss.dates, closes: ss.signal, adjCloses: ss.signal, highs: ss.signal, lows: ss.signal, volumes: undefined };
        metric = m;
      } else {
        ohlcv = await fetchTickerOHLCV(item.ticker);
      }
      if (!ohlcv) { return { crossRows, skipped: { ticker: item.ticker, reason: "no data" } }; }
      const sliced = sliceDateRange(ohlcv, dateRange);
      barCount = sliced.adjCloses.length;
      if (barCount < MIN_BARS) { return { crossRows, skipped: { ticker: item.ticker, reason: `only ${barCount} bars (need ${MIN_BARS})` } }; }
      closes = sliced.adjCloses;
      highs = sliced.highs.map((h: number, idx: number) => { const c = sliced.closes[idx]; const ac = sliced.adjCloses[idx]; return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? h * (ac / c) : h; });
      lows = sliced.lows.map((l: number, idx: number) => { const c = sliced.closes[idx]; const ac = sliced.adjCloses[idx]; return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? l * (ac / c) : l; });
      dates = sliced.dates.slice(0, barCount);
      rawCloses = sliced.closes.slice(0, barCount);
      volumes = Array.isArray(sliced.volumes) ? sliced.volumes.slice(0, barCount) : undefined;
    }

    if (timeframe === "weekly" || timeframe === "monthly") {
      const minBucketBars = timeframe === "weekly" ? 30 : 24;
      const ds = weeklyDownsample({ dates, closes, adjCloses: closes, highs, lows, volumes }, timeframe);
      if (ds.closes.length < minBucketBars) { return { crossRows, skipped: { ticker: item.ticker, reason: `only ${ds.closes.length} ${timeframe} bars (need ${minBucketBars})` } }; }
      // Downsample raw closes on the same grid so send-to-Charts can map adj→raw.
      let dsRaw: number[] | undefined;
      if (rawCloses) { try { dsRaw = weeklyDownsample({ dates, closes: rawCloses, adjCloses: rawCloses, highs, lows }, timeframe).closes; } catch { dsRaw = undefined; } }
      dates = ds.dates;
      closes = ds.closes;
      highs = ds.highs;
      lows = ds.lows;
      volumes = volumes ? ds.volumes : undefined; // summed per bucket; keep undefined when source had none
      rawCloses = dsRaw && dsRaw.length === ds.closes.length ? dsRaw : undefined;
      barCount = closes.length;
    }

    const currentPrice = closes[barCount - 1];
    const effectiveLookback = Math.min(Math.max(1, Math.floor(lookback)), barCount - 1);
    const barsForDetector: DetectorBars = { dates, closes, highs, lows, rawCloses };

    let srLevels: any[] = [];
    let topLevels: any[] = [];
    let trendlines: any[] = [];
    let topLines: any[] = [];

    // Level detection + crosses
    if (anyLevelScan) {
      srLevels = detectSRLevels({ dates, closes, highs, lows }, srConfig);
      topLevels = srLevels.slice(0, topN);
      for (const level of topLevels) {
        if (level.compositeScore < minScore) continue;
        const series = getLevelSeries(level, { closes, highs, lows });
        const currentVal = series[barCount - 1];
        if (currentVal == null || !Number.isFinite(currentVal)) continue;
        const x = lastCross(closes, (i) => (series[i] == null ? NaN : (series[i] as number)), 0, effectiveLookback, breakPctUi / 100);
        if (x) {
          const idxCurr = x.idx;
          const vc = series[idxCurr] as number;
          crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "level", subtype: getLevelLabel(level), status: "broke", direction: x.direction, candlesAgo: barCount - idxCurr, crossDate: dates[idxCurr], closeAtCross: closes[idxCurr], levelValueAtCross: vc, distancePct: (currentPrice - currentVal) / currentVal, score: level.compositeScore, volRatio: volumeRatioAt(volumes, idxCurr), level, pairA: item.pairA, pairB: item.pairB });
        }
      }
    }

    // Trendline detection + crosses
    if (scanTrendlines) {
      trendlines = detectTrendlines({ dates, closes, highs, lows }, trendlineConfig);
      topLines = trendlines.slice(0, topN);
      for (const tl of topLines) {
        if (tl.compositeScore < minScore) continue;
        const currentTlVal = getTrendlineValue(tl, barCount - 1);
        if (!Number.isFinite(currentTlVal)) continue;
        // TradingView lines carry their own break; older methods: only after the
        // line exists (its second anchor) — earlier bars are a backward projection.
        const x = lineBreak(tl, closes, effectiveLookback, breakPctUi / 100);
        if (x) {
          const idxCurr = x.idx;
          const vc = getTrendlineValue(tl, idxCurr);
          crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "trendline", subtype: `Trendline (${tl.kind})`, status: "broke", direction: x.direction, candlesAgo: barCount - idxCurr, crossDate: dates[idxCurr], closeAtCross: closes[idxCurr], levelValueAtCross: vc, distancePct: (currentPrice - currentTlVal) / currentTlVal, score: tl.compositeScore, volRatio: volumeRatioAt(volumes, idxCurr), trendline: tl, pairA: item.pairA, pairB: item.pairB });
        }
      }
    }

    // MACD-cross S/R levels (ChartPrime port): a level removed by price within
    // the lookback is a "broke" row; the engine's rule (wick through by default)
    // is authoritative — breakPctUi does not apply.
    let macdSrLevels: MacdSrLevel[] = [];
    if (scanMacdSr) {
      const out = computeMacdSr({ highs, lows, closes }, macdSrConfig);
      macdSrLevels = out.live;
      for (const b of out.breaks) {
        if (barCount - 1 - b.idx >= effectiveLookback) continue;
        const lv = b.level;
        const score = macdSrLevelStrength(lv, b.idx);
        if (score < minScore) continue;
        crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "level", subtype: `MACD ${lv.side}`, status: "broke", direction: b.direction, candlesAgo: barCount - b.idx, crossDate: dates[b.idx], closeAtCross: closes[b.idx], levelValueAtCross: lv.price, distancePct: (currentPrice - lv.price) / lv.price, score, volRatio: volumeRatioAt(volumes, b.idx), scoreNote: `MACD-cross level (anchored ${dates[lv.anchorIdx] ?? "?"}, held ${b.idx - lv.createdIdx} bars); score = 0.5 + 0.5·min(1, bars held / 60)`, level: { ...lv, type: "macdsr", price: lv.price, compositeScore: score, anchorDate: dates[lv.anchorIdx], createdDate: dates[lv.createdIdx] }, pairA: item.pairA, pairB: item.pairB });
      }
    }

    // Donchian N-bar high/low breakouts (fresh crosses only)
    if (scanDonchian && donchianNs.length > 0) {
      for (const N of donchianNs) {
        if (!Number.isFinite(N) || N < 2 || barCount <= N + 1) continue;
        const label = `${N}d`;
        const priorHigh = rollingExtremePrior(highs, N, true);
        const priorLow = rollingExtremePrior(lows, N, false);
        for (let lb = 0; lb < effectiveLookback; lb++) {
          const t = barCount - 1 - lb;
          if (t < N + 1) break;
          const hi = priorHigh[t], hiPrev = priorHigh[t - 1];
          const lo = priorLow[t], loPrev = priorLow[t - 1];
          let dir: "up" | "down" | null = null;
          let levelVal = NaN;
          if (Number.isFinite(hi) && Number.isFinite(hiPrev) && closes[t] > hi && closes[t - 1] <= hiPrev) { dir = "up"; levelVal = hi; }
          else if (Number.isFinite(lo) && Number.isFinite(loPrev) && closes[t] < lo && closes[t - 1] >= loPrev) { dir = "down"; levelVal = lo; }
          if (!dir) continue;
          const distPct = (closes[t] - levelVal) / levelVal;
          const vr = volumeRatioAt(volumes, t);
          const score = Math.min(1, Math.abs(distPct) * 10 + (vr != null && vr >= 2 ? 0.2 : 0));
          if (score < minScore) break;
          crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "breakout", subtype: dir === "up" ? `New ${label} High` : `New ${label} Low`, status: "broke", direction: dir, candlesAgo: lb + 1, crossDate: dates[t], closeAtCross: closes[t], levelValueAtCross: levelVal, distancePct: distPct, score, volRatio: vr, scoreNote: "score = min(1, |break distance| × 10 + 0.2 volume-surge bonus when Vol× ≥ 2)", pairA: item.pairA, pairB: item.pairB });
          break; // most recent breakout per N
        }
      }
    }

    // Squeeze → expansion (Bollinger bandwidth compression then band break)
    if (scanSqueeze && barCount >= 60) {
      const { mean: sma20, sd: sd20 } = rollingMeanStd(closes, 20);
      const bw = closes.map((_, t) => (Number.isFinite(sma20[t]) && sma20[t] > 0 && Number.isFinite(sd20[t]) ? (4 * sd20[t]) / sma20[t] : NaN));
      const bwPct = new Array<number>(barCount).fill(NaN);
      for (let t = 0; t < barCount; t++) {
        if (!Number.isFinite(bw[t])) continue;
        const start = Math.max(0, t - 125);
        let below = 0, total = 0;
        for (let k = start; k <= t; k++) { const v = bw[k]; if (Number.isFinite(v)) { total++; if (v <= bw[t]) below++; } }
        if (total >= 40) bwPct[t] = (below / total) * 100;
      }
      for (let lb = 0; lb < effectiveLookback; lb++) {
        const t = barCount - 1 - lb;
        if (t < 20) break;
        const upBand = sma20[t] + 2 * sd20[t];
        const dnBand = sma20[t] - 2 * sd20[t];
        if (!Number.isFinite(upBand) || !Number.isFinite(dnBand)) continue;
        let hadSqueeze = false, minPct = 100;
        for (let s = Math.max(0, t - 10); s <= t - 1; s++) {
          if (Number.isFinite(bwPct[s]) && bwPct[s] <= squeezePctile) { hadSqueeze = true; if (bwPct[s] < minPct) minPct = bwPct[s]; }
        }
        if (!hadSqueeze) continue;
        let dir: "up" | "down" | null = null;
        let band = NaN;
        if (closes[t] > upBand) { dir = "up"; band = upBand; }
        else if (closes[t] < dnBand) { dir = "down"; band = dnBand; }
        if (!dir) continue;
        const distPct = (closes[t] - band) / band;
        const vr = volumeRatioAt(volumes, t);
        const tightBonus = Math.max(0, 1 - minPct / 100) * 0.5;
        const score = Math.min(1, tightBonus + Math.abs(distPct) * 10);
        if (score < minScore) break;
        crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "breakout", subtype: "Squeeze Breakout", status: "broke", direction: dir, candlesAgo: lb + 1, crossDate: dates[t], closeAtCross: closes[t], levelValueAtCross: band, distancePct: distPct, score, volRatio: vr, scoreNote: `score = min(1, tightness × 0.5 + |band-break distance| × 10); tightest bandwidth pctile in prior 10 bars = ${minPct.toFixed(0)}`, pairA: item.pairA, pairB: item.pairB });
        break; // most recent squeeze breakout
      }
    }

    // Chart-pattern breakouts (all 18 patterns, Charts' detector + sensitivity)
    let detected: ReturnType<typeof detectChartPatterns> = [];
    if (scanPatterns && barCount >= 40) {
      const ohlc = closes.map((c, t) => ({ time: dates[t], open: c, high: highs?.[t] ?? c, low: lows?.[t] ?? c, close: c }));
      detected = detectChartPatterns(ohlc as any, { sensitivity: patternSens, lookbackBars: 0, maxPatterns: 0 });
      for (const { pattern, trigger } of patternBreakouts(detected, closes, effectiveLookback, breakPctUi / 100)) {
        if (trigger.idx == null || trigger.direction == null) continue;
        const t = trigger.idx;
        const neck = (trigger.level ?? pattern.neckline) as number;
        if (!Number.isFinite(neck)) continue;
        if (pattern.confidence < minScore) continue;
        crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "pattern", subtype: pattern.label, status: "broke", pattern, direction: trigger.direction, candlesAgo: barCount - t, crossDate: dates[t], closeAtCross: closes[t], levelValueAtCross: neck, distancePct: (currentPrice - neck) / neck, score: pattern.confidence, volRatio: volumeRatioAt(volumes, t), target: pattern.target ?? null, scoreNote: `score = pattern confidence; level @ cross = trigger (neckline/boundary)${pattern.target != null ? `; measured-move target ${pattern.target.toFixed(2)}` : ""}`, pairA: item.pairA, pairB: item.pairB });
      }
    }

    // Patterns that broke the WRONG way within the lookback (failed).
    if (scanPatterns && includeCurrent) {
      const seen = new Set<string>();
      for (const p of detected) {
        const tr = patternTrigger(p, closes, breakPctUi / 100);
        if (tr.status !== "failed" || tr.idx == null || tr.direction == null || tr.idx < barCount - effectiveLookback) continue;
        const k = `${p.key}|${tr.idx}`; if (seen.has(k)) continue; seen.add(k);
        const lvl = (tr.level ?? p.neckline) as number;
        if (!Number.isFinite(lvl) || p.confidence < minScore) continue;
        crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, kind: "pattern", subtype: p.label, status: "failed", pattern: p, direction: tr.direction, candlesAgo: barCount - tr.idx, crossDate: dates[tr.idx], closeAtCross: closes[tr.idx], levelValueAtCross: lvl, distancePct: (currentPrice - lvl) / lvl, score: p.confidence, volRatio: volumeRatioAt(volumes, tr.idx), target: p.target ?? null, scoreNote: "failed = closed through the pattern's opposite boundary (against its expected direction)", pairA: item.pairA, pairB: item.pairB });
      }
    }

    // What's still in play (key items only — same budget as Charts' Main lines).
    if (includeCurrent) {
      const brokeRefs = new Set<any>(crossRows.filter((r) => r.ticker === item.ticker).map((r) => r.level ?? r.trendline).filter(Boolean));
      const push = (r: Omit<CrossResult, "ticker" | "name" | "currentPrice" | "candlesAgo" | "crossDate" | "closeAtCross" | "volRatio" | "pairA" | "pairB">) =>
        crossRows.push({ ticker: item.ticker, name: item.name || item.ticker, currentPrice, candlesAgo: null, crossDate: "", closeAtCross: NaN, volRatio: null, pairA: item.pairA, pairB: item.pairB, ...r });
      if (scanHorizontal && srLevels.length) {
        const k = selectKeyLevels(srLevels.filter((l: any) => l.type === "horizontal"), currentPrice);
        for (const [side, arr] of [["support", k.support], ["resistance", k.resistance]] as const) {
          for (const lv of arr as any[]) {
            if (brokeRefs.has(lv)) continue;
            push({ kind: "level", subtype: `Horizontal ${side}`, status: "intact", direction: "none", levelValueAtCross: lv.price, distancePct: (currentPrice - lv.price) / lv.price, score: lv.compositeScore, scoreNote: "intact key level (2 support + 2 resistance within 15% of price); Level = the level now", level: lv });
          }
        }
      }
      if (scanMacdSr) {
        const lastIdx = barCount - 1;
        for (const lv of macdSrLevels) {
          const score = macdSrLevelStrength(lv, lastIdx);
          if (score < minScore) continue;
          push({ kind: "level", subtype: `MACD ${lv.side}`, status: "intact", direction: "none", levelValueAtCross: lv.price, distancePct: (currentPrice - lv.price) / lv.price, score, scoreNote: `live MACD-cross level (anchored ${dates[lv.anchorIdx] ?? "?"}, held ${lastIdx - lv.createdIdx} bars); Level = the level now`, level: { ...lv, type: "macdsr", compositeScore: score, anchorDate: dates[lv.anchorIdx], createdDate: dates[lv.createdIdx] } });
        }
      }
      if (scanTrendlines) {
        for (const tl of topLines) {
          if (brokeRefs.has(tl) || tl.broken) continue;
          const v = getTrendlineValue(tl, barCount - 1);
          if (!Number.isFinite(v) || tl.compositeScore < minScore) continue;
          push({ kind: "trendline", subtype: `Trendline (${tl.kind})`, status: "intact", direction: "none", levelValueAtCross: v, distancePct: (currentPrice - v) / v, score: tl.compositeScore, scoreNote: "intact key trendline; Level = the line's value today", trendline: tl });
        }
      }
      if (scanPatterns && detected.length) {
        for (const { pattern: p, trigger } of selectKeyPatterns(detected, closes, { lookbackBars: effectiveLookback })) {
          if (trigger.status !== "forming" || p.confidence < minScore) continue;
          const b = patternBounds(p);
          const f = p.direction < 0 ? b.lower : b.upper;
          const trig = f ? f(barCount - 1) : (p.neckline as number);
          if (!Number.isFinite(trig)) continue;
          push({ kind: "pattern", subtype: p.label, status: "forming", pattern: p, direction: p.direction > 0 ? "up" : p.direction < 0 ? "down" : "none", levelValueAtCross: trig, distancePct: (currentPrice - trig) / trig, score: p.confidence, target: p.target ?? null, scoreNote: `forming — Level = breakout line today${p.target != null ? `; target ${p.target.toFixed(2)}` : ""}; Direction = expected` });
        }
      }
    }

    return { crossRows, det: { ticker: item.ticker, name: item.name || item.ticker, currentPrice, bars: barsForDetector, srLevels, topLevels, totalLevels: srLevels.length, trendlines, topLines, totalLines: trendlines.length, pairA: item.pairA, pairB: item.pairB, metric } };
  } catch (err: any) {
    return { crossRows, skipped: { ticker: item.ticker, reason: err?.message || "error" } };
  }
  return { crossRows };
}

/** The page's result order: freshest break first; intact/forming rows by distance; then score. */
export function sortCrossRows(rows: CrossResult[]): CrossResult[] {
  return rows.sort((a, b) => {
    const ca = a.candlesAgo ?? Infinity, cb = b.candlesAgo ?? Infinity;
    if (ca !== cb) return ca - cb;
    if (a.candlesAgo == null && b.candlesAgo == null) return Math.abs(a.distancePct) - Math.abs(b.distancePct);
    return b.score - a.score;
  });
}
