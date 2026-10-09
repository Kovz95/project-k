// Ranking — the composite score (direction- and weight-adjusted mean of each
// metric's cross-sectional z), moved out of pages/Ranking.tsx so the page and
// its nightly alert (server/alerts/adapters.ts) score identically.

// Default composite signs for the pair metrics, per the Weights contract (− = "lower
// z is better"): a cheap A-vs-B has a LOW ratio z / %ile, and rising ratio momentum
// is good. Applied as defaults rather than seeded on click so a restored workspace
// (or one saved after Weights → Reset) scores identically to a fresh Pairs click.
export const PAIR_METRIC_DIRS: Record<string, number> = {
  "Ratio Z": -1,
  "Ratio %ile": -1,
  "Mom 3M": 1,
  "Mom 6M": 1,
};

/** Composite sign for a metric: explicit user choice, else the pair default, else +1. */
export function resolveDir(metric: string, dirs: Record<string, number>): 1 | -1 {
  const d = dirs[metric] !== undefined ? dirs[metric] : PAIR_METRIC_DIRS[metric];
  return d === -1 ? -1 : 1;
}

export function computeZScores(values: (number | null)[]): (number | null)[] {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length < 2) return values.map(() => null);
  const mean = valid.reduce((s, v) => s + v, 0) / valid.length;
  const std = Math.sqrt(valid.reduce((s, v) => s + (v - mean) ** 2, 0) / (valid.length - 1));
  if (std === 0) return values.map((v) => (v !== null ? 0 : null));
  return values.map((v) => (v !== null ? (v - mean) / std : null));
}

/** Each metric's cross-sectional z over `rows` (index-aligned with rows). */
export function crossSectionalZ(rows: { values: Record<string, number | null> }[], metrics: string[]): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  for (const metric of metrics) out[metric] = computeZScores(rows.map((r) => r.values[metric] ?? null));
  return out;
}

/** Composite z of row `idx`: Σ dir·w·z / Σ w over the metrics with a z (null if none). */
export function compositeZAt(
  zByMetric: Record<string, (number | null)[]>, idx: number, metrics: string[],
  weights: Record<string, number>, dirs: Record<string, number>,
): number | null {
  let zSum = 0, weightSum = 0, zCount = 0;
  for (const metric of metrics) {
    const z = zByMetric[metric]?.[idx] ?? null;
    if (z === null) continue;
    const dir = resolveDir(metric, dirs);
    const w = weights[metric] !== undefined ? weights[metric] : 1;
    zSum += dir * z * w;
    weightSum += w;
    zCount++;
  }
  return zCount > 0 && weightSum > 0 ? zSum / weightSum : null;
}
