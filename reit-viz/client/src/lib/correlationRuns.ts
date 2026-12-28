// The Correlation page's settings and run rules (pages/Correlation.tsx), moved out of the page as they stood so the
// page and the connector's runs (server/alerts/pageRuns.ts) read one set: the Pairwise, Matrix and Dislocations
// tabs' defaults, when a matrix or a scan runs as a group run, a matrix's lookback in its own bars, the vols HRP
// weighs by, and a dislocation scan's settings.
import { getMetricSeries } from "@/lib/dataService";
import { closeVolOnBars } from "@/lib/hrp";
import { holidayCalendarFor } from "@shared/usMarketCalendar";
import type { DataPoint } from "@/lib/corrMatrixMath";
import type { ScanMode } from "@/lib/dislocKernel";

export type CorrMode = "returns" | "changes" | "levels" | "sensitivity";
export const CORR_MODES: CorrMode[] = ["returns", "changes", "levels", "sensitivity"];
/** The Pairwise tab's statistics sample: all history, or the last N years. */
export type CorrSample = "all" | "1y" | "3y" | "5y" | "10y";
export const CORR_SAMPLES: { key: CorrSample; label: string }[] = [{ key: "all", label: "All" }, { key: "1y", label: "1Y" }, { key: "3y", label: "3Y" }, { key: "5y", label: "5Y" }, { key: "10y", label: "10Y" }];

/** The Pairwise tab as it opens. */
export const PAIRWISE_DEFAULTS = { mode: "returns" as CorrMode, window: 60, freq: "daily" as const, lag: 0, sample: "all" as CorrSample };
/** The lead/lag the Pairwise tab takes, in bars. */
export const clampPairLag = (v: string | number) => Math.max(-500, Math.min(500, Math.round(parseInt(String(v)) || 0)));
/** A custom rolling window the Pairwise tab draws beside the main one. */
export const customWindowOk = (n: number) => n >= 5 && n <= 2520;
/** The timeframes the Pairwise tab's TF Divergence pane reads at the same window. */
export const TF_DIVERGENCE: Array<{ key: "hourly" | "daily" | "weekly" | "monthly"; label: string }> = [
  { key: "hourly", label: "Hourly" }, { key: "daily", label: "Daily" }, { key: "weekly", label: "Weekly" }, { key: "monthly", label: "Monthly" },
];

/** The Matrix tab as it opens. Its lookback is in trading days. */
export const MATRIX_DEFAULTS = { mode: "returns" as CorrMode, window: "252", metric: "close", freq: "daily" as const, lag: 0, clusters: 5 };
/** The lead/lag the Matrix tab takes, in bars. */
export const clampMatrixLag = (v: string | number) => Math.max(-250, Math.min(250, Math.round(parseInt(String(v)) || 0)));
/** A custom lookback. */
export const matrixCustomWindow = (v: string) => String(Math.max(20, Math.min(5000, parseInt(v) || 252)));
/** Past this many series a matrix is a group run (on the workers, any size). */
export const UNI_MATRIX_CAP = 80;
/** Group runs: past the table's size, any name the workbook doesn't hold, or weekly / monthly bars. Everything
 *  else stays on the old path, so workbook numbers can't move. */
export function isGroupMatrixRun(specs: string[], freq: "daily" | "weekly" | "monthly", isPriceSpec: (s: string) => boolean): boolean {
  return specs.length > UNI_MATRIX_CAP || freq !== "daily" || specs.some(isPriceSpec);
}
/** The lookback is in trading days; weekly / monthly runs count it in their own bars (252 days = 50 weeks / 12
 *  months; it used to be 252 WEEKS, ~5 years). */
export function matrixWindowBars(freq: "daily" | "weekly" | "monthly", windowEff: string): number {
  return freq === "weekly" ? Math.max(8, Math.round(Number(windowEff) / 5))
    : freq === "monthly" ? Math.max(8, Math.round(Number(windowEff) / 21)) : Number(windowEff);
}
/** A group run's inputs: a plain price spec of a name off the workbook goes by its id; every other spec is resolved
 *  to its points here (a basket's own close, else the spec's series). */
export async function groupMatrixInputs(
  specs: string[], isPriceSpec: (s: string) => boolean,
  resolve: (s: string) => Promise<DataPoint[]>, signal?: AbortSignal,
): Promise<{ ids: { id: string; label: string }[]; given: { label: string; points: DataPoint[] }[] }> {
  const ids: { id: string; label: string }[] = [];
  const given: { label: string; points: DataPoint[] }[] = [];
  const needs = specs.filter((s) => {
    if (isPriceSpec(s) && /:(close)?$/.test(s)) { ids.push({ id: s.split(":")[0], label: s }); return false; }
    return true;
  });
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < needs.length && !signal?.aborted) {
      const s = needs[next++];
      const points = await resolve(s);
      if (points.length) given.push({ label: s, points });
    }
  }));
  return { ids, given };
}
/** Clusters and HRP weights work up to this many names (the time grows with the cube). */
export const CLUSTER_NAMES = 2_000;
/** A group matrix's row-major cells as rows, too little overlap read as 0 (components/GroupMatrixView). */
export const matrixRows = (flat: Float32Array, N: number): number[][] =>
  Array.from({ length: N }, (_, i) => Array.from(flat.subarray(i * N, (i + 1) * N), (v) => (v === v ? v : 0)));
