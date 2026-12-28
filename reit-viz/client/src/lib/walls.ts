// Chart Wall definitions (docs/chart-wall-plan.md §2–§4).
//
// A wall is a DEFINITION, not a page: a ticker source × a tile template × a
// grid layout (+ optional sort and manual slot overrides). Pages are derived
// arithmetic (page k = ordered[k·size, (k+1)·size)) and every browser window —
// tab or pop-out — is just `#/wall/<id>/<page>`. Definitions live server-side
// in the prefs KV (`walls:v1`) like every other named-template store; nothing
// a wall window renders is persisted by the window itself.
import { useEffect, useMemo, useState } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import type { GridLayout } from "@/components/GridLayoutPicker";
import { useBaskets, type Basket } from "@/lib/useBaskets";
import { getTickersRaw, type TickerMeta } from "@/lib/dataService";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { fetchLatestValues } from "@/lib/wallData";
import { DEFAULT_WALL_METRIC, WALLS_PREF_KEY, newWallId, seedWalls, wallFromTickers, wallsWithout, withUpsertedWall } from "@/lib/wallDefs";
import { postWall, onWall } from "@/lib/wallChannel";
import { normalizeLegs, pairKeysFromLegs, splitPairKey } from "@/lib/wallPairs";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { resolveSavedScope, scopeSymbolOf, type SavedScope } from "@/lib/scopeResolve";
import { MAX_PAIR_LEGS } from "@/lib/pairValuation";
import type { ScopeRow } from "@/lib/groupScope";
import { useReclassificationOverrides, type OverridesMap } from "@/lib/reclassificationOverrides";
import { applyClassOverrides, effectiveGlobalRows } from "@/lib/classOverrideApply";
import type { ActiveIndicators, SubTransformSetting } from "@/components/ChartPane";
import { useDataRev } from "@/lib/dataRefresh";
import { setTileOverride, wallPageSize } from "@/lib/wallCardEdits";

export type WallSource =
  | { kind: "universe" }                 // every workbook ticker that carries the tile metric
  | { kind: "basket"; id: string }       // live — follows basket membership
  | { kind: "list"; tickers: string[] }  // frozen
  // Every A/B pair of a leg set — hand-picked `legs`, or (with `basketId`)
  // the basket's live membership. Tiles plot A ÷ B of the tile metric.
  // `excluded` = pair keys removed from the wall (the legs stay).
  // With `scope` the legs are a classification group's members: the Walls
  // page re-resolves the rule and refreshes `legs` (the stored snapshot every
  // other consumer reads), so the wall follows the group and the universe.
  | { kind: "pairs"; legs: string[]; basketId?: string; excluded?: string[]; scope?: SavedScope }
  // A classification group, live: a rule, so it follows the universe.
  | { kind: "class"; scope: SavedScope };

export interface WallTileTemplate {
  /** Series plotted in each tile (one pane, overlaid). Default ["P/FFO FY2"]. */
  metrics: string[];
  /** Also overlay `close` (the "Price vs P/FFO" look in one pane). */
  overlayClose?: boolean;
  /** Sync the time axis across the tiles of one window (default true). */
  sync?: boolean;
  /** Crosshair date sync: within the window (default), across every open
   *  window of this wall, or off. */
  crosshair?: "off" | "window" | "all";
  /** Visible period on every tile ("3M" | "6M" | "YTD" | "1Y" | … | "Max"). Default Max. */
  range?: string;
  /** Indicators every tile renders (the same object Charts' panes use —
   *  MAs, Bollinger, RSI sub-panes, …). Set from the wall page's Indicators
   *  panel ("apply to all") or a saved Indicator Set on the wall card. */
  indicators?: ActiveIndicators;
  /** Tile view toggles every tile renders: LOG scale, Raw / Z / % / SymLog,
   *  and the C / W / M display frequency (docs/wall-sync-plan.md W1). */
  view?: TileView;
  /** Sync mode: an edit made on ANY tile (indicators or view toggles) is
   *  written to this template and cleared from every tile override, so every
   *  tile on every page follows it. Off = edits stay on that tile. */
  syncEdits?: boolean;
  /** Grid lines on every tile: major horizontal, minor horizontal, vertical
   *  (each off / normal / bold). Unset = follow the app's grid setting (W2). */
  grid?: import("./gridPref").GridLines;
}

