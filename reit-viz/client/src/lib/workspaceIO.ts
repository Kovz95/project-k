// Workspace payload format + load hand-off (docs/workspaces-verify-plan.md).
//
// A workspace is `{ v, tabs, universe, fundamentalSheets?, walls? }`:
//   tabs      — every page's useWorkspaceTab snapshot (incl. "charts")
//   universe  — the shared universe filters
//   walls     — a SNAPSHOT of the global Chart Walls (named workspaces only);
//               loading offers to restore it, it never silently replaces walls
//
// Loading a named workspace is a full replace, not a merge: the request is
// parked in sessionStorage and the page reloads, so every page starts from its
// defaults and only the workspace's values come back (AutoSaveManager applies
// the pending load at boot instead of the autosave row).

import type { Wall } from "@/lib/walls";

export const WORKSPACE_VERSION = 2;

const PENDING_LOAD_KEY = "reit-viz:pending-workspace-load";
const WALLS_OFFER_KEY = "reit-viz:pending-walls-offer";

export interface WorkspaceState {
  v: number;
  tabs: Record<string, any>;
  universe?: any;
  fundamentalSheets?: any[];
  walls?: Wall[];
}

// Pre-v2 named saves duplicated the Charts fields at the top level (and very
// old ones had no `tabs` at all). Fold them into tabs.charts.
const LEGACY_CHART_FIELDS = [
  "plottedSeries", "panes", "activeTicker", "chartConfig", "activeView", "uploadedSheets",
  "nextPaneId", "customChartViews", "layoutMode", "indicatorsMap", "colorByMap",
] as const;

export function normalizeWorkspaceState(raw: any): WorkspaceState | null {
  if (!raw || typeof raw !== "object") return null;
  const tabs: Record<string, any> = raw.tabs && typeof raw.tabs === "object" ? { ...raw.tabs } : {};
  if (!tabs.charts && raw.plottedSeries) {
    const charts: Record<string, any> = {};
    for (const f of LEGACY_CHART_FIELDS) if (raw[f] !== undefined) charts[f] = raw[f];
    tabs.charts = charts;
  }
  return {
    v: WORKSPACE_VERSION,
    tabs,
    universe: raw.universe,
    fundamentalSheets: Array.isArray(raw.fundamentalSheets) ? raw.fundamentalSheets : undefined,
    walls: Array.isArray(raw.walls) ? raw.walls : undefined,
  };
}

// ── workspace list cache ───────────────────────────────────────────────────
// Prod serves HTTP/1.1 (6 connections per host): opening the menu while a page
// is loading queued the list GET behind its data requests for ~7 s. The menu
// shows this cached copy at once (warmed by the boot fetch) and refreshes it.

export interface WorkspaceListItem { id: number; name: string; folder: string | null; createdAt: string; updatedAt: string }
let listCache: WorkspaceListItem[] | null = null;
export function getCachedWorkspaceList(): WorkspaceListItem[] | null { return listCache; }
export function setCachedWorkspaceList(list: WorkspaceListItem[]): void { listCache = list; }

// ── pending load (survives the reload) ─────────────────────────────────────

export type PendingLoad = { id?: number; name?: string; state?: any };

/** Park a workspace load and reload the app so it is applied to a clean slate.
 *  The state itself is parked when it fits: at boot the server is busy with the
 *  app's startup data requests and a re-fetch by id waited ~10 s on prod, which
 *  showed the old state (and lost edits) meanwhile. The id is the fallback. */
export function requestWorkspaceLoad(load: PendingLoad): void {
  const attempts: PendingLoad[] = [];
  if (load.state != null) attempts.push(load);
  if (load.id != null) attempts.push({ id: load.id, name: load.name });
  let parked = false;
  for (const a of attempts) {
    try { sessionStorage.setItem(PENDING_LOAD_KEY, JSON.stringify(a)); parked = true; break; } catch { /* too big → next */ }
  }
  // Only an imported state (no server id) can fail every attempt; the caller
  // shows this message.
  if (!parked) throw new Error("This workspace is too large to load in one step.");
  // Cancel the page's in-flight requests first: prod serves HTTP/1.1 (6
  // connections per host) and a page's slow data requests held them all, so
  // the reload's own document request waited ~6 s for a free connection.
  try { window.stop(); } catch { /* ignore */ }
  window.location.reload();
}

export function takePendingWorkspaceLoad(): PendingLoad | null {
  try {
    const raw = sessionStorage.getItem(PENDING_LOAD_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_LOAD_KEY);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ── walls snapshot offer ───────────────────────────────────────────────────

export interface WallsOffer { workspaceName?: string; walls: Wall[] }

export function setWallsOffer(offer: WallsOffer | null): void {
  try {
    if (offer) sessionStorage.setItem(WALLS_OFFER_KEY, JSON.stringify(offer));
    else sessionStorage.removeItem(WALLS_OFFER_KEY);
  } catch { /* storage full / unavailable — no offer */ }
}

export function getWallsOffer(): WallsOffer | null {
  try {
    const raw = sessionStorage.getItem(WALLS_OFFER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Order-insensitive comparison of two wall lists (by id, then content). */
export function wallsDiffer(a: Wall[] | undefined, b: Wall[] | undefined): boolean {
  const norm = (ws: Wall[] | undefined) =>
    JSON.stringify([...(ws ?? [])].sort((x, y) => String(x.id).localeCompare(String(y.id))));
  return norm(a) !== norm(b);
}

// ── payload size guard ─────────────────────────────────────────────────────

/** Tabs whose snapshot exceeds this are saved without their run results. */
export const MAX_TAB_BYTES = 400_000;
const RESULT_FIELDS = ["results", "pairsResults", "allResults", "rows", "screenRows", "evalResult", "result"];

/** Drop run-result fields from oversized tab snapshots (settings are kept). */
export function slimTabs(tabs: Record<string, any>): { tabs: Record<string, any>; slimmed: string[] } {
  const out: Record<string, any> = {};
  const slimmed: string[] = [];
  for (const [k, v] of Object.entries(tabs)) {
    let size = 0;
    try { size = JSON.stringify(v ?? null).length; } catch { size = Infinity; }
    if (size > MAX_TAB_BYTES && v && typeof v === "object" && !Array.isArray(v)) {
      const lean: Record<string, any> = { ...v };
      for (const f of RESULT_FIELDS) if (f in lean) delete lean[f];
      lean.__resultsOmitted = true;
      out[k] = lean;
      slimmed.push(k);
    } else {
      out[k] = v;
    }
  }
  return { tabs: out, slimmed };
}
