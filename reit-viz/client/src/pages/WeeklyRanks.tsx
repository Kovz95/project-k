// Weekly Ranks — manual, subjective conviction ranking. Order your book 1..N by
// drag, assert pairwise "A over B" calls, and the engine flags transitivity
// implications and contradictions live. Weekly snapshots with week-over-week Δ.
//
// What you rank is a BASKET (docs/weekly-ranks-rebuild-plan.md): the Long/Short Book,
// one of your saved baskets, or an auto basket. Its members are the ranked names; the
// ranking (order, calls, notes, log, snapshots, automatic history) is attached to it
// in lib/rankingsStore, shared by both data modes.
//
// The ranking is YOUR judgment; the app keeps it internally consistent. See
// docs/conviction-ranking-plan.md and lib/convictionGraph.ts (the pure engine).
import { formatMoment } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { getClassTaxonomy, visibleLevelsOf } from "@/lib/classTaxonomy";
import { createWallFromTickers } from "@/lib/walls";
import { LayoutGrid as WallIcon } from "lucide-react";
import { useState, useMemo, useEffect, useCallback, useRef, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { GripVertical, ChevronUp, ChevronDown, X, Flag, AlertTriangle, Check, Trophy, Download, Save, Swords, ListOrdered, TrendingUp, SkipForward, Undo2, LineChart, Layers, BookmarkPlus, Trash2 } from "lucide-react";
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
import { useBaskets, createSavedBasket, savedBasketsLoaded, savedBasketsSync } from "@/lib/useBaskets";
import { getAutoBaskets, isAutoBasketId, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import { dedupeUpperTickers } from "@/lib/basketUtils";
import { getBook, setBook, useBook, useBookHydrated, hydrateBook, bookToday } from "@/lib/bookStore";
import { BOOK_TAG_COLUMN_ID, filterValueOf, isSystemTagColumn, isTagKey, tagFilterKey, useTagColumns, useTagVersion } from "@/lib/tickerTags";
import { hydrateRankings, getRankingsBlob, setRankingsBlob, useRankingsBlob, useRankingsHydrated, resolveLegacyId } from "@/lib/rankingsStore";
import { basketKey, basketIdOfKey, isBookKey, BOOK_KEY_LABEL, emptyRanking, uniqueName, rankingHasContent, type Ranking } from "@/lib/rankingsModel";
import { recordPoint, thinHistory, mergeChartPoints, pointOnOrBefore, daysBefore, rankSeries } from "@/lib/rankTrends";
import { RankSourcePicker } from "@/pages/weeklyRanks/RankSourcePicker";
import { OverTimeView } from "@/pages/weeklyRanks/OverTimeView";
import { GroupsView } from "@/pages/weeklyRanks/GroupsView";
import { VsModelsView, VM_DEFAULTS, type VmSettings } from "@/pages/weeklyRanks/VsModelsView";
import type { RMName } from "@/lib/rankMatrixRun";
import { RankSpark } from "@/pages/weeklyRanks/rankCharts";
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { PagePresets } from "@/components/PagePresets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { analyzeConviction, compareRankings, pairKey, type ConvictionState } from "@/lib/convictionGraph";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useLiveCourses, liveCourseFor, type LiveCourse } from "@/lib/liveCourse";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, COURSE_FILTER_LABEL, REST_FILTER_LABEL, courseHint, restHint } from "@/components/CourseBadge";
import { DirectionBadge, DIRECTION_HEADER, directionFilterColumn, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";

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
import { StickyNote, History as HistoryIcon, Target, Bot } from "lucide-react";

type Snapshot = HistSnapshot;
type View = "rank" | "duel" | "changes" | "trend" | "groups" | "history" | "scorecard" | "models";
const VIEWS: readonly View[] = ["rank", "duel", "changes", "trend", "groups", "history", "scorecard", "models"];
const RM_LEVEL_KEYS = ["subindustry", "industry", "industryGroup", "subsector", "sector"];
const normalizeVm = (v: any): VmSettings => ({
  horizon: SC_HORIZONS.some((x) => x.v === v?.horizon) ? v.horizon : VM_DEFAULTS.horizon,
  bucket: SC_BUCKETS.some((x) => x.v === v?.bucket) ? v.bucket : VM_DEFAULTS.bucket,
  daily: Number.isInteger(v?.daily) && v.daily > 0 ? v.daily : 0,
});
const nowIso = () => new Date().toISOString();
/** A symbol typed or pasted into the add box (workbook, Global or any Yahoo symbol). */
const SYM_RE = /^[A-Z0-9^][A-Z0-9.\-=^:/]{0,24}$/;

// The six classification levels the app carries on every ticker, coarse→fine. The
// group-by list adds Country, Exchange and every tag column (incl. the Book) to these.
const GROUP_LEVELS: Array<{ value: string; label: string }> = [
  { value: "none", label: "No grouping" },
  { value: "economy", label: "Economy" },
  { value: "sector", label: "Sector" },
  { value: "subsector", label: "Subsector" },
  { value: "industryGroup", label: "Industry Group" },
  { value: "industry", label: "Industry" },
  { value: "subindustry", label: "Subindustry" },
];
const isGroupKey = (k: unknown): k is string =>
  typeof k === "string" && (GROUP_LEVELS.some((g) => g.value === k) || k === "country" || k === "exchange" || isTagKey(k));

/** "Auto Sub: Office" → "Subindustry: Office". */
const autoLabel = (name: string): string => {
  const i = name.indexOf(":");
  if (i < 0) return name;
  const pre = name.slice(0, i);
  return `${AUTO_BASKET_GROUP_LABELS[pre] ?? pre}: ${name.slice(i + 1).trim()}`;
};

/** A ranking key from a workspace / preset value (an old list id maps via the migration). */
function resolveKey(k: unknown): string | null {
  if (typeof k !== "string" || !k) return null;
  if (k.startsWith("basket:") || isBookKey(k)) return k;
  return resolveLegacyId(k);
}

export default function WeeklyRanks() {
  const tz = useTimeZone();
  const { universeTickers, allTickers } = useUniverse();
  // Every workbook symbol (unfiltered): the universe filter narrows these only.
  const workbookSet = useMemo(() => new Set(allTickers.map((t) => t.ticker.toUpperCase())), [allTickers]);
  const { baskets, updateBasket } = useBaskets();
  const tagColumns = useTagColumns();
  const tagVersion = useTagVersion();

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
  // Country / exchange come from the Global Universe records (the workbook has no geography).
  const geoMap = useMemo(() => {
    const m = new Map<string, { nation: string | null; exchange: string | null }>();
    for (const g of globalMetas as any[]) {
      const geo = { nation: g.nation ?? null, exchange: g.exchange ?? null };
      for (const k of [g.ticker, g.fdsTicker, scopeSymbolOf(g as ScopeRow)]) {
        const u = typeof k === "string" ? k.toUpperCase() : "";
        if (u && !m.has(u)) m.set(u, geo);
      }
    }
    return m;
  }, [globalMetas]);
  const groupOptions = useMemo(() => [
    ...visibleLevelsOf(GROUP_LEVELS, "value"),
    { value: "country", label: "Country" },
    { value: "exchange", label: "Exchange" },
    ...tagColumns.map((c) => ({ value: tagFilterKey(c.id), label: isSystemTagColumn(c.id) ? `${c.name} (Long / Short)` : `Tag: ${c.name}` })),
  ], [tagColumns]);
  const classOf = useCallback((t: string, level: string): string => {
    if (level === "none") return "";
    if (isTagKey(level)) {
      const row = metaMap.get(t) ?? { ticker: t };
      return filterValueOf(row, level) || (level === tagFilterKey(BOOK_TAG_COLUMN_ID) ? "Not in book" : "Untagged");
    }
    if (level === "country" || level === "exchange") {
      const g = geoMap.get(t.toUpperCase());
      return (level === "country" ? g?.nation : g?.exchange) || "— unknown —";
    }
    return metaMap.get(t)?.[level] || "— unclassified —";
    // tagVersion: tag edits change filterValueOf's answers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaMap, geoMap, tagVersion]);
  // Narrowest level: under Bloomberg BICS subsector only repeats the industry group.
  const sectorLabel = (t: string) => metaMap.get(t)?.subindustry || metaMap.get(t)?.sector || "";
  const nameOf = useCallback((t: string): string => metaMap.get(t)?.name ?? "", [metaMap]);
  // Vs models: a name as the Rank Matrix runner wants it (workbook flag + class levels).
  const rmNameOf = useCallback((t: string): RMName => {
    const m = metaMap.get(t);
    const levels = Object.fromEntries(RM_LEVEL_KEYS.map((k) => [k, String(m?.[k] ?? "")]));
    return { ticker: t, inWorkbook: workbookSet.has(t.toUpperCase()), group: levels.subindustry || levels.industry, levels };
  }, [metaMap, workbookSet]);

  // ── Working state (the active ranking's fields) ───────────────────────────
  const [order, setOrder] = useState<string[]>([]);
  const [pins, setPins] = useState<Array<[string, string]>>([]);
  const [ties, setTies] = useState<Array<[string, string]>>([]); // A ≈ B indifference (tiers)
  const [seedOpen, setSeedOpen] = useState(false);
  const [pinFrom, setPinFrom] = useState<string | null>(null); // "pin X over…" armed
  const [tieFrom, setTieFrom] = useState<string | null>(null); // "tie X with…" armed
  const [view, setView] = useState<View>("rank");
  const [groupBy, setGroupBy] = useState<string>("subindustry");
  const grpCollapse = useCollapsedGroups("reit-viz:weekly-ranks:collapsed-v1");
  const [skipped, setSkipped] = useState<Set<string>>(new Set()); // duel pairs passed on
  const [duelUndo, setDuelUndo] = useState<Array<{ kind: "pin" | "tie"; a: string; b: string }>>([]); // duel actions, for undo
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [compareId, setCompareId] = useState<string>("");
  const [snapName, setSnapName] = useState("");
  const [snapDate, setSnapDate] = useState(() => localDate()); // "" / today = dated today
  const [pinMeta, setPinMeta] = useState<Record<string, CallMeta>>({});
  const [tieMeta, setTieMeta] = useState<Record<string, CallMeta>>({});
  const [callLog, setCallLog] = useState<CallEvent[]>([]);
  const [note, setNote] = useState(""); // provenance note (a Pair Rank hand-off)
  const [noteEdit, setNoteEdit] = useState<string | null>(null); // "pin:A>B" / "tie:A≈B" being annotated
  const [noteDraft, setNoteDraft] = useState("");
  const [scSettings, setScSettings] = useState<ScSettings>(SC_DEFAULTS);
  const [vmSettings, setVmSettings] = useState<VmSettings>(VM_DEFAULTS);
  const [addSide, setAddSide] = useState<"long" | "short">("long"); // ranking the whole Book: which side an add joins
  const [addMsg, setAddMsg] = useState("");
  const [addText, setAddText] = useState("");

  // ── Rankings: one per source (lib/rankingsStore), shared by both data modes ──
  const rblob = useRankingsBlob();
  const rHydrated = useRankingsHydrated();
  const [activeKey, setActiveKey] = useState("");
  const activeKeyRef = useRef("");
  activeKeyRef.current = activeKey;
  const hydratedRef = useRef(false);
  // Workspace restore can land before the rankings hydrate; the requested source waits here.
  const pendingKeyRef = useRef<string | null>(null);
  /** Sources you acted on this session: their ranking is saved even if none existed. Just
   *  looking at a basket never creates a ranking for it. */
  const touchedRef = useRef<Set<string>>(new Set());
  const touch = useCallback(() => { if (activeKeyRef.current) touchedRef.current.add(activeKeyRef.current); }, []);

  useEffect(() => { void hydrateRankings(); void hydrateBook(); }, []);

  const [loadSeq, setLoadSeq] = useState(0);
  const loadRankingIntoWorking = useCallback((r: Ranking | undefined) => {
    const x = r ?? emptyRanking();
    setLoadSeq((n) => n + 1);
    setOrder(x.order);
    setPins(x.pins);
    setTies(x.ties);
    setSnapshots(x.snapshots);
    setCompareId(x.compareId);
    setPinMeta(x.pinMeta);
    setTieMeta(x.tieMeta);
    setCallLog(x.log);
    setNote(x.note ?? "");
    setPinFrom(null); setTieFrom(null); setSkipped(new Set()); setDuelUndo([]); setNoteEdit(null); setAddMsg("");
  }, []);

  const switchSource = useCallback((key: string) => {
    const b = getRankingsBlob();
    setActiveKey(key);
    loadRankingIntoWorking(b.rankings[key]);
    if (b.activeKey !== key) setRankingsBlob({ ...b, activeKey: key });
  }, [loadRankingIntoWorking]);

  // First load: the workspace's pick, else the last one shown, else the first ranking, else the Book.
  useEffect(() => {
    if (!rHydrated || hydratedRef.current) return;
    const b = getRankingsBlob();
    const pend = resolveKey(pendingKeyRef.current);
    pendingKeyRef.current = null;
    const first = Object.keys(b.rankings).find((k) => rankingHasContent(b.rankings[k]));
    const key = pend || b.activeKey || first || "book:all";
    setActiveKey(key);
    loadRankingIntoWorking(b.rankings[key]);
    hydratedRef.current = true;
  }, [rHydrated, loadRankingIntoWorking]);

  // ── The source: what is ranked, and whether its names can be edited here ──
  const lsBook = useBook();
  const bookHydrated = useBookHydrated();
  const basketId = basketIdOfKey(activeKey);
  const basket = basketId ? baskets.find((b) => b.id === basketId) : undefined;
  const autoReady = getAutoBaskets().length > 0;
  const stored = rblob.rankings[activeKey];
  type SourceKind = "book" | "saved" | "auto" | "detached" | "loading" | "none";
  const source = useMemo((): { kind: SourceKind; label: string; members: string[] | null; editable: boolean } => {
    if (isBookKey(activeKey)) {
      const longs = lsBook.longs.map((p) => p.t), shorts = lsBook.shorts.map((p) => p.t);
      const members = !bookHydrated ? null : activeKey === "book:long" ? longs : activeKey === "book:short" ? shorts : [...longs, ...shorts];
      return { kind: "book", label: BOOK_KEY_LABEL[activeKey], members, editable: true };
    }
    if (basketId) {
      if (basket) {
        const auto = isAutoBasketId(basket.id);
        return { kind: auto ? "auto" : "saved", label: auto ? autoLabel(basket.name) : basket.name, members: basket.tickers.map((t) => t.toUpperCase()), editable: !auto };
      }
      // Not there (yet): wait while baskets load; after that it's a ranking without a basket.
      const loading = isAutoBasketId(basketId) ? !autoReady : !savedBasketsLoaded();
      return { kind: loading ? "loading" : "detached", label: stored?.label || "Ranking", members: loading ? null : stored?.order ?? [], editable: false };
    }
    return { kind: "none", label: "", members: null, editable: false };
  }, [activeKey, lsBook, bookHydrated, basket, basketId, autoReady, stored?.label, stored?.order]);
  /** Rankings whose basket was deleted (listed apart in the picker). */
  const detachedKeys = useMemo(() => Object.keys(rblob.rankings).filter((k) => {
    const id = basketIdOfKey(k);
    if (!id || baskets.some((b) => b.id === id)) return false;
    return isAutoBasketId(id) ? autoReady : savedBasketsLoaded();
  }), [rblob, baskets, autoReady]);

  // Reconcile the order against the source's members: keep existing ranks, append
  // newcomers (a "to place" tail), drop names that left. Filters (universe, columns)
  // never change membership; they only hide rows. Nothing happens until the source has
  // loaded (members null), so a not-yet-loaded basket or Book can't wipe a ranking.
  // Latest calls + meta for effects/handlers that must not re-run on every edit.
  const callsRef = useRef({ pins, ties, pinMeta, tieMeta });
  callsRef.current = { pins, ties, pinMeta, tieMeta };
  useEffect(() => {
    if (!hydratedRef.current) return;
    const members = source.members;
    if (members == null) return;
    const uniq = [...new Set(members)];
    const memberSet = new Set(uniq);
    setOrder((prev) => {
      const kept = prev.filter((t) => memberSet.has(t));
      const keptSet = new Set(kept);
      const next = [...kept, ...uniq.filter((t) => !keptSet.has(t))];
      if (next.length === prev.length && next.every((t, i) => t === prev[i])) return prev;
      return next;
    });
    // Drop calls whose names left the source, and record why they went.
    const cur = callsRef.current;
    const goneP = cur.pins.filter(([a, b]) => !(memberSet.has(a) && memberSet.has(b)));
    const goneT = cur.ties.filter(([a, b]) => !(memberSet.has(a) && memberSet.has(b)));
    if (goneP.length || goneT.length) dropCalls(goneP, goneT, "book");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.members, loadSeq]);

  // Mirror the working state into the store (localStorage now, server debounced) and
  // record today's order in the automatic history. Only for a ranking that exists, one
  // you acted on, or one holding calls / snapshots.
  useEffect(() => {
    if (!hydratedRef.current || !activeKey || source.kind === "loading" || source.kind === "none") return;
    const b = getRankingsBlob();
    const prev = b.rankings[activeKey];
    if (!prev && !touchedRef.current.has(activeKey) && !pins.length && !ties.length && !snapshots.length && !callLog.length) return;
    const base = prev ?? emptyRanking(source.label);
    const today = localDate();
    const history = thinHistory(recordPoint(base.history, today, order), today);
    const next: Ranking = { ...base, label: source.label || base.label, order, pins, ties, pinMeta, tieMeta, log: callLog, snapshots, compareId, history };
    if (note) next.note = note; else delete next.note;
    const sig = (r: Ranking) => JSON.stringify({ ...r, updatedAt: undefined });
    if (prev && sig(prev) === sig(next)) return;
    setRankingsBlob({ ...b, rankings: { ...b.rankings, [activeKey]: { ...next, updatedAt: nowIso() } } });
  }, [order, pins, ties, pinMeta, tieMeta, callLog, snapshots, compareId, note, activeKey, source.kind, source.label]);

  // ── Pair Rank hand-off: a scanned order + calls arrives as a NEW saved basket with
  //    its ranking (never overwrites an existing one). Consumed once after hydration;
  //    the event covers the already-mounted case, the pending check the remount case.
  const importList = useCallback((imp: WeeklyRanksImport) => {
    const at = nowIso();
    const name = uniqueName(imp.name, new Set(savedBasketsSync().map((b) => b.name)));
    const nb = createSavedBasket(name, dedupeUpperTickers([...imp.legs, ...imp.order]));
    const key = basketKey(nb.id);
    const pinsIn = imp.pins.map(([a, b]) => [a, b] as [string, string]);
    const r: Ranking = {
      ...emptyRanking(name),
      order: imp.order.slice(),
      pins: pinsIn,
      // Imported calls are dated when they arrive and logged as imports (the
      // ranking's own note already says where they came from).
      pinMeta: Object.fromEntries(pinsIn.map(([a, b]) => [pinKey(a, b), { at }])),
      log: pinsIn.map(([a, b]) => ({ at, kind: "pin" as const, a, b, op: "add" as const, src: "import" as const })),
      ...(imp.note ? { note: imp.note } : {}),
      updatedAt: at,
    };
    const b = getRankingsBlob();
    setRankingsBlob({ ...b, activeKey: key, rankings: { ...b.rankings, [key]: r } });
    touchedRef.current.add(key);
    setActiveKey(key);
    loadRankingIntoWorking(r);
    setView("rank");
  }, [loadRankingIntoWorking]);
  useEffect(() => {
    // One ranking per import; the last one imported becomes the active one.
    const tryTake = () => { if (!hydratedRef.current) return; const imps = takeWeeklyRanksImport(); if (imps) for (const imp of imps) importList(imp); };
    const onEvt = () => tryTake();
    window.addEventListener(WEEKLY_RANKS_IMPORT_EVENT, onEvt);
    // Poll briefly until hydration lands (server pref load is async).
    const iv = window.setInterval(() => { if (hydratedRef.current) { tryTake(); window.clearInterval(iv); } }, 150);
    return () => { window.removeEventListener(WEEKLY_RANKS_IMPORT_EVENT, onEvt); window.clearInterval(iv); };
  }, [importList]);

  // ── Source actions ─────────────────────────────────────────────────────────
  const takenNames = () => new Set(savedBasketsSync().map((b) => b.name));
  /** Auto basket / ranking without a basket → a saved basket of the ranked names; the
   *  ranking moves with them. */
  const saveAsBasket = () => {
    if (!order.length) return;
    const name = uniqueName(source.label.replace(/^[^:]+:\s*/, "") || "Ranked names", takenNames());
    const nb = createSavedBasket(name, order.slice());
    const key = basketKey(nb.id);
    const b = getRankingsBlob();
    const cur: Ranking = { ...(b.rankings[activeKey] ?? emptyRanking()), label: name, order, pins, ties, pinMeta, tieMeta, log: callLog, snapshots, compareId, updatedAt: nowIso() };
    if (note) cur.note = note;
    const rankings = { ...b.rankings, [key]: cur };
    delete rankings[activeKey];
    setRankingsBlob({ ...b, activeKey: key, rankings });
    touchedRef.current.add(key);
    setActiveKey(key);
  };
  const deleteRanking = () => {
    if (!window.confirm(`Delete the ranking “${source.label}”? Its order, calls and snapshots go with it.`)) return;
    const b = getRankingsBlob();
    const rankings = { ...b.rankings };
    delete rankings[activeKey];
    touchedRef.current.delete(activeKey);
    const nextKey = Object.keys(rankings).find((k) => rankingHasContent(rankings[k])) || "book:all";
    setRankingsBlob({ ...b, rankings, activeKey: nextKey });
    setActiveKey(nextKey);
    loadRankingIntoWorking(rankings[nextKey]);
  };
  const newBasket = (name: string) => {
    const nb = createSavedBasket(uniqueName(name, takenNames()), []);
    touchedRef.current.add(basketKey(nb.id));
    switchSource(basketKey(nb.id));
  };
  const bookCounts = { all: lsBook.longs.length + lsBook.shorts.length, long: lsBook.longs.length, short: lsBook.shorts.length };
  const bookSide = useMemo(() => {
    const m = new Map<string, "L" | "S">();
    for (const p of lsBook.longs) m.set(p.t, "L");
    for (const p of lsBook.shorts) m.set(p.t, "S");
    return m;
  }, [lsBook]);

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

  // Every point the history charts draw: automatic points, saved snapshots, today's order.
  const today = localDate();
  const history = stored?.history;
  const chartPoints = useMemo(() => mergeChartPoints(history ?? [], snapshots, order, today), [history, snapshots, order, today]);
  /** The ranking as it stood a week ago (an automatic point or a snapshot), if recorded. */
  const weekAgo = useMemo(() => pointOnOrBefore(chartPoints.filter((p) => p.kind !== "live"), daysBefore(today, 7)), [chartPoints, today]);

  // Prior ranks from the chosen comparison snapshot; by default the ranking a week ago,
  // else the latest snapshot by date (a backdated save lands in date order, so it never
  // becomes "latest" by accident).
  const snapsByDate = useMemo(() => sortSnapshots(snapshots), [snapshots]);
  const compareSnap = useMemo((): Snapshot | null => {
    if (compareId) { const s = snapshots.find((x) => x.id === compareId); if (s) return s; }
    if (weekAgo) {
      if (weekAgo.kind === "snapshot") { const s = snapshots.find((x) => x.id === weekAgo.id); if (s) return s; }
      return { id: `auto:${weekAgo.date}`, name: weekAgo.date >= daysBefore(today, 13) ? `a week ago (${weekAgo.date})` : `your order on ${weekAgo.date}`, date: weekAgo.date, order: weekAgo.order, pins: [] };
    }
    return snapsByDate.length ? snapsByDate[snapsByDate.length - 1] : null;
  }, [compareId, snapshots, snapsByDate, weekAgo, today]);
  const compareIsSnapshot = !!compareSnap && snapshots.some((s) => s.id === compareSnap.id);
  // Trend column: each name's rank over the last 12 points.
  const trendPts = useMemo(() => chartPoints.slice(-12), [chartPoints]);
  const trendSeries = useMemo(() => rankSeries(trendPts, order, "rank"), [trendPts, order]);
  const trendN = useMemo(() => Math.max(1, ...trendPts.map((p) => p.order.length)), [trendPts]);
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
  // Chart says: each name's own-chart up/down (absolute; your order is relative) — lib/useAbsDirection.
  // "Against the chart" (docs/absolute-direction-plan.md §6): in your top fifth (or held long in the
  // Book) while its chart says Down, or in your bottom fifth (or short) while it says Up.
  const { get: dirOf } = useAbsDirection(order);
  const againstOf = useCallback((t: string): "long" | "short" | null => {
    const c = dirOf(t);
    const i = order.indexOf(t);
    if (!c || i < 0 || order.length < 5) return null;
    const side = activeKey === "book:all" ? bookSide.get(t) : undefined;
    const fifth = Math.ceil(order.length / 5);
    const high = side ? side === "L" : i < fifth;
    const low = side ? side === "S" : i >= order.length - fifth;
    return high && c.v === "down" ? "long" : low && c.v === "up" ? "short" : null;
  }, [dirOf, order, activeKey, bookSide]);
  const against = useMemo(() => {
    const longs: string[] = [], shorts: string[] = [];
    for (const t of order) { const a = againstOf(t); if (a === "long") longs.push(t); else if (a === "short") shorts.push(t); }
    return { longs, shorts };
  }, [order, againstOf]);
  const rankFilterCols = useMemo<FilterColumn<string>[]>(() => {
    const pos = new Map<string, number>();
    order.forEach((t, i) => pos.set(t, i + 1));
    return [
      { key: "course", type: "num", label: COURSE_FILTER_LABEL, get: (t) => courseShare(courseOf(t)?.c) },
      { key: "rest", type: "num", label: REST_FILTER_LABEL, get: (t) => courseOf(t)?.c.restMean ?? null },
      directionFilterColumn<string>((t) => dirOf(t)),
      { key: "against", type: "cat", label: "Against the chart", get: (t) => { const a = againstOf(t); return a === "long" ? "Ranked high, chart says Down" : a === "short" ? "Ranked low, chart says Up" : null; } },
      { key: "ticker", type: "text", label: "Ticker", get: (t) => t },
      { key: "name", type: "text", label: "Name", get: (t) => metaMap.get(t)?.name ?? "" },
      { key: "sector", type: "cat", label: getClassTaxonomy().label("subindustry"), get: (t) => sectorLabel(t) },
      { key: "lw", type: "num", label: "Prior rank", get: (t) => lastWeekRank.get(t) ?? null },
      { key: "delta", type: "num", label: "Places moved", get: (t) => movedBy.get(t) ?? null },
    ];
  }, [order, metaMap, lastWeekRank, courseOf, movedBy, dirOf, againstOf]);
  const cf = useColumnFilters(rankFilterCols, { persistKey: "weekly-ranks" });
  // The app-wide universe filter hides workbook names it leaves out (their ranks stay).
  // A name from outside the workbook (Global / any Yahoo symbol) isn't subject to it.
  const hiddenByUniverse = useMemo(() => (universeTickers ? order.filter((t) => workbookSet.has(t.toUpperCase()) && !universeTickers.has(t)) : []), [order, universeTickers, workbookSet]);
  const visibleOrder = useMemo(() => {
    if (!hiddenByUniverse.length) return order;
    const h = new Set(hiddenByUniverse);
    return order.filter((t) => !h.has(t));
  }, [order, hiddenByUniverse]);
  const filteredOrder = useMemo(() => cf.apply(visibleOrder), [cf.apply, visibleOrder]);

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

  // ── Workspace save/restore. The rankings themselves (order/calls/snapshots)
  // live in server prefs — only WHICH source is shown is captured here, plus the
  // view settings. A pending Pair Rank import wins over the saved source. ──
  const collapsedRef = useRef(grpCollapse.collapsed);
  collapsedRef.current = grpCollapse.collapsed;
  const serializeWeeklyRanks = useCallback(() => ({
    activeKey,
    view,
    groupBy,
    collapsedGroups: [...grpCollapse.collapsed],
    colFilters: cf.filters,
    moverColFilters: cfMovers.filters,
    moversSortKey: moversSort.sortKey,
    moversSortDir: moversSort.sortDir,
    scorecard: scSettings,
    vsModels: vmSettings,
  }), [activeKey, view, groupBy, grpCollapse.collapsed, cf.filters, cfMovers.filters, moversSort.sortKey, moversSort.sortDir, scSettings, vmSettings]);
  const { toggle: toggleGroupCollapse } = grpCollapse;
  const { setSort: setMoversSort } = moversSort;
  const restoreWeeklyRanks = useCallback((s: any) => {
    if (!s) return;
    // `activeId` = a workspace saved before the rebuild (an old list id).
    const want = s.activeKey ?? s.activeId;
    if (typeof want === "string" && want && !weeklyRanksImportPending()) {
      if (!hydratedRef.current) {
        pendingKeyRef.current = want;
      } else {
        const key = resolveKey(want);
        if (key && key !== activeKeyRef.current) switchSource(key);
      }
    }
    if (VIEWS.includes(s.view)) setView(s.view);
    if (isGroupKey(s.groupBy)) setGroupBy(s.groupBy);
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
    if (s.vsModels && typeof s.vsModels === "object") setVmSettings(normalizeVm(s.vsModels));
  }, [switchSource, toggleGroupCollapse, cf.setAll, cfMovers.setAll, setMoversSort]);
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
  }, [groupBy, order, filteredOrder, classOf]);
  // Groups view: the group-by level (No grouping → Subindustry).
  const groupsLevel = groupBy === "none" ? "subindustry" : groupBy;
  const groupsLevelLabel = groupOptions.find((g) => g.value === groupsLevel)?.label ?? groupsLevel;
  const groupsOf = useCallback((t: string) => classOf(t, groupsLevel), [classOf, groupsLevel]);

  // ── Actions ───────────────────────────────────────────────────────────────
  const move = (ticker: string, dir: -1 | 1) => {
    touch();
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
    touch();
    setOrder((prev) => {
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(from < targetIdx ? targetIdx - 1 : targetIdx, 0, moved);
      return next;
    });
  };

  /** Add names to the SOURCE: the saved basket, or the Long/Short Book (the side the
   *  source shows, or the Long/Short toggle when ranking the whole Book). Returns the
   *  names actually added. Auto baskets can't be edited ("Save as my basket" first). */
  const addNames = (raw: string[]): string[] => {
    const syms = [...new Set(raw.map((x) => x.trim().toUpperCase()).filter((x) => SYM_RE.test(x)))];
    if (!syms.length || !source.editable) return [];
    touch();
    if (source.kind === "saved" && basket) {
      const have = new Set(basket.tickers.map((t) => t.toUpperCase()));
      const add = syms.filter((x) => !have.has(x));
      if (add.length) updateBasket(basket.id, { tickers: [...basket.tickers, ...add] });
      return add;
    }
    if (source.kind === "book") {
      const cur = getBook();
      const side: "long" | "short" = activeKey === "book:long" ? "long" : activeKey === "book:short" ? "short" : addSide;
      const other = side === "long" ? cur.shorts : cur.longs;
      const mine = side === "long" ? cur.longs : cur.shorts;
      const inMine = new Set(mine.map((p) => p.t));
      const add = syms.filter((x) => !inMine.has(x));
      if (!add.length) return [];
      const moved = other.filter((p) => add.includes(p.t)).map((p) => p.t);
      if (moved.length && !window.confirm(`${moved.join(", ")} ${moved.length > 1 ? "are" : "is"} on the ${side === "long" ? "short" : "long"} side of your Book. Move ${moved.length > 1 ? "them" : "it"} to the ${side} side?`)) return [];
      const at = bookToday();
      const nextMine = [...mine, ...add.map((t) => ({ t, w: null, note: "", at }))];
      const nextOther = other.filter((p) => !add.includes(p.t));
      setBook(side === "long" ? { ...cur, longs: nextMine, shorts: nextOther } : { ...cur, longs: nextOther, shorts: nextMine });
      return add;
    }
    return [];
  };
  // `picked`: a symbol from the Global button (the Add button passes its click event).
  const addTicker = (picked?: unknown) => {
    const raw = typeof picked === "string" ? picked : addText;
    const parts = raw.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return;
    const bad = parts.filter((x) => !SYM_RE.test(x.trim().toUpperCase()));
    const added = addNames(parts);
    setAddMsg(bad.length ? `Not a symbol: ${bad.join(", ")}` : added.length ? "" : "Already in the list.");
    setAddText("");
  };
  const seedFromGroup = () => {
    const { symbols } = basketSymbolsOf(group.members);
    addNames(symbols);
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

  /** Remove a name from the SOURCE (the saved basket, or its side of the Book). */
  const removeTicker = (ticker: string) => {
    if (!source.editable) return;
    if (source.kind === "book") {
      const cur = getBook();
      const side = bookSide.get(ticker);
      if (!side) return;
      if (!window.confirm(`Remove ${ticker} from your Long/Short Book (${side === "L" ? "long" : "short"} side)? The Book's history log records it.`)) return;
      setBook(side === "L" ? { ...cur, longs: cur.longs.filter((p) => p.t !== ticker) } : { ...cur, shorts: cur.shorts.filter((p) => p.t !== ticker) });
    } else if (source.kind === "saved" && basket) {
      updateBasket(basket.id, { tickers: basket.tickers.filter((t) => t.toUpperCase() !== ticker) });
    } else return;
    touch();
    dropCalls(pins.filter(([a, b]) => a === ticker || b === ticker), ties.filter(([a, b]) => a === ticker || b === ticker), "book");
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
      : { text: pretty, title: `Made ${formatMoment(meta!.at, tz)}` };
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
    touch();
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
    touch();
    setSnapshots([...snapshots.filter((s) => s.id !== snap.id), snap]);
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
    touch();
    setOrder([...kept, ...order.filter((t) => !keptSet.has(t))]);
    setView("rank");
  };
  const deleteSnapshot = (id: string) => {
    setSnapshots(snapshots.filter((s) => s.id !== id));
    if (compareId === id) setCompareId("");
  };

  const exportCsv = () => {
    const lines = ["rank,ticker,name,last_week_rank,delta,course_window,course_side,course_against,course_finished,course_of,course_rest_pct,chart_says,against_chart"];
    filteredOrder.forEach((t) => {
      const i = order.indexOf(t);
      const lw = lastWeekRank.get(t);
      const delta = movedBy.get(t) ?? "";
      const lc = courseOf(t);
      const courseCsv = lc ? [`"${lc.label}"`, lc.bull ? "bull" : "bear", lc.c.against ? 1 : 0, lc.c.against ? lc.c.recovered : lc.c.held, lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack, lc.c.restMean == null ? "" : lc.c.restMean.toFixed(4)] : ["", "", "", "", "", ""];
      lines.push([i + 1, t, `"${(metaMap.get(t)?.name ?? t).replace(/"/g, '""')}"`, lw ?? "", delta, ...courseCsv, `"${directionCsv(dirOf(t))}"`, againstOf(t) ?? ""].join(","));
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
          {activeKey === "book:all" && bookSide.get(t) && (
            <span className={`ml-1 text-[9px] px-1 rounded ${bookSide.get(t) === "L" ? "text-emerald-800 dark:text-emerald-400 bg-emerald-500/10" : "text-rose-800 dark:text-rose-400 bg-rose-500/10"}`} data-testid={`wr-side-${t}`}>{bookSide.get(t) === "L" ? "Long" : "Short"}</span>
          )}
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
        <td className="text-right pr-2" data-testid={`wr-trend-${t}`}><RankSpark values={trendSeries[t] ?? []} n={trendN} /></td>
        {(() => {
          const lc = courseOf(t);
          return (<>
            <td className="text-right pr-2 whitespace-nowrap" data-testid={`wr-course-${t}`} title={lc ? `Live ${lc.bull ? "bullish" : "bearish"} window ${lc.label} (t ${lc.t.toFixed(2)})` : "No live seasonal window with a reading on the side your order implies"}>
              {lc ? <CourseBadge course={lc.c} bull={lc.bull} compact /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
            </td>
            <td className="text-right pr-2" data-testid={`wr-rest-${t}`}>{lc ? <CourseRest course={lc.c} bull={lc.bull} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
          </>);
        })()}
        {(() => {
          const ag = againstOf(t);
          return (
            <td className="text-left pr-2 whitespace-nowrap" data-testid={`wr-chart-cell-${t}`}>
              <DirectionBadge cell={dirOf(t)} testId={`wr-chart-says-${t}`} />
              {ag && <span className="ml-1 text-[9px] px-1 rounded border border-amber-500/50 text-amber-800 dark:text-amber-400" data-testid={`wr-against-${t}`} title={ag === "long" ? `You rank ${t} near the top${activeKey === "book:all" && bookSide.get(t) === "L" ? " (held long)" : ""}, but its own chart says Down.` : `You rank ${t} near the bottom${activeKey === "book:all" && bookSide.get(t) === "S" ? " (held short)" : ""}, but its own chart says Up.`}>vs chart</span>}
            </td>
          );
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
          {source.editable && <Hinted id="wr-remove"><button className="text-muted-foreground hover:text-destructive ml-1.5" onClick={() => removeTicker(t)} data-testid={`wr-remove-${t}`}><X className="w-3.5 h-3.5 inline" /></button></Hinted>}
        </td>
      </tr>
    );
  };

  return (
    <div className="flex flex-col h-full bg-background" data-testid="wr-root">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-card/50 flex-wrap flex-shrink-0">
        <span className="text-sm font-bold flex items-center gap-1.5"><Trophy className="w-4 h-4 text-primary" /> Weekly Ranks</span>
        {/* What is ranked: the Long/Short Book, a saved basket or an auto basket */}
        <div className="flex items-center gap-1">
          <span className="text-[11px] text-muted-foreground">Ranking</span>
          <RankSourcePicker
            activeKey={activeKey}
            activeLabel={source.label}
            activeCount={order.length}
            rankings={rblob.rankings}
            baskets={baskets}
            bookCounts={bookCounts}
            detachedKeys={detachedKeys}
            onPick={switchSource}
            onNewBasket={newBasket}
          />
          {source.kind === "auto" && (
            <Hinted id="wr-save-basket"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1" onClick={saveAsBasket} disabled={!order.length} data-testid="wr-save-basket">
              <BookmarkPlus className="w-3 h-3" />Save as my basket
            </Button></Hinted>
          )}
          {source.kind === "detached" && (<>
            <span className="text-[10.5px] text-amber-800 dark:text-amber-400" data-testid="wr-detached">its basket was deleted</span>
            <Hinted id="wr-recreate-basket"><Button size="sm" variant="outline" className="h-7 px-2 text-[11px] gap-1" onClick={saveAsBasket} disabled={!order.length} data-testid="wr-recreate-basket">
              <BookmarkPlus className="w-3 h-3" />Recreate basket
            </Button></Hinted>
          </>)}
          {stored && (
            <Hinted id="wr-delete-ranking"><Button size="sm" variant="outline" className="h-7 px-1.5 text-muted-foreground hover:text-destructive" onClick={deleteRanking} data-testid="wr-delete-ranking">
              <Trash2 className="w-3 h-3" />
            </Button></Hinted>
          )}
          {note && (
            <span className="text-[10px] text-muted-foreground truncate max-w-[220px] cursor-help" title={note} data-testid="wr-rank-note">{note.split("\n")[0]}</span>
          )}
        </div>
        {/* View toggle */}
        <div className="inline-flex rounded border border-border overflow-hidden h-7">
          {([["rank", "Rank", ListOrdered], ["duel", "Duel", Swords], ["changes", "Changes", TrendingUp], ["trend", "Over time", LineChart], ["groups", "Groups", Layers], ["history", "History", HistoryIcon], ["scorecard", "Scorecard", Target], ["models", "Vs models", Bot]] as const).map(([v, label, Icon]) => (
            <Hinted key={v} id={`wr-view-${v}`}><button onClick={() => setView(v)} data-testid={`wr-view-${v}`}
              className={`px-2 text-xs flex items-center gap-1 ${v !== "rank" ? "border-l border-border" : ""} ${view === v ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted text-muted-foreground"}`}>
              <Icon className="w-3 h-3" />{label}
            </button></Hinted>
          ))}
        </div>
        <HintExplainer id="wr-view" />
        {source.editable ? (
          <div className="flex items-center gap-1">
            {activeKey === "book:all" && (
              <div className="inline-flex rounded border border-border overflow-hidden h-7" data-testid="wr-add-side">
                {(["long", "short"] as const).map((s) => (
                  <Hinted key={s} id={`wr-add-side-${s}`}><button type="button" onClick={() => setAddSide(s)} data-testid={`wr-add-side-${s}`}
                    className={`px-1.5 text-[11px] ${s === "short" ? "border-l border-border" : ""} ${addSide === s ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>
                    {s === "long" ? "Long" : "Short"}
                  </button></Hinted>
                ))}
              </div>
            )}
            <Hinted id="wr-add-input"><Input value={addText} onChange={(e) => { setAddText(e.target.value); if (addMsg) setAddMsg(""); }}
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
                    Add {group.members.length.toLocaleString()} names to {source.kind === "book" ? "your Book" : "this basket"}
                  </Button>
                </Hinted>
              </PopoverContent>
            </Popover>
            {addMsg && <span className="text-[10.5px] text-amber-800 dark:text-amber-400" data-testid="wr-add-msg">{addMsg}</span>}
          </div>
        ) : source.kind === "auto" ? (
          <span className="text-[10.5px] text-muted-foreground" data-testid="wr-auto-note">Auto basket: its names follow the group. Save it as your basket to add or remove names.</span>
        ) : null}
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
        {hiddenByUniverse.length > 0 && (
          <Hinted id="wr-universe-hidden"><span className="text-[10.5px] text-muted-foreground" data-testid="wr-universe-hidden">{hiddenByUniverse.length} hidden by the universe filter</span></Hinted>
        )}
        <Hinted id="wr-snap-btn" className="ml-auto"><Button size="sm" variant="outline" className="h-7 px-2 text-xs ml-auto"
          onClick={snapToCalls} disabled={!canSnap}
          data-testid="wr-snap-btn">Snap to my calls</Button></Hinted>
        <Hinted id="wr-export"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={exportCsv} data-testid="wr-export"><Download className="w-3 h-3" />CSV</Button></Hinted>
        <Hinted id="wr-open-wall"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" disabled={order.length === 0} onClick={() => { createWallFromTickers(`Weekly Ranks · ${source.label || "ranking"}`, order); window.location.hash = "#/walls"; }} data-testid="wr-open-wall"><WallIcon className="w-3 h-3" />Wall</Button></Hinted>
        <PagePresets
          storageKey="reit-viz:weekly-ranks:presets"
          label="Presets"
          testIdPrefix="wr-presets"
          capture={() => ({ source: activeKey, view, groupBy, colFilters: cf.filters, changesColFilters: cfMovers.filters, scorecard: scSettings, vsModels: vmSettings })}
          apply={(c: any) => {
            if (c?.colFilters !== undefined) cf.setAll(c.colFilters);
            if (c?.changesColFilters !== undefined) cfMovers.setAll(c.changesColFilters);
            const key = resolveKey(c?.source);
            if (key && key !== activeKeyRef.current) switchSource(key);
            if (VIEWS.includes(c?.view)) setView(c.view);
            if (isGroupKey(c?.groupBy)) setGroupBy(c.groupBy);
            const sc = c?.scorecard;
            if (sc && typeof sc === "object") {
              setScSettings({
                horizon: SC_HORIZONS.some((x) => x.v === sc.horizon) ? sc.horizon : SC_DEFAULTS.horizon,
                bucket: SC_BUCKETS.some((x) => x.v === sc.bucket) ? sc.bucket : SC_DEFAULTS.bucket,
                scope: sc.scope === "live" ? "live" : "all",
              });
            }
            if (c?.vsModels && typeof c.vsModels === "object") setVmSettings(normalizeVm(c.vsModels));
            // A preset saved before the rebuild carries an order + calls: apply them to
            // the names in this ranking (membership comes from the basket, not the preset).
            if (!key && Array.isArray(c?.order)) {
              const have = new Set(order);
              const kept = c.order.filter((x: any) => typeof x === "string" && have.has(x));
              const keptSet = new Set(kept);
              setOrder([...kept, ...order.filter((t) => !keptSet.has(t))]);
              const ok = (p: any) => Array.isArray(p) && p.length === 2 && have.has(p[0]) && have.has(p[1]);
              if (Array.isArray(c?.pins)) { setPins(c.pins.filter(ok)); setPinMeta(c?.pinMeta && typeof c.pinMeta === "object" ? c.pinMeta : {}); }
              if (Array.isArray(c?.ties)) { setTies(c.ties.filter(ok)); setTieMeta(c?.tieMeta && typeof c.tieMeta === "object" ? c.tieMeta : {}); }
              touch();
            }
            setSkipped(new Set());
            setDuelUndo([]);
          }}
        />
      </div>

      {/* Snapshot bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border text-[11px] flex-wrap flex-shrink-0">
        <span className="text-muted-foreground">compare vs</span>
        <Hinted id="wr-snapshot-select"><select value={compareId} onChange={(e) => setCompareId(e.target.value)}
          className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[260px]" data-testid="wr-snapshot-select">
          <option value="">{weekAgo
            ? `${weekAgo.date >= daysBefore(today, 13) ? "a week ago" : "last recorded"} (${weekAgo.kind === "snapshot" ? weekAgo.label ?? weekAgo.date : weekAgo.date})`
            : `latest snapshot (${snapsByDate.length ? snapsByDate[snapsByDate.length - 1].name : "none"})`}</option>
          {snapsByDate.slice().reverse().map((s) => <option key={s.id} value={s.id}>{s.name}{s.name.includes(s.date) ? "" : ` · ${s.date}`}</option>)}
        </select></Hinted>
        {compareSnap && compareIsSnapshot && (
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
        <Hinted id="wr-groupby"><select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} data-testid="wr-groupby"
          className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[200px]">
          {groupOptions.map((g) => <option key={g.value} value={g.value}>{view === "groups" && g.value === "none" ? `${g.label} (Groups uses ${getClassTaxonomy().label("subindustry")})` : g.label}</option>)}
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
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground px-6 text-center" data-testid="wr-empty">
              {source.kind === "loading" || (!rHydrated)
                ? "Loading…"
                : source.kind === "book"
                  ? "Your Long/Short Book is empty. Add tickers above (they join the Book), or pick a basket to rank."
                  : source.kind === "saved"
                    ? "This basket is empty. Add tickers above, or pick another basket."
                    : "Pick what to rank: your Long/Short Book or a basket."}
            </div>
          ) : (
            <>
            {against.longs.length + against.shorts.length > 0 && (() => {
              const on = cf.isFiltered("against");
              const list = (xs: string[]) => `${xs.slice(0, 6).join(", ")}${xs.length > 6 ? ` +${xs.length - 6}` : ""}`;
              return (
                <div className="px-2 py-1 border-b border-border bg-amber-500/[0.06] text-[11px] flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="wr-against-bar">
                  <span className="font-semibold text-amber-800 dark:text-amber-400">{against.longs.length + against.shorts.length} against the chart</span>
                  {against.longs.length > 0 && <span data-testid="wr-against-longs">ranked high, chart says Down: <span className="font-mono">{list(against.longs)}</span></span>}
                  {against.shorts.length > 0 && <span data-testid="wr-against-shorts">ranked low, chart says Up: <span className="font-mono">{list(against.shorts)}</span></span>}
                  <Hinted id="wr-against-toggle"><button className="ml-auto underline text-muted-foreground hover:text-foreground" onClick={() => cf.setFilter("against", on ? undefined : ["Ranked high, chart says Down", "Ranked low, chart says Up"])} data-testid="wr-against-toggle">{on ? "Show all names" : "Show only these"}</button></Hinted>
                </div>
              );
            })()}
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
                  <th className="text-right py-1 pr-2 align-bottom" data-testid="wr-col-trend" data-col="trend"><Hinted id="wr-col-trend" span><span>Trend</span></Hinted></th>
                  <th className="text-right py-1 pr-2" data-testid="wr-col-course"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-colhead-course" hint={WR_COURSE_HINT} span><span className="whitespace-normal">{COURSE_HEADER}</span></Hinted><ColumnFilterButton cf={cf} columnKey="course" rows={order} /></span></th>
                  <th className="text-right py-1 pr-2" data-testid="wr-col-rest"><span className="inline-flex items-center gap-1 flex-row-reverse"><Hinted id="wr-colhead-rest" hint={restHint()} span><span className="whitespace-normal">{REST_HEADER}</span></Hinted><ColumnFilterButton cf={cf} columnKey="rest" rows={order} /></span></th>
                  <th className="text-left py-1 pr-2 align-bottom" data-testid="wr-col-chart" data-col="chart"><span className="inline-flex items-center gap-1"><Hinted id="wr-col-chart" span><span className="whitespace-normal">{DIRECTION_HEADER}</span></Hinted><ColumnFilterButton cf={cf} columnKey="chartSays" rows={order} /></span></th>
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
                        <td colSpan={13} className="px-2 py-1 text-[10px]">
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
            <div className="m-auto text-sm text-muted-foreground text-center max-w-md" data-testid="wr-changes-empty">Nothing to compare against yet. The page records your order each day it changes, so a week from now this compares against a week ago automatically. Saving a snapshot gives you a fixed point to compare with sooner.</div>
          ) : cmp && (
            <div className="w-full max-w-3xl mx-auto space-y-4">
              <div className="text-xs text-muted-foreground">Current order vs <b className="text-foreground">{compareSnap.name}</b> · {cmp.commonCount} names in common</div>
              <div className="grid grid-cols-4 gap-2 text-center">
                <StatCard label="Total places moved" value={String(cmp.churn)} testId="wr-churn" />
                <StatCard label={compareIsSnapshot ? "Rank corr. vs snapshot" : "Rank corr. vs then"} value={cmp.spearman == null ? "—" : cmp.spearman.toFixed(2)} testId="wr-spearman" />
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

      {/* ── Over time: every name's rank at every recorded point ─────────────── */}
      {view === "trend" && (
        <OverTimeView points={chartPoints} order={order} nameOf={nameOf} groupOptions={groupOptions} groupOf={classOf} />
      )}

      {/* ── Groups: is a classification group ranked above or below the rest? ── */}
      {view === "groups" && (
        <GroupsView
          order={order}
          pins={pins}
          points={chartPoints}
          groupOf={groupsOf}
          levelLabel={groupsLevelLabel}
          compare={compareSnap ? { label: compareSnap.name, order: compareSnap.order } : null}
        />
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
          listName={source.label}
        />
      )}

      {/* ── Vs models: your order next to the app's automated rankings ─────── */}
      {view === "models" && (
        <VsModelsView
          rankingKey={activeKey}
          order={order}
          points={chartPoints}
          today={today}
          nameOf={nameOf}
          rmNameOf={rmNameOf}
          settings={vmSettings}
          setSettings={setVmSettings}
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
