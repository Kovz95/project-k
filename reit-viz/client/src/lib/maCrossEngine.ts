// MA Crossover optimizer — per-name run (moved verbatim out of
// pages/MACrossoverOptimizer.tsx runOptimizer) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code: load + align one
// name's prices, build the sweep payload, run the sweep, return the row.
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { getGroupMedianByIndex } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { fetchInputSeries, filterByDateRange, defaultInputSelection, type InputSelection } from "@/lib/optimizerInputSeries";
import { benchmarkOnBars } from "@/lib/peerBenchmark";
import { weeklyDownsample, weeklyDownsamplePrices, mapWeeklyIndexToDaily } from "@/lib/weeklyDownsample";
import { periodRanges } from "@shared/periodBars";
import { finishRuleForDates, formingCount } from "@shared/formingPeriod";
import { sliceDateRange } from "@/lib/datePresets";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { SLOPE_SIGNAL_META, CROSSOVER_DEFS, PRICE_CROSS_DEFS, COMBO_DEFS, TRIPLE_DEFS, type MaSweepPayload, type MaSweepResult } from "@/lib/maSweep";

/** [start, end] positions of the sorted `dates` inside the range (end < start when none).
 *  sliceDateRange returns parallel arrays, not bounds — passing a bare string[] made every pair run empty. */
export function dateRangeBounds(dates: string[], range: any): { start: number; end: number } {
  const kept = sliceDateRange({ dates }, range).dates;
  if (!kept.length) return { start: 0, end: -1 };
  const start = dates.indexOf(kept[0]);
  return { start, end: start + kept.length - 1 };
}

