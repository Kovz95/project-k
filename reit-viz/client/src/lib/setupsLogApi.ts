// Client side of the Setups monthly log (server/setupsLog, docs/pair-setups-log.md).
import { API_BASE } from "@/lib/queryClient";
import type { SetupsLogInfo, SetupsLogEntry, SetupsLogSpec, SetupsLogState } from "@/lib/setupsLog";

async function call<T = any>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!(r.headers.get("content-type") || "").includes("application/json")) throw new Error("This server doesn't have the Setups log yet");
  const j = await r.json();
  if (!r.ok || j?.error) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j as T;
}

export const listSetupsLogs = () => call<{ logs: SetupsLogInfo[]; state: SetupsLogState }>("GET", "/api/setups-log");
export const listSetupsLogEntries = (id: number) => call<{ entries: SetupsLogEntry[] }>("GET", `/api/setups-log/${id}/entries`);
export const createSetupsLog = (spec: SetupsLogSpec, name?: string) => call<{ log: SetupsLogInfo; existing: boolean; state: SetupsLogState }>("POST", "/api/setups-log", { spec, name });
export const updateSetupsLog = (id: number, patch: { name?: string; active?: boolean }) => call<{ log: SetupsLogInfo }>("POST", `/api/setups-log/${id}/update`, patch);
export const deleteSetupsLog = (id: number) => call("POST", `/api/setups-log/${id}/delete`);
/** Log any due month-end now (what the nightly does). */
export const checkSetupsLogsNow = () => call<{ started: boolean; state: SetupsLogState }>("POST", "/api/setups-log/run", {});
