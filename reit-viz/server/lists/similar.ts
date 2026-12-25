// "Lists that look the same" (docs/valuation-alerts-and-lists-plan.md, L3, decision L-D): after the import, each
// imported list beside the saved list (not imported) that shares the most names with it, when they share over 80% of
// the smaller one's names. Never merged by itself:
//   - Merge: you pick the name and the members (either list's, or both). The imported list's id is kept (Inbox
//     portfolio rules, Direction Ranks groups and nightly scan alerts name portfolio ids); it takes the other list's
//     basket settings (weighting, rebalance, weights: the import gave it the defaults) and both lists' pairs; the
//     other list is deleted (the copy's reconcile deletes its row in the alert app).
//   - Keep both: remembered on the imported list (`imported.keepApart`), so the pair isn't offered again.
// One read and one write of the file each, so a failure leaves the file as it was.
import type { Express } from "express";
import { asList, isImported, type ListImported, type ListPair, type SavedList } from "@shared/lists";
import { readStoredStrict, writeStored } from "./index";

/** Over this share of the smaller list's names. */
export const SIMILAR_OVER = 0.8;

export interface SimilarPair {
  /** The imported list's id, and the saved list's. */
  imported: string;
  other: string;
  shared: number;
  importedSize: number;
  otherSize: number;
  /** shared ÷ the smaller list's names. */
  overlap: number;
}

const names = (l: { tickers: string[] }): Set<string> => new Set(l.tickers.map((t) => t.trim().toUpperCase()).filter(Boolean));
const isAuto = (id: string) => id.startsWith("auto:");

/** Each imported list with its closest saved list, where they share over 80% of the smaller one's names. A saved list
 *  the imported one was told to keep apart from isn't a candidate. Closest: most names shared, then the higher share,
 *  then the name. */
export function similarLists(lists: SavedList[]): SimilarPair[] {
  const imported = lists.filter((l) => isImported(l) && l.kind !== "book");
  const others = lists.filter((l) => !isImported(l) && l.kind !== "book" && !isAuto(l.id));
  const out: SimilarPair[] = [];
  for (const i of imported) {
    const a = names(i);
    const apart = new Set((i.imported as ListImported).keepApart ?? []);
    let best: (SimilarPair & { name: string }) | null = null;
    for (const o of others) {
      if (o.id === i.id || apart.has(o.id)) continue;
      const b = names(o);
      const small = Math.min(a.size, b.size);
      if (!small) continue;
      let shared = 0;
      for (const t of a) if (b.has(t)) shared++;
      const c = { imported: i.id, other: o.id, shared, importedSize: a.size, otherSize: b.size, overlap: shared / small, name: o.name };
      if (!best || c.shared > best.shared || (c.shared === best.shared && (c.overlap > best.overlap || (c.overlap === best.overlap && c.name.localeCompare(best.name) < 0)))) best = c;
    }
    if (best && best.overlap > SIMILAR_OVER) {
      const { name: _n, ...pair } = best;
      out.push(pair);
    }
  }
  return out;
}

export type MergeMembers = "imported" | "other" | "both";

/** The merged list, as stored: the imported list's id, the name picked, the members picked (both: the imported list's
 *  in its order, then the other's it lacks), both lists' pairs, the imported list's Discord switch and import record,
 *  and the other list's basket settings. */
export function mergeLists(imported: Record<string, unknown>, other: Record<string, unknown>, choice: { name: string; members: MergeMembers; now: number }): Record<string, unknown> {
  const i = asList(imported)!, o = asList(other)!;
  const tick = (l: SavedList) => [...names(l)];
  const tickers = choice.members === "imported" ? tick(i) : choice.members === "other" ? tick(o) : [...new Set([...tick(i), ...tick(o)])];
  const pairs: ListPair[] = [];
  const seen = new Set<string>();
  for (const p of [...i.pairs, ...o.pairs]) if (!seen.has(`${p.a}|${p.b}`)) { seen.add(`${p.a}|${p.b}`); pairs.push(p); }
  const rec = i.imported as ListImported;
  return {
    ...other,
    id: i.id,
    name: choice.name.trim(),
    tickers,
    pairs,
    alerts: i.alerts,
    kind: "list",
    imported: { ...rec, merged: [...(rec.merged ?? []), o.id] },
    updatedAt: choice.now,
  };
}

