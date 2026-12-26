// Reconstructed from recovered-bundle/SimilarSetups-B0jnj8dI.js on 2026-06-11
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import React from "react";
import { getClassTaxonomy, ALL_CLASS_KEYS } from "@/lib/classTaxonomy";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { Loader2, AlertCircle, Sparkles } from "lucide-react";
import { useBaskets } from "@/lib/baskets";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { useAppContext } from "@/lib/appContext";
import { filterTickersByClassification } from "@/lib/filterTickersByClassification";
import { parseBasketSymbol, isBasketSymbol } from "@/lib/basketSymbol";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { listingPool, manualToListing, type ListingRow } from "@/lib/scopeListing";
import { ScopeSummary } from "@/components/ScopeSummary";
import { usePairComboPicker } from "@/hooks/usePairComboPicker";
import { PagePresets } from "@/components/PagePresets";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import { ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { useGeoFilter } from "@/lib/useGeoFilter";
import {
  defaultFeatures,
  featurePresets,
  algoMeta,
  algoKeys,
  featureMeta,
  featureKeys,
} from "@/lib/similarSetupsAlgorithms";
import MetricFeatureSlots from "@/components/MetricFeatureSlots";
import { isMetricFeatureKey, metricFeatureKeys, metricFeatureLabel, metricsOfFeatures, type MetricCols } from "@/lib/similarMetricFeatures";
import type { Basket } from "@/lib/baskets";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import { Hinted } from "@/components/Hinted";
import { G, GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useAlertApply } from "@/lib/alerts";
import {
  computeSetupResult,
  defaultConsensusPresets,
  defaultSimilarFeatures,
  loadMainMetricCols,
  loadSimilarTarget,
  metricFeaturesUnavailable,
  perTickerItems,
  perTickerRow,
  PER_TICKER_BATCH,
  SIMILAR_SETUPS_CHOICES,
  SIMILAR_SETUPS_DEFAULTS,
  similarConsensus,
  timeFeatureKeys,
  type ConsensusPresetRow,
  type ConsensusResult,
  type MatchedBar,
  type PerTickerItem,
  type PerTickerRow,
  type PriceSeries,
  type SetupResult,
  type WeightedStats,
} from "@/lib/similarSetupsRun";
import { SIMILAR_SETUPS_HANDOFF, type SubjectHandoff } from "@/stock-alerts/viz/setup-handoff";

// ---------------------------------------------------------------------------
// Column filters (header funnels). Forward returns / medians / hit rates are
// already stored in percent units (0–100), so they filter raw.
// ---------------------------------------------------------------------------

const finOrNull = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v);
const dirArrow3M = (v: number) => (Number.isFinite(v) ? (v > 0.25 ? "↑" : v < -0.25 ? "↓" : "·") : null);

// Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §E13).
// ONE catalog for the per-ticker, consensus and matched-dates tables (and their
// filter labels). Keys are the persisted sort/filter keys and never change.
type SSCol = { label: string; hint: Hint };
const SS_FWD = (h: string): SSCol => ({ label: `Fwd ${h} %`, hint: { does: `Return over the ${h} after the matched date.`, read: "Blank when the match is too recent." } });
const SS_MED = (h: string, consensus = false): SSCol => ({ label: `Median fwd ${h} %`, hint: { does: consensus ? `This preset's weighted median ${h} return after its matched past setups.` : `Weighted median ${h} return after the matched past setups.` } });
const SS_COLS: Record<string, SSCol> = {
  ticker: { label: "Ticker", hint: { does: "The name (or pair) searched. Click to load it." } },
  nMatches: { label: "Matches", hint: GH.sampleSize("past setups matched to today's") },
  med1M: SS_MED("1M"), med3M: SS_MED("3M"), med6M: SS_MED("6M"), med1Y: SS_MED("1Y"),
  hLong3M: { label: G.pctUp("3M"), hint: { does: "Weighted share of matched setups followed by a positive 3M return." } },
  hShort3M: { label: "% down 3M", hint: { does: "Weighted share of matched setups followed by a negative 3M return." } },
  note: { label: "Note", hint: { does: "Why a name has no result (too little history, no matches, load failure)." } },
  preset: { label: "Preset", hint: { does: "The feature set used for this search." } },
  n: { label: "Matches", hint: GH.sampleSize("past setups this preset matched") },
  cHLong3M: { label: "% up 3M (vs normal)", hint: { does: "Weighted share of matches followed by a positive 3M return; in brackets the gap to the share of ALL past days that rose over 3M, in pp." } },
  cHShort3M: { label: "% down 3M (vs normal)", hint: { does: "Weighted share of matches followed by a negative 3M return; in brackets the gap to the share of ALL past days that fell over 3M, in pp.", read: "A positive gap is good for a short." } },
  dir3M: { label: "3M call", hint: { does: "Arrow from the sign of this preset's 3M median: ↑ above +0.25%, ↓ below −0.25%, · in between." } },
  date: { label: "Date", hint: { does: "The past date whose setup matched today's." } },
  distance: { label: "Similarity distance", hint: { does: "Distance between that date's feature z-scores and today's.", read: "Lower = more similar." } },
  weight: { label: "Kernel weight %", hint: { does: "This match's weight in the kernel-weighted stats." } },
  fwd1M: SS_FWD("1M"), fwd3M: SS_FWD("3M"), fwd6M: SS_FWD("6M"), fwd1Y: SS_FWD("1Y"),
};
const ssZCol = (lbl: string): SSCol => ({ label: `${lbl} z`, hint: { does: `z-score of ${lbl} on the matched date (today's value is what it was matched against).` } });

const PER_TICKER_FILTER_COLUMNS: FilterColumn<PerTickerRow>[] = [
  { key: "ticker", type: "text", label: SS_COLS.ticker.label, get: (r) => r.ticker },
  { key: "nMatches", type: "num", label: SS_COLS.nMatches.label, get: (r) => r.nMatches || null },
  { key: "med1M", type: "num", label: SS_COLS.med1M.label, get: (r) => finOrNull(r.med1M) },
  { key: "med3M", type: "num", label: SS_COLS.med3M.label, get: (r) => finOrNull(r.med3M) },
  { key: "med6M", type: "num", label: SS_COLS.med6M.label, get: (r) => finOrNull(r.med6M) },
  { key: "med1Y", type: "num", label: SS_COLS.med1Y.label, get: (r) => finOrNull(r.med1Y) },
  { key: "hLong3M", type: "num", label: SS_COLS.hLong3M.label, get: (r) => finOrNull(r.hLong3M) },
  { key: "hShort3M", type: "num", label: SS_COLS.hShort3M.label, get: (r) => finOrNull(r.hShort3M) },
  { key: "note", type: "text", label: SS_COLS.note.label, get: (r) => r.note || null },
];

const CONSENSUS_FILTER_COLUMNS: FilterColumn<ConsensusPresetRow>[] = [
  { key: "preset", type: "cat", label: SS_COLS.preset.label, get: (r) => r.preset },
  { key: "n", type: "num", label: SS_COLS.n.label, get: (r) => (r.valid ? r.n : null) },
  { key: "med1M", type: "num", label: SS_COLS.med1M.label, get: (r) => finOrNull(r.med1M) },
  { key: "med3M", type: "num", label: SS_COLS.med3M.label, get: (r) => finOrNull(r.med3M) },
  { key: "med6M", type: "num", label: SS_COLS.med6M.label, get: (r) => finOrNull(r.med6M) },
  { key: "med1Y", type: "num", label: SS_COLS.med1Y.label, get: (r) => finOrNull(r.med1Y) },
  { key: "hLong3M", type: "num", label: SS_COLS.cHLong3M.label, get: (r) => (r.valid ? finOrNull(r.hLong3M) : null) },
  { key: "hShort3M", type: "num", label: SS_COLS.cHShort3M.label, get: (r) => (r.valid ? finOrNull(r.hShort3M) : null) },
  { key: "dir3M", type: "cat", label: SS_COLS.dir3M.label, get: (r) => dirArrow3M(r.med3M) },
];

// ---------------------------------------------------------------------------
// Feature categories
// ---------------------------------------------------------------------------

const FEATURE_CATEGORIES = [
  "Trend",
  "MA Distance",
  "MA Spread",
  "Momentum",
  "Oscillator",
  "Volatility",
  "Range / Channel",
  "Distribution",
  "Volume",
  "Cross-Sectional",
  "App-Specific",
  "Time",
];

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatCard({ label, stats }: { label: string; stats: WeightedStats | null }) {
  if (!stats) {
    return (
      <div className="bg-card px-3 py-2 flex flex-col gap-0.5">
        <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
          {label}
        </span>
        <span className="text-base font-mono text-muted-foreground dark:text-muted-foreground/85">—</span>
      </div>
    );
  }

  const fmt = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
  const medColor =
    stats.median > 0
      ? "text-green-400"
      : stats.median < 0
      ? "text-red-400"
      : "text-foreground";

  return (
    <div className="bg-card px-3 py-2 flex flex-col gap-0.5">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
          {label}
        </span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className={`text-base font-mono font-semibold ${medColor}`}>
          {fmt(stats.median)}
        </span>
        <span className="text-[10px] font-mono text-muted-foreground">median</span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 flex flex-wrap gap-x-3">
        <span>mean {fmt(stats.mean)}</span>
        <span>n={stats.n}</span>
      </div>
      <div className="text-[9px] font-mono flex flex-wrap gap-x-3">
        <span>
          <span className="text-green-400">
            L {stats.hitRateLong.toFixed(0)}%
          </span>
          {Number.isFinite(stats.baseLong) && (
            <span
              className={
                stats.hitRateLong - stats.baseLong >= 0
                  ? "text-green-400 dark:text-green-400/70"
                  : "text-red-400 dark:text-red-400/85"
              }
              title={`base rate ${stats.baseLong.toFixed(0)}% over ${stats.baseN} windows`}
            >
              {" "}
              ({stats.hitRateLong - stats.baseLong >= 0 ? "+" : ""}
              {(stats.hitRateLong - stats.baseLong).toFixed(0)}pp)
            </span>
          )}
        </span>
        <span>
          <span className="text-red-400">
            S {stats.hitRateShort.toFixed(0)}%
          </span>
          {Number.isFinite(stats.baseShort) && (
            <span
              className={
                stats.hitRateShort - stats.baseShort >= 0
                  ? "text-red-400 dark:text-red-400/85"
                  : "text-green-400 dark:text-green-400/70"
              }
              title={`base rate ${stats.baseShort.toFixed(0)}% over ${stats.baseN} windows`}
            >
              {" "}
              ({stats.hitRateShort - stats.baseShort >= 0 ? "+" : ""}
              {(stats.hitRateShort - stats.baseShort).toFixed(0)}pp)
            </span>
          )}
        </span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 flex flex-wrap gap-x-3">
        <span>p25 {fmt(stats.p25)}</span>
        <span>p75 {fmt(stats.p75)}</span>
      </div>
    </div>
  );
}

