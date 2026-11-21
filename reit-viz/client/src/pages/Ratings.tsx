import { getClassTaxonomy, visibleClassKey } from "@/lib/classTaxonomy";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import React, { useState, useMemo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  getMultiMetricForAllTickers,
  getMetricSeries,
  getMetricSeriesForTickers,
  getDates,
  formatMetricDisplay,
  metricDecimals,
  type ClassifiedBase,
  CLASSIFICATION_KEYS,
} from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Download,
  ThumbsUp,
  ThumbsDown,
  Minus,
  LineChart,
  FlaskConical,
  CandlestickChart,
} from "lucide-react";
import RatingsChart from "@/components/RatingsChart";
import RatingsBacktestModal from "@/components/RatingsBacktestModal";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import { RATINGS_METRICS, fetchRatingsRaw, fetchRatingsHistory, buildRatingsRows, ratingsFilterColumns, type RatingsRow } from "@/lib/ratingsEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useAlertApply } from "@/lib/alerts";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted } from "@/components/Hinted";
import { ratingsHead } from "@/lib/ratingsSiColumns";

// ── Types ──


type SortKey =
  | "ticker"
  | "name"
  | "buyPct"
  | "holdPct"
  | "sellPct"
  | "totalCount"
  | "bullPct"
  | "bearPct"
  | "buyD1M"
  | "buyD3M"
  | "anD3M"
  | "pctile2Y"
  | "exSub"
  | "group";
type SortDir = "asc" | "desc";

type GroupByKey = (typeof CLASSIFICATION_KEYS)[number] | "none";

// ── Color helpers ──

function buyColor(pct: number): string {
  // 0% → red, 50% → yellow, 100% → green
  if (pct >= 70) return "bg-emerald-600/70 text-emerald-950 dark:text-white";
  if (pct >= 50) return "bg-emerald-600/40 text-emerald-900 dark:text-emerald-200";
  if (pct >= 30) return "bg-yellow-600/40 text-yellow-900 dark:text-yellow-200";
  return "bg-red-600/40 text-red-900 dark:text-red-200";
}

/** Buy% cell color, PEER-relative when possible: colored by the excess over
 *  the sub-industry median (REIT sub-industries have very different baseline
 *  optimism, so absolute thresholds mislead). Falls back to the absolute
 *  scale when no peer group exists. */
function buyCellClass(buyPct: number | null, exSub: number | null): string {
  if (buyPct == null) return "";
  if (exSub != null) {
    if (exSub >= 15) return "bg-emerald-600/70 text-emerald-950 dark:text-white";
    if (exSub >= 5) return "bg-emerald-600/40 text-emerald-900 dark:text-emerald-200";
    if (exSub <= -15) return "bg-red-600/40 text-red-900 dark:text-red-200";
    if (exSub <= -5) return "bg-yellow-600/40 text-yellow-900 dark:text-yellow-200";
    return "";
  }
  return buyColor(buyPct);
}

function avgOrNull(vals: Array<number | null>): number | null {
  const v = vals.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function sellColor(pct: number): string {
  if (pct >= 20) return "bg-red-600/70 text-red-950 dark:text-white";
  if (pct >= 10) return "bg-red-600/40 text-red-900 dark:text-red-200";
  if (pct >= 5) return "bg-yellow-600/30 text-yellow-200";
  return "bg-emerald-600/30 text-emerald-200";
}

/** Buy% percentile vs own trailing history — extremes colored (100 = most loved it has been). */
function PctileCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground dark:text-muted-foreground/50">—</span>;
  const cls = value >= 90 ? "text-emerald-400" : value >= 70 ? "text-emerald-400 dark:text-emerald-400/70" : value <= 10 ? "text-red-400" : value <= 30 ? "text-red-400 dark:text-red-400/70" : "text-foreground";
  return <span className={`font-mono tabular-nums ${cls}`}>{value.toFixed(0)}</span>;
}

/** Signed pp delta — upgrades green, downgrades red (0.5pp deadband). */
function DeltaCell({ value, dp = 1 }: { value: number | null; dp?: number }) {
  if (value == null) return <span className="text-muted-foreground dark:text-muted-foreground/50">—</span>;
  const cls = value > 0.5 ? "text-emerald-400" : value < -0.5 ? "text-red-400" : "text-muted-foreground";
  return <span className={`font-mono tabular-nums ${cls}`}>{value >= 0 ? "+" : ""}{value.toFixed(dp)}</span>;
}

