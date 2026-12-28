// Chart Walls through the connector: save_wall makes a wall from a list of names or a saved basket, as the pages'
// "wall" hand-offs do (lib/wallDefs wallFromTickers and withUpsertedWall, which lib/walls' createWallFromTickers and
// upsertWall call), so it is on the Walls page and opens at its overview. delete_saved's `wall` deletes one.
import { z } from "zod";
import { deserializeClassFilters, serializeClassFilters } from "@/lib/classFilterCore";
import { ALL_CLASS_KEYS, type ClassKey } from "@/lib/classTaxonomy";
import { parseGrid, type GridLayout } from "@/lib/gridLayouts";
import type { SavedScope } from "@/lib/scopeResolve";
import { setTileOverride, summarizeIndicators, swapSlots, wallHasSlots, wallPageCount, wallPageTickers, wallLaidOut, wallPageSize, wallPageSized, wallPatched, wallSortMetricSet, wallSortValue, wallSorted, wallTemplatePatched, wallTileSeriesSet } from "@/lib/wallCardEdits";
import { DEFAULT_WALL_METRIC, WALLS_PREF_KEY, newWallId, seedWalls, wallFromTickers, wallsWithout, withUpsertedWall } from "@/lib/wallDefs";
import type { Wall } from "@/lib/walls";
import { normalizeLegs, pairKeysFromLegs } from "@/lib/wallPairs";
import { MAX_PAIR_LEGS } from "@/lib/pairValuation";
import { tryKit, type Kit } from "./siteTools";
import type { Api, ApiAnswer, Bars, Ctx } from "./tools";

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

/** A group as the Walls page's group editor holds one (pages/Walls WallGroupEditor, lib/useGroupScope): a source, values
 *  at the classification levels (OR within a level, AND across), countries and exchanges, the largest N by market cap,
 *  and names typed in. */
const groupLevels = Object.fromEntries(ALL_CLASS_KEYS.map((k) => [k, z.array(z.string().min(1).max(120)).min(1).max(60).optional()])) as Record<ClassKey, z.ZodOptional<z.ZodArray<z.ZodString>>>;
export const groupArgOf = (from: "global" | "workbook") => z.object({
  from: z.enum(["global", "workbook"]).default(from),
  levels: z.object(groupLevels).strict().optional(),
  countries: z.array(z.string().min(1).max(60)).min(1).max(60).optional(),
  exchanges: z.array(z.string().min(1).max(60)).min(1).max(60).optional(),
  largest: z.number().int().min(1).max(10000).optional(),
  names: z.array(z.string().min(1).max(40)).min(1).max(200).optional(),
}).strict();
/** A wall's group starts from the Global Universe (pages/Walls setSource "class"). */
export const wallGroupArg = groupArgOf("global");
export type WallGroupAsk = z.infer<typeof wallGroupArg>;

/** A group's values as given: each level with values, its values once each. */
export const groupLevelsAsked = (g: WallGroupAsk): [ClassKey, string[]][] =>
  Object.entries(g.levels ?? {}).filter(([, v]) => v?.length).map(([k, v]) => [k as ClassKey, [...new Set(v!.map((x) => x.trim()))]] as [ClassKey, string[]]);

/** What a group's pool holds, as a worker run answers it (research-wall-tiles, research-daily-group). */
export type GroupPool = { levels?: { key: ClassKey; label: string }[]; values?: Record<string, string[]>; nations?: string[]; exchanges?: string[] };

/** A group's words read against what its pool holds: an exact value as it is, another spelling of one as the pool spells
 *  it, and anything else refused with the values that contain it; a level the pool doesn't show is refused with the
 *  ones it does. */