/** The vols HRP weighs by: close log-returns on the matrix's bars (~1y daily, 52 completed weeks or 36 completed
 *  months), 2% where a name has none. */
export async function hrpVols(labels: string[], bar: "daily" | "weekly" | "monthly"): Promise<number[]> {
  const tickers = labels.map((l) => l.split(":")[0].toUpperCase());
  const vols: number[] = new Array(labels.length).fill(0.02);
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < tickers.length) {
      const idx = i++;
      try {
        const s = await getMetricSeries(tickers[idx], "close", { slim: true });
        const v = closeVolOnBars(s, bar, holidayCalendarFor(tickers[idx]));
        if (v !== null) vols[idx] = v;
      } catch { /* default vol */ }
    }
  }));
  return vols;
}

/** The Dislocations tab as it opens (before a saved setup is restored). */
export const DISLOC_DEFAULTS = { mode: "crossTF" as ScanMode, window: "60", zTh: "1.5", anchorTh: "0.75", minBase: "0.3", base: "daily" as "daily" | "weekly" };
export const DISLOC_MODES: ScanMode[] = ["crossTF", "breakdown", "spreadZ", "recoupling", "idio"];
/** Past this many pairs (or with any name off the workbook) a scan is a group run. */
export const MAIN_THREAD_SCAN_PAIRS = 8000;
export const isGroupDislocRun = (names: number, anyOffWorkbook: boolean) => (names * (names - 1)) / 2 > MAIN_THREAD_SCAN_PAIRS || anyOffWorkbook;
/** A weekly base applies to the single-timeframe pair modes only. */
export const dislocBaseOf = (mode: ScanMode, base: "daily" | "weekly"): "daily" | "weekly" => (mode === "breakdown" || mode === "spreadZ" || mode === "recoupling" ? base : "daily");
/** The scan's settings from the tab's fields, clamped as the tab clamps them. */
export function dislocParams(f: { mode: ScanMode; window: string; zTh: string; anchorTh: string; minBase: string; base: "daily" | "weekly" }) {
  const effBase = dislocBaseOf(f.mode, f.base);
  return {
    window: Math.max(20, Math.min(500, parseInt(f.window) || 60)),
    zThreshold: Math.max(0.5, parseFloat(f.zTh) || 1.5),
    anchorThreshold: Math.max(0.1, parseFloat(f.anchorTh) || 0.75),
    minBaselineCorr: Math.max(0, Math.min(0.9, parseFloat(f.minBase) || 0.3)),
    mode: f.mode,
    ...(effBase === "weekly" ? { baseTf: "weekly" as const } : {}),
  };
}

/** The Dislocations tab's "Alert me" (pages/Correlation.tsx), moved here as it stood: its name for the nightly screen. */
export const dislocScreenName = (mode: ScanMode, scope: "universe" | "basket", names: number): string =>
  `Dislocations · ${mode} · ${scope === "basket" ? "basket" : "universe"} (${names})`;
/** The Dislocations tab's "Alert me": the tab's scan of the names in scope every night, the top 50 reported as they
 *  enter it; past 8,000 pairs or with a name off the workbook, the group run (isGroupDislocRun). `historyLabel` is
 *  lib/dislocGroupScan's groupHistoryLabel. The connector's nightly screen (server/mcp/pageScreens.ts) calls it too. */
export function dislocScreenSpec(
  scopeMeta: Array<{ ticker: string; inWorkbook: boolean; subindustry?: string }>,
  f: { mode: ScanMode; window: string; zTh: string; anchorTh: string; minBase: string; base: "daily" | "weekly" },
  historyLabel: string,
): { error: string } | { spec: Record<string, unknown>; summary: string } {
  const scopeTickers = scopeMeta.map((m) => m.ticker);
  const groupRun = isGroupDislocRun(scopeTickers.length, scopeMeta.some((m) => !m.inWorkbook));
  const mode = f.mode;
  if (scopeTickers.length < 2) return { error: "Need at least 2 tickers in scope." };
  return {
    spec: {
      // A group run has no Web Workers at night: the alert walks the same
      // legs and kernel, within its time budget.
      ...(groupRun
        ? { names: scopeMeta.map((m) => ({ label: m.ticker, inWorkbook: m.inWorkbook, subindustry: m.subindustry })) }
        : { tickers: scopeTickers, tickerMeta: scopeMeta.map((m) => ({ ticker: m.ticker, subindustry: m.subindustry })) }),
      // The saved spec's keys in their old order: window … mode, top, then the base.
      ...(({ baseTf, ...p }) => ({ ...p, top: 50, ...(baseTf ? { baseTf } : {}) }))(dislocParams(f)),
    },
    summary: `Every night: run the ${mode} dislocation scan on ${scopeTickers.length} tickers and report ${mode === "idio" ? "names" : "pairs"} that newly enter the top 50.${groupRun ? ` Daily closes over the ${historyLabel}. A very large group stops on its time budget, says how far it got, and carries on the next night.` : ""}`,
  };
}
