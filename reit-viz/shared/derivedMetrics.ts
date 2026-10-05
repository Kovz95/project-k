/**
 * Metrics offered in every picker that are NOT workbook rows: they are derived
 * from parsed series on read. Shared by the client raw-data view
 * (dataService.ts lazyRaw) and the server batch endpoints (routes.ts) so both
 * sides resolve the same names to the same numbers.
 */

/** Realized (historical) volatility: annualized stdev of daily log returns of
 *  `close` over a trailing window of N trading days, in PERCENT (25 = 25%). */
export const HV_WINDOWS: Record<string, number> = {
  "HV 30D": 30,
  "HV 60D": 60,
  "HV 90D": 90,
  "HV 180D": 180,
};

/** Picker names that read another stored series verbatim. */
export const METRIC_ALIASES: Record<string, string> = {
  "Volume": "Volume (shares)",
};

export function isHVMetric(metric: string): boolean {
  return metric in HV_WINDOWS;
}

/** True when `metric` is resolved by derivedPairs() rather than stored. */
export function isDerivedSeriesMetric(metric: string): boolean {
  return metric in HV_WINDOWS || metric in METRIC_ALIASES;
}

/**
 * Rolling realized vol from [dateIdx, close] pairs sorted by dateIdx. A value
 * is emitted at each close that ends a full window of `window` returns.
 * Non-positive closes break the return chain (no log return across them).
 */
export function computeHVPairs(closes: [number, number][], window: number): [number, number][] {
  const out: [number, number][] = [];
  const rets: number[] = [];
  let sum = 0, sumSq = 0;
  let prev: number | null = null;
  for (const [idx, c] of closes) {
    if (!(c > 0) || !Number.isFinite(c)) { prev = null; continue; }
    if (prev !== null) {
      const r = Math.log(c / prev);
      rets.push(r);
      sum += r; sumSq += r * r;
      if (rets.length > window) {
        const old = rets[rets.length - 1 - window];
        sum -= old; sumSq -= old * old;
      }
      if (rets.length >= window) {
        const mean = sum / window;
        const variance = Math.max(0, (sumSq - window * mean * mean) / (window - 1));
        out.push([idx, Math.sqrt(variance * 252) * 100]);
      }
    }
    prev = c;
  }
  return out;
}

/**
 * Resolve a derived metric from a ticker's stored series. `get` returns the
 * sorted [dateIdx, value] pairs for a stored metric (or undefined). Returns
 * undefined when `metric` isn't derived or its source series is missing.
 */
export function derivedPairs(
  metric: string,
  get: (stored: string) => [number, number][] | undefined,
): [number, number][] | undefined {
  const alias = METRIC_ALIASES[metric];
  if (alias) return get(alias);
  const window = HV_WINDOWS[metric];
  if (window) {
    const closes = get("close");
    if (!closes?.length) return undefined;
    const hv = computeHVPairs(closes, window);
    return hv.length ? hv : undefined;
  }
  return undefined;
}
