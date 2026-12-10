// Ported from stockalert/apps/ui/web/app/price-database/page.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  useDatabaseStats,
  useLoadPriceData,
  useUpdatePrices,
  useStockMetadata,
} from "@/stock-alerts/lib/hooks/usePriceDatabase";
import { Timeframe } from "@/stock-alerts/lib/price-database-enums";
import {
  PriceDatabaseFilters,
  DatabaseStatsCards,
  type TimeframeKind,
  PriceDataTable,
  ExportSection,
  PriceChartsSection,
  AnalysisSection,
  getLoadParams,
  rangeForTimeframe,
} from "@/stock-alerts/app/price-database/_components";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import { toast } from "sonner";
import {
  priceDatabaseFiltersAtom,
  priceDatabaseLoadedDataAtom,
  priceDatabaseLoadMetaAtom,
} from "@/stock-alerts/lib/store/price-database";

/** When stats load, sync default start/end dates into the filters atom. */
function SyncStatsToFilters() {
  const { data: stats } = useDatabaseStats();
  const setFilters = useSetAtom(priceDatabaseFiltersAtom);

  React.useEffect(() => {
    if (!stats?.dailyMin || !stats?.dailyMax) return;
    setFilters((prev) => ({
      ...prev,
      startDate: prev.startDate || (stats.dailyMin?.slice(0, 10) ?? ""),
      endDate: prev.endDate || (stats.dailyMax?.slice(0, 10) ?? ""),
    }));
  }, [stats?.dailyMin, stats?.dailyMax, setFilters]);

  return null;
}

/** Sidebar: subscribes to filters atom and load mutation, writes loaded data to store. */
const PriceDatabaseSidebar = React.memo(function PriceDatabaseSidebar() {
  const { data: metadata, isLoading: metadataLoading } = useStockMetadata();
  const { data: stats } = useDatabaseStats();
  const filters = useAtomValue(priceDatabaseFiltersAtom);
  const setFilters = useSetAtom(priceDatabaseFiltersAtom);
  const setLoadedData = useSetAtom(priceDatabaseLoadedDataAtom);
  const [loadMeta, setLoadMeta] = useAtom(priceDatabaseLoadMetaAtom);
  const loadMutation = useLoadPriceData();

  const onLoad = React.useCallback(() => {
    const range = rangeForTimeframe(stats, filters.timeframe);
    const params = getLoadParams(filters, range.min, range.max, metadata ?? undefined);
    const cap = params.maxRows ?? 5000;
    loadMutation.mutate(params, {
      onSuccess: (rows) => {
        setLoadedData(rows);
        setLoadMeta({
          rowCount: rows.length,
          cap,
          truncated: rows.length >= cap,
          loadedFilters: filters,
        });
        toast.success(`Loaded ${rows.length.toLocaleString()} rows`);
      },
      onError: (err) => {
        toast.error(err.message ?? "Failed to load price data");
      },
    });
  }, [filters, stats, metadata, loadMutation, setLoadedData, setLoadMeta]);

  const stale =
    loadMeta != null &&
    JSON.stringify(loadMeta.loadedFilters) !== JSON.stringify(filters);

  return (
    <div className="space-y-2">
      {loadMutation.isError && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-2 text-xs">
          <p className="font-medium text-destructive">Failed to load price data</p>
          <p className="text-muted-foreground mt-1">
            {loadMutation.error instanceof Error
              ? loadMutation.error.message
              : "Unknown error. Check the filters and try again."}
          </p>
        </div>
      )}
      {stale && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-xs">
          Filters changed since the last load. Click{" "}
          <span className="font-medium">Load Data</span> to refresh the table,
          charts, and analysis.
        </div>
      )}
      <PriceDatabaseFilters
        filters={filters}
        onFiltersChange={setFilters}
        metadata={metadata}
        metadataLoading={metadataLoading}
        stats={stats}
        onLoad={onLoad}
        loadPending={loadMutation.isPending}
      />
    </div>
  );
});

function timeframeToEnum(k: TimeframeKind): number {
  switch (k) {
    case "hourly":
      return Timeframe.HOURLY;
    case "daily":
      return Timeframe.DAILY;
    case "weekly":
      return Timeframe.WEEKLY;
    case "monthly":
      return Timeframe.MONTHLY;
  }
}