export function groupWordsRead(levels: [ClassKey, string[]][], nations: string[], exchanges: string[], got: GroupPool, pool: string): { levels: [ClassKey, string[]][]; nations: string[]; exchanges: string[] } {
  const shown = (got.levels ?? []).map((l) => l.key);
  const off = levels.filter(([k]) => !shown.includes(k)).map(([k]) => k);
  if (off.length) throw new Error(`the ${pool}'s levels are ${(got.levels ?? []).map((l) => `${l.key} (${l.label})`).join(", ")}: not ${off.join(", ")}`);
  const spelt = (asked: string[], have: string[], what: string): string[] => asked.map((v) => {
    if (have.includes(v)) return v;
    const hit = have.find((h) => h.trim().toLowerCase() === v.trim().toLowerCase());
    if (hit) return hit;
    const near = have.filter((h) => h.toLowerCase().includes(v.trim().toLowerCase())).slice(0, 8);
    throw new Error(`no name in the ${pool} has ${what} "${v}"${near.length ? `: ${near.map((x) => `"${x}"`).join(", ")} ${near.length > 1 ? "are" : "is"} close` : ""}`);
  });
  return {
    levels: levels.map(([k, v]) => [k, spelt(v, got.values?.[k] ?? [], `the ${k}`)] as [ClassKey, string[]]),
    nations: spelt(nations, got.nations ?? [], "the country"), exchanges: spelt(exchanges, got.exchanges ?? [], "the exchange"),
  };
}

/** The scope the group editor stores for a group (WallGroupEditor's onChange: `{ source, filters, nations, exchanges,
 *  limit, manual? }`, the filters as useGroupScope serializes them, every level), from its values as given. */
export function wallGroupScope(g: WallGroupAsk, levels: [ClassKey, string[]][], nations: string[], exchanges: string[], manual: string[]): SavedScope {
  return {
    source: g.from, filters: serializeClassFilters(deserializeClassFilters(Object.fromEntries(levels))) as Record<string, string[]>,
    nations, exchanges, limit: g.largest ?? null, ...(manual.length ? { manual } : {}),
  };
}

/** A group wall's group as the connector shows it. */
export const groupShown = (sc: SavedScope): Record<string, unknown> => {
  const levels = Object.fromEntries(Object.entries(sc.filters ?? {}).filter(([, v]) => Array.isArray(v) && v.length));
  return {
    from: sc.source, ...(Object.keys(levels).length ? { levels } : {}), ...(sc.nations?.length ? { countries: sc.nations } : {}),
    ...(sc.exchanges?.length ? { exchanges: sc.exchanges } : {}), ...(sc.limit != null ? { largest: sc.limit } : {}), ...(sc.manual?.length ? { names: sc.manual } : {}),
  };
};

/** What the Walls page's resolution reads a group wall as (server/alerts/research.ts research-wall-tiles). */
type WallTilesRun = GroupPool & { tickers: string[]; priceOnly: string[]; legs?: string[]; total?: number };

