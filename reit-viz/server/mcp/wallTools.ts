// Chart Walls through the connector: save_wall makes a wall from a list of names or a saved basket, as the pages'
// "wall" hand-offs do (lib/wallDefs wallFromTickers and withUpsertedWall, which lib/walls' createWallFromTickers and
// upsertWall call), so it is on the Walls page and opens at its overview. delete_saved's `wall` deletes one.
import { z } from "zod";
import { parseGrid, type GridLayout } from "@/lib/gridLayouts";
import { wallHasSlots, wallLaidOut, wallPageSize, wallPageSized, wallPatched, wallSortMetricSet, wallSortValue, wallSorted, wallTemplatePatched, wallTileSeriesSet } from "@/lib/wallCardEdits";
import { DEFAULT_WALL_METRIC, WALLS_PREF_KEY, newWallId, seedWalls, wallFromTickers, wallsWithout, withUpsertedWall } from "@/lib/wallDefs";
import type { Wall } from "@/lib/walls";
import { normalizeLegs, pairKeysFromLegs } from "@/lib/wallPairs";
import type { Kit } from "./siteTools";
import type { Api, ApiAnswer } from "./tools";

/** The grids a wall's window takes (components/GridLayoutPicker GridLayout; the type-check fails on one missing). */
export const WALL_LAYOUTS = ["1x1", "2x1", "1x2", "2x2", "3x2", "2x3", "3x3", "4x2", "2x4", "4x4"] as const satisfies readonly GridLayout[];
type MissingLayout = Exclude<GridLayout, (typeof WALL_LAYOUTS)[number]>;
const everyLayout: [MissingLayout] extends [never] ? true : false = true;
void everyLayout;

export const wallsPrefPath = `/api/prefs/${encodeURIComponent(WALLS_PREF_KEY)}`;

/** The walls as the Walls page loads them (lib/walls loadWalls): none saved yet is the page's first-run seed. A
 *  stored value that isn't a list of walls is refused, as a write would replace it. */
export async function storedWalls(api: Api, need: (a: ApiAnswer, what: string) => any, seed = true): Promise<Wall[]> {
  const v = need(await api.get(wallsPrefPath), "the walls")?.value;
  if (v != null && (typeof v !== "object" || (v.walls !== undefined && !Array.isArray(v.walls)))) throw new Error("the walls aren't a list: left as they are");
  const walls = (v?.walls ?? []) as Wall[];
  return walls.length ? walls : seed ? seedWalls() : [];
}

/** A wall as the connector shows it. */
export const wallShown = (w: Wall): Record<string, unknown> => {
  const s = w.source;
  const source = s.kind === "list" ? { list: s.tickers.length } : s.kind === "basket" ? { basket: s.id } : s.kind === "pairs" ? { pairs_of: s.legs.length } : s.kind === "class" ? { group: true } : { universe: true };
  return { id: w.id, name: w.name, source, layout: w.layout, series: w.template?.metrics ?? [], ...(w.dataMode ? { data_source: w.dataMode } : {}) };
};

