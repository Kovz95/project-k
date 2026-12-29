// The PCA page's workbook-sized run (pages/PCA.tsx), moved out of the page as it stood so a run started elsewhere
// (the connector's research_optimize, in the screens' worker) is the page's own: Fundamentals, and the return modes
// (Factors, Clustering, Residual) on price, and its run on a metric's changes (pcaMetricRun). Only their exits changed:
// progress and the cancel are the caller's, and what the page set in its state is returned. Its group run (names
// outside the workbook) is lib/pcaGroupRun's.
import { alignAndClean, buildFundamentalsMatrix, buildMetricMatrix, buildPriceMatrix, clusterLoadings, computePCA, factorModelResiduals, selectColumns, thinCoverage,
  toLogReturns, toMetricChanges, weeklyPriceMatrix, type PcaResult, type PcaStandardizeMode, type ResidualRow } from "@/lib/pca";
import { densityGate } from "@shared/metricDensity";
import { getMetricSeries } from "@/lib/dataService";
import type { GroupPriceInput } from "@/lib/pcaMath";
import type { PcaGroupOut } from "@/lib/pcaGroupRun";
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

/** A METRIC's own observations must cover this share of the common window (P3). */
export const METRIC_MIN_COVERAGE = 0.7;

/** The page's run on a metric's changes (pages/PCA.tsx run, its metric branch), moved out of the page as it stood:
 *  workbook names only (other names carry no metric), one batch load. Only its exits changed, as pcaWorkbookRun's:
 *  progress and the cancel are the caller's, and what the page set in its state is returned. `offBook` is how many
 *  names in scope it leaves out for not being workbook names (the page's note says so). */
export async function pcaMetricRun(
  universeTickers: string[],
  sv: { metric: string; label: string; spec: { mode: "pct" | "level"; scale: number } },
  st: Omit<PcaWorkbookSettings, "selectedMetrics">,
  ctx: { sectorByTicker: Record<string, string>; offBook: number; isCancelled?: () => boolean; onProgress?: (p: { current: number; total: number }) => void },
): Promise<{ result: PcaRun; residualTicker?: string } | null> {
  const { mode, weeklyRet, minObsEff, numComponents, standardizeMode, kClusters } = st;
  const { sectorByTicker, offBook } = ctx;
  const isCancelled = ctx.isCancelled ?? (() => false);
  const tickers = universeTickers;
  if (tickers.length < 3) throw new Error("Need at least 3 workbook names in scope.");
  ctx.onProgress?.({ current: 0, total: 1 });
  const raw = await buildMetricMatrix(tickers, sv.metric);
  if (isCancelled()) return null;
  // Density guard: a quarterly (or monthly) series' daily changes are mostly zero, then a jump.
  const sparse: string[] = [];
  let firstReason = "";
  for (let c = 0; c < raw.tickers.length; c++) {
    const pts: { time: string; value: number }[] = [];
    for (let r = 0; r < raw.dates.length; r++) { const v = raw.prices[r][c]; if (v !== null) pts.push({ time: raw.dates[r], value: v }); }
    const g = pts.length ? densityGate("seasonal", pts) : null;
    if (!g || g.verdict === "block") { sparse.push(raw.tickers[c]); if (g && !firstReason) firstReason = g.reason; }
  }
  const dense = new Set(raw.tickers.filter((t) => !sparse.includes(t)));
  if (dense.size < 3) throw new Error(`${sv.metric}: ${firstReason || "no usable history"} PCA needs daily changes.`);
  let pm = selectColumns(raw, dense);
  if (weeklyRet) pm = weeklyPriceMatrix(pm);
  let cleaned = alignAndClean(pm, minObsEff);
  const thin = thinCoverage(raw, cleaned.dates, cleaned.tickers, METRIC_MIN_COVERAGE);
  if (thin.length) {
    const keep = new Set(cleaned.tickers.filter((t) => !thin.includes(t)));
    pm = selectColumns(pm, keep);
    cleaned = alignAndClean(pm, minObsEff);
  }
  if (cleaned.tickers.length < 3) throw new Error(`Too few names with enough ${sv.metric} history (need 3).`);
  if (cleaned.prices.length < numComponents + 2) throw new Error("Not enough observations for the requested components.");
  const changes = toMetricChanges(cleaned.prices, sv.spec);
  const obsDates = cleaned.dates.slice(1);
  const pca = computePCA(
    { rowLabels: obsDates, colLabels: cleaned.tickers, matrix: changes },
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
    residuals = factorModelResiduals(changes, pca.scores, numComponents, cleaned.tickers);
    const top = [...residuals].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
    if (top) residualTicker = top.ticker;
  }
  const result: PcaRun = {
    mode, pca, obsDates, pointLabels: cleaned.tickers, scatterSource: pca.loadings, colorKey, clusters, residuals, numComponents,
    dropped: cleaned.dropped.filter((t) => !thin.includes(t)),
    metric: { label: sv.label, metric: sv.metric, sparse, thin, offBook },
  };
  ctx.onProgress?.({ current: 1, total: 1 });
  return { result, ...(residualTicker ? { residualTicker } : {}) };
}

// ─── The group run's page side (pages/PCA.tsx), moved as it stood: its worker's run is lib/pcaGroupRun ───

/** The workbook names' closes as the page hands them to its group run: six at a time, each from its slim series. They
 *  keep the order asked (the page kept the order they arrived in, which moved the group's columns from run to run). */
export async function pcaGroupGiven(labels: string[]): Promise<GroupPriceInput[]> {
  const slots: (GroupPriceInput | null)[] = new Array(labels.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < labels.length) {
      const k = next++;
      const pts = await getMetricSeries(labels[k], "close", { slim: true }).catch(() => []);
      slots[k] = { label: labels[k], dates: pts.map((p) => p.time), values: pts.map((p) => p.value) };
    }
  }));
  return slots.filter((x): x is GroupPriceInput => x != null);
}

/** The page's state from the group run's answer (pages/PCA.tsx setGroupResult), and the residual it opens on. */
export function pcaGroupResult(
  out: PcaGroupOut, st: { mode: "factors" | "clustering" | "residual"; numComponents: number }, sectorByTicker: Record<string, string>,
): { result: PcaRun; residualTicker?: string } {
  const { mode, numComponents } = st;
  const clusterKey = out.clusters?.map((c: number) => `Cluster ${c + 1}`);
  let residualTicker: string | undefined;
  if (mode === "residual") {
    const top = [...(out.residuals as ResidualRow[])].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
    if (top) residualTicker = top.ticker;
  }
  return { result: {
    mode, pca: out.pca, obsDates: out.obsDates, pointLabels: out.tickers, scatterSource: out.pca.loadings,
    colorKey: clusterKey ?? out.tickers.map((t: string) => sectorByTicker[t] || "—"),
    clusters: out.clusters, residuals: out.residuals, numComponents, dropped: out.dropped,
    report: { missing: out.missing, tooShort: out.tooShort, stale: out.stale, bars: out.bars },
  }, ...(residualTicker ? { residualTicker } : {}) };
}
