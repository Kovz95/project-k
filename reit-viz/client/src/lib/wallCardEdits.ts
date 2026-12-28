// The edits a wall's card on the Walls page makes (pages/Walls WallCard), moved out of the card as they stood so the
// page and the connector's edit_wall make them alike. Each answers the wall edited; the page saves it (lib/walls
// upsertWall). A sort, layout or page-size change re-flows every page and so clears a manual arrangement (`slots`):
// the card asks first when the wall has one (wallHasSlots).
import type { Wall, WallSort, WallTileTemplate } from "@/lib/walls";
import { parseGrid, type GridLayout } from "@/lib/gridLayouts";

/** Tiles a page: the wall's own, else every slot of its layout. */
export function wallPageSize(wall: Wall): number {
  if (wall.pageSize && wall.pageSize > 0) return wall.pageSize;
  const { cols, rows } = parseGrid(wall.layout);
  return cols * rows;
}

export const wallPatched = (wall: Wall, p: Partial<Wall>): Wall => ({ ...wall, ...p });

export const wallTemplatePatched = (wall: Wall, p: Partial<WallTileTemplate>): Wall => wallPatched(wall, { template: { ...wall.template, ...p } });

/** Has the wall been arranged by hand (Arrange)? */
export const wallHasSlots = (wall: Wall): boolean => !!wall.slots && Object.keys(wall.slots).length > 0;

/** The sort menu's value: source, ticker, metric:asc or metric:desc. */
export const wallSortValue = (wall: Wall): string => (!wall.sort || wall.sort.by === "source" ? "source" : wall.sort.by === "ticker" ? "ticker" : `metric:${wall.sort.dir}`);

/** The sort menu: a metric sort keeps the series it sorted on. */
export function wallSorted(wall: Wall, v: string): Wall {
  let sort: WallSort | undefined;
  if (v === "source") sort = undefined;
  else if (v === "ticker") sort = { by: "ticker", dir: "asc" };
  else sort = { by: "metric", metric: wall.sort?.metric, dir: v.endsWith("desc") ? "desc" : "asc" };
  return wallPatched(wall, { sort, slots: undefined });
}

/** A metric sort's own series ("" = the tile's). */
export const wallSortMetricSet = (wall: Wall, m: string): Wall => wallPatched(wall, { sort: { ...wall.sort!, metric: m || undefined }, slots: undefined });

/** The layout menu: a new grid fills every slot. */
export const wallLaidOut = (wall: Wall, layout: GridLayout): Wall => wallPatched(wall, { layout, pageSize: undefined, slots: undefined });

/** The tiles-a-page box, as typed: held to 1 … the layout's slots, a number it can't read keeps the size, and every
 *  slot is no size of its own. */
export function wallPageSized(wall: Wall, typed: string): Wall {
  const { cols, rows } = parseGrid(wall.layout);
  const size = wallPageSize(wall);
  const n = Math.max(1, Math.min(cols * rows, parseInt(typed, 10) || size));
  return wallPatched(wall, { pageSize: n === cols * rows ? undefined : n, slots: undefined });
}
