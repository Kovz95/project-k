// Fibonacci screener — per-name series load + fib analysis row, and the
// table's nearest-level filter, moved verbatim out of pages/FibScreener.tsx so
// the page and its nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { g as getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { computeFibAnalysis, type FibConfig } from "@/lib/fibAnalysis";
import { loadSignalSeries } from "@/lib/signalSeries";
import { densityGate } from "@shared/metricDensity";
import { isBasketTicker } from "@/lib/basketUtils";

export type FibFreq = "daily" | "weekly" | "monthly";
export const MIN_BARS = 60;

export interface FibRowLevel {
  ratio: number;
  kind: "retracement" | "extension";
  price: number;
  distancePct: number;
  touchCount: number;
  bounceReverseRate: number;
  avgBounceMagnitudePct: number;
  holdRate: number;
  lastTouchDate: string | null;
  compositeScore: number;
  recentBounce: boolean;
  recentBounceDate: string | null;
}

export interface FibRow {
  key: string;          // ticker, or "A/B" for pairs
  ticker: string;
  name: string;
  pairA?: string;
  pairB?: string;
  freq: FibFreq;
  currentPrice: number;
  swingHigh: number;
  swingLow: number;
  swingHighDate: string;
  swingLowDate: string;
  swingDirection: "up" | "down";
  levels: FibRowLevel[];
  /** Fib on a METRIC (docs/metric-expansion-partial-plan.md P12): the series the swing and
   *  levels were found on. Absent = price (or the pair ratio). */
  metric?: string;
}

export interface FibDisplayRow extends FibRow {
  nearest: FibRowLevel;
  absDist: number;
}

/** A name's ladder as the page's expanded row lists it: every level, the highest price first, and which one is the
 *  nearest the table read (the bold row). Moved out of pages/FibScreener.tsx as it stood. */
export function fibLadder(row: Pick<FibDisplayRow, "levels" | "absDist">): { level: FibRowLevel; nearest: boolean }[] {
  return [...row.levels].sort((a, b) => b.price - a.price).map((l) => ({ level: l, nearest: Math.abs(l.distancePct) === row.absDist }));
}

export interface ScanTarget { key: string; ticker: string; name: string; pairA?: string; pairB?: string; }

