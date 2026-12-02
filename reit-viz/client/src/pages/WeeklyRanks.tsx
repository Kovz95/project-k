// Weekly Ranks — manual, subjective conviction ranking. Order your book 1..N by
// drag, assert pairwise "A over B" calls, and the engine flags transitivity
// implications and contradictions live. Weekly snapshots with week-over-week Δ.
//
// The ranking is YOUR judgment; the app keeps it internally consistent. See
// docs/conviction-ranking-plan.md and lib/convictionGraph.ts (the pure engine).
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { getClassTaxonomy, visibleLevelsOf } from "@/lib/classTaxonomy";
import { createWallFromTickers } from "@/lib/walls";
import { LayoutGrid as WallIcon } from "lucide-react";
import { useState, useMemo, useEffect, useCallback, useRef, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { GripVertical, ChevronUp, ChevronDown, X, Flag, AlertTriangle, Check, Trophy, Download, Save, Swords, ListOrdered, TrendingUp, SkipForward, Undo2, Plus, Pencil, Trash2, Copy } from "lucide-react";
import { getTickers } from "@/lib/dataService";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useGroupScope } from "@/lib/useGroupScope";
import { hasScopeFilters, type ScopeRow } from "@/lib/groupScope";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { basketSymbolsOf } from "@/lib/basketMembers";
import { scopeSymbolOf } from "@/lib/scopeResolve";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useUniverse } from "@/lib/universeContext";
import { BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useBaskets } from "@/lib/useBaskets";
import { loadServerPref, saveServerPref, loadServerPrefInMode } from "@/lib/serverPrefs";
import { BOOT_DATA_MODE, type BootDataMode } from "@/lib/dataModeBoot";
import { PagePresets } from "@/components/PagePresets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { analyzeConviction, compareRankings, pairKey, type ConvictionState } from "@/lib/convictionGraph";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useLiveCourses, liveCourseFor, type LiveCourse } from "@/lib/liveCourse";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, COURSE_FILTER_LABEL, REST_FILTER_LABEL, courseHint, restHint } from "@/components/CourseBadge";

/** Course column hover (text from components/CourseBadge, P1.8). */
const WR_COURSE_HINT = courseHint("The name's strongest live Seasonal Patterns window on the side your order implies (top half of the list → long → bullish window, bottom half → short → bearish)");
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { takeWeeklyRanksImport, weeklyRanksImportPending, WEEKLY_RANKS_IMPORT_EVENT, type WeeklyRanksImport } from "@/lib/pairRankHandoff";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { WR_HINTS } from "@/lib/hints/weeklyRanks"; // also registers the page's control hints
import DateInput from "@/components/DateInput";
import {
  pinKey, tieKey, localDate, appendLog, dropLastAdd, noteLastAdd, callDate, sortSnapshots,
  type CallMeta, type CallEvent, type CallSrc, type HistSnapshot,
} from "@/lib/rankHistory";
import { HistoryView } from "@/pages/weeklyRanks/HistoryView";
import { ScorecardView, SC_DEFAULTS, SC_HORIZONS, SC_BUCKETS, type ScSettings } from "@/pages/weeklyRanks/ScorecardView";
import { StickyNote, History as HistoryIcon, Target } from "lucide-react";

type Snapshot = HistSnapshot;
const SNAP_KEY = "reit-viz:weekly-ranks:snapshots"; // legacy single-list snapshots (migrated into a default list)
const LISTS_KEY = "reit-viz:weekly-ranks:lists";
type View = "rank" | "duel" | "changes" | "history" | "scorecard";
const VIEWS: readonly View[] = ["rank", "duel", "changes", "history", "scorecard"];