export function isoWeekKey(dateStr: string): string {
  const a = new Date(dateStr + "T00:00:00Z");
  if (isNaN(a.getTime())) return dateStr;
  const t = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const r = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const e = Math.ceil(((t.getTime() - r.getTime()) / 864e5 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(e).padStart(2, "0")}`;
}

/** Each finished week's (or month's) highest high and lowest low, by the one period rule's periods
 *  (shared/periodBars.ts); the period still forming is left out (F1), as weeklyClose leaves it. */
export function weeklyHighLow(highs: number[], lows: number[], dates: string[], mode?: string): { highs: number[]; lows: number[] } {
  const freq = mode === "monthly" ? "monthly" : "weekly";
  const { start, end } = periodRanges(dates, freq, 0, highs.length);
  const outHighs: number[] = [];
  const outLows: number[] = [];
  for (let k = 0; k < start.length; k++) {
    let hi = -Infinity, lo = Infinity;
    for (let i = start[k]; i <= end[k]; i++) {
      if (highs[i] > hi) hi = highs[i];
      if (lows[i] < lo) lo = lows[i];
    }
    outHighs.push(hi);
    outLows.push(lo);
  }
  if (end.length && formingCount(dates[end[end.length - 1]], freq, finishRuleForDates(dates))) { outHighs.pop(); outLows.pop(); }
  return { highs: outHighs, lows: outLows };
}

/** Each finished week's (or month's) last price and its daily index: lib/weeklyDownsample weeklyDownsamplePrices. */
export function weeklyClose(prices: number[], dates: string[], mode?: string): { prices: number[]; weekIndex: number[] } {
  return weeklyDownsamplePrices(prices, dates, mode);
}

export interface PriceData {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  priceDates: string[];
  /** Metric input (docs/metric-expansion-plan.md M5): closes/highs/lows are the METRIC (the
   *  signal) carried onto price dates, and this is the traded adjusted close on the same
   *  dates — every return / P&L reads it. Absent on price inputs. */
  priceCloses?: number[];
}

export async function fetchTickerPriceData(
  ticker: string,
  dates: string[],
  dateRange: any,
  selection?: InputSelection
): Promise<PriceData | null> {
  const sel = selection ?? defaultInputSelection;
  // Metric input: signal on the metric, outcomes on price. (Before M5 the workbook branch
  // below returned the metric's values as `closes`, so every return was the metric's own
  // change — the metric was traded as if it were the price.)
  if (isMetricInput(sel)) {
    const s = await loadSignalSeries(ticker, sel, { dateRange: dateRange ?? null });
    return s
      ? { closes: s.signal, highs: s.signal.slice(), lows: s.signal.slice(), volumes: s.volumes, priceDates: s.dates, priceCloses: s.price }
      : null;
  }
  if (sel.kind !== "close") {
    const x = await fetchInputSeries(ticker, sel, { dateRange: dateRange ?? null });
    return x
      ? {
          closes: x.closes,
          highs: x.highs,
          lows: x.lows,
          volumes: x.volumes,
          priceDates: x.priceDates ?? (x as any).dates,
        }
      : null;
  }
  try {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(sel));
    const c = filterByDateRange(raw, dateRange ?? null);
    if (c.adjCloses.length > 0) {
      const n = c.adjCloses.length;
      const highs = new Array(n);
      const lows = new Array(n);
      for (let i = 0; i < n; i++) {
        const close = c.closes[i];
        const adj = c.adjCloses[i];
        const ratio = Number.isFinite(close) && close > 0 && Number.isFinite(adj) ? adj / close : 1;
        highs[i] = c.highs[i] * ratio;
        lows[i] = c.lows[i] * ratio;
      }
      return {
        closes: c.adjCloses,
        highs,
        lows,
        volumes: c.volumes ?? [],
        priceDates: (c as any).dates,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface MaCrossRunSettings {
  mode: string; pairTickerA: string; pairTickerB: string; dateRange: any; inputSelection: any; timeframeMode: string;
  frequency: string; returnBasis: string; peerLevel: string; scopeTypes: string[]; signalType: string; signalFamily: any;
  framaFC: number; framaSC: number; t3Vf: number; almaOffset: number; almaSigma: number; slopeLookback: number;
  indicatorSource: any; indicatorSourcePeriod: number; maType: any; legA: any; legB: any; returnMode: any;
  bandMin: number; bandMax: number; targetReturn: number; minHold: number;
}

/** One name's optimizer row, or null when it has too little data. */
export async function runMaCrossItem(
  meta: any,
  s: MaCrossRunSettings,
  ctx: { dates: string[]; combinedBasket: any; sweep: (payload: MaSweepPayload) => Promise<MaSweepResult | null | undefined> },
): Promise<any | null> {
  const { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel, scopeTypes,
    signalType, signalFamily, framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback, indicatorSource, indicatorSourcePeriod,
    maType, legA, legB, returnMode, bandMin, bandMax, targetReturn, minHold } = s;
  const { dates, combinedBasket } = ctx;
  try {
        let closes: number[], priceDates: string[], highs: number[], lows: number[];
        let volumes: number[] | null = null;
        let globalIndices: number[];
        // Metric runs (M5): the traded price, index-aligned with `closes` (null = price run).
        let pxCloses: number[] | null = null;
        const legAticker = mode === "pairCombo" ? meta.pairA : pairTickerA;
        const legBticker = mode === "pairCombo" ? meta.pairB : pairTickerB;
        if (mode === "pair" || mode === "pairCombo") {
          const ratio = await getYahooPairsRatio(legAticker, legBticker, dates);
          if (!ratio || ratio.indices.length < 252) return null;
          const ratioMap = new Map<number, number>();
          for (let a = 0; a < ratio.indices.length; a++) ratioMap.set(ratio.indices[a], ratio.prices[a]);
          const present: number[] = [];
          for (let a = 0; a < dates.length; a++) if (ratioMap.has(a)) present.push(a);
          const presentDates = present.map((a) => dates[a]);
          const slice = dateRangeBounds(presentDates, dateRange);
          const kept = slice ? present.slice(slice.start, slice.end + 1) : [];
          if (kept.length < 252) return null;
          closes = kept.map((a) => ratioMap.get(a) as number);
          priceDates = kept.map((a) => dates[a]);
          highs = closes.slice();
          lows = closes.slice();
          globalIndices = kept;
        } else {
          const data = combinedBasket
            ? await getBasketOhlc(combinedBasket, dateRange)
            : await fetchTickerPriceData(meta.ticker, dates, dateRange, inputSelection);
          if (!data || data.closes.length < 252) return null;
          closes = data.closes;
          priceDates = data.priceDates;
          highs = data.highs;
          lows = data.lows;
          volumes = data.volumes;
          pxCloses = !combinedBasket && (data as PriceData).priceCloses ? (data as PriceData).priceCloses! : null;
          const idxMap = new Map<string, number>();
          for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
          globalIndices = priceDates.map((d) => idxMap.get(d) ?? -1);
        }

        const dailyCloses = closes.slice();
        const dailyPx = pxCloses ? pxCloses.slice() : null;
        // The daily bars' places on the date axis: the bars forward returns are read on, whatever the signal's bars.
        const baseGlobal = globalIndices;
        let weekly: any = null;
        if ((timeframeMode === "weekly" || timeframeMode === "monthly") && mode !== "pair") {
          weekly = weeklyDownsample(
            { dates: priceDates, highs, lows, closes, adjCloses: closes },
            timeframeMode
          );
          if (weekly.closes.length < (timeframeMode === "monthly" ? 24 : 52)) return null;
          if (volumes) {
            const wv = new Array(weekly.dailyIndexMap.length);
            let prevIdx = -1;
            for (let h = 0; h < weekly.dailyIndexMap.length; h++) {
              const di2 = weekly.dailyIndexMap[h];
              let acc = 0;
              for (let a = prevIdx + 1; a <= di2; a++) acc += volumes[a] || 0;
              wv[h] = acc;
              prevIdx = di2;
            }
            volumes = wv;
          }
          closes = weekly.closes;
          priceDates = weekly.dates;
          highs = weekly.highs;
          lows = weekly.lows;
          if (pxCloses) { const px = pxCloses; pxCloses = weekly.dailyIndexMap.map((r: number) => px[r]); }
          globalIndices = weekly.dailyIndexMap.map((r: number) => globalIndices[r] ?? -1);
        }
        const baseSeries = weekly ? dailyCloses : closes;
        const mapHit = (i: number) => (weekly ? mapWeeklyIndexToDaily(weekly, i) : i);

        let workClose: number[],
          workHigh: number[],
          workLow: number[],
          workVol: number[] | null = null,
          workDates: string[],
          workGlobal: number[];
        let wodWeekly: any = null;
        let wodHighLow: any = null;
        if (frequency === "weekly") {
          const wc = weeklyClose(closes, priceDates);
          const whl = weeklyHighLow(highs, lows, priceDates);
          workClose = wc.prices;
          workHigh = whl.highs;
          workLow = whl.lows;
          workDates = wc.weekIndex.map((r) => priceDates[r] ?? "");
          workGlobal = wc.weekIndex.map((r) => globalIndices[r] ?? -1);
          if (pxCloses) { const px = pxCloses; pxCloses = wc.weekIndex.map((r) => px[r]); }
          if (volumes) {
            const wv = new Array(wc.weekIndex.length);
            let prevIdx = -1;
            for (let a = 0; a < wc.weekIndex.length; a++) {
              const wi = wc.weekIndex[a];
              let acc = 0;
              for (let c = prevIdx + 1; c <= wi; c++) acc += volumes[c] || 0;
              wv[a] = acc;
              prevIdx = wi;
            }
            workVol = wv;
          }
          if (workClose.length < 60) return null;
        } else if (frequency.endsWith("_on_daily")) {
          workClose = closes;
          workHigh = highs;
          workLow = lows;
          workVol = volumes;
          workDates = priceDates;
          workGlobal = globalIndices;
          const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
          wodWeekly = weeklyClose(closes, priceDates, wodMode);
          wodHighLow = weeklyHighLow(highs, lows, priceDates, wodMode);
          if (wodWeekly.prices.length < (wodMode ? 24 : 60)) return null;
        } else {
          workClose = closes;
          workHigh = highs;
          workLow = lows;
          workVol = volumes;
          workDates = priceDates;
          workGlobal = globalIndices;
        }
        const barMultiplier = frequency === "weekly" ? 5 : frequency === "monthly" ? 21 : 1;
        const sigPrices = workClose;

        // Two axes: `benchmark` on the signal's bars (the Hit Conditions' price context), `benchmarkBase` on the
        // daily bars the sweep reads forward returns on (lib/peerBenchmark).
        let benchmark: number[] | null = null;
        let benchmarkBase: number[] | null = null;
        if (returnBasis === "relative") {
          const peerVal = meta[peerLevel];
          if (peerVal && peerVal.trim() !== "")
            try {
              const peerSeries = await getGroupMedianByIndex(peerLevel, peerVal, meta.ticker, "median");
              benchmarkBase = benchmarkOnBars(peerSeries, baseGlobal);
              const aligned = globalIndices.map((h) => {
                if (h < 0) return NaN;
                const v = peerSeries[h];
                return Number.isFinite(v) ? v : NaN;
              });
              if (frequency === "weekly" || frequency === "monthly") {
                const wk: number[] = [];
                let cur = "";
                let last = NaN;
                let started = false;
                for (let a = 0; a < aligned.length; a++) {
                  const key = frequency === "monthly" ? (priceDates[a] || "").slice(0, 7) : isoWeekKey(priceDates[a]);
                  if (key !== cur) {
                    if (started) wk.push(last);
                    cur = key;
                    started = true;
                  }
                  if (Number.isFinite(aligned[a])) last = aligned[a];
                }
                if (started) wk.push(last);
                // The week (month) still forming is left out, as weeklyClose leaves it out of the stock's closes.
                if (wk.length && formingCount(priceDates[aligned.length - 1], frequency, finishRuleForDates(priceDates))) wk.pop();
                benchmark = wk;
              } else benchmark = aligned;
              if (benchmark) {
                let carry = NaN;
                for (let a = 0; a < benchmark.length; a++)
                  if (Number.isFinite(benchmark[a])) carry = benchmark[a];
                  else benchmark[a] = carry;
              }
            } catch {
              benchmark = null;
              benchmarkBase = null;
            }
        }

        const payload: MaSweepPayload = {
          scopeTypes, signalType, signalFamily, frequency: frequency as string, weekly,
          baseSeries, sigPrices, workClose, workHigh, workLow, wodWeekly, wodHighLow,
          framaFC, framaSC, t3Vf, almaOffset, almaSigma, slopeLookback,
          indicatorSource, indicatorSourcePeriod, maType, legA, legB,
          returnMode, bandMin, bandMax, targetReturn, minHold, benchmark: benchmarkBase, barMultiplier,
          // Outcomes on price, on baseSeries' axis (the daily price either way: baseSeries is
          // the pre-resample daily closes when weekly, else the unresampled closes).
          ...(dailyPx ? { priceCloses: dailyPx } : {}),
        };
        const sweep = await ctx.sweep(payload);
        if (!sweep) return null;
        const { configs, bestCategoryKey, bestScore: sweepBestScore, currentSignal,
          currentSignalByConfig, currentValueByConfig, currentDetailByConfig } = sweep;
        const allDefs: Record<string, { label: string; description: string }> = {
          ...CROSSOVER_DEFS,
          ...PRICE_CROSS_DEFS,
          ...COMBO_DEFS,
          ...TRIPLE_DEFS,
          ...Object.fromEntries(
            Object.entries(SLOPE_SIGNAL_META).map(([k, v]) => [k, { label: v.label, description: v.description }])
          ),
        };

        const priceContext = {
          // Metric runs: the Hit Conditions features / outcomes read PRICE on the work axis.
          prices: pxCloses ?? sigPrices,
          highs: workHigh,
          lows: workLow,
          volumes: workVol,
          dates: workDates,
          globalIndices: workGlobal,
          benchmarkPrices: benchmark,
          mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
          pairLegA: mode === "pair" || mode === "pairCombo" ? legAticker : undefined,
          pairLegB: mode === "pair" || mode === "pairCombo" ? legBticker : undefined,
        };
        return {
          ticker: meta.ticker,
          name: meta.name,
          configs,
          bestCategory: allDefs[bestCategoryKey]?.label ?? bestCategoryKey,
          bestScore: sweepBestScore,
          currentSignal,
          currentSignalByConfig,
          currentValueByConfig,
          currentDetailByConfig,
          priceContext,
        };
  } catch {
    return null;
  }
}

// ── Current-signal reading (the page's "Screen this config" view and its alert) ──

/** Current-signal labels that mean "crossed within the engine's look-back"
 *  (63 bars for MA crossover, 21 for price × MA, combo state changes) rather
 *  than a standing above/below state. Slope / indicator families report the
 *  current slope sign only — no freshness there. */
const FRESH_SIGNAL_MARKERS = ["Golden Cross", "Death Cross", "Price Cross Above", "Price Cross Below", "Combo Bull", "Combo Bear", "Turned Above 3", "Turned Below 3", "Stack Formed"];
export const isFreshSignal = (s: string) => FRESH_SIGNAL_MARKERS.some((m) => s.includes(m));
export const hasFreshInfo = (signalType: string) =>
  signalType === "crossover" || signalType === "price_cross" || signalType === "combo" || signalType === "triple_price" || signalType === "ma_stack";

export const maSignalDirection = (s: string) =>
  !s || s === "None"
    ? "neutral"
    : s.includes("Combo Bull") || s.includes("Combo On")
    ? "buy"
    : s.includes("Combo Bear") || s.includes("Combo Off")
    ? "short"
    : s.includes("Golden") || s.includes("Above") || s.includes("Bullish") || s.includes("Slope Up") || s.includes("Curvature Up")
    ? "buy"
    : s.includes("Death") || s.includes("Below") || s.includes("Bearish") || s.includes("Slope Down") || s.includes("Curvature Down")
    ? "short"
    : "neutral";
