// Fractal Trendline backtest (Fractal Trendlines engine, lib/fractalTrendlines) — per-name series load (ticker / pair ratio /
// basket composite / workbook series), downsample, auto-trendline crosses and
// forward stats per (n, cross kind), moved verbatim out of
// pages/AutoTrendlineBacktest.tsx (handleRunScan) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { computeFractalCrosses } from "@/lib/fractalTrendlines";
import { TRENDLINE_DIRECTION_MAP } from "@/lib/trendlineDirectionMap";
import { g as getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { isBasketTicker, extractBasketId } from "@/lib/basketUtils";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import type { FilterColumn } from "@/lib/columnFilters";
import { CROSS_KIND_LABELS } from "@/lib/crossKindLabels";

export const HORIZONS = [
  { days: 5, label: "1W" },
  { days: 10, label: "2W" },
  { days: 21, label: "1M" },
  { days: 42, label: "2M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

export const ALL_CROSS_KINDS = [
  "cross_above_upper",
  "cross_above_lower",
  "cross_below_upper",
  "cross_below_lower",
] as const;

export type CrossKind = typeof ALL_CROSS_KINDS[number];

export interface TickerMeta {
  ticker: string;
  name?: string;
  pairA?: string;
  pairB?: string;
}

export interface BacktestRow {
  ticker: string;
  name: string;
  n: number;
  kind: CrossKind;
  direction: "long" | "short";
  count: number;
  hitRate: Record<string, number>;
  avgReturn: Record<string, number>;
  medReturn: Record<string, number>;
  lastSignalBarIdx: number;
  lastSignalDate: string;
  barsSinceLast: number;
  pairA?: string;
  pairB?: string;
}

export function median(arr: number[]): number {
  if (arr.length === 0) return NaN;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const pct100 = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v * 100 : null);

export function atlColumns(primaryHorizon: string): FilterColumn<BacktestRow>[] {
  return [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "name", type: "text", label: "Name", get: (r) => r.name },
    { key: "n", type: "num", label: "n", get: (r) => r.n },
    { key: "kind", type: "cat", label: "Cross Kind", get: (r) => CROSS_KIND_LABELS[r.kind] ?? r.kind },
    { key: "direction", type: "cat", label: "Dir", get: (r) => (r.direction === "long" ? "L" : "S") },
    { key: "count", type: "num", label: "N", get: (r) => r.count },
    { key: "barsSinceLast", type: "num", label: "Bars Ago", get: (r) => r.barsSinceLast },
    { key: "lastSignalDate", type: "date", label: "Last Date", get: (r) => r.lastSignalDate || null },
    { key: "hitRate", type: "num", label: `Hit ${primaryHorizon} %`, get: (r) => pct100(r.hitRate[primaryHorizon]) },
    { key: "avgReturn", type: "num", label: `Avg Ret ${primaryHorizon} %`, get: (r) => pct100(r.avgReturn[primaryHorizon]) },
    ...HORIZONS.map((h): FilterColumn<BacktestRow> => ({ key: "horizon_" + h.label, type: "num", label: `${h.label} hit %`, get: (r) => pct100(r.hitRate[h.label]) })),
  ];
}

export interface AtlScanSettings {
  minBars: number; nValues: number[]; minSignals: number; enabledKinds: Set<string> | string[];
  timeframe: string; scopeMode: string; inputSelection: any;
}

/** One name's rows (or why it was skipped), exactly as handleRunScan builds them. */
export async function atlScanItem(
  row: TickerMeta,
  st: AtlScanSettings,
  ctx: { globalDates: string[]; baskets: any[]; isCancelled?: () => boolean },
): Promise<{ rows: BacktestRow[] } | { skip: string }> {
  const { minBars, nValues, minSignals, timeframe, scopeMode, inputSelection } = st;
  const enabledKinds = st.enabledKinds instanceof Set ? st.enabledKinds : new Set(st.enabledKinds);
  const { globalDates, baskets } = ctx;
  const isCancelled = ctx.isCancelled ?? (() => false);
  const out: BacktestRow[] = [];
  let dates: string[];
  let closes: number[];
  let highs: number[];
  let lows: number[];

  if (isBasketTicker(row.ticker)) {
    // Basket composite leg: weighted aggregate series. Aggregate
    // highs/lows are used when the endpoint provides them, else the
    // detection runs close-only (highs = lows = closes).
    const id = extractBasketId(row.ticker) ?? "";
    const b = (baskets as any[]).find((x) => x.id === id) ?? (baskets as any[]).find((x) => x.name === id);
    const ohlc = b && b.tickers?.length
      ? await getBasketOhlc(buildBasketOhlc(b.tickers, b, { weighting: b.weighting, rebalance: b.rebalance })).catch(() => null)
      : null;
    if (!ohlc || !ohlc.dates?.length || ohlc.closes.length < minBars) {
      return { skip: !b ? "basket not found" : ohlc ? `only ${ohlc.closes.length} bars` : "no basket data" };
    }
    dates = ohlc.dates;
    closes = ohlc.closes.slice();
    highs = Array.isArray(ohlc.highs) && ohlc.highs.length === closes.length ? ohlc.highs.slice() : closes.slice();
    lows = Array.isArray(ohlc.lows) && ohlc.lows.length === closes.length ? ohlc.lows.slice() : closes.slice();
  } else if (row.pairA && row.pairB) {
    const pairData = await getYahooPairsRatio(row.pairA, row.pairB, globalDates);
    if (!pairData || !pairData.prices || pairData.prices.length < minBars) {
      return { skip: pairData ? `only ${pairData.prices.length} pair bars` : "no pair data" };
    }
    dates = pairData.indices.map((idx: number) => globalDates[idx] || "");
    closes = pairData.prices.slice();
    highs = closes.slice();
    lows = closes.slice();
  } else if (scopeMode === "single" && inputSelection.kind === "workbook") {
    const wbData = await fetchWorkbookSeriesForTicker(row.ticker, inputSelection);
    if (!wbData || wbData.closes.length < minBars) {
      return { skip: wbData ? `only ${wbData.closes.length} bars (need ${minBars}) for ${inputSelection.metric}` : `no workbook data for ${inputSelection.metric}` };
    }
    dates = wbData.priceDates;
    closes = wbData.closes;
    highs = wbData.highs;
    lows = wbData.lows;
  } else {
    const ohlcv = withPriceVariant(await (fetchTickerOHLCV as any)(row.ticker), priceVariantOf(inputSelection));
    if (!ohlcv || !ohlcv.closes || ohlcv.closes.length < minBars) {
      return { skip: `only ${ohlcv?.closes?.length ?? 0} bars` };
    }
    dates = ohlcv.dates;
    closes = ohlcv.closes;
    highs = ohlcv.highs;
    lows = ohlcv.lows;
  }

  const downsampled = weeklyDownsample(
    { dates, closes, adjCloses: closes, highs, lows },
    timeframe
  );
  const dsCloses = downsampled.closes;
  const dsDates = downsampled.dates;
  const dsHighs = downsampled.highs;
  const dsLows = downsampled.lows;
  const dailyIndexMap = downsampled.dailyIndexMap;
  const minBarsEffective =
    timeframe === "weekly" ? Math.max(30, Math.floor(minBars / 5)) : timeframe === "monthly" ? Math.max(24, Math.floor(minBars / 21)) : minBars;

  if (dsCloses.length < minBarsEffective) {
    return { skip: `only ${dsCloses.length} ${timeframe} bars` };
  }

  const candles = (dsCloses as any[]).map((c: any, idx: number) => ({
    high: dsHighs[idx] ?? c,
    low: dsLows[idx] ?? c,
    close: c,
  }));

  for (const nVal of nValues) {
    if (isCancelled()) return { rows: out };
    const crosses = computeFractalCrosses(candles, nVal);
    const kindBuckets = new Map<CrossKind, any[]>();
    for (const kind of ALL_CROSS_KINDS) kindBuckets.set(kind, []);
    for (const cross of crosses) {
      if (enabledKinds.has(cross.kind)) {
        kindBuckets.get(cross.kind)!.push(cross);
      }
    }

    for (const kind of ALL_CROSS_KINDS) {
      const crossList = kindBuckets.get(kind)!;
      if (crossList.length < minSignals) continue;
      const direction = TRENDLINE_DIRECTION_MAP[kind];
      const hitRates: Record<string, number> = {};
      const avgReturns: Record<string, number> = {};
      const medReturns: Record<string, number> = {};

      for (const horizon of HORIZONS) {
        const returns: number[] = [];
        let hits = 0;
        for (const cross of crossList) {
          const dailyIdx = dailyIndexMap[cross.barIdx];
          if (dailyIdx == null || dailyIdx < 0) continue;
          const futureIdx = dailyIdx + horizon.days;
          if (futureIdx >= closes.length) continue;
          const entryPrice = closes[dailyIdx];
          if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;
          const exitPrice = closes[futureIdx];
          if (!Number.isFinite(exitPrice)) continue;
          const ret = (exitPrice - entryPrice) / entryPrice;
          returns.push(ret);
          if (
            (direction === "long" && ret > 0) ||
            (direction === "short" && ret < 0)
          ) hits++;
        }
        hitRates[horizon.label] =
          returns.length > 0 ? hits / returns.length : NaN;
        avgReturns[horizon.label] =
          returns.length > 0
            ? returns.reduce((acc, r) => acc + r, 0) / returns.length
            : NaN;
        medReturns[horizon.label] =
          returns.length > 0 ? median(returns) : NaN;
      }

      const lastBarIdx = crossList[crossList.length - 1].barIdx;
      const lastSignalDate = dsDates[lastBarIdx] ?? "";
      const barsSinceLast = dsCloses.length - 1 - lastBarIdx;

      out.push({
        ticker: row.ticker,
        name: row.name ?? row.ticker,
        n: nVal,
        kind,
        direction: direction as "long" | "short",
        count: crossList.length,
        hitRate: hitRates,
        avgReturn: avgReturns,
        medReturn: medReturns,
        lastSignalBarIdx: lastBarIdx,
        lastSignalDate,
        barsSinceLast,
        pairA: row.pairA,
        pairB: row.pairB,
      });
    }
  }
  return { rows: out };
}
