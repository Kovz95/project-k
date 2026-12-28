// Oscillators optimizer (Stoch / EWO) — "Screen this config" firing, shared by
// pages/Oscillators.tsx and its nightly alert (server/alerts/adapters.ts).
// Moved out of the page verbatim: the firing-info helpers, the per-ticker
// price fetch, and the EWO single-config firing. oscScreenFiring() is the
// exact-config pass each run branch performs (EWO daily / EWO W·M / EWO W/D·M/D
// / Stoch), on the same series the page's run uses — what the screen table
// filters on. (The page aliases these math helpers to bundle names: at =
// stochOscillator (EWO values), Ft = detectSignals, Kt = computeForwardProfileOsc
// (Stoch K/D), wo = summarizeSignalsOsc (Stoch signals) — kept as-is.)
import { stochOscillator, detectSignals, computeForwardProfileOsc, summarizeSignalsOsc } from "@/lib/oscillatorMath";
import { filterByDateRange, pairInRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { loadSignalSeries } from "@/lib/signalSeries";
import type { OscScreen } from "@/lib/oscillatorsDefaults";
import type { ScreenFiringFilter } from "@/lib/screenAlertDefaults";

const at = stochOscillator as any;
const Ft = detectSignals as any;
const Kt = computeForwardProfileOsc as any;
const wo = summarizeSignalsOsc as any;
const mo = weeklyDownsample as any;
const qe = (closes: number[], dates: string[], mode?: string) => (weeklyDownsamplePrices as any)(closes, dates, mode);
const Vt = (arr: any[], weekIndex: number[], n: number) => (expandWeeklyToDaily as any)(arr, weekIndex, n);

export type FiringInfo = {
  barsAgo: number | null;
  lastDate: string | null;
  signals: { date: string; direction: "up" | "down" }[];
};
export type FiringFilter = ScreenFiringFilter;
export type ScreenSpec = OscScreen;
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
export function firingMatches(info: FiringInfo | undefined, arrowToday: boolean, filter: FiringFilter, bars: number): boolean {
  if (filter === "all") return true;
  if (!info) return arrowToday; // no Screen data for this row → fall back to the Current Signal column
  if (info.barsAgo === null) return false;
  return filter === "today" ? info.barsAgo === 0 : info.barsAgo <= Math.max(0, bars);
}
/** Parse a result config back into its parameters ("k_sk_sd_os_ob" / "fast_slow_thr" configKeys). The
 *  family is inferred from the key (rows may outlive an Indicator toggle); `family` is only a hint. */
export function parseOscConfig(family: string, cfg: any): ScreenSpec | null {
  const parts = String(cfg?.configKey ?? "").split("_").map(Number);
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) return null;
  const fam = parts.length === 5 ? "stoch" : parts.length === 3 ? "ewo" : family;
  if (fam === "stoch" && parts.length === 5) {
    const [kLen, sk, sd, os, ob] = parts;
    return { family: "stoch", kLen, sk, sd, os, ob, label: cfg.configLabel };
  }
  if (fam === "ewo" && parts.length === 3) {
    const [fast, slow, thr] = parts;
    return { family: "ewo", fast, slow, thr, label: cfg.configLabel };
  }
  return null;
}

export interface OscPriceData {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  priceDates: string[];
  globalIndices: number[];
  /** Metric runs (docs/metric-expansion-partial-plan.md P4): `closes` / `highs` / `lows` all
   *  hold the METRIC (carried onto price dates, no lookahead) the oscillator is computed on;
   *  this is the traded price on the same bars — every forward return / P&L reads it.
   *  Absent = price run (closes are the price, exactly as before). */
  priceCloses?: number[];
}

/** The traded price of a run's series: the price array on a metric run, else the closes. */
export const tradePricesOf = (d: { closes: number[]; priceCloses?: number[] | null }): number[] => d.priceCloses ?? d.closes;

