// Correlation › Drivers: which factors (the cached macro series, and the saved and auto baskets if asked) move with a
// name or a basket's aggregate close, scanned over windows and leads / lags (lib/driverScan). The
// run moved as it stood from pages/Correlation's DriverScanPanel, which calls it, so the connector's run
// (server/alerts/pageRuns.ts, research-driver-scan) scans by the page's own code.
import { runDriverScan, type DriverScanRunResult } from "@/lib/driverScan";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import type { Basket } from "@/lib/useBaskets";

/** A basket's spec in Correlation's series lists (`BASKET:<id>`). */
export const BASKET_SPEC_PREFIX = "BASKET:";

export interface DriverScanFor {
  ticker: string;
  /** The target is a basket's aggregate close (targetBasket). */
  isBasketTarget: boolean;
  targetBasket: Basket | null;
  targetMode: string;
  includeMacro: boolean;
  includeBaskets: boolean;
  /** Every basket the page holds (saved, then auto): the candidates when includeBaskets. */
  baskets: Basket[];
  minObs: number;
  signal: AbortSignal;
  onProgress: (p: { done: number; total: number; phase: string }) => void;
}

/** The page's scan. Throws its messages (an empty basket, no data, too few observations). */
export async function driverScanFor({ ticker, isBasketTarget, targetBasket, targetMode, includeMacro, includeBaskets, baskets, minObs, signal, onProgress }: DriverScanFor): Promise<DriverScanRunResult> {
  // Basket target: aggregate close as the target series. Fund factors key
  // off a single ticker's workbook metrics, so they're skipped for baskets.
  const loadBasketSeries = async (b: Basket) => {
    const ohlc = await getBasketOhlc(buildBasketOhlc(b.tickers, b, { weighting: b.weighting, rebalance: b.rebalance }));
    if (!ohlc || !ohlc.dates || ohlc.dates.length === 0) return null;
    return ohlc.dates
      .map((d, i) => ({ time: d, value: ohlc.closes[i] }))
      .filter((p) => Number.isFinite(p.value));
  };
  let priceOverride: { time: string; value: number }[] | undefined;
  if (isBasketTarget) {
    if (targetBasket!.tickers.length === 0) throw new Error(`Basket "${targetBasket!.name}" is empty.`);
    priceOverride = (await loadBasketSeries(targetBasket!)) ?? undefined;
    if (!priceOverride) throw new Error(`No data for basket "${targetBasket!.name}".`);
  }
  // Basket factors: every saved + auto basket's aggregate close as a
  // candidate driver (the target basket itself is excluded).
  const extraFactors: { spec: string; label: string; category: string; data: { time: string; value: number }[] }[] = [];
  if (includeBaskets) {
    const candidates = baskets.filter((b) => b.tickers.length > 0 && !(isBasketTarget && b.id === targetBasket!.id));
    let loaded = 0;
    const chunk = 6;
    for (let i = 0; i < candidates.length; i += chunk) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const batch = candidates.slice(i, i + chunk);
      const series = await Promise.all(batch.map((b) => loadBasketSeries(b).catch(() => null)));
      batch.forEach((b, j) => {
        if (series[j]) extraFactors.push({ spec: `${BASKET_SPEC_PREFIX}${b.id}`, label: b.name, category: "Basket", data: series[j]! });
      });
      loaded = Math.min(i + chunk, candidates.length);
      onProgress({ done: loaded, total: candidates.length, phase: "baskets" });
    }
  }
  return runDriverScan({
    ticker: isBasketTarget ? `${BASKET_SPEC_PREFIX}${targetBasket!.id}` : ticker,
    targetMode,
    includeMacro,
    minObs,
    signal,
    priceOverride,
    extraFactors,
    onProgress: (done: number, total: number, phase: string) => {
      onProgress({ done, total, phase });
    },
  });
}
