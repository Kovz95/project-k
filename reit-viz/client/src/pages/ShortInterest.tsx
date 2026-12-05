// Reconstructed from recovered-bundle/ShortInterest-CduJ1tqP.js on 2026-06-11

import { useState, useMemo, useCallback } from "react";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { useLocation } from "wouter";
import { useUniverse } from "@/lib/universeContext";
import SIBacktestModal from "@/components/SIBacktestModal";
import { emptyClassFilters, serializeClassFilters, deserializeClassFilters } from "@/lib/dataService";
import { usePageState } from "@/lib/pageState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useQuery } from "@tanstack/react-query";
import { applyClassFilters } from "@/lib/classificationFilters";
import { ClassificationFilters } from "@/lib/classificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { getTickers, getDates, getMetricSeries, getMetricSeriesForTickers } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { getLatestMetricForAllTickers, formatMetricDisplay, metricDecimals } from "@/lib/dataService";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import { SI_METRIC, SI_COLUMNS, siNum, fetchSiLatest, siMetricsFor, finraCoverage, fetchSiHistory, buildSiRows, SI_SOURCES, isSiSource, siLevelMetric, type SIRow, type SiSource } from "@/lib/shortInterestEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApply } from "@/lib/alerts";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted } from "@/components/Hinted";
import { siHead } from "@/lib/ratingsSiColumns";
import { Button } from "@/components/ui/button";
import {
  TrendingDown,
  TrendingUp,
  Minus,
  ChevronUp,
  ChevronDown,
  Download,
  ArrowUpDown,
  FlaskConical,
} from "lucide-react";

// SI levels are stored in percent points (multiplier 1), so stored == display units.

interface SICell {
  value: number | null;
  format: "pct" | "pp";
}

function SIValue({ value, format }: { value: number | null; format: "pct" | "pp" }) {
  if (value == null)
    return <span className="text-muted-foreground dark:text-muted-foreground/85">-</span>;
  const colorClass =
    format === "pp"
      ? value > 0.1
        ? "text-red-400"
        : value < -0.1
        ? "text-emerald-400"
        : "text-foreground"
      : "text-foreground";
  // "pct" = an SI level (shared metric formatter); "pp" = an SI difference,
  // kept signed + "pp" but at the metric's own decimals.
  if (format === "pct")
    return <span className={`font-mono text-xs tabular-nums ${colorClass}`}>{formatMetricDisplay(value, SI_METRIC)}</span>;
  const prefix = value > 0 ? "+" : "";
  return (
    <span className={`font-mono text-xs tabular-nums ${colorClass}`}>
      {prefix}
      {value.toFixed(metricDecimals(SI_METRIC))}
      pp
    </span>
  );
}

