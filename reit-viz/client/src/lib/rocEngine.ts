// ROC optimizer — Grid Search per-name working series + "Screen this config"
// firing, moved verbatim out of pages/ROCOptimizer.tsx (runGridSearch's
// runItem) so the page and its nightly alert (server/alerts/adapters.ts) run
// the same code. The screen's firing comes from the grid-of-one sweep's dated
// bull/bear entries (firingFromDates).
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { finishRuleForDates, formingCount, type FinishRule } from "@shared/formingPeriod";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { type GridCombo, type CategoryResult, type RocConfig, type RocGridSweepPayload, type RocSweepPayload, type RocSweepResult } from "@/lib/rocSweep";
import { SIGNAL_META } from "@/lib/rocSignalDetect";
import { getGroupMedianByIndex } from "@/lib/dataService";
import { filterByDateRange, fetchInputSeries, pairInRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { defaultInputSelection } from "@/lib/optimizerInputSeries";
import { downsampleWeekly, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { benchmarkOnBars } from "@/lib/peerBenchmark";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { HOURLY_BARS_PER_DAY, isHourlyFrequency, loadHourlyOhlc } from "@/lib/hourlyBars";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// ROC result rows already carry dated signals (CategoryResult.signalDates,
// kept by the persisted slim copy), so "Plot" hands off the built-in `roc`
// indicator(s) plus those entries with no recompute. "Screen" runs the Grid
// Search kernel (which takes a config LIST) on the current Optimize scope with
// exactly ONE config; the GridCombo bull/bear dates give per-ticker firing
// info for the "Firing now" filter. In-memory only.
export type FiringInfo = {
  barsAgo: number | null;
  lastDate: string | null;
  signals: { date: string; direction: "up" | "down" }[];
};

export type FiringFilter = "all" | "today" | "recent";

export const MAX_HANDOFF_SIGNALS = 300;

export function firingMatches(info: FiringInfo | undefined, arrowToday: boolean, filter: FiringFilter, bars: number): boolean {
  if (filter === "all") return true;
  if (!info) return arrowToday; // no dated signals for this row
  if (info.barsAgo === null) return false;
  return filter === "today" ? info.barsAgo === 0 : info.barsAgo <= Math.max(0, bars);
}

/** Weekday count from `dateStr` to today (fallback "bars ago" when the working axis is not in memory). */
export function weekdaysSince(dateStr: string): number | null {
  const d = new Date(dateStr + "T00:00:00Z");
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  let n = 0;
  for (let t = d.getTime() + 864e5; t <= today; t += 864e5) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** FiringInfo from a dated-signal list (result rows / grid combos) against the working date axis when available. */
export function firingFromDates(dated: { date: string; direction: "up" | "down" }[], axisDates?: string[] | null): FiringInfo {
  const sorted = [...dated].filter((s) => !!s.date).sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted[sorted.length - 1];
  let barsAgo: number | null = null;
  if (last) {
    const idx = axisDates && axisDates.length ? axisDates.lastIndexOf(last.date) : -1;
    barsAgo = idx >= 0 && axisDates ? axisDates.length - 1 - idx : weekdaysSince(last.date);
  }
  return { barsAgo, lastDate: last?.date ?? null, signals: sorted.slice(-MAX_HANDOFF_SIGNALS) };
}

/** The projected bars' weeks (months): each one's last close and the daily bar it ends on, finished periods only.
 *  This was the page's own copy, which grouped as the one period rule does (held to it on 800 series, 2026-12-28)
 *  but kept the week still forming: a cross made mid-week then sat on the newest bar, moved a bar forward each day
 *  and could vanish, and a nightly screen saved on these bars posted it again each night. It is the shared
 *  resampler now (lib/weeklyDownsample weeklyDownsamplePrices), as RSI Regime's projected bars are. `finish`: the
 *  rule's own (a test's fixed today; null keeps the forming one). */
export function downsampleWeeklyLocal(prices: number[], dates: string[], mode?: string, finish?: FinishRule | null): { prices: number[]; weekIndex: number[] } {
  return weeklyDownsamplePrices(prices, dates, mode, finish);
}

// A pair's ratio inside the page's date range: lib/optimizerInputSeries pairInRange (the page read a pair on every
// day both legs have, whatever range was picked, until 2026-12-28). Re-exported: this page's Evaluate imports it here.
export { pairInRange };

export async function fetchTickerPriceData(
  ticker: string,
  dates: string[],
  dateRange: any,
  inputSel: any
): Promise<{ closes: number[]; priceDates: string[]; highs: number[]; lows: number[]; volumes: number[]; priceCloses?: number[] } | null> {
  const sel = inputSel ?? defaultInputSelection;
  // Metric input (docs/metric-expansion-plan.md M5): closes/highs/lows = the metric (signal)
  // carried onto price dates; priceCloses = the traded adjusted close on those dates. Before
  // M5 the workbook branch below returned the metric as `closes`, so returns were the
  // metric's own changes.
  if (isMetricInput(sel)) {
    const s = await loadSignalSeries(ticker, sel, { dateRange: dateRange ?? null });
    return s
      ? { closes: s.signal, priceDates: s.dates, highs: s.signal.slice(), lows: s.signal.slice(), volumes: s.volumes, priceCloses: s.price }
      : null;
  }
  if (sel.kind !== "close") {
    const result = await fetchInputSeries(ticker, sel, { dateRange: dateRange ?? null });
    return result
      ? {
          closes: result.closes,
          priceDates: result.priceDates,
          highs: result.highs,
          lows: result.lows,
          volumes: result.volumes,
        }
      : null;
  }
  try {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(sel));
    const filtered = filterByDateRange(raw, dateRange ?? null);
    if (filtered.adjCloses.length > 0) {
      const n = filtered.adjCloses.length;
      const highs = new Array(n);
      const lows = new Array(n);
      for (let i = 0; i < n; i++) {
        const c = filtered.closes[i];
        const ac = filtered.adjCloses[i];
        const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
        highs[i] = filtered.highs[i] * ratio;
        lows[i] = filtered.lows[i] * ratio;
      }
      return {
        closes: filtered.adjCloses,
        priceDates: filtered.dates,
        highs,
        lows,
        volumes: filtered.volumes ?? [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface RocRunSettings {
  mode: string; pairTickerA: string; pairTickerB: string; dateRange: any; inputSelection: any; timeframeMode: string;
  frequency: string; returnBasis: string; peerLevel: string;
}

/** One name's Grid Search working series (null = skipped, as the page skips it). */
export async function loadRocWork(
  ticker: any,
  s: RocRunSettings,
  ctx: { dates: string[]; combinedBasket: any },
): Promise<{ workingCloses: number[]; workingDates: string[]; rawCloses: number[]; downsampled: any; weeklyData: { prices: number[]; weekIndex: number[] } | null; benchmarkSeries: number[] | null; benchmarkBase?: number[] | null; effectiveFreq: string; priceCloses?: number[] } | null> {
  const { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel } = s;
  const { dates, combinedBasket } = ctx;
  const legA = mode === "pairCombo" ? ticker.pairA : pairTickerA;
  const legB = mode === "pairCombo" ? ticker.pairB : pairTickerB;
  try {
        // Hourly path (lib/hourlyBars): a single name's adjusted 60-minute closes in place of daily
        // bars; no peer-relative basis (the peer median is daily) and no metric (no hourly series).
        if (isHourlyFrequency(frequency)) {
          if (mode === "pair" || mode === "pairCombo" || combinedBasket || isMetricInput(inputSelection)) return null;
          const h = await loadHourlyOhlc(ticker.ticker, dateRange);
          if (!h || h.closes.length < 700) return null;
          const downsampled = downsampleWeekly({ dates: h.labels, closes: h.closes, adjCloses: h.closes, volumes: undefined }, "daily");
          return { workingCloses: h.closes, workingDates: h.labels, rawCloses: h.closes, downsampled, weeklyData: null, benchmarkSeries: null, effectiveFreq: "daily" };
        }
        let closes: number[], priceDates: string[], globalIndexMap: number[];
        // Metric runs (M5): daily traded price aligned with `closes`; null on price runs.
        let priceCloses: number[] | null = null;

        if (mode === "pair" || mode === "pairCombo") {
          const ratio = await getYahooPairsRatio(legA, legB, dates);
          if (!ratio || ratio.indices.length < 252) {
            return null;
          }
          const idxMap = new Map<number, number>();
          for (let j = 0; j < ratio.indices.length; j++) idxMap.set(ratio.indices[j], ratio.prices[j]);
          const validIdxs: number[] = [];
          for (let j = 0; j < dates.length; j++) if (idxMap.has(j)) validIdxs.push(j);
          if (validIdxs.length < 252) {
            return null;
          }
          // Too few days left in the range is caught below, as for a name.
          const inRange = pairInRange(validIdxs, validIdxs.map((j) => idxMap.get(j)!), dates, dateRange);
          closes = inRange.closes;
          priceDates = inRange.priceDates;
          globalIndexMap = inRange.globalIndexMap;
        } else {
          const priceData = combinedBasket
            ? await getBasketOhlc(combinedBasket, dateRange)
            : await fetchTickerPriceData(ticker.ticker, dates, dateRange, inputSelection);
          if (!priceData || priceData.closes.length < 252) {
            return null;
          }
          closes = priceData.closes;
          priceDates = priceData.priceDates;
          if (!combinedBasket && (priceData as any).priceCloses) priceCloses = (priceData as any).priceCloses as number[];
          const dateIdxMap = new Map<string, number>();
          for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
          globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
        }

        const effectiveFreq =
          mode === "pair" || mode === "pairCombo" ? "daily" : timeframeMode;
        const downsampled = downsampleWeekly(
          { dates: priceDates, closes, adjCloses: closes, volumes: undefined },
          effectiveFreq
        );
        const rawCloses = closes;
        const minBars = effectiveFreq === "weekly" ? 52 : effectiveFreq === "monthly" ? 24 : 252;
        if (downsampled.closes.length < minBars) {
          return null;
        }

        let workingCloses: number[];
        let workingDates: string[];
        let weeklyData: { prices: number[]; weekIndex: number[] } | null = null;

        if (effectiveFreq === "weekly" || effectiveFreq === "monthly") {
          workingCloses = downsampled.closes;
          workingDates = downsampled.dates;
        } else if (frequency.endsWith("_on_daily")) {
          workingCloses = closes;
          workingDates = priceDates;
          weeklyData = downsampleWeeklyLocal(closes, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
          if (weeklyData.prices.length < (frequency === "monthly_on_daily" ? 24 : 60)) {
            return null;
          }
        } else {
          workingCloses = closes;
          workingDates = priceDates;
        }

        // Two axes: `benchmarkSeries` on the working bars, `benchmarkBase` on rawCloses' daily bars, which the
        // sweep reads forward returns on in every frequency (lib/peerBenchmark).
        let benchmarkSeries: number[] | null = null;
        let benchmarkBase: number[] | null = null;
        if (returnBasis === "relative" && ticker[peerLevel]) {
          try {
            const peerMedian = await getGroupMedianByIndex(peerLevel, ticker[peerLevel], ticker.ticker, "median");
            benchmarkBase = benchmarkOnBars(peerMedian, globalIndexMap);
            const peerMapped = globalIndexMap.map((gi) => {
              if (gi < 0) return NaN;
              const v = peerMedian[gi];
              return Number.isFinite(v) ? v : NaN;
            });
            if (frequency === "weekly" || frequency === "monthly") {
              const wl: number[] = [];
              let lastWk = "";
              let lastVal = NaN;
              let started = false;
              for (let j = 0; j < peerMapped.length; j++) {
                const wk = frequency === "monthly" ? (priceDates[j] || "").slice(0, 7) : (() => {
                  const dt = new Date(priceDates[j] + "T00:00:00Z");
                  if (isNaN(dt.getTime())) return priceDates[j];
                  const thu = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
                  thu.setUTCDate(thu.getUTCDate() + 4 - (thu.getUTCDay() || 7));
                  const jan1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
                  const wn = Math.ceil(((thu.getTime() - jan1.getTime()) / 864e5 + 1) / 7);
                  return `${thu.getUTCFullYear()}-W${String(wn).padStart(2, "0")}`;
                })();
                if (wk !== lastWk) {
                  if (started) wl.push(lastVal);
                  lastWk = wk;
                  started = true;
                }
                if (Number.isFinite(peerMapped[j])) lastVal = peerMapped[j];
              }
              if (started) wl.push(lastVal);
              // The week (month) still forming is left out, as downsampleWeekly leaves it out of the stock's closes.
              if (wl.length && formingCount(priceDates[peerMapped.length - 1], frequency, finishRuleForDates(priceDates))) wl.pop();
              benchmarkSeries = wl;
            } else {
              benchmarkSeries = peerMapped;
            }
            if (benchmarkSeries) {
              let lastF = NaN;
              for (let j = 0; j < benchmarkSeries.length; j++) {
                if (Number.isFinite(benchmarkSeries[j])) lastF = benchmarkSeries[j];
                else benchmarkSeries[j] = lastF;
              }
            }
          } catch {
            benchmarkSeries = null;
            benchmarkBase = null;
          }
        }
    return { workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase, effectiveFreq, ...(priceCloses ? { priceCloses } : {}) };
  } catch {
    return null;
  }
}

// ── Optimize: one name's row ────────────────────────────────────────────────
// The page's Optimize run for one name (pages/ROCOptimizer.tsx runOptimize's runItem), moved out as it stood
// (2026-12-25) so the page and the connector's research run (server/alerts/research.ts) run the same code. Only
// its exits changed: a name the page skipped is null, its row is returned, and the sweep is handed in (the page's
// worker pool, or the sweep itself on a server thread).

/** The page's state an Optimize run reads. */
export interface RocOptimizeSettings {
  mode: string; pairTickerA: string; pairTickerB: string; hourlyRun: boolean; dateRange: any; inputSelection: any;
  timeframeMode: string; frequency: string; returnBasis: string; peerLevel: string; signalType: string;
  returnMode: string; bandMin: number; bandMax: number; targetReturn: number; minHold: number;
}

/** One name's optimizer row, or null where the page skips it (too little history, no prices, a failed load). */
/** One name's Grid Search (moved from pages/ROCOptimizer.tsx runGridSearch's runItem as it stood): its working series
 *  (loadRocWork), then the grid sweep of `gridConfigs` through `sweep` (the page's pool of workers, or lib/rocSweep
 *  runRocGridSweep in a thread). null = skipped, as the page skips it. `workingDates` is what a screen's firing reads
 *  (rocScreenFiring). */
export async function runRocGridItem(
  ticker: any,
  s: RocRunSettings & { hourlyRun: boolean; returnMode: string; bandMin: number; bandMax: number; targetReturn: number; minHold: number },
  ctx: { dates: string[]; combinedBasket: any },
  gridConfigs: RocConfig[],
  sweep: (payload: RocGridSweepPayload) => Promise<GridCombo[] | null | undefined>,
): Promise<{ ticker: string; name: string; topCombos: GridCombo[]; workingDates: string[] } | null> {
  const { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel, hourlyRun, returnMode, bandMin, bandMax, targetReturn, minHold } = s;
  const w = await loadRocWork(ticker, {
    mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency: frequency as string, returnBasis, peerLevel,
  }, ctx);
  if (!w) return null;
  const { workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase, effectiveFreq } = w;

  const payload: RocGridSweepPayload = {
    workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase,
    effectiveFreq, frequency: frequency as string, gridConfigs,
    returnMode, bandMin, bandMax, targetReturn, minHold,
    ...(w.priceCloses ? { priceCloses: w.priceCloses } : {}), // outcomes on price (M5)
    ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
  };
  const top50 = (await sweep(payload)) ?? [];

  return { ticker: ticker.ticker, name: ticker.name, topCombos: top50, workingDates };
}

export async function runRocItem(
  ticker: any,
  s: RocOptimizeSettings,
  ctx: { dates: string[]; combinedBasket: any; sweep: (payload: RocSweepPayload) => Promise<RocSweepResult | null | undefined> },
): Promise<any | null> {
  const { mode, pairTickerA, pairTickerB, hourlyRun, dateRange, inputSelection, timeframeMode, frequency, returnBasis, peerLevel,
    signalType, returnMode, bandMin, bandMax, targetReturn, minHold } = s;
  const { dates, combinedBasket } = ctx;
  const legA = mode === "pairCombo" ? ticker.pairA : pairTickerA;
  const legB = mode === "pairCombo" ? ticker.pairB : pairTickerB;

  try {
    let closes: number[], highs: number[], lows: number[];
    let volumes: number[] | null = null;
    let priceDates: string[];
    let globalIndexMap: number[];
    let px: number[] | null = null; // metric input (M5): daily traded price aligned with closes

    if (hourlyRun) {
      // Hourly path (lib/hourlyBars): the name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM".
      if (combinedBasket || mode === "pair" || mode === "pairCombo") return null;
      const h = await loadHourlyOhlc(ticker.ticker, dateRange);
      if (!h || h.closes.length < 700) return null;
      closes = h.closes; highs = h.highs; lows = h.lows; volumes = h.volumes; priceDates = h.labels;
      const dateIdxMap = new Map(dates.map((d, j) => [d, j] as const));
      globalIndexMap = h.sessionDates.map((d) => dateIdxMap.get(d) ?? -1);
    } else if (mode === "pair" || mode === "pairCombo") {
      const ratio = await getYahooPairsRatio(legA, legB, dates);
      if (!ratio || ratio.indices.length < 252) return null;
      const idxMap = new Map<number, number>();
      for (let j = 0; j < ratio.indices.length; j++) idxMap.set(ratio.indices[j], ratio.prices[j]);
      const validIdxs: number[] = [];
      for (let j = 0; j < dates.length; j++) if (idxMap.has(j)) validIdxs.push(j);
      if (validIdxs.length < 252) return null;
      // Too few days left in the range is caught below, as for a name.
      const inRange = pairInRange(validIdxs, validIdxs.map((j) => idxMap.get(j)!), dates, dateRange);
      closes = inRange.closes;
      priceDates = inRange.priceDates;
      globalIndexMap = inRange.globalIndexMap;
      highs = closes.slice();
      lows = closes.slice();
    } else {
      const priceData = combinedBasket
        ? await getBasketOhlc(combinedBasket, dateRange)
        : await fetchTickerPriceData(ticker.ticker, dates, dateRange, inputSelection);
      if (!priceData || priceData.closes.length < 252) return null;
      closes = priceData.closes;
      priceDates = priceData.priceDates;
      highs =
        priceData.highs.length === closes.length ? priceData.highs : closes.slice();
      lows = priceData.lows.length === closes.length ? priceData.lows : closes.slice();
      volumes = priceData.volumes ?? null;
      px = !combinedBasket ? ((priceData as any).priceCloses ?? null) : null;
      const dateIdxMap = new Map<string, number>();
      for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
      globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
    }

    const effectiveFreq =
      mode === "pair" || mode === "pairCombo" ? "daily" : timeframeMode;
    const downsampled = downsampleWeekly(
      {
        dates: priceDates,
        highs,
        lows,
        closes,
        adjCloses: closes,
        volumes: volumes ?? undefined,
      },
      effectiveFreq
    );
    const rawCloses = closes;
    const minBars = effectiveFreq === "weekly" ? 52 : effectiveFreq === "monthly" ? 24 : 252;
    if (downsampled.closes.length < minBars) return null;

    let workingCloses: number[];
    let workingDates: string[];
    let weeklyData: { prices: number[]; weekIndex: number[] } | null = null;

    if (effectiveFreq === "weekly" || effectiveFreq === "monthly") {
      workingCloses = downsampled.closes;
      workingDates = downsampled.dates;
    } else if (frequency.endsWith("_on_daily")) {
      workingCloses = closes;
      workingDates = priceDates;
      weeklyData = downsampleWeeklyLocal(closes, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
      if (weeklyData.prices.length < (frequency === "monthly_on_daily" ? 24 : 60)) return null;
    } else {
      workingCloses = closes;
      workingDates = priceDates;
    }

    const barMultiplier = effectiveFreq === "monthly" ? 21 : effectiveFreq === "weekly" || frequency === "weekly" ? 5 : 1;

    // Two axes: `benchmarkSeries` on the working bars (the price context), `benchmarkBase` on rawCloses' daily
    // bars, which the sweep reads forward returns on in every frequency (lib/peerBenchmark).
    let benchmarkSeries: number[] | null = null;
    let benchmarkBase: number[] | null = null;
    // The peer median is daily — hourly runs stay absolute.
    if (returnBasis === "relative" && ticker[peerLevel] && !hourlyRun) {
      try {
        const peerMedian = await getGroupMedianByIndex(peerLevel, ticker[peerLevel], ticker.ticker, "median");
        benchmarkBase = benchmarkOnBars(peerMedian, globalIndexMap);
        const peerMapped = globalIndexMap.map((gi) => {
          if (gi < 0) return NaN;
          const v = peerMedian[gi];
          return Number.isFinite(v) ? v : NaN;
        });
        if (frequency === "weekly" || frequency === "monthly") {
          const wl: number[] = [];
          let lastWk = "";
          let lastVal = NaN;
          let started = false;
          for (let j = 0; j < peerMapped.length; j++) {
            const wk = frequency === "monthly" ? (priceDates[j] || "").slice(0, 7) : (() => {
              const dt = new Date(priceDates[j] + "T00:00:00Z");
              if (isNaN(dt.getTime())) return priceDates[j];
              const thu = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
              thu.setUTCDate(thu.getUTCDate() + 4 - (thu.getUTCDay() || 7));
              const jan1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
              const wn = Math.ceil(((thu.getTime() - jan1.getTime()) / 864e5 + 1) / 7);
              return `${thu.getUTCFullYear()}-W${String(wn).padStart(2, "0")}`;
            })();
            if (wk !== lastWk) {
              if (started) wl.push(lastVal);
              lastWk = wk;
              started = true;
            }
            if (Number.isFinite(peerMapped[j])) lastVal = peerMapped[j];
          }
          if (started) wl.push(lastVal);
          benchmarkSeries = wl;
        } else {
          benchmarkSeries = peerMapped;
        }
        if (benchmarkSeries) {
          let lastFinite = NaN;
          for (let j = 0; j < benchmarkSeries.length; j++) {
            if (Number.isFinite(benchmarkSeries[j])) lastFinite = benchmarkSeries[j];
            else benchmarkSeries[j] = lastFinite;
          }
        }
      } catch {
        benchmarkSeries = null;
        benchmarkBase = null;
      }
    }

    const payload: RocSweepPayload = {
      workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase,
      effectiveFreq, frequency: frequency as string, barMultiplier, signalType,
      returnMode, bandMin, bandMax, targetReturn, minHold,
      ...(px ? { priceCloses: px } : {}), // outcomes on price (M5), rawCloses' daily axis
      ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
    };
    const sweep = await ctx.sweep(payload);
    if (!sweep) return null;
    const { configs: allConfigs, bestCategoryKey, bestScore: sweepBestScore,
      currentSignal, currentROCByPeriod, currentSlowROCByPeriod } = sweep;

    const pxWork = px && (effectiveFreq === "weekly" || effectiveFreq === "monthly")
      ? (downsampled.dailyIndexMap as number[]).map((j) => (px as number[])[j]) : px;
    const priceContext = {
      prices: pxWork ?? workingCloses,
      highs: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.highs : highs,
      lows: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.lows : lows,
      volumes: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? (downsampled.volumes ?? null) : volumes,
      dates: workingDates,
      globalIndices: globalIndexMap,
      benchmarkPrices: benchmarkSeries,
      mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
      pairLegA: mode === "pair" || mode === "pairCombo" ? legA : undefined,
      pairLegB: mode === "pair" || mode === "pairCombo" ? legB : undefined,
    };

    return {
      ticker: ticker.ticker,
      name: ticker.name,
      configs: allConfigs,
      bestCategory: SIGNAL_META[bestCategoryKey]?.label ?? bestCategoryKey,
      bestScore: sweepBestScore,
      currentSignal,
      currentROCByPeriod,
      currentSlowROCByPeriod,
      priceContext,
    };
  } catch {
    return null;
  }
}

/** The screen's firing from a grid-of-one sweep result: its combo's dated entries ARE the config's entries. */
export function rocScreenFiring(top: any[], workingDates: string[]): FiringInfo {
  const combo = top[0];
  const dated = [
    ...((combo?.bullDates ?? []).map((d: any) => ({ date: d.date, direction: "up" as const }))),
    ...((combo?.bearDates ?? []).map((d: any) => ({ date: d.date, direction: "down" as const }))),
  ];
  return firingFromDates(dated, workingDates);
}
