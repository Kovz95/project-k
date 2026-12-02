// Weekly Ranks rankings store (docs/weekly-ranks-rebuild-plan.md §1.3–§1.4).
//
// ONE server pref blob, `reit-viz:weekly-ranks:rankings`, shared by both data modes
// like baskets and the Long/Short Book (the key is not in dataModeBoot's per-mode
// list). Boots from the localStorage copy, then the server copy wins.
//
// On first hydrate each data mode's old `reit-viz:weekly-ranks:lists` blob is folded
// in once (lib/rankingsModel.migrateLists): lossless, the old blobs are left as they
// are, and a mode is only marked done after its lists were read from the server.
import { useSyncExternalStore } from "react";
import { loadServerPref, loadServerPrefInModeChecked, saveServerPref } from "@/lib/serverPrefs";
import { BOOT_DATA_MODE, type BootDataMode } from "@/lib/dataModeBoot";
import { createSavedBasket, loadSavedBaskets, savedBasketsLoaded } from "@/lib/useBaskets";
import { getAutoBaskets } from "@/lib/autoBaskets";
import {
  emptyBlob, migrateLists, normalizeBlob, rankingHasContent, type LegacyList, type Ranking, type RankingsBlob,
} from "@/lib/rankingsModel";

export const RANKINGS_KEY = "reit-viz:weekly-ranks:rankings";
/** The old per-mode lists (read once for the migration, never written). */
export const LEGACY_LISTS_KEY = "reit-viz:weekly-ranks:lists";

function bootLocal(): RankingsBlob {
  try {
    const raw = localStorage.getItem(RANKINGS_KEY);
    return raw ? normalizeBlob(JSON.parse(raw)) : emptyBlob();
  } catch {
    return emptyBlob();
  }
}

let blob: RankingsBlob = typeof localStorage !== "undefined" ? bootLocal() : emptyBlob();
let hydrated = false;
let hydrating: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Lines from the last migration (also logged to the console). */
export let lastMigrationReport: string[] = [];

export const getRankingsBlob = (): RankingsBlob => blob;
export const areRankingsHydrated = (): boolean => hydrated;

/** Replace the blob: listeners re-render, localStorage now, the server debounced. */
export function setRankingsBlob(next: RankingsBlob): void {
  blob = next;
  emit();
  saveServerPref(RANKINGS_KEY, next);
}

/** Change one ranking (null deletes it). */
export function putRanking(key: string, r: Ranking | null): void {
  const rankings = { ...blob.rankings };
  if (r) rankings[key] = r; else delete rankings[key];
  setRankingsBlob({ ...blob, rankings });
}

export function setActiveRankingKey(key: string): void {
  if (blob.activeKey === key) return;
  setRankingsBlob({ ...blob, activeKey: key });
}

/** An old list id (a saved workspace, a Pair Rank pick) → its ranking key. */
export function resolveLegacyId(id: string): string | null {
  return blob.legacyIds?.[id] ?? null;
}

async function migrate(): Promise<void> {
  const modes: BootDataMode[] = ["bloomberg", "factset"];
  const todo: Array<{ mode: BootDataMode; lists: LegacyList[]; activeId?: string }> = [];
  for (const mode of modes) {
    if (blob.migrated?.[mode]) continue;
    const r = await loadServerPrefInModeChecked<{ activeId?: string; lists?: LegacyList[] }>(LEGACY_LISTS_KEY, mode);
    if (!r.ok) continue; // server unreadable: try again next time
    todo.push({ mode, lists: Array.isArray(r.value?.lists) ? r.value!.lists : [], activeId: r.value?.activeId });
  }
  if (!todo.length) return;
  // New baskets must not collide with a saved basket's name; wait for the real list.
  const saved = await loadSavedBaskets();
  if (!savedBasketsLoaded()) return;
  let next = blob;
  const known = [
    ...saved.map((b) => ({ id: b.id, name: b.name, tickers: b.tickers })),
    ...getAutoBaskets().map((b) => ({ id: b.id, name: b.name, tickers: b.tickers, auto: true })),
  ];
  const report: string[] = [];
  for (const t of todo) {
    const res = migrateLists(next, t.lists, {
      mode: t.mode,
      baskets: known,
      makeId: () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `basket-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      now: new Date().toISOString(),
      // The list you had open in THIS mode becomes the active ranking.
      legacyActiveId: t.mode === BOOT_DATA_MODE ? t.activeId : undefined,
    });
    for (const c of res.create) {
      createSavedBasket(c.name, c.tickers, { id: c.id, dataMode: c.dataMode });
      known.push({ id: c.id, name: c.name, tickers: c.tickers });
    }
    report.push(...res.report.map((x) => `[${t.mode}] ${x}`));
    next = res.blob;
  }
  lastMigrationReport = report;
  if (report.length) console.info("[weekly-ranks] lists folded into rankings:\n" + report.join("\n"));
  setRankingsBlob(next);
}

/** Load the server copy (it wins), then fold in the old lists once per mode. */
export function hydrateRankings(): Promise<void> {
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const srv = await loadServerPref<unknown>(RANKINGS_KEY);
      if (srv) { blob = normalizeBlob(srv); emit(); }
      await migrate();
    } catch (e) {
      console.warn("[weekly-ranks] rankings hydrate failed", e);
    } finally {
      hydrated = true;
      emit();
    }
  })();
  return hydrating;
}

/** Rankings with names, for pickers on other pages (Pair Rank's compare). */
export function rankingSummaries(b: RankingsBlob = blob): Array<{ key: string; label: string; order: string[] }> {
  return Object.entries(b.rankings)
    .filter(([, r]) => rankingHasContent(r) && r.order.length > 0)
    .map(([key, r]) => ({ key, label: r.label || key, order: r.order }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function useRankingsBlob(): RankingsBlob {
  useSyncExternalStore(subscribe, () => version, () => version);
  return blob;
}

export function useRankingsHydrated(): boolean {
  useSyncExternalStore(subscribe, () => version, () => version);
  return hydrated;
}
