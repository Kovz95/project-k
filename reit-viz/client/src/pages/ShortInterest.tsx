// Reconstructed from recovered-bundle/ShortInterest-CduJ1tqP.js on 2026-06-11

import { useState, useMemo, useCallback } from "react";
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
import { getTickers, getDates, getMetricSeries } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { getLatestMetricForAllTickers, formatMetricDisplay, metricDecimals } from "@/lib/dataService";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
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
const SI_METRIC = "Short Interest%";

interface SICell {
  value: number | null;
  format: "pct" | "pp";
}

function SIValue({ value, format }: { value: number | null; format: "pct" | "pp" }) {
  if (value == null)
    return <span className="text-muted-foreground/50">-</span>;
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

function Sparkline({ data, width = 80, height = 22 }: { data: number[]; width?: number; height?: number }) {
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
    <svg width={width} height={height} className="inline-block">
      <polyline points={points} fill="none" stroke={stroke} strokeWidth="1.5" />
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
  if (value == null) return <span className="text-muted-foreground/50">-</span>;
  const colorClass = value >= 90 ? "text-red-400" : value >= 70 ? "text-amber-400" : value <= 10 ? "text-emerald-400" : "text-foreground";
  return <span className={`font-mono text-xs tabular-nums ${colorClass}`}>{value.toFixed(0)}</span>;
}

function ZCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground/50">-</span>;
  const colorClass = value >= 2 ? "text-red-400" : value <= -2 ? "text-emerald-400" : Math.abs(value) >= 1 ? "text-amber-400/90" : "text-foreground";
  return <span className={`font-mono text-xs tabular-nums ${colorClass}`}>{value >= 0 ? "+" : ""}{value.toFixed(1)}</span>;
}

function DeltaIcon({ value }: { value: number | null }) {
  if (value === null) return <Minus className="w-3 h-3 text-muted-foreground" />;
  if (value > 0.1) return <TrendingUp className="w-3 h-3 text-red-400" />;
  if (value < -0.1) return <TrendingDown className="w-3 h-3 text-emerald-400" />;
  return <Minus className="w-3 h-3 text-muted-foreground/50" />;
}

interface SIRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  siPct: number | null;
  /** Percentile of current SI within the name's own trailing 3Y history. */
  pctile3Y: number | null;
  /** Z-score of current SI vs the trailing 3Y mean/std. */
  z3Y: number | null;
  /** SI minus the subsector median SI (pp) — peer-relative crowding. */
  exSub: number | null;
  delta1W: number | null;
  delta1M: number | null;
  delta3M: number | null;
  delta6M: number | null;
  sparkline: number[];
}

type SortKey = keyof SIRow;

const siNum = (key: keyof SIRow, label: string): FilterColumn<SIRow> => ({ key, type: "num", label, get: (r) => r[key] });
const SI_COLUMNS: FilterColumn<SIRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "name", type: "text", label: "Name", get: (r) => r.name },
  siNum("siPct", "SI %"), siNum("pctile3Y", "%ile 3Y"), siNum("z3Y", "z 3Y"), siNum("exSub", "vs Sub"),
  siNum("delta1W", "Δ 1W"), siNum("delta1M", "Δ 1M"), siNum("delta3M", "Δ 3M"), siNum("delta6M", "Δ 6M"),
];