export interface TileView {
  log?: boolean;
  transform?: SubTransformSetting;
  freq?: "chart" | "weekly" | "monthly";
}

export interface WallSort {
  /** source = keep the source's order; ticker = A→Z; metric = by that
   *  metric's latest value (defaults to the tile metric). */
  by: "source" | "ticker" | "metric";
  metric?: string;
  dir: "asc" | "desc";
}

export interface Wall {
  id: string;
  name: string;
  source: WallSource;
  layout: GridLayout;
  /** Tiles per page; defaults to the layout's slot count. */
  pageSize?: number;
  template: WallTileTemplate;
  sort?: WallSort;
  /** Manual per-page slot overrides (page index → tickers, null = empty
   *  slot). When present for a page it wins over the arithmetic. Any drag in
   *  the arranger materializes ALL pages so moves stay consistent. */
  slots?: Record<string, (string | null)[]>;
  /** Per-TICKER template overrides (a name without FFO shows P/AFFO, …).
   *  Keyed by ticker so the override follows the name across pages/sorts.
   *  Only the fields set here differ from `template`. */
  tileOverrides?: Record<string, TileOverride>;
  createdAt: number;
  updatedAt: number;
  /** Data mode it was last saved in (absent = before data modes = Bloomberg). */
  dataMode?: string;
}

export interface TileOverride {
  metrics?: string[];
  overlayClose?: boolean;
  /** This tile's own indicators (replaces the wall's, not merged). */
  indicators?: ActiveIndicators;
  /** This tile's own view toggles (each field wins over the wall's). */
  view?: TileView;
}

const EMPTY_IND: ActiveIndicators = {};

/** The template a given ticker's tile actually renders with. */
export function effectiveTileTemplate(wall: Wall, ticker: string): {
  metrics: string[]; overlayClose: boolean; indicators: ActiveIndicators; view: TileView; overridden: boolean; indicatorsOverridden: boolean;
} {
  const o = wall.tileOverrides?.[ticker.toUpperCase()];
  const metrics = o?.metrics?.length ? o.metrics : (wall.template.metrics?.length ? wall.template.metrics : [DEFAULT_WALL_METRIC]);
  const overlayClose = o?.overlayClose ?? !!wall.template.overlayClose;
  const indicators = o?.indicators ?? wall.template.indicators ?? EMPTY_IND;
  const view: TileView = { ...(wall.template.view ?? {}), ...(o?.view ?? {}) };
  return {
    metrics, overlayClose, indicators, view,
    overridden: !!o && ((o.metrics?.length ?? 0) > 0 || o.overlayClose != null),
    indicatorsOverridden: !!o?.indicators,
  };
}

/** Do any tiles carry their own indicators or view toggles (i.e. differ
 *  from the wall default)? Used before switching Sync on. */
export function wallTilesDiffer(wall: Wall): boolean {
  return Object.values(wall.tileOverrides ?? {}).some((o) => !!o.indicators || (o.view && Object.keys(o.view).length > 0));
}

/** Drop every tile's own indicators and view toggles, keeping metric
 *  overrides. `fields` narrows it to just those fields. */
export function clearTileEdits(wall: Wall, fields: { indicators?: boolean; view?: (keyof TileView)[] } = { indicators: true, view: ["log", "transform", "freq"] }): Wall {
  if (!wall.tileOverrides) return wall;
  let next = wall;
  for (const [tk, o] of Object.entries(wall.tileOverrides)) {
    const nv = { ...(o.view ?? {}) };
    for (const k of fields.view ?? []) delete nv[k];
    next = setTileOverride(next, tk, { ...o, indicators: fields.indicators ? undefined : o.indicators, view: nv });
  }
  return next;
}

