// Long/Short Book — your longs and shorts in one place, and what each name trades
// with: its most correlated names, the best hedge already in the book, pairs that
// double a bet, a lookup for any symbol, and the most correlated pairs in the pool.
// Saved snapshots and an automatic change log let you pull the book up on any date.
//
// Layout and history: docs/book-redesign-plan.md. Persistence: lib/bookStore.ts
// (ONE server pref blob `reit-viz:book` with the change log, plus
// `reit-viz:book:snapshots`; both shared by the two data modes). The store also
// publishes the built-in "Book" tag column, so every page can filter by the live book.
// History: lib/bookHistory.ts. Kernel: lib/bookCorr.ts (worker:
// workers/bookCorr.worker.ts); loading: lib/bookCorrLoad.ts. Group by (positions
// under classification headers): docs/universe-group-by-plan.md §15.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Briefcase, Camera, ChevronDown, ChevronRight, History, Loader2, MoreHorizontal, Play, RefreshCw, Search, Settings2, StickyNote, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import UnifiedTickerPicker from "@/components/UnifiedTickerPicker";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { BreadthLinkButton } from "@/stock-alerts/viz/breadth-link";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { BOOK_GROUP_BY_HINT } from "@/lib/hints/book"; // also registers the page's control hints
import { useUniverse } from "@/lib/universeContext";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { useGroupScope } from "@/lib/useGroupScope";
import { scopeSymbolOf } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { sinceForWindow } from "@/lib/yahooBars";
import { getDates } from "@/lib/dataService";
import {
  BOOK_TOPKS as TOPKS, BOOK_WINDOWS as WINDOWS, bookToday, deleteBookSnapshot, getBook, getBookServerRev, saveBookSnapshot,
  setBook, useBook, useBookServerRev, useBookSnapshots, whenBookHydrated,
  type BookBlob, type BookFreq as Freq, type BookPosition as Position, type BookSide as Side,
} from "@/lib/bookStore";
import { bookAsOf, bookChanges, type BookSnapshot } from "@/lib/bookHistory";
import { cutSeries, focusPairRho, isoToDay, dayToIso, positionReturn, vsOtherLegSince, type BookCorrResult, type Neighbor, type VsLeg } from "@/lib/bookCorr";
import { ensureSeries, runBookCorr, seriesFor, type LoadReport, type SeriesCache } from "@/lib/bookCorrLoad";
import { BookMatrixPanel } from "@/components/book/BookMatrix";
import { BookFind } from "@/components/book/BookFind";
import { RATIO_HISTORY_DAYS, type RatioLegInput } from "@/lib/bookRatios";
import { onDataCleared } from "@/lib/dataCaches";
import { READING_LABEL, readingOf } from "@/lib/dailyRank";
import { listsFor, sidesWith, type PlaceList } from "@/lib/dailyPlaces";
import { useDailyPlaces } from "@/lib/dailyRanksClient";
import { usePersistedState } from "@/lib/persistedState";
import { ReadingBadge } from "@/components/dailyRanks/parts";
import { useClassTaxonomy } from "@/lib/classLevels";
import { useClassGroupBy } from "@/lib/useClassGroupBy";
import { GroupByBar } from "@/components/GroupByBar";
import { useBasketMemberRows } from "@/lib/useBasketMemberRows";
import { basketGroupKey, memberValueGetter } from "@/lib/basketGroups";
import { allGroupKeys, buildClassGroups, flattenGroups, type DrawItem, type GroupNode, type GroupSum } from "@/lib/universeGroups";
import type { ClassTaxonomy } from "@/lib/classTaxonomy";

// ── Settings ────────────────────────────────────────────────────────────────

/** Past this many names the page waits for Run instead of recomputing on every change. */
const AUTO_MAX = 600;
/** The "most correlated pairs in scope" list is skipped past this many names (pairs grow with the square). */
const PAIRS_MAX = 800;
const SYM_RE = /^[A-Z0-9.^=*-]{1,20}$/;

type Viewing = { kind: "live" } | { kind: "snap"; id: string } | { kind: "date"; date: string };

// ── Formatting ──────────────────────────────────────────────────────────────

const fmtRho = (r: number) => (Number.isFinite(r) ? r.toFixed(2).replace(/^(-?)0\./, "$1.") : "—");
const fmtPct = (x: number, dp = 1) => (Number.isFinite(x) ? `${x > 0 ? "+" : ""}${(x * 100).toFixed(dp)}%` : "—");
const rhoClass = (r: number) =>
  !Number.isFinite(r) ? "text-muted-foreground"
    : r >= 0.8 ? "text-emerald-400 font-bold"
      : r >= 0.6 ? "text-emerald-400"
        : r >= 0.3 ? "text-foreground"
          : r > -0.3 ? "text-muted-foreground" : "text-rose-400";
const pnlClass = (x: number) => (!Number.isFinite(x) ? "text-muted-foreground" : x > 0 ? "text-emerald-400" : x < 0 ? "text-rose-400" : "");
const SIDE_LABEL: Record<Side, string> = { long: "Long", short: "Short" };
const sideBadge = (s: Side) => (s === "long" ? "text-emerald-400 border-emerald-400/50" : "text-rose-400 border-rose-400/50");
const windowLabel = (w: number) => (w === 252 ? "1y" : w === 504 ? "2y" : `${w}d`);
const shortDate = (iso: string) => (iso ? iso.slice(5) : "");

function SideTag({ side }: { side: Side }) {
  return <span className={`ml-1 px-1 rounded border text-[9px] font-semibold leading-none py-[1px] ${sideBadge(side)}`}>{side === "long" ? "L" : "S"}</span>;
}

