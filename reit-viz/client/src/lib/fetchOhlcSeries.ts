/**
 * fetchOhlcSeries — thin adapter over dataService.getOhlcData().
 *
 * Transposes the OhlcPoint[] array-of-objects returned by dataService into
 * the columnar OhlcSeries shape { dates[], opens[], highs[], lows[], closes[], volumes[] }.
 * Applies optional start/end date filtering before transposing.
 * volumes[] comes from the stored "Volume (shares)" series (0 where a name has none).
 */

import { getOhlcData, getMetricSeries } from "@/lib/dataService";

export interface OhlcSeries {
  dates: string[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
}

/**
 * Fetch OHLCV data for a ticker in columnar format.
 *
 * @param ticker - Uppercase ticker symbol (e.g. "SPY")
 * @param options.start - ISO date string lower bound (inclusive)
 * @param options.end   - ISO date string upper bound (inclusive)
 * @returns Columnar OHLCV arrays sorted ascending, or empty arrays on error.
 */
export async function fetchOhlcSeries(
  ticker: string,
  options?: { start?: string; end?: string; [key: string]: any }
): Promise<OhlcSeries> {
  const empty: OhlcSeries = { dates: [], opens: [], highs: [], lows: [], closes: [], volumes: [] };
  try {
    // Slim, issued together so they merge into ONE request of OHLC + volume
    // (lib/slimBatch) — sweeps call this for every name in the universe.
    const volP = getMetricSeries(ticker, "Volume (shares)", { slim: true }).catch(() => [] as { time: string; value: number }[]);
    let ohlc = await getOhlcData(ticker, { slim: true });

    const { start, end } = options ?? {};
    if (start) ohlc = ohlc.filter((p) => p.time >= start!);
    if (end)   ohlc = ohlc.filter((p) => p.time <= end!);

    // Transpose array-of-objects → columnar arrays
    const dates:  string[] = [];
    const opens:  number[] = [];
    const highs:  number[] = [];
    const lows:   number[] = [];
    const closes: number[] = [];
    const volumes: number[] = [];

    // Daily volume from the stored "Volume (shares)" series (same slim record
    // as the OHLC — no extra download). Was hard-wired to 0, so every
    // volume-based signal in Universal / Scanner / Setups / Similar Setups was
    // gated off. Names without stored volume keep 0 (callers check hasVolume).
    const volByDate = new Map<string, number>();
    try {
      for (const p of await volP) {
        if (Number.isFinite(p.value)) volByDate.set(String(p.time), p.value);
      }
    } catch { /* no volume series */ }

    for (const { time, open, high, low, close } of ohlc) {
      dates.push(time);
      opens.push(open);
      highs.push(high);
      lows.push(low);
      closes.push(close);
      volumes.push(volByDate.get(String(time)) ?? 0);
    }

    return { dates, opens, highs, lows, closes, volumes };
  } catch {
    return empty;
  }
}
