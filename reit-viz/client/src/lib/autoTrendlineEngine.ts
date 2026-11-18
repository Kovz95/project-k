// Fractal Trendline backtest (Fractal Trendlines engine, lib/fractalTrendlines) — per-name series load (ticker / pair ratio /
// basket composite / workbook series), downsample, auto-trendline crosses and
// forward stats per (n, cross kind), moved verbatim out of
// pages/AutoTrendlineBacktest.tsx (handleRunScan) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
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
import { catalogIndex, filterLabelOf, headerOf, helpOf, type ColumnDef } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";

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
  /** Every cross of this kind (the min-signals bar uses this). */
  count: number;
  /** Per horizon label: crosses with a full forward window, the n behind
   *  hitRate / avgReturn / medReturn at that horizon. */
  nUsed: Record<string, number>;
  hitRate: Record<string, number>;
  /** Mean forward return SIGNED TO THE TRADE (short rows: -raw), so positive
   *  is always the good case, like hitRate. */
  avgReturn: Record<string, number>;
  /** Median forward return, signed to the trade like avgReturn. */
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

/** Rows persisted before 2026-11-16 (no `nUsed`) carry RAW avg/median returns:
 *  flip them on short rows so they read trade-signed like fresh rows. Their
 *  per-horizon sample is unknown, so `nUsed` falls back to the total count. */
export function normalizeAtlRow(r: BacktestRow): BacktestRow {
  if (r.nUsed && typeof r.nUsed === "object") return r;
  const sign = r.direction === "short" ? -1 : 1;
  const flip = (m: Record<string, number> | undefined) => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(m ?? {})) out[k] = typeof v === "number" ? sign * v : v;
    return out;
  };
  const nUsed: Record<string, number> = {};
  for (const h of HORIZONS) nUsed[h.label] = r.count;
  return { ...r, nUsed, avgReturn: flip(r.avgReturn), medReturn: flip(r.medReturn) };
}

/** Signals behind the stats at horizon `h` (falls back to every cross). */
export const signalsUsed = (r: BacktestRow, h: string): number => r.nUsed?.[h] ?? r.count;

// ── Column catalog (docs/plain-english-headers-plan.md §E8) ──────────────────
// ONE source for the results table's header text, hover definitions and
// column-filter labels. Keys are the persisted sort / filter keys and never
// change. The per-horizon key is "horizon_" + h.label and primaryHorizon is
// persisted as the label ("1M"), so the HORIZONS labels themselves must NOT be
// renamed — only the header text built around them.
export interface AtlCtx {
  /** Primary horizon label ("1M"), or the column's horizon for horizon_* columns. */
  h: string;
}
/** Trading days per horizon label ("1M" -> 21). Horizons are DAILY trading
 *  days in every timeframe: the entry is the daily close of the cross bar
 *  (a weekly bar's Friday close, a monthly bar's month-end close) and the exit
 *  is that many daily closes later, so "1M" means the same month whether the
 *  lines were drawn on daily, weekly or monthly bars (1M as 21 weekly bars
 *  would be about 5 months). */