/** One name's fib row (or why it was skipped), exactly as handleRun builds it. */
export async function fibScanItem(
  item: ScanTarget,
  st: { dateRange: any; freq: FibFreq; fibCfg: Partial<FibConfig>; metric?: string | null },
  ctx: { globalDates: string[] },
): Promise<{ row: FibRow } | { skip: string }> {
  const { dateRange, freq, fibCfg } = st;
  const { globalDates } = ctx;
  // A metric run reads single names close-only on the metric; pairs keep their ratio.
  const metric = st.metric && !(item.pairA && item.pairB) && !isBasketTicker(item.ticker) ? st.metric : null;
    let dates: string[];
    let closes: number[];
    let highs: number[];
    let lows: number[];

    if (item.pairA && item.pairB) {
      // Pair ratio: close-only series (highs = lows = closes), same as Levels & Trendlines.
      const pairData = await getYahooPairsRatio(item.pairA, item.pairB, globalDates);
      if (!pairData || pairData.prices.length < MIN_BARS) {
        return { skip: pairData ? `only ${pairData.prices.length} bars (need ${MIN_BARS})` : "no pair data" };
      }
      const pairDates = pairData.indices.map((idx: number) => globalDates[idx] || "");
      const { start: rangeStart, end: rangeEnd } = dateRange as any;
      const rangeStartStr = rangeStart instanceof Date ? rangeStart.toISOString().slice(0, 10) : rangeStart;
      const rangeEndStr = rangeEnd instanceof Date ? rangeEnd.toISOString().slice(0, 10) : rangeEnd;
      const idxs: number[] = [];
      for (let v = 0; v < pairDates.length; v++) {
        const d = pairDates[v];
        if (d && !(rangeStartStr && d < rangeStartStr) && !(rangeEndStr && d > rangeEndStr)) idxs.push(v);
      }
      if (idxs.length < MIN_BARS) {
        return { skip: `only ${idxs.length} bars in range (need ${MIN_BARS})` };
      }
      dates = idxs.map((v) => pairDates[v]);
      closes = idxs.map((v) => pairData.prices[v]);
      highs = closes.slice();
      lows = closes.slice();
    } else if (metric) {
      const ss = await loadSignalSeries(item.ticker, { kind: "workbook", metric }, { minBars: 1 });
      if (!ss) return { skip: `no ${metric} for this name` };
      const g = densityGate("seasonal", ss.dates.map((time, i) => ({ time, value: ss.signal[i] })));
      if (g.verdict === "block") return { skip: `${metric}: ${g.reason}` };
      if (ss.signal.some((v) => !(v > 0))) return { skip: `${metric} reaches zero or below, so % distances to a level don't apply` };
      // Close-only bars: high = low = close = the metric (as of its own date).
      const sliced = sliceDateRange({ dates: ss.dates, closes: ss.signal, adjCloses: ss.signal, highs: ss.signal, lows: ss.signal }, dateRange);
      const n = sliced.adjCloses.length;
      if (n < MIN_BARS) return { skip: `only ${n} bars in range (need ${MIN_BARS})` };
      closes = sliced.adjCloses.slice(0, n);
      highs = closes.slice();
      lows = closes.slice();
      dates = sliced.dates.slice(0, n);
    } else {
      const ohlcv = await fetchTickerOHLCV(item.ticker);
      if (!ohlcv || !ohlcv.dates.length) { return { skip: "no data" }; }
      const sliced = sliceDateRange(ohlcv, dateRange);
      const n = sliced.adjCloses.length;
      if (n < MIN_BARS) { return { skip: `only ${n} bars in range (need ${MIN_BARS})` }; }
      // Adjusted OHLC: scale highs/lows into adj space (same as Gap Fill / Levels & Trendlines).
      closes = sliced.adjCloses;
      highs = sliced.highs.map((h: number, idx: number) => {
        const c = sliced.closes[idx], ac = sliced.adjCloses[idx];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? h * (ac / c) : h;
      });
      lows = sliced.lows.map((l: number, idx: number) => {
        const c = sliced.closes[idx], ac = sliced.adjCloses[idx];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(ac) ? l * (ac / c) : l;
      });
      dates = sliced.dates.slice(0, n);
    }

    if (freq !== "daily") {
      const minBucketBars = freq === "weekly" ? 30 : 24;
      const ds = weeklyDownsample({ dates, closes, adjCloses: closes, highs, lows }, freq);
      if (ds.closes.length < minBucketBars) {
        return { skip: `only ${ds.closes.length} ${freq} bars (need ${minBucketBars})` };
      }
      dates = ds.dates; closes = ds.closes; highs = ds.highs; lows = ds.lows;
    }

    const analysis = computeFibAnalysis({ closes, highs, lows, dates }, fibCfg);
    if (!analysis) { return { skip: "flat range / bad data" }; }

    return { row: {
      key: item.key,
      ticker: item.ticker,
      name: item.name,
      pairA: item.pairA,
      pairB: item.pairB,
      freq,
      currentPrice: analysis.currentPrice,
      swingHigh: analysis.swing.swingHigh,
      swingLow: analysis.swing.swingLow,
      swingHighDate: analysis.swing.highDate,
      swingLowDate: analysis.swing.lowDate,
      swingDirection: analysis.swing.direction,
      levels: analysis.levels.map((l) => ({
        ratio: l.ratio, kind: l.kind, price: l.price, distancePct: l.distancePct,
        touchCount: l.touchCount, bounceReverseRate: l.bounceReverseRate,
        avgBounceMagnitudePct: l.avgBounceMagnitudePct, holdRate: l.holdRate,
        lastTouchDate: l.lastTouchDate, compositeScore: l.compositeScore,
        recentBounce: !!l.recentBounce, recentBounceDate: l.recentBounce?.date ?? null,
      })),
      ...(metric ? { metric } : {}),
    } };
}

export interface FibDisplayFilters { levelKind: string; maxAbsDistPct: number; minTouchesFilter: number; onlyRecentBounces: boolean }

/** The table's view of a row: its nearest level (of the chosen kind) if it passes the filters. */
export function fibDisplayRow(row: FibRow, f: FibDisplayFilters): FibDisplayRow | null {
  const { levelKind, maxAbsDistPct, minTouchesFilter, onlyRecentBounces } = f;
  const pool = levelKind === "all" ? row.levels : row.levels.filter((l) => l.kind === levelKind);
  if (pool.length === 0) return null;
  let nearest = pool[0];
  for (const l of pool) if (Math.abs(l.distancePct) < Math.abs(nearest.distancePct)) nearest = l;
  const absDist = Math.abs(nearest.distancePct);
  if (absDist > maxAbsDistPct) return null;
  if (nearest.touchCount < minTouchesFilter) return null;
  if (onlyRecentBounces && !nearest.recentBounce) return null;
  return { ...row, nearest, absDist };
}