/** Write one tile edit. Sync on -> the wall template takes it and every tile
 *  override loses that field, so all tiles on all pages follow. Sync off ->
 *  it becomes that ticker's override only. */
export function applyTileEdit(wall: Wall, ticker: string, edit: { indicators?: ActiveIndicators; view?: Partial<TileView> }): Wall {
  if (wall.template.syncEdits) {
    const template = { ...wall.template };
    if (edit.indicators) template.indicators = edit.indicators;
    if (edit.view) template.view = { ...(template.view ?? {}), ...edit.view };
    return clearTileEdits({ ...wall, template }, {
      indicators: !!edit.indicators,
      view: edit.view ? (Object.keys(edit.view) as (keyof TileView)[]) : [],
    });
  }
  const tk = ticker.toUpperCase();
  const cur = wall.tileOverrides?.[tk] ?? {};
  return setTileOverride(wall, tk, {
    ...cur,
    ...(edit.indicators ? { indicators: edit.indicators } : {}),
    ...(edit.view ? { view: { ...(cur.view ?? {}), ...edit.view } } : {}),
  });
}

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

// The store's key, the tile default, ids and the first-run seed live in lib/wallDefs (no React), which the
// connector's save_wall builds a wall with too.
export { WALLS_PREF_KEY, DEFAULT_WALL_METRIC, newWallId, seedWalls } from "@/lib/wallDefs";

// Tiles a page and a tile's own settings, with the card's other edits, live in lib/wallCardEdits (no React).
export { wallPageSize, setTileOverride };

/** Resolve the wall's ticker list from its source (unsorted). `metas` = getTickers()
 *  (the FULL list) — so a "universe" source must drop the workbook exclusions
 *  (`excluded`), as every other universe view does. Hand-picked lists and
 *  baskets are the user's own choice and are kept as they are. */
export function resolveWallTickers(wall: Wall, baskets: Basket[], metas: TickerMeta[], excluded?: Set<string>, globalRows: ScopeRow[] = []): string[] {
  const src = wall.source;
  let out: string[];
  if (src.kind === "list") out = src.tickers;
  else if (src.kind === "class") {
    out = resolveSavedScope(src.scope, metas as ScopeRow[], globalRows)
      .filter((r) => !excluded?.has(String(r.ticker).toUpperCase()))
      .map((r) => r.symbol);
  }
  else if (src.kind === "pairs") {
    const drop = new Set((src.excluded ?? []).map((k) => k.toUpperCase()));
    out = pairKeysFromLegs(wallPairLegs(wall, baskets)).filter((k) => !drop.has(k));
  } else if (src.kind === "basket") out = baskets.find((b) => b.id === src.id)?.tickers ?? [];
  else {
    const m0 = wall.template.metrics[0];
    out = metas.filter((m) => (!m0 || m.metrics?.includes(m0)) && !excluded?.has(m.ticker.toUpperCase())).map((m) => m.ticker);
  }
  const seen = new Set<string>();
  return out.map((t) => t.toUpperCase()).filter((t) => t && !seen.has(t) && seen.add(t));
}

/** A group pairs wall's legs (pages/Walls WallGroupEditor's `ranked`): the group's members, the largest by market cap
 *  first, once each, the first MAX_PAIR_LEGS of them; `total` is how many names the group has. */
export function wallGroupPairLegs(members: ScopeRow[]): { legs: string[]; total: number } {
  const seen = new Set<string>();
  const syms = [...members]
    .sort((a, b) => (Number(b.marketCapMM) || 0) - (Number(a.marketCapMM) || 0))
    .map((r) => (scopeSymbolOf(r) ?? "").toUpperCase())
    .filter((t) => t && !seen.has(t) && seen.add(t));
  return { legs: syms.slice(0, MAX_PAIR_LEGS), total: syms.length };
}

