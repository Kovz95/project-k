import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { usePersistedSort } from "@/lib/useTableSort";
import { useState, useMemo, useRef, useEffect } from "react";
import { ChevronUp, ChevronDown, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlottedSeries, PaneInfo } from "@/pages/Dashboard";
import { downsampleSeries } from "@/lib/chartFrequency";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { canonicalMetric, formatMetricDisplay } from "@/lib/dataService";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";

// Pseudo-tickers whose series are derived (correlations, ratios, spreads,
// attribution, macro…) — never in a workbook metric's own units.
const SYNTHETIC_TICKERS = new Set(["CORR", "RATIO", "ZSCORE", "SPREAD", "PAIRS", "FORMULA", "ATTR", "RELVAL", "MACRO", "ALL"]);

/** The workbook metric a plotted series' values are expressed in (display
 *  units — getMetricSeries already applied the ×100 multiplier), or null for
 *  synthetic/pair/formula/pairs/uploaded-sheet series, which keep plain
 *  2-dp formatting. BASKET: series count as in-units (their fundamentals are
 *  weighted averages in the metric's own display units); pair tickers
 *  ("AKR/BXP" — a ratio/spread of two legs) don't. Callers must also skip
 *  pane transforms (z/%ile…). */
export function seriesUnitMetric(s: { ticker: string; metric: string }): string | null {
  if (!s.metric || !s.ticker) return null;
  if (SYNTHETIC_TICKERS.has(s.ticker) || s.ticker.startsWith("__") || s.ticker.includes("/")) return null;
  if (/^(formula|pairs|xl):/.test(s.metric)) return null;
  return canonicalMetric(s.metric);
}

/** Cell/readout text for a plotted value: shared metric formatter when the
 *  series is in a metric's units, else the legacy 2-dp. */
export function formatSeriesValue(v: number, unitMetric: string | null): string {
  return unitMetric ? formatMetricDisplay(v, unitMetric) : v.toFixed(2);
}

interface DataTableProps {
  plottedSeries: PlottedSeries[];
  crosshairTime?: string | null;
  /** Chart bar frequency — weekly/monthly collapse the table to period-end
   *  rows matching the displayed bars (hourly keeps daily rows, known gap). */
  frequency?: string;
  /** Pane info so per-pane C/W/M chips are honored per series. */
  panes?: PaneInfo[];
  /** Column-filter persistence key (sessionStorage) — override when several
   *  DataTables can be visible at once. */
  persistKey?: string;
}

type DataRow = { date: string; values: (number | null)[] };
const ROW_CAP = 2000;

const FREQ_RANK: Record<string, number> = { daily: 0, weekly: 1, monthly: 2 };

