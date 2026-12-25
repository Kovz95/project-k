// Ported from stockalert/apps/ui/web/app/alerts/delete/_components/DeleteAlertsContainer.tsx (the Next UI, deleted in P8 Step 5).
import { useTimeZone } from "@/lib/timeZone";
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { toast } from "sonner";
import {
  useSearchAlerts,
  useSearchAlertsStream,
  useBulkDeleteAlerts,
} from "@/stock-alerts/lib/hooks/useAlerts";
import { useListPortfolios } from "@/stock-alerts/viz/lists/lists-api"; // viz's lists (plan L4), as alert symbols
import { searchAlertsStream } from "@/stock-alerts/actions/alert-actions";
import { AlertFilterSidebar } from "@/stock-alerts/components/alert-filters/AlertFilterSidebar";
import {
  type AlertFiltersState,
  applyClientFilters,
  needsClientFiltering,
  toServerFilters,
} from "@/stock-alerts/lib/alert-filters";
import { type AlertSortKey, nextAlertSort, sortAlerts } from "@/stock-alerts/lib/alert-sort";
import { DeleteAlertsTable } from "@/stock-alerts/app/alerts/delete/_components/DeleteAlertsTable";
import { DeleteAlertsActionBar } from "@/stock-alerts/app/alerts/delete/_components/DeleteAlertsActionBar";
import { DeleteConfirmDialog } from "@/stock-alerts/app/alerts/delete/_components/DeleteConfirmDialog";
import { Button } from "@/stock-alerts/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  deleteAlertsFiltersAtom,
  deleteAlertsSelectedAtom,
  deleteAlertsPageAtom,
  deleteAlertsSortAtom,
  deleteAlertsConfirmOpenAtom,
  deleteAlertsIsDeletingAtom,
  deleteAlertsIsSelectingAllAtom,
  deleteAlertsProgressAtom,
} from "@/stock-alerts/lib/store/delete-alerts";

const PAGE_SIZE = 100;

