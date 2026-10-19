// Data-source mode (docs/data-source-modes-plan.md): the server holds a
// Bloomberg dataset and a FactSet dataset and serves one at a time
// (server/dataMode.ts). Everything the app shows comes from the active mode;
// switching reloads the page so nothing from the other mode stays in memory.
import { API_BASE } from "@/lib/queryClient";
import { clearAllCaches } from "@/lib/dataService";

export type DataMode = "bloomberg" | "factset";
export const DATA_MODES: DataMode[] = ["bloomberg", "factset"];
export const DATA_MODE_LABEL: Record<DataMode, string> = { bloomberg: "Bloomberg", factset: "FactSet" };

export interface DataModeStatus {
  active: DataMode;
  modes: Record<DataMode, { tickers: number; lastDate: string | null; updatedAt: string | null }>;
}

export const isDataMode = (v: unknown): v is DataMode => v === "bloomberg" || v === "factset";

// The mode this page loaded its data in (first status read). An upload into the
// other mode switches the server; the page then reloads to follow it.
let pageMode: DataMode | null = null;
let inflight: Promise<DataModeStatus | null> | null = null;

export function fetchDataModeStatus(force = false): Promise<DataModeStatus | null> {
  if (inflight && !force) return inflight;
  inflight = fetch(`${API_BASE || ""}/api/data-mode`)
    .then(async (r) => {
      const j = r.ok ? await r.json() : null;
      if (!j || !isDataMode(j.active)) return null;
      if (!pageMode) pageMode = j.active;
      return j as DataModeStatus;
    })
    .catch(() => null);
  return inflight;
}

export const getPageDataMode = (): DataMode | null => pageMode;

/** Ask the server to switch, then reload into the new mode. */
export async function switchDataMode(mode: DataMode): Promise<void> {
  const r = await fetch(`${API_BASE || ""}/api/data-mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `Couldn't switch to ${DATA_MODE_LABEL[mode]} (HTTP ${r.status})`);
  reloadIntoMode();
}

/** After an upload: if the server is now in a different mode than this page
 *  loaded, reload so every page shows the new mode's data. Returns the new
 *  status when a reload was scheduled. */
export async function followServerDataMode(delayMs = 1500): Promise<DataModeStatus | null> {
  const s = await fetchDataModeStatus(true);
  if (!s || !pageMode || s.active === pageMode) return null;
  setTimeout(reloadIntoMode, delayMs);
  return s;
}

function reloadIntoMode(): void {
  try { clearAllCaches(); } catch { /* reload clears memory anyway */ }
  window.location.reload();
}
