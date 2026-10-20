// Reconstructed from recovered-bundle/index-CsG73Aq_.js (fn ike, ~L50236) on 2026-06-17
//
// Basket "metric inspector" Dialog, two tabs sharing one as-of date:
//  - Metric: for a chosen metric it fetches each constituent's value + the basket
//    weights, computes per-ticker value / weight / contribution, and renders the
//    explanatory table + aggregate formula (plain sum / cap-weighted harmonic
//    mean / cap-weighted arithmetic mean).
//  - Weights: the price index's weights breakdown (BasketWeightsPanel).

import { useState, useEffect, useMemo } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import DateInput from "@/components/DateInput";
import { Button } from "@/components/ui/button";
import { fetchMetricSeries } from "@/lib/fetchMetricSeries";
import { computeBasketWeights, fetchBasketWeights } from "@/lib/basketWeights";
import { getTickers, getTickersCacheSync, formatMetricValue, metricMultiplier, getDates } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { groupMetricsByCategory, DERIVED_METRICS } from "@/lib/metricCategories";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import BasketWeightsPanel from "@/components/BasketWeightsPanel";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MetricSeriesPoint {
  time: string;
  value: number;
}

interface FmpHistCapsSnapshot {
  series?: Record<string, { date: string; marketCap: number }[]>;
}

interface YahooCapSnapshot {
  caps?: Record<string, number>;
}

export interface InspectableBasket {
  id: string;
  name: string;
  tickers: string[];
  updatedAt?: number;
  weighting?: string;
  rebalance?: string;
  customWeights?: Record<string, number>;
  volLookback?: number;
  fmpHistCapsSnapshot?: FmpHistCapsSnapshot;
  yahooCapSnapshot?: YahooCapSnapshot;
  [key: string]: unknown;
}

interface BasketConfig {
  weighting: string;
  rebalance: string;
  customWeights: Record<string, number>;
  volLookback: number;
}

interface ConstituentRow {
  ticker: string;
  value: number;
  asOf: string | null;
  weight: number;
  contribution: number;
}

export interface BasketMetricInspectorProps {
  basket: InspectableBasket | null;
  open: boolean;
  onClose: () => void;
}

type MetricFetcher = (ticker: string, metric: string) => Promise<MetricSeriesPoint[]>;

// ---------------------------------------------------------------------------
// Metric classification (bundle GH/KH sets + f5/XH/JH)
// ---------------------------------------------------------------------------

const HARMONIC_METRICS = new Set([
  "P/E LTM",
  "P/E FY2",
  "P/FFO LTM",
  "P/FFO FY2",
  "P/AFFO LTM",
  "P/AFFO FY2",
  "P/S LTM",
  "P/S FY2",
  "EV/EBITDA LTM",
  "EV/EBITDA FY2",
  "P/B",
  "P/Book",
  "Price to Book",
  "P/NAV",
  "Price to NAV",
]);

const SUM_METRICS = new Set(["Buy Ratings", "Hold Ratings", "Sell Ratings"]);

type AggregationKind = "harmonic" | "sum" | "arithmetic";

function getAggregationKind(metric: string): AggregationKind {
  return HARMONIC_METRICS.has(metric)
    ? "harmonic"
    : SUM_METRICS.has(metric)
      ? "sum"
      : "arithmetic";
}

function isHarmonicMetric(metric: string): boolean {
  return HARMONIC_METRICS.has(metric);
}

function isSumMetric(metric: string): boolean {
  return SUM_METRICS.has(metric);
}

// Metric list shown in the picker (bundle nke).
// Curated metrics that should always be offered even if absent from the data;
// unioned at runtime with the loaded universe's metrics + derived ones.
const METRIC_OPTIONS_BASE = [
  "close",
  "Volume",
  "P/E LTM",
  "P/E FY2",
  "P/S LTM",
  "P/S FY2",
  "EV/EBITDA LTM",
  "EV/EBITDA FY2",
  "P/FFO LTM",
  "P/FFO FY2",
  "P/AFFO LTM",
  "P/AFFO FY2",
  "FFO Yield LTM",
  "FFO Yield FY2",
  "AFFO Yield LTM",
  "AFFO Yield FY2",
  "Implied Cap Rate",
  "Dividend Yield",
  "Short Interest%",
  "FY1 EPS Growth",
  "FY2 EPS Growth",
  "FY1 FFO Growth",
  "FY2 FFO Growth",
  "FY1 AFFO Growth",
  "FY2 AFFO Growth",
  "FY2 EBITDA Growth",
  "Sales growth (FY2)",
  "1M Price Chg%",
  "3M Price Chg%",
  "6M Price Chg%",
  "1Y Price Chg%",
  "% off 52wk High",
  "% off 52wk Low",
];