export default function ShortInterest() {
  const { universeTickers } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:short-interest");
  const [, navigate] = useLocation();
  const [viewMode, setViewMode] = useState<"table" | "movers">("table");
  const [backtestRow, setBacktestRow] = useState<{ ticker: string; name: string } | null>(null);

  // Row click → Charts with price + Short Interest% (with rolling median/p10/
  // p90 bands) via the metric-agnostic Re-Rating hand-off Dashboard drains.
  const openOnCharts = useCallback((ticker: string) => {
    try {
      sessionStorage.setItem(
        "reit-viz:rerate-to-charts",
        JSON.stringify({ ticker, metricKey: "Short Interest%", lookbackDays: 756 }),
      );
    } catch {}
    navigate("/");
  }, [navigate]);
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
    }),
    [viewMode, classFilters, manualTickers, sortKey, sortAsc, cf.filters]
  );

  const restoreState = useCallback((saved: any) => {
    if (saved.viewMode !== undefined) setViewMode(saved.viewMode);
    if (saved.filters !== undefined) setClassFilters(deserializeClassFilters(saved.filters));
    if (saved.manualTickers !== undefined) setManualTickers(new Set(saved.manualTickers));
    if (saved.sortKey !== undefined) setSortKey(saved.sortKey);
    if (saved.sortAsc !== undefined) setSortAsc(saved.sortAsc);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
  }, [cf.setAll]);

  usePageState("shortInterest", getState, restoreState);

  const { data: siTickers } = useQuery({
    queryKey: ["/si-tickers"],
    queryFn: getTickers,
  });

  const { data: siMetrics } = useQuery({
    queryKey: ["/si-all-metrics"],
    queryFn: async () => {
      const [siPctData, d1WData, d1MData, d3MData, d6MData] = await Promise.all([
        getLatestMetricForAllTickers("Short Interest%"),
        getLatestMetricForAllTickers("SI Δ 1W"),
        getLatestMetricForAllTickers("SI Δ 1M"),
        getLatestMetricForAllTickers("SI Δ 3M"),
        getLatestMetricForAllTickers("SI Δ 6M"),
      ]);
      const toMap = (arr: any[]) => {
        const map: Record<string, number> = {};
        for (const item of arr) map[item.ticker] = item.value;
        return map;
      };
      return {
        siPct: toMap(siPctData),
        d1W: toMap(d1WData),
        d1M: toMap(d1MData),
        d3M: toMap(d3MData),
        d6M: toMap(d6MData),
      };
    },
  });

  // One fetch per ticker feeds BOTH the 1Y sparkline and the own-history
  // context stats (trailing-3Y percentile + z-score of the latest reading).
  const { data: siHistory } = useQuery({
    queryKey: ["/si-sparklines"],
    queryFn: async ({ signal }) => {
      if (!siTickers) return {};
      const result: Record<string, { spark: number[]; pctile3Y: number | null; z3Y: number | null }> = {};
      const axis = await getDates();
      for (let i = 0; i < (siTickers as any[]).length; i += 20) {
        // ~15 chunks x 20 series: without this, navigating away lets the loop
        // keep flooding the browser's per-host connection pool, and the next
        // page's queries queue behind it for minutes on a cold cache.
        if (signal?.aborted) break;
        const chunk = (siTickers as any[]).slice(i, i + 20);
        await Promise.all(
          chunk.map(async (t: any) => {
            try {
              const series = await getMetricSeries(t.ticker, "Short Interest%");
              if (!series || series.length === 0) return;
              const spark: number[] = [];
              const sparkStart = Math.max(0, series.length - 260);
              for (let j = sparkStart; j < series.length; j += 5) {
                const pt = series[j];
                if (pt && pt.value !== null && pt.value !== undefined) spark.push(pt.value);
              }
              // Trailing-3Y window of finite values for percentile / z.
              const all = series.map((p: any) => p.value).filter((v: any) => Number.isFinite(v)) as number[];
              const win = all.slice(Math.max(0, all.length - 756));
              let pctile3Y: number | null = null, z3Y: number | null = null;
              // Stale SI (stopped reporting) has no current reading to rank —
              // shared freshness rule; the sparkline keeps its history.
              const fresh = isFreshTime("Short Interest%", series[series.length - 1].time, axis);
              if (win.length >= 60 && fresh) {
                const cur = win[win.length - 1];
                // Midrank percentile: SI is step-held between exchange reports,
                // so ties are pervasive — counting equals fully would read a
                // flat series as "100th percentile". Midrank reads it as 50.
                let below = 0, equal = 0;
                for (const v of win) { if (v < cur) below++; else if (v === cur) equal++; }
                pctile3Y = ((below + 0.5 * equal) / win.length) * 100;
                const mean = win.reduce((a, b) => a + b, 0) / win.length;
                const std = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / (win.length - 1));
                z3Y = std > 1e-9 ? (cur - mean) / std : null;
              }
              if (spark.length > 1 || pctile3Y !== null) {
                result[t.ticker] = { spark, pctile3Y, z3Y };
              }
            } catch {}
          })
        );
      }
      return result;
    },
    enabled: !!siTickers,
  });

  const allRows: SIRow[] = useMemo(() => {
    if (!siTickers || !siMetrics) return [];
    // Subsector SI values across the FULL roster (so the peer-relative column
    // doesn't shift as filters change). Each row compares against the median
    // of its peers EXCLUDING itself (self-inclusion compresses small groups
    // toward zero — same lesson as the premium/discount peer aggregate).
    const bySub = new Map<string, number[]>();
    for (const t of siTickers as any[]) {
      const v = siMetrics.siPct[t.ticker];
      const sub = t.subsector || "";
      if (!sub || v == null || !Number.isFinite(v)) continue;
      const arr = bySub.get(sub) ?? [];
      arr.push(v);
      bySub.set(sub, arr);
    }
    const peerMedian = (sub: string, own: number): number | undefined => {
      const vals = bySub.get(sub);
      if (!vals) return undefined;
      const others = [...vals];
      const i = others.indexOf(own);
      if (i >= 0) others.splice(i, 1);
      if (others.length < 2) return undefined;
      others.sort((a, b) => a - b);
      const m = others.length >> 1;
      return others.length % 2 ? others[m] : (others[m - 1] + others[m]) / 2;
    };
    return (siTickers as any[]).map((t: any) => {
      const siPct = siMetrics.siPct[t.ticker] ?? null;
      const med = siPct != null ? peerMedian(t.subsector || "", siPct) : undefined;
      const hist = siHistory?.[t.ticker];
      return {
        ticker: t.ticker,
        name: t.name,
        economy: t.economy || "",
        sector: t.sector || "",
        subsector: t.subsector || "",
        industryGroup: t.industryGroup || "",
        industry: t.industry || "",
        subindustry: t.subindustry || "",
        siPct,
        pctile3Y: hist?.pctile3Y ?? null,
        z3Y: hist?.z3Y ?? null,
        exSub: siPct != null && med !== undefined ? siPct - med : null,
        delta1W: siMetrics.d1W[t.ticker] ?? null,
        delta1M: siMetrics.d1M[t.ticker] ?? null,
        delta3M: siMetrics.d3M[t.ticker] ?? null,
        delta6M: siMetrics.d6M[t.ticker] ?? null,
        sparkline: hist?.spark || [],
      };
    });
  }, [siTickers, siMetrics, siHistory]);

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
  }, [cf.setAll, setSiGeoNations, setSiGeoExchanges, setSiBasketId]);
  useWorkspaceTab("shortInterest", serializeShortInterest, restoreShortInterest);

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

  const handleExportCsv = useCallback(() => {
    const headers = ["Ticker", "Name", "SI%", "%ile 3Y", "z 3Y", "vs Subsector (pp)", "Δ 1W (pp)", "Δ 1M (pp)", "Δ 3M (pp)", "Δ 6M (pp)"];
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
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `short_interest_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }, [filteredRows]);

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
        <BasketScopeSelect scope={basketScope} className="h-6 text-[11px] w-auto min-w-[130px]" />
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
        <ColumnFilterBar cf={cf} shown={filteredRows.length} total={baseRows.length} className="flex-shrink-0 px-3 py-1 border-b border-border" />
      )}
      {viewMode === "table" ? (
        <div className="flex-1 overflow-auto">
          <table
            className="text-xs"
            style={{ tableLayout: "fixed", width: "1156px" }}
          >
            <colgroup>
              <col style={{ width: "72px" }} />
              <col style={{ width: "230px" }} />
              <col style={{ width: "146px" }} />
              <col style={{ width: "76px" }} />
              <col style={{ width: "68px" }} />
              <col style={{ width: "84px" }} />
              <col style={{ width: "88px" }} />
              <col style={{ width: "24px" }} />
              <col style={{ width: "82px" }} />
              <col style={{ width: "82px" }} />
              <col style={{ width: "82px" }} />
              <col style={{ width: "82px" }} />
              <col style={{ width: "40px" }} />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-card border-b border-border">
              <tr>
                <th className="text-left px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("ticker")}
                  >
                    Ticker <SortIcon col="ticker" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-left px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("name")}
                  >
                    Name <SortIcon col="name" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="name" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("siPct")}
                  >
                    SI % <SortIcon col="siPct" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="siPct" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("pctile3Y")}
                    title="Percentile of the current SI within the name's own trailing 3Y history (100 = most shorted it has been)"
                  >
                    %ile 3Y <SortIcon col="pctile3Y" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="pctile3Y" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("z3Y")}
                    title="Z-score of the current SI vs the trailing 3Y mean/std"
                  >
                    z 3Y <SortIcon col="z3Y" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="z3Y" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("exSub")}
                    title="SI minus the subsector median SI (pp) — peer-relative crowding"
                  >
                    vs Sub <SortIcon col="exSub" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="exSub" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-center px-2 py-1.5 whitespace-nowrap">
                  <span className="text-muted-foreground font-medium text-[10px]">1Y Trend</span>
                </th>
                <th className="text-center px-1 py-1.5 w-5">
                  <span className="text-muted-foreground text-[10px]" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("delta1W")}
                  >
                    Δ 1W <SortIcon col="delta1W" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="delta1W" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("delta1M")}
                  >
                    Δ 1M <SortIcon col="delta1M" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="delta1M" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("delta3M")}
                  >
                    Δ 3M <SortIcon col="delta3M" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="delta3M" rows={baseRows} className="ml-0.5" />
                </th>
                <th className="text-right px-2 py-1.5 whitespace-nowrap">
                  <button
                    className="inline-flex items-center justify-end text-muted-foreground font-medium hover:text-foreground"
                    onClick={() => handleSort("delta6M")}
                  >
                    Δ 6M <SortIcon col="delta6M" />
                  </button>
                  <ColumnFilterButton cf={cf} columnKey="delta6M" rows={baseRows} className="ml-0.5" />
                </th>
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
                  <td className="px-2 py-1 text-muted-foreground truncate max-w-[240px] whitespace-nowrap">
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
                    <Sparkline data={row.sparkline} />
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
                  <td className="px-1 py-1 text-center">
                    <button
                      className="p-0.5 rounded text-muted-foreground/60 hover:text-primary hover:bg-accent"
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
                    <span className="text-muted-foreground/60 font-mono w-5 text-right">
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
                    <span className="text-muted-foreground/60 font-mono w-5 text-right">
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
        />
      )}
    </div>
  );
}
