// Wall templates: a wall's LOOK saved by name and re-used on any source —
// layout, page size, tile template (metrics, + close, sync, crosshair, range,
// indicators) and sort. Never the source, manual slots or per-ticker
// overrides (those belong to a specific set of names).
// Stored in the prefs KV (`wall-templates:v1`) like walls themselves.
import { useEffect, useState } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { cloneIndicators } from "@/components/IndicatorsPanel";
import type { GridLayout } from "@/components/GridLayoutPicker";
import { newWallId, upsertWall, summarizeIndicators, type Wall, type WallSort, type WallSource, type WallTileTemplate } from "@/lib/walls";

export interface WallTemplate {
  id: string;
  name: string;
  layout: GridLayout;
  pageSize?: number;
  template: WallTileTemplate;
  sort?: WallSort;
  createdAt: number;
}

export const WALL_TEMPLATES_PREF_KEY = "wall-templates:v1";
const CHANGE_EVENT = "reit-viz:wall-templates:changed";
let cache: WallTemplate[] | null = null;
let loading: Promise<WallTemplate[]> | null = null;

const copyTemplate = (t: WallTileTemplate): WallTileTemplate => ({
  ...t,
  metrics: [...(t.metrics ?? [])],
  indicators: t.indicators ? cloneIndicators(t.indicators) : undefined,
});

export async function loadWallTemplates(): Promise<WallTemplate[]> {
  if (cache) return cache;
  loading ??= loadServerPref<{ templates: WallTemplate[] }>(WALL_TEMPLATES_PREF_KEY).then((stored) => {
    cache = Array.isArray(stored?.templates) ? stored!.templates : [];
    return cache;
  });
  return loading;
}

// Writes only after the load resolved, so a save can never clobber the
// server copy with an empty pre-hydration list.
async function saveWallTemplates(next: WallTemplate[]): Promise<void> {
  await loadWallTemplates();
  cache = next;
  saveServerPref(WALL_TEMPLATES_PREF_KEY, { templates: next });
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

/** Save `wall`'s look as a template. Same name (case-insensitive) = overwrite. */
export async function saveWallAsTemplate(wall: Wall, name: string): Promise<WallTemplate> {
  const cur = await loadWallTemplates();
  const existing = cur.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const tpl: WallTemplate = {
    id: existing?.id ?? `wt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    layout: wall.layout,
    pageSize: wall.pageSize,
    template: copyTemplate(wall.template),
    sort: wall.sort ? { ...wall.sort } : undefined,
    createdAt: Date.now(),
  };
  await saveWallTemplates(existing ? cur.map((t) => (t.id === existing.id ? tpl : t)) : [...cur, tpl]);
  return tpl;
}

export async function deleteWallTemplate(id: string): Promise<void> {
  const cur = await loadWallTemplates();
  await saveWallTemplates(cur.filter((t) => t.id !== id));
}

/** The wall with the template's look; its source and per-ticker overrides
 *  stay, the manual slot arrangement is reset (the layout may differ). */
export function applyWallTemplate(wall: Wall, tpl: WallTemplate): Wall {
  return { ...wall, layout: tpl.layout, pageSize: tpl.pageSize, template: copyTemplate(tpl.template), sort: tpl.sort ? { ...tpl.sort } : undefined, slots: undefined };
}

export function createWallFromTemplate(tpl: WallTemplate, name: string, source: WallSource = { kind: "universe" }): Wall {
  const now = Date.now();
  return upsertWall({
    id: newWallId(), name, source,
    layout: tpl.layout, pageSize: tpl.pageSize, template: copyTemplate(tpl.template), sort: tpl.sort ? { ...tpl.sort } : undefined,
    createdAt: now, updatedAt: now,
  });
}

export function useWallTemplates(): WallTemplate[] {
  const [list, setList] = useState<WallTemplate[]>(cache ?? []);
  useEffect(() => {
    let alive = true;
    loadWallTemplates().then((t) => { if (alive) setList(t); });
    const onChange = () => setList(cache ?? []);
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => { alive = false; window.removeEventListener(CHANGE_EVENT, onChange); };
  }, []);
  return list;
}

/** One-line description ("4×2 · P/FFO FY2 + close · sort ↓ · 3 indicators"). */
export function describeWallTemplate(t: WallTemplate): string {
  const parts = [t.layout.replace("x", "×"), `${t.template.metrics.join(" + ")}${t.template.overlayClose ? " + close" : ""}`];
  if (t.template.range && t.template.range !== "Max") parts.push(t.template.range);
  if (t.sort && t.sort.by !== "source") parts.push(t.sort.by === "ticker" ? "A→Z" : `sort ${t.sort.dir === "desc" ? "↓" : "↑"}${t.sort.metric ? ` ${t.sort.metric}` : ""}`);
  const ind = summarizeIndicators(t.template.indicators);
  if (ind.length) parts.push(ind.join(", "));
  return parts.join(" · ");
}