export class ListReviewError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function pairOf(stored: Record<string, unknown>[], importedId: string, otherId: string) {
  const ii = stored.findIndex((x) => x.id === importedId), oi = stored.findIndex((x) => x.id === otherId);
  if (ii < 0 || oi < 0) throw new ListReviewError("one of the two lists no longer exists", 404);
  const i = asList(stored[ii]), o = asList(stored[oi]);
  if (!i || !o || importedId === otherId) throw new ListReviewError("not two lists");
  if (!isImported(i)) throw new ListReviewError("the first list isn't one the import made");
  if (isImported(o) || o.kind === "book" || isAuto(o.id)) throw new ListReviewError("the second list must be a saved list the import didn't make");
  return { ii, oi };
}

/** Merge in the file: the imported list replaced by the merge, the other deleted, in one write. */
export function mergeInFile(file: string, importedId: string, otherId: string, choice: { name: string; members: MergeMembers; now: number }): SavedList {
  if (!choice.name.trim()) throw new ListReviewError("the merged list needs a name");
  if (!["imported", "other", "both"].includes(choice.members)) throw new ListReviewError("members: imported, other or both");
  const stored = readStoredStrict(file);
  const { ii, oi } = pairOf(stored, importedId, otherId);
  const taken = stored.some((x, k) => k !== ii && k !== oi && String(x.name ?? "").trim().toLowerCase() === choice.name.trim().toLowerCase());
  if (taken) throw new ListReviewError("another list has this name", 409);
  const merged = mergeLists(stored[ii], stored[oi], choice);
  writeStored(file, stored.flatMap((x, k) => (k === ii ? [merged] : k === oi ? [] : [x])));
  return asList(merged)!;
}

/** Keep both: the pair isn't offered again. */
export function keepBothInFile(file: string, importedId: string, otherId: string): void {
  const stored = readStoredStrict(file);
  const { ii } = pairOf(stored, importedId, otherId);
  const rec = stored[ii].imported as ListImported;
  if ((rec.keepApart ?? []).includes(otherId)) return;
  stored[ii] = { ...stored[ii], imported: { ...rec, keepApart: [...(rec.keepApart ?? []), otherId] } };
  writeStored(file, stored);
}

export function registerListReviewRoutes(app: Express, deps: { file: () => string; onChange?: () => void; now?: () => number }): void {
  app.get("/api/lists/similar", (_req, res) => {
    try {
      const lists = readStoredStrict(deps.file()).map(asList).filter((l): l is SavedList => !!l);
      res.json({ pairs: similarLists(lists), over: SIMILAR_OVER });
    } catch (e: any) {
      res.status(500).json({ error: `the lists couldn't be read: ${e?.message ?? e}` });
    }
  });
  const fail = (res: import("express").Response, e: unknown) =>
    e instanceof ListReviewError ? res.status(e.status).json({ error: e.message }) : res.status(500).json({ error: `not written: ${(e as Error)?.message ?? e}` });
  app.post("/api/lists/merge", (req, res) => {
    const b = req.body ?? {};
    if (typeof b.imported !== "string" || typeof b.other !== "string" || typeof b.name !== "string" || typeof b.members !== "string") {
      return res.status(400).json({ error: "send { imported, other, name, members: imported | other | both }" });
    }
    try {
      const list = mergeInFile(deps.file(), b.imported, b.other, { name: b.name, members: b.members as MergeMembers, now: deps.now?.() ?? Date.now() });
      res.json({ list });
      deps.onChange?.();
    } catch (e) { fail(res, e); }
  });
  app.post("/api/lists/keep-both", (req, res) => {
    const b = req.body ?? {};
    if (typeof b.imported !== "string" || typeof b.other !== "string") return res.status(400).json({ error: "send { imported, other }" });
    try {
      keepBothInFile(deps.file(), b.imported, b.other);
      res.json({});
      deps.onChange?.();
    } catch (e) { fail(res, e); }
  });
}