/** The workbook rows a wall reads (useWallTickers): every workbook name, with the reclassifications from Universe ›
 *  Workbook / Global applied (group walls follow them). */
export const wallMetas = (rawMetas: TickerMeta[], overrides: OverridesMap): TickerMeta[] => applyClassOverrides(rawMetas as any[], overrides) as TickerMeta[];

/** Only a global group wall pays for the 9,414-name file. */
export const wallNeedsGlobal = (wall: Wall | undefined): boolean => wall?.source.kind === "class" && wall.source.scope.source === "global";

/** The Global rows a global group wall reads, as loaded: a wall lists companies, not the rows the alert database no
 *  longer lists. */
export async function wallGlobalRecords(): Promise<ScopeRow[]> {
  const g = await import("@/lib/globalUniverse");
  return (await g.loadGlobalRecords()).filter((r) => !g.isDelistedGlobal(r)) as ScopeRow[];
}

/** Those rows with the reclassifications applied. */
export const wallGlobalRows = (rawGlobalRows: ScopeRow[], rawMetas: TickerMeta[], overrides: OverridesMap): ScopeRow[] =>
  effectiveGlobalRows(rawGlobalRows as any[], rawMetas as any[], overrides) as ScopeRow[];

/** The names left off a wall: the workbook's hidden names, and a global group's the Global Universe's too. */
export const wallExcludedSet = (needsGlobal: boolean, excluded: Set<string>, excludedGlobal: Set<string>): Set<string> =>
  needsGlobal ? new Set([...excluded, ...excludedGlobal]) : excluded;

/** A group wall's tiles outside the workbook, which plot prices only (useWallTickers' names and price-only flags). */
export function wallPriceOnlyMetas(wall: Wall | undefined, metas: TickerMeta[], globalRows: ScopeRow[]): TickerMeta[] {
  if (wall?.source.kind !== "class") return [];
  return resolveSavedScope(wall.source.scope, metas as ScopeRow[], globalRows)
    .filter((r) => !r.inWorkbook)
    .map((r) => ({ ticker: r.symbol, name: r.name ?? r.symbol, priceOnly: true }) as unknown as TickerMeta);
}

/** Price metrics exist for any name; everything else needs a workbook. */
const PRICE_TILE_METRICS = new Set(["close", "open", "high", "low", "volume", "Volume"]);

/** Why a tile is blank, when the cause is a name outside the workbook. */
export function priceOnlyTileNote(ticker: string, metric: string, metas: (TickerMeta & { priceOnly?: boolean })[]): string | null {
  const t = ticker.toUpperCase();
  const m = metas.find((x) => x.ticker.toUpperCase() === t);
  if ((m && !m.priceOnly) || PRICE_TILE_METRICS.has(metric)) return null;
  return `Price-only name: no ${metric} outside the workbook. Set this tile to close.`;
}

/** The leg set of a pairs wall (basket members when it follows a basket;
 *  deduped, capped); [] for any other wall. */
export function wallPairLegs(wall: Wall, baskets: Basket[]): string[] {
  const src = wall.source;
  if (src.kind !== "pairs") return [];
  const raw = src.basketId ? baskets.find((b) => b.id === src.basketId)?.tickers ?? [] : src.legs;
  return normalizeLegs(raw);
}

/** loadWallSeries' pair option for a wall: its legs when it is a pairs wall. */
export function wallPairOpt(wall: Wall | undefined, baskets: Basket[]): { legs: ReadonlySet<string> } | undefined {
  return wall?.source.kind === "pairs" ? { legs: new Set(wallPairLegs(wall, baskets)) } : undefined;
}

