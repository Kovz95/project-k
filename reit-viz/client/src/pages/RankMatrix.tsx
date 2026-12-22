// Rank Matrix (docs/rank-matrix-plan.md): every ranking side by side. Stocks tab = the
// the single-stock rankings as oriented percentiles + Agreement (equal-weight mean; your HARSI pullback shown, not counted)
// + Split (best − worst); Pairs tab = the pair rankings. Kernels: lib/rankMatrix (pure),
// lib/rankMatrixRun (load once → each ranking's own worker).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, Square, ChevronDown, ChevronRight, Columns3, ArrowUp, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useLiveCourses, liveCourseFor, type LiveCourse } from "@/lib/liveCourse";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, courseHint, restHint } from "@/components/CourseBadge";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionSort, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { scopeTargets, scopeSymbol } from "@/lib/boundedRun";
import { usePersistedState } from "@/lib/persistedState";
import { NOT_COUNTED, RM_COLUMNS, buildMatrix, columnCorr, isSplit, scopeHash, snapshotOf, diffVsSnap, addSnap, type RMColKey, type RMColDef, type RMColumn, type RMRow, type RMSnap, type RMDelta } from "@/lib/rankMatrix";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { loadOhlc, colStrength, colLevel, colPca, colSeasonal, colAnalogs, colEarnings, colSignal, colRegime, colHarsi, histSeasonal, histAnalogs, monthEndDates, resolveSettings, type RMName, type RMOhlc, type RMSettings } from "@/lib/rankMatrixRun";
import { histHarsi } from "@/lib/harsiColumn";
import { validateMatrix, forwardByMonth, type RMHist, type RMValidate } from "@/lib/rankMatrixValidate";
import { PairMatrixTab } from "@/components/rankMatrix/PairMatrixTab";
import { ValidateTable, type ValTestRow } from "@/components/ValidateTable";
import { GH } from "@/lib/columns/glossary";
import "@/lib/hints/rankMatrix";

const heat = (p: number) => `hsla(${(p / 100) * 130}, 70%, 42%, ${0.18 + Math.abs(p - 50) / 50 * 0.5})`;
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
type SortKey = RMColKey | "agreement" | "split" | "name" | "delta" | "course" | "rest" | "chart";
const SNAPS_KEY = "reit-viz:rank-matrix:snapshots";
const LEVEL_KEYS = ["subindustry", "industry", "industryGroup", "subsector", "sector"];
const VAL_YEARS = 5, VAL_H = 21;
type ColState = { status: "idle" | "running" | "done" | "error"; done: number; total: number; error?: string };

export default function RankMatrix() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);
  const universeNarrowed = useMemo(() => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers), [allTickers, universeTickers]);
  const group = useGroupScope(universeNarrowed as ScopeRow[], "rmx");
  const basketScope = useBasketScope("reit-viz:basket-scope:rank-matrix");
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  const targets = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, basketScope.members, basketScope.inScope, basketExtras],
  );
  const rowBy = useMemo(() => { const m = new Map<string, ScopeRow>(); for (const r of [...group.pool, ...basketExtras]) m.set(scopeSymbol(r).toUpperCase(), r); return m; }, [group.pool, basketExtras]);
  const names = useMemo<RMName[]>(() => {
    const wb = new Set(allTickers.map((t) => t.ticker.toUpperCase()));
    return [...new Map(targets.map((t) => [t.ticker.toUpperCase(), t])).values()].map((t) => {
      const r = rowBy.get(t.ticker.toUpperCase());
      const levels = Object.fromEntries(LEVEL_KEYS.map((k) => [k, String((r as any)?.[k] ?? "")]));
      return { ticker: t.ticker, inWorkbook: wb.has(t.ticker.toUpperCase()), group: levels.subindustry || levels.industry, levels };
    });
  }, [targets, rowBy, allTickers]);

  const [tab, setTab] = usePersistedState<"stocks" | "pairs">("reit-viz:rank-matrix:tab", "stocks");
  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="rmx-page">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-sm font-bold">Rank Matrix</h1>
        <span className="text-[11px] text-muted-foreground">Every ranking side by side — where a name ranks well on one and poorly on another.</span>
        <div className="flex gap-1 ml-auto">
          {(["stocks", "pairs"] as const).map((t) => (
            <Hinted key={t} id={`rmx-tab-${t}`}>
              <button type="button" onClick={() => setTab(t)} className={`px-2 py-0.5 rounded border text-[11px] ${tab === t ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:bg-accent"}`} data-testid={`rmx-tab-${t}`}>{t === "stocks" ? "Stocks" : "Pairs"}</button>
            </Hinted>
          ))}
        </div>
      </div>
      <div className="flex items-start gap-3 flex-wrap">
        <div className="flex-1 min-w-[360px] max-w-[720px]"><GroupScopeControl scope={group} dailySessions /></div>
        <div className="flex flex-col gap-1">
          <BasketScopeSelect scope={basketScope} className="h-6 w-[160px] text-[10px] font-mono" />
          <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
        </div>
      </div>
      {tab === "stocks" ? <StockMatrix names={names} /> : <PairMatrixTab names={names} />}
    </div>
  );
}