export const horizonDays = (label: string): number | undefined => HORIZONS.find((h) => h.label === label)?.days;
const dTag = (label: string) => { const d = horizonDays(label); return d ? ` (${d}d)` : ""; };
const fwdNote = "Horizons are DAILY trading days after the cross bar's close (1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126) in every timeframe: on weekly or monthly detection the entry is that bar's last daily close, so 1M is still about one calendar month, not 21 weekly bars.";
const ATL_DEFS: ColumnDef<AtlCtx>[] = [
  { key: "ticker", header: "Ticker", help: { does: "Symbol, pair ratio (A/B) or basket scanned. Click to open it in Charts." } },
  { key: "name", header: "Name", help: { does: "Company, pair or basket name." } },
  { key: "n", header: "Pivot period (bars)",
    help: { does: "Fractal pivot period n: a pivot high must be higher than the n bars on each side (a pivot low lower). The trendlines run through the two latest pivots.", read: "Larger n = fewer, more major pivots and longer-lived lines. Counted in bars of the detection timeframe." } },
  { key: "kind", header: "Cross type",
    help: { does: "Which trendline price closed through, and which way.", read: "Breakout = up through the upper (resistance) line. Rejection = down through the upper line. Bounce = up through the lower (support) line. Breakdown = down through the lower line." } },
  { key: "direction", header: "Trade (L/S)",
    help: { does: "The trade the cross implies: L = long (an upward cross), S = short (a downward cross)." } },
  { key: "count", header: (c) => `Signals with ${c.h} outcome`, filterLabel: (c) => `Signals with ${c.h} outcome`,
    help: (c) => ({ does: `Crosses of this type with a full ${c.h}${dTag(c.h)} forward window: the sample behind Right sign ${c.h} and Avg trade return ${c.h}.`, read: "When recent crosses are still inside their window the cell shows \"used / all crosses\". The minimum-signals setting counts all crosses.", note: "Each horizon column has its own sample; hover a horizon cell for its count. Horizons are trading days." }) },
  { key: "barsSinceLast", header: "Bars since last signal",
    help: { does: "Bars (in the detection timeframe) since the most recent cross of this type.", read: "0 = it crossed on the latest bar." } },
  { key: "lastSignalDate", header: "Last signal date", help: { does: "Date of the most recent cross of this type." } },
  { key: "hitRate", unit: "%", header: (c) => G.rightSign(c.h + dTag(c.h)),
    help: (c) => ({ ...GH.rightSign(c.h), read: `Long rows: right when the ${c.h} return is above 0. Short rows: right when it is below 0. 50% = coin flip.`, note: fwdNote }) },
  { key: "avgReturn", unit: "%", header: (c) => `Avg trade return ${c.h}${dTag(c.h)} %`,
    help: (c) => ({ does: `Average ${c.h} return after the cross, signed to the trade like Right sign: long rows show the price change, short (S) rows show minus the price change.`, read: "Positive is always good for the trade (on a short row +3% means the price fell 3%).", note: fwdNote }) },
  ...HORIZONS.map((h): ColumnDef<AtlCtx> => ({
    key: "horizon_" + h.label, unit: "%",
    header: `${h.label} (${h.days}d): right sign % · avg %`,
    filterLabel: `${h.label}: right sign %`,
    help: { does: `Right sign ${h.label} (share of signals whose return ${h.days} trading days on had the trade's sign) · average ${h.label} return signed to the trade (positive = good).`, read: "Sorts and filters on the right-sign share. Hover a cell for the median and the number of signals with a full window.", note: fwdNote },
  })),
  { key: "chart", header: "Chart", help: { does: "Open the name in Charts with its Fractal Trendlines (seeds + the pane indicator), replayed per 'Overlay as of'." } },
];
export const ATL_COL = catalogIndex(ATL_DEFS);
export const atlHeader = (key: string, h: string) => headerOf(ATL_COL[key], { h });
export const atlHelp = (key: string, h: string) => helpOf(ATL_COL[key], { h });

