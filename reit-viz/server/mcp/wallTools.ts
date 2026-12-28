// Chart Walls through the connector: save_wall makes a wall from a list of names or a saved basket, as the pages'
// "wall" hand-offs do (lib/wallDefs wallFromTickers and withUpsertedWall, which lib/walls' createWallFromTickers and
// upsertWall call), so it is on the Walls page and opens at its overview. delete_saved's `wall` deletes one.
import { z } from "zod";
import type { GridLayout } from "@/components/GridLayoutPicker";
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
