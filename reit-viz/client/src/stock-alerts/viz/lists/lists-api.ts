// viz's lists for the Stock Alerts section (docs/valuation-alerts-and-lists-plan.md, L4): `/api/lists` and the
// routes beside it (server/lists/). The webhook is never read here: the alert app keeps it, and answers only
// whether one is set.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { reloadSavedBaskets } from "@/lib/useBaskets";
import type { SavedList } from "@shared/lists";
import { pickedLists, type ImportCounts, type ListsAnswer, type PickedList, type SimilarPair } from "./lists-model";

export const LISTS_KEY = ["viz-lists"] as const;

const getJson = async <T,>(url: string): Promise<T> => (await apiRequest("GET", url)).json() as Promise<T>;
const postJson = async <T,>(url: string, body: unknown): Promise<T> => (await apiRequest("POST", url, body)).json() as Promise<T>;

/** apiRequest's "502: {json}" → the server's own reason. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  const at = m.indexOf("{");
  if (at >= 0) {
    try { const j = JSON.parse(m.slice(at)); if (typeof j?.error === "string") return j.error; } catch { /* not JSON */ }
  }
  return m;
}

/** Every saved list, the Book's three and the auto baskets (built on the server, read-only), with each member's alert
 *  symbol. */
export function useVizLists() {
  return useQuery({ queryKey: [...LISTS_KEY], queryFn: () => getJson<ListsAnswer>("/api/lists?book=1&auto=1"), staleTime: 60_000 });
}

/** The lists as the alert pages' pickers use them (alert symbols). Shaped as `useQuery`'s answer. */
export function useListPortfolios(): { data: PickedList[]; isLoading: boolean; error: unknown } {
  const q = useVizLists();
  const data = React.useMemo(() => pickedLists(q.data), [q.data]);
  return { data, isLoading: q.isLoading, error: q.error };
}

export interface AlertStatus {
  on: boolean;
  lists: Record<string, { webhookSet: boolean; members: number; pairs: number }> | null;
  alertOwn: number | null;
  portfolioWritesRefused: boolean | null;
  error: string | null;
}

/** Each list's row in the alert app's copy (whether a webhook is set), and how many portfolios are left to import. */
export function useAlertStatus() {
  return useQuery({ queryKey: [...LISTS_KEY, "alert-status"], queryFn: () => getJson<AlertStatus>("/api/lists/alert-status"), staleTime: 30_000 });
}

export function useSimilarLists() {
  return useQuery({ queryKey: [...LISTS_KEY, "similar"], queryFn: () => getJson<{ pairs: SimilarPair[]; over: number }>("/api/lists/similar"), staleTime: 60_000 });
}

/** After any write: this section's queries and the Baskets page's store read again. */
function useRefreshLists() {
  const qc = useQueryClient();
  return React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: LISTS_KEY });
    void reloadSavedBaskets();
  }, [qc]);
}

export function useSaveList() {
  const refresh = useRefreshLists();
  return useMutation({ mutationFn: (l: SavedList) => postJson<{ list: SavedList }>("/api/lists", l), onSuccess: refresh });
}

export function useDeleteList() {
  const refresh = useRefreshLists();
  return useMutation({ mutationFn: (id: string) => postJson<{ deleted: boolean }>(`/api/lists/${encodeURIComponent(id)}/delete`, {}), onSuccess: refresh });
}

export function useSetListAlerts() {
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => postJson<{ enabled: boolean }>(`/api/lists/${encodeURIComponent(id)}/alerts`, { enabled }),
    onSuccess: refresh,
  });
}

/** Sets ("" clears) a list's webhook in the alert app. The answer is only whether one is set. */
export function useSetListWebhook() {
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: ({ id, url }: { id: string; url: string }) => postJson<{ webhookSet: boolean }>(`/api/lists/${encodeURIComponent(id)}/webhook`, { url }),
    onSuccess: refresh,
  });
}

export function useMergeLists() {
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: (b: { imported: string; other: string; name: string; members: "imported" | "other" | "both" }) => postJson<{ list: SavedList }>("/api/lists/merge", b),
    onSuccess: refresh,
  });
}

export function useKeepBoth() {
  const refresh = useRefreshLists();
  return useMutation({ mutationFn: (b: { imported: string; other: string }) => postJson<object>("/api/lists/keep-both", b), onSuccess: refresh });
}

export interface ImportAnswer extends ImportCounts {
  dryRun: boolean;
  written?: number;
  adopt?: { adopted: number; already: number; missing: number; alertLeft: number; portfolioWritesRefused: boolean };
  copyNow?: string;
}

/** The import's dry run: counts only, nothing written (a GET). */
export const importDryRun = (): Promise<ImportAnswer> => getJson<ImportAnswer>("/api/lists/import-portfolios");

export function useRunImport() {
  const refresh = useRefreshLists();
  return useMutation({ mutationFn: () => postJson<ImportAnswer>("/api/lists/import-portfolios", { dryRun: false }), onSuccess: refresh });
}
