// Pick one name from the Global Universe: its own levels, a search, and a windowed
// list, because 9,414 rows can't sit in a dropdown. Hands back the listing.
import { useMemo, useState } from "react";
import { FilterDropdown, TagFilterDropdowns, TagPills } from "@/components/ClassificationFilters";
import { tagSearchText, useTagVersion } from "@/lib/tickerTags";
import { Hinted } from "@/components/Hinted";
import { Input } from "@/components/ui/input";
import { VirtualRows } from "@/components/VirtualRows";
import { computeClassTaxonomy, type ClassKey } from "@/lib/classTaxonomy";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { applyScope, levelOptions, scopeLabel, type ScopeRow, type ScopeSelection } from "@/lib/groupScope";
import "@/lib/hints/sharedPickers";

const NONE = new Set<string>();

export function GlobalNamePicker({ onPick, testId }: { onPick: (listing: string) => void; testId: string }) {
  const { metas, loading } = useGlobalUniverse();
  const rows = metas as ScopeRow[];
  // Classification levels plus custom tag columns (`tag:<id>`).
  const [filters, setFilters] = useState<Partial<Record<ClassKey | `tag:${string}`, Set<string>>>>({});
  const tagVersion = useTagVersion();
  const [find, setFind] = useState("");
  const tax = useMemo(() => computeClassTaxonomy(rows as any[]), [rows]);
  const sel = useMemo<ScopeSelection>(() => ({ filters, nations: NONE, exchanges: NONE, manual: NONE, limit: null }), [filters]);
  const matches = useMemo(() => {
    const q = find.trim().toUpperCase();
    const inGroup = applyScope(rows, sel);
    return q ? inGroup.filter((t) => scopeLabel(t).toUpperCase().includes(q) || String(t.name ?? "").toUpperCase().includes(q) || tagSearchText(t).toUpperCase().includes(q)) : inGroup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sel, find, tagVersion]);

  return (
    <div className="p-1.5 space-y-1" data-testid={`${testId}-global`}>
      <div className="flex flex-wrap gap-1">
        {tax.keys.map((k) => {
          const counts = levelOptions(rows, sel, k);
          return (
            <FilterDropdown
              key={k}
              label={tax.label(k)}
              options={Object.keys(counts).sort((a, b) => a.localeCompare(b))}
              counts={counts}
              selected={filters[k] ?? NONE}
              onChange={(next) => setFilters((f) => ({ ...f, [k]: next }))}
              testId={`${testId}-global-filter-${k}`}
            />
          );
        })}
        <TagFilterDropdowns pool={rows} filters={filters as any} onChange={(k, next) => setFilters((f) => ({ ...f, [k]: next }))} testIdPrefix={`${testId}-global`} />
      </div>
      <Hinted id="shared-global-search">
        <Input className="h-7 text-xs" placeholder="Search listing or name..." value={find} onChange={(e) => setFind(e.target.value)} data-testid={`${testId}-global-search`} />
      </Hinted>
      {loading ? <div className="text-[11px] text-muted-foreground p-1">Loading the global universe…</div> : (
        <VirtualRows
          items={matches}
          rowHeight={24}
          height={300}
          testId={`${testId}-global-list`}
          renderRow={(t) => (
            <button className="flex items-center w-full h-full px-1 text-xs hover:bg-accent rounded" onClick={() => onPick(scopeLabel(t))}>
              <span className="font-mono font-semibold mr-2">{scopeLabel(t)}</span>
              <span className="text-muted-foreground truncate flex-1 text-left">{t.name}</span>
              <TagPills row={t} />
            </button>
          )}
        />
      )}
    </div>
  );
}
