/**
 * AutoSaveManager — always-mounted component at the App level that keeps the
 * __autosave__ workspace in sync with ALL tab/page state, and applies a
 * workspace on boot.
 *
 * Boot: if a named workspace load is pending (WorkspaceManager parks it in
 * sessionStorage and reloads — see lib/workspaceIO.ts), that workspace is
 * applied to the fresh app; otherwise the newest __autosave__ row is. Either
 * way every page then restores from the cache when it mounts.
 *
 * Save: a 3 s poll writes { v, tabs, universe, fundamentalSheets } when the tab
 * cache, the universe filters or the uploaded sheets changed. Only the browser
 * tab the user last focused autosaves, so two open tabs can't overwrite each
 * other's work every 3 s.
 */
import { useEffect, useRef, useState } from "react";
import { useWorkspaceContext } from "@/lib/workspaceContext";
import { useUniverse } from "@/lib/universeContext";
import { useUpload } from "@/lib/uploadContext";
import { apiRequest, API_BASE } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";
import {
  WORKSPACE_VERSION, normalizeWorkspaceState, slimTabs, takePendingWorkspaceLoad,
  setWallsOffer, wallsDiffer, setCachedWorkspaceList, type WorkspaceListItem,
} from "@/lib/workspaceIO";
import { loadWalls } from "@/lib/walls";

const AUTOMATED_NO_AUTOSAVE: boolean = (() => {
  try {
    return typeof navigator !== "undefined" && navigator.webdriver === true &&
      localStorage.getItem("reit-viz:allow-automated-autosave") !== "1";
  } catch {
    return false;
  }
})();

const isDeployed = API_BASE !== "";

// Module-level flags survive HMR / component re-mounts within the same page session
let _autoloadAttempted = false;
let _autosaveId: number | null = null;

// Autosave ownership: the most recently focused browser tab saves.
const OWNER_KEY = "reit-viz:autosave-owner";
const TAB_ID = Math.random().toString(36).slice(2);
function claimOwnership() {
  try { localStorage.setItem(OWNER_KEY, TAB_ID); } catch { /* storage unavailable → every tab saves */ }
}
function isOwner(): boolean {
  try { const o = localStorage.getItem(OWNER_KEY); return !o || o === TAB_ID; } catch { return true; }
}

const SIZE_WARN_BYTES = 5_000_000;

// The boot fetch starts when this module is imported — before any page mounts
// and queues its startup data requests. Started from the effect instead, the
// tiny workspace GET waited behind those for ~10 s on prod, so the old state
// showed (and edits made meanwhile were overwritten) until it arrived.
async function fetchBootState() {
  const res = await apiRequest("GET", "/api/workspaces");
  const workspaces: WorkspaceListItem[] = await res.json();
  setCachedWorkspaceList(workspaces); // the Workspace menu opens instantly from this
  // The list is newest-first; older duplicate rows (two tabs once created one
  // each) are ignored.
  const autosave = workspaces.find((w) => w.name === "__autosave__");
  const pending = takePendingWorkspaceLoad();
  let raw: any = null;
  let loadedName = pending?.name;
  const fetchState = async (id: number) => {
    const d = await (await apiRequest("GET", `/api/workspaces/${id}`)).json();
    loadedName = loadedName ?? d.name;
    return typeof d.state === "string" ? JSON.parse(d.state) : d.state;
  };
  if (pending?.state != null) raw = pending.state; // named load hands its state over the reload
  else if (pending?.id != null) raw = await fetchState(pending.id);
  else if (autosave) raw = await fetchState(autosave.id);
  return { autosaveId: autosave?.id ?? null, pending, raw, loadedName };
}
const bootLoad = isDeployed ? null : fetchBootState();
bootLoad?.catch(() => { /* handled where it is awaited */ });