function StockMatrix({ names }: { names: RMName[] }) {
  const [cols, setCols] = useState<Partial<Record<RMColKey, RMColumn>>>({});
  const [state, setState] = useState<Partial<Record<RMColKey | "prices", ColState>>>({});
  const [ranKey, setRanKey] = useState("");
  const [running, setRunning] = useState(false);
  const [sort, setSort] = usePersistedState<{ k: SortKey; dir: 1 | -1 }>("reit-viz:rank-matrix:sort", { k: "agreement", dir: -1 });
  const [onlySplits, setOnlySplits] = usePersistedState("reit-viz:rank-matrix:only-splits", false);
  // "" | the models rank it in the top fifth by Agreement while its chart says Down | bottom fifth while it says Up.
  const [vsChart, setVsChart] = usePersistedState<"" | "high-down" | "low-up">("reit-viz:rank-matrix:vs-chart", "");
  const [minHave, setMinHave] = usePersistedState("reit-viz:rank-matrix:min-have", 3);
  const [levelCounts, setLevelCounts] = usePersistedState("reit-viz:rank-matrix:level-counts", true);
  const [openRow, setOpenRow] = useState<string | null>(null);
  useExpandedSync("rank-matrix-row", openRow, setOpenRow);
  const [showCorr, setShowCorr] = useState(false);
  // P3: settings source, column picker, snapshots.
  const [mode, setMode] = usePersistedState<"page" | "defaults">("reit-viz:rank-matrix:settings-mode", "page");
  const [ranS, setRanS] = useState<RMSettings | null>(null);
  const [order, setOrder] = usePersistedState<RMColKey[]>("reit-viz:rank-matrix:col-order", RM_COLUMNS.map((c) => c.k));
  const [hidden, setHidden] = usePersistedState<RMColKey[]>("reit-viz:rank-matrix:col-hidden", []);
  const [pickOpen, setPickOpen] = useState(false);
  const visible = useMemo<RMColDef[]>(() => {
    const known = [...order.filter((k) => RM_COLUMNS.some((c) => c.k === k)), ...RM_COLUMNS.map((c) => c.k).filter((k) => !order.includes(k))];
    return known.filter((k) => !hidden.includes(k)).map((k) => RM_COLUMNS.find((c) => c.k === k)!);
  }, [order, hidden]);
  const [snaps, setSnaps] = useState<RMSnap[]>([]);
  const [vsId, setVsId] = useState("");
  const savedFor = useRef("");
  useEffect(() => { void loadServerPref<RMSnap[]>(SNAPS_KEY).then((v) => { if (Array.isArray(v)) setSnaps(v); }).catch(() => {}); }, []);
  const cancel = useRef(false);
  // Validate (P2): prices and the month-end histories stay in memory only.
  const pxRef = useRef<Map<string, RMOhlc> | null>(null);
  const [extraHist, setExtraHist] = useState<Partial<Record<RMColKey, RMHist>>>({});
  const [valBusy, setValBusy] = useState("");
  const [valErr, setValErr] = useState("");
  const scopeKey = names.map((n) => n.ticker).join(",");

  const run = async () => {
    cancel.current = false; setRunning(true); setCols({}); setRanKey(scopeKey);
    const S = resolveSettings(mode === "page"); setRanS(S); savedFor.current = "";
    const want = new Set(visible.map((c) => c.k));
    const init: typeof state = { prices: { status: "running", done: 0, total: names.length } };
    for (const c of visible) init[c.k] = { status: "running", done: 0, total: 0 };
    setState(init);
    const isCancelled = () => cancel.current;
    const prog = (k: RMColKey | "prices", done: number, total: number) => setState((s) => ({ ...s, [k]: { ...(s[k] ?? { status: "running" }), status: "running", done, total } }));
    const settle = (k: RMColKey, p: Promise<RMColumn>) => p.then((c) => { if (!cancel.current) { setCols((x) => ({ ...x, [k]: c })); setState((s) => ({ ...s, [k]: { ...(s[k] as ColState), status: "done" } })); } })
      .catch((e) => setState((s) => ({ ...s, [k]: { ...(s[k] as ColState), status: "error", error: String(e?.message ?? e) } })));
    // Earnings and Live signal have their own loaders — start them at once.
    const early = [want.has("earnings") ? settle("earnings", colEarnings(names, prog, isCancelled, S)) : null, want.has("signal") ? settle("signal", colSignal(names, prog, isCancelled, S)) : null, want.has("regime") ? settle("regime", colRegime(names, prog, isCancelled, S)) : null];
    setExtraHist({}); setValErr("");
    const px = await loadOhlc(names, prog, isCancelled);
    pxRef.current = px;
    setState((s) => ({ ...s, prices: { status: "done", done: px.size, total: names.length } }));
    const groupOf = peerGroups(names, S);
    if (!cancel.current) await Promise.all([
      ...early,
      want.has("strength") ? settle("strength", colStrength(px, prog, isCancelled, S)) : null,
      want.has("level") ? settle("level", colLevel(px, prog, isCancelled, S)) : null,
      want.has("pca") ? settle("pca", colPca(px, prog, isCancelled, S)) : null,
      want.has("seasonal") ? settle("seasonal", colSeasonal(px, groupOf, prog, isCancelled, S)) : null,
      want.has("analogs") ? settle("analogs", colAnalogs(px, prog, isCancelled, S)) : null,
      want.has("harsi") ? settle("harsi", colHarsi(names, px, prog, isCancelled)) : null,
    ]);
    setRunning(false);
  };
  const stop = () => { cancel.current = true; setRunning(false); setValBusy(""); };

  const validate = async () => {
    const px = pxRef.current; if (!px) return;
    cancel.current = false; setValErr("");
    try {
      const asOfs = monthEndDates(px, VAL_YEARS);
      const S = ranS ?? resolveSettings(false);
      const groupOf = peerGroups(names, S);
      const vis = new Set(visible.map((c) => c.k));
      const next: Partial<Record<RMColKey, RMHist>> = { ...extraHist };
      if (vis.has("seasonal") && cols.seasonal && !next.seasonal) { setValBusy("seasonal history"); next.seasonal = await histSeasonal(px, groupOf, asOfs, () => {}, S); }
      if (vis.has("analogs") && cols.analogs && !next.analogs && !cancel.current) {
        setValBusy("analog history");
        next.analogs = await histAnalogs(px, VAL_YEARS, (_k, d, t) => setValBusy(`analog history ${d}/${t} month-ends`), () => cancel.current, S);
      }
      if (vis.has("harsi") && cols.harsi && !next.harsi && !cancel.current) { setValBusy("HARSI history"); next.harsi = await histHarsi(px, VAL_YEARS, () => cancel.current); }
      if (!cancel.current) setExtraHist(next);
    } catch (e: any) { if (!cancel.current) setValErr(e?.message ?? "Validate failed"); }
    finally { setValBusy(""); }
  };

  const colList = useMemo(() => visible.map((c) => cols[c.k]).filter((c): c is RMColumn => !!c), [cols, visible]);
  // Your HARSI pullback is shown, never counted (NOT_COUNTED): Agreement and its history stay what they were.
  const include = useMemo(() => visible.filter((c) => (c.k !== "level" || levelCounts) && !NOT_COUNTED.has(c.k)).map((c) => c.k), [levelCounts, visible]);
  const rows = useMemo(() => (colList.length ? buildMatrix(names.map((n) => n.ticker), colList, include, minHave) : []), [colList, names, include, minHave]);
  // Snapshot: saved once per finished run (one per day per scope and settings mode).
  const scope = useMemo(() => scopeHash(names.map((n) => n.ticker)), [names]);
  const allDone = !running && visible.length > 0 && visible.every((c) => cols[c.k]) && ranKey === scopeKey;
  useEffect(() => {
    if (!allDone || !ranS || names.length > 1500) return;
    const date = new Date().toISOString().slice(0, 10);
    const snap = snapshotOf(rows, colList.map((c) => c.k), scope, mode, date);
    const tag = `${snap.id}|${Object.keys(snap.rows).length}|${snap.cols.join(",")}`;
    if (savedFor.current === tag) return;
    savedFor.current = tag;
    setSnaps((prev) => { const next = addSnap(prev, snap); void saveServerPref(SNAPS_KEY, next); return next; });
  }, [allDone, ranS, rows, colList, scope, mode, names.length]);
  const mySnaps = useMemo(() => snaps.filter((x) => x.scope === scope).sort((a, b) => b.date.localeCompare(a.date) || a.mode.localeCompare(b.mode)), [snaps, scope]);
  const today = new Date().toISOString().slice(0, 10);
  useEffect(() => { if (!vsId || !mySnaps.some((x) => x.id === vsId)) setVsId(mySnaps.find((x) => x.date < today)?.id ?? ""); }, [mySnaps, vsId, today]);
  const vs = mySnaps.find((x) => x.id === vsId) ?? null;
  const delta = useMemo(() => (vs && rows.length ? diffVsSnap(rows, vs) : null), [vs, rows]);
  // Course: each name's strongest live seasonal window on the side the matrix favours
  // (Agreement ≥ 50 → bullish window, < 50 → bearish) — lib/liveCourse, shared scan with Seasonal Patterns.
  const { index: courseIdx } = useLiveCourses(rows.length > 0);
  const courseOfRow = useCallback((r: RMRow): LiveCourse | null => (r.agreement == null ? null : liveCourseFor(courseIdx, r.name, r.agreement >= 50)), [courseIdx]);
  // Chart says: each name's own-chart up/down (absolute; the rankings are relative) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => rows.map((r) => r.name), [rows]));
  // Against the chart: top / bottom fifth by Agreement whose own chart says the opposite.
  const vsChartSets = useMemo(() => {
    const ranked = rows.filter((r) => r.agreement != null).sort((a, b) => b.agreement! - a.agreement!);
    const fifth = Math.ceil(ranked.length / 5);
    const highDown = new Set(ranked.slice(0, fifth).filter((r) => dirOf(r.name)?.v === "down").map((r) => r.name));
    const lowUp = new Set(ranked.slice(ranked.length - fifth).filter((r) => dirOf(r.name)?.v === "up").map((r) => r.name));
    return { highDown, lowUp };
  }, [rows, dirOf]);
  const shown = useMemo(() => {
    const v = rows.filter((r) => Object.keys(r.cells).length > 0 && (!onlySplits || isSplit(r)) && (!vsChart || (vsChart === "high-down" ? vsChartSets.highDown : vsChartSets.lowUp).has(r.name)));
    const key = (r: RMRow): number | string | null => sort.k === "name" ? r.name : sort.k === "agreement" ? r.agreement : sort.k === "split" ? r.split?.gap ?? null : sort.k === "delta" ? delta?.get(r.name)?.dAgree ?? null
      : sort.k === "course" ? courseShare(courseOfRow(r)?.c) : sort.k === "rest" ? courseOfRow(r)?.c.restMean ?? null : sort.k === "chart" ? directionSort(dirOf(r.name)) : r.cells[sort.k]?.pct ?? null;
    return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, onlySplits, sort, delta, courseOfRow, dirOf, vsChart, vsChartSets]);
  const stale = ranKey && ranKey !== scopeKey && !running;
  // ⚠ `short` stays the CSV cell value (split_best / split_worst); the screen shows `head`.
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.short;
  const head = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.head;
  const th = (k: SortKey, label: string, hint: Hint, sub?: React.ReactNode, align: "left" | "right" = "right") => (
    <th key={k} className={`px-1.5 ${align === "left" ? "text-left" : "text-right"} align-bottom font-normal whitespace-normal cursor-pointer select-none hover:text-foreground`} onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : k === "name" ? 1 : -1 }))} data-testid={`rmx-sort-${k}`} data-col={k}>
      <div><ColHead col={k} align={align} hintId={`rmx-col-${k}`} hint={hint} label={<>{label}{sort.k === k ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</>} /></div>{sub}
    </th>
  );
  const csv = () => {
    const head = ["ticker", "agreement", "columns", "split_gap", "split_best", "split_worst", ...(vs ? ["agreement_change"] : []), ...visible.flatMap((c) => [`${c.k}_rank`, `${c.k}_pct`, `${c.k}_reading`]), "course_window", "course_side", "course_against", "course_finished", "course_of", "course_rest_pct", "chart_says"];
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [r.name, f2(r.agreement, 1), r.have, f2(r.split?.gap, 1), r.split ? short(r.split.best) : "", r.split ? short(r.split.worst) : "", ...(vs ? [delta?.get(r.name)?.dAgree ?? (delta?.get(r.name)?.isNew ? "new" : "")] : []), ...visible.flatMap((c) => { const x = r.cells[c.k]; return x ? [x.rank, x.pct.toFixed(1), q(x.text)] : ["", "", ""]; }),
      ...(() => { const lc = courseOfRow(r); return lc ? [q(lc.label), lc.bull ? "bull" : "bear", lc.c.against ? 1 : 0, lc.c.against ? lc.c.recovered : lc.c.held, lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack, lc.c.restMean == null ? "" : lc.c.restMean.toFixed(4)] : ["", "", "", "", "", ""]; })(), q(directionCsv(dirOf(r.name)))].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "rank_matrix.csv"; a.click();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        {running ? (
          <Hinted id="rmx-cancel"><Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={stop} data-testid="rmx-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="rmx-run"><Button size="sm" className="h-7 text-[11px] gap-1" disabled={names.length < 8} onClick={() => void run()} data-testid="rmx-run"><Play className="w-3 h-3" /> Rank {names.length.toLocaleString()} names on {visible.length === RM_COLUMNS.length ? `all ${RM_COLUMNS.length}` : `${visible.length} rankings`}</Button></Hinted>
        )}
        <Hinted id="rmx-settings-mode"><label className="flex items-center gap-1">settings
          <select value={mode} onChange={(e) => setMode(e.target.value as "page" | "defaults")} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmx-settings-mode">
            <option value="page">each page's saved settings</option><option value="defaults">defaults</option>
          </select></label></Hinted>
        <div className="relative">
          <Hinted id="rmx-columns"><button type="button" onClick={() => setPickOpen((v) => !v)} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1 hover:bg-accent" data-testid="rmx-columns"><Columns3 className="w-3 h-3" /> Columns {visible.length}/{RM_COLUMNS.length}</button></Hinted>
          {pickOpen && (
            <div className="absolute z-30 mt-1 w-64 rounded border border-border bg-popover shadow-lg p-1.5 space-y-0.5" data-testid="rmx-columns-popover">
              {[...order.filter((k) => RM_COLUMNS.some((c) => c.k === k)), ...RM_COLUMNS.map((c) => c.k).filter((k) => !order.includes(k))].map((k, i, arr) => {
                const c = RM_COLUMNS.find((x) => x.k === k)!;
                const move = (d: number) => { const a = [...arr]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setOrder(a); };
                return (
                  <div key={k} className="flex items-center gap-1 text-[11px]">
                    <label className="flex items-center gap-1 flex-1 cursor-pointer"><input type="checkbox" checked={!hidden.includes(k)} onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== k) : [...h, k]))} data-testid={`rmx-col-show-${k}`} />{c.head}{c.head !== c.label ? <span className="text-muted-foreground">({c.label})</span> : null}</label>
                    <button type="button" className="p-0.5 hover:bg-accent rounded disabled:opacity-30" disabled={i === 0} onClick={() => move(-1)} aria-label={`Move ${c.label} left`} data-testid={`rmx-col-up-${k}`}><ArrowUp className="w-3 h-3" /></button>
                    <button type="button" className="p-0.5 hover:bg-accent rounded disabled:opacity-30" disabled={i === arr.length - 1} onClick={() => move(1)} aria-label={`Move ${c.label} right`} data-testid={`rmx-col-down-${k}`}><ArrowDown className="w-3 h-3" /></button>
                  </div>
                );
              })}
              <div className="text-[10px] text-muted-foreground pt-1">Hidden rankings aren't run and don't count toward Agreement or Split.</div>
            </div>
          )}
        </div>
        <Hinted id="rmx-min-have"><label className="flex items-center gap-1">Agreement needs ≥
          <select value={minHave} onChange={(e) => setMinHave(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmx-min-have">{[1, 2, 3, 4, 5].map((x) => <option key={x} value={x}>{x}</option>)}</select> rankings</label></Hinted>
        <Hinted id="rmx-level-counts"><label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={levelCounts} onChange={(e) => setLevelCounts(e.target.checked)} data-testid="rmx-level-counts" />Level proximity counts</label></Hinted>
        <Hinted id="rmx-only-splits"><label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={onlySplits} onChange={(e) => setOnlySplits(e.target.checked)} data-testid="rmx-only-splits" />Splits only (top 20% on one, bottom 20% on another)</label></Hinted>
        {rows.length > 0 && (
          <Hinted id="rmx-vs-chart" hint={{ does: "Shows only names where the rankings and the name's own chart disagree: the top fifth by Agreement whose chart says Down, or the bottom fifth whose chart says Up.", read: "The rankings are relative (vs the other names); Chart says is absolute (the stock's own trend). The count is how many names qualify.", note: "Chart says is a trend state, not a forecast — see its column hover for the record." }}>
            <label className="flex items-center gap-1">Against the chart
              <select className="h-6 rounded border border-border bg-background px-1 text-[11px]" value={vsChart} onChange={(e) => setVsChart(e.target.value as "" | "high-down" | "low-up")} data-testid="rmx-vs-chart">
                <option value="">all names</option>
                <option value="high-down">ranked high, chart says Down ({vsChartSets.highDown.size})</option>
                <option value="low-up">ranked low, chart says Up ({vsChartSets.lowUp.size})</option>
              </select>
            </label>
          </Hinted>
        )}
        {mySnaps.length > 0 && (
          <Hinted id="rmx-vs"><label className="flex items-center gap-1">Δ vs
            <select value={vsId} onChange={(e) => setVsId(e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmx-vs">
              <option value="">—</option>
              {mySnaps.map((x) => <option key={x.id} value={x.id}>{x.date}{x.mode === "defaults" ? " (defaults)" : ""} · {Object.keys(x.rows).length} names</option>)}
            </select></label></Hinted>
        )}
        {colList.length >= 2 && <Hinted id="rmx-corr-toggle"><button type="button" className="underline" onClick={() => setShowCorr((v) => !v)} data-testid="rmx-corr-toggle">{showCorr ? "hide" : "show"} how the rankings agree</button></Hinted>}
        {rows.length > 0 && <Hinted id="rmx-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="rmx-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>}
      </div>
      {(running || colList.length > 0) && (
        <div className="flex items-center gap-1.5 flex-wrap text-[10px]" data-testid="rmx-status">
          {(["prices", ...visible.map((c) => c.k)] as const).map((k) => {
            const s = state[k]; if (!s) return null;
            const label = k === "prices" ? "Prices" : head(k as RMColKey);
            return (
              <span key={k} className={`px-1.5 py-0.5 rounded border ${s.status === "done" ? "border-emerald-500/40 text-emerald-300" : s.status === "error" ? "border-rose-500/40 text-rose-300" : "border-border text-muted-foreground"}`} title={s.error ?? ""} data-testid={`rmx-status-${k}`}>
                {s.status === "running" && <Loader2 className="inline w-3 h-3 animate-spin mr-0.5" />}{label}{s.status === "running" && s.total ? ` ${s.done}/${s.total}` : ""}{s.status === "done" && k !== "prices" ? ` ${cols[k as RMColKey]?.cells.size ?? 0}` : ""}{s.status === "done" && k === "prices" ? ` ${s.done}/${s.total}` : ""}{s.status === "error" ? " failed" : ""}
              </span>
            );
          })}
        </div>
      )}
      {stale && <div className="text-[11px] text-muted-foreground">Scope changed — rank again.</div>}
      <div className="text-[10px] text-muted-foreground leading-snug">
        Each column is that ranking at {mode === "page" ? "the settings its page last used (defaults where the page was never opened — the header tooltip says which)" : "its defaults"}, as a <b>percentile within the scope, higher = more bullish</b> (green top, red bottom). <b>Agreement</b> = the average percentile across the rankings a name has (equal weight; <b>HARSI pullback†</b> is shown, never counted). <b>Disagreement</b> = its best minus its worst ranking. Each ranking header shows that ranking's own walk-forward <b>Backtest t</b> — greyed when |t| &lt; 2: <b>none of these is a proven edge on its own</b>, and averaging rankings without an edge doesn't create one.
      </div>
      {showCorr && colList.length >= 2 && <CorrStrip cols={colList} />}
      {visible.length >= 2 && colList.length === visible.length && !running && (
        <ValidateBlock visible={visible.map((c) => c.k)} cols={cols} extra={extraHist} px={pxRef.current} include={include} minHave={minHave} busy={valBusy} err={valErr} onRun={() => void validate()} onCancel={stop} />
      )}
      {rows.length > 0 && (
        <div className="overflow-auto max-h-[70vh] border border-border/40 rounded">
          <table className="text-[11px] font-mono w-full" data-testid="rmx-table">
            <thead className="sticky top-0 bg-card text-muted-foreground text-[10px] z-20 [&_th]:bg-card">
              {/* Section row (plan §1.4): the leaf headers below stay short. */}
              <tr data-testid="rmx-sections">
                <th />
                <th colSpan={vs ? 3 : 2} className="pt-1 text-center font-semibold uppercase tracking-wide text-[9px] border-b border-border/60" data-testid="rmx-section-across">Across rankings</th>
                <th colSpan={2} className="pt-1 text-center font-semibold uppercase tracking-wide text-[9px] border-b border-border/60" data-testid="rmx-section-seasonal">Seasonal window</th>
                <th className="pt-1 text-center font-semibold uppercase tracking-wide text-[9px] border-b border-border/60" data-testid="rmx-section-own">Own chart</th>
                {visible.length > 0 && <th colSpan={visible.length} className="pt-1 text-center font-semibold uppercase tracking-wide text-[9px] border-b border-border/60" data-testid="rmx-section-rankings"><Hinted id="rmx-section-rankings-hint" hint={{ does: "Each column = one ranking, shown as #rank · percentile within the scope (0–100).", read: "Higher = more bullish (green top, red bottom). The small Backtest t under each header is that ranking's own walk-forward Validate t." }} span><span>Each ranking: #rank · percentile (higher = more bullish)</span></Hinted></th>}
                <th />
              </tr>
              <tr>
              {th("name", "Ticker", { does: "The name's ticker. Click a row to see each ranking's reading." }, undefined, "left")}
              {th("agreement", "Agreement (avg %ile)", { does: "Equal-weight average percentile across the rankings the name has.", read: "Higher = more rankings bullish. The small number after it = rankings counted." })}
              {th("split", "Disagreement (best − worst)", { does: "The name's best ranking percentile minus its worst; the small text names the two rankings (↑ best, ↓ worst).", read: "High = the rankings conflict on this name." })}
              {vs && th("delta", `Agreement chg vs ${vs.date}`, { does: `Change in Agreement since the ${vs.date} snapshot.`, read: "+ = more rankings like it now; new = not in that snapshot." })}
              {/* Course / Rest: text + hover from components/CourseBadge (P1.8). */}
              <th className="px-1.5 text-right cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k: "course", dir: s.k === "course" ? (-s.dir as 1 | -1) : -1 }))} data-testid="rmx-sort-course">
                <Hinted id="rmx-col-course" hint={courseHint("The name's strongest live Seasonal Patterns window on the side the matrix favours (Agreement ≥ 50 → bullish, below 50 → bearish)")} span><span className="whitespace-normal">{COURSE_HEADER}</span></Hinted>{sort.k === "course" ? (sort.dir < 0 ? " ▼" : " ▲") : ""}
              </th>
              <th className="px-1.5 text-right cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k: "rest", dir: s.k === "rest" ? (-s.dir as 1 | -1) : -1 }))} data-testid="rmx-sort-rest">
                <Hinted id="rmx-col-rest" hint={restHint()} span><span className="whitespace-normal">{REST_HEADER}</span></Hinted>{sort.k === "rest" ? (sort.dir < 0 ? " ▼" : " ▲") : ""}
              </th>
              {/* Chart says: text + hover from lib/directionColumns. */}
              <th className="px-1.5 text-left cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k: "chart", dir: s.k === "chart" ? (-s.dir as 1 | -1) : -1 }))} data-testid="rmx-sort-chart">
                <Hinted id="rmx-col-chart" hint={directionHint()} span><span className="whitespace-normal">{DIRECTION_HEADER}</span></Hinted>{sort.k === "chart" ? (sort.dir < 0 ? " ▼" : " ▲") : ""}
              </th>
              {visible.map((c) => {
                const col = cols[c.k]; const t = col?.t;
                return th(c.k, `${c.head}${!c.directional ? "*" : ""}${NOT_COUNTED.has(c.k) ? "†" : ""}`, {
                  does: `${c.label}: percentile within the scope; higher = ${c.orient}.${NOT_COUNTED.has(c.k) ? " † Shown, not counted in Agreement or Split: it has no walk-forward record, and its own test found none (long/short plan §14.3)." : ""}`,
                  read: `Backtest t (small line below): ${t == null ? col?.tNote ?? "—" : `t ${t.toFixed(2)} (${col?.tNote})`} — that ranking's own walk-forward Validate t; greyed when |t| < 2.`,
                  note: `Settings: ${ranS?.source[c.k] ?? "—"}.`,
                }, <div className={`text-[9px] font-normal ${t != null && Math.abs(t) >= 2 ? "text-foreground font-semibold" : "opacity-60"}`} data-testid={`rmx-t-${c.k}`}>{t == null ? (col ? "Backtest t —" : "") : `Backtest t ${t.toFixed(2)}`}</div>);
              })}
              <th />
            </tr></thead>
            <tbody>
              {shown.map((r) => (
                <MatrixRow key={r.name} r={r} visible={visible} delta={delta?.get(r.name) ?? null} vsDate={vs?.date ?? ""} open={openRow === r.name} onToggle={() => setOpenRow((o) => (o === r.name ? null : r.name))} short={head} course={courseOfRow(r)} dir={dirOf(r.name)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <div className="text-[10px] text-muted-foreground">{shown.length} of {rows.length} names shown · * Near support (Level proximity) isn't a bullish/bearish call — "closer to support" ranks higher; untick "Level proximity counts" to keep it out of Agreement and Disagreement.</div>}
    </div>
  );
}

function MatrixRow({ r, visible, delta, vsDate, open, onToggle, short, course, dir }: { r: RMRow; visible: RMColDef[]; delta: RMDelta | null; vsDate: string; open: boolean; onToggle: () => void; short: (k: RMColKey) => string; course: LiveCourse | null; dir: DirCell | null }) {
  const arrow = (d: number | undefined) => (d == null || Math.abs(d) < 15 ? null : <span className={`ml-0.5 text-[9px] ${d > 0 ? "text-emerald-300" : "text-rose-300"}`}>{d > 0 ? "▲" : "▼"}{Math.abs(d)}</span>);
  return (
    <>
      <tr className="border-t border-border/30 hover:bg-accent/20 cursor-pointer" onClick={onToggle} data-testid={`rmx-row-${r.name}`}>
        <td className="px-1.5 font-bold whitespace-nowrap">{open ? <ChevronDown className="inline w-3 h-3" /> : <ChevronRight className="inline w-3 h-3" />} {r.name}{delta?.isNew ? <span className="ml-1 text-[9px] text-sky-300" title={`Not in the ${vsDate} snapshot`}>NEW</span> : null}</td>
        <td className="px-1.5 text-right font-semibold" style={r.agreement != null ? { background: heat(r.agreement) } : undefined}>{r.agreement == null ? "—" : <>{r.agreement.toFixed(0)}<span className="text-[9px] text-muted-foreground"> · {r.have}</span></>}</td>
        <td className="px-1.5 text-right whitespace-nowrap" title={r.split ? `best: ${short(r.split.best)} ${r.cells[r.split.best]!.pct.toFixed(0)} · worst: ${short(r.split.worst)} ${r.cells[r.split.worst]!.pct.toFixed(0)}` : ""}>
          {r.split ? <>{r.split.gap.toFixed(0)} <span className="text-[9px] text-muted-foreground">{short(r.split.best)}↑ {short(r.split.worst)}↓</span></> : "—"}
        </td>
        {vsDate && <td className={`px-1.5 text-right ${delta?.dAgree == null ? "text-muted-foreground" : delta.dAgree > 0 ? "text-emerald-300" : delta.dAgree < 0 ? "text-rose-300" : ""}`} data-testid={`rmx-delta-${r.name}`} title={delta?.was.agreement != null ? `was ${delta.was.agreement} on ${vsDate}` : ""}>{delta?.isNew ? "new" : delta?.dAgree == null ? "—" : `${delta.dAgree > 0 ? "+" : ""}${delta.dAgree}`}</td>}
        <td className="px-1.5 text-right whitespace-nowrap font-sans" data-testid={`rmx-course-${r.name}`} title={course ? `Live ${course.bull ? "bullish" : "bearish"} window ${course.label} (t ${course.t.toFixed(2)})` : "No live seasonal window with a reading on the side the matrix favours"}>
          {course ? <CourseBadge course={course.c} bull={course.bull} compact /> : <span className="opacity-30">—</span>}
        </td>
        <td className="px-1.5 text-right" data-testid={`rmx-rest-${r.name}`}>{course ? <CourseRest course={course.c} bull={course.bull} /> : <span className="opacity-30">—</span>}</td>
        <td className="px-1.5 text-left font-sans" onClick={(e) => e.stopPropagation()}><DirectionBadge cell={dir} testId={`rmx-chart-says-${r.name}`} /></td>
        {visible.map((c) => {
          const x = r.cells[c.k];
          return <td key={c.k} className="px-1.5 text-right whitespace-nowrap" style={x ? { background: heat(x.pct) } : undefined} title={x ? `${x.text}${delta?.was[c.k] != null ? `\nwas ${delta.was[c.k]} on ${vsDate}` : ""}` : "no reading"} data-testid={`rmx-cell-${r.name}-${c.k}`}>{x ? <>#{x.rank} <span className="text-[9px] opacity-80">· {x.pct.toFixed(0)}</span>{arrow(delta?.dPct[c.k])}</> : <span className="opacity-30">—</span>}</td>;
        })}
        <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={r.name} source="Rank Matrix" testId={`rmx-chart-${r.name}`} /></td>
      </tr>
      {open && (
        <tr className="bg-muted/20" data-testid={`rmx-card-${r.name}`}><td colSpan={visible.length + (vsDate ? 8 : 7)} className="px-3 py-2">
          <div className="space-y-1">
            {visible.map((c) => {
              const x = r.cells[c.k];
              return (
                <div key={c.k} className="flex items-center gap-2 text-[11px]">
                  <span className="w-36 text-muted-foreground">{c.label}</span>
                  <div className="w-48 h-2.5 bg-muted rounded overflow-hidden">{x && <div className="h-full" style={{ width: `${Math.max(2, x.pct)}%`, background: heat(x.pct).replace(/[\d.]+\)$/, "0.9)") }} />}</div>
                  <span className="w-20 font-mono">{x ? `#${x.rank} · ${x.pct.toFixed(0)}` : "—"}</span>
                  {vsDate && <span className="w-16 font-mono text-[10px] text-muted-foreground" title={`percentile on ${vsDate}`}>{delta?.was[c.k] != null ? `was ${delta.was[c.k]}` : ""}</span>}
                  <span className="text-muted-foreground truncate">{x ? x.text : "no reading (no data, no live signal, or not enough history)"}</span>
                </div>
              );
            })}
          </div>
        </td></tr>
      )}
    </>
  );
}

function CorrStrip({ cols }: { cols: RMColumn[] }) {
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.head;
  return (
    <div className="border border-border/40 rounded p-2" data-testid="rmx-corr">
      <div className="text-[10px] text-muted-foreground mb-1">How much the rankings agree today — rank correlation (Spearman) between two rankings over the names both have; hover a cell for the count. Near 0 = independent views (the ones worth combining); high = they say the same thing.</div>
      <table className="text-[10px] font-mono">
        <thead><tr><th />{cols.map((c) => <th key={c.k} className="px-1.5 text-right text-muted-foreground">{short(c.k)}</th>)}</tr></thead>
        <tbody>{cols.map((a) => (
          <tr key={a.k}><td className="pr-2 text-muted-foreground">{short(a.k)}</td>{cols.map((b) => {
            if (a.k === b.k) return <td key={b.k} className="px-1.5 text-right opacity-30">—</td>;
            const { rho, n } = columnCorr(a, b);
            return <td key={b.k} className="px-1.5 text-right" style={rho != null ? { background: `hsla(${rho > 0 ? 200 : 20}, 70%, 45%, ${Math.min(0.7, Math.abs(rho))})` } : undefined} title={`${n} names in both`}>{rho == null ? "—" : rho.toFixed(2)}</td>;
          })}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ValidateBlock({ visible, cols, extra, px, include, minHave, busy, err, onRun, onCancel }: {
  visible: RMColKey[]; cols: Partial<Record<RMColKey, RMColumn>>; extra: Partial<Record<RMColKey, RMHist>>; px: Map<string, RMOhlc> | null;
  include: RMColKey[]; minHave: number; busy: string; err: string; onRun: () => void; onCancel: () => void;
}) {
  const hists = useMemo(() => {
    const h: Partial<Record<RMColKey, RMHist>> = {};
    for (const k of visible) { const x = extra[k] ?? cols[k]?.hist; if (x) h[k] = x; }
    return h;
  }, [cols, extra, visible]);
  const ready = visible.every((k) => hists[k]);
  const val = useMemo<RMValidate | null>(() => {
    if (!ready || !px) return null;
    const yms = [...(hists[visible.find((k) => k !== "seasonal" && k !== "analogs") ?? visible[0]]?.keys() ?? [])].sort();
    const since = yms.length ? yms[Math.max(0, yms.length - VAL_YEARS * 12)] : "0000-00";
    const fwd = forwardByMonth(px, VAL_H, since);
    return validateMatrix(hists, fwd, VAL_H, include, minHave);
  }, [ready, hists, px, include, minHave]);
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.head;
  const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
  const best = val ? [...val.columns].filter((c) => c.ic.t != null).sort((a, b) => Math.abs(b.ic.t!) - Math.abs(a.ic.t!))[0] : null;
  const a = val?.agreement;
  const verdict = !val || !a || a.ic.t == null ? "" :
    a.ic.t >= 2 ? `Agreement predicted the next ${VAL_H} days: IC t ${a.ic.t.toFixed(2)}, top-minus-bottom third ${pct(a.tmb.mean)} a month (t ${f2(a.tmb.t)}).${best && Math.abs(best.ic.t!) > a.ic.t ? ` But ${short(best.k)} alone did better (t ${best.ic.t!.toFixed(2)}).` : " Better than any single ranking on the same months."}`
    : a.ic.t <= -2 ? `Agreement predicted the WRONG way (IC t ${a.ic.t.toFixed(2)}): names most rankings liked went on to lag.`
    : `Agreement didn't reach significance over the next ${VAL_H} days (IC t ${a.ic.t.toFixed(2)}, top-minus-bottom third ${pct(a.tmb.mean)}, t ${f2(a.tmb.t)}).${best && a.ic.t > Math.abs(best.ic.t!) ? ` It did beat every single ranking (best: ${short(best.k)} t ${best.ic.t!.toFixed(2)}) — a lead to watch, not a proven edge.` : " Combining rankings that lack an edge didn't create one."}${(val.consensusIc.t ?? 0) >= 2 ? ` Among names the rankings agree on, Agreement IC t ${val.consensusIc.t!.toFixed(2)} — one of nine tests here, so treat it as a lead too.` : ""}`;
  const row = (label: string, s: { mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number }, kind: "ic" | "ret", what: string, id: string, bold = false): ValTestRow => ({
    testId: `rmx-val-${id}`, test: label.replace(/ \(IC\)$/, ""), unit: kind === "ic" ? "corr" : "%", unitNote: kind === "ic" ? undefined : `per ${VAL_H}d`,
    mean: s.mean, t: s.t, pctPos: s.hit, n: s.months, what, bold,
  });
  return (
    <div className="border border-border/40 rounded p-2 space-y-1" data-testid="rmx-validate">
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <span className="font-semibold text-foreground text-[11px]">Validate Agreement and Split</span>
        <span>— at each month-end over {VAL_YEARS}y, every shown ranking rebuilt from data up to that date only (each ranking's own point-in-time history), percentiles within that month's names, Agreement and Split exactly as above; outcome = each name's next {VAL_H}-day return. t is Newey-West on the monthly series.</span>
        {!ready && !busy && <Hinted id="rmx-val-run"><Button size="sm" className="h-6 text-[10px] gap-1" onClick={onRun} data-testid="rmx-val-run"><Play className="w-3 h-3" /> Validate (builds the Seasonal and Analogs histories)</Button></Hinted>}
        {busy && <span className="inline-flex items-center gap-1" data-testid="rmx-val-busy"><Loader2 className="w-3 h-3 animate-spin" /> {busy} <button type="button" className="underline" onClick={onCancel}>cancel</button></span>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {val && (
        <>
          <div className="text-[11px]" data-testid="rmx-val-verdict"><b>{verdict}</b></div>
          <ValidateTable testId="rmx-val-table" showPctPos periods="months" tNote="Newey–West on the monthly series"
            n={{ label: "Month-ends", hint: GH.sampleSize("month-ends in the test").does }}
            rows={[
              row("Agreement (IC)", a!.ic, "ic", "do names most rankings like go on to do better?", "agree-ic", true),
              row("Agreement top − bottom third", a!.tmb, "ret", `mean ${VAL_H}-day return, top third by Agreement minus bottom third`, "agree-tmb", true),
              row("… among consensus names", val.consensusIc, "ic", "Agreement rank corr. where the rankings agree with each other (Split below that month's median)", "consensus"),
              row("… among contested names", val.contestedIc, "ic", "Agreement rank corr. where the rankings disagree (Split above the median)", "contested"),
              row("Most − least contested third", val.splitSpread, "ret", "do names the rankings disagree on behave differently?", "split"),
              ...val.columns.map((c) => row(`${RM_COLUMNS.find((x) => x.k === c.k)!.label} alone (IC)`, c.ic, "ic", `the same test on that ranking alone${include.includes(c.k) ? "" : " (not in Agreement)"}`, `col-${c.k}`)),
            ]} />
          <div className="text-[10px] text-muted-foreground">{val.decisions.toLocaleString()} scored name-months over {val.months} month-ends. Nine tests here plus the settings above: one |t| ≥ 2 among them can be luck.</div>
        </>
      )}
    </div>
  );
}

/** Seasonal peer groups at the level the seasonal settings use ("scope" = everyone together). */
function peerGroups(names: RMName[], S: RMSettings): Map<string, string> {
  const lvl = S.seasonal.peerLevel;
  return new Map(names.map((n) => [n.ticker, lvl === "scope" ? "scope" : (n.levels?.[lvl] ?? n.group ?? "")]));
}
