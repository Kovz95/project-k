// State for a group scope on a page (docs/group-scope-plan.md §2.2). Keep this
// separate from useUniverse: that context is workbook-bound and dozens of pages
// assume it. A page takes `members` and renders <GroupScopeControl scope={…} />.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeClassTaxonomy, type ClassKey, type ClassTaxonomy } from "@/lib/classTaxonomy";
import { emptyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters } from "@/lib/classFilterCore";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { applyScope, defaultScopeStart, hasScopeFilters, mergeScopePool, restoredScopeStart, type ScopeRow, type ScopeSelection, type ScopeSource, type ScopeStart } from "@/lib/groupScope";
import { takeScopeHandoff } from "@/lib/scopeHandoff";
import { useTagVersion } from "@/lib/tickerTags";

export interface GroupScopeState {
  source: ScopeSource;
  filters: ClassFilters;
  nations: Set<string>;
  exchanges: Set<string>;
  manual: Set<string>;
  limit: number | null;
  /** "blank": nothing picked = no names (Global default); "all": = every name. */
  start: ScopeStart;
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
  /** A classification level, or a custom tag column (`tag:<id>`, docs/custom-tags-plan.md). */
  setLevel: (level: ClassKey | `tag:${string}`, next: Set<string>) => void;
  setNations: (n: Set<string>) => void;
  setExchanges: (e: Set<string>) => void;
  addManual: (symbol: string) => void;
  removeManual: (symbol: string) => void;
  setLimit: (n: number | null) => void;
  setStart: (s: ScopeStart) => void;
  /** Blank start with nothing picked yet: members is [] on purpose, and the
   *  page should prompt ("pick a group or add tickers"), not look failed. */
  isBlank: boolean;
  /** Rows for a page that ALSO narrows by a basket (scope menu). A chosen basket
   *  counts as a pick: with a blank start and no group, every row (plus typed
   *  names) comes back so the page's own basket filter defines the set. */
  rowsWithBasket: (basketActive: boolean) => ScopeRow[];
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
  /** Absent on saves made before blank starts existed → restored as "all" (plan D3). */
  start?: ScopeStart;
}

export function useGroupScope(workbook: ScopeRow[], testIdPrefix: string): GroupScope {
  const [source, setSourceState] = useState<ScopeSource>("workbook");
  const [filters, setFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [nations, setNations] = useState<Set<string>>(() => new Set());
  const [exchanges, setExchanges] = useState<Set<string>>(() => new Set());
  const [manual, setManual] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState<number | null>(null);
  const [start, setStart] = useState<ScopeStart>(() => defaultScopeStart("workbook"));
  const { metas, loading, error } = useGlobalUniverse();

  const pool = useMemo(() => mergeScopePool(source, workbook, metas as ScopeRow[]), [source, workbook, metas]);
  // From the pool, not the workbook: six levels on the FactSet file, four on BICS.
  const taxonomy = useMemo(() => computeClassTaxonomy(pool as any[]), [pool]);
  const selection = useMemo<ScopeSelection>(
    () => ({ filters: filters as any, nations, exchanges, manual, limit, start }),
    [filters, nations, exchanges, manual, limit, start],
  );
  // Tag filters read the live tag store, so a tag edit re-runs the match.
  const tagVersion = useTagVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const members = useMemo(() => applyScope(pool, selection), [pool, selection, tagVersion]);
  const priceOnlyCount = useMemo(() => members.filter((m) => !m.inWorkbook).length, [members]);
  const isBlank = start === "blank" && manual.size === 0 && !hasScopeFilters(selection);
  const blankNoGroup = start === "blank" && !hasScopeFilters(selection);
  const openMembers = useMemo(
    () => (blankNoGroup ? applyScope(pool, { ...selection, start: "all" }) : members),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blankNoGroup, pool, selection, members, tagVersion],
  );
  const rowsWithBasket = useCallback((basketActive: boolean) => (basketActive ? openMembers : members), [openMembers, members]);

  const sourceRef = useRef<ScopeSource>(source);
  sourceRef.current = source;
  const clear = useCallback(() => {
    setFilters(emptyClassFilters());
    setNations(new Set());
    setExchanges(new Set());
    setManual(new Set());
    setLimit(null);
    setStart(defaultScopeStart(sourceRef.current));
  }, []);
  const setSource = useCallback((s: ScopeSource) => {
    setSourceState(s);
    // Each source has its own starting point (Global blank, Workbook all).
    setStart(defaultScopeStart(s));
    // Group names belong to a source; typed symbols don't.
    setFilters(emptyClassFilters());
    setNations(new Set());
    setExchanges(new Set());
  }, []);
  const setLevel = useCallback((level: ClassKey | `tag:${string}`, next: Set<string>) => {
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
    start,
  }), [source, filters, nations, exchanges, manual, limit, start]);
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
    // Saves from before blank starts showed "everything" when nothing was picked:
    // restore those as "all" so no saved view changes what it shows (plan D3).
    const restored = restoredScopeStart(s);
    if (restored) setStart(restored);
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
    handedOff, testIdPrefix, source, filters, nations, exchanges, manual, limit, start,
    pool, members, taxonomy, loading: source === "global" && loading, error: source === "global" ? error : null,
    priceOnlyCount, setSource, setLevel, setNations, setExchanges, addManual, removeManual, setLimit, setStart, isBlank, rowsWithBasket, clear,
    selection, serialize, hydrate,
  };
}
