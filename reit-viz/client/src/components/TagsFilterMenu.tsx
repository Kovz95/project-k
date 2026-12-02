// One "Tags" filter for every custom tag column (docs/tags-filter-merge-plan.md).
//
// Replaces one dropdown per tag column: the panel lists each column as a section with
// its values under it. The filter model is unchanged — each column is still its own
// `tag:<columnId>` key — so saved filters, workspaces and presets keep working:
// values inside one column are OR'd, different columns are AND'd (activeFilterKeys /
// matchesFilterKeys). Callers compute the sections (options + counts) as they did for
// the per-column dropdowns; this component only renders them.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, Tag as TagIcon } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts

export interface TagsFilterSection {
  /** Tag column id. */
  id: string;
  /** Column name (the section heading). */
  name: string;
  /** The column's filter key, `tag:<id>`. */
  key: `tag:${string}`;
  /** Values offered (already including any ticked value). */
  options: string[];
  /** Names per value in the current list, narrowed by the other picks. */
  counts?: Record<string, number>;
  selected: Set<string>;
}

export function TagsFilterMenu({
  sections,
  onChange,
  onChangeMany,
  testIdPrefix,
  footnote = "Same tag: any ticked value. Different tags: must match all.",
  hintId = "shared-tags-filter",
}: {
  sections: TagsFilterSection[];
  onChange: (key: `tag:${string}`, next: Set<string>) => void;
  /** Several keys in one update (Clear all). Without it, keys are cleared one per render. */
  onChangeMany?: (next: Record<`tag:${string}`, Set<string>>) => void;
  testIdPrefix: string;
  /** How picks combine, shown under the list (the basket editor's "add by group" unions them). */
  footnote?: string;
  /** Shared-catalog hint for the trigger. The default key is <Hinted id="shared-tags-filter">
   *  (named here for scripts/test-hints.ts, which reads JSX ids; below it is `id={hintId}`). */
  hintId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const p = `${testIdPrefix}-filter-tags`;

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setQ(""); }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setOpen(false); setQ(""); }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // Clear all without onChangeMany: callers that spread a captured filter object
  // (`onChange={(k, n) => set({ ...filters, [k]: n })}`) would lose all but the last
  // key if called back to back, so clear one key per render instead.
  const pending = useRef<`tag:${string}`[]>([]);
  const selSig = sections.map((s) => `${s.key}:${[...s.selected].sort().join("|")}`).join(";");
  useEffect(() => {
    const next = pending.current.shift();
    if (next) onChange(next, new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selSig]);

  const picks = useMemo(() => sections.flatMap((s) => [...s.selected].map((v) => ({ name: s.name, v }))), [sections]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return sections.map((s) => ({ s, options: s.options }));
    return sections
      .map((s) => ({ s, options: s.name.toLowerCase().includes(t) ? s.options : s.options.filter((o) => o.toLowerCase().includes(t)) }))
      .filter((x) => x.options.length > 0);
  }, [sections, q]);

  if (sections.length === 0) return null;

  const toggle = (s: TagsFilterSection, v: string) => {
    const next = new Set(s.selected);
    if (next.has(v)) next.delete(v); else next.add(v);
    onChange(s.key, next);
  };
  const clearAll = () => {
    const keys = sections.filter((s) => s.selected.size > 0).map((s) => s.key);
    if (!keys.length) return;
    if (onChangeMany) { onChangeMany(Object.fromEntries(keys.map((k) => [k, new Set<string>()])) as Record<`tag:${string}`, Set<string>>); return; }
    pending.current = keys.slice(1);
    onChange(keys[0], new Set());
  };

  const label = picks.length === 0 ? "All" : `${picks[0].name} = ${picks[0].v}${picks.length > 1 ? ` +${picks.length - 1}` : ""}`;
  const base = SHARED_PICKER_HINTS[hintId];
  const hint = base ? { ...base, read: `Tags: ${picks.length ? picks.map((x) => `${x.name} = ${x.v}`).join(", ") : "All (no filter)"}.${base.read ? " " + base.read : ""}` } : undefined;

  return (
    <div ref={ref} className="relative">
      <Hinted id={hintId} hint={hint}>
        <button
          type="button"
          onClick={() => { setOpen(!open); setQ(""); }}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border transition-colors whitespace-nowrap ${
            picks.length > 0
              ? "border-primary/50 bg-primary/10 text-primary"
              : "border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground/30"
          }`}
          data-testid={p}
          data-picks={picks.length}
        >
          <TagIcon className="w-2.5 h-2.5 flex-shrink-0" />
          <span className="font-medium">Tags:</span>
          <span className="whitespace-nowrap">{label}</span>
          <ChevronDown className={`w-2.5 h-2.5 transition-transform flex-shrink-0 ${open ? "rotate-180" : ""}`} />
        </button>
      </Hinted>
      {open && (
        <div role="dialog" aria-label="Filter by tags" className="absolute z-50 mt-1 w-64 max-h-80 rounded-md border border-border bg-popover shadow-lg flex flex-col" data-testid={`${p}-panel`}>
          <div className="p-1.5 border-b border-border">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
              <Hinted id="shared-tags-search" side="right">
                <input
                  className="w-full h-6 pl-7 pr-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder="Search tags and values…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  autoFocus
                  data-testid={`${p}-search`}
                />
              </Hinted>
            </div>
          </div>
          <div className="overflow-auto flex-1 p-1">
            {shown.map(({ s, options }) => (
              <div key={s.id} className="mb-1" data-testid={`${p}-section`} data-col={s.id}>
                <div className="flex items-center gap-1 px-2 pt-1 pb-0.5">
                  <span className="text-[11px] font-semibold text-foreground/80 truncate flex-1" title={s.name}>{s.name}</span>
                  {s.selected.size > 0 && (
                    <Hinted id="shared-tags-clear-col" side="right">
                      <button
                        type="button"
                        className="text-[10px] text-muted-foreground hover:text-destructive"
                        onClick={() => onChange(s.key, new Set())}
                        data-testid={`${p}-clear-col`}
                        data-col={s.id}
                      >
                        clear
                      </button>
                    </Hinted>
                  )}
                </div>
                {options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className="flex items-center gap-2 w-full px-2 py-0.5 text-xs hover:bg-accent rounded"
                    onClick={() => toggle(s, opt)}
                    data-testid={`${p}-opt`}
                    data-col={s.id}
                    data-value={opt}
                    data-checked={s.selected.has(opt) ? "true" : "false"}
                  >
                    <span className="w-3 h-3 flex items-center justify-center flex-shrink-0">
                      {s.selected.has(opt) && <Check className="w-3 h-3 text-primary" />}
                    </span>
                    <span className="truncate text-left flex-1">{opt}</span>
                    {s.counts && s.counts[opt] != null && (
                      <span className="flex-shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                        {s.counts[opt]}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
            {shown.length === 0 && <div className="px-2 py-1 text-xs text-muted-foreground">No matches</div>}
          </div>
          <div className="border-t border-border px-2 py-1.5 space-y-1">
            <div className="text-[10px] text-muted-foreground leading-snug" data-testid={`${p}-rule`}>{footnote}</div>
            {picks.length > 0 && (
              <Hinted id="shared-tags-clear-all" side="right">
                <button
                  type="button"
                  className="text-[11px] text-muted-foreground hover:text-destructive"
                  onClick={clearAll}
                  data-testid={`${p}-clear-all`}
                >
                  Clear all tags
                </button>
              </Hinted>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