export function wallTools(k: Kit): void {
  const { tool, d, api, need, upper, okTicker, workbook } = k;
  const { tryRun } = tryKit(k);
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()))];

  /** A group wall: its group read the Walls page's way, in the screens' worker, then held to what the pool holds. With
   *  `pairs`, a group pairs wall: its legs the group editor's (the largest names first, up to MAX_PAIR_LEGS). */
  const groupWall = async (name: string, metric: string, layout: GridLayout, g: WallGroupAsk, ctx: Ctx, pairs = false) => {
    const levels = groupLevelsAsked(g);
    const manual = uniq((g.names ?? []).map(upper));
    if (!levels.length && !g.countries && !g.exchanges && !manual.length) {
      throw new Error("a group needs values at a level, countries, exchanges or names: a wall's group starts blank, and a blank group has no names");
    }
    const bad = manual.filter((t) => !okTicker(t));
    if (bad.length) throw new Error(`not tickers: ${bad.join(", ")}`);
    const wallOf = (scope: SavedScope) => wallFromTickers(name, [], { metric, source: pairs ? { kind: "pairs", legs: [], scope } : { kind: "class", scope }, layout }, 0, "ask");
    const read = async (scope: SavedScope): Promise<WallTilesRun | null> => {
      // Read fresh: a classification or a hidden name can change within the data day.
      const run = await tryRun("research-wall-tiles", { wall: wallOf(scope), levels: levels.map(([k2]) => k2), geo: !!(g.countries || g.exchanges) }, true, ctx);
      return run.status === "running" ? null : (run.data as WallTilesRun);
    };
    const asked = wallGroupScope(g, levels, uniq(g.countries ?? []), uniq(g.exchanges ?? []), manual);
    const first = await read(asked);
    if (!first) return null;
    const pool = g.from === "global" ? "Global Universe" : "workbook";
    const words = groupWordsRead(levels, asked.nations ?? [], asked.exchanges ?? [], first, pool);
    const scope = wallGroupScope(g, words.levels, words.nations, words.exchanges, manual);
    const r = JSON.stringify(scope) === JSON.stringify(asked) ? first : await read(scope);
    if (!r) return null;
    if (pairs) {
      // The group editor's pool joins the Global Universe's geography to the workbook too (lib/groupScope mergeScopePool).
      if ((r.total ?? 0) < 2) throw new Error(`${r.total ? "one name is" : "no name is"} in that group in the ${pool}: a pairs wall needs two at least, so nothing was saved`);
      return { scope, tickers: r.tickers, priceOnly: r.priceOnly, legs: r.legs ?? [], total: r.total ?? 0 };
    }
    if (!r.tickers.length) throw new Error(`no name is in that group in the ${pool}${g.from === "workbook" && (g.countries || g.exchanges) ? " (a workbook group's countries and exchanges are the workbook's own: from global reads the Global Universe's)" : ""}: nothing was saved`);
    return { scope, tickers: r.tickers, priceOnly: r.priceOnly, legs: [] as string[], total: r.tickers.length };
  };

  tool("save_wall", {
    title: "Make a chart wall",
    description: "Make a wall on Chart Walls, as the pages' \"wall\" buttons do (Weekly Ranks, Ranking, a basket's): one tile a name, each plotting `metric` (P/FFO FY2 unless given: a stored series by its exact name, list_metrics has them, or close for the price), `layout` tiles a window (4x2 unless given), in the list's order. `tickers` freezes a list of names; `list` follows a saved basket's members, as a basket's own button does. With `pairs: true` the tiles are every A/B pair of the names (or of the basket's members, or of a group's largest " + MAX_PAIR_LEGS + ", live), each plotting A's series ÷ B's, as the Book's and the Walls page's pairs walls do. `group` makes a group wall, live as the Walls page's Group source is: `from` global (the default) or workbook, `levels` (economy, sector, subsector, industryGroup, industry, subindustry: values as the pool spells them), `countries`, `exchanges`, `largest` (the N biggest by market cap) and `names`. It opens at its overview (open_it), and each page is a window of its own. A name without the series shows an empty tile, and the answer names them. A wall of the same name is kept: give another name, or delete_saved (kind `wall`) deletes one.",
    inputSchema: {
      name: z.string().min(1).max(80),
      tickers: z.array(z.string().min(1).max(40)).min(1).max(500).optional(), list: z.string().min(1).max(120).optional(),
      metric: z.string().min(1).max(80).default(DEFAULT_WALL_METRIC), layout: z.enum(WALL_LAYOUTS).default("4x2"),
      pairs: z.boolean().default(false), group: wallGroupArg.optional(),
    },
    annotations: { ...CHANGES, title: "Make a chart wall" },
  }, (async (a: { name: string; tickers?: string[]; list?: string; metric: string; layout: GridLayout; pairs: boolean; group?: WallGroupAsk }, ctx: Ctx) => {
    const name = a.name.trim(), metric = a.metric.trim();
    if (!name) throw new Error("the wall needs a name");
    if ((a.tickers ? 1 : 0) + (a.list ? 1 : 0) + (a.group ? 1 : 0) !== 1) throw new Error("give the names as `tickers`, a saved basket as `list` or a classification `group` (one of the three)");
    const book = await workbook(api);
    if (metric !== "close" && !book.some((n) => (n.metrics ?? []).includes(metric))) throw new Error(`no workbook name has a series called "${metric}": list_metrics has the exact names`);
    let tickers: string[];
    let source: Wall["source"] | undefined;
    let from: Record<string, unknown>;
    let priceOnly: string[] = [];
    if (a.group) {
      const walls0 = await storedWalls(api, need);
      const twin0 = walls0.find((w) => same(w.name, name));
      if (twin0) return { saved: false, already_there: wallShown(twin0), note: "a wall of this name is saved: pick another name, or delete it first (delete_saved, kind wall) if the person asked to replace it" };
      const got = await groupWall(name, metric, a.layout, a.group, ctx, a.pairs);
      if (!got) return { saved: false, running: true, note: "the site is busy with another run: call save_wall again with the same arguments" };
      priceOnly = got.priceOnly;
      if (a.pairs) {
        // The Walls page's "pairs of a group" source (pages/Walls setSource "pairs-class"), the group as its editor
        // stores it, and the legs its editor publishes (onMembers), which the page puts in again as the group changes.
        source = { kind: "pairs", legs: got.legs, scope: got.scope };
        tickers = got.legs;
        const pairsOf = (n: number) => ((n * (n - 1)) / 2).toLocaleString("en-US");
        from = {
          group: groupShown(got.scope), live: true, legs: got.legs.length, names_in_group: got.total,
          note: got.total > MAX_PAIR_LEGS
            ? `${got.total.toLocaleString("en-US")} names in the group: pairing the largest ${MAX_PAIR_LEGS} by market cap (${pairsOf(MAX_PAIR_LEGS)} pairs). Narrow the group to pair them all.`
            : `${got.total} names → ${pairsOf(got.total)} pairs (every unordered A/B).`,
        };
      } else {
        // The Walls page's Group source (pages/Walls setSource "class"), the group as its editor stores it: live, so the
        // wall follows the group and the universe.
        source = { kind: "class", scope: got.scope };
        tickers = got.tickers;
        from = { group: groupShown(got.scope), live: true };
      }
    } else if (a.list) {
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
    if (legs && !a.group && legs.length > 40) throw new Error(`${legs.length} names make ${(legs.length * (legs.length - 1)) / 2} pairs: give 40 names at most`);
    const walls = await storedWalls(api, need);
    const twin = walls.find((w) => same(w.name, name));
    if (twin) return { saved: false, already_there: wallShown(twin), note: "a wall of this name is saved: pick another name, or delete it first (delete_saved, kind wall) if the person asked to replace it" };
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const now = Date.now();
    // A pairs wall is made as the Book makes one: no names of its own, the pairs its source's.
    const { next, stamped } = withUpsertedWall(walls, wallFromTickers(name, legs ? [] : tickers, { metric, ...(source ? { source } : {}), layout: a.layout }, now, newWallId()), now, mode);
    need(await api.post(wallsPrefPath, { value: { walls: next } }), "saving the wall");
    const held = new Map(book.map((n) => [upper(n.ticker), n.metrics ?? []]));
    // A group's names outside the workbook plot prices only (the group editor's note): their tiles are blank on another series.
    const without = metric === "close" ? [] : tickers.filter((t) => !(held.get(t) ?? []).includes(metric));
    const groupWithout = a.group && without.length ? { without_the_series: without.length, of_them_price_only: priceOnly.length, ...(without.length <= 40 ? { names: without } : {}) } : null;
    return {
      saved: true, id: stamped.id, name: stamped.name, ...from, series: metric, layout: a.layout, ...(legs ? { pairs: true, tiles: pairKeysFromLegs(legs).length } : { tiles: tickers.length }),
      ...(groupWithout ? { without_the_series: groupWithout } : without.length ? { without_the_series: without } : {}),
      ...(d.origin ? { open_it: `${d.origin}/#/wall/${encodeURIComponent(stamped.id)}/overview` } : { open_it: "Chart Walls: it is listed there" }), walls_now: next.length,
    };
  }), true);
  editWallTool(k);
  arrangeWallTool(k);
  setWallIndicatorsTool(k);
}