function BuySparkline({ data, width = 72, height = 18 }: { data: number[]; width?: number; height?: number }) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const range = Math.max(...data) - min || 1;
  const points = data
    .map((v, i) => `${(i / (data.length - 1)) * width},${height - ((v - min) / range) * (height - 4) - 2}`)
    .join(" ");
  const last = data[data.length - 1], first = data[0];
  const stroke = last > first + 0.5 ? "#22c55e" : last < first - 0.5 ? "#ef4444" : "#94a3b8";
  return (
    <svg width={width} height={height} className="inline-block">
      <polyline points={points} fill="none" stroke={stroke} strokeWidth="1.5" />
    </svg>
  );
}

function barSegment(
  pct: number,
  color: string,
  label: string,
  textColor: string
) {
  if (pct <= 0) return null;
  return (
    <div
      className={`${color} flex items-center justify-center text-[10px] font-semibold ${textColor} transition-all`}
      style={{ width: `${pct}%`, minWidth: pct > 5 ? "20px" : "0px" }}
      title={`${label}: ${pct.toFixed(1)}%`}
    >
      {pct >= 8 ? `${Math.round(pct)}%` : ""}
    </div>
  );
}

// ── Main component ──

export default function Ratings() {
  const { activeTickers } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:ratings");

  const [groupBy, setGroupBy] = useState<GroupByKey>("subindustry");
  const [sortKey, setSortKey] = useState<SortKey>("buyPct");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters());
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [backtestRow, setBacktestRow] = useState<{ ticker: string; name: string } | null>(null);
  const [, navigate] = useLocation();

  // Per-column filters (keys = sort keys; "group" follows the active groupBy).
  const filterColumns = useMemo<FilterColumn<RatingsRow>[]>(() => ratingsFilterColumns(groupBy), [groupBy]);
  const cf = useColumnFilters(filterColumns, { persistKey: "ratings" });

  // Row button → Charts with price + Buy Ratings panes via the metric-agnostic
  // rerate hand-off Dashboard drains (same pattern as Short Interest rows).
  const openOnCharts = useCallback((ticker: string) => {
    sendRerateToCharts(ticker, "Buy Ratings", 756, "Ratings");
  }, [navigate]);

  // Workspace persistence
  const serializeRatings = useCallback(() => ({
    groupBy,
    sortKey,
    sortDir,
    classFilters: serializeClassFilters(classFilters),
    search,
    manualTickers: [...manualTickers],
    collapsed: [...collapsed],
    expandedTicker,
    colFilters: cf.filters,
  }), [groupBy, sortKey, sortDir, classFilters, search, manualTickers, collapsed, expandedTicker, cf.filters]);

  const restoreRatings = useCallback((state: any) => {
    // The old default "subsector" is a hidden duplicate under BICS (one
    // REIT-wide group) — restore it as the sub-industry default instead.
    if (state.groupBy !== undefined) setGroupBy(state.groupBy === "subsector" && !getClassTaxonomy().isVisible("subsector") ? "subindustry" : state.groupBy);
    if (state.sortKey !== undefined) setSortKey(state.sortKey);
    if (state.sortDir !== undefined) setSortDir(state.sortDir);
    if (state.classFilters !== undefined) setClassFilters(deserializeClassFilters(state.classFilters));
    if (state.search !== undefined) setSearch(state.search);
    if (state.manualTickers !== undefined) setManualTickers(new Set(state.manualTickers));
    if (state.collapsed !== undefined) setCollapsed(new Set(state.collapsed));
    if (state.expandedTicker !== undefined) setExpandedTicker(state.expandedTicker);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
  }, [cf.setAll]);

  useWorkspaceTab("ratings", serializeRatings, restoreRatings);
  useAlertApply("page:ratings", restoreRatings);

  const updateSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir(key === "ticker" || key === "name" ? "asc" : "desc");
    }
  };

  // ── Fetch data ──
  const { data: rawData, isLoading } = useQuery({
    queryKey: ["ratings-data"],
    queryFn: fetchRatingsRaw,
    staleTime: 5 * 60_000,
  });

  // Per-ticker rating HISTORY: one chunked pass computes the Buy% sparkline,
  // Δ1M/Δ3M momentum, net analyst change, and the trailing-2Y midrank
  // percentile (ties at half weight — ratings are step-held between changes,
  // so counting equals fully would read a flat history as 100th percentile).
  const { data: ratingsHistory } = useQuery({
    queryKey: ["ratings-history"],
    enabled: !!rawData,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => fetchRatingsHistory((rawData ?? []).map((t) => t.ticker), signal),
  });

  const geo = useGeoFilter(rawData ?? [], "ratings-geo");

  // ── Build rows ──
  // Hidden (excluded) names aren't peers in the "vs Sub" medians.
  const excludedWorkbook = useExcludedTickers("workbook");
  const rows: RatingsRow[] = useMemo(() => {
    if (!rawData) return [];
    const activeSet = activeTickers ? new Set(activeTickers) : null;

    const universeFiltered = rawData.filter(
      (t) => (!activeSet || activeSet.has(t.ticker)) && basketScope.inScope(t.ticker)
    );
    const classFiltered = geo.filterByGeo(applyClassFilters(universeFiltered, classFilters, search, manualTickers));
    return buildRatingsRows(rawData, classFiltered, ratingsHistory, excludedWorkbook);
  }, [rawData, ratingsHistory, excludedWorkbook, activeTickers, basketScope.members, classFilters, search, manualTickers, geo.filterByGeo]);

  // Column filters on top of the page-level filters (`rows` = baseRows).
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);

  // ── Sort ──
  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    const dir = sortDir === "asc" ? 1 : -1;
    arr.sort((a, b) => {
      if (sortKey === "ticker") return dir * a.ticker.localeCompare(b.ticker);
      if (sortKey === "name") return dir * a.name.localeCompare(b.name);
      if (sortKey === "group") {
        const ga = groupBy !== "none" ? (a as any)[groupBy] || "" : "";
        const gb = groupBy !== "none" ? (b as any)[groupBy] || "" : "";
        if (ga !== gb) return dir * ga.localeCompare(gb);
        return (b.buyPct ?? 0) - (a.buyPct ?? 0);
      }
      // Nulls sort LAST in both directions (−Infinity would float them to the
      // top of ascending sorts, noticeable now that history columns can be —).
      const va = (a as any)[sortKey];
      const vb = (b as any)[sortKey];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return dir * (va - vb);
    });
    return arr;
  }, [filteredRows, sortKey, sortDir, groupBy]);

  // ── Group ──
  const groups: { label: string; rows: RatingsRow[] }[] = useMemo(() => {
    if (groupBy === "none") return [{ label: "", rows: sortedRows }];

    const map = new Map<string, RatingsRow[]>();
    for (const r of sortedRows) {
      const key = (r as any)[groupBy] || "Other";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }

    // Sort groups by average buyPct descending
    return [...map.entries()]
      .sort(([, a], [, b]) => {
        const avgA =
          a.reduce((s, r) => s + (r.buyPct ?? 0), 0) / a.length;
        const avgB =
          b.reduce((s, r) => s + (r.buyPct ?? 0), 0) / b.length;
        return avgB - avgA;
      })
      .map(([label, rows]) => ({ label, rows }));
  }, [sortedRows, groupBy]);

  // ── Summary stats ──
  const summary = useMemo(() => {
    if (filteredRows.length === 0) return null;
    const avgBuy =
      filteredRows.reduce((s, r) => s + (r.buyPct ?? 0), 0) / filteredRows.length;
    const avgHold =
      filteredRows.reduce((s, r) => s + (r.holdPct ?? 0), 0) / filteredRows.length;
    const avgSell =
      filteredRows.reduce((s, r) => s + (r.sellPct ?? 0), 0) / filteredRows.length;
    return { avgBuy, avgHold, avgSell };
  }, [filteredRows]);

  // Toggle group collapse
  const toggleGroup = (label: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  // ── Export CSV ──
  const exportCsv = () => {
    const header = [
      "Ticker",
      "Name",
      getClassTaxonomy().label(visibleClassKey("subsector")),
      "Industry",
      "Buy",
      "Hold",
      "Sell",
      "Total",
      "Buy%",
      "Hold%",
      "Sell%",
      "Buy% D1M",
      "Buy% D3M",
      "Buy% %ile 2Y",
      "Buy% vs Sub-Industry (pp)",
      "DAnalysts 3M",
      "Bull%",
      "Bear%",
    ].join(",");
    const csvRows = sortedRows.map((r) =>
      [
        r.ticker,
        `"${r.name}"`,
        `"${r.subsector}"`,
        `"${r.industry}"`,
        r.buyCount ?? "",
        r.holdCount ?? "",
        r.sellCount ?? "",
        r.totalCount,
        r.buyPct != null ? r.buyPct.toFixed(1) : "",
        r.holdPct != null ? r.holdPct.toFixed(1) : "",
        r.sellPct != null ? r.sellPct.toFixed(1) : "",
        r.buyD1M != null ? r.buyD1M.toFixed(1) : "",
        r.buyD3M != null ? r.buyD3M.toFixed(1) : "",
        r.pctile2Y != null ? r.pctile2Y.toFixed(0) : "",
        r.exSub != null ? r.exSub.toFixed(1) : "",
        r.anD3M != null ? r.anD3M.toFixed(0) : "",
        r.bullPct != null ? r.bullPct.toFixed(metricDecimals("Bull%")) : "",
        r.bearPct != null ? r.bearPct.toFixed(metricDecimals("Bear%")) : "",
      ].join(",")
    );
    const blob = new Blob([header + "\n" + csvRows.join("\n")], {
      type: "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ratings_heatmap.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Column header helper ── (text + hover definition: lib/ratingsSiColumns, plan §D12)
  const SortHeader = ({
    field,
    className,
  }: {
    field: SortKey;
    className?: string;
  }) => {
    const h = ratingsHead(field);
    return (
    <th
      className={`px-2 py-1.5 text-[10px] font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none align-bottom ${className ?? ""}`}
      onClick={() => updateSort(field)}
      data-col={field}
    >
      <span className="flex items-end gap-0.5">
        <Hinted id={h.hintId} hint={h.hint} span><span className="leading-tight">{h.label}</span></Hinted>
        {sortKey === field ? (
          sortDir === "asc" ? (
            <ArrowUp className="w-2.5 h-2.5" />
          ) : (
            <ArrowDown className="w-2.5 h-2.5" />
          )
        ) : (
          <ArrowUpDown className="w-2.5 h-2.5 opacity-30" />
        )}
        <ColumnFilterButton cf={cf} columnKey={field} rows={rows} />
      </span>
    </th>
    );
  };

  // ── Group summary bar ──
  const GroupSummaryBar = ({ rows: gr }: { rows: RatingsRow[] }) => {
    const avgBuy = gr.reduce((s, r) => s + (r.buyPct ?? 0), 0) / gr.length;
    const avgHold = gr.reduce((s, r) => s + (r.holdPct ?? 0), 0) / gr.length;
    const avgSell = gr.reduce((s, r) => s + (r.sellPct ?? 0), 0) / gr.length;
    return (
      <div className="flex h-4 rounded overflow-hidden w-24">
        {barSegment(avgBuy, "bg-emerald-700 dark:bg-emerald-600", "Buy", "text-white")}
        {barSegment(avgHold, "bg-zinc-500", "Hold", "text-white")}
        {barSegment(avgSell, "bg-red-600", "Sell", "text-white")}
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        Loading ratings data...
      </div>
    );
  }

  if (rows.length === 0) {
    // A basket scope can filter out every row — keep an escape hatch visible
    // so the selection (persisted in localStorage) can still be cleared.
    return (
      <div className="flex flex-col items-center justify-center gap-2 h-full text-muted-foreground text-sm">
        {basketScope.members ? (
          <>
            <span>No ratings rows in basket “{basketScope.basketName}”.</span>
            <button
              className="h-6 px-2 rounded bg-muted text-[11px] text-foreground hover:bg-muted/80"
              onClick={() => basketScope.setBasketId("")}
            >
              Clear basket filter
            </button>
          </>
        ) : (
          <span>No ratings data available. Upload a workbook with Buy/Hold/Sell ratings.</span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-background">
      {/* ── Top controls ── */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card/50 flex-shrink-0 flex-wrap">
        {/* Summary cards */}
        {summary && (
          <div className="flex items-center gap-3 mr-3">
            <div className="flex items-center gap-1">
              <ThumbsUp className="w-3 h-3 text-emerald-400" />
              <span className="text-[10px] text-muted-foreground">Avg Buy:</span>
              <span className="text-xs font-semibold text-emerald-400">
                {summary.avgBuy.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Minus className="w-3 h-3 text-zinc-400" />
              <span className="text-[10px] text-muted-foreground">Hold:</span>
              <span className="text-xs font-semibold text-zinc-300">
                {summary.avgHold.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center gap-1">
              <ThumbsDown className="w-3 h-3 text-red-400" />
              <span className="text-[10px] text-muted-foreground">Sell:</span>
              <span className="text-xs font-semibold text-red-400">
                {summary.avgSell.toFixed(1)}%
              </span>
            </div>
            <div className="h-4 w-px bg-border" />
            <span className="text-[10px] text-muted-foreground">
              {rows.length} tickers
            </span>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground">Group:</span>
          <Select
            value={groupBy === "none" ? groupBy : visibleClassKey(groupBy)}
            onValueChange={(v) => setGroupBy(v as GroupByKey)}
          >
            <SelectTrigger className="h-6 text-[11px] w-auto min-w-[155px] bg-muted border-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {getClassTaxonomy().isVisible("economy") && <SelectItem value="economy">{getClassTaxonomy().label("economy")}</SelectItem>}
              {getClassTaxonomy().isVisible("sector") && <SelectItem value="sector">{getClassTaxonomy().label("sector")}</SelectItem>}
              {getClassTaxonomy().isVisible("subsector") && <SelectItem value="subsector">{getClassTaxonomy().label("subsector")}</SelectItem>}
              {getClassTaxonomy().isVisible("industryGroup") && <SelectItem value="industryGroup">{getClassTaxonomy().label("industryGroup")}</SelectItem>}
              {getClassTaxonomy().isVisible("industry") && <SelectItem value="industry">{getClassTaxonomy().label("industry")}</SelectItem>}
              {getClassTaxonomy().isVisible("subindustry") && <SelectItem value="subindustry">{getClassTaxonomy().label("subindustry")}</SelectItem>}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground">Basket:</span>
          <BasketScopeSelect
            scope={basketScope}
            className="h-6 text-[11px] w-auto min-w-[130px] bg-muted border-0"
          />
          <BasketLeftOutNote scope={basketScope} />
        </div>

        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={rows.length}
          totalCount={rawData?.length ?? 0}
          testIdPrefix="ratings"
          extraFilters={geo.geoFilterUI}
        />

        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={exportCsv}
            className="flex items-center gap-1 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground rounded hover:bg-accent transition-colors"
          >
            <Download className="w-3 h-3" />
            CSV
          </button>
        </div>
      </div>

      {/* ── Table ── */}
      <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border">
        <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="flex-1 min-w-0" />
        <AlertMeButton
          screenId="ratings"
          route="/ratings"
          defaultName={`Ratings · ${cf.active.map((f) => f.label).join(", ") || "filters"}`}
          getSpec={() => {
            if (cf.active.length === 0) return { error: "Set at least one column filter (e.g. Δ3M ≥ 10) — the alert reports names that newly pass them." };
            if (rows.length === 0) return { error: "Nothing in scope." };
            return {
              spec: { tickers: rows.map((r) => r.ticker), colFilters: cf.filters, groupBy },
              summary: `Every night: rebuild the ratings table for ${rows.length} names and report names that newly pass ${cf.active.length === 1 ? "the column filter" : `all ${cf.active.length} column filters`}.`,
            };
          }}
          getConfig={() => serializeRatings()}
          presetKey="page:ratings"
          testIdPrefix="ratings-alert"
        />
      </div>
      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-card border-b border-border [&_th]:bg-card">
            <tr>
              {SortHeader({ field: "ticker", className: "text-left w-16" })}
              {SortHeader({ field: "name", className: "text-left w-36" })}
              {groupBy !== "none" && (
                SortHeader({ field: "group", className: "text-left w-32" })
              )}
              {(["distribution", "trend"] as const).map((k) => {
                const h = ratingsHead(k);
                return (
                  <th key={k} data-col={k} className={`px-2 py-1.5 text-[10px] font-medium text-muted-foreground align-bottom ${k === "trend" ? "text-center w-20" : "text-left w-[220px]"}`}>
                    <Hinted id={h.hintId} hint={h.hint} span><span className="leading-tight">{h.label}</span></Hinted>
                  </th>
                );
              })}
              {SortHeader({ field: "buyPct", className: "text-right w-14" })}
              {SortHeader({ field: "buyD1M", className: "text-right w-14" })}
              {SortHeader({ field: "buyD3M", className: "text-right w-14" })}
              {SortHeader({ field: "pctile2Y", className: "text-right w-16" })}
              {SortHeader({ field: "exSub", className: "text-right w-16" })}
              {SortHeader({ field: "holdPct", className: "text-right w-14" })}
              {SortHeader({ field: "sellPct", className: "text-right w-14" })}
              {SortHeader({ field: "totalCount", className: "text-right w-14" })}
              {SortHeader({ field: "anD3M", className: "text-right w-14" })}
              {SortHeader({ field: "bullPct", className: "text-right w-16" })}
              {SortHeader({ field: "bearPct", className: "text-right w-16" })}
              <th className="px-1 py-1.5 w-14" />
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <React.Fragment key={g.label || "__all__"}>
                {/* Group header */}
                {g.label && (
                  <tr
                    className="bg-muted/50 cursor-pointer hover:bg-muted/80 transition-colors"
                    onClick={() => toggleGroup(g.label)}
                  >
                    <td
                      colSpan={groupBy !== "none" ? 5 : 4}
                      className="px-2 py-1 text-[11px] font-semibold text-foreground"
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-muted-foreground text-[10px]">
                          {collapsed.has(g.label) ? "▶" : "▼"}
                        </span>
                        {g.label}
                        <span className="text-[10px] font-normal text-muted-foreground">
                          ({g.rows.length})
                        </span>
                        <GroupSummaryBar rows={g.rows} />
                      </span>
                    </td>
                    <td className="px-2 py-1 text-right text-[10px] text-emerald-400 font-medium">
                      {(
                        g.rows.reduce((s, r) => s + (r.buyPct ?? 0), 0) /
                        g.rows.length
                      ).toFixed(0)}
                    </td>
                    <td className="px-2 py-1 text-right text-[10px]">
                      <DeltaCell value={avgOrNull(g.rows.map((r) => r.buyD1M))} />
                    </td>
                    <td className="px-2 py-1 text-right text-[10px]">
                      <DeltaCell value={avgOrNull(g.rows.map((r) => r.buyD3M))} />
                    </td>
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground" />
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground" />
                    <td className="px-2 py-1 text-right text-[10px] text-zinc-400 font-medium">
                      {(
                        g.rows.reduce((s, r) => s + (r.holdPct ?? 0), 0) /
                        g.rows.length
                      ).toFixed(0)}
                    </td>
                    <td className="px-2 py-1 text-right text-[10px] text-red-400 font-medium">
                      {(
                        g.rows.reduce((s, r) => s + (r.sellPct ?? 0), 0) /
                        g.rows.length
                      ).toFixed(0)}
                    </td>
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground">
                      {(
                        g.rows.reduce((s, r) => s + r.totalCount, 0) /
                        g.rows.length
                      ).toFixed(0)}
                    </td>
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground" />
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground" />
                    <td className="px-2 py-1 text-right text-[10px] text-muted-foreground" />
                    <td className="px-1 py-1" />
                  </tr>
                )}

                {/* Data rows */}
                {!collapsed.has(g.label) &&
                  g.rows.map((r) => (
                    <React.Fragment key={r.ticker}>
                    <tr
                      className={`border-b border-border/20 hover:bg-accent/30 transition-colors cursor-pointer ${
                        expandedTicker === r.ticker ? "bg-accent/40" : ""
                      }`}
                      onClick={() => setExpandedTicker(expandedTicker === r.ticker ? null : r.ticker)}
                    >
                      <td className="px-2 py-1 font-mono font-semibold text-foreground">
                        <span className="flex items-center gap-1">
                          {expandedTicker === r.ticker ? (
                            <LineChart className="w-3 h-3 text-primary flex-shrink-0" />
                          ) : null}
                          {r.ticker}
                          <OpenInChartsButton ticker={r.ticker} source="Ratings" className="ml-1.5" testId={`ratings-open-charts-${r.ticker}`} />
                        </span>
                      </td>
                      <td className="px-2 py-1 text-muted-foreground truncate max-w-[180px]">
                        {r.name}
                      </td>
                      {groupBy !== "none" && (
                        <td className="px-2 py-1 text-muted-foreground text-[10px] truncate max-w-[160px]">
                          {(r as any)[groupBy] || ""}
                        </td>
                      )}
                      {/* Stacked bar */}
                      <td className="px-2 py-1">
                        <div className="flex h-5 rounded overflow-hidden bg-muted/30">
                          {barSegment(
                            r.buyPct ?? 0,
                            "bg-emerald-700 dark:bg-emerald-600",
                            "Buy",
                            "text-white"
                          )}
                          {barSegment(
                            r.holdPct ?? 0,
                            "bg-zinc-500",
                            "Hold",
                            "text-white"
                          )}
                          {barSegment(
                            r.sellPct ?? 0,
                            "bg-red-600",
                            "Sell",
                            "text-white"
                          )}
                        </div>
                      </td>
                      {/* Buy% 1Y sparkline */}
                      <td className="px-2 py-1 text-center whitespace-nowrap">
                        <BuySparkline data={r.spark} />
                      </td>
                      {/* Numeric columns */}
                      <td
                        className={`px-2 py-1 text-right font-mono tabular-nums ${buyCellClass(r.buyPct, r.exSub)}`}
                        title={r.exSub != null ? `colored vs sub-industry median (${r.exSub >= 0 ? "+" : ""}${r.exSub.toFixed(1)}pp)` : undefined}
                      >
                        {r.buyPct != null ? `${r.buyPct.toFixed(0)}` : "—"}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <DeltaCell value={r.buyD1M} />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <DeltaCell value={r.buyD3M} />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <PctileCell value={r.pctile2Y} />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <DeltaCell value={r.exSub} />
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-zinc-300">
                        {r.holdPct != null ? `${r.holdPct.toFixed(0)}` : "—"}
                      </td>
                      <td
                        className={`px-2 py-1 text-right font-mono tabular-nums ${
                          r.sellPct != null ? sellColor(r.sellPct) : ""
                        }`}
                      >
                        {r.sellPct != null ? `${r.sellPct.toFixed(0)}` : "—"}
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-muted-foreground">
                        {r.totalCount}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <DeltaCell value={r.anD3M} dp={0} />
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-emerald-400 dark:text-emerald-400/80">
                        {/* Bull%/Bear% arrive pre-scaled (batch path) → display-unit formatter */}
                        {formatMetricDisplay(r.bullPct, "Bull%") || "—"}
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums text-red-400 dark:text-red-400/80">
                        {formatMetricDisplay(r.bearPct, "Bear%") || "—"}
                      </td>
                      {/* Actions: open on Charts · backtest */}
                      <td className="px-1 py-1 text-center whitespace-nowrap">
                        <button
                          className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/60 hover:text-primary hover:bg-accent"
                          onClick={(e) => { e.stopPropagation(); openOnCharts(r.ticker); }}
                          title="Open on Charts: price + Buy Ratings"
                          data-testid={`ratings-charts-${r.ticker}`}
                        >
                          <CandlestickChart className="w-3 h-3" />
                        </button>
                        <button
                          className="p-0.5 rounded text-muted-foreground dark:text-muted-foreground/60 hover:text-primary hover:bg-accent"
                          onClick={(e) => { e.stopPropagation(); setBacktestRow({ ticker: r.ticker, name: r.name }); }}
                          title="Backtest: forward returns conditioned on this name's Buy% state"
                          data-testid={`ratings-bt-open-${r.ticker}`}
                        >
                          <FlaskConical className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                    {/* Expanded chart row */}
                    {expandedTicker === r.ticker && (
                      <tr>
                        <td colSpan={groupBy !== "none" ? 17 : 16} className="p-0 border-b border-border/30">
                          <RatingsChart ticker={r.ticker} />
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {backtestRow && (
        <RatingsBacktestModal
          ticker={backtestRow.ticker}
          name={backtestRow.name}
          onClose={() => setBacktestRow(null)}
        />
      )}
    </div>
  );
}
