"use client";

import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Button } from "@/components/ui/button";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { AlertFilterSidebar } from "@/components/alert-filters/AlertFilterSidebar";
import {
  useSearchAlerts,
  useSearchAlertsStream,
} from "@/lib/hooks/useAlerts";
import { usePortfoliosList } from "@/lib/hooks/usePortfolios";
import {
  applyClientFilters,
  countActiveFilters,
  needsClientFiltering,
  toServerFilters,
} from "@/lib/alert-filters";
import {
  type AlertSortKey,
  UPDATED_NEWEST_FIRST,
  nextAlertSort,
  sortAlerts,
} from "@/lib/alert-sort";
import {
  alertsFiltersAtom,
  alertsPageAtom,
  alertsPageSizeAtom,
  alertsSortAtom,
} from "@/lib/store/alerts";
import { AlertsTable } from "./AlertsTable";
import { AlertsPagination } from "./AlertsPagination";
import { AlertsLoading } from "./AlertsLoading";
import { AlertsError } from "./AlertsError";
import { AlertsEmpty } from "./AlertsEmpty";

export function AlertsContainer() {
  const [filters, setFilters] = useAtom(alertsFiltersAtom);
  const page = useAtomValue(alertsPageAtom);
  const setPage = useSetAtom(alertsPageAtom);
  const pageSize = useAtomValue(alertsPageSizeAtom);
  const [sort, setSort] = useAtom(alertsSortAtom);
  const { data: portfolios = [] } = usePortfoliosList();

  // The default order is updated, newest first, so that's what the headers show.
  const shownSort = sort.by ? sort : UPDATED_NEWEST_FIRST;
  const onSort = (key: AlertSortKey) => {
    setSort(nextAlertSort(shownSort, key));
    setPage(1);
  };

  // Debounce filter changes so typing doesn't spam the server.
  const [debounced, setDebounced] = React.useState(filters);
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(filters);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [filters, setPage]);

  const portfolioTickers = React.useMemo(
    () =>
      debounced.portfolioId
        ? portfolios.find((p) => p.portfolioId === debounced.portfolioId)?.tickers
        : undefined,
    [debounced.portfolioId, portfolios]
  );

  const serverFilters = React.useMemo(
    () => toServerFilters(debounced, portfolioTickers),
    [debounced, portfolioTickers]
  );

  const hasClientFilters = needsClientFiltering(debounced);
  const paginated = useSearchAlerts(serverFilters, page, pageSize, sort, !hasClientFilters);
  const streamed = useSearchAlertsStream(serverFilters, hasClientFilters);

  const sourceAlerts = hasClientFilters ? streamed.data : paginated.data?.alerts;
  const isLoading = hasClientFilters ? streamed.isLoading : paginated.isLoading;
  const error = hasClientFilters ? streamed.error : paginated.error;
  const isFetching = hasClientFilters ? streamed.isFetching : paginated.isFetching;

  // The server sorts its pages; the browser-filter path sorts its full set here,
  // before paging, with the same rules.
  const filteredAlerts = React.useMemo(() => {
    if (!sourceAlerts) return [];
    const filtered = applyClientFilters(sourceAlerts, debounced);
    return hasClientFilters ? sortAlerts(filtered, sort) : filtered;
  }, [sourceAlerts, debounced, hasClientFilters, sort]);

  const serverTotalCount = paginated.data?.totalCount ?? 0;
  const displayAlerts = hasClientFilters
    ? filteredAlerts.slice((page - 1) * pageSize, page * pageSize)
    : filteredAlerts;
  const totalCount = hasClientFilters ? filteredAlerts.length : serverTotalCount;
  const hasNextPage = hasClientFilters
    ? page * pageSize < filteredAlerts.length
    : (paginated.data?.hasNextPage ?? false);

  const activeCount = countActiveFilters(debounced);

  return (
    <div className="flex gap-6">
      <div className="w-64 shrink-0">
        <AlertFilterSidebar filters={filters} onChange={setFilters} />
      </div>

      <div className="flex-1 min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {isLoading
              ? "Loading…"
              : `${totalCount.toLocaleString()} alert${totalCount !== 1 ? "s" : ""}`}
            {activeCount > 0 && !isLoading ? ` · ${activeCount} filter${activeCount !== 1 ? "s" : ""} active` : ""}
            {isFetching && !isLoading ? " · updating…" : ""}
          </p>
          <Button asChild size="sm">
            <Link href="/alerts/add">
              <PlusIcon className="size-4" /> Add alert
            </Link>
          </Button>
        </div>

        {isLoading && <AlertsLoading />}
        {!isLoading && error && <AlertsError message={error.message} />}
        {!isLoading && !error && totalCount === 0 && (
          <AlertsEmpty
            searchQuery={debounced.searchText.trim() || undefined}
          />
        )}
        {!isLoading && !error && totalCount > 0 && (
          <>
            <AlertsTable alerts={displayAlerts} sort={shownSort} onSort={onSort} />
            <AlertsPagination totalCount={totalCount} hasNextPage={hasNextPage} />
          </>
        )}
      </div>
    </div>
  );
}
