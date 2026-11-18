// PCA data assembly. The math lives in lib/pcaMath.ts, so workers can run it.
import { getDates, getMetricSeries, getMetricSeriesForTickers, getMultiMetricForAllTickers } from "./dataService";
import type { PriceMatrix } from "./pcaMath";

export * from "./pcaMath";

export async function buildPriceMatrix(
  tickers: string[],
  priceMetric = "close",
  onProgress?: (done: number, total: number) => void,
): Promise<PriceMatrix> {
  const dates = await getDates();
  const dateIndex = new Map<string, number>();
  for (let i = 0; i < dates.length; i++) dateIndex.set(dates[i], i);

  const prices: (number | null)[][] = Array.from({ length: dates.length }, () =>
    new Array<number | null>(tickers.length).fill(null),
  );

  let done = 0;
  // Fire concurrently; getTickerRaw's internal 6-way limiter + in-flight dedup
  // throttles the underlying network. Progress ticks as each ticker resolves.
  await Promise.all(
    tickers.map(async (t, col) => {
      try {
        const series = await getMetricSeries(t, priceMetric, { slim: true });
        for (const pt of series) {
          const idx = dateIndex.get(pt.time);
          if (idx !== undefined && Number.isFinite(pt.value)) prices[idx][col] = pt.value;
        }
      } catch {
        /* leave column null — dropped later by alignAndClean */
      }
      done++;
      onProgress?.(done, tickers.length);
    }),
  );

  return { dates, tickers, prices };
}

/** The returns-mode matrix on a METRIC (docs/metric-expansion-partial-plan.md P3): one batch load
 *  for every name (never name by name), placed on the workbook dates. Values arrive in
 *  getMetricSeries units (decimal-percent metrics ×100). */
export async function buildMetricMatrix(tickers: string[], metric: string): Promise<PriceMatrix> {
  const [dates, got] = await Promise.all([getDates(), getMetricSeriesForTickers(tickers, [metric])]);
  const dateIndex = new Map<string, number>();
  for (let i = 0; i < dates.length; i++) dateIndex.set(dates[i], i);
  const prices: (number | null)[][] = Array.from({ length: dates.length }, () => new Array<number | null>(tickers.length).fill(null));
  tickers.forEach((t, col) => {
    const series = Object.values(got[t] ?? {})[0] ?? [];
    for (const pt of series) {
      const idx = dateIndex.get(pt.time);
      if (idx !== undefined && Number.isFinite(pt.value)) prices[idx][col] = pt.value;
    }
  });
  return { dates, tickers, prices };
}

/** The matrix restricted to `keep` (same dates, column order preserved). */
export function selectColumns(pm: PriceMatrix, keep: Set<string>): PriceMatrix {
  const cols = pm.tickers.map((t, i) => (keep.has(t) ? i : -1)).filter((i) => i >= 0);
  return { dates: pm.dates, tickers: cols.map((i) => pm.tickers[i]), prices: pm.prices.map((row) => cols.map((i) => row[i])) };
}

// ────────────────────────────────────────────────────────────────────────────
// 5. Fundamentals snapshot matrix (mode 4)
// ────────────────────────────────────────────────────────────────────────────

export interface FundamentalsMatrix {
  rowLabels: string[]; // tickers
  colLabels: string[]; // metrics
  matrix: number[][]; // tickers × metrics (mean-imputed)
  dropped: string[];
  sectorByTicker: Record<string, string>;
}

/**
 * Build a ticker × metric matrix from a single cross-sectional snapshot. Tickers
 * missing more than half their metrics are dropped; remaining nulls are
 * column-mean imputed. Always paired with correlation standardization (mixed
 * units).
 */
export async function buildFundamentalsMatrix(
  tickers: string[],
  metrics: string[],
  dateParam?: string,
): Promise<FundamentalsMatrix> {
  const rows = await getMultiMetricForAllTickers(metrics, dateParam);
  const wanted = new Set(tickers.map((t) => t.toUpperCase()));
  const picked = rows.filter((r) => wanted.has(r.ticker.toUpperCase()));

  const rowLabels: string[] = [];
  const raw: (number | null)[][] = [];
  const dropped: string[] = [];
  const sectorByTicker: Record<string, string> = {};

  for (const r of picked) {
    const vals = metrics.map((m) => {
      const v = r.values[m];
      return v !== null && v !== undefined && Number.isFinite(v) ? v : null;
    });
    const nullCount = vals.filter((v) => v === null).length;
    if (nullCount > metrics.length / 2) {
      dropped.push(r.ticker);
      continue;
    }
    rowLabels.push(r.ticker);
    raw.push(vals);
    sectorByTicker[r.ticker] = r.sector || "";
  }

  // Column-mean imputation.
  const p = metrics.length;
  const colMean = new Array(p).fill(0);
  for (let j = 0; j < p; j++) {
    let sum = 0;
    let cnt = 0;
    for (const row of raw) {
      if (row[j] !== null) {
        sum += row[j] as number;
        cnt++;
      }
    }
    colMean[j] = cnt > 0 ? sum / cnt : 0;
  }
  const matrix = raw.map((row) => row.map((v, j) => (v === null ? colMean[j] : v)));

  return { rowLabels, colLabels: metrics, matrix, dropped, sectorByTicker };
}
