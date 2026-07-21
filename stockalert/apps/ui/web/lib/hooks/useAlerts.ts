"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import {
  getAlert,
  createAlert,
  createAlertsBulk,
  updateAlert,
  deleteAlert,
  bulkDeleteAlerts,
  searchAlerts,
  searchAlertsStream,
} from "@/actions/alert-actions";
import type { SearchAlertsFilters } from "@/actions/alert-actions";
import {
  ALERTS_KEY,
  alertsPaginatedQueryAtom,
} from "@/lib/store/alerts";

export { ALERTS_KEY };

/** Thin wrapper around alertsPaginatedQueryAtom; returns same shape as useQuery for drop-in use in the alerts page. */
export function useAlertsPaginated() {
  const [result] = useAtom(alertsPaginatedQueryAtom);
  return {
    data: result.data,
    isLoading: result.isPending,
    error: result.error,
    isError: result.isError,
    isFetching: result.isFetching,
    refetch: result.refetch,
  };
}

export function useAlert(alertId: string) {
  return useQuery({
    queryKey: [...ALERTS_KEY, alertId],
    queryFn: () => getAlert(alertId),
    enabled: !!alertId,
  });
}

export function useCreateAlert() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createAlert,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    },
  });
}

export function useCreateAlertsBulk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      shared,
      items,
    }: {
      shared: Parameters<typeof createAlertsBulk>[0];
      items: Parameters<typeof createAlertsBulk>[1];
    }) => createAlertsBulk(shared, items),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    },
  });
}

export function useUpdateAlert() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateAlert,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
      if (data) {
        queryClient.setQueryData([...ALERTS_KEY, data.alertId], data);
      }
    },
  });
}

const SEARCH_ALERTS_KEY = [...ALERTS_KEY, "search"] as const;

/** Server-side filtered + paginated alert search (e.g. delete page). */
export function useSearchAlerts(
  filters: SearchAlertsFilters,
  page: number,
  pageSize: number,
  enabled = true
) {
  return useQuery({
    queryKey: [...SEARCH_ALERTS_KEY, filters, page, pageSize],
    queryFn: () => searchAlerts(filters, page, pageSize),
    placeholderData: (prev) => prev,
    enabled,
  });
}

/**
 * Every alert matching the server filters, in one streamed request.
 *
 * Needed when a filter can only be evaluated in the browser (market-data /
 * RBICS joins), since paginating server-side would filter a 100-row window and
 * silently hide the rest of the matches.
 */
export function useSearchAlertsStream(
  filters: SearchAlertsFilters,
  enabled: boolean
) {
  return useQuery({
    queryKey: [...SEARCH_ALERTS_KEY, "stream", filters],
    queryFn: () => searchAlertsStream(filters),
    placeholderData: (prev) => prev,
    enabled,
  });
}

export function useDeleteAlert() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteAlert,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    },
  });
}

/**
 * Ids per BulkDeleteAlerts call. A UUID costs ~38 bytes on the wire, so 1000 ids
 * is ~38 KB — well under the Next.js Server Action body limit (1 MB by default)
 * and small enough that each call finishes inside Envoy's 30s alert-route timeout.
 */
export const BULK_DELETE_CHUNK_SIZE = 1000;

export type BulkDeleteVars = {
  alertIds: string[];
  onProgress?: (completed: number, total: number) => void;
};

export function useBulkDeleteAlerts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ alertIds, onProgress }: BulkDeleteVars) => {
      let deleted = 0;
      for (let i = 0; i < alertIds.length; i += BULK_DELETE_CHUNK_SIZE) {
        const chunk = alertIds.slice(i, i + BULK_DELETE_CHUNK_SIZE);
        deleted += await bulkDeleteAlerts(chunk);
        onProgress?.(Math.min(i + chunk.length, alertIds.length), alertIds.length);
      }
      return deleted;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    },
  });
}
