// Ported from stockalert/apps/ui/web/lib/hooks/useAlerts.ts (the Next UI, deleted in P8 Step 5).
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getAlert,
  createAlertWithResult,
  createAlertsBulk,
  updateAlert,
  deleteAlert,
  bulkDeleteAlerts,
  setAlertsPaused,
  searchAlerts,
  searchAlertsStream,
  getDistinctAlertConditions,
} from "@/stock-alerts/actions/alert-actions";
import type { SearchAlertsFilters, CreateAlertInput } from "@/stock-alerts/actions/alert-actions";
import { ALERTS_KEY } from "@/stock-alerts/lib/store/alerts";
import type { AlertSort } from "@/stock-alerts/lib/alert-sort";

export { ALERTS_KEY };

/**
 * Distinct condition expressions across all alerts, grouped by indicator, for
 * the condition-search dropdown. Keyed under ALERTS_KEY so it refreshes whenever
 * alerts are created/deleted (those mutations already invalidate ALERTS_KEY).
 */
export function useAlertConditionOptions() {
  return useQuery({
    queryKey: [...ALERTS_KEY, "condition-options"],
    queryFn: getDistinctAlertConditions,
    staleTime: 60_000,
  });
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
    // The action returns a rejection as `error` (a thrown Server Action error
    // loses its message in production); rethrow here so callers' toasts show it.
    mutationFn: async (data: CreateAlertInput) => {
      const { alert, error } = await createAlertWithResult(data);
      if (error) throw new Error(error);
      return alert;
    },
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

/** Server-side filtered, sorted + paginated alert search (/alerts and the delete page). */
export function useSearchAlerts(
  filters: SearchAlertsFilters,
  page: number,
  pageSize: number,
  sort: AlertSort,
  enabled = true
) {
  return useQuery({
    queryKey: [...SEARCH_ALERTS_KEY, filters, sort, page, pageSize],
    queryFn: () => searchAlerts(filters, page, pageSize, sort),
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

/** Pause or resume alerts (alert-actions setAlertsPaused); every alert list reloads after. */
export function useSetAlertsPaused() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ alertIds, paused }: { alertIds: string[]; paused: boolean }) => setAlertsPaused(alertIds, paused),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    },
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