// ---------------------------------------------------------------------------
// Formatters (bundle Kf/sD)
// ---------------------------------------------------------------------------

function formatNumber(value: number, digits = 4): string {
  if (!Number.isFinite(value)) return "—";
  return Math.abs(value) >= 1e3
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : value.toFixed(digits);
}

function formatPercent(value: number): string {
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : "—";
}

// ---------------------------------------------------------------------------
// Basket weighting helpers — shared with the basket price pipeline.
// ---------------------------------------------------------------------------

function getBasketConfig(basket: InspectableBasket): BasketConfig {
  return {
    weighting: basket.weighting ?? "market_cap",
    rebalance: basket.rebalance ?? "monthly",
    customWeights: basket.customWeights ?? {},
    volLookback: basket.volLookback ?? 60,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function BasketMetricInspector({
  basket,
  open,
  onClose,
}: BasketMetricInspectorProps) {
  const [metric, setMetric] = useState("P/FFO FY2");
  // Parsed fundamentals: "2Q26" chip after a constituent's value.
  const fundPeriods = useFundamentalPeriods();
  const [view, setView] = useState<"metric" | "weights">(() => {
    try { return localStorage.getItem("reit-viz:basket-inspector:view") === "weights" ? "weights" : "metric"; } catch { return "metric"; }
  });
  const pickView = (v: "metric" | "weights") => {
    setView(v);
    try { localStorage.setItem("reit-viz:basket-inspector:view", v); } catch { /* private mode */ }
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ConstituentRow[]>([]);
  const [asOfInput, setAsOfInput] = useState("");
  const [snapshotDate, setSnapshotDate] = useState<string | null>(null);
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [dataMetrics, setDataMetrics] = useState<string[]>(() => {
    const c = getTickersCacheSync();
    return c ? [...new Set(c.flatMap((t) => t.metrics || []))] : [];
  });

  // Load the loaded universe's metric set so newly added metrics are selectable.
  useEffect(() => {
    let cancelled = false;
    getTickers()
      .then((ts) => { if (!cancelled) setDataMetrics([...new Set(ts.flatMap((t) => t.metrics || []))]); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Union curated + data + derived metrics, grouped by category for the picker.
  const metricGroups = useMemo(
    () => groupMetricsByCategory([...new Set([...METRIC_OPTIONS_BASE, ...DERIVED_METRICS, ...dataMetrics])]),
    [dataMetrics],
  );

  const aggregationKind = getAggregationKind(metric);

  // Click-to-sort for the constituent table ("" = keep computed order until clicked).
  const sort = useTableSort<ConstituentRow>("", "desc", "desc", "basket-metric-inspector");
  // Column filters in displayed units (weight shown as %; excluded rows show "—" = blank).
  const filterColumns = useMemo<FilterColumn<ConstituentRow>[]>(() => {
    const excluded = (r: ConstituentRow) => !Number.isFinite(r.value) || (r.weight === 0 && aggregationKind !== "sum");
    return [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "value", type: "num", label: "Value", get: (r) => (Number.isFinite(r.value) ? r.value * metricMultiplier(metric) : null) },
      { key: "asOf", type: "date", label: "As of", get: (r) => r.asOf },
      { key: "weight", type: "num", label: "Weight %", get: (r) => (aggregationKind === "sum" || excluded(r) ? null : r.weight * 100) },
      { key: "contribution", type: "num", label: "Contribution", get: (r) => (excluded(r) ? null : r.contribution) },
    ];
  }, [aggregationKind, metric]);
  const cf = useColumnFilters(filterColumns, { persistKey: "basket-metric-inspector" });
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const displayRows = sort.apply(filteredRows, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "value": return row.value;
      case "asOf": return row.asOf;
      case "weight": return row.weight;
      case "contribution": return row.contribution;
      default: return null;
    }
  });

  useEffect(() => {
    if (!open || !basket) return;
    let cancelled = false;

    setLoading(true);
    setError(null);
    setRows([]);
    setSnapshotDate(null);

    (async () => {
      try {
        const tickers = basket.tickers;
        if (tickers.length === 0) {
          if (!cancelled) {
            setRows([]);
            setLoading(false);
          }
          return;
        }

        const fetcher: MetricFetcher = (ticker, m) => fetchMetricSeries(ticker, m);

        const [metricSeriesEntries, closeSeriesEntries] = await Promise.all([
          Promise.all(
            tickers.map(async (ticker): Promise<[string, MetricSeriesPoint[]]> => {
              try {
                return [ticker, await fetcher(ticker, metric)];
              } catch {
                return [ticker, []];
              }
            }),
          ),
          Promise.all(
            tickers.map(async (ticker): Promise<[string, MetricSeriesPoint[]]> => {
              try {
                return [ticker, await fetcher(ticker, "close")];
              } catch {
                return [ticker, []];
              }
            }),
          ),
        ]);

        const closeSeriesByTicker: Record<string, MetricSeriesPoint[]> = {};
        const dateSet = new Set<string>();
        for (const [ticker, series] of closeSeriesEntries) {
          closeSeriesByTicker[ticker] = series;
          for (const point of series) dateSet.add(point.time);
        }

        const sortedDates = Array.from(dateSet).sort();
        const latestDate =
          sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null;
        const requestedAsOf =
          asOfInput && asOfInput.trim().length === 10 ? asOfInput.trim() : null;

        // Resolve the effective snapshot date: latest entry ≤ the requested as-of date.
        let effectiveDate = latestDate;
        if (requestedAsOf) {
          let lo = 0;
          let hi = sortedDates.length - 1;
          let found = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (sortedDates[mid] <= requestedAsOf) {
              found = mid;
              lo = mid + 1;
            } else {
              hi = mid - 1;
            }
          }
          effectiveDate = found >= 0 ? sortedDates[found] : (sortedDates[0] ?? null);
        }

        // Trim close series to the snapshot date so weight schemes see the as-of state.
        const trimmedCloseByTicker: Record<string, MetricSeriesPoint[]> = {};
        for (const ticker of tickers) {
          const series = closeSeriesByTicker[ticker] || [];
          if (effectiveDate) {
            const trimmed: MetricSeriesPoint[] = [];
            for (const point of series) {
              if (point.time <= effectiveDate) trimmed.push(point);
              else break;
            }
            trimmedCloseByTicker[ticker] = trimmed;
          } else {
            trimmedCloseByTicker[ticker] = series;
          }
        }

        // Resolve each constituent's metric value as of the snapshot date.
        // A print older than the metric's freshness window (shared rule) is
        // stale → NaN (excluded from the aggregate); asOf still shows its date.
        const axis = await getDates().catch(() => [] as string[]);
        const valueByTicker: Record<string, { value: number; asOf: string | null }> =
          {};
        for (const [ticker, series] of metricSeriesEntries) {
          let resolved: { value: number; asOf: string | null } = {
            value: NaN,
            asOf: null,
          };
          for (let i = series.length - 1; i >= 0; i--) {
            if (
              !(effectiveDate && series[i].time > effectiveDate) &&
              Number.isFinite(series[i].value)
            ) {
              const fresh = isFreshTime(metric, series[i].time, axis, effectiveDate ?? undefined);
              resolved = { value: fresh ? series[i].value : NaN, asOf: series[i].time };
              break;
            }
          }
          valueByTicker[ticker] = resolved;
        }

        // Weights: the price index's holdings on the snapshot date (server
        // schedule — caps/prices/vol as of that date, drift since the last
        // rebalance not included); today = the index's current holdings.
        // Falls back to the static scheme when the server can't answer.
        let weights: Record<string, number>;
        const sched = await fetchBasketWeights(
          basket as any,
          effectiveDate && effectiveDate < (latestDate ?? "") ? effectiveDate : undefined,
        );
        const srvW = effectiveDate && effectiveDate < (latestDate ?? "") ? sched?.asOf?.weights : sched?.latest?.weights;
        if (srvW && Object.keys(srvW).length) {
          weights = {};
          for (const ticker of tickers) weights[ticker] = srvW[ticker.toUpperCase()] ?? 0;
        } else {
          weights = (await computeBasketWeights(basket, trimmedCloseByTicker, fetcher)).weights;
        }

        // Per-constituent value / weight / contribution.
        const present = tickers.filter((ticker) => {
          const value = valueByTicker[ticker]?.value;
          return !(
            !Number.isFinite(value) ||
            (aggregationKind === "harmonic" && value <= 0)
          );
        });
        const presentWeightSum = present.reduce(
          (acc, ticker) => acc + (weights[ticker] ?? 0),
          0,
        );

        const computedRows: ConstituentRow[] = tickers.map((ticker) => {
          const resolved = valueByTicker[ticker] ?? { value: NaN, asOf: null };
          const isPresent = present.includes(ticker);
          const rawWeight = weights[ticker] ?? 0;
          const normalizedWeight =
            isPresent && presentWeightSum > 0 ? rawWeight / presentWeightSum : 0;
          let contribution = 0;
          if (isPresent) {
            if (aggregationKind === "sum") {
              contribution = resolved.value;
            } else if (aggregationKind === "harmonic") {
              contribution = normalizedWeight * (1 / resolved.value);
            } else {
              contribution = normalizedWeight * resolved.value;
            }
          }
          return {
            ticker,
            value: resolved.value,
            asOf: resolved.asOf,
            weight: normalizedWeight,
            contribution,
          };
        });

        if (!cancelled) {
          setRows(computedRows);
          setSnapshotDate(effectiveDate);
          setAvailableDates(sortedDates);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, basket, metric, aggregationKind, asOfInput]);

  const aggregate = useMemo(() => {
    const present = rows.filter(
      (row) =>
        (Number.isFinite(row.value) && row.weight > 0) ||
        (aggregationKind === "sum" && Number.isFinite(row.value)),
    );
    const weightSum = present.reduce((acc, row) => acc + row.weight, 0);
    let value: number;
    if (aggregationKind === "sum") {
      value = present.reduce((acc, row) => acc + row.value, 0);
    } else if (aggregationKind === "harmonic") {
      const denom = present.reduce((acc, row) => acc + row.contribution, 0);
      value = denom > 0 ? 1 / denom : NaN;
    } else {
      value = present.reduce((acc, row) => acc + row.contribution, 0);
    }
    return { present, weightSum, aggregate: value };
  }, [rows, aggregationKind]);

  if (!basket) return null;

  const { weighting, rebalance } = getBasketConfig(basket);
  const missingDataCount = rows.filter((row) => !Number.isFinite(row.value)).length;
  const zeroWeightCount = rows.filter(
    (row) => Number.isFinite(row.value) && row.weight === 0,
  ).length;

  let formula: string;
  if (aggregationKind === "sum") {
    formula = "Σ value_i  (plain sum across constituents — no weighting)";
  } else if (aggregationKind === "harmonic") {
    formula =
      "1 / Σ (w_i × 1/value_i)  (cap-weighted harmonic mean — correct for ratio multiples)";
  } else {
    formula = "Σ (w_i × value_i)  (cap-weighted arithmetic mean)";
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="sm:max-w-[820px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2">
            <span className="font-mono text-amber-400">{basket.name}</span>
            <span className="text-muted-foreground text-xs font-normal">
              — basket inspector
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-1 mb-2" role="tablist">
          {(["metric", "weights"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => pickView(v)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
              data-testid={`basket-inspector-tab-${v}`}
            >
              {v === "metric" ? "Metric math" : "Weights"}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          {view === "metric" && (<>
          <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
            Metric
          </span>
          <Select value={metric} onValueChange={setMetric}>
            <SelectTrigger
              className="h-7 w-[200px] text-xs"
              data-testid="basket-math-metric"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {metricGroups.map(({ category, metrics }) => (
                <SelectGroup key={category}>
                  <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">{category}</SelectLabel>
                  {metrics.map((option) => (
                    <SelectItem key={option} value={option} className="text-xs">
                      {option}
                      {isHarmonicMetric(option) && (
                        <span className="ml-2 text-[9px] text-amber-400">harmonic</span>
                      )}
                      {isSumMetric(option) && (
                        <span className="ml-2 text-[9px] text-sky-400">sum</span>
                      )}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          </>)}
          <span className={`text-[10px] font-mono uppercase tracking-wider text-muted-foreground ${view === "metric" ? "ml-2" : ""}`}>
            As of
          </span>
          <DateInput
            value={asOfInput}
            min={availableDates[0]}
            max={availableDates[availableDates.length - 1]}
            onChange={setAsOfInput}
            className="h-7 w-[145px] text-xs"
            buttonClassName="h-7 w-7"
            data-testid="basket-math-asof"
          />
          {asOfInput && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[10px]"
              onClick={() => setAsOfInput("")}
              title="Reset to latest available date"
            >
              latest
            </Button>
          )}
          <div className="text-[10px] font-mono text-muted-foreground ml-auto">
            {weighting} weights · {rebalance} rebalance
            {snapshotDate && (
              <span>
                {" "}
                · snapshot {snapshotDate}
                {asOfInput && asOfInput !== snapshotDate && (
                  <span className="text-amber-400"> (≤ {asOfInput})</span>
                )}
              </span>
            )}
          </div>
        </div>

        {view === "weights" && (
          <BasketWeightsPanel basket={basket} asOf={asOfInput && asOfInput.trim().length === 10 ? asOfInput.trim() : undefined} />
        )}

        {view === "metric" && (<>
        <div className="text-[11px] bg-muted/40 border border-border rounded p-2 mb-3 leading-relaxed">
          <span className="font-mono uppercase tracking-wider text-[9px] text-muted-foreground">
            Aggregation
          </span>
          <span className="ml-2 font-mono text-amber-400 text-[11px]">
            {aggregationKind}
          </span>
          <div className="font-mono text-[10px] text-foreground mt-1">{formula}</div>
        </div>

        {loading && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-6 justify-center">
            <Loader2 className="w-3 h-3 animate-spin" />
            Computing…
          </div>
        )}

        {error && (
          <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded p-2">
            {error}
          </div>
        )}

        {!loading && !error && rows.length > 0 && (
          <>
            <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="mb-1" />
            <div className="overflow-x-auto border border-border rounded">
              <table className="w-full text-[11px] font-mono">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="text-left px-2 py-1"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={rows} />} /></th>
                    <th className="text-right px-2 py-1"><SortHeader label="Value" columnKey="value" sort={sort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="value" rows={rows} />} /></th>
                    <th className="text-right px-2 py-1"><SortHeader label="As of" columnKey="asOf" sort={sort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="asOf" rows={rows} />} /></th>
                    <th className="text-right px-2 py-1"><SortHeader label="Weight" columnKey="weight" sort={sort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="weight" rows={rows} />} /></th>
                    <th className="text-right px-2 py-1">
                      <SortHeader
                        label={
                          aggregationKind === "sum"
                            ? "Adds"
                            : aggregationKind === "harmonic"
                              ? "w·(1/value)"
                              : "w·value"
                        }
                        columnKey="contribution"
                        sort={sort}
                        align="right"
                        filter={<ColumnFilterButton cf={cf} columnKey="contribution" rows={rows} />}
                      />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {displayRows.length === 0 && (
                    <tr><td colSpan={5} className="px-2 py-2 text-muted-foreground" data-testid="basket-metric-inspector-cf-empty">No rows match the column filters.</td></tr>
                  )}
                  {displayRows.map((row) => {
                    const noData = !Number.isFinite(row.value);
                    const zeroWeight =
                      !noData && row.weight === 0 && aggregationKind !== "sum";
                    const excluded = noData || zeroWeight;
                    return (
                      <tr
                        key={row.ticker}
                        className={`border-t border-border/50 ${excluded ? "opacity-40" : ""}`}
                        title={
                          noData
                            ? "No metric data"
                            : zeroWeight
                              ? "Zero/missing weight on this date — excluded"
                              : undefined
                        }
                      >
                        <td className="px-2 py-1 text-amber-300">{row.ticker}</td>
                        <td className="px-2 py-1 text-right tabular-nums">
                          {noData ? "—" : formatMetricValue(row.value, metric) || "—"}
                          {!noData && row.asOf && <PeriodChip period={periodLabelFor(fundPeriods, metric, row.asOf)} className="ml-1" testId={`bmi-period-${row.ticker}`} />}
                        </td>
                        <td className="px-2 py-1 text-right text-muted-foreground text-[10px]">
                          {row.asOf ?? "—"}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums">
                          {aggregationKind === "sum" || excluded
                            ? "—"
                            : formatPercent(row.weight)}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums text-foreground">
                          {excluded ? "—" : formatNumber(row.contribution, 6)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-muted/60 border-t-2 border-border">
                  <tr>
                    <td
                      className="px-2 py-1 font-medium text-muted-foreground"
                      colSpan={3}
                    >
                      {aggregationKind === "sum"
                        ? `Sum across ${aggregate.present.length} constituent(s)`
                        : `Σ over ${aggregate.present.length} present constituent(s)`}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {aggregationKind === "sum"
                        ? "—"
                        : formatPercent(aggregate.weightSum)}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {aggregationKind === "sum"
                        ? formatNumber(aggregate.aggregate)
                        : formatNumber(
                            aggregationKind === "harmonic"
                              ? aggregate.present.reduce(
                                  (acc, row) => acc + row.contribution,
                                  0,
                                )
                              : aggregate.aggregate,
                            6,
                          )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="mt-3 p-2 rounded bg-muted/40 border border-border">
              <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground mb-1">
                Aggregate
              </div>
              {aggregationKind === "sum" && (
                <div className="font-mono text-xs">
                  <span className="text-muted-foreground">sum =</span>{" "}
                  <span className="text-foreground">
                    {formatMetricValue(aggregate.aggregate, metric) || "—"}
                  </span>
                </div>
              )}
              {aggregationKind === "harmonic" && (
                <div className="font-mono text-xs">
                  <span className="text-muted-foreground">denom Σ w·(1/value) =</span>{" "}
                  {formatNumber(
                    aggregate.present.reduce((acc, row) => acc + row.contribution, 0),
                    6,
                  )}
                  <span className="text-muted-foreground mx-1">→</span>
                  <span className="text-muted-foreground">
                    aggregate = 1 / denom =
                  </span>{" "}
                  <span className="text-amber-400 font-medium">
                    {formatMetricValue(aggregate.aggregate, metric) || "—"}
                  </span>
                </div>
              )}
              {aggregationKind === "arithmetic" && (
                <div className="font-mono text-xs">
                  <span className="text-muted-foreground">Σ w·value =</span>{" "}
                  <span className="text-amber-400 font-medium">
                    {formatMetricValue(aggregate.aggregate, metric) || "—"}
                  </span>
                </div>
              )}
            </div>

            {(missingDataCount > 0 || zeroWeightCount > 0) && (
              <div className="mt-2 text-[10px] font-mono text-muted-foreground space-y-0.5">
                {missingDataCount > 0 && (
                  <div>
                    <span className="text-amber-400">{missingDataCount}</span>
                    {" constituent(s) missing data for this metric — excluded."}
                  </div>
                )}
                {zeroWeightCount > 0 && (
                  <div>
                    <span className="text-amber-400">{zeroWeightCount}</span>
                    {" constituent(s) had zero weight on the snapshot date — excluded."}
                  </div>
                )}
              </div>
            )}

            <div className="mt-2 text-[10px] font-mono text-muted-foreground leading-relaxed">
              Snapshot logic: per-constituent values are resolved to the latest entry
              ≤ the chosen as-of date, and weights are the ones the basket set at its
              last reset on or before that date (see the Weights tab for what each
              weight was set from and how it has drifted). The aggregation formula
              matches the rest of the app exactly.
            </div>
          </>
        )}

        {!loading && !error && rows.length === 0 && basket.tickers.length > 0 && (
          <div className="text-xs text-muted-foreground py-4 text-center">
            No data returned for this metric.
          </div>
        )}

        {!loading && !error && basket.tickers.length === 0 && (
          <div className="text-xs text-muted-foreground py-4 text-center">
            Basket has no constituents.
          </div>
        )}
        </>)}
      </DialogContent>
    </Dialog>
  );
}

export default BasketMetricInspector;
