// RSI Regime optimizer — per-name run (moved verbatim out of
// pages/RSIRegimeOptimizer.tsx handleRunOptimizer) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code. With `ctx.sweep` it
// returns the page's row; with a `screen` spec it also returns the exact-config
// firing info ("Screen this config"). The alert passes no sweep: it needs only
// the firing pass, on the same series.
import { filterByDateRange } from "@/lib/optimizerInputSeries";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample as resampleWeekly, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { RSI_CATEGORIES, computeRSI, classifyRSIZone, rsiWarmup, HOURLY_BARS_PER_DAY, type RsiSweepPayload, type RsiSweepResult } from "@/lib/rsiRegimeSweep";
import { loadHourlyAdjusted } from "@/lib/hourlyRsiData";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// "Screen" re-runs the sweep on the current Optimize scope in the config's
// signal mode (the RSI kernel sweeps its fixed period/OS/OB grid and cannot
// take a single config) and records, per ticker, when the EXACT config last
// fired (cheap single-config RSI pass on the same series the kernel used) so
// the table can be filtered to names firing now. In-memory only.
export type FiringInfo = {
  barsAgo: number | null;
  lastDate: string | null;
  signals: { date: string; direction: "up" | "down" }[];
};

export const MAX_HANDOFF_SIGNALS = 300;

export function buildFiringInfo(sigs: { index: number; direction: string }[], dates: string[]): FiringInfo {
  const sorted = [...sigs].filter((s) => s.index >= 0 && s.index < dates.length).sort((a, b) => a.index - b.index);
  const last = sorted[sorted.length - 1];
  const dir = (d: string): "up" | "down" => (d === "buy" || d === "long" || d === "up" ? "up" : "down");
  return {
    barsAgo: last ? dates.length - 1 - last.index : null,
    lastDate: last ? dates[last.index] ?? null : null,
    signals: sorted.slice(-MAX_HANDOFF_SIGNALS).map((s) => ({ date: dates[s.index], direction: dir(s.direction) })).filter((s) => !!s.date),
  };
}

export type FiringFilter = "all" | "today" | "recent";
export function firingMatches(info: FiringInfo | undefined, arrowToday: boolean, filter: FiringFilter, bars: number): boolean {
  if (filter === "all") return true;
  if (!info) return arrowToday; // no Screen data for this row → fall back to the Current Signal column
  if (info.barsAgo === null) return false;
  return filter === "today" ? info.barsAgo === 0 : info.barsAgo <= Math.max(0, bars);
}

export const RSI_TRANSITIONS = ["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"];

/** Signal indices of ONE RSI config/category on an RSI series (mirrors handleEvaluate's detection). */
export function detectRsiCategorySignals(rsiValues: (number | null)[], category: string, os: number, ob: number, startIdx: number): { index: number; direction: string }[] {
  const out: { index: number; direction: string }[] = [];
  const direction = RSI_CATEGORIES[category as keyof typeof RSI_CATEGORIES]?.direction ?? "buy";
  if (RSI_TRANSITIONS.includes(category)) {
    for (let d = startIdx + 1; d < rsiValues.length; d++) {
      const cur = rsiValues[d], prev = rsiValues[d - 1];
      if (cur === null || prev === null) continue;
      const fired =
        (category === "enter_oversold" && cur <= os && prev > os) ||
        (category === "exit_oversold" && cur > os && prev <= os) ||
        (category === "enter_overbought" && cur >= ob && prev < ob) ||
        (category === "exit_overbought" && cur < ob && prev >= ob);
      if (fired) out.push({ index: d, direction });
    }
  } else {
    let prevZone: string | null = null;
    for (let d = startIdx; d < rsiValues.length; d++) {
      const v = rsiValues[d];
      if (v === null) continue;
      const zone = classifyRSIZone(v, os, ob);
      if (prevZone !== null && zone !== prevZone && zone === category) out.push({ index: d, direction });
      prevZone = zone;
    }
  }
  return out;
}

