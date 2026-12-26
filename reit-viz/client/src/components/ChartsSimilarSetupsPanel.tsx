// Reconstructed from recovered-bundle/index-CsG73Aq_.js (fn _qe) on 2026-06-17
//
// In-Charts "Similar Setups" panel: given a ticker's daily closes, it builds
// z-scored feature vectors (Δ vs SMA50/200, 1M/3M returns, 30d realized vol,
// RSI-14), finds the historical bars whose feature vector is closest (euclidean
// distance over the enabled signal set) to today's vector, and reports the
// forward 1M/3M/6M/1Y return distribution of those matched dates, plus a
// collapsible table of the matched dates.

import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useState, useEffect, useMemo } from "react";
import { Sparkles, ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react";
import { getOhlcData, type OhlcPoint } from "@/lib/dataService";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { CHART_SIMILAR_DEFAULTS, SIGNAL_KEYS, SIGNAL_LABELS, SIMILAR_EXCLUDE, SIMILAR_TOP_NS, type SignalKey, type SimBars } from "@/lib/chartSimilarDefaults";
import { SIM_PARAMS, computeSimilarSetups, similarMatchValue, type ForwardStats, type MatchedSetup, type SimilarSetupsResult } from "@/lib/chartSimilarSetups";

// Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §E13),
// worded as on the Similar Setups page. Keys are the persisted sort/filter keys.
const CSS_FWD = (h: string) => ({ label: `Fwd ${h} %`, hint: { does: `Return over the ${h} after the matched date.`, read: "Blank when the match is too recent." } });
const CSS_COLS = {
  date: { label: "Date", hint: { does: "The past date whose setup matched today's." } },
  distance: { label: "Similarity distance", hint: { does: "Distance between that date's signal z-scores and today's.", read: "Lower = more similar." } },
  fwd1M: CSS_FWD("1M"), fwd3M: CSS_FWD("3M"), fwd6M: CSS_FWD("6M"), fwd1Y: CSS_FWD("1Y"),
};




// ── StatCard (bundle F2) ─────────────────────────────────────────────────────

interface StatCardProps {
  label: string;
  stats: ForwardStats | null;
}

function StatCard({ label, stats }: StatCardProps) {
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
  const fmt = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
  const medianClass =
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
        <span className={`text-base font-mono font-semibold ${medianClass}`}>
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
          <span className="text-green-400">L {stats.hitRateLong.toFixed(0)}%</span>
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
          <span className="text-red-400">S {stats.hitRateShort.toFixed(0)}%</span>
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

// ── Panel ────────────────────────────────────────────────────────────────────

/** Minimal OHLC bar shape the panel needs (only time + close are used). */
interface OhlcBar {
  time: string;
  close: number;
}

export interface ChartsSimilarSetupsPanelProps {
  ticker: string;
  ohlcData?: OhlcBar[] | OhlcPoint[];
  maximized?: boolean;
  onMaximizeChange?: (maximized: boolean) => void;
  /** The chart's bar frequency: weekly / monthly charts match on their own (completed) bars;
   *  daily and hourly charts match on daily bars (an hourly chart says so in the header). */
  chartFrequency?: string;
}

export function ChartsSimilarSetupsPanel({
  ticker,
  chartFrequency = "daily",
  ohlcData,
  maximized,
  onMaximizeChange,
}: ChartsSimilarSetupsPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  useExpandedSync("charts-similar-setups-collapsed", collapsed, setCollapsed);
  const [localMaximized, setLocalMaximized] = useState(false);
  const isMaximized = maximized ?? localMaximized;
  const handleMaximizeChange = (next: boolean) => {
    if (onMaximizeChange) onMaximizeChange(next);
    else setLocalMaximized(next);
  };

  const [topN, setTopN] = useState(CHART_SIMILAR_DEFAULTS.topN);
  const [excludeLast, setExcludeLast] = useState(CHART_SIMILAR_DEFAULTS.excludeLast);
  const [enabledSignals, setEnabledSignals] = useState<Set<SignalKey>>(
    () => new Set(SIGNAL_KEYS)
  );
  const [ohlc, setOhlc] = useState<OhlcBar[]>([]);

  useEffect(() => {
    if (!ticker) {
      setOhlc([]);
      return;
    }
    if (ohlcData && ohlcData.length) {
      setOhlc(ohlcData as OhlcBar[]);
      return;
    }
    let cancelled = false;
    getOhlcData(ticker, { slim: true })
      .then((bars) => {
        if (!cancelled) {
          setOhlc(bars.map((bar) => ({ time: bar.time, close: bar.close })));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ticker, ohlcData]);

  const simBars: SimBars = chartFrequency === "weekly" || chartFrequency === "monthly" ? chartFrequency : "daily";
  const result = useMemo<SimilarSetupsResult | null>(() => computeSimilarSetups({ ticker, ohlc, topN, excludeLast, enabledSignals, simBars }), [ticker, ohlc, topN, excludeLast, enabledSignals, simBars]);

  // Click-to-sort for the matched-dates table ("" = keep nearest-distance order).
  const sort = useTableSort<MatchedSetup>("", "desc", "desc", "charts-similar-setups");
  // Column filters (same keys as the sort). z columns follow the enabled signals.
  const enabledSig = result?.enabledList.join(",") ?? "";
  const filterColumns = useMemo<FilterColumn<MatchedSetup>[]>(() => {
    const enabled = enabledSig ? (enabledSig.split(",") as SignalKey[]) : [];
    return [
      { key: "date", type: "date", label: "Date", get: (m) => m.date },
      ...enabled.map((k, i): FilterColumn<MatchedSetup> => ({ key: `z:${k}`, type: "num", label: `${SIGNAL_LABELS[k]} z`, get: (m) => m.zVec[i] })),
      { key: "distance", type: "num", label: CSS_COLS.distance.label, get: (m) => m.distance },
      { key: "fwd1M", type: "num", label: CSS_COLS.fwd1M.label, get: (m) => m.fwd1M },
      { key: "fwd3M", type: "num", label: CSS_COLS.fwd3M.label, get: (m) => m.fwd3M },
      { key: "fwd6M", type: "num", label: CSS_COLS.fwd6M.label, get: (m) => m.fwd6M },
      { key: "fwd1Y", type: "num", label: CSS_COLS.fwd1Y.label, get: (m) => m.fwd1Y },
    ];
  }, [enabledSig]);
  const cf = useColumnFilters(filterColumns, { persistKey: "charts-similar-setups" });
  const baseMatches = result?.matches ?? [];
  const filteredMatches = cf.apply(baseMatches);
  const fb = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={baseMatches} />;
  const sortedMatches = sort.apply(filteredMatches, (match, key) => similarMatchValue(result, match, key));

  if (!ticker) return null;

  const fmtPct = (value: number) =>
    Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${value.toFixed(1)}%` : "—";

  return (
    <div
      className={
        isMaximized
          ? "flex-1 min-h-0 border-t border-border bg-card overflow-auto"
          : "border-t border-border bg-card flex-shrink-0"
      }
      data-testid="charts-similar-setups-panel"
    >
      <div className="px-3 py-1.5 border-b border-border flex items-center gap-3 flex-wrap">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center gap-1.5 text-[10px] font-mono text-amber-300 uppercase tracking-wider hover:text-amber-200"
          data-testid="similar-setups-toggle-collapse"
        >
          <Sparkles className="w-3 h-3" />
          Similar Setups · {ticker}
          {chartFrequency !== "daily" && <span className="normal-case text-muted-foreground" data-testid="similar-setups-daily-note"
            title={simBars === "daily" ? "Matching runs on daily bars on an hourly chart." : `Matching on completed ${simBars} bars: the six features with their windows in ${SIM_PARAMS[simBars].unit}, forward 1M / 3M / 6M / 1Y counted in ${SIM_PARAMS[simBars].unit}.`}>
            ({simBars === "daily" ? "daily" : simBars} bars)</span>}
          {collapsed ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronUp className="w-3 h-3" />
          )}
        </button>
        {!collapsed && result && (
          <span className="text-[9px] font-mono text-muted-foreground">
            {result.matches.length}/{result.total} bars matched · feature dim{" "}
            {result.enabledList.length}
          </span>
        )}
        <div className="flex-1" />
        {!collapsed && (
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              N
            </label>
            <select
              value={topN}
              onChange={(e) => setTopN(Number(e.target.value))}
              className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
              data-testid="similar-setups-n-select"
            >
              {SIMILAR_TOP_NS.map((n) => (
                <option value={n} key={n}>
                  {n}
                </option>
              ))}
            </select>
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              exclude last
            </label>
            <select
              value={excludeLast}
              onChange={(e) => setExcludeLast(Number(e.target.value))}
              className="text-[10px] font-mono px-1.5 py-0.5 bg-background border border-border rounded text-foreground"
              data-testid="similar-setups-exclusion-select"
            >
              {SIMILAR_EXCLUDE.map((x) => <option value={x.days} key={x.days}>{x.label}</option>)}
            </select>
          </div>
        )}
        <button
          onClick={() => handleMaximizeChange(!isMaximized)}
          className="p-0.5 rounded bg-background/80 hover:bg-accent transition-colors text-muted-foreground hover:text-foreground"
          title={isMaximized ? "Restore" : "Expand Similar Setups"}
          data-testid="expand-similar-setups"
        >
          {isMaximized ? (
            <Minimize2 className="w-3 h-3" />
          ) : (
            <Maximize2 className="w-3 h-3" />
          )}
        </button>
      </div>
      {!collapsed && (
        <>
          <div className="px-3 py-1.5 border-b border-border flex items-center gap-1.5 flex-wrap">
            <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mr-1">
              Signals
            </span>
            {SIGNAL_KEYS.map((key) => {
              const active = enabledSignals.has(key);
              return (
                <button
                  onClick={() => {
                    setEnabledSignals((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    });
                  }}
                  className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${
                    active
                      ? "border-amber-500 bg-amber-500/15 text-amber-300"
                      : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`similar-setups-signal-${key}`}
                  key={key}
                >
                  {SIGNAL_LABELS[key]}
                </button>
              );
            })}
            {result && (
              <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 ml-2">
                today z:{" "}
                {result.enabledList
                  .map(
                    (key, i) => `${SIGNAL_LABELS[key]}=${result.todayZ[i].toFixed(2)}`
                  )
                  .join(" · ")}
              </span>
            )}
          </div>
          {result ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-border">
              <StatCard label="Forward 1M" stats={result.h1M} />
              <StatCard label="Forward 3M" stats={result.h3M} />
              <StatCard label="Forward 6M" stats={result.h6M} />
              <StatCard label="Forward 1Y" stats={result.h1Y} />
            </div>
          ) : (
            <div className="px-3 py-3 text-[10px] font-mono text-muted-foreground">
              Need at least 252 bars and one enabled signal to run.
            </div>
          )}
          {result && result.matches.length > 0 && (
            <details className="border-t border-border">
              <summary className="px-3 py-1.5 text-[10px] font-mono text-muted-foreground hover:text-foreground cursor-pointer select-none">
                Show top-{result.matches.length} matched dates
              </summary>
              <div className="px-3 pb-2 overflow-x-auto max-h-64">
                <ColumnFilterBar cf={cf} shown={filteredMatches.length} total={baseMatches.length} className="py-1" />
                <table className="w-full text-[10px] font-mono">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                    <tr className="text-muted-foreground dark:text-muted-foreground/85">
                      <th className="text-left font-normal pr-3 py-1"><SortHeader label={CSS_COLS.date.label} hint={CSS_COLS.date.hint} hintId="col-css-date" columnKey="date" sort={sort} filter={fb("date")} /></th>
                      {result.enabledList.map((key) => (
                        <th className="text-right font-normal pr-3 py-1" key={key}>
                          <SortHeader label={`${SIGNAL_LABELS[key]} z`} hint={{ does: `z-score of ${SIGNAL_LABELS[key]} on the matched date (today's value is what it was matched against).` }} hintId={`col-css-z-${key}`} columnKey={`z:${key}`} sort={sort} align="right" filter={fb(`z:${key}`)} />
                        </th>
                      ))}
                      <th className="text-right font-normal pr-3 py-1"><SortHeader label={CSS_COLS.distance.label} hint={CSS_COLS.distance.hint} hintId="col-css-distance" columnKey="distance" sort={sort} align="right" filter={fb("distance")} /></th>
                      <th className="text-right font-normal pr-3 py-1"><SortHeader label={CSS_COLS.fwd1M.label} hint={CSS_COLS.fwd1M.hint} hintId="col-css-fwd1M" columnKey="fwd1M" sort={sort} align="right" filter={fb("fwd1M")} /></th>
                      <th className="text-right font-normal pr-3 py-1"><SortHeader label={CSS_COLS.fwd3M.label} hint={CSS_COLS.fwd3M.hint} hintId="col-css-fwd3M" columnKey="fwd3M" sort={sort} align="right" filter={fb("fwd3M")} /></th>
                      <th className="text-right font-normal pr-3 py-1"><SortHeader label={CSS_COLS.fwd6M.label} hint={CSS_COLS.fwd6M.hint} hintId="col-css-fwd6M" columnKey="fwd6M" sort={sort} align="right" filter={fb("fwd6M")} /></th>
                      <th className="text-right font-normal py-1"><SortHeader label={CSS_COLS.fwd1Y.label} hint={CSS_COLS.fwd1Y.hint} hintId="col-css-fwd1Y" columnKey="fwd1Y" sort={sort} align="right" filter={fb("fwd1Y")} /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMatches.length === 0 && (
                      <tr>
                        <td colSpan={result.enabledList.length + 6} className="py-1.5 text-center text-muted-foreground">
                          No rows match the column filters.
                        </td>
                      </tr>
                    )}
                    {sortedMatches.map((match) => (
                      <tr className="border-t border-border/40" key={match.date}>
                        <td className="text-foreground pr-3 py-0.5">{match.date}</td>
                        {match.zVec.map((z, i) => (
                          <td
                            className="text-right text-muted-foreground pr-3 py-0.5"
                            key={i}
                          >
                            {z.toFixed(2)}
                          </td>
                        ))}
                        <td className="text-right text-muted-foreground pr-3 py-0.5">
                          {match.distance.toFixed(2)}
                        </td>
                        <td
                          className={`text-right pr-3 py-0.5 ${
                            Number.isFinite(match.fwd1M)
                              ? match.fwd1M >= 0
                                ? "text-green-400"
                                : "text-red-400"
                              : "text-muted-foreground dark:text-muted-foreground/85"
                          }`}
                        >
                          {fmtPct(match.fwd1M)}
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
                          {fmtPct(match.fwd3M)}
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
                          {fmtPct(match.fwd6M)}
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
                          {fmtPct(match.fwd1Y)}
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
  );
}

export default ChartsSimilarSetupsPanel;
