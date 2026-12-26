// The PCA page's workbook-sized run (pages/PCA.tsx), moved out of the page as it stood so a run started elsewhere
// (the connector's research_optimize, in the screens' worker) is the page's own: Fundamentals, and the return modes
// (Factors, Clustering, Residual) on price. Only its exits changed: progress and the cancel are the caller's, and
// what the page set in its state is returned. The page keeps its other runs (a metric's changes, the group run).
import { alignAndClean, buildFundamentalsMatrix, buildPriceMatrix, clusterLoadings, computePCA, factorModelResiduals, toLogReturns, weeklyPriceMatrix,
  type PcaResult, type PcaStandardizeMode, type ResidualRow } from "@/lib/pca";
import type { PCA_MODE_VALUES } from "@/lib/pcaDefaults";

export type PcaMode = (typeof PCA_MODE_VALUES)[number];

export interface PcaRun {
  mode: PcaMode;
  pca: PcaResult;
  obsDates: string[]; // observation dates for factor series (empty in fundamentals)
  pointLabels: string[]; // scatter point labels (tickers)
  scatterSource: number[][]; // per-point component coordinates (loadings, or scores for fundamentals)
  colorKey: string[]; // sector (or cluster label) per point → color
  clusters?: number[];
  residuals?: ResidualRow[];
  numComponents: number;
  dropped: string[];
  /** Group runs only: what was left out and why. */
  report?: { missing: string[]; tooShort: string[]; stale: string[]; bars: number };
  /** Returns modes on a METRIC (docs/metric-expansion-partial-plan.md P3): what was measured and
   *  who was left out. Absent on price runs. */
  metric?: { label: string; metric: string; sparse: string[]; thin: string[]; offBook: number };
}

export const absOrNeg = (v: number) => (Number.isFinite(v) ? Math.abs(v) : -Infinity);

/** What a workbook-sized run reads of the page's state. */
export interface PcaWorkbookSettings {
  mode: PcaMode; selectedMetrics: string[]; weeklyRet: boolean; minObsEff: number; numComponents: number;
  standardizeMode: PcaStandardizeMode; kClusters: number;
}

/** The run on workbook names: the result the page shows, and the name its residual chart opens on. Null when cancelled. */
export async function pcaWorkbookRun(
  universeTickers: string[],
  st: PcaWorkbookSettings,
  ctx: { sectorByTicker: Record<string, string>; isCancelled?: () => boolean; onProgress?: (p: { current: number; total: number }) => void },
): Promise<{ result: PcaRun; residualTicker?: string } | null> {
  const { mode, selectedMetrics, weeklyRet, minObsEff, numComponents, standardizeMode, kClusters } = st;
  const { sectorByTicker } = ctx;
  const isCancelled = ctx.isCancelled ?? (() => false);
  const tickers = universeTickers;
  if (tickers.length < 3) throw new Error("Need at least 3 tickers in the universe.");

  if (mode === "fundamentals") {
    if (selectedMetrics.length < 2) throw new Error("Select at least 2 fundamental metrics.");
    ctx.onProgress?.({ current: 0, total: 1 });
    const fm = await buildFundamentalsMatrix(tickers, selectedMetrics);
    if (fm.rowLabels.length < 3) throw new Error("Too few tickers with complete fundamentals.");
    const pca = computePCA(
      { rowLabels: fm.rowLabels, colLabels: fm.colLabels, matrix: fm.matrix },
      { mode: "correlation", maxComponents: Math.min(fm.colLabels.length, 10) },
    );
    // Scatter = tickers projected onto scores; loadings heatmap rows = metrics.
    const result: PcaRun = {
      mode,
      pca,
      obsDates: [],
      pointLabels: fm.rowLabels,
      scatterSource: pca.scores,
      colorKey: fm.rowLabels.map((t) => sectorByTicker[t] || "—"),
      numComponents,
      dropped: fm.dropped,
    };
    ctx.onProgress?.({ current: 1, total: 1 });
    return { result };
  }

  // Return-based modes (factors / clustering / residual).
  ctx.onProgress?.({ current: 0, total: tickers.length });
  const pm0 = await buildPriceMatrix(tickers, "close", (d, t) => {
    if (!isCancelled()) ctx.onProgress?.({ current: d, total: t });
  });
  if (isCancelled()) return null;
  const pm = weeklyRet ? weeklyPriceMatrix(pm0) : pm0;
  const cleaned = alignAndClean(pm, minObsEff);
  if (cleaned.tickers.length < 2) throw new Error("Too few tickers with sufficient price history.");
  if (cleaned.prices.length < numComponents + 2) {
    throw new Error("Not enough observations for the requested components.");
  }
  const returns = toLogReturns(cleaned.prices);
  const obsDates = cleaned.dates.slice(1);
  const pca = computePCA(
    { rowLabels: obsDates, colLabels: cleaned.tickers, matrix: returns },
    { mode: standardizeMode, maxComponents: Math.min(cleaned.tickers.length, 10) },
  );

  let clusters: number[] | undefined;
  let colorKey: string[];
  if (mode === "clustering") {
    clusters = clusterLoadings(pca.loadings, Math.max(2, numComponents), kClusters);
    colorKey = clusters.map((c) => `Cluster ${c + 1}`);
  } else {
    colorKey = cleaned.tickers.map((t) => sectorByTicker[t] || "—");
  }

  let residuals: ResidualRow[] | undefined;
  let residualTicker: string | undefined;
  if (mode === "residual") {
    residuals = factorModelResiduals(returns, pca.scores, numComponents, cleaned.tickers);
    const top = [...residuals].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
    if (top) residualTicker = top.ticker;
  }

  return { result: {
    mode,
    pca,
    obsDates,
    pointLabels: cleaned.tickers,
    scatterSource: pca.loadings,
    colorKey,
    clusters,
    residuals,
    numComponents,
    dropped: cleaned.dropped,
  }, ...(residualTicker ? { residualTicker } : {}) };
}