export const getBasketOhlc = getBasketOhlcFn as any;

export const fetchWorkbookSeriesForTicker = fetchWorkbookSeriesForTickerFn as any;

export interface RsiScreenSpec { period: number; os: number; ob: number; category: string; label: string }
export interface RsiRunSettings {
  runMode: string; pairTickerA: string; pairTickerB: string; dateRange: any; inputSelection: any; frequency: string; resampleMode: string;
  returnMode: any; bandMin: number; bandMax: number; targetReturn: number; runSignalMode: string;
}

/** One name: the page's optimizer row (when ctx.sweep is given) and the
 *  exact-config firing info (when `screen` is given); null = too little data. */
export async function runRsiRegimeItem(
  ticker: any,
  s: RsiRunSettings,
  screen: RsiScreenSpec | null,
  ctx: { dates: string[]; combinedBasket: any; sweep?: (payload: RsiSweepPayload) => Promise<RsiSweepResult | null | undefined> },
): Promise<{ slot: any | null; firing: FiringInfo | null } | null> {
  const { runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, returnMode, bandMin, bandMax, targetReturn, runSignalMode } = s;
  const { dates, combinedBasket } = ctx;
  let firing: FiringInfo | null = null;
  try {
        // ── Hourly pilot (docs/frequency-coverage-plan.md "Hourly"): H = RSI on adjusted 60-minute
        // closes; D/H = the daily RSI projected onto the hourly bars from each day's close. Forward
        // horizons keep their calendar labels in hourly bars (1W = 35). Single names only.
        if (frequency === "hourly" || frequency === "daily_on_hourly") {
          if (runMode === "pair" || runMode === "pairCombo") return null;
          const h = await loadHourlyAdjusted(ticker.ticker);
          if (!h || h.closes.length < 700) return null;
          const proj = frequency === "daily_on_hourly";
          const expanded = proj ? ({ prices: h.dailyCloses, weekIndex: h.dayIndex } as any) : null;
          const payload: RsiSweepPayload = {
            prices: h.closes, computePrices: h.closes, weeklyExpanded: expanded, weekly: null,
            freqForCalc: frequency, freqForResample: "daily",
            signalMode: runSignalMode, returnMode, bandMin, bandMax, targetReturn,
            barsPerDay: HOURLY_BARS_PER_DAY,
          };
          const sweep = ctx.sweep ? await ctx.sweep(payload) : null;
          if (ctx.sweep && !sweep) return null;
          if (screen) {
            const rsiValues = proj
              ? (expandWeeklyToDaily(computeRSI(h.dailyCloses, screen.period).map((v) => (v === null ? NaN : v)), h.dayIndex, h.closes.length) as number[]).map((v) => (Number.isNaN(v) ? null : v))
              : computeRSI(h.closes, screen.period);
            const sigs = detectRsiCategorySignals(rsiValues, screen.category, screen.os, screen.ob, rsiWarmup(screen.period, frequency, "daily"));
            firing = buildFiringInfo(sigs, h.dates);
          }
          if (!sweep) return { slot: null, firing };
          return { firing, slot: {
            ticker: ticker.ticker,
            name: ticker.name,
            configs: sweep.configs,
            bestCategory: RSI_CATEGORIES[sweep.bestConfig.bestCategory as keyof typeof RSI_CATEGORIES]?.label ?? sweep.bestConfig.bestCategory,
            bestScore: sweep.bestConfig.bestScore,
            currentSignal: sweep.currentSignal,
            currentRSI: sweep.currentRSI,
            priceContext: {
              prices: h.closes, highs: h.closes.slice(), lows: h.closes.slice(), volumes: null,
              dates: h.dates, globalIndices: h.dates.map((_, i) => i), benchmarkPrices: null, mode: "single",
              bar: "hourly", // session dates repeat across a day's 7 bars — Hit Conditions can't infer it
            },
          } };
        }
        let globalIndices: number[], prices: number[];
        let ownDates: string[] | null = null;
        /** Metric runs: the traded price aligned to `prices` (the metric). Null = price run. */
        let priceCloses: number[] | null = null;

        if (runMode === "pair" || runMode === "pairCombo") {
          const legA = runMode === "pairCombo" ? ticker.pairA : pairTickerA;
          const legB = runMode === "pairCombo" ? ticker.pairB : pairTickerB;
          const ratio = await getYahooPairsRatio(legA, legB, dates);
          if (!ratio || ratio.indices.length < 252) return null;
          const filteredIdx: number[] = [];
          const filteredPrices: number[] = [];
          for (let k = 0; k < ratio.indices.length; k++) {
            const d = dates[ratio.indices[k]] || "";
            if (d >= dateRange.start && d <= dateRange.end) {
              filteredIdx.push(ratio.indices[k]);
              filteredPrices.push(ratio.prices[k]);
            }
          }
          if (filteredIdx.length < 252) return null;
          globalIndices = filteredIdx;
          prices = filteredPrices;
        } else if (combinedBasket) {
          const bar = await getBasketOhlc(combinedBasket, dateRange);
          if (!bar || (bar as any).closes.length < 252) return null;
          const dateMap = new Map<string, number>();
          for (let x = 0; x < dates.length; x++) dateMap.set(dates[x], x);
          globalIndices = [];
          prices = [];
          for (let x = 0; x < (bar as any).priceDates.length; x++) {
            const idx = dateMap.get((bar as any).priceDates[x]) ?? -1;
            if (idx >= 0) {
              globalIndices.push(idx);
              prices.push((bar as any).closes[x]);
            }
          }
          if (globalIndices.length < 252) return null;
        } else {
          globalIndices = [];
          prices = [];
          const dateMap = new Map<string, number>();
          for (let m = 0; m < dates.length; m++) dateMap.set(dates[m], m);
          // A price-only name keeps every bar on its own dates; the bar's position stands in for the axis index.
          const priceOnly = await isPriceOnlyName(ticker.ticker);

          if (isMetricInput(inputSelection)) {
            // Signal on the metric (carried onto price dates, no lookahead), outcomes on PRICE
            // (docs/metric-expansion-plan.md §1.7). The old path fed the metric in as the traded price.
            const ss = await loadSignalSeries(ticker.ticker, inputSelection, { dateRange, minBars: 252 });
            if (!ss) return null;
            priceCloses = [];
            const kept: string[] = [];
            for (let x = 0; x < ss.dates.length; x++) {
              const idx = priceOnly ? x : dateMap.get(ss.dates[x]);
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push(ss.signal[x]);
                priceCloses.push(ss.price[x]);
                kept.push(ss.dates[x]);
              }
            }
            if (priceOnly) ownDates = kept;
          } else if (inputSelection.kind === "workbook") {
            const series = await fetchWorkbookSeriesForTicker(ticker.ticker, inputSelection, {
              dateRange,
            });
            if (!series || (series as any).closes.length < 252) return null;
            for (let x = 0; x < (series as any).closes.length; x++) {
              const idx = priceOnly ? x : dateMap.get((series as any).priceDates[x] ?? "");
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push((series as any).closes[x]);
              }
            }
            if (priceOnly) ownDates = (series as any).priceDates.slice(0, prices.length);
          } else {
            const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker.ticker), priceVariantOf(inputSelection));
            if (!raw || (raw as any).adjCloses.length < 252) return null;
            const filtered = (filterByDateRange as any)(raw, dateRange);
            if (!filtered || filtered.adjCloses.length < 252) return null;
            const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
            for (let j = 0; j < filtered.adjCloses.length; j++) {
              const idx = priceOnly ? j : dateMap.get(filteredDates[j]);
              if (idx != null && idx >= 0) {
                globalIndices.push(idx);
                prices.push(filtered.adjCloses[j]);
              }
            }
            if (priceOnly) ownDates = filteredDates;
          }
          if (globalIndices.length < 252) return null;
        }

        const tickerDates = ownDates ?? globalIndices.map((idx) => dates[idx] || "");
        const freqForCalc =
          runMode === "pair" || runMode === "pairCombo" ? "daily" : (frequency as string);
        const freqForResample =
          runMode === "pair" || runMode === "pairCombo" ? "daily" : resampleMode;
        const weekly = (resampleWeekly as any)(
          { dates: tickerDates, closes: prices, adjCloses: prices },
          freqForResample
        ) as any;
        const rawPrices = prices;
        let weeklyExpanded: (number | null)[] | null = null;
        let computePrices: number[];
        if (freqForCalc.endsWith("_on_daily")) {
          // weeklyDownsamplePrices, NOT the OHLCV downsampler: this needs the
          // { prices, weekIndex } shape (the old call produced garbage and W/D
          // silently yielded zero signals).
          weeklyExpanded = weeklyDownsamplePrices(prices, tickerDates, freqForCalc === "monthly_on_daily" ? "monthly" : undefined) as any;
          computePrices = prices;
        } else {
          computePrices = (weekly as any).closes as number[];
        }
        const minLen = freqForResample === "weekly" ? 52 : freqForResample === "monthly" ? 24 : 252;
        if (
          (freqForCalc.endsWith("_on_daily") ? prices.length : computePrices.length) < minLen
        )
          return null;

        const payload: RsiSweepPayload = {
          prices, computePrices, weeklyExpanded, weekly,
          freqForCalc, freqForResample: freqForResample as string,
          signalMode: runSignalMode, returnMode, bandMin, bandMax, targetReturn,
          ...(priceCloses ? { priceCloses } : {}),
        };
        const sweep = ctx.sweep ? await ctx.sweep(payload) : null;
        if (ctx.sweep && !sweep) return null;
        if (screen) {
          // Exact-config RSI pass on the same series the kernel used → last-fired bar + dated entries.
          let rsiValues: (number | null)[];
          let barDates: string[];
          if (freqForCalc.endsWith("_on_daily") && weeklyExpanded) {
            const wRsi = computeRSI((weeklyExpanded as any).prices, screen.period);
            rsiValues = (expandWeeklyToDaily(
              wRsi.map((v: number | null) => (v === null ? NaN : v)),
              (weeklyExpanded as any).weekIndex,
              prices.length,
            ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
            barDates = tickerDates;
          } else {
            rsiValues = computeRSI(computePrices, screen.period);
            barDates = freqForResample === "daily" ? tickerDates : ((weekly as any).dates as string[]) ?? tickerDates;
          }
          const sigs = detectRsiCategorySignals(rsiValues, screen.category, screen.os, screen.ob, rsiWarmup(screen.period, freqForCalc, freqForResample as string));
          firing = buildFiringInfo(sigs, barDates);
        }

        if (!sweep) return { slot: null, firing };
        const { configs, bestConfig, currentSignal } = sweep;
        // Hit conditions read PRICE features: on a metric run that is the traded price.
        const ctxPrices = priceCloses ?? rawPrices;
        const priceContext = {
          prices: ctxPrices,
          highs: ctxPrices.slice(),
          lows: ctxPrices.slice(),
          volumes: null,
          dates: tickerDates,
          globalIndices: globalIndices.slice(),
          benchmarkPrices: null,
          mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
          pairLegA:
            runMode === "pairCombo"
              ? ticker.pairA
              : runMode === "pair"
              ? pairTickerA
              : undefined,
          pairLegB:
            runMode === "pairCombo"
              ? ticker.pairB
              : runMode === "pair"
              ? pairTickerB
              : undefined,
        };

        return { firing, slot: {
          ticker: ticker.ticker,
          name: ticker.name,
          configs,
          bestCategory:
            RSI_CATEGORIES[bestConfig.bestCategory as keyof typeof RSI_CATEGORIES]?.label ??
            bestConfig.bestCategory,
          bestScore: bestConfig.bestScore,
          currentSignal,
          currentRSI: sweep.currentRSI,
          priceContext,
        } };
  } catch {
    return null;
  }
}
