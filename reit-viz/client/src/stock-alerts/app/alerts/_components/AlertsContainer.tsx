// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsContainer.tsx (the Next UI, deleted in P8 Step 5).
import { useTimeZone } from "@/lib/timeZone";
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Button } from "@/stock-alerts/components/ui/button";
import { FilterIcon, PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { isPhoneApp } from "@/lib/phoneApp";
import Link from "@/stock-alerts/lib/nav";
import { AlertFilterSidebar } from "@/stock-alerts/components/alert-filters/AlertFilterSidebar";
import {
  useSearchAlerts,
  useSearchAlertsStream,
} from "@/stock-alerts/lib/hooks/useAlerts";
import { useListPortfolios } from "@/stock-alerts/viz/lists/lists-api"; // viz's lists (plan L4), as alert symbols
import {
  applyClientFilters,
  countActiveFilters,
  needsClientFiltering,
  toServerFilters,
} from "@/stock-alerts/lib/alert-filters";
import {
  type AlertSortKey,
  UPDATED_NEWEST_FIRST,
  nextAlertSort,
  sortAlerts,
} from "@/stock-alerts/lib/alert-sort";
import {
  alertsFiltersAtom,
  alertsPageAtom,
  alertsPageSizeAtom,
  alertsSortAtom,
} from "@/stock-alerts/lib/store/alerts";
import { AlertsTable } from "@/stock-alerts/app/alerts/_components/AlertsTable";
import { AlertsPagination } from "@/stock-alerts/app/alerts/_components/AlertsPagination";
import { AlertsLoading } from "@/stock-alerts/app/alerts/_components/AlertsLoading";
import { AlertsError } from "@/stock-alerts/app/alerts/_components/AlertsError";
import { AlertsEmpty } from "@/stock-alerts/app/alerts/_components/AlertsEmpty";

export function AlertsContainer() {
  const [filters, setFilters] = useAtom(alertsFiltersAtom);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const page = useAtomValue(alertsPageAtom);
  const setPage = useSetAtom(alertsPageAtom);
  const pageSize = useAtomValue(alertsPageSizeAtom);
  const [sort, setSort] = useAtom(alertsSortAtom);
  const { data: portfolios } = useListPortfolios();

  // The default order is updated, newest first, so that's what the headers show.
  const shownSort = sort.by ? sort : UPDATED_NEWEST_FIRST;
  const onSort = (key: AlertSortKey) => {
    setSort(nextAlertSort(shownSort, key));
    setPage(1);
  };

  // Debounce filter changes so typing doesn't spam the server.
  const tz = useTimeZone();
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
    () => toServerFilters(debounced, portfolioTickers, tz),
    [debounced, portfolioTickers, tz]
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
    <div className={cn("flex gap-6", isPhoneApp && "flex-col gap-3")}>
      {isPhoneApp ? (
        // The phone app (docs/phone-app-plan.md): the filters fold away above the list.
        <div className="space-y-3">
          <Button size="sm" variant="outline" onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen} data-testid="phone-alert-filters">
            <FilterIcon className="size-4" />
            Filters{activeCount > 0 ? ` (${activeCount})` : ""}
          </Button>
          {filtersOpen && <AlertFilterSidebar filters={filters} onChange={setFilters} />}
        </div>
      ) : (
        <div className="w-64 shrink-0">
          <AlertFilterSidebar filters={filters} onChange={setFilters} />
        </div>
      )}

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