export function wallTools(k: Kit): void {
  const { tool, d, api, need, upper, okTicker, workbook } = k;
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  tool("save_wall", {
    title: "Make a chart wall",
    description: "Make a wall on Chart Walls, as the pages' \"wall\" buttons do (Weekly Ranks, Ranking, a basket's): one tile a name, each plotting `metric` (P/FFO FY2 unless given: a stored series by its exact name, list_metrics has them, or close for the price), `layout` tiles a window (4x2 unless given), in the list's order. `tickers` freezes a list of names; `list` follows a saved basket's members as they change, as a basket's own button does. With `pairs: true` the tiles are every A/B pair of the names (or of the basket's members, live), each plotting A's series ÷ B's, as the Book's and the Walls page's pairs walls do. It opens at its overview (open_it), and each page is a window of its own. A name without the series shows an empty tile, and the answer names them. A wall of the same name is kept: give another name, or delete_saved (kind `wall`) deletes one.",
    inputSchema: {
      name: z.string().min(1).max(80),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(500).optional(), list: z.string().min(1).max(120).optional(),
      metric: z.string().min(1).max(80).default(DEFAULT_WALL_METRIC), layout: z.enum(WALL_LAYOUTS).default("4x2"),
      pairs: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Make a chart wall" },
  }, (async (a: { name: string; tickers?: string[]; list?: string; metric: string; layout: GridLayout; pairs: boolean }) => {
    const name = a.name.trim(), metric = a.metric.trim();
    if (!name) throw new Error("the wall needs a name");
    if ((a.tickers ? 1 : 0) + (a.list ? 1 : 0) !== 1) throw new Error("give the names as `tickers` or a saved basket as `list` (one of the two)");
    const book = await workbook(api);
    if (metric !== "close" && !book.some((n) => (n.metrics ?? []).includes(metric))) throw new Error(`no workbook name has a series called "${metric}": list_metrics has the exact names`);
    let tickers: string[];
    let source: Wall["source"] | undefined;
    let from: Record<string, unknown>;
    if (a.list) {
      const baskets = (need(await api.get("/api/baskets"), "the baskets")?.baskets ?? []) as { id: string; name: string; tickers: string[] }[];
      const b = baskets.find((x) => x.id === a.list!.trim()) ?? baskets.find((x) => same(x.name, a.list!));
      if (!b) throw new Error(`no saved basket is called "${a.list}": saved_lists has them`);
      tickers = b.tickers.map(upper);
      // A basket's own button (components/BasketManager): the basket, live. Its pairs: the Walls page's "pairs of a
      // basket" source (pages/Walls setSource), the basket's members as legs, which the page keeps up with the basket.
      source = a.pairs ? { kind: "pairs", legs: normalizeLegs(b.tickers), basketId: b.id } : { kind: "basket", id: b.id };
      from = { basket: b.name, live: true };
    } else {
      tickers = [...new Set(a.tickers!.map(upper))];
      const bad = tickers.filter((t) => !okTicker(t));
      if (bad.length) throw new Error(`not tickers: ${bad.join(", ")}`);
      // Every pair of hand-picked names: the Book's pairs wall (components/book/BookFind), the legs in order.
      if (a.pairs) source = { kind: "pairs", legs: normalizeLegs(tickers) };
      from = { names: tickers.length };
    }
    const legs = source?.kind === "pairs" ? source.legs : null;
    if (legs && legs.length < 2) throw new Error("a pairs wall needs two names at least");
    if (legs && legs.length > 40) throw new Error(`${legs.length} names make ${(legs.length * (legs.length - 1)) / 2} pairs: give 40 names at most`);
    const walls = await storedWalls(api, need);
    const twin = walls.find((w) => same(w.name, name));
    if (twin) return { saved: false, already_there: wallShown(twin), note: "a wall of this name is saved: pick another name, or delete it first (delete_saved, kind wall) if the person asked to replace it" };
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const now = Date.now();
    // A pairs wall is made as the Book makes one: no names of its own, the pairs its source's.
    const { next, stamped } = withUpsertedWall(walls, wallFromTickers(name, legs ? [] : tickers, { metric, ...(source ? { source } : {}), layout: a.layout }, now, newWallId()), now, mode);
    need(await api.post(wallsPrefPath, { value: { walls: next } }), "saving the wall");
    const held = new Map(book.map((n) => [upper(n.ticker), n.metrics ?? []]));
    const without = metric === "close" ? [] : tickers.filter((t) => !(held.get(t) ?? []).includes(metric));
    return {
      saved: true, id: stamped.id, name: stamped.name, ...from, series: metric, layout: a.layout, ...(legs ? { pairs: true, tiles: pairKeysFromLegs(legs).length } : { tiles: tickers.length }),
      ...(without.length ? { without_the_series: without } : {}),
      ...(d.origin ? { open_it: `${d.origin}/#/wall/${encodeURIComponent(stamped.id)}/overview` } : { open_it: "Chart Walls: it is listed there" }), walls_now: next.length,
    };
  }), true);
  editWallTool(k);
}

/** The sort menu's choices (pages/Walls WallCard). */
export const WALL_SORTS = ["source", "ticker", "metric:asc", "metric:desc"] as const;

/** A wall's card settings as the connector shows them. */
export const wallSettings = (w: Wall): Record<string, unknown> => ({
  name: w.name, series: w.template?.metrics?.[0] ?? DEFAULT_WALL_METRIC, overlay_close: !!w.template?.overlayClose, sync_axis: w.template?.sync !== false,
  crosshair: w.template?.crosshair ?? "window", layout: w.layout, per_page: wallPageSize(w), sort: wallSortValue(w),
  ...(w.sort?.by === "metric" ? { sort_metric: w.sort.metric ?? "the tile's" } : {}), arranged_by_hand: wallHasSlots(w),
  ...(Object.values(w.tileOverrides ?? {}).some((o) => o.metrics?.length)
    ? { tiles_own_series: Object.fromEntries(Object.entries(w.tileOverrides ?? {}).filter(([, o]) => o.metrics?.length).map(([t, o]) => [t, o.metrics!.join(" + ")])) } : {}),
});

/** edit_wall: a wall's card on the Walls page, each control's edit (lib/wallCardEdits) in the card's order, saved as the
 *  card saves (lib/walls upsertWall). */
export function editWallTool(k: Kit): void {
  const { tool, d, api, need, workbook } = k;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  tool("edit_wall", {
    title: "Change a chart wall",
    description: "Change a wall's settings on Chart Walls, as its card on the Walls page does: `name`; the series each tile plots (`metric`: a stored series by its exact name, list_metrics has them, or close); `overlay_close` (+ close); `sync_axis`; `crosshair` (window, all, off); `layout`; `per_page` (tiles a page, up to the layout's slots); `sort` (source order, ticker A→Z, or the metric low or high first) and `sort_metric` (a metric sort's own series; empty = the tile's); `tile_series` (one tile's own series, as the card's tile overrides row sets it; on a pairs wall a tile is A/B). A layout, tiles a page or sort re-flows every page, so on a wall arranged by hand (Arrange) it clears that arrangement, which the card asks about first: refused unless `clear_arrangement` is true. A setting given as it is changes nothing. `wall` is its id or exact name (delete_saved, kind wall, lists them). Its names and its tiles' own edits stay. It answers the settings before and after.",
    inputSchema: {
      wall: z.string().min(1).max(120), name: z.string().min(1).max(80).optional(), metric: z.string().min(1).max(80).optional(),
      overlay_close: z.boolean().optional(), sync_axis: z.boolean().optional(), crosshair: z.enum(["window", "all", "off"]).optional(),
      layout: z.enum(WALL_LAYOUTS).optional(), per_page: z.number().int().min(1).max(16).optional(), sort: z.enum(WALL_SORTS).optional(),
      sort_metric: z.string().max(80).optional(), clear_arrangement: z.boolean().default(false),
      tile_series: z.array(z.object({ ticker: z.string().min(1).max(40), metric: z.string().min(1).max(80) }).strict()).min(1).max(50).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: "Change a chart wall" },
  }, (async (a: { wall: string; name?: string; metric?: string; overlay_close?: boolean; sync_axis?: boolean; crosshair?: "window" | "all" | "off"; layout?: GridLayout; per_page?: number; sort?: (typeof WALL_SORTS)[number]; sort_metric?: string; clear_arrangement: boolean; tile_series?: { ticker: string; metric: string }[] }) => {
    const walls = await storedWalls(api, need);
    const byId = walls.find((w) => w.id === a.wall.trim());
    const named = byId ? [byId] : walls.filter((w) => same(w.name, a.wall));
    if (!named.length) throw new Error(`no wall is called "${a.wall}": delete_saved (kind wall) lists them`);
    if (named.length > 1) throw new Error(`${named.length} walls are called "${a.wall}" (ids ${named.map((w) => w.id).join(", ")}): give the id`);
    const was = named[0];
    let w = was;
    if (a.name !== undefined) {
      const name = a.name.trim();
      if (!name) throw new Error("the wall needs a name");
      const twin = walls.find((x) => x.id !== was.id && same(x.name, name));
      if (twin) throw new Error(`another wall is called "${twin.name}" (id ${twin.id}): pick another name`);
      if (name !== w.name) w = wallPatched(w, { name });
    }
    const series = async (m: string, what: string) => {
      if (m === "close") return;
      const book = await workbook(api);
      if (!book.some((n) => (n.metrics ?? []).includes(m))) throw new Error(`${what}: no workbook name has a series called "${m}": list_metrics has the exact names`);
    };
    if (a.metric !== undefined) {
      const m = a.metric.trim();
      await series(m, "metric");
      if (m !== (w.template.metrics?.[0] ?? DEFAULT_WALL_METRIC)) w = wallTemplatePatched(w, { metrics: [m] });
    }
    if (a.overlay_close !== undefined && a.overlay_close !== !!w.template.overlayClose) w = wallTemplatePatched(w, { overlayClose: a.overlay_close });
    if (a.sync_axis !== undefined && a.sync_axis !== (w.template.sync !== false)) w = wallTemplatePatched(w, { sync: a.sync_axis });
    if (a.crosshair !== undefined && a.crosshair !== (w.template.crosshair ?? "window")) w = wallTemplatePatched(w, { crosshair: a.crosshair });
    if (a.layout !== undefined && a.layout !== w.layout) w = wallLaidOut(w, a.layout);
    if (a.per_page !== undefined) {
      const { cols, rows } = parseGrid(w.layout);
      if (a.per_page > cols * rows) throw new Error(`per_page: a ${w.layout} window has ${cols * rows} slots`);
      if (a.per_page !== wallPageSize(w)) w = wallPageSized(w, String(a.per_page));
    }
    if (a.sort !== undefined && a.sort !== wallSortValue(w)) w = wallSorted(w, a.sort);
    if (a.sort_metric !== undefined) {
      if (w.sort?.by !== "metric") throw new Error("sort_metric is a metric sort's own series: give sort metric:asc or metric:desc too, or the wall's sort is by the metric already");
      const m = a.sort_metric.trim();
      if (m) await series(m, "sort_metric");
      if ((m || undefined) !== w.sort.metric) w = wallSortMetricSet(w, m);
    }
    if (a.tile_series) {
      // The row offers the wall's own tiles: a list's names, a basket's members, a pairs wall's A/B pairs, the
      // workbook's names on a universe wall. A group wall's members are the page's to resolve.
      const src = w.source;
      const baskets = src.kind === "basket" || (src.kind === "pairs" && src.basketId)
        ? ((need(await api.get("/api/baskets"), "the baskets")?.baskets ?? []) as { id: string; tickers: string[] }[]) : [];
      const legsOf = () => (src.kind === "pairs" ? (src.basketId ? (baskets.find((b) => b.id === src.basketId)?.tickers ?? []) : src.legs) : []);
      const tiles: Set<string> | null = src.kind === "list" ? new Set(src.tickers.map((t) => t.toUpperCase()))
        : src.kind === "basket" ? new Set((baskets.find((b) => b.id === src.id)?.tickers ?? []).map((t) => t.toUpperCase()))
        : src.kind === "pairs" ? new Set(pairKeysFromLegs(legsOf()).filter((k) => !(src.excluded ?? []).map((x) => x.toUpperCase()).includes(k)))
        : src.kind === "universe" ? new Set((await workbook(api)).map((n) => String(n.ticker).toUpperCase())) : null;
      for (const t of a.tile_series) {
        const tk = t.ticker.trim().toUpperCase(), m = t.metric.trim();
        if (tiles && !tiles.has(tk)) throw new Error(`tile_series: ${tk} is no tile of this wall${src.kind === "pairs" ? " (a pairs wall's tiles are A/B)" : ""}`);
        await series(m, `tile_series ${tk}`);
        if (w.tileOverrides?.[tk]?.metrics?.length === 1 && w.tileOverrides[tk].metrics![0] === m) continue;
        w = wallTileSeriesSet(w, tk, m);
      }
    }
    if (w === was) return { changed: false, id: was.id, settings: wallSettings(was), note: "every setting given is the wall's already: nothing written" };
    const cleared = wallHasSlots(was) && !wallHasSlots(w);
    if (cleared && !a.clear_arrangement) {
      throw new Error("the wall is arranged by hand (Arrange), and a change to its layout, tiles a page or sort re-flows every page and clears that arrangement: ask the person, then give clear_arrangement: true");
    }
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const now = Date.now();
    const { next, stamped } = withUpsertedWall(walls, w, now, mode);
    need(await api.post(wallsPrefPath, { value: { walls: next } }), "saving the wall");
    return {
      changed: true, id: stamped.id, was: wallSettings(was), now: wallSettings(stamped), ...(cleared ? { arrangement_cleared: true } : {}),
      ...(d.origin ? { open_it: `${d.origin}/#/wall/${encodeURIComponent(stamped.id)}/overview` } : {}),
    };
  }), true);
}

/** delete_saved's wall: the Walls page's delete (lib/walls deleteWall). */
export const wallKind = (api: Api, need: (a: ApiAnswer, what: string) => any) => ({
  what: "a wall on Chart Walls",
  list: async () => (await storedWalls(api, need, false)).map((w) => ({ ...w, label: w.name } as unknown as { id: string; label: string; [k: string]: unknown })),
  del: async (id: number | string) => {
    const walls = await storedWalls(api, need, false);
    return need(await api.post(wallsPrefPath, { value: { walls: wallsWithout(walls, String(id)) } }), "deleting the wall");
  },
  shown: (x: Record<string, unknown>) => wallShown(x as unknown as Wall),
});
