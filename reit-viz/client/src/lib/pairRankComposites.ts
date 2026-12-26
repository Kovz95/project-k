// Pair Rank's saved composites (pages/PairRank.tsx's Save, Delete and Load, in the pref reit-viz:pair-rank:composites as
// { composites }), the judges a composite is made of, and Daily Ranks' judging by one (components/dailyRanks/SetupEditor).
// Moved out of the page, the editor, lib/pairRankSettings and the connector's Pair Rank run (server/alerts/pageRuns.ts) as
// they stood, so that the connector's save_pair_composite (server/mcp/siteTools.ts) makes a composite as the page does.
// Its values come from lib/pairRank only: the server's own thread loads this without the page's settings (lib/dataService).
import { DEFAULT_COMBINE, JUDGES, getJudge, type CombineCfg, type JudgeDef, type JudgeSpec } from "@/lib/pairRank";
import type { DailyJudging } from "@/lib/dailyRank";
import type { PairRankConfig } from "@/lib/pairRankSettings";

/** A judge as the page adds it to a composite: weight 1, its natural reading, and a value or estimates judge with the
 *  series it was designed for (plan C1). */
export function addedJudge(id: string, def: JudgeDef | undefined): JudgeSpec {
  return { id, weight: 1, sign: 1, ...(def?.defaultSeries ? { series: { ...def.defaultSeries } } : {}) };
}

/** The page's built-in judges by id, each as the page adds it with the weight, sign and settings asked for. An unknown
 *  judge or setting is refused with what there is. */
export function askedJudges(judges: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>): JudgeSpec[] {
  return judges.map((j) => {
    const def = getJudge(j.id);
    if (!def) throw new Error(`no judge "${j.id}": the page's judges are ${JUDGES.map((d) => `${d.id} (${d.label})`).join(", ")}`);
    const bad = Object.keys(j.params ?? {}).filter((k) => !(k in def.defaults));
    if (bad.length) throw new Error(`judge ${j.id} has no setting ${bad.join(", ")}: its settings are ${Object.entries(def.defaults).map(([k, v]) => `${k} (${v})`).join(", ") || "none"}`);
    return { ...addedJudge(j.id, def), weight: j.weight ?? 1, sign: j.sign ?? 1, ...(j.params && Object.keys(j.params).length ? { params: { ...j.params } } : {}) };
  });
}

export interface SavedComposite { id: string; name: string; specs: JudgeSpec[]; combine?: CombineCfg; savedAt: string; }

/** Save composite: the judges as they run (each one's settings and series copied) with how they combine. */
export function compositeEntry(name: string, activeSpecs: JudgeSpec[], combine: CombineCfg, now: number): SavedComposite {
  return { id: `cmp-${now.toString(36)}`, name, specs: activeSpecs.map((s) => ({ ...s, params: s.params ? { ...s.params } : undefined, series: s.series ? { ...s.series } : undefined })), combine, savedAt: new Date(now).toISOString() };
}

/** A composite saved under a name already there replaces it, keeping its id; a new name is added at the end. */
export function withComposite(prev: SavedComposite[], entry: SavedComposite): SavedComposite[] {
  const i = prev.findIndex((c) => c.name === entry.name); return i >= 0 ? prev.map((c, k) => (k === i ? { ...entry, id: c.id } : c)) : [...prev, entry];
}

/** Delete: every composite of that name. */
export const withoutComposite = (prev: SavedComposite[], name: string): SavedComposite[] => prev.filter((c) => c.name !== name);

/** Load: its judges become the custom judges, and its combine is read over the defaults. */
export const compositePatch = (c: Pick<SavedComposite, "specs" | "combine">): Pick<PairRankConfig, "presetId" | "customSpecs" | "combine"> =>
  ({ presetId: "custom", customSpecs: c.specs.map((s) => ({ ...s })), combine: { ...DEFAULT_COMBINE, ...(c.combine ?? {}) } });

/** The composites Daily Ranks' editor offers: the saved ones that have judges. */
export const offeredComposites = (v: { composites?: unknown } | null | undefined): SavedComposite[] =>
  Array.isArray(v?.composites) ? (v!.composites as SavedComposite[]).filter((c) => c.specs?.length) : [];

/** Daily Ranks' judging by a saved composite: its own copy of the judges (editing the composite later leaves the list's
 *  history alone), at the editor's neutral band and confidence floor. */
export const compositeJudging = (c: SavedComposite): DailyJudging =>
  ({ id: "saved", label: c.name, specs: c.specs, ...(c.combine ? { combine: c.combine } : {}), confMin: 0.5, tau: 0.1 });
