// The edits a wall's card on the Walls page makes (pages/Walls WallCard), moved out of the card as they stood so the
// page and the connector's edit_wall make them alike. Each answers the wall edited; the page saves it (lib/walls
// upsertWall). A sort, layout or page-size change re-flows every page and so clears a manual arrangement (`slots`):
// the card asks first when the wall has one (wallHasSlots).
import type { TileOverride, Wall, WallSort, WallTileTemplate } from "@/lib/walls";
import { parseGrid, type GridLayout } from "@/lib/gridLayouts";
import type { ActiveIndicators } from "@/components/ChartPane";
import { cloneIndicators } from "@/lib/indicatorClone";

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

/** Set (or clear with null) a ticker's override; returns the new wall.
 *  Fields left undefined in `override` are removed; an override with
 *  nothing left is dropped. */
export function setTileOverride(wall: Wall, ticker: string, override: TileOverride | null): Wall {
  const tk = ticker.toUpperCase();
  const next: Record<string, TileOverride> = { ...(wall.tileOverrides ?? {}) };
  const clean = override ? { ...override } : null;
  if (clean && clean.metrics && clean.metrics.length === 0) delete clean.metrics;
  if (clean && clean.overlayClose == null) delete clean.overlayClose;
  if (clean && !clean.indicators) delete clean.indicators;
  if (clean && (!clean.view || Object.keys(clean.view).length === 0)) delete clean.view;
  if (!clean || (!clean.metrics && clean.overlayClose == null && !clean.indicators && !clean.view)) delete next[tk]; else next[tk] = clean;
  return { ...wall, tileOverrides: Object.keys(next).length ? next : undefined };
}

/** The card's tile overrides row: a ticker's tile plots its own series (its other own settings kept). */
export const wallTileSeriesSet = (wall: Wall, ticker: string, metric: string): Wall => setTileOverride(wall, ticker, { ...(wall.tileOverrides?.[ticker] ?? {}), metrics: [metric] });

/** Human list of what an indicator config contains ("SMA×2, RSI, BOLLINGER"). */
const IND_BOOKKEEPING = new Set(["hiddenSubCharts", "subTransforms", "subPaneOrder", "showLookbackWindow", "rsiFreq", "maFreq"]);
export function summarizeIndicators(ind?: ActiveIndicators | null): string[] {
  if (!ind) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(ind as Record<string, unknown>)) {
    if (IND_BOOKKEEPING.has(k) || v == null || v === false) continue;
    if (Array.isArray(v)) { if (v.length) out.push(k.toUpperCase()); continue; }
    if (typeof v === "object") {
      const entries = Object.entries(v as Record<string, unknown>);
      if (k === "maLines" || k === "instances") {
        for (const [t, list] of entries) if (Array.isArray(list) && list.length) out.push(list.length > 1 ? `${t.toUpperCase()}×${list.length}` : t.toUpperCase());
        continue;
      }
      if (k === "indicatorOverlays" || k === "registry") { for (const [t] of entries) out.push(t.toUpperCase()); continue; }
      if (!entries.length) continue;
    }
    out.push(k.toUpperCase());
  }
  return [...new Set(out)];
}

export function wallPageCount(wall: Wall, tickers: string[]): number {
  const fromSlots = wall.slots ? Object.keys(wall.slots).length : 0;
  return Math.max(1, Math.ceil(tickers.length / wallPageSize(wall)), fromSlots);
}

/** Tickers for page `page` (0-based). Manual slot overrides win when present. */
export function wallPageTickers(wall: Wall, tickers: string[], page: number): (string | null)[] {
  const size = wallPageSize(wall);
  const override = wall.slots?.[String(page)];
  if (override) return override.slice(0, size);
  return tickers.slice(page * size, (page + 1) * size);
}

/** Every page as an explicit, size-padded slot array (what the arranger edits). */
export function materializeSlots(wall: Wall, ordered: string[]): Record<string, (string | null)[]> {
  const size = wallPageSize(wall);
  const pages = wallPageCount(wall, ordered);
  const out: Record<string, (string | null)[]> = {};
  for (let p = 0; p < pages; p++) {
    const row = wallPageTickers(wall, ordered, p).slice();
    while (row.length < size) row.push(null);
    out[String(p)] = row;
  }
  return out;
}

/** Swap two slots (possibly across pages); returns a wall with explicit slots. */
export function swapSlots(wall: Wall, ordered: string[], from: { page: number; idx: number }, to: { page: number; idx: number }): Wall {
  const slots = materializeSlots(wall, ordered);
  const a = slots[String(from.page)], b = slots[String(to.page)];
  if (!a || !b) return wall;
  const tmp = a[from.idx] ?? null;
  a[from.idx] = b[to.idx] ?? null;
  b[to.idx] = tmp;
  return { ...wall, slots };
}

/** The wall page's Indicators panel "apply to all" (pages/WallPage applyIndicatorsToAll, moved out as it stood): the
 *  indicators become the wall's own (`template.indicators`), and every tile's own indicators are dropped; a tile keeps
 *  its other settings. */
export function wallIndicatorsForAll(wall: Wall, ind: ActiveIndicators): Wall {
    const overrides: Record<string, TileOverride> = {};
    for (const [tk, o] of Object.entries(wall.tileOverrides ?? {})) {
      const { indicators: _drop, ...rest } = o;
      if (rest.metrics?.length || rest.overlayClose != null || rest.view) overrides[tk] = rest;
    }
    return { ...wall, template: { ...wall.template, indicators: cloneIndicators(ind) }, tileOverrides: Object.keys(overrides).length ? overrides : undefined };
}