/** A stored wall by its id, else its exact name (case aside): the Walls page lists them by name. */
export function wallNamed(walls: Wall[], ask: string): Wall {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const byId = walls.find((w) => w.id === ask.trim());
  const named = byId ? [byId] : walls.filter((w) => same(w.name, ask));
  if (!named.length) throw new Error(`no wall is called "${ask}": delete_saved (kind wall) lists them`);
  if (named.length > 1) throw new Error(`${named.length} walls are called "${ask}" (ids ${named.map((w) => w.id).join(", ")}): give the id`);
  return named[0];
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
    description: "Change a wall's settings on Chart Walls, as its card on the Walls page does: `name`; the series each tile plots (`metric`: a stored series by its exact name, list_metrics has them, or close); `overlay_close` (+ close); `sync_axis`; `crosshair` (window, all, off); `layout`; `per_page` (tiles a page, up to the layout's slots); `sort` (source order, ticker A→Z, or the metric low or high first) and `sort_metric` (a metric sort's own series; empty = the tile's); `tile_series` (one tile's own series, as the card's tile overrides row sets it; on a pairs wall a tile is A/B). A layout, tiles a page or sort re-flows every page, so on a wall arranged by hand (Arrange) it clears that arrangement, which the card asks about first: refused unless `clear_arrangement` is true. A setting given as it is changes nothing. `clear_tiles` gives tiles back the wall's own settings, as the row's × does: their series, + close, indicators and view are dropped. `wall` is its id or exact name (delete_saved, kind wall, lists them). Its names stay. It answers the settings before and after.",
    inputSchema: {
      wall: z.string().min(1).max(120), name: z.string().min(1).max(80).optional(), metric: z.string().min(1).max(80).optional(),
      overlay_close: z.boolean().optional(), sync_axis: z.boolean().optional(), crosshair: z.enum(["window", "all", "off"]).optional(),
      layout: z.enum(WALL_LAYOUTS).optional(), per_page: z.number().int().min(1).max(16).optional(), sort: z.enum(WALL_SORTS).optional(),
      sort_metric: z.string().max(80).optional(), clear_arrangement: z.boolean().default(false),
      tile_series: z.array(z.object({ ticker: z.string().min(1).max(40), metric: z.string().min(1).max(80) }).strict()).min(1).max(50).optional(),
      clear_tiles: z.array(z.string().min(1).max(40)).min(1).max(50).optional(),
    },
    // Destructive: clear_tiles drops a tile's own series and indicators, and clear_arrangement a hand-made arrangement.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false, title: "Change a chart wall" },
  }, (async (a: { wall: string; name?: string; metric?: string; overlay_close?: boolean; sync_axis?: boolean; crosshair?: "window" | "all" | "off"; layout?: GridLayout; per_page?: number; sort?: (typeof WALL_SORTS)[number]; sort_metric?: string; clear_arrangement: boolean; tile_series?: { ticker: string; metric: string }[]; clear_tiles?: string[] }) => {
    const walls = await storedWalls(api, need);
    const was = wallNamed(walls, a.wall);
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
    // The card's tile overrides row ×: the tile goes back to the wall's own settings (its series, + close, indicators
    // and view all dropped: lib/wallCardEdits setTileOverride with none).
    const tilesCleared: Record<string, Record<string, unknown>> = {};
    if (a.clear_tiles) {
      const own = Object.keys(w.tileOverrides ?? {});
      for (const t of a.clear_tiles) {
        const tk = t.trim().toUpperCase();
        if (a.tile_series?.some((x) => x.ticker.trim().toUpperCase() === tk)) throw new Error(`${tk} is in tile_series and clear_tiles: give it one of the two`);
        if (tilesCleared[tk]) continue;
        const o = w.tileOverrides?.[tk];
        if (!o) throw new Error(`clear_tiles: ${tk} has no settings of its own on this wall (${own.length ? `the tiles with their own are ${own.join(", ")}` : "no tile has its own"})`);
        const ind = summarizeIndicators(o.indicators);
        tilesCleared[tk] = {
          series: o.metrics?.join(" + ") ?? "the wall's", ...(o.overlayClose == null ? {} : { overlay_close: o.overlayClose }),
          // The row's label: the indicators' names, or "own indicators" where it has none to give.
          ...(o.indicators ? { indicators: ind.length ? ind : "own indicators" } : {}), ...(o.view ? { view: true } : {}),
        };
        w = setTileOverride(w, tk, null);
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
      ...(Object.keys(tilesCleared).length ? { tiles_cleared: tilesCleared } : {}),
      ...(d.origin ? { open_it: `${d.origin}/#/wall/${encodeURIComponent(stamped.id)}/overview` } : {}),
    };
  }), true);
}