interface Perf {
  /** Live: added → last close. As of: added → the as-of close. */
  ret: number;
  /** Live: the last bar's move. As of: the as-of close → the latest close. */
  ret2: number;
  entryDay: number;
  lastDay: number;
  sinceFrom: number;
  sinceTo: number;
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function Book() {
  const { allTickers, universeTickers, isFiltered, filteredTickersList } = useUniverse();
  const workbookSet = useMemo(() => new Set(allTickers.map((t) => t.ticker.toUpperCase())), [allTickers]);
  const { metas: globalMetas } = useGlobalUniverse();
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of globalMetas as ScopeRow[]) {
      const s = scopeSymbolOf(g);
      if (s && g.name) m.set(s, String(g.name));
    }
    for (const t of allTickers) if (t.name) m.set(t.ticker.toUpperCase(), t.name);
    return m;
  }, [globalMetas, allTickers]);

  // ── Live book (lib/bookStore: localStorage boot copy, then the server wins) ──
  const boot = useMemo(getBook, []);
  const [longs, setLongs] = useState<Position[]>(boot.longs);
  const [shorts, setShorts] = useState<Position[]>(boot.shorts);
  const [windowDays, setWindowDays] = useState<number>(boot.window);
  const [freq, setFreq] = useState<Freq>(boot.freq);
  const [topK, setTopK] = useState<number>(boot.topK);
  const [hideBook, setHideBook] = useState<boolean>(boot.hideBook);
  const [hydrated, setHydrated] = useState(false);

  const wbRows = useMemo(
    () => ((isFiltered && universeTickers ? filteredTickersList : allTickers) as unknown as ScopeRow[]),
    [isFiltered, universeTickers, filteredTickersList, allTickers],
  );
  const scope = useGroupScope(wbRows, "book-scope");
  const scopeHydrate = scope.hydrate;

  const applyBlob = useCallback((b: BookBlob) => {
    setLongs(b.longs);
    setShorts(b.shorts);
    setWindowDays(b.window);
    setFreq(b.freq);
    setTopK(b.topK);
    setHideBook(b.hideBook);
    if (b.scope) scopeHydrate(b.scope);
  }, [scopeHydrate]);

  const seenRev = useRef(-1);
  useEffect(() => {
    if (boot.scope) scopeHydrate(boot.scope);
    let cancelled = false;
    void whenBookHydrated().then(() => {
      if (cancelled) return;
      seenRev.current = getBookServerRev();
      applyBlob(getBook());
      setHydrated(true);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The book changed on the server (another computer, read when this window regains focus).
  const serverRev = useBookServerRev();
  useEffect(() => {
    if (!hydrated || serverRev === seenRev.current) return;
    seenRev.current = serverRev;
    applyBlob(getBook());
  }, [hydrated, serverRev, applyBlob]);

  const scopeSer = scope.serialize();
  const blobJson = JSON.stringify({ v: 1, longs, shorts, window: windowDays, freq, topK, hideBook, scope: scopeSer } satisfies BookBlob);
  useEffect(() => {
    // Gate on hydration: a stale boot copy must never overwrite a newer server value.
    if (!hydrated) return;
    setBook(JSON.parse(blobJson));
  }, [hydrated, blobJson]);

  // ── Live edits ──
  const setSide = (side: Side) => (side === "long" ? setLongs : setShorts);
  const [addNote, setAddNote] = useState<Record<Side, string>>({ long: "", short: "" });

  /** Add symbols to a side; a name on the other side moves over (keeping its date, size and note). */
  const addTo = useCallback((side: Side, raw: string) => {
    const syms = raw.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    const bad = syms.filter((s) => !SYM_RE.test(s));
    const good = syms.filter((s) => SYM_RE.test(s));
    if (!good.length) {
      setAddNote((n) => ({ ...n, [side]: bad.length ? `Not a symbol: ${bad.join(", ")}` : "" }));
      return;
    }
    const other: Side = side === "long" ? "short" : "long";
    const otherList = side === "long" ? shorts : longs;
    const moved = otherList.filter((p) => good.includes(p.t));
    if (moved.length) setSide(other)((list) => list.filter((p) => !good.includes(p.t)));
    setSide(side)((list) => {
      const have = new Set(list.map((p) => p.t));
      const add: Position[] = [];
      for (const s of good) {
        if (have.has(s)) continue;
        have.add(s);
        add.push(moved.find((p) => p.t === s) ?? { t: s, w: null, note: "", at: bookToday() });
      }
      return [...list, ...add];
    });
    const msg = [
      moved.length ? `Moved from ${SIDE_LABEL[other].toLowerCase()}s: ${moved.map((p) => p.t).join(", ")}` : "",
      bad.length ? `Not a symbol: ${bad.join(", ")}` : "",
    ].filter(Boolean).join(" · ");
    setAddNote((n) => ({ ...n, [side]: msg }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [longs, shorts]);

  const removeFrom = (side: Side, t: string) => setSide(side)((list) => list.filter((p) => p.t !== t));
  const flip = (side: Side, t: string) => {
    const p = (side === "long" ? longs : shorts).find((x) => x.t === t);
    if (!p) return;
    removeFrom(side, t);
    setSide(side === "long" ? "short" : "long")((list) => [...list.filter((x) => x.t !== t), p]);
  };
  const patch = (side: Side, t: string, change: Partial<Position>) =>
    setSide(side)((list) => list.map((p) => (p.t === t ? { ...p, ...change } : p)));

  // ── What's on screen: the live book, a snapshot, or the book on a date ──
  const snapshots = useBookSnapshots();
  const storeBook = useBook(); // re-derives a date view when the log changes
  const [viewing, setViewing] = useState<Viewing>({ kind: "live" });
  const view = useMemo(() => {
    if (viewing.kind === "snap") {
      const s = snapshots.find((x) => x.id === viewing.id);
      if (s) return { longs: s.longs, shorts: s.shorts, asOf: s.date, snap: s as BookSnapshot | null, basis: "snapshot" as const, changes: 0, earliest: "" };
    }
    if (viewing.kind === "date") {
      const log = storeBook.log?.length ? storeBook.log : [];
      const live = { longs: storeBook.longs, shorts: storeBook.shorts };
      // With no log yet, the current book stands in (each name from its added date).
      const seeded = log.length ? log : live.longs.concat(live.shorts).map((p) => ({
        d: p.at && p.at <= bookToday() ? p.at : bookToday(), ts: 0, op: "set" as const, t: p.t,
        side: (live.longs.includes(p) ? "long" : "short") as Side, w: p.w, note: p.note, at: p.at,
      }));
      const b = bookAsOf(viewing.date, snapshots, seeded);
      return { longs: b.longs, shorts: b.shorts, asOf: viewing.date, snap: b.snapshot, basis: b.basis, changes: b.changes, earliest: b.earliest };
    }
    return { longs, shorts, asOf: "", snap: null, basis: "live" as const, changes: 0, earliest: "" };
  }, [viewing, snapshots, storeBook, longs, shorts]);
  const readOnly = viewing.kind !== "live";
  const vLongs = view.longs as Position[];
  const vShorts = view.shorts as Position[];
  const asOf = view.asOf;
  const asOfDay = asOf ? isoToDay(asOf) : NaN;
  // A snapshot that's been deleted falls back to the live book.
  useEffect(() => {
    if (viewing.kind === "snap" && !snapshots.some((s) => s.id === viewing.id)) setViewing({ kind: "live" });
  }, [viewing, snapshots]);

  const sideOf = useMemo(() => {
    const m = new Map<string, Side>();
    for (const p of vLongs) m.set(p.t, "long");
    for (const p of vShorts) m.set(p.t, "short");
    return m;
  }, [vLongs, vShorts]);

  // ── What to correlate ──
  const bookSyms = useMemo(() => [...vLongs.map((p) => p.t), ...vShorts.map((p) => p.t)], [vLongs, vShorts]);

  // Group by (docs/universe-group-by-plan.md §15): each side's positions under
  // classification headers. One setting for both sides; folds per side.
  const tax = useClassTaxonomy();
  const classGroup = useClassGroupBy("book", tax, { workspace: true });
  const classRows = useBasketMemberRows();
  const classGet = useMemo(() => memberValueGetter(classRows), [classRows]);
  const { groupLevels } = classGroup;
  const sideGroupKeys = useMemo(() => {
    const of = (side: Side, ps: Position[]) =>
      groupLevels.length === 0 ? [] : allGroupKeys(buildClassGroups(ps, groupLevels, { get: (p, lv) => classGet(p.t, lv) })).map((k) => basketGroupKey(side, k));
    return { long: of("long", vLongs), short: of("short", vShorts) };
  }, [groupLevels, classGet, vLongs, vShorts]);
  const bookGrouping = useMemo<BookGrouping>(
    () => ({ levels: groupLevels, groups: classGroup.groups, tax, get: classGet }),
    [groupLevels, classGroup.groups, tax, classGet],
  );
  // Daily Ranks: the newest place each position has on one of your saved lists (live book only).
  const places = useDailyPlaces();
  const [dailyWant, setDailyWant] = usePersistedState<number>("reit-viz:book:daily-list", 0);
  const dailyLists = useMemo(() => (readOnly ? [] : listsFor(places.data?.lists ?? [], bookSyms, "book:all", dailyWant)), [readOnly, places.data, bookSyms, dailyWant]);
  const daily = dailyLists[0] ?? null;
  const [lookup, setLookup] = useState("");
  const candidates = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const r of scope.members) {
      const s = scopeSymbolOf(r);
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    }
    for (const s of bookSyms) if (!seen.has(s)) { seen.add(s); out.push(s); }
    return out;
  }, [scope.members, bookSyms]);
  const scopeCount = scope.members.length;
  const focus = useMemo(() => {
    const f = [...bookSyms];
    if (lookup && !f.includes(lookup)) f.push(lookup);
    return f;
  }, [bookSyms, lookup]);
  const windowBars = freq === "weekly" ? Math.max(8, Math.round(windowDays / 5)) : windowDays;
  const kernelK = Math.min(60, Math.max(10, topK) + bookSyms.length);
  const earliestAt = useMemo(() => [...vLongs, ...vShorts].reduce((m, p) => (p.at && p.at < m ? p.at : m), "9999-12-31"), [vLongs, vShorts]);
  // Once the Find tab has been opened, the pool loads the history its ratio charts judge (lib/bookRatios), not only
  // the correlation window: one loader, so a shorter load never replaces a longer one in the cache.
  const [findOn, setFindOn] = useState(false);
  const runKey = useMemo(
    () => JSON.stringify([focus, candidates, windowBars, freq, kernelK, earliestAt, asOf, findOn]),
    [focus, candidates, windowBars, freq, kernelK, earliestAt, asOf, findOn],
  );

  const cacheRef = useRef<SeriesCache>(new Map());
  useEffect(() => onDataCleared(() => cacheRef.current.clear()), []);
  const [result, setResult] = useState<BookCorrResult | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [report, setReport] = useState<LoadReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async (key: string) => {
    const id = ++runId.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError(null);
    try {
      const [focusL, candL, bars, fq, k, earliest, asOfKey, find] = JSON.parse(key) as [string[], string[], number, Freq, number, string, string, boolean];
      if (!focusL.length) { setResult(null); setResultKey(key); return; }
      const days = fq === "weekly" ? bars * 5 : bars;
      // The window ends where most names' data ends (lib/bookCorr), or on the as-of date:
      // start the loads early enough to cover a window ending there.
      const axis = await getDates().catch(() => [] as string[]);
      const wbEnd = axis.length ? Date.parse(`${axis[axis.length - 1]}T00:00:00Z`) : NaN;
      const liveEnd = Number.isFinite(wbEnd) ? Math.min(Date.now(), wbEnd) : Date.now();
      const end = asOfKey ? Math.min(Date.parse(`${asOfKey}T00:00:00Z`), Date.now()) : liveEnd;
      const candSince = sinceForWindow(days, 0, end);
      const addedSince = earliest < "9999" ? dayToIso(isoToDay(earliest) - 14) : candSince;
      // Book names also load the history the Matrix's ratio charts judge (lib/bookRatios).
      const ratioSince = sinceForWindow(RATIO_HISTORY_DAYS, 0, end);
      const focusSince = [addedSince, candSince, ratioSince].sort()[0];
      const poolSince = find ? [candSince, ratioSince].sort()[0] : candSince;
      const focusSet = new Set(focusL);
      const reqs = [
        ...focusL.map((sym) => ({ sym, workbook: workbookSet.has(sym), since: focusSince })),
        ...candL.filter((s) => !focusSet.has(s)).map((sym) => ({ sym, workbook: workbookSet.has(sym), since: poolSince })),
      ];
      setProgress({ done: 0, total: reqs.length, phase: "Loading prices" });
      const rep = await ensureSeries(reqs, cacheRef.current, {
        signal: ctrl.signal,
        onProgress: (done, total) => { if (id === runId.current) setProgress({ done, total, phase: "Loading prices" }); },
      });
      if (id !== runId.current || ctrl.signal.aborted) return;
      setProgress({ done: 0, total: 0, phase: "Correlating" });
      const r = await runBookCorr({
        series: seriesFor([...focusL, ...candL], cacheRef.current, asOfKey ? isoToDay(asOfKey) : undefined),
        focus: focusL,
        candidates: candL,
        window: bars,
        freq: fq,
        topK: k,
        pairsMaxNames: PAIRS_MAX,
        pairsTop: 10,
      });
      if (id !== runId.current) return;
      setReport(rep);
      setResult(r);
      setResultKey(key);
    } catch (e: any) {
      if (id === runId.current && e?.name !== "AbortError") setError(e?.message ?? String(e));
    } finally {
      if (id === runId.current) { setRunning(false); setProgress(null); }
    }
  }, [workbookSet]);

  const bigScope = candidates.length > AUTO_MAX;
  const stale = resultKey !== runKey;
  useEffect(() => {
    if (!hydrated || !allTickers.length || bigScope || !stale) return;
    const t = setTimeout(() => void run(runKey), 350);
    return () => clearTimeout(t);
  }, [hydrated, allTickers.length, bigScope, stale, runKey, run]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const refresh = () => {
    cacheRef.current.clear();
    void run(runKey);
  };

  // ── Derived views ──
  const perf = useMemo(() => {
    const m = new Map<string, Perf>();
    for (const p of [...vLongs, ...vShorts]) {
      const c = cacheRef.current.get(p.t);
      if (!c) continue;
      const full = { days: c.days, values: c.closes };
      if (!asOf) {
        const r = positionReturn(full, isoToDay(p.at));
        if (r) m.set(p.t, { ret: r.ret, ret2: r.ret1d, entryDay: r.entryDay, lastDay: r.lastDay, sinceFrom: NaN, sinceTo: NaN });
      } else {
        const toAsOf = positionReturn(cutSeries(full, asOfDay), isoToDay(p.at));
        const since = positionReturn(full, asOfDay);
        m.set(p.t, {
          ret: toAsOf?.ret ?? NaN, ret2: since?.ret ?? NaN,
          entryDay: toAsOf?.entryDay ?? NaN, lastDay: toAsOf?.lastDay ?? NaN,
          sinceFrom: since?.entryDay ?? NaN, sinceTo: since?.lastDay ?? NaN,
        });
      }
    }
    return m;
    // result: the cache fills during a run, which ends by setting a result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vLongs, vShorts, result, asOf, asOfDay]);

  // Each position against the other leg since it was added (plan §4's live record): to the as-of date in a past view.
  const vsLeg = useMemo(() => {
    const m = new Map<string, VsLeg>();
    const end = asOf ? asOfDay : undefined;
    const seriesOf = (t: string) => {
      const c = cacheRef.current.get(t);
      return c ? cutSeries({ days: c.days, values: c.closes }, end) : null;
    };
    const sides: [Position[], Position[]][] = [[vLongs, vShorts], [vShorts, vLongs]];
    for (const [list, other] of sides) {
      const others = other.map((p) => seriesOf(p.t)).filter((x): x is NonNullable<typeof x> => !!x);
      for (const p of list) {
        const self = seriesOf(p.t);
        const r = self && others.length ? vsOtherLegSince(self, others, isoToDay(p.at)) : null;
        if (r) m.set(p.t, r);
      }
    }
    return m;
    // result: the cache fills during a run, which ends by setting a result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vLongs, vShorts, result, asOf, asOfDay]);

  // The Matrix's ratio charts: each book name's price closes, as loaded.
  const ratioLegs = useMemo<RatioLegInput[]>(() => {
    const out: RatioLegInput[] = [];
    for (const p of [...vLongs, ...vShorts]) {
      const c = cacheRef.current.get(p.t);
      if (c) out.push({ label: p.t, days: c.days, closes: c.closes });
    }
    return out;
    // result: the cache fills during a run, which ends by setting a result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vLongs, vShorts, result]);

  // The Find tab's charts: any pool name's price closes, as loaded.
  const findLegsOf = useCallback((syms: string[]): RatioLegInput[] => {
    const out: RatioLegInput[] = [];
    for (const t of syms) {
      const c = cacheRef.current.get(t);
      if (c) out.push({ label: t, days: c.days, closes: c.closes });
    }
    return out;
    // result: the cache fills during a run, which ends by setting a result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  const subLevel = tax.keys[tax.keys.length - 1] ?? "";
  const subOf = useCallback((t: string) => (subLevel ? classGet(t, subLevel) || null : null), [classGet, subLevel]);

  const neighborsOf = useCallback((sym: string, k: number): Neighbor[] => {
    const list = result?.neighbors[sym] ?? [];
    return (hideBook ? list.filter((n) => !sideOf.has(n.label)) : list).slice(0, k);
  }, [result, hideBook, sideOf]);

  /** For a long: the short it moves most with (and vice versa). */
  const bestOtherSide = useCallback((side: Side, sym: string): { label: string; rho: number; n: number } | null => {
    if (!result) return null;
    let best: { label: string; rho: number; n: number } | null = null;
    for (const p of side === "long" ? vShorts : vLongs) {
      const { rho, n } = focusPairRho(result, sym, p.t);
      if (Number.isFinite(rho) && (!best || rho > best.rho)) best = { label: p.t, rho, n };
    }
    return best;
  }, [result, vLongs, vShorts]);

  const bookPairs = useMemo(() => {
    if (!result) return [];
    const all = [...vLongs.map((p) => ({ t: p.t, s: "long" as Side })), ...vShorts.map((p) => ({ t: p.t, s: "short" as Side }))];
    const out: PairRow[] = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      // Long first in a hedge pair.
      const [x, y] = all[i].s === "short" && all[j].s === "long" ? [all[j], all[i]] : [all[i], all[j]];
      const { rho, n } = focusPairRho(result, x.t, y.t);
      if (!Number.isFinite(rho)) continue;
      const kind: PairRow["kind"] = x.s !== y.s ? "hedge" : x.s === "long" ? "long2" : "short2";
      out.push({ key: `${x.t}-${y.t}`, a: x.t, b: y.t, sa: x.s, sb: y.s, kind, rho, n });
    }
    return out;
  }, [result, vLongs, vShorts]);

  const avgRho = useMemo(() => {
    let hs = 0, hc = 0, ss = 0, sc = 0;
    for (const p of bookPairs) {
      if (p.kind === "hedge") { hs += p.rho; hc++; } else { ss += p.rho; sc++; }
    }
    return { hedge: hc ? hs / hc : NaN, same: sc ? ss / sc : NaN };
  }, [bookPairs]);

  const gross = (list: Position[]) => list.reduce((s, p) => s + (p.w ?? 0), 0);
  const anyWeights = [...vLongs, ...vShorts].some((p) => p.w != null);
  const gL = gross(vLongs), gS = gross(vShorts);
  /** Book P&L: on capital when sizes are set (Σ size × signed return), else the average signed return.
   *  As of a date: since that date. */
  const bookPnl = useMemo(() => {
    const rows = [...vLongs.map((p) => ({ p, sign: 1 })), ...vShorts.map((p) => ({ p, sign: -1 }))];
    let s = 0, c = 0;
    for (const { p, sign } of rows) {
      const pf = perf.get(p.t);
      const r = pf ? (asOf ? pf.ret2 : pf.ret) : NaN;
      if (!Number.isFinite(r)) continue;
      if (anyWeights) { if (p.w != null) { s += (p.w / 100) * sign * r; c++; } } else { s += sign * r; c++; }
    }
    return c ? (anyWeights ? s : s / c) : NaN;
  }, [vLongs, vShorts, perf, asOf, anyWeights]);

  const scopeLabel = scope.source === "global"
    ? (scope.isBlank ? "a Global group (none picked)" : `a Global group (${scopeCount.toLocaleString()} names)`)
    : `REIT workbook (${scopeCount.toLocaleString()} names)`;

  const actions = {
    add: (side: Side, sym: string) => { if (!readOnly) addTo(side, sym); },
    lookup: (sym: string) => { setLookup(sym); setTab("lookup"); },
  };

  // ── Snapshots ──
  const changesVsLive = useMemo(() => (readOnly ? bookChanges({ longs: vLongs, shorts: vShorts }, { longs, shorts }) : null), [readOnly, vLongs, vShorts, longs, shorts]);
  const restore = () => {
    if (!readOnly) return;
    const label = viewing.kind === "snap" ? `the ${asOf} snapshot` : `the book as of ${asOf}`;
    if (!window.confirm(`Replace your current book with ${label}?\n\nYour current book is saved as a snapshot first, so you can undo this.`)) return;
    saveBookSnapshot({ date: bookToday(), note: `Before restoring ${asOf}`, from: getBook() });
    setLongs(vLongs.map((p) => ({ ...p })));
    setShorts(vShorts.map((p) => ({ ...p })));
    setViewing({ kind: "live" });
  };

  // ── Note editor (one dialog for every row) ──
  const [noteFor, setNoteFor] = useState<{ side: Side; t: string } | null>(null);
  const [noteText, setNoteText] = useState("");
  const openNote = (side: Side, t: string) => {
    const p = (side === "long" ? longs : shorts).find((x) => x.t === t);
    setNoteText(p?.note ?? "");
    setNoteFor({ side, t });
  };

  const [tab, setTab] = useState<"lookup" | "pairs" | "matrix" | "top" | "find">("lookup");
  useEffect(() => { if (tab === "find") setFindOn(true); }, [tab]);
  const [compareOpen, setCompareOpen] = useState(false);

  return (
    <div className="h-full overflow-y-auto" data-testid="book-page">
      <div className="p-3 space-y-3 max-w-[1900px]">
        {/* Header: title, what's on screen, snapshots, settings */}
        <div className="flex items-center gap-2 flex-wrap">
          <Briefcase className="w-4 h-4 text-primary" />
          <h1 className="text-sm font-semibold">Long/Short Book</h1>
          <HintExplainer id="book-view" />
          <BreadthLinkButton universe="book" label="the book" text="Breadth" className="ml-1" testId="book-breadth-link" />
          <div className="flex items-center gap-1.5 ml-2 text-[11px]">
            <span className="text-muted-foreground">Viewing</span>
            <ViewingSelect viewing={viewing} setViewing={setViewing} snapshots={snapshots} />
            {viewing.kind === "date" && (
              <Hinted id="book-viewing-date"><span><DateInput
                value={viewing.date}
                onChange={(v) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setViewing({ kind: "date", date: v }); }}
                max={bookToday()}
                data-testid="book-viewing-date"
              /></span></Hinted>
            )}
            <SaveSnapshotButton disabled={readOnly || (!longs.length && !shorts.length)} snapshots={snapshots} />
          </div>
          <div className="ml-auto flex items-center gap-2 text-[11px]">
            <Hinted id="book-compare-toggle"><button
              type="button"
              onClick={() => setCompareOpen((o) => !o)}
              className={`px-1.5 py-0.5 rounded border ${compareOpen ? "border-primary/60 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
              data-testid="book-compare-toggle"
            >
              Compare against: <span className="text-foreground">{scopeLabel}</span>
            </button></Hinted>
            <span className="text-muted-foreground" data-testid="book-settings-summary">
              {windowLabel(windowDays)} · {freq} · top {topK}{hideBook ? " · book names hidden" : ""}
            </span>
            <SettingsPopover
              windowDays={windowDays} setWindowDays={setWindowDays}
              freq={freq} setFreq={setFreq}
              topK={topK} setTopK={setTopK}
              hideBook={hideBook} setHideBook={setHideBook}
              onRefresh={refresh} running={running}
              onCompare={() => setCompareOpen(true)}
            />
          </div>
        </div>

        {/* Compare against: the pool each position's top correlated names come from */}
        {compareOpen && (
          <div className="border border-border/40 rounded p-2 space-y-1" data-testid="book-compare-panel">
            <div className="flex items-start gap-2 text-[11px]">
              <div>
                <span className="font-semibold">Compare against</span>
                <span className="text-muted-foreground"> — where each position's top correlated names come from. Your book is always included. Leave it on the REIT workbook unless you want neighbours from another group (say, US Software).</span>
              </div>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] ml-auto" onClick={() => setCompareOpen(false)} data-testid="book-compare-done">Done</Button>
            </div>
            <GroupScopeControl scope={scope} dailySessions={freq === "daily"} showBookPlaceholder={false} />
          </div>
        )}

        {/* As-of banner */}
        {readOnly && (
          <div className="border border-amber-400/40 bg-amber-400/5 rounded p-2 text-[11px] space-y-1" data-testid="book-asof-banner">
            <div className="flex items-center gap-2 flex-wrap">
              <History className="w-3.5 h-3.5 text-amber-400" />
              <span className="font-semibold">Book as of {asOf}</span>
              <span className="text-muted-foreground">· read-only</span>
              {view.snap?.note && viewing.kind === "snap" && <span className="italic text-muted-foreground">“{view.snap.note}”</span>}
              {viewing.kind === "date" && (
                <span className="text-muted-foreground" data-testid="book-asof-basis">
                  {view.basis === "none"
                    ? (view.earliest ? `No record this early: history starts ${view.earliest}.` : "No record for this date yet.")
                    : view.basis === "snapshot" ? `From your snapshot of ${view.snap?.date}.`
                      : view.basis === "snapshot+log" ? `From your snapshot of ${view.snap?.date} plus ${view.changes} logged change${view.changes === 1 ? "" : "s"}.`
                        : `From the change log (${view.changes} change${view.changes === 1 ? "" : "s"}).`}
                </span>
              )}
              <div className="ml-auto flex items-center gap-1">
                <Hinted id="book-back-live"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setViewing({ kind: "live" })} data-testid="book-back-live">Back to live</Button></Hinted>
                <Hinted id="book-restore"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!vLongs.length && !vShorts.length} onClick={restore} data-testid="book-restore">
                  <Undo2 className="w-3 h-3" /> Restore as my book
                </Button></Hinted>
                {viewing.kind === "snap" && (
                  <Hinted id="book-snapshot-delete"><Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-rose-400" data-testid="book-snapshot-delete"
                    onClick={() => { if (window.confirm(`Delete the ${asOf} snapshot?`)) { deleteBookSnapshot(viewing.id); setViewing({ kind: "live" }); } }}>
                    Delete snapshot
                  </Button></Hinted>
                )}
              </div>
            </div>
            {changesVsLive && (
              <div className="text-muted-foreground" data-testid="book-changes">
                {changesVsLive.added.length + changesVsLive.removed.length + changesVsLive.flipped.length === 0
                  ? "Same names as your live book."
                  : `Since ${shortDate(asOf)}: ${[
                    ...changesVsLive.added.map((c) => `+${c.t} ${c.side}`),
                    ...changesVsLive.removed.map((c) => `−${c.t}`),
                    ...changesVsLive.flipped.map((c) => `${c.t} ${c.from} → ${c.to}`),
                  ].join(", ")}`}
              </div>
            )}
          </div>
        )}

        {/* Summary tiles */}
        <div className="flex items-stretch gap-2 flex-wrap" data-testid="book-summary">
          <Tile label="Longs" value={`${vLongs.length}`} sub={anyWeights ? `${gL.toFixed(1)}%` : ""} tone="text-emerald-400" testId="book-tile-longs" />
          <Tile label="Shorts" value={`${vShorts.length}`} sub={anyWeights ? `${gS.toFixed(1)}%` : ""} tone="text-rose-400" testId="book-tile-shorts" />
          {anyWeights && <Tile label="Net" value={`${gL - gS >= 0 ? "+" : ""}${(gL - gS).toFixed(1)}%`} testId="book-net" />}
          {anyWeights && <Tile label="Gross" value={`${(gL + gS).toFixed(1)}%`} testId="book-gross" />}
          <Tile label="Hedged" value={fmtRho(avgRho.hedge)} sub="avg ρ long vs short" valueClass={rhoClass(avgRho.hedge)} hint="book-tile-hedge" testId="book-tile-hedge" />
          <Tile label="Doubled up" value={fmtRho(avgRho.same)} sub="avg ρ same side" valueClass={rhoClass(avgRho.same)} hint="book-tile-same" testId="book-tile-same" />
          <Tile
            label={asOf ? `P&L since ${shortDate(asOf)}` : "P&L"}
            value={fmtPct(bookPnl)}
            sub={anyWeights ? "on capital" : "avg position"}
            valueClass={pnlClass(bookPnl)}
            hint="book-tile-pnl"
            testId="book-tile-pnl"
          />
        </div>

        {/* Status */}
        <div className="flex items-center gap-2 text-[10px] text-muted-foreground -mt-1">
          <span data-testid="book-status">
            {running ? (
              <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{progress?.phase ?? "Working"}{progress && progress.total ? ` ${progress.done}/${progress.total}` : "…"}</span>
            ) : error ? (
              <span className="text-rose-400">Failed: {error}</span>
            ) : result ? (
              <>
                vs {result.candidateCount.toLocaleString()} names · {result.observations} {result.freq} returns · {result.dateRange.from} → {result.dateRange.to}
                {stale && bigScope ? " · settings changed, press Run" : ""}
                {report && (report.missing.length + result.tooShort.length) > 0 && (
                  <span className="ml-1 text-amber-400" title={`No prices: ${report.missing.join(", ") || "none"}\nToo little history in the window: ${result.tooShort.join(", ") || "none"}`}>
                    · {report.missing.length + result.tooShort.length} without enough data
                  </span>
                )}
              </>
            ) : bigScope ? "Press Run to correlate this pool" : ""}
          </span>
          {bigScope && (
            <Hinted id="book-run"><Button size="sm" className="h-5 px-2 text-[10px] gap-1" onClick={() => void run(runKey)} disabled={running || !stale} data-testid="book-run">
              <Play className="w-3 h-3" /> Run on {candidates.length.toLocaleString()} names
            </Button></Hinted>
          )}
          {daily && (
            <span className="ml-auto inline-flex items-center gap-1 flex-wrap" data-testid="book-daily-note">
              Daily rank from
              {dailyLists.length > 1 ? (
                <Hinted id="book-daily-list"><select value={daily.id} onChange={(e) => setDailyWant(Number(e.target.value))} data-testid="book-daily-list" aria-label="Daily Ranks list to read"
                  className="h-5 bg-background border border-border rounded px-1 text-[10px] text-foreground max-w-[200px]">
                  {[...dailyLists].sort((a, b) => a.id - b.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select></Hinted>
              ) : <a href="#/daily-ranks" className="underline underline-offset-2 hover:text-foreground">{daily.name}</a>}
              · {daily.n.toLocaleString()} names, closes of {daily.date}
            </span>
          )}
        </div>

        {/* Group by: one setting for both sides */}
        {(vLongs.length > 0 || vShorts.length > 0) && (() => {
          const keys = [...sideGroupKeys.long, ...sideGroupKeys.short];
          const folded = keys.length > 0 && classGroup.groups.allCollapsed(keys);
          const n = (k: number, what: string) => `${k.toLocaleString()} ${what}${k === 1 ? "" : "s"}`;
          return (
            <GroupByBar
              prefix="book"
              levels={tax.keys.map((k) => ({ key: k, label: tax.label(k) }))}
              groupBy={classGroup.groupBy}
              onGroupBy={classGroup.setGroupBy}
              nested={classGroup.groupNested}
              onNested={classGroup.setGroupNested}
              atTopLevel={classGroup.atTopLevel}
              groupCount={groupLevels.length ? keys.length : null}
              nameCount={vLongs.length + vShorts.length}
              summary={groupLevels.length ? `${n(sideGroupKeys.long.length, "group")} in ${n(vLongs.length, "long")} · ${n(sideGroupKeys.short.length, "group")} in ${n(vShorts.length, "short")}` : null}
              allCollapsed={folded}
              onToggleAll={() => (folded ? classGroup.groups.expand(keys) : classGroup.groups.collapse(keys))}
              hint={BOOK_GROUP_BY_HINT}
              className="rounded border"
            />
          );
        })()}

        {/* Longs | Shorts */}
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3">
          {(["long", "short"] as Side[]).map((side) => (
            <SideCard
              key={side}
              side={side}
              positions={side === "long" ? vLongs : vShorts}
              readOnly={readOnly}
              asOf={asOf}
              pickerTickers={allTickers as any[]}
              nameOf={nameOf}
              perf={perf}
              vsLeg={vsLeg}
              topK={topK}
              neighborsOf={neighborsOf}
              bestOtherSide={bestOtherSide}
              sideOf={sideOf}
              hasResult={!!result}
              computed={result?.focusLabels ?? []}
              otherCount={side === "long" ? vShorts.length : vLongs.length}
              waitingRun={bigScope && stale && !running}
              tooShort={result?.tooShort ?? []}
              freq={result?.freq ?? freq}
              daily={daily}
              addNote={addNote[side]}
              onAdd={(sym) => addTo(side, sym)}
              onRemove={(t) => removeFrom(side, t)}
              onFlip={(t) => flip(side, t)}
              onPatch={(t, c) => patch(side, t, c)}
              onNote={(t) => openNote(side, t)}
              actions={actions}
              grouping={bookGrouping}
            />
          ))}
        </div>

        {/* Lookup | pairs in the book | top pairs in the pool */}
        <div className="border border-border/40 rounded">
          <div className="flex items-center gap-1 px-2 pt-1.5 border-b border-border/40">
            {([["lookup", "Most correlated with"], ["pairs", "Pairs in my book"], ["matrix", "Long × short matrix"], ["top", "Top pairs in the pool"], ["find", "Find a long or short"]] as const).map(([k, label]) => (
              <Hinted key={k} id={`book-tab-${k}`}><button
                type="button"
                onClick={() => setTab(k)}
                className={`px-2.5 py-1 text-[11px] rounded-t border-b-2 -mb-px ${tab === k ? "border-primary text-foreground font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                data-testid={`book-tab-${k}`}
              >
                {label}
              </button></Hinted>
            ))}
          </div>
          {tab === "lookup" && (
            <LookupPanel
              lookup={lookup}
              onLookup={(sym) => { const s = sym.trim().toUpperCase(); setLookup(SYM_RE.test(s) ? s : ""); }}
              onClear={() => setLookup("")}
              pickerTickers={allTickers as any[]}
              neighbors={lookup ? neighborsOf(lookup, Math.max(10, topK)) : []}
              waitingRun={bigScope && stale && !running}
              resultReady={!!result && !!lookup && (result.focusLabels.includes(lookup) || result.tooShort.includes(lookup))}
              noData={!!result && !!lookup && result.tooShort.includes(lookup)}
              nameOf={nameOf}
              sideOf={sideOf}
              freq={result?.freq ?? freq}
              readOnly={readOnly}
              actions={actions}
            />
          )}
          {tab === "pairs" && <BookPairsPanel pairs={bookPairs} hasResult={!!result} freq={result?.freq ?? freq} />}
          {tab === "matrix" && <BookMatrixPanel result={result} longs={vLongs} shorts={vShorts} nameOf={nameOf} freq={freq} hasResult={!!result}
            ratioLegs={ratioLegs} asOf={asOf} endDay={asOf ? asOfDay : undefined} dailyList={daily} />}
          {tab === "top" && <TopPairsPanel result={result} nameOf={nameOf} sideOf={sideOf} />}
          {tab === "find" && (
            <BookFind
              pool={candidates}
              longs={vLongs}
              shorts={vShorts}
              legsOf={findLegsOf}
              corr={result}
              ready={!!result && !stale && findOn}
              waiting={bigScope && stale && !running ? "Press Run above to load this pool's prices." : ""}
              asOf={asOf}
              endDay={asOf ? asOfDay : undefined}
              readOnly={readOnly}
              nameOf={nameOf}
              subOf={subOf}
              subLabel={subLevel ? tax.label(subLevel) : "Sub-industry"}
              workbook={workbookSet}
              scopeLabel={scopeLabel}
              onAdd={(side, sym) => { if (!readOnly) addTo(side, sym); }}
            />
          )}
        </div>
      </div>

      {/* Note editor */}
      <Dialog open={!!noteFor} onOpenChange={(o) => { if (!o) setNoteFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">{noteFor?.t} · thesis / plan</DialogTitle></DialogHeader>
          {noteFor && (
            <div className="space-y-2">
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value.slice(0, 2000))}
                rows={6}
                autoFocus
                className="w-full bg-background border border-border rounded p-2 text-xs"
                placeholder="Why you hold it, the catalyst, where you'd exit…"
                data-testid={`book-note-text-${noteFor.side}-${noteFor.t}`}
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" className="h-7 px-3 text-xs" onClick={() => setNoteFor(null)}>Cancel</Button>
                <Button size="sm" className="h-7 px-3 text-xs" data-testid={`book-note-save-${noteFor.side}-${noteFor.t}`}
                  onClick={() => { patch(noteFor.side, noteFor.t, { note: noteText }); setNoteFor(null); }}>Save note</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Header pieces ───────────────────────────────────────────────────────────

function ViewingSelect({ viewing, setViewing, snapshots }: { viewing: Viewing; setViewing: (v: Viewing) => void; snapshots: BookSnapshot[] }) {
  const value = viewing.kind === "live" ? "live" : viewing.kind === "snap" ? `snap:${viewing.id}` : "date";
  return (
    <Hinted id="book-viewing"><select
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "live") setViewing({ kind: "live" });
        else if (v === "date") setViewing({ kind: "date", date: viewing.kind === "snap" ? (snapshots.find((s) => s.id === viewing.id)?.date ?? bookToday()) : bookToday() });
        else setViewing({ kind: "snap", id: v.slice(5) });
      }}
      className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[260px]"
      data-testid="book-viewing"
    >
      <option value="live">Live book</option>
      {snapshots.length > 0 && (
        <optgroup label="Saved snapshots">
          {snapshots.map((s) => <option key={s.id} value={`snap:${s.id}`}>{s.date}{s.note ? ` · ${s.note.slice(0, 40)}` : ""}</option>)}
        </optgroup>
      )}
      <option value="date">Pick a date…</option>
    </select></Hinted>
  );
}

function SaveSnapshotButton({ disabled, snapshots }: { disabled: boolean; snapshots: BookSnapshot[] }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(bookToday());
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const sameDay = snapshots.find((s) => s.date === date);
  const save = (replaceId: string | null) => {
    saveBookSnapshot({ date, note, replaceId });
    setSaved(`Saved the ${date} snapshot.`);
    setNote("");
    setTimeout(() => setOpen(false), 700);
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setDate(bookToday()); setSaved(null); } }}>
      <Hinted id="book-snapshot-save"><PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={disabled} data-testid="book-snapshot-save">
          <Camera className="w-3 h-3" /> Save snapshot
        </Button>
      </PopoverTrigger></Hinted>
      {/* Focus the note, not the date: a focused date box opens its hint over the Save button. */}
      <PopoverContent className="w-72 p-2 space-y-2 text-[11px]" align="start" onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="font-semibold">Save a snapshot of the book</div>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground w-10">Date</span>
          <DateInput value={date} onChange={(v) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setDate(v); }} max={bookToday()} data-testid="book-snapshot-date" />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground w-10">Note</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 200))}
            placeholder="Optional, e.g. pre-earnings"
            autoFocus
            className="flex-1 min-w-0 h-7 px-2 bg-background border border-border rounded text-[11px]"
            data-testid="book-snapshot-note"
          />
        </label>
        {sameDay ? (
          <div className="space-y-1.5">
            <div className="text-amber-400">There's already a snapshot for {date}{sameDay.note ? ` (“${sameDay.note}”)` : ""}.</div>
            <div className="flex gap-1.5">
              <Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => save(sameDay.id)} data-testid="book-snapshot-replace">Replace it</Button>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => save(null)} data-testid="book-snapshot-keep">Keep both</Button>
            </div>
          </div>
        ) : (
          <Button size="sm" className="h-6 px-3 text-[11px]" onClick={() => save(null)} data-testid="book-snapshot-confirm">Save</Button>
        )}
        {saved && <div className="text-emerald-400" data-testid="book-snapshot-saved">{saved}</div>}
        <div className="text-[10px] text-muted-foreground leading-snug">Pull it up later from Viewing. Every edit is also logged, so “Pick a date…” shows the book on any day from now on.</div>
      </PopoverContent>
    </Popover>
  );
}

function SettingsPopover(props: {
  windowDays: number; setWindowDays: (n: number) => void;
  freq: Freq; setFreq: (f: Freq) => void;
  topK: number; setTopK: (n: number) => void;
  hideBook: boolean; setHideBook: (b: boolean) => void;
  onRefresh: () => void; running: boolean;
  onCompare: () => void;
}) {
  return (
    <Popover>
      <Hinted id="book-settings"><PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" data-testid="book-settings">
          <Settings2 className="w-3 h-3" /> Settings
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-72 p-2 space-y-2 text-[11px]" align="end" onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}>
        <label className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Lookback</span>
          <Hinted id="book-window"><select value={props.windowDays} onChange={(e) => props.setWindowDays(Number(e.target.value))} data-testid="book-window"
            className="h-6 bg-background border border-border rounded px-1 text-[11px]">
            {WINDOWS.map((w) => <option key={w} value={w}>{w === 252 ? "1 year (252 days)" : w === 504 ? "2 years (504 days)" : `${w} days`}</option>)}
          </select></Hinted>
        </label>
        <label className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Bars</span>
          <Hinted id="book-freq"><select value={props.freq} onChange={(e) => props.setFreq(e.target.value === "weekly" ? "weekly" : "daily")} data-testid="book-freq"
            className="h-6 bg-background border border-border rounded px-1 text-[11px]">
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select></Hinted>
        </label>
        <label className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Show top</span>
          <Hinted id="book-topk"><select value={props.topK} onChange={(e) => props.setTopK(Number(e.target.value))} data-testid="book-topk"
            className="h-6 bg-background border border-border rounded px-1 text-[11px]">
            {TOPKS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select></Hinted>
        </label>
        <Hinted id="book-hide-book"><label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={props.hideBook} onChange={(e) => props.setHideBook(e.target.checked)} data-testid="book-hide-book" />
          <span>Hide names already in my book</span>
        </label></Hinted>
        <div className="flex items-center gap-2 pt-1 border-t border-border/40">
          <Hinted id="book-compare-open"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={props.onCompare} data-testid="book-compare-open">
            Compare against…
          </Button></Hinted>
          <Hinted id="book-refresh"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1 ml-auto" onClick={props.onRefresh} disabled={props.running} data-testid="book-refresh">
            <RefreshCw className="w-3 h-3" /> Refresh prices
          </Button></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Tile({ label, value, sub, tone, valueClass, hint, testId }: { label: string; value: string; sub?: string; tone?: string; valueClass?: string; hint?: string; testId: string }) {
  const body = (
    <div className="min-w-[96px] px-2.5 py-1.5 rounded border border-border/40 bg-card/40" data-testid={testId}>
      <div className={`text-[10px] uppercase tracking-wide ${tone ?? "text-muted-foreground"}`}>{label}</div>
      <div className={`text-sm font-mono font-semibold ${valueClass ?? ""}`}>{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
  return hint ? <Hinted id={hint}>{body}</Hinted> : body;
}

// ── Neighbour chip (click for actions) ──────────────────────────────────────

function NeighborChip({ focus, nb, side, sideOf, nameOf, freq, testId, readOnly, actions }: {
  focus: string;
  nb: Neighbor;
  /** The focus name's side (null for the lookup). */
  side: Side | null;
  sideOf: Map<string, Side>;
  nameOf: Map<string, string>;
  freq: Freq;
  testId: string;
  readOnly: boolean;
  actions: { add: (side: Side, sym: string) => void; lookup: (sym: string) => void };
}) {
  const [open, setOpen] = useState(false);
  const inBook = sideOf.get(nb.label);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded border border-border/50 hover:bg-accent font-mono text-[10px] whitespace-nowrap"
          title={`${nb.label}${nameOf.get(nb.label) ? ` · ${nameOf.get(nb.label)}` : ""}\nρ ${nb.rho.toFixed(3)} over ${nb.n} ${freq} returns`}
          data-testid={testId}
        >
          <span className="font-semibold">{nb.label}</span>
          <span className={rhoClass(nb.rho)}>{fmtRho(nb.rho)}</span>
          {inBook && <SideTag side={inBook} />}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2 text-[11px] space-y-1.5" align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
        <div>
          <span className="font-mono font-semibold">{nb.label}</span>
          {inBook && <SideTag side={inBook} />}
          <div className="text-muted-foreground truncate">{nameOf.get(nb.label) ?? "—"}</div>
        </div>
        <div>ρ with {focus}: <span className={rhoClass(nb.rho)}>{nb.rho.toFixed(3)}</span> <span className="text-muted-foreground">({nb.n} {freq} returns)</span></div>
        {side && !inBook && (
          <div className="text-muted-foreground">
            {side === "long" ? `As a short, ${nb.label} would hedge ${focus}.` : `As a long, ${nb.label} would offset short ${focus}.`}
          </div>
        )}
        <div className="flex items-center gap-2 pt-1">
          <OpenInChartsButton ticker={focus} pairB={nb.label} source="Long/Short Book" testId={`book-nb-ratio-${focus}-${nb.label}`} />
          <span>{focus}/{nb.label} ratio</span>
          <OpenInChartsButton ticker={nb.label} source="Long/Short Book" className="ml-auto" testId={`book-nb-chart-${nb.label}`} />
          <span>{nb.label}</span>
        </div>
        <div className="flex items-center gap-1 pt-1">
          {!readOnly && (
            <>
              <Hinted id="book-nb-add-long"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "long"} data-testid={`book-nb-add-long-${nb.label}`}
                onClick={() => { actions.add("long", nb.label); setOpen(false); }}>+ Long</Button></Hinted>
              <Hinted id="book-nb-add-short"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "short"} data-testid={`book-nb-add-short-${nb.label}`}
                onClick={() => { actions.add("short", nb.label); setOpen(false); }}>+ Short</Button></Hinted>
            </>
          )}
          <Hinted id="book-nb-lookup"><Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px] gap-1 ml-auto" data-testid={`book-nb-lookup-${nb.label}`}
            onClick={() => { actions.lookup(nb.label); setOpen(false); }}><Search className="w-3 h-3" /> Its neighbours</Button></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Longs / Shorts table ────────────────────────────────────────────────────

/** A position against the other leg since added: + = on your side (a long ahead of the shorts, a short behind the longs). */
function VsLegCell({ vs, side, t }: { vs: VsLeg | undefined; side: Side; t: string }) {
  const sign = side === "long" ? 1 : -1;
  const gap = vs ? sign * (vs.ret - vs.legRet) : NaN;
  const other = side === "long" ? "shorts" : "longs";
  return (
    <td className={`px-1 py-1 text-right font-mono ${pnlClass(gap)}`} data-testid={`book-vsleg-${side}-${t}`} data-gap={Number.isFinite(gap) ? gap : ""}
      title={vs ? `From the ${dayToIso(vs.entryDay)} close to the ${dayToIso(vs.lastDay)} close: ${t} ${fmtPct(vs.ret)}, your ${other} ${fmtPct(vs.legRet)} on average (${vs.names} name${vs.names === 1 ? "" : "s"}, each counted once). The ${side === "long" ? `${t} ÷ ${other}` : `${other} ÷ ${t}`} ratio's move, roughly.` : `No ${other} priced over the same days`}>
      {vs ? fmtPct(gap) : "—"}
    </td>
  );
}

function SideCard(props: {
  side: Side;
  positions: Position[];
  readOnly: boolean;
  /** "" = the live book; else the as-of date. */
  asOf: string;
  pickerTickers: { ticker: string; name?: string }[];
  nameOf: Map<string, string>;
  perf: Map<string, Perf>;
  /** Each position against the other leg since added. */
  vsLeg: Map<string, VsLeg>;
  topK: number;
  neighborsOf: (sym: string, k: number) => Neighbor[];
  bestOtherSide: (side: Side, sym: string) => { label: string; rho: number; n: number } | null;
  sideOf: Map<string, Side>;
  hasResult: boolean;
  /** Names the current result covers (a name added since shows as pending). */
  computed: string[];
  otherCount: number;
  /** Big pool with changes not yet run. */
  waitingRun: boolean;
  tooShort: string[];
  freq: Freq;
  /** The Daily Ranks list its places come from; null = no list holds a position. */
  daily: PlaceList | null;
  addNote: string;
  onAdd: (sym: string) => void;
  onRemove: (t: string) => void;
  onFlip: (t: string) => void;
  onPatch: (t: string, change: Partial<Position>) => void;
  onNote: (t: string) => void;
  actions: { add: (side: Side, sym: string) => void; lookup: (sym: string) => void };
  grouping: BookGrouping;
}) {
  const { side, positions, nameOf, perf, topK, neighborsOf, bestOtherSide, sideOf, hasResult, tooShort, freq, daily, readOnly, asOf } = props;
  const sign = side === "long" ? 1 : -1;
  const other: Side = side === "long" ? "short" : "long";
  const sort = useTableSort<Position>("", "desc", "desc", `book-${side}`);
  const rows = sort.apply(positions, (p, k) => {
    const pf = perf.get(p.t);
    switch (k) {
      case "t": return p.t;
      case "w": return p.w;
      case "at": return p.at;
      case "ret": return pf && Number.isFinite(pf.ret) ? sign * pf.ret : null;
      case "d1": return pf && Number.isFinite(pf.ret2) ? sign * pf.ret2 : null;
      case "vs": { const x = props.vsLeg.get(p.t); return x ? sign * (x.ret - x.legRet) : null; }
      case "daily": return daily?.names[p.t]?.[0] ?? null;
      case "top": return neighborsOf(p.t, 1)[0]?.rho ?? null;
      case "hedge": return bestOtherSide(side, p.t)?.rho ?? null;
      default: return null;
    }
  });
  const p = `book-${side}`;
  const accent = side === "long" ? "text-emerald-400" : "text-rose-400";

  // Group by: positions in the table's order under classification headers. A header
  // totals its sizes and averages its P&L (each position counting the same); sorting
  // by size orders the groups by their total, by P&L or 1D by their average.
  const { levels: groupLevels, groups } = props.grouping;
  let draw: DrawItem<Position>[] | null = null;
  if (groupLevels.length > 0) {
    const k = sort.sortKey;
    const num = (x: number | null | undefined) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    const tree = buildClassGroups(rows, groupLevels, {
      get: (pos, lv) => props.grouping.get(pos.t, lv),
      sums: {
        w: (pos) => num(pos.w),
        ret: (pos) => { const pf = perf.get(pos.t); return pf ? num(sign * pf.ret) : null; },
        d1: (pos) => { const pf = perf.get(pos.t); return pf ? num(sign * pf.ret2) : null; },
      },
      order: k === "w" ? { sum: "w", dir: sort.sortDir } : k === "ret" || k === "d1" ? { sum: k, dir: sort.sortDir, stat: "mean" } : undefined,
    });
    draw = flattenGroups(tree, (key) => groups.isCollapsed(basketGroupKey(side, key)));
  }
  const meanOf = (g: GroupSum | undefined) => (g && g.known > 0 ? g.total / g.known : NaN);
  const groupRow = (n: GroupNode<Position>, depth: number) => {
    const key = basketGroupKey(side, n.key);
    const folded = groups.isCollapsed(key);
    const size = n.sums.w;
    const pnl = meanOf(n.sums.ret);
    const pnl2 = meanOf(n.sums.d1);
    const path = n.levels.map((lv, j) => `${props.grouping.tax.label(lv)}: ${n.values[j]}`).join(" › ");
    const priced = (g: GroupSum | undefined) => (g ? `Average of the ${g.known} of ${n.count} with a price, each counting the same` : undefined);
    return (
      <tr key={`g${n.key}`} className="bg-accent/40 border-b border-border/30 cursor-pointer hover:bg-accent/60" onClick={() => groups.toggle(key)}
        data-testid="book-grouprow" data-side={side} data-group-key={n.key} data-depth={depth} data-count={n.count} data-collapsed={folded ? "true" : "false"}>
        {/* The name wraps inside a fixed width: a long merged path (Technology › … › Data Center Graphics
            Accelerator/Controller) would otherwise widen the Ticker column and push the rest off the card. */}
        <td className="px-1.5 py-1" style={{ paddingLeft: 6 + depth * 14 }} title={`${path}\n${n.count} ${side}${n.count === 1 ? "" : "s"}`}>
          <Hinted id="book-grouprow" span><span className="inline-flex items-start gap-1 font-semibold max-w-[220px] whitespace-normal">
            {folded ? <ChevronRight className="w-3 h-3 mt-0.5 flex-shrink-0" /> : <ChevronDown className="w-3 h-3 mt-0.5 flex-shrink-0" />}
            <span>
              <span data-testid="book-grouprow-name">{n.trail.join(" › ")}</span>{" "}
              <span className="font-normal text-muted-foreground whitespace-nowrap" data-testid="book-grouprow-count">· {n.count}</span>
            </span>
          </span></Hinted>
        </td>
        <td className="px-1 py-1 text-right font-mono" data-testid="book-grouprow-size" data-value={size && size.known > 0 ? size.total : undefined}
          title={size ? `Total of the ${size.known} of ${n.count} with a size` : undefined}>
          {size && size.known > 0 ? String(Math.round(size.total * 100) / 100) : "—"}
        </td>
        <td />
        <td className={`px-1 py-1 text-right font-mono ${pnlClass(pnl)}`} data-testid="book-grouprow-pnl" data-value={Number.isFinite(pnl) ? pnl : undefined} title={priced(n.sums.ret)}>{fmtPct(pnl)}</td>
        <td className={`px-1 py-1 text-right font-mono ${pnlClass(pnl2)}`} data-testid="book-grouprow-pnl2" data-value={Number.isFinite(pnl2) ? pnl2 : undefined} title={priced(n.sums.d1)}>{fmtPct(pnl2, asOf ? 1 : 2)}</td>
        {/* vs the other leg, Daily rank, Top correlated, Best hedge, and the actions. */}
        <td colSpan={1 + (daily ? 1 : 0) + 2 + (readOnly ? 0 : 1)} />
      </tr>
    );
  };
  return (
    <div className="border border-border/40 rounded" data-testid={`${p}-card`}>
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border/40 flex-wrap">
        <span className={`text-xs font-semibold ${accent}`}>{side === "long" ? "Longs" : "Shorts"}</span>
        <span className="text-[10px] text-muted-foreground">{positions.length}</span>
        {!readOnly && (
          <div className="ml-auto">
            <UnifiedTickerPicker
              tickers={props.pickerTickers}
              value=""
              onChange={(sym) => props.onAdd(sym)}
              label=""
              placeholder={side === "long" ? "Add long: ticker or name…" : "Add short: ticker or name…"}
              clearOnSelect
              testId={`book-add-input-${side}`}
              hint={{
                does: `Search the workbook (or switch to Global) and pick a name to add it as a ${side}. The list stays open so you can add several.`,
                note: "Any other symbol works too: type it and press Enter. Paste a list (O, PLD, AVB) and press Enter to add them all. A name on the other side moves over with its date, size and note.",
              }}
            />
          </div>
        )}
      </div>
      {props.addNote && !readOnly && <div className="px-2 py-1 text-[10px] text-amber-400" data-testid={`book-add-note-${side}`}>{props.addNote}</div>}
      {positions.length === 0 ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid={`${p}-empty`}>
          {readOnly ? `No ${side}s on ${asOf}.` : `No ${side}s yet. Search above to add one.`}
        </div>
      ) : (
        <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
              <tr>
                <th className="text-left px-1.5 py-1 font-normal"><SortHeader label="Ticker" columnKey="t" sort={sort} hintId="book-col-ticker" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="Size %" columnKey="w" sort={sort} align="right" hintId="book-col-size" /></th>
                <th className="text-left px-1 py-1 font-normal"><SortHeader label="Added" columnKey="at" sort={sort} hintId="book-col-added" /></th>
                <th className="text-right px-1 py-1 font-normal">
                  {asOf
                    ? <SortHeader label={`P&L to ${shortDate(asOf)}`} columnKey="ret" sort={sort} align="right" hintId="book-col-pnl-asof" />
                    : <SortHeader label="P&L" columnKey="ret" sort={sort} align="right" hintId="book-col-pnl" />}
                </th>
                <th className="text-right px-1 py-1 font-normal">
                  {asOf
                    ? <SortHeader label={`Since ${shortDate(asOf)}`} columnKey="d1" sort={sort} align="right" hintId="book-col-since" />
                    : <SortHeader label="1D" columnKey="d1" sort={sort} align="right" hintId="book-col-pnl1d" />}
                </th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label={`vs ${other}s`} columnKey="vs" sort={sort} align="right" hintId="book-col-vsleg" /></th>
                {daily && <th className="text-right px-1.5 py-1 font-normal"><SortHeader label="Daily rank" columnKey="daily" sort={sort} align="right" hintId="book-col-daily" /></th>}
                <th className="text-left px-1.5 py-1 font-normal"><SortHeader label={`Top ${topK} correlated`} columnKey="top" sort={sort} hintId="book-col-top" /></th>
                <th className="text-left px-1 py-1 font-normal"><SortHeader label={side === "long" ? "Best hedge" : "Best offset"} columnKey="hedge" sort={sort} hintId="book-col-hedge" /></th>
                {!readOnly && <th className="px-1 py-1" />}
              </tr>
            </thead>
            <tbody>
              {(draw ?? rows.map((row) => ({ kind: "row" as const, row, depth: 0 }))).map((it) => {
                if (it.kind === "group") return groupRow(it.node, it.depth);
                const pos = it.row;
                const pf = perf.get(pos.t);
                const nbs = neighborsOf(pos.t, topK);
                const best = bestOtherSide(side, pos.t);
                const short = tooShort.includes(pos.t);
                return (
                  <tr key={pos.t} className="border-b border-border/20 hover:bg-accent/20 align-top" data-testid={`book-row-${side}-${pos.t}`} data-depth={it.depth}>
                    <td className="px-1.5 py-1 whitespace-nowrap" style={it.depth ? { paddingLeft: 6 + it.depth * 14 } : undefined}>
                      <div className="flex items-center gap-1">
                        <span className={`font-mono font-semibold ${accent}`}>{pos.t}</span>
                        <OpenInChartsButton ticker={pos.t} source="Long/Short Book" testId={`book-open-charts-${pos.t}`} />
                        {pos.note && (
                          <button type="button" title={pos.note} onClick={() => !readOnly && props.onNote(pos.t)} className="text-amber-400" data-testid={`book-note-icon-${side}-${pos.t}`} aria-label={`Note for ${pos.t}`}>
                            <StickyNote className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className={`text-[10px] text-muted-foreground truncate max-w-[160px] ${daily ? "2xl:max-w-[110px] min-[1800px]:max-w-[160px]" : ""}`} title={nameOf.get(pos.t)}>{nameOf.get(pos.t) ?? ""}</div>
                    </td>
                    <td className="px-1 py-1 text-right">
                      {readOnly ? <span className="font-mono">{pos.w ?? "—"}</span> : (
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={pos.w ?? ""}
                          placeholder="—"
                          onChange={(e) => props.onPatch(pos.t, { w: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
                          className="w-14 h-6 bg-background border border-border/60 rounded px-1 text-right text-[11px] font-mono"
                          aria-label={`Size of ${pos.t} in % of capital`}
                          data-testid={`book-weight-${side}-${pos.t}`}
                        />
                      )}
                    </td>
                    <td className="px-1 py-1">
                      {readOnly ? <span className="font-mono">{pos.at}</span> : (
                        <DateInput value={pos.at} onChange={(v) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) props.onPatch(pos.t, { at: v }); }} max={bookToday()} data-testid={`book-added-${side}-${pos.t}`} />
                      )}
                    </td>
                    <td className={`px-1 py-1 text-right font-mono ${pnlClass(pf ? sign * pf.ret : NaN)}`}
                      title={pf && Number.isFinite(pf.entryDay) ? `From the ${dayToIso(pf.entryDay)} close to the ${dayToIso(pf.lastDay)} close${side === "short" ? " (price fell = gain)" : ""}` : "No close on or just before the added date"}
                      data-testid={`book-pnl-${side}-${pos.t}`}>
                      {pf ? fmtPct(sign * pf.ret) : "—"}
                    </td>
                    <td className={`px-1 py-1 text-right font-mono ${pnlClass(pf ? sign * pf.ret2 : NaN)}`}
                      title={pf ? (asOf ? (Number.isFinite(pf.sinceFrom) ? `From the ${dayToIso(pf.sinceFrom)} close to the ${dayToIso(pf.sinceTo)} close` : "") : `Last bar ${dayToIso(pf.lastDay)}`) : ""}
                      data-testid={`book-pnl2-${side}-${pos.t}`}>
                      {pf ? fmtPct(sign * pf.ret2, asOf ? 1 : 2) : "—"}
                    </td>
                    <VsLegCell vs={props.vsLeg.get(pos.t)} side={side} t={pos.t} />
                    {daily && <td className="px-1.5 py-1 text-right whitespace-nowrap" data-testid={`book-daily-${side}-${pos.t}`}><DailyCell list={daily} t={pos.t} side={side} /></td>}
                    <td className="px-1.5 py-1">
                      <div className="flex flex-wrap gap-1" data-testid={`book-top-${side}-${pos.t}`}>
                        {!hasResult || (!short && !props.computed.includes(pos.t)) ? <span className="text-muted-foreground">{props.waitingRun ? "Press Run" : "…"}</span>
                          : short ? <span className="text-amber-400">Not enough price history in the window</span>
                            : nbs.length === 0 ? <span className="text-muted-foreground">—</span>
                              : nbs.map((nb, i) => (
                                <NeighborChip key={nb.label} focus={pos.t} nb={nb} side={side} sideOf={sideOf} nameOf={nameOf} freq={freq}
                                  testId={`book-nb-${side}-${pos.t}-${i}`} readOnly={readOnly} actions={props.actions} />
                              ))}
                      </div>
                    </td>
                    <td className="px-1 py-1 whitespace-nowrap font-mono" data-testid={`book-hedge-${side}-${pos.t}`}>
                      {best ? (
                        <span title={`ρ ${best.rho.toFixed(3)} between ${pos.t} and your ${other} ${best.label} (${best.n} ${freq} returns)`}>
                          {best.label} <span className={rhoClass(best.rho)}>{fmtRho(best.rho)}</span>
                        </span>
                      ) : <span className="text-muted-foreground">{!hasResult || !props.computed.includes(pos.t) ? "" : props.otherCount === 0 ? `no ${other}s` : "—"}</span>}
                    </td>
                    {!readOnly && (
                      <td className="px-1 py-1 whitespace-nowrap">
                        <RowMenu side={side} t={pos.t} onFlip={() => props.onFlip(pos.t)} onNote={() => props.onNote(pos.t)} onRemove={() => props.onRemove(pos.t)} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** A position's place on the Daily Ranks list, its own up/down arrow, and whether the list is against it. */
function DailyCell({ list, t, side }: { list: PlaceList; t: string; side: Side }) {
  const x = list.names[t];
  if (!x) return <span className="text-muted-foreground" title={`${t} isn't on the “${list.name}” list`}>—</span>;
  const [place, margin, own] = x, call = sidesWith(margin, side === "long" ? 1 : -1, list.tau);
  const pairs = call === "close" ? "It wins about as much as it loses against the others." : `It ${margin > 0 ? "beats" : "loses to"} most of the others, which ${call === "with" ? "agrees with" : "is against"} your ${side}.`;
  return (
    <span title={`#${place} of ${list.n} on ${list.name}, closes of ${list.date}. ${pairs}${own == null ? "" : ` On its own: ${READING_LABEL[readingOf(own)].toLowerCase()} (${own > 0 ? "+" : ""}${own}).`}`}>
      <span className="inline-flex items-center gap-1">
        <span className="font-mono font-semibold">#{place}</span>
        <ReadingBadge value={own} iconOnly />
      </span>
      {call === "against" && <span className="block text-[10px] leading-tight text-amber-700 dark:text-amber-400">against you</span>}
    </span>
  );
}

function RowMenu({ side, t, onFlip, onNote, onRemove }: { side: Side; t: string; onFlip: () => void; onNote: () => void; onRemove: () => void }) {
  const other: Side = side === "long" ? "short" : "long";
  return (
    <DropdownMenu>
      <Hinted id="book-row-menu"><DropdownMenuTrigger asChild>
        <button type="button" className="p-0.5 text-muted-foreground hover:text-foreground" aria-label={`Actions for ${t}`} data-testid={`book-row-menu-${side}-${t}`}>
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      </DropdownMenuTrigger></Hinted>
      <DropdownMenuContent align="end" className="text-xs">
        <DropdownMenuItem onSelect={onFlip} data-testid={`book-flip-${side}-${t}`}>Move to {other}s</DropdownMenuItem>
        <DropdownMenuItem onSelect={onNote} data-testid={`book-note-${side}-${t}`}>Note…</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRemove} className="text-rose-400 focus:text-rose-400" data-testid={`book-remove-${side}-${t}`}>Remove</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── Pairs inside the book ───────────────────────────────────────────────────

type PairRow = { key: string; a: string; b: string; sa: Side; sb: Side; kind: "hedge" | "long2" | "short2"; rho: number; n: number };
const KIND_LABEL: Record<PairRow["kind"], string> = { hedge: "Long vs short (hedge)", long2: "Two longs (same bet)", short2: "Two shorts (same bet)" };

function BookPairsPanel({ pairs, hasResult, freq }: { pairs: PairRow[]; hasResult: boolean; freq: Freq }) {
  const [kind, setKind] = useState<"all" | "hedge" | "same">("all");
  const sort = useTableSort<PairRow>("rho", "desc", "desc", "book-pairs");
  const shown = sort.apply(
    pairs.filter((p) => kind === "all" || (kind === "hedge" ? p.kind === "hedge" : p.kind !== "hedge")),
    (p, k) => (k === "pair" ? `${p.a}/${p.b}` : k === "kind" ? KIND_LABEL[p.kind] : k === "n" ? p.n : p.rho),
  );
  return (
    <div data-testid="book-pairs-card">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <span className="text-[11px] text-muted-foreground">Every pair of your positions and how closely they move.</span>
        <div className="flex items-center gap-1 ml-auto">
          {([["all", "All"], ["hedge", "Hedges"], ["same", "Same bet"]] as const).map(([k, label]) => (
            <Hinted key={k} id={`book-pairs-${k}`}><button type="button" onClick={() => setKind(k)} data-testid={`book-pairs-${k}`}
              className={`px-2 py-0.5 rounded border text-[10px] ${kind === k ? "bg-primary text-primary-foreground border-primary" : "border-border/50 text-muted-foreground hover:bg-accent"}`}>
              {label}
            </button></Hinted>
          ))}
        </div>
      </div>
      {!hasResult || pairs.length === 0 ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">
          {hasResult ? "Add at least two names to see how they move together." : "…"}
        </div>
      ) : (
        <div className="overflow-auto max-h-[50vh]" data-scroll-table="">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
              <tr>
                <th className="text-left px-1.5 py-1 font-normal"><SortHeader label="Pair" columnKey="pair" sort={sort} hintId="book-pcol-pair" /></th>
                <th className="text-left px-1 py-1 font-normal"><SortHeader label="Kind" columnKey="kind" sort={sort} hintId="book-pcol-kind" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="ρ" columnKey="rho" sort={sort} align="right" hintId="book-pcol-rho" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="Returns" columnKey="n" sort={sort} align="right" hintId="book-pcol-n" /></th>
                <th className="px-1 py-1" />
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.key} className="border-b border-border/20" data-testid={`book-pair-${p.key}`}>
                  <td className="px-1.5 py-1 font-mono whitespace-nowrap">{p.a}<SideTag side={p.sa} /> / {p.b}<SideTag side={p.sb} /></td>
                  <td className={`px-1 py-1 ${p.kind === "hedge" ? "" : p.rho >= 0.7 ? "text-amber-400" : ""}`}>{KIND_LABEL[p.kind]}</td>
                  <td className={`px-1 py-1 text-right font-mono ${rhoClass(p.rho)}`}>{fmtRho(p.rho)}</td>
                  <td className="px-1 py-1 text-right font-mono text-muted-foreground" title={`${freq} returns both names have`}>{p.n}</td>
                  <td className="px-1 py-1"><OpenInChartsButton ticker={p.a} pairB={p.b} source="Long/Short Book" testId={`book-pair-chart-${p.key}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Lookup ──────────────────────────────────────────────────────────────────

function LookupPanel(props: {
  lookup: string;
  onLookup: (sym: string) => void;
  onClear: () => void;
  pickerTickers: { ticker: string; name?: string }[];
  neighbors: Neighbor[];
  waitingRun: boolean;
  resultReady: boolean;
  noData: boolean;
  nameOf: Map<string, string>;
  sideOf: Map<string, Side>;
  freq: Freq;
  readOnly: boolean;
  actions: { add: (side: Side, sym: string) => void; lookup: (sym: string) => void };
}) {
  const { lookup, neighbors, nameOf, sideOf, readOnly } = props;
  const inBook = lookup ? sideOf.get(lookup) : undefined;
  return (
    <div data-testid="book-lookup-card">
      <div className="flex items-center gap-2 px-2 py-1.5 flex-wrap">
        <span className="text-[11px] font-semibold">Most correlated with</span>
        <UnifiedTickerPicker
          tickers={props.pickerTickers}
          value={lookup}
          onChange={(sym) => props.onLookup(sym)}
          label=""
          placeholder="Search any ticker or name…"
          testId="book-lookup-input"
          hint={{
            does: "Pick any ticker (workbook, Global, or any other symbol) to list the names it moves with most in the pool.",
            note: "Nothing is saved; it doesn't touch the book.",
          }}
        />
        {lookup && (
          <Hinted id="book-lookup-clear"><button type="button" onClick={props.onClear} className="p-0.5 text-muted-foreground hover:text-foreground" aria-label="Clear lookup" data-testid="book-lookup-clear">
            <X className="w-3 h-3" />
          </button></Hinted>
        )}
        {lookup && !readOnly && (
          <div className="ml-auto flex items-center gap-1">
            <Hinted id="book-lookup-add-long"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "long"} onClick={() => props.actions.add("long", lookup)} data-testid="book-lookup-add-long">+ Long</Button></Hinted>
            <Hinted id="book-lookup-add-short"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "short"} onClick={() => props.actions.add("short", lookup)} data-testid="book-lookup-add-short">+ Short</Button></Hinted>
          </div>
        )}
      </div>
      {!lookup ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Search any ticker to list the names it moves with most.</div>
      ) : !props.resultReady && props.waitingRun ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Press Run to correlate {lookup} with this pool.</div>
      ) : !props.resultReady ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center flex items-center justify-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Correlating {lookup}…</div>
      ) : props.noData ? (
        <div className="px-3 py-6 text-[11px] text-amber-400 text-center">No price history for {lookup} in this window.</div>
      ) : (
        <div className="px-2 pb-2 space-y-1">
          <div className="flex items-center gap-1 text-[11px]">
            <span className="font-mono font-semibold">{lookup}</span>
            {inBook && <SideTag side={inBook} />}
            <span className="text-muted-foreground truncate">{nameOf.get(lookup) ?? ""}</span>
          </div>
          <div className="overflow-auto max-h-[50vh]" data-scroll-table="">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
                <tr>
                  <th className="text-left px-1 py-1 font-normal">#</th>
                  <th className="text-left px-1 py-1 font-normal">Name</th>
                  <th className="text-right px-1 py-1 font-normal">ρ</th>
                  <th className="px-1 py-1" />
                </tr>
              </thead>
              <tbody data-testid="book-lookup-rows">
                {neighbors.map((nb, i) => {
                  const s = sideOf.get(nb.label);
                  return (
                    <tr key={nb.label} className="border-b border-border/20" data-testid={`book-lookup-row-${nb.label}`}>
                      <td className="px-1 py-1 text-muted-foreground">{i + 1}</td>
                      <td className="px-1 py-1 whitespace-nowrap">
                        <span className="font-mono font-semibold">{nb.label}</span>{s && <SideTag side={s} />}
                        <span className="ml-1 text-muted-foreground truncate">{nameOf.get(nb.label) ?? ""}</span>
                      </td>
                      <td className={`px-1 py-1 text-right font-mono ${rhoClass(nb.rho)}`} title={`${nb.n} ${props.freq} returns`}>{fmtRho(nb.rho)}</td>
                      <td className="px-1 py-1 whitespace-nowrap text-right">
                        <OpenInChartsButton ticker={lookup} pairB={nb.label} source="Long/Short Book" testId={`book-lookup-chart-${nb.label}`} className="mr-1" />
                        {!readOnly && (
                          <>
                            <Hinted id="book-lookup-row-long"><button type="button" disabled={s === "long"} onClick={() => props.actions.add("long", nb.label)} className="px-1 text-[10px] text-emerald-400 disabled:opacity-30" data-testid={`book-lookup-row-long-${nb.label}`}>+L</button></Hinted>
                            <Hinted id="book-lookup-row-short"><button type="button" disabled={s === "short"} onClick={() => props.actions.add("short", nb.label)} className="px-1 text-[10px] text-rose-400 disabled:opacity-30" data-testid={`book-lookup-row-short-${nb.label}`}>+S</button></Hinted>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Most correlated pairs in the pool ───────────────────────────────────────

function TopPairsPanel({ result, nameOf, sideOf }: { result: BookCorrResult | null; nameOf: Map<string, string>; sideOf: Map<string, Side> }) {
  return (
    <div data-testid="book-top-pairs-card">
      {!result ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">…</div>
      ) : result.topPairs === null ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">
          {result.candidateCount.toLocaleString()} names is too many to rank every pair here. Narrow the pool (Compare against), or use Correlation › Matrix.
        </div>
      ) : result.topPairs.length === 0 ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Not enough names with data.</div>
      ) : (
        <div className="p-2">
          <table className="w-full text-[11px]">
            <tbody data-testid="book-top-pairs">
              {result.topPairs.map((p, i) => (
                <tr key={`${p.a}-${p.b}`} className="border-b border-border/20" data-testid={`book-top-pair-${p.a}-${p.b}`}>
                  <td className="px-1 py-1 text-muted-foreground w-5">{i + 1}</td>
                  <td className="px-1 py-1 font-mono whitespace-nowrap" title={`${nameOf.get(p.a) ?? p.a} / ${nameOf.get(p.b) ?? p.b}`}>
                    {p.a}{sideOf.get(p.a) && <SideTag side={sideOf.get(p.a)!} />} × {p.b}{sideOf.get(p.b) && <SideTag side={sideOf.get(p.b)!} />}
                  </td>
                  <td className={`px-1 py-1 text-right font-mono ${rhoClass(p.rho)}`} title={`${p.n} ${result.freq} returns`}>{fmtRho(p.rho)}</td>
                  <td className="px-1 py-1 w-5"><OpenInChartsButton ticker={p.a} pairB={p.b} source="Long/Short Book" testId={`book-top-pair-chart-${p.a}-${p.b}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-[10px] text-muted-foreground mt-1">Correlation › Matrix shows the full grid for the same names.</div>
        </div>
      )}
    </div>
  );
}

/** Group by state for the side cards: levels from useClassGroupBy, folds, the taxonomy, a position's class. */
type BookGrouping = {
  levels: string[];
  groups: ReturnType<typeof useClassGroupBy>["groups"];
  tax: ClassTaxonomy;
  get: (ticker: string, level: string) => string | null;
};
