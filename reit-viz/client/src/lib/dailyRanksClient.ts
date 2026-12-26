// Daily Ranks — the page's reads and writes (server/dailyRanks). Lists come from the nightly job;
// nothing here scores anything.
import { useQuery } from "@tanstack/react-query";
import { API_BASE, queryClient } from "@/lib/queryClient";
import type { DailyHistory, DailyLatest, DailyRanksList, DailySetupInfo } from "@/lib/dailyRanksApi";
import { type DailyGroup, type DailySetupSpec } from "@/lib/dailyRank";
import { groupKey, type DailyPlaces } from "@/lib/dailyPlaces";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";

const ROOT = "/api/daily-ranks";

/** The server's own sentence on a refusal, not "400: {…}". */
async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j: any = null;
  try { j = JSON.parse(text); } catch { /* an older server answers with the page */ }
  if (!r.ok || !j) throw new Error(j?.error ?? (r.ok ? "this server has no Daily Ranks yet" : `the server said ${r.status}`));
  return j as T;
}

export const isBusy = (l: DailyRanksList | undefined): boolean => !!l && (l.state.running != null || l.state.queued.length > 0);

/** Every saved list; asked again every few seconds while one is being made, else once a minute. */
export const useDailySetups = () =>
  useQuery<DailyRanksList>({ queryKey: [ROOT], queryFn: () => call("GET", ROOT), refetchInterval: (q) => (isBusy(q.state.data) ? 2500 : 60_000), refetchOnWindowFocus: true, staleTime: 2000 });

/** What says a stored list has changed; the Book and Vs models hold a PlaceList, which has no run status. */
type Stamped = Pick<DailySetupInfo, "id" | "hash" | "date" | "lists"> & { last?: DailySetupInfo["last"] };
const stamp = (s: Stamped | null | undefined) => [s?.hash ?? "", s?.last?.at ?? "", s?.date ?? "", s?.lists ?? 0];
export const useDailyLatest = (s: DailySetupInfo | null) =>
  useQuery<DailyLatest>({ queryKey: [ROOT, "latest", s?.id ?? 0, ...stamp(s)], queryFn: () => call("GET", `${ROOT}/setups/${s!.id}/latest`), enabled: !!s, placeholderData: (prev) => (prev?.setup.id === s?.id && prev?.setup.hash === s?.hash ? prev : undefined) });
export const useDailyHistory = (s: Stamped | null, on = true) =>
  useQuery<DailyHistory>({ queryKey: [ROOT, "history", s?.id ?? 0, ...stamp(s)], queryFn: () => call("GET", `${ROOT}/setups/${s!.id}/history`), enabled: !!s && on });

/** How many names "Whole workbook" ranks: without the ones you've hidden, as the nightly run reads it. */
export const useWorkbookCount = (): number =>
  useQuery<number>({ queryKey: [ROOT, "workbook-count"], queryFn: async () => (await fetchWorkbookTickers()).length, staleTime: 60_000 }).data ?? 0;

/** Every saved list's newest places, for the pages that show a name's daily rank. */
export const useDailyPlaces = () =>
  useQuery<DailyPlaces>({ queryKey: [ROOT, "places"], queryFn: () => call("GET", `${ROOT}/places`), staleTime: 60_000, refetchOnWindowFocus: true, retry: false });

const refresh = () => queryClient.invalidateQueries({ queryKey: [ROOT] });
export async function saveSetup(v: { id?: number; name?: string; spec?: DailySetupSpec; enabled?: boolean }): Promise<DailySetupInfo> {
  const { id, ...body } = v;
  const r = await call<{ setup: DailySetupInfo }>("POST", `${ROOT}/setups${id ? `/${id}` : ""}`, body);
  await refresh();
  return r.setup;
}
export async function deleteSetup(id: number): Promise<void> { await call("DELETE", `${ROOT}/setups/${id}`); await refresh(); }
export async function runSetupNow(id: number): Promise<void> { await call("POST", `${ROOT}/setups/${id}/run`, {}); await refresh(); }

// ── Words: lib/dailyRanksWords.ts (pure, so the connector reads them too) ──
export { closeDay, listProof, monthYear, pct, proofOf, signed, sizingSentence, t1, testSentence, type Proof } from "@/lib/dailyRanksWords";

export { groupOfKey } from "@/lib/dailyPlaces";
export const keyOfGroup = (g: DailyGroup | null): string => (g ? groupKey(g) : "");
