// Which chart pane a seeded overlay (S/R level / trendline sent from Levels,
// Fib, Pattern Screener …) belongs on. Seeds are stored under the FIRST leg's
// ticker for a pair, so the same slot holds price-unit seeds for the ticker
// and ratio-unit seeds for every A/B pair starting with it. A seed carries
// `metric` ("ratio" for a pair, else "close") and, for a pair, `pair` ("A/B").
// Seeds without them (older ones) are treated as price seeds.

/** "A/B" of the pane's ratio series (label "A / B — …"), else null. */
export function panePairOf(paneSeries: Array<{ metric?: string; label?: string } | null | undefined>): string | null {
  for (const s of paneSeries) {
    if (s?.metric !== "ratio") continue;
    const m = /^(.+?)\s*\/\s*(.+?)\s+—/.exec(String(s.label ?? ""));
    if (m) return `${m[1].trim()}/${m[2].trim()}`.toUpperCase();
  }
  return null;
}

/** Seed key for a pair: "A/B" (upper case). */
export const pairKeyOf = (a?: string | null, b?: string | null): string | undefined =>
  a && b ? `${a}/${b}`.toUpperCase() : undefined;

/** Does a seed fit a pane showing `metrics` (and ratio pair `panePair`)? */
export function seedFitsPane(seed: any, metrics: Set<string>, panePair: string | null): boolean {
  const pair = seed?.pair ? String(seed.pair).toUpperCase() : null;
  const metric = String(seed?.metric || (pair ? "ratio" : "close"));
  if (!metrics.has(metric)) return false;
  // Another pair that shares the first leg: not this pane.
  if (metric === "ratio" && pair && panePair && pair !== panePair) return false;
  return true;
}