export function atlColumns(primaryHorizon: string): FilterColumn<BacktestRow>[] {
  const ctx: AtlCtx = { h: primaryHorizon };
  const L = (key: string) => filterLabelOf(ATL_COL[key], ctx);
  return [
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    { key: "n", type: "num", label: L("n"), get: (r) => r.n },
    { key: "kind", type: "cat", label: L("kind"), get: (r) => CROSS_KIND_LABELS[r.kind] ?? r.kind },
    { key: "direction", type: "cat", label: L("direction"), get: (r) => (r.direction === "long" ? "L" : "S") },
    { key: "count", type: "num", label: L("count"), get: (r) => signalsUsed(r, primaryHorizon) },
    { key: "barsSinceLast", type: "num", label: L("barsSinceLast"), get: (r) => r.barsSinceLast },
    { key: "lastSignalDate", type: "date", label: L("lastSignalDate"), get: (r) => r.lastSignalDate || null },
    { key: "hitRate", type: "num", label: L("hitRate"), get: (r) => pct100(r.hitRate[primaryHorizon]) },
    { key: "avgReturn", type: "num", label: L("avgReturn"), get: (r) => pct100(r.avgReturn[primaryHorizon]) },
    ...HORIZONS.map((h): FilterColumn<BacktestRow> => ({ key: "horizon_" + h.label, type: "num", label: L("horizon_" + h.label), get: (r) => pct100(r.hitRate[h.label]) })),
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
  const { minBars, scopeMode, inputSelection } = st;
  const { globalDates, baskets } = ctx;
  const isCancelled = ctx.isCancelled ?? (() => false);
  let dates: string[];
  let closes: number[];
  let highs: number[];
  let lows: number[];
  /** Metric runs (M5): the traded price aligned to `closes` (the metric). Null = price run. */
  let priceCloses: number[] | null = null;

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
  } else if ((scopeMode === "single" || scopeMode === "universe") && isMetricInput(inputSelection)) {
    // Trendlines on the metric (carried onto price dates, no lookahead), forward returns on
    // PRICE (docs/metric-expansion-plan.md §1.7). The old path read the metric as the traded price.
    // Universe (docs/metric-expansion-partial-plan.md P7): the page batch-loads the metric first
    // (primeSignalMetric), so each name reads it from that one request.
    const ss = await loadSignalSeries(row.ticker, inputSelection, { minBars: 1 });
    if (!ss || ss.dates.length < minBars) {
      return { skip: ss ? `only ${ss.dates.length} bars (need ${minBars}) for ${inputSelection.metric}` : `no workbook data for ${inputSelection.metric}` };
    }
    dates = ss.dates;
    closes = ss.signal;
    highs = ss.signal.slice();
    lows = ss.signal.slice();
    priceCloses = ss.price;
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

  return atlRowsFromBars(row, { dates, closes, highs, lows, ...(priceCloses ? { priceCloses } : {}) }, st, isCancelled);
}

/** The pure half of atlScanItem: daily bars → downsample → crosses → rows.
 *  Forward returns are always read on the DAILY closes (see horizonDays). */
export function atlRowsFromBars(
  row: TickerMeta,
  /** `priceCloses` (metric runs, M5): the traded price on the bars' dates — forward returns
   *  read it; absent = the closes themselves (price runs, unchanged). */
  bars: { dates: string[]; closes: number[]; highs: number[]; lows: number[]; priceCloses?: number[] },
  st: AtlScanSettings,
  isCancelled: () => boolean = () => false,
): { rows: BacktestRow[] } | { skip: string } {
  const { minBars, nValues, minSignals, timeframe } = st;
  const enabledKinds = st.enabledKinds instanceof Set ? st.enabledKinds : new Set(st.enabledKinds);
  const { dates, closes, highs, lows } = bars;
  const outcome = bars.priceCloses ?? closes;
  const out: BacktestRow[] = [];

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
      const sign = direction === "short" ? -1 : 1;
      const nUsed: Record<string, number> = {};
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
          if (futureIdx >= outcome.length) continue;
          const entryPrice = outcome[dailyIdx];
          if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;
          const exitPrice = outcome[futureIdx];
          if (!Number.isFinite(exitPrice)) continue;
          const ret = (exitPrice - entryPrice) / entryPrice;
          returns.push(ret);
          if (
            (direction === "long" && ret > 0) ||
            (direction === "short" && ret < 0)
          ) hits++;
        }
        // Same sample for all three: crosses with a full forward window.
        nUsed[horizon.label] = returns.length;
        hitRates[horizon.label] =
          returns.length > 0 ? hits / returns.length : NaN;
        // Signed to the trade (short: -raw) so positive = good, like hitRates.
        avgReturns[horizon.label] =
          returns.length > 0
            ? sign * (returns.reduce((acc, r) => acc + r, 0) / returns.length)
            : NaN;
        medReturns[horizon.label] =
          returns.length > 0 ? sign * median(returns) : NaN;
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
        nUsed,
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