export function DeleteAlertsContainer() {
  const store = useStore();
  const bulkDelete = useBulkDeleteAlerts();

  const [filters, setFilters] = useAtom(deleteAlertsFiltersAtom);
  const page = useAtomValue(deleteAlertsPageAtom);
  const setPage = useSetAtom(deleteAlertsPageAtom);
  const [sort, setSort] = useAtom(deleteAlertsSortAtom);
  const setSelected = useSetAtom(deleteAlertsSelectedAtom);
  const setConfirmOpen = useSetAtom(deleteAlertsConfirmOpenAtom);
  const setIsDeleting = useSetAtom(deleteAlertsIsDeletingAtom);
  const setIsSelectingAll = useSetAtom(deleteAlertsIsSelectingAllAtom);
  const setProgress = useSetAtom(deleteAlertsProgressAtom);
  const { data: portfolios } = useListPortfolios();

  // No column here stands for the default order (updated, newest first), so no
  // header shows an arrow until one is clicked. Selection is by id, so sorting
  // never changes what's selected.
  const shownSort = sort.by ? sort : null;
  const onSort = (key: AlertSortKey) => {
    setSort(nextAlertSort(shownSort, key));
    setPage(1);
  };

  // Debounce server filters to avoid spamming on every keystroke
  const tz = useTimeZone();
  const [debouncedFilters, setDebouncedFilters] =
    React.useState<AlertFiltersState>(filters);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedFilters(filters);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [filters, setPage]);

  const portfolioTickers = React.useMemo(
    () =>
      debouncedFilters.portfolioId
        ? portfolios.find((p) => p.portfolioId === debouncedFilters.portfolioId)
            ?.tickers
        : undefined,
    [debouncedFilters.portfolioId, portfolios]
  );

  const serverFilters = React.useMemo(
    () => toServerFilters(debouncedFilters, portfolioTickers, tz),
    [debouncedFilters, portfolioTickers, tz]
  );

  // When a filter can only be evaluated in the browser we must pull every
  // server match up front — filtering one page would hide the rest.
  const hasClientFilters = needsClientFiltering(debouncedFilters);

  const paginated = useSearchAlerts(
    serverFilters,
    page,
    PAGE_SIZE,
    sort,
    !hasClientFilters
  );
  const streamed = useSearchAlertsStream(serverFilters, hasClientFilters);

  // Keep this a stable array reference — the filter memo below is expensive.
  const sourceAlerts = hasClientFilters ? streamed.data : paginated.data?.alerts;
  const alertsLoading = hasClientFilters ? streamed.isLoading : paginated.isLoading;
  const alertsError = hasClientFilters ? streamed.error : paginated.error;
  const isFetching = hasClientFilters ? streamed.isFetching : paginated.isFetching;

  // The server sorts its pages; the browser-filter path sorts its full set here,
  // before paging, with the same rules.
  const filteredAlerts = React.useMemo(() => {
    if (!sourceAlerts) return [];
    const filtered = applyClientFilters(sourceAlerts, debouncedFilters);
    return hasClientFilters ? sortAlerts(filtered, sort) : filtered;
  }, [sourceAlerts, debouncedFilters, hasClientFilters, sort]);

  // Pagination. With client-side filtering the full set is already in memory,
  // so the true match count is the filtered length, not the server's count.
  const serverTotalCount = paginated.data?.totalCount ?? 0;
  const displayAlerts = hasClientFilters
    ? filteredAlerts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : filteredAlerts;
  const totalFiltered = hasClientFilters ? filteredAlerts.length : serverTotalCount;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  /** Select every alert that matches the current filters (one stream when server-paginated). */
  const selectAllFiltered = React.useCallback(async () => {
    if (totalFiltered <= filteredAlerts.length) {
      setSelected(new Set(filteredAlerts.map((a) => a.alertId)));
      return;
    }
    setIsSelectingAll(true);
    try {
      // Run the streamed set through the same client-side filters as the table,
      // so selection can never be a superset of what the user is looking at.
      const alerts = applyClientFilters(
        await searchAlertsStream(serverFilters),
        debouncedFilters
      );
      setSelected(new Set(alerts.map((a) => a.alertId)));
    } finally {
      setIsSelectingAll(false);
    }
  }, [
    serverFilters,
    debouncedFilters,
    totalFiltered,
    filteredAlerts,
    setSelected,
    setIsSelectingAll,
  ]);

  const handleDelete = () => {
    const ids = Array.from(store.get(deleteAlertsSelectedAtom));
    setIsDeleting(true);
    setProgress({ completed: 0, total: ids.length });
    bulkDelete.mutate(
      {
        alertIds: ids,
        onProgress: (completed, total) => setProgress({ completed, total }),
      },
      {
        onSuccess: (deletedCount) => {
          setIsDeleting(false);
          setProgress(null);
          setConfirmOpen(false);
          setSelected(new Set());
          toast.success(
            `Deleted ${deletedCount} alert${deletedCount !== 1 ? "s" : ""}`
          );
        },
        onError: (err) => {
          setIsDeleting(false);
          setProgress(null);
          toast.error(
            err instanceof Error ? err.message : "Failed to delete alerts."
          );
        },
      }
    );
  };

  if (alertsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <p className="text-muted-foreground">Loading alerts...</p>
      </div>
    );
  }

  if (alertsError) {
    return (
      <div className="flex items-center justify-center py-12">
        <p className="text-destructive">
          Failed to load alerts: {alertsError.message}
        </p>
      </div>
    );
  }

  return (
    <div className="flex gap-6">
      {/* Sidebar filters */}
      <div className="w-64 shrink-0">
        <AlertFilterSidebar filters={filters} onChange={setFilters} />
      </div>

      {/* Main content */}
      <div className="flex-1 space-y-4 min-w-0">
        <p className="text-sm text-muted-foreground">
          {totalFiltered} alert{totalFiltered !== 1 ? "s" : ""} found
          {isFetching ? " (loading...)" : ""}
        </p>

        <DeleteAlertsActionBar
          totalFiltered={totalFiltered}
          pageCount={displayAlerts.length}
          onSelectAllFiltered={selectAllFiltered}
        />

        <DeleteAlertsTable alerts={displayAlerts} sort={shownSort} onSort={onSort} />

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              Page {safePage} of {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeftIcon className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRightIcon className="size-4" />
              </Button>
            </div>
          </div>
        )}

        <DeleteConfirmDialog onConfirm={handleDelete} />
      </div>
    </div>
  );
}
