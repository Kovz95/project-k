// Ported from stockalert/apps/ui/web/lib/hierarchy-groups.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * Cascading option lists for a classification hierarchy (RBICS economy →
 * sector → … → subindustry, or ETF issuer → asset class → focus → niche).
 *
 * For every level, the options are the values present in the rows that match
 * the selections on *every other* level — not just the parents — so picking a
 * subindustry also narrows the economy list down to the one it belongs to,
 * and clearing a selection widens everything again. Each level's options are
 * grouped under their parent-level value (sectors under their economy, …);
 * the top level is one flat group.
 *
 * Selections that are no longer present in the narrowed rows are *kept* (so
 * the user's choice never silently vanishes) and reported in `stale` so the
 * UI can flag them.
 */

export type HierarchyLevel<R, K extends string> = {
  key: K;
  label: string;
  get: (row: R) => string;
};

export type GroupedItem = { value: string; label: string; count?: number };
export type OptionGroup = { name: string; items: GroupedItem[] };

export type LevelOptions = {
  groups: OptionGroup[];
  /** Selected values that no longer occur in the narrowed rows. */
  stale: string[];
};

export function buildCascadingOptions<R, K extends string>(
  rows: R[],
  levels: HierarchyLevel<R, K>[],
  selected: Partial<Record<K, string[]>>
): Record<K, LevelOptions> {
  const sel = (k: K) => new Set(selected[k] ?? []);
  const selSets = new Map<K, Set<string>>(levels.map((l) => [l.key, sel(l.key)]));

  const out = {} as Record<K, LevelOptions>;
  levels.forEach((level, idx) => {
    const parent = idx > 0 ? levels[idx - 1] : null;
    // Rows that pass every *other* level's selection.
    const narrowed = rows.filter((r) =>
      levels.every((other) => {
        if (other.key === level.key) return true;
        const s = selSets.get(other.key);
        if (!s || s.size === 0) return true;
        return s.has(other.get(r));
      })
    );

    // value → { parent, count }
    const seen = new Map<string, { parent: string; count: number }>();
    for (const r of narrowed) {
      const v = level.get(r);
      if (!v) continue;
      const p = parent ? parent.get(r) : "";
      const e = seen.get(v);
      if (e) e.count++;
      else seen.set(v, { parent: p, count: 1 });
    }

    const byParent = new Map<string, GroupedItem[]>();
    for (const [v, e] of seen) {
      const list = byParent.get(e.parent);
      const item = { value: v, label: v, count: e.count };
      if (list) list.push(item);
      else byParent.set(e.parent, [item]);
    }
    const groups: OptionGroup[] = [...byParent.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, items]) => ({
        name: name || `All ${level.label.toLowerCase()}`,
        items: items.sort((a, b) => a.value.localeCompare(b.value)),
      }));

    const stale = (selected[level.key] ?? []).filter((v) => !seen.has(v));
    out[level.key] = { groups, stale };
  });
  return out;
}
