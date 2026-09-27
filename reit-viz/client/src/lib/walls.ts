// Chart Wall definitions (docs/chart-wall-plan.md §2–§4).
//
// A wall is a DEFINITION, not a page: a ticker source × a tile template × a
// grid layout. Pages are derived arithmetic (page k = tickers[k·size, (k+1)·size))
// and every browser window — tab or pop-out — is just `#/wall/<id>/<page>`.
// Definitions live server-side in the prefs KV (`walls:v1`) like every other
// named-template store; nothing a wall window renders is persisted by the
// window itself.
import { useEffect, useState } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { parseGrid, type GridLayout } from "@/components/GridLayoutPicker";
import type { Basket } from "@/lib/useBaskets";
import type { TickerMeta } from "@/lib/dataService";

export type WallSource =
  | { kind: "universe" }                 // every workbook ticker that carries the tile metric
  | { kind: "basket"; id: string }       // live — follows basket membership
  | { kind: "list"; tickers: string[] }; // frozen

export interface WallTileTemplate {
  /** Series plotted in each tile (one pane, overlaid). Default ["P/FFO FY2"]. */
  metrics: string[];
  /** Also overlay `close` (the "Price vs P/FFO" look in one pane). */
  overlayClose?: boolean;
  /** Sync the time axis across the tiles of one window (default true). */
  sync?: boolean;
}

export interface Wall {
  id: string;
  name: string;
  source: WallSource;
  layout: GridLayout;
  /** Tiles per page; defaults to the layout's slot count. */
  pageSize?: number;
  template: WallTileTemplate;
  /** Manual per-page slot overrides (page index → tickers, null = empty slot). */
  slots?: Record<string, (string | null)[]>;
  createdAt: number;
  updatedAt: number;
}

export const WALLS_PREF_KEY = "walls:v1";
export const DEFAULT_WALL_METRIC = "P/FFO FY2";

export function newWallId(): string {
  return `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** First-run seed: the whole workbook universe as P/FFO FY2, 4×2 per window. */
export function seedWalls(): Wall[] {
  const now = Date.now();
  return [{
    id: "coverage",
    name: "Coverage · P/FFO FY2",
    source: { kind: "universe" },
    layout: "4x2",
    template: { metrics: [DEFAULT_WALL_METRIC], sync: true },
    createdAt: now,
    updatedAt: now,
  }];
}

export function wallPageSize(wall: Wall): number {
  if (wall.pageSize && wall.pageSize > 0) return wall.pageSize;
  const { cols, rows } = parseGrid(wall.layout);
  return cols * rows;
}

/** Resolve the wall's ticker list from its source. `metas` = getTickers(). */
export function resolveWallTickers(wall: Wall, baskets: Basket[], metas: TickerMeta[]): string[] {
  const src = wall.source;
  let out: string[];
  if (src.kind === "list") out = src.tickers;
  else if (src.kind === "basket") out = baskets.find((b) => b.id === src.id)?.tickers ?? [];
  else {
    const m0 = wall.template.metrics[0];
    out = metas.filter((m) => !m0 || m.metrics?.includes(m0)).map((m) => m.ticker);
  }
  const seen = new Set<string>();
  return out.map((t) => t.toUpperCase()).filter((t) => t && !seen.has(t) && seen.add(t));
}

export function wallPageCount(wall: Wall, tickers: string[]): number {
  return Math.max(1, Math.ceil(tickers.length / wallPageSize(wall)));
}

/** Tickers for page `page` (0-based). Manual slot overrides win when present. */
export function wallPageTickers(wall: Wall, tickers: string[], page: number): (string | null)[] {
  const size = wallPageSize(wall);
  const override = wall.slots?.[String(page)];
  if (override) return override.slice(0, size);
  return tickers.slice(page * size, (page + 1) * size);
}

/** URL for one page of a wall. Kiosk lives in the REAL query string (the app
 *  is a hash router; hash-side queries are not parsed). */
export function wallPageUrl(wallId: string, page: number, kiosk = true): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}${kiosk ? "?kiosk=1" : ""}#/wall/${encodeURIComponent(wallId)}/${page + 1}`;
}

// ── store: module cache + server prefs, shared by /walls and /wall/:id/:page ──
const CHANGE_EVENT = "reit-viz:walls:changed";
let cache: Wall[] | null = null;
let loading: Promise<Wall[]> | null = null;

export async function loadWalls(): Promise<Wall[]> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      const stored = await loadServerPref<{ walls: Wall[] }>(WALLS_PREF_KEY);
      const walls = stored?.walls?.length ? stored.walls : seedWalls();
      cache = walls;
      if (!stored?.walls?.length) saveServerPref(WALLS_PREF_KEY, { walls });
      return walls;
    })();
  }
  return loading;
}

export function saveWalls(walls: Wall[]): void {
  cache = walls;
  saveServerPref(WALLS_PREF_KEY, { walls });
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function upsertWall(wall: Wall): void {
  const cur = cache ?? [];
  const idx = cur.findIndex((w) => w.id === wall.id);
  const next = [...cur];
  const stamped = { ...wall, updatedAt: Date.now() };
  if (idx >= 0) next[idx] = stamped; else next.push(stamped);
  saveWalls(next);
}

export function deleteWall(id: string): void {
  saveWalls((cache ?? []).filter((w) => w.id !== id));
}

export function useWalls(): { walls: Wall[]; ready: boolean } {
  const [walls, setWalls] = useState<Wall[]>(cache ?? []);
  const [ready, setReady] = useState(cache !== null);
  useEffect(() => {
    let alive = true;
    loadWalls().then((w) => { if (alive) { setWalls(w); setReady(true); } });
    const onChange = () => setWalls(cache ?? []);
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => { alive = false; window.removeEventListener(CHANGE_EVENT, onChange); };
  }, []);
  return { walls, ready };
}
