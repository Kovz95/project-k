// Metrics reit-viz no longer carries (docs/implied-cap-rate-removal-plan.md).
//
// A retired metric is dropped by the parsers (scripts/parse-workbook.py RETIRED_METRICS,
// kept identical by scripts/test-retired-metrics.ts), by "update" upload merges, and once
// from the stored data of every mode (server/retireMetrics.ts). Names compare
// case-insensitively, trimmed.
//
// "Implied cap rate": the FactSet workbook row was zero on 99.7 % of dates (a value only on
// refresh days), so the Heatmap's Conviction and three Ranking presets averaged in a column
// of zeros. Company-reported cap rates from the fundamentals workbooks are a different
// series and stay.
export const RETIRED_METRICS: readonly string[] = ["Implied cap rate"];

const RETIRED = new Set(RETIRED_METRICS.map((m) => m.trim().toLowerCase()));

export function isRetiredMetric(name: string): boolean {
  return RETIRED.has(String(name).trim().toLowerCase());
}
