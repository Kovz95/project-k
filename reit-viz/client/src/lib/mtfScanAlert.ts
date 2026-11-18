// MTF Setups — the page's scan loop (pages/MTFSetups.tsx handleRun) as one
// function for the nightly alert (server/alerts/adapters.ts): per target,
// build the bundle (ticker or A/B pair), runMtfScan (which falls back to the
// Daily base when a symbol has no usable hourly data), and on a multi-symbol
// scan keep each symbol's top PER_SYMBOL_KEEP by hit rate.
import { buildMtfBundle, buildPairMtfBundle, buildMetricMtfBundle } from "@/lib/mtfData";
import { runMtfScan, type MtfSettings, type MtfSetupRow } from "@/lib/mtfEngine";

export const MTF_PER_SYMBOL_KEEP = 300;

export type MtfScanTarget = { kind: "ticker"; ticker: string } | { kind: "pair"; a: string; b: string };

/** Qualified rows, plus each symbol's base-series length (a row with
 *  lastFiredIdx === baseBars − 1 fired on the latest bar). */
export async function runMtfScanTarget(t: MtfScanTarget, settings: MtfSettings, multi: boolean): Promise<{ rows: MtfSetupRow[]; baseBars: Map<string, number> }> {
  const baseBars = new Map<string, number>();
  let b;
  try {
    // Conditions on a metric (P15): single names read the metric; pairs keep the ratio.
    b = t.kind === "ticker" ? (settings.condMetric ? await buildMetricMtfBundle(t.ticker, settings.condMetric) : await buildMtfBundle(t.ticker)) : await buildPairMtfBundle(t.a, t.b);
  } catch {
    return { rows: [], baseBars };
  }
  const res = await runMtfScan({ bundle: b, settings, onProgress: () => {}, cancelRef: { current: false } });
  const kept = multi ? [...res.qualified].sort((x, y) => y.hitRate - x.hitRate).slice(0, MTF_PER_SYMBOL_KEEP) : res.qualified;
  for (const r of kept) baseBars.set(r.symbol, res.baseBars);
  return { rows: kept, baseBars };
}