/** Latest value of each pair = latest(A) ÷ latest(B) (sort-by-metric on a pairs wall). */
function withPairLatest(keys: string[], legs: ReadonlySet<string>, latest: Map<string, number | null>): Map<string, number | null> {
  const out = new Map(latest);
  for (const k of keys) {
    const ab = splitPairKey(k, legs);
    if (!ab) continue;
    const a = latest.get(ab[0]), b = latest.get(ab[1]);
    out.set(k, a != null && b != null && Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : null);
  }
  return out;
}

/** Apply the wall's sort. `latest` = ticker → latest value of the sort metric. */
export function orderWallTickers(wall: Wall, tickers: string[], latest?: Map<string, number | null>): string[] {
  const s = wall.sort;
  if (!s || s.by === "source") return tickers;
  const dir = s.dir === "desc" ? -1 : 1;
  const arr = tickers.map((t, i) => ({ t, i }));
  if (s.by === "ticker") {
    arr.sort((a, b) => dir * a.t.localeCompare(b.t) || a.i - b.i);
  } else {
    if (!latest) return tickers;
    arr.sort((a, b) => {
      const va = latest.get(a.t), vb = latest.get(b.t);
      const na = va == null || !Number.isFinite(va), nb = vb == null || !Number.isFinite(vb);
      if (na && nb) return a.i - b.i;
      if (na) return 1;
      if (nb) return -1;
      return dir * ((va as number) - (vb as number)) || a.i - b.i;
    });
  }
  return arr.map((x) => x.t);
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

/** Remove a ticker from a list/universe wall (universe becomes a frozen list). */
export function removeTickerFromWall(wall: Wall, ticker: string, currentTickers: string[]): Wall {
  const tk = ticker.toUpperCase();
  const rest = currentTickers.filter((t) => t !== tk);
  if (wall.source.kind === "basket") return wall; // basket membership is edited on the basket
  if (wall.source.kind === "pairs") {
    // Drop the pair, keep its legs (the other pairs they form stay).
    const excluded = [...new Set([...(wall.source.excluded ?? []), tk])];
    return { ...wall, source: { ...wall.source, excluded }, slots: undefined };
  }
  return { ...wall, source: { kind: "list", tickers: rest }, slots: undefined };
}

/** Append a ticker to a list/universe wall (universe becomes a frozen list). */
export function addTickerToWall(wall: Wall, ticker: string, currentTickers: string[]): Wall {
  const tk = ticker.toUpperCase();
  if (wall.source.kind === "basket") return wall;
  if (wall.source.kind === "pairs") {
    // A removed pair comes back; a plain ticker joins the leg set (hand-picked legs only).
    const src = wall.source;
    if (src.excluded?.includes(tk)) return { ...wall, source: { ...src, excluded: src.excluded.filter((k) => k !== tk) }, slots: undefined };
    if (src.basketId || src.legs.includes(tk)) return wall;
    // Group pairs: the name joins the group's typed names, so re-resolving keeps it.
    if (src.scope) {
      const manual = [...new Set([...(src.scope.manual ?? []), tk])];
      return { ...wall, source: { ...src, legs: [...src.legs, tk], scope: { ...src.scope, manual } }, slots: undefined };
    }
    return { ...wall, source: { ...src, legs: [...src.legs, tk] }, slots: undefined };
  }
  if (currentTickers.includes(tk)) return wall;
  return { ...wall, source: { kind: "list", tickers: [...currentTickers, tk] }, slots: undefined };
}

/** URL for one page of a wall. Kiosk lives in the REAL query string (the app
 *  is a hash router; hash-side queries are not parsed). */
export function wallPageUrl(wallId: string, page: number, kiosk = true): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}${kiosk ? "?kiosk=1" : ""}#/wall/${encodeURIComponent(wallId)}/${page + 1}`;
}

/** The whole wall as sparkline thumbnails on one screen. */
export function wallOverviewUrl(wallId: string, kiosk = true): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}${kiosk ? "?kiosk=1" : ""}#/wall/${encodeURIComponent(wallId)}/overview`;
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

