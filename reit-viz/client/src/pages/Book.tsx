// Long/Short Book — your longs and shorts in one place, and what each name trades
// with: its most correlated names (in the workbook, or any Global group), the
// best hedge already in the book, pairs that double a bet, a quick lookup for any
// symbol, and the most correlated pairs in the scope.
//
// Persistence: ONE server pref blob (`reit-viz:book`, shared by both data modes —
// positions are real-world, not vendor data). Kernel: lib/bookCorr.ts (worker:
// workers/bookCorr.worker.ts); loading: lib/bookCorrLoad.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Briefcase, Loader2, Play, Plus, RefreshCw, Search, StickyNote, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/book"; // registers the page's control hints
import { useUniverse } from "@/lib/universeContext";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { useGroupScope, type SerializedGroupScope } from "@/lib/useGroupScope";
import { scopeSymbolOf } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { localDate } from "@/lib/rankHistory";
import { sinceForWindow } from "@/lib/yahooBars";
import { getDates } from "@/lib/dataService";
import { createTagColumn, getTagStore, setTagValueBulk, tagKeyOf, useTagVersion } from "@/lib/tickerTags";
import { focusPairRho, isoToDay, dayToIso, positionReturn, type BookCorrResult, type Neighbor } from "@/lib/bookCorr";
import { ensureSeries, runBookCorr, seriesFor, type LoadReport, type SeriesCache } from "@/lib/bookCorrLoad";

// ── Persisted state ─────────────────────────────────────────────────────────

export const BOOK_KEY = "reit-viz:book";
type Side = "long" | "short";
type Freq = "daily" | "weekly";

interface Position {
  /** Upper-case symbol (workbook ticker, Global price symbol or any Yahoo symbol). */
  t: string;
  /** Size in % of capital; null = not set. */
  w: number | null;
  note: string;
  /** Date added (local YYYY-MM-DD) — the since-added return starts at that day's close. */
  at: string;
}

interface BookBlob {
  v: 1;
  longs: Position[];
  shorts: Position[];
  /** Lookback in TRADING DAYS (weekly bars use days ÷ 5). */
  window: number;
  freq: Freq;
  topK: number;
  hideBook: boolean;
  mirrorTags: boolean;
  tagCol: string | null;
  scope: SerializedGroupScope | null;
}

const WINDOWS = [60, 120, 252, 504] as const;
const TOPKS = [3, 5, 10] as const;
const DEFAULTS: BookBlob = { v: 1, longs: [], shorts: [], window: 252, freq: "daily", topK: 5, hideBook: false, mirrorTags: false, tagCol: null, scope: null };
/** Past this many names the page waits for Run instead of recomputing on every change. */
const AUTO_MAX = 600;
/** The "most correlated pairs in scope" list is skipped past this many names (pairs grow with the square). */
const PAIRS_MAX = 800;
const SYM_RE = /^[A-Z0-9.^=*-]{1,20}$/;

function normPositions(v: unknown): Position[] {
  if (!Array.isArray(v)) return [];
  const out: Position[] = [];
  const seen = new Set<string>();
  for (const p of v as any[]) {
    const t = String(p?.t ?? "").trim().toUpperCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const w = Number(p?.w);
    out.push({
      t,
      w: p?.w === null || p?.w === undefined || p?.w === "" || !Number.isFinite(w) ? null : w,
      note: typeof p?.note === "string" ? p.note : "",
      at: typeof p?.at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.at) ? p.at : localDate(),
    });
  }
  return out;
}

function normalize(v: any): BookBlob {
  if (!v || typeof v !== "object") return { ...DEFAULTS };
  const longs = normPositions(v.longs);
  const longSet = new Set(longs.map((p) => p.t));
  return {
    v: 1,
    longs,
    shorts: normPositions(v.shorts).filter((p) => !longSet.has(p.t)), // a name sits on one side only
    window: WINDOWS.includes(v.window) ? v.window : DEFAULTS.window,
    freq: v.freq === "weekly" ? "weekly" : "daily",
    topK: TOPKS.includes(v.topK) ? v.topK : DEFAULTS.topK,
    hideBook: !!v.hideBook,
    mirrorTags: !!v.mirrorTags,
    tagCol: typeof v.tagCol === "string" ? v.tagCol : null,
    scope: v.scope && typeof v.scope === "object" ? v.scope : null,
  };
}

function readLocal(): BookBlob {
  try {
    const raw = localStorage.getItem(BOOK_KEY);
    return normalize(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULTS };
  }
}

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