/** arrange_wall: the Walls card's Arrange grid (pages/Walls WallCard). A move is the grid's drag of a tile onto a slot
 *  (lib/wallCardEdits swapSlots: the two swap, an empty slot takes it), on the pages the grid shows: the page's order
 *  (lib/walls useWallTickers, read in the screens' worker: research-wall-order) laid out by wallPageTickers. `reset`
 *  is the grid's "Reset to automatic" (the slots dropped), saved as the card saves. */
export function arrangeWallTool(k: Kit): void {
  const { tool, d, api, need } = k;
  const { tryRun } = tryKit(k);
  tool("arrange_wall", {
    title: "Arrange a chart wall by hand",
    description: "Arrange a wall's tiles by hand on Chart Walls, as its card's Arrange grid does. Each of `moves` drags a tile (`ticker`; on a pairs wall A/B) onto a slot (`page` and `slot`, from 1, slots read across each row of the page): the two swap, and an empty slot takes it. The pages are the wall's as the page orders them (its names, sort and tiles a page, read on the site as it stands now), and there is no page past the last, as in the grid. Arranged, every page keeps its slots until a change to the wall's names, layout, tiles a page or sort lays them out again (edit_wall asks first). `reset` is the grid's Reset to automatic: the arrangement made by hand is dropped. `wall` is its id or exact name (delete_saved, kind wall, lists them). It answers each page it touched, before and after.",
    inputSchema: {
      wall: z.string().min(1).max(120),
      moves: z.array(z.object({ ticker: z.string().min(1).max(40), page: z.number().int().min(1), slot: z.number().int().min(1) }).strict()).min(1).max(50).optional(),
      reset: z.boolean().default(false),
    },
    // Destructive: a reset drops an arrangement made by hand, and a move lays a page out again.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false, title: "Arrange a chart wall by hand" },
  }, (async (a: { wall: string; moves?: { ticker: string; page: number; slot: number }[]; reset: boolean }, ctx: Ctx) => {
    if (!a.moves === !a.reset) throw new Error("give moves (tiles onto slots) or reset (back to automatic), one of the two");
    const walls = await storedWalls(api, need);
    const was = wallNamed(walls, a.wall);
    let w = was;
    let pages: Record<string, unknown>[] = [];
    if (a.reset) {
      if (!wallHasSlots(was)) return { changed: false, id: was.id, note: "the wall isn't arranged by hand: nothing written" };
      w = wallPatched(was, { slots: undefined });
    } else {
      const run = await tryRun("research-wall-order", { wall: was }, true, ctx);
      if (run.status === "running") return { changed: false, running: true, note: "the site is busy with another run: call arrange_wall again with the same arguments" };
      const tickers = ((run.data as { tickers?: string[] } | undefined)?.tickers ?? []) as string[];
      const size = wallPageSize(was);
      // The grid's cells (WallCard): each page's tiles padded to the page's slots, empty ones null.
      const grid = (x: Wall) => Array.from({ length: wallPageCount(x, tickers) }, (_, p) => {
        const row = wallPageTickers(x, tickers, p);
        return Array.from({ length: size }, (_, i) => row[i] ?? null);
      });
      const before = grid(was);
      const touched = new Set<number>();
      for (const m of a.moves!) {
        const tk = m.ticker.trim().toUpperCase();
        const g = grid(w);
        const p0 = g.findIndex((row) => row.includes(tk));
        if (p0 < 0) {
          throw new Error(tickers.includes(tk)
            ? `${tk} has no slot in the wall's arrangement (it joined the wall after the arrangement was made, and the grid doesn't show it): reset it first`
            : `${tk} is no tile of this wall${w.source.kind === "pairs" ? " (a pairs wall's tiles are A/B)" : ""}`);
        }
        if (m.page > g.length) throw new Error(`page ${m.page}: the wall has ${g.length} page${g.length === 1 ? "" : "s"}`);
        if (m.slot > size) throw new Error(`slot ${m.slot}: a page has ${size} slots`);
        const from = { page: p0, idx: g[p0].indexOf(tk) }, to = { page: m.page - 1, idx: m.slot - 1 };
        // The grid's drop: a tile dropped on its own slot changes nothing.
        if (from.page === to.page && from.idx === to.idx) continue;
        w = swapSlots(w, tickers, from, to);
        touched.add(from.page).add(to.page);
      }
      if (w === was) return { changed: false, id: was.id, note: "every tile given is on that slot already: nothing written" };
      const after = grid(w);
      pages = [...touched].sort((x, y) => x - y).map((p) => ({ page: p + 1, before: before[p], after: after[p] }));
    }
    // Saved onto the walls as they stand now, unless this wall changed while its order was read (its stamps aside: the
    // page's first-run seed is stamped as it is read).
    const bare = (x: Wall) => JSON.stringify({ ...x, createdAt: 0, updatedAt: 0 });
    const nowWalls = await storedWalls(api, need);
    const cur = nowWalls.find((x) => x.id === was.id);
    if (!cur || bare(cur) !== bare(was)) throw new Error("the wall changed on the site while its order was read: call again");
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const { next, stamped } = withUpsertedWall(nowWalls, w, Date.now(), mode);
    need(await api.post(wallsPrefPath, { value: { walls: next } }), "saving the wall");
    return {
      changed: true, id: stamped.id, ...(a.reset ? { arrangement_cleared: true } : { pages, arranged_by_hand: true }),
      ...(d.origin ? { open_it: `${d.origin}/#/wall/${encodeURIComponent(stamped.id)}/overview` } : {}),
    };
  }), true);
}