/** The page's per-ticker fetch (pairs as "__PAIR__" / "__PAIR__:A:B"). */
export async function fetchOscTickerData(
  ticker: string,
  allDates: string[],
  p: { pairTickerA: string; pairTickerB: string; dateRange: any; metric?: string | null },
): Promise<OscPriceData | null> {
  const { pairTickerA, pairTickerB, dateRange } = p;
  const isPairTicker = ticker === "__PAIR__" || ticker.startsWith("__PAIR__:");
  if (p.metric && !isPairTicker && !ticker.startsWith("BASKET:")) {
    // Signal on the metric (H = L = C = the metric), outcomes on PRICE. Pairs / baskets stay on price.
    const ss = await loadSignalSeries(ticker, { kind: "workbook", metric: p.metric }, { dateRange, minBars: 252 }).catch(() => null);
    if (!ss) return null;
    const globalMap = new Map<string, number>();
    for (let i = 0; i < allDates.length; i++) globalMap.set(allDates[i], i);
    return {
      closes: ss.signal,
      highs: ss.signal,
      lows: ss.signal,
      volumes: ss.volumes,
      priceDates: ss.dates,
      globalIndices: ss.dates.map((d) => globalMap.get(d) ?? -1),
      priceCloses: ss.price,
    };
  }
  if (isPairTicker) {
    const [legA, legB] = ticker.startsWith("__PAIR__:")
      ? ticker.slice(9).split(":")
      : [pairTickerA, pairTickerB];
    const ratio = await (getYahooPairsRatio as any)(legA, legB, allDates);
    if (!ratio || ratio.indices.length < 252) return null;
    // Inside the date range, as a name's bars are below (the page read a pair on every day both legs have,
    // whatever range was picked, until 2026-12-28); a range with under a year of days is skipped as a name is.
    const inRange = pairInRange(ratio.indices, ratio.prices, allDates, dateRange);
    if (inRange.closes.length < 252) return null;
    return {
      closes: inRange.closes,
      highs: inRange.closes.slice(),
      lows: inRange.closes.slice(),
      volumes: [],
      priceDates: inRange.priceDates,
      globalIndices: inRange.globalIndexMap,
    };
  }
  try {
    const raw = await (fetchTickerOHLCV as any)(ticker);
    const filtered = (filterByDateRange as any)(raw, dateRange);
    if (filtered.adjCloses.length >= 252) {
      const adjClose = filtered.adjCloses as number[];
      const rawClose = filtered.closes as number[];
      const adjHighs = new Array(adjClose.length);
      const adjLows = new Array(adjClose.length);
      for (let i = 0; i < adjClose.length; i++) {
        const c = rawClose[i];
        const ac = adjClose[i];
        if (c && c > 0 && Number.isFinite(c) && Number.isFinite(ac)) {
          const ratio = ac / c;
          adjHighs[i] = filtered.highs[i] * ratio;
          adjLows[i] = filtered.lows[i] * ratio;
        } else {
          adjHighs[i] = filtered.highs[i];
          adjLows[i] = filtered.lows[i];
        }
      }
      const priceDates = filtered.dates.slice(0, adjClose.length);
      const globalMap = new Map<string, number>();
      for (let i = 0; i < allDates.length; i++) globalMap.set(allDates[i], i);
      const globalIndices = priceDates.map((d: string) => globalMap.get(d) ?? -1);
      return {
        closes: adjClose,
        highs: adjHighs,
        lows: adjLows,
        volumes: filtered.volumes ?? [],
        priceDates,
        globalIndices,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** EWO single-config firing on whatever series the variant computes on. */
export function ewoFiringOn(
  screen: Extract<ScreenSpec, { family: "ewo" }>,
  highsArr: number[], lowsArr: number[], closesArr: number[], datesArr: string[],
  expand?: { weekIndex: number[]; dailyLen: number; mult: number },
): FiringInfo {
  let vals: (number | null)[] = at(highsArr, lowsArr, screen.fast, screen.slow);
  let warmup = Math.max(screen.fast, screen.slow) + 5;
  if (expand) {
    vals = (Vt(vals.map((v) => (v === null ? NaN : v)), expand.weekIndex, expand.dailyLen) as number[]).map((v) => (Number.isFinite(v) ? v : null));
    warmup = Math.max(Math.max(screen.fast, screen.slow) * expand.mult, 21) + 126;
  }
  const lastPrice = closesArr[closesArr.length - 1] ?? 0;
  // |level|: a metric can sit at or below zero (spreads); prices are > 0, so unchanged there.
  const thrAbs = (screen.thr / 100) * Math.abs(lastPrice);
  return buildFiringInfo(Ft(vals, thrAbs, warmup), datesArr);
}

/** The exact-config firing the page records for one ticker in a Screen run
 *  (null where the page's run skips the ticker). */
export function oscScreenFiring(
  screen: ScreenSpec,
  priceData: OscPriceData,
  p: { frequency: string; stochSignalMode: string; closeOnly?: boolean },
): FiringInfo | null {
  const { frequency, stochSignalMode } = p;
  // Metric runs are close-only by construction; price runs only when asked (Stochastic (close-only)).
  const isMetric = !!priceData.priceCloses;
  const closeOnly = !!p.closeOnly || isMetric;
  const ht = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
  if (screen.family === "ewo") {
    if (frequency === "daily") {
      if (priceData.closes.length < 252) return null;
      return ewoFiringOn(screen, priceData.highs, priceData.lows, priceData.closes, priceData.priceDates);
    }
    const variant = frequency.endsWith("_on_daily") ? "wod" : "period";
    const coarseMode = frequency.startsWith("monthly") ? "monthly" : "weekly";
    if (variant === "wod") {
      // W/D, M/D: weekly EWO expanded onto the daily axis.
      const wodMode = coarseMode === "monthly" ? "monthly" : undefined;
      const wkC = qe(priceData.closes, priceData.priceDates, wodMode);
      const wkH = qe(priceData.highs, priceData.priceDates, wodMode);
      const wkL = qe(priceData.lows, priceData.priceDates, wodMode);
      return ewoFiringOn(screen, wkH.prices, wkL.prices, priceData.closes, priceData.priceDates, { weekIndex: wkC.weekIndex, dailyLen: priceData.closes.length, mult: wodMode ? 21 : 5 });
    }
    // W/M: on the worker's weekly bars (runEwoCoarseScan's own downsample + length gate).
    const weekly = (weeklyDownsample as any)(
      { dates: priceData.priceDates, closes: priceData.closes, adjCloses: priceData.closes, highs: priceData.highs, lows: priceData.lows },
      coarseMode,
    );
    if (weekly.adjCloses.length < (coarseMode === "monthly" ? 24 : 52)) return null;
    // A metric's EWO runs on its (weekly / monthly) closes, as the worker's period kernel.
    if (isMetric) return ewoFiringOn(screen, weekly.closes, weekly.closes, weekly.closes, weekly.dates);
    return ewoFiringOn(screen, weekly.highs, weekly.lows, weekly.closes, weekly.dates);
  }

  // Stoch (the in-page loop, grid of one).
  const dailyLen = priceData.closes.length;
  let wkHighs: number[], wkLows: number[], wkCloses_: number[], weeklyObj: any | null = null;
  let wkData_wod: any | null = null;
  if (frequency.endsWith("_on_daily")) {
    if (dailyLen < 252) return null;
    const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
    const wkC = qe(priceData.closes, priceData.priceDates, wodMode);
    const wkH = qe(priceData.highs, priceData.priceDates, wodMode);
    const wkL = qe(priceData.lows, priceData.priceDates, wodMode);
    if (wkC.prices.length < (wodMode ? 24 : 52)) return null;
    wkCloses_ = wkC.prices; wkHighs = wkH.prices; wkLows = wkL.prices;
    wkData_wod = wkC;
  } else {
    weeklyObj = mo({ dates: priceData.priceDates, closes: priceData.closes, adjCloses: priceData.closes, highs: priceData.highs, lows: priceData.lows }, ht);
    const minLen = ht === "weekly" ? 52 : ht === "monthly" ? 24 : 252;
    if (weeklyObj.closes.length < minLen) return null;
    wkCloses_ = weeklyObj.closes; wkHighs = weeklyObj.highs; wkLows = weeklyObj.lows;
  }
  if (closeOnly) { wkHighs = wkCloses_; wkLows = wkCloses_; }
  const { kLen, sk, sd, os, ob } = screen;
  if (os >= ob) return null;
  const { k: kLine, d: dLine } = Kt(wkHighs, wkLows, wkCloses_, kLen, sk, sd);
  let kDaily: any[], dDaily: any[];
  if (frequency.endsWith("_on_daily") && wkData_wod) {
    const mapToDaily = (arr: any[]) => {
      const mapped = arr.map((v: number | null) => (v === null ? NaN : v));
      return Vt(mapped, wkData_wod.weekIndex, dailyLen).map((v: number) =>
        Number.isFinite(v) ? v : null
      );
    };
    kDaily = mapToDaily(kLine);
    dDaily = mapToDaily(dLine);
  } else {
    kDaily = kLine;
    dDaily = dLine;
  }
  const warmup =
    frequency.endsWith("_on_daily")
      ? Math.max((kLen + sk + sd) * (frequency === "monthly_on_daily" ? 21 : 5), 21) + 126
      : ht === "weekly"
      ? kLen + sk + sd + 26
      : ht === "monthly"
      ? kLen + sk + sd + 12
      : kLen + sk + sd + 126;
  const signals = wo(kDaily, dDaily, os, ob, stochSignalMode, warmup);
  const barDates: string[] = (ht === "weekly" || ht === "monthly") && weeklyObj ? weeklyObj.dates : priceData.priceDates;
  return buildFiringInfo(signals, barDates);
}