export default function DataTable({ plottedSeries, crosshairTime, frequency, panes, persistKey = "charts-data-table" }: DataTableProps) {
  const [isOpen, setIsOpen] = useState(true);
  useExpandedSync(`${persistKey}:open`, isOpen, setIsOpen);
  const [sortAsc, setSortAsc] = usePersistedSort(`${persistKey}:sortAsc`, false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const highlightRowRef = useRef<HTMLTableRowElement>(null);

  // Memoized: tableData below depends on it, and this table re-renders on every
  // crosshair date change — a fresh array rebuilt the whole date table per hover.
  const visibleSeries = useMemo(() => plottedSeries.filter((s) => s.visible), [plottedSeries]);
  const unitMetrics = useMemo(() => visibleSeries.map(seriesUnitMetric), [visibleSeries]);
  // Parsed fundamentals: "2Q26" chip on each print row.
  const fundPeriods = useFundamentalPeriods();

  // Rows follow the DISPLAYED bars: chart weekly/monthly collapses every
  // series; a coarser per-series or per-pane freq collapses that column.
  const chartF = frequency === "weekly" || frequency === "monthly" ? frequency : "daily";
  const effDataFor = (s: PlottedSeries): { time: string; value: number }[] => {
    // "daily" on the series = the chart's bars even under a coarser pane chip.
    const paneF = s.freq === "daily" ? undefined : panes?.find((p) => p.id === s.paneIndex)?.freq;
    const cand = [s.freq, paneF, chartF === "daily" ? undefined : chartF].filter(
      (f): f is "weekly" | "monthly" => f === "weekly" || f === "monthly"
    );
    const eff = cand.sort((a, b) => FREQ_RANK[b] - FREQ_RANK[a])[0];
    return eff && FREQ_RANK[eff] > 0 ? (downsampleSeries(s.data as any, eff) as any) : s.data;
  };

  // Build unified date table
  const tableData = useMemo(() => {
    if (visibleSeries.length === 0) return [];
    const effData = visibleSeries.map(effDataFor);

    // Collect all unique dates
    const dateSet = new Set<string>();
    for (const d of effData.flat()) dateSet.add(d.time);
    const allDates = Array.from(dateSet).sort();
    if (!sortAsc) allDates.reverse();

    // Build lookup maps
    const maps = effData.map((data) => {
      const m = new Map<string, number>();
      for (const d of data) m.set(d.time, d.value);
      return m;
    });

    return allDates.map((date): DataRow => ({
      date,
      values: maps.map((m) => m.get(date) ?? null),
    }));
  }, [visibleSeries, sortAsc, frequency, panes]);

  // Column filters: Date + one numeric column per visible series (keyed by
  // series id, filtered on the raw value behind the formatted cell).
  const seriesSig = visibleSeries.map((s) => `${s.id}|${s.label}`).join("~");
  const filterColumns = useMemo<FilterColumn<DataRow>[]>(
    () => [
      { key: "date", type: "date", label: "Date", get: (r) => r.date },
      ...visibleSeries.map((s, i): FilterColumn<DataRow> => ({ key: `s:${s.id}`, type: "num", label: s.label, get: (r) => r.values[i] })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seriesSig],
  );
  const cf = useColumnFilters(filterColumns, { persistKey });
  const filteredAll = useMemo(() => cf.apply(tableData), [cf.apply, tableData]);
  const shownRows = useMemo(() => filteredAll.slice(0, ROW_CAP), [filteredAll]);

  // Auto-scroll to the crosshair row when it changes
  useEffect(() => {
    if (!crosshairTime || !isOpen || !scrollRef.current || !highlightRowRef.current) return;
    highlightRowRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [crosshairTime, isOpen]);

  const exportCSV = () => {
    if (shownRows.length === 0) return;
    const header = ["Date", ...visibleSeries.map((s) => s.label)].join(",");
    const rows = shownRows.map(
      (row) =>
        [row.date, ...row.values.map((v) => (v !== null ? v.toString() : ""))].join(",")
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reit_data.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (visibleSeries.length === 0) return null;

  return (
    <div className="border-t border-border bg-card/30 flex-shrink-0">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-1 border-b border-border">
        <button
          className="flex items-center gap-2 text-xs font-medium"
          onClick={() => setIsOpen(!isOpen)}
          data-testid="toggle-table"
        >
          {isOpen ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronUp className="w-3 h-3" />
          )}
          Data Table
          <span className="text-muted-foreground text-[10px]">
            {shownRows.length} dates · {visibleSeries.length} series
          </span>
        </button>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => setSortAsc(!sortAsc)}
          >
            Sort: {sortAsc ? "Oldest" : "Newest"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={exportCSV}
            data-testid="export-csv"
          >
            <Download className="w-3 h-3 mr-1" />
            CSV
          </Button>
        </div>
      </div>

      {isOpen && cf.active.length > 0 && (
        <ColumnFilterBar cf={cf} shown={filteredAll.length} total={tableData.length} className="px-3 py-1 border-b border-border" />
      )}
      {isOpen && (
        <div ref={scrollRef} className="max-h-[200px] overflow-auto">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
              <tr>
                <th className="text-left px-2 py-1 font-medium text-muted-foreground border-b border-border">
                  <span className="inline-flex items-center gap-1">
                    Date
                    <ColumnFilterButton cf={cf} columnKey="date" rows={tableData} />
                  </span>
                </th>
                {visibleSeries.map((s) => (
                  <th
                    key={s.id}
                    className="text-right px-2 py-1 font-medium border-b border-border"
                  >
                    <span
                      className="inline-block w-2 h-2 rounded-sm mr-1"
                      style={{ backgroundColor: s.color }}
                    />
                    {s.label}
                    <ColumnFilterButton cf={cf} columnKey={`s:${s.id}`} rows={tableData} className="ml-1" />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shownRows.length === 0 && tableData.length > 0 && (
                <tr>
                  <td colSpan={visibleSeries.length + 1} className="px-2 py-2 text-center text-muted-foreground">
                    No rows match the column filters.
                  </td>
                </tr>
              )}
              {shownRows.map((row) => {
                const isHighlighted = crosshairTime === row.date;
                return (
                  <tr
                    key={row.date}
                    ref={isHighlighted ? highlightRowRef : undefined}
                    className={
                      isHighlighted
                        ? "bg-primary/20 ring-1 ring-primary/40"
                        : "hover:bg-accent/20"
                    }
                  >
                    <td className={`px-2 py-0.5 font-mono ${isHighlighted ? "text-primary font-semibold" : "text-muted-foreground"}`}>
                      {row.date}
                    </td>
                    {row.values.map((val, i) => (
                      <td
                        key={i}
                        className={`text-right px-2 py-0.5 font-mono tabular-nums ${isHighlighted ? "font-semibold" : ""}`}
                      >
                        {val !== null && typeof val === "number" ? formatSeriesValue(val, unitMetrics[i]) || "—" : "—"}
                        {/* parsed fundamental print rows: the period that print belongs to */}
                        {val !== null && typeof val === "number" && visibleSeries[i] && (
                          <PeriodChip period={periodLabelFor(fundPeriods, visibleSeries[i].metric, row.date)} className="ml-1" />
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