export function getWallsSync(): Wall[] {
  return cache ?? [];
}

export function saveWalls(walls: Wall[]): void {
  cache = walls;
  saveServerPref(WALLS_PREF_KEY, { walls });
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  // Live edit → every open wall window re-flows without a reload. The payload
  // rides along because the server POST is debounced (a peer re-fetching
  // immediately would read the stale value).
  postWall({ type: "walls", walls });
}

/** A peer window sent fresh definitions: adopt them without re-persisting. */
export function applyWallsFromPeer(walls: Wall[]): void {
  if (!Array.isArray(walls)) return;
  cache = walls;
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function upsertWall(wall: Wall): Wall {
  const { next, stamped } = withUpsertedWall(cache ?? [], wall, Date.now(), BOOT_DATA_MODE);
  saveWalls(next);
  return stamped;
}

export function deleteWall(id: string): void {
  saveWalls(wallsWithout(cache ?? [], id));
}

export function duplicateWall(id: string): Wall | undefined {
  const src = (cache ?? []).find((w) => w.id === id);
  if (!src) return undefined;
  const now = Date.now();
  return upsertWall({ ...src, id: newWallId(), name: `${src.name} (copy)`, createdAt: now, updatedAt: now });
}

/** Hand-off from other pages (Weekly Ranks order, a basket, a selection):
 *  create a wall and return it. `source` defaults to a frozen list of `tickers`. */
export function createWallFromTickers(
  name: string,
  tickers: string[],
  opts: { metric?: string; source?: WallSource; layout?: GridLayout } = {},
): Wall {
  const now = Date.now();
  return upsertWall(wallFromTickers(name, tickers, opts, now, newWallId()));
}

export function useWalls(): { walls: Wall[]; ready: boolean } {
  const [walls, setWalls] = useState<Wall[]>(cache ?? []);
  const [ready, setReady] = useState(cache !== null);
  useEffect(() => {
    let alive = true;
    loadWalls().then((w) => { if (alive) { setWalls(w); setReady(true); } });
    const onChange = () => setWalls(cache ?? []);
    window.addEventListener(CHANGE_EVENT, onChange);
    const offPeer = onWall((m) => { if (m.type === "walls") applyWallsFromPeer(m.walls); });
    return () => { alive = false; window.removeEventListener(CHANGE_EVENT, onChange); offPeer(); };
  }, []);
  return { walls, ready };
}

let metasCache: TickerMeta[] | null = null;

/** Ordered ticker list for a wall: source → sort (with latest values when
 *  sorting by metric). Shared by the index/arranger and the wall page. */
export function useWallTickers(wall: Wall | undefined): { tickers: string[]; pages: number; metas: TickerMeta[] } {
  const { baskets } = useBaskets();
  const excluded = useExcludedTickers("workbook");
  const [rawMetas, setMetas] = useState<TickerMeta[]>(metasCache ?? []);
  useEffect(() => {
    if (metasCache) return;
    // RAW: the overrides are applied just below from the live map (a cached effective list
    // would keep a reverted name in its old group).
    getTickersRaw().then((m) => { metasCache = m; setMetas(m); }).catch(() => {});
  }, []);
  // Group walls follow reclassifications from Universe › Workbook / Global (one store).
  const overrides = useReclassificationOverrides();
  const metas = useMemo(() => wallMetas(rawMetas, overrides), [rawMetas, overrides]);
  const sortMetric = wall?.sort?.by === "metric" ? (wall.sort.metric || wall.template.metrics[0] || DEFAULT_WALL_METRIC) : null;
  const [latest, setLatest] = useState<{ metric: string; map: Map<string, number | null> } | null>(null);
  const needsGlobal = wallNeedsGlobal(wall);
  const excludedGlobal = useExcludedTickers("global");
  const [rawGlobalRows, setGlobalRows] = useState<ScopeRow[]>([]);
  const globalRows = useMemo(() => wallGlobalRows(rawGlobalRows, rawMetas, overrides), [rawGlobalRows, rawMetas, overrides]);
  useEffect(() => {
    if (!needsGlobal) return;
    let alive = true;
    wallGlobalRecords()
      .then((recs) => { if (alive) setGlobalRows(recs); })
      .catch(() => {});
    return () => { alive = false; };
  }, [needsGlobal]);
  const dataRev = useDataRev();
  useEffect(() => {
    if (!sortMetric) return;
    let alive = true;
    fetchLatestValues(sortMetric).then((map) => { if (alive) setLatest({ metric: sortMetric, map }); }).catch(() => {});
    return () => { alive = false; };
  }, [sortMetric, dataRev]);
  const tickers = useMemo(() => {
    if (!wall) return [];
    const raw = resolveWallTickers(wall, baskets, metas, wallExcludedSet(needsGlobal, excluded, excludedGlobal), globalRows);
    let map = sortMetric && latest?.metric === sortMetric ? latest.map : undefined;
    if (map && wall.source.kind === "pairs") map = withPairLatest(raw, new Set(wallPairLegs(wall, baskets)), map);
    return orderWallTickers(wall, raw, map);
  }, [wall, baskets, metas, sortMetric, latest, excluded, excludedGlobal, needsGlobal, globalRows]);
  const pages = wall ? wallPageCount(wall, tickers) : 1;
  // Names and the price-only flag for tiles outside the workbook.
  const allMetas = useMemo(() => {
    if (wall?.source.kind !== "class") return metas;
    return [...metas, ...wallPriceOnlyMetas(wall, metas, globalRows)];
  }, [wall, metas, globalRows]);
  return { tickers, pages, metas: allMetas };
}

// ── As-of replay (docs/wall-sync-plan.md W3) ──────────────────────────────
// A replay is an `anchorDate` on Fractal Trendlines and/or Trendlines v2.

/** The as-of date an indicator set replays at, or null when live. */
export function replayDateOf(ind?: ActiveIndicators | null): string | null {
  return ind?.fractalLines?.anchorDate || ind?.autoTrendlineCfg?.anchorDate || null;
}

/** The same indicators, back on the latest bar (lines stay on). */
export function withoutReplay(ind: ActiveIndicators): ActiveIndicators {
  const next: ActiveIndicators = { ...ind };
  if (next.fractalLines?.anchorDate) {
    const { anchorDate: _a, ...fl } = next.fractalLines;
    next.fractalLines = fl;
  }
  if (next.autoTrendlineCfg?.anchorDate) {
    const { anchorDate: _b, ...cfg } = next.autoTrendlineCfg;
    next.autoTrendlineCfg = cfg;
  }
  return next;
}

/** Which tiles replay, and at which dates. `wallDefault` = the template's date
 *  (every tile without its own indicators follows it). */
export function wallReplayState(wall: Wall, tickers: string[]): { wallDefault: string | null; tiles: { ticker: string; date: string }[]; dates: string[] } {
  const tiles: { ticker: string; date: string }[] = [];
  for (const tk of tickers) {
    const d = replayDateOf(effectiveTileTemplate(wall, tk).indicators);
    if (d) tiles.push({ ticker: tk, date: d });
  }
  return { wallDefault: replayDateOf(wall.template.indicators), tiles, dates: [...new Set(tiles.map((t) => t.date))].sort() };
}

/** Go live: clear every replay date on the wall (template and every tile). */
export function goLive(wall: Wall): Wall {
  const template = wall.template.indicators ? { ...wall.template, indicators: withoutReplay(wall.template.indicators) } : wall.template;
  const tileOverrides = wall.tileOverrides
    ? Object.fromEntries(Object.entries(wall.tileOverrides).map(([tk, o]) => [tk, o.indicators ? { ...o, indicators: withoutReplay(o.indicators) } : o]))
    : undefined;
  return { ...wall, template, tileOverrides };
}
