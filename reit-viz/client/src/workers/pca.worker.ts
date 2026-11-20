// PCA group runs (docs/group-scope-plan.md §2.6). Loads, aligns and factors a
// group here, so none of it touches the main thread.
//
// Protocol:
//   in:  { type: "groupPca", ids, given, since, origin, minObs, numComponents, kClusters, standardizeMode, mode }
//   out: { type: "progress", phase, done, total } then { type: "result", result } or { type: "error", error }
import {
  GROUP_PCA_BARS, clusterLoadings, computePCA, computeTopPCA, factorModelResiduals, prepGroupPrices, toLogReturns, weeklySeries,
  type GroupPriceInput, type PcaStandardizeMode,
} from "@/lib/pcaMath";
import { loadBars } from "@/lib/yahooBars";

const post = (msg: unknown) => (self as any).postMessage(msg);
/** Jacobi stays exact and quick up to here. */
const EXACT_NAMES = 120;
const SHOWN_COMPONENTS = 10;

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== "groupPca") return;
  try {
    const { ids, given, since, origin, minObs, numComponents, kClusters, standardizeMode, mode, returns: retFreq } = msg as {
      ids: { id: string; label: string }[];
      given: GroupPriceInput[];
      since: string; origin: string; minObs: number; numComponents: number; kClusters: number;
      standardizeMode: PcaStandardizeMode; mode: "factors" | "clustering" | "residual";
      /** "weekly": week-end closes dated Friday (minObs is already in weeks). Absent = daily. */
      returns?: "daily" | "weekly";
    };
    const series = [...given];
    const of = new Map(ids.map((x) => [x.id.toUpperCase(), x.label]));
    const report = await loadBars(ids.map((x) => x.id), {
      origin, since, fields: ["adjCloses"],
      onChunk: (rows, done, total) => {
        for (const [sym, row] of Object.entries(rows)) {
          const label = of.get(sym.toUpperCase());
          if (label && row.adjCloses) series.push({ label, dates: row.dates, values: row.adjCloses });
        }
        post({ type: "progress", phase: "load", done, total });
      },
    });
    post({ type: "progress", phase: "compute", done: 0, total: 1 });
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
    post({
      type: "result",
      result: {
        pca, obsDates, tickers: prep.tickers, clusters, residuals,
        dropped: prep.dropped, tooShort: prep.tooShort, stale, missing,
        bars: Math.min(prep.dates.length, GROUP_PCA_BARS),
      },
    });
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
};