/** A wall's indicators (the wall page's Indicators panel): on every tile, its apply to all, or on tiles, an edit on one. */
export function setWallIndicatorsTool(k: Kit): void {
  const { tool, d, api, need } = k;
  const { tryRun } = tryKit(k);
  tool("set_wall_indicators", {
    title: "Set a chart wall's indicators",
    description: [
      "Set the indicators a wall's tiles draw on Chart Walls, as the wall page's Indicators panel does. `indicators` are alert-engine calls (sma(50), rsi(14), bbands(20, 2); list_indicators has them), each Charts' own indicator where the two agree, else the engine's line (`engine_lines`).",
      "With no `tiles` they go on every tile, as the panel's apply to all: they become the wall's own, and a tile's own indicators are dropped (`tiles_reset`). With `tiles` (on a pairs wall A/B) they go on those only, as an edit on one tile does; while the wall's Sync is on, that edit is every tile's.",
      "They are added beside what the tiles draw now, unless `replace: true`, which makes them exactly these (none given: no indicators).",
      "A tile is a line, one value a bar, so each call is checked on the tiles' lines as the engine computes one there: one that reads highs, lows, opens or volume, or that Charts draws on candles only, is refused and nothing is saved. A tile it can't be drawn on is named (`not_drawn_on`).",
    ].join(" "),
    inputSchema: {
      wall: z.string().min(1).max(120),
      indicators: z.array(z.string().min(1).max(200)).max(8).default([]),
      tiles: z.array(z.string().min(1).max(40)).min(1).max(50).optional(),
      replace: z.boolean().default(false),
    },
    // Destructive: on every tile it drops a tile's own indicators, and `replace` drops what the tiles drew.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false, title: "Set a chart wall's indicators" },
  }, (async (a: { wall: string; indicators: string[]; tiles?: string[]; replace: boolean }, ctx: Ctx) => {
    const exprs = [...new Set(a.indicators.map((e) => e.trim()).filter(Boolean))];
    if (!exprs.length && !a.replace) throw new Error("give `indicators`, or `replace: true` with none to take the tiles' indicators off");
    for (const e of exprs) {
      if (/[<>]|[=!]=/.test(e.replace(/'[^']*'|"[^"]*"/g, ""))) throw new Error(`"${e}" is a test, not an indicator: give the call alone (sma(50), not close > sma(50))`);
      if (/_(weekly|monthly)\s*$/i.test(e)) throw new Error(`"${e}": a tile's indicators are on the tile's own bars (its C / W / M chip sets them): give the call without _weekly or _monthly`);
    }
    if (exprs.length && !d.series) throw new Error("the indicator engine isn't running on the server, so the indicators can't be checked: nothing was saved");
    const walls = await storedWalls(api, need);
    const was = wallNamed(walls, a.wall);
    const sync = !!was.template.syncEdits;
    const asked = a.tiles ? [...new Set(a.tiles.map((t) => t.trim().toUpperCase()))] : undefined;
    if (asked && sync && asked.length > 1) throw new Error("the wall's Sync is on, so an edit on any tile is every tile's: give one tile, or no `tiles` (every tile)");
    const busy = { changed: false, running: true, note: "the site is busy with another run: call set_wall_indicators again with the same arguments" };
    const order = await tryRun("research-wall-order", { wall: was }, true, ctx);
    if (order.status === "running") return busy;
    const tickers = ((order.data as { tickers?: string[] } | undefined)?.tickers ?? []) as string[];
    for (const tk of asked ?? []) {
      if (!tickers.includes(tk)) throw new Error(`${tk} is no tile of this wall${was.source.kind === "pairs" ? " (a pairs wall's tiles are A/B)" : ""}`);
    }
    const run = await tryRun("research-wall-indicators", { wall: was, tiles: asked, expressions: exprs, replace: a.replace, lines: asked ?? tickers }, true, ctx);
    if (run.status === "running") return busy;
    const r = run.data as {
      wall: Wall; labels: string[]; engine: string[]; omitted: string[]; valuations: string[]; onCandlesOnly: string[]; lines: Record<string, string>;
    };
    if (r.valuations.length) throw new Error(`a valuation is a series, not an indicator on a tile: plot it as the tiles' series (edit_wall's \`metric\` or \`tile_series\`) (${r.valuations.join(", ")})`);
    if (r.onCandlesOnly.length) throw new Error(`Charts draws ${r.onCandlesOnly.map((e) => `"${e}"`).join(", ")} on candles only, and a wall's tiles are lines: it would draw nothing there, so nothing was saved`);

    // The engine's check, on each tile's line: the first series it plots (a pair's tile on its first leg's, the same kind
    // of line), its values as closes, told it lacks candles. A tile whose line the site has no stored series of isn't checked.
    const notOn: Record<string, Record<string, string>> = {};
    let unchecked = 0;
    if (exprs.length) {
      const byMetric = new Map<string, Awaited<ReturnType<typeof k.trailing>>>();
      const lineOf = new Map<string, Bars | null>();
      for (const [tile, metric] of Object.entries(r.lines)) {
        if (!byMetric.has(metric)) byMetric.set(metric, await k.trailing(api, metric, 17 * 252));
        const s2 = byMetric.get(metric)![tile.split("/")[0]];
        const pts = (s2?.dates ?? []).map((day, i) => ({ day, v: s2!.values[i] })).filter((x) => Number.isFinite(x.v));
        const vs = pts.map((x) => x.v);
        lineOf.set(tile, pts.length ? { dates: pts.map((x) => x.day), open: vs, high: vs, low: vs, close: vs } : null);
      }
      unchecked = [...lineOf.values()].filter((b) => !b).length;
      for (const expression of exprs) {
        const fails: Record<string, string> = {};
        let ok = 0;
        for (const [tile, bars] of lineOf) {
          if (!bars) continue;
          try { await d.series!(expression, bars, "candles"); ok++; } catch (e) { fails[tile] = (e as Error).message; }
        }
        const failed = Object.keys(fails);
        if (!ok && failed.length) throw new Error(`the engine can't compute "${expression}" on the wall's tiles, lines of one value a bar (no highs, lows, opens or volume): ${fails[failed[0]]}`);
        if (failed.length) notOn[expression] = Object.fromEntries(failed.slice(0, 20).map((t) => [t, fails[t]]));
      }
    }

    const w = r.wall;
    const bare = (x: Wall) => JSON.stringify({ ...x, createdAt: 0, updatedAt: 0 });
    if (bare(w) === bare(was)) return { changed: false, id: was.id, note: "the tiles draw these already: nothing written" };
    const nowWalls = await storedWalls(api, need);
    const cur = nowWalls.find((x) => x.id === was.id);
    if (!cur || bare(cur) !== bare(was)) throw new Error("the wall changed on the site while its tiles were read: call again");
    const mode = String(need(await api.get("/api/data-mode"), "the site's data source")?.active ?? "bloomberg");
    const { next, stamped } = withUpsertedWall(nowWalls, w, Date.now(), mode);
    need(await api.post(wallsPrefPath, { value: { walls: next } }), "saving the wall");
    const reset = Object.entries(was.tileOverrides ?? {}).filter(([tk, o]) => o.indicators && !w.tileOverrides?.[tk]?.indicators).map(([tk]) => tk);
    return {
      changed: true, id: stamped.id, on: asked ?? "every tile",
      ...(asked && sync ? { sync: "the wall's Sync is on: the edit is the wall's own, so every tile on every page draws it" } : {}),
      indicators: exprs.length ? r.labels : "none", ...(r.engine.length ? { engine_lines: r.engine } : {}), ...(r.omitted.length ? { not_drawn: r.omitted } : {}),
      ...(reset.length ? { tiles_reset: reset } : {}), ...(Object.keys(notOn).length ? { not_drawn_on: notOn } : {}),
      ...(unchecked ? { unchecked_tiles: unchecked, unchecked_why: "the site has no stored series of their line: the engine's note shows under such a tile's indicator row if it can't draw there" } : {}),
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
