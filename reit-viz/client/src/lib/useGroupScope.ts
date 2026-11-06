// State for a group scope on a page (docs/group-scope-plan.md §2.2). Keep this
// separate from useUniverse: that context is workbook-bound and dozens of pages
// assume it. A page takes `members` and renders <GroupScopeControl scope={…} />.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeClassTaxonomy, type ClassKey, type ClassTaxonomy } from "@/lib/classTaxonomy";
import { emptyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters } from "@/lib/classFilterCore";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { applyScope, mergeScopePool, type ScopeRow, type ScopeSelection, type ScopeSource } from "@/lib/groupScope";
import { takeScopeHandoff } from "@/lib/scopeHandoff";

export interface GroupScopeState {
  source: ScopeSource;
  filters: ClassFilters;
  nations: Set<string>;
  exchanges: Set<string>;
  manual: Set<string>;
  limit: number | null;
}

export interface GroupScope extends GroupScopeState {
  /** This page opened from a "Run on this group" hand-off. */
  handedOff: boolean;
  testIdPrefix: string;
  /** Everything the chosen source offers. */
  pool: ScopeRow[];
  /** The names the run covers. */
  members: ScopeRow[];
  taxonomy: ClassTaxonomy;
  loading: boolean;
  error: string | null;
  priceOnlyCount: number;
  setSource: (s: ScopeSource) => void;
  setLevel: (level: ClassKey, next: Set<string>) => void;
  setNations: (n: Set<string>) => void;
  setExchanges: (e: Set<string>) => void;
  addManual: (symbol: string) => void;
  removeManual: (symbol: string) => void;
  setLimit: (n: number | null) => void;
  clear: () => void;
  selection: ScopeSelection;
  serialize: () => SerializedGroupScope;
  hydrate: (s: Partial<SerializedGroupScope> | null | undefined) => void;
}

export interface SerializedGroupScope {
  source: ScopeSource;
  filters: unknown;
  nations: string[];
  exchanges: string[];
  manual: string[];
  limit: number | null;
}

export function useGroupScope(workbook: ScopeRow[], testIdPrefix: string): GroupScope {
  const [source, setSourceState] = useState<ScopeSource>("workbook");
  const [filters, setFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [nations, setNations] = useState<Set<string>>(() => new Set());
  const [exchanges, setExchanges] = useState<Set<string>>(() => new Set());
  const [manual, setManual] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState<number | null>(null);
  const { metas, loading, error } = useGlobalUniverse();

  const pool = useMemo(() => mergeScopePool(source, workbook, metas as ScopeRow[]), [source, workbook, metas]);
  // From the pool, not the workbook: six levels on the FactSet file, four on BICS.
  const taxonomy = useMemo(() => computeClassTaxonomy(pool as any[]), [pool]);
  const selection = useMemo<ScopeSelection>(
    () => ({ filters: filters as any, nations, exchanges, manual, limit }),
    [filters, nations, exchanges, manual, limit],
  );
  const members = useMemo(() => applyScope(pool, selection), [pool, selection]);
  const priceOnlyCount = useMemo(() => members.filter((m) => !m.inWorkbook).length, [members]);

  const clear = useCallback(() => {
    setFilters(emptyClassFilters());
    setNations(new Set());
    setExchanges(new Set());
    setManual(new Set());
    setLimit(null);
  }, []);
  const setSource = useCallback((s: ScopeSource) => {
    setSourceState(s);
    // Group names belong to a source; typed symbols don't.
    setFilters(emptyClassFilters());
    setNations(new Set());
    setExchanges(new Set());
  }, []);
  const setLevel = useCallback((level: ClassKey, next: Set<string>) => {
    setFilters((f) => ({ ...f, [level]: next }));
  }, []);
  const addManual = useCallback((symbol: string) => {
    const s = symbol.trim().toUpperCase();
    if (s) setManual((m) => new Set(m).add(s));
  }, []);
  const removeManual = useCallback((symbol: string) => {
    setManual((m) => {
      const next = new Set(m);
      next.delete(symbol);
      return next;
    });
  }, []);

  const serialize = useCallback((): SerializedGroupScope => ({
    source,
    filters: serializeClassFilters(filters),
    nations: [...nations],
    exchanges: [...exchanges],
    manual: [...manual],
    limit,
  }), [source, filters, nations, exchanges, manual, limit]);
  const pinnedUntil = useRef(0);
  const hydrate = useCallback((s: Partial<SerializedGroupScope> | null | undefined) => {
    // A hand-off from Universe › Global beats the workspace state restored just after it.
    if (!s || Date.now() < pinnedUntil.current) return;
    if (s.source === "workbook" || s.source === "global") setSourceState(s.source);
    if (s.filters !== undefined) setFilters(deserializeClassFilters(s.filters as any));
    if (Array.isArray(s.nations)) setNations(new Set(s.nations));
    if (Array.isArray(s.exchanges)) setExchanges(new Set(s.exchanges));
    if (Array.isArray(s.manual)) setManual(new Set(s.manual));
    if (s.limit !== undefined) setLimit(s.limit);
  }, []);

  const [handedOff, setHandedOff] = useState(false);
  useEffect(() => {
    const handed = takeScopeHandoff();
    if (!handed) return;
    hydrate(handed);
    pinnedUntil.current = Date.now() + 2_000;
    setHandedOff(true);
  }, [hydrate]);

  return {
    handedOff, testIdPrefix, source, filters, nations, exchanges, manual, limit,
    pool, members, taxonomy, loading: source === "global" && loading, error: source === "global" ? error : null,
    priceOnlyCount, setSource, setLevel, setNations, setExchanges, addManual, removeManual, setLimit, clear,
    selection, serialize, hydrate,
  };
}
