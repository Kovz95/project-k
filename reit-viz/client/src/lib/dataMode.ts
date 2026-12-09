// Data-source mode (docs/data-source-modes-plan.md): the server holds a
// Bloomberg dataset and a FactSet dataset and serves one at a time
// (server/dataMode.ts). Everything the app shows comes from the active mode;
// switching reloads the page so nothing from the other mode stays in memory.
import { API_BASE } from "@/lib/queryClient";
import { rememberDataMode, BOOT_DATA_MODE } from "@/lib/dataModeBoot";

export type DataMode = "bloomberg" | "factset";
export const DATA_MODES: DataMode[] = ["bloomberg", "factset"];
export const DATA_MODE_LABEL: Record<DataMode, string> = { bloomberg: "Bloomberg", factset: "FactSet" };

export interface DataModeStatus {
  active: DataMode;
  modes: Record<DataMode, { tickers: number; lastDate: string | null; updatedAt: string | null }>;
}

export const isDataMode = (v: unknown): v is DataMode => v === "bloomberg" || v === "factset";

/** Label of a saved item's mode when it isn't the mode this page shows (untagged = Bloomberg), else null. */
export function foreignModeLabel(mode: unknown): string | null {
  const m: DataMode = isDataMode(mode) ? mode : "bloomberg";
  return m === BOOT_DATA_MODE ? null : DATA_MODE_LABEL[m];
}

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
  await setServerDataMode(mode);
  reloadIntoMode(mode);
}

/** Switch the server and remember the mode for the next boot, without
 *  reloading — for a caller that reloads itself (e.g. a parked workspace load). */
export async function setServerDataMode(mode: DataMode): Promise<void> {
  const r = await fetch(`${API_BASE || ""}/api/data-mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `Couldn't switch to ${DATA_MODE_LABEL[mode]} (HTTP ${r.status})`);
  rememberDataMode(mode);
}

/** After an upload: if the server is now in a different mode than this page
 *  loaded, reload so every page shows the new mode's data. Returns the new
 *  status when a reload was scheduled. */
export async function followServerDataMode(delayMs = 1500): Promise<DataModeStatus | null> {
  const s = await fetchDataModeStatus(true);
  if (!s || !pageMode || s.active === pageMode) return null;
  setTimeout(() => reloadIntoMode(s.active), delayMs);
  return s;
}

// The reload drops every in-memory cache; browser caches (IndexedDB, saved
// results) are kept per mode, so the mode being left keeps its warm copy.
// A tab left open while the mode was switched elsewhere (another computer, or
// another tab) would keep its old storage names and show the new mode's data
// under them. Re-check the server when the tab is shown again, and every few
// minutes while it is visible; reload into the server's mode when it moved —
// unless an upload is running from this tab.
let uploadBusy = false;
export const setUploadBusy = (b: boolean): void => { uploadBusy = b; };
export const isUploadBusy = (): boolean => uploadBusy;
export function startDataModeWatch(intervalMs = 5 * 60_000): void {
  const check = () => {
    if (document.visibilityState !== "visible" || uploadBusy) return;
    fetchDataModeStatus(true).then((s) => {
      if (s && pageMode && s.active !== pageMode) reloadIntoMode(s.active);
    });
  };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
  setInterval(check, intervalMs);
}

function reloadIntoMode(mode: DataMode): void {
  // The next boot reads this to pick the mode's storage names (lib/dataModeBoot.ts).
  rememberDataMode(mode);
  window.location.reload();
}
