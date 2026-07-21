"use client";

import * as React from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { toast } from "sonner";
import {
  useSearchAlerts,
  useSearchAlertsStream,
  useBulkDeleteAlerts,
} from "@/lib/hooks/useAlerts";
import { searchAlertsStream } from "@/actions/alert-actions";
import type { AlertData, SearchAlertsFilters } from "@/actions/alert-actions";
import { DeleteAlertsFilters } from "./DeleteAlertsFilters";
import { DeleteAlertsTable } from "./DeleteAlertsTable";
import { DeleteAlertsActionBar } from "./DeleteAlertsActionBar";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import type { DeleteAlertsFiltersState } from "./types";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  deleteAlertsFiltersAtom,
  deleteAlertsSelectedAtom,
  deleteAlertsPageAtom,
  deleteAlertsConfirmOpenAtom,
  deleteAlertsIsDeletingAtom,
  deleteAlertsIsSelectingAllAtom,
  deleteAlertsProgressAtom,
} from "@/lib/store/delete-alerts";

const PAGE_SIZE = 100;

/**
 * True when the visible result set can't be produced by the server alone, so
 * every match has to be fetched and filtered in the browser.
 *
 * Market-data (RBICS / asset type / ETF) filters used to land here, which meant
 * pulling every alert into the browser to join against stock_metadata. They are
 * now resolved in SQL, leaving only the two residual text cases the request
 * shape can't express: `nameSearch` alongside `searchText` (only one becomes
 * the server `search` term) and `conditionSearch` alongside a `conditionType`
 * (only one becomes the server `conditionSearch`).
 */
function needsClientFiltering(filters: DeleteAlertsFiltersState): boolean {
  if (filters.nameSearch.trim() && filters.searchText.trim()) return true;
  if (filters.conditionType !== "All" && filters.conditionSearch.trim()) return true;
  return false;
}

/** Build the server-side filter object from the full filter state. */
function toServerFilters(filters: DeleteAlertsFiltersState): SearchAlertsFilters {
  const conditionSearch =
    filters.conditionType !== "All"
      ? filters.conditionType
      : filters.conditionSearch.trim() || undefined;

  const search = filters.searchText.trim() || filters.nameSearch.trim() || undefined;

  const list = (values: string[]) => (values.length > 0 ? values : undefined);

  return {
    search,
    exchanges: list(filters.exchanges),
    timeframes: list(filters.timeframes),
    countries: list(filters.countries),
    triggeredFilter:
      filters.triggeredFilter !== "All" ? filters.triggeredFilter : undefined,
    conditionSearch,
    // Market-data filters — joined to stock_metadata by the alert service.
    assetTypes: filters.assetType !== "All" ? [filters.assetType] : undefined,
    economies: list(filters.economies),
    sectors: list(filters.sectors),
    subsectors: list(filters.subsectors),
    industryGroups: list(filters.industryGroups),
    industries: list(filters.industries),
    subindustries: list(filters.subindustries),
    etfIssuers: list(filters.issuers),
    assetClasses: list(filters.assetClasses),
    etfFocuses: list(filters.focuses),
    etfNiches: list(filters.niches),
  };
}

function extractConditionText(conditions: unknown): string {
  if (!Array.isArray(conditions)) return "";
  const parts: string[] = [];
  for (const c of conditions) {
    if (c && typeof c === "object" && "conditions" in c) {
      parts.push(String((c as { conditions: string }).conditions));
    }
  }
  return parts.join(" | ");
}

/**
 * Residual text filters the request shape can't express server-side. Market-data
 * filtering is done in SQL — see needsClientFiltering.
 */
function applyClientFilters(
  alerts: AlertData[],
  filters: DeleteAlertsFiltersState
): AlertData[] {
  let result = alerts;

  const nameQ = filters.nameSearch.trim().toLowerCase();
  const searchQ = filters.searchText.trim();
  if (nameQ && searchQ) {
    result = result.filter((a) => a.name.toLowerCase().includes(nameQ));
  }

  const condQ = filters.conditionSearch.trim().toLowerCase();
  if (filters.conditionType !== "All" && condQ) {
    result = result.filter((a) => {
      const text = extractConditionText(a.conditions).toLowerCase();
      return text.includes(condQ);
    });
  }

  return result;
}

export function DeleteAlertsContainer() {
  const store = useStore();
  const bulkDelete = useBulkDeleteAlerts();

  const filters = useAtomValue(deleteAlertsFiltersAtom);
  const page = useAtomValue(deleteAlertsPageAtom);
  const setPage = useSetAtom(deleteAlertsPageAtom);
  const setSelected = useSetAtom(deleteAlertsSelectedAtom);
  const setConfirmOpen = useSetAtom(deleteAlertsConfirmOpenAtom);
  const setIsDeleting = useSetAtom(deleteAlertsIsDeletingAtom);
  const setIsSelectingAll = useSetAtom(deleteAlertsIsSelectingAllAtom);
  const setProgress = useSetAtom(deleteAlertsProgressAtom);

  // Debounce server filters to avoid spamming on every keystroke
  const [debouncedFilters, setDebouncedFilters] =
    React.useState<DeleteAlertsFiltersState>(filters);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedFilters(filters);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [filters, setPage]);

  const serverFilters = React.useMemo(
    () => toServerFilters(debouncedFilters),
    [debouncedFilters]
  );

  // When a filter can only be evaluated in the browser we must pull every
  // server match up front — filtering one page would hide the rest.
  const hasClientFilters = needsClientFiltering(debouncedFilters);

  const paginated = useSearchAlerts(
    serverFilters,
    page,
    PAGE_SIZE,
    !hasClientFilters
  );
  const streamed = useSearchAlertsStream(serverFilters, hasClientFilters);

  // Keep this a stable array reference — the filter memo below is expensive.
  const sourceAlerts = hasClientFilters ? streamed.data : paginated.data?.alerts;
  const alertsLoading = hasClientFilters ? streamed.isLoading : paginated.isLoading;
  const alertsError = hasClientFilters ? streamed.error : paginated.error;
  const isFetching = hasClientFilters ? streamed.isFetching : paginated.isFetching;

  const filteredAlerts = React.useMemo(() => {
    if (!sourceAlerts) return [];
    return applyClientFilters(sourceAlerts, debouncedFilters);
  }, [sourceAlerts, debouncedFilters]);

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
    bulkDelete.mutate({
      alertIds: ids,
      onProgress: (completed, total) => setProgress({ completed, total }),
    }, {
      onSuccess: (deletedCount) => {
        setIsDeleting(false);
        setProgress(null);
        setConfirmOpen(false);
        setSelected(new Set());
        toast.success(`Deleted ${deletedCount} alert${deletedCount !== 1 ? "s" : ""}`);
      },
      onError: (err) => {
        setIsDeleting(false);
        setProgress(null);
        toast.error(err instanceof Error ? err.message : "Failed to delete alerts.");
      },
    });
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
        <DeleteAlertsFilters />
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

        <DeleteAlertsTable alerts={displayAlerts} />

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
