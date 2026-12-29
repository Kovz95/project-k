// The PCA page's group run (docs/group-scope-plan.md §2.6): names outside the workbook, or more names than the
// page's own eigensolve takes. Its worker's run (workers/pca.worker.ts: the load, the alignment and the factoring),
// moved as it stood so a run started elsewhere (the connector's research_optimize, in the screens' worker) is the
// page's own; only its exits changed (progress is a callback, the result is returned, an error thrown). It loads
// lib/pcaMath and the bar loader only, as the worker did. The page's part (the workbook names' closes it gathers, and
// how it reads the answer) is lib/pcaRun's pcaGroupGiven and pcaGroupResult.
import {
  GROUP_PCA_BARS, clusterLoadings, computePCA, computeTopPCA, factorModelResiduals, prepGroupPrices, toLogReturns, weeklySeries,
  type GroupPriceInput, type PcaResult, type PcaStandardizeMode, type ResidualRow,
} from "@/lib/pcaMath";
import { loadBars } from "@/lib/yahooBars";

/** Jacobi stays exact and quick up to here. */
const EXACT_NAMES = 120;
const SHOWN_COMPONENTS = 10;

/** What the group run is asked (the worker's message less its type). */
export interface PcaGroupAsk {
  ids: { id: string; label: string }[];
  given: GroupPriceInput[];
  since: string; origin?: string; minObs: number; numComponents: number; kClusters: number;
  standardizeMode: PcaStandardizeMode; mode: "factors" | "clustering" | "residual";
  /** "weekly": week-end closes dated Friday (minObs is already in weeks). Absent = daily. */
  returns?: "daily" | "weekly";
}
/** What the group run answers (the worker's result). */
export interface PcaGroupOut {
  pca: PcaResult; obsDates: string[]; tickers: string[]; clusters?: number[]; residuals?: ResidualRow[];
  dropped: string[]; tooShort: string[]; stale: string[]; missing: string[]; bars: number;
}

/** The worker's run: the other names' bars from the store (`ids`), with the workbook's (`given`), aligned on their
 *  shared days, then factored. It throws the worker's own messages. */
export async function pcaGroupCompute(ask: PcaGroupAsk, onProgress: (p: { phase: string; done: number; total: number }) => void = () => {}): Promise<PcaGroupOut> {
  const { ids, given, since, origin, minObs, numComponents, kClusters, standardizeMode, mode, returns: retFreq } = ask;
  const series = [...given];
  const of = new Map(ids.map((x) => [x.id.toUpperCase(), x.label]));
  const report = await loadBars(ids.map((x) => x.id), {
    origin, since, fields: ["adjCloses"],
    onChunk: (rows, done, total) => {
      for (const [sym, row] of Object.entries(rows)) {
        const label = of.get(sym.toUpperCase());
        if (label && row.adjCloses) series.push({ label, dates: row.dates, values: row.adjCloses });
      }
      onProgress({ phase: "load", done, total });
    },
  });
  onProgress({ phase: "compute", done: 0, total: 1 });
  const named = (list: string[]) => list.map((m) => of.get(m.toUpperCase()) ?? m);
  const missing = named(report.missing);
  const stale = [...named(report.stale)];
  const weekly = retFreq === "weekly";
  const prep = weekly
    ? prepGroupPrices(series.map(weeklySeries), minObs, Math.round(GROUP_PCA_BARS / 5))
    : prepGroupPrices(series, minObs);
  for (const s of prep.stale) if (!stale.includes(s)) stale.push(s);
  if (prep.tickers.length < 2) throw new Error("Too few names with enough price history in this group.");
  if (prep.prices.length < numComponents + 2) throw new Error("Not enough observations for the requested components.");

  const returns = toLogReturns(prep.prices);
  const obsDates = prep.dates.slice(1);
  const input = { rowLabels: obsDates, colLabels: prep.tickers, matrix: returns };
  const shown = Math.min(prep.tickers.length, SHOWN_COMPONENTS);
  const pca = prep.tickers.length <= EXACT_NAMES
    ? computePCA(input, { mode: standardizeMode, maxComponents: shown })
    : computeTopPCA(input, { mode: standardizeMode, maxComponents: shown });
  const clusters = mode === "clustering" ? clusterLoadings(pca.loadings, Math.max(2, numComponents), kClusters) : undefined;
  const residuals = mode === "residual" ? factorModelResiduals(returns, pca.scores, numComponents, prep.tickers) : undefined;
  return {
    pca, obsDates, tickers: prep.tickers, clusters, residuals,
    dropped: prep.dropped, tooShort: prep.tooShort, stale, missing,
    bars: Math.min(prep.dates.length, GROUP_PCA_BARS),
  };
}