/** Main content: subscribes to filters and loadedData, handles update mutation. */
function PriceDatabaseMain() {
  const { data: stats } = useDatabaseStats();
  const updateMutation = useUpdatePrices();
  const filters = useAtomValue(priceDatabaseFiltersAtom);
  const loadedData = useAtomValue(priceDatabaseLoadedDataAtom);
  const loadMeta = useAtomValue(priceDatabaseLoadMetaAtom);
  // The loaded rows' timeframe, not the filter's, which may have changed since.
  const intraday = loadMeta?.loadedFilters.timeframe === Timeframe.HOURLY;

  const handleUpdate = React.useCallback(
    (timeframe: TimeframeKind) => {
      updateMutation.mutate(
        {
          timeframe: timeframeToEnum(timeframe),
          exchanges: filters.exchanges,
          tickers: filters.selectedTickers,
        },
        {
          onSuccess: () => {
            toast.success(`${timeframe} price update complete`);
          },
          onError: (err) => {
            toast.error(err.message ?? "Price update failed");
          },
        }
      );
    },
    [filters.exchanges, filters.selectedTickers, updateMutation]
  );

  const updatePending: Partial<Record<TimeframeKind, boolean>> = React.useMemo(
    () => ({
      hourly:
        updateMutation.isPending &&
        updateMutation.variables?.timeframe === Timeframe.HOURLY,
      daily:
        updateMutation.isPending &&
        updateMutation.variables?.timeframe === Timeframe.DAILY,
      weekly:
        updateMutation.isPending &&
        updateMutation.variables?.timeframe === Timeframe.WEEKLY,
      monthly:
        updateMutation.isPending &&
        updateMutation.variables?.timeframe === Timeframe.MONTHLY,
    }),
    [
      updateMutation.isPending,
      updateMutation.variables?.timeframe,
    ]
  );

  const tickerCount = React.useMemo(() => {
    const set = new Set(loadedData.map((r) => r.ticker));
    return set.size;
  }, [loadedData]);

  const dateRange = React.useMemo(() => {
    if (loadedData.length === 0)
      return { min: null as string | null, max: null as string | null };
    const times = loadedData
      .map((r) => r.time)
      .filter((t): t is string => t != null);
    if (times.length === 0) return { min: null, max: null };
    return {
      min: times.reduce((a, b) => (a < b ? a : b)),
      max: times.reduce((a, b) => (a > b ? a : b)),
    };
  }, [loadedData]);

  return (
    <main className="min-w-0 space-y-6">
      <section>
        <h2 className="text-lg font-semibold mb-3">Database statistics</h2>
        {stats ? (
          <DatabaseStatsCards
            stats={stats}
            exchanges={filters.exchanges}
            selectedTickers={filters.selectedTickers}
            onUpdate={handleUpdate}
            updatePending={updatePending}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            Loading database stats…
          </p>
        )}
      </section>

      {loadMeta?.truncated && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">
            Results truncated at the {loadMeta.cap.toLocaleString()}-row limit.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            More rows likely exist than were loaded. Because results are ordered
            by ticker, later tickers may be missing entirely. Narrow the tickers
            or date range, or raise the row limit, then reload. (The table,
            charts, analysis, and export all use this truncated set.)
          </p>
        </div>
      )}

      {loadedData.length > 0 && (
        <Tabs defaultValue="table" className="w-full">
          <TabsList>
            <TabsTrigger value="table">Data table</TabsTrigger>
            <TabsTrigger value="charts">Charts</TabsTrigger>
            <TabsTrigger value="analysis">Analysis</TabsTrigger>
            <TabsTrigger value="export">Export</TabsTrigger>
          </TabsList>
          <TabsContent value="table" className="mt-4">
            <PriceDataTable data={loadedData} intraday={intraday} />
          </TabsContent>
          <TabsContent value="charts" className="mt-4">
            <PriceChartsSection data={loadedData} intraday={intraday} />
          </TabsContent>
          <TabsContent value="analysis" className="mt-4">
            <AnalysisSection data={loadedData} intraday={intraday} />
          </TabsContent>
          <TabsContent value="export" className="mt-4">
            <ExportSection
              data={loadedData}
              tickerCount={tickerCount}
              dateRange={dateRange}
              intraday={intraday}
            />
          </TabsContent>
        </Tabs>
      )}

      {loadedData.length === 0 && (
        <p className="text-muted-foreground text-sm">
          Set filters and click <strong>Load Data</strong> to fetch price
          data.
        </p>
      )}
    </main>
  );
}

export default function PriceDatabasePage() {
  return (
    <div className="p-6 flex flex-col gap-6">
      <SyncStatsToFilters />

      <div>
        <h1 className="text-2xl font-bold">Price Database</h1>
        <p className="text-muted-foreground">
          Query and export daily, hourly, and weekly price data from the
          database.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside className="lg:min-w-0">
          <PriceDatabaseSidebar />
        </aside>
        <PriceDatabaseMain />
      </div>
    </div>
  );
}