function SideTag({ side }: { side: Side }) {
  return <span className={`ml-1 px-1 rounded border text-[9px] font-semibold leading-none py-[1px] ${sideBadge(side)}`}>{side === "long" ? "L" : "S"}</span>;
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function Book() {
  const { allTickers, universeTickers, isFiltered, filteredTickersList } = useUniverse();
  const workbookSet = useMemo(() => new Set(allTickers.map((t) => t.ticker.toUpperCase())), [allTickers]);
  const { metas: globalMetas, loading: globalLoading } = useGlobalUniverse();
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of globalMetas as ScopeRow[]) {
      const s = scopeSymbolOf(g);
      if (s && g.name) m.set(s, String(g.name));
    }
    for (const t of allTickers) if (t.name) m.set(t.ticker.toUpperCase(), t.name);
    return m;
  }, [globalMetas, allTickers]);

  // ── Book state (boot from localStorage, then the server wins) ──
  const boot = useMemo(readLocal, []);
  const [longs, setLongs] = useState<Position[]>(boot.longs);
  const [shorts, setShorts] = useState<Position[]>(boot.shorts);
  const [windowDays, setWindowDays] = useState<number>(boot.window);
  const [freq, setFreq] = useState<Freq>(boot.freq);
  const [topK, setTopK] = useState<number>(boot.topK);
  const [hideBook, setHideBook] = useState<boolean>(boot.hideBook);
  const [mirrorTags, setMirrorTags] = useState<boolean>(boot.mirrorTags);
  const [tagCol, setTagCol] = useState<string | null>(boot.tagCol);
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
    setMirrorTags(b.mirrorTags);
    setTagCol(b.tagCol);
    if (b.scope) scopeHydrate(b.scope);
  }, [scopeHydrate]);

  useEffect(() => {
    if (boot.scope) scopeHydrate(boot.scope);
    let cancelled = false;
    loadServerPref<BookBlob>(BOOK_KEY).then((v) => {
      if (cancelled) return;
      if (v) applyBlob(normalize(v));
      setHydrated(true);
    }).catch(() => { if (!cancelled) setHydrated(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scopeSer = scope.serialize();
  const blobJson = JSON.stringify({ v: 1, longs, shorts, window: windowDays, freq, topK, hideBook, mirrorTags, tagCol, scope: scopeSer } satisfies BookBlob);
  useEffect(() => {
    // Gate on hydration: a stale boot copy must never overwrite a newer server value.
    if (!hydrated) return;
    saveServerPref(BOOK_KEY, JSON.parse(blobJson));
  }, [hydrated, blobJson]);

  // ── Book edits ──
  const sideOf = useMemo(() => {
    const m = new Map<string, Side>();
    for (const p of longs) m.set(p.t, "long");
    for (const p of shorts) m.set(p.t, "short");
    return m;
  }, [longs, shorts]);
  const setSide = (side: Side) => (side === "long" ? setLongs : setShorts);
  const listOf = (side: Side) => (side === "long" ? longs : shorts);

  const [addText, setAddText] = useState<Record<Side, string>>({ long: "", short: "" });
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
        add.push(moved.find((p) => p.t === s) ?? { t: s, w: null, note: "", at: localDate() });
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

  const addFromBox = (side: Side, picked?: unknown) => {
    const text = typeof picked === "string" ? picked : addText[side];
    addTo(side, text);
    if (typeof picked !== "string") setAddText((a) => ({ ...a, [side]: "" }));
  };
  const removeFrom = (side: Side, t: string) => setSide(side)((list) => list.filter((p) => p.t !== t));
  const flip = (side: Side, t: string) => {
    const p = listOf(side).find((x) => x.t === t);
    if (!p) return;
    removeFrom(side, t);
    setSide(side === "long" ? "short" : "long")((list) => [...list.filter((x) => x.t !== t), p]);
  };
  const patch = (side: Side, t: string, change: Partial<Position>) =>
    setSide(side)((list) => list.map((p) => (p.t === t ? { ...p, ...change } : p)));

  // ── Mirror into the custom tag column "Book" (Long / Short) ──
  const tagVersion = useTagVersion();
  const bookSig = useMemo(() => JSON.stringify([longs.map((p) => p.t), shorts.map((p) => p.t)]), [longs, shorts]);
  useEffect(() => {
    // Wait for the Global file: tag keys are Global row ids once it has loaded.
    if (!hydrated || !mirrorTags || globalLoading) return;
    const timer = setTimeout(() => {
      const store = getTagStore();
      let col = tagCol && store.columns.some((c) => c.id === tagCol) ? tagCol : store.columns.find((c) => c.name.trim().toLowerCase() === "book")?.id ?? null;
      if (!col) col = createTagColumn("Book");
      if (!col) return;
      if (col !== tagCol) setTagCol(col);
      const [L, S] = JSON.parse(bookSig) as [string[], string[]];
      setTagValueBulk(col, L, "Long");
      setTagValueBulk(col, S, "Short");
      // Names that left the book lose the Long / Short this page wrote; other values stay.
      const inBook = new Set([...L, ...S].map((s) => tagKeyOf(s)));
      const values = getTagStore().values[col] ?? {};
      const gone = Object.entries(values).filter(([k, v]) => (v === "Long" || v === "Short") && !inBook.has(k)).map(([k]) => k);
      if (gone.length) setTagValueBulk(col, gone, "");
    }, 600);
    return () => clearTimeout(timer);
    // tagVersion: re-check when the column is deleted or edited elsewhere.
  }, [hydrated, mirrorTags, globalLoading, bookSig, tagCol, tagVersion]);

  // ── What to correlate ──
  const bookSyms = useMemo(() => [...longs.map((p) => p.t), ...shorts.map((p) => p.t)], [longs, shorts]);
  const [lookupText, setLookupText] = useState("");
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
  const earliestAt = useMemo(() => [...longs, ...shorts].reduce((m, p) => (p.at < m ? p.at : m), "9999-12-31"), [longs, shorts]);
  const runKey = useMemo(
    () => JSON.stringify([focus, candidates, windowBars, freq, kernelK, earliestAt]),
    [focus, candidates, windowBars, freq, kernelK, earliestAt],
  );

  const cacheRef = useRef<SeriesCache>(new Map());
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
      const [focusL, candL, bars, fq, k, earliest] = JSON.parse(key) as [string[], string[], number, Freq, number, string];
      if (!focusL.length) { setResult(null); setResultKey(key); return; }
      const days = fq === "weekly" ? bars * 5 : bars;
      // The window ends where most names' data ends (lib/bookCorr): when the workbook
      // lags today, start the loads early enough to cover a window ending there.
      const axis = await getDates().catch(() => [] as string[]);
      const wbEnd = axis.length ? Date.parse(`${axis[axis.length - 1]}T00:00:00Z`) : NaN;
      const candSince = sinceForWindow(days, 0, Number.isFinite(wbEnd) ? Math.min(Date.now(), wbEnd) : Date.now());
      const addedSince = earliest < "9999" ? dayToIso(isoToDay(earliest) - 14) : candSince;
      const focusSince = addedSince < candSince ? addedSince : candSince;
      const focusSet = new Set(focusL);
      const reqs = [
        ...focusL.map((sym) => ({ sym, workbook: workbookSet.has(sym), since: focusSince })),
        ...candL.filter((s) => !focusSet.has(s)).map((sym) => ({ sym, workbook: workbookSet.has(sym), since: candSince })),
      ];
      setProgress({ done: 0, total: reqs.length, phase: "Loading prices" });
      const rep = await ensureSeries(reqs, cacheRef.current, {
        signal: ctrl.signal,
        onProgress: (done, total) => { if (id === runId.current) setProgress({ done, total, phase: "Loading prices" }); },
      });
      if (id !== runId.current || ctrl.signal.aborted) return;
      setProgress({ done: 0, total: 0, phase: "Correlating" });
      const r = await runBookCorr({
        series: seriesFor([...focusL, ...candL], cacheRef.current),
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
    const m = new Map<string, { ret: number; ret1d: number; entryDay: number; lastDay: number }>();
    for (const p of [...longs, ...shorts]) {
      const c = cacheRef.current.get(p.t);
      if (!c) continue;
      const r = positionReturn({ days: c.days, values: c.closes }, isoToDay(p.at));
      if (r) m.set(p.t, r);
    }
    return m;
    // result: the cache fills during a run, which ends by setting a result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [longs, shorts, result]);

  const neighborsOf = useCallback((sym: string, k: number): Neighbor[] => {
    const list = result?.neighbors[sym] ?? [];
    return (hideBook ? list.filter((n) => !sideOf.has(n.label)) : list).slice(0, k);
  }, [result, hideBook, sideOf]);

  /** For a long: the short it moves most with (and vice versa). */
  const bestOtherSide = useCallback((side: Side, sym: string): { label: string; rho: number; n: number } | null => {
    if (!result) return null;
    let best: { label: string; rho: number; n: number } | null = null;
    for (const p of side === "long" ? shorts : longs) {
      const { rho, n } = focusPairRho(result, sym, p.t);
      if (Number.isFinite(rho) && (!best || rho > best.rho)) best = { label: p.t, rho, n };
    }
    return best;
  }, [result, longs, shorts]);

  type PairKind = "hedge" | "long2" | "short2";
  const bookPairs = useMemo(() => {
    if (!result) return [];
    const all = [...longs.map((p) => ({ t: p.t, s: "long" as Side })), ...shorts.map((p) => ({ t: p.t, s: "short" as Side }))];
    const out: { key: string; a: string; b: string; sa: Side; sb: Side; kind: PairKind; rho: number; n: number }[] = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      // Long first in a hedge pair.
      const [x, y] = all[i].s === "short" && all[j].s === "long" ? [all[j], all[i]] : [all[i], all[j]];
      const { rho, n } = focusPairRho(result, x.t, y.t);
      if (!Number.isFinite(rho)) continue;
      const kind: PairKind = x.s !== y.s ? "hedge" : x.s === "long" ? "long2" : "short2";
      out.push({ key: `${x.t}-${y.t}`, a: x.t, b: y.t, sa: x.s, sb: y.s, kind, rho, n });
    }
    return out;
  }, [result, longs, shorts]);

  const avgRho = useMemo(() => {
    const acc: Record<PairKind, { s: number; c: number }> = { hedge: { s: 0, c: 0 }, long2: { s: 0, c: 0 }, short2: { s: 0, c: 0 } };
    for (const p of bookPairs) { acc[p.kind].s += p.rho; acc[p.kind].c++; }
    const f = (k: PairKind) => (acc[k].c ? acc[k].s / acc[k].c : NaN);
    return { hedge: f("hedge"), long2: f("long2"), short2: f("short2") };
  }, [bookPairs]);

  const gross = (list: Position[]) => list.reduce((s, p) => s + (p.w ?? 0), 0);
  const anyWeights = [...longs, ...shorts].some((p) => p.w != null);
  const gL = gross(longs), gS = gross(shorts);

  const scopeLabel = scope.source === "global"
    ? (scope.isBlank ? "Global (pick a group)" : `Global group (${scopeCount.toLocaleString()} names)`)
    : `Workbook (${scopeCount.toLocaleString()} names)`;

  const actions = {
    add: (side: Side, sym: string) => addTo(side, sym),
    lookup: (sym: string) => { setLookup(sym); setLookupText(sym); },
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="book-page">
      <div className="p-3 space-y-3 max-w-[1900px]">
        {/* Header */}
        <div className="flex items-center gap-2 flex-wrap">
          <Briefcase className="w-4 h-4 text-primary" />
          <h1 className="text-sm font-semibold">Long/Short Book</h1>
          <span className="text-[11px] text-muted-foreground">Your longs and shorts, and the names each one moves with.</span>
          <HintExplainer id="book-view" />
        </div>

        {/* Controls */}
        <div className="flex items-center gap-3 flex-wrap text-[11px] border border-border/40 rounded p-2 bg-card/40">
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">Lookback</span>
            <Hinted id="book-window"><select value={windowDays} onChange={(e) => setWindowDays(Number(e.target.value))} data-testid="book-window"
              className="h-6 bg-background border border-border rounded px-1 text-[11px]">
              {WINDOWS.map((w) => <option key={w} value={w}>{w === 252 ? "1 year (252 days)" : w === 504 ? "2 years (504 days)" : `${w} days`}</option>)}
            </select></Hinted>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">Bars</span>
            <Hinted id="book-freq"><select value={freq} onChange={(e) => setFreq(e.target.value === "weekly" ? "weekly" : "daily")} data-testid="book-freq"
              className="h-6 bg-background border border-border rounded px-1 text-[11px]">
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select></Hinted>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">Show top</span>
            <Hinted id="book-topk"><select value={topK} onChange={(e) => setTopK(Number(e.target.value))} data-testid="book-topk"
              className="h-6 bg-background border border-border rounded px-1 text-[11px]">
              {TOPKS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select></Hinted>
          </label>
          <Hinted id="book-hide-book"><label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={hideBook} onChange={(e) => setHideBook(e.target.checked)} data-testid="book-hide-book" />
            <span>Hide names already in my book</span>
          </label></Hinted>
          <Hinted id="book-mirror-tags"><label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={mirrorTags} onChange={(e) => setMirrorTags(e.target.checked)} data-testid="book-mirror-tags" />
            <span>Copy to tag column “Book”</span>
          </label></Hinted>
          <Hinted id="book-refresh"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={refresh} disabled={running} data-testid="book-refresh">
            <RefreshCw className="w-3 h-3" /> Refresh prices
          </Button></Hinted>
          {bigScope && (
            <Hinted id="book-run"><Button size="sm" className="h-6 px-2 text-[11px] gap-1" onClick={() => void run(runKey)} disabled={running || !stale} data-testid="book-run">
              <Play className="w-3 h-3" /> Run on {candidates.length.toLocaleString()} names
            </Button></Hinted>
          )}
          <span className="ml-auto text-muted-foreground" data-testid="book-status">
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
            ) : bigScope ? "Press Run to correlate this scope" : ""}
          </span>
        </div>

        {/* Scope */}
        <div className="border border-border/40 rounded p-2 space-y-1">
          <div className="text-[11px] font-semibold">Find correlated names among: <span className="font-normal text-muted-foreground">{scopeLabel} plus your book</span></div>
          <GroupScopeControl scope={scope} dailySessions={freq === "daily"} />
        </div>

        {/* Summary */}
        <div className="flex items-center gap-4 flex-wrap text-[11px]" data-testid="book-summary">
          <span><span className="text-emerald-400 font-semibold">{longs.length} long{longs.length === 1 ? "" : "s"}</span>{anyWeights ? ` · ${gL.toFixed(1)}%` : ""}</span>
          <span><span className="text-rose-400 font-semibold">{shorts.length} short{shorts.length === 1 ? "" : "s"}</span>{anyWeights ? ` · ${gS.toFixed(1)}%` : ""}</span>
          {anyWeights && <span data-testid="book-net">Net {(gL - gS) >= 0 ? "+" : ""}{(gL - gS).toFixed(1)}% · Gross {(gL + gS).toFixed(1)}%</span>}
          {result && (
            <span className="text-muted-foreground" data-testid="book-avg-rho">
              Avg ρ: longs vs shorts <span className={rhoClass(avgRho.hedge)}>{fmtRho(avgRho.hedge)}</span>
              {" · "}between longs <span className={rhoClass(avgRho.long2)}>{fmtRho(avgRho.long2)}</span>
              {" · "}between shorts <span className={rhoClass(avgRho.short2)}>{fmtRho(avgRho.short2)}</span>
            </span>
          )}
        </div>

        {/* Longs | Shorts */}
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3">
          {(["long", "short"] as Side[]).map((side) => (
            <SideCard
              key={side}
              side={side}
              positions={listOf(side)}
              nameOf={nameOf}
              perf={perf}
              topK={topK}
              neighborsOf={neighborsOf}
              bestOtherSide={bestOtherSide}
              sideOf={sideOf}
              hasResult={!!result}
              computed={result?.focusLabels ?? []}
              otherCount={side === "long" ? shorts.length : longs.length}
              waitingRun={bigScope && stale && !running}
              tooShort={result?.tooShort ?? []}
              freq={result?.freq ?? freq}
              addText={addText[side]}
              setAddText={(v) => setAddText((a) => ({ ...a, [side]: v }))}
              addNote={addNote[side]}
              onAdd={(picked) => addFromBox(side, picked)}
              onRemove={(t) => removeFrom(side, t)}
              onFlip={(t) => flip(side, t)}
              onPatch={(t, c) => patch(side, t, c)}
              actions={actions}
            />
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
          <BookPairsCard pairs={bookPairs} hasResult={!!result} freq={result?.freq ?? freq} />
          <LookupCard
            lookup={lookup}
            lookupText={lookupText}
            setLookupText={setLookupText}
            onLookup={(sym) => { const s = sym.trim().toUpperCase(); setLookup(SYM_RE.test(s) ? s : ""); }}
            onClear={() => { setLookup(""); setLookupText(""); }}
            neighbors={lookup ? neighborsOf(lookup, Math.max(10, topK)) : []}
            running={running}
            waitingRun={bigScope && stale && !running}
            resultReady={!!result && !!lookup && (result.focusLabels.includes(lookup) || result.tooShort.includes(lookup))}
            noData={!!result && !!lookup && result.tooShort.includes(lookup)}
            nameOf={nameOf}
            sideOf={sideOf}
            freq={result?.freq ?? freq}
            actions={actions}
          />
          <TopPairsCard result={result} nameOf={nameOf} sideOf={sideOf} />
        </div>
      </div>
    </div>
  );
}

// ── Neighbour chip (click for actions) ──────────────────────────────────────

function NeighborChip({ focus, nb, side, sideOf, nameOf, freq, testId, actions }: {
  focus: string;
  nb: Neighbor;
  /** The focus name's side (null for the lookup). */
  side: Side | null;
  sideOf: Map<string, Side>;
  nameOf: Map<string, string>;
  freq: Freq;
  testId: string;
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
          <Hinted id="book-nb-add-long"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "long"} data-testid={`book-nb-add-long-${nb.label}`}
            onClick={() => { actions.add("long", nb.label); setOpen(false); }}>+ Long</Button></Hinted>
          <Hinted id="book-nb-add-short"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "short"} data-testid={`book-nb-add-short-${nb.label}`}
            onClick={() => { actions.add("short", nb.label); setOpen(false); }}>+ Short</Button></Hinted>
          <Hinted id="book-nb-lookup"><Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px] gap-1 ml-auto" data-testid={`book-nb-lookup-${nb.label}`}
            onClick={() => { actions.lookup(nb.label); setOpen(false); }}><Search className="w-3 h-3" /> Its neighbours</Button></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Longs / Shorts table ────────────────────────────────────────────────────

function SideCard(props: {
  side: Side;
  positions: Position[];
  nameOf: Map<string, string>;
  perf: Map<string, { ret: number; ret1d: number; entryDay: number; lastDay: number }>;
  topK: number;
  neighborsOf: (sym: string, k: number) => Neighbor[];
  bestOtherSide: (side: Side, sym: string) => { label: string; rho: number; n: number } | null;
  sideOf: Map<string, Side>;
  hasResult: boolean;
  /** Names the current result covers (a name added since shows as pending). */
  computed: string[];
  otherCount: number;
  /** Big scope with changes not yet run. */
  waitingRun: boolean;
  tooShort: string[];
  freq: Freq;
  addText: string;
  setAddText: (v: string) => void;
  addNote: string;
  onAdd: (picked?: unknown) => void;
  onRemove: (t: string) => void;
  onFlip: (t: string) => void;
  onPatch: (t: string, change: Partial<Position>) => void;
  actions: { add: (side: Side, sym: string) => void; lookup: (sym: string) => void };
}) {
  const { side, positions, nameOf, perf, topK, neighborsOf, bestOtherSide, sideOf, hasResult, tooShort, freq } = props;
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
      case "d1": return pf && Number.isFinite(pf.ret1d) ? sign * pf.ret1d : null;
      case "top": return neighborsOf(p.t, 1)[0]?.rho ?? null;
      case "hedge": return bestOtherSide(side, p.t)?.rho ?? null;
      default: return null;
    }
  });
  const p = `book-${side}`;
  const accent = side === "long" ? "text-emerald-400" : "text-rose-400";
  return (
    <div className="border border-border/40 rounded" data-testid={`${p}-card`}>
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border/40 flex-wrap">
        <span className={`text-xs font-semibold ${accent}`}>{side === "long" ? "Longs" : "Shorts"}</span>
        <span className="text-[10px] text-muted-foreground">{positions.length}</span>
        <div className="flex items-center gap-1 ml-auto">
          <Hinted id="book-add-input"><Input
            value={props.addText}
            onChange={(e) => props.setAddText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") props.onAdd(); }}
            placeholder={side === "long" ? "Add long: O, PLD…" : "Add short: VNO…"}
            className="h-7 w-44 text-xs font-mono"
            data-testid={`book-add-input-${side}`}
          /></Hinted>
          <Hinted id="book-add-btn"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={() => props.onAdd()} data-testid={`book-add-btn-${side}`}>
            <Plus className="w-3 h-3" /> Add
          </Button></Hinted>
          <GlobalPickButton testId={`book-add-global-${side}`} onPick={(sym) => props.onAdd(sym)} />
        </div>
      </div>
      {props.addNote && <div className="px-2 py-1 text-[10px] text-amber-400" data-testid={`book-add-note-${side}`}>{props.addNote}</div>}
      {positions.length === 0 ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid={`${p}-empty`}>
          No {side}s yet. Type tickers above (comma-separated is fine) or pick from Global.
        </div>
      ) : (
        <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
              <tr>
                <th className="text-left px-1.5 py-1 font-normal"><SortHeader label="Ticker" columnKey="t" sort={sort} hintId="book-col-ticker" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="Size %" columnKey="w" sort={sort} align="right" hintId="book-col-size" /></th>
                <th className="text-left px-1 py-1 font-normal"><SortHeader label="Added" columnKey="at" sort={sort} hintId="book-col-added" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="P&L since added" columnKey="ret" sort={sort} align="right" hintId="book-col-pnl" /></th>
                <th className="text-right px-1 py-1 font-normal"><SortHeader label="P&L last day" columnKey="d1" sort={sort} align="right" hintId="book-col-pnl1d" /></th>
                <th className="text-left px-1.5 py-1 font-normal"><SortHeader label={`Top ${topK} correlated`} columnKey="top" sort={sort} hintId="book-col-top" /></th>
                <th className="text-left px-1 py-1 font-normal"><SortHeader label={side === "long" ? "Best hedge in book" : "Best offset in book"} columnKey="hedge" sort={sort} hintId="book-col-hedge" /></th>
                <th className="px-1 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((pos) => {
                const pf = perf.get(pos.t);
                const nbs = neighborsOf(pos.t, topK);
                const best = bestOtherSide(side, pos.t);
                const short = tooShort.includes(pos.t);
                return (
                  <tr key={pos.t} className="border-b border-border/20 hover:bg-accent/20 align-top" data-testid={`book-row-${side}-${pos.t}`}>
                    <td className="px-1.5 py-1 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span className={`font-mono font-semibold ${accent}`}>{pos.t}</span>
                        <OpenInChartsButton ticker={pos.t} source="Long/Short Book" testId={`book-open-charts-${pos.t}`} />
                        {pos.note && <span title={pos.note}><StickyNote className="w-3 h-3 text-amber-400" /></span>}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate max-w-[150px]" title={nameOf.get(pos.t)}>{nameOf.get(pos.t) ?? ""}</div>
                    </td>
                    <td className="px-1 py-1 text-right">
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
                    </td>
                    <td className="px-1 py-1">
                      <DateInput value={pos.at} onChange={(v) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) props.onPatch(pos.t, { at: v }); }} max={localDate()} data-testid={`book-added-${side}-${pos.t}`} />
                    </td>
                    <td className={`px-1 py-1 text-right font-mono ${pnlClass(pf ? sign * pf.ret : NaN)}`}
                      title={pf && Number.isFinite(pf.entryDay) ? `From the ${dayToIso(pf.entryDay)} close to the ${dayToIso(pf.lastDay)} close${side === "short" ? " (price fell = gain)" : ""}` : "No close on or just before the added date"}
                      data-testid={`book-pnl-${side}-${pos.t}`}>
                      {pf ? fmtPct(sign * pf.ret) : "—"}
                    </td>
                    <td className={`px-1 py-1 text-right font-mono ${pnlClass(pf ? sign * pf.ret1d : NaN)}`} title={pf ? `Last bar ${dayToIso(pf.lastDay)}` : ""}>
                      {pf ? fmtPct(sign * pf.ret1d, 2) : "—"}
                    </td>
                    <td className="px-1.5 py-1">
                      <div className="flex flex-wrap gap-1" data-testid={`book-top-${side}-${pos.t}`}>
                        {!hasResult || (!short && !props.computed.includes(pos.t)) ? <span className="text-muted-foreground">{props.waitingRun ? "Press Run" : "…"}</span>
                          : short ? <span className="text-amber-400">Not enough price history in the window</span>
                            : nbs.length === 0 ? <span className="text-muted-foreground">—</span>
                              : nbs.map((nb, i) => (
                                <NeighborChip key={nb.label} focus={pos.t} nb={nb} side={side} sideOf={sideOf} nameOf={nameOf} freq={freq}
                                  testId={`book-nb-${side}-${pos.t}-${i}`} actions={props.actions} />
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
                    <td className="px-1 py-1 whitespace-nowrap">
                      <div className="flex items-center gap-0.5">
                        <NoteButton side={side} pos={pos} onSave={(note) => props.onPatch(pos.t, { note })} />
                        <Hinted id="book-flip"><button type="button" onClick={() => props.onFlip(pos.t)} className="p-0.5 text-muted-foreground hover:text-foreground" aria-label={`Move ${pos.t} to ${other}s`} data-testid={`book-flip-${side}-${pos.t}`}>
                          <ArrowLeftRight className="w-3 h-3" />
                        </button></Hinted>
                        <Hinted id="book-remove"><button type="button" onClick={() => props.onRemove(pos.t)} className="p-0.5 text-muted-foreground hover:text-rose-400" aria-label={`Remove ${pos.t}`} data-testid={`book-remove-${side}-${pos.t}`}>
                          <X className="w-3 h-3" />
                        </button></Hinted>
                      </div>
                    </td>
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

function NoteButton({ side, pos, onSave }: { side: Side; pos: Position; onSave: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(pos.note);
  useEffect(() => { if (open) setText(pos.note); }, [open, pos.note]);
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o && text !== pos.note) onSave(text); setOpen(o); }}>
      <Hinted id="book-note"><PopoverTrigger asChild>
        <button type="button" className={`p-0.5 hover:text-foreground ${pos.note ? "text-amber-400" : "text-muted-foreground"}`} aria-label={`Note for ${pos.t}`} data-testid={`book-note-${side}-${pos.t}`}>
          <StickyNote className="w-3 h-3" />
        </button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-72 p-2 space-y-1" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="text-[11px] font-semibold">{pos.t} · thesis / plan</div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 2000))}
          rows={5}
          className="w-full bg-background border border-border rounded p-1 text-[11px]"
          placeholder="Why you hold it, the catalyst, where you'd exit…"
          data-testid={`book-note-text-${side}-${pos.t}`}
        />
        <div className="flex justify-end">
          <Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => { onSave(text); setOpen(false); }} data-testid={`book-note-save-${side}-${pos.t}`}>Save</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Pairs inside the book ───────────────────────────────────────────────────

type PairRow = { key: string; a: string; b: string; sa: Side; sb: Side; kind: "hedge" | "long2" | "short2"; rho: number; n: number };
const KIND_LABEL: Record<PairRow["kind"], string> = { hedge: "Long vs short (hedge)", long2: "Two longs (same bet)", short2: "Two shorts (same bet)" };

function BookPairsCard({ pairs, hasResult, freq }: { pairs: PairRow[]; hasResult: boolean; freq: Freq }) {
  const [kind, setKind] = useState<"all" | "hedge" | "same">("all");
  const sort = useTableSort<PairRow>("rho", "desc", "desc", "book-pairs");
  const shown = sort.apply(
    pairs.filter((p) => kind === "all" || (kind === "hedge" ? p.kind === "hedge" : p.kind !== "hedge")),
    (p, k) => (k === "pair" ? `${p.a}/${p.b}` : k === "kind" ? KIND_LABEL[p.kind] : k === "n" ? p.n : p.rho),
  );
  return (
    <div className="border border-border/40 rounded" data-testid="book-pairs-card">
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border/40 flex-wrap">
        <span className="text-xs font-semibold">Pairs inside your book</span>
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

// ── Quick lookup ────────────────────────────────────────────────────────────

function LookupCard(props: {
  lookup: string;
  lookupText: string;
  setLookupText: (v: string) => void;
  onLookup: (sym: string) => void;
  onClear: () => void;
  neighbors: Neighbor[];
  running: boolean;
  waitingRun: boolean;
  resultReady: boolean;
  noData: boolean;
  nameOf: Map<string, string>;
  sideOf: Map<string, Side>;
  freq: Freq;
  actions: { add: (side: Side, sym: string) => void; lookup: (sym: string) => void };
}) {
  const { lookup, neighbors, nameOf, sideOf } = props;
  const inBook = lookup ? sideOf.get(lookup) : undefined;
  return (
    <div className="border border-border/40 rounded" data-testid="book-lookup-card">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border/40 flex-wrap">
        <span className="text-xs font-semibold mr-1">Most correlated with</span>
        <Hinted id="book-lookup-input"><Input
          value={props.lookupText}
          onChange={(e) => props.setLookupText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") props.onLookup(props.lookupText); }}
          placeholder="any ticker"
          className="h-7 w-28 text-xs font-mono"
          data-testid="book-lookup-input"
        /></Hinted>
        <Hinted id="book-lookup-btn"><Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1" onClick={() => props.onLookup(props.lookupText)} data-testid="book-lookup-btn">
          <Search className="w-3 h-3" /> Look up
        </Button></Hinted>
        <GlobalPickButton testId="book-lookup-global" onPick={(sym) => { props.setLookupText(sym); props.onLookup(sym); }} />
        {lookup && (
          <Hinted id="book-lookup-clear"><button type="button" onClick={props.onClear} className="p-0.5 text-muted-foreground hover:text-foreground" aria-label="Clear lookup" data-testid="book-lookup-clear">
            <X className="w-3 h-3" />
          </button></Hinted>
        )}
      </div>
      {!lookup ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Type any ticker to list the names it moves with most in this scope.</div>
      ) : !props.resultReady && props.waitingRun ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Press Run to correlate {lookup} with this scope.</div>
      ) : !props.resultReady ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center flex items-center justify-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Correlating {lookup}…</div>
      ) : props.noData ? (
        <div className="px-3 py-6 text-[11px] text-amber-400 text-center">No price history for {lookup} in this window.</div>
      ) : (
        <div className="p-2 space-y-1">
          <div className="flex items-center gap-1 text-[11px]">
            <span className="font-mono font-semibold">{lookup}</span>
            {inBook && <SideTag side={inBook} />}
            <span className="text-muted-foreground truncate">{nameOf.get(lookup) ?? ""}</span>
            <div className="ml-auto flex items-center gap-1">
              <Hinted id="book-lookup-add-long"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "long"} onClick={() => props.actions.add("long", lookup)} data-testid="book-lookup-add-long">+ Long</Button></Hinted>
              <Hinted id="book-lookup-add-short"><Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" disabled={inBook === "short"} onClick={() => props.actions.add("short", lookup)} data-testid="book-lookup-add-short">+ Short</Button></Hinted>
            </div>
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
                        <Hinted id="book-lookup-row-long"><button type="button" disabled={s === "long"} onClick={() => props.actions.add("long", nb.label)} className="px-1 text-[10px] text-emerald-400 disabled:opacity-30" data-testid={`book-lookup-row-long-${nb.label}`}>+L</button></Hinted>
                        <Hinted id="book-lookup-row-short"><button type="button" disabled={s === "short"} onClick={() => props.actions.add("short", nb.label)} className="px-1 text-[10px] text-rose-400 disabled:opacity-30" data-testid={`book-lookup-row-short-${nb.label}`}>+S</button></Hinted>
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

// ── Most correlated pairs in the scope ──────────────────────────────────────

function TopPairsCard({ result, nameOf, sideOf }: { result: BookCorrResult | null; nameOf: Map<string, string>; sideOf: Map<string, Side> }) {
  return (
    <div className="border border-border/40 rounded" data-testid="book-top-pairs-card">
      <div className="px-2 py-1.5 border-b border-border/40 text-xs font-semibold">Most correlated pairs in the scope</div>
      {!result ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">…</div>
      ) : result.topPairs === null ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">
          {result.candidateCount.toLocaleString()} names is too many to rank every pair here. Narrow the scope, or use Correlation › Matrix.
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