/** `fill` stretches the line to the cell's width (table view). */
function Sparkline({ data, width = 80, height = 22, fill = false }: { data: number[]; width?: number; height?: number; fill?: boolean }) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const range = Math.max(...data) - min || 1;
  const points = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 4) - 2;
      return `${x},${y}`;
    })
    .join(" ");
  const last = data[data.length - 1];
  const first = data[0];
  const stroke =
    last > first + 0.1 ? "#ef4444" : last < first - 0.1 ? "#22c55e" : "#94a3b8";
  return (
    <svg
      width={fill ? "100%" : width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={fill ? "block" : "inline-block"}
    >
      <polyline points={points} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function SIBar({ value, max }: { value: number | null; max: number }) {
  if (value === null || max === 0) return null;
  const pct = Math.min(100, (value / max) * 100);
  const barClass =
    pct > 66 ? "bg-red-500/60" : pct > 33 ? "bg-amber-500/50" : "bg-emerald-500/40";
  return (
    <div className="flex items-center gap-1.5 min-w-[100px]">
      <div className="flex-1 h-2 bg-muted rounded overflow-hidden">
        <div className={`h-full rounded ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-xs tabular-nums text-foreground w-12 text-right">
        {formatMetricDisplay(value, SI_METRIC)}
      </span>
    </div>
  );
}

/** SI percentile vs own trailing history — extremes colored. */
function PctileCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground dark:text-muted-foreground/85">-</span>;
  const colorClass = value >= 90 ? "text-red-400" : value >= 70 ? "text-amber-400" : value <= 10 ? "text-emerald-400" : "text-foreground";
  return <span className={`font-mono text-xs tabular-nums ${colorClass}`}>{value.toFixed(0)}</span>;
}

function ZCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground dark:text-muted-foreground/85">-</span>;
  const colorClass = value >= 2 ? "text-red-400" : value <= -2 ? "text-emerald-400" : Math.abs(value) >= 1 ? "text-amber-400 dark:text-amber-400/90" : "text-foreground";
  return <span className={`font-mono text-xs tabular-nums ${colorClass}`}>{value >= 0 ? "+" : ""}{value.toFixed(1)}</span>;
}

function DeltaIcon({ value }: { value: number | null }) {
  if (value === null) return <Minus className="w-3 h-3 text-muted-foreground" />;
  if (value > 0.1) return <TrendingUp className="w-3 h-3 text-red-400" />;
  if (value < -0.1) return <TrendingDown className="w-3 h-3 text-emerald-400" />;
  return <Minus className="w-3 h-3 text-muted-foreground dark:text-muted-foreground/85" />;
}


type SortKey = keyof SIRow;


export default function ShortInterest() {
  const { universeTickers } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:short-interest");
  const [, navigate] = useLocation();
  const [viewMode, setViewMode] = useState<"table" | "movers">("table");
  const [backtestRow, setBacktestRow] = useState<{ ticker: string; name: string } | null>(null);
  // Workbook (default, unchanged) or FINRA consolidated short interest.
  const [source, setSource] = useState<SiSource>("workbook");
  const isFinra = source === "finra";

  // Row click → Charts research view (layout parked, Restore + Back): price +
  // Short Interest% with its rolling median / p10 / p90 bands, then its
  // percentile / z-score / reward:risk (the re-rate read).
  const openOnCharts = useCallback((ticker: string) => {
    sendRerateToCharts(ticker, siLevelMetric(source), 756, source === "finra" ? "Short Interest (FINRA)" : "Short Interest");
  }, [source]);
  const [classFilters, setClassFilters] = useState(() => emptyClassFilters());
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<string>("siPct");
  const [sortAsc, setSortAsc] = useState(false);
  const cf = useColumnFilters(SI_COLUMNS, { persistKey: "short-interest" });

  const getState = useCallback(
    () => ({
      viewMode,
      filters: serializeClassFilters(classFilters),
      manualTickers: [...manualTickers],
      sortKey,
      sortAsc,
      colFilters: cf.filters,
      source,
    }),
    [viewMode, classFilters, manualTickers, sortKey, sortAsc, cf.filters, source]
  );

  const restoreState = useCallback((saved: any) => {
    if (saved.viewMode !== undefined) setViewMode(saved.viewMode);
    if (saved.filters !== undefined) setClassFilters(deserializeClassFilters(saved.filters));
    if (saved.manualTickers !== undefined) setManualTickers(new Set(saved.manualTickers));
    if (saved.sortKey !== undefined) setSortKey(saved.sortKey);
    if (saved.sortAsc !== undefined) setSortAsc(saved.sortAsc);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    setSource(isSiSource(saved.source) ? saved.source : "workbook"); // saves from before the switch = workbook
  }, [cf.setAll]);

  usePageState("shortInterest", getState, restoreState);

  const { data: siTickers } = useQuery({
    queryKey: ["/si-tickers"],
    queryFn: getTickers,
  });

  // Both sources' latest values in one request (one server scan), so the
  // Workbook / FINRA switch needs no new one (docs/finra-si-check-plan.md).
  const { data: siLatest, isError: siLatestFailed } = useQuery({
    queryKey: ["/si-latest"],
    queryFn: fetchSiLatest,
  });
  const siMetrics = useMemo(() => (siLatest ? siMetricsFor(siLatest, source) : undefined), [siLatest, source]);

  // One fetch per ticker feeds BOTH the 1Y sparkline and the own-history
  // context stats (trailing-3Y percentile + z-score of the latest reading).
  const { data: siHistory, isFetching: siHistoryLoading } = useQuery({
    queryKey: ["/si-sparklines", source],
    queryFn: ({ signal }) => (siTickers ? fetchSiHistory(siTickers as any[], signal, source) : Promise.resolve({})),
    enabled: !!siTickers,
  });

  // The FINRA feed's own status, for the coverage line (latest settlement, last run).
  const { data: finraStatus } = useQuery({
    queryKey: ["/api/finra-si"],
    queryFn: async () => {
      const { apiRequest } = await import("@/lib/queryClient");
      const r = await apiRequest("GET", "/api/finra-si");
      return r.ok ? ((await r.json()) as { latestSettlement?: string; lastRun?: { ok: boolean; message: string } | null }) : null;
    },
    enabled: isFinra,
    staleTime: 10 * 60_000,
  });

  // Hidden (excluded) names aren't peers in the "vs Sub" medians.
  const excludedWorkbook = useExcludedTickers("workbook");
  const allRows: SIRow[] = useMemo(() => (siTickers && siMetrics ? buildSiRows(siTickers as any[], siMetrics, siHistory, excludedWorkbook) : []), [siTickers, siMetrics, siHistory, excludedWorkbook]);

  // FINRA coverage over the page's roster (not the filters): names reported, and any whose % is missing.
  const finraCov = useMemo(() => (isFinra && siMetrics && siTickers ? finraCoverage(siMetrics, (siTickers as any[]).map((t) => t.ticker)) : null), [isFinra, siMetrics, siTickers]);
  const finraStale = !!finraStatus?.latestSettlement && Date.now() - Date.parse(finraStatus.latestSettlement) > 35 * 86400_000;

  const geo = useGeoFilter(allRows, "si-geo");

  // ── Named-workspace save/restore (legacy key "shortInterest"; field names match
  // the session usePageState snapshot above so old workspaces still apply). ──
  const serializeShortInterest = useCallback(() => ({
    ...getState(),
    search,
    geoNations: [...geo.state.nations],
    geoExchanges: [...geo.state.exchanges],
    basketId: basketScope.basketId,
  }), [getState, search, geo.state.nations, geo.state.exchanges, basketScope.basketId]);
  const { setNations: setSiGeoNations, setExchanges: setSiGeoExchanges } = geo;
  const { setBasketId: setSiBasketId } = basketScope;
  const restoreShortInterest = useCallback((saved: any) => {
    if (!saved) return;
    if (saved.viewMode === "table" || saved.viewMode === "movers") setViewMode(saved.viewMode);
    if (saved.filters !== undefined) setClassFilters(deserializeClassFilters(saved.filters));
    if (Array.isArray(saved.manualTickers)) setManualTickers(new Set(saved.manualTickers));
    if (typeof saved.sortKey === "string") setSortKey(saved.sortKey);
    if (typeof saved.sortAsc === "boolean") setSortAsc(saved.sortAsc);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (typeof saved.search === "string") setSearch(saved.search);
    if (Array.isArray(saved.geoNations)) setSiGeoNations(new Set(saved.geoNations));
    if (Array.isArray(saved.geoExchanges)) setSiGeoExchanges(new Set(saved.geoExchanges));
    if (typeof saved.basketId === "string") setSiBasketId(saved.basketId);
    setSource(isSiSource(saved.source) ? saved.source : "workbook"); // workspaces / alerts from before the switch = workbook
  }, [cf.setAll, setSiGeoNations, setSiGeoExchanges, setSiBasketId]);
  useWorkspaceTab("shortInterest", serializeShortInterest, restoreShortInterest);
  useAlertApply("page:short-interest", restoreShortInterest);

  // Page-level filters (universe, basket, classification, geo) → baseRows;
  // column filters (table view only) on top → filteredRows (sorted).
  const baseRows = useMemo(() => {
    let rows = allRows;
    if (universeTickers && universeTickers.size > 0) {
      rows = rows.filter((r) => universeTickers.has(r.ticker));
    }
    if (basketScope.members) {
      rows = rows.filter((r) => basketScope.inScope(r.ticker));
    }
    rows = applyClassFilters(rows as any[], classFilters, search, manualTickers) as unknown as SIRow[];
    rows = geo.filterByGeo(rows);
    return rows;
  }, [allRows, classFilters, universeTickers, basketScope.members, search, manualTickers, geo.filterByGeo]);

  const filteredRows = useMemo(() => {
    const rows = [...(viewMode === "table" ? cf.apply(baseRows) : baseRows)].sort((a, b) => {
      const av = (a as any)[sortKey];
      const bv = (b as any)[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "string" && typeof bv === "string")
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      return sortAsc ? av - bv : bv - av;
    });
    return rows;
  }, [baseRows, viewMode, cf.apply, sortKey, sortAsc]);

  const maxSI = useMemo(
    () => Math.max(...filteredRows.map((r) => r.siPct ?? 0), 1),
    [filteredRows]
  );

  const topIncreasers = useMemo(
    () =>
      [...filteredRows]
        .filter((r) => r.delta1M !== null)
        .sort((a, b) => (b.delta1M ?? 0) - (a.delta1M ?? 0))
        .slice(0, 10),
    [filteredRows]
  );

  const topDecreasers = useMemo(
    () =>
      [...filteredRows]
        .filter((r) => r.delta1M !== null)
        .sort((a, b) => (a.delta1M ?? 0) - (b.delta1M ?? 0))
        .slice(0, 10),
    [filteredRows]
  );

  const handleSort = useCallback(
    (key: string) => {
      if (sortKey === key) {
        setSortAsc((v) => !v);
      } else {
        setSortKey(key);
        setSortAsc(false);
      }
    },
    [sortKey]
  );

  const SortIcon = ({ col }: { col: string }) =>
    sortKey !== col ? (
      <ArrowUpDown className="w-3 h-3 ml-0.5 opacity-30" />
    ) : sortAsc ? (
      <ChevronUp className="w-3 h-3 ml-0.5 text-primary" />
    ) : (
      <ChevronDown className="w-3 h-3 ml-0.5 text-primary" />
    );

  // Sortable header cell: text + hover definition from lib/ratingsSiColumns (plan §D12).
  const siTh = (col: string, align: "left" | "right") => {
    const h = siHead(col);
    return (
      <th className={`${align === "right" ? "text-right" : "text-left"} px-2 py-1.5 align-bottom`} data-col={col}>
        <button
          className={`inline-flex items-end ${align === "right" ? "justify-end text-right" : "text-left"} text-muted-foreground font-medium hover:text-foreground`}
          onClick={() => handleSort(col)}
        >
          <Hinted id={h.hintId} hint={h.hint} span><span className="leading-tight">{h.label}</span></Hinted> <SortIcon col={col} />
        </button>
        <ColumnFilterButton cf={cf} columnKey={col} rows={baseRows} className="ml-0.5" />
      </th>
    );
  };

  const handleExportCsv = useCallback(() => {
    // Workbook CSV is unchanged; the FINRA one appends days to cover + shares short.
    const headers = ["Ticker", "Name", "SI%", "%ile 3Y", "z 3Y", "vs Sub-industry (pp)", "Δ Last Report (pp)", "Δ 2 Reports ~1M (pp)", "Δ 6 Reports ~3M (pp)", "Δ 12 Reports ~6M (pp)",
      ...(isFinra ? ["Days to cover", "Shares short"] : [])];
    const rows = filteredRows.map((r) => [
      r.ticker,
      `"${r.name}"`,
      r.siPct?.toFixed(2) ?? "",
      r.pctile3Y?.toFixed(0) ?? "",
      r.z3Y?.toFixed(2) ?? "",
      r.exSub?.toFixed(2) ?? "",
      r.delta1W?.toFixed(2) ?? "",
      r.delta1M?.toFixed(2) ?? "",
      r.delta3M?.toFixed(2) ?? "",
      r.delta6M?.toFixed(2) ?? "",
      ...(isFinra ? [r.dtc?.toFixed(2) ?? "", r.sharesShort?.toFixed(0) ?? ""] : []),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `short_interest_${isFinra ? "finra_" : ""}${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }, [filteredRows, isFinra]);

  const avgSI = useMemo(() => {
    const vals = filteredRows.filter((r) => r.siPct !== null).map((r) => r.siPct!);
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  }, [filteredRows]);

  const highSICount = useMemo(
    () => filteredRows.filter((r) => (r.siPct ?? 0) > 5).length,
    [filteredRows]
  );
  const up1MCount = useMemo(
    () => filteredRows.filter((r) => (r.delta1M ?? 0) > 0.1).length,
    [filteredRows]
  );
  const down1MCount = useMemo(
    () => filteredRows.filter((r) => (r.delta1M ?? 0) < -0.1).length,
    [filteredRows]
  );

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-2 p-2 border-b border-border flex-wrap flex-shrink-0">
        <div className="flex items-center bg-muted rounded p-0.5">
          {(["table", "movers"] as const).map((mode) => (
            <button
              key={mode}
              className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                viewMode === mode
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setViewMode(mode)}
              data-testid={`si-view-${mode}`}
            >
              {mode === "table" ? "Overview" : "Top Movers"}
            </button>
          ))}
        </div>
        <div className="flex items-center bg-muted rounded p-0.5" title="Where the numbers come from: the uploaded workbook's Short Interest% (default), or FINRA's twice-monthly consolidated short interest (adds days to cover and shares short).">
          {(["workbook", "finra"] as const).map((src) => (
            <button
              key={src}
              className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors ${
                source === src ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setSource(src)}
              data-testid={`si-source-${src}`}
            >
              {SI_SOURCES[src].label}
            </button>
          ))}
        </div>
        <BasketScopeSelect scope={basketScope} className="h-6 text-[11px] w-auto min-w-[130px]" />
        <BasketLeftOutNote scope={basketScope} />
        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          totalCount={allRows.length}
          filteredCount={filteredRows.length}
          testIdPrefix="si"
          extraFilters={geo.geoFilterUI}
        />
        <div className="flex items-center gap-2 ml-2 text-[10px]">
          <span className="text-muted-foreground">
            Avg SI:{" "}
            <span className="text-foreground font-medium">{formatMetricDisplay(avgSI, SI_METRIC)}</span>
          </span>
          <span className="text-muted-foreground">
            High (&gt;5%):{" "}
            <span className="text-red-400 font-medium">{highSICount}</span>
          </span>
          <span className="text-muted-foreground">
            1M ▲: <span className="text-red-400 font-medium">{up1MCount}</span>
          </span>
          <span className="text-muted-foreground">
            1M ▼: <span className="text-emerald-400 font-medium">{down1MCount}</span>
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">
            {filteredRows.length} / {allRows.length}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={handleExportCsv}
          >
            <Download className="w-3 h-3 mr-1" /> CSV
          </Button>
        </div>
      </div>

      {viewMode === "table" && (
        <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border">
          <ColumnFilterBar cf={cf} shown={filteredRows.length} total={baseRows.length} className="flex-1 min-w-0" />
          <AlertMeButton
            screenId="short-interest"
            route="/short-interest"
            defaultName={`Short Interest · ${cf.active.map((f) => `${f.label}`).join(", ") || "filters"}`}
            getSpec={() => {
              if (cf.active.length === 0) return { error: "Set at least one column filter (e.g. SI vs own 3Y (%ile) ≥ 80) — the alert reports names that newly pass them." };
              if (baseRows.length === 0) return { error: "Nothing in scope." };
              return {
                spec: { tickers: baseRows.map((r) => r.ticker), colFilters: cf.filters, ...(isFinra ? { source } : {}) },
                summary: `Every night: rebuild the ${isFinra ? "FINRA " : ""}short-interest table for ${baseRows.length} names and report names that newly pass ${cf.active.length === 1 ? "the column filter" : `all ${cf.active.length} column filters`}.`,
              };
            }}
            getConfig={() => serializeShortInterest()}
            presetKey="page:short-interest"
            testIdPrefix="si-alert"
          />
        </div>
      )}
      {!siMetrics && (
        <div className="flex-shrink-0 px-3 py-1.5 text-[11px] text-muted-foreground border-b border-border" data-testid="si-loading">
          {siLatestFailed
            ? "Short interest didn't load: the server didn't answer. Reload the page to try again."
            : "Loading short interest… The first load after a data update reads every name's file on the server, which can take up to half a minute."}
        </div>
      )}
      {siMetrics && siHistoryLoading && !siHistory && (
        <div className="flex-shrink-0 px-3 py-1 text-[11px] text-muted-foreground border-b border-border" data-testid="si-history-loading">
          Loading each name's history for the 3Y %ile, z and trend columns…
        </div>
      )}
      {isFinra && siMetrics && Object.keys(siMetrics.siPct).length === 0 && Object.keys(siMetrics.shares ?? {}).length === 0 && (
        <div className="flex-shrink-0 px-3 py-1.5 text-[11px] text-amber-400 border-b border-border" data-testid="si-finra-empty">
          No FINRA short interest in this data set yet. The server pulls FINRA's reports a few minutes after it starts and every 12 hours; Data → Series Health shows the feed's status.
        </div>
      )}
      {isFinra && finraCov && finraCov.withShares > 0 && (
        <div className={`flex-shrink-0 px-3 py-1 text-[11px] border-b border-border ${finraCov.noPct.length || finraStale ? "text-amber-400" : "text-muted-foreground"}`} data-testid="si-coverage">
          FINRA consolidated short interest: {finraCov.withShares} of {finraCov.names} names
          {finraStatus?.latestSettlement ? ` · latest settlement ${finraStatus.latestSettlement}` : ""}
          {" "}· reported twice a month, shown from about 9 business days after settlement
          {finraStale ? " · no new report for over 35 days: Data → Series Health shows the feed" : ""}
          {finraCov.noPct.length > 0 && ` · % missing for ${finraCov.noPct.length} (no market cap to divide by): ${finraCov.noPct.slice(0, 12).join(", ")}${finraCov.noPct.length > 12 ? " …" : ""}`}
        </div>
      )}
      {viewMode === "table" ? (
        <div className="flex-1 overflow-auto">
          <table
            className="text-xs"
            style={{ tableLayout: "fixed", width: "100%", minWidth: isFinra ? "1300px" : "1156px" }}
          >
            {/* Fill the page: icon/ticker columns stay fixed, the rest share
                the remaining width (proportions match the old 1156px layout). */}
            <colgroup>
              <col style={{ width: "72px" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "7%" }} />
              <col style={{ width: "6.5%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "10.5%" }} />
              <col style={{ width: "24px" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "8%" }} />
              {isFinra && <col style={{ width: "6.5%" }} />}
              {isFinra && <col style={{ width: "8%" }} />}
              <col style={{ width: "40px" }} />
            </colgroup>
            <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
              <tr>
                {siTh("ticker", "left")}
                {siTh("name", "left")}
                {siTh("siPct", "right")}
                {siTh("pctile3Y", "right")}
                {siTh("z3Y", "right")}
                {siTh("exSub", "right")}
                <th className="text-center px-2 py-1.5 align-bottom" data-col="trend">
                  <Hinted id={siHead("trend").hintId} hint={siHead("trend").hint} span><span className="text-muted-foreground font-medium text-[10px] leading-tight">{siHead("trend").label}</span></Hinted>
                </th>
                <th className="text-center px-1 py-1.5 w-5">
                  <span className="text-muted-foreground text-[10px]" />
                </th>
                {siTh("delta1W", "right")}
                {siTh("delta1M", "right")}
                {siTh("delta3M", "right")}
                {siTh("delta6M", "right")}
                {isFinra && siTh("dtc", "right")}
                {isFinra && siTh("sharesShort", "right")}
                <th className="px-1 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr
                  key={row.ticker}
                  className="border-b border-border/20 hover:bg-accent/30 transition-colors cursor-pointer"
                  data-testid={`si-row-${row.ticker}`}
                  onClick={() => openOnCharts(row.ticker)}
                  title="Open on Charts: price + Short Interest"
                >
                  <td className="px-2 py-1 font-mono font-bold text-primary whitespace-nowrap">
                    {row.ticker}
                  </td>
                  <td className="px-2 py-1 text-muted-foreground truncate whitespace-nowrap">
                    {row.name}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap">
                    <SIBar value={row.siPct} max={maxSI} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <PctileCell value={row.pctile3Y} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <ZCell value={row.z3Y} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <SIValue value={row.exSub} format="pp" />
                  </td>
                  <td className="px-2 py-1 text-center whitespace-nowrap">
                    <Sparkline data={row.sparkline} fill />
                  </td>
                  <td className="px-1 py-1 text-center">
                    <DeltaIcon value={row.delta1M} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <SIValue value={row.delta1W} format="pp" />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <SIValue value={row.delta1M} format="pp" />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <SIValue value={row.delta3M} format="pp" />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <SIValue value={row.delta6M} format="pp" />
                  </td>
                  {isFinra && (
                    <td className="px-2 py-1 text-right font-mono text-xs tabular-nums" data-testid={`si-dtc-${row.ticker}`}>
                      {row.dtc == null ? <span className="text-muted-foreground dark:text-muted-foreground/85">-</span> : formatMetricDisplay(row.dtc, "Days to Cover (FINRA)")}
                    </td>
                  )}
                  {isFinra && (
                    <td className="px-2 py-1 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.sharesShort == null ? <span className="text-muted-foreground dark:text-muted-foreground/85">-</span> : formatMetricDisplay(row.sharesShort, "Shares Short (FINRA)")}
                    </td>
                  )}
                  <td className="px-1 py-1 text-center">
                    <button
                      className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/85 hover:text-primary hover:bg-accent"
                      onClick={(e) => { e.stopPropagation(); setBacktestRow({ ticker: row.ticker, name: row.name }); }}
                      title="Backtest: forward returns conditioned on this name's SI state"
                      data-testid={`si-bt-open-${row.ticker}`}
                    >
                      <FlaskConical className="w-3 h-3" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex-1 overflow-auto p-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <h3 className="text-xs font-semibold text-red-400 mb-2 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                Biggest 1M SI Increases (bearish signal)
              </h3>
              <div className="space-y-0.5">
                {topIncreasers.map((row, idx) => (
                  <div
                    key={row.ticker}
                    className="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-accent/30 cursor-pointer"
                    data-testid={`si-mover-up-${row.ticker}`}
                    onClick={() => openOnCharts(row.ticker)}
                    title="Open on Charts: price + Short Interest"
                  >
                    <span className="text-muted-foreground dark:text-muted-foreground/85 font-mono w-5 text-right">
                      {idx + 1}
                    </span>
                    <span className="font-mono font-bold text-primary w-14">{row.ticker}</span>
                    <span className="text-muted-foreground text-xs truncate flex-1">{row.name}</span>
                    <span className="font-mono text-xs text-muted-foreground w-14 text-right">
                      {formatMetricDisplay(row.siPct, SI_METRIC) || "—"}
                    </span>
                    <span className="font-mono text-xs text-red-400 w-16 text-right font-medium">
                      +{row.delta1M?.toFixed(metricDecimals(SI_METRIC))}pp
                    </span>
                    <Sparkline data={row.sparkline} width={60} height={18} />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-emerald-400 mb-2 flex items-center gap-1.5">
                <TrendingDown className="w-3.5 h-3.5" />
                Biggest 1M SI Decreases (bullish signal)
              </h3>
              <div className="space-y-0.5">
                {topDecreasers.map((row, idx) => (
                  <div
                    key={row.ticker}
                    className="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-accent/30 cursor-pointer"
                    data-testid={`si-mover-down-${row.ticker}`}
                    onClick={() => openOnCharts(row.ticker)}
                    title="Open on Charts: price + Short Interest"
                  >
                    <span className="text-muted-foreground dark:text-muted-foreground/85 font-mono w-5 text-right">
                      {idx + 1}
                    </span>
                    <span className="font-mono font-bold text-primary w-14">{row.ticker}</span>
                    <span className="text-muted-foreground text-xs truncate flex-1">{row.name}</span>
                    <span className="font-mono text-xs text-muted-foreground w-14 text-right">
                      {formatMetricDisplay(row.siPct, SI_METRIC) || "—"}
                    </span>
                    <span className="font-mono text-xs text-emerald-400 w-16 text-right font-medium">
                      {row.delta1M?.toFixed(metricDecimals(SI_METRIC))}pp
                    </span>
                    <Sparkline data={row.sparkline} width={60} height={18} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {backtestRow && (
        <SIBacktestModal
          ticker={backtestRow.ticker}
          name={backtestRow.name}
          onClose={() => setBacktestRow(null)}
          metric={siLevelMetric(source)}
        />
      )}
    </div>
  );
}