interface SortConfig {
  key: string;
  dir: "asc" | "desc";
}

interface PerTickerTableProps {
  rows: PerTickerRow[] | null;
  running: boolean;
  progress: { done: number; total: number };
  error: string | null;
  sort: SortConfig;
  onSort: (key: string) => void;
  onTickerClick: (ticker: string) => void;
  sourceCount: number;
  unitLabel?: string;
  /** Header-popover column filters (owned by the page so presets can save them). */
  cf: ColumnFilters<PerTickerRow>;
}

function PerTickerTable({
  rows: allRows,
  running,
  progress,
  error,
  sort,
  onSort,
  onTickerClick,
  sourceCount,
  unitLabel = "ticker",
  cf,
}: PerTickerTableProps) {
  const plural = unitLabel === "pair" ? "pairs" : "tickers";
  const fmtRet = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—";
  const fmtPp = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(0)}pp` : "—";
  const retColor = (v: number) =>
    Number.isFinite(v)
      ? v > 0
        ? "text-green-400"
        : v < 0
        ? "text-red-400"
        : "text-foreground"
      : "text-muted-foreground dark:text-muted-foreground/85";
  const sortSuffix = (key: string) =>
    sort.key === key ? (sort.dir === "desc" ? " ↓" : " ↑") : "";

  if (error) {
    return (
      <div className="px-3 py-6 flex items-center gap-2 text-red-400 text-[11px] font-mono">
        <AlertCircle className="w-3.5 h-3.5" />
        {error}
      </div>
    );
  }

  if (!allRows) {
    return (
      <div className="px-3 py-6 text-[11px] font-mono text-muted-foreground">
        Per-{unitLabel} mode — click{" "}
        <span className="text-amber-300">
          Run on {sourceCount} {plural}
        </span>{" "}
        to score each {unitLabel} individually.
      </div>
    );
  }

  if (allRows.length === 0 && running) {
    return (
      <div className="px-3 py-6 flex items-center gap-2 text-muted-foreground text-[11px] font-mono">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Loading {unitLabel} series…
      </div>
    );
  }

  if (allRows.length === 0) {
    return (
      <div className="px-3 py-6 text-[11px] font-mono text-muted-foreground">
        No {plural} produced a result.
      </div>
    );
  }

  // Column filters → the rows shown (and the summary counters) are the
  // filtered subset; allRows is already sorted, apply() preserves order.
  const rows = cf.apply(allRows);
  const ptf = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={allRows} />;

  const valid = rows.filter(
    (r) => r.nMatches > 0 && Number.isFinite(r.med3M)
  );
  const longCount = valid.filter((r) => r.med3M > 0).length;
  const shortCount = valid.filter((r) => r.med3M < 0).length;

  const calcMedian = (key: keyof PerTickerRow): number => {
    const vals = valid
      .map((r) => r[key] as number)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (vals.length === 0) return NaN;
    const mid = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  };

  const summary = {
    n: valid.length,
    medOfMed1M: calcMedian("med1M"),
    medOfMed3M: calcMedian("med3M"),
    medOfMed6M: calcMedian("med6M"),
    medOfMed1Y: calcMedian("med1Y"),
  };

  // Called as a plain function ({sortTh(...)}), NOT mounted as a component:
  // it is declared inside this component, so mounting it would remount the
  // header (and close the filter popover) on every render.
  const sortTh = (k: string, align: "left" | "right" = "right") => (
    <th key={k} className={`${align === "left" ? "text-left" : "text-right"} font-normal pr-3 py-1 align-bottom`}>
      <ColHead label={SS_COLS[k].label} hint={SS_COLS[k].hint} hintId={`col-sim-${k}`} col={k} align={align}
        active={sort.key === k} dir={sort.dir === "asc" ? "asc" : "desc"} onSort={() => onSort(k)} filter={ptf(k)} />
    </th>
  );

  return (
    <div className="flex flex-col">
      <div className="px-3 py-2 border-b border-border bg-card/40 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-[10px] font-mono text-amber-300 dark:text-amber-300/90 uppercase tracking-wider">
          per-ticker · {valid.length}/{rows.length} valid
          {running && (
            <>
              {" "}·{" "}
              <Loader2 className="inline w-3 h-3 animate-spin align-[-2px]" />
              {" "}{progress.done}/{progress.total}
            </>
          )}
        </span>
        <span className="text-[10px] font-mono text-muted-foreground">
          long {longCount} · short {shortCount} (3M med direction)
        </span>
        <span className="text-[10px] font-mono text-muted-foreground">
          med-of-med:
          <span className={`ml-1 ${retColor(summary.medOfMed1M)}`}>
            1M {fmtRet(summary.medOfMed1M)}
          </span>
          <span className={`ml-2 ${retColor(summary.medOfMed3M)}`}>
            3M {fmtRet(summary.medOfMed3M)}
          </span>
          <span className={`ml-2 ${retColor(summary.medOfMed6M)}`}>
            6M {fmtRet(summary.medOfMed6M)}
          </span>
          <span className={`ml-2 ${retColor(summary.medOfMed1Y)}`}>
            1Y {fmtRet(summary.medOfMed1Y)}
          </span>
        </span>
      </div>
      <ColumnFilterBar cf={cf} shown={rows.length} total={allRows.length} className="px-3 py-1" />
      <div className="px-3 pb-2 overflow-x-auto max-h-[72vh]">
        <table className="w-full text-[11px] font-mono" data-testid="ss-per-ticker-table">
          <thead className="sticky top-0 z-20 bg-card text-muted-foreground dark:text-muted-foreground/80 [&_th]:bg-card">
            <tr>
              {sortTh("ticker", "left")}
              {sortTh("nMatches")}
              {sortTh("med1M")}
              {sortTh("med3M")}
              {sortTh("med6M")}
              {sortTh("med1Y")}
              {sortTh("hLong3M")}
              {sortTh("hShort3M")}
              {sortTh("note", "left")}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground" data-testid="ss-per-ticker-colfilter-empty">
                  No rows match the column filters.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={row.ticker}
                className="border-t border-border/40 hover:bg-accent/30"
              >
                <td className="pr-3 py-0.5 whitespace-nowrap">
                  <button
                    className="text-amber-300 hover:text-amber-200 hover:underline"
                    onClick={() => onTickerClick(row.ticker)}
                    title={`Drill in: load ${row.ticker} in single mode`}
                    data-testid={`ss-pt-row-${row.ticker}`}
                  >
                    {row.ticker}
                  </button>
                  <OpenInChartsButton
                    ticker={row.ticker.split("/").map((s) => s.trim().toUpperCase()).join("/")}
                    source="Similar Setups"
                    testId={`ss-pt-open-charts-${row.ticker}`}
                    className="ml-1.5"
                  />
                </td>
                <td className="text-right text-muted-foreground pr-3 py-0.5">
                  {row.nMatches || "—"}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med1M)}`}>
                  {fmtRet(row.med1M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med3M)}`}>
                  {fmtRet(row.med3M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med6M)}`}>
                  {fmtRet(row.med6M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med1Y)}`}>
                  {fmtRet(row.med1Y)}
                </td>
                <td className="text-right pr-3 py-0.5">
                  <span className="text-green-400">
                    {Number.isFinite(row.hLong3M)
                      ? `${row.hLong3M.toFixed(0)}%`
                      : "—"}
                  </span>
                  {Number.isFinite(row.baseLong3M) && Number.isFinite(row.hLong3M) && (
                    <span
                      className={
                        row.hLong3M - row.baseLong3M >= 0
                          ? "text-green-400 dark:text-green-400/70"
                          : "text-red-400 dark:text-red-400/85"
                      }
                      title={`base rate ${row.baseLong3M.toFixed(0)}%`}
                    >
                      {" "}
                      ({fmtPp(row.hLong3M - row.baseLong3M)})
                    </span>
                  )}
                </td>
                <td className="text-right pr-3 py-0.5">
                  <span className="text-red-400">
                    {Number.isFinite(row.hShort3M)
                      ? `${row.hShort3M.toFixed(0)}%`
                      : "—"}
                  </span>
                  {Number.isFinite(row.baseShort3M) && Number.isFinite(row.hShort3M) && (
                    <span
                      className={
                        row.hShort3M - row.baseShort3M >= 0
                          ? "text-red-400 dark:text-red-400/85"
                          : "text-green-400 dark:text-green-400/70"
                      }
                      title={`base rate ${row.baseShort3M.toFixed(0)}%`}
                    >
                      {" "}
                      ({fmtPp(row.hShort3M - row.baseShort3M)})
                    </span>
                  )}
                </td>
                <td className="text-left text-muted-foreground dark:text-muted-foreground/85 pr-3 py-0.5">
                  {row.note ?? ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ConsensusView({ consensus, cf }: { consensus: ConsensusResult; cf: ColumnFilters<ConsensusPresetRow> }) {
  // Column filters narrow the per-preset rows only; the √N-weighted consensus
  // row (and verdict) always reflect every selected preset.
  const shownRows = cf.apply(consensus.rows);
  const csf = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={consensus.rows} />;
  const fmtRet = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—";
  const fmtPp = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(0)}pp` : "—";
  const dirArrow = (v: number) =>
    Number.isFinite(v) ? (v > 0.25 ? "↑" : v < -0.25 ? "↓" : "·") : "—";
  const retColor = (v: number) =>
    Number.isFinite(v)
      ? v > 0
        ? "text-green-400"
        : v < 0
        ? "text-red-400"
        : "text-foreground"
      : "text-muted-foreground dark:text-muted-foreground/85";

  const verdict = consensus.verdict;
  const direction = consensus.direction ?? "mixed";
  let verdictCls = "text-muted-foreground border-border";
  if (verdict.startsWith("Strong") && direction === "long")
    verdictCls = "text-green-300 bg-green-500/10 border-green-500/40";
  else if (verdict.startsWith("Strong") && direction === "short")
    verdictCls = "text-red-300 bg-red-500/10 border-red-500/40";
  else if (verdict.startsWith("Moderate") && direction === "long")
    verdictCls = "text-green-300 dark:text-green-300/90 bg-green-500/5 border-green-500/30";
  else if (verdict.startsWith("Moderate") && direction === "short")
    verdictCls = "text-red-300 dark:text-red-300/90 bg-red-500/5 border-red-500/30";
  else if (verdict.startsWith("Weak") && direction === "long")
    verdictCls = "text-green-300 dark:text-green-300/70 border-green-500/20";
  else if (verdict.startsWith("Weak") && direction === "short")
    verdictCls = "text-red-300 dark:text-red-300/70 border-red-500/20";

  const cons = consensus.cons;
  const validCount = consensus.valid.length;
  const totalRows = consensus.rows.length;
  const agreementPct = Number.isFinite(consensus.agreement)
    ? Math.round(consensus.agreement * 100)
    : NaN;
  const directionCount =
    direction === "long"
      ? consensus.long3M ?? 0
      : direction === "short"
      ? consensus.short3M ?? 0
      : Math.max(consensus.long3M ?? 0, consensus.short3M ?? 0);

  return (
    <div className="px-3 py-3 flex flex-col gap-3">
      <div className={`px-3 py-2 border rounded ${verdictCls}`}>
        <div className="text-[10px] font-mono uppercase tracking-wider opacity-70">
          Consensus verdict
        </div>
        <div className="text-lg font-mono font-semibold">{verdict}</div>
      </div>

      {cons && Number.isFinite(agreementPct) && (
        <div className="text-[11px] font-mono text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <span className="text-foreground">{directionCount}</span> of{" "}
            <span className="text-foreground">{validCount}</span> presets agree{" "}
            {direction} at 3M
            {validCount < totalRows && (
              <span className="text-muted-foreground dark:text-muted-foreground/85">
                {" "}({totalRows - validCount} dropped)
              </span>
            )}
          </span>
          <span>
            consensus 3M median{" "}
            <span className={retColor(cons.med3M)}>{fmtRet(cons.med3M)}</span>
          </span>
          <span>
            dispersion ±{Number.isFinite(cons.sd3M) ? cons.sd3M.toFixed(1) : "—"}pp
          </span>
          <span>
            SNR{" "}
            <span className="text-foreground">
              {Number.isFinite(consensus.snr) ? consensus.snr.toFixed(2) : "—"}
            </span>
          </span>
          <span>
            agreement {Number.isFinite(agreementPct) ? `${agreementPct}%` : "—"}
          </span>
        </div>
      )}

      <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
        <ColumnFilterBar cf={cf} shown={shownRows.length} total={consensus.rows.length} className="py-1" />
        <table className="w-full text-[10px] font-mono" data-testid="ss-consensus-table">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
            <tr className="text-muted-foreground dark:text-muted-foreground/85">
              {([["preset", "preset", "left"], ["n", "n", "right"], ["med1M", "med1M", "right"], ["med3M", "med3M", "right"], ["med6M", "med6M", "right"], ["med1Y", "med1Y", "right"],
                ["hLong3M", "cHLong3M", "right"], ["hShort3M", "cHShort3M", "right"], ["dir3M", "dir3M", "center"]] as [string, string, "left" | "right" | "center"][]).map(([k, ck, al]) => {
                const c = ck.startsWith("med") ? SS_MED(ck.slice(3), true) : SS_COLS[ck];
                return (
                  <th key={k} className={`${al === "left" ? "text-left" : al === "center" ? "text-center" : "text-right"} font-normal ${al === "center" ? "" : "pr-3"} py-1 align-bottom`}>
                    <ColHead label={c.label} hint={c.hint} hintId={`col-sim-cons-${k}`} col={k} align={al} filter={csf(k)} />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shownRows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-4 text-center text-muted-foreground" data-testid="ss-consensus-colfilter-empty">
                  No rows match the column filters.
                </td>
              </tr>
            )}
            {shownRows.map((row) => (
              <tr key={row.preset} className="border-t border-border/40">
                <td className="text-foreground pr-3 py-0.5">{row.preset}</td>
                <td className="text-right text-muted-foreground pr-3 py-0.5">
                  {row.valid ? row.n : "—"}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med1M)}`}>
                  {fmtRet(row.med1M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med3M)}`}>
                  {fmtRet(row.med3M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med6M)}`}>
                  {fmtRet(row.med6M)}
                </td>
                <td className={`text-right pr-3 py-0.5 ${retColor(row.med1Y)}`}>
                  {fmtRet(row.med1Y)}
                </td>
                <td className="text-right pr-3 py-0.5">
                  {row.valid && Number.isFinite(row.hLong3M) ? (
                    <>
                      <span className="text-green-400">
                        {row.hLong3M.toFixed(0)}%
                      </span>
                      {Number.isFinite(row.baseLong3M) && (
                        <span
                          className={
                            row.hLong3M - row.baseLong3M >= 0
                              ? "text-green-400 dark:text-green-400/70"
                              : "text-red-400 dark:text-red-400/85"
                          }
                        >
                          {" "}({fmtPp(row.hLong3M - row.baseLong3M)})
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>
                  )}
                </td>
                <td className="text-right pr-3 py-0.5">
                  {row.valid && Number.isFinite(row.hShort3M) ? (
                    <>
                      <span className="text-red-400">
                        {row.hShort3M.toFixed(0)}%
                      </span>
                      {Number.isFinite(row.baseShort3M) && (
                        <span
                          className={
                            row.hShort3M - row.baseShort3M >= 0
                              ? "text-red-400 dark:text-red-400/85"
                              : "text-green-400 dark:text-green-400/70"
                          }
                        >
                          {" "}({fmtPp(row.hShort3M - row.baseShort3M)})
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>
                  )}
                </td>
                <td className={`text-center py-0.5 ${retColor(row.med3M)}`}>
                  {dirArrow(row.med3M)}
                </td>
              </tr>
            ))}
            {cons && (
              <tr className="border-t-2 border-amber-500/40 bg-amber-500/5">
                <td className="text-amber-300 pr-3 py-1 font-semibold">
                  Consensus (√N-weighted)
                </td>
                <td className="text-right text-muted-foreground pr-3 py-1">
                  {consensus.valid.reduce((s, r) => s + (r.n || 0), 0)}
                </td>
                <td className={`text-right pr-3 py-1 font-semibold ${retColor(cons.med1M)}`}>
                  {fmtRet(cons.med1M)}
                </td>
                <td className={`text-right pr-3 py-1 font-semibold ${retColor(cons.med3M)}`}>
                  {fmtRet(cons.med3M)}
                </td>
                <td className={`text-right pr-3 py-1 font-semibold ${retColor(cons.med6M)}`}>
                  {fmtRet(cons.med6M)}
                </td>
                <td className={`text-right pr-3 py-1 font-semibold ${retColor(cons.med1Y)}`}>
                  {fmtRet(cons.med1Y)}
                </td>
                <td
                  className="text-right pr-3 py-1 text-muted-foreground dark:text-muted-foreground/85"
                  colSpan={2}
                >
                  ±sd 3M: {Number.isFinite(cons.sd3M) ? cons.sd3M.toFixed(1) : "—"}pp
                </td>
                <td className={`text-center py-1 ${retColor(cons.med3M)}`}>
                  {dirArrow(cons.med3M)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 leading-relaxed">
        Each row shows a different feature subspace (preset). Robust setups agree across
        presets; fragile setups only &quot;work&quot; under one specific lens. Consensus
        median is weighted by √N so thinly-matched presets contribute less. SNR =
        |consensus 3M| ÷ dispersion. Strong calls require ≥80% directional agreement AND
        SNR ≥ 1.
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main SimilarSetups page
// ---------------------------------------------------------------------------

export default function SimilarSetups() {
  const { baskets } = useBaskets();
  const [workbookTickers, setWorkbookTickers] = React.useState<{ ticker: string }[]>([]);
  React.useEffect(() => {
    let alive = true;
    fetchWorkbookTickers()
      .then((tickers) => { if (alive) setWorkbookTickers(tickers); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Mode
  const [mode, setMode] = React.useState("single");

  // Single ticker
  const initialTicker = (() => {
    try {
      // Hash router: "#/similar-setups?ticker=X" keeps the query inside the
      // hash, so window.location.search is empty — read both.
      const hashQ = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?") + 1) : "";
      const p = new URLSearchParams(window.location.search).get("ticker") ?? new URLSearchParams(hashQ).get("ticker");
      return p ? p.toUpperCase() : "";
    } catch {
      return "";
    }
  })();
  const [singleTicker, setSingleTicker] = React.useState(initialTicker);

  // Typed pair subject ("A/B") — an alternative subject entered next to the
  // single-ticker picker. Non-empty typedPair takes precedence over
  // singleTicker; picking from the ticker list clears it.
  const [typedPair, setTypedPair] = React.useState("");
  const [pairInputText, setPairInputText] = React.useState("");
  const [pairInputError, setPairInputError] = React.useState<string | null>(null);

  const clearTypedPair = () => {
    setTypedPair("");
    setPairInputText("");
    setPairInputError(null);
  };

  const applyTypedPair = () => {
    const raw = pairInputText.trim().toUpperCase();
    if (!raw) {
      clearTypedPair();
      return;
    }
    const m = /^([A-Z0-9.\-]{1,12})\/([A-Z0-9.\-]{1,12})$/.exec(raw);
    if (!m) {
      setPairInputError("Format: A/B (e.g. VNQ/IYR)");
      return;
    }
    if (m[1] === m[2]) {
      setPairInputError("Legs must differ");
      return;
    }
    setPairInputError(null);
    setPairInputText(raw);
    setTypedPair(`${m[1]}/${m[2]}`);
  };

  // Opened from an alert in the Stock Alerts Inbox (stock-alerts/viz/research-menu.tsx).
  useAlertApply(SIMILAR_SETUPS_HANDOFF, (h: SubjectHandoff) => {
    setMode("single");
    if (h.symbol.includes("/")) {
      setTypedPair(h.symbol);
      setPairInputText(h.symbol);
      setPairInputError(null);
    } else {
      clearTypedPair();
      setSingleTicker(h.symbol);
    }
  });

  // Basket
  const [basketSymbol, setBasketSymbol] = React.useState("");

  // Industry filters
  const [classFilters, setClassFilters] = React.useState(() => ({
    economy: new Set<string>(),
    sector: new Set<string>(),
    subsector: new Set<string>(),
    industryGroup: new Set<string>(),
    industry: new Set<string>(),
    subindustry: new Set<string>(),
  }));
  const [industrySearch, setIndustrySearch] = React.useState("");
  const [manualTickers, setManualTickers] = React.useState(() => new Set<string>());
  const [classSource, setClassSource] = React.useState("workbook");
  const { metas: globalMetas } = useGlobalUniverse();

  // Pair
  const [pairA, setPairA] = React.useState("");
  const [pairB, setPairB] = React.useState("");
  const tickerList = React.useMemo(
    () => workbookTickers.map((t) => t.ticker),
    [workbookTickers]
  );
  const pairComboCtx = usePairComboPicker(tickerList, mode === "pairCombo", "ss-pc");
  const universePin = useUniversePin();

  // Keep pairCombo anchor in sync
  React.useEffect(() => {
    if (mode !== "pairCombo" || pairComboCtx.pairs.length === 0) return;
    if (
      !pairComboCtx.pairs.some(
        (p) =>
          (p.a === pairA && p.b === pairB) || (p.a === pairB && p.b === pairA)
      )
    ) {
      const first = pairComboCtx.pairs[0];
      setPairA(first.a ?? "");
      setPairB(first.b ?? "");
    }
  }, [mode, pairComboCtx.pairs, pairA, pairB]);

  // Algo params
  const [nNeighbors, setNNeighbors] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.n);
  const [exclusion, setExclusion] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.exclusion);
  const [lookbackBars, setLookbackBars] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.lookbackBars);
  const [enabledFeatures, setEnabledFeatures] = React.useState(defaultSimilarFeatures);
  const [algo, setAlgo] = React.useState<string>(SIMILAR_SETUPS_DEFAULTS.algo);
  const [dtwWindow, setDtwWindow] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.dtwWindow);
  const [kernelH, setKernelH] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.kernelH);
  const [regimeK, setRegimeK] = React.useState<number>(SIMILAR_SETUPS_DEFAULTS.regimeK);
  const [consensusMode, setConsensusMode] = React.useState(false);
  const [consensusPresets, setConsensusPresets] = React.useState(defaultConsensusPresets);
  const [perTickerMode, setPerTickerMode] = React.useState(false);

  // Country/Exchange geo filter for the industry classification bar.
  const excludedWb = useExcludedTickers("workbook");
  // Global rows carry their listing, so loaders and results never see a row id.
  const globalPool = React.useMemo<ListingRow[]>(
    () => (classSource === "global" ? listingPool(workbookTickers as any[], globalMetas as any[], excludedWb) : []),
    [classSource, workbookTickers, globalMetas, excludedWb]
  );
  const geoPool = classSource === "global" ? globalPool : workbookTickers;
  const geo = useGeoFilter(geoPool as any[], "ss-class-geo");

  // Industry ticker list under the live definition (source, class filters, search, typed names, geo).
  const liveIndustryRows = React.useMemo<ListingRow[]>(() => {
    if (mode !== "industry") return [];
    const hasFilters =
      classFilters.economy.size +
        classFilters.sector.size +
        classFilters.subsector.size +
        classFilters.industryGroup.size +
        classFilters.industry.size +
        classFilters.subindustry.size +
        manualTickers.size +
        (industrySearch.trim().length > 0 ? 1 : 0) ===
      0;
    if (hasFilters && !geo.hasActiveGeo) return [];
    return geo.filterByGeo(
      filterTickersByClassification(
        classSource === "global" ? globalPool : workbookTickers,
        classFilters,
        industrySearch,
        classSource === "global" ? manualToListing(manualTickers, globalPool) : manualTickers
      )
    );
  }, [mode, workbookTickers, globalPool, classSource, classFilters, industrySearch, manualTickers, geo.filterByGeo]);
  // A template's exact saved list replaces the live definition (lib/universePin), taken from the source's whole pool.
  const industryPool = (classSource === "global" ? globalPool : workbookTickers) as ListingRow[];
  const industryRows = React.useMemo<ListingRow[]>(
    () => (mode === "industry" && universePin.exact ? universePin.pick(industryPool, (r) => r.ticker) : liveIndustryRows),
    [mode, universePin.exact, universePin.pick, industryPool, liveIndustryRows],
  );
  const industryTickers = React.useMemo(() => industryRows.map((r) => r.ticker), [industryRows]);
  const liveIndustryTickers = React.useMemo(() => liveIndustryRows.map((r) => r.ticker), [liveIndustryRows]);
  const industryPoolTickers = React.useMemo(() => industryPool.map((r) => r.ticker), [industryPool]);

  const industryLabel = React.useMemo(() => {
    if (mode !== "industry") return "";
    const parts: string[] = [];
    const tax = getClassTaxonomy();
    const dims: [keyof typeof classFilters, string][] = ALL_CLASS_KEYS.map((k) => [k, tax.short(k)]);
    for (const [dim, label] of dims) {
      const s = classFilters[dim];
      if (s.size !== 0) {
        s.size === 1 ? parts.push(`${label}=${[...s][0]}`) : parts.push(`${label}(${s.size})`);
      }
    }
    if (industrySearch.trim()) parts.push(`q="${industrySearch.trim()}"`);
    if (manualTickers.size > 0) parts.push(`+${manualTickers.size} manual`);
    return parts.length > 0 ? parts.join(" · ") : "All filtered";
  }, [mode, classFilters, industrySearch, manualTickers]);

  // Per-ticker constituent list
  const isMultiMode = mode === "industry" || mode === "basket" || mode === "pairCombo";
  React.useEffect(() => {
    if (!isMultiMode && perTickerMode) {
      setPerTickerMode(false);
      setPerTickerResults(null);
    }
  }, [isMultiMode]);

  const constituentList = React.useMemo(() => {
    const id = mode === "basket" && basketSymbol ? parseBasketSymbol(basketSymbol) : null;
    return perTickerItems(mode, {
      industryTickers,
      basketTickers: id ? ((baskets.find((b) => b.id === id)?.tickers ?? []) as string[]) : [],
      pairs: pairComboCtx.pairs,
    });
  }, [mode, industryTickers, basketSymbol, baskets, pairComboCtx.pairs]);

  // Target price series (for single/basket/industry/pair)
  const targetKey = React.useMemo(() => {
    if (mode === "single")
      return typedPair ? `singlePair|${typedPair}` : `single|${singleTicker}`;
    if (mode === "basket") return `basket|${basketSymbol}`;
    if (mode === "industry") {
      const sorted = [...industryTickers].sort().join(",");
      return `industry|${industryTickers.length}|${sorted}`;
    }
    if (mode === "pair") return `pair|${pairA}|${pairB}`;
    if (mode === "pairCombo") return `pairCombo|${pairA}|${pairB}`;
    return "";
  }, [mode, singleTicker, typedPair, basketSymbol, industryTickers, pairA, pairB]);

  const [priceSeries, setPriceSeries] = React.useState<PriceSeries | null>(null);
  const [seriesLoading, setSeriesLoading] = React.useState(false);
  const [seriesError, setSeriesError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setSeriesError(null);
    if (!targetKey || targetKey.endsWith("|") || targetKey.endsWith("||")) {
      setPriceSeries(null);
      return;
    }
    if (mode === "industry" && industryTickers.length === 0) {
      setPriceSeries(null);
      return;
    }
    if ((mode === "pair" || mode === "pairCombo") && (!pairA || !pairB || pairA === pairB)) {
      setPriceSeries(null);
      return;
    }
    setSeriesLoading(true);
    (async () => {
      try {
        const basketId = basketSymbol ? parseBasketSymbol(basketSymbol) : null;
        const series = await loadSimilarTarget({
          mode,
          singleTicker,
          typedPair,
          basketSymbol,
          basket: basketId ? baskets.find((b) => b.id === basketId) ?? null : null,
          industryTickers,
          industryLabel,
          pairA,
          pairB,
        });
        if (cancelled) return;
        if (!series) {
          setPriceSeries(null);
          setSeriesError("No data returned for this selection.");
          return;
        }
        setPriceSeries(series);
      } catch (err: unknown) {
        if (cancelled) return;
        setPriceSeries(null);
        const msg = (err as { message?: string })?.message;
        setSeriesError(msg ? String(msg) : "Failed to load price series.");
      } finally {
        if (!cancelled) setSeriesLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [targetKey]);

  const hasVolume = !!priceSeries?.hasVolume;
  const hasBench = !!priceSeries?.benchCloses;

  const isFeatureDisabled = (key: string): boolean => {
    const meta = (featureMeta as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[key]
      ?? (featureKeys as unknown as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[key];
    return !!(!meta || (meta.requiresVolume && !hasVolume) || (meta.requiresBench && !hasBench));
  };

  const algoParams = React.useMemo(
    () => ({
      n: nNeighbors,
      exclusion,
      lookbackBars,
      algo,
      dtwWindow,
      kernelH,
      regimeK,
    }),
    [nNeighbors, exclusion, lookbackBars, algo, dtwWindow, kernelH, regimeK]
  );

  // Metric features (P13): only a single name has a workbook metric (not a pair ratio or a composite).
  const metricFeatureList = React.useMemo(() => metricFeatureKeys(enabledFeatures), [enabledFeatures]);
  const featureMetrics = React.useMemo(() => metricsOfFeatures(metricFeatureList), [metricFeatureList]);
  const singleNameTarget = mode === "single" && !typedPair && !!singleTicker && !singleTicker.toUpperCase().startsWith("BASKET:");
  const [mainMetricCols, setMainMetricCols] = React.useState<{ key: string; cols: MetricCols; skipped: Record<string, string> } | null>(null);
  React.useEffect(() => {
    if (!priceSeries || !singleNameTarget || featureMetrics.length === 0) { setMainMetricCols(null); return; }
    let alive = true;
    const key = `${singleTicker}|${priceSeries.times.length}|${featureMetrics.join(",")}`;
    loadMainMetricCols(singleTicker, priceSeries.times, featureMetrics)
      .then((r) => { if (alive) setMainMetricCols({ key, ...r }); });
    return () => { alive = false; };
  }, [priceSeries, singleNameTarget, singleTicker, featureMetrics.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const metricFeatureUnavailable = metricFeaturesUnavailable(mode, typedPair);

  const mainResult = React.useMemo(
    () => (priceSeries ? computeSetupResult(priceSeries, enabledFeatures, algoParams, singleNameTarget ? mainMetricCols?.cols : null) : null),
    [priceSeries, nNeighbors, exclusion, lookbackBars, enabledFeatures, hasVolume, hasBench, algo, dtwWindow, kernelH, regimeK, singleNameTarget, mainMetricCols]
  );

  // Per-ticker runner
  const [perTickerResults, setPerTickerResults] = React.useState<PerTickerRow[] | null>(null);
  const [perTickerRunning, setPerTickerRunning] = React.useState(false);
  const [perTickerError, setPerTickerError] = React.useState<string | null>(null);
  const [perTickerProgress, setPerTickerProgress] = React.useState({ done: 0, total: 0 });
  const runToken = React.useState(() => ({ cancelled: false, token: 0 }))[0];

  React.useEffect(() => {
    runToken.token++;
    runToken.cancelled = true;
  }, [mode, basketSymbol, industryTickers, pairComboCtx.pairs]);

  async function runPerTicker() {
    if (!isMultiMode) return;
    const list = constituentList;
    if (list.length === 0) {
      setPerTickerError(
        mode === "pairCombo"
          ? "No pairs in the leg set. Add tickers to the leg set first."
          : "No constituent tickers to run."
      );
      setPerTickerResults(null);
      return;
    }
    runToken.cancelled = false;
    const thisToken = ++runToken.token;
    const isStale = () => runToken.token !== thisToken;

    setPerTickerError(null);
    setPerTickerRunning(true);
    setPerTickerProgress({ done: 0, total: list.length });
    setPerTickerResults([]);

    const params = { ...algoParams };
    const featSet = new Set(enabledFeatures);
    const runMetrics = metricsOfFeatures(metricFeatureKeys(featSet));
    const results: PerTickerRow[] = [];

    for (let i = 0; i < list.length && !isStale(); i += PER_TICKER_BATCH) {
      const batch = list.slice(i, i + PER_TICKER_BATCH);
      const batchResults = await Promise.all(
        batch.map((item: PerTickerItem) => perTickerRow(item, featSet, params, runMetrics))
      );
      if (isStale()) break;
      results.push(...batchResults);
      setPerTickerResults([...results]);
      setPerTickerProgress({ done: results.length, total: list.length });
    }
    if (!isStale()) setPerTickerRunning(false);
  }

  // Per-ticker sort
  const [perTickerSort, setPerTickerSort] = React.useState<SortConfig>({ key: "med3M", dir: "desc" });
  const sortedPerTicker = React.useMemo(() => {
    if (!perTickerResults) return null;
    const copy = [...perTickerResults];
    const { key, dir } = perTickerSort;
    const mult = dir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      if (key === "ticker") return a.ticker.localeCompare(b.ticker) * mult;
      if (key === "note") return ((a as any).note ?? "").localeCompare((b as any).note ?? "") * mult;
      const va = (a as unknown as Record<string, number>)[key];
      const vb = (b as unknown as Record<string, number>)[key];
      const fa = Number.isFinite(va);
      const fb = Number.isFinite(vb);
      if (!fa && !fb) return 0;
      if (fa) return fb ? (va - vb) * mult : -1;
      return 1;
    });
    return copy;
  }, [perTickerResults, perTickerSort]);

  const handlePerTickerSort = (key: string) => {
    setPerTickerSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: key === "ticker" || key === "note" ? "asc" : "desc" }
    );
  };

  // Consensus computation
  const consensusResult = React.useMemo(
    (): ConsensusResult | null => (consensusMode ? similarConsensus(priceSeries, consensusPresets, algoParams) : null),
    [consensusMode, consensusPresets, priceSeries, nNeighbors, exclusion, lookbackBars, hasVolume, hasBench, algo, dtwWindow, kernelH, regimeK]
  );

  // Column filters (header funnels) for the three tables. Per-ticker and
  // consensus are rendered by module-level components; the hooks live here so
  // the page's Templates (PagePresets) can capture/restore them.
  const perTickerCf = useColumnFilters<PerTickerRow>(PER_TICKER_FILTER_COLUMNS, { persistKey: "similar-per-ticker" });
  const consensusCf = useColumnFilters<ConsensusPresetRow>(CONSENSUS_FILTER_COLUMNS, { persistKey: "similar-consensus" });
  // Matched-dates columns: z-score columns are keyed by FEATURE key ("z:<feature>"),
  // so a saved filter follows its feature when the enabled set changes.
  const matchEnabledList = mainResult?.enabledList;
  const matchFilterColumns = React.useMemo<FilterColumn<MatchedBar>[]>(() => {
    const cols: FilterColumn<MatchedBar>[] = [
      { key: "date", type: "date", label: "Date", get: (m) => (m.date ? m.date.slice(0, 10) : null) },
    ];
    (matchEnabledList ?? []).forEach((fk, idx) => {
      const lbl =
        ((featureMeta as Record<string, { label: string }>)[fk] ??
          (featureKeys as unknown as Record<string, { label: string }>)[fk])?.label ?? fk;
      cols.push({ key: `z:${fk}`, type: "num", label: ssZCol(lbl).label, get: (m) => finOrNull(m.zVec[idx]) });
    });
    cols.push({ key: "distance", type: "num", label: SS_COLS.distance.label, get: (m) => finOrNull(m.distance) });
    if (algo === "kernel") cols.push({ key: "weight", type: "num", label: SS_COLS.weight.label, get: (m) => (Number.isFinite(m.weight) ? m.weight * 100 : null) });
    cols.push(
      { key: "fwd1M", type: "num", label: SS_COLS.fwd1M.label, get: (m) => finOrNull(m.fwd1M) },
      { key: "fwd3M", type: "num", label: SS_COLS.fwd3M.label, get: (m) => finOrNull(m.fwd3M) },
      { key: "fwd6M", type: "num", label: SS_COLS.fwd6M.label, get: (m) => finOrNull(m.fwd6M) },
      { key: "fwd1Y", type: "num", label: SS_COLS.fwd1Y.label, get: (m) => finOrNull(m.fwd1Y) },
    );
    return cols;
  }, [matchEnabledList, algo]);
  const matchCf = useColumnFilters<MatchedBar>(matchFilterColumns, { persistKey: "similar-matches" });
  const matchBaseRows = React.useMemo(() => mainResult?.matches ?? [], [mainResult]);

  // Match sort
  const [matchSort, setMatchSort] = React.useState<SortConfig>({ key: "distance", dir: "asc" });

  // ── Saved workspace: settings only (results are recomputed on load).
  // A ?ticker= hand-off present at mount wins over the mount-time snapshot
  // restore: the subject (mode / ticker / typed pair) is skipped that time.
  const tickerHandoffAtMount = React.useRef(!!initialTicker);
  const pairComboSerialize = pairComboCtx.serialize;
  const pairComboHydrate = pairComboCtx.hydrate;
  const serializeWorkspace = React.useCallback(() => ({
    mode, singleTicker, typedPair, pairA, pairB, basketSymbol, classSource, industrySearch,
    classFilters: Object.fromEntries(Object.entries(classFilters).map(([k, v]) => [k, [...v]])),
    manualTickers: [...manualTickers],
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    nNeighbors, exclusion, lookbackBars,
    enabledFeatures: [...enabledFeatures],
    algo, dtwWindow, kernelH, regimeK, consensusMode,
    consensusPresets: [...consensusPresets],
    perTickerMode,
    pairCombo: pairComboSerialize(),
    colFilters: { matches: matchCf.filters, perTicker: perTickerCf.filters, consensus: consensusCf.filters },
    perTickerSort, matchSort,
    universePin: universePin.serialize(),
  }), [mode, singleTicker, typedPair, pairA, pairB, basketSymbol, classSource, industrySearch, classFilters, manualTickers, geo.state.nations, geo.state.exchanges, nNeighbors, exclusion, lookbackBars, enabledFeatures, algo, dtwWindow, kernelH, regimeK, consensusMode, consensusPresets, perTickerMode, pairComboSerialize, matchCf.filters, perTickerCf.filters, consensusCf.filters, perTickerSort, matchSort, universePin.serialize]);
  const restoreWorkspace = React.useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    const skipSubject = tickerHandoffAtMount.current;
    tickerHandoffAtMount.current = false;
    if (!skipSubject) {
      if (typeof c.mode === "string" && c.mode) setMode(c.mode);
      if (typeof c.singleTicker === "string" && c.singleTicker) setSingleTicker(c.singleTicker);
      if (typeof c.typedPair === "string") {
        setTypedPair(c.typedPair);
        setPairInputText(c.typedPair);
        setPairInputError(null);
      }
    }
    if (typeof c.pairA === "string") setPairA(c.pairA);
    if (typeof c.pairB === "string") setPairB(c.pairB);
    if (typeof c.basketSymbol === "string") setBasketSymbol(c.basketSymbol);
    if (c.classSource === "workbook" || c.classSource === "global") setClassSource(c.classSource);
    if (typeof c.industrySearch === "string") setIndustrySearch(c.industrySearch);
    if (c.classFilters && typeof c.classFilters === "object") {
      const arr = (v: any) => new Set<string>(Array.isArray(v) ? v.filter((x: any) => typeof x === "string") : []);
      setClassFilters({
        economy: arr(c.classFilters.economy),
        sector: arr(c.classFilters.sector),
        subsector: arr(c.classFilters.subsector),
        industryGroup: arr(c.classFilters.industryGroup),
        industry: arr(c.classFilters.industry),
        subindustry: arr(c.classFilters.subindustry),
      });
    }
    if (Array.isArray(c.manualTickers)) setManualTickers(new Set<string>(c.manualTickers.filter((t: any) => typeof t === "string")));
    if (Array.isArray(c.geoNations)) geo.setNations(new Set(c.geoNations));
    if (Array.isArray(c.geoExchanges)) geo.setExchanges(new Set(c.geoExchanges));
    if (Number.isFinite(c.nNeighbors)) setNNeighbors(c.nNeighbors);
    if (Number.isFinite(c.exclusion)) setExclusion(c.exclusion);
    if (Number.isFinite(c.lookbackBars)) setLookbackBars(c.lookbackBars);
    if (Array.isArray(c.enabledFeatures)) setEnabledFeatures(new Set<string>(c.enabledFeatures.filter((f: any) => typeof f === "string")));
    if (typeof c.algo === "string" && c.algo) setAlgo(c.algo);
    if (Number.isFinite(c.dtwWindow)) setDtwWindow(c.dtwWindow);
    if (Number.isFinite(c.kernelH)) setKernelH(c.kernelH);
    if (Number.isFinite(c.regimeK)) setRegimeK(c.regimeK);
    if (typeof c.consensusMode === "boolean") setConsensusMode(c.consensusMode);
    if (Array.isArray(c.consensusPresets)) setConsensusPresets(new Set<string>(c.consensusPresets.filter((p: any) => typeof p === "string")));
    if (typeof c.perTickerMode === "boolean") setPerTickerMode(c.perTickerMode);
    if (c.pairCombo) pairComboHydrate(c.pairCombo);
    if (c.colFilters && typeof c.colFilters === "object") {
      if (c.colFilters.matches !== undefined) matchCf.setAll(c.colFilters.matches);
      if (c.colFilters.perTicker !== undefined) perTickerCf.setAll(c.colFilters.perTicker);
      if (c.colFilters.consensus !== undefined) consensusCf.setAll(c.colFilters.consensus);
    }
    const okSort = (s: any) => s && typeof s.key === "string" && (s.dir === "asc" || s.dir === "desc");
    if (okSort(c.perTickerSort)) setPerTickerSort({ key: c.perTickerSort.key, dir: c.perTickerSort.dir });
    if (okSort(c.matchSort)) setMatchSort({ key: c.matchSort.key, dir: c.matchSort.dir });
    if ("universePin" in c) universePin.hydrate(c.universePin);
  }, [geo.setNations, geo.setExchanges, pairComboHydrate, matchCf.setAll, perTickerCf.setAll, consensusCf.setAll, universePin.hydrate]);
  useWorkspaceTab("similar-setups", serializeWorkspace, restoreWorkspace);
  // Runs after the mount-time restore above: the hand-off skip only applies to it.
  React.useEffect(() => { tickerHandoffAtMount.current = false; }, []);
  const sortedMatches = React.useMemo(() => {
    const filteredMatches = matchCf.apply(matchBaseRows);
    if (!filteredMatches.length) return filteredMatches;
    const copy = [...filteredMatches];
    const { key, dir } = matchSort;
    const mult = dir === "asc" ? 1 : -1;
    const enabledList = mainResult?.enabledList ?? [];
    const getVal = (m: MatchedBar): string | number => {
      if (key === "date") return m.date;
      if (key === "distance") return m.distance;
      if (key === "weight") return m.weight;
      if (key === "fwd1M") return m.fwd1M;
      if (key === "fwd3M") return m.fwd3M;
      if (key === "fwd6M") return m.fwd6M;
      if (key === "fwd1Y") return m.fwd1Y;
      if (key.startsWith("z:")) {
        const idx = enabledList.indexOf(key.slice(2));
        return idx >= 0 ? m.zVec[idx] ?? NaN : NaN;
      }
      return NaN;
    };
    copy.sort((a, b) => {
      const va = getVal(a);
      const vb = getVal(b);
      if (typeof va === "string" && typeof vb === "string")
        return va.localeCompare(vb) * mult;
      const na = typeof va === "number" ? va : NaN;
      const nb = typeof vb === "number" ? vb : NaN;
      const fa = Number.isFinite(na);
      const fb = Number.isFinite(nb);
      if (!fa && !fb) return 0;
      if (fa) return fb ? (na - nb) * mult : -1;
      return 1;
    });
    return copy;
  }, [mainResult, matchSort, matchBaseRows, matchCf.apply]);

  const matchSortSuffix = (key: string) =>
    matchSort.key === key ? (matchSort.dir === "desc" ? " ↓" : " ↑") : "";

  const handleMatchSort = (key: string, defaultDir: "asc" | "desc" = "desc") => {
    setMatchSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: defaultDir }
    );
  };

  const fmtReturn = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—";
  const mf = (key: string) => <ColumnFilterButton cf={matchCf} columnKey={key} rows={matchBaseRows} />;
  const targetLabel = priceSeries?.label ?? "—";
  const featureLabelOf = (key: string): string => isMetricFeatureKey(key) ? metricFeatureLabel(key) :
    (
      (featureMeta as Record<string, { label: string }>)[key] ??
      (featureKeys as unknown as Record<string, { label: string }>)[key]
    )?.label ?? key;

  return (
    <div
      className="flex flex-col h-full bg-background overflow-auto"
      data-testid="similar-setups-page"
    >
      {/* Header */}
      <div className="px-3 py-2 border-b border-border flex items-center gap-3 flex-wrap bg-card">
        <Sparkles className="w-4 h-4 text-amber-400" />
        <h1 className="text-sm font-mono font-semibold text-foreground">
          Similar Setups ·{" "}
          <span className="text-amber-300">{targetLabel}</span>
        </h1>
        <PagePresets
          storageKey="reit-viz:similar-setups:presets"
          label="Templates"
          testIdPrefix="similar-presets"
          capture={() => ({
            mode, singleTicker, pairA, pairB, basketSymbol, classSource, industrySearch,
            classFilters: Object.fromEntries(Object.entries(classFilters).map(([k, v]) => [k, [...v]])),
            manualTickers: [...manualTickers],
            nNeighbors, exclusion, lookbackBars,
            enabledFeatures: [...enabledFeatures],
            algo, dtwWindow, kernelH, regimeK, consensusMode,
            consensusPresets: [...consensusPresets],
            perTickerMode,
            pairCombo: pairComboCtx.serialize(),
            colFilters: { matches: matchCf.filters, perTicker: perTickerCf.filters, consensus: consensusCf.filters },
          })}
          apply={(c) => {
            if (typeof c?.mode === "string" && c.mode) setMode(c.mode);
            if (typeof c?.singleTicker === "string" && c.singleTicker) setSingleTicker(c.singleTicker);
            if (typeof c?.pairA === "string") setPairA(c.pairA);
            if (typeof c?.pairB === "string") setPairB(c.pairB);
            if (typeof c?.basketSymbol === "string") setBasketSymbol(c.basketSymbol);
            if (c?.classSource === "workbook" || c?.classSource === "global") setClassSource(c.classSource);
            if (typeof c?.industrySearch === "string") setIndustrySearch(c.industrySearch);
            if (c?.classFilters && typeof c.classFilters === "object") {
              setClassFilters({
                economy: new Set(Array.isArray(c.classFilters.economy) ? c.classFilters.economy : []),
                sector: new Set(Array.isArray(c.classFilters.sector) ? c.classFilters.sector : []),
                subsector: new Set(Array.isArray(c.classFilters.subsector) ? c.classFilters.subsector : []),
                industryGroup: new Set(Array.isArray(c.classFilters.industryGroup) ? c.classFilters.industryGroup : []),
                industry: new Set(Array.isArray(c.classFilters.industry) ? c.classFilters.industry : []),
                subindustry: new Set(Array.isArray(c.classFilters.subindustry) ? c.classFilters.subindustry : []),
              });
            }
            if (Array.isArray(c?.manualTickers)) setManualTickers(new Set(c.manualTickers.filter((t: any) => typeof t === "string")));
            if (Number.isFinite(c?.nNeighbors)) setNNeighbors(c.nNeighbors);
            if (Number.isFinite(c?.exclusion)) setExclusion(c.exclusion);
            if (Number.isFinite(c?.lookbackBars)) setLookbackBars(c.lookbackBars);
            if (Array.isArray(c?.enabledFeatures)) setEnabledFeatures(new Set(c.enabledFeatures.filter((f: any) => typeof f === "string")));
            if (typeof c?.algo === "string" && c.algo) setAlgo(c.algo);
            if (Number.isFinite(c?.dtwWindow)) setDtwWindow(c.dtwWindow);
            if (Number.isFinite(c?.kernelH)) setKernelH(c.kernelH);
            if (Number.isFinite(c?.regimeK)) setRegimeK(c.regimeK);
            if (typeof c?.consensusMode === "boolean") setConsensusMode(c.consensusMode);
            if (Array.isArray(c?.consensusPresets)) setConsensusPresets(new Set(c.consensusPresets.filter((p: any) => typeof p === "string")));
            if (typeof c?.perTickerMode === "boolean") setPerTickerMode(c.perTickerMode);
            if (c?.pairCombo) pairComboCtx.hydrate(c.pairCombo);
            if (c?.colFilters && typeof c.colFilters === "object") {
              if (c.colFilters.matches) matchCf.setAll(c.colFilters.matches);
              if (c.colFilters.perTicker) perTickerCf.setAll(c.colFilters.perTicker);
              if (c.colFilters.consensus) consensusCf.setAll(c.colFilters.consensus);
            }
          }}
          universe={() => (mode === "industry" ? industryTickers : [])}
          pin={universePin}
        />
        {!consensusMode && mainResult && (
          <span className="text-[10px] font-mono text-muted-foreground">
            {mainResult.matches.length}/{mainResult.total} bars matched · feature dim{" "}
            {mainResult.enabledList.length} · {mainResult.algoInfo}
          </span>
        )}
        {consensusMode && consensusResult && (
          <span className="text-[10px] font-mono text-amber-300 dark:text-amber-300/80">
            consensus · {consensusResult.valid.length}/{consensusResult.rows.length} valid
            presets · {(algoMeta as Record<string, { label: string }>)[algo]?.label}
          </span>
        )}
        {priceSeries && (
          <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85">
            {hasVolume ? "OHLCV" : priceSeries.hasOHLC ? "OHLC" : "close-only"}
            {hasBench ? " · SPY benchmark loaded" : " · no benchmark"}
          </span>
        )}
      </div>

      {/* Mode + Instrument selector bar */}
      <div className="px-3 py-2 border-b border-border bg-card/60 flex items-center gap-3 flex-wrap">
        <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
          Mode
        </span>
        <div
          className="flex rounded border border-border overflow-hidden"
          data-testid="ss-mode-tabs"
        >
          {["single", "basket", "industry", "pair", "pairCombo"].map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`text-[11px] font-mono px-2.5 py-1 transition-colors ${
                mode === m
                  ? "bg-amber-500/15 text-amber-300 border-r border-border last:border-r-0"
                  : "bg-card text-muted-foreground hover:text-foreground hover:bg-accent border-r border-border last:border-r-0"
              }`}
              data-testid={`ss-mode-${m}`}
            >
              {m}
            </button>
          ))}
        </div>

        <span className="w-px h-5 bg-border" />

        {mode === "single" && (
          <div className="flex items-center gap-2 min-w-[280px] flex-wrap">
            <UnifiedTickerPicker
              tickers={workbookTickers}
              value={singleTicker}
              onChange={(t: string) => {
                setSingleTicker(t);
                clearTypedPair();
              }}
            />
            <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">
              or
            </span>
            <input
              type="text"
              value={pairInputText}
              placeholder="Pair A/B"
              onChange={(e) => {
                setPairInputText(e.target.value);
                if (pairInputError) setPairInputError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyTypedPair();
              }}
              className="text-[11px] font-mono px-2 py-1 w-[130px] bg-background border border-border rounded text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground/80"
              data-testid="similar-pair-input"
              title="Type a pair ratio subject as A/B (e.g. VNQ/IYR) and press Enter. Forward returns become spread returns. Picking a ticker from the list goes back to single mode."
            />
            {typedPair && (
              <span
                className="flex items-center gap-1.5 text-[10px] font-mono px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-300"
                data-testid="similar-pair-badge"
              >
                PAIR {typedPair}
                <button
                  onClick={clearTypedPair}
                  className="text-amber-300 dark:text-amber-300/70 hover:text-amber-200"
                  data-testid="similar-pair-clear"
                  title="Clear pair — back to single ticker"
                >
                  ✕
                </button>
              </span>
            )}
            {pairInputError && (
              <span className="text-[10px] font-mono text-red-400">
                {pairInputError}
              </span>
            )}
          </div>
        )}

        {mode === "basket" && (
          <div className="flex items-center gap-2">
            <BasketTickerPill
              activeTicker={basketSymbol}
              onSelectTicker={(t: string) => setBasketSymbol(isBasketSymbol(t) ? t : "")}
            />
            {basketSymbol && (() => {
              const id = parseBasketSymbol(basketSymbol);
              const basket = id ? baskets.find((b) => b.id === id) : null;
              return basket ? (
                <span className="text-[10px] font-mono text-muted-foreground">
                  {basket.tickers.length} constituents
                </span>
              ) : null;
            })()}
          </div>
        )}

        {mode === "industry" && (
          <div className="flex flex-col gap-1.5 w-full">
            <ClassificationFiltersWithSource
              workbookTickers={workbookTickers}
              filters={classFilters}
              onFiltersChange={setClassFilters}
              search={industrySearch}
              onSearchChange={setIndustrySearch}
              manualTickers={manualTickers}
              onManualTickersChange={setManualTickers}
              filteredCount={industryTickers.length}
              totalCount={workbookTickers.length}
              testIdPrefix="ss-class"
              source={classSource}
              onSourceChange={setClassSource}
              extraFilters={geo.geoFilterUI}
            />
            {universePin.state && (
              <UniversePinBanner pin={universePin} liveTickers={liveIndustryTickers} available={industryPoolTickers} testIdPrefix="similar-pin" />
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-mono text-muted-foreground">
                {industryTickers.length === 0
                  ? "Pick at least one filter value"
                  : `${industryTickers.length} tickers · equal-weight composite · ${industryLabel}`}
              </span>
              {industryTickers.length > 0 && industryTickers.length <= 24 && (
                <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 truncate max-w-[600px]">
                  [{industryTickers.slice(0, 24).join(", ")}
                  {industryTickers.length > 24 ? "…" : ""}]
                </span>
              )}
              {priceSeries?.coverage && priceSeries.coverage.used < priceSeries.coverage.total && (
                <span className="text-[10px] font-mono text-yellow-400" data-testid="ss-composite-coverage">
                  Composite uses {priceSeries.coverage.used.toLocaleString()} of {priceSeries.coverage.total.toLocaleString()} names. The rest had no prices.
                </span>
              )}
            </div>
            {classSource === "global" && industryRows.length > 0 && <ScopeSummary rows={industryRows} testIdPrefix="ss-scope" />}
          </div>
        )}

        {mode === "pair" && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
              A
            </span>
            <div className="min-w-[200px]">
              <UnifiedTickerPicker
                tickers={workbookTickers}
                value={pairA}
                onChange={setPairA}
                label=""
              />
            </div>
            <span className="text-[10px] font-mono text-muted-foreground">/</span>
            <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
              B
            </span>
            <div className="min-w-[200px]">
              <UnifiedTickerPicker
                tickers={workbookTickers}
                value={pairB}
                onChange={setPairB}
                label=""
              />
            </div>
          </div>
        )}

        {mode === "pairCombo" && (
          <div className="flex flex-col gap-1.5 w-full">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Pair Combo — Leg Set
            </label>
            {pairComboCtx.ui}
            {pairComboCtx.pairs.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mr-1">
                  Anchor
                </span>
                {pairComboCtx.pairs.slice(0, 48).map(
                  (pair) => {
                    const isActive =
                      (pair.a === pairA && pair.b === pairB) ||
                      (pair.a === pairB && pair.b === pairA);
                    return (
                      <button
                        key={pair.label}
                        onClick={() => { setPairA(pair.a ?? ""); setPairB(pair.b ?? ""); }}
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                          isActive
                            ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                            : "bg-card text-muted-foreground border-border hover:text-foreground"
                        }`}
                        data-testid={`ss-pc-anchor-${pair.label}`}
                      >
                        {pair.label}
                      </button>
                    );
                  }
                )}
                {pairComboCtx.pairs.length > 48 && (
                  <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85">
                    +{pairComboCtx.pairs.length - 48} more — use Per-ticker to score all pairs
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex-1" />

        {/* Algo controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
            Algo
          </label>
          <select
            value={algo}
            onChange={(e) => setAlgo(e.target.value)}
            className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
            data-testid="ss-algo-select"
            title={(algoMeta as Record<string, { tooltip: string }>)[algo]?.tooltip}
          >
            {(algoKeys as string[]).map((k) => (
              <option
                key={k}
                value={k}
                title={(algoMeta as Record<string, { tooltip: string }>)[k]?.tooltip}
              >
                {(algoMeta as Record<string, { label: string }>)[k]?.label}
              </option>
            ))}
          </select>

          <button
            onClick={() => setConsensusMode((prev) => !prev)}
            className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${
              consensusMode
                ? "border-amber-500 bg-amber-500/15 text-amber-300"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            data-testid="ss-consensus-toggle"
            title="Run all selected presets in parallel and show consensus across feature subspaces"
          >
            Consensus {consensusMode ? "ON" : "OFF"}
          </button>

          {isMultiMode && (
            <button
              onClick={() => {
                setPerTickerMode((prev) => {
                  const next = !prev;
                  if (!next) {
                    runToken.cancelled = true;
                    setPerTickerRunning(false);
                    setPerTickerResults(null);
                    setPerTickerError(null);
                  }
                  return next;
                });
              }}
              className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${
                perTickerMode
                  ? "border-amber-500 bg-amber-500/15 text-amber-300"
                  : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
              }`}
              data-testid="ss-per-ticker-toggle"
              title="Instead of building one composite, run the algorithm on each constituent ticker individually"
            >
              Per-ticker {perTickerMode ? "ON" : "OFF"}
            </button>
          )}

          {isMultiMode && perTickerMode && (
            <button
              onClick={runPerTicker}
              disabled={constituentList.length === 0 || perTickerRunning}
              className="text-[10px] font-mono px-2 py-0.5 border border-amber-500/60 bg-amber-500/10 text-amber-300 rounded hover:bg-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
              data-testid="ss-per-ticker-run"
              title={
                mode === "pairCombo"
                  ? "Run algorithm on each pair in the leg set"
                  : "Run algorithm on each constituent ticker"
              }
            >
              {perTickerRunning
                ? `Running… ${perTickerProgress.done}/${perTickerProgress.total}`
                : mode === "pairCombo"
                ? `Run on ${constituentList.length} pair${constituentList.length === 1 ? "" : "s"}`
                : `Run on ${constituentList.length} ticker${constituentList.length === 1 ? "" : "s"}`}
            </button>
          )}

          {algo === "dtw" && (
            <>
              <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                Window
              </label>
              <select
                value={dtwWindow}
                onChange={(e) => setDtwWindow(Number(e.target.value))}
                className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
                data-testid="ss-dtw-window"
                title="Length of the recent log-return trajectory to match"
              >
                {SIMILAR_SETUPS_CHOICES.dtwWindow.map((v) => (
                  <option key={v} value={v}>
                    {v}b
                  </option>
                ))}
              </select>
            </>
          )}

          {algo === "kernel" && (
            <>
              <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                h
              </label>
              <select
                value={kernelH}
                onChange={(e) => setKernelH(Number(e.target.value))}
                className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
                data-testid="ss-kernel-h"
                title="Gaussian-kernel bandwidth (in z-distance units). Auto picks the median nearest-3N distance."
              >
                {SIMILAR_SETUPS_CHOICES.kernelH.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </>
          )}

          {algo === "regime" && (
            <>
              <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                K
              </label>
              <select
                value={regimeK}
                onChange={(e) => setRegimeK(Number(e.target.value))}
                className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
                data-testid="ss-regime-k"
                title="Number of K-Means clusters"
              >
                {SIMILAR_SETUPS_CHOICES.regimeK.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </>
          )}

          <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
            N
          </label>
          <select
            value={nNeighbors}
            onChange={(e) => setNNeighbors(Number(e.target.value))}
            className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
            data-testid="ss-n-select"
            title={
              algo === "kernel"
                ? "N controls how many neighbors appear in the matched-dates table; weighted summary uses up to 3N"
                : "Number of nearest neighbors"
            }
          >
            {SIMILAR_SETUPS_CHOICES.n.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
            Exclude last
          </label>
          <select
            value={exclusion}
            onChange={(e) => setExclusion(Number(e.target.value))}
            className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
            data-testid="ss-exclusion-select"
          >
            {SIMILAR_SETUPS_CHOICES.exclusion.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>

          <label
            className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider"
            title="How far back to search for similar setups. Default (All) uses every bar loaded for the name — a workbook name's whole series, any other name's from 2010."
          >
            Search history
          </label>
          <select
            value={lookbackBars}
            onChange={(e) => setLookbackBars(Number(e.target.value))}
            className="text-[11px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
            data-testid="ss-lookback-select"
            title="Limit the candidate pool to bars within this lookback (counted from today, then trimmed by Exclude last). 'All' = full available history."
          >
            {SIMILAR_SETUPS_CHOICES.lookbackBars.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Consensus presets row */}
      {consensusMode && (
        <div className="px-3 py-2 border-b border-border bg-amber-500/5 flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-mono text-amber-300 uppercase tracking-wider mr-1">
            Consensus presets
          </span>
          {Object.keys(featurePresets as Record<string, unknown>).map((presetName) => {
            const active = consensusPresets.has(presetName);
            return (
              <button
                key={presetName}
                onClick={() =>
                  setConsensusPresets((prev) => {
                    const next = new Set(prev);
                    next.has(presetName) ? next.delete(presetName) : next.add(presetName);
                    return next;
                  })
                }
                className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${
                  active
                    ? "border-amber-500 bg-amber-500/15 text-amber-300"
                    : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
                data-testid={`ss-consensus-preset-${presetName}`}
              >
                {presetName}
              </button>
            );
          })}
          <button
            onClick={() =>
              setConsensusPresets(
                new Set(Object.keys(featurePresets as Record<string, unknown>))
              )
            }
            className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent ml-2"
          >
            All
          </button>
          <button
            onClick={() => setConsensusPresets(new Set())}
            className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            None
          </button>
          <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 ml-2">
            {consensusPresets.size} preset{consensusPresets.size === 1 ? "" : "s"} selected
          </span>
        </div>
      )}

      {/* Feature selector */}
      <div className="px-3 py-2 border-b border-border bg-card/40 flex flex-col gap-1.5">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mr-1">
            Features
          </span>
          <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
            Preset
          </label>
          <select
            onChange={(e) => {
              const val = e.target.value;
              if (val === "__none__") return;
              const features = (featurePresets as Record<string, string[]>)[val];
              // A preset swaps the price features; metric features (P13) stay.
              if (features) setEnabledFeatures((prev) => new Set([...features, ...metricFeatureKeys(prev)]));
              e.target.value = "__none__";
            }}
            defaultValue="__none__"
            className="text-[10px] font-mono px-2 py-0.5 bg-background border border-border rounded text-foreground"
            data-testid="ss-preset-select"
          >
            <option value="__none__">(apply preset…)</option>
            {Object.keys(featurePresets as Record<string, unknown>).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              const next = new Set<string>();
              for (const k of featureKeys as string[]) {
                if (!isFeatureDisabled(k)) next.add(k);
              }
              setEnabledFeatures(next);
            }}
            className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            All
          </button>
          <button
            onClick={() => setEnabledFeatures(new Set(defaultFeatures as string[]))}
            className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            Default
          </button>
          <button
            onClick={() => setEnabledFeatures(new Set())}
            className="text-[10px] font-mono px-2 py-0.5 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
          >
            None
          </button>
          <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 ml-2">
            {enabledFeatures.size}/
            {(featureKeys as string[]).length + timeFeatureKeys.length}{" "}
            enabled
          </span>
        </div>

        {FEATURE_CATEGORIES.map((category) => {
          const keys =
            category === "Time"
              ? timeFeatureKeys
              : (featureKeys as string[]).filter(
                  (k) =>
                    (featureMeta as Record<string, { category: string }>)[k]?.category ===
                    category
                );
          if (keys.length === 0) return null;
          return (
            <div key={category} className="flex items-start gap-1.5 flex-wrap">
              <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider w-24 pt-0.5 shrink-0">
                {category}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap flex-1">
                {keys.map((key) => {
                  const enabled = enabledFeatures.has(key);
                  const disabled = isFeatureDisabled(key);
                  const meta = (featureMeta as Record<string, { label: string; requiresVolume?: boolean; requiresBench?: boolean }>)[key]
                    ?? (featureKeys as unknown as Record<string, { label: string; requiresVolume?: boolean; requiresBench?: boolean }>)[key];
                  let tooltip = meta?.label ?? key;
                  if (disabled && meta?.requiresVolume)
                    tooltip += " — needs volume (single-ticker mode only)";
                  if (disabled && meta?.requiresBench)
                    tooltip += " — SPY benchmark not loaded";
                  return (
                    <button
                      key={key}
                      disabled={disabled}
                      title={tooltip}
                      onClick={() =>
                        setEnabledFeatures((prev) => {
                          const next = new Set(prev);
                          next.has(key) ? next.delete(key) : next.add(key);
                          return next;
                        })
                      }
                      className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${
                        disabled
                          ? "border-border/40 text-muted-foreground dark:text-muted-foreground/85 cursor-not-allowed"
                          : enabled
                          ? "border-amber-500 bg-amber-500/15 text-amber-300"
                          : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"
                      }`}
                      data-testid={`ss-feature-${key}`}
                    >
                      {meta?.label ?? key}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        <MetricFeatureSlots enabled={enabledFeatures} onChange={setEnabledFeatures} testIdPrefix="ss-mfeat" unavailable={metricFeatureUnavailable} symbols={singleNameTarget ? metricCoverageSymbols(singleTicker) : undefined} />
        {singleNameTarget && mainMetricCols && Object.keys(mainMetricCols.skipped).length > 0 && (
          <div className="text-[10px] font-mono text-amber-300 dark:text-amber-300/80" data-testid="ss-mfeat-skipped">
            Left out: {Object.values(mainMetricCols.skipped).join("; ")}
          </div>
        )}
      </div>

      {/* Today z-scores bar */}
      {mainResult && (
        <div className="px-3 py-1.5 border-b border-border bg-card/30 text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/85 overflow-x-auto whitespace-nowrap">
          today z:{" "}
          {mainResult.enabledList.map((key, idx) => (
            <span key={key} className="mr-2">
              {featureLabelOf(key)}=
              <span className="text-foreground">
                {mainResult.todayZ[idx].toFixed(2)}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-h-0 overflow-auto">
        {seriesLoading && (
          <div className="px-3 py-6 flex items-center gap-2 text-muted-foreground text-[11px] font-mono">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Loading price series…
          </div>
        )}

        {!seriesLoading && seriesError && (
          <div className="px-3 py-6 flex items-center gap-2 text-red-400 text-[11px] font-mono">
            <AlertCircle className="w-3.5 h-3.5" />
            {seriesError}
          </div>
        )}

        {!seriesLoading && !seriesError && !priceSeries && !perTickerMode && (
          <div className="px-3 py-6 text-[11px] font-mono text-muted-foreground">
            {mode === "single" && "Select a ticker to begin."}
            {mode === "basket" && "Pick a basket to begin."}
            {mode === "industry" &&
              "Pick a classification dim + value to build a composite."}
            {mode === "pair" &&
              "Pick both legs (A and B) to compute a pair-ratio series."}
            {mode === "pairCombo" &&
              "Pick a leg set and choose an anchor pair to compute a pair-ratio series."}
          </div>
        )}

        {!seriesLoading && priceSeries && priceSeries.closes.length < 252 && !perTickerMode && (
          <div className="px-3 py-6 text-[11px] font-mono text-muted-foreground">
            Need ≥252 bars to run; got {priceSeries.closes.length}.
          </div>
        )}

        {!seriesLoading && priceSeries && priceSeries.closes.length >= 252 && !mainResult && !perTickerMode && (
          <div className="px-3 py-6 text-[11px] font-mono text-muted-foreground">
            Need at least one feature enabled with finite z-scores at the latest bar.
          </div>
        )}

        {perTickerMode && (
          <PerTickerTable
            rows={sortedPerTicker}
            running={perTickerRunning}
            progress={perTickerProgress}
            error={perTickerError}
            sort={perTickerSort}
            onSort={handlePerTickerSort}
            onTickerClick={(ticker) => {
              setPerTickerMode(false);
              runToken.cancelled = true;
              runToken.token++;
              if (ticker.includes("/")) {
                const [a, b] = ticker
                  .split("/")
                  .map((s) => s.trim().toUpperCase());
                if (a && b) { setPairA(a); setPairB(b); return; }
              }
              setMode("single");
              setSingleTicker(ticker);
            }}
            sourceCount={constituentList.length}
            unitLabel={mode === "pairCombo" ? "pair" : "ticker"}
            cf={perTickerCf}
          />
        )}

        {!perTickerMode && consensusMode && consensusResult && (
          <ConsensusView consensus={consensusResult} cf={consensusCf} />
        )}

        {!perTickerMode && !consensusMode && mainResult && (
          <>
            {/* Forward return stat cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-border">
              <StatCard label="Forward 1M" stats={mainResult.h1M} />
              <StatCard label="Forward 3M" stats={mainResult.h3M} />
              <StatCard label="Forward 6M" stats={mainResult.h6M} />
              <StatCard label="Forward 1Y" stats={mainResult.h1Y} />
            </div>

            {/* Matched dates table */}
            {mainResult.matches.length > 0 && (
              <details className="border-t border-border" open>
                <summary className="px-3 py-1.5 text-[10px] font-mono text-muted-foreground hover:text-foreground cursor-pointer select-none bg-card/40">
                  Show top-{mainResult.matches.length} matched dates
                </summary>
                <ColumnFilterBar cf={matchCf} shown={sortedMatches.length} total={matchBaseRows.length} className="px-3 py-1" />
                <div className="px-3 pb-2 overflow-x-auto max-h-[60vh]">
                  <table className="w-full text-[10px] font-mono" data-testid="ss-matches-table">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="text-muted-foreground dark:text-muted-foreground/85">
                        <th
                          data-col="date"
                          className="align-bottom text-left font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("date", "asc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-date" hint={SS_COLS.date.hint} span><span>{SS_COLS.date.label}</span></Hinted>{matchSortSuffix("date")}
                            {mf("date")}
                          </span>
                        </th>
                        {mainResult.enabledList.map((key) => (
                          <th
                            key={key}
                            className="text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                            onClick={() => handleMatchSort(`z:${key}`, "desc")}
                          >
                            <span className="inline-flex items-center gap-1">
                              <Hinted id={`col-sim-z-${key}`} hint={ssZCol(featureLabelOf(key)).hint} span><span>{ssZCol(featureLabelOf(key)).label}</span></Hinted>{matchSortSuffix(`z:${key}`)}
                              {mf(`z:${key}`)}
                            </span>
                          </th>
                        ))}
                        <th
                          data-col="distance"
                          className="align-bottom text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("distance", "asc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-distance" hint={SS_COLS.distance.hint} span><span>{SS_COLS.distance.label}</span></Hinted>{matchSortSuffix("distance")}
                            {mf("distance")}
                          </span>
                        </th>
                        {algo === "kernel" && (
                          <th
                            data-col="weight"
                            className="align-bottom text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                            onClick={() => handleMatchSort("weight", "desc")}
                          >
                            <span className="inline-flex items-center gap-1">
                              <Hinted id="col-sim-weight" hint={SS_COLS.weight.hint} span><span>{SS_COLS.weight.label}</span></Hinted>{matchSortSuffix("weight")}
                              {mf("weight")}
                            </span>
                          </th>
                        )}
                        <th
                          data-col="fwd1M"
                          className="align-bottom text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("fwd1M", "desc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-fwd1M" hint={SS_COLS.fwd1M.hint} span><span>{SS_COLS.fwd1M.label}</span></Hinted>{matchSortSuffix("fwd1M")}
                            {mf("fwd1M")}
                          </span>
                        </th>
                        <th
                          data-col="fwd3M"
                          className="align-bottom text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("fwd3M", "desc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-fwd3M" hint={SS_COLS.fwd3M.hint} span><span>{SS_COLS.fwd3M.label}</span></Hinted>{matchSortSuffix("fwd3M")}
                            {mf("fwd3M")}
                          </span>
                        </th>
                        <th
                          data-col="fwd6M"
                          className="align-bottom text-right font-normal pr-3 py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("fwd6M", "desc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-fwd6M" hint={SS_COLS.fwd6M.hint} span><span>{SS_COLS.fwd6M.label}</span></Hinted>{matchSortSuffix("fwd6M")}
                            {mf("fwd6M")}
                          </span>
                        </th>
                        <th
                          data-col="fwd1Y"
                          className="align-bottom text-right font-normal py-1 cursor-pointer select-none hover:text-foreground"
                          onClick={() => handleMatchSort("fwd1Y", "desc")}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Hinted id="col-sim-fwd1Y" hint={SS_COLS.fwd1Y.hint} span><span>{SS_COLS.fwd1Y.label}</span></Hinted>{matchSortSuffix("fwd1Y")}
                            {mf("fwd1Y")}
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedMatches.length === 0 && (
                        <tr>
                          <td
                            colSpan={mainResult.enabledList.length + 6 + (algo === "kernel" ? 1 : 0)}
                            className="px-3 py-4 text-center text-muted-foreground"
                            data-testid="ss-matches-colfilter-empty"
                          >
                            No rows match the column filters.
                          </td>
                        </tr>
                      )}
                      {sortedMatches.map((match) => (
                        <tr
                          key={match.date}
                          className="border-t border-border/40"
                        >
                          <td className="text-foreground pr-3 py-0.5">
                            {match.date}
                          </td>
                          {match.zVec.map((z, idx) => (
                            <td
                              key={idx}
                              className="text-right text-muted-foreground pr-3 py-0.5"
                            >
                              {z.toFixed(2)}
                            </td>
                          ))}
                          <td className="text-right text-muted-foreground pr-3 py-0.5">
                            {match.distance.toFixed(2)}
                          </td>
                          {algo === "kernel" && (
                            <td className="text-right text-muted-foreground pr-3 py-0.5">
                              {(match.weight * 100).toFixed(1)}%
                            </td>
                          )}
                          <td
                            className={`text-right pr-3 py-0.5 ${
                              Number.isFinite(match.fwd1M)
                                ? match.fwd1M >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                                : "text-muted-foreground dark:text-muted-foreground/85"
                            }`}
                          >
                            {fmtReturn(match.fwd1M)}
                          </td>
                          <td
                            className={`text-right pr-3 py-0.5 ${
                              Number.isFinite(match.fwd3M)
                                ? match.fwd3M >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                                : "text-muted-foreground dark:text-muted-foreground/85"
                            }`}
                          >
                            {fmtReturn(match.fwd3M)}
                          </td>
                          <td
                            className={`text-right pr-3 py-0.5 ${
                              Number.isFinite(match.fwd6M)
                                ? match.fwd6M >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                                : "text-muted-foreground dark:text-muted-foreground/85"
                            }`}
                          >
                            {fmtReturn(match.fwd6M)}
                          </td>
                          <td
                            className={`text-right py-0.5 ${
                              Number.isFinite(match.fwd1Y)
                                ? match.fwd1Y >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                                : "text-muted-foreground dark:text-muted-foreground/85"
                            }`}
                          >
                            {fmtReturn(match.fwd1Y)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}
