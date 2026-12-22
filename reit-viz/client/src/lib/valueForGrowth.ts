// Value for growth on the Book's Find tab (docs/long-short-candidates-plan.md §3.4, §14.1): each workbook name's
// "FFO yield + growth (NTM)" (higher is cheaper) and "PEG (P/FFO, NTM)" (lower is cheaper) as percentile ranks across
// the names asked about, averaged, then ranked again: 100 = the cheapest for its growth. The growth-adjusted study
// (docs/growth-adjusted-study-results.md) found both readings ranked the workbook REITs' next 3 months (rank IC +0.072,
// t 4.4, and +0.067, t 3.2).

export const VFG_YIELD = "FFO yield + growth (NTM)";
export const VFG_PEG = "PEG (P/FFO, NTM)";
export const VFG_METRICS = [VFG_YIELD, VFG_PEG] as const;
/** The filter's cut: the cheapest third for a new long, the richest third for a new short. */
export const VFG_THIRD = 100 / 3;

export interface ValueForGrowth {
  /** 0–100 across the names with a reading: 100 = the cheapest for its growth. */
  pct: number;
  yieldGrowth?: number;
  peg?: number;
  /** Each reading's own percentile (100 = cheapest). */
  yieldPct?: number;
  pegPct?: number;
}

/** Percentile ranks, 0 (the least) to 100 (the most), ties sharing their average place; a single value is 50. */
export function pctRanks(values: ReadonlyArray<readonly [string, number]>): Map<string, number> {
  const xs = values.filter(([, v]) => Number.isFinite(v)).slice().sort((a, b) => a[1] - b[1]);
  const out = new Map<string, number>();
  const n = xs.length;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && xs[j + 1][1] === xs[i][1]) j++;
    const place = (i + j) / 2;
    for (let k = i; k <= j; k++) out.set(xs[k][0], n > 1 ? (100 * place) / (n - 1) : 50);
    i = j + 1;
  }
  return out;
}

export function valueForGrowth(names: readonly string[], yieldGrowth: Record<string, number>, peg: Record<string, number>): Map<string, ValueForGrowth> {
  const uniq = [...new Set(names)];
  const yp = pctRanks(uniq.map((t) => [t, yieldGrowth[t]] as const));
  // Lower PEG is cheaper: rank its negative.
  const pp = pctRanks(uniq.map((t) => [t, Number.isFinite(peg[t]) ? -peg[t] : NaN] as const));
  const mean = new Map<string, number>();
  for (const t of uniq) {
    const xs = [yp.get(t), pp.get(t)].filter((x): x is number => x !== undefined);
    if (xs.length) mean.set(t, xs.reduce((a, b) => a + b, 0) / xs.length);
  }
  const final = pctRanks([...mean.entries()]);
  const out = new Map<string, ValueForGrowth>();
  for (const [t, pct] of final) {
    out.set(t, {
      pct,
      ...(Number.isFinite(yieldGrowth[t]) ? { yieldGrowth: yieldGrowth[t], yieldPct: yp.get(t) } : {}),
      ...(Number.isFinite(peg[t]) ? { peg: peg[t], pegPct: pp.get(t) } : {}),
    });
  }
  return out;
}

/** Does the name pass the filter for the side sought? A name without a reading doesn't. */
export function vfgPasses(v: ValueForGrowth | undefined, side: "long" | "short"): boolean {
  if (!v) return false;
  return side === "long" ? v.pct >= 100 - VFG_THIRD - 1e-9 : v.pct <= VFG_THIRD + 1e-9;
}
