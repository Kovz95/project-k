// Chart Walls' definitions without React (lib/walls keeps the store, the hooks and the windows): the store's key, the
// tile default, a new wall's id, the first-run seed, the wall a page's hand-off makes from a list
// (createWallFromTickers), and the list a save or a delete leaves (upsertWall, deleteWall). Moved out of lib/walls
// as they stood, so that the connector's save_wall makes a wall as those pages do.
import type { GridLayout } from "@/components/GridLayoutPicker";
import type { Wall, WallSource } from "@/lib/walls";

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

/** The wall a page's "wall" hand-off makes (lib/walls createWallFromTickers): `source` defaults to a frozen list of
 *  `tickers`, the tiles to one series. */
export function wallFromTickers(
  name: string,
  tickers: string[],
  opts: { metric?: string; source?: WallSource; layout?: GridLayout },
  now: number,
  id: string,
): Wall {
  return {
    id,
    name,
    source: opts.source ?? { kind: "list", tickers: tickers.map((t) => t.toUpperCase()) },
    layout: opts.layout ?? "4x2",
    template: { metrics: [opts.metric ?? DEFAULT_WALL_METRIC], sync: true },
    createdAt: now,
    updatedAt: now,
  };
}

/** The walls a save leaves (lib/walls upsertWall): the wall stamped with the time and the data mode, in its place,
 *  or added at the end. */
export function withUpsertedWall(cur: Wall[], wall: Wall, now: number, dataMode: string): { next: Wall[]; stamped: Wall } {
  const idx = cur.findIndex((w) => w.id === wall.id);
  const next = [...cur];
  const stamped = { ...wall, updatedAt: now, dataMode };
  if (idx >= 0) next[idx] = stamped; else next.push(stamped);
  return { next, stamped };
}

/** The walls a delete leaves (lib/walls deleteWall). */
export function wallsWithout(cur: Wall[], id: string): Wall[] {
  return cur.filter((w) => w.id !== id);
}