// A named ranking list — its own book/scope, order, calls, ties, and snapshots.
interface RankList {
  id: string;
  name: string;
  order: string[];
  pins: Array<[string, string]>;
  ties: Array<[string, string]>;
  extras: string[];
  removed: string[];
  basketId: string;
  compareId: string;
  snapshots: Snapshot[];
  /** Provenance note carried by a Pair Rank import (ladder + per-pin alignment). */
  note?: string;
  /** When each live call was made + its note (docs/weekly-ranks-history-plan.md §0). */
  pinMeta?: Record<string, CallMeta>;
  tieMeta?: Record<string, CallMeta>;
  /** Append-only record of every call made / retracted. */
  log?: CallEvent[];
}
const nowIso = () => new Date().toISOString();
const newListId = () => `wl-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

// The six classification levels the app carries on every ticker, coarse→fine.
type GroupLevel = "none" | "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
const GROUP_LEVELS: Array<{ value: GroupLevel; label: string }> = [
  { value: "none", label: "No grouping" },
  { value: "economy", label: "Economy" },
  { value: "sector", label: "Sector" },
  { value: "subsector", label: "Subsector" },
  { value: "industryGroup", label: "Industry Group" },
  { value: "industry", label: "Industry" },
  { value: "subindustry", label: "Subindustry" },
];

export default function WeeklyRanks() {
  const { universeTickers, allTickers } = useUniverse();
  // Every workbook symbol (unfiltered): the universe filter narrows these only.
  const workbookSet = useMemo(() => new Set(allTickers.map((t) => t.ticker.toUpperCase())), [allTickers]);
  const { baskets, getBasket } = useBaskets();

  const { data: tickerMeta = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const group = useGroupScope(tickerMeta as ScopeRow[], "wr");
  const { metas: globalMetas } = useGlobalUniverse();
  // Global rows first, keyed by the symbol a seeded name is stored under, so names
  // outside the workbook still group by classification. Workbook rows win.
  const metaMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const g of globalMetas) {
      const sym = scopeSymbolOf(g as ScopeRow);
      if (sym) m.set(sym, g);
    }
    for (const t of tickerMeta as any[]) m.set(t.ticker, t);
    return m;
  }, [tickerMeta, globalMetas]);
  const classOf = (t: string, level: GroupLevel): string =>
    level === "none" ? "" : (metaMap.get(t)?.[level] || "— unclassified —");
  // Narrowest level: under Bloomberg BICS subsector only repeats the industry group.
  const sectorLabel = (t: string) => metaMap.get(t)?.subindustry || metaMap.get(t)?.sector || "";
  const nameOf = useCallback((t: string): string => metaMap.get(t)?.name ?? "", [metaMap]);

  // ── Working state (restored per tab via useWorkspaceTab) ──────────────────
  const [order, setOrder] = useState<string[]>([]);
  const [pins, setPins] = useState<Array<[string, string]>>([]);
  const [ties, setTies] = useState<Array<[string, string]>>([]); // A ≈ B indifference (tiers)
  const [extras, setExtras] = useState<string[]>([]);   // manually-added names
  const [removed, setRemoved] = useState<string[]>([]); // manually-excluded names
  const [addText, setAddText] = useState("");
  const [seedOpen, setSeedOpen] = useState(false);
  const [pinFrom, setPinFrom] = useState<string | null>(null); // "pin X over…" armed
  const [tieFrom, setTieFrom] = useState<string | null>(null); // "tie X with…" armed
  const [view, setView] = useState<View>("rank");
  const [groupBy, setGroupBy] = useState<GroupLevel>("subindustry");
  const grpCollapse = useCollapsedGroups("reit-viz:weekly-ranks:collapsed-v1");
  const [skipped, setSkipped] = useState<Set<string>>(new Set()); // duel pairs passed on
  const [duelUndo, setDuelUndo] = useState<Array<{ kind: "pin" | "tie"; a: string; b: string }>>([]); // duel actions, for undo
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [compareId, setCompareId] = useState<string>("");
  const [snapName, setSnapName] = useState("");
  const [snapDate, setSnapDate] = useState(() => localDate()); // "" / today = dated today
  const [basketId, setBasketId] = useState(""); // scope basket, owned per-list
  const [pinMeta, setPinMeta] = useState<Record<string, CallMeta>>({});
  const [tieMeta, setTieMeta] = useState<Record<string, CallMeta>>({});
  const [callLog, setCallLog] = useState<CallEvent[]>([]);
  const [noteEdit, setNoteEdit] = useState<string | null>(null); // "pin:A>B" / "tie:A≈B" being annotated
  const [noteDraft, setNoteDraft] = useState("");
  const [scSettings, setScSettings] = useState<ScSettings>(SC_DEFAULTS);

  // ── Multiple named lists (each with its own scope/order/calls/snapshots) ──
  const [lists, setLists] = useState<RankList[]>([]);
  const [activeId, setActiveId] = useState("");
  const [listName, setListName] = useState("");
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const hydratedRef = useRef(false);
  // Workspace restore can land before the lists load from server prefs; the
  // requested active list waits here and is applied at hydration.
  const pendingActiveIdRef = useRef<string | null>(null);

  const loadListIntoWorking = useCallback((l: RankList) => {
    setOrder(l.order ?? []);
    setPins(l.pins ?? []);
    setTies(l.ties ?? []);
    setExtras(l.extras ?? []);
    setRemoved(l.removed ?? []);
    setBasketId(l.basketId ?? "");
    setCompareId(l.compareId ?? "");
    setSnapshots(l.snapshots ?? []);
    setPinMeta(l.pinMeta ?? {});
    setTieMeta(l.tieMeta ?? {});
    setCallLog(Array.isArray(l.log) ? l.log : []);
    setPinFrom(null); setTieFrom(null); setSkipped(new Set()); setDuelUndo([]); setNoteEdit(null);
  }, []);

  // Load the lists collection once; migrate the legacy single-list snapshots
  // into a default "My Book" on first upgrade.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadServerPref<{ activeId: string; lists: RankList[] }>(LISTS_KEY),
      loadServerPref<Snapshot[]>(SNAP_KEY),
    ]).then(([blob, oldSnaps]) => {
      if (cancelled) return;
      let ls = (blob?.lists ?? []).filter((l) => l && typeof l.id === "string");
      let aid = blob?.activeId ?? "";
      if (!ls.length) {
        ls = [{ id: newListId(), name: "My Book", order: [], pins: [], ties: [], extras: [], removed: [], basketId: "", compareId: "", snapshots: Array.isArray(oldSnaps) ? oldSnaps : [] }];
      }
      const pend = pendingActiveIdRef.current;
      pendingActiveIdRef.current = null;
      if (pend && ls.find((l) => l.id === pend)) aid = pend;
      if (!ls.find((l) => l.id === aid)) aid = ls[0].id;
      setLists(ls);
      setActiveId(aid);
      loadListIntoWorking(ls.find((l) => l.id === aid)!);
      hydratedRef.current = true;
    });
    return () => { cancelled = true; };
  }, [loadListIntoWorking]);

  // Mirror the working state back into the active list, and persist the
  // collection (debounced). Both no-op until hydration completes.
  useEffect(() => {
    if (!hydratedRef.current || !activeId) return;
    setLists((prev) => prev.map((l) => l.id === activeId ? { ...l, order, pins, ties, extras, removed, basketId, compareId, snapshots, pinMeta, tieMeta, log: callLog } : l));
  }, [order, pins, ties, extras, removed, basketId, compareId, snapshots, pinMeta, tieMeta, callLog, activeId]);
  useEffect(() => {
    if (!hydratedRef.current) return;
    saveServerPref(LISTS_KEY, { activeId, lists });
  }, [lists, activeId]);

  // ── Pair Rank hand-off: a scanned order + calls arrives as a NEW list (never
  //    overwrites an existing book). Consumed once after hydration; the event
  //    covers the already-mounted case, the pending check the remount case.
  const importList = useCallback((imp: WeeklyRanksImport) => {
    const at = nowIso();
    const pinsIn = imp.pins.map(([a, b]) => [a, b] as [string, string]);
    const nl: RankList = {
      id: newListId(), name: imp.name, order: imp.order.slice(), pins: pinsIn,
      ties: [], extras: imp.legs.slice(), removed: [], basketId: "", compareId: "", snapshots: [], note: imp.note,
      // Imported calls are dated when they arrive and logged as imports (the
      // list's own note already says where they came from).
      pinMeta: Object.fromEntries(pinsIn.map(([a, b]) => [pinKey(a, b), { at }])),
      tieMeta: {},
      log: pinsIn.map(([a, b]) => ({ at, kind: "pin" as const, a, b, op: "add" as const, src: "import" as const })),
    };
    setLists((prev) => [...prev, nl]);
    setActiveId(nl.id);
    loadListIntoWorking(nl);
    setView("rank");
  }, [loadListIntoWorking]);
  useEffect(() => {
    // One import per list; the last one imported becomes the active list.
    const tryTake = () => { if (!hydratedRef.current) return; const imps = takeWeeklyRanksImport(); if (imps) for (const imp of imps) importList(imp); };
    const onEvt = () => tryTake();
    window.addEventListener(WEEKLY_RANKS_IMPORT_EVENT, onEvt);
    // Poll briefly until hydration lands (server pref load is async).
    const iv = window.setInterval(() => { if (hydratedRef.current) { tryTake(); window.clearInterval(iv); } }, 150);
    return () => { window.removeEventListener(WEEKLY_RANKS_IMPORT_EVENT, onEvt); window.clearInterval(iv); };
  }, [importList]);

  const switchList = (id: string) => {
    if (id === activeId) return;
    const target = lists.find((l) => l.id === id);
    if (!target) return;
    setActiveId(id);
    loadListIntoWorking(target);
    setListMenuOpen(false);
  };
  const addList = () => {
    const nl: RankList = { id: newListId(), name: listName.trim() || `List ${lists.length + 1}`, order: [], pins: [], ties: [], extras: [], removed: [], basketId: "", compareId: "", snapshots: [] };
    setLists((prev) => [...prev, nl]);
    setActiveId(nl.id);
    loadListIntoWorking(nl);
    setListName("");
  };
  // Copy lists from the other data mode (each mode keeps its own `LISTS_KEY` copy).
  const otherMode: BootDataMode = BOOT_DATA_MODE === "factset" ? "bloomberg" : "factset";
  const otherModeLabel = otherMode === "factset" ? "FactSet" : "Bloomberg";
  const [copyMsg, setCopyMsg] = useState("");
  const copyFromOtherMode = async () => {
    setCopyMsg("Loading…");
    const blob = await loadServerPrefInMode<{ activeId: string; lists: RankList[] }>(LISTS_KEY, otherMode).catch(() => null);
    const src = (blob?.lists ?? []).filter((l) => l && typeof l.id === "string" && Array.isArray(l.order) && l.order.length > 0);
    if (!src.length) { setCopyMsg(`No non-empty lists saved in ${otherModeLabel} mode.`); return; }
    // Active list first so the switch lands on the one you were working on there.
    src.sort((a, b) => (a.id === blob!.activeId ? -1 : b.id === blob!.activeId ? 1 : 0));
    const taken = new Set(lists.map((l) => l.name));
    const copies: RankList[] = src.map((l) => {
      let name = `${l.name} (from ${otherModeLabel})`;
      for (let k = 2; taken.has(name); k++) name = `${l.name} (from ${otherModeLabel} ${k})`;
      taken.add(name);
      return { ...l, id: newListId(), name, pins: l.pins ?? [], ties: l.ties ?? [], extras: l.extras ?? [], removed: l.removed ?? [], basketId: l.basketId ?? "", compareId: l.compareId ?? "", snapshots: l.snapshots ?? [], pinMeta: l.pinMeta ?? {}, tieMeta: l.tieMeta ?? {}, log: l.log ?? [] };
    });
    const active = lists.find((l) => l.id === activeId);
    const dropActive = !!active && order.length === 0 && (active.snapshots?.length ?? 0) === 0 && snapshots.length === 0;
    setLists((prev) => [...prev.filter((l) => !(dropActive && l.id === activeId)), ...copies]);
    setActiveId(copies[0].id);
    loadListIntoWorking(copies[0]);
    setCopyMsg(`Copied ${copies.length} list${copies.length > 1 ? "s" : ""} from ${otherModeLabel}.`);
  };
  const renameActive = () => {
    const nm = listName.trim();
    if (!nm) return;
    setLists((prev) => prev.map((l) => l.id === activeId ? { ...l, name: nm } : l));
    setListName("");
  };
  const deleteActive = () => {
    if (lists.length <= 1) return; // always keep one list
    const remaining = lists.filter((l) => l.id !== activeId);
    setLists(remaining);
    setActiveId(remaining[0].id);
    loadListIntoWorking(remaining[0]);
    setListMenuOpen(false);
  };
  const activeList = lists.find((l) => l.id === activeId);

  // ── Scope: resolve the active list's basket to a member set. ──────────────
  const activeBasket = basketId ? (getBasket(basketId) as any) : undefined;
  const members = useMemo(
    () => (activeBasket ? new Set(activeBasket.tickers.map((t: string) => t.toUpperCase())) : null),
    [activeBasket?.id, activeBasket?.updatedAt, baskets],
  );
  const scope = useMemo(() => ({
    baskets, basketId, setBasketId,
    basketName: activeBasket?.name ?? null,
    members,
    inScope: (t: string) => !members || members.has(t.toUpperCase()),
  }), [baskets, basketId, activeBasket, members]);

  // ── The book = basket members ∪ manual extras − manual removals, honoring
  //    the app-wide universe filter. ────────────────────────────────────────
  const book = useMemo(() => {
    const set = new Set<string>();
    if (members) for (const t of members as Set<string>) set.add(t);
    for (const t of extras) set.add(t);
    for (const t of removed) set.delete(t);
    const arr = [...set];
    // The universe filter hides filtered-out WORKBOOK names. A name added by hand
    // from outside the workbook (Global / any Yahoo symbol) isn't subject to it.
    const added = new Set(extras.map((t) => t.toUpperCase()));
    return universeTickers ? arr.filter((t) => universeTickers.has(t) || (added.has(t.toUpperCase()) && !workbookSet.has(t.toUpperCase()))) : arr;
  }, [members, extras, removed, universeTickers, workbookSet]);

  // Reconcile the order against the book: keep existing ranks, append newcomers
  // (a "to place" tail), drop names no longer in the book.
  //
  // GUARD: never reconcile against an EMPTY book. The basket's member set loads
  // async (useBaskets), and `restore` re-sets `extras`, both of which flip the
  // `book` memo to [] for a tick — without this guard that transient empty book
  // wipes a restored/custom hand-ranking and it comes back in raw basket order.
  // A genuinely empty book (deselected basket, no extras) leaves the list
  // untouched; use per-row remove to clear names.
  // Latest calls + meta for effects/handlers that must not re-run on every edit.
  const callsRef = useRef({ pins, ties, pinMeta, tieMeta });
  callsRef.current = { pins, ties, pinMeta, tieMeta };
  useEffect(() => {
    if (book.length === 0) return;
    // A list scoped to a basket that hasn't resolved yet (baskets load async)
    // would reconcile against the manual adds alone and drop every basket name
    // — and now also log their calls as dropped. Wait for the basket.
    if (basketId && !activeBasket) return;
    const bookSet = new Set(book);
    setOrder((prev) => {
      const kept = prev.filter((t) => bookSet.has(t));
      const keptSet = new Set(kept);
      const newcomers = book.filter((t) => !keptSet.has(t));
      const next = [...kept, ...newcomers];
      if (next.length === prev.length && next.every((t, i) => t === prev[i])) return prev;
      return next;
    });
    // Drop calls whose names left the book (basket switch), so the calls list
    // never shows a name that's no longer ranked — and record why they went.
    const cur = callsRef.current;
    const goneP = cur.pins.filter(([a, b]) => !(bookSet.has(a) && bookSet.has(b)));
    const goneT = cur.ties.filter(([a, b]) => !(bookSet.has(a) && bookSet.has(b)));
    if (goneP.length || goneT.length) dropCalls(goneP, goneT, "book");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);

  // ── Engine analysis (recompute on every edit; trivial at book size) ───────
  const analysis = useMemo(() => analyzeConviction({ order, pins, ties } as ConvictionState, { skip: skipped }), [order, pins, ties, skipped]);
  const tierIndex = useMemo(() => {
    const m = new Map<string, number>();
    analysis.tiers.forEach((t, i) => t.forEach((n) => m.set(n, i)));
    return m;
  }, [analysis.tiers]);
  const tierGapSet = useMemo(() => new Set(analysis.tierGapNodes), [analysis.tierGapNodes]);
  // Snapping is worthwhile when there's a conflict OR a tier that isn't grouped.
  const canSnap = !analysis.hasContradiction && (!analysis.orderIsConsistent || analysis.tierGapNodes.length > 0);
  const conflictSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of analysis.conflicts) { s.add(c.a); s.add(c.b); }
    return s;
  }, [analysis.conflicts]);
  const cycleSet = useMemo(() => new Set(analysis.cycles.flat()), [analysis.cycles]);

  // Last-week ranks from the chosen comparison snapshot (default: latest by date;
  // a backdated save lands in date order, so it never becomes "latest" by accident).
  const snapsByDate = useMemo(() => sortSnapshots(snapshots), [snapshots]);
  const compareSnap = useMemo(() => {
    if (compareId) return snapshots.find((s) => s.id === compareId) ?? null;
    return snapsByDate.length ? snapsByDate[snapsByDate.length - 1] : null;
  }, [compareId, snapshots, snapsByDate]);
  const lastWeekRank = useMemo(() => {
    const m = new Map<string, number>();
    if (compareSnap) compareSnap.order.forEach((t, i) => m.set(t, i + 1));
    return m;
  }, [compareSnap]);

  // Week-over-week diff for the Changes view.
  const cmp = useMemo(() => (compareSnap ? compareRankings(order, compareSnap.order) : null), [order, compareSnap]);
  // ONE "Places moved" definition everywhere (main table, movers table, Total places moved):
  // compareRankings re-ranks both orders over the names they share, then diffs. New names
  // have no number (shown as "New"); dropped names show as "Dropped" in the movers table.
  const movedBy = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const mv of cmp?.movers ?? []) m.set(mv.ticker, mv.delta);
    return m;
  }, [cmp]);

  // Per-column filters on the rank view. Rows are tickers in hand-ranked order;
  // filtering only hides rows (ranks / order are never changed by a filter).
  // Course: each name's strongest live seasonal window on the side your order implies
  // (top half → long → bullish window, bottom half → short → bearish) — lib/liveCourse.
  const { index: courseIdx } = useLiveCourses(order.length > 0);
  const courseOf = useCallback((t: string): LiveCourse | null => {
    const i = order.indexOf(t);
    return i < 0 ? null : liveCourseFor(courseIdx, t, i + 1 <= order.length / 2);
  }, [order, courseIdx]);
  const rankFilterCols = useMemo<FilterColumn<string>[]>(() => {
    const pos = new Map<string, number>();
    order.forEach((t, i) => pos.set(t, i + 1));
    return [
      { key: "course", type: "num", label: COURSE_FILTER_LABEL, get: (t) => courseShare(courseOf(t)?.c) },
      { key: "rest", type: "num", label: REST_FILTER_LABEL, get: (t) => courseOf(t)?.c.restMean ?? null },
      { key: "ticker", type: "text", label: "Ticker", get: (t) => t },
      { key: "name", type: "text", label: "Name", get: (t) => metaMap.get(t)?.name ?? "" },
      { key: "sector", type: "cat", label: getClassTaxonomy().label("subindustry"), get: (t) => sectorLabel(t) },
      { key: "lw", type: "num", label: "Prior rank", get: (t) => lastWeekRank.get(t) ?? null },
      { key: "delta", type: "num", label: "Places moved", get: (t) => movedBy.get(t) ?? null },
    ];
  }, [order, metaMap, lastWeekRank, courseOf, movedBy]);
  const cf = useColumnFilters(rankFilterCols, { persistKey: "weekly-ranks" });
  const filteredOrder = useMemo(() => cf.apply(order), [cf.apply, order]);

  const moverFilterCols = useMemo<FilterColumn<any>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (m) => m.ticker },
    { key: "name", type: "text", label: "Name", get: (m) => metaMap.get(m.ticker)?.name ?? "" },
    { key: "from", type: "num", label: "Prior rank", get: (m) => m.from ?? null },
    { key: "to", type: "num", label: "Rank now", get: (m) => m.to ?? null },
    { key: "delta", type: "num", label: "Places moved", get: (m) => m.delta ?? null },
  ], [metaMap]);
  const cfMovers = useColumnFilters(moverFilterCols, { persistKey: "weekly-ranks-changes" });
  // Current names (compareRankings' movers) plus the names dropped since the snapshot.
  const moverBase = useMemo<any[]>(() => (cmp ? [...cmp.movers, ...cmp.dropped.map((t) => ({ ticker: t, from: lastWeekRank.get(t) ?? null, to: null, delta: null, dropped: true }))] : []), [cmp, lastWeekRank]);
  const filteredMovers = useMemo(() => cfMovers.apply(moverBase), [cfMovers.apply, moverBase]);

  // Movers table sort — empty key keeps compareRankings' |Δ|-desc default.
  const moversSort = useTableSort<any>("", "desc", "desc", "wr-movers");

  // ── Workspace save/restore. The lists themselves (order/calls/snapshots)
  // live in server prefs — only WHICH list is active is captured here, plus
  // the view settings. A pending Pair Rank import wins over the active list. ──
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const collapsedRef = useRef(grpCollapse.collapsed);
  collapsedRef.current = grpCollapse.collapsed;
  const serializeWeeklyRanks = useCallback(() => ({
    activeId,
    view,
    groupBy,
    collapsedGroups: [...grpCollapse.collapsed],
    colFilters: cf.filters,
    moverColFilters: cfMovers.filters,
    moversSortKey: moversSort.sortKey,
    moversSortDir: moversSort.sortDir,
    scorecard: scSettings,
  }), [activeId, view, groupBy, grpCollapse.collapsed, cf.filters, cfMovers.filters, moversSort.sortKey, moversSort.sortDir, scSettings]);
  const { toggle: toggleGroupCollapse } = grpCollapse;
  const { setSort: setMoversSort } = moversSort;
  const restoreWeeklyRanks = useCallback((s: any) => {
    if (!s) return;
    if (typeof s.activeId === "string" && s.activeId && !weeklyRanksImportPending()) {
      if (!hydratedRef.current) {
        pendingActiveIdRef.current = s.activeId;
      } else {
        const target = listsRef.current.find((l) => l.id === s.activeId);
        if (target) {
          setActiveId(target.id);
          loadListIntoWorking(target);
        }
      }
    }
    if (VIEWS.includes(s.view)) setView(s.view);
    if (GROUP_LEVELS.some((g) => g.value === s.groupBy)) setGroupBy(s.groupBy);
    if (Array.isArray(s.collapsedGroups)) {
      const want = new Set<string>(s.collapsedGroups.filter((k: any) => typeof k === "string"));
      const cur = collapsedRef.current;
      for (const k of cur) if (!want.has(k)) toggleGroupCollapse(k);
      for (const k of want) if (!cur.has(k)) toggleGroupCollapse(k);
    }
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if (s.moverColFilters !== undefined) cfMovers.setAll(s.moverColFilters);
    if (typeof s.moversSortKey === "string" && (s.moversSortDir === "asc" || s.moversSortDir === "desc")) {
      setMoversSort(s.moversSortKey, s.moversSortDir);
    }
    const sc = s.scorecard;
    if (sc && typeof sc === "object") {
      setScSettings({
        horizon: SC_HORIZONS.some((x) => x.v === sc.horizon) ? sc.horizon : SC_DEFAULTS.horizon,
        bucket: SC_BUCKETS.some((x) => x.v === sc.bucket) ? sc.bucket : SC_DEFAULTS.bucket,
        scope: sc.scope === "live" ? "live" : "all",
      });
    }
  }, [loadListIntoWorking, toggleGroupCollapse, cf.setAll, cfMovers.setAll, setMoversSort]);
  useWorkspaceTab("weekly-ranks", serializeWeeklyRanks, restoreWeeklyRanks);
  const sortedMovers = useMemo(() => {
    const movers = filteredMovers;
    return moversSort.apply(movers, (m: any, key) => {
      switch (key) {
        case "ticker": return m.ticker;
        case "name": return metaMap.get(m.ticker)?.name ?? "";
        case "from": return m.from ?? null;
        case "to": return m.to ?? null;
        case "delta": return m.delta ?? null; // New / Dropped entries (no number) sort last
        default: return null;
      }
    });
  }, [filteredMovers, moversSort.apply, metaMap]);

  // Group the ranking by a classification level, preserving each name's global
  // rank. Groups are ordered by their best (top) rank; each carries count +
  // best/avg rank so you can see how you're ranking within subcategories.
  const groups = useMemo(() => {
    if (groupBy === "none") return null;
    const g = new Map<string, string[]>();
    filteredOrder.forEach((t) => { const v = classOf(t, groupBy); (g.get(v) ?? g.set(v, []).get(v)!).push(t); });
    const posOf = new Map<string, number>();
    order.forEach((t, i) => posOf.set(t, i));
    return [...g.entries()]
      .map(([label, members]) => {
        const ranks = members.map((t) => posOf.get(t)! + 1);
        const best = Math.min(...ranks);
        const avg = ranks.reduce((s, r) => s + r, 0) / ranks.length;
        return { label, members, count: members.length, best, avg };
      })
      .sort((a, b) => a.best - b.best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBy, order, filteredOrder, metaMap]);

  // ── Actions ───────────────────────────────────────────────────────────────
  const move = (ticker: string, dir: -1 | 1) => {
    setOrder((prev) => {
      const i = prev.indexOf(ticker);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };
  const dragIdx = useRef<number | null>(null);
  const onDrop = (targetIdx: number) => {
    const from = dragIdx.current;
    dragIdx.current = null;
    if (from == null || from === targetIdx) return;
    setOrder((prev) => {
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(from < targetIdx ? targetIdx - 1 : targetIdx, 0, moved);
      return next;
    });
  };

  // `picked`: a symbol from the Global button (the Add button passes its click event).
  const addTicker = (picked?: unknown) => {
    const sym = (typeof picked === "string" ? picked : addText).trim().toUpperCase();
    if (!sym) return;
    setRemoved((r) => r.filter((x) => x !== sym));
    setExtras((e) => (e.includes(sym) ? e : [...e, sym]));
    setAddText("");
  };
  const seedFromGroup = () => {
    const { symbols } = basketSymbolsOf(group.members);
    const add = symbols.map((s) => s.toUpperCase());
    setRemoved((r) => r.filter((x) => !add.includes(x)));
    setExtras((e) => [...new Set([...e, ...add])]);
    setSeedOpen(false);
  };
  /** Remove calls and log each removal (the note travels with it). `src` "row" =
   *  retracted by hand; "book" = one of its names left the book. */
  function dropCalls(gonePins: Array<[string, string]>, goneTies: Array<[string, string]>, src: CallSrc) {
    if (!gonePins.length && !goneTies.length) return;
    const { pinMeta: pm, tieMeta: tm } = callsRef.current;
    const pk = new Set(gonePins.map(([a, b]) => pinKey(a, b)));
    const tk = new Set(goneTies.map(([a, b]) => tieKey(a, b)));
    const at = nowIso();
    setPins((p) => { const n = p.filter(([a, b]) => !pk.has(pinKey(a, b))); return n.length === p.length ? p : n; });
    setTies((t) => { const n = t.filter(([a, b]) => !tk.has(tieKey(a, b))); return n.length === t.length ? t : n; });
    setPinMeta((m) => { if (![...pk].some((k) => k in m)) return m; const n = { ...m }; pk.forEach((k) => delete n[k]); return n; });
    setTieMeta((m) => { if (![...tk].some((k) => k in m)) return m; const n = { ...m }; tk.forEach((k) => delete n[k]); return n; });
    setCallLog((l) => appendLog(l,
      ...gonePins.map(([a, b]) => ({ at, kind: "pin" as const, a, b, op: "remove" as const, src, note: pm[pinKey(a, b)]?.note })),
      ...goneTies.map(([a, b]) => ({ at, kind: "tie" as const, a, b, op: "remove" as const, src, note: tm[tieKey(a, b)]?.note })),
    ));
  }

  const removeTicker = (ticker: string) => {
    setExtras((e) => e.filter((x) => x !== ticker));
    setRemoved((r) => (r.includes(ticker) ? r : [...r, ticker]));
    dropCalls(pins.filter(([a, b]) => a === ticker || b === ticker), ties.filter(([a, b]) => a === ticker || b === ticker), "book");
    // Filter the order directly — don't rely on the reconcile effect, which
    // no-ops when removing the last name empties the book (the guard above).
    setOrder((o) => o.filter((t) => t !== ticker));
    if (pinFrom === ticker) setPinFrom(null);
    if (tieFrom === ticker) setTieFrom(null);
  };

  /** Make a call: stamp it with now and log it. Returns false when it already stood. */
  const addTie = (a: string, b: string, src: CallSrc = "row"): boolean => {
    if (a === b || ties.some(([x, y]) => pairKey(x, y) === pairKey(a, b))) return false;
    const at = nowIso();
    setTies((t) => (t.some(([x, y]) => pairKey(x, y) === pairKey(a, b)) ? t : [...t, [a, b]]));
    setTieMeta((m) => ({ ...m, [tieKey(a, b)]: { at } }));
    setCallLog((l) => appendLog(l, { at, kind: "tie", a, b, op: "add", src }));
    return true;
  };
  const delTie = (a: string, b: string) => dropCalls([], ties.filter(([x, y]) => pairKey(x, y) === pairKey(a, b)), "row");

  const addPin = (winner: string, loser: string, src: CallSrc = "row"): boolean => {
    if (winner === loser || pins.some(([a, b]) => a === winner && b === loser)) return false;
    const at = nowIso();
    setPins((p) => (p.some(([a, b]) => a === winner && b === loser) ? p : [...p, [winner, loser]]));
    setPinMeta((m) => ({ ...m, [pinKey(winner, loser)]: { at } }));
    setCallLog((l) => appendLog(l, { at, kind: "pin", a: winner, b: loser, op: "add", src }));
    return true;
  };
  const delPin = (winner: string, loser: string) => dropCalls([[winner, loser]], [], "row");

  /** Set / clear a live call's note (also kept on its latest logged add). */
  const setCallNote = (kind: "pin" | "tie", a: string, b: string, note: string) => {
    const k = kind === "pin" ? pinKey(a, b) : tieKey(a, b);
    const txt = note.trim();
    const upd = (m: Record<string, CallMeta>) => {
      const cur = m[k] ?? { at: "" }; // a legacy call has no stamp; the note alone is fine
      return { ...m, [k]: { ...cur, note: txt || undefined } };
    };
    if (kind === "pin") setPinMeta(upd); else setTieMeta(upd);
    setCallLog((l) => noteLastAdd(l, kind, a, b, txt));
  };
  /** "Nov 3" for a stamped call, "by Oct 27" for a legacy one first seen in a snapshot. */
  const callDateLabel = (kind: "pin" | "tie", a: string, b: string): { text: string; title: string } => {
    const meta = kind === "pin" ? pinMeta[pinKey(a, b)] : tieMeta[tieKey(a, b)];
    const cd = callDate(kind, a, b, meta, snapshots);
    if (!cd.date) return { text: "undated", title: "Made before calls were dated, and in no saved snapshot." };
    const pretty = new Date(`${cd.date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: cd.date.slice(0, 4) === localDate().slice(0, 4) ? undefined : "numeric" });
    return cd.inferred
      ? { text: `by ${pretty}`, title: `Made before calls were dated; first seen in the snapshot dated ${cd.date}.` }
      : { text: pretty, title: `Made ${new Date(meta!.at).toLocaleString()}` };
  };

  // Click a row while "pin from X" is armed → assert X ▸ (clicked). Else arm.
  const onRowPinClick = (ticker: string) => {
    setTieFrom(null);
    if (pinFrom == null) { setPinFrom(ticker); return; }
    if (pinFrom === ticker) { setPinFrom(null); return; }
    addPin(pinFrom, ticker);
    setPinFrom(null);
  };
  // Click "=" while "tie from X" is armed → assert X ≈ (clicked). Else arm.
  const onRowTieClick = (ticker: string) => {
    setPinFrom(null);
    if (tieFrom == null) { setTieFrom(ticker); return; }
    if (tieFrom === ticker) { setTieFrom(null); return; }
    addTie(tieFrom, ticker);
    setTieFrom(null);
  };

  const snapToCalls = () => {
    if (analysis.suggestedOrder) setOrder(analysis.suggestedOrder);
  };

  // ── Duel flow ─────────────────────────────────────────────────────────────
  const answerDuel = (winner: string, loser: string) => {
    if (addPin(winner, loser, "duel")) setDuelUndo((u) => [...u, { kind: "pin", a: winner, b: loser }]);
  };
  const answerTie = (a: string, b: string) => {
    if (addTie(a, b, "duel")) setDuelUndo((u) => [...u, { kind: "tie", a, b }]);
  };
  const skipDuel = () => {
    if (analysis.nextDuel) setSkipped((s) => new Set(s).add(pairKey(analysis.nextDuel![0], analysis.nextDuel![1])));
  };
  // Undo takes the answer back as if it was never given: the call, its stamp and
  // its log entry all go (a retraction would leave a "retracted" record instead).
  const undoDuel = () => {
    const last = duelUndo[duelUndo.length - 1];
    if (!last) return;
    setDuelUndo((u) => u.slice(0, -1));
    if (last.kind === "pin") {
      setPins((p) => p.filter(([x, y]) => !(x === last.a && y === last.b)));
      setPinMeta((m) => { const n = { ...m }; delete n[pinKey(last.a, last.b)]; return n; });
    } else {
      setTies((t) => t.filter(([x, y]) => pairKey(x, y) !== pairKey(last.a, last.b)));
      setTieMeta((m) => { const n = { ...m }; delete n[tieKey(last.a, last.b)]; return n; });
    }
    setCallLog((l) => dropLastAdd(l, last.kind, last.a, last.b));
  };
  const resetSkips = () => setSkipped(new Set());

  // Keyboard in duel view: ← left, → right, T tie, S skip, U undo.
  useEffect(() => {
    if (view !== "duel") return;
    const onKey = (e: KeyboardEvent) => {
      const d = analysis.nextDuel;
      if (e.key === "ArrowLeft" && d) { e.preventDefault(); answerDuel(d[0], d[1]); }
      else if (e.key === "ArrowRight" && d) { e.preventDefault(); answerDuel(d[1], d[0]); }
      else if ((e.key === "t" || e.key === "T") && d) { e.preventDefault(); answerTie(d[0], d[1]); }
      else if ((e.key === "s" || e.key === "S") && d) { e.preventDefault(); skipDuel(); }
      else if (e.key === "u" || e.key === "U") { e.preventDefault(); undoDuel(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, analysis.nextDuel, duelUndo]);

  const saveSnapshot = () => {
    const today = localDate(); // LOCAL date: an evening save in New York is not stamped tomorrow (UTC)
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(snapDate) && snapDate <= today ? snapDate : today;
    // Hash the full order AND pin content (not just pin count) so two distinct
    // rankings saved the same day don't collide onto one id and overwrite.
    const sig = order.join(",") + "|" + pins.map(([a, b]) => `${a}>${b}`).join(",");
    const pickMeta = <T,>(m: Record<string, T>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in m).map((k) => [k, m[k]]));
    const snap: Snapshot = {
      id: `${iso}-${Math.abs(hashStr(sig)).toString(36)}`,
      name: snapName.trim() || `Week of ${iso}`,
      date: iso,
      order: order.slice(),
      pins: pins.map(([a, b]) => [a, b] as [string, string]),
      ties: ties.map(([a, b]) => [a, b] as [string, string]),
      savedAt: nowIso(),
      ...(iso < today ? { backdated: true } : {}),
      // The calls' dates + notes as they stood, so History shows them later even
      // after a call is retracted or its note edited.
      pinMeta: pickMeta(pinMeta, pins.map(([a, b]) => pinKey(a, b))),
      tieMeta: pickMeta(tieMeta, ties.map(([a, b]) => tieKey(a, b))),
    };
    const next = [...snapshots.filter((s) => s.id !== snap.id), snap];
    setSnapshots(next);
    saveServerPref(SNAP_KEY, next);
    setSnapName("");
    setSnapDate(today);
  };
  const renameSnapshot = (id: string, name: string) => {
    const nm = name.trim();
    if (!nm) return;
    setSnapshots((s) => s.map((x) => (x.id === id ? { ...x, name: nm } : x)));
  };
  /** History › Load this order: replace the working order with a snapshot's (calls untouched). */
  const loadSnapshotOrder = (snap: Snapshot) => {
    const inList = new Set(order);
    // Names no longer in the list can't be ranked; names added since go to the tail.
    const kept = snap.order.filter((t) => inList.has(t));
    const keptSet = new Set(kept);
    setOrder([...kept, ...order.filter((t) => !keptSet.has(t))]);
    setView("rank");
  };
  const deleteSnapshot = (id: string) => {
    const next = snapshots.filter((s) => s.id !== id);
    setSnapshots(next);
    saveServerPref(SNAP_KEY, next);
    if (compareId === id) setCompareId("");
  };

  const exportCsv = () => {
    const lines = ["rank,ticker,name,last_week_rank,delta,course_window,course_side,course_against,course_finished,course_of,course_rest_pct"];
    filteredOrder.forEach((t) => {
      const i = order.indexOf(t);
      const lw = lastWeekRank.get(t);
      const delta = movedBy.get(t) ?? "";
      const lc = courseOf(t);
      const courseCsv = lc ? [`"${lc.label}"`, lc.bull ? "bull" : "bear", lc.c.against ? 1 : 0, lc.c.against ? lc.c.recovered : lc.c.held, lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack, lc.c.restMean == null ? "" : lc.c.restMean.toFixed(4)] : ["", "", "", "", "", ""];
      lines.push([i + 1, t, `"${(metaMap.get(t)?.name ?? t).replace(/"/g, '""')}"`, lw ?? "", delta, ...courseCsv].join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url;
    el.download = `weekly-ranks-${new Date().toISOString().slice(0, 10)}.csv`;
    el.click();
    URL.revokeObjectURL(url);
  };

  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const duel = analysis.nextDuel;

  // ── A call's date + note (right rail "Your calls" and "Ties") ──────────────
  const callEditKey = (kind: "pin" | "tie", a: string, b: string) => `${kind}:${kind === "pin" ? pinKey(a, b) : tieKey(a, b)}`;
  const noteOf = (kind: "pin" | "tie", a: string, b: string) => (kind === "pin" ? pinMeta[pinKey(a, b)] : tieMeta[tieKey(a, b)])?.note ?? "";
  const renderCallTail = (kind: "pin" | "tie", a: string, b: string) => {
    const d = callDateLabel(kind, a, b);
    const note = noteOf(kind, a, b);
    const k = callEditKey(kind, a, b);
    return (<>
      <Hinted id={`wr-${kind}-date`} hint={{ does: d.title }} className="ml-auto">
        <span className={`ml-auto text-[9.5px] font-sans whitespace-nowrap ${d.text === "undated" ? "text-muted-foreground dark:text-muted-foreground/85 italic" : "text-muted-foreground"}`} data-testid={`wr-${kind}-date-${a}-${b}`}>{d.text}</span>
      </Hinted>
      <Hinted id={`wr-${kind}-note-btn`} hint={note ? { does: "Edit the reason for this call.", read: note } : undefined}>
        <button className={`${note ? "text-amber-400" : "text-muted-foreground hover:text-foreground"}`}
          onClick={() => { if (noteEdit === k) { setNoteEdit(null); return; } setNoteDraft(note); setNoteEdit(k); }}
          data-testid={`wr-${kind}-note-btn-${a}-${b}`}><StickyNote className="w-3 h-3" /></button>
      </Hinted>
    </>);
  };
  const renderCallNote = (kind: "pin" | "tie", a: string, b: string) => {
    const k = callEditKey(kind, a, b);
    const note = noteOf(kind, a, b);
    if (noteEdit === k) {
      const commit = () => { setCallNote(kind, a, b, noteDraft); setNoteEdit(null); };
      return (
        <Hinted id={`wr-${kind}-note`}><Input autoFocus value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); else if (e.key === "Escape") setNoteEdit(null); }}
          onBlur={commit} placeholder="Why? (Enter to save)" maxLength={500}
          className="h-6 mt-0.5 text-[10.5px]" data-testid={`wr-${kind}-note-${a}-${b}`} /></Hinted>
      );
    }
    return note ? <div className="text-[10px] text-muted-foreground pl-1 leading-snug break-words" data-testid={`wr-${kind}-note-text-${a}-${b}`}>{note}</div> : null;
  };

  // One ranked row — reused by the flat list and every classification group.
  const renderRow = (t: string) => {
    const i = order.indexOf(t);
    const meta = metaMap.get(t);
    const lw = lastWeekRank.get(t);
    const delta = movedBy.get(t) ?? null;
    const isNew = !!compareSnap && lw == null;
    const inCycle = cycleSet.has(t);
    const inConflict = !inCycle && conflictSet.has(t);
    const armed = pinFrom === t;
    const tieArmed = tieFrom === t;
    const tier = tierIndex.get(t);
    const tierGap = tierGapSet.has(t);
    return (
      <tr key={t}
        draggable
        onDragStart={() => { dragIdx.current = i; }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={() => onDrop(i)}
        className={`border-b border-border/40 ${armed ? "ring-1 ring-cyan-400/60" : ""} ${tieArmed ? "ring-1 ring-violet-400/60" : ""} ${inCycle ? "bg-rose-500/10 hover:bg-rose-500/20" : inConflict ? "bg-amber-500/10 hover:bg-amber-500/20" : tier != null ? "bg-violet-500/[0.06] hover:bg-violet-500/[0.12]" : "hover:bg-card/60"}`}
        data-testid={`wr-row-${t}`}>
        <td className="text-right pr-1 font-mono tabular-nums" data-testid={`wr-rank-${t}`}>{i + 1}</td>
        <td className="text-muted-foreground cursor-grab"><GripVertical className="w-3 h-3" /></td>
        <td className="font-mono font-semibold py-1 whitespace-nowrap">
          {t}
          <OpenInChartsButton ticker={t} source="Weekly Ranks" className="ml-1.5" testId={`wr-open-charts-${t}`} />
          {tier != null && <span className={`ml-1 text-[9px] px-1 rounded ${tierGap ? "text-amber-400 border border-amber-500/40" : "text-violet-300 bg-violet-500/15"}`} data-testid={`wr-tier-${t}`} title={tierGap ? "Tier not grouped — snap to group it" : `Tier ${tier + 1} (indifferent)`}>≈{tier + 1}{tierGap ? " gap" : ""}</span>}
          {inCycle && <span className="ml-1 text-[9px] text-rose-400" data-testid={`wr-badge-cycle-${t}`} title="In a contradiction cycle">⟳ contradiction</span>}
          {inConflict && <span className="ml-1 text-[9px] text-amber-400" data-testid={`wr-badge-conflict-${t}`} title="A pin is violated by this placement">⚠ conflict</span>}
        </td>
        <td className="text-muted-foreground truncate max-w-[220px]">{meta?.name ?? ""}</td>
        <td className="text-[10px] text-muted-foreground">{sectorLabel(t)}</td>
        <td className="text-right pr-2 font-mono text-muted-foreground">{lw ?? "—"}</td>
        <td className={`text-right pr-2 font-mono ${delta == null ? "text-muted-foreground" : delta > 0 ? "text-emerald-400" : delta < 0 ? "text-rose-400" : "text-muted-foreground"}`} data-testid={`wr-delta-${t}`}>
          {delta == null ? (isNew ? <span className="text-cyan-300">New</span> : "—") : delta > 0 ? `+${delta}` : delta}
        </td>
        {(() => {
          const lc = courseOf(t);
          return (<>
            <td className="text-right pr-2 whitespace-nowrap" data-testid={`wr-course-${t}`} title={lc ? `Live ${lc.bull ? "bullish" : "bearish"} window ${lc.label} (t ${lc.t.toFixed(2)})` : "No live seasonal window with a reading on the side your order implies"}>
              {lc ? <CourseBadge course={lc.c} bull={lc.bull} compact /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
            </td>
            <td className="text-right pr-2" data-testid={`wr-rest-${t}`}>{lc ? <CourseRest course={lc.c} bull={lc.bull} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
          </>);
        })()}
        <td className="text-right pr-2 whitespace-nowrap">
          <Hinted id="wr-up"><button className="text-muted-foreground hover:text-foreground disabled:opacity-30" onClick={() => move(t, -1)} disabled={i === 0} data-testid={`wr-up-${t}`}><ChevronUp className="w-3.5 h-3.5 inline" /></button></Hinted>
          <Hinted id="wr-down"><button className="text-muted-foreground hover:text-foreground disabled:opacity-30 ml-1" onClick={() => move(t, 1)} disabled={i === order.length - 1} data-testid={`wr-down-${t}`}><ChevronDown className="w-3.5 h-3.5 inline" /></button></Hinted>
        </td>
        <td className="text-right pr-2 whitespace-nowrap">
          <Hinted id="wr-pin-from" hint={pinFrom && pinFrom !== t ? { does: `Assert ${pinFrom} ▸ ${t}: ${pinFrom} must rank above ${t}.` } : undefined}><button className={`hover:text-cyan-300 ${armed ? "text-cyan-300" : "text-muted-foreground"}`}
            onClick={() => onRowPinClick(t)}
            data-testid={`wr-pin-from-${t}`}><Flag className="w-3.5 h-3.5 inline" /></button></Hinted>
          <Hinted id="wr-tie-from" hint={tieFrom && tieFrom !== t ? { does: `Assert ${tieFrom} ≈ ${t}: same tier, no preference between them.` } : undefined}><button className={`ml-1.5 font-bold ${tieArmed ? "text-violet-300" : "text-muted-foreground hover:text-violet-300"}`}
            onClick={() => onRowTieClick(t)}
            data-testid={`wr-tie-from-${t}`}>≈</button></Hinted>
          <Hinted id="wr-remove"><button className="text-muted-foreground hover:text-destructive ml-1.5" onClick={() => removeTicker(t)} data-testid={`wr-remove-${t}`}><X className="w-3.5 h-3.5 inline" /></button></Hinted>
        </td>
      </tr>
    );
  };

  return (
    <div className="flex flex-col h-full bg-background" data-testid="wr-root">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-card/50 flex-wrap flex-shrink-0">
        <span className="text-sm font-bold flex items-center gap-1.5"><Trophy className="w-4 h-4 text-primary" /> Weekly Ranks</span>
        {/* List selector — each list is its own book/scope/ranking/snapshots */}
        <div className="flex items-center gap-1">
          <Hinted id="wr-list-select"><select value={activeId} onChange={(e) => switchList(e.target.value)} data-testid="wr-list-select"
            className="h-7 bg-background border border-border rounded px-1 text-xs max-w-[160px]">
            {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select></Hinted>
          {activeList?.note && (
            <span className="text-[10px] text-muted-foreground truncate max-w-[260px] cursor-help" title={activeList.note} data-testid="wr-list-note">{activeList.note.split("\n")[0]}</span>
          )}
          <div className="relative">
            <Hinted id="wr-list-menu"><Button size="sm" variant="outline" className="h-7 px-1.5" onClick={() => setListMenuOpen((o) => !o)} data-testid="wr-list-menu"><Pencil className="w-3 h-3" /></Button></Hinted>
            {listMenuOpen && (
              <div className="absolute left-0 top-full mt-1 z-30 bg-card border border-border rounded shadow-lg p-2 w-56 space-y-1.5" data-testid="wr-list-menu-panel">
                <div className="flex gap-1">
                  <Hinted id="wr-list-name"><Input value={listName} onChange={(e) => setListName(e.target.value)} placeholder="List name…" className="h-7 text-[11px] flex-1" data-testid="wr-list-name" /></Hinted>
                </div>
                <div className="flex gap-1">
                  <Hinted id="wr-list-new"><Button size="sm" variant="outline" className="h-7 px-2 text-[10px] gap-1 flex-1" onClick={addList} data-testid="wr-list-new"><Plus className="w-3 h-3" />New</Button></Hinted>
                  <Hinted id="wr-list-rename"><Button size="sm" variant="outline" className="h-7 px-2 text-[10px] gap-1 flex-1" onClick={renameActive} data-testid="wr-list-rename"><Pencil className="w-3 h-3" />Rename</Button></Hinted>
                  <Hinted id="wr-list-delete"><Button size="sm" variant="outline" className="h-7 px-2 text-[10px] gap-1 text-destructive" onClick={deleteActive} disabled={lists.length <= 1} data-testid="wr-list-delete"><Trash2 className="w-3 h-3" /></Button></Hinted>
                </div>
                <Hinted id="wr-list-copy-mode"><Button size="sm" variant="outline" className="h-7 px-2 text-[10px] gap-1 w-full" onClick={() => void copyFromOtherMode()} data-testid="wr-list-copy-mode"><Copy className="w-3 h-3" />Copy lists from {otherModeLabel}</Button></Hinted>
                {copyMsg && <div className="text-[9.5px] text-foreground" data-testid="wr-list-copy-msg">{copyMsg}</div>}
                <div className="text-[9.5px] text-muted-foreground">Each list keeps its own basket/scope, ranking, and snapshots. Bloomberg and FactSet modes keep separate lists.</div>
              </div>
            )}
          </div>
        </div>
        {/* View toggle */}
        <div className="inline-flex rounded border border-border overflow-hidden h-7">
          {([["rank", "Rank", ListOrdered], ["duel", "Duel", Swords], ["changes", "Changes", TrendingUp], ["history", "History", HistoryIcon], ["scorecard", "Scorecard", Target]] as const).map(([v, label, Icon]) => (
            <Hinted key={v} id={`wr-view-${v}`}><button onClick={() => setView(v)} data-testid={`wr-view-${v}`}
              className={`px-2 text-xs flex items-center gap-1 ${v !== "rank" ? "border-l border-border" : ""} ${view === v ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>
              <Icon className="w-3 h-3" />{label}
            </button></Hinted>
          ))}
        </div>
        <HintExplainer id="wr-view" />
        <BasketScopeSelect scope={scope as any} />
        <div className="flex items-center gap-1">
          <Hinted id="wr-add-input"><Input value={addText} onChange={(e) => setAddText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") addTicker(); }}
            placeholder="Add ticker…" className="h-7 w-28 shrink-0 px-2 text-xs" data-testid="wr-add-input" /></Hinted>
          <Hinted id="wr-add-btn"><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={addTicker} data-testid="wr-add-btn">Add</Button></Hinted>
          <GlobalPickButton testId="wr-add-global" onPick={(sym) => addTicker(sym)} />
          <Popover open={seedOpen} onOpenChange={setSeedOpen}>
            <Hinted id="wr-seed-group">
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" data-testid="wr-seed-group">Seed from group</Button>
              </PopoverTrigger>
            </Hinted>
            <PopoverContent className="w-[420px] p-2 space-y-2" align="start">
              <GroupScopeControl scope={group} dailySessions={false} saveBasket={false} />
              <Hinted id="wr-seed-apply">
                <Button
                  size="sm"
                  className="h-7 w-full text-xs"
                  disabled={!hasScopeFilters(group.selection) && group.manual.size === 0}
                  onClick={seedFromGroup}
                  data-testid="wr-seed-apply"
                >
                  Add {group.members.length.toLocaleString()} names to this list
                </Button>
              </Hinted>
            </PopoverContent>
          </Popover>
        </div>
        <div className="h-5 w-px bg-border mx-0.5" />
        {/* Coverage meters */}
        <Hinted id="wr-committed-pct"><span className="text-[11px] text-muted-foreground">
          committed <b className="text-foreground" data-testid="wr-committed-pct">{pct(analysis.committedPct)}</b>
        </span></Hinted>
        <Hinted id="wr-determined-pct"><span className="text-[11px] text-muted-foreground">
          determined <b className="text-foreground" data-testid="wr-determined-pct">{pct(analysis.determinedPct)}</b>
        </span></Hinted>
        {analysis.hasContradiction ? (
          <span className="text-[11px] font-semibold text-rose-400 flex items-center gap-1" data-testid="wr-contradiction-count">
            <AlertTriangle className="w-3 h-3" /> {analysis.cycles.length} contradiction{analysis.cycles.length > 1 ? "s" : ""}
          </span>
        ) : conflictSet.size > 0 ? (
          <span className="text-[11px] font-semibold text-amber-400 flex items-center gap-1" data-testid="wr-conflict-count">
            <AlertTriangle className="w-3 h-3" /> {analysis.conflicts.length} conflict{analysis.conflicts.length > 1 ? "s" : ""}
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1" data-testid="wr-consistent">
            <Check className="w-3 h-3" /> consistent
          </span>
        )}
        <Hinted id="wr-snap-btn" className="ml-auto"><Button size="sm" variant="outline" className="h-7 px-2 text-xs ml-auto"
          onClick={snapToCalls} disabled={!canSnap}
          data-testid="wr-snap-btn">Snap to my calls</Button></Hinted>
        <Hinted id="wr-export"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={exportCsv} data-testid="wr-export"><Download className="w-3 h-3" />CSV</Button></Hinted>
        <Hinted id="wr-open-wall"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" disabled={order.length === 0} onClick={() => { createWallFromTickers(`Weekly Ranks · ${activeList?.name ?? "list"}`, order); window.location.hash = "#/walls"; }} data-testid="wr-open-wall"><WallIcon className="w-3 h-3" />Wall</Button></Hinted>
        <PagePresets
          storageKey="reit-viz:weekly-ranks:presets"
          label="Presets"
          testIdPrefix="wr-presets"
          capture={() => ({ order, pins, ties, pinMeta, tieMeta, extras, removed, compareId, colFilters: cf.filters, changesColFilters: cfMovers.filters })}
          apply={(c: any) => {
            if (c?.colFilters !== undefined) cf.setAll(c.colFilters);
            if (c?.changesColFilters !== undefined) cfMovers.setAll(c.changesColFilters);
            if (Array.isArray(c?.order)) setOrder(c.order.filter((x: any) => typeof x === "string"));
            if (Array.isArray(c?.pins)) setPins(c.pins.filter((p: any) => Array.isArray(p) && p.length === 2));
            if (Array.isArray(c?.ties)) setTies(c.ties.filter((p: any) => Array.isArray(p) && p.length === 2));
            // The preset's call dates/notes come with its calls (older presets have none → undated).
            if (Array.isArray(c?.pins)) setPinMeta(c?.pinMeta && typeof c.pinMeta === "object" ? c.pinMeta : {});
            if (Array.isArray(c?.ties)) setTieMeta(c?.tieMeta && typeof c.tieMeta === "object" ? c.tieMeta : {});
            if (Array.isArray(c?.extras)) setExtras(c.extras.filter((x: any) => typeof x === "string"));
            if (Array.isArray(c?.removed)) setRemoved(c.removed.filter((x: any) => typeof x === "string"));
            if (typeof c?.compareId === "string") setCompareId(c.compareId);
            setSkipped(new Set());
            setDuelUndo([]);
          }}
        />
      </div>

      {/* Snapshot bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border text-[11px] flex-wrap flex-shrink-0">
        <span className="text-muted-foreground">compare vs</span>
        <Hinted id="wr-snapshot-select"><select value={compareId} onChange={(e) => setCompareId(e.target.value)}
          className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="wr-snapshot-select">
          <option value="">latest ({snapsByDate.length ? snapsByDate[snapsByDate.length - 1].name : "none"})</option>
          {snapsByDate.slice().reverse().map((s) => <option key={s.id} value={s.id}>{s.name}{s.name.includes(s.date) ? "" : ` · ${s.date}`}</option>)}
        </select></Hinted>
        {compareSnap && (
          <Hinted id="wr-snapshot-delete"><button className="text-muted-foreground hover:text-destructive" onClick={() => deleteSnapshot(compareSnap.id)}
            data-testid="wr-snapshot-delete">✕ del</button></Hinted>
        )}
        <div className="h-4 w-px bg-border mx-0.5" />
        <Hinted id="wr-snapshot-name"><Input value={snapName} onChange={(e) => setSnapName(e.target.value)} placeholder="Snapshot name…"
          className="h-6 w-40 shrink-0 px-2 text-[11px]" data-testid="wr-snapshot-name" /></Hinted>
        <Hinted id="wr-snapshot-date" span><span className="inline-flex items-center gap-1">
          <span className="text-muted-foreground">dated</span>
          <DateInput value={snapDate} onChange={setSnapDate} max={localDate()} data-testid="wr-snapshot-date" />
        </span></Hinted>
        <Hinted id="wr-snapshot-save"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={saveSnapshot} disabled={order.length === 0} data-testid="wr-snapshot-save">
          <Save className="w-3 h-3" /> {snapDate && snapDate < localDate() ? "Save as of date" : "Save this week"}
        </Button></Hinted>
        <div className="h-4 w-px bg-border mx-0.5" />
        <span className="text-muted-foreground">group by</span>
        <Hinted id="wr-groupby"><select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupLevel)} data-testid="wr-groupby"
          className="h-6 bg-background border border-border rounded px-1 text-[11px]">
          {visibleLevelsOf(GROUP_LEVELS, "value").map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select></Hinted>
        {view === "rank" && groups && groups.length > 0 && (
          <Hinted id="wr-collapse-all"><button onClick={() => grpCollapse.toggleAll(groups.map((g) => g.label))}
            className="h-6 px-2 rounded text-[11px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80"
            data-testid="wr-collapse-all">
            {grpCollapse.allCollapsed(groups.map((g) => g.label)) ? "Expand all" : "Collapse all"}
          </button></Hinted>
        )}
        {pinFrom && (
          <span className="ml-auto text-[11px] text-cyan-300">Pinning <b>{pinFrom}</b> over… click a flag below (or <Hinted id="wr-pin-cancel"><button className="underline" onClick={() => setPinFrom(null)} data-testid="wr-pin-cancel">cancel</button></Hinted>)</span>
        )}
        {tieFrom && (
          <span className="ml-auto text-[11px] text-violet-300">Tying <b>{tieFrom}</b> with… click a ≈ below (or <Hinted id="wr-tie-cancel"><button className="underline" onClick={() => setTieFrom(null)} data-testid="wr-tie-cancel">cancel</button></Hinted>)</span>
        )}
      </div>

      {view === "rank" && (
      <div className="flex flex-1 min-h-0">
        {/* Ranked list */}
        <div className="flex-1 overflow-auto" data-testid="wr-list">
          {order.length === 0 ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground px-6 text-center">
              Pick a basket or add tickers to start ranking your book.
            </div>
          ) : (
            <>
            <ColumnFilterBar cf={cf} shown={filteredOrder.length} total={order.length} className="px-2 py-1 border-b border-border bg-card/30" />
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-card z-20 text-[10px] text-muted-foreground [&_th]:bg-card">
                <tr className="border-b border-border">
                  <th className="w-8 py-1 text-right pr-1 align-bottom" data-testid="wr-col-rank" data-col="rank"><Hinted id="wr-col-rank" span><span>Rank</span></Hinted></th>
                  <th className="w-6"></th>
                  <th className="text-left py-1 align-bottom" data-testid="wr-col-ticker" data-col="ticker"><span className="inline-flex items-center gap-1"><Hinted id="wr-col-ticker" span><span>Ticker</span></Hinted><ColumnFilterButton cf={cf} columnKey="ticker" rows={order} /></span></th>
                  <th className="text-left py-1 align-bottom" data-testid="wr-col-name" data-col="name"><span className="inline-flex items-center gap-1"><Hinted id="wr-col-name" span><span>Name</span></Hinted><ColumnFilterButton cf={cf} columnKey="name" rows={order} /></span></th>
                  <th className="text-left py-1 align-bottom" data-testid="wr-col-sector" data-col="sector"><span className="inline-flex items-center gap-1"><Hinted id="wr-col-sector" span><span>{getClassTaxonomy().label("subindustry")}</span></Hinted><ColumnFilterButton cf={cf} columnKey="sector" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2 align-bottom" data-testid="wr-col-lw" data-col="lw"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-col-lw" span><span className="whitespace-normal">Prior rank</span></Hinted><ColumnFilterButton cf={cf} columnKey="lw" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2 align-bottom" data-testid="wr-col-delta" data-col="delta"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-col-delta" span><span className="whitespace-normal">Places moved</span></Hinted><ColumnFilterButton cf={cf} columnKey="delta" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2" data-testid="wr-col-course"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-colhead-course" hint={WR_COURSE_HINT} span><span className="whitespace-normal">{COURSE_HEADER}</span></Hinted><ColumnFilterButton cf={cf} columnKey="course" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2" data-testid="wr-col-rest"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-colhead-rest" hint={restHint()} span><span className="whitespace-normal">{REST_HEADER}</span></Hinted><ColumnFilterButton cf={cf} columnKey="rest" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2 align-bottom" data-testid="wr-col-move" data-col="move"><Hinted id="wr-col-move" span><span>Move</span></Hinted></th>
                  <th className="text-right py-1 pr-2 align-bottom" data-testid="wr-col-calls" data-col="calls"><Hinted id="wr-col-calls" span><span>Actions</span></Hinted></th>
                </tr>
              </thead>
              <tbody>
                {groups
                  ? groups.map((grp) => (
                    <Fragment key={grp.label}>
                      <tr className="bg-card/70 border-y border-border cursor-pointer select-none hover:bg-card"
                        onClick={() => grpCollapse.toggle(grp.label)} data-testid="wr-group-header">
                        <td colSpan={11} className="px-2 py-1 text-[10px]">
                          <span className="inline-block w-3">{grpCollapse.isCollapsed(grp.label) ? "▸" : "▾"}</span>
                          <span className="font-semibold text-foreground uppercase tracking-wide">{grp.label}</span>
                          <span className="ml-2 text-muted-foreground">{grp.count} name{grp.count > 1 ? "s" : ""} · best #{grp.best} · avg #{grp.avg.toFixed(1)}</span>
                        </td>
                      </tr>
                      {!grpCollapse.isCollapsed(grp.label) && grp.members.map(renderRow)}
                    </Fragment>
                  ))
                  : filteredOrder.map(renderRow)}
              </tbody>
            </table>
            </>
          )}
        </div>

        {/* Right rail: duel + pins */}
        <div className="w-[300px] border-l border-border flex flex-col min-h-0">
          {/* Duel */}
          <div className="p-3 border-b border-border">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Quick duel</div>
            {duel ? (
              <div className="space-y-1.5" data-testid="wr-duel">
                <div className="text-[10px] text-muted-foreground">Which do you prefer? (the least-supported pair)</div>
                <div className="flex gap-1.5">
                  <Hinted id="wr-duel-a" className="flex-1"><Button size="sm" variant="outline" className="flex-1 h-8 text-xs font-mono" onClick={() => answerDuel(duel[0], duel[1])} data-testid="wr-duel-a">{duel[0]}</Button></Hinted>
                  <Hinted id="wr-duel-b" className="flex-1"><Button size="sm" variant="outline" className="flex-1 h-8 text-xs font-mono" onClick={() => answerDuel(duel[1], duel[0])} data-testid="wr-duel-b">{duel[1]}</Button></Hinted>
                </div>
                <div className="text-[9.5px] text-muted-foreground">Implied calls are skipped automatically.</div>
              </div>
            ) : (
              <div className="text-[10px] text-muted-foreground" data-testid="wr-duel-done">Every pair is determined by your calls. 🎉</div>
            )}
          </div>
          {/* Pins list */}
          <div className="flex-1 overflow-auto p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
              Your calls ({pins.length}) {analysis.impliedPairs.length > 0 && <span className="text-cyan-300 dark:text-cyan-300/80 font-normal normal-case">+ {analysis.impliedPairs.length} implied</span>}
            </div>
            <div className="space-y-0.5" data-testid="wr-pins-list">
              {pins.length === 0 && <div className="text-[10px] text-muted-foreground">No calls yet. Use the flag icon on a row, or the quick duel.</div>}
              {pins.map(([a, b]) => {
                const onCycle = analysis.cyclePins.some(([x, y]) => x === a && y === b);
                return (
                  <div key={`${a}>${b}`} data-testid={`wr-pin-${a}-${b}`}>
                    <div className={`flex items-center gap-1 text-[11px] font-mono ${onCycle ? "text-rose-400" : ""}`}>
                      <span className="font-semibold">{a}</span>
                      <span className="text-muted-foreground">▸</span>
                      <span>{b}</span>
                      {onCycle && <span className="text-[9px]">⟳</span>}
                      {renderCallTail("pin", a, b)}
                      <Hinted id="wr-pin-del"><button className="text-muted-foreground hover:text-destructive" onClick={() => delPin(a, b)} data-testid={`wr-pin-del-${a}-${b}`}><X className="w-3 h-3" /></button></Hinted>
                    </div>
                    {renderCallNote("pin", a, b)}
                  </div>
                );
              })}
            </div>
            {analysis.impliedPairs.length > 0 && (
              <div className="mt-2 pt-2 border-t border-border/40">
                <div className="text-[9.5px] text-muted-foreground mb-1">Implied by transitivity:</div>
                <div className="flex flex-wrap gap-1" data-testid="wr-implied-list">
                  {analysis.impliedPairs.slice(0, 40).map(([a, b]) => (
                    <span key={`${a}>${b}`} className="text-[9px] font-mono px-1 py-0.5 rounded border border-cyan-500/25 text-cyan-300 dark:text-cyan-300/80">{a}▸{b}</span>
                  ))}
                </div>
              </div>
            )}
            {ties.length > 0 && (
              <div className="mt-2 pt-2 border-t border-border/40">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Ties ({ties.length})</div>
                <div className="space-y-0.5" data-testid="wr-ties-list">
                  {ties.map(([a, b]) => {
                    const bad = analysis.tieContradictions.some(([x, y]) => pairKey(x, y) === pairKey(a, b));
                    return (
                      <div key={pairKey(a, b)} data-testid={`wr-tie-${a}-${b}`}>
                        <div className={`flex items-center gap-1 text-[11px] font-mono ${bad ? "text-rose-400" : "text-violet-300"}`}>
                          <span className="font-semibold">{a}</span>
                          <span>≈</span>
                          <span>{b}</span>
                          {bad && <span className="text-[9px]" title="You also pinned a strict preference between these — contradiction">⚠</span>}
                          {renderCallTail("tie", a, b)}
                          <Hinted id="wr-tie-del"><button className="text-muted-foreground hover:text-destructive" onClick={() => delTie(a, b)} data-testid={`wr-tie-del-${a}-${b}`}><X className="w-3 h-3" /></button></Hinted>
                        </div>
                        {renderCallNote("tie", a, b)}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* ── Duel view ──────────────────────────────────────────────────────── */}
      {view === "duel" && (
        <div className="flex flex-1 min-h-0 items-center justify-center p-6" data-testid="wr-duel-view">
          <div className="w-full max-w-xl space-y-4">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>{Math.round(analysis.determinedPct * 100)}% determined</span>
                <span data-testid="wr-duel-progress">{analysis.totalPairs - analysis.undeterminedPairs} / {analysis.totalPairs} pairs</span>
              </div>
              <div className="h-1.5 rounded bg-muted overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(analysis.determinedPct * 100)}%` }} />
              </div>
            </div>
            {analysis.hasContradiction ? (
              <div className="text-center text-rose-400 text-sm" data-testid="wr-duel-contradiction">
                Your calls contain a contradiction — resolve it in Rank view before continuing.
              </div>
            ) : duel ? (
              <div className="space-y-3" data-testid="wr-duel-card">
                <div className="text-center text-xs text-muted-foreground">Which do you prefer?</div>
                <div className="flex items-stretch gap-3">
                  <Hinted id="wr-duel-pick-a" className="flex-1"><button onClick={() => answerDuel(duel[0], duel[1])} data-testid="wr-duel-pick-a"
                    className="flex-1 rounded-lg border border-border hover:border-primary hover:bg-primary/10 p-4 text-center transition-colors">
                    <div className="font-mono font-bold text-lg">{duel[0]}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{metaMap.get(duel[0])?.name ?? ""}</div>
                    <div className="text-[9px] text-muted-foreground mt-1">← currently #{order.indexOf(duel[0]) + 1}</div>
                  </button></Hinted>
                  <Hinted id="wr-duel-tie" className="self-center"><button onClick={() => answerTie(duel[0], duel[1])} data-testid="wr-duel-tie"
                    className="self-center rounded-md border border-violet-500/40 hover:bg-violet-500/15 text-violet-300 px-2 py-1 text-xs">≈ tie</button></Hinted>
                  <Hinted id="wr-duel-pick-b" className="flex-1"><button onClick={() => answerDuel(duel[1], duel[0])} data-testid="wr-duel-pick-b"
                    className="flex-1 rounded-lg border border-border hover:border-primary hover:bg-primary/10 p-4 text-center transition-colors">
                    <div className="font-mono font-bold text-lg">{duel[1]}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{metaMap.get(duel[1])?.name ?? ""}</div>
                    <div className="text-[9px] text-muted-foreground mt-1">currently #{order.indexOf(duel[1]) + 1} →</div>
                  </button></Hinted>
                </div>
                <div className="flex items-center justify-center gap-2 text-[11px]">
                  <Hinted id="wr-duel-skip"><Button size="sm" variant="ghost" className="h-7 gap-1" onClick={skipDuel} data-testid="wr-duel-skip"><SkipForward className="w-3 h-3" />Skip (S)</Button></Hinted>
                  <Hinted id="wr-duel-undo"><Button size="sm" variant="ghost" className="h-7 gap-1" onClick={undoDuel} disabled={!duelUndo.length} data-testid="wr-duel-undo"><Undo2 className="w-3 h-3" />Undo (U)</Button></Hinted>
                  {skipped.size > 0 && <Hinted id="wr-duel-reset-skips"><Button size="sm" variant="ghost" className="h-7" onClick={resetSkips} data-testid="wr-duel-reset-skips">reset {skipped.size} skip{skipped.size > 1 ? "s" : ""}</Button></Hinted>}
                </div>
                <div className="text-center text-[10px] text-muted-foreground">← prefer left · → prefer right · T tie · S skip · U undo · implied pairs skipped automatically</div>
              </div>
            ) : (
              <div className="text-center text-sm text-emerald-400" data-testid="wr-duel-complete">Every pair is determined by your calls. 🎉</div>
            )}
            <div className="text-center">
              <Hinted id="wr-duel-apply"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { snapToCalls(); setView("rank"); }}
                disabled={!canSnap} data-testid="wr-duel-apply">
                Apply calls to order →
              </Button></Hinted>
            </div>
          </div>
        </div>
      )}

      {/* ── Changes view (week-over-week) ──────────────────────────────────── */}
      {view === "changes" && (
        <div className="flex flex-1 min-h-0 overflow-auto p-4" data-testid="wr-changes-view">
          {!compareSnap ? (
            <div className="m-auto text-sm text-muted-foreground text-center">Save a snapshot, then pick one in the bar above to compare against.</div>
          ) : cmp && (
            <div className="w-full max-w-3xl mx-auto space-y-4">
              <div className="text-xs text-muted-foreground">Current order vs <b className="text-foreground">{compareSnap.name}</b> · {cmp.commonCount} names in common</div>
              <div className="grid grid-cols-4 gap-2 text-center">
                <StatCard label="Total places moved" value={String(cmp.churn)} testId="wr-churn" />
                <StatCard label="Rank corr. vs snapshot" value={cmp.spearman == null ? "—" : cmp.spearman.toFixed(2)} testId="wr-spearman" />
                <StatCard label="New names" value={String(cmp.entered.length)} testId="wr-entered-count" />
                <StatCard label="Dropped names" value={String(cmp.dropped.length)} testId="wr-dropped-count" />
              </div>
              <div className="border border-border rounded overflow-auto max-h-[70vh]" data-scroll-table="">
                <ColumnFilterBar cf={cfMovers} shown={filteredMovers.length} total={moverBase.length} className="px-2 py-1 border-b border-border bg-card/30" />
                <table className="w-full text-xs" data-testid="wr-movers">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[10px] text-muted-foreground">
                    <tr>
                      <th className="text-left p-1.5 align-bottom" data-testid="wr-mv-ticker"><SortHeader label="Ticker" columnKey="ticker" sort={moversSort} hint={WR_HINTS["wr-mv-ticker"]} hintId="wr-mv-ticker" filter={<ColumnFilterButton cf={cfMovers} columnKey="ticker" rows={moverBase} />} /></th>
                      <th className="text-left p-1.5 align-bottom" data-testid="wr-mv-name"><SortHeader label="Name" columnKey="name" sort={moversSort} hint={WR_HINTS["wr-mv-name"]} hintId="wr-mv-name" filter={<ColumnFilterButton cf={cfMovers} columnKey="name" rows={moverBase} />} /></th>
                      <th className="text-right p-1.5 align-bottom" data-testid="wr-mv-last"><SortHeader label="Prior rank" columnKey="from" sort={moversSort} align="right" hint={WR_HINTS["wr-mv-last"]} hintId="wr-mv-last" filter={<ColumnFilterButton cf={cfMovers} columnKey="from" rows={moverBase} />} /></th>
                      <th className="text-right p-1.5 align-bottom" data-testid="wr-mv-now"><SortHeader label="Rank now" columnKey="to" sort={moversSort} align="right" hint={WR_HINTS["wr-mv-now"]} hintId="wr-mv-now" filter={<ColumnFilterButton cf={cfMovers} columnKey="to" rows={moverBase} />} /></th>
                      <th className="text-right p-1.5 pr-3 align-bottom" data-testid="wr-mv-delta"><SortHeader label="Places moved" columnKey="delta" sort={moversSort} align="right" hint={WR_HINTS["wr-mv-delta"]} hintId="wr-mv-delta" filter={<ColumnFilterButton cf={cfMovers} columnKey="delta" rows={moverBase} />} /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMovers.map((m) => (
                      <tr key={m.ticker} className="border-t border-border/40" data-testid={`wr-mover-${m.ticker}`}>
                        <td className="p-1.5 font-mono font-semibold whitespace-nowrap">
                          {m.ticker}
                          <OpenInChartsButton ticker={m.ticker} source="Weekly Ranks" className="ml-1.5" testId={`wr-mover-open-charts-${m.ticker}`} />
                        </td>
                        <td className="p-1.5 text-muted-foreground truncate max-w-[240px]">{metaMap.get(m.ticker)?.name ?? ""}</td>
                        <td className="p-1.5 text-right font-mono text-muted-foreground">{m.from ?? "—"}</td>
                        <td className="p-1.5 text-right font-mono">{m.to ?? "—"}</td>
                        <td className={`p-1.5 pr-3 text-right font-mono ${m.dropped ? "text-amber-400" : m.delta == null ? "text-cyan-300" : m.delta > 0 ? "text-emerald-400" : m.delta < 0 ? "text-rose-400" : "text-muted-foreground"}`} data-testid={`wr-mover-delta-${m.ticker}`}>
                          {m.dropped ? "Dropped" : m.delta == null ? "New" : m.delta > 0 ? `+${m.delta}` : m.delta}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {cmp.dropped.length > 0 && (
                <div className="text-[11px] text-muted-foreground">Dropped since {compareSnap.name}: <span className="font-mono">{cmp.dropped.join(", ")}</span></div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── History view (snapshots, calls in force, pair lookup, call log) ── */}
      {view === "history" && (
        <HistoryView
          snapshots={snapshots}
          order={order}
          pins={pins}
          ties={ties}
          pinMeta={pinMeta}
          log={callLog}
          analysis={analysis}
          nameOf={nameOf}
          compareId={compareSnap?.id ?? ""}
          onCompare={setCompareId}
          onLoadOrder={loadSnapshotOrder}
          onDelete={deleteSnapshot}
          onRename={renameSnapshot}
          listName={activeList?.name ?? ""}
        />
      )}

      {/* ── Scorecard view (did the rankings and calls work?) ───────────────── */}
      {view === "scorecard" && (
        <ScorecardView
          snapshots={snapshots}
          order={order}
          pins={pins}
          pinMeta={pinMeta}
          log={callLog}
          nameOf={nameOf}
          settings={scSettings}
          setSettings={setScSettings}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, testId }: { label: string; value: string; testId: string }) {
  const testid = testId;
  return (
    <Hinted id={testid}>
      <div className="rounded border border-border bg-card/40 p-2">
        <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="text-lg font-mono font-bold" data-testid={testid}>{value}</div>
      </div>
    </Hinted>
  );
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h << 5) - h + s.charCodeAt(i); h |= 0; }
  return h;
}