export default function AutoSaveManager() {
  const { serializeAll, restoreAll, getCacheVersion } = useWorkspaceContext();
  const universe = useUniverse();
  const { serializeFundamental, restoreFundamental } = useUpload();

  // Track readiness as React state so effects re-run when it changes
  const [ready, setReady] = useState(false);
  const lastSavedVersionRef = useRef(-1);
  const lastUniverseRef = useRef<string | null>(null);
  // serializeFundamental returns the sheets state array itself → identity = changed
  const lastFundRef = useRef<unknown>(null);
  const savingRef = useRef(false);
  const failuresRef = useRef(0);
  const warnedRef = useRef({ failing: false, size: false });
  // The save loop runs in one long-lived interval: read the live universe /
  // fundamentals through refs (a closure would keep the boot-time values).
  const universeRef = useRef(universe);
  universeRef.current = universe;
  const serializeFundRef = useRef(serializeFundamental);
  serializeFundRef.current = serializeFundamental;

  // Debug hook for the workspace probes (like window.__ws): the live universe context.
  (window as any).__universe = universe;

  // ── Ownership: claim on boot and whenever this tab gets focus ─────────────
  useEffect(() => {
    claimOwnership();
    const onFocus = () => claimOwnership();
    const onVisible = () => { if (document.visibilityState === "visible") claimOwnership(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // ── Boot: apply a pending named load, else the autosave row ─────────────
  useEffect(() => {
    if (_autoloadAttempted || !bootLoad) return;
    _autoloadAttempted = true;

    (async () => {
      try {
        const { autosaveId, pending, raw, loadedName } = await bootLoad;
        if (autosaveId != null) _autosaveId = autosaveId;
        const state = normalizeWorkspaceState(raw);
        if (state) {
          if (state.universe) universe.restore(state.universe);
          if (state.fundamentalSheets && state.fundamentalSheets.length > 0) restoreFundamental(state.fundamentalSheets);
          restoreAll(state.tabs);
          if (pending) {
            // A named load replaces the autosave on the first save tick
            // (lastSavedVersionRef starts at -1). Offer its walls snapshot when
            // it differs from today's walls — never replace walls silently.
            if (state.walls) {
              const current = await loadWalls().catch(() => undefined);
              if (wallsDiffer(state.walls, current)) setWallsOffer({ workspaceName: loadedName, walls: state.walls });
            }
            window.dispatchEvent(new CustomEvent("reit-viz:workspace-loaded", { detail: { name: loadedName } }));
            if (loadedName) toast({ title: `Workspace "${loadedName}" loaded` });
          }
        }
        // Let pages finish restoring before the first save.
        setTimeout(() => setReady(true), state ? 2500 : 0);
      } catch {
        setReady(true);
      }
    })();
  }, [restoreAll, restoreFundamental, universe]);

  // ── Auto-save via polling interval (every 3s) ──────────────────────
  // Using an interval instead of a cacheVersion-dependent effect avoids the
  // problem where rapid cacheVersion increments keep resetting the debounce
  // timer so it never fires.
  useEffect(() => {
    if (isDeployed || !ready) return;

    const intervalId = setInterval(async () => {
      if (savingRef.current || !isOwner()) return;
      const currentVersion = getCacheVersion();
      const universeState = universeRef.current.serialize();
      const universeJson = JSON.stringify(universeState ?? null);
      const fundSheets = serializeFundRef.current();
      if (
        currentVersion === lastSavedVersionRef.current &&
        universeJson === lastUniverseRef.current &&
        fundSheets === lastFundRef.current
      ) return;

      // Automated browsers (headless test suites: navigator.webdriver) never
      // write the shared __autosave__ row. Their store-blocking can miss the
      // boot lookup, and with no known autosave id this path CREATES a new
      // __autosave__ row — the newest such row is what the next real visit
      // loads. Opt in deliberately with localStorage
      // "reit-viz:allow-automated-autosave" = "1".
      if (AUTOMATED_NO_AUTOSAVE) return;

      savingRef.current = true;
      try {
        const { tabs, slimmed } = slimTabs(serializeAll());
        const hasData = Object.keys(tabs).length > 0 || fundSheets.length > 0;
        if (!hasData) return;

        const state: Record<string, any> = { v: WORKSPACE_VERSION, tabs, universe: universeState };
        if (fundSheets.length > 0) state.fundamentalSheets = fundSheets;
        const stateStr = JSON.stringify(state);
        if (stateStr.length > SIZE_WARN_BYTES && !warnedRef.current.size) {
          warnedRef.current.size = true;
          console.warn(`[autosave] workspace is ${(stateStr.length / 1e6).toFixed(1)} MB (results trimmed from: ${slimmed.join(", ") || "none"})`);
        }

        if (_autosaveId) {
          await apiRequest("POST", `/api/workspaces/${_autosaveId}/update`, { state: stateStr });
        } else {
          const res = await apiRequest("POST", "/api/workspaces", { name: "__autosave__", state: stateStr });
          const data = await res.json();
          _autosaveId = data.id;
        }
        lastSavedVersionRef.current = currentVersion;
        lastUniverseRef.current = universeJson;
        lastFundRef.current = fundSheets;
        failuresRef.current = 0;
        warnedRef.current.failing = false;
      } catch (e) {
        // Best-effort, but don't fail silently forever: warn once after a run
        // of failures (the next successful save clears it).
        failuresRef.current++;
        console.warn("[autosave] save failed", e);
        if (failuresRef.current >= 3 && !warnedRef.current.failing) {
          warnedRef.current.failing = true;
          toast({ title: "Autosave isn't saving", description: "Recent changes may not be kept — the server didn't accept the workspace. Retrying.", variant: "destructive" });
        }
      } finally {
        savingRef.current = false;
      }
    }, 3000);

    return () => clearInterval(intervalId);
  }, [ready, serializeAll, getCacheVersion]);

  return null;
}
