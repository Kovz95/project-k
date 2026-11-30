// Per-name metric availability for pickers tied to a chosen ticker or pair —
// the same rule as the Charts tab's Pick Series: a metric is offered only when
// the name has data for it AND its last point is current (shared isFreshAt:
// within 63 trading days of the name's own last close, 378 for event series
// such as guidance). Pair symbols ("A/B") need both legs; baskets and
// synthetic series ("Attr: …") are always allowed. While the coverage
// is loading (or with no name chosen), everything is allowed, so pickers never
// flash empty.
import { useEffect, useMemo, useState } from "react";
import { getSeriesCoverage } from "@/lib/dataService";
import { isFreshAt } from "@shared/derivedMetrics";
import { SYNTHETIC_TICKERS } from "@/lib/comparedStocks";

/** `symbols` for a MetricPicker tied to chosen ticker(s): real tickers, "A/B"
 *  pairs and Yahoo / Global symbols narrow the list to what that name has (so
 *  another company's uploaded fundamentals never show); synthetic series
 *  (PAIRS, CORR, FORMULA…), MACRO, "__" pseudo-tickers, baskets and empty picks
 *  are dropped. Returns undefined (no filter) when nothing usable is left. */
export function metricCoverageSymbols(...tickers: (string | null | undefined)[]): string[] | undefined {
  const out = tickers.filter((t): t is string =>
    !!t && t !== "MACRO" && !t.startsWith("__") && !t.startsWith("BASKET:") && !SYNTHETIC_TICKERS.has(t));
  return out.length ? out : undefined;
}

const ALWAYS = [/^Attr: /, /^__/];

function legsOf(symbol: string): string[] {
  return symbol.split("/").map((s) => s.trim().toUpperCase()).filter((s) => s && !s.startsWith("BASKET:"));
}

export interface MetricCoverage {
  /** True once coverage for the current names has loaded. */
  ready: boolean;
  /** Offer `metric` for the chosen name(s)? */
  has: (metric: string) => boolean;
}

/**
 * @param symbols  tickers / "A/B" pairs the picker applies to
 * @param candidates  metrics the picker could offer
 * @param mode  "all" = every symbol must have the metric (pairs, both legs);
 *              "any" = at least one symbol (compare panels)
 */
export function useMetricCoverage(
  symbols: (string | null | undefined)[],
  candidates: string[],
  mode: "all" | "any" = "all",
): MetricCoverage {
  const symKey = symbols.filter(Boolean).map((s) => String(s).toUpperCase()).join("|");
  const candKey = useMemo(() => [...new Set([...candidates, "close"])].sort().join("\u0001"), [candidates]);
  const [state, setState] = useState<{ key: string; ok: Set<string> } | null>(null);

  useEffect(() => {
    const groups = symKey ? symKey.split("|").map(legsOf).filter((g) => g.length) : [];
    if (!groups.length) { setState(null); return; }
    let cancelled = false;
    const cands = candKey.split("\u0001");
    const allLegs = [...new Set(groups.flat())];
    Promise.all(allLegs.map((l) => getSeriesCoverage(l, cands).then((m) => [l, m] as const)))
      .then((pairs) => {
        if (cancelled) return;
        const cov = new Map(pairs);
        const legOk = (leg: string, m: string) => {
          const c = cov.get(leg);
          const idx = c?.get(m);
          if (idx === undefined) return false;
          const close = c!.get("close");
          return close === undefined || isFreshAt(m, idx, close);
        };
        // A symbol has the metric when every leg does (pair = both legs).
        const symOk = (legs: string[], m: string) => legs.every((l) => legOk(l, m));
        const ok = new Set<string>();
        for (const m of cands) {
          const hits = groups.map((g) => symOk(g, m));
          if (mode === "all" ? hits.every(Boolean) : hits.some(Boolean)) ok.add(m);
        }
        setState({ key: `${symKey}#${candKey}#${mode}`, ok });
      })
      .catch(() => { if (!cancelled) setState(null); });
    return () => { cancelled = true; };
  }, [symKey, candKey, mode]);

  const ok = state && state.key === `${symKey}#${candKey}#${mode}` ? state.ok : null;
  return useMemo(() => ({
    ready: !!ok,
    has: (m: string) => !ok || ok.has(m) || ALWAYS.some((re) => re.test(m)),
  }), [ok]);
}

/** Drop metrics the coverage rules out from category groups (`keep` = the
 *  current selection, always kept so the control never shows blank). */
export function filterGroupsByCoverage<G extends { metrics: string[] }>(groups: G[], cov: MetricCoverage, keep?: string | null): G[] {
  if (!cov.ready) return groups;
  return groups
    .map((g) => ({ ...g, metrics: g.metrics.filter((m) => m === keep || cov.has(m)) }))
    .filter((g) => g.metrics.length > 0);
}
