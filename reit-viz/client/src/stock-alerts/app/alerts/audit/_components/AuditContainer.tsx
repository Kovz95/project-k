// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/AuditContainer.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useSearchParams } from "@/stock-alerts/lib/nav";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/stock-alerts/components/ui/tabs";
import { AUDIT_KEY, useClearAuditData, useAuditSummary } from "@/stock-alerts/lib/hooks/useAudit";
import {
  auditActiveTabAtom,
  auditByTickerSeedAtom,
  auditDaysAtom,
  auditAlertIdFilterAtom,
  auditTickerFilterAtom,
  auditEvalTypeFilterAtom,
  auditStatusFilterAtom,
  auditLogPageAtom,
  auditAutoRefreshAtom,
  auditClearDialogOpenAtom,
  AUDIT_TABS,
  type AuditTab,
} from "@/stock-alerts/lib/store/audit";
import { AuditFilters } from "@/stock-alerts/app/alerts/audit/_components/AuditFilters";
import { AuditQuickActions } from "@/stock-alerts/app/alerts/audit/_components/AuditQuickActions";
import { ClearAuditDialog } from "@/stock-alerts/app/alerts/audit/_components/ClearAuditDialog";
import { OverviewTab } from "@/stock-alerts/app/alerts/audit/_components/OverviewTab";
import { ByTickerTab } from "@/stock-alerts/app/alerts/audit/_components/ByTickerTab";
import { BrowseTab } from "@/stock-alerts/app/alerts/audit/_components/BrowseTab";
import { EvaluationLogTab } from "@/stock-alerts/app/alerts/audit/_components/EvaluationLogTab";
import { ErrorsTab } from "@/stock-alerts/app/alerts/audit/_components/ErrorsTab";
import { FailedDataTab } from "@/stock-alerts/app/alerts/audit/_components/FailedDataTab";
import { formatStamp, zoneCity } from "@/stock-alerts/lib/time-format";
import { useTimeZone } from "@/lib/timeZone";
import type { AuditSummaryRow } from "@/stock-alerts/actions/audit-actions";

// The shared days/alertId/ticker/status filter bar only drives these tabs; the
// By-Ticker / Browse / Errors tabs carry their own inline controls, so showing
// the global bar there would just be confusing dead UI.
const FILTER_BAR_TABS: ReadonlySet<AuditTab> = new Set<AuditTab>([
  "overview",
  "evaluation-log",
  "failed-data",
]);

export function AuditContainer() {
  const queryClient = useQueryClient();
  const clearMutation = useClearAuditData();
  const tz = useTimeZone();

  const [activeTab, setActiveTab] = useAtom(auditActiveTabAtom);
  const [byTickerSeed, setByTickerSeed] = useAtom(auditByTickerSeedAtom);
  const searchParams = useSearchParams();
  const days = useAtomValue(auditDaysAtom);
  const alertId = useAtomValue(auditAlertIdFilterAtom);
  const ticker = useAtomValue(auditTickerFilterAtom);
  const evalType = useAtomValue(auditEvalTypeFilterAtom);
  const statusFilter = useAtomValue(auditStatusFilterAtom);
  const autoRefresh = useAtomValue(auditAutoRefreshAtom);
  const setPage = useSetAtom(auditLogPageAtom);
  const setClearOpen = useSetAtom(auditClearDialogOpenAtom);

  // For CSV export we need the summary data
  const { data: summaryRows } = useAuditSummary(days);

  // Reset page to 1 when any filter changes (debounced)
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [days, alertId, ticker, evalType, statusFilter, setPage]);

  // Auto-refresh: invalidate all audit queries every 30s
  React.useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: [...AUDIT_KEY] });
    }, 30_000);
    return () => clearInterval(interval);
  }, [autoRefresh, queryClient]);

  // Deep-link support: /alerts/audit?tab=<tab>&ticker=<T>. Redirects from the
  // former /alerts/history and /alerts/health land here. Runs on mount and when
  // the query string changes.
  React.useEffect(() => {
    const tabParam = searchParams.get("tab");
    const tickerParam = searchParams.get("ticker");
    if (tickerParam) setByTickerSeed(tickerParam);
    if (tabParam && (AUDIT_TABS as readonly string[]).includes(tabParam)) {
      setActiveTab(tabParam as AuditTab);
    } else if (tickerParam) {
      setActiveTab("by-ticker");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Drill into a ticker's history from the Errors / Browse tabs.
  const openTicker = React.useCallback(
    (ticker: string) => {
      setByTickerSeed(ticker);
      setActiveTab("by-ticker");
    },
    [setByTickerSeed, setActiveTab]
  );

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: [...AUDIT_KEY] });
  };

  const handleClear = async () => {
    try {
      const count = await clearMutation.mutateAsync();
      setClearOpen(false);
      toast.success(`Cleared ${count.toLocaleString()} audit records`);
    } catch {
      toast.error("Failed to clear audit data");
    }
  };

  const handleExportCsv = () => {
    const rows = summaryRows;
    if (!rows?.length) return;
    const headers = [
      "Alert ID", "Ticker", "Stock Name", "Exchange", "Timeframe",
      "Type", "Checks", "Price Pulls", "Evaluations",
      "Triggers", "Avg Time (ms)", `Last Check (${zoneCity(tz)})`, `First Check (${zoneCity(tz)})`,
    ];
    // No comma between date and time: it would split the cell.
    const toStr = (d: Date | undefined) => (d ? formatStamp(d, tz, { seconds: false }).replace(", ", " ") : "");
    const lines = [
      headers.join(","),
      ...rows.map((r: AuditSummaryRow) =>
        [
          r.alertId,
          r.ticker,
          (r.stockName ?? "").replace(/"/g, '""'),
          r.exchange,
          r.timeframe,
          r.evaluationType,
          r.totalChecks,
          r.successfulPricePulls,
          r.successfulEvaluations,
          r.totalTriggers,
          r.avgExecutionTimeMs?.toFixed(1) ?? "",
          toStr(r.lastCheck),
          toStr(r.firstCheck),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `alert_audit_summary_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-6">
      {FILTER_BAR_TABS.has(activeTab) && (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <AuditFilters />
          <AuditQuickActions
            onRefresh={handleRefresh}
            onExportCsv={handleExportCsv}
            hasData={(summaryRows?.length ?? 0) > 0}
          />
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as AuditTab)}
      >
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="by-ticker">By Ticker</TabsTrigger>
          <TabsTrigger value="browse">Browse</TabsTrigger>
          <TabsTrigger value="evaluation-log">Evaluation Log</TabsTrigger>
          <TabsTrigger value="errors">Errors</TabsTrigger>
          <TabsTrigger value="failed-data">Failed Data</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <OverviewTab />
        </TabsContent>

        <TabsContent value="by-ticker" className="mt-4">
          <ByTickerTab seedTicker={byTickerSeed} />
        </TabsContent>

        <TabsContent value="browse" className="mt-4">
          <BrowseTab onOpenTicker={openTicker} />
        </TabsContent>

        <TabsContent value="evaluation-log" className="mt-4">
          <EvaluationLogTab />
        </TabsContent>

        <TabsContent value="errors" className="mt-4">
          <ErrorsTab onOpenTicker={openTicker} />
        </TabsContent>

        <TabsContent value="failed-data" className="mt-4">
          <FailedDataTab />
        </TabsContent>
      </Tabs>

      <ClearAuditDialog onConfirm={handleClear} isPending={clearMutation.isPending} />
    </div>
  );
}
